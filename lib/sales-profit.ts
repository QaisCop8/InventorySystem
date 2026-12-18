import sql, { getTenantPool, queryRowsViaPool } from "@/lib/database"
import { getProductBalances } from "@/lib/item-inventory-reports"
import type { LineCost } from "@/lib/voucher-inventory-valuation"

// تقارير الأرباح — تسعير الإخراجات يتم داخل التقرير نفسه: تُعاد حركة المخزون زمنياً حتى نهاية الفترة
// ويُسجَّل لكل سطر مبيعات/مرتجع كلفة الوحدة لحظة خروجه حسب طريقة التسعير (متوسط/آخر شراء/FIFO).
// لا حاجة لتشغيل آلية "تسعير الإخراجات" مسبقاً كما في الشامل؛ وحفظ الكلفة على السندات اختياري.

export const SALES_INVOICE = 12
export const SALES_DELIVERY = 13
export const SALES_RETURN = 16
export type PricingWay = keyof LineCost
export type ProfitGroupBy = "item" | "line" | "invoice" | "customer" | "salesman" | "group" | "branch" | "warehouse" | "day" | "month"
export const PROFIT_GROUP_BY: ProfitGroupBy[] = ["item", "line", "invoice", "customer", "salesman", "group", "branch", "warehouse", "day", "month"]

export type ProfitFilters = {
  from: string
  to: string
  pricingWay: PricingWay
  types: number[]
  productIds: number[]
  groupIds: number[]
  warehouseIds: number[]
  branchIds: number[]
  customerIds: number[]
  salesmanIds: number[]
  voucherCode: string
}

export type ProfitLine = {
  line_id: number; voucher_id: number; vch_type: number; vch_code: string; vch_date: string
  product_id: number; product_code: string; product_name: string; unit_name: string; group_id: number | null; group_name: string
  customer_id: number | null; customer_name: string; salesman_id: number | null; salesman_name: string
  branch_id: number | null; branch_name: string; warehouse_id: number | null; warehouse_name: string
  quantity: number; bonus: number; unit_factor: number; voucher_rate: number
  sale_total: number; cost_rate: number; cost_total: number; bonus_cost: number; profit: number; priced: boolean
}

const num = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0 }

/** أسطر سندات الأصناف (أي أنواع في filters.types) مع بيانات السند والصنف — تستخدمها أيضاً تقارير الخصم والبونص */
export async function loadSalesLines(filters: ProfitFilters) {
  const values: unknown[] = [filters.from, filters.to, filters.types]
  const where = [
    // بصيغة يقدّر المخطط صفوفها (COALESCE(col,..) يُقدَّر بـ 0.5% فيختار حلقات متداخلة) — 2026-11-16
    "vh.vch_type = ANY($3::int[])", "vh.status IS DISTINCT FROM 3",
    "vh.vch_date >= $1::date", "vh.vch_date < ($2::date + INTERVAL '1 day')", "(p.type = 1 OR p.type IS NULL)",
  ]
  const add = (ids: number[], column: string) => { if (ids.length) { values.push(ids); where.push(`${column} = ANY($${values.length}::int[])`) } }
  add(filters.productIds, "vi.item_id"); add(filters.groupIds, "p.category_id"); add(filters.warehouseIds, "vi.store_id")
  add(filters.branchIds, "vh.branch_id"); add(filters.customerIds, "vh.account_id"); add(filters.salesmanIds, "vh.salesman_id")
  if (filters.voucherCode) { values.push(filters.voucherCode); where.push(`vh.vch_code = $${values.length}`) }
  const pool = await getTenantPool()
  // أعمدة اختيارية تُفحص مرة من information_schema بدل to_jsonb(row)->>'col' لكل سطر — كان to_jsonb يحوّل كل سطر
  // كاملاً إلى JSON فاستغرق كل من الاستعلامين ~6 ثوانٍ مع ~60 ألف سطر (2026-11-16)
  const optional = new Set((await pool.query(`SELECT table_name || '.' || column_name AS col FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name IN ('voucher_items_tbl', 'voucher_header_tbl')
      AND column_name IN ('pos_discount_percent', 'campaign_discount', 'vat_included', 'vat_percent')`)).rows.map((row: any) => String(row.col)))
  const itemCol = (alias: string, column: string, cast: string, fallback: string) =>
    optional.has(`voucher_items_tbl.${column}`) ? `COALESCE(${alias}.${column}::${cast}, ${fallback})` : fallback
  const headCol = (column: string, cast: string, fallback: string) =>
    optional.has(`voucher_header_tbl.${column}`) ? `COALESCE(h.${column}::${cast}, ${fallback})` : fallback
  // مجموع السند (لتوزيع خصمه) وحقول رأسه الاختيارية تُقرأ باستعلام ثانٍ مرة لكل سند ثم تُدمج — كانت تُحسب لكل سطر بيع
  // (to_jsonb لكل أسطر السند مع كل سطر) فاستغرق التقرير قرابة دقيقة مع آلاف الفواتير
  // أسطر البيع أرقام فقط (2026-12-01): كانت كل سطر يحمل ~10 نصوص (اسم الصنف/العميل/المندوب/الفرع/المستودع/المجموعة/
  // الوحدة/رقم السند…) مكررة لكل سطر، فتضخمت الذاكرة والنقل مع فترات طويلة (3 سنوات ⇐ مهلة الخادم). حقول السند تُقرأ
  // مرة لكل سند، والأسماء مرة لكل رقم، وتُشارك بين الأسطر بالمرجع.
  const lines = await queryRowsViaPool({ text: `
    SELECT vi.id AS line_id, vi.voucher_id, vi.item_id AS product_id, vi.unit_id, vi.store_id AS warehouse_id,
      COALESCE(vi.qnty, 0)::float8 AS qnty, COALESCE(vi.bonus, 0)::float8 AS bonus, COALESCE(vi.price, 0)::float8 AS price,
      (${itemCol("vi", "pos_discount_percent", "numeric", "COALESCE(vi.discount, 0)")})::float8 AS discount_percent,
      (${itemCol("vi", "campaign_discount", "numeric", "0")})::float8 AS campaign_discount,
      COALESCE(vi.vat_ratio, 0)::float8 AS vat_ratio, COALESCE(vi.delivery_item_id, 0) AS delivery_item_id
    FROM voucher_items_tbl vi
    JOIN voucher_header_tbl vh ON vh.id = vi.voucher_id
    JOIN products p ON p.id = vi.item_id
    -- خصم السند يوزَّع على الأسطر بنسبة صافي كل سطر من مجموع السند كاملاً (لا الأسطر المفلترة فقط).
    WHERE ${where.join(" AND ")}
    ORDER BY vh.vch_date, vh.id, vi.id`, params: values }, { workMem: "32MB" })
  if (!lines.length) return lines
  const ids = (key: string) => [...new Set(lines.map((line: any) => Number(line[key])).filter((id: number) => id > 0))]
  const voucherIds = ids("voucher_id"), productIds = ids("product_id")
  const [vouchers, products, unitFactors] = await Promise.all([
    queryRowsViaPool({ text: `
      WITH totals AS (
        SELECT line.voucher_id, SUM(GREATEST(0, COALESCE(line.qnty, 0) * COALESCE(line.price, 0)
          * (1 - ${itemCol("line", "pos_discount_percent", "numeric", "COALESCE(line.discount, 0)")} / 100)
          - ${itemCol("line", "campaign_discount", "numeric", "0")}))::float8 AS subtotal
        FROM voucher_items_tbl line WHERE line.voucher_id = ANY($1::int[])
        GROUP BY line.voucher_id
      )
      SELECT h.id, h.vch_type, h.vch_code, h.vch_date::date::text AS vch_date, h.account_id, h.salesman_id, h.branch_id,
        COALESCE(NULLIF(h.rate, 0), 1)::float8 AS voucher_rate, COALESCE(h.discount_type, 'percentage') AS discount_type,
        COALESCE(h.discount_value, 0)::float8 AS discount_value, totals.subtotal,
        ${headCol("vat_included", "boolean", "false")} AS vat_included,
        (${headCol("vat_percent", "numeric", "0")})::float8 AS vat_percent
      FROM voucher_header_tbl h LEFT JOIN totals ON totals.voucher_id = h.id
      WHERE h.id = ANY($1::int[])`, params: [voucherIds] }),
    pool.query(`SELECT id, product_code, product_name, currency_id, category_id, main_stock_id FROM products WHERE id = ANY($1::int[])`, [productIds]).then((r) => r.rows),
    pool.query(`SELECT DISTINCT ON (product_id, unit_id) product_id, unit_id, to_main_qnty FROM product_units WHERE product_id = ANY($1::int[]) ORDER BY product_id, unit_id, id`, [productIds]).then((r) => r.rows),
  ])
  const voucherById = new Map(vouchers.map((row: any) => [Number(row.id), row]))
  const accountIds = [...new Set(vouchers.map((row: any) => Number(row.account_id)).filter((id: number) => id > 0))]
  const [accounts, salesmen, branches, warehouses, units, groups] = await Promise.all([
    accountIds.length ? pool.query(`SELECT id, name FROM account_tbl WHERE id = ANY($1::int[])`, [accountIds]).then((r) => r.rows) : [],
    pool.query(`SELECT id, name FROM salesmen`).then((r) => r.rows),
    pool.query(`SELECT id, branch_name AS name FROM branches`).then((r) => r.rows),
    pool.query(`SELECT id, warehouse_name AS name FROM warehouses`).then((r) => r.rows),
    pool.query(`SELECT id, unit_name AS name FROM units`).then((r) => r.rows),
    pool.query(`SELECT id, group_name AS name FROM item_groups`).then((r) => r.rows),
  ])
  const names = (rows: any[]) => new Map<number, string | null>(rows.map((row: any) => [Number(row.id), row.name ?? null]))
  const accountName = names(accounts), salesmanName = names(salesmen), branchName = names(branches)
  const warehouseName = names(warehouses), unitName = names(units), groupName = names(groups)
  const productById = new Map(products.map((row: any) => [Number(row.id), row]))
  const factorOf = new Map(unitFactors.map((row: any) => [`${row.product_id}|${row.unit_id}`, Number(row.to_main_qnty) || 1]))
  // سعر صرف عملة الصنف بتاريخ السند (آخر سعر نشط حتى تاريخه، نفس ORDER BY rate_date DESC, id DESC) — جدول صغير
  // يُقرأ مرة ويُبحث فيه ثنائياً بدل استعلام فرعي لكل سطر
  const rateRows = (await pool.query(`SELECT currency_id, rate_date::date::text AS day, exchange_rate FROM exchange_rates
    WHERE COALESCE(is_active, true) ORDER BY currency_id, rate_date, id`)).rows
  const ratesByCurrency = new Map<number, { day: string; rate: number }[]>()
  for (const row of rateRows) {
    const list = ratesByCurrency.get(Number(row.currency_id)) || []
    list.push({ day: String(row.day), rate: Number(row.exchange_rate) })
    ratesByCurrency.set(Number(row.currency_id), list)
  }
  const rateCache = new Map<string, number>()
  const rateOn = (currencyId: number, day: string) => {
    const key = `${currencyId}|${day}`
    const cached = rateCache.get(key)
    if (cached !== undefined) return cached
    const list = ratesByCurrency.get(currencyId)
    let rate = 1
    if (list?.length) {
      let low = 0, high = list.length - 1, found = -1
      while (low <= high) { const mid = (low + high) >> 1; if (list[mid].day <= day) { found = mid; low = mid + 1 } else high = mid - 1 }
      rate = found < 0 ? 1 : (list[found].rate || 1)
    }
    rateCache.set(key, rate)
    return rate
  }
  // نفس حقول الاستعلام السابق، تُضاف للسطر نفسه (بلا نسخ) — النصوص مراجع مشتركة من الخرائط
  for (const line of lines as any[]) {
    const voucher: any = voucherById.get(Number(line.voucher_id)) || {}
    const product: any = productById.get(Number(line.product_id)) || {}
    const subGroup = groupName.has(Number(product.category_id)) ? Number(product.category_id) : null
    const mainGroup = groupName.has(Number(product.main_stock_id)) ? Number(product.main_stock_id) : null
    const subName = subGroup != null ? groupName.get(subGroup) : null
    line.vch_type = voucher.vch_type; line.vch_code = voucher.vch_code; line.vch_date = voucher.vch_date
    line.product_code = product.product_code; line.product_name = product.product_name
    line.unit_name = unitName.get(Number(line.unit_id)) ?? null
    line.group_id = subGroup ?? mainGroup
    line.group_name = subName ? subName : (mainGroup != null ? groupName.get(mainGroup) : null)
    line.customer_id = voucher.account_id ?? null; line.customer_name = accountName.get(Number(voucher.account_id)) ?? null
    line.salesman_id = voucher.salesman_id ?? null; line.salesman_name = salesmanName.get(Number(voucher.salesman_id)) ?? null
    line.branch_id = voucher.branch_id ?? null; line.branch_name = branchName.get(Number(voucher.branch_id)) ?? null
    line.warehouse_name = warehouseName.get(Number(line.warehouse_id)) ?? null
    line.unit_factor = factorOf.get(`${line.product_id}|${line.unit_id}`) || 1
    line.voucher_rate = voucher.voucher_rate ?? 1
    line.discount_type = voucher.discount_type ?? "percentage"; line.discount_value = voucher.discount_value ?? 0
    line.vat_included = voucher.vat_included ?? false; line.vat_percent = voucher.vat_percent ?? 0; line.subtotal = voucher.subtotal ?? null
    line.product_rate = rateOn(Number(product.currency_id), String(voucher.vch_date || "").slice(0, 10))
  }
  return lines
}

/** صافي قيمة السطر بعملة الأساس بعد خصم السطر والحملة وحصته من خصم السند ودون الضريبة. */
function netSaleAmount(line: any) {
  const raw = Math.max(0, num(line.qnty) * num(line.price) * (1 - num(line.discount_percent) / 100) - num(line.campaign_discount))
  const subtotal = num(line.subtotal)
  const headerDiscount = line.discount_type === "amount" ? (subtotal > 0 ? num(line.discount_value) * raw / subtotal : 0) : raw * num(line.discount_value) / 100
  let net = Math.max(0, raw - headerDiscount)
  if (line.vat_included) net /= 1 + (num(line.vat_ratio) || num(line.vat_percent)) / 100
  return net * num(line.voucher_rate)
}

export async function computeSalesProfitLines(filters: ProfitFilters): Promise<ProfitLine[]> {
  // كلفة كل سطر حركة لحظة خروجه — تُحسب على كل المستودعات والفروع (كلفة الصنف على مستوى الشركة).
  const lineCosts = new Map<number, LineCost>()
  const replay = (productIds: number[]) => getProductBalances(0, filters.to, 0, "", { productIds, includeUnposted: true }, (line, cost) => { lineCosts.set(Number(line.id), cost) })
  // فاتورة واحدة أو مجموعة أصناف: الأصناف المباعة قليلة، فتُعاد حركة مخزونها فقط بعد قراءة المبيعات.
  // غير ذلك تُعاد حركة الأصناف المختارة (أو الكل) بالتوازي مع قراءة المبيعات — كانت متتالية (2026-11-16)
  const narrow = Boolean(filters.voucherCode) || filters.groupIds.length > 0
  const [sales, parallelBalances] = await Promise.all([loadSalesLines(filters), narrow ? Promise.resolve(null) : replay(filters.productIds)])
  if (!sales.length) return []
  const balances = parallelBalances ?? await replay([...new Set(sales.map((line: any) => Number(line.product_id)))])
  const finalCosts = new Map<number, LineCost>(balances.map((row: any) => [Number(row.id), { average: num(row.average_cost), last: num(row.last_incoming_cost), fifo: num(row.fifo_cost) }]))
  return sales.map((line: any) => {
    // سطر فاتورة مرتبط بإرسالية: البضاعة خرجت مع الإرسالية، فكلفته هي كلفة سطر الإرسالية.
    const cost = lineCosts.get(Number(line.delivery_item_id) || Number(line.line_id)) || lineCosts.get(Number(line.line_id)) || finalCosts.get(Number(line.product_id))
    const factor = num(line.unit_factor) || 1
    const mainUnitCost = Math.max(0, num(cost?.[filters.pricingWay])) * num(line.product_rate || 1)
    return buildProfitLine(line, mainUnitCost * factor)
  })
}

/**
 * أسطر المبيعات/المرتجعات بصافي قيمتها وكمياتها دون حساب الكلفة (بلا إعادة حركة المخزون) — لتقرير الأصناف الأكثر
 * مبيعاً. نفس فلاتر وصافي قيمة computeSalesProfitLines؛ الكلفة والربح صفر.
 */
export async function computeSalesAmountLines(filters: ProfitFilters): Promise<ProfitLine[]> {
  const sales = await loadSalesLines(filters)
  return sales.map((line: any) => buildProfitLine(line, 0))
}

function buildProfitLine(line: any, costRate: number): ProfitLine {
    const type = Number(line.vch_type)
    const sign = type === SALES_RETURN ? -1 : 1
    const factor = num(line.unit_factor) || 1
    const quantity = sign * num(line.qnty), bonus = sign * num(line.bonus)
    const saleTotal = sign * netSaleAmount(line)
    const costTotal = quantity * costRate, bonusCost = bonus * costRate
    return {
      line_id: Number(line.line_id), voucher_id: Number(line.voucher_id), vch_type: type, vch_code: line.vch_code, vch_date: line.vch_date,
      product_id: Number(line.product_id), product_code: line.product_code || "", product_name: line.product_name || "", unit_name: line.unit_name || "",
      group_id: line.group_id == null ? null : Number(line.group_id), group_name: line.group_name || "بدون مجموعة",
      customer_id: line.customer_id == null ? null : Number(line.customer_id), customer_name: line.customer_name || "بدون عميل",
      salesman_id: line.salesman_id == null ? null : Number(line.salesman_id), salesman_name: line.salesman_name || "بدون مندوب",
      branch_id: line.branch_id == null ? null : Number(line.branch_id), branch_name: line.branch_name || "-",
      warehouse_id: line.warehouse_id == null ? null : Number(line.warehouse_id), warehouse_name: line.warehouse_name || "-",
      quantity, bonus, unit_factor: factor, voucher_rate: num(line.voucher_rate) || 1,
      sale_total: saleTotal, cost_rate: costRate, cost_total: costTotal, bonus_cost: bonusCost,
      profit: saleTotal - costTotal - bonusCost, priced: costRate > 0,
    }
}

const GROUP_KEYS: Record<ProfitGroupBy, (line: ProfitLine) => { key: string; label: string; code?: string; extra?: Record<string, unknown> }> = {
  item: (line) => ({ key: `p${line.product_id}`, label: line.product_name, code: line.product_code, extra: { unit_name: line.unit_name, group_name: line.group_name } }),
  line: (line) => ({ key: `l${line.line_id}`, label: line.product_name, code: line.product_code, extra: { vch_code: line.vch_code, vch_date: line.vch_date, vch_type: line.vch_type, voucher_id: line.voucher_id, customer_name: line.customer_name, warehouse_name: line.warehouse_name, unit_name: line.unit_name } }),
  invoice: (line) => ({ key: `v${line.voucher_id}`, label: line.vch_code, extra: { vch_date: line.vch_date, vch_type: line.vch_type, voucher_id: line.voucher_id, customer_name: line.customer_name, salesman_name: line.salesman_name } }),
  customer: (line) => ({ key: `c${line.customer_id ?? 0}`, label: line.customer_name }),
  salesman: (line) => ({ key: `s${line.salesman_id ?? 0}`, label: line.salesman_name }),
  group: (line) => ({ key: `g${line.group_id ?? 0}`, label: line.group_name }),
  branch: (line) => ({ key: `b${line.branch_id ?? 0}`, label: line.branch_name }),
  warehouse: (line) => ({ key: `w${line.warehouse_id ?? 0}`, label: line.warehouse_name }),
  day: (line) => ({ key: line.vch_date, label: line.vch_date }),
  month: (line) => ({ key: line.vch_date.slice(0, 7), label: line.vch_date.slice(0, 7) }),
}

export function groupSalesProfit(lines: ProfitLine[], groupBy: ProfitGroupBy) {
  const groups = new Map<string, any>()
  const keyOf = GROUP_KEYS[groupBy]
  for (const line of lines) {
    const { key, label, code, extra } = keyOf(line)
    const row = groups.get(key) || { key, label, code: code || "", ...extra, quantity: 0, bonus: 0, sale_total: 0, cost_total: 0, bonus_cost: 0, profit: 0, unpriced_lines: 0, lines: 0 }
    // الكميات تُجمع بالوحدة الرئيسية عند تجميع أكثر من وحدة للصنف نفسه.
    const toMain = groupBy === "line" ? 1 : line.unit_factor
    row.quantity += line.quantity * toMain; row.bonus += line.bonus * toMain
    row.sale_total += line.sale_total; row.cost_total += line.cost_total; row.bonus_cost += line.bonus_cost; row.profit += line.profit
    row.lines += 1; if (!line.priced) row.unpriced_lines += 1
    groups.set(key, row)
  }
  const totals = lines.reduce((sum, line) => ({ sale_total: sum.sale_total + line.sale_total, cost_total: sum.cost_total + line.cost_total, bonus_cost: sum.bonus_cost + line.bonus_cost, profit: sum.profit + line.profit }), { sale_total: 0, cost_total: 0, bonus_cost: 0, profit: 0 })
  const rows = [...groups.values()].map((row) => {
    const cost = row.cost_total + row.bonus_cost
    return {
      ...row,
      sale_rate: row.quantity ? row.sale_total / row.quantity : 0,
      cost_rate: row.quantity + row.bonus ? cost / (row.quantity + row.bonus) : 0,
      profit_margin: row.sale_total ? (row.profit / row.sale_total) * 100 : 0,
      markup: cost ? (row.profit / cost) * 100 : 0,
      sale_share: totals.sale_total ? (row.sale_total / totals.sale_total) * 100 : 0,
      profit_share: totals.profit ? (row.profit / totals.profit) * 100 : 0,
    }
  })
  if (groupBy === "day" || groupBy === "month" || groupBy === "line") rows.sort((left, right) => String(left.key).localeCompare(String(right.key)) || 0)
  else rows.sort((left, right) => right.profit - left.profit)
  return { rows, totals: { ...totals, lines: lines.length, unpriced_lines: lines.filter((line) => !line.priced).length, profit_margin: totals.sale_total ? (totals.profit / totals.sale_total) * 100 : 0 } }
}

/** حفظ الكلفة المحسوبة على أسطر السندات (cost_price بعملة السند ولوحدة السطر) — تستخدمها عمولات المندوبين. */
export async function saveSalesCostPrices(lines: ProfitLine[]) {
  const priced = lines.filter((line) => line.priced)
  if (!priced.length) return 0
  const pool = await getTenantPool()
  const result = await pool.query(
    `UPDATE voucher_items_tbl vi SET cost_price = u.cost FROM unnest($1::int[], $2::float8[]) AS u(id, cost) WHERE vi.id = u.id`,
    [priced.map((line) => line.line_id), priced.map((line) => line.cost_rate / (line.voucher_rate || 1))],
  )
  return result.rowCount || 0
}

/** بحث فواتير المبيعات والمرتجعات (غير المحذوفة) لاختيار فاتورة في تقرير أرباح فاتورة معينة. */
export async function searchProfitVouchers(options: { search: string; from?: string; to?: string; types: number[] }) {
  const search = options.search.trim()
  const values: unknown[] = [options.types]
  const where = ["vh.vch_type = ANY($1::int[])", "COALESCE(vh.status, 1) <> 3"]
  if (options.from) { values.push(options.from); where.push(`vh.vch_date >= $${values.length}::date`) }
  if (options.to) { values.push(options.to); where.push(`vh.vch_date < ($${values.length}::date + INTERVAL '1 day')`) }
  if (search) { values.push(`%${search}%`); where.push(`(vh.vch_code ILIKE $${values.length} OR acc.name ILIKE $${values.length} OR acc.code ILIKE $${values.length})`) }
  const pool = await getTenantPool()
  return (await pool.query(`
    SELECT vh.id, vh.vch_code, vh.vch_date::date::text AS vch_date, vh.vch_type, COALESCE(vh.status, 1) AS status,
      acc.code AS customer_code, acc.name AS customer_name, b.branch_name, COALESCE(vh.amount, 0) AS amount,
      (SELECT COUNT(*)::int FROM voucher_items_tbl vi WHERE vi.voucher_id = vh.id) AS lines
    FROM voucher_header_tbl vh
    LEFT JOIN account_tbl acc ON acc.id = vh.account_id
    LEFT JOIN branches b ON b.id = vh.branch_id
    WHERE ${where.join(" AND ")}
    ORDER BY vh.vch_date DESC, vh.id DESC
    LIMIT 200`, values)).rows
}

/** الأصناف التي لها مبيعات أو مرتجعات مرحَّلة خلال الفترة — لتقرير تكلفة مبيعات صنف. */
export async function soldItemsInPeriod(from: string, to: string) {
  return sql`
    SELECT p.id, p.product_code AS code, p.product_name AS name
    FROM products p
    WHERE COALESCE(p.type, 1) = 1 AND EXISTS (
      SELECT 1 FROM voucher_items_tbl vi JOIN voucher_header_tbl vh ON vh.id = vi.voucher_id
      WHERE vi.item_id = p.id AND vh.vch_type IN (12, 16) AND COALESCE(vh.status, 1) <> 3
        AND vh.vch_date >= ${from}::date AND vh.vch_date < (${to}::date + INTERVAL '1 day'))
    ORDER BY p.product_code, p.product_name`
}

export async function salesProfitMeta() {
  const [products, groups, warehouses, branches, customers, salesmen] = await Promise.all([
    sql`SELECT id, product_code AS code, product_name AS name FROM products WHERE COALESCE(deleted,false)=false AND COALESCE(status,1)<>3 AND COALESCE(type,1)=1 ORDER BY product_code, product_name`,
    sql`SELECT id, group_code AS code, group_name AS name FROM item_groups WHERE COALESCE(status,1)<>3 ORDER BY group_code, group_name`,
    sql`SELECT id, warehouse_code AS code, warehouse_name AS name FROM warehouses WHERE COALESCE(status,1)<>3 ORDER BY warehouse_code`,
    sql`SELECT id, branch_code AS code, branch_name AS name FROM branches WHERE NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false) AND COALESCE(status,1)<>3 ORDER BY branch_code`,
    sql`SELECT a.id, a.code, a.name FROM account_tbl a WHERE a.id IN (SELECT DISTINCT account_id FROM voucher_header_tbl WHERE vch_type IN (12,16) AND account_id IS NOT NULL) ORDER BY a.code`,
    sql`SELECT id, code, name FROM salesmen ORDER BY code, name`,
  ])
  return { products, groups, warehouses, branches, customers, salesmen }
}

/**
 * عمولات المندوبين تقرأ vi.cost_price المخزّنة، وكانت لا تُملأ إلا بزر حفظ الكلفة في تقرير الأرباح فتظهر
 * الكلفة صفراً والربح 100% (2026-11-18). تملأ هذه الدالة كلفة أسطر المبيعات/المرتجعات الناقصة في الفترة فقط
 * (أصناف هذه الأسطر وحدها تُعاد حركة مخزونها) — لا تمس الأسطر المسعّرة سابقاً.
 */
export async function fillMissingSalesCosts(from: string, to: string, pricingWay: PricingWay = "average") {
  const missing = await sql`SELECT vi.id, vi.item_id FROM voucher_items_tbl vi JOIN voucher_header_tbl vh ON vh.id = vi.voucher_id
    WHERE vh.vch_type IN (${SALES_INVOICE}, ${SALES_RETURN}) AND vh.status IS DISTINCT FROM 3 AND vh.salesman_id IS NOT NULL
      AND vh.vch_date >= ${from}::date AND vh.vch_date < (${to}::date + INTERVAL '1 day')
      AND COALESCE(vi.cost_price, 0) = 0 AND COALESCE(vi.qnty, 0) <> 0 AND vi.item_id IS NOT NULL`
  if (!missing.length) return 0
  const ids = new Set(missing.map((row: any) => Number(row.id)))
  const lines = await computeSalesProfitLines({
    from, to, pricingWay, types: [SALES_INVOICE, SALES_RETURN],
    productIds: [...new Set<number>(missing.map((row: any) => Number(row.item_id)))],
    groupIds: [], warehouseIds: [], branchIds: [], customerIds: [], salesmanIds: [], voucherCode: "",
  })
  return saveSalesCostPrices(lines.filter((line) => ids.has(line.line_id)))
}
