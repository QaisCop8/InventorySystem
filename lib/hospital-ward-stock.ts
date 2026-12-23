// مستودعات الأقسام: لكل قسم مستودع (warehouses) وقالب حد أدنى/أعلى للأصناف.
// • النواقص الصباحية: رصيد كل صنف في مستودع القسم (lib/stock-lots — المحفوظ والمرحّل) أقل من الحد الأدنى
//   ⇐ الكمية المقترحة = الحد الأعلى − الرصيد، تُرسل من مستودع الصيدلية (إعدادات المستشفى) بارسالية داخلية (10).
// • طلبات بين الأقسام: قسم يطلب من الصيدلية أو من قسم آخر؛ الجهة المورِّدة ترسل (ارسالية داخلية) أو ترفض.
// كل إرسال يُسجَّل في hos_stock_requests (kind refill|request) مع رقم الارسالية.
import sql, { withTenantTransaction } from "@/lib/database"
import { ensureHospitalTables, getHospitalSettings, HospitalError, idOrNull, nextNo, num, text } from "@/lib/hospitals"
import { lotBalances } from "@/lib/stock-lots"
import { allocateOutgoingLots } from "@/lib/expiry-lot-guard"
import { validateNegativeStock } from "@/lib/negative-stock-guard"
import { INTERNAL_DELIVERY_VCH_TYPE, applyVoucherStockEffect, regenerateVoucherCode } from "@/app/api/stock-vouchers/_lib"

type Line = { product_id: number; quantity: number }

// ------------------------------------------------------------------
// القوالب
// ------------------------------------------------------------------
export async function listStockTemplates() {
  await ensureHospitalTables()
  return sql`
    SELECT t.id, t.name, t.note, t.is_active, (SELECT COUNT(*)::int FROM hos_stock_template_lines l WHERE l.template_id = t.id) AS items,
      (SELECT string_agg(d.name, '، ' ORDER BY d.name) FROM hos_departments d WHERE d.stock_template_id = t.id) AS departments
    FROM hos_stock_templates t ORDER BY t.name`
}

export async function loadStockTemplate(id: number) {
  await ensureHospitalTables()
  const [template] = (await sql`SELECT * FROM hos_stock_templates WHERE id = ${id}`) as any[]
  if (!template) throw new HospitalError("القالب غير موجود")
  const lines = await sql`
    SELECT l.product_id, l.min_qty, l.max_qty, p.product_code, p.product_name
    FROM hos_stock_template_lines l JOIN products p ON p.id = l.product_id WHERE l.template_id = ${id} ORDER BY p.product_name`
  return { template, lines }
}

export async function saveStockTemplate(input: any, userId: string) {
  await ensureHospitalTables()
  const name = text(input.name, 150)
  if (!name) throw new HospitalError("اكتب اسم القالب")
  const lines = (Array.isArray(input.lines) ? input.lines : []).map((l: any) => ({ product_id: Number(l.product_id) || 0, min: num(l.min_qty), max: num(l.max_qty), name: text(l.product_name, 200) }))
    .filter((l: any) => l.product_id > 0)
  if (!lines.length) throw new HospitalError("أضف صنفاً واحداً على الأقل")
  const seen = new Set<number>()
  for (const l of lines) {
    if (seen.has(l.product_id)) throw new HospitalError(`الصنف مكرر في القالب: ${l.name || l.product_id}`)
    seen.add(l.product_id)
    if (l.min < 0 || l.max <= 0) throw new HospitalError(`أدخل حداً أدنى وأعلى صحيحين للصنف ${l.name || l.product_id}`)
    if (l.max < l.min) throw new HospitalError(`الحد الأعلى أقل من الحد الأدنى للصنف ${l.name || l.product_id}`)
  }
  return withTenantTransaction(async () => {
    let id = idOrNull(input.id)
    if (id) {
      const [row] = (await sql`UPDATE hos_stock_templates SET name = ${name}, note = ${text(input.note, 500) || null}, is_active = ${input.is_active !== false} WHERE id = ${id} RETURNING id`) as any[]
      if (!row) throw new HospitalError("القالب غير موجود")
      await sql`DELETE FROM hos_stock_template_lines WHERE template_id = ${id}`
    } else {
      id = Number(((await sql`INSERT INTO hos_stock_templates (name, note, is_active, insert_user) VALUES (${name}, ${text(input.note, 500) || null}, ${input.is_active !== false}, ${userId}) RETURNING id`) as any[])[0].id)
    }
    for (const l of lines) await sql`INSERT INTO hos_stock_template_lines (template_id, product_id, min_qty, max_qty) VALUES (${id}, ${l.product_id}, ${l.min}, ${l.max})`
    return { id }
  })
}

export async function deleteStockTemplate(id: number) {
  await ensureHospitalTables()
  const [used] = (await sql`SELECT name FROM hos_departments WHERE stock_template_id = ${id} LIMIT 1`) as any[]
  if (used) throw new HospitalError(`القالب مستخدم في القسم ${used.name} — غيّره أولاً`)
  await sql`DELETE FROM hos_stock_templates WHERE id = ${id}`
}

// ------------------------------------------------------------------
// الأرصدة والنواقص
// ------------------------------------------------------------------
async function balances(warehouseId: number, productIds: number[]) {
  const map = new Map<number, number>()
  if (!warehouseId || !productIds.length) return map
  for (const lot of await lotBalances({ warehouseId, productIds, mode: "active" })) map.set(lot.item_id, (map.get(lot.item_id) || 0) + lot.quantity)
  return map
}

/** نواقص مستودعات الأقسام: الأصناف تحت الحد الأدنى في كل قسم له مستودع وقالب فعّال */
export async function wardShortages(departmentId: number | null = null) {
  await ensureHospitalTables()
  const settings = await getHospitalSettings()
  const departments = (await sql`
    SELECT d.id, d.name, d.warehouse_id, w.warehouse_name, d.stock_template_id, t.name AS template_name
    FROM hos_departments d JOIN hos_stock_templates t ON t.id = d.stock_template_id AND t.is_active
    LEFT JOIN warehouses w ON w.id = d.warehouse_id
    WHERE d.is_active AND d.warehouse_id IS NOT NULL AND (${departmentId}::int IS NULL OR d.id = ${departmentId})
    ORDER BY d.name`) as any[]
  const pharmacy = Number(settings.warehouse_id) || 0
  const out: any[] = []
  for (const d of departments) {
    const lines = (await sql`
      SELECT l.product_id, l.min_qty, l.max_qty, p.product_code, p.product_name,
        (SELECT u.unit_name FROM product_units pu JOIN units u ON u.id = pu.unit_id WHERE pu.product_id = l.product_id ORDER BY (COALESCE(pu.to_main_qnty, 1) = 1) DESC, pu.id LIMIT 1) AS unit_name
      FROM hos_stock_template_lines l JOIN products p ON p.id = l.product_id WHERE l.template_id = ${d.stock_template_id}`) as any[]
    const ids = lines.map((l) => Number(l.product_id))
    const [here, there] = await Promise.all([balances(Number(d.warehouse_id), ids), pharmacy && pharmacy !== Number(d.warehouse_id) ? balances(pharmacy, ids) : Promise.resolve(new Map<number, number>())])
    const items = lines.map((l) => {
      const balance = here.get(Number(l.product_id)) || 0
      return { ...l, min_qty: num(l.min_qty), max_qty: num(l.max_qty), balance, pharmacy_balance: there.get(Number(l.product_id)) || 0, suggested: Math.max(0, num(l.max_qty) - balance) }
    }).filter((l) => l.balance < l.min_qty).sort((a, b) => a.balance / (a.min_qty || 1) - b.balance / (b.min_qty || 1))
    if (items.length) out.push({ ...d, items })
  }
  return { pharmacy_warehouse_id: pharmacy || null, departments: out }
}

/** رصيد قسم مقابل قالبه (كل الأصناف، لا النواقص فقط) */
export async function departmentStock(departmentId: number) {
  await ensureHospitalTables()
  const [d] = (await sql`SELECT id, name, warehouse_id, stock_template_id FROM hos_departments WHERE id = ${departmentId}`) as any[]
  if (!d) throw new HospitalError("القسم غير موجود")
  if (!d.warehouse_id) return { department: d, items: [] }
  const lines = d.stock_template_id ? (await sql`
    SELECT l.product_id, l.min_qty, l.max_qty, p.product_code, p.product_name FROM hos_stock_template_lines l JOIN products p ON p.id = l.product_id
    WHERE l.template_id = ${d.stock_template_id} ORDER BY p.product_name`) as any[] : []
  const map = await balances(Number(d.warehouse_id), lines.map((l) => Number(l.product_id)))
  return { department: d, items: lines.map((l) => ({ ...l, min_qty: num(l.min_qty), max_qty: num(l.max_qty), balance: map.get(Number(l.product_id)) || 0 })) }
}

// ------------------------------------------------------------------
// الارسالية الداخلية
// ------------------------------------------------------------------
async function transferCode(userId: string, branchId: number | null) {
  // داخل المعاملة لا يُسمح بخطأ SQL (لا savepoints) — نتحقق من وجود الجداول أولاً
  const [exists] = (await sql`SELECT to_regclass('voucher_book_user_permissions_tbl') IS NOT NULL AND to_regclass('voucher_books_tbl') IS NOT NULL AS ok`) as any[]
  const [book] = exists?.ok ? (await sql`
    SELECT p.vch_book_id FROM voucher_book_user_permissions_tbl p
    WHERE p.user_id = ${Number(userId) || 0} AND p.voucher_type_id = ${INTERNAL_DELIVERY_VCH_TYPE} AND COALESCE(p.is_default, 0) = 1 ORDER BY p.vch_book_id LIMIT 1`) as any[] : []
  const bookId = Number(book?.vch_book_id || 0) || null
  if (bookId) {
    const code = await regenerateVoucherCode("", INTERNAL_DELIVERY_VCH_TYPE, bookId, branchId)
    if (code) return { code, bookId }
  }
  await sql`SELECT pg_advisory_xact_lock(hashtext('T0'))`
  const rows = (await sql`SELECT vch_code FROM voucher_header_tbl WHERE vch_type = 10 AND vch_code LIKE 'T0%'`) as any[]
  const last = rows.reduce((m, r) => { const x = String(r.vch_code).match(/^T0(\d+)$/); return x ? Math.max(m, Number(x[1])) : m }, 0)
  return { code: `T0${String(last + 1).padStart(8, "0")}`, bookId: 0 }
}

/** ارسالية داخلية معتمدة بالوحدة الرئيسية، بسعر آخر شراء. تُستدعى داخل المعاملة؛ أثر المخزون بعد COMMIT. */
async function createTransfer(fromWarehouse: number, toWarehouse: number, lines: Line[], userId: string, note: string) {
  const settings = await getHospitalSettings()
  const [currency] = (await sql`SELECT id FROM currency ORDER BY id LIMIT 1`) as any[]
  if (!currency) throw new HospitalError("يجب تعريف عملة قبل الارسالية الداخلية")
  const ids = lines.map((l) => l.product_id)
  const products = (await sql`
    SELECT p.id, p.product_name, p.barcode, COALESCE(p.last_purchase_price, 0) AS price,
      (SELECT pu.unit_id FROM product_units pu WHERE pu.product_id = p.id ORDER BY (COALESCE(pu.to_main_qnty, 1) = 1) DESC, pu.id LIMIT 1) AS unit_id
    FROM products p WHERE p.id = ANY(${ids}::int[])`) as any[]
  const items = lines.map((l) => {
    const p = products.find((x) => Number(x.id) === l.product_id)
    if (!p) throw new HospitalError("صنف غير موجود")
    return { item_id: l.product_id, product_id: l.product_id, item_name: String(p.product_name || ""), unit_id: p.unit_id ? Number(p.unit_id) : null, qnty: l.quantity, quantity: l.quantity, price: num(p.price), barcode: p.barcode || null }
  })
  const problem = await validateNegativeStock({ vchType: INTERNAL_DELIVERY_VCH_TYPE, items, fromStoreId: fromWarehouse, toStoreId: toWarehouse })
  if (problem) throw new HospitalError(problem)
  const { code, bookId } = await transferCode(userId, settings.branch_id)
  const total = items.reduce((s, i) => s + i.qnty * i.price, 0)
  const [header] = (await sql`
    INSERT INTO voucher_header_tbl (vch_type, vch_code, vch_date, vch_book_id, currency_id, rate, branch_id, to_store_id, from_store_id, amount, status, vch_status, insert_user, note)
    VALUES (${INTERNAL_DELIVERY_VCH_TYPE}, ${code}, CURRENT_TIMESTAMP, ${bookId}, ${currency.id}, 1, ${settings.branch_id}, ${toWarehouse}, ${fromWarehouse}, ${total}, 2, 2, ${Number(userId) || null}, ${note})
    RETURNING id`) as any[]
  // صنف بصلاحية/رقم تشغيلي: يُنقل من الدفعات الأقرب انتهاءً في المستودع المرسل
  for (const i of await allocateOutgoingLots(INTERNAL_DELIVERY_VCH_TYPE, items as any[], { fallbackStoreId: fromWarehouse })) {
    await sql`INSERT INTO voucher_items_tbl (voucher_id, item_id, item_name, unit_id, store_id, qnty, price, barcode, expiry_date, batch_no)
      VALUES (${header.id}, ${i.item_id}, ${i.item_name}, ${i.unit_id}, ${toWarehouse}, ${i.qnty}, ${i.price}, ${i.barcode}, ${i.expiry_date || null}, ${i.batch_no || null})`
  }
  return { voucherId: Number(header.id), code, items: items.map((i) => ({ product_id: i.product_id, quantity: i.qnty })), fromWarehouse, toWarehouse }
}

const afterCommit = async (t: { voucherId: number; items: any[]; fromWarehouse: number; toWarehouse: number } | null) => {
  if (!t) return
  try { await applyVoucherStockEffect(INTERNAL_DELIVERY_VCH_TYPE, t.voucherId, t.items, t.fromWarehouse, t.toWarehouse) }
  catch (error) { console.error("hospital ward transfer stock effect", t.voucherId, error) }
}

const cleanLines = (raw: unknown): Line[] => {
  const lines = (Array.isArray(raw) ? raw : []).map((l: any) => ({ product_id: Number(l.product_id) || 0, quantity: num(l.quantity) })).filter((l) => l.product_id > 0 && l.quantity > 0)
  if (!lines.length) throw new HospitalError("أدخل كمية لصنف واحد على الأقل")
  if (new Set(lines.map((l) => l.product_id)).size !== lines.length) throw new HospitalError("صنف مكرر في الطلب")
  return lines
}

async function departmentWarehouse(id: number) {
  const [d] = (await sql`SELECT id, name, warehouse_id FROM hos_departments WHERE id = ${id}`) as any[]
  if (!d) throw new HospitalError("القسم غير موجود")
  if (!d.warehouse_id) throw new HospitalError(`لم يُحدَّد مستودع للقسم ${d.name} — عرّفه في ملفات المستشفى ← الأقسام`)
  return d
}

async function pharmacyWarehouse() {
  const settings = await getHospitalSettings()
  if (!settings.warehouse_id) throw new HospitalError("حدّد مستودع الصيدلية في إعدادات المستشفى")
  return Number(settings.warehouse_id)
}

/** إرسال نواقص قسم من الصيدلية مباشرة (من شاشة النواقص) */
export async function sendRefill(input: any, userId: string) {
  await ensureHospitalTables()
  const lines = cleanLines(input.lines)
  const transfer = await withTenantTransaction(async () => {
    const d = await departmentWarehouse(Number(input.department_id) || 0)
    const from = await pharmacyWarehouse()
    if (from === Number(d.warehouse_id)) throw new HospitalError("مستودع القسم هو نفسه مستودع الصيدلية")
    const no = await nextNo("stock_request", "SR")
    const t = await createTransfer(from, Number(d.warehouse_id), lines, userId, `نواقص قسم ${d.name} — ${no}`)
    const [r] = (await sql`
      INSERT INTO hos_stock_requests (request_no, kind, department_id, supplier_department_id, from_warehouse_id, to_warehouse_id, status, note, voucher_id, insert_user, sent_user, sent_at)
      VALUES (${no}, 'refill', ${d.id}, NULL, ${from}, ${d.warehouse_id}, 'sent', ${text(input.note, 500) || null}, ${t.voucherId}, ${userId}, ${userId}, now()) RETURNING id`) as any[]
    for (const l of lines) await sql`INSERT INTO hos_stock_request_lines (request_id, product_id, requested_qty, sent_qty) VALUES (${r.id}, ${l.product_id}, ${l.quantity}, ${l.quantity})`
    return { ...t, request_no: no }
  })
  await afterCommit(transfer)
  return { request_no: transfer.request_no, voucher_code: transfer.code }
}

// ------------------------------------------------------------------
// الطلبات بين الأقسام
// ------------------------------------------------------------------
/** supplier: "pharmacy" أو رقم القسم المورِّد */
export async function createStockRequest(input: any, userId: string) {
  await ensureHospitalTables()
  const lines = cleanLines(input.lines)
  return withTenantTransaction(async () => {
    const d = await departmentWarehouse(Number(input.department_id) || 0)
    let supplierDept: number | null = null
    let from: number
    if (String(input.supplier || "pharmacy") === "pharmacy") from = await pharmacyWarehouse()
    else {
      const s = await departmentWarehouse(Number(input.supplier) || 0)
      supplierDept = Number(s.id)
      from = Number(s.warehouse_id)
    }
    if (supplierDept === Number(d.id)) throw new HospitalError("لا يطلب القسم من نفسه")
    if (from === Number(d.warehouse_id)) throw new HospitalError("المستودع المورِّد هو نفسه مستودع القسم")
    const no = await nextNo("stock_request", "SR")
    const [r] = (await sql`
      INSERT INTO hos_stock_requests (request_no, kind, department_id, supplier_department_id, from_warehouse_id, to_warehouse_id, status, note, insert_user)
      VALUES (${no}, 'request', ${d.id}, ${supplierDept}, ${from}, ${d.warehouse_id}, 'requested', ${text(input.note, 500) || null}, ${userId}) RETURNING id`) as any[]
    for (const l of lines) await sql`INSERT INTO hos_stock_request_lines (request_id, product_id, requested_qty) VALUES (${r.id}, ${l.product_id}, ${l.quantity})`
    return { id: Number(r.id), request_no: no }
  })
}

export async function listStockRequests(filters: { status?: string | null; from?: string | null; to?: string | null; supplier?: string | null }) {
  await ensureHospitalTables()
  const status = filters.status && filters.status !== "all" ? filters.status : null
  const pharmacyOnly = filters.supplier === "pharmacy"
  const supplierDept = filters.supplier && filters.supplier !== "pharmacy" ? Number(filters.supplier) || -1 : null
  return sql`
    SELECT r.*, d.name AS department_name, COALESCE(sd.name, 'الصيدلية') AS supplier_name, fw.warehouse_name AS from_warehouse, tw.warehouse_name AS to_warehouse,
      h.vch_code AS voucher_code, iu.full_name AS insert_user_name, su.full_name AS sent_user_name,
      (SELECT COUNT(*)::int FROM hos_stock_request_lines l WHERE l.request_id = r.id) AS items
    FROM hos_stock_requests r JOIN hos_departments d ON d.id = r.department_id LEFT JOIN hos_departments sd ON sd.id = r.supplier_department_id
    LEFT JOIN warehouses fw ON fw.id = r.from_warehouse_id LEFT JOIN warehouses tw ON tw.id = r.to_warehouse_id
    LEFT JOIN voucher_header_tbl h ON h.id = r.voucher_id
    LEFT JOIN user_settings iu ON iu.user_id::text = r.insert_user LEFT JOIN user_settings su ON su.user_id::text = r.sent_user
    WHERE (${status}::text IS NULL OR r.status = ${status})
      AND (${pharmacyOnly} = false OR r.supplier_department_id IS NULL)
      AND (${supplierDept}::int IS NULL OR r.supplier_department_id = ${supplierDept}::int)
      AND (${status}::text = 'requested' OR r.created_at::date BETWEEN COALESCE(${filters.from || null}::date, CURRENT_DATE - 30) AND COALESCE(${filters.to || null}::date, CURRENT_DATE))
    ORDER BY (r.status = 'requested') DESC, r.id DESC LIMIT 500`
}

export async function loadStockRequest(id: number) {
  await ensureHospitalTables()
  const [request] = (await sql`
    SELECT r.*, d.name AS department_name, COALESCE(sd.name, 'الصيدلية') AS supplier_name, h.vch_code AS voucher_code
    FROM hos_stock_requests r JOIN hos_departments d ON d.id = r.department_id LEFT JOIN hos_departments sd ON sd.id = r.supplier_department_id
    LEFT JOIN voucher_header_tbl h ON h.id = r.voucher_id WHERE r.id = ${id}`) as any[]
  if (!request) throw new HospitalError("الطلب غير موجود")
  const lines = (await sql`
    SELECT l.*, p.product_code, p.product_name FROM hos_stock_request_lines l JOIN products p ON p.id = l.product_id WHERE l.request_id = ${id} ORDER BY l.id`) as any[]
  const [from, to] = await Promise.all([balances(Number(request.from_warehouse_id), lines.map((l) => Number(l.product_id))), balances(Number(request.to_warehouse_id), lines.map((l) => Number(l.product_id)))])
  return { request, lines: lines.map((l) => ({ ...l, supplier_balance: from.get(Number(l.product_id)) || 0, department_balance: to.get(Number(l.product_id)) || 0 })) }
}

/** الجهة المورِّدة ترسل الطلب (كميات مرسلة قد تقل عن المطلوب) */
export async function sendStockRequest(id: number, input: any, userId: string) {
  await ensureHospitalTables()
  const transfer = await withTenantTransaction(async () => {
    const [r] = (await sql`SELECT * FROM hos_stock_requests WHERE id = ${id} FOR UPDATE`) as any[]
    if (!r) throw new HospitalError("الطلب غير موجود")
    if (r.status !== "requested") throw new HospitalError("الطلب ليس بانتظار الإرسال")
    const saved = (await sql`SELECT id, product_id, requested_qty FROM hos_stock_request_lines WHERE request_id = ${id}`) as any[]
    const sent = new Map<number, number>((Array.isArray(input.lines) ? input.lines : []).map((l: any) => [Number(l.id), num(l.sent_qty)]))
    const lines: Line[] = []
    for (const l of saved) {
      const qty = sent.has(Number(l.id)) ? sent.get(Number(l.id))! : num(l.requested_qty)
      if (qty < 0) throw new HospitalError("كمية مرسلة غير صحيحة")
      await sql`UPDATE hos_stock_request_lines SET sent_qty = ${qty} WHERE id = ${l.id}`
      if (qty > 0) lines.push({ product_id: Number(l.product_id), quantity: qty })
    }
    if (!lines.length) throw new HospitalError("لا كميات للإرسال — ارفض الطلب بدلاً من ذلك")
    const t = await createTransfer(Number(r.from_warehouse_id), Number(r.to_warehouse_id), lines, userId, `طلب أدوية بين الأقسام ${r.request_no}`)
    await sql`UPDATE hos_stock_requests SET status = 'sent', voucher_id = ${t.voucherId}, sent_user = ${userId}, sent_at = now() WHERE id = ${id}`
    return t
  })
  await afterCommit(transfer)
  return { voucher_code: transfer.code }
}

export async function closeStockRequest(id: number, status: "rejected" | "cancelled", reason: string, userId: string) {
  await ensureHospitalTables()
  const why = text(reason, 500)
  if (status === "rejected" && why.length < 3) throw new HospitalError("اكتب سبب الرفض")
  const [r] = (await sql`UPDATE hos_stock_requests SET status = ${status}, reject_reason = ${why || null}, sent_user = ${userId}, sent_at = now()
    WHERE id = ${id} AND status = 'requested' RETURNING id`) as any[]
  if (!r) throw new HospitalError("الطلب ليس بانتظار الإرسال")
  return { ok: true }
}

/** عدد الأقسام/الأصناف تحت الحد الأدنى + الطلبات المعلّقة — لشارة الصيدلية */
export async function wardStockAlerts() {
  const { departments } = await wardShortages()
  const [pending] = (await sql`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE supplier_department_id IS NULL)::int AS pharmacy FROM hos_stock_requests WHERE status = 'requested'`) as any[]
  return { departments: departments.length, items: departments.reduce((s, d) => s + d.items.length, 0), pending: Number(pending?.n || 0), pending_pharmacy: Number(pending?.pharmacy || 0) }
}
