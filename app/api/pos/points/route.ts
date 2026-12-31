import { NextRequest, NextResponse } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { ensureTables as ensureVoucherTables } from "@/app/api/sales-vouchers/_lib"
import { canUsePosCashierPermission, posPermissionDenied, ensurePosTables, requestBranchId, requestUserId } from "../_lib"
import { managerPinChanges, stripPinHashes } from "@/lib/permission-approvals"
import { normalizePosPointUsers } from "@/lib/pos-point-users"
import { assertLicenseAllows, licenseBlockedMessage, licensedChecker, licenseErrorResponseBody } from "@/lib/company-license"
import { validateLeafAccountFields } from "@/lib/leaf-accounts"

const bool = (value: unknown, fallback = false) => value == null ? fallback : Boolean(value)
const optionalId = (value: unknown) => Number(value || 0) || null

async function nextPosPointCode() {
  const rows = await sql`
    SELECT COALESCE(MAX(CASE WHEN code ~* '^P[0-9]{9}$' THEN SUBSTRING(code FROM 2)::BIGINT ELSE 0 END), 0) AS last_number
    FROM pos_points_tbl
  `
  const nextNumber = Number(rows[0]?.last_number ?? 0) + 1
  if (nextNumber > 999999999) throw new Error("نفدت رموز نقاط البيع المتاحة")
  return `P${String(nextNumber).padStart(9, "0")}`
}

async function validate(data: any) {
  const pinError = managerPinChanges(data).error
  if (pinError) return pinError
  for (const [field, label] of [["admin_email", "ايميل مدير النظام"], ["manager_email", "ايميل المسؤول"]]) {
    // اختياري (2026-11-20): فارغ = لا يُرسل رمز تفعيل لهذه الجهة (lib/permission-approvals.ts)؛ المُدخل يجب أن يكون صالحاً
    const value = String(data[field] ?? "").trim()
    if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `${label} غير صالح`
  }
  if (data.item_grouping_mode != null && !["none", "on_entry", "on_print"].includes(data.item_grouping_mode)) return "خيار تجميع الأصناف غير صالح"
  if (data.print_by_item_group != null && typeof data.print_by_item_group !== "boolean") return "خيار الطباعة حسب مجموعة الصنف غير صالح"
  if (data.tobacco_custody != null && typeof data.tobacco_custody !== "boolean") return "خيار عهدة الدخان غير صالح"
  if (data.print_invoices != null && typeof data.print_invoices !== "boolean") return "خيار طباعة الفواتير غير صالح"
  if (data.invoice_print_mode != null && ![0, 1, 2].includes(Number(data.invoice_print_mode))) return "خيار طباعة الفواتير غير صالح"
  if (!String(data.name || "").trim()) return "اسم نقطة البيع مطلوب"
  if (!optionalId(data.branch_id)) return "الفرع مطلوب"
  if (!optionalId(data.main_warehouse_id)) return "المستودع مطلوب"
  if (!optionalId(data.currency_id)) return "العملة مطلوبة"
  if (!optionalId(data.sales_book_id)) return "دفتر فواتير البيع مطلوب"
  if (!optionalId(data.price_category_id)) return "فئة السعر مطلوبة"
  const refs = await Promise.all([
    sql`SELECT id FROM branches WHERE id=${Number(data.branch_id)} AND COALESCE(status,1)<>3`,
    sql`SELECT id FROM warehouses WHERE id=${Number(data.main_warehouse_id)} AND COALESCE(status,1)<>3`,
    sql`SELECT id FROM currency WHERE id=${Number(data.currency_id)} AND COALESCE(is_active,true)`,
    sql`SELECT id FROM voucher_books_tbl WHERE id=${Number(data.sales_book_id)}`,
    sql`SELECT id FROM pricecategory WHERE id=${Number(data.price_category_id)} AND COALESCE(status,1)=1`,
  ])
  if (refs.some((rows) => !rows[0])) return "أحد إعدادات نقطة البيع غير موجود أو غير نشط"
  for (const field of ["cash_account_id", "walk_in_account_id", "card_account_id", "cheque_account_id", "gift_account_id", "tax_account_id", "return_account_id"]) {
    const accountId = optionalId(data[field])
    if (!accountId) continue
    const accounts = await sql`SELECT id FROM account_tbl WHERE id=${accountId}
      AND COALESCE(status,1)<>3 AND (currency_id IS NULL OR currency_id=${Number(data.currency_id)})`
    if (!accounts[0]) return "الحساب المحدد غير نشط أو لا يتوافق مع عملة نقطة البيع"
  }
  const leafAccountsError = await validateLeafAccountFields({
    "حساب الصندوق": data.cash_account_id, "العميل النقدي": data.walk_in_account_id, "حساب البطاقات": data.card_account_id,
    "حساب الشيكات": data.cheque_account_id, "حساب الهدايا": data.gift_account_id, "حساب الضريبة": data.tax_account_id, "حساب المرتجعات": data.return_account_id,
  })
  if (leafAccountsError) return leafAccountsError
  return null
}

// طباعة الفواتير: 0 عدم الطباعة، 1 فاتورة كاملة، 2 فاتورة QR فقط
const printMode = (data: any) => data.invoice_print_mode != null ? Number(data.invoice_print_mode) : data.print_invoices === true ? 1 : 0

export async function GET(request: NextRequest) {
  try {
    await ensureVoucherTables(); await ensurePosTables()
    const userId=requestUserId(request), branchId=request.nextUrl.searchParams.get("meta") === "1" ? requestBranchId(request) : null
    if (!userId) return NextResponse.json({error:"تعذر تحديد المستخدم"},{status:401})
    if (request.nextUrl.searchParams.get("next-code") === "1") return NextResponse.json({code:await nextPosPointCode()})
    const points=await sql`
      SELECT p.*,b.branch_name,w.warehouse_name,c.currency_name,c.currency_code,
             vb.name sales_book_name,rvb.name return_book_name,
             COALESCE((SELECT json_agg(json_build_object('user_id',u.user_id,'is_default',u.is_default) ORDER BY u.user_id) FROM pos_point_users_tbl u WHERE u.pos_point_id=p.id),'[]') users
      FROM pos_points_tbl p
      LEFT JOIN branches b ON b.id=p.branch_id LEFT JOIN warehouses w ON w.id=p.main_warehouse_id
      LEFT JOIN currency c ON c.id=p.currency_id LEFT JOIN voucher_books_tbl vb ON vb.id=p.sales_book_id
      LEFT JOIN voucher_books_tbl rvb ON rvb.id=p.return_book_id
      WHERE p.status<>3 AND (${branchId ?? 0}=0 OR p.branch_id=${branchId ?? 0})
        AND (${request.nextUrl.searchParams.get("meta") === "1"} OR NOT EXISTS(SELECT 1 FROM pos_point_users_tbl x WHERE x.pos_point_id=p.id) OR EXISTS(SELECT 1 FROM pos_point_users_tbl x WHERE x.pos_point_id=p.id AND x.user_id=${userId}))
      ORDER BY p.name
    `
    for (let index = 0; index < points.length; index++) points[index] = stripPinHashes(points[index])
    if (request.nextUrl.searchParams.get("meta") !== "1") {
      const allowedPoints = await Promise.all(points.map(async (point: any) =>
        await canUsePosCashierPermission(userId, Number(point.branch_id), "access") ? point : null,
      ))
      const visiblePoints = allowedPoints.filter(Boolean)
      if (points.length && !visiblePoints.length) return NextResponse.json({ error: "لا توجد لديك صلاحية استخدام الكاشير على أي فرع" }, { status: 403 })
      // خارج الترخيص: تختفي، إلا نقطة عليها عهدة مفتوحة للمستخدم أو مسلَّمة إليه حتى يغلقها (البيع عليها مرفوض)
      const licensed = await licensedChecker("pos_points")
      if (visiblePoints.every((point: any) => licensed(point.id))) return NextResponse.json({ points: visiblePoints })
      const held = new Set((await sql`SELECT DISTINCT pos_point_id FROM pos_sessions_tbl
        WHERE (status='open' AND user_id=${userId}) OR (status='handover_pending' AND (handover_to_user_id IS NULL OR handover_to_user_id=${userId}))`).map((row: any) => Number(row.pos_point_id)))
      const usable = visiblePoints.filter((point: any) => licensed(point.id) || held.has(Number(point.id)))
      return NextResponse.json({ points: usable, ...(usable.length ? {} : { license_blocked: licenseBlockedMessage("pos_points") }) })
    }
    const [branches,warehouses,currencies,books,accounts,users,priceCategories]=await Promise.all([
      sql`SELECT id,branch_code code,branch_name name FROM branches WHERE NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false) AND COALESCE(status,1)<>3 ORDER BY branch_name`,
      sql`SELECT id,warehouse_code code,warehouse_name name FROM warehouses WHERE COALESCE(status,1)<>3 ORDER BY warehouse_name`,
      sql`SELECT id,currency_code code,currency_name name FROM currency WHERE COALESCE(is_active,true) ORDER BY id`,
      sql`SELECT id,name FROM voucher_books_tbl ORDER BY name`,
      sql`SELECT id,code,name,currency_id FROM account_tbl WHERE COALESCE(status,1)<>3 ORDER BY code LIMIT 10000`,
      sql`SELECT user_id,COALESCE(NULLIF(full_name,''),NULLIF(username,''),user_id::text) name FROM user_settings ORDER BY user_id`,
      sql`SELECT id,name FROM pricecategory WHERE COALESCE(status,1)=1 ORDER BY id`,
    ])
    return NextResponse.json({points,meta:{branches,warehouses,currencies,books,accounts,users,priceCategories}})
  } catch(error) { return NextResponse.json({error:error instanceof Error?error.message:"تعذر تحميل نقاط البيع"},{status:500}) }
}

async function saveUsers(pointId:number, users:any[]) {
  await sql`DELETE FROM pos_point_users_tbl WHERE pos_point_id=${pointId}`
  for (const row of normalizePosPointUsers(users)) {
    const userId=row.user_id
    await sql`INSERT INTO pos_point_users_tbl(pos_point_id,user_id,is_default) VALUES(${pointId},${userId},${Boolean(row?.is_default)}) ON CONFLICT(pos_point_id,user_id) DO UPDATE SET is_default=EXCLUDED.is_default`
  }
}

// ايميل مدير النظام + ايميل المسؤول (رمز تفعيل بالبريد) و رمز PIN لكل منهما (يُكتب على شاشة الكاشير) — lib/permission-approvals.ts
async function saveApprovalEmails(pointId:number,data:any){
  const clean=(value:unknown)=>String(value??"").trim().toLowerCase().slice(0,150)||null
  const pins=managerPinChanges(data)
  const row=(await sql`UPDATE pos_points_tbl SET admin_email=${clean(data.admin_email)},manager_email=${clean(data.manager_email)},
    admin_pin_hash=CASE WHEN ${pins.admin!==undefined} THEN ${pins.admin??null} ELSE admin_pin_hash END,
    manager_pin_hash=CASE WHEN ${pins.manager!==undefined} THEN ${pins.manager??null} ELSE manager_pin_hash END
    WHERE id=${pointId} RETURNING *`)[0]
  return row?stripPinHashes(row):row
}

export async function POST(request:NextRequest) {
  try { await ensureVoucherTables(); await ensurePosTables(); const data=await request.json(); const userId=requestUserId(request); if(!userId)return NextResponse.json({error:"تعذر تحديد المستخدم"},{status:401}); const error=await validate(data); if(error)return NextResponse.json({error},{status:400}); if(!await canUsePosCashierPermission(userId,Number(data.branch_id),"createPoint"))return posPermissionDenied("createPoint","لا توجد لديك صلاحية إضافة تعريف نقطة بيع لهذا الفرع")
    return await withTenantTransaction(async () => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('pos-point-code'))`
    // ترخيص الشركة: عدد نقاط البيع المسموح به (0 افتراضياً للشركات الجديدة) — يُطلب رفعه من إدارة النظام
    try { await assertLicenseAllows("pos_points") } catch (licenseError) { const body=licenseErrorResponseBody(licenseError); if(body)return NextResponse.json(body,{status:409}); throw licenseError }
    const code=await nextPosPointCode()
    const rows=await sql`INSERT INTO pos_points_tbl(code,name,branch_id,main_warehouse_id,currency_id,sales_book_id,return_book_id,cash_account_id,card_account_id,cheque_account_id,receivable_account_id,gift_account_id,walk_in_account_id,tax_account_id,return_account_id,price_category_id,max_discount_percent,allow_offline,allow_returns,allow_gifts,item_grouping_mode,print_by_item_group,tobacco_custody,print_invoices,invoice_print_mode,status) VALUES(${code},${String(data.name).trim()},${Number(data.branch_id)},${Number(data.main_warehouse_id)},${Number(data.currency_id)},${Number(data.sales_book_id)},${optionalId(data.return_book_id)},${optionalId(data.cash_account_id)},${optionalId(data.card_account_id)},${optionalId(data.cheque_account_id)},${null},${optionalId(data.gift_account_id)},${optionalId(data.walk_in_account_id)},${optionalId(data.tax_account_id)},${null},${Number(data.price_category_id||1)},${Number(data.max_discount_percent??100)},${bool(data.allow_offline,true)},${bool(data.allow_returns,true)},${bool(data.allow_gifts,true)},${data.item_grouping_mode??"on_entry"},${bool(data.print_by_item_group)},${bool(data.tobacco_custody)},${printMode(data)>0},${printMode(data)},1) RETURNING *`
    await saveUsers(Number(rows[0].id),data.users); const saved=await saveApprovalEmails(Number(rows[0].id),data); return NextResponse.json(saved||stripPinHashes(rows[0]),{status:201})
    })
  } catch(error){return NextResponse.json({error:error instanceof Error?error.message:"تعذر حفظ نقطة البيع"},{status:500})}
}

export async function PUT(request:NextRequest) {
  try { await ensureVoucherTables(); await ensurePosTables(); const data=await request.json(),id=Number(data.id),userId=requestUserId(request); if(!userId)return NextResponse.json({error:"تعذر تحديد المستخدم"},{status:401}); if(!id)return NextResponse.json({error:"معرف نقطة البيع مطلوب"},{status:400}); const existing=(await sql`SELECT branch_id FROM pos_points_tbl WHERE id=${id} AND status<>3`)[0];if(!existing)return NextResponse.json({error:"نقطة البيع غير موجودة"},{status:404});if(!await canUsePosCashierPermission(userId,Number(existing.branch_id),"editPoint"))return posPermissionDenied("editPoint","لا توجد لديك صلاحية تعديل تعريف نقطة البيع لهذا الفرع"); if(Number(data.status)===3){await sql`UPDATE pos_points_tbl SET status=3,updated_at=NOW() WHERE id=${id}`;return NextResponse.json({success:true})}
    const error=await validate(data); if(error)return NextResponse.json({error},{status:400}); if(Number(data.branch_id)!==Number(existing.branch_id)&&!await canUsePosCashierPermission(userId,Number(data.branch_id),"editPoint"))return posPermissionDenied("editPoint","لا توجد لديك صلاحية تعديل تعريف نقطة البيع للفرع المحدد")
    const rows=await sql`UPDATE pos_points_tbl SET name=${String(data.name).trim()},branch_id=${Number(data.branch_id)},main_warehouse_id=${Number(data.main_warehouse_id)},currency_id=${Number(data.currency_id)},sales_book_id=${Number(data.sales_book_id)},return_book_id=${optionalId(data.return_book_id)},cash_account_id=${optionalId(data.cash_account_id)},card_account_id=${optionalId(data.card_account_id)},cheque_account_id=${optionalId(data.cheque_account_id)},receivable_account_id=${null},gift_account_id=${optionalId(data.gift_account_id)},walk_in_account_id=${optionalId(data.walk_in_account_id)},tax_account_id=${optionalId(data.tax_account_id)},return_account_id=${null},price_category_id=${Number(data.price_category_id||1)},max_discount_percent=${Number(data.max_discount_percent??100)},allow_offline=${bool(data.allow_offline,true)},allow_returns=${bool(data.allow_returns,true)},allow_gifts=${bool(data.allow_gifts,true)},item_grouping_mode=${data.item_grouping_mode??"on_entry"},print_by_item_group=${bool(data.print_by_item_group)},tobacco_custody=${bool(data.tobacco_custody)},print_invoices=${printMode(data)>0},invoice_print_mode=${printMode(data)},updated_at=NOW() WHERE id=${id} AND status<>3 RETURNING *`;if(!rows[0])return NextResponse.json({error:"نقطة البيع غير موجودة"},{status:404});await saveUsers(id,data.users);const saved=await saveApprovalEmails(id,data);return NextResponse.json(saved||stripPinHashes(rows[0]))
  } catch(error){return NextResponse.json({error:error instanceof Error?error.message:"تعذر تحديث نقطة البيع"},{status:500})}
}
