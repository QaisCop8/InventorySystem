"use client"

import { tr } from "@/lib/i18n"
import { readJsonResponse } from "@/lib/read-json-response"
import { useEffect, useMemo, useState } from "react"
import { BadgePercent, Gift, Loader2, Printer, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import Dropdown from "@/components/common/FocusDropdown"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { openSectionInNewTab } from "@/lib/new-tab-handoff"
import { voucherHref } from "@/lib/voucher-links"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { ReportMultiChoice, type ReportOption } from "./account-statement-report"

// تقارير الخصم والبونص (تقارير الأصناف) — مبنية على تقارير الشامل «الخصم تفصيلي/إجمالي الخصم/البونص تفصيلي/إجمالي البونص».
// الخادم: app/api/reports/discount-bonus?view=… (lib/discount-bonus-report.ts)
type View = "discount-detail" | "discount-total" | "bonus-detail" | "bonus-total"
type Meta = { products: ReportOption[]; groups: ReportOption[]; warehouses: ReportOption[]; branches: ReportOption[]; customers: ReportOption[]; suppliers: ReportOption[]; salesmen: ReportOption[] }
type FilterKey = "products" | "groups" | "warehouses" | "branches" | "accounts" | "salesmen"

const TITLES: Record<View, { title: string; description: string }> = {
  "discount-detail": { title: "الخصم تفصيلي", description: "كل حركة صنف عليها خصم: المبلغ قبل الخصم، خصم الصنف وخصم الفاتورة، النسبة والمبلغ بعد الخصم" },
  "discount-total": { title: "الخصم اجمالي", description: "مجموع الخصم لكل صنف أو عميل خلال الفترة مع نسبته من المبلغ قبل الخصم" },
  "bonus-detail": { title: "البونص تفصيلي", description: "كل حركة صنف فيها بونص: الكمية والبونص والسعر وقيمة البونص" },
  "bonus-total": { title: "البونص اجمالي", description: "مجموع الكمية والبونص لكل صنف بالوحدة الرئيسية مع نسبة البونص ومتوسط السعر وقيمة البونص" },
}

const firstOfYear = () => `${new Date().toISOString().slice(0, 4)}-01-01`
const today = () => new Date().toISOString().slice(0, 10)
const fmt = (value: unknown, digits = 2) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const pct = (value: unknown) => `${Number(value || 0).toFixed(2)}%`

function DiscountBonusReport({ view }: { view: View }) {
  const isDiscount = view.startsWith("discount")
  const isDetail = view.endsWith("detail")
  const info = TITLES[view]
  const [meta, setMeta] = useState<Meta>({ products: [], groups: [], warehouses: [], branches: [], customers: [], suppliers: [], salesmen: [] })
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [fromDate, setFromDate] = useState(firstOfYear())
  const [toDate, setToDate] = useState(today())
  const [side, setSide] = useState<"sales" | "purchases">("sales")
  const [groupBy, setGroupBy] = useState<"item" | "customer" | "item_customer">("item")
  const [itemDiscount, setItemDiscount] = useState(true)
  const [invoiceDiscount, setInvoiceDiscount] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const [selected, setSelected] = useState<Record<FilterKey, number[]>>({ products: [], groups: [], warehouses: [], branches: [], accounts: [], salesmen: [] })
  const [data, setData] = useState<{ rows: any[]; totals: any; side: string; group_by?: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/reports/discount-bonus?view=${view}&meta=1`, { signal: controller.signal }).then(async (response) => {
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل الفلاتر"))
      setMeta(body)
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message) }).finally(() => { if (!controller.signal.aborted) setLoadingMeta(false) })
    return () => controller.abort()
  }, [view])

  const choose = (key: FilterKey) => (ids: number[]) => setSelected((current) => ({ ...current, [key]: ids }))
  const partyLabel = side === "purchases" ? tr("المورد") : tr("العميل")

  const loadReport = async () => {
    if (fromDate > toDate) { setError(tr("تاريخ البداية بعد تاريخ النهاية")); return }
    if (isDiscount && !itemDiscount && !invoiceDiscount) { setError(tr("اختر خصم الصنف أو خصم الفاتورة")); return }
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({
        view, from_date: fromDate, to_date: toDate, side, group_by: groupBy, show_all: showAll ? "1" : "0",
        item_discount: itemDiscount ? "1" : "0", invoice_discount: invoiceDiscount ? "1" : "0",
        product_ids: selected.products.join(","), group_ids: selected.groups.join(","), warehouse_ids: selected.warehouses.join(","),
        branch_ids: selected.branches.join(","), customer_ids: selected.accounts.join(","), salesman_ids: selected.salesmen.join(","),
      })
      const response = await fetch(`/api/reports/discount-bonus?${query}`)
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل التقرير"))
      setData(body)
    } catch (cause) {
      setData(null); setError(cause instanceof Error ? cause.message : tr("تعذر تحميل التقرير"))
    } finally { setLoading(false) }
  }

  const rows = useMemo(() => {
    const list = data?.rows || []
    const term = search.trim().toLowerCase()
    return term ? list.filter((row) => `${row.vch_code || ""} ${row.product_code || ""} ${row.product_name || ""} ${row.customer_name || ""}`.toLowerCase().includes(term)) : list
  }, [data, search])
  const totals = data?.totals
  const shownParty = data?.side === "purchases" ? tr("المورد") : tr("العميل")
  const grouped = data?.group_by || groupBy
  const showItem = isDetail || grouped !== "customer"
  const showParty = isDetail || grouped !== "item"

  const code = (row: any) => <span className="font-mono font-bold text-teal-700" dir="ltr">{row.product_code}</span>
  const columns: ReportGridColumn[] = [
    ...(isDetail ? [
      { key: "vch_date", label: tr("التاريخ"), width: 105, render: (row: any) => <span dir="ltr" className="tabular-nums">{row.vch_date}</span> },
      { key: "vch_code", label: tr("رقم السند"), width: 120, render: (row: any) => <span className="font-mono" dir="ltr">{row.vch_code}</span> },
    ] : []),
    ...(showItem ? [
      { key: "product_code", label: tr("رقم الصنف"), width: 130, render: code },
      { key: "product_name", label: tr("اسم الصنف"), width: "*" as const, minWidth: 200 },
    ] : []),
    ...(showParty ? [{ key: "customer_name", label: shownParty, width: showItem ? 180 : "*" as const, minWidth: 160 }] : []),
    ...(isDiscount ? [
      ...(isDetail ? [{ key: "quantity", label: tr("الكمية"), type: "number" as const, width: 90 }, { key: "unit_name", label: tr("الوحدة"), width: 80 }] : []),
      { key: "before", label: tr("المبلغ قبل الخصم"), type: "number" as const, width: 130, total: true },
      ...(isDetail ? [
        { key: "item_discount", label: tr("خصم الصنف"), type: "number" as const, width: 110, total: true },
        { key: "invoice_discount", label: tr("خصم الفاتورة"), type: "number" as const, width: 110, total: true },
      ] : []),
      { key: "discount", label: tr("الخصم"), type: "number" as const, width: 110, total: true },
      { key: "discount_percent", label: tr("النسبة"), type: "number" as const, width: 90, value: (row: any) => Number(row.discount_percent), render: (row: any) => <span className="tabular-nums">{pct(row.discount_percent)}</span> },
      { key: "after", label: tr("المبلغ بعد الخصم"), type: "number" as const, width: 130, total: true },
    ] : [
      { key: "quantity", label: tr("الكمية"), type: "number" as const, width: 100, total: !isDetail && showItem },
      { key: "bonus", label: tr("البونص"), type: "number" as const, width: 90, total: !isDetail && showItem },
      ...(showItem ? [{ key: isDetail ? "unit_name" : "main_unit", label: tr("الوحدة"), width: 80 }] : []),
      { key: "bonus_percent", label: tr("النسبة"), type: "number" as const, width: 90, value: (row: any) => Number(row.bonus_percent), render: (row: any) => <span className="tabular-nums">{pct(row.bonus_percent)}</span> },
      ...(isDetail ? [{ key: "price", label: tr("السعر"), type: "number" as const, width: 100 }] : showItem ? [{ key: "avg_price", label: tr("متوسط السعر"), type: "number" as const, width: 110 }] : []),
      { key: "amount", label: tr("المبلغ"), type: "number" as const, width: 120, total: true },
      { key: "bonus_value", label: tr("قيمة البونص"), type: "number" as const, width: 120, total: true },
    ]),
    ...(isDetail ? [{ key: "salesman_name", label: tr("المندوب"), width: 130 }, { key: "warehouse_name", label: tr("المستودع"), width: 130 }] : [{ key: "vouchers", label: tr("عدد السندات"), type: "number" as const, width: 100, decimals: 0 }]),
  ]

  return <ReportPage loading={loading || loadingMeta}>
    <ReportHeader icon={isDiscount ? BadgePercent : Gift} category={tr("تقارير الأصناف")} title={tr(info.title)} description={tr(info.description)}
      actions={<Button className="bg-white text-slate-900 hover:bg-slate-100" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!rows.length}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>} />
    <ReportFilters>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div><Label>{tr("من تاريخ")}</Label><Input type="date" lang="en" dir="ltr" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></div>
        <div><Label>{tr("إلى تاريخ")}</Label><Input type="date" lang="en" dir="ltr" value={toDate} onChange={(event) => setToDate(event.target.value)} /></div>
        <div><Label>{tr("نوع الحركة")}</Label><Dropdown value={side} options={[{ label: tr("مبيعات"), value: "sales" }, { label: tr("مشتريات"), value: "purchases" }]} optionLabel="label" optionValue="value"
          onChange={(event: any) => { setSide(event.value); setSelected((current) => ({ ...current, accounts: [] })) }} className="w-full" aria-label={tr("نوع الحركة")} /></div>
        {!isDetail && <div><Label>{tr("التجميع حسب")}</Label><Dropdown value={groupBy} options={[{ label: tr("الصنف"), value: "item" }, { label: partyLabel, value: "customer" }, { label: `${tr("الصنف")} + ${partyLabel}`, value: "item_customer" }]} optionLabel="label" optionValue="value" onChange={(event: any) => setGroupBy(event.value)} className="w-full" aria-label={tr("التجميع حسب")} /></div>}
        <ReportMultiChoice label={tr("الصنف")} options={meta.products} selected={selected.products} onChange={choose("products")} placeholder={tr("جميع الأصناف")} />
        <ReportMultiChoice label={tr("مجموعة الصنف")} options={meta.groups} selected={selected.groups} onChange={choose("groups")} placeholder={tr("جميع المجموعات")} />
        <ReportMultiChoice label={partyLabel} options={side === "purchases" ? meta.suppliers : meta.customers} selected={selected.accounts} onChange={choose("accounts")} placeholder={side === "purchases" ? tr("جميع الموردين") : tr("جميع العملاء")} />
        <ReportMultiChoice label={tr("المندوب")} options={meta.salesmen} selected={selected.salesmen} onChange={choose("salesmen")} placeholder={tr("جميع المندوبين")} />
        <ReportMultiChoice label={tr("المستودع")} options={meta.warehouses} selected={selected.warehouses} onChange={choose("warehouses")} placeholder={tr("جميع المستودعات")} />
        <ReportMultiChoice label={tr("الفرع")} options={meta.branches} selected={selected.branches} onChange={choose("branches")} placeholder={tr("جميع الفروع")} />
        <div className="flex flex-col justify-end gap-2">
          {isDiscount && <>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={itemDiscount} onCheckedChange={(value) => setItemDiscount(value === true)} />{tr("خصم الصنف")}</label>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={invoiceDiscount} onCheckedChange={(value) => setInvoiceDiscount(value === true)} />{tr("خصم الفاتورة")}</label>
          </>}
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={showAll} onCheckedChange={(value) => setShowAll(value === true)} />{isDiscount ? tr("إظهار الحركات بدون خصم") : tr("إظهار الحركات بدون بونص")}</label>
        </div>
      </div>
      <div className="report-filter-actions">
        <Button data-report-apply onClick={() => void loadReport()} disabled={loading || loadingMeta}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض التقرير")}</Button>
      </div>
    </ReportFilters>
    {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    <section className="grid shrink-0 grid-cols-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-4">
      {isDiscount ? <>
        <ReportSummaryCard label={tr("المبلغ قبل الخصم")}>{fmt(totals?.before)}</ReportSummaryCard>
        <ReportSummaryCard label={tr("مجموع الخصم")} highlight>{fmt(totals?.discount)}</ReportSummaryCard>
        <ReportSummaryCard label={tr("نسبة الخصم")}>{pct(totals?.percent)}</ReportSummaryCard>
        <ReportSummaryCard label={tr("المبلغ بعد الخصم")}>{fmt(totals?.after)}</ReportSummaryCard>
      </> : <>
        <ReportSummaryCard label={isDetail ? tr("عدد الحركات") : tr("عدد الأسطر")}>{fmt(isDetail ? totals?.lines : totals?.rows, 0)}</ReportSummaryCard>
        <ReportSummaryCard label={tr("قيمة البونص")} highlight>{fmt(totals?.bonus_value)}</ReportSummaryCard>
        <ReportSummaryCard label={tr("صافي المبلغ")}>{fmt(totals?.amount)}</ReportSummaryCard>
        <ReportSummaryCard label={tr("نسبة قيمة البونص من المبلغ")}>{pct(totals?.amount ? (totals.bonus_value / totals.amount) * 100 : 0)}</ReportSummaryCard>
      </>}
    </section>
    <section className="report-results">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div><h2 className="font-bold">{tr(info.title)}</h2><p className="text-xs text-muted-foreground">{rows.length.toLocaleString("en-US")}{tr(" سطر")} · {tr("من")} <span dir="ltr" className="tabular-nums">{fromDate}</span> {tr("إلى")} <span dir="ltr" className="tabular-nums">{toDate}</span></p></div>
        <div className="relative w-full sm:w-80"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("ابحث داخل النتائج...")} className="rounded-xl bg-muted/40 ps-9" /></div>
      </div>
      <ReportGrid rows={rows} exportFileName={tr(info.title)} emptyText={loading ? undefined : tr("لا توجد نتائج لعرضها")}
        onRowDoubleClick={(row: any) => {
          if (isDetail && row.voucher_id) window.open(voucherHref(Number(row.voucher_id), Number(row.vch_type), sessionStorage.getItem("active_company_id")), "_blank", "noopener,noreferrer")
          else if (row.product_id) openSectionInNewTab("item-card-report", { item_card_product_id: String(row.product_id) })
        }}
        columns={columns} />
    </section>
  </ReportPage>
}

export const DiscountDetailedReport = () => <DiscountBonusReport view="discount-detail" />
export const DiscountTotalReport = () => <DiscountBonusReport view="discount-total" />
export const BonusDetailedReport = () => <DiscountBonusReport view="bonus-detail" />
export const BonusTotalReport = () => <DiscountBonusReport view="bonus-total" />
