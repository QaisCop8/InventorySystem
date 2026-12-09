import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { AluError } from "@/lib/aluminium-systems"
import { moveProject, receivedByItem } from "@/lib/aluminium-production"

// التركيب والصيانة والضمان (المرحلة I — ~/.claude/plans/aluminium-profiles.md):
// زيارة تركيب لمشروع ⇐ أسطر من أوامر التصنيع (الكمية المركبة ≤ المستلم للمخزون − ما رُكّب في زيارات أخرى) ⇐ إنجاز مع
// توقيع العميل وصور قبل/بعد ⇐ عند تركيب كل المستلم من كل الأوامر المنتهية ينتقل المشروع «منجز».
// الضمان يبدأ من تاريخ آخر تركيب منجز لمدة warranty_months من العقد (lib/aluminium-contracts.ts).
// بلاغات الصيانة: تُصنَّف «ضمن الضمان» تلقائياً من تاريخ البلاغ، مع إسناد وجدولة وحل، ورسوم تُربط بفاتورة مبيعات قائمة.

export const ALU_INSTALL_STATUSES = ["scheduled", "in_progress", "completed", "cancelled"] as const
export const ALU_TICKET_STATUSES = ["open", "scheduled", "in_progress", "resolved", "closed", "cancelled"] as const
export const ALU_TICKET_TYPES = ["leak", "glass", "hardware", "adjustment", "seal", "other"] as const
const MAX_FILE_BYTES = 10 * 1024 * 1024

export function ensureAluInstallationTables() {
  return runSchemaOnce("lib/aluminium-installation.ts#ensureAluInstallationTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS alu_installations_tbl (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE CASCADE,
        code VARCHAR(40) NOT NULL,
        scheduled_date DATE NOT NULL,
        team VARCHAR(200),
        status VARCHAR(12) NOT NULL DEFAULT 'scheduled',
        started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, completed_date DATE,
        signoff_name VARCHAR(120), signoff_notes VARCHAR(1000),
        notes TEXT, status_reason VARCHAR(500),
        created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_installations_code_uq ON alu_installations_tbl (LOWER(code))`
    await sql`CREATE INDEX IF NOT EXISTS alu_installations_project_idx ON alu_installations_tbl (project_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_installation_items_tbl (
        id SERIAL PRIMARY KEY,
        installation_id INTEGER NOT NULL REFERENCES alu_installations_tbl(id) ON DELETE CASCADE,
        wo_item_id INTEGER NOT NULL REFERENCES alu_work_order_items_tbl(id),
        quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
        issue VARCHAR(300)
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_installation_items_uq ON alu_installation_items_tbl (installation_id, wo_item_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_installation_files_tbl (
        id SERIAL PRIMARY KEY,
        installation_id INTEGER NOT NULL REFERENCES alu_installations_tbl(id) ON DELETE CASCADE,
        phase VARCHAR(10) NOT NULL DEFAULT 'after',
        file_name VARCHAR(255) NOT NULL, mime_type VARCHAR(100) NOT NULL, file_size INTEGER NOT NULL, file_data BYTEA NOT NULL,
        uploaded_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_installation_files_idx ON alu_installation_files_tbl (installation_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_service_tickets_tbl (
        id SERIAL PRIMARY KEY,
        code VARCHAR(30) NOT NULL,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE CASCADE,
        opening_id INTEGER REFERENCES alu_openings_tbl(id) ON DELETE SET NULL,
        reported_date DATE NOT NULL,
        reporter_name VARCHAR(120), reporter_phone VARCHAR(40),
        issue_type VARCHAR(15) NOT NULL DEFAULT 'other',
        priority VARCHAR(10) NOT NULL DEFAULT 'normal',
        description TEXT NOT NULL,
        under_warranty BOOLEAN NOT NULL DEFAULT false,
        warranty_until DATE,
        status VARCHAR(12) NOT NULL DEFAULT 'open',
        scheduled_date DATE, assigned_to VARCHAR(120),
        resolution TEXT, resolved_at TIMESTAMPTZ,
        chargeable BOOLEAN NOT NULL DEFAULT false, charge_amount NUMERIC(18,4), invoice_voucher_id INTEGER,
        status_reason VARCHAR(500),
        created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_service_tickets_code_uq ON alu_service_tickets_tbl (LOWER(code))`
    await sql`CREATE INDEX IF NOT EXISTS alu_service_tickets_project_idx ON alu_service_tickets_tbl (project_id)`
  })
}

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const round = (value: number) => Math.round(value * 1e4) / 1e4
const todayIso = () => new Date().toISOString().slice(0, 10)

async function log(projectId: number, entity: string, action: string, ref: string | null, changes: Record<string, unknown>, reason: string | null, userId: string) {
  await sql`INSERT INTO alu_project_revisions_tbl (project_id, entity, action, ref, changes, reason, user_id)
    VALUES (${projectId}, ${entity}, ${action}, ${ref}, ${JSON.stringify(changes)}::jsonb, ${reason}, ${userId})`
}

/** ضمان المشروع: من تاريخ آخر تركيب منجز (أو انتهاء العقد) لمدة ضمان العقد */
export async function projectWarranty(projectId: number) {
  const [row] = await sql`
    SELECT
      (SELECT MAX(completed_date) FROM alu_installations_tbl WHERE project_id = ${projectId} AND status = 'completed')::text AS installed_on,
      (SELECT warranty_months FROM alu_contracts_tbl WHERE project_id = ${projectId} AND status <> 'cancelled' LIMIT 1) AS months,
      (SELECT end_date FROM alu_contracts_tbl WHERE project_id = ${projectId} AND status <> 'cancelled' LIMIT 1)::text AS contract_end` as any[]
  const start = row?.installed_on || row?.contract_end || null
  const months = num(row?.months)
  if (!start || months <= 0) return { start, months, until: null as string | null }
  const d = new Date(`${start}T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + months)
  return { start, months, until: d.toISOString().slice(0, 10) }
}

/** ما يمكن تركيبه لكل سطر أمر تصنيع: المستلم للمخزون − المركب/المجدول في زيارات أخرى غير ملغاة */
async function installableItems(projectId: number, exceptInstallationId = 0) {
  const items = await sql`
    SELECT i.id, i.work_order_id, w.wo_no, w.status AS wo_status, i.opening_id, i.ref_code, i.description, i.quantity, i.width_mm, i.height_mm, p.product_name
    FROM alu_work_order_items_tbl i JOIN alu_work_orders_tbl w ON w.id = i.work_order_id LEFT JOIN products p ON p.id = i.sale_product_id
    WHERE w.project_id = ${projectId} AND w.status <> 'cancelled' ORDER BY w.id, i.sort_order, i.id` as any[]
  if (!items.length) return []
  const received = await receivedByItem([...new Set(items.map((row) => Number(row.work_order_id)))])
  const placed = new Map((await sql`
    SELECT ii.wo_item_id, SUM(ii.quantity) AS quantity FROM alu_installation_items_tbl ii JOIN alu_installations_tbl n ON n.id = ii.installation_id
    WHERE n.project_id = ${projectId} AND n.status <> 'cancelled' AND n.id <> ${exceptInstallationId} GROUP BY ii.wo_item_id` as any[]).map((row) => [Number(row.wo_item_id), num(row.quantity)]))
  const installed = new Map((await sql`
    SELECT ii.wo_item_id, SUM(ii.quantity) AS quantity FROM alu_installation_items_tbl ii JOIN alu_installations_tbl n ON n.id = ii.installation_id
    WHERE n.project_id = ${projectId} AND n.status = 'completed' GROUP BY ii.wo_item_id` as any[]).map((row) => [Number(row.wo_item_id), num(row.quantity)]))
  return items.map((row) => {
    const rec = round(received.get(Number(row.id)) || 0)
    const other = round(placed.get(Number(row.id)) || 0)
    return { ...row, quantity: num(row.quantity), received: rec, scheduled_elsewhere: other, installed: round(installed.get(Number(row.id)) || 0), available: round(Math.max(0, rec - other)) }
  })
}

// ── التركيب ──
export async function listAluInstallations() {
  await ensureAluInstallationTables()
  return sql`
    SELECT n.id, n.code, n.project_id, p.code AS project_code, p.name AS project_name, a.name AS customer_name, n.scheduled_date::text AS scheduled_date,
      n.completed_date::text AS completed_date, n.team, n.status,
      (SELECT COALESCE(SUM(quantity), 0) FROM alu_installation_items_tbl WHERE installation_id = n.id) AS quantity
    FROM alu_installations_tbl n JOIN alu_projects_tbl p ON p.id = n.project_id LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    ORDER BY (n.status IN ('completed', 'cancelled')), n.scheduled_date, n.id DESC LIMIT 2000` as Promise<any[]>
}

export async function aluInstallationMeta() {
  await ensureAluInstallationTables()
  // مشاريع لها أوامر تصنيع (أي فيها ما قد يُركّب)
  const projects = await sql`
    SELECT p.id, p.code, p.name, p.status, a.name AS customer_name FROM alu_projects_tbl p LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    WHERE p.status NOT IN ('cancelled') AND EXISTS (SELECT 1 FROM alu_work_orders_tbl w WHERE w.project_id = p.id AND w.status <> 'cancelled')
    ORDER BY p.id DESC` as any[]
  return { projects }
}

export async function getAluInstallation(id: number) {
  await ensureAluInstallationTables()
  const [installation] = await sql`
    SELECT n.*, n.scheduled_date::text AS scheduled_date, n.completed_date::text AS completed_date, p.code AS project_code, p.name AS project_name,
      p.site_address, p.contact_name, p.contact_phone, a.name AS customer_name
    FROM alu_installations_tbl n JOIN alu_projects_tbl p ON p.id = n.project_id LEFT JOIN account_tbl a ON a.id = p.customer_account_id WHERE n.id = ${id}` as any[]
  if (!installation) return null
  const lines = await sql`SELECT id, wo_item_id, quantity, issue FROM alu_installation_items_tbl WHERE installation_id = ${id} ORDER BY id` as any[]
  const available = await installableItems(Number(installation.project_id), id)
  const files = await sql`SELECT id, phase, file_name, mime_type, file_size, created_at FROM alu_installation_files_tbl WHERE installation_id = ${id} ORDER BY id` as any[]
  return { ...installation, lines: lines.map((row) => ({ ...row, quantity: num(row.quantity) })), items: available, files, warranty: await projectWarranty(Number(installation.project_id)) }
}

export async function projectInstallables(projectId: number) {
  await ensureAluInstallationTables()
  return installableItems(projectId)
}

async function lockInstallation(id: number) {
  const [row] = await sql`SELECT * FROM alu_installations_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!row) throw new AluError("زيارة التركيب غير موجودة", 404)
  return row
}

async function writeLines(installationId: number, projectId: number, raw: unknown) {
  const lines = (Array.isArray(raw) ? raw : []).filter((row: any) => num(row?.quantity) > 0)
  if (!lines.length) throw new AluError("حدد كمية لسطر واحد على الأقل")
  const available = new Map((await installableItems(projectId, installationId)).map((row) => [Number(row.id), row]))
  await sql`DELETE FROM alu_installation_items_tbl WHERE installation_id = ${installationId}`
  const seen = new Set<number>()
  for (const line of lines as any[]) {
    const item = available.get(Number(line.wo_item_id))
    if (!item) throw new AluError("سطر لا يخص أوامر تصنيع المشروع")
    if (seen.has(Number(item.id))) throw new AluError(`${item.ref_code || item.description}: مكرر`)
    seen.add(Number(item.id))
    const quantity = round(num(line.quantity))
    if (quantity > item.available + 0.0001) throw new AluError(`${item.ref_code || item.description}: الكمية ${quantity} أكبر من المستلم غير المركّب (${item.available})`)
    await sql`INSERT INTO alu_installation_items_tbl (installation_id, wo_item_id, quantity, issue) VALUES (${installationId}, ${item.id}, ${quantity}, ${text(line.issue, 300)})`
  }
}

export async function saveAluInstallation(input: Record<string, any>, userId: string) {
  const scheduled = isoDate(input.scheduled_date)
  if (!scheduled) throw new AluError("تاريخ التركيب مطلوب")
  let id = Number(input.id) || 0
  if (id) {
    const row = await lockInstallation(id)
    if (!["scheduled", "in_progress"].includes(row.status)) throw new AluError("تُعدَّل الزيارة المجدولة أو الجارية فقط")
    await sql`UPDATE alu_installations_tbl SET scheduled_date = ${scheduled}, team = ${text(input.team, 200)}, notes = ${text(input.notes, 4000)}, updated_at = NOW() WHERE id = ${id}`
    await writeLines(id, Number(row.project_id), input.lines)
    await log(Number(row.project_id), "installation", "update", row.code, {}, null, userId)
    return id
  }
  const projectId = Number(input.project_id) || 0
  const [project] = await sql`SELECT id, code, status FROM alu_projects_tbl WHERE id = ${projectId} FOR UPDATE` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  if (["cancelled", "on_hold"].includes(project.status)) throw new AluError("المشروع ملغى أو متوقف")
  const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM alu_installations_tbl WHERE project_id = ${projectId}` as any[]
  const code = `${project.code}-I${Number(n) + 1}`
  const [row] = await sql`INSERT INTO alu_installations_tbl (project_id, code, scheduled_date, team, notes, created_by)
    VALUES (${projectId}, ${code}, ${scheduled}, ${text(input.team, 200)}, ${text(input.notes, 4000)}, ${userId}) RETURNING id` as any[]
  id = Number(row.id)
  await writeLines(id, projectId, input.lines)
  await log(projectId, "installation", "create", code, { scheduled_date: scheduled }, null, userId)
  return id
}

/** start | complete (signoff_name مطلوب) | cancel (سبب) | reopen (سبب، من منجز) */
export async function setAluInstallationStatus(id: number, action: string, input: Record<string, any>, userId: string) {
  const row = await lockInstallation(id)
  const reason = text(input.reason, 500)
  const projectId = Number(row.project_id)
  let next = row.status
  if (action === "start") {
    if (row.status !== "scheduled") throw new AluError("تبدأ الزيارة المجدولة فقط")
    next = "in_progress"
    await sql`UPDATE alu_installations_tbl SET status = 'in_progress', started_at = NOW(), updated_at = NOW() WHERE id = ${id}`
  } else if (action === "complete") {
    if (!["scheduled", "in_progress"].includes(row.status)) throw new AluError("تُنجز الزيارة المجدولة أو الجارية فقط")
    const signoff = text(input.signoff_name, 120)
    if (!signoff) throw new AluError("اسم مستلم الأعمال من طرف العميل مطلوب")
    const date = isoDate(input.completed_date) || todayIso()
    if (date > todayIso()) throw new AluError("تاريخ الإنجاز في المستقبل")
    // إعادة التحقق من الكميات (قد يكون إيصال إنتاج حُذف بعد الجدولة)
    const lines = await sql`SELECT wo_item_id, quantity FROM alu_installation_items_tbl WHERE installation_id = ${id}` as any[]
    await writeLines(id, projectId, lines)
    next = "completed"
    await sql`UPDATE alu_installations_tbl SET status = 'completed', completed_at = NOW(), completed_date = ${date}, signoff_name = ${signoff},
      signoff_notes = ${text(input.signoff_notes, 1000)}, started_at = COALESCE(started_at, NOW()), updated_at = NOW() WHERE id = ${id}`
    await finishProjectIfInstalled(projectId, userId)
  } else if (action === "cancel") {
    if (!["scheduled", "in_progress"].includes(row.status)) throw new AluError("تُلغى الزيارة المجدولة أو الجارية فقط")
    if (!reason) throw new AluError("سبب الإلغاء مطلوب")
    next = "cancelled"
    await sql`UPDATE alu_installations_tbl SET status = 'cancelled', status_reason = ${reason}, updated_at = NOW() WHERE id = ${id}`
  } else if (action === "reopen") {
    if (row.status !== "completed") throw new AluError("يُعاد فتح الزيارة المنجزة فقط")
    if (!reason) throw new AluError("سبب إعادة الفتح مطلوب")
    next = "in_progress"
    await sql`UPDATE alu_installations_tbl SET status = 'in_progress', completed_at = NULL, completed_date = NULL, status_reason = ${reason}, updated_at = NOW() WHERE id = ${id}`
    // المشروع المنجز يعود «قيد التركيب»
    await sql`UPDATE alu_projects_tbl SET status = 'installation', updated_at = NOW() WHERE id = ${projectId} AND status = 'completed'`
  } else throw new AluError("إجراء غير معروف")
  await log(projectId, "installation", "status", row.code, { status: [row.status, next] }, reason, userId)
}

/** المشروع «منجز» عند: لا أوامر تصنيع نشطة + كل سطر في الأوامر غير الملغاة مركّب بكامل كميته */
async function finishProjectIfInstalled(projectId: number, userId: string) {
  const [open] = await sql`SELECT COUNT(*)::int AS count FROM alu_work_orders_tbl WHERE project_id = ${projectId} AND status IN ('planned', 'in_progress')` as any[]
  if (open.count) return
  const items = await installableItems(projectId)
  if (!items.length || items.some((row) => row.installed + 0.0001 < row.quantity)) return
  await moveProject(projectId, "completed", ["installation", "production"], userId, "اكتمال التركيب")
}

export async function deleteAluInstallation(id: number, userId: string) {
  const row = await lockInstallation(id)
  if (!["scheduled", "cancelled"].includes(row.status)) throw new AluError("تُحذف الزيارة المجدولة أو الملغاة فقط")
  await sql`DELETE FROM alu_installations_tbl WHERE id = ${id}`
  await log(Number(row.project_id), "installation", "delete", row.code, {}, null, userId)
}

export async function addAluInstallationFile(id: number, phase: string, file: { name: string; type: string; bytes: Buffer }, userId: string) {
  await lockInstallation(id)
  if (!file.bytes.length) throw new AluError("الملف فارغ")
  if (file.bytes.length > MAX_FILE_BYTES) throw new AluError("حجم الملف أكبر من 10 ميغابايت")
  await sql`INSERT INTO alu_installation_files_tbl (installation_id, phase, file_name, mime_type, file_size, file_data, uploaded_by)
    VALUES (${id}, ${phase === "before" ? "before" : "after"}, ${file.name.slice(0, 255) || "file"}, ${(file.type || "application/octet-stream").slice(0, 100)}, ${file.bytes.length}, ${file.bytes}, ${userId})`
}
export async function getAluInstallationFile(id: number, fileId: number) {
  const [row] = await sql`SELECT file_name, mime_type, file_data FROM alu_installation_files_tbl WHERE id = ${fileId} AND installation_id = ${id}` as any[]
  return row || null
}
export async function deleteAluInstallationFile(id: number, fileId: number) {
  const rows = await sql`DELETE FROM alu_installation_files_tbl WHERE id = ${fileId} AND installation_id = ${id} RETURNING id` as any[]
  if (!rows.length) throw new AluError("الملف غير موجود", 404)
}

// ── بلاغات الصيانة ──
export async function listAluTickets() {
  await ensureAluInstallationTables()
  return sql`
    SELECT t.id, t.code, t.project_id, p.code AS project_code, p.name AS project_name, a.name AS customer_name, o.ref_code AS opening_ref,
      t.reported_date::text AS reported_date, t.issue_type, t.priority, t.status, t.under_warranty, t.warranty_until::text AS warranty_until,
      t.scheduled_date::text AS scheduled_date, t.assigned_to, t.chargeable, t.charge_amount, t.description
    FROM alu_service_tickets_tbl t JOIN alu_projects_tbl p ON p.id = t.project_id LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN alu_openings_tbl o ON o.id = t.opening_id
    ORDER BY (t.status IN ('closed', 'cancelled')), CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, t.id DESC LIMIT 2000` as Promise<any[]>
}

export async function aluTicketMeta() {
  await ensureAluInstallationTables()
  const projects = await sql`
    SELECT p.id, p.code, p.name, p.status, a.name AS customer_name, p.contact_name, p.contact_phone
    FROM alu_projects_tbl p LEFT JOIN account_tbl a ON a.id = p.customer_account_id WHERE p.status <> 'cancelled' ORDER BY p.id DESC` as any[]
  return { projects }
}

export async function projectTicketContext(projectId: number) {
  const openings = await sql`SELECT id, ref_code, location FROM alu_openings_tbl WHERE project_id = ${projectId} ORDER BY sort_order, id` as any[]
  return { openings, warranty: await projectWarranty(projectId) }
}

export async function getAluTicket(id: number) {
  await ensureAluInstallationTables()
  const [ticket] = await sql`
    SELECT t.*, t.reported_date::text AS reported_date, t.scheduled_date::text AS scheduled_date, t.warranty_until::text AS warranty_until,
      p.code AS project_code, p.name AS project_name, p.customer_account_id, a.name AS customer_name, vh.vch_code AS invoice_code, vh.vch_type AS invoice_type
    FROM alu_service_tickets_tbl t JOIN alu_projects_tbl p ON p.id = t.project_id LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN voucher_header_tbl vh ON vh.id = t.invoice_voucher_id WHERE t.id = ${id}` as any[]
  if (!ticket) return null
  return { ...ticket, context: await projectTicketContext(Number(ticket.project_id)) }
}

async function lockTicket(id: number) {
  const [row] = await sql`SELECT * FROM alu_service_tickets_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!row) throw new AluError("البلاغ غير موجود", 404)
  return row
}

export async function saveAluTicket(input: Record<string, any>, userId: string) {
  const description = text(input.description, 4000)
  if (!description) throw new AluError("وصف المشكلة مطلوب")
  const issueType = ALU_TICKET_TYPES.includes(input.issue_type) ? input.issue_type : "other"
  const priority = ["normal", "high", "urgent"].includes(input.priority) ? input.priority : "normal"
  const chargeable = !!input.chargeable
  const charge = input.charge_amount === "" || input.charge_amount == null ? null : num(input.charge_amount)
  if (charge != null && charge < 0) throw new AluError("الرسوم سالبة")
  const scheduled = isoDate(input.scheduled_date)
  let id = Number(input.id) || 0
  if (id) {
    const row = await lockTicket(id)
    if (["closed", "cancelled"].includes(row.status)) throw new AluError("البلاغ مغلق أو ملغى")
    const openingId = Number(input.opening_id) || null
    if (openingId && !((await sql`SELECT 1 FROM alu_openings_tbl WHERE id = ${openingId} AND project_id = ${row.project_id}`) as any[]).length) throw new AluError("الفتحة لا تخص المشروع")
    // الجدولة تنقل البلاغ المفتوح إلى «مجدول»
    const status = row.status === "open" && scheduled ? "scheduled" : row.status
    await sql`UPDATE alu_service_tickets_tbl SET opening_id = ${openingId}, reporter_name = ${text(input.reporter_name, 120)}, reporter_phone = ${text(input.reporter_phone, 40)},
      issue_type = ${issueType}, priority = ${priority}, description = ${description}, scheduled_date = ${scheduled}, assigned_to = ${text(input.assigned_to, 120)},
      chargeable = ${chargeable}, charge_amount = ${chargeable ? charge : null}, status = ${status}, updated_at = NOW() WHERE id = ${id}`
    await log(Number(row.project_id), "ticket", "update", row.code, {}, null, userId)
    return id
  }
  const projectId = Number(input.project_id) || 0
  const [project] = await sql`SELECT id, code FROM alu_projects_tbl WHERE id = ${projectId}` as any[]
  if (!project) throw new AluError("اختر المشروع")
  const openingId = Number(input.opening_id) || null
  if (openingId && !((await sql`SELECT 1 FROM alu_openings_tbl WHERE id = ${openingId} AND project_id = ${projectId}`) as any[]).length) throw new AluError("الفتحة لا تخص المشروع")
  const reported = isoDate(input.reported_date) || todayIso()
  const warranty = await projectWarranty(projectId)
  const underWarranty = !!warranty.until && reported <= warranty.until && (!warranty.start || reported >= warranty.start)
  const [{ n }] = await sql`SELECT COALESCE(MAX(NULLIF(regexp_replace(code, '\\D', '', 'g'), '')::bigint), 0) + 1 AS n FROM alu_service_tickets_tbl WHERE code ~ '^SRV-[0-9]+$'` as any[]
  const code = `SRV-${String(n).padStart(5, "0")}`
  const [row] = await sql`INSERT INTO alu_service_tickets_tbl (code, project_id, opening_id, reported_date, reporter_name, reporter_phone, issue_type, priority, description,
      under_warranty, warranty_until, status, scheduled_date, assigned_to, chargeable, charge_amount, created_by)
    VALUES (${code}, ${projectId}, ${openingId}, ${reported}, ${text(input.reporter_name, 120)}, ${text(input.reporter_phone, 40)}, ${issueType}, ${priority}, ${description},
      ${underWarranty}, ${warranty.until}, ${scheduled ? "scheduled" : "open"}, ${scheduled}, ${text(input.assigned_to, 120)},
      ${underWarranty ? false : chargeable}, ${underWarranty || !chargeable ? null : charge}, ${userId}) RETURNING id` as any[]
  id = Number(row.id)
  await log(projectId, "ticket", "create", code, { under_warranty: underWarranty }, null, userId)
  return id
}

/** start | resolve (resolution) | close | reopen (سبب) | cancel (سبب) | link_invoice (invoice_voucher_id | null) */
export async function setAluTicketStatus(id: number, action: string, input: Record<string, any>, userId: string) {
  const row = await lockTicket(id)
  const reason = text(input.reason, 500)
  let next = row.status
  if (action === "start") {
    if (!["open", "scheduled"].includes(row.status)) throw new AluError("يبدأ العمل على البلاغ المفتوح أو المجدول فقط")
    next = "in_progress"
  } else if (action === "resolve") {
    if (!["open", "scheduled", "in_progress"].includes(row.status)) throw new AluError("البلاغ ليس قيد المعالجة")
    const resolution = text(input.resolution, 4000)
    if (!resolution) throw new AluError("اكتب ما تم لحل المشكلة")
    next = "resolved"
    await sql`UPDATE alu_service_tickets_tbl SET resolution = ${resolution}, resolved_at = NOW() WHERE id = ${id}`
  } else if (action === "close") {
    if (row.status !== "resolved") throw new AluError("يُغلق البلاغ بعد حله")
    if (row.chargeable && num(row.charge_amount) > 0 && !row.invoice_voucher_id) throw new AluError("البلاغ برسوم — اربط فاتورة المبيعات قبل الإغلاق")
    next = "closed"
  } else if (action === "reopen") {
    if (!["resolved", "closed"].includes(row.status)) throw new AluError("يُعاد فتح البلاغ المحلول أو المغلق فقط")
    if (!reason) throw new AluError("سبب إعادة الفتح مطلوب")
    next = "in_progress"
  } else if (action === "cancel") {
    if (["closed", "cancelled"].includes(row.status)) throw new AluError("البلاغ مغلق أو ملغى")
    if (!reason) throw new AluError("سبب الإلغاء مطلوب")
    next = "cancelled"
  } else if (action === "link_invoice") {
    const invoiceId = Number(input.invoice_voucher_id) || null
    if (invoiceId) {
      const [invoice] = await sql`SELECT vh.id FROM voucher_header_tbl vh JOIN alu_projects_tbl p ON p.id = ${row.project_id}
        WHERE vh.id = ${invoiceId} AND vh.vch_type = 12 AND COALESCE(vh.status, 1) <> 3 AND vh.account_id = p.customer_account_id` as any[]
      if (!invoice) throw new AluError("الفاتورة غير موجودة أو ليست لعميل المشروع")
    }
    await sql`UPDATE alu_service_tickets_tbl SET invoice_voucher_id = ${invoiceId}, updated_at = NOW() WHERE id = ${id}`
    await log(Number(row.project_id), "ticket", "update", row.code, { invoice_voucher_id: invoiceId }, null, userId)
    return
  } else throw new AluError("إجراء غير معروف")
  await sql`UPDATE alu_service_tickets_tbl SET status = ${next}, status_reason = ${reason ?? row.status_reason}, updated_at = NOW() WHERE id = ${id}`
  await log(Number(row.project_id), "ticket", "status", row.code, { status: [row.status, next] }, reason, userId)
}

export async function ticketInvoiceCandidates(id: number) {
  const [row] = await sql`SELECT p.customer_account_id FROM alu_service_tickets_tbl t JOIN alu_projects_tbl p ON p.id = t.project_id WHERE t.id = ${id}` as any[]
  if (!row) throw new AluError("البلاغ غير موجود", 404)
  return sql`SELECT id, vch_code, vch_date::date::text AS vch_date, amount FROM voucher_header_tbl
    WHERE vch_type = 12 AND COALESCE(status, 1) <> 3 AND account_id = ${Number(row.customer_account_id) || 0} ORDER BY vch_date DESC, id DESC LIMIT 30` as Promise<any[]>
}

export async function deleteAluTicket(id: number, userId: string) {
  const row = await lockTicket(id)
  if (!["open", "cancelled"].includes(row.status)) throw new AluError("يُحذف البلاغ المفتوح أو الملغى فقط")
  await sql`DELETE FROM alu_service_tickets_tbl WHERE id = ${id}`
  await log(Number(row.project_id), "ticket", "delete", row.code, {}, null, userId)
}
