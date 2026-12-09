"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, ArrowDown, ArrowUp, Calculator, Edit, FlaskConical, Info, Layers, Loader2, PackageSearch, Plus, RefreshCw, Search, Settings2, Trash2, Wallet, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { ALU_COMPONENT_ROLES, ALU_PRICING_BASES, ALU_SYSTEM_KINDS } from "@/lib/aluminium-shared"
import { FORMULA_VARIABLES, validateFormula } from "@/lib/alu-formula"

// أنظمة الألمنيوم: تعريف النظام (سحاب/مفصلي/واجهة...) ومكوّناته بمعادلات القص والكميات + تجربة حساب فتحة.
// الحساب الفعلي (المواد والوزن والتكلفة والسعر المقترح) على الخادم: lib/aluminium-systems.ts calcOpening.

type UnitOption = { unit_id: number | string; unit_name: string }
type ComponentRow = {
  key: string; role: string; product_id: number | null; product_code: string; product_name: string; unit_id: string; units: UnitOption[]
  label: string; qty_formula: string; length_formula: string; width_formula: string; height_formula: string; cut_angle: string; waste_percent: string; notes: string
}
type SystemForm = {
  id?: number; code: string; name: string; name_en: string; kind: string; series: string; default_sashes: string
  min_width_mm: string; max_width_mm: string; min_height_mm: string; max_height_mm: string
  waste_percent: string; manufacturing_cost_m2: string; labor_cost_m2: string; labor_cost_unit: string; installation_cost_m2: string
  margin_percent: string; pricing_basis: string; sale_product_id: string; sale_product_label: string; notes: string; is_active: boolean; components: ComponentRow[]
}

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const num = (value: unknown, digits = 2) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: digits })
let keySeq = 0
const newKey = () => `c${Date.now()}_${++keySeq}`
const basisOf = (role: string) => ALU_COMPONENT_ROLES.find((item) => item.value === role)?.basis || "count"
const kindLabel = (kind: string) => tr(ALU_SYSTEM_KINDS.find((item) => item.value === kind)?.label || "أخرى")
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)

const EMPTY_FORM = (): SystemForm => ({
  code: "", name: "", name_en: "", kind: "sliding_window", series: "", default_sashes: "2",
  min_width_mm: "", max_width_mm: "", min_height_mm: "", max_height_mm: "",
  waste_percent: "5", manufacturing_cost_m2: "0", labor_cost_m2: "0", labor_cost_unit: "0", installation_cost_m2: "0",
  margin_percent: "25", pricing_basis: "m2", sale_product_id: "", sale_product_label: "", notes: "", is_active: true, components: [],
})
const emptyComponent = (role = "profile"): ComponentRow => ({
  key: newKey(), role, product_id: null, product_code: "", product_name: "", unit_id: "", units: [], label: "",
  qty_formula: "1", length_formula: role === "profile" || role === "gasket" ? "W" : "", width_formula: "", height_formula: "",
  cut_angle: role === "profile" ? "90" : "", waste_percent: "", notes: "",
})
const toForm = (system: any): SystemForm => ({
  id: Number(system.id), code: str(system.code), name: str(system.name), name_en: str(system.name_en), kind: str(system.kind) || "other",
  series: str(system.series), default_sashes: str(system.default_sashes || 1),
  min_width_mm: str(system.min_width_mm), max_width_mm: str(system.max_width_mm), min_height_mm: str(system.min_height_mm), max_height_mm: str(system.max_height_mm),
  waste_percent: str(system.waste_percent), manufacturing_cost_m2: str(system.manufacturing_cost_m2), labor_cost_m2: str(system.labor_cost_m2),
  labor_cost_unit: str(system.labor_cost_unit), installation_cost_m2: str(system.installation_cost_m2), margin_percent: str(system.margin_percent),
  pricing_basis: str(system.pricing_basis) || "m2", sale_product_id: str(system.sale_product_id),
  sale_product_label: system.sale_product_id ? `${str(system.sale_product_code)} - ${str(system.sale_product_name)}` : "", notes: str(system.notes), is_active: system.is_active !== false,
  components: (system.components || []).map((row: any) => ({
    key: newKey(), role: str(row.role), product_id: Number(row.product_id) || null, product_code: str(row.product_code), product_name: str(row.product_name),
    unit_id: str(row.unit_id), units: Array.isArray(row.units) ? row.units : [], label: str(row.label),
    qty_formula: str(row.qty_formula), length_formula: str(row.length_formula), width_formula: str(row.width_formula), height_formula: str(row.height_formula),
    cut_angle: str(row.cut_angle), waste_percent: str(row.waste_percent), notes: str(row.notes),
  })),
})
/** الحمولة المرسلة للخادم (والمقارنة لكشف التغييرات) — بلا مفاتيح الواجهة */
const toPayload = ({ sale_product_label: _label, ...form }: SystemForm) => ({
  ...form,
  components: form.components.map(({ key: _key, units: _units, product_code: _code, product_name: _name, ...row }) => row),
})

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`grid min-w-0 gap-1 ${wide ? "sm:col-span-2" : ""}`}>
      <Label className="text-xs font-semibold text-muted-foreground">{label}</Label>
      {children}
      {hint && <p className="text-[11px] leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  )
}
function Section({ icon, title, hint, children, actions }: { icon: React.ReactNode; title: string; hint?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-3 shadow-sm sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">{icon}</span>
          {title}
        </h3>
        {actions}
      </div>
      {hint ? <p className="mb-3 mt-1 text-xs text-muted-foreground">{hint}</p> : <div className="mb-3" />}
      {children}
    </section>
  )
}
/** حقل معادلة: يُتحقق منه أثناء الكتابة (نفس المحلّل المستخدم في الخادم) */
function FormulaInput({ value, onChange, disabled, placeholder }: { value: string; onChange: (value: string) => void; disabled?: boolean; placeholder?: string }) {
  const error = value.trim() ? validateFormula(value) : null
  return (
    <div className="min-w-0">
      <Input dir="ltr" value={value} disabled={disabled} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} title={error || undefined}
        className={`h-9 rounded-lg font-mono text-xs ${error ? "border-rose-400 bg-rose-50 dark:bg-rose-950/30" : ""}`} />
      {error && <p className="mt-0.5 text-[10px] font-semibold text-rose-600">{tr(error)}</p>}
    </div>
  )
}

export default function AluSystems() {
  const can = useTransactionPermission()
  const canCreate = can("alu_system", "create", true), canUpdate = can("alu_system", "update", true), canDelete = can("alu_system", "delete", true)
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [form, setForm] = useState<SystemForm | null>(null)
  const [formError, setFormError] = useState("")
  const [notice, setNotice] = useState("")
  const [saving, setSaving] = useState(false)
  const [pendingClose, setPendingClose] = useState<null | (() => void)>(null)
  const [pendingDelete, setPendingDelete] = useState(false)
  const [pickerRow, setPickerRow] = useState<string | null>(null)
  const [test, setTest] = useState({ width_mm: "1500", height_mm: "1200", sashes: "", quantity: "1" })
  const [testResult, setTestResult] = useState<any>(null)
  const [testing, setTesting] = useState(false)
  const initialRef = useRef("")

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch("/api/aluminium/systems", { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر التحميل")))
      setRows((await response.json()).systems || [])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر التحميل"))
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const filtered = useMemo(() => {
    const term = normalizeArabicSearch(search).trim()
    if (!term) return rows
    return rows.filter((row) => [row.code, row.name, row.name_en, row.series, kindLabel(row.kind)].some((value) => normalizeArabicSearch(str(value)).includes(term)))
  }, [rows, search])

  const dirty = form !== null && JSON.stringify(toPayload(form)) !== initialRef.current
  useNavigationGuard(() => dirty, (continueNavigation) => { setPendingClose(() => () => { setForm(null); continueNavigation() }) })
  const readOnly = form ? (form.id ? !canUpdate : !canCreate) : true
  const currentIndex = form?.id ? filtered.findIndex((row) => Number(row.id) === form.id) : -1

  const show = (value: SystemForm) => {
    initialRef.current = JSON.stringify(toPayload(value))
    setForm(value); setFormError(""); setPendingDelete(false); setPendingClose(null); setTestResult(null)
    setTest((current) => ({ ...current, sashes: value.default_sashes || "1" }))
  }
  const openForm = async (row?: any) => {
    if (!row) return show(EMPTY_FORM())
    try {
      const response = await fetch(`/api/aluminium/systems?id=${row.id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر التحميل")))
      show(toForm(await response.json()))
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) }
  }
  /** تنفيذ إجراء يترك السجل الحالي — بتأكيد داخل النافذة إن وُجدت تغييرات */
  const guarded = (action: () => void) => { if (dirty) setPendingClose(() => action); else action() }
  const close = () => guarded(() => setForm(null))
  const navigate = (where: "first" | "previous" | "next" | "last") => {
    if (!filtered.length) return
    let index = where === "first" ? 0 : where === "last" ? filtered.length - 1 : currentIndex
    if (where === "previous") index = currentIndex < 0 ? filtered.length - 1 : currentIndex - 1
    if (where === "next") { if (currentIndex < 0) return; index = currentIndex + 1 }
    const target = filtered[index]
    if (target) guarded(() => void openForm(target))
  }

  const set = (patch: Partial<SystemForm>) => setForm((current) => current && { ...current, ...patch })
  const setRow = (key: string, patch: Partial<ComponentRow>) => setForm((current) => current && {
    ...current, components: current.components.map((row) => (row.key === key ? { ...row, ...patch } : row)),
  })
  const changeRole = (row: ComponentRow, role: string) => {
    const basis = basisOf(role)
    setRow(row.key, {
      role,
      length_formula: basis === "length" ? row.length_formula || "W" : "",
      width_formula: basis === "area" ? row.width_formula || "W" : "",
      height_formula: basis === "area" ? row.height_formula || "H" : "",
      cut_angle: role === "profile" ? row.cut_angle || "90" : "",
    })
  }
  const moveRow = (key: string, delta: number) => setForm((current) => {
    if (!current) return current
    const list = [...current.components], index = list.findIndex((row) => row.key === key), target = index + delta
    if (index < 0 || target < 0 || target >= list.length) return current
    ;[list[index], list[target]] = [list[target], list[index]]
    return { ...current, components: list }
  })
  const pickProduct = (product: any) => {
    const key = pickerRow
    setPickerRow(null)
    if (!key || !product?.id) return
    if (key === "__sale") { set({ sale_product_id: str(product.id), sale_product_label: `${str(product.product_code)} - ${str(product.product_name)}` }); return }
    const units: UnitOption[] = (product.units || []).map((unit: any) => ({ unit_id: unit.unit_id, unit_name: unit.unit_name }))
    setRow(key, { product_id: Number(product.id), product_code: str(product.product_code), product_name: str(product.product_name), units, unit_id: "" })
  }

  const save = async () => {
    if (!form || saving) return
    const problems: string[] = []
    if (!form.code.trim()) problems.push(tr("رمز النظام مطلوب"))
    if (!form.name.trim()) problems.push(tr("اسم النظام مطلوب"))
    form.components.forEach((row, index) => {
      if (!row.product_id) problems.push(tr("المكوّن {0}: اختر الصنف", String(index + 1)))
      for (const value of [row.qty_formula, row.length_formula, row.width_formula, row.height_formula]) {
        const formulaError = value.trim() ? validateFormula(value) : null
        if (formulaError) { problems.push(tr("المكوّن {0}: {1}", String(index + 1), tr(formulaError))); break }
      }
    })
    if (problems.length) { setFormError(problems.join("\n")); return }
    setSaving(true); setFormError("")
    try {
      const response = await fetch("/api/aluminium/systems", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(toPayload(form)) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ النظام")))
      const data = await response.json()
      show(toForm(data.system))
      setNotice(tr("تم حفظ النظام"))
      void load()
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : tr("تعذر حفظ النظام"))
    } finally { setSaving(false) }
  }
  const deleteCurrent = async () => {
    if (!form?.id) return
    setPendingDelete(false)
    try {
      const response = await fetch(`/api/aluminium/systems?id=${form.id}`, { method: "DELETE" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حذف النظام")))
      setForm(null); setNotice(tr("تم حذف النظام")); void load()
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر حذف النظام")) }
  }
  const removeRow = async (row: any) => {
    if (!canDelete) return
    if (!(await confirmYesNo(tr("هل أنت متأكد من حذف {0}؟", `${row.code} - ${row.name}`)))) return
    const response = await fetch(`/api/aluminium/systems?id=${row.id}`, { method: "DELETE" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر حذف النظام"))); return }
    setNotice(tr("تم حذف النظام")); void load()
  }
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 3000); return () => clearTimeout(timer) }, [notice])

  /** تجربة الحساب على المسودة الحالية (بلا حفظ) */
  const runTest = async () => {
    if (!form) return
    setTesting(true); setTestResult(null)
    try {
      const response = await fetch("/api/aluminium/systems/calc", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system: toPayload(form), width_mm: Number(test.width_mm), height_mm: Number(test.height_mm), sashes: Number(test.sashes) || Number(form.default_sashes) || 1, quantity: Number(test.quantity) || 1 }),
      })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حساب الفتحة")))
      setTestResult(await response.json())
    } catch (reason) {
      setTestResult({ failed: reason instanceof Error ? reason.message : tr("تعذر حساب الفتحة") })
    } finally { setTesting(false) }
  }

  const numberInput = (key: keyof SystemForm, props: { step?: string } = {}) => (
    <Input type="number" dir="ltr" step={props.step || "any"} min={0} value={str(form?.[key])} disabled={readOnly}
      onChange={(event) => set({ [key]: event.target.value } as Partial<SystemForm>)} className="h-9 rounded-lg font-mono tabular-nums" />
  )
  const selectClass = "h-9 w-full rounded-lg border bg-background px-2 text-sm disabled:opacity-60"
  const measureUnit = (unit: string) => (unit === "m" ? tr("م") : unit === "m2" ? tr("م²") : tr("قطعة"))

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      {notice && <div role="status" className="fixed inset-x-0 top-4 z-[5000] mx-auto w-fit rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 shadow-xl dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{notice}</div>}
      <VoucherListHero title={tr("أنظمة الألمنيوم")} category={tr("الألمنيوم")} icon={Layers} addLabel={tr("إضافة نظام")}
        subtitle={tr("أنظمة الشبابيك والأبواب والواجهات: مكوّنات كل نظام ومعادلات القص والكميات والتكاليف ونسبة الربح")}
        onNew={canCreate ? () => void openForm() : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />

      <div className="relative w-full sm:max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث...")} className="h-10 rounded-xl ps-9 pe-9" />
        {search && <button type="button" onClick={() => setSearch("")} className="absolute end-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted" aria-label={tr("مسح")}><X className="h-3.5 w-3.5" /></button>}
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}

      <div className="min-h-0 flex-1 overflow-auto">
        {loading && !rows.length ? (
          <div className="grid h-40 place-items-center text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : !filtered.length ? (
          <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed bg-card/50 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"><Layers className="h-6 w-6" /></span>
            <p className="text-sm text-muted-foreground">{rows.length ? tr("لا توجد نتائج") : tr("لا توجد أنظمة معرّفة بعد")}</p>
            {!rows.length && canCreate && <Button size="sm" onClick={() => void openForm()} className="rounded-xl"><Plus className="me-1 h-4 w-4" />{tr("إضافة نظام")}</Button>}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border bg-card shadow-sm">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-muted/70 backdrop-blur">
                <tr>
                  {[tr("الرمز"), tr("النظام"), tr("النوع"), tr("السلسلة"), tr("الدرف"), tr("المكوّنات"), tr("الربح %"), tr("التسعير"), tr("نشط")].map((label) => (
                    <th key={label} className="whitespace-nowrap px-4 py-3 text-start text-xs font-bold text-muted-foreground">{label}</th>
                  ))}
                  <th className="w-24 px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((row) => (
                  <tr key={row.id} className="group cursor-pointer transition hover:bg-sky-50/60 dark:hover:bg-sky-950/20" onDoubleClick={() => void openForm(row)}>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono">{row.code}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-semibold">{row.name}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">{kindLabel(row.kind)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">{row.series || "—"}</td>
                    <td className="px-4 py-2.5 tabular-nums">{row.default_sashes}</td>
                    <td className="px-4 py-2.5 tabular-nums">{row.components_count}</td>
                    <td className="px-4 py-2.5 tabular-nums">{num(row.margin_percent)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">{tr(ALU_PRICING_BASES.find((basis) => basis.value === row.pricing_basis)?.label || "")}</td>
                    <td className="px-4 py-2.5">{row.is_active !== false ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">{tr("نعم")}</span> : <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-bold">{tr("لا")}</span>}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1 opacity-60 transition group-hover:opacity-100">
                        <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg" onClick={() => void openForm(row)} title={tr("تعديل")}><Edit className="h-4 w-4" /></Button>
                        {canDelete && <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg text-rose-600" onClick={() => void removeRow(row)} title={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog open={form !== null} onOpenChange={(open) => { if (!open) close() }}>
        <DialogContent className="flex max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-7xl flex-col gap-0 overflow-hidden rounded-2xl p-0" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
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
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-sky-600 text-white"><Layers className="h-4 w-4" /></span>
              <span className="truncate">{form?.id ? tr("تعديل نظام") : tr("إضافة نظام")}</span>
              {form?.id ? <span className="truncate text-xs font-normal text-muted-foreground">— {form.code} - {form.name}</span> : null}
            </DialogTitle>
            <FormErrorMessages error={formError} />
            {pendingDelete && (
              <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100">
                <span>{tr("هل أنت متأكد من حذف {0}؟", `${form?.code} - ${form?.name}`)}</span>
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
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-0.5">
                <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                  <Section icon={<Layers className="h-4 w-4" />} title={tr("بيانات النظام")}>
                    <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
                      <Field label={tr("الرمز *")}><Input dir="ltr" value={form.code} disabled={readOnly} onChange={(event) => set({ code: event.target.value })} className="h-9 rounded-lg font-mono" /></Field>
                      <Field label={tr("اسم النظام *")}><Input value={form.name} disabled={readOnly} onChange={(event) => set({ name: event.target.value })} className="h-9 rounded-lg" /></Field>
                      <Field label={tr("الاسم بالانجليزي")}><Input dir="ltr" value={form.name_en} disabled={readOnly} onChange={(event) => set({ name_en: event.target.value })} className="h-9 rounded-lg" /></Field>
                      <Field label={tr("نوع النظام")}>
                        <select className={selectClass} value={form.kind} disabled={readOnly} onChange={(event) => set({ kind: event.target.value })}>
                          {ALU_SYSTEM_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{tr(kind.label)}</option>)}
                        </select>
                      </Field>
                      <Field label={tr("السلسلة / المورد")} hint={tr("مثل: سلسلة 4500، 7000، Schüco...")}><Input value={form.series} disabled={readOnly} onChange={(event) => set({ series: event.target.value })} className="h-9 rounded-lg" /></Field>
                      <Field label={tr("عدد الدرف الافتراضي (S)")}>{numberInput("default_sashes", { step: "1" })}</Field>
                      <Field label={tr("أقل عرض (مم)")}>{numberInput("min_width_mm")}</Field>
                      <Field label={tr("أكبر عرض (مم)")}>{numberInput("max_width_mm")}</Field>
                      <Field label={tr("أقل ارتفاع (مم)")}>{numberInput("min_height_mm")}</Field>
                      <Field label={tr("أكبر ارتفاع (مم)")}>{numberInput("max_height_mm")}</Field>
                      <Field label={tr("ملاحظات")} wide><Textarea rows={2} value={form.notes} disabled={readOnly} onChange={(event) => set({ notes: event.target.value })} className="rounded-lg" /></Field>
                      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2 sm:col-span-2">
                        <span className="text-sm font-medium">{tr("نشط")}</span>
                        <Switch checked={form.is_active} disabled={readOnly} onCheckedChange={(value) => set({ is_active: value })} />
                      </label>
                    </div>
                  </Section>
                  <Section icon={<Wallet className="h-4 w-4" />} title={tr("التكاليف والتسعير")} hint={tr("تكلفة المواد تُحسب من آخر سعر شراء لكل صنف؛ تُضاف تكاليف التصنيع والعمالة والتركيب ثم نسبة الربح")}>
                    <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
                      <Field label={tr("نسبة الهدر العامة %")} hint={tr("تُطبق على المكوّن الذي لا يحدد نسبة هدر خاصة")}>{numberInput("waste_percent")}</Field>
                      <Field label={tr("نسبة الربح %")}>{numberInput("margin_percent")}</Field>
                      <Field label={tr("تكلفة تصنيع لكل م²")}>{numberInput("manufacturing_cost_m2")}</Field>
                      <Field label={tr("أجور عمالة لكل م²")}>{numberInput("labor_cost_m2")}</Field>
                      <Field label={tr("أجور عمالة لكل قطعة")}>{numberInput("labor_cost_unit")}</Field>
                      <Field label={tr("تكلفة تركيب لكل م²")}>{numberInput("installation_cost_m2")}</Field>
                      <Field label={tr("صنف البيع (لطلبية المبيعات)")} wide hint={tr("الصنف الذي يُباع به هذا النظام عند تحويل عرض السعر لطلبية، مثل «شباك سحاب 4500» (صنف خدمة/مصنّع)")}>
                        <div className="flex gap-1">
                          <button type="button" disabled={readOnly} onClick={() => setPickerRow("__sale")} className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-lg border bg-background px-2 text-start text-sm">
                            <PackageSearch className="h-3.5 w-3.5 shrink-0 opacity-60" /><span className="truncate">{form.sale_product_label || tr("اختر الصنف...")}</span>
                          </button>
                          {form.sale_product_id && !readOnly && <Button type="button" size="icon" variant="ghost" className="h-9 w-9" onClick={() => set({ sale_product_id: "", sale_product_label: "" })} title={tr("مسح")}><X className="h-4 w-4" /></Button>}
                        </div>
                      </Field>
                      <Field label={tr("أساس التسعير")} wide>
                        <select className={selectClass} value={form.pricing_basis} disabled={readOnly} onChange={(event) => set({ pricing_basis: event.target.value })}>
                          {ALU_PRICING_BASES.map((basis) => <option key={basis.value} value={basis.value}>{tr(basis.label)}</option>)}
                        </select>
                      </Field>
                    </div>
                  </Section>
                </div>

                <Section icon={<Settings2 className="h-4 w-4" />} title={tr("مكوّنات النظام ومعادلات القص")}
                  hint={tr("لكل مكوّن: العدد لكل فتحة، وطول القطعة (للقطاعات والجوانات) أو عرض وارتفاع اللوح (للزجاج والشبك) — بالمليمتر")}
                  actions={!readOnly && (
                    <div className="flex flex-wrap gap-1">
                      {ALU_COMPONENT_ROLES.slice(0, 5).map((role) => (
                        <Button key={role.value} type="button" size="sm" variant="outline" className="h-8 rounded-lg text-xs" onClick={() => set({ components: [...form.components, emptyComponent(role.value)] })}>
                          <Plus className="me-1 h-3.5 w-3.5" />{tr(role.label)}
                        </Button>
                      ))}
                    </div>
                  )}>
                  <div className="mb-3 flex flex-wrap items-start gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
                    <Info className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      {tr("المتغيرات:")} {FORMULA_VARIABLES.map((variable) => <b key={variable.name} className="mx-1 font-mono">{variable.name} = {tr(variable.label)}</b>)}
                      <br />{tr("المسموح: + - * / ^ وأقواس، والدوال min max round ceil floor abs sqrt if(شرط، نعم، لا). أمثلة:")}
                      <span dir="ltr" className="mx-1 font-mono">W - 2*45</span>·<span dir="ltr" className="mx-1 font-mono">(W - 90) / S + 20</span>·<span dir="ltr" className="mx-1 font-mono">ceil(H / 600) + 1</span>·<span dir="ltr" className="mx-1 font-mono">if(W &gt; 1500, 3, 2)</span>
                    </span>
                  </div>
                  {!form.components.length ? (
                    <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{tr("لا توجد مكوّنات — أضف القطاعات والزجاج والإكسسوارات من الأزرار أعلاه")}</p>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border">
                      <table className="w-full min-w-[1100px] text-xs">
                        <thead className="bg-muted/60">
                          <tr>
                            {["#", tr("الدور"), tr("الصنف"), tr("الوحدة"), tr("الوصف"), tr("العدد لكل فتحة"), tr("طول القطعة / عرض × ارتفاع اللوح"), tr("زاوية القص"), tr("هدر %"), ""].map((label, index) => (
                              <th key={index} className="whitespace-nowrap px-2 py-2 text-start font-bold text-muted-foreground">{label}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y align-top">
                          {form.components.map((row, index) => {
                            const basis = basisOf(row.role)
                            return (
                              <tr key={row.key}>
                                <td className="px-2 py-2 font-mono text-muted-foreground">{index + 1}</td>
                                <td className="w-32 px-2 py-2">
                                  <select className={selectClass} value={row.role} disabled={readOnly} onChange={(event) => changeRole(row, event.target.value)}>
                                    {ALU_COMPONENT_ROLES.map((role) => <option key={role.value} value={role.value}>{tr(role.label)}</option>)}
                                  </select>
                                </td>
                                <td className="w-56 px-2 py-2">
                                  <button type="button" disabled={readOnly} onClick={() => setPickerRow(row.key)}
                                    className={`flex h-9 w-full items-center gap-1.5 rounded-lg border px-2 text-start ${row.product_id ? "bg-background" : "border-dashed border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"}`}>
                                    <PackageSearch className="h-3.5 w-3.5 shrink-0 opacity-60" />
                                    <span className="min-w-0 truncate">{row.product_id ? `${row.product_code} - ${row.product_name}` : tr("اختر الصنف...")}</span>
                                  </button>
                                </td>
                                <td className="w-28 px-2 py-2">
                                  <select className={selectClass} value={row.unit_id} disabled={readOnly || !row.product_id} onChange={(event) => setRow(row.key, { unit_id: event.target.value })}
                                    title={tr("فارغة = الوحدة الرئيسية للصنف (القطاعات تُحوَّل من الأمتار حسب طول البار ووزن المتر)")}>
                                    <option value="">{tr("الرئيسية")}</option>
                                    {row.units.map((unit) => <option key={unit.unit_id} value={String(unit.unit_id)}>{unit.unit_name}</option>)}
                                  </select>
                                </td>
                                <td className="w-36 px-2 py-2"><Input value={row.label} disabled={readOnly} placeholder={tr("مثل: إطار أفقي")} onChange={(event) => setRow(row.key, { label: event.target.value })} className="h-9 rounded-lg text-xs" /></td>
                                <td className="w-32 px-2 py-2"><FormulaInput value={row.qty_formula} disabled={readOnly} placeholder="1" onChange={(value) => setRow(row.key, { qty_formula: value })} /></td>
                                <td className="w-64 px-2 py-2">
                                  {basis === "length" && <FormulaInput value={row.length_formula} disabled={readOnly} placeholder="W - 90" onChange={(value) => setRow(row.key, { length_formula: value })} />}
                                  {basis === "area" && (
                                    <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-1">
                                      <FormulaInput value={row.width_formula} disabled={readOnly} placeholder="W" onChange={(value) => setRow(row.key, { width_formula: value })} />
                                      <span className="pt-2 text-muted-foreground">×</span>
                                      <FormulaInput value={row.height_formula} disabled={readOnly} placeholder="H" onChange={(value) => setRow(row.key, { height_formula: value })} />
                                    </div>
                                  )}
                                  {basis === "count" && <span className="block pt-2 text-muted-foreground">{tr("بالعدد فقط")}</span>}
                                </td>
                                <td className="w-24 px-2 py-2">
                                  {row.role === "profile" ? (
                                    <select className={selectClass} value={row.cut_angle || "90"} disabled={readOnly} onChange={(event) => setRow(row.key, { cut_angle: event.target.value })}>
                                      <option value="90">90°</option><option value="45">45°</option><option value="45/90">45° / 90°</option>
                                    </select>
                                  ) : <span className="block pt-2 text-muted-foreground">—</span>}
                                </td>
                                <td className="w-20 px-2 py-2"><Input type="number" dir="ltr" min={0} step="any" value={row.waste_percent} disabled={readOnly} placeholder={form.waste_percent || "0"} onChange={(event) => setRow(row.key, { waste_percent: event.target.value })} className="h-9 rounded-lg font-mono text-xs" /></td>
                                <td className="w-24 px-2 py-2">
                                  {!readOnly && (
                                    <div className="flex gap-0.5">
                                      <Button type="button" size="icon" variant="ghost" className="h-8 w-7" disabled={index === 0} onClick={() => moveRow(row.key, -1)} title={tr("لأعلى")}><ArrowUp className="h-3.5 w-3.5" /></Button>
                                      <Button type="button" size="icon" variant="ghost" className="h-8 w-7" disabled={index === form.components.length - 1} onClick={() => moveRow(row.key, 1)} title={tr("لأسفل")}><ArrowDown className="h-3.5 w-3.5" /></Button>
                                      <Button type="button" size="icon" variant="ghost" className="h-8 w-7 text-rose-600" onClick={() => set({ components: form.components.filter((item) => item.key !== row.key) })} title={tr("حذف")}><Trash2 className="h-3.5 w-3.5" /></Button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Section>

                <Section icon={<FlaskConical className="h-4 w-4" />} title={tr("تجربة الحساب")} hint={tr("احسب فتحة بمقاسات تجريبية على المكوّنات الحالية (بدون حفظ) لمراجعة المعادلات والتكلفة")}>
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label={tr("العرض W (مم)")}><Input type="number" dir="ltr" value={test.width_mm} onChange={(event) => setTest({ ...test, width_mm: event.target.value })} className="h-9 w-28 rounded-lg font-mono" /></Field>
                    <Field label={tr("الارتفاع H (مم)")}><Input type="number" dir="ltr" value={test.height_mm} onChange={(event) => setTest({ ...test, height_mm: event.target.value })} className="h-9 w-28 rounded-lg font-mono" /></Field>
                    <Field label={tr("الدرف S")}><Input type="number" dir="ltr" value={test.sashes} onChange={(event) => setTest({ ...test, sashes: event.target.value })} className="h-9 w-20 rounded-lg font-mono" /></Field>
                    <Field label={tr("عدد الفتحات")}><Input type="number" dir="ltr" value={test.quantity} onChange={(event) => setTest({ ...test, quantity: event.target.value })} className="h-9 w-20 rounded-lg font-mono" /></Field>
                    <Button type="button" onClick={() => void runTest()} disabled={testing || !form.components.length} className="h-9 rounded-lg">
                      {testing ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Calculator className="me-1 h-4 w-4" />}{tr("احسب")}
                    </Button>
                  </div>
                  {testResult?.failed && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{testResult.failed}</p>}
                  {testResult && !testResult.failed && (
                    <div className="mt-3 space-y-3">
                      {(testResult.warnings || []).map((warning: string, index: number) => (
                        <p key={index} className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><AlertTriangle className="h-3.5 w-3.5" />{tr(warning)}</p>
                      ))}
                      <div className="overflow-x-auto rounded-lg border">
                        <table className="w-full min-w-[900px] text-xs">
                          <thead className="bg-muted/60">
                            <tr>{[tr("المكوّن"), tr("الصنف"), tr("القطع"), tr("المقاس (مم)"), tr("الكمية"), tr("بالوحدة"), tr("الوزن كغم"), tr("التكلفة")].map((label) => <th key={label} className="whitespace-nowrap px-2 py-2 text-start font-bold text-muted-foreground">{label}</th>)}</tr>
                          </thead>
                          <tbody className="divide-y">
                            {(testResult.lines || []).map((line: any, index: number) => (
                              <tr key={index} className={line.error ? "bg-rose-50 dark:bg-rose-950/30" : ""}>
                                <td className="px-2 py-1.5">{line.label || tr(ALU_COMPONENT_ROLES.find((role) => role.value === line.role)?.label || "")}
                                  {line.error && <span className="block text-[10px] font-semibold text-rose-600">{tr(line.error)}</span>}
                                  {line.warning && <span className="block text-[10px] font-semibold text-amber-700">{tr(line.warning)}</span>}
                                </td>
                                <td className="px-2 py-1.5">{line.product_code} - {line.product_name}</td>
                                <td className="px-2 py-1.5 tabular-nums">{num(line.pieces, 3)}</td>
                                <td className="px-2 py-1.5 font-mono" dir="ltr">{line.piece_length_mm != null ? `${num(line.piece_length_mm, 1)}${line.cut_angle ? ` ∠${line.cut_angle}` : ""}` : line.piece_width_mm != null ? `${num(line.piece_width_mm, 1)} × ${num(line.piece_height_mm, 1)}` : "—"}</td>
                                <td className="px-2 py-1.5 tabular-nums">{num(line.measure, 3)} {measureUnit(line.measure_unit)}</td>
                                <td className="px-2 py-1.5 tabular-nums">{num(line.main_qty, 3)} {line.main_unit_name}</td>
                                <td className="px-2 py-1.5 tabular-nums">{num(line.weight_kg, 3)}</td>
                                <td className="px-2 py-1.5 font-semibold tabular-nums">{num(line.cost)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {testResult.totals && (
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
                          {[
                            [tr("المساحة م²"), num(testResult.totals.area_m2, 3)], [tr("المحيط م.ط"), num(testResult.totals.perimeter_lm, 3)],
                            [tr("الوزن كغم"), num(testResult.totals.weight_kg, 3)], [tr("المواد"), num(testResult.totals.materials)],
                            [tr("تصنيع + عمالة + تركيب"), num(Number(testResult.totals.manufacturing || 0) + Number(testResult.totals.labor || 0) + Number(testResult.totals.installation || 0))],
                            [tr("إجمالي التكلفة"), num(testResult.totals.total_cost)], [tr("السعر المقترح"), num(testResult.totals.suggested_price)],
                            [tr("سعر الوحدة حسب أساس التسعير"), num(testResult.totals[`price_per_${form.pricing_basis}`])],
                          ].map(([label, value]) => (
                            <div key={label} className="rounded-lg border bg-muted/30 px-3 py-2">
                              <p className="text-[10px] font-semibold text-muted-foreground">{label}</p>
                              <p className="font-mono text-sm font-bold tabular-nums">{value}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </Section>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ProductSearchPopup
        visible={pickerRow !== null}
        onClose={() => setPickerRow(null)}
        onSelect={(products) => pickProduct(products[0])}
        priceCategoryId={1}
        ShowSelect={false}
        searchText=""
        productTypes={[1]}
        selectBaseProduct
        title={tr("اختيار صنف المكوّن")}
      />
    </div>
  )
}
