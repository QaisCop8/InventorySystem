"use client"

import { tr } from "@/lib/i18n"
import { readJsonResponse } from "@/lib/read-json-response"
import { useMemo, useState } from "react"
import { Hourglass, Loader2, Printer, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import Dropdown from "@/components/common/FocusDropdown"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { openSectionInNewTab } from "@/lib/new-tab-handoff"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { ReportGrid } from "@/components/reports/report-grid"
import { useInventoryFilters } from "./inventory-filters"

// أصناف لم تتحرك منذ تاريخ — app/api/reports/stagnant-items
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
const fmt = (value: unknown, digits = 2) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: digits })
const PERIODS = [30, 60, 90, 180, 365]

export function StagnantItemsReport() {
  const { controls, filterQuery, loadingFilters, filterError } = useInventoryFilters("/api/reports/stagnant-items")
  const [since, setSince] = useState(daysAgo(90))
  const [basis, setBasis] = useState<"movement" | "sales">("movement")
  const [withBalance, setWithBalance] = useState(true)
  const [search, setSearch] = useState("")
  const [data, setData] = useState<{ rows: any[]; totals: any; since: string; basis: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [resultSearch, setResultSearch] = useState("")

  const loadReport = async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch(`/api/reports/stagnant-items?since=${since}&basis=${basis}&with_balance=${withBalance ? 1 : 0}&${filterQuery}&search=${encodeURIComponent(search.trim())}`)
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل تقرير الأصناف الراكدة"))
      setData(body)
    } catch (cause) {
      setData(null); setError(cause instanceof Error ? cause.message : tr("تعذر تحميل تقرير الأصناف الراكدة"))
    } finally { setLoading(false) }
  }

  const rows = useMemo(() => {
    const list = data?.rows || []
    const term = resultSearch.trim().toLowerCase()
    return term ? list.filter((row) => `${row.product_code} ${row.product_name} ${row.category}`.toLowerCase().includes(term)) : list
  }, [data, resultSearch])
  const totals = data?.totals
  const bySales = (data?.basis || basis) === "sales"

  return <ReportPage loading={loading || loadingFilters}>
    <ReportHeader icon={Hourglass} category={tr("تقارير الأصناف")} title={tr("أصناف لم تتحرك منذ")}
      description={tr("الأصناف التي لم تُسجَّل لها حركة مخزنية (أو بيع) منذ التاريخ المحدد، مع رصيدها وقيمتها")}
      actions={<Button className="bg-white text-slate-900 hover:bg-slate-100" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!rows.length}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>} />
    <ReportFilters>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div><Label>{tr("لم يتحرك منذ تاريخ")}</Label><Input type="date" lang="en" dir="ltr" value={since} onChange={(event) => setSince(event.target.value)} /></div>
        <div><Label>{tr("أو منذ")}</Label><Dropdown value={PERIODS.find((days) => daysAgo(days) === since) ?? null} options={PERIODS.map((days) => ({ label: `${days} ${tr("يوم")}`, value: days }))} optionLabel="label" optionValue="value" placeholder={tr("اختر مدة")} onChange={(event: any) => setSince(daysAgo(Number(event.value)))} className="w-full" aria-label={tr("أو منذ")} /></div>
        <div><Label>{tr("نوع الحركة")}</Label><Dropdown value={basis} options={[{ label: tr("أي حركة مخزنية"), value: "movement" }, { label: tr("المبيعات فقط"), value: "sales" }]} optionLabel="label" optionValue="value" onChange={(event: any) => setBasis(event.value)} className="w-full" aria-label={tr("نوع الحركة")} /></div>
        <div><Label>{tr("رقم/اسم الصنف")}</Label><Input value={search} onChange={(event) => setSearch(event.target.value)} data-report-apply-on-enter onKeyDown={(event) => { if (event.key === "Enter") void loadReport() }} /></div>
        {controls}
        <div><label className="flex items-center gap-2 text-sm"><Checkbox checked={withBalance} onCheckedChange={(value) => setWithBalance(value === true)} />{tr("الأصناف التي لها رصيد فقط")}</label></div>
      </div>
      <div className="report-filter-actions">
        <Button data-report-apply onClick={() => void loadReport()} disabled={loading || loadingFilters || !!filterError}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض التقرير")}</Button>
      </div>
    </ReportFilters>
    {(error || filterError) && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error || filterError}</p>}
    <section className="grid shrink-0 grid-cols-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-3">
      <ReportSummaryCard label={tr("عدد الأصناف الراكدة")}>{fmt(totals?.items, 0)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("قيمة المخزون الراكد (بمتوسط الكلفة)")} highlight>{fmt(totals?.stock_value)}</ReportSummaryCard>
      <ReportSummaryCard label={bySales ? tr("لم تُبع إطلاقاً") : tr("لم تتحرك إطلاقاً")}>{fmt(totals?.never_moved, 0)}</ReportSummaryCard>
    </section>
    <section className="report-results">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div><h2 className="font-bold">{bySales ? tr("أصناف لم تُبع منذ ") : tr("أصناف لم تتحرك منذ ")}{data?.since || since}</h2><p className="text-xs text-muted-foreground">{rows.length.toLocaleString("en-US")}{tr(" صنف")}</p></div>
        <div className="relative w-full sm:w-80"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={resultSearch} onChange={(event) => setResultSearch(event.target.value)} placeholder={tr("ابحث داخل النتائج...")} className="rounded-xl bg-muted/40 ps-9" /></div>
      </div>
      <ReportGrid rows={rows} exportFileName={tr("أصناف لم تتحرك")} emptyText={loading ? undefined : tr("لا توجد نتائج لعرضها")}
        onRowDoubleClick={(row: any) => openSectionInNewTab("item-card-report", { item_card_product_id: String(row.id) })}
        columns={[
          { key: "product_code", label: tr("رقم الصنف"), width: 140, render: (row: any) => <span className="font-mono font-bold text-teal-700" dir="ltr">{row.product_code}</span> },
          { key: "product_name", label: tr("الصنف"), width: "*", minWidth: 220 },
          { key: "category", label: tr("المجموعة"), width: 140 },
          { key: "balance", label: tr("الرصيد"), type: "number", width: 110, total: true },
          { key: "main_unit", label: tr("الوحدة"), width: 90 },
          { key: "average_cost", label: tr("متوسط الكلفة"), type: "number", width: 120 },
          { key: "stock_value", label: tr("قيمة المخزون"), type: "number", width: 130, total: true },
          { key: "last_movement_at", label: tr("آخر حركة"), width: 110, value: (row: any) => row.last_movement_at || tr("لا توجد") },
          ...(bySales ? [{ key: "last_sale_at", label: tr("آخر بيع"), width: 110, value: (row: any) => row.last_sale_at || tr("لا يوجد") }] : []),
          { key: "days_idle", label: tr("أيام بلا حركة"), type: "number" as const, width: 110, decimals: 0, value: (row: any) => row.days_idle ?? "", render: (row: any) => row.days_idle == null ? <span className="text-rose-700">{tr("لم يتحرك")}</span> : <span className="tabular-nums">{fmt(row.days_idle, 0)}</span> },
        ]} />
    </section>
  </ReportPage>
}
