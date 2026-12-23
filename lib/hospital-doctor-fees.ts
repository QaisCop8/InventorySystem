import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { AutoJournalError, createAutoJournal, getBaseCurrencyId, INTERNAL_VOUCHER, resolveJournalContext } from "@/lib/auto-journals"
import { ensureHospitalTables, HospitalError, idOrNull, num, today } from "@/lib/hospitals"

// أجور الأطباء (2026-12-23): لكل طبيب حسابه ونصيبه من الكشفية (نسبة و/أو مبلغ ثابت لكل كشفية جديدة) ونسبة افتراضية من الخدمات
// مع نسبة/مبلغ خاص لخدمة معيّنة. عند فوترة التسجيل (checkout) يُرحَّل قيد آلي واحد للفاتورة:
//   مدين «حساب مصروف أجور الأطباء» (إعداد doctor_fees في hos_settings) / دائن حساب كل طبيب بنصيبه.
// أساس النسبة = قيمة البند قبل خصم الفاتورة. إلغاء الفاتورة يلغي القيد، وإلغاء القيد من شاشة سند القيد يلغي الأجور (releaseAutoJournal).

const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000

export function ensureDoctorFeeTables() {
  return runSchemaOnce("lib/hospital-doctor-fees.ts#ensureDoctorFeeTables", async () => {
    await ensureHospitalTables()
    await sql`CREATE TABLE IF NOT EXISTS hos_doctor_fee_setup (
      doctor_id INTEGER PRIMARY KEY REFERENCES hos_doctors(id) ON DELETE CASCADE, account_id INTEGER,
      consult_percent NUMERIC(7,3) NOT NULL DEFAULT 0, consult_amount NUMERIC(14,3) NOT NULL DEFAULT 0, service_percent NUMERIC(7,3) NOT NULL DEFAULT 0,
      updated_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`
    await sql`CREATE TABLE IF NOT EXISTS hos_doctor_fee_rules (
      doctor_id INTEGER NOT NULL REFERENCES hos_doctors(id) ON DELETE CASCADE, service_id INTEGER NOT NULL REFERENCES hos_services(id) ON DELETE CASCADE,
      percent NUMERIC(7,3), amount NUMERIC(14,3), PRIMARY KEY (doctor_id, service_id))`
    await sql`CREATE TABLE IF NOT EXISTS hos_doctor_fees (
      id SERIAL PRIMARY KEY, invoice_id INTEGER NOT NULL, visit_id INTEGER NOT NULL, patient_id INTEGER, doctor_id INTEGER NOT NULL,
      source_type VARCHAR(15) NOT NULL, source_id INTEGER NOT NULL, description VARCHAR(250), base NUMERIC(14,3) NOT NULL DEFAULT 0,
      percent NUMERIC(7,3) NOT NULL DEFAULT 0, fixed_amount NUMERIC(14,3) NOT NULL DEFAULT 0, fee NUMERIC(14,3) NOT NULL DEFAULT 0,
      account_id INTEGER, journal_id INTEGER, journal_code VARCHAR(40), status VARCHAR(10) NOT NULL DEFAULT 'posted',
      insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`
    await sql`CREATE INDEX IF NOT EXISTS hos_doctor_fees_invoice_idx ON hos_doctor_fees (invoice_id)`
    await sql`CREATE INDEX IF NOT EXISTS hos_doctor_fees_journal_idx ON hos_doctor_fees (journal_id)`
    await sql`CREATE INDEX IF NOT EXISTS hos_doctor_fees_doctor_idx ON hos_doctor_fees (doctor_id, created_at)`
  })
}

export async function getDoctorFeeSettings(): Promise<{ expense_account_id: number | null }> {
  await ensureDoctorFeeTables()
  const [row] = (await sql`SELECT value FROM hos_settings WHERE key = 'doctor_fees'`) as any[]
  return { expense_account_id: idOrNull(row?.value?.expense_account_id) }
}

async function assertLeafAccount(accountId: number, label: string) {
  const [row] = (await sql`SELECT a.id, a.name, EXISTS (SELECT 1 FROM account_tbl c WHERE c.father_id = a.id) AS has_children
    FROM account_tbl a WHERE a.id = ${accountId} AND COALESCE(a.status, 1) <> 3`) as any[]
  if (!row) throw new HospitalError(`${label} غير موجود`)
  if (row.has_children) throw new HospitalError(`${label} «${row.name}» حساب أب — اختر حساباً فرعياً`)
}

/** شاشة أجور الأطباء: الإعداد العام + إعداد كل الأطباء */
export async function doctorFeesOverview() {
  await ensureDoctorFeeTables()
  const settings = await getDoctorFeeSettings()
  const [account] = settings.expense_account_id ? (await sql`SELECT id, code, name FROM account_tbl WHERE id = ${settings.expense_account_id}`) as any[] : []
  const doctors = await sql`
    SELECT d.id, d.code, d.name, d.is_active, d.consultation_fee, sp.name AS specialty_name, f.account_id, a.code AS account_code, a.name AS account_name,
      COALESCE(f.consult_percent, 0) AS consult_percent, COALESCE(f.consult_amount, 0) AS consult_amount, COALESCE(f.service_percent, 0) AS service_percent,
      (SELECT COUNT(*)::int FROM hos_doctor_fee_rules r WHERE r.doctor_id = d.id) AS rules
    FROM hos_doctors d LEFT JOIN hos_specialties sp ON sp.id = d.specialty_id LEFT JOIN hos_doctor_fee_setup f ON f.doctor_id = d.id
    LEFT JOIN account_tbl a ON a.id = f.account_id
    ORDER BY d.is_active DESC, d.name`
  return { settings: { ...settings, expense_account_code: account?.code || null, expense_account_name: account?.name || null }, doctors }
}

export async function saveDoctorFeeSettings(input: any) {
  await ensureDoctorFeeTables()
  const expense = idOrNull(input.expense_account_id)
  if (expense) await assertLeafAccount(expense, "حساب مصروف أجور الأطباء")
  await sql`INSERT INTO hos_settings (key, value) VALUES ('doctor_fees', ${JSON.stringify({ expense_account_id: expense })}::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
  return { expense_account_id: expense }
}

/** خدمات الطبيب: كل الخدمات الفعّالة مع النسبة/المبلغ الخاص (فارغ = النسبة الافتراضية للطبيب) */
export async function doctorFeeRules(doctorId: number) {
  await ensureDoctorFeeTables()
  return sql`
    SELECT s.id AS service_id, s.code, s.name, c.name AS group_name, s.price, r.percent, r.amount
    FROM hos_services s LEFT JOIN hos_service_categories c ON c.id = s.category_id
    LEFT JOIN hos_doctor_fee_rules r ON r.doctor_id = ${doctorId} AND r.service_id = s.id
    WHERE s.is_active OR r.service_id IS NOT NULL ORDER BY s.name`
}

const pct = (value: unknown, label: string) => {
  const n = num(value)
  if (n < 0 || n > 100) throw new HospitalError(`${label}: النسبة بين 0 و 100`)
  return round3(n)
}
const amountOf = (value: unknown, label: string) => {
  const n = num(value)
  if (n < 0) throw new HospitalError(`${label}: المبلغ يجب ألا يكون سالباً`)
  return round3(n)
}

export async function saveDoctorFeeSetup(input: any, userId: string) {
  await ensureDoctorFeeTables()
  const doctorId = idOrNull(input.doctor_id)
  if (!doctorId) throw new HospitalError("اختر الطبيب")
  const [doctor] = (await sql`SELECT id, name FROM hos_doctors WHERE id = ${doctorId}`) as any[]
  if (!doctor) throw new HospitalError("الطبيب غير موجود")
  const accountId = idOrNull(input.account_id)
  const values = {
    consult_percent: pct(input.consult_percent, "نسبة الكشفية"), consult_amount: amountOf(input.consult_amount, "مبلغ الكشفية"),
    service_percent: pct(input.service_percent, "نسبة الخدمات"),
  }
  const rules = (Array.isArray(input.rules) ? input.rules : []).map((r: any) => {
    const serviceId = idOrNull(r.service_id)
    const percent = r.percent === "" || r.percent == null ? null : pct(r.percent, String(r.name || "الخدمة"))
    const amount = r.amount === "" || r.amount == null ? null : amountOf(r.amount, String(r.name || "الخدمة"))
    return { serviceId, percent, amount }
  }).filter((r: any) => r.serviceId)
  const hasFee = values.consult_percent > 0 || values.consult_amount > 0 || values.service_percent > 0 || rules.some((r: any) => (r.percent ?? 0) > 0 || (r.amount ?? 0) > 0)
  if (hasFee && !accountId) throw new HospitalError(`حدد حساب الطبيب «${doctor.name}» الذي تُقيَّد له الأجور`)
  if (accountId) await assertLeafAccount(accountId, "حساب الطبيب")
  await sql`INSERT INTO hos_doctor_fee_setup (doctor_id, account_id, consult_percent, consult_amount, service_percent, updated_by, updated_at)
    VALUES (${doctorId}, ${accountId}, ${values.consult_percent}, ${values.consult_amount}, ${values.service_percent}, ${userId}, now())
    ON CONFLICT (doctor_id) DO UPDATE SET account_id = EXCLUDED.account_id, consult_percent = EXCLUDED.consult_percent, consult_amount = EXCLUDED.consult_amount,
      service_percent = EXCLUDED.service_percent, updated_by = EXCLUDED.updated_by, updated_at = now()`
  if (Array.isArray(input.rules)) {
    for (const r of rules) {
      if (r.percent == null && r.amount == null) { await sql`DELETE FROM hos_doctor_fee_rules WHERE doctor_id = ${doctorId} AND service_id = ${r.serviceId}`; continue }
      await sql`INSERT INTO hos_doctor_fee_rules (doctor_id, service_id, percent, amount) VALUES (${doctorId}, ${r.serviceId}, ${r.percent}, ${r.amount})
        ON CONFLICT (doctor_id, service_id) DO UPDATE SET percent = EXCLUDED.percent, amount = EXCLUDED.amount`
    }
  }
  return { ok: true }
}

export type FeeLine = { doctor_id: number; doctor_name: string; account_id: number | null; source_type: string; source_id: number; description: string; base: number; percent: number; fixed_amount: number; fee: number }

/** أجور الأطباء لبنود الفاتورة (كشفية + خدمات) — قبل إنشاء أي مستند، حتى يظهر نقص الحسابات كخطأ واضح */
export async function computeDoctorFees(lines: any[]): Promise<FeeLine[]> {
  await ensureDoctorFeeTables()
  const consultIds = lines.filter((l) => l.kind === "consultation").map((l) => Number(l.line_id))
  const serviceIds = lines.filter((l) => l.kind === "service").map((l) => Number(l.line_id))
  if (!consultIds.length && !serviceIds.length) return []
  const byKey = new Map(lines.map((l) => [`${l.kind}:${l.line_id}`, l]))
  const rows = (await sql`
    SELECT 'consultation' AS kind, v.id AS line_id, v.doctor_id, NOT v.is_followup AS is_new, NULL::int AS service_id
    FROM hos_visits v WHERE v.id = ANY(${consultIds}::int[]) AND v.doctor_id IS NOT NULL
    UNION ALL
    SELECT 'service', vs.id, v.doctor_id, false, vs.service_id
    FROM hos_visit_services vs JOIN hos_visits v ON v.id = vs.visit_id WHERE vs.id = ANY(${serviceIds}::int[]) AND v.doctor_id IS NOT NULL`) as any[]
  if (!rows.length) return []
  const doctorIds = [...new Set(rows.map((r) => Number(r.doctor_id)))]
  const setups = new Map(((await sql`SELECT * FROM hos_doctor_fee_setup WHERE doctor_id = ANY(${doctorIds}::int[])`) as any[]).map((r) => [Number(r.doctor_id), r]))
  const doctorNames = new Map(((await sql`SELECT id, name FROM hos_doctors WHERE id = ANY(${doctorIds}::int[])`) as any[]).map((r) => [Number(r.id), String(r.name)]))
  const rules = new Map(((await sql`SELECT * FROM hos_doctor_fee_rules WHERE doctor_id = ANY(${doctorIds}::int[])`) as any[]).map((r) => [`${r.doctor_id}:${r.service_id}`, r]))
  const result: FeeLine[] = []
  for (const row of rows) {
    const doctorId = Number(row.doctor_id)
    const setup = setups.get(doctorId)
    const line = byKey.get(`${row.kind}:${row.line_id}`)
    if (!line) continue
    const qty = num(line.quantity) || 1
    const base = round3(qty * num(line.price))
    let percent = 0, fixed = 0
    if (row.kind === "consultation") {
      percent = num(setup?.consult_percent)
      fixed = row.is_new ? num(setup?.consult_amount) : 0
    } else {
      const rule = rules.get(`${doctorId}:${row.service_id}`)
      if (rule && (rule.percent != null || rule.amount != null)) { percent = num(rule.percent); fixed = round3(num(rule.amount) * qty) }
      else percent = num(setup?.service_percent)
    }
    const fee = round3((base * percent) / 100 + fixed)
    if (fee <= 0) continue
    result.push({
      doctor_id: doctorId, doctor_name: doctorNames.get(doctorId) || "", account_id: setup?.account_id ? Number(setup.account_id) : null,
      source_type: row.kind, source_id: Number(row.line_id), description: String(line.service || "").slice(0, 250), base, percent, fixed_amount: fixed, fee,
    })
  }
  return result
}

/** تحقق قبل الفوترة: حساب المصروف وحسابات الأطباء ودفتر القيود للمستخدم */
export async function assertDoctorFeesReady(fees: FeeLine[], userId: string) {
  if (!fees.length) return
  const settings = await getDoctorFeeSettings()
  if (!settings.expense_account_id) throw new HospitalError("حدد حساب مصروف أجور الأطباء في شاشة «أجور الأطباء»")
  const missing = fees.find((f) => !f.account_id)
  if (missing) throw new HospitalError(`حدد حساب الطبيب «${missing.doctor_name}» في شاشة «أجور الأطباء»`)
  try { await resolveJournalContext(userId) } catch (error) {
    if (error instanceof AutoJournalError) throw new HospitalError(`أجور الأطباء: ${error.message}`)
    throw error
  }
}

/** داخل معاملة الفوترة: قيد واحد للفاتورة + أسطر الأجور */
export async function postDoctorFees(args: { fees: FeeLine[]; invoiceId: number; visitId: number; patientId: number; branchId: number; userId: string; note: string }) {
  const { fees } = args
  if (!fees.length) return null
  const settings = await getDoctorFeeSettings()
  const currencyId = Number(await getBaseCurrencyId()) || 1
  const total = round3(fees.reduce((sum, f) => sum + f.fee, 0))
  const perDoctor = new Map<number, { amount: number; name: string }>()
  for (const f of fees) {
    const current = perDoctor.get(f.account_id!) || { amount: 0, name: f.doctor_name }
    current.amount = round3(current.amount + f.fee)
    perDoctor.set(f.account_id!, current)
  }
  const note = `أجور أطباء — ${args.note}`.slice(0, 480)
  let journal
  try {
    const context = await resolveJournalContext(args.userId)
    journal = await createAutoJournal({
      userId: args.userId, branchId: args.branchId, date: today(), currencyId, rate: 1, note, internalVoucherId: INTERNAL_VOUCHER.HOSPITAL_DOCTOR_FEES,
      manualVoucher: `DF-${args.invoiceId}`,
      lines: [
        { accountId: settings.expense_account_id!, creditDebit: 1, amount: total, currencyId, rate: 1, note },
        ...[...perDoctor.entries()].map(([accountId, v]) => ({ accountId, creditDebit: 2 as const, amount: v.amount, currencyId, rate: 1, note: `أجر د. ${v.name} — ${args.note}`.slice(0, 480) })),
      ],
    }, context)
  } catch (error) {
    if (error instanceof AutoJournalError) throw new HospitalError(`أجور الأطباء: ${error.message}`)
    throw error
  }
  for (const f of fees) {
    await sql`INSERT INTO hos_doctor_fees (invoice_id, visit_id, patient_id, doctor_id, source_type, source_id, description, base, percent, fixed_amount, fee, account_id, journal_id, journal_code, insert_user)
      VALUES (${args.invoiceId}, ${args.visitId}, ${args.patientId}, ${f.doctor_id}, ${f.source_type}, ${f.source_id}, ${f.description}, ${f.base}, ${f.percent}, ${f.fixed_amount},
        ${f.fee}, ${f.account_id}, ${journal.id}, ${journal.code}, ${args.userId})`
  }
  return { journal_id: journal.id, journal_code: journal.code, total }
}

/** إلغاء فاتورة المستشفى: يُلغى قيد الأجور وأسطرها */
export async function cancelDoctorFees(invoiceId: number) {
  await ensureDoctorFeeTables()
  const rows = (await sql`UPDATE hos_doctor_fees SET status = 'cancelled' WHERE invoice_id = ${invoiceId} AND status = 'posted' RETURNING journal_id`) as any[]
  for (const journalId of [...new Set(rows.map((r) => Number(r.journal_id)).filter(Boolean))]) {
    await sql`UPDATE voucher_header_tbl SET status = 3, vch_status = 1, last_update_date = CURRENT_TIMESTAMP WHERE id = ${journalId} AND status <> 3`
  }
}

/** إلغاء قيد الأجور من شاشة سند القيد ⇐ تُلغى أسطر الأجور المرتبطة */
export async function releaseDoctorFeeJournal(voucherId: number) {
  await ensureDoctorFeeTables()
  await sql`UPDATE hos_doctor_fees SET status = 'cancelled' WHERE journal_id = ${voucherId} AND status = 'posted'`
}

/** التقارير: تفصيلي (كل بند) أو إجمالي لكل طبيب — القيود الملغاة لا تظهر */
export async function doctorFeesReport(mode: "detail" | "total", from: string, to: string, doctorId: number | null) {
  await ensureDoctorFeeTables()
  const where = `f.status = 'posted' AND COALESCE(h.status, 2) <> 3 AND f.created_at::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR f.doctor_id = $3)`
  if (mode === "total") {
    return sql.unsafe(`
      SELECT d.name AS doctor_name, a.code AS account_code, a.name AS account_name, COUNT(*)::int AS lines,
        COUNT(*) FILTER (WHERE f.source_type = 'consultation')::int AS consultations, COUNT(DISTINCT f.visit_id)::int AS visits,
        SUM(f.base)::float AS base, SUM(f.fee) FILTER (WHERE f.source_type = 'consultation')::float AS consultation_fees,
        SUM(f.fee) FILTER (WHERE f.source_type = 'service')::float AS service_fees, SUM(f.fee)::float AS fee
      FROM hos_doctor_fees f JOIN hos_doctors d ON d.id = f.doctor_id LEFT JOIN account_tbl a ON a.id = f.account_id
      LEFT JOIN voucher_header_tbl h ON h.id = f.journal_id
      WHERE ${where} GROUP BY d.name, a.code, a.name ORDER BY fee DESC`, [from, to, doctorId])
  }
  return sql.unsafe(`
    SELECT f.created_at::date::text AS day, d.name AS doctor_name, f.journal_code, f.journal_id, p.full_name AS patient_name, p.mrn, v.visit_no,
      CASE f.source_type WHEN 'consultation' THEN 'كشفية' ELSE 'خدمة' END AS source, f.description, f.base::float AS base, f.percent::float AS percent,
      f.fixed_amount::float AS fixed_amount, f.fee::float AS fee
    FROM hos_doctor_fees f JOIN hos_doctors d ON d.id = f.doctor_id LEFT JOIN hos_patients p ON p.id = f.patient_id LEFT JOIN hos_visits v ON v.id = f.visit_id
    LEFT JOIN voucher_header_tbl h ON h.id = f.journal_id
    WHERE ${where} ORDER BY f.created_at, f.id`, [from, to, doctorId])
}

