"use client"

import { tr } from "@/lib/i18n"
import { arabicIncludes } from "@/lib/arabic-search"
import { useEffect, useMemo, useState } from "react"
import { Link2, Loader2, Search, Sparkles, Unlink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { CommissionPage, commissionGet, commissionPost, Empty, errorText, FilterBar, FormDialog, money, NumberInput, Panel, shortDate, StatusBadge, statusLabel, useCommissionMeta, useCommissionView, useFilters, type Row } from "./commission-shared"

// ربط المقبوضات بالفواتير (مصدر عمولة التحصيل): استيراد تلقائي من «تسديد الفواتير»، أو اختيار سند قبض وتوزيعه على فواتير عميله
// المفتوحة من الأقدم. لا ينشئ أي قيد محاسبي.
const round = (value: number) => Math.round(value * 100) / 100

function LinkDialog({ receipt, onClose, onSaved }: { receipt: Row; onClose: () => void; onSaved: () => void }) {
  const [invoices, setInvoices] = useState<Row[] | null>(null)
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const distribute = (rows: Row[]) => {
    let left = round(Number(receipt.remaining))
    const next: Record<string, string> = {}
    for (const row of rows) { const part = round(Math.min(left, Number(row.remaining))); if (part > 0) next[row.id] = String(part); left = round(left - part) }
    setAmounts(next)
  }
  useEffect(() => {
    let alive = true
    commissionGet<{ rows: Row[] }>("invoices", { receipt_id: receipt.id }).then(({ rows }) => { if (alive) { setInvoices(rows); distribute(rows) } }).catch((cause) => { if (alive) { setInvoices([]); setError(errorText(cause)) } })
    return () => { alive = false }
  }, [receipt.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = round(Object.values(amounts).reduce((sum, value) => sum + (Number(value) || 0), 0)), left = round(Number(receipt.remaining) - total)
  const save = async () => {
    const lines = Object.entries(amounts).map(([invoice_id, value]) => ({ invoice_id: Number(invoice_id), amount: Number(value) || 0 })).filter((line) => line.amount > 0)
    const over = (invoices || []).filter((row) => Number(amounts[row.id]) > Number(row.remaining) + 0.009).map((row) => row.vch_code)
    const problems = [!lines.length && tr("أدخل مبلغاً لفاتورة واحدة على الأقل"), left < -0.009 && tr("مجموع المبالغ أكبر من المتبقي في سند القبض"), over.length > 0 && tr("المبلغ أكبر من المتبقي على الفاتورة: {0}", over.join("، "))].filter(Boolean) as string[]
    if (problems.length) { setError(problems.join(" · ")); return false }
    setSaving(true); setError("")
    try { await commissionPost("allocate", { receipt_id: receipt.id, lines }); onSaved(); return true } catch (cause) { setError(errorText(cause)); return false } finally { setSaving(false) }
  }
  return <FormDialog open icon={<Link2 />} title={tr("ربط سند قبض {0}", receipt.vch_code)} subtitle={`${receipt.customer_name || ""} · ${shortDate(receipt.vch_date)}`} dirty={dirty} saving={saving} error={error} saveLabel={tr("حفظ الربط")} onSave={save} onClose={onClose}>
    <div className="grid grid-cols-2 gap-2 text-center">{[[tr("المتاح في السند"), receipt.remaining], [tr("يبقى بعد الربط"), left]].map(([label, value]) => <div key={label} className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-900"><small className="text-xs text-slate-500">{label}</small><b dir="ltr" className={`block text-xl tabular-nums ${Number(value) < -0.009 ? "text-rose-700" : ""}`}>{money(value)} <small className="text-xs text-slate-500">{receipt.currency_code}</small></b></div>)}</div>
    {!invoices ? <div className="grid place-items-center p-6"><Loader2 className="h-6 w-6 animate-spin text-emerald-700" /></div> : !invoices.length ? <Empty>{tr("لا فواتير مفتوحة لهذا العميل")}</Empty> : <>
      <div className="flex flex-wrap items-center justify-between gap-2"><b className="text-sm">{tr("كم دُفع من كل فاتورة؟")}</b><button type="button" onClick={() => { distribute(invoices); setDirty(true); setError("") }} className="text-sm font-bold text-emerald-700 hover:underline">{tr("توزيع تلقائي من الأقدم")}</button></div>
      <div className="grid max-h-[38vh] gap-2 overflow-y-auto">{invoices.map((row) => <div key={row.id} className="grid grid-cols-[1fr_130px] items-center gap-3 rounded-2xl border p-3"><div className="min-w-0"><b className="block truncate text-sm">{row.vch_code} · {row.salesman_name}</b><small className="text-xs text-slate-500">{shortDate(row.vch_date)} · {tr("المتبقي {0}", money(row.remaining))}</small></div>
        <NumberInput label={tr("المبلغ للفاتورة {0}", row.vch_code)} value={amounts[row.id] || ""} onChange={(value) => { setAmounts((current) => ({ ...current, [row.id]: value })); setDirty(true); setError("") }} /></div>)}</div></>}
  </FormDialog>
}

export default function CommissionCollections() {
  const { meta, metaError } = useCommissionMeta()
  const { filters, patch } = useFilters()
  const { data, loading, error, reload } = useCommissionView<{ rows: Row[]; receipts: Row[]; settlements: number }>("collections", filters)
  const [search, setSearch] = useState("")
  const [receipt, setReceipt] = useState<Row | null>(null)
  const [unlink, setUnlink] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [notice, setNotice] = useState("")
  const receipts = useMemo(() => (data?.receipts || []).filter((row) => !search.trim() || arabicIncludes(`${row.vch_code} ${row.customer_name || ""}`, search)), [data, search])
  const run = async (work: () => Promise<string>) => { setBusy(true); setMessage(""); setNotice(""); try { setNotice(await work()); await reload() } catch (cause) { setMessage(errorText(cause)) } finally { setBusy(false) } }
  const columns: ReportGridColumn<Row>[] = useMemo(() => [
    { key: "allocation_date", label: tr("التاريخ"), width: 110, value: (row) => shortDate(row.allocation_date) }, { key: "receipt_code", label: tr("سند القبض"), width: 140 }, { key: "invoice_code", label: tr("الفاتورة"), width: 140 },
    { key: "customer_name", label: tr("العميل"), width: 200 }, { key: "salesman_name", label: tr("المندوب"), width: 160 }, { key: "applied_amount", label: tr("المبلغ"), type: "number", width: 120 }, { key: "currency_code", label: tr("العملة"), width: 80 },
    { key: "commission_status", label: tr("العمولة"), width: 140, value: (row) => row.commission_status ? statusLabel(state(row)) : tr("لم تُحسب"), render: (row) => row.commission_status ? <StatusBadge status={state(row)} /> : <span className="text-xs text-slate-500">{tr("لم تُحسب")}</span> },
    { key: "unlink", label: tr("إجراء"), width: 80, value: () => "", render: (row) => !row.commission_status || row.commission_status === "calculated" ? <button type="button" title={tr("فك الربط")} aria-label={tr("فك الربط")} onClick={() => setUnlink(row)} className="inline-flex items-center justify-center rounded-lg text-rose-700 hover:bg-rose-50"><Unlink className="h-4 w-4" /></button> : null },
  ], [])
  return <CommissionPage section="commission-collections" title={tr("ربط المقبوضات بالفواتير")} subtitle={tr("عمولة التحصيل تُحسب على ما دفعه العميل فعلاً من فواتير المندوب")} icon={Link2} loading={loading} onRefresh={() => void reload()} error={message || error || metaError} notice={notice}>
    {Number(data?.settlements) > 0 && <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-slate-900"><Sparkles className="h-6 w-6 shrink-0 text-emerald-700" /><div className="min-w-0 flex-1"><b className="block">{tr("{0} تسديد مسجّل في «تسديد الفواتير» جاهز للربط تلقائياً", data!.settlements)}</b><small className="text-xs text-slate-600">{tr("لن تحتاج لإدخالها مرة ثانية")}</small></div>
      <Button disabled={busy} className="rounded-xl bg-emerald-700 font-bold text-white hover:bg-emerald-800" onClick={() => void run(async () => tr("تم ربط {0} تسديد", (await commissionPost("import_settlements", { scope_branch_id: filters.branch_id })).linked))}>{busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{tr("ربط الكل")}</Button></div>}
    <FilterBar filters={filters} patch={patch} meta={meta} />
    <Panel title={tr("سندات قبض لم تُربط بعد")} hint={tr("كل الفترات — سندات معتمدة لعملاء لديهم فواتير مندوب مفتوحة. لا ينشأ أي قيد محاسبي")} actions={<div className="relative w-64 max-w-full"><Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-slate-400" /><Input className="h-10 ps-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث برقم السند أو العميل")} /></div>}>
      {receipts.length ? <div className="grid max-h-[46vh] grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-2 overflow-y-auto">{receipts.map((row) => <article key={row.id} className="flex items-center gap-3 rounded-2xl border p-3"><div className="min-w-0 flex-1"><b className="block truncate text-sm">{row.customer_name || "—"}</b><small className="block text-xs text-slate-500">{row.vch_code} · {shortDate(row.vch_date)}</small><b dir="ltr" className="tabular-nums">{money(row.remaining)} <small className="text-xs text-slate-500">{row.currency_code}</small></b></div><Button variant="outline" className="rounded-xl" onClick={() => { setNotice(""); setReceipt(row) }}><Link2 className="me-1.5 h-4 w-4" />{tr("ربط")}</Button></article>)}</div>
        : <Empty>{loading ? tr("جاري التحميل...") : search.trim() ? tr("لا توجد نتائج") : tr("كل المقبوضات مربوطة")}</Empty>}
    </Panel>
    <Panel title={tr("المقبوضات المربوطة في الفترة")}><ReportGrid fillWidth rows={data?.rows || []} columns={columns} height="45vh" exportFileName="commission-collections" emptyText={tr("لا مقبوضات مربوطة في هذه الفترة")} /></Panel>
    {receipt && <LinkDialog receipt={receipt} onClose={() => setReceipt(null)} onSaved={() => { setReceipt(null); setNotice(tr("تم حفظ الربط")); void reload() }} />}
    <ConfirmDialogYesNo useAppDialog visible={unlink !== null} title={tr("فك الربط")} message={tr("فك ربط سند القبض {0} عن الفاتورة {1}؟ تُحذف عمولته غير المعتمدة معه.", unlink?.receipt_code || "", unlink?.invoice_code || "")} onConfirm={() => { const row = unlink; setUnlink(null); if (row) void run(async () => { await commissionPost("delete_collection", { id: row.id }); return tr("تم فك الربط") }) }} onCancel={() => setUnlink(null)} onDismiss={() => setUnlink(null)} />
  </CommissionPage>
}
const state = (row: Row) => (row.commission_status === "calculated" ? "pending" : row.commission_status === "posted" ? "partial" : row.commission_status)
