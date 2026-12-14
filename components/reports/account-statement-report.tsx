"use client"
import { tr, appDir } from "@/lib/i18n"
import { amountNumberFormat, balanceDisplaySign } from "@/lib/decimals"
import { printReportFrom } from "@/lib/voucher-print/report-print"

import { ReportPage, ReportHeader } from "@/components/reports/report-page"

import { ReportFilters } from "@/components/reports/report-filters"

import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react"
import { ReportCurrencyFilter, OtherCurrenciesFilter } from "@/components/reports/report-currency-filter"
import { VoucherLink } from "@/components/reports/voucher-link"
import { STATEMENT_PREFILL_EVENT, clearStatementPrefill, takeStatementPrefill } from "@/lib/statement-prefill"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  CalendarRange, Check, ChevronDown, ChevronLeft, ChevronRight, Coins, FileText, History, SlidersHorizontal, WalletCards,
  Download, Filter, Landmark, Loader2, Printer, RefreshCcw, Search, UsersRound,
} from "lucide-react"

type ReportKind = "receivables" | "accounting"

// «خيارات أخرى» في كشف الحساب (2026-11-30): بطاقات تبديل (أيقونة + عنوان + شرح + مفتاح) بدل قائمة منسدلة،
// والزر يعرض عدد الخيارات المفعّلة ونقاطها الملوّنة.
type StatementOptionKey = "showOpening" | "showTransactionCurrency" | "showInvoiceDetails" | "showCheques"
const STATEMENT_OPTIONS: { key: StatementOptionKey; title: string; hint: string; icon: typeof History; tone: string }[] = [
  { key: "showOpening", title: "إظهار الرصيد السابق", hint: "سطر رصيد ما قبل الفترة في أول الكشف", icon: History, tone: "from-emerald-400 to-teal-500" },
  { key: "showTransactionCurrency", title: "إظهار عملة الحركة", hint: "المبلغ بعملة السند الأصلية بجانب عملة الكشف", icon: Coins, tone: "from-amber-400 to-orange-500" },
  { key: "showInvoiceDetails", title: "إظهار تفاصيل الفاتورة", hint: "أصناف كل فاتورة تحت سطرها", icon: FileText, tone: "from-sky-400 to-indigo-500" },
  { key: "showCheques", title: "إظهار تفاصيل الشيكات", hint: "الشيكات المرتبطة بالسندات وحالاتها", icon: WalletCards, tone: "from-fuchsia-400 to-rose-500" },
]
function StatementOptions<T extends Record<StatementOptionKey, boolean>>({ filters, setFilters }: { filters: T; setFilters: (value: T) => void }) {
  const active = STATEMENT_OPTIONS.filter(option => filters[option.key])
  return <div className="space-y-2"><Label>{tr("خيارات أخرى")}</Label>
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="group flex h-10 w-full items-center gap-2 rounded-xl border border-emerald-200 bg-gradient-to-l from-emerald-50/80 to-white px-3 text-sm transition hover:border-emerald-400 hover:shadow-sm dark:border-emerald-900 dark:from-emerald-950/40 dark:to-slate-950">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-emerald-600"/>
          <span className="min-w-0 flex-1 truncate text-start font-semibold text-emerald-800 dark:text-emerald-200">{active.length ? tr("{0} مفعّلة", active.length) : tr("بدون خيارات")}</span>
          <span className="flex -space-x-1 rtl:space-x-reverse">{active.map(option => <span key={option.key} className={`h-2.5 w-2.5 rounded-full bg-gradient-to-br ring-2 ring-white dark:ring-slate-950 ${option.tone}`}/>)}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-emerald-600 transition group-data-[state=open]:rotate-180"/>
        </button>
      </PopoverTrigger>
      <PopoverContent dir={appDir()} align="start" className="w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl p-2">
        <div className="flex items-center justify-between px-2 pb-2 pt-1">
          <span className="text-xs font-black text-slate-500">{tr("خيارات العرض")}</span>
          <button type="button" className="text-[11px] font-bold text-emerald-700 hover:underline" onClick={() => setFilters({ ...filters, ...Object.fromEntries(STATEMENT_OPTIONS.map(option => [option.key, active.length < STATEMENT_OPTIONS.length])) })}>{active.length < STATEMENT_OPTIONS.length ? tr("تفعيل الكل") : tr("إلغاء الكل")}</button>
        </div>
        <div className="space-y-1.5">{STATEMENT_OPTIONS.map(option => {
          const on = filters[option.key], Icon = option.icon
          return <label key={option.key} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition ${on ? "border-emerald-300 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30" : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-900"}`}>
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white shadow-sm transition ${option.tone} ${on ? "" : "opacity-40 grayscale"}`}><Icon className="h-4 w-4"/></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-bold">{tr(option.title)}</span><span className="block text-[11px] text-muted-foreground">{tr(option.hint)}</span></span>
            <Switch checked={on} onCheckedChange={value => setFilters({ ...filters, [option.key]: value })}/>
          </label>
        })}</div>
      </PopoverContent>
    </Popover>
  </div>
}
export type ReportOption = { id: number; code?: string; name?: string; account_code?: string; account_name?: string; currency_code?: string; currency_name?: string; branch_code?: string; branch_name?: string }
type ReportRow = {
  id: number; voucher_id: number; vch_type: number; vch_code: string; vch_date: string; voucher_type_name: string; voucher_status: number
  account_code: string; account_name: string; debit: number; credit: number; balance: number; opening_balance: number
  currency_code?: string; currency_name?: string; rate?: number; note?: string; voucher_note?: string
  branch_name?: string; salesman_name?: string; counter_accounts?: string
  cheques?: Array<{ number?: string; amount?: number; due_date?: string; bank_account?: string; owner?: string; status?: string }>
  invoice_items?: Array<{ code?: string; name?: string; quantity?: number; bonus?: number; unit?: string; unit_price?: number; discount_percent?: number; total_price?: number }>
}
type Meta = { accounts: ReportOption[]; currencies: ReportOption[]; branches: ReportOption[]; salesmen: ReportOption[] }
type Summary = { opening_balance: number; total_debit: number; total_credit: number; final_balance: number }

const today = () => new Date().toISOString().slice(0, 10)
const yearStart = () => `${today().slice(0, 4)}-01-01`
const emptyMeta: Meta = { accounts: [], currencies: [], branches: [], salesmen: [] }
const emptySummary: Summary = { opening_balance: 0, total_debit: 0, total_credit: 0, final_balance: 0 }
const money = amountNumberFormat("ar")

export function ReportMultiChoice({ label, options, selected, onChange, placeholder, portalContainer, printValue }: {
  label: string; options: ReportOption[]; selected: number[]; onChange: (ids: number[]) => void; placeholder: string
  // اختياري: عنصر تُفتَح فيه القائمة (كنافذة حاضنة) بدل document.body.
  portalContainer?: HTMLElement | null
  /** قيمة الفلتر في رأس الطباعة بدل أسماء المختار (كشف الحساب: الحساب المعروض فقط) */
  printValue?: string
}) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  // 2026-12-14: معرّفات نصية (مثل أنواع حركات مراقبة المطعم) تبقى نصاً — Number() كان يحوّلها كلها NaN فيُعلَّم الجميع باختيار واحد
  const idOf = (id: unknown): any => { const text = String(id ?? "").trim(); const number = Number(text); return text !== "" && Number.isFinite(number) ? number : text }
  // قيمة الفلتر المقروءة (للطباعة/أرشفة التقارير): أسماء المختار أو «جميع …» عند اختيار الكل/لا شيء
  const filterSummary = useMemo(() => {
    if (printValue) return printValue
    if (!selected.length || selected.length >= options.length) return placeholder
    const chosen = new Set(selected.map(idOf))
    const names = options.filter((option) => chosen.has(idOf(option.id))).map((option) => option.name || option.account_name || option.branch_name || option.currency_name || option.code || option.account_code || String(option.id))
    return names.length > 3 ? `${names.slice(0, 3).join("، ")} +${names.length - 3}` : names.join("، ")
  }, [selected, options, placeholder, printValue])
  // القائمة تُفتح فوراً والخيارات تُرسم بالإطار التالي — الفتح لا ينتظر رسم مئات الأزرار
  const [listReady, setListReady] = useState(false)
  useEffect(() => {
    if (!open) { setListReady(false); return }
    const frame = requestAnimationFrame(() => setListReady(true))
    return () => cancelAnimationFrame(frame)
  }, [open])
  const selectedSet = useMemo(() => new Set(selected.map(idOf)), [selected]) // eslint-disable-line react-hooks/exhaustive-deps
  const triggerId = useId()
  const optionLabel = (option: ReportOption) => {
    const code = option.code || option.account_code || option.branch_code || option.currency_code || ""
    const name = option.name || option.account_name || option.branch_name || option.currency_name || ""
    return [code, name].filter(Boolean).join(" — ")
  }

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return term ? options.filter(option => optionLabel(option).toLowerCase().includes(term)) : options
  }, [options, query])
  const visibleOptions = useMemo(() => (listReady ? filtered.slice(0, 100) : []), [filtered, listReady])

  return <div className="min-w-0 space-y-2">
    <Label htmlFor={triggerId}>{label}</Label>
    <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
    <button id={triggerId} type="button" data-filter-value={filterSummary} data-active={selected.length > 0 && selected.length < options.length} className="flex h-10 w-full cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm transition hover:border-teal-400 dark:border-slate-700 dark:bg-slate-950">
      <span className="truncate">{selected.length ? tr("تم اختيار {0}", selected.length) : placeholder}</span><ChevronDown className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`}/>
    </button>
    </PopoverTrigger>
    <PopoverContent container={portalContainer} dir={appDir()} align="start" collisionPadding={8} className="flex max-h-[var(--radix-popover-content-available-height)] w-[var(--radix-popover-trigger-width)] min-w-[min(260px,calc(100vw-16px))] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-2xl p-2 shadow-2xl" aria-label={label}>
        <div className="relative mb-2 shrink-0"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("بحث بالرقم أو الاسم")} className="h-8 ps-9 text-xs"/></div>
        <div className="mb-1.5 flex shrink-0 gap-2 border-b pb-1.5 text-[11px]"><button type="button" className="text-teal-700" onClick={() => onChange(options.map(o => idOf(o.id)))}>{tr("اختيار الكل")}</button><button type="button" className="text-muted-foreground" onClick={() => onChange([])}>{tr("إلغاء الاختيار")}</button></div>
        {listReady && filtered.length > visibleOptions.length && <p className="shrink-0 px-2 pb-1 text-[10px] leading-snug text-muted-foreground">{tr("اعرض أول ")}{visibleOptions.length}{tr(" من ")}{filtered.length}{tr(". ابحث بالرقم أو الاسم للمزيد.")}</p>}
        <div className="min-h-0 max-h-56 space-y-0.5 overflow-y-auto overscroll-contain">{visibleOptions.map(option => {
          const id = idOf(option.id)
          const checked = selectedSet.has(id)
          return <button type="button" key={option.id} aria-pressed={checked} onClick={() => onChange(checked ? selected.filter(value => idOf(value) !== id) : [...selected, id])} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs ${checked ? "bg-teal-50 text-teal-900 dark:bg-teal-950/40 dark:text-teal-200" : "hover:bg-muted"}`}>
            <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? "border-teal-600 bg-teal-600 text-white" : "border-slate-300"}`}>{checked && <Check className="h-3 w-3"/>}</span><span className="truncate">{optionLabel(option)}</span>
          </button>
        })}</div>
    </PopoverContent>
    </Popover>
  </div>
}

export function AccountStatementReport({ kind }: { kind: ReportKind }) {
  const isReceivables = kind === "receivables"
  const [meta, setMeta] = useState<Meta>(emptyMeta)
  const [rows, setRows] = useState<ReportRow[]>([])
  const [summary, setSummary] = useState<Summary>(emptySummary)
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [activeAccountId, setActiveAccountId] = useState<number | null>(null)
  const reportRequestRef = useRef(0)
  // نوع الذمة (account_tbl.type): يضيّق قائمة الذمم، ويُسقط من المختار ما ليس من الأنواع المحددة — فارغ = كل الأنواع
  const [accountTypes, setAccountTypes] = useState<number[]>([])
  const accountTypeOptions: ReportOption[] = useMemo(() => [{ id: 2, name: tr("العملاء") }, { id: 3, name: tr("الموردين") }, { id: 5, name: tr("المشتركين") }, { id: 6, name: tr("الموظفين") }], [])
  const [filters, setFilters] = useState({
    accountIds: [] as number[], currencyIds: [] as number[], branchIds: [] as number[], salesmanIds: [] as number[],
    fromDate: yearStart(), toDate: today(), behavior: "all", status: "all",
    showOpening: true, showTransactionCurrency: true, showOtherCurrencies: true, showCounterAccounts: false,
    showCheques: false, showInvoiceDetails: false, showNotDueCheques: false, showReturnedCheques: false,
  })

  useEffect(() => {
    let active = true
    setLoadingMeta(true)
    fetch(`/api/reports/account-statement?kind=${kind}&meta=1`).then(async response => {
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر تحميل خيارات التقرير"))
      if (!active) return
      setMeta(data.meta || emptyMeta)
      setFilters(current => ({ ...current, currencyIds: current.currencyIds.length ? current.currencyIds : data.meta?.currencies?.[0]?.id ? [Number(data.meta.currencies[0].id)] : [], accountIds: current.accountIds.length ? current.accountIds : data.meta?.accounts?.[0]?.id ? [Number(data.meta.accounts[0].id)] : [] }))
    }).catch(reason => active && setError(reason instanceof Error ? reason.message : tr("تعذر تحميل خيارات التقرير")))
      .finally(() => active && setLoadingMeta(false))
    return () => { active = false }
  }, [kind])

  // فتح البيان لحساب محدد من شاشة أخرى (العملاء/الموردين، أو نقر مزدوج في تقرير الأرصدة) — lib/statement-prefill.ts:
  // يُختار الحساب (وحتى تاريخ تقرير الأرصدة إن مُرِّر) ثم يُعرض البيان
  const [prefillAccountId, setPrefillAccountId] = useState<number | null>(null)
  useEffect(() => {
    const pending = takeStatementPrefill(kind)
    if (pending) {
      if (pending.toDate) setFilters(current => ({ ...current, toDate: pending.toDate!, fromDate: current.fromDate > pending.toDate! ? `${pending.toDate!.slice(0, 4)}-01-01` : current.fromDate }))
      setPrefillAccountId(pending.accountId)
    }
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ kind: string; accountId: number }>).detail
      if (detail?.kind === kind && detail.accountId > 0) { clearStatementPrefill(kind); setPrefillAccountId(detail.accountId) }
    }
    window.addEventListener(STATEMENT_PREFILL_EVENT, handler)
    return () => window.removeEventListener(STATEMENT_PREFILL_EVENT, handler)
  }, [kind])
  useEffect(() => {
    if (!prefillAccountId || loadingMeta) return
    if (filters.accountIds.length !== 1 || filters.accountIds[0] !== prefillAccountId) {
      reportRequestRef.current += 1
      setActiveAccountId(null); setRows([]); setSummary(emptySummary)
      setFilters(current => ({ ...current, accountIds: [prefillAccountId] }))
      return
    }
    setPrefillAccountId(null)
    void runReport(prefillAccountId)
  }, [prefillAccountId, loadingMeta, filters.accountIds]) // eslint-disable-line react-hooks/exhaustive-deps

  const runReport = async (requestedAccountId?: number) => {
    if (filters.fromDate > filters.toDate) { setError(tr("تاريخ البداية يجب أن يسبق تاريخ النهاية")); return }
    // بلا اختيار حساب ⇐ كأن كل الحسابات (أو أنواع «نوع الذمة» المختارة) مختارة: قائمة «الذمم المحددة» تعرضها ويُعرض أولها
    const accountId = requestedAccountId || (activeAccountId && effectiveAccountIds.includes(activeAccountId) ? activeAccountId : effectiveAccountIds[0])
    if (!accountId) { setError(isReceivables ? tr("لا توجد ذمم مطابقة") : tr("لا توجد حسابات مطابقة")); return }
    const requestId = ++reportRequestRef.current
    if (accountId !== activeAccountId) { setRows([]); setSummary(emptySummary); setSearch("") }
    setActiveAccountId(accountId)
    setLoading(true); setError("")
    try {
      const params = new URLSearchParams({ kind, account_ids: String(accountId), from_date: filters.fromDate, to_date: filters.toDate, behavior: filters.behavior, status: filters.status })
      if (filters.currencyIds[0]) params.set("report_currency_id", String(filters.currencyIds[0]))
      if (!filters.showOtherCurrencies && filters.currencyIds.length) params.set("currency_ids", filters.currencyIds.join(","))
      if (filters.branchIds.length) params.set("branch_ids", filters.branchIds.join(","))
      if (filters.salesmanIds.length) params.set("salesman_ids", filters.salesmanIds.join(","))
      if (filters.showCounterAccounts) params.set("show_counter_accounts", "1")
      if (filters.showCheques) params.set("show_cheques", "1")
      if (filters.showInvoiceDetails) params.set("show_invoice_details", "1")
      const response = await fetch(`/api/reports/account-statement?${params}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر تحميل كشف الحساب"))
      if (requestId !== reportRequestRef.current) return
      setRows(data.rows || []); setSummary(data.summary || emptySummary); if (data.meta) setMeta(data.meta)
    } catch (reason) { if (requestId === reportRequestRef.current) setError(reason instanceof Error ? reason.message : tr("تعذر تحميل كشف الحساب")) }
    finally { if (requestId === reportRequestRef.current) setLoading(false) }
  }

  const reset = () => {
    reportRequestRef.current += 1
    setAccountTypes([])
    setFilters(current => ({ ...current, accountIds: meta.accounts[0]?.id ? [Number(meta.accounts[0].id)] : [], currencyIds: meta.currencies[0]?.id ? [Number(meta.currencies[0].id)] : [], branchIds: [], salesmanIds: [], fromDate: yearStart(), toDate: today(), behavior: "all", status: "all", showOpening: true, showTransactionCurrency: true, showOtherCurrencies: true, showCounterAccounts: false, showCheques: false, showInvoiceDetails: false, showNotDueCheques: false, showReturnedCheques: false }))
    setLoading(false); setActiveAccountId(null); setRows([]); setSummary(emptySummary); setSearch(""); setError("")
  }

  // الحسابات المعروضة في «الذمم المحددة»: المختارة، أو بلا اختيار كل الحسابات (مصفّاة بـ«نوع الذمة»)
  const typedAccounts = useMemo(() => accountTypes.length ? meta.accounts.filter((account: any) => accountTypes.includes(Number(account.type))) : meta.accounts, [meta.accounts, accountTypes])
  const effectiveAccountIds = useMemo(() => filters.accountIds.length ? filters.accountIds : typedAccounts.map(account => Number(account.id)), [filters.accountIds, typedAccounts])
  const selectedAccounts = useMemo(() => {
    const byId = new Map(meta.accounts.map(account => [Number(account.id), account]))
    return effectiveAccountIds.map(id => byId.get(id)).filter(Boolean) as ReportOption[]
  }, [effectiveAccountIds, meta.accounts])
  const activeAccount = selectedAccounts.find(account => Number(account.id) === activeAccountId)
  const visibleRows = useMemo(() => rows.filter(row => !search || `${row.vch_code} ${row.voucher_type_name} ${row.account_code} ${row.account_name} ${row.note || ""} ${row.voucher_note || ""}`.toLowerCase().includes(search.toLowerCase())), [rows, search])
  const rowCheques = (row: ReportRow) => (row.cheques || []).filter(cheque => {
    if (filters.showNotDueCheques && !(cheque.due_date && new Date(cheque.due_date) > new Date())) return false
    if (filters.showReturnedCheques && !cheque.status?.includes("راجع")) return false
    return true
  })


  // شبكة التقرير (ReportGrid/DataGridView): الرصيد السابق، الحركات، وأسطر الشيكات/أصناف الفواتير كصفوف تفصيلية
  const sign = balanceDisplaySign()
  // تفاصيل الفواتير والشيكات (2026-12-08): أسطر ملوّنة قابلة للطي تحت كل سند (أكورديون) موزّعة على الأعمدة، لا في عمود الملاحظة
  // مفتوحة افتراضياً: تُحفظ الأسطر المطوية فقط (تُصفّر مع كل جلب)
  const [collapsedRows, setCollapsedRows] = useState<Set<string>>(() => new Set())
  useEffect(() => { setCollapsedRows(new Set()) }, [rows])
  const rowKey = (row: ReportRow, index: number) => `${row.voucher_id}:${row.id ?? ""}:${index}`
  const detailCount = (row: ReportRow) => (filters.showCheques ? rowCheques(row).length : 0) + (filters.showInvoiceDetails ? (row.invoice_items || []).length : 0)
  const detailKeys = useMemo(() => visibleRows.flatMap((row, index) => detailCount(row) > 0 ? [rowKey(row, index)] : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleRows, filters.showCheques, filters.showInvoiceDetails, filters.showNotDueCheques, filters.showReturnedCheques])
  const allExpanded = detailKeys.length > 0 && detailKeys.every(key => !collapsedRows.has(key))
  const toggleRow = (key: string) => setCollapsedRows(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const toggleAll = () => setCollapsedRows(allExpanded ? new Set(detailKeys) : new Set())
  const gridRows = useMemo(() => {
    const list: any[] = []
    let serial = 0
    if (filters.showOpening && (rows.length > 0 || summary.opening_balance !== 0)) list.push({
      __kind: "opening", __serialText: "", vch_date: filters.fromDate, voucher_type_name: tr("الرصيد السابق للفترة"),
      debit: summary.opening_balance > 0 ? summary.opening_balance : null, credit: summary.opening_balance < 0 ? Math.abs(summary.opening_balance) : null, balance: summary.opening_balance * sign,
    })
    visibleRows.forEach((row, index) => {
      const key = rowKey(row, index), count = detailCount(row), open = count > 0 && !collapsedRows.has(key)
      // «الاشارة السالبة للرصيد»: الرصيد المعروض فقط (الحساب الداخلي مدين − دائن)
      list.push({ ...row, balance: Number(row.balance || 0) * sign, __kind: "row", __serialText: String(++serial), __key: key, __details: count, __open: open })
      if (!open) return
      // أصناف الفاتورة: صف عناوين ثم صف لكل صنف، كل حقل في عمود (السند=رقم الصنف، الحركة=الاسم، الحساب=الكمية،
      // مدين=البونص، دائن=السعر، الرصيد=الخصم %، الملاحظة=المبلغ). عناوين الأعمدة الرقمية عبر __cellText (القيمة تبقى فارغة)
      const items = filters.showInvoiceDetails ? row.invoice_items || [] : []
      if (items.length) list.push({
        __kind: "item-head", __serialText: "",
        vch_code: tr("رقم الصنف"), voucher_type_name: tr("اسم الصنف"), account_name: tr("الكمية"), note: tr("المبلغ"),
        __cellText: { debit: tr("البونص"), credit: tr("السعر"), balance: tr("الخصم %") },
      })
      for (const item of items) list.push({
        __kind: "item", __serialText: "",
        vch_code: item.code || "", voucher_type_name: item.name || tr("صنف"),
        account_name: `${Number(item.quantity ?? 0)} ${item.unit || ""}`.trim(),
        debit: Number(item.bonus || 0) || null, credit: Number(item.unit_price || 0), balance: Number(item.discount_percent || 0) || null,
        note: money.format(Number(item.total_price || 0)),
      })
      // الشيكات: صف عناوين ثم صف لكل شيك (التاريخ=الاستحقاق، السند=رقم الشيك، الحركة=الحساب البنكي، الحساب=صاحب الشيك،
      // مدين=المبلغ، الملاحظة=الحالة)
      const cheques = filters.showCheques ? rowCheques(row) : []
      if (cheques.length) list.push({
        __kind: "cheque-head", __serialText: "",
        vch_date: tr("تاريخ الاستحقاق"), vch_code: tr("رقم الشيك"), voucher_type_name: tr("البنك / الحساب البنكي"), account_name: tr("صاحب الشيك"), note: tr("الحالة"),
        __cellText: { debit: tr("المبلغ") },
      })
      for (const cheque of cheques) list.push({
        __kind: "cheque", __serialText: "",
        vch_date: cheque.due_date?.slice(0, 10) || "", vch_code: String(cheque.number || ""), voucher_type_name: cheque.bank_account || "",
        account_name: cheque.owner || "", debit: Number(cheque.amount || 0), note: cheque.status || "",
      })
    })
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleRows, filters.showOpening, filters.showCheques, filters.showInvoiceDetails, filters.fromDate, summary, collapsedRows])
  const toggleRowRef = useRef(toggleRow)
  toggleRowRef.current = toggleRow
  const gridColumns = useMemo((): ReportGridColumn[] => [
    { key: "vch_date", label: tr("التاريخ"), width: 110, value: (row) => row.__kind === "cheque-head" ? row.vch_date : String(row.vch_date || "").slice(0, 10) },
    { key: "vch_code", label: tr("السند"), width: 150, render: (row) => row.__kind === "row"
      ? <span className="inline-flex items-center gap-1">{row.__details > 0 && <button type="button" className="report-detail-toggle" aria-expanded={row.__open} title={row.__open ? tr("إخفاء التفاصيل") : tr("عرض التفاصيل")} onClick={(event) => { event.stopPropagation(); toggleRowRef.current(row.__key) }}>{row.__open ? <ChevronDown size={13}/> : appDir() === "rtl" ? <ChevronLeft size={13}/> : <ChevronRight size={13}/>}<small>{row.__details}</small></button>}<VoucherLink id={row.voucher_id} type={row.vch_type} code={row.vch_code}/></span>
      : row.__kind === "item" || row.__kind === "cheque" || row.__kind === "item-head" || row.__kind === "cheque-head" ? <span className="report-detail-code">{row.vch_code}</span> : null },
    { key: "voucher_type_name", label: tr("الحركة"), width: 200, render: (row) => row.__kind === "row" ? <Badge variant={row.voucher_status === 2 ? "default" : "secondary"}>{row.voucher_type_name}</Badge> : row.__kind === "opening" ? <b>{row.voucher_type_name}</b> : <span>{row.voucher_type_name}</span> },
    { key: "account_name", label: tr("الحساب"), width: 300, value: (row) => row.__kind === "item" || row.__kind === "cheque" || row.__kind === "item-head" || row.__kind === "cheque-head" ? row.account_name : row.account_name ? `${row.account_name} (${row.account_code})` : "" },
    { key: "debit", label: tr("مدين"), type: "number", width: 130, total: summary.total_debit },
    { key: "credit", label: tr("دائن"), type: "number", width: 130, total: summary.total_credit },
    { key: "balance", label: tr("الرصيد"), type: "number", width: 150, total: summary.final_balance * sign },
    { key: "currency", label: tr("العملة"), width: 90, visible: filters.showTransactionCurrency, value: (row) => row.__kind === "row" ? row.currency_code || row.currency_name || "" : "" },
    { key: "note", label: tr("الملاحظة"), width: "*", minWidth: 220, value: (row) => row.note || row.voucher_note || "" },
    { key: "counter_accounts", label: tr("الحساب المقابل"), width: 240, visible: filters.showCounterAccounts },
  ], [summary, filters.showTransactionCurrency, filters.showCounterAccounts])

  const exportCsv = () => {
    const header = [tr("التاريخ"),tr("رقم السند"),tr("نوع الحركة"),tr("رقم الحساب"),tr("اسم الحساب"),tr("مدين"),tr("دائن"),tr("الرصيد"),tr("العملة"),tr("الملاحظة")]
    const csvRows = visibleRows.map(row => [row.vch_date?.slice(0,10),row.vch_code,row.voucher_type_name,row.account_code,row.account_name,row.debit,row.credit,Number(row.balance || 0) * sign,row.currency_code || row.currency_name || "",row.note || row.voucher_note || ""].map(value => `"${String(value ?? "").replace(/"/g,'""')}"`).join(","))
    const blob = new Blob(["\ufeff" + [header.join(","), ...csvRows].join("\n")], { type: "text/csv;charset=utf-8" })
    const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `${isReceivables ? "كشف-حساب-ذمم" : "كشف-حساب-محاسبي"}-${today()}.csv`; link.click(); URL.revokeObjectURL(link.href)
  }

  const title = isReceivables ? tr("كشف حساب ذمم") : tr("كشف حساب محاسبي")
  const subtitle = ''//isReceivables ? tr("متابعة حركة العملاء والموردين والأرصدة والشيكات من شاشة واحدة") : tr("عرض القيود والحركات والأرصدة المتسلسلة للحسابات المحاسبية")
  const statCards = [
    { label: tr("الرصيد السابق"), value: summary.opening_balance * sign },
    { label: tr("إجمالي المدين"), value: summary.total_debit, tone: "debit" },
    { label: tr("إجمالي الدائن"), value: summary.total_credit },
    { label: tr("الرصيد النهائي"), value: summary.final_balance * sign },
  ]

  return <ReportPage loading={loading || loadingMeta}>

      <ReportHeader icon={Landmark} category={tr("تقارير محاسبية")} title={<>{title}</>} description={<>{subtitle}</>} actions={<><Button variant="secondary" onClick={exportCsv} disabled={!visibleRows.length}><Download className="me-2 h-4 w-4"/>{tr("تصدير")}</Button><Button className="bg-white text-slate-900 hover:bg-slate-100" onClick={event => void printReportFrom(event.currentTarget)} disabled={!visibleRows.length}><Printer className="me-2 h-4 w-4"/>{tr("طباعة")}</Button></>} />

      <ReportFilters>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-6">
          {isReceivables && <ReportMultiChoice label={tr("نوع الذمة")} options={accountTypeOptions} selected={accountTypes} onChange={types => {
            setAccountTypes(types)
            if (!types.length) return
            const allowed = new Set(meta.accounts.filter((account: any) => types.includes(Number(account.type))).map(account => Number(account.id)))
            reportRequestRef.current += 1; setLoading(false); setActiveAccountId(null); setRows([]); setSummary(emptySummary)
            setFilters(current => ({ ...current, accountIds: current.accountIds.filter(id => allowed.has(id)) }))
          }} placeholder={tr("جميع الأنواع")}/>}
          <ReportMultiChoice label={isReceivables ? tr("الذمم") : tr("الحسابات")} printValue={activeAccount ? [activeAccount.code || activeAccount.account_code, activeAccount.name || activeAccount.account_name].filter(Boolean).join(" — ") : undefined} options={accountTypes.length ? meta.accounts.filter((account: any) => accountTypes.includes(Number(account.type))) : meta.accounts} selected={filters.accountIds} onChange={accountIds => { reportRequestRef.current += 1; setLoading(false); setFilters({...filters,accountIds}); setActiveAccountId(null); setRows([]); setSummary(emptySummary) }} placeholder={loadingMeta ? tr("جاري التحميل...") : tr("اختر الحسابات")}/>
          <div className="space-y-2"><Label>{tr("سلوك الرصيد")}</Label><Select value={filters.behavior} onValueChange={behavior => setFilters({...filters,behavior})}><SelectTrigger className="rounded-xl"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">{tr("جميع الحسابات")}</SelectItem><SelectItem value="debit">{tr("أرصدة مدينة")}</SelectItem><SelectItem value="credit">{tr("أرصدة دائنة")}</SelectItem><SelectItem value="zero">{tr("أرصدة صفرية")}</SelectItem></SelectContent></Select></div>
          <div className="space-y-2"><Label>{tr("من تاريخ")}</Label><div className="relative"><CalendarRange className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-teal-600"/><Input type="date" value={filters.fromDate} onChange={e => setFilters({...filters,fromDate:e.target.value})} className="rounded-xl ps-9"/></div></div>
          <div className="space-y-2"><Label>{tr("إلى تاريخ")}</Label><Input type="date" value={filters.toDate} onChange={e => setFilters({...filters,toDate:e.target.value})} className="rounded-xl"/></div>
          <ReportCurrencyFilter currencies={meta.currencies} value={filters.currencyIds[0]} onChange={id=>setFilters({...filters,currencyIds:[id]})}/>
          <ReportMultiChoice label={tr("الفروع")} options={meta.branches} selected={filters.branchIds} onChange={branchIds => setFilters({...filters,branchIds})} placeholder={tr("جميع الفروع المتاحة")}/>
          <ReportMultiChoice label={tr("المندوبون")} options={meta.salesmen} selected={filters.salesmanIds} onChange={salesmanIds => setFilters({...filters,salesmanIds})} placeholder={tr("جميع المندوبين")}/>
          <div className="space-y-2"><Label>{tr("حالة السند")}</Label><Select value={filters.status} onValueChange={status => setFilters({...filters,status})}><SelectTrigger className="rounded-xl"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="posted">{tr("معتمد فقط")}</SelectItem><SelectItem value="draft">{tr("مسودة فقط")}</SelectItem><SelectItem value="all">{tr("الكل")}</SelectItem></SelectContent></Select></div>
          <OtherCurrenciesFilter checked={filters.showOtherCurrencies} onCheckedChange={showOtherCurrencies=>setFilters({...filters,showOtherCurrencies})}/>
          <StatementOptions filters={filters} setFilters={setFilters}/>
        </div>

        <div className="mt-4 flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={reset}><RefreshCcw className="me-2 h-4 w-4"/>{tr("مسح الفلاتر")}</Button><Button data-report-apply onClick={() => void runReport()} disabled={loading || loadingMeta} className="min-w-36 rounded-xl bg-gradient-to-l from-teal-600 to-emerald-600 shadow-lg shadow-teal-600/20 hover:from-teal-700 hover:to-emerald-700">{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin"/> : <Search className="me-2 h-4 w-4"/>}{tr("عرض النتائج")}</Button></div>
      </ReportFilters>
    {error && <p className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p>}

      <section dir={appDir()} className="grid shrink-0 grid-cols-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-4">{statCards.map(card => <ReportSummaryCard key={card.label} label={card.label} highlight={card.tone === "debit"}>{money.format(card.value)}</ReportSummaryCard>)}</section>

      <section className={`grid min-h-[430px] flex-1 gap-4 ${selectedAccounts.length > 1 ? "xl:grid-cols-[360px_minmax(0,1fr)]" : "grid-cols-1"}`}>
        {selectedAccounts.length > 1 && <aside className="report-results print:hidden">
          <div className="shrink-0 border-b bg-gradient-to-l from-teal-50 to-white p-4 dark:from-teal-950/40 dark:to-slate-950"><div className="flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-xl bg-teal-600 text-white"><UsersRound className="h-4 w-4"/></span><div><h2 className="text-sm font-bold leading-snug">{isReceivables ? tr("الذمم المحددة") : tr("الحسابات المحددة")}</h2><p className="text-xs text-muted-foreground">{tr("اختر ")}{isReceivables ? tr("ذمة") : tr("حسابًا")}{tr(" لعرض حركاته")}</p></div></div></div>
          <div className="min-h-0 flex-1 overflow-y-auto"><table className="w-full table-fixed text-sm"><thead className="sticky top-0 z-10 bg-gradient-to-l from-teal-700 to-sky-700 text-white"><tr><th className="px-3 py-2.5 text-start">{isReceivables ? tr("اسم الذمة") : tr("اسم الحساب")}</th><th className="w-20 px-2 py-2.5 text-center">{tr("الإجراء")}</th></tr></thead><tbody>{selectedAccounts.map(account => { const isActive = Number(account.id) === activeAccountId; return <tr key={account.id} className={`border-b transition ${isActive ? "bg-teal-50 dark:bg-teal-950/30" : "hover:bg-slate-50 dark:hover:bg-slate-900"}`}><td className="min-w-0 px-3 py-3"><p className={`truncate text-[13px] font-semibold ${isActive ? "text-teal-800 dark:text-teal-200" : ""}`} title={account.name || account.account_name}>{account.name || account.account_name}</p><p className="mt-1 truncate font-mono text-xs text-muted-foreground">{account.code || account.account_code}</p></td><td className="px-2 py-3 text-center"><Button size="sm" variant={isActive ? "default" : "outline"} disabled={loading && isActive} onClick={() => void runReport(Number(account.id))} className={`h-8 rounded-lg px-3 ${isActive ? "bg-teal-600 hover:bg-teal-700" : ""}`}>{loading && isActive ? <Loader2 className="h-3.5 w-3.5 animate-spin"/> : tr("عرض")}</Button></td></tr>})}</tbody></table></div>
        </aside>}
        <section className="report-results">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b p-4 print:hidden"><div><h2 className="text-sm font-bold leading-snug">{tr("حركات الحساب")}{activeAccount ? ` — ${activeAccount.name || activeAccount.account_name}` : ""}</h2><p className="text-xs text-muted-foreground">{visibleRows.length.toLocaleString("ar-u-nu-latn")}{tr(" حركة ضمن الفترة المحددة")}</p></div><div className="relative w-full sm:w-80"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/><Input value={search} onChange={e => setSearch(e.target.value)} placeholder={tr("ابحث في النتائج...")} className="rounded-xl bg-muted/40 ps-9"/></div></div>
        <div className="flex min-h-[350px] flex-1 flex-col p-2">
          {detailKeys.length > 0 && <div className="mb-1.5 flex items-center justify-end gap-2 print:hidden">
            <span className="text-[11px] text-muted-foreground">{tr("تفاصيل الفواتير والشيكات تحت كل سند")}</span>
            {/* مفتاح: مُفعّل افتراضياً بعد «عرض النتائج» (كل التفاصيل مفتوحة)؛ إيقافه يطوي الكل */}
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-semibold"><Switch checked={allExpanded} onCheckedChange={toggleAll}/>{tr("إظهار التفاصيل")}</label>
          </div>}
          <ReportGrid
            rows={gridRows}
            columns={gridColumns}
            rowClassName={(row: any) => row.__kind === "opening" ? "report-row-opening" : row.__kind === "item-head" ? "report-row-detail report-row-detail-head" : row.__kind === "item" ? "report-row-detail report-row-detail-item" : row.__kind === "cheque-head" ? "report-row-detail report-row-detail-cheque-head" : row.__kind === "cheque" ? "report-row-detail report-row-detail-cheque" : row.__kind === "row" && row.__open ? "report-row-parent-open" : undefined}
            exportFileName={isReceivables ? tr("كشف حساب ذمم") : tr("كشف حساب محاسبي")}
            emptyText={loading ? undefined : tr("لا توجد حركات لعرضها")}
          />
        </div>
        </section>
      </section>

  </ReportPage>
}

export function ReceivablesStatementReport() { return <AccountStatementReport kind="receivables"/> }
export function AccountingStatementReport() { return <AccountStatementReport kind="accounting"/> }
