import sql, { withTenantTransaction } from "@/lib/database"
import { ensureHospitalTables, HospitalError, idOrNull, isoDate, itemPrice, nextNo, num, numOrNull, patientPriceContext, text, today, visitPriceContext } from "@/lib/hospitals"
import { createVisitInTx } from "@/lib/hospital-visits"
import { addChargeInTx } from "@/lib/hospital-scheduling"

// المرحلة ج (2): بنك الدم (متبرعون، وحدات حجر ← فحص ← متاحة، انتهاء تلقائي، طلبات، توافق ABO/Rh عند الصرف، الوحدة المصروفة بند مالي)،
// الأمومة (ملف حمل: الموعد المتوقع = آخر دورة + 280 يوماً، زيارات ما قبل الولادة، الولادة تفتح ملفاً لكل مولود حي)،
// غسيل الكلى (خطة لكل مريض، توليد جلسات الأسبوع على الأجهزة، التهاب الكبد ب على أجهزته فقط، الجلسة المنتهية بند مالي)،
// التأهيل (خطة بعدد جلسات، جلسات حضور/غياب بالألم والوظيفة، الجلسة الحاضرة بند مالي، الإغلاق بالنتيجة).

const intIn = (value: unknown, min: number, max: number, label: string, decimals = false) => {
  const n = numOrNull(value)
  if (n == null) return null
  if (n < min || n > max) throw new HospitalError(`${label} بين ${min} و ${max}`)
  return decimals ? Math.round(n * 10) / 10 : Math.round(n)
}

/** التسجيل الذي تُفوتر عليه بنود المريض: إدخاله الحالي، أو تسجيله المفتوح الأحدث */
async function billingVisitFor(patientId: number, visitId: number | null) {
  if (visitId) {
    const [v] = (await sql`SELECT patient_id, status FROM hos_visits WHERE id = ${visitId}`) as any[]
    if (!v || Number(v.patient_id) !== patientId) throw new HospitalError("التسجيل لا يخص هذا المريض")
    if (v.status === "cancelled") throw new HospitalError("التسجيل ملغى")
    return visitId
  }
  const [adm] = (await sql`SELECT visit_id FROM hos_admissions WHERE patient_id = ${patientId} AND status = 'admitted'`) as any[]
  if (adm) return Number(adm.visit_id)
  const [open] = (await sql`
    SELECT id FROM hos_visits WHERE patient_id = ${patientId} AND status IN ('waiting', 'in_progress') AND created_at > now() - interval '2 days'
    ORDER BY id DESC LIMIT 1
  `) as any[]
  if (open) return Number(open.id)
  throw new HospitalError("لا يوجد تسجيل مفتوح أو إدخال للمريض — سجّله أولاً (عيادة أو طوارئ أو تنويم)")
}

// ------------------------------------------------------------------
// بنك الدم
// ------------------------------------------------------------------
const ABO = ["O", "A", "B", "AB"]
const RBC_OK: Record<string, string[]> = { O: ["O"], A: ["A", "O"], B: ["B", "O"], AB: ["A", "B", "AB", "O"] }
const PLASMA_OK: Record<string, string[]> = { O: ["O", "A", "B", "AB"], A: ["A", "AB"], B: ["B", "AB"], AB: ["AB"] }

/** "A+" / "O-" / "AB+" ⇐ {abo, rh} */
export function parseBloodType(value: unknown) {
  const m = /^(AB|A|B|O)\s*([+-])/.exec(String(value || "").toUpperCase().replace("POS", "+").replace("NEG", "-"))
  return m ? { abo: m[1], rh: m[2] } : null
}

/** توافق الوحدة مع المريض حسب نوع المكوّن */
export function bloodCompatible(kind: string, patient: { abo: string; rh: string }, unit: { abo: string; rh: string }) {
  if (kind === "plasma") return PLASMA_OK[patient.abo]?.includes(unit.abo) ?? false
  if (kind === "platelet") return patient.rh === "+" || unit.rh === "-"
  return (RBC_OK[patient.abo]?.includes(unit.abo) ?? false) && (patient.rh === "+" || unit.rh === "-")
}

async function expireUnits() {
  await sql`UPDATE hos_blood_units SET status = 'discarded', discard_reason = 'انتهت الصلاحية' WHERE status IN ('quarantine', 'available') AND expires_on < CURRENT_DATE`
}

export async function bloodBoard() {
  await ensureHospitalTables()
  await expireUnits()
  const [stock, requests, expiring] = await Promise.all([
    sql`
      SELECT c.id AS component_id, c.code, c.name, u.abo, u.rh, COUNT(*)::int AS units
      FROM hos_blood_units u JOIN hos_blood_components c ON c.id = u.component_id
      WHERE u.status = 'available' GROUP BY c.id, c.code, c.name, u.abo, u.rh ORDER BY c.id, u.abo, u.rh`,
    sql`
      SELECT r.id, r.request_no, r.units, r.priority, r.status, r.indication, r.created_at, r.component_id, c.name AS component_name, c.kind AS component_kind,
        p.id AS patient_id, p.full_name, p.mrn, p.blood_type, v.visit_no,
        (SELECT COUNT(*)::int FROM hos_blood_units u WHERE u.request_id = r.id AND u.status = 'issued') AS issued
      FROM hos_blood_requests r JOIN hos_patients p ON p.id = r.patient_id JOIN hos_blood_components c ON c.id = r.component_id JOIN hos_visits v ON v.id = r.visit_id
      WHERE r.status IN ('open', 'partial')
      ORDER BY CASE r.priority WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END, r.created_at`,
    sql`SELECT COUNT(*)::int AS n FROM hos_blood_units WHERE status = 'available' AND expires_on <= CURRENT_DATE + 3`,
  ])
  return { stock, requests, expiring_soon: Number((expiring as any[])[0]?.n || 0) }
}

export async function listBloodUnits(filters: { status?: string | null; componentId?: number | null; search?: string | null }) {
  await ensureHospitalTables()
  await expireUnits()
  const like = filters.search ? `%${filters.search}%` : null
  return sql`
    SELECT u.*, c.code AS component_code, c.name AS component_name, d.name AS donor_name, d.donor_no, r.request_no, p.full_name AS patient_name,
      (u.expires_on - CURRENT_DATE) AS days_left
    FROM hos_blood_units u JOIN hos_blood_components c ON c.id = u.component_id LEFT JOIN hos_blood_donors d ON d.id = u.donor_id
    LEFT JOIN hos_blood_requests r ON r.id = u.request_id LEFT JOIN hos_patients p ON p.id = r.patient_id
    WHERE (${filters.status || null}::text IS NULL OR u.status = ${filters.status || null})
      AND (${filters.componentId || null}::int IS NULL OR u.component_id = ${filters.componentId || null})
      AND (${like}::text IS NULL OR u.unit_no ILIKE ${like} OR d.name ILIKE ${like})
    ORDER BY u.id DESC LIMIT 1000
  `
}

export async function listDonors(search: string | null) {
  await ensureHospitalTables()
  const like = search ? `%${search}%` : null
  return sql`
    SELECT d.*, (SELECT MAX(collected_on) FROM hos_blood_units u WHERE u.donor_id = d.id) AS last_donation,
      (SELECT COUNT(DISTINCT collected_on)::int FROM hos_blood_units u WHERE u.donor_id = d.id) AS donations
    FROM hos_blood_donors d
    WHERE (${like}::text IS NULL OR d.name ILIKE ${like} OR d.donor_no ILIKE ${like} OR d.phone ILIKE ${like} OR d.national_id ILIKE ${like})
    ORDER BY d.id DESC LIMIT 500
  `
}

export async function saveDonor(input: any, userId: string) {
  await ensureHospitalTables()
  const id = idOrNull(input.id)
  const name = text(input.name, 150)
  const abo = String(input.abo || "").toUpperCase()
  const rh = input.rh === "-" ? "-" : input.rh === "+" ? "+" : ""
  if (!name) throw new HospitalError("أدخل اسم المتبرع")
  if (!ABO.includes(abo) || !rh) throw new HospitalError("حدد فصيلة دم المتبرع")
  const birth = isoDate(input.birth_date)
  if (birth) {
    const [{ age }] = (await sql`SELECT date_part('year', age(${birth}::date))::int AS age`) as any[]
    if (age < 17 || age > 65) throw new HospitalError("عمر المتبرع بين 17 و 65 سنة")
  }
  const values = [name, input.gender === "F" ? "F" : "M", birth, text(input.phone, 30) || null, text(input.national_id, 30) || null, abo, rh,
    isoDate(input.deferred_until), text(input.notes, 1000) || null, input.is_active == null ? true : Boolean(input.is_active)]
  if (id) {
    await sql`UPDATE hos_blood_donors SET name = ${values[0]}, gender = ${values[1]}, birth_date = ${values[2]}, phone = ${values[3]}, national_id = ${values[4]},
      abo = ${values[5]}, rh = ${values[6]}, deferred_until = ${values[7]}, notes = ${values[8]}, is_active = ${values[9]} WHERE id = ${id}`
    return { id }
  }
  return withTenantTransaction(async () => {
    const no = await nextNo("blood_donor", "D")
    const [row] = (await sql`
      INSERT INTO hos_blood_donors (donor_no, name, gender, birth_date, phone, national_id, abo, rh, deferred_until, notes, is_active, insert_user)
      VALUES (${no}, ${values[0]}, ${values[1]}, ${values[2]}, ${values[3]}, ${values[4]}, ${values[5]}, ${values[6]}, ${values[7]}, ${values[8]}, ${values[9]}, ${userId}) RETURNING id
    `) as any[]
    return { id: Number(row.id), donor_no: no }
  })
}

/** تبرع: وحدة لكل مكوّن مفصول، في الحجر حتى الفحص؛ 56 يوماً على الأقل بين تبرعين */
export async function recordDonation(input: any, userId: string) {
  await ensureHospitalTables()
  const donorId = idOrNull(input.donor_id)
  const components = (Array.isArray(input.component_ids) ? input.component_ids : []).map(Number).filter((n: number) => n > 0)
  if (!donorId) throw new HospitalError("اختر المتبرع")
  if (!components.length) throw new HospitalError("اختر مكوّناً واحداً على الأقل")
  const volume = intIn(input.volume_ml, 50, 600, "الحجم (مل)")
  return withTenantTransaction(async () => {
    const [donor] = (await sql`
      SELECT d.*, d.deferred_until > CURRENT_DATE AS deferred,
        (SELECT MAX(collected_on) FROM hos_blood_units u WHERE u.donor_id = d.id) > CURRENT_DATE - 56 AS too_soon
      FROM hos_blood_donors d WHERE d.id = ${donorId} FOR UPDATE
    `) as any[]
    if (!donor?.is_active) throw new HospitalError("المتبرع غير موجود أو موقوف")
    if (donor.deferred) throw new HospitalError(`المتبرع مؤجَّل حتى ${String(donor.deferred_until).slice(0, 10)}`)
    if (donor.too_soon) throw new HospitalError("مضى أقل من 56 يوماً على آخر تبرع")
    const comps = (await sql`SELECT id, code, shelf_days FROM hos_blood_components WHERE id = ANY(${components}::int[]) AND is_active`) as any[]
    if (comps.length !== new Set(components).size) throw new HospitalError("مكوّن دم غير موجود أو موقوف")
    const units: string[] = []
    for (const c of comps) {
      const no = await nextNo("blood_unit", `${c.code}-`, 6)
      await sql`
        INSERT INTO hos_blood_units (unit_no, donor_id, component_id, abo, rh, volume_ml, expires_on, insert_user)
        VALUES (${no}, ${donorId}, ${c.id}, ${donor.abo}, ${donor.rh}, ${volume}, CURRENT_DATE + ${Number(c.shelf_days)}::int, ${userId})
      `
      units.push(no)
    }
    return { units }
  })
}

/** وحدة واردة من بنك دم آخر (مفحوصة ⇐ متاحة مباشرة) */
export async function receiveUnit(input: any, userId: string) {
  await ensureHospitalTables()
  const unitNo = text(input.unit_no, 30)
  const componentId = idOrNull(input.component_id)
  const abo = String(input.abo || "").toUpperCase()
  const rh = input.rh === "-" ? "-" : input.rh === "+" ? "+" : ""
  const expires = isoDate(input.expires_on)
  if (!unitNo) throw new HospitalError("أدخل رقم الوحدة")
  if (!componentId) throw new HospitalError("اختر المكوّن")
  if (!ABO.includes(abo) || !rh) throw new HospitalError("حدد فصيلة الوحدة")
  if (!expires) throw new HospitalError("حدد تاريخ انتهاء الوحدة")
  if (expires < today()) throw new HospitalError("الوحدة منتهية الصلاحية")
  const [dup] = (await sql`SELECT 1 FROM hos_blood_units WHERE unit_no = ${unitNo}`) as any[]
  if (dup) throw new HospitalError("رقم الوحدة مسجّل مسبقاً")
  await sql`
    INSERT INTO hos_blood_units (unit_no, component_id, abo, rh, volume_ml, collected_on, expires_on, status, screened_at, screened_by, insert_user)
    VALUES (${unitNo}, ${componentId}, ${abo}, ${rh}, ${intIn(input.volume_ml, 10, 600, "الحجم (مل)")}, ${isoDate(input.collected_on) || today()}::date, ${expires}::date,
      'available', now(), ${userId}, ${userId})
  `
}

/** نتيجة فحص الوحدة: سليمة ⇐ متاحة؛ غير سليمة ⇐ إتلاف بسبب */
export async function screenUnit(id: number, input: any, userId: string) {
  await ensureHospitalTables()
  const pass = input.pass === true
  const reason = text(input.reason, 300)
  if (!pass && !reason) throw new HospitalError("اكتب نتيجة الفحص غير السليمة (سبب الإتلاف)")
  const [row] = (await sql`
    UPDATE hos_blood_units SET status = ${pass ? "available" : "discarded"}, screened_at = now(), screened_by = ${userId}, discard_reason = ${pass ? null : reason}
    WHERE id = ${id} AND status = 'quarantine' RETURNING id
  `) as any[]
  if (!row) throw new HospitalError("الوحدة ليست في الحجر")
}

export async function discardUnit(id: number, reason: string) {
  await ensureHospitalTables()
  const value = text(reason, 300)
  if (!value) throw new HospitalError("اكتب سبب الإتلاف")
  const [row] = (await sql`UPDATE hos_blood_units SET status = 'discarded', discard_reason = ${value} WHERE id = ${id} AND status IN ('quarantine', 'available') RETURNING id`) as any[]
  if (!row) throw new HospitalError("لا تُتلف وحدة مصروفة أو متلفة")
}

export async function createBloodRequest(input: any, userId: string) {
  await ensureHospitalTables()
  const patientId = idOrNull(input.patient_id)
  const componentId = idOrNull(input.component_id)
  const units = intIn(input.units, 1, 20, "عدد الوحدات") || 1
  const priority = ["routine", "urgent", "emergency"].includes(input.priority) ? String(input.priority) : "routine"
  if (!patientId) throw new HospitalError("اختر المريض")
  if (!componentId) throw new HospitalError("اختر المكوّن")
  const indication = text(input.indication, 1000)
  if (!indication) throw new HospitalError("اكتب سبب طلب الدم")
  return withTenantTransaction(async () => {
    const visitId = await billingVisitFor(patientId, idOrNull(input.visit_id))
    const no = await nextNo("blood_request", "BR")
    const [row] = (await sql`
      INSERT INTO hos_blood_requests (request_no, patient_id, visit_id, component_id, units, priority, indication, insert_user)
      VALUES (${no}, ${patientId}, ${visitId}, ${componentId}, ${units}, ${priority}, ${indication}, ${userId}) RETURNING id
    `) as any[]
    return { id: Number(row.id), request_no: no }
  })
}

export async function cancelBloodRequest(id: number, reason: string) {
  await ensureHospitalTables()
  const value = text(reason, 300)
  if (!value) throw new HospitalError("اكتب سبب الإلغاء")
  const [issued] = (await sql`SELECT 1 FROM hos_blood_units WHERE request_id = ${id} AND status = 'issued' LIMIT 1`) as any[]
  if (issued) throw new HospitalError("صُرفت وحدات على الطلب — لا يُلغى")
  const [row] = (await sql`UPDATE hos_blood_requests SET status = 'cancelled', cancel_reason = ${value} WHERE id = ${id} AND status = 'open' RETURNING id`) as any[]
  if (!row) throw new HospitalError("الطلب ليس مفتوحاً")
}

/** الوحدات المتوافقة المتاحة لطلب (الأقرب انتهاءً أولاً) */
export async function compatibleUnits(requestId: number) {
  await ensureHospitalTables()
  await expireUnits()
  const [r] = (await sql`
    SELECT r.component_id, c.kind, p.blood_type FROM hos_blood_requests r JOIN hos_blood_components c ON c.id = r.component_id JOIN hos_patients p ON p.id = r.patient_id
    WHERE r.id = ${requestId}
  `) as any[]
  if (!r) throw new HospitalError("الطلب غير موجود")
  const units = (await sql`
    SELECT id, unit_no, abo, rh, expires_on, (expires_on - CURRENT_DATE) AS days_left FROM hos_blood_units
    WHERE component_id = ${r.component_id} AND status = 'available' ORDER BY expires_on, id
  `) as any[]
  const patient = parseBloodType(r.blood_type)
  return {
    patient_blood_type: r.blood_type || null,
    units: units.map((u) => ({ ...u, compatible: patient ? bloodCompatible(r.kind, patient, u) : null, universal: universalDonor(r.kind, u) })),
  }
}
const universalDonor = (kind: string, unit: { abo: string; rh: string }) => (kind === "plasma" ? unit.abo === "AB" : kind === "platelet" ? true : unit.abo === "O" && unit.rh === "-")

/** صرف وحدة لطلب: توافق ABO/Rh مع فصيلة المريض؛ بلا فصيلة مسجلة ⇐ طلب طارئ فقط وبوحدة «معطٍ عام» (O- / بلازما AB) */
export async function issueUnit(requestId: number, unitId: number, input: any, userId: string) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    await expireUnits()
    const [r] = (await sql`
      SELECT r.*, c.kind, c.name AS component_name, c.price, c.product_id, p.blood_type,
        (SELECT COUNT(*)::int FROM hos_blood_units u WHERE u.request_id = r.id AND u.status = 'issued') AS issued
      FROM hos_blood_requests r JOIN hos_blood_components c ON c.id = r.component_id JOIN hos_patients p ON p.id = r.patient_id
      WHERE r.id = ${requestId} FOR UPDATE OF r
    `) as any[]
    if (!r) throw new HospitalError("الطلب غير موجود")
    if (!["open", "partial"].includes(r.status)) throw new HospitalError("الطلب مغلق")
    if (Number(r.issued) >= Number(r.units)) throw new HospitalError("صُرف العدد المطلوب")
    const [u] = (await sql`SELECT * FROM hos_blood_units WHERE id = ${unitId} FOR UPDATE`) as any[]
    if (!u) throw new HospitalError("الوحدة غير موجودة")
    if (u.status !== "available") throw new HospitalError("الوحدة غير متاحة")
    if (Number(u.component_id) !== Number(r.component_id)) throw new HospitalError("الوحدة من مكوّن مختلف عن الطلب")
    const patient = parseBloodType(r.blood_type)
    const uncross = input.uncrossmatched === true
    if (!patient) {
      if (!uncross) throw new HospitalError("فصيلة دم المريض غير مسجلة في ملفه — سجّلها أو اصرف طارئاً دون توافق")
      if (r.priority !== "emergency") throw new HospitalError("الصرف دون فحص توافق للطلبات الطارئة فقط")
      if (!universalDonor(r.kind, u)) throw new HospitalError("الصرف الطارئ دون توافق بوحدة معطٍ عام فقط (O سالب، أو بلازما AB)")
    } else if (!bloodCompatible(r.kind, patient, u)) {
      throw new HospitalError(`الوحدة ${u.abo}${u.rh} غير متوافقة مع فصيلة المريض ${patient.abo}${patient.rh}`)
    }
    await sql`UPDATE hos_blood_units SET status = 'issued', request_id = ${requestId}, uncrossmatched = ${!patient}, issued_at = now(), issued_by = ${userId} WHERE id = ${unitId}`
    const issued = Number(r.issued) + 1
    await sql`UPDATE hos_blood_requests SET status = ${issued >= Number(r.units) ? "fulfilled" : "partial"} WHERE id = ${requestId}`
    if (num(r.price) > 0) {
      await addChargeInTx({ visitId: Number(r.visit_id), source: "blood", sourceId: unitId, description: `${r.component_name} — ${u.unit_no}`, unitPrice: num(r.price), productId: r.product_id ? Number(r.product_id) : null, userId })
    }
    return { issued, units: Number(r.units) }
  })
}

// ------------------------------------------------------------------
// الأمومة
// ------------------------------------------------------------------
export async function listPregnancies(filters: { status?: string | null; search?: string | null }) {
  await ensureHospitalTables()
  const like = filters.search ? `%${filters.search}%` : null
  return sql`
    SELECT g.id, g.patient_id, g.lmp, g.edd, g.gravida, g.para, g.abortions, g.risk, g.status, p.full_name, p.mrn, p.phone, d.name AS doctor_name,
      ((CURRENT_DATE - g.lmp) / 7)::int AS ga_weeks, ((CURRENT_DATE - g.lmp) % 7)::int AS ga_days, (g.edd - CURRENT_DATE) AS days_to_edd,
      (SELECT MAX(visit_date) FROM hos_antenatal_visits a WHERE a.pregnancy_id = g.id) AS last_visit,
      (SELECT COUNT(*)::int FROM hos_antenatal_visits a WHERE a.pregnancy_id = g.id) AS visits
    FROM hos_pregnancies g JOIN hos_patients p ON p.id = g.patient_id LEFT JOIN hos_doctors d ON d.id = g.doctor_id
    WHERE (${filters.status || null}::text IS NULL OR g.status = ${filters.status || null})
      AND (${like}::text IS NULL OR p.full_name ILIKE ${like} OR p.mrn ILIKE ${like} OR p.phone ILIKE ${like})
    ORDER BY CASE g.status WHEN 'active' THEN 0 ELSE 1 END, g.edd, g.id DESC LIMIT 1000
  `
}

export async function savePregnancy(input: any, userId: string) {
  await ensureHospitalTables()
  const id = idOrNull(input.id)
  const patientId = idOrNull(input.patient_id)
  const lmp = isoDate(input.lmp)
  if (!patientId) throw new HospitalError("اختر المريضة")
  if (!lmp) throw new HospitalError("حدد تاريخ آخر دورة شهرية")
  if (lmp > today()) throw new HospitalError("تاريخ آخر دورة بعد اليوم")
  const gravida = intIn(input.gravida, 1, 25, "عدد مرات الحمل") || 1
  const para = intIn(input.para, 0, 25, "عدد الولادات") || 0
  const abortions = intIn(input.abortions, 0, 25, "عدد الإجهاضات") || 0
  if (para + abortions > gravida - 1) throw new HospitalError("مجموع الولادات والإجهاضات السابقة يجب أن يكون أقل من عدد مرات الحمل (الحمل الحالي محسوب)")
  const risk = input.risk === "high" ? "high" : "low"
  const factors = text(input.risk_factors, 1000) || null
  if (risk === "high" && !factors) throw new HospitalError("اكتب عوامل الخطورة للحمل عالي الخطورة")
  const [patient] = (await sql`SELECT gender, is_active FROM hos_patients WHERE id = ${patientId}`) as any[]
  if (!patient?.is_active) throw new HospitalError("المريضة غير موجودة أو موقوفة")
  if (patient.gender !== "F") throw new HospitalError("ملف الحمل لمريضة أنثى فقط")
  const [{ days }] = (await sql`SELECT (CURRENT_DATE - ${lmp}::date) AS days`) as any[]
  if (!id && Number(days) > 300) throw new HospitalError("آخر دورة قبل أكثر من 300 يوم — راجع التاريخ")
  const doctorId = idOrNull(input.doctor_id)
  const notes = text(input.notes, 2000) || null
  if (id) {
    const [row] = (await sql`
      UPDATE hos_pregnancies SET lmp = ${lmp}::date, edd = ${lmp}::date + 280, gravida = ${gravida}, para = ${para}, abortions = ${abortions}, risk = ${risk},
        risk_factors = ${factors}, doctor_id = ${doctorId}, notes = ${notes} WHERE id = ${id} AND status = 'active' RETURNING id
    `) as any[]
    if (!row) throw new HospitalError("يُعدّل ملف الحمل النشط فقط")
    return { id }
  }
  const [busy] = (await sql`SELECT 1 FROM hos_pregnancies WHERE patient_id = ${patientId} AND status = 'active'`) as any[]
  if (busy) throw new HospitalError("للمريضة ملف حمل نشط")
  const [row] = (await sql`
    INSERT INTO hos_pregnancies (patient_id, lmp, edd, gravida, para, abortions, risk, risk_factors, doctor_id, notes, insert_user)
    VALUES (${patientId}, ${lmp}::date, ${lmp}::date + 280, ${gravida}, ${para}, ${abortions}, ${risk}, ${factors}, ${doctorId}, ${notes}, ${userId}) RETURNING id
  `) as any[]
  return { id: Number(row.id) }
}

export async function loadPregnancy(id: number) {
  await ensureHospitalTables()
  const [g] = (await sql`
    SELECT g.*, p.full_name, p.mrn, p.blood_type, p.phone, date_part('year', age(p.birth_date))::int AS age, d.name AS doctor_name,
      ((CURRENT_DATE - g.lmp) / 7)::int AS ga_weeks, ((CURRENT_DATE - g.lmp) % 7)::int AS ga_days
    FROM hos_pregnancies g JOIN hos_patients p ON p.id = g.patient_id LEFT JOIN hos_doctors d ON d.id = g.doctor_id WHERE g.id = ${id}
  `) as any[]
  if (!g) throw new HospitalError("ملف الحمل غير موجود")
  const [visits, deliveries] = await Promise.all([
    sql`SELECT a.*, ((a.visit_date - ${g.lmp}::date) / 7)::int AS ga_weeks, u.full_name AS user_name FROM hos_antenatal_visits a
        LEFT JOIN user_settings u ON u.user_id::text = a.insert_user WHERE a.pregnancy_id = ${id} ORDER BY a.visit_date DESC, a.id DESC`,
    sql`SELECT dl.*, d.name AS doctor_name FROM hos_deliveries dl LEFT JOIN hos_doctors d ON d.id = dl.doctor_id WHERE dl.pregnancy_id = ${id}`,
  ])
  const delivery = (deliveries as any[])[0] || null
  const newborns = delivery ? await sql`SELECT n.*, p.mrn, p.full_name FROM hos_newborns n LEFT JOIN hos_patients p ON p.id = n.patient_id WHERE n.delivery_id = ${delivery.id} ORDER BY n.id` : []
  return { pregnancy: g, visits, delivery, newborns }
}

export async function addAntenatalVisit(pregnancyId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const [g] = (await sql`SELECT status, lmp FROM hos_pregnancies WHERE id = ${pregnancyId}`) as any[]
  if (!g) throw new HospitalError("ملف الحمل غير موجود")
  if (g.status !== "active") throw new HospitalError("ملف الحمل مغلق")
  const date = isoDate(input.visit_date) || today()
  if (date > today()) throw new HospitalError("تاريخ الزيارة بعد اليوم")
  if (date < String(g.lmp).slice(0, 10)) throw new HospitalError("تاريخ الزيارة قبل آخر دورة")
  const values = {
    weight: intIn(input.weight, 30, 250, "الوزن", true), bp_systolic: intIn(input.bp_systolic, 50, 260, "الضغط الانقباضي"), bp_diastolic: intIn(input.bp_diastolic, 30, 160, "الضغط الانبساطي"),
    fundal_height: intIn(input.fundal_height, 5, 50, "ارتفاع قاع الرحم", true), fetal_hr: intIn(input.fetal_hr, 60, 220, "نبض الجنين"),
  }
  const presentation = ["cephalic", "breech", "transverse"].includes(input.presentation) ? String(input.presentation) : null
  if (Object.values(values).every((v) => v == null) && !text(input.notes)) throw new HospitalError("أدخل قراءة أو ملاحظة")
  await sql`
    INSERT INTO hos_antenatal_visits (pregnancy_id, visit_date, weight, bp_systolic, bp_diastolic, fundal_height, fetal_hr, presentation, urine_protein, notes, insert_user)
    VALUES (${pregnancyId}, ${date}::date, ${values.weight}, ${values.bp_systolic}, ${values.bp_diastolic}, ${values.fundal_height}, ${values.fetal_hr}, ${presentation},
      ${text(input.urine_protein, 10) || null}, ${text(input.notes, 2000) || null}, ${userId})
  `
}

/** الولادة: تغلق ملف الحمل وتفتح ملف مريض لكل مولود حي (باسم «مولود/مولودة» وعائلة الأم وتأمينها) */
export async function recordDelivery(pregnancyId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const mode = ["normal", "assisted", "cesarean"].includes(input.mode) ? String(input.mode) : ""
  if (!mode) throw new HospitalError("حدد طريقة الولادة")
  const deliveredAt = input.delivered_at ? new Date(String(input.delivered_at)) : new Date()
  if (Number.isNaN(deliveredAt.getTime())) throw new HospitalError("وقت الولادة غير صحيح")
  if (deliveredAt.getTime() > Date.now() + 5 * 60000) throw new HospitalError("وقت الولادة بعد الآن")
  const babies = (Array.isArray(input.babies) ? input.babies : []).slice(0, 8)
  if (!babies.length) throw new HospitalError("أدخل بيانات المولود")
  const cleanBabies = babies.map((b: any, index: number) => {
    const outcome = b.outcome === "stillbirth" ? "stillbirth" : "live"
    if (!["M", "F"].includes(b.gender)) throw new HospitalError(`حدد جنس المولود ${index + 1}`)
    return {
      gender: String(b.gender), outcome, weight_g: intIn(b.weight_g, 300, 7000, "وزن المولود (غم)"),
      apgar1: intIn(b.apgar1, 0, 10, "أبغار الدقيقة الأولى"), apgar5: intIn(b.apgar5, 0, 10, "أبغار الدقيقة الخامسة"),
    }
  })
  return withTenantTransaction(async () => {
    const [g] = (await sql`
      SELECT g.*, p.family_name, p.full_name, p.mrn, p.insurer_id, p.policy_no, p.coverage_percent, p.insurance_expiry, p.phone, p.city, p.address
      FROM hos_pregnancies g JOIN hos_patients p ON p.id = g.patient_id WHERE g.id = ${pregnancyId} FOR UPDATE OF g
    `) as any[]
    if (!g) throw new HospitalError("ملف الحمل غير موجود")
    if (g.status !== "active") throw new HospitalError("ملف الحمل مغلق")
    const [delivery] = (await sql`
      INSERT INTO hos_deliveries (pregnancy_id, delivered_at, mode, doctor_id, blood_loss_ml, complications, notes, insert_user)
      VALUES (${pregnancyId}, ${deliveredAt}, ${mode}, ${idOrNull(input.doctor_id)}, ${intIn(input.blood_loss_ml, 0, 5000, "النزف (مل)")},
        ${text(input.complications, 2000) || null}, ${text(input.notes, 2000) || null}, ${userId}) RETURNING id
    `) as any[]
    const created: string[] = []
    for (const b of cleanBabies) {
      let patientId: number | null = null
      if (b.outcome === "live") {
        const mrn = await nextNo("patient", "", 7)
        const [p] = (await sql`
          INSERT INTO hos_patients (mrn, first_name, family_name, gender, birth_date, phone, city, address, insurer_id, policy_no, coverage_percent, insurance_expiry,
            emergency_contact, notes, insert_user)
          VALUES (${mrn}, ${b.gender === "F" ? "مولودة" : "مولود"}, ${g.family_name || ""}, ${b.gender}, ${deliveredAt.toISOString().slice(0, 10)}::date, ${g.phone}, ${g.city}, ${g.address},
            ${g.insurer_id}, ${g.policy_no}, ${g.coverage_percent}, ${g.insurance_expiry}, ${String(g.full_name).slice(0, 120)}, ${`مولود للأم ${g.full_name} — ملف ${g.mrn}`}, ${userId})
          RETURNING id
        `) as any[]
        patientId = Number(p.id)
        created.push(mrn)
      }
      await sql`INSERT INTO hos_newborns (delivery_id, gender, weight_g, apgar1, apgar5, outcome, patient_id)
        VALUES (${delivery.id}, ${b.gender}, ${b.weight_g}, ${b.apgar1}, ${b.apgar5}, ${b.outcome}, ${patientId})`
    }
    await sql`UPDATE hos_pregnancies SET status = 'delivered' WHERE id = ${pregnancyId}`
    return { delivery_id: Number(delivery.id), newborn_files: created }
  })
}

export async function closePregnancy(id: number, reason: string) {
  await ensureHospitalTables()
  const value = text(reason, 500)
  if (!value) throw new HospitalError("اكتب سبب إغلاق ملف الحمل")
  const [row] = (await sql`UPDATE hos_pregnancies SET status = 'closed', close_reason = ${value} WHERE id = ${id} AND status = 'active' RETURNING id`) as any[]
  if (!row) throw new HospitalError("ملف الحمل ليس نشطاً")
}

// ------------------------------------------------------------------
// غسيل الكلى
// ------------------------------------------------------------------
export const DIALYSIS_SHIFTS = ["morning", "noon", "evening"] as const

export async function listDialysisPlans(activeOnly: boolean) {
  await ensureHospitalTables()
  return sql`
    SELECT pl.*, p.full_name, p.mrn, s.name AS station_name, sv.name AS service_name, sv.price AS service_price,
      (SELECT post_weight FROM hos_dialysis_sessions x WHERE x.plan_id = pl.id AND x.status = 'done' ORDER BY x.session_date DESC LIMIT 1) AS last_post_weight
    FROM hos_dialysis_plans pl JOIN hos_patients p ON p.id = pl.patient_id LEFT JOIN hos_dialysis_stations s ON s.id = pl.station_id LEFT JOIN hos_services sv ON sv.id = pl.service_id
    WHERE (NOT ${activeOnly} OR pl.is_active) ORDER BY pl.is_active DESC, p.full_name
  `
}

export async function saveDialysisPlan(input: any, userId: string) {
  await ensureHospitalTables()
  const id = idOrNull(input.id)
  const patientId = idOrNull(input.patient_id)
  if (!patientId) throw new HospitalError("اختر المريض")
  const dry = numOrNull(input.dry_weight)
  if (dry == null || dry < 10 || dry > 250) throw new HospitalError("أدخل الوزن الجاف (10–250 كغ)")
  const duration = intIn(input.duration_min, 60, 480, "مدة الجلسة (دقيقة)") || 240
  const weekdays = [...new Set((Array.isArray(input.weekdays) ? input.weekdays : []).map(Number).filter((d: number) => d >= 0 && d <= 6))].sort() as number[]
  if (!weekdays.length) throw new HospitalError("اختر أيام الغسيل")
  const shift = DIALYSIS_SHIFTS.includes(input.shift) ? String(input.shift) : "morning"
  const hbv = input.hbv_positive === true
  const stationId = idOrNull(input.station_id)
  if (stationId) {
    const [st] = (await sql`SELECT hbv_only, is_active FROM hos_dialysis_stations WHERE id = ${stationId}`) as any[]
    if (!st?.is_active) throw new HospitalError("جهاز الغسيل غير موجود أو موقوف")
    if (Boolean(st.hbv_only) !== hbv) throw new HospitalError(hbv ? "مريض التهاب الكبد ب على أجهزة التهاب الكبد ب فقط" : "هذا الجهاز مخصص لمرضى التهاب الكبد ب")
  }
  const values = [dry, duration, text(input.dialyzer, 40) || null, intIn(input.blood_flow, 100, 600, "سرعة الدم"), intIn(input.dialysate_flow, 300, 1000, "سرعة المحلول"),
    ["AVF", "AVG", "CVC"].includes(input.access_type) ? String(input.access_type) : null, hbv, weekdays, shift, stationId, idOrNull(input.service_id), text(input.notes, 1000) || null]
  if (id) {
    await sql`UPDATE hos_dialysis_plans SET dry_weight = ${values[0] as number}, duration_min = ${values[1] as number}, dialyzer = ${values[2] as string}, blood_flow = ${values[3] as number},
      dialysate_flow = ${values[4] as number}, access_type = ${values[5] as string}, hbv_positive = ${hbv}, weekdays = ${weekdays}::smallint[], shift = ${shift}, station_id = ${stationId},
      service_id = ${values[10] as number}, notes = ${values[11] as string}, is_active = ${input.is_active == null ? true : Boolean(input.is_active)} WHERE id = ${id}`
    return { id }
  }
  const [busy] = (await sql`SELECT 1 FROM hos_dialysis_plans WHERE patient_id = ${patientId} AND is_active`) as any[]
  if (busy) throw new HospitalError("للمريض خطة غسيل فعّالة — عدّلها")
  const [row] = (await sql`
    INSERT INTO hos_dialysis_plans (patient_id, dry_weight, duration_min, dialyzer, blood_flow, dialysate_flow, access_type, hbv_positive, weekdays, shift, station_id, service_id, notes, insert_user)
    VALUES (${patientId}, ${dry}, ${duration}, ${values[2] as string}, ${values[3] as number}, ${values[4] as number}, ${values[5] as string}, ${hbv}, ${weekdays}::smallint[], ${shift},
      ${stationId}, ${values[10] as number}, ${values[11] as string}, ${userId}) RETURNING id
  `) as any[]
  return { id: Number(row.id) }
}

/** توليد جلسات 7 أيام من تاريخ: الجهاز المفضل إن كان شاغراً ومتوافقاً، وإلا أول جهاز متوافق شاغر */
export async function generateDialysisWeek(from: string, userId: string) {
  await ensureHospitalTables()
  const start = isoDate(from) || today()
  if (start < today()) throw new HospitalError("لا تُولَّد جلسات لأيام سابقة")
  return withTenantTransaction(async () => {
    await sql`SELECT pg_advisory_xact_lock(827400, 1)`
    const plans = (await sql`SELECT pl.*, p.full_name FROM hos_dialysis_plans pl JOIN hos_patients p ON p.id = pl.patient_id WHERE pl.is_active AND p.is_active ORDER BY pl.id`) as any[]
    const stations = (await sql`SELECT id, hbv_only FROM hos_dialysis_stations WHERE is_active ORDER BY id`) as any[]
    const days = (await sql`SELECT (${start}::date + g)::text AS d, EXTRACT(DOW FROM ${start}::date + g)::int AS dow FROM generate_series(0, 6) g`) as any[]
    let created = 0
    const skipped: string[] = []
    for (const day of days) {
      for (const plan of plans) {
        if (!(plan.weekdays || []).map(Number).includes(Number(day.dow))) continue
        const [exists] = (await sql`SELECT 1 FROM hos_dialysis_sessions WHERE plan_id = ${plan.id} AND session_date = ${day.d}::date AND status <> 'cancelled'`) as any[]
        if (exists) continue
        const used = new Set(((await sql`SELECT station_id FROM hos_dialysis_sessions WHERE session_date = ${day.d}::date AND shift = ${plan.shift} AND status <> 'cancelled'`) as any[]).map((r) => Number(r.station_id)))
        const fits = stations.filter((s) => Boolean(s.hbv_only) === Boolean(plan.hbv_positive) && !used.has(Number(s.id)))
        const station = fits.find((s) => Number(s.id) === Number(plan.station_id)) || fits[0]
        if (!station) { skipped.push(`${plan.full_name} — ${day.d}`); continue }
        await sql`INSERT INTO hos_dialysis_sessions (plan_id, patient_id, station_id, session_date, shift, insert_user)
          VALUES (${plan.id}, ${plan.patient_id}, ${station.id}, ${day.d}::date, ${plan.shift}, ${userId})`
        created++
      }
    }
    return { created, skipped }
  })
}

export async function dialysisDay(date: string) {
  await ensureHospitalTables()
  const day = isoDate(date) || today()
  const [stations, sessions] = await Promise.all([
    sql`SELECT id, name, hbv_only FROM hos_dialysis_stations WHERE is_active ORDER BY id`,
    sql`
      SELECT x.*, p.full_name, p.mrn, pl.dry_weight, pl.duration_min, pl.hbv_positive, pl.access_type, s.name AS station_name, v.visit_no,
        (SELECT y.post_weight FROM hos_dialysis_sessions y WHERE y.plan_id = x.plan_id AND y.status = 'done' AND y.session_date < x.session_date
          ORDER BY y.session_date DESC LIMIT 1) AS prev_post_weight
      FROM hos_dialysis_sessions x JOIN hos_patients p ON p.id = x.patient_id JOIN hos_dialysis_plans pl ON pl.id = x.plan_id
      JOIN hos_dialysis_stations s ON s.id = x.station_id LEFT JOIN hos_visits v ON v.id = x.visit_id
      WHERE x.session_date = ${day}::date AND x.status <> 'cancelled' ORDER BY x.shift, s.id`,
  ])
  return {
    stations,
    sessions: (sessions as any[]).map((s) => {
      const idwg = s.pre_weight != null && s.prev_post_weight != null ? Math.round((num(s.pre_weight) - num(s.prev_post_weight)) * 100) / 100 : null
      return { ...s, idwg, idwg_high: idwg != null && idwg > 3 }
    }),
  }
}

/** بدء الجلسة: الوزن والضغط قبل الغسيل؛ هدف السحب = الوزن قبل - الوزن الجاف؛ يُفتح تسجيل «غسيل كلى» للفوترة */
export async function startDialysis(id: number, input: any, userId: string, branchId: number | null) {
  await ensureHospitalTables()
  const pre = numOrNull(input.pre_weight)
  if (pre == null || pre < 10 || pre > 260) throw new HospitalError("أدخل الوزن قبل الغسيل")
  const sys = intIn(input.pre_bp_sys, 50, 260, "الضغط الانقباضي"), dia = intIn(input.pre_bp_dia, 30, 160, "الضغط الانبساطي")
  if (sys == null || dia == null) throw new HospitalError("أدخل ضغط الدم قبل الغسيل")
  return withTenantTransaction(async () => {
    const [s] = (await sql`SELECT x.*, pl.dry_weight, x.session_date = CURRENT_DATE AS is_today FROM hos_dialysis_sessions x JOIN hos_dialysis_plans pl ON pl.id = x.plan_id WHERE x.id = ${id} FOR UPDATE OF x`) as any[]
    if (!s) throw new HospitalError("الجلسة غير موجودة")
    if (s.status !== "scheduled") throw new HospitalError("تبدأ الجلسة المجدولة فقط")
    if (!s.is_today) throw new HospitalError("تبدأ الجلسة في يومها")
    const ufGoal = Math.max(0, Math.round((pre - num(s.dry_weight)) * 100) / 100)
    const visitId = await createVisitInTx(Number(s.patient_id), null, "dialysis", "جلسة غسيل كلى", userId, branchId)
    await sql`UPDATE hos_visits SET status = 'in_progress' WHERE id = ${visitId}`
    await sql`UPDATE hos_dialysis_sessions SET status = 'in_progress', started_at = now(), pre_weight = ${pre}, pre_bp_sys = ${sys}, pre_bp_dia = ${dia}, uf_goal = ${ufGoal}, visit_id = ${visitId}
      WHERE id = ${id}`
    return { uf_goal: ufGoal }
  })
}

export async function finishDialysis(id: number, input: any, userId: string) {
  await ensureHospitalTables()
  const post = numOrNull(input.post_weight)
  if (post == null || post < 10 || post > 260) throw new HospitalError("أدخل الوزن بعد الغسيل")
  const sys = intIn(input.post_bp_sys, 50, 260, "الضغط الانقباضي"), dia = intIn(input.post_bp_dia, 30, 160, "الضغط الانبساطي")
  if (sys == null || dia == null) throw new HospitalError("أدخل ضغط الدم بعد الغسيل")
  const uf = numOrNull(input.uf_removed)
  if (uf == null || uf < 0 || uf > 10) throw new HospitalError("أدخل كمية السوائل المسحوبة (0–10 لتر)")
  return withTenantTransaction(async () => {
    const [s] = (await sql`
      SELECT x.*, pl.service_id, sv.price, sv.product_id, sv.name AS service_name FROM hos_dialysis_sessions x JOIN hos_dialysis_plans pl ON pl.id = x.plan_id
      LEFT JOIN hos_services sv ON sv.id = pl.service_id WHERE x.id = ${id} FOR UPDATE OF x
    `) as any[]
    if (!s) throw new HospitalError("الجلسة غير موجودة")
    if (s.status !== "in_progress") throw new HospitalError("ابدأ الجلسة أولاً")
    await sql`UPDATE hos_dialysis_sessions SET status = 'done', ended_at = now(), post_weight = ${post}, post_bp_sys = ${sys}, post_bp_dia = ${dia}, uf_removed = ${uf},
      notes = ${text(input.notes, 1000) || null} WHERE id = ${id}`
    await sql`UPDATE hos_visits SET status = 'done', closed_at = now() WHERE id = ${s.visit_id}`
    const sessionPrice = s.service_id ? await itemPrice("service", Number(s.service_id), await visitPriceContext(Number(s.visit_id))) : 0
    if (sessionPrice > 0) {
      await addChargeInTx({ visitId: Number(s.visit_id), source: "dialysis", sourceId: id, description: `${s.service_name || "جلسة غسيل كلى"} — ${String(s.session_date).slice(0, 10)}`,
        unitPrice: sessionPrice, productId: s.product_id ? Number(s.product_id) : null, userId })
    }
    return { ok: true }
  })
}

export async function markDialysis(id: number, status: string, reason: string) {
  await ensureHospitalTables()
  if (!["missed", "cancelled"].includes(status)) throw new HospitalError("حالة غير صحيحة")
  const value = text(reason, 300)
  if (status === "cancelled" && !value) throw new HospitalError("اكتب سبب إلغاء الجلسة")
  const [row] = (await sql`UPDATE hos_dialysis_sessions SET status = ${status}, notes = ${value || null}
    WHERE id = ${id} AND status = 'scheduled' AND (${status} = 'cancelled' OR session_date <= CURRENT_DATE) RETURNING id`) as any[]
  if (!row) throw new HospitalError(status === "missed" ? "الغياب يُسجَّل لجلسة مجدولة حلّ يومها" : "تُلغى الجلسة المجدولة فقط")
}

export async function dialysisHistory(patientId: number) {
  await ensureHospitalTables()
  return sql`
    SELECT session_date, pre_weight, post_weight, uf_goal, uf_removed, pre_bp_sys, pre_bp_dia, post_bp_sys, post_bp_dia, status
    FROM hos_dialysis_sessions WHERE patient_id = ${patientId} AND status IN ('done', 'missed') ORDER BY session_date DESC LIMIT 30
  `
}

// ------------------------------------------------------------------
// التأهيل والعلاج الطبيعي
// ------------------------------------------------------------------
export const REHAB_DISCIPLINES = ["physio", "occupational", "speech"] as const

export async function listRehabPlans(filters: { status?: string | null; search?: string | null }) {
  await ensureHospitalTables()
  const like = filters.search ? `%${filters.search}%` : null
  return sql`
    SELECT r.id, r.plan_no, r.discipline, r.status, r.planned_sessions, r.outcome, r.created_at, r.closed_at, r.price, r.goals,
      p.id AS patient_id, p.full_name, p.mrn, d.name AS doctor_name, u.full_name AS therapist_name,
      (SELECT COUNT(*)::int FROM hos_rehab_sessions s WHERE s.plan_id = r.id AND s.attended) AS attended,
      (SELECT COUNT(*)::int FROM hos_rehab_sessions s WHERE s.plan_id = r.id AND NOT s.attended) AS missed
    FROM hos_rehab_plans r JOIN hos_patients p ON p.id = r.patient_id LEFT JOIN hos_doctors d ON d.id = r.referring_doctor_id
    LEFT JOIN user_settings u ON u.user_id::text = r.therapist_user
    WHERE (${filters.status || null}::text IS NULL OR r.status = ${filters.status || null})
      AND (${like}::text IS NULL OR p.full_name ILIKE ${like} OR p.mrn ILIKE ${like} OR r.plan_no ILIKE ${like})
    ORDER BY CASE r.status WHEN 'active' THEN 0 ELSE 1 END, r.id DESC LIMIT 1000
  `
}

export async function createRehabPlan(input: any, userId: string, branchId: number | null) {
  await ensureHospitalTables()
  const patientId = idOrNull(input.patient_id)
  if (!patientId) throw new HospitalError("اختر المريض")
  const goals = text(input.goals, 2000)
  if (!goals) throw new HospitalError("اكتب أهداف الخطة")
  const planned = intIn(input.planned_sessions, 1, 100, "عدد الجلسات")
  if (!planned) throw new HospitalError("حدد عدد الجلسات")
  const discipline = REHAB_DISCIPLINES.includes(input.discipline) ? String(input.discipline) : "physio"
  const serviceId = idOrNull(input.service_id)
  let price = input.price === "" || input.price == null ? null : num(input.price)
  if (price != null && price < 0) throw new HospitalError("السعر يجب ألا يكون سالباً")
  if (serviceId) {
    const [service] = (await sql`SELECT price, is_active FROM hos_services WHERE id = ${serviceId}`) as any[]
    if (!service?.is_active) throw new HospitalError("الخدمة غير موجودة أو موقوفة")
    if (price == null) price = await itemPrice("service", serviceId, await patientPriceContext(patientId, idOrNull(input.referring_doctor_id)))
  }
  return withTenantTransaction(async () => {
    const visitId = await createVisitInTx(patientId, null, "rehab", `خطة تأهيل — ${goals.slice(0, 120)}`, userId, branchId)
    await sql`UPDATE hos_visits SET status = 'in_progress' WHERE id = ${visitId}`
    const no = await nextNo("rehab", "RH")
    const [row] = (await sql`
      INSERT INTO hos_rehab_plans (plan_no, patient_id, visit_id, discipline, referring_doctor_id, therapist_user, diagnosis, goals, planned_sessions, service_id, price,
        initial_pain, initial_function, insert_user)
      VALUES (${no}, ${patientId}, ${visitId}, ${discipline}, ${idOrNull(input.referring_doctor_id)}, ${text(input.therapist_user, 80) || userId}, ${text(input.diagnosis, 1000) || null},
        ${goals}, ${planned}, ${serviceId}, ${price ?? 0}, ${intIn(input.initial_pain, 0, 10, "الألم")}, ${intIn(input.initial_function, 0, 100, "الوظيفة")}, ${userId})
      RETURNING id
    `) as any[]
    return { id: Number(row.id), plan_no: no }
  })
}

export async function loadRehabPlan(id: number) {
  await ensureHospitalTables()
  const [plan] = (await sql`
    SELECT r.*, p.full_name, p.mrn, d.name AS doctor_name, u.full_name AS therapist_name, sv.name AS service_name, v.visit_no
    FROM hos_rehab_plans r JOIN hos_patients p ON p.id = r.patient_id LEFT JOIN hos_doctors d ON d.id = r.referring_doctor_id
    LEFT JOIN user_settings u ON u.user_id::text = r.therapist_user LEFT JOIN hos_services sv ON sv.id = r.service_id LEFT JOIN hos_visits v ON v.id = r.visit_id
    WHERE r.id = ${id}
  `) as any[]
  if (!plan) throw new HospitalError("خطة التأهيل غير موجودة")
  const sessions = await sql`SELECT s.*, u.full_name AS user_name FROM hos_rehab_sessions s LEFT JOIN user_settings u ON u.user_id::text = s.insert_user
    WHERE s.plan_id = ${id} ORDER BY s.session_date DESC, s.id DESC`
  return { plan, sessions }
}

export async function addRehabSession(planId: number, input: any, userId: string) {
  await ensureHospitalTables()
  const attended = input.attended !== false
  const date = isoDate(input.session_date) || today()
  if (date > today()) throw new HospitalError("تاريخ الجلسة بعد اليوم")
  const before = intIn(input.pain_before, 0, 10, "الألم قبل"), after = intIn(input.pain_after, 0, 10, "الألم بعد"), fn = intIn(input.function_score, 0, 100, "درجة الوظيفة")
  if (attended && before == null) throw new HospitalError("أدخل درجة الألم قبل الجلسة")
  return withTenantTransaction(async () => {
    const [plan] = (await sql`
      SELECT r.*, sv.product_id, (SELECT COUNT(*)::int FROM hos_rehab_sessions s WHERE s.plan_id = r.id AND s.attended) AS attended_count
      FROM hos_rehab_plans r LEFT JOIN hos_services sv ON sv.id = r.service_id WHERE r.id = ${planId} FOR UPDATE OF r
    `) as any[]
    if (!plan) throw new HospitalError("خطة التأهيل غير موجودة")
    if (plan.status !== "active") throw new HospitalError("الخطة مغلقة")
    if (attended && Number(plan.attended_count) >= Number(plan.planned_sessions)) throw new HospitalError("اكتمل عدد جلسات الخطة — أغلقها أو أنشئ خطة جديدة")
    const [row] = (await sql`
      INSERT INTO hos_rehab_sessions (plan_id, session_date, attended, pain_before, pain_after, function_score, notes, insert_user)
      VALUES (${planId}, ${date}::date, ${attended}, ${attended ? before : null}, ${attended ? after : null}, ${attended ? fn : null}, ${text(input.notes, 1000) || null}, ${userId})
      RETURNING id
    `) as any[]
    if (attended && num(plan.price) > 0) {
      await addChargeInTx({ visitId: Number(plan.visit_id), source: "rehab", sourceId: Number(row.id), description: `جلسة تأهيل ${Number(plan.attended_count) + 1}/${plan.planned_sessions} — ${plan.plan_no}`,
        unitPrice: num(plan.price), productId: plan.product_id ? Number(plan.product_id) : null, userId })
    }
    return { id: Number(row.id) }
  })
}

export async function closeRehabPlan(id: number, input: any) {
  await ensureHospitalTables()
  const outcome = ["goals_met", "partial", "not_met", "cancelled"].includes(input.outcome) ? String(input.outcome) : ""
  if (!outcome) throw new HospitalError("حدد نتيجة الخطة")
  const note = text(input.close_note, 1000)
  if (outcome === "cancelled") {
    if (!note) throw new HospitalError("اكتب سبب إلغاء الخطة")
    const [att] = (await sql`SELECT 1 FROM hos_rehab_sessions WHERE plan_id = ${id} AND attended LIMIT 1`) as any[]
    if (att) throw new HospitalError("للخطة جلسات حضور — أغلقها بنتيجة بدل الإلغاء")
  }
  const [row] = (await sql`
    UPDATE hos_rehab_plans SET status = ${outcome === "cancelled" ? "cancelled" : "closed"}, outcome = ${outcome}, final_pain = ${intIn(input.final_pain, 0, 10, "الألم")},
      final_function = ${intIn(input.final_function, 0, 100, "الوظيفة")}, close_note = ${note || null}, closed_at = now()
    WHERE id = ${id} AND status = 'active' RETURNING visit_id
  `) as any[]
  if (!row) throw new HospitalError("الخطة ليست نشطة")
  await sql`UPDATE hos_visits SET status = ${outcome === "cancelled" ? "cancelled" : "done"}, closed_at = now() WHERE id = ${row.visit_id} AND status <> 'cancelled'`
}

export async function rehabKpis(from: string | null, to: string | null) {
  await ensureHospitalTables()
  const f = isoDate(from), t = isoDate(to)
  const [row] = (await sql`
    SELECT
      COUNT(*) FILTER (WHERE NOT s.attended)::int AS missed, COUNT(*)::int AS total,
      ROUND(AVG(s.pain_before - s.pain_after) FILTER (WHERE s.attended AND s.pain_after IS NOT NULL), 2) AS avg_pain_drop,
      (SELECT COUNT(*)::int FROM hos_rehab_plans r WHERE r.status = 'closed' AND (${f}::date IS NULL OR r.closed_at::date >= ${f}::date) AND (${t}::date IS NULL OR r.closed_at::date <= ${t}::date)) AS closed,
      (SELECT COUNT(*)::int FROM hos_rehab_plans r WHERE r.outcome = 'goals_met' AND (${f}::date IS NULL OR r.closed_at::date >= ${f}::date) AND (${t}::date IS NULL OR r.closed_at::date <= ${t}::date)) AS goals_met
    FROM hos_rehab_sessions s WHERE (${f}::date IS NULL OR s.session_date >= ${f}::date) AND (${t}::date IS NULL OR s.session_date <= ${t}::date)
  `) as any[]
  const total = Number(row.total) || 0, closed = Number(row.closed) || 0
  return {
    sessions: total, missed: Number(row.missed) || 0, no_show_rate: total ? Math.round((Number(row.missed) / total) * 1000) / 10 : 0,
    avg_pain_drop: row.avg_pain_drop == null ? null : Number(row.avg_pain_drop), closed, goals_met_rate: closed ? Math.round((Number(row.goals_met) / closed) * 1000) / 10 : 0,
  }
}
