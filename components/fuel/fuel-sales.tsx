"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { Edit, Loader2, Plus, ReceiptText, RefreshCw, Save, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { SearchableSelect } from "@/components/common/searchable-select"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { useFuelNotice, todayIso, errorText, FormSection, money, optionLabel, qty, SALE_TYPES, saleTypeOf, StatusPill, useFuelMeta } from "./fuel-shared"
import { ReadingSummary } from "./fuel-readings"

// المبيعات النقدية / الذمم / فحص عداد (الشامل Cobons) على قراءة مفتوحة للمحطة: إدخال سريع (نموذج ثابت أعلى القائمة)،
// الذمم بزبون وسيارته وكوبون يدوي، النقدي باسم اختياري، فحص العداد يعود للخزان. بلا عداد = مبيعات خارج العداد.
type SaleForm = {
  id?: number; sale_type: number; coupon_no: string; manual_no: string; sale_time: string; counter_id: number | null; product_id: number | null
  account_id: string; customer_name: string; car_id: number | null; car_no: string; car_type: string; driver: string; save_car: boolean
  quantity: string; list_price: string; price: string; amount: string; salesman_id: number | null; note: string
}
const emptyForm = (saleType = 1): SaleForm => ({
  sale_type: saleType, coupon_no: "", manual_no: "", sale_time: "", counter_id: null, product_id: null, account_id: "", customer_name: "", car_id: null, car_no: "", car_type: "",
  driver: "", save_car: false, quantity: "", list_price: "", price: "", amount: "", salesman_id: null, note: "",
})
const OUTSIDE_COUNTER = -1
// رقم الكوبون: 10 خانات تبدأ بـC
const COUPON_PATTERN = /^C[A-Z0-9]{9}$/
const r3 = (value: number) => Math.round(value * 1000) / 1000
const r4 = (value: number) => Math.round(value * 10000) / 10000

export default function FuelSales() {
  const can = useTransactionPermission()
  const canCreate = can("fuel_sale", "create", true), canUpdate = can("fuel_sale", "update", true), canDelete = can("fuel_sale", "delete", true)
  const { meta, reload: reloadMeta } = useFuelMeta()
  const [stationId, setStationId] = useState<number | null>(null)
  // فترة القراءات المفتوحة: افتراضياً من أول الشهر الحالي حتى اليوم
  const [fromDate, setFromDate] = useState(() => `${todayIso().slice(0, 7)}-01`)
  const [toDate, setToDate] = useState(todayIso)
  const [readings, setReadings] = useState<any[]>([])
  const [readingId, setReadingId] = useState<number | null>(null)
  const [reading, setReading] = useState<any | null>(null)
  const [cars, setCars] = useState<any[]>([])
  const [form, setForm] = useState<SaleForm>(emptyForm())
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [formError, setFormError] = useState("")
  const initialRef = useRef(JSON.stringify(emptyForm()))
  const notice = useFuelNotice()

  useEffect(() => { if (!stationId && meta.stations.length === 1) setStationId(Number(meta.stations[0].id)) }, [meta.stations, stationId])

  const loadReadings = useCallback(async () => {
    if (!stationId) { setReadings([]); return }
    const response = await fetch(`/api/fuel/readings?list=1&station_id=${stationId}&status=1&from=${fromDate}&to=${toDate}`, { cache: "no-store" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر تحميل القراءات"))); return }
    // شفت مغلق بانتظار الترحيل لا يقبل كوبونات
    const rows = (await response.json()).filter((row: any) => !row.shift_closed)
    setReadings(rows)
    setReadingId((current) => (current && rows.some((row: any) => Number(row.id) === current) ? current : rows.length === 1 ? Number(rows[0].id) : null))
  }, [stationId, fromDate, toDate])
  useEffect(() => { void loadReadings() }, [loadReadings])

  const loadReading = useCallback(async () => {
    if (!readingId) { setReading(null); return }
    setLoading(true); setError("")
    try {
      const response = await fetch(`/api/fuel/sales?reading_id=${readingId}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تحميل المبيعات")))
      setReading(await response.json())
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) } finally { setLoading(false) }
  }, [readingId])
  useEffect(() => { void loadReading() }, [loadReading])

  // سعر الصنف حسب فئة سعر الزبون (ذمم): عند اختيار الزبون أو تغيّر الصنف — السند المفتوح للتعديل يحتفظ بسعره المحفوظ
  const priceKeyRef = useRef("")
  const [customerPriceNote, setCustomerPriceNote] = useState("")
  useEffect(() => {
    const accountId = Number(form.account_id), productId = Number(form.product_id)
    const key = `${form.sale_type}|${accountId}|${productId}|${form.counter_id}`
    if (key === priceKeyRef.current) return
    priceKeyRef.current = key
    setCustomerPriceNote("")
    if (form.sale_type !== 1 || !accountId || !productId) return
    // الرد يُطبَّق ما دام نفس المفتاح (الزبون/الصنف/النوع) هو الحالي — لا إلغاء بتنظيف الأثر: اختيار الزبون قد يعيد
    // تشغيل الأثر بنفس المفتاح (القيمة تصل مرتين) فيُلغى الطلب الأول ويُتخطّى الثاني ⇐ يبقى السعر الافتراضي (12 بدل 10)
    // العرض الخاص أولاً ثم فئة سعر الزبون — وإلا يبقى سعر الصنف (list_price)
    const query = new URLSearchParams({ "customer-price": "1", account_id: String(accountId), product_id: String(productId), date: todayIso(), branch_id: String(reading?.branch_id || ""), base_price: String(Number(form.list_price) || 0) })
    fetch(`/api/fuel/sales?${query}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (priceKeyRef.current !== key) return
        if (!data || !(Number(data.price) > 0)) { if (Number(form.list_price) > 0) set({ price: form.list_price }); return }
        set({ price: String(Number(data.price)) })
        setCustomerPriceNote(data.source === "promotion" ? tr("عرض: {0}", String(data.label || "")) : data.label ? tr("سعر فئة الزبون: {0}", String(data.label)) : tr("سعر فئة الزبون"))
      })
      .catch(() => undefined)
  }, [form.account_id, form.product_id, form.sale_type, form.counter_id]) // eslint-disable-line react-hooks/exhaustive-deps

  // سيارات الزبون المختار
  useEffect(() => {
    const accountId = Number(form.account_id)
    if (form.sale_type !== 1 || !accountId) { setCars([]); return }
    let alive = true
    fetch(`/api/fuel/sales?cars=1&account_id=${accountId}`, { cache: "no-store" }).then((response) => (response.ok ? response.json() : [])).then((rows) => { if (alive) setCars(rows) }).catch(() => undefined)
    return () => { alive = false }
  }, [form.account_id, form.sale_type])

  // Enter = Tab داخل نافذة الكوبون: ينتقل للحقل التالي القابل للإدخال، وبعد آخر حقل إلى زر الحفظ.
  // لا يتدخل إن عالجه الحقل نفسه (قائمة اقتراحات الزبون) ولا على الأزرار/القوائم (Enter يفتحها).
  const saveButtonRef = useRef<HTMLButtonElement>(null)
  const enterAsTab = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.defaultPrevented || event.shiftKey || event.ctrlKey || event.altKey || (event.nativeEvent as KeyboardEvent).isComposing) return
    const target = event.target as HTMLElement
    if (!(target instanceof HTMLInputElement) || target.type === "checkbox" || target.getAttribute("aria-expanded") === "true") return
    const fields = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input, textarea, select, button[role='combobox']"))
      .filter((element) => !(element as HTMLInputElement).disabled && !(element as HTMLInputElement).readOnly && element.tabIndex !== -1 && element.offsetParent !== null && (element as HTMLInputElement).type !== "checkbox")
    const next = fields[fields.indexOf(target) + 1]
    event.preventDefault()
    if (next) { next.focus(); if (next instanceof HTMLInputElement && next.type !== "date" && next.type !== "time") next.select?.() }
    else saveButtonRef.current?.focus()
  }

  // اختصارات نافذة الكوبون: F3 حفظ · F4 ذمم · F5 نقدي · F6 فحص عداد (المستمع العام في lib/hotkeys يترك المفاتيح للنافذة المفتوحة)
  const couponKeysRef = useRef<(event: KeyboardEvent) => void>(() => undefined)
  couponKeysRef.current = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const type = ({ F4: 1, F5: 2, F6: 3 } as Record<string, number>)[event.key]
    if (event.key !== "F3" && !type) return
    event.preventDefault(); event.stopPropagation()
    if (event.repeat || readOnly || saving || pendingClose) return
    if (event.key === "F3") { (document.activeElement as HTMLElement | null)?.blur?.(); window.setTimeout(() => void save(), 0); return }
    set({ sale_type: type, ...(type !== 1 ? { account_id: "", car_id: null } : {}) })
  }

  const dirty = JSON.stringify(form) !== initialRef.current
  // نافذة الكوبون: مفتوحة/مغلقة، وسؤال الإغلاق بتغييرات غير محفوظة داخل النافذة (confirmYesNo يُرسم خلف نافذة Radix)
  const [couponOpen, setCouponOpen] = useState(false)
  const [pendingClose, setPendingClose] = useState<null | (() => void)>(null)
  useNavigationGuard(() => couponOpen && dirty, (continueNavigation) => {
    setPendingClose(() => () => { setCouponOpen(false); resetForm(); continueNavigation() })
  })
  useEffect(() => {
    if (!couponOpen) return
    const listener = (event: KeyboardEvent) => couponKeysRef.current(event)
    window.addEventListener("keydown", listener, true)
    return () => window.removeEventListener("keydown", listener, true)
  }, [couponOpen])
  const closeCoupon = () => {
    if (dirty) { setPendingClose(() => () => { setCouponOpen(false); resetForm() }); return }
    setPendingClose(null); setCouponOpen(false); resetForm()
  }
  const openNewCoupon = () => {
    if (!form.counter_id) { notice.failure(tr("اختر العداد أولاً (أعلى الشاشة)")); return }
    resetForm(form.sale_type); setPendingClose(null); setCouponOpen(true)
  }
  // سند جديد: العداد المختار أعلى الشاشة يبقى (مع صنفه وسعره) — keepCounter=false عند تغيير المحطة/القراءة
  const resetForm = (saleType = form.sale_type, keepCounter = true) => {
    const value = emptyForm(saleType)
    if (keepCounter && form.counter_id) {
      value.counter_id = form.counter_id
      const line = (reading?.lines || []).find((entry: any) => Number(entry.counter_id) === form.counter_id)
      if (line) { value.product_id = Number(line.product_id); value.list_price = String(priceFor(form.counter_id, Number(line.product_id))); value.price = value.list_price; value.salesman_id = line.salesman_id ? Number(line.salesman_id) : null }
    }
    initialRef.current = JSON.stringify(value); setForm(value); setFormError("")
    void suggestCoupon()
  }
  // رقم الكوبون التالي يُعبّأ تلقائياً في السند الجديد (قابل للتعديل) — لا يُعتبر تعديلاً غير محفوظ
  const suggestCoupon = async () => {
    const response = await fetch("/api/fuel/sales?next-coupon=1", { cache: "no-store" }).catch(() => null)
    if (!response?.ok) return
    const couponNo = String((await response.json()).coupon_no || "")
    if (!couponNo) return
    setForm((current) => {
      if (current.id || current.coupon_no) return current
      try { const base = JSON.parse(initialRef.current); if (!base.id && !base.coupon_no) initialRef.current = JSON.stringify({ ...current, coupon_no: couponNo }) } catch { /* ignore */ }
      return { ...current, coupon_no: couponNo }
    })
  }
  useEffect(() => { void suggestCoupon() }, [readingId]) // eslint-disable-line react-hooks/exhaustive-deps

  const lines: any[] = reading?.lines || []
  const stationProducts = useMemo(() => meta.stationItems.filter((item) => Number(item.station_id) === stationId), [meta.stationItems, stationId])
  // سعر صنف العداد الحالي في المحطة («أصناف المحروقات») — ثم سعر سطر القراءة/الشفت إن لم يُعرَّف
  const priceFor = (counterId: number | null, productId: number | null) => {
    const line = lines.find((entry) => Number(entry.counter_id) === counterId)
    const itemId = line ? Number(line.product_id) : productId
    const stationPrice = Number(stationProducts.find((item) => Number(item.id) === itemId)?.price || 0)
    return stationPrice > 0 ? stationPrice : Number(line?.price || 0)
  }
  const set = (patch: Partial<SaleForm>) => setForm((current) => {
    const next = { ...current, ...patch }
    if ("counter_id" in patch || "product_id" in patch || "sale_type" in patch) {
      const line = lines.find((entry) => Number(entry.counter_id) === next.counter_id)
      if (line) { next.product_id = Number(line.product_id); if (!next.salesman_id && line.salesman_id) next.salesman_id = Number(line.salesman_id) }
      const price = priceFor(next.counter_id, next.product_id)
      next.list_price = String(price)
      // النقدي وفحص العداد بسعر صنف العداد دائماً؛ الذمم يبدأ به ثم فئة سعر الزبون
      if (next.sale_type !== 1 || !current.id || !next.price) next.price = String(price)
    }
    // الكمية أو السعر ⇐ المبلغ، والمبلغ ⇐ الكمية (بيع بالمبلغ)
    if ("amount" in patch) { const price = Number(next.price); if (price > 0) next.quantity = String(r3(Number(next.amount || 0) / price)) }
    else if ("quantity" in patch || "price" in patch || "counter_id" in patch || "product_id" in patch || "sale_type" in patch) next.amount = next.quantity ? String(r4(Number(next.quantity || 0) * Number(next.price || 0))) : ""
    return next
  })

  const edit = (sale: any) => {
    const value: SaleForm = {
      id: Number(sale.id), sale_type: Number(sale.sale_type), coupon_no: sale.coupon_no || "", manual_no: sale.manual_no || "", sale_time: sale.sale_time || "",
      counter_id: sale.counter_id ? Number(sale.counter_id) : OUTSIDE_COUNTER, product_id: Number(sale.product_id), account_id: sale.account_id ? String(sale.account_id) : "",
      customer_name: sale.customer_name || "", car_id: sale.car_id ? Number(sale.car_id) : null, car_no: sale.car_no || "", car_type: sale.car_type || "", driver: sale.driver || "",
      save_car: false, quantity: String(sale.quantity), list_price: String(sale.list_price), price: String(sale.price), amount: String(sale.amount),
      salesman_id: sale.salesman_id ? Number(sale.salesman_id) : null, note: sale.note || "",
    }
    // السند المحفوظ يحتفظ بسعره — لا يُعاد تسعيره من فئة الزبون عند فتحه
    priceKeyRef.current = `${value.sale_type}|${Number(value.account_id)}|${Number(value.product_id)}|${value.counter_id}`
    initialRef.current = JSON.stringify(value); setForm(value); setFormError(""); setPendingClose(null); setCouponOpen(true)
  }

  const save = async () => {
    if (!readingId) { setFormError(tr("اختر القراءة")); return }
    if (!form.counter_id) { setFormError(tr("اختر العداد (أو «خارج العداد»)")); return }
    if (!form.coupon_no.trim()) { setFormError(tr("رقم الكوبون مطلوب")); return }
    if (!COUPON_PATTERN.test(form.coupon_no)) { setFormError(tr("رقم الكوبون يجب أن يكون 10 خانات ويبدأ بالحرف C (مثل C000000001)")); return }
    if ((reading?.sales || []).some((sale: any) => String(sale.coupon_no || "").toUpperCase() === form.coupon_no && Number(sale.id) !== Number(form.id || 0))) { setFormError(tr("رقم الكوبون {0} مستخدم مسبقاً في هذه القراءة", form.coupon_no)); return }
    if (form.sale_type === 2 && !form.manual_no.trim()) { setFormError(tr("السند اليدوي مطلوب للمبيعات النقدية")); return }
    if (counterNotRead) { setFormError(tr("أدخل القراءة الحالية لهذا العداد في «قراءات العدادات» أولاً")); return }
    if (available !== null && Number(form.quantity) > available + 0.0005) { setFormError(tr("الكمية تتجاوز قراءة العداد — المتاح {0}", qty(Math.max(0, available)))); return }
    setSaving(true); setFormError("")
    try {
      const response = await fetch("/api/fuel/sales", {
        method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, reading_id: readingId, account_id: Number(form.account_id) || null, quantity: Number(form.quantity), list_price: Number(form.list_price), price: Number(form.price) }),
      })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ المبيعات")))
      const saved = await response.json()
      setReading(saved)
      // النافذة تبقى مفتوحة على الكوبون المحفوظ (جديد/تنقل من شريط الأدوات)
      const savedSale = (saved?.sales || []).find((sale: any) => Number(sale.id) === Number(saved?.saved_id))
      if (savedSale) edit(savedSale)
      else resetForm(form.sale_type)
      notice.success(saved?.saved_invoice?.vch_code ? tr("فاتورة رقم {0}", String(saved.saved_invoice.vch_code)) : undefined)
      void loadReadings()
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر حفظ المبيعات")); notice.failure(reason instanceof Error ? reason : tr("تعذر حفظ المبيعات")) } finally { setSaving(false) }
  }

  const remove = async (sale: any) => {
    if (!(await confirmYesNo(sale.voucher_id ? tr("حذف الكوبون {0}؟ ستُلغى فاتورته {1}.", String(sale.coupon_no || ""), String(sale.vch_code || "")) : tr("هل أنت متأكد من حذف هذا السند؟")))) return
    const response = await fetch(`/api/fuel/sales?id=${sale.id}`, { method: "DELETE" })
    if (!response.ok) { const text = await errorText(response, tr("تعذر الحذف")); setError(text); notice.failure(text); return }
    setReading(await response.json())
    notice.success()
    if (form.id === Number(sale.id)) resetForm()
  }

  // شريط الأدوات في نافذة الكوبون: تنقل بين كوبونات القراءة، جديد، حذف (السؤال داخل النافذة — confirmYesNo يُرسم خلف Radix)
  const guardedCoupon = (action: () => void) => { if (dirty) { setPendingClose(() => action); return } setPendingClose(null); action() }
  // التنقل بترتيب المعرّف تصاعدياً (التالي = الأحدث)؛ الكوبون الجديد بعد الأخير
  const couponList: any[] = [...(reading?.sales || [])].sort((a: any, b: any) => Number(a.id) - Number(b.id))
  const couponIndex = form.id ? couponList.findIndex((sale: any) => Number(sale.id) === Number(form.id)) : -1
  const navigateCoupon = (direction: "first" | "previous" | "next" | "last") => {
    const list = couponList
    if (!list.length) return
    const index = direction === "first" ? 0 : direction === "last" ? list.length - 1
      : direction === "next" ? (couponIndex < 0 ? -1 : Math.min(list.length - 1, couponIndex + 1))
      : (couponIndex < 0 ? list.length - 1 : Math.max(0, couponIndex - 1))
    if (index < 0 || index === couponIndex) return
    guardedCoupon(() => edit(list[index]))
  }
  const [pendingDelete, setPendingDelete] = useState(false)
  const deleteCurrentCoupon = async () => {
    setPendingDelete(false)
    if (!form.id) return
    const response = await fetch(`/api/fuel/sales?id=${form.id}`, { method: "DELETE" })
    if (!response.ok) { const text = await errorText(response, tr("تعذر الحذف")); setFormError(text); notice.failure(text); return }
    setReading(await response.json())
    notice.success()
    resetForm(form.sale_type)
  }
  const currentSale = form.id ? (reading?.sales || []).find((sale: any) => Number(sale.id) === Number(form.id)) : null

  const open = Number(reading?.status) === 1
  const readOnly = !open || (form.id ? !canUpdate : !canCreate)
  const stations = meta.stations.map((station) => ({ id: Number(station.id), label: optionLabel(station) }))
  const readingOptions = readings.map((row) => ({ id: Number(row.id), label: row.is_shift ? `${tr("شفت")} ${row.code} — ${row.salesman_name || ""} — ${row.reading_date}` : `${row.code} — ${row.reading_date} (${tr("فترة")} ${row.period})` }))
  // الشفت المفتوح: الختامية تُدخل عند الإغلاق ⇐ كل عدادات الشفت متاحة بلا حد كمية الآن (يُتحقق عند الإغلاق)
  const isShift = reading?.is_shift === true
  // العداد اختيار إجباري: عدادات القراءة ثم «خارج العداد» (-1) — بلا قيمة افتراضية
  const counterOptions = [...lines.filter((line) => isShift || (line.current_reading !== null && line.current_reading !== undefined)).map((line) => ({ id: Number(line.counter_id), label: isShift ? `${line.counter_name} — ${line.product_name}` : `${line.counter_name} — ${line.product_name} (${qty(line.quantity)})` })),
    // «خارج العداد» أُزيل من الاختيار (2026-11-30) — يظهر فقط لتعديل كوبون قديم محفوظ بلا عداد
    ...(form.counter_id === OUTSIDE_COUNTER ? [{ id: OUTSIDE_COUNTER, label: tr("خارج العداد") }] : [])]
  // المتاح على العداد = كمية القراءة − مبيعاته المسجّلة (عدا السند المعدَّل)
  const counterLine = form.counter_id && form.counter_id > 0 ? lines.find((line) => Number(line.counter_id) === form.counter_id) : null
  const available = counterLine && !isShift ? Math.round((Number(counterLine.quantity || 0) - (reading?.sales || []).filter((sale: any) => Number(sale.counter_id) === form.counter_id && Number(sale.id) !== Number(form.id || 0)).reduce((sum: number, sale: any) => sum + Number(sale.quantity || 0), 0)) * 1000) / 1000 : null
  const counterNotRead = Boolean(counterLine) && !isShift && (counterLine.current_reading === null || counterLine.current_reading === undefined)
  const productOptions = (stationProducts.length ? stationProducts : meta.products).map((product) => ({ id: Number(product.id), label: optionLabel(product) }))
  const carOptions = [{ id: 0, label: tr("— سيارة أخرى —") }, ...cars.map((car) => ({ id: Number(car.id), label: `${car.car_no}${car.car_type ? ` — ${car.car_type}` : ""}${car.driver ? ` (${car.driver})` : ""}` }))]
  const sales: any[] = reading?.sales || []

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-3 sm:p-4">
      {notice.element}
      <VoucherListHero title={tr("المبيعات النقدية / الذمم / فحص عداد")} subtitle={tr("مبيعات المحطة على قراءة مفتوحة: ذمم بزبون وسيارة وكوبون، نقدي، وفحص عداد يعود للخزان")}
        category={tr("نظام ادارة محطات الوقود")} icon={ReceiptText}
        actions={<button type="button" onClick={() => { void reloadMeta(); void loadReadings(); void loadReading() }} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</button>} />

      {/* الصف 1: المحطة والفترة · الصف 2: القراءة والعداد (أعرض) وحالة القراءة */}
      <div className="rounded-2xl border bg-card p-3 shadow-sm sm:p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5"><Label>{tr("المحطة")}</Label><SearchableSelect value={stationId} options={stations} optionLabel="label" optionValue="id" placeholder={tr("اختر المحطة")} onChange={(value) => { setStationId(Number(value) || null); setReadingId(null); resetForm(form.sale_type, false) }} /></div>
          <div className="space-y-1.5"><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" value={fromDate} onChange={(event) => { setFromDate(event.target.value); setReadingId(null) }} className="rounded-xl" /></div>
          <div className="space-y-1.5"><Label>{tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" value={toDate} onChange={(event) => { setToDate(event.target.value); setReadingId(null) }} className="rounded-xl" /></div>
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] md:items-end">
          <div className="space-y-1.5"><Label>{tr("الشفت / القراءة المفتوحة")}</Label><SearchableSelect value={readingId} options={readingOptions} optionLabel="label" optionValue="id" placeholder={readings.length ? tr("اختر الشفت / القراءة") : tr("لا يوجد شفت مفتوح — افتح شفتاً من «الشفتات»")} onChange={(value) => { setReadingId(Number(value) || null); resetForm(form.sale_type, false) }} /></div>
          <div className="min-w-0 space-y-1.5"><Label>{tr("العداد")} <span className="text-rose-600">*</span></Label>
            <SearchableSelect value={form.counter_id} options={counterOptions} optionLabel="label" optionValue="id" disabled={!reading || readOnly}
            placeholder={reading && !isShift && !lines.some((line) => line.current_reading !== null && line.current_reading !== undefined) ? tr("لا توجد عدادات لها قراءة حالية في هذه القراءة") : tr("اختر العداد")}
            onChange={(value) => set({ counter_id: Number(value) || null })} /></div>
          {reading ? <div className="flex h-10 items-center gap-2 whitespace-nowrap rounded-xl bg-muted/50 px-3 text-sm"><StatusPill status={Number(reading.status)} /><span className="text-muted-foreground">{reading.station_name} — <span dir="ltr">{reading.reading_date}</span></span></div> : <div />}
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}

      {reading && (
        <>
          {/* الكوبونات تُضاف/تُعدَّل في نافذة منفصلة — زر «إضافة كوبون» */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-3 shadow-sm">
            <div className="flex items-center gap-2 text-sm"><ReceiptText className="h-4 w-4 text-emerald-600" />{isShift ? tr("كوبونات الشفت") : tr("كوبونات القراءة")}: <b>{sales.length}</b>
              {!open && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{isShift ? tr("الشفت مغلق — لا يمكن إضافة أو تعديل كوبوناته") : tr("القراءة مرحّلة — لا يمكن تعديل مبيعاتها")}</span>}
              {open && isShift && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-800 dark:bg-sky-950/40 dark:text-sky-200">{tr("شفت مفتوح — كوبون الذمم/النقدي يُفوتر فوراً عند الحفظ")}</span>}</div>
            {open && canCreate && <Button onClick={openNewCoupon} className="bg-gradient-to-l from-teal-600 to-emerald-600"><Plus className="me-2 h-4 w-4" />{tr("إضافة كوبون")}</Button>}
          </div>
          <Dialog open={couponOpen} onOpenChange={(value) => { if (!value) closeCoupon() }}>
            {/* تصميم 2026-12-08: أعرض وأقصر — شريط الأدوات الموحّد بدل الرأس وأزرار الحفظ/الإغلاق (F3 حفظ، F4/F5/F6 نوع البيع) */}
            <DialogContent className="flex max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-6xl flex-col gap-0 overflow-hidden rounded-2xl p-0" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
              {/* شريط الأدوات ملاصق لأعلى النافذة وزر الإغلاق فوقه في زاويته (كسند القبض — globals.css universal-dialog-close) */}
                  <UniversalToolbar
                    currentRecord={couponIndex >= 0 ? couponIndex + 1 : sales.length + 1}
                    totalRecords={sales.length}
                    isNewRecord={!form.id}
                    onNew={open && canCreate ? () => guardedCoupon(() => resetForm(form.sale_type)) : undefined}
                    onSave={() => void save()}
                    onDelete={() => { setPendingClose(null); setPendingDelete(true) }}
                    onFirst={() => navigateCoupon("first")} onPrevious={() => navigateCoupon("previous")} onNext={() => navigateCoupon("next")} onLast={() => navigateCoupon("last")}
                    isSaving={saving}
                    canSave={!saving && !readOnly}
                    canDelete={Boolean(form.id) && open && canDelete}
                    isFirstRecord={couponIndex === 0}
                    isLastRecord={couponIndex < 0 || couponIndex === sales.length - 1}
                  />
              <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 pt-2 sm:px-4 sm:pb-4">
              <DialogTitle className="flex flex-wrap items-center gap-2 px-1 text-base">{form.id ? <Edit className="h-5 w-5 text-emerald-600" /> : <Plus className="h-5 w-5 text-emerald-600" />}{form.id ? tr("تعديل كوبون") : tr("إضافة كوبون")}
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{counterOptions.find((option) => option.id === form.counter_id)?.label || tr("بلا عداد")}</span></DialogTitle>
              <FormErrorMessages error={formError} />
              {pendingDelete && (
                <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100">
                  <span>{currentSale?.voucher_id ? tr("حذف الكوبون {0}؟ ستُلغى فاتورته {1}.", String(currentSale.coupon_no || ""), String(currentSale.vch_code || "")) : tr("هل أنت متأكد من حذف هذا السند؟")}</span>
                  <span className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setPendingDelete(false)}>{tr("رجوع")}</Button>
                    <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => void deleteCurrentCoupon()}>{tr("حذف")}</Button>
                  </span>
                </div>
              )}
              {pendingClose && (
                <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                  <span>{tr("توجد تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟")}</span>
                  <span className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setPendingClose(null)}>{tr("رجوع")}</Button>
                    <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => { const action = pendingClose; setPendingClose(null); action() }}>{tr("متابعة دون حفظ")}</Button>
                  </span>
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border bg-card p-3 shadow-sm" onKeyDown={enterAsTab}>
            <div className="mb-2 flex flex-wrap gap-2">
              {SALE_TYPES.map((type) => (
                <button key={type.value} type="button" disabled={readOnly} onClick={() => set({ sale_type: type.value, ...(type.value !== 1 ? { account_id: "", car_id: null } : {}) })}
                  className={`rounded-xl border-2 px-5 py-2 text-sm font-bold transition ${form.sale_type === type.value ? `${type.tone} border-current` : "border-transparent bg-muted text-muted-foreground hover:bg-muted/70"}`}>{tr(type.label)}
                  <kbd className="ms-2 rounded border border-current/30 px-1 font-mono text-[10px] font-normal opacity-70" dir="ltr">{({ 1: "F4", 2: "F5", 3: "F6" } as Record<number, string>)[type.value]}</kbd></button>
              ))}
            </div>
            {/* الصف 1: الكوبون (تلقائي) · السند اليدوي · الوقت · البائع (من القراءة) */}
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
              <div className="space-y-1.5"><Label>{tr("رقم الكوبون")} <span className="text-rose-600">*</span></Label>
                <Input value={form.coupon_no} disabled={readOnly} maxLength={10} dir="ltr" placeholder="C000000001" onChange={(event) => set({ coupon_no: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) })}
                  className={`rounded-xl font-mono font-bold tracking-wider placeholder:font-normal placeholder:text-slate-300 ${form.coupon_no && !COUPON_PATTERN.test(form.coupon_no) ? "border-rose-400" : ""}`} />
                {form.coupon_no && !COUPON_PATTERN.test(form.coupon_no) && <p className="text-[11px] font-semibold text-rose-600">{tr("10 خانات تبدأ بالحرف C")} ({form.coupon_no.length}/10)</p>}</div>
              <div className="space-y-1.5"><Label>{tr("السند اليدوي")}{form.sale_type === 2 && <span className="text-rose-600"> *</span>}</Label><Input value={form.manual_no} disabled={readOnly} onChange={(event) => set({ manual_no: event.target.value })} className="rounded-xl font-mono" /></div>
              <div className="space-y-1.5"><Label>{tr("الوقت")}</Label><Input type="time" dir="ltr" value={form.sale_time} disabled={readOnly} onChange={(event) => set({ sale_time: event.target.value })} className="rounded-xl" /></div>
              <div className="space-y-1.5"><Label>{tr("البائع")}</Label><Input value={reading.salesman_name || tr("— غير محدد في القراءة —")} readOnly tabIndex={-1} className="rounded-xl bg-muted" title={tr("البائع من رأس القراءة")} /></div>
            </div>
            {/* الصف 2: الزبون والسيارة (ذمم) أو اسم الزبون، والصنف لخارج العداد */}
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
              {form.sale_type === 1 ? (
                <>
                  <div className="col-span-2"><AutoCompleteAccount label={`${tr("الزبون")} *`} value={form.account_id} valueMode="id" disabled={readOnly} onValueChange={(value: string) => set({ account_id: value, car_id: null })}
                    leafOnly showCostCenterButton={false} showCostCenterDialog={false} requiredTypeValues={[2, 3, 5]} searchAllowedTypeValues={[2, 3, 5]} branchId={Number(reading.branch_id) || null} /></div>
                  <div className="col-span-2 space-y-1.5"><Label>{tr("السيارة")}</Label><SearchableSelect value={form.car_id || 0} options={carOptions} optionLabel="label" optionValue="id" disabled={readOnly || !form.account_id}
                    onChange={(value) => { const car = cars.find((entry) => Number(entry.id) === Number(value)); set(car ? { car_id: Number(car.id), car_no: car.car_no || "", car_type: car.car_type || "", driver: car.driver || "" } : { car_id: null }) }} /></div>
                </>
              ) : (
                <div className="col-span-2 space-y-1.5"><Label>{tr("اسم الزبون")}</Label><Input value={form.customer_name} disabled={readOnly} placeholder={form.sale_type === 2 ? tr("مبيعات نقدية") : tr("فحص عداد")} onChange={(event) => set({ customer_name: event.target.value })} className="rounded-xl" /></div>
              )}
              {form.counter_id === OUTSIDE_COUNTER && <div className="col-span-2 space-y-1.5"><Label>{tr("الصنف")}</Label><SearchableSelect value={form.product_id} options={productOptions} optionLabel="label" optionValue="id" disabled={readOnly} placeholder={tr("اختر الصنف")} onChange={(value) => set({ product_id: Number(value) || null })} /></div>}
            </div>
            {/* الصف 3: السيارة والسائق */}
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
              <div className="space-y-1.5"><Label>{tr("رقم السيارة")}</Label><Input value={form.car_no} disabled={readOnly || Boolean(form.car_id)} onChange={(event) => set({ car_no: event.target.value })} className="rounded-xl" /></div>
              <div className="space-y-1.5"><Label>{tr("نوع السيارة")}</Label><Input value={form.car_type} disabled={readOnly || Boolean(form.car_id)} onChange={(event) => set({ car_type: event.target.value })} className="rounded-xl" /></div>
              <div className="col-span-2 space-y-1.5"><Label>{tr("السائق")}</Label><Input value={form.driver} disabled={readOnly} onChange={(event) => set({ driver: event.target.value })} className="rounded-xl" /></div>
            </div>
            {/* الصف 4: الكمية · السعر · المبلغ */}
            <div className="mt-2 grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-3 lg:grid-cols-6">
              <div className="space-y-1.5"><Label>{tr("الكمية")} *</Label><Input type="number" step="any" dir="ltr" value={form.quantity} disabled={readOnly} onChange={(event) => set({ quantity: event.target.value })} className={`rounded-xl font-mono ${available !== null && Number(form.quantity) > available + 0.0005 ? "border-rose-400" : ""}`} />
                {counterNotRead ? <p className="text-[11px] font-semibold text-rose-600">{tr("أدخل القراءة الحالية للعداد أولاً")}</p>
                  : available !== null && <p className={`text-[11px] font-semibold ${Number(form.quantity) > available + 0.0005 ? "text-rose-600" : "text-emerald-700"}`}>{tr("المتاح على العداد")}: <span dir="ltr">{qty(available)}</span></p>}</div>
              <div className="space-y-1.5"><Label>{tr("السعر")}{Number(form.list_price) > 0 && Number(form.price) !== Number(form.list_price) ? <span className="ms-1 text-[11px] text-amber-600">({tr("السعر النقدي")} {form.list_price})</span> : null}{customerPriceNote && <span className="ms-1 text-[11px] font-semibold text-sky-700">· {customerPriceNote}</span>}</Label>
                <Input type="number" step="any" dir="ltr" value={form.price} disabled={readOnly} readOnly={form.sale_type !== 1} tabIndex={form.sale_type !== 1 ? -1 : undefined}
                  title={form.sale_type !== 1 ? tr("سعر صنف العداد في المحطة") : undefined} onChange={(event) => set({ price: event.target.value })}
                  className={`rounded-xl font-mono ${form.sale_type !== 1 ? "bg-muted" : ""}`} /></div>
              <div className="space-y-1.5"><Label>{tr("المبلغ")}</Label><Input type="number" step="any" dir="ltr" value={form.amount} disabled={readOnly} onChange={(event) => set({ amount: event.target.value })} className="rounded-xl font-mono font-bold" title={tr("إدخال المبلغ يحسب الكمية")} /></div>
              <div className="space-y-1.5 sm:col-span-3"><Label>{tr("ملاحظات")}</Label><Input value={form.note} disabled={readOnly} onChange={(event) => set({ note: event.target.value })} className="rounded-xl" /></div>
            </div>
            {form.sale_type === 1 && form.account_id && !form.car_id && form.car_no.trim() && (
              <label className="mt-2 inline-flex items-center gap-2 text-sm"><Checkbox checked={form.save_car} disabled={readOnly} onCheckedChange={(checked) => set({ save_car: checked === true })} />{tr("حفظ السيارة في سيارات الزبون")}</label>
            )}
              </div>
              </div>
            </DialogContent>
          </Dialog>

          <div className="overflow-auto rounded-2xl border bg-card shadow-sm">
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="sticky top-0 bg-muted/80"><tr>{[tr("النوع"), tr("الكوبون"), tr("الوقت"), tr("العداد"), tr("الصنف"), tr("الزبون"), tr("السيارة"), tr("السائق"), tr("الكمية"), tr("السعر"), tr("المبلغ"), tr("البائع"), tr("الفاتورة"), ""].map((label, index) => <th key={index} className="whitespace-nowrap px-3 py-2.5 text-start font-bold">{label}</th>)}</tr></thead>
              <tbody>
                {!sales.length ? <tr><td colSpan={14} className="py-8 text-center text-muted-foreground">{tr("لا توجد مبيعات على هذه القراءة")}</td></tr> : sales.map((sale) => {
                  const type = saleTypeOf(sale.sale_type)
                  return (
                    <tr key={sale.id} className={`border-t transition hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 ${form.id === Number(sale.id) ? "bg-emerald-50 dark:bg-emerald-950/30" : ""}`} onDoubleClick={() => edit(sale)}>
                      <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${type.tone}`}>{tr(type.label)}</span></td>
                      <td className="px-3 py-2 font-mono">{sale.coupon_no || "—"}{sale.manual_no ? <span className="block text-[11px] text-muted-foreground">{tr("يدوي")}: {sale.manual_no}</span> : null}</td>
                      <td className="px-3 py-2 font-mono text-xs"><span dir="ltr">{sale.sale_time || "—"}</span></td>
                      <td className="px-3 py-2">{sale.counter_name || <span className="text-amber-700">{tr("خارج العداد")}</span>}</td>
                      <td className="px-3 py-2">{sale.product_name}</td>
                      <td className="px-3 py-2">{sale.account_name || sale.customer_name || "—"}</td>
                      <td className="px-3 py-2">{sale.car_no || "—"}{sale.car_type ? <span className="text-xs text-muted-foreground"> {sale.car_type}</span> : null}</td>
                      <td className="px-3 py-2">{sale.driver || "—"}</td>
                      <td className="px-3 py-2 font-mono"><span dir="ltr">{qty(sale.quantity)}</span></td>
                      <td className="px-3 py-2 font-mono"><span dir="ltr">{money(sale.price)}</span></td>
                      <td className="px-3 py-2 font-mono font-bold"><span dir="ltr">{money(sale.amount)}</span></td>
                      <td className="px-3 py-2">{sale.salesman_name || "—"}</td>
                      <td className="px-3 py-2 font-mono text-xs">{sale.vch_code || "—"}</td>
                      <td className="px-3 py-2"><div className="flex justify-end gap-1">
                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => edit(sale)} title={tr("تعديل")}><Edit className="h-4 w-4" /></Button>
                        {open && canDelete && <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" onClick={() => void remove(sale)} title={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>}
                      </div></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <ReadingSummary summary={reading.summary} />
        </>
      )}
    </div>
  )
}
