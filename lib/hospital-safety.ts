import sql from "@/lib/database"
import { ensureHospitalTables, HospitalError, idOrNull, text } from "@/lib/hospitals"

// المرحلة E1: سلامة الوصفات (الحساسية المتصالبة، التداخلات الدوائية، التكرار العلاجي) والإنذار المبكر NEWS2.
// نص مطابقة الدواء = الاسم العلمي (hos_drug_generics) + الاسم الإنجليزي للصنف + اسم الصنف + الاسم في الوصفة، بأحرف صغيرة.
// الأدوية الفعّالة = بنود وصفات المريض غير الملغاة خلال 30 يوماً (أو على نفس الزيارة — التنويم زيارة طويلة).

export type RxAlert = { kind: "allergy" | "interaction" | "duplicate"; severity: string; message: string; blocking: boolean }
export const SEVERITY_NAME: Record<string, string> = { contraindicated: "ممنوع", major: "خطير", moderate: "متوسط", minor: "بسيط" }
const SEVERITIES = ["minor", "moderate", "major", "contraindicated"]
const ALLERGY_KINDS = ["drug", "food", "other"]
const ALLERGY_SEVERITIES = ["mild", "moderate", "severe"]

type DrugText = { key: string; product_id: number | null; name: string; generic: string | null; text: string; rx_no?: string }

async function drugTexts(items: { product_id?: unknown; drug_name?: unknown }[]): Promise<DrugText[]> {
  const ids = items.map((i) => idOrNull(i.product_id)).filter(Boolean) as number[]
  const products = ids.length
    ? ((await sql`SELECT p.id, p.product_name, p.product_name_en, g.generic_name FROM products p LEFT JOIN hos_drug_generics g ON g.product_id = p.id WHERE p.id = ANY(${ids}::int[])`) as any[])
    : []
  return items.map((item, index) => {
    const pid = idOrNull(item.product_id)
    const product = products.find((p) => Number(p.id) === pid)
    const name = text(item.drug_name, 200) || String(product?.product_name || "")
    const generic = String(product?.generic_name || "").trim().toLowerCase() || null
    return {
      key: pid ? `p${pid}` : `n${index}:${name.toLowerCase()}`, product_id: pid, name, generic,
      text: [generic, product?.product_name_en, product?.product_name, name].filter(Boolean).join(" ").toLowerCase(),
    }
  }).filter((d) => d.name)
}

/** فحص سلامة الوصفة قبل حفظها — يُستدعى من الواجهة للعرض، ومن الحفظ لإعادة التحقق */
export async function checkPrescription(visitId: number, items: any[]): Promise<RxAlert[]> {
  await ensureHospitalTables()
  const [visit] = (await sql`SELECT v.id, v.patient_id, p.allergies AS legacy_allergies FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id WHERE v.id = ${visitId}`) as any[]
  if (!visit) throw new HospitalError("الزيارة غير موجودة")
  const fresh = await drugTexts(Array.isArray(items) ? items : [])
  if (!fresh.length) return []
  const activeRows = (await sql`
    SELECT i.product_id, i.drug_name, r.id AS rx_id, r.created_at FROM hos_prescription_items i JOIN hos_prescriptions r ON r.id = i.prescription_id JOIN hos_visits v ON v.id = r.visit_id
    WHERE v.patient_id = ${visit.patient_id} AND r.status <> 'cancelled' AND (r.visit_id = ${visitId} OR r.created_at > now() - interval '30 days')
    ORDER BY r.created_at DESC`) as any[]
  const activeTexts = await drugTexts(activeRows)
  const active = activeTexts.map((d, i) => ({ ...d, rx_no: `#${activeRows[i].rx_id}` }))
  const alerts: RxAlert[] = []

  // 1) الحساسية: المنظَّمة (مع الفئات المتصالبة) + النص الحر القديم في ملف المريض
  const allergies = (await sql`SELECT allergen, reaction, severity FROM hos_patient_allergies WHERE patient_id = ${visit.patient_id} AND kind = 'drug'`) as any[]
  const classes = (await sql`SELECT lower(allergen) AS allergen, lower(ingredient) AS ingredient FROM hos_allergy_classes`) as any[]
  for (const a of allergies) {
    const key = String(a.allergen).trim().toLowerCase()
    const terms = Array.from(new Set([key, ...classes.filter((c) => c.allergen === key).map((c) => c.ingredient)])).filter((t) => t.length >= 3)
    for (const d of fresh.filter((d) => terms.some((t) => d.text.includes(t))))
      alerts.push({ kind: "allergy", severity: "contraindicated", blocking: true, message: `حساسية: المريض لديه حساسية من «${a.allergen}»${a.reaction ? ` (${a.reaction})` : ""} — ${d.name}` })
  }
  const legacyWords = String(visit.legacy_allergies || "").toLowerCase().split(/[،,\n;]+/).map((w) => w.trim()).filter((w) => w.length > 2)
  for (const d of fresh) {
    const word = legacyWords.find((w) => d.text.includes(w))
    if (word) alerts.push({ kind: "allergy", severity: "contraindicated", blocking: true, message: `حساسية مسجلة في ملف المريض («${word}») قد تتعلق بـ ${d.name}` })
  }

  // 2) التداخلات: داخل الوصفة، ومع الأدوية الفعّالة
  const rules = (await sql`SELECT lower(ingredient_a) AS a, lower(ingredient_b) AS b, severity, effect, advice FROM hos_drug_interactions WHERE is_active`) as any[]
  const pairs: [DrugText, DrugText][] = []
  for (let i = 0; i < fresh.length; i++) {
    for (let j = i + 1; j < fresh.length; j++) pairs.push([fresh[i], fresh[j]])
    for (const act of active) if (act.key !== fresh[i].key) pairs.push([fresh[i], act])
  }
  for (const [x, y] of pairs)
    for (const rule of rules.filter((r) => (x.text.includes(r.a) && y.text.includes(r.b)) || (x.text.includes(r.b) && y.text.includes(r.a)))) {
      const other = y.rx_no ? `${y.name} (وصفة فعّالة ${y.rx_no})` : y.name
      alerts.push({ kind: "interaction", severity: rule.severity, blocking: rule.severity === "major" || rule.severity === "contraindicated",
        message: `تداخل ${SEVERITY_NAME[rule.severity] || rule.severity}: ${x.name} + ${other} — ${rule.effect}${rule.advice ? `. ${rule.advice}` : ""}` })
    }

  // 3) التكرار العلاجي: نفس الصنف أو نفس المادة الفعّالة
  for (const d of fresh) {
    const dup = active.find((a) => (d.product_id && a.product_id === d.product_id) || (d.generic && a.generic === d.generic) || (!d.product_id && a.name.toLowerCase() === d.name.toLowerCase()))
    if (dup) alerts.push({ kind: "duplicate", severity: "moderate", blocking: false, message: `تكرار علاجي: ${d.name} مع ${dup.name} في الوصفة الفعّالة ${dup.rx_no}` })
  }
  const byGeneric = new Map<string, string[]>()
  for (const d of fresh) if (d.generic) byGeneric.set(d.generic, [...(byGeneric.get(d.generic) || []), d.name])
  for (const names of byGeneric.values()) if (names.length > 1) alerts.push({ kind: "duplicate", severity: "moderate", blocking: false, message: `تكرار علاجي في الوصفة نفسها: ${names.join(" و ")}` })

  const seen = new Set<string>()
  return alerts.filter((a) => (seen.has(a.message) ? false : (seen.add(a.message), true)))
    .sort((a, b) => Number(b.blocking) - Number(a.blocking) || ["allergy", "interaction", "duplicate"].indexOf(a.kind) - ["allergy", "interaction", "duplicate"].indexOf(b.kind))
}

export async function prescriptionAlerts(prescriptionId: number) {
  await ensureHospitalTables()
  return sql`SELECT a.*, u.full_name AS user_name FROM hos_prescription_alerts a LEFT JOIN user_settings u ON u.user_id::text = a.created_by WHERE a.prescription_id = ${prescriptionId} ORDER BY a.id`
}

// ------------------------------------------------------------------ الحساسية المنظَّمة
export async function patientAllergies(patientId: number) {
  await ensureHospitalTables()
  return sql`SELECT a.*, u.full_name AS recorded_by_name FROM hos_patient_allergies a LEFT JOIN user_settings u ON u.user_id::text = a.recorded_by
    WHERE a.patient_id = ${patientId} ORDER BY CASE a.severity WHEN 'severe' THEN 0 WHEN 'moderate' THEN 1 ELSE 2 END, a.allergen`
}

export async function saveAllergy(input: any, userId: string) {
  await ensureHospitalTables()
  const patientId = idOrNull(input.patient_id)
  const allergen = text(input.allergen, 80)
  if (!patientId) throw new HospitalError("اختر المريض")
  if (!allergen) throw new HospitalError("أدخل مادة الحساسية")
  const kind = ALLERGY_KINDS.includes(input.kind) ? input.kind : "drug"
  const severity = ALLERGY_SEVERITIES.includes(input.severity) ? input.severity : "moderate"
  const [patient] = (await sql`SELECT 1 FROM hos_patients WHERE id = ${patientId}`) as any[]
  if (!patient) throw new HospitalError("المريض غير موجود")
  const [row] = (await sql`
    INSERT INTO hos_patient_allergies (patient_id, allergen, kind, reaction, severity, recorded_by) VALUES (${patientId}, ${allergen}, ${kind}, ${text(input.reaction, 200) || null}, ${severity}, ${userId})
    ON CONFLICT (patient_id, lower(allergen)) DO UPDATE SET kind = EXCLUDED.kind, reaction = EXCLUDED.reaction, severity = EXCLUDED.severity RETURNING id`) as any[]
  return { id: Number(row.id) }
}

export async function deleteAllergy(id: number) {
  await ensureHospitalTables()
  await sql`DELETE FROM hos_patient_allergies WHERE id = ${id}`
}

export async function allergenSuggestions() {
  await ensureHospitalTables()
  return ((await sql`SELECT DISTINCT lower(allergen) AS a FROM hos_allergy_classes ORDER BY 1`) as any[]).map((r) => r.a as string)
}

// ------------------------------------------------------------------ قاعدة المعرفة (الإعدادات)
export async function drugSafetyData(search: string | null) {
  await ensureHospitalTables()
  const q = text(search, 80)
  const [classes, interactions, drugs] = await Promise.all([
    sql`SELECT id, allergen, ingredient FROM hos_allergy_classes ORDER BY lower(allergen), lower(ingredient)`,
    sql`SELECT * FROM hos_drug_interactions ORDER BY lower(ingredient_a), lower(ingredient_b)`,
    // الأدوية: الأصناف المستخدمة في الوصفات/الصيدلية أو التي لها اسم علمي، أو نتيجة البحث
    sql`SELECT p.id, p.product_code, p.product_name, p.product_name_en, g.generic_name FROM products p LEFT JOIN hos_drug_generics g ON g.product_id = p.id
        WHERE COALESCE(p.deleted, false) = false AND (
          (${q || null}::text IS NULL AND (g.product_id IS NOT NULL OR p.id IN (SELECT product_id FROM hos_prescription_items WHERE product_id IS NOT NULL)))
          OR (${q || null}::text IS NOT NULL AND (p.product_name ILIKE ${`%${q}%`} OR p.product_name_en ILIKE ${`%${q}%`} OR p.product_code ILIKE ${`%${q}%`} OR g.generic_name ILIKE ${`%${q}%`})))
        ORDER BY p.product_name LIMIT 300`,
  ])
  return { classes, interactions, drugs }
}

export async function saveDrugGeneric(productId: number, generic: unknown) {
  await ensureHospitalTables()
  const name = text(generic, 120).toLowerCase()
  if (!productId) throw new HospitalError("اختر الصنف")
  if (!name) { await sql`DELETE FROM hos_drug_generics WHERE product_id = ${productId}`; return { ok: true } }
  const [product] = (await sql`SELECT 1 FROM products WHERE id = ${productId}`) as any[]
  if (!product) throw new HospitalError("الصنف غير موجود")
  await sql`INSERT INTO hos_drug_generics (product_id, generic_name) VALUES (${productId}, ${name}) ON CONFLICT (product_id) DO UPDATE SET generic_name = EXCLUDED.generic_name, updated_at = now()`
  return { ok: true }
}

export async function saveAllergyClass(input: any) {
  await ensureHospitalTables()
  const allergen = text(input.allergen, 80).toLowerCase(), ingredient = text(input.ingredient, 80).toLowerCase()
  if (!allergen || !ingredient) throw new HospitalError("أدخل الفئة والمادة")
  if (ingredient.length < 3) throw new HospitalError("المادة 3 أحرف على الأقل (المطابقة جزئية)")
  await sql`INSERT INTO hos_allergy_classes (allergen, ingredient) VALUES (${allergen}, ${ingredient}) ON CONFLICT DO NOTHING`
  return { ok: true }
}

export async function deleteAllergyClass(id: number) {
  await ensureHospitalTables()
  await sql`DELETE FROM hos_allergy_classes WHERE id = ${id}`
}

export async function saveInteraction(input: any) {
  await ensureHospitalTables()
  const id = idOrNull(input.id)
  const a = text(input.ingredient_a, 80).toLowerCase(), b = text(input.ingredient_b, 80).toLowerCase()
  const effect = text(input.effect, 300), advice = text(input.advice, 300) || null
  const severity = SEVERITIES.includes(input.severity) ? input.severity : null
  if (!a || !b) throw new HospitalError("أدخل المادتين")
  if (a.length < 3 || b.length < 3) throw new HospitalError("المادة 3 أحرف على الأقل (المطابقة جزئية)")
  if (a === b) throw new HospitalError("المادتان متطابقتان")
  if (!severity) throw new HospitalError("اختر الخطورة")
  if (!effect) throw new HospitalError("اكتب الأثر")
  const [dup] = (await sql`SELECT id FROM hos_drug_interactions WHERE ((lower(ingredient_a) = ${a} AND lower(ingredient_b) = ${b}) OR (lower(ingredient_a) = ${b} AND lower(ingredient_b) = ${a})) AND id <> ${id || 0}`) as any[]
  if (dup) throw new HospitalError("هذا التداخل مسجل مسبقاً")
  const active = input.is_active !== false
  if (id) await sql`UPDATE hos_drug_interactions SET ingredient_a = ${a}, ingredient_b = ${b}, severity = ${severity}, effect = ${effect}, advice = ${advice}, is_active = ${active} WHERE id = ${id}`
  else await sql`INSERT INTO hos_drug_interactions (ingredient_a, ingredient_b, severity, effect, advice, is_active) VALUES (${a}, ${b}, ${severity}, ${effect}, ${advice}, ${active})`
  return { ok: true }
}

export async function deleteInteraction(id: number) {
  await ensureHospitalTables()
  await sql`DELETE FROM hos_drug_interactions WHERE id = ${id}`
}

// ------------------------------------------------------------------ الإنذار المبكر NEWS2
/** آخر قراءة لكل زيارة مفتوحة خلال 24 ساعة بخطر ≠ منخفض؛ غير المستلَمة أولاً */
export async function earlyWarningBoard(includeAcked: boolean) {
  await ensureHospitalTables()
  return sql`
    SELECT x.*, k.action AS ack_action, k.acked_at, ku.full_name AS acked_by_name FROM (
      SELECT DISTINCT ON (vt.visit_id) vt.id, vt.visit_id, vt.taken_at, vt.news2, vt.news2_risk, vt.temperature, vt.pulse, vt.bp_systolic, vt.bp_diastolic, vt.resp_rate, vt.spo2,
        vt.avpu, vt.on_oxygen, v.visit_no, v.kind, p.id AS patient_id, p.full_name, p.mrn, d.name AS doctor_name, w.name AS ward_name, b.code AS bed_code
      FROM hos_vitals vt JOIN hos_visits v ON v.id = vt.visit_id JOIN hos_patients p ON p.id = v.patient_id LEFT JOIN hos_doctors d ON d.id = v.doctor_id
      LEFT JOIN hos_admissions a ON a.visit_id = v.id AND a.status = 'admitted' LEFT JOIN hos_wards w ON w.id = a.ward_id LEFT JOIN hos_beds b ON b.id = a.bed_id
      WHERE vt.taken_at > now() - interval '24 hours' AND v.status NOT IN ('cancelled', 'done') AND vt.news2 IS NOT NULL
      ORDER BY vt.visit_id, vt.taken_at DESC, vt.id DESC
    ) x LEFT JOIN hos_ews_acks k ON k.vitals_id = x.id LEFT JOIN user_settings ku ON ku.user_id::text = k.acked_by
    WHERE x.news2_risk <> 'low' AND (${includeAcked} OR k.id IS NULL)
    ORDER BY (k.id IS NULL) DESC, x.news2 DESC, x.taken_at DESC`
}

export async function ackEarlyWarning(vitalsId: number, action: unknown, userId: string) {
  await ensureHospitalTables()
  const note = text(action, 500)
  if (note.length < 3) throw new HospitalError("اكتب الإجراء المتخذ (إبلاغ الطبيب، تكرار القراءة...)")
  const [row] = (await sql`SELECT news2_risk FROM hos_vitals WHERE id = ${vitalsId}`) as any[]
  if (!row) throw new HospitalError("القراءة غير موجودة")
  if (!row.news2_risk || row.news2_risk === "low") throw new HospitalError("هذه القراءة لا تحتاج استلام إنذار")
  const done = (await sql`INSERT INTO hos_ews_acks (vitals_id, action, acked_by) VALUES (${vitalsId}, ${note}, ${userId}) ON CONFLICT (vitals_id) DO NOTHING RETURNING id`) as any[]
  if (!done.length) throw new HospitalError("استُلم الإنذار مسبقاً")
  return { ok: true }
}
