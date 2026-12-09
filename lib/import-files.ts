import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { PurchasingError } from "@/lib/purchase-requests"

// ملفات الاستيراد (المرحلة G): اعتماد مستندي + شحنة/بوليصة + جمارك + حاويات، مربوطة بطلبيات المشتريات
// وفواتير/إرساليات المشتريات الموجودة. التكلفة لا تُخزَّن هنا: تُقرأ من مبالغ الفواتير المرتبطة + مستندات
// «تحميل تكاليف الشحن والجمارك» (landed_costs_tbl) على تلك الفواتير، فتبقى مصدراً واحداً للحقيقة.

export const IMPORT_FILE_STATUSES = ["open", "shipped", "arrived", "cleared", "closed", "cancelled"] as const
export const IMPORT_PURCHASE_VOUCHER_TYPES = [17, 18]
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

export function ensureImportFileTables() {
  return runSchemaOnce("lib/import-files.ts#ensureImportFileTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS import_files_tbl (
        id SERIAL PRIMARY KEY,
        code VARCHAR(30) NOT NULL,
        file_date DATE NOT NULL,
        branch_id INTEGER,
        supplier_account_id INTEGER,
        status VARCHAR(15) NOT NULL DEFAULT 'open',
        origin_country VARCHAR(80),
        incoterm VARCHAR(10),
        lc_no VARCHAR(60), lc_bank VARCHAR(120), lc_amount NUMERIC(18,4), lc_currency_id INTEGER, lc_open_date DATE, lc_expiry_date DATE,
        bl_no VARCHAR(60), shipping_line VARCHAR(120), vessel VARCHAR(120), port_loading VARCHAR(120), port_discharge VARCHAR(120),
        etd DATE, eta DATE, arrival_date DATE,
        customs_declaration_no VARCHAR(60), customs_date DATE, clearance_agent VARCHAR(120),
        notes TEXT,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS import_files_code_uq ON import_files_tbl (LOWER(code))`
    await sql`
      CREATE TABLE IF NOT EXISTS import_file_containers_tbl (
        id SERIAL PRIMARY KEY,
        file_id INTEGER NOT NULL REFERENCES import_files_tbl(id) ON DELETE CASCADE,
        container_no VARCHAR(20) NOT NULL,
        size_type VARCHAR(10),
        seal_no VARCHAR(40),
        packages INTEGER,
        gross_weight_kg NUMERIC(14,3),
        net_weight_kg NUMERIC(14,3),
        notes VARCHAR(300)
      )`
    await sql`CREATE INDEX IF NOT EXISTS import_file_containers_file_idx ON import_file_containers_tbl (file_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS import_file_links_tbl (
        id SERIAL PRIMARY KEY,
        file_id INTEGER NOT NULL REFERENCES import_files_tbl(id) ON DELETE CASCADE,
        link_type VARCHAR(10) NOT NULL CHECK (link_type IN ('order', 'voucher')),
        ref_id INTEGER NOT NULL
      )`
    // الطلبية/الفاتورة تتبع ملف استيراد واحداً فقط
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS import_file_links_ref_uq ON import_file_links_tbl (link_type, ref_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS import_file_attachments_tbl (
        id SERIAL PRIMARY KEY,
        file_id INTEGER NOT NULL REFERENCES import_files_tbl(id) ON DELETE CASCADE,
        doc_type VARCHAR(20),
        file_name VARCHAR(255) NOT NULL,
        mime_type VARCHAR(120),
        size_bytes INTEGER NOT NULL,
        data BYTEA NOT NULL,
        uploaded_by TEXT,
        uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS import_file_attachments_file_idx ON import_file_attachments_tbl (file_id)`
  })
}

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }
const optNum = (value: unknown) => (value === "" || value == null || !Number.isFinite(Number(value)) ? null : Number(value))
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const round = (value: number, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits

async function lockFile(id: number) {
  const [row] = await sql`SELECT * FROM import_files_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!row) throw new PurchasingError("ملف الاستيراد غير موجود", 404)
  return row
}
function assertEditable(file: any) {
  if (["closed", "cancelled"].includes(file.status)) throw new PurchasingError("ملف الاستيراد مغلق أو ملغى — أعد فتحه أولاً")
}

export async function listImportFiles(branchIds: number[]) {
  await ensureImportFileTables()
  return sql`
    SELECT f.id, f.code, f.file_date::text AS file_date, f.status, f.bl_no, f.lc_no, f.vessel, f.eta::text AS eta, f.arrival_date::text AS arrival_date,
      f.branch_id, b.branch_name, a.name AS supplier_name,
      (SELECT COUNT(*)::int FROM import_file_containers_tbl c WHERE c.file_id = f.id) AS containers_count,
      (SELECT COUNT(*)::int FROM import_file_links_tbl l WHERE l.file_id = f.id AND l.link_type = 'voucher') AS vouchers_count
    FROM import_files_tbl f LEFT JOIN branches b ON b.id = f.branch_id LEFT JOIN account_tbl a ON a.id = f.supplier_account_id
    WHERE f.branch_id IS NULL OR f.branch_id = ANY(${branchIds}::int[])
    ORDER BY f.id DESC LIMIT 2000` as Promise<any[]>
}

export async function getImportFile(id: number) {
  await ensureImportFileTables()
  const [file] = await sql`
    SELECT f.*, f.file_date::text AS file_date, f.lc_open_date::text AS lc_open_date, f.lc_expiry_date::text AS lc_expiry_date,
      f.etd::text AS etd, f.eta::text AS eta, f.arrival_date::text AS arrival_date, f.customs_date::text AS customs_date,
      b.branch_name, a.code AS supplier_code, a.name AS supplier_name, c.currency_name AS lc_currency_name
    FROM import_files_tbl f LEFT JOIN branches b ON b.id = f.branch_id LEFT JOIN account_tbl a ON a.id = f.supplier_account_id
    LEFT JOIN currency c ON c.id = f.lc_currency_id
    WHERE f.id = ${id}` as any[]
  if (!file) return null
  const containers = await sql`SELECT * FROM import_file_containers_tbl WHERE file_id = ${id} ORDER BY id` as any[]
  const orders = await sql`
    SELECT l.id AS link_id, o.id, o.order_number, o.order_date::text AS order_date, o.customer_name AS supplier_name, o.total_amount, o.reference_number
    FROM import_file_links_tbl l JOIN orders o ON o.id = l.ref_id
    WHERE l.file_id = ${id} AND l.link_type = 'order' ORDER BY o.id` as any[]
  const vouchers = await sql`
    SELECT l.id AS link_id, vh.id, vh.vch_code, vh.vch_type, vh.vch_date::date::text AS vch_date, vh.status, vh.amount, COALESCE(NULLIF(vh.rate, 0), 1) AS rate,
      c.currency_name AS currency_name, a.name AS supplier_name,
      (SELECT COALESCE(SUM(lc.total_amount * COALESCE(NULLIF(lc.rate, 0), 1)), 0) FROM landed_costs_tbl lc WHERE lc.purchase_voucher_id = vh.id AND lc.status <> 3) AS landed_total,
      (SELECT COALESCE(SUM(COALESCE(vi.main_unit_quantity, vi.qnty, 0) * COALESCE(p.weight, 0)), 0)
         FROM voucher_items_tbl vi JOIN products p ON p.id = vi.item_id WHERE vi.voucher_id = vh.id) AS items_weight_kg
    FROM import_file_links_tbl l JOIN voucher_header_tbl vh ON vh.id = l.ref_id
    LEFT JOIN currency c ON c.id = vh.currency_id LEFT JOIN account_tbl a ON a.id = vh.account_id
    WHERE l.file_id = ${id} AND l.link_type = 'voucher' ORDER BY vh.vch_date, vh.id`.catch(async (error: any) => {
      // قاعدة بلا وحدة تحميل التكاليف بعد: نفس الاستعلام دون landed_costs_tbl
      if (!/landed_costs_tbl/.test(String(error?.message))) throw error
      return sql`
        SELECT l.id AS link_id, vh.id, vh.vch_code, vh.vch_type, vh.vch_date::date::text AS vch_date, vh.status, vh.amount, COALESCE(NULLIF(vh.rate, 0), 1) AS rate,
          c.currency_name AS currency_name, a.name AS supplier_name, 0 AS landed_total,
          (SELECT COALESCE(SUM(COALESCE(vi.main_unit_quantity, vi.qnty, 0) * COALESCE(p.weight, 0)), 0)
             FROM voucher_items_tbl vi JOIN products p ON p.id = vi.item_id WHERE vi.voucher_id = vh.id) AS items_weight_kg
        FROM import_file_links_tbl l JOIN voucher_header_tbl vh ON vh.id = l.ref_id
        LEFT JOIN currency c ON c.id = vh.currency_id LEFT JOIN account_tbl a ON a.id = vh.account_id
        WHERE l.file_id = ${id} AND l.link_type = 'voucher' ORDER BY vh.vch_date, vh.id`
    }) as any[]
  const landedDocs = vouchers.length ? await sql`
    SELECT lc.id, lc.code, lc.doc_date::text AS doc_date, lc.purchase_voucher_id, lc.method, lc.total_amount * COALESCE(NULLIF(lc.rate, 0), 1) AS total_amount, lc.status
    FROM landed_costs_tbl lc WHERE lc.purchase_voucher_id = ANY(${vouchers.map((row) => Number(row.id))}::int[]) AND lc.status <> 3 ORDER BY lc.id`.catch(() => []) as any[] : []
  const attachments = await sql`
    SELECT a.id, a.doc_type, a.file_name, a.mime_type, a.size_bytes, a.uploaded_at, u.full_name AS uploaded_by_name
    FROM import_file_attachments_tbl a LEFT JOIN user_settings u ON u.user_id::text = a.uploaded_by
    WHERE a.file_id = ${id} ORDER BY a.id` as any[]
  return { ...file, containers, orders, vouchers, landed_docs: landedDocs, attachments, costs: importCostSummary(containers, vouchers) }
}

/**
 * ملخص التكلفة بالعملة الأساسية: قيمة البضاعة (مبلغ الفاتورة × سعر الصرف، الفواتير غير الملغاة فقط) + التكاليف المحمّلة
 * (landed_costs_tbl.total_amount × rate). الوزن: صافي أوزان الحاويات إن أُدخلت، وإلا أوزان الأصناف.
 */
export function importCostSummary(containers: any[], vouchers: any[]) {
  const active = vouchers.filter((row) => Number(row.status) !== 3)
  const goods = active.reduce((sum, row) => sum + num(row.amount) * (num(row.rate) || 1), 0)
  const landed = active.reduce((sum, row) => sum + num(row.landed_total), 0)
  const containerNet = containers.reduce((sum, row) => sum + num(row.net_weight_kg), 0)
  const containerGross = containers.reduce((sum, row) => sum + num(row.gross_weight_kg), 0)
  const itemsWeight = active.reduce((sum, row) => sum + num(row.items_weight_kg), 0)
  const weight = containerNet > 0 ? containerNet : itemsWeight
  const total = goods + landed
  return {
    goods: round(goods, 2), landed: round(landed, 2), total: round(total, 2),
    landed_pct: goods > 0 ? round((landed / goods) * 100, 2) : null,
    weight_kg: round(weight, 3), weight_source: containerNet > 0 ? "containers" : itemsWeight > 0 ? "items" : null,
    container_gross_kg: round(containerGross, 3),
    cost_per_kg: weight > 0 ? round(total / weight, 4) : null, landed_per_kg: weight > 0 ? round(landed / weight, 4) : null,
  }
}

async function nextCode() {
  const [row] = await sql`SELECT COALESCE(MAX(NULLIF(regexp_replace(code, '\\D', '', 'g'), '')::bigint), 0) + 1 AS n FROM import_files_tbl WHERE code ~ '^IMP-[0-9]+$'` as any[]
  return `IMP-${String(row.n).padStart(5, "0")}`
}

const CONTAINER_NO = /^[A-Z]{4}\d{7}$/

async function writeContainers(fileId: number, raw: unknown) {
  const rows = (Array.isArray(raw) ? raw : []).filter((row: any) => String(row?.container_no || "").trim())
  const seen = new Set<string>()
  const keep: number[] = []
  for (const row of rows as any[]) {
    const containerNo = String(row.container_no).replace(/\s|-/g, "").toUpperCase()
    if (!CONTAINER_NO.test(containerNo)) throw new PurchasingError(`رقم الحاوية ${row.container_no} غير صالح — 4 أحرف ثم 7 أرقام (مثل MSCU1234567)`)
    if (seen.has(containerNo)) throw new PurchasingError(`الحاوية ${containerNo} مكررة`)
    seen.add(containerNo)
    const gross = optNum(row.gross_weight_kg), net = optNum(row.net_weight_kg)
    if ((gross ?? 0) < 0 || (net ?? 0) < 0) throw new PurchasingError(`الحاوية ${containerNo}: وزن سالب`)
    if (gross != null && net != null && net > gross) throw new PurchasingError(`الحاوية ${containerNo}: الوزن الصافي أكبر من القائم`)
    const values = [containerNo, text(row.size_type, 10), text(row.seal_no, 40), optNum(row.packages) == null ? null : Math.trunc(num(row.packages)), gross, net, text(row.notes, 300)] as const
    const id = Number(row.id) || 0
    if (id) {
      const [updated] = await sql`UPDATE import_file_containers_tbl SET container_no = ${values[0]}, size_type = ${values[1]}, seal_no = ${values[2]}, packages = ${values[3]},
        gross_weight_kg = ${values[4]}, net_weight_kg = ${values[5]}, notes = ${values[6]} WHERE id = ${id} AND file_id = ${fileId} RETURNING id` as any[]
      if (updated) { keep.push(id); continue }
    }
    const [inserted] = await sql`INSERT INTO import_file_containers_tbl (file_id, container_no, size_type, seal_no, packages, gross_weight_kg, net_weight_kg, notes)
      VALUES (${fileId}, ${values[0]}, ${values[1]}, ${values[2]}, ${values[3]}, ${values[4]}, ${values[5]}, ${values[6]}) RETURNING id` as any[]
    keep.push(Number(inserted.id))
  }
  await sql`DELETE FROM import_file_containers_tbl WHERE file_id = ${fileId} AND NOT (id = ANY(${keep}::int[]))`
}

export async function saveImportFile(input: Record<string, any>, userId: string, branchId: number | null) {
  const id = Number(input.id) || 0
  const fileDate = isoDate(input.file_date) || new Date().toISOString().slice(0, 10)
  const supplierId = Number(input.supplier_account_id) || null
  if (supplierId && !((await sql`SELECT 1 FROM account_tbl WHERE id = ${supplierId}`) as any[]).length) throw new PurchasingError("حساب المورد غير موجود")
  const lcOpen = isoDate(input.lc_open_date), lcExpiry = isoDate(input.lc_expiry_date)
  if (lcOpen && lcExpiry && lcExpiry < lcOpen) throw new PurchasingError("انتهاء الاعتماد المستندي قبل تاريخ فتحه")
  const etd = isoDate(input.etd), eta = isoDate(input.eta)
  if (etd && eta && eta < etd) throw new PurchasingError("تاريخ الوصول المتوقع قبل تاريخ الإبحار")
  const lcAmount = optNum(input.lc_amount)
  if (lcAmount != null && lcAmount < 0) throw new PurchasingError("مبلغ الاعتماد سالب")
  const fields = {
    file_date: fileDate, supplier_account_id: supplierId, origin_country: text(input.origin_country, 80), incoterm: text(input.incoterm, 10),
    lc_no: text(input.lc_no, 60), lc_bank: text(input.lc_bank, 120), lc_amount: lcAmount, lc_currency_id: Number(input.lc_currency_id) || null,
    lc_open_date: lcOpen, lc_expiry_date: lcExpiry, bl_no: text(input.bl_no, 60), shipping_line: text(input.shipping_line, 120), vessel: text(input.vessel, 120),
    port_loading: text(input.port_loading, 120), port_discharge: text(input.port_discharge, 120), etd, eta, arrival_date: isoDate(input.arrival_date),
    customs_declaration_no: text(input.customs_declaration_no, 60), customs_date: isoDate(input.customs_date), clearance_agent: text(input.clearance_agent, 120),
    notes: text(input.notes, 4000),
  }
  let fileId = id
  if (id) {
    assertEditable(await lockFile(id))
    await sql`UPDATE import_files_tbl SET file_date = ${fields.file_date}, supplier_account_id = ${fields.supplier_account_id}, origin_country = ${fields.origin_country}, incoterm = ${fields.incoterm},
      lc_no = ${fields.lc_no}, lc_bank = ${fields.lc_bank}, lc_amount = ${fields.lc_amount}, lc_currency_id = ${fields.lc_currency_id}, lc_open_date = ${fields.lc_open_date}, lc_expiry_date = ${fields.lc_expiry_date},
      bl_no = ${fields.bl_no}, shipping_line = ${fields.shipping_line}, vessel = ${fields.vessel}, port_loading = ${fields.port_loading}, port_discharge = ${fields.port_discharge},
      etd = ${fields.etd}, eta = ${fields.eta}, arrival_date = ${fields.arrival_date}, customs_declaration_no = ${fields.customs_declaration_no}, customs_date = ${fields.customs_date},
      clearance_agent = ${fields.clearance_agent}, notes = ${fields.notes}, updated_at = NOW() WHERE id = ${id}`
  } else {
    const [row] = await sql`INSERT INTO import_files_tbl (code, branch_id, created_by, file_date, supplier_account_id, origin_country, incoterm, lc_no, lc_bank, lc_amount, lc_currency_id, lc_open_date, lc_expiry_date,
      bl_no, shipping_line, vessel, port_loading, port_discharge, etd, eta, arrival_date, customs_declaration_no, customs_date, clearance_agent, notes)
      VALUES (${await nextCode()}, ${branchId}, ${userId}, ${fields.file_date}, ${fields.supplier_account_id}, ${fields.origin_country}, ${fields.incoterm}, ${fields.lc_no}, ${fields.lc_bank}, ${fields.lc_amount},
      ${fields.lc_currency_id}, ${fields.lc_open_date}, ${fields.lc_expiry_date}, ${fields.bl_no}, ${fields.shipping_line}, ${fields.vessel}, ${fields.port_loading}, ${fields.port_discharge},
      ${fields.etd}, ${fields.eta}, ${fields.arrival_date}, ${fields.customs_declaration_no}, ${fields.customs_date}, ${fields.clearance_agent}, ${fields.notes}) RETURNING id` as any[]
    fileId = Number(row.id)
  }
  await writeContainers(fileId, input.containers)
  return fileId
}

/** open → shipped → arrived → cleared → closed، والإلغاء/إعادة الفتح */
export async function setImportFileStatus(id: number, status: string) {
  const file = await lockFile(id)
  if (!IMPORT_FILE_STATUSES.includes(status as any)) throw new PurchasingError("حالة غير معروفة")
  if (file.status === "cancelled" && status !== "open") throw new PurchasingError("الملف الملغى يُعاد فتحه أولاً")
  if (status === "arrived" && !file.arrival_date) await sql`UPDATE import_files_tbl SET arrival_date = CURRENT_DATE WHERE id = ${id}`
  if (status === "cleared" && !file.customs_declaration_no) throw new PurchasingError("أدخل رقم البيان الجمركي قبل «تم التخليص»")
  if (status === "closed") {
    const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM import_file_links_tbl l JOIN voucher_header_tbl vh ON vh.id = l.ref_id
      WHERE l.file_id = ${id} AND l.link_type = 'voucher' AND COALESCE(vh.status, 1) <> 3` as any[]
    if (!count) throw new PurchasingError("اربط فاتورة أو إرسالية مشتريات بالملف قبل إغلاقه")
  }
  await sql`UPDATE import_files_tbl SET status = ${status}, updated_at = NOW() WHERE id = ${id}`
}

export async function linkImportFile(id: number, linkType: string, refId: number) {
  assertEditable(await lockFile(id))
  if (linkType === "order") {
    const [order] = await sql`SELECT id FROM orders WHERE id = ${refId} AND order_type = 2 AND COALESCE(deleted, false) = false` as any[]
    if (!order) throw new PurchasingError("طلبية المشتريات غير موجودة")
  } else if (linkType === "voucher") {
    const [voucher] = await sql`SELECT id, status FROM voucher_header_tbl WHERE id = ${refId} AND vch_type = ANY(${IMPORT_PURCHASE_VOUCHER_TYPES}::int[])` as any[]
    if (!voucher) throw new PurchasingError("فاتورة/إرسالية المشتريات غير موجودة")
    if (Number(voucher.status) === 3) throw new PurchasingError("السند ملغى")
  } else throw new PurchasingError("نوع الربط غير معروف")
  const [taken] = await sql`SELECT f.code FROM import_file_links_tbl l JOIN import_files_tbl f ON f.id = l.file_id WHERE l.link_type = ${linkType} AND l.ref_id = ${refId}` as any[]
  if (taken) throw new PurchasingError(`مربوط مسبقاً بملف الاستيراد ${taken.code}`)
  await sql`INSERT INTO import_file_links_tbl (file_id, link_type, ref_id) VALUES (${id}, ${linkType}, ${refId})`
}

export async function unlinkImportFile(id: number, linkId: number) {
  assertEditable(await lockFile(id))
  const rows = await sql`DELETE FROM import_file_links_tbl WHERE id = ${linkId} AND file_id = ${id} RETURNING id` as any[]
  if (!rows.length) throw new PurchasingError("الربط غير موجود", 404)
}

/** مرشحات الربط: طلبيات/فواتير مشتريات غير مربوطة بأي ملف (اختيارياً لمورد الملف) */
export async function importLinkCandidates(id: number, search: string) {
  const file = (await sql`SELECT supplier_account_id FROM import_files_tbl WHERE id = ${id}` as any[])[0]
  if (!file) throw new PurchasingError("ملف الاستيراد غير موجود", 404)
  const like = `%${search.trim()}%`
  const supplier = Number(file.supplier_account_id) || null
  const orders = await sql`
    SELECT o.id, o.order_number AS code, o.order_date::text AS date, o.customer_name AS supplier_name, o.total_amount AS amount
    FROM orders o WHERE o.order_type = 2 AND COALESCE(o.deleted, false) = false
      AND NOT EXISTS (SELECT 1 FROM import_file_links_tbl l WHERE l.link_type = 'order' AND l.ref_id = o.id)
      AND (${supplier}::int IS NULL OR o.customer_id = ${supplier})
      AND (${search.trim()} = '' OR o.order_number ILIKE ${like} OR o.customer_name ILIKE ${like} OR COALESCE(o.reference_number, '') ILIKE ${like})
    ORDER BY o.id DESC LIMIT 50` as any[]
  const vouchers = await sql`
    SELECT vh.id, vh.vch_code AS code, vh.vch_type, vh.vch_date::date::text AS date, a.name AS supplier_name, vh.amount
    FROM voucher_header_tbl vh LEFT JOIN account_tbl a ON a.id = vh.account_id
    WHERE vh.vch_type = ANY(${IMPORT_PURCHASE_VOUCHER_TYPES}::int[]) AND COALESCE(vh.status, 1) <> 3
      AND NOT EXISTS (SELECT 1 FROM import_file_links_tbl l WHERE l.link_type = 'voucher' AND l.ref_id = vh.id)
      AND (${supplier}::int IS NULL OR vh.account_id = ${supplier})
      AND (${search.trim()} = '' OR vh.vch_code ILIKE ${like} OR COALESCE(a.name, '') ILIKE ${like})
    ORDER BY vh.vch_date DESC, vh.id DESC LIMIT 50` as any[]
  return { orders, vouchers }
}

export async function addImportAttachment(id: number, file: { name: string; type: string; bytes: Buffer }, docType: string | null, userId: string) {
  await lockFile(id)
  if (!file.bytes.length) throw new PurchasingError("الملف فارغ")
  if (file.bytes.length > MAX_ATTACHMENT_BYTES) throw new PurchasingError("حجم المرفق أكبر من 10 ميغابايت")
  const [row] = await sql`INSERT INTO import_file_attachments_tbl (file_id, doc_type, file_name, mime_type, size_bytes, data, uploaded_by)
    VALUES (${id}, ${text(docType, 20)}, ${file.name.slice(0, 255) || "file"}, ${file.type.slice(0, 120) || "application/octet-stream"}, ${file.bytes.length}, ${file.bytes}, ${userId}) RETURNING id` as any[]
  return Number(row.id)
}

export async function getImportAttachment(id: number, attachmentId: number) {
  const [row] = await sql`SELECT file_name, mime_type, data FROM import_file_attachments_tbl WHERE id = ${attachmentId} AND file_id = ${id}` as any[]
  return row || null
}

export async function deleteImportAttachment(id: number, attachmentId: number) {
  await lockFile(id)
  const rows = await sql`DELETE FROM import_file_attachments_tbl WHERE id = ${attachmentId} AND file_id = ${id} RETURNING id` as any[]
  if (!rows.length) throw new PurchasingError("المرفق غير موجود", 404)
}

export async function deleteImportFile(id: number) {
  const file = await lockFile(id)
  if (!["open", "cancelled"].includes(file.status)) throw new PurchasingError("يُحذف الملف في حالة «مفتوح» أو «ملغى» فقط")
  await sql`DELETE FROM import_files_tbl WHERE id = ${id}`
}
