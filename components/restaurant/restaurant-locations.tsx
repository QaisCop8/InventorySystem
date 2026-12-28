"use client"

import { itemGroupingMode } from "@/lib/print-grouping"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { CreditCard, Edit, LayoutGrid, Users, Loader2, Mail, MapPin, Package, Plus, Printer, RefreshCw, Save, Search, StickyNote, Store, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import Messages from "@/components/common/Messages"
import { PosReceiptSettingsButton } from "@/components/pos/pos-receipt-settings-dialog"
import { LocationQrButton } from "@/components/restaurant/location-qr-button"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useFileAccess } from "@/components/auth/use-file-access"
import { useAuth } from "@/components/auth/auth-context"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { LicenseUsageStrip, useCompanyLicense, useLicenseRequestDialog } from "@/components/settings/license-limit"

type Location = Record<string, any> & {
  id: number; code: string; name: string; branch_id: number; branch_name?: string; status: number; tables_count?: number
  warehouse_name?: string | null; currency_code?: string | null; price_category_name?: string | null; takeaway_price_category_name?: string | null; takeaway_price_category_id?: number | null; sales_book_name?: string | null
}
type Option = { id: number; name: string; code?: string }
type Options = { branches: Option[]; warehouses: Option[]; currencies: Option[]; books: Option[]; priceCategories: Option[]; services: Option[]; users: { user_id: string; name: string }[] }
const ACCOUNT_FIELDS = [
  ["cash_account_id", "حساب الصندوق"], ["walk_in_account_id", "الحساب النقدي (العميل النقدي)"], ["card_account_id", "حساب البطاقات"],
  ["cheque_account_id", "حساب الشيكات"], ["tax_account_id", "حساب الضريبة"],
] as const
const PRINT_MODES = [{ id: "0", name: "عدم الطباعة" }, { id: "1", name: "طباعة فاتورة كاملة" }, { id: "2", name: "طباعة فاتورة QR" }]

type Form = {
  id: number; code: string; name: string; branch_id: string; warehouse_id: string; currency_id: string; price_category_id: string; takeaway_price_category_id: string; sales_book_id: string
  cash_account_id: string; walk_in_account_id: string; card_account_id: string; cheque_account_id: string; tax_account_id: string
  max_discount_percent: string; invoice_print_mode: string; item_grouping_mode: string; print_by_item_group: boolean; kitchen_print_confirm: boolean; related_on_demand: boolean; auto_production: boolean; takeaway_only: boolean; takeaway_skip_customer_info: boolean; takeaway_direct_pay: boolean; guest_ordering: boolean; sort_order: string; color: string; notes: string; active: boolean
  admin_email: string; manager_email: string
  // خدمة الطاولات: "" = بدون خدمة
  table_service_id: string
  extras_service_id: string
  // رمز PIN جديد (فارغ = إبقاء المحفوظ)، هل يوجد رمز محفوظ، وحذفه
  admin_pin: string; manager_pin: string; has_admin_pin: boolean; has_manager_pin: boolean; clear_admin_pin: boolean; clear_manager_pin: boolean
  // المستخدمون المسموحون (فارغ = كل مستخدمي الفرع) — كمستخدمي نقاط البيع
  users: string[]
}
const str = (value: unknown) => (value == null || value === "" ? "" : String(value))
const emptyForm = (branchId: number | null, code = ""): Form => ({
  id: 0, code, name: "", branch_id: str(branchId), warehouse_id: "", currency_id: "", price_category_id: "", takeaway_price_category_id: "", sales_book_id: "",
  cash_account_id: "", walk_in_account_id: "", card_account_id: "", cheque_account_id: "", tax_account_id: "",
  max_discount_percent: "100", invoice_print_mode: "1", item_grouping_mode: "on_entry", print_by_item_group: true, kitchen_print_confirm: false, related_on_demand: false, auto_production: false, takeaway_only: false, takeaway_skip_customer_info: false, takeaway_direct_pay: false, guest_ordering: false, sort_order: "0", color: "#0f766e", notes: "", active: true,
  table_service_id: "",
  extras_service_id: "",
  admin_email: "", manager_email: "", admin_pin: "", manager_pin: "", has_admin_pin: false, has_manager_pin: false, clear_admin_pin: false, clear_manager_pin: false,
  users: [],
})
const toForm = (row: Location): Form => ({
  id: row.id, code: row.code, name: row.name, branch_id: str(row.branch_id), warehouse_id: str(row.warehouse_id), currency_id: str(row.currency_id),
  price_category_id: str(row.price_category_id), takeaway_price_category_id: str(row.takeaway_price_category_id), sales_book_id: str(row.sales_book_id), cash_account_id: str(row.cash_account_id),
  walk_in_account_id: str(row.walk_in_account_id), card_account_id: str(row.card_account_id), cheque_account_id: str(row.cheque_account_id),
  tax_account_id: str(row.tax_account_id), max_discount_percent: str(row.max_discount_percent ?? 100), invoice_print_mode: str(row.invoice_print_mode ?? 1), item_grouping_mode: itemGroupingMode((row as any).item_grouping_mode),
  print_by_item_group: row.print_by_item_group !== false, kitchen_print_confirm: row.kitchen_print_confirm === true, related_on_demand: (row as any).related_on_demand === true, auto_production: (row as any).auto_production === true, takeaway_only: (row as any).takeaway_only === true, takeaway_skip_customer_info: (row as any).takeaway_skip_customer_info === true, takeaway_direct_pay: (row as any).takeaway_direct_pay === true, guest_ordering: (row as any).guest_ordering === true, sort_order: str(row.sort_order ?? 0), color: row.color || "#0f766e", notes: row.notes || "",
  active: Number(row.status) !== 2,
  admin_email: row.admin_email || "", manager_email: row.manager_email || "", table_service_id: str(row.table_service_id), extras_service_id: str((row as any).extras_service_id),
  admin_pin: "", manager_pin: "", has_admin_pin: row.has_admin_pin === true, has_manager_pin: row.has_manager_pin === true, clear_admin_pin: false, clear_manager_pin: false,
  users: Array.isArray(row.users) ? row.users.map(String) : [],
})
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)

function OptionSelect({ value, onChange, options, placeholder, disabled, clearLabel }: { value: string; onChange: (value: string) => void; options: Option[]; placeholder: string; disabled?: boolean; clearLabel?: string }) {
  return (
    <Select value={value || (clearLabel ? "0" : undefined)} disabled={disabled} onValueChange={(next) => onChange(next === "0" ? "" : next)}>
      <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>{clearLabel && <SelectItem value="0">{clearLabel}</SelectItem>}{options.map((option) => <SelectItem key={option.id} value={String(option.id)}>{option.code ? `${option.code} — ` : ""}{option.name}</SelectItem>)}</SelectContent>
    </Select>
  )
}

function FormSection({ icon, title, hint, children }: { icon: ReactNode; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-3 shadow-sm sm:p-4">
      <h3 className="flex items-center gap-2 text-sm font-bold">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">{icon}</span>
        {title}
      </h3>
      {hint ? <p className="mb-3 mt-1 text-xs text-muted-foreground">{hint}</p> : <div className="mb-3" />}
      {children}
    </section>
  )
}

function SwitchRow({ checked, disabled, onChange, title, hint }: { checked: boolean; disabled?: boolean; onChange: (value: boolean) => void; title: string; hint?: string }) {
  return (
    <label className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition ${checked ? "border-emerald-300 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30" : "bg-background"}`}>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  )
}

// Enter كـTab داخل نموذج الموقع: حقول الإدخال + قوائم الاختيار (Radix Select) + المفاتيح، والأخير ⇐ زر الحفظ
const NAV_SELECTOR = 'input:not([disabled]):not([readonly]):not([type="hidden"]), button[role="combobox"]:not([disabled]), button[role="switch"]:not([disabled]), textarea:not([disabled])'

export default function RestaurantLocations() {
  const can = useFileAccess("restaurant-locations")
  const canView = can("view"), canCreate = can("create"), canUpdate = can("update"), canDelete = can("delete")
  const { activeBranchId } = useAuth()
  const [rows, setRows] = useState<Location[]>([])
  const [options, setOptions] = useState<Options>({ branches: [], warehouses: [], currencies: [], books: [], priceCategories: [], services: [], users: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [branchFilter, setBranchFilter] = useState("all")
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<Form>(emptyForm(null))
  const [formError, setFormError] = useState("")
  // رسائل التحقق والحفظ أعلى النموذج (مكوّن Messages كباقي شاشات التعريف) مع التمرير للأعلى لتظهر
  const messagesRef = useRef<any>(null)
  useEffect(() => {
    messagesRef.current?.clear?.()
    if (!formError) return
    messagesRef.current?.show?.([{ severity: "error", summary: "", detail: formError, sticky: true }])
    formBodyRef.current?.scrollTo({ top: 0, behavior: "smooth" })
  }, [formError])
  const [saving, setSaving] = useState(false)
  const initialRef = useRef("")
  const nextCodeRef = useRef("")
  const formBodyRef = useRef<HTMLDivElement | null>(null)
  const saveButtonRef = useRef<HTMLButtonElement | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [listRes, optionsRes] = await Promise.all([
        canView ? fetch("/api/restaurant/locations", { cache: "no-store" }) : Promise.resolve(null),
        fetch("/api/restaurant/locations?options=1", { cache: "no-store" }),
      ])
      if (listRes) {
        if (!listRes.ok) throw new Error(await errorText(listRes, tr("تعذر تحميل المواقع")))
        setRows(await listRes.json())
      }
      if (optionsRes.ok) {
        const data = await optionsRes.json()
        const map = (list: any[], name = "name") => (list || []).map((row: any) => ({ id: Number(row.id), name: String(row[name] ?? row.name ?? ""), code: row.code ? String(row.code) : undefined }))
        setOptions({
          branches: map(data.branches, "branch_name"), warehouses: map(data.warehouses), currencies: map(data.currencies),
          books: map(data.books), priceCategories: map(data.priceCategories), services: map(data.services),
          users: (data.users || []).map((row: any) => ({ user_id: String(row.user_id), name: String(row.name ?? row.user_id) })),
        })
        nextCodeRef.current = String(data.next_code || "")
      } else {
        setError(await errorText(optionsRes, tr("تعذر تحميل بيانات الشاشة")))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("تعذر تحميل المواقع"))
    } finally {
      setLoading(false)
    }
  }, [canView])

  useEffect(() => { void load() }, [load])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return rows.filter((row) =>
      (branchFilter === "all" || String(row.branch_id) === branchFilter) &&
      (!term || row.name.toLowerCase().includes(term) || row.code.toLowerCase().includes(term)))
  }, [rows, search, branchFilter])

  const dirty = open && JSON.stringify(form) !== initialRef.current
  useNavigationGuard(() => dirty, (continueNavigation) => {
    void confirmYesNo(tr("توجد تغييرات غير محفوظة على الموقع. هل تريد المتابعة دون حفظ؟")).then((ok) => { if (ok) { setOpen(false); continueNavigation() } })
  })

  const openForm = (value: Form) => { setForm(value); initialRef.current = JSON.stringify(value); setFormError(""); setOpen(true) }
  const closeForm = async () => {
    if (dirty && !(await confirmYesNo(tr("توجد تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟")))) return
    setOpen(false)
  }
  const set = (patch: Partial<Form>) => setForm((current) => ({ ...current, ...patch }))

  // ترخيص الشركة: عدد مواقع المطاعم — عند بلوغ الحد تُفتح نافذة طلب الزيادة/الدفع بدل نموذج الإضافة
  const { license, reload: reloadLicense } = useCompanyLicense()
  const licenseRequest = useLicenseRequestDialog(() => void reloadLicense())
  const addLocation = () => {
    if (license && license.usage.restaurant_locations >= license.limits.restaurant_locations) {
      licenseRequest.open("restaurant_locations", `تم الوصول للحد المرخّص من مواقع المطاعم (${license.usage.restaurant_locations} من ${license.limits.restaurant_locations}).`, license.pending.some((request) => request.resource === "restaurant_locations"))
      return
    }
    openForm(emptyForm(activeBranchId, nextCodeRef.current))
  }

  const save = async () => {
    const required: [string, string][] = [[form.name.trim(), "اسم الموقع"], [form.branch_id, "الفرع"], [form.warehouse_id, "المستودع"], [form.currency_id, "العملة"], [form.price_category_id, "فئة السعر للطاولات"], [form.sales_book_id, "دفتر فواتير البيع"]]
    const missing = required.filter(([value]) => !value).map(([, label]) => label)
    if (missing.length) { setFormError(tr("الحقول المطلوبة: {0}", missing.join("، "))); return }
    setSaving(true); setFormError("")
    try {
      const response = await fetch("/api/restaurant/locations", {
        method: form.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form, id: form.id || undefined,
          branch_id: Number(form.branch_id), warehouse_id: Number(form.warehouse_id), currency_id: Number(form.currency_id),
          price_category_id: Number(form.price_category_id), takeaway_price_category_id: Number(form.takeaway_price_category_id) || null, sales_book_id: Number(form.sales_book_id), table_service_id: Number(form.table_service_id) || null, extras_service_id: Number(form.extras_service_id) || null,
          ...Object.fromEntries(ACCOUNT_FIELDS.map(([key]) => [key, Number(form[key]) || null])),
          max_discount_percent: Number(form.max_discount_percent), invoice_print_mode: Number(form.invoice_print_mode),
          sort_order: Number(form.sort_order) || 0, status: form.active ? 1 : 2,
        }),
      })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ الموقع")))
      initialRef.current = JSON.stringify(form)
      setOpen(false)
      // شاشة المطعم (هذا التبويب أو غيره) تعيد تحميل إعدادات الموقع فوراً
      try { window.dispatchEvent(new Event("restaurant-settings-changed")); localStorage.setItem("restaurant-settings-changed", String(Date.now())) } catch { /* بلا تخزين */ }
      await load()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر حفظ الموقع"))
    } finally {
      setSaving(false)
    }
  }

  const saveRef = useRef(save)
  saveRef.current = save

  const remove = async (row: Location) => {
    if (!(await confirmYesNo(tr("حذف الموقع \"{0}\"؟", row.name)))) return
    const response = await fetch(`/api/restaurant/locations?id=${row.id}`, { method: "DELETE" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر حذف الموقع"))); return }
    await load()
  }

  const focusNextField = (current: HTMLElement) => {
    const root = formBodyRef.current
    if (!root) return
    const fields = Array.from(root.querySelectorAll<HTMLElement>(NAV_SELECTOR))
      .filter((el) => !el.closest('[role="listbox"]') && (el.offsetWidth || el.offsetHeight || el.getClientRects().length))
    const index = fields.indexOf(current)
    if (index === -1) return
    const next = fields[index + 1]
    if (next) next.focus()
    else saveButtonRef.current?.focus()
  }
  // القوائم والمفاتيح تتعامل مع Enter داخلياً (فتح/تبديل) ⇐ تُعترض في مرحلة الالتقاط
  const onFormKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    const target = event.target as HTMLElement
    const role = target.getAttribute("role")
    if (target.tagName !== "BUTTON" || (role !== "combobox" && role !== "switch")) return
    if (role === "combobox" && target.getAttribute("aria-expanded") === "true") return
    event.preventDefault()
    event.stopPropagation()
    focusNextField(target)
  }
  // الحقول النصية: بعد معالجها الخاص (حقل الحساب يفتح البحث عند كود غير موجود ويستهلك Enter)
  const onFormKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.defaultPrevented || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    const target = event.target as HTMLElement
    if (target.tagName !== "INPUT" || target.closest('[role="listbox"]')) return
    event.preventDefault()
    focusNextField(target)
  }

  // F3 = حفظ — فقط من داخل النموذج نفسه (نافذة بحث الحساب المنبثقة تصل أحداثها عبر شجرة React فتُستثنى)
  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "F3" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    if (!event.currentTarget.contains(event.target as Node)) return
    event.preventDefault()
    event.stopPropagation()
    const active = document.activeElement as HTMLElement | null
    active?.blur?.()
    if (!readOnly && !saving) window.setTimeout(() => void saveRef.current(), 0)
  }

  const readOnly = form.id ? !canUpdate : !canCreate
  const configured = (row: Location) => row.warehouse_id && row.currency_id && row.price_category_id && row.sales_book_id

  return (
    <div dir={appDir()} className="flex h-full flex-col gap-4 p-3 sm:p-5">
      {/* رأس النظام الموحّد (VoucherListHero) */}
      <VoucherListHero
        title={tr("مواقع المطعم")}
        subtitle={tr("الصالات والطوابق والمناطق الخارجية — لكل موقع فرعه وإعدادات البيع الخاصة به (مستقلة عن الكاشير)")}
        category={tr("المطاعم")}
        icon={MapPin}
        addLabel={canCreate ? tr("إضافة موقع") : undefined}
        onNew={canCreate ? addLocation : undefined}
        actions={<><PosReceiptSettingsButton /><button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-xl bg-white/15 px-4 text-sm font-bold text-white ring-1 ring-white/25 hover:bg-white/25 disabled:opacity-60"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</button></>}
      />
      {licenseRequest.element}
      <LicenseUsageStrip resource="restaurant_locations" license={license} onRequest={() => licenseRequest.open("restaurant_locations")} />

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="ps-9" placeholder={tr("بحث بالاسم أو الرقم")} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={branchFilter} onValueChange={setBranchFilter}>
          <SelectTrigger className="sm:w-56"><SelectValue placeholder={tr("الفرع")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tr("كل الفروع")}</SelectItem>
            {options.branches.map((branch) => <SelectItem key={branch.id} value={String(branch.id)}>{branch.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {!canView && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{tr("لا توجد لديك صلاحية استعلام مواقع المطاعم.")}</div>}

      {loading ? (
        <div className="flex flex-1 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-teal-600" /></div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filtered.map((row) => (
            <div key={row.id} className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm" style={{ borderTopColor: row.color || undefined, borderTopWidth: 4 }}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-lg font-bold">{row.name}</div>
                  <div className="text-xs text-muted-foreground">{row.code}</div>
                </div>
                <Badge variant={Number(row.status) === 2 ? "secondary" : "default"}>{Number(row.status) === 2 ? tr("موقوف") : tr("نشط")}</Badge>
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="flex items-center gap-1"><Store className="h-4 w-4 text-muted-foreground" />{row.branch_name || "-"}</div>
                <div className="flex items-center gap-1"><LayoutGrid className="h-4 w-4 text-muted-foreground" />{row.tables_count ?? 0}{tr(" طاولة")}</div>
                <div className="flex items-center gap-1"><Users className="h-4 w-4 text-muted-foreground" />{Array.isArray(row.users) && row.users.length ? tr("{0} مستخدم", String(row.users.length)) : tr("كل المستخدمين")}</div>
                <div className="flex items-center gap-1"><Package className="h-4 w-4 text-muted-foreground" />{row.warehouse_name || "—"}</div>
                <div className="flex items-center gap-1"><CreditCard className="h-4 w-4 text-muted-foreground" />{row.currency_code || "—"} · {row.price_category_name || "—"}{row.takeaway_price_category_name ? ` / ${tr("سفري")}: ${row.takeaway_price_category_name}` : ""}</div>
                {!configured(row) && <div className="col-span-2 text-amber-600">{tr("إعدادات البيع غير مكتملة — لا يمكن البيع على هذا الموقع")}</div>}
              </div>
              <div className="mt-auto flex justify-end gap-2">
                <LocationQrButton locationId={Number(row.id)} locationName={String(row.name || "")} canUpdate={canUpdate} />
                <Button size="sm" variant="outline" onClick={() => openForm(toForm(row))}><Edit className="me-1 h-4 w-4" />{canUpdate ? tr("تعديل") : tr("عرض")}</Button>
                {canDelete && <Button size="sm" variant="outline" className="text-red-600" onClick={() => void remove(row)}><Trash2 className="me-1 h-4 w-4" />{tr("حذف")}</Button>}
              </div>
            </div>
          ))}
          {canView && !filtered.length && <div className="col-span-full rounded-xl border border-dashed p-10 text-center text-muted-foreground">{tr("لا توجد مواقع معرّفة")}</div>}
        </div>
      )}

      <Dialog open={open} onOpenChange={(value) => { if (!value) void closeForm() }}>
        <DialogContent dir={appDir()} className="flex max-h-[calc(100%-1.5rem)] w-[calc(100vw-1rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0" onKeyDown={onDialogKeyDown}>
          <div className="page-hero px-5 py-4 text-white">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/15 ring-1 ring-white/25"><MapPin className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1 text-start">
                <DialogTitle className="truncate text-lg font-bold text-white">{form.id ? tr("تعديل موقع — {0}", form.name || "") : tr("إضافة موقع جديد")}</DialogTitle>
                <DialogDescription className="text-xs text-emerald-50/90">{tr("الصالة أو الطابق وإعدادات البيع الخاصة به · Enter للانتقال للحقل التالي")}</DialogDescription>
              </div>
              <div className="me-8 flex shrink-0 items-center gap-2">
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold ring-1 ring-white/25">{tr("الرقم: ")}{form.code || tr("تلقائي")}</span>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${form.active ? "bg-white text-emerald-700" : "bg-amber-100 text-amber-800"}`}>{form.active ? tr("نشط") : tr("موقوف")}</span>
              </div>
            </div>
          </div>

          <div ref={formBodyRef} onKeyDownCapture={onFormKeyDownCapture} onKeyDown={onFormKeyDown} className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-muted/20 px-4 py-4 sm:px-5">
            <Messages innerRef={messagesRef} />
            <FormSection icon={<Store className="h-4 w-4" />} title={tr("البيانات الأساسية")}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label>{tr("الرقم")}</Label>
                  <Input value={form.code || "تلقائي"} readOnly tabIndex={-1} className="cursor-not-allowed bg-muted font-mono text-muted-foreground" title={tr("يُولَّد تلقائياً ولا يمكن تعديله")} />
                </div>
                <div className="space-y-1 lg:col-span-3"><Label>{tr("اسم الموقع *")}</Label><Input value={form.name} disabled={readOnly} onChange={(e) => set({ name: e.target.value })} placeholder={tr("الصالة الرئيسية")} autoFocus /></div>
                <div className="space-y-1 sm:col-span-2"><Label>{tr("الفرع *")}</Label><OptionSelect value={form.branch_id} disabled={readOnly} onChange={(value) => set({ branch_id: value })} options={options.branches} placeholder={tr("اختر الفرع")} /></div>
                <div className="space-y-1"><Label>{tr("الترتيب")}</Label><Input type="number" min={0} value={form.sort_order} disabled={readOnly} onChange={(e) => set({ sort_order: e.target.value })} /></div>
                <div className="space-y-1">
                  <Label>{tr("اللون")}</Label>
                  <div className="flex h-10 items-center gap-2 rounded-md border bg-background px-2">
                    <input type="color" className="h-7 w-10 cursor-pointer rounded border-0 bg-transparent p-0" value={form.color} disabled={readOnly} onChange={(e) => set({ color: e.target.value })} />
                    <span className="font-mono text-xs text-muted-foreground">{form.color}</span>
                  </div>
                </div>
              </div>
            </FormSection>

            <FormSection icon={<Package className="h-4 w-4" />} title={tr("إعدادات البيع")}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1"><Label>{tr("المستودع *")}</Label><OptionSelect value={form.warehouse_id} disabled={readOnly} onChange={(value) => set({ warehouse_id: value })} options={options.warehouses} placeholder={tr("اختر المستودع")} /></div>
                <div className="space-y-1"><Label>{tr("العملة *")}</Label><OptionSelect value={form.currency_id} disabled={readOnly} onChange={(value) => set({ currency_id: value })} options={options.currencies} placeholder={tr("اختر العملة")} /></div>
                <div className="space-y-1"><Label>{tr("فئة السعر للطاولات *")}</Label><OptionSelect value={form.price_category_id} disabled={readOnly} onChange={(value) => set({ price_category_id: value })} options={options.priceCategories} placeholder={tr("اختر فئة السعر")} /></div>
                <div className="space-y-1"><Label>{tr("فئة السعر للسفري")}</Label><OptionSelect value={form.takeaway_price_category_id} disabled={readOnly} onChange={(value) => set({ takeaway_price_category_id: value })} options={options.priceCategories} placeholder={tr("نفس فئة الطاولات")} clearLabel={tr("نفس فئة الطاولات")} /></div>
                <div className="space-y-1"><Label>{tr("دفتر فواتير البيع *")}</Label><OptionSelect value={form.sales_book_id} disabled={readOnly} onChange={(value) => set({ sales_book_id: value })} options={options.books} placeholder={tr("اختر الدفتر")} /></div>
                <div className="space-y-1"><Label>{tr("أعلى نسبة خصم %")}</Label><Input type="number" min={0} max={100} value={form.max_discount_percent} disabled={readOnly} onChange={(e) => set({ max_discount_percent: e.target.value })} /></div>
                <div className="space-y-1">
                  <Label>{tr("طباعة الفاتورة بعد الدفع")}</Label>
                  <OptionSelect value={form.invoice_print_mode} disabled={readOnly} onChange={(value) => set({ invoice_print_mode: value })} options={PRINT_MODES.map((mode) => ({ id: Number(mode.id), name: mode.name }))} placeholder={tr("اختر")} />
                </div>
                <div className="space-y-1">
                  <Label>{tr("تجميع الاصناف")}</Label>
                  <Select value={form.item_grouping_mode} disabled={readOnly} onValueChange={(value) => set({ item_grouping_mode: value })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{tr("عدم التجميع")}</SelectItem>
                      <SelectItem value="on_entry">{tr("تجميع عند الادخال")}</SelectItem>
                      <SelectItem value="on_print">{tr("تجميع عند الطباعة")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label>{tr("خدمة الطاولات")}</Label>
                  <Select value={form.table_service_id || "none"} disabled={readOnly} onValueChange={(value) => set({ table_service_id: value === "none" ? "" : value })}>
                    <SelectTrigger><SelectValue placeholder={tr("بدون خدمة")} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{tr("بدون خدمة")}</SelectItem>
                      {options.services.map((option) => <SelectItem key={option.id} value={String(option.id)}>{option.code ? `${option.code} — ` : ""}{option.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">{tr("تُضاف تلقائياً عند فتح أي طاولة في هذا الموقع بسعرها في فئة السعر، وتُرحَّل على \"حساب المبيعات\" المعرّف في الخدمة.")}</p>
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label>{tr("خدمة اضافات المطعم")}</Label>
                  <Select value={form.extras_service_id || "none"} disabled={readOnly} onValueChange={(value) => set({ extras_service_id: value === "none" ? "" : value })}>
                    <SelectTrigger><SelectValue placeholder={tr("بدون خدمة")} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{tr("بدون خدمة")}</SelectItem>
                      {options.services.map((option) => <SelectItem key={option.id} value={String(option.id)}>{option.code ? `${option.code} — ` : ""}{option.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">{tr("الإضافات المختارة «مع» ولها سعر (من تبويب «اضافات المطعم» في تعريف الصنف) تُضاف سطر «اضافات» بمجموع أسعارها، ويُفوتر على هذه الخدمة.")}</p>
                </div>
              </div>
            </FormSection>

            <FormSection icon={<Printer className="h-4 w-4" />} title={tr("خيارات المطبخ والحالة")}>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <SwitchRow checked={form.print_by_item_group} disabled={readOnly} onChange={(value) => set({ print_by_item_group: value })} title={tr("طباعة قسائم المطبخ حسب طابعة مجموعة الصنف")} hint={tr("كل مجموعة أصناف تُطبع على طابعتها")} />
                <SwitchRow checked={form.kitchen_print_confirm} disabled={readOnly} onChange={(value) => set({ kitchen_print_confirm: value })} title={tr("اظهار رسالة طباعة عند ارسال الطلب الى المطبخ")} hint={tr("سؤال قبل الطباعة عند ارسال الى المطبخ")} />
                <SwitchRow checked={form.related_on_demand} disabled={readOnly} onChange={(value) => set({ related_on_demand: value })} title={tr("اظهار الاصناف التابعة بعد اختيار الصنف")} hint={tr("الصنف يُضاف وحده بلا توابعه، وتُختار التوابع بزر «الاصناف التابعة» في الطلب")} />
                <SwitchRow checked={form.auto_production} disabled={readOnly} onChange={(value) => set({ auto_production: value })} title={tr("عمل سند انتاج تلقائيا عند حفظ الفاتورة")} hint={tr("الأصناف التي لها مكونات تصنيع تُنتج من مكوناتها في مستودع الموقع عند الدفع (سند انتاج معتمد)")} />
                <SwitchRow checked={form.takeaway_only} disabled={readOnly} onChange={(value) => set({ takeaway_only: value })} title={tr("سفري فقط")} hint={tr("الموقع يعمل بطلبات السفري فقط: لا طاولات، وفتح المطعم يبدأ طلب سفري جديد مباشرة")} />
                <SwitchRow checked={form.takeaway_skip_customer_info} disabled={readOnly} onChange={(value) => set({ takeaway_skip_customer_info: value })} title={tr("عدم اظهار معلومات الزبون عند حفظ فاتورة سفري")} hint={tr("لا تُطلب بيانات زبون الطلب السفري (الاسم/الجوال/العنوان) قبل الإرسال للمطبخ أو الدفع")} />
                <SwitchRow checked={form.takeaway_direct_pay} disabled={readOnly} onChange={(value) => set({ takeaway_direct_pay: value })} title={tr("عدم اظهار ارسال للمطبخ في السفري")} hint={tr("في طلب السفري يظهر «دفع الحساب» مباشرة: تُطبع قسائم المطبخ تلقائياً على طابعات الأصناف إن وُجدت ثم تُفتح شاشة الدفع بكامل المبلغ")} />
                <SwitchRow checked={form.guest_ordering} disabled={readOnly} onChange={(value) => set({ guest_ordering: value })} title={tr("الطلب الذاتي عبر QR الطاولة")} hint={tr("الزبون يمسح رمز QR على الطاولة ويطلب من جواله؛ الطلب يظهر في شاشة المطعم ليقبله الموظف قبل إرساله للمطبخ. اطبع الرموز من شاشة الطاولات")} />
                <SwitchRow checked={form.active} disabled={readOnly} onChange={(value) => set({ active: value })} title={tr("نشط")} hint={tr("الموقع الموقوف لا يظهر في شاشة المطعم")} />
              </div>
            </FormSection>

            <FormSection icon={<CreditCard className="h-4 w-4" />} title={tr("حسابات الدفع")} hint={tr("اختيارية: عند تركها فارغة تُستخدم حسابات المستخدم الافتراضية لعملة الموقع ثم حسابات النظام (كما في الكاشير).")}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {ACCOUNT_FIELDS.map(([key, label]) => (
                  <AutoCompleteAccount key={key} label={label} value={form[key]} valueMode="id" disabled={readOnly}
                    onValueChange={(value: string) => set({ [key]: value } as Partial<Form>)} placeholder={tr("اختياري — الحساب الافتراضي")}
                    leafOnly showCostCenterButton={false} showCostCenterDialog={false} />
                ))}
              </div>
            </FormSection>

            <FormSection icon={<Users className="h-4 w-4" />} title={tr("المستخدمون المسموحون")} hint={tr("اترك الجميع دون تحديد لإتاحة الموقع لكل مستخدمي الفرع. المستخدم غير المحدد لا يرى الموقع في شاشة المطعم ولا طلباته في شاشة المطبخ.")}>
              <div className="grid max-h-48 grid-cols-1 gap-1 overflow-y-auto rounded-lg border bg-background p-2 sm:grid-cols-2">
                {options.users.map((user) => {
                  const checked = form.users.includes(user.user_id)
                  return (
                    <label key={user.user_id} className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted ${checked ? "font-semibold text-emerald-700 dark:text-emerald-300" : ""}`}>
                      <input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={checked} disabled={readOnly}
                        onChange={(event) => setForm((current) => ({ ...current, users: event.target.checked ? [...new Set([...current.users, user.user_id])] : current.users.filter((id) => id !== user.user_id) }))} />
                      <span className="truncate">{user.name}</span>
                    </label>
                  )
                })}
                {!options.users.length && <p className="p-2 text-xs text-muted-foreground">{tr("لا يوجد مستخدمون")}</p>}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{form.users.length ? tr("{0} مستخدم محدد", String(form.users.length)) : tr("كل المستخدمين")}</p>
            </FormSection>

            <FormSection icon={<Mail className="h-4 w-4" />} title={tr("ايميلات الموافقة على الصلاحيات")}>
              <p className="mb-2 text-xs text-muted-foreground">{tr("عند طلب صلاحية غير ممنوحة في شاشة المطعم: يُرسل رمز تفعيل لهذين الايميلين، أو يكتب مدير النظام/المسؤول رمز PIN الخاص به على الشاشة مباشرة.")}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1"><Label>{tr("ايميل مدير النظام")}</Label><Input type="email" dir="ltr" value={form.admin_email} disabled={readOnly} onChange={(e) => set({ admin_email: e.target.value })} placeholder="admin@example.com" /></div>
                <div className="space-y-1"><Label>{tr("ايميل المسؤول")}</Label><Input type="email" dir="ltr" value={form.manager_email} disabled={readOnly} onChange={(e) => set({ manager_email: e.target.value })} placeholder="manager@example.com" /></div>
                <div className="space-y-1"><Label>{tr("PIN مدير النظام")}</Label><Input type="password" inputMode="numeric" autoComplete="new-password" dir="ltr" maxLength={8} value={form.admin_pin} disabled={readOnly} onChange={(e) => set({ admin_pin: e.target.value.replace(/\D/g, "").slice(0, 8), clear_admin_pin: false })} placeholder={form.has_admin_pin && !form.clear_admin_pin ? tr("محفوظ — اتركه فارغاً للإبقاء") : tr("4 إلى 8 أرقام")} />{form.has_admin_pin && !readOnly && <button type="button" className="text-[11px] text-rose-600 underline" onClick={() => set({ admin_pin: "", clear_admin_pin: !form.clear_admin_pin })}>{form.clear_admin_pin ? tr("تراجع عن الحذف") : tr("حذف الرمز المحفوظ")}</button>}</div>
                <div className="space-y-1"><Label>{tr("PIN المسؤول")}</Label><Input type="password" inputMode="numeric" autoComplete="new-password" dir="ltr" maxLength={8} value={form.manager_pin} disabled={readOnly} onChange={(e) => set({ manager_pin: e.target.value.replace(/\D/g, "").slice(0, 8), clear_manager_pin: false })} placeholder={form.has_manager_pin && !form.clear_manager_pin ? tr("محفوظ — اتركه فارغاً للإبقاء") : tr("4 إلى 8 أرقام")} />{form.has_manager_pin && !readOnly && <button type="button" className="text-[11px] text-rose-600 underline" onClick={() => set({ manager_pin: "", clear_manager_pin: !form.clear_manager_pin })}>{form.clear_manager_pin ? tr("تراجع عن الحذف") : tr("حذف الرمز المحفوظ")}</button>}</div>
              </div>
            </FormSection>

            <FormSection icon={<StickyNote className="h-4 w-4" />} title={tr("ملاحظات")}>
              <Textarea rows={2} value={form.notes} disabled={readOnly} onChange={(e) => set({ notes: e.target.value })} placeholder={tr("ملاحظات اختيارية")} />
            </FormSection>
          </div>

          <div className="flex items-center justify-between gap-2 border-t bg-background px-5 py-3">
            <span className="hidden text-xs text-muted-foreground sm:inline"><kbd className="rounded border px-1">F3</kbd>{tr(" حفظ · ")}<kbd className="rounded border px-1">Enter</kbd>{tr(" التالي ·")}<kbd className="rounded border px-1">Esc</kbd>{tr(" إغلاق")}</span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => void closeForm()}>{tr("إغلاق")}</Button>
              {!readOnly && <Button ref={saveButtonRef} onClick={() => void save()} disabled={saving} className="min-w-24 bg-emerald-600 hover:bg-emerald-700">{saving ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Save className="me-1 h-4 w-4" />}{tr("حفظ (F3)")}</Button>}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
