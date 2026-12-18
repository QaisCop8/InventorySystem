import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { reportAccessDenied } from "@/lib/report-permissions"
import { getSessionUser } from "@/lib/tenant-auth"
import { reportDate, reportIds } from "@/lib/item-inventory-reports"
import { applyReportUnits } from "@/lib/report-units"
import { filterAccessibleAccounts } from "@/lib/account-access"
import { ensureVoucherIndexes } from "@/lib/voucher-indexes"
import {
  DISCOUNT_BONUS_VIEWS, discountBonusMeta, loadDiscountBonusLines, pickDiscount,
  type DiscountBonusGroupBy, type DiscountBonusLine, type DiscountBonusView,
} from "@/lib/discount-bonus-report"

// تقارير الخصم والبونص (تقارير الأصناف): ?view=discount-detail|discount-total|bonus-detail|bonus-total — lib/discount-bonus-report.ts
const SECTION: Record<DiscountBonusView, string> = {
  "discount-detail": "discount-detailed-report",
  "discount-total": "discount-total-report",
  "bonus-detail": "bonus-detailed-report",
  "bonus-total": "bonus-total-report",
}

const ratio = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0)

export async function GET(request: NextRequest) {
  void ensureVoucherIndexes().catch(() => undefined)
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const params = request.nextUrl.searchParams
    const view = (DISCOUNT_BONUS_VIEWS as readonly string[]).includes(params.get("view") || "") ? params.get("view") as DiscountBonusView : "discount-detail"
    const reportDenied = await reportAccessDenied(request, [SECTION[view]])
    if (reportDenied) return reportDenied
    if (params.get("meta") === "1") {
      const meta = await discountBonusMeta()
      return NextResponse.json({
        ...meta,
        customers: await filterAccessibleAccounts(request, meta.customers),
        suppliers: await filterAccessibleAccounts(request, meta.suppliers),
      })
    }

    const today = new Date().toISOString().slice(0, 10)
    const to = reportDate(params.get("to_date"), today)
    const fromRaw = reportDate(params.get("from_date"), `${today.slice(0, 4)}-01-01`)
    const from = fromRaw <= to ? fromRaw : to
    const side = params.get("side") === "purchases" ? "purchases" : "sales"
    const showAll = params.get("show_all") === "1"
    const includeItem = params.get("item_discount") !== "0"
    const includeInvoice = params.get("invoice_discount") !== "0"
    const groupBy: DiscountBonusGroupBy = params.get("group_by") === "customer" ? "customer" : params.get("group_by") === "item_customer" ? "item_customer" : "item"

    let lines = await loadDiscountBonusLines({
      from, to, voucherCode: "",
      productIds: reportIds(params.get("product_ids")), groupIds: reportIds(params.get("group_ids")),
      warehouseIds: reportIds(params.get("warehouse_ids")), branchIds: reportIds(params.get("branch_ids")),
      customerIds: reportIds(params.get("customer_ids")), salesmanIds: reportIds(params.get("salesman_ids")),
    }, side)
    // حسابات محجوبة عن المستخدم لا تظهر حركاتها
    const allowed = new Set((await filterAccessibleAccounts(request, [...new Set(lines.map((line) => line.customer_id).filter((id): id is number => id != null))].map((id) => ({ id })))).map((row) => row.id))
    lines = lines.filter((line) => line.customer_id == null || allowed.has(line.customer_id))

    const isDiscount = view.startsWith("discount")
    const detail = view.endsWith("detail")
    const relevant = (line: DiscountBonusLine) => showAll || (isDiscount ? Math.abs(pickDiscount(line, includeItem, includeInvoice).discount) > 0.000001 : Math.abs(line.bonus) > 0.000001)

    if (detail) {
      const rows = lines.filter(relevant).map((line) => {
        const base = {
          line_id: line.line_id, voucher_id: line.voucher_id, vch_type: line.vch_type, vch_code: line.vch_code, vch_date: line.vch_date,
          product_id: line.product_id, product_code: line.product_code, product_name: line.product_name, unit_name: line.unit_name,
          customer_id: line.customer_id, customer_name: line.customer_name, salesman_name: line.salesman_name, warehouse_name: line.warehouse_name,
          quantity: line.quantity, price: line.price,
        }
        if (isDiscount) {
          const amounts = pickDiscount(line, includeItem, includeInvoice)
          return { ...base, before: amounts.before, item_discount: includeItem ? line.item_discount : 0, invoice_discount: includeInvoice ? line.invoice_discount : 0, discount: amounts.discount, discount_percent: ratio(amounts.discount, amounts.before), after: amounts.after }
        }
        return { ...base, bonus: line.bonus, bonus_percent: ratio(line.bonus, line.quantity), amount: line.net, bonus_value: line.bonus_value }
      })
      const totals = isDiscount
        ? (() => { const before = rows.reduce((s, r: any) => s + r.before, 0), discount = rows.reduce((s, r: any) => s + r.discount, 0); return { lines: rows.length, before, discount, after: rows.reduce((s, r: any) => s + r.after, 0), percent: ratio(discount, before) } })()
        : { lines: rows.length, bonus_value: rows.reduce((s, r: any) => s + r.bonus_value, 0), amount: rows.reduce((s, r: any) => s + r.amount, 0), vouchers: new Set(rows.map((r) => r.voucher_id)).size }
      return NextResponse.json({ view, side, from_date: from, to_date: to, rows, totals }, { headers: { "Cache-Control": "no-store" } })
    }

    // إجمالي: الكميات بالوحدة الرئيسية ثم وحدة التقارير (applyReportUnits)
    type Group = { key: string; product_id: number; product_code: string; product_name: string; group_name: string; customer_id: number | null; customer_name: string
      quantity: number; bonus: number; before: number; discount: number; after: number; amount: number; bonus_value: number; vouchers: Set<number> }
    const groups = new Map<string, Group>()
    for (const line of lines) {
      if (!relevant(line)) continue
      const byItem = groupBy !== "customer", byCustomer = groupBy !== "item"
      const key = `${byItem ? line.product_id : ""}|${byCustomer ? line.customer_id ?? 0 : ""}`
      const group = groups.get(key) || {
        key, product_id: byItem ? line.product_id : 0, product_code: byItem ? line.product_code : "", product_name: byItem ? line.product_name : "", group_name: byItem ? line.group_name : "",
        customer_id: byCustomer ? line.customer_id : null, customer_name: byCustomer ? line.customer_name : "",
        quantity: 0, bonus: 0, before: 0, discount: 0, after: 0, amount: 0, bonus_value: 0, vouchers: new Set<number>(),
      }
      const amounts = pickDiscount(line, includeItem, includeInvoice)
      group.quantity += line.quantity * line.unit_factor
      group.bonus += line.bonus * line.unit_factor
      group.before += amounts.before; group.discount += amounts.discount; group.after += amounts.after
      group.amount += line.net; group.bonus_value += line.bonus_value
      group.vouchers.add(line.voucher_id)
      groups.set(key, group)
    }
    const sorted = [...groups.values()].sort((a, b) => (isDiscount ? b.discount - a.discount : b.bonus_value - a.bonus_value) || a.product_code.localeCompare(b.product_code))
    let rows: any[] = sorted.map((group) => ({
      key: group.key, product_id: group.product_id, product_code: group.product_code, product_name: group.product_name, group_name: group.group_name,
      customer_id: group.customer_id, customer_name: group.customer_name, vouchers: group.vouchers.size,
      ...(isDiscount
        ? { before: group.before, discount: group.discount, discount_percent: ratio(group.discount, group.before), after: group.after, quantity: group.quantity }
        : { quantity: group.quantity, bonus: group.bonus, bonus_percent: ratio(group.bonus, group.quantity), amount: group.amount,
            avg_price: group.quantity ? group.amount / group.quantity : 0, bonus_value: group.bonus_value }),
    }))
    if (groupBy !== "customer" && rows.length) {
      // اسم الوحدة الرئيسية (applyReportUnits يستبدله بوحدة التقارير إن عُرّفت للصنف)
      const mainUnits = await sql`SELECT p.id, u.unit_name FROM products p LEFT JOIN units u ON u.id = p.measurment_unit WHERE p.id = ANY(${[...new Set(rows.map((row) => row.product_id))]}::int[])`
      const unitName = new Map((mainUnits as any[]).map((row) => [Number(row.id), row.unit_name || ""]))
      rows = rows.map((row) => ({ ...row, main_unit: unitName.get(row.product_id) || "" }))
    }
    if (groupBy !== "customer") rows = await applyReportUnits(rows, { idField: "product_id", quantityFields: ["quantity", "bonus"], unitPriceFields: ["avg_price"] })
    const totals = isDiscount
      ? (() => { const before = rows.reduce((s, r) => s + r.before, 0), discount = rows.reduce((s, r) => s + r.discount, 0); return { rows: rows.length, before, discount, after: rows.reduce((s, r) => s + r.after, 0), percent: ratio(discount, before) } })()
      : { rows: rows.length, bonus_value: rows.reduce((s, r) => s + r.bonus_value, 0), amount: rows.reduce((s, r) => s + r.amount, 0) }
    return NextResponse.json({ view, side, group_by: groupBy, from_date: from, to_date: to, rows, totals }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Discount/bonus report error:", error)
    return NextResponse.json({ error: "تعذر تحميل التقرير" }, { status: 500 })
  }
}
