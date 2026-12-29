import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { itemLevelVatEnabled } from "@/lib/item-vat-server"
import { getSystemSettings } from "@/lib/system-settings"
import { deleteTaxPolicy, listTaxPolicies, listTaxPolicyLog, saveTaxPolicy, setTaxPolicyActive, TaxPolicyError } from "@/lib/tax-policy"
import { requirePermissionByName } from "@/lib/tenant-auth"
import { TAX_POLICY_PERMISSIONS } from "@/lib/transaction-permission-definitions"
import { ensureTables as ensureVoucherTables } from "@/app/api/receipts/_lib"

// إعدادات سياسة التعامل مع الضريبة (المنطق في lib/tax-policy.ts): كل عملية تفحص صلاحيتها هنا.
const failure = (error: unknown, message: string) => {
  if (error instanceof TaxPolicyError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error("[tax-policy]", error)
  return NextResponse.json({ error: message }, { status: 500 })
}

export async function GET(request: NextRequest) {
  try {
    const view = await requirePermissionByName(request, TAX_POLICY_PERMISSIONS.view)
    if (!view.ok) return view.response
    await ensureVoucherTables()
    if (request.nextUrl.searchParams.get("view") === "log") {
      const log = await requirePermissionByName(request, TAX_POLICY_PERMISSIONS.viewLog)
      return log.ok ? NextResponse.json(await listTaxPolicyLog()) : log.response
    }
    const can = async (name: string) => (await requirePermissionByName(request, name)).ok
    const [policies, branches, groups, settings, itemLevel, canEdit, canActivate, canViewLog] = await Promise.all([
      listTaxPolicies(),
      sql`SELECT id, branch_name AS name FROM branches WHERE NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false) AND COALESCE(status, 1) <> 3 ORDER BY branch_name`,
      sql`SELECT id, group_code AS code, group_name AS name, parent_id FROM item_groups WHERE COALESCE(status, 1) <> 3 ORDER BY group_name`,
      getSystemSettings(),
      itemLevelVatEnabled(),
      can(TAX_POLICY_PERMISSIONS.edit), can(TAX_POLICY_PERMISSIONS.activate), can(TAX_POLICY_PERMISSIONS.viewLog),
    ])
    return NextResponse.json({
      policies, branches, groups, item_level: itemLevel, general_rate: Number(settings.tax_rate || 0), general_rate_clearing: Number(settings.tax_rate_clearing || 0),
      can_edit: canEdit, can_activate: canActivate, can_view_log: canViewLog,
    })
  } catch (error) {
    return failure(error, "تعذر تحميل سياسات الضريبة")
  }
}

async function actorFor(request: NextRequest, permission: string) {
  const view = await requirePermissionByName(request, TAX_POLICY_PERMISSIONS.view)
  if (!view.ok) return { response: view.response }
  const allowed = await requirePermissionByName(request, permission)
  if (!allowed.ok) return { response: allowed.response }
  return { actor: { id: String(allowed.user.user_id), name: String(allowed.user.full_name || allowed.user.username || "") } }
}

export async function POST(request: NextRequest) {
  try {
    const access = await actorFor(request, TAX_POLICY_PERMISSIONS.edit)
    if ("response" in access) return access.response
    await ensureVoucherTables()
    return NextResponse.json({ id: await saveTaxPolicy(await request.json().catch(() => ({})), access.actor) })
  } catch (error) {
    return failure(error, "تعذر حفظ السياسة")
  }
}

// تفعيل/إيقاف
export async function PATCH(request: NextRequest) {
  try {
    const access = await actorFor(request, TAX_POLICY_PERMISSIONS.activate)
    if ("response" in access) return access.response
    const data = await request.json().catch(() => ({}))
    if (typeof data.is_active !== "boolean") return NextResponse.json({ error: "حالة السياسة غير صالحة" }, { status: 400 })
    await setTaxPolicyActive(Number(data.id) || 0, data.is_active, access.actor)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return failure(error, "تعذر تغيير حالة السياسة")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const access = await actorFor(request, TAX_POLICY_PERMISSIONS.edit)
    if ("response" in access) return access.response
    await deleteTaxPolicy(Number(request.nextUrl.searchParams.get("id")) || 0, access.actor)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return failure(error, "تعذر حذف السياسة")
  }
}
