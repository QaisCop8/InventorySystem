import { createHash } from "crypto"
import sql, { resolveCurrentDbName, withTenantTransaction } from "@/lib/database"
import { ensureHospitalTables, getHospitalSettings, HospitalError, idOrNull, isoDate, nextNo, numOrNull, text, today } from "@/lib/hospitals"
import { guestTableToken, newTableSecret } from "@/lib/restaurant-guest-orders"

// المرحلة ج (3): التعقيم المركزي (دورات بمؤشر كيميائي، صلاحية التعقيم، صرف للعملية/القسم، استرجاع، المؤشر الحيوي الفاشل ⇐ حجر + قائمة الاستدعاء)،
// الوفيات والمشرحة (سلسلة أسباب WHO، أثر الوفاة على الإدخال والمواعيد والجلسات، الاعتماد للطبيب المصدِّق، الأدراج والتسليم)،
// قوائم الانتظار (أولوية بأهداف 14/42/180 يوماً، الاتصالات، التجاوز، الوسيط)، استبيانات الرضا (رابط عام برمز، NPS، المتابعة).

const hashToken = (secret: string) => createHash("sha256").update(secret).digest("hex")

// ------------------------------------------------------------------
// التعقيم المركزي
// ------------------------------------------------------------------
/** الأطقم المعقّمة المنتهية صلاحية تعقيمها تعود «تحتاج تعقيم» */
async function expireSets() {
  await sql`UPDATE hos_cssd_sets SET status = 'dirty' WHERE status = 'sterile' AND sterile_until < CURRENT_DATE`
}

export async function cssdBoard() {
  await ensureHospitalTables()
  await expireSets()
  const [sets, cycles, issues] = await Promise.all([
    sql`
      SELECT s.*, d.name AS department_name, c.cycle_no, (s.sterile_until - CURRENT_DATE) AS days_left,
        (SELECT row_to_json(x) FROM (SELECT i.id, i.issued_at, i.surgery_id, sg.surgery_no, p.full_name AS patient_name, dp.name AS to_department
          FROM hos_cssd_issues i LEFT JOIN hos_surgeries sg ON sg.id = i.surgery_id LEFT JOIN hos_patients p ON p.id = sg.patient_id LEFT JOIN hos_departments dp ON dp.id = i.department_id
          WHERE i.set_id = s.id AND i.returned_at IS NULL ORDER BY i.id DESC LIMIT 1) x) AS open_issue
      FROM hos_cssd_sets s LEFT JOIN hos_departments d ON d.id = s.department_id LEFT JOIN hos_cssd_cycles c ON c.id = s.last_cycle_id
      WHERE s.is_active ORDER BY s.code`,
    sql`
      SELECT c.*, u.full_name AS user_name, (SELECT COUNT(*)::int FROM hos_cssd_cycle_sets x WHERE x.cycle_id = c.id) AS sets
      FROM hos_cssd_cycles c LEFT JOIN user_settings u ON u.user_id::text = c.insert_user ORDER BY c.id DESC LIMIT 200`,
    sql`SELECT COUNT(*)::int AS n FROM hos_cssd_issues WHERE returned_at IS NULL`,
  ])
  return { sets, cycles, open_issues: Number((issues as any[])[0]?.n || 0) }
}

/** دورة تعقيم: أطقم تحتاج تعقيماً (أو محجوزة) من نفس الطريقة؛ المؤشر الكيميائي السليم ⇐ معقّمة حتى اليوم + مدة الطقم */
export async function runCssdCycle(input: any, userId: string) {
  await ensureHospitalTables()
  const method = ["steam", "eto", "plasma"].includes(input.method) ? String(input.method) : ""
  if (!method) throw new HospitalError("اختر طريقة التعقيم")
  const setIds = [...new Set((Array.isArray(input.set_ids) ? input.set_ids : []).map(Number).filter((n: number) => n > 0))] as number[]
  if (!setIds.length) throw new HospitalError("اختر الأطقم")
  if (typeof input.chem_ok !== "boolean") throw new HospitalError("حدد نتيجة المؤشر الكيميائي")
  return withTenantTransaction(async () => {
    const sets = (await sql`SELECT id, code, method, status, shelf_days FROM hos_cssd_sets WHERE id = ANY(${setIds}::int[]) AND is_active FOR UPDATE`) as any[]
    if (sets.length !== setIds.length) throw new HospitalError("طقم غير موجود أو موقوف")
    for (const s of sets) {
      if (s.method !== method) throw new HospitalError(`الطقم ${s.code} يُعقَّم بطريقة أخرى`)
      if (!["dirty", "quarantine"].includes(s.status)) throw new HospitalError(`الطقم ${s.code} ليس بحاجة لتعقيم`)
    }
    const no = await nextNo("cssd_cycle", "C")
    const [cycle] = (await sql`
      INSERT INTO hos_cssd_cycles (cycle_no, method, machine, chem_ok, status, notes, insert_user)
      VALUES (${no}, ${method}, ${text(input.machine, 60) || null}, ${input.chem_ok}, ${input.chem_ok ? "passed" : "failed"}, ${text(input.notes, 500) || null}, ${userId}) RETURNING id
    `) as any[]
    for (const s of sets) await sql`INSERT INTO hos_cssd_cycle_sets (cycle_id, set_id) VALUES (${cycle.id}, ${s.id})`
    if (input.chem_ok) {
      await sql`UPDATE hos_cssd_sets SET status = 'sterile', sterile_until = CURRENT_DATE + shelf_days, last_cycle_id = ${cycle.id} WHERE id = ANY(${setIds}::int[])`
    }
    return { cycle_no: no, passed: input.chem_ok }
  })
}

/** المؤشر الحيوي: فشل ⇐ الأطقم غير المستخدمة من الدورة تُحجز، وقائمة الاستدعاء تعرض المرضى/العمليات التي استُخدمت فيها */
export async function cssdBioResult(cycleId: number, pass: boolean, userId: string) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    const [c] = (await sql`SELECT bio_result, status FROM hos_cssd_cycles WHERE id = ${cycleId} FOR UPDATE`) as any[]
    if (!c) throw new HospitalError("الدورة غير موجودة")
    if (c.status !== "passed") throw new HospitalError("الدورة فشلت أصلاً بالمؤشر الكيميائي")
    if (c.bio_result !== "pending") throw new HospitalError("سُجّلت نتيجة المؤشر الحيوي مسبقاً")
    await sql`UPDATE hos_cssd_cycles SET bio_result = ${pass ? "pass" : "fail"}, bio_user = ${userId}, bio_at = now() WHERE id = ${cycleId}`
    if (pass) return { quarantined: 0 }
    const rows = (await sql`UPDATE hos_cssd_sets SET status = 'quarantine', sterile_until = NULL WHERE last_cycle_id = ${cycleId} AND status = 'sterile' RETURNING id`) as any[]
    return { quarantined: rows.length }
  })
}

export async function cssdRecall(cycleId: number) {
  await ensureHospitalTables()
  return sql`
    SELECT i.id, s.code, s.name AS set_name, i.issued_at, i.returned_at, sg.surgery_no, sg.procedure_name, sg.surg_date, p.full_name AS patient_name, p.mrn, p.phone, d.name AS department_name
    FROM hos_cssd_issues i JOIN hos_cssd_sets s ON s.id = i.set_id LEFT JOIN hos_surgeries sg ON sg.id = i.surgery_id LEFT JOIN hos_patients p ON p.id = sg.patient_id
    LEFT JOIN hos_departments d ON d.id = i.department_id WHERE i.cycle_id = ${cycleId} ORDER BY i.issued_at
  `
}

export async function issueCssdSet(setId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const surgeryId = idOrNull(input.surgery_id)
  const departmentId = idOrNull(input.department_id)
  if (!surgeryId && !departmentId) throw new HospitalError("اختر العملية أو القسم")
  return withTenantTransaction(async () => {
    await expireSets()
    const [s] = (await sql`SELECT * FROM hos_cssd_sets WHERE id = ${setId} FOR UPDATE`) as any[]
    if (!s?.is_active) throw new HospitalError("الطقم غير موجود أو موقوف")
    if (s.status !== "sterile") throw new HospitalError(s.status === "quarantine" ? "الطقم محجوز بعد فشل المؤشر الحيوي — أعد تعقيمه" : "الطقم غير معقّم أو انتهت صلاحية تعقيمه")
    if (surgeryId) {
      const [sg] = (await sql`SELECT status FROM hos_surgeries WHERE id = ${surgeryId}`) as any[]
      if (!sg || !["scheduled", "in_progress"].includes(sg.status)) throw new HospitalError("العملية غير موجودة أو منتهية")
    }
    await sql`INSERT INTO hos_cssd_issues (set_id, cycle_id, surgery_id, department_id, issued_by) VALUES (${setId}, ${s.last_cycle_id}, ${surgeryId}, ${departmentId}, ${userId})`
    await sql`UPDATE hos_cssd_sets SET status = 'issued' WHERE id = ${setId}`
  })
}

export async function returnCssdSet(setId: number, note: string, userId: string) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    const [row] = (await sql`UPDATE hos_cssd_issues SET returned_at = now(), returned_by = ${userId}, return_note = ${text(note, 300) || null}
      WHERE set_id = ${setId} AND returned_at IS NULL RETURNING id`) as any[]
    if (!row) throw new HospitalError("الطقم غير مصروف")
    await sql`UPDATE hos_cssd_sets SET status = 'dirty', sterile_until = NULL WHERE id = ${setId}`
  })
}

// ------------------------------------------------------------------
// الوفيات والمشرحة
// ------------------------------------------------------------------
const DEATH_FIELDS = ["cause_a", "interval_a", "cause_b", "interval_b", "cause_c", "interval_c", "cause_d", "interval_d", "other_conditions", "notes"] as const

export async function listDeaths(filters: { status?: string | null; search?: string | null }) {
  await ensureHospitalTables()
  const like = filters.search ? `%${filters.search}%` : null
  return sql`
    SELECT dt.id, dt.death_no, dt.died_at, dt.place, dt.manner, dt.status, dt.medico_legal, dt.autopsy, dt.cause_a, p.id AS patient_id, p.full_name, p.mrn,
      date_part('year', age(dt.died_at::date, p.birth_date))::int AS age, d.name AS doctor_name, a.admission_no,
      (SELECT row_to_json(x) FROM (SELECT r.id, dr.name AS drawer, r.received_at, r.released_at FROM hos_mortuary_records r JOIN hos_mortuary_drawers dr ON dr.id = r.drawer_id
        WHERE r.death_id = dt.id ORDER BY r.id DESC LIMIT 1) x) AS mortuary
    FROM hos_deaths dt JOIN hos_patients p ON p.id = dt.patient_id LEFT JOIN hos_doctors d ON d.id = dt.certifying_doctor_id LEFT JOIN hos_admissions a ON a.id = dt.admission_id
    WHERE (${filters.status || null}::text IS NULL OR dt.status = ${filters.status || null})
      AND (${like}::text IS NULL OR p.full_name ILIKE ${like} OR p.mrn ILIKE ${like} OR dt.death_no ILIKE ${like})
    ORDER BY dt.died_at DESC LIMIT 1000
  `
}

export async function loadDeath(id: number) {
  await ensureHospitalTables()
  const [row] = (await sql`
    SELECT dt.*, p.full_name, p.mrn, p.gender, p.birth_date, p.national_id, p.address, date_part('year', age(dt.died_at::date, p.birth_date))::int AS age,
      d.name AS doctor_name, d.license_no, a.admission_no, a.admitted_at, w.name AS ward_name
    FROM hos_deaths dt JOIN hos_patients p ON p.id = dt.patient_id LEFT JOIN hos_doctors d ON d.id = dt.certifying_doctor_id
    LEFT JOIN hos_admissions a ON a.id = dt.admission_id LEFT JOIN hos_wards w ON w.id = a.ward_id WHERE dt.id = ${id}
  `) as any[]
  if (!row) throw new HospitalError("سجل الوفاة غير موجود")
  const mortuary = await sql`SELECT r.*, dr.name AS drawer_name FROM hos_mortuary_records r JOIN hos_mortuary_drawers dr ON dr.id = r.drawer_id WHERE r.death_id = ${id} ORDER BY r.id`
  return { death: row, mortuary }
}

/** تسجيل وفاة: خروج المنوَّم «وفاة» وتحرير سريره للتنظيف، وإلغاء المواعيد والتسجيلات المنتظرة والجلسات والخطط وقوائم الانتظار؛
 *  وتعليم الملف متوفى (لا تسجيل/إدخال/موعد بعده) */
export async function registerDeath(input: any, userId: string) {
  await ensureHospitalTables()
  const patientId = idOrNull(input.patient_id)
  if (!patientId) throw new HospitalError("اختر المريض")
  const diedAt = input.died_at ? new Date(String(input.died_at)) : null
  if (!diedAt || Number.isNaN(diedAt.getTime())) throw new HospitalError("حدد وقت الوفاة")
  if (diedAt.getTime() > Date.now() + 5 * 60000) throw new HospitalError("وقت الوفاة بعد الآن")
  const doctorId = idOrNull(input.certifying_doctor_id)
  if (!doctorId) throw new HospitalError("اختر الطبيب المصدِّق")
  const values = deathValues(input)
  return withTenantTransaction(async () => {
    const [p] = (await sql`SELECT full_name, deceased_at FROM hos_patients WHERE id = ${patientId} FOR UPDATE`) as any[]
    if (!p) throw new HospitalError("المريض غير موجود")
    if (p.deceased_at) throw new HospitalError("سُجّلت وفاة هذا المريض مسبقاً")
    const [adm] = (await sql`SELECT id, bed_id, visit_id FROM hos_admissions WHERE patient_id = ${patientId} AND status = 'admitted' FOR UPDATE`) as any[]
    const reason = "وفاة المريض"
    if (adm) {
      await sql`UPDATE hos_bed_moves SET to_at = ${diedAt} WHERE admission_id = ${adm.id} AND to_at IS NULL`
      await sql`UPDATE hos_admissions SET status = 'discharged', discharged_at = ${diedAt}, discharge_type = 'death',
        discharge_summary = ${`وفاة — ${values.cause_a || "السبب قيد التوثيق"}`}, discharge_user = ${userId} WHERE id = ${adm.id}`
      await sql`UPDATE hos_beds SET status = 'cleaning' WHERE id = ${adm.bed_id}`
      await sql`UPDATE hos_visits SET status = 'done', closed_at = now() WHERE id = ${adm.visit_id}`
    }
    await sql`UPDATE hos_appointments SET status = 'cancelled', cancel_reason = ${reason} WHERE patient_id = ${patientId} AND status = 'booked'`
    await sql`
      UPDATE hos_visits v SET status = 'cancelled', cancel_reason = ${reason} WHERE v.patient_id = ${patientId} AND v.status = 'waiting'
        AND NOT EXISTS (SELECT 1 FROM hos_invoices i WHERE i.visit_id = v.id AND i.status <> 'cancelled')`
    await sql`UPDATE hos_dialysis_sessions SET status = 'cancelled', notes = ${reason} WHERE patient_id = ${patientId} AND status = 'scheduled'`
    await sql`UPDATE hos_dialysis_plans SET is_active = false WHERE patient_id = ${patientId} AND is_active`
    await sql`UPDATE hos_rehab_plans SET status = 'closed', outcome = 'not_met', close_note = ${reason}, closed_at = now() WHERE patient_id = ${patientId} AND status = 'active'`
    await sql`UPDATE hos_waiting_list SET status = 'removed', remove_reason = ${reason}, closed_at = now() WHERE patient_id = ${patientId} AND status IN ('waiting', 'scheduled')`
    await sql`UPDATE hos_pregnancies SET status = 'closed', close_reason = ${reason} WHERE patient_id = ${patientId} AND status = 'active'`
    await sql`UPDATE hos_patients SET deceased_at = ${diedAt} WHERE id = ${patientId}`
    const no = await nextNo("death", "DTH")
    const [row] = (await sql`
      INSERT INTO hos_deaths (death_no, patient_id, admission_id, died_at, place, cause_a, interval_a, cause_b, interval_b, cause_c, interval_c, cause_d, interval_d,
        other_conditions, manner, autopsy, medico_legal, certifying_doctor_id, notes, insert_user)
      VALUES (${no}, ${patientId}, ${adm?.id ?? null}, ${diedAt}, ${values.place}, ${values.cause_a}, ${values.interval_a}, ${values.cause_b}, ${values.interval_b},
        ${values.cause_c}, ${values.interval_c}, ${values.cause_d}, ${values.interval_d}, ${values.other_conditions}, ${values.manner}, ${values.autopsy}, ${values.medico_legal},
        ${doctorId}, ${values.notes}, ${userId}) RETURNING id
    `) as any[]
    return { id: Number(row.id), death_no: no, discharged: !!adm }
  })
}

function deathValues(input: any) {
  const v: Record<string, any> = {}
  for (const key of DEATH_FIELDS) v[key] = text(input[key], key.startsWith("interval") ? 40 : 1000) || null
  v.place = ["ward", "er", "icu", "or", "dead_on_arrival", "other"].includes(input.place) ? String(input.place) : "ward"
  v.manner = ["natural", "accident", "suicide", "homicide", "pending", "undetermined"].includes(input.manner) ? String(input.manner) : "natural"
  v.autopsy = input.autopsy === true
  v.medico_legal = input.medico_legal === true || ["accident", "suicide", "homicide", "pending"].includes(v.manner)
  return v
}

export async function updateDeath(id: number, input: any) {
  await ensureHospitalTables()
  const v = deathValues(input)
  const [row] = (await sql`
    UPDATE hos_deaths SET place = ${v.place}, cause_a = ${v.cause_a}, interval_a = ${v.interval_a}, cause_b = ${v.cause_b}, interval_b = ${v.interval_b},
      cause_c = ${v.cause_c}, interval_c = ${v.interval_c}, cause_d = ${v.cause_d}, interval_d = ${v.interval_d}, other_conditions = ${v.other_conditions},
      manner = ${v.manner}, autopsy = ${v.autopsy}, medico_legal = ${v.medico_legal}, notes = ${v.notes},
      certifying_doctor_id = COALESCE(${idOrNull(input.certifying_doctor_id)}, certifying_doctor_id)
    WHERE id = ${id} AND status = 'draft' RETURNING id
  `) as any[]
  if (!row) throw new HospitalError("شهادة الوفاة معتمدة — لا تُعدَّل")
}

/** اعتماد الشهادة: للطبيب المصدِّق نفسه أو لمن له صلاحية الاعتماد العامة */
export async function finalizeDeath(id: number, userId: string, userDoctorId: number | null, canOverride: boolean) {
  await ensureHospitalTables()
  const [d] = (await sql`SELECT status, cause_a, certifying_doctor_id FROM hos_deaths WHERE id = ${id}`) as any[]
  if (!d) throw new HospitalError("سجل الوفاة غير موجود")
  if (d.status !== "draft") throw new HospitalError("الشهادة معتمدة مسبقاً")
  if (!d.cause_a) throw new HospitalError("اكتب السبب المباشر للوفاة (أ) قبل الاعتماد")
  if (!canOverride && Number(d.certifying_doctor_id) !== userDoctorId) throw new HospitalError("يعتمد الشهادة الطبيب المصدِّق فقط")
  await sql`UPDATE hos_deaths SET status = 'final', finalized_at = now(), finalized_by = ${userId} WHERE id = ${id}`
}

export async function mortuaryBoard() {
  await ensureHospitalTables()
  return sql`
    SELECT dr.id, dr.name, r.id AS record_id, r.received_at, dt.id AS death_id, dt.death_no, dt.status AS death_status, dt.medico_legal, p.full_name, p.mrn
    FROM hos_mortuary_drawers dr LEFT JOIN hos_mortuary_records r ON r.drawer_id = dr.id AND r.released_at IS NULL
    LEFT JOIN hos_deaths dt ON dt.id = r.death_id LEFT JOIN hos_patients p ON p.id = dt.patient_id
    WHERE dr.is_active ORDER BY dr.id
  `
}

export async function mortuaryReceive(deathId: number, drawerId: number, userId: string) {
  await ensureHospitalTables()
  if (!drawerId) throw new HospitalError("اختر الدرج")
  const [busy] = (await sql`SELECT 1 FROM hos_mortuary_records WHERE drawer_id = ${drawerId} AND released_at IS NULL`) as any[]
  if (busy) throw new HospitalError("الدرج مشغول")
  const [inside] = (await sql`SELECT 1 FROM hos_mortuary_records WHERE death_id = ${deathId} AND released_at IS NULL`) as any[]
  if (inside) throw new HospitalError("الجثمان في المشرحة مسبقاً")
  const [released] = (await sql`SELECT 1 FROM hos_mortuary_records WHERE death_id = ${deathId} AND released_at IS NOT NULL`) as any[]
  if (released) throw new HospitalError("سُلِّم الجثمان مسبقاً")
  await sql`INSERT INTO hos_mortuary_records (death_id, drawer_id, received_by) VALUES (${deathId}, ${drawerId}, ${userId})`
}

/** التسليم: شهادة معتمدة + هوية المستلم؛ الحالة الجنائية تحتاج رقم إذن النيابة/الشرطة */
export async function mortuaryRelease(recordId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const name = text(input.receiver_name, 150), idNo = text(input.receiver_id_no, 40)
  if (!name) throw new HospitalError("أدخل اسم المستلم")
  if (!idNo) throw new HospitalError("أدخل رقم هوية المستلم")
  return withTenantTransaction(async () => {
    const [r] = (await sql`SELECT r.released_at, d.status, d.medico_legal FROM hos_mortuary_records r JOIN hos_deaths d ON d.id = r.death_id WHERE r.id = ${recordId} FOR UPDATE OF r`) as any[]
    if (!r) throw new HospitalError("السجل غير موجود")
    if (r.released_at) throw new HospitalError("سُلِّم الجثمان مسبقاً")
    if (r.status !== "final") throw new HospitalError("اعتمد شهادة الوفاة قبل التسليم")
    const clearance = text(input.clearance_ref, 80)
    if (r.medico_legal && !clearance) throw new HospitalError("حالة طب شرعي — أدخل رقم إذن التسليم")
    await sql`UPDATE hos_mortuary_records SET released_at = now(), released_by = ${userId}, receiver_name = ${name}, receiver_id_no = ${idNo},
      receiver_relation = ${text(input.receiver_relation, 40) || null}, clearance_ref = ${clearance || null}, notes = ${text(input.notes, 500) || null} WHERE id = ${recordId}`
  })
}

// ------------------------------------------------------------------
// قوائم الانتظار
// ------------------------------------------------------------------
export const WL_TARGET_DAYS: Record<number, number> = { 1: 14, 2: 42, 3: 180 }

export async function listWaiting(filters: { status?: string | null; kind?: string | null; specialtyId?: number | null; search?: string | null }) {
  await ensureHospitalTables()
  const like = filters.search ? `%${filters.search}%` : null
  const rows = await sql`
    SELECT w.*, p.full_name, p.mrn, p.phone, s.name AS specialty_name, d.name AS doctor_name, (CURRENT_DATE - w.listed_on) AS waited_days,
      (w.target_date - CURRENT_DATE) AS days_to_target, w.status IN ('waiting', 'scheduled') AND w.target_date < CURRENT_DATE AS breach,
      (SELECT row_to_json(x) FROM (SELECT c.created_at, c.outcome, c.method FROM hos_waiting_contacts c WHERE c.entry_id = w.id ORDER BY c.id DESC LIMIT 1) x) AS last_contact
    FROM hos_waiting_list w JOIN hos_patients p ON p.id = w.patient_id LEFT JOIN hos_specialties s ON s.id = w.specialty_id LEFT JOIN hos_doctors d ON d.id = w.doctor_id
    WHERE (${filters.status || null}::text IS NULL OR w.status = ${filters.status || null} OR (${filters.status || null} = 'open' AND w.status IN ('waiting', 'scheduled')))
      AND (${filters.kind || null}::text IS NULL OR w.kind = ${filters.kind || null})
      AND (${filters.specialtyId || null}::int IS NULL OR w.specialty_id = ${filters.specialtyId || null})
      AND (${like}::text IS NULL OR p.full_name ILIKE ${like} OR p.mrn ILIKE ${like} OR w.procedure_name ILIKE ${like} OR w.wl_no ILIKE ${like})
    ORDER BY w.priority, w.target_date, w.id LIMIT 2000
  `
  const stats = await sql`
    SELECT COALESCE(s.name, 'بلا تخصص') AS specialty, COUNT(*)::int AS waiting, COUNT(*) FILTER (WHERE w.target_date < CURRENT_DATE)::int AS breaches,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY CURRENT_DATE - w.listed_on)::int AS median_wait
    FROM hos_waiting_list w LEFT JOIN hos_specialties s ON s.id = w.specialty_id WHERE w.status IN ('waiting', 'scheduled')
    GROUP BY s.name ORDER BY waiting DESC
  `
  return { rows, stats }
}

export async function saveWaiting(input: any, userId: string) {
  await ensureHospitalTables()
  const id = idOrNull(input.id)
  const patientId = idOrNull(input.patient_id)
  const procedure = text(input.procedure_name, 250)
  const priority = [1, 2, 3].includes(Number(input.priority)) ? Number(input.priority) : 3
  const kind = ["surgery", "admission", "procedure"].includes(input.kind) ? String(input.kind) : "surgery"
  if (!patientId) throw new HospitalError("اختر المريض")
  if (!procedure) throw new HospitalError("اكتب الإجراء المطلوب")
  const values = { kind, specialty_id: idOrNull(input.specialty_id), doctor_id: idOrNull(input.doctor_id), procedure_name: procedure, priority, notes: text(input.notes, 1000) || null }
  if (id) {
    // تغيير الأولوية يعيد حساب الهدف من تاريخ الإدراج
    const [row] = (await sql`
      UPDATE hos_waiting_list SET kind = ${kind}, specialty_id = ${values.specialty_id}, doctor_id = ${values.doctor_id}, procedure_name = ${procedure}, priority = ${priority},
        target_date = listed_on + ${WL_TARGET_DAYS[priority]}::int, notes = ${values.notes}
      WHERE id = ${id} AND status IN ('waiting', 'scheduled') RETURNING id
    `) as any[]
    if (!row) throw new HospitalError("يُعدّل القيد المفتوح فقط")
    return { id }
  }
  const [p] = (await sql`SELECT deceased_at, is_active FROM hos_patients WHERE id = ${patientId}`) as any[]
  if (!p?.is_active) throw new HospitalError("المريض غير موجود أو موقوف")
  if (p.deceased_at) throw new HospitalError("المريض متوفى")
  const listed = isoDate(input.listed_on) || today()
  if (listed > today()) throw new HospitalError("تاريخ الإدراج بعد اليوم")
  return withTenantTransaction(async () => {
    const no = await nextNo("waiting", "WL")
    const [row] = (await sql`
      INSERT INTO hos_waiting_list (wl_no, patient_id, kind, specialty_id, doctor_id, procedure_name, priority, listed_on, target_date, notes, insert_user)
      VALUES (${no}, ${patientId}, ${kind}, ${values.specialty_id}, ${values.doctor_id}, ${procedure}, ${priority}, ${listed}::date, ${listed}::date + ${WL_TARGET_DAYS[priority]}::int,
        ${values.notes}, ${userId}) RETURNING id
    `) as any[]
    return { id: Number(row.id), wl_no: no }
  })
}

export async function waitingAction(id: number, input: any, userId: string) {
  await ensureHospitalTables()
  const action = String(input.op || "")
  const [w] = (await sql`SELECT status FROM hos_waiting_list WHERE id = ${id}`) as any[]
  if (!w) throw new HospitalError("القيد غير موجود")
  const open = ["waiting", "scheduled"].includes(w.status)
  if (action === "contact") {
    const outcome = text(input.outcome, 20)
    if (!outcome) throw new HospitalError("حدد نتيجة الاتصال")
    await sql`INSERT INTO hos_waiting_contacts (entry_id, method, outcome, note, insert_user) VALUES (${id}, ${["phone", "sms", "visit"].includes(input.method) ? input.method : "phone"}, ${outcome}, ${text(input.note, 500) || null}, ${userId})`
    return
  }
  if (!open) throw new HospitalError("القيد مغلق")
  if (action === "schedule") {
    const date = isoDate(input.scheduled_for)
    if (!date) throw new HospitalError("حدد التاريخ المجدول")
    if (date < today()) throw new HospitalError("التاريخ المجدول قبل اليوم")
    await sql`UPDATE hos_waiting_list SET status = 'scheduled', scheduled_for = ${date}::date WHERE id = ${id}`
  } else if (action === "done") {
    await sql`UPDATE hos_waiting_list SET status = 'done', closed_at = now() WHERE id = ${id}`
  } else if (action === "remove") {
    const reason = text(input.reason, 500)
    if (!reason) throw new HospitalError("اكتب سبب الإزالة من القائمة")
    await sql`UPDATE hos_waiting_list SET status = 'removed', remove_reason = ${reason}, closed_at = now() WHERE id = ${id}`
  } else throw new HospitalError("إجراء غير معروف")
}

export async function waitingContacts(id: number) {
  await ensureHospitalTables()
  return sql`SELECT c.*, u.full_name AS user_name FROM hos_waiting_contacts c LEFT JOIN user_settings u ON u.user_id::text = c.insert_user WHERE c.entry_id = ${id} ORDER BY c.id DESC`
}

// ------------------------------------------------------------------
// استبيانات الرضا
// ------------------------------------------------------------------
/** الزيارات/الإدخالات المنتهية المؤهلة لدعوة (آخر N يوماً، بلا دعوة) */
export async function surveyCandidates(days: number) {
  await ensureHospitalTables()
  const span = Math.max(1, Math.min(60, days || 7))
  return sql`
    SELECT v.id AS visit_id, v.visit_no, v.kind, v.closed_at, p.id AS patient_id, p.full_name, p.mrn, p.phone, dp.name AS department_name, d.name AS doctor_name
    FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id LEFT JOIN hos_departments dp ON dp.id = v.department_id LEFT JOIN hos_doctors d ON d.id = v.doctor_id
    WHERE v.status = 'done' AND COALESCE(v.closed_at, v.created_at) > now() - make_interval(days => ${span}) AND p.deceased_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM hos_survey_invites i WHERE i.visit_id = v.id)
    ORDER BY v.closed_at DESC NULLS LAST LIMIT 500
  `
}

/** دعوة: رمز عشوائي يُخزَّن مُجزّأً فقط؛ الرابط العام /survey/<شركة.رمز> */
export async function createSurveyInvites(visitIds: number[], userId: string) {
  await ensureHospitalTables()
  const ids = [...new Set(visitIds.map(Number).filter((n) => n > 0))].slice(0, 200)
  if (!ids.length) throw new HospitalError("اختر الزيارات")
  const settings = await getHospitalSettings()
  const db = await resolveCurrentDbName()
  const out: { visit_id: number; full_name: string; phone: string | null; token: string }[] = []
  for (const visitId of ids) {
    const [v] = (await sql`SELECT v.patient_id, v.department_id, p.full_name, p.phone FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id
      WHERE v.id = ${visitId} AND v.status = 'done'`) as any[]
    if (!v) continue
    const secret = newTableSecret()
    const [row] = (await sql`
      INSERT INTO hos_survey_invites (token_hash, patient_id, visit_id, department_id, expires_at, insert_user)
      VALUES (${hashToken(secret)}, ${v.patient_id}, ${visitId}, ${v.department_id}, now() + make_interval(days => ${settings.survey_expiry_days}), ${userId})
      ON CONFLICT (visit_id) WHERE visit_id IS NOT NULL DO NOTHING RETURNING id
    `) as any[]
    if (row) out.push({ visit_id: visitId, full_name: v.full_name, phone: v.phone, token: guestTableToken(db, secret) })
  }
  return out
}

/** الصفحة العامة: الأسئلة إن كان الرابط صالحاً وغير مُجاب */
export async function publicSurvey(secret: string) {
  await ensureHospitalTables()
  const [invite] = (await sql`
    SELECT i.id, i.answered_at, i.expires_at < now() AS expired, p.first_name, dp.name AS department_name
    FROM hos_survey_invites i JOIN hos_patients p ON p.id = i.patient_id LEFT JOIN hos_departments dp ON dp.id = i.department_id
    WHERE i.token_hash = ${hashToken(secret)}
  `) as any[]
  if (!invite) throw new HospitalError("رابط الاستبيان غير صالح")
  if (invite.answered_at) return { state: "answered" as const }
  if (invite.expired) return { state: "expired" as const }
  const questions = await sql`SELECT id, text, kind FROM hos_survey_questions WHERE is_active ORDER BY sort, id`
  return { state: "open" as const, first_name: invite.first_name, department: invite.department_name, questions }
}

export async function submitSurvey(secret: string, answers: Record<string, unknown>) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    const [invite] = (await sql`SELECT id, answered_at, expires_at < now() AS expired FROM hos_survey_invites WHERE token_hash = ${hashToken(secret)} FOR UPDATE`) as any[]
    if (!invite) throw new HospitalError("رابط الاستبيان غير صالح")
    if (invite.answered_at) throw new HospitalError("شكراً — سبق أن أجبت على هذا الاستبيان")
    if (invite.expired) throw new HospitalError("انتهت صلاحية رابط الاستبيان")
    const questions = (await sql`SELECT id, kind FROM hos_survey_questions WHERE is_active`) as any[]
    let count = 0
    for (const q of questions) {
      const raw = answers?.[String(q.id)]
      if (raw === undefined || raw === null || raw === "") continue
      let num: number | null = null, txt: string | null = null
      if (q.kind === "text") txt = text(raw, 2000) || null
      else {
        num = numOrNull(raw)
        const max = q.kind === "nps" ? 10 : q.kind === "yesno" ? 1 : 5
        const min = q.kind === "rating" ? 1 : 0
        if (num == null || num < min || num > max) throw new HospitalError("إجابة غير صحيحة")
        num = Math.round(num)
      }
      if (num == null && !txt) continue
      await sql`INSERT INTO hos_survey_answers (invite_id, question_id, value_num, value_text) VALUES (${invite.id}, ${q.id}, ${num}, ${txt})`
      count++
    }
    if (!count) throw new HospitalError("أجب على سؤال واحد على الأقل")
    await sql`UPDATE hos_survey_invites SET answered_at = now() WHERE id = ${invite.id}`
    return { ok: true }
  })
}

/** النتائج: نسبة الاستجابة، NPS، نسبة الأعلى (4–5) لكل سؤال، حسب القسم، والدرجات المنخفضة بانتظار المتابعة */
export async function surveyResults(from: string | null, to: string | null) {
  await ensureHospitalTables()
  const f = isoDate(from), t = isoDate(to)
  const range = (alias: string) => `(${f ? `${alias}.created_at::date >= '${f}'` : "true"}) AND (${t ? `${alias}.created_at::date <= '${t}'` : "true"})`
  const [totals] = (await sql.unsafe(`SELECT COUNT(*)::int AS invited, COUNT(answered_at)::int AS answered FROM hos_survey_invites i WHERE ${range("i")}`)) as any[]
  const [nps] = (await sql.unsafe(`
    SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE a.value_num >= 9)::int AS promoters, COUNT(*) FILTER (WHERE a.value_num <= 6)::int AS detractors
    FROM hos_survey_answers a JOIN hos_survey_questions q ON q.id = a.question_id JOIN hos_survey_invites i ON i.id = a.invite_id WHERE q.kind = 'nps' AND ${range("i")}`)) as any[]
  const questions = await sql.unsafe(`
    SELECT q.id, q.text, q.kind, COUNT(a.id)::int AS answers, ROUND(AVG(a.value_num), 2) AS average,
      ROUND(100.0 * COUNT(*) FILTER (WHERE (q.kind = 'rating' AND a.value_num >= 4) OR (q.kind = 'nps' AND a.value_num >= 9) OR (q.kind = 'yesno' AND a.value_num = 1)) / NULLIF(COUNT(a.id), 0), 1) AS top_box
    FROM hos_survey_questions q LEFT JOIN hos_survey_answers a ON a.question_id = q.id
      AND a.invite_id IN (SELECT i.id FROM hos_survey_invites i WHERE ${range("i")})
    WHERE q.kind <> 'text' GROUP BY q.id ORDER BY q.sort, q.id`)
  const departments = await sql.unsafe(`
    SELECT COALESCE(dp.name, 'بلا قسم') AS department, COUNT(DISTINCT i.id)::int AS responses,
      ROUND(100.0 * COUNT(*) FILTER (WHERE q.kind = 'rating' AND a.value_num >= 4) / NULLIF(COUNT(*) FILTER (WHERE q.kind = 'rating'), 0), 1) AS top_box
    FROM hos_survey_invites i JOIN hos_survey_answers a ON a.invite_id = i.id JOIN hos_survey_questions q ON q.id = a.question_id LEFT JOIN hos_departments dp ON dp.id = i.department_id
    WHERE i.answered_at IS NOT NULL AND ${range("i")} GROUP BY dp.name ORDER BY responses DESC`)
  const low = await sql.unsafe(`
    SELECT i.id, i.answered_at, p.full_name, p.mrn, p.phone, v.visit_no, dp.name AS department_name,
      (SELECT string_agg(q.text || ': ' || a.value_num, ' · ') FROM hos_survey_answers a JOIN hos_survey_questions q ON q.id = a.question_id
        WHERE a.invite_id = i.id AND ((q.kind = 'rating' AND a.value_num <= 2) OR (q.kind = 'nps' AND a.value_num <= 6) OR (q.kind = 'yesno' AND a.value_num = 0))) AS low_answers,
      (SELECT a.value_text FROM hos_survey_answers a JOIN hos_survey_questions q ON q.id = a.question_id WHERE a.invite_id = i.id AND q.kind = 'text' LIMIT 1) AS comment
    FROM hos_survey_invites i JOIN hos_patients p ON p.id = i.patient_id LEFT JOIN hos_visits v ON v.id = i.visit_id LEFT JOIN hos_departments dp ON dp.id = i.department_id
    WHERE i.answered_at IS NOT NULL AND i.followed_up_at IS NULL AND ${range("i")}
      AND EXISTS (SELECT 1 FROM hos_survey_answers a JOIN hos_survey_questions q ON q.id = a.question_id
        WHERE a.invite_id = i.id AND ((q.kind = 'rating' AND a.value_num <= 2) OR (q.kind = 'nps' AND a.value_num <= 6) OR (q.kind = 'yesno' AND a.value_num = 0)))
    ORDER BY i.answered_at DESC`)
  const n = Number(nps?.n) || 0
  return {
    invited: Number(totals.invited), answered: Number(totals.answered),
    response_rate: Number(totals.invited) ? Math.round((Number(totals.answered) / Number(totals.invited)) * 1000) / 10 : 0,
    nps: n ? Math.round(((Number(nps.promoters) - Number(nps.detractors)) / n) * 100) : null, nps_answers: n,
    questions, departments, low,
  }
}

export async function surveyFollowUp(inviteId: number, note: string, userId: string) {
  await ensureHospitalTables()
  const value = text(note, 1000)
  if (!value) throw new HospitalError("اكتب ما تم في المتابعة")
  const [row] = (await sql`UPDATE hos_survey_invites SET followed_up_at = now(), followup_note = ${value}, followup_user = ${userId}
    WHERE id = ${inviteId} AND answered_at IS NOT NULL AND followed_up_at IS NULL RETURNING id`) as any[]
  if (!row) throw new HospitalError("لا متابعة معلّقة لهذا الاستبيان")
}
