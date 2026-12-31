import { licensedChecker } from "@/lib/company-license"
import sql, { isPortalTenantDb, resolveCurrentDbName, withTenantDb } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { getSystemSettings } from "@/lib/system-settings"
import { addonsPriceDelta, variantsFromPrice } from "@/lib/attribute-prices"
import { cleanAddons, ensureRestaurantTables, locationSalePoint } from "@/lib/restaurant"

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// الطلب الذاتي عبر QR على الطاولة (2026-12-06):
//   • كل طاولة لها رمز سري (restaurant_tables_tbl.qr_secret) ⇐ الرابط /t/<base64url(قاعدة الشركة)>.<السر> مطبوع QR على الطاولة.
//   • الصفحة العامة (بلا دخول) تعرض قائمة الموقع بأسعاره (نفس كتالوج المطعم — فئة سعر الطاولات) ويرسل الزبون طلباً.
//   • الطلب لا يذهب للمطبخ مباشرة: يُحفظ في restaurant_guest_requests_tbl «بانتظار التأكيد» ويظهر في شاشة المطعم
//     (مع بيانات لوحة الطاولات)، فيقبله الموظف (فتح الطاولة + إرسال للمطبخ بالمسار العادي) أو يعدّله أو يرفضه.
//   • الأسعار تُحسب في الخادم دائماً (لا يُوثق بسعر يرسله المتصفح). الدفع عند الكاشير كالمعتاد.
//   • تشغيل الخدمة لكل موقع: restaurant_locations_tbl.guest_ordering.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export class GuestOrderError extends Error {
  /** code: رمز آلي للواجهة (verify_required ⇐ جوال مسجّل يلزم التحقق منه) */
  constructor(message: string, public status = 400, public code?: string) { super(message) }
}

export type GuestRequestKind = "order" | "waiter" | "bill"
export type GuestLine = { product_id: number; name: string; unit_id: number | null; unit_name: string; price: number; quantity: number; note: string; addons: { group: string; value: string }[] }

export async function ensureGuestOrderTables() {
  await ensureRestaurantTables()
  return runSchemaOnce("lib/restaurant-guest-orders.ts#ensureGuestOrderTables", async () => {
    await sql`ALTER TABLE restaurant_tables_tbl ADD COLUMN IF NOT EXISTS qr_secret VARCHAR(64)`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS restaurant_tables_qr_secret_uq ON restaurant_tables_tbl (qr_secret) WHERE qr_secret IS NOT NULL`
    await sql`ALTER TABLE restaurant_locations_tbl ADD COLUMN IF NOT EXISTS guest_ordering BOOLEAN NOT NULL DEFAULT FALSE`
    await sql`
      CREATE TABLE IF NOT EXISTS restaurant_guest_requests_tbl (
        id SERIAL PRIMARY KEY,
        kind VARCHAR(10) NOT NULL DEFAULT 'order',
        table_id INTEGER NOT NULL,
        location_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        lines JSONB NOT NULL DEFAULT '[]'::jsonb,
        total NUMERIC(18,2) NOT NULL DEFAULT 0,
        note TEXT,
        status VARCHAR(12) NOT NULL DEFAULT 'pending',
        device_key VARCHAR(64),
        client_ip VARCHAR(64),
        order_id INTEGER,
        handled_by VARCHAR(50),
        handled_at TIMESTAMPTZ,
        reject_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS restaurant_guest_requests_pending_idx ON restaurant_guest_requests_tbl (branch_id, status, created_at)`
    await sql`CREATE INDEX IF NOT EXISTS restaurant_guest_requests_device_idx ON restaurant_guest_requests_tbl (table_id, device_key, created_at DESC)`
    // 2026-12-23 رابط/QR الموقع للطلب السفري (لأي زبون — بلا طاولة): سر على الموقع، والطلب يُحفظ بـ table_id = 0
    // ويقبله الموظف بفتح طلب سفري جديد (restaurant-pos.tsx acceptGuest). اسم الزبون وجواله مطلوبان لتمييز الطلب
    await sql`ALTER TABLE restaurant_locations_tbl ADD COLUMN IF NOT EXISTS qr_secret VARCHAR(64)`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS restaurant_locations_qr_secret_uq ON restaurant_locations_tbl (qr_secret) WHERE qr_secret IS NOT NULL`
    await sql`ALTER TABLE restaurant_guest_requests_tbl ADD COLUMN IF NOT EXISTS customer_name VARCHAR(150)`
    await sql`ALTER TABLE restaurant_guest_requests_tbl ADD COLUMN IF NOT EXISTS phone VARCHAR(30)`
  })
}

// ───────── الرمز ─────────
const base64url = (text: string) => Buffer.from(text, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
const fromBase64url = (value: string) => Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")

export function newTableSecret() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

export const guestTableToken = (dbName: string, secret: string) => `${base64url(dbName)}.${secret}`

export function parseGuestToken(token: string): { dbName: string; secret: string } | null {
  const match = /^([A-Za-z0-9_-]{2,120})\.([0-9a-f]{32})$/.exec(String(token || ""))
  if (!match) return null
  const dbName = fromBase64url(match[1])
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) return null
  return { dbName, secret: match[2] }
}

/** takeaway: رابط الموقع (لا طاولة) — id = 0 */
export type GuestTable = { id: number; name: string; location_id: number; location_name: string; branch_id: number; location: any; takeaway: boolean }

/** ينفّذ fn على قاعدة شركة الرمز بعد التحقق من الطاولة وأن الطلب الذاتي مفعّل لموقعها */
export async function withGuestTable<T>(token: string, fn: (table: GuestTable) => Promise<T>): Promise<T> {
  const parsed = parseGuestToken(token)
  if (!parsed || !(await isPortalTenantDb(parsed.dbName))) throw new GuestOrderError("الرابط غير صالح", 404)
  return withTenantDb(parsed.dbName, async () => {
    await ensureGuestOrderTables()
    const [row] = await sql`
      SELECT t.id, t.name, t.location_id, t.status AS table_status, l.name AS location_name, l.branch_id, l.status AS location_status, to_jsonb(l) AS location
      FROM restaurant_tables_tbl t JOIN restaurant_locations_tbl l ON l.id = t.location_id
      WHERE t.qr_secret = ${parsed.secret}` as any[]
    if (!row) {
      // رابط الموقع (طلب سفري لأي زبون)
      const [location] = await sql`SELECT l.id, l.name, l.branch_id, l.status, to_jsonb(l) AS location FROM restaurant_locations_tbl l WHERE l.qr_secret = ${parsed.secret}` as any[]
      if (!location || Number(location.status) !== 1) throw new GuestOrderError("الرابط غير صالح أو أُلغي", 404)
      if (location.location?.guest_ordering !== true) throw new GuestOrderError("الطلب الأونلاين غير مفعّل حالياً لهذا المطعم", 403)
      if (!(await licensedChecker("restaurant_locations"))(location.id)) throw new GuestOrderError("الطلب الأونلاين غير مفعّل حالياً لهذا المطعم", 403)
      return fn({ id: 0, name: "سفري", location_id: Number(location.id), location_name: String(location.name), branch_id: Number(location.branch_id), location: location.location, takeaway: true })
    }
    if (Number(row.table_status) !== 1 || Number(row.location_status) !== 1) throw new GuestOrderError("الرابط غير صالح أو أُلغي — اطلب المساعدة من النادل", 404)
    if (row.location?.guest_ordering !== true) throw new GuestOrderError("الطلب الذاتي غير مفعّل حالياً لهذا المكان — اطلب من النادل", 403)
    if (row.location?.takeaway_only === true) throw new GuestOrderError("هذا الموقع يعمل بطلبات السفري فقط", 403)
    if (!(await licensedChecker("restaurant_locations"))(row.location_id)) throw new GuestOrderError("الطلب الذاتي غير مفعّل حالياً لهذا المكان — اطلب من النادل", 403)
    return fn({ id: Number(row.id), name: String(row.name), location_id: Number(row.location_id), location_name: String(row.location_name), branch_id: Number(row.branch_id), location: row.location, takeaway: false })
  })
}

/** رمز الطاولة (يُنشأ عند أول طلب، أو جديد عند regenerate — فيبطل الرمز المطبوع السابق) */
export async function tableQrToken(tableId: number, regenerate = false) {
  await ensureGuestOrderTables()
  const [row] = await sql`SELECT qr_secret FROM restaurant_tables_tbl WHERE id = ${tableId}` as any[]
  if (!row) throw new GuestOrderError("الطاولة غير موجودة", 404)
  let secret = String(row.qr_secret || "")
  if (!secret || regenerate) {
    secret = newTableSecret()
    await sql`UPDATE restaurant_tables_tbl SET qr_secret = ${secret} WHERE id = ${tableId}`
  }
  return guestTableToken(await resolveCurrentDbName(), secret)
}

/** رمز رابط الموقع للطلب السفري (يُنشأ عند أول طلب، أو جديد عند regenerate — فيبطل الرمز المنشور سابقاً) */
export async function locationQrToken(locationId: number, regenerate = false) {
  await ensureGuestOrderTables()
  const [row] = await sql`SELECT qr_secret FROM restaurant_locations_tbl WHERE id = ${locationId} AND status <> 3` as any[]
  if (!row) throw new GuestOrderError("الموقع غير موجود", 404)
  let secret = String(row.qr_secret || "")
  if (!secret || regenerate) {
    secret = newTableSecret()
    await sql`UPDATE restaurant_locations_tbl SET qr_secret = ${secret} WHERE id = ${locationId}`
  }
  return guestTableToken(await resolveCurrentDbName(), secret)
}

// ───────── القائمة ─────────
export type GuestMenuItem = {
  id: number; name: string; category: string; unit_id: number | null; unit_name: string; price: number; has_image: boolean
  /** سعر «يبدأ من» (صنف مسعّر بقيم خصائصه — سعره 0 بفئة السعر) */
  from_price: number
  addon_groups: { name: string; values: string[]; prices: Record<string, number> }[]
}

type MenuDiag = { price_category_id: number; price_category: string; priced_rows: number }
const menuCache = new Map<string, { at: number; items: GuestMenuItem[]; currency: string; catalogCount: number; diag?: MenuDiag }>()
const MENU_TTL_MS = 2 * 60_000

/** أصناف الموقع بأسعار «فئة السعر للطاولات» (نفس كتالوج شاشة المطعم)، الأصناف ذات السعر فقط — مخزّنة دقيقتين */
export async function guestMenu(table: GuestTable) {
  const key = `${await resolveCurrentDbName()}:${table.location_id}:${table.takeaway ? "takeaway" : "dine_in"}:${String(table.location?.updated_at || "")}`
  const cached = menuCache.get(key)
  if (cached && Date.now() - cached.at < MENU_TTL_MS) return cached
  const { buildPosCatalog } = await import("@/app/api/pos/_catalog")
  // مستخدم الكتالوج (لحسابات الموقع وقائمة الذمم المحجوبة — لا تُعرض للزبون): منشئ الموقع، وإلا «لا مستخدم» (0 — أعمدة رقمية)
  const owner = String(table.location?.created_by || "").trim() || "0"
  const point = await locationSalePoint(table.location, owner, table.takeaway ? "takeaway" : "dine_in")
  const catalog = await buildPosCatalog(point, 0, owner, Number(point.price_category_id))
  // «عدم اظهار المجموعة للعامة»: أصناف المجموعة المخفية لا تظهر للزبون ولا تُقبل في طلبه (التحقق يقرأ نفس القائمة)
  const all = (catalog.products as any[]).filter((product) => product.hidden_public !== true)
  const items: GuestMenuItem[] = all
    .map((product) => ({
      id: Number(product.id),
      name: String(product.product_name || ""),
      category: String(product.category_name || "غير مصنف"),
      unit_id: Number(product.unit_id) || null,
      unit_name: String(product.unit_name || ""),
      price: Math.round((Number(product.first_price) || 0) * 100) / 100,
      has_image: Boolean(product.product_image),
      addon_groups: (Array.isArray(product.addon_groups) ? product.addon_groups : []).map((group: any) => ({
        name: String(group.name || ""), values: (group.values || []).map(String), prices: group.prices && typeof group.prices === "object" ? group.prices : {},
      })),
    }))
    // صنف سعره 0 بفئة السعر لكن قيم خصائصه مسعّرة («المتغيرات والخصائص») يظهر بسعر «يبدأ من»
    .map((item) => ({ ...item, from_price: item.price > 0 ? item.price : variantsFromPrice(item.price, item.addon_groups) }))
    .filter((item) => item.from_price > 0 && item.name)
  // catalogCount: أصناف مستودع الموقع قبل استبعاد الأصناف بلا سعر — لتوضيح سبب القائمة الفارغة
  // قائمة فارغة: فئة السعر المستخدمة فعلاً وعدد أسعارها المسجلة — تُعرض في رسالة الصفحة لتحديد السبب بدقة
  let diag: MenuDiag | undefined
  if (!items.length) {
    const categoryId = Number(point.price_category_id) || 0
    const [row] = await sql`
      SELECT (SELECT name FROM pricecategory WHERE id = ${categoryId}) AS name,
        (SELECT COUNT(*) FROM product_prices WHERE price_category_id = ${categoryId} AND price > 0)::int AS priced
    `.catch(() => [null]) as any[]
    diag = { price_category_id: categoryId, price_category: String(row?.name || ""), priced_rows: Number(row?.priced || 0) }
    console.warn(`[guest-menu] empty menu for location ${table.location_id} (${table.takeaway ? "takeaway" : "dine_in"}): ${all.length} catalog products, price category ${categoryId} has ${diag.priced_rows} priced rows`)
  }
  const entry = { at: Date.now(), items, currency: String(point.currency_code || ""), catalogCount: all.length, diag }
  menuCache.set(key, entry)
  if (menuCache.size > 200) menuCache.delete(menuCache.keys().next().value as string)
  return entry
}

export async function guestCompany() {
  const settings = await getSystemSettings()
  return { name: String(settings.company_name ?? ""), logo: String(settings.company_logo ?? "") }
}

// ───────── الإرسال ─────────
const DEVICE_RE = /^[A-Za-z0-9_-]{8,64}$/

export async function submitGuestRequest(table: GuestTable, input: any, clientIp: string) {
  // رابط السفري: طلبات أصناف فقط (لا نادل ولا حساب)، باسم وجوال الزبون
  const kind: GuestRequestKind = !table.takeaway && (input?.kind === "waiter" || input?.kind === "bill") ? input.kind : "order"
  const customerName = String(input?.customer_name || "").trim().slice(0, 150)
  const phone = String(input?.phone || "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d+]/g, "").slice(0, 30)
  if (table.takeaway && customerName.length < 2) throw new GuestOrderError("اكتب اسمك")
  if (table.takeaway && phone.replace(/\D/g, "").length < 9) throw new GuestOrderError("اكتب رقم جوال صحيح")
  const device = String(input?.device || "")
  if (!DEVICE_RE.test(device)) throw new GuestOrderError("طلب غير صالح")
  // حماية من الإزعاج: 6 طلبات لكل جهاز خلال 10 دقائق، و30 طلباً معلقاً للطاولة
  const [limits] = await sql`
    SELECT COUNT(*) FILTER (WHERE device_key = ${device} AND created_at > NOW() - INTERVAL '10 minutes')::int AS recent,
           COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
           COUNT(*) FILTER (WHERE status = 'pending' AND kind = ${kind} AND kind <> 'order' AND created_at > NOW() - INTERVAL '2 minutes')::int AS same_call
    FROM restaurant_guest_requests_tbl WHERE table_id = ${table.id} AND location_id = ${table.location_id}` as any[]
  if (Number(limits?.recent) >= 6) throw new GuestOrderError("أرسلت طلبات كثيرة — انتظر قليلاً أو اطلب من النادل", 429)
  if (Number(limits?.pending) >= 30) throw new GuestOrderError("توجد طلبات كثيرة بانتظار التأكيد على هذه الطاولة", 429)
  if (Number(limits?.same_call) > 0) return { id: 0, duplicate: true }

  let lines: GuestLine[] = []
  let total = 0
  if (kind === "order") {
    const raw = Array.isArray(input?.lines) ? input.lines.slice(0, 60) : []
    if (!raw.length) throw new GuestOrderError("السلة فارغة")
    const menu = await guestMenu(table)
    const byId = new Map(menu.items.map((item) => [item.id, item]))
    for (const entry of raw) {
      const item = byId.get(Number(entry?.product_id))
      if (!item) throw new GuestOrderError("أحد الأصناف لم يعد متاحاً — حدّث القائمة")
      const quantity = Math.trunc(Number(entry?.quantity) || 0)
      if (quantity < 1 || quantity > 50) throw new GuestOrderError(`كمية ${item.name} غير صالحة`)
      const addons = cleanAddons(entry?.addons).filter((addon) => item.addon_groups.some((group) => group.name === addon.group && group.values.includes(addon.value)))
      const missing = item.addon_groups.filter((group) => !addons.some((addon) => addon.group === group.name)).map((group) => group.name)
      if (missing.length) throw new GuestOrderError(`اختر ${missing.join("، ")} لـ ${item.name}`)
      const price = Math.round((item.price + addonsPriceDelta(item.addon_groups, addons)) * 100) / 100
      if (!(price > 0)) throw new GuestOrderError(`${item.name}: الاختيار المحدد بلا سعر — اختر غيره`)
      lines.push({ product_id: item.id, name: item.name, unit_id: item.unit_id, unit_name: item.unit_name, price, quantity, note: String(entry?.note || "").trim().slice(0, 200), addons })
      total += price * quantity
    }
  }
  const note = String(input?.note || "").trim().slice(0, 300) || null
  const [row] = await sql`
    INSERT INTO restaurant_guest_requests_tbl (kind, table_id, location_id, branch_id, lines, total, note, device_key, client_ip, customer_name, phone)
    VALUES (${kind}, ${table.id}, ${table.location_id}, ${table.branch_id}, ${JSON.stringify(lines)}::jsonb, ${Math.round(total * 100) / 100}, ${note}, ${device}, ${clientIp.slice(0, 64)}, ${table.takeaway ? customerName : null}, ${table.takeaway ? phone : null})
    RETURNING id` as any[]
  return { id: Number(row.id) }
}

/** طلبات هذا الجهاز على الطاولة (آخر 12 ساعة) مع حالتها — للزبون */
export async function guestRequestsForDevice(table: GuestTable, device: string) {
  if (!DEVICE_RE.test(device)) return []
  const rows = await sql`
    SELECT r.id, r.kind, r.lines, r.total, r.status, r.reject_reason, r.created_at, o.kitchen_status, o.status AS order_status
    FROM restaurant_guest_requests_tbl r LEFT JOIN restaurant_orders_tbl o ON o.id = r.order_id
    WHERE r.table_id = ${table.id} AND r.location_id = ${table.location_id} AND r.device_key = ${device} AND r.created_at > NOW() - INTERVAL '12 hours'
    ORDER BY r.id DESC LIMIT 20` as any[]
  return rows.map((row) => ({
    id: Number(row.id), kind: row.kind, lines: row.lines, total: Number(row.total) || 0, created_at: row.created_at,
    reject_reason: row.reject_reason || null,
    // الدفع وحده لا يعني «جاهز»: طلب مدفوع ما زال قيد التحضير يبقى كذلك حتى «تم» المطبخ أو «تحويل إلى جاهز»
    // للزبون: بانتظار التأكيد ← قيد التحضير ← جاهز (المطبخ أنهى) / مرفوض / تم (نداء نادل أو حساب)
    status: row.status === "rejected" ? "rejected"
      : row.status === "pending" ? "pending"
      : row.kind !== "order" ? "done"
      : row.kitchen_status === "done" || (row.order_status === "paid" && !["new", "changed"].includes(row.kitchen_status)) ? "ready" : "preparing",
  }))
}

// ───────── جانب الموظفين ─────────
/** طلبات QR دُفعت بالكامل (أُغلقت) وزبونها ما زال ينتظر «جاهز» — تبقى على لوحة الطاولات بزر «تحويل إلى جاهز» */
export async function paidWaitingOrders(branchId: number) {
  await ensureGuestOrderTables()
  const rows = await sql`
    SELECT o.id AS order_id, o.order_no, o.takeaway_name, o.location_id, o.closed_at, o.kitchen_status, o.kitchen_changed_at,
           (SELECT string_agg(DISTINCT t.name, ' + ') FROM restaurant_order_tables_tbl ot JOIN restaurant_tables_tbl t ON t.id = ot.table_id WHERE ot.order_id = o.id) AS table_names
    FROM restaurant_orders_tbl o
    WHERE o.branch_id = ${branchId} AND o.status = 'paid' AND o.kitchen_status IN ('new', 'changed') AND o.closed_at > NOW() - INTERVAL '12 hours'
      AND EXISTS (SELECT 1 FROM restaurant_guest_requests_tbl r WHERE r.order_id = o.id AND r.kind = 'order')
    ORDER BY o.closed_at
    LIMIT 60` as any[]
  return rows.map((row) => ({ ...row, order_id: Number(row.order_id), location_id: Number(row.location_id) }))
}
export async function pendingGuestRequests(branchId: number) {
  await ensureGuestOrderTables()
  const rows = await sql`
    SELECT r.id, r.kind, r.table_id, r.location_id, r.lines, r.total, r.note, r.created_at, r.customer_name, r.phone, COALESCE(t.name, '') AS table_name, l.name AS location_name
    FROM restaurant_guest_requests_tbl r
    LEFT JOIN restaurant_tables_tbl t ON t.id = r.table_id
    JOIN restaurant_locations_tbl l ON l.id = r.location_id
    WHERE r.branch_id = ${branchId} AND r.status = 'pending' AND r.created_at > NOW() - INTERVAL '12 hours'
    ORDER BY r.created_at
    LIMIT 100` as any[]
  return rows.map((row) => ({ ...row, id: Number(row.id), table_id: Number(row.table_id), location_id: Number(row.location_id), total: Number(row.total) || 0 }))
}
