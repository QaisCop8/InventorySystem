import type { NextRequest } from "next/server"
import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { getSessionUser } from "@/lib/tenant-auth"

// أرشفة الملفات (تقرير ارشفة الملفات): كل إضافة/تعديل/حذف لتعريف (صنف، عميل، مورد، حساب، مجموعة، مستودع، ...)
// يُسجَّل هنا مع المستخدم والوقت، ومع نسخة كاملة من السجل قبل التعديل أو الحذف (before_data) وبعده (after_data).
// نفس نمط أرشفة السندات (lib/voucher-audit.ts). التسجيل لا يُفشل أي عملية أبداً — أي خطأ فيه يُطبع فقط.

export type FileAuditAction = "create" | "update" | "delete"
export const FILE_AUDIT_ACTION_LABELS: Record<FileAuditAction, string> = { create: "إضافة", update: "تعديل", delete: "حذف" }

/** نوع الملف ⇐ اسمه في التقرير */
export const FILE_AUDIT_ENTITY_LABELS = {
  items: "الأصناف",
  customers: "العملاء",
  suppliers: "الموردين",
  subscribers: "المشتركين",
  accounts: "الحسابات",
  item_groups: "مجموعات الأصناف",
  warehouses: "المستودعات",
  units: "الوحدات",
  salesmen: "المندوبين",
  banks: "البنوك",
  bank_accounts: "حسابات البنوك",
  branches: "الفروع",
  cost_centers: "مراكز التكلفة",
  cars: "السيارات",
  drivers: "السائقين",
  credit_cards: "بطاقات الائتمان",
} as const
export type FileAuditEntity = keyof typeof FILE_AUDIT_ENTITY_LABELS

export const ensureFileAuditTables = () => runSchemaOnce("lib/file-audit.ts#ensureFileAuditTables", async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS file_audit_log_tbl (
      id BIGSERIAL PRIMARY KEY,
      entity VARCHAR(40) NOT NULL,
      record_id INTEGER,
      record_code VARCHAR(120),
      record_name VARCHAR(300),
      action VARCHAR(20) NOT NULL,
      user_id VARCHAR(80),
      user_name VARCHAR(200),
      before_data JSONB,
      after_data JSONB,
      changed_fields TEXT[],
      details JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `
  await sql`CREATE INDEX IF NOT EXISTS idx_file_audit_created ON file_audit_log_tbl (created_at DESC)`
  await sql`CREATE INDEX IF NOT EXISTS idx_file_audit_record ON file_audit_log_tbl (entity, record_id)`
})

/** نسخة السجل: صف الجدول الرئيسي + الجداول التابعة له (وحدات/باركودات/أسعار الصنف، حساب العميل، ...) */
export type FileSnapshot = { record: Record<string, any>; related?: Record<string, any[]> }

// استعلام يفشل (جدول/عمود غير موجود في هذه القاعدة) ⇐ يُتجاهل
const safe = async (query: () => Promise<any[]>) => { try { return await query() } catch { return [] } }

/**
 * جدول تابع: query تأخذ $1 = مصفوفة المفاتيح وتُرجع صفوفاً فيها عمود key للربط.
 * via = عمود في السجل الرئيسي يحمل المفتاح (مثل account_id للعميل)؛ بدونه المفتاح هو معرّف السجل.
 */
type RelatedSpec = { label: string; query: string; key: string; via?: string }
// أسماء الجداول ثابتة هنا (لا مدخلات مستخدم) — آمنة في sql.unsafe
const ENTITY_CONFIG: Record<string, { table: string; related?: RelatedSpec[] }> = {
  items: {
    table: "products",
    related: [
      { label: "الوحدات", key: "product_id", query: "SELECT pu.*, u.unit_name FROM product_units pu LEFT JOIN units u ON u.id = pu.unit_id WHERE pu.product_id = ANY($1::int[]) ORDER BY pu.id" },
      { label: "الباركودات", key: "product_id", query: "SELECT * FROM product_unit_barcodes WHERE product_id = ANY($1::int[]) ORDER BY id" },
      { label: "الأسعار", key: "product_id", query: "SELECT * FROM prices WHERE product_id = ANY($1::int[]) ORDER BY id" },
      { label: "أسعار الفئات", key: "product_id", query: "SELECT * FROM product_prices WHERE product_id = ANY($1::int[]) ORDER BY id" },
      { label: "المستودعات", key: "product_id", query: "SELECT * FROM product_warehouses WHERE product_id = ANY($1::int[]) ORDER BY 1, 2" },
      { label: "المتغيرات والخصائص", key: "product_id", query: "SELECT v.product_id, a.name AS attribute, av.name AS value, v.image_url FROM product_atrributes_values_tbl v LEFT JOIN attributes_tbl a ON a.id = v.attr_id LEFT JOIN attribute_values_tbl av ON av.id = v.value_id WHERE v.product_id = ANY($1::int[]) ORDER BY v.id" },
      { label: "مكونات التصنيع", key: "product_id", query: "SELECT m.*, c.product_code AS component_code, c.product_name AS component_name FROM product_manufacturing_components m LEFT JOIN products c ON c.id = m.component_id WHERE m.product_id = ANY($1::int[]) ORDER BY m.component_id" },
      { label: "الأصناف التابعة", key: "product_id", query: "SELECT r.*, c.product_code AS related_code, c.product_name AS related_name FROM product_related_items r LEFT JOIN products c ON c.id = r.related_id WHERE r.product_id = ANY($1::int[]) ORDER BY r.related_id" },
    ],
  },
  customers: { table: "customers", related: [{ label: "الحساب", key: "id", via: "account_id", query: "SELECT * FROM account_tbl WHERE id = ANY($1::int[])" }] },
  suppliers: { table: "suppliers", related: [{ label: "الحساب", key: "id", via: "account_id", query: "SELECT * FROM account_tbl WHERE id = ANY($1::int[])" }] },
  accounts: {
    table: "account_tbl",
    related: [
      { label: "الفروع", key: "account_id", query: "SELECT * FROM account_branches WHERE account_id = ANY($1::int[])" },
      { label: "مراكز التكلفة", key: "account_id", query: "SELECT * FROM account_costcenters_tbl WHERE account_id = ANY($1::int[])" },
      { label: "التصنيفات", key: "account_id", query: "SELECT * FROM account_classifications_tbl WHERE account_id = ANY($1::int[])" },
      { label: "إيقاف الحركات", key: "account_id", query: "SELECT * FROM account_stop_transactions_tbl WHERE account_id = ANY($1::int[])" },
    ],
  },
  item_groups: { table: "item_groups" },
  warehouses: { table: "warehouses" },
  units: { table: "units" },
  salesmen: { table: "salesmen" },
  banks: { table: "banks" },
  bank_accounts: { table: "bank_accounts" },
  branches: { table: "branches" },
  cost_centers: { table: "cost_centers" },
  cars: { table: "cars" },
  drivers: { table: "drivers" },
  credit_cards: { table: "credit_cards_types_tbl" },
}
export const fileAuditTable = (entity: string) => ENTITY_CONFIG[entity]?.table || null

/** صور/ملفات ثنائية كبيرة لا تُحفظ في النسخة (تُستبدل بعلامة) */
const BULKY_KEYS = /image|photo|logo|picture|signature|attachment|file_data|bytes/i
const trimBulky = (row: Record<string, any>) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
  [key, BULKY_KEYS.test(key) && typeof value === "string" && value.length > 300 ? `[${value.length} bytes]` : Buffer.isBuffer(value) ? `[${value.length} bytes]` : value]))

const CHUNK = 1000
/** نسخ عدة سجلات دفعة واحدة (استعلام واحد لكل جدول لكل 1000 سجل) — للاستيراد والأدوات الجماعية */
export async function snapshotFiles(entity: string, ids: number[]): Promise<Map<number, FileSnapshot>> {
  const result = new Map<number, FileSnapshot>()
  const config = ENTITY_CONFIG[entity]
  const unique = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))]
  if (!config || !unique.length) return result
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK)
    const records = await safe(() => sql.unsafe(`SELECT * FROM ${config.table} WHERE id = ANY($1::int[])`, [chunk]) as Promise<any[]>)
    for (const row of records) result.set(Number(row.id), { record: trimBulky(row) })
    for (const spec of config.related || []) {
      const keyOf = (snapshot: FileSnapshot, id: number) => spec.via ? Number(snapshot.record[spec.via]) || 0 : id
      const keys = [...new Set(chunk.map((id) => result.get(id) ? keyOf(result.get(id)!, id) : 0).filter((key) => key > 0))]
      if (!keys.length) continue
      const rows = await safe(() => sql.unsafe(spec.query, [keys]) as Promise<any[]>)
      const byKey = new Map<number, any[]>()
      for (const row of rows) { const key = Number(row[spec.key]); byKey.set(key, [...(byKey.get(key) || []), trimBulky(row)]) }
      for (const id of chunk) {
        const snapshot = result.get(id)
        const list = snapshot ? byKey.get(keyOf(snapshot, id)) : undefined
        if (snapshot && list?.length) snapshot.related = { ...(snapshot.related || {}), [spec.label]: list }
      }
    }
  }
  return result
}

/** نسخة كاملة من السجل كما هو الآن (null إن لم يوجد) */
export async function snapshotFile(entity: string, id: number): Promise<FileSnapshot | null> {
  return (await snapshotFiles(entity, [id])).get(id) || null
}

const CODE_KEYS = ["product_code", "customer_code", "supplier_code", "account_code", "group_code", "warehouse_code", "bank_code", "branch_code", "unit_code", "car_number", "driver_code", "code", "number"]
const NAME_KEYS = ["product_name", "customer_name", "supplier_name", "account_name", "group_name", "warehouse_name", "bank_name", "branch_name", "unit_name", "driver_name", "car_name", "full_name", "name"]
const firstOf = (row: Record<string, any> | undefined, keys: string[]) => {
  for (const key of keys) { const value = row?.[key]; if (value != null && String(value).trim() !== "") return String(value).trim() }
  return null
}

/** جدول العملاء يحمل العملاء والموردين والمشتركين — النوع من عمود type */
const entityOf = (entity: string, record: Record<string, any> | undefined) => {
  if (entity !== "customers" || !record) return entity
  const type = Number(record.type)
  return type === 2 ? "suppliers" : type === 4 ? "subscribers" : "customers"
}

// حقول تتغير مع كل حفظ — لا تُعدّ تعديلاً
const VOLATILE_KEYS = new Set(["id", "updated_at", "last_update_date", "update_date", "update_user", "created_at", "insert_date", "modified_at"])
const normal = (value: any): any => {
  if (Array.isArray(value)) return value.map(normal)
  if (value instanceof Date) return value.toISOString()
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([key]) => !VOLATILE_KEYS.has(key)).map(([key, inner]) => [key, normal(inner)]))
  return value
}
const changedFields = (before: FileSnapshot, after: FileSnapshot) => {
  const keys = new Set([...Object.keys(before.record), ...Object.keys(after.record)])
  const fields = [...keys].filter((key) => !VOLATILE_KEYS.has(key) && JSON.stringify(normal(before.record[key]) ?? null) !== JSON.stringify(normal(after.record[key]) ?? null))
  const groups = new Set([...Object.keys(before.related || {}), ...Object.keys(after.related || {})])
  for (const group of groups) if (JSON.stringify(normal(before.related?.[group] || [])) !== JSON.stringify(normal(after.related?.[group] || []))) fields.push(`@${group}`)
  return fields
}

async function auditUser(request: NextRequest | null) {
  if (!request) return { user_id: null as string | null, user_name: null as string | null }
  const session = await getSessionUser(request).catch(() => null)
  if (session) return { user_id: String(session.user_id), user_name: session.full_name || session.username || null }
  return { user_id: null, user_name: null }
}

type FileAuditEvent = { entity: string; action: FileAuditAction; recordId: number | null; before?: FileSnapshot | null; after?: FileSnapshot | null; details?: Record<string, unknown> | null }

export async function logFileEvent(request: NextRequest | null, event: FileAuditEvent) {
  await logFileEvents(request, [event])
}

/** عدة أحداث بأمر إدراج واحد لكل 300 حدث (الاستيراد والأدوات الجماعية) */
export async function logFileEvents(request: NextRequest | null, events: FileAuditEvent[]) {
  if (!events.length) return
  try {
    await ensureFileAuditTables()
    const user = await auditUser(request)
    const rows = events.map((event) => {
      const record = event.after?.record || event.before?.record
      const changed = event.before && event.after ? changedFields(event.before, event.after) : null
      return {
        entity: entityOf(event.entity, record), record_id: event.recordId, code: firstOf(record, CODE_KEYS)?.slice(0, 120) ?? null, name: firstOf(record, NAME_KEYS)?.slice(0, 300) ?? null,
        action: event.action, before: event.before ? JSON.stringify(event.before) : null, after: event.after ? JSON.stringify(event.after) : null,
        // text[] داخل unnest لا يقبل مصفوفات متداخلة ⇐ تُمرَّر JSON وتُحوَّل
        changed: changed ? JSON.stringify(changed) : null, details: event.details ? JSON.stringify(event.details) : null,
      }
    })
    for (let i = 0; i < rows.length; i += 300) {
      const part = rows.slice(i, i + 300)
      const col = <T,>(pick: (row: (typeof rows)[number]) => T) => part.map(pick)
      await sql`
        INSERT INTO file_audit_log_tbl (entity, record_id, record_code, record_name, action, user_id, user_name, before_data, after_data, changed_fields, details)
        SELECT e.entity, e.record_id, e.code, e.name, e.action, ${user.user_id}, ${user.user_name}, e.before_data, e.after_data,
               CASE WHEN e.changed IS NULL THEN NULL ELSE ARRAY(SELECT jsonb_array_elements_text(e.changed)) END, e.details
        FROM unnest(${col((row) => row.entity)}::text[], ${col((row) => row.record_id)}::int[], ${col((row) => row.code)}::text[], ${col((row) => row.name)}::text[],
                    ${col((row) => row.action)}::text[], ${col((row) => row.before)}::jsonb[], ${col((row) => row.after)}::jsonb[],
                    ${col((row) => row.changed)}::jsonb[], ${col((row) => row.details)}::jsonb[]) WITH ORDINALITY
             AS e(entity, record_id, code, name, action, before_data, after_data, changed, details, ord)
        ORDER BY e.ord
      `
    }
  } catch (error) {
    console.error("[file-audit] failed to log events", events[0]?.entity, events.length, error)
  }
}

async function readJson(request: NextRequest) {
  try { const text = await request.clone().text(); return text ? JSON.parse(text) : {} } catch { return {} }
}
async function routeId(args: unknown[]) {
  const context = args[0] as { params?: unknown } | undefined
  if (!context?.params) return null
  const params = (await context.params) as Record<string, string> | undefined
  const id = Number(params?.id)
  return Number.isInteger(id) && id > 0 ? id : null
}
const positive = (value: unknown) => { const id = Number(value); return Number.isInteger(id) && id > 0 ? id : null }
/** معرّف السجل المحفوظ من رد المسار (كل مسار يرده بشكل مختلف) */
function resultId(result: any): number | null {
  if (!result || typeof result !== "object") return null
  const direct = positive(result.id) ?? positive(result.productId) ?? positive(result.product_id) ?? positive(result.record_id)
  if (direct) return direct
  for (const value of Object.values(result)) if (value && typeof value === "object" && !Array.isArray(value) && positive((value as any).id)) return positive((value as any).id)
  return null
}

const isDeleted = (snapshot: FileSnapshot | null) => {
  const record = snapshot?.record
  return !!record && (Number(record.status) === 3 || record.deleted === true || record.isdeleted === true || record.is_deleted === true)
}

/**
 * يلفّ معالج حفظ/حذف ملف ليؤرشف العملية: نسخة قبل (للتعديل/الحذف) ونسخة بعد.
 * المعرّف من: idFrom ⇐ معامل المسار [id] ⇐ ?id= ⇐ body.id. الحذف المنطقي (status = 3) يُسجَّل «حذف».
 * فشل المعالج (رد غير ناجح) = لا تسجيل.
 */
export function withFileAudit<A extends unknown[], R extends Response | undefined>(
  handler: (request: NextRequest, ...args: A) => Promise<R>,
  entity: FileAuditEntity | "customers",
  options: { idFrom?: (body: any, url: URL) => number | null } = {},
): (request: NextRequest, ...args: A) => Promise<R> {
  return async (request: NextRequest, ...args: A) => {
    let before: FileSnapshot | null = null
    let targetId: number | null = null
    const method = request.method.toUpperCase()
    try {
      const body = method === "GET" ? {} : await readJson(request)
      const url = new URL(request.url)
      targetId = options.idFrom?.(body, url) ?? (await routeId(args)) ?? positive(url.searchParams.get("id")) ?? positive(body?.id) ?? positive(body?.data?.id)
      if (targetId) before = await snapshotFile(entity, targetId)
    } catch (error) {
      console.error("[file-audit] before snapshot failed", error)
    }

    const response = await handler(request, ...args)
    if (!response || !response.ok) return response

    try {
      if (method === "DELETE") {
        if (before) {
          const after = targetId ? await snapshotFile(entity, targetId) : null
          // حذف فعلي ⇐ لا نسخة بعد؛ حذف منطقي ⇐ النسخة بعد تُحفظ أيضاً
          await logFileEvent(request, { entity, action: "delete", recordId: targetId, before, after: after && !isDeleted(before) && isDeleted(after) ? after : null })
        }
        return response
      }
      const result: any = await response!.clone().json().catch(() => null)
      if (result && result.success === false) return response
      const savedId = before ? targetId : resultId(result) ?? targetId
      const after = savedId ? await snapshotFile(entity, savedId) : null
      if (!before) {
        if (after) await logFileEvent(request, { entity, action: "create", recordId: savedId, after })
        return response
      }
      if (!after) { await logFileEvent(request, { entity, action: "delete", recordId: savedId, before }); return response }
      if (isDeleted(after) && !isDeleted(before)) { await logFileEvent(request, { entity, action: "delete", recordId: savedId, before, after }); return response }
      if (changedFields(before, after).length) await logFileEvent(request, { entity, action: "update", recordId: savedId, before, after })
    } catch (error) {
      console.error("[file-audit] logging failed", error)
    }
    return response
  }
}

/**
 * للاستيراد والأدوات الجماعية: ids(body) = السجلات الموجودة التي قد تتغير (تُنسخ قبل)، وnewRecords = السجلات التي
 * أُضيفت أثناء العملية (id أكبر من أكبر id قبلها) تُسجَّل «إضافة». السجل الذي لم يتغير لا يُسجَّل.
 * source = مصدر العملية في التقرير (استيراد اكسل، أداة تعديل الأصناف، ...). when(body) = false ⇐ بلا أرشفة (معاينة/تحقق).
 */
export function withFileBatchAudit<A extends unknown[], R extends Response | undefined>(
  handler: (request: NextRequest, ...args: A) => Promise<R>,
  entity: FileAuditEntity | "customers",
  options: { source: string; ids?: (body: any) => Promise<number[]>; newRecords?: boolean; when?: (body: any) => boolean },
): (request: NextRequest, ...args: A) => Promise<R> {
  return async (request: NextRequest, ...args: A) => {
    let ids: number[] = []
    let before = new Map<number, FileSnapshot>()
    let maxId: number | null = null
    let active = false
    const table = fileAuditTable(entity)
    try {
      const body = await readJson(request)
      active = !!table && (options.when ? options.when(body) : true)
      if (active) {
        ids = options.ids ? (await options.ids(body)).filter((id) => Number.isInteger(id) && id > 0) : []
        before = await snapshotFiles(entity, ids)
        if (options.newRecords) maxId = Number((await sql.unsafe(`SELECT COALESCE(MAX(id), 0) AS id FROM ${table}`) as any[])[0]?.id || 0)
      }
    } catch (error) {
      console.error("[file-audit] batch before snapshot failed", error)
      active = false
    }

    const response = await handler(request, ...args)
    if (!active || !response || !response.ok) return response

    try {
      const created = maxId != null ? ((await sql.unsafe(`SELECT id FROM ${table} WHERE id > $1 ORDER BY id`, [maxId])) as any[]).map((row) => Number(row.id)) : []
      const after = await snapshotFiles(entity, [...ids, ...created])
      const details = { source: options.source }
      const events: FileAuditEvent[] = []
      for (const id of new Set([...ids, ...created])) {
        const old = before.get(id) || null, now = after.get(id) || null
        if (!old && now) events.push({ entity, action: "create", recordId: id, after: now, details })
        else if (old && !now) events.push({ entity, action: "delete", recordId: id, before: old, details })
        else if (old && now) {
          if (isDeleted(now) && !isDeleted(old)) events.push({ entity, action: "delete", recordId: id, before: old, after: now, details })
          else if (changedFields(old, now).length) events.push({ entity, action: "update", recordId: id, before: old, after: now, details })
        }
      }
      await logFileEvents(request, events)
    } catch (error) {
      console.error("[file-audit] batch logging failed", error)
    }
    return response
  }
}

/** معرّفات الأصناف من أرقامها (product_code) */
export async function productIdsByCodes(codes: unknown[]): Promise<number[]> {
  const list = [...new Set(codes.map((code) => String(code ?? "").trim()).filter(Boolean))]
  if (!list.length) return []
  return ((await sql`SELECT id FROM products WHERE product_code = ANY(${list}::text[])`) as any[]).map((row) => Number(row.id))
}
