"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Car, Droplets, Edit, Fuel, Gauge, Loader2, RefreshCw, Search, Settings2, Trash2, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { SearchableSelect } from "@/components/common/searchable-select"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import type { TransactionFamily } from "@/lib/transaction-permission-definitions"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { useFuelNotice, errorText, FormSection, money, optionLabel, qty, SwitchRow, useFuelMeta, type FuelMeta } from "./fuel-shared"

// ملفات نظام ادارة محطات الوقود: شاشة واحدة بإعدادات لكل ملف (المحطات / أصناف المحروقات / العدادات / سيارات الزبائن)
type Resource = "stations" | "items" | "counters" | "cars"
type Field = {
  key: string; label: string; kind: "text" | "number" | "select" | "account" | "switch" | "textarea"
  options?: keyof FuelMeta; required?: boolean; hint?: string; accountTypes?: number[]; wide?: boolean; optional?: boolean
  /** أرقام فقط بحد أقصى digits خانات */
  digits?: number
  /** محسوب تلقائياً — للعرض فقط */
  computed?: boolean
}
type Column = { key: string; label: string; format?: "money" | "qty" | "bool" | "int" }
type Config = {
  family: TransactionFamily; title: string; subtitle: string; icon: LucideIcon; addLabel: string; nextCode?: boolean
  fields: Field[]; columns: Column[]; defaults: Record<string, any>; summary: (row: any) => string
}

const CONFIG: Record<Resource, Config> = {
  stations: {
    family: "fuel_station", title: tr("المحطات"), icon: Fuel, addLabel: tr("إضافة محطة"), nextCode: true,
    subtitle: tr("تعريف محطات الوقود: الفرع والمستودع (الخزانات) وحساب الصندوق ودفتر الفواتير ومركز التكلفة"),
    fields: [
      { key: "code", label: tr("رقم المحطة"), kind: "text", required: true },
      { key: "name", label: tr("اسم المحطة"), kind: "text", required: true },
      { key: "name_en", label: tr("الاسم بالانجليزي"), kind: "text" },
      { key: "branch_id", label: tr("الفرع"), kind: "select", options: "branches", required: true },
      { key: "warehouse_id", label: tr("المستودع (الخزانات)"), kind: "select", options: "warehouses", required: true },
      { key: "sales_book_id", label: tr("دفتر فواتير المبيعات"), kind: "select", options: "books", hint: tr("مطلوب للترحيل وإصدار الفواتير") },
      { key: "cash_account_id", label: tr("حساب الصندوق"), kind: "account", hint: tr("حساب الفاتورة النقدية للمحطة") },
      { key: "tax_account_id", label: tr("حساب الضريبة"), kind: "account" },
      { key: "cost_center_id", label: tr("مركز التكلفة"), kind: "select", options: "costCenters", optional: true },
      { key: "manager", label: tr("المسؤول عن المحطة"), kind: "text" },
      { key: "phone", label: tr("الهاتف"), kind: "text" },
      { key: "fax", label: tr("الفاكس"), kind: "text" },
      { key: "address", label: tr("العنوان"), kind: "text", wide: true },
      { key: "note", label: tr("ملاحظات"), kind: "textarea", wide: true },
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
  },
  items: {
    family: "fuel_item", title: tr("أصناف المحروقات"), icon: Droplets, addLabel: tr("إضافة صنف"),
    subtitle: tr("أصناف الوقود في كل محطة (بنزين، سولار، زيوت...) وسعر البيع الافتراضي للقراءات والمبيعات"),
    fields: [
      { key: "station_id", label: tr("المحطة"), kind: "select", options: "stations", required: true },
      { key: "product_id", label: tr("الصنف"), kind: "select", options: "products", required: true },
      { key: "price", label: tr("سعر البيع"), kind: "number", required: true },
      { key: "is_active", label: tr("نشط"), kind: "switch" },
    ],
    columns: [
      { key: "station_name", label: tr("المحطة") }, { key: "product_code", label: tr("رمز الصنف") }, { key: "product_name", label: tr("الصنف") },
      { key: "unit_name", label: tr("الوحدة") }, { key: "price", label: tr("السعر"), format: "money" }, { key: "is_active", label: tr("نشط"), format: "bool" },
    ],
    defaults: { is_active: true, price: "0" },
    summary: (row) => `${row.product_name} — ${row.station_name}`,
  },
  counters: {
    family: "fuel_counter", title: tr("العدادات"), icon: Gauge, addLabel: tr("إضافة عداد"),
    subtitle: tr("عدادات المضخات: المحطة والصنف والمستودع، الحد الأعلى (لقلب العداد) وقراءة أول المدة"),
    fields: [
      { key: "pump_no", label: tr("رقم المضخة"), kind: "text", required: true, digits: 4, hint: tr("أرقام فقط — 4 خانات كحد أقصى") },
      { key: "nozzle_no", label: tr("رقم المسدس"), kind: "text", required: true, digits: 4, hint: tr("أرقام فقط — 4 خانات كحد أقصى") },
      { key: "code", label: tr("رقم العداد"), kind: "text", required: true, computed: true, hint: tr("تلقائي: رقم المضخة (4 خانات) + رقم المسدس (4 خانات)، مثل 00010001") },
      { key: "station_id", label: tr("المحطة"), kind: "select", options: "stations", required: true },
      { key: "product_id", label: tr("الصنف"), kind: "select", options: "products", required: true, hint: tr("أصناف المحروقات المعرّفة للمحطة — عرّفها من «أصناف المحروقات»") },
      { key: "warehouse_id", label: tr("المستودع"), kind: "select", options: "warehouses", optional: true, hint: tr("فارغ = مستودع المحطة") },
      { key: "max_reading", label: tr("الحد الأعلى للعداد"), kind: "number", hint: tr("عند الوصول له يبدأ العداد من الصفر (قلب العداد)") },
      { key: "opening_reading", label: tr("قراءة أول المدة"), kind: "number", hint: tr("القراءة السابقة لأول قراءة") },
      { key: "sort_order", label: tr("الترتيب"), kind: "number" },
      { key: "is_active", label: tr("نشط"), kind: "switch" },
    ],
    columns: [
      { key: "code", label: tr("الرقم") }, { key: "name", label: tr("العداد") }, { key: "station_name", label: tr("المحطة") }, { key: "product_name", label: tr("الصنف") },
      { key: "warehouse_name", label: tr("المستودع") }, { key: "pump_no", label: tr("المضخة") }, { key: "nozzle_no", label: tr("المسدس") },
      { key: "max_reading", label: tr("الحد الأعلى"), format: "qty" }, { key: "last_reading", label: tr("آخر قراءة"), format: "qty" }, { key: "is_active", label: tr("نشط"), format: "bool" },
    ],
    defaults: { is_active: true, max_reading: "0", opening_reading: "0", sort_order: "0" },
    summary: (row) => `${row.code} - ${row.name}`,
  },
  cars: {
    family: "fuel_customer_car", title: tr("سيارات الزبائن"), icon: Car, addLabel: tr("إضافة سيارة"),
    subtitle: tr("سيارات زبائن الذمم: رقم السيارة ونوعها والسائق والصنف المعتاد — تُختار في مبيعات الذمم"),
    fields: [
      { key: "account_id", label: tr("الزبون"), kind: "account", required: true, accountTypes: [2, 3, 5] },
      { key: "car_no", label: tr("رقم السيارة"), kind: "text", required: true },
      { key: "car_type", label: tr("نوع السيارة"), kind: "text" },
      { key: "driver", label: tr("السائق"), kind: "text" },
      { key: "product_id", label: tr("الصنف المعتاد"), kind: "select", options: "products", optional: true },
      { key: "note", label: tr("ملاحظات"), kind: "textarea", wide: true },
      { key: "is_active", label: tr("نشطة"), kind: "switch" },
    ],
    columns: [
      { key: "account_code", label: tr("رقم الزبون") }, { key: "account_name", label: tr("الزبون") }, { key: "car_no", label: tr("رقم السيارة") },
      { key: "car_type", label: tr("النوع") }, { key: "driver", label: tr("السائق") }, { key: "product_name", label: tr("الصنف") }, { key: "is_active", label: tr("نشطة"), format: "bool" },
    ],
    defaults: { is_active: true },
    summary: (row) => `${row.car_no} — ${row.account_name}`,
  },
}

/** رقم العداد التلقائي: المضخة 4 خانات + المسدس 4 خانات (المضخة 1 والمسدس 1 ⇐ 00010001) */
const counterCode = (pump: unknown, nozzle: unknown) => {
  const part = (value: unknown) => { const text = String(value ?? "").trim(); return text ? text.padStart(4, "0").slice(-4) : "" }
  return part(pump) && part(nozzle) ? part(pump) + part(nozzle) : ""
}
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))

function FuelDefinitions({ resource }: { resource: Resource }) {
  const config = CONFIG[resource]
  const can = useTransactionPermission()
  const canCreate = can(config.family, "create", true), canUpdate = can(config.family, "update", true), canDelete = can(config.family, "delete", true)
  const { meta, reload: reloadMeta } = useFuelMeta()
  const [rows, setRows] = useState<any[]>([])
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [form, setForm] = useState<Record<string, any> | null>(null)
  const [formError, setFormError] = useState("")
  const [formInfo, setFormInfo] = useState("")
  const [saving, setSaving] = useState(false)
  const initialRef = useRef("")
  const notice = useFuelNotice()
  // إغلاق بتغييرات غير محفوظة: يُسأل داخل النافذة (لا confirmYesNo — يظهر خلف نافذة Radix ولا يُضغط)
  const [pendingClose, setPendingClose] = useState<null | (() => void)>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch(`/api/fuel/definitions?resource=${resource}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر التحميل")))
      setRows(await response.json())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر التحميل"))
    } finally { setLoading(false) }
  }, [resource])
  useEffect(() => { void load() }, [load])

  const filtered = useMemo(() => {
    const term = normalizeArabicSearch(search).trim()
    if (!term) return rows
    return rows.filter((row) => config.columns.some((column) => normalizeArabicSearch(str(row[column.key])).includes(term)))
  }, [rows, search, config])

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
    // رقم العداد = رقم المضخة (4 خانات) + رقم المسدس (4 خانات): يتبعهما ما دام المستخدم لم يكتبه يدوياً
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
      initialRef.current = JSON.stringify(form)
      notice.success()
      setForm(null)
      await load()
      if (resource === "stations" || resource === "counters") void reloadMeta()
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
    await load()
  }

  const cell = (column: Column, row: any) => {
    const value = row[column.key]
    if (column.format === "bool") return value === false ? <Badge variant="outline" className="text-rose-600">{tr("موقوف")}</Badge> : <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100">{tr("نعم")}</Badge>
    if (column.format === "money") return <span dir="ltr" className="font-mono">{money(value)}</span>
    if (column.format === "qty") return value === null || value === undefined ? "—" : <span dir="ltr" className="font-mono">{qty(value)}</span>
    if (column.format === "int") return <span className="font-mono">{Number(value || 0)}</span>
    return str(value) || "—"
  }

  const Icon = config.icon
  const readOnly = form ? (form.id ? !canUpdate : !canCreate) : true

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-4 p-3 sm:p-4">
      {notice.element}
      <VoucherListHero title={config.title} subtitle={config.subtitle} category={tr("نظام ادارة محطات الوقود")} icon={Icon} addLabel={config.addLabel}
        onNew={canCreate ? () => void openForm() : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</button>} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث...")} className="rounded-xl ps-9" />
        </div>
        <span className="text-sm text-muted-foreground">{tr("العدد")}: {filtered.length}</span>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}

      <div className="min-h-0 flex-1 overflow-auto rounded-2xl border bg-card shadow-sm">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
            <tr>{config.columns.map((column) => <th key={column.key} className="whitespace-nowrap px-3 py-2.5 text-start font-bold">{column.label}</th>)}<th className="w-24 px-3 py-2.5" /></tr>
          </thead>
          <tbody>
            {loading && !rows.length ? (
              <tr><td colSpan={config.columns.length + 1} className="py-10 text-center text-muted-foreground"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
            ) : !filtered.length ? (
              <tr><td colSpan={config.columns.length + 1} className="py-10 text-center text-muted-foreground">{tr("لا توجد بيانات")}</td></tr>
            ) : filtered.map((row) => (
              <tr key={row.id} className="border-t transition hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20" onDoubleClick={() => void openForm(row)}>
                {config.columns.map((column) => <td key={column.key} className="whitespace-nowrap px-3 py-2">{cell(column, row)}</td>)}
                <td className="px-3 py-2">
                  <div className="flex justify-end gap-1">
                    <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => void openForm(row)} title={tr("تعديل")}><Edit className="h-4 w-4" /></Button>
                    {canDelete && <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" onClick={() => void remove(row)} title={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={form !== null} onOpenChange={(open) => { if (!open) close() }}>
        <DialogContent className="flex max-h-[calc(100vh-2rem)] max-w-3xl flex-col overflow-hidden" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogHeader><DialogTitle className="flex items-center gap-2"><Icon className="h-5 w-5 text-emerald-600" />{form?.id ? tr("تعديل") : config.addLabel}</DialogTitle></DialogHeader>
          {form && (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1">
              <FormSection icon={<Settings2 className="h-4 w-4" />} title={config.title}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {config.fields.filter((field) => field.kind !== "switch").map((field) => (
                    <div key={field.key} className={`space-y-1.5 ${field.wide ? "sm:col-span-2" : ""}`}>
                      {field.kind !== "account" && <Label>{field.label}{field.required && <span className="text-rose-600"> *</span>}</Label>}
                      {field.kind === "text" && <Input value={form[field.key]} disabled={readOnly} readOnly={field.computed} tabIndex={field.computed ? -1 : undefined}
                        inputMode={field.digits ? "numeric" : undefined} onBlur={field.digits ? () => void loadExistingCounter() : undefined} maxLength={field.digits} dir={field.digits || field.computed ? "ltr" : undefined}
                        onChange={(event) => { if (field.computed) return; const value = field.digits ? event.target.value.replace(/\D/g, "").slice(0, field.digits) : event.target.value; set({ [field.key]: value }) }}
                        className={`rounded-xl ${field.computed ? "bg-muted font-mono font-bold tracking-widest" : ""} ${field.digits ? "font-mono" : ""}`} />}
                      {field.kind === "number" && <Input type="number" dir="ltr" step="any" value={form[field.key]} disabled={readOnly} onChange={(event) => set({ [field.key]: event.target.value })} className="rounded-xl" />}
                      {field.kind === "textarea" && <Textarea value={form[field.key]} disabled={readOnly} onChange={(event) => set({ [field.key]: event.target.value })} rows={2} />}
                      {field.kind === "select" && (
                        <SearchableSelect value={form[field.key] ? Number(form[field.key]) : null} disabled={readOnly}
                          options={[...(field.optional ? [{ id: 0, label: tr("— بلا —") }] : []), ...fieldOptions(field).map((option) => ({ id: Number(option.id), label: optionLabel(option) }))]}
                          optionLabel="label" optionValue="id" placeholder={tr("اختر...")} searchPlaceholder={tr("بحث...")} emptyText={tr("لا توجد نتائج")}
                          onChange={(value) => set({ [field.key]: value ? String(value) : "" })} />
                      )}
                      {field.kind === "account" && (
                        <AutoCompleteAccount label={`${field.label}${field.required ? " *" : ""}`} value={form[field.key]} valueMode="id" disabled={readOnly}
                          onValueChange={(value: string) => set({ [field.key]: value })} leafOnly showCostCenterButton={false} showCostCenterDialog={false}
                          {...(field.accountTypes ? { requiredTypeValues: field.accountTypes, searchAllowedTypeValues: field.accountTypes } : {})} />
                      )}
                      {field.hint && <p className="text-[11px] text-muted-foreground">{field.hint}</p>}
                    </div>
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {config.fields.filter((field) => field.kind === "switch").map((field) => (
                    <SwitchRow key={field.key} checked={form[field.key] === true} disabled={readOnly} onChange={(value) => set({ [field.key]: value })} title={field.label} />
                  ))}
                </div>
              </FormSection>
              {formInfo && <p role="status" className="rounded-xl bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">{formInfo}</p>}
              {formError && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{formError}</p>}
            </div>
          )}
          {pendingClose && (
            <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              <span>{tr("توجد تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟")}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setPendingClose(null)}>{tr("رجوع")}</Button>
                <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => { const action = pendingClose; setPendingClose(null); action() }}>{tr("إغلاق دون حفظ")}</Button>
              </span>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => close()}>{tr("إغلاق")}</Button>
            {!readOnly && <Button onClick={() => void save()} disabled={saving} className="bg-gradient-to-l from-teal-600 to-emerald-600">{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{tr("حفظ")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export const FuelStations = () => <FuelDefinitions resource="stations" />
export const FuelItems = () => <FuelDefinitions resource="items" />
export const FuelCounters = () => <FuelDefinitions resource="counters" />
export const FuelCustomerCars = () => <FuelDefinitions resource="cars" />
