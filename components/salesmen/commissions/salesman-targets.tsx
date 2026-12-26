"use client"

import { tr } from "@/lib/i18n"
import { useState } from "react"
import { CalendarPlus, Pencil, Target, Trash2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { CommissionPage, commissionPost, Empty, errorText, Field, FilterBar, FormDialog, monthRange, NumberInput, Panel, Pick, Progress, shortDate, today, useCommissionMeta, useCommissionView, useFilters, type CommissionMeta, type Row } from "./commission-shared"

// أهداف المندوبين: بطاقة لكل هدف مع ما تحقق فعلاً خلال فترته، وتكرار الهدف للشهر التالي بضغطة.
type Form = { id: number | null; salesman_id: string; branch_id: string; currency_id: string; period_from: string; period_to: string; sales_target: string; collection_target: string; profit_target: string }
const METRICS = [["sales", "المبيعات"], ["collection", "التحصيل"], ["profit", "الربح"]] as const
const amount = (value: unknown) => (Number(value) > 0 ? String(value) : "")
const toForm = (row: Row): Form => ({ id: Number(row.id), salesman_id: String(row.salesman_id), branch_id: String(row.branch_id), currency_id: String(row.currency_id), period_from: shortDate(row.period_from), period_to: shortDate(row.period_to), sales_target: amount(row.sales_target), collection_target: amount(row.collection_target), profit_target: amount(row.profit_target) })
/** الشهر الذي يلي نهاية الهدف كاملاً */
const nextMonth = (to: string): [string, string] => { const [year, month] = to.split("-").map(Number); const format = (date: Date) => date.toLocaleDateString("en-CA"); return [format(new Date(year, month, 1)), format(new Date(year, month + 1, 0))] }

function TargetDialog({ initial, meta, onClose, onSaved }: { initial: Form; meta: CommissionMeta; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState(initial)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const patch = (values: Partial<Form>) => { setForm((current) => ({ ...current, ...values })); setDirty(true); setError("") }
  const save = async () => {
    const problems: string[] = []
    if (!form.salesman_id) problems.push(tr("اختر المندوب"))
    if (!form.branch_id || !form.currency_id) problems.push(tr("اختر الفرع والعملة"))
    if (!form.period_from || !form.period_to || form.period_from > form.period_to) problems.push(tr("فترة الهدف غير صالحة"))
    if (!METRICS.some(([key]) => Number(form[`${key}_target`]) > 0)) problems.push(tr("أدخل هدفاً واحداً على الأقل"))
    if (problems.length) { setError(problems.join(" · ")); return false }
    setSaving(true); setError("")
    try { await commissionPost("save_target", form); onSaved(); return true } catch (cause) { setError(errorText(cause)); return false } finally { setSaving(false) }
  }
  return <FormDialog open icon={<Target />} title={form.id ? tr("تعديل الهدف") : tr("هدف جديد")} dirty={dirty} saving={saving} error={error} onSave={save} onClose={onClose}>
    <Field label={`${tr("المندوب")} *`}><Pick value={form.salesman_id} onChange={(salesman_id) => patch({ salesman_id })} rows={meta.salesmen} /></Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={`${tr("من تاريخ")} *`}><Input type="date" className="h-10" value={form.period_from} onChange={(event) => patch({ period_from: event.target.value })} /></Field>
      <Field label={`${tr("إلى تاريخ")} *`}><Input type="date" className="h-10" value={form.period_to} onChange={(event) => patch({ period_to: event.target.value })} /></Field>
      <Field label={`${tr("الفرع")} *`}><Pick value={form.branch_id} onChange={(branch_id) => patch({ branch_id })} rows={meta.branches} /></Field>
      <Field label={`${tr("العملة")} *`}><Pick value={form.currency_id} onChange={(currency_id) => patch({ currency_id })} rows={meta.currencies} /></Field>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">{METRICS.map(([key, label]) => <Field key={key} label={tr("هدف {0}", tr(label))}><NumberInput value={form[`${key}_target`]} onChange={(value) => patch({ [`${key}_target`]: value })} /></Field>)}</div>
    <small className="text-xs text-slate-500">{tr("يكفي هدف واحد؛ اترك الباقي فارغاً")}</small>
  </FormDialog>
}

export default function SalesmanTargets() {
  const { meta, metaError } = useCommissionMeta()
  const { filters, patch } = useFilters()
  const { data, loading, error, reload } = useCommissionView<{ rows: Row[] }>("targets", filters)
  const [form, setForm] = useState<Form | null>(null)
  const [remove, setRemove] = useState<Row | null>(null)
  const [message, setMessage] = useState("")
  const [notice, setNotice] = useState("")
  const rows = data?.rows || []
  const create = () => { const [period_from, period_to] = monthRange(0); setNotice(""); setForm({ id: null, salesman_id: filters.salesman_id, branch_id: filters.branch_id || String(meta.branches[0]?.id || ""), currency_id: String(meta.currencies[0]?.id || ""), period_from, period_to, sales_target: "", collection_target: "", profit_target: "" }) }
  const repeat = (row: Row) => { const [period_from, period_to] = nextMonth(shortDate(row.period_to)); setNotice(""); setForm({ ...toForm(row), id: null, period_from, period_to }) }
  const confirmRemove = async () => {
    const row = remove; setRemove(null); setMessage(""); setNotice("")
    if (row) try { await commissionPost("delete_target", { id: row.id }); setNotice(tr("تم حذف الهدف")); await reload() } catch (cause) { setMessage(errorText(cause)) }
  }
  const daysLeft = (row: Row) => { const days = Math.round((Date.parse(shortDate(row.period_to)) - Date.parse(today())) / 86_400_000); return shortDate(row.period_from) > today() ? tr("لم يبدأ بعد") : days < 0 ? tr("انتهى") : days === 0 ? tr("آخر يوم") : tr("باقي {0} يوم", days) }
  const icon = "grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100"
  return <CommissionPage section="salesman-targets" title={tr("أهداف المندوبين")} subtitle={tr("ضع هدفاً لكل مندوب وتابع ما تحقق منه")} icon={Target} addLabel={tr("هدف جديد")} onNew={create} loading={loading} onRefresh={() => void reload()} error={message || error || metaError} notice={notice}>
    <FilterBar filters={filters} patch={patch} meta={meta} />
    <Panel>{rows.length ? <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-3">{rows.map((row) => <article key={row.id} className="flex flex-col gap-3 rounded-2xl border p-4">
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate font-bold">{row.salesman_name}</h3><p className="text-xs leading-5 text-slate-500">{shortDate(row.period_from)} – {shortDate(row.period_to)}<br />{row.branch_name} · {row.currency_code}</p></div><span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">{daysLeft(row)}</span></div>
      <div className="grid flex-1 content-start gap-3">{METRICS.filter(([key]) => Number(row[`${key}_target`]) > 0).map(([key, label]) => <Progress key={key} label={tr(label)} value={Number(row[`actual_${key}`])} target={Number(row[`${key}_target`])} />)}</div>
      <div className="flex items-center gap-1 border-t pt-2"><button type="button" onClick={() => repeat(row)} className="me-auto inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-bold text-emerald-700 hover:bg-emerald-50"><CalendarPlus className="h-4 w-4" />{tr("تكرار للشهر التالي")}</button>
        <button type="button" title={tr("تعديل")} aria-label={tr("تعديل")} className={icon} onClick={() => { setNotice(""); setForm(toForm(row)) }}><Pencil className="h-4 w-4" /></button><button type="button" title={tr("حذف")} aria-label={tr("حذف")} className={`${icon} text-rose-600`} onClick={() => setRemove(row)}><Trash2 className="h-4 w-4" /></button></div>
    </article>)}</div> : <Empty>{loading ? tr("جاري التحميل...") : tr("لا أهداف في هذه الفترة — اضغط «هدف جديد»")}</Empty>}</Panel>
    {form && <TargetDialog initial={form} meta={meta} onClose={() => setForm(null)} onSaved={() => { setForm(null); setNotice(tr("تم حفظ الهدف")); void reload() }} />}
    <ConfirmDialogYesNo useAppDialog visible={remove !== null} title={tr("حذف الهدف")} message={tr("حذف هدف {0}؟", remove?.salesman_name || "")} onConfirm={() => void confirmRemove()} onCancel={() => setRemove(null)} onDismiss={() => setRemove(null)} />
  </CommissionPage>
}
