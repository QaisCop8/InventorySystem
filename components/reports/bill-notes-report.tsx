"use client"
import { tr } from "@/lib/i18n"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Printer, RefreshCcw, ScrollText, Search } from "lucide-react"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportMultiChoice, type ReportOption } from "@/components/reports/account-statement-report"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatAmount } from "@/lib/decimals"
import { voucherHref } from "@/lib/voucher-links"
import { BILL_STATUS_OPTIONS, BillStatusBadge } from "@/components/bill-notes/bill-notes-shared"

// تقارير الكمبيالات (app/api/reports/bill-notes) — كالشامل لكل من الواردة والصادرة:
// تقرير الكمبيالات · تفصيلي فترات (أشهر الاستحقاق) · تفصيلي حسب التسديد · إجمالي
type View = "list" | "periods" | "payments" | "total"
const TITLES: Record<View, [string, string]> = {
  list: ["تقرير الكمبيالات الواردة", "تقرير الكمبيالات الصادرة"],
  periods: ["تقرير الكمبيالات الواردة تفصيلي فترات", "تقرير الكمبيالات الصادرة تفصيلي فترات"],
  payments: ["تقرير الكمبيالات الواردة تفصيلي حسب التسديد", "تقرير الكمبيالات الصادرة تفصيلي حسب التسديد"],
  total: ["تقرير إجمالي الكمبيالات الواردة", "تقرير إجمالي الكمبيالات الصادرة"],
}
const DESCRIPTIONS: Record<View, string> = {
  list: "كل كمبيالة بمبلغها والمسدد والمتبقي وأيام التأخير",
  periods: "المتبقي على كل طرف موزعاً على أشهر الاستحقاق: المتأخر ثم 12 شهراً ثم ما بعدها",
  payments: "كل كمبيالة وتحتها حركات التسديد والتجيير والارتداد والإغلاق مع سند القيد",
  total: "لكل طرف: عدد الكمبيالات ومبلغها والمسدد والمتبقي والمتأخر وأقرب استحقاق",
}
const STATUS_OPTIONS = BILL_STATUS_OPTIONS.map((row) => ({ id: row.id, name: tr(row.name) })) as ReportOption[]
const today = () => new Date().toISOString().slice(0, 10)
const monthLabel = (month: string) => {
  const [year, value] = month.split("-")
  return `${value}/${year}`
}
const emptyFilters = (view: View) => ({
  from: "", to: "", dueFrom: "", dueTo: "", asOf: today(), billNo: "",
  accountIds: [] as number[], currencyIds: [] as number[], branchIds: [] as number[],
  // التقارير التفصيلية بالفترات والإجمالي تخص المفتوح غالباً؛ القائمة والتسديد تعرض الكل
  statuses: view === "periods" ? [1, 2] : [] as number[],
})

export function BillNotesReport({ direction, view }: { direction: 1 | 2; view: View }) {
  const incoming = direction === 1
  const title = tr(TITLES[view][incoming ? 0 : 1])
  const [meta, setMeta] = useState<{ accounts: ReportOption[]; currencies: ReportOption[]; branches: ReportOption[] }>({ accounts: [], currencies: [], branches: [] })
  const [filters, setFilters] = useState(() => emptyFilters(view))
  const [rows, setRows] = useState<any[] | null>(null)
  const [months, setMonths] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    fetch(`/api/reports/bill-notes?meta=1&view=${view}&direction=${direction}`, { cache: "no-store" }).then((response) => response.json())
      .then((data) => setMeta({ accounts: data.accounts || [], currencies: data.currencies || [], branches: data.branches || [] })).catch(() => undefined)
  }, [direction, view])

  const run = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({
        view, direction: String(direction), from_date: filters.from, to_date: filters.to, due_from: filters.dueFrom, due_to: filters.dueTo, as_of: filters.asOf,
        bill_no: filters.billNo.trim(), account_ids: filters.accountIds.join(","), currency_ids: filters.currencyIds.join(","),
        branch_ids: filters.branchIds.join(","), statuses: filters.statuses.join(","),
      })
      const response = await fetch(`/api/reports/bill-notes?${query}`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر تحميل التقرير"))
      setRows(data.rows || []); setMonths(data.months || [])
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر تحميل التقرير")) } finally { setLoading(false) }
  }, [direction, filters, view])

  const party = incoming ? tr("العميل") : tr("المورد")
  const columns = useMemo<ReportGridColumn[]>(() => {
    const company = typeof window !== "undefined" ? sessionStorage.getItem("active_company_id") : null
    if (view === "total") return [
      { key: "account_code", label: tr("رقم الحساب"), width: 110 },
      { key: "account_name", label: party, width: "*", minWidth: 200 },
      { key: "currency_code", label: tr("العملة"), width: 80 },
      { key: "count", label: tr("عدد الكمبيالات"), type: "number", decimals: 0, width: 110, total: true },
      { key: "amount", label: tr("المبلغ"), type: "number", width: 130, total: true },
      { key: "paid_amount", label: tr("المسدد"), type: "number", width: 130, total: true },
      { key: "remaining", label: tr("المتبقي"), type: "number", width: 130, total: true },
      { key: "open_count", label: tr("المفتوحة"), type: "number", decimals: 0, width: 90, total: true },
      { key: "overdue_count", label: tr("المتأخرة"), type: "number", decimals: 0, width: 90, total: true },
      { key: "overdue", label: tr("المبلغ المتأخر"), type: "number", width: 130, total: true },
      { key: "closed_amount", label: tr("مغلق/مرتد/مجيّر"), type: "number", width: 130, total: true },
      { key: "next_due", label: tr("أقرب استحقاق"), width: 120 },
    ]
    if (view === "periods") return [
      { key: "account_code", label: tr("رقم الحساب"), width: 110 },
      { key: "account_name", label: party, width: 200 },
      { key: "currency_code", label: tr("العملة"), width: 80 },
      { key: "overdue", label: months[0] ? tr("قبل {0}", monthLabel(months[0])) : tr("متأخرة"), type: "number", width: 120, total: true },
      ...months.map((month, index) => ({ key: `m${index}`, label: monthLabel(month), type: "number" as const, width: 110, total: true })),
      { key: "later", label: tr("بعد ذلك"), type: "number", width: 110, total: true },
      { key: "total", label: tr("المجموع"), type: "number", width: 130, total: true },
    ]
    const bill: ReportGridColumn[] = [
      { key: "bill_no", label: tr("رقم الكمبيالة"), width: 120 },
      { key: "ref_code", label: tr("الإصدار"), width: 90 },
      { key: "account_name", label: party, width: 190 },
      { key: "issue_date", label: tr("تاريخ الإصدار"), width: 110 },
      { key: "due_date", label: tr("تاريخ الاستحقاق"), width: 110 },
      { key: "amount", label: tr("المبلغ"), type: "number", width: 120, total: true },
      { key: "paid_amount", label: tr("المسدد"), type: "number", width: 120, total: true },
      { key: "remaining", label: tr("المتبقي"), type: "number", width: 120, total: true },
      { key: "status_name", label: tr("الحالة"), width: 110, render: (row: any) => row.status ? <BillStatusBadge status={Number(row.status)} /> : "" },
    ]
    if (view === "payments") return [
      ...bill,
      { key: "move_kind", label: tr("الحركة"), width: 120 },
      { key: "move_date", label: tr("تاريخ الحركة"), width: 110 },
      { key: "move_amount", label: tr("مبلغ الحركة"), type: "number", width: 120, total: true },
      { key: "move_account_name", label: tr("الحساب"), width: 170 },
      { key: "journal_code", label: tr("سند القيد"), width: 110, render: (row: any) => row.journal_voucher_id
        ? <a className="font-semibold text-emerald-700 underline" href={voucherHref(Number(row.journal_voucher_id), 3, company)} target="_blank" rel="noreferrer">{row.journal_code}</a> : row.journal_code || "" },
      { key: "note", label: tr("ملاحظة"), width: "*", minWidth: 160 },
    ]
    return [
      ...bill,
      { key: "days_late", label: tr("أيام التأخير"), type: "number", decimals: 0, width: 100 },
      { key: "currency_code", label: tr("العملة"), width: 80 },
      { key: "bondsman", label: tr("الكفيل"), width: 150 },
      { key: "payment_for", label: tr("القيمة عن"), width: 160 },
      { key: "branch_name", label: tr("الفرع"), width: 120 },
      { key: "note", label: tr("ملاحظة"), width: "*", minWidth: 140 },
    ]
  }, [months, party, view])

  const summary = useMemo(() => {
    const list = (rows || []).filter((row) => view !== "payments" || row.__bill)
    const sum = (key: string) => list.reduce((total, row) => total + (Number(row[key]) || 0), 0)
    if (view === "periods") return [
      [tr("عدد الأطراف"), String(list.length)], [tr("المتأخر"), formatAmount(sum("overdue"))], [tr("مستحق خلال الأشهر"), formatAmount(months.reduce((total, _, index) => total + sum(`m${index}`), 0))], [tr("إجمالي المتبقي"), formatAmount(sum("total"))],
    ]
    if (view === "total") return [
      [tr("عدد الأطراف"), String(list.length)], [tr("المبلغ"), formatAmount(sum("amount"))], [tr("المتبقي"), formatAmount(sum("remaining"))], [tr("المتأخر"), formatAmount(sum("overdue"))],
    ]
    return [
      [tr("عدد الكمبيالات"), String(list.length)], [tr("المبلغ"), formatAmount(sum("amount"))], [tr("المسدد"), formatAmount(sum("paid_amount"))], [tr("المتبقي"), formatAmount(sum("remaining"))],
    ]
  }, [months, rows, view])

  const dateField = (label: string, key: "from" | "to" | "dueFrom" | "dueTo" | "asOf") => (
    <div className="space-y-2"><Label>{label}</Label><Input type="date" dir="ltr" value={filters[key]} onChange={(event) => setFilters({ ...filters, [key]: event.target.value })} className="rounded-xl" /></div>
  )

  return (
    <ReportPage loading={loading}>
      <ReportHeader icon={ScrollText} category={tr("تقارير الكمبيالات")} title={title} description={tr(DESCRIPTIONS[view])}
        actions={<Button className="bg-white text-emerald-800 hover:bg-emerald-50" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!rows?.length}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>} />

      <ReportFilters>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {view === "periods" ? dateField(tr("الأشهر ابتداءً من"), "asOf") : <>{dateField(tr("إصدار من تاريخ"), "from")}{dateField(tr("إصدار إلى تاريخ"), "to")}</>}
          {dateField(tr("استحقاق من تاريخ"), "dueFrom")}
          {dateField(tr("استحقاق إلى تاريخ"), "dueTo")}
          <ReportMultiChoice label={party} options={meta.accounts} selected={filters.accountIds} onChange={(accountIds) => setFilters({ ...filters, accountIds })} placeholder={incoming ? tr("كل العملاء") : tr("كل الموردين")} />
          <ReportMultiChoice label={tr("الحالة")} options={STATUS_OPTIONS} selected={filters.statuses} onChange={(statuses) => setFilters({ ...filters, statuses })} placeholder={tr("كل الحالات")} />
          <ReportMultiChoice label={tr("العملة")} options={meta.currencies} selected={filters.currencyIds} onChange={(currencyIds) => setFilters({ ...filters, currencyIds })} placeholder={tr("كل العملات")} />
          <ReportMultiChoice label={tr("الفرع")} options={meta.branches} selected={filters.branchIds} onChange={(branchIds) => setFilters({ ...filters, branchIds })} placeholder={tr("كل الفروع")} />
          <div className="space-y-2"><Label>{tr("رقم الكمبيالة أو الإصدار")}</Label><Input value={filters.billNo} onChange={(event) => setFilters({ ...filters, billNo: event.target.value })} placeholder={tr("الكل")} className="rounded-xl" /></div>
        </div>
        <div className="report-filter-actions mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3">
          <Button type="button" variant="outline" onClick={() => setFilters(emptyFilters(view))} disabled={loading} className="min-w-32 rounded-xl"><RefreshCcw className="me-2 h-4 w-4" />{tr("مسح الفلاتر")}</Button>
          <Button data-report-apply onClick={() => void run()} disabled={loading} className="min-w-36 rounded-xl bg-gradient-to-l from-teal-600 to-emerald-600"><Search className="me-2 h-4 w-4" />{tr("عرض التقرير")}</Button>
        </div>
      </ReportFilters>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}
      {rows && <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {summary.map(([label, value]) => <ReportSummaryCard key={label} label={label}>{value}</ReportSummaryCard>)}
        </div>
        <ReportGrid rows={rows} columns={columns} exportFileName={title} emptyText={tr("لا توجد كمبيالات للفلاتر المحددة")}
          rowClassName={(row: any) => view === "payments" && !row.__bill ? "report-row-muted" : undefined} />
      </>}
    </ReportPage>
  )
}

export const BillNotesInReport = () => <BillNotesReport direction={1} view="list" />
export const BillNotesInPeriodsReport = () => <BillNotesReport direction={1} view="periods" />
export const BillNotesInPaymentsReport = () => <BillNotesReport direction={1} view="payments" />
export const BillNotesInTotalReport = () => <BillNotesReport direction={1} view="total" />
export const BillNotesOutReport = () => <BillNotesReport direction={2} view="list" />
export const BillNotesOutPeriodsReport = () => <BillNotesReport direction={2} view="periods" />
export const BillNotesOutPaymentsReport = () => <BillNotesReport direction={2} view="payments" />
export const BillNotesOutTotalReport = () => <BillNotesReport direction={2} view="total" />
