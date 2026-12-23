import { createHash } from "crypto"
import sql, { resolveCurrentDbName, withTenantTransaction } from "@/lib/database"
import { ensureHospitalTables, HospitalError, idOrNull, text } from "@/lib/hospitals"
import { guestTableToken, newTableSecret } from "@/lib/restaurant-guest-orders"
import { syncLabRadFees } from "@/lib/hospital-doctor-fees"

// المرحلة D3: ربط الأجهزة. جسر محلي بجانب كل جهاز (خدمة ويندوز) يتحدث ASTM/HL7 مع المحلل أو DICOM مع جهاز الأشعة/PACS،
// ويتواصل مع نون بـ JSON عبر /api/hospital-devices/* وترويسة X-Device-Key.
// المختبر: الباركود = رقم طلب المختبر؛ النتائج تُكتب في البنود ولا يكتمل الطلب آلياً (يراجعها فني المختبر ويحفظ).
// الأشعة: رقم الطلب = Accession Number؛ قائمة العمل للجهاز (MWL) وإشعار الدراسة (Study UID ورابط العارض) ⇐ «قيد التقرير».

export class DeviceError extends HospitalError {
  constructor(message: string, public status = 400) { super(message) }
}
const hashKey = (secret: string) => createHash("sha256").update(secret).digest("hex")

/** مفتاح جديد للجهاز (يُبطل القديم) — يُعرض مرة واحدة */
export async function generateDeviceKey(deviceId: number) {
  await ensureHospitalTables()
  const [device] = (await sql`SELECT id FROM hos_devices WHERE id = ${deviceId}`) as any[]
  if (!device) throw new HospitalError("الجهاز غير موجود")
  const secret = newTableSecret()
  await sql`UPDATE hos_devices SET api_key_hash = ${hashKey(secret)}, key_created_at = now() WHERE id = ${deviceId}`
  return { key: guestTableToken(await resolveCurrentDbName(), secret) }
}

export async function revokeDeviceKey(deviceId: number) {
  await ensureHospitalTables()
  await sql`UPDATE hos_devices SET api_key_hash = NULL, key_created_at = NULL WHERE id = ${deviceId}`
}

export async function deviceCodes(deviceId: number) {
  await ensureHospitalTables()
  return sql`SELECT t.id AS test_id, t.code, t.name, c.device_code FROM hos_lab_tests t
    LEFT JOIN hos_lab_test_device_codes c ON c.test_id = t.id AND c.device_id = ${deviceId} WHERE t.is_active ORDER BY t.name`
}

export async function saveDeviceCodes(deviceId: number, lines: any[]) {
  await ensureHospitalTables()
  const clean = (Array.isArray(lines) ? lines : []).map((l) => ({ testId: idOrNull(l.test_id), code: text(l.device_code, 40) })).filter((l) => l.testId && l.code)
  const seen = new Set<string>()
  for (const l of clean) {
    const key = l.code.toLowerCase()
    if (seen.has(key)) throw new HospitalError(`رمز الجهاز مكرر: ${l.code}`)
    seen.add(key)
  }
  return withTenantTransaction(async () => {
    const [device] = (await sql`SELECT kind FROM hos_devices WHERE id = ${deviceId}`) as any[]
    if (!device) throw new HospitalError("الجهاز غير موجود")
    if (device.kind !== "lab") throw new HospitalError("ربط رموز الفحوص لأجهزة المختبر فقط")
    await sql`DELETE FROM hos_lab_test_device_codes WHERE device_id = ${deviceId}`
    for (const l of clean) await sql`INSERT INTO hos_lab_test_device_codes (test_id, device_id, device_code) VALUES (${l.testId}, ${deviceId}, ${l.code})`
    return { saved: clean.length }
  })
}

export async function deviceMessages(filters: { deviceId?: number | null; status?: string | null }) {
  await ensureHospitalTables()
  return sql`
    SELECT m.id, m.device_id, d.code AS device_code, d.name AS device_name, m.received_at, m.endpoint, m.payload::text AS payload, m.status, m.error
    FROM hos_device_messages m LEFT JOIN hos_devices d ON d.id = m.device_id
    WHERE (${filters.deviceId || null}::int IS NULL OR m.device_id = ${filters.deviceId || null}) AND (${filters.status || null}::text IS NULL OR m.status = ${filters.status || null})
    ORDER BY m.id DESC LIMIT 300`
}

// ------------------------------------------------------------------
// نقاط الجسر (بلا جلسة — بمفتاح الجهاز، وتعمل داخل قاعدة شركة المفتاح)
// ------------------------------------------------------------------
type Device = { id: number; code: string; kind: string; modality: string | null }

export async function authenticateDevice(secret: string, kind: "lab" | "radiology"): Promise<Device> {
  await ensureHospitalTables()
  const [device] = (await sql`SELECT id, code, kind, modality, is_active FROM hos_devices WHERE api_key_hash = ${hashKey(secret)}`) as any[]
  if (!device) throw new DeviceError("مفتاح الجهاز غير صحيح", 401)
  if (!device.is_active) throw new DeviceError("الجهاز موقوف", 403)
  if (device.kind !== kind) throw new DeviceError(kind === "lab" ? "هذا المفتاح لجهاز أشعة" : "هذا المفتاح لجهاز مختبر", 403)
  await sql`UPDATE hos_devices SET last_seen_at = now() WHERE id = ${device.id}`
  return { id: Number(device.id), code: device.code, kind: device.kind, modality: device.modality }
}

async function logMessage(deviceId: number | null, endpoint: string, payload: unknown, status: string, error: string | null) {
  await sql`INSERT INTO hos_device_messages (device_id, endpoint, payload, status, error) VALUES (${deviceId}, ${endpoint}, ${JSON.stringify(payload ?? {})}::jsonb, ${status}, ${error})`
}

const deviceFlag = (flag: unknown) => {
  const f = String(flag ?? "").trim().toLowerCase()
  return f === "h" || f === "high" || f === "hh" ? "H" : f === "l" || f === "low" || f === "ll" ? "L" : f === "n" || f === "normal" ? "N" : f === "a" || f === "abnormal" ? "A" : null
}

/** نتائج المحلل: { sample_barcode, results: [{ code, value, unit?, flag?, note? }] } */
export async function receiveLabResults(device: Device, message: any) {
  const barcode = text(message?.sample_barcode, 30)
  const results = Array.isArray(message?.results) ? message.results.slice(0, 200) : []
  if (!barcode) { await logMessage(device.id, "lab-results", message, "error", "missing barcode"); throw new DeviceError("باركود العينة مفقود") }
  const outcome = await withTenantTransaction(async () => {
    const [order] = (await sql`SELECT id, status FROM hos_lab_orders WHERE lower(order_no) = lower(${barcode}) FOR UPDATE`) as any[]
    if (!order) return { error: `unknown barcode ${barcode}`, status: 404 }
    if (order.status === "cancelled") return { error: "order cancelled", status: 409 }
    if (order.status === "completed") return { error: "order already completed — results are locked", status: 409 }
    let matched = 0
    const unmatched: string[] = []
    for (const r of results) {
      const code = text(r?.code, 40)
      const value = text(r?.value, 500)
      if (!code || !value) { unmatched.push(code || "?"); continue }
      const [item] = (await sql`
        SELECT i.id, t.low, t.high FROM hos_lab_order_items i JOIN hos_lab_tests t ON t.id = i.test_id
        LEFT JOIN hos_lab_test_device_codes c ON c.test_id = t.id AND c.device_id = ${device.id}
        WHERE i.lab_order_id = ${order.id} AND (lower(c.device_code) = lower(${code}) OR (c.id IS NULL AND lower(t.code) = lower(${code}))) LIMIT 1`) as any[]
      if (!item) { unmatched.push(code); continue }
      let flag = deviceFlag(r?.flag)
      const n = Number(value)
      if (!flag && Number.isFinite(n)) flag = item.low != null && n < Number(item.low) ? "L" : item.high != null && n > Number(item.high) ? "H" : "N"
      await sql`UPDATE hos_lab_order_items SET result = ${value}, flag = ${flag}, result_note = ${text(r?.note, 500) || null}, resulted_at = now(),
        resulted_by = ${`device:${device.code}`}, device_id = ${device.id} WHERE id = ${item.id}`
      // نتيجة الجهاز لا تُنسب لطبيب: يُلغى أجر طبيب سابق لهذا البند إن وُجد
      await syncLabRadFees([{ type: "lab", id: Number(item.id) }], "")
      matched++
    }
    if (matched) await sql`UPDATE hos_lab_orders SET status = 'collected', collected_at = COALESCE(collected_at, now()) WHERE id = ${order.id} AND status = 'ordered'`
    return { order_id: Number(order.id), matched, unmatched }
  })
  if ("error" in outcome) {
    await logMessage(device.id, "lab-results", message, "error", outcome.error ?? null)
    throw new DeviceError(outcome.error!, outcome.status)
  }
  await logMessage(device.id, "lab-results", message, outcome.unmatched.length === 0 ? "processed" : outcome.matched ? "partial" : "error",
    outcome.unmatched.length ? `unmatched: ${outcome.unmatched.join(",")}` : null)
  return outcome
}

/** استعلام المحلل عن العينة (ثنائي الاتجاه): المريض والفحوص المطلوبة برموز الجهاز */
export async function labHostQuery(device: Device, barcodeInput: string) {
  const barcode = text(barcodeInput, 30)
  const [order] = (await sql`
    SELECT o.id, o.order_no, o.order_no AS sample_barcode, o.priority, o.status, o.ordered_at, p.mrn, p.full_name AS patient_name, p.gender, p.birth_date
    FROM hos_lab_orders o JOIN hos_visits v ON v.id = o.visit_id JOIN hos_patients p ON p.id = v.patient_id
    WHERE lower(o.order_no) = lower(${barcode}) AND o.status IN ('ordered', 'collected')`) as any[]
  if (!order) throw new DeviceError("لا يوجد طلب مفتوح لهذا الباركود", 404)
  const tests = await sql`
    SELECT COALESCE(c.device_code, t.code) AS code, t.name, COALESCE(i.result, '') <> '' AS has_result
    FROM hos_lab_order_items i JOIN hos_lab_tests t ON t.id = i.test_id LEFT JOIN hos_lab_test_device_codes c ON c.test_id = t.id AND c.device_id = ${device.id}
    WHERE i.lab_order_id = ${order.id} ORDER BY t.name`
  return { order, tests }
}

/** قائمة عمل جهاز الأشعة (يحوّلها الجسر إلى DICOM Modality Worklist): طلبات آخر 3 أيام لنوع الجهاز أو المسندة إليه */
export async function modalityWorklist(device: Device) {
  return sql`
    SELECT o.order_no AS accession, o.priority, o.ordered_at AS scheduled_at, e.code AS exam_code, e.name AS exam_name, e.modality,
      p.mrn AS patient_id, p.full_name AS patient_name, p.gender, p.birth_date, d.name AS referring_doctor
    FROM hos_radiology_orders o JOIN hos_radiology_exams e ON e.id = o.exam_id JOIN hos_visits v ON v.id = o.visit_id JOIN hos_patients p ON p.id = v.patient_id
    LEFT JOIN hos_doctors d ON d.id = o.doctor_id
    WHERE o.status = 'ordered' AND o.ordered_at > now() - interval '3 days'
      AND (o.device_id = ${device.id} OR (o.device_id IS NULL AND ${device.modality || null}::text IS NOT NULL AND lower(e.modality) = lower(${device.modality || ""})))
    ORDER BY (o.priority IN ('urgent', 'stat')) DESC, o.ordered_at`
}

/** الجهاز/PACS أبلغ بانتهاء التصوير: { accession, study_instance_uid?, pacs_url? } ⇐ «قيد التقرير» */
export async function receiveRadiologyStudy(device: Device, message: any) {
  const accession = text(message?.accession, 20)
  const uid = text(message?.study_instance_uid, 80) || null
  const url = text(message?.pacs_url, 400) || null
  if (url && !/^https?:\/\//i.test(url)) { await logMessage(device.id, "radiology-study", message, "error", "bad pacs_url"); throw new DeviceError("رابط العارض يجب أن يبدأ بـ http") }
  if (uid && !/^[0-9.]+$/.test(uid)) { await logMessage(device.id, "radiology-study", message, "error", "bad study uid"); throw new DeviceError("Study Instance UID غير صالح") }
  const rows = (await sql`
    UPDATE hos_radiology_orders SET study_instance_uid = COALESCE(${uid}, study_instance_uid), pacs_url = COALESCE(${url}, pacs_url), device_id = ${device.id},
      status = CASE WHEN status = 'ordered' THEN 'performed' ELSE status END, performed_at = COALESCE(performed_at, now())
    WHERE lower(order_no) = lower(${accession}) AND status <> 'cancelled' RETURNING id, status`) as any[]
  await logMessage(device.id, "radiology-study", message, rows.length ? "processed" : "error", rows.length ? null : "unknown accession")
  if (!rows.length) throw new DeviceError(`رقم الطلب غير معروف: ${accession}`, 404)
  return { order_id: Number(rows[0].id), status: rows[0].status }
}
