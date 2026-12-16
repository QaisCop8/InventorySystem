import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { MunicipalityError } from "@/lib/municipalities"
import { ensureBillingTables } from "@/lib/municipality-billing"
import { num, round3 } from "@/lib/municipality-calc"
import { prepaidUnitsByScope } from "@/lib/municipality-prepaid"

// الشبكة والفاقد (المرحلة F): عدادات رئيسية (عداد مصدر/خزان لمنطقة أو للشبكة كلها) تُقرأ شهرياً،
// والفاقد = الكمية المزوّدة (فرق قراءتي العداد الرئيسي × المعامل) − الاستهلاك المفوتر لاشتراكات المنطقة في الفترة نفسها
// (فواتير مرحّلة فقط؛ التقديرية تُعدّ وتُبيَّن لأنها تشوّه النسبة).

export async function ensureNetworkTables() {
  await ensureBillingTables()
  return runSchemaOnce("lib/municipality-network.ts#ensureNetworkTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS mun_zone_meters (
        id SERIAL PRIMARY KEY,
        service_id INTEGER NOT NULL REFERENCES mun_services(id),
        zone_id INTEGER REFERENCES mun_zones(id),
        serial_no VARCHAR(50) NOT NULL UNIQUE,
        name VARCHAR(120) NOT NULL,
        multiplier NUMERIC(12,4) NOT NULL DEFAULT 1,
        initial_reading NUMERIC(16,3) NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT true,
        notes VARCHAR(250),
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_zone_readings (
        id SERIAL PRIMARY KEY,
        zone_meter_id INTEGER NOT NULL REFERENCES mun_zone_meters(id) ON DELETE CASCADE,
        period_key INTEGER NOT NULL,
        reading NUMERIC(16,3) NOT NULL,
        supplied NUMERIC(16,3) NOT NULL,
        notes VARCHAR(250),
        insert_user TEXT,
        updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
        UNIQUE (zone_meter_id, period_key)
      )
    `
  })
}

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max)

export async function listZoneMeters() {
  await ensureNetworkTables()
  return sql`
    SELECT m.*, sv.name AS service_name, sv.unit, z.town, z.neighbourhood,
      (SELECT r.reading FROM mun_zone_readings r WHERE r.zone_meter_id = m.id ORDER BY r.period_key DESC LIMIT 1) AS last_reading,
      (SELECT r.period_key FROM mun_zone_readings r WHERE r.zone_meter_id = m.id ORDER BY r.period_key DESC LIMIT 1) AS last_period
    FROM mun_zone_meters m JOIN mun_services sv ON sv.id = m.service_id LEFT JOIN mun_zones z ON z.id = m.zone_id
    ORDER BY sv.sort_order, z.town NULLS FIRST, m.name
  `
}

export async function saveZoneMeter(input: any) {
  await ensureNetworkTables()
  const id = Number(input.id) || 0
  const serviceId = Number(input.service_id) || 0
  const serial = text(input.serial_no, 50)
  const name = text(input.name, 120)
  if (!serviceId) throw new MunicipalityError("اختر الخدمة")
  if (!serial) throw new MunicipalityError("أدخل رقم العداد الرئيسي")
  if (!name) throw new MunicipalityError("أدخل اسم العداد الرئيسي")
  const multiplier = num(input.multiplier) > 0 ? num(input.multiplier) : 1
  const values = { zone: Number(input.zone_id) || null, notes: text(input.notes, 250) || null, initial: round3(num(input.initial_reading)), active: input.is_active !== false }
  const [dup] = (await sql`SELECT id FROM mun_zone_meters WHERE serial_no = ${serial} AND id <> ${id}`) as any[]
  if (dup) throw new MunicipalityError(`رقم العداد ${serial} مستخدم لعداد رئيسي آخر`)
  if (id) {
    await sql`UPDATE mun_zone_meters SET service_id = ${serviceId}, zone_id = ${values.zone}, serial_no = ${serial}, name = ${name}, multiplier = ${multiplier},
      initial_reading = ${values.initial}, is_active = ${values.active}, notes = ${values.notes} WHERE id = ${id}`
    return { id }
  }
  const [row] = (await sql`INSERT INTO mun_zone_meters (service_id, zone_id, serial_no, name, multiplier, initial_reading, is_active, notes)
    VALUES (${serviceId}, ${values.zone}, ${serial}, ${name}, ${multiplier}, ${values.initial}, ${values.active}, ${values.notes}) RETURNING id`) as any[]
  return { id: Number(row.id) }
}

export async function deleteZoneMeter(id: number) {
  await ensureNetworkTables()
  const [used] = (await sql`SELECT COUNT(*)::int AS n FROM mun_zone_readings WHERE zone_meter_id = ${id}`) as any[]
  if (Number(used?.n) > 0) throw new MunicipalityError("للعداد الرئيسي قراءات — أوقفه بدل حذفه")
  await sql`DELETE FROM mun_zone_meters WHERE id = ${id}`
}

/** القراءة السابقة لعداد رئيسي قبل فترة: آخر قراءة أقدم، وإلا القراءة الأولية. */
async function previousReading(meter: any, periodKey: number) {
  const [prev] = (await sql`SELECT reading FROM mun_zone_readings WHERE zone_meter_id = ${meter.id} AND period_key < ${periodKey} ORDER BY period_key DESC LIMIT 1`) as any[]
  return prev ? num(prev.reading) : num(meter.initial_reading)
}

/**
 * ورقة الفترة: لكل عداد رئيسي فعّال قراءته السابقة والحالية والمزوّد، والمفوتر لاشتراكات منطقته وخدمته
 * (بلا منطقة = كل اشتراكات الخدمة)، والفاقد ونسبته.
 */
export async function networkPeriod(year: number, month: number) {
  await ensureNetworkTables()
  if (!year || month < 1 || month > 12) throw new MunicipalityError("حدد السنة والشهر")
  const periodKey = year * 100 + month
  const meters = (await sql`
    SELECT m.*, sv.name AS service_name, sv.unit, z.town, z.neighbourhood, r.reading, r.supplied, r.notes AS reading_notes
    FROM mun_zone_meters m JOIN mun_services sv ON sv.id = m.service_id LEFT JOIN mun_zones z ON z.id = m.zone_id
    LEFT JOIN mun_zone_readings r ON r.zone_meter_id = m.id AND r.period_key = ${periodKey}
    WHERE m.is_active OR r.id IS NOT NULL
    ORDER BY sv.sort_order, z.town NULLS FIRST, m.name
  `) as any[]
  const billed = (await sql`
    SELECT s.service_id, s.zone_id, COUNT(*)::int AS bills, COALESCE(SUM(b.consumption), 0) AS consumption,
      COUNT(*) FILTER (WHERE b.estimated)::int AS estimated, COALESCE(SUM(b.consumption) FILTER (WHERE b.estimated), 0) AS estimated_consumption
    FROM mun_bills b JOIN mun_subscriptions s ON s.id = b.subscription_id
    WHERE b.status = 'posted' AND b.period_key = ${periodKey}
    GROUP BY s.service_id, s.zone_id
  `) as any[]
  // عدادات الدفع المسبق: الوحدات المشحونة في الشهر تُعدّ استهلاكاً مفوتراً
  const prepaid = await prepaidUnitsByScope(periodKey)
  const rows = []
  for (const meter of meters) {
    const prev = await previousReading(meter, periodKey)
    const scope = billed.filter((row) => Number(row.service_id) === Number(meter.service_id) && (meter.zone_id == null || Number(row.zone_id) === Number(meter.zone_id)))
    const prepaidScope = prepaid.filter((row: any) => Number(row.service_id) === Number(meter.service_id) && (meter.zone_id == null || Number(row.zone_id) === Number(meter.zone_id)))
    const prepaidUnits = round3(prepaidScope.reduce((sum: number, row: any) => sum + num(row.units), 0))
    const billedQty = round3(scope.reduce((sum, row) => sum + num(row.consumption), 0) + prepaidUnits)
    const supplied = meter.supplied == null ? null : round3(num(meter.supplied))
    const loss = supplied == null ? null : round3(supplied - billedQty)
    rows.push({
      zone_meter_id: Number(meter.id), name: meter.name, serial_no: meter.serial_no, service_name: meter.service_name, unit: meter.unit,
      zone: meter.zone_id == null ? null : [meter.town, meter.neighbourhood].filter(Boolean).join(" — "), multiplier: num(meter.multiplier),
      prev_reading: prev, reading: meter.reading == null ? null : num(meter.reading), supplied, notes: meter.reading_notes || "",
      bills: scope.reduce((sum, row) => sum + Number(row.bills), 0), prepaid_units: prepaidUnits, billed: billedQty,
      estimated: scope.reduce((sum, row) => sum + Number(row.estimated), 0), estimated_consumption: round3(scope.reduce((sum, row) => sum + num(row.estimated_consumption), 0)),
      loss, loss_percent: supplied && supplied > 0 && loss != null ? Math.round((loss / supplied) * 1000) / 10 : null,
    })
  }
  return { period_key: periodKey, rows }
}

/** حفظ قراءات الفترة: المزوّد = (الحالية − السابقة) × المعامل، أو المُدخل يدوياً عند دوران العداد/الاستبدال. */
export async function saveNetworkReadings(year: number, month: number, lines: any[], userId: string) {
  await ensureNetworkTables()
  const periodKey = year * 100 + month
  if (!year || month < 1 || month > 12) throw new MunicipalityError("حدد السنة والشهر")
  return withTenantTransaction(async () => {
    let saved = 0
    for (const line of Array.isArray(lines) ? lines : []) {
      const meterId = Number(line.zone_meter_id) || 0
      const [meter] = (await sql`SELECT * FROM mun_zone_meters WHERE id = ${meterId}`) as any[]
      if (!meter) continue
      if (line.reading === null || line.reading === "" || line.reading === undefined) {
        await sql`DELETE FROM mun_zone_readings WHERE zone_meter_id = ${meterId} AND period_key = ${periodKey}`
        continue
      }
      const reading = round3(num(line.reading))
      const prev = await previousReading(meter, periodKey)
      const manual = line.supplied !== null && line.supplied !== undefined && line.supplied !== "" && line.manual_supplied ? round3(num(line.supplied)) : null
      if (manual === null && reading < prev) throw new MunicipalityError(`${meter.name}: القراءة ${reading} أقل من السابقة ${prev} — أدخل الكمية المزوّدة يدوياً (دوران/استبدال العداد)`)
      const [later] = (await sql`SELECT period_key FROM mun_zone_readings WHERE zone_meter_id = ${meterId} AND period_key > ${periodKey} AND reading < ${reading} LIMIT 1`) as any[]
      if (later && manual === null) throw new MunicipalityError(`${meter.name}: القراءة أكبر من قراءة فترة لاحقة (${String(later.period_key).slice(4)}/${String(later.period_key).slice(0, 4)})`)
      const supplied = manual ?? round3((reading - prev) * (num(meter.multiplier) || 1))
      await sql`
        INSERT INTO mun_zone_readings (zone_meter_id, period_key, reading, supplied, notes, insert_user)
        VALUES (${meterId}, ${periodKey}, ${reading}, ${supplied}, ${text(line.notes, 250) || null}, ${userId})
        ON CONFLICT (zone_meter_id, period_key) DO UPDATE SET reading = EXCLUDED.reading, supplied = EXCLUDED.supplied, notes = EXCLUDED.notes,
          insert_user = EXCLUDED.insert_user, updated_at = NOW()
      `
      saved += 1
    }
    return { saved }
  })
}

/** اتجاه الفاقد لآخر 12 فترة (للتقارير ولوحة المؤشرات): لكل فترة المزوّد والمفوتر ونسبة الفاقد. */
export async function lossTrend(serviceId: number | null) {
  await ensureNetworkTables()
  const supplied = (await sql`
    SELECT r.period_key, m.service_id, m.zone_id, SUM(r.supplied) AS supplied
    FROM mun_zone_readings r JOIN mun_zone_meters m ON m.id = r.zone_meter_id
    WHERE (${serviceId}::int IS NULL OR m.service_id = ${serviceId})
    GROUP BY r.period_key, m.service_id, m.zone_id ORDER BY r.period_key DESC LIMIT 400
  `) as any[]
  const keys = [...new Set(supplied.map((row) => Number(row.period_key)))].sort((a, b) => b - a).slice(0, 12)
  const result = []
  for (const key of keys.reverse()) {
    const scopes = supplied.filter((row) => Number(row.period_key) === key)
    let billed = 0
    for (const scope of scopes) {
      const [row] = (await sql`
        SELECT COALESCE(SUM(b.consumption), 0) AS c FROM mun_bills b JOIN mun_subscriptions s ON s.id = b.subscription_id
        WHERE b.status = 'posted' AND b.period_key = ${key} AND s.service_id = ${scope.service_id} AND (${scope.zone_id}::int IS NULL OR s.zone_id = ${scope.zone_id})
      `) as any[]
      billed += num(row?.c)
    }
    const total = round3(scopes.reduce((sum, row) => sum + num(row.supplied), 0))
    result.push({ period_key: key, label: `${String(key).slice(4)}/${String(key).slice(2, 4)}`, supplied: total, billed: round3(billed), loss: round3(total - billed),
      loss_percent: total > 0 ? Math.round(((total - billed) / total) * 1000) / 10 : null })
  }
  return result
}
