import { NextResponse, type NextRequest } from "next/server"
import { AsyncLocalStorage } from "node:async_hooks"
import sql, { memoInTransaction, resolveCurrentDbName } from "@/lib/database"
import { ensurePermissionTables, getGrantedBranchIds, hasEffectivePermission, isSystemAdmin } from "@/lib/permissions"
import { getSessionUser } from "@/lib/tenant-auth"
import {
  legacyTransactionPermissionName,
  permissionDisplayName,
  TRANSACTION_ACTION_LABELS,
  transactionActionsFor,
  TRANSACTION_FAMILIES,
  TRANSACTION_PERMISSION_CATEGORY,
  transactionPermissionName,
  type TransactionAction,
  type TransactionFamily,
} from "@/lib/transaction-permission-definitions"

export { TRANSACTION_FAMILIES, transactionPermissionName }
export type { TransactionAction, TransactionFamily }

// أرقام voucher_types_tbl بعد إعادة الترقيم: 1/2 طلبيات المبيعات/المشتريات (جدول orders، لا سندات)،
// 3 سند قيد (JOURNAL_VCH_TYPE بـapp/api/journal-vouchers/_lib.ts). كان سند القيد مسجّلاً هنا بالرقم 1
// القديم، فكانت كل عملية صلاحيات على سند قيد محفوظ (عرض بالمعرّف/حذف/بحث) تُرفض "نوع الحركة غير صالح".
const VOUCHER_FAMILIES: Record<number, TransactionFamily> = {
  3: "journal",
  4: "receipt",
  5: "payment",
  6: "credit_note",
  7: "debit_note",
  8: "stock_in",
  9: "stock_out",
  10: "internal_delivery",
  11: "stock_use",
  12: "sales_invoice",
  13: "sales_delivery",
  14: "consignment_delivery",
  15: "consignment_return",
  16: "sales_return",
  17: "purchase_invoice",
  18: "purchase_delivery",
  19: "purchase_return",
  21: "cheque_payment",
}

export function transactionFamilyForVoucherType(vchType: number): TransactionFamily | null {
  return VOUCHER_FAMILIES[Number(vchType)] || null
}

// معرّف صلاحية الحركة لكل قاعدة — authorizeTransaction يستدعي هذه الدالة مع كل طلب سند (عرض/حفظ/حذف)، وكانت
// تُعيد ~8 استعلامات في كل مرة (منها setval ومسح كامل لجدول المستخدمين). يُخزَّن فقط حين كان الصف موجوداً
// مسبقاً (لا حين أُنشئ للتو داخل معاملة قد تُلغى)؛ منح المستخدمين الجدد تتولاه مزامنة الصلاحيات.
const transactionAccessIds = new Map<string, number>()

export async function ensureTransactionPermission(family: TransactionFamily, action: TransactionAction): Promise<number> {
  const dbName = await resolveCurrentDbName()
  const cacheKey = `${dbName}\u0000${family}\u0000${action}`
  const cached = transactionAccessIds.get(cacheKey)
  if (cached) return cached
  await ensurePermissionTables(dbName)
  await sql`
    SELECT setval(
      pg_get_serial_sequence('access_category', 'id'),
      GREATEST(COALESCE((SELECT MAX(id) FROM access_category), 0), 1),
      true
    )
  `
  const categoryName = TRANSACTION_PERMISSION_CATEGORY
  const permissionName = transactionPermissionName(family, action)
  const legacyName = legacyTransactionPermissionName(family, action)
  const categoryRows = await sql`
    INSERT INTO access_category (name)
    SELECT ${categoryName}
    WHERE NOT EXISTS (SELECT 1 FROM access_category WHERE name = ${categoryName})
    RETURNING id
  `
  const category = categoryRows[0] || (await sql`SELECT id FROM access_category WHERE name = ${categoryName} ORDER BY id LIMIT 1`)[0]
  if (legacyName) {
    await sql`
      UPDATE access_list
      SET name = ${permissionName}, category_id = ${category.id}, updated_at = CURRENT_TIMESTAMP
      WHERE name = ${legacyName}
        AND NOT EXISTS (SELECT 1 FROM access_list WHERE LOWER(BTRIM(name)) = LOWER(BTRIM(${permissionName})))
    `
  }
  const inserted = await sql`
    INSERT INTO access_list (name, category_id)
    SELECT ${permissionName}, ${category.id}
    WHERE NOT EXISTS (SELECT 1 FROM access_list WHERE LOWER(BTRIM(name)) = LOWER(BTRIM(${permissionName}))) ON CONFLICT DO NOTHING
    RETURNING id
  `
  const access = inserted[0] || (await sql`SELECT id FROM access_list WHERE LOWER(BTRIM(name)) = LOWER(BTRIM(${permissionName})) ORDER BY id LIMIT 1`)[0]

  // Preserve access for legacy full-access users and the built-in manager role.
  await sql`
    INSERT INTO role_permissions (role_id, access_id, is_granted)
    SELECT id, ${access.id}, TRUE FROM job_roles WHERE LOWER(name) = LOWER('مدير')
    ON CONFLICT (role_id, access_id) DO NOTHING
  `
  if (!inserted[0]) transactionAccessIds.set(cacheKey, Number(access.id))
  return Number(access.id)
}

async function userHasBranchMembership(userId: string, branchId: number): Promise<boolean> {
  if (await isSystemAdmin(userId)) return true
  const rows = await memoInTransaction(`user-branches:${userId}`, () => sql`SELECT branch_id FROM user_branches WHERE user_id = ${userId}` as Promise<any[]>)
  return rows.length === 0 || rows.some((row: any) => Number(row.branch_id) === branchId)
}

// سندات يولّدها الخادم نفسه نيابةً عن عملية أخرى (مثل سند الانتاج التلقائي عند دفع فاتورة المطعم): داخل هذا النطاق لا
// يُشترط أن يملك المستخدم صلاحية الإضافة/الترحيل لعائلات السندات المحددة — الجلسة وعضوية الفرع تبقى مفحوصة. لا يُفعَّل إلا
// من كود الخادم (withSystemTransactionPermission)، ولا يمكن لأي طلب من المتصفح تفعيله.
const systemTransactionScope = new AsyncLocalStorage<Set<TransactionFamily>>()
export function withSystemTransactionPermission<T>(families: (TransactionFamily | null)[], run: () => Promise<T>) {
  return systemTransactionScope.run(new Set(families.filter((family): family is TransactionFamily => Boolean(family))), run)
}

export async function authorizeTransaction(
  request: NextRequest,
  family: TransactionFamily,
  action: TransactionAction,
  branchValue?: unknown,
): Promise<{ ok: true; userId: string; branchId: number; branchIds: number[]; accessId: number } | { ok: false; response: NextResponse }> {
  const user = await getSessionUser(request)
  if (!user) return { ok: false, response: NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 }) }

  const rawRequested = branchValue ?? request.headers.get("x-branch-id")
  const requested = Number(rawRequested)
  // داخل معاملة (حفظ يتحقق من "إضافة" ثم "ترحيل") تُقرأ مرة واحدة
  const userRow = (await memoInTransaction(`user-branch:${user.user_id}`, () => sql`SELECT branch_id FROM user_settings WHERE user_id = ${user.user_id} LIMIT 1` as Promise<any[]>))[0]
  const accessId = await ensureTransactionPermission(family, action)

  // A list/query without an explicit branch must include every branch where
  // the user has the requested view permission, not only their default branch.
  if (action === "view" && (rawRequested == null || rawRequested === "")) {
    const membershipRows = (await isSystemAdmin(user.user_id)) ? [] : await memoInTransaction(`user-branches:${user.user_id}`, () => sql`SELECT branch_id FROM user_branches WHERE user_id = ${user.user_id}` as Promise<any[]>)
    const memberships = new Set(membershipRows.map((row: any) => Number(row.branch_id)))
    const granted = await getGrantedBranchIds(user.user_id, accessId)
    const branchIds = membershipRows.length ? granted.filter((id) => memberships.has(id)) : granted
    if (!branchIds.length) {
      return {
        ok: false,
        response: NextResponse.json({ error: `لا توجد لديك صلاحية ${permissionDisplayName(transactionPermissionName(family, action))}` }, { status: 403 }),
      }
    }
    const defaultBranch = Number(userRow?.branch_id)
    return {
      ok: true,
      userId: user.user_id,
      branchId: branchIds.includes(defaultBranch) ? defaultBranch : branchIds[0],
      branchIds,
      accessId,
    }
  }

  const branchId = Number.isInteger(requested) && requested > 0 ? requested : Number(userRow?.branch_id)
  if (!Number.isInteger(branchId) || branchId <= 0) {
    return { ok: false, response: NextResponse.json({ error: "يجب تحديد الفرع" }, { status: 400 }) }
  }
  if (!(await userHasBranchMembership(user.user_id, branchId))) {
    return { ok: false, response: NextResponse.json({ error: "المستخدم غير مخول للعمل على هذا الفرع" }, { status: 403 }) }
  }
  if (!systemTransactionScope.getStore()?.has(family) && !(await hasEffectivePermission(user.user_id, accessId, branchId))) {
    return {
      ok: false,
      response: NextResponse.json({ error: `لا توجد لديك صلاحية ${permissionDisplayName(transactionPermissionName(family, action))} على هذا الفرع` }, { status: 403 }),
    }
  }
  return { ok: true, userId: user.user_id, branchId, branchIds: [branchId], accessId }
}

/**
 * مورد تعمل عليه أكثر من شاشة (مثل بنود الراتب من "بنود الراتب" و"بنود رواتب الموظفين"): يكفي أن تسمح إحداها.
 * الشاشات التي لا تعرّف هذا الإجراء (TRANSACTION_FAMILY_ACTIONS) تُتجاوز — فلا تُنشأ صلاحية غير معرّفة.
 */
export async function authorizeAnyTransaction(request: NextRequest, families: TransactionFamily[], action: TransactionAction) {
  let denied: { ok: false; response: NextResponse } | null = null
  for (const family of families) {
    if (!transactionActionsFor(family).includes(action)) continue
    const result = await authorizeTransaction(request, family, action)
    if (result.ok) return result
    denied ??= result
  }
  return denied ?? { ok: false as const, response: NextResponse.json({ error: "لا توجد لديك صلاحية لهذه العملية" }, { status: 403 }) }
}

export async function authorizeStoredVoucher(request: NextRequest, voucherId: number, action: TransactionAction) {
  const row = (await sql`SELECT vch_type, branch_id FROM voucher_header_tbl WHERE id = ${voucherId} LIMIT 1`)[0]
  if (!row) return { ok: false as const, response: NextResponse.json({ error: "السند غير موجود" }, { status: 404 }) }
  const family = transactionFamilyForVoucherType(Number(row.vch_type))
  if (!family) return { ok: false as const, response: NextResponse.json({ error: "نوع الحركة غير صالح" }, { status: 400 }) }
  return authorizeTransaction(request, family, action, row.branch_id)
}

export async function ensureAllTransactionPermissions() {
  for (const family of Object.keys(TRANSACTION_FAMILIES) as TransactionFamily[]) {
    for (const action of transactionActionsFor(family)) {
      await ensureTransactionPermission(family, action)
    }
  }
}
