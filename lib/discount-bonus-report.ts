import sql from "@/lib/database"
import { loadSalesLines, type ProfitFilters } from "@/lib/sales-profit"

// تقارير الخصم والبونص (تقارير الأصناف) — مبنية على تقارير الشامل:
//   الخصم تفصيلي  (CDiscountRepInDetail): سطر لكل حركة صنف: المبلغ قبل الخصم، الخصم، النسبة، المبلغ بعد الخصم.
//                  خياران كالشامل: خصم الصنف (خصم السطر + خصم الحملة) وخصم الفاتورة (حصة السطر من خصم السند).
//   الخصم إجمالي  (StkTotalRep Type 2): نفس الأرقام مجمّعة لكل صنف (أو عميل، أو صنف وعميل).
//   البونص تفصيلي (CBonusReportInDetail): سطر لكل حركة فيها بونص: الكمية، البونص، الوحدة، السعر، قيمة البونص.
//   البونص إجمالي (StkTotalRep Type 1): الكمية والبونص بالوحدة الرئيسية لكل صنف، نسبة البونص، متوسط السعر وقيمة البونص.
// مبيعات (فاتورة 12 − مرتجع 16) أو مشتريات (فاتورة 17 − مرتجع 19) كخيار «مبيعات/مشتريات» في الشامل. المرتجع يُطرح.
// المبالغ بعملة الأساس (سعر صرف السند) ودون الضريبة إن كانت الأسعار شاملة لها.

export const DISCOUNT_BONUS_VIEWS = ["discount-detail", "discount-total", "bonus-detail", "bonus-total"] as const
export type DiscountBonusView = (typeof DISCOUNT_BONUS_VIEWS)[number]
export type DiscountBonusSide = "sales" | "purchases"
export type DiscountBonusGroupBy = "item" | "customer" | "item_customer"

export const SIDE_TYPES: Record<DiscountBonusSide, { invoice: number; return: number }> = {
  sales: { invoice: 12, return: 16 },
  purchases: { invoice: 17, return: 19 },
}

const num = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0 }

export type DiscountBonusLine = {
  line_id: number; voucher_id: number; vch_type: number; vch_code: string; vch_date: string
  product_id: number; product_code: string; product_name: string; unit_name: string; unit_factor: number; group_name: string
  customer_id: number | null; customer_name: string; salesman_name: string; warehouse_name: string; branch_name: string
  quantity: number; bonus: number; price: number
  gross: number; item_discount: number; invoice_discount: number; net: number; bonus_value: number
}

/** أسطر الحركة مع تفصيل الخصم والبونص (الكميات بوحدة السطر، المرتجع بإشارة سالبة). */
export async function loadDiscountBonusLines(filters: Omit<ProfitFilters, "types" | "pricingWay">, side: DiscountBonusSide): Promise<DiscountBonusLine[]> {
  const types = SIDE_TYPES[side]
  const rows = await loadSalesLines({ ...filters, pricingWay: "average", types: [types.invoice, types.return] })
  return (rows as any[]).map((line) => {
    const sign = Number(line.vch_type) === types.return ? -1 : 1
    const rate = num(line.voucher_rate) || 1
    // الأسعار الشاملة للضريبة تُعرض دونها (كتقرير الأرباح)
    const vatDivisor = line.vat_included ? 1 + (num(line.vat_ratio) || num(line.vat_percent)) / 100 : 1
    const factor = sign * rate / vatDivisor
    const gross = num(line.qnty) * num(line.price)
    const itemDiscount = Math.min(gross, gross * num(line.discount_percent) / 100 + num(line.campaign_discount))
    const afterItem = Math.max(0, gross - itemDiscount)
    const subtotal = num(line.subtotal)
    const invoiceDiscount = Math.min(afterItem, line.discount_type === "amount"
      ? (subtotal > 0 ? num(line.discount_value) * afterItem / subtotal : 0)
      : afterItem * num(line.discount_value) / 100)
    return {
      line_id: Number(line.line_id), voucher_id: Number(line.voucher_id), vch_type: Number(line.vch_type), vch_code: line.vch_code || "", vch_date: line.vch_date || "",
      product_id: Number(line.product_id), product_code: line.product_code || "", product_name: line.product_name || "",
      unit_name: line.unit_name || "", unit_factor: num(line.unit_factor) || 1, group_name: line.group_name || "",
      customer_id: line.customer_id == null ? null : Number(line.customer_id), customer_name: line.customer_name || "",
      salesman_name: line.salesman_name || "", warehouse_name: line.warehouse_name || "", branch_name: line.branch_name || "",
      quantity: sign * num(line.qnty), bonus: sign * num(line.bonus), price: num(line.price) * rate / vatDivisor,
      gross: gross * factor, item_discount: itemDiscount * factor, invoice_discount: invoiceDiscount * factor,
      net: (afterItem - invoiceDiscount) * factor, bonus_value: num(line.bonus) * num(line.price) * factor,
    }
  })
}

/** الخصم حسب الخيارين: خصم الصنف و/أو خصم الفاتورة — المبلغ قبل الخصم = الصافي + الخصم المختار. */
export function pickDiscount(line: Pick<DiscountBonusLine, "item_discount" | "invoice_discount" | "net">, includeItem: boolean, includeInvoice: boolean) {
  const discount = (includeItem ? line.item_discount : 0) + (includeInvoice ? line.invoice_discount : 0)
  return { before: line.net + discount, discount, after: line.net }
}

export async function discountBonusMeta() {
  const [products, groups, warehouses, branches, accounts, salesmen] = await Promise.all([
    sql`SELECT id, product_code AS code, product_name AS name FROM products WHERE COALESCE(deleted,false)=false AND COALESCE(status,1)<>3 AND COALESCE(type,1)=1 ORDER BY product_code, product_name`,
    sql`SELECT id, group_code AS code, group_name AS name FROM item_groups WHERE COALESCE(status,1)<>3 ORDER BY group_code, group_name`,
    sql`SELECT id, warehouse_code AS code, warehouse_name AS name FROM warehouses WHERE COALESCE(status,1)<>3 ORDER BY warehouse_code`,
    sql`SELECT id, branch_code AS code, branch_name AS name FROM branches WHERE NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false) AND COALESCE(status,1)<>3 ORDER BY branch_code`,
    sql`SELECT a.id, a.code, a.name, ARRAY_AGG(DISTINCT h.vch_type) AS types FROM account_tbl a
        JOIN voucher_header_tbl h ON h.account_id = a.id AND h.vch_type IN (12,16,17,19)
        GROUP BY a.id, a.code, a.name ORDER BY a.code`,
    sql`SELECT id, code, name FROM salesmen ORDER BY code, name`,
  ])
  const option = (row: any) => ({ id: Number(row.id), code: row.code || "", name: row.name || "" })
  const hasType = (row: any, list: number[]) => (row.types || []).some((type: any) => list.includes(Number(type)))
  return {
    products: products.map(option), groups: groups.map(option), warehouses: warehouses.map(option), branches: branches.map(option),
    customers: accounts.filter((row: any) => hasType(row, [12, 16])).map(option),
    suppliers: accounts.filter((row: any) => hasType(row, [17, 19])).map(option),
    salesmen: salesmen.map(option),
  }
}
