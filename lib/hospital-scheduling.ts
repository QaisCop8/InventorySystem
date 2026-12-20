import sql, { withTenantTransaction } from "@/lib/database"
import { ensureHospitalTables, getHospitalSettings, hhmm, HospitalError, idOrNull, isoDate, itemPrice, nextNo, num, patientPriceContext, text, today } from "@/lib/hospitals"
import { addVitals, createVisitInTx } from "@/lib/hospital-visits"

// المرحلة ج (1): المواعيد (منع التعارض، الحضور ⇐ تسجيل عند الطبيب)، فرز الطوارئ (ESI 1–5 والوقت المستهدف حتى الطبيب)،
// العمليات (لوحة الغرف، منع تعارض الغرفة والجرّاح، بدء/إنهاء بتقرير عملية ⇐ بند مالي على تسجيل المريض).
// البنود المالية لهذه الوحدات في hos_charges وتدخل فوترة التسجيل كنوع 'charge' (lib/hospital-visits.ts linesSql).

const dayOf = (value: unknown) => isoDate(value) || today()

/** بند مالي على تسجيل (مرة واحدة لكل مصدر) */
export async function addChargeInTx(args: { visitId: number; source: string; sourceId: number; description: string; quantity?: number; unitPrice: number; productId?: number | null; userId: string }) {
  await sql`
    INSERT INTO hos_charges (visit_id, source, source_id, description, quantity, unit_price, product_id, insert_user)
    VALUES (${args.visitId}, ${args.source}, ${args.sourceId}, ${args.description.slice(0, 250)}, ${args.quantity ?? 1}, ${args.unitPrice}, ${args.productId ?? null}, ${args.userId})
    ON CONFLICT (source, source_id) WHERE NOT cancelled DO NOTHING
  `
}

/** إلغاء بند مالي لم يُفوتر بعد */
export async function cancelChargeInTx(source: string, sourceId: number) {
  const [billed] = (await sql`
    SELECT 1 FROM hos_charges c JOIN hos_invoice_lines il ON il.source_type = 'charge' AND il.source_id = c.id
    JOIN hos_invoices i ON i.id = il.invoice_id AND i.status <> 'cancelled'
    WHERE c.source = ${source} AND c.source_id = ${sourceId} AND NOT c.cancelled LIMIT 1
  `) as any[]
  if (billed) throw new HospitalError("البند مفوتر — ألغِ الفاتورة أولاً")
  await sql`UPDATE hos_charges SET cancelled = true WHERE source = ${source} AND source_id = ${sourceId} AND NOT cancelled`
}

const toMin = (value: string) => { const [h, m] = value.split(":").map(Number); return h * 60 + m }
const fromMin = (value: number) => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`

// ------------------------------------------------------------------
// المواعيد
// ------------------------------------------------------------------
export const APPT_STATUS = ["booked", "arrived", "cancelled", "no_show"] as const

export async function appointmentsDay(date: string, doctorId: number | null) {
  await ensureHospitalTables()
  const day = dayOf(date)
  const settings = await getHospitalSettings()
  const rows = await sql`
    SELECT a.id, a.appt_no, a.appt_date, to_char(a.start_time, 'HH24:MI') AS start_time, a.duration_min, a.status, a.reason, a.cancel_reason, a.visit_id,
      a.doctor_id, d.name AS doctor_name, p.id AS patient_id, p.full_name, p.mrn, p.phone, v.visit_no, v.queue_no
    FROM hos_appointments a JOIN hos_patients p ON p.id = a.patient_id JOIN hos_doctors d ON d.id = a.doctor_id LEFT JOIN hos_visits v ON v.id = a.visit_id
    WHERE a.appt_date = ${day}::date AND (${doctorId}::int IS NULL OR a.doctor_id = ${doctorId})
    ORDER BY a.start_time, d.name
  `
  return { rows, settings: { appt_start: settings.appt_start, appt_end: settings.appt_end, appt_slot: settings.appt_slot } }
}

/** أوقات الطبيب المتاحة في يوم (فتحات بطول المدة ضمن الدوام، بلا تعارض مع المواعيد القائمة) */
export async function freeSlots(doctorId: number, date: string, duration: number | null) {
  await ensureHospitalTables()
  const settings = await getHospitalSettings()
  const step = Math.max(5, duration || settings.appt_slot)
  const busy = (await sql`
    SELECT EXTRACT(EPOCH FROM start_time)::int / 60 AS s, duration_min AS d FROM hos_appointments
    WHERE doctor_id = ${doctorId} AND appt_date = ${dayOf(date)}::date AND status IN ('booked', 'arrived')
  `) as any[]
  const nowMin = dayOf(date) === today() ? new Date().getHours() * 60 + new Date().getMinutes() : -1
  const slots: string[] = []
  for (let t = toMin(settings.appt_start); t + step <= toMin(settings.appt_end); t += settings.appt_slot) {
    if (t <= nowMin) continue
    if (busy.some((b) => t < Number(b.s) + Number(b.d) && Number(b.s) < t + step)) continue
    slots.push(fromMin(t))
  }
  return slots
}

export async function bookAppointment(input: any, userId: string) {
  await ensureHospitalTables()
  const patientId = idOrNull(input.patient_id)
  const doctorId = idOrNull(input.doctor_id)
  const date = isoDate(input.appt_date)
  const start = hhmm(input.start_time)
  const settings = await getHospitalSettings()
  const duration = Math.round(num(input.duration_min) || settings.appt_slot)
  const id = idOrNull(input.id)
  if (!patientId) throw new HospitalError("اختر المريض")
  if (!doctorId) throw new HospitalError("اختر الطبيب")
  if (!date) throw new HospitalError("حدد تاريخ الموعد")
  if (!start) throw new HospitalError("حدد وقت الموعد")
  if (duration < 5 || duration > 240) throw new HospitalError("مدة الموعد بين 5 و 240 دقيقة")
  if (date < today()) throw new HospitalError("لا يُحجز موعد في يوم سابق")
  return withTenantTransaction(async () => {
    await sql`SELECT pg_advisory_xact_lock(827200, ${doctorId})`
    const [doctor] = (await sql`SELECT is_active FROM hos_doctors WHERE id = ${doctorId}`) as any[]
    if (!doctor?.is_active) throw new HospitalError("الطبيب غير موجود أو موقوف")
    const [patient] = (await sql`SELECT is_active, deceased_at FROM hos_patients WHERE id = ${patientId}`) as any[]
    if (!patient?.is_active) throw new HospitalError("المريض غير موجود أو موقوف")
    if (patient.deceased_at) throw new HospitalError("المريض متوفى — لا يُحجز له موعد")
    const [clash] = (await sql`
      SELECT a.appt_no, to_char(a.start_time, 'HH24:MI') AS t, p.full_name FROM hos_appointments a JOIN hos_patients p ON p.id = a.patient_id
      WHERE a.doctor_id = ${doctorId} AND a.appt_date = ${date}::date AND a.status IN ('booked', 'arrived') AND a.id <> ${id || 0}
        AND a.start_time < ${start}::time + make_interval(mins => ${duration}) AND ${start}::time < a.start_time + make_interval(mins => a.duration_min)
      LIMIT 1
    `) as any[]
    if (clash) throw new HospitalError(`الوقت يتعارض مع موعد ${clash.full_name} الساعة ${clash.t}`)
    const [twice] = (await sql`
      SELECT 1 FROM hos_appointments WHERE patient_id = ${patientId} AND doctor_id = ${doctorId} AND appt_date = ${date}::date
        AND status IN ('booked', 'arrived') AND id <> ${id || 0} LIMIT 1
    `) as any[]
    if (twice) throw new HospitalError("للمريض موعد آخر عند نفس الطبيب في هذا اليوم")
    const reason = text(input.reason, 500) || null
    if (id) {
      const [current] = (await sql`SELECT status FROM hos_appointments WHERE id = ${id} FOR UPDATE`) as any[]
      if (!current) throw new HospitalError("الموعد غير موجود")
      if (current.status !== "booked") throw new HospitalError("يُعدّل الموعد المحجوز فقط")
      await sql`UPDATE hos_appointments SET patient_id = ${patientId}, doctor_id = ${doctorId}, appt_date = ${date}::date, start_time = ${start}::time,
        duration_min = ${duration}, reason = ${reason} WHERE id = ${id}`
      return { id }
    }
    const no = await nextNo("appointment", "AP")
    const [row] = (await sql`
      INSERT INTO hos_appointments (appt_no, patient_id, doctor_id, appt_date, start_time, duration_min, reason, insert_user)
      VALUES (${no}, ${patientId}, ${doctorId}, ${date}::date, ${start}::time, ${duration}, ${reason}, ${userId}) RETURNING id
    `) as any[]
    return { id: Number(row.id), appt_no: no }
  })
}

export async function setAppointmentStatus(id: number, status: string, reason: string) {
  await ensureHospitalTables()
  if (!["cancelled", "no_show", "booked"].includes(status)) throw new HospitalError("حالة غير صحيحة")
  const [appt] = (await sql`SELECT status, appt_date > CURRENT_DATE AS future FROM hos_appointments WHERE id = ${id}`) as any[]
  if (!appt) throw new HospitalError("الموعد غير موجود")
  if (appt.status === "arrived") throw new HospitalError("حضر المريض وفُتح له تسجيل — ألغِ التسجيل من مكتب التسجيل")
  if (status === "cancelled" && !text(reason)) throw new HospitalError("اكتب سبب إلغاء الموعد")
  if (status === "no_show" && appt.future) throw new HospitalError("لا يُسجَّل عدم حضور لموعد لم يحن يومه")
  if (status === "booked" && appt.status === "cancelled") throw new HospitalError("احجز موعداً جديداً بدل إعادة الملغى")
  await sql`UPDATE hos_appointments SET status = ${status}, cancel_reason = ${status === "cancelled" ? text(reason, 500) : null} WHERE id = ${id}`
}

/** حضور المريض: تسجيل عند الطبيب (دور اليوم، كشف المراجعة) وربطه بالموعد */
export async function checkInAppointment(id: number, userId: string, branchId: number | null) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    const [appt] = (await sql`SELECT *, appt_date = CURRENT_DATE AS is_today FROM hos_appointments WHERE id = ${id} FOR UPDATE`) as any[]
    if (!appt) throw new HospitalError("الموعد غير موجود")
    if (appt.status !== "booked") throw new HospitalError("الموعد ليس محجوزاً")
    if (!appt.is_today) throw new HospitalError("تسجيل الحضور يكون في يوم الموعد")
    const [open] = (await sql`
      SELECT visit_no FROM hos_visits WHERE patient_id = ${appt.patient_id} AND doctor_id = ${appt.doctor_id} AND visit_date = CURRENT_DATE
        AND kind = 'outpatient' AND status <> 'cancelled' LIMIT 1
    `) as any[]
    if (open) throw new HospitalError(`المريض مسجّل عند الطبيب اليوم (تسجيل ${open.visit_no})`)
    const visitId = await createVisitInTx(Number(appt.patient_id), Number(appt.doctor_id), "outpatient", appt.reason || null, userId, branchId)
    await sql`UPDATE hos_appointments SET status = 'arrived', visit_id = ${visitId} WHERE id = ${id}`
    const [visit] = (await sql`SELECT visit_no, queue_no FROM hos_visits WHERE id = ${visitId}`) as any[]
    return { visit_id: visitId, visit_no: visit.visit_no, queue_no: visit.queue_no }
  })
}

// ------------------------------------------------------------------
// فرز الطوارئ (ESI)
// ------------------------------------------------------------------
/** علامات الخطر: life ⇐ مستوى 1 (تدخل منقذ للحياة فوراً)، high ⇐ مستوى 2 */
export const DANGER_SIGNS: Record<string, { label: string; level: 1 | 2 }> = {
  arrest: { label: "توقف قلب/تنفس", level: 1 }, airway: { label: "انسداد مجرى الهواء", level: 1 }, unresponsive: { label: "فاقد الوعي", level: 1 },
  shock: { label: "صدمة / هبوط شديد", level: 1 }, severe_resp: { label: "ضيق تنفس شديد", level: 1 },
  chest_pain: { label: "ألم صدر قلبي محتمل", level: 2 }, stroke: { label: "أعراض جلطة دماغية", level: 2 }, confused: { label: "تشوش/خمول جديد", level: 2 },
  severe_pain: { label: "ألم شديد (7–10)", level: 2 }, bleeding: { label: "نزيف نشط", level: 2 }, overdose: { label: "تسمم / جرعة زائدة", level: 2 },
  pregnancy: { label: "حمل مع نزيف أو ألم", level: 2 }, suicidal: { label: "خطر إيذاء النفس", level: 2 },
}
export const ESI_TARGET_MIN: Record<number, number> = { 1: 0, 2: 10, 3: 30, 4: 60, 5: 120 }

/** المستوى المقترح: علامة خطر ⇐ 1/2؛ وإلا حسب الموارد المتوقعة (0 ⇐ 5، 1 ⇐ 4، 2+ ⇐ 3) مع رفع 3 إلى 2 عند علامات حيوية خطرة */
export function suggestEsi(signs: string[], resources: number, vitals: any) {
  const levels = signs.map((key) => DANGER_SIGNS[key]?.level).filter(Boolean) as number[]
  if (levels.includes(1)) return 1
  if (levels.includes(2)) return 2
  if (resources <= 0) return 5
  if (resources === 1) return 4
  const pulse = num(vitals?.pulse), resp = num(vitals?.resp_rate), spo2 = num(vitals?.spo2)
  if ((pulse && pulse > 100) || (resp && resp > 20) || (spo2 && spo2 < 92)) return 2
  return 3
}

export async function registerEmergency(input: any, userId: string, branchId: number | null) {
  await ensureHospitalTables()
  const patientId = idOrNull(input.patient_id)
  if (!patientId) throw new HospitalError("اختر المريض")
  const complaint = text(input.chief_complaint, 1000)
  if (!complaint) throw new HospitalError("اكتب الشكوى الرئيسية")
  const signs = (Array.isArray(input.danger_signs) ? input.danger_signs : []).map(String).filter((key: string) => key in DANGER_SIGNS)
  const resources = Math.max(0, Math.min(5, Math.round(num(input.resources))))
  const suggested = suggestEsi(signs, resources, input.vitals)
  const esi = Math.round(num(input.esi)) || suggested
  if (esi < 1 || esi > 5) throw new HospitalError("مستوى الفرز بين 1 و 5")
  const override = text(input.override_reason, 500)
  if (esi > suggested && !override) throw new HospitalError(`المستوى المقترح ${suggested} — اكتب سبب اختيار مستوى أقل خطورة`)
  return withTenantTransaction(async () => {
    const [busy] = (await sql`
      SELECT visit_no FROM hos_visits WHERE patient_id = ${patientId} AND kind = 'emergency' AND status IN ('waiting', 'in_progress')
        AND created_at > now() - interval '2 days' LIMIT 1
    `) as any[]
    if (busy) throw new HospitalError(`للمريض زيارة طوارئ مفتوحة (${busy.visit_no})`)
    const visitId = await createVisitInTx(patientId, idOrNull(input.doctor_id), "emergency", complaint, userId, branchId)
    await sql`
      INSERT INTO hos_triage (visit_id, esi, suggested_esi, danger_signs, resources, arrival_mode, override_reason, triaged_by)
      VALUES (${visitId}, ${esi}, ${suggested}, ${signs}::text[], ${resources}, ${text(input.arrival_mode, 20) || null}, ${esi > suggested ? override : null}, ${userId})
    `
    const v = input.vitals || {}
    if (["temperature", "pulse", "bp_systolic", "bp_diastolic", "resp_rate", "spo2", "glucose", "pain_score"].some((key) => v[key] !== "" && v[key] != null)) {
      await addVitals(visitId, v, userId)
    }
    const [visit] = (await sql`SELECT visit_no, queue_no FROM hos_visits WHERE id = ${visitId}`) as any[]
    return { visit_id: visitId, visit_no: visit.visit_no, queue_no: visit.queue_no, esi, suggested }
  })
}

/** إعادة الفرز (تغيّر الحالة) */
export async function retriage(visitId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const esi = Math.round(num(input.esi))
  if (esi < 1 || esi > 5) throw new HospitalError("مستوى الفرز بين 1 و 5")
  const reason = text(input.reason, 500)
  if (!reason) throw new HospitalError("اكتب سبب إعادة الفرز")
  const [row] = (await sql`UPDATE hos_triage SET esi = ${esi}, override_reason = ${reason}, triaged_by = ${userId} WHERE visit_id = ${visitId} RETURNING visit_id`) as any[]
  if (!row) throw new HospitalError("لا يوجد فرز لهذه الزيارة")
}

export async function assignErDoctor(visitId: number, doctorId: number | null) {
  await ensureHospitalTables()
  const [visit] = (await sql`SELECT kind, status FROM hos_visits WHERE id = ${visitId}`) as any[]
  if (!visit || visit.kind !== "emergency") throw new HospitalError("زيارة الطوارئ غير موجودة")
  if (!["waiting", "in_progress"].includes(visit.status)) throw new HospitalError("الزيارة مغلقة")
  if (doctorId) {
    const [doctor] = (await sql`SELECT is_active FROM hos_doctors WHERE id = ${doctorId}`) as any[]
    if (!doctor?.is_active) throw new HospitalError("الطبيب غير موجود أو موقوف")
  }
  await sql`UPDATE hos_visits SET doctor_id = ${doctorId} WHERE id = ${visitId}`
}

/** لوحة الطوارئ: الزيارات المفتوحة (أو المغلقة اليوم) مع المستوى والانتظار والتأخر عن الهدف */
export async function emergencyBoard(showClosed: boolean) {
  await ensureHospitalTables()
  const rows = (await sql`
    SELECT v.id AS visit_id, v.visit_no, v.queue_no, v.status, v.chief_complaint, v.created_at, v.closed_at, v.doctor_id, d.name AS doctor_name,
      p.id AS patient_id, p.full_name, p.mrn, p.gender, date_part('year', age(p.birth_date))::int AS age, p.allergies,
      t.esi, t.suggested_esi, t.danger_signs, t.resources, t.arrival_mode, t.override_reason, t.triaged_at, t.seen_at,
      EXTRACT(EPOCH FROM (COALESCE(t.seen_at, now()) - v.created_at))::int / 60 AS wait_min,
      (SELECT row_to_json(x) FROM (SELECT temperature, pulse, bp_systolic, bp_diastolic, resp_rate, spo2, pain_score FROM hos_vitals WHERE visit_id = v.id ORDER BY taken_at DESC LIMIT 1) x) AS last_vitals,
      EXISTS (SELECT 1 FROM hos_admissions a WHERE a.source_visit_id = v.id AND a.status <> 'cancelled') AS admitted
    FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id LEFT JOIN hos_triage t ON t.visit_id = v.id LEFT JOIN hos_doctors d ON d.id = v.doctor_id
    WHERE v.kind = 'emergency' AND v.status <> 'cancelled'
      AND (v.status IN ('waiting', 'in_progress') OR (${showClosed} AND v.visit_date = CURRENT_DATE))
    ORDER BY CASE WHEN v.status IN ('waiting', 'in_progress') THEN 0 ELSE 1 END, COALESCE(t.esi, 3), v.created_at
  `) as any[]
  return rows.map((row) => {
    const target = ESI_TARGET_MIN[Number(row.esi) || 3]
    return { ...row, target_min: target, overdue: !row.seen_at && row.status === "waiting" && Number(row.wait_min) > target }
  })
}

// ------------------------------------------------------------------
// العمليات
// ------------------------------------------------------------------
export const SURGERY_STATUS = ["scheduled", "in_progress", "done", "cancelled"] as const
export const ANESTHESIA = ["general", "spinal", "epidural", "regional", "local", "sedation"] as const

export async function surgeryBoard(date: string) {
  await ensureHospitalTables()
  const day = dayOf(date)
  const [rooms, rows] = await Promise.all([
    sql`SELECT id, name FROM hos_or_rooms WHERE is_active ORDER BY id`,
    sql`
      SELECT s.id, s.surgery_no, s.status, s.surg_date, to_char(s.start_time, 'HH24:MI') AS start_time, s.duration_min, s.priority, s.procedure_name,
        s.anesthesia_type, s.fee, s.room_id, r.name AS room_name, s.surgeon_id, sd.name AS surgeon_name, ad.name AS assistant_name, an.name AS anesthetist_name,
        s.started_at, s.ended_at, s.visit_id, s.admission_id, a.admission_no, p.id AS patient_id, p.full_name, p.mrn, p.allergies
      FROM hos_surgeries s JOIN hos_patients p ON p.id = s.patient_id JOIN hos_or_rooms r ON r.id = s.room_id JOIN hos_doctors sd ON sd.id = s.surgeon_id
      LEFT JOIN hos_doctors ad ON ad.id = s.assistant_id LEFT JOIN hos_doctors an ON an.id = s.anesthetist_id LEFT JOIN hos_admissions a ON a.id = s.admission_id
      WHERE s.surg_date = ${day}::date ORDER BY s.start_time, r.id`,
  ])
  return { rooms, rows }
}

export async function listSurgeries(filters: { from?: string | null; to?: string | null; status?: string | null; patientId?: number | null }) {
  await ensureHospitalTables()
  return sql`
    SELECT s.id, s.surgery_no, s.status, s.surg_date, to_char(s.start_time, 'HH24:MI') AS start_time, s.duration_min, s.procedure_name, s.fee,
      r.name AS room_name, sd.name AS surgeon_name, p.full_name, p.mrn, s.cancel_reason, s.ended_at
    FROM hos_surgeries s JOIN hos_patients p ON p.id = s.patient_id JOIN hos_or_rooms r ON r.id = s.room_id JOIN hos_doctors sd ON sd.id = s.surgeon_id
    WHERE (${isoDate(filters.from)}::date IS NULL OR s.surg_date >= ${isoDate(filters.from)}::date)
      AND (${isoDate(filters.to)}::date IS NULL OR s.surg_date <= ${isoDate(filters.to)}::date)
      AND (${filters.status || null}::text IS NULL OR s.status = ${filters.status || null})
      AND (${filters.patientId || null}::int IS NULL OR s.patient_id = ${filters.patientId || null})
    ORDER BY s.surg_date DESC, s.start_time DESC LIMIT 1000
  `
}

export async function loadSurgery(id: number) {
  await ensureHospitalTables()
  const [row] = (await sql`
    SELECT s.*, to_char(s.start_time, 'HH24:MI') AS start_time, r.name AS room_name, sd.name AS surgeon_name, ad.name AS assistant_name, an.name AS anesthetist_name,
      a.admission_no, v.visit_no, p.full_name, p.mrn, p.gender, date_part('year', age(p.birth_date))::int AS age, p.allergies, p.blood_type, sv.name AS service_name
    FROM hos_surgeries s JOIN hos_patients p ON p.id = s.patient_id JOIN hos_or_rooms r ON r.id = s.room_id JOIN hos_doctors sd ON sd.id = s.surgeon_id
    LEFT JOIN hos_doctors ad ON ad.id = s.assistant_id LEFT JOIN hos_doctors an ON an.id = s.anesthetist_id LEFT JOIN hos_admissions a ON a.id = s.admission_id
    LEFT JOIN hos_visits v ON v.id = s.visit_id LEFT JOIN hos_services sv ON sv.id = s.service_id
    WHERE s.id = ${id}
  `) as any[]
  if (!row) throw new HospitalError("العملية غير موجودة")
  return row
}

/** جدولة/تعديل عملية: المريض المنوَّم تُربط بإدخاله؛ غير المنوَّم يُفتح له تسجيل «عملية يومية» تُفوتر عليه الأجرة */
export async function scheduleSurgery(input: any, userId: string, branchId: number | null) {
  await ensureHospitalTables()
  const id = idOrNull(input.id)
  const patientId = idOrNull(input.patient_id)
  const roomId = idOrNull(input.room_id)
  const surgeonId = idOrNull(input.surgeon_id)
  const assistantId = idOrNull(input.assistant_id)
  const anesthetistId = idOrNull(input.anesthetist_id)
  const date = isoDate(input.surg_date)
  const start = hhmm(input.start_time)
  const duration = Math.round(num(input.duration_min) || 60)
  const procedure = text(input.procedure_name, 250)
  const serviceId = idOrNull(input.service_id)
  const anesthesia = ANESTHESIA.includes(input.anesthesia_type) ? String(input.anesthesia_type) : null
  const priority = ["elective", "urgent", "emergency"].includes(input.priority) ? String(input.priority) : "elective"
  if (!patientId) throw new HospitalError("اختر المريض")
  if (!procedure) throw new HospitalError("اكتب اسم العملية")
  if (!roomId) throw new HospitalError("اختر غرفة العمليات")
  if (!surgeonId) throw new HospitalError("اختر الجرّاح")
  if (!date) throw new HospitalError("حدد تاريخ العملية")
  if (!start) throw new HospitalError("حدد وقت بدء العملية")
  if (duration < 10 || duration > 1440) throw new HospitalError("مدة العملية بين 10 و 1440 دقيقة")
  if (!id && date < today()) throw new HospitalError("لا تُجدول عملية في يوم سابق")
  if (assistantId && assistantId === surgeonId) throw new HospitalError("المساعد هو نفس الجرّاح")
  let fee = input.fee === "" || input.fee == null ? null : num(input.fee)
  if (fee != null && fee < 0) throw new HospitalError("الأجرة يجب ألا تكون سالبة")
  return withTenantTransaction(async () => {
    await sql`SELECT pg_advisory_xact_lock(827300, ${roomId})`
    await sql`SELECT pg_advisory_xact_lock(827301, ${surgeonId})`
    if (serviceId) {
      const [service] = (await sql`SELECT price, is_active FROM hos_services WHERE id = ${serviceId}`) as any[]
      if (!service?.is_active) throw new HospitalError("خدمة العملية غير موجودة أو موقوفة")
      if (fee == null) fee = await itemPrice("service", serviceId, await patientPriceContext(patientId, surgeonId))
    }
    const [room] = (await sql`SELECT is_active FROM hos_or_rooms WHERE id = ${roomId}`) as any[]
    if (!room?.is_active) throw new HospitalError("غرفة العمليات غير موجودة أو موقوفة")
    const overlap = (column: string, value: number) => sql.unsafe(`
      SELECT s.surgery_no, to_char(s.start_time, 'HH24:MI') AS t FROM hos_surgeries s
      WHERE s.${column} = $1 AND s.surg_date = $2::date AND s.status IN ('scheduled', 'in_progress') AND s.id <> $3
        AND s.start_time < $4::time + make_interval(mins => $5) AND $4::time < s.start_time + make_interval(mins => s.duration_min) LIMIT 1`,
      [value, date, id || 0, start, duration] as any[]) as Promise<any[]>
    const [roomClash] = await overlap("room_id", roomId)
    if (roomClash) throw new HospitalError(`الغرفة محجوزة بعملية ${roomClash.surgery_no} الساعة ${roomClash.t}`)
    const [surgeonClash] = await overlap("surgeon_id", surgeonId)
    if (surgeonClash) throw new HospitalError(`الجرّاح لديه عملية ${surgeonClash.surgery_no} الساعة ${surgeonClash.t}`)
    const values = {
      room_id: roomId, surgeon_id: surgeonId, assistant_id: assistantId, anesthetist_id: anesthetistId, anesthesia_type: anesthesia, procedure_name: procedure,
      service_id: serviceId, fee: fee ?? 0, surg_date: date, start_time: start, duration_min: duration, priority,
    }
    if (id) {
      const [current] = (await sql`SELECT status, patient_id FROM hos_surgeries WHERE id = ${id} FOR UPDATE`) as any[]
      if (!current) throw new HospitalError("العملية غير موجودة")
      if (current.status !== "scheduled") throw new HospitalError("تُعدَّل العملية المجدولة فقط")
      if (Number(current.patient_id) !== patientId) throw new HospitalError("لا يُغيَّر مريض العملية — ألغها وجدول أخرى")
      const keys = Object.keys(values) as (keyof typeof values)[]
      await sql.unsafe(`UPDATE hos_surgeries SET ${keys.map((key, i) => `${key} = $${i + 1}`).join(", ")} WHERE id = $${keys.length + 1}`, [...keys.map((key) => values[key]), id] as any[])
      return { id }
    }
    const [admission] = (await sql`SELECT id, visit_id FROM hos_admissions WHERE patient_id = ${patientId} AND status = 'admitted'`) as any[]
    const visitId = admission ? Number(admission.visit_id) : await createVisitInTx(patientId, surgeonId, "surgery", procedure, userId, branchId)
    const no = await nextNo("surgery", "OR")
    const [row] = (await sql`
      INSERT INTO hos_surgeries (surgery_no, patient_id, visit_id, admission_id, room_id, surgeon_id, assistant_id, anesthetist_id, anesthesia_type, procedure_name,
        service_id, fee, surg_date, start_time, duration_min, priority, insert_user)
      VALUES (${no}, ${patientId}, ${visitId}, ${admission ? admission.id : null}, ${roomId}, ${surgeonId}, ${assistantId}, ${anesthetistId}, ${anesthesia}, ${procedure},
        ${serviceId}, ${fee ?? 0}, ${date}::date, ${start}::time, ${duration}, ${priority}, ${userId}) RETURNING id
    `) as any[]
    return { id: Number(row.id), surgery_no: no }
  })
}

/** بدء / إنهاء (تقرير العملية إجباري ⇐ بند الأجرة على التسجيل) / إلغاء (بسبب) */
export async function setSurgeryStatus(id: number, input: any, userId: string) {
  await ensureHospitalTables()
  const status = String(input.status || "")
  return withTenantTransaction(async () => {
    const [s] = (await sql`SELECT * FROM hos_surgeries WHERE id = ${id} FOR UPDATE`) as any[]
    if (!s) throw new HospitalError("العملية غير موجودة")
    if (status === "in_progress") {
      if (s.status !== "scheduled") throw new HospitalError("تبدأ العملية المجدولة فقط")
      const [busy] = (await sql`SELECT surgery_no FROM hos_surgeries WHERE room_id = ${s.room_id} AND status = 'in_progress' AND id <> ${id} LIMIT 1`) as any[]
      if (busy) throw new HospitalError(`الغرفة مشغولة بالعملية ${busy.surgery_no}`)
      await sql`UPDATE hos_surgeries SET status = 'in_progress', started_at = now() WHERE id = ${id}`
      await sql`UPDATE hos_visits SET status = 'in_progress' WHERE id = ${s.visit_id} AND status = 'waiting'`
      return { ok: true }
    }
    if (status === "done") {
      if (s.status !== "in_progress") throw new HospitalError("ابدأ العملية أولاً")
      const note = text(input.operative_note, 8000)
      if (!note) throw new HospitalError("اكتب تقرير العملية")
      await sql`UPDATE hos_surgeries SET status = 'done', ended_at = now(), operative_note = ${note} WHERE id = ${id}`
      if (num(s.fee) > 0) {
        const [service] = s.service_id ? ((await sql`SELECT product_id FROM hos_services WHERE id = ${s.service_id}`) as any[]) : [null]
        await addChargeInTx({ visitId: Number(s.visit_id), source: "surgery", sourceId: id, description: `عملية — ${s.procedure_name}`, unitPrice: num(s.fee), productId: service?.product_id ? Number(service.product_id) : null, userId })
      }
      return { ok: true }
    }
    if (status === "cancelled") {
      if (!["scheduled", "in_progress"].includes(s.status)) throw new HospitalError("لا تُلغى عملية منتهية أو ملغاة")
      const reason = text(input.reason, 500)
      if (!reason) throw new HospitalError("اكتب سبب الإلغاء")
      await sql`UPDATE hos_surgeries SET status = 'cancelled', cancel_reason = ${reason} WHERE id = ${id}`
      // تسجيل العملية اليومية بلا بنود أخرى يُلغى معها
      await sql`
        UPDATE hos_visits v SET status = 'cancelled', cancel_reason = ${reason} WHERE v.id = ${s.visit_id} AND v.kind = 'surgery'
          AND NOT EXISTS (SELECT 1 FROM hos_surgeries o WHERE o.visit_id = v.id AND o.status <> 'cancelled')
          AND NOT EXISTS (SELECT 1 FROM hos_charges c WHERE c.visit_id = v.id AND NOT c.cancelled)
          AND NOT EXISTS (SELECT 1 FROM hos_visit_services x WHERE x.visit_id = v.id)
      `
      return { ok: true }
    }
    throw new HospitalError("حالة غير صحيحة")
  })
}

/** تعديل تقرير عملية منتهية (للجرّاح) */
export async function saveOperativeNote(id: number, note: string) {
  await ensureHospitalTables()
  const value = text(note, 8000)
  if (!value) throw new HospitalError("اكتب تقرير العملية")
  const [row] = (await sql`UPDATE hos_surgeries SET operative_note = ${value} WHERE id = ${id} AND status = 'done' RETURNING id`) as any[]
  if (!row) throw new HospitalError("يُعدّل تقرير العملية المنتهية فقط")
}
