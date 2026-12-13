import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { reportAccessDenied } from "@/lib/report-permissions"
import { getSessionUser } from "@/lib/tenant-auth"
import { applyReportUnits } from "@/lib/report-units"
import { getProductBalances, inventoryFilters, inventoryReportMeta, reportDate } from "@/lib/item-inventory-reports"
import { ensureVoucherIndexes } from "@/lib/voucher-indexes"

// أصناف لم تتحرك منذ تاريخ: آخر حركة مخزنية (أو آخر بيع) للصنف قبل التاريخ المحدد أو لا حركة إطلاقاً.
// الرصيد والكلفة من نفس محرك أرصدة المخزون (سندات مرحّلة، حسب المستودع/الفرع المختار)؛ التحويل بين المستودعات
// يُعد حركة فقط عند اختيار مستودع (كما في تقرير الأرصدة).
export async function GET(request: NextRequest) {
  void ensureVoucherIndexes().catch(() => undefined)
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const reportDenied = await reportAccessDenied(request, ["stagnant-items-report"])
    if (reportDenied) return reportDenied
    const params = request.nextUrl.searchParams
    const organizationId = Number((user as any).organization_id || 1)
    if (params.get("meta") === "1") return NextResponse.json(await inventoryReportMeta(organizationId))

    const today = new Date().toISOString().slice(0, 10)
    const defaultSince = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10)
    const since = reportDate(params.get("since"), defaultSince)
    const basis = params.get("basis") === "sales" ? "sales" : "movement"
    const withBalanceOnly = params.get("with_balance") !== "0"
    const search = (params.get("search") || "").trim()
    const filters = inventoryFilters(params)

    const balances = await getProductBalances(organizationId, today, 0, search, filters)
    // آخر بيع (فاتورة مبيعات أو إرسالية مبيعات مرحّلة) لكل صنف ضمن الفرع/المستودع المختار
    const lastSales = basis === "sales" ? await sql`
      SELECT vi.item_id AS product_id, MAX(vh.vch_date)::date::text AS last_sale_at
      FROM voucher_items_tbl vi JOIN voucher_header_tbl vh ON vh.id = vi.voucher_id
      WHERE vh.vch_type IN (12, 13) AND vh.vch_status = 2 AND vh.status IS DISTINCT FROM 3
        AND (${filters.branchIds?.length || 0} = 0 OR vh.branch_id = ANY(${filters.branchIds || []}::int[]))
        AND (${filters.warehouseIds?.length || 0} = 0 OR vi.store_id = ANY(${filters.warehouseIds || []}::int[]))
      GROUP BY vi.item_id` : []
    const lastSaleOf = new Map((lastSales as any[]).map((row) => [Number(row.product_id), String(row.last_sale_at)]))

    const dayMs = 86400000
    const rows = (balances as any[]).flatMap((row) => {
      const balance = Number(row.balance || 0)
      if (withBalanceOnly && balance <= 0.000001) return []
      const lastMovement = row.last_movement_at ? String(row.last_movement_at).slice(0, 10) : null
      const lastSale = lastSaleOf.get(Number(row.id)) || null
      const basisDate = basis === "sales" ? lastSale : lastMovement
      if (basisDate && basisDate >= since) return []
      const averageCost = Number(row.average_cost || 0)
      return [{
        id: Number(row.id), product_code: row.product_code, product_name: row.product_name, category: row.category || "", main_unit: row.main_unit || "",
        balance, average_cost: averageCost, stock_value: balance * averageCost,
        last_movement_at: lastMovement, last_sale_at: basis === "sales" ? lastSale : null,
        days_idle: basisDate ? Math.floor((Date.parse(today) - Date.parse(basisDate)) / dayMs) : null,
      }]
    })
    // الأقدم ركوداً أولاً؛ ما لم يتحرك إطلاقاً في الأعلى
    rows.sort((left, right) => (right.days_idle ?? Infinity) - (left.days_idle ?? Infinity) || right.stock_value - left.stock_value)
    const reportRows = await applyReportUnits(rows, { quantityFields: ["balance"], unitPriceFields: ["average_cost"] })
    return NextResponse.json({
      since, basis, rows: reportRows,
      totals: { items: rows.length, stock_value: rows.reduce((sum, row) => sum + row.stock_value, 0), never_moved: rows.filter((row) => row.days_idle == null).length },
    }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Stagnant items report error:", error)
    return NextResponse.json({ error: "تعذر تحميل تقرير الأصناف الراكدة" }, { status: 500 })
  }
}
