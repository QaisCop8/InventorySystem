"use client"

import { tr } from "@/lib/i18n"
import { arabicIncludes } from "@/lib/arabic-search"
import { useEffect, useMemo, useState } from "react"
import { Banknote, FileText, History, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { CommissionPage, commissionGet, commissionPost, Empty, errorText, Field, FilterBar, FormDialog, money, NumberInput, openSection, Panel, Pick, SOURCE_LABELS, useCommissionMeta, useCommissionView, useFilters, type Row } from "./commission-shared"

// كشوف وصرف العمولات: رصيد كل مندوب (كل الفترات)، صرف مبلغ واحد من سند صرف يُوزَّع تلقائياً على أقدم العمولات، وكشف حساب للطباعة.
const ACTIONS: Record<string, string> = { approve: "اعتماد", post: "ترحيل", pay: "صرف", cancel: "إلغاء" }

function PayDialog({ row, onClose, onPaid }: { row: Row; onClose: () => void; onPaid: (notice: string) => void }) {
  const payable = Math.round(Number(row.payable) * 100) / 100
  const [vouchers, setVouchers] = useState<Row[] | null>(null)
  const [voucherId, setVoucherId] = useState("")
  const [amount, setAmount] = useState("")
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const amountFor = (voucher?: Row) => String(Math.min(payable, voucher ? Math.round(Number(voucher.remaining) * 100) / 100 : payable))
  useEffect(() => {
    let alive = true
    commissionGet<{ rows: Row[] }>("vouchers", { branch_id: row.branch_id, currency_id: row.currency_id }).then(({ rows }) => {
      if (!alive) return
      // اختيار تلقائي فقط لسند باسم المندوب نفسه (الأكبر رصيداً) — سند لحساب آخر يختاره المستخدم بنفسه
      const pick = rows.filter((voucher) => arabicIncludes(voucher.account_name, row.salesman_name)).sort((a, b) => b.remaining - a.remaining)[0]
      setVouchers(rows); setVoucherId(pick ? String(pick.id) : ""); setAmount(amountFor(pick))
    }).catch((cause) => { if (alive) { setVouchers([]); setError(errorText(cause)) } })
    return () => { alive = false }
  }, [row.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const voucher = vouchers?.find((item) => String(item.id) === voucherId)
  const save = async () => {
    const value = Number(amount), problems: string[] = []
    if (!voucher) problems.push(tr("اختر سند الصرف"))
    if (!(value > 0)) problems.push(tr("أدخل المبلغ المراد صرفه"))
    else if (value > payable + 0.009) problems.push(tr("المبلغ أكبر من المستحق للمندوب ({0})", money(payable)))
    else if (voucher && value > Number(voucher.remaining) + 0.009) problems.push(tr("المبلغ أكبر من المتبقي في سند الصرف ({0})", money(voucher.remaining)))
    if (problems.length) { setError(problems.join(" · ")); return false }
    setSaving(true); setError("")
    try {
      await commissionPost("pay", { salesman_id: row.salesman_id, branch_id: row.branch_id, currency_id: row.currency_id, payment_voucher_id: Number(voucherId), amount: value })
      onPaid(tr("تم صرف {0} {1} للمندوب {2}", money(value), row.currency_code, row.salesman_name)); return true
    } catch (cause) { setError(errorText(cause)); return false } finally { setSaving(false) }
  }
  return <FormDialog open icon={<Banknote />} title={tr("صرف عمولة")} subtitle={`${row.salesman_name}${row.branch_name ? ` · ${row.branch_name}` : ""}`} dirty={dirty} saving={saving} error={error} saveLabel={tr("صرف")} onSave={save} onClose={onClose} width="max-w-lg">
    <div className="rounded-2xl bg-emerald-50 p-4 text-center text-slate-900"><span className="text-sm text-slate-600">{tr("المستحق للصرف")}</span><b dir="ltr" className="block text-3xl tabular-nums">{money(payable)} <small className="text-base">{row.currency_code}</small></b></div>
    {vouchers && !vouchers.length ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">{tr("لا يوجد سند صرف معتمد متاح لهذا الفرع والعملة. أنشئ سند صرف للمندوب واعتمده، ثم عد إلى هنا.")}<br /><button type="button" className="font-bold underline" onClick={() => { onClose(); openSection("payment-vouchers") }}>{tr("فتح سندات الصرف")}</button></div>
      : <Field label={tr("سند الصرف")} hint={tr("السندات المعتمدة من نفس الفرع والعملة التي بقي فيها مبلغ")}>
        <Pick disabled={!vouchers} value={voucherId} onChange={(value) => { setVoucherId(value); setAmount(amountFor(vouchers?.find((item) => String(item.id) === value))); setDirty(true); setError("") }}
          rows={(vouchers || []).map((item) => ({ id: item.id, name: `${item.vch_code} · ${item.vch_date} · ${item.account_name || "—"} · ${tr("المتبقي {0}", money(item.remaining))}` }))} /></Field>}
    <Field label={tr("المبلغ")} hint={tr("يُوزَّع تلقائياً على أقدم العمولات المعتمدة")}><NumberInput value={amount} onChange={(value) => { setAmount(value); setDirty(true); setError("") }} /></Field>
  </FormDialog>
}

export default function CommissionPayouts() {
  const { meta, metaError } = useCommissionMeta()
  const { filters, patch } = useFilters()
  const { data, loading, error, reload } = useCommissionView<{ rows: Row[] }>("payables", { salesman_id: filters.salesman_id, branch_id: filters.branch_id })
  const [selectedKey, setSelectedKey] = useState("")
  const [paying, setPaying] = useState<Row | null>(null)
  const [notice, setNotice] = useState("")
  const [showLog, setShowLog] = useState(false)
  const balances = useMemo(() => (data?.rows || []).map((row): Row => ({ ...row, key: `${row.salesman_id}:${row.branch_id}:${row.currency_id}` })), [data])
  const selected = balances.find((row) => row.key === selectedKey) || balances[0]
  const statementView = useCommissionView<{ statement: Row | null }>("statement", { from: filters.from, to: filters.to, salesman_id: selected?.salesman_id, branch_id: selected?.branch_id, currency_id: selected?.currency_id }, Boolean(selected))
  const log = useCommissionView<{ rows: Row[] }>("audit", filters, showLog)
  const statement = selected ? statementView.data?.statement : null
  const lines = useMemo(() => {
    if (!statement) return []
    return [{ __kind: "opening", date: filters.from, type: tr("رصيد سابق"), balance: statement.opening }, ...statement.entries.map((entry: Row) => ({ ...entry, type: tr(SOURCE_LABELS[entry.type] || entry.type) }))]
  }, [statement, filters.from])
  const statementColumns: ReportGridColumn<Row>[] = useMemo(() => [
    { key: "date", label: tr("التاريخ"), width: 110 }, { key: "type", label: tr("الحركة"), width: 110 }, { key: "source", label: tr("المستند"), width: 140 },
    { key: "customer", label: tr("العميل"), width: 200, link: false },
    { key: "debit", label: tr("عمولة"), type: "number", width: 120, total: true }, { key: "credit", label: tr("مدفوع"), type: "number", width: 120, total: true }, { key: "balance", label: tr("الرصيد"), type: "number", width: 120 },
  ], [])
  const logColumns: ReportGridColumn<Row>[] = useMemo(() => [
    { key: "created_at", label: tr("الوقت"), width: 150, value: (row) => String(row.created_at).replace("T", " ").slice(0, 16) }, { key: "action", label: tr("الإجراء"), width: 100, value: (row) => tr(ACTIONS[row.action] || row.action) },
    { key: "salesman_name", label: tr("المندوب"), width: 160 }, { key: "invoice_code", label: tr("الفاتورة"), width: 140 },
    { key: "amount", label: tr("المبلغ"), type: "number", width: 110, value: (row) => row.details?.amount ?? row.final_commission }, { key: "currency_code", label: tr("العملة"), width: 80 }, { key: "user_name", label: tr("المستخدم"), width: 160 },
  ], [])

  return <CommissionPage section="commission-payouts" title={tr("كشوف وصرف العمولات")} subtitle={tr("كم يستحق كل مندوب الآن، وماذا استلم")} icon={Wallet} loading={loading || statementView.loading} error={error || metaError || statementView.error || log.error} notice={notice}
    onRefresh={() => { void reload(); if (selected) void statementView.reload(); if (showLog) void log.reload() }}
    actions={<Button variant="outline" aria-pressed={showLog} onClick={() => setShowLog((value) => !value)}><History className="me-2 h-4 w-4" />{showLog ? tr("إخفاء السجل") : tr("سجل الإجراءات")}</Button>}>
    <Panel title={tr("أرصدة المندوبين")} hint={tr("المستحق = العمولات المعتمدة بعد خصم المرتجعات، ناقص ما صُرف (كل الفترات)")}>
      {balances.length ? <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-3">{balances.map((row) => {
        const active = row.key === selected?.key, due = Number(row.payable)
        return <article key={row.key} className={`flex flex-col gap-3 rounded-2xl border-2 p-4 ${active ? "border-emerald-600" : "border-slate-200 dark:border-slate-800"}`}>
          <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate font-bold">{row.salesman_name}</h3><span className="text-xs text-slate-500">{row.branch_name}</span></div>
            <div className="text-end"><small className="block text-xs text-slate-500">{due < -0.009 ? tr("عليه للشركة") : tr("مستحق للصرف")}</small><b dir="ltr" className={`text-xl tabular-nums ${due < -0.009 ? "text-rose-700" : ""}`}>{money(Math.abs(due))}</b> <small className="text-xs text-slate-500">{row.currency_code}</small></div></div>
          <dl className="grid grid-cols-3 gap-2 text-center text-xs">{[[tr("معتمد"), row.approved], [tr("صُرف"), row.paid], [tr("غير معتمد"), row.pending]].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-2 dark:bg-slate-900"><dt className="text-slate-500">{label}</dt><dd dir="ltr" className="mt-0.5 font-bold tabular-nums">{money(value)}</dd></div>)}</dl>
          <div className="flex gap-2">{due > 0.009 && <Button className="flex-1 rounded-xl bg-emerald-700 font-bold text-white hover:bg-emerald-800" onClick={() => { setNotice(""); setPaying(row) }}><Banknote className="me-2 h-4 w-4" />{tr("صرف")}</Button>}
            <Button variant="outline" className="flex-1 rounded-xl" aria-pressed={active} onClick={() => setSelectedKey(row.key)}><FileText className="me-2 h-4 w-4" />{tr("كشف الحساب")}</Button></div>
        </article>
      })}</div> : <Empty>{loading ? tr("جاري التحميل...") : tr("لا توجد عمولات بعد — ابدأ من شاشة «الاحتساب والاعتماد»")}</Empty>}
    </Panel>
    <FilterBar filters={filters} patch={patch} meta={meta} />
    {selected && <Panel title={tr("كشف حساب {0}", selected.salesman_name)} hint={`${selected.branch_name || ""} · ${selected.currency_code || ""} · ${filters.from} – ${filters.to}`} actions={<Button variant="outline" onClick={(event) => void printReportFrom(event.currentTarget)}>{tr("طباعة")}</Button>}>
      {statement ? <><dl className="mb-3 grid grid-cols-2 gap-2 text-center text-sm md:grid-cols-5">{[[tr("رصيد سابق"), statement.opening], [tr("عمولات الفترة"), statement.earned], [tr("خصم مرتجعات"), statement.adjustments], [tr("المدفوع"), statement.paid], [tr("الرصيد"), statement.balance]].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900"><dt className="text-xs text-slate-500">{label}</dt><dd dir="ltr" className="mt-0.5 font-bold tabular-nums">{money(value)}</dd></div>)}</dl>
        <ReportGrid rows={lines} columns={statementColumns} height="50vh" exportFileName="commission-statement" rowClassName={(row) => (row.__kind === "opening" ? "report-row-opening" : undefined)} />
        <p className="mt-2 text-xs text-slate-500">{tr("رصيد الكشف يشمل العمولات غير المعتمدة بعد: {0}", money(Number(statement.balance) - Number(statement.payable)))}</p></>
        : <Empty>{statementView.loading ? tr("جاري التحميل...") : tr("لا حركات لهذا المندوب حتى نهاية الفترة")}</Empty>}
    </Panel>}
    {showLog && <Panel title={tr("سجل الإجراءات")} hint={tr("من اعتمد أو ألغى أو صرف، ومتى — خلال الفترة المختارة")}><ReportGrid rows={log.data?.rows || []} columns={logColumns} height="45vh" exportFileName="commission-log" emptyText={tr("لا توجد إجراءات في الفترة المحددة")} /></Panel>}
    {paying && <PayDialog row={paying} onClose={() => setPaying(null)} onPaid={(text) => { setPaying(null); setNotice(text); void reload(); void statementView.reload(); if (showLog) void log.reload() }} />}
  </CommissionPage>
}
