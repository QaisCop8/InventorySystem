"use client"

import { addonsPriceDelta } from "@/lib/attribute-prices"
import { normalizeArabicSearch, smartWordsMatch } from "@/lib/arabic-search"
import { playPosBeep } from "@/lib/pos-beeps"
import { effectiveDiscountPercent, roundedPercentDiscount } from "@/lib/discount-rounding"
import { tr, appDir } from "@/lib/i18n"
import { LoyaltyMemberDialog, loyaltyRedeemCap, useLoyaltyConfig, type LoyaltyMemberInfo } from "@/components/loyalty/loyalty-member-dialog"
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { currentPosTenantKey, custodyOfflineMessage, loadPosCatalog, savePosCatalog } from "@/lib/pos-offline"
import {
  applyOffline, cacheCustody, cachedCustody, cacheFloor, cacheOrder, discardFailedOps, hasOfflineChanges, hasQueuedOps, isNetworkError, OFFLINE_ACTIONS,
  offlineFloor, offlineOps, offlineOrder, setRestaurantOfflineScope, syncRestaurantOffline, type OfflineOp,
} from "@/lib/restaurant-offline"
import { ArrowRightLeft, Ban, BellRing, Crown, Combine, ListPlus, Loader2, Lock, Minus, Palette, Plus, Printer, RefreshCw, Split, UserCog, Wallet } from "lucide-react"
import { PosThemeDialog } from "@/components/pos/pos-theme-dialog"
import { DEFAULT_POS_THEME, applyPosThemeVars, cachePosTheme, readCachedPosTheme, sanitizePosTheme, type PosTheme } from "@/lib/pos-theme"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { applyPosCampaigns, type PosCampaign, type PosCampaignLine, type PosCampaignUsage } from "@/lib/pos-campaigns"
import { loadVoucherPrintSettings, printVoucherWithSettings } from "@/lib/voucher-print/print"
import type { PrintDocument } from "@/lib/voucher-print/document"
import { RESTAURANT_PERMISSIONS, type RestaurantPermission } from "@/lib/transaction-permission-definitions"
import { askPermissionApproval, setApprovalScopeProvider } from "@/lib/permission-approval-client"
import { addonsKey, groupPrintLines, itemGroupingMode, mergeVariantLine } from "@/lib/print-grouping"
import { printPosReceipt, receiptLoyaltyFrom, type PosReceipt } from "@/lib/pos-receipt-print"
import { PosPrintPreview } from "@/components/pos/pos-print-preview"
import { useAuth } from "@/components/auth/auth-context"
import { PosStartSessionDialog } from "@/components/pos/pos-start-session-dialog"
import { PosHandoverDialog } from "@/components/pos/pos-handover-dialog"
import { printCustodyHandover } from "@/lib/pos-custody-print"
import {
  PosPaymentDetailsDialog, type CurrencyOption, type LookupOption, type PaymentDetail, type PaymentMethod,
} from "@/components/pos/pos-payment-details-dialog"
import {
  AddonsDialog, addonsText, attributesText, extrasLines, EXTRAS_GROUP, isExtraAddon, ExtrasWizard, type ExtraChoice, FollowupPickDialog, ValueDialog, TakeawayInfoDialog, ItemEditDialog, LineQuantities, money, PayScopeDialog, qtyText, round2, round4, TablePickerDialog,
  type Addon, type EditableLine, type FloorLocation, type FloorTable, type OrderItem,
} from "./restaurant-dialogs"
import { PosDiscountDialog } from "@/components/pos/pos-discount-dialog"
import { RestaurantFloor, type FloorStatusFilter, type PaidWaiting, type Takeaway } from "./restaurant-floor"
import { AssignWaiterDialog, SetPinDialog, SwitchWaiterDialog, WaiterHeaderControls, WaiterLockScreen } from "./restaurant-waiter"
import { localPrintAvailable } from "@/lib/local-print"
import { getWaiterSession, installWaiterFetch, setWaiterSession, WAITER_ENDED_EVENT, type WaiterSession } from "@/lib/restaurant-waiter-client"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { RestaurantOrder, type CategoryNode, type Order,type OrderAction, type Pending, type Product } from "./restaurant-order"
import { GuestRequestsButton, type GuestRequest, type GuestRequestLine } from "./restaurant-guest-requests"

type Perms = Record<RestaurantPermission, boolean>
type Floor = {
  branch_id: number; permissions: Perms; locations: FloorLocation[]; tables: FloorTable[]; takeaways: Takeaway[]; paid_waiting?: PaidWaiting[]; server_time: string; license_blocked?: string
  me?: { id: string; name: string; switched: boolean }; kitchen_stuck?: number
}
type Catalog = {
  point: any; taxRate: number; products: Product[]; customers: LookupOption[]; currencies: CurrencyOption[]; banks: LookupOption[]; bankBranches: LookupOption[]
  cardTypes: LookupOption[]; campaigns: PosCampaign[]; campaignUsage: PosCampaignUsage; session: any; canPay: boolean; receiptSettings: Record<string, string>
  /** خدمة اضافات المطعم للموقع (سطر «اضافات») */
  extrasService: { id: number; name: string; unitId: number | null; unitName: string } | null
  /** وقت آخر حفظ لإعدادات الموقع — يختلف عن لوحة الطاولات ⇐ الكتالوج قديم ويُعاد تحميله فوراً */
  settingsAt: string
  /** شجرة مجموعات الأصناف (item_groups.parent_id) */
  itemGroups: { id: number; name: string; parentId: number | null }[]
}
type Line = { item: OrderItem; quantity: number }

// قسيمة المطبخ (80مم، بلا أسعار/شعار) وورقة الحساب — من إعدادات طباعة فاتورة المبيعات على الجهاز الذي يطبع
/** مفتاح كتالوج الطلب: الموقع للطاولات، وسالبه للسفري (فئة السعر للسفري) */
const catalogIdOf = (order: { location_id: number; order_type?: string }) => order.order_type === "takeaway" ? -order.location_id : order.location_id
/** سطر «اضافات» يتبع كمية صنفه، ويُحذف إن حُذف الصنف */
const syncExtras = (rows: Pending[]) => rows.flatMap((row) => {
  if (!row.extrasOf) return [row]
  const parent = rows.find((other) => other.key === row.extrasOf)
  return parent ? [parent.quantity === row.quantity ? row : { ...row, quantity: parent.quantity }] : []
})
const kitchenSlip = (settings: any) => ({ ...settings, paper_size: "Receipt80" as const, orientation: "portrait" as const, print_method: "service" as const, copies: 1, copy_labels: "", show_logo: false, show_company_info: false, header_text: "", show_fields: true, show_row_numbers: true, hidden_columns: [], show_totals: false, show_amount_in_words: false, show_notes: false, show_barcode: false, show_signatures: false, show_footer: false, show_page_numbers: false })
const billSlip = (settings: any) => ({ ...settings, printer_scope: "pos" as const, paper_size: "Receipt80" as const, orientation: "portrait" as const, show_totals: true, show_signatures: false, show_amount_in_words: false })
type KitchenTicket = { printer: string; title: string; document: PrintDocument }
// الجهاز المشترك (تابلت للنوادل): يُقفل بعد دقيقتين بلا استخدام ويطلب رمز PIN
const SHARED_KEY = "restaurant-shared-device"
const IDLE_LOCK_MS = 2 * 60_000
const deviceKey = () => {
  try {
    let key = localStorage.getItem("restaurant-device-key")
    if (!key) { key = `dev-${crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)}`; localStorage.setItem("restaurant-device-key", key) }
    return key
  } catch { return "dev-volatile-device" }
}

// بحث عربي متسامح: بلا تشكيل، وتوحيد الألف/الياء/التاء المربوطة
// نفس توحيد البحث في النظام (أ/ا، ة/ه، ى/ي، ؤ، ئ، التشكيل، الأرقام العربية)
const searchKey = (value: string) => normalizeArabicSearch(value)
const CATALOG_REFRESH_MS = 5 * 60_000
const errorOf = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const pad = (value: number) => String(value).padStart(2, "0")
const nowText = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` }

function normalizeCatalog(data: any): Catalog {
  return {
    point: data.point || null,
    taxRate: Math.max(0, Number(data.tax_rate || 0)),
    receiptSettings: data.receiptSettings || {},
    session: data.session || null,
    canPay: Boolean(data.can_pay),
    settingsAt: data.settings_at ? String(data.settings_at) : "",
    extrasService: data.extras_service?.id ? { id: Number(data.extras_service.id), name: String(data.extras_service.product_name || ""), unitId: Number(data.extras_service.unit_id) || null, unitName: String(data.extras_service.unit_name || "") } : null,
    campaigns: data.campaigns || [],
    campaignUsage: data.campaignUsage || {},
    itemGroups: (Array.isArray(data.item_groups) ? data.item_groups : []).map((row: any) => ({ id: Number(row.id), name: String(row.name || ""), parentId: Number(row.parent_id) || null })),
    products: (data.products || []).map((row: any) => ({
      id: Number(row.id), code: String(row.product_code || ""), name: String(row.product_name || "صنف"), price: Number(row.first_price || 0),
      unitId: Number(row.unit_id) || null, unitName: String(row.unit_name || ""), category: String(row.category_name || "غير مصنف"),
      groupPrinter: String(row.group_printer || "").trim(),
      itemPrinter: String(row.item_printer || "").trim(),
      imageUrl: row.image_url ? String(row.image_url) : null, hasImage: Boolean(row.has_image),
      search: searchKey(`${row.product_name || ""} ${row.product_code || ""}`),
      unitPrices: (Array.isArray(row.unit_prices) ? row.unit_prices : []).map((option: any) => ({ unitId: Number(option.unit_id) || null, unitName: String(option.unit_name || ""), price: Number(option.price || 0) })),
      addonGroups: (Array.isArray(row.addon_groups) ? row.addon_groups : []).map((group: any) => ({ name: String(group.name || ""), values: (group.values || []).map(String), prices: group.prices && typeof group.prices === "object" ? group.prices : {} })),
      relatedMode: Number(row.related_items_mode || 1),
      relatedIds: (Array.isArray(row.related_ids) ? row.related_ids : []).map(Number),
      relatedItems: (Array.isArray(row.related_items) ? row.related_items : []).map((option: any) => ({ id: Number(option.related_id), addPrice: option.add_price !== false, noKitchenPrint: option.no_kitchen_print === true, quantity: Number(option.quantity) > 0 ? Number(option.quantity) : 1, unitId: Number(option.unit_id) || null, unitName: String(option.unit_name || "") })),
      extras: (Array.isArray(row.restaurant_extras) ? row.restaurant_extras : []).map((extra: any) => ({
        name: String(extra.name || ""), price: Math.max(0, Number(extra.price) || 0),
        // «طريقة الاختيار» لكل إضافة: مع/بدون، أو اختيار واحد من متعدد من خياراتها
        mode: extra.mode === "multi" ? "multi" as const : "toggle" as const,
        options: (Array.isArray(extra.options) ? extra.options : []).map((option: any) => ({ name: String(option?.name || ""), price: Math.max(0, Number(option?.price) || 0) })).filter((option: any) => option.name),
      })).filter((extra: any) => extra.name),
      extrasMode: row.restaurant_extras_mode === "multi" ? "multi" as const : "toggle" as const,
      groupId: Number(row.group_id) || null,
      followupGroupId: Number(row.restaurant_followup_group_id) || null,
      rawMaterial: row.raw_material === true,
      saleHidden: row.sale_hidden === true,
    })),
    customers: (data.customers || []).map((row: any) => ({ id: Number(row.id), name: String(row.name || ""), code: String(row.code || ""), accountId: Number(row.account_id) || null })),
    currencies: (data.currencies || []).map((row: any) => ({ currency_id: Number(row.currency_id), currency_code: String(row.currency_code || ""), currency_name: String(row.currency_name || ""), rate_to_point: Number(row.rate_to_point || 1) })),
    banks: (data.banks || []).map((row: any) => ({ id: Number(row.id), code: String(row.code || ""), name: String(row.name || "") })),
    bankBranches: (data.bankBranches || []).map((row: any) => ({ id: Number(row.id), bank_id: Number(row.bank_id) || undefined, code: String(row.code || ""), name: String(row.name || "") })),
    cardTypes: (data.cardTypes || []).map((row: any) => ({ id: Number(row.id), name: String(row.name || ""), pinpadMachineId: row.link_bank_machine ? Number(row.pinpad_machine_id) || null : null })),
  }
}

export default function RestaurantPos() {
  const { user } = useAuth()
  const [printPreview, setPrintPreview] = useState<{ title: string; html: string } | null>(null)
  const [floor, setFloor] = useState<Floor | null>(null)
  const [floorError, setFloorError] = useState("")
  const [denied, setDenied] = useState(false)
  const [loadingFloor, setLoadingFloor] = useState(true)
  const [locationFilter, setLocationFilter] = useState<number | "all">("all")
  const [statusFilter, setStatusFilter] = useState<FloorStatusFilter>("all")
  const [now, setNow] = useState(() => Date.now())
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)
  // مظهر الكاشير — نفس إعداد المستخدم في الكاشير (user_settings.pos_theme)
  const [posTheme, setPosTheme] = useState<PosTheme>(DEFAULT_POS_THEME)
  const [themeOpen, setThemeOpen] = useState(false)
  useEffect(() => {
    setPosTheme(readCachedPosTheme())
    let alive = true
    void fetch("/api/settings/pos-theme", { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((body) => {
      if (!alive || !body?.theme) return
      const theme = sanitizePosTheme(body.theme); cachePosTheme(theme); setPosTheme(theme)
    }).catch(() => {})
    return () => { alive = false }
  }, [])
  useEffect(() => { applyPosThemeVars(posTheme) }, [posTheme])
  useEffect(() => () => applyPosThemeVars(null), [])

  const [order, setOrder] = useState<Order | null>(null)
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [catalogError, setCatalogError] = useState("")
  const [catalogLoading, setCatalogLoading] = useState(false)
  const catalogCache = useRef(new Map<number, Catalog>())
  const [pending, setPending] = useState<Pending[]>([])
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState("all")
  const [mobileTab, setMobileTab] = useState<"menu" | "ticket">("menu")
  const [busy, setBusy] = useState(false)
  // دون اتصال (lib/restaurant-offline.ts): هذا الجهاز يحفظ عملياته ويزامنها عند عودة الاتصال
  setRestaurantOfflineScope(currentPosTenantKey(user?.id))
  const [offline, setOffline] = useState(false)
  const [offlineQueue, setOfflineQueue] = useState<OfflineOp[]>([])
  const refreshQueue = useCallback(() => setOfflineQueue(offlineOps()), [])

  // ---------------- النادل: جلسة PIN لهذا التبويب، الجهاز المشترك، الطباعة المحلية أو طابور المطبخ ----------------
  installWaiterFetch()
  const [waiter, setWaiter] = useState<WaiterSession | null>(() => (typeof window === "undefined" ? null : getWaiterSession()))
  const [sharedDevice, setSharedDevice] = useState(() => { try { return localStorage.getItem(SHARED_KEY) === "1" } catch { return false } })
  const [pinDialog, setPinDialog] = useState<null | "switch" | "set">(null)
  const [pinBusy, setPinBusy] = useState(false)
  const [pinError, setPinError] = useState("")
  const [hasPin, setHasPin] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)
  const [waiters, setWaiters] = useState<{ id: string; name: string; role_name?: string | null }[]>([])
  const [waitersLoading, setWaitersLoading] = useState(false)
  // null = لم يُفحص بعد؛ true = جهاز كاشير بخدمة الطباعة (يطبع مباشرة + يطبع طابور الجوالات)؛ false = جوال/تابلت (طابور)
  const [canPrintHere, setCanPrintHere] = useState<boolean | null>(null)
  const lastActivity = useRef(Date.now())

  const [openTable, setOpenTable] = useState<FloorTable | null>(null)
  const [guests, setGuests] = useState(2)
  const [takeawayOpen, setTakeawayOpen] = useState(false)
  const [takeawayName, setTakeawayName] = useState("")
  const [takeawayLocation, setTakeawayLocation] = useState<number | null>(null)
  const [picker, setPicker] = useState<null | "transfer" | "merge">(null)
  const [transferFrom, setTransferFrom] = useState<number | null>(null)
  const [splitOpen, setSplitOpen] = useState(false)
  const [splitQty, setSplitQty] = useState<Record<number, number>>({})
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState("")
  const [valueDialog, setValueDialog] = useState<null | "discount" | "takeaway_name">(null)
  // اختيار يدوي من الأصناف التابعة (related_items_mode = 4): الصنف الأب + التوابع المؤشَّرة
  const [relatedPick, setRelatedPick] = useState<{ product: Product; options: Product[]; selected: number[]; includeParent?: boolean } | null>(null)
  // «اظهار الاصناف التابعة للمجموعة بعد الاختيار»: بعد إضافة الصنف يُختار صنف واحد من مجموعته المحددة (أو تخطي)
  const [followupPick, setFollowupPick] = useState<{ product: Product; options: Product[] } | null>(null)
  const [extrasWizard, setExtrasWizard] = useState<{ product: Product; related: Product[]; includeParent: boolean; attrs?: { addons: Addon[]; note: string } } | null>(null)
  // kind "new": صنف له «المتغيرات والخصائص» لم يُضف بعد — لا يظهر في الطلب حتى يُختار (الإلغاء لا يضيف شيئاً)
  const [addonsTarget, setAddonsTarget] = useState<
    | { kind: "pending"; key: string }
    | { kind: "item"; item: OrderItem }
    | { kind: "new"; product: Product; related: Product[]; includeParent: boolean; chosen?: ExtraChoice[] }
    | null
  >(null)
  const [editing, setEditing] = useState<{ kind: "item"; item: OrderItem } | { kind: "pending"; key: string } | null>(null)
  const [scopeOpen, setScopeOpen] = useState(false)
  const [payLines, setPayLines] = useState<{ lines: Line[]; partial: boolean } | null>(null)
  const [payments, setPayments] = useState<PaymentDetail[]>([])
  const [cashAmounts, setCashAmounts] = useState<Record<number, number>>({})
  const [payCustomerId, setPayCustomerId] = useState<number | null>(null)
  // نظام النقاط الذهبية (lib/loyalty.ts): عضو لفاتورة الدفع — يكسب نقاطاً ويمكنه الدفع بنقاطه (يتطلب اتصالاً)
  const loyaltyConfig = useLoyaltyConfig()
  const [loyaltyMember, setLoyaltyMember] = useState<LoyaltyMemberInfo | null>(null)
  const [loyaltyOpen, setLoyaltyOpen] = useState(false)
  // عضو مختار من شاشة الطلب (زر «النقاط الذهبية») — يُحمَّل تلقائياً في نافذة الدفع لنفس الطلب
  const [presetLoyalty, setPresetLoyalty] = useState<{ orderId: number; member: LoyaltyMemberInfo } | null>(null)
  const [payError, setPayError] = useState("")

  // عهدة المطعم (لكل موقع) — نفس نوافذ عهدة الكاشير
  const [custodyLocation, setCustodyLocation] = useState<number | null>(null)

  const [custodyInfo, setCustodyInfo] = useState<{ session: any; pending: any[]; active_shift: any; currencies: CurrencyOption[] } | null>(null)
  const [custodyOpen, setCustodyOpen] = useState(false)
  const [custodyAction, setCustodyAction] = useState("cash_in")
  const [custodyAmount, setCustodyAmount] = useState(0)
  const [custodyAmounts, setCustodyAmounts] = useState<Record<number, number>>({})
  const [movementAmounts, setMovementAmounts] = useState<Record<number, number>>({})
  const [custodyCurrencyId, setCustodyCurrencyId] = useState(0)
  const [custodyNote, setCustodyNote] = useState("")
  const [custodyError, setCustodyError] = useState("")
  const [custodyBusy, setCustodyBusy] = useState(false)

  const perms = floor?.permissions
  const can = (key: RestaurantPermission) => Boolean(perms?.[key])
  // صلاحية غير ممنوحة ⇐ نافذة "لا يوجد لديك صلاحية" مع رمز تفعيل لايميلي مدير النظام والمسؤول على الموقع
  const ensurePermission = async (key: RestaurantPermission, locationId?: number | null) =>
    can(key) || askPermissionApproval({ scope: "restaurant", key, name: RESTAURANT_PERMISSIONS[key], scopeId: locationId ?? null }, { fresh: true })
  // قبل فتح نافذة إجراء أو تنفيذه: الأزرار تبقى ظاهرة، والنقر بلا صلاحية يفتح نافذة رمز التفعيل أولاً
  const gated = (key: RestaurantPermission, fn: () => void, locationId?: number | null) => () => { void ensurePermission(key, locationId).then((ok) => { if (ok) fn() }) }
  // لوحة الطلب تُظهر كل أدواتها مفعّلة؛ الصلاحية تُفحص (أو تُطلب موافقتها) عند النقر في المعالجات أدناه
  const showAll = (_key: RestaurantPermission) => true

  const loadFloor = useCallback(async (silent = false) => {
    if (!silent) setLoadingFloor(true)
    try {
      const response = await fetch("/api/restaurant/floor", { cache: "no-store" })
      if (response.status === 403) { setDenied(true); setFloorError(await errorOf(response, "لا توجد صلاحية")); return }
      if (!response.ok) throw new Error(await errorOf(response, "تعذر تحميل الطاولات"))
      const data = await response.json()
      cacheFloor(data)
      setOffline(false)
      // طلبات هذا الجهاز دون اتصال لم تُزامن بعد تبقى ظاهرة فوق لوحة الخادم
      setDenied(false); setFloorError(""); setFloor(hasQueuedOps() ? offlineFloor() || data : data)
    } catch (error) {
      const cached = isNetworkError(error) ? offlineFloor() : null
      if (cached) { setOffline(true); setDenied(false); setFloorError(""); setFloor(cached); return }
      if (!silent) setFloorError(error instanceof Error ? error.message : tr("تعذر تحميل الطاولات"))
    } finally {
      if (!silent) setLoadingFloor(false)
    }
  }, [])

  useEffect(() => { void loadFloor() }, [loadFloor])
  useEffect(() => { void localPrintAvailable().then(setCanPrintHere) }, [])
  // انتهاء جلسة النادل على الخادم (انتهت صلاحيتها/أُوقف الحساب) ⇐ قفل
  useEffect(() => {
    const onEnded = () => { setWaiter(null); setOrder(null); setPending([]); setMessage({ type: "error", text: tr("انتهت جلسة النادل — أدخل رمز PIN من جديد") }); void loadFloor(true) }
    window.addEventListener(WAITER_ENDED_EVENT, onEnded)
    return () => window.removeEventListener(WAITER_ENDED_EVENT, onEnded)
  }, [loadFloor])
  // الجهاز المشترك: قفل تلقائي بعد دقيقتين بلا لمس/كتابة
  useEffect(() => {
    if (!sharedDevice || !waiter) return
    const touch = () => { lastActivity.current = Date.now() }
    touch()
    window.addEventListener("pointerdown", touch); window.addEventListener("keydown", touch)
    const timer = window.setInterval(() => { if (Date.now() - lastActivity.current > IDLE_LOCK_MS) void lockWaiter(true) }, 10_000)
    return () => { window.removeEventListener("pointerdown", touch); window.removeEventListener("keydown", touch); window.clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedDevice, waiter])
  // جهاز الكاشير (خدمة الطباعة متاحة) وشاشة المطعم مفتوحة: يطبع قسائم المطبخ/الحساب التي أرسلتها جوالات النوادل
  useEffect(() => {
    if (!canPrintHere) return
    let stopped = false, running = false
    const device = deviceKey()
    const post = (body: Record<string, unknown>) => fetch("/api/restaurant/kitchen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device, ...body }) })
    const tick = async () => {
      if (running || stopped || document.visibilityState !== "visible") return
      running = true
      try {
        const response = await post({ action: "claim" })
        if (!response.ok) return
        const tickets: { id: number; kind: string; printer: string | null; title: string | null; document: PrintDocument }[] = (await response.json()).tickets || []
        if (!tickets.length) return
        const { settings, company } = await loadVoucherPrintSettings(12)
        const printed: number[] = [], failed: { id: number; error: string }[] = []
        for (const ticket of tickets) {
          try {
            if (ticket.kind === "bill") await printVoucherWithSettings(ticket.document, billSlip(settings), company)
            else await printVoucherWithSettings(ticket.document, { ...kitchenSlip(settings), printer_name: ticket.printer || settings.printer_name, printer_scope: ticket.printer ? "fixed" : "pos" }, company)
            printed.push(ticket.id)
          } catch (error) {
            failed.push({ id: ticket.id, error: error instanceof Error ? error.message : "تعذرت الطباعة" })
          }
        }
        await post({ action: "ack", printed, failed })
        if (failed.length) setMessage({ type: "error", text: tr("تعذرت طباعة {0} من قسائم النوادل: {1}", failed.length, failed[0].error) })
        void loadFloor(true)
      } catch { /* يُعاد في الدورة التالية */ } finally {
        running = false
      }
    }
    const timer = window.setInterval(() => void tick(), 4000)
    void tick()
    return () => { stopped = true; window.clearInterval(timer) }
  }, [canPrintHere, loadFloor])
  // تحديث لوحة الطاولات دورياً (مستخدمون آخرون يفتحون/يدفعون طاولات) والوقت المنقضي
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now())
      if (document.visibilityState === "visible" && !order) void loadFloor(true)
    }, 15000)
    return () => window.clearInterval(timer)
  }, [loadFloor, order])
  useEffect(() => { if (!message) return; const t = window.setTimeout(() => setMessage(null), 6000); return () => window.clearTimeout(t) }, [message])

  // الكتالوج: من الذاكرة أو من IndexedDB فوراً (كالكاشير) ثم تحديث بالخلفية؛ التحميل الكامل يُنتظر فقط أول مرة على الجهاز
  const catalogKey = useCallback((locationId: number) => `restaurant:${currentPosTenantKey(user?.id)}:location:${locationId}`, [user?.id])
  const catalogAt = useRef(new Map<number, number>())
  // ختم كتالوج الأصناف (lib/catalog-stamp.ts) لآخر تحميل — يتغيّر عند أي تعديل في الأصناف/الأسعار
  const catalogStamp = useRef("")
  const activeLocation = useRef<number | null>(null)
  /** مفتاح الكتالوج المعروض فعلاً في الشاشة (قد يختلف عن activeLocation أثناء التحميل) */
  const shownCatalogId = useRef<number | null>(null)
  // مفتاح الكتالوج: رقم الموقع للطاولات، وسالبه للسفري (أسعار «فئة السعر للسفري» — api/restaurant/catalog?order_type=takeaway)
  const fetchCatalog = useCallback(async (locationId: number) => {
    const response = await fetch(`/api/restaurant/catalog?location_id=${Math.abs(locationId)}${locationId < 0 ? "&order_type=takeaway" : ""}`, { cache: "no-store" })
    if (!response.ok) throw new Error(await errorOf(response, "تعذر تحميل الأصناف"))
    const raw = await response.json()
    if (raw?.catalog_stamp) catalogStamp.current = String(raw.catalog_stamp)
    const next = normalizeCatalog(raw)
    catalogCache.current.set(locationId, next)
    catalogAt.current.set(locationId, Date.now())
    void savePosCatalog(catalogKey(locationId), raw).catch(() => undefined)
    if (activeLocation.current === locationId) {
      shownCatalogId.current = locationId
      setCatalog(next)
      // الخادم أعاد قائمة فارغة: سبب واضح بدل «لا توجد أصناف مطابقة»
      setCatalogError(next.products.length ? "" : tr("لا توجد أصناف لهذا الموقع — تحقق من «المستودع» في إعدادات الموقع (الأصناف المقيّدة بمستودعات أخرى لا تظهر)"))
    }
    return next
  }, [catalogKey])
  // تحديث الأصناف تلقائياً: الختم يُفحص كل 20 ثانية؛ عند تغيّره تُعتبر كل الكتالوجات المحفوظة قديمة ويُعاد تحميل
  // كتالوج الموقع المعروض بالخلفية (كان التحديث كل 5 دقائق فقط)
  useEffect(() => {
    let busy = false
    const check = async () => {
      if (busy || !navigator.onLine || document.visibilityState !== "visible" || !catalogStamp.current) return
      busy = true
      try {
        const data = await fetch("/api/pos/catalog-stamp", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null))
        if (!data?.stamp || data.stamp === catalogStamp.current) return
        for (const key of catalogAt.current.keys()) catalogAt.current.set(key, 0)
        const current = activeLocation.current
        if (current !== null) await fetchCatalog(current)
        else catalogStamp.current = String(data.stamp)
      } catch { /* الدورة التالية */ } finally { busy = false }
    }
    const timer = window.setInterval(() => void check(), 20_000)
    return () => window.clearInterval(timer)
  }, [fetchCatalog])

  const loadCatalog = useCallback(async (locationId: number, force = false) => {
    activeLocation.current = locationId
    setCatalogError("")
    // كتالوج موقع/نوع آخر معروض (طاولات ⇄ سفري، أو موقع سابق): يُخفى فوراً حتى يجهز الصحيح — كان يبقى قابلاً للنقر
    // أثناء قراءة النسخة المحفوظة/فحص الإعدادات، فيُضاف الصنف بسعر فئة الطاولات (36) لطلب سفري (35)
    if (shownCatalogId.current !== locationId) { shownCatalogId.current = null; setCatalog(null); setCatalogLoading(true) }
    const show = (value: Catalog) => { if (activeLocation.current !== locationId) return; shownCatalogId.current = locationId; setCatalog(value) }
    try {
      let cached = catalogCache.current.get(locationId) || null
      if (!cached && !force) {
        const stored = await loadPosCatalog<any>(catalogKey(locationId)).catch(() => null)
        if (stored?.catalog) { cached = normalizeCatalog(stored.catalog); catalogCache.current.set(locationId, cached); catalogAt.current.set(locationId, 0) }
      }
      // إعدادات الموقع تغيّرت منذ حفظ الكتالوج (وقت الحفظ في لوحة الطاولات مختلف): تحميل فوري بدل انتظار التحديث الدوري
      const stamp = floorRef.current?.locations.find((row) => row.id === Math.abs(locationId))?.settings_at
      if (cached && stamp && cached.settingsAt !== String(stamp)) {
        try { return await fetchCatalog(locationId) } catch { /* دون اتصال: النسخة المحفوظة */ }
      }
      // نسخة محفوظة بلا أصناف: لا تُعرض شاشة فارغة بصمت — تحميل فعلي يُظهر سبب الخطأ إن فشل
      if (cached && !cached.products.length) cached = null
      if (cached) {
        show(cached)
        if (force || Date.now() - (catalogAt.current.get(locationId) || 0) > CATALOG_REFRESH_MS) void fetchCatalog(locationId).catch(() => undefined)
        return cached
      }
      try {
        return await fetchCatalog(locationId)
      } catch (error) {
        if (activeLocation.current === locationId) { setCatalog(null); setCatalogError(error instanceof Error ? error.message : tr("تعذر تحميل الأصناف")) }
        return null
      }
    } finally {
      if (activeLocation.current === locationId) setCatalogLoading(false)
    }
  }, [catalogKey, fetchCatalog])
  const floorRef = useRef<Floor | null>(null)
  floorRef.current = floor
  // حفظ إعدادات موقع (شاشة المواقع، نفس التبويب أو تبويب آخر): تُمسح نسخ الكتالوج وتُعاد اللوحة والطلب المفتوح فوراً
  const orderRef = useRef(order)
  orderRef.current = order
  useEffect(() => {
    const refresh = () => {
      catalogCache.current.clear(); catalogAt.current.clear()
      void loadFloor(true)
      const current = orderRef.current
      if (current?.location_id) void loadCatalog(catalogIdOf(current), true)
    }
    const onStorage = (event: StorageEvent) => { if (event.key === "restaurant-settings-changed") refresh() }
    window.addEventListener("restaurant-settings-changed", refresh)
    window.addEventListener("storage", onStorage)
    return () => { window.removeEventListener("restaurant-settings-changed", refresh); window.removeEventListener("storage", onStorage) }
  }, [loadFloor, loadCatalog])

  // سفري حُوِّل إلى طاولة (أو العكس): أسعار الإضافات التالية من فئة سعر النوع الجديد
  useEffect(() => {
    if (!order?.location_id) return
    const id = catalogIdOf(order)
    if (activeLocation.current !== id) void loadCatalog(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.location_id, order?.order_type, loadCatalog])

  const showOrder = useCallback(async (orderId: number) => {
    setBusy(true)
    const showLocal = () => {
      const local = offlineOrder(orderId)
      if (!local || local.status !== "open") { setMessage({ type: "error", text: tr("الطلب غير محفوظ على هذا الجهاز — يحتاج اتصالاً لفتحه") }); return }
      setOrder(local); setPending([]); setQuery(""); setCategory("all"); setMobileTab("menu")
      void loadCatalog(catalogIdOf(local))
    }
    try {
      if (hasOfflineChanges(orderId)) { showLocal(); return }
      const response = await fetch(`/api/restaurant/orders?id=${orderId}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorOf(response, "تعذر تحميل الطلب"))
      const data: Order = await response.json()
      cacheOrder(data)
      if (data.status !== "open") { setMessage({ type: "error", text: tr("الطلب لم يعد مفتوحاً") }); await loadFloor(true); return }
      setOrder(data); setPending([]); setQuery(""); setCategory("all"); setMobileTab("menu")
      void loadCatalog(catalogIdOf(data))
    } catch (error) {
      if (isNetworkError(error)) { setOffline(true); showLocal(); return }
      setMessage({ type: "error", text: error instanceof Error ? error.message : tr("تعذر تحميل الطلب") })
    } finally {
      setBusy(false)
    }
  }, [loadCatalog, loadFloor])

  /** تنفيذ إجراء على الطلب؛ الاستجابة تحمل الطلب المحدَّث */
  /** آخر خطأ أعاده act — نافذة الدفع تعرضه بدل «راجع الرسالة» */
  const lastActError = useRef("")
  const act = useCallback(async (action: string, body: Record<string, unknown>, success?: string, stayOnFloor = false): Promise<any> => {
    setBusy(true)
    // دون اتصال (أو طلب عليه عمليات لم تُزامن): يُطبَّق محلياً ويُحفظ في طابور المزامنة — lib/restaurant-offline.ts
    const runLocal = () => {
      if (!OFFLINE_ACTIONS.has(action)) throw new Error(tr("هذا الإجراء يحتاج اتصالاً بالخادم — متاح عند عودة الاتصال"))
      const data = applyOffline(action, body, { floor, userName: user?.fullName || user?.username || "" })
      if (data.order && data.order.status === "open") setOrder(data.order)
      else if (data.order) { setOrder(null); setPending([]) }
      if (success) setMessage({ type: "success", text: tr("{0} — دون اتصال، ستُزامن عند عودة الاتصال", success) })
      setFloor(offlineFloor()); refreshQueue()
      return data
    }
    try {
      if (body.order_id !== undefined && hasOfflineChanges(Number(body.order_id))) return runLocal()
      let response: Response
      try {
        response = await fetch("/api/restaurant/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...body }) })
      } catch (error) {
        if (!isNetworkError(error)) throw error
        setOffline(true)
        return runLocal()
      }
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (response.status === 409 && order) void showOrder(order.id)
        throw new Error(String(data?.error || "تعذر تنفيذ العملية"))
      }
      if (stayOnFloor) { /* إجراء من بطاقة الطاولة: لا يُفتح الطلب */ }
      else if (data.order && data.order.status === "open") setOrder(data.order)
      else if (data.order) { setOrder(null); setPending([]) }
      if (success) setMessage({ type: "success", text: success })
      void loadFloor(true)
      return data
    } catch (error) {
      const text = error instanceof Error ? error.message : tr("تعذر تنفيذ العملية")
      lastActError.current = text
      setMessage({ type: "error", text })
      return null
    } finally {
      setBusy(false)
    }
  }, [floor, loadFloor, order, refreshQueue, showOrder, user?.fullName, user?.username])

  /** «تحويل إلى جاهز» بدل شاشة المطبخ — من شاشة الطلب أو من بطاقة الطاولة/السفري */
  const markReady = (orderId: number, locationId: number | null | undefined, seen: string | null, fromFloor = false) => gated("markReady", () => {
    void act("mark_ready", { order_id: orderId, seen }, tr("تم تحويل الطلب إلى جاهز"), fromFloor)
      .then((data) => { if (!data && fromFloor) void loadFloor(true) })
  }, locationId)()

  // المزامنة: عند عودة الاتصال، ودورياً ما دام في الطابور عمليات
  const runSync = useCallback(async () => {
    if (!hasQueuedOps()) { refreshQueue(); return }
    const result = await syncRestaurantOffline()
    refreshQueue()
    if (result.network) { setOffline(true); return }
    setOffline(false)
    if (result.done || result.failed) {
      const parts = [tr("تمت مزامنة {0} عملية من وقت الانقطاع", result.done), ...(result.failed ? [tr("فشلت {0} — راجع التنبيه", result.failed)] : []), ...result.notes.map((note) => tr(note))]
      setMessage({ type: result.failed ? "error" : "success", text: parts.join(" — ") })
      setOrder((current) => (current && current.id < 0 ? null : current))
      void loadFloor(true)
    }
  }, [loadFloor, refreshQueue])
  useEffect(() => {
    refreshQueue()
    const onOnline = () => void runSync()
    window.addEventListener("online", onOnline)
    const timer = window.setInterval(() => { if (hasQueuedOps() && navigator.onLine) void runSync() }, 20_000)
    void runSync()
    return () => { window.removeEventListener("online", onOnline); window.clearInterval(timer) }
  }, [refreshQueue, runSync])

  useNavigationGuard(() => pending.length > 0, (continueNavigation) => {
    void confirmYesNo(tr("توجد أصناف لم تُرسل للطاولة بعد. هل تريد المتابعة وتجاهلها؟")).then((ok) => { if (ok) { logPendingDiscard("تحديث أو إغلاق التبويب / الانتقال لشاشة أخرى"); setPending([]); continueNavigation() } })
  })

  // مراقبة المطعم: حركات على أسطر لم تُرسل بعد (كـ«حذف صنف من فاتورة» في الكاشير) — تسجيل بلا انتظار
  const logPending = (event: "pending_remove" | "pending_reduce" | "pending_discount" | "pending_discard", details: Record<string, unknown>, keepalive = false) => {
    if (!order || order.id <= 0) return
    void fetch("/api/restaurant/orders", { method: "POST", keepalive, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "log", order_id: order.id, event, details }) }).catch(() => {})
  }
  const pendingLine = (row: Pending, quantity = row.quantity) => ({ product_id: row.productId, product_name: row.name, quantity, price: row.price, unit_name: row.unitName })
  const logPendingChange = (key: string, nextQuantity: number) => {
    const row = pending.find((line) => line.key === key)
    if (!row || row.extrasOf || nextQuantity >= row.quantity) return
    if (nextQuantity > 0) logPending("pending_reduce", { ...pendingLine(row, nextQuantity), from: row.quantity })
    else logPending("pending_remove", pendingLine(row))
  }
  // مرجع ثابت لمجموعة الأسطر غير المرسلة الحالية: نفس «الخروج» يصل مرة واحدة حتى لو أُرسل من أكثر من مكان (الخادم يتجاهل المكرر)
  const discardRefId = useRef("")
  const pendingDiscardDetails = (reason: string) => {
    const rows = pending.filter((row) => !row.extrasOf)
    if (!rows.length) return null
    if (!discardRefId.current) discardRefId.current = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    return { items: rows.map((row) => pendingLine(row)), total: round4(rows.reduce((sum, row) => sum + row.price * row.quantity * (1 - Number(row.discount || 0) / 100), 0)), ...(reason ? { reason } : {}), client_ref: discardRefId.current }
  }
  const logPendingDiscard = (reason = "", keepalive = false) => {
    const details = pendingDiscardDetails(reason)
    if (details) logPending("pending_discard", details, keepalive)
  }
  // 2026-12-14: تحديث الصفحة/إغلاقها مع أصناف لم تُرسل (الأسطر غير المرسلة لا تُحفظ على الجهاز فتضيع):
  //  • عند مغادرة الصفحة: محاولة إرسال فورية (keepalive) — قد يُسقطها المتصفح
  //  • وتبقى نسخة في sessionStorage (تخص هذا التبويب وتبقى بعد التحديث) تُرسل عند فتح الشاشة مجدداً
  //  الخادم يتجاهل الثانية إن وصلت الأولى (client_ref)
  const DISCARD_MARK = "restaurant:pending-discard"
  // أولاً: قراءة نسخة الجلسة السابقة (قبل أن يمسحها تأثير المزامنة التالي)
  useEffect(() => {
    let saved: { order_id?: number; details?: unknown } | null = null
    try { saved = JSON.parse(sessionStorage.getItem(DISCARD_MARK) || "null"); sessionStorage.removeItem(DISCARD_MARK) } catch { saved = null }
    if (saved?.order_id && saved.details) void fetch("/api/restaurant/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "log", order_id: saved.order_id, event: "pending_discard", details: saved.details }) }).catch(() => {})
    const onPageHide = () => logDiscardRef.current("تحديث أو إغلاق الصفحة", true)
    window.addEventListener("pagehide", onPageHide)
    return () => window.removeEventListener("pagehide", onPageHide)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      const details = order && order.id > 0 ? pendingDiscardDetails("تحديث أو إغلاق الصفحة") : null
      if (details) sessionStorage.setItem(DISCARD_MARK, JSON.stringify({ order_id: order!.id, details }))
      else { sessionStorage.removeItem(DISCARD_MARK); if (!pending.length) discardRefId.current = "" }
    } catch { /* بلا تخزين */ }
  }, [pending, order?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const logDiscardRef = useRef(logPendingDiscard)
  logDiscardRef.current = logPendingDiscard
  const backToFloor = async () => {
    if (pending.length && !(await confirmYesNo(tr("توجد أصناف لم تُرسل بعد. هل تريد تجاهلها والعودة للطاولات؟")))) return
    logPendingDiscard("العودة للطاولات")
    releaseGuest()
    setOrder(null); setPending([]); setPayLines(null); void loadFloor(true)
  }

  const clickTable = async (table: FloorTable) => {
    if (table.order_id) { void showOrder(table.order_id); return }
    if (!(await ensurePermission("openTable", table.location_id))) { setMessage({ type: "error", text: tr("لا توجد لديك صلاحية فتح طاولة") }); return }
    setGuests(Math.min(table.seats || 2, 2) || 1); setOpenTable(table)
  }
  const confirmOpenTable = async () => {
    if (!openTable) return
    const data = await act("open", { table_id: openTable.id, guests })
    setOpenTable(null)
    if (data?.order_id) void showOrder(Number(data.order_id))
  }

  // ---------------- العهدة ----------------
  const custodyLocationName = floor?.locations.find((l) => l.id === custodyLocation)?.name || ""
  const custodyCurrency = (custodyInfo?.currencies || [])[0]
  const loadCustody = useCallback(async (locationId: number) => {
    // دون اتصال: آخر عهدة محفوظة للموقع (الدفع دون اتصال يتطلب عهدة كانت مفتوحة)
    const response = await fetch(`/api/restaurant/custody?location_id=${locationId}`, { cache: "no-store" }).catch((error) => {
      const cached = isNetworkError(error) ? cachedCustody(locationId) : null
      if (!cached) throw new Error(tr("لا يوجد اتصال بالخادم ولا عهدة محفوظة لهذا الموقع"))
      return { ok: true, json: async () => cached, offline: true } as unknown as Response
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(String(data?.error || "تعذر تحميل العهدة"))
    const info = {
      session: data.session || null, pending: data.pending || [], active_shift: data.active_shift || null,
      currencies: (data.currencies || []).map((row: any) => ({ currency_id: Number(row.currency_id), currency_code: String(row.currency_code || ""), currency_name: String(row.currency_name || ""), rate_to_point: Number(row.rate_to_point || 1) })),
    }
    if (!(response as any).offline) cacheCustody(locationId, data)
    setCustodyInfo(info)
    return info
  }, [])
  const openCustody = async (locationId?: number | null) => {
    // العهدة واحدة للمستخدم على كل المواقع: أي موقع يكفي لتحديد الفرع والعملة — لا سؤال «عهدة أي موقع؟»
    const resolved = locationId ?? custodyLocation ?? (locationFilter !== "all" ? locationFilter : floor?.locations[0]?.id ?? null)
    if (!resolved) return
    setCustodyLocation(resolved); setCustodyError(""); setCustodyNote(""); setMovementAmounts({}); setCustodyAmount(0)
    try {
      const info = await loadCustody(resolved)
      const session = info.session
      setCustodyAction(session ? "cash_in" : info.pending.length ? "receive" : "open")
      const amounts: Record<number, number> = {}
      for (const row of session?.currencies || []) amounts[Number(row.currency_id)] = Number(row.expected_amount || 0)
      setCustodyAmounts(amounts)
      setCustodyCurrencyId(Number(info.currencies[0]?.currency_id || 0))
      if (!(await ensurePermission(session ? "handoverCustody" : "receiveCustody", resolved))) return
      setCustodyOpen(true)
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : tr("تعذر تحميل العهدة") })
    }
  }
  const runCustody = async (sourceId?: number, shiftGuid?: string) => {
    if (!custodyLocation || !custodyInfo) return
    const session = custodyInfo.session
    const action = !session ? (sourceId ? "receive" : "open") : custodyAction
    const currencies = custodyInfo.currencies
    setCustodyBusy(true); setCustodyError("")
    try {
      const amountsFor = (source: Record<number, number>) => currencies.map((row) => ({ currency_id: row.currency_id, amount: Number(source[row.currency_id] || 0) }))
      const response = await fetch("/api/restaurant/custody", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action, location_id: custodyLocation, shift_guid: shiftGuid, source_session_id: sourceId, note: custodyNote, amount: custodyAmount,
          currency_amounts: action === "cash_in" || action === "cash_out" ? amountsFor(movementAmounts).filter((row) => row.amount > 0) : amountsFor(custodyAmounts),
        }),
      }).catch(() => { throw new Error(tr(custodyOfflineMessage(action))) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(data?.error || "فشلت عملية العهدة"))
      // إيصال تسليم/إغلاق العهدة بنفس طريقة الكاشير
      if (session && (action === "handover" || action === "close")) {
        void printCustodyHandover({
          kind: action === "close" ? "close" : "handover", pointName: custodyLocationName, userName: user?.fullName || user?.username || "",
          currencyCode: custodyCurrency?.currency_code || "", session, currencies, amounts: { ...custodyAmounts }, note: custodyNote,
        }).catch((error) => setMessage({ type: "error", text: tr("تمت العملية لكن تعذرت الطباعة: {0}", error instanceof Error ? error.message : "") }))
      }
      setMessage({ type: "success", text: tr("تم تنفيذ عملية العهدة بنجاح") })
      setCustodyOpen(false); setMovementAmounts({}); setCustodyNote("")
      await loadCustody(custodyLocation)
    } catch (error) {
      setCustodyError(error instanceof Error ? error.message : tr("فشلت عملية العهدة"))
    } finally {
      setCustodyBusy(false)
    }
  }
  // زر العهدة ظاهر دائماً؛ بلا صلاحية تظهر نافذة رمز التفعيل قبل نافذة العهدة (openCustody)
  // النادل (بلا دفع ولا استلام/تسليم عهدة): لا تظهر له العهدة؛ غيره تُفحص صلاحيته عند النقر (رمز التفعيل)
  const waiterMode = Boolean(perms) && !can("pay") && !can("receiveCustody") && !can("handoverCustody")
  const canCustody = !waiterMode
  // الموقع الحالي (الطلب المفتوح، ثم العهدة، ثم فلتر الموقع أو الموقع الوحيد) — إليه يُرسل رمز تفعيل الصلاحية
  const approvalLocationRef = useRef<number | null>(null)
  approvalLocationRef.current = order?.location_id ?? custodyLocation ?? (locationFilter !== "all" ? locationFilter : floor?.locations.length === 1 ? floor.locations[0].id : null)
  useEffect(() => setApprovalScopeProvider("restaurant", () => approvalLocationRef.current), [])
  // عند فتح الشاشة بلا عهدة مفتوحة للمستخدم على أي موقع: افتح نافذة العهدة مباشرة (مرة واحدة)
  const custodyAutoChecked = useRef(false)
  // انتهى فحص العهدة عند الفتح (أو لا ينطبق) — بعده فقط يُفتح طلب السفري التلقائي لموقع «سفري فقط»
  const [custodyReady, setCustodyReady] = useState(false)
  useEffect(() => {
    if (custodyAutoChecked.current || !floor) return
    if (!can("receiveCustody")) { setCustodyReady(true); return }
    const locations = floor.locations || []
    if (!locations.length) { setCustodyReady(true); return }
    custodyAutoChecked.current = true
    void (async () => {
      try {
        // عهدة واحدة للمستخدم: يكفي فحص موقع واحد (الفلتر أو الأول)
        const locationId = locationFilter !== "all" ? locationFilter : locations[0].id
        const response = await fetch(`/api/restaurant/custody?location_id=${locationId}`, { cache: "no-store" }).catch(() => null)
        const data = response?.ok ? await response.json().catch(() => null) : null
        if (!data || data.session) return
        await openCustody(locationId)
      } finally { setCustodyReady(true) }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [floor])

  // «سفري فقط»: الموقع الحالي (فلتر الموقع أو الموقع الوحيد في الفرع) يعمل بطلبات سفري فقط ⇐ فتح المطعم يبدأ طلب سفري
  const locationById = (id: number | null | undefined) => (id ? floor?.locations.find((location) => location.id === Number(id)) : undefined)
  const takeawayOnlyId = (() => {
    const id = locationFilter !== "all" ? locationFilter : floor?.locations.length === 1 ? floor.locations[0].id : null
    return locationById(id)?.takeaway_only ? Number(id) : null
  })()
  /** طلب سفري للموقع: يُعاد استخدام طلب سفري فارغ مفتوح (لا تتكدس طلبات فارغة)، وإلا يُفتح جديد */
  const openTakeawayAt = async (locationId: number) => {
    const empty = (floor?.takeaways || []).find((row) => row.location_id === locationId && Number(row.items_count) === 0 && Number(row.paid_amount) === 0)
    if (empty) { void showOrder(empty.order_id); return }
    if (!(await ensurePermission("takeaway", locationId))) return
    await confirmTakeaway(locationId)
  }
  const takeawayAutoStarted = useRef(false)
  useEffect(() => {
    if (takeawayAutoStarted.current || !takeawayOnlyId || order || !custodyReady || custodyOpen || busy) return
    takeawayAutoStarted.current = true
    void openTakeawayAt(takeawayOnlyId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takeawayOnlyId, order, custodyReady, custodyOpen, busy])
  const custodyDialogs = (
    <>
      {custodyInfo && (
        <>
          <PosStartSessionDialog open={custodyOpen && !custodyInfo.session} onOpenChange={setCustodyOpen} userName={user?.fullName || user?.username || ""}
            currency={custodyCurrency?.currency_name || ""} amount={custodyAmount} onAmountChange={setCustodyAmount} currencies={custodyInfo.currencies}
            amounts={custodyAmounts} onCurrencyAmountChange={(currencyId, amount) => setCustodyAmounts((current) => ({ ...current, [currencyId]: amount }))}
            busy={custodyBusy} online error={custodyError} pending={custodyInfo.pending} activeShift={custodyInfo.active_shift}
            onConfirm={(sourceId, shiftGuid) => void runCustody(sourceId, shiftGuid)} />
          <PosHandoverDialog open={custodyOpen && !!custodyInfo.session} onOpenChange={setCustodyOpen} session={custodyInfo.session} userName={user?.fullName || user?.username || ""}
            currencyCode={custodyCurrency?.currency_code || ""} currencies={custodyInfo.currencies} action={custodyAction}
            onActionChange={(action) => { setCustodyAction(action); setCustodyAmount(0); setMovementAmounts({}) }}
            amount={custodyAmount} onAmountChange={setCustodyAmount} currencyId={custodyCurrencyId} onCurrencyIdChange={setCustodyCurrencyId}
            amounts={custodyAmounts} onCurrencyAmountChange={(id, amount) => setCustodyAmounts((current) => ({ ...current, [id]: amount }))}
            movementAmounts={movementAmounts} onMovementAmountChange={(id, amount) => setMovementAmounts((current) => ({ ...current, [id]: amount }))}
            note={custodyNote} onNoteChange={setCustodyNote} onConfirm={() => void runCustody()} busy={custodyBusy} error={custodyError} />
        </>
      )}
    </>
  )

  const startTakeaway = async () => {
    if (!(await ensurePermission("takeaway", locationFilter !== "all" ? locationFilter : null))) return
    const first = locationFilter !== "all" ? locationFilter : floor?.locations.find((l) => l.configured)?.id ?? floor?.locations[0]?.id ?? null
    // 2026-11-19: لا نافذة ملاحظة عند فتح السفري — الملاحظة تُضاف بعد الأصناف (زر «إضافة ملاحظة») وهي مطلوبة قبل الإرسال للمطبخ.
    // النافذة تظهر فقط لاختيار الموقع عند تعدد المواقع وعدم تحديد موقع في الفلتر
    if (locationFilter !== "all" || locations.length <= 1) { if (first) void confirmTakeaway(first); return }
    setTakeawayLocation(first); setTakeawayName(""); setTakeawayOpen(true)
  }
  const confirmTakeaway = async (locationId = takeawayLocation) => {
    if (!locationId) return
    const data = await act("open_takeaway", { location_id: locationId, name: "" })
    setTakeawayOpen(false)
    if (data?.order_id) void showOrder(Number(data.order_id))
  }

  // ---------------- القائمة والأصناف ----------------
  const allProducts = catalog?.products
  // المواد الخام ومجموعات «اظهار في المطعم» = لا، لا تُعرض للبيع؛ productById يشملها (توابع الأصناف والطلبات المحفوظة)
  const products = useMemo(() => (allProducts || []).filter((product) => !product.saleHidden), [allProducts])
  const hiddenIds = useMemo(() => new Set((allProducts || []).filter((product) => product.saleHidden).map((product) => product.id)), [allProducts])
  const productById = useMemo(() => new Map((allProducts || []).map((product) => [product.id, product])), [allProducts])
  // شجرة المجموعات: بطاقة لكل أب، وأبناؤه تحته عند الضغط. العدد = أصناف المجموعة وكل فروعها،
  // وتُخفى المجموعات التي لا أصناف فيها ولا في فروعها. أصناف بلا مجموعة ⇐ «غير مصنف» (id = "0")
  const groupTree = useMemo(() => {
    // كتالوج محفوظ قديم (وضع بدون إنترنت) بلا item_groups ⇐ مجموعات مسطحة من مجموعة كل صنف
    const groups = catalog?.itemGroups?.length ? catalog.itemGroups
      : [...new Map(products.filter((product) => product.groupId).map((product) => [product.groupId!, { id: product.groupId!, name: product.category, parentId: null }])).values()]
    const byId = new Map(groups.map((group) => [group.id, group]))
    const parentOf = (id: number) => { const parent = byId.get(id)?.parentId; return parent && byId.has(parent) && parent !== id ? parent : null }
    const direct = new Map<number, number>()
    for (const product of products) { const id = product.groupId && byId.has(product.groupId) ? product.groupId : 0; direct.set(id, (direct.get(id) || 0) + 1) }
    const total = new Map<number, number>()
    for (const [id, count] of direct) {
      if (!id) { total.set(0, count); continue }
      const seen = new Set<number>()
      for (let cur: number | null = id; cur && !seen.has(cur); cur = parentOf(cur)) { seen.add(cur); total.set(cur, (total.get(cur) || 0) + count) }
    }
    const nodes: CategoryNode[] = groups.filter((group) => total.has(group.id)).map((group) => ({ id: String(group.id), name: group.name, count: total.get(group.id) || 0, parentId: parentOf(group.id) ? String(parentOf(group.id)) : null, hasChildren: false }))
    const ids = new Set(nodes.map((node) => node.id))
    for (const node of nodes) if (node.parentId && ids.has(node.parentId)) nodes.find((row) => row.id === node.parentId)!.hasChildren = true
    if (total.has(0)) nodes.push({ id: "0", name: "غير مصنف", count: total.get(0) || 0, parentId: null, hasChildren: false })
    // مجموعة كل عقدة وفروعها (للتصفية)
    const subtree = new Map<string, Set<number>>()
    for (const node of nodes) {
      const set = new Set<number>([Number(node.id)])
      for (const other of groups) { const seen = new Set<number>(); for (let cur: number | null = other.id; cur && !seen.has(cur); cur = parentOf(cur)) { seen.add(cur); if (String(cur) === node.id) { set.add(other.id); break } } }
      subtree.set(node.id, set)
    }
    return { nodes, subtree, known: byId }
  }, [products, catalog?.itemGroups])
  const categories = groupTree.nodes
  // البحث يُطبَّق بأولوية منخفضة (useDeferredValue) فتبقى الكتابة سريعة حتى مع آلاف الأصناف
  const deferredQuery = useDeferredValue(query)
  const shown = useMemo(() => {
    const terms = searchKey(deferredQuery.trim()).split(/\s+/).filter(Boolean)
    if (!terms.length && category === "all") return products
    const allowed = category === "all" ? null : groupTree.subtree.get(category) || new Set<number>()
    const groupOf = (product: Product) => product.groupId && groupTree.known.has(product.groupId) ? product.groupId : 0
    return products.filter((product) => (!allowed || allowed.has(groupOf(product))) && (!terms.length || smartWordsMatch(product.search, deferredQuery)))
  }, [products, category, deferredQuery, groupTree])

  /**
   * إضافة صنف حسب "إضافة الأصناف التابعة" في تعريفه: 1 الصنف فقط، 2 التوابع فقط، 3 الصنف والتوابع، 4 اختيار يدوي من التوابع.
   * خيارات كل تابع: "اضافة السعر عند الاختيار" (لا = بسعر صفر) و"عدم الطباعة في فواتير المطبخ والمطعم".
   * التوابع غير الموجودة في قائمة الموقع (مستودع/فئة سعر مختلفة) تُتخطّى مع تنبيه.
   */
  const addProduct = async (product: Product) => {
    if (!(await ensurePermission("addItems", order?.location_id))) { setMessage({ type: "error", text: tr("لا توجد لديك صلاحية إضافة أصناف للطاولة") }); return }
    // الأسعار المعروضة يجب أن تكون لنوع هذا الطلب (طاولات/سفري) — وإلا ينتظر حتى تُحمَّل
    if (order && shownCatalogId.current !== catalogIdOf(order)) { setMessage({ type: "error", text: tr("جاري تحميل أسعار هذا الطلب — حاول بعد لحظة") }); return }
    // صنف بلا سعر في فئة السعر (الطاولات/السفري): تنبيه صوتي ومنع الإضافة
    // صنف له «متغيرات وخصائص»: السعر يتحدد بالقيمة المختارة — يُفحص بعد الاختيار (addLines)
    if (!(Number(product.price) > 0) && !(product.addonGroups || []).length) {
      playPosBeep("noPrice")
      setMessage({ type: "error", text: tr("سعر الصنف المختار غير محدد يجب تحديد السعر للتمكن من الاستمرار") })
      return
    }
    // «اظهار الاصناف التابعة بعد اختيار الصنف» مفعّل في الموقع: الصنف وحده — التوابع تُضاف يدوياً بزر «الاضافات»
    if (catalog?.point?.related_on_demand) { addLines(product, [], true); return }
    // «عدم الاظهار في فواتير المطعم»: التابع لا يُضاف للطاولة — يضيفه الخادم لفاتورة الدفع
    const visibleIds = product.relatedMode > 1 ? visibleRelatedIds(product) : []
    const related = visibleIds.map((id) => productById.get(id)).filter((row): row is Product => Boolean(row))
    const missing = visibleIds.length - related.length
    if (missing > 0) setMessage({ type: "error", text: tr("{0} من توابع {1} غير متاحة في قائمة هذا الموقع وتم تخطيها", missing, product.name) })
    if (product.relatedMode === 4 && related.length) { setRelatedPick({ product, options: related, selected: [] }); return }
    addLines(product, product.relatedMode === 2 || product.relatedMode === 3 ? related : [], product.relatedMode !== 2 || !related.length)
  }

  const visibleRelatedIds = (product: Product) => (product.relatedIds || []).filter((id) => !product.relatedItems?.some((option) => option.id === id && option.noKitchenPrint))
  const addLines = (product: Product, related: Product[], includeParent: boolean, chosen?: ExtraChoice[], attrs?: { addons: Addon[]; note: string }) => {
    // الترتيب: «الخصائص والميزات» أولاً ثم «اضافات المطعم» — الإلغاء في أي منهما لا يضيف شيئاً
    // «المتغيرات والخصائص»: الاختيار قبل الإضافة — الصنف لا يظهر في الطلب حتى يُختار
    const parentGroups = includeParent ? product.addonGroups || [] : []
    if (parentGroups.length && attrs === undefined) { setAddonsTarget({ kind: "new", product, related, includeParent, chosen }); return }
    // اضافات المطعم: معالج «مع/بدون» بعد الخصائص، ويحمل الخصائص المختارة ليُعاد الاستدعاء بالاثنين
    const extras = includeParent ? product.extras || [] : []
    if (extras.length && chosen === undefined) { setExtrasWizard({ product, related, includeParent, attrs }); return }
    const parentAddons: Addon[] = [...(attrs?.addons || []), ...(chosen || []).map((row) => ({ group: EXTRAS_GROUP, value: row.label }))]
    // سعر الصنف + فرق أسعار القيم المختارة (lib/attribute-prices.ts)
    const parentPrice = round4(Math.max(0, product.price + addonsPriceDelta(parentGroups, attrs?.addons)))
    if (includeParent && parentGroups.length && !(parentPrice > 0)) {
      playPosBeep("noPrice")
      setMessage({ type: "error", text: tr("سعر الصنف المختار غير محدد يجب تحديد السعر للتمكن من الاستمرار") })
      return
    }
    // أسعار الاختيارات (مع/بدون: سعر الإضافة، متعدد: سعر كل خيار) تُجمع في سطر «اضافات»
    const extrasTotal = round2((chosen || []).reduce((sum, row) => sum + row.price, 0))
    const service = catalog?.extrasService || null
    if (extrasTotal > 0 && !service) {
      playPosBeep("noPrice")
      setMessage({ type: "error", text: tr("حدّد «خدمة اضافات المطعم» في إعدادات الموقع لإضافة إضافات لها سعر") })
      return
    }
    const parentKey = `${product.id}-${Date.now()}-${Math.random()}`
    const optionOf = (id: number) => product.relatedItems?.find((option) => option.id === id)
    // التابع بكميته ووحدته المعرّفة في الصنف (مثلاً 150 غرام) وسعر تلك الوحدة — كان دائماً 1 من الوحدة الافتراضية
    const lines: { product: Product; key: string; price: number; unitId: number | null; unitName: string; quantity: number; relatedOf?: string; noKitchenPrint?: boolean }[] = [
      ...(includeParent ? [{ product, key: parentKey, price: product.price, unitId: product.unitId, unitName: product.unitName, quantity: 1 }] : []),
      ...related.map((row) => {
        const option = optionOf(row.id)
        const unitId = option?.unitId || row.unitId
        const unitPrice = unitId && unitId !== row.unitId ? row.unitPrices?.find((entry) => entry.unitId === unitId) : null
        return {
          product: row, key: `${parentKey}-${row.id}`, price: option?.addPrice === false ? 0 : unitPrice ? unitPrice.price : row.price,
          unitId, unitName: unitPrice?.unitName || (unitId === row.unitId ? row.unitName : option?.unitName || row.unitName),
          quantity: option?.quantity && option.quantity > 0 ? option.quantity : 1, relatedOf: product.name, noKitchenPrint: option?.noKitchenPrint === true,
        }
      }),
    ]
    // تابع له خصائص وميزات: سطر مستقل (لا يُدمج مع سطر سابق) وتُفتح نافذة الاختيار بعد إضافته
    // «تجميع الاصناف» في الموقع: الدمج مع سطر سابق مطابق عند الإدخال فقط — غير ذلك كل اختيار سطر مستقل
    const groupOnEntry = itemGroupingMode(catalog?.point?.item_grouping_mode) === "on_entry"
    const hasAddons = (row: Product) => (row.addonGroups || []).length > 0
    const firstWithAddons = lines.find((line) => line.key !== parentKey && hasAddons(line.product))
    setPending((rows) => {
      let next = rows
      for (const line of lines) {
        // صنف بإضافات مطعم: سطر مستقل بإضافاته «مع ...» وتحته سطر «اضافات» بمجموع أسعارها (يتبع كميته)
        if (line.key === parentKey && (extras.length || parentGroups.length)) {
          // نفس الاختيار (كبير + كبير) يُجمع، والمختلف (كبير / صغير) سطر مستقل
          const merged = groupOnEntry ? mergeVariantLine(next, { productId: line.product.id, unitId: line.product.unitId, price: parentPrice, note: attrs?.note || "", addons: parentAddons, extrasTotal }) : null
          if (merged) { next = merged; continue }
          next = [...next, { key: line.key, productId: line.product.id, name: line.product.name, unitId: line.product.unitId, unitName: line.product.unitName, price: parentPrice, quantity: 1, discount: 0, note: attrs?.note || "", addons: parentAddons, groupPrinter: line.product.groupPrinter, category: line.product.category }]
          if (extrasTotal > 0 && service) next = [...next, { key: `${parentKey}-extras`, productId: service.id, name: tr("اضافات"), unitId: service.unitId, unitName: service.unitName, price: extrasTotal, quantity: 1, discount: 0, note: "", addons: [], groupPrinter: "", category: line.product.category, relatedOf: line.product.name, noKitchenPrint: true, extrasOf: parentKey }]
          continue
        }
        const index = !groupOnEntry || hasAddons(line.product) ? -1 : next.findIndex((row) => row.productId === line.product.id && row.unitId === line.unitId && row.price === line.price && !row.note && !row.discount && !row.addons.length && row.relatedOf === line.relatedOf && Boolean(row.noKitchenPrint) === Boolean(line.noKitchenPrint))
        next = index >= 0
          ? next.map((row, i) => i === index ? { ...row, quantity: round4(row.quantity + line.quantity) } : row)
          : [...next, { key: line.key, productId: line.product.id, name: line.product.name, unitId: line.unitId, unitName: line.unitName, price: line.price, quantity: line.quantity, discount: 0, note: "", addons: [], groupPrinter: line.product.groupPrinter, category: line.product.category, relatedOf: line.relatedOf, noKitchenPrint: line.noKitchenPrint }]
      }
      return next
    })
    if (firstWithAddons) setAddonsTarget({ kind: "pending", key: firstWithAddons.key })
    else if (includeParent && product.followupGroupId) {
      // مجموعة الاختيار التالي (مشروب مثلاً) قد تكون مخفية من الشاشة عمداً وتبقى متاحة هنا
      const options = (allProducts || []).filter((row) => !row.rawMaterial && row.groupId === product.followupGroupId && row.id !== product.id && Number(row.price) > 0)
      if (options.length) setFollowupPick({ product, options })
    }
  }

  const confirmRelatedPick = () => {
    if (!relatedPick) return
    addLines(relatedPick.product, relatedPick.options.filter((row) => relatedPick.selected.includes(row.id)), relatedPick.includeParent !== false)
    setRelatedPick(null)
  }

  // «تحديث»: إعادة تحميل الأصناف والأسعار من الخادم الآن (بدل انتظار التحديث التلقائي) ثم بيانات الطلب نفسه —
  // الأسطر غير المرسلة للمطبخ (pending) تبقى كما هي
  const [refreshing, setRefreshing] = useState(false)
  const refreshNow = async () => {
    if (!order || refreshing) return
    setRefreshing(true)
    try {
      await fetchCatalog(catalogIdOf(order))
      if (order.id > 0 && !hasOfflineChanges(order.id)) {
        const response = await fetch(`/api/restaurant/orders?id=${order.id}`, { cache: "no-store" })
        if (response.ok) {
          const data: Order = await response.json()
          cacheOrder(data)
          if (data.status === "open") setOrder(data)
        }
      }
      setMessage({ type: "success", text: tr("تم تحديث الأصناف والأسعار") })
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : tr("تعذر تحديث الأصناف") })
    } finally {
      setRefreshing(false)
    }
  }

  // «الاضافات»: توابع صنف موجود في الطلب (الأحدث أولاً) — تُضاف بلا الصنف نفسه
  const relatedOptionsOf = (product: Product) => visibleRelatedIds(product).map((id) => productById.get(id)).filter((row): row is Product => Boolean(row))
  const openRelatedFor = (product: Product) => {
    setRelatedPick({ product, options: relatedOptionsOf(product), selected: [], includeParent: false })
  }


  // مرجع ثابت لشبكة الأصناف (memo) — الضغط على صنف لا يعيد رسم الشبكة
  const addProductRef = useRef(addProduct)
  addProductRef.current = addProduct
  const onAddProduct = useCallback((product: Product) => addProductRef.current(product), [])

  // نافذة "بحث الأصناف" الموحّدة: المختار يُضاف من قائمة الموقع (سعرها وعملتها ووحدتها) كما لو نُقر في الشبكة
  const [itemSearchOpen, setItemSearchOpen] = useState(false)
  const addSearchedItems = async (selected: any[]) => {
    const missing: string[] = []
    for (const row of selected) {
      const product = productById.get(Number(row.id))
      if (!product) { missing.push(String(row.product_name || row.product_code || row.id)); continue }
      const unitId = Number(row.selected_unit?.unit_id) || null
      const unit = unitId ? product.unitPrices.find((option) => option.unitId === unitId) : undefined
      await addProduct(unit ? { ...product, unitId: unit.unitId, unitName: unit.unitName || product.unitName, price: unit.price } : product)
    }
    if (missing.length) setMessage({ type: "error", text: tr("أصناف غير متاحة في قائمة هذا الموقع: {0}", missing.join("، ")) })
  }

  const isTakeaway = order?.order_type === "takeaway"
  // قيمة ثابتة المرجع: نافذة بيانات السفري تعيد تعبئة الحقول عند تغيّرها
  const takeawayInfoValue = useMemo(() => ({ name: order?.takeaway_name || "", mobile: order?.takeaway_mobile || "", address: order?.takeaway_address || "" }), [order?.takeaway_name, order?.takeaway_mobile, order?.takeaway_address])
  const tableNames = isTakeaway ? tr("سفري{0}", order?.takeaway_name ? ` ${order.takeaway_name}` : "") : order?.tables.map((table) => table.name).join(" + ") || ""

  // قسائم المطبخ: ورقة بالأصناف والكميات والملاحظات (بلا أسعار) — كما في كاشير نقطة البيع. الأولوية لطابعة الصنف
  // (الطابعة الافتراضية في ملف الصنف): أصنافها تُجمع على ورقة واحدة لكل طابعة؛ وإلا حسب مجموعة الصنف وطابعتها.
  const groupOnPrint = itemGroupingMode(catalog?.point?.item_grouping_mode) === "on_print"
  const kitchenTickets = (allLines: Pending[]): KitchenTicket[] => {
    // «تجميع عند الطباعة»: نفس الصنف والوحدة والإضافات والملاحظة = سطر واحد بمجموع الكمية
    const lines = groupOnPrint
      ? groupPrintLines(allLines, (line) => [line.productId, line.name, line.unitId, line.unitName, line.note, addonsKey(line.addons), line.groupPrinter, line.category, Boolean(line.noKitchenPrint)], (first, next) => ({ ...first, quantity: round4(first.quantity + next.quantity) }))
      : allLines
    const groups = new Map<string, { name: string; printer: string; lines: Pending[] }>()
    const products = new Map((catalog?.products || []).map((product) => [product.id, product]))
    for (const line of lines) {
      // تابع معرَّف بـ "عدم الطباعة في فواتير المطبخ والمطعم"
      if (line.noKitchenPrint) continue
      const itemPrinter = products.get(line.productId)?.itemPrinter || ""
      const printer = itemPrinter || line.groupPrinter
      if (!printer) continue
      const key = itemPrinter ? `printer|${itemPrinter}` : `${line.category}|${printer}`
      const group = groups.get(key) || { name: itemPrinter ? itemPrinter : line.category, printer, lines: [] }
      group.lines.push(line); groups.set(key, group)
    }
    // نفس شرط الكاشير: إعداد نقطة البيع "طباعة حسب مجموعة الصنف"
    if (!groups.size || !order || !catalog?.point?.print_by_item_group) return []
    return [...groups.values()].map((group) => ({
      printer: group.printer, title: group.name,
      document: {
        noAudit: true, voucherTypeId: 12, title: tr("{0} — {1}{2}", group.name, isTakeaway ? "" : "طاولة ", tableNames), code: order.order_no, date: nowText(),
        // تخطيط قسيمة المطبخ الخاص (lib/voucher-print/win-service.ts layoutKitchen + html.ts) — الأعمدة أدناه احتياط فقط
        kitchen: {
          station: group.name,
          place: isTakeaway ? tableNames : tr("طاولة {0}", tableNames),
          location: order.location_name || "",
          waiter: order.waiter_name || "",
          time: nowText(),
          items: group.lines.map((line) => ({
            name: `${line.name}${line.unitName ? ` (${line.unitName})` : ""}`,
            quantity: qtyText(line.quantity),
            options: attributesText(line.addons) || undefined,
            extras: extrasLines(line.addons),
            note: line.note || undefined,
          })),
        },
        fields: [{ label: tr("الموقع"), value: order.location_name }, { label: tr("الطاولة"), value: tableNames }, ...(order.waiter_name ? [{ label: tr("النادل"), value: order.waiter_name }] : [])],
        columns: [{ key: "name", label: tr("الصنف"), weight: 3.2 }, { key: "quantity", label: tr("الكمية"), align: "center", weight: 1 }],
        rows: group.lines.flatMap((line) => {
          const attributes = attributesText(line.addons)
          return [
            { name: `${line.name}${line.unitName ? ` (${line.unitName})` : ""}${attributes ? ` + ${attributes}` : ""}${line.note ? ` — ${line.note}` : ""}`, quantity: qtyText(line.quantity) },
            ...extrasLines(line.addons).map((text) => ({ name: `    • ${text}`, quantity: "" })),
          ]
        }),
      } as PrintDocument,
    }))
  }

  const printKitchen = async (lines: Pending[]) => {
    const tickets = kitchenTickets(lines)
    if (!tickets.length) return
    try {
      const { settings, company } = await loadVoucherPrintSettings(12)
      const failures: string[] = []
      for (const ticket of tickets) {
        try { await printVoucherWithSettings(ticket.document, { ...kitchenSlip(settings), printer_name: ticket.printer, printer_scope: ticket.printer ? "fixed" : "pos" }, company) }
        catch (error) { failures.push(`${ticket.title}: ${error instanceof Error ? error.message : "تعذرت الطباعة"}`) }
      }
      if (failures.length) setMessage({ type: "error", text: tr("أُرسلت الأصناف لكن تعذرت طباعة المطبخ: {0}", failures.join(" — ")) })
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : tr("تعذرت طباعة المطبخ") })
    }
  }

  /** المجموعات الناقصة لسطر: كل مجموعة "متغيرات وخصائص" للصنف يجب أن يُختار منها قيمة على الأقل */
  const missingGroups = (productId: number, addons?: Addon[]) =>
    (productById.get(productId)?.addonGroups || []).filter((group) => !(addons || []).some((addon) => addon.group === group.name && group.values.includes(addon.value))).map((group) => group.name)

  /** direct: خيار الموقع «عدم اظهار ارسال للمطبخ في السفري» — تُطبع القسائم دون سؤال، والدفع يُفتح بعد الإرسال */
  const sendPending = async (direct = false): Promise<boolean> => {
    if (!order || !pending.length) return false
    // لا إرسال للمطبخ قبل اختيار الإضافات المطلوبة — تُفتح نافذة الإضافات لأول سطر ناقص
    const incomplete = pending.find((line) => missingGroups(line.productId, line.addons).length)
    if (incomplete) {
      setMobileTab("ticket")
      setMessage({ type: "error", text: tr("اختر إضافات \"{0}\": {1}", incomplete.name, missingGroups(incomplete.productId, incomplete.addons).join("، ")) })
      setAddonsTarget({ kind: "pending", key: incomplete.key })
      return false
    }
    // السفري: ملاحظة الطلب (اسم/رقم الزبون) مطلوبة قبل الإرسال للمطبخ
    if (order.order_type === "takeaway" && !locationById(order.location_id)?.takeaway_skip_customer_info && !String(order.takeaway_name || "").trim()) {
      setMessage({ type: "error", text: tr("أدخل اسم زبون الطلب السفري قبل الإرسال إلى المطبخ") })
      setValueDialog("takeaway_name")
      return false
    }
    const lines = pending
    // جهاز بلا طباعة محلية (جوال/تابلت النادل): القسائم تُرسل مع الأصناف لطابور يطبعه جهاز الكاشير
    const local = canPrintHere ?? await localPrintAvailable()
    let queue: KitchenTicket[] = []
    if (!local) {
      const wanted = direct || !catalog?.point?.kitchen_print_confirm || await confirmYesNo(tr("هل تريد طباعة قسائم المطبخ لهذا الطلب؟"))
      if (wanted) queue = kitchenTickets(lines)
    }
    const data = await act("add_items", {
      order_id: order.id,
      items: lines.map((line) => ({ product_id: line.productId, product_name: line.name, unit_id: line.unitId, unit_name: line.unitName, price: line.price, quantity: line.quantity, discount: line.discount, note: line.note, addons: line.addons })),
      ...(queue.length ? { queue_tickets: queue } : {}),
    }, direct ? undefined : queue.length ? tr("أُرسل الطلب للمطبخ — يُطبع على جهاز الكاشير") : tr("تم إرسال الأصناف للطاولة"))
    if (!data) return false
    setPending([])
    // طلب زبون (QR) أُرسل للمطبخ ⇐ يُربط بطلب الطاولة (حالته عند الزبون «قيد التحضير»)
    const link = guestLink.current
    if (link && link.orderId === order.id) { guestLink.current = null; void guestPost({ action: "link", id: link.requestId, order_id: order.id }) }
    if (!local) return true
    // خيار الموقع "اظهار رسالة طباعة عند ارسال الطلب الى المطبخ": يسأل قبل طباعة القسائم (لا = إرسال بلا طباعة)
    if (!direct && catalog?.point?.kitchen_print_confirm && !(await confirmYesNo(tr("تم إرسال الطلب إلى المطبخ. هل تريد طباعة قسائم المطبخ؟")))) return true
    void printKitchen(lines)
    return true
  }

  // ---------------- طلبات الزبائن من QR الطاولة (components/restaurant/restaurant-guest-requests.tsx) ----------------
  // قبول: حجز الطلب (claim) ⇐ فتح الطاولة (أو طلبها المفتوح) ⇐ الأسطر في السلة بعد تحميل كتالوج الموقع ⇐
  // mode=send يُرسل للمطبخ تلقائياً بنفس مسار «إرسال»؛ edit يترك السلة للمراجعة. بعد الإرسال يُربط الطلب (link)؛
  // العودة للطاولات قبل الإرسال تعيده «بانتظار التأكيد» (release).
  const guestFill = useRef<{ requestId: number; orderId: number; lines: GuestRequestLine[]; note: string; mode: "send" | "edit" } | null>(null)
  const guestLink = useRef<{ requestId: number; orderId: number } | null>(null)
  const [guestAutoSend, setGuestAutoSend] = useState(0)
  const guestPost = (body: Record<string, unknown>) => fetch("/api/restaurant/guest-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const releaseGuest = () => {
    const link = guestLink.current
    guestLink.current = null; guestFill.current = null
    if (link) void guestPost({ action: "release", id: link.requestId })
  }
  const acceptGuest = async (request: GuestRequest, mode: "send" | "edit") => {
    if (pending.length && !(await confirmYesNo(tr("توجد أصناف لم تُرسل بعد في الطلب الحالي. هل تريد تجاهلها وفتح طلب الزبون؟")))) return
    const claim = await guestPost({ action: "claim", id: request.id })
    const claimed = await claim.json().catch(() => ({}))
    if (!claim.ok) throw new Error(String(claimed?.error || tr("تعذر قبول الطلب")))
    const table = request.table_id ? (floor?.tables || []).find((row) => row.id === request.table_id) : undefined
    let orderId = Number(table?.order_id) || 0
    if (!request.table_id) {
      // رابط الموقع (بلا طاولة): طلب سفري جديد باسم الزبون وجواله
      const name = [request.customer_name, request.phone].filter(Boolean).join(" ").trim()
      const opened = await act("open_takeaway", { location_id: request.location_id, name })
      orderId = Number(opened?.order_id) || 0
    } else if (!orderId) {
      const opened = await act("open", { table_id: request.table_id, guests: 1 })
      orderId = Number(opened?.order_id) || 0
    }
    if (!orderId) { void guestPost({ action: "release", id: request.id }); throw new Error(lastActError.current || tr("تعذر فتح الطاولة")) }
    guestLink.current = { requestId: request.id, orderId }
    guestFill.current = { requestId: request.id, orderId, lines: Array.isArray(claimed.lines) ? claimed.lines : request.lines, note: String(claimed.note || request.note || ""), mode }
    await showOrder(orderId)
  }
  // تعبئة السلة بعد فتح الطلب وتحميل أصناف موقعه (طابعة المجموعة والتصنيف من الكتالوج)
  useEffect(() => {
    const fill = guestFill.current
    if (!fill || order?.id !== fill.orderId || !productById.size) return
    guestFill.current = null
    const stamp = Date.now()
    setPending(fill.lines.map((line, index) => {
      const product = productById.get(Number(line.product_id))
      const note = [line.note, index === 0 && fill.note ? tr("ملاحظة الزبون: {0}", fill.note) : ""].filter(Boolean).join(" — ")
      return {
        key: `guest-${fill.requestId}-${index}-${stamp}`, productId: Number(line.product_id), name: line.name, unitId: line.unit_id, unitName: line.unit_name || "",
        price: Number(line.price) || 0, quantity: Number(line.quantity) || 1, discount: 0, note, addons: line.addons || [],
        groupPrinter: product?.groupPrinter || "", category: product?.category || "",
      }
    }))
    setMobileTab("ticket")
    if (fill.mode === "send") setGuestAutoSend(fill.requestId)
    else setMessage({ type: "success", text: tr("طلب الزبون في السلة — راجعه ثم اضغط إرسال") })
  }, [order?.id, productById])
  useEffect(() => {
    if (!guestAutoSend || !pending.length) return
    setGuestAutoSend(0)
    void sendPending()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestAutoSend, pending])

  // ---------------- الحساب (نفس حساب الكاشير: خصم الصنف → الحملات → خصم الطلب) ----------------
  const amountFor = useCallback((lines: Line[], withOrderDiscount = true) => {
    if (!lines.length) return 0
    const campaignLines: PosCampaignLine[] = lines.map(({ item, quantity }) => ({ id: item.product_id, unit_id: item.unit_id, quantity, price: item.price, discount: item.discount }))
    const point = catalog?.point
    const result = catalog && point
      ? applyPosCampaigns(campaignLines, catalog.campaigns, { branchId: Number(point.branch_id || 0), warehouseId: Number(point.main_warehouse_id || 0), priceClassId: Number(point.price_category_id || 0) }, new Date(), catalog.campaignUsage)
      : { items: campaignLines, invoiceDiscount: 0 }
    const subtotal = result.items.reduce((sum, line) => sum + Number(line.price) * Number(line.quantity) * (1 - Number(line.discount) / 100) - Number(line.campaign_discount || 0), 0)
    const discount = withOrderDiscount ? roundedPercentDiscount(subtotal, Number(order?.discount_percent || 0), Number(result.invoiceDiscount || 0)) : 0
    return round2(subtotal - discount - Number(result.invoiceDiscount || 0))
  }, [catalog, order?.discount_percent])

  const remainingLines = useMemo(() => (order?.items || []).filter((item) => item.remaining_quantity > 0).map((item) => ({ item, quantity: item.remaining_quantity })), [order])
  const remainingTotal = amountFor(remainingLines)
  // أساس «مبلغ الخصم»: غير المدفوع قبل خصم الطلب — المبلغ يُحوَّل لنسبة تُطبَّق على كل دفعة
  const remainingBeforeDiscount = amountFor(remainingLines, false)
  const pendingTotal = round2(pending.reduce((sum, line) => sum + line.price * line.quantity * (1 - line.discount / 100), 0))
  const currency = catalog?.point?.currency_code || ""

  // ---------------- الدفع ----------------
  const payTotal = payLines ? amountFor(payLines.lines) : 0
  const rateOf = (currencyId: number) => catalog?.currencies.find((row) => row.currency_id === currencyId)?.rate_to_point || 1
  const pointCurrencyId = Number(catalog?.point?.currency_id || 0)
  const updateCash = (currencyId: number, value: number) => {
    const next = { ...cashAmounts, [currencyId]: Math.max(0, round2(value)) }
    setCashAmounts(next)
    const evaluated = round2((catalog?.currencies || []).reduce((sum, row) => sum + round2((next[row.currency_id] || 0) * row.rate_to_point), 0))
    updatePayment("cash", evaluated, pointCurrencyId)
    setPayError("")
  }
  const updatePayment = (method: PaymentMethod, value: number, currencyId?: number) => {
    setPayments((rows) => {
      const existing = rows.find((row) => row.method === method)
      const chosen = currencyId || existing?.currency_id || pointCurrencyId
      const original = Math.max(0, round2(value))
      const next: PaymentDetail = { reference: "", ...existing, method, amount: round2(original * rateOf(chosen)), currency_id: chosen, currency_amount: original }
      return existing ? rows.map((row) => row.method === method ? next : row) : [...rows, next]
    })
  }
  const updatePaymentField = (method: PaymentMethod, field: keyof PaymentDetail, value: unknown) => {
    setPayments((rows) => {
      const existing = rows.find((row) => row.method === method)
      const next = { method, amount: 0, reference: "", ...existing, [field]: value } as PaymentDetail
      return existing ? rows.map((row) => row.method === method ? next : row) : [...rows, next]
    })
    setPayError("")
  }

  const startPayment = async (lines: Line[], partial: boolean) => {
    if (!order) return
    if (!catalog?.canPay && !(await ensurePermission("pay", order.location_id))) { setMessage({ type: "error", text: tr("لا توجد لديك صلاحية دفع حساب الطاولة") }); return }
    // مثل الكاشير: لا دفع بلا عهدة مفتوحة على موقع الطلب
    const info = await loadCustody(order.location_id).catch(() => null)
    if (!info?.session) {
      setScopeOpen(false)
      setMessage({ type: "error", text: tr("يجب فتح أو استلام العهدة قبل الدفع") })
      void openCustody(order.location_id)
      return
    }
    setScopeOpen(false)
    const amount = amountFor(lines)
    setPayLines({ lines, partial })
    setPayCustomerId(order?.customer_id || null)
    setLoyaltyMember(presetLoyalty && presetLoyalty.orderId === order?.id ? presetLoyalty.member : null)
    setPayError("")
    const cash = { [pointCurrencyId]: amount }
    setCashAmounts(cash)
    setPayments([{ method: "cash", amount, currency_id: pointCurrencyId, currency_amount: amount, reference: "" }])
  }

  // خيار الموقع «عدم اظهار ارسال للمطبخ في السفري»: زر «دفع الحساب» يُرسل الأصناف الجديدة (وتُطبع قسائمها دون سؤال)
  // ثم يفتح الدفع بكامل المتبقي دون نافذة اختيار الأصناف — يُنتظر وصول الطلب المحدَّث من الخادم قبل حساب المبلغ
  const directPay = order?.order_type === "takeaway" && !!locationById(order.location_id)?.takeaway_direct_pay
  const [directPayFor, setDirectPayFor] = useState(0)
  useEffect(() => {
    if (!directPayFor || order?.id !== directPayFor || pending.length) return
    setDirectPayFor(0)
    if (remainingLines.length) void startPayment(remainingLines, false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directPayFor, order, pending.length])

  const confirmPayment = async () => {
    if (!order || !payLines) return
    const total = payTotal
    const allocated = round2(payments.reduce((sum, row) => sum + Number(row.amount || 0), 0))
    const cash = round2(payments.find((row) => row.method === "cash")?.amount || 0)
    const change = round2(Math.max(0, allocated - total))
    const changeAllowed = change > 0 && cash >= change - 0.009 && allocated - cash <= total + 0.009
    if (allocated < total - 0.009) { setPayError(tr("مجموع تفاصيل الدفع أقل من المبلغ المطلوب")); return }
    if (change > 0 && !changeAllowed) { setPayError(tr("الزيادة على المبلغ مسموحة للدفع النقدي فقط")); return }
    if (payments.some((row) => row.method === "loyalty_points" && row.amount > 0) && (!loyaltyMember || !navigator.onLine)) { setPayError(loyaltyMember ? tr("الدفع بالنقاط الذهبية يتطلب اتصالاً بالإنترنت") : tr("اختر عضو النقاط الذهبية للدفع بالنقاط")); return }
    if (payments.some((row) => row.amount > 0 && (row.method === "cheque" || row.method === "account")) && !payCustomerId) { setPayError(tr("اختر العميل عند الدفع بشيك أو على الحساب")); return }
    setPayError("")
    // لقطة الفاتورة قبل الحفظ (الطلب يتحدّث بعده) — تُطبع بنفس طريقة كاشير نقطة البيع
    const point = catalog?.point
    const campaign = catalog && point
      ? applyPosCampaigns(payLines.lines.map(({ item, quantity }) => ({ id: item.product_id, unit_id: item.unit_id, quantity, price: item.price, discount: item.discount })), catalog.campaigns,
        { branchId: Number(point.branch_id || 0), warehouseId: Number(point.main_warehouse_id || 0), priceClassId: Number(point.price_category_id || 0) }, new Date(), catalog.campaignUsage)
      : null
    const receiptLines = payLines.lines.map(({ item, quantity }, index) => ({
      // كبير/صغير والإضافات بجانب اسم الصنف — كما في «طباعة الحساب»
      name: `${item.product_name}${item.addons?.length ? ` + ${addonsText(item.addons)}` : ""}`, productId: item.product_id, code: item.product_code, unitName: item.unit_name || "", quantity, price: item.price, discount: item.discount,
      campaign_discount: Number(campaign?.items[index]?.campaign_discount || 0), variant: addonsKey(item.addons),
    }))
    const itemsNet = receiptLines.reduce((sum, line) => sum + line.price * line.quantity * (1 - line.discount / 100) - line.campaign_discount, 0)
    // خصم الطلب بعد تقريب الإجمالي لخانة عشرية (lib/discount-rounding.ts) — نسبته الفعلية تُرسل للخادم
    const orderDiscount = roundedPercentDiscount(itemsNet, Number(order.discount_percent || 0), Number(campaign?.invoiceDiscount || 0))
    const customer = catalog?.customers.find((row) => row.id === payCustomerId)
    const receiptSnapshot: Omit<PosReceipt, "code"> = {
      total, pending: false, lines: groupOnPrint
        ? groupPrintLines(receiptLines, (line) => [line.productId, line.unitName, line.price, line.discount, line.variant], (first, next) => ({ ...first, quantity: round4(first.quantity + next.quantity), campaign_discount: round4(first.campaign_discount + next.campaign_discount) }))
        : receiptLines, mode: "sale", date: nowText(), customerName: customer?.name || "عميل نقدي",
      note: `${order.location_name} - ${tableNames} - ${order.order_no}`,
      subtotal: round2(receiptLines.reduce((sum, line) => sum + line.price * line.quantity, 0)),
      itemDiscount: round2(receiptLines.reduce((sum, line) => sum + line.price * line.quantity * line.discount / 100, 0)),
      invoiceDiscount: round2(orderDiscount + Number(campaign?.invoiceDiscount || 0)),
      tax: round2(total * (catalog?.taxRate || 0) / (100 + (catalog?.taxRate || 0))),
      payments: payments.filter((row) => row.amount > 0), refundAmount: changeAllowed ? change : 0,
      currencyCode: currency, pointName: point?.name || order.location_name,
    }
    lastActError.current = ""
    const result = await act("pay", {
      order_id: order.id,
      revision: order.revision,
      customer_id: payCustomerId,
      loyalty_member_id: loyaltyMember?.id || null,
      discount_effective: effectiveDiscountPercent(itemsNet, orderDiscount, Number(order.discount_percent || 0)),
      lines: payLines.partial ? payLines.lines.map((line) => ({ item_id: line.item.id, quantity: line.quantity })) : undefined,
      pos_payments: payments.filter((row) => row.amount > 0)
        .map((row) => row.method === "cash" && changeAllowed ? { ...row, amount: round2(row.amount - change), currency_amount: round2(Number(row.currency_amount ?? row.amount) - change) } : row)
        .filter((row) => row.amount > 0),
      cash_change_amount: changeAllowed ? change : 0,
      cash_currency_amounts: (catalog?.currencies || []).filter((row) => (cashAmounts[row.currency_id] || 0) > 0).map((row) => ({ currency_id: row.currency_id, amount: cashAmounts[row.currency_id] })),
    })
    // سبب الرفض الفعلي داخل نافذة الدفع (رسالة الشاشة تكون خلف النافذة)
    if (!result) { setPayError(lastActError.current ? tr(lastActError.current) : tr("تعذر الدفع")); return }
    setPayLines(null)
    void printPosReceipt({ ...receiptSnapshot, pending: Boolean(result.offline), code: String(result.vch_code || ""), loyalty: receiptLoyaltyFrom(result.loyalty, loyaltyConfig?.program_name) }, {
      point, receiptSettings: catalog?.receiptSettings || {}, taxRate: catalog?.taxRate || 0,
      cashierName: user?.fullName || user?.username || "", onPreview: setPrintPreview, onMessage: setMessage,
    })
    setMessage({ type: "success", text: result.offline
      ? tr("حُفظ الدفع دون اتصال{0} — تُصدر الفاتورة عند عودة الاتصال{1}", result.closed ? " وأُغلقت الطاولة" : "", change > 0 ? ` — الباقي للعميل ${money(change)}` : "")
      : tr("تم حفظ الفاتورة {0}{1}{2}", result.vch_code || "", result.closed ? " وإغلاق الطاولة" : " — دفعة جزئية، الطاولة ما زالت مفتوحة", change > 0 ? ` — الباقي للعميل ${money(change)}` : "") })
    // الدفع تمّ لكن سند الانتاج التلقائي تعذّر (لا يوقف الدفع) — تنبيه ليُنشأ يدوياً
    if (result.loyalty && (Number(result.loyalty.earned) > 0 || Number(result.loyalty.redeemed) > 0)) setMessage({ type: "success", text: tr("تم حفظ الفاتورة {0} — النقاط الذهبية: +{1} نقطة · رصيد العضو {2} نقطة", result.vch_code || "", Number(result.loyalty.earned) || 0, Number(result.loyalty.balance) || 0) })
    if (result.production_error) setMessage({ type: "error", text: tr("تم حفظ الفاتورة {0} لكن تعذر إنشاء سند الانتاج التلقائي: {1}", result.vch_code || "", String(result.production_error)) })
    if (order.location_id && !result.offline) void loadCatalog(catalogIdOf(order), true)
    // «سفري فقط»: بعد إغلاق الفاتورة يبدأ طلب سفري جديد مباشرة للزبون التالي
    if (result.closed && locationById(order.location_id)?.takeaway_only) void openTakeawayAt(order.location_id)
  }

  const printBill = async () => {
    if (!order) return
    try {
      const lines = order.items.filter((item) => item.remaining_quantity > 0)
      const printed = groupOnPrint
        ? groupPrintLines(lines, (item) => [item.product_id, item.product_name, item.unit_id, item.price, item.discount, addonsKey(item.addons)], (first, next) => ({ ...first, remaining_quantity: round4(first.remaining_quantity + next.remaining_quantity) }))
        : lines
      const document: PrintDocument = {
        noAudit: true, voucherTypeId: 12, title: tr("حساب طاولة"), code: order.order_no, date: nowText(),
        fields: [{ label: tr("الموقع"), value: order.location_name }, { label: isTakeaway ? tr("النوع") : tr("الطاولة"), value: tableNames }, ...(isTakeaway ? [] : [{ label: tr("عدد الأشخاص"), value: String(order.guests) }]), ...(isTakeaway && order.takeaway_mobile ? [{ label: tr("الجوال"), value: order.takeaway_mobile }] : []), ...(isTakeaway && order.takeaway_address ? [{ label: tr("العنوان"), value: order.takeaway_address }] : [])],
        columns: [{ key: "name", label: tr("الصنف"), weight: 3 }, { key: "quantity", label: tr("الكمية"), align: "center", weight: 1 }, { key: "price", label: tr("السعر"), align: "center", weight: 1.2 }, { key: "total", label: tr("المجموع"), align: "center", weight: 1.3 }],
        rows: printed.map((item) => ({ name: `${item.product_name}${item.addons?.length ? ` + ${addonsText(item.addons)}` : ""}`, quantity: qtyText(item.remaining_quantity), price: money(item.price), total: money(item.price * item.remaining_quantity * (1 - item.discount / 100)) })),
        totals: [
          ...(order.totals.paid > 0 ? [{ label: tr("مدفوع سابقاً"), value: money(order.totals.paid) }] : []),
          ...(order.discount_percent > 0 ? [{ label: tr("خصم"), value: `${money(round2(amountFor(lines.map((item) => ({ item, quantity: item.remaining_quantity })), false) - remainingTotal))} (${Math.round(order.discount_percent * 100) / 100}%)` }] : []),
          { label: tr("المطلوب"), value: `${money(remainingTotal)} ${currency}`, strong: true },
        ],
        amount: remainingTotal,
      }
      // «طلب الحساب» من جوال النادل: الورقة تُطبع على جهاز الكاشير، والطاولة تظهر «الحساب مطلوب»
      if (!(canPrintHere ?? await localPrintAvailable())) {
        await act("print", { order_id: order.id, queue_tickets: [{ printer: "", title: tr("حساب طاولة"), document }] }, tr("تم طلب الحساب — يُطبع على جهاز الكاشير"))
        return
      }
      const { settings, company } = await loadVoucherPrintSettings(12)
      await printVoucherWithSettings(document, billSlip(settings), company)
      void act("print", { order_id: order.id })
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : tr("تعذرت الطباعة") })
    }
  }

  // ---------------- حوارات الطاولات ----------------
  const orderTableIds = new Set(order?.tables.map((table) => table.table_id) || [])
  const tables = floor?.tables || []
  const locations = floor?.locations || []

  const editLine: EditableLine | null = useMemo(() => {
    if (!editing) return null
    if (editing.kind === "pending") {
      const row = pending.find((line) => line.key === editing.key)
      if (!row) return null
      const product = productById.get(Number(row.productId))
      return { name: row.name, quantity: row.quantity, minQuantity: 0, discount: row.discount, note: row.note, units: product?.unitPrices, unitId: row.unitId }
    }
    return { name: editing.item.product_name, quantity: editing.item.quantity, minQuantity: editing.item.paid_quantity, discount: editing.item.discount, note: editing.item.note || "" }
  }, [editing, pending, productById])

  const saveEdit = async (value: { quantity: number; discount: number; note: string; unitId?: number | null }) => {
    if (!editing || !order) return
    const currentDiscount = editing.kind === "pending" ? Number(pending.find((row) => row.key === editing.key)?.discount || 0) : Number(editing.item.discount || 0)
    if (Number(value.discount || 0) !== currentDiscount && Number(value.discount || 0) > 0 && !(await ensurePermission("discount", order.location_id))) return
    if (editing.kind === "pending") {
      const before = pending.find((row) => row.key === editing.key)
      if (before) {
        logPendingChange(before.key, Number(value.quantity))
        if (Number(value.discount || 0) !== Number(before.discount || 0)) logPending("pending_discount", { ...pendingLine(before, Number(value.quantity)), discount: Number(value.discount || 0), discount_from: Number(before.discount || 0) })
      }
      setPending((rows) => rows.map((row) => {
        if (row.key !== editing.key) return row
        const unit = value.unitId !== undefined ? productById.get(Number(row.productId))?.unitPrices.find((u) => u.unitId === value.unitId) : undefined
        return { ...row, quantity: value.quantity, discount: value.discount, note: value.note, ...(unit ? { unitId: unit.unitId, unitName: unit.unitName, price: unit.price } : {}) }
      }))
      setPending((rows) => syncExtras(rows))
      setEditing(null)
      return
    }
    const data = await act("update_item", { order_id: order.id, item_id: editing.item.id, quantity: value.quantity, discount: value.discount, note: value.note })
    if (data) setEditing(null)
  }
  // ± على صنف مُرسل للمطبخ: الزيادة/الإنقاص عبر update_item، والإنقاص من 1 = حذف (صلاحية الحذف + تأكيد)
  const changeItemQty = async (item: OrderItem, delta: number) => {
    if (!order || busy) return
    if (!(await ensurePermission("editItems", order.location_id))) return
    const next = Math.round((Number(item.quantity) + delta) * 1000) / 1000
    if (next < Number(item.paid_quantity || 0)) return
    if (next <= 0) {
      if (!(await ensurePermission("deleteItems", order.location_id))) return
      if (!(await confirmYesNo(tr("حذف {0} من الطاولة؟", item.product_name)))) return
      await act("remove_item", { order_id: order.id, item_id: item.id })
      return
    }
    await act("update_item", { order_id: order.id, item_id: item.id, quantity: next, discount: item.discount, note: item.note || "" })
  }
  const deleteEdit = async () => {
    if (!editing || !order) return
    if (editing.kind === "pending") { logPendingChange(editing.key, 0); setPending((rows) => rows.filter((row) => row.key !== editing.key)); setEditing(null); return }
    if (!(await ensurePermission("deleteItems", order.location_id))) return
    if (!(await confirmYesNo(tr("حذف {0} من الطاولة؟", editing.item.product_name)))) return
    const data = await act("remove_item", { order_id: order.id, item_id: editing.item.id })
    if (data) setEditing(null)
  }

  // خدمة الطاولات: صلاحية مستقلة عن حذف الأصناف (أو موافقة برمز تفعيل)
  const removeService = async (item: OrderItem) => {
    if (!order) return
    if (!(await ensurePermission("removeTableService", order.location_id))) return
    if (!(await confirmYesNo(tr("حذف {0} من الطاولة؟", item.product_name)))) return
    await act("remove_item", { order_id: order.id, item_id: item.id }, tr("تم حذف خدمة الطاولة"))
  }

  const saveTakeawayInfo = async (info: { name: string; mobile: string; address: string }) => {
    if (!order) return
    const data = await act("update_order", { order_id: order.id, takeaway_name: info.name, takeaway_mobile: info.mobile, takeaway_address: info.address })
    if (data) setValueDialog(null)
  }
  const saveValueDialog = async (raw: string) => {
    if (!order || !valueDialog) return
    if (valueDialog === "takeaway_name" && !raw.trim()) { setMessage({ type: "error", text: tr("ملاحظة الطلب السفري مطلوبة") }); return }
    const data = valueDialog === "discount"
      ? await act("update_order", { order_id: order.id, discount_percent: Number(raw) }, tr("تم تحديث خصم الطلب"))
      : await act("update_order", { order_id: order.id, takeaway_name: raw })
    if (data) setValueDialog(null)
  }
  const changeGuests = async (delta: number) => {
    if (!order || !(await ensurePermission("openTable", order.location_id))) return
    await act("update_order", { order_id: order.id, guests: Math.max(1, order.guests + delta) })
  }

  // ---------------- الإضافات ----------------
  const addonsLine = useMemo(() => {
    if (!addonsTarget) return null
    // base = سعر الصنف قبل الخصائص (يعرض السعر الفعلي لكل قيمة في النافذة)
    if (addonsTarget.kind === "new") return { title: addonsTarget.product.name, groups: addonsTarget.product.addonGroups || [], selected: [] as Addon[], note: "", base: addonsTarget.product.price }
    if (addonsTarget.kind === "pending") {
      const row = pending.find((line) => line.key === addonsTarget.key)
      if (!row) return null
      const rowGroups = productById.get(row.productId)?.addonGroups || []
      return { title: row.name, groups: rowGroups, selected: row.addons.filter((addon) => !isExtraAddon(addon)), note: row.note, base: round4(row.price - addonsPriceDelta(rowGroups, row.addons)) }
    }
    const item = addonsTarget.item
    const itemGroups = productById.get(item.product_id)?.addonGroups || []
    return { title: item.product_name, groups: itemGroups, selected: (item.addons || []).filter((addon) => !isExtraAddon(addon)), note: item.note || "", base: round4(Number(item.price) - addonsPriceDelta(itemGroups, item.addons || [])) }
  }, [addonsTarget, pending, productById])
  const saveAddons = async (addons: Addon[], note: string) => {
    if (!addonsTarget || !order) return
    if (addonsTarget.kind === "new") {
      const target = addonsTarget
      setAddonsTarget(null)
      addLines(target.product, target.related, target.includeParent, target.chosen, { addons, note })
      return
    }
    if (addonsTarget.kind === "pending") {
      setPending((rows) => rows.map((row) => {
        if (row.key !== addonsTarget.key) return row
        const groups = productById.get(row.productId)?.addonGroups
        const price = round4(Math.max(0, row.price - addonsPriceDelta(groups, row.addons) + addonsPriceDelta(groups, addons)))
        return { ...row, price, addons: [...addons, ...row.addons.filter(isExtraAddon)], note }
      }))
      setAddonsTarget(null)
      return
    }
    const data = await act("update_item", { order_id: order.id, item_id: addonsTarget.item.id, addons: [...addons, ...(addonsTarget.item.addons || []).filter(isExtraAddon)], note })
    if (data) setAddonsTarget(null)
  }

  // ---------------- العرض ----------------
  if (denied) {
    return (
      <div dir={appDir()} className="flex h-full min-h-[320px] items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border-2 border-dashed border-amber-300 bg-amber-50/70 px-8 py-10 text-center">
          <Lock className="mx-auto mb-3 h-10 w-10 text-amber-600" />
          <h2 className="text-lg font-bold text-amber-900">{tr("لا توجد صلاحية")}</h2>
          <p className="mt-1 text-sm text-amber-800">{floorError || tr("لا توجد لديك صلاحية الدخول لشاشة المطعم في الفرع الحالي.")}</p>
        </div>
      </div>
    )
  }

  const toast = message && (
    <div className={`fixed bottom-20 left-1/2 z-[60] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-lg lg:bottom-6 ${message.type === "success" ? "bg-emerald-600" : "bg-red-600"}`} onClick={() => setMessage(null)}>
      {message.text}
    </div>
  )
  const shared = (
    <>
      {custodyDialogs}
      {printPreview && <PosPrintPreview title={printPreview.title} html={printPreview.html} onClose={() => setPrintPreview(null)} />}
      <Dialog open={relatedPick !== null} onOpenChange={(value) => { if (!value) setRelatedPick(null) }}>
        <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-md">
          <DialogHeader><DialogTitle>{tr("الأصناف التابعة — ")}{relatedPick?.product.name}</DialogTitle></DialogHeader>
          <div className="max-h-[60vh] space-y-1.5 overflow-y-auto">
            {relatedPick?.options.map((row) => {
              const checked = relatedPick.selected.includes(row.id)
              const option = relatedPick.product.relatedItems?.find((item) => item.id === row.id)
              return (
                <button key={row.id} type="button" onClick={() => setRelatedPick((pick) => pick && { ...pick, selected: checked ? pick.selected.filter((id) => id !== row.id) : [...pick.selected, row.id] })}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-start text-sm transition-colors ${checked ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40" : "hover:bg-muted"}`}>
                  <span className="flex items-center gap-2"><input type="checkbox" readOnly tabIndex={-1} checked={checked} className="h-4 w-4 accent-emerald-600" />{row.name}{row.unitName ? ` (${row.unitName})` : ""}</span>
                  <span className="text-xs text-muted-foreground">{option?.addPrice === false ? tr("بدون سعر") : row.price.toFixed(2)}</span>
                </button>
              )
            })}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRelatedPick(null)}>{tr("إلغاء")}</Button>
            <Button className="h-11" onClick={confirmRelatedPick}>{tr("إضافة")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <FollowupPickDialog open={followupPick !== null} title={followupPick?.product.name || ""} options={followupPick?.options || []} currency={currency}
        onSkip={() => setFollowupPick(null)}
        onPick={(row) => { setFollowupPick(null); void addProduct(row) }} />
      {toast}
      {(offline || offlineQueue.length > 0) && (
        <div className="pointer-events-none fixed left-1/2 top-1.5 z-[61] w-max max-w-[min(32rem,calc(100vw-1rem))] -translate-x-1/2 rounded-full border border-amber-300 bg-amber-50/95 px-3 py-1 text-[11px] font-semibold text-amber-900 shadow print:hidden" role="status">
          {/* أعلى المنتصف ولا يلتقط النقر (كان يغطي زر «الطاولات») — زر حذف العمليات الفاشلة وحده قابل للنقر */}
          <div>{offline ? tr("دون اتصال — العمل محفوظ على هذا الجهاز") : tr("جاري مزامنة عمليات وقت الانقطاع")}{offlineQueue.filter((op) => op.status === "queued").length ? ` · ${tr("{0} عملية بانتظار المزامنة", offlineQueue.filter((op) => op.status === "queued").length)}` : ""}</div>
          {offlineQueue.some((op) => op.status === "failed") && (
            <div className="mt-1 space-y-0.5 text-rose-700">
              {offlineQueue.filter((op) => op.status === "failed").map((op) => <div key={op.id}>{tr(op.label)}: {op.error}</div>)}
              <button type="button" className="pointer-events-auto mt-1 rounded-md bg-rose-600 px-2 py-0.5 text-white" onClick={() => { void confirmYesNo(tr("حذف العمليات الفاشلة نهائياً؟ راجعها قبل الحذف.")).then((ok) => { if (ok) { discardFailedOps(); refreshQueue(); void loadFloor(true) } }) }}>{tr("حذف العمليات الفاشلة")}</button>
            </div>
          )}
        </div>
      )}
    </>
  )

  // ---------------- النادل: تبديل برمز PIN، الرمز الشخصي، القفل، تحويل الطاولة ----------------
  async function lockWaiter(silent = false) {
    if (waiter) await fetch("/api/restaurant/waiter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "end" }) }).catch(() => undefined)
    setWaiterSession(null); setWaiter(null); setOrder(null); setPending([])
    if (!silent) setMessage({ type: "success", text: tr("تم قفل الجلسة") })
    void loadFloor(true)
  }
  const switchWaiter = async (pin: string) => {
    if (pending.length && !(await confirmYesNo(tr("توجد أصناف لم تُرسل بعد وستُتجاهل. هل تريد تبديل النادل؟")))) return
    setPinBusy(true); setPinError("")
    try {
      if (waiter) { await fetch("/api/restaurant/waiter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "end" }) }).catch(() => undefined); setWaiterSession(null) }
      const response = await fetch("/api/restaurant/waiter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "switch", pin }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) { setWaiter(null); throw new Error(String(data?.error || tr("رمز PIN غير صحيح"))) }
      setWaiterSession(data); setWaiter(data); setPinDialog(null); setOrder(null); setPending([])
      lastActivity.current = Date.now()
      setMessage({ type: "success", text: tr("مرحباً {0}", data.user?.name || "") })
      await loadFloor(true)
    } catch (error) {
      setPinError(error instanceof Error ? error.message : tr("تعذر التبديل"))
    } finally {
      setPinBusy(false)
    }
  }
  const openSetPin = async () => {
    setPinError(""); setPinDialog("set")
    const data = await fetch("/api/restaurant/waiter", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null)).catch(() => null)
    setHasPin(Boolean(data?.has_pin))
  }
  const savePin = async (pin: string) => {
    setPinBusy(true); setPinError("")
    try {
      const response = await fetch("/api/restaurant/waiter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_pin", pin }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(data?.error || tr("تعذر حفظ الرمز")))
      setPinDialog(null); setMessage({ type: "success", text: pin ? tr("تم حفظ رمز PIN") : tr("تم حذف رمز PIN") })
    } catch (error) {
      setPinError(error instanceof Error ? error.message : tr("تعذر حفظ الرمز"))
    } finally {
      setPinBusy(false)
    }
  }
  const toggleShared = () => {
    const next = !sharedDevice
    try { localStorage.setItem(SHARED_KEY, next ? "1" : "0") } catch { /* بلا تخزين */ }
    setSharedDevice(next)
    if (next && !waiter) setMessage({ type: "success", text: tr("وضع الجهاز المشترك: أدخل رمز PIN للعمل") })
  }
  const openAssign = async () => {
    setAssignOpen(true); setWaitersLoading(true)
    try {
      const data = await fetch("/api/restaurant/waiter?list=waiters", { cache: "no-store" }).then((response) => response.json())
      setWaiters(Array.isArray(data?.waiters) ? data.waiters : [])
    } catch { setWaiters([]) } finally { setWaitersLoading(false) }
  }
  const guestButton = <GuestRequestsButton busy={busy} onAccept={acceptGuest} />
  const headerExtra = (
    <>
    <GuestRequestsButton busy={busy} onAccept={acceptGuest} variant="header" />
    <WaiterHeaderControls name={waiter?.user.name || floor?.me?.name || ""} switched={Boolean(waiter)} shared={sharedDevice}
      onSwitch={() => { setPinError(""); setPinDialog("switch") }} onSetPin={() => void openSetPin()} onLock={() => void lockWaiter()} onToggleShared={toggleShared} />
    <Button variant="outline" className="h-10" title={tr("مظهر الكاشير")} onClick={() => setThemeOpen(true)}><Palette className="me-1 h-4 w-4" />{tr("المظهر")}</Button>
    </>
  )
  const waiterDialogs = (
    <>
      <PosThemeDialog showGroups open={themeOpen} theme={posTheme} onPreview={setPosTheme} onClose={() => setThemeOpen(false)} notify={(text, type = "success") => setMessage({ type, text })} />
      <SwitchWaiterDialog open={pinDialog === "switch"} onOpenChange={(value) => { if (!value) setPinDialog(null) }} busy={pinBusy} error={pinError} onPin={(pin) => void switchWaiter(pin)} />
      <SetPinDialog open={pinDialog === "set"} onOpenChange={(value) => { if (!value) setPinDialog(null) }} hasPin={hasPin} busy={pinBusy} error={pinError} onSave={(pin) => void savePin(pin)} />
    </>
  )

  if (sharedDevice && !waiter) {
    return (
      <>
        <WaiterLockScreen busy={pinBusy} error={pinError} onPin={(pin) => void switchWaiter(pin)} onLeaveShared={toggleShared} />
        {toast}
      </>
    )
  }

  if (!order) {
    return (
      <>
        <RestaurantFloor
          locations={locations} tables={tables} takeaways={floor?.takeaways || []} paidWaiting={floor?.paid_waiting || []} now={now} loading={loadingFloor} busy={busy} error={floorError} licenseBlocked={floor?.license_blocked || ""}
          locationFilter={locationFilter} onLocationFilter={setLocationFilter} statusFilter={statusFilter} onStatusFilter={setStatusFilter}
          canTakeaway canCustody={canCustody} meId={waiter?.user.id || floor?.me?.id || ""} headerExtra={headerExtra} kitchenStuck={Number(floor?.kitchen_stuck || 0)}
          onRefresh={() => void loadFloor()} onCustody={() => void openCustody()} onNewTakeaway={startTakeaway}
          onTable={clickTable} onOrder={(orderId) => void showOrder(orderId)}
          onReady={(orderId, seen) => markReady(orderId, tables.find((table) => table.order_id === orderId)?.location_id ?? floor?.takeaways.find((row) => row.order_id === orderId)?.location_id ?? floor?.paid_waiting?.find((row) => row.order_id === orderId)?.location_id, seen, true)} />

        <Dialog open={openTable !== null} onOpenChange={(value) => { if (!value) setOpenTable(null) }}>
          <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-xs">
            <DialogHeader><DialogTitle>{tr("فتح طاولة ")}{openTable?.name}</DialogTitle></DialogHeader>
            <div className="flex items-center justify-between gap-3">
              <Label>{tr("عدد الأشخاص")}</Label>
              <div className="flex items-center gap-1">
                <Button size="icon" variant="outline" className="h-11 w-11" onClick={() => setGuests((g) => Math.max(1, g - 1))}><Minus className="h-4 w-4" /></Button>
                <Input type="number" className="h-11 w-16 text-center text-lg font-bold" min={1} value={guests} onChange={(e) => setGuests(Math.max(1, Math.trunc(Number(e.target.value) || 1)))} />
                <Button size="icon" variant="outline" className="h-11 w-11" onClick={() => setGuests((g) => g + 1)}><Plus className="h-4 w-4" /></Button>
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setOpenTable(null)}>{tr("إلغاء")}</Button>
              <Button className="h-11" disabled={busy} onClick={() => void confirmOpenTable()}>{busy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}{tr("فتح الطاولة")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={takeawayOpen} onOpenChange={setTakeawayOpen}>
          <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-sm">
            <DialogHeader><DialogTitle>{tr("طلب سفري جديد")}</DialogTitle></DialogHeader>
            <div className="space-y-3">
              {locations.length > 1 && (
                <div className="space-y-1">
                  <Label>{tr("الموقع")}</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {locations.map((location) => <Button key={location.id} size="sm" variant={takeawayLocation === location.id ? "default" : "outline"} onClick={() => setTakeawayLocation(location.id)}>{location.name}</Button>)}
                  </div>
                </div>
              )}
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setTakeawayOpen(false)}>{tr("إلغاء")}</Button>
              <Button className="h-11" disabled={busy || !takeawayLocation} onClick={() => void confirmTakeaway()}>{busy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}{tr("فتح الطلب")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {waiterDialogs}
        {shared}
      </>
    )
  }

  // ---------------- شاشة الطلب ----------------
  const hasRemaining = remainingLines.length > 0
  // أسطر غير مدفوعة بقيمة (أسطر بقيمة صفر كخدمة طاولة بسعر 0 لا تمنع «إغلاق» — الخادم يسوّيها)
  const hasRemainingValue = remainingLines.some(({ item, quantity }) => Math.abs(item.price * quantity * (1 - Number(item.discount || 0) / 100)) >= 0.005)
  const actions: OrderAction[] = [
    { key: "transfer", label: isTakeaway ? tr("إلى طاولة") : tr("نقل"), icon: ArrowRightLeft, show: !locationById(order.location_id)?.takeaway_only, onClick: gated("transfer", () => { setTransferFrom(order.tables[0]?.table_id ?? null); setPicker("transfer") }, order.location_id) },
    { key: "merge", label: tr("دمج"), icon: Combine, show: !isTakeaway, onClick: gated("merge", () => setPicker("merge"), order.location_id) },
    { key: "split", label: tr("فصل"), icon: Split, show: true, disabled: !hasRemaining, onClick: gated("split", () => { setSplitQty({}); setSplitOpen(true) }, order.location_id) },
    { key: "print", label: tr("طباعة الحساب"), icon: Printer, show: true, disabled: !hasRemaining, onClick: gated("printBill", () => void printBill(), order.location_id) },
    { key: "ready", label: order.kitchen_status === "done" ? tr("جاهز") : tr("تحويل إلى جاهز"), icon: BellRing, show: true, tone: "text-emerald-700",
      disabled: busy || (order.kitchen_status !== "new" && order.kitchen_status !== "changed"),
      onClick: () => markReady(order.id, order.location_id, order.kitchen_changed_at ?? null) },
    { key: "cancel", label: order.payments.length ? tr("إغلاق") : tr("إلغاء"), icon: Ban, show: order.payments.length ? !hasRemainingValue : true, tone: "text-red-600",
      onClick: gated(order.payments.length ? "pay" : "cancelOrder", () => { if (order.payments.length) void act("close", { order_id: order.id }, tr("تم إغلاق الطاولة")); else { setCancelReason(""); setCancelOpen(true) } }, order.location_id) },
    { key: "refresh", label: refreshing ? tr("جاري التحديث...") : tr("تحديث"), icon: RefreshCw, show: true, disabled: refreshing, onClick: () => void refreshNow() },
    { key: "custody", label: tr("العهدة"), icon: Wallet, show: canCustody, onClick: () => void openCustody(order.location_id) },
    { key: "waiter", label: tr("النادل"), icon: UserCog, show: can("assignWaiter"), onClick: () => void openAssign() },
    { key: "loyalty", label: presetLoyalty?.orderId === order.id ? `${presetLoyalty.member.name || presetLoyalty.member.phone} · ${presetLoyalty.member.points_balance}` : tr("النقاط الذهبية"), icon: Crown, show: Boolean(loyaltyConfig), tone: "text-amber-600",
      onClick: () => { setLoyaltyMember(presetLoyalty?.orderId === order.id ? presetLoyalty.member : null); setLoyaltyOpen(true) } },
  ]

  return (
    <>
      <RestaurantOrder
        order={order} now={now} busy={busy} currency={currency} can={showAll}
        products={shown} productById={productById} categories={categories} totalProducts={products.length}
        query={query} onQuery={setQuery} category={category} onCategory={setCategory} catalogLoading={catalogLoading} catalogError={catalogError}
        pending={pending} pendingTotal={pendingTotal} remainingTotal={remainingTotal} mobileTab={mobileTab} onMobileTab={setMobileTab} actions={actions}
        onBack={() => void backToFloor()} onAddProduct={onAddProduct} onOpenItemSearch={() => setItemSearchOpen(true)}
        onPendingQty={(key, delta) => { const row = pending.find((line) => line.key === key); if (row && delta < 0) logPendingChange(key, round4(row.quantity + delta)); setPending((rows) => syncExtras(rows.flatMap((row) => row.key !== key ? [row] : row.quantity + delta > 0 ? [{ ...row, quantity: round4(row.quantity + delta) }] : []))) }}
        onPendingRemove={(key) => { logPendingChange(key, 0); setPending((rows) => syncExtras(rows.filter((row) => row.key !== key))) }}
        onEditPending={(key) => setEditing({ kind: "pending", key })} onItemQty={(item, delta) => void changeItemQty(item, delta)} onEditItem={(item) => gated("editItems", () => setEditing({ kind: "item", item }), order.location_id)()} onRemoveService={(item) => void removeService(item)}
        relatedCountOf={(productId) => { const row = productById.get(productId); return row ? relatedOptionsOf(row).length : 0 }}
        onRelated={(productId) => { const row = productById.get(productId); if (row) gated("addItems", () => openRelatedFor(row), order.location_id)() }}
        onPendingAddons={(key) => setAddonsTarget({ kind: "pending", key })} onItemAddons={(item) => gated("editItems", () => setAddonsTarget({ kind: "item", item }), order.location_id)()}
        onSend={() => void sendPending()} directPay={directPay} onPay={gated("pay", () => {
          if (directPay && pending.length) {
            const orderId = order.id
            void sendPending(true).then((sent) => { if (sent) setDirectPayFor(orderId) })
            return
          }
          // ولا دفع قبل اكتمال إضافات الأصناف غير المدفوعة
          const incomplete = order.items.find((item) => item.remaining_quantity > 0 && missingGroups(item.product_id, item.addons).length)
          if (incomplete) {
            setMobileTab("ticket")
            setMessage({ type: "error", text: tr("اختر إضافات \"{0}\" قبل الدفع: {1}", incomplete.product_name, missingGroups(incomplete.product_id, incomplete.addons).join("، ")) })
            if (can("editItems")) setAddonsTarget({ kind: "item", item: incomplete })
            return
          }
          if (directPay) { void startPayment(remainingLines, false); return }
          setScopeOpen(true)
        }, order.location_id)} onDiscount={gated("discount", () => setValueDialog("discount"), order.location_id)} onGuests={(delta) => void changeGuests(delta)}
        onUnmerge={(tableId, name) => gated("split", () => void confirmYesNo(tr("فك الطاولة {0} من الطلب؟", name)).then((ok) => { if (ok) void act("unmerge", { order_id: order.id, table_id: tableId }, tr("تم فك الطاولة {0}", name)) }), order.location_id)()}
        onRenameTakeaway={gated("takeaway", () => setValueDialog("takeaway_name"), order.location_id)}
        billMode={waiterMode} onRequestBill={gated("printBill", () => void printBill(), order.location_id)}
        theme={posTheme} onTheme={() => setThemeOpen(true)} />

      <AssignWaiterDialog open={assignOpen} onOpenChange={setAssignOpen} waiters={waiters} currentId={order.waiter_id} loading={waitersLoading} busy={busy}
        onPick={(id) => void act("assign_waiter", { order_id: order.id, waiter_id: id }, tr("تم تحويل الطاولة")).then((data) => { if (data) setAssignOpen(false) })} />
      {waiterDialogs}
      {guestButton}

      {/* نفس نافذة «خصم الفاتورة» في الكاشير: مبلغ ↔ نسبة ↔ صافٍ، بحد «أعلى نسبة خصم» لموقع المطعم */}
      {valueDialog === "discount" && remainingLines.length > 0 && <PosDiscountDialog subtotal={remainingBeforeDiscount}
        itemDiscount={round2(remainingLines.reduce((sum, { item, quantity }) => sum + Number(item.price) * quantity * Number(item.discount || 0) / 100, 0))}
        customer={order.customer_name || tr("عميل نقدي")} maximum={Number(catalog?.point?.max_discount_percent ?? 100)} initialPercent={Number(order.discount_percent || 0)}
        onApply={(percent) => void saveValueDialog(String(Math.round(percent * 1e6) / 1e6))} onClose={() => setValueDialog(null)} />}
      <TakeawayInfoDialog open={valueDialog === "takeaway_name"} onOpenChange={(value) => { if (!value) setValueDialog(null) }} busy={busy}
        value={takeawayInfoValue} onConfirm={(info) => void saveTakeawayInfo(info)} />

      <ItemEditDialog open={editing !== null} onOpenChange={(value) => { if (!value) setEditing(null) }} line={editLine} busy={busy}
        canDiscount canDelete canReduce
        onSave={(value) => void saveEdit(value)} onDelete={() => void deleteEdit()} />

      <ExtrasWizard open={extrasWizard !== null} title={extrasWizard?.product.name || ""} price={extrasWizard?.product.price || 0} currency={currency} extras={extrasWizard?.product.extras || []}
        onCancel={() => setExtrasWizard(null)}
        onDone={(chosen) => { const target = extrasWizard; setExtrasWizard(null); if (target) addLines(target.product, target.related, target.includeParent, chosen, target.attrs) }} />

      <AddonsDialog open={addonsLine !== null} onOpenChange={(value) => { if (!value) setAddonsTarget(null) }} title={addonsLine?.title || ""} basePrice={addonsLine?.base}
        groups={addonsLine?.groups || []} selected={addonsLine?.selected || []} note={addonsLine?.note || ""} busy={busy} onSave={(addons, note) => void saveAddons(addons, note)} />

      <TablePickerDialog open={picker === "transfer"} onOpenChange={(value) => { if (!value) setPicker(null) }} title={isTakeaway ? tr("تحويل الطلب السفري إلى طاولة") : tr("نقل الطاولة")} description={tr("اختر طاولة فارغة لنقل الطلب إليها")}
        tables={tables} locations={locations} allow={(table) => !table.order_id} busy={busy} confirmLabel={tr("نقل")}
        onConfirm={(ids) => void act("transfer", { order_id: order.id, from_table_id: transferFrom, to_table_id: ids[0] }, tr("تم نقل الطاولة")).then((data) => { if (data) setPicker(null) })}>
        {order.tables.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{tr("الطاولة المنقولة:")}</span>
            {order.tables.map((table) => <Button key={table.table_id} size="sm" variant={transferFrom === table.table_id ? "default" : "outline"} onClick={() => setTransferFrom(table.table_id)}>{table.name}</Button>)}
          </div>
        )}
      </TablePickerDialog>

      <TablePickerDialog open={picker === "merge"} onOpenChange={(value) => { if (!value) setPicker(null) }} title={tr("دمج طاولات")} multiple
        description={tr("الطاولات الفارغة تُضاف للطلب، والمشغولة ينتقل طلبها بالكامل (أصنافه ودفعاته) إلى هذا الطلب")}
        tables={tables} locations={locations} allow={(table) => !orderTableIds.has(table.id)} busy={busy} confirmLabel={tr("دمج")}
        onConfirm={(ids) => void act("merge", { order_id: order.id, table_ids: ids }, tr("تم دمج الطاولات")).then((data) => { if (data) setPicker(null) })} />

      <TablePickerDialog open={splitOpen} onOpenChange={setSplitOpen} title={tr("فصل أصناف لطاولة أخرى")}
        description={tr("حدد الكميات ثم اختر الطاولة: الفارغة يُفتح عليها طلب جديد، والمشغولة تُضاف الأصناف لطلبها")}
        tables={tables} locations={locations} allow={(table) => !orderTableIds.has(table.id)} busy={busy} confirmLabel={tr("فصل")}
        onConfirm={(ids) => {
          const lines = Object.entries(splitQty).filter(([, quantity]) => quantity > 0).map(([itemId, quantity]) => ({ item_id: Number(itemId), quantity }))
          if (!lines.length) { setMessage({ type: "error", text: tr("حدد كمية صنف واحد على الأقل") }); return }
          void act("split", { order_id: order.id, to_table_id: ids[0], lines }, tr("تم فصل الأصناف")).then((data) => { if (data) setSplitOpen(false) })
        }}>
        <LineQuantities items={order.items} values={splitQty} onChange={setSplitQty} />
      </TablePickerDialog>

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-sm">
          <DialogHeader><DialogTitle>{tr("إلغاء الطلب")}</DialogTitle></DialogHeader>
          <div className="space-y-1"><Label>{tr("سبب الإلغاء *")}</Label><Textarea rows={3} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} /></div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setCancelOpen(false)}>{tr("رجوع")}</Button>
            <Button variant="destructive" disabled={busy || !cancelReason.trim()} onClick={() => void act("cancel", { order_id: order.id, reason: cancelReason }, tr("تم إلغاء الطلب")).then((data) => { if (data) setCancelOpen(false) })}>{tr("إلغاء الطلب")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ProductSearchPopup hiddenProductIds={hiddenIds} visible={itemSearchOpen} priceCategoryId={Number(catalog?.point?.price_category_id) || 0} productTypes={[1]} ShowSelect
        onClose={() => setItemSearchOpen(false)} onSelect={(selected: any[]) => void addSearchedItems(selected)} />

      <PayScopeDialog open={scopeOpen} onOpenChange={setScopeOpen} items={order.items} guests={order.guests} amountFor={amountFor} currencyCode={currency} busy={busy} onContinue={(lines, partial) => void startPayment(lines, partial)} />

      {catalog && (
        <PosPaymentDetailsDialog open={payLines !== null} onOpenChange={(value) => { if (!value) setPayLines(null) }} mode="sale" total={payTotal}
          hiddenMethods={["cheque"]}
          currencyCode={currency} pointCurrencyId={pointCurrencyId} currencies={catalog.currencies} customers={catalog.customers}
          customerId={payCustomerId} onCustomerChange={setPayCustomerId}
          onCustomerAccount={(account) => {
            // عميل من دليل الحسابات غير موجود في قائمة الموقع المحفوظة: يُضاف للقائمة ثم يُختار
            setCatalog((current) => current && !current.customers.some((row) => row.id === account.id) ? { ...current, customers: [...current.customers, { id: account.id, name: account.name, code: account.code || "", accountId: account.id }] } : current)
            setPayCustomerId(account.id)
          }} banks={catalog.banks} branches={catalog.bankBranches} cardTypes={catalog.cardTypes}
          payments={payments} cashAmounts={cashAmounts} onCashChange={updateCash}
          onPaymentAmount={(method, value, currencyId) => { updatePayment(method, value, currencyId); setPayError("") }}
          onPaymentField={(method, field, value) => updatePaymentField(method, field, value)}
          pinpadBatch={custodyInfo?.session?.id ?? ""} onConfirm={() => void confirmPayment()} busy={busy} error={payError}
          onLoyaltyPick={loyaltyConfig ? () => setLoyaltyOpen(true) : undefined}
          loyaltyLabel={loyaltyMember ? `${loyaltyMember.name || loyaltyMember.phone} · ${loyaltyMember.points_balance} ${tr("نقطة")}` : undefined}
          loyalty={loyaltyMember && loyaltyConfig ? { member: loyaltyMember, config: loyaltyConfig, cap: loyaltyRedeemCap(loyaltyMember, loyaltyConfig, payTotal) } : null} />
      )}
      <LoyaltyMemberDialog open={loyaltyOpen} onOpenChange={setLoyaltyOpen} member={loyaltyMember} config={loyaltyConfig}
        onSelect={(member) => { if (!member || member.id !== loyaltyMember?.id) updatePayment("loyalty_points", 0); setLoyaltyMember(member); setPresetLoyalty(order && member ? { orderId: order.id, member } : null) }} />
      {shared}
    </>
  )
}
