"use client"
import { tr, appDir } from "@/lib/i18n"
import { amountFractionOptions } from "@/lib/decimals"

import { useCallback, useEffect, useMemo, useState } from "react"
import { HandCoins, Loader2, Printer, Receipt, Search, UserRound, Wallet, X } from "lucide-react"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportMultiChoice, type ReportOption } from "@/components/reports/account-statement-report"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { ReportGrid } from "@/components/reports/report-grid"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import "@/components/pos/pos-custody.css"

// تقرير عهد المطعم (app/api/reports/restaurant-custody) — نظير «تقرير عهد البيع بالتجزئة» لورديات المطعم.
// نقر مزدوج على وردية ⇐ نافذة بنمط «تسليم العهدة» فيها كل معلومات العهدة: الأرقام، ملخص الدفعات، العملات، السجل، والفواتير.
type Row = {
  id: number; shift_guid: string; status: string; opened_at: string; closed_at: string | null; location_name: string; branch_name: string | null; currency_code: string
  user_name: string; handover_to_user: string | null; received_from_user: string | null
  opening_cash: number; expected_cash: number; counted_cash: number | null; handover_amount: number | null; cash_difference: number | null
  invoices: number; net_sales: number; cash_in: number; cash_out: number
}
type Detail = {
  session: Row & {
    notes?: string | null; currency_name?: string
    payments: { payment_method: string; amount: number; count: number }[]
    movements: { id: number; movement_type: string; amount: number; currency_code?: string; currency_amount?: number; created_at?: string; note?: string; reference?: string }[]
    movement_totals: { movement_type: string; amount: number; count: number }[]
    currencies: { currency_id: number; currency_code: string; currency_name: string; opening_amount: number; expected_amount: number; handover_amount: number | null; rate_to_point: number }[]
  }
  invoices: { id: number; vch_code: string; amount: number; created_at: string; order_no: string; order_type: string; takeaway_name: string | null; tables: string | null; payments: { method: string; amount: number }[]; cancelled: boolean }[]
}

const STATUS_OPTIONS: ReportOption[] = [
  { id: 1, name: "مفتوحة", code: "open" } as any, { id: 2, name: "بانتظار الاستلام", code: "handover_pending" } as any,
  { id: 3, name: "مُسلَّمة", code: "handed_over" } as any, { id: 4, name: "مغلقة", code: "closed" } as any,
]
const STATUS_LABEL: Record<string, string> = { open: tr("مفتوحة"), handover_pending: tr("بانتظار الاستلام"), handed_over: tr("مُسلَّمة"), closed: tr("مغلقة") }
const STATUS_TONE: Record<string, string> = { open: "bg-sky-100 text-sky-700", handover_pending: "bg-amber-100 text-amber-700", handed_over: "bg-emerald-100 text-emerald-700", closed: "bg-slate-200 text-slate-700" }
const METHOD_LABEL: Record<string, string> = { cash: tr("نقدي"), card: tr("بطاقات"), cheque: tr("شيكات"), cheques: tr("شيكات"), credit: tr("ذمم"), account: tr("ذمم"), voucher: tr("قسائم"), gift_card: tr("بطاقات الهدايا"), aid_voucher: tr("قسائم المساعدة"), loyalty_points: tr("النقاط الذهبية") }
const MOVEMENT_LABEL: Record<string, string> = { opening: tr("فتح الوردية"), receive: tr("استلام العهدة"), sale: tr("بيع"), refund: tr("مردود"), cash_in: tr("إيداع"), cash_out: tr("سحب"), handover: tr("تسليم العهدة"), close: tr("إغلاق الوردية") }
const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", amountFractionOptions())
const when = (value: string | null | undefined) => (value ? new Date(value).toLocaleString("en-GB", { hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—")
const monthStart = () => `${new Date().toISOString().slice(0, 7)}-01`
const today = () => new Date().toISOString().slice(0, 10)

export default function RestaurantCustodyReport() {
  const [meta, setMeta] = useState<{ locations: ReportOption[]; users: (ReportOption & { code: string })[] }>({ locations: [], users: [] })
  const [filters, setFilters] = useState({ from: monthStart(), to: today(), locationIds: [] as number[], userIds: [] as number[], statuses: [] as number[] })
  const [rows, setRows] = useState<Row[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [detailId, setDetailId] = useState<number | null>(null)

  useEffect(() => {
    fetch("/api/reports/restaurant-custody?meta=1", { cache: "no-store" }).then((response) => response.json()).then((data) => setMeta({ locations: data.locations || [], users: data.users || [] })).catch(() => undefined)
  }, [])

  const run = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const statusCodes = filters.statuses.map((id) => (STATUS_OPTIONS.find((option) => option.id === id) as any)?.code).filter(Boolean)
      const userCodes = filters.userIds.map((id) => meta.users.find((user) => user.id === id)?.code).filter(Boolean)
      const query = new URLSearchParams({ from_date: filters.from, to_date: filters.to, location_ids: filters.locationIds.join(","), user_ids: userCodes.join(","), statuses: statusCodes.join(",") })
      const response = await fetch(`/api/reports/restaurant-custody?${query}`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر تحميل التقرير"))
      setRows(data.rows || [])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر تحميل التقرير"))
    } finally { setLoading(false) }
  }, [filters, meta.users])

  const totals = useMemo(() => (rows || []).reduce((sum, row) => ({
    sessions: sum.sessions + 1, sales: sum.sales + Number(row.net_sales || 0), invoices: sum.invoices + Number(row.invoices || 0),
    expected: sum.expected + Number(row.expected_cash || 0), difference: sum.difference + Number(row.cash_difference || 0),
  }), { sessions: 0, sales: 0, invoices: 0, expected: 0, difference: 0 }), [rows])
  const hasData = Boolean(rows?.length)

  return (
    <ReportPage loading={loading}>
      <ReportHeader
        icon={Wallet}
        category={tr("نظام ادارة المطاعم")}
        title={tr("تقرير عهد المطعم")}
        description={tr("عهد ورديات المطعم: النقد الافتتاحي والمتوقع والمسلَّم والفرق، الفواتير والدفعات والإيداع والسحب")}
        actions={<Button className="bg-white text-emerald-800 hover:bg-emerald-50" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!hasData}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>}
      />

      <ReportFilters>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <div className="space-y-2"><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="rounded-xl" /></div>
          <div className="space-y-2"><Label>{tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="rounded-xl" /></div>
          <ReportMultiChoice label={tr("المواقع")} options={meta.locations} selected={filters.locationIds} onChange={(locationIds) => setFilters({ ...filters, locationIds })} placeholder={tr("كل المواقع")} />
          <ReportMultiChoice label={tr("المستخدم")} options={meta.users} selected={filters.userIds} onChange={(userIds) => setFilters({ ...filters, userIds })} placeholder={tr("كل المستخدمين")} />
          <ReportMultiChoice label={tr("حالة العهدة")} options={STATUS_OPTIONS} selected={filters.statuses} onChange={(statuses) => setFilters({ ...filters, statuses })} placeholder={tr("كل الحالات")} />
        </div>
        <div className="mt-4 flex justify-end">
          <Button data-report-apply onClick={() => void run()} disabled={loading} className="min-w-36 rounded-xl bg-gradient-to-l from-teal-600 to-emerald-600"><Search className="me-2 h-4 w-4" />{tr("عرض النتائج")}</Button>
        </div>
      </ReportFilters>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}

      {rows && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <ReportSummaryCard label={tr("عدد العهد")}>{String(totals.sessions)}</ReportSummaryCard>
            <ReportSummaryCard label={tr("عدد الفواتير")}>{String(totals.invoices)}</ReportSummaryCard>
            <ReportSummaryCard label={tr("صافي المبيعات")}>{money(totals.sales)}</ReportSummaryCard>
            <ReportSummaryCard label={tr("النقد المتوقع")}>{money(totals.expected)}</ReportSummaryCard>
            <ReportSummaryCard label={tr("فرق النقد")}>{money(totals.difference)}</ReportSummaryCard>
          </div>
          <section className="report-results">
            <ReportGrid rows={rows} exportFileName={tr("تقرير عهد المطعم")} emptyText={tr("لا توجد عهد في الفترة المحددة")}
              onRowDoubleClick={(row: any) => setDetailId(Number(row.id))}
              columns={[
                { key: "session", label: tr("الوردية"), width: 90, value: (row: any) => `#${row.id}` },
                { key: "location_name", label: tr("الموقع"), width: 140 },
                { key: "user_name", label: tr("المستخدم"), width: 140 },
                { key: "opened", label: tr("الفتح"), width: 150, value: (row: any) => when(row.opened_at) },
                { key: "closed", label: tr("الإغلاق/التسليم"), width: 150, value: (row: any) => when(row.closed_at) },
                { key: "status", label: tr("الحالة"), width: 110, value: (row: any) => STATUS_LABEL[row.status] || row.status, render: (row: any) => <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_TONE[row.status] || "bg-slate-100"}`}>{STATUS_LABEL[row.status] || row.status}</span> },
                { key: "invoices", label: tr("الفواتير"), type: "number", width: 90, total: true },
                { key: "opening_cash", label: tr("الافتتاحي"), type: "number", width: 120, total: true },
                { key: "net_sales", label: tr("صافي المبيعات"), type: "number", width: 130, total: true },
                { key: "cash_in", label: tr("إيداع"), type: "number", width: 110, total: true },
                { key: "cash_out", label: tr("سحب"), type: "number", width: 110, total: true },
                { key: "expected_cash", label: tr("المتوقع"), type: "number", width: 120, total: true },
                { key: "counted_cash", label: tr("المسلَّم"), type: "number", width: 120, total: true },
                { key: "cash_difference", label: tr("الفرق"), type: "number", width: 110, total: true },
                { key: "handover_to_user", label: tr("سُلِّمت إلى"), width: 130 },
              ]} />
            <p className="px-2 pt-2 text-xs text-muted-foreground">{tr("انقر نقراً مزدوجاً على الوردية لعرض كل معلومات العهدة")}</p>
          </section>
        </>
      )}

      <RestaurantCustodyDetail sessionId={detailId} onClose={() => setDetailId(null)} />
    </ReportPage>
  )
}

/** كل معلومات عهدة وردية — بنمط نافذة «تسليم العهدة» (pos-custody.css)، للقراءة فقط */
function RestaurantCustodyDetail({ sessionId, onClose }: { sessionId: number | null; onClose: () => void }) {
  const [data, setData] = useState<Detail | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!sessionId) { setData(null); setError(""); return }
    let alive = true
    setData(null); setError("")
    fetch(`/api/reports/restaurant-custody?session_id=${sessionId}`, { cache: "no-store" })
      .then(async (response) => { const body = await response.json(); if (!response.ok) throw new Error(body.error || tr("تعذر تحميل العهدة")); return body })
      .then((body) => { if (alive) setData(body) })
      .catch((reason) => { if (alive) setError(reason instanceof Error ? reason.message : tr("تعذر تحميل العهدة")) })
    return () => { alive = false }
  }, [sessionId])

  const s = data?.session
  const code = s?.currency_code || ""
  const totalOf = (type: string) => (s?.movement_totals || []).filter((row) => row.movement_type === type).reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const paymentsTotal = (s?.payments || []).reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const cashSales = (s?.payments || []).filter((row) => row.payment_method === "cash").reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const required = Math.round((Number(s?.opening_cash || 0) + cashSales + totalOf("cash_in") - totalOf("cash_out")) * 100) / 100
  const counted = s?.counted_cash ?? s?.handover_amount ?? null
  const difference = counted == null ? null : Math.round((Number(counted) - Number(s?.expected_cash || 0)) * 100) / 100
  const facts = s ? [
    { label: tr("رقم الوردية"), value: `#${s.id}`, ltr: true },
    { label: tr("الموقع"), value: [s.location_name, s.branch_name].filter(Boolean).join(" · ") || "—" },
    { label: tr("المستخدم"), value: s.user_name },
    { label: tr("الحالة"), value: STATUS_LABEL[s.status] || s.status },
    { label: tr("تاريخ الفتح"), value: when(s.opened_at), ltr: true },
    { label: tr("الإغلاق/التسليم"), value: when(s.closed_at), ltr: true },
    { label: tr("استُلمت من"), value: s.received_from_user || tr("فتح جديد") },
    { label: tr("سُلِّمت إلى"), value: s.handover_to_user || "—" },
    { label: tr("الرصيد الافتتاحي"), value: `${money(s.opening_cash)} ${code}` },
    { label: tr("مجموع المبيعات"), value: `${money(paymentsTotal)} ${code}` },
    { label: tr("الرصيد المتوقع"), value: `${money(s.expected_cash)} ${code}` },
    { label: tr("المبلغ المسلَّم"), value: counted == null ? "—" : `${money(counted)} ${code}` },
  ] : []

  return (
    <Dialog open={sessionId !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent dir={appDir()} className="pos-custody flex h-[calc(100%-1.5rem)] max-h-[900px] w-[calc(100%-1.5rem)] max-w-[1100px] flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="pc-head shrink-0">
          <div className="pc-head-row">
            <span className="pc-brand"><HandCoins /></span>
            <div className="min-w-0"><span className="pc-eyebrow">{tr("العهدة")}</span><DialogTitle className="pc-title">{tr("تفاصيل عهدة الوردية")}{s ? ` #${s.id}` : ""}</DialogTitle><DialogDescription className="pc-desc">{s?.shift_guid || tr("كل معلومات العهدة: النقد والدفعات والعملات والسجل والفواتير")}</DialogDescription></div>
            {s && <span className="pc-chip max-sm:hidden"><UserRound />{s.user_name}</span>}
          </div>
        </DialogHeader>
        <div className="pc-body min-h-0 flex-1 overflow-y-auto">
          {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}
          {!s && !error && <div className="grid place-items-center py-20"><Loader2 className="h-7 w-7 animate-spin text-muted-foreground" /></div>}
          {s && <>
            <div className="pc-facts">{facts.map((card) => <div key={card.label} className="pc-fact"><span>{card.label}</span><strong dir={card.ltr ? "ltr" : undefined} className={card.ltr ? "text-start" : undefined} title={card.value}>{card.value}</strong></div>)}</div>

            <div className="pc-total">
              <span className="pc-total-icon"><HandCoins /></span>
              <div className="pc-total-item"><span>{tr("إجمالي المبلغ المطلوب (")}{code})</span><strong dir="ltr">{money(required)}</strong></div>
              <div className="pc-total-item"><span>{tr("إجمالي المبلغ المعدود (")}{code})</span><strong dir="ltr">{counted == null ? "—" : money(counted)}</strong></div>
              <div className={"pc-total-item " + (difference == null ? "" : difference > 0 ? "is-plus" : difference < 0 ? "is-minus" : "")}><span>{tr("الفرق (")}{code})</span><strong dir="ltr">{difference == null ? "—" : `${difference > 0 ? "+" : ""}${money(difference)}`}</strong></div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <section className="pc-card"><h3 className="pc-card-title">{tr("ملخص حركة الوردية")}</h3><div className="overflow-x-auto"><table className="pc-table">
                <thead><tr><th className="text-start">{tr("طريقة الدفع")}</th><th className="text-center">{tr("العدد")}</th><th className="text-end">{tr("المبلغ")}</th></tr></thead>
                <tbody>
                  {s.payments.map((row) => <tr key={row.payment_method}><th className="text-start font-semibold">{METHOD_LABEL[row.payment_method] || row.payment_method}</th><td className="text-center">{Number(row.count || 0)}</td><td dir="ltr" className="text-end font-bold">{money(row.amount)}</td></tr>)}
                  {!s.payments.length && <tr><td colSpan={3} className="text-center" style={{ color: "var(--pc-muted)" }}>{tr("لا توجد دفعات")}</td></tr>}
                  <tr><th className="text-start font-semibold">{tr("إيداع")}</th><td /><td dir="ltr" className="text-end">{money(totalOf("cash_in"))}</td></tr>
                  <tr><th className="text-start font-semibold">{tr("سحب")}</th><td /><td dir="ltr" className="text-end">{money(totalOf("cash_out"))}</td></tr>
                  <tr className="pc-sum"><th className="text-start">{tr("مجموع المبيعات")}</th><td /><td dir="ltr" className="text-end">{money(paymentsTotal)}</td></tr>
                </tbody>
              </table></div></section>

              <section className="pc-card"><h3 className="pc-card-title">{tr("العهدة حسب العملة")}</h3><div className="overflow-x-auto"><table className="pc-table">
                <thead><tr><th className="text-start">{tr("العملة")}</th><th className="text-end">{tr("الافتتاحي")}</th><th className="text-end">{tr("المتوقع")}</th><th className="text-end">{tr("المسلَّم")}</th><th className="text-end">{tr("الفرق")}</th></tr></thead>
                <tbody>
                  {s.currencies.map((row) => {
                    const diff = row.handover_amount == null ? null : Number(row.handover_amount) - Number(row.expected_amount || 0)
                    return <tr key={row.currency_id}><th className="text-start"><span className="pc-cur">{row.currency_code}<small>{row.currency_name}</small></span></th><td dir="ltr" className="text-end">{money(row.opening_amount)}</td><td dir="ltr" className="text-end">{money(row.expected_amount)}</td><td dir="ltr" className="text-end font-bold">{row.handover_amount == null ? "—" : money(row.handover_amount)}</td><td dir="ltr" className={`text-end font-bold ${diff == null ? "" : Math.abs(diff) < 0.005 ? "text-emerald-600" : "text-rose-600"}`}>{diff == null ? "—" : money(diff)}</td></tr>
                  })}
                  {!s.currencies.length && <tr><td colSpan={5} className="text-center" style={{ color: "var(--pc-muted)" }}>—</td></tr>}
                </tbody>
              </table></div></section>
            </div>

            <section className="pc-card"><h3 className="pc-card-title">{tr("سجل العهدة في هذه الوردية")}</h3><div className="max-h-72 overflow-auto"><table className="pc-table min-w-[540px]">
              <thead><tr><th className="text-start">{tr("التاريخ والوقت")}</th><th className="text-start">{tr("العملية")}</th><th className="text-start">{tr("العملة")}</th><th className="text-end">{tr("المبلغ")}</th><th className="text-start">{tr("المرجع")}</th><th className="text-start">{tr("ملاحظات")}</th></tr></thead>
              <tbody>{s.movements.map((row) => <tr key={row.id}><td dir="ltr" className="text-start" style={{ color: "var(--pc-muted)" }}>{when(row.created_at)}</td><td className="font-semibold">{MOVEMENT_LABEL[row.movement_type] || row.movement_type}</td><td>{row.currency_code || code}</td><td dir="ltr" className="text-end font-bold">{money(row.currency_amount ?? row.amount)}</td><td dir="ltr" className="text-start">{row.reference || "—"}</td><td className="max-w-48 truncate" style={{ color: "var(--pc-muted)" }} title={row.note || ""}>{row.note || "—"}</td></tr>)}</tbody>
            </table>{!s.movements.length && <p className="p-6 text-center text-xs" style={{ color: "var(--pc-muted)" }}>{tr("لا توجد حركات مسجلة في هذه الوردية")}</p>}</div></section>

            <section className="pc-card"><h3 className="pc-card-title"><Receipt className="me-1 inline h-4 w-4" />{tr("فواتير الوردية")} ({data!.invoices.length})</h3><div className="max-h-80 overflow-auto"><table className="pc-table min-w-[640px]">
              <thead><tr><th className="text-start">{tr("التاريخ والوقت")}</th><th className="text-start">{tr("الفاتورة")}</th><th className="text-start">{tr("الطلب")}</th><th className="text-start">{tr("الطاولة")}</th><th className="text-start">{tr("الدفع")}</th><th className="text-end">{tr("المبلغ")}</th></tr></thead>
              <tbody>{data!.invoices.map((row) => <tr key={row.id} className={row.cancelled ? "line-through opacity-50" : undefined}><td dir="ltr" className="text-start" style={{ color: "var(--pc-muted)" }}>{when(row.created_at)}</td><td dir="ltr" className="text-start font-mono">{row.vch_code || "—"}</td><td dir="ltr" className="text-start font-mono">{row.order_no}</td><td>{row.order_type === "takeaway" ? `${tr("سفري")}${row.takeaway_name ? ` · ${row.takeaway_name}` : ""}` : row.tables || "—"}</td><td>{row.payments.map((pay) => METHOD_LABEL[pay.method] || pay.method).filter((value, index, list) => list.indexOf(value) === index).join("، ") || "—"}</td><td dir="ltr" className="text-end font-bold">{money(row.amount)}</td></tr>)}</tbody>
            </table>{!data!.invoices.length && <p className="p-6 text-center text-xs" style={{ color: "var(--pc-muted)" }}>{tr("لا توجد فواتير في هذه الوردية")}</p>}</div></section>

            {s.notes && <section className="pc-card"><h3 className="pc-card-title">{tr("ملاحظات")}</h3><p className="p-3 text-sm">{s.notes}</p></section>}
          </>}
        </div>
        <div className="pc-foot"><button type="button" onClick={onClose} className="pc-cancel"><X className="size-5" />{tr("إغلاق")}<kbd>Esc</kbd></button></div>
      </DialogContent>
    </Dialog>
  )
}
