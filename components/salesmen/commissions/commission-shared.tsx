"use client"

import { tr, appDir } from "@/lib/i18n"
import { amountFractionOptions } from "@/lib/decimals"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Calculator, ChevronLeft, CircleDollarSign, LayoutDashboard, Link2, Loader2, RefreshCw, Target, Wallet, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { SoftPopupHeader, softPopup } from "@/components/ui/soft-popup"
import { SearchableSelect } from "@/components/common/searchable-select"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { useNavigationGuard } from "@/lib/navigation-guard"

// مشترك بين شاشات عمولات المندوبين الست (lib/salesman-commission-service.ts): نداء الـ API، إطار الصفحة مع شريط الخطوات،
// الفلاتر، نافذة الإدخال الموحّدة، والمسميات.

export type Row = Record<string, any>
export type CommissionMeta = { salesmen: Row[]; branches: Row[]; currencies: Row[]; customers?: Row[]; products?: Row[]; groups?: Row[]; warehouses?: Row[] }
export type Filters = { from: string; to: string; salesman_id: string; branch_id: string }

export const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", amountFractionOptions())
export const percent = (value: unknown) => `${Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`
export const shortDate = (value: unknown) => String(value || "").slice(0, 10)
export const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : tr("تعذر تنفيذ العملية"))
const iso = (date: Date) => date.toLocaleDateString("en-CA")
export const today = () => iso(new Date())
export const monthRange = (offset = 0): [string, string] => {
  const now = new Date()
  return [iso(new Date(now.getFullYear(), now.getMonth() + offset, 1)), iso(new Date(now.getFullYear(), now.getMonth() + offset + 1, 0))]
}
export const openSection = (section: string) => window.dispatchEvent(new CustomEvent("OPEN_SECTION", { detail: { section } }))

export const SOURCE_LABELS: Record<string, string> = { invoice: "بيع", return: "مرتجع", collection: "تحصيل", payment: "صرف" }
export const BASIS_LABELS: Record<string, string> = { sales: "نسبة من المبيعات", gross_profit: "نسبة من الربح", collection: "نسبة من التحصيل", tiered: "شرائح" }
const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "بانتظار الاعتماد", cls: "bg-amber-100 text-amber-800" },
  approved: { label: "معتمدة", cls: "bg-sky-100 text-sky-800" },
  partial: { label: "مصروفة جزئياً", cls: "bg-violet-100 text-violet-800" },
  paid: { label: "مصروفة", cls: "bg-emerald-100 text-emerald-800" },
  cancelled: { label: "ملغاة", cls: "bg-slate-100 text-slate-600" },
}
/** حالة العرض من المبلغ المصروف فعلاً (posted بلا دفعات = معتمدة فقط) */
export const statusOf = (row: Row) => row.status === "calculated" ? "pending" : row.status === "cancelled" || row.status === "paid" ? row.status : Number(row.paid_amount) > 0.009 ? "partial" : "approved"
export const statusLabel = (status: string) => tr(STATUS[status]?.label || status)
export function StatusBadge({ status }: { status: string }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${STATUS[status]?.cls || "bg-slate-100 text-slate-600"}`}>{statusLabel(status)}</span>
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر تحميل بيانات العمولات"))
  return body as T
}
export const commissionGet = <T = any>(view: string, params: Record<string, unknown> = {}) => {
  const query = new URLSearchParams({ view })
  for (const [key, value] of Object.entries(params)) if (value != null && value !== "") query.set(key, String(value))
  return request<T>(`/api/salesman-commissions?${query}`)
}
export const commissionPost = <T = any>(action: string, payload: Record<string, unknown> = {}) =>
  request<T>("/api/salesman-commissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, action }) })

/** يحمّل عرضاً ويعيده عند تغيّر الفلاتر أو الرجوع للتبويب (بعد اعتماد/صرف من شاشة أخرى) — الرد المتأخر لفلتر قديم يُهمل */
export function useCommissionView<T = any>(view: string, params: Record<string, unknown>, enabled = true) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const sequence = useRef(0)
  const busy = useRef(false)
  const key = JSON.stringify(params)
  const reload = useCallback(async () => {
    const current = ++sequence.current
    busy.current = true
    setLoading(true); setError("")
    try {
      const body = await commissionGet<T>(view, JSON.parse(key))
      if (current === sequence.current) setData(body)
    } catch (cause) { if (current === sequence.current) setError(errorText(cause)) } finally { if (current === sequence.current) { busy.current = false; setLoading(false) } }
  }, [view, key])
  useEffect(() => { if (enabled) void reload() }, [reload, enabled])
  const tabActive = useWorkspaceTabActive()
  useEffect(() => {
    if (!enabled) return
    const refresh = () => { if (tabActive.current && !busy.current) void reload() }
    window.addEventListener("workspace-tab-activated", refresh)
    return () => window.removeEventListener("workspace-tab-activated", refresh)
  }, [reload, enabled, tabActive])
  return { data, loading, error, reload }
}

const EMPTY_META: CommissionMeta = { salesmen: [], branches: [], currencies: [] }
export function useCommissionMeta(full = false) {
  const { data, error } = useCommissionView<CommissionMeta>("meta", full ? { full: 1 } : {})
  return { meta: data || EMPTY_META, metaError: error }
}

// ───── إطار الصفحة ─────
export const COMMISSION_STEPS: { section: string; title: string; hint: string; icon: LucideIcon }[] = [
  { section: "commission-rules", title: "قواعد العمولات", hint: "كم يستحق كل مندوب", icon: CircleDollarSign },
  { section: "salesman-targets", title: "أهداف المندوبين", hint: "اختياري", icon: Target },
  { section: "commission-collections", title: "ربط المقبوضات", hint: "لعمولة التحصيل", icon: Link2 },
  { section: "commission-approval", title: "الاحتساب والاعتماد", hint: "في نهاية كل شهر", icon: Calculator },
  { section: "commission-payouts", title: "الكشوف والصرف", hint: "ادفع واطبع الكشف", icon: Wallet },
]

export function CommissionPage({ section, title, subtitle, icon, addLabel, onNew, actions, loading, onRefresh, error, notice, children }: {
  section: string; title: string; subtitle: string; icon: LucideIcon; addLabel?: string; onNew?: () => void; actions?: ReactNode
  loading?: boolean; onRefresh: () => void; error?: string | string[]; notice?: string; children: ReactNode
}) {
  return <div dir={appDir()} className="space-y-4 p-3 md:p-5">
    <VoucherListHero title={title} subtitle={subtitle} icon={icon} category={tr("المندوبون والعمولات")} addLabel={addLabel} onNew={onNew}
      actions={<>{actions}<Button data-report-apply={onNew ? undefined : true} variant="outline" onClick={onRefresh} disabled={loading}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <RefreshCw className="me-2 h-4 w-4" />}{tr("تحديث")}</Button></>} />
    <nav aria-label={tr("خطوات العمولات")} className="flex items-stretch gap-1.5 overflow-x-auto pb-1">
      <button type="button" onClick={() => openSection("salesman-commissions")} aria-current={section === "salesman-commissions" ? "page" : undefined} title={tr("لوحة أداء المندوبين")}
        className={`grid w-12 shrink-0 place-items-center rounded-xl border transition ${section === "salesman-commissions" ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "bg-white text-slate-500 hover:border-emerald-300 dark:bg-slate-950"}`}><LayoutDashboard className="h-5 w-5" /></button>
      {COMMISSION_STEPS.map((step, index) => {
        const current = step.section === section
        return <div key={step.section} className="flex min-w-[165px] flex-1 items-center gap-1.5">
          {index > 0 && <ChevronLeft className="h-4 w-4 shrink-0 text-slate-300" />}
          <button type="button" onClick={() => openSection(step.section)} aria-current={current ? "page" : undefined}
            className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border px-3 py-2 text-start transition ${current ? "border-emerald-600 bg-emerald-50" : "bg-white hover:border-emerald-300 dark:bg-slate-950"}`}>
            <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold ${current ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-600"}`}>{index + 1}</span>
            <span className="min-w-0"><b className={`block truncate text-sm ${current ? "text-emerald-900" : ""}`}>{tr(step.title)}</b><small className="block truncate text-xs text-slate-500">{tr(step.hint)}</small></span>
          </button>
        </div>
      })}
    </nav>
    <FormErrorMessages error={error} />
    {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-800">{notice}</div>}
    {children}
  </div>
}

export function Panel({ title, hint, actions, children }: { title?: ReactNode; hint?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return <section className="rounded-2xl border bg-white p-3 md:p-4 dark:bg-slate-950">
    {(title || actions) && <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>{title && <h2 className="text-base font-bold">{title}</h2>}{hint && <p className="mt-0.5 text-xs leading-5 text-slate-500">{hint}</p>}</div>{actions}</div>}
    {children}
  </section>
}
export const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-dashed p-8 text-center text-sm leading-7 text-slate-500">{children}</div>

export function Field({ label, hint, children, wide }: { label: ReactNode; hint?: ReactNode; children: ReactNode; wide?: boolean }) {
  return <div className={`grid min-w-0 content-start gap-1.5 ${wide ? "col-span-full" : ""}`}><span className="text-sm font-semibold text-slate-600 dark:text-slate-300">{label}</span>{children}{hint && <small className="text-xs leading-5 text-slate-500">{hint}</small>}</div>
}
/** قائمة بحث مع خيار «الكل» اختياري؛ القيمة نص المعرّف أو "" */
export function Pick({ value, onChange, rows, all, disabled }: { value: string; onChange: (value: string) => void; rows: Row[]; all?: string; disabled?: boolean }) {
  const options = useMemo(() => [...(all != null ? [{ value: "", label: all }] : []), ...rows.map((row) => ({ value: String(row.id), label: row.code && row.code !== row.name ? `${row.name} (${row.code})` : String(row.name ?? "") }))], [rows, all])
  return <SearchableSelect value={value} options={options} optionLabel="label" optionValue="value" placeholder={tr("اختر")} searchPlaceholder={tr("بحث...")} emptyText={tr("لا توجد نتائج")} disabled={disabled} onChange={(next) => onChange(next == null ? "" : String(next))} />
}
export function NumberInput({ value, onChange, autoFocus, label }: { value: string; onChange: (value: string) => void; autoFocus?: boolean; label?: string }) {
  return <Input dir="ltr" inputMode="decimal" autoFocus={autoFocus} aria-label={label} value={value} onFocus={(event) => event.target.select()} onChange={(event) => onChange(event.target.value.replace(/[^\d.]/g, ""))} className="h-10 text-center tabular-nums" />
}

const PRESETS: { label: string; range: () => [string, string] }[] = [
  { label: "هذا الشهر", range: () => monthRange(0) },
  { label: "الشهر الماضي", range: () => monthRange(-1) },
  { label: "هذه السنة", range: () => [`${new Date().getFullYear()}-01-01`, `${new Date().getFullYear()}-12-31`] },
]
export function useFilters() {
  const [filters, setFilters] = useState<Filters>(() => { const [from, to] = monthRange(0); return { from, to, salesman_id: "", branch_id: "" } })
  return { filters, patch: (values: Partial<Filters>) => setFilters((current) => ({ ...current, ...values })) }
}
export function FilterBar({ filters, patch, meta, children }: { filters: Filters; patch: (values: Partial<Filters>) => void; meta: CommissionMeta; children?: ReactNode }) {
  return <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-white p-3 dark:bg-slate-950">
    <div className="flex flex-wrap gap-1">{PRESETS.map((preset) => {
      const [from, to] = preset.range(), on = filters.from === from && filters.to === to
      return <button key={preset.label} type="button" aria-pressed={on} onClick={() => patch({ from, to })} className={`h-10 rounded-xl px-3 text-sm font-semibold transition ${on ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>{tr(preset.label)}</button>
    })}</div>
    <Field label={tr("من تاريخ")}><Input type="date" className="h-10 w-40" value={filters.from} onChange={(event) => event.target.value && patch({ from: event.target.value })} /></Field>
    <Field label={tr("إلى تاريخ")}><Input type="date" className="h-10 w-40" value={filters.to} onChange={(event) => event.target.value && patch({ to: event.target.value })} /></Field>
    <div className="w-52"><Field label={tr("المندوب")}><Pick value={filters.salesman_id} onChange={(salesman_id) => patch({ salesman_id })} rows={meta.salesmen} all={tr("كل المندوبين")} /></Field></div>
    {meta.branches.length > 1 && <div className="w-44"><Field label={tr("الفرع")}><Pick value={filters.branch_id} onChange={(branch_id) => patch({ branch_id })} rows={meta.branches} all={tr("كل الفروع")} /></Field></div>}
    {children}
  </div>
}

/** اختيار العملة: المبالغ بعملات مختلفة لا تُجمع، فتُعرض عملة واحدة في كل مرة */
export function useCurrencyChoice(ids: number[], meta: CommissionMeta) {
  const [chosen, setChosen] = useState(0)
  const unique = [...new Set(ids.map(Number).filter(Boolean))]
  const currency = unique.includes(chosen) ? chosen : unique[0] || Number(meta.currencies[0]?.id) || 0
  const label = (id: number) => String(meta.currencies.find((row) => Number(row.id) === id)?.name || "")
  const picker = unique.length > 1 ? <div role="group" aria-label={tr("العملة")} className="flex flex-wrap gap-1">{unique.map((id) => <button key={id} type="button" aria-pressed={id === currency} onClick={() => setChosen(id)} className={`h-9 rounded-full border px-4 text-sm font-bold ${id === currency ? "border-emerald-700 bg-emerald-50 text-emerald-800" : "bg-white text-slate-600"}`}>{label(id)}</button>)}</div> : null
  return { currency, currencyName: label(currency), picker }
}

// ───── نافذة الإدخال ─────
/** نافذة إدخال موحّدة: الحفظ متاح دائماً ويشرح الناقص، والإغلاق أو التنقل مع تعديلات غير محفوظة يسأل أولاً */
export function FormDialog({ open, icon, title, subtitle, dirty, saving, error, saveLabel, onSave, onClose, width = "max-w-2xl", children }: {
  open: boolean; icon: ReactNode; title: string; subtitle?: ReactNode; dirty: boolean; saving: boolean; error?: string | string[]; saveLabel?: string
  onSave: () => Promise<boolean>; onClose: () => void; width?: string; children: ReactNode
}) {
  const [pending, setPending] = useState<null | (() => void)>(null)
  const guarded = (action: () => void) => { if (saving) return; if (dirty) setPending(() => action); else action() }
  useNavigationGuard(() => open && dirty, (continueNavigation) => guarded(() => { onClose(); continueNavigation() }))
  return <Dialog open={open} onOpenChange={(next) => { if (!next) guarded(onClose) }}>
    <DialogContent data-ui-free dir={appDir()} aria-describedby={undefined} onInteractOutside={(event) => event.preventDefault()}
      className={`${softPopup.dialog} ${width} flex max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] flex-col overflow-y-auto [&>button.absolute:last-child]:hidden`}>
      <DialogTitle className="sr-only">{title}</DialogTitle>
      <SoftPopupHeader icon={icon} title={title} subtitle={subtitle} onClose={() => guarded(onClose)} />
      <FormErrorMessages error={error} />
      {/* المحتوى وحده يتمرّر، وأزرار الحفظ والإغلاق ظاهرة دائماً مهما قصرت الشاشة */}
      <div data-enter-tab-root="true" className="-mx-2 grid min-h-32 flex-auto content-start gap-4 overflow-y-auto px-2 py-1">{children}</div>
      <div className="flex shrink-0 gap-2 pt-1">
        <button type="button" className={softPopup.primary} disabled={saving} onClick={() => void onSave()}>{saving && <Loader2 className="h-5 w-5 animate-spin" />}{saveLabel || tr("حفظ")}</button>
        <button type="button" className={softPopup.secondary} disabled={saving} onClick={() => guarded(onClose)}>{tr("إغلاق")}</button>
      </div>
      <ConfirmDialogYesNo useAppDialog showBack visible={pending !== null} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")}
        onConfirm={() => { const action = pending; setPending(null); void onSave().then((ok) => { if (ok) action?.() }) }}
        onCancel={() => { const action = pending; setPending(null); action?.() }} onBack={() => setPending(null)} onDismiss={() => setPending(null)} />
    </DialogContent>
  </Dialog>
}

/** شريط تقدّم مع النسبة نصاً */
export function Progress({ value, target, label }: { value: number; target: number; label: string }) {
  const ratio = target > 0 ? (value / target) * 100 : 0
  return <div>
    <div className="flex items-baseline justify-between gap-2 text-sm"><span className="text-slate-500">{label}</span><b className="tabular-nums">{Math.round(ratio)}%</b></div>
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(ratio)} aria-valuemin={0} aria-valuemax={100} className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-full rounded-full bg-emerald-600" style={{ inlineSize: `${Math.min(100, Math.max(0, ratio))}%` }} /></div>
    <div dir="ltr" className="mt-1 text-end text-xs tabular-nums text-slate-500">{money(value)} / {money(target)}</div>
  </div>
}
