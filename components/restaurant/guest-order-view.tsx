"use client"

// صفحة الزبون للطلب الذاتي عبر QR الطاولة (app/t/[token]) — جوال أولاً، عربي، بلا دخول.
// القائمة والأسعار من الخادم؛ السلة محفوظة على الجهاز؛ الطلب يُرسل «بانتظار التأكيد» حتى يقبله الموظف.
// variant="store": صفحة الطلب أونلاين من المتجر (app/s/[token]، lib/pos-online-orders.ts) — بلا نادل/حساب، مع اسم وجوال
// الزبون واستلام/توصيل، والطلب يصل لكاشير نقطة البيع «طلبات الزبائن».
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { GuestAccessDialog, GuestProfilePopup, StoreLoyaltyDialog, type GuestAccessResult, type GuestProfileInitial, type LoyaltyJoinPreset } from "@/components/restaurant/guest-profile-popup"
import { Crown, UserRoundPen, UserRoundPlus } from "lucide-react"
import { Bell, Bike, Check, ChefHat, ChevronLeft, ChevronRight, Clock, Eye, EyeOff, Minus, Package, Plus, Receipt, Search, ShoppingBag, Store, Trash2, Wallet, X } from "lucide-react"

type AddonGroup = { name: string; values: string[]; prices: Record<string, number> }
type MenuItem = { id: number; name: string; category: string; unit_name: string; price: number; has_image: boolean; addon_groups: AddonGroup[]; from_price?: number }
// صنف مسعّر بقيم خصائصه فقط (سعره 0): يُعرض «من» أقل سعر ممكن
const shownPrice = (item: MenuItem) => (item.price > 0 ? item.price : Number(item.from_price) || 0)
// مثل شاشة المطعم: صنف له «متغيرات وخصائص» مسعّرة ⇐ «حسب الاختيار» على البطاقة، والسعر الفعلي لكل قيمة في نافذة الاختيار
const pricedGroup = (group: AddonGroup) => Object.values(group.prices || {}).some((value) => Number(value) !== 0)
// كل صنف له «متغيرات وخصائص» ⇐ «حسب الاختيار» (كشاشة المطعم) حتى لو كانت قيمه بلا أسعار منفصلة
const byChoice = (item: MenuItem) => item.addon_groups.length > 0
const pickerTotal = (picker: { item: MenuItem; addons: Addon[] }) =>
  Math.max(0, picker.item.price + picker.addons.reduce((sum, addon) => sum + Number(picker.item.addon_groups.find((group) => group.name === addon.group)?.prices?.[addon.value] || 0), 0))
type Addon = { group: string; value: string }
type CartLine = { key: string; product_id: number; quantity: number; note: string; addons: Addon[] }
type GuestRequest = { id: number; kind: "order" | "waiter" | "bill"; lines: { name: string; quantity: number; price: number; addons?: Addon[] }[]; total: number; status: "pending" | "preparing" | "ready" | "rejected" | "done"; reject_reason: string | null; created_at: string; fulfillment?: "pickup" | "delivery" }
type Data = {
  company: { name: string; logo: string }; currency: string; items: MenuItem[]; catalog_count?: number; menu_diag?: { price_category_id: number; price_category: string; priced_rows: number } | null; requests: GuestRequest[]
  table?: { name: string; location: string; takeaway?: boolean }
  store?: { name: string; delivery: boolean; note: string }
  /** المتجر: الأصناف على صفحات من الخادم (items = الصفحة الأولى فقط) */
  /** هل سجّل هذا الجهاز بياناته في نافذة أول زيارة؟ (lib/guest-profiles.ts) */
  profile_known?: boolean
  /** المتجر: برنامج النقاط الذهبية مفعّل ⇐ زر «رصيد النقاط» */
  loyalty_enabled?: boolean
  /** رموز التحقق عبر واتساب متاحة (lib/whatsapp-gateway.ts) */
  whatsapp_otp?: boolean
  paged?: boolean; categories?: { name: string; count: number; image_id?: number | null }[]; items_total?: number
}
type Variant = "table" | "store"
type Customer = { name: string; phone: string; fulfillment: "pickup" | "delivery"; address: string }

// صفحتا المتجر وQR الطاولة: كحلي + برتقالي — تُعاد تسمية ألوان emerald/lime عبر متغيرات Tailwind v4 داخل الصفحة فقط
const STORE_THEME = {
  "--color-emerald-50": "#eef1f8", "--color-emerald-100": "#dde3f0", "--color-emerald-200": "#c3cce2", "--color-emerald-300": "#9aa8c9",
  "--color-emerald-400": "#6f80a8", "--color-emerald-500": "#4a5c88", "--color-emerald-600": "#2c3d66", "--color-emerald-700": "#1e2a4a",
  "--color-emerald-800": "#18223d", "--color-emerald-900": "#121a30", "--color-emerald-950": "#0c1222",
  "--color-lime-100": "#fef3c7", "--color-lime-300": "#fbbf24",
} as CSSProperties
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2)
// صنف بلا صورة: خلفية هادئة ثابتة اللون لكل اسم (بدل حرف كبير على أخضر موحّد)
const TILES = [
  "from-emerald-50 to-teal-100 text-emerald-600", "from-sky-50 to-indigo-100 text-indigo-500", "from-amber-50 to-orange-100 text-orange-500",
  "from-rose-50 to-pink-100 text-rose-500", "from-violet-50 to-purple-100 text-violet-500", "from-lime-50 to-green-100 text-green-600",
]
const tileOf = (name: string) => TILES[[...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TILES.length]
const normalize = (value: string) => value.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[ً-ْ]/g, "").trim()

// مفتاح الجهاز في localStorage وكوكي لسنتين معاً — مسح أحدهما (أو ذاكرة الموقع جزئياً) لا يُضيّع ربط الجهاز ببيانات الزبون
function deviceKey() {
  try {
    const valid = (value: string | null | undefined) => Boolean(value && /^[A-Za-z0-9_-]{8,64}$/.test(value))
    const fromCookie = document.cookie.split("; ").find((part) => part.startsWith("guest_device="))?.split("=")[1]
    let key = localStorage.getItem("guest_device")
    if (!valid(key)) key = valid(fromCookie) ? fromCookie! : Array.from(crypto.getRandomValues(new Uint8Array(16))).map((byte) => byte.toString(16).padStart(2, "0")).join("")
    localStorage.setItem("guest_device", key!)
    if (fromCookie !== key) document.cookie = `guest_device=${key}; max-age=${2 * 365 * 86400}; path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`
    return key!
  } catch {
    return "anon" + Math.random().toString(36).slice(2, 14)
  }
}

const STORE_STATUS: Partial<Record<GuestRequest["status"], string>> = { pending: "بانتظار تأكيد المتجر", preparing: "قيد التجهيز", done: "تم التسليم" }
const STATUS: Record<GuestRequest["status"], { label: string; tone: string; icon: typeof Clock }> = {
  pending: { label: "بانتظار تأكيد المطعم", tone: "bg-amber-50 text-amber-800 ring-amber-200", icon: Clock },
  preparing: { label: "قيد التحضير", tone: "bg-sky-50 text-sky-800 ring-sky-200", icon: ChefHat },
  ready: { label: "جاهز", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200", icon: Check },
  rejected: { label: "مرفوض", tone: "bg-rose-50 text-rose-700 ring-rose-200", icon: X },
  done: { label: "تم", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200", icon: Check },
}

export default function GuestOrderView({ token, variant = "table" }: { token: string; variant?: Variant }) {
  const isStore = variant === "store"
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState("")
  const [category, setCategory] = useState("all")
  const [query, setQuery] = useState("")
  const [cart, setCart] = useState<CartLine[]>([])
  const [picker, setPicker] = useState<{ item: MenuItem; addons: Addon[] } | null>(null)
  const [zoom, setZoom] = useState<MenuItem | null>(null)
  const [cartOpen, setCartOpen] = useState(false)
  const [viewOrder, setViewOrder] = useState<GuestRequest | null>(null)
  const headerRef = useRef<HTMLElement | null>(null)
  // شريط التصنيفات: أسهم تمرير على الطرفين حين يزيد عن العرض (لا شريط تمرير ظاهر على الحاسوب)
  const catRef = useRef<HTMLDivElement | null>(null)
  const [catEdges, setCatEdges] = useState({ start: false, end: false })
  const measureCats = useCallback(() => {
    const node = catRef.current
    if (!node) return
    const max = node.scrollWidth - node.clientWidth
    const offset = Math.abs(node.scrollLeft) // RTL: scrollLeft سالب في كروم/فايرفوكس
    setCatEdges((current) => {
      const next = { start: offset > 4, end: max - offset > 4 }
      return current.start === next.start && current.end === next.end ? current : next
    })
  }, [])
  useEffect(() => {
    const node = catRef.current
    if (!node) return
    measureCats()
    node.addEventListener("scroll", measureCats, { passive: true })
    window.addEventListener("resize", measureCats)
    return () => { node.removeEventListener("scroll", measureCats); window.removeEventListener("resize", measureCats) }
  })
  /** dir: 1 = نحو النهاية (اليسار في العربية) */
  const scrollCats = (dir: 1 | -1) => {
    const node = catRef.current
    if (!node) return
    const rtl = getComputedStyle(node).direction === "rtl"
    node.scrollBy({ left: node.clientWidth * 0.7 * dir * (rtl ? -1 : 1), behavior: "smooth" })
  }
  const [orderNote, setOrderNote] = useState("")
  const [sending, setSending] = useState(false)
  const [toast, setToast] = useState<{ type: "ok" | "error"; text: string } | null>(null)
  // قوائم كبيرة: 60 صنفاً ثم «عرض المزيد» (أداء الجوال)
  const [limit, setLimit] = useState(60)
  useEffect(() => { setLimit(60) }, [category, query])
  const device = useRef("")
  const cartKey = `${isStore ? "store" : "guest"}_cart_${token.slice(-16)}`
  // بيانات الزبون للمتجر تُحفظ على الجهاز ليتكرر الطلب بسرعة
  const [customer, setCustomer] = useState<Customer>({ name: "", phone: "", fulfillment: "pickup", address: "" })
  useEffect(() => {
    // المتجر ورابط السفري يستخدمان نفس البيانات المحفوظة (الاسم والجوال)
    try { const saved = JSON.parse(localStorage.getItem("store_customer") || "null"); if (saved && typeof saved === "object") setCustomer((value) => ({ ...value, ...saved })) } catch { /* */ }
  }, [])

  const api = `/api/${isStore ? "store-order" : "table-order"}/${encodeURIComponent(token)}`

  // نافذة أول زيارة: بيانات الزبون للعروض وأعياد الميلاد — مرة واحدة لكل جهاز، «لاحقاً» يؤجلها 7 أيام
  const [profileOpen, setProfileOpen] = useState(false)
  const [loyaltyOpen, setLoyaltyOpen] = useState(false)
  // «بياناتي»: تعديل البيانات المحفوظة لهذا الجهاز (أو تسجيلها إن لم تُسجَّل بعد)
  const [profileEdit, setProfileEdit] = useState<GuestProfileInitial | null>(null)
  const [profileLoading, setProfileLoading] = useState(false)
  // «بياناتي» على جهاز غير مربوط / «طلب عضوية جديد»: نافذة الجوال أو البريد ⇐ رمز تحقق (GuestAccessDialog)
  const [access, setAccess] = useState<null | "profile" | "join">(null)
  const [profileNotice, setProfileNotice] = useState("")
  const [profileSeedPhone, setProfileSeedPhone] = useState("")
  const [joinPreset, setJoinPreset] = useState<LoyaltyJoinPreset | null>(null)
  const resetProfileFlow = () => { setProfileEdit(null); setProfileNotice(""); setProfileSeedPhone(""); setJoinPreset(null) }
  const fetchMyProfile = async () => {
    const response = await fetch(`${api}?profile=1&device=${device.current}`, { cache: "no-store" })
    const body = await response.json().catch(() => ({}))
    return (body?.profile || null) as GuestProfileInitial | null
  }
  const onAccessResult = async (result: GuestAccessResult) => {
    setAccess(null)
    resetProfileFlow()
    if (result.kind === "restored" || result.kind === "linked") {
      const profile = result.kind === "restored" ? result.profile : await fetchMyProfile().catch(() => null)
      if (result.kind === "restored" && result.loyaltyCard) { try { localStorage.setItem("store_loyalty_card", result.loyaltyCard) } catch { /* */ } }
      setProfileEdit(profile)
    } else if (result.kind === "new") {
      setProfileNotice("لا يوجد بيانات للرقم المدخل")
      if (!result.identifier.includes("@")) setProfileSeedPhone(result.identifier)
    } else {
      setJoinPreset(result.preset)
    }
    setProfileOpen(true)
  }
  const openMyProfile = async () => {
    if (profileLoading) return
    setProfileLoading(true)
    try {
      // جهاز مربوط بسجل (تحقق سابق) ⇐ التعديل مباشرة؛ وإلا التحقق أولاً بالجوال أو البريد
      const profile = await fetchMyProfile()
      resetProfileFlow()
      if (profile) { setProfileEdit(profile); setProfileOpen(true) }
      else setAccess("profile")
    } catch {
      setToast({ type: "error", text: "تعذر تحميل بياناتك" })
    } finally {
      setProfileLoading(false)
    }
  }
  const profileChecked = useRef(false)
  useEffect(() => {
    if (!data || profileChecked.current) return
    profileChecked.current = true
    try {
      if (data.profile_known || localStorage.getItem("guest_profile_done")) return
      const later = Number(localStorage.getItem("guest_profile_later") || 0)
      if (later && Date.now() - later < 7 * 86_400_000) return
    } catch { return }
    const timer = window.setTimeout(() => setProfileOpen(true), 800)
    return () => window.clearTimeout(timer)
  }, [data])

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${api}?device=${device.current}`, { cache: "no-store" })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || "تعذر تحميل القائمة")
      setData(body)
      setError("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تحميل القائمة")
    }
  }, [api])

  useEffect(() => {
    device.current = deviceKey()
    try { const saved = JSON.parse(localStorage.getItem(cartKey) || "[]"); if (Array.isArray(saved)) setCart(saved) } catch { /* سلة تالفة */ }
    void load()
  }, [load, cartKey])

  useEffect(() => { try { localStorage.setItem(cartKey, JSON.stringify(cart)) } catch { /* التخزين غير متاح */ } }, [cart, cartKey])

  // تحديث حالة الطلبات كل 10 ثوانٍ ما دام هناك طلب لم ينتهِ
  const active = (data?.requests || []).some((row) => row.status === "pending" || row.status === "preparing")
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(async () => {
      const response = await fetch(`${api}?status=1&device=${device.current}`, { cache: "no-store" }).catch(() => null)
      const body = response?.ok ? await response.json().catch(() => null) : null
      if (body?.requests) setData((current) => current ? { ...current, requests: body.requests } : current)
    }, 10_000)
    return () => window.clearInterval(timer)
  }, [active, api])

  // تنبيه الزبون عند تغيّر حالة طلبه (تأكيد/جاهز/رفض/وصول النادل): رسالة + اهتزاز + صوت + إشعار النظام (عبر sw.js
  // لأن new Notification لا يعمل على كروم أندرويد) + وميض عنوان الصفحة. يعمل والصفحة مفتوحة أو في الخلفية فقط.
  // آخر حالة رآها الزبون لكل طلب تُحفظ على الجهاز ⇐ إن أُغلقت الصفحة (أو جمّدها الجوال) ثم فُتحت لاحقاً يصله التنبيه أيضاً
  const seenKey = `${isStore ? "store" : "guest"}_seen_${token.slice(-16)}`
  const dismissKey = `${isStore ? "store" : "guest"}_dismissed_${token.slice(-16)}`
  const [dismissed, setDismissed] = useState<number[]>([])
  useEffect(() => { try { const saved = JSON.parse(localStorage.getItem(dismissKey) || "[]"); if (Array.isArray(saved)) setDismissed(saved.map(Number)) } catch { /* */ } }, [dismissKey])
  // «طلباتي»: الطلبات المنتهية (تم التسليم/مرفوض) يمكن إخفاؤها من الشريط — تُحفظ على جهاز الزبون
  const hiddenKey = `${isStore ? "store" : "guest"}_hidden_${token.slice(-16)}`
  const [hiddenOrders, setHiddenOrders] = useState<number[]>([])
  const [showHidden, setShowHidden] = useState(false)
  useEffect(() => { try { const saved = JSON.parse(localStorage.getItem(hiddenKey) || "[]"); if (Array.isArray(saved)) setHiddenOrders(saved.map(Number)) } catch { /* */ } }, [hiddenKey])
  const saveHidden = (next: number[]) => { const kept = [...new Set(next)].slice(-200); try { localStorage.setItem(hiddenKey, JSON.stringify(kept)) } catch { /* */ } return kept }
  const hideOrders = (ids: number[]) => setHiddenOrders((current) => saveHidden([...current, ...ids]))
  const unhideAll = () => { setHiddenOrders(saveHidden([])); setShowHidden(false) }
  const dismissRejected = (id: number) => setDismissed((current) => { const next = [...new Set([...current, id])].slice(-50); try { localStorage.setItem(dismissKey, JSON.stringify(next)) } catch { /* */ } return next })
  useEffect(() => {
    const unlock = () => unlockGuestAudio()
    window.addEventListener("pointerdown", unlock, { passive: true })
    window.addEventListener("keydown", unlock)
    return () => { window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock) }
  }, [])
  useEffect(() => {
    const rows = data?.requests
    if (!rows) return
    let previous: Record<string, string> | null = null
    try { previous = JSON.parse(localStorage.getItem(seenKey) || "null") } catch { /* */ }
    try { localStorage.setItem(seenKey, JSON.stringify(Object.fromEntries(rows.map((row) => [row.id, row.status])))) } catch { /* */ }
    if (!previous) return
    const seen = previous
    // طلب جديد على الجهاز لم يُسجَّل بعد (أُرسل ثم أُغلقت الصفحة قبل الحفظ) يُعامل كأنه كان «معلّقاً»
    const changed = rows.filter((row) => (seen[row.id] ?? (row.kind === "order" ? "pending" : row.status)) !== row.status && row.status !== "pending")
    const message = changed.map((row) => statusMessage(row, isStore)).filter(Boolean).pop()
    if (message) alertGuest(message, data?.company?.name || "", setToast)
  }, [data, isStore, seenKey])

  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(null), 3500); return () => window.clearTimeout(timer) }, [toast])

  const items = data?.items || []
  const paged = Boolean(data?.paged)
  // وضع الصفحات (المتجر): الخادم يصفّي ويبحث ويرسل 60 صنفاً كل مرة؛ known = كل صنف وصل (لأسطر السلة وأسعارها)
  const [known, setKnown] = useState<Map<number, MenuItem>>(() => new Map())
  const [pageItems, setPageItems] = useState<MenuItem[]>([])
  const [pageTotal, setPageTotal] = useState(0)
  const [pageLoading, setPageLoading] = useState(false)
  const remember = useCallback((rows: MenuItem[]) => {
    if (rows.length) setKnown((current) => { const next = new Map(current); rows.forEach((row) => next.set(row.id, row)); return next })
  }, [])
  const pageRequest = useRef(0)
  // pageKey = التصنيف+البحث الذي تخصّه pageItems الحالية؛ «عرض المزيد» لا يُلحق صفحة تصنيف جديد فوق أصناف التصنيف السابق
  const currentKey = `${category}\u0001${query.trim()}`
  const pageKey = useRef(`all\u0001`)
  const pageBusy = useRef(false)
  const fetchPage = useCallback(async (offset: number) => {
    const key = `${category}\u0001${query.trim()}`
    if (offset && (pageBusy.current || pageKey.current !== key)) return
    const id = ++pageRequest.current
    pageBusy.current = true
    setPageLoading(true)
    try {
      const response = await fetch(`${api}?items=1&category=${encodeURIComponent(category)}&q=${encodeURIComponent(query.trim())}&offset=${offset}`, { cache: "no-store" })
      const body = await response.json().catch(() => ({}))
      if (id !== pageRequest.current) return
      if (!response.ok) throw new Error(body?.error || "تعذر تحميل الأصناف")
      const rows: MenuItem[] = Array.isArray(body.items) ? body.items : []
      remember(rows)
      pageKey.current = key
      setPageItems((current) => offset ? [...current, ...rows] : rows)
      setPageTotal(Number(body.total) || 0)
    } catch (err) {
      if (id === pageRequest.current) setToast({ type: "error", text: err instanceof Error ? err.message : "تعذر تحميل الأصناف" })
    } finally {
      if (id === pageRequest.current) { pageBusy.current = false; setPageLoading(false) }
    }
  }, [api, category, query, remember])
  const firstPage = useRef(true)
  useEffect(() => {
    if (!paged || !data) return
    // الصفحة الأولى («الكل» بلا بحث) وصلت مع التحميل الأول
    if (firstPage.current) {
      firstPage.current = false
      if (category === "all" && !query.trim()) { setPageItems(data.items); setPageTotal(data.items_total || 0); remember(data.items); return }
    }
    // تغيّر التصنيف ⇐ تُفرَّغ القائمة فوراً (هيكل تحميل) بدل بقاء أصناف التصنيف السابق
    if (pageKey.current.split("\u0001")[0] !== category) { pageKey.current = ""; setPageItems([]); setPageTotal(0); setPageLoading(true) }
    const timer = window.setTimeout(() => void fetchPage(0), query.trim() ? 350 : 0)
    return () => window.clearTimeout(timer)
  }, [paged, fetchPage]) // eslint-disable-line react-hooks/exhaustive-deps
  // أسطر سلة محفوظة لأصناف لم تصل في الصفحات بعد ⇐ تُجلب بأرقامها
  useEffect(() => {
    if (!paged) return
    const missing = [...new Set(cart.map((line) => line.product_id))].filter((id) => !known.has(id)).slice(0, 100)
    if (!missing.length) return
    void fetch(`${api}?items=1&ids=${missing.join(",")}`, { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((body) => { if (Array.isArray(body?.items)) remember(body.items) }).catch(() => {})
  }, [paged]) // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => paged ? known : new Map(items.map((item) => [item.id, item])), [paged, known, items])
  const categories = useMemo(() => paged ? (data?.categories || []).map((row) => row.name) : [...new Set(items.map((item) => item.category))], [paged, data?.categories, items])
  // عدد أصناف كل تصنيف (من الخادم في وضع الصفحات، وإلا من القائمة المحمّلة)
  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>()
    if (paged) (data?.categories || []).forEach((row) => map.set(row.name, Number(row.count) || 0))
    else items.forEach((item) => map.set(item.category, (map.get(item.category) || 0) + 1))
    return map
  }, [paged, data?.categories, items])
  const allCount = paged ? (data?.items_total ?? null) : items.length
  const visible = useMemo(() => {
    if (paged) return pageItems
    const q = normalize(query)
    return items.filter((item) => (category === "all" || item.category === category) && (!q || normalize(item.name).includes(q)))
  }, [paged, pageItems, items, category, query])
  const shown = paged ? visible : visible.slice(0, limit)
  const moreCount = paged ? Math.max(0, pageTotal - pageItems.length) : Math.max(0, visible.length - limit)
  const menuEmpty = paged ? !(data?.items_total) : !items.length
  const showMore = () => { if (paged) { if (!pageLoading && pageKey.current === currentKey) void fetchPage(pageItems.length) } else setLimit((value) => value + 60) }
  // تحميل تلقائي للصفحة التالية عند ظهور زر «عرض المزيد» (تمرير لآخر القائمة)
  const showMoreRef = useRef(showMore)
  showMoreRef.current = showMore
  const moreObserver = useRef<IntersectionObserver | null>(null)
  const autoMoreRef = useCallback((node: HTMLButtonElement | null) => {
    moreObserver.current?.disconnect()
    if (!node || typeof IntersectionObserver === "undefined") return
    moreObserver.current = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) showMoreRef.current() }, { rootMargin: "400px" })
    moreObserver.current.observe(node)
  }, [])

  const linePrice = (line: CartLine) => {
    const item = byId.get(line.product_id)
    if (!item) return 0
    return item.price + line.addons.reduce((sum, addon) => sum + Number(item.addon_groups.find((group) => group.name === addon.group)?.prices?.[addon.value] || 0), 0)
  }
  const validCart = cart.filter((line) => byId.has(line.product_id))
  const count = validCart.reduce((sum, line) => sum + line.quantity, 0)
  const total = validCart.reduce((sum, line) => sum + linePrice(line) * line.quantity, 0)
  const delivery = isStore && Boolean(data?.store?.delivery) && customer.fulfillment === "delivery"
  // رابط الموقع (لا طاولة): طلب سفري لأي زبون — اسم وجوال مطلوبان، بلا نادل/حساب (lib/restaurant-guest-orders.ts)
  const isTakeaway = !isStore && data?.table?.takeaway === true
  const needsCustomer = isStore || isTakeaway
  const qtyOf = (id: number) => validCart.filter((line) => line.product_id === id).reduce((sum, line) => sum + line.quantity, 0)

  const addItem = (item: MenuItem, addons: Addon[] = []) => {
    if (item.addon_groups.length && !addons.length) { setPicker({ item, addons: item.addon_groups.map((group) => ({ group: group.name, value: group.values[0] })) }); return }
    setCart((rows) => {
      const signature = JSON.stringify(addons)
      const index = rows.findIndex((row) => row.product_id === item.id && JSON.stringify(row.addons) === signature && !row.note)
      if (index >= 0) return rows.map((row, i) => i === index ? { ...row, quantity: Math.min(50, row.quantity + 1) } : row)
      return [...rows, { key: `${item.id}-${Date.now()}`, product_id: item.id, quantity: 1, note: "", addons }]
    })
  }
  const changeQty = (key: string, delta: number) => setCart((rows) => rows.flatMap((row) => row.key !== key ? [row] : row.quantity + delta <= 0 ? [] : [{ ...row, quantity: Math.min(50, row.quantity + delta) }]))
  const removeOne = (id: number) => {
    const last = [...validCart].reverse().find((line) => line.product_id === id)
    if (last) changeQty(last.key, -1)
  }

  const send = async (kind: "order" | "waiter" | "bill") => {
    if (sending) return
    if (kind === "order" && !validCart.length) return
    if (needsCustomer) {
      const phoneDigits = customer.phone.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "")
      const problem = customer.name.trim().length < 2 ? "اكتب اسمك" : phoneDigits.length < 9 ? "اكتب رقم جوال صحيح" : delivery && customer.address.trim().length < 5 ? "اكتب عنوان التوصيل" : ""
      if (problem) { setToast({ type: "error", text: problem }); return }
      try { localStorage.setItem("store_customer", JSON.stringify(customer)) } catch { /* */ }
    }
    askNotifyPermission()
    setSending(true)
    try {
      const response = await fetch(api, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind, device: device.current, note: kind === "order" ? orderNote : undefined,
          lines: kind === "order" ? validCart.map(({ product_id, quantity, note, addons }) => ({ product_id, quantity, note, addons })) : undefined,
          ...(needsCustomer ? { customer_name: customer.name, phone: customer.phone, fulfillment: delivery ? "delivery" : "pickup", address: delivery ? customer.address : "" } : {}),
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || "تعذر الإرسال")
      if (kind === "order") { setCart([]); setOrderNote(""); setCartOpen(false) }
      setToast({ type: "ok", text: kind === "order" ? (isStore ? "تم إرسال طلبك — بانتظار تأكيد المتجر" : "تم إرسال طلبك — بانتظار تأكيد المطعم") : kind === "waiter" ? "تم إبلاغ النادل" : "تم طلب الحساب — سيصلك النادل" })
      void load()
    } catch (err) {
      setToast({ type: "error", text: err instanceof Error ? err.message : "تعذر الإرسال" })
    } finally {
      setSending(false)
    }
  }

  if (error && !data) {
    return (
      <main dir="rtl" className="grid min-h-dvh place-items-center bg-stone-50 p-6 font-[Cairo,system-ui,sans-serif]">
        <div className="max-w-sm rounded-3xl bg-white p-8 text-center shadow-xl ring-1 ring-stone-200">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-rose-600"><X className="h-7 w-7" /></div>
          <p className="text-base font-bold text-stone-800">{error}</p>
          <button type="button" onClick={() => void load()} className="mt-5 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white">إعادة المحاولة</button>
        </div>
      </main>
    )
  }
  if (!data) {
    return <main dir="rtl" className="grid min-h-dvh place-items-center bg-stone-50"><div className="h-10 w-10 animate-spin rounded-full border-4 border-emerald-200 border-t-emerald-700" /></main>
  }

  const currency = data.currency
  const allMyOrders = data.requests.filter((row) => row.kind === "order")
  const isFinished = (row: GuestRequest) => row.status === "done" || row.status === "rejected"
  const hiddenCount = allMyOrders.filter((row) => hiddenOrders.includes(row.id)).length
  const myOrders = showHidden ? allMyOrders : allMyOrders.filter((row) => !hiddenOrders.includes(row.id))
  const finishedShown = myOrders.filter((row) => isFinished(row) && !hiddenOrders.includes(row.id))
  const statusOf = (row: GuestRequest) => ({ ...STATUS[row.status], label: !isStore ? STATUS[row.status].label : row.status === "ready" ? (row.fulfillment === "delivery" ? "خرج للتوصيل" : "جاهز للاستلام") : STORE_STATUS[row.status] || STATUS[row.status].label })
  const itemsOf = (row: GuestRequest) => row.lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0)
  // التصنيفات: شريط أفقي ثابت تحت البحث (كل الشاشات) — نمط المتاجر الإلكترونية
  const categoryNav = () => (
    <nav className="relative bg-[#232f3e]"><div className="relative mx-auto max-w-[1500px] px-4 py-1.5 md:px-8">
     {/* حواف متلاشية + أسهم: تظهر فقط حين يوجد المزيد في ذلك الاتجاه */}
     {catEdges.start && <>
       <span aria-hidden className="pointer-events-none absolute inset-y-0 start-4 z-10 w-16 bg-gradient-to-l from-[#232f3e] to-transparent md:start-8" />
       <button type="button" aria-label="التصنيفات السابقة" onClick={() => scrollCats(-1)} className="absolute start-3 top-1/2 z-20 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-white text-[#0f1111] shadow-md hover:bg-stone-100 md:start-6"><ChevronRight className="h-5 w-5" /></button>
     </>}
     {catEdges.end && <>
       <span aria-hidden className="pointer-events-none absolute inset-y-0 end-4 z-10 w-16 bg-gradient-to-r from-[#232f3e] to-transparent md:end-8" />
       <button type="button" aria-label="المزيد من التصنيفات" onClick={() => scrollCats(1)} className="absolute end-3 top-1/2 z-20 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-white text-[#0f1111] shadow-md hover:bg-stone-100 md:end-6"><ChevronLeft className="h-5 w-5" /></button>
     </>}
     <div ref={catRef} className="flex gap-2 overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {["all", ...categories].map((name) => {
        const active = category === name
        const n = name === "all" ? allCount : categoryCounts.get(name)
        return (
          <button key={name} type="button" onClick={(event) => { setCategory(name); event.currentTarget.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }); window.scrollTo({ top: 0, behavior: "smooth" }) }}
            className={`flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-bold text-white ring-1 transition ${active ? "bg-white/10 ring-white" : "ring-transparent hover:ring-white/60"}`}>
            <span className="max-w-[14rem] truncate">{name === "all" ? "الكل" : name}</span>
            {n != null && <small className="text-[10px] font-bold tabular-nums text-white/50">{n}</small>}
          </button>
        )
      })}
     </div>
    </div></nav>
  )
  const delivers = Boolean(data.store?.delivery)
  const storeName = data.company.name || data.store?.name || ""

  return (
    <main dir="rtl" style={STORE_THEME} className={`min-h-dvh pb-28 font-[Cairo,system-ui,sans-serif] bg-[#eaeded] text-[#0f1111]`}>
      {/* شريط علوي رفيع: طرق الاستلام والدفع */}
      {isStore && (
        <div className="bg-[#0f1111] text-[12px] font-semibold text-white/85">
          <div className="mx-auto flex max-w-[1500px] items-center justify-center gap-x-5 gap-y-1 overflow-x-auto whitespace-nowrap px-4 py-2 [scrollbar-width:none]">
            {delivers && <><span className="inline-flex items-center gap-1.5"><Bike className="h-3.5 w-3.5 text-[#febd69]" />توصيل لباب البيت</span><span className="opacity-30">|</span></>}
            <span className="inline-flex items-center gap-1.5"><Store className="h-3.5 w-3.5 text-[#febd69]" />استلام من المحل</span>
            <span className="opacity-30">|</span>
            <span className="inline-flex items-center gap-1.5"><Wallet className="h-3.5 w-3.5 text-[#febd69]" />الدفع عند الاستلام</span>
          </div>
        </div>
      )}
      {/* الرأس: الشعار + بحث كبير + السلة، ثم التصنيفات */}
      <header ref={headerRef} className="sticky top-0 z-30 bg-[#131921] text-white shadow-lg shadow-black/10">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 md:flex-nowrap md:px-8 md:py-4">
          <div className="flex min-w-0 items-center gap-3">
            {data.company.logo
              ? <img src={data.company.logo} alt="" className="h-12 w-12 shrink-0 rounded-lg bg-white object-contain p-1" />
              : <div className={`grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-[#febd69] text-[#131921] text-xl font-black`}>{(storeName || "م").slice(0, 1)}</div>}
            <div className="min-w-0">
              <h1 className="truncate text-base font-black leading-tight !text-white md:text-lg">{storeName || "قائمة الطعام"}</h1>
              {isStore
                ? <p className="flex items-center gap-1.5 truncate text-xs text-white/70"><span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_0_3px_rgb(16_185_129/0.2)]" />مفتوح الآن · نستقبل الطلبات</p>
                : isTakeaway
                  ? <p className="truncate text-xs text-white/70">{data.table?.location} · <b className="font-extrabold text-[#febd69]">طلب سفري</b></p>
                  : <p className="truncate text-xs text-white/70">{data.table?.location} · طاولة <b className="font-extrabold text-[#febd69]">{data.table?.name}</b></p>}
            </div>
          </div>
          <button type="button" onClick={() => void openMyProfile()} aria-label="بياناتي" title="بياناتي"
            className="order-2 ms-auto flex h-12 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-bold text-white ring-1 ring-transparent transition hover:ring-white/70 md:order-3 md:ms-0">
            <UserRoundPen className="h-5 w-5" /><span className="hidden sm:inline">بياناتي</span>
          </button>
          {data.loyalty_enabled && (
            <button type="button" onClick={() => setLoyaltyOpen(true)} aria-label="رصيد النقاط الذهبية" className="order-2 flex h-12 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-bold text-[#febd69] ring-1 ring-transparent transition hover:ring-white/70 md:order-3 md:ms-0">
              <Crown className="h-5 w-5" />{/* على الجوال كان يظهر التاج وحده بلا نص فلا يُفهم أنه زر النقاط */}<span className="whitespace-nowrap sm:hidden">نقاطي</span><span className="hidden sm:inline">رصيد النقاط الذهبية</span>
            </button>
          )}
          {data.loyalty_enabled && (
            <button type="button" onClick={() => { resetProfileFlow(); setAccess("join") }} aria-label="طلب عضوية جديد" className="order-2 flex h-12 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-bold text-white ring-1 ring-transparent transition hover:ring-white/70 md:order-3 md:ms-0">
              <UserRoundPlus className="h-5 w-5 text-[#febd69]" /><span className="whitespace-nowrap sm:hidden">عضوية</span><span className="hidden sm:inline">طلب عضوية جديد</span>
            </button>
          )}
          <button type="button" onClick={() => setCartOpen(true)} disabled={!count} aria-label="السلة" className={`relative order-2 flex h-12 shrink-0 items-center gap-2.5 rounded-md pe-4 ps-3 text-sm font-bold text-white ring-1 ring-transparent transition hover:ring-white/70 disabled:opacity-60 md:order-3 md:ms-0`}>
            <ShoppingBag className="h-5 w-5" />
            <span className="hidden sm:inline">السلة</span>
            {count > 0 && <span className="hidden border-s border-white/20 ps-3 font-black tabular-nums sm:inline">{money(total)} <small className="text-[10px] font-bold opacity-70">{currency}</small></span>}
            <span className={`absolute -start-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-black tabular-nums ring-2 ring-[#131921] ${count ? "bg-[#f08804] text-white" : "bg-white/25 text-white"}`}>{count}</span>
          </button>
          <label className="order-3 flex h-12 w-full items-center gap-2.5 overflow-hidden rounded-lg bg-white ps-4 text-[#0f1111] transition focus-within:ring-[3px] focus-within:ring-[#f3a847] md:order-2 md:mx-auto md:max-w-3xl md:flex-1">
            <Search className="h-5 w-5 shrink-0 text-stone-400" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={isStore ? "ابحث بين الأصناف…" : "ابحث في القائمة…"} className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-stone-400" />
            {query
              ? <button type="button" aria-label="مسح" onClick={() => setQuery("")} className="grid h-full w-12 shrink-0 place-items-center bg-stone-100 text-stone-600 hover:bg-stone-200"><X className="h-4 w-4" /></button>
              : <span className="flex h-full w-14 shrink-0 items-center justify-center bg-[#febd69] text-[#131921] hover:bg-[#f3a847]"><Search className="h-5 w-5" /></span>}
          </label>
        </div>
        {!isStore && !isTakeaway && <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-2 px-4 pb-3 md:px-8">
          <button type="button" disabled={sending} onClick={() => void send("waiter")} className="flex items-center gap-1.5 rounded-full bg-[#febd69] px-3.5 py-2 text-xs font-bold text-[#131921] active:scale-95"><Bell className="h-3.5 w-3.5" />استدعاء النادل</button>
          <button type="button" disabled={sending} onClick={() => void send("bill")} className="flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-2 text-xs font-bold text-white ring-1 ring-white/25 active:scale-95"><Receipt className="h-3.5 w-3.5" />طلب الحساب</button>
        </div>}
        {categoryNav()}
        {/* طلباتي: داخل الشريط العلوي (يبقى ظاهراً)، وكل طلب يفتح تفاصيله */}
        {(myOrders.length > 0 || hiddenCount > 0) && (
          <section className="bg-white text-[#0f1111] shadow-sm">
           <div className="mx-auto flex max-w-[1500px] items-center gap-2 overflow-x-auto px-4 py-1.5 text-stone-800 [scrollbar-width:none] md:px-8">
            <h2 className="shrink-0 text-sm font-extrabold text-stone-600">طلباتي</h2>
            {myOrders.slice(0, 12).map((row) => {
              const status = statusOf(row)
              const hidden = hiddenOrders.includes(row.id)
              return (
                <div key={row.id} className={`flex shrink-0 items-center rounded-full bg-white text-xs ring-1 ring-stone-200 transition hover:ring-emerald-300 ${hidden ? "opacity-50" : ""}`}>
                  <button type="button" onClick={() => setViewOrder(row)} className="flex items-center gap-2 rounded-full px-2 py-1 hover:bg-emerald-50 active:scale-[0.98]">
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${status.tone}`}><status.icon className="h-3 w-3" />{status.label}</span>
                    <span className="text-stone-400">{itemsOf(row)} أصناف</span>
                    <b className="tabular-nums">{money(row.total)} {currency}</b>
                  </button>
                  {isFinished(row) && !hidden && <button type="button" aria-label="إخفاء الطلب" title="إخفاء الطلب" onClick={() => hideOrders([row.id])} className="me-1 grid h-6 w-6 place-items-center rounded-full text-stone-400 hover:bg-stone-200 hover:text-stone-700"><X className="h-3.5 w-3.5" /></button>}
                </div>
              )
            })}
            {finishedShown.length > 1 && <button type="button" onClick={() => hideOrders(finishedShown.map((row) => row.id))} className="flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold text-stone-500 ring-1 ring-stone-200 hover:bg-stone-100"><EyeOff className="h-3.5 w-3.5" />إخفاء المنتهية</button>}
            {hiddenCount > 0 && (showHidden
              ? <button type="button" onClick={unhideAll} className="flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-50"><Eye className="h-3.5 w-3.5" />إعادة إظهار الكل</button>
              : <button type="button" onClick={() => setShowHidden(true)} className="flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold text-stone-500 ring-1 ring-stone-200 hover:bg-stone-100"><Eye className="h-3.5 w-3.5" />المخفية ({hiddenCount})</button>)}
           </div>
          </section>
        )}
      </header>

      {/* طلب مرفوض: تنبيه واضح حتى يغلقه الزبون */}
      {data.requests.filter((row) => row.kind === "order" && row.status === "rejected" && !dismissed.includes(row.id) && !hiddenOrders.includes(row.id)).slice(0, 3).map((row) => (
        <div key={`rejected-${row.id}`} role="alert" className="mx-auto mt-3 flex max-w-[1500px] items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-rose-800 shadow-sm md:mx-8 2xl:mx-auto">
          <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-rose-600 text-white"><X className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <b className="block text-sm font-extrabold">تعذر تنفيذ طلبك ({money(row.total)} {currency})</b>
            <p className="mt-0.5 text-sm leading-relaxed">{row.reject_reason ? `السبب: ${row.reject_reason}` : isStore ? "تواصل مع المتجر لمزيد من التفاصيل" : "يرجى مراجعة النادل"}</p>
            <p className="mt-1 line-clamp-1 text-xs text-rose-700/70">{row.lines.map((line) => `${line.quantity}× ${line.name}`).join(" · ")}</p>
          </div>
          <button type="button" aria-label="إغلاق" onClick={() => dismissRejected(row.id)} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-rose-700 hover:bg-rose-100"><X className="h-4 w-4" /></button>
        </div>
      ))}

      <div className="mx-auto max-w-[1500px] px-4 pt-4 md:px-8 md:pt-6">
        {/* واجهة المتجر (في «الكل» بلا بحث): لافتة كحلية بدائرة بيضاء + بطاقات التصنيفات بصورة أول صنف */}
        {isStore && category === "all" && !query.trim() && (
          <div className="mb-7 space-y-6">
            <section className="relative flex flex-col items-center gap-5 overflow-hidden rounded-lg bg-gradient-to-l from-[#232f3e] via-[#37475a] to-[#4a6a8a] px-5 py-7 text-center text-white md:flex-row-reverse md:justify-between md:px-14 md:py-12 md:text-start">
              <span aria-hidden className="pointer-events-none absolute -bottom-28 -end-20 h-80 w-80 rounded-full bg-[#febd69]/15 blur-2xl" />
              <span aria-hidden className="pointer-events-none absolute -top-24 start-1/3 h-64 w-64 rounded-full bg-white/[0.06] blur-xl" />
              <span className="relative grid h-32 w-32 shrink-0 rotate-3 place-items-center rounded-2xl bg-white shadow-2xl shadow-black/30 md:h-44 md:w-44">
                {data.company.logo
                  ? <img src={data.company.logo} alt="" className="h-3/5 w-3/5 object-contain" />
                  : <ShoppingBag className="h-16 w-16 text-amber-500 md:h-24 md:w-24" strokeWidth={1.4} />}
              </span>
              <div className="relative flex flex-col items-center gap-2.5 md:items-start">
                {storeName && <span className="rounded-full bg-[#febd69] px-3 py-1 text-xs font-black text-[#131921] md:text-sm">اطلب أونلاين من {storeName}</span>}
                <h2 className="text-[28px] font-black leading-tight !text-white md:text-5xl">كل ما تحتاجه<br /><span className="text-[#febd69]">في مكان واحد.</span></h2>
                <p className="text-[13px] text-white/80 md:text-[15px]">{delivers ? "اختر أصنافك ونجهّزها لك فوراً — استلام من المحل أو توصيل" : "اختر أصنافك ونجهّزها لك فوراً — استلام من المحل"}</p>
                {data.store?.note && <p className="rounded-xl bg-white/10 px-3 py-1.5 text-xs leading-relaxed ring-1 ring-white/15">{data.store.note}</p>}
                <button type="button" onClick={() => document.getElementById("store-products")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="mt-1 inline-flex h-11 items-center gap-2 rounded-full bg-[#ffd814] px-7 text-sm font-black text-[#0f1111] shadow-lg shadow-black/20 transition hover:bg-[#f7ca00]">تسوّق الآن <span aria-hidden>←</span></button>
              </div>
            </section>
            {(data.categories?.length || 0) > 1 && (
              <section className="rounded-lg bg-white p-4 shadow-sm md:p-5">
                <h2 className="mb-4 text-lg font-black md:text-xl">تسوّق حسب التصنيف</h2>
                {/* تصنيفات دائرية بصورة أول صنف — شريط أفقي على الجوال وشبكة على الشاشات الكبيرة */}
                <div className="-mx-1 flex gap-4 overflow-x-auto px-1 pb-1 [scrollbar-width:none] md:grid md:grid-cols-6 md:gap-5 md:overflow-visible lg:grid-cols-8">
                  {(data.categories || []).slice(0, 16).map((row) => (
                    <button key={row.name} type="button" onClick={() => { setCategory(row.name); window.scrollTo({ top: 0, behavior: "smooth" }) }} className="group flex w-20 shrink-0 flex-col items-center gap-2 md:w-auto">
                      <span className="grid aspect-square w-full place-items-center overflow-hidden rounded-full bg-[#f3f3f3] ring-2 ring-transparent transition group-hover:ring-[#f3a847]">
                        {row.image_id
                          ? <img src={`${api}/image?id=${row.image_id}`} alt="" loading="lazy" className="h-3/4 w-3/4 object-contain transition duration-300 group-hover:scale-110" />
                          : <span className={`grid h-full w-full place-items-center bg-gradient-to-br ${tileOf(row.name)}`}><Package className="h-8 w-8 opacity-60" strokeWidth={1.5} /></span>}
                      </span>
                      <b className="line-clamp-2 w-full text-center text-[12.5px] font-bold leading-snug">{row.name}</b>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        <div id="store-products" className="mb-3 flex scroll-mt-48 items-end justify-between gap-3 rounded-lg bg-white px-4 py-3 shadow-sm">
          <div className="min-w-0">
            <h2 className="truncate text-xl font-black md:text-2xl">{query.trim() ? `نتائج «${query.trim()}»` : category === "all" ? "كل الأصناف" : category}</h2>
            <p className="text-sm text-stone-500 tabular-nums">{paged ? pageTotal : visible.length} صنف متوفر</p>
          </div>
        </div>
        {/* الأصناف: الصورة (اضغط لعرضها كاملة) ثم التصنيف والاسم والسعر وزر «أضف للسلة» (بعد الإضافة: − الكمية +) */}
        <section className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:gap-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {shown.map((item) => {
            const quantity = qtyOf(item.id)
            return (
              <article key={item.id} className={`group flex min-w-0 flex-col overflow-hidden rounded-lg bg-white transition duration-200 hover:shadow-lg ${quantity > 0 ? "ring-2 ring-[#f3a847]" : "ring-1 ring-black/[0.04]"}`}>
                <button type="button" onClick={() => setZoom(item)} aria-label={item.name} className="relative block aspect-square w-full overflow-hidden bg-[#f7f7f7]">
                  {item.has_image
                    ? <img src={`${api}/image?id=${item.id}`} alt="" loading="lazy" className="h-full w-full object-contain p-5 mix-blend-multiply transition duration-300 group-hover:scale-105" />
                    : <div className={`grid h-full w-full place-items-center bg-gradient-to-br ${tileOf(item.name)}`}><Package className="h-12 w-12 opacity-50" strokeWidth={1.5} /></div>}
                  {quantity > 0 && <span className="absolute start-2 top-2 rounded-sm bg-[#cc0c39] px-1.5 py-0.5 text-[11px] font-black text-white shadow">في السلة ×{quantity}</span>}
                </button>
                <div className="flex flex-1 flex-col p-3">
                  <h3 className="line-clamp-2 min-h-[2.7em] text-[14px] font-semibold leading-snug text-[#0f1111] group-hover:text-[#c7511f]">{item.name}</h3>
                  <span className="mt-0.5 truncate text-[11.5px] font-semibold text-[#007185]">{item.category}</span>
                  {/* قيم المتغيرات (مثل صغير · وسط · كبير) — المجموعة الأولى على البطاقة، والبقية بأسمائها */}
                  {item.addon_groups.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {item.addon_groups[0].values.slice(0, 4).map((value) => <span key={value} className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800 ring-1 ring-emerald-200">{value}</span>)}
                      {item.addon_groups[0].values.length > 4 && <span className="px-1 text-[11px] font-bold text-emerald-700">+{item.addon_groups[0].values.length - 4}</span>}
                      {item.addon_groups.length > 1 && <span className="truncate text-[11px] text-emerald-700">{item.addon_groups.slice(1).map((group) => group.name).join(" · ")}</span>}
                    </div>
                  )}
                  {byChoice(item)
                    ? <div className="mt-2 flex items-baseline gap-1.5"><b className="text-[15px] font-black text-[#0f1111]">حسب الاختيار</b></div>
                    : <div className="mt-2 flex items-start gap-0.5 tabular-nums" dir="ltr"><small className="mt-1 text-[11px] font-bold">{currency}</small><b className="text-[24px] font-black leading-none">{Math.trunc(shownPrice(item))}</b><small className="mt-0.5 text-[12px] font-bold">{money(shownPrice(item)).split(".")[1]}</small></div>}
                  {quantity > 0
                    ? <div className="mt-3 flex h-10 items-center justify-between rounded-full border-[3px] border-[#ffd814] px-0.5 text-[#0f1111]">
                        <button type="button" aria-label="زيادة" onClick={() => addItem(item)} className="grid h-8 w-8 place-items-center rounded-full hover:bg-stone-100 active:scale-90"><Plus className="h-4 w-4" /></button>
                        <b className="text-sm tabular-nums">{quantity}</b>
                        <button type="button" aria-label="إنقاص" onClick={() => removeOne(item.id)} className="grid h-8 w-8 place-items-center rounded-full hover:bg-stone-100 active:scale-90">{quantity === 1 ? <Trash2 className="h-3.5 w-3.5" /> : <Minus className="h-4 w-4" />}</button>
                      </div>
                    : <button type="button" onClick={() => addItem(item)} className="mt-3 flex h-10 items-center justify-center gap-2 rounded-full bg-[#ffd814] text-sm font-bold text-[#0f1111] shadow-sm transition hover:bg-[#f7ca00] active:scale-[0.98]"><ShoppingBag className="h-4 w-4" />أضف للسلة</button>}
                </div>
              </article>
            )
          })}
          {!visible.length && (paged && pageLoading
            ? Array.from({ length: 12 }, (_, index) => (
                <div key={index} className="animate-pulse overflow-hidden rounded-lg bg-white">
                  <div className="aspect-square bg-stone-100" />
                  <div className="space-y-2 p-3"><div className="h-3 w-1/3 rounded bg-stone-100" /><div className="h-4 w-4/5 rounded bg-stone-100" /><div className="h-5 w-1/3 rounded bg-stone-100" /><div className="h-10 rounded-xl bg-stone-100" /></div>
                </div>
              ))
            : !menuEmpty
            ? <p className="col-span-full py-12 text-center text-sm text-stone-400">لا توجد أصناف مطابقة</p>
            : <div className="col-span-full rounded-2xl bg-white p-6 text-center text-sm text-stone-500 ring-1 ring-stone-200"><b className="mb-1 block text-base text-stone-700">القائمة غير متاحة حالياً</b>{isStore ? "لا توجد أصناف متاحة للطلب حالياً — تواصل مع المتجر" : data.catalog_count ? <>أصناف هذا الموقع بلا أسعار في {isTakeaway ? "«فئة السعر للسفري»" : "«فئة السعر للطاولات»"} — يرجى إبلاغ النادل{data.menu_diag && <span className="mt-2 block text-xs text-stone-400">فئة السعر: {data.menu_diag.price_category || "—"} (#{data.menu_diag.price_category_id}) · أسعار مسجلة فيها: {data.menu_diag.priced_rows}</span>}</> : "لا توجد أصناف في مستودع هذا الموقع — يرجى إبلاغ النادل"}</div>)}
          {moreCount > 0 && visible.length > 0 && (
            // المتجر: الصفحة التالية تُحمّل تلقائياً عند الوصول لآخر القائمة (والزر احتياطي)
            <button type="button" ref={paged ? autoMoreRef : undefined} disabled={paged && pageLoading} onClick={showMore} className="col-span-full mx-auto mt-2 flex items-center justify-center gap-2 rounded-full bg-white px-8 py-3 text-sm font-bold text-emerald-800 shadow-sm ring-1 ring-stone-200 hover:ring-emerald-300">
              {paged && pageLoading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-200 border-t-emerald-700" />}عرض المزيد ({moreCount})
            </button>
          )}
        </section>
        {storeName && <footer className="mt-12 border-t border-stone-200 py-6 text-center text-xs text-stone-400">© {storeName}</footer>}
      </div>

      {/* شريط السلة */}
      {count > 0 && !cartOpen && (
        <div className="fixed inset-x-0 bottom-0 z-30 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
          <button type="button" onClick={() => setCartOpen(true)} className="mx-auto flex w-full max-w-xl items-center gap-3 rounded-full bg-[#ffd814] px-4 py-3.5 text-[#0f1111] shadow-2xl shadow-black/25 active:scale-[0.99]">
            <span className="grid h-8 min-w-8 place-items-center rounded-full bg-[#131921] px-2 text-sm font-extrabold text-white">{count}</span>
            <span className="text-base font-bold">إتمام الطلب</span>
            <span className="ms-auto text-base font-extrabold tabular-nums">{money(total)} {currency}</span>
          </button>
        </div>
      )}

      {/* السلة */}
      {cartOpen && (
        // جوال: نافذة من الأسفل؛ شاشة كبيرة: درج جانبي كامل الارتفاع (نمط المتاجر الإلكترونية)
        <div className="fixed inset-0 z-40 flex items-end bg-black/40 backdrop-blur-[2px] md:items-stretch md:justify-end" onClick={() => setCartOpen(false)}>
          <div className="mx-auto flex max-h-[88dvh] w-full max-w-xl flex-col rounded-t-3xl bg-white shadow-2xl md:mx-0 md:h-full md:max-h-none md:max-w-md md:rounded-none" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center gap-2 border-b px-5 py-4">
              <ShoppingBag className="h-5 w-5 text-emerald-700" />
              <h2 className="text-lg font-extrabold">{isStore || isTakeaway ? "سلتك" : `سلتك — طاولة ${data.table?.name || ""}`}</h2>
              <button type="button" aria-label="إغلاق" onClick={() => setCartOpen(false)} className="ms-auto grid h-9 w-9 place-items-center rounded-full bg-stone-100"><X className="h-4 w-4" /></button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {validCart.map((line) => {
                const item = byId.get(line.product_id)!
                return (
                  <div key={line.key} className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
                    <div className="flex items-start gap-3">
                      {item.has_image
                        ? <img src={`${api}/image?id=${item.id}`} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-xl bg-white object-contain p-1 ring-1 ring-stone-200" />
                        : <div className={`grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-gradient-to-br ${tileOf(item.name)}`}><Package className="h-6 w-6 opacity-60" strokeWidth={1.5} /></div>}
                      <div className="min-w-0 flex-1">
                        <b className="block text-sm font-bold">{item.name}</b>
                        {line.addons.length > 0 && <span className="block text-xs text-stone-500">{line.addons.map((addon) => addon.value).join(" · ")}</span>}
                        <span className="text-sm font-extrabold text-emerald-800 tabular-nums">{money(linePrice(line) * line.quantity)} {currency}</span>
                      </div>
                      <div className="flex items-center gap-1 rounded-full bg-white p-1 ring-1 ring-stone-200">
                        <button type="button" aria-label="إنقاص" onClick={() => changeQty(line.key, -1)} className="grid h-8 w-8 place-items-center rounded-full bg-stone-100">{line.quantity === 1 ? <Trash2 className="h-4 w-4 text-rose-600" /> : <Minus className="h-4 w-4" />}</button>
                        <span className="min-w-6 text-center text-sm font-extrabold tabular-nums">{line.quantity}</span>
                        <button type="button" aria-label="زيادة" onClick={() => changeQty(line.key, 1)} className="grid h-8 w-8 place-items-center rounded-full bg-emerald-700 text-white"><Plus className="h-4 w-4" /></button>
                      </div>
                    </div>
                    <input value={line.note} maxLength={200} onChange={(event) => setCart((rows) => rows.map((row) => row.key === line.key ? { ...row, note: event.target.value } : row))} placeholder="ملاحظة" className="mt-2 h-9 w-full rounded-xl bg-white px-3 text-sm outline-none ring-1 ring-stone-200 focus:ring-emerald-500" />
                  </div>
                )
              })}
              <textarea value={orderNote} maxLength={300} onChange={(event) => setOrderNote(event.target.value)} placeholder="ملاحظة على الطلب كاملاً (اختياري)" rows={2} className="w-full rounded-2xl bg-stone-50 p-3 text-sm outline-none ring-1 ring-stone-200 focus:ring-emerald-500" />
              {needsCustomer && (
                <div className="space-y-2 rounded-2xl bg-emerald-50/60 p-3 ring-1 ring-emerald-100">
                  <h3 className="text-sm font-extrabold text-emerald-900">بياناتك</h3>
                  <input value={customer.name} maxLength={150} autoComplete="name" onChange={(event) => setCustomer({ ...customer, name: event.target.value })} placeholder="الاسم" className="h-11 w-full rounded-xl bg-white px-3 text-sm outline-none ring-1 ring-stone-200 focus:ring-emerald-500" />
                  <input value={customer.phone} maxLength={20} inputMode="tel" autoComplete="tel" dir="ltr" onChange={(event) => setCustomer({ ...customer, phone: event.target.value })} placeholder="05xxxxxxxx" className="h-11 w-full rounded-xl bg-white px-3 text-right text-sm outline-none ring-1 ring-stone-200 focus:ring-emerald-500" />
                  {data.store?.delivery && (
                    <div className="grid grid-cols-2 gap-2">
                      {([["pickup", "استلام من المحل", Store], ["delivery", "توصيل", Bike]] as const).map(([value, label, Icon]) => (
                        <button key={value} type="button" onClick={() => setCustomer({ ...customer, fulfillment: value })} className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-bold ring-1 ${customer.fulfillment === value ? "bg-emerald-700 text-white ring-emerald-700" : "bg-white text-stone-600 ring-stone-200"}`}><Icon className="h-4 w-4" />{label}</button>
                      ))}
                    </div>
                  )}
                  {delivery && <textarea value={customer.address} maxLength={400} rows={2} autoComplete="street-address" onChange={(event) => setCustomer({ ...customer, address: event.target.value })} placeholder="عنوان التوصيل (المدينة، الحي، الشارع، علامة مميزة)" className="w-full rounded-xl bg-white p-3 text-sm outline-none ring-1 ring-stone-200 focus:ring-emerald-500" />}
                </div>
              )}
              <p className="text-center text-xs text-stone-400">{isStore ? "يؤكد المتجر طلبك ويجهّزه، والدفع عند الاستلام" : isTakeaway ? "يصل طلبك للمطعم ليؤكده ويجهّزه، والدفع عند الاستلام" : "يصل طلبك للمطعم ليؤكده، والدفع عند الكاشير"}</p>
            </div>
            <div className="border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div className="mb-3 flex items-center justify-between px-1">
                <span className="text-sm text-stone-500">المجموع · {count} قطعة</span>
                <b className="text-xl font-black tabular-nums">{money(total)} <small className="text-xs font-bold text-stone-400">{currency}</small></b>
              </div>
              <button type="button" disabled={sending || !validCart.length} onClick={() => void send("order")} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 py-3.5 text-base font-extrabold text-white shadow-lg disabled:opacity-60">
                {sending ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Check className="h-5 w-5" />}
                إرسال الطلب · {money(total)} {currency}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* اختيار الإضافات */}
      {/* تفاصيل طلب من «طلباتي» */}
      {viewOrder && (() => {
        const row = data.requests.find((item) => item.id === viewOrder.id) || viewOrder
        const status = statusOf(row)
        return (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center sm:p-4" onClick={() => setViewOrder(null)}>
            <div role="dialog" aria-modal="true" aria-label="تفاصيل الطلب" className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl" onClick={(event) => event.stopPropagation()}>
              <div className="flex items-center justify-between gap-3 border-b border-stone-100 px-5 py-3.5">
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold">تفاصيل الطلب</h3>
                  <p className="text-xs text-stone-400 tabular-nums">{new Date(row.created_at).toLocaleString("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" })}{isStore && row.fulfillment ? ` · ${row.fulfillment === "delivery" ? "توصيل" : "استلام من المحل"}` : ""}</p>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${status.tone}`}><status.icon className="h-3.5 w-3.5" />{status.label}</span>
                <button type="button" aria-label="إغلاق" onClick={() => setViewOrder(null)} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-stone-100 text-stone-600"><X className="h-4 w-4" /></button>
              </div>
              {row.status === "rejected" && <p className="mx-5 mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 ring-1 ring-rose-200">{row.reject_reason ? `سبب الرفض: ${row.reject_reason}` : "تم رفض الطلب"}</p>}
              <ul className="flex-1 divide-y divide-stone-100 overflow-y-auto px-5 py-2">
                {row.lines.map((line, index) => (
                  <li key={index} className="flex items-start gap-3 py-2.5">
                    <span className="grid h-7 min-w-7 shrink-0 place-items-center rounded-lg bg-emerald-50 px-1.5 text-xs font-extrabold text-emerald-800 tabular-nums">{line.quantity}×</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold leading-snug">{line.name}</p>
                      {!!line.addons?.length && <p className="text-xs text-stone-400">{line.addons.map((addon) => addon.value).join(" · ")}</p>}
                    </div>
                    <b className="shrink-0 text-sm tabular-nums">{money(Number(line.price || 0) * Number(line.quantity || 0))}</b>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between border-t border-stone-100 bg-stone-50 px-5 py-3.5">
                <span className="text-sm text-stone-500">{itemsOf(row)} أصناف</span>
                <b className="text-base font-extrabold text-emerald-800 tabular-nums">الإجمالي: {money(row.total)} {currency}</b>
              </div>
              {isFinished(row) && !hiddenOrders.includes(row.id) && <button type="button" onClick={() => { hideOrders([row.id]); setViewOrder(null) }} className="flex items-center justify-center gap-1.5 border-t border-stone-100 py-3 text-sm font-bold text-stone-500 hover:bg-stone-50"><EyeOff className="h-4 w-4" />إخفاء من طلباتي</button>}
            </div>
          </div>
        )
      })()}

      {zoom && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/90" onClick={() => setZoom(null)}>
          <button type="button" aria-label="إغلاق" onClick={() => setZoom(null)} className="absolute end-3 top-3 z-10 grid h-11 w-11 place-items-center rounded-full bg-white/15 text-white"><X className="h-5 w-5" /></button>
          <div className="flex min-h-0 flex-1 items-center justify-center p-4">
            {zoom.has_image
              ? <img src={`${api}/image?id=${zoom.id}`} alt={zoom.name} className="max-h-full max-w-full rounded-xl bg-white object-contain" onClick={(event) => event.stopPropagation()} />
              : <div className="grid h-64 w-64 place-items-center rounded-3xl bg-white/10 text-8xl font-black text-white/60">{zoom.name.slice(0, 1)}</div>}
          </div>
          <div className="mx-auto mb-[max(1rem,env(safe-area-inset-bottom))] flex w-full max-w-xl items-center gap-3 rounded-2xl bg-white p-3" onClick={(event) => event.stopPropagation()}>
            <div className="min-w-0 flex-1">
              <h3 className="line-clamp-2 font-bold leading-snug">{zoom.name}</h3>
              <b className="font-extrabold text-emerald-800 tabular-nums">{byChoice(zoom) ? "حسب الاختيار" : <>{money(shownPrice(zoom))} <span className="text-xs text-stone-400">{currency}</span></>}</b>
            </div>
            <div className="flex items-center gap-1 rounded-full bg-emerald-50 p-1 ring-1 ring-emerald-200">
              <button type="button" aria-label="إنقاص" disabled={qtyOf(zoom.id) === 0} onClick={() => removeOne(zoom.id)} className="grid h-10 w-10 place-items-center rounded-full bg-white text-emerald-800 shadow-sm disabled:opacity-35"><Minus className="h-4 w-4" /></button>
              <span className="min-w-7 text-center text-lg font-extrabold tabular-nums">{qtyOf(zoom.id)}</span>
              <button type="button" aria-label="زيادة" onClick={() => { if (zoom.addon_groups.length) setZoom(null); addItem(zoom) }} className="grid h-10 w-10 place-items-center rounded-full bg-emerald-700 text-white shadow-sm"><Plus className="h-4 w-4" /></button>
            </div>
          </div>
        </div>
      )}

      {loyaltyOpen && <StoreLoyaltyDialog api={api} device={device.current} currency={data.currency} onClose={() => setLoyaltyOpen(false)} />}
      {access && <GuestAccessDialog api={api} device={device.current} mode={access} onClose={() => setAccess(null)} onResult={(result) => void onAccessResult(result)} />}
      {profileOpen && data && (
        <GuestProfilePopup notice={profileNotice} joinPreset={joinPreset}
          api={api} device={device.current} items={data.items} loyaltyEnabled={data.loyalty_enabled === true} whatsAppOtp={data.whatsapp_otp === true}
          initial={profileEdit || { name: customer.name, phone: profileSeedPhone || customer.phone, address: customer.address }} edit={!!profileEdit}
          onLater={() => { if (!profileEdit && !profileNotice && !joinPreset) { try { localStorage.setItem("guest_profile_later", String(Date.now())) } catch { /* */ } } setProfileOpen(false); resetProfileFlow() }}
          onDone={(saved) => {
            try { localStorage.setItem("guest_profile_done", "1") } catch { /* */ }
            const next = { ...customer, name: saved.name, phone: saved.phone, address: saved.address || customer.address }
            setCustomer(next)
            try { localStorage.setItem("store_customer", JSON.stringify(next)) } catch { /* */ }
            setProfileOpen(false)
            setToast({ type: "ok", text: profileEdit ? "تم تحديث بياناتك" : "شكراً! تم حفظ بياناتك" })
            resetProfileFlow()
          }}
        />
      )}

      {picker && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={() => setPicker(null)}>
          <div className="mx-auto max-h-[85dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="mb-3 flex items-center gap-2">
              <div className="min-w-0">
                <h2 className="text-lg font-extrabold">{picker.item.name}</h2>
                <b className="text-base font-black text-emerald-800 tabular-nums">{money(pickerTotal(picker))} <span className="text-xs text-stone-400">{currency}</span></b>
              </div>
              <button type="button" aria-label="إغلاق" onClick={() => setPicker(null)} className="ms-auto grid h-9 w-9 place-items-center rounded-full bg-stone-100"><X className="h-4 w-4" /></button>
            </div>
            {picker.item.addon_groups.map((group) => (
              <div key={group.name} className="mb-4">
                <h3 className="mb-2 text-sm font-bold text-stone-600">{group.name}</h3>
                <div className="flex flex-wrap gap-2">
                  {group.values.map((value) => {
                    const selected = picker.addons.some((addon) => addon.group === group.name && addon.value === value)
                    const extra = Number(group.prices?.[value] || 0)
                    return (
                      <button key={value} type="button" onClick={() => setPicker({ ...picker, addons: [...picker.addons.filter((addon) => addon.group !== group.name), { group: group.name, value }] })}
                        className={`rounded-xl px-4 py-2 text-sm font-bold ring-1 transition ${selected ? "bg-emerald-700 text-white ring-emerald-700" : "bg-white text-stone-700 ring-stone-200"}`}>
                        {value}
                        {/* المجموعة المسعّرة: السعر الفعلي للقيمة (سعر الصنف + فرقها) كشاشة المطعم؛ غيرها: الفرق إن وُجد */}
                        {pricedGroup(group) || picker.item.addon_groups.length === 1
                          ? <span className={`ms-1.5 tabular-nums ${selected ? "text-white/90" : "text-orange-600"}`}>{money(Math.max(0, picker.item.price + extra))}</span>
                          : extra ? <span className={`ms-1.5 tabular-nums ${selected ? "text-white/90" : "text-orange-600"}`}>{extra > 0 ? "+" : "−"}{money(Math.abs(extra))}</span> : null}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
            <button type="button" onClick={() => { addItem(picker.item, picker.addons); setPicker(null) }} className="mt-2 w-full rounded-2xl bg-emerald-700 py-3.5 text-base font-extrabold text-white shadow-lg">
              {/* سعر السطر بالاختيار الحالي دائماً (سعر الصنف + فروق القيم المختارة) */}
              أضف إلى السلة — {money(pickerTotal(picker))} {currency}
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className={`fixed inset-x-4 top-4 z-[60] mx-auto max-w-md rounded-2xl px-4 py-3 text-center text-sm font-bold text-white shadow-2xl ${toast.type === "ok" ? "bg-emerald-700" : "bg-rose-600"}`}>{toast.text}</div>
      )}
    </main>
  )
}

function statusMessage(row: GuestRequest, isStore = false): string {
  if (isStore) {
    if (row.status === "preparing") return "تم تأكيد طلبك وهو قيد التجهيز"
    if (row.status === "ready") return row.fulfillment === "delivery" ? "طلبك جاهز وخرج للتوصيل! 🛵" : "طلبك جاهز! تفضل بالاستلام 🛍️"
    if (row.status === "rejected") return row.reject_reason ? `تعذر تنفيذ طلبك: ${row.reject_reason}` : "تعذر تنفيذ طلبك — تواصل مع المتجر"
    return ""
  }
  if (row.kind === "order") {
    if (row.status === "preparing") return "تم تأكيد طلبك وهو قيد التحضير"
    if (row.status === "ready") return "طلبك جاهز! 🍽️"
    if (row.status === "rejected") return row.reject_reason ? `تعذر تنفيذ طلبك: ${row.reject_reason}` : "تعذر تنفيذ طلبك — يرجى مراجعة النادل"
    return ""
  }
  if (row.status === "done") return row.kind === "bill" ? "تم استلام طلب الحساب — النادل في الطريق إليك" : "النادل في الطريق إليك"
  if (row.status === "rejected") return row.reject_reason || ""
  return ""
}

// إذن الإشعارات يُطلب داخل نقرة الإرسال (المتصفحات ترفض الطلب دون تفاعل)
function askNotifyPermission() {
  try { if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission() } catch { /* غير مدعوم */ }
}

// الصوت: المتصفحات على الجوال تمنع الصوت حتى يلمس المستخدم الصفحة، فنُنشئ AudioContext واحداً ونفتحه عند أول لمسة
// (unlockGuestAudio) ثم نعيد استخدامه للتنبيهات. في الخلفية يأتي الصوت من إشعار النظام (صوت إشعارات الهاتف).
let audioCtx: AudioContext | null = null
function unlockGuestAudio() {
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctx) return
      audioCtx = new Ctx()
    }
    if (audioCtx.state === "suspended") void audioCtx.resume().catch(() => {})
    // نغمة صامتة قصيرة — iOS يحتاج تشغيل شيء داخل اللمسة ليفتح الصوت
    const buffer = audioCtx.createBuffer(1, 1, 22050); const source = audioCtx.createBufferSource()
    source.buffer = buffer; source.connect(audioCtx.destination); source.start(0)
  } catch { /* غير مدعوم */ }
}

function playChime(times: number) {
  try {
    if (!audioCtx) unlockGuestAudio()
    const ctx = audioCtx
    if (!ctx) return
    if (ctx.state === "suspended") void ctx.resume().catch(() => {})
    const notes = [659, 784, 1046] // نغمة صاعدة ثلاثية
    for (let round = 0; round < times; round++) {
      notes.forEach((freq, index) => {
        const at = ctx.currentTime + 0.05 + round * 0.9 + index * 0.18
        const osc = ctx.createOscillator(); const gain = ctx.createGain()
        osc.type = "triangle"; osc.frequency.value = freq
        gain.gain.setValueAtTime(0.0001, at)
        gain.gain.exponentialRampToValueAtTime(0.6, at + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.45)
        osc.connect(gain); gain.connect(ctx.destination)
        osc.start(at); osc.stop(at + 0.5)
      })
    }
  } catch { /* */ }
}

let titleTimer = 0
function alertGuest(message: string, title: string, setToast: (toast: { type: "ok" | "error"; text: string }) => void) {
  setToast({ type: "ok", text: message })
  try { navigator.vibrate?.([200, 100, 200]) } catch { /* */ }
  playChime(message.startsWith("طلبك جاهز") ? 2 : 1)
  if (document.visibilityState !== "visible") {
    try {
      if ("Notification" in window && Notification.permission === "granted" && "serviceWorker" in navigator) {
        void navigator.serviceWorker.ready.then((reg) => reg.showNotification(title || "طلبك", { body: message, tag: "guest-order", renotify: true, silent: false, requireInteraction: true, vibrate: [300, 120, 300, 120, 300], icon: "/icon-192.jpg", data: { url: location.href } } as NotificationOptions)).catch(() => {})
      }
    } catch { /* */ }
    const original = document.title
    window.clearInterval(titleTimer)
    let flip = false
    titleTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") { window.clearInterval(titleTimer); document.title = original; return }
      flip = !flip; document.title = flip ? `🔔 ${message}` : original
    }, 1000)
  }
}
