import { licensedChecker } from "@/lib/company-license"
import sql, { isPortalTenantDb, resolveCurrentDbName, withTenantDb } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { addonsPriceDelta, variantsFromPrice } from "@/lib/attribute-prices"
import { cleanAddons } from "@/lib/restaurant"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { GuestOrderError, guestCompany, guestTableToken, newTableSecret, parseGuestToken } from "@/lib/restaurant-guest-orders"

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// الطلب أونلاين من المتجر (نقطة بيع الكاشير) — 2026-12-07:
//   • لكل نقطة بيع رابط سري (pos_points_tbl.online_qr_secret) ⇐ /s/<base64url(قاعدة الشركة)>.<السر> يُطبع QR في المحل
//     أو يُنشر على فيسبوك. الصفحة العامة (بلا دخول) تعرض أصناف النقطة بأسعار فئة سعرها (نفس كتالوج الكاشير).
//   • الزبون يرسل طلباً باسمه وجواله (استلام من المحل أو توصيل بعنوان إن فُعّل). يُحفظ في pos_online_orders_tbl
//     «بانتظار التأكيد» ويظهر في الكاشير «طلبات الزبائن»: تحميل للسلة ⇐ تجهيز ⇐ جاهز ⇐ يُدفع عند الكاشير (الفاتورة تُربط).
//   • الأسعار تُحسب في الخادم دائماً. نفس الحمايات من الإزعاج كطلب الطاولة.
//   • التشغيل لكل نقطة: pos_points_tbl.online_ordering (+ online_delivery للتوصيل).
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type StoreOrderStatus = "pending" | "accepted" | "ready" | "done" | "rejected"
export type StoreLine = { product_id: number; name: string; unit_id: number | null; unit_name: string; price: number; quantity: number; note: string; addons: { group: string; value: string }[] }

export async function ensureStoreOrderTables() {
  return runSchemaOnce("lib/pos-online-orders.ts#ensureStoreOrderTables", async () => {
    await sql`ALTER TABLE pos_points_tbl ADD COLUMN IF NOT EXISTS online_ordering BOOLEAN NOT NULL DEFAULT FALSE`
    await sql`ALTER TABLE pos_points_tbl ADD COLUMN IF NOT EXISTS online_delivery BOOLEAN NOT NULL DEFAULT FALSE`
    await sql`ALTER TABLE pos_points_tbl ADD COLUMN IF NOT EXISTS online_qr_secret VARCHAR(64)`
    await sql`ALTER TABLE pos_points_tbl ADD COLUMN IF NOT EXISTS online_store_note TEXT`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS pos_points_online_qr_secret_uq ON pos_points_tbl (online_qr_secret) WHERE online_qr_secret IS NOT NULL`
    await sql`
      CREATE TABLE IF NOT EXISTS pos_online_orders_tbl (
        id SERIAL PRIMARY KEY,
        point_id INTEGER NOT NULL,
        branch_id INTEGER,
        customer_name VARCHAR(150) NOT NULL,
        phone VARCHAR(30) NOT NULL,
        fulfillment VARCHAR(10) NOT NULL DEFAULT 'pickup',
        address TEXT,
        lines JSONB NOT NULL DEFAULT '[]'::jsonb,
        total NUMERIC(18,2) NOT NULL DEFAULT 0,
        note TEXT,
        status VARCHAR(12) NOT NULL DEFAULT 'pending',
        device_key VARCHAR(64),
        client_ip VARCHAR(64),
        voucher_id INTEGER,
        handled_by VARCHAR(50),
        handled_at TIMESTAMPTZ,
        reject_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS pos_online_orders_open_idx ON pos_online_orders_tbl (point_id, status, created_at)`
    await sql`CREATE INDEX IF NOT EXISTS pos_online_orders_device_idx ON pos_online_orders_tbl (point_id, device_key, created_at DESC)`
    // الطلب المحفوظ في مسودة كاشير: يختفي من «طلبات الزبائن» ما دامت المسودة قائمة (حذفها يعيده للقائمة)
    await sql`ALTER TABLE pos_online_orders_tbl ADD COLUMN IF NOT EXISTS draft_id INTEGER`
  })
}

/** ربط مسودات الكاشير بطلب أونلاين — يُستدعى بعد ensurePosTables (جدول المسودات يُنشأ هناك) */
export async function ensureDraftOrderLink() {
  await ensureStoreOrderTables()
  return runSchemaOnce("lib/pos-online-orders.ts#ensureDraftOrderLink", async () => {
    await sql`ALTER TABLE pos_sale_drafts_tbl ADD COLUMN IF NOT EXISTS online_order_id INTEGER`
  })
}

/** حفظ طلب أونلاين في مسودة: يُقبل (إن كان معلقاً) ويرتبط بالمسودة فيخرج من قائمة الطلبات المفتوحة */
export async function linkOrderToDraft(pointId: number, orderId: number, draftId: number, userId: string) {
  await sql`
    UPDATE pos_online_orders_tbl SET draft_id = ${draftId}, status = CASE WHEN status = 'pending' THEN 'accepted' ELSE status END,
      handled_by = COALESCE(handled_by, ${userId}), handled_at = COALESCE(handled_at, NOW()), updated_at = NOW()
    WHERE id = ${orderId} AND point_id = ${pointId} AND status IN ('pending', 'accepted', 'ready')`
}

export type StorePoint = { id: number; name: string; branch_id: number; online_delivery: boolean; note: string; point: any }

/** يُنفّذ fn على قاعدة شركة الرابط بعد التحقق من النقطة وأن الطلب أونلاين مفعّل لها */
export async function withStorePoint<T>(token: string, fn: (store: StorePoint) => Promise<T>): Promise<T> {
  const parsed = parseGuestToken(token)
  if (!parsed || !(await isPortalTenantDb(parsed.dbName))) throw new GuestOrderError("الرابط غير صالح", 404)
  return withTenantDb(parsed.dbName, async () => {
    await ensureStoreOrderTables()
    const [row] = await sql`
      SELECT p.*, c.currency_code, c.currency_name FROM pos_points_tbl p LEFT JOIN currency c ON c.id = p.currency_id
      WHERE p.online_qr_secret = ${parsed.secret}` as any[]
    if (!row || Number(row.status) !== 1) throw new GuestOrderError("الرابط غير صالح أو أُلغي", 404)
    if (row.online_ordering !== true) throw new GuestOrderError("الطلب أونلاين غير متاح حالياً لهذا المتجر", 403)
    if (!(await licensedChecker("pos_points"))(row.id)) throw new GuestOrderError("الطلب أونلاين غير متاح حالياً لهذا المتجر", 403)
    return fn({ id: Number(row.id), name: String(row.name || ""), branch_id: Number(row.branch_id) || 0, online_delivery: row.online_delivery === true, note: String(row.online_store_note || ""), point: row })
  })
}

/** رابط المتجر لنقطة بيع (يُنشأ عند أول طلب؛ regenerate يبطل الرابط/QR المنشور سابقاً) */
export async function storeQrToken(pointId: number, regenerate = false) {
  await ensureStoreOrderTables()
  const [row] = await sql`SELECT online_qr_secret FROM pos_points_tbl WHERE id = ${pointId}` as any[]
  if (!row) throw new GuestOrderError("نقطة البيع غير موجودة", 404)
  let secret = String(row.online_qr_secret || "")
  if (!secret || regenerate) {
    secret = newTableSecret()
    await sql`UPDATE pos_points_tbl SET online_qr_secret = ${secret} WHERE id = ${pointId}`
  }
  return guestTableToken(await resolveCurrentDbName(), secret)
}

// ───────── القائمة ─────────
export type StoreMenuItem = {
  id: number; name: string; category: string; unit_id: number | null; unit_name: string; price: number; has_image: boolean
  /** سعر «يبدأ من» (صنف مسعّر بقيم خصائصه — سعره 0 بفئة السعر) */
  from_price: number
  addon_groups: { name: string; values: string[]; prices: Record<string, number> }[]
}
const menuCache = new Map<string, { at: number; items: StoreMenuItem[]; currency: string; catalogCount: number }>()
const MENU_TTL_MS = 2 * 60_000

/** أصناف النقطة بسعر فئة سعرها (كتالوج الكاشير)، ذات السعر فقط، ونافدة المخزون تُخفى إلا إن سُمح بالسالب — مخزّنة دقيقتين */
export async function storeMenu(store: StorePoint) {
  const key = `${await resolveCurrentDbName()}:${store.id}:${String(store.point?.updated_at || "")}`
  const cached = menuCache.get(key)
  if (cached && Date.now() - cached.at < MENU_TTL_MS) return cached
  const { buildPosCatalog } = await import("@/app/api/pos/_catalog")
  const catalog = await buildPosCatalog(store.point, store.id, "0", Number(store.point.price_category_id))
  // «عدم اظهار المجموعة للعامة»: أصناف المجموعة المخفية لا تظهر في المتجر ولا تُقبل في الطلب
  const all = (catalog.products as any[]).filter((product) => product.hidden_public !== true)
  const items: StoreMenuItem[] = all
    // كل الأصناف المسعّرة بغض النظر عن الرصيد — الرصيد يُفحص عند تحويل الطلب لفاتورة في الكاشير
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
  const entry = { at: Date.now(), items, currency: String(store.point.currency_code || ""), catalogCount: all.length }
  menuCache.set(key, entry)
  if (menuCache.size > 200) menuCache.delete(menuCache.keys().next().value as string)
  return entry
}

export { guestCompany as storeCompany }

// ───────── تحميل الأصناف على صفحات ─────────
// كتالوج المتجر قد يبلغ آلاف الأصناف (~2MB): الصفحة تأخذ التصنيفات ثم 60 صنفاً في كل طلب (تصفية وبحث على الخادم من القائمة المخزّنة).
export const STORE_PAGE_SIZE = 60
const searchIndex = new WeakMap<StoreMenuItem[], string[]>()

export function storeCategories(items: StoreMenuItem[]) {
  // image_id: أول صنف بصورة في التصنيف — صورة بطاقة التصنيف في واجهة المتجر
  const counts = new Map<string, { count: number; image_id: number | null }>()
  for (const item of items) {
    const row = counts.get(item.category) || { count: 0, image_id: null }
    row.count += 1
    if (row.image_id == null && item.has_image) row.image_id = item.id
    counts.set(item.category, row)
  }
  return [...counts].map(([name, row]) => ({ name, count: row.count, image_id: row.image_id }))
}

/** صفحة من الأصناف: category ("all" = الكل)، q (بحث عربي بكل الكلمات)، offset/limit. ids = أصناف محددة (أسطر السلة) */
export function storeItemsPage(items: StoreMenuItem[], params: { category?: string | null; q?: string | null; offset?: number; limit?: number; ids?: number[] }) {
  if (params.ids?.length) {
    const wanted = new Set(params.ids.slice(0, 100))
    return { items: items.filter((item) => wanted.has(item.id)), total: wanted.size, offset: 0 }
  }
  let index = searchIndex.get(items)
  if (!index) { index = items.map((item) => normalizeArabicSearch(item.name)); searchIndex.set(items, index) }
  const words = normalizeArabicSearch(params.q || "").split(/\s+/).filter(Boolean)
  const category = params.category && params.category !== "all" ? params.category : ""
  const matched: StoreMenuItem[] = []
  items.forEach((item, i) => {
    if (category && item.category !== category) return
    if (words.length && !words.every((word) => index![i].includes(word))) return
    matched.push(item)
  })
  const offset = Math.max(0, Math.trunc(params.offset || 0))
  const limit = Math.min(120, Math.max(1, Math.trunc(params.limit || STORE_PAGE_SIZE)))
  return { items: matched.slice(offset, offset + limit), total: matched.length, offset }
}

// ───────── الإرسال ─────────
const DEVICE_RE = /^[A-Za-z0-9_-]{8,64}$/
const normalizePhone = (value: unknown) => String(value ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d+]/g, "")

export async function submitStoreOrder(store: StorePoint, input: any, clientIp: string) {
  const device = String(input?.device || "")
  if (!DEVICE_RE.test(device)) throw new GuestOrderError("طلب غير صالح")
  const name = String(input?.customer_name || "").trim().slice(0, 150)
  const phone = normalizePhone(input?.phone)
  if (name.length < 2) throw new GuestOrderError("اكتب اسمك")
  if (phone.replace(/\D/g, "").length < 9 || phone.length > 20) throw new GuestOrderError("رقم الجوال غير صحيح")
  const fulfillment = input?.fulfillment === "delivery" && store.online_delivery ? "delivery" : "pickup"
  const address = String(input?.address || "").trim().slice(0, 400)
  if (fulfillment === "delivery" && address.length < 5) throw new GuestOrderError("اكتب عنوان التوصيل")
  // حماية من الإزعاج: 5 طلبات لكل جهاز/جوال خلال 30 دقيقة، و50 طلباً معلقاً للمتجر
  const [limits] = await sql`
    SELECT COUNT(*) FILTER (WHERE (device_key = ${device} OR phone = ${phone}) AND created_at > NOW() - INTERVAL '30 minutes')::int AS recent,
           COUNT(*) FILTER (WHERE status = 'pending')::int AS pending
    FROM pos_online_orders_tbl WHERE point_id = ${store.id}` as any[]
  if (Number(limits?.recent) >= 5) throw new GuestOrderError("أرسلت طلبات كثيرة — انتظر قليلاً أو اتصل بالمتجر", 429)
  if (Number(limits?.pending) >= 50) throw new GuestOrderError("المتجر مشغول بطلبات كثيرة حالياً — حاول بعد قليل", 429)

  const raw = Array.isArray(input?.lines) ? input.lines.slice(0, 80) : []
  if (!raw.length) throw new GuestOrderError("السلة فارغة")
  const menu = await storeMenu(store)
  const byId = new Map(menu.items.map((item) => [item.id, item]))
  const lines: StoreLine[] = []
  let total = 0
  for (const entry of raw) {
    const item = byId.get(Number(entry?.product_id))
    if (!item) throw new GuestOrderError("أحد الأصناف لم يعد متاحاً — حدّث الصفحة")
    const quantity = Math.trunc(Number(entry?.quantity) || 0)
    if (quantity < 1 || quantity > 99) throw new GuestOrderError(`كمية ${item.name} غير صالحة`)
    const addons = cleanAddons(entry?.addons).filter((addon) => item.addon_groups.some((group) => group.name === addon.group && group.values.includes(addon.value)))
    const missing = item.addon_groups.filter((group) => !addons.some((addon) => addon.group === group.name)).map((group) => group.name)
    if (missing.length) throw new GuestOrderError(`اختر ${missing.join("، ")} لـ ${item.name}`)
    const price = Math.round((item.price + addonsPriceDelta(item.addon_groups, addons)) * 100) / 100
    if (!(price > 0)) throw new GuestOrderError(`${item.name}: الاختيار المحدد بلا سعر — اختر غيره`)
    lines.push({ product_id: item.id, name: item.name, unit_id: item.unit_id, unit_name: item.unit_name, price, quantity, note: String(entry?.note || "").trim().slice(0, 200), addons })
    total += price * quantity
  }
  const note = String(input?.note || "").trim().slice(0, 300) || null
  const [row] = await sql`
    INSERT INTO pos_online_orders_tbl (point_id, branch_id, customer_name, phone, fulfillment, address, lines, total, note, device_key, client_ip)
    VALUES (${store.id}, ${store.branch_id || null}, ${name}, ${phone}, ${fulfillment}, ${fulfillment === "delivery" ? address : null},
      ${JSON.stringify(lines)}::jsonb, ${Math.round(total * 100) / 100}, ${note}, ${device}, ${clientIp.slice(0, 64)})
    RETURNING id` as any[]
  return { id: Number(row.id) }
}

/** طلبات هذا الجهاز في المتجر (آخر 3 أيام) — للزبون. الحالات: pending ← accepted (قيد التجهيز) ← ready ← done / rejected */
export async function storeOrdersForDevice(store: StorePoint, device: string) {
  if (!DEVICE_RE.test(device)) return []
  const rows = await sql`
    SELECT id, lines, total, status, fulfillment, reject_reason, created_at FROM pos_online_orders_tbl
    WHERE point_id = ${store.id} AND device_key = ${device} AND created_at > NOW() - INTERVAL '3 days'
    ORDER BY id DESC LIMIT 20` as any[]
  return rows.map((row) => ({
    id: Number(row.id), kind: "order" as const, lines: row.lines, total: Number(row.total) || 0, created_at: row.created_at,
    reject_reason: row.reject_reason || null, fulfillment: row.fulfillment,
    // لصفحة الزبون (نفس مفاتيح صفحة الطاولة): accepted ⇐ preparing
    status: row.status === "accepted" ? "preparing" : row.status,
  }))
}

// ───────── جانب الكاشير ─────────
export async function openStoreOrders(pointId: number) {
  await ensureStoreOrderTables()
  const rows = await sql`
    SELECT o.id, o.point_id, o.customer_name, o.phone, o.fulfillment, o.address, o.lines, o.total, o.note, o.status, o.voucher_id, o.created_at, o.handled_by
    FROM pos_online_orders_tbl o
    WHERE o.point_id = ${pointId} AND o.status IN ('pending', 'accepted', 'ready') AND o.created_at > NOW() - INTERVAL '3 days'
      AND (o.draft_id IS NULL OR NOT EXISTS (SELECT 1 FROM pos_sale_drafts_tbl d WHERE d.id = o.draft_id AND d.status = 'draft'))
    ORDER BY CASE o.status WHEN 'pending' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END, o.created_at
    LIMIT 100` as any[]
  return rows.map((row) => ({ ...row, id: Number(row.id), total: Number(row.total) || 0 }))
}

/** تغيير حالة طلب من الكاشير: accept / ready / done (مع voucher_id عند الدفع) / reject (سبب) / reopen */
export async function updateStoreOrder(pointId: number, id: number, action: string, userId: string, extra: { reason?: string; voucherId?: number | null } = {}) {
  await ensureStoreOrderTables()
  const transitions: Record<string, { from: string[]; to: string }> = {
    accept: { from: ["pending"], to: "accepted" },
    ready: { from: ["pending", "accepted"], to: "ready" },
    done: { from: ["pending", "accepted", "ready"], to: "done" },
    reject: { from: ["pending", "accepted"], to: "rejected" },
  }
  const step = transitions[action]
  if (!step) throw new GuestOrderError("إجراء غير معروف")
  const rows = await sql`
    UPDATE pos_online_orders_tbl SET status = ${step.to}, handled_by = ${userId}, handled_at = NOW(), updated_at = NOW(),
      reject_reason = ${action === "reject" ? String(extra.reason || "").trim().slice(0, 200) || null : null},
      voucher_id = COALESCE(${extra.voucherId ?? null}, voucher_id)
    WHERE id = ${id} AND point_id = ${pointId} AND status = ANY(${step.from}::text[])
    RETURNING id, status` as any[]
  if (!rows.length) throw new GuestOrderError("الطلب تغيّر أو عولج من شخص آخر — حدّث القائمة", 409)
  return rows[0]
}
