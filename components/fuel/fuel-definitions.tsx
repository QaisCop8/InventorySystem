"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Car, Droplets, Edit, Fuel, Gauge, Hash, Link2, Loader2, MapPin, Plus, RefreshCw, Search, Settings2, Trash2, Warehouse, X, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { SearchableSelect } from "@/components/common/searchable-select"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import type { TransactionFamily } from "@/lib/transaction-permission-definitions"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { onDefinitionsChanged } from "@/lib/definitions-changed"
import { useFuelNotice, enterAsTab, errorText, FormSection, money, notifyFuelChanged, openSection, optionLabel, qty, SwitchRow, useFuelMeta, type FuelMeta } from "./fuel-shared"

// ملفات نظام ادارة محطات الوقود: شاشة واحدة بإعدادات لكل ملف (المحطات / أصناف المحروقات / العدادات / سيارات الزبائن)
type Resource = "stations" | "items" | "counters" | "cars"
type Field = {
  key: string; label: string; kind: "text" | "number" | "select" | "account" | "switch" | "textarea"
  options?: keyof FuelMeta; required?: boolean; hint?: string; accountTypes?: number[]; wide?: boolean; optional?: boolean
  /** أرقام فقط بحد أقصى digits خانات */
  digits?: number
  /** محسوب تلقائياً — للعرض فقط */
  computed?: boolean
  /** القسم داخل النافذة (مفتاح في Config.groups) */
  group?: string
  /** شاشة تعريف عناصر القائمة: زر «جديد» يفتحها في تبويب جديد، والقائمة تتحدّث تلقائياً بعد الحفظ هناك */
  link?: string
}
type Column = { key: string; label: string; format?: "money" | "qty" | "bool" | "int" }
type Group = { key: string; title: string; icon: LucideIcon }
type Config = {
  family: TransactionFamily; title: string; subtitle: string; icon: LucideIcon; addLabel: string; nextCode?: boolean
  groups: Group[]; fields: Field[]; columns: Column[]; defaults: Record<string, any>; summary: (row: any) => string
  /** بطاقة الجوال: العنوان والسطر الفرعي */
  cardTitle: (row: any) => string; cardSubtitle: (row: any) => string
}

const CONFIG: Record<Resource, Config> = {
  stations: {
    family: "fuel_station", title: tr("المحطات"), icon: Fuel, addLabel: tr("إضافة محطة"), nextCode: true,
    subtitle: tr("تعريف محطات الوقود: الفرع والمستودع (الخزانات) وحساب الصندوق ودفتر الفواتير ومركز التكلفة"),
    groups: [
      { key: "main", title: tr("البيانات الأساسية"), icon: Fuel },
      { key: "link", title: tr("الربط والحسابات"), icon: Link2 },
      { key: "contact", title: tr("الاتصال والعنوان"), icon: MapPin },
    ],
    fields: [
      { key: "code", label: tr("رقم المحطة"), kind: "text", required: true, group: "main" },
      { key: "name", label: tr("اسم المحطة"), kind: "text", required: true, group: "main" },
      { key: "name_en", label: tr("الاسم بالانجليزي"), kind: "text", group: "main" },
      { key: "branch_id", label: tr("الفرع"), kind: "select", options: "branches", required: true, group: "main", link: "branches" },
      { key: "warehouse_id", label: tr("المستودع (الخزانات)"), kind: "select", options: "warehouses", required: true, group: "link", link: "warehouses" },
      { key: "sales_book_id", label: tr("دفتر فواتير المبيعات"), kind: "select", options: "books", hint: tr("مطلوب للترحيل وإصدار الفواتير"), group: "link" },
      { key: "cash_account_id", label: tr("حساب الصندوق"), kind: "account", hint: tr("حساب الفاتورة النقدية للمحطة"), group: "link" },
      { key: "tax_account_id", label: tr("حساب الضريبة"), kind: "account", group: "link" },
      { key: "cost_center_id", label: tr("مركز التكلفة"), kind: "select", options: "costCenters", optional: true, group: "link" },
      { key: "manager", label: tr("المسؤول عن المحطة"), kind: "text", group: "contact" },
      { key: "phone", label: tr("الهاتف"), kind: "text", group: "contact" },
      { key: "fax", label: tr("الفاكس"), kind: "text", group: "contact" },
      { key: "address", label: tr("العنوان"), kind: "text", wide: true, group: "contact" },
      { key: "note", label: tr("ملاحظات"), kind: "textarea", wide: true, group: "contact" },
      { key: "prices_include_vat", label: tr("الأسعار شاملة الضريبة"), kind: "switch" },
      { key: "is_active", label: tr("نشطة"), kind: "switch" },
    ],
    columns: [
      { key: "code", label: tr("الرقم") }, { key: "name", label: tr("المحطة") }, { key: "branch_name", label: tr("الفرع") },
      { key: "warehouse_name", label: tr("المستودع") }, { key: "sales_book_name", label: tr("دفتر الفواتير") }, { key: "cash_account_name", label: tr("الصندوق") },
      { key: "counters_count", label: tr("العدادات"), format: "int" }, { key: "is_active", label: tr("نشطة"), format: "bool" },
    ],
    defaults: { prices_include_vat: true, is_active: true },
    summary: (row) => `${row.code} - ${row.name}`,
    cardTitle: (row) => str(row.name), cardSubtitle: (row) => `#${str(row.code)}`,
  },
  items: {
    family: "fuel_item", title: tr("أصناف المحروقات"), icon: Droplets, addLabel: tr("إضافة صنف"),
    subtitle: tr("أصناف الوقود في كل محطة (بنزين، سولار، زيوت...) وسعر البيع الافتراضي للقراءات والمبيعات"),
    groups: [{ key: "main", title: tr("صنف المحروقات"), icon: Droplets }],
    fields: [
      { key: "station_id", label: tr("المحطة"), kind: "select", options: "stations", required: true, group: "main", link: "fuel-stations" },
      { key: "product_id", label: tr("الصنف"), kind: "select", options: "products", required: true, group: "main", link: "products" },
      { key: "price", label: tr("سعر البيع"), kind: "number", required: true, group: "main" },
      { key: "is_active", label: tr("نشط"), kind: "switch" },
    ],
    columns: [
      { key: "station_name", label: tr("المحطة") }, { key: "product_code", label: tr("رمز الصنف") }, { key: "product_name", label: tr("الصنف") },
      { key: "unit_name", label: tr("الوحدة") }, { key: "price", label: tr("السعر"), format: "money" }, { key: "is_active", label: tr("نشط"), format: "bool" },
    ],
    defaults: { is_active: true, price: "0" },
    summary: (row) => `${row.product_name} — ${row.station_name}`,
    cardTitle: (row) => str(row.product_name), cardSubtitle: (row) => str(row.station_name),
  },
  counters: {
    family: "fuel_counter", title: tr("العدادات"), icon: Gauge, addLabel: tr("إضافة عداد"),
    subtitle: tr("عدادات المضخات: المحطة والصنف والمستودع، الحد الأعلى (لقلب العداد) وقراءة أول المدة"),
    groups: [
      { key: "pump", title: tr("المضخة والمسدس"), icon: Hash },
      { key: "link", title: tr("المحطة والصنف"), icon: Warehouse },
      { key: "readings", title: tr("القراءات"), icon: Gauge },
    ],
    fields: [
      { key: "pump_no", label: tr("رقم المضخة"), kind: "text", required: true, digits: 4, hint: tr("أرقام فقط — 4 خانات كحد أقصى"), group: "pump" },
      { key: "nozzle_no", label: tr("رقم المسدس"), kind: "text", required: true, digits: 4, hint: tr("أرقام فقط — 4 خانات كحد أقصى"), group: "pump" },
      { key: "code", label: tr("رقم العداد"), kind: "text", required: true, computed: true, wide: true, hint: tr("تلقائي: رقم المضخة (4 خانات) + رقم المسدس (4 خانات)، مثل 00010001"), group: "pump" },
      { key: "station_id", label: tr("المحطة"), kind: "select", options: "stations", required: true, group: "link", link: "fuel-stations" },
      { key: "product_id", label: tr("الصنف"), kind: "select", options: "products", required: true, hint: tr("أصناف المحروقات المعرّفة للمحطة — عرّفها من «أصناف المحروقات»"), group: "link", link: "fuel-items" },
      { key: "warehouse_id", label: tr("المستودع"), kind: "select", options: "warehouses", required: true, hint: tr("يُقترح مستودع المحطة"), group: "link", link: "warehouses" },
      { key: "max_reading", label: tr("الحد الأعلى للعداد"), kind: "number", hint: tr("عند الوصول له يبدأ العداد من الصفر (قلب العداد)"), group: "readings" },
      { key: "opening_reading", label: tr("قراءة أول المدة"), kind: "number", hint: tr("القراءة السابقة لأول قراءة"), group: "readings" },
      { key: "sort_order", label: tr("الترتيب"), kind: "number", group: "readings" },
      { key: "is_active", label: tr("نشط"), kind: "switch" },
    ],
    columns: [
      { key: "code", label: tr("الرقم") }, { key: "name", label: tr("العداد") }, { key: "station_name", label: tr("المحطة") }, { key: "product_name", label: tr("الصنف") },
      { key: "warehouse_name", label: tr("المستودع") }, { key: "pump_no", label: tr("المضخة") }, { key: "nozzle_no", label: tr("المسدس") },
      { key: "max_reading", label: tr("الحد الأعلى"), format: "qty" }, { key: "last_reading", label: tr("آخر قراءة"), format: "qty" }, { key: "is_active", label: tr("نشط"), format: "bool" },
    ],
    defaults: { is_active: true, max_reading: "0", opening_reading: "0", sort_order: "0" },
    summary: (row) => `${row.code} - ${row.name}`,
    cardTitle: (row) => str(row.name || row.code), cardSubtitle: (row) => `#${str(row.code)}`,
  },
  cars: {
    family: "fuel_customer_car", title: tr("سيارات الزبائن"), icon: Car, addLabel: tr("إضافة سيارة"),
    subtitle: tr("سيارات زبائن الذمم: رقم السيارة ونوعها والسائق والصنف المعتاد — تُختار في مبيعات الذمم"),
    groups: [{ key: "main", title: tr("بيانات السيارة"), icon: Car }],
    fields: [
      { key: "account_id", label: tr("الزبون"), kind: "account", required: true, accountTypes: [2, 3, 5], wide: true, group: "main" },
      { key: "car_no", label: tr("رقم السيارة"), kind: "text", required: true, group: "main" },
      { key: "car_type", label: tr("نوع السيارة"), kind: "text", group: "main" },
      { key: "driver", label: tr("السائق"), kind: "text", group: "main" },
      { key: "product_id", label: tr("الصنف المعتاد"), kind: "select", options: "products", optional: true, group: "main", link: "products" },
      { key: "note", label: tr("ملاحظات"), kind: "textarea", wide: true, group: "main" },
      { key: "is_active", label: tr("نشطة"), kind: "switch" },
    ],
    columns: [
      { key: "account_code", label: tr("رقم الزبون") }, { key: "account_name", label: tr("الزبون") }, { key: "car_no", label: tr("رقم السيارة") },
      { key: "car_type", label: tr("النوع") }, { key: "driver", label: tr("السائق") }, { key: "product_name", label: tr("الصنف") }, { key: "is_active", label: tr("نشطة"), format: "bool" },
    ],
    defaults: { is_active: true },
    summary: (row) => `${row.car_no} — ${row.account_name}`,
    cardTitle: (row) => str(row.car_no), cardSubtitle: (row) => str(row.account_name),
  },
}

/** رقم العداد التلقائي: المضخة 4 خانات + المسدس 4 خانات (المضخة 1 والمسدس 1 ⇐ 00010001) */
const counterCode = (pump: unknown, nozzle: unknown) => {
  const part = (value: unknown) => { const text = String(value ?? "").trim(); return text ? text.padStart(4, "0").slice(-4) : "" }
  return part(pump) && part(nozzle) ? part(pump) + part(nozzle) : ""
}
function str(value: unknown) { return value === null || value === undefined ? "" : String(value) }
type StatusFilter = "all" | "active" | "inactive"

function FuelDefinitions({ resource }: { resource: Resource }) {
  const config = CONFIG[resource]
  const can = useTransactionPermission()
  const canCreate = can(config.family, "create", true), canUpdate = can(config.family, "update", true), canDelete = can(config.family, "delete", true)
  const { meta, reload: reloadMeta, loading: metaLoading } = useFuelMeta()
  const [rows, setRows] = useState<any[]>([])
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState<StatusFilter>("all")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [form, setForm] = useState<Record<string, any> | null>(null)
  const [formError, setFormError] = useState("")
  const [formInfo, setFormInfo] = useState("")
  const [saving, setSaving] = useState(false)
  const initialRef = useRef("")
  const notice = useFuelNotice()
  // النافذة داخل مساحة العمل (absolute) قد تكون مساحة العمل أطول من الجزء الظاهر من المتصفح فيُقصّ شريط الحفظ:
  // أقصى ارتفاع = المسافة من أعلى النافذة حتى أسفل المتصفح (الجسم يُمرَّر والرأس والأزرار ثابتة)
  const dialogRef = useRef<HTMLDivElement>(null)
  const [dialogMaxHeight, setDialogMaxHeight] = useState<number>()
  const formOpen = form !== null
  useEffect(() => {
    if (!formOpen) return
    const fit = () => {
      const node = dialogRef.current
      if (!node || getComputedStyle(node).position !== "absolute") return setDialogMaxHeight(undefined)
      setDialogMaxHeight(Math.max(320, window.innerHeight - node.getBoundingClientRect().top - 12))
    }
    const frame = requestAnimationFrame(fit)
    const late = setTimeout(fit, 250) // بعد حركة الفتح (zoom-in)
    window.addEventListener("resize", fit)
    return () => { cancelAnimationFrame(frame); clearTimeout(late); window.removeEventListener("resize", fit) }
  }, [formOpen])
  // إغلاق بتغييرات غير محفوظة: يُسأل داخل النافذة (لا confirmYesNo — يظهر خلف نافذة Radix ولا يُضغط)
  const [pendingClose, setPendingClose] = useState<null | (() => void)>(null)

  const load = useCallback(async (quiet = false): Promise<any[] | null> => {
    if (!quiet) setLoading(true)
    setError("")
    try {
      const response = await fetch(`/api/fuel/definitions?resource=${resource}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر التحميل")))
      const data = await response.json()
      setRows(data)
      return Array.isArray(data) ? data : null
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر التحميل"))
      return null
    } finally { setLoading(false) }
  }, [resource])
  useEffect(() => { void load() }, [load])
  // تعريف محروقات حُفظ في تبويب آخر (مثلاً محطة أُعيدت تسميتها) ⇐ تحديث الجدول بصمت
  useEffect(() => onDefinitionsChanged(["fuel"], () => { void load(true) }), [load])

  const isActive = (row: any) => row.is_active !== false
  const counts = useMemo(() => ({ all: rows.length, active: rows.filter(isActive).length, inactive: rows.filter((row) => !isActive(row)).length }), [rows])
  const filtered = useMemo(() => {
    const term = normalizeArabicSearch(search).trim()
    return rows.filter((row) => (status === "all" || (status === "active") === isActive(row))
      && (!term || config.columns.some((column) => normalizeArabicSearch(str(row[column.key])).includes(term))))
  }, [rows, search, status, config])

  const dirty = form !== null && JSON.stringify(form) !== initialRef.current
  useNavigationGuard(() => dirty, (continueNavigation) => {
    setPendingClose(() => () => { setForm(null); continueNavigation() })
  })

  // العدادات: عند الخروج من رقم المضخة/المسدس — إن كان رقم العداد (المضخة+المسدس) معرّفاً لعداد آخر يُحمَّل للتعديل بدل رفض الحفظ
  const loadExistingCounter = async () => {
    if (resource !== "counters" || !form) return
    const code = counterCode(form.pump_no, form.nozzle_no)
    if (!code) return
    const existing = rows.find((row) => String(row.code) === code && Number(row.id) !== Number(form.id || 0))
    if (!existing) return
    await openForm(existing)
    setFormInfo(tr("رقم العداد {0} معرّف مسبقاً ({1}) — تم عرضه للتعديل", code, String(existing.station_name || existing.name || "")))
  }
  const openForm = async (row?: any) => {
    void reloadMeta() // القوائم بأحدث التعريفات عند كل فتح
    const value: Record<string, any> = { ...config.defaults }
    if (row) {
      value.id = row.id
      for (const field of config.fields) value[field.key] = field.kind === "switch" ? row[field.key] !== false : str(row[field.key])
    } else {
      for (const field of config.fields) if (!(field.key in value)) value[field.key] = field.kind === "switch" ? true : ""
      if (config.nextCode) {
        const response = await fetch(`/api/fuel/definitions?resource=${resource}&next-code=1`, { cache: "no-store" }).catch(() => null)
        if (response?.ok) value.code = String((await response.json()).code || "")
      }
      if (resource === "stations" && meta.branches.length === 1) value.branch_id = String(meta.branches[0].id)
      // محطة واحدة معرّفة ⇐ تُختار تلقائياً
      const activeStations = meta.stations.filter((station) => station.is_active !== false)
      if (config.fields.some((field) => field.options === "stations") && activeStations.length === 1) value.station_id = String(activeStations[0].id)
    }
    // مستودع العداد إجباري: فارغ ⇐ مستودع المحطة (عداد جديد أو قديم محفوظ بلا مستودع)
    if (resource === "counters" && !str(value.warehouse_id) && value.station_id) {
      const station = meta.stations.find((item) => Number(item.id) === Number(value.station_id))
      if (station?.warehouse_id) value.warehouse_id = String(station.warehouse_id)
    }
    initialRef.current = JSON.stringify(value)
    setFormError(""); setFormInfo(""); setForm(value)
  }
  const close = () => {
    if (dirty) { setPendingClose(() => () => setForm(null)); return }
    setPendingClose(null)
    setForm(null)
  }
  // صنف العداد: أصناف المحروقات المعرّفة للمحطة المختارة فقط (شاشة «أصناف المحروقات»)
  const fieldOptions = (field: Field) => (resource === "counters" && field.key === "product_id"
    ? meta.stationItems.filter((item) => form?.station_id && Number(item.station_id) === Number(form.station_id))
    : meta[field.options!] || [])
  const set = (patch: Record<string, any>) => setForm((current) => {
    if (!current) return current
    const next = { ...current, ...patch }
    // تغيير المحطة: صنف غير معرّف للمحطة الجديدة يُفرَّغ
    if (resource === "counters" && "station_id" in patch && next.product_id && !meta.stationItems.some((item) => Number(item.station_id) === Number(next.station_id) && Number(item.id) === Number(next.product_id))) next.product_id = ""
    // تغيير المحطة والمستودع فارغ ⇐ مستودع المحطة
    if (resource === "counters" && "station_id" in patch && !str(next.warehouse_id)) {
      const station = meta.stations.find((item) => Number(item.id) === Number(next.station_id))
      if (station?.warehouse_id) next.warehouse_id = String(station.warehouse_id)
    }
    // رقم العداد = رقم المضخة (4 خانات) + رقم المسدس (4 خانات)
    if (resource === "counters" && ("pump_no" in patch || "nozzle_no" in patch)) {
      next.code = counterCode(next.pump_no, next.nozzle_no)
    }
    return next
  })

  const save = async () => {
    if (!form) return
    const missing = config.fields.find((field) => field.required && !str(form[field.key]).trim())
    if (missing) { setFormError(tr("الحقل {0} مطلوب", missing.label)); return }
    setSaving(true); setFormError("")
    try {
      const body: Record<string, any> = { id: form.id }
      for (const field of config.fields) {
        const value = form[field.key]
        body[field.key] = field.kind === "switch" ? value === true : field.kind === "number" ? Number(value || 0) : ["select", "account"].includes(field.kind) ? (Number(value) || null) : value
      }
      const response = await fetch(`/api/fuel/definitions?resource=${resource}`, { method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر الحفظ")))
      const saved = await response.json().catch(() => null)
      initialRef.current = JSON.stringify(form)
      notice.success()
      // النافذة تبقى مفتوحة على السجل المحفوظ (للمتابعة بجديد/تنقل من شريط الأدوات)
      const savedId = Number(saved?.id || form.id) || 0
      const fresh = await load(true)
      notifyFuelChanged()
      const row = savedId ? fresh?.find((item) => Number(item.id) === savedId) : null
      if (row) await openForm(row)
      else if (savedId) { const value = { ...form, id: savedId }; initialRef.current = JSON.stringify(value); setForm(value) } // كل شاشات المحروقات المفتوحة (هذا التبويب وغيره) تُحدّث قوائمها
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : tr("تعذر الحفظ"))
      notice.failure(reason instanceof Error ? reason : tr("تعذر الحفظ"))
    } finally { setSaving(false) }
  }

  const remove = async (row: any) => {
    if (!(await confirmYesNo(tr("هل أنت متأكد من حذف {0}؟", config.summary(row))))) return
    const response = await fetch(`/api/fuel/definitions?resource=${resource}&id=${row.id}`, { method: "DELETE" })
    if (!response.ok) { const text = await errorText(response, tr("تعذر الحذف")); setError(text); notice.failure(text); return }
    notice.success()
    await load(true)
    notifyFuelChanged()
  }

  const cell = (column: Column, row: any) => {
    const value = row[column.key]
    if (column.format === "bool") return value === false
      ? <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-bold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200"><span className="h-1.5 w-1.5 rounded-full bg-rose-500" />{tr("موقوف")}</span>
      : <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />{tr("نشط")}</span>
    if (column.format === "money") return <span dir="ltr" className="font-mono tabular-nums">{money(value)}</span>
    if (column.format === "qty") return value === null || value === undefined ? <span className="text-muted-foreground">—</span> : <span dir="ltr" className="font-mono tabular-nums">{qty(value)}</span>
    if (column.format === "int") return <span className="font-mono tabular-nums">{Number(value || 0)}</span>
    return str(value) || <span className="text-muted-foreground">—</span>
  }

  const Icon = config.icon
  const readOnly = form ? (form.id ? !canUpdate : !canCreate) : true
  const cardColumns = config.columns.filter((column) => column.format !== "bool")

  // شريط الأدوات الموحّد في النافذة: تنقل بين السجلات الظاهرة، جديد، حذف (السؤال داخل النافذة — confirmYesNo يظهر خلف Radix)
  const currentIndex = form?.id ? filtered.findIndex((row) => Number(row.id) === Number(form.id)) : -1
  const guarded = (action: () => void) => { if (dirty) { setPendingClose(() => action); return } action() }
  const navigate = (direction: "first" | "previous" | "next" | "last") => {
    if (!filtered.length) return
    const index = direction === "first" ? 0 : direction === "last" ? filtered.length - 1
      : direction === "next" ? (currentIndex < 0 ? -1 : Math.min(filtered.length - 1, currentIndex + 1))
      : (currentIndex < 0 ? filtered.length - 1 : Math.max(0, currentIndex - 1))
    // سجل جديد = بعد الأخير: التالي لا شيء
    if (index < 0 || index === currentIndex) return
    guarded(() => void openForm(filtered[index]))
  }
  const [pendingDelete, setPendingDelete] = useState(false)
  const deleteCurrent = async () => {
    if (!form?.id) return
    setPendingDelete(false)
    const response = await fetch(`/api/fuel/definitions?resource=${resource}&id=${form.id}`, { method: "DELETE" })
    if (!response.ok) { const text = await errorText(response, tr("تعذر الحذف")); setFormError(text); notice.failure(text); return }
    notice.success()
    initialRef.current = ""
    setForm(null)
    await load(true)
    notifyFuelChanged()
  }

  const renderField = (field: Field) => {
    if (!form) return null
    const options = field.kind === "select" ? fieldOptions(field) : []
    const emptyCounterItems = resource === "counters" && field.key === "product_id" && !!form.station_id && options.length === 0
    return (
      <div key={field.key} className={`min-w-0 ${field.wide ? "sm:col-span-2" : ""}`}>
        {field.kind !== "account" && (
          <div className="mb-2 flex h-5 items-center justify-between gap-2">
            <Label className="text-sm font-medium">{field.label}{field.required && <span className="text-rose-600"> *</span>}</Label>
            {field.kind === "select" && !readOnly && (
              <button type="button" tabIndex={-1} onClick={() => void reloadMeta()} title={tr("تحديث القائمة")}
                className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground">
                <RefreshCw className={`h-3.5 w-3.5 ${metaLoading ? "animate-spin" : ""}`} />
              </button>
            )}
          </div>
        )}
        {field.kind === "text" && <Input value={form[field.key]} disabled={readOnly} readOnly={field.computed} tabIndex={field.computed ? -1 : undefined}
          inputMode={field.digits ? "numeric" : undefined} onBlur={field.digits ? () => void loadExistingCounter() : undefined} maxLength={field.digits} dir={field.digits || field.computed ? "ltr" : undefined}
          onChange={(event) => { if (field.computed) return; const value = field.digits ? event.target.value.replace(/\D/g, "").slice(0, field.digits) : event.target.value; set({ [field.key]: value }) }}
          className={`h-10 rounded-xl ${field.computed ? "border-dashed bg-muted/60 text-center font-mono text-base font-bold tracking-[0.3em]" : ""} ${field.digits ? "font-mono" : ""}`} />}
        {field.kind === "number" && <Input type="number" dir="ltr" step="any" value={form[field.key]} disabled={readOnly} onChange={(event) => set({ [field.key]: event.target.value })} className="h-10 rounded-xl font-mono tabular-nums" />}
        {field.kind === "textarea" && <Textarea value={form[field.key]} disabled={readOnly} onChange={(event) => set({ [field.key]: event.target.value })} rows={2} className="rounded-xl" />}
        {field.kind === "select" && (
          <SearchableSelect value={form[field.key] ? Number(form[field.key]) : null} disabled={readOnly}
            options={[...(field.optional ? [{ id: 0, label: tr("— بلا —") }] : []), ...options.map((option) => ({ id: Number(option.id), label: optionLabel(option) }))]}
            optionLabel="label" optionValue="id" placeholder={tr("اختر...")} searchPlaceholder={tr("بحث...")} emptyText={tr("لا توجد نتائج")}
            onChange={(value) => set({ [field.key]: value ? String(value) : "" })} />
        )}
        {field.kind === "account" && (
          <AutoCompleteAccount label={`${field.label}${field.required ? " *" : ""}`} value={form[field.key]} valueMode="id" disabled={readOnly}
            onValueChange={(value: string) => set({ [field.key]: value })} leafOnly showCostCenterButton={false} showCostCenterDialog={false}
            {...(field.accountTypes ? { requiredTypeValues: field.accountTypes, searchAllowedTypeValues: field.accountTypes } : {})} />
        )}
        {emptyCounterItems ? (
          <p className="flex flex-wrap items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {tr("لا توجد أصناف محروقات معرّفة لهذه المحطة.")}
            {field.link && <button type="button" onClick={() => openSection(field.link!)} className="underline underline-offset-2">{tr("أضف صنفاً")}</button>}
          </p>
        ) : field.hint && <p className="text-[11px] leading-relaxed text-muted-foreground">{field.hint}</p>}
      </div>
    )
  }

  const filterTabs: { key: StatusFilter; label: string }[] = [
    { key: "all", label: tr("الكل") }, { key: "active", label: tr("نشط") }, { key: "inactive", label: tr("موقوف") },
  ]

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      {notice.element}
      <VoucherListHero title={config.title} subtitle={config.subtitle} category={tr("نظام ادارة محطات الوقود")} icon={Icon} addLabel={config.addLabel}
        onNew={canCreate ? () => void openForm() : undefined}
        actions={<button type="button" onClick={() => { void load(); void reloadMeta() }} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />

      {/* شريط الأدوات: بحث + تصفية الحالة */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث...")} className="h-10 rounded-xl ps-9 pe-9" />
          {search && <button type="button" onClick={() => setSearch("")} className="absolute end-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted" aria-label={tr("مسح")}><X className="h-3.5 w-3.5" /></button>}
        </div>
        <div className="flex items-center gap-1 self-start rounded-xl border bg-muted/40 p-1 sm:self-auto">
          {filterTabs.map((tab) => (
            <button key={tab.key} type="button" onClick={() => setStatus(tab.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${status === tab.key ? "bg-background text-emerald-700 shadow-sm dark:text-emerald-300" : "text-muted-foreground hover:text-foreground"}`}>
              {tab.label}
              <span className={`rounded-full px-1.5 text-[10px] tabular-nums ${status === tab.key ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200" : "bg-muted"}`}>{counts[tab.key]}</span>
            </button>
          ))}
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}

      <div className="min-h-0 flex-1 overflow-auto">
        {loading && !rows.length ? (
          <div className="grid h-40 place-items-center text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : !filtered.length ? (
          <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed bg-card/50 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"><Icon className="h-6 w-6" /></span>
            <p className="text-sm text-muted-foreground">{rows.length ? tr("لا توجد نتائج") : tr("لا توجد بيانات")}</p>
            {!rows.length && canCreate && <Button size="sm" onClick={() => void openForm()} className="rounded-xl bg-gradient-to-l from-teal-600 to-emerald-600"><Plus className="me-1 h-4 w-4" />{config.addLabel}</Button>}
          </div>
        ) : (
          <>
            {/* الجوال والشاشات الصغيرة: بطاقات */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:hidden">
              {filtered.map((row) => (
                <article key={row.id} className="rounded-2xl border bg-card p-3 shadow-sm transition active:scale-[0.99]" onClick={() => void openForm(row)}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${isActive(row) ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}><Icon className="h-5 w-5" /></span>
                      <div className="min-w-0">
                        <h4 className="truncate text-sm font-bold">{config.cardTitle(row) || "—"}</h4>
                        <p className="truncate font-mono text-xs text-muted-foreground" dir="auto">{config.cardSubtitle(row)}</p>
                      </div>
                    </div>
                    {cell({ key: "is_active", label: "", format: "bool" }, row)}
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t pt-2.5 text-xs">
                    {cardColumns.map((column) => (
                      <div key={column.key} className="min-w-0">
                        <dt className="text-[10px] font-semibold uppercase text-muted-foreground">{column.label}</dt>
                        <dd className="truncate font-medium">{cell(column, row)}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-2.5 flex justify-end gap-1 border-t pt-2" onClick={(event) => event.stopPropagation()}>
                    <Button size="sm" variant="ghost" className="h-8 rounded-lg" onClick={() => void openForm(row)}><Edit className="me-1 h-3.5 w-3.5" />{tr("تعديل")}</Button>
                    {canDelete && <Button size="sm" variant="ghost" className="h-8 rounded-lg text-rose-600 hover:text-rose-700" onClick={() => void remove(row)}><Trash2 className="me-1 h-3.5 w-3.5" />{tr("حذف")}</Button>}
                  </div>
                </article>
              ))}
            </div>

            {/* الشاشات الكبيرة: جدول */}
            <div className="hidden overflow-hidden rounded-2xl border bg-card shadow-sm lg:block">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-muted/70 backdrop-blur">
                  <tr>{config.columns.map((column) => <th key={column.key} className="whitespace-nowrap px-4 py-3 text-start text-xs font-bold text-muted-foreground">{column.label}</th>)}<th className="w-24 px-3 py-3" /></tr>
                </thead>
                <tbody className="divide-y">
                  {filtered.map((row) => (
                    <tr key={row.id} className="group cursor-pointer transition hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20" onDoubleClick={() => void openForm(row)}>
                      {config.columns.map((column) => <td key={column.key} className="whitespace-nowrap px-4 py-2.5">{cell(column, row)}</td>)}
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1 opacity-60 transition group-hover:opacity-100">
                          <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg" onClick={() => void openForm(row)} title={tr("تعديل")}><Edit className="h-4 w-4" /></Button>
                          {canDelete && <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg text-rose-600" onClick={() => void remove(row)} title={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <Dialog open={form !== null} onOpenChange={(open) => { if (!open) close() }}>
        {/* تصميم 2026-12-08: أعرض وأقصر — شريط الأدوات الموحّد بدل الرأس وأزرار الحفظ/الإغلاق، والأقسام عمودان */}
        <DialogContent ref={dialogRef} style={dialogMaxHeight ? { maxHeight: `min(calc(100% - 1.5rem), ${dialogMaxHeight}px)` } : undefined} className="flex max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-6xl flex-col gap-0 overflow-hidden rounded-2xl p-0" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {/* شريط الأدوات ملاصق لأعلى النافذة وزر الإغلاق فوقه في زاويته (كسند القبض — globals.css universal-dialog-close) */}
              <UniversalToolbar
                currentRecord={currentIndex >= 0 ? currentIndex + 1 : filtered.length + 1}
                totalRecords={filtered.length}
                isNewRecord={!form?.id}
                onNew={canCreate ? () => guarded(() => void openForm()) : undefined}
                onSave={() => void save()}
                onDelete={() => { setPendingClose(null); setPendingDelete(true) }}
                onFirst={() => navigate("first")} onPrevious={() => navigate("previous")} onNext={() => navigate("next")} onLast={() => navigate("last")}
                isSaving={saving}
                canSave={!saving && !readOnly}
                canDelete={Boolean(form?.id) && canDelete}
                isFirstRecord={currentIndex === 0}
                isLastRecord={currentIndex < 0 || currentIndex === filtered.length - 1}
              />
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 pt-2 sm:px-4 sm:pb-4">
          <DialogTitle className="flex min-w-0 items-center gap-2 px-1 text-base">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-emerald-600 text-white"><Icon className="h-4 w-4" /></span>
            <span className="truncate">{form?.id ? tr("تعديل") : config.addLabel}</span>
            {form?.id && <span className="truncate text-xs font-normal text-muted-foreground">— {config.summary(rows.find((row) => Number(row.id) === Number(form.id)) || form)}</span>}
          </DialogTitle>
          <FormErrorMessages error={formError} />
          {pendingDelete && (
            <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100">
              <span>{tr("هل أنت متأكد من حذف {0}؟", config.summary(rows.find((row) => Number(row.id) === Number(form?.id)) || form || {}))}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setPendingDelete(false)}>{tr("رجوع")}</Button>
                <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => void deleteCurrent()}>{tr("حذف")}</Button>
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
          {form && (
            <div className="min-h-0 flex-1 overflow-y-auto px-0.5" onKeyDown={(event) => enterAsTab(event)}>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {config.groups.map((group) => {
                  const fields = config.fields.filter((field) => field.kind !== "switch" && (field.group || config.groups[0].key) === group.key)
                  if (!fields.length) return null
                  const GroupIcon = group.icon
                  return (
                    <FormSection key={group.key} icon={<GroupIcon className="h-4 w-4" />} title={group.title}>
                      <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">{fields.map(renderField)}</div>
                    </FormSection>
                  )
                })}
                {config.fields.some((field) => field.kind === "switch") && (
                  <FormSection icon={<Settings2 className="h-4 w-4" />} title={tr("الخيارات")}>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {config.fields.filter((field) => field.kind === "switch").map((field) => (
                        <SwitchRow key={field.key} checked={form[field.key] === true} disabled={readOnly} onChange={(value) => set({ [field.key]: value })} title={field.label} />
                      ))}
                    </div>
                  </FormSection>
                )}
              </div>
              {formInfo && <p role="status" className="mt-3 rounded-xl bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">{formInfo}</p>}
            </div>
          )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export const FuelStations = () => <FuelDefinitions resource="stations" />
export const FuelItems = () => <FuelDefinitions resource="items" />
export const FuelCounters = () => <FuelDefinitions resource="counters" />
export const FuelCustomerCars = () => <FuelDefinitions resource="cars" />
