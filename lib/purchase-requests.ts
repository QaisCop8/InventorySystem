import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"

// طلبات الشراء وعروض أسعار الموردين (المرحلة G — ~/.claude/plans/aluminium-profiles.md):
// طلب (أصناف + كميات + تاريخ الحاجة) ⇐ اعتماد ⇐ عروض موردين (سعر/كمية/مدة توريد لكل سطر) ⇐ مقارنة
// ⇐ ترسية كل سطر على عرض ⇐ طلبية مشتريات لكل مورد (الشاشة الموجودة، تُفتح معبّأة؛ reference_number = رقم الطلب
// فتُقرأ الطلبيات المنشأة فعلاً من جدول orders). المصدر: يدوي / نواقص أمر تصنيع ألمنيوم / تخطيط المشتريات.

export class PurchasingError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

export const PURCHASE_REQUEST_STATUSES = ["draft", "submitted", "approved", "rejected", "ordered", "closed", "cancelled"] as const

export function ensurePurchaseRequestTables() {
  return runSchemaOnce("lib/purchase-requests.ts#ensurePurchaseRequestTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS purchase_requests_tbl (
        id SERIAL PRIMARY KEY,
        code VARCHAR(30) NOT NULL,
        req_date DATE NOT NULL,
        needed_date DATE,
        branch_id INTEGER,
        warehouse_id INTEGER,
        status VARCHAR(15) NOT NULL DEFAULT 'draft',
        source VARCHAR(20) NOT NULL DEFAULT 'manual',
        source_ref VARCHAR(60),
        notes TEXT,
        status_reason VARCHAR(500),
        requested_by TEXT, approved_by TEXT, approved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS purchase_requests_code_uq ON purchase_requests_tbl (LOWER(code))`
    await sql`
      CREATE TABLE IF NOT EXISTS purchase_request_lines_tbl (
        id SERIAL PRIMARY KEY,
        request_id INTEGER NOT NULL REFERENCES purchase_requests_tbl(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        product_id INTEGER NOT NULL REFERENCES products(id),
        unit_id INTEGER,
        quantity NUMERIC(14,4) NOT NULL CHECK (quantity > 0),
        notes VARCHAR(300),
        awarded_quote_line_id INTEGER
      )`
    await sql`CREATE INDEX IF NOT EXISTS purchase_request_lines_req_idx ON purchase_request_lines_tbl (request_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS supplier_quotes_tbl (
        id SERIAL PRIMARY KEY,
        request_id INTEGER NOT NULL REFERENCES purchase_requests_tbl(id) ON DELETE CASCADE,
        supplier_account_id INTEGER NOT NULL,
        quote_ref VARCHAR(60),
        quote_date DATE NOT NULL,
        valid_until DATE,
        lead_days INTEGER,
        payment_terms VARCHAR(200),
        notes TEXT,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS supplier_quotes_req_idx ON supplier_quotes_tbl (request_id)`
    await sql`CREATE INDEX IF NOT EXISTS supplier_quotes_supplier_idx ON supplier_quotes_tbl (supplier_account_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS supplier_quote_lines_tbl (
        id SERIAL PRIMARY KEY,
        quote_id INTEGER NOT NULL REFERENCES supplier_quotes_tbl(id) ON DELETE CASCADE,
        request_line_id INTEGER NOT NULL REFERENCES purchase_request_lines_tbl(id) ON DELETE CASCADE,
        unit_price NUMERIC(18,6) NOT NULL CHECK (unit_price >= 0),
        quantity NUMERIC(14,4),
        lead_days INTEGER,
        notes VARCHAR(300)
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS supplier_quote_lines_uq ON supplier_quote_lines_tbl (quote_id, request_line_id)`
  })
}

const num = (value: unknown, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? n : fallback }
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const round = (value: number) => Math.round(value * 1e6) / 1e6
const EDITABLE = ["draft", "submitted"]
const QUOTABLE = ["approved", "ordered"]

async function lockRequest(id: number) {
  const [row] = await sql`SELECT * FROM purchase_requests_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!row) throw new PurchasingError("طلب الشراء غير موجود", 404)
  return row
}
async function nextCode() {
  const [row] = await sql`SELECT COALESCE(MAX(NULLIF(regexp_replace(code, '\\D', '', 'g'), '')::bigint), 0) + 1 AS n FROM purchase_requests_tbl WHERE code ~ '^PRQ-[0-9]+$'` as any[]
  return `PRQ-${String(row.n).padStart(6, "0")}`
}

// ── القراءة ──
export async function listPurchaseRequests(branchIds: number[]) {
  await ensurePurchaseRequestTables()
  return sql`
    SELECT r.id, r.code, r.req_date::text AS req_date, r.needed_date::text AS needed_date, r.status, r.source, r.source_ref, r.branch_id, b.branch_name,
      w.warehouse_name, u.full_name AS requested_by_name,
      (SELECT COUNT(*)::int FROM purchase_request_lines_tbl l WHERE l.request_id = r.id) AS lines_count,
      (SELECT COUNT(*)::int FROM purchase_request_lines_tbl l WHERE l.request_id = r.id AND l.awarded_quote_line_id IS NOT NULL) AS awarded_count,
      (SELECT COUNT(*)::int FROM supplier_quotes_tbl q WHERE q.request_id = r.id) AS quotes_count
    FROM purchase_requests_tbl r LEFT JOIN branches b ON b.id = r.branch_id LEFT JOIN warehouses w ON w.id = r.warehouse_id
    LEFT JOIN user_settings u ON u.user_id::text = r.requested_by
    WHERE r.branch_id IS NULL OR r.branch_id = ANY(${branchIds}::int[])
    ORDER BY r.id DESC LIMIT 2000` as Promise<any[]>
}

export async function getPurchaseRequest(id: number) {
  await ensurePurchaseRequestTables()
  const [request] = await sql`
    SELECT r.*, r.req_date::text AS req_date, r.needed_date::text AS needed_date, b.branch_name, w.warehouse_name,
      u.full_name AS requested_by_name, ua.full_name AS approved_by_name
    FROM purchase_requests_tbl r LEFT JOIN branches b ON b.id = r.branch_id LEFT JOIN warehouses w ON w.id = r.warehouse_id
    LEFT JOIN user_settings u ON u.user_id::text = r.requested_by LEFT JOIN user_settings ua ON ua.user_id::text = r.approved_by
    WHERE r.id = ${id}` as any[]
  if (!request) return null
  // السطر + آخر سعر شراء فعلي (فاتورة مشتريات معتمدة) للمقارنة
  const lines = await sql`
    SELECT l.*, p.product_code, p.product_name, p.last_purchase_price, COALESCE(un.unit_name, mu.unit_name) AS unit_name,
      (SELECT jsonb_build_object('price', vi.price, 'date', vh.vch_date::text, 'supplier', a.name)
         FROM voucher_items_tbl vi JOIN voucher_header_tbl vh ON vh.id = vi.voucher_id LEFT JOIN account_tbl a ON a.id = vh.account_id
        WHERE vi.item_id = l.product_id AND vh.vch_type = 17 AND vh.status = 2 ORDER BY vh.vch_date DESC, vh.id DESC LIMIT 1) AS last_purchase
    FROM purchase_request_lines_tbl l JOIN products p ON p.id = l.product_id
    LEFT JOIN units un ON un.id = l.unit_id LEFT JOIN units mu ON mu.id = p.measurment_unit
    WHERE l.request_id = ${id} ORDER BY l.sort_order, l.id`.catch(async () => sql`
    SELECT l.*, p.product_code, p.product_name, p.last_purchase_price, NULL AS unit_name, NULL AS last_purchase
    FROM purchase_request_lines_tbl l JOIN products p ON p.id = l.product_id WHERE l.request_id = ${id} ORDER BY l.sort_order, l.id`) as any[]
  const quotes = await sql`
    SELECT q.*, q.quote_date::text AS quote_date, q.valid_until::text AS valid_until, a.code AS supplier_code, a.name AS supplier_name,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', ql.id, 'request_line_id', ql.request_line_id, 'unit_price', ql.unit_price, 'quantity', ql.quantity,
        'lead_days', ql.lead_days, 'notes', ql.notes)) FROM supplier_quote_lines_tbl ql WHERE ql.quote_id = q.id), '[]'::jsonb) AS lines
    FROM supplier_quotes_tbl q LEFT JOIN account_tbl a ON a.id = q.supplier_account_id
    WHERE q.request_id = ${id} ORDER BY q.id` as any[]
  // طلبيات المشتريات المنشأة من هذا الطلب (reference_number = رقم الطلب)
  const orders = await sql`
    SELECT o.id, o.order_number, o.order_date::text AS order_date, o.customer_id AS supplier_account_id, o.customer_name AS supplier_name, o.total_amount
    FROM orders o WHERE o.order_type = 2 AND COALESCE(o.deleted, false) = false AND o.reference_number = ${request.code} ORDER BY o.id`.catch(() => []) as any[]
  return { ...request, lines, quotes, orders, comparison: compareQuotes(lines, quotes) }
}

/** مصفوفة المقارنة: لكل سطر أفضل سعر (الأقل) وأقصر مدة، ولكل عرض إجمالي السطور المسعّرة وعدد مرات الأفضل */
export function compareQuotes(lines: any[], quotes: any[]) {
  const best: Record<number, { quote_id: number; unit_price: number } | null> = {}
  const totals: Record<number, { total: number; priced: number; best: number }> = {}
  for (const quote of quotes) totals[quote.id] = { total: 0, priced: 0, best: 0 }
  for (const line of lines) {
    let winner: { quote_id: number; unit_price: number } | null = null
    for (const quote of quotes) {
      const offer = (quote.lines || []).find((row: any) => Number(row.request_line_id) === Number(line.id))
      if (!offer) continue
      const price = num(offer.unit_price)
      totals[quote.id].total += price * num(offer.quantity ?? line.quantity, num(line.quantity))
      totals[quote.id].priced++
      if (!winner || price < winner.unit_price) winner = { quote_id: quote.id, unit_price: price }
    }
    best[line.id] = winner
    if (winner) totals[winner.quote_id].best++
  }
  for (const key of Object.keys(totals)) totals[Number(key)].total = round(totals[Number(key)].total)
  return { best, totals }
}

// ── الكتابة (داخل withTenantTransaction) ──
async function writeLines(requestId: number, rawLines: unknown) {
  const lines = (Array.isArray(rawLines) ? rawLines : []).filter((line: any) => Number(line?.product_id) > 0)
  if (!lines.length) throw new PurchasingError("أضف صنفاً واحداً على الأقل")
  const products = new Set((await sql`SELECT id FROM products WHERE id = ANY(${lines.map((line: any) => Number(line.product_id))}::int[])` as any[]).map((row) => Number(row.id)))
  const keep: number[] = []
  let order = 0
  for (const line of lines as any[]) {
    order++
    if (!products.has(Number(line.product_id))) throw new PurchasingError(`السطر ${order}: الصنف غير موجود`)
    const quantity = round(num(line.quantity))
    if (!(quantity > 0)) throw new PurchasingError(`السطر ${order}: الكمية يجب أن تكون أكبر من صفر`)
    const id = Number(line.id) || 0
    if (id) {
      const [row] = await sql`UPDATE purchase_request_lines_tbl SET sort_order = ${order}, product_id = ${Number(line.product_id)}, unit_id = ${Number(line.unit_id) || null},
        quantity = ${quantity}, notes = ${text(line.notes, 300)} WHERE id = ${id} AND request_id = ${requestId} RETURNING id` as any[]
      if (row) { keep.push(id); continue }
    }
    const [row] = await sql`INSERT INTO purchase_request_lines_tbl (request_id, sort_order, product_id, unit_id, quantity, notes)
      VALUES (${requestId}, ${order}, ${Number(line.product_id)}, ${Number(line.unit_id) || null}, ${quantity}, ${text(line.notes, 300)}) RETURNING id` as any[]
    keep.push(Number(row.id))
  }
  await sql`DELETE FROM purchase_request_lines_tbl WHERE request_id = ${requestId} AND NOT (id = ANY(${keep}::int[]))`
}

export async function savePurchaseRequest(input: Record<string, any>, userId: string, branchId: number | null) {
  const id = Number(input.id) || 0
  const reqDate = isoDate(input.req_date) || new Date().toISOString().slice(0, 10)
  const needed = isoDate(input.needed_date)
  if (needed && needed < reqDate) throw new PurchasingError("تاريخ الحاجة قبل تاريخ الطلب")
  const warehouseId = Number(input.warehouse_id) || null
  if (warehouseId && !((await sql`SELECT 1 FROM warehouses WHERE id = ${warehouseId}`) as any[]).length) throw new PurchasingError("المستودع غير موجود")
  const source = ["manual", "alu_work_order", "planning"].includes(input.source) ? input.source : "manual"
  if (id) {
    const request = await lockRequest(id)
    if (!EDITABLE.includes(request.status)) throw new PurchasingError("يُعدَّل الطلب في حالة «مسودة» أو «مُقدَّم» فقط")
    await sql`UPDATE purchase_requests_tbl SET req_date = ${reqDate}, needed_date = ${needed}, warehouse_id = ${warehouseId}, notes = ${text(input.notes, 2000)}, updated_at = NOW() WHERE id = ${id}`
    await writeLines(id, input.lines)
    return id
  }
  const sourceRef = text(input.source_ref, 60)
  if (source !== "manual" && sourceRef) {
    const [open] = await sql`SELECT code FROM purchase_requests_tbl WHERE source = ${source} AND source_ref = ${sourceRef} AND status NOT IN ('rejected', 'cancelled', 'closed')` as any[]
    if (open) throw new PurchasingError(`يوجد طلب شراء مفتوح لنفس المصدر: ${open.code}`)
  }
  const [row] = await sql`
    INSERT INTO purchase_requests_tbl (code, req_date, needed_date, branch_id, warehouse_id, status, source, source_ref, notes, requested_by)
    VALUES (${await nextCode()}, ${reqDate}, ${needed}, ${branchId}, ${warehouseId}, ${input.submit ? "submitted" : "draft"}, ${source}, ${sourceRef}, ${text(input.notes, 2000)}, ${userId})
    RETURNING id` as any[]
  await writeLines(Number(row.id), input.lines)
  return Number(row.id)
}

/** تغيير الحالة: submit | approve | reject | reopen | close | cancel */
export async function setPurchaseRequestStatus(id: number, action: string, reason: string | null, userId: string) {
  const request = await lockRequest(id)
  const why = text(reason, 500)
  // approval: "set" يسجل المعتمد، "clear" يمسحه، "keep" يتركه (بلا أجزاء sql متداخلة — المساعد لا يعيد ترقيم $n)
  const go = async (status: string, approval: "set" | "clear" | "keep" = "keep") => {
    await sql`UPDATE purchase_requests_tbl SET status = ${status}, status_reason = ${why}, updated_at = NOW(),
      approved_by = CASE ${approval} WHEN 'set' THEN ${userId} WHEN 'clear' THEN NULL ELSE approved_by END,
      approved_at = CASE ${approval} WHEN 'set' THEN NOW() WHEN 'clear' THEN NULL ELSE approved_at END WHERE id = ${id}`
  }
  if (action === "submit") {
    if (request.status !== "draft") throw new PurchasingError("يُقدَّم الطلب من حالة «مسودة» فقط")
    await go("submitted")
  } else if (action === "approve") {
    if (!EDITABLE.includes(request.status)) throw new PurchasingError("يُعتمد الطلب من حالة «مسودة» أو «مُقدَّم» فقط")
    await go("approved", "set")
  } else if (action === "reject") {
    if (!EDITABLE.includes(request.status)) throw new PurchasingError("يُرفض الطلب قبل اعتماده فقط")
    if (!why) throw new PurchasingError("سبب الرفض مطلوب")
    await go("rejected")
  } else if (action === "reopen") {
    if (!["rejected", "approved"].includes(request.status)) throw new PurchasingError("يُعاد فتح الطلب المرفوض أو المعتمد فقط")
    const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM purchase_request_lines_tbl WHERE request_id = ${id} AND awarded_quote_line_id IS NOT NULL` as any[]
    if (count) throw new PurchasingError("في الطلب أسطر مُرسّاة — ألغِ الترسية أولاً")
    await go("draft", "clear")
  } else if (action === "close") {
    if (!QUOTABLE.includes(request.status)) throw new PurchasingError("يُغلق الطلب المعتمد فقط")
    await go("closed")
  } else if (action === "cancel") {
    if (["ordered", "closed", "cancelled"].includes(request.status)) throw new PurchasingError("لا يمكن إلغاء الطلب بحالته الحالية")
    if (!why) throw new PurchasingError("سبب الإلغاء مطلوب")
    await go("cancelled")
  } else throw new PurchasingError("إجراء غير معروف")
}

export async function deletePurchaseRequest(id: number) {
  const request = await lockRequest(id)
  if (!["draft", "rejected", "cancelled"].includes(request.status)) throw new PurchasingError("يُحذف الطلب في حالة «مسودة» أو «مرفوض» أو «ملغى» فقط")
  await sql`DELETE FROM purchase_requests_tbl WHERE id = ${id}`
}

// ── عروض الموردين ──
export async function saveSupplierQuote(input: Record<string, any>, userId: string) {
  const requestId = Number(input.request_id) || 0
  const request = await lockRequest(requestId)
  if (!QUOTABLE.includes(request.status)) throw new PurchasingError("تُسجَّل عروض الموردين على طلب معتمد فقط")
  const supplierId = Number(input.supplier_account_id) || 0
  if (!supplierId) throw new PurchasingError("اختر المورد")
  if (!((await sql`SELECT 1 FROM account_tbl WHERE id = ${supplierId}`) as any[]).length) throw new PurchasingError("حساب المورد غير موجود")
  const quoteDate = isoDate(input.quote_date) || new Date().toISOString().slice(0, 10)
  const validUntil = isoDate(input.valid_until)
  if (validUntil && validUntil < quoteDate) throw new PurchasingError("تاريخ صلاحية العرض قبل تاريخه")
  const leadDays = input.lead_days === "" || input.lead_days == null ? null : Math.trunc(num(input.lead_days))
  if (leadDays !== null && (leadDays < 0 || leadDays > 3650)) throw new PurchasingError("مدة التوريد غير منطقية")
  const requestLines = new Map((await sql`SELECT id, awarded_quote_line_id FROM purchase_request_lines_tbl WHERE request_id = ${requestId}` as any[]).map((row) => [Number(row.id), row]))
  const offers = (Array.isArray(input.lines) ? input.lines : []).filter((line: any) => line?.unit_price !== "" && line?.unit_price != null && requestLines.has(Number(line.request_line_id)))
  if (!offers.length) throw new PurchasingError("أدخل سعراً لسطر واحد على الأقل")
  for (const offer of offers as any[]) {
    if (!(num(offer.unit_price, -1) >= 0)) throw new PurchasingError("سعر غير صالح")
    if (offer.quantity !== "" && offer.quantity != null && !(num(offer.quantity) > 0)) throw new PurchasingError("الكمية المعروضة يجب أن تكون أكبر من صفر")
  }
  let id = Number(input.id) || 0
  if (id) {
    const [quote] = await sql`SELECT id FROM supplier_quotes_tbl WHERE id = ${id} AND request_id = ${requestId}` as any[]
    if (!quote) throw new PurchasingError("العرض غير موجود", 404)
    const [awarded] = await sql`SELECT COUNT(*)::int AS count FROM purchase_request_lines_tbl l JOIN supplier_quote_lines_tbl ql ON ql.id = l.awarded_quote_line_id WHERE ql.quote_id = ${id}` as any[]
    if (awarded.count) throw new PurchasingError("العرض مُرسّى على أسطر — ألغِ الترسية قبل تعديله")
    await sql`UPDATE supplier_quotes_tbl SET supplier_account_id = ${supplierId}, quote_ref = ${text(input.quote_ref, 60)}, quote_date = ${quoteDate}, valid_until = ${validUntil},
      lead_days = ${leadDays}, payment_terms = ${text(input.payment_terms, 200)}, notes = ${text(input.notes, 2000)}, updated_at = NOW() WHERE id = ${id}`
    await sql`DELETE FROM supplier_quote_lines_tbl WHERE quote_id = ${id}`
  } else {
    const [dup] = await sql`SELECT id FROM supplier_quotes_tbl WHERE request_id = ${requestId} AND supplier_account_id = ${supplierId}` as any[]
    if (dup) throw new PurchasingError("يوجد عرض لهذا المورد على الطلب — عدّله بدل إضافة عرض جديد")
    const [row] = await sql`INSERT INTO supplier_quotes_tbl (request_id, supplier_account_id, quote_ref, quote_date, valid_until, lead_days, payment_terms, notes, created_by)
      VALUES (${requestId}, ${supplierId}, ${text(input.quote_ref, 60)}, ${quoteDate}, ${validUntil}, ${leadDays}, ${text(input.payment_terms, 200)}, ${text(input.notes, 2000)}, ${userId}) RETURNING id` as any[]
    id = Number(row.id)
  }
  for (const offer of offers as any[]) {
    await sql`INSERT INTO supplier_quote_lines_tbl (quote_id, request_line_id, unit_price, quantity, lead_days, notes)
      VALUES (${id}, ${Number(offer.request_line_id)}, ${round(num(offer.unit_price))}, ${offer.quantity === "" || offer.quantity == null ? null : round(num(offer.quantity))},
        ${offer.lead_days === "" || offer.lead_days == null ? null : Math.trunc(num(offer.lead_days))}, ${text(offer.notes, 300)})`
  }
  return id
}

export async function deleteSupplierQuote(id: number) {
  const [quote] = await sql`SELECT q.id, q.request_id FROM supplier_quotes_tbl q WHERE q.id = ${id}` as any[]
  if (!quote) throw new PurchasingError("العرض غير موجود", 404)
  await lockRequest(Number(quote.request_id))
  const [awarded] = await sql`SELECT COUNT(*)::int AS count FROM purchase_request_lines_tbl l JOIN supplier_quote_lines_tbl ql ON ql.id = l.awarded_quote_line_id WHERE ql.quote_id = ${id}` as any[]
  if (awarded.count) throw new PurchasingError("العرض مُرسّى على أسطر — ألغِ الترسية قبل حذفه")
  await sql`DELETE FROM supplier_quotes_tbl WHERE id = ${id}`
}

/**
 * الترسية: awards = [{ request_line_id, quote_line_id | null }] — null يلغي ترسية السطر.
 * mode "best" يرسي كل سطر على أقل سعر. لا تُغيَّر ترسية سطر صدرت طلبية لمورده.
 */
export async function awardPurchaseRequest(id: number, input: Record<string, any>) {
  const request = await lockRequest(id)
  if (!QUOTABLE.includes(request.status)) throw new PurchasingError("الترسية على طلب معتمد فقط")
  const full = (await getPurchaseRequest(id))!
  const ordered = new Set(full.orders.map((order: any) => Number(order.supplier_account_id)))
  const supplierOfQuoteLine = new Map<number, number>()
  for (const quote of full.quotes) for (const line of quote.lines || []) supplierOfQuoteLine.set(Number(line.id), Number(quote.supplier_account_id))
  let awards: { request_line_id: number; quote_line_id: number | null }[] = []
  if (input.mode === "best") {
    awards = full.lines.map((line: any) => {
      const best = full.comparison.best[line.id]
      const quote = best ? full.quotes.find((row: any) => row.id === best.quote_id) : null
      const offer = quote?.lines.find((row: any) => Number(row.request_line_id) === Number(line.id))
      return { request_line_id: Number(line.id), quote_line_id: offer ? Number(offer.id) : null }
    })
  } else awards = (Array.isArray(input.awards) ? input.awards : []).map((row: any) => ({ request_line_id: Number(row.request_line_id), quote_line_id: Number(row.quote_line_id) || null }))
  let changed = 0
  for (const award of awards) {
    const line = full.lines.find((row: any) => Number(row.id) === award.request_line_id)
    if (!line) throw new PurchasingError("سطر الطلب غير موجود")
    const current = Number(line.awarded_quote_line_id) || null
    if (current === award.quote_line_id) continue
    if (current && ordered.has(supplierOfQuoteLine.get(current) || 0)) throw new PurchasingError(`${line.product_name}: صدرت طلبية مشتريات لمورد هذا السطر — لا يمكن تغيير الترسية`)
    if (award.quote_line_id && !supplierOfQuoteLine.has(award.quote_line_id)) throw new PurchasingError(`${line.product_name}: العرض المختار لا يخص هذا الطلب`)
    const offerLine = full.quotes.flatMap((quote: any) => quote.lines).find((row: any) => Number(row.id) === award.quote_line_id)
    if (award.quote_line_id && Number(offerLine?.request_line_id) !== Number(line.id)) throw new PurchasingError(`${line.product_name}: العرض المختار لسطر آخر`)
    await sql`UPDATE purchase_request_lines_tbl SET awarded_quote_line_id = ${award.quote_line_id} WHERE id = ${line.id}`
    changed++
  }
  return changed
}

/** بيانات طلبية المشتريات لمورد: الأسطر المُرسّاة عليه بأسعار عرضه (تُفتح شاشة الطلبية معبّأة) */
export async function purchaseOrderDraftFor(id: number, supplierAccountId: number) {
  const full = await getPurchaseRequest(id)
  if (!full) throw new PurchasingError("طلب الشراء غير موجود", 404)
  if (!QUOTABLE.includes(full.status)) throw new PurchasingError("الطلب غير معتمد")
  if (full.orders.some((order: any) => Number(order.supplier_account_id) === supplierAccountId)) throw new PurchasingError("صدرت طلبية مشتريات لهذا المورد من هذا الطلب")
  const quote = full.quotes.find((row: any) => Number(row.supplier_account_id) === supplierAccountId)
  if (!quote) throw new PurchasingError("لا يوجد عرض لهذا المورد")
  const offers = new Map<number, any>((quote.lines || []).map((row: any) => [Number(row.id), row]))
  const lines = full.lines.filter((line: any) => offers.has(Number(line.awarded_quote_line_id)))
  if (!lines.length) throw new PurchasingError("لا توجد أسطر مُرسّاة على هذا المورد")
  return {
    supplier_account_id: supplierAccountId, supplier_name: quote.supplier_name || "", reference_number: full.code,
    notes: `طلبية من طلب الشراء ${full.code}${quote.quote_ref ? ` — عرض المورد ${quote.quote_ref}` : ""}`,
    items: lines.map((line: any) => {
      const offer = offers.get(Number(line.awarded_quote_line_id))
      const quantity = num(offer.quantity) > 0 ? num(offer.quantity) : num(line.quantity)
      return { product_id: line.product_id, product_code: line.product_code, product_name: line.product_name, qnty: quantity, quantity,
        unit_price: num(offer.unit_price), unit_id: Number(line.unit_id) || 0, unit_name: line.unit_name || "", store_id: Number(full.warehouse_id) || 0, item_status: 1 }
    }),
  }
}

/** بعد إنشاء الطلبيات: «مُطلَب» عند وجود طلبية لكل مورد مُرسّى عليه */
export async function refreshOrderedStatus(id: number) {
  const full = await getPurchaseRequest(id)
  if (!full || full.status !== "approved") return
  const awardedSuppliers = new Set<number>()
  for (const quote of full.quotes) for (const line of quote.lines || []) {
    if (full.lines.some((row: any) => Number(row.awarded_quote_line_id) === Number(line.id))) awardedSuppliers.add(Number(quote.supplier_account_id))
  }
  const allAwarded = full.lines.every((line: any) => line.awarded_quote_line_id)
  const orderedSuppliers = new Set(full.orders.map((order: any) => Number(order.supplier_account_id)))
  if (allAwarded && awardedSuppliers.size && [...awardedSuppliers].every((supplier) => orderedSuppliers.has(supplier))) {
    await sql`UPDATE purchase_requests_tbl SET status = 'ordered', updated_at = NOW() WHERE id = ${id} AND status = 'approved'`
  }
}
