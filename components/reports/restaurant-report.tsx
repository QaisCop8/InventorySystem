"use client"
import { tr } from "@/lib/i18n"
import { amountFractionOptions } from "@/lib/decimals"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Clock3, LayoutGrid, MapPin, PackageSearch, Printer, ReceiptText, Search, UserRound, type LucideIcon } from "lucide-react"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportMultiChoice, type ReportOption } from "@/components/reports/account-statement-report"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"

// تقارير المطاعم (app/api/reports/restaurant): مكوّن واحد بعدة أنواع — كل نوع شاشة وصلاحية مستقلة.
type View = "tables" | "orders" | "items" | "waiters" | "locations" | "hours"
type Align = "start" | "end" | "center"
type Column = { key: string; label: string; align?: Align; format?: "money" | "qty" | "int" | "datetime" | "status" | "type" | "minutes" | "hour"; sum?: boolean }

const STATUS_OPTIONS = [{ id: "paid", name: "مدفوع" }, { id: "open", name: "مفتوح" }, { id: "cancelled", name: "ملغى" }] as unknown as ReportOption[]
const TYPE_OPTIONS = [{ id: "dine_in", name: "صالة" }, { id: "takeaway", name: "سفري" }] as unknown as ReportOption[]
const STATUS_LABEL: Record<string, string> = { paid: tr("مدفوع"), open: tr("مفتوح"), cancelled: tr("ملغى") }
const STATUS_TONE: Record<string, string> = { paid: "bg-emerald-100 text-emerald-700", open: "bg-amber-100 text-amber-700", cancelled: "bg-rose-100 text-rose-700" }

const CONFIG: Record<View, { title: string; description: string; icon: LucideIcon; countLabel: string; columns: Column[] }> = {
  tables: {
    title: tr("تقرير الطاولات"), icon: LayoutGrid, countLabel: tr("عدد الطاولات"),
    description: tr("لكل طاولة: عدد مرات الاستخدام، الأشخاص، الإيراد، متوسط الطلب ومتوسط مدة الجلوس وآخر استخدام"),
    columns: [
      { key: "id", label: tr("رقم الطاولة"), align: "center", format: "int" }, { key: "table_name", label: tr("الطاولة") }, { key: "location_name", label: tr("الموقع") }, { key: "branch_name", label: tr("الفرع") },
      { key: "seats", label: tr("المقاعد"), align: "center", format: "int" },
      { key: "times_used", label: tr("مرات الاستخدام"), align: "center", format: "int", sum: true },
      { key: "guests", label: tr("الأشخاص"), align: "center", format: "int", sum: true },
      { key: "cancelled", label: tr("ملغاة"), align: "center", format: "int", sum: true },
      { key: "revenue", label: tr("الإيراد"), align: "end", format: "money", sum: true },
      { key: "avg_revenue", label: tr("متوسط الطلب"), align: "end", format: "money" },
      { key: "avg_minutes", label: tr("متوسط المدة"), align: "center", format: "minutes" },
      { key: "last_used", label: tr("آخر استخدام"), format: "datetime" },
    ],
  },
  orders: {
    title: tr("طلبات المطعم تفصيلي"), icon: ReceiptText, countLabel: tr("عدد الطلبات"),
    description: tr("كل طلب: النوع والموقع والطاولات والأشخاص والنادل والوقت والمدة والحالة والمبلغ المدفوع والفواتير"),
    columns: [
      { key: "order_no", label: tr("رقم الطلب") }, { key: "opened_at", label: tr("الفتح"), format: "datetime" }, { key: "order_type", label: tr("النوع"), format: "type" },
      { key: "location_name", label: tr("الموقع") }, { key: "tables", label: tr("الطاولات/الزبون") }, { key: "guests", label: tr("الأشخاص"), align: "center", format: "int", sum: true },
      { key: "opened_by_name", label: tr("النادل") }, { key: "items", label: tr("الأصناف"), align: "center", format: "int", sum: true },
      { key: "minutes", label: tr("المدة"), align: "center", format: "minutes" }, { key: "status", label: tr("الحالة"), align: "center", format: "status" },
      { key: "paid_amount", label: tr("المدفوع"), align: "end", format: "money", sum: true }, { key: "invoices", label: tr("الفواتير") },
    ],
  },
  items: {
    title: tr("الأصناف المباعة في المطعم"), icon: PackageSearch, countLabel: tr("عدد الأصناف"),
    description: tr("الكميات المدفوعة وقيمتها لكل صنف مع عدد الطلبات ومتوسط السعر"),
    columns: [
      { key: "product_code", label: tr("رمز الصنف") }, { key: "product_name", label: tr("الصنف") }, { key: "group_name", label: tr("مجموعة الصنف") }, { key: "unit_name", label: tr("الوحدة") },
      { key: "orders", label: tr("عدد الطلبات"), align: "center", format: "int", sum: true }, { key: "quantity", label: tr("الكمية"), align: "end", format: "qty", sum: true },
      { key: "avg_price", label: tr("متوسط السعر"), align: "end", format: "money" }, { key: "value", label: tr("القيمة"), align: "end", format: "money", sum: true },
    ],
  },
  waiters: {
    title: tr("المطعم حسب النادل"), icon: UserRound, countLabel: tr("عدد المستخدمين"),
    description: tr("أداء كل مستخدم فتح طلبات: الطلبات والسفري والملغى والأشخاص والإيراد ومتوسط الطلب"),
    columns: [
      { key: "user_name", label: tr("النادل/المستخدم") }, { key: "orders", label: tr("الطلبات"), align: "center", format: "int", sum: true },
      { key: "takeaway_orders", label: tr("منها سفري"), align: "center", format: "int", sum: true }, { key: "cancelled", label: tr("ملغاة"), align: "center", format: "int", sum: true },
      { key: "guests", label: tr("الأشخاص"), align: "center", format: "int", sum: true }, { key: "revenue", label: tr("الإيراد"), align: "end", format: "money", sum: true },
      { key: "avg_revenue", label: tr("متوسط الطلب"), align: "end", format: "money" },
    ],
  },
  locations: {
    title: tr("المطعم حسب الموقع"), icon: MapPin, countLabel: tr("عدد المواقع"),
    description: tr("لكل صالة/موقع: طلبات الصالة والسفري والملغى والأشخاص والإيراد ومتوسط الطلب والمدة"),
    columns: [
      { key: "location_name", label: tr("الموقع") }, { key: "branch_name", label: tr("الفرع") }, { key: "orders", label: tr("الطلبات"), align: "center", format: "int", sum: true },
      { key: "dine_in_orders", label: tr("صالة"), align: "center", format: "int", sum: true }, { key: "takeaway_orders", label: tr("سفري"), align: "center", format: "int", sum: true },
      { key: "cancelled", label: tr("ملغاة"), align: "center", format: "int", sum: true }, { key: "guests", label: tr("الأشخاص"), align: "center", format: "int", sum: true },
      { key: "revenue", label: tr("الإيراد"), align: "end", format: "money", sum: true }, { key: "avg_revenue", label: tr("متوسط الطلب"), align: "end", format: "money" },
      { key: "avg_minutes", label: tr("متوسط المدة"), align: "center", format: "minutes" },
    ],
  },
  hours: {
    title: tr("أوقات الذروة في المطعم"), icon: Clock3, countLabel: tr("ساعات العمل"),
    description: tr("الطلبات والأشخاص والإيراد حسب ساعة فتح الطلب — لمعرفة أوقات الضغط"),
    columns: [
      { key: "hour", label: tr("الساعة"), format: "hour" }, { key: "orders", label: tr("الطلبات"), align: "center", format: "int", sum: true },
      { key: "guests", label: tr("الأشخاص"), align: "center", format: "int", sum: true }, { key: "revenue", label: tr("الإيراد"), align: "end", format: "money", sum: true },
      { key: "avg_revenue", label: tr("متوسط الطلب"), align: "end", format: "money" },
    ],
  },
}

// «الأصناف المباعة» مجمّعة حسب مجموعة الصنف
const ITEM_GROUP_COLUMNS: Column[] = [
  { key: "group_name", label: tr("مجموعة الصنف") }, { key: "items", label: tr("عدد الأصناف"), align: "center", format: "int", sum: true },
  { key: "orders", label: tr("عدد الطلبات"), align: "center", format: "int", sum: true }, { key: "quantity", label: tr("الكمية"), align: "end", format: "qty", sum: true },
  { key: "value", label: tr("القيمة"), align: "end", format: "money", sum: true },
]
const GROUP_BY_OPTIONS = [{ value: "item", label: "حسب الصنف" }, { value: "group", label: "حسب مجموعة الصنف" }] as const

const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", amountFractionOptions())
const qty = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const dateTime = (value: unknown) => (value ? new Date(String(value)).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—")
const minutes = (value: unknown) => {
  if (value === null || value === undefined) return "—"
  const total = Number(value)
  return total >= 60 ? `${Math.floor(total / 60)}س ${total % 60}د` : `${total}د`
}
const monthStart = () => `${new Date().toISOString().slice(0, 7)}-01`
const today = () => new Date().toISOString().slice(0, 10)
const alignClass = (align?: Align) => (align === "end" ? "text-end" : align === "center" ? "text-center" : "text-start")

function cell(column: Column, row: Record<string, any>, maxRevenue: number) {
  const value = row[column.key]
  switch (column.format) {
    case "money": {
      // شريط بصري للإيراد مقارنة بأعلى قيمة في التقرير
      const share = column.key === "revenue" && maxRevenue > 0 ? Math.round((Number(value || 0) / maxRevenue) * 100) : null
      return (
        <span className="inline-flex flex-col items-end gap-1">
          <span dir="ltr" className="font-mono">{money(value)}</span>
          {share !== null && <span className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-gradient-to-l from-emerald-500 to-cyan-500" style={{ width: `${share}%` }} /></span>}
        </span>
      )
    }
    case "qty": return <span dir="ltr" className="font-mono">{qty(value)}</span>
    case "int": return <span className="font-mono">{Number(value || 0)}</span>
    case "datetime": return <span dir="ltr" className="font-mono text-xs">{dateTime(value)}</span>
    case "minutes": return <span className="font-mono text-xs">{minutes(value)}</span>
    case "hour": return <span dir="ltr" className="font-mono">{String(value).padStart(2, "0")}:00 – {String((Number(value) + 1) % 24).padStart(2, "0")}:00</span>
    case "type": return value === "takeaway" ? <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-bold text-violet-700">{tr("سفري")}</span> : "صالة"
    case "status": return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_TONE[String(value)] || "bg-slate-100"}`}>{STATUS_LABEL[String(value)] || value}</span>
    default: return value === null || value === undefined || value === "" ? "—" : String(value)
  }
}

export function RestaurantReport({ view }: { view: View }) {
  const config = CONFIG[view]
  const [meta, setMeta] = useState<{ locations: ReportOption[]; branches: ReportOption[]; users: ReportOption[]; groups: ReportOption[] }>({ locations: [], branches: [], users: [], groups: [] })
  const [filters, setFilters] = useState({
    from: monthStart(), to: today(), locationIds: [] as number[], branchIds: [] as number[],
    statuses: [] as string[], orderTypes: [] as string[], userIds: [] as string[], groupIds: [] as number[], groupBy: "item" as "item" | "group",
  })
  // التجميع الذي جُلبت به النتائج الحالية (تغيير الاختيار لا يغيّر الأعمدة قبل «عرض النتائج»)
  const [shownGroupBy, setShownGroupBy] = useState<"item" | "group">("item")
  const [rows, setRows] = useState<Record<string, any>[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    fetch(`/api/reports/restaurant?view=${view}&meta=1`, { cache: "no-store" }).then((response) => response.json())
      .then((data) => setMeta({ locations: data.locations || [], branches: data.branches || [], users: data.users || [], groups: data.groups || [] })).catch(() => undefined)
  }, [view])

  const run = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({
        view, from_date: filters.from, to_date: filters.to, location_ids: filters.locationIds.join(","), branch_ids: filters.branchIds.join(","),
        statuses: filters.statuses.join(","), order_types: filters.orderTypes.join(","), user_ids: filters.userIds.join(","),
        ...(view === "items" ? { group_ids: filters.groupIds.join(","), group_by: filters.groupBy } : {}),
      })
      const response = await fetch(`/api/reports/restaurant?${query}`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر تحميل التقرير"))
      setRows(data.rows || [])
      setShownGroupBy(filters.groupBy)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر تحميل التقرير"))
    } finally { setLoading(false) }
  }, [filters, view])

  const byGroup = view === "items" && shownGroupBy === "group"
  const columns = byGroup ? ITEM_GROUP_COLUMNS : config.columns
  const totals = useMemo(() => {
    const result: Record<string, number> = {}
    for (const column of columns) if (column.sum) result[column.key] = (rows || []).reduce((sum, row) => sum + Number(row[column.key] || 0), 0)
    return result
  }, [rows, columns])
  const maxRevenue = useMemo(() => Math.max(0, ...(rows || []).map((row) => Number(row.revenue || 0))), [rows])
  const valueKey = view === "items" ? "value" : view === "orders" ? "paid_amount" : "revenue"
  const countKey = view === "tables" ? "times_used" : view === "items" ? "quantity" : "orders"
  const Icon = config.icon
  const hasData = Boolean(rows?.length)
  const average = countKey in totals && totals[countKey] > 0 && view !== "items" ? totals[valueKey] / totals[countKey] : null

  return (
    <ReportPage loading={loading}>
      <ReportHeader
        icon={Icon}
        category={tr("تقارير المطاعم")}
        title={config.title}
        description={config.description}
        actions={<Button className="bg-white text-emerald-800 hover:bg-emerald-50" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!hasData}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>}
      />

      <ReportFilters>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-2"><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="rounded-xl" /></div>
          <div className="space-y-2"><Label>{tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="rounded-xl" /></div>
          <ReportMultiChoice label={tr("الموقع")} options={meta.locations} selected={filters.locationIds} onChange={(locationIds) => setFilters({ ...filters, locationIds })} placeholder={tr("كل المواقع")} />
          <ReportMultiChoice label={tr("الفرع")} options={meta.branches} selected={filters.branchIds} onChange={(branchIds) => setFilters({ ...filters, branchIds })} placeholder={tr("كل الفروع")} />
          {view !== "tables" && <ReportMultiChoice label={tr("نوع الطلب")} options={TYPE_OPTIONS} selected={filters.orderTypes as any} onChange={(orderTypes: any) => setFilters({ ...filters, orderTypes })} placeholder={tr("صالة وسفري")} />}
          <ReportMultiChoice label={tr("حالة الطلب")} options={STATUS_OPTIONS} selected={filters.statuses as any} onChange={(statuses: any) => setFilters({ ...filters, statuses })} placeholder={tr("كل الحالات")} />
          {view === "items" && <ReportMultiChoice label={tr("مجموعة الصنف")} options={meta.groups} selected={filters.groupIds} onChange={(groupIds) => setFilters({ ...filters, groupIds })} placeholder={tr("كل المجموعات")} />}
          {view === "items" && (
            <div className="space-y-2"><Label>{tr("طريقة العرض")}</Label>
              <div className="flex gap-1.5">
                {GROUP_BY_OPTIONS.map((option) => (
                  <button key={option.value} type="button" aria-pressed={filters.groupBy === option.value} onClick={() => setFilters({ ...filters, groupBy: option.value })}
                    className={`h-10 flex-1 rounded-xl border px-3 text-sm font-bold transition ${filters.groupBy === option.value ? "border-emerald-600 bg-emerald-600 text-white shadow-sm" : "bg-background hover:bg-muted"}`}>{tr(option.label)}</button>
                ))}
              </div>
            </div>
          )}
          <ReportMultiChoice label={tr("النادل/المستخدم")} options={meta.users} selected={filters.userIds as any} onChange={(userIds: any) => setFilters({ ...filters, userIds })} placeholder={tr("الكل")} />
        </div>
        <div className="mt-4 flex justify-end">
          <Button data-report-apply onClick={() => void run()} disabled={loading} className="min-w-36 rounded-xl bg-gradient-to-l from-teal-600 to-emerald-600"><Search className="me-2 h-4 w-4" />{tr("عرض النتائج")}</Button>
        </div>
      </ReportFilters>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}

      {rows && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <ReportSummaryCard label={byGroup ? tr("عدد المجموعات") : config.countLabel}>{String(rows.length)}</ReportSummaryCard>
            {countKey in totals && <ReportSummaryCard label={view === "tables" ? tr("إجمالي مرات الاستخدام") : view === "items" ? tr("إجمالي الكمية") : tr("إجمالي الطلبات")}>{view === "items" ? qty(totals[countKey]) : String(totals[countKey])}</ReportSummaryCard>}
            {valueKey in totals && <ReportSummaryCard label={tr("إجمالي الإيراد")}>{money(totals[valueKey])}</ReportSummaryCard>}
            {average !== null && <ReportSummaryCard label={tr("متوسط الطلب")}>{money(average)}</ReportSummaryCard>}
          </div>

          <ReportGrid rows={rows} exportFileName={config.title} emptyText={tr("لا توجد بيانات للفترة والفلاتر المحددة")}
              columns={columns.map((column): ReportGridColumn => {
                const numeric = column.format === "money" || column.format === "qty" || column.format === "int"
                return {
                  key: column.key, label: column.label, width: numeric ? 130 : "*", minWidth: numeric ? 110 : 130,
                  type: numeric ? "number" : "text", decimals: column.format === "int" ? 0 : column.format === "qty" ? 3 : undefined,
                  total: column.sum ? Number(totals[column.key] || 0) : undefined,
                  render: numeric ? undefined : (row: any) => cell(column, row, maxRevenue),
                }
              })}/>
        </>
      )}
    </ReportPage>
  )
}

export const RestaurantTablesReport = () => <RestaurantReport view="tables" />
export const RestaurantOrdersReport = () => <RestaurantReport view="orders" />
export const RestaurantItemsReport = () => <RestaurantReport view="items" />
export const RestaurantWaitersReport = () => <RestaurantReport view="waiters" />
export const RestaurantLocationsReport = () => <RestaurantReport view="locations" />
export const RestaurantHoursReport = () => <RestaurantReport view="hours" />
