import { assertLicensed } from "@/lib/company-license"
import { addonsPriceDelta, categoryAttributeDeltas } from "@/lib/attribute-prices"
import { APPROVAL_HEADER, discountWithinApproval, hasPermissionApproval, permissionRequiredBody } from "@/lib/permission-approvals"
import { NextRequest, NextResponse } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import {
  authorizeRestaurant,
  ensureRestaurantTables,
  errorStatus,
  assertAddonsComplete,
  cleanAddons,
  lineNet,
  loadOrder,
  locationSalePoint,
  lockOpenOrder,
  logRestaurant,
  ORDER_STATUS,
  releaseOrderTables,
  remainingQuantity,
  tableServiceLine,
  tableWithState,
  touchOrder,
  restaurantPermissionsFor,
} from "@/lib/restaurant"
import { kitchenAction, mergeKitchen, splitKitchen, syncKitchen } from "@/lib/restaurant-kitchen"
import { enqueueTickets, ownsOrder, waiterName, type QueuedTicket } from "@/lib/restaurant-waiters"
import type { RestaurantPermission } from "@/lib/transaction-permission-definitions"
import { savePosSaleCore } from "@/app/api/pos/_sale-core"
import { autoProduceForSale, linkAutoProductionToSale } from "@/lib/restaurant-auto-production"
import { ensureProductionTables } from "@/lib/production-vouchers"
import { ensureRestaurantCustodyTables, getOpenRestaurantSession, recordRestaurantSaleCash } from "@/lib/restaurant-custody"
import { ensurePosTables } from "@/app/api/pos/_lib"
import { ensureTables as ensureSalesTables } from "@/app/api/sales-vouchers/_lib"
import { ensureTables as ensureVoucherTables } from "@/app/api/receipts/_lib"
import { ensureTables as ensureStockVoucherTables } from "@/app/api/stock-vouchers/_lib"
import { ensureDiscountCardTables } from "@/lib/pos-discount-cards"
import { loadStoredSettings } from "@/app/api/settings/system/route"
import { getSessionUser } from "@/lib/tenant-auth"
import { assertLocationAccess } from "@/lib/restaurant-location-users"

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status })
// رفض صلاحية مطعم يحمل permission_required (نافذة طلب رمز التفعيل في المتصفح)
const permissionFail = (key: RestaurantPermission, message: string) => Object.assign(new Error(message), { status: 403, permission_required: permissionRequiredBody("restaurant", key).permission_required })
const num = (value: unknown) => Number(value) || 0
const qty = (value: unknown) => Math.round(num(value) * 10000) / 10000
const positiveId = (value: unknown) => {
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : 0
}

const pad = (value: number) => String(value).padStart(2, "0")
const localDateTime = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// الصلاحيات المطلوبة لكل إجراء (بالإضافة لـ"الدخول لشاشة المطعم")
const ACTION_PERMISSIONS: Record<string, RestaurantPermission[]> = {
  open: ["openTable"],
  open_takeaway: ["takeaway"],
  update_order: ["openTable"],
  add_items: ["addItems"],
  update_item: ["editItems"],
  // حذف صنف أو خدمة الطاولات: الصلاحية تُفحص داخل handleRemoveItem حسب نوع السطر
  remove_item: [],
  transfer: ["transfer"],
  merge: ["merge"],
  unmerge: ["split"],
  split: ["split"],
  cancel: ["cancelOrder"],
  close: ["pay"],
  pay: ["pay"],
  print: ["printBill"],
  assign_waiter: ["assignWaiter"],
  mark_ready: ["markReady"],
  // تسجيل حركات الشاشة (مراقبة المطعم) — لأي مستخدم يعمل على الطلب
  log: [],
}
const CLIENT_LOG_EVENTS = new Set(["pending_remove", "pending_reduce", "pending_discount", "pending_discard"])

// إجراءات تخص صاحب الطاولة (النادل): بلا «العمل على طاولات النوادل الآخرين» تُرفض على طاولة نادل آخر.
// الدفع والإغلاق للكاشير على أي طاولة؛ تحويل الطاولة لنادل آخر بصلاحيته المستقلة.
const KITCHEN_SYNC_ACTIONS = new Set(["add_items", "update_item", "remove_item", "merge", "split", "cancel"])
const OWNED_ACTIONS = new Set(["update_order", "add_items", "update_item", "remove_item", "transfer", "merge", "unmerge", "split", "cancel", "print", "mark_ready"])


/**
 * توابع الصنف المؤشَّرة «عدم الاظهار في فواتير المطعم» (product_related_items.no_kitchen_print) لصنف يضيف توابعه
 * (related_items_mode > 1): سطر لكل تابع بكمية الصنف الأب × كمية التابع، بوحدة التابع (أو أول وحدة) وبسعر صفر — في فاتورة الدفع فقط.
 */
async function hiddenRelatedLines(lines: { productId: number; quantity: number }[], parentAccounts: Map<number, number>) {
  const parentIds = [...new Set(lines.map((line) => line.productId).filter((id) => id > 0))]
  if (!parentIds.length) return []
  const relations = await sql`
    SELECT pri.product_id, pri.related_id, pri.quantity::float8 AS relation_quantity, p.product_code, p.product_name, p.selling_account_id, COALESCE(pri.unit_id, fu.unit_id) AS unit_id, u.unit_name
    FROM product_related_items pri
    JOIN products parent ON parent.id = pri.product_id AND COALESCE(parent.related_items_mode, 1) > 1
    JOIN products p ON p.id = pri.related_id
    LEFT JOIN LATERAL (SELECT pu.unit_id FROM product_units pu WHERE pu.product_id = pri.related_id ORDER BY pu.id LIMIT 1) fu ON TRUE
    LEFT JOIN units u ON u.id = COALESCE(pri.unit_id, fu.unit_id)
    WHERE pri.no_kitchen_print AND pri.product_id = ANY(${parentIds}::int[])
    ORDER BY pri.id` as any[]
  const result: any[] = []
  for (const line of lines) {
    if (!(line.quantity > 0)) continue
    for (const row of relations.filter((relation) => Number(relation.product_id) === line.productId)) {
      // كمية الصنف × كمية التابع المعرّفة (مثلاً 2 زنجر × 150 غرام)
      const quantity = Math.round(line.quantity * (Number(row.relation_quantity) > 0 ? Number(row.relation_quantity) : 1) * 1e6) / 1e6
      result.push({
        product_id: Number(row.related_id), item_id: Number(row.related_id), product_code: row.product_code, product_name: row.product_name, item_name: row.product_name,
        unit_id: Number(row.unit_id) || null, unit_name: row.unit_name || "", unit: row.unit_name || "",
        quantity, qnty: quantity, unit_price: 0, price: 0, discount_percent: 0, discount: 0, total_price: 0, line_amount: 0,
        account_id: Number(row.selling_account_id) || parentAccounts.get(line.productId) || null,
      })
    }
  }
  return result
}

async function assertOwns(ctx: Ctx, order: any) {
  if (ownsOrder(order, ctx.userId, ctx.permissions.manageAllTables)) return
  throw permissionFail("manageAllTables", `الطاولة تخص النادل ${await waiterName(order.waiter_id)} — لا توجد لديك صلاحية العمل على طاولات النوادل الآخرين`)
}

/** قسائم مطبخ/حساب أرسلها جهاز بلا طباعة محلية (جوال النادل) ⇐ طابور يطبعه جهاز الكاشير */
async function queueTickets(ctx: Ctx, order: any, kind: "kitchen" | "bill") {
  const tickets = Array.isArray(ctx.data.queue_tickets) ? (ctx.data.queue_tickets as QueuedTicket[]) : []
  if (!tickets.length) return 0
  return enqueueTickets({ orderId: Number(order.id), locationId: Number(order.location_id), branchId: Number(order.branch_id), kind, tickets, userId: ctx.userId })
}

export async function GET(request: NextRequest) {
  try {
    if (!(await getSessionUser(request))) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureRestaurantTables()
    const id = positiveId(request.nextUrl.searchParams.get("id"))
    if (!id) return NextResponse.json({ error: "معرف الطلب غير صالح" }, { status: 400 })
    const branch = (await sql`SELECT branch_id, location_id FROM restaurant_orders_tbl WHERE id = ${id}`)[0]
    if (!branch) return NextResponse.json({ error: "الطلب غير موجود" }, { status: 404 })
    const auth = await authorizeRestaurant(request, [], branch.branch_id)
    if (!auth.ok) return auth.response
    await assertLocationAccess(auth.userId, branch.location_id)
    return NextResponse.json(await loadOrder(id))
  } catch (error) {
    console.error("restaurant order GET", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل الطلب" }, { status: errorStatus(error) })
  }
}

type Ctx = { userId: string; branchId: number; permissions: Record<RestaurantPermission, boolean>; data: any; request: NextRequest }

async function attachTable(orderId: number, tableId: number, primary: boolean) {
  try {
    await sql`INSERT INTO restaurant_order_tables_tbl (order_id, table_id, is_primary) VALUES (${orderId}, ${tableId}, ${primary})`
  } catch (error: any) {
    if (String(error?.code) === "23505") throw fail("الطاولة أصبحت مشغولة من مستخدم آخر؛ حدّث الشاشة", 409)
    throw error
  }
}

/** طاولة هدف صالحة على نفس الفرع (نشطة وموقعها نشط) */
async function targetTable(tableId: number, branchId: number, userId: string) {
  const table = tableId ? await tableWithState(tableId) : null
  if (!table || Number(table.status) !== 1 || Number(table.location_status) !== 1) throw fail("الطاولة غير صالحة أو موقوفة")
  if (Number(table.branch_id) !== branchId) throw fail("الطاولة تتبع فرعاً آخر")
  // مستخدمو المواقع: لا فتح/نقل/دمج على طاولة موقع غير مسموح للمستخدم
  await assertLocationAccess(userId, table.location_id)
  await assertLicensed("restaurant_locations", table.location_id)
  // «سفري فقط»: الموقع يعمل بطلبات سفري فقط — لا فتح/نقل/دمج على طاولاته
  const [location] = await sql`SELECT takeaway_only FROM restaurant_locations_tbl WHERE id = ${Number(table.location_id)}` as any[]
  if (location?.takeaway_only === true) throw fail("هذا الموقع يعمل بطلبات السفري فقط")
  return table
}

async function createOrder(table: any, ctx: Ctx, guests: number, note: string | null, waiterId: string = ctx.userId) {
  const order = (await sql`
    INSERT INTO restaurant_orders_tbl (branch_id, location_id, guests, note, opened_by, waiter_id)
    VALUES (${Number(table.branch_id)}, ${Number(table.location_id)}, ${guests}, ${note}, ${ctx.userId}, ${waiterId})
    RETURNING id
  `)[0]
  const id = Number(order.id)
  await sql`UPDATE restaurant_orders_tbl SET order_no = ${`R${String(id).padStart(6, "0")}`} WHERE id = ${id}`
  await attachTable(id, Number(table.id), true)
  return id
}

function requireDiscountPermission(ctx: Ctx, discount: number) {
  if (discount > 0 && !ctx.permissions.discount) throw permissionFail("discount", "لا توجد لديك صلاحية إدخال خصم - مطاعم")
}

async function handleOpen(ctx: Ctx) {
  const table = await targetTable(positiveId(ctx.data.table_id), ctx.branchId, ctx.userId)
  if (table.order_id) return { order_id: Number(table.order_id), existing: true }
  const guests = Math.min(999, Math.max(1, Math.trunc(num(ctx.data.guests)) || 1))
  const id = await createOrder(table, ctx, guests, String(ctx.data.note || "").trim().slice(0, 500) || null)
  await logRestaurant(id, "open", { table_id: Number(table.id), guests }, ctx.userId)
  // خدمة الطاولات المعرّفة على الموقع تُضاف تلقائياً (سطر واحد، لا يُطبع للمطبخ) — حذفها بصلاحية "حذف خدمة الطاولة"
  const location = (await sql`SELECT * FROM restaurant_locations_tbl WHERE id = ${Number(table.location_id)}`)[0]
  const service = await tableServiceLine(location)
  if (service) {
    await sql`
      INSERT INTO restaurant_order_items_tbl (order_id, product_id, product_code, product_name, unit_id, unit_name, price, quantity, is_table_service, added_by)
      VALUES (${id}, ${service.product_id}, ${service.product_code}, ${service.product_name.slice(0, 200)}, ${service.unit_id}, ${service.unit_name}, ${service.price}, 1, TRUE, ${ctx.userId})
    `
    await logRestaurant(id, "add_items", { count: 1, table_service: true, items: [{ product_id: service.product_id, name: service.product_name, quantity: 1, price: service.price }] }, ctx.userId)
  }
  return { order_id: id }
}

async function handleOpenTakeaway(ctx: Ctx) {
  const location = (await sql`SELECT id, branch_id FROM restaurant_locations_tbl WHERE id = ${positiveId(ctx.data.location_id)} AND status = 1`)[0]
  if (!location || Number(location.branch_id) !== ctx.branchId) throw fail("اختر موقعاً نشطاً في هذا الفرع")
  await assertLicensed("restaurant_locations", location.id)
  const name = String(ctx.data.name || "").trim().slice(0, 100) || null
  const order = (await sql`
    INSERT INTO restaurant_orders_tbl (branch_id, location_id, order_type, takeaway_name, guests, note, opened_by, waiter_id)
    VALUES (${ctx.branchId}, ${Number(location.id)}, 'takeaway', ${name}, 1, ${String(ctx.data.note || "").trim().slice(0, 500) || null}, ${ctx.userId}, ${ctx.userId})
    RETURNING id
  `)[0]
  const id = Number(order.id)
  await sql`UPDATE restaurant_orders_tbl SET order_no = ${`S${String(id).padStart(6, "0")}`} WHERE id = ${id}`
  await logRestaurant(id, "open_takeaway", { location_id: Number(location.id), name }, ctx.userId)
  return { order_id: id }
}

async function handleUpdateOrder(ctx: Ctx, order: any) {
  const guests = ctx.data.guests === undefined ? Number(order.guests) : Math.min(999, Math.max(1, Math.trunc(num(ctx.data.guests)) || 1))
  const note = ctx.data.note === undefined ? order.note : String(ctx.data.note || "").trim().slice(0, 500) || null
  let customerId = ctx.data.customer_id === undefined ? order.customer_id : positiveId(ctx.data.customer_id) || null
  if (customerId) {
    const customer = (await sql`SELECT id FROM account_tbl WHERE id = ${customerId} AND COALESCE(status, 1) <> 3 AND type IN (2,3,5)`)[0]
    if (!customer) throw fail("العميل غير صالح")
  }
  let discount = num(order.discount_percent)
  if (ctx.data.discount_percent !== undefined) {
    discount = Math.round(num(ctx.data.discount_percent) * 1e6) / 1e6
    if (discount < 0 || discount > 100) throw fail("نسبة الخصم غير صالحة")
    if (discount !== num(order.discount_percent)) requireDiscountPermission(ctx, discount || 1)
    // خصم الطلب على أصناف مُرسلة للمطبخ وغير مدفوعة فقط (إزالة الخصم مسموحة دائماً)
    if (discount > 0 && discount !== num(order.discount_percent)) {
      const [open] = await sql`SELECT 1 FROM restaurant_order_items_tbl WHERE order_id = ${Number(order.id)} AND quantity > COALESCE(paid_quantity, 0) LIMIT 1`
      if (!open) throw fail("لا أصناف مرسلة للمطبخ غير مدفوعة — أرسل الأصناف أولاً ثم أضف الخصم")
    }
  }
  const takeawayName = ctx.data.takeaway_name === undefined ? order.takeaway_name : String(ctx.data.takeaway_name || "").trim().slice(0, 100) || null
  const takeawayMobile = ctx.data.takeaway_mobile === undefined ? order.takeaway_mobile ?? null : String(ctx.data.takeaway_mobile || "").trim().slice(0, 30) || null
  const takeawayAddress = ctx.data.takeaway_address === undefined ? order.takeaway_address ?? null : String(ctx.data.takeaway_address || "").trim().slice(0, 300) || null
  await sql`UPDATE restaurant_orders_tbl SET guests = ${guests}, note = ${note}, customer_id = ${customerId}, discount_percent = ${discount}, takeaway_name = ${takeawayName}, takeaway_mobile = ${takeawayMobile}, takeaway_address = ${takeawayAddress} WHERE id = ${Number(order.id)}`
  customerId = customerId || null
  await logRestaurant(Number(order.id), "update_order", { guests, customer_id: customerId, discount_percent: discount, discount_from: num(order.discount_percent) }, ctx.userId)
}

async function handleAddItems(ctx: Ctx, order: any) {
  // خارج الترخيص: الطلب المفتوح يُقبض ويُغلق، ولا تُضاف إليه أصناف
  await assertLicensed("restaurant_locations", order.location_id)
  const items = Array.isArray(ctx.data.items) ? ctx.data.items : []
  if (!items.length) throw fail("لا توجد أصناف للإضافة")
  if (items.length > 200) throw fail("عدد الأصناف كبير جداً")
  // لا إرسال للمطبخ قبل اختيار إضافات كل صنف له "المتغيرات والخصائص"
  await assertAddonsComplete(items.map((item: any) => ({ product_id: positiveId(item.product_id), product_name: item.product_name, addons: item.addons })))
  const ids = [...new Set(items.map((item: any) => positiveId(item.product_id)).filter(Boolean))] as number[]
  const products = ids.length ? await sql`
    SELECT id, product_code, product_name FROM products
    WHERE id = ANY(${ids}::int[]) AND COALESCE(deleted, false) = false AND COALESCE(status, 1) <> 3
  ` : []
  const byId = new Map<number, any>(products.map((row: any) => [Number(row.id), row]))
  for (const item of items) {
    const product = byId.get(positiveId(item.product_id))
    if (!product) throw fail("يوجد صنف غير صالح أو محذوف")
    const quantity = qty(item.quantity), price = Math.round(num(item.price) * 10000) / 10000, discount = Math.round(num(item.discount) * 1000) / 1000
    if (!(quantity > 0) || quantity > 100000) throw fail(`كمية الصنف ${product.product_name} غير صالحة`)
    if (price < 0) throw fail(`سعر الصنف ${product.product_name} غير صالح`)
    if (discount < 0 || discount > 100) throw fail(`خصم الصنف ${product.product_name} غير صالح`)
    requireDiscountPermission(ctx, discount)
    await sql`
      INSERT INTO restaurant_order_items_tbl (order_id, product_id, product_code, product_name, unit_id, unit_name, price, quantity, discount, note, addons, added_by)
      VALUES (${Number(order.id)}, ${Number(product.id)}, ${String(product.product_code || "")}, ${String(item.product_name || product.product_name || "").slice(0, 200)},
              ${positiveId(item.unit_id) || null}, ${String(item.unit_name || "").slice(0, 50) || null}, ${price}, ${quantity}, ${discount},
              ${String(item.note || "").trim().slice(0, 300) || null}, ${JSON.stringify(cleanAddons(item.addons))}::jsonb, ${ctx.userId})
    `
  }
  // أصناف جديدة بعد طلب الحساب ⇐ يُلغى «طلب الحساب» (الحساب المطبوع لم يعد صحيحاً)
  await sql`UPDATE restaurant_orders_tbl SET bill_requested_at = NULL, bill_requested_by = NULL WHERE id = ${Number(order.id)}`
  const queued = await queueTickets(ctx, order, "kitchen")
  await logRestaurant(Number(order.id), "add_items", { count: items.length, ...(queued ? { queued_tickets: queued } : {}), items: items.map((item: any) => ({ product_id: positiveId(item.product_id), name: String(item.product_name || byId.get(positiveId(item.product_id))?.product_name || ""), quantity: qty(item.quantity), price: num(item.price) })) }, ctx.userId)
}

async function orderItem(orderId: number, itemId: number) {
  const item = itemId ? (await sql`SELECT * FROM restaurant_order_items_tbl WHERE id = ${itemId} AND order_id = ${orderId} FOR UPDATE`)[0] : null
  if (!item) throw fail("الصنف غير موجود في هذا الطلب", 404)
  return item
}

async function handleUpdateItem(ctx: Ctx, order: any) {
  const item = await orderItem(Number(order.id), positiveId(ctx.data.item_id))
  const quantity = ctx.data.quantity === undefined ? qty(item.quantity) : qty(ctx.data.quantity)
  const discount = ctx.data.discount === undefined ? num(item.discount) : Math.round(num(ctx.data.discount) * 1000) / 1000
  const note = ctx.data.note === undefined ? item.note : String(ctx.data.note || "").trim().slice(0, 300) || null
  const addons = ctx.data.addons === undefined ? cleanAddons(item.addons) : cleanAddons(ctx.data.addons)
  if (ctx.data.addons !== undefined) await assertAddonsComplete([{ product_id: Number(item.product_id), product_name: item.product_name, addons }])
  // أسعار الخصائص: السعر = السعر الحالي − فرق القيم السابقة + فرق القيم الجديدة (lib/attribute-prices.ts)
  let price = num(item.price)
  if (ctx.data.addons !== undefined) {
    const [product] = await sql`SELECT attributes FROM products WHERE id = ${Number(item.product_id)}` as any[]
    // فئة سعر الطلب (الطاولات/السفري): أسعار القيم لكل فئة — سعر الصنف يُلغى بطرح القديم وإضافة الجديد (base = 0)
    const [location] = await sql`SELECT price_category_id, takeaway_price_category_id FROM restaurant_locations_tbl WHERE id = ${Number(order.location_id)}` as any[]
    const categoryId = order.order_type === "takeaway" && Number(location?.takeaway_price_category_id) > 0 ? Number(location.takeaway_price_category_id) : Number(location?.price_category_id) || null
    const groups = (Array.isArray(product?.attributes) ? product.attributes : []).map((group: any) => ({ name: String(group?.name || "").trim(), prices: categoryAttributeDeltas(group, 0, categoryId) }))
    const next = Math.round((price - addonsPriceDelta(groups, cleanAddons(item.addons)) + addonsPriceDelta(groups, addons)) * 10000) / 10000
    if (next !== price) {
      if (qty(item.paid_quantity) > 0) throw fail("لا يمكن تغيير خصائص لها سعر مختلف لصنف دُفع جزء منه")
      price = Math.max(0, next)
    }
  }
  if (!(quantity > 0) || quantity > 100000) throw fail("الكمية غير صالحة")
  if (quantity < qty(item.paid_quantity)) throw fail(`لا يمكن أن تقل الكمية عن المدفوع منها (${qty(item.paid_quantity)})`)
  // تخفيض كمية صنف مُسجَّل = حذف جزء منه
  if (quantity < qty(item.quantity) && !ctx.permissions.deleteItems) throw fail("لا توجد لديك صلاحية حذف أصناف من الطاولة - مطاعم", 403)
  if (discount < 0 || discount > 100) throw fail("نسبة الخصم غير صالحة")
  if (discount !== num(item.discount)) {
    requireDiscountPermission(ctx, discount || 1)
    if (qty(item.paid_quantity) > 0) throw fail("لا يمكن تغيير خصم صنف دُفع جزء منه")
  }
  await sql`UPDATE restaurant_order_items_tbl SET quantity = ${quantity}, discount = ${discount}, note = ${note}, addons = ${JSON.stringify(addons)}::jsonb, price = ${price}, updated_at = NOW() WHERE id = ${Number(item.id)}`
  await logRestaurant(Number(order.id), "update_item", { item_id: Number(item.id), product_id: Number(item.product_id), product_name: item.product_name, price: num(item.price), from: qty(item.quantity), quantity, discount_from: num(item.discount), discount }, ctx.userId)
}

async function handleRemoveItem(ctx: Ctx, order: any) {
  const item = await orderItem(Number(order.id), positiveId(ctx.data.item_id))
  // سطر خدمة الطاولات له صلاحية مستقلة عن حذف الأصناف (أو موافقة لمرة برمز تفعيل)
  const key: RestaurantPermission = item.is_table_service ? "removeTableService" : "deleteItems"
  if (!ctx.permissions[key] && !(await hasPermissionApproval(ctx.userId, "restaurant", key, ctx.request.headers.get(APPROVAL_HEADER)))) {
    throw permissionFail(key, item.is_table_service ? "لا توجد لديك صلاحية حذف خدمة الطاولة - مطاعم" : "لا توجد لديك صلاحية حذف أصناف من الطاولة - مطاعم")
  }
  if (qty(item.paid_quantity) > 0) {
    if (remainingQuantity(item) <= 0) throw fail("الصنف مدفوع بالكامل")
    await sql`UPDATE restaurant_order_items_tbl SET quantity = paid_quantity, updated_at = NOW() WHERE id = ${Number(item.id)}`
  } else {
    await sql`DELETE FROM restaurant_order_items_tbl WHERE id = ${Number(item.id)}`
  }
  await logRestaurant(Number(order.id), "remove_item", { item_id: Number(item.id), product_id: Number(item.product_id), product_name: item.product_name, price: num(item.price), quantity: remainingQuantity(item), ...(item.is_table_service ? { table_service: true } : {}) }, ctx.userId)
}

async function activeTables(orderId: number) {
  return sql`SELECT table_id, is_primary FROM restaurant_order_tables_tbl WHERE order_id = ${orderId} AND active ORDER BY is_primary DESC, id`
}

async function handleTransfer(ctx: Ctx, order: any) {
  const target = await targetTable(positiveId(ctx.data.to_table_id), ctx.branchId, ctx.userId)
  if (target.order_id) throw fail("الطاولة المختارة مشغولة؛ استخدم الدمج بدلاً من النقل", 409)
  if (order.order_type === "takeaway") {
    // تحويل طلب سفري إلى طاولة (الزبون قرر الجلوس)
    await attachTable(Number(order.id), Number(target.id), true)
    await sql`UPDATE restaurant_orders_tbl SET order_type = 'dine_in', location_id = ${Number(target.location_id)} WHERE id = ${Number(order.id)}`
    await logRestaurant(Number(order.id), "transfer", { from: "takeaway", to_table_id: Number(target.id) }, ctx.userId)
    return
  }
  const tables = await activeTables(Number(order.id))
  const fromId = positiveId(ctx.data.from_table_id) || Number(tables[0]?.table_id)
  const from = tables.find((row: any) => Number(row.table_id) === fromId)
  if (!from) throw fail("الطاولة المصدر ليست على هذا الطلب")
  await sql`UPDATE restaurant_order_tables_tbl SET active = FALSE, released_at = NOW() WHERE order_id = ${Number(order.id)} AND table_id = ${fromId} AND active`
  await attachTable(Number(order.id), Number(target.id), Boolean(from.is_primary))
  if (from.is_primary) await sql`UPDATE restaurant_orders_tbl SET location_id = ${Number(target.location_id)} WHERE id = ${Number(order.id)}`
  await logRestaurant(Number(order.id), "transfer", { from_table_id: fromId, to_table_id: Number(target.id) }, ctx.userId)
}

async function handleMerge(ctx: Ctx, order: any) {
  const tableIds = [...new Set((Array.isArray(ctx.data.table_ids) ? ctx.data.table_ids : []).map(positiveId).filter(Boolean))] as number[]
  if (!tableIds.length) throw fail("اختر الطاولات المراد دمجها")
  if (order.order_type === "takeaway") throw fail("انقل الطلب السفري إلى طاولة أولاً ثم ادمج")
  const merged: number[] = []
  for (const tableId of tableIds) {
    const table = await targetTable(tableId, ctx.branchId, ctx.userId)
    const sourceId = Number(table.order_id) || 0
    if (sourceId === Number(order.id)) continue
    if (!sourceId) {
      await attachTable(Number(order.id), tableId, false)
      continue
    }
    // طاولة مشغولة: ينتقل طلبها كاملاً (أصنافه، دفعاته وطاولاته) إلى الطلب الحالي
    const source = await lockOpenOrder(sourceId)
    await assertOwns(ctx, source)
    const sourceTables = await activeTables(sourceId)
    await sql`UPDATE restaurant_order_items_tbl SET order_id = ${Number(order.id)}, updated_at = NOW() WHERE order_id = ${sourceId}`
    await sql`UPDATE restaurant_order_payments_tbl SET order_id = ${Number(order.id)} WHERE order_id = ${sourceId}`
    // ما رآه المطبخ من الطلب المدموج ينتقل للهدف (لا يظهر كطلب جديد يُحضَّر مرتين)
    await mergeKitchen(Number(order.id), sourceId)
    await releaseOrderTables(sourceId)
    for (const row of sourceTables) await attachTable(Number(order.id), Number(row.table_id), false)
    await sql`
      UPDATE restaurant_orders_tbl SET status = ${ORDER_STATUS.merged}, merged_into_order_id = ${Number(order.id)},
        closed_at = NOW(), closed_by = ${ctx.userId}, updated_at = NOW()
      WHERE id = ${sourceId}
    `
    await sql`UPDATE restaurant_orders_tbl SET guests = guests + ${Number(source.guests) || 0} WHERE id = ${Number(order.id)}`
    await logRestaurant(sourceId, "merged_into", { order_id: Number(order.id) }, ctx.userId)
    merged.push(sourceId)
  }
  await logRestaurant(Number(order.id), "merge", { table_ids: tableIds, merged_orders: merged }, ctx.userId)
}

async function handleUnmerge(ctx: Ctx, order: any) {
  const tableId = positiveId(ctx.data.table_id)
  const tables = await activeTables(Number(order.id))
  const row = tables.find((item: any) => Number(item.table_id) === tableId)
  if (!row) throw fail("الطاولة ليست على هذا الطلب")
  if (tables.length < 2) throw fail("الطلب على طاولة واحدة فقط؛ لا يوجد ما يُفك")
  await sql`UPDATE restaurant_order_tables_tbl SET active = FALSE, released_at = NOW() WHERE order_id = ${Number(order.id)} AND table_id = ${tableId} AND active`
  if (row.is_primary) {
    const next = tables.find((item: any) => Number(item.table_id) !== tableId)
    await sql`UPDATE restaurant_order_tables_tbl SET is_primary = TRUE WHERE order_id = ${Number(order.id)} AND table_id = ${Number(next.table_id)} AND active`
    const location = (await sql`SELECT location_id FROM restaurant_tables_tbl WHERE id = ${Number(next.table_id)}`)[0]
    if (location) await sql`UPDATE restaurant_orders_tbl SET location_id = ${Number(location.location_id)} WHERE id = ${Number(order.id)}`
  }
  await logRestaurant(Number(order.id), "unmerge", { table_id: tableId }, ctx.userId)
}

/** ينقل كميات (غير مدفوعة) من أصناف الطلب إلى طاولة أخرى: فارغة ⇐ طلب جديد، مشغولة ⇐ تُضاف لطلبها */
async function handleSplit(ctx: Ctx, order: any) {
  const lines = (Array.isArray(ctx.data.lines) ? ctx.data.lines : [])
    .map((line: any) => ({ itemId: positiveId(line.item_id), quantity: qty(line.quantity) }))
    .filter((line: any) => line.itemId && line.quantity > 0)
  if (!lines.length) throw fail("حدد الأصناف والكميات المراد فصلها")
  const target = await targetTable(positiveId(ctx.data.to_table_id), ctx.branchId, ctx.userId)
  if (Number(target.order_id) === Number(order.id)) throw fail("اختر طاولة غير طاولات الطلب الحالي")
  let targetOrderId = Number(target.order_id) || 0
  if (targetOrderId) await assertOwns(ctx, await lockOpenOrder(targetOrderId))
  else targetOrderId = await createOrder(target, ctx, 1, null, String(order.waiter_id || ctx.userId))
  const kitchenMoves: { fromItemId: number; toItemId: number; quantity: number }[] = []
  for (const line of lines) {
    const item = await orderItem(Number(order.id), line.itemId)
    const remaining = remainingQuantity(item)
    if (line.quantity > remaining + 0.00001) throw fail(`الكمية المفصولة من ${item.product_name} أكبر من غير المدفوع (${remaining})`)
    if (Math.abs(line.quantity - remaining) < 0.00001 && qty(item.paid_quantity) === 0) {
      await sql`UPDATE restaurant_order_items_tbl SET order_id = ${targetOrderId}, updated_at = NOW() WHERE id = ${Number(item.id)}`
      kitchenMoves.push({ fromItemId: Number(item.id), toItemId: Number(item.id), quantity: line.quantity })
      continue
    }
    await sql`UPDATE restaurant_order_items_tbl SET quantity = quantity - ${line.quantity}, updated_at = NOW() WHERE id = ${Number(item.id)}`
    const [copy] = await sql`
      INSERT INTO restaurant_order_items_tbl (order_id, product_id, product_code, product_name, unit_id, unit_name, price, quantity, discount, note, addons, added_by)
      SELECT ${targetOrderId}, product_id, product_code, product_name, unit_id, unit_name, price, ${line.quantity}, discount, note, addons, ${ctx.userId}
      FROM restaurant_order_items_tbl WHERE id = ${Number(item.id)}
      RETURNING id
    `
    kitchenMoves.push({ fromItemId: Number(item.id), toItemId: Number(copy.id), quantity: line.quantity })
  }
  await splitKitchen(Number(order.id), targetOrderId, kitchenMoves)
  await syncKitchen(targetOrderId)
  await touchOrder(targetOrderId)
  await logRestaurant(Number(order.id), "split", { to_table_id: Number(target.id), to_order_id: targetOrderId, lines }, ctx.userId)
  return { target_order_id: targetOrderId }
}

async function handleCancel(ctx: Ctx, order: any) {
  // طلب «جاهز من المطبخ» (kitchen_status = done): الطعام جُهّز فعلاً — إلغاؤه يحتاج صلاحية مستقلة (أو موافقة برمز تفعيل)
  if (String(order.kitchen_status || "") === "done" && !ctx.permissions.cancelReadyOrder && !(await hasPermissionApproval(ctx.userId, "restaurant", "cancelReadyOrder", ctx.request.headers.get(APPROVAL_HEADER)))) {
    throw permissionFail("cancelReadyOrder", "الطلب جاهز من المطبخ — لا توجد لديك صلاحية إلغاء طلب جاهز من المطبخ - مطاعم")
  }
  const paid = (await sql`SELECT COUNT(*)::int AS n FROM restaurant_order_payments_tbl WHERE order_id = ${Number(order.id)}`)[0]
  if (Number(paid?.n) > 0) throw fail("الطلب عليه دفعات جزئية؛ احذف الأصناف غير المدفوعة ثم أغلق الطاولة", 409)
  const reason = String(ctx.data.reason || "").trim().slice(0, 300)
  if (!reason) throw fail("سبب الإلغاء مطلوب")
  await sql`UPDATE restaurant_orders_tbl SET status = ${ORDER_STATUS.cancelled}, cancel_reason = ${reason}, closed_at = NOW(), closed_by = ${ctx.userId} WHERE id = ${Number(order.id)}`
  await releaseOrderTables(Number(order.id))
  await logRestaurant(Number(order.id), "cancel", { reason }, ctx.userId)
}

/** سطر غير مدفوع قيمته المتبقية صفر (خدمة طاولة بسعر 0، صنف مجاني، خصم 100%) */
const zeroValueRemaining = (item: any) => remainingQuantity(item) > 0.00001 && Math.abs(lineNet(num(item.price), remainingQuantity(item), num(item.discount))) < 0.005

/**
 * إغلاق الطلب كمدفوع إن لم يبقَ عليه شيء غير مدفوع. settleZeroLines (زر «إغلاق»): أسطر بقيمة صفر متبقية
 * لا تمنع الإغلاق — تُعلَّم مدفوعة (لا مبلغ عليها). كانت طلبات تبقى مفتوحة بـ«المتبقي 0» بسبب سطر خدمة طاولة بسعر 0
 * لم يدخل أي دفعة جزئية، وزر الإغلاق مخفي لوجوده.
 */
async function closeIfSettled(orderId: number, userId: string, settleZeroLines = false) {
  const unpaid = (await sql`SELECT * FROM restaurant_order_items_tbl WHERE order_id = ${orderId} AND quantity - paid_quantity > 0.00001`) as any[]
  if (unpaid.some((item) => !(settleZeroLines && zeroValueRemaining(item)))) return false
  if (unpaid.length) {
    await sql`UPDATE restaurant_order_items_tbl SET paid_quantity = quantity, updated_at = NOW() WHERE id = ANY(${unpaid.map((item) => Number(item.id))}::int[])`
    await logRestaurant(orderId, "settle_zero_lines", { items: unpaid.map((item) => ({ item_id: Number(item.id), product_name: item.product_name, quantity: remainingQuantity(item), price: num(item.price) })) }, userId)
  }
  await sql`UPDATE restaurant_orders_tbl SET status = ${ORDER_STATUS.paid}, closed_at = NOW(), closed_by = ${userId} WHERE id = ${orderId}`
  await releaseOrderTables(orderId)
  return true
}

async function handleClose(ctx: Ctx, order: any) {
  const payments = (await sql`SELECT COUNT(*)::int AS n FROM restaurant_order_payments_tbl WHERE order_id = ${Number(order.id)}`)[0]
  if (!Number(payments?.n)) throw fail("لا توجد دفعات على الطلب؛ استخدم إلغاء الطلب")
  if (!(await closeIfSettled(Number(order.id), ctx.userId, true))) throw fail("ما زالت هناك أصناف غير مدفوعة")
  await logRestaurant(Number(order.id), "close", {}, ctx.userId)
}

async function handlePrint(ctx: Ctx, order: any) {
  // طباعة الحساب = «طلب الحساب»: تظهر الطاولة للكاشير بانتظار الدفع؛ من جوال النادل تُرسل القسيمة لطابور جهاز الكاشير
  await sql`UPDATE restaurant_orders_tbl SET bill_requested_at = NOW(), bill_requested_by = ${ctx.userId} WHERE id = ${Number(order.id)}`
  const queued = await queueTickets(ctx, order, "bill")
  await logRestaurant(Number(order.id), "print", queued ? { queued_tickets: queued } : {}, ctx.userId)
  return { queued }
}

/** «جاهز» يُقبل أيضاً لطلب دُفع بالكامل قبل تجهيزه (سفري مدفوع مسبقاً) — بقية الإجراءات للطلب المفتوح فقط */
async function lockPreparedOrder(orderId: number) {
  const row = (await sql`SELECT * FROM restaurant_orders_tbl WHERE id = ${orderId} FOR UPDATE`)[0]
  if (!row) throw fail("الطلب غير موجود", 404)
  return row.status === ORDER_STATUS.paid ? row : lockOpenOrder(orderId)
}

/** «تحويل إلى جاهز» من شاشة الطلب بدل شاشة المطبخ: نفس «تم» المطبخ — صفحة QR عند الزبون تقرأ الحالة وتنبّهه بالصوت */
async function handleMarkReady(ctx: Ctx, order: any) {
  await kitchenAction({
    orderId: Number(order.id), branchId: Number(order.branch_id), action: "done", userId: ctx.userId,
    seen: ctx.data.seen === undefined ? undefined : ctx.data.seen ?? null,
  })
}

/** تحويل الطاولة لنادل آخر (مدير/مشرف): الهدف مستخدم فعّال لديه الدخول لشاشة المطعم على فرع الطلب */
async function handleAssignWaiter(ctx: Ctx, order: any) {
  const waiterId = String(ctx.data.waiter_id || "").trim()
  if (!waiterId) throw fail("اختر النادل")
  if (waiterId === String(order.waiter_id || "")) return
  const user = (await sql`SELECT user_id::text AS user_id FROM user_settings WHERE user_id::text = ${waiterId} AND COALESCE(is_active, true) LIMIT 1`)[0]
  if (!user) throw fail("المستخدم غير موجود أو موقوف")
  const membership = await sql`SELECT branch_id FROM user_branches WHERE user_id::text = ${waiterId}`
  if (membership.length && !membership.some((row: any) => Number(row.branch_id) === Number(order.branch_id))) throw fail("المستخدم لا يعمل على فرع هذه الطاولة")
  if (!(await restaurantPermissionsFor(waiterId, Number(order.branch_id))).access) throw fail("المستخدم لا يملك الدخول لشاشة المطعم")
  await sql`UPDATE restaurant_orders_tbl SET waiter_id = ${waiterId} WHERE id = ${Number(order.id)}`
  await logRestaurant(Number(order.id), "assign_waiter", { from: order.waiter_id || null, to: waiterId, from_name: await waiterName(order.waiter_id), to_name: await waiterName(waiterId) }, ctx.userId)
}

/**
 * إضافات السطر ← "المتغيرات والخصائص" في سطر الفاتورة: أول قيمة مختارة لكل مجموعة (نافذة تهيئة الصنف اختيار واحد
 * لكل خاصية)، وكل الإضافات مع ملاحظة المطبخ في ملاحظة السطر حتى لا يضيع شيء.
 */
function invoiceAttributes(item: any) {
  const addons = cleanAddons(item.addons)
  const selected: Record<string, string> = {}
  for (const addon of addons) if (addon.group && !selected[addon.group]) selected[addon.group] = addon.value
  const note = [addons.length ? addons.map((addon) => addon.value).join("، ") : "", String(item.note || "").trim()].filter(Boolean).join(" — ")
  return {
    ...(Object.keys(selected).length ? { selected_attributes: selected } : {}),
    ...(note ? { note: note.slice(0, 500) } : {}),
  }
}

/**
 * دفع كامل أو جزئي: يُصدر فاتورة كاشير (api/pos/sales) على نقطة بيع الموقع لجزء الكميات المختار، ثم يزيد paid_quantity.
 * الطلب يُغلق تلقائياً عند دفع كل الكميات. revision يمنع الدفع على نسخة قديمة من الطلب (ويجعل رقم العملية فريداً).
 */
async function handlePay(ctx: Ctx, order: any) {
  if (Number(ctx.data.revision) !== Number(order.revision)) throw fail("تغيّر الطلب من مستخدم آخر؛ تمت إعادة تحميله، راجع المبلغ وأعد الدفع", 409)
  // إعدادات البيع من الموقع نفسه (مستقلة عن نقاط بيع الكاشير وعهدته)
  const location = (await sql`SELECT * FROM restaurant_locations_tbl WHERE id = ${Number(order.location_id)}`)[0]
  if (!location) throw fail("موقع الطلب غير موجود")
  const point = await locationSalePoint(location, ctx.userId, order.order_type === "takeaway" ? "takeaway" : "dine_in")
  if (Number(point.branch_id) !== Number(order.branch_id)) throw fail("موقع الطلب يتبع فرعاً آخر")
  // مثل الكاشير: الدفع يتطلب عهدة المستخدم المفتوحة (واحدة لكل مستخدم على كل المواقع)
  const session = await getOpenRestaurantSession(Number(location.id), ctx.userId)
  if (!session) throw fail("يجب فتح أو استلام العهدة قبل الدفع")

  const items = await sql`SELECT * FROM restaurant_order_items_tbl WHERE order_id = ${Number(order.id)} ORDER BY id FOR UPDATE`
  const requested = Array.isArray(ctx.data.lines) && ctx.data.lines.length
    ? new Map<number, number>(ctx.data.lines.map((line: any) => [positiveId(line.item_id), qty(line.quantity)] as [number, number]))
    : null
  const selected: { item: any; quantity: number }[] = []
  for (const item of items) {
    const remaining = remainingQuantity(item)
    const quantity = requested ? Math.min(requested.get(Number(item.id)) ?? 0, remaining) : remaining
    if (requested && (requested.get(Number(item.id)) ?? 0) > remaining + 0.00001) throw fail(`الكمية المطلوب دفعها من ${item.product_name} أكبر من غير المدفوع (${remaining})`)
    if (quantity > 0) selected.push({ item, quantity: qty(quantity) })
  }
  // دفعة جزئية تُغطي كل ما له قيمة: الأسطر المتبقية بقيمة صفر (خدمة طاولة بسعر 0…) تدخل نفس الفاتورة بصفر
  // فيُغلق الطلب — وإلا بقيت الطاولة مفتوحة بـ«المتبقي 0» دون أي طريقة لدفعها
  if (requested && selected.length) {
    const covered = (item: any) => (selected.find((row) => Number(row.item.id) === Number(item.id))?.quantity ?? 0)
    const leftover = items.filter((item: any) => remainingQuantity(item) - covered(item) > 0.00001)
    if (leftover.length && leftover.every((item: any) => Math.abs(lineNet(num(item.price), remainingQuantity(item) - covered(item), num(item.discount))) < 0.005)) {
      for (const item of leftover) {
        const extra = qty(remainingQuantity(item) - covered(item))
        const existing = selected.find((row) => Number(row.item.id) === Number(item.id))
        if (existing) existing.quantity = qty(existing.quantity + extra)
        else selected.push({ item, quantity: extra })
      }
    }
  }
  if (!selected.length) throw fail("لا توجد كميات غير مدفوعة للدفع")
  // ولا دفع (حفظ فاتورة) لسطر صنف بلا إضافاته المطلوبة
  await assertAddonsComplete(selected.map(({ item }) => ({ product_id: Number(item.product_id), product_name: item.product_name, addons: item.addons })))

  // نسبة الخصم الفعلية من الواجهة بعد تقريب الإجمالي لخانة عشرية (lib/discount-rounding.ts)؛ تُقبل فقط إن كان
  // فرقها عن نسبة الطلب المحفوظة لا يغيّر المبلغ بأكثر من 0.05 على أسطر هذه الدفعة
  const storedDiscount = num(order.discount_percent)
  const effective = ctx.data.discount_effective === undefined || ctx.data.discount_effective === null ? null : num(ctx.data.discount_effective)
  const selectedGross = selected.reduce((sum, { item, quantity }) => sum + num(item.price) * quantity, 0)
  const discountPercent = storedDiscount > 0 && effective != null && effective >= 0 && Math.abs(effective - storedDiscount) * selectedGross / 100 <= 0.0501 ? effective : storedDiscount
  if (discountPercent > 0 && !ctx.permissions.discount) throw permissionFail("discount", "لا توجد لديك صلاحية إدخال خصم - مطاعم")
  const productIds = [...new Set(selected.map(({ item }) => Number(item.product_id)))]
  const accounts = new Map<number, number>((await sql`SELECT id, selling_account_id FROM products WHERE id = ANY(${productIds}::int[])`)
    .map((row: any) => [Number(row.id), Number(row.selling_account_id) || 0] as [number, number]))
  const customerId = positiveId(ctx.data.customer_id) || positiveId(order.customer_id) || null
  const customer = customerId ? (await sql`SELECT id, name FROM account_tbl WHERE id = ${customerId} AND COALESCE(status, 1) <> 3`)[0] : null
  const tables = await sql`
    SELECT t.name FROM restaurant_order_tables_tbl ot JOIN restaurant_tables_tbl t ON t.id = ot.table_id
    WHERE ot.order_id = ${Number(order.id)} AND ot.active ORDER BY ot.is_primary DESC, t.sort_order, t.id
  `
  const tableNames = tables.map((row: any) => row.name).join(" + ")
  const settings = await loadStoredSettings()
  const now = localDateTime()
  const body = {
    pos_client_sale_id: `restaurant-${Number(order.id)}-r${Number(order.revision)}`,
    pos_customer_id: customer ? Number(customer.id) : null,
    pos_mode: "sale",
    cashier_action: "حفظ فاتورة",
    vch_date: now,
    manual_date: now.slice(0, 10),
    due_date: now.slice(0, 10),
    account_id: customer ? Number(customer.id) : null,
    customer_name: customer ? String(customer.name) : "عميل نقدي",
    rate: 1,
    discount_type: "percentage",
    discount_value: discountPercent,
    vat_percent: Math.max(0, Number(settings.tax_rate || 0)),
    vat_classification_id: 1,
    invoice_type: 1,
    vat_included: false,
    is_maqasa: false,
    status: 2,
    note: `${location.name} - ${order.order_type === "takeaway" ? `سفري${order.takeaway_name ? ` ${order.takeaway_name}` : ""}` : `طاولة ${tableNames}`} - طلب ${order.order_no}${requested ? " (دفعة جزئية)" : ""}`,
    insert_user: Number(ctx.userId) || null,
    pos_payments: Array.isArray(ctx.data.pos_payments) ? ctx.data.pos_payments : [],
    // عضو النقاط الذهبية (lib/loyalty.ts) — الكسب والصرف في _sale-core
    loyalty_member_id: Number(ctx.data.loyalty_member_id) > 0 ? Number(ctx.data.loyalty_member_id) : null,
    cash_change_amount: num(ctx.data.cash_change_amount),
    cash_currency_amounts: Array.isArray(ctx.data.cash_currency_amounts) ? ctx.data.cash_currency_amounts : undefined,
    items: selected.map(({ item, quantity }) => ({
      product_id: Number(item.product_id), item_id: Number(item.product_id), product_code: item.product_code, product_name: item.product_name,
      item_name: item.product_name, unit_id: Number(item.unit_id) || null, unit_name: item.unit_name, unit: item.unit_name,
      quantity, qnty: quantity, unit_price: num(item.price), price: num(item.price), discount_percent: num(item.discount), discount: num(item.discount),
      total_price: lineNet(num(item.price), quantity, num(item.discount)), line_amount: lineNet(num(item.price), quantity, num(item.discount)),
      account_id: accounts.get(Number(item.product_id)) || null,
      ...invoiceAttributes(item),
    })),
  }
  // توابع «عدم الاظهار في فواتير المطعم» لا تُضاف لطلب الطاولة — تُضاف هنا لفاتورة الدفع (بسعر صفر، تُخصم من المخزون)
  body.items.push(...await hiddenRelatedLines(selected.map(({ item, quantity }) => ({ productId: Number(item.product_id), quantity })), accounts))
  // «عمل سند انتاج تلقائيا عند حفظ الفاتورة»: قبل الفاتورة وداخل نفس المعاملة — الصنف المنتَج يدخل المستودع ثم تُخرجه الفاتورة
  // (وإلا رُفض بيعه برصيد صفر). فشل الانتاج لا يوقف الدفع: يُنفَّذ داخل SAVEPOINT فيُتراجع عنه وحده، ويُكمل الدفع بلا سند
  // انتاج (يُسجَّل السبب في سجل المطعم ويُعاد للشاشة production_error).
  let production: { id: number; code: string } | null = null
  let productionError: string | null = null
  if (location.auto_production === true) {
    await sql`SAVEPOINT restaurant_auto_production`
    try {
      production = await autoProduceForSale(ctx.request, {
        userId: ctx.userId, branchId: Number(point.branch_id), warehouseId: Number(point.main_warehouse_id), date: now.slice(0, 10),
        lines: body.items.map((item: any) => ({ productId: Number(item.product_id), unitId: Number(item.unit_id) || null, quantity: Number(item.quantity) })),
        note: `انتاج تلقائي — مطعم ${location.name} طلب ${order.order_no}`,
      })
      await sql`RELEASE SAVEPOINT restaurant_auto_production`
    } catch (error) {
      await sql`ROLLBACK TO SAVEPOINT restaurant_auto_production`
      production = null
      productionError = error instanceof Error ? error.message : "تعذر إنشاء سند الانتاج"
      console.warn(`[restaurant] auto production skipped for order ${order.order_no}: ${productionError}`)
    }
  }
  // نفس محرك فاتورة الكاشير (فاتورة + سند قبض + شيكات) بلا عهدة كاشير
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`pos-sale:${body.pos_client_sale_id}`}))`
  const response = await savePosSaleCore(ctx.request, body, {
    userId: ctx.userId, point, session: null, clientSaleId: body.pos_client_sale_id,
    discountOverride: { scope: "restaurant", allowed: async (percent) => ctx.permissions.overrideDiscount === true || hasPermissionApproval(ctx.userId, "restaurant", "overrideDiscount", ctx.request.headers.get(APPROVAL_HEADER), undefined, discountWithinApproval(percent)) },
  })
  const saved = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(fail(String(saved?.error || "تعذر حفظ فاتورة الطاولة"), response.status), saved?.permission_required ? { permission_required: saved.permission_required } : {})
  if (saved?.duplicate) throw fail("هذه الدفعة سُجّلت مسبقاً؛ حدّث الشاشة", 409)
  // رقم الوردية GUID على الفاتورة مثل الكاشير (وردية المطعم بدل عهدة نقطة البيع)
  const voucher = (await sql`UPDATE voucher_header_tbl SET shift_guid = ${String(session.shift_guid)}::uuid WHERE id = ${Number(saved.id)} RETURNING id, vch_code, amount`)[0]
  await recordRestaurantSaleCash(session, point, body, String(voucher?.vch_code || ""), ctx.userId)
  // إلغاء الفاتورة لاحقاً يلغي سند الانتاج التلقائي معها (cancelAutoProductionForSale في إلغاء سند المبيعات)
  if (production) await linkAutoProductionToSale(production.id, Number(voucher?.id) || 0)
  for (const { item, quantity } of selected) {
    await sql`UPDATE restaurant_order_items_tbl SET paid_quantity = paid_quantity + ${quantity}, updated_at = NOW() WHERE id = ${Number(item.id)}`
  }
  await sql`
    INSERT INTO restaurant_order_payments_tbl (order_id, session_id, voucher_id, vch_code, amount, lines, user_id)
    VALUES (${Number(order.id)}, ${Number(session.id)}, ${Number(voucher?.id) || null}, ${String(voucher?.vch_code || saved.vch_code || "")}, ${num(voucher?.amount)},
            ${JSON.stringify(selected.map(({ item, quantity }) => ({ item_id: Number(item.id), product_id: Number(item.product_id), quantity })))}::jsonb, ${ctx.userId})
  `
  if (customer) await sql`UPDATE restaurant_orders_tbl SET customer_id = ${Number(customer.id)} WHERE id = ${Number(order.id)}`
  const closed = await closeIfSettled(Number(order.id), ctx.userId)
  await logRestaurant(Number(order.id), "pay", { voucher_id: Number(voucher?.id), vch_code: voucher?.vch_code, amount: num(voucher?.amount), partial: !closed, ...(production ? { production_code: production.code } : {}), ...(productionError ? { production_error: productionError } : {}) }, ctx.userId)
  return {
    voucher_id: Number(voucher?.id) || null,
    vch_code: String(voucher?.vch_code || saved.vch_code || ""),
    amount: num(voucher?.amount),
    closed,
    receipt_vch_code: saved.receipt_vch_code || null,
    loyalty: saved.loyalty || null,
    production_code: production?.code || null,
    production_error: productionError,
  }
}

const HANDLERS: Record<string, (ctx: Ctx, order: any) => Promise<any>> = {
  update_order: handleUpdateOrder,
  add_items: handleAddItems,
  update_item: handleUpdateItem,
  remove_item: handleRemoveItem,
  transfer: handleTransfer,
  merge: handleMerge,
  unmerge: handleUnmerge,
  split: handleSplit,
  cancel: handleCancel,
  close: handleClose,
  pay: handlePay,
  print: handlePrint,
  assign_waiter: handleAssignWaiter,
  mark_ready: handleMarkReady,
}

export async function POST(request: NextRequest) {
  try {
    if (!(await getSessionUser(request))) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureRestaurantTables()
    const data = await request.json()
    const action = String(data?.action || "")
    const required = ACTION_PERMISSIONS[action]
    if (!required) return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })

    let branchId: number, locationId: number
    if (action === "open_takeaway") {
      const location = (await sql`SELECT branch_id FROM restaurant_locations_tbl WHERE id = ${positiveId(data.location_id)} AND status <> 3`)[0]
      if (!location) return NextResponse.json({ error: "الموقع غير موجود" }, { status: 404 })
      branchId = Number(location.branch_id)
      locationId = positiveId(data.location_id)
    } else if (action === "open") {
      const table = await tableWithState(positiveId(data.table_id))
      if (!table) return NextResponse.json({ error: "الطاولة غير موجودة" }, { status: 404 })
      branchId = Number(table.branch_id)
      locationId = Number(table.location_id)
    } else {
      const row = (await sql`SELECT branch_id, location_id FROM restaurant_orders_tbl WHERE id = ${positiveId(data.order_id)}`)[0]
      if (!row) return NextResponse.json({ error: "الطلب غير موجود" }, { status: 404 })
      branchId = Number(row.branch_id)
      locationId = Number(row.location_id)
    }
    const auth = await authorizeRestaurant(request, required, branchId)
    if (!auth.ok) return auth.response
    // مستخدمو المواقع: موقع مقيّد بمستخدمين ⇐ لا يعمل عليه غيرهم
    await assertLocationAccess(auth.userId, locationId)
    // سجل حركات الشاشة على أسطر لم تُرسل بعد (حذف/تخفيض/خصم/خروج دون إرسال) — لمراقبة المطعم فقط، لا يغيّر الطلب
    if (action === "log") {
      const event = String(data?.event || "")
      if (!CLIENT_LOG_EVENTS.has(event)) return NextResponse.json({ error: "حركة غير معروفة" }, { status: 400 })
      const raw = data?.details && typeof data.details === "object" ? data.details : {}
      const line = (item: any) => ({ product_id: positiveId(item?.product_id) || null, product_name: String(item?.product_name || "").slice(0, 200), quantity: Number(item?.quantity) || 0, price: Number(item?.price) || 0, unit_name: String(item?.unit_name || "").slice(0, 60) })
      const details = event === "pending_discard"
        ? { items: (Array.isArray(raw.items) ? raw.items : []).slice(0, 200).map(line), total: Number(raw.total) || 0, reason: String(raw.reason || "").slice(0, 60) || undefined, client_ref: String(raw.client_ref || "").slice(0, 80) || undefined }
        : { ...line(raw), from: Number(raw.from) || 0, discount: Number(raw.discount) || 0, discount_from: Number(raw.discount_from) || 0 }
      // 2026-12-14: نفس الحركة قد تصل مرتين (عند إغلاق الصفحة ثم عند فتحها التالي من الجهاز) ⇐ client_ref يمنع التكرار
      const clientRef = (details as any).client_ref
      if (clientRef && (await sql`SELECT 1 FROM restaurant_order_log_tbl WHERE order_id = ${positiveId(data.order_id)} AND action = ${event} AND details->>'client_ref' = ${clientRef} LIMIT 1`).length) return NextResponse.json({ ok: true, duplicate: true })
      await logRestaurant(positiveId(data.order_id), event, details, auth.userId)
      return NextResponse.json({ ok: true })
    }
    // موافقة برمز تفعيل على "إدخال خصم" تُحتسب لهذا الطلب فقط حين يحمل خصماً (الموافقة لمرة واحدة فلا تُستهلك بلا داعٍ)
    const carriesDiscount = action === "pay" || data?.discount_percent !== undefined || data?.discount !== undefined || (Array.isArray(data?.items) && data.items.some((item: any) => Number(item?.discount) > 0))
    if (!auth.permissions.discount && carriesDiscount && await hasPermissionApproval(auth.userId, "restaurant", "discount", request.headers.get(APPROVAL_HEADER))) auth.permissions.discount = true
    const ctx: Ctx = { userId: auth.userId, branchId, permissions: auth.permissions, data, request }

    if (action === "pay") {
      // تهيئة جداول الفاتورة قبل فتح المعاملة (كما في api/pos/sales) حتى لا تحجز أوامر DDL أقفالاً طوال الحفظ
      await ensureSalesTables(); await ensurePosTables(); await ensureVoucherTables(); await ensureStockVoucherTables(); await ensureDiscountCardTables(); await ensureRestaurantCustodyTables(); await ensureProductionTables()
      await loadStoredSettings()
    }

    const result = await withTenantTransaction(async () => {
      if (action === "open") return handleOpen(ctx)
      if (action === "open_takeaway") return handleOpenTakeaway(ctx)
      const order = action === "mark_ready" ? await lockPreparedOrder(positiveId(data.order_id)) : await lockOpenOrder(positiveId(data.order_id))
      if (OWNED_ACTIONS.has(action)) await assertOwns(ctx, order)
      const extra = await HANDLERS[action](ctx, order)
      // شاشة المطبخ: أول إرسال/تعديل بعد ما رآه المطبخ/إلغاء الطلب وهو قيد التحضير (lib/restaurant-kitchen.ts)
      if (KITCHEN_SYNC_ACTIONS.has(action)) await syncKitchen(Number(order.id))
      if (action !== "print") await touchOrder(Number(order.id))
      return { order_id: Number(order.id), ...(extra || {}) }
    })
    const order = await loadOrder(Number(result.order_id))
    return NextResponse.json({ ...result, order })
  } catch (error) {
    const status = errorStatus(error)
    if (status >= 500) console.error("restaurant order POST", error)
    const permissionRequired = (error as { permission_required?: unknown })?.permission_required
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تنفيذ العملية", ...(permissionRequired ? { permission_required: permissionRequired } : {}) }, { status })
  }
}
