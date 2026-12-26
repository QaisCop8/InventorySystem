import sql from "@/lib/database"
import { buildCommissionStatements } from "@/lib/salesman-commission-reports"
import { calculateCommission, reverseCommission, selectCommissionRule, type CommissionRule } from "@/lib/salesman-commission"
import { runSchemaOnce } from "@/lib/schema-once"
import { fillMissingSalesCosts } from "@/lib/sales-profit"

// عمولات المندوبين — كل القراءات والعمليات خلف شاشات components/salesmen/commissions (لوحة، قواعد، أهداف، ربط
// مقبوضات، احتساب واعتماد، كشوف وصرف). المسار app/api/salesman-commissions/route.ts يفحص الصلاحية ويستدعي هذه الدوال.
//
// دورة العمولة: calculated (بانتظار الاعتماد) ⇐ approved (معتمدة) ⇐ posted (مصروفة جزئياً) ⇐ paid، أو cancelled.

type Row = Record<string, any>
export type CommissionFilters = { from: string; to: string; salesmanId: number; branchId: number; currencyId: number; customerId: number }
/** صلاحية المستخدم على فرع حركة بعينها — كل عملية تفحص فرع كل سطر تلمسه، لا فرع المستخدم الافتراضي فقط */
export type BranchCheck = (branchId: number) => Promise<void>

export class CommissionError extends Error {
  constructor(message: string, public status = 400) { super(message); this.name = "CommissionError" }
}
const EPSILON = 0.009
const num = (value: unknown, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback)
const idOrNull = (value: unknown) => num(value) || null
const day = (value: unknown) => String(value || "").slice(0, 10)
const money = (value: number) => (Math.round(value * 100) / 100).toLocaleString("en-US")
export const validDate = (value: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) && Number.isFinite(Date.parse(String(value))) && new Date(String(value)).toISOString().slice(0, 10) === value

export async function ensureCommissionTables() { return runSchemaOnce("lib/salesman-commission-service.ts#ensureCommissionTables", async () => {
  await sql`CREATE TABLE IF NOT EXISTS salesman_commission_rules (
    id BIGSERIAL PRIMARY KEY, salesman_id INTEGER REFERENCES salesmen(id), name VARCHAR(160) NOT NULL,
    basis VARCHAR(24) NOT NULL DEFAULT 'sales', commission_percent NUMERIC(9,4) NOT NULL DEFAULT 0,
    customer_id INTEGER, item_id INTEGER, item_group_id INTEGER, warehouse_id INTEGER, branch_id INTEGER, currency_id INTEGER,
    minimum_sales NUMERIC(18,4) NOT NULL DEFAULT 0, tiers JSONB NOT NULL DEFAULT '[]'::jsonb,
    effective_from DATE NOT NULL, effective_to DATE, is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`
  await sql`CREATE TABLE IF NOT EXISTS salesman_commission_transactions (
    id BIGSERIAL PRIMARY KEY, rule_id BIGINT NOT NULL, salesman_id INTEGER NOT NULL REFERENCES salesmen(id), branch_id INTEGER,
    source_type VARCHAR(20) NOT NULL, source_id INTEGER NOT NULL, source_item_id INTEGER NOT NULL DEFAULT 0,
    invoice_id INTEGER NOT NULL, invoice_date DATE NOT NULL, invoice_type INTEGER, commission_basis VARCHAR(24), customer_id INTEGER, item_id INTEGER, item_group_id INTEGER, warehouse_id INTEGER, currency_id INTEGER, quantity NUMERIC(18,4) NOT NULL DEFAULT 0,
    net_sales NUMERIC(18,4) NOT NULL DEFAULT 0, cost_amount NUMERIC(18,4) NOT NULL DEFAULT 0, gross_profit NUMERIC(18,4) NOT NULL DEFAULT 0,
    collected_amount NUMERIC(18,4) NOT NULL DEFAULT 0, commission_rate NUMERIC(9,4) NOT NULL DEFAULT 0,
    commission_amount NUMERIC(18,4) NOT NULL DEFAULT 0, return_amount NUMERIC(18,4) NOT NULL DEFAULT 0,
    final_commission NUMERIC(18,4) NOT NULL DEFAULT 0, status VARCHAR(16) NOT NULL DEFAULT 'calculated', payment_voucher_id INTEGER,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(rule_id,source_type,source_id,source_item_id)
  )`
  await sql`ALTER TABLE salesman_commission_transactions ADD COLUMN IF NOT EXISTS branch_id INTEGER`
  await sql`ALTER TABLE salesman_commission_transactions ADD COLUMN IF NOT EXISTS invoice_type INTEGER`
  await sql`ALTER TABLE salesman_commission_transactions ADD COLUMN IF NOT EXISTS commission_basis VARCHAR(24)`
  await sql`ALTER TABLE salesman_commission_transactions ADD COLUMN IF NOT EXISTS item_group_id INTEGER`
  await sql`ALTER TABLE salesman_commission_transactions ADD COLUMN IF NOT EXISTS warehouse_id INTEGER`
  await sql`ALTER TABLE salesman_commission_transactions ADD COLUMN IF NOT EXISTS currency_id INTEGER`
  await sql`CREATE TABLE IF NOT EXISTS salesman_commission_collections (
    id BIGSERIAL PRIMARY KEY, receipt_id INTEGER NOT NULL REFERENCES voucher_header_tbl(id), invoice_id INTEGER NOT NULL REFERENCES voucher_header_tbl(id),
    applied_amount NUMERIC(18,4) NOT NULL CHECK(applied_amount > 0), allocation_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_by INTEGER, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(receipt_id,invoice_id)
  )`
  await sql`ALTER TABLE salesman_commission_collections DROP CONSTRAINT IF EXISTS salesman_commission_collections_receipt_id_invoice_id_key`
  await sql`ALTER TABLE salesman_commission_transactions ADD COLUMN IF NOT EXISTS original_invoice_id INTEGER`
  await sql`ALTER TABLE salesman_commission_transactions ADD COLUMN IF NOT EXISTS calculated_by INTEGER`
  await sql`CREATE INDEX IF NOT EXISTS salesman_commission_source_idx ON salesman_commission_transactions(source_type,source_id,source_item_id)`
  await sql`CREATE TABLE IF NOT EXISTS salesman_commission_audit (
    id BIGSERIAL PRIMARY KEY, transaction_id BIGINT REFERENCES salesman_commission_transactions(id),
    action VARCHAR(30) NOT NULL, user_id INTEGER, details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`
  await sql`CREATE TABLE IF NOT EXISTS salesman_targets (
    id BIGSERIAL PRIMARY KEY, salesman_id INTEGER NOT NULL REFERENCES salesmen(id), period_from DATE NOT NULL, period_to DATE NOT NULL,
    sales_target NUMERIC(18,4) NOT NULL DEFAULT 0, collection_target NUMERIC(18,4) NOT NULL DEFAULT 0,
    profit_target NUMERIC(18,4) NOT NULL DEFAULT 0, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(salesman_id,period_from,period_to)
  )`
  await sql`ALTER TABLE salesman_targets ADD COLUMN IF NOT EXISTS branch_id INTEGER`
  await sql`ALTER TABLE salesman_targets ADD COLUMN IF NOT EXISTS currency_id INTEGER`
  await sql`ALTER TABLE salesman_targets DROP CONSTRAINT IF EXISTS salesman_targets_salesman_id_period_from_period_to_key`
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS salesman_targets_scope_idx ON salesman_targets(salesman_id,period_from,period_to,branch_id,currency_id)`
  await sql`ALTER TABLE salesman_commission_rules ADD COLUMN IF NOT EXISTS tier_metric VARCHAR(24) NOT NULL DEFAULT 'sales'`
  await sql`CREATE TABLE IF NOT EXISTS salesman_commission_payments (
    id BIGSERIAL PRIMARY KEY, transaction_id BIGINT NOT NULL REFERENCES salesman_commission_transactions(id),
    payment_voucher_id INTEGER NOT NULL, amount NUMERIC(18,4) NOT NULL CHECK(amount > 0), payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_by INTEGER, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`
}) }

// ───── القراءات ─────

// صافي كل فاتورة/مرتجع: أسطرها بعد خصم السطر والحملة ثم خصم الفاتورة. المرتجع بإشارة سالبة (sign).
const NET_INVOICES = `
  SELECT v.id, v.salesman_id, v.branch_id, v.currency_id, v.account_id, v.vch_type, v.vch_date::date AS day,
    CASE WHEN v.vch_type = 16 THEN -1 ELSE 1 END AS sign, l.cost,
    GREATEST(0, l.subtotal - CASE WHEN v.discount_type = 'amount' THEN COALESCE(v.discount_value, 0) ELSE l.subtotal * COALESCE(v.discount_value, 0) / 100 END) AS net
  FROM voucher_header_tbl v
  JOIN LATERAL (
    SELECT SUM(vi.qnty * vi.price * (1 - COALESCE(vi.pos_discount_percent, vi.discount, 0) / 100) - COALESCE(vi.campaign_discount, 0)) AS subtotal,
      SUM(vi.qnty * COALESCE(vi.cost_price, 0)) AS cost
    FROM voucher_items_tbl vi WHERE vi.voucher_id = v.id
  ) l ON l.subtotal IS NOT NULL
  WHERE v.vch_type IN (12, 16) AND v.status = 2 AND v.salesman_id IS NOT NULL`

// عميل السند: في سند القبض «على حساب» (to_account_id)، وفي الفاتورة account_id — مثل lib/invoice-settlements.ts
const RECEIPT_PARTY = "COALESCE(r.to_account_id, r.account_id)"

export async function commissionMeta(branchIds: number[], full: boolean) {
  const [salesmen, branches, currencies] = await Promise.all([
    sql`SELECT id, code, name, sales_commission_percent, collection_commission_percent FROM salesmen WHERE COALESCE(is_active, true) ORDER BY name`,
    sql`SELECT id, branch_name AS name FROM branches WHERE id = ANY(${branchIds}::int[]) ORDER BY id`,
    sql`SELECT id, currency_code AS code, currency_name AS name FROM currency WHERE COALESCE(is_active, true) ORDER BY id`,
  ])
  if (!full) return { salesmen, branches, currencies }
  const [customers, products, groups, warehouses] = await Promise.all([
    sql`SELECT id, code, name FROM account_tbl WHERE COALESCE(status, 1) <> 3 AND type IN (2, 3, 5) ORDER BY name`,
    sql`SELECT id, product_code AS code, product_name AS name FROM products WHERE COALESCE(deleted, false) = false AND COALESCE(status, 1) <> 3 ORDER BY product_name`,
    sql`SELECT id, group_name AS name FROM item_groups WHERE COALESCE(status, 1) = 1 ORDER BY group_name`,
    sql`SELECT id, warehouse_code AS code, warehouse_name AS name FROM warehouses WHERE COALESCE(status, 1) <> 3 ORDER BY warehouse_name`,
  ])
  return { salesmen, branches, currencies, customers, products, groups, warehouses }
}

export async function commissionDashboard(f: CommissionFilters, branchIds: number[]) {
  // كلفة الأسطر غير المسعّرة تُحسب أولاً، وإلا تظهر الكلفة صفراً والربح 100%
  await fillMissingSalesCosts(f.from, f.to)
  const [sales, collected, commissions, trendSales, trendCommission, targets, todo] = await Promise.all([
    sql`SELECT n.salesman_id, n.currency_id,
        SUM(CASE WHEN n.sign = 1 THEN n.net ELSE 0 END)::float AS sales, SUM(CASE WHEN n.sign = -1 THEN n.net ELSE 0 END)::float AS returns,
        SUM(n.sign * n.net)::float AS net_sales, SUM(n.sign * (n.net - n.cost))::float AS profit,
        COUNT(*) FILTER (WHERE n.sign = 1)::int AS invoices, COUNT(DISTINCT n.account_id)::int AS customers
      FROM (${sql.unsafe(NET_INVOICES)} AND v.vch_date >= ${f.from}::date AND v.vch_date < (${f.to}::date + 1) AND v.branch_id = ANY(${branchIds}::int[])
        AND (${f.salesmanId}::int = 0 OR v.salesman_id = ${f.salesmanId}::int)) n
      GROUP BY n.salesman_id, n.currency_id`,
    sql`SELECT i.salesman_id, i.currency_id, SUM(a.applied_amount)::float AS collected
      FROM salesman_commission_collections a JOIN voucher_header_tbl i ON i.id = a.invoice_id JOIN voucher_header_tbl r ON r.id = a.receipt_id
      WHERE i.status = 2 AND r.status = 2 AND i.salesman_id IS NOT NULL AND a.allocation_date BETWEEN ${f.from}::date AND ${f.to}::date
        AND i.branch_id = ANY(${branchIds}::int[]) AND (${f.salesmanId}::int = 0 OR i.salesman_id = ${f.salesmanId}::int)
      GROUP BY i.salesman_id, i.currency_id`,
    sql`SELECT salesman_id, currency_id, SUM(final_commission)::float AS commission FROM salesman_commission_transactions
      WHERE status <> 'cancelled' AND invoice_date BETWEEN ${f.from}::date AND ${f.to}::date AND branch_id = ANY(${branchIds}::int[])
        AND (${f.salesmanId}::int = 0 OR salesman_id = ${f.salesmanId}::int)
      GROUP BY salesman_id, currency_id`,
    sql`SELECT to_char(n.day, 'YYYY-MM') AS month, n.currency_id, SUM(n.sign * n.net)::float AS amount
      FROM (${sql.unsafe(NET_INVOICES)} AND v.vch_date >= (date_trunc('month', ${f.to}::date) - INTERVAL '5 months') AND v.vch_date < (${f.to}::date + 1)
        AND v.branch_id = ANY(${branchIds}::int[]) AND (${f.salesmanId}::int = 0 OR v.salesman_id = ${f.salesmanId}::int)) n
      GROUP BY 1, 2 ORDER BY 1`,
    sql`SELECT to_char(invoice_date, 'YYYY-MM') AS month, currency_id, SUM(final_commission)::float AS amount FROM salesman_commission_transactions
      WHERE status <> 'cancelled' AND invoice_date >= (date_trunc('month', ${f.to}::date) - INTERVAL '5 months') AND invoice_date <= ${f.to}::date
        AND branch_id = ANY(${branchIds}::int[]) AND (${f.salesmanId}::int = 0 OR salesman_id = ${f.salesmanId}::int)
      GROUP BY 1, 2 ORDER BY 1`,
    commissionTargets(f, branchIds),
    commissionTodo(branchIds),
  ])
  const names = new Map((await sql`SELECT id, name FROM salesmen` as Row[]).map((row) => [Number(row.id), row.name]))
  const people = new Map<string, Row>()
  const person = (row: Row) => {
    const key = `${row.salesman_id}:${row.currency_id}`
    if (!people.has(key)) people.set(key, { key, salesman_id: Number(row.salesman_id), salesman_name: names.get(Number(row.salesman_id)) || "", currency_id: Number(row.currency_id), sales: 0, returns: 0, net_sales: 0, profit: 0, invoices: 0, customers: 0, collected: 0, commission: 0 })
    return people.get(key)!
  }
  for (const rows of [sales, collected, commissions]) for (const { salesman_id, currency_id, ...values } of rows as Row[]) Object.assign(person({ salesman_id, currency_id }), values)
  return { performance: [...people.values()].sort((a, b) => b.net_sales - a.net_sales), trend_sales: trendSales, trend_commission: trendCommission, targets, todo }
}

/** ما ينتظر المستخدم الآن (كل الفترات): عمولات غير معتمدة، مستحق للصرف، ومقبوضات مسدّدة لم تُربط بعد */
export async function commissionTodo(branchIds: number[]) {
  const [pending, payable, settlements] = await Promise.all([
    sql`SELECT currency_id, COUNT(*)::int AS count, SUM(final_commission)::float AS amount, MIN(invoice_date)::text AS first_date, MAX(invoice_date)::text AS last_date
      FROM salesman_commission_transactions WHERE status = 'calculated' AND branch_id = ANY(${branchIds}::int[]) GROUP BY currency_id`,
    commissionPayables(branchIds, 0),
    pendingSettlements(branchIds),
  ])
  const due = new Map<number, number>()
  for (const row of payable as Row[]) if (Number(row.payable) > EPSILON) due.set(Number(row.currency_id), (due.get(Number(row.currency_id)) || 0) + Number(row.payable))
  return { pending, payable: [...due].map(([currency_id, amount]) => ({ currency_id, amount })), settlements: settlements.length }
}

/** رصيد كل مندوب لكل فرع وعملة: المعتمد (بعد خصم المرتجعات) ناقص المصروف = المستحق للصرف الآن */
export async function commissionPayables(branchIds: number[], salesmanId: number) {
  return sql`SELECT t.salesman_id, s.name AS salesman_name, t.branch_id, b.branch_name, t.currency_id, cu.currency_code,
      SUM(CASE WHEN t.status IN ('approved', 'posted', 'paid') THEN t.final_commission ELSE 0 END)::float AS approved,
      SUM(CASE WHEN t.status = 'calculated' THEN t.final_commission ELSE 0 END)::float AS pending,
      SUM(COALESCE(p.paid, 0))::float AS paid,
      (SUM(CASE WHEN t.status IN ('approved', 'posted', 'paid') THEN t.final_commission ELSE 0 END) - SUM(COALESCE(p.paid, 0)))::float AS payable,
      MAX(p.last_payment)::text AS last_payment
    FROM salesman_commission_transactions t JOIN salesmen s ON s.id = t.salesman_id
    LEFT JOIN (SELECT transaction_id, SUM(amount) AS paid, MAX(payment_date) AS last_payment FROM salesman_commission_payments GROUP BY transaction_id) p ON p.transaction_id = t.id
    LEFT JOIN branches b ON b.id = t.branch_id LEFT JOIN currency cu ON cu.id = t.currency_id
    WHERE t.status <> 'cancelled' AND t.branch_id = ANY(${branchIds}::int[]) AND (${salesmanId}::int = 0 OR t.salesman_id = ${salesmanId}::int)
    GROUP BY t.salesman_id, s.name, t.branch_id, b.branch_name, t.currency_id, cu.currency_code
    ORDER BY payable DESC, s.name`
}

export async function commissionTransactions(f: CommissionFilters, branchIds: number[]) {
  return sql`SELECT t.id, t.salesman_id, s.name AS salesman_name, t.source_type, t.invoice_date::text AS invoice_date, t.invoice_id, v.vch_code AS invoice_code,
      t.customer_id, c.name AS customer_name, t.item_id, p.product_name AS item_name, t.branch_id, t.currency_id, cu.currency_code, t.commission_basis,
      t.net_sales::float AS net_sales, t.cost_amount::float AS cost_amount, t.gross_profit::float AS gross_profit, t.collected_amount::float AS collected_amount,
      t.commission_rate::float AS commission_rate, t.final_commission::float AS final_commission, t.status, r.name AS rule_name, t.rule_id::int AS rule_id,
      COALESCE((SELECT SUM(pm.amount) FROM salesman_commission_payments pm WHERE pm.transaction_id = t.id), 0)::float AS paid_amount
    FROM salesman_commission_transactions t JOIN salesmen s ON s.id = t.salesman_id
    LEFT JOIN voucher_header_tbl v ON v.id = t.invoice_id LEFT JOIN account_tbl c ON c.id = t.customer_id LEFT JOIN products p ON p.id = t.item_id
    LEFT JOIN currency cu ON cu.id = t.currency_id LEFT JOIN salesman_commission_rules r ON r.id = t.rule_id
    WHERE t.invoice_date BETWEEN ${f.from}::date AND ${f.to}::date AND t.branch_id = ANY(${branchIds}::int[])
      AND (${f.salesmanId}::int = 0 OR t.salesman_id = ${f.salesmanId}::int) AND (${f.currencyId}::int = 0 OR t.currency_id = ${f.currencyId}::int)
      AND (${f.customerId}::int = 0 OR t.customer_id = ${f.customerId}::int)
    ORDER BY t.invoice_date DESC, t.id DESC`
}

export async function commissionStatement(f: CommissionFilters, branchIds: number[]) {
  const [transactions, payments] = await Promise.all([
    sql`SELECT t.id, t.salesman_id, s.name AS salesman_name, t.currency_id, cu.currency_code, t.status, t.final_commission, t.invoice_date, t.source_type, v.vch_code AS invoice_code, c.name AS customer_name
      FROM salesman_commission_transactions t JOIN salesmen s ON s.id = t.salesman_id LEFT JOIN currency cu ON cu.id = t.currency_id
      LEFT JOIN voucher_header_tbl v ON v.id = t.invoice_id LEFT JOIN account_tbl c ON c.id = t.customer_id
      WHERE t.invoice_date <= ${f.to}::date AND t.branch_id = ANY(${branchIds}::int[]) AND t.salesman_id = ${f.salesmanId}::int AND t.currency_id = ${f.currencyId}::int`,
    sql`SELECT p.*, v.vch_code AS voucher_code FROM salesman_commission_payments p
      JOIN salesman_commission_transactions t ON t.id = p.transaction_id LEFT JOIN voucher_header_tbl v ON v.id = p.payment_voucher_id
      WHERE p.payment_date <= ${f.to}::date AND t.branch_id = ANY(${branchIds}::int[]) AND t.salesman_id = ${f.salesmanId}::int AND t.currency_id = ${f.currencyId}::int`,
  ])
  return buildCommissionStatements(transactions, payments, f.from, f.to)[0] || null
}

/** سندات الصرف المعتمدة من نفس الفرع والعملة التي بقي فيها مبلغ غير مخصّص لعمولة */
export async function payableVouchers(branchId: number, currencyId: number) {
  return sql`SELECT * FROM (
      SELECT v.id, v.vch_code, v.vch_date::date::text AS vch_date, v.amount::float AS amount, COALESCE(ta.name, a.name) AS account_name,
        (v.amount::numeric - COALESCE((SELECT SUM(p.amount) FROM salesman_commission_payments p WHERE p.payment_voucher_id = v.id), 0))::float AS remaining
      FROM voucher_header_tbl v LEFT JOIN account_tbl a ON a.id = v.account_id LEFT JOIN account_tbl ta ON ta.id = v.to_account_id
      WHERE v.vch_type = 5 AND v.status = 2 AND v.branch_id = ${branchId}::int AND v.currency_id = ${currencyId}::int
    ) x WHERE x.remaining > ${EPSILON}::float ORDER BY x.vch_date DESC, x.id DESC LIMIT 200`
}

export async function commissionAudit(f: CommissionFilters, branchIds: number[]) {
  return sql`SELECT a.id, a.created_at, a.action, a.details, t.salesman_id, s.name AS salesman_name, v.vch_code AS invoice_code, t.final_commission::float AS final_commission,
      cu.currency_code, COALESCE((SELECT u.username FROM user_settings u WHERE u.user_id::text = a.user_id::text LIMIT 1), a.user_id::text) AS user_name
    FROM salesman_commission_audit a JOIN salesman_commission_transactions t ON t.id = a.transaction_id JOIN salesmen s ON s.id = t.salesman_id
    LEFT JOIN voucher_header_tbl v ON v.id = t.invoice_id LEFT JOIN currency cu ON cu.id = t.currency_id
    WHERE t.branch_id = ANY(${branchIds}::int[]) AND a.created_at >= ${f.from}::date AND a.created_at < (${f.to}::date + 1)
      AND (${f.salesmanId}::int = 0 OR t.salesman_id = ${f.salesmanId}::int) ORDER BY a.id DESC LIMIT 1000`
}

export async function commissionRules(branchIds: number[]) {
  return sql`SELECT r.*, r.id::int AS id, r.commission_percent::float AS commission_percent, r.minimum_sales::float AS minimum_sales,
      r.effective_from::text AS effective_from, r.effective_to::text AS effective_to, s.name AS salesman_name, c.name AS customer_name, p.product_name AS item_name,
      g.group_name AS item_group_name, w.warehouse_name, b.branch_name, cu.currency_code,
      (SELECT COUNT(*) FROM salesman_commission_transactions t WHERE t.rule_id = r.id AND t.status <> 'cancelled')::int AS used_count
    FROM salesman_commission_rules r LEFT JOIN salesmen s ON s.id = r.salesman_id LEFT JOIN account_tbl c ON c.id = r.customer_id
    LEFT JOIN products p ON p.id = r.item_id LEFT JOIN item_groups g ON g.id = r.item_group_id LEFT JOIN warehouses w ON w.id = r.warehouse_id
    LEFT JOIN branches b ON b.id = r.branch_id LEFT JOIN currency cu ON cu.id = r.currency_id
    WHERE r.branch_id IS NULL OR r.branch_id = ANY(${branchIds}::int[]) ORDER BY r.is_active DESC, r.id DESC`
}

/** الأهداف المتقاطعة مع الفترة مع المتحقق الفعلي لكل هدف خلال فترته هو (لا فترة العرض) */
export async function commissionTargets(f: CommissionFilters, branchIds: number[]) {
  return sql`SELECT t.id::int AS id, t.salesman_id, s.name AS salesman_name, t.branch_id, b.branch_name, t.currency_id, cu.currency_code,
      t.period_from::text AS period_from, t.period_to::text AS period_to, t.sales_target::float AS sales_target, t.collection_target::float AS collection_target, t.profit_target::float AS profit_target,
      COALESCE(n.sales, 0)::float AS actual_sales, COALESCE(n.profit, 0)::float AS actual_profit, COALESCE(k.amount, 0)::float AS actual_collection
    FROM salesman_targets t JOIN salesmen s ON s.id = t.salesman_id LEFT JOIN branches b ON b.id = t.branch_id LEFT JOIN currency cu ON cu.id = t.currency_id
    LEFT JOIN LATERAL (SELECT SUM(x.sign * x.net) AS sales, SUM(x.sign * (x.net - x.cost)) AS profit
      FROM (${sql.unsafe(NET_INVOICES)} AND v.salesman_id = t.salesman_id AND v.branch_id = t.branch_id AND v.currency_id = t.currency_id
        AND v.vch_date >= t.period_from AND v.vch_date < (t.period_to + 1)) x) n ON true
    LEFT JOIN LATERAL (SELECT SUM(a.applied_amount) AS amount FROM salesman_commission_collections a
      JOIN voucher_header_tbl i ON i.id = a.invoice_id JOIN voucher_header_tbl r ON r.id = a.receipt_id
      WHERE i.status = 2 AND r.status = 2 AND i.salesman_id = t.salesman_id AND i.branch_id = t.branch_id AND i.currency_id = t.currency_id
        AND a.allocation_date BETWEEN t.period_from AND t.period_to) k ON true
    WHERE t.branch_id = ANY(${branchIds}::int[]) AND t.period_from <= ${f.to}::date AND t.period_to >= ${f.from}::date
      AND (${f.salesmanId}::int = 0 OR t.salesman_id = ${f.salesmanId}::int) AND (${f.currencyId}::int = 0 OR t.currency_id = ${f.currencyId}::int)
    ORDER BY t.period_from DESC, s.name`
}

export async function commissionCollections(f: CommissionFilters, branchIds: number[]) {
  return sql`SELECT a.id::int AS id, a.applied_amount::float AS applied_amount, a.allocation_date::text AS allocation_date, a.receipt_id, a.invoice_id,
      r.vch_code AS receipt_code, i.vch_code AS invoice_code, i.salesman_id, s.name AS salesman_name, i.account_id AS customer_id, c.name AS customer_name, cu.currency_code,
      (SELECT t.status FROM salesman_commission_transactions t WHERE t.source_type = 'collection' AND t.source_item_id = a.id LIMIT 1) AS commission_status
    FROM salesman_commission_collections a JOIN voucher_header_tbl r ON r.id = a.receipt_id JOIN voucher_header_tbl i ON i.id = a.invoice_id
    LEFT JOIN salesmen s ON s.id = i.salesman_id LEFT JOIN account_tbl c ON c.id = i.account_id LEFT JOIN currency cu ON cu.id = i.currency_id
    WHERE a.allocation_date BETWEEN ${f.from}::date AND ${f.to}::date AND i.branch_id = ANY(${branchIds}::int[])
      AND (${f.salesmanId}::int = 0 OR i.salesman_id = ${f.salesmanId}::int) ORDER BY a.allocation_date DESC, a.id DESC`
}

/** سندات قبض معتمدة بقي فيها مبلغ غير مربوط، ولعميلها فاتورة مندوب مفتوحة من نفس الفرع والعملة */
export async function openReceipts(branchIds: number[], salesmanId: number) {
  return sql`SELECT * FROM (
      SELECT r.id, r.vch_code, r.vch_date::date::text AS vch_date, r.amount::float AS amount, r.branch_id, r.currency_id, cu.currency_code,
        ${sql.unsafe(RECEIPT_PARTY)} AS customer_id, c.name AS customer_name,
        (r.amount::numeric - COALESCE((SELECT SUM(a.applied_amount) FROM salesman_commission_collections a WHERE a.receipt_id = r.id), 0))::float AS remaining
      FROM voucher_header_tbl r LEFT JOIN account_tbl c ON c.id = ${sql.unsafe(RECEIPT_PARTY)} LEFT JOIN currency cu ON cu.id = r.currency_id
      WHERE r.vch_type = 4 AND r.status = 2 AND r.branch_id = ANY(${branchIds}::int[])
    ) x WHERE x.remaining > ${EPSILON}::float AND EXISTS (
      SELECT 1 FROM voucher_header_tbl i WHERE i.vch_type = 12 AND i.status = 2 AND i.salesman_id IS NOT NULL AND i.account_id = x.customer_id
        AND i.branch_id = x.branch_id AND i.currency_id = x.currency_id AND (${salesmanId}::int = 0 OR i.salesman_id = ${salesmanId}::int)
        AND i.amount::numeric - COALESCE((SELECT SUM(a.applied_amount) FROM salesman_commission_collections a WHERE a.invoice_id = i.id), 0) > ${EPSILON}::numeric)
    ORDER BY x.vch_date DESC, x.id DESC LIMIT 500`
}

export async function openInvoices(receiptId: number, branchIds: number[]) {
  return sql`SELECT * FROM (
      SELECT i.id, i.vch_code, i.vch_date::date::text AS vch_date, i.amount::float AS amount, i.salesman_id, s.name AS salesman_name,
        (i.amount::numeric - COALESCE((SELECT SUM(a.applied_amount) FROM salesman_commission_collections a WHERE a.invoice_id = i.id), 0))::float AS remaining
      FROM voucher_header_tbl r JOIN voucher_header_tbl i ON i.account_id = ${sql.unsafe(RECEIPT_PARTY)} AND i.branch_id = r.branch_id AND i.currency_id = r.currency_id
      LEFT JOIN salesmen s ON s.id = i.salesman_id
      WHERE r.id = ${receiptId}::int AND r.vch_type = 4 AND r.branch_id = ANY(${branchIds}::int[]) AND i.vch_type = 12 AND i.status = 2 AND i.salesman_id IS NOT NULL
    ) x WHERE x.remaining > ${EPSILON}::float ORDER BY x.vch_date, x.id`
}

/** تسديدات مسجّلة في شاشة «تسديد الفواتير» (سند قبض ↔ فاتورة مندوب) لم تنعكس بعد على التحصيل */
async function pendingSettlements(branchIds: number[]): Promise<Row[]> {
  const [table] = await sql`SELECT to_regclass('public.invoice_settlements') IS NOT NULL AS ok`
  if (!table?.ok || !branchIds.length) return []
  return sql`SELECT * FROM (
      SELECT s.invoice_id, s.payment_id AS receipt_id, i.branch_id,
        (SUM(s.amount) - COALESCE((SELECT SUM(a.applied_amount) FROM salesman_commission_collections a WHERE a.receipt_id = s.payment_id AND a.invoice_id = s.invoice_id), 0))::float AS amount
      FROM invoice_settlements s JOIN voucher_header_tbl i ON i.id = s.invoice_id JOIN voucher_header_tbl r ON r.id = s.payment_id
      WHERE i.vch_type = 12 AND i.status = 2 AND i.salesman_id IS NOT NULL AND r.vch_type = 4 AND r.status = 2
        AND i.branch_id = r.branch_id AND i.currency_id = r.currency_id AND i.branch_id = ANY(${branchIds}::int[])
      GROUP BY s.invoice_id, s.payment_id, i.branch_id
    ) x WHERE x.amount > ${EPSILON}::float
      AND (SELECT i.amount::numeric - COALESCE(SUM(a.applied_amount), 0) FROM voucher_header_tbl i LEFT JOIN salesman_commission_collections a ON a.invoice_id = i.id WHERE i.id = x.invoice_id GROUP BY i.id) > ${EPSILON}::numeric
      AND (SELECT r.amount::numeric - COALESCE(SUM(a.applied_amount), 0) FROM voucher_header_tbl r LEFT JOIN salesman_commission_collections a ON a.receipt_id = r.id WHERE r.id = x.receipt_id GROUP BY r.id) > ${EPSILON}::numeric
    ORDER BY x.receipt_id, x.invoice_id`
}

// ───── العمليات (كلها داخل معاملة واحدة من المسار) ─────

export async function saveRule(data: Row, check: BranchCheck) {
  const basis = String(data.basis || "sales"), tierMetric = String(data.tier_metric || "sales")
  if (!String(data.name || "").trim()) throw new CommissionError("اسم القاعدة مطلوب")
  if (!["sales", "gross_profit", "collection", "tiered"].includes(basis) || !["sales", "sales_target", "profit_target", "collection_target"].includes(tierMetric)) throw new CommissionError("أساس العمولة غير صالح")
  if (!validDate(data.effective_from) || (data.effective_to && !validDate(data.effective_to))) throw new CommissionError("تواريخ سريان القاعدة غير صالحة")
  if (data.effective_to && data.effective_to < data.effective_from) throw new CommissionError("تاريخ نهاية السريان قبل تاريخ البداية")
  const percent = num(data.commission_percent, -1)
  if (basis !== "tiered" && !(percent > 0 && percent <= 100)) throw new CommissionError("نسبة العمولة يجب أن تكون أكبر من صفر ولا تتجاوز 100")
  const tiers = basis === "tiered" && Array.isArray(data.tiers) ? data.tiers.map((tier: Row) => ({ threshold: num(tier.threshold, -1), rate: num(tier.rate, -1) })).sort((a: Row, b: Row) => a.threshold - b.threshold) : []
  if (basis === "tiered" && (!tiers.length || tiers.some((tier: Row) => tier.threshold < 0 || tier.rate < 0 || tier.rate > 100))) throw new CommissionError("شرائح العمولة غير صالحة")
  if (new Set(tiers.map((tier: Row) => tier.threshold)).size !== tiers.length) throw new CommissionError("توجد شريحتان بنفس الحد")
  // تعديل القاعدة = نسخة جديدة وإيقاف القديمة: العمولات المحسوبة سابقاً تبقى مرتبطة بشروطها وقت الاحتساب
  if (num(data.id)) await lockRule(num(data.id), check)
  if (num(data.branch_id)) await check(num(data.branch_id))
  if (num(data.id)) await sql`UPDATE salesman_commission_rules SET is_active = false, updated_at = NOW() WHERE id = ${num(data.id)}`
  const collection = basis === "collection" // المقبوضات بلا صنف أو مستودع — شرط كهذا يجعل القاعدة لا تنطبق أبداً
  const rows = await sql`INSERT INTO salesman_commission_rules (salesman_id, name, basis, commission_percent, customer_id, item_id, item_group_id, warehouse_id, branch_id, currency_id, minimum_sales, tiers, effective_from, effective_to, is_active, tier_metric)
    VALUES (${idOrNull(data.salesman_id)}, ${String(data.name).trim().slice(0, 160)}, ${basis}, ${basis === "tiered" ? 0 : percent}, ${idOrNull(data.customer_id)}, ${collection ? null : idOrNull(data.item_id)}, ${collection ? null : idOrNull(data.item_group_id)},
      ${collection ? null : idOrNull(data.warehouse_id)}, ${idOrNull(data.branch_id)}, ${idOrNull(data.currency_id)}, ${Math.max(0, num(data.minimum_sales))}, ${JSON.stringify(tiers)}::jsonb, ${data.effective_from}, ${data.effective_to || null}, true, ${tierMetric}) RETURNING *`
  return { rule: rows[0] }
}

async function lockRule(id: number, check: BranchCheck) {
  const [rule] = await sql`SELECT id, branch_id FROM salesman_commission_rules WHERE id = ${id} FOR UPDATE`
  if (!rule) throw new CommissionError("القاعدة غير موجودة", 404)
  if (rule.branch_id) await check(Number(rule.branch_id))
}

export async function setRuleActive(id: number, active: boolean, check: BranchCheck) {
  await lockRule(id, check)
  await sql`UPDATE salesman_commission_rules SET is_active = ${active}, updated_at = NOW() WHERE id = ${id}`
  return { success: true }
}

export async function saveTarget(data: Row, check: BranchCheck) {
  const salesmanId = num(data.salesman_id), branchId = num(data.branch_id), currencyId = num(data.currency_id), id = num(data.id)
  if (!salesmanId) throw new CommissionError("اختر المندوب")
  if (!branchId || !currencyId) throw new CommissionError("اختر الفرع والعملة")
  if (!validDate(data.period_from) || !validDate(data.period_to) || data.period_from > data.period_to) throw new CommissionError("فترة الهدف غير صالحة")
  const sales = num(data.sales_target), collection = num(data.collection_target), profit = num(data.profit_target)
  if (sales < 0 || collection < 0 || profit < 0 || !(sales + collection + profit > 0)) throw new CommissionError("أدخل هدفاً واحداً على الأقل أكبر من صفر")
  await check(branchId)
  await sql`SELECT pg_advisory_xact_lock(hashtext('commission-target:' || ${String(salesmanId)}))`
  if (id) {
    const [current] = await sql`SELECT branch_id FROM salesman_targets WHERE id = ${id} FOR UPDATE`
    if (!current) throw new CommissionError("الهدف غير موجود", 404)
    await check(Number(current.branch_id))
  }
  const overlaps = await sql`SELECT id FROM salesman_targets WHERE salesman_id = ${salesmanId} AND branch_id = ${branchId} AND currency_id = ${currencyId}
    AND id <> ${id} AND period_from <= ${data.period_to}::date AND period_to >= ${data.period_from}::date`
  if (overlaps.length) throw new CommissionError("يوجد هدف آخر لنفس المندوب والفرع والعملة يتقاطع مع هذه الفترة", 409)
  const rows = id
    ? await sql`UPDATE salesman_targets SET salesman_id = ${salesmanId}, branch_id = ${branchId}, currency_id = ${currencyId}, period_from = ${data.period_from}, period_to = ${data.period_to},
        sales_target = ${sales}, collection_target = ${collection}, profit_target = ${profit} WHERE id = ${id} RETURNING *`
    : await sql`INSERT INTO salesman_targets (salesman_id, period_from, period_to, sales_target, collection_target, profit_target, branch_id, currency_id)
        VALUES (${salesmanId}, ${data.period_from}, ${data.period_to}, ${sales}, ${collection}, ${profit}, ${branchId}, ${currencyId}) RETURNING *`
  return { target: rows[0] }
}

export async function deleteTarget(id: number, check: BranchCheck) {
  const [target] = await sql`SELECT branch_id FROM salesman_targets WHERE id = ${id} FOR UPDATE`
  if (!target) throw new CommissionError("الهدف غير موجود", 404)
  await check(Number(target.branch_id))
  await sql`DELETE FROM salesman_targets WHERE id = ${id}`
  return { success: true }
}

/** ربط سند قبض بفاتورة أو أكثر — مصدر عمولة التحصيل، بلا أي قيد محاسبي */
export async function allocateCollections(receiptId: number, lines: Row[], userId: number, check: BranchCheck) {
  const wanted = (Array.isArray(lines) ? lines : []).map((line) => ({ invoiceId: num(line.invoice_id), amount: num(line.amount) })).filter((line) => line.invoiceId && line.amount !== 0)
  if (!receiptId || !wanted.length || wanted.some((line) => line.amount < 0)) throw new CommissionError("حدد سند القبض ومبلغاً لفاتورة واحدة على الأقل")
  if (new Set(wanted.map((line) => line.invoiceId)).size !== wanted.length) throw new CommissionError("الفاتورة مكررة في نفس الربط")
  const ids = [receiptId, ...wanted.map((line) => line.invoiceId)].sort((a, b) => a - b)
  const vouchers = new Map((await sql`SELECT id, vch_type, vch_code, vch_date, amount, currency_id, status, salesman_id, branch_id, account_id, to_account_id FROM voucher_header_tbl WHERE id = ANY(${ids}::int[]) ORDER BY id FOR UPDATE` as Row[]).map((row) => [Number(row.id), row]))
  const receipt = vouchers.get(receiptId)
  if (!receipt || Number(receipt.vch_type) !== 4 || Number(receipt.status) !== 2) throw new CommissionError("سند القبض غير موجود أو غير معتمد")
  await check(Number(receipt.branch_id))
  const party = Number(receipt.to_account_id ?? receipt.account_id)
  const used = new Map<string, number>()
  for (const row of await sql`SELECT receipt_id, invoice_id, applied_amount FROM salesman_commission_collections WHERE receipt_id = ${receiptId} OR invoice_id = ANY(${ids}::int[])` as Row[]) {
    if (Number(row.receipt_id) === receiptId) used.set("receipt", (used.get("receipt") || 0) + Number(row.applied_amount))
    used.set(`i${row.invoice_id}`, (used.get(`i${row.invoice_id}`) || 0) + Number(row.applied_amount))
  }
  if ((used.get("receipt") || 0) + wanted.reduce((sum, line) => sum + line.amount, 0) > Number(receipt.amount) + EPSILON) throw new CommissionError("مجموع الربط أكبر من المتبقي في سند القبض")
  for (const line of wanted) {
    const invoice = vouchers.get(line.invoiceId)
    if (!invoice || Number(invoice.vch_type) !== 12 || Number(invoice.status) !== 2 || !invoice.salesman_id) throw new CommissionError("الفاتورة غير معتمدة أو بلا مندوب")
    if (Number(invoice.branch_id) !== Number(receipt.branch_id) || Number(invoice.currency_id) !== Number(receipt.currency_id) || Number(invoice.account_id) !== party) throw new CommissionError(`الفاتورة ${invoice.vch_code} ليست لنفس عميل وفرع وعملة سند القبض`)
    if ((used.get(`i${line.invoiceId}`) || 0) + line.amount > Number(invoice.amount) + EPSILON) throw new CommissionError(`المبلغ أكبر من المتبقي على الفاتورة ${invoice.vch_code}`)
    await sql`INSERT INTO salesman_commission_collections (receipt_id, invoice_id, applied_amount, allocation_date, created_by) VALUES (${receiptId}, ${line.invoiceId}, ${line.amount}, ${day(receipt.vch_date)}, ${userId || null})`
  }
  return { success: true, linked: wanted.length }
}

export async function importSettlements(branchIds: number[], userId: number, check: BranchCheck) {
  let linked = 0
  for (const row of await pendingSettlements(branchIds)) {
    // قد يكون جزء من السند أو الفاتورة رُبط يدوياً — يُربط ما بقي فقط
    const [left] = await sql`SELECT (SELECT v.amount::numeric - COALESCE((SELECT SUM(applied_amount) FROM salesman_commission_collections WHERE receipt_id = v.id), 0) FROM voucher_header_tbl v WHERE v.id = ${row.receipt_id})::float AS receipt_left,
      (SELECT v.amount::numeric - COALESCE((SELECT SUM(applied_amount) FROM salesman_commission_collections WHERE invoice_id = v.id), 0) FROM voucher_header_tbl v WHERE v.id = ${row.invoice_id})::float AS invoice_left`
    const amount = Math.round(Math.min(Number(row.amount), Number(left.receipt_left), Number(left.invoice_left)) * 10000) / 10000
    if (amount <= EPSILON) continue
    await allocateCollections(Number(row.receipt_id), [{ invoice_id: row.invoice_id, amount }], userId, check)
    linked++
  }
  return { success: true, linked }
}

/** فك الربط: مسموح ما دامت عمولته غير معتمدة (تُحذف معه) */
export async function deleteCollection(id: number, check: BranchCheck) {
  const [link] = await sql`SELECT a.id, i.branch_id FROM salesman_commission_collections a JOIN voucher_header_tbl i ON i.id = a.invoice_id WHERE a.id = ${id} FOR UPDATE OF a`
  if (!link) throw new CommissionError("الربط غير موجود", 404)
  await check(Number(link.branch_id))
  const rows = await sql`SELECT id, status FROM salesman_commission_transactions WHERE source_type = 'collection' AND source_item_id = ${id} FOR UPDATE` as Row[]
  if (rows.some((row) => row.status !== "calculated")) throw new CommissionError("لا يمكن فك الربط: عمولته معتمدة أو ملغاة أو مصروفة", 409)
  if (rows.length) await sql`DELETE FROM salesman_commission_transactions WHERE id = ANY(${rows.map((row) => Number(row.id))}::int[])`
  await sql`DELETE FROM salesman_commission_collections WHERE id = ${id}`
  return { success: true }
}

/** اعتماد أو إلغاء عمولة أو أكثر دفعة واحدة — إما كلها أو لا شيء */
export async function decideCommissions(action: "approve" | "cancel", idList: unknown, userId: number, check: BranchCheck) {
  const ids = [...new Set((Array.isArray(idList) ? idList : [idList]).map((id) => num(id)).filter((id) => id > 0))]
  if (!ids.length) throw new CommissionError("حدد عمولة واحدة على الأقل")
  const rows = await sql`SELECT id, branch_id, status FROM salesman_commission_transactions WHERE id = ANY(${ids}::bigint[]) ORDER BY id FOR UPDATE` as Row[]
  if (rows.length !== ids.length || rows.some((row) => row.status !== "calculated")) throw new CommissionError("تغيّرت بعض العمولات المحددة (أُعيد احتسابها أو اعتُمدت) — حدّث الصفحة وأعد المحاولة", 409)
  for (const branchId of new Set(rows.map((row) => Number(row.branch_id)))) await check(branchId)
  await sql`UPDATE salesman_commission_transactions SET status = ${action === "approve" ? "approved" : "cancelled"} WHERE id = ANY(${ids}::bigint[])`
  await sql`INSERT INTO salesman_commission_audit (transaction_id, action, user_id) SELECT id, ${action}, ${userId || null}::int FROM unnest(${ids}::bigint[]) AS id`
  return { success: true, count: ids.length }
}

/**
 * صرف مبلغ لمندوب من سند صرف معتمد: يُوزَّع على عمولاته المعتمدة من الأقدم، ولا يتجاوز صافي المستحق
 * (المعتمد بعد خصم المرتجعات ناقص المصروف) ولا المتبقي في السند.
 */
export async function paySalesman(data: Row, userId: number, check: BranchCheck) {
  const salesmanId = num(data.salesman_id), branchId = num(data.branch_id), currencyId = num(data.currency_id), voucherId = num(data.payment_voucher_id)
  const amount = Math.round(num(data.amount) * 100) / 100
  if (!salesmanId || !branchId || !currencyId) throw new CommissionError("حدد المندوب والفرع والعملة")
  if (!voucherId) throw new CommissionError("اختر سند الصرف")
  if (!(amount > 0)) throw new CommissionError("المبلغ يجب أن يكون أكبر من صفر")
  await check(branchId)
  const [voucher] = await sql`SELECT id, vch_type, status, branch_id, currency_id, amount FROM voucher_header_tbl WHERE id = ${voucherId} FOR UPDATE`
  if (!voucher || Number(voucher.vch_type) !== 5 || Number(voucher.status) !== 2 || Number(voucher.branch_id) !== branchId || Number(voucher.currency_id) !== currencyId) throw new CommissionError("يجب اختيار سند صرف معتمد من نفس الفرع والعملة")
  const [allocated] = await sql`SELECT COALESCE(SUM(amount), 0) AS amount FROM salesman_commission_payments WHERE payment_voucher_id = ${voucherId}`
  if (Number(allocated.amount) + amount > Number(voucher.amount) + EPSILON) throw new CommissionError("المبلغ أكبر من المتبقي في سند الصرف")
  const rows = await sql`SELECT id, status, final_commission::float AS final_commission FROM salesman_commission_transactions
    WHERE salesman_id = ${salesmanId} AND branch_id = ${branchId} AND currency_id = ${currencyId} AND status IN ('approved', 'posted', 'paid') ORDER BY invoice_date, id FOR UPDATE` as Row[]
  const paid = new Map((await sql`SELECT transaction_id, SUM(amount)::float AS amount FROM salesman_commission_payments WHERE transaction_id = ANY(${rows.map((row) => Number(row.id))}::bigint[]) GROUP BY transaction_id` as Row[]).map((row) => [Number(row.transaction_id), Number(row.amount)]))
  const payable = rows.reduce((sum, row) => sum + Number(row.final_commission) - (paid.get(Number(row.id)) || 0), 0)
  if (amount > payable + EPSILON) throw new CommissionError(`المبلغ أكبر من المستحق للمندوب (${money(Math.max(0, payable))})`)
  let left = amount
  for (const row of rows) {
    if (left <= 0.004) break
    const before = paid.get(Number(row.id)) || 0
    const part = Math.round(Math.min(left, Number(row.final_commission) - before) * 100) / 100
    if (part <= 0) continue
    await sql`INSERT INTO salesman_commission_payments (transaction_id, payment_voucher_id, amount, created_by) VALUES (${row.id}, ${voucherId}, ${part}, ${userId || null})`
    await sql`INSERT INTO salesman_commission_audit (transaction_id, action, user_id, details) VALUES (${row.id}, 'pay', ${userId || null}, ${JSON.stringify({ voucherId, amount: part })}::jsonb)`
    await sql`UPDATE salesman_commission_transactions SET status = ${before + part + EPSILON >= Number(row.final_commission) ? "paid" : "posted"}, payment_voucher_id = ${voucherId} WHERE id = ${row.id}`
    left = Math.round((left - part) * 100) / 100
  }
  if (left > EPSILON) throw new CommissionError("تعذر توزيع المبلغ على العمولات المعتمدة", 409)
  return { success: true, paid: amount, balance: Math.round((payable - amount) * 100) / 100 }
}

// ───── الاحتساب ─────

/**
 * احتساب عمولات فترة: كل ما هو «بانتظار الاعتماد» في الفترة يُحذف ويُحسب من جديد بالقواعد الحالية، والمعتمد/المصروف/الملغى
 * لا يُلمس أبداً. الشرائح والحد الأدنى يُقاسان على مجموع الفترة المختارة.
 */
export async function calculatePeriod(data: any, userId: number, branchIds: number[]) {
  const access={branchIds}
  const from=String(data.from||""),to=String(data.to||"")
  if (!validDate(from)||!validDate(to)||from>to) throw new CommissionError("فترة الاحتساب غير صالحة")
  await sql`SELECT pg_advisory_xact_lock(hashtext('salesman-commission-calculation'))`
  await fillMissingSalesCosts(from, to)
  await sql`DELETE FROM salesman_commission_transactions t WHERE t.status='calculated' AND t.invoice_date BETWEEN ${from}::date AND ${to}::date AND t.branch_id=ANY(${branchIds}::int[])
    AND (${num(data.salesman_id)}::int=0 OR t.salesman_id=${num(data.salesman_id)}::int)
    AND NOT EXISTS(SELECT 1 FROM salesman_commission_payments p WHERE p.transaction_id=t.id) AND NOT EXISTS(SELECT 1 FROM salesman_commission_audit a WHERE a.transaction_id=t.id)`
  const rules=(await sql`SELECT * FROM salesman_commission_rules WHERE is_active=true AND effective_from<=${to}::date AND (effective_to IS NULL OR effective_to>=${from}::date)
    AND (branch_id IS NULL OR branch_id=ANY(${access.branchIds}::int[])) ORDER BY id`) as CommissionRule[]
  const legacy=await sql`SELECT id,sales_commission_percent,collection_commission_percent FROM salesmen WHERE COALESCE(is_active,true)`
  for (const salesman of legacy) {
    if (!rules.some(rule=>Number(rule.salesman_id)===Number(salesman.id)&&rule.basis!=="collection")&&Number(salesman.sales_commission_percent)>0)
      rules.push({id:-Number(salesman.id),salesman_id:Number(salesman.id),basis:"sales",commission_percent:Number(salesman.sales_commission_percent),effective_from:"1900-01-01",effective_to:null,tiers:[]} as CommissionRule)
    if (!rules.some(rule=>Number(rule.salesman_id)===Number(salesman.id)&&rule.basis==="collection")&&Number(salesman.collection_commission_percent)>0)
      rules.push({id:-100000-Number(salesman.id),salesman_id:Number(salesman.id),basis:"collection",commission_percent:Number(salesman.collection_commission_percent),effective_from:"1900-01-01",effective_to:null,tiers:[]} as CommissionRule)
  }
  const lines=await sql`SELECT vh.id invoice_id,vh.vch_type,vh.vch_date::date invoice_date,vh.account_id customer_id,vh.salesman_id,vh.branch_id,vh.currency_id,vh.discount_type,vh.discount_value,
      vi.id source_item_id,vi.item_id,vi.item_name,vi.qnty quantity,vi.price,COALESCE(vi.pos_discount_percent,vi.discount,0) discount_percent,
      COALESCE(vi.campaign_discount,0) campaign_discount,COALESCE(vi.cost_price,0) cost_price,vi.store_id warehouse_id,
      p.category_id item_group_id,vi.return_sales_invoice_id
    FROM voucher_header_tbl vh JOIN voucher_items_tbl vi ON vi.voucher_id=vh.id LEFT JOIN products p ON p.id=vi.item_id
    WHERE vh.vch_type IN (12,16) AND vh.status=2 AND vh.vch_date>=${from}::date AND vh.vch_date<(${to}::date+INTERVAL '1 day')
      AND (${num(data.salesman_id)}=0 OR vh.salesman_id=${num(data.salesman_id)})
      AND vh.salesman_id IS NOT NULL AND (vh.branch_id=ANY(${branchIds}::int[]))
    ORDER BY vh.vch_date,vh.id,vi.id`
  const grouped=new Map<number,any[]>()
  for(const line of lines){const list=grouped.get(Number(line.invoice_id))||[];list.push(line);grouped.set(Number(line.invoice_id),list)}
  const periodTotals=new Map<string,{sales:number;profit:number}>()
  const scopeFor=(line:any)=>({salesmanId:Number(line.salesman_id),customerId:Number(line.customer_id)||null,itemId:Number(line.item_id)||null,itemGroupId:Number(line.item_group_id)||null,warehouseId:Number(line.warehouse_id)||null,branchId:Number(line.branch_id)||null,currencyId:Number(line.currency_id)||null,amount:Number.MAX_SAFE_INTEGER})
  const totalKey=(rule:any,line:any)=>`${rule.id}:${line.salesman_id}:${line.branch_id}:${line.currency_id}`
  for(const invoiceLines of grouped.values()){
    const header=invoiceLines[0]
    const subtotal=invoiceLines.reduce((sum,line)=>sum+Math.max(0,Number(line.quantity)*Number(line.price)*(1-Number(line.discount_percent)/100)-Number(line.campaign_discount)),0)
    const discount=header.discount_type==='amount'?Number(header.discount_value||0):subtotal*Number(header.discount_value||0)/100
    for(const line of invoiceLines){
      const raw=Math.max(0,Number(line.quantity)*Number(line.price)*(1-Number(line.discount_percent)/100)-Number(line.campaign_discount))
      const net=subtotal>0?Math.max(0,raw-discount*raw/subtotal):0,sign=Number(line.vch_type)===16?-1:1
      for(const rule of rules){
        const day=String(line.invoice_date).slice(0,10)
        if(!selectCommissionRule([rule],scopeFor(line))||String((rule as any).effective_from||'').slice(0,10)>day||((rule as any).effective_to&&String((rule as any).effective_to).slice(0,10)<day))continue
        const key=totalKey(rule,line),total=periodTotals.get(key)||{sales:0,profit:0}
        total.sales+=sign*net;total.profit+=sign*(net-Number(line.quantity)*Number(line.cost_price||0));periodTotals.set(key,total)
      }
    }
  }
  const periodTargets=await sql`SELECT * FROM salesman_targets WHERE branch_id=ANY(${branchIds}::int[]) AND period_from<=${from}::date AND period_to>=${to}::date`
  const periodCollections=await sql`SELECT v.salesman_id,v.branch_id,v.currency_id,SUM(a.applied_amount) amount FROM salesman_commission_collections a
    JOIN voucher_header_tbl v ON v.id=a.invoice_id JOIN voucher_header_tbl r ON r.id=a.receipt_id
    WHERE v.status=2 AND r.status=2 AND v.branch_id=ANY(${branchIds}::int[]) AND a.allocation_date BETWEEN ${from}::date AND ${to}::date GROUP BY v.salesman_id,v.branch_id,v.currency_id`
  const existing=new Set((await sql`SELECT source_type,source_id,source_item_id FROM salesman_commission_transactions WHERE source_type IN('invoice','return') AND source_id=ANY(${[...grouped.keys()]}::int[])`).map((row:any)=>`${row.source_type}:${row.source_id}:${row.source_item_id}`))
  const withoutRule=new Set<number>()
  let inserted=0
  for(const invoiceLines of grouped.values()){
    const first=invoiceLines[0],salesmanId=Number(first.salesman_id),returning=Number(first.vch_type)===16
    const raw=invoiceLines.map(line=>({...line,gross:Number(line.quantity)*Number(line.price),net:Math.max(0,Number(line.quantity)*Number(line.price)*(1-Number(line.discount_percent)/100)-Number(line.campaign_discount))}))
    const subtotal=raw.reduce((sum,line)=>sum+line.net,0)
    const headerDiscount=first.discount_type==="amount"?Number(first.discount_value||0):subtotal*Number(first.discount_value||0)/100
    for(const line of raw){
      const already=existing.has(`${returning?'return':'invoice'}:${Number(line.invoice_id)}:${Number(line.source_item_id)}`)
      const allocatedHeaderDiscount=subtotal>0?headerDiscount*line.net/subtotal:0
      const netSales=Math.max(0,line.net-allocatedHeaderDiscount)
      const cost=Number(line.quantity)*Number(line.cost_price||0)
      if(already)continue
      let returnRule: CommissionRule | undefined
      if(returning&&Number(line.return_sales_invoice_id)>0){
        const original=(await sql`SELECT rule_id,commission_basis,commission_rate FROM salesman_commission_transactions WHERE invoice_id=${Number(line.return_sales_invoice_id)} AND item_id=${Number(line.item_id)} AND source_type='invoice' ORDER BY id DESC LIMIT 1`)[0]
        returnRule=rules.find(item=>Number(item.id)===Number(original?.rule_id))|| (original?.commission_basis?{id:Number(original.rule_id),salesman_id:salesmanId,basis:original.commission_basis,commission_percent:Number(original.commission_rate),tiers:[]} as CommissionRule:undefined)
      }
      const invoiceDate=String(line.invoice_date).slice(0,10)
      const effectiveRules=rules.filter(item=>item.basis!=="collection"&&String((item as any).effective_from||"").slice(0,10)<=invoiceDate&&(!(item as any).effective_to||String((item as any).effective_to).slice(0,10)>=invoiceDate))
      const eligibleRules=effectiveRules.filter(candidate=>Number(periodTotals.get(totalKey(candidate,line))?.sales||0)>=Number(candidate.minimum_sales||0))
      const rule=returnRule||selectCommissionRule(eligibleRules,{salesmanId,customerId:Number(line.customer_id)||null,itemId:Number(line.item_id)||null,itemGroupId:Number(line.item_group_id)||null,warehouseId:Number(line.warehouse_id)||null,branchId:Number(line.branch_id)||null,currencyId:Number(line.currency_id)||null,amount:Number.MAX_SAFE_INTEGER})
      if(!rule){withoutRule.add(salesmanId);continue}
      const scopeTotals=periodTotals.get(totalKey(rule,line))||{sales:0,profit:0}
      let tierValue=scopeTotals.sales
      if(rule.basis==='tiered'&&rule.tier_metric&&rule.tier_metric!=='sales'){
        const target=periodTargets.find((target:any)=>Number(target.salesman_id)===salesmanId&&Number(target.branch_id)===Number(line.branch_id)&&Number(target.currency_id)===Number(line.currency_id))
        const targetAmount=Number(target?.[rule.tier_metric]||0)
        if(!(targetAmount>0)) throw new CommissionError(`القاعدة «${(rule as any).name||''}» تعتمد على هدف المندوب، ولا يوجد هدف يغطي الفترة كاملة للمندوب ${await salesmanName(salesmanId)} — أضف الهدف من شاشة أهداف المندوبين ثم أعد الاحتساب`,409)
        const actual=rule.tier_metric==='profit_target'?scopeTotals.profit:rule.tier_metric==='collection_target'?Number(periodCollections.find((entry:any)=>Number(entry.salesman_id)===salesmanId&&Number(entry.branch_id)===Number(line.branch_id)&&Number(entry.currency_id)===Number(line.currency_id))?.amount||0):scopeTotals.sales
        tierValue=actual/targetAmount*100
      }
      const result=calculateCommission(rule,{sales:netSales,grossProfit:netSales-cost,collected:0},returning?-1:1,tierValue)
      const originalSnapshot=returning&&Number(line.return_sales_invoice_id)>0
        ?(await sql`SELECT final_commission,net_sales,cost_amount,gross_profit,commission_rate,commission_basis FROM salesman_commission_transactions
          WHERE invoice_id=${Number(line.return_sales_invoice_id)} AND item_id=${Number(line.item_id)} AND source_type='invoice' ORDER BY id DESC LIMIT 1`)[0]
        :null
      const priorReturns=originalSnapshot?(await sql`SELECT COALESCE(SUM(return_amount),0) amount FROM salesman_commission_transactions WHERE original_invoice_id=${Number(line.return_sales_invoice_id)} AND item_id=${Number(line.item_id)} AND status<>'cancelled'`)[0]:null
      const returnedBasis=originalSnapshot?Math.min(netSales,Math.max(0,Number(originalSnapshot.net_sales)-Number(priorReturns?.amount||0))):netSales
      const amount=returning&&originalSnapshot?reverseCommission(Number(originalSnapshot.final_commission),returnedBasis,Number(originalSnapshot.net_sales)):result.amount
      const snapshotRate=returning&&originalSnapshot?Number(originalSnapshot.commission_rate):result.rate
      await sql`INSERT INTO salesman_commission_transactions(rule_id,salesman_id,branch_id,source_type,source_id,source_item_id,invoice_id,invoice_date,invoice_type,commission_basis,customer_id,item_id,item_group_id,warehouse_id,currency_id,quantity,net_sales,cost_amount,gross_profit,commission_rate,commission_amount,return_amount,final_commission,status,original_invoice_id,calculated_by)
        VALUES(${rule.id},${salesmanId},${Number(line.branch_id)},${returning?'return':'invoice'},${Number(line.invoice_id)},${Number(line.source_item_id)},${Number(line.invoice_id)},${line.invoice_date},${Number(line.vch_type)},${rule.basis},${line.customer_id},${line.item_id},${line.item_group_id},${line.warehouse_id},${Number(line.currency_id)},${Number(line.quantity)},${returning?-netSales:netSales},${returning?-cost:cost},${returning?-(netSales-cost):netSales-cost},${snapshotRate},${amount},${returning?returnedBasis:0},${amount},'calculated',${Number(line.return_sales_invoice_id)||null},${userId||null})
        ON CONFLICT(rule_id,source_type,source_id,source_item_id) DO NOTHING RETURNING id`
      inserted++
    }
  }
  const allocations=await sql`SELECT a.id allocation_id,a.receipt_id,a.invoice_id,a.applied_amount,a.allocation_date,invoice.salesman_id,invoice.account_id customer_id,invoice.currency_id,invoice.branch_id,receipt.vch_code receipt_code
    FROM salesman_commission_collections a JOIN voucher_header_tbl invoice ON invoice.id=a.invoice_id JOIN voucher_header_tbl receipt ON receipt.id=a.receipt_id
    WHERE a.allocation_date BETWEEN ${from}::date AND ${to}::date AND invoice.status=2 AND receipt.status=2
      AND (${num(data.salesman_id)}=0 OR invoice.salesman_id=${num(data.salesman_id)})
      AND (invoice.branch_id=ANY(${branchIds}::int[]))`
  for(const allocation of allocations){
    const already=(await sql`SELECT id FROM salesman_commission_transactions WHERE source_type='collection' AND source_id=${Number(allocation.receipt_id)} AND source_item_id=${Number(allocation.allocation_id)} LIMIT 1`)[0]
    if(already)continue
    const salesmanId=Number(allocation.salesman_id),amount=Number(allocation.applied_amount)
    const allocationDate=String(allocation.allocation_date).slice(0,10)
    const effectiveCollectionRules=rules.filter(item=>item.basis==="collection"&&String((item as any).effective_from||"").slice(0,10)<=allocationDate&&(!(item as any).effective_to||String((item as any).effective_to).slice(0,10)>=allocationDate))
    const rule=selectCommissionRule(effectiveCollectionRules,{salesmanId,customerId:Number(allocation.customer_id)||null,branchId:Number(allocation.branch_id)||null,currencyId:Number(allocation.currency_id)||null,amount})
    if(!rule)continue
    const result=calculateCommission(rule,{sales:0,grossProfit:0,collected:amount})
    await sql`INSERT INTO salesman_commission_transactions(rule_id,salesman_id,branch_id,source_type,source_id,source_item_id,invoice_id,invoice_date,invoice_type,commission_basis,customer_id,currency_id,collected_amount,commission_rate,commission_amount,final_commission,status)
      VALUES(${rule.id},${salesmanId},${Number(allocation.branch_id)},'collection',${Number(allocation.receipt_id)},${Number(allocation.allocation_id)},${Number(allocation.invoice_id)},${allocation.allocation_date},12,${rule.basis},${allocation.customer_id},${Number(allocation.currency_id)},${amount},${result.rate},${result.amount},${result.amount},'calculated')
      ON CONFLICT(rule_id,source_type,source_id,source_item_id) DO UPDATE SET collected_amount=EXCLUDED.collected_amount,commission_rate=EXCLUDED.commission_rate,commission_amount=EXCLUDED.commission_amount,final_commission=EXCLUDED.final_commission WHERE salesman_commission_transactions.status='calculated'`
    inserted++
  }
  const names=withoutRule.size?(await sql`SELECT name FROM salesmen WHERE id=ANY(${[...withoutRule]}::int[]) ORDER BY name`).map((row:any)=>String(row.name)):[]
  return { success: true, calculated: inserted, without_rule: names, pending_settlements: (await pendingSettlements(branchIds)).length }
}

async function salesmanName(id: number) {
  return String((await sql`SELECT name FROM salesmen WHERE id=${id}`)[0]?.name || id)
}
