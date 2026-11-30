import { NextResponse, type NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import type { TransactionFamily } from "@/lib/transaction-permission-definitions"
import { ensureFuelTables, FuelError, fuelErrorStatus, nextFuelCode } from "@/lib/fuel"

// ملفات بند المحروقات: المحطات، أصناف المحروقات (سعر كل صنف في المحطة)، العدادات، سيارات الزبائن.
// resource = stations | items | counters | cars — كل ملف صلاحية مستقلة (lib/transaction-permission-definitions.ts).
const RESOURCES = {
  stations: "fuel_station",
  items: "fuel_item",
  counters: "fuel_counter",
  cars: "fuel_customer_car",
} as const satisfies Record<string, TransactionFamily>
type Resource = keyof typeof RESOURCES

const text = (value: unknown, max = 200) => String(value ?? "").trim().slice(0, max)
const id = (value: unknown) => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null }
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }
const resourceOf = (request: NextRequest) => {
  const value = request.nextUrl.searchParams.get("resource") || ""
  if (!(value in RESOURCES)) throw new FuelError("نوع الملف غير صالح")
  return value as Resource
}

async function userBranches(userId: string) {
  const [branches, memberships] = await Promise.all([
    sql`SELECT id, branch_code AS code, branch_name AS name FROM branches WHERE NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false) AND COALESCE(status, 1) <> 3 ORDER BY id`,
    sql`SELECT branch_id FROM user_branches WHERE user_id::text = ${String(userId)}`,
  ])
  const allowed = new Set(memberships.map((row: any) => Number(row.branch_id)))
  return (memberships.length ? branches.filter((row: any) => allowed.has(Number(row.id))) : branches) as any[]
}

/** قوائم الاختيار لشاشات المحروقات (الحسابات تُختار بمكوّن الحسابات نفسه فتخضع لصلاحيات الحسابات) */
async function meta(userId: string) {
  const [branches, warehouses, books, salesmen, products, stations, counters, costCenters, stationItems] = await Promise.all([
    userBranches(userId),
    sql`SELECT id, warehouse_code AS code, warehouse_name AS name FROM warehouses WHERE COALESCE(status, 1) <> 3 ORDER BY warehouse_name`,
    sql`SELECT id, name FROM voucher_books_tbl ORDER BY name`,
    sql`SELECT id, code, name FROM salesmen WHERE COALESCE(is_active, true) ORDER BY name`,
    sql`SELECT p.id, p.product_code AS code, p.product_name AS name, u.unit_name FROM products p LEFT JOIN units u ON u.id = p.measurment_unit
        WHERE COALESCE(p.type, 1) = 1 AND COALESCE(p.deleted, false) = false AND COALESCE(p.status, 1) <> 3 ORDER BY p.product_name`,
    sql`SELECT s.id, s.code, s.name, s.branch_id, s.warehouse_id, s.is_active FROM fuel_stations_tbl s ORDER BY s.code`,
    sql`SELECT c.id, c.code, c.name, c.station_id, c.product_id, c.warehouse_id, c.max_reading, c.is_active, p.product_name FROM fuel_counters_tbl c LEFT JOIN products p ON p.id = c.product_id ORDER BY c.station_id, c.sort_order, c.code`,
    sql`SELECT id, name FROM cost_centers WHERE COALESCE(status, 1) <> 3 ORDER BY name`,
    // سعر الصنف في المحطة، وإن كان صفراً فسعر الصنف الافتراضي (فئة السعر 1 بالوحدة الرئيسية)
    sql`SELECT i.station_id, i.product_id AS id, COALESCE(NULLIF(i.price, 0), (
          SELECT pp.price FROM product_prices pp LEFT JOIN product_units pu ON pu.product_id = pp.product_id AND pu.unit_id = pp.unit_id
          WHERE pp.product_id = i.product_id AND pp.price_category_id = 1 AND pp.price > 0
          ORDER BY (pp.unit_id = p.measurment_unit) DESC, (COALESCE(pu.to_main_qnty, 1) = 1) DESC, pp.id LIMIT 1), 0)::float AS price, i.price::float AS station_price, p.product_code AS code, p.product_name AS name
        FROM fuel_station_items_tbl i JOIN products p ON p.id = i.product_id WHERE i.is_active ORDER BY p.product_name`,
  ])
  return { branches, warehouses, books, salesmen, products, stations, counters, costCenters, stationItems }
}

async function list(resource: Resource) {
  switch (resource) {
    case "stations":
      return sql`
        SELECT s.*, b.branch_name, w.warehouse_name, vb.name AS sales_book_name, ca.code AS cash_account_code, ca.name AS cash_account_name,
          (SELECT COUNT(*)::int FROM fuel_counters_tbl c WHERE c.station_id = s.id) AS counters_count
        FROM fuel_stations_tbl s
        LEFT JOIN branches b ON b.id = s.branch_id LEFT JOIN warehouses w ON w.id = s.warehouse_id
        LEFT JOIN voucher_books_tbl vb ON vb.id = s.sales_book_id LEFT JOIN account_tbl ca ON ca.id = s.cash_account_id
        ORDER BY s.code`
    case "items":
      return sql`
        SELECT i.*, s.name AS station_name, s.code AS station_code, p.product_code, p.product_name, u.unit_name
        FROM fuel_station_items_tbl i JOIN fuel_stations_tbl s ON s.id = i.station_id
        LEFT JOIN products p ON p.id = i.product_id LEFT JOIN units u ON u.id = p.measurment_unit
        ORDER BY s.code, p.product_name`
    case "counters":
      return sql`
        SELECT c.*, s.name AS station_name, p.product_code, p.product_name, COALESCE(w.warehouse_name, sw.warehouse_name) AS warehouse_name,
          (SELECT l.current_reading FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id
            WHERE l.counter_id = c.id AND r.status <> 3 AND l.current_reading IS NOT NULL ORDER BY r.reading_date DESC, r.id DESC LIMIT 1) AS last_reading
        FROM fuel_counters_tbl c JOIN fuel_stations_tbl s ON s.id = c.station_id
        LEFT JOIN products p ON p.id = c.product_id LEFT JOIN warehouses w ON w.id = c.warehouse_id LEFT JOIN warehouses sw ON sw.id = s.warehouse_id
        ORDER BY s.code, c.sort_order, c.code`
    case "cars":
      return sql`
        SELECT car.*, a.code AS account_code, a.name AS account_name, p.product_name
        FROM fuel_customer_cars_tbl car LEFT JOIN account_tbl a ON a.id = car.account_id LEFT JOIN products p ON p.id = car.product_id
        ORDER BY a.name, car.car_no`
  }
}

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureFuelTables()
    const params = request.nextUrl.searchParams
    if (params.get("meta") === "1") return NextResponse.json(await meta(String(user.user_id)))
    const resource = resourceOf(request)
    if (params.get("next-code") === "1") return NextResponse.json({ code: await nextFuelCode(resource === "counters" ? "fuel_counters_tbl" : "fuel_stations_tbl") })
    const auth = await authorizeTransaction(request, RESOURCES[resource], "access")
    if (!auth.ok) return auth.response
    return NextResponse.json(await list(resource))
  } catch (error) {
    console.error("fuel definitions GET", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر التحميل" }, { status: fuelErrorStatus(error) })
  }
}

async function exists(table: string, value: number | null) {
  if (!value) return false
  return Boolean(((await sql.unsafe(`SELECT 1 FROM ${table} WHERE id = $1 LIMIT 1`, [value])) as any[])[0])
}

async function saveStation(data: any, recordId: number | null, userId: string) {
  const code = text(data.code, 20), name = text(data.name, 120)
  if (!code || !name) throw new FuelError("رقم المحطة واسمها مطلوبان")
  const branchId = id(data.branch_id), warehouseId = id(data.warehouse_id)
  if (!branchId || !(await userBranches(userId)).some((row) => Number(row.id) === branchId)) throw new FuelError("الفرع مطلوب أو غير مسموح لك")
  if (!(await exists("warehouses", warehouseId))) throw new FuelError("المستودع مطلوب")
  const bookId = id(data.sales_book_id)
  if (bookId) {
    const other = ((await sql`SELECT code FROM fuel_stations_tbl WHERE sales_book_id = ${bookId} AND id <> ${recordId || 0} LIMIT 1`) as any[])[0]
    if (other) throw new FuelError(`يوجد محطة معرفة لنفس دفتر السندات (${other.code})`)
  }
  const duplicate = ((await sql`SELECT id FROM fuel_stations_tbl WHERE code = ${code} AND id <> ${recordId || 0}`) as any[])[0]
  if (duplicate) throw new FuelError("رقم المحطة مستخدم مسبقاً")
  const v = {
    code, name, nameEn: text(data.name_en, 120) || null, branchId, warehouseId,
    cash: id(data.cash_account_id), tax: id(data.tax_account_id), cost: id(data.cost_center_id), book: bookId,
    vat: data.prices_include_vat !== false, address: text(data.address) || null, manager: text(data.manager, 120) || null,
    phone: text(data.phone, 40) || null, fax: text(data.fax, 40) || null, note: text(data.note, 1000) || null, active: data.is_active !== false,
  }
  const rows = recordId
    ? await sql`UPDATE fuel_stations_tbl SET code = ${v.code}, name = ${v.name}, name_en = ${v.nameEn}, branch_id = ${v.branchId}, warehouse_id = ${v.warehouseId},
        cash_account_id = ${v.cash}, tax_account_id = ${v.tax}, cost_center_id = ${v.cost}, sales_book_id = ${v.book}, prices_include_vat = ${v.vat},
        address = ${v.address}, manager = ${v.manager}, phone = ${v.phone}, fax = ${v.fax}, note = ${v.note}, is_active = ${v.active}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${recordId} RETURNING id`
    : await sql`INSERT INTO fuel_stations_tbl (code, name, name_en, branch_id, warehouse_id, cash_account_id, tax_account_id, cost_center_id, sales_book_id, prices_include_vat, address, manager, phone, fax, note, is_active)
        VALUES (${v.code}, ${v.name}, ${v.nameEn}, ${v.branchId}, ${v.warehouseId}, ${v.cash}, ${v.tax}, ${v.cost}, ${v.book}, ${v.vat}, ${v.address}, ${v.manager}, ${v.phone}, ${v.fax}, ${v.note}, ${v.active}) RETURNING id`
  return rows
}

async function saveItem(data: any, recordId: number | null) {
  const stationId = id(data.station_id), productId = id(data.product_id)
  if (!(await exists("fuel_stations_tbl", stationId))) throw new FuelError("المحطة مطلوبة")
  if (!(await exists("products", productId))) throw new FuelError("الصنف مطلوب")
  const duplicate = ((await sql`SELECT id FROM fuel_station_items_tbl WHERE station_id = ${stationId} AND product_id = ${productId} AND id <> ${recordId || 0}`) as any[])[0]
  if (duplicate) throw new FuelError("الصنف معرّف مسبقاً لهذه المحطة")
  const price = Math.max(0, num(data.price)), active = data.is_active !== false
  return recordId
    ? sql`UPDATE fuel_station_items_tbl SET station_id = ${stationId}, product_id = ${productId}, price = ${price}, is_active = ${active}, updated_at = CURRENT_TIMESTAMP WHERE id = ${recordId} RETURNING id`
    : sql`INSERT INTO fuel_station_items_tbl (station_id, product_id, price, is_active) VALUES (${stationId}, ${productId}, ${price}, ${active}) RETURNING id`
}

async function saveCounter(data: any, recordId: number | null) {
  // رقم العداد = رقم المضخة (4 خانات) + رقم المسدس (4 خانات) — يُحسب هنا دائماً ولا يُقبل من المتصفح
  const pump = text(data.pump_no, 10), nozzle = text(data.nozzle_no, 10)
  if (!/^\d{1,4}$/.test(pump)) throw new FuelError("رقم المضخة مطلوب — أرقام فقط بحد أقصى 4 خانات")
  if (!/^\d{1,4}$/.test(nozzle)) throw new FuelError("رقم المسدس مطلوب — أرقام فقط بحد أقصى 4 خانات")
  // اسم العداد لا يُدخل (مخفي) — يُولَّد للعرض في القراءات والتقارير
  const code = pump.padStart(4, "0") + nozzle.padStart(4, "0"), name = text(data.name, 120) || `مضخة ${Number(pump)} - مسدس ${Number(nozzle)}`
  const stationId = id(data.station_id), productId = id(data.product_id), warehouseId = id(data.warehouse_id)
  if (!(await exists("fuel_stations_tbl", stationId))) throw new FuelError("المحطة مطلوبة")
  if (!(await exists("products", productId))) throw new FuelError("صنف العداد مطلوب")
  if (!((await sql`SELECT 1 FROM fuel_station_items_tbl WHERE station_id = ${stationId} AND product_id = ${productId} LIMIT 1`) as any[])[0]) throw new FuelError("الصنف غير معرّف لهذه المحطة — عرّفه أولاً من «أصناف المحروقات»")
  if (warehouseId && !(await exists("warehouses", warehouseId))) throw new FuelError("المستودع غير صالح")
  const duplicate = ((await sql`SELECT id FROM fuel_counters_tbl WHERE code = ${code} AND id <> ${recordId || 0}`) as any[])[0]
  if (duplicate) throw new FuelError(`رقم العداد ${code} مستخدم مسبقاً — نفس المضخة والمسدس معرّفان لعداد آخر`)
  const maxReading = Math.max(0, num(data.max_reading)), opening = Math.max(0, num(data.opening_reading))
  if (maxReading > 0 && opening > maxReading) throw new FuelError("قراءة أول المدة أكبر من الحد الأعلى للعداد")
  if (recordId) {
    // تغيير صنف/محطة عداد له قراءات يخلط الكميات بين الأصناف
    const used = ((await sql`SELECT c.product_id, c.station_id, EXISTS (SELECT 1 FROM fuel_reading_lines_tbl l WHERE l.counter_id = c.id) AS used FROM fuel_counters_tbl c WHERE c.id = ${recordId}`) as any[])[0]
    if (used?.used && (Number(used.product_id) !== productId || Number(used.station_id) !== stationId)) throw new FuelError("العداد له قراءات — لا يمكن تغيير صنفه أو محطته (عرّف عداداً جديداً)")
  }
  const v = { code, name, stationId, productId, warehouseId, pump, nozzle, maxReading, opening, sort: Math.trunc(num(data.sort_order)), active: data.is_active !== false }
  return recordId
    ? sql`UPDATE fuel_counters_tbl SET code = ${v.code}, name = ${v.name}, station_id = ${v.stationId}, product_id = ${v.productId}, warehouse_id = ${v.warehouseId},
        pump_no = ${v.pump}, nozzle_no = ${v.nozzle}, max_reading = ${v.maxReading}, opening_reading = ${v.opening}, sort_order = ${v.sort}, is_active = ${v.active}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${recordId} RETURNING id`
    : sql`INSERT INTO fuel_counters_tbl (code, name, station_id, product_id, warehouse_id, pump_no, nozzle_no, max_reading, opening_reading, sort_order, is_active)
        VALUES (${v.code}, ${v.name}, ${v.stationId}, ${v.productId}, ${v.warehouseId}, ${v.pump}, ${v.nozzle}, ${v.maxReading}, ${v.opening}, ${v.sort}, ${v.active}) RETURNING id`
}

async function saveCar(data: any, recordId: number | null) {
  const accountId = id(data.account_id), carNo = text(data.car_no, 30)
  if (!accountId || !((await sql`SELECT 1 FROM account_tbl WHERE id = ${accountId} AND COALESCE(status, 1) <> 3`) as any[])[0]) throw new FuelError("الزبون مطلوب")
  if (!carNo) throw new FuelError("رقم السيارة مطلوب")
  const productId = id(data.product_id)
  if (productId && !(await exists("products", productId))) throw new FuelError("الصنف غير صالح")
  const duplicate = ((await sql`SELECT id FROM fuel_customer_cars_tbl WHERE account_id = ${accountId} AND car_no = ${carNo} AND id <> ${recordId || 0}`) as any[])[0]
  if (duplicate) throw new FuelError("رقم السيارة معرّف مسبقاً لهذا الزبون")
  const v = { accountId, carNo, type: text(data.car_type, 60) || null, driver: text(data.driver, 120) || null, productId, note: text(data.note, 1000) || null, active: data.is_active !== false }
  return recordId
    ? sql`UPDATE fuel_customer_cars_tbl SET account_id = ${v.accountId}, car_no = ${v.carNo}, car_type = ${v.type}, driver = ${v.driver}, product_id = ${v.productId}, note = ${v.note}, is_active = ${v.active}, updated_at = CURRENT_TIMESTAMP WHERE id = ${recordId} RETURNING id`
    : sql`INSERT INTO fuel_customer_cars_tbl (account_id, car_no, car_type, driver, product_id, note, is_active) VALUES (${v.accountId}, ${v.carNo}, ${v.type}, ${v.driver}, ${v.productId}, ${v.note}, ${v.active}) RETURNING id`
}

async function save(request: NextRequest, update: boolean) {
  const resource = resourceOf(request)
  const auth = await authorizeTransaction(request, RESOURCES[resource], update ? "update" : "create")
  if (!auth.ok) return auth.response
  await ensureFuelTables()
  const data = await request.json().catch(() => ({}))
  const recordId = update ? id(data.id) : null
  if (update && !recordId) throw new FuelError("المعرف مطلوب")
  const rows = (await withTenantTransaction(async () => {
    switch (resource) {
      case "stations": return saveStation(data, recordId, auth.userId)
      case "items": return saveItem(data, recordId)
      case "counters": return saveCounter(data, recordId)
      case "cars": return saveCar(data, recordId)
    }
  })) as any[]
  if (!rows?.length) throw new FuelError("السجل غير موجود", 404)
  return NextResponse.json(rows[0])
}

const handle = (update: boolean) => async (request: NextRequest) => {
  try { return await save(request, update) } catch (error) {
    if (!(error instanceof FuelError)) console.error("fuel definitions save", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر الحفظ" }, { status: fuelErrorStatus(error) })
  }
}
export const POST = handle(false)
export const PUT = handle(true)

export async function DELETE(request: NextRequest) {
  try {
    const resource = resourceOf(request)
    const auth = await authorizeTransaction(request, RESOURCES[resource], "delete")
    if (!auth.ok) return auth.response
    await ensureFuelTables()
    const recordId = id(request.nextUrl.searchParams.get("id"))
    if (!recordId) throw new FuelError("المعرف مطلوب")
    const usage = async (query: Promise<any[]>) => Number(((await query)[0] as any)?.n || 0) > 0
    if (resource === "stations" && await usage(sql`SELECT (SELECT COUNT(*) FROM fuel_readings_tbl WHERE station_id = ${recordId}) + (SELECT COUNT(*) FROM fuel_counters_tbl WHERE station_id = ${recordId}) AS n` as any)) {
      throw new FuelError("المحطة لها عدادات أو قراءات — أوقفها بدل حذفها")
    }
    if (resource === "counters" && await usage(sql`SELECT COUNT(*) AS n FROM fuel_reading_lines_tbl WHERE counter_id = ${recordId}` as any)) {
      throw new FuelError("العداد له قراءات — أوقفه بدل حذفه")
    }
    if (resource === "cars" && await usage(sql`SELECT COUNT(*) AS n FROM fuel_sales_tbl WHERE car_id = ${recordId}` as any)) {
      throw new FuelError("السيارة لها مبيعات — أوقفها بدل حذفها")
    }
    const table = { stations: "fuel_stations_tbl", items: "fuel_station_items_tbl", counters: "fuel_counters_tbl", cars: "fuel_customer_cars_tbl" }[resource]
    await sql.unsafe(`DELETE FROM ${table} WHERE id = $1`, [recordId])
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (!(error instanceof FuelError)) console.error("fuel definitions DELETE", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر الحذف" }, { status: fuelErrorStatus(error) })
  }
}
