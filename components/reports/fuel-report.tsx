"use client"
import { tr } from "@/lib/i18n"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Fuel, Printer, Search } from "lucide-react"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportMultiChoice, type ReportOption } from "@/components/reports/account-statement-report"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { amountFractionOptions } from "@/lib/decimals"

// تقارير نظام ادارة محطات الوقود (app/api/reports/fuel): مكوّن واحد بعدة أنواع — كل نوع شاشة وصلاحية مستقلة.
type View = "counters" | "custody" | "stock" | "customers" | "items" | "salesmen" | "outside" | "cars" | "discount" | "period" | "detailed"
type Column = { key: string; label: string; format?: "money" | "qty" | "int"; sum?: boolean }

const q = (key: string, label: string, sum = true): Column => ({ key, label, format: "qty", sum })
const m = (key: string, label: string, sum = true): Column => ({ key, label, format: "money", sum })
const i = (key: string, label: string, sum = true): Column => ({ key, label, format: "int", sum })
const t = (key: string, label: string): Column => ({ key, label })
const SALE_COLUMNS: Column[] = [
  t("reading_code", tr("القراءة")), t("sale_date", tr("التاريخ")), t("sale_time", tr("الوقت")), t("station_name", tr("المحطة")), t("sale_type_name", tr("النوع")),
  t("coupon_no", tr("الكوبون")), t("manual_no", tr("السند اليدوي")), t("counter_name", tr("العداد")), t("product_name", tr("الصنف")), t("account_name", tr("الزبون")), t("car_no", tr("السيارة")),
  t("driver", tr("السائق")), q("quantity", tr("الكمية")), m("price", tr("السعر"), false), m("amount", tr("المبلغ")), t("salesman_name", tr("البائع")), t("status_name", tr("الحالة")),
]

const CONFIG: Record<View, { title: string; description: string; columns: Column[]; amountKey?: string; quantityKey?: string; dates?: "range" | "to" }> = {
  counters: {
    title: tr("العدادات إجمالي"), description: tr("لكل عداد: أول وآخر قراءة في الفترة، الكمية، والذمم والنقدي وفحص العداد والصافي"),
    amountKey: "amount", quantityKey: "quantity",
    columns: [t("counter_code", tr("رقم العداد")), t("counter_name", tr("العداد")), t("station_name", tr("المحطة")), t("product_name", tr("الصنف")),
      q("first_reading", tr("أول قراءة"), false), q("last_reading", tr("آخر قراءة"), false), i("readings", tr("عدد القراءات")), q("quantity", tr("كمية العداد")),
      q("credit_quantity", tr("ذمم")), q("cash_quantity", tr("نقدي")), q("check_quantity", tr("فحص عداد")), q("net_cash_quantity", tr("صافي النقدي")), m("amount", tr("المبلغ"))],
  },
  custody: {
    title: tr("تسليم عهدة مندوب - محروقات"), description: tr("لكل قراءة وبائع: مبلغ العدادات، الذمم، فحص العداد، والنقد الواجب تسليمه"),
    amountKey: "net_cash", quantityKey: "counter_quantity",
    columns: [t("reading_code", tr("القراءة")), t("reading_date", tr("التاريخ")), i("period", tr("الفترة"), false), t("station_name", tr("المحطة")), t("salesman_name", tr("البائع")),
      q("counter_quantity", tr("كمية العدادات")), m("counter_amount", tr("مبلغ العدادات")), m("credit_amount", tr("الذمم")), m("check_amount", tr("فحص عداد")),
      m("cash_coupons_amount", tr("كوبونات نقدية")), m("net_cash", tr("صافي النقد للتسليم")), t("status_name", tr("الحالة"))],
  },
  stock: {
    title: tr("أرصدة مخزون المحروقات"), description: tr("رصيد كل صنف وقود في مستودعات المحطة حتى التاريخ"), dates: "to", quantityKey: "balance",
    columns: [t("station_name", tr("المحطة")), t("product_code", tr("رمز الصنف")), t("product_name", tr("الصنف")), t("unit_name", tr("الوحدة")),
      q("received_quantity", tr("الوارد")), q("issued_quantity", tr("الصادر")), q("balance", tr("الرصيد"))],
  },
  customers: {
    title: tr("أرصدة ومبيعات زبائن المحروقات"), description: tr("مبيعات الذمم لكل زبون: عدد السندات والسيارات والكمية والمبلغ وآخر تاريخ"),
    amountKey: "amount", quantityKey: "quantity",
    columns: [t("account_code", tr("رقم الزبون")), t("account_name", tr("الزبون")), i("sales_count", tr("عدد السندات")), i("cars_count", tr("السيارات")), q("quantity", tr("الكمية")), m("amount", tr("المبلغ")), t("last_date", tr("آخر بيع"))],
  },
  items: {
    title: tr("تقرير أصناف حسب المحطة"), description: tr("لكل محطة وصنف: كمية العدادات والذمم والنقدي وفحص العداد وخارج العداد والمبلغ"),
    amountKey: "amount", quantityKey: "sold_quantity",
    columns: [t("station_name", tr("المحطة")), t("product_code", tr("رمز الصنف")), t("product_name", tr("الصنف")), q("counter_quantity", tr("كمية العدادات")), q("credit_quantity", tr("ذمم")),
      q("cash_quantity", tr("نقدي")), q("check_quantity", tr("فحص عداد")), q("outside_quantity", tr("خارج العداد")), q("sold_quantity", tr("صافي المباع")), m("amount", tr("المبلغ"))],
  },
  salesmen: {
    title: tr("تقرير عمولة البيع - محروقات"), description: tr("مبيعات كل بائع: القراءات وكمية ومبلغ العدادات والكوبونات ومبيعات الذمم — أساس احتساب العمولة"),
    amountKey: "counter_amount", quantityKey: "counter_quantity",
    columns: [t("salesman_name", tr("البائع")), i("readings", tr("القراءات")), q("counter_quantity", tr("كمية العدادات")), m("counter_amount", tr("مبلغ العدادات")), i("coupons", tr("الكوبونات")), q("credit_quantity", tr("كمية الذمم")), m("credit_amount", tr("مبلغ الذمم"))],
  },
  outside: { title: tr("تقرير مبيعات خارج العداد"), description: tr("المبيعات المسجلة بلا عداد (براميل/زيوت...) — تُفوتر كاملة"), amountKey: "amount", quantityKey: "quantity", columns: SALE_COLUMNS },
  cars: {
    title: tr("تقرير سيارات الزبائن - محروقات"), description: tr("مبيعات الذمم لكل سيارة زبون: النوع والسائق وعدد مرات التعبئة والكمية والمبلغ"),
    amountKey: "amount", quantityKey: "quantity",
    columns: [t("account_code", tr("رقم الزبون")), t("account_name", tr("الزبون")), t("car_no", tr("رقم السيارة")), t("car_type", tr("النوع")), t("driver", tr("السائق")),
      i("sales_count", tr("مرات التعبئة")), q("quantity", tr("الكمية")), m("amount", tr("المبلغ")), t("last_date", tr("آخر تعبئة"))],
  },
  discount: {
    title: tr("تقرير إجمالي الخصم - محروقات"), description: tr("المبيعات بسعر أقل من السعر النقدي: الفرق لكل زبون وصنف"), amountKey: "discount", quantityKey: "quantity",
    columns: [t("account_code", tr("رقم الزبون")), t("account_name", tr("الزبون")), t("product_name", tr("الصنف")), i("sales_count", tr("عدد السندات")), q("quantity", tr("الكمية")),
      m("list_amount", tr("بالسعر النقدي")), m("amount", tr("المبلغ الفعلي")), m("discount", tr("الخصم"))],
  },
  period: {
    title: tr("إجمالي مبيعات المحروقات حسب فترة"), description: tr("لكل يوم وصنف: كمية العدادات والذمم وفحص العداد والمبلغ وصافي النقد"), amountKey: "amount", quantityKey: "counter_quantity",
    columns: [t("reading_date", tr("التاريخ")), t("product_name", tr("الصنف")), q("counter_quantity", tr("كمية العدادات")), q("credit_quantity", tr("ذمم")), q("check_quantity", tr("فحص عداد")),
      m("amount", tr("المبلغ")), m("credit_amount", tr("مبلغ الذمم")), m("net_cash", tr("صافي النقد"))],
  },
  detailed: { title: tr("تقرير المحروقات تفصيلي"), description: tr("كل سندات المبيعات (ذمم/نقدي/فحص عداد) بالكوبون والعداد والزبون والسيارة"), amountKey: "amount", quantityKey: "quantity", columns: SALE_COLUMNS },
}

const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", amountFractionOptions())
const qtyText = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const monthStart = () => `${new Date().toISOString().slice(0, 7)}-01`
const today = () => new Date().toISOString().slice(0, 10)

export function FuelReport({ view }: { view: View }) {
  const config = CONFIG[view]
  const [meta, setMeta] = useState<{ stations: ReportOption[]; products: ReportOption[]; salesmen: ReportOption[] }>({ stations: [], products: [], salesmen: [] })
  const [filters, setFilters] = useState({ from: monthStart(), to: today(), stationIds: [] as number[], productIds: [] as number[], salesmanIds: [] as number[], posted: false })
  const [rows, setRows] = useState<Record<string, any>[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    fetch(`/api/reports/fuel?view=${view}&meta=1`, { cache: "no-store" }).then((response) => response.json())
      .then((data) => setMeta({ stations: data.stations || [], products: data.products || [], salesmen: data.salesmen || [] })).catch(() => undefined)
  }, [view])

  const run = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({
        view, from_date: filters.from, to_date: filters.to, station_ids: filters.stationIds.join(","), product_ids: filters.productIds.join(","),
        salesman_ids: filters.salesmanIds.join(","), posted: filters.posted ? "1" : "0",
      })
      const response = await fetch(`/api/reports/fuel?${query}`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر تحميل التقرير"))
      setRows(data.rows || [])
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر تحميل التقرير")) } finally { setLoading(false) }
  }, [filters, view])

  const totals = useMemo(() => {
    const result: Record<string, number> = {}
    for (const column of config.columns) if (column.sum && column.format) result[column.key] = (rows || []).reduce((sum, row) => sum + Number(row[column.key] || 0), 0)
    return result
  }, [rows, config])
  const hasData = Boolean(rows?.length)
  const usesSalesman = ["custody", "customers", "salesmen", "outside", "cars", "discount", "detailed"].includes(view)

  return (
    <ReportPage loading={loading}>
      <ReportHeader icon={Fuel} category={tr("نظام ادارة محطات الوقود")} title={config.title} description={config.description}
        actions={<Button className="bg-white text-emerald-800 hover:bg-emerald-50" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!hasData}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>} />

      <ReportFilters>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {config.dates !== "to" && <div className="space-y-2"><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="rounded-xl" /></div>}
          <div className="space-y-2"><Label>{config.dates === "to" ? tr("حتى تاريخ") : tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="rounded-xl" /></div>
          <ReportMultiChoice label={tr("المحطة")} options={meta.stations} selected={filters.stationIds} onChange={(stationIds) => setFilters({ ...filters, stationIds })} placeholder={tr("كل المحطات")} />
          <ReportMultiChoice label={tr("الصنف")} options={meta.products} selected={filters.productIds} onChange={(productIds) => setFilters({ ...filters, productIds })} placeholder={tr("كل الأصناف")} />
          {usesSalesman && <ReportMultiChoice label={tr("البائع")} options={meta.salesmen} selected={filters.salesmanIds} onChange={(salesmanIds) => setFilters({ ...filters, salesmanIds })} placeholder={tr("الكل")} />}
          {config.dates !== "to" && (
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><Checkbox checked={filters.posted} onCheckedChange={(checked) => setFilters({ ...filters, posted: checked === true })} />{tr("القراءات المرحّلة فقط")}</label>
          )}
        </div>
        <div className="mt-4 flex justify-end">
          <Button data-report-apply onClick={() => void run()} disabled={loading} className="min-w-36 rounded-xl bg-gradient-to-l from-teal-600 to-emerald-600"><Search className="me-2 h-4 w-4" />{tr("عرض النتائج")}</Button>
        </div>
      </ReportFilters>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}

      {rows && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <ReportSummaryCard label={tr("عدد الأسطر")}>{String(rows.length)}</ReportSummaryCard>
            {config.quantityKey && config.quantityKey in totals && <ReportSummaryCard label={tr("إجمالي الكمية")}>{qtyText(totals[config.quantityKey])}</ReportSummaryCard>}
            {config.amountKey && config.amountKey in totals && <ReportSummaryCard label={tr("إجمالي المبلغ")}>{money(totals[config.amountKey])}</ReportSummaryCard>}
          </div>
          <ReportGrid rows={rows} exportFileName={config.title} emptyText={tr("لا توجد بيانات للفترة والفلاتر المحددة")}
            columns={config.columns.map((column): ReportGridColumn => {
              const numeric = Boolean(column.format)
              return {
                key: column.key, label: column.label, width: numeric ? 120 : "*", minWidth: numeric ? 100 : 110,
                type: numeric ? "number" : "text", decimals: column.format === "int" ? 0 : column.format === "qty" ? 3 : undefined,
                total: column.sum && numeric ? Number(totals[column.key] || 0) : undefined,
              }
            })} />
        </>
      )}
    </ReportPage>
  )
}

export const FuelCountersReport = () => <FuelReport view="counters" />
export const FuelCustodyReport = () => <FuelReport view="custody" />
export const FuelStockReport = () => <FuelReport view="stock" />
export const FuelCustomersReport = () => <FuelReport view="customers" />
export const FuelItemsReport = () => <FuelReport view="items" />
export const FuelSalesmenReport = () => <FuelReport view="salesmen" />
export const FuelOutsideReport = () => <FuelReport view="outside" />
export const FuelCarsReport = () => <FuelReport view="cars" />
export const FuelDiscountReport = () => <FuelReport view="discount" />
export const FuelPeriodReport = () => <FuelReport view="period" />
export const FuelDetailedReport = () => <FuelReport view="detailed" />
