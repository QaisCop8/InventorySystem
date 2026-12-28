import { NextResponse, type NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import {
  counterQuantity, ensureFuelTables, FUEL_READING_STATUS, FuelError, fuelErrorStatus, loadReading, loadStation, nextFuelCode,
  postFuelReadings, previousCounterReading, unpostFuelReading,
} from "@/lib/fuel"

// قراءات العدادات (الشامل FuelReadingCount): رأس القراءة (محطة/تاريخ/فترة/من-الى ساعة) + سطر لكل عداد.
// ?new=1&station_id=&date=   قالب قراءة جديدة: عدادات المحطة النشطة مع القراءة السابقة وسعر الصنف في المحطة
// ?id=                        قراءة كاملة (أسطر + مبيعات + فواتير + ملخص)
// ?list=1                     قائمة القراءات للفروع المسموحة
// POST ?action=post|unpost    الترحيل وإصدار الفواتير / إلغاؤه (صلاحية ترحيل قراءات المحروقات)

const id = (value: unknown) => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null }
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const time = (value: unknown) => (/^\d{2}:\d{2}/.test(String(value || "")) ? String(value).slice(0, 5) : null)
const fail = (error: unknown, fallback: string) => {
  if (!(error instanceof FuelError)) console.error("fuel readings", error)
  return NextResponse.json({ error: error instanceof Error ? error.message : fallback }, { status: fuelErrorStatus(error) })
}

async function template(stationId: number, date: string) {
  const counters = (await sql`
    SELECT c.id, c.code, c.name, c.product_id, COALESCE(c.warehouse_id, s.warehouse_id) AS warehouse_id, c.max_reading, c.pump_no, c.nozzle_no,
      p.product_code, p.product_name, w.warehouse_name, COALESCE(i.price, 0) AS price
    FROM fuel_counters_tbl c JOIN fuel_stations_tbl s ON s.id = c.station_id
    LEFT JOIN products p ON p.id = c.product_id
    LEFT JOIN warehouses w ON w.id = COALESCE(c.warehouse_id, s.warehouse_id)
    LEFT JOIN fuel_item_prices_v i ON i.station_id = c.station_id AND i.product_id = c.product_id
    WHERE c.station_id = ${stationId} AND c.is_active
      -- عدادات الشفتات المفتوحة لا تدخل قراءة عادية (تُقرأ عند إغلاق الشفت)
      AND NOT EXISTS (SELECT 1 FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id WHERE l.counter_id = c.id AND r.is_shift AND r.status = ${FUEL_READING_STATUS.OPEN} AND r.closed_at IS NULL)
    ORDER BY c.sort_order, c.code`) as any[]
  const lines = []
  for (const counter of counters) {
    const previous = await previousCounterReading(Number(counter.id), date, null)
    lines.push({
      counter_id: Number(counter.id), counter_code: counter.code, counter_name: counter.name, product_id: Number(counter.product_id),
      product_code: counter.product_code, product_name: counter.product_name, warehouse_id: Number(counter.warehouse_id), warehouse_name: counter.warehouse_name,
      max_reading: Number(counter.max_reading || 0), pump_no: counter.pump_no, nozzle_no: counter.nozzle_no,
      previous_reading: previous.value, previous_locked: previous.locked, previous_from: previous.fromReading,
      current_reading: null, rolled_over: false, quantity: 0, price: Number(counter.price || 0), amount: 0, salesman_id: null,
    })
  }
  const lastPeriod = ((await sql`SELECT MAX(period) AS period FROM fuel_readings_tbl WHERE station_id = ${stationId} AND reading_date = ${date}::date AND status <> 3`) as any[])[0]
  return { code: await nextFuelCode("fuel_readings_tbl"), period: (Number(lastPeriod?.period) || 0) + 1, lines }
}

export async function GET(request: NextRequest) {
  try {
    await ensureFuelTables()
    const params = request.nextUrl.searchParams
    // شاشة مبيعات المحروقات والترحيل تقرأ القراءات أيضاً
    const readingAuth = await authorizeTransaction(request, "fuel_reading", "view")
    const salesAuth = readingAuth.ok ? readingAuth : await authorizeTransaction(request, "fuel_sale", "view")
    const auth = salesAuth.ok ? salesAuth : await authorizeTransaction(request, "fuel_posting", "view")
    if (!auth.ok) return readingAuth.ok ? auth.response : (readingAuth as any).response
    if (params.get("new") === "1") {
      const stationId = id(params.get("station_id"))
      if (!stationId) throw new FuelError("اختر المحطة")
      return NextResponse.json(await template(stationId, isoDate(params.get("date")) || new Date().toISOString().slice(0, 10)))
    }
    const readingId = id(params.get("id"))
    if (readingId) {
      const reading = await loadReading(readingId)
      if (!reading) throw new FuelError("القراءة غير موجودة", 404)
      return NextResponse.json(reading)
    }
    const stationId = id(params.get("station_id"))
    const status = Number(params.get("status")) || 0
    const from = isoDate(params.get("from")) || "1900-01-01", to = isoDate(params.get("to")) || "2999-12-31"
    const rows = await sql`
      SELECT r.id, r.code, to_char(r.reading_date, 'YYYY-MM-DD') AS reading_date, r.period, to_char(r.from_time, 'HH24:MI') AS from_time, to_char(r.to_time, 'HH24:MI') AS to_time,
        r.status, r.note, r.station_id, s.name AS station_name, b.branch_name, r.is_shift, (r.is_shift AND r.closed_at IS NOT NULL) AS shift_closed, sm.name AS salesman_name,
        COALESCE((SELECT SUM(quantity) FROM fuel_reading_lines_tbl WHERE reading_id = r.id), 0)::float AS counter_quantity,
        COALESCE((SELECT SUM(amount) FROM fuel_reading_lines_tbl WHERE reading_id = r.id), 0)::float AS counter_amount,
        COALESCE((SELECT SUM(amount) FROM fuel_sales_tbl WHERE reading_id = r.id AND sale_type = 1), 0)::float AS credit_amount,
        COALESCE((SELECT SUM(amount) FROM fuel_sales_tbl WHERE reading_id = r.id AND sale_type = 3), 0)::float AS check_amount,
        (SELECT COUNT(*)::int FROM fuel_sales_tbl WHERE reading_id = r.id) AS sales_count,
        (SELECT COUNT(*)::int FROM fuel_reading_lines_tbl WHERE reading_id = r.id AND current_reading IS NULL) AS missing_count,
        COALESCE((SELECT string_agg(vch_code, '، ' ORDER BY id) FROM fuel_posting_invoices_tbl WHERE posting_id = r.posting_id), (SELECT string_agg(vch_code, '، ' ORDER BY id) FROM fuel_reading_invoices_tbl WHERE reading_id = r.id)) AS invoices, r.posting_id
      FROM fuel_readings_tbl r JOIN fuel_stations_tbl s ON s.id = r.station_id LEFT JOIN branches b ON b.id = r.branch_id LEFT JOIN salesmen sm ON sm.id = r.salesman_id
      WHERE (${stationId || 0} = 0 OR r.station_id = ${stationId || 0}) AND (${status} = 0 OR r.status = ${status})
        AND r.reading_date BETWEEN ${from}::date AND ${to}::date
        AND r.branch_id = ANY(${auth.branchIds}::int[])
      ORDER BY r.reading_date DESC, r.id DESC LIMIT 500`
    return NextResponse.json(rows)
  } catch (error) { return fail(error, "تعذر تحميل القراءات") }
}

async function saveReading(request: NextRequest, update: boolean) {
  const data = await request.json().catch(() => ({}))
  const stationId = id(data.station_id)
  if (!stationId) throw new FuelError("اختر المحطة")
  const station = await loadStation(stationId)
  if (!station) throw new FuelError("المحطة غير موجودة")
  if (!station.is_active && !update) throw new FuelError("المحطة موقوفة")
  const auth = await authorizeTransaction(request, "fuel_reading", update ? "update" : "create", station.branch_id)
  if (!auth.ok) return auth.response
  const date = isoDate(data.reading_date)
  if (!date) throw new FuelError("تاريخ القراءة مطلوب")
  // رقم القراءة تلقائي ولا يُعدَّل: الجديدة تأخذ الرقم التالي والمعدَّلة تحتفظ برقمها
  const code = update
    ? String(((await sql`SELECT code FROM fuel_readings_tbl WHERE id = ${id(data.id) || 0}`) as any[])[0]?.code || "")
    : await nextFuelCode("fuel_readings_tbl")
  if (!code) throw new FuelError("القراءة غير موجودة", 404)
  const lines = Array.isArray(data.lines) ? data.lines : []
  if (!lines.length) throw new FuelError("لا توجد عدادات في القراءة — عرّف عدادات المحطة أولاً")
  // البائع / المندوب إجباري في القراءة
  if (!id(data.salesman_id)) throw new FuelError("اختر البائع / المندوب")

  return withTenantTransaction(async () => {
    let readingId = update ? id(data.id) : null
    if (update) {
      const current = ((await sql`SELECT status, is_shift FROM fuel_readings_tbl WHERE id = ${readingId || 0} FOR UPDATE`) as any[])[0]
      if (!current) throw new FuelError("القراءة غير موجودة", 404)
      if (current.is_shift) throw new FuelError("هذه القراءة شفت — تُدار وتُغلق من شاشة «الشفتات»")
      if (Number(current.status) !== FUEL_READING_STATUS.OPEN) throw new FuelError("هذه القراءة معتمدة — ألغِ الاعتماد أولاً لتعديلها")
    }
    const duplicate = ((await sql`SELECT id FROM fuel_readings_tbl WHERE code = ${code} AND id <> ${readingId || 0}`) as any[])[0]
    if (duplicate) throw new FuelError("رقم القراءة مستخدم مسبقاً")
    const header = { salesmanId: id(data.salesman_id), period: Math.max(1, Math.trunc(Number(data.period) || 1)), from: time(data.from_time), to: time(data.to_time), note: String(data.note || "").trim().slice(0, 1000) || null }
    if (readingId) {
      await sql`UPDATE fuel_readings_tbl SET code = ${code}, station_id = ${stationId}, branch_id = ${Number(station.branch_id)}, reading_date = ${date}::date, period = ${header.period}, salesman_id = ${header.salesmanId},
        from_time = ${header.from}, to_time = ${header.to}, note = ${header.note}, updated_at = CURRENT_TIMESTAMP WHERE id = ${readingId}`
    } else {
      readingId = Number(((await sql`
        INSERT INTO fuel_readings_tbl (code, station_id, branch_id, reading_date, period, salesman_id, from_time, to_time, note, created_by)
        VALUES (${code}, ${stationId}, ${Number(station.branch_id)}, ${date}::date, ${header.period}, ${header.salesmanId}, ${header.from}, ${header.to}, ${header.note}, ${auth.userId}) RETURNING id`) as any[])[0].id)
    }

    const counterIds = [...new Set(lines.map((line: any) => Number(line.counter_id)).filter((value: number) => value > 0))] as number[]
    if (counterIds.length !== lines.length) throw new FuelError("عداد مكرر أو غير صالح في القراءة")
    // عداد في شفت مفتوح يُقرأ عند إغلاق الشفت — قراءة عادية عليه تكسر القراءة الافتتاحية/الختامية للشفت
    const inShift = (await sql`
      SELECT DISTINCT c.name, r.code FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id JOIN fuel_counters_tbl c ON c.id = l.counter_id
      WHERE l.counter_id = ANY(${counterIds}::int[]) AND r.is_shift AND r.status = ${FUEL_READING_STATUS.OPEN} AND r.closed_at IS NULL AND r.id <> ${readingId}`) as any[]
    if (inShift.length) throw new FuelError(`عدادات في شفت مفتوح — تُقرأ عند إغلاق الشفت من شاشة «الشفتات»: ${inShift.map((row) => `${row.name} (شفت ${row.code})`).join("، ")}`)
    const counters = new Map<number, any>(((await sql`
      SELECT c.*, COALESCE(c.warehouse_id, s.warehouse_id) AS effective_warehouse_id FROM fuel_counters_tbl c JOIN fuel_stations_tbl s ON s.id = c.station_id
      WHERE c.id = ANY(${counterIds}::int[])`) as any[]).map((row) => [Number(row.id), row]))
    // العداد في قراءة لاحقة: تعديل قراءته الحالية يكسر «السابقة» في القراءة التالية
    const laterRows = (await sql`
      SELECT l.counter_id, l.previous_reading, r.code FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id
      WHERE l.counter_id = ANY(${counterIds}::int[]) AND r.status <> 3 AND r.id <> ${readingId}
        AND (r.reading_date > ${date}::date OR (r.reading_date = ${date}::date AND r.id > ${readingId}))
      ORDER BY r.reading_date, r.id`) as any[]

    const existing = new Map<number, any>(((await sql`SELECT * FROM fuel_reading_lines_tbl WHERE reading_id = ${readingId}`) as any[]).map((row) => [Number(row.counter_id), row]))
    await sql`DELETE FROM fuel_reading_lines_tbl WHERE reading_id = ${readingId} AND NOT (counter_id = ANY(${counterIds}::int[]))`
    for (const [index, line] of lines.entries()) {
      const counterId = Number(line.counter_id)
      const counter = counters.get(counterId)
      if (!counter || Number(counter.station_id) !== stationId) throw new FuelError("العداد لا يتبع هذه المحطة")
      const previousInfo = await previousCounterReading(counterId, date, readingId)
      // أول قراءة للعداد: يُسمح بتعديل السابقة (كالشامل)، وإلا فهي آخر قراءة حالية للعداد
      const previous = previousInfo.locked ? previousInfo.value : Math.max(0, Number(line.previous_reading ?? previousInfo.value) || 0)
      const currentRaw = line.current_reading
      const current = currentRaw === null || currentRaw === undefined || currentRaw === "" ? null : Number(currentRaw)
      if (current != null && !(Number.isFinite(current) && current >= 0)) throw new FuelError(`القراءة الحالية غير صالحة للعداد ${counter.name}`)
      // حد 15 رقماً للقراءة السابقة والحالية (كما في شاشة القراءات)
      if (!previousInfo.locked && String(line.previous_reading ?? "").replace(/[^0-9]/g, "").length > 15) throw new FuelError(`القراءة السابقة للعداد ${counter.name} أطول من 15 رقماً`)
      if (current != null && String(currentRaw).replace(/[^0-9]/g, "").length > 15) throw new FuelError(`القراءة الحالية للعداد ${counter.name} أطول من 15 رقماً`)
      const maxReading = Number(counter.max_reading || 0)
      if (current != null && maxReading > 0 && current > maxReading) throw new FuelError(`لا يجوز أن تكون القراءة الحالية أكبر من الحد الأعلى للعداد ${counter.name} (${maxReading})`)
      const { quantity, rolledOver } = counterQuantity(previous, current, maxReading, line.rolled_over === true)
      const later = laterRows.find((row) => Number(row.counter_id) === counterId)
      const old = existing.get(counterId)
      if (later && old && Number(old.current_reading) !== Number(current)) throw new FuelError(`العداد ${counter.name} له قراءة لاحقة (${later.code}) — لا يمكن تغيير قراءته الحالية`)
      const price = Math.max(0, Number(line.price) || 0)
      const amount = Math.round(quantity * price * 10000) / 10000
      // البائع من رأس القراءة لكل العدادات
      const salesmanId = header.salesmanId
      await sql`
        INSERT INTO fuel_reading_lines_tbl (reading_id, counter_id, product_id, warehouse_id, previous_reading, current_reading, rolled_over, quantity, price, amount, salesman_id, sort_order)
        VALUES (${readingId}, ${counterId}, ${Number(counter.product_id)}, ${Number(counter.effective_warehouse_id)}, ${previous}, ${current}, ${rolledOver}, ${quantity}, ${price}, ${amount}, ${salesmanId}, ${index})
        ON CONFLICT (reading_id, counter_id) DO UPDATE SET product_id = EXCLUDED.product_id, warehouse_id = EXCLUDED.warehouse_id, previous_reading = EXCLUDED.previous_reading,
          current_reading = EXCLUDED.current_reading, rolled_over = EXCLUDED.rolled_over, quantity = EXCLUDED.quantity, price = EXCLUDED.price, amount = EXCLUDED.amount,
          salesman_id = EXCLUDED.salesman_id, sort_order = EXCLUDED.sort_order`
    }
    // مبيعات القراءة تتبع بائع الرأس
    await sql`UPDATE fuel_sales_tbl SET salesman_id = ${header.salesmanId} WHERE reading_id = ${readingId}`
    // تخفيض القراءة الحالية تحت مجموع المبيعات المسجّلة على العداد
    const over = ((await sql`
      SELECT c.name, l.quantity, SUM(f.quantity) AS sold FROM fuel_sales_tbl f
      JOIN fuel_reading_lines_tbl l ON l.reading_id = f.reading_id AND l.counter_id = f.counter_id JOIN fuel_counters_tbl c ON c.id = f.counter_id
      WHERE f.reading_id = ${readingId} GROUP BY c.name, l.quantity, l.current_reading
      HAVING l.current_reading IS NULL OR SUM(f.quantity) > l.quantity + 0.0005 LIMIT 1`) as any[])[0]
    if (over) throw new FuelError(`مبيعات العداد ${over.name} (${Number(over.sold)}) أكبر من كمية قراءته (${Number(over.quantity)}) — عدّل القراءة أو المبيعات`)
    // مبيعات على عداد حُذف من القراءة
    const orphan = ((await sql`SELECT COUNT(*)::int AS n FROM fuel_sales_tbl WHERE reading_id = ${readingId} AND counter_id IS NOT NULL AND NOT (counter_id = ANY(${counterIds}::int[]))`) as any[])[0]
    if (Number(orphan?.n) > 0) throw new FuelError("توجد مبيعات على عداد حُذف من القراءة — احذف المبيعات أولاً")
    return NextResponse.json(await loadReading(readingId!))
  })
}

// ترحيل دفعة: كل القراءات المفتوحة الظاهرة حسب الفلاتر (ids) — فاتورة نقدية لكل محطة + فاتورة لكل زبون ذمم.
// إلغاء الترحيل لقراءة يُلغي دفعتها كاملة (الفواتير مشتركة بين قراءاتها).
async function postAction(request: NextRequest, action: "post" | "unpost") {
  const data = await request.json().catch(() => ({}))
  const ids = [...new Set((Array.isArray(data.ids) ? data.ids : [data.id]).map((value: unknown) => id(value)).filter(Boolean))] as number[]
  if (!ids.length) throw new FuelError(action === "post" ? "لا توجد قراءات مفتوحة للاعتماد ضمن الفلاتر المحددة" : "القراءة مطلوبة")
  // الشفت يُرحَّل بإغلاقه من شاشة الشفتات — لا يدخل الترحيل الدفعي
  if (action === "post") {
    // شفت مغلق «بانتظار الترحيل» (إعداد الترحيل التلقائي عند الإغلاق موقوف) يُرحَّل من هنا؛ المفتوح لا
    const shifts = (await sql`SELECT code FROM fuel_readings_tbl WHERE id = ANY(${ids}::int[]) AND is_shift AND closed_at IS NULL`) as any[]
    if (shifts.length) throw new FuelError(`شفتات مفتوحة لا تُعتمد من هنا — أغلقها من شاشة «الشفتات»: ${shifts.map((row) => row.code).join("، ")}`)
  }
  const rows = (await sql`SELECT DISTINCT branch_id FROM fuel_readings_tbl WHERE id = ANY(${ids}::int[])`) as any[]
  if (!rows.length) throw new FuelError("القراءة غير موجودة", 404)
  let userId = ""
  for (const row of rows) {
    const auth = await authorizeTransaction(request, "fuel_posting", "post", Number(row.branch_id))
    if (!auth.ok) return auth.response
    userId = auth.userId
  }
  return withTenantTransaction(async () => {
    if (action === "post") {
      const invoices = await postFuelReadings(request, ids, userId)
      return NextResponse.json({ ok: true, invoices, reading: ids.length === 1 ? await loadReading(ids[0]) : null })
    }
    const reopened = await unpostFuelReading(request, ids[0])
    return NextResponse.json({ ok: true, reopened, reading: await loadReading(ids[0]) })
  })
}

export async function POST(request: NextRequest) {
  try {
    await ensureFuelTables()
    const action = request.nextUrl.searchParams.get("action")
    if (action === "post" || action === "unpost") return await postAction(request, action)
    return await saveReading(request, false)
  } catch (error) { return fail(error, "تعذر حفظ القراءة") }
}

export async function PUT(request: NextRequest) {
  try { await ensureFuelTables(); return await saveReading(request, true) } catch (error) { return fail(error, "تعذر حفظ القراءة") }
}

export async function DELETE(request: NextRequest) {
  try {
    await ensureFuelTables()
    const readingId = id(request.nextUrl.searchParams.get("id"))
    const row = ((await sql`SELECT status, branch_id, reading_date, id, is_shift FROM fuel_readings_tbl WHERE id = ${readingId || 0}`) as any[])[0]
    if (!row) throw new FuelError("القراءة غير موجودة", 404)
    const auth = await authorizeTransaction(request, "fuel_reading", "delete", Number(row.branch_id))
    if (!auth.ok) return auth.response
    if (Number(row.status) !== FUEL_READING_STATUS.OPEN) throw new FuelError("القراءة معتمدة — ألغِ الاعتماد أولاً")
    const later = ((await sql`
      SELECT r.code FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id
      WHERE r.status <> 3 AND r.id <> ${readingId} AND l.counter_id IN (SELECT counter_id FROM fuel_reading_lines_tbl WHERE reading_id = ${readingId})
        AND (r.reading_date, r.id) > (SELECT reading_date, id FROM fuel_readings_tbl WHERE id = ${readingId}) LIMIT 1`) as any[])[0]
    if (later) throw new FuelError(`توجد قراءة لاحقة لنفس العدادات (${later.code}) — احذفها أولاً`)
    // شفت بكوبونات مفوترة: احذف الكوبونات أولاً (يلغي فواتيرها) — الحذف المتسلسل يترك الفواتير بلا كوبون
    if (row.is_shift) {
      const invoiced = ((await sql`SELECT COUNT(*)::int AS n FROM fuel_sales_tbl WHERE reading_id = ${readingId} AND voucher_id IS NOT NULL`) as any[])[0]
      if (Number(invoiced?.n) > 0) throw new FuelError("للشفت كوبونات مفوترة — احذف الكوبونات أولاً من شاشة المبيعات (تُلغى فواتيرها)")
    }
    await sql`DELETE FROM fuel_readings_tbl WHERE id = ${readingId}`
    return NextResponse.json({ ok: true })
  } catch (error) { return fail(error, "تعذر حذف القراءة") }
}
