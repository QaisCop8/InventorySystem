"use client"

import { tr, appDir } from "@/lib/i18n"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"

import { ReportFilters } from "@/components/reports/report-filters"

import { useEffect, useMemo, useState } from "react"
import { ExternalLink, RefreshCw } from "lucide-react"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import "@/components/task-orders/task-orders.css"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"

const today = (offset = 0) => { const value = new Date(); value.setDate(value.getDate() + offset); return value.toISOString().slice(0, 10) }
const dateTime = (value?: string) => {
  if (!value) return "-"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "-"
  const part = (number: number) => String(number).padStart(2, "0")
  return `${part(date.getDate())}/${part(date.getMonth() + 1)}/${date.getFullYear()} ${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`
}
const statusLabel = (row: any) => row.status === "confirmed" ? tr("تحولت إلى طلبية مبيعات") : row.status === "cancelled" ? tr("ملغاة") : tr("مسودة")
const statusClass = (row: any) => row.status === "confirmed" ? "is-ok" : row.status === "cancelled" ? "is-late" : "is-wait"
const itemValue = (item: any) => Number(item.quantity) * Number(item.price) - Number(item.discount || 0)
const productionChecks = (row: any) => (row.events || []).filter((event: any) => event.event_type === "production_availability_checked").length
const eventLabels: Record<string, string> = { created: tr("إنشاء المسودة"), updated: tr("تعديل المسودة"), production_availability_checked: tr("تفحص كميات الإنتاج"), confirmed: tr("تأكيد وتحويل إلى طلبية مبيعات"), cancelled: tr("إلغاء المسودة") }

export default function SalesDraftsArchiveReport() {
  const [rows, setRows] = useState<any[]>([])
  const [selected, setSelected] = useState<any>(null)
  const [from, setFrom] = useState(today(-90))
  const [to, setTo] = useState(today())
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("all")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const load = async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ from, to, search, status })
      const response = await fetch(`/api/order-drafts/archive?${query}`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر تحميل التقرير"))
      setRows(Array.isArray(data) ? data : [])
    } catch (reason: any) { setError(reason.message || tr("تعذر تحميل التقرير")) } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  const totals = useMemo(() => ({
    drafts: rows.length,
    confirmed: rows.filter((row) => row.status === "confirmed").length,
    checks: rows.reduce((sum, row) => sum + productionChecks(row), 0),
    value: rows.reduce((sum, row) => sum + (row.items || []).reduce((itemSum: number, item: any) => itemSum + itemValue(item), 0), 0),
  }), [rows])

  const openOrder = (row: any) => {
    if (!row.confirmed_order_id) return
    window.open(`/?section=sales-orders&open_order_id=${encodeURIComponent(row.confirmed_order_id)}`, "_blank", "noopener,noreferrer")
  }

  return (
    <ReportPage loading={loading}>
      <ReportHeader title={<>{tr("تقرير ارشفة مسودات طلبيات المبيعات")}</>} description={<>{tr("تتبع المسودة منذ إنشائها وحتى فحص الإنتاج وتحويلها إلى طلبية مبيعات.")}</>} />

      <ReportFilters>
        <div className="grid">
          <div>
            <Label>{tr("بحث")}</Label>
            <Input data-report-apply-on-enter value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => event.key === "Enter" && void load()} placeholder={tr("رقم المسودة أو العميل أو الطلبية")} />
          </div>
          <div>
            <Label>{tr("من تاريخ")}</Label>
            <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div>
            <Label>{tr("إلى تاريخ")}</Label>
            <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </div>
          <div>
            <Label>{tr("الحالة")}</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{tr("الكل")}</SelectItem>
                <SelectItem value="draft">{tr("مسودة")}</SelectItem>
                <SelectItem value="confirmed">{tr("تحولت إلى طلبية")}</SelectItem>
                <SelectItem value="cancelled">{tr("ملغاة")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button data-report-apply onClick={() => void load()} disabled={loading}><RefreshCw className={cn("me-2 h-4 w-4", loading && "animate-spin")} />{tr("تطبيق")}</Button>
        </div>
      </ReportFilters>

      <section className="grid shrink-0 grid-cols-2 gap-[10px] lg:grid-cols-4">
        <ReportSummaryCard label={tr("إجمالي المسودات")} highlight>{totals.drafts}</ReportSummaryCard>
        <ReportSummaryCard label={tr("تحولت إلى طلبيات")}>{totals.confirmed}</ReportSummaryCard>
        <ReportSummaryCard label={tr("مرات تفحص الإنتاج")}>{totals.checks}</ReportSummaryCard>
        <ReportSummaryCard label={tr("إجمالي القيمة")}>{totals.value.toFixed(2)}</ReportSummaryCard>
      </section>

      <div className="report-results tko">
        {error && <div role="alert" className="tko-ask is-late tko-late mb-2.5 text-sm font-bold">{error}</div>}
        <div className="overflow-auto">
          <table className="file-table min-w-[1320px]">
            <thead className="sticky top-0 z-10">
              <tr>{[tr("رقم المسودة"), tr("العميل"), tr("الحالة"), tr("مستخدم الإدخال"), tr("تاريخ الإدخال"), tr("مستخدم التحويل إلى طلبية"), tr("تاريخ التحويل إلى طلبية"), tr("رقم طلبية المبيعات"), tr("الأصناف"), tr("تفحص الإنتاج"), tr("آخر تغيير")].map((label) => <th key={label}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const last = row.events?.[row.events.length - 1]
                return (
                  <tr key={row.id} className="cursor-pointer" onClick={() => setSelected(row)}>
                    <td><button type="button" className="font-bold hover:underline" onClick={(event) => { event.stopPropagation(); setSelected(row) }}>{row.draft_number}</button></td>
                    <td>{row.customer_name}</td>
                    <td><span className={cn("tko-state whitespace-nowrap", statusClass(row))}>{statusLabel(row)}</span></td>
                    <td>{row.created_by_name || row.created_by || "—"}</td>
                    <td className="whitespace-nowrap"><bdi dir="ltr">{dateTime(row.created_at)}</bdi></td>
                    <td>{row.confirmed_order_id ? row.converted_by_name || "—" : "—"}</td>
                    <td className="whitespace-nowrap"><bdi dir="ltr">{row.converted_at ? dateTime(row.converted_at) : "—"}</bdi></td>
                    <td>{row.order_number ? <button type="button" title={tr("فتح طلبية المبيعات ")} className="font-bold underline underline-offset-2" onClick={(event) => { event.stopPropagation(); openOrder(row) }}><span className="tko-ok">{row.order_number}</span></button> : "—"}</td>
                    <td>{row.items?.length || 0}</td>
                    <td>{productionChecks(row) > 0 ? tr("نعم") : tr("لا")}</td>
                    <td className="whitespace-nowrap"><bdi dir="ltr">{dateTime(last ? last.created_at : row.updated_at)}</bdi></td>
                  </tr>
                )
              })}
              {!loading && !rows.length && <tr><td colSpan={11} className="!py-10 text-center text-muted-foreground">{tr("لا توجد مسودات مطابقة للفلاتر")}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent dir={appDir()} className="tko max-h-[94vh] max-w-6xl overflow-y-auto bg-card">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-x-3 gap-y-1 pe-10">
              {tr("أرشيف المسودة ")}{selected?.draft_number}
              {selected && <span className={cn("tko-state", statusClass(selected))}>{statusLabel(selected)}</span>}
            </DialogTitle>
          </DialogHeader>
          {selected && <DraftArchiveDetails row={selected} onOpenOrder={() => openOrder(selected)} />}
        </DialogContent>
      </Dialog>
    </ReportPage>
  )
}

function DraftArchiveDetails({ row, onOpenOrder }: { row: any; onOpenOrder: () => void }) {
  const baseline = (row.events || []).length ? row.events : [{ id: "created", event_type: "created", user_id: row.created_by, created_at: row.created_at, details: {} }, ...(row.confirmed_order_id ? [{ id: "confirmed", event_type: "confirmed", created_at: row.updated_at, details: { order_number: row.order_number } }] : [])]
  // الإجابات محفوظة برقم الحقل. العناوين من حدث التأكيد نفسه (checklist_fields)؛ التأكيدات الأقدم بلا عناوين محفوظة
  // تؤخذ عناوينها من قائمة التحقق الحالية إن بقي الحقل فيها.
  const values: Record<string, any> = row.checklist_values || {}
  const confirmedFields = (row.events || []).filter((event: any) => event.event_type === "confirmed").at(-1)?.details?.checklist_fields
  const savedFields: { id: number; label: string }[] = Array.isArray(confirmedFields) ? confirmedFields : []
  const savedIds = new Set(savedFields.map((field) => String(field.id)))
  const unnamed = Object.keys(values).filter((id) => !savedIds.has(id))
  const answers: { id: string; label?: string; value: any }[] = [
    ...savedFields.map((field) => ({ id: String(field.id), label: field.label, value: values[field.id] })),
    ...unnamed.map((id) => ({ id, value: values[id] })),
  ]
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [labelsReady, setLabelsReady] = useState(false)
  const needsLabels = unnamed.length > 0
  useEffect(() => {
    if (!needsLabels) return
    let cancelled = false
    fetch("/api/order-checklists").then((response) => response.json()).then((data) => {
      if (cancelled || !Array.isArray(data)) return
      setLabels(Object.fromEntries(data.flatMap((template: any) => (template.fields || []).map((field: any) => [String(field.id), String(field.label)]))))
    }).catch(() => {}).finally(() => { if (!cancelled) setLabelsReady(true) })
    return () => { cancelled = true }
  }, [row.id, needsLabels])
  const answerText = (value: any) => value === true ? tr("نعم") : value === false ? tr("لا") : value == null || value === "" ? "—" : String(value)

  return (
    <div className="space-y-5">
      <dl className="tko-facts">
        <div><dt>{tr("العميل")}</dt><dd>{row.customer_name}</dd></div>
        <div><dt>{tr("تاريخ الطلب")}</dt><dd>{String(row.order_date).slice(0, 10)}</dd></div>
        <div><dt>{tr("التسليم")}</dt><dd>{String(row.requested_delivery_date).slice(0, 10)}</dd></div>
        <div><dt>{tr("العربون")}</dt><dd>{Number(row.deposit_amount || 0).toFixed(2)}</dd></div>
      </dl>
      {row.order_number && <Button onClick={onOpenOrder}><ExternalLink className="me-2 h-4 w-4" />{tr("فتح طلبية المبيعات ")}{row.order_number}</Button>}
      <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-5">
          <section>
            <h3 className="tko-rule">{tr("الأصناف")}</h3>
            <div className="overflow-x-auto">
              <table className="file-table">
                <thead><tr><th>{tr("الصنف")}</th><th>{tr("الكمية")}</th><th>{tr("القيمة")}</th></tr></thead>
                <tbody>{(row.items || []).map((item: any) => <tr key={item.id}><td className="font-bold">{item.product_name}</td><td>{Number(item.quantity)}</td><td>{itemValue(item).toFixed(2)}</td></tr>)}</tbody>
              </table>
            </div>
          </section>
          <section>
            <h3 className="tko-rule">{tr("قائمة التحقق عند التأكيد")}</h3>
            {answers.length > 0
              ? answers.map(({ id, label = labels[id], value }) => <div key={id} className="dof-line"><span className={label ? undefined : "text-muted-foreground"}>{label || (labelsReady ? tr("حقل لم يعد في قائمة التحقق") : "…")}</span><b className="text-end">{answerText(value)}</b></div>)
              : <p className="tko-note py-3">{tr("لا توجد إجابات محفوظة")}</p>}
          </section>
        </div>
        <section className="min-w-0">
          <h3 className="tko-rule">{tr("سجل التغييرات والتفحص")}</h3>
          <ol className="tko-log">
            {baseline.map((event: any) => {
              const unavailable = (event.details?.items || event.details?.availability || []).filter((item: any) => !item.available)
              return (
                <li key={event.id}>
                  <b>{eventLabels[event.event_type] || event.event_type}</b>
                  <span className="tko-note"><bdi dir="ltr">{dateTime(event.created_at)}</bdi></span>
                  <span className="tko-note col-span-2">{event.user_name || event.user_id || "—"}</span>
                  {event.event_type === "production_availability_checked" && <span className={cn("col-span-2 font-bold", unavailable.length ? "tko-late" : "tko-ok")}>{unavailable.length ? tr("مواد غير متوفرة: {0}", unavailable.map((item: any) => item.product_name).join("، ")) : tr("جميع مواد الإنتاج متوفرة")}</span>}
                  {event.details?.continued_with_shortage && <span className="tko-wait col-span-2 font-bold">{tr("تمت متابعة التأكيد رغم وجود نقص وفق إعدادات النظام.")}</span>}
                </li>
              )
            })}
          </ol>
        </section>
      </div>
    </div>
  )
}
