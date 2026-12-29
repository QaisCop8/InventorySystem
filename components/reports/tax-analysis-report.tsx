"use client"

import { appDir, tr } from "@/lib/i18n"
import { arabicWordsMatch } from "@/lib/arabic-search"
import { amountNumberFormat } from "@/lib/decimals"
import { localIsoDate } from "@/lib/local-date"
import { readJsonResponse } from "@/lib/read-json-response"
import { formatDateTimeToBritish } from "@/lib/utils"
import { voucherHref } from "@/lib/voucher-links"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { TAX_ANALYSIS_REPORT } from "@/lib/tax-reports"
import { useEffect, useMemo, useState } from "react"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { ClipboardCheck, Download, FileBarChart, Loader2, Printer, RefreshCcw, Save, Search, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { ReportMultiChoice, type ReportOption } from "@/components/reports/account-statement-report"
import { ReportCurrencyFilter } from "@/components/reports/report-currency-filter"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { ReportHeader, ReportPage } from "@/components/reports/report-page"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { VizCard, VizTooltip } from "@/components/reports/statistical-dashboards"

// تقرير الضريبة تحليلي — app/api/reports/tax-analysis (lib/tax-analysis.ts). مراجعة داخلية: كل فواتير الفترة داخلة في
// الإجمالي دائماً، والمبلغ المستهدف للمقارنة فقط. البطاقات تبقى على كامل الفترة مهما كان البحث أو التبويب.
type Target = { id: number; from_date: string; to_date: string; branch_id: number | null; currency_id: number; basis: "net" | "total"; target_amount: number; notes: string; branch_name?: string; currency_code?: string }
type Meta = { currencies: any[]; branches: ReportOption[]; targets: Target[]; can_edit: boolean; can_view_log: boolean }
type Check = { key: string; level: "error" | "warning" | "info"; title: string; count: number; amount: number }
type Data = {
  rows: any[]; summary: any[]; checks: Check[]; findings: any[]; matching: any[]; tax_accounts: { id: number; code: string; name: string }[]
  comparison: { from: string; to: string; net: number; total: number; count: number } | null; currency_code: string; from_date: string; to_date: string
}
type Tab = "summary" | "documents" | "alerts" | "matching" | "analysis" | "log"
type GroupBy = "month" | "branch" | "customer" | "salesman" | "classification" | "type" | "user"

const money = amountNumberFormat("en-US")
const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })
const count = (value: number) => value.toLocaleString("en-US")
const today = () => localIsoDate()
const NO_META: Meta = { currencies: [], branches: [], targets: [], can_edit: false, can_view_log: false }
const emptyFilters = (currencyId = 0) => ({
  targetId: 0, from: `${today().slice(0, 7)}-01`, to: today(), currencyId, branchIds: [] as number[], basis: "net" as "net" | "total", target: "", compare: "none" as "none" | "previous" | "year", notes: "",
})
const LEVEL_STYLE = {
  error: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200",
  warning: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
  info: "border-border bg-muted/50 text-foreground",
}

export function TaxAnalysisReport() {
  const title = tr(TAX_ANALYSIS_REPORT.title)
  const { toast } = useToast()
  const [meta, setMeta] = useState<Meta>(NO_META)
  const [filters, setFilters] = useState(emptyFilters())
  const [data, setData] = useState<Data | null>(null)
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState("")
  const [tab, setTab] = useState<Tab>("summary")
  const [search, setSearch] = useState("")
  const [check, setCheck] = useState("")
  const [groupBy, setGroupBy] = useState<GroupBy>("month")
  const [log, setLog] = useState<any[] | null>(null)
  const set = (values: Partial<ReturnType<typeof emptyFilters>>) => setFilters((current) => ({ ...current, ...values }))

  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/reports/tax-analysis?meta=1", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل خيارات التقرير"))
      setMeta(body)
      setFilters(emptyFilters(Number(body.currencies?.[0]?.id || 0)))
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message) }).finally(() => { if (!controller.signal.aborted) setLoadingMeta(false) })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (tab !== "log" || log) return
    const controller = new AbortController()
    fetch("/api/reports/tax-analysis?view=log", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل السجل"))
      setLog(body.log || [])
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message) })
    return () => controller.abort()
  }, [tab, log])

  const load = async () => {
    setLoading(true); setError("")
    try {
      const params = new URLSearchParams({ from_date: filters.from, to_date: filters.to, report_currency_id: String(filters.currencyId), compare: filters.compare })
      if (filters.branchIds.length) params.set("branch_ids", filters.branchIds.join(","))
      const response = await fetch(`/api/reports/tax-analysis?${params}`, { cache: "no-store" })
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل المراجعة"))
      setData(body); setCheck("")
    } catch (cause) {
      setData(null); setError(cause instanceof Error ? cause.message : tr("تعذر تحميل المراجعة"))
    } finally { setLoading(false) }
  }

  const pickTarget = (id: number) => {
    const target = meta.targets.find((entry) => entry.id === id)
    if (!target) { set({ targetId: 0, target: "", notes: "" }); return }
    set({
      targetId: id, from: target.from_date, to: target.to_date, currencyId: target.currency_id, branchIds: target.branch_id ? [target.branch_id] : [],
      basis: target.basis, target: String(target.target_amount), notes: target.notes,
    })
  }
  const saveTarget = async () => {
    setError("")
    if (!(Number(filters.target) > 0)) { setError(tr("أدخل مبلغاً مستهدفاً أكبر من صفر")); return }
    if (filters.branchIds.length > 1) { setError(tr("المبلغ المستهدف يُحفظ لفرع واحد أو لكل الفروع")); return }
    setSaving(true)
    try {
      const response = await fetch("/api/reports/tax-analysis", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: filters.targetId || null, from_date: filters.from, to_date: filters.to, branch_id: filters.branchIds[0] || null, currency_id: filters.currencyId,
          basis: filters.basis, target_amount: Number(filters.target), notes: filters.notes,
        }),
      })
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر حفظ المبلغ المستهدف"))
      setMeta((current) => ({ ...current, targets: body.targets })); set({ targetId: Number(body.target.id) }); setLog(null)
      toast({ title: tr("تم حفظ المبلغ المستهدف") })
    } catch (cause) { setError(cause instanceof Error ? cause.message : tr("تعذر حفظ المبلغ المستهدف")) } finally { setSaving(false) }
  }
  const removeTarget = async () => {
    setSaving(true); setError("")
    try {
      const response = await fetch(`/api/reports/tax-analysis?id=${filters.targetId}`, { method: "DELETE" })
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر حذف المبلغ المستهدف"))
      setMeta((current) => ({ ...current, targets: body.targets })); set({ targetId: 0, target: "", notes: "" }); setLog(null)
    } catch (cause) { setError(cause instanceof Error ? cause.message : tr("تعذر حذف المبلغ المستهدف")) } finally { setSaving(false); setConfirmDelete(false) }
  }

  const salesNet = data?.summary.find((row) => row.key === "sales_net")
  const unapproved = data?.summary.find((row) => row.key === "unapproved")
  const basisLabel = filters.basis === "net" ? tr("بدون الضريبة") : tr("شامل الضريبة")
  // بدون الضريبة = الصافي الخاضع + المعفى
  const basisOf = (row: { net: number; exempt: number; total: number }) => (filters.basis === "net" ? row.net + row.exempt : row.total)
  const actual = salesNet ? basisOf(salesNet) : 0
  const target = Number(filters.target) || 0
  const compared = data?.comparison ? (filters.basis === "net" ? data.comparison.net : data.comparison.total) : null
  const alerts = (data?.checks || []).filter((entry) => entry.level !== "info").reduce((sum, entry) => sum + entry.count, 0)
  const checkTitle = useMemo(() => new Map((data?.checks || []).map((entry) => [entry.key, tr(entry.title)])), [data])

  const matches = (row: any) => arabicWordsMatch([row.vch_code, row.customer_name, row.vat_reg, row.manual_voucher, row.note, row.detail, row.user_name].join(" "), search)
  const documents = useMemo(() => (search.trim() ? (data?.rows || []).filter(matches) : data?.rows || []), [data, search]) // eslint-disable-line react-hooks/exhaustive-deps
  const findings = useMemo(() => (data?.findings || []).filter((row) => (!check || row.check === check) && (!search.trim() || matches(row))), [data, check, search]) // eslint-disable-line react-hooks/exhaustive-deps

  const live = useMemo(() => (data?.rows || []).filter((row) => !row.cancelled && (row.vch_type === 12 || row.vch_type === 16)), [data])
  const groupRows = (by: GroupBy) => {
    const groups = new Map<string, any>()
    for (const row of live) {
      const key = by === "month" ? row.vch_date.slice(0, 7) : by === "branch" ? row.branch_name : by === "customer" ? row.customer_name : by === "salesman" ? row.salesman_name
        : by === "classification" ? tr(row.classification_name) : by === "type" ? tr(row.type_name) : row.user_name
      const name = key || tr("غير محدد")
      const group = groups.get(name) || { name, invoices: 0, returns: 0, discount: 0, net: 0, vat: 0, exempt: 0, total: 0 }
      if (row.vch_type === 12) group.invoices++; else group.returns++
      for (const field of ["discount", "net", "vat", "exempt", "total"]) group[field] += row[field]
      groups.set(name, group)
    }
    const list = [...groups.values()]
    const all = list.reduce((sum, row) => sum + row.total, 0)
    for (const row of list) row.share = all ? (row.total / all) * 100 : 0
    return by === "month" ? list.sort((a, b) => a.name.localeCompare(b.name)) : list.sort((a, b) => b.total - a.total)
  }
  const grouped = useMemo(() => groupRows(groupBy), [live, groupBy]) // eslint-disable-line react-hooks/exhaustive-deps
  const monthly = useMemo(() => groupRows("month").map((row) => ({ ...row, untaxed: row.net + row.exempt })), [live]) // eslint-disable-line react-hooks/exhaustive-deps

  const number = (key: string, label: string, more: Partial<ReportGridColumn> = {}): ReportGridColumn => ({ key, label, type: "number", width: 125, ...more })
  const amounts = (total: boolean) => [number("discount", tr("الخصم"), { total }), number("net", tr("الصافي الخاضع"), { total }), number("vat", tr("ض.ق.م"), { total }), number("exempt", tr("معفاة"), { total }), number("total", tr("الإجمالي"), { total })]
  const statusName = (row: any) => (row.cancelled ? tr("ملغى") : row.status === 2 ? tr("معتمد") : tr("غير معتمد"))
  const summaryColumns: ReportGridColumn[] = [{ key: "label", label: tr("البيان"), width: 230, minWidth: 200, value: (row) => tr(row.label) }, number("count", tr("العدد"), { decimals: 0, width: 90 }), ...amounts(false)]
  // الملغاة ظاهرة في القائمة وخارج المجاميع، كما في الملخص
  const documentTotal = (key: string) => documents.reduce((sum, row) => sum + (row.cancelled ? 0 : Number(row[key]) || 0), 0)
  const documentColumns: ReportGridColumn[] = [
    { key: "vch_date", label: tr("التاريخ"), width: 105 }, { key: "vch_code", label: tr("رقم السند"), width: 125 }, { key: "type_name", label: tr("النوع"), width: 120, value: (row) => tr(row.type_name) },
    { key: "customer_name", label: tr("اسم العميل"), width: "*", minWidth: 180 }, { key: "status_name", label: tr("الحالة"), width: 100, value: statusName },
    ...amounts(false).map((column) => ({ ...column, total: documentTotal(column.key) })),
    number("journal_total", tr("المبلغ في القيد")), number("journal_vat", tr("الضريبة في القيد")),
    { key: "classification_name", label: tr("التصنيف"), width: 95, value: (row) => tr(row.classification_name) }, number("vat_percent", tr("النسبة %"), { width: 90 }),
    { key: "vat_reg", label: tr("رقم مشتغل مرخص"), width: 130 }, { key: "manual_voucher", label: tr("السند اليدوي"), width: 110 },
    { key: "branch_name", label: tr("الفرع"), width: 130 }, { key: "salesman_name", label: tr("المندوب"), width: 130 }, { key: "user_name", label: tr("المستخدم"), width: 130 }, { key: "insert_date", label: tr("تاريخ الإدخال"), width: 110 },
  ]
  const typeName = (type: number) => tr(type === 12 ? "فاتورة مبيعات" : type === 16 ? "مرتجع مبيعات" : type === 6 ? "إشعار دائن" : "إشعار مدين")
  const findingColumns: ReportGridColumn[] = [
    { key: "check", label: tr("التنبيه"), width: 210, value: (row) => checkTitle.get(row.check) || row.check }, { key: "vch_code", label: tr("رقم السند"), width: 190 },
    { key: "vch_type", label: tr("النوع"), width: 120, value: (row) => typeName(row.vch_type) }, { key: "vch_date", label: tr("التاريخ"), width: 105 },
    { key: "customer_name", label: tr("اسم العميل"), width: "*", minWidth: 170 }, number("amount", tr("المبلغ")), { key: "detail", label: tr("التفاصيل"), width: 260, value: (row) => (row.detail ? tr(row.detail, ...(row.detail_args || [])) : "") }, { key: "user_name", label: tr("المستخدم"), width: 140 },
  ]
  const matchingColumns: ReportGridColumn[] = [{ key: "label", label: tr("البيان"), width: 230, minWidth: 200, value: (row) => tr(row.label) }, number("documents", tr("الضريبة في السندات"), { width: 170, total: true }), number("ledger", tr("حركة حساب الضريبة"), { width: 170, total: true }), number("difference", tr("الفرق"), { total: true })]
  const groupColumns: ReportGridColumn[] = [{ key: "name", label: tr("المجموعة"), width: 200, minWidth: 160 }, number("invoices", tr("عدد الفواتير"), { decimals: 0, total: true }), number("returns", tr("عدد المرتجعات"), { decimals: 0, total: true }), ...amounts(true), number("share", tr("من الإجمالي %"))]
  const actionName: Record<string, string> = { create: tr("إضافة"), update: tr("تعديل"), delete: tr("حذف") }
  const describe = (value: any) => (value ? `${value.from_date} - ${value.to_date} · ${money.format(value.target_amount)} ${value.basis === "net" ? tr("بدون الضريبة") : tr("شامل الضريبة")}` : "")
  const logColumns: ReportGridColumn[] = [
    { key: "created_at", label: tr("التاريخ والوقت"), width: 150, value: (row) => formatDateTimeToBritish(row.created_at) }, { key: "user_name", label: tr("المستخدم"), width: 160 }, { key: "action", label: tr("العملية"), width: 90, value: (row) => actionName[row.action] || row.action },
    { key: "old_value", label: tr("القيمة السابقة"), width: "*", minWidth: 270, value: (row) => describe(row.old_value) }, { key: "new_value", label: tr("القيمة الجديدة"), width: "*", minWidth: 270, value: (row) => describe(row.new_value) },
    { key: "branch_name", label: tr("الفرع"), width: 130, value: (row) => row.branch_name || tr("كل الفروع") }, { key: "currency_code", label: tr("العملة"), width: 80 },
  ]

  const openVoucher = (row: any) => { if (row.id) window.open(voucherHref(Number(row.id), Number(row.vch_type), sessionStorage.getItem("active_company_id")), "_blank", "noopener,noreferrer") }
  const rowClass = (row: any) => (row.cancelled ? "report-row-muted" : undefined)

  const exportExcel = async () => {
    if (!data) return
    const XLSX = await import("xlsx")
    const book = XLSX.utils.book_new()
    book.Workbook = { Views: [{ RTL: appDir() === "rtl" }] }
    const heading = [[title], [tr("تقرير مراجعة داخلي، لا يحل محل الكشف الضريبي الرسمي")], [`${tr("الفترة")}: ${data.from_date} - ${data.to_date} · ${data.currency_code}`], []]
    const add = (name: string, columns: ReportGridColumn[], rows: any[]) => {
      const sheet = XLSX.utils.aoa_to_sheet([...heading, columns.map((column) => column.label), ...rows.map((row) => columns.map((column) => (column.value ? column.value(row) : row[column.key]) ?? ""))])
      sheet["!cols"] = columns.map((column) => ({ wch: typeof column.width === "number" ? Math.max(10, Math.round(column.width / 8)) : 32 }))
      XLSX.utils.book_append_sheet(book, sheet, name.slice(0, 31))
    }
    // كامل الفترة دائماً، لا نتيجة البحث
    add(tr("الملخص"), summaryColumns, target > 0 ? [...data.summary, { label: `${tr("المبلغ المستهدف")} (${basisLabel})`, total: target }, { label: tr("الفرق عن المستهدف"), total: actual - target }] : data.summary)
    add(tr("السندات"), documentColumns, data.rows)
    add(tr("التنبيهات"), findingColumns, data.findings)
    add(tr("مطابقة الضريبة"), matchingColumns, data.matching)
    add(tr("التحليل الشهري"), groupColumns, groupRows("month"))
    XLSX.writeFile(book, `${title}-${data.from_date}-${data.to_date}.xlsx`)
  }

  const tabs: { key: Tab; label: string; badge?: number }[] = [
    { key: "summary", label: tr("الملخص") }, { key: "documents", label: tr("السندات"), badge: data?.rows.length }, { key: "alerts", label: tr("التنبيهات"), badge: data ? alerts : undefined },
    { key: "matching", label: tr("مطابقة الضريبة") }, { key: "analysis", label: tr("التحليل") }, ...(meta.can_view_log ? [{ key: "log" as Tab, label: tr("سجل المستهدف") }] : []),
  ]
  const partial = search.trim() !== "" && ((tab === "documents" && documents.length !== (data?.rows.length || 0)) || tab === "alerts")
  const select = <T extends string>(label: string, value: T, onChange: (value: T) => void, options: [T, string][]) => (
    <div className="space-y-2"><Label>{label}</Label><Select value={value} onValueChange={(next) => onChange(next as T)} dir={appDir()}><SelectTrigger className="w-full rounded-xl" aria-label={label}><SelectValue /></SelectTrigger><SelectContent>{options.map(([key, name]) => <SelectItem key={key} value={key}>{name}</SelectItem>)}</SelectContent></Select></div>
  )
  const searchBox = <div className="relative w-full sm:w-80"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("ابحث داخل النتائج...")} className="rounded-xl bg-muted/40 ps-9" /></div>

  return <ReportPage loading={loading || loadingMeta}>
    <ReportHeader icon={ClipboardCheck} category={tr("تقارير ضريبية")} title={title}
      description={<>{tr("تقرير مراجعة داخلي، لا يحل محل الكشف الضريبي الرسمي")}{partial && <> · {tr("قائمة جزئية حسب البحث، والبطاقات لكامل الفترة")}</>}</>}
      actions={<>
        <Button variant="secondary" onClick={() => void exportExcel()} disabled={!data}><Download className="me-2 h-4 w-4" />{tr("تصدير")}</Button>
        <Button className="bg-white text-slate-900 hover:bg-slate-100" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!data}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>
      </>} />
    <ReportFilters>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="space-y-2"><Label>{tr("من تاريخ")}</Label><Input type="date" lang="en" dir="ltr" value={filters.from} onChange={(event) => set({ from: event.target.value })} /></div>
        <div className="space-y-2"><Label>{tr("إلى تاريخ")}</Label><Input type="date" lang="en" dir="ltr" value={filters.to} onChange={(event) => set({ to: event.target.value })} /></div>
        <ReportMultiChoice label={tr("الفرع")} options={meta.branches} selected={filters.branchIds} onChange={(branchIds) => set({ branchIds })} placeholder={tr("جميع الفروع المتاحة")} />
        <ReportCurrencyFilter currencies={meta.currencies} value={filters.currencyId} onChange={(currencyId) => set({ currencyId })} />
        {select(tr("المقارنة مع"), filters.compare, (compare) => set({ compare }), [["none", tr("بدون مقارنة")], ["previous", tr("الفترة السابقة")], ["year", tr("نفس الفترة من السنة السابقة")]])}
        {select(tr("مستهدف محفوظ"), String(filters.targetId), (id) => pickTarget(Number(id)), [["0", tr("مستهدف جديد")], ...meta.targets.map((entry): [string, string] => [String(entry.id), `${entry.from_date} - ${entry.to_date} · ${money.format(entry.target_amount)} ${entry.currency_code || ""} · ${entry.branch_name || tr("كل الفروع")}`])])}
        <div className="space-y-2"><Label>{tr("المبلغ المستهدف للمبيعات")}</Label><Input type="number" min={0} dir="ltr" value={filters.target} onChange={(event) => set({ target: event.target.value })} /></div>
        {select(tr("أساس المقارنة"), filters.basis, (basis) => set({ basis }), [["net", tr("بدون الضريبة")], ["total", tr("شامل الضريبة")]])}
        <div className="space-y-2 xl:col-span-2"><Label>{tr("ملاحظات المستهدف")}</Label><Input value={filters.notes} maxLength={500} onChange={(event) => set({ notes: event.target.value })} /></div>
      </div>
      <div className="report-filter-actions">
        {meta.can_edit && filters.targetId > 0 && <Button variant="outline" onClick={() => setConfirmDelete(true)} disabled={saving}><Trash2 className="me-2 h-4 w-4" />{tr("حذف المستهدف")}</Button>}
        {meta.can_edit && <Button variant="outline" onClick={() => void saveTarget()} disabled={saving}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ المستهدف")}</Button>}
        <Button variant="outline" onClick={() => { setFilters(emptyFilters(Number(meta.currencies[0]?.id || 0))); setData(null); setSearch(""); setCheck(""); setError("") }}><RefreshCcw className="me-2 h-4 w-4" />{tr("مسح الفلاتر")}</Button>
        <Button data-report-apply onClick={() => void load()} disabled={loading || loadingMeta}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض التقرير")}</Button>
      </div>
    </ReportFilters>
    {error && <p role="alert" className="shrink-0 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}

    {data && salesNet && <section className="grid shrink-0 grid-cols-2 gap-[10px] lg:grid-cols-3 2xl:grid-cols-6">
      <ReportSummaryCard label={`${tr("صافي المبيعات")} (${basisLabel})`} highlight>{money.format(actual)} {data.currency_code}</ReportSummaryCard>
      <ReportSummaryCard label={tr("إجمالي ض.ق.م")}>{money.format(salesNet.vat)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("الفرق عن المستهدف")}>{target > 0 ? <span className={actual >= target ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}>{money.format(actual - target)} ({((actual / target) * 100).toFixed(1)}%)</span> : "—"}</ReportSummaryCard>
      <ReportSummaryCard label={data.comparison ? tr("مقارنة مع {0} - {1}", data.comparison.from, data.comparison.to) : tr("المقارنة")}>{compared == null ? "—" : <>{money.format(actual - compared)}{compared ? ` (${(((actual - compared) / Math.abs(compared)) * 100).toFixed(1)}%)` : ""}</>}</ReportSummaryCard>
      <ReportSummaryCard label={tr("غير معتمد ({0} سند)", count(unapproved?.count || 0))}>{money.format(unapproved ? basisOf(unapproved) : 0)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("تنبيهات تحتاج مراجعة")}>{count(alerts)}</ReportSummaryCard>
    </section>}

    <section className="report-results">
      <div role="tablist" aria-label={title} className="flex shrink-0 gap-1 overflow-x-auto border-b px-3 print:hidden">
        {tabs.map((entry) => <button key={entry.key} type="button" role="tab" aria-selected={tab === entry.key} onClick={() => setTab(entry.key)}
          className={`flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm font-bold transition ${tab === entry.key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
          {entry.label}{entry.badge != null && <span className="rounded-full bg-muted px-2 text-xs tabular-nums text-foreground">{count(entry.badge)}</span>}
        </button>)}
      </div>
      {tab === "log" ? <div className="p-3">{log ? <ReportGrid key="log" fillWidth rows={log} columns={logColumns} exportFileName={tr("سجل المستهدف")} emptyText={tr("لا توجد عمليات مسجلة")} /> : <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>}</div>
        : !data ? <div className="px-4 py-16 text-center text-muted-foreground"><FileBarChart className="mx-auto mb-3 h-10 w-10 opacity-40" />{tr("اختر الفترة ثم اضغط عرض التقرير")}</div>
        : <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
          {tab === "summary" && <>
            <ReportGrid key="summary" fillWidth rows={data.summary} columns={summaryColumns} height={360} showSerial={false} exportFileName={title} rowClassName={(row) => (row.bold ? "report-row-subtotal" : row.outside ? "report-row-muted" : undefined)} />
            {monthly.length > 1 && <div className="viz-root"><VizCard title="المبيعات الشهرية" subtitle="صافي المبيعات بدون الضريبة، والضريبة عليها" legend={[{ label: "صافي المبيعات", color: "var(--viz-series-1)" }, { label: "ض.ق.م", color: "var(--viz-series-2)" }]}>
              <div className="h-64" dir="ltr"><ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthly} barGap={2}>
                  <CartesianGrid vertical={false} stroke="var(--viz-grid)" /><XAxis dataKey="name" stroke="var(--viz-axis)" fontSize={11} tickLine={false} /><YAxis stroke="var(--viz-axis)" fontSize={11} tickLine={false} tickFormatter={(value) => compactNumber.format(value)} />
                  <Tooltip cursor={{ fill: "var(--viz-hover)" }} content={<VizTooltip />} />
                  <Bar dataKey="untaxed" name={tr("صافي المبيعات")} fill="var(--viz-series-1)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="vat" name={tr("ض.ق.م")} fill="var(--viz-series-2)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer></div>
            </VizCard></div>}
          </>}
          {tab === "documents" && <>
            <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">{search.trim() ? tr("{0} من {1} سند", count(documents.length), count(data.rows.length)) : tr("كل سندات الفترة: {0}", count(data.rows.length))} · {tr("الملغاة خارج المجموع")}</p>{searchBox}</div>
            <ReportGrid key="documents" rows={documents} columns={documentColumns} height={520} exportFileName={title} rowClassName={rowClass} onRowDoubleClick={openVoucher} emptyText={tr("لا توجد سندات مطابقة")} />
          </>}
          {tab === "alerts" && <>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {data.checks.filter((entry) => entry.count > 0).map((entry) => <button key={entry.key} type="button" aria-pressed={check === entry.key} onClick={() => setCheck(check === entry.key ? "" : entry.key)}
                className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-start text-sm font-bold ${LEVEL_STYLE[entry.level]} ${check === entry.key ? "ring-2 ring-primary" : ""}`}>
                <span>{tr(entry.title)}</span><span className="tabular-nums">{count(entry.count)}</span>
              </button>)}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">{check ? checkTitle.get(check) : tr("كل التنبيهات")} · {count(findings.length)}</p>{searchBox}</div>
            <ReportGrid key="alerts" fillWidth rows={findings} columns={findingColumns} height={460} exportFileName={tr("التنبيهات")} onRowDoubleClick={openVoucher} emptyText={tr("لا توجد تنبيهات")} />
          </>}
          {tab === "matching" && <>
            <p className="text-sm text-muted-foreground">{data.tax_accounts.length ? tr("حساب الضريبة: {0}", data.tax_accounts.map((account) => `${account.code} ${account.name}`).join("، ")) : tr("لم يحدد حساب ضريبة المبيعات في الإعدادات")}</p>
            <ReportGrid key="matching" fillWidth rows={data.matching} columns={matchingColumns} height={330} showSerial={false} exportFileName={tr("مطابقة الضريبة")} rowClassName={(row) => (Math.abs(row.difference) > 0.05 ? "report-row-subtotal" : undefined)} />
          </>}
          {tab === "analysis" && <>
            <div className="w-full sm:w-72">{select(tr("تجميع حسب"), groupBy, setGroupBy, [["month", tr("الشهر")], ["branch", tr("الفرع")], ["customer", tr("العميل")], ["salesman", tr("المندوب")], ["classification", tr("التصنيف الضريبي")], ["type", tr("نوع السند")], ["user", tr("المستخدم")]])}</div>
            <ReportGrid key={`analysis-${groupBy}`} fillWidth rows={grouped} columns={groupColumns} height={460} exportFileName={tr("التحليل")} emptyText={tr("لا توجد سندات مطابقة")} />
          </>}
        </div>}
    </section>
    <ConfirmDialogYesNo useAppDialog visible={confirmDelete} busy={saving} message={tr("هل تريد حذف المبلغ المستهدف؟")} onConfirm={() => void removeTarget()} onCancel={() => setConfirmDelete(false)} />
  </ReportPage>
}
