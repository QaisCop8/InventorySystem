import { NextResponse, type NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import {
  counterQuantity, ensureFuelTables, FUEL_READING_STATUS, FuelError, fuelErrorStatus, loadReading, loadStation, nextFuelCode,
  fuelAutoSettings, postFuelReadings, previousCounterReading, unpostFuelReading,
} from "@/lib/fuel"

// شفتات المحروقات (2026-11-30): الشفت = قراءة (fuel_readings_tbl.is_shift) تُفتح لبائع على عدادات يختارها،
// القراءة السابقة لكل عداد تثبت عند الفتح، الكوبونات تُفوتر فوراً عند حفظها (شاشة المبيعات)،
// والإغلاق = القراءات الختامية + ترحيل (فاتورة نقدية للباقي: كمية العداد − كل الكوبونات) كـ«الترحيل وإصدار الفواتير».
// GET ?counters=1&station_id=&date=   عدادات المحطة مع القراءة الافتتاحية وهل العداد مشغول بقراءة/شفت مفتوح
// GET ?id=                             الشفت كاملاً (loadReading)
// GET (قائمة) station_id, from, to, status
// POST ?action=open|close|reopen       DELETE ?id= (شفت مفتوح بلا كوبونات)

const id = (value: unknown) => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null }
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const time = (value: unknown) => (/^\d{2}:\d{2}/.test(String(value || "")) ? String(value).slice(0, 5) : null)
const fail = (error: unknown, fallback: string) => {
  if (!(error instanceof FuelError)) console.error("fuel shifts", error)
  return NextResponse.json({ error: error instanceof Error ? error.message : fallback }, { status: fuelErrorStatus(error) })
}

async function stationCounters(stationId: number, date: string) {
  const counters = (await sql`
    SELECT c.id, c.code, c.name, c.product_id, COALESCE(c.warehouse_id, s.warehouse_id) AS warehouse_id, c.max_reading, c.pump_no, c.nozzle_no,
      p.product_name, COALESCE(i.price, 0)::float AS price,
      (SELECT r.code || CASE WHEN r.is_shift THEN ' (شفت ' || COALESCE(sm.name, '') || ')' ELSE '' END
         FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id LEFT JOIN salesmen sm ON sm.id = r.salesman_id
         WHERE l.counter_id = c.id AND r.status = ${FUEL_READING_STATUS.OPEN} AND NOT (r.is_shift AND r.closed_at IS NOT NULL) ORDER BY r.id LIMIT 1) AS busy_in
    FROM fuel_counters_tbl c JOIN fuel_stations_tbl s ON s.id = c.station_id
    LEFT JOIN products p ON p.id = c.product_id
    LEFT JOIN fuel_item_prices_v i ON i.station_id = c.station_id AND i.product_id = c.product_id
    WHERE c.station_id = ${stationId} AND c.is_active ORDER BY c.sort_order, c.code`) as any[]
  const rows = []
  for (const counter of counters) {
    const previous = await previousCounterReading(Number(counter.id), date, null)
    rows.push({ ...counter, id: Number(counter.id), product_id: Number(counter.product_id), warehouse_id: Number(counter.warehouse_id), max_reading: Number(counter.max_reading || 0), opening_reading: previous.value })
  }
  return rows
}

export async function GET(request: NextRequest) {
  try {
    await ensureFuelTables()
    const shiftAuth = await authorizeTransaction(request, "fuel_shift", "view")
    // شاشة المبيعات تحتاج الشفتات المفتوحة أيضاً
    const auth = shiftAuth.ok ? shiftAuth : await authorizeTransaction(request, "fuel_sale", "view")
    if (!auth.ok) return (shiftAuth as any).response
    const params = request.nextUrl.searchParams
    if (params.get("counters") === "1") {
      const stationId = id(params.get("station_id"))
      if (!stationId) throw new FuelError("اختر المحطة")
      return NextResponse.json(await stationCounters(stationId, isoDate(params.get("date")) || new Date().toISOString().slice(0, 10)))
    }
    const shiftId = id(params.get("id"))
    if (shiftId) {
      const shift = await loadReading(shiftId)
      if (!shift || !shift.is_shift) throw new FuelError("الشفت غير موجود", 404)
      return NextResponse.json(shift)
    }
    const stationId = id(params.get("station_id"))
    const status = Number(params.get("status")) || 0
    const from = isoDate(params.get("from")) || "1900-01-01", to = isoDate(params.get("to")) || "2999-12-31"
    const rows = await sql`
      SELECT r.id, r.code, to_char(r.reading_date, 'YYYY-MM-DD') AS reading_date, to_char(r.from_time, 'HH24:MI') AS from_time, to_char(r.to_time, 'HH24:MI') AS to_time,
        to_char(r.opened_at, 'YYYY-MM-DD HH24:MI') AS opened_at, to_char(r.closed_at, 'YYYY-MM-DD HH24:MI') AS closed_at,
        r.status, r.note, r.station_id, s.name AS station_name, r.salesman_id, sm.name AS salesman_name,
        (SELECT string_agg(c.name, '، ' ORDER BY l.sort_order) FROM fuel_reading_lines_tbl l JOIN fuel_counters_tbl c ON c.id = l.counter_id WHERE l.reading_id = r.id) AS counters,
        COALESCE((SELECT SUM(quantity) FROM fuel_reading_lines_tbl WHERE reading_id = r.id), 0)::float AS counter_quantity,
        COALESCE((SELECT SUM(amount) FROM fuel_reading_lines_tbl WHERE reading_id = r.id), 0)::float AS counter_amount,
        COALESCE((SELECT SUM(amount) FROM fuel_sales_tbl WHERE reading_id = r.id AND sale_type = 1), 0)::float AS credit_amount,
        COALESCE((SELECT SUM(amount) FROM fuel_sales_tbl WHERE reading_id = r.id AND sale_type = 2), 0)::float AS cash_amount,
        (SELECT COUNT(*)::int FROM fuel_sales_tbl WHERE reading_id = r.id) AS sales_count,
        (SELECT string_agg(vch_code, '، ' ORDER BY id) FROM fuel_posting_invoices_tbl WHERE posting_id = r.posting_id) AS invoices
      FROM fuel_readings_tbl r JOIN fuel_stations_tbl s ON s.id = r.station_id LEFT JOIN salesmen sm ON sm.id = r.salesman_id
      WHERE r.is_shift AND (${stationId || 0} = 0 OR r.station_id = ${stationId || 0}) AND (${status} = 0 OR r.status = ${status})
        AND r.reading_date BETWEEN ${from}::date AND ${to}::date AND r.branch_id = ANY(${auth.branchIds}::int[])
      ORDER BY r.status, r.reading_date DESC, r.id DESC LIMIT 500`
    return NextResponse.json(rows)
  } catch (error) { return fail(error, "تعذر تحميل الشفتات") }
}

async function openShift(request: NextRequest, data: any) {
  const stationId = id(data.station_id)
  if (!stationId) throw new FuelError("اختر المحطة")
  const station = await loadStation(stationId)
  if (!station || !station.is_active) throw new FuelError("المحطة غير موجودة أو موقوفة")
  const auth = await authorizeTransaction(request, "fuel_shift", "create", Number(station.branch_id))
  if (!auth.ok) return auth.response
  const salesmanId = id(data.salesman_id)
  if (!salesmanId) throw new FuelError("اختر البائع / المندوب")
  const counterIds = [...new Set((Array.isArray(data.counter_ids) ? data.counter_ids : []).map((value: unknown) => id(value)).filter(Boolean))] as number[]
  if (!counterIds.length) throw new FuelError("اختر عداداً واحداً على الأقل للشفت")
  const date = isoDate(data.date) || new Date().toISOString().slice(0, 10)
  const fromTime = time(data.time)

  return withTenantTransaction(async () => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('fuel-shift-open'), ${stationId})`
    const counters = (await sql`
      SELECT c.*, COALESCE(c.warehouse_id, s.warehouse_id) AS effective_warehouse_id, COALESCE(i.price, 0) AS price
      FROM fuel_counters_tbl c JOIN fuel_stations_tbl s ON s.id = c.station_id
      LEFT JOIN fuel_item_prices_v i ON i.station_id = c.station_id AND i.product_id = c.product_id
      WHERE c.id = ANY(${counterIds}::int[]) AND c.station_id = ${stationId} AND c.is_active`) as any[]
    if (counters.length !== counterIds.length) throw new FuelError("بعض العدادات لا تتبع المحطة أو موقوفة")
    // العداد لا يعمل عليه شفتان/قراءتان مفتوحتان معاً
    const busy = (await sql`
      SELECT DISTINCT c.name, r.code FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id JOIN fuel_counters_tbl c ON c.id = l.counter_id
      WHERE l.counter_id = ANY(${counterIds}::int[]) AND r.status = ${FUEL_READING_STATUS.OPEN} AND NOT (r.is_shift AND r.closed_at IS NOT NULL)`) as any[]
    if (busy.length) throw new FuelError(`عدادات مشغولة بشفت/قراءة مفتوحة — أغلقها أولاً: ${busy.map((row) => `${row.name} (${row.code})`).join("، ")}`)
    const salesmanShift = ((await sql`SELECT code FROM fuel_readings_tbl WHERE is_shift AND status = ${FUEL_READING_STATUS.OPEN} AND closed_at IS NULL AND salesman_id = ${salesmanId} LIMIT 1`) as any[])[0]
    if (salesmanShift) throw new FuelError(`للبائع شفت مفتوح (${salesmanShift.code}) — أغلقه أولاً`)

    const code = await nextFuelCode("fuel_readings_tbl")
    const period = Number(((await sql`SELECT COALESCE(MAX(period), 0) + 1 AS period FROM fuel_readings_tbl WHERE station_id = ${stationId} AND reading_date = ${date}::date AND status <> 3`) as any[])[0]?.period) || 1
    const shiftId = Number(((await sql`
      INSERT INTO fuel_readings_tbl (code, station_id, branch_id, reading_date, period, salesman_id, from_time, note, created_by, is_shift, opened_at)
      VALUES (${code}, ${stationId}, ${Number(station.branch_id)}, ${date}::date, ${period}, ${salesmanId}, ${fromTime}, ${String(data.note || "").trim().slice(0, 1000) || null}, ${auth.userId}, TRUE, CURRENT_TIMESTAMP)
      RETURNING id`) as any[])[0].id)
    for (const [index, counterId] of counterIds.entries()) {
      const counter = counters.find((row) => Number(row.id) === counterId)
      const previous = await previousCounterReading(counterId, date, shiftId)
      await sql`
        INSERT INTO fuel_reading_lines_tbl (reading_id, counter_id, product_id, warehouse_id, previous_reading, current_reading, rolled_over, quantity, price, amount, salesman_id, sort_order)
        VALUES (${shiftId}, ${counterId}, ${Number(counter.product_id)}, ${Number(counter.effective_warehouse_id)}, ${previous.value}, NULL, FALSE, 0, ${Number(counter.price || 0)}, 0, ${salesmanId}, ${index})`
    }
    return NextResponse.json(await loadReading(shiftId))
  })
}

/** إغلاق الشفت: القراءات الختامية (الفارغة = لم يعمل العداد ⇐ كمية صفر) ثم ترحيله — الكوبونات المفوترة لا تُفوتر ثانية */
async function closeShift(request: NextRequest, data: any) {
  const shiftId = id(data.id)
  const head = ((await sql`SELECT branch_id FROM fuel_readings_tbl WHERE id = ${shiftId || 0} AND is_shift`) as any[])[0]
  if (!head) throw new FuelError("الشفت غير موجود", 404)
  const auth = await authorizeTransaction(request, "fuel_shift", "post", Number(head.branch_id))
  if (!auth.ok) return auth.response
  const input = new Map<number, any>((Array.isArray(data.lines) ? data.lines : []).map((line: any) => [Number(line.counter_id), line]))

  return withTenantTransaction(async () => {
    const shift = ((await sql`SELECT status, closed_at FROM fuel_readings_tbl WHERE id = ${shiftId} FOR UPDATE`) as any[])[0]
    if (Number(shift.status) !== FUEL_READING_STATUS.OPEN || shift.closed_at) throw new FuelError("الشفت مغلق مسبقاً — حدّث الشاشة")
    const lines = (await sql`
      SELECT l.*, c.name AS counter_name, c.max_reading, i.price AS station_price
      FROM fuel_reading_lines_tbl l JOIN fuel_counters_tbl c ON c.id = l.counter_id JOIN fuel_readings_tbl r ON r.id = l.reading_id
      LEFT JOIN fuel_item_prices_v i ON i.station_id = r.station_id AND i.product_id = l.product_id AND i.is_active
      WHERE l.reading_id = ${shiftId}`) as any[]
    for (const line of lines) {
      const entry = input.get(Number(line.counter_id)) || {}
      const raw = entry.current_reading
      const previous = Number(line.previous_reading)
      const current = raw === null || raw === undefined || raw === "" ? previous : Number(raw)
      if (!(Number.isFinite(current) && current >= 0)) throw new FuelError(`القراءة الختامية غير صالحة للعداد ${line.counter_name}`)
      const maxReading = Number(line.max_reading || 0)
      if (maxReading > 0 && current > maxReading) throw new FuelError(`القراءة الختامية للعداد ${line.counter_name} أكبر من حده الأعلى (${maxReading})`)
      let result
      try { result = counterQuantity(previous, current, maxReading, entry.rolled_over === true) } catch (error) { throw new FuelError(`${line.counter_name}: ${error instanceof Error ? error.message : ""}`) }
      // الباقي النقدي بسعر صنف العداد الحالي في المحطة
      const price = Number(line.station_price) > 0 ? Number(line.station_price) : Number(line.price)
      const amount = Math.round(result.quantity * price * 10000) / 10000
      await sql`UPDATE fuel_reading_lines_tbl SET current_reading = ${current}, rolled_over = ${result.rolledOver}, quantity = ${result.quantity}, price = ${price}, amount = ${amount} WHERE id = ${Number(line.id)}`
    }
    await sql`UPDATE fuel_readings_tbl SET to_time = ${time(data.time)}, closed_at = CURRENT_TIMESTAMP, closed_by = ${auth.userId}, updated_at = CURRENT_TIMESTAMP WHERE id = ${shiftId}`
    // إعداد «ترحيل الفواتير تلقائياً عند إغلاق الشفت» موقوف: يبقى الشفت مفتوح الحالة بتاريخ إغلاق (بانتظار الترحيل)
    // ويُرحَّل من «ترحيل الفواتير» — عداداته متاحة لشفت جديد (القراءة الافتتاحية من ختامه)
    if (!(await fuelAutoSettings()).postOnShiftClose) return NextResponse.json({ ok: true, invoices: [], pending_post: true, shift: await loadReading(shiftId!) })
    // الترحيل يتحقق أن كوبونات كل عداد لا تتجاوز كميته ويصدر فاتورة نقدية بالباقي
    const invoices = await postFuelReadings(request, [shiftId!], auth.userId)
    return NextResponse.json({ ok: true, invoices, shift: await loadReading(shiftId!) })
  })
}

/** إعادة فتح شفت مغلق: تُلغى فاتورة الإغلاق (الباقي النقدي) ويعود مفتوحاً — فواتير الكوبونات تبقى */
async function reopenShift(request: NextRequest, data: any) {
  const shiftId = id(data.id)
  const head = ((await sql`SELECT branch_id, reading_date, id FROM fuel_readings_tbl WHERE id = ${shiftId || 0} AND is_shift`) as any[])[0]
  if (!head) throw new FuelError("الشفت غير موجود", 404)
  const auth = await authorizeTransaction(request, "fuel_shift", "post", Number(head.branch_id))
  if (!auth.ok) return auth.response
  return withTenantTransaction(async () => {
    // شفت/قراءة لاحقة على نفس العدادات أخذت قراءتها الافتتاحية من ختام هذا الشفت
    const later = ((await sql`
      SELECT r.code FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id
      WHERE r.status <> 3 AND r.id <> ${shiftId} AND l.counter_id IN (SELECT counter_id FROM fuel_reading_lines_tbl WHERE reading_id = ${shiftId})
        AND (r.reading_date, r.id) > (SELECT reading_date, id FROM fuel_readings_tbl WHERE id = ${shiftId}) LIMIT 1`) as any[])[0]
    if (later) throw new FuelError(`يوجد شفت/قراءة لاحقة لنفس العدادات (${later.code}) — لا يمكن إعادة فتح هذا الشفت`)
    const current = ((await sql`SELECT status FROM fuel_readings_tbl WHERE id = ${shiftId} FOR UPDATE`) as any[])[0]
    // مغلق بانتظار الترحيل: لا فواتير إغلاق — يكفي مسح تاريخ الإغلاق (الختامية تُعاد عند الإغلاق التالي)
    if (Number(current?.status) === FUEL_READING_STATUS.OPEN) await sql`UPDATE fuel_readings_tbl SET closed_at = NULL, closed_by = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ${shiftId}`
    else await unpostFuelReading(request, shiftId!)
    return NextResponse.json({ ok: true, shift: await loadReading(shiftId!) })
  })
}

export async function POST(request: NextRequest) {
  try {
    await ensureFuelTables()
    const action = request.nextUrl.searchParams.get("action")
    const data = await request.json().catch(() => ({}))
    if (action === "close") return await closeShift(request, data)
    if (action === "reopen") return await reopenShift(request, data)
    return await openShift(request, data)
  } catch (error) { return fail(error, "تعذر تنفيذ العملية") }
}

export async function DELETE(request: NextRequest) {
  try {
    await ensureFuelTables()
    const shiftId = id(request.nextUrl.searchParams.get("id"))
    const row = ((await sql`SELECT status, branch_id FROM fuel_readings_tbl WHERE id = ${shiftId || 0} AND is_shift`) as any[])[0]
    if (!row) throw new FuelError("الشفت غير موجود", 404)
    const auth = await authorizeTransaction(request, "fuel_shift", "delete", Number(row.branch_id))
    if (!auth.ok) return auth.response
    if (Number(row.status) !== FUEL_READING_STATUS.OPEN) throw new FuelError("الشفت مغلق — أعد فتحه أولاً")
    const sales = ((await sql`SELECT COUNT(*)::int AS n FROM fuel_sales_tbl WHERE reading_id = ${shiftId}`) as any[])[0]
    if (Number(sales?.n) > 0) throw new FuelError("للشفت كوبونات — احذفها أولاً من شاشة المبيعات (تُلغى فواتيرها) أو أغلق الشفت")
    await sql`DELETE FROM fuel_readings_tbl WHERE id = ${shiftId}`
    return NextResponse.json({ ok: true })
  } catch (error) { return fail(error, "تعذر حذف الشفت") }
}
