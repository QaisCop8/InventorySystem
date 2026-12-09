import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { ensureCostCenterTables, costCenterNameTaken } from "@/lib/cost-centers-schema"
import { findUsages, usageMessage } from "@/lib/delete-guard"
import { ALU_LOCKED_STATUSES, ALU_PROJECT_MAX_FILE_BYTES, ALU_PROJECT_STATUSES, aluProjectStatus } from "@/lib/aluminium-shared"
import { AluError, calcOpening, ensureAluSystemTables, getAluSystem, loadProductInfo } from "@/lib/aluminium-systems"

// مشاريع الألمنيوم (المرحلة C — ~/.claude/plans/aluminium-profiles.md):
// مشروع (عميل/موقع/حالة) + مركز تكلفة يُنشأ تلقائياً تحت «مشاريع الألمنيوم» + فتحات (نظام × مقاس × كمية)
// + سجل تعديلات لكل تغيير (من/متى/ماذا/لماذا) + مرفقات (مخططات/صور قياس) + تقدير المواد والتكلفة من معادلات الأنظمة.

export function ensureAluProjectTables() {
  return runSchemaOnce("lib/aluminium-projects.ts#ensureAluProjectTables", async () => {
    await ensureAluSystemTables()
    await ensureCostCenterTables()
    await sql`
      CREATE TABLE IF NOT EXISTS alu_projects_tbl (
        id SERIAL PRIMARY KEY,
        code VARCHAR(30) NOT NULL,
        name VARCHAR(150) NOT NULL,
        customer_account_id INTEGER,
        site_address VARCHAR(300),
        contact_name VARCHAR(120),
        contact_phone VARCHAR(40),
        responsible VARCHAR(120),
        status VARCHAR(20) NOT NULL DEFAULT 'lead',
        start_date DATE,
        due_date DATE,
        cost_center_id INTEGER,
        notes TEXT,
        created_by TEXT, updated_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_projects_code_uq ON alu_projects_tbl (LOWER(code))`
    await sql`CREATE INDEX IF NOT EXISTS alu_projects_customer_idx ON alu_projects_tbl (customer_account_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_openings_tbl (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        ref_code VARCHAR(30) NOT NULL,
        location VARCHAR(120),
        system_id INTEGER NOT NULL REFERENCES alu_systems_tbl(id) ON DELETE RESTRICT,
        width_mm NUMERIC(10,1) NOT NULL,
        height_mm NUMERIC(10,1) NOT NULL,
        sashes INTEGER NOT NULL DEFAULT 1,
        quantity INTEGER NOT NULL DEFAULT 1,
        color VARCHAR(60),
        glass_product_id INTEGER REFERENCES products(id),
        notes TEXT,
        revision INTEGER NOT NULL DEFAULT 1,
        created_by TEXT, updated_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_openings_project_idx ON alu_openings_tbl (project_id, sort_order)`
    await sql`CREATE INDEX IF NOT EXISTS alu_openings_system_idx ON alu_openings_tbl (system_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_project_revisions_tbl (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE CASCADE,
        opening_id INTEGER,
        entity VARCHAR(20) NOT NULL,
        action VARCHAR(20) NOT NULL,
        ref VARCHAR(60),
        changes JSONB NOT NULL DEFAULT '{}'::jsonb,
        reason VARCHAR(500),
        user_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_project_revisions_project_idx ON alu_project_revisions_tbl (project_id, created_at DESC)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_project_files_tbl (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE CASCADE,
        file_name VARCHAR(255) NOT NULL,
        mime_type VARCHAR(100) NOT NULL,
        file_size INTEGER NOT NULL DEFAULT 0,
        file_data BYTEA NOT NULL,
        note VARCHAR(300),
        uploaded_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_project_files_project_idx ON alu_project_files_tbl (project_id)`
  })
}

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null
const positive = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : null }
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) ? String(value) : null)
const statusLabel = (value: string) => ALU_PROJECT_STATUSES.find((status) => status.value === value)?.label || value

async function logRevision(entry: { project_id: number; opening_id?: number | null; entity: "project" | "opening" | "file"; action: "create" | "update" | "delete" | "status"; ref?: string | null; changes?: Record<string, unknown>; reason?: string | null; user_id: string }) {
  await sql`
    INSERT INTO alu_project_revisions_tbl (project_id, opening_id, entity, action, ref, changes, reason, user_id)
    VALUES (${entry.project_id}, ${entry.opening_id ?? null}, ${entry.entity}, ${entry.action}, ${entry.ref ?? null}, ${JSON.stringify(entry.changes || {})}::jsonb, ${entry.reason ?? null}, ${entry.user_id})`
}
/** الفروق بين قيمتين لكل حقل: { field: [قديم, جديد] } — يتجاهل الفروق الشكلية (1500 مقابل "1500.0") */
function diff(before: Record<string, any>, after: Record<string, any>, fields: string[]) {
  const norm = (value: unknown) => {
    if (value === null || value === undefined || value === "") return null
    if (value instanceof Date) return value.toISOString().slice(0, 10)
    const n = Number(value)
    return typeof value !== "boolean" && String(value).trim() !== "" && Number.isFinite(n) ? n : String(value)
  }
  const changes: Record<string, [unknown, unknown]> = {}
  for (const field of fields) {
    const a = norm(before[field]), b = norm(after[field])
    if (a !== b) changes[field] = [a, b]
  }
  return changes
}

// ── مركز التكلفة ──
const COST_GROUP = "مشاريع الألمنيوم"

/** نوع ومركز أب «مشاريع الألمنيوم» (يُنشآن عند أول مشروع) */
async function costCenterParent() {
  let [type] = await sql`SELECT id FROM cost_center_types WHERE LOWER(name) = LOWER(${COST_GROUP}) AND COALESCE(status, 1) <> 3 ORDER BY id LIMIT 1` as any[]
  if (!type) [type] = await sql`INSERT INTO cost_center_types (name, status) VALUES (${COST_GROUP}, 1) RETURNING id` as any[]
  let [parent] = await sql`SELECT id, level FROM cost_centers WHERE LOWER(name) = LOWER(${COST_GROUP}) AND COALESCE(status, 1) <> 3 ORDER BY id LIMIT 1` as any[]
  if (!parent) [parent] = await sql`INSERT INTO cost_centers (name, cost_type_id, parent_id, level, status) VALUES (${COST_GROUP}, ${type.id}, NULL, 1, 1) RETURNING id, level` as any[]
  return { typeId: Number(type.id), parentId: Number(parent.id), level: Number(parent.level) + 1 }
}
/** اسم مركز تكلفة فريد (≤100 حرف) للمشروع */
async function costCenterName(code: string, name: string, exceptId = 0) {
  const base = `${code} - ${name}`.slice(0, 100)
  if (!(await costCenterNameTaken("cost_centers", base, exceptId))) return base
  const alt = `${COST_GROUP} ${code}`.slice(0, 100)
  if (!(await costCenterNameTaken("cost_centers", alt, exceptId))) return alt
  throw new AluError(`تعذر إنشاء مركز تكلفة للمشروع: الاسم «${base}» مستخدم`)
}

// ── المشاريع ──
export async function nextAluProjectCode() {
  await ensureAluProjectTables()
  const [row] = await sql`SELECT COALESCE(MAX(code::bigint), 0) + 1 AS next FROM alu_projects_tbl WHERE code ~ '^[0-9]{1,15}$'` as any[]
  return String(row.next).padStart(4, "0")
}

export async function listAluProjects() {
  await ensureAluProjectTables()
  return sql`
    SELECT p.id, p.code, p.name, p.customer_account_id, a.code AS customer_code, a.name AS customer_name, p.site_address, p.responsible,
      p.status, p.start_date, p.due_date, p.cost_center_id, cc.name AS cost_center_name, p.updated_at,
      COALESCE(o.openings, 0)::int AS openings_count, COALESCE(o.units, 0)::int AS units_count, COALESCE(o.area, 0)::float AS area_m2
    FROM alu_projects_tbl p
    LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN cost_centers cc ON cc.id = p.cost_center_id
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS openings, SUM(quantity) AS units, SUM(width_mm * height_mm * quantity) / 1e6 AS area
      FROM alu_openings_tbl WHERE project_id = p.id
    ) o ON TRUE
    ORDER BY p.id DESC` as Promise<any[]>
}

export async function getAluProject(id: number) {
  await ensureAluProjectTables()
  const [project] = await sql`
    SELECT p.*, a.code AS customer_code, a.name AS customer_name, cc.name AS cost_center_name
    FROM alu_projects_tbl p
    LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN cost_centers cc ON cc.id = p.cost_center_id
    WHERE p.id = ${id}` as any[]
  if (!project) return null
  const [openings, files, revisions] = await Promise.all([
    sql`
      SELECT o.*, s.code AS system_code, s.name AS system_name, s.kind AS system_kind, g.product_code AS glass_code, g.product_name AS glass_name
      FROM alu_openings_tbl o
      LEFT JOIN alu_systems_tbl s ON s.id = o.system_id
      LEFT JOIN products g ON g.id = o.glass_product_id
      WHERE o.project_id = ${id} ORDER BY o.sort_order, o.id`,
    sql`SELECT f.id, f.file_name, f.mime_type, f.file_size, f.note, f.created_at, u.full_name AS uploaded_by_name
      FROM alu_project_files_tbl f LEFT JOIN user_settings u ON u.user_id::text = f.uploaded_by
      WHERE f.project_id = ${id} ORDER BY f.id DESC`,
    sql`SELECT r.*, u.full_name AS user_name FROM alu_project_revisions_tbl r LEFT JOIN user_settings u ON u.user_id::text = r.user_id
      WHERE r.project_id = ${id} ORDER BY r.id DESC LIMIT 300`,
  ])
  return { ...project, openings, files, revisions }
}

const PROJECT_FIELDS = ["code", "name", "customer_account_id", "site_address", "contact_name", "contact_phone", "responsible", "status", "start_date", "due_date", "notes"]

/** حفظ رأس المشروع (يُستدعى داخل معاملة) — مشروع جديد ⇐ مركز تكلفة جديد تحت «مشاريع الألمنيوم» */
export async function saveAluProject(input: Record<string, any>, userId: string) {
  const id = Number(input.id) || 0
  const data = {
    code: text(input.code, 30), name: text(input.name, 150), customer_account_id: positive(input.customer_account_id),
    site_address: text(input.site_address, 300), contact_name: text(input.contact_name, 120), contact_phone: text(input.contact_phone, 40),
    responsible: text(input.responsible, 120), status: aluProjectStatus(input.status), start_date: isoDate(input.start_date), due_date: isoDate(input.due_date),
    notes: text(input.notes, 4000),
  }
  if (!data.code) throw new AluError("رقم المشروع مطلوب")
  if (!data.name) throw new AluError("اسم المشروع مطلوب")
  if (!data.customer_account_id) throw new AluError("اختر العميل")
  if (data.start_date && data.due_date && data.due_date < data.start_date) throw new AluError("تاريخ التسليم قبل تاريخ البدء")
  const [customer] = await sql`SELECT id FROM account_tbl WHERE id = ${data.customer_account_id}` as any[]
  if (!customer) throw new AluError("العميل غير موجود")
  const [duplicate] = await sql`SELECT id FROM alu_projects_tbl WHERE LOWER(code) = LOWER(${data.code}) AND id <> ${id}` as any[]
  if (duplicate) throw new AluError(`رقم المشروع «${data.code}» مستخدم لمشروع آخر`)

  if (!id) {
    const parent = await costCenterParent()
    const ccName = await costCenterName(data.code, data.name)
    const [center] = await sql`INSERT INTO cost_centers (name, cost_type_id, parent_id, level, status) VALUES (${ccName}, ${parent.typeId}, ${parent.parentId}, ${parent.level}, 1) RETURNING id` as any[]
    const [row] = await sql`
      INSERT INTO alu_projects_tbl (code, name, customer_account_id, site_address, contact_name, contact_phone, responsible, status, start_date, due_date, notes, cost_center_id, created_by, updated_by)
      VALUES (${data.code}, ${data.name}, ${data.customer_account_id}, ${data.site_address}, ${data.contact_name}, ${data.contact_phone}, ${data.responsible},
        ${data.status}, ${data.start_date}, ${data.due_date}, ${data.notes}, ${center.id}, ${userId}, ${userId})
      RETURNING id` as any[]
    await logRevision({ project_id: row.id, entity: "project", action: "create", ref: data.code, changes: { status: [null, data.status], cost_center: [null, ccName] }, user_id: userId })
    return Number(row.id)
  }

  const [before] = await sql`SELECT * FROM alu_projects_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!before) throw new AluError("المشروع غير موجود", 404)
  const changes = diff(before, data, PROJECT_FIELDS)
  if (!Object.keys(changes).length) return id
  await sql`
    UPDATE alu_projects_tbl SET code = ${data.code}, name = ${data.name}, customer_account_id = ${data.customer_account_id}, site_address = ${data.site_address},
      contact_name = ${data.contact_name}, contact_phone = ${data.contact_phone}, responsible = ${data.responsible}, status = ${data.status},
      start_date = ${data.start_date}, due_date = ${data.due_date}, notes = ${data.notes}, updated_by = ${userId}, updated_at = NOW()
    WHERE id = ${id}`
  // تغيّر الرقم/الاسم ⇐ يُعاد تسمية مركز التكلفة ليبقى مطابقاً (مركز محذوف أو مفقود ⇐ يُنشأ من جديد)
  const [center] = before.cost_center_id ? await sql`SELECT id FROM cost_centers WHERE id = ${before.cost_center_id} AND COALESCE(status, 1) <> 3` as any[] : []
  if (!center) {
    const parent = await costCenterParent()
    const [created] = await sql`INSERT INTO cost_centers (name, cost_type_id, parent_id, level, status) VALUES (${await costCenterName(data.code, data.name)}, ${parent.typeId}, ${parent.parentId}, ${parent.level}, 1) RETURNING id` as any[]
    await sql`UPDATE alu_projects_tbl SET cost_center_id = ${created.id} WHERE id = ${id}`
  } else if (changes.code || changes.name) {
    await sql`UPDATE cost_centers SET name = ${await costCenterName(data.code, data.name, Number(center.id))}, updated_at = NOW() WHERE id = ${center.id}`
  }
  const statusChange = changes.status
  if (statusChange) {
    delete changes.status
    await logRevision({ project_id: id, entity: "project", action: "status", ref: data.code, changes: { status: [statusLabel(String(statusChange[0])), statusLabel(String(statusChange[1]))] }, reason: text(input.reason, 500), user_id: userId })
  }
  if (Object.keys(changes).length) await logRevision({ project_id: id, entity: "project", action: "update", ref: data.code, changes, reason: text(input.reason, 500), user_id: userId })
  return id
}

/** حذف مشروع: يُرفض إن استُخدم مركز تكلفته في أي حركة (قيود/سندات) — يُلغى بدلاً من ذلك */
export async function deleteAluProject(id: number) {
  await ensureAluProjectTables()
  const [project] = await sql`SELECT id, code, name, cost_center_id FROM alu_projects_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  if (project.cost_center_id) {
    const usages = await findUsages(Number(project.cost_center_id), {
      idColumns: /^(cost_center_id|cost_center|costcenter_id|cc_id)$/,
      excludeTables: ["cost_centers", "alu_projects_tbl", "account_costcenters_tbl"],
    })
    if (usages.length) throw new AluError(usageMessage("المشروع", `${project.code} - ${project.name}`, usages).replace("يمكنك إيقافه", "يمكنك تغيير حالته إلى «ملغى»"))
    await sql`UPDATE cost_centers SET status = 3, updated_at = NOW() WHERE id = ${project.cost_center_id}`
  }
  await sql`DELETE FROM alu_projects_tbl WHERE id = ${id}`
}

// ── الفتحات ──
const OPENING_FIELDS = ["ref_code", "location", "system_id", "width_mm", "height_mm", "sashes", "quantity", "color", "glass_product_id", "notes"]

async function lockedProject(projectId: number) {
  const [project] = await sql`SELECT id, code, status FROM alu_projects_tbl WHERE id = ${projectId} FOR UPDATE` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  if (project.status === "cancelled") throw new AluError("المشروع ملغى — لا يمكن تعديل فتحاته")
  return { project, locked: (ALU_LOCKED_STATUSES as readonly string[]).includes(project.status) }
}

/** إضافة/تعديل فتحة — بعد اعتماد المشروع يُشترط سبب التعديل؛ كل تغيير يرفع رقم المراجعة ويُسجَّل */
export async function saveAluOpening(input: Record<string, any>, userId: string) {
  const projectId = Number(input.project_id) || 0
  const id = Number(input.id) || 0
  const { project, locked } = await lockedProject(projectId)
  const reason = text(input.reason, 500)
  if (locked && !reason) throw new AluError(`المشروع بحالة «${statusLabel(project.status)}» — اكتب سبب التعديل`)
  const data = {
    ref_code: text(input.ref_code, 30), location: text(input.location, 120), system_id: positive(input.system_id),
    width_mm: positive(input.width_mm), height_mm: positive(input.height_mm),
    sashes: Math.trunc(Number(input.sashes) || 0), quantity: Math.trunc(Number(input.quantity) || 0),
    color: text(input.color, 60), glass_product_id: positive(input.glass_product_id), notes: text(input.notes, 2000),
  }
  if (!data.ref_code) throw new AluError("رمز الفتحة مطلوب (مثل W1)")
  if (!data.system_id) throw new AluError("اختر نظام الفتحة")
  if (!data.width_mm || !data.height_mm) throw new AluError("أدخل عرض وارتفاع الفتحة بالمليمتر")
  if (data.width_mm > 50000 || data.height_mm > 50000) throw new AluError("مقاس الفتحة غير منطقي (بالمليمتر)")
  if (data.quantity < 1 || data.quantity > 10000) throw new AluError("الكمية بين 1 و10000")
  const [system] = await sql`SELECT id, default_sashes, is_active FROM alu_systems_tbl WHERE id = ${data.system_id}` as any[]
  if (!system) throw new AluError("النظام غير موجود")
  if (data.sashes < 1) data.sashes = Number(system.default_sashes) || 1
  if (data.sashes > 20) throw new AluError("عدد الدرف بين 1 و20")
  if (data.glass_product_id) {
    const [glass] = await sql`SELECT id FROM products WHERE id = ${data.glass_product_id} AND COALESCE(deleted, false) = false` as any[]
    if (!glass) throw new AluError("صنف الزجاج غير موجود")
  }
  const [duplicate] = await sql`SELECT id FROM alu_openings_tbl WHERE project_id = ${projectId} AND LOWER(ref_code) = LOWER(${data.ref_code}) AND id <> ${id}` as any[]
  if (duplicate) throw new AluError(`رمز الفتحة «${data.ref_code}» مستخدم في هذا المشروع`)

  if (!id) {
    if (system.is_active === false) throw new AluError("النظام موقوف — اختر نظاماً نشطاً")
    const [order] = await sql`SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM alu_openings_tbl WHERE project_id = ${projectId}` as any[]
    const [row] = await sql`
      INSERT INTO alu_openings_tbl (project_id, sort_order, ref_code, location, system_id, width_mm, height_mm, sashes, quantity, color, glass_product_id, notes, created_by, updated_by)
      VALUES (${projectId}, ${order.next}, ${data.ref_code}, ${data.location}, ${data.system_id}, ${data.width_mm}, ${data.height_mm}, ${data.sashes}, ${data.quantity},
        ${data.color}, ${data.glass_product_id}, ${data.notes}, ${userId}, ${userId})
      RETURNING id` as any[]
    await logRevision({ project_id: projectId, opening_id: row.id, entity: "opening", action: "create", ref: data.ref_code,
      changes: { size: [null, `${data.width_mm}×${data.height_mm}`], quantity: [null, data.quantity] }, reason, user_id: userId })
    await sql`UPDATE alu_projects_tbl SET updated_at = NOW() WHERE id = ${projectId}`
    return Number(row.id)
  }
  const [before] = await sql`SELECT * FROM alu_openings_tbl WHERE id = ${id} AND project_id = ${projectId} FOR UPDATE` as any[]
  if (!before) throw new AluError("الفتحة غير موجودة", 404)
  const changes = diff(before, data, OPENING_FIELDS)
  if (!Object.keys(changes).length) return id
  await sql`
    UPDATE alu_openings_tbl SET ref_code = ${data.ref_code}, location = ${data.location}, system_id = ${data.system_id}, width_mm = ${data.width_mm}, height_mm = ${data.height_mm},
      sashes = ${data.sashes}, quantity = ${data.quantity}, color = ${data.color}, glass_product_id = ${data.glass_product_id}, notes = ${data.notes},
      revision = revision + 1, updated_by = ${userId}, updated_at = NOW()
    WHERE id = ${id}`
  await logRevision({ project_id: projectId, opening_id: id, entity: "opening", action: "update", ref: data.ref_code, changes, reason, user_id: userId })
  await sql`UPDATE alu_projects_tbl SET updated_at = NOW() WHERE id = ${projectId}`
  return id
}

export async function deleteAluOpening(projectId: number, id: number, reason: string | null, userId: string) {
  const { project, locked } = await lockedProject(projectId)
  if (locked && !text(reason, 500)) throw new AluError(`المشروع بحالة «${statusLabel(project.status)}» — اكتب سبب الحذف`)
  const [row] = await sql`DELETE FROM alu_openings_tbl WHERE id = ${id} AND project_id = ${projectId} RETURNING *` as any[]
  if (!row) throw new AluError("الفتحة غير موجودة", 404)
  await logRevision({ project_id: projectId, opening_id: id, entity: "opening", action: "delete", ref: row.ref_code,
    changes: { size: [`${Number(row.width_mm)}×${Number(row.height_mm)}`, null], quantity: [row.quantity, null] }, reason: text(reason, 500), user_id: userId })
  await sql`UPDATE alu_projects_tbl SET updated_at = NOW() WHERE id = ${projectId}`
}

// ── المرفقات ──
export const isAllowedProjectFile = (mime: string) => /^image\//i.test(mime) || ["application/pdf", "application/acad", "image/vnd.dwg", "application/dxf", "image/vnd.dxf", "application/octet-stream"].includes(mime.toLowerCase())

export async function addAluProjectFile(projectId: number, file: { name: string; type: string; bytes: Buffer }, note: string | null, userId: string) {
  const [project] = await sql`SELECT id, code FROM alu_projects_tbl WHERE id = ${projectId}` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  if (!file.bytes.length) throw new AluError("الملف فارغ")
  if (file.bytes.length > ALU_PROJECT_MAX_FILE_BYTES) throw new AluError("حجم الملف أكبر من 10 ميغابايت")
  const name = file.name.slice(0, 255) || "file"
  const ext = name.split(".").pop()?.toLowerCase() || ""
  const mime = (file.type || "application/octet-stream").slice(0, 100)
  if (!isAllowedProjectFile(mime) || (mime === "application/octet-stream" && !["dwg", "dxf"].includes(ext))) throw new AluError("نوع الملف غير مسموح — صور أو PDF أو مخططات DWG/DXF")
  const [row] = await sql`
    INSERT INTO alu_project_files_tbl (project_id, file_name, mime_type, file_size, file_data, note, uploaded_by)
    VALUES (${projectId}, ${name}, ${mime}, ${file.bytes.length}, ${file.bytes}, ${text(note, 300)}, ${userId}) RETURNING id` as any[]
  await logRevision({ project_id: projectId, entity: "file", action: "create", ref: name, user_id: userId })
  return Number(row.id)
}
export async function getAluProjectFile(projectId: number, id: number) {
  const [row] = await sql`SELECT file_name, mime_type, file_data FROM alu_project_files_tbl WHERE id = ${id} AND project_id = ${projectId}` as any[]
  return row || null
}
export async function deleteAluProjectFile(projectId: number, id: number, userId: string) {
  const [row] = await sql`DELETE FROM alu_project_files_tbl WHERE id = ${id} AND project_id = ${projectId} RETURNING file_name` as any[]
  if (!row) throw new AluError("الملف غير موجود", 404)
  await logRevision({ project_id: projectId, entity: "file", action: "delete", ref: row.file_name, user_id: userId })
}

// ── التقدير ──
/**
 * تقدير المشروع: كل فتحة تُحسب بمعادلات نظامها (زجاج الفتحة إن حُدد يحل محل أصناف الزجاج في النظام)،
 * ثم قائمة مواد مجمّعة لكل صنف (الكمية بالوحدة الرئيسية + الهدر، القطع، الوزن، التكلفة).
 */
export async function estimateAluProject(projectId: number, date?: string) {
  const project = await getAluProject(projectId)
  if (!project) throw new AluError("المشروع غير موجود", 404)
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10)
  const systems = new Map<number, any>()
  for (const systemId of new Set(project.openings.map((opening: any) => Number(opening.system_id)))) systems.set(systemId as number, await getAluSystem(systemId as number))
  const productIds = new Set<number>()
  for (const system of systems.values()) for (const component of system?.components || []) productIds.add(Number(component.product_id))
  for (const opening of project.openings) if (opening.glass_product_id) productIds.add(Number(opening.glass_product_id))
  const products = await loadProductInfo([...productIds], day)

  const openings: any[] = []
  const bom = new Map<number, { product_id: number; product_code: string; product_name: string; role: string; main_unit_name: string; main_qty: number; with_waste: number; pieces: number; weight_kg: number; cost: number }>()
  const totals = { area_m2: 0, weight_kg: 0, materials: 0, manufacturing: 0, labor: 0, installation: 0, total_cost: 0, suggested_price: 0, errors: 0, warnings: 0 }
  for (const opening of project.openings) {
    const system = systems.get(Number(opening.system_id))
    if (!system) { openings.push({ opening_id: opening.id, ref_code: opening.ref_code, error: "النظام غير موجود" }); totals.errors++; continue }
    const components = system.components.map((component: any) => (opening.glass_product_id && component.role === "glass"
      ? { ...component, product_id: opening.glass_product_id, unit_id: null } : component))
    try {
      const result = calcOpening(system, components, products, { width_mm: Number(opening.width_mm), height_mm: Number(opening.height_mm), sashes: Number(opening.sashes), quantity: Number(opening.quantity) })
      openings.push({ opening_id: opening.id, ref_code: opening.ref_code, system_name: system.name, ...result.totals, warnings: [...result.warnings, ...result.lines.filter((line) => line.warning).map((line) => `${line.label || line.product_name}: ${line.warning}`)], errors: result.lines.filter((line) => line.error).map((line) => `${line.label || line.product_name}: ${line.error}`) })
      totals.errors += result.errors
      totals.warnings += result.warnings.length
      for (const key of ["area_m2", "weight_kg", "materials", "manufacturing", "labor", "installation", "total_cost", "suggested_price"] as const) totals[key] += Number(result.totals[key]) || 0
      for (const line of result.lines) {
        if (line.error) continue
        const entry = bom.get(line.product_id) || { product_id: line.product_id, product_code: line.product_code, product_name: line.product_name, role: line.role, main_unit_name: line.main_unit_name, main_qty: 0, with_waste: 0, pieces: 0, weight_kg: 0, cost: 0 }
        entry.main_qty += line.main_qty
        entry.with_waste += line.main_qty * (1 + line.waste_percent / 100)
        entry.pieces += line.pieces
        entry.weight_kg += line.weight_kg
        entry.cost += line.cost
        bom.set(line.product_id, entry)
      }
    } catch (error) {
      openings.push({ opening_id: opening.id, ref_code: opening.ref_code, error: error instanceof Error ? error.message : "خطأ في الحساب" })
      totals.errors++
    }
  }
  const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits
  return {
    project_id: projectId, date: day, openings,
    materials: [...bom.values()].map((row) => ({ ...row, main_qty: round(row.main_qty, 4), with_waste: round(row.with_waste, 4), pieces: round(row.pieces, 3), weight_kg: round(row.weight_kg, 3), cost: round(row.cost, 2) }))
      .sort((a, b) => a.role.localeCompare(b.role) || a.product_code.localeCompare(b.product_code)),
    totals: Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, round(value, 3)])),
  }
}

