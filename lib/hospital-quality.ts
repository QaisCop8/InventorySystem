import sql, { withTenantTransaction } from "@/lib/database"
import { ensureHospitalTables, getHospitalSettings, HospitalError, idOrNull, isoDate, nextNo, today, text } from "@/lib/hospitals"

// المرحلة D2: مؤشرات الجودة، بلاغات السلامة والشكاوى (ثقافة الإبلاغ دون لوم)، الموافقات المستنيرة بالتوقيع على الشاشة.

const round = (value: unknown, digits = 1) => (value == null || !Number.isFinite(Number(value)) ? null : Math.round(Number(value) * 10 ** digits) / 10 ** digits)
const rate = (part: unknown, whole: unknown) => (Number(whole) > 0 ? round((100 * Number(part)) / Number(whole), 1) : null)

// ------------------------------------------------------------------
// مؤشرات الجودة لفترة [from, to] (شاملة)
// ------------------------------------------------------------------
export async function qualityKpis(fromInput: string | null, toInput: string | null) {
  await ensureHospitalTables()
  const to = isoDate(toInput) || today()
  const from = isoDate(fromInput) || `${to.slice(0, 8)}01`
  if (from > to) throw new HospitalError("تاريخ البداية بعد تاريخ النهاية")
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > 731) throw new HospitalError("الفترة لا تتجاوز سنتين")
  // الفترة نصف مفتوحة [$1, $2 + 1 يوم)
  const p = [from, to]
  const F = `$1::date`, T = `($2::date + 1)`
  const one = async (query: string) => ((await sql.unsafe(query, p)) as any[])[0] || {}

  const inpatient = await one(`SELECT
      (SELECT COUNT(*)::int FROM hos_admissions WHERE admitted_at >= ${F} AND admitted_at < ${T} AND status <> 'cancelled') AS admissions,
      (SELECT COUNT(*)::int FROM hos_admissions WHERE discharged_at >= ${F} AND discharged_at < ${T}) AS discharges,
      (SELECT ROUND(AVG(EXTRACT(EPOCH FROM discharged_at - admitted_at) / 86400)::numeric, 2)::float FROM hos_admissions WHERE discharged_at >= ${F} AND discharged_at < ${T}) AS alos_days,
      (SELECT COUNT(*)::int FROM hos_admissions WHERE discharged_at >= ${F} AND discharged_at < ${T} AND discharge_type = 'death') AS deaths,
      (SELECT COUNT(*)::int FROM hos_admissions WHERE discharged_at >= ${F} AND discharged_at < ${T} AND discharge_type = 'against_advice') AS dama,
      (SELECT COUNT(*)::int FROM hos_admissions a WHERE a.discharged_at >= ${F} AND a.discharged_at < ${T} AND a.discharge_type <> 'death'
        AND EXISTS (SELECT 1 FROM hos_admissions b WHERE b.patient_id = a.patient_id AND b.id <> a.id AND b.status <> 'cancelled'
          AND b.admitted_at > a.discharged_at AND b.admitted_at <= a.discharged_at + interval '30 days')) AS readmissions_30d,
      (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM LEAST(COALESCE(to_at, now()), ${T}) - GREATEST(from_at, ${F})) / 86400), 0)::float
        FROM hos_bed_moves WHERE from_at < ${T} AND COALESCE(to_at, now()) > ${F}) AS occupied_bed_days,
      (SELECT COUNT(*)::int FROM hos_beds WHERE is_active) AS beds,
      GREATEST(EXTRACT(EPOCH FROM LEAST(${T}::timestamptz, now()) - ${F}::timestamptz) / 86400, 0)::float AS period_days`)
  const available = Number(inpatient.beds) * Number(inpatient.period_days)
  inpatient.bed_occupancy = available > 0 ? round((100 * Number(inpatient.occupied_bed_days)) / available, 1) : null
  inpatient.mortality_rate = rate(inpatient.deaths, inpatient.discharges)
  inpatient.readmission_rate = rate(inpatient.readmissions_30d, inpatient.discharges)
  inpatient.dama_rate = rate(inpatient.dama, inpatient.discharges)

  const outpatient = await one(`SELECT
      (SELECT COUNT(*)::int FROM hos_visits WHERE kind = 'outpatient' AND visit_date >= ${F} AND visit_date < ${T} AND status <> 'cancelled') AS visits,
      (SELECT COUNT(*)::int FROM hos_appointments WHERE appt_date >= ${F} AND appt_date < ${T} AND status <> 'cancelled') AS appointments,
      (SELECT COUNT(*)::int FROM hos_appointments WHERE appt_date >= ${F} AND appt_date < ${T} AND status = 'no_show') AS no_shows,
      (SELECT ROUND(AVG(EXTRACT(EPOCH FROM started_at - created_at) / 60)::numeric, 1)::float FROM hos_visits
        WHERE kind = 'outpatient' AND visit_date >= ${F} AND visit_date < ${T} AND started_at IS NOT NULL) AS wait_min,
      (SELECT COUNT(*)::int FROM hos_visits WHERE kind = 'outpatient' AND visit_date >= ${F} AND visit_date < ${T} AND status = 'cancelled') AS cancelled`)
  outpatient.no_show_rate = rate(outpatient.no_shows, outpatient.appointments)

  const emergency = await one(`SELECT COUNT(*)::int AS visits,
      ROUND(AVG(EXTRACT(EPOCH FROM t.triaged_at - v.created_at) / 60)::numeric, 1)::float AS door_to_triage,
      ROUND(AVG(EXTRACT(EPOCH FROM t.seen_at - v.created_at) / 60)::numeric, 1)::float AS door_to_doctor,
      COUNT(*) FILTER (WHERE v.status = 'cancelled' AND t.seen_at IS NULL)::int AS left_without_seen,
      COUNT(*) FILTER (WHERE t.visit_id IS NULL AND v.status <> 'cancelled')::int AS not_triaged,
      ROUND(100.0 * COUNT(*) FILTER (WHERE t.seen_at IS NOT NULL AND t.seen_at - t.triaged_at <= make_interval(mins =>
        CASE t.esi WHEN 1 THEN 0 WHEN 2 THEN 10 WHEN 3 THEN 30 WHEN 4 THEN 60 ELSE 120 END))
        / NULLIF(COUNT(*) FILTER (WHERE t.seen_at IS NOT NULL), 0), 1)::float AS within_target
    FROM hos_visits v LEFT JOIN hos_triage t ON t.visit_id = v.id WHERE v.kind = 'emergency' AND v.visit_date >= ${F} AND v.visit_date < ${T}`)

  const lab = await one(`SELECT COUNT(*)::int AS orders,
      ROUND(AVG(EXTRACT(EPOCH FROM completed_at - ordered_at) / 60)::numeric, 0)::float AS tat_min,
      ROUND(AVG(EXTRACT(EPOCH FROM completed_at - ordered_at) / 60) FILTER (WHERE priority IN ('urgent', 'stat'))::numeric, 0)::float AS urgent_tat_min,
      ROUND(100.0 * COUNT(*) FILTER (WHERE priority IN ('urgent', 'stat') AND completed_at - ordered_at <= interval '1 hour')
        / NULLIF(COUNT(*) FILTER (WHERE priority IN ('urgent', 'stat') AND completed_at IS NOT NULL), 0), 1)::float AS urgent_within_1h
    FROM hos_lab_orders WHERE ordered_at >= ${F} AND ordered_at < ${T} AND status <> 'cancelled'`)
  const radiology = await one(`SELECT COUNT(*)::int AS orders, ROUND(AVG(EXTRACT(EPOCH FROM reported_at - ordered_at) / 60)::numeric, 0)::float AS tat_min
    FROM hos_radiology_orders WHERE ordered_at >= ${F} AND ordered_at < ${T} AND status <> 'cancelled'`)
  const surgery = await one(`SELECT COUNT(*)::int AS scheduled, COUNT(*) FILTER (WHERE status = 'done')::int AS done, COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
    FROM hos_surgeries WHERE surg_date >= ${F} AND surg_date < ${T}`)
  surgery.cancel_rate = rate(surgery.cancelled, surgery.scheduled)

  const safety = await one(`SELECT COUNT(*) FILTER (WHERE kind = 'incident')::int AS incidents, COUNT(*) FILTER (WHERE kind = 'near_miss')::int AS near_misses,
      COUNT(*) FILTER (WHERE kind = 'incident' AND category = 'fall')::int AS falls, COUNT(*) FILTER (WHERE kind IN ('incident', 'near_miss') AND category = 'medication')::int AS medication,
      COUNT(*) FILTER (WHERE kind = 'complaint')::int AS complaints, COUNT(*) FILTER (WHERE kind = 'compliment')::int AS compliments,
      (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM LEAST(COALESCE(discharged_at, now()), ${T}) - GREATEST(admitted_at, ${F})) / 86400), 0)::float
        FROM hos_admissions WHERE status <> 'cancelled' AND admitted_at < ${T} AND COALESCE(discharged_at, now()) > ${F}) AS patient_days
    FROM hos_incidents WHERE occurred_at >= ${F} AND occurred_at < ${T}`)
  safety.patient_days = round(safety.patient_days, 1)
  safety.incidents_per_1000 = Number(safety.patient_days) > 0 ? round((1000 * Number(safety.incidents)) / Number(safety.patient_days), 2) : null
  safety.falls_per_1000 = Number(safety.patient_days) > 0 ? round((1000 * Number(safety.falls)) / Number(safety.patient_days), 2) : null

  const experience = await one(`SELECT
      (SELECT COUNT(*)::int FROM hos_survey_invites WHERE created_at >= ${F} AND created_at < ${T}) AS invited,
      (SELECT COUNT(*)::int FROM hos_survey_invites WHERE created_at >= ${F} AND created_at < ${T} AND answered_at IS NOT NULL) AS answered,
      (SELECT ROUND(100.0 * (COUNT(*) FILTER (WHERE a.value_num >= 9) - COUNT(*) FILTER (WHERE a.value_num <= 6)) / NULLIF(COUNT(*), 0))::int
        FROM hos_survey_answers a JOIN hos_survey_questions q ON q.id = a.question_id JOIN hos_survey_invites i ON i.id = a.invite_id
        WHERE q.kind = 'nps' AND i.created_at >= ${F} AND i.created_at < ${T}) AS nps,
      (SELECT COUNT(*)::int FROM hos_waiting_list WHERE status IN ('waiting', 'scheduled') AND target_date < CURRENT_DATE) AS waiting_breaches`)
  experience.response_rate = rate(experience.answered, experience.invited)

  const trend = await sql.unsafe(`
    SELECT to_char(m, 'YYYY-MM') AS month,
      (SELECT COUNT(*)::int FROM hos_visits WHERE visit_date >= m AND visit_date < m + interval '1 month' AND status <> 'cancelled' AND kind = 'outpatient') AS outpatient,
      (SELECT COUNT(*)::int FROM hos_visits WHERE visit_date >= m AND visit_date < m + interval '1 month' AND status <> 'cancelled' AND kind = 'emergency') AS emergency,
      (SELECT COUNT(*)::int FROM hos_admissions WHERE admitted_at >= m AND admitted_at < m + interval '1 month' AND status <> 'cancelled') AS admissions,
      (SELECT COUNT(*)::int FROM hos_incidents WHERE occurred_at >= m AND occurred_at < m + interval '1 month' AND kind IN ('incident', 'near_miss')) AS incidents
    FROM generate_series(date_trunc('month', $1::date) - interval '11 months', date_trunc('month', $1::date), interval '1 month') m ORDER BY m`, [to])
  return { from, to, inpatient, outpatient, emergency, lab, radiology, surgery, safety, experience, trend }
}

// ------------------------------------------------------------------
// بلاغات السلامة والشكاوى
// ------------------------------------------------------------------
export const INCIDENT_KINDS = ["incident", "near_miss", "complaint", "suggestion", "compliment"]
export const INCIDENT_CATEGORIES = ["medication", "fall", "infection", "procedure", "equipment", "behavior", "documentation", "service", "billing", "other"]
const INCIDENT_STATUS = ["reported", "investigating", "action", "closed"]
const scale = (value: unknown, label: string) => {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new HospitalError(`${label} من 1 إلى 5`)
  return n
}

export async function reportIncident(input: any, userId: string) {
  await ensureHospitalTables()
  if (!INCIDENT_KINDS.includes(input.kind)) throw new HospitalError("اختر نوع البلاغ")
  const category = INCIDENT_CATEGORIES.includes(input.category) ? String(input.category) : "other"
  const description = text(input.description, 4000)
  if (!description) throw new HospitalError("صف ما حدث")
  if (description.length < 10) throw new HospitalError("الوصف قصير جداً")
  const severity = scale(input.severity ?? 1, "الشدة"), likelihood = scale(input.likelihood ?? 1, "الاحتمال")
  const occurred = input.occurred_at ? new Date(String(input.occurred_at)) : new Date()
  if (Number.isNaN(occurred.getTime())) throw new HospitalError("وقت الحدث غير صحيح")
  if (occurred.getTime() > Date.now() + 5 * 60000) throw new HospitalError("وقت الحدث في المستقبل")
  const patientId = idOrNull(input.patient_id)
  const anonymous = input.anonymous === true
  return withTenantTransaction(async () => {
    let admissionId: number | null = null
    if (patientId) {
      const [adm] = (await sql`SELECT id FROM hos_admissions WHERE patient_id = ${patientId} AND status = 'admitted'`) as any[]
      admissionId = adm ? Number(adm.id) : null
    }
    const no = await nextNo("incident", "IR")
    // البلاغ المجهول لا يحفظ هوية المبلّغ إطلاقاً
    const [row] = (await sql`
      INSERT INTO hos_incidents (inc_no, kind, category, severity, likelihood, occurred_at, department_id, location, patient_id, admission_id,
        description, immediate_action, anonymous, reported_by, contact_name, contact_phone)
      VALUES (${no}, ${input.kind}, ${category}, ${severity}, ${likelihood}, ${occurred}, ${idOrNull(input.department_id)}, ${text(input.location, 120) || null},
        ${patientId}, ${admissionId}, ${description}, ${text(input.immediate_action, 1000) || null}, ${anonymous}, ${anonymous ? null : userId},
        ${text(input.contact_name, 120) || null}, ${text(input.contact_phone, 30) || null}) RETURNING id
    `) as any[]
    return { id: Number(row.id), inc_no: no }
  })
}

const INCIDENT_SELECT = `
  SELECT i.*, i.severity * i.likelihood AS risk_score, d.name AS department_name, p.full_name AS patient_name, p.mrn,
    u.full_name AS reported_by_name, inv.full_name AS investigator_name,
    (SELECT COUNT(*)::int FROM hos_incident_actions a WHERE a.incident_id = i.id AND a.status = 'open') AS open_actions
  FROM hos_incidents i LEFT JOIN hos_departments d ON d.id = i.department_id LEFT JOIN hos_patients p ON p.id = i.patient_id
  LEFT JOIN user_settings u ON u.user_id::text = i.reported_by LEFT JOIN user_settings inv ON inv.user_id::text = i.investigator_user`

/** غير مسؤول الجودة يرى بلاغاته أو ما كُلّف بالتحقيق فيه فقط */
export async function listIncidents(filters: Record<string, string | null>, userId: string, manager: boolean) {
  await ensureHospitalTables()
  const status = filters.status || null, kind = filters.kind || null, category = filters.category || null
  const from = isoDate(filters.from), to = isoDate(filters.to)
  const rows = await sql.unsafe(`${INCIDENT_SELECT}
    WHERE ($1 OR i.reported_by = $2 OR i.investigator_user = $2)
      AND (($3::text IS NULL AND i.status <> 'closed') OR $3 = 'all' OR i.status = $3)
      AND ($4::text IS NULL OR i.kind = $4) AND ($5::text IS NULL OR i.category = $5)
      AND ($6::date IS NULL OR i.occurred_at >= $6::date) AND ($7::date IS NULL OR i.occurred_at < $7::date + 1)
    ORDER BY i.severity * i.likelihood DESC, i.occurred_at DESC LIMIT 500`, [manager, userId, status, kind, category, from, to])
  let stats = null, users: unknown = []
  if (manager) {
    const [byKind, byCategory, matrix, counts] = await Promise.all([
      sql`SELECT kind, COUNT(*)::int AS n FROM hos_incidents WHERE occurred_at > now() - interval '90 days' GROUP BY kind`,
      sql`SELECT category, COUNT(*)::int AS n FROM hos_incidents WHERE kind IN ('incident', 'near_miss') AND occurred_at > now() - interval '90 days' GROUP BY category ORDER BY n DESC`,
      // مصفوفة المخاطر: الشدة × الاحتمال للبلاغات المفتوحة
      sql`SELECT severity, likelihood, COUNT(*)::int AS n FROM hos_incidents WHERE status <> 'closed' AND kind IN ('incident', 'near_miss') GROUP BY severity, likelihood`,
      sql`SELECT (SELECT COUNT(*)::int FROM hos_incidents WHERE status <> 'closed') AS open,
        (SELECT COUNT(*)::int FROM hos_incident_actions WHERE status = 'open' AND due_date < CURRENT_DATE) AS overdue_actions`,
    ])
    stats = { by_kind: byKind, by_category: byCategory, matrix, ...(counts as any[])[0] }
    users = await sql`SELECT user_id::text AS id, COALESCE(NULLIF(full_name, ''), username, email) AS name FROM user_settings WHERE is_active ORDER BY 2`
  }
  return { rows, stats, users }
}

export async function loadIncident(id: number, userId: string, manager: boolean) {
  await ensureHospitalTables()
  const [incident] = (await sql.unsafe(`${INCIDENT_SELECT} WHERE i.id = $1`, [id])) as any[]
  if (!incident) throw new HospitalError("البلاغ غير موجود")
  if (!manager && incident.reported_by !== userId && incident.investigator_user !== userId) throw new HospitalError("لا تملك صلاحية عرض هذا البلاغ")
  const [actions, notes] = await Promise.all([
    sql`SELECT a.*, (a.status = 'open' AND a.due_date < CURRENT_DATE) AS overdue FROM hos_incident_actions a WHERE a.incident_id = ${id} ORDER BY a.id`,
    sql`SELECT n.*, u.full_name AS user_name FROM hos_incident_notes n LEFT JOIN user_settings u ON u.user_id::text = n.created_by WHERE n.incident_id = ${id} ORDER BY n.created_at`,
  ])
  return { incident, actions, notes }
}

/** مسؤول الجودة: الحالة والتصنيف والشدة والمحقق والسبب الجذري. الإغلاق: لا إجراءات مفتوحة، والحادث المتوسط فما فوق يحتاج سبباً جذرياً */
export async function updateIncident(id: number, input: any, userId: string) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    const [cur] = (await sql`SELECT kind, status, severity, likelihood, category, root_cause, investigator_user, outcome FROM hos_incidents WHERE id = ${id} FOR UPDATE`) as any[]
    if (!cur) throw new HospitalError("البلاغ غير موجود")
    const status = INCIDENT_STATUS.includes(input.status) ? String(input.status) : cur.status
    if (cur.status === "closed" && status !== "investigating") throw new HospitalError("البلاغ مغلق — أعد فتحه (قيد التحقيق) أولاً")
    if (input.category != null && !INCIDENT_CATEGORIES.includes(input.category)) throw new HospitalError("تصنيف غير صحيح")
    const severity = input.severity == null ? Number(cur.severity) : scale(input.severity, "الشدة")
    const likelihood = input.likelihood == null ? Number(cur.likelihood) : scale(input.likelihood, "الاحتمال")
    const rootCause = input.root_cause === undefined ? cur.root_cause : text(input.root_cause, 4000) || null
    if (status === "closed") {
      if (["incident", "near_miss"].includes(cur.kind) && severity >= 3 && !rootCause) throw new HospitalError("اكتب السبب الجذري قبل إغلاق حادث متوسط الشدة فما فوق")
      const [open] = (await sql`SELECT 1 FROM hos_incident_actions WHERE incident_id = ${id} AND status = 'open' LIMIT 1`) as any[]
      if (open) throw new HospitalError("توجد إجراءات تصحيحية مفتوحة")
    }
    const investigator = input.investigator_user === undefined ? cur.investigator_user : text(input.investigator_user, 80) || null
    const outcome = input.outcome === undefined ? cur.outcome : text(input.outcome, 1000) || null
    await sql`
      UPDATE hos_incidents SET status = ${status}, category = ${input.category ?? cur.category}, severity = ${severity}, likelihood = ${likelihood},
        investigator_user = ${investigator}, root_cause = ${rootCause}, outcome = ${outcome},
        closed_at = ${status === "closed" ? new Date() : null}, closed_by = ${status === "closed" ? userId : null}
      WHERE id = ${id}`
  })
}

export async function addIncidentAction(id: number, input: any, userId: string) {
  await ensureHospitalTables()
  const action = text(input.action, 500)
  if (!action) throw new HospitalError("اكتب الإجراء التصحيحي")
  const due = isoDate(input.due_date)
  const [inc] = (await sql`SELECT status FROM hos_incidents WHERE id = ${id}`) as any[]
  if (!inc) throw new HospitalError("البلاغ غير موجود")
  if (inc.status === "closed") throw new HospitalError("البلاغ مغلق")
  await sql`INSERT INTO hos_incident_actions (incident_id, action, owner, due_date, created_by) VALUES (${id}, ${action}, ${text(input.owner, 120) || null}, ${due}, ${userId})`
  await sql`UPDATE hos_incidents SET status = 'action' WHERE id = ${id} AND status IN ('reported', 'investigating')`
}

export async function completeIncidentAction(actionId: number) {
  await ensureHospitalTables()
  const [row] = (await sql`UPDATE hos_incident_actions SET status = 'done', done_at = now() WHERE id = ${actionId} AND status = 'open' RETURNING id`) as any[]
  if (!row) throw new HospitalError("الإجراء غير موجود أو منجز")
}

export async function addIncidentNote(id: number, note: string, userId: string, manager: boolean) {
  await loadIncident(id, userId, manager)
  const value = text(note, 2000)
  if (!value) throw new HospitalError("اكتب الملاحظة")
  await sql`INSERT INTO hos_incident_notes (incident_id, note, created_by) VALUES (${id}, ${value}, ${userId})`
}

// ------------------------------------------------------------------
// الموافقات المستنيرة
// ------------------------------------------------------------------
const RELATIONS = ["self", "parent", "spouse", "child", "sibling", "guardian", "other"]

async function renderConsent(templateId: number, patientId: number, doctorId: number | null, procedure: string) {
  const [tpl] = (await sql`SELECT body, is_active FROM hos_consent_templates WHERE id = ${templateId}`) as any[]
  if (!tpl?.is_active) throw new HospitalError("نموذج الموافقة غير موجود أو موقوف")
  const [p] = (await sql`SELECT full_name, mrn, deceased_at FROM hos_patients WHERE id = ${patientId}`) as any[]
  if (!p) throw new HospitalError("المريض غير موجود")
  const [doctor] = doctorId ? ((await sql`SELECT name FROM hos_doctors WHERE id = ${doctorId}`) as any[]) : [null]
  const settings = await getHospitalSettings()
  if (String(tpl.body).includes("{procedure}") && !procedure) throw new HospitalError("اكتب الإجراء/العملية موضوع الموافقة")
  const values: Record<string, string> = {
    patient: p.full_name, mrn: p.mrn, doctor: doctor?.name || "المعالج", procedure, date: today(), hospital: settings.hospital_name || "المستشفى",
  }
  return String(tpl.body).replace(/\{(patient|mrn|doctor|procedure|date|hospital)\}/g, (_, key: string) => values[key])
}

export async function previewConsent(input: any) {
  await ensureHospitalTables()
  const templateId = idOrNull(input.template_id), patientId = idOrNull(input.patient_id)
  if (!templateId) throw new HospitalError("اختر نموذج الموافقة")
  if (!patientId) throw new HospitalError("اختر المريض")
  return { body: await renderConsent(templateId, patientId, idOrNull(input.doctor_id), text(input.procedure_text, 500)) }
}

/** التوقيع صورة PNG مرسومة على الشاشة؛ يُرفض أي محتوى آخر ويُحدّ الحجم */
function signatureValue(value: unknown, label: string) {
  const raw = String(value ?? "")
  if (!raw) return null
  const prefix = "data:image/png;base64,"
  if (!raw.startsWith(prefix) || raw.length > 400_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw.slice(prefix.length))) throw new HospitalError(`${label} غير صالح`)
  return raw
}

export async function signConsent(input: any, userId: string) {
  await ensureHospitalTables()
  const templateId = idOrNull(input.template_id), patientId = idOrNull(input.patient_id)
  if (!templateId) throw new HospitalError("اختر نموذج الموافقة")
  if (!patientId) throw new HospitalError("اختر المريض")
  const signer = text(input.signer_name, 150)
  if (!signer) throw new HospitalError("اكتب اسم الموقّع")
  const relation = RELATIONS.includes(input.signer_relation) ? String(input.signer_relation) : "self"
  const signature = signatureValue(input.signature, "توقيع المريض")
  if (!signature) throw new HospitalError("توقيع المريض/الموقّع مطلوب")
  const witnessSig = signatureValue(input.witness_signature, "توقيع الشاهد")
  const witness = text(input.witness_name, 150) || null
  const visitId = idOrNull(input.visit_id), surgeryId = idOrNull(input.surgery_id), doctorId = idOrNull(input.doctor_id)
  let admissionId = idOrNull(input.admission_id)
    const procedure = text(input.procedure_text, 500)
  return withTenantTransaction(async () => {
    const [tpl] = (await sql`SELECT requires_witness FROM hos_consent_templates WHERE id = ${templateId}`) as any[]
    if (tpl?.requires_witness && (!witness || !witnessSig)) throw new HospitalError("هذا النموذج يحتاج اسم الشاهد وتوقيعه")
    // الارتباط بزيارة/إدخال/عملية يجب أن يخص المريض نفسه
    const owns = async (table: string, id: number | null, message: string) => {
      if (!id) return
      const [row] = (await sql.unsafe(`SELECT 1 FROM ${table} WHERE id = $1 AND patient_id = $2`, [id, patientId])) as any[]
      if (!row) throw new HospitalError(message)
    }
    await owns("hos_visits", visitId, "الزيارة لا تخص هذا المريض")
    await owns("hos_admissions", admissionId, "الإدخال لا يخص هذا المريض")
    await owns("hos_surgeries", surgeryId, "العملية لا تخص هذا المريض")
    // المنوَّم حالياً: تُربط الموافقة بإدخاله تلقائياً
    if (!admissionId) {
      const [adm] = (await sql`SELECT id FROM hos_admissions WHERE patient_id = ${patientId} AND status = 'admitted'`) as any[]
      admissionId = adm ? Number(adm.id) : null
    }
    const body = await renderConsent(templateId, patientId, doctorId, procedure)
    const no = await nextNo("consent", "CN")
    const [row] = (await sql`
      INSERT INTO hos_consents (consent_no, template_id, patient_id, visit_id, admission_id, surgery_id, doctor_id, procedure_text, body,
        signer_name, signer_relation, signature, witness_name, witness_signature, created_by)
      VALUES (${no}, ${templateId}, ${patientId}, ${visitId}, ${admissionId}, ${surgeryId}, ${doctorId}, ${procedure || null}, ${body},
        ${signer}, ${relation}, ${signature}, ${witness}, ${witnessSig}, ${userId}) RETURNING id
    `) as any[]
    return { id: Number(row.id), consent_no: no }
  })
}

export async function listConsents(filters: { patientId?: number | null; surgeryId?: number | null; admissionId?: number | null; from?: string | null; to?: string | null }) {
  await ensureHospitalTables()
  const from = isoDate(filters.from), to = isoDate(filters.to)
  return sql`
    SELECT c.id, c.consent_no, c.status, c.signed_at, c.signer_name, c.signer_relation, c.procedure_text, c.revoked_at, c.revoke_reason, c.witness_name,
      c.admission_id, c.surgery_id, t.code AS template_code, t.name AS template_name, d.name AS doctor_name, p.full_name AS patient_name, p.mrn
    FROM hos_consents c JOIN hos_consent_templates t ON t.id = c.template_id JOIN hos_patients p ON p.id = c.patient_id LEFT JOIN hos_doctors d ON d.id = c.doctor_id
    WHERE (${filters.patientId || null}::int IS NULL OR c.patient_id = ${filters.patientId || null})
      AND (${filters.surgeryId || null}::int IS NULL OR c.surgery_id = ${filters.surgeryId || null})
      AND (${filters.admissionId || null}::int IS NULL OR c.admission_id = ${filters.admissionId || null})
      AND (${from}::date IS NULL OR c.signed_at >= ${from}::date) AND (${to}::date IS NULL OR c.signed_at < ${to}::date + 1)
    ORDER BY c.signed_at DESC LIMIT 1000
  `
}

export async function loadConsent(id: number) {
  await ensureHospitalTables()
  const [row] = (await sql`
    SELECT c.*, t.name AS template_name, t.code AS template_code, p.full_name AS patient_name, p.mrn, p.national_id,
      date_part('year', age(p.birth_date))::int AS age, d.name AS doctor_name, u.full_name AS created_by_name
    FROM hos_consents c JOIN hos_consent_templates t ON t.id = c.template_id JOIN hos_patients p ON p.id = c.patient_id
    LEFT JOIN hos_doctors d ON d.id = c.doctor_id LEFT JOIN user_settings u ON u.user_id::text = c.created_by WHERE c.id = ${id}
  `) as any[]
  if (!row) throw new HospitalError("الموافقة غير موجودة")
  const settings = await getHospitalSettings()
  return { ...row, hospital_name: settings.hospital_name }
}

export async function revokeConsent(id: number, reason: string) {
  await ensureHospitalTables()
  const value = text(reason, 300)
  if (!value) throw new HospitalError("اكتب سبب سحب الموافقة")
  const [row] = (await sql`UPDATE hos_consents SET status = 'revoked', revoked_at = now(), revoke_reason = ${value} WHERE id = ${id} AND status = 'signed' RETURNING id`) as any[]
  if (!row) throw new HospitalError("الموافقة غير موجودة أو مسحوبة")
}
