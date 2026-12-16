import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { MunicipalityError } from "@/lib/municipalities"
import { ensureBillingTables } from "@/lib/municipality-billing"
import { num, round3 } from "@/lib/municipality-calc"
import { loadStoredSettings } from "@/app/api/settings/system/route"
import { AutoJournalError, createAutoJournal, getBaseCurrencyId, INTERNAL_VOUCHER, resolveJournalContext } from "@/lib/auto-journals"

// الدفع المسبق (المرحلة F): مبيعات شحن العدادات مسبقة الدفع تأتي من نظام البيع (الوكيل/البنك) كملف Excel.
// كل ملف = دفعة: أسطر لكل عداد/اشتراك (تاريخ، مبلغ، وحدات، رقم الرمز/الإيصال للتكرار)، ثم ترحيل الدفعة بقيد واحد:
// مدين حساب الوكيل/الصندوق، دائن حساب إيراد الخدمة. حساب الاشتراك لا يتأثر (المبلغ مدفوع مقدماً).
// إلغاء القيد من شاشة سند القيد يعيد الدفعة مسودة (releaseAutoJournal).

export async function ensurePrepaidTables() {
  await ensureBillingTables()
  return runSchemaOnce("lib/municipality-prepaid.ts#ensurePrepaidTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS mun_prepaid_batches (
        id SERIAL PRIMARY KEY,
        service_id INTEGER NOT NULL REFERENCES mun_services(id),
        vendor_name VARCHAR(120),
        file_name VARCHAR(200),
        status VARCHAR(10) NOT NULL DEFAULT 'draft',
        total NUMERIC(14,3) NOT NULL DEFAULT 0,
        units NUMERIC(16,3) NOT NULL DEFAULT 0,
        lines INTEGER NOT NULL DEFAULT 0,
        journal_id INTEGER,
        journal_code VARCHAR(40),
        notes VARCHAR(250),
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        posted_at TIMESTAMP
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_prepaid_sales (
        id SERIAL PRIMARY KEY,
        batch_id INTEGER NOT NULL REFERENCES mun_prepaid_batches(id) ON DELETE CASCADE,
        subscription_id INTEGER NOT NULL REFERENCES mun_subscriptions(id),
        meter_serial VARCHAR(50),
        sale_date DATE NOT NULL,
        amount NUMERIC(14,3) NOT NULL,
        units NUMERIC(16,3) NOT NULL DEFAULT 0,
        token_no VARCHAR(60),
        vendor_ref VARCHAR(60)
      )
    `
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS mun_prepaid_sales_token_uq ON mun_prepaid_sales (token_no) WHERE token_no IS NOT NULL`
    await sql`CREATE INDEX IF NOT EXISTS mun_prepaid_sales_sub_idx ON mun_prepaid_sales (subscription_id, sale_date)`
  })
}

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max)
/** تاريخ من Excel (Date أو رقم تسلسلي أو نص yyyy-mm-dd أو dd/mm/yyyy). */
function excelDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
  if (typeof value === "number" && value > 20000 && value < 80000) return new Date(Date.UTC(1899, 11, 30) + value * 86_400_000).toISOString().slice(0, 10)
  const raw = String(value ?? "").trim()
  let m = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`
  m = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/)
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`
  return null
}

/**
 * استيراد دفعة: الأسطر { key (رقم العداد أو الاشتراك), date, amount, units, token, ref }.
 * الأسطر المكررة (رقم رمز موجود سابقاً) تُتخطّى، والأسطر غير الصالحة تُعاد بأسبابها؛ تُنشأ الدفعة إن صح سطر واحد على الأقل.
 */
export async function importPrepaidBatch(input: any, userId: string) {
  await ensurePrepaidTables()
  const serviceId = Number(input.service_id) || 0
  const [service] = (await sql`SELECT id, name FROM mun_services WHERE id = ${serviceId}`) as any[]
  if (!service) throw new MunicipalityError("اختر الخدمة")
  const lines: any[] = Array.isArray(input.lines) ? input.lines : []
  if (!lines.length) throw new MunicipalityError("لا أسطر في الملف")
  if (lines.length > 20000) throw new MunicipalityError("الملف أكبر من 20000 سطر — قسّمه")
  const keys = [...new Set(lines.map((line) => text(line.key, 50)).filter(Boolean))]
  // العداد المركّب حالياً على اشتراك بهذه الخدمة، أو رقم الاشتراك/المرجع القديم مباشرة
  const subs = (await sql`
    SELECT s.id, s.code, s.legacy_ref, s.status, m.serial_no
    FROM mun_subscriptions s
    LEFT JOIN mun_meter_installs mi ON mi.subscription_id = s.id AND mi.removed_at IS NULL
    LEFT JOIN mun_meters m ON m.id = mi.meter_id
    WHERE s.service_id = ${serviceId} AND (m.serial_no = ANY(${keys}::text[]) OR s.code = ANY(${keys}::text[]) OR s.legacy_ref = ANY(${keys}::text[]))
  `) as any[]
  const byKey = new Map<string, any>()
  for (const sub of subs) for (const key of [sub.serial_no, sub.code, sub.legacy_ref]) if (key && !byKey.has(String(key))) byKey.set(String(key), sub)
  const tokens = [...new Set(lines.map((line) => text(line.token, 60)).filter(Boolean))]
  const existing = new Set(((await sql`SELECT token_no FROM mun_prepaid_sales WHERE token_no = ANY(${tokens}::text[])`) as any[]).map((row) => String(row.token_no)))
  const seen = new Set<string>()
  const results: { line: number; ok: boolean; message: string }[] = []
  const valid: any[] = []
  lines.forEach((line, index) => {
    const no = Number(line.line) || index + 2
    const key = text(line.key, 50)
    const sub = byKey.get(key)
    const date = excelDate(line.date)
    const amount = round3(num(line.amount))
    const units = round3(num(line.units))
    const token = text(line.token, 60) || null
    if (!key) return results.push({ line: no, ok: false, message: "رقم العداد أو الاشتراك فارغ" })
    if (!sub) return results.push({ line: no, ok: false, message: `لا اشتراك ${service.name} بالعداد أو الرقم ${key}` })
    if (!date) return results.push({ line: no, ok: false, message: "تاريخ غير صالح" })
    if (!(amount > 0)) return results.push({ line: no, ok: false, message: "المبلغ يجب أن يكون أكبر من صفر" })
    if (units < 0) return results.push({ line: no, ok: false, message: "الوحدات لا تكون سالبة" })
    if (token && (existing.has(token) || seen.has(token))) return results.push({ line: no, ok: false, message: `الرمز ${token} مستورد سابقاً` })
    if (token) seen.add(token)
    valid.push({ subscription_id: Number(sub.id), meter_serial: sub.serial_no || null, sale_date: date, amount, units, token_no: token, vendor_ref: text(line.ref, 60) || null })
    results.push({ line: no, ok: true, message: sub.status === "prepaid" ? "" : `الاشتراك ${sub.code} ليس بحالة «دفع مسبق»` })
  })
  if (!valid.length) return { batch_id: null, saved: 0, failed: results.filter((row) => !row.ok).length, results }
  return withTenantTransaction(async () => {
    const total = round3(valid.reduce((sum, row) => sum + row.amount, 0))
    const units = round3(valid.reduce((sum, row) => sum + row.units, 0))
    const [batch] = (await sql`
      INSERT INTO mun_prepaid_batches (service_id, vendor_name, file_name, total, units, lines, notes, insert_user)
      VALUES (${serviceId}, ${text(input.vendor_name, 120) || null}, ${text(input.file_name, 200) || null}, ${total}, ${units}, ${valid.length}, ${text(input.notes, 250) || null}, ${userId})
      RETURNING id
    `) as any[]
    for (const row of valid) {
      await sql`INSERT INTO mun_prepaid_sales (batch_id, subscription_id, meter_serial, sale_date, amount, units, token_no, vendor_ref)
        VALUES (${batch.id}, ${row.subscription_id}, ${row.meter_serial}, ${row.sale_date}, ${row.amount}, ${row.units}, ${row.token_no}, ${row.vendor_ref})`
    }
    return { batch_id: Number(batch.id), saved: valid.length, failed: results.filter((row) => !row.ok).length, results }
  })
}

export async function listPrepaidBatches() {
  await ensurePrepaidTables()
  return sql`
    SELECT b.*, sv.name AS service_name, (SELECT MIN(sale_date) FROM mun_prepaid_sales x WHERE x.batch_id = b.id) AS from_date,
      (SELECT MAX(sale_date) FROM mun_prepaid_sales x WHERE x.batch_id = b.id) AS to_date
    FROM mun_prepaid_batches b JOIN mun_services sv ON sv.id = b.service_id ORDER BY b.created_at DESC LIMIT 500
  `
}

export async function loadPrepaidBatch(id: number) {
  await ensurePrepaidTables()
  const [batch] = (await sql`SELECT b.*, sv.name AS service_name, sv.unit FROM mun_prepaid_batches b JOIN mun_services sv ON sv.id = b.service_id WHERE b.id = ${id}`) as any[]
  if (!batch) return null
  const lines = await sql`
    SELECT x.*, s.code AS subscription_code, cz.name AS citizen_name
    FROM mun_prepaid_sales x JOIN mun_subscriptions s ON s.id = x.subscription_id JOIN mun_citizens cz ON cz.id = s.citizen_id
    WHERE x.batch_id = ${id} ORDER BY x.sale_date, x.id
  `
  return { ...batch, sales: lines }
}

export async function deletePrepaidBatch(id: number) {
  await ensurePrepaidTables()
  const [batch] = (await sql`SELECT status FROM mun_prepaid_batches WHERE id = ${id}`) as any[]
  if (!batch) return
  if (batch.status === "posted") throw new MunicipalityError("الدفعة مرحّلة — ألغِ قيدها من شاشة سند القيد أولاً")
  await sql`DELETE FROM mun_prepaid_batches WHERE id = ${id}`
}

/** ترحيل دفعة بقيد آلي: مدين حساب الوكيل/الصندوق، دائن حساب الإيراد (افتراضياً حساب بيع صنف الخدمة). */
export async function postPrepaidBatch(id: number, input: any, userId: string) {
  await ensurePrepaidTables()
  const debitAccount = Number(input.debit_account_id) || 0
  if (!debitAccount) throw new MunicipalityError("اختر حساب الوكيل / الصندوق")
  const branchId = Number(input.branch_id) || 0
  if (!branchId) throw new MunicipalityError("اختر الفرع")
  return withTenantTransaction(async () => {
    const [batch] = (await sql`
      SELECT b.*, sv.name AS service_name, p.selling_account_id
      FROM mun_prepaid_batches b JOIN mun_services sv ON sv.id = b.service_id LEFT JOIN products p ON p.id = sv.product_id
      WHERE b.id = ${id} FOR UPDATE OF b
    `) as any[]
    if (!batch) throw new MunicipalityError("الدفعة غير موجودة")
    if (batch.status === "posted") throw new MunicipalityError("الدفعة مرحّلة سابقاً")
    let revenueAccount = Number(input.revenue_account_id) || Number(batch.selling_account_id) || 0
    if (!revenueAccount) revenueAccount = Number((await loadStoredSettings()).default_selling_account_id) || 0
    if (!revenueAccount) throw new MunicipalityError("اختر حساب الإيراد (أو عرّف صنف الخدمة بحساب بيع في إعدادات الفوترة)")
    if (revenueAccount === debitAccount) throw new MunicipalityError("حساب الإيراد هو نفسه حساب الوكيل")
    const leaf = (await sql`SELECT a.id FROM account_tbl a WHERE a.id = ANY(${[debitAccount, revenueAccount]}::int[]) AND NOT EXISTS (SELECT 1 FROM account_tbl c WHERE c.father_id = a.id)`) as any[]
    if (leaf.length < 2) throw new MunicipalityError("اختر حسابات فرعية (لا حسابات رئيسية)")
    const total = round3(num(batch.total))
    const currencyId = Number(await getBaseCurrencyId()) || 1
    const [range] = (await sql`SELECT MAX(sale_date) AS d FROM mun_prepaid_sales WHERE batch_id = ${id}`) as any[]
    const date = range?.d instanceof Date ? new Date(range.d.getTime() - range.d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : String(range?.d || new Date().toISOString().slice(0, 10)).slice(0, 10)
    const note = `مبيعات دفع مسبق ${batch.service_name}${batch.vendor_name ? ` — ${batch.vendor_name}` : ""} (دفعة ${id}، ${batch.lines} سطر)`
    try {
      const context = await resolveJournalContext(userId)
      const journal = await createAutoJournal({
        userId, branchId, date, currencyId, rate: 1, note, internalVoucherId: INTERNAL_VOUCHER.MUN_PREPAID_SALES, manualVoucher: `PP-${id}`,
        lines: [
          { accountId: debitAccount, creditDebit: 1, amount: total, currencyId, rate: 1, note },
          { accountId: revenueAccount, creditDebit: 2, amount: total, currencyId, rate: 1, note },
        ],
      }, context)
      await sql`UPDATE mun_prepaid_batches SET status = 'posted', journal_id = ${journal.id}, journal_code = ${journal.code}, posted_at = NOW() WHERE id = ${id}`
      return { journal_id: journal.id, journal_code: journal.code }
    } catch (error) {
      if (error instanceof AutoJournalError) throw new MunicipalityError(error.message)
      throw error
    }
  })
}

/** إلغاء قيد دفعة من شاشة سند القيد: تعود الدفعة مسودة. */
export async function releasePrepaidJournal(voucherId: number) {
  await ensurePrepaidTables()
  await sql`UPDATE mun_prepaid_batches SET status = 'draft', journal_id = NULL, journal_code = NULL, posted_at = NULL WHERE journal_id = ${voucherId}`
}

/** وحدات الدفع المسبق المشحونة لكل خدمة/منطقة في شهر (تُضاف للمفوتر في حساب الفاقد). */
export async function prepaidUnitsByScope(periodKey: number) {
  const [ready] = (await sql`SELECT to_regclass('public.mun_prepaid_sales') IS NOT NULL AS ok`) as any[]
  if (!ready?.ok) return []
  return sql`
    SELECT s.service_id, s.zone_id, COALESCE(SUM(x.units), 0) AS units, COUNT(*)::int AS sales
    FROM mun_prepaid_sales x JOIN mun_subscriptions s ON s.id = x.subscription_id
    WHERE (EXTRACT(YEAR FROM x.sale_date)::int * 100 + EXTRACT(MONTH FROM x.sale_date)::int) = ${periodKey}
    GROUP BY s.service_id, s.zone_id
  ` as Promise<any[]>
}
