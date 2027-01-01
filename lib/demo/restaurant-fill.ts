import { randomBytes } from "node:crypto"
import { POST as createProduct } from "@/app/api/inventory/products/route"
import { PUT as saveRecipe } from "@/app/api/inventory/products/[id]/manufacturing-components/route"
import { POST as saveLocation } from "@/app/api/restaurant/locations/route"
import { POST as saveTables } from "@/app/api/restaurant/tables/route"
import { POST as restaurantOrder } from "@/app/api/restaurant/orders/route"
import { POST as createStockVoucher } from "@/app/api/stock-vouchers/route"
import { ensureTables as ensureStockVoucherTables, regenerateVoucherCode, STOCK_IN_VCH_TYPE, STOCK_OUT_VCH_TYPE } from "@/app/api/stock-vouchers/_lib"
import sql, { resolveCurrentDbName, withTenantTransaction } from "@/lib/database"
import { ensurePermissionTables } from "@/lib/permissions"
import { ensureProductionTables } from "@/lib/production-vouchers"
import { autoProduceForSale } from "@/lib/restaurant-auto-production"
import { ensureRestaurantTables } from "@/lib/restaurant"
import { setWaiterPin } from "@/lib/restaurant-waiters"
import { accountIds, baseCurrencyId, baseSteps, bookId, call, complete, groupIdsByName, internalRequest, itemAccounts, one, priceCategoryId, productIdsByCode, saveCardType, savedKeys, saveParties, saveUnitsAndGroups, saveVouchers, templateCode, unitIdsByName, VAT_PERCENT, walkInAccountId, warehouseId, type Context, type Step } from "./common"
import { DISH_GROUPS, dishPicture, DISHES, RAW_GROUP, RAW_ITEMS, RESTAURANT_CUSTOMERS, RESTAURANT_SUPPLIERS, SIZE_GROUP, type Dish } from "./restaurant-data"
import { buildRestaurantPlan, ingredientsOf, TABLE_COUNT, type RestaurantDay } from "./restaurant-plan"
import { DEMO_DAYS } from "./supermarket-plan"

// المطعم التجريبي: مواد خام ووصفات وأطباق مرسومة، موقع واحد بطاولاته ونادلين، حركات 30 يوماً، وطلبات مفتوحة الآن.
const DISH_CHUNK = 10
const LOCATION_NAME = "الصالة الرئيسية"
const EXTRAS_SERVICE_CODE = "SV00000001"
const PARTY_NAMES = { customers: RESTAURANT_CUSTOMERS, suppliers: RESTAURANT_SUPPLIERS, owner: "صاحب المطعم" }
// الرمز ضمن الاسم حتى يعرفه من يجرّب شاشة النادل
const WAITERS = [{ username: "demo-waiter-1", name: "نادل 1 (رمز 1111)", pin: "1111" }, { username: "demo-waiter-2", name: "نادل 2 (رمز 2222)", pin: "2222" }]

async function partiesAndGroups(context: Context) {
  await saveUnitsAndGroups(context, ["حبة", "كغم", "لتر"], [...DISH_GROUPS, RAW_GROUP])
  // المواد الخام لا تظهر في قائمة الطلب عبر QR
  await sql`ALTER TABLE item_groups ADD COLUMN IF NOT EXISTS hide_public BOOLEAN NOT NULL DEFAULT FALSE`
  await sql`UPDATE item_groups SET hide_public = TRUE WHERE group_name = ${RAW_GROUP}`
  await saveParties(context, RESTAURANT_CUSTOMERS, RESTAURANT_SUPPLIERS)
}

async function productBase() {
  const [currencyId, storeId, units, groups, accounts, existing] = [await baseCurrencyId(), await warehouseId(), await unitIdsByName(), await groupIdsByName(), await itemAccounts(), await productIdsByCode()]
  const body = (item: { code: string; name: string; group: string; unit: string; cost: number; min: number }) => ({
    id: 0, product_code: item.code, product_name: item.name, category_id: groups[item.group], main_stock_id: storeId, default_store: storeId, currency_id: currencyId, last_purchase_price: item.cost,
    status: 1, type: 1, product_type: 1, tax_rate: VAT_PERCENT, expiry_tracking: false, batch_tracking: false, serial_tracking: false, ...accounts,
    units: [{ unit_id: units[item.unit], to_main_qnty: 1, barcode_list: [], is_stock_count_unit: true, is_purchase_unit: true, is_report_unit: true }],
    prices: [] as unknown[], stores: [{ store_id: storeId, min_quantity: item.min, reorder_quantity: item.min * 2, max_quantity: item.min * 6 }],
  })
  return { currencyId, units, existing, body }
}

async function rawItems(context: Context) {
  const { existing, body } = await productBase()
  for (const item of RAW_ITEMS) if (!existing.has(item.code)) await call(context, createProduct, { ...body({ ...item, group: RAW_GROUP, min: item.pack * 2 }), product_type: 2 })
  if (!existing.has(EXTRAS_SERVICE_CODE)) {
    const service = body({ code: EXTRAS_SERVICE_CODE, name: "إضافات الأطباق", group: DISH_GROUPS[0], unit: "حبة", cost: 0, min: 0 })
    await call(context, createProduct, { ...service, type: 2, stores: [] })
  }
}

async function dishes(context: Context, chunk: number) {
  const { currencyId, units, existing, body } = await productBase()
  const category = await priceCategoryId()
  for (const dish of DISHES.slice(chunk * DISH_CHUNK, (chunk + 1) * DISH_CHUNK)) {
    if (!existing.has(dish.code)) {
      await call(context, createProduct, {
        ...body({ ...dish, unit: "حبة", min: dish.supplier === null ? 0 : 24 }), product_image: dishPicture(dish),
        prices: [{ price_category_id: category, unit_id: units["حبة"], price: dish.price, currency_id: currencyId }],
        attributes: dish.sizes.length ? [{ name: SIZE_GROUP, values: dish.sizes.map((size) => size.name), value_prices: Object.fromEntries(dish.sizes.map((size) => [size.name, { [category]: size.price }])) }] : [],
        restaurant_extras: dish.extras.map((extra) => ({ ...extra, mode: "toggle" })),
      })
    }
    // الطبق ذو الأحجام بلا وصفة: سند الانتاج لا يدعم صنفاً له خصائص
    if (dish.recipe.length && !dish.sizes.length) {
      const ids = await productIdsByCode()
      const id = ids.get(dish.code)!
      await call(context, (request: never) => saveRecipe(request, { params: Promise.resolve({ id: String(id) }) }), {
        components: dish.recipe.map((line) => ({ component_id: ids.get(line.item.code), quantity: line.quantity, unit_id: units[line.item.unit] })),
      }, "PUT")
    }
  }
}

async function locationId() {
  return one(sql`SELECT id FROM restaurant_locations_tbl WHERE status <> 3 ORDER BY id LIMIT 1`, "موقع المطعم غير موجود")
}

async function locationAndTables(context: Context) {
  await ensureRestaurantTables()
  await saveCardType(context)
  if (!(await sql`SELECT 1 FROM restaurant_locations_tbl WHERE status <> 3 LIMIT 1`).length) {
    const codes = { cash_account_id: templateCode("حساب الصندوق"), card_account_id: templateCode("حساب البطاقات"), tax_account_id: templateCode("حساب ضريبة المبيعات") }
    const ids = await accountIds(Object.values(codes))
    await call(context, saveLocation, {
      name: LOCATION_NAME, branch_id: context.branchId, warehouse_id: await warehouseId(), currency_id: await baseCurrencyId(), price_category_id: await priceCategoryId(), sales_book_id: await bookId(),
      ...Object.fromEntries(Object.entries(codes).map(([key, code]) => [key, ids[code]])), walk_in_account_id: await walkInAccountId(context), extras_service_id: (await productIdsByCode()).get(EXTRAS_SERVICE_CODE),
      auto_production: true, guest_ordering: true, status: 1,
    })
  }
  const place = await locationId()
  for (const [from, to, seats] of [[1, 4, 2], [5, 10, 4], [11, TABLE_COUNT, 8]]) await call(context, saveTables, { bulk: true, location_id: place, prefix: "طاولة", from, to, seats, status: 1 })
  await waiters(context)
}

/** نادلان داخل قاعدة الشركة فقط (بلا حساب دخول ولا بريد): يعملان برمز PIN من شاشة المطعم، بصلاحيات دور «نادل» */
async function waiters(context: Context) {
  await ensurePermissionTables(await resolveCurrentDbName())
  const role = await one(sql`SELECT id FROM job_roles WHERE LOWER(BTRIM(name)) = 'نادل' ORDER BY id LIMIT 1`, "دور النادل غير موجود")
  for (const waiter of WAITERS) {
    let [user] = await sql`SELECT user_id FROM user_settings WHERE username = ${waiter.username} LIMIT 1`
    if (!user) {
      [user] = await sql`
        INSERT INTO user_settings (username, email, password_hash, full_name, role, department, organization_id, permissions, branch_id, job_role_id, is_active, language, created_at, updated_at)
        VALUES (${waiter.username}, ${`${waiter.username}@example.invalid`}, ${`!${randomBytes(24).toString("hex")}`}, ${waiter.name}, 'مستخدم', 'المطعم', 1, '[]', ${context.branchId}, ${role}, true, 'ar', NOW(), NOW())
        RETURNING user_id`
    }
    await setWaiterPin(String(user.user_id), waiter.pin)
  }
}

/** تحضير اليوم: سند انتاج للأطباق ذات الوصفات، وسندا اخراج وادخال للأطباق ذات الأحجام */
async function prepare(context: Context, plan: RestaurantDay, day: number) {
  await ensureStockVoucherTables()
  await ensureProductionTables()
  const [storeId, units, products] = [await warehouseId(), await unitIdsByName(), await productIdsByCode()]
  const note = `تحضير المطبخ DEMO-M${day + 1}`
  if (plan.produced.length && !(await sql`SELECT 1 FROM production_vouchers_tbl WHERE note = ${note} LIMIT 1`).length) {
    await withTenantTransaction(async () => {
      const saved = await autoProduceForSale(internalRequest(context, "/api/production-vouchers"), {
        userId: context.userId, branchId: context.branchId, warehouseId: storeId, date: plan.date, note,
        lines: plan.produced.map(({ dish, quantity }) => ({ productId: products.get(dish.code)!, unitId: units["حبة"], quantity })),
      })
      if (!saved) throw new Error("تعذر إنشاء سند الانتاج")
    })
  }
  if (!plan.sized.length) return
  const keys = { out: `DEMO-O${day + 1}`, in: `DEMO-I${day + 1}` }
  const saved = await savedKeys(Object.values(keys))
  const line = (code: string, name: string, unit: string, quantity: number, price: number, attributes?: Record<string, string>) => ({
    product_id: products.get(code), product_name: name, unit_id: units[unit], unit, quantity, unit_price: price, total_price: quantity * price, store_id: storeId, selected_attributes: attributes,
  })
  const book = await bookId()
  const voucher = async (vchType: number, key: string, items: unknown[], text: string) => call(context, createStockVoucher, {
    vch_type: vchType, vch_code: await regenerateVoucherCode(context.request.url, vchType, book, context.branchId), vch_date: plan.date, vch_book_id: book, branch_id: context.branchId,
    currency_id: await baseCurrencyId(), rate: 1, to_store_id: storeId, manual_voucher: key, note: text, status: 2, insert_user: Number(context.userId), items,
  })
  if (saved.has(keys.out) && saved.has(keys.in)) return
  await withTenantTransaction(async () => {
    await voucher(STOCK_OUT_VCH_TYPE, keys.out, ingredientsOf(plan.sized).map(({ item, quantity }) => line(item.code, item.name, item.unit, quantity, item.cost)), "مواد تحضير البيتزا والعصائر")
    await voucher(STOCK_IN_VCH_TYPE, keys.in, plan.sized.map(({ dish, size, factor, quantity }) => line(dish.code, dish.name, "حبة", quantity, Math.round(dish.cost * factor * 100) / 100, { [SIZE_GROUP]: size! })), "تحضير البيتزا والعصائر")
  })
}

async function transactions(context: Context, day: number) {
  const plan = buildRestaurantPlan(context.state.end_date)[day]
  await saveVouchers(context, plan.before, PARTY_NAMES)
  await prepare(context, plan, day)
  await saveVouchers(context, plan.after, PARTY_NAMES)
}

/** طلبات مفتوحة الآن: ثلاث طاولات (اثنتان في المطبخ وواحدة جاهزة) وطلب سفري، فتظهر الصالة وشاشة المطبخ بحركة */
async function openOrders(context: Context) {
  const place = await locationId()
  const [tables, products, units] = [await sql`SELECT id, name FROM restaurant_tables_tbl WHERE location_id = ${place} AND status = 1`, await productIdsByCode(), await unitIdsByName()]
  const users = await sql`SELECT user_id::text AS id, username FROM user_settings WHERE username = ANY(${WAITERS.map((waiter) => waiter.username)}::text[]) ORDER BY username`
  const live: { table: number | null; waiter: number | null; guests: number; ready?: boolean; items: [string, number, string?, string?][] }[] = [
    { table: 2, waiter: 0, guests: 2, ready: true, items: [["شيش طاووق", 1], ["فتوش", 1], ["ليمون ونعنع", 2, "كبير"]] },
    { table: 6, waiter: 1, guests: 4, items: [["بيتزا مشكلة", 1, "كبير"], ["برجر لحم", 2, undefined, "بدون بصل"], ["بطاطا مقلية", 2], ["كولا", 4]] },
    { table: 11, waiter: 0, guests: 7, items: [["مشاوي مشكلة", 3], ["حمص", 2], ["متبل باذنجان", 2], ["تبولة", 1], ["ماء معدني", 6]] },
    { table: null, waiter: null, guests: 1, items: [["شاورما دجاج", 3], ["عصير برتقال", 1, "صغير"]] },
  ]
  for (const order of live) {
    const name = "زبون سفري (تجريبي)"
    const tableId = order.table && Number((tables as any[]).find((row) => row.name === `طاولة ${order.table}`)?.id)
    let orderId = 0
    if (tableId) orderId = Number((await call(context, restaurantOrder, { action: "open", table_id: tableId, guests: order.guests })).order_id)
    else {
      const [open] = await sql`SELECT id FROM restaurant_orders_tbl WHERE location_id = ${place} AND order_type = 'takeaway' AND status = 'open' AND takeaway_name = ${name} LIMIT 1`
      orderId = open ? Number(open.id) : Number((await call(context, restaurantOrder, { action: "open_takeaway", location_id: place, name })).order_id)
    }
    // إعادة الدفعة بعد انقطاع لا تكرر الأصناف
    if ((await sql`SELECT 1 FROM restaurant_order_items_tbl WHERE order_id = ${orderId} LIMIT 1`).length) continue
    await call(context, restaurantOrder, {
      action: "add_items", order_id: orderId,
      items: order.items.map(([dishName, quantity, size, note]) => {
        const dish = DISHES.find((entry) => entry.name === dishName) as Dish
        return { product_id: products.get(dish.code), product_name: dish.name, unit_id: units["حبة"], unit_name: "حبة", quantity, price: dish.sizes.find((entry) => entry.name === size)?.price ?? dish.price, discount: 0, note, addons: size ? [{ group: SIZE_GROUP, value: size }] : [] }
      }),
    })
    if (order.ready) await call(context, restaurantOrder, { action: "mark_ready", order_id: orderId })
    if (order.waiter !== null) await call(context, restaurantOrder, { action: "assign_waiter", order_id: orderId, waiter_id: users[order.waiter].id })
  }
}

export const restaurantSteps: Step[] = [
  ...baseSteps,
  { title: "العملاء والموردون", run: partiesAndGroups },
  { title: "المواد الخام", run: rawItems },
  ...Array.from({ length: Math.ceil(DISHES.length / DISH_CHUNK) }, (_, chunk) => ({ title: "قائمة الطعام", run: (context: Context) => dishes(context, chunk) })),
  { title: "الطاولات والنادلون", run: locationAndTables },
  ...Array.from({ length: DEMO_DAYS }, (_, day) => ({ title: "المشتريات والمبيعات", run: (context: Context) => transactions(context, day) })),
  { title: "الطلبات المفتوحة", run: openOrders },
  { title: "اللمسات الأخيرة", run: complete },
]
