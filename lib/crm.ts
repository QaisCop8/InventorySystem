import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { generateCustomerNumber } from "@/lib/number-generator"
import {
  ensureCustomerAccount, ensureCustomerCompatibilityColumns, resolveAccountType, resolveRequiredParentAccount, MissingParentAccountError,
} from "@/app/api/customers/_lib"

// إدارة علاقات العملاء CRM — وحدة الشركة «crm» (2026-12-23). بسيطة على نمط Pipedrive/HubSpot/Zoho:
//   عميل محتمل (lead) ← فرصة بيعية (deal) تمرّ بمراحل لوحة كانبان حتى ربح/خسارة ← أنشطة ومتابعات (اتصال، اجتماع، مهمة…)
// العميل المحتمل يتحوّل إلى عميل حقيقي (customers.type 1 + حساب ذمم تحت الأب الافتراضي للعملاء).
// الفرصة تُربط بعميل موجود (account_id = حساب العميل) أو بعميل محتمل. تغيّر المرحلة يُسجَّل نشاطاً من نوع stage في سجل الفرصة.

export class CrmError extends Error {}

export const ACTIVITY_KINDS = ["call", "meeting", "task", "whatsapp", "email", "note"] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number] | "stage"
export const LEAD_STATUSES = ["new", "contacted", "qualified", "converted", "lost"] as const

const text = (value: unknown, max = 200) => String(value ?? "").trim().slice(0, max)
const idOrNull = (value: unknown) => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null }
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0 }
const dateOrNull = (value: unknown) => { const v = text(value, 10); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null }
const stampOrNull = (value: unknown) => { const v = text(value, 40); return v && !Number.isNaN(Date.parse(v)) ? v : null }

export function ensureCrmTables() {
  return runSchemaOnce("lib/crm.ts#ensureCrmTables", async () => {
    await sql`CREATE TABLE IF NOT EXISTS crm_stages (
      id SERIAL PRIMARY KEY, name VARCHAR(80) NOT NULL, probability INTEGER NOT NULL DEFAULT 0, color VARCHAR(20) NOT NULL DEFAULT '#64748b',
      kind VARCHAR(10) NOT NULL DEFAULT 'open', sort_order INTEGER NOT NULL DEFAULT 0, is_active BOOLEAN NOT NULL DEFAULT true)`
    await sql`CREATE TABLE IF NOT EXISTS crm_lookups (
      id SERIAL PRIMARY KEY, kind VARCHAR(20) NOT NULL, name VARCHAR(120) NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, is_active BOOLEAN NOT NULL DEFAULT true)`
    await sql`CREATE TABLE IF NOT EXISTS crm_leads (
      id SERIAL PRIMARY KEY, name VARCHAR(150) NOT NULL, company VARCHAR(150), phone VARCHAR(40), email VARCHAR(150), address VARCHAR(250),
      source_id INTEGER REFERENCES crm_lookups(id) ON DELETE SET NULL, status VARCHAR(12) NOT NULL DEFAULT 'new',
      owner_id INTEGER, account_id INTEGER, lost_reason_id INTEGER REFERENCES crm_lookups(id) ON DELETE SET NULL, notes TEXT,
      created_by INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
    await sql`CREATE TABLE IF NOT EXISTS crm_deals (
      id SERIAL PRIMARY KEY, title VARCHAR(200) NOT NULL, lead_id INTEGER REFERENCES crm_leads(id) ON DELETE SET NULL, account_id INTEGER,
      stage_id INTEGER NOT NULL REFERENCES crm_stages(id), amount NUMERIC(18,2) NOT NULL DEFAULT 0, expected_close DATE,
      owner_id INTEGER, source_id INTEGER REFERENCES crm_lookups(id) ON DELETE SET NULL, status VARCHAR(8) NOT NULL DEFAULT 'open',
      lost_reason_id INTEGER REFERENCES crm_lookups(id) ON DELETE SET NULL, closed_at TIMESTAMPTZ, notes TEXT, sort_order INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), stage_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
    await sql`CREATE TABLE IF NOT EXISTS crm_activities (
      id SERIAL PRIMARY KEY, kind VARCHAR(12) NOT NULL DEFAULT 'task', subject VARCHAR(250) NOT NULL, notes TEXT, due_at TIMESTAMPTZ,
      done_at TIMESTAMPTZ, result TEXT, lead_id INTEGER REFERENCES crm_leads(id) ON DELETE CASCADE, deal_id INTEGER REFERENCES crm_deals(id) ON DELETE CASCADE,
      account_id INTEGER, owner_id INTEGER, created_by INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
    await sql`CREATE INDEX IF NOT EXISTS crm_deals_stage_idx ON crm_deals (status, stage_id)`
    await sql`CREATE INDEX IF NOT EXISTS crm_activities_due_idx ON crm_activities (done_at, due_at)`
    await sql`CREATE INDEX IF NOT EXISTS crm_activities_deal_idx ON crm_activities (deal_id)`
    await sql`CREATE INDEX IF NOT EXISTS crm_activities_lead_idx ON crm_activities (lead_id)`
    // قيم أولية قابلة للتعديل من إعدادات CRM (أول تشغيل فقط)
    const stages = (await sql`SELECT COUNT(*)::int AS n FROM crm_stages`)[0] as any
    if (!Number(stages?.n)) {
      const seed: [string, number, string, string][] = [
        ["جديد", 10, "#64748b", "open"], ["تم التواصل", 25, "#0ea5e9", "open"], ["عرض سعر", 50, "#8b5cf6", "open"],
        ["تفاوض", 75, "#f59e0b", "open"], ["ربح", 100, "#16a34a", "won"], ["خسارة", 0, "#e11d48", "lost"],
      ]
      for (const [index, [name, probability, color, kind]] of seed.entries()) {
        await sql`INSERT INTO crm_stages (name, probability, color, kind, sort_order) VALUES (${name}, ${probability}, ${color}, ${kind}, ${index + 1})`
      }
    }
    const lookups = (await sql`SELECT COUNT(*)::int AS n FROM crm_lookups`)[0] as any
    if (!Number(lookups?.n)) {
      const sources = ["فيسبوك", "واتساب", "اتصال هاتفي", "زيارة للمحل", "توصية من عميل", "الموقع الإلكتروني", "معرض"]
      const reasons = ["السعر مرتفع", "اختار منافساً", "لا توجد ميزانية", "لا رد"]
      for (const [index, name] of sources.entries()) await sql`INSERT INTO crm_lookups (kind, name, sort_order) VALUES ('source', ${name}, ${index + 1})`
      for (const [index, name] of reasons.entries()) await sql`INSERT INTO crm_lookups (kind, name, sort_order) VALUES ('lost_reason', ${name}, ${index + 1})`
    }
  })
}

// ───────────── الإعدادات ─────────────
export async function loadCrmSetup() {
  await ensureCrmTables()
  const [stages, lookups, users] = await Promise.all([
    sql`SELECT * FROM crm_stages ORDER BY sort_order, id`,
    sql`SELECT * FROM crm_lookups ORDER BY kind, sort_order, id`,
    sql`SELECT user_id AS id, COALESCE(NULLIF(full_name, ''), username) AS name FROM user_settings WHERE COALESCE(is_active, true) ORDER BY 2`,
  ])
  return { stages, sources: (lookups as any[]).filter((row) => row.kind === "source"), lost_reasons: (lookups as any[]).filter((row) => row.kind === "lost_reason"), users }
}

export async function saveStage(input: any) {
  await ensureCrmTables()
  const id = idOrNull(input.id)
  const name = text(input.name, 80)
  if (!name) throw new CrmError("اسم المرحلة مطلوب")
  const kind = ["open", "won", "lost"].includes(input.kind) ? input.kind : "open"
  const probability = Math.max(0, Math.min(100, Math.round(Number(input.probability) || 0)))
  const color = /^#[0-9a-f]{6}$/i.test(String(input.color || "")) ? String(input.color) : "#64748b"
  const sortOrder = Math.round(Number(input.sort_order) || 0)
  const active = input.is_active !== false
  if (id) {
    await sql`UPDATE crm_stages SET name = ${name}, kind = ${kind}, probability = ${probability}, color = ${color}, sort_order = ${sortOrder}, is_active = ${active} WHERE id = ${id}`
    return { id }
  }
  const row = (await sql`INSERT INTO crm_stages (name, kind, probability, color, sort_order, is_active) VALUES (${name}, ${kind}, ${probability}, ${color}, ${sortOrder}, ${active}) RETURNING id`)[0] as any
  return { id: Number(row.id) }
}

export async function deleteStage(id: number) {
  await ensureCrmTables()
  const used = (await sql`SELECT 1 FROM crm_deals WHERE stage_id = ${id} LIMIT 1`)[0]
  if (used) throw new CrmError("المرحلة مستخدمة في فرص بيعية — أوقفها بدل حذفها")
  await sql`DELETE FROM crm_stages WHERE id = ${id}`
}

export async function saveLookup(input: any) {
  await ensureCrmTables()
  const kind = input.kind === "lost_reason" ? "lost_reason" : "source"
  const id = idOrNull(input.id)
  const name = text(input.name, 120)
  if (!name) throw new CrmError("الاسم مطلوب")
  const active = input.is_active !== false
  const sortOrder = Math.round(Number(input.sort_order) || 0)
  if (id) { await sql`UPDATE crm_lookups SET name = ${name}, is_active = ${active}, sort_order = ${sortOrder} WHERE id = ${id}`; return { id } }
  const row = (await sql`INSERT INTO crm_lookups (kind, name, sort_order, is_active) VALUES (${kind}, ${name}, ${sortOrder}, ${active}) RETURNING id`)[0] as any
  return { id: Number(row.id) }
}

export async function deleteLookup(id: number) {
  await ensureCrmTables()
  await sql`DELETE FROM crm_lookups WHERE id = ${id}`
}

// ───────────── العملاء المحتملون ─────────────
const LEAD_SELECT = `l.*, s.name AS source_name, r.name AS lost_reason_name, COALESCE(NULLIF(u.full_name, ''), u.username) AS owner_name,
  a.code AS account_code, a.name AS account_name,
  (SELECT COUNT(*)::int FROM crm_deals d WHERE d.lead_id = l.id) AS deals_count,
  (SELECT MIN(x.due_at) FROM crm_activities x WHERE x.lead_id = l.id AND x.done_at IS NULL) AS next_activity_at
  FROM crm_leads l
  LEFT JOIN crm_lookups s ON s.id = l.source_id
  LEFT JOIN crm_lookups r ON r.id = l.lost_reason_id
  LEFT JOIN user_settings u ON u.user_id = l.owner_id
  LEFT JOIN account_tbl a ON a.id = l.account_id`

export async function listLeads(filters: { search?: string; status?: string; owner_id?: number | null; source_id?: number | null }) {
  await ensureCrmTables()
  const search = text(filters.search, 100)
  const like = `%${search}%`
  const status = LEAD_STATUSES.includes(filters.status as any) ? filters.status! : ""
  return (await sql.unsafe(`SELECT ${LEAD_SELECT}
    WHERE ($1 = '' OR l.name ILIKE $2 OR COALESCE(l.company, '') ILIKE $2 OR COALESCE(l.phone, '') ILIKE $2 OR COALESCE(l.email, '') ILIKE $2)
      AND ($3 = '' OR l.status = $3) AND ($4::int IS NULL OR l.owner_id = $4) AND ($5::int IS NULL OR l.source_id = $5)
    ORDER BY l.updated_at DESC, l.id DESC LIMIT 2000`, [search, like, status, filters.owner_id ?? null, filters.source_id ?? null])) as any[]
}

export async function loadLead(id: number) {
  await ensureCrmTables()
  const lead = ((await sql.unsafe(`SELECT ${LEAD_SELECT} WHERE l.id = $1`, [id])) as any[])[0]
  if (!lead) throw new CrmError("العميل المحتمل غير موجود")
  const [activities, deals] = await Promise.all([listActivities({ lead_id: id, scope: "all" }), listDeals({ lead_id: id, status: "all" })])
  return { lead, activities, deals }
}

export async function saveLead(input: any, userId: number) {
  await ensureCrmTables()
  const id = idOrNull(input.id)
  const values = {
    name: text(input.name, 150), company: text(input.company, 150) || null, phone: text(input.phone, 40) || null, email: text(input.email, 150) || null,
    address: text(input.address, 250) || null, source_id: idOrNull(input.source_id), owner_id: idOrNull(input.owner_id) ?? userId,
    status: LEAD_STATUSES.includes(input.status) ? String(input.status) : "new", lost_reason_id: idOrNull(input.lost_reason_id), notes: text(input.notes, 4000) || null,
  }
  if (!values.name) throw new CrmError("اسم العميل المحتمل مطلوب")
  if (!values.phone && !values.email) throw new CrmError("أدخل رقم الهاتف أو البريد الإلكتروني للتواصل")
  if (values.status === "lost" && !values.lost_reason_id) throw new CrmError("اختر سبب الخسارة")
  if (values.status !== "lost") values.lost_reason_id = null
  if (values.phone) {
    const duplicate = (await sql`SELECT id, name FROM crm_leads WHERE regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = regexp_replace(${values.phone}, '\\D', '', 'g') AND id <> ${id ?? 0} LIMIT 1`)[0] as any
    if (duplicate) throw new CrmError(`رقم الهاتف مسجّل للعميل المحتمل «${duplicate.name}»`)
  }
  if (id) {
    const current = (await sql`SELECT status FROM crm_leads WHERE id = ${id}`)[0] as any
    if (!current) throw new CrmError("العميل المحتمل غير موجود")
    if (current.status === "converted") values.status = "converted"
    await sql`UPDATE crm_leads SET name = ${values.name}, company = ${values.company}, phone = ${values.phone}, email = ${values.email}, address = ${values.address},
      source_id = ${values.source_id}, owner_id = ${values.owner_id}, status = ${values.status}, lost_reason_id = ${values.lost_reason_id}, notes = ${values.notes}, updated_at = NOW()
      WHERE id = ${id}`
    return { id }
  }
  const row = (await sql`INSERT INTO crm_leads (name, company, phone, email, address, source_id, owner_id, status, lost_reason_id, notes, created_by)
    VALUES (${values.name}, ${values.company}, ${values.phone}, ${values.email}, ${values.address}, ${values.source_id}, ${values.owner_id}, ${values.status},
      ${values.lost_reason_id}, ${values.notes}, ${userId}) RETURNING id`)[0] as any
  return { id: Number(row.id) }
}

export async function deleteLead(id: number) {
  await ensureCrmTables()
  const lead = (await sql`SELECT status FROM crm_leads WHERE id = ${id}`)[0] as any
  if (!lead) return
  if (lead.status === "converted") throw new CrmError("لا يمكن حذف عميل محتمل تم تحويله إلى عميل")
  const deal = (await sql`SELECT 1 FROM crm_deals WHERE lead_id = ${id} LIMIT 1`)[0]
  if (deal) throw new CrmError("للعميل المحتمل فرص بيعية — احذفها أولاً أو غيّر حالته إلى «خسارة»")
  await sql`DELETE FROM crm_leads WHERE id = ${id}`
}

/** تحويل العميل المحتمل إلى عميل حقيقي (customers type 1 + حساب ذمم) — تُنقل فرصه المفتوحة إلى العميل الجديد */
export async function convertLead(id: number) {
  await ensureCrmTables()
  await ensureCustomerCompatibilityColumns()
  return withTenantTransaction(async () => {
    const lead = (await sql`SELECT * FROM crm_leads WHERE id = ${id} FOR UPDATE`)[0] as any
    if (!lead) throw new CrmError("العميل المحتمل غير موجود")
    if (lead.status === "converted" && lead.account_id) throw new CrmError("تم تحويله إلى عميل سابقاً")
    let hierarchy
    try { hierarchy = await resolveRequiredParentAccount(1, null) } catch (error) {
      if (error instanceof MissingParentAccountError) throw new CrmError("حدد الحساب الأب للعملاء في الحسابات الافتراضية أولاً")
      throw error
    }
    const code = await generateCustomerNumber(1)
    const name = String(lead.company ? `${lead.name} - ${lead.company}` : lead.name).slice(0, 100)
    const accountId = await ensureCustomerAccount({ code, name, fatherId: hierarchy.fatherId, levelNo: hierarchy.levelNo, accountType: resolveAccountType(1) })
    await sql`INSERT INTO customers (customer_code, name, mobile1, email, address, status, type, isDeleted, priceCategory, account_id, registration_date, general_notes)
      VALUES (${code}, ${name}, ${lead.phone || null}, ${lead.email || null}, ${lead.address || null}, 'نشط', 1, false, 1, ${accountId}, CURRENT_DATE, ${"أُنشئ من CRM — عميل محتمل"})`
    await sql`UPDATE crm_leads SET status = 'converted', account_id = ${accountId}, lost_reason_id = NULL, updated_at = NOW() WHERE id = ${id}`
    await sql`UPDATE crm_deals SET account_id = ${accountId}, updated_at = NOW() WHERE lead_id = ${id} AND account_id IS NULL`
    return { account_id: Number(accountId), code, name }
  })
}

// ───────────── الفرص البيعية ─────────────
const DEAL_SELECT = `d.*, st.name AS stage_name, st.color AS stage_color, st.probability, st.kind AS stage_kind,
  src.name AS source_name, lr.name AS lost_reason_name, COALESCE(NULLIF(u.full_name, ''), u.username) AS owner_name,
  l.name AS lead_name, l.phone AS lead_phone, a.code AS account_code, a.name AS account_name,
  COALESCE(a.name, l.name) AS contact_name, COALESCE(c.mobile1, l.phone) AS contact_phone,
  (SELECT MIN(x.due_at) FROM crm_activities x WHERE x.deal_id = d.id AND x.done_at IS NULL) AS next_activity_at,
  (SELECT COUNT(*)::int FROM crm_activities x WHERE x.deal_id = d.id AND x.done_at IS NULL AND x.due_at < NOW()) AS overdue_count
  FROM crm_deals d
  JOIN crm_stages st ON st.id = d.stage_id
  LEFT JOIN crm_lookups src ON src.id = d.source_id
  LEFT JOIN crm_lookups lr ON lr.id = d.lost_reason_id
  LEFT JOIN user_settings u ON u.user_id = d.owner_id
  LEFT JOIN crm_leads l ON l.id = d.lead_id
  LEFT JOIN account_tbl a ON a.id = d.account_id
  LEFT JOIN LATERAL (SELECT mobile1 FROM customers WHERE account_id = d.account_id ORDER BY id LIMIT 1) c ON true`

export async function listDeals(filters: { search?: string; status?: string; owner_id?: number | null; lead_id?: number | null; account_id?: number | null }) {
  await ensureCrmTables()
  const search = text(filters.search, 100)
  const status = ["open", "won", "lost"].includes(String(filters.status)) ? String(filters.status) : filters.status === "all" ? "" : "open"
  return (await sql.unsafe(`SELECT ${DEAL_SELECT}
    WHERE ($1 = '' OR d.title ILIKE $2 OR COALESCE(a.name, l.name, '') ILIKE $2 OR COALESCE(l.phone, '') ILIKE $2)
      AND ($3 = '' OR d.status = $3) AND ($4::int IS NULL OR d.owner_id = $4) AND ($5::int IS NULL OR d.lead_id = $5) AND ($6::int IS NULL OR d.account_id = $6)
    ORDER BY st.sort_order, d.sort_order, d.updated_at DESC LIMIT 3000`,
    [search, `%${search}%`, status, filters.owner_id ?? null, filters.lead_id ?? null, filters.account_id ?? null])) as any[]
}

export async function loadDeal(id: number) {
  await ensureCrmTables()
  const deal = ((await sql.unsafe(`SELECT ${DEAL_SELECT} WHERE d.id = $1`, [id])) as any[])[0]
  if (!deal) throw new CrmError("الفرصة البيعية غير موجودة")
  return { deal, activities: await listActivities({ deal_id: id, scope: "all" }) }
}

async function stageRow(stageId: number | null) {
  const stage = stageId
    ? (await sql`SELECT * FROM crm_stages WHERE id = ${stageId}`)[0] as any
    : (await sql`SELECT * FROM crm_stages WHERE is_active AND kind = 'open' ORDER BY sort_order, id LIMIT 1`)[0] as any
  if (!stage) throw new CrmError("عرّف مراحل الفرص في إعدادات CRM")
  return stage
}

async function logStage(dealId: number, fromName: string | null, toName: string, userId: number) {
  const subject = fromName ? `نُقلت من «${fromName}» إلى «${toName}»` : `أُنشئت في مرحلة «${toName}»`
  await sql`INSERT INTO crm_activities (kind, subject, deal_id, owner_id, created_by, done_at) VALUES ('stage', ${subject}, ${dealId}, ${userId}, ${userId}, NOW())`
}

export async function saveDeal(input: any, userId: number) {
  await ensureCrmTables()
  const id = idOrNull(input.id)
  const title = text(input.title, 200)
  if (!title) throw new CrmError("عنوان الفرصة مطلوب")
  const accountId = idOrNull(input.account_id), leadId = idOrNull(input.lead_id)
  if (!accountId && !leadId) throw new CrmError("اختر العميل أو العميل المحتمل")
  const stage = await stageRow(idOrNull(input.stage_id))
  const values = {
    title, account_id: accountId, lead_id: leadId, stage_id: Number(stage.id), amount: Math.max(0, num(input.amount)), expected_close: dateOrNull(input.expected_close),
    owner_id: idOrNull(input.owner_id) ?? userId, source_id: idOrNull(input.source_id), notes: text(input.notes, 4000) || null,
    lost_reason_id: idOrNull(input.lost_reason_id),
  }
  if (stage.kind === "lost" && !values.lost_reason_id) throw new CrmError("اختر سبب الخسارة")
  const status = stage.kind === "won" ? "won" : stage.kind === "lost" ? "lost" : "open"
  if (status !== "lost") values.lost_reason_id = null
  return withTenantTransaction(async () => {
    if (id) {
      const current = (await sql`SELECT d.stage_id, st.name AS stage_name FROM crm_deals d JOIN crm_stages st ON st.id = d.stage_id WHERE d.id = ${id} FOR UPDATE`)[0] as any
      if (!current) throw new CrmError("الفرصة البيعية غير موجودة")
      const moved = Number(current.stage_id) !== values.stage_id
      await sql`UPDATE crm_deals SET title = ${values.title}, account_id = ${values.account_id}, lead_id = ${values.lead_id}, stage_id = ${values.stage_id},
        amount = ${values.amount}, expected_close = ${values.expected_close}, owner_id = ${values.owner_id}, source_id = ${values.source_id}, notes = ${values.notes},
        lost_reason_id = ${values.lost_reason_id}, status = ${status}, updated_at = NOW(),
        closed_at = CASE WHEN ${status} = 'open' THEN NULL WHEN status = ${status} THEN closed_at ELSE NOW() END,
        stage_changed_at = CASE WHEN ${moved} THEN NOW() ELSE stage_changed_at END
        WHERE id = ${id}`
      if (moved) await logStage(id, current.stage_name, stage.name, userId)
      return { id }
    }
    const row = (await sql`INSERT INTO crm_deals (title, account_id, lead_id, stage_id, amount, expected_close, owner_id, source_id, notes, lost_reason_id, status, closed_at, created_by)
      VALUES (${values.title}, ${values.account_id}, ${values.lead_id}, ${values.stage_id}, ${values.amount}, ${values.expected_close}, ${values.owner_id},
        ${values.source_id}, ${values.notes}, ${values.lost_reason_id}, ${status}, ${status === "open" ? null : new Date().toISOString()}, ${userId}) RETURNING id`)[0] as any
    await logStage(Number(row.id), null, stage.name, userId)
    if (leadId) await sql`UPDATE crm_leads SET status = 'qualified', updated_at = NOW() WHERE id = ${leadId} AND status IN ('new', 'contacted')`
    return { id: Number(row.id) }
  })
}

/** سحب البطاقة في لوحة كانبان: نقل المرحلة (+ سبب الخسارة إن كانت مرحلة خسارة) */
export async function moveDeal(id: number, stageId: number, lostReasonId: number | null, userId: number) {
  await ensureCrmTables()
  const stage = await stageRow(stageId)
  if (stage.kind === "lost" && !lostReasonId) throw new CrmError("اختر سبب الخسارة")
  const status = stage.kind === "won" ? "won" : stage.kind === "lost" ? "lost" : "open"
  return withTenantTransaction(async () => {
    const current = (await sql`SELECT d.stage_id, d.status, st.name AS stage_name FROM crm_deals d JOIN crm_stages st ON st.id = d.stage_id WHERE d.id = ${id} FOR UPDATE`)[0] as any
    if (!current) throw new CrmError("الفرصة البيعية غير موجودة")
    if (Number(current.stage_id) === stageId) return { id }
    await sql`UPDATE crm_deals SET stage_id = ${stageId}, status = ${status}, lost_reason_id = ${status === "lost" ? lostReasonId : null},
      closed_at = CASE WHEN ${status} = 'open' THEN NULL ELSE NOW() END, stage_changed_at = NOW(), updated_at = NOW() WHERE id = ${id}`
    await logStage(id, current.stage_name, stage.name, userId)
    return { id }
  })
}

export async function deleteDeal(id: number) {
  await ensureCrmTables()
  await sql`DELETE FROM crm_deals WHERE id = ${id}`
}

// ───────────── الأنشطة والمتابعات ─────────────
const ACTIVITY_SELECT = `x.*, COALESCE(NULLIF(u.full_name, ''), u.username) AS owner_name, d.title AS deal_title, l.name AS lead_name, a.name AS account_name,
  COALESCE(a.name, l.name, da.name, dl.name) AS contact_name, COALESCE(l.phone, dl.phone) AS contact_phone
  FROM crm_activities x
  LEFT JOIN user_settings u ON u.user_id = x.owner_id
  LEFT JOIN crm_deals d ON d.id = x.deal_id
  LEFT JOIN crm_leads l ON l.id = x.lead_id
  LEFT JOIN account_tbl a ON a.id = x.account_id
  LEFT JOIN account_tbl da ON da.id = d.account_id
  LEFT JOIN crm_leads dl ON dl.id = d.lead_id`

/** scope: open (غير منجزة) | overdue | today | upcoming | done | all — سجل الفرصة/العميل المحتمل يأتي بـ all */
export async function listActivities(filters: { scope?: string; owner_id?: number | null; deal_id?: number | null; lead_id?: number | null; search?: string }) {
  await ensureCrmTables()
  const scope = ["open", "overdue", "today", "upcoming", "done", "all"].includes(String(filters.scope)) ? String(filters.scope) : "open"
  const search = text(filters.search, 100)
  const scopeSql = {
    open: "x.done_at IS NULL", overdue: "x.done_at IS NULL AND x.due_at < NOW()",
    today: "x.done_at IS NULL AND x.due_at::date = CURRENT_DATE", upcoming: "x.done_at IS NULL AND (x.due_at IS NULL OR x.due_at::date > CURRENT_DATE)",
    done: "x.done_at IS NOT NULL AND x.kind <> 'stage'", all: "true",
  }[scope]
  const order = scope === "all" || scope === "done" ? "COALESCE(x.done_at, x.due_at, x.created_at) DESC" : "x.due_at NULLS LAST, x.id"
  return (await sql.unsafe(`SELECT ${ACTIVITY_SELECT}
    WHERE ${scopeSql} AND ($1::int IS NULL OR x.owner_id = $1) AND ($2::int IS NULL OR x.deal_id = $2) AND ($3::int IS NULL OR x.lead_id = $3)
      AND ($4 = '' OR x.subject ILIKE $5 OR COALESCE(d.title, '') ILIKE $5 OR COALESCE(a.name, l.name, da.name, dl.name, '') ILIKE $5)
    ORDER BY ${order} LIMIT 2000`, [filters.owner_id ?? null, filters.deal_id ?? null, filters.lead_id ?? null, search, `%${search}%`])) as any[]
}

export async function saveActivity(input: any, userId: number) {
  await ensureCrmTables()
  const id = idOrNull(input.id)
  const kind = (ACTIVITY_KINDS as readonly string[]).includes(input.kind) ? String(input.kind) : "task"
  const subject = text(input.subject, 250)
  if (!subject) throw new CrmError("عنوان النشاط مطلوب")
  const dealId = idOrNull(input.deal_id), leadId = idOrNull(input.lead_id), accountId = idOrNull(input.account_id)
  const dueAt = stampOrNull(input.due_at)
  if (kind !== "note" && !dueAt) throw new CrmError("حدد موعد النشاط")
  const done = kind === "note" || input.done === true
  const values = { kind, subject, notes: text(input.notes, 4000) || null, result: text(input.result, 2000) || null, due_at: dueAt, owner_id: idOrNull(input.owner_id) ?? userId }
  if (id) {
    const current = (await sql`SELECT kind FROM crm_activities WHERE id = ${id}`)[0] as any
    if (!current) throw new CrmError("النشاط غير موجود")
    if (current.kind === "stage") throw new CrmError("سجل تغيير المرحلة لا يُعدّل")
    await sql`UPDATE crm_activities SET kind = ${values.kind}, subject = ${values.subject}, notes = ${values.notes}, result = ${values.result}, due_at = ${values.due_at},
      owner_id = ${values.owner_id}, done_at = CASE WHEN ${done} THEN COALESCE(done_at, NOW()) ELSE NULL END WHERE id = ${id}`
    return { id }
  }
  const row = (await sql`INSERT INTO crm_activities (kind, subject, notes, result, due_at, owner_id, deal_id, lead_id, account_id, created_by, done_at)
    VALUES (${values.kind}, ${values.subject}, ${values.notes}, ${values.result}, ${values.due_at}, ${values.owner_id}, ${dealId}, ${leadId}, ${accountId}, ${userId},
      ${done ? new Date().toISOString() : null}) RETURNING id`)[0] as any
  // أول تواصل مع عميل محتمل جديد ⇐ «تم التواصل»
  if (leadId && done) await sql`UPDATE crm_leads SET status = 'contacted', updated_at = NOW() WHERE id = ${leadId} AND status = 'new'`
  return { id: Number(row.id) }
}

export async function setActivityDone(id: number, done: boolean, result: string | null) {
  await ensureCrmTables()
  const row = (await sql`UPDATE crm_activities SET done_at = ${done ? new Date().toISOString() : null}, result = COALESCE(${result}, result)
    WHERE id = ${id} AND kind <> 'stage' RETURNING lead_id`)[0] as any
  if (!row) throw new CrmError("النشاط غير موجود")
  if (done && row.lead_id) await sql`UPDATE crm_leads SET status = 'contacted', updated_at = NOW() WHERE id = ${row.lead_id} AND status = 'new'`
}

export async function deleteActivity(id: number) {
  await ensureCrmTables()
  await sql`DELETE FROM crm_activities WHERE id = ${id} AND kind <> 'stage'`
}

// ───────────── اللوحة ─────────────
export async function crmDashboard(ownerId: number | null) {
  await ensureCrmTables()
  const owner = ownerId ?? null
  const [kpi, funnel, sources, owners, trend, lostReasons] = await Promise.all([
    sql.unsafe(`SELECT
      (SELECT COUNT(*)::int FROM crm_deals WHERE status = 'open' AND ($1::int IS NULL OR owner_id = $1)) AS open_deals,
      (SELECT COALESCE(SUM(amount), 0) FROM crm_deals WHERE status = 'open' AND ($1::int IS NULL OR owner_id = $1)) AS open_value,
      (SELECT COALESCE(SUM(d.amount * st.probability / 100.0), 0) FROM crm_deals d JOIN crm_stages st ON st.id = d.stage_id WHERE d.status = 'open' AND ($1::int IS NULL OR d.owner_id = $1)) AS weighted_value,
      (SELECT COUNT(*)::int FROM crm_deals WHERE status = 'won' AND closed_at >= date_trunc('month', NOW()) AND ($1::int IS NULL OR owner_id = $1)) AS won_month,
      (SELECT COALESCE(SUM(amount), 0) FROM crm_deals WHERE status = 'won' AND closed_at >= date_trunc('month', NOW()) AND ($1::int IS NULL OR owner_id = $1)) AS won_month_value,
      (SELECT COUNT(*)::int FROM crm_deals WHERE status = 'won' AND closed_at >= NOW() - INTERVAL '90 days' AND ($1::int IS NULL OR owner_id = $1)) AS won_90,
      (SELECT COUNT(*)::int FROM crm_deals WHERE status = 'lost' AND closed_at >= NOW() - INTERVAL '90 days' AND ($1::int IS NULL OR owner_id = $1)) AS lost_90,
      (SELECT COUNT(*)::int FROM crm_leads WHERE created_at >= date_trunc('month', NOW()) AND ($1::int IS NULL OR owner_id = $1)) AS new_leads_month,
      (SELECT COUNT(*)::int FROM crm_activities WHERE done_at IS NULL AND due_at < NOW() AND ($1::int IS NULL OR owner_id = $1)) AS overdue_activities,
      (SELECT COUNT(*)::int FROM crm_activities WHERE done_at IS NULL AND due_at::date = CURRENT_DATE AND ($1::int IS NULL OR owner_id = $1)) AS today_activities`, [owner]),
    sql.unsafe(`SELECT st.id, st.name, st.color, st.kind, COUNT(d.id)::int AS deals, COALESCE(SUM(d.amount), 0) AS value
      FROM crm_stages st LEFT JOIN crm_deals d ON d.stage_id = st.id AND ($1::int IS NULL OR d.owner_id = $1)
        AND (st.kind = 'open' OR d.closed_at >= NOW() - INTERVAL '90 days')
      WHERE st.is_active GROUP BY st.id ORDER BY st.sort_order, st.id`, [owner]),
    sql.unsafe(`SELECT COALESCE(s.name, 'غير محدد') AS name, COUNT(l.id)::int AS leads, COUNT(l.id) FILTER (WHERE l.status = 'converted')::int AS converted
      FROM crm_leads l LEFT JOIN crm_lookups s ON s.id = l.source_id WHERE l.created_at >= NOW() - INTERVAL '180 days' AND ($1::int IS NULL OR l.owner_id = $1)
      GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, [owner]),
    sql.unsafe(`SELECT COALESCE(NULLIF(u.full_name, ''), u.username, '-') AS name, COUNT(*) FILTER (WHERE d.status = 'open')::int AS open_deals,
        COUNT(*) FILTER (WHERE d.status = 'won' AND d.closed_at >= date_trunc('month', NOW()))::int AS won_month,
        COALESCE(SUM(d.amount) FILTER (WHERE d.status = 'won' AND d.closed_at >= date_trunc('month', NOW())), 0) AS won_value
      FROM crm_deals d LEFT JOIN user_settings u ON u.user_id = d.owner_id WHERE ($1::int IS NULL OR d.owner_id = $1)
      GROUP BY 1 ORDER BY won_value DESC, open_deals DESC LIMIT 10`, [owner]),
    sql.unsafe(`SELECT to_char(m, 'YYYY-MM') AS month,
        (SELECT COALESCE(SUM(amount), 0) FROM crm_deals WHERE status = 'won' AND date_trunc('month', closed_at) = m AND ($1::int IS NULL OR owner_id = $1)) AS won_value,
        (SELECT COUNT(*)::int FROM crm_leads WHERE date_trunc('month', created_at) = m AND ($1::int IS NULL OR owner_id = $1)) AS leads
      FROM generate_series(date_trunc('month', NOW()) - INTERVAL '5 months', date_trunc('month', NOW()), INTERVAL '1 month') m ORDER BY m`, [owner]),
    sql.unsafe(`SELECT r.name, COUNT(*)::int AS deals FROM crm_deals d JOIN crm_lookups r ON r.id = d.lost_reason_id
      WHERE d.status = 'lost' AND d.closed_at >= NOW() - INTERVAL '180 days' AND ($1::int IS NULL OR d.owner_id = $1) GROUP BY 1 ORDER BY 2 DESC LIMIT 6`, [owner]),
  ])
  return { kpi: (kpi as any[])[0] || {}, funnel, sources, owners, trend, lost_reasons: lostReasons }
}
