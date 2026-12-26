"use client"

import { tr } from "@/lib/i18n"
import { calculateCommission, type CommissionBasis, type CommissionRule } from "@/lib/salesman-commission"
import { useMemo, useState } from "react"
import { ChevronDown, CircleDollarSign, Copy, HandCoins, Layers, Pause, Pencil, Play, Plus, ShoppingCart, Trash2, TrendingUp, UserCheck, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { CommissionPage, commissionPost, Empty, errorText, Field, FormDialog, money, monthRange, NumberInput, openSection, Panel, percent, Pick, shortDate, useCommissionMeta, useCommissionView, type CommissionMeta, type Row } from "./commission-shared"

// قواعد العمولات: كل قاعدة تُقرأ كجملة واضحة. النافذة ثلاث خطوات (لمن؟ على ماذا؟ متى؟) مع مثال محسوب بنفس معادلة الاحتساب.
type Tier = { threshold: string; rate: string }
type Form = { id: number | null; name: string; salesman_id: string; basis: CommissionBasis; tier_metric: string; commission_percent: string; tiers: Tier[]; customer_id: string; item_id: string; item_group_id: string; warehouse_id: string; branch_id: string; currency_id: string; minimum_sales: string; effective_from: string; effective_to: string }
const BASES: { id: CommissionBasis; title: string; hint: string; icon: LucideIcon }[] = [
  { id: "sales", title: "على المبيعات", hint: "نسبة من صافي الفاتورة", icon: ShoppingCart },
  { id: "gross_profit", title: "على الربح", hint: "نسبة من البيع ناقص الكلفة", icon: TrendingUp },
  { id: "collection", title: "على التحصيل", hint: "نسبة مما دفعه العميل", icon: HandCoins },
  { id: "tiered", title: "شرائح", hint: "النسبة تكبر كلما باع أكثر", icon: Layers },
]
const METRICS = [
  { id: "sales", name: "مجموع مبيعات الفترة" }, { id: "sales_target", name: "نسبة تحقيق هدف المبيعات" },
  { id: "profit_target", name: "نسبة تحقيق هدف الربح" }, { id: "collection_target", name: "نسبة تحقيق هدف التحصيل" },
]
const CONDITIONS = [["customer_name", "العميل"], ["item_name", "الصنف"], ["item_group_name", "المجموعة"], ["warehouse_name", "المستودع"], ["branch_name", "الفرع"], ["currency_code", "العملة"]] as const
const text = (value: unknown) => (value == null ? "" : String(value))
const toForm = (row?: Row): Form => ({
  id: row ? Number(row.id) : null, name: text(row?.name), salesman_id: text(row?.salesman_id), basis: row?.basis || "sales", tier_metric: row?.tier_metric || "sales", commission_percent: row?.commission_percent ? text(row.commission_percent) : "",
  tiers: row?.tiers?.length ? row.tiers.map((tier: Row) => ({ threshold: text(tier.threshold), rate: text(tier.rate) })) : [{ threshold: "0", rate: "" }, { threshold: "", rate: "" }],
  customer_id: text(row?.customer_id), item_id: text(row?.item_id), item_group_id: text(row?.item_group_id), warehouse_id: text(row?.warehouse_id), branch_id: text(row?.branch_id), currency_id: text(row?.currency_id),
  minimum_sales: Number(row?.minimum_sales) > 0 ? text(row!.minimum_sales) : "", effective_from: shortDate(row?.effective_from) || monthRange(0)[0], effective_to: shortDate(row?.effective_to),
})
const usedTiers = (tiers: Tier[]) => tiers.filter((tier) => tier.threshold !== "" || tier.rate !== "")

/** وصف القاعدة بجملة: «5% من صافي المبيعات» أو «من 0: 1% · من 10,000: 2%» */
function describe(row: Row) {
  if (row.basis === "tiered") {
    const target = row.tier_metric && row.tier_metric !== "sales"
    return `${tr(METRICS.find((metric) => metric.id === (row.tier_metric || "sales"))!.name)} — ${(row.tiers || []).map((tier: Row) => tr("من {0}: {1}", target ? percent(tier.threshold) : Number(tier.threshold).toLocaleString("en-US"), percent(tier.rate))).join(" · ")}`
  }
  return row.basis === "gross_profit" ? tr("{0} من الربح", percent(row.commission_percent)) : row.basis === "collection" ? tr("{0} من المبالغ المحصّلة", percent(row.commission_percent)) : tr("{0} من صافي المبيعات", percent(row.commission_percent))
}

function RuleDialog({ initial, meta, onClose, onSaved }: { initial: Form; meta: CommissionMeta; onClose: () => void; onSaved: (notice: string) => void }) {
  const [form, setForm] = useState(initial)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [more, setMore] = useState(Boolean(initial.customer_id || initial.item_id || initial.item_group_id || initial.warehouse_id || initial.branch_id || initial.currency_id || initial.minimum_sales))
  const [sample, setSample] = useState("10000")
  const [sampleLevel, setSampleLevel] = useState("100")
  const patch = (values: Partial<Form>) => { setForm((current) => ({ ...current, ...values })); setDirty(true); setError("") }
  const tiered = form.basis === "tiered", onTarget = tiered && form.tier_metric !== "sales", collection = form.basis === "collection"
  const tiers = usedTiers(form.tiers).map((tier) => ({ threshold: Number(tier.threshold), rate: Number(tier.rate) }))
  const salesman = meta.salesmen.find((row) => String(row.id) === form.salesman_id)?.name
  const autoName = `${salesman || tr("كل المندوبين")} — ${tr(BASES.find((basis) => basis.id === form.basis)!.title)}`
  const amount = Number(sample) || 0
  const example = calculateCommission({ basis: form.basis, commission_percent: Number(form.commission_percent) || 0, tiers } as CommissionRule, { sales: amount, grossProfit: amount, collected: amount }, 1, onTarget ? Number(sampleLevel) || 0 : amount)
  const setTier = (index: number, values: Partial<Tier>) => patch({ tiers: form.tiers.map((tier, position) => (position === index ? { ...tier, ...values } : tier)) })
  const save = async () => {
    const problems: string[] = []
    if (tiered) {
      const used = usedTiers(form.tiers)
      if (!used.length) problems.push(tr("أضف شريحة واحدة على الأقل"))
      if (used.some((tier) => tier.threshold === "" || tier.rate === "")) problems.push(tr("أكمل الحد والنسبة في كل شريحة"))
      if (used.some((tier) => Number(tier.rate) > 100)) problems.push(tr("نسبة الشريحة لا تتجاوز 100"))
    } else if (!(Number(form.commission_percent) > 0 && Number(form.commission_percent) <= 100)) problems.push(tr("أدخل نسبة العمولة بين 0 و 100"))
    if (!form.effective_from) problems.push(tr("حدد تاريخ بداية القاعدة"))
    if (form.effective_to && form.effective_to < form.effective_from) problems.push(tr("تاريخ النهاية قبل تاريخ البداية"))
    if (problems.length) { setError(problems.join(" · ")); return false }
    setSaving(true); setError("")
    try {
      await commissionPost("save_rule", { ...form, name: form.name.trim() || autoName, tiers, commission_percent: Number(form.commission_percent) || 0, minimum_sales: Number(form.minimum_sales) || 0 })
      onSaved(tr("تم حفظ القاعدة. لتطبيقها على عمولات محسوبة وغير معتمدة أعد الاحتساب")); return true
    } catch (cause) { setError(errorText(cause)); return false } finally { setSaving(false) }
  }
  const step = "text-base font-bold text-slate-900 dark:text-white"
  return <FormDialog open icon={<CircleDollarSign />} title={form.id ? tr("تعديل قاعدة العمولة") : tr("قاعدة عمولة جديدة")} dirty={dirty} saving={saving} error={error} onSave={save} onClose={onClose} width="max-w-3xl">
    <section className="grid gap-3"><h3 className={step}>{tr("1. لمن هذه العمولة؟")}</h3><Pick value={form.salesman_id} onChange={(salesman_id) => patch({ salesman_id })} rows={meta.salesmen} all={tr("كل المندوبين")} /></section>
    <section className="grid gap-3"><h3 className={step}>{tr("2. على ماذا تُحسب؟")}</h3>
      <div role="radiogroup" className="grid grid-cols-2 gap-2 sm:grid-cols-4">{BASES.map((basis) => <button key={basis.id} type="button" role="radio" aria-checked={form.basis === basis.id} onClick={() => patch({ basis: basis.id })} className={`rounded-2xl border-2 p-3 text-start transition ${form.basis === basis.id ? "border-emerald-600 bg-emerald-50 text-slate-900" : "border-slate-200 hover:border-emerald-300"}`}><basis.icon className="mb-1.5 h-5 w-5 text-emerald-700" /><b className="block text-sm">{tr(basis.title)}</b><small className="text-xs leading-5 text-slate-500">{tr(basis.hint)}</small></button>)}</div>
      {!tiered ? <Field label={tr("النسبة %")}><NumberInput value={form.commission_percent} onChange={(commission_percent) => patch({ commission_percent })} /></Field> : <>
        <Field label={tr("الشريحة تُحدَّد حسب")} hint={onTarget ? tr("يلزم هدف للمندوب يغطي الفترة كاملة (شاشة أهداف المندوبين)") : undefined}><Pick value={form.tier_metric} onChange={(tier_metric) => patch({ tier_metric })} rows={METRICS.map((metric) => ({ id: metric.id, name: tr(metric.name) }))} /></Field>
        <div className="grid gap-2">
          <div className="grid grid-cols-[1fr_1fr_40px] gap-2 text-sm font-semibold text-slate-600"><span>{onTarget ? tr("ابتداءً من تحقيق %") : tr("ابتداءً من مبيعات")}</span><span>{tr("النسبة %")}</span><span /></div>
          {form.tiers.map((tier, index) => <div key={index} className="grid grid-cols-[1fr_1fr_40px] gap-2"><NumberInput label={tr("حد الشريحة {0}", index + 1)} value={tier.threshold} onChange={(threshold) => setTier(index, { threshold })} /><NumberInput label={tr("نسبة الشريحة {0}", index + 1)} value={tier.rate} onChange={(rate) => setTier(index, { rate })} /><button type="button" aria-label={tr("حذف الشريحة")} onClick={() => patch({ tiers: form.tiers.filter((_, position) => position !== index) })} className="grid place-items-center rounded-xl text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button></div>)}
          <button type="button" className="inline-flex w-fit items-center gap-1 rounded-lg px-2 py-1 text-sm font-bold text-emerald-700 hover:bg-emerald-50" onClick={() => patch({ tiers: [...form.tiers, { threshold: "", rate: "" }] })}><Plus className="h-4 w-4" />{tr("إضافة شريحة")}</button>
          <small className="text-xs leading-5 text-slate-500">{tr("عند الوصول لشريحة أعلى تُطبَّق نسبتها على كل مبيعات الفترة، لا على الزيادة فقط")}</small>
        </div></>}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-slate-50 p-3 text-sm dark:bg-slate-900"><b>{tr("جرّب:")}</b><span>{collection ? tr("تحصيل بمبلغ") : form.basis === "gross_profit" ? tr("ربح بمبلغ") : tr("مبيعات بمبلغ")}</span><div className="w-32"><NumberInput label={tr("مبلغ التجربة")} value={sample} onChange={setSample} /></div>
        {onTarget && <><span>{tr("وتحقيق هدف %")}</span><div className="w-20"><NumberInput label={tr("نسبة تحقيق الهدف")} value={sampleLevel} onChange={setSampleLevel} /></div></>}<span>{tr("← عمولة")}</span><b dir="ltr" className="text-lg tabular-nums text-emerald-700">{money(example.amount)}</b><span className="text-slate-500">({percent(example.rate)})</span></div>
    </section>
    <section className="grid gap-3"><h3 className={step}>{tr("3. متى تسري؟")}</h3><div className="grid gap-3 sm:grid-cols-2"><Field label={tr("من تاريخ")}><Input type="date" className="h-10" value={form.effective_from} onChange={(event) => patch({ effective_from: event.target.value })} /></Field><Field label={tr("حتى تاريخ (اختياري)")}><Input type="date" className="h-10" value={form.effective_to} onChange={(event) => patch({ effective_to: event.target.value })} /></Field></div></section>
    <section className="grid gap-3"><button type="button" aria-expanded={more} onClick={() => setMore((value) => !value)} className="flex items-center gap-2 text-sm font-bold text-emerald-700"><ChevronDown className={`h-4 w-4 transition ${more ? "rotate-180" : ""}`} />{tr("شروط إضافية واسم القاعدة (اختياري)")}</button>
      {more && <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("اسم القاعدة")} hint={tr("إن تُرك فارغاً: {0}", autoName)} wide><Input className="h-10" maxLength={160} value={form.name} onChange={(event) => patch({ name: event.target.value })} /></Field>
        <Field label={tr("العميل")}><Pick value={form.customer_id} onChange={(customer_id) => patch({ customer_id })} rows={meta.customers || []} all={tr("كل العملاء")} /></Field>
        {!collection && <><Field label={tr("الصنف")}><Pick value={form.item_id} onChange={(item_id) => patch({ item_id })} rows={meta.products || []} all={tr("كل الأصناف")} /></Field>
          <Field label={tr("مجموعة الصنف")}><Pick value={form.item_group_id} onChange={(item_group_id) => patch({ item_group_id })} rows={meta.groups || []} all={tr("كل المجموعات")} /></Field>
          <Field label={tr("المستودع")}><Pick value={form.warehouse_id} onChange={(warehouse_id) => patch({ warehouse_id })} rows={meta.warehouses || []} all={tr("كل المستودعات")} /></Field></>}
        <Field label={tr("الفرع")}><Pick value={form.branch_id} onChange={(branch_id) => patch({ branch_id })} rows={meta.branches} all={tr("كل الفروع")} /></Field>
        <Field label={tr("العملة")}><Pick value={form.currency_id} onChange={(currency_id) => patch({ currency_id })} rows={meta.currencies} all={tr("كل العملات")} /></Field>
        <Field label={collection ? tr("أقل مبلغ محصّل") : tr("أقل مبيعات في الفترة لاستحقاق العمولة")}><NumberInput value={form.minimum_sales} onChange={(minimum_sales) => patch({ minimum_sales })} /></Field>
      </div>}</section>
  </FormDialog>
}

export default function CommissionRules() {
  const { meta, metaError } = useCommissionMeta(true)
  const { data, loading, error, reload } = useCommissionView<{ rows: Row[] }>("rules", {})
  const [form, setForm] = useState<Form | null>(null)
  const [stopped, setStopped] = useState(false)
  const [confirm, setConfirm] = useState<Row | null>(null)
  const [message, setMessage] = useState("")
  const [notice, setNotice] = useState("")
  const rows = useMemo(() => (data?.rows || []).filter((row) => row.is_active !== stopped), [data, stopped])
  const cards = meta.salesmen.filter((row) => Number(row.sales_commission_percent) > 0 || Number(row.collection_commission_percent) > 0)
  const toggle = async (row: Row) => {
    setConfirm(null); setMessage(""); setNotice("")
    try { await commissionPost("set_rule_active", { id: row.id, is_active: !row.is_active }); setNotice(row.is_active ? tr("تم إيقاف القاعدة") : tr("تم تفعيل القاعدة")); await reload() } catch (cause) { setMessage(errorText(cause)) }
  }
  const action = "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"
  return <CommissionPage section="commission-rules" title={tr("قواعد العمولات")} subtitle={tr("حدد كم يستحق المندوب، وعلى ماذا")} icon={CircleDollarSign} addLabel={tr("قاعدة جديدة")} onNew={() => { setNotice(""); setForm(toForm()) }} loading={loading} onRefresh={() => void reload()} error={message || error || metaError} notice={notice}>
    <Panel title={stopped ? tr("القواعد المتوقفة") : tr("القواعد السارية")} hint={tr("إن انطبقت أكثر من قاعدة على نفس البيع تُطبَّق الأكثر تحديداً (مندوب + عميل قبل مندوب فقط)، وعند التساوي الأحدث")}
      actions={<button type="button" aria-pressed={stopped} onClick={() => setStopped((value) => !value)} className="text-sm font-bold text-emerald-700 hover:underline">{stopped ? tr("عرض القواعد السارية") : tr("عرض المتوقفة")}</button>}>
      {rows.length ? <div className="grid gap-2">{rows.map((row) => <article key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border p-3 md:p-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">{(() => { const Icon = BASES.find((basis) => basis.id === row.basis)?.icon || CircleDollarSign; return <Icon className="h-5 w-5" /> })()}</span>
        <div className="min-w-[220px] flex-1"><b className="block">{row.salesman_name || tr("كل المندوبين")}: {describe(row)}</b>
          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500"><span>{row.name}</span>{CONDITIONS.filter(([key]) => row[key]).map(([key, label]) => <span key={key} className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">{tr(label)}: {row[key]}</span>)}
            {Number(row.minimum_sales) > 0 && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">{tr("الحد الأدنى {0}", money(row.minimum_sales))}</span>}
            <span>{row.effective_to ? tr("من {0} حتى {1}", shortDate(row.effective_from), shortDate(row.effective_to)) : tr("من {0}", shortDate(row.effective_from))}</span>{row.used_count > 0 && <span>· {tr("{0} عمولة", row.used_count)}</span>}</span></div>
        <div className="flex flex-wrap gap-1">{row.is_active && <button type="button" className={action} onClick={() => { setNotice(""); setForm(toForm(row)) }}><Pencil className="h-4 w-4" />{tr("تعديل")}</button>}
          <button type="button" className={action} onClick={() => { setNotice(""); setForm({ ...toForm(row), id: null, name: "" }) }}><Copy className="h-4 w-4" />{tr("نسخ")}</button>
          <button type="button" className={action} onClick={() => (row.is_active ? setConfirm(row) : void toggle(row))}>{row.is_active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{row.is_active ? tr("إيقاف") : tr("تفعيل")}</button></div>
      </article>)}</div> : <Empty>{loading ? tr("جاري التحميل...") : stopped ? tr("لا توجد قواعد متوقفة") : <>{tr("لا توجد قواعد بعد. أضف قاعدة واحدة لكل المندوبين لتبدأ.")}<br /><Button className="mt-2 bg-emerald-700 text-white hover:bg-emerald-800" onClick={() => setForm(toForm())}><Plus className="me-2 h-4 w-4" />{tr("قاعدة جديدة")}</Button></>}</Empty>}
    </Panel>
    {!stopped && cards.length > 0 && <Panel title={tr("نسب من بطاقة المندوب")} hint={tr("تُستعمل تلقائياً للمندوب الذي لا توجد له قاعدة باسمه، وتتقدم على قواعد «كل المندوبين»")} actions={<button type="button" onClick={() => openSection("salesmen")} className="text-sm font-bold text-emerald-700 hover:underline">{tr("فتح بطاقات المندوبين")}</button>}>
      <div className="flex flex-wrap gap-2">{cards.map((row) => <span key={row.id} className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm"><UserCheck className="h-4 w-4 text-emerald-700" /><b>{row.name}</b>{Number(row.sales_commission_percent) > 0 && <span>{tr("بيع {0}", percent(row.sales_commission_percent))}</span>}{Number(row.collection_commission_percent) > 0 && <span>{tr("تحصيل {0}", percent(row.collection_commission_percent))}</span>}</span>)}</div>
    </Panel>}
    {form && <RuleDialog initial={form} meta={meta} onClose={() => setForm(null)} onSaved={(value) => { setForm(null); setNotice(value); void reload() }} />}
    <ConfirmDialogYesNo useAppDialog visible={confirm !== null} title={tr("إيقاف القاعدة")} message={tr("إيقاف القاعدة «{0}»؟ العمولات المعتمدة سابقاً لا تتأثر.", confirm?.name || "")} onConfirm={() => confirm && void toggle(confirm)} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
  </CommissionPage>
}
