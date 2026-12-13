"use client"

import { tr } from "@/lib/i18n"
import { readJsonResponse } from "@/lib/read-json-response"
import { useEffect, useMemo, useState } from "react"
import { Loader2, Printer, Search, Trophy } from "lucide-react"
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
import { ReportMultiChoice, type ReportOption } from "./account-statement-report"

// الأصناف الأكثر مبيعاً — app/api/reports/best-selling-items
type Meta = { products: ReportOption[]; groups: ReportOption[]; warehouses: ReportOption[]; branches: ReportOption[]; customers: ReportOption[]; salesmen: ReportOption[] }
const today = () => new Date().toISOString().slice(0, 10)
const fmt = (value: unknown, digits = 2) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: digits })
const pct = (value: unknown) => `${Number(value || 0).toFixed(2)}%`

/** شريط نسبة صغير داخل الخلية */
function ShareBar({ value }: { value: number }) {
  return <span className="flex items-center gap-2">
    <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><span className="block h-full rounded-full bg-teal-500" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></span>
    <span className="tabular-nums">{pct(value)}</span>
  </span>
}

export function BestSellingItemsReport() {
  const [meta, setMeta] = useState<Meta>({ products: [], groups: [], warehouses: [], branches: [], customers: [], salesmen: [] })
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [fromDate, setFromDate] = useState(`${today().slice(0, 7)}-01`)
  const [toDate, setToDate] = useState(today())
  const [rankBy, setRankBy] = useState<"quantity" | "amount">("quantity")
  const [top, setTop] = useState("50")
  const [includeReturns, setIncludeReturns] = useState(true)
  const [selected, setSelected] = useState<Record<keyof Meta, number[]>>({ products: [], groups: [], warehouses: [], branches: [], customers: [], salesmen: [] })
  const [data, setData] = useState<{ rows: any[]; totals: any; rank_by: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/reports/best-selling-items?meta=1", { signal: controller.signal }).then(async (response) => {
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل الفلاتر"))
      setMeta(body)
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message) }).finally(() => { if (!controller.signal.aborted) setLoadingMeta(false) })
    return () => controller.abort()
  }, [])

  const choose = (key: keyof Meta) => (ids: number[]) => setSelected((current) => ({ ...current, [key]: ids }))

  const loadReport = async () => {
    if (fromDate > toDate) { setError(tr("تاريخ البداية بعد تاريخ النهاية")); return }
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({
        from_date: fromDate, to_date: toDate, rank_by: rankBy, top: String(Math.max(0, Math.floor(Number(top) || 0))),
        types: includeReturns ? "12,16" : "12",
        product_ids: selected.products.join(","), group_ids: selected.groups.join(","), warehouse_ids: selected.warehouses.join(","),
        branch_ids: selected.branches.join(","), customer_ids: selected.customers.join(","), salesman_ids: selected.salesmen.join(","),
      })
      const response = await fetch(`/api/reports/best-selling-items?${query}`)
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل تقرير الأصناف الأكثر مبيعاً"))
      setData(body)
    } catch (cause) {
      setData(null); setError(cause instanceof Error ? cause.message : tr("تعذر تحميل تقرير الأصناف الأكثر مبيعاً"))
    } finally { setLoading(false) }
  }

  const rows = useMemo(() => {
    const list = data?.rows || []
    const term = search.trim().toLowerCase()
    return term ? list.filter((row) => `${row.product_code} ${row.product_name} ${row.group_name}`.toLowerCase().includes(term)) : list
  }, [data, search])
  const totals = data?.totals
  const shownShare = totals ? (rankBy === "amount" ? (totals.sale_total ? totals.shown_amount / totals.sale_total * 100 : 0) : (totals.quantity ? totals.shown_quantity / totals.quantity * 100 : 0)) : 0

  return <ReportPage loading={loading || loadingMeta}>
    <ReportHeader icon={Trophy} category={tr("تقارير الأصناف")} title={tr("الأصناف الأكثر مبيعاً")}
      description={tr("ترتيب الأصناف حسب صافي الكمية أو قيمة المبيعات خلال الفترة، مع نسبة كل صنف من الإجمالي")}
      actions={<Button className="bg-white text-slate-900 hover:bg-slate-100" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!rows.length}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>} />
    <ReportFilters>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div><Label>{tr("من تاريخ")}</Label><Input type="date" lang="en" dir="ltr" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></div>
        <div><Label>{tr("إلى تاريخ")}</Label><Input type="date" lang="en" dir="ltr" value={toDate} onChange={(event) => setToDate(event.target.value)} /></div>
        <div><Label>{tr("الترتيب حسب")}</Label><Dropdown value={rankBy} options={[{ label: tr("الكمية المباعة"), value: "quantity" }, { label: tr("قيمة المبيعات"), value: "amount" }]} optionLabel="label" optionValue="value" onChange={(event: any) => setRankBy(event.value)} className="w-full" aria-label={tr("الترتيب حسب")} /></div>
        <div><Label>{tr("عدد الأصناف (0 = الكل)")}</Label><Input type="number" min={0} dir="ltr" value={top} onChange={(event) => setTop(event.target.value)} data-report-apply-on-enter onKeyDown={(event) => { if (event.key === "Enter") void loadReport() }} /></div>
        <ReportMultiChoice label={tr("الصنف")} options={meta.products} selected={selected.products} onChange={choose("products")} placeholder={tr("جميع الأصناف")} />
        <ReportMultiChoice label={tr("مجموعة الصنف")} options={meta.groups} selected={selected.groups} onChange={choose("groups")} placeholder={tr("جميع المجموعات")} />
        <ReportMultiChoice label={tr("العميل")} options={meta.customers} selected={selected.customers} onChange={choose("customers")} placeholder={tr("جميع العملاء")} />
        <ReportMultiChoice label={tr("المندوب")} options={meta.salesmen} selected={selected.salesmen} onChange={choose("salesmen")} placeholder={tr("جميع المندوبين")} />
        <ReportMultiChoice label={tr("المستودع")} options={meta.warehouses} selected={selected.warehouses} onChange={choose("warehouses")} placeholder={tr("جميع المستودعات")} />
        <ReportMultiChoice label={tr("الفرع")} options={meta.branches} selected={selected.branches} onChange={choose("branches")} placeholder={tr("جميع الفروع")} />
        <div><label className="flex items-center gap-2 text-sm"><Checkbox checked={includeReturns} onCheckedChange={(value) => setIncludeReturns(value === true)} />{tr("خصم مرتجعات المبيعات")}</label></div>
      </div>
      <div className="report-filter-actions">
        <Button data-report-apply onClick={() => void loadReport()} disabled={loading || loadingMeta}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض التقرير")}</Button>
      </div>
    </ReportFilters>
    {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    <section className="grid shrink-0 grid-cols-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-4">
      <ReportSummaryCard label={tr("الأصناف المباعة")}>{fmt(totals?.items, 0)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("صافي المبيعات")}>{fmt(totals?.sale_total)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("قيمة الأصناف المعروضة")}>{fmt(totals?.shown_amount)}</ReportSummaryCard>
      <ReportSummaryCard label={rankBy === "amount" ? tr("نسبتها من قيمة المبيعات") : tr("نسبتها من الكمية المباعة")} highlight>{pct(shownShare)}</ReportSummaryCard>
    </section>
    <section className="report-results">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div><h2 className="font-bold">{tr("الأصناف الأكثر مبيعاً")}</h2><p className="text-xs text-muted-foreground">{rows.length.toLocaleString("en-US")}{tr(" صنف")} · {tr("من")} <span dir="ltr" className="tabular-nums">{fromDate}</span> {tr("إلى")} <span dir="ltr" className="tabular-nums">{toDate}</span></p></div>
        <div className="relative w-full sm:w-80"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("ابحث داخل النتائج...")} className="rounded-xl bg-muted/40 ps-9" /></div>
      </div>
      <ReportGrid rows={rows} exportFileName={tr("الأصناف الأكثر مبيعاً")} emptyText={loading ? undefined : tr("لا توجد نتائج لعرضها")}
        onRowDoubleClick={(row: any) => openSectionInNewTab("item-card-report", { item_card_product_id: String(row.product_id) })}
        columns={[
          { key: "product_code", label: tr("رقم الصنف"), width: 140, render: (row: any) => <span className="font-mono font-bold text-teal-700" dir="ltr">{row.product_code}</span> },
          { key: "product_name", label: tr("الصنف"), width: "*", minWidth: 220 },
          { key: "group_name", label: tr("المجموعة"), width: 140 },
          { key: "quantity", label: tr("الكمية المباعة"), type: "number", width: 120, total: true },
          { key: "main_unit", label: tr("الوحدة"), width: 90 },
          { key: "quantity_share", label: tr("% من الكمية"), type: "number", width: 140, render: (row: any) => <ShareBar value={Number(row.quantity_share)} /> },
          { key: "sale_total", label: tr("صافي المبيعات"), type: "number", width: 130, total: true },
          { key: "amount_share", label: tr("% من المبيعات"), type: "number", width: 140, render: (row: any) => <ShareBar value={Number(row.amount_share)} /> },
          { key: "cumulative_share", label: tr("النسبة التراكمية"), type: "number", width: 120, value: (row: any) => Number(row.cumulative_share), render: (row: any) => <span className="tabular-nums">{pct(row.cumulative_share)}</span> },
          { key: "avg_price", label: tr("متوسط سعر البيع"), type: "number", width: 120 },
          { key: "bonus", label: tr("البونص"), type: "number", width: 90, total: true },
          { key: "invoices", label: tr("عدد الفواتير"), type: "number", width: 100, decimals: 0 },
          { key: "customers", label: tr("عدد العملاء"), type: "number", width: 100, decimals: 0 },
        ]} />
    </section>
  </ReportPage>
}
