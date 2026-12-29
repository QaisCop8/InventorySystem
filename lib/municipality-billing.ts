import { NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { POST as createSalesVoucher, PUT as updateSalesVoucher } from "@/app/api/sales-vouchers/route"
import { ensureTables as ensureSalesTables, generateSalesVoucherCode, SALES_INVOICE_VCH_TYPE } from "@/app/api/sales-vouchers/_lib"
import { getBaseCurrencyId } from "@/lib/auto-journals"
import { loadStoredSettings } from "@/app/api/settings/system/route"
import { withSystemTransactionPermission } from "@/lib/transaction-permissions"
import { MunicipalityError } from "@/lib/municipalities"
import { ensureReadingTables } from "@/lib/municipality-readings"
import { resolveTariffs } from "@/lib/municipality-tariffs"
import { calculateCharge, num, round3, type ChargeLine } from "@/lib/municipality-calc"

// فوترة البلديات (المرحلة C — ~/.claude/plans/municipalities.md). دورة فوترة = خدمة × شهر × منطقة (اختيارياً):
//  • «إنشاء» يحسب مسودات الفواتير: الخدمات بعداد من قراءات الدورات المغلقة غير المفوترة، الخدمات الثابتة/الدورية
//    من مبلغ التعرفة لكل اشتراك موصول، + رسوم الحركات غير المفوترة (وصل/فصل/تبديل عداد…) — وعد المرحلة A.
//  • «ترحيل» يحوّل كل مسودة إلى فاتورة مبيعات حقيقية على حساب الاشتراك (قرار المستخدم) بأصناف خدمات (type 2 لا تمس
//    المخزون)، كل فاتورة في معاملتها فيُسجَّل خطأ الفاتورة الفاشلة دون إيقاف الباقي.
//  • «إلغاء فاتورة» يلغي فاتورة المبيعات (status 3) ويحرر القراءة والرسوم لإعادة الفوترة.

export type BillingSettings = { book_id: number | null; branch_id: number | null; warehouse_id: number | null; fees_product_id: number | null; vat_percent: number; tax_account_id: number | null; due_days: number }
const DEFAULT_SETTINGS: BillingSettings = { book_id: null, branch_id: null, warehouse_id: null, fees_product_id: null, vat_percent: 0, tax_account_id: null, due_days: 15 }
export const BILL_STATUS_LABEL: Record<string, string> = { draft: "مسودة", posted: "معتمدة", failed: "فشل الاعتماد", cancelled: "ملغاة" }
export const RUN_STATUS_LABEL: Record<string, string> = { draft: "مسودة", posted: "معتمدة", partial: "معتمدة جزئياً", cancelled: "ملغاة" }
const EVENT_FEE_LABEL: Record<string, string> = {
  connect: "رسوم وصل الخدمة", disconnect: "رسوم فصل الخدمة", stop: "رسوم إيقاف الاشتراك", prepaid: "رسوم التحويل لدفع مسبق",
  install_meter: "رسوم تركيب عداد", change_meter: "رسوم تبديل العداد", remove_meter: "رسوم فك العداد", category: "رسوم تغيير الفئة", close: "رسوم إغلاق الاشتراك",
}

export async function ensureBillingTables() {
  await ensureReadingTables()
  await ensureSalesTables()
  return runSchemaOnce("lib/municipality-billing.ts#ensureBillingTables", async () => {
    await sql`ALTER TABLE mun_services ADD COLUMN IF NOT EXISTS product_id INTEGER`
    await sql`ALTER TABLE mun_events ADD COLUMN IF NOT EXISTS billed_bill_id INTEGER`
    await sql`
      CREATE TABLE IF NOT EXISTS mun_billing_runs (
        id SERIAL PRIMARY KEY,
        service_id INTEGER NOT NULL REFERENCES mun_services(id),
        period_year SMALLINT NOT NULL,
        period_month SMALLINT NOT NULL,
        zone_id INTEGER REFERENCES mun_zones(id),
        bill_date DATE NOT NULL,
        due_date DATE NOT NULL,
        status VARCHAR(10) NOT NULL DEFAULT 'draft',
        notes TEXT,
        warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        posted_at TIMESTAMP,
        posted_by TEXT
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_bills (
        id SERIAL PRIMARY KEY,
        run_id INTEGER NOT NULL REFERENCES mun_billing_runs(id) ON DELETE CASCADE,
        subscription_id INTEGER NOT NULL REFERENCES mun_subscriptions(id),
        account_id INTEGER,
        period_key INTEGER NOT NULL,
        months SMALLINT NOT NULL DEFAULT 1,
        reading_id INTEGER,
        tariff_id INTEGER,
        tariff_version_id INTEGER,
        prev_reading NUMERIC(16,3),
        current_reading NUMERIC(16,3),
        consumption NUMERIC(16,3),
        estimated BOOLEAN NOT NULL DEFAULT false,
        service_amount NUMERIC(14,3) NOT NULL DEFAULT 0,
        fees_amount NUMERIC(14,3) NOT NULL DEFAULT 0,
        amount NUMERIC(14,3) NOT NULL DEFAULT 0,
        status VARCHAR(10) NOT NULL DEFAULT 'draft',
        voucher_id INTEGER,
        vch_code VARCHAR(40),
        error TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        posted_at TIMESTAMP,
        cancelled_at TIMESTAMP,
        cancelled_by TEXT
      )
    `
    // فاتورة واحدة سارية لكل اشتراك وفترة (الملغاة لا تُحسب فيُعاد إصدارها)
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS mun_bills_sub_period_uq ON mun_bills (subscription_id, period_key) WHERE status <> 'cancelled'`
    await sql`CREATE INDEX IF NOT EXISTS mun_bills_run_idx ON mun_bills (run_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS mun_bill_lines (
        id SERIAL PRIMARY KEY,
        bill_id INTEGER NOT NULL REFERENCES mun_bills(id) ON DELETE CASCADE,
        kind VARCHAR(10) NOT NULL,
        label VARCHAR(200) NOT NULL,
        qty NUMERIC(16,3) NOT NULL DEFAULT 1,
        price NUMERIC(16,4) NOT NULL DEFAULT 0,
        amount NUMERIC(14,3) NOT NULL DEFAULT 0,
        event_id INTEGER,
        sort_order INTEGER NOT NULL DEFAULT 0
      )
    `
  })
}

const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const lastDayOf = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const isoOf = (value: unknown) => (value instanceof Date ? new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : String(value || "").slice(0, 10))
const idOrNull = (value: unknown) => (Number(value) > 0 ? Number(value) : null)

export async function getBillingSettings(): Promise<BillingSettings> {
  await ensureBillingTables()
  const row = (await sql`SELECT value FROM mun_settings WHERE key = 'billing'`)[0] as any
  return { ...DEFAULT_SETTINGS, ...(row?.value || {}) }
}

export async function saveBillingSettings(input: any) {
  await ensureBillingTables()
  const settings: BillingSettings = {
    book_id: idOrNull(input.book_id), branch_id: idOrNull(input.branch_id), warehouse_id: idOrNull(input.warehouse_id), fees_product_id: idOrNull(input.fees_product_id),
    vat_percent: Math.max(0, num(input.vat_percent)), tax_account_id: idOrNull(input.tax_account_id), due_days: Math.max(0, Math.round(num(input.due_days))),
  }
  if (settings.vat_percent > 100) throw new MunicipalityError("نسبة الضريبة غير صالحة")
  if (settings.vat_percent > 0 && !settings.tax_account_id) throw new MunicipalityError("حدد حساب الضريبة (توجد نسبة ضريبة)")
  if (settings.fees_product_id) await assertServiceProduct(settings.fees_product_id, "صنف رسوم الحركات")
  await sql`INSERT INTO mun_settings (key, value) VALUES ('billing', ${JSON.stringify(settings)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
  // صنف كل خدمة (يُحفظ مع إعدادات الفوترة)
  for (const row of Array.isArray(input.service_products) ? input.service_products : []) {
    const productId = idOrNull(row.product_id)
    if (productId) await assertServiceProduct(productId, "صنف الخدمة")
    await sql`UPDATE mun_services SET product_id = ${productId} WHERE id = ${Number(row.service_id) || 0}`
  }
  return settings
}

async function assertServiceProduct(productId: number, label: string) {
  const product = (await sql`SELECT id, product_name, COALESCE(type, 1) AS type FROM products WHERE id = ${productId} AND COALESCE(deleted, false) = false`)[0] as any
  if (!product) throw new MunicipalityError(`${label} غير موجود`)
  if (Number(product.type) !== 2) throw new MunicipalityError(`«${product.product_name}» ليس صنف خدمة — اختر صنفاً من نوع «خدمة» حتى لا تتحرك الكميات في المخزون`)
}

/** ما تحتاجه شاشة إعدادات الفوترة: دفاتر فواتير المبيعات، الفروع، المستودعات، أصناف الخدمات، حسابات الضريبة. */
export async function billingSetupOptions() {
  await ensureBillingTables()
  const [books, branches, warehouses, products, services] = await Promise.all([
    sql`SELECT id, name FROM voucher_books_tbl ORDER BY name`,
    sql`SELECT id, branch_name AS name FROM branches WHERE COALESCE(status, 1) <> 3 ORDER BY id`,
    sql`SELECT id, warehouse_name AS name FROM warehouses ORDER BY id`,
    sql`SELECT id, product_code AS code, product_name AS name FROM products WHERE COALESCE(type, 1) = 2 AND COALESCE(deleted, false) = false AND COALESCE(status, 1) <> 3 ORDER BY product_name LIMIT 2000`,
    sql`SELECT id, code, name, kind, product_id FROM mun_services ORDER BY sort_order, id`,
  ])
  return { books, branches, warehouses, products, services }
}

// ------------------------------------------------------------------
// دورات الفوترة
// ------------------------------------------------------------------

export async function listRuns(filters: { serviceId?: number | null; year?: number | null }) {
  await ensureBillingTables()
  return sql`
    SELECT r.*, s.name AS service_name, s.kind AS service_kind, z.town, z.neighbourhood,
      COUNT(b.id) FILTER (WHERE b.status <> 'cancelled')::int AS bills_count,
      COUNT(b.id) FILTER (WHERE b.status = 'posted')::int AS posted_count,
      COUNT(b.id) FILTER (WHERE b.status = 'failed')::int AS failed_count,
      COALESCE(SUM(b.amount) FILTER (WHERE b.status <> 'cancelled'), 0) AS total_amount,
      COALESCE(SUM(b.consumption) FILTER (WHERE b.status <> 'cancelled'), 0) AS total_consumption
    FROM mun_billing_runs r
    JOIN mun_services s ON s.id = r.service_id
    LEFT JOIN mun_zones z ON z.id = r.zone_id
    LEFT JOIN mun_bills b ON b.run_id = r.id
    WHERE (${filters.serviceId ?? null}::int IS NULL OR r.service_id = ${filters.serviceId ?? null})
      AND (${filters.year ?? null}::int IS NULL OR r.period_year = ${filters.year ?? null})
    GROUP BY r.id, s.name, s.kind, s.sort_order, z.town, z.neighbourhood
    ORDER BY r.period_year DESC, r.period_month DESC, s.sort_order, r.id DESC
    LIMIT 500
  `
}

type DraftLine = Omit<ChargeLine, "from" | "to"> & { event_id?: number | null }

/** إنشاء دورة فوترة بمسودات فواتيرها. */
export async function createRun(input: any, userId: string) {
  await ensureBillingTables()
  const serviceId = Number(input.service_id) || 0
  const year = Math.round(num(input.period_year))
  const month = Math.round(num(input.period_month))
  const zoneId = idOrNull(input.zone_id)
  if (year < 2000 || year > 2100) throw new MunicipalityError("أدخل سنة صحيحة")
  if (month < 1 || month > 12) throw new MunicipalityError("أدخل شهراً من 1 إلى 12")
  const service = (await sql`SELECT * FROM mun_services WHERE id = ${serviceId}`)[0] as any
  if (!service) throw new MunicipalityError("اختر الخدمة")
  const settings = await getBillingSettings()
  const billDate = isoDate(input.bill_date) || lastDayOf(year, month)
  const dueDate = isoDate(input.due_date) || addDays(billDate, settings.due_days)
  if (dueDate < billDate) throw new MunicipalityError("تاريخ الاستحقاق قبل تاريخ الفاتورة")
  const periodKey = year * 100 + month
  return withTenantTransaction(async () => {
    const run = (await sql`
      INSERT INTO mun_billing_runs (service_id, period_year, period_month, zone_id, bill_date, due_date, notes, insert_user)
      VALUES (${serviceId}, ${year}, ${month}, ${zoneId}, ${billDate}, ${dueDate}, ${String(input.notes || "").trim() || null}, ${userId})
      RETURNING id
    `)[0] as any
    const runId = Number(run.id)
    const warnings: string[] = []
    type Candidate = { subscription_id: number; account_id: number | null; code: string; months: number; reading?: any }
    const candidates: Candidate[] = []
    if (service.kind === "metered") {
      // قراءات الدورات المغلقة لهذه الفترة غير المفوترة
      const pendingCycles = (await sql`
        SELECT COUNT(*)::int AS n FROM mun_reading_cycles c WHERE c.service_id = ${serviceId} AND c.period_year = ${year} AND c.period_month = ${month} AND c.status = 'open'
          AND (${zoneId}::int IS NULL OR c.zone_id IS NULL OR c.zone_id = ${zoneId})
      `)[0] as any
      if (pendingCycles.n) warnings.push(`يوجد ${pendingCycles.n} دورة قراءة مفتوحة لهذه الفترة — قراءاتها لا تُفوتر حتى تُغلق`)
      const readings = await sql`
        SELECT r.*, c.months AS cycle_months, s.code, s.account_id FROM mun_readings r
        JOIN mun_reading_cycles c ON c.id = r.cycle_id JOIN mun_subscriptions s ON s.id = r.subscription_id
        WHERE c.service_id = ${serviceId} AND c.period_year = ${year} AND c.period_month = ${month} AND c.status = 'closed'
          AND r.bill_id IS NULL AND r.status IN ('read', 'estimated') AND (${zoneId}::int IS NULL OR s.zone_id = ${zoneId})
          AND NOT EXISTS (SELECT 1 FROM mun_bills b WHERE b.subscription_id = r.subscription_id AND b.period_key = ${periodKey} AND b.status <> 'cancelled')
        ORDER BY s.code
      `
      for (const row of readings as any[]) candidates.push({ subscription_id: Number(row.subscription_id), account_id: idOrNull(row.account_id), code: row.code, months: Number(row.cycle_months) || 1, reading: row })
    } else {
      const subs = await sql`
        SELECT s.id, s.code, s.account_id FROM mun_subscriptions s
        WHERE s.service_id = ${serviceId} AND s.status = 'connected' AND (${zoneId}::int IS NULL OR s.zone_id = ${zoneId})
          AND NOT EXISTS (SELECT 1 FROM mun_bills b WHERE b.subscription_id = s.id AND b.period_key = ${periodKey} AND b.status <> 'cancelled')
        ORDER BY s.code
      `
      for (const row of subs as any[]) candidates.push({ subscription_id: Number(row.id), account_id: idOrNull(row.account_id), code: row.code, months: Number(service.billing_months) || 1 })
    }
    const tariffs = await resolveTariffs(candidates.map((row) => row.subscription_id), billDate)
    // رسوم الحركات غير المفوترة لاشتراكات هذه الخدمة (حتى تاريخ الفاتورة)
    const events = (await sql`
      SELECT e.id, e.subscription_id, e.kind, e.fee, e.event_date FROM mun_events e JOIN mun_subscriptions s ON s.id = e.subscription_id
      WHERE s.service_id = ${serviceId} AND e.fee > 0 AND e.billed_bill_id IS NULL AND e.event_date <= ${billDate}::date
        AND (${zoneId}::int IS NULL OR s.zone_id = ${zoneId})
      ORDER BY e.event_date, e.id
    `) as any[]
    const feesBySub = new Map<number, any[]>()
    for (const event of events) feesBySub.set(Number(event.subscription_id), [...(feesBySub.get(Number(event.subscription_id)) || []), event])
    // اشتراك عليه رسوم فقط (بلا قراءة/استحقاق في الفترة) يُفوتر برسومه وحدها
    if (feesBySub.size) {
      const known = new Set(candidates.map((row) => row.subscription_id))
      const extra = [...feesBySub.keys()].filter((id) => !known.has(id))
      if (extra.length) {
        const rows = await sql`
          SELECT s.id, s.code, s.account_id FROM mun_subscriptions s WHERE s.id = ANY(${extra}::int[])
            AND NOT EXISTS (SELECT 1 FROM mun_bills b WHERE b.subscription_id = s.id AND b.period_key = ${periodKey} AND b.status <> 'cancelled')
        `
        for (const row of rows as any[]) candidates.push({ subscription_id: Number(row.id), account_id: idOrNull(row.account_id), code: row.code, months: 0 })
      }
    }

    let created = 0
    for (const candidate of candidates) {
      const fees = feesBySub.get(candidate.subscription_id) || []
      const tariff = tariffs.get(candidate.subscription_id) || null
      const lines: DraftLine[] = []
      let serviceAmount = 0
      if (candidate.months > 0) {
        if (!tariff) {
          warnings.push(`${candidate.code}: لا توجد تعرفة سارية في ${billDate} — لم تُصدر فاتورته`)
          if (!fees.length) continue
        } else {
          const consumption = candidate.reading ? num(candidate.reading.consumption) : 0
          const calc = calculateCharge(tariff.version, consumption, { months: candidate.months, metered: service.kind === "metered" })
          serviceAmount = calc.total
          lines.push(...calc.lines.map(({ from: _from, to: _to, ...line }) => line))
        }
      }
      for (const fee of fees) lines.push({ kind: "charge", label: `${EVENT_FEE_LABEL[fee.kind] || "رسوم"} (${isoOf(fee.event_date)})`, qty: 1, price: num(fee.fee), amount: round3(num(fee.fee)), event_id: Number(fee.id) })
      const feesAmount = round3(fees.reduce((sum, fee) => sum + num(fee.fee), 0))
      const amount = round3(serviceAmount + feesAmount)
      if (amount <= 0) continue
      const reading = candidate.reading
      const bill = (await sql`
        INSERT INTO mun_bills (run_id, subscription_id, account_id, period_key, months, reading_id, tariff_id, tariff_version_id, prev_reading, current_reading,
          consumption, estimated, service_amount, fees_amount, amount)
        VALUES (${runId}, ${candidate.subscription_id}, ${candidate.account_id}, ${periodKey}, ${candidate.months}, ${reading ? Number(reading.id) : null},
          ${tariff?.tariff_id ?? null}, ${tariff?.version.id ?? null}, ${reading ? num(reading.prev_reading) : null}, ${reading ? num(reading.current_reading) : null},
          ${reading ? num(reading.consumption) : null}, ${reading?.status === "estimated"}, ${serviceAmount}, ${feesAmount}, ${amount})
        RETURNING id
      `)[0] as any
      const billId = Number(bill.id)
      for (const [index, line] of lines.entries()) {
        if (!line.amount) continue
        await sql`INSERT INTO mun_bill_lines (bill_id, kind, label, qty, price, amount, event_id, sort_order) VALUES (${billId}, ${line.kind}, ${line.label.slice(0, 200)}, ${line.qty}, ${line.price}, ${line.amount}, ${line.event_id ?? null}, ${index})`
      }
      // حجز القراءة والرسوم للمسودة حتى لا تدخل دورة أخرى
      if (reading) await sql`UPDATE mun_readings SET bill_id = ${billId} WHERE id = ${Number(reading.id)}`
      if (fees.length) await sql`UPDATE mun_events SET billed_bill_id = ${billId} WHERE id = ANY(${fees.map((fee) => Number(fee.id))}::int[])`
      created += 1
    }
    if (!created && !warnings.length) warnings.push(service.kind === "metered" ? "لا قراءات مغلقة غير مفوترة لهذه الفترة" : "لا اشتراكات موصولة غير مفوترة لهذه الفترة")
    await sql`UPDATE mun_billing_runs SET warnings = ${JSON.stringify(warnings)}::jsonb WHERE id = ${runId}`
    return { id: runId, created, warnings }
  })
}

export async function loadRun(runId: number) {
  await ensureBillingTables()
  const run = (await sql`
    SELECT r.*, s.name AS service_name, s.kind AS service_kind, s.unit, z.town, z.neighbourhood FROM mun_billing_runs r
    JOIN mun_services s ON s.id = r.service_id LEFT JOIN mun_zones z ON z.id = r.zone_id WHERE r.id = ${runId}
  `)[0] as any
  if (!run) return null
  const bills = await sql`
    SELECT b.*, s.code AS subscription_code, s.legacy_ref, cz.name AS citizen_name, cz.phone, z.town, z.neighbourhood, t.name AS tariff_name, a.code AS account_code
    FROM mun_bills b JOIN mun_subscriptions s ON s.id = b.subscription_id JOIN mun_citizens cz ON cz.id = s.citizen_id
    LEFT JOIN mun_zones z ON z.id = s.zone_id LEFT JOIN mun_tariffs t ON t.id = b.tariff_id LEFT JOIN account_tbl a ON a.id = b.account_id
    WHERE b.run_id = ${runId}
    ORDER BY z.town NULLS LAST, s.route_order NULLS LAST, s.code
  `
  return { ...run, bill_date: isoOf(run.bill_date), due_date: isoOf(run.due_date), bills }
}

/** الفاتورة للطباعة: الأسطر + آخر 12 استهلاكاً للرسم + رصيد حساب الاشتراك. */
export async function loadBill(billId: number) {
  await ensureBillingTables()
  const bill = (await sql`
    SELECT b.*, r.bill_date, r.due_date, r.period_year, r.period_month, sv.name AS service_name, sv.unit, s.code AS subscription_code, s.legacy_ref,
      cz.name AS citizen_name, cz.phone, cz.national_id, z.town, z.neighbourhood, p.description AS premise_description, cat.name AS category_name,
      t.name AS tariff_name, m.serial_no AS meter_serial
    FROM mun_bills b JOIN mun_billing_runs r ON r.id = b.run_id JOIN mun_services sv ON sv.id = r.service_id
    JOIN mun_subscriptions s ON s.id = b.subscription_id JOIN mun_citizens cz ON cz.id = s.citizen_id
    LEFT JOIN mun_zones z ON z.id = s.zone_id LEFT JOIN mun_premises p ON p.id = s.premise_id LEFT JOIN mun_categories cat ON cat.id = s.category_id
    LEFT JOIN mun_tariffs t ON t.id = b.tariff_id LEFT JOIN mun_readings rd ON rd.id = b.reading_id LEFT JOIN mun_meters m ON m.id = rd.meter_id
    WHERE b.id = ${billId}
  `)[0] as any
  if (!bill) return null
  const [lines, history, balance] = await Promise.all([
    sql`SELECT kind, label, qty, price, amount FROM mun_bill_lines WHERE bill_id = ${billId} ORDER BY sort_order, id`,
    sql`SELECT period_key, consumption, amount, estimated FROM mun_bills WHERE subscription_id = ${bill.subscription_id} AND status <> 'cancelled' AND period_key <= ${bill.period_key} ORDER BY period_key DESC LIMIT 12`,
    bill.account_id ? sql`
      SELECT COALESCE(SUM(CASE WHEN d.credit_debit = 1 THEN 1 ELSE -1 END * ABS(d.amount * COALESCE(NULLIF(d.rate, 0), 1))), 0) AS balance
      FROM voucher_journal_detail_tbl d JOIN voucher_header_tbl h ON h.id = d.voucher_id
      WHERE d.account_id = ${bill.account_id} AND COALESCE(h.status, 2) <> 3
    `.catch(() => [{ balance: null }]) : Promise.resolve([{ balance: null }]),
  ])
  return { ...bill, bill_date: isoOf(bill.bill_date), due_date: isoOf(bill.due_date), lines, history: (history as any[]).reverse(), balance: (balance as any[])[0]?.balance ?? null }
}

/** حذف مسودة دورة (أو مسودات منها) يحرر القراءات والرسوم. الدورة بفواتير مرحّلة لا تُحذف. */
export async function deleteRun(runId: number) {
  await ensureBillingTables()
  return withTenantTransaction(async () => {
    const run = (await sql`SELECT * FROM mun_billing_runs WHERE id = ${runId} FOR UPDATE`)[0] as any
    if (!run) throw new MunicipalityError("دورة الفوترة غير موجودة")
    const posted = (await sql`SELECT COUNT(*)::int AS n FROM mun_bills WHERE run_id = ${runId} AND status = 'posted'`)[0] as any
    if (posted.n) throw new MunicipalityError(`في الدورة ${posted.n} فاتورة معتمدة — ألغِها أولاً`)
    await releaseBills(sql`SELECT id FROM mun_bills WHERE run_id = ${runId}`)
    await sql`DELETE FROM mun_billing_runs WHERE id = ${runId}`
  })
}

async function releaseBills(idsQuery: Promise<any> | any) {
  const ids = ((await idsQuery) as any[]).map((row) => Number(row.id))
  if (!ids.length) return
  await sql`UPDATE mun_readings SET bill_id = NULL WHERE bill_id = ANY(${ids}::int[])`
  await sql`UPDATE mun_events SET billed_bill_id = NULL WHERE billed_bill_id = ANY(${ids}::int[])`
}

export async function deleteDraftBill(billId: number) {
  await ensureBillingTables()
  return withTenantTransaction(async () => {
    const bill = (await sql`SELECT * FROM mun_bills WHERE id = ${billId} FOR UPDATE`)[0] as any
    if (!bill) throw new MunicipalityError("الفاتورة غير موجودة")
    if (!["draft", "failed"].includes(bill.status)) throw new MunicipalityError("الفاتورة معتمدة — ألغِها بدل حذفها")
    await releaseBills([{ id: billId }])
    await sql`DELETE FROM mun_bills WHERE id = ${billId}`
  })
}

function forwardRequest(request: NextRequest, path: string, method: string, body: unknown, branchId: number) {
  const headers = new Headers(request.headers)
  headers.set("content-type", "application/json")
  headers.set("x-branch-id", String(branchId))
  return new NextRequest(new URL(path, request.url), { method, headers, body: JSON.stringify(body) })
}

/** ترحيل مسودات الدورة (أو فواتير محددة) إلى فواتير مبيعات. كل فاتورة في معاملتها. */
export async function postRun(request: NextRequest, runId: number, userId: string, billIds?: number[]) {
  await ensureBillingTables()
  const settings = await getBillingSettings()
  if (!settings.book_id) throw new MunicipalityError("حدد دفتر فواتير المبيعات في إعدادات الفوترة")
  if (!settings.branch_id) throw new MunicipalityError("حدد الفرع في إعدادات الفوترة")
  if (!settings.warehouse_id) throw new MunicipalityError("حدد المستودع في إعدادات الفوترة")
  const run = (await sql`SELECT r.*, s.name AS service_name, s.product_id FROM mun_billing_runs r JOIN mun_services s ON s.id = r.service_id WHERE r.id = ${runId}`)[0] as any
  if (!run) throw new MunicipalityError("دورة الفوترة غير موجودة")
  if (!run.product_id) throw new MunicipalityError(`حدد صنف الخدمة لـ«${run.service_name}» في إعدادات الفوترة`)
  const productIds = [Number(run.product_id), ...(settings.fees_product_id ? [settings.fees_product_id] : [])]
  const products = new Map(((await sql`
    SELECT p.id, p.product_code, p.product_name, p.measurment_unit AS unit_id, u.unit_name, p.selling_account_id
    FROM products p LEFT JOIN units u ON u.id = p.measurment_unit WHERE p.id = ANY(${productIds}::int[])
  `) as any[]).map((row) => [Number(row.id), row]))
  const currencyId = Number(await getBaseCurrencyId()) || 1
  // صنف بلا حساب مبيعات ⇐ حساب المبيعات الافتراضي (مثل المحروقات)
  const defaultSellingAccount = Number((await loadStoredSettings()).default_selling_account_id) || null
  for (const product of products.values()) {
    if (!Number(product.selling_account_id) && !defaultSellingAccount) throw new MunicipalityError(`حدد حساب المبيعات للصنف «${product.product_name}» أو حساب المبيعات الافتراضي في الإعدادات`)
  }
  const bills = (await sql`
    SELECT b.*, s.code AS subscription_code, cz.name AS citizen_name FROM mun_bills b JOIN mun_subscriptions s ON s.id = b.subscription_id JOIN mun_citizens cz ON cz.id = s.citizen_id
    WHERE b.run_id = ${runId} AND b.status IN ('draft', 'failed') AND (${billIds?.length ? billIds : null}::int[] IS NULL OR b.id = ANY(${billIds?.length ? billIds : null}::int[]))
    ORDER BY b.id
  `) as any[]
  if (!bills.length) throw new MunicipalityError("لا مسودات للاعتماد في هذه الدورة")
  const billDate = isoOf(run.bill_date)
  const period = `${String(run.period_month).padStart(2, "0")}/${run.period_year}`
  let posted = 0
  const failed: { id: number; code: string; message: string }[] = []
  for (const bill of bills) {
    try {
      await withTenantTransaction(async () => {
        const lines = (await sql`SELECT * FROM mun_bill_lines WHERE bill_id = ${bill.id} ORDER BY sort_order, id`) as any[]
        if (!bill.account_id) throw new MunicipalityError("الاشتراك بلا حساب ذمم")
        const items = lines.map((line) => {
          const productId = line.event_id && settings.fees_product_id ? settings.fees_product_id : Number(run.product_id)
          const product = products.get(productId)
          const qty = num(line.qty) || 1
          // سعر الوحدة بأربع خانات قد لا يطابق المبلغ (نسبة/حد أدنى) — يُعاد حسابه من المبلغ
          const price = Math.round((num(line.amount) / qty) * 10000) / 10000
          const total = Math.round(price * qty * 10000) / 10000
          return {
            product_id: productId, item_id: productId, product_code: product?.product_code, product_name: line.label, item_name: line.label,
            unit_id: product?.unit_id || null, unit_name: product?.unit_name || "", quantity: qty, qnty: qty, unit_price: price, price,
            discount_percent: 0, discount: 0, total_price: total, line_amount: total, account_id: Number(product?.selling_account_id) || defaultSellingAccount,
            warehouse_id: settings.warehouse_id, store_id: settings.warehouse_id,
          }
        })
        const vchCode = await generateSalesVoucherCode(request.url, SALES_INVOICE_VCH_TYPE, settings.book_id!, settings.branch_id!)
        if (!vchCode) throw new MunicipalityError("تعذر توليد رقم فاتورة المبيعات — تأكد من دفتر الفواتير")
        const note = `${run.service_name} ${period} — اشتراك ${bill.subscription_code}${bill.consumption != null ? ` — استهلاك ${num(bill.consumption)}` : ""}${bill.estimated ? " (تقديري)" : ""}`
        const body = {
          vch_type: SALES_INVOICE_VCH_TYPE, vch_code: vchCode, vch_book_id: settings.book_id, branch_id: settings.branch_id,
          vch_date: billDate, manual_date: billDate, due_date: isoOf(run.due_date), currency_id: currencyId, rate: 1,
          account_id: Number(bill.account_id), cash_account_id: null, customer_name: bill.citizen_name, to_store_id: settings.warehouse_id,
          discount_type: "percentage", discount_value: 0, vat_percent: settings.vat_percent, tax_account_id: settings.vat_percent > 0 ? settings.tax_account_id : null,
          vat_classification_id: 1, invoice_type: 1, vat_included: false, is_maqasa: false, status: 2, note: note.slice(0, 480), insert_user: Number(userId) || null, items, tax_policy_mode: "none",
        }
        const response = await withSystemTransactionPermission(["sales_invoice"], () => createSalesVoucher(forwardRequest(request, "/api/sales-vouchers", "POST", body, settings.branch_id!)))
        const saved = await response.json().catch(() => ({}))
        if (!response.ok) throw new MunicipalityError(String(saved?.error || "تعذر حفظ فاتورة المبيعات"))
        await sql`UPDATE mun_bills SET status = 'posted', voucher_id = ${Number(saved.id)}, vch_code = ${String(saved.vch_code || vchCode)}, error = NULL, posted_at = NOW() WHERE id = ${bill.id}`
      })
      posted += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failed.push({ id: Number(bill.id), code: bill.subscription_code, message })
      await sql`UPDATE mun_bills SET status = 'failed', error = ${message.slice(0, 500)} WHERE id = ${bill.id}`
    }
  }
  const counts = (await sql`SELECT COUNT(*) FILTER (WHERE status IN ('draft', 'failed'))::int AS open, COUNT(*) FILTER (WHERE status = 'posted')::int AS posted FROM mun_bills WHERE run_id = ${runId}`)[0] as any
  const status = counts.open ? (counts.posted ? "partial" : "draft") : counts.posted ? "posted" : "cancelled"
  await sql`UPDATE mun_billing_runs SET status = ${status}, posted_at = NOW(), posted_by = ${userId} WHERE id = ${runId}`
  return { posted, failed }
}

/** إلغاء فاتورة مرحّلة: تُلغى فاتورة المبيعات وتتحرر القراءة والرسوم لإعادة الفوترة. */
export async function cancelBill(request: NextRequest, billId: number, userId: string) {
  await ensureBillingTables()
  return withTenantTransaction(async () => {
    const bill = (await sql`SELECT * FROM mun_bills WHERE id = ${billId} FOR UPDATE`)[0] as any
    if (!bill) throw new MunicipalityError("الفاتورة غير موجودة")
    if (bill.status !== "posted") throw new MunicipalityError("الفاتورة غير معتمدة — احذف المسودة بدل إلغائها")
    const later = (await sql`SELECT 1 FROM mun_bills WHERE subscription_id = ${bill.subscription_id} AND period_key > ${bill.period_key} AND status = 'posted' LIMIT 1`)[0]
    if (later) throw new MunicipalityError("يوجد فاتورة لاحقة لنفس الاشتراك — ألغِ الأحدث أولاً")
    if (bill.voucher_id) {
      const voucher = (await sql`SELECT id, vch_type, branch_id, status FROM voucher_header_tbl WHERE id = ${bill.voucher_id}`)[0] as any
      if (voucher && Number(voucher.status) !== 3) {
        const response = await withSystemTransactionPermission(["sales_invoice"], () => updateSalesVoucher(forwardRequest(request, "/api/sales-vouchers", "PUT", { id: Number(voucher.id), vch_type: Number(voucher.vch_type), branch_id: Number(voucher.branch_id), status: 3 }, Number(voucher.branch_id))))
        if (!response.ok) {
          const body = await response.json().catch(() => ({}))
          throw new MunicipalityError(String(body?.error || "تعذر إلغاء فاتورة المبيعات"))
        }
      }
    }
    await releaseBills([{ id: billId }])
    await sql`UPDATE mun_bills SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = ${userId} WHERE id = ${billId}`
    const open = (await sql`SELECT COUNT(*) FILTER (WHERE status = 'posted')::int AS posted, COUNT(*) FILTER (WHERE status IN ('draft','failed'))::int AS open FROM mun_bills WHERE run_id = ${bill.run_id}`)[0] as any
    await sql`UPDATE mun_billing_runs SET status = ${open.posted ? (open.open ? "partial" : "posted") : open.open ? "draft" : "cancelled"} WHERE id = ${bill.run_id}`
  })
}

/** فواتير اشتراك (لبطاقة المواطن). */
export async function subscriptionBills(subscriptionId: number) {
  await ensureBillingTables()
  return sql`
    SELECT b.id, b.period_key, b.consumption, b.amount, b.status, b.vch_code, b.voucher_id, b.estimated, r.bill_date, r.due_date
    FROM mun_bills b JOIN mun_billing_runs r ON r.id = b.run_id WHERE b.subscription_id = ${subscriptionId} ORDER BY b.period_key DESC, b.id DESC LIMIT 36
  `
}
