import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { PurchasingError, ensurePurchaseRequestTables } from "@/lib/purchase-requests"

// تقييم الموردين (المرحلة G): مؤشرات محسوبة من الحركات الفعلية + تقييم يدوي (1–5) لكل فترة.
// المشتريات = فواتير المشتريات 17 المعتمدة/غير الملغاة؛ المرتجعات = 19؛ الالتزام بالموعد = أول فاتورة/إرسالية
// مشتريات مرتبطة بالطلبية (linked_order_id) مقابل delivery_date للطلبية؛ نسبة الفوز = عروض الموردين المُرسّاة.

export const RATING_CRITERIA = ["quality", "delivery", "price", "service"] as const

export function ensureSupplierEvaluationTables() {
  return runSchemaOnce("lib/supplier-evaluation.ts#ensureSupplierEvaluationTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS supplier_ratings_tbl (
        id SERIAL PRIMARY KEY,
        supplier_account_id INTEGER NOT NULL,
        rating_date DATE NOT NULL,
        quality SMALLINT CHECK (quality BETWEEN 1 AND 5),
        delivery SMALLINT CHECK (delivery BETWEEN 1 AND 5),
        price SMALLINT CHECK (price BETWEEN 1 AND 5),
        service SMALLINT CHECK (service BETWEEN 1 AND 5),
        notes VARCHAR(1000),
        rated_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS supplier_ratings_supplier_idx ON supplier_ratings_tbl (supplier_account_id, rating_date)`
  })
}

const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

/**
 * مؤشرات كل مورد له حركة مشتريات أو طلبيات أو عروض أو تقييمات في الفترة.
 * المبالغ بالعملة الأساسية (amount × rate).
 */
export async function supplierEvaluation(from: string, to: string, branchIds: number[], supplierId: number | null = null) {
  await ensureSupplierEvaluationTables()
  await ensurePurchaseRequestTables()
  const rows = await sql`
    WITH purchases AS (
      SELECT vh.account_id AS supplier_id,
        SUM(CASE WHEN vh.vch_type = 17 THEN vh.amount * COALESCE(NULLIF(vh.rate, 0), 1) ELSE 0 END) AS purchases,
        COUNT(*) FILTER (WHERE vh.vch_type = 17)::int AS invoices,
        SUM(CASE WHEN vh.vch_type = 19 THEN vh.amount * COALESCE(NULLIF(vh.rate, 0), 1) ELSE 0 END) AS returns,
        COUNT(*) FILTER (WHERE vh.vch_type = 19)::int AS return_vouchers,
        MAX(vh.vch_date)::date::text AS last_purchase
      FROM voucher_header_tbl vh
      WHERE vh.vch_type IN (17, 19) AND COALESCE(vh.status, 1) <> 3 AND vh.vch_date::date BETWEEN ${from}::date AND ${to}::date
        AND (vh.branch_id IS NULL OR vh.branch_id = ANY(${branchIds}::int[]))
      GROUP BY vh.account_id
    ),
    deliveries AS (
      SELECT o.customer_id AS supplier_id,
        COUNT(*)::int AS orders,
        COUNT(first_in.first_date)::int AS delivered_orders,
        COUNT(*) FILTER (WHERE first_in.first_date IS NOT NULL AND o.delivery_date IS NOT NULL AND first_in.first_date <= o.delivery_date::date)::int AS on_time,
        COUNT(*) FILTER (WHERE first_in.first_date IS NOT NULL AND o.delivery_date IS NOT NULL)::int AS measurable,
        AVG(CASE WHEN first_in.first_date IS NOT NULL AND o.delivery_date IS NOT NULL THEN first_in.first_date - o.delivery_date::date END) AS avg_delay_days
      FROM orders o
      LEFT JOIN LATERAL (
        SELECT MIN(vh.vch_date)::date AS first_date FROM voucher_header_tbl vh
        WHERE vh.linked_order_id = o.id AND vh.vch_type IN (17, 18) AND COALESCE(vh.status, 1) <> 3
      ) first_in ON true
      WHERE o.order_type = 2 AND COALESCE(o.deleted, false) = false AND o.order_date::date BETWEEN ${from}::date AND ${to}::date
        AND (o.branch_id IS NULL OR o.branch_id = ANY(${branchIds}::int[]))
      GROUP BY o.customer_id
    ),
    quotes AS (
      SELECT q.supplier_account_id AS supplier_id, COUNT(DISTINCT q.id)::int AS quotes,
        COUNT(DISTINCT q.id) FILTER (WHERE EXISTS (
          SELECT 1 FROM supplier_quote_lines_tbl ql JOIN purchase_request_lines_tbl l ON l.awarded_quote_line_id = ql.id WHERE ql.quote_id = q.id))::int AS won
      FROM supplier_quotes_tbl q JOIN purchase_requests_tbl r ON r.id = q.request_id
      WHERE q.quote_date BETWEEN ${from}::date AND ${to}::date AND (r.branch_id IS NULL OR r.branch_id = ANY(${branchIds}::int[]))
      GROUP BY q.supplier_account_id
    ),
    ratings AS (
      SELECT supplier_account_id AS supplier_id, COUNT(*)::int AS ratings,
        AVG(quality) AS quality, AVG(delivery) AS delivery, AVG(price) AS price, AVG(service) AS service
      FROM supplier_ratings_tbl WHERE rating_date BETWEEN ${from}::date AND ${to}::date GROUP BY supplier_account_id
    ),
    ids AS (SELECT supplier_id FROM purchases UNION SELECT supplier_id FROM deliveries UNION SELECT supplier_id FROM quotes UNION SELECT supplier_id FROM ratings)
    SELECT ids.supplier_id, a.code AS supplier_code, a.name AS supplier_name,
      COALESCE(p.purchases, 0) AS purchases, COALESCE(p.invoices, 0) AS invoices, COALESCE(p.returns, 0) AS returns,
      COALESCE(p.return_vouchers, 0) AS return_vouchers, p.last_purchase,
      COALESCE(d.orders, 0) AS orders, COALESCE(d.delivered_orders, 0) AS delivered_orders, COALESCE(d.on_time, 0) AS on_time,
      COALESCE(d.measurable, 0) AS measurable, d.avg_delay_days,
      COALESCE(q.quotes, 0) AS quotes, COALESCE(q.won, 0) AS won,
      COALESCE(r.ratings, 0) AS ratings, r.quality, r.delivery, r.price, r.service
    FROM ids JOIN account_tbl a ON a.id = ids.supplier_id
    LEFT JOIN purchases p ON p.supplier_id = ids.supplier_id LEFT JOIN deliveries d ON d.supplier_id = ids.supplier_id
    LEFT JOIN quotes q ON q.supplier_id = ids.supplier_id LEFT JOIN ratings r ON r.supplier_id = ids.supplier_id
    WHERE ${supplierId}::int IS NULL OR ids.supplier_id = ${supplierId}
    ORDER BY COALESCE(p.purchases, 0) DESC, a.name` as any[]
  return rows.map(scoreSupplier)
}

/**
 * الدرجة الكلية من 100: متوسط ما توفر من المكوّنات (لا يُعاقَب المورد على مؤشر بلا بيانات):
 * الالتزام بالموعد %، (100 − نسبة المرتجعات × 5، حدها الأدنى 0)، التقييم اليدوي (متوسط/5 × 100).
 */
export function scoreSupplier(row: any) {
  const purchases = num(row.purchases), returns = num(row.returns)
  const returnPct = purchases > 0 ? (returns / purchases) * 100 : null
  const onTimePct = num(row.measurable) > 0 ? (num(row.on_time) / num(row.measurable)) * 100 : null
  const winPct = num(row.quotes) > 0 ? (num(row.won) / num(row.quotes)) * 100 : null
  const manualValues = RATING_CRITERIA.map((key) => row[key]).filter((value) => value != null).map(Number)
  const manual = manualValues.length ? manualValues.reduce((sum, value) => sum + value, 0) / manualValues.length : null
  const parts = [onTimePct, returnPct == null ? null : Math.max(0, 100 - returnPct * 5), manual == null ? null : (manual / 5) * 100].filter((value): value is number => value != null)
  const score = parts.length ? parts.reduce((sum, value) => sum + value, 0) / parts.length : null
  return {
    ...row,
    purchases: round(purchases), returns: round(returns),
    avg_delay_days: row.avg_delay_days == null ? null : round(num(row.avg_delay_days), 1),
    quality: row.quality == null ? null : round(num(row.quality), 1), delivery: row.delivery == null ? null : round(num(row.delivery), 1),
    price: row.price == null ? null : round(num(row.price), 1), service: row.service == null ? null : round(num(row.service), 1),
    return_pct: returnPct == null ? null : round(returnPct), on_time_pct: onTimePct == null ? null : round(onTimePct), win_pct: winPct == null ? null : round(winPct),
    manual_avg: manual == null ? null : round(manual, 1), score: score == null ? null : round(score, 0),
    grade: score == null ? null : score >= 85 ? "A" : score >= 70 ? "B" : score >= 50 ? "C" : "D",
  }
}

export async function listSupplierRatings(supplierId: number) {
  await ensureSupplierEvaluationTables()
  return sql`
    SELECT r.id, r.rating_date::text AS rating_date, r.quality, r.delivery, r.price, r.service, r.notes, u.full_name AS rated_by_name, r.created_at
    FROM supplier_ratings_tbl r LEFT JOIN user_settings u ON u.user_id::text = r.rated_by
    WHERE r.supplier_account_id = ${supplierId} ORDER BY r.rating_date DESC, r.id DESC LIMIT 200` as Promise<any[]>
}

export async function addSupplierRating(input: Record<string, any>, userId: string) {
  await ensureSupplierEvaluationTables()
  const supplierId = Number(input.supplier_account_id) || 0
  if (!supplierId) throw new PurchasingError("اختر المورد")
  if (!((await sql`SELECT 1 FROM account_tbl WHERE id = ${supplierId}`) as any[]).length) throw new PurchasingError("حساب المورد غير موجود")
  const values: Record<string, number | null> = {}
  for (const key of RATING_CRITERIA) {
    const raw = input[key]
    if (raw === "" || raw == null) { values[key] = null; continue }
    const value = Number(raw)
    if (!Number.isInteger(value) || value < 1 || value > 5) throw new PurchasingError("التقييم من 1 إلى 5")
    values[key] = value
  }
  if (RATING_CRITERIA.every((key) => values[key] == null)) throw new PurchasingError("أدخل تقييماً لمعيار واحد على الأقل")
  const date = isoDate(input.rating_date) || new Date().toISOString().slice(0, 10)
  const [row] = await sql`INSERT INTO supplier_ratings_tbl (supplier_account_id, rating_date, quality, delivery, price, service, notes, rated_by)
    VALUES (${supplierId}, ${date}, ${values.quality}, ${values.delivery}, ${values.price}, ${values.service}, ${String(input.notes ?? "").trim().slice(0, 1000) || null}, ${userId}) RETURNING id` as any[]
  return Number(row.id)
}

export async function deleteSupplierRating(id: number) {
  await ensureSupplierEvaluationTables()
  const rows = await sql`DELETE FROM supplier_ratings_tbl WHERE id = ${id} RETURNING id` as any[]
  if (!rows.length) throw new PurchasingError("التقييم غير موجود", 404)
}
