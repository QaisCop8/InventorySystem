import sql, { withTenantTransaction } from "@/lib/database"
import { ensureHospitalTables, getHospitalSettings, HospitalError, idOrNull, isoDate, nextNo, num, text } from "@/lib/hospitals"
import { createVisitInTx, linesSql } from "@/lib/hospital-visits"

// المرحلة ب — التنويم: لوحة الأسرّة، الإدخال (مباشر أو من تسجيل عيادة)، النقل بين الأسرّة، الخروج مع ملخص،
// MAR (إعطاء الأدوية)، وصرف الصيدلية. لكل إدخال زيارة kind='inpatient' فيعمل عليها ملف الزيارة (ملاحظات، علامات،
// طلبات، وصفات، تمريض) والقبض كما في العيادات. البنود: إقامة السرير لكل فترة مغلقة، والأدوية المصروفة (lib/hospital-visits.ts linesSql).

export const BED_STATUS = ["available", "occupied", "cleaning", "maintenance"] as const
export const DISCHARGE_TYPES = ["home", "transfer", "against_advice", "death", "other"] as const
const MAR_STATUS = ["given", "held", "refused"] as const
/** مصدر الإدخال (الشامل: اتجاه التحويل) — الطبيب الخاص والمستشفى الخارجي يحتاجان اسم المحوِّل */
export const ADMISSION_SOURCES = ["er", "clinic", "private_doctor", "outside_hospital", "delivery_room", "delivery"] as const
export const COVERAGE_TYPES = ["percent", "class", "daily", "ceiling"] as const

/** حقول الإدخال الإدارية (مصدر، مرافق، درجة، تصنيف، اتفاقية، تغطية) — مشتركة بين الإدخال والتعديل */
async function admissionFields(input: any) {
  const source = ADMISSION_SOURCES.includes(input.source_kind) ? String(input.source_kind) : null
  const referrer = text(input.referrer_name, 150) || null
  if ((source === "private_doctor" || source === "outside_hospital") && !referrer) throw new HospitalError(source === "private_doctor" ? "اكتب اسم الطبيب المحوِّل" : "اكتب اسم المستشفى المحوِّل")
  const hasCompanion = input.has_companion === true || input.has_companion === "true"
  const companion = { name: hasCompanion ? text(input.companion_name, 150) || null : null, idNo: hasCompanion ? text(input.companion_id_no, 30) || null : null, relation: hasCompanion ? text(input.companion_relation, 40) || null : null }
  if (hasCompanion && !companion.name) throw new HospitalError("اكتب اسم المرافق")
  const roomClass = idOrNull(input.room_class_id), category = idOrNull(input.category_id)
  if (roomClass) { const [row] = (await sql`SELECT is_active FROM hos_room_classes WHERE id = ${roomClass}`) as any[]; if (!row) throw new HospitalError("درجة الغرفة غير موجودة") }
  if (category) { const [row] = (await sql`SELECT 1 FROM hos_admission_categories WHERE id = ${category}`) as any[]; if (!row) throw new HospitalError("تصنيف الإدخال غير موجود") }
  const withDeal = input.with_deal === true || input.with_deal === "true"
  const diagnosis = text(input.admit_diagnosis, 1000) || null
  if (withDeal && !diagnosis) throw new HospitalError("الإدخال باتفاقية يحتاج التشخيص")
  const coverageType = COVERAGE_TYPES.includes(input.coverage_type) ? String(input.coverage_type) : "percent"
  const money = (v: unknown) => (v === "" || v == null ? null : num(v))
  const percent = money(input.coverage_percent)
  if (percent != null && (percent < 0 || percent > 100)) throw new HospitalError("نسبة التغطية بين 0 و 100")
  const ceilings = { c1: money(input.ceiling_1), c2: money(input.ceiling_2), c3: money(input.ceiling_3), icu: money(input.ceiling_icu), amount: money(input.ceiling_amount) }
  if (Object.values(ceilings).some((v) => v != null && v < 0)) throw new HospitalError("السقوف لا تكون سالبة")
  if (coverageType === "class" && !roomClass) throw new HospitalError("التغطية حسب الدرجة تحتاج درجة الغرفة المستحقة")
  if (coverageType === "daily" && [ceilings.c1, ceilings.c2, ceilings.c3, ceilings.icu].every((v) => v == null)) throw new HospitalError("أدخل سقفاً يومياً لدرجة واحدة على الأقل")
  if (coverageType === "ceiling" && ceilings.amount == null) throw new HospitalError("أدخل سقف مبلغ التغطية")
  return {
    source, referrer: source === "private_doctor" || source === "outside_hospital" ? referrer : null, hasCompanion, companion, roomClass, category, withDeal, diagnosis,
    coveredCode: text(input.covered_code, 60) || null, coverageType, percent, ceilings,
    patientPaysExcess: !(input.patient_pays_excess === false || input.patient_pays_excess === "false"),
  }
}
type AdmissionFields = Awaited<ReturnType<typeof admissionFields>>
async function writeAdmissionFields(admissionId: number, f: AdmissionFields, userId: string | null) {
  await sql`UPDATE hos_admissions SET source_kind = ${f.source}, referrer_name = ${f.referrer}, has_companion = ${f.hasCompanion}, companion_name = ${f.companion.name},
    companion_id_no = ${f.companion.idNo}, companion_relation = ${f.companion.relation}, room_class_id = ${f.roomClass}, category_id = ${f.category}, with_deal = ${f.withDeal},
    admit_diagnosis = ${f.diagnosis}, covered_code = ${f.coveredCode}, coverage_type = ${f.coverageType}, coverage_percent = ${f.percent},
    ceiling_1 = ${f.ceilings.c1}, ceiling_2 = ${f.ceilings.c2}, ceiling_3 = ${f.ceilings.c3}, ceiling_icu = ${f.ceilings.icu}, ceiling_amount = ${f.ceilings.amount},
    patient_pays_excess = ${f.patientPaysExcess} WHERE id = ${admissionId}`
  if (userId) await sql`UPDATE hos_admissions SET update_user = ${userId}, updated_at = now() WHERE id = ${admissionId}`
}

// ------------------------------------------------------------------
// لوحة الأسرّة
// ------------------------------------------------------------------
export async function bedBoard() {
  await ensureHospitalTables()
  const beds = (await sql`
    SELECT b.id, b.code, b.room, b.status, b.ward_id, w.name AS ward_name, COALESCE(b.daily_price, w.daily_price) AS daily_price,
           a.id AS admission_id, a.admission_no, a.admitted_at, p.id AS patient_id, p.full_name AS patient_name, p.mrn, p.gender,
           date_part('year', age(p.birth_date))::int AS age, d.name AS doctor_name
    FROM hos_beds b JOIN hos_wards w ON w.id = b.ward_id
    LEFT JOIN hos_admissions a ON a.bed_id = b.id AND a.status = 'admitted'
    LEFT JOIN hos_patients p ON p.id = a.patient_id LEFT JOIN hos_doctors d ON d.id = a.doctor_id
    WHERE b.is_active AND w.is_active
    ORDER BY w.name, b.room NULLS LAST, b.code
  `) as any[]
  const wards = new Map<number, { id: number; name: string; beds: any[]; occupied: number }>()
  for (const bed of beds) {
    const ward = wards.get(Number(bed.ward_id)) || { id: Number(bed.ward_id), name: String(bed.ward_name), beds: [], occupied: 0 }
    // سرير بمريض = مشغول دائماً (حتى لو بقي status قديماً)
    if (bed.admission_id) bed.status = "occupied"
    if (bed.status === "occupied") ward.occupied++
    ward.beds.push(bed)
    wards.set(ward.id, ward)
  }
  return { wards: [...wards.values()] }
}

export async function setBedStatus(bedId: number, status: string) {
  await ensureHospitalTables()
  if (!["available", "cleaning", "maintenance"].includes(status)) throw new HospitalError("حالة السرير غير صحيحة")
  const [busy] = (await sql`SELECT 1 FROM hos_admissions WHERE bed_id = ${bedId} AND status = 'admitted'`) as any[]
  if (busy) throw new HospitalError("السرير مشغول بمريض — انقل المريض أو أخرجه أولاً")
  await sql`UPDATE hos_beds SET status = ${status} WHERE id = ${bedId}`
}

async function freeBed(bedId: number) {
  const [bed] = (await sql`SELECT b.id, b.status, b.is_active, COALESCE(b.daily_price, w.daily_price) AS price, w.is_active AS ward_active
    FROM hos_beds b JOIN hos_wards w ON w.id = b.ward_id WHERE b.id = ${bedId} FOR UPDATE OF b`) as any[]
  if (!bed || !bed.is_active || !bed.ward_active) throw new HospitalError("السرير غير موجود أو موقوف")
  const [busy] = (await sql`SELECT admission_no FROM hos_admissions WHERE bed_id = ${bedId} AND status = 'admitted'`) as any[]
  if (busy) throw new HospitalError(`السرير مشغول (إدخال ${busy.admission_no})`)
  if (bed.status === "maintenance") throw new HospitalError("السرير في الصيانة")
  return bed
}

// ------------------------------------------------------------------
// الإدخال، النقل، الخروج، الإلغاء
// ------------------------------------------------------------------
/** canReadmit: صلاحية «مكتب الدخول — تعديل» تسمح بإدخال مريض منوَّم أصلاً (الشامل: صلاحية 913) مع سبب */
export async function admitPatient(input: any, userId: string, branchId: number | null, canReadmit = false) {
  await ensureHospitalTables()
  const patientId = idOrNull(input.patient_id)
  const doctorId = idOrNull(input.doctor_id)
  const bedId = idOrNull(input.bed_id)
  const sourceVisitId = idOrNull(input.source_visit_id)
  if (!patientId) throw new HospitalError("اختر المريض")
  if (!doctorId) throw new HospitalError("اختر الطبيب المعالج")
  if (!bedId) throw new HospitalError("اختر السرير")
  const reason = text(input.reason, 2000)
  if (!reason) throw new HospitalError("اكتب سبب الإدخال")
  const insurer = idOrNull(input.insurer_id)
  if (!insurer && text(input.insurance_card_no, 60)) throw new HospitalError("رقم البطاقة يحتاج شركة التأمين")
  const fields = await admissionFields(input)
  const readmitReason = text(input.readmit_reason, 500)
  return withTenantTransaction(async () => {
    const [current] = (await sql`SELECT admission_no FROM hos_admissions WHERE patient_id = ${patientId} AND status = 'admitted'`) as any[]
    if (current && !canReadmit) throw new HospitalError(`المريض منوَّم حالياً (إدخال ${current.admission_no})`)
    if (current && readmitReason.length < 5) throw new HospitalError(`المريض منوَّم حالياً (إدخال ${current.admission_no}) — اكتب سبب إعادة الإدخال للمتابعة`)
    const bed = await freeBed(bedId)
    if (sourceVisitId) {
      const [source] = (await sql`SELECT patient_id, status FROM hos_visits WHERE id = ${sourceVisitId}`) as any[]
      if (!source || Number(source.patient_id) !== patientId) throw new HospitalError("تسجيل العيادة لا يخص هذا المريض")
    }
    const visitId = await createVisitInTx(patientId, doctorId, "inpatient", reason, userId, branchId)
    await sql`UPDATE hos_visits SET status = 'in_progress' WHERE id = ${visitId}`
    if (input.insurer_id !== undefined) {
      await sql`UPDATE hos_visits SET insurance_set = true, insurer_id = ${insurer}, insurance_card_no = ${insurer ? text(input.insurance_card_no, 60) || null : null} WHERE id = ${visitId}`
    }
    const admissionNo = await nextNo("admission", "A")
    const [ward] = (await sql`SELECT ward_id FROM hos_beds WHERE id = ${bedId}`) as any[]
    const [row] = (await sql`
      INSERT INTO hos_admissions (admission_no, patient_id, visit_id, source_visit_id, doctor_id, ward_id, bed_id, reason, admit_diagnosis, readmit_reason, insert_user)
      VALUES (${admissionNo}, ${patientId}, ${visitId}, ${sourceVisitId}, ${doctorId}, ${ward.ward_id}, ${bedId}, ${reason}, ${text(input.admit_diagnosis, 1000) || null}, ${current ? readmitReason : null}, ${userId})
      RETURNING id
    `) as any[]
    await writeAdmissionFields(Number(row.id), fields, null)
    await sql`INSERT INTO hos_bed_moves (admission_id, bed_id, daily_price, is_first, insert_user) VALUES (${row.id}, ${bedId}, ${num(bed.price)}, true, ${userId})`
    await sql`UPDATE hos_beds SET status = 'occupied' WHERE id = ${bedId}`
    return { id: Number(row.id), admission_no: admissionNo, visit_id: visitId }
  })
}

async function lockAdmitted(admissionId: number) {
  const [admission] = (await sql`SELECT * FROM hos_admissions WHERE id = ${admissionId} FOR UPDATE`) as any[]
  if (!admission) throw new HospitalError("الإدخال غير موجود")
  if (admission.status !== "admitted") throw new HospitalError(admission.status === "discharged" ? "المريض خرج" : "الإدخال ملغى")
  return admission
}

export async function transferBed(admissionId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const bedId = idOrNull(input.bed_id)
  if (!bedId) throw new HospitalError("اختر السرير الجديد")
  return withTenantTransaction(async () => {
    const admission = await lockAdmitted(admissionId)
    if (Number(admission.bed_id) === bedId) throw new HospitalError("المريض على هذا السرير")
    const bed = await freeBed(bedId)
    await sql`UPDATE hos_bed_moves SET to_at = now() WHERE admission_id = ${admissionId} AND to_at IS NULL`
    await sql`INSERT INTO hos_bed_moves (admission_id, bed_id, daily_price, note, insert_user) VALUES (${admissionId}, ${bedId}, ${num(bed.price)}, ${text(input.note, 500) || null}, ${userId})`
    const [ward] = (await sql`SELECT ward_id FROM hos_beds WHERE id = ${bedId}`) as any[]
    await sql`UPDATE hos_admissions SET bed_id = ${bedId}, ward_id = ${ward.ward_id} WHERE id = ${admissionId}`
    if (input.doctor_id) await sql`UPDATE hos_admissions SET doctor_id = ${idOrNull(input.doctor_id)} WHERE id = ${admissionId}`
    await sql`UPDATE hos_beds SET status = 'cleaning' WHERE id = ${admission.bed_id}`
    await sql`UPDATE hos_beds SET status = 'occupied' WHERE id = ${bedId}`
    return { ok: true }
  })
}

export async function dischargePatient(admissionId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const type = DISCHARGE_TYPES.includes(input.discharge_type) ? String(input.discharge_type) : ""
  if (!type) throw new HospitalError("اختر نوع الخروج")
  const summary = text(input.discharge_summary, 8000)
  if (!summary) throw new HospitalError("اكتب ملخص الخروج")
  return withTenantTransaction(async () => {
    const admission = await lockAdmitted(admissionId)
    await sql`UPDATE hos_bed_moves SET to_at = now() WHERE admission_id = ${admissionId} AND to_at IS NULL`
    await sql`UPDATE hos_admissions SET status = 'discharged', discharged_at = now(), discharge_type = ${type}, discharge_summary = ${summary}, discharge_user = ${userId}
      WHERE id = ${admissionId}`
    await sql`UPDATE hos_beds SET status = 'cleaning' WHERE id = ${admission.bed_id}`
    await sql`UPDATE hos_visits SET status = 'done', closed_at = now() WHERE id = ${admission.visit_id}`
    return { ok: true, visit_id: Number(admission.visit_id) }
  })
}

/** إلغاء إدخال خاطئ: فقط إن لم تُصدر له فاتورة ولم يُصرف له دواء */
export async function cancelAdmission(admissionId: number, reason: string) {
  await ensureHospitalTables()
  const why = text(reason, 500)
  if (!why) throw new HospitalError("اكتب سبب الإلغاء")
  return withTenantTransaction(async () => {
    const admission = await lockAdmitted(admissionId)
    const [invoiced] = (await sql`SELECT 1 FROM hos_invoices WHERE visit_id = ${admission.visit_id} AND status <> 'cancelled' LIMIT 1`) as any[]
    if (invoiced) throw new HospitalError("للإدخال فاتورة — ألغِ الفاتورة أولاً")
    const [dispensed] = (await sql`SELECT 1 FROM hos_dispenses WHERE visit_id = ${admission.visit_id} AND quantity > returned_qty LIMIT 1`) as any[]
    if (dispensed) throw new HospitalError("صُرفت أدوية لهذا الإدخال — أرجعها من الصيدلية أولاً")
    // الشامل: «هذا المريض عليه حركات لا يمكن حذفه»
    const [moves] = (await sql`
      SELECT (SELECT COUNT(*) FROM hos_lab_orders WHERE visit_id = ${admission.visit_id} AND status <> 'cancelled')
           + (SELECT COUNT(*) FROM hos_radiology_orders WHERE visit_id = ${admission.visit_id} AND status <> 'cancelled')
           + (SELECT COUNT(*) FROM hos_prescriptions WHERE visit_id = ${admission.visit_id} AND status <> 'cancelled')
           + (SELECT COUNT(*) FROM hos_visit_services WHERE visit_id = ${admission.visit_id})
           + (SELECT COUNT(*) FROM hos_charges WHERE visit_id = ${admission.visit_id} AND NOT cancelled) AS n`) as any[]
    if (Number(moves.n)) throw new HospitalError("على الإدخال حركات (طلبات أو خدمات أو أدوية) — ألغِها أولاً أو أخرج المريض")
    await sql`UPDATE hos_bed_moves SET to_at = now() WHERE admission_id = ${admissionId} AND to_at IS NULL`
    await sql`UPDATE hos_admissions SET status = 'cancelled', cancel_reason = ${why} WHERE id = ${admissionId}`
    await sql`UPDATE hos_visits SET status = 'cancelled', cancel_reason = ${why} WHERE id = ${admission.visit_id}`
    await sql`UPDATE hos_beds SET status = 'available' WHERE id = ${admission.bed_id}`
    return { ok: true }
  })
}

export async function listAdmissions(filters: { status?: string | null; search?: string | null; from?: string | null; to?: string | null }) {
  await ensureHospitalTables()
  const status = ["admitted", "discharged", "cancelled"].includes(String(filters.status)) ? String(filters.status) : null
  const pattern = filters.search?.trim() ? `%${filters.search.trim()}%` : null
  const from = isoDate(filters.from), to = isoDate(filters.to)
  return sql`
    SELECT a.id, a.admission_no, a.status, a.admitted_at, a.discharged_at, a.discharge_type, a.visit_id, a.reason,
           a.source_kind, a.referrer_name, a.has_companion, a.companion_name, a.coverage_type, a.readmit_reason, a.forced_exit_reason, rc.name AS room_class_name,
           ins.name AS insurer_name, iu.full_name AS insert_user_name, uu.full_name AS update_user_name,
           p.id AS patient_id, p.full_name AS patient_name, p.mrn, d.name AS doctor_name, w.name AS ward_name, b.code AS bed_code, a.bed_id,
           (COALESCE(a.discharged_at, now())::date - a.admitted_at::date) AS days
    FROM hos_admissions a JOIN hos_patients p ON p.id = a.patient_id JOIN hos_visits v ON v.id = a.visit_id
    LEFT JOIN hos_doctors d ON d.id = a.doctor_id LEFT JOIN hos_wards w ON w.id = a.ward_id LEFT JOIN hos_beds b ON b.id = a.bed_id
    LEFT JOIN hos_room_classes rc ON rc.id = a.room_class_id LEFT JOIN hos_insurers ins ON ins.id = v.insurer_id
    LEFT JOIN user_settings iu ON iu.user_id::text = a.insert_user LEFT JOIN user_settings uu ON uu.user_id::text = a.update_user
    WHERE (${status}::text IS NULL OR a.status = ${status})
      AND (${pattern}::text IS NULL OR p.full_name ILIKE ${pattern} OR p.mrn ILIKE ${pattern} OR a.admission_no ILIKE ${pattern})
      AND (${from}::date IS NULL OR a.admitted_at::date >= ${from}::date) AND (${to}::date IS NULL OR a.admitted_at::date <= ${to}::date)
    ORDER BY a.status = 'admitted' DESC, a.admitted_at DESC LIMIT 1000
  `
}

/** تعديل بيانات الإدخال الإدارية (المصدر، المرافق، الدرجة، التغطية، التأمين…). تاريخ الدخول بصلاحية مكتب الدخول — يحرّك بداية أول سرير */
export async function updateAdmission(admissionId: number, input: any, userId: string, canChangeDate: boolean) {
  await ensureHospitalTables()
  const fields = await admissionFields(input)
  const reason = text(input.reason, 2000)
  if (!reason) throw new HospitalError("اكتب سبب الإدخال")
  const insurer = idOrNull(input.insurer_id)
  if (!insurer && text(input.insurance_card_no, 60)) throw new HospitalError("رقم البطاقة يحتاج شركة التأمين")
  return withTenantTransaction(async () => {
    const [admission] = (await sql`SELECT * FROM hos_admissions WHERE id = ${admissionId} FOR UPDATE`) as any[]
    if (!admission) throw new HospitalError("الإدخال غير موجود")
    if (admission.status === "cancelled") throw new HospitalError("الإدخال ملغى")
    await writeAdmissionFields(admissionId, fields, userId)
    await sql`UPDATE hos_admissions SET reason = ${reason} WHERE id = ${admissionId}`
    if (input.insurer_id !== undefined) {
      const [billed] = (await sql`SELECT 1 FROM hos_invoices WHERE visit_id = ${admission.visit_id} AND status <> 'cancelled' LIMIT 1`) as any[]
      const [visit] = (await sql`SELECT insurer_id FROM hos_visits WHERE id = ${admission.visit_id}`) as any[]
      if (billed && (Number(visit?.insurer_id) || null) !== insurer) throw new HospitalError("صدرت فاتورة على الإدخال — ألغِها قبل تغيير شركة التأمين")
      await sql`UPDATE hos_visits SET insurance_set = true, insurer_id = ${insurer}, insurance_card_no = ${insurer ? text(input.insurance_card_no, 60) || null : null} WHERE id = ${admission.visit_id}`
    }
    const when = text(input.admitted_at, 30)
    if (when) {
      const next = new Date(when)
      if (Number.isNaN(next.getTime())) throw new HospitalError("تاريخ الدخول غير صالح")
      if (Math.abs(next.getTime() - new Date(admission.admitted_at).getTime()) > 59000) {
        if (!canChangeDate) throw new HospitalError("تعديل تاريخ الدخول يحتاج صلاحية «مكتب الدخول — تعديل»")
        if (next.getTime() > Date.now()) throw new HospitalError("تاريخ الدخول في المستقبل")
        const [first] = (await sql`SELECT id, to_at FROM hos_bed_moves WHERE admission_id = ${admissionId} AND is_first`) as any[]
        const [later] = (await sql`SELECT MIN(from_at) AS at FROM hos_bed_moves WHERE admission_id = ${admissionId} AND NOT is_first`) as any[]
        const limit = first?.to_at || later?.at || admission.discharged_at
        if (limit && next.getTime() >= new Date(limit).getTime()) throw new HospitalError("تاريخ الدخول بعد نهاية أول إقامة على السرير")
        const [billedBed] = (await sql`SELECT 1 FROM hos_invoice_lines il JOIN hos_invoices i ON i.id = il.invoice_id WHERE il.source_type = 'bed' AND il.source_id = ${first?.id || 0} AND i.status <> 'cancelled'`) as any[]
        if (billedBed) throw new HospitalError("فُوترت إقامة السرير الأول — ألغِ الفاتورة قبل تعديل تاريخ الدخول")
        await sql`UPDATE hos_admissions SET admitted_at = ${next} WHERE id = ${admissionId}`
        if (first) await sql`UPDATE hos_bed_moves SET from_at = ${next} WHERE id = ${first.id}`
        await sql`UPDATE hos_visits SET visit_date = ${next}::date WHERE id = ${admission.visit_id}`
      }
    }
    return { ok: true }
  })
}

/** الطلبات غير المنجزة على الزيارة (مختبر غير مكتمل، أشعة بلا تقرير) — تحذير قبل المغادرة/الإخراج */
export async function unfinishedOrders(visitId: number) {
  const [row] = (await sql`
    SELECT (SELECT COUNT(*)::int FROM hos_lab_orders WHERE visit_id = ${visitId} AND status IN ('ordered', 'collected'))
         + (SELECT COUNT(*)::int FROM hos_radiology_orders WHERE visit_id = ${visitId} AND status IN ('ordered', 'performed')) AS n`) as any[]
  return Number(row?.n || 0)
}

/** الإخراج الإجباري من مكتب الدخول (الشامل: صلاحية 907) — بلا ملخص طبي، مع سبب، وتأكيد إن وُجدت طلبات غير منجزة */
export async function forcedExit(admissionId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const reason = text(input.reason, 500)
  if (reason.length < 3) throw new HospitalError("اكتب سبب الإخراج الإجباري")
  return withTenantTransaction(async () => {
    const admission = await lockAdmitted(admissionId)
    const pending = await unfinishedOrders(Number(admission.visit_id))
    if (pending && !input.confirm_unfinished) throw new HospitalError(`للمريض ${pending} فحوص غير منجزة — أكّد الإخراج للمتابعة`)
    await sql`UPDATE hos_bed_moves SET to_at = now() WHERE admission_id = ${admissionId} AND to_at IS NULL`
    await sql`UPDATE hos_admissions SET status = 'discharged', discharged_at = now(), discharge_type = 'forced', forced_exit_reason = ${reason},
      discharge_summary = COALESCE(discharge_summary, ${`إخراج إجباري من مكتب الدخول: ${reason}`}), discharge_user = ${userId} WHERE id = ${admissionId}`
    await sql`UPDATE hos_beds SET status = 'cleaning' WHERE id = ${admission.bed_id}`
    await sql`UPDATE hos_visits SET status = 'done', closed_at = now() WHERE id = ${admission.visit_id}`
    return { ok: true, visit_id: Number(admission.visit_id) }
  })
}

/** إرجاع مريض من المحاسبة إلى القسم: يلغي الخروج ويعيده منوَّماً — على نفس السرير إن كان شاغراً أو على سرير يُختار.
 *  آخر حركة سرير غير مفوترة على نفس السرير تُفتح من جديد (تستمر الليالي)، وإلا تبدأ حركة جديدة من الآن. */
export async function returnToSection(admissionId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const reason = text(input.reason, 500)
  if (reason.length < 3) throw new HospitalError("اكتب سبب الإرجاع إلى القسم")
  return withTenantTransaction(async () => {
    const [admission] = (await sql`SELECT * FROM hos_admissions WHERE id = ${admissionId} FOR UPDATE`) as any[]
    if (!admission) throw new HospitalError("الإدخال غير موجود")
    if (admission.status !== "discharged") throw new HospitalError(admission.status === "admitted" ? "المريض ما زال في القسم" : "الإدخال ملغى")
    if (admission.discharge_type === "death") throw new HospitalError("المريض متوفى — لا يمكن إرجاعه إلى القسم")
    const [other] = (await sql`SELECT admission_no FROM hos_admissions WHERE patient_id = ${admission.patient_id} AND status = 'admitted' AND id <> ${admissionId} LIMIT 1`) as any[]
    if (other) throw new HospitalError(`المريض منوَّم حالياً بإدخال آخر (${other.admission_no})`)
    const bedId = idOrNull(input.bed_id) ?? Number(admission.bed_id)
    const bed = await freeBed(bedId)
    const [last] = (await sql`SELECT id, bed_id FROM hos_bed_moves WHERE admission_id = ${admissionId} ORDER BY to_at DESC NULLS FIRST, id DESC LIMIT 1`) as any[]
    const [billed] = last ? (await sql`SELECT 1 FROM hos_invoice_lines il JOIN hos_invoices i ON i.id = il.invoice_id
      WHERE il.source_type = 'bed' AND il.source_id = ${last.id} AND i.status <> 'cancelled' LIMIT 1`) as any[] : []
    if (last && !billed && Number(last.bed_id) === bedId) await sql`UPDATE hos_bed_moves SET to_at = NULL WHERE id = ${last.id}`
    else await sql`INSERT INTO hos_bed_moves (admission_id, bed_id, daily_price, note, insert_user) VALUES (${admissionId}, ${bedId}, ${num(bed.price)}, ${`إرجاع من المحاسبة: ${reason}`}, ${userId})`
    const [ward] = (await sql`SELECT ward_id FROM hos_beds WHERE id = ${bedId}`) as any[]
    await sql`UPDATE hos_admissions SET status = 'admitted', bed_id = ${bedId}, ward_id = ${ward.ward_id}, discharged_at = NULL, discharge_type = NULL,
      discharge_user = NULL, forced_exit_reason = NULL, return_count = return_count + 1, last_return_reason = ${reason}, last_return_at = now(), last_return_user = ${userId}
      WHERE id = ${admissionId}`
    await sql`UPDATE hos_beds SET status = 'occupied' WHERE id = ${bedId}`
    await sql`UPDATE hos_visits SET status = 'in_progress', closed_at = NULL WHERE id = ${admission.visit_id}`
    return { ok: true }
  })
}

/** «المرضى المغادرون» (الشامل: المحوَّلون إلى التسجيل): خرجوا خلال 60 يوماً وعليهم بنود غير مفوترة أو رصيد غير مقبوض */
export async function leavingPatients() {
  await ensureHospitalTables()
  const rows = (await sql`
    SELECT a.id, a.admission_no, a.visit_id, a.discharged_at, a.discharge_type, a.forced_exit_reason, a.bed_id, (SELECT code FROM hos_beds WHERE id = a.bed_id) AS bed_code, p.id AS patient_id, p.full_name AS patient_name, p.mrn,
           d.name AS doctor_name, w.name AS ward_name,
           COALESCE((SELECT SUM(patient_share) FROM hos_invoices WHERE visit_id = a.visit_id AND status = 'posted'), 0)
         - COALESCE((SELECT SUM(pm.amount) FROM hos_payments pm LEFT JOIN voucher_header_tbl h ON h.id = pm.receipt_id WHERE pm.visit_id = a.visit_id AND COALESCE(h.status, 2) <> 3), 0) AS due,
           (SELECT COUNT(*)::int FROM hos_lab_orders WHERE visit_id = a.visit_id AND status IN ('ordered', 'collected'))
         + (SELECT COUNT(*)::int FROM hos_radiology_orders WHERE visit_id = a.visit_id AND status IN ('ordered', 'performed')) AS unfinished
    FROM hos_admissions a JOIN hos_patients p ON p.id = a.patient_id LEFT JOIN hos_doctors d ON d.id = a.doctor_id LEFT JOIN hos_wards w ON w.id = a.ward_id
    WHERE a.status = 'discharged' AND a.discharged_at > now() - interval '60 days'
    ORDER BY a.discharged_at DESC`) as any[]
  if (!rows.length) return rows
  const unbilled = (await sql.unsafe(`SELECT l.visit_id, SUM(l.quantity * l.price) AS amount FROM (${linesSql("v.id = ANY($1::int[])")}) l WHERE NOT l.billed GROUP BY l.visit_id`,
    [rows.map((r) => Number(r.visit_id))] as any[])) as any[]
  return rows.map((r) => ({ ...r, due: num(r.due), unbilled: num(unbilled.find((u) => Number(u.visit_id) === Number(r.visit_id))?.amount) }))
    .filter((r) => r.due > 0.0005 || r.unbilled > 0.0005)
}

export async function loadAdmission(admissionId: number) {
  await ensureHospitalTables()
  const [admission] = (await sql`
    SELECT a.*, p.full_name AS patient_name, p.mrn, p.gender, p.allergies, date_part('year', age(p.birth_date))::int AS age,
           d.name AS doctor_name, w.name AS ward_name, b.code AS bed_code, b.room, v.visit_no, v.insurer_id, v.insurance_card_no, v.insurance_set,
           rc.name AS room_class_name, ac.name AS category_name, ins.name AS insurer_name, uu.full_name AS update_user_name,
           (COALESCE(a.discharged_at, now())::date - a.admitted_at::date) AS days
    FROM hos_admissions a JOIN hos_patients p ON p.id = a.patient_id JOIN hos_visits v ON v.id = a.visit_id
    LEFT JOIN hos_room_classes rc ON rc.id = a.room_class_id LEFT JOIN hos_admission_categories ac ON ac.id = a.category_id
    LEFT JOIN hos_insurers ins ON ins.id = v.insurer_id LEFT JOIN user_settings uu ON uu.user_id::text = a.update_user
    LEFT JOIN hos_doctors d ON d.id = a.doctor_id LEFT JOIN hos_wards w ON w.id = a.ward_id LEFT JOIN hos_beds b ON b.id = a.bed_id
    WHERE a.id = ${admissionId}
  `) as any[]
  if (!admission) throw new HospitalError("الإدخال غير موجود")
  const [moves, medications, mar, dispenses] = await Promise.all([
    sql`SELECT m.*, b.code AS bed_code, w.name AS ward_name, u.full_name AS user_name,
          (COALESCE(m.to_at, now())::date - m.from_at::date) AS nights
        FROM hos_bed_moves m JOIN hos_beds b ON b.id = m.bed_id JOIN hos_wards w ON w.id = b.ward_id
        LEFT JOIN user_settings u ON u.user_id::text = m.insert_user WHERE m.admission_id = ${admissionId} ORDER BY m.from_at`,
    sql`SELECT i.*, r.created_at AS prescribed_at, dr.name AS doctor_name,
          (SELECT MAX(given_at) FROM hos_mar x WHERE x.prescription_item_id = i.id AND x.status = 'given') AS last_given,
          (SELECT COUNT(*)::int FROM hos_mar x WHERE x.prescription_item_id = i.id AND x.status = 'given') AS given_count
        FROM hos_prescription_items i JOIN hos_prescriptions r ON r.id = i.prescription_id LEFT JOIN hos_doctors dr ON dr.id = r.doctor_id
        WHERE r.visit_id = ${admission.visit_id} AND r.status <> 'cancelled' ORDER BY r.created_at, i.id`,
    sql`SELECT x.*, i.drug_name, u.full_name AS user_name FROM hos_mar x JOIN hos_prescription_items i ON i.id = x.prescription_item_id
        LEFT JOIN user_settings u ON u.user_id::text = x.insert_user WHERE x.admission_id = ${admissionId} ORDER BY x.given_at DESC LIMIT 500`,
    dispensesFor(Number(admission.visit_id)),
  ])
  return { admission, moves, medications, mar, dispenses }
}

// ------------------------------------------------------------------
// MAR — إعطاء الأدوية للمنوَّم
// ------------------------------------------------------------------
export async function recordMar(admissionId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const status = MAR_STATUS.includes(input.status) ? String(input.status) : ""
  if (!status) throw new HospitalError("اختر حالة الجرعة")
  const reason = text(input.reason, 500)
  if (status !== "given" && !reason) throw new HospitalError("اكتب سبب عدم إعطاء الجرعة")
  const itemId = idOrNull(input.prescription_item_id)
  const [admission] = (await sql`SELECT visit_id, status FROM hos_admissions WHERE id = ${admissionId}`) as any[]
  if (!admission) throw new HospitalError("الإدخال غير موجود")
  if (admission.status !== "admitted") throw new HospitalError("المريض غير منوَّم")
  const [item] = (await sql`SELECT i.id FROM hos_prescription_items i JOIN hos_prescriptions r ON r.id = i.prescription_id
    WHERE i.id = ${itemId} AND r.visit_id = ${admission.visit_id} AND r.status <> 'cancelled'`) as any[]
  if (!item) throw new HospitalError("الدواء ليس من وصفات هذا الإدخال")
  const [row] = (await sql`INSERT INTO hos_mar (admission_id, prescription_item_id, status, reason, dose, insert_user)
    VALUES (${admissionId}, ${itemId}, ${status}, ${reason || null}, ${text(input.dose, 60) || null}, ${userId}) RETURNING id`) as any[]
  return { id: Number(row.id) }
}

// ------------------------------------------------------------------
// الصيدلية: صرف الوصفات (أصناف نون المخزنية) — يُفوتر مع التسجيل/الإدخال ويخرج من مستودع المستشفى بفاتورة المبيعات
// ------------------------------------------------------------------
async function dispensesFor(visitId: number) {
  return sql`
    SELECT ds.*, u.full_name AS user_name,
      EXISTS (SELECT 1 FROM hos_invoice_lines il JOIN hos_invoices i ON i.id = il.invoice_id
              WHERE il.source_type = 'drug' AND il.source_id = ds.id AND i.status <> 'cancelled') AS billed
    FROM hos_dispenses ds LEFT JOIN user_settings u ON u.user_id::text = ds.insert_user
    WHERE ds.visit_id = ${visitId} ORDER BY ds.created_at DESC
  `
}

/** سعر الصنف من فئة السعر في إعدادات المستشفى (وإلا أول فئة مسعّرة) */
export async function drugPrice(productId: number) {
  const settings = await getHospitalSettings()
  const [row] = (await sql`
    SELECT price FROM product_prices WHERE product_id = ${productId} AND price > 0
    ORDER BY (price_category_id = ${settings.price_category_id || 0}) DESC, price_category_id LIMIT 1
  `) as any[]
  return num(row?.price)
}

/** قائمة الصيدلية: الوصفات النشطة (عيادات اليوم/التاريخ + كل المنوَّمين) مع الكميات المصروفة */
export async function pharmacyQueue(filters: { date?: string | null; pending?: boolean; search?: string | null }) {
  await ensureHospitalTables()
  const date = isoDate(filters.date)
  const pattern = filters.search?.trim() ? `%${filters.search.trim()}%` : null
  const rows = (await sql`
    SELECT r.id AS prescription_id, r.visit_id, r.created_at, v.visit_no, v.kind, p.id AS patient_id, p.full_name AS patient_name, p.mrn, p.allergies,
           d.name AS doctor_name, a.admission_no, w.name AS ward_name, b.code AS bed_code,
           i.id AS item_id, i.product_id, i.drug_name, i.dose, i.frequency, i.duration_days, i.quantity, i.instructions,
           COALESCE((SELECT SUM(ds.quantity - ds.returned_qty) FROM hos_dispenses ds WHERE ds.prescription_item_id = i.id), 0) AS dispensed
    FROM hos_prescriptions r JOIN hos_prescription_items i ON i.prescription_id = r.id
    JOIN hos_visits v ON v.id = r.visit_id JOIN hos_patients p ON p.id = v.patient_id
    LEFT JOIN hos_doctors d ON d.id = r.doctor_id
    LEFT JOIN hos_admissions a ON a.visit_id = v.id LEFT JOIN hos_wards w ON w.id = a.ward_id LEFT JOIN hos_beds b ON b.id = a.bed_id
    WHERE r.status <> 'cancelled' AND v.status <> 'cancelled'
      AND ((v.kind = 'inpatient' AND a.status = 'admitted') OR (v.kind <> 'inpatient' AND r.created_at::date = COALESCE(${date}::date, CURRENT_DATE)))
      AND (${pattern}::text IS NULL OR p.full_name ILIKE ${pattern} OR p.mrn ILIKE ${pattern} OR v.visit_no ILIKE ${pattern} OR i.drug_name ILIKE ${pattern})
    ORDER BY r.created_at DESC, i.id
  `) as any[]
  const groups = new Map<number, any>()
  for (const row of rows) {
    const remaining = row.quantity == null ? null : Math.max(0, num(row.quantity) - num(row.dispensed))
    if (filters.pending && remaining === 0) continue
    const group = groups.get(Number(row.prescription_id)) || {
      prescription_id: Number(row.prescription_id), visit_id: Number(row.visit_id), visit_no: row.visit_no, kind: row.kind, created_at: row.created_at,
      patient_id: row.patient_id, patient_name: row.patient_name, mrn: row.mrn, allergies: row.allergies, doctor_name: row.doctor_name,
      admission_no: row.admission_no, ward_name: row.ward_name, bed_code: row.bed_code, items: [] as any[],
    }
    group.items.push({ id: Number(row.item_id), product_id: row.product_id, drug_name: row.drug_name, dose: row.dose, frequency: row.frequency,
      duration_days: row.duration_days, quantity: row.quantity, instructions: row.instructions, dispensed: num(row.dispensed), remaining })
    groups.set(group.prescription_id, group)
  }
  return [...groups.values()]
}

export async function dispenseDrugs(input: any, userId: string) {
  await ensureHospitalTables()
  const visitId = idOrNull(input.visit_id)
  if (!visitId) throw new HospitalError("اختر التسجيل أو الإدخال")
  const lines = (Array.isArray(input.items) ? input.items : []).map((item: any) => ({
    prescription_item_id: idOrNull(item.prescription_item_id), product_id: idOrNull(item.product_id), quantity: num(item.quantity),
    unit_price: item.unit_price === "" || item.unit_price == null ? null : num(item.unit_price), note: text(item.note, 300) || null,
  })).filter((item: any) => item.quantity !== 0)
  if (!lines.length) throw new HospitalError("أدخل كمية صنف واحد على الأقل")
  return withTenantTransaction(async () => {
    const [visit] = (await sql`SELECT v.status, v.kind, a.status AS admission_status FROM hos_visits v LEFT JOIN hos_admissions a ON a.visit_id = v.id WHERE v.id = ${visitId}`) as any[]
    if (!visit) throw new HospitalError("التسجيل غير موجود")
    if (visit.status === "cancelled") throw new HospitalError("التسجيل ملغى")
    if (visit.kind === "inpatient" && visit.admission_status !== "admitted") throw new HospitalError("المريض خرج — لا صرف على إدخال مغلق")
    const ids: number[] = []
    for (const line of lines) {
      if (!line.product_id) throw new HospitalError("اختر صنف الدواء من أصناف المخزون")
      if (!(line.quantity > 0)) throw new HospitalError("الكمية يجب أن تكون أكبر من صفر")
      if (line.unit_price != null && line.unit_price < 0) throw new HospitalError("السعر يجب ألا يكون سالباً")
      const [product] = (await sql`SELECT product_name, COALESCE(type, 1) AS type, COALESCE(deleted, false) AS deleted FROM products WHERE id = ${line.product_id}`) as any[]
      if (!product || product.deleted) throw new HospitalError("الصنف غير موجود")
      if (Number(product.type) === 2) throw new HospitalError(`«${product.product_name}» صنف خدمي — الصرف لأصناف المخزون فقط`)
      if (line.prescription_item_id) {
        const [item] = (await sql`SELECT i.id FROM hos_prescription_items i JOIN hos_prescriptions r ON r.id = i.prescription_id
          WHERE i.id = ${line.prescription_item_id} AND r.visit_id = ${visitId} AND r.status <> 'cancelled'`) as any[]
        if (!item) throw new HospitalError("بند الوصفة لا يخص هذا التسجيل")
      }
      const price = line.unit_price ?? (await drugPrice(line.product_id))
      const [row] = (await sql`INSERT INTO hos_dispenses (visit_id, prescription_item_id, product_id, item_name, quantity, unit_price, note, insert_user)
        VALUES (${visitId}, ${line.prescription_item_id}, ${line.product_id}, ${String(product.product_name).slice(0, 200)}, ${line.quantity}, ${price}, ${line.note}, ${userId})
        RETURNING id`) as any[]
      ids.push(Number(row.id))
    }
    return { ids }
  })
}

/** إرجاع دواء قبل الفوترة (بعدها: ألغِ الفاتورة أولاً) */
export async function returnDispense(dispenseId: number, quantity: number) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    const [row] = (await sql`SELECT quantity, returned_qty FROM hos_dispenses WHERE id = ${dispenseId} FOR UPDATE`) as any[]
    if (!row) throw new HospitalError("الصرف غير موجود")
    const [billed] = (await sql`SELECT 1 FROM hos_invoice_lines il JOIN hos_invoices i ON i.id = il.invoice_id
      WHERE il.source_type = 'drug' AND il.source_id = ${dispenseId} AND i.status <> 'cancelled'`) as any[]
    if (billed) throw new HospitalError("الدواء مفوتر — ألغِ الفاتورة قبل الإرجاع")
    const left = num(row.quantity) - num(row.returned_qty)
    if (!(quantity > 0) || quantity > left + 0.0005) throw new HospitalError(`كمية الإرجاع بين 0 و ${left}`)
    await sql`UPDATE hos_dispenses SET returned_qty = returned_qty + ${quantity} WHERE id = ${dispenseId}`
    return { ok: true }
  })
}

export async function visitDispenses(visitId: number) {
  await ensureHospitalTables()
  return dispensesFor(visitId)
}
