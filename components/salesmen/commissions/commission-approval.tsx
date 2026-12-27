"use client"

import { tr } from "@/lib/i18n"
import { useMemo, useState } from "react"
import { BadgeCheck, Check, Calculator, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { BASIS_LABELS, CommissionPage, commissionPost, Empty, errorText, FilterBar, money, openSection, Panel, shortDate, SOURCE_LABELS, StatusBadge, statusLabel, statusOf, useCommissionMeta, useCommissionView, useFilters, type Row } from "./commission-shared"

// الاحتساب والاعتماد: زر واحد يحسب الشهر، ثم اعتماد كل مندوب دفعة واحدة أو سطراً سطراً. إعادة الاحتساب تستبدل غير المعتمد فقط.
type Decision = { action: "approve" | "cancel"; ids: number[]; message: string }
const TABS = ["pending", "approved", "partial", "paid", "cancelled"] as const

export default function CommissionApproval() {
  const { meta, metaError } = useCommissionMeta()
  const { filters, patch } = useFilters()
  const { data, loading, error, reload } = useCommissionView<{ rows: Row[] }>("transactions", filters)
  const [tab, setTab] = useState<(typeof TABS)[number]>("pending")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [notice, setNotice] = useState("")
  const [warnings, setWarnings] = useState<{ text: string; label: string; section: string }[]>([])
  const [decision, setDecision] = useState<Decision | null>(null)
  const all = useMemo(() => (data?.rows || []).map((row): Row => ({ ...row, view_status: statusOf(row) })), [data])
  const rows = useMemo(() => all.filter((row) => row.view_status === tab), [all, tab])
  const groups = useMemo(() => {
    const map = new Map<string, Row>()
    for (const row of all) if (row.view_status === "pending") {
      const key = `${row.salesman_id}:${row.currency_id}`
      const group = map.get(key) || { key, name: row.salesman_name, currency: row.currency_code, sale: 0, returned: 0, collected: 0, total: 0, ids: [] as number[] }
      group[row.source_type === "return" ? "returned" : row.source_type === "collection" ? "collected" : "sale"] += Number(row.final_commission)
      group.total += Number(row.final_commission); group.ids.push(Number(row.id)); map.set(key, group)
    }
    return [...map.values()].sort((a, b) => b.total - a.total)
  }, [all])

  const run = async (work: () => Promise<string>) => {
    setBusy(true); setMessage(""); setNotice("")
    try { setNotice(await work()); await reload() } catch (cause) { setMessage(errorText(cause)) } finally { setBusy(false) }
  }
  const calculate = () => run(async () => {
    setWarnings([])
    const result = await commissionPost("calculate", { from: filters.from, to: filters.to, salesman_id: filters.salesman_id, scope_branch_id: filters.branch_id })
    const next: typeof warnings = []
    if (result.without_rule.length) next.push({ text: tr("مبيعات بلا قاعدة عمولة للمندوبين: {0}", result.without_rule.join("، ")), label: tr("أضف قاعدة"), section: "commission-rules" })
    if (result.pending_settlements) next.push({ text: tr("{0} تسديد فاتورة لم يُربط بعد، فلن تدخل عمولة تحصيله", result.pending_settlements), label: tr("اربط المقبوضات"), section: "commission-collections" })
    setWarnings(next); setTab("pending")
    return result.calculated ? tr("تم احتساب {0} عمولة — راجعها ثم اعتمدها", result.calculated) : tr("لا توجد حركات جديدة لاحتسابها في هذه الفترة")
  })
  const decide = () => {
    const current = decision
    setDecision(null)
    if (current) void run(async () => { await commissionPost(current.action, { ids: current.ids }); return current.action === "approve" ? tr("تم اعتماد {0} عمولة — أصبحت جاهزة للصرف", current.ids.length) : tr("تم إلغاء العمولة") })
  }
  const approve = (ids: number[], text: string) => setDecision({ action: "approve", ids, message: text })
  const columns: ReportGridColumn<Row>[] = useMemo(() => [
    { key: "decide", label: tr("إجراء"), width: 95, visible: tab === "pending", value: () => "", render: (row) => <div className="flex gap-1">
      <button type="button" title={tr("اعتماد")} aria-label={tr("اعتماد")} className="inline-flex items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-50" onClick={() => approve([Number(row.id)], tr("اعتماد عمولة {0} للمندوب {1}؟", money(row.final_commission), row.salesman_name))}><Check className="h-4 w-4" /></button>
      <button type="button" title={tr("إلغاء")} aria-label={tr("إلغاء")} className="inline-flex items-center justify-center rounded-lg text-rose-700 hover:bg-rose-50" onClick={() => setDecision({ action: "cancel", ids: [Number(row.id)], message: tr("إلغاء عمولة {0} للمندوب {1}؟ لن تُحسب هذه الحركة مرة أخرى.", money(row.final_commission), row.salesman_name) })}><X className="h-4 w-4" /></button>
    </div> },
    { key: "invoice_date", label: tr("التاريخ"), width: 105, value: (row) => shortDate(row.invoice_date) },
    { key: "salesman_name", label: tr("المندوب"), width: 145 },
    { key: "source_type", label: tr("الحركة"), width: 80, value: (row) => tr(SOURCE_LABELS[row.source_type] || row.source_type) },
    { key: "invoice_code", label: tr("الفاتورة"), width: 130 },
    { key: "customer_name", label: tr("العميل"), width: 150 },
    { key: "item_name", label: tr("الصنف"), width: 150 },
    { key: "base", label: tr("المبلغ المحتسب عليه"), type: "number", width: 140, value: (row) => (row.source_type === "collection" ? row.collected_amount : row.commission_basis === "gross_profit" ? row.gross_profit : row.net_sales) },
    { key: "commission_rate", label: tr("النسبة %"), type: "number", width: 85 },
    { key: "final_commission", label: tr("العمولة"), type: "number", width: 110 },
    { key: "currency_code", label: tr("العملة"), width: 75 },
    { key: "rule_name", label: tr("القاعدة"), width: 160, value: (row) => row.rule_name || (row.rule_id < 0 ? tr("نسبة بطاقة المندوب") : tr(BASIS_LABELS[row.commission_basis] || "")) },
    { key: "view_status", label: tr("الحالة"), width: 135, value: (row) => statusLabel(row.view_status), render: (row) => <StatusBadge status={row.view_status} /> },
  ], [tab])

  return <CommissionPage section="commission-approval" title={tr("احتساب واعتماد العمولات")} subtitle={tr("احسب عمولات الشهر بضغطة، راجعها، ثم اعتمدها")} icon={Calculator} loading={loading} onRefresh={() => void reload()} error={message || error || metaError} notice={notice}>
    <FilterBar filters={filters} patch={patch} meta={meta}>
      <Button onClick={() => void calculate()} disabled={busy} className="h-10 rounded-xl bg-emerald-700 px-5 font-bold text-white hover:bg-emerald-800">{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Calculator className="me-2 h-4 w-4" />}{tr("احتساب العمولات")}</Button>
      <p className="w-full text-xs leading-5 text-slate-500">{tr("احسب الشهر كاملاً: الشرائح والحد الأدنى تُقاس على مجموع الفترة المختارة. إعادة الاحتساب تحدّث غير المعتمد فقط، والمعتمد لا يتغير.")}</p>
    </FilterBar>
    {warnings.map((warning) => <div key={warning.section} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-900"><span>{warning.text}</span><button type="button" onClick={() => openSection(warning.section)} className="font-bold underline">{warning.label}</button></div>)}
    <Panel title={tr("بانتظار الاعتماد")} hint={tr("ملخص كل مندوب عن الفترة")} actions={groups.length > 1 && <Button variant="outline" disabled={busy} onClick={() => approve(groups.flatMap((group) => group.ids), tr("اعتماد كل العمولات المعروضة لـ {0} مندوب؟ لا يمكن التراجع عن الاعتماد.", new Set(groups.map((group) => String(group.key).split(":")[0])).size))}><BadgeCheck className="me-2 h-4 w-4" />{tr("اعتماد الجميع")}</Button>}>
      {groups.length ? <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-3">{groups.map((group) => <article key={group.key} className="flex flex-col gap-3 rounded-2xl border p-4">
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate font-bold">{group.name}</h3><span className="text-xs text-slate-500">{tr("{0} حركة", group.ids.length)}</span></div><div className="text-end"><b className="text-xl tabular-nums" dir="ltr">{money(group.total)}</b><small className="block text-xs text-slate-500">{group.currency}</small></div></div>
        <dl className="grid grid-cols-3 gap-2 text-center text-xs">{[[tr("بيع"), group.sale], [tr("تحصيل"), group.collected], [tr("مرتجعات"), group.returned]].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-2 dark:bg-slate-900"><dt className="text-slate-500">{label}</dt><dd dir="ltr" className="mt-0.5 font-bold tabular-nums">{money(value)}</dd></div>)}</dl>
        <Button disabled={busy} className="rounded-xl bg-emerald-700 font-bold text-white hover:bg-emerald-800" onClick={() => approve(group.ids, tr("اعتماد {0} {1} للمندوب {2}؟ لا يمكن التراجع عن الاعتماد.", money(group.total), group.currency, group.name))}><BadgeCheck className="me-2 h-4 w-4" />{tr("اعتماد")}</Button>
      </article>)}</div> : <Empty>{tr("لا شيء بانتظار الاعتماد في هذه الفترة — اضغط «احتساب العمولات» لحساب المبيعات والمقبوضات الجديدة")}</Empty>}
    </Panel>
    <Panel title={tr("تفاصيل الحركات")} actions={<div role="group" className="flex flex-wrap gap-1">{TABS.map((key) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${tab === key ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>{statusLabel(key)} ({all.filter((row) => row.view_status === key).length})</button>)}</div>}>
      <ReportGrid fillWidth key={tab} rows={rows} columns={columns} height="55vh" exportFileName="commissions" emptyText={tr("لا توجد عمولات بهذه الحالة")} />
    </Panel>
    <ConfirmDialogYesNo useAppDialog visible={decision !== null} title={decision?.action === "cancel" ? tr("إلغاء العمولة") : tr("اعتماد العمولات")} message={decision?.message} onConfirm={decide} onCancel={() => setDecision(null)} onDismiss={() => setDecision(null)} />
  </CommissionPage>
}
