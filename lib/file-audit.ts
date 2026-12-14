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

// استعلام تابع يفشل (جدول/عمود غير موجود في هذه القاعدة) ⇐ يُتجاهل
const safe = async (query: () => Promise<any[]>) => { try { return await query() } catch { return [] } }

type EntityConfig = {
  /** الصف الرئيسي */
  record: (id: number) => Promise<any[]>
  /** الجداول التابعة: الاسم المعروض ⇐ صفوفه */
  related?: (id: number, record: Record<string, any>) => Promise<Record<string, any[]>>
}

const ENTITY_CONFIG: Record<string, EntityConfig> = {
  items: {
    record: (id) => sql`SELECT * FROM products WHERE id = ${id}`,
    related: async (id) => ({
      "الوحدات": await safe(() => sql`SELECT pu.*, u.unit_name FROM product_units pu LEFT JOIN units u ON u.id = pu.unit_id WHERE pu.product_id = ${id} ORDER BY pu.id`),
      "الباركودات": await safe(() => sql`SELECT * FROM product_unit_barcodes WHERE product_id = ${id} ORDER BY id`),
      "الأسعار": await safe(() => sql`SELECT * FROM prices WHERE product_id = ${id} ORDER BY id`),
      "أسعار الفئات": await safe(() => sql`SELECT * FROM product_prices WHERE product_id = ${id} ORDER BY id`),
      "المستودعات": await safe(() => sql`SELECT * FROM product_warehouses WHERE product_id = ${id}`),
    }),
  },
  customers: {
    record: (id) => sql`SELECT * FROM customers WHERE id = ${id}`,
    related: async (_id, record): Promise<Record<string, any[]>> => Number(record.account_id) > 0
      ? { "الحساب": await safe(() => sql`SELECT * FROM account_tbl WHERE id = ${Number(record.account_id)}`) } : {},
  },
  suppliers: {
    record: (id) => sql`SELECT * FROM suppliers WHERE id = ${id}`,
    related: async (_id, record): Promise<Record<string, any[]>> => Number(record.account_id) > 0
      ? { "الحساب": await safe(() => sql`SELECT * FROM account_tbl WHERE id = ${Number(record.account_id)}`) } : {},
  },
  accounts: {
    record: (id) => sql`SELECT * FROM account_tbl WHERE id = ${id}`,
    related: async (id) => ({
      "الفروع": await safe(() => sql`SELECT * FROM account_branches WHERE account_id = ${id}`),
      "مراكز التكلفة": await safe(() => sql`SELECT * FROM account_costcenters_tbl WHERE account_id = ${id}`),
      "التصنيفات": await safe(() => sql`SELECT * FROM account_classifications_tbl WHERE account_id = ${id}`),
      "إيقاف الحركات": await safe(() => sql`SELECT * FROM account_stop_transactions_tbl WHERE account_id = ${id}`),
    }),
  },
  item_groups: { record: (id) => sql`SELECT * FROM item_groups WHERE id = ${id}` },
  warehouses: { record: (id) => sql`SELECT * FROM warehouses WHERE id = ${id}` },
  units: { record: (id) => sql`SELECT * FROM units WHERE id = ${id}` },
  salesmen: { record: (id) => sql`SELECT * FROM salesmen WHERE id = ${id}` },
  banks: { record: (id) => sql`SELECT * FROM banks WHERE id = ${id}` },
  bank_accounts: { record: (id) => sql`SELECT * FROM bank_accounts WHERE id = ${id}` },
  branches: { record: (id) => sql`SELECT * FROM branches WHERE id = ${id}` },
  cost_centers: { record: (id) => sql`SELECT * FROM cost_centers WHERE id = ${id}` },
  cars: { record: (id) => sql`SELECT * FROM cars WHERE id = ${id}` },
  drivers: { record: (id) => sql`SELECT * FROM drivers WHERE id = ${id}` },
  credit_cards: { record: (id) => sql`SELECT * FROM credit_cards_types_tbl WHERE id = ${id}` },
}

/** صور/ملفات ثنائية كبيرة لا تُحفظ في النسخة (تُستبدل بعلامة) */
const BULKY_KEYS = /image|photo|logo|picture|signature|attachment|file_data|bytes/i
const trimBulky = (row: Record<string, any>) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
  [key, BULKY_KEYS.test(key) && typeof value === "string" && value.length > 300 ? `[${value.length} bytes]` : Buffer.isBuffer(value) ? `[${value.length} bytes]` : value]))

/** نسخة كاملة من السجل كما هو الآن (null إن لم يوجد) */
export async function snapshotFile(entity: string, id: number): Promise<FileSnapshot | null> {
  const config = ENTITY_CONFIG[entity]
  if (!config || !Number.isInteger(id) || id <= 0) return null
  const row = (await safe(() => config.record(id)))[0]
  if (!row) return null
  const related = config.related ? await config.related(id, row) : undefined
  const nonEmpty = related ? Object.fromEntries(Object.entries(related).filter(([, rows]) => rows.length).map(([key, rows]) => [key, rows.map(trimBulky)])) : undefined
  return { record: trimBulky(row), ...(nonEmpty && Object.keys(nonEmpty).length ? { related: nonEmpty } : {}) }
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
  try {
    await ensureFileAuditTables()
    const user = await auditUser(request)
    const record = event.after?.record || event.before?.record
    const changed = event.before && event.after ? changedFields(event.before, event.after) : null
    await sql`
      INSERT INTO file_audit_log_tbl (entity, record_id, record_code, record_name, action, user_id, user_name, before_data, after_data, changed_fields, details)
      VALUES (${entityOf(event.entity, record)}, ${event.recordId}, ${firstOf(record, CODE_KEYS)?.slice(0, 120) ?? null}, ${firstOf(record, NAME_KEYS)?.slice(0, 300) ?? null},
              ${event.action}, ${user.user_id}, ${user.user_name},
              ${event.before ? JSON.stringify(event.before) : null}::jsonb, ${event.after ? JSON.stringify(event.after) : null}::jsonb,
              ${changed}::text[], ${event.details ? JSON.stringify(event.details) : null}::jsonb)
    `
  } catch (error) {
    console.error("[file-audit] failed to log event", event.entity, event.action, error)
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
