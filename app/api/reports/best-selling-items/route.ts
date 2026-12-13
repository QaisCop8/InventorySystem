import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { reportAccessDenied } from "@/lib/report-permissions"
import { getSessionUser } from "@/lib/tenant-auth"
import { reportDate, reportIds } from "@/lib/item-inventory-reports"
import { applyReportUnits } from "@/lib/report-units"
import { SALES_INVOICE, SALES_RETURN, computeSalesAmountLines, salesProfitMeta } from "@/lib/sales-profit"
import { ensureVoucherIndexes } from "@/lib/voucher-indexes"

// الأصناف الأكثر مبيعاً: صافي الكمية (بالوحدة الرئيسية ثم وحدة التقارير) وصافي المبيعات لكل صنف خلال الفترة،
// مرتّبة حسب الكمية أو القيمة، مع نسبة كل صنف من الإجمالي والنسبة التراكمية. نفس صافي قيمة تقرير الأرباح
// (خصم السطر والحملة وحصة خصم السند، بلا ضريبة، بعملة الأساس) دون حساب الكلفة.
export async function GET(request: NextRequest) {
  void ensureVoucherIndexes().catch(() => undefined)
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const reportDenied = await reportAccessDenied(request, ["best-selling-items-report"])
    if (reportDenied) return reportDenied
    const params = request.nextUrl.searchParams
    if (params.get("meta") === "1") return NextResponse.json(await salesProfitMeta())

    const today = new Date().toISOString().slice(0, 10)
    const to = reportDate(params.get("to_date"), today)
    const fromRaw = reportDate(params.get("from_date"), `${today.slice(0, 7)}-01`)
    const from = fromRaw <= to ? fromRaw : to
    const types = reportIds(params.get("types")).filter((type) => type === SALES_INVOICE || type === SALES_RETURN)
    const rankBy = params.get("rank_by") === "amount" ? "amount" : "quantity"
    const top = Math.max(0, Math.min(10000, Math.floor(Number(params.get("top") || 0)) || 0))

    const lines = await computeSalesAmountLines({
      from, to, pricingWay: "average", types: types.length ? types : [SALES_INVOICE, SALES_RETURN],
      productIds: reportIds(params.get("product_ids")), groupIds: reportIds(params.get("group_ids")),
      warehouseIds: reportIds(params.get("warehouse_ids")), branchIds: reportIds(params.get("branch_ids")),
      customerIds: reportIds(params.get("customer_ids")), salesmanIds: reportIds(params.get("salesman_ids")), voucherCode: "",
    })

    type Row = { product_id: number; product_code: string; product_name: string; group_name: string; quantity: number; bonus: number; sale_total: number; invoices: Set<number>; customers: Set<number> }
    const byItem = new Map<number, Row>()
    for (const line of lines) {
      const row = byItem.get(line.product_id) || { product_id: line.product_id, product_code: line.product_code, product_name: line.product_name, group_name: line.group_name, quantity: 0, bonus: 0, sale_total: 0, invoices: new Set<number>(), customers: new Set<number>() }
      row.quantity += line.quantity * line.unit_factor
      row.bonus += line.bonus * line.unit_factor
      row.sale_total += line.sale_total
      if (line.vch_type === SALES_INVOICE) { row.invoices.add(line.voucher_id); if (line.customer_id) row.customers.add(line.customer_id) }
      byItem.set(line.product_id, row)
    }

    const all = [...byItem.values()]
    const totalQuantity = all.reduce((sum, row) => sum + row.quantity, 0)
    const totalAmount = all.reduce((sum, row) => sum + row.sale_total, 0)
    const metric = (row: Row) => (rankBy === "amount" ? row.sale_total : row.quantity)
    all.sort((left, right) => metric(right) - metric(left) || right.sale_total - left.sale_total)
    const shown = top ? all.slice(0, top) : all

    // اسم الوحدة الرئيسية (applyReportUnits يستبدله بوحدة التقارير إن عُرّفت للصنف)
    const mainUnits = shown.length ? await sql`
      SELECT p.id, u.unit_name FROM products p LEFT JOIN units u ON u.id = p.measurment_unit WHERE p.id = ANY(${shown.map((row) => row.product_id)}::int[])` : []
    const unitName = new Map((mainUnits as any[]).map((row) => [Number(row.id), row.unit_name || ""]))

    let cumulative = 0
    const totalMetric = rankBy === "amount" ? totalAmount : totalQuantity
    const rows = shown.map((row, index) => {
      cumulative += metric(row)
      return {
        rank: index + 1, product_id: row.product_id, product_code: row.product_code, product_name: row.product_name, group_name: row.group_name,
        main_unit: unitName.get(row.product_id) || "", quantity: row.quantity, bonus: row.bonus, sale_total: row.sale_total,
        avg_price: row.quantity ? row.sale_total / row.quantity : 0,
        invoices: row.invoices.size, customers: row.customers.size,
        quantity_share: totalQuantity ? (row.quantity / totalQuantity) * 100 : 0,
        amount_share: totalAmount ? (row.sale_total / totalAmount) * 100 : 0,
        cumulative_share: totalMetric ? (cumulative / totalMetric) * 100 : 0,
      }
    })
    const reportRows = await applyReportUnits(rows, { idField: "product_id", quantityFields: ["quantity", "bonus"], unitPriceFields: ["avg_price"] })
    return NextResponse.json({
      from_date: from, to_date: to, rank_by: rankBy, rows: reportRows,
      totals: { items: all.length, quantity: totalQuantity, sale_total: totalAmount, shown_quantity: rows.reduce((s, r) => s + r.quantity, 0), shown_amount: rows.reduce((s, r) => s + r.sale_total, 0) },
    }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Best selling items report error:", error)
    return NextResponse.json({ error: "تعذر تحميل تقرير الأصناف الأكثر مبيعاً" }, { status: 500 })
  }
}
