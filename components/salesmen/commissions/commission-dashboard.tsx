"use client"

import { tr } from "@/lib/i18n"
import { useMemo, type ReactNode } from "react"
import { ArrowLeft, BadgeCheck, LayoutDashboard, Link2, Wallet } from "lucide-react"
import { VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { CommissionPage, Empty, FilterBar, money, openSection, Panel, percent, Progress, useCommissionMeta, useCommissionView, useCurrencyChoice, useFilters, type Row } from "./commission-shared"

// لوحة أداء المندوبين: ما المطلوب الآن (اعتماد/صرف/ربط)، أرقام الفترة، ترتيب المندوبين، اتجاه 6 أشهر، والأهداف.
type Dashboard = { performance: Row[]; trend_sales: Row[]; trend_commission: Row[]; targets: Row[]; todo: { pending: Row[]; payable: Row[]; settlements: number } }

function Todo({ icon, text, action, onClick }: { icon: ReactNode; text: string; action: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-start transition hover:border-amber-400">
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-amber-700">{icon}</span>
    <span className="min-w-0 flex-1"><b className="block text-sm text-slate-900">{text}</b><span className="mt-0.5 inline-flex items-center gap-1 text-xs font-bold text-amber-800">{action}<ArrowLeft className="h-3.5 w-3.5" /></span></span>
  </button>
}

/** أعمدة شهرية لسلسلة واحدة — القيمة تظهر عند المرور أو التركيز، وقيمة آخر شهر ظاهرة دائماً */
function MonthBars({ rows, label }: { rows: { month: string; amount: number }[]; label: string }) {
  const max = Math.max(1, ...rows.map((row) => Math.abs(row.amount)))
  return <div role="img" aria-label={`${label}: ${rows.map((row) => `${row.month} ${money(row.amount)}`).join("، ")}`} dir="ltr" className="flex h-36 items-end gap-2 border-b border-slate-200 pt-6">
    {rows.map((row, index) => <div key={row.month} tabIndex={0} className="group relative flex h-full flex-1 flex-col justify-end outline-none">
      <span className={`pointer-events-none absolute inset-x-0 -top-6 z-10 whitespace-nowrap text-center text-xs font-bold tabular-nums ${index === rows.length - 1 ? "" : "opacity-0 group-hover:opacity-100 group-focus:opacity-100"}`}>{money(row.amount)}</span>
      <div className={`mx-auto w-full max-w-10 rounded-t ${row.amount < 0 ? "bg-rose-600" : "bg-emerald-600"} transition group-hover:brightness-90`} style={{ height: `${Math.max(row.amount ? 2 : 0, (Math.abs(row.amount) / max) * 100)}%` }} />
    </div>)}
  </div>
}

export default function CommissionDashboard() {
  const { meta, metaError } = useCommissionMeta()
  const { filters, patch } = useFilters()
  const { data, loading, error, reload } = useCommissionView<Dashboard>("dashboard", filters)
  const { currency, currencyName, picker } = useCurrencyChoice((data?.performance || []).map((row) => row.currency_id), meta)
  const rows = useMemo(() => (data?.performance || []).filter((row) => Number(row.currency_id) === currency), [data, currency])
  const total = (key: string) => rows.reduce((sum, row) => sum + Number(row[key] || 0), 0)
  const months = useMemo(() => {
    const [year, month] = filters.to.split("-").map(Number)
    return Array.from({ length: 6 }, (_, index) => { const date = new Date(year, month - 6 + index, 1); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}` })
  }, [filters.to])
  const series = (list: Row[] = []) => months.map((month) => ({ month, amount: Number(list.find((row) => row.month === month && Number(row.currency_id) === currency)?.amount || 0) }))
  const targets = (data?.targets || []).filter((row) => Number(row.currency_id) === currency)
  const name = (id: unknown) => String(meta.currencies.find((row) => Number(row.id) === Number(id))?.name || "")
  const amounts = (list: Row[]) => list.map((row) => `${money(row.amount)} ${name(row.currency_id)}`).join(" + ")
  const todo = data?.todo
  const pendingCount = todo?.pending.reduce((sum, row) => sum + Number(row.count), 0) || 0
  const columns: ReportGridColumn<Row>[] = useMemo(() => [
    { key: "salesman_name", label: tr("المندوب"), width: 190 },
    { key: "sales", label: tr("المبيعات"), type: "number", total: true, width: 125 },
    { key: "returns", label: tr("المرتجعات"), type: "number", total: true, width: 115 },
    { key: "net_sales", label: tr("صافي المبيعات"), type: "number", total: true, width: 130 },
    { key: "profit", label: tr("الربح"), type: "number", total: true, width: 120 },
    { key: "margin", label: tr("نسبة الربح %"), type: "number", width: 110, value: (row) => (row.net_sales ? (row.profit / row.net_sales) * 100 : null) },
    { key: "collected", label: tr("التحصيل"), type: "number", total: true, width: 120 },
    { key: "invoices", label: tr("الفواتير"), type: "number", decimals: 0, total: true, width: 90 },
    { key: "customers", label: tr("العملاء"), type: "number", decimals: 0, width: 90 },
    { key: "commission", label: tr("العمولة"), type: "number", total: true, width: 120 },
  ], [])

  return <CommissionPage section="salesman-commissions" title={tr("لوحة أداء المندوبين")} subtitle={tr("من باع أكثر، كم ربحنا، وما العمولات المستحقة")} icon={LayoutDashboard} loading={loading} onRefresh={() => void reload()} error={error || metaError}>
    {todo && (pendingCount > 0 || todo.payable.length > 0 || todo.settlements > 0) && <div className="grid gap-2 md:grid-cols-3">
      {pendingCount > 0 && <Todo icon={<BadgeCheck className="h-5 w-5" />} text={tr("{0} عمولة بانتظار الاعتماد: {1}", pendingCount, amounts(todo.pending))} action={tr("راجع واعتمد")} onClick={() => openSection("commission-approval")} />}
      {todo.payable.length > 0 && <Todo icon={<Wallet className="h-5 w-5" />} text={tr("مستحق للصرف: {0}", amounts(todo.payable))} action={tr("اصرف للمندوبين")} onClick={() => openSection("commission-payouts")} />}
      {todo.settlements > 0 && <Todo icon={<Link2 className="h-5 w-5" />} text={tr("{0} تسديد فاتورة لم يدخل في عمولة التحصيل", todo.settlements)} action={tr("اربطها الآن")} onClick={() => openSection("commission-collections")} />}
    </div>}
    <FilterBar filters={filters} patch={patch} meta={meta}>{picker}</FilterBar>
    <VoucherStats stats={[
      { label: `${tr("صافي المبيعات")} · ${currencyName}`, value: money(total("net_sales")) },
      { label: tr("الربح"), value: `${money(total("profit"))} (${percent(total("net_sales") ? (total("profit") / total("net_sales")) * 100 : 0)})` },
      { label: tr("التحصيل"), value: money(total("collected")) },
      { label: tr("العمولات المحسوبة"), value: money(total("commission")) },
    ]} />
    <Panel title={tr("ترتيب المندوبين")} hint={tr("العمولة تظهر بعد احتساب الفترة من شاشة «الاحتساب والاعتماد»")}>
      {rows.length ? <ReportGrid fillWidth rows={rows} columns={columns} height={Math.min(460, 130 + rows.length * 36)} exportFileName="salesmen-performance" />
        : <Empty>{loading ? tr("جاري التحميل...") : tr("لا توجد فواتير معتمدة بمندوب في هذه الفترة — اختر المندوب داخل فاتورة المبيعات ليظهر أداؤه هنا")}</Empty>}
    </Panel>
    <div className="grid gap-3 lg:grid-cols-3">
      {([[tr("صافي المبيعات — آخر 6 أشهر"), data?.trend_sales], [tr("العمولات — آخر 6 أشهر"), data?.trend_commission]] as [string, Row[] | undefined][]).map(([title, list]) => <Panel key={title} title={title}>
        <MonthBars rows={series(list)} label={title} />
        <div dir="ltr" className="mt-1 flex gap-2 text-xs text-slate-500">{months.map((month) => <span key={month} className="flex-1 text-center tabular-nums">{month.slice(5)}/{month.slice(2, 4)}</span>)}</div>
      </Panel>)}
      <Panel title={tr("تحقيق الأهداف")} actions={<button type="button" onClick={() => openSection("salesman-targets")} className="text-sm font-bold text-emerald-700 hover:underline">{tr("كل الأهداف")}</button>}>
        {targets.length ? <div className="grid max-h-52 gap-3 overflow-y-auto">{targets.slice(0, 8).map((row) => {
          const [key, label] = row.sales_target > 0 ? ["sales", tr("مبيعات")] : row.collection_target > 0 ? ["collection", tr("تحصيل")] : ["profit", tr("ربح")]
          return <Progress key={row.id} label={`${row.salesman_name} · ${label}`} value={Number(row[`actual_${key}`])} target={Number(row[`${key}_target`])} />
        })}</div> : <Empty>{tr("لا أهداف في هذه الفترة")}</Empty>}
      </Panel>
    </div>
  </CommissionPage>
}
