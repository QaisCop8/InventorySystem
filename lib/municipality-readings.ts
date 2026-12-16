import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { ensureMunicipalityTables, MunicipalityError } from "@/lib/municipalities"
import { ensureTariffTables, resolveTariffs } from "@/lib/municipality-tariffs"
import { calculateCharge, READING_FLAG_LABEL, type ReadingFlag, type ReadingSettings } from "@/lib/municipality-calc"

export { READING_FLAG_LABEL, READING_STATUS_LABEL, type ReadingFlag, type ReadingSettings, type ReadingStatus } from "@/lib/municipality-calc"

// قراءات العدادات (المرحلة B): دورة قراءة = خدمة × شهر × منطقة (اختيارياً)، تُولَّد فيها ورقة القراءة لكل اشتراك
// بعداد مركّب مرتبة حسب ترتيب القراءة. الحفظ يتحقق من القراءة (خانات، دوران العداد، أعلى/أقل من المعدل، صفر،
// استهلاك على اشتراك مفصول) ويعلّم القراءات المشكوك فيها للمراجعة بدل رفضها. التقدير بمعدل آخر القراءات الفعلية.
// الاستهلاك = (الحالية − السابقة) × معامل التكبير + استهلاك العداد المفكوك خلال الفترة (تبديل عداد).

const DEFAULT_SETTINGS: ReadingSettings = { high_pct: 200, low_pct: 30, average_readings: 3 }

export async function ensureReadingTables() {
  await ensureMunicipalityTables()
  await ensureTariffTables()
  return runSchemaOnce("lib/municipality-readings.ts#ensureReadingTables", async () => {
    await sql`CREATE TABLE IF NOT EXISTS mun_settings (key VARCHAR(60) PRIMARY KEY, value JSONB NOT NULL DEFAULT '{}'::jsonb)`
    // عدادات صافي القياس (طاقة شمسية): سجل التصدير بجانب سجل الاستهلاك
    await sql`ALTER TABLE mun_meter_types ADD COLUMN IF NOT EXISTS is_net_metering BOOLEAN NOT NULL DEFAULT false`
    await sql`ALTER TABLE mun_meters ADD COLUMN IF NOT EXISTS last_export_reading NUMERIC(16,3) NOT NULL DEFAULT 0`
    // استهلاك العداد المفكوك يُحمَّل مرة واحدة على أول قراءة بعد الفك
    await sql`ALTER TABLE mun_meter_installs ADD COLUMN IF NOT EXISTS carried_reading_id INTEGER`
    await sql`
      CREATE TABLE IF NOT EXISTS mun_reading_cycles (
        id SERIAL PRIMARY KEY,
        service_id INTEGER NOT NULL REFERENCES mun_services(id),
        period_year SMALLINT NOT NULL,
        period_month SMALLINT NOT NULL,
        zone_id INTEGER REFERENCES mun_zones(id),
        months SMALLINT NOT NULL DEFAULT 1,
        reading_date DATE NOT NULL,
        status VARCHAR(8) NOT NULL DEFAULT 'open',
        notes TEXT,
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        closed_at TIMESTAMP,
        closed_by TEXT
      )
    `
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS mun_reading_cycles_uq ON mun_reading_cycles (service_id, period_year, period_month, COALESCE(zone_id, 0))`
    await sql`
      CREATE TABLE IF NOT EXISTS mun_readings (
        id SERIAL PRIMARY KEY,
        cycle_id INTEGER NOT NULL REFERENCES mun_reading_cycles(id) ON DELETE CASCADE,
        subscription_id INTEGER NOT NULL REFERENCES mun_subscriptions(id),
        meter_id INTEGER NOT NULL REFERENCES mun_meters(id),
        install_id INTEGER NOT NULL REFERENCES mun_meter_installs(id),
        period_key INTEGER NOT NULL,
        route_order INTEGER,
        multiplier NUMERIC(12,4) NOT NULL DEFAULT 1,
        prev_reading NUMERIC(16,3) NOT NULL DEFAULT 0,
        current_reading NUMERIC(16,3),
        carry_consumption NUMERIC(16,3) NOT NULL DEFAULT 0,
        consumption NUMERIC(16,3),
        export_prev NUMERIC(16,3),
        export_current NUMERIC(16,3),
        export_consumption NUMERIC(16,3),
        status VARCHAR(10) NOT NULL DEFAULT 'pending',
        rollover BOOLEAN NOT NULL DEFAULT false,
        flags TEXT[] NOT NULL DEFAULT '{}',
        review_required BOOLEAN NOT NULL DEFAULT false,
        reviewed_by TEXT,
        reviewed_at TIMESTAMP,
        average_consumption NUMERIC(16,3),
        estimate_reason VARCHAR(250),
        reading_date DATE,
        source VARCHAR(10),
        notes VARCHAR(250),
        bill_id INTEGER,
        entered_by TEXT,
        entered_at TIMESTAMP,
        UNIQUE (subscription_id, period_key)
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS mun_readings_cycle_idx ON mun_readings (cycle_id, route_order)`
    await sql`CREATE INDEX IF NOT EXISTS mun_readings_install_idx ON mun_readings (install_id, period_key)`
  })
}

const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const today = () => new Date().toISOString().slice(0, 10)
const lastDayOf = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)

export async function getReadingSettings(): Promise<ReadingSettings> {
  await ensureReadingTables()
  const row = (await sql`SELECT value FROM mun_settings WHERE key = 'readings'`)[0] as any
  return { ...DEFAULT_SETTINGS, ...(row?.value || {}) }
}

export async function saveReadingSettings(input: any) {
  await ensureReadingTables()
  const settings: ReadingSettings = {
    high_pct: Math.round(num(input.high_pct)), low_pct: Math.round(num(input.low_pct)), average_readings: Math.round(num(input.average_readings)),
  }
  if (settings.high_pct <= 100) throw new MunicipalityError("نسبة «أعلى من المعدل» يجب أن تكون أكبر من 100%")
  if (settings.low_pct < 0 || settings.low_pct >= 100) throw new MunicipalityError("نسبة «أقل من المعدل» يجب أن تكون من 0 إلى أقل من 100%")
  if (settings.average_readings < 1 || settings.average_readings > 12) throw new MunicipalityError("عدد القراءات لحساب المعدل من 1 إلى 12")
  await sql`INSERT INTO mun_settings (key, value) VALUES ('readings', ${JSON.stringify(settings)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
  return settings
}

// ------------------------------------------------------------------
// الدورات
// ------------------------------------------------------------------

export async function listCycles(filters: { serviceId?: number | null; year?: number | null; status?: string | null }) {
  await ensureReadingTables()
  return sql`
    SELECT c.*, s.name AS service_name, s.unit, z.town, z.neighbourhood,
      COUNT(r.id)::int AS total,
      COUNT(r.id) FILTER (WHERE r.status = 'read')::int AS read_count,
      COUNT(r.id) FILTER (WHERE r.status = 'estimated')::int AS estimated_count,
      COUNT(r.id) FILTER (WHERE r.status = 'pending')::int AS pending_count,
      COUNT(r.id) FILTER (WHERE r.review_required)::int AS review_count,
      COALESCE(SUM(r.consumption), 0) AS consumption
    FROM mun_reading_cycles c
    JOIN mun_services s ON s.id = c.service_id
    LEFT JOIN mun_zones z ON z.id = c.zone_id
    LEFT JOIN mun_readings r ON r.cycle_id = c.id
    WHERE (${filters.serviceId ?? null}::int IS NULL OR c.service_id = ${filters.serviceId ?? null})
      AND (${filters.year ?? null}::int IS NULL OR c.period_year = ${filters.year ?? null})
      AND (${filters.status ?? null}::text IS NULL OR c.status = ${filters.status ?? null})
    GROUP BY c.id, s.name, s.unit, s.sort_order, z.town, z.neighbourhood
    ORDER BY c.period_year DESC, c.period_month DESC, s.sort_order, z.town NULLS FIRST
    LIMIT 500
  `
}

/**
 * دورة لاحقة لنفس الخدمة تغطي المنطقة نفسها (أو إحداهما لكل المناطق): القراءة السابقة لكل اشتراك تؤخذ من آخر دورة،
 * ففتح دورة لشهر أقدم (أو إعادة فتحها) بعد وجود شهر لاحق يكسر تسلسل القراءات.
 */
async function laterCycle(serviceId: number, year: number, month: number, zoneId: number | null, excludeId = 0) {
  const periodKey = year * 100 + month
  return (await sql`
    SELECT c.id, c.period_year, c.period_month, c.status, sv.name AS service_name, z.town
    FROM mun_reading_cycles c JOIN mun_services sv ON sv.id = c.service_id LEFT JOIN mun_zones z ON z.id = c.zone_id
    WHERE c.service_id = ${serviceId} AND c.id <> ${excludeId} AND (c.period_year * 100 + c.period_month) > ${periodKey}
      AND (COALESCE(c.zone_id, 0) = ${zoneId || 0} OR ${zoneId}::int IS NULL OR c.zone_id IS NULL)
    ORDER BY c.period_year, c.period_month LIMIT 1
  `)[0] as any
}
const laterCycleMessage = (later: any, action: string) =>
  `لا يمكن ${action} لشهر سابق — توجد دورة لاحقة للخدمة ${later.service_name}${later.town ? ` - ${later.town}` : ""} للفترة ${String(later.period_month).padStart(2, "0")}-${later.period_year} ${later.status === "open" ? "مفتوحة" : "مغلقة"}`

export async function createCycle(input: any, userId: string) {
  await ensureReadingTables()
  const serviceId = Number(input.service_id) || 0
  const year = Math.round(num(input.period_year))
  const month = Math.round(num(input.period_month))
  const zoneId = Number(input.zone_id) || null
  if (year < 2000 || year > 2100) throw new MunicipalityError("أدخل سنة صحيحة")
  if (month < 1 || month > 12) throw new MunicipalityError("أدخل شهراً من 1 إلى 12")
  const service = (await sql`SELECT * FROM mun_services WHERE id = ${serviceId}`)[0] as any
  if (!service) throw new MunicipalityError("اختر الخدمة")
  if (service.kind !== "metered") throw new MunicipalityError("دورات القراءة للخدمات التي تُحسب بعداد فقط")
  const months = Math.round(num(input.months)) || Number(service.billing_months) || 1
  if (months < 1 || months > 12) throw new MunicipalityError("عدد أشهر الدورة من 1 إلى 12")
  const readingDate = isoDate(input.reading_date) || lastDayOf(year, month)
  return withTenantTransaction(async () => {
    // دورة على كل المناطق لا تتعايش مع دورات مناطق لنفس الشهر (والعكس) — يُقرأ كل اشتراك مرة واحدة في الشهر على أي حال
    const clash = (await sql`
      SELECT c.id, z.town FROM mun_reading_cycles c LEFT JOIN mun_zones z ON z.id = c.zone_id
      WHERE c.service_id = ${serviceId} AND c.period_year = ${year} AND c.period_month = ${month}
        AND (COALESCE(c.zone_id, 0) = ${zoneId || 0} OR ${zoneId}::int IS NULL OR c.zone_id IS NULL)
      LIMIT 1
    `)[0] as any
    if (clash) throw new MunicipalityError(clash.town ? `يوجد دورة لنفس الشهر لمنطقة ${clash.town}` : "يوجد دورة لنفس الخدمة والشهر لكل المناطق")
    const later = await laterCycle(serviceId, year, month, zoneId)
    if (later) throw new MunicipalityError(laterCycleMessage(later, "فتح دورة قراءة"))
    const cycle = (await sql`
      INSERT INTO mun_reading_cycles (service_id, period_year, period_month, zone_id, months, reading_date, notes, insert_user)
      VALUES (${serviceId}, ${year}, ${month}, ${zoneId}, ${months}, ${readingDate}, ${String(input.notes || "").trim() || null}, ${userId})
      RETURNING id
    `)[0] as any
    const added = await addEligibleRows(Number(cycle.id))
    return { id: Number(cycle.id), added }
  })
}

/** يضيف لورقة القراءة كل اشتراك مؤهل غير موجود فيها (موصول أو مفصول، بعداد مركّب، ليس دفعاً مسبقاً). */
async function addEligibleRows(cycleId: number) {
  const cycle = (await sql`SELECT * FROM mun_reading_cycles WHERE id = ${cycleId}`)[0] as any
  const periodKey = Number(cycle.period_year) * 100 + Number(cycle.period_month)
  const periodEnd = lastDayOf(Number(cycle.period_year), Number(cycle.period_month))
  const inserted = await sql`
    INSERT INTO mun_readings (cycle_id, subscription_id, meter_id, install_id, period_key, route_order, multiplier, prev_reading, export_prev)
    SELECT ${cycleId}, s.id, mi.meter_id, mi.id, ${periodKey}, s.route_order, m.multiplier,
      COALESCE((SELECT r.current_reading FROM mun_readings r WHERE r.install_id = mi.id AND r.period_key < ${periodKey} AND r.current_reading IS NOT NULL
        ORDER BY r.period_key DESC LIMIT 1), mi.install_reading),
      CASE WHEN t.is_net_metering THEN COALESCE((SELECT r.export_current FROM mun_readings r WHERE r.install_id = mi.id AND r.period_key < ${periodKey}
        AND r.export_current IS NOT NULL ORDER BY r.period_key DESC LIMIT 1), m.last_export_reading) END
    FROM mun_subscriptions s
    JOIN mun_meter_installs mi ON mi.subscription_id = s.id AND mi.removed_at IS NULL AND mi.installed_at <= ${periodEnd}::date
    JOIN mun_meters m ON m.id = mi.meter_id
    JOIN mun_meter_types t ON t.id = m.type_id
    WHERE s.service_id = ${cycle.service_id} AND s.status IN ('connected', 'disconnected') AND NOT t.is_prepaid
      AND (${cycle.zone_id}::int IS NULL OR s.zone_id = ${cycle.zone_id})
      AND NOT EXISTS (SELECT 1 FROM mun_readings x WHERE x.subscription_id = s.id AND x.period_key = ${periodKey})
    RETURNING id, subscription_id
  `
  // استهلاك العدادات المفكوكة (تبديل عداد) يُحمَّل على أول قراءة بعد الفك
  for (const row of inserted as any[]) {
    const removed = await sql`
      SELECT mi.id, mi.remove_reading, m.multiplier,
        COALESCE((SELECT r.current_reading FROM mun_readings r WHERE r.install_id = mi.id AND r.current_reading IS NOT NULL ORDER BY r.period_key DESC LIMIT 1), mi.install_reading) AS last_read
      FROM mun_meter_installs mi JOIN mun_meters m ON m.id = mi.meter_id
      WHERE mi.subscription_id = ${row.subscription_id} AND mi.removed_at IS NOT NULL AND mi.removed_at <= ${periodEnd}::date AND mi.carried_reading_id IS NULL
    `
    if (!(removed as any[]).length) continue
    const carry = round3((removed as any[]).reduce((sum, install) => sum + Math.max(0, num(install.remove_reading) - num(install.last_read)) * num(install.multiplier), 0))
    await sql`UPDATE mun_readings SET carry_consumption = ${carry} WHERE id = ${row.id}`
    await sql`UPDATE mun_meter_installs SET carried_reading_id = ${row.id} WHERE id = ANY(${(removed as any[]).map((install) => Number(install.id))}::int[])`
  }
  return (inserted as any[]).length
}

/** تحديث الورقة: يُسقط الأسطر غير المقروءة (فيعاد ربطها بالعداد الحالي بعد أي تبديل) ثم يضيف المؤهلين. */
export async function refreshCycle(cycleId: number) {
  await ensureReadingTables()
  return withTenantTransaction(async () => {
    const cycle = await lockOpenCycle(cycleId)
    const pending = (await sql`SELECT id FROM mun_readings WHERE cycle_id = ${cycle.id} AND status = 'pending' AND bill_id IS NULL`) as any[]
    const ids = pending.map((row) => Number(row.id))
    if (ids.length) {
      await sql`UPDATE mun_meter_installs SET carried_reading_id = NULL WHERE carried_reading_id = ANY(${ids}::int[])`
      await sql`DELETE FROM mun_readings WHERE id = ANY(${ids}::int[])`
    }
    const added = await addEligibleRows(cycle.id)
    return { removed: ids.length, added }
  })
}

async function lockOpenCycle(cycleId: number) {
  const cycle = (await sql`SELECT * FROM mun_reading_cycles WHERE id = ${cycleId} FOR UPDATE`)[0] as any
  if (!cycle) throw new MunicipalityError("دورة القراءة غير موجودة")
  if (cycle.status !== "open") throw new MunicipalityError("دورة القراءة مغلقة — أعد فتحها أولاً")
  return { ...cycle, id: Number(cycle.id) }
}

export async function deleteCycle(cycleId: number) {
  await ensureReadingTables()
  return withTenantTransaction(async () => {
    const cycle = await lockOpenCycle(cycleId)
    const billed = (await sql`SELECT 1 FROM mun_readings WHERE cycle_id = ${cycle.id} AND bill_id IS NOT NULL LIMIT 1`)[0]
    if (billed) throw new MunicipalityError("صدرت فواتير من هذه الدورة — لا يمكن حذفها")
    const later = (await sql`
      SELECT 1 FROM mun_readings r JOIN mun_readings mine ON mine.install_id = r.install_id AND mine.cycle_id = ${cycle.id}
      WHERE r.period_key > mine.period_key AND r.current_reading IS NOT NULL LIMIT 1
    `)[0]
    if (later) throw new MunicipalityError("يوجد قراءات لاحقة لنفس العدادات — احذف الدورات اللاحقة أولاً")
    await sql`UPDATE mun_meter_installs SET carried_reading_id = NULL WHERE carried_reading_id IN (SELECT id FROM mun_readings WHERE cycle_id = ${cycle.id})`
    await sql`DELETE FROM mun_reading_cycles WHERE id = ${cycle.id}`
    await syncMeterLastReadings()
  })
}

export async function setCycleStatus(cycleId: number, status: "open" | "closed", userId: string) {
  await ensureReadingTables()
  return withTenantTransaction(async () => {
    const cycle = (await sql`SELECT * FROM mun_reading_cycles WHERE id = ${cycleId} FOR UPDATE`)[0] as any
    if (!cycle) throw new MunicipalityError("دورة القراءة غير موجودة")
    if (status === "closed") {
      const counts = (await sql`
        SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending, COUNT(*) FILTER (WHERE review_required)::int AS review FROM mun_readings WHERE cycle_id = ${cycleId}
      `)[0] as any
      if (counts.pending) throw new MunicipalityError(`يوجد ${counts.pending} عداد غير مقروء — أدخل قراءاتها أو قدّرها قبل الإغلاق`)
      if (counts.review) throw new MunicipalityError(`يوجد ${counts.review} قراءة تحتاج مراجعة — اعتمدها أو صحّحها قبل الإغلاق`)
      await sql`UPDATE mun_reading_cycles SET status = 'closed', closed_at = NOW(), closed_by = ${userId} WHERE id = ${cycleId}`
    } else {
      const billed = (await sql`SELECT 1 FROM mun_readings WHERE cycle_id = ${cycleId} AND bill_id IS NOT NULL LIMIT 1`)[0]
      if (billed) throw new MunicipalityError("صدرت فواتير من هذه الدورة — ألغِ الفوترة قبل إعادة الفتح")
      const later = await laterCycle(Number(cycle.service_id), Number(cycle.period_year), Number(cycle.period_month), cycle.zone_id == null ? null : Number(cycle.zone_id), cycleId)
      if (later) throw new MunicipalityError(laterCycleMessage(later, "إعادة فتح دورة"))
      await sql`UPDATE mun_reading_cycles SET status = 'open', closed_at = NULL, closed_by = NULL WHERE id = ${cycleId}`
    }
  })
}

// ------------------------------------------------------------------
// ورقة القراءة
// ------------------------------------------------------------------

export async function loadCycle(cycleId: number, options: { withAmounts?: boolean } = {}) {
  await ensureReadingTables()
  const cycle = (await sql`
    SELECT c.*, s.name AS service_name, s.unit, z.town, z.neighbourhood FROM mun_reading_cycles c
    JOIN mun_services s ON s.id = c.service_id LEFT JOIN mun_zones z ON z.id = c.zone_id WHERE c.id = ${cycleId}
  `)[0] as any
  if (!cycle) return null
  const rows = await sql`
    SELECT r.*, s.code AS subscription_code, s.status AS subscription_status, s.legacy_ref, cz.name AS citizen_name, cz.phone,
      m.serial_no AS meter_serial, t.digits, t.is_net_metering, t.max_monthly_consumption, z.town, z.neighbourhood, p.description AS premise_description
    FROM mun_readings r
    JOIN mun_subscriptions s ON s.id = r.subscription_id
    JOIN mun_citizens cz ON cz.id = s.citizen_id
    JOIN mun_meters m ON m.id = r.meter_id
    JOIN mun_meter_types t ON t.id = m.type_id
    LEFT JOIN mun_zones z ON z.id = s.zone_id
    LEFT JOIN mun_premises p ON p.id = s.premise_id
    WHERE r.cycle_id = ${cycleId}
    ORDER BY z.town NULLS LAST, z.neighbourhood NULLS LAST, r.route_order NULLS LAST, s.code
  `
  let readings = rows as any[]
  if (options.withAmounts) {
    // قيمة تقديرية للاستهلاك بالتعرفة السارية في تاريخ القراءة (الفاتورة الفعلية في المرحلة C)
    const tariffs = await resolveTariffs(readings.map((row) => Number(row.subscription_id)), isoOf(cycle.reading_date))
    readings = readings.map((row) => {
      const tariff = tariffs.get(Number(row.subscription_id))
      const amount = tariff && row.consumption != null ? calculateCharge(tariff.version, num(row.consumption), { months: Number(cycle.months) }).total : null
      return { ...row, tariff_name: tariff?.tariff_name || null, amount }
    })
  }
  return { ...cycle, reading_date: isoOf(cycle.reading_date), rows: readings }
}
const isoOf = (value: unknown) => {
  if (value instanceof Date) return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
  return String(value || "").slice(0, 10)
}

/** معدل الاستهلاك الشهري لاشتراك من آخر N قراءات فعلية (بدون هذه القراءة)، وإلا المعدل المسجل في الاشتراك. */
async function monthlyAverage(subscriptionId: number, excludeReadingId: number, count: number) {
  const row = (await sql`
    SELECT AVG(x.per_month) AS avg, COUNT(*)::int AS n FROM (
      SELECT r.consumption / GREATEST(c.months, 1) AS per_month FROM mun_readings r JOIN mun_reading_cycles c ON c.id = r.cycle_id
      WHERE r.subscription_id = ${subscriptionId} AND r.id <> ${excludeReadingId} AND r.status = 'read' AND r.consumption IS NOT NULL
      ORDER BY r.period_key DESC LIMIT ${count}
    ) x
  `)[0] as any
  if (Number(row?.n) > 0) return round3(num(row.avg))
  const sub = (await sql`SELECT avg_consumption FROM mun_subscriptions WHERE id = ${subscriptionId}`)[0] as any
  return sub?.avg_consumption != null ? num(sub.avg_consumption) : null
}

export type ReadingInput = {
  id: number
  current_reading?: number | string | null
  export_current?: number | string | null
  estimate?: boolean
  estimate_reason?: string
  rollover?: boolean
  reading_date?: string
  notes?: string
  source?: "desk" | "mobile" | "import"
}

export async function saveReading(input: ReadingInput, userId: string, settings?: ReadingSettings) {
  await ensureReadingTables()
  const config = settings || (await getReadingSettings())
  return withTenantTransaction(async () => {
    const row = (await sql`
      SELECT r.*, c.status AS cycle_status, c.months, c.reading_date AS cycle_date, s.status AS subscription_status, s.avg_consumption,
        t.digits, t.is_net_metering, t.max_monthly_consumption, mi.removed_at, mi.install_reading
      FROM mun_readings r JOIN mun_reading_cycles c ON c.id = r.cycle_id JOIN mun_subscriptions s ON s.id = r.subscription_id
      JOIN mun_meters m ON m.id = r.meter_id JOIN mun_meter_types t ON t.id = m.type_id JOIN mun_meter_installs mi ON mi.id = r.install_id
      WHERE r.id = ${input.id} FOR UPDATE OF r
    `)[0] as any
    if (!row) throw new MunicipalityError("سطر القراءة غير موجود")
    if (row.cycle_status !== "open") throw new MunicipalityError("دورة القراءة مغلقة")
    if (row.bill_id) throw new MunicipalityError("صدرت فاتورة على هذه القراءة — لا يمكن تعديلها")
    if (row.removed_at) throw new MunicipalityError("فُكّ هذا العداد بعد توليد الورقة — اضغط «تحديث الورقة» لربط العداد الجديد")
    const later = (await sql`SELECT 1 FROM mun_readings WHERE install_id = ${row.install_id} AND period_key > ${row.period_key} AND current_reading IS NOT NULL LIMIT 1`)[0]
    if (later) throw new MunicipalityError("يوجد قراءة لاحقة لنفس العداد — عدّلها من دورتها الأحدث")
    // السابقة تُعاد من آخر قراءة فعلية لنفس التركيب (قد تكون الدورة السابقة قُرئت بعد توليد هذه الورقة)
    const prevRow = (await sql`
      SELECT current_reading, export_current FROM mun_readings WHERE install_id = ${row.install_id} AND period_key < ${row.period_key} AND current_reading IS NOT NULL
      ORDER BY period_key DESC LIMIT 1
    `)[0] as any
    const prev = prevRow ? num(prevRow.current_reading) : num(row.install_reading)
    const multiplier = num(row.multiplier) || 1
    const months = Math.max(1, Number(row.months) || 1)
    const average = await monthlyAverage(Number(row.subscription_id), Number(row.id), config.average_readings)
    const estimate = Boolean(input.estimate)
    const digits = Number(row.digits) || 6
    const capacity = 10 ** digits
    let current: number
    let rollover = Boolean(input.rollover)
    if (estimate) {
      if (average == null) throw new MunicipalityError("لا يوجد معدل استهلاك لهذا الاشتراك — أدخل القراءة أو سجّل معدل الاستهلاك في الاشتراك")
      const units = round3((average * months - num(row.carry_consumption)) / multiplier)
      current = round3(prev + Math.max(0, units))
      rollover = false
      if (current >= capacity) { current = round3(current - capacity); rollover = true }
    } else {
      if (input.current_reading === "" || input.current_reading == null || !Number.isFinite(Number(input.current_reading))) throw new MunicipalityError("أدخل القراءة الحالية")
      current = round3(Number(input.current_reading))
    }
    if (current < 0) throw new MunicipalityError("القراءة لا يمكن أن تكون سالبة")
    if (String(Math.floor(current)).length > digits) throw new MunicipalityError(`القراءة أكبر من عدد خانات العداد (${digits})`)
    let units = current - prev
    if (units < 0) {
      if (!rollover) throw new MunicipalityError(`القراءة الحالية (${current}) أقل من السابقة (${prev}) — إن دار العداد إلى الصفر فعّل «دوران العداد»`)
      units = capacity - prev + current
    } else if (rollover) {
      rollover = false
    }
    const consumption = round3(units * multiplier + num(row.carry_consumption))
    let exportCurrent: number | null = null
    let exportConsumption: number | null = null
    if (row.is_net_metering && input.export_current !== "" && input.export_current != null) {
      exportCurrent = round3(Number(input.export_current))
      const exportPrev = num(row.export_prev)
      if (!Number.isFinite(exportCurrent) || exportCurrent < exportPrev) throw new MunicipalityError(`قراءة التصدير (${input.export_current}) أقل من السابقة (${exportPrev})`)
      exportConsumption = round3((exportCurrent - exportPrev) * multiplier)
    }
    const flags: string[] = []
    const perMonth = consumption / months
    if (!estimate) {
      if (average != null && average > 0 && perMonth > (average * config.high_pct) / 100) flags.push("high")
      if (average != null && average > 0 && perMonth < (average * config.low_pct) / 100 && consumption > 0) flags.push("low")
      if (consumption === 0 && row.subscription_status === "connected") flags.push("zero")
      if (row.max_monthly_consumption != null && perMonth > num(row.max_monthly_consumption)) flags.push("max")
      if (rollover) flags.push("rollover")
    }
    if (row.subscription_status === "disconnected" && units > 0) flags.push("disconnected_usage")
    const status = estimate ? "estimated" : "read"
    const readingDate = isoDate(input.reading_date) || isoOf(row.cycle_date) || today()
    await sql`
      UPDATE mun_readings SET prev_reading = ${prev}, current_reading = ${current}, consumption = ${consumption}, export_current = ${exportCurrent},
        export_consumption = ${exportConsumption}, status = ${status}, rollover = ${rollover}, flags = ${flags}::text[], review_required = ${flags.length > 0},
        reviewed_by = NULL, reviewed_at = NULL, average_consumption = ${average}, estimate_reason = ${estimate ? String(input.estimate_reason || "").trim().slice(0, 250) || null : null},
        reading_date = ${readingDate}, source = ${input.source || "desk"}, notes = ${String(input.notes || "").trim().slice(0, 250) || null},
        entered_by = ${userId}, entered_at = NOW()
      WHERE id = ${row.id}
    `
    await sql`UPDATE mun_meters SET last_reading = ${current} WHERE id = ${row.meter_id}`
    if (exportCurrent != null) await sql`UPDATE mun_meters SET last_export_reading = ${exportCurrent} WHERE id = ${row.meter_id}`
    return { id: Number(row.id), prev_reading: prev, current_reading: current, consumption, status, flags, review_required: flags.length > 0, average_consumption: average, rollover }
  })
}

/** إرجاع القراءة لغير مقروءة (تصحيح). */
export async function clearReading(readingId: number) {
  await ensureReadingTables()
  return withTenantTransaction(async () => {
    const row = (await sql`
      SELECT r.*, c.status AS cycle_status FROM mun_readings r JOIN mun_reading_cycles c ON c.id = r.cycle_id WHERE r.id = ${readingId} FOR UPDATE OF r
    `)[0] as any
    if (!row) throw new MunicipalityError("سطر القراءة غير موجود")
    if (row.cycle_status !== "open") throw new MunicipalityError("دورة القراءة مغلقة")
    if (row.bill_id) throw new MunicipalityError("صدرت فاتورة على هذه القراءة")
    const later = (await sql`SELECT 1 FROM mun_readings WHERE install_id = ${row.install_id} AND period_key > ${row.period_key} AND current_reading IS NOT NULL LIMIT 1`)[0]
    if (later) throw new MunicipalityError("يوجد قراءة لاحقة لنفس العداد")
    await sql`
      UPDATE mun_readings SET current_reading = NULL, consumption = NULL, export_current = NULL, export_consumption = NULL, status = 'pending', rollover = false,
        flags = '{}', review_required = false, reviewed_by = NULL, reviewed_at = NULL, estimate_reason = NULL, entered_by = NULL, entered_at = NULL
      WHERE id = ${readingId}
    `
    await syncMeterLastReadings([Number(row.meter_id)])
  })
}

/** آخر قراءة للعداد = آخر قراءة فعلية لتركيبه الحالي، وإلا قراءة التركيب. */
async function syncMeterLastReadings(meterIds?: number[]) {
  await sql`
    UPDATE mun_meters m SET last_reading = COALESCE(
      (SELECT r.current_reading FROM mun_readings r WHERE r.install_id = mi.id AND r.current_reading IS NOT NULL ORDER BY r.period_key DESC LIMIT 1), mi.install_reading)
    FROM mun_meter_installs mi
    WHERE mi.meter_id = m.id AND mi.removed_at IS NULL AND (${meterIds ?? null}::int[] IS NULL OR m.id = ANY(${meterIds ?? null}::int[]))
  `
}

export async function approveReadings(ids: number[], userId: string) {
  await ensureReadingTables()
  if (!ids.length) throw new MunicipalityError("حدد القراءات المطلوب اعتمادها")
  const rows = await sql`
    UPDATE mun_readings r SET review_required = false, reviewed_by = ${userId}, reviewed_at = NOW()
    FROM mun_reading_cycles c
    WHERE c.id = r.cycle_id AND c.status = 'open' AND r.id = ANY(${ids}::int[]) AND r.review_required
    RETURNING r.id
  `
  return { approved: (rows as any[]).length }
}

/** تقدير كل العدادات غير المقروءة في الدورة بمعدل استهلاكها. */
export async function estimateUnread(cycleId: number, reason: string, userId: string) {
  await ensureReadingTables()
  const settings = await getReadingSettings()
  const pending = (await sql`SELECT id FROM mun_readings WHERE cycle_id = ${cycleId} AND status = 'pending' ORDER BY id`) as any[]
  const failed: { id: number; message: string }[] = []
  let estimated = 0
  for (const row of pending) {
    try {
      await saveReading({ id: Number(row.id), estimate: true, estimate_reason: reason || "تقدير آلي لعداد غير مقروء", source: "desk" }, userId, settings)
      estimated += 1
    } catch (error) {
      failed.push({ id: Number(row.id), message: error instanceof Error ? error.message : String(error) })
    }
  }
  return { estimated, failed }
}

/** استيراد قراءات (Excel / جهاز قراءة): المفتاح رقم العداد أو رقم الاشتراك. */
export async function importReadings(cycleId: number, lines: { key: string; reading: unknown; export_reading?: unknown; reading_date?: string }[], userId: string) {
  await ensureReadingTables()
  const settings = await getReadingSettings()
  const rows = (await sql`
    SELECT r.id, m.serial_no, s.code, s.legacy_ref FROM mun_readings r JOIN mun_meters m ON m.id = r.meter_id JOIN mun_subscriptions s ON s.id = r.subscription_id
    WHERE r.cycle_id = ${cycleId}
  `) as any[]
  const byKey = new Map<string, number>()
  for (const row of rows) {
    for (const key of [row.serial_no, row.code, row.legacy_ref]) if (key) byKey.set(String(key).trim().toUpperCase(), Number(row.id))
  }
  const results: { line: number; ok: boolean; message: string }[] = []
  for (const [index, line] of lines.entries()) {
    const key = String(line.key ?? "").trim()
    const id = byKey.get(key.toUpperCase())
    try {
      if (!id) throw new MunicipalityError(`«${key}» ليس في ورقة هذه الدورة`)
      const saved = await saveReading({ id, current_reading: line.reading as any, export_current: line.export_reading as any, reading_date: line.reading_date, source: "import" }, userId, settings)
      results.push({ line: index + 2, ok: true, message: `${key}: ${saved.consumption}${saved.flags.length ? ` — ${saved.flags.map((flag) => READING_FLAG_LABEL[flag as ReadingFlag] || flag).join("، ")}` : ""}` })
    } catch (error) {
      results.push({ line: index + 2, ok: false, message: error instanceof Error ? error.message : String(error) })
    }
  }
  return { saved: results.filter((row) => row.ok).length, failed: results.filter((row) => !row.ok).length, results }
}

/** تاريخ قراءات اشتراك (لبطاقة المواطن ورسم الاستهلاك على الفاتورة لاحقاً). */
export async function subscriptionReadings(subscriptionId: number, limit = 24) {
  await ensureReadingTables()
  return sql`
    SELECT r.id, r.period_key, c.period_year, c.period_month, c.months, r.prev_reading, r.current_reading, r.consumption, r.carry_consumption,
      r.export_consumption, r.status, r.flags, r.review_required, r.reading_date, m.serial_no AS meter_serial, r.bill_id
    FROM mun_readings r JOIN mun_reading_cycles c ON c.id = r.cycle_id JOIN mun_meters m ON m.id = r.meter_id
    WHERE r.subscription_id = ${subscriptionId} ORDER BY r.period_key DESC LIMIT ${limit}
  `
}
