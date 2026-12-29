import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { ensureTables as ensureVoucherTables } from "@/app/api/receipts/_lib"
import { reportDate, reportIds } from "@/lib/item-inventory-reports"
import { localIsoDate } from "@/lib/local-date"
import { reportPermissionName } from "@/lib/report-permission-definitions"
import { getSystemSettings } from "@/lib/system-settings"
import { buildTaxAnalysisReview, deleteTarget, listTargetLog, listTargets, saveTarget, TaxAnalysisError, type TaxAnalysisFilters } from "@/lib/tax-analysis"
import { TAX_ANALYSIS_REPORT } from "@/lib/tax-reports"
import { requirePermissionByName } from "@/lib/tenant-auth"
import { TAX_ANALYSIS_PERMISSIONS } from "@/lib/transaction-permission-definitions"
import { ensureVoucherAuditTables } from "@/lib/voucher-audit"
import { ensureVoucherIndexes } from "@/lib/voucher-indexes"

// تقرير الضريبة تحليلي — المنطق في lib/tax-analysis.ts. كل عملية تفحص صلاحيتها هنا على الخادم.
const authorize = (request: NextRequest) => requirePermissionByName(request, reportPermissionName(TAX_ANALYSIS_REPORT.title))
const can = async (request: NextRequest, name: string) => (await requirePermissionByName(request, name)).ok

async function permittedBranches(userId: string | number) {
  const rows = await sql`SELECT branch_id FROM user_branches WHERE user_id = ${userId}` as any[]
  return rows.map((row) => Number(row.branch_id)).filter((id) => Number.isInteger(id) && id > 0)
}

const failure = (error: unknown, message: string) => {
  if (error instanceof TaxAnalysisError) return NextResponse.json({ error: error.message }, { status: error.status })
  if ((error as { code?: string })?.code === "22012") return NextResponse.json({ error: "لا يوجد سعر صرف صالح لعملة التقرير بتاريخ أحد السندات. يرجى تعريف سعر الصرف وإعادة عرض التقرير." }, { status: 400 })
  console.error("[tax-analysis]", error)
  return NextResponse.json({ error: message }, { status: 500 })
}

export async function GET(request: NextRequest) {
  void ensureVoucherIndexes().catch(() => undefined)
  try {
    const auth = await authorize(request)
    if (!auth.ok) return auth.response
    const params = request.nextUrl.searchParams
    const permitted = await permittedBranches(auth.user.user_id)
    if (params.get("view") === "log") {
      const log = await requirePermissionByName(request, TAX_ANALYSIS_PERMISSIONS.viewLog)
      if (!log.ok) return log.response
      return NextResponse.json({ log: await listTargetLog(permitted) })
    }
    const currencies = await sql`SELECT id, currency_code, currency_name FROM currency WHERE COALESCE(is_active, true) ORDER BY id` as any[]
    if (params.get("meta") === "1") {
      const [branches, targets, canEdit, canViewLog] = await Promise.all([
        sql`SELECT id, branch_code, branch_name FROM branches WHERE NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false) AND COALESCE(status, 1) <> 3
          AND (${permitted.length} = 0 OR id = ANY(${permitted}::int[])) ORDER BY branch_code`,
        listTargets(permitted),
        can(request, TAX_ANALYSIS_PERMISSIONS.editTargets),
        can(request, TAX_ANALYSIS_PERMISSIONS.viewLog),
      ])
      return NextResponse.json({ currencies, branches, targets, can_edit: canEdit, can_view_log: canViewLog })
    }

    const requested = reportIds(params.get("branch_ids"))
    const branchIds = requested.length ? requested.filter((id) => !permitted.length || permitted.includes(id)) : permitted
    if (requested.length && !branchIds.length) return NextResponse.json({ error: "لا تملك صلاحية على الفروع المحددة" }, { status: 403 })
    const today = localIsoDate()
    const from = reportDate(params.get("from_date"), `${today.slice(0, 7)}-01`), to = reportDate(params.get("to_date"), today)
    if (from > to) return NextResponse.json({ error: "تاريخ البداية بعد تاريخ النهاية" }, { status: 400 })
    const baseId = Number(currencies[0]?.id || 0), currencyId = Number(params.get("report_currency_id") || baseId)
    const currency = currencies.find((row) => Number(row.id) === currencyId)
    if (!currency) return NextResponse.json({ error: "العملة المحددة غير موجودة" }, { status: 400 })
    const compare = params.get("compare")
    const filters: TaxAnalysisFilters = { from, to, branchIds, currencyId, baseId, compare: compare === "previous" || compare === "year" ? compare : "none" }
    await Promise.all([ensureVoucherTables(), ensureVoucherAuditTables()])
    const settings = await getSystemSettings()
    const review = await buildTaxAnalysisReview(filters, Number(settings.default_sales_tax_account) || null)
    return NextResponse.json({ ...review, currency_code: currency.currency_code, from_date: from, to_date: to })
  } catch (error) {
    return failure(error, "تعذر تحميل المراجعة")
  }
}

async function editor(request: NextRequest) {
  const auth = await authorize(request)
  if (!auth.ok) return { response: auth.response }
  const edit = await requirePermissionByName(request, TAX_ANALYSIS_PERMISSIONS.editTargets)
  if (!edit.ok) return { response: edit.response }
  const { user } = edit
  return { permitted: await permittedBranches(user.user_id), actor: { id: String(user.user_id), name: user.full_name || user.username || "" } }
}

export async function POST(request: NextRequest) {
  try {
    const access = await editor(request)
    if ("response" in access) return access.response
    const target = await saveTarget(await request.json().catch(() => ({})), access.permitted, access.actor)
    return NextResponse.json({ target, targets: await listTargets(access.permitted) })
  } catch (error) {
    return failure(error, "تعذر حفظ المبلغ المستهدف")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const access = await editor(request)
    if ("response" in access) return access.response
    await deleteTarget(Number(request.nextUrl.searchParams.get("id")) || 0, access.permitted, access.actor)
    return NextResponse.json({ targets: await listTargets(access.permitted) })
  } catch (error) {
    return failure(error, "تعذر حذف المبلغ المستهدف")
  }
}
