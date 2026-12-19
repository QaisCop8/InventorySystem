import sql, { withTenantTransaction } from "@/lib/database"
import { ensureHospitalTables, getHospitalSettings, HospitalError, idOrNull, isoDate, nextNo, num, text } from "@/lib/hospitals"
import { createVisitInTx } from "@/lib/hospital-visits"

// المرحلة ب — التنويم: لوحة الأسرّة، الإدخال (مباشر أو من تسجيل عيادة)، النقل بين الأسرّة، الخروج مع ملخص،
// MAR (إعطاء الأدوية)، وصرف الصيدلية. لكل إدخال زيارة kind='inpatient' فيعمل عليها ملف الزيارة (ملاحظات، علامات،
// طلبات، وصفات، تمريض) والقبض كما في العيادات. البنود: إقامة السرير لكل فترة مغلقة، والأدوية المصروفة (lib/hospital-visits.ts linesSql).

export const BED_STATUS = ["available", "occupied", "cleaning", "maintenance"] as const
export const DISCHARGE_TYPES = ["home", "transfer", "against_advice", "death", "other"] as const
const MAR_STATUS = ["given", "held", "refused"] as const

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
export async function admitPatient(input: any, userId: string, branchId: number | null) {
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
  return withTenantTransaction(async () => {
    const [current] = (await sql`SELECT admission_no FROM hos_admissions WHERE patient_id = ${patientId} AND status = 'admitted'`) as any[]
    if (current) throw new HospitalError(`المريض منوَّم حالياً (إدخال ${current.admission_no})`)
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
      INSERT INTO hos_admissions (admission_no, patient_id, visit_id, source_visit_id, doctor_id, ward_id, bed_id, reason, admit_diagnosis, insert_user)
      VALUES (${admissionNo}, ${patientId}, ${visitId}, ${sourceVisitId}, ${doctorId}, ${ward.ward_id}, ${bedId}, ${reason}, ${text(input.admit_diagnosis, 1000) || null}, ${userId})
      RETURNING id
    `) as any[]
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
           p.id AS patient_id, p.full_name AS patient_name, p.mrn, d.name AS doctor_name, w.name AS ward_name, b.code AS bed_code,
           (COALESCE(a.discharged_at, now())::date - a.admitted_at::date) AS days
    FROM hos_admissions a JOIN hos_patients p ON p.id = a.patient_id
    LEFT JOIN hos_doctors d ON d.id = a.doctor_id LEFT JOIN hos_wards w ON w.id = a.ward_id LEFT JOIN hos_beds b ON b.id = a.bed_id
    WHERE (${status}::text IS NULL OR a.status = ${status})
      AND (${pattern}::text IS NULL OR p.full_name ILIKE ${pattern} OR p.mrn ILIKE ${pattern} OR a.admission_no ILIKE ${pattern})
      AND (${from}::date IS NULL OR a.admitted_at::date >= ${from}::date) AND (${to}::date IS NULL OR a.admitted_at::date <= ${to}::date)
    ORDER BY a.status = 'admitted' DESC, a.admitted_at DESC LIMIT 1000
  `
}

export async function loadAdmission(admissionId: number) {
  await ensureHospitalTables()
  const [admission] = (await sql`
    SELECT a.*, p.full_name AS patient_name, p.mrn, p.gender, p.allergies, date_part('year', age(p.birth_date))::int AS age,
           d.name AS doctor_name, w.name AS ward_name, b.code AS bed_code, b.room, v.visit_no,
           (COALESCE(a.discharged_at, now())::date - a.admitted_at::date) AS days
    FROM hos_admissions a JOIN hos_patients p ON p.id = a.patient_id JOIN hos_visits v ON v.id = a.visit_id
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
