"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Alert, AlertDescription } from "@/components/ui/alert"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { useToast } from "@/hooks/use-toast"
import { Check, Loader2, Printer, RefreshCw } from "lucide-react"
import { TRANSFER_KINDS, TRANSFER_STATUSES } from "@/lib/bank-transfers/constants"
import { formatIban } from "@/lib/iban"
import { AccountField, api, CsvButton, DataTable, enterAsTabKeyDown, exportCsv, Field, FormSelect, money, n, recordOptions, today, type Column, type Row } from "@/components/fixed-assets/shared"
import { bankAccountOptions, emptyTransferLookups, errorText, isPrintable, kindName, otherParty, printTransfers, statusName, TransferStatusBadge, type TransferLookups } from "./shared"
import { TransferDialog } from "./transfer-dialog"

const firstOfMonth = () => `${today().slice(0, 7)}-01`
type Filters = { from: string; to: string; kind: string | null; status: string | null; bank: number | null; party: number | null; currency: number | null; search: string }

export default function BankTransfers() {
  const { toast } = useToast()
  const can = useTransactionPermission()
  const adds = can("bank_transfer", "create", true)
  const posts = can("bank_transfer", "post", true) && can("journal", "create", true) && can("journal", "post", true)
  const [filters, setFilters] = useState<Filters>({ from: firstOfMonth(), to: "", kind: null, status: null, bank: null, party: null, currency: null, search: "" })
  const [search, setSearch] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [truncated, setTruncated] = useState(false)
  const [waitingBefore, setWaitingBefore] = useState(0)
  const [lookups, setLookups] = useState<TransferLookups>(emptyTransferLookups)
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState("")
  const [dialog, setDialog] = useState<{ open: boolean; id: number | null }>({ open: false, id: null })
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [approving, setApproving] = useState(false)
  const [askApprove, setAskApprove] = useState(false)
  const [failures, setFailures] = useState<string[]>([])
  const request = useRef(0)
  const tabActive = useWorkspaceTabActive()

  const load = useCallback(async () => {
    const current = ++request.current
    setLoading(true)
    setError("")
    const own = lookupsRef.current.bankAccounts.find((row) => Number(row.id) === filters.bank)
    const params = new URLSearchParams({ lookups: "1" })
    for (const [key, value] of Object.entries({ from: filters.from, to: filters.to, kind: filters.kind, status: filters.status, own_account_id: own?.account_id, party_account_id: filters.party, currency_id: filters.currency, search: filters.search }))
      if (value) params.set(key, String(value))
    try {
      const data = await api<{ rows: Row[]; truncated: boolean; waiting_before: number; lookups: TransferLookups }>(`/api/bank-transfers?${params}`)
      if (current !== request.current) return
      setRows(data.rows)
      setTruncated(data.truncated)
      setWaitingBefore(n(data.waiting_before))
      setLookups(data.lookups)
      lookupsRef.current = data.lookups
      // حوالة خرجت من الفلتر لا تبقى محددة
      setSelected((ids) => new Set(data.rows.map((row) => Number(row.id)).filter((id) => ids.has(id))))
      setReady(true)
    } catch (reason) {
      if (current === request.current) setError(errorText(reason))
    } finally {
      if (current === request.current) setLoading(false)
    }
  }, [filters])
  const lookupsRef = useRef<TransferLookups>(emptyTransferLookups)

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const timer = window.setTimeout(() => setFilters((current) => current.search === search.trim() ? current : { ...current, search: search.trim() }), 350)
    return () => window.clearTimeout(timer)
  }, [search])
  // الرجوع إلى التبويب: ربما أُضيف مستفيد أو حساب بنك من صفحة أخرى. لا تحديث أثناء إدخال مفتوح
  useEffect(() => {
    const refresh = () => { if (tabActive.current && !dialog.open && !approving) void load() }
    window.addEventListener("workspace-tab-activated", refresh)
    return () => window.removeEventListener("workspace-tab-activated", refresh)
  }, [load, dialog.open, approving, tabActive])

  const set = (patch: Partial<Filters>) => setFilters((current) => ({ ...current, ...patch }))
  const ids = useMemo(() => rows.map((row) => Number(row.id)).reverse(), [rows])
  const chosen = rows.filter((row) => selected.has(Number(row.id)))
  const drafts = chosen.filter((row) => row.status === "DRAFT")
  const printable = chosen.filter(isPrintable)
  const toggle = (id: number) => setSelected((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next })

  // مجاميع كل عملة وحدها؛ المرتجعة والمسودات لا تُحسب
  const stats = useMemo(() => {
    const waiting = rows.filter((row) => row.status === "SENT")
    const late = waiting.filter((row) => n(row.waiting_days) > 3).length
    const totals = new Map<string, { out: number; in: number }>()
    for (const row of rows) {
      if (row.kind === "INTERNAL" || !["SENT", "DONE"].includes(row.status)) continue
      const total = totals.get(row.currency_name ?? "") ?? { out: 0, in: 0 }
      total[row.kind === "OUT" ? "out" : "in"] += n(row.amount)
      totals.set(row.currency_name ?? "", total)
    }
    return [
      { label: tr("الحوالات"), value: rows.length },
      { label: tr("بانتظار التأكيد"), value: waiting.length, danger: late > 0, hint: late ? tr("{0} منذ أكثر من 3 أيام", late) : undefined },
      ...[...totals].flatMap(([currency, total]) => [
        ...(total.out ? [{ label: tr("صادرة ({0})", currency), value: money(total.out) }] : []),
        ...(total.in ? [{ label: tr("واردة ({0})", currency), value: money(total.in) }] : []),
      ]),
    ]
  }, [rows])

  const approveSelected = async () => {
    setAskApprove(false)
    setApproving(true)
    const failed: string[] = []
    let done = 0
    // بالترتيب وواحدة واحدة: لكل حوالة قيدها ورقمه، وفشل واحدة لا يوقف الباقي
    for (const row of [...drafts].reverse()) {
      try { await api(`/api/bank-transfers/${row.id}`, { method: "POST", json: { action: "approve" } }); done++ }
      catch (reason) { failed.push(tr("الحوالة {0}: {1}", row.transfer_no, errorText(reason))) }
    }
    setFailures(failed)
    setApproving(false)
    setSelected(new Set())
    if (done) toast({ title: tr("تم اعتماد {0} حوالة", done) })
    void load()
  }

  const columns: Column[] = [
    { key: "pick", label: "", render: (row) => <span onClick={(event) => event.stopPropagation()}><Checkbox aria-label={tr("تحديد الحوالة {0}", row.transfer_no)} checked={selected.has(Number(row.id))} onCheckedChange={() => toggle(Number(row.id))} /></span> },
    { key: "transfer_no", label: tr("الرقم") },
    { key: "transfer_date", label: tr("التاريخ") },
    { key: "kind", label: tr("النوع"), render: (row) => kindName(row.kind), csv: (row) => kindName(row.kind) },
    { key: "own_account_name", label: tr("حسابنا") },
    { key: "party", label: tr("الطرف الآخر"), render: (row) => otherParty(row), csv: (row) => otherParty(row) },
    { key: "bank_name", label: tr("البنك") },
    { key: "amount", label: tr("المبلغ"), numeric: true },
    { key: "currency_name", label: tr("العملة") },
    { key: "fee_amount", label: tr("العمولة"), numeric: true, render: (row) => n(row.fee_amount) ? money(row.fee_amount) : "" },
    { key: "bank_ref", label: tr("مرجع البنك") },
    { key: "status", label: tr("الحالة"), csv: (row) => statusName(row.status), render: (row) => <span className="inline-flex items-center gap-1.5"><TransferStatusBadge status={row.status} />{n(row.waiting_days) > 3 && <small className="font-bold text-amber-700">{n(row.waiting_days) > 10 ? tr("منذ {0} يوماً", row.waiting_days) : tr("منذ {0} أيام", row.waiting_days)}</small>}</span> },
  ]
  const csvColumns: Column[] = [...columns.slice(1), { key: "iban", label: tr("رقم الآيبان"), csv: (row) => formatIban(row.iban) }, { key: "purpose", label: tr("الغرض من الحوالة") }, { key: "journal_code", label: tr("قيد الاعتماد") }]

  return <div dir={appDir()} className="flex min-h-full flex-col gap-4 p-3 sm:p-5" onKeyDown={enterAsTabKeyDown}>
    <VoucherListHero title={tr("الحوالات البنكية")} category={tr("المحاسبة العامة")} addLabel={tr("حوالة جديدة")} onNew={adds ? () => setDialog({ open: true, id: null }) : undefined}
      actions={<Button variant="outline" onClick={() => void load()}><RefreshCw className="me-2 h-4 w-4" />{tr("تحديث")}</Button>} />
    <VoucherStats stats={stats} />
    {ready && !lookups.bankAccounts.length && <Alert className="border-amber-200 bg-amber-50 text-amber-800"><AlertDescription>{tr("لا يوجد حساب بنك معرّف. أضف حساباتكم من شاشة «حسابات البنوك» وحدد الحساب الجاري لكل منها.")}</AlertDescription></Alert>}
    {error && <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
    {failures.length > 0 && <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription className="space-y-1">{failures.map((message) => <p key={message}>{message}</p>)}<button type="button" className="font-bold underline" onClick={() => setFailures([])}>{tr("إخفاء")}</button></AlertDescription></Alert>}
    {truncated && <Alert className="border-amber-200 bg-amber-50 text-amber-800"><AlertDescription>{tr("النتائج أكثر من 5000 حوالة، والمعروض أحدثها فقط. ضيّق الفترة لتكون المجاميع كاملة.")}</AlertDescription></Alert>}

    {waitingBefore > 0 && <Alert className="border-amber-200 bg-amber-50 text-amber-800"><AlertDescription className="flex flex-wrap items-center gap-2">
      {tr("حوالات بانتظار التأكيد قبل هذه الفترة: {0}", waitingBefore)}
      <Button size="sm" variant="outline" onClick={() => { setSearch(""); setFilters({ from: "", to: "", kind: null, status: "SENT", bank: null, party: null, currency: null, search: "" }) }}>{tr("عرضها")}</Button>
    </AlertDescription></Alert>}

    <section className="rounded-xl border bg-card p-3 sm:p-4">
      <div className="mb-3 grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={tr("من تاريخ")} htmlFor="bt-from"><Input id="bt-from" type="date" value={filters.from} onChange={(event) => set({ from: event.target.value })} /></Field>
        <Field label={tr("إلى تاريخ")} htmlFor="bt-to"><Input id="bt-to" type="date" value={filters.to} onChange={(event) => set({ to: event.target.value })} /></Field>
        <Field label={tr("نوع الحوالة")} htmlFor="bt-f-kind"><FormSelect clearable placeholder={tr("الكل")} id="bt-f-kind" value={filters.kind} options={recordOptions(TRANSFER_KINDS)} onChange={(value) => set({ kind: value })} /></Field>
        <Field label={tr("الحالة")} htmlFor="bt-f-status"><FormSelect clearable placeholder={tr("الكل")} id="bt-f-status" value={filters.status} options={recordOptions(TRANSFER_STATUSES)} onChange={(value) => set({ status: value })} /></Field>
        <Field label={tr("حسابنا البنكي")} htmlFor="bt-f-bank"><FormSelect clearable placeholder={tr("الكل")} id="bt-f-bank" value={filters.bank} options={bankAccountOptions(lookups.bankAccounts)} onChange={(value) => set({ bank: value })} /></Field>
        <Field label={tr("حساب الطرف الآخر")}><AccountField value={filters.party} onChange={(value) => set({ party: value })} /></Field>
        <Field label={tr("العملة")} htmlFor="bt-f-cur"><FormSelect clearable placeholder={tr("الكل")} id="bt-f-cur" value={filters.currency} options={lookups.currencies.map((row) => ({ value: Number(row.id), label: row.name }))} onChange={(value) => set({ currency: value })} /></Field>
        <Field label={tr("بحث")} htmlFor="bt-search"><Input id="bt-search" value={search} placeholder={tr("الرقم أو المستفيد أو الآيبان أو المرجع")} onChange={(event) => setSearch(event.target.value)} /></Field>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {rows.length > 0 && <Button variant="outline" size="sm" onClick={() => setSelected(chosen.length === rows.length ? new Set() : new Set(rows.map((row) => Number(row.id))))}>{chosen.length === rows.length ? tr("إلغاء التحديد") : tr("تحديد الكل")}</Button>}
        {posts && drafts.length > 0 && <Button size="sm" disabled={approving} onClick={() => setAskApprove(true)}>{approving ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : <Check className="me-1.5 h-4 w-4" />}{tr("اعتماد المحدد ({0})", drafts.length)}</Button>}
        {printable.length > 0 && <>
          <Button variant="outline" size="sm" onClick={() => void printTransfers([...printable].reverse(), lookups.bankAccounts, "request")}><Printer className="me-1.5 h-4 w-4" />{tr("طلبات للبنك ({0})", printable.length)}</Button>
          <Button variant="outline" size="sm" onClick={() => void printTransfers([...printable].reverse(), lookups.bankAccounts, "list")}><Printer className="me-1.5 h-4 w-4" />{tr("كشف واحد للبنك")}</Button>
        </>}
        <span className="ms-auto flex items-center gap-2">{loading && <Loader2 className="h-4 w-4 animate-spin text-teal-600" />}<CsvButton disabled={!rows.length} onClick={() => exportCsv(tr("الحوالات البنكية"), csvColumns, rows)} /></span>
      </div>
      <DataTable rows={rows} columns={columns} footer={false} onRowClick={(row) => setDialog({ open: true, id: Number(row.id) })} empty={loading ? tr("جاري التحميل…") : tr("لا توجد حوالات في هذه الفترة")} />
    </section>

    <TransferDialog open={dialog.open} transferId={dialog.id} newKind={filters.kind ?? "OUT"} ids={ids} lookups={lookups}
      onClose={() => setDialog({ open: false, id: null })} onNavigate={(id) => setDialog({ open: true, id })}
      onChanged={(message) => { if (message) toast({ title: message }); void load() }} />
    <ConfirmDialogYesNo useAppDialog visible={askApprove} message={tr("اعتماد {0} حوالة وإنشاء قيودها؟", drafts.length)} onConfirm={() => void approveSelected()} onCancel={() => setAskApprove(false)} />
  </div>
}
