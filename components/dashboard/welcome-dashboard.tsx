"use client"

import { tr, appDir } from "@/lib/i18n"
import "@/components/common/voucher-list-theme.css"
import "@/components/dashboard/home-dashboard.css"
import { VoucherStats } from "@/components/common/voucher-list-shell"
import { RecordLink } from "@/components/common/record-link"
import { DownloadsMenu } from "@/components/dashboard/downloads-menu"
import { useReportAccess } from "@/components/auth/use-report-access"
import { useFileSectionAccess } from "@/components/auth/use-file-access"
import { useTransactionSectionAccess } from "@/components/auth/transaction-access-gate"
import type { DashboardToday } from "@/lib/dashboard-today"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { RefreshCw } from "lucide-react"
import { QuickSalesOrder } from "@/components/quick-sales-order"
import { cn } from "@/lib/utils"

interface WelcomeDashboardProps {
  onOpenSection?: (section: string) => void
}

type Overview = {
  generatedAt: string
  scope: { all: boolean; branches: { id: number; name: string }[]; canSwitch: boolean }
  currency: { code: string; name: string } | null
  kpis: {
    salesToday: number; invoicesToday: number; salesYesterday: number; salesMonth: number; grossSalesMonth: number; returnsMonth: number
    salesPrevPeriod: number; invoicesMonth: number; purchasesMonth: number; purchasesPrevPeriod: number; receiptsMonth: number; paymentsMonth: number
    receiptsToday: number; receiptsTodayCount: number; paymentsToday: number; paymentsTodayCount: number
  }
  daily: { date: string; sales: number; purchases: number; receipts: number; invoices: number }[]
  monthly: { month: string; sales: number; purchases: number; receipts: number }[]
  topProducts: { name: string; code: string | null; quantity: number; revenue: number }[]
  topCustomers: { name: string; code: string | null; invoices: number; revenue: number }[]
  byBranch: { name: string; sales: number; invoices: number }[]
  hours: { hour: number; invoices: number; sales: number }[]
  recent: { id: number; vch_type: number; type_name: string; code: string; date: string; status: number; amount: number; party: string | null }[]
  pending: { vch_type: number; type_name: string; count: number; amount: number }[]
}

const SECTION_BY_TYPE: Record<number, string> = {
  3: "journal-vouchers", 4: "receipt-vouchers", 5: "payment-vouchers", 6: "credit-notes", 7: "debit-notes", 8: "stock-in-vouchers",
  9: "stock-out-vouchers", 10: "internal-delivery-vouchers", 11: "use-vouchers", 12: "sales-invoices", 13: "sales-delivery",
  14: "delivery-consignment-sale", 15: "return-delivery-consignment-sale", 16: "return-sell", 17: "purchase-invoices",
  18: "delivery-pay", 19: "return-purchase", 21: "cheque-payment-vouchers",
}
const MONTHS = [tr("يناير"), tr("فبراير"), tr("مارس"), tr("أبريل"), tr("مايو"), tr("يونيو"), tr("يوليو"), tr("أغسطس"), tr("سبتمبر"), tr("أكتوبر"), tr("نوفمبر"), tr("ديسمبر")]

const fmt = (value: number, digits = 0) => new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value || 0)
const compact = (value: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value || 0)
const pctChange = (current: number, previous: number) => (previous > 0 ? ((current - previous) / previous) * 100 : null)
const dayLabel = (iso: string) => { const [, m, d] = iso.split("-"); return `${Number(d)}/${Number(m)}` }
const monthLabel = (key: string) => MONTHS[Number(key.split("-")[1]) - 1] ?? key
const timeAgo = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  const minutes = Math.round((Date.now() - date.getTime()) / 60000)
  if (date.getHours() === 0 && date.getMinutes() === 0) return iso.slice(0, 10)
  if (minutes < 1) return tr("الآن")
  if (minutes < 60) return tr("منذ {0} د", minutes)
  if (minutes < 1440) return tr("منذ {0} س", Math.round(minutes / 60))
  return iso.slice(0, 10)
}
const COMMA = appDir() === "ltr" ? ", " : "، "
const daysText = (days: number) => days === 1 ? tr("يوم واحد") : days === 2 ? tr("يومين") : days <= 10 ? tr("{0} أيام", days) : tr("{0} يوماً", days)
const changeText = (value: number | null, against: string) =>
  value === null ? null : Math.abs(value) < 0.05 ? tr("مثل {0}", against) : value > 0 ? tr("أعلى {0}% من {1}", value.toFixed(1), against) : tr("أقل {0}% من {1}", Math.abs(value).toFixed(1), against)

function Num({ value, digits = 2 }: { value: number; digits?: number }) {
  return <span className={cn("home-num", value < 0 && "is-late")} dir="ltr">{fmt(value, digits)}</span>
}

function Group({ title, note, link, children }: { title: string; note?: ReactNode; link?: { label: string; onClick: () => void } | null; children: ReactNode }) {
  return <section className="home-group">
    <header>
      <h2>{title}</h2>
      {note && <span>{note}</span>}
      {link && <button type="button" className="home-link" onClick={link.onClick}>{link.label}</button>}
    </header>
    {children}
  </section>
}

export default function WelcomeDashboard({ onOpenSection }: WelcomeDashboardProps) {
  const [data, setData] = useState<Overview | null>(null)
  const [work, setWork] = useState<DashboardToday | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [workError, setWorkError] = useState("")
  const [scopeAll, setScopeAll] = useState(false)
  const [company, setCompany] = useState("")
  const [showQuickOrder, setShowQuickOrder] = useState(false)
  const request = useRef(0)

  const canOpenReport = useReportAccess()
  const canOpenFile = useFileSectionAccess()
  const canOpenTransaction = useTransactionSectionAccess()
  const canOpen = (section?: string) => Boolean(section) && canOpenReport(section!) && canOpenFile(section!) && canOpenTransaction(section!)
  const open = (section: string) => onOpenSection?.(section)
  const linkTo = (section: string, label = tr("عرض الكل")) => (canOpen(section) ? { label, onClick: () => open(section) } : null)

  // طلبان متوازيان: كل قسم يظهر حين يصل. تبديل نطاق الفروع أثناء التحميل يتجاهل ردّ الطلب الأقدم.
  const load = useCallback(async (fresh = false) => {
    const id = ++request.current
    const current = () => request.current === id
    const get = async (path: string) => {
      const response = await fetch(`/api/dashboard/${path}?${new URLSearchParams({ ...(scopeAll ? { scope: "all" } : {}), ...(fresh ? { fresh: "1" } : {}) })}`, { cache: "no-store" })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل البيانات"))
      return body
    }
    const message = (reason: unknown) => (reason instanceof Error ? reason.message : tr("تعذر تحميل البيانات"))
    setLoading(true)
    setError("")
    setWorkError("")
    await Promise.all([
      get("overview").then((body) => { if (current()) setData(body) }, (reason) => { if (current()) setError(message(reason)) }),
      get("today").then((body) => { if (current()) setWork(body) }, (reason) => { if (current()) { setWork(null); setWorkError(message(reason)) } }),
    ])
    if (current()) setLoading(false)
  }, [scopeAll])

  useEffect(() => {
    void load()
    return () => { request.current++ }
  }, [load])

  useEffect(() => {
    let active = true
    const apply = (payload: any) => { const settings = payload?.settings ?? payload; if (active && settings) setCompany(String(settings.company_name ?? "").trim()) }
    fetch("/api/settings/system", { cache: "no-store" }).then(response => (response.ok ? response.json() : null)).then(apply).catch(() => undefined)
    const onUpdate = (event: Event) => apply((event as CustomEvent).detail)
    window.addEventListener("system-settings-updated", onUpdate)
    return () => { active = false; window.removeEventListener("system-settings-updated", onUpdate) }
  }, [])

  const k = data?.kpis
  const lastDays = data?.daily.slice(-14) ?? []
  const maxDay = Math.max(1, ...lastDays.map(row => row.sales))
  const maxMonth = Math.max(1, ...(data?.monthly ?? []).flatMap(row => [row.sales, row.purchases]))
  const hours = useMemo(() => {
    const byHour = new Map((data?.hours ?? []).map(row => [row.hour, row]))
    return Array.from({ length: 24 }, (_, hour) => ({ hour, invoices: byHour.get(hour)?.invoices ?? 0, sales: byHour.get(hour)?.sales ?? 0 }))
  }, [data])
  const peak = hours.reduce((best, row) => (row.invoices > best.invoices ? row : best), { hour: -1, invoices: 0, sales: 0 })
  const pendingCount = (data?.pending ?? []).reduce((sum, row) => sum + row.count, 0)
  const pendingTypes = (data?.pending ?? []).filter(row => canOpen(SECTION_BY_TYPE[row.vch_type]))
  const branchTotal = (data?.byBranch ?? []).reduce((sum, row) => sum + row.sales, 0)

  const quick = [
    { label: tr("فاتورة مبيعات"), section: "sales-invoices" },
    { label: tr("سند قبض"), section: "receipt-vouchers" },
    { label: tr("سند صرف"), section: "payment-vouchers" },
  ].filter(item => canOpen(item.section))

  const dateText = new Date().toLocaleDateString(appDir() === "ltr" ? "en-GB" : "ar-u-nu-latn", { weekday: "long", day: "numeric", month: "long" })
  const scopeLabel = data ? (data.scope.all ? tr("كل الفروع") : data.scope.branches[0]?.name ?? "") : ""
  const updatedAt = data ? new Date(data.generatedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ""

  const todayStats = k ? [
    { label: tr("مبيعات اليوم"), value: fmt(k.salesToday, 2), hint: [tr("الفواتير {0}", k.invoicesToday), changeText(pctChange(k.salesToday, k.salesYesterday), tr("أمس"))].filter(Boolean).join(COMMA) },
    { label: tr("مقبوضات اليوم"), value: fmt(k.receiptsToday, 2), hint: tr("السندات {0}", k.receiptsTodayCount) },
    { label: tr("مدفوعات اليوم"), value: fmt(k.paymentsToday, 2), hint: tr("السندات {0}", k.paymentsTodayCount) },
    ...(work?.late ? [{ label: tr("ذمم متأخرة"), value: fmt(work.late.total, 2), danger: work.late.total > 0, hint: tr("العملاء {0}، أقدم من {1}", work.late.count, daysText(work.late.after_days)) }] : []),
  ] : []
  const samePeriod = tr("الفترة نفسها من الشهر الماضي")
  const netCash = k ? k.receiptsMonth - k.paymentsMonth : 0
  const monthStats = k ? [
    { label: tr("صافي المبيعات"), value: fmt(k.salesMonth, 2), hint: changeText(pctChange(k.salesMonth, k.salesPrevPeriod), samePeriod) },
    { label: tr("المرتجعات"), value: fmt(k.returnsMonth, 2), hint: k.grossSalesMonth > 0 ? tr("{0}% من المبيعات", ((k.returnsMonth / k.grossSalesMonth) * 100).toFixed(1)) : null },
    { label: tr("المشتريات"), value: fmt(k.purchasesMonth, 2), hint: changeText(pctChange(k.purchasesMonth, k.purchasesPrevPeriod), samePeriod) },
    { label: tr("المقبوضات ناقص المدفوعات"), value: fmt(netCash, 2), danger: netCash < 0, hint: tr("قبض {0}، صرف {1}", fmt(k.receiptsMonth), fmt(k.paymentsMonth)) },
  ] : []

  const failure = (message: string) => <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-3 text-sm font-semibold">
    <span className="is-late">{message}</span>
    <button type="button" className="home-link" onClick={() => void load()}>{tr("إعادة المحاولة")}</button>
  </div>

  return <div dir={appDir()} className="home-dash min-h-full space-y-6 p-3 sm:p-5">
    <header className="horizon-hero">
      <div className="horizon-heading">
        <h1 className="horizon-title">{dateText}</h1>
        <div className="horizon-sub">
          {company && <span>{company}</span>}
          {scopeLabel && <span>{scopeLabel}</span>}
          {data?.currency && <span>{tr("المبالغ بعملة {0}", data.currency.name || data.currency.code)}</span>}
        </div>
      </div>
      <div className="horizon-actions">
        {quick.map((item, index) => <button key={item.section} type="button" className={index === 0 ? "horizon-add" : undefined} onClick={() => open(item.section)}>{item.label}</button>)}
        {canOpen("sales-orders") && <button type="button" onClick={() => setShowQuickOrder(true)}>{tr("طلبية سريعة")}</button>}
        {data?.scope.canSwitch && <div className="flex rounded-md border border-border bg-card p-[3px] text-xs font-bold" role="group" aria-label={tr("نطاق الفروع")}>
          {([[false, tr("الفرع الحالي")], [true, tr("كل الفروع")]] as const).map(([all, label]) => <button key={label} type="button" aria-pressed={scopeAll === all} onClick={() => setScopeAll(all)}
            className={cn("rounded px-3 py-1.5 transition", scopeAll === all ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-primary")}>{label}</button>)}
        </div>}
        <DownloadsMenu />
        <button type="button" onClick={() => void load(true)} disabled={loading} title={tr("تحديث")} aria-label={tr("تحديث")}>
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />{updatedAt && <span dir="ltr">{updatedAt}</span>}
        </button>
      </div>
    </header>

    {error && failure(error)}
    {k ? <VoucherStats stats={todayStats} /> : !error && <div className="h-[92px] border-y border-border" aria-busy="true" />}

    <div className="home-cols">
      <div>
        {workError && failure(workError)}
        {!work && !workError && <p className="home-empty" aria-busy="true">{tr("جاري تحميل عمل اليوم...")}</p>}

        {work?.cheques && <Group title={tr("شيكات مستحقة")} link={linkTo("cheques")}
          note={<>{tr("{0} اليوم", work.cheques.today)}{work.cheques.late > 0 && <span className="is-late">{tr("، {0} متأخرة", work.cheques.late)}</span>}</>}>
          {work.cheques.rows.length ? work.cheques.rows.map(row => <div key={row.id} className="home-row">
            <b>{row.party || "—"}</b>
            <span>{row.incoming ? tr("وارد") : tr("صادر")}{row.number && <>{tr("، شيك ")}<bdi dir="ltr">{row.number}</bdi></>}
              {row.days_late > 0 && <span className="is-late">{tr("، متأخر {0}", daysText(row.days_late))}</span>}</span>
            <Num value={row.amount} />
          </div>) : <p className="home-empty">{tr("لا شيكات مستحقة اليوم.")}</p>}
        </Group>}

        {work && <Group title={tr("بانتظار الاعتماد")} note={pendingCount > 0 ? tr("السندات {0}", fmt(pendingCount)) : null}>
          {work.pending.length ? work.pending.map(row => {
            const section = SECTION_BY_TYPE[row.vch_type]
            const cells = <><b>{row.party || "—"}</b><span className="is-wait">{row.type_name} <bdi dir="ltr">{row.code}</bdi></span><Num value={row.amount} /></>
            return canOpen(section) ? <button key={row.id} type="button" className="home-row" onClick={() => open(section)}>{cells}</button> : <div key={row.id} className="home-row">{cells}</div>
          }) : data && pendingCount === 0 && <p className="home-empty">{tr("كل السندات معتمدة.")}</p>}
          {pendingCount > work.pending.length && pendingTypes.length > 0 && <div className="home-types">
            {pendingTypes.map(row => <button key={row.vch_type} type="button" className="home-link" onClick={() => open(SECTION_BY_TYPE[row.vch_type])}>{row.type_name} <bdi dir="ltr">({row.count})</bdi></button>)}
          </div>}
        </Group>}

        {work?.late && <Group title={tr("عملاء تأخروا عن الدفع")} note={tr("العملاء {0}", work.late.count)} link={linkTo("receivables-aging-report", tr("تعمير الذمم"))}>
          {work.late.rows.length ? work.late.rows.map(row => <div key={row.account_id} className="home-row">
            <b><RecordLink kind="customer" id={row.customer_id}>{row.name}</RecordLink></b>
            <span className="is-late">{tr("أقدم مبلغ منذ {0}", daysText(row.days))}</span>
            <Num value={row.amount} />
          </div>) : <p className="home-empty">{tr("لا ذمم أقدم من {0}.", daysText(work.late.after_days))}</p>}
        </Group>}
      </div>

      <div>
        {work?.cash && <Group title={tr("أرصدة الصناديق")} link={linkTo("cash-flow-dashboard", tr("السيولة"))}>
          {work.cash.rows.map(row => <div key={row.id} className="home-kv"><span>{row.name}</span><Num value={row.balance} /></div>)}
          {work.cash.others > 0 && <div className="home-kv"><span>{tr("صناديق أخرى ({0})", work.cash.others)}</span><Num value={work.cash.others_total} /></div>}
          {work.cash.rows.length ? <div className="home-kv is-total"><span>{tr("المجموع")}</span><Num value={work.cash.total} /></div> : <p className="home-empty">{tr("لا أرصدة في الصناديق.")}</p>}
        </Group>}

        {lastDays.length > 0 && <Group title={tr("المبيعات، آخر 14 يوماً")}>
          <div className="home-bars" role="img" aria-label={lastDays.map(row => `${dayLabel(row.date)}: ${fmt(row.sales)}`).join(COMMA)}>
            {lastDays.map((row, index) => <i key={row.date} className={index === lastDays.length - 1 ? "is-on" : undefined} style={{ height: `${Math.max(0, (row.sales / maxDay) * 100)}%` }} title={`${dayLabel(row.date)}: ${fmt(row.sales, 2)}`} />)}
          </div>
          <div className="home-axis"><bdi dir="ltr">{dayLabel(lastDays[0].date)}</bdi><span>{tr("اليوم")}</span></div>
        </Group>}
      </div>
    </div>

    {data && k && <>
      <Group title={tr("هذا الشهر")} note={<>{tr("الفواتير {0}", fmt(k.invoicesMonth))}{k.invoicesMonth > 0 && tr("، متوسط الفاتورة {0}", fmt(k.grossSalesMonth / k.invoicesMonth, 2))}</>}>
        <div className="home-month-strip"><VoucherStats stats={monthStats} /></div>
      </Group>

      <Group title={tr("المبيعات والمشتريات، آخر 12 شهراً")} note={tr("العمود مبيعات، والخط الأفقي مشتريات")}>
        <div className="home-months">
          {data.monthly.map(row => <div key={row.month} title={tr("{0}: مبيعات {1}، مشتريات {2}", monthLabel(row.month), fmt(row.sales, 2), fmt(row.purchases, 2))}>
            <span>
              <i style={{ height: `${Math.max(0, (row.sales / maxMonth) * 100)}%` }} />
              {row.purchases > 0 && <u style={{ bottom: `${(row.purchases / maxMonth) * 100}%` }} />}
            </span>
            {monthLabel(row.month)}<b dir="ltr">{compact(row.sales)}</b>
          </div>)}
        </div>
      </Group>

      <div className="home-cols" data-even>
        <div>
          <Group title={tr("الأصناف الأكثر مبيعاً هذا الشهر")} note={tr("قبل الضريبة")} link={linkTo("product-reports", tr("التقارير"))}>
            {data.topProducts.length ? data.topProducts.map((row, index) => <div key={`${row.code}-${index}`} className="home-row">
              <b>{row.name}</b><span>{tr("الكمية {0}", fmt(row.quantity, row.quantity % 1 ? 2 : 0))}</span><Num value={row.revenue} />
            </div>) : <p className="home-empty">{tr("لا مبيعات أصناف هذا الشهر.")}</p>}
          </Group>
          <Group title={tr("أفضل العملاء هذا الشهر")} link={linkTo("customers", tr("العملاء"))}>
            {data.topCustomers.length ? data.topCustomers.map((row, index) => <div key={`${row.code}-${index}`} className="home-row">
              <b>{row.name}</b><span>{tr("الفواتير {0}", row.invoices)}</span><Num value={row.revenue} />
            </div>) : <p className="home-empty">{tr("لا مبيعات للعملاء هذا الشهر.")}</p>}
          </Group>
        </div>
        <div>
          <Group title={tr("آخر الحركات")}>
            {data.recent.length ? data.recent.map(row => {
              const section = SECTION_BY_TYPE[row.vch_type]
              const cells = <><b>{row.party || "—"}</b><span>{row.type_name} <bdi dir="ltr">{row.code}</bdi>{row.status === 1 && <span className="is-wait">{tr("، غير معتمد")}</span>}{COMMA}<bdi>{timeAgo(row.date)}</bdi></span><Num value={row.amount} /></>
              return canOpen(section) ? <button key={row.id} type="button" className="home-row" onClick={() => open(section)}>{cells}</button> : <div key={row.id} className="home-row">{cells}</div>
            }) : <p className="home-empty">{tr("لا توجد حركات بعد")}</p>}
          </Group>
          {data.scope.all && data.byBranch.length > 1 && <Group title={tr("مبيعات الشهر حسب الفرع")}>
            {data.byBranch.map(row => <div key={row.name} className="home-kv"><span>{row.name}<small>{branchTotal ? `${((row.sales / branchTotal) * 100).toFixed(0)}%` : ""}</small></span><Num value={row.sales} /></div>)}
            <div className="home-kv is-total"><span>{tr("المجموع")}</span><Num value={branchTotal} /></div>
          </Group>}
          {peak.invoices > 0 && <Group title={tr("ساعات البيع، آخر 30 يوماً")} note={tr("الذروة {0}:00، الفواتير {1}", peak.hour, peak.invoices)}>
            <div className="home-bars" dir="ltr">
              {hours.map(row => <i key={row.hour} className={row.hour === peak.hour ? "is-on" : undefined} style={{ height: `${(row.invoices / peak.invoices) * 100}%` }} title={`${row.hour}:00: ${tr("الفواتير {0}", row.invoices)}`} />)}
            </div>
            <div className="home-axis" dir="ltr"><span>0:00</span><span>12:00</span><span>23:00</span></div>
          </Group>}
        </div>
      </div>
    </>}

    <QuickSalesOrder open={showQuickOrder} onOpenChange={setShowQuickOrder} onOrderSaved={() => void load()} />
  </div>
}
