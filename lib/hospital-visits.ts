import sql, { withTenantTransaction } from "@/lib/database"
import { checkPrescription } from "@/lib/hospital-safety"
import { syncLabRadFees } from "@/lib/hospital-doctor-fees"
import { ensureHospitalTables, getHospitalSettings, HospitalError, idOrNull, isoDate, itemPrice, itemPrices, nextNo, num, numOrNull, text, today, visitPriceContext } from "@/lib/hospitals"

// التسجيل والزيارة الخارجية: مكتب التسجيل (بنود اليوم)، نموذج التسجيل، صفحة الطبيب (الملاحظات، العلامات الحيوية، التشخيص،
// الخدمات، طلبات المختبر والأشعة، الوصفات)، محطة التمريض، وقوائم عمل المختبر والأشعة.

export const VISIT_STATUS = ["waiting", "in_progress", "done", "cancelled"] as const

const dayOf = (value: unknown) => isoDate(value) || today()

/** تغطية التأمين الفعّالة لتسجيل: تأمين نموذج التسجيل يتقدّم على تأمين الملف (ويُهمل انتهاؤه — الموظف رأى البطاقة/الوصل) */
export const COVERAGE_SQL = `
  CASE WHEN v.insurance_set THEN
         CASE WHEN v.insurer_id IS NULL THEN 0
              WHEN v.insurer_id = p.insurer_id THEN COALESCE(p.coverage_percent, vi.default_coverage, 0)
              ELSE COALESCE(vi.default_coverage, 0) END
       WHEN p.insurer_id IS NULL OR (p.insurance_expiry IS NOT NULL AND p.insurance_expiry < CURRENT_DATE) THEN 0
       ELSE COALESCE(p.coverage_percent, pi.default_coverage, 0) END`
export const COVERAGE_INSURER_SQL = `CASE WHEN v.insurance_set THEN v.insurer_id
       WHEN p.insurance_expiry IS NOT NULL AND p.insurance_expiry < CURRENT_DATE THEN NULL ELSE p.insurer_id END`
export const COVERAGE_JOINS = `LEFT JOIN hos_insurers vi ON vi.id = v.insurer_id LEFT JOIN hos_insurers pi ON pi.id = p.insurer_id`

/** بنود التسجيلات (كشفية/خدمة/مختبر/أشعة/دواء مصروف/إقامة سرير) — where شرط على v، billed = في فاتورة غير ملغاة.
 *  الإقامة: كل فترة سرير مغلقة (نقل/خروج) = عدد الليالي (الفترة الأولى ليلة واحدة على الأقل). لا كشفية لزيارة التنويم. */
export function linesSql(where: string) {
  return `
    SELECT x.*, EXISTS (SELECT 1 FROM hos_invoice_lines il JOIN hos_invoices i ON i.id = il.invoice_id
            WHERE il.source_type = x.kind AND il.source_id = x.line_id AND i.status <> 'cancelled') AS billed
    FROM (
      SELECT 'consultation'::text AS kind, v.id AS line_id, v.id AS visit_id, v.patient_id,
             CASE WHEN v.is_followup THEN 'مراجعة' ELSE 'كشفية' END || ' — ' || COALESCE(d.name, '') AS service,
             1::numeric AS quantity, COALESCE(CASE WHEN v.is_followup THEN d.followup_fee ELSE d.consultation_fee END, 0) AS price,
             NULL::int AS product_id, d.name AS doctor_name, u.full_name AS user_name, v.created_at, v.insert_user::text AS insert_user
      FROM hos_visits v LEFT JOIN hos_doctors d ON d.id = v.doctor_id LEFT JOIN user_settings u ON u.user_id::text = v.insert_user
      WHERE ${where} AND v.status <> 'cancelled' AND v.doctor_id IS NOT NULL AND v.kind NOT IN ('inpatient', 'surgery')
      UNION ALL
      SELECT 'service', vs.id, v.id, v.patient_id, s.name, vs.quantity, vs.unit_price, s.product_id, d.name, u.full_name, vs.created_at, vs.insert_user::text
      FROM hos_visit_services vs JOIN hos_visits v ON v.id = vs.visit_id JOIN hos_services s ON s.id = vs.service_id
      LEFT JOIN hos_doctors d ON d.id = v.doctor_id LEFT JOIN user_settings u ON u.user_id::text = vs.insert_user
      WHERE ${where} AND v.status <> 'cancelled'
      UNION ALL
      SELECT 'lab', i.id, v.id, v.patient_id, 'مختبر — ' || t.name, 1, i.price, NULL, d.name, u.full_name, o.ordered_at, o.insert_user::text
      FROM hos_lab_order_items i JOIN hos_lab_orders o ON o.id = i.lab_order_id JOIN hos_visits v ON v.id = o.visit_id JOIN hos_lab_tests t ON t.id = i.test_id
      LEFT JOIN hos_doctors d ON d.id = o.doctor_id LEFT JOIN user_settings u ON u.user_id::text = o.insert_user
      WHERE ${where} AND v.status <> 'cancelled' AND o.status <> 'cancelled'
      UNION ALL
      SELECT 'radiology', o.id, v.id, v.patient_id, 'أشعة — ' || e.name, 1, o.price, NULL, d.name, u.full_name, o.ordered_at, o.insert_user::text
      FROM hos_radiology_orders o JOIN hos_visits v ON v.id = o.visit_id JOIN hos_radiology_exams e ON e.id = o.exam_id
      LEFT JOIN hos_doctors d ON d.id = o.doctor_id LEFT JOIN user_settings u ON u.user_id::text = o.insert_user
      WHERE ${where} AND v.status <> 'cancelled' AND o.status <> 'cancelled'
      UNION ALL
      SELECT 'drug', ds.id, v.id, v.patient_id, ds.item_name, ds.quantity - ds.returned_qty, ds.unit_price, ds.product_id, d.name, u.full_name, ds.created_at, ds.insert_user::text
      FROM hos_dispenses ds JOIN hos_visits v ON v.id = ds.visit_id
      LEFT JOIN hos_doctors d ON d.id = v.doctor_id LEFT JOIN user_settings u ON u.user_id::text = ds.insert_user
      WHERE ${where} AND v.status <> 'cancelled' AND ds.quantity > ds.returned_qty
      UNION ALL
      SELECT 'bed', m.id, v.id, v.patient_id, 'إقامة — ' || w.name || ' / ' || b.code, n.nights, m.daily_price, NULL, d.name, u.full_name, m.from_at, m.insert_user::text
      FROM hos_bed_moves m JOIN hos_admissions a ON a.id = m.admission_id JOIN hos_visits v ON v.id = a.visit_id
      JOIN hos_beds b ON b.id = m.bed_id JOIN hos_wards w ON w.id = b.ward_id
      CROSS JOIN LATERAL (SELECT GREATEST(m.to_at::date - m.from_at::date, CASE WHEN m.is_first AND a.discharged_at IS NOT NULL AND a.discharged_at::date = a.admitted_at::date THEN 1 ELSE 0 END)::numeric AS nights) n
      LEFT JOIN hos_doctors d ON d.id = a.doctor_id LEFT JOIN user_settings u ON u.user_id::text = m.insert_user
      WHERE ${where} AND v.status <> 'cancelled' AND a.status <> 'cancelled' AND m.to_at IS NOT NULL AND n.nights > 0
      UNION ALL
      SELECT 'charge', c.id, v.id, v.patient_id, c.description, c.quantity, c.unit_price, c.product_id, d.name, u.full_name, c.created_at, c.insert_user::text
      FROM hos_charges c JOIN hos_visits v ON v.id = c.visit_id
      LEFT JOIN hos_doctors d ON d.id = v.doctor_id LEFT JOIN user_settings u ON u.user_id::text = c.insert_user
      WHERE ${where} AND v.status <> 'cancelled' AND NOT c.cancelled
    ) x`
}

// ------------------------------------------------------------------
// إنشاء تسجيل
// ------------------------------------------------------------------
export async function createVisitInTx(patientId: number, doctorId: number | null, kind: string, chiefComplaint: string | null, userId: string, branchId: number | null, visitDate: string | null = null) {
  const [patient] = (await sql`SELECT is_active, deceased_at FROM hos_patients WHERE id = ${patientId}`) as any[]
  if (!patient || !patient.is_active) throw new HospitalError("المريض غير موجود أو موقوف")
  if (patient.deceased_at) throw new HospitalError("المريض متوفى — لا يُفتح له تسجيل أو إدخال")
  let departmentId: number | null = null
  if (doctorId) {
    const [doctor] = (await sql`SELECT department_id, is_active FROM hos_doctors WHERE id = ${doctorId}`) as any[]
    if (!doctor || !doctor.is_active) throw new HospitalError("الطبيب غير موجود أو موقوف")
    departmentId = doctor.department_id ? Number(doctor.department_id) : null
  } else if (kind === "emergency") {
    const [dep] = (await sql`SELECT id FROM hos_departments WHERE kind = 'emergency' AND is_active ORDER BY id LIMIT 1`) as any[]
    departmentId = dep ? Number(dep.id) : null
  }
  const queueNo = await nextQueueNo(kind, doctorId, departmentId, visitDate)
  // مراجعة: زيارة سابقة غير مراجعة عند نفس الطبيب خلال مدة المراجعة
  let isFollowup = false
  if (doctorId && kind === "outpatient") {
    const [follow] = (await sql`
      SELECT EXISTS (SELECT 1 FROM hos_visits v JOIN hos_doctors d ON d.id = v.doctor_id
        WHERE v.patient_id = ${patientId} AND v.doctor_id = ${doctorId} AND v.status <> 'cancelled' AND NOT v.is_followup
          AND v.visit_date >= COALESCE(${visitDate}::date, CURRENT_DATE) - d.followup_days) AS yes
    `) as any[]
    isFollowup = Boolean(follow?.yes)
  }
  const visitNo = await nextNo("visit", "V")
  const [row] = (await sql`
    INSERT INTO hos_visits (visit_no, patient_id, doctor_id, department_id, kind, queue_no, is_followup, chief_complaint, insert_user, branch_id, visit_date)
    VALUES (${visitNo}, ${patientId}, ${doctorId}, ${departmentId}, ${kind}, ${queueNo}, ${isFollowup}, ${chiefComplaint}, ${userId}, ${branchId}, COALESCE(${visitDate}::date, CURRENT_DATE))
    RETURNING id
  `) as any[]
  return Number(row.id)
}

/** رقم الدور اليومي (الشامل: Orders 0/1/2/3). الخارجي يتبع إعداد queue_mode؛ غيره دور لكل طبيب. قفل لكل نطاق حتى لا يتكرر الرقم.
 *  queue_with_appointments: الدور يبدأ بعد عدد المواعيد المحجوزة لليوم في النطاق نفسه (أرقامها محجوزة لأصحاب المواعيد). */
export async function nextQueueNo(kind: string, doctorId: number | null, departmentId: number | null, visitDate: string | null = null): Promise<number | null> {
  const settings = kind === "outpatient" ? await getHospitalSettings() : null
  const mode = settings?.queue_mode || "doctor"
  if (mode === "none") return null
  if (mode === "day") await sql`SELECT pg_advisory_xact_lock(827103, 0)`
  else if (mode === "department") await sql`SELECT pg_advisory_xact_lock(827102, ${departmentId ?? 0})`
  else await sql`SELECT pg_advisory_xact_lock(827100, ${doctorId ?? -(departmentId ?? 0)})`
  const [queue] = (await sql`
    SELECT COALESCE(MAX(queue_no), 0) AS n FROM hos_visits
    WHERE visit_date = COALESCE(${visitDate}::date, CURRENT_DATE) AND kind = ${kind} AND (
      ${mode} = 'day'
      OR (${mode} = 'department' AND department_id IS NOT DISTINCT FROM ${departmentId}::int)
      OR (${mode} = 'doctor' AND (doctor_id = ${doctorId} OR (${doctorId}::int IS NULL AND doctor_id IS NULL AND department_id IS NOT DISTINCT FROM ${departmentId}::int))))
  `) as any[]
  let base = Number(queue.n)
  if (settings?.queue_with_appointments) {
    const [appts] = (await sql`
      SELECT COUNT(*)::int AS n FROM hos_appointments a JOIN hos_doctors d ON d.id = a.doctor_id
      WHERE a.appt_date = COALESCE(${visitDate}::date, CURRENT_DATE) AND a.status <> 'cancelled' AND (
        ${mode} = 'day' OR (${mode} = 'department' AND d.department_id IS NOT DISTINCT FROM ${departmentId}::int) OR (${mode} = 'doctor' AND a.doctor_id = ${doctorId}))
    `) as any[]
    base = Math.max(base, Number(appts.n))
  }
  return base + 1
}

/** إعداد «لا تسجيل بلا هاتف»: هاتف أو جوال واحد على الأقل، والجوال (يبدأ بـ 05/059) 10 أرقام يبدأ بـ 0، والهاتف 7 أرقام على الأقل */
export async function assertPatientPhone(patientId: number) {
  const settings = await getHospitalSettings()
  if (!settings.require_phone) return
  const [patient] = (await sql`SELECT phone, phone2 FROM hos_patients WHERE id = ${patientId}`) as any[]
  const numbers = [patient?.phone, patient?.phone2].map((n) => String(n || "").replace(/[\s\-()]/g, "")).filter(Boolean)
  if (!numbers.length) throw new HospitalError("لا يمكن تسجيل مريض بدون رقم جوال أو هاتف — افتح ملف المريض وعبّئ الرقم")
  for (const n of numbers) {
    const digits = n.replace(/^\+/, "")
    if (!/^\d+$/.test(digits)) throw new HospitalError(`رقم الهاتف «${n}» غير صحيح — أرقام فقط`)
    if (digits.startsWith("05") && (digits.length !== 10)) throw new HospitalError(`رقم الجوال «${n}» غير صحيح — يجب أن يكون 10 خانات ويبدأ بـ 0`)
    if (digits.length < 7) throw new HospitalError(`رقم الهاتف «${n}» غير صحيح — 7 خانات على الأقل`)
  }
}

async function addServiceInTx(visitId: number, serviceId: number, quantity: number, note: string | null, userId: string) {
  const [visit] = (await sql`SELECT status FROM hos_visits WHERE id = ${visitId}`) as any[]
  if (!visit) throw new HospitalError("التسجيل غير موجود")
  if (visit.status === "cancelled") throw new HospitalError("التسجيل ملغى")
  const [service] = (await sql`SELECT price, is_active, name FROM hos_services WHERE id = ${serviceId}`) as any[]
  if (!service || !service.is_active) throw new HospitalError("الخدمة غير موجودة أو موقوفة")
  if (!(quantity > 0)) throw new HospitalError("الكمية يجب أن تكون أكبر من صفر")
  const price = await itemPrice("service", serviceId, await visitPriceContext(visitId))
  const [row] = (await sql`
    INSERT INTO hos_visit_services (visit_id, service_id, quantity, unit_price, note, insert_user)
    VALUES (${visitId}, ${serviceId}, ${quantity}, ${price}, ${note}, ${userId}) RETURNING id
  `) as any[]
  return Number(row.id)
}

export async function addVisitService(visitId: number, serviceId: number, quantity: number, note: string | null, userId: string) {
  await ensureHospitalTables()
  return withTenantTransaction(() => addServiceInTx(visitId, serviceId, quantity, note, userId))
}

export async function removeVisitService(lineId: number, onlyUserId: string | null = null) {
  await ensureHospitalTables()
  if (onlyUserId) {
    const [line] = (await sql`SELECT insert_user FROM hos_visit_services WHERE id = ${lineId}`) as any[]
    if (!line) throw new HospitalError("الخدمة غير موجودة")
    if (String(line.insert_user ?? "") !== onlyUserId) throw new HospitalError("يحذف الممرض الخدمات التي أضافها هو فقط")
  }
  const [billed] = (await sql`SELECT 1 FROM hos_invoice_lines il JOIN hos_invoices i ON i.id = il.invoice_id
    WHERE il.source_type = 'service' AND il.source_id = ${lineId} AND i.status <> 'cancelled' LIMIT 1`) as any[]
  if (billed) throw new HospitalError("الخدمة مفوترة — ألغِ الفاتورة أولاً")
  await sql`DELETE FROM hos_visit_services WHERE id = ${lineId}`
}

// ------------------------------------------------------------------
// مكتب التسجيل
// ------------------------------------------------------------------
export async function registrationDay(date: string) {
  await ensureHospitalTables()
  const day = dayOf(date)
  const patients = await sql`
    SELECT p.id, p.full_name, p.mrn, p.phone, COUNT(v.id)::int AS visits, MAX(v.created_at) AS last_at,
      COALESCE((SELECT SUM(i.patient_share) FROM hos_invoices i JOIN hos_visits vv ON vv.id = i.visit_id
                WHERE vv.patient_id = p.id AND vv.visit_date = ${day}::date AND i.status = 'posted'), 0)
      - COALESCE((SELECT SUM(pm.amount) FROM hos_payments pm JOIN hos_visits vv ON vv.id = pm.visit_id
                WHERE vv.patient_id = p.id AND vv.visit_date = ${day}::date AND COALESCE((SELECT status FROM voucher_header_tbl h WHERE h.id = pm.receipt_id), 2) <> 3), 0) AS due
    FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id
    WHERE v.visit_date = ${day}::date AND v.kind <> 'inpatient' AND v.status <> 'cancelled'
    GROUP BY p.id ORDER BY MAX(v.created_at) DESC
  `
  const lines = await sql.unsafe(`SELECT l.*, p.full_name AS patient_name FROM (${linesSql("v.visit_date = $1::date AND v.kind <> 'inpatient'")}) l
    JOIN hos_patients p ON p.id = l.patient_id ORDER BY l.created_at DESC LIMIT 500`, [day] as any[])
  return { date: day, patients, lines }
}

/** المبلغ المستحق على تسجيل = حصة المريض من فواتيره المرحّلة − المقبوض من سندات غير ملغاة */
const VISIT_DUE_SQL = `
  COALESCE((SELECT SUM(i.patient_share) FROM hos_invoices i WHERE i.visit_id = v.id AND i.status = 'posted'), 0)
  - COALESCE((SELECT SUM(pm.amount) FROM hos_payments pm LEFT JOIN voucher_header_tbl h ON h.id = pm.receipt_id
              WHERE pm.visit_id = v.id AND COALESCE(h.status, 2) <> 3), 0)`

export async function patientDay(patientId: number, date: string) {
  await ensureHospitalTables()
  const day = dayOf(date)
  const [patient] = (await sql`
    SELECT p.id, p.full_name, p.mrn, p.phone, p.gender, date_part('year', age(p.birth_date))::int AS age, i.name AS insurer_name, p.allergies,
      CASE WHEN p.insurer_id IS NULL OR (p.insurance_expiry IS NOT NULL AND p.insurance_expiry < CURRENT_DATE) THEN 0
           ELSE COALESCE(p.coverage_percent, i.default_coverage, 0) END AS coverage
    FROM hos_patients p LEFT JOIN hos_insurers i ON i.id = p.insurer_id WHERE p.id = ${patientId}
  `) as any[]
  if (!patient) throw new HospitalError("المريض غير موجود")
  const visits = await sql.unsafe(`
    SELECT v.id, v.visit_no, v.queue_no, v.status, v.is_followup, v.doctor_id, d.name AS doctor_name, v.insurance_set,
      COALESCE(vi.name, CASE WHEN v.insurance_set THEN NULL ELSE pi.name END) AS insurer_name,
      ${COVERAGE_SQL} AS coverage, ${VISIT_DUE_SQL} AS due
    FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id LEFT JOIN hos_doctors d ON d.id = v.doctor_id ${COVERAGE_JOINS}
    WHERE v.patient_id = $1 AND v.visit_date = $2::date AND v.kind <> 'inpatient' AND v.status <> 'cancelled' ORDER BY v.id
  `, [patientId, day] as any[])
  const lines = await sql.unsafe(`SELECT * FROM (${linesSql("v.patient_id = $1 AND v.visit_date = $2::date AND v.kind <> 'inpatient'")}) l ORDER BY l.visit_id, l.created_at`, [patientId, day] as any[])
  return { date: day, patient, visits, lines }
}

/** إضافة بند من المكتب: يُسجَّل المريض عند الطبيب اليوم إن لم يكن مسجلاً (الكشفية تلقائياً)، ثم تُضاف الخدمة */
export async function addRegistrationLine(input: any, userId: string, branchId: number | null, visitDate: string | null = null) {
  await ensureHospitalTables()
  const patientId = idOrNull(input.patient_id)
  const doctorId = idOrNull(input.doctor_id)
  const serviceId = idOrNull(input.service_id)
  if (!patientId) throw new HospitalError("اختر المريض")
  if (!doctorId) throw new HospitalError("اختر الطبيب")
  return withTenantTransaction(async () => {
    const [open] = (await sql`
      SELECT id FROM hos_visits WHERE patient_id = ${patientId} AND doctor_id = ${doctorId} AND visit_date = COALESCE(${visitDate}::date, CURRENT_DATE)
        AND kind <> 'inpatient' AND status IN ('waiting', 'in_progress') ORDER BY id DESC LIMIT 1
    `) as any[]
    let visitId = open ? Number(open.id) : 0
    const created = !visitId
    if (!visitId) { await assertPatientPhone(patientId); visitId = await createVisitInTx(patientId, doctorId, "outpatient", text(input.chief_complaint, 1000) || null, userId, branchId, visitDate) }
    const lineId = serviceId ? await addServiceInTx(visitId, serviceId, num(input.quantity) || 1, null, userId) : null
    return { visit_id: visitId, created, line_id: lineId }
  })
}

/** إلغاء تسجيل: فقط إن لم يُفوتر عليه شيء ولم يطلب الطبيب فحوصاً/أدوية */
export async function cancelRegistration(visitId: number, reason: string) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    const [visit] = (await sql`SELECT status FROM hos_visits WHERE id = ${visitId} FOR UPDATE`) as any[]
    if (!visit) throw new HospitalError("التسجيل غير موجود")
    if (visit.status === "cancelled") throw new HospitalError("التسجيل ملغى")
    if (visit.status === "done") throw new HospitalError("الزيارة منتهية — لا يمكن إلغاؤها")
    const [invoiced] = (await sql`SELECT 1 FROM hos_invoices WHERE visit_id = ${visitId} AND status <> 'cancelled' LIMIT 1`) as any[]
    if (invoiced) throw new HospitalError("على التسجيل فاتورة — ألغِ الفاتورة أولاً")
    const [orders] = (await sql`
      SELECT (SELECT COUNT(*) FROM hos_lab_orders WHERE visit_id = ${visitId} AND status <> 'cancelled')
           + (SELECT COUNT(*) FROM hos_radiology_orders WHERE visit_id = ${visitId} AND status <> 'cancelled')
           + (SELECT COUNT(*) FROM hos_prescriptions WHERE visit_id = ${visitId} AND status <> 'cancelled') AS n
    `) as any[]
    if (Number(orders.n)) throw new HospitalError("طلب الطبيب فحوصاً أو أدوية على هذا التسجيل — لا يمكن إلغاؤه")
    // الشامل: «هذا المريض عليه حركات» — كشف الطبيب (تشخيص/علامات/ملاحظات) يمنع الإلغاء أيضاً
    const [chart] = (await sql`
      SELECT EXISTS (SELECT 1 FROM hos_visit_diagnoses WHERE visit_id = ${visitId}) OR EXISTS (SELECT 1 FROM hos_vitals WHERE visit_id = ${visitId})
        OR EXISTS (SELECT 1 FROM hos_visits WHERE id = ${visitId} AND COALESCE(history, '') || COALESCE(examination, '') || COALESCE(plan, '') <> '') AS yes`) as any[]
    if (chart?.yes) throw new HospitalError("سُجّل للمريض كشف (تشخيص أو علامات حيوية أو ملاحظات) — لا يمكن إلغاء التسجيل")
    await sql`DELETE FROM hos_visit_services WHERE visit_id = ${visitId}`
    await sql`UPDATE hos_visits SET status = 'cancelled', cancel_reason = ${text(reason, 500) || "إلغاء"}, closed_at = now() WHERE id = ${visitId}`
  })
}

// ------------------------------------------------------------------
// نموذج التسجيل
// ------------------------------------------------------------------
const FORM_PATIENT_COLS = `p.id AS patient_id, p.mrn, p.full_name AS patient_name, p.gender, date_part('year', age(p.birth_date))::int AS age,
  p.phone, p.insurer_id AS patient_insurer_id, p.policy_no AS patient_card_no, p.coverage_percent, p.insurance_expiry,
  (p.insurance_expiry IS NOT NULL AND p.insurance_expiry < CURRENT_DATE) AS insurance_expired, p.account_id AS patient_account_id`

async function accountFor(patientAccountId: number | null) {
  if (patientAccountId) {
    const [row] = (await sql`SELECT code, name FROM account_tbl WHERE id = ${patientAccountId}`) as any[]
    return row || null
  }
  const [row] = (await sql`SELECT a.code, a.name FROM hos_settings s JOIN account_tbl a ON a.id = (s.value->>'patient_account_id')::int WHERE s.key = 'general'`) as any[]
  return row || null
}

/** على التسجيل خدمات (غير الكشفية): خدمة/مختبر/أشعة/دواء/رسوم — تمنع تغيير شركة التأمين. v = hos_visits */
const VISIT_HAS_SERVICES_SQL = `
  EXISTS (SELECT 1 FROM hos_visit_services vs WHERE vs.visit_id = v.id)
  OR EXISTS (SELECT 1 FROM hos_lab_orders o WHERE o.visit_id = v.id AND o.status <> 'cancelled')
  OR EXISTS (SELECT 1 FROM hos_radiology_orders o WHERE o.visit_id = v.id AND o.status <> 'cancelled')
  OR EXISTS (SELECT 1 FROM hos_dispenses ds WHERE ds.visit_id = v.id AND ds.quantity > ds.returned_qty)
  OR EXISTS (SELECT 1 FROM hos_charges c WHERE c.visit_id = v.id AND NOT c.cancelled)`

export async function registrationForm(visitId: number) {
  await ensureHospitalTables()
  const [visit] = (await sql.unsafe(`
    SELECT v.id, v.visit_no, v.queue_no, v.status, v.kind, v.is_followup, v.doctor_id, v.insurance_set, v.insurer_id, v.insurance_card_no,
      v.insurance_receipt_no, v.referred_to_doctor_id, v.chief_complaint, v.created_at, u.full_name AS user_name, ${FORM_PATIENT_COLS},
      EXISTS (SELECT 1 FROM hos_invoices i WHERE i.visit_id = v.id AND i.status <> 'cancelled') AS invoiced,
      (${VISIT_HAS_SERVICES_SQL}) AS has_services
    FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id LEFT JOIN user_settings u ON u.user_id::text = v.insert_user
    WHERE v.id = $1`, [visitId] as any[])) as any[]
  if (!visit) throw new HospitalError("التسجيل غير موجود")
  return { visit, account: await accountFor(visit.patient_account_id) }
}

export async function registrationFormList(date: string) {
  await ensureHospitalTables()
  return sql`SELECT id, visit_no FROM hos_visits WHERE visit_date = ${dayOf(date)}::date AND kind <> 'inpatient' AND status <> 'cancelled' ORDER BY id`
}

export async function findRegistration(no: string) {
  await ensureHospitalTables()
  const value = text(no, 20)
  if (!value) throw new HospitalError("اكتب رقم التسجيل")
  const [row] = (await sql`
    SELECT id FROM hos_visits WHERE kind <> 'inpatient' AND (lower(visit_no) = lower(${value}) OR visit_no ILIKE ${"%" + value})
    ORDER BY (lower(visit_no) = lower(${value})) DESC, id DESC LIMIT 1
  `) as any[]
  if (!row) throw new HospitalError("لا يوجد تسجيل بهذا الرقم")
  return { id: Number(row.id) }
}

export async function registrationDefaults(patientId: number, date: string | null = null) {
  await ensureHospitalTables()
  const [patient] = (await sql.unsafe(`SELECT ${FORM_PATIENT_COLS} FROM hos_patients p WHERE p.id = $1 AND p.is_active`, [patientId] as any[])) as any[]
  if (!patient) throw new HospitalError("المريض غير موجود أو موقوف")
  const todayRegs = await sql`
    SELECT v.id, v.visit_no, v.doctor_id, d.name AS doctor_name FROM hos_visits v LEFT JOIN hos_doctors d ON d.id = v.doctor_id
    WHERE v.patient_id = ${patientId} AND v.visit_date = ${dayOf(date)}::date AND v.kind <> 'inpatient' AND v.status <> 'cancelled' ORDER BY v.id
  `
  return { patient, today: todayRegs, account: await accountFor(patient.patient_account_id) }
}

export async function patientHistory(patientId: number, excludeVisitId: number | null) {
  await ensureHospitalTables()
  const ex = excludeVisitId || 0
  const visits = await sql`
    SELECT v.id, v.visit_date, v.visit_no, v.kind, v.status, v.doctor_id, v.cancel_reason, d.name AS doctor_name,
      NULLIF(concat_ws('، ',
        (SELECT string_agg(s.name || CASE WHEN vs.quantity <> 1 THEN ' ×' || trim_scale(vs.quantity)::text ELSE '' END, '، ' ORDER BY vs.id)
           FROM hos_visit_services vs JOIN hos_services s ON s.id = vs.service_id WHERE vs.visit_id = v.id),
        (SELECT string_agg(t.name, '، ') FROM hos_lab_orders o JOIN hos_lab_order_items i ON i.lab_order_id = o.id JOIN hos_lab_tests t ON t.id = i.test_id
           WHERE o.visit_id = v.id AND o.status <> 'cancelled'),
        (SELECT string_agg(e.name, '، ') FROM hos_radiology_orders o JOIN hos_radiology_exams e ON e.id = o.exam_id WHERE o.visit_id = v.id AND o.status <> 'cancelled')
      ), '') AS services
    FROM hos_visits v LEFT JOIN hos_doctors d ON d.id = v.doctor_id
    WHERE v.patient_id = ${patientId} AND v.id <> ${ex}
    ORDER BY v.visit_date DESC, v.id DESC LIMIT 200
  `
  const lines = await sql`
    SELECT x.* FROM (
      SELECT v.visit_date, v.visit_no, v.doctor_id, d.name AS doctor_name, s.name AS service, vs.quantity, vs.unit_price AS price
      FROM hos_visit_services vs JOIN hos_visits v ON v.id = vs.visit_id JOIN hos_services s ON s.id = vs.service_id LEFT JOIN hos_doctors d ON d.id = v.doctor_id
      WHERE v.patient_id = ${patientId} AND v.id <> ${ex} AND v.status <> 'cancelled'
      UNION ALL
      SELECT v.visit_date, v.visit_no, v.doctor_id, d.name, 'مختبر — ' || t.name, 1, i.price
      FROM hos_lab_order_items i JOIN hos_lab_orders o ON o.id = i.lab_order_id JOIN hos_visits v ON v.id = o.visit_id JOIN hos_lab_tests t ON t.id = i.test_id
      LEFT JOIN hos_doctors d ON d.id = v.doctor_id
      WHERE v.patient_id = ${patientId} AND v.id <> ${ex} AND v.status <> 'cancelled' AND o.status <> 'cancelled'
      UNION ALL
      SELECT v.visit_date, v.visit_no, v.doctor_id, d.name, 'أشعة — ' || e.name, 1, o.price
      FROM hos_radiology_orders o JOIN hos_visits v ON v.id = o.visit_id JOIN hos_radiology_exams e ON e.id = o.exam_id LEFT JOIN hos_doctors d ON d.id = v.doctor_id
      WHERE v.patient_id = ${patientId} AND v.id <> ${ex} AND v.status <> 'cancelled' AND o.status <> 'cancelled'
    ) x ORDER BY x.visit_date DESC LIMIT 500
  `
  return { visits, lines }
}

export async function saveRegistration(input: any, userId: string, branchId: number | null, visitDate: string | null = null) {
  await ensureHospitalTables()
  const id = idOrNull(input.id)
  const patientId = idOrNull(input.patient_id)
  const doctorId = idOrNull(input.doctor_id)
  if (!patientId) throw new HospitalError("اختر المريض")
  if (!doctorId) throw new HospitalError("اختر الطبيب المسؤول")
  const referred = idOrNull(input.referred_to_doctor_id)
  if (referred && referred === doctorId) throw new HospitalError("لا يُحوَّل المريض إلى الطبيب المسؤول نفسه")
  const insurer = idOrNull(input.insurer_id)
  const card = insurer ? text(input.insurance_card_no, 60) || null : null
  const receipt = insurer ? text(input.insurance_receipt_no, 60) || null : null
  if (insurer) {
    const [row] = (await sql`SELECT is_active FROM hos_insurers WHERE id = ${insurer}`) as any[]
    if (!row || !row.is_active) throw new HospitalError("شركة التأمين غير موجودة أو موقوفة")
  }
  return withTenantTransaction(async () => {
    if (id) {
      const [visit] = (await sql`SELECT patient_id, doctor_id, status, kind, visit_date::text AS visit_date, insurance_set, insurer_id FROM hos_visits WHERE id = ${id} FOR UPDATE`) as any[]
      if (!visit) throw new HospitalError("التسجيل غير موجود")
      if (visit.kind === "inpatient") throw new HospitalError("هذا تسجيل مريض داخلي")
      if (visit.status === "cancelled") throw new HospitalError("التسجيل ملغى")
      // شركة التأمين لا تتغير بعد إضافة خدمات للتسجيل (الأسعار والتغطية حُسبت عليها) — نفس القيمة المعروضة في النموذج
      const [current] = (await sql.unsafe(`SELECT CASE WHEN v.insurance_set THEN v.insurer_id ELSE p.insurer_id END AS insurer_id, (${VISIT_HAS_SERVICES_SQL}) AS has_services
        FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id WHERE v.id = $1`, [id] as any[])) as any[]
      if (current?.has_services && (idOrNull(current.insurer_id) ?? null) !== (insurer ?? null)) {
        throw new HospitalError("لا يمكن تغيير شركة التأمين — على التسجيل خدمات. احذف الخدمات أولاً")
      }
      if (Number(visit.patient_id) !== patientId) throw new HospitalError("لا يمكن تغيير مريض تسجيل محفوظ — ألغِ التسجيل وسجّل من جديد")
      if (Number(visit.doctor_id) !== doctorId) {
        if (visit.status !== "waiting") throw new HospitalError("لا يُغيَّر الطبيب بعد أن بدأ الكشف")
        const [invoiced] = (await sql`SELECT 1 FROM hos_invoices WHERE visit_id = ${id} AND status <> 'cancelled' LIMIT 1`) as any[]
        if (invoiced) throw new HospitalError("لا يُغيَّر الطبيب بعد الفوترة — ألغِ الفاتورة أولاً")
        const [doctor] = (await sql`SELECT department_id, is_active FROM hos_doctors WHERE id = ${doctorId}`) as any[]
        if (!doctor || !doctor.is_active) throw new HospitalError("الطبيب غير موجود أو موقوف")
        const queueNo = await nextQueueNo("outpatient", doctorId, doctor.department_id ? Number(doctor.department_id) : null, visit.visit_date)
        await sql`UPDATE hos_visits SET doctor_id = ${doctorId}, department_id = ${doctor.department_id}, queue_no = ${queueNo} WHERE id = ${id}`
      }
      await sql`UPDATE hos_visits SET insurance_set = true, insurer_id = ${insurer}, insurance_card_no = ${card}, insurance_receipt_no = ${receipt},
        referred_to_doctor_id = ${referred} WHERE id = ${id}`
      return { id, created: false }
    }
    const [dup] = (await sql`
      SELECT visit_no FROM hos_visits WHERE patient_id = ${patientId} AND doctor_id = ${doctorId} AND visit_date = COALESCE(${visitDate}::date, CURRENT_DATE)
        AND kind <> 'inpatient' AND status IN ('waiting', 'in_progress') LIMIT 1
    `) as any[]
    if (dup) throw new HospitalError(`المريض مسجّل ${visitDate ? "في هذا اليوم" : "اليوم"} عند هذا الطبيب برقم ${dup.visit_no}`)
    await assertPatientPhone(patientId)
    const visitId = await createVisitInTx(patientId, doctorId, "outpatient", text(input.chief_complaint, 1000) || null, userId, branchId, visitDate)
    await sql`UPDATE hos_visits SET insurance_set = true, insurer_id = ${insurer}, insurance_card_no = ${card}, insurance_receipt_no = ${receipt},
      referred_to_doctor_id = ${referred} WHERE id = ${visitId}`
    return { id: visitId, created: true }
  })
}

// ------------------------------------------------------------------
// صفحة الطبيب
// ------------------------------------------------------------------
/** قائمة مرضى الطبيب: العيادة اليوم (أو تاريخ) — doctorId null = كل الأطباء (لمن يملك صلاحية الكل) */
export async function doctorQueue(doctorId: number | null, date: string, status: string | null) {
  await ensureHospitalTables()
  return sql`
    SELECT v.id, v.visit_no, v.queue_no, v.status, v.is_followup, v.created_at, v.chief_complaint, v.kind, COALESCE(ad.name, d.name) AS doctor_name,
      p.id AS patient_id, p.full_name, p.mrn, p.gender, date_part('year', age(p.birth_date))::int AS age, p.allergies,
      a.id AS admission_id, a.admission_no, w.name AS ward_name, b.code AS bed_code,
      (SELECT COUNT(*)::int FROM hos_lab_orders o WHERE o.visit_id = v.id AND o.status = 'completed') AS lab_ready,
      (SELECT COUNT(*)::int FROM hos_radiology_orders o WHERE o.visit_id = v.id AND o.status = 'reported') AS rad_ready
    FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id LEFT JOIN hos_doctors d ON d.id = v.doctor_id
    LEFT JOIN hos_admissions a ON a.visit_id = v.id AND a.status = 'admitted'
    LEFT JOIN hos_doctors ad ON ad.id = a.doctor_id LEFT JOIN hos_wards w ON w.id = a.ward_id LEFT JOIN hos_beds b ON b.id = a.bed_id
    WHERE v.status <> 'cancelled'
      AND ((v.kind <> 'inpatient' AND v.visit_date = ${dayOf(date)}::date) OR (v.kind = 'inpatient' AND a.id IS NOT NULL))
      AND (${doctorId}::int IS NULL OR v.doctor_id = ${doctorId} OR v.referred_to_doctor_id = ${doctorId} OR a.doctor_id = ${doctorId})
      AND (${status}::text IS NULL OR v.status = ${status})
    ORDER BY (a.id IS NOT NULL), CASE v.status WHEN 'in_progress' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, v.queue_no NULLS LAST, v.id
  `
}

export async function loadVisit(visitId: number) {
  await ensureHospitalTables()
  const [visit] = (await sql`
    SELECT v.*, d.name AS doctor_name, rd.name AS referred_doctor_name, dp.name AS department_name
    FROM hos_visits v LEFT JOIN hos_doctors d ON d.id = v.doctor_id LEFT JOIN hos_doctors rd ON rd.id = v.referred_to_doctor_id
    LEFT JOIN hos_departments dp ON dp.id = v.department_id WHERE v.id = ${visitId}
  `) as any[]
  if (!visit) throw new HospitalError("الزيارة غير موجودة")
  const [patient] = (await sql`
    SELECT p.*, date_part('year', age(p.birth_date))::int AS age, i.name AS insurer_name FROM hos_patients p
    LEFT JOIN hos_insurers i ON i.id = p.insurer_id WHERE p.id = ${visit.patient_id}
  `) as any[]
  const [vitals, diagnoses, services, labOrders, radiology, prescriptions, nurseNotes, history, allergyList] = await Promise.all([
    sql`SELECT v.*, u.full_name AS user_name FROM hos_vitals v LEFT JOIN user_settings u ON u.user_id::text = v.insert_user WHERE v.visit_id = ${visitId} ORDER BY v.taken_at DESC`,
    sql`SELECT vd.*, dg.code, dg.name FROM hos_visit_diagnoses vd JOIN hos_diagnoses dg ON dg.id = vd.diagnosis_id WHERE vd.visit_id = ${visitId} ORDER BY vd.is_primary DESC, vd.id`,
    sql`SELECT vs.*, s.name AS service_name, u.full_name AS user_name, EXISTS (SELECT 1 FROM hos_invoice_lines il JOIN hos_invoices i ON i.id = il.invoice_id
          WHERE il.source_type = 'service' AND il.source_id = vs.id AND i.status <> 'cancelled') AS billed
        FROM hos_visit_services vs JOIN hos_services s ON s.id = vs.service_id LEFT JOIN user_settings u ON u.user_id::text = vs.insert_user
        WHERE vs.visit_id = ${visitId} ORDER BY vs.id`,
    labOrderRows("o.visit_id = $1", [visitId]),
    radiologyRows("o.visit_id = $1", [visitId]),
    prescriptionRows(visitId),
    sql`SELECT n.*, u.full_name AS user_name FROM hos_nurse_notes n LEFT JOIN user_settings u ON u.user_id::text = n.insert_user WHERE n.visit_id = ${visitId} ORDER BY n.created_at DESC`,
    sql`SELECT v.id, v.visit_no, v.visit_date, v.status, d.name AS doctor_name,
          (SELECT string_agg(dg.name, '، ') FROM hos_visit_diagnoses vd JOIN hos_diagnoses dg ON dg.id = vd.diagnosis_id WHERE vd.visit_id = v.id) AS diagnoses
        FROM hos_visits v LEFT JOIN hos_doctors d ON d.id = v.doctor_id
        WHERE v.patient_id = ${visit.patient_id} AND v.id <> ${visitId} AND v.status <> 'cancelled' ORDER BY v.visit_date DESC, v.id DESC LIMIT 30`,
    sql`SELECT id, allergen, kind, reaction, severity FROM hos_patient_allergies WHERE patient_id = ${visit.patient_id} ORDER BY CASE severity WHEN 'severe' THEN 0 WHEN 'moderate' THEN 1 ELSE 2 END, allergen`,
  ])
  return { visit, patient, allergy_list: allergyList, vitals, diagnoses, services, lab_orders: labOrders, radiology_orders: radiology, prescriptions, nurse_notes: nurseNotes, history }
}

async function labOrderRows(where: string, params: unknown[]) {
  const orders = (await sql.unsafe(`
    SELECT o.*, d.name AS doctor_name, p.full_name AS patient_name, p.mrn, v.visit_no, a.seen_at AS nurse_seen_at, au.full_name AS nurse_seen_by
    FROM hos_lab_orders o JOIN hos_visits v ON v.id = o.visit_id JOIN hos_patients p ON p.id = v.patient_id LEFT JOIN hos_doctors d ON d.id = o.doctor_id
    LEFT JOIN hos_order_acks a ON a.kind = 'lab' AND a.order_id = o.id LEFT JOIN user_settings au ON au.user_id::text = a.seen_by
    WHERE ${where} ORDER BY o.ordered_at DESC
  `, params as any[])) as any[]
  if (!orders.length) return orders
  const items = (await sql`
    SELECT i.*, t.name AS test_name, t.unit, t.normal_range, t.sample_type, dv.code AS device_code FROM hos_lab_order_items i JOIN hos_lab_tests t ON t.id = i.test_id LEFT JOIN hos_devices dv ON dv.id = i.device_id
    WHERE i.lab_order_id = ANY(${orders.map((o) => Number(o.id))}::int[]) ORDER BY i.id
  `) as any[]
  return orders.map((o) => ({ ...o, items: items.filter((i) => Number(i.lab_order_id) === Number(o.id)) }))
}

function radiologyRows(where: string, params: unknown[]) {
  return sql.unsafe(`
    SELECT o.*, e.name AS exam_name, e.modality, d.name AS doctor_name, p.full_name AS patient_name, p.mrn, v.visit_no,
      a.seen_at AS nurse_seen_at, au.full_name AS nurse_seen_by
    FROM hos_radiology_orders o JOIN hos_radiology_exams e ON e.id = o.exam_id JOIN hos_visits v ON v.id = o.visit_id JOIN hos_patients p ON p.id = v.patient_id
    LEFT JOIN hos_doctors d ON d.id = o.doctor_id LEFT JOIN hos_order_acks a ON a.kind = 'radiology' AND a.order_id = o.id
    LEFT JOIN user_settings au ON au.user_id::text = a.seen_by
    WHERE ${where} ORDER BY o.ordered_at DESC
  `, params as any[]) as Promise<any[]>
}

async function prescriptionRows(visitId: number) {
  const rows = (await sql`
    SELECT r.*, d.name AS doctor_name, a.seen_at AS nurse_seen_at, au.full_name AS nurse_seen_by,
      (SELECT json_agg(json_build_object('kind', x.kind, 'severity', x.severity, 'message', x.message, 'blocking', x.blocking) ORDER BY x.id) FROM hos_prescription_alerts x WHERE x.prescription_id = r.id) AS alerts
    FROM hos_prescriptions r LEFT JOIN hos_doctors d ON d.id = r.doctor_id
    LEFT JOIN hos_order_acks a ON a.kind = 'prescription' AND a.order_id = r.id LEFT JOIN user_settings au ON au.user_id::text = a.seen_by
    WHERE r.visit_id = ${visitId} ORDER BY r.created_at DESC
  `) as any[]
  if (!rows.length) return rows
  const items = (await sql`SELECT * FROM hos_prescription_items WHERE prescription_id = ANY(${rows.map((r) => Number(r.id))}::int[]) ORDER BY id`) as any[]
  return rows.map((r) => ({ ...r, items: items.filter((i) => Number(i.prescription_id) === Number(r.id)) }))
}

async function openVisit(visitId: number) {
  const [visit] = (await sql`SELECT id, status, doctor_id FROM hos_visits WHERE id = ${visitId}`) as any[]
  if (!visit) throw new HospitalError("الزيارة غير موجودة")
  if (visit.status === "cancelled") throw new HospitalError("الزيارة ملغاة")
  return visit
}

export async function saveVisitNotes(visitId: number, input: any) {
  await ensureHospitalTables()
  await openVisit(visitId)
  await sql`
    UPDATE hos_visits SET chief_complaint = ${text(input.chief_complaint, 2000) || null}, history = ${text(input.history, 4000) || null},
      examination = ${text(input.examination, 4000) || null}, plan = ${text(input.plan, 4000) || null}, notes = ${text(input.notes, 4000) || null},
      status = CASE WHEN status = 'waiting' THEN 'in_progress' ELSE status END
    WHERE id = ${visitId}
  `
}

export async function setVisitStatus(visitId: number, status: string) {
  await ensureHospitalTables()
  if (!["waiting", "in_progress", "done"].includes(status)) throw new HospitalError("حالة غير صحيحة")
  await openVisit(visitId)
  await sql`UPDATE hos_visits SET status = ${status}, closed_at = ${status === "done" ? new Date() : null} WHERE id = ${visitId}`
  // الطوارئ: أول بدء معاينة = وقت رؤية الطبيب (مؤشر الوقت حتى الطبيب)
  if (status !== "waiting") await sql`UPDATE hos_triage SET seen_at = now() WHERE visit_id = ${visitId} AND seen_at IS NULL`
}

const VITAL_RANGES: Record<string, [number, number, string]> = {
  temperature: [30, 45, "الحرارة"], pulse: [20, 250, "النبض"], bp_systolic: [50, 260, "الضغط الانقباضي"], bp_diastolic: [30, 160, "الضغط الانبساطي"],
  resp_rate: [4, 80, "التنفس"], spo2: [40, 100, "الأكسجين"], weight: [0.3, 400, "الوزن"], height: [20, 250, "الطول"], glucose: [10, 1000, "السكر"], pain_score: [0, 10, "الألم"],
}
export async function addVitals(visitId: number, input: any, userId: string) {
  await ensureHospitalTables()
  await openVisit(visitId)
  const v: Record<string, number | null> = {}
  for (const [key, [min, max, label]] of Object.entries(VITAL_RANGES)) {
    v[key] = numOrNull(input[key])
    if (v[key] != null && (v[key]! < min || v[key]! > max)) throw new HospitalError(`${label} خارج المدى المعقول (${min} - ${max})`)
  }
  const avpu = ["A", "C", "V", "P", "U"].includes(String(input.avpu || "").toUpperCase()) ? String(input.avpu).toUpperCase() : null
  if (Object.values(v).every((value) => value == null) && !avpu) throw new HospitalError("أدخل قراءة واحدة على الأقل")
  const [row] = (await sql`
    INSERT INTO hos_vitals (visit_id, temperature, pulse, bp_systolic, bp_diastolic, resp_rate, spo2, weight, height, glucose, pain_score, note, insert_user, avpu, on_oxygen)
    VALUES (${visitId}, ${v.temperature}, ${v.pulse}, ${v.bp_systolic}, ${v.bp_diastolic}, ${v.resp_rate}, ${v.spo2}, ${v.weight}, ${v.height}, ${v.glucose},
      ${v.pain_score}, ${text(input.note, 500) || null}, ${userId}, ${avpu}, ${input.on_oxygen === true || input.on_oxygen === "true"})
    RETURNING news2, news2_risk
  `) as any[]
  return row as { news2: number | null; news2_risk: string | null }
}

export async function saveDiagnoses(visitId: number, lines: any[]) {
  await ensureHospitalTables()
  await openVisit(visitId)
  const clean = (Array.isArray(lines) ? lines : []).map((line) => ({ id: idOrNull(line.diagnosis_id), primary: Boolean(line.is_primary), note: text(line.note, 500) || null }))
    .filter((line) => line.id)
  if (new Set(clean.map((line) => line.id)).size !== clean.length) throw new HospitalError("التشخيص مكرر")
  if (clean.length && !clean.some((line) => line.primary)) clean[0].primary = true
  if (clean.filter((line) => line.primary).length > 1) throw new HospitalError("تشخيص رئيسي واحد فقط")
  await withTenantTransaction(async () => {
    await sql`DELETE FROM hos_visit_diagnoses WHERE visit_id = ${visitId}`
    for (const line of clean) await sql`INSERT INTO hos_visit_diagnoses (visit_id, diagnosis_id, is_primary, note) VALUES (${visitId}, ${line.id}, ${line.primary}, ${line.note})`
  })
}

/** الطبيب الذي يطلب: طبيب المستخدم إن وُجد، وإلا طبيب الزيارة */
async function orderingDoctor(visit: any, userDoctorId: number | null) {
  return userDoctorId || (visit.doctor_id ? Number(visit.doctor_id) : null)
}

export async function orderLab(visitId: number, input: any, userId: string, userDoctorId: number | null) {
  await ensureHospitalTables()
  const visit = await openVisit(visitId)
  const ids = [...new Set((Array.isArray(input.test_ids) ? input.test_ids : []).map(Number).filter((id: number) => id > 0))] as number[]
  if (!ids.length) throw new HospitalError("اختر فحصاً واحداً على الأقل")
  const priority = ["routine", "urgent", "stat"].includes(input.priority) ? input.priority : "routine"
  return withTenantTransaction(async () => {
    const tests = (await sql`SELECT id, price FROM hos_lab_tests WHERE id = ANY(${ids}::int[]) AND is_active`) as any[]
    if (tests.length !== ids.length) throw new HospitalError("فحص غير موجود أو موقوف")
    const orderNo = await nextNo("lab", "L")
    const doctorId = await orderingDoctor(visit, userDoctorId)
    const prices = await itemPrices("lab", ids, await visitPriceContext(visitId, doctorId))
    const [order] = (await sql`
      INSERT INTO hos_lab_orders (order_no, visit_id, doctor_id, priority, notes, insert_user)
      VALUES (${orderNo}, ${visitId}, ${doctorId}, ${priority}, ${text(input.notes, 1000) || null}, ${userId}) RETURNING id
    `) as any[]
    for (const test of tests) await sql`INSERT INTO hos_lab_order_items (lab_order_id, test_id, price) VALUES (${order.id}, ${test.id}, ${prices.get(Number(test.id)) ?? 0})`
    await sql`UPDATE hos_visits SET status = 'in_progress' WHERE id = ${visitId} AND status = 'waiting'`
    return { id: Number(order.id), order_no: orderNo }
  })
}

export async function orderRadiology(visitId: number, input: any, userId: string, userDoctorId: number | null) {
  await ensureHospitalTables()
  const visit = await openVisit(visitId)
  const ids = [...new Set((Array.isArray(input.exam_ids) ? input.exam_ids : []).map(Number).filter((id: number) => id > 0))] as number[]
  if (!ids.length) throw new HospitalError("اختر صورة أشعة واحدة على الأقل")
  const priority = ["routine", "urgent", "stat"].includes(input.priority) ? input.priority : "routine"
  return withTenantTransaction(async () => {
    const exams = (await sql`SELECT id, price FROM hos_radiology_exams WHERE id = ANY(${ids}::int[]) AND is_active`) as any[]
    if (exams.length !== ids.length) throw new HospitalError("صورة أشعة غير موجودة أو موقوفة")
    const doctorId = await orderingDoctor(visit, userDoctorId)
    const prices = await itemPrices("radiology", ids, await visitPriceContext(visitId, doctorId))
    for (const exam of exams) {
      const orderNo = await nextNo("radiology", "R")
      await sql`INSERT INTO hos_radiology_orders (order_no, visit_id, doctor_id, exam_id, price, priority, clinical_info, insert_user)
        VALUES (${orderNo}, ${visitId}, ${doctorId}, ${exam.id}, ${prices.get(Number(exam.id)) ?? 0}, ${priority}, ${text(input.clinical_info, 1000) || null}, ${userId})`
    }
    await sql`UPDATE hos_visits SET status = 'in_progress' WHERE id = ${visitId} AND status = 'waiting'`
    return { count: exams.length }
  })
}

/** إلغاء طلب لم يُنفَّذ ولم يُفوتر */
export async function cancelOrder(kind: "lab" | "radiology" | "prescription", id: number) {
  await ensureHospitalTables()
  if (kind === "lab") {
    const [order] = (await sql`SELECT status FROM hos_lab_orders WHERE id = ${id}`) as any[]
    if (!order) throw new HospitalError("الطلب غير موجود")
    if (order.status !== "ordered") throw new HospitalError("بدأ المختبر بالطلب — لا يمكن إلغاؤه")
    const [billed] = (await sql`SELECT 1 FROM hos_invoice_lines il JOIN hos_invoices i ON i.id = il.invoice_id JOIN hos_lab_order_items x ON x.id = il.source_id
      WHERE il.source_type = 'lab' AND x.lab_order_id = ${id} AND i.status <> 'cancelled' LIMIT 1`) as any[]
    if (billed) throw new HospitalError("الطلب مفوتر — ألغِ الفاتورة أولاً")
    await sql`UPDATE hos_lab_orders SET status = 'cancelled' WHERE id = ${id}`
  } else if (kind === "radiology") {
    const [order] = (await sql`SELECT status FROM hos_radiology_orders WHERE id = ${id}`) as any[]
    if (!order) throw new HospitalError("الطلب غير موجود")
    if (order.status !== "ordered") throw new HospitalError("بدأ قسم الأشعة بالطلب — لا يمكن إلغاؤه")
    const [billed] = (await sql`SELECT 1 FROM hos_invoice_lines il JOIN hos_invoices i ON i.id = il.invoice_id
      WHERE il.source_type = 'radiology' AND il.source_id = ${id} AND i.status <> 'cancelled' LIMIT 1`) as any[]
    if (billed) throw new HospitalError("الطلب مفوتر — ألغِ الفاتورة أولاً")
    await sql`UPDATE hos_radiology_orders SET status = 'cancelled' WHERE id = ${id}`
  } else {
    const [row] = (await sql`SELECT status FROM hos_prescriptions WHERE id = ${id}`) as any[]
    if (!row) throw new HospitalError("الوصفة غير موجودة")
    if (row.status !== "active") throw new HospitalError("الوصفة مصروفة أو ملغاة")
    await sql`UPDATE hos_prescriptions SET status = 'cancelled' WHERE id = ${id}`
  }
}

export async function savePrescription(visitId: number, input: any, userId: string, userDoctorId: number | null) {
  await ensureHospitalTables()
  const visit = await openVisit(visitId)
  const items = (Array.isArray(input.items) ? input.items : []).map((item: any) => ({
    product_id: idOrNull(item.product_id), drug_name: text(item.drug_name, 200), dose: text(item.dose, 60) || null, route: text(item.route, 30) || null,
    frequency: text(item.frequency, 60) || null, duration_days: numOrNull(item.duration_days), quantity: numOrNull(item.quantity), instructions: text(item.instructions, 500) || null,
  })).filter((item: any) => item.drug_name || item.product_id)
  if (!items.length) throw new HospitalError("أضف دواءً واحداً على الأقل")
  for (const item of items) {
    if (item.product_id && !item.drug_name) {
      const [product] = (await sql`SELECT product_name FROM products WHERE id = ${item.product_id}`) as any[]
      if (!product) throw new HospitalError("الصنف غير موجود")
      item.drug_name = String(product.product_name).slice(0, 200)
    }
    if (item.quantity != null && item.quantity <= 0) throw new HospitalError(`كمية ${item.drug_name} يجب أن تكون أكبر من صفر`)
    if (item.duration_days != null && (item.duration_days <= 0 || item.duration_days > 365)) throw new HospitalError(`مدة ${item.drug_name} بين 1 و 365 يوماً`)
  }
  // سلامة الوصفة (E1): الحساسية + التداخلات + التكرار — التنبيه المانع يحتاج سبب تجاوز، وكل التنبيهات تُحفظ مع الوصفة
  const alerts = await checkPrescription(visitId, items)
  const overrideReason = text(input.override_reason, 500)
  const blocking = alerts.filter((a) => a.blocking)
  if (blocking.length && overrideReason.length < 5) throw new HospitalError(`تنبيهات سلامة تمنع الحفظ (${blocking.length}) — اكتب سبب التجاوز: ${blocking[0].message}`)
  return withTenantTransaction(async () => {
    const [row] = (await sql`INSERT INTO hos_prescriptions (visit_id, doctor_id, notes, insert_user, override_reason) VALUES (${visitId}, ${await orderingDoctor(visit, userDoctorId)}, ${text(input.notes, 1000) || null}, ${userId}, ${blocking.length ? overrideReason : null}) RETURNING id`) as any[]
    for (const alert of alerts) {
      await sql`INSERT INTO hos_prescription_alerts (prescription_id, kind, severity, message, blocking, override_reason, created_by)
        VALUES (${row.id}, ${alert.kind}, ${alert.severity}, ${alert.message.slice(0, 500)}, ${alert.blocking}, ${alert.blocking ? overrideReason : null}, ${userId})`
    }
    for (const item of items) {
      await sql`INSERT INTO hos_prescription_items (prescription_id, product_id, drug_name, dose, route, frequency, duration_days, quantity, instructions)
        VALUES (${row.id}, ${item.product_id}, ${item.drug_name}, ${item.dose}, ${item.route}, ${item.frequency}, ${item.duration_days}, ${item.quantity}, ${item.instructions})`
    }
    await sql`UPDATE hos_visits SET status = 'in_progress' WHERE id = ${visitId} AND status = 'waiting'`
    return { id: Number(row.id), alerts: alerts.length }
  })
}

// ------------------------------------------------------------------
// محطة التمريض
// ------------------------------------------------------------------
export async function nurseStation(date: string, departmentId: number | null) {
  await ensureHospitalTables()
  return sql`
    SELECT v.id, v.visit_no, v.queue_no, v.status, v.created_at, d.name AS doctor_name, p.id AS patient_id, p.full_name, p.mrn, p.gender,
      date_part('year', age(p.birth_date))::int AS age, p.allergies,
      (SELECT COUNT(*)::int FROM hos_lab_orders o WHERE o.visit_id = v.id AND o.status <> 'cancelled'
         AND NOT EXISTS (SELECT 1 FROM hos_order_acks a WHERE a.kind = 'lab' AND a.order_id = o.id))
      + (SELECT COUNT(*)::int FROM hos_radiology_orders o WHERE o.visit_id = v.id AND o.status <> 'cancelled'
         AND NOT EXISTS (SELECT 1 FROM hos_order_acks a WHERE a.kind = 'radiology' AND a.order_id = o.id))
      + (SELECT COUNT(*)::int FROM hos_prescriptions r WHERE r.visit_id = v.id AND r.status <> 'cancelled'
         AND NOT EXISTS (SELECT 1 FROM hos_order_acks a WHERE a.kind = 'prescription' AND a.order_id = r.id)) AS pending,
      (SELECT MAX(taken_at) FROM hos_vitals x WHERE x.visit_id = v.id) AS last_vitals,
      a.id AS admission_id, a.admission_no, w.name AS ward_name, b.code AS bed_code
    FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id
    LEFT JOIN hos_admissions a ON a.visit_id = v.id AND a.status = 'admitted'
    LEFT JOIN hos_doctors d ON d.id = COALESCE(a.doctor_id, v.doctor_id) LEFT JOIN hos_wards w ON w.id = a.ward_id LEFT JOIN hos_beds b ON b.id = a.bed_id
    WHERE v.status <> 'cancelled'
      AND ((v.kind <> 'inpatient' AND v.visit_date = ${dayOf(date)}::date) OR (v.kind = 'inpatient' AND a.id IS NOT NULL))
      AND (${departmentId}::int IS NULL OR v.department_id = ${departmentId} OR w.department_id = ${departmentId})
    ORDER BY (a.id IS NOT NULL), pending DESC, v.queue_no NULLS LAST, v.id
  `
}

export async function ackOrders(input: any, userId: string) {
  await ensureHospitalTables()
  const rows = (Array.isArray(input.orders) ? input.orders : []).map((row: any) => ({ kind: String(row.kind), id: Number(row.id) }))
    .filter((row: any) => ["lab", "radiology", "prescription"].includes(row.kind) && row.id > 0)
  if (!rows.length) throw new HospitalError("لا طلبات للاطلاع")
  for (const row of rows) await sql`INSERT INTO hos_order_acks (kind, order_id, seen_by) VALUES (${row.kind}, ${row.id}, ${userId}) ON CONFLICT (kind, order_id) DO NOTHING`
  return { count: rows.length }
}

export async function addNurseNote(visitId: number, note: string, userId: string) {
  await ensureHospitalTables()
  await openVisit(visitId)
  const value = text(note, 4000)
  if (!value) throw new HospitalError("اكتب الملاحظة")
  await sql`INSERT INTO hos_nurse_notes (visit_id, note, insert_user) VALUES (${visitId}, ${value}, ${userId})`
}

// ------------------------------------------------------------------
// المختبر والأشعة
// ------------------------------------------------------------------
export async function labWorklist(filters: { status?: string | null; date?: string | null }) {
  await ensureHospitalTables()
  const status = filters.status || null
  const day = isoDate(filters.date)
  return labOrderRows("(($1::text IS NULL AND o.status IN ('ordered', 'collected')) OR o.status = $1) AND ($2::date IS NULL OR o.ordered_at::date = $2::date)", [status, day])
}

export async function collectLabOrder(orderId: number) {
  await ensureHospitalTables()
  const [order] = (await sql`UPDATE hos_lab_orders SET status = 'collected', collected_at = now() WHERE id = ${orderId} AND status = 'ordered' RETURNING id`) as any[]
  if (!order) throw new HospitalError("الطلب غير موجود أو سُحبت عينته")
}

/** حفظ النتائج: العلامة (مرتفع/منخفض) من حدود الفحص؛ اكتمال كل البنود = الطلب مكتمل */
export async function saveLabResults(orderId: number, input: any, userId: string) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    const [order] = (await sql`SELECT status FROM hos_lab_orders WHERE id = ${orderId} FOR UPDATE`) as any[]
    if (!order) throw new HospitalError("الطلب غير موجود")
    if (order.status === "cancelled") throw new HospitalError("الطلب ملغى")
    const items = (await sql`SELECT i.id, t.low, t.high FROM hos_lab_order_items i JOIN hos_lab_tests t ON t.id = i.test_id WHERE i.lab_order_id = ${orderId}`) as any[]
    for (const line of Array.isArray(input.items) ? input.items : []) {
      const item = items.find((row) => Number(row.id) === Number(line.id))
      if (!item) continue
      const result = text(line.result, 500)
      const value = Number(result)
      let flag: string | null = text(line.flag, 10) || null
      if (result && Number.isFinite(value) && !line.flag) {
        if (item.low != null && value < Number(item.low)) flag = "L"
        else if (item.high != null && value > Number(item.high)) flag = "H"
        else flag = "N"
      }
      // قيمة الجهاز التي لم يغيّرها الفني تبقى منسوبة للجهاز؛ التعديل اليدوي ينزع النسبة (D3)
      await sql`UPDATE hos_lab_order_items SET result = ${result || null}, flag = ${result ? flag : null}, result_note = ${text(line.result_note, 500) || null},
        resulted_at = CASE WHEN device_id IS NOT NULL AND result IS NOT DISTINCT FROM ${result || null} THEN resulted_at ELSE ${result ? new Date() : null}::timestamptz END,
        resulted_by = CASE WHEN device_id IS NOT NULL AND result IS NOT DISTINCT FROM ${result || null} THEN resulted_by ELSE ${result ? userId : null} END,
        device_id = CASE WHEN result IS NOT DISTINCT FROM ${result || null} THEN device_id ELSE NULL END WHERE id = ${item.id}`
    }
    const [left] = (await sql`SELECT COUNT(*)::int AS n FROM hos_lab_order_items WHERE lab_order_id = ${orderId} AND COALESCE(result, '') = ''`) as any[]
    const status = left.n ? (order.status === "ordered" ? "collected" : order.status === "completed" ? "collected" : order.status) : "completed"
    await sql`UPDATE hos_lab_orders SET status = ${status}, collected_at = COALESCE(collected_at, now()), completed_at = ${status === "completed" ? new Date() : null} WHERE id = ${orderId}`
    // أجر طبيب المختبر الذي أدخل النتيجة (إن كان البند مفوتراً)
    await syncLabRadFees(items.map((row) => ({ type: "lab" as const, id: Number(row.id) })), userId)
    return { status }
  })
}

export async function radiologyWorklist(filters: { status?: string | null; date?: string | null }) {
  await ensureHospitalTables()
  const status = filters.status || null
  const day = isoDate(filters.date)
  return radiologyRows("(($1::text IS NULL AND o.status IN ('ordered', 'performed')) OR o.status = $1) AND ($2::date IS NULL OR o.ordered_at::date = $2::date)", [status, day])
}

export async function saveRadiologyReport(orderId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const [order] = (await sql`SELECT status FROM hos_radiology_orders WHERE id = ${orderId}`) as any[]
  if (!order) throw new HospitalError("الطلب غير موجود")
  if (order.status === "cancelled") throw new HospitalError("الطلب ملغى")
  const findings = text(input.findings, 8000)
  const impression = text(input.impression, 4000)
  const finalize = Boolean(input.finalize)
  if (finalize && !impression) throw new HospitalError("اكتب الخلاصة (Impression) قبل اعتماد التقرير")
  const status = finalize ? "reported" : "performed"
  await withTenantTransaction(async () => {
    await sql`UPDATE hos_radiology_orders SET findings = ${findings || null}, impression = ${impression || null}, status = ${status},
      reported_at = ${finalize ? new Date() : null}, reported_by = ${finalize ? userId : null} WHERE id = ${orderId}`
    // أجر طبيب الأشعة الذي اعتمد التقرير (إن كان البند مفوتراً)
    await syncLabRadFees([{ type: "radiology", id: orderId }], userId)
  })
  return { status }
}
