"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { FileCheck2, Loader2, RefreshCw, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SearchableSelect } from "@/components/common/searchable-select"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { useFuelNotice, errorText, FormSection, money, optionLabel, qty, StatusPill, todayIso, useFuelMeta } from "./fuel-shared"
import { ReadingSummary } from "./fuel-readings"

// الترحيل وإصدار الفواتير (كالشامل: ترحيل حسب الفترة والمحطة) — زر واحد يرحّل كل القراءات المفتوحة الظاهرة حسب الفلاتر:
// لكل محطة فاتورة نقدية واحدة (صافي كل العدادات والقراءات) + فاتورة ذمم واحدة لكل زبون (كل مبيعاته في هذه القراءات).
// العداد بلا قراءة حالية (لم يعمل) يُرحَّل بكمية صفر. إلغاء ترحيل قراءة يُلغي دفعتها كاملة (الفواتير مشتركة).
const STATUS_OPTIONS = [{ id: 1, label: tr("مفتوحة (للترحيل)") }, { id: 2, label: tr("مرحّلة") }, { id: 0, label: tr("الكل") }]

type Align = "start" | "center"
const COLUMNS: { label: string; align: Align }[] = [
  { label: tr("رقم القراءة"), align: "start" }, { label: tr("التاريخ"), align: "center" }, { label: tr("الفترة"), align: "center" }, { label: tr("المحطة"), align: "start" },
  { label: tr("كمية العدادات"), align: "center" }, { label: tr("مبلغ العدادات"), align: "center" }, { label: tr("الذمم"), align: "center" }, { label: tr("فحص عداد"), align: "center" },
  { label: tr("المبيعات"), align: "center" }, { label: tr("الحالة"), align: "center" }, { label: tr("الفواتير"), align: "start" },
]
const alignClass = (align: Align) => (align === "center" ? "text-center" : "text-start")

export default function FuelPosting() {
  const can = useTransactionPermission()
  const canPost = can("fuel_posting", "post", true)
  const { meta } = useFuelMeta()
  const [stationId, setStationId] = useState<number | null>(null)
  const [status, setStatus] = useState(1)
  const [from, setFrom] = useState(`${todayIso().slice(0, 7)}-01`)
  const [to, setTo] = useState(todayIso())
  const [rows, setRows] = useState<any[]>([])
  const [selected, setSelected] = useState<any | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const notice = useFuelNotice()
  const [message, setMessage] = useState<{ type: "error" | "success"; text: string } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const query = new URLSearchParams({ list: "1", status: String(status), from, to, ...(stationId ? { station_id: String(stationId) } : {}) })
      const response = await fetch(`/api/fuel/readings?${query}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تحميل القراءات")))
      setRows(await response.json())
    } catch (reason) { setMessage({ type: "error", text: reason instanceof Error ? reason.message : tr("تعذر التحميل") }) } finally { setLoading(false) }
  }, [status, from, to, stationId])
  useEffect(() => { void load() }, [load])

  const select = async (row: any) => {
    const response = await fetch(`/api/fuel/readings?id=${row.id}`, { cache: "no-store" })
    if (!response.ok) { setMessage({ type: "error", text: await errorText(response, tr("تعذر تحميل القراءة")) }); return }
    setSelected(await response.json())
  }

  // القراءات المفتوحة الظاهرة حسب الفلاتر = دفعة الترحيل
  // الشفت المفتوح يُرحَّل بإغلاقه من «الشفتات»؛ المغلق بانتظار الترحيل (إعداد الترحيل عند الإغلاق موقوف) يدخل الدفعة
  const openRows = useMemo(() => rows.filter((row) => Number(row.status) === 1 && (!row.is_shift || row.shift_closed)), [rows])
  const openTotals = useMemo(() => ({
    quantity: openRows.reduce((sum, row) => sum + Number(row.counter_quantity || 0), 0),
    amount: openRows.reduce((sum, row) => sum + Number(row.counter_amount || 0), 0),
    credit: openRows.reduce((sum, row) => sum + Number(row.credit_amount || 0), 0),
    stations: new Set(openRows.map((row) => row.station_id)).size,
  }), [openRows])

  const postAll = async () => {
    if (!openRows.length) return
    const question = tr("ترحيل {0} قراءة ({1}) وإصدار الفواتير: فاتورة نقدية واحدة لكل محطة + فاتورة واحدة لكل زبون ذمم؟ العدادات بلا قراءة حالية تُرحَّل بكمية صفر.",
      String(openRows.length), openRows.map((row) => row.code).join("، "))
    if (!(await confirmYesNo(question))) return
    setBusy(true); setMessage(null)
    try {
      const response = await fetch("/api/fuel/readings?action=post", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: openRows.map((row) => Number(row.id)) }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(data.error || tr("تعذر التنفيذ")))
      setMessage({ type: "success", text: tr("تم الترحيل وإصدار الفواتير: {0}", (data.invoices || []).map((invoice: any) => `${invoice.vch_code} (${invoice.kind === "cash" ? tr("نقدية") : tr("ذمم")})`).join("، ") || "—") })
      notice.success()
      setSelected(null)
      await load()
    } catch (reason) { setMessage({ type: "error", text: reason instanceof Error ? reason.message : tr("تعذر التنفيذ") }); notice.failure(reason instanceof Error ? reason : tr("تعذر التنفيذ")) } finally { setBusy(false) }
  }

  const unpost = async () => {
    if (!selected) return
    const question = tr("إلغاء ترحيل القراءة {0}؟ الفواتير مشتركة مع قراءات الدفعة نفسها فتُلغى كلها وتعود قراءاتها مفتوحة. الفواتير: {1}", selected.code, (selected.invoices || []).map((invoice: any) => invoice.vch_code).join("، ") || "—")
    if (!(await confirmYesNo(question))) return
    setBusy(true); setMessage(null)
    try {
      const response = await fetch("/api/fuel/readings?action=unpost", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: selected.id }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(data.error || tr("تعذر التنفيذ")))
      setSelected(data.reading)
      setMessage({ type: "success", text: tr("تم إلغاء الترحيل وإلغاء الفواتير — القراءات المفتوحة: {0}", (data.reopened || []).filter(Boolean).join("، ") || selected.code) })
      notice.success()
      await load()
    } catch (reason) { setMessage({ type: "error", text: reason instanceof Error ? reason.message : tr("تعذر التنفيذ") }); notice.failure(reason instanceof Error ? reason : tr("تعذر التنفيذ")) } finally { setBusy(false) }
  }

  const stations = [{ id: 0, label: tr("كل المحطات") }, ...meta.stations.map((station) => ({ id: Number(station.id), label: optionLabel(station) }))]
  const num = (value: unknown, kind: "qty" | "money") => <span dir="ltr" className="font-mono">{kind === "qty" ? qty(value) : money(value)}</span>

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-3 sm:p-4">
      {notice.element}
      <VoucherListHero title={tr("الترحيل وإصدار الفواتير")} subtitle={tr("ترحيل قراءات الفترة: فاتورة نقدية واحدة لكل محطة، وفاتورة واحدة لكل زبون ذمم لكل القراءات والعدادات")}
        category={tr("نظام ادارة محطات الوقود")} icon={FileCheck2}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</button>} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5"><Label>{tr("المحطة")}</Label><SearchableSelect value={stationId || 0} options={stations} optionLabel="label" optionValue="id" onChange={(value) => setStationId(Number(value) || null)} /></div>
        <div className="space-y-1.5"><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" value={from} onChange={(event) => setFrom(event.target.value)} className="rounded-xl" /></div>
        <div className="space-y-1.5"><Label>{tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" value={to} onChange={(event) => setTo(event.target.value)} className="rounded-xl" /></div>
        <div className="space-y-1.5"><Label>{tr("الحالة")}</Label><SearchableSelect value={status} options={STATUS_OPTIONS} optionLabel="label" optionValue="id" onChange={(value) => setStatus(Number(value) || 0)} /></div>
      </div>

      {/* دفعة الترحيل: كل القراءات المفتوحة حسب الفلاتر */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          <span>{tr("قراءات مفتوحة للترحيل")}: <b>{openRows.length}</b></span>
          {openRows.length > 0 && <>
            <span>{tr("المحطات")}: <b>{openTotals.stations}</b></span>
            <span>{tr("كمية العدادات")}: <b>{num(openTotals.quantity, "qty")}</b></span>
            <span>{tr("مبلغ العدادات")}: <b>{num(openTotals.amount, "money")}</b></span>
            <span>{tr("الذمم")}: <b>{num(openTotals.credit, "money")}</b></span>
          </>}
        </div>
        {canPost && <Button onClick={() => void postAll()} disabled={busy || !openRows.length} className="bg-gradient-to-l from-teal-600 to-emerald-600">
          {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <FileCheck2 className="me-2 h-4 w-4" />}{tr("ترحيل وإصدار الفواتير")}{openRows.length ? ` (${openRows.length})` : ""}</Button>}
      </div>
      {message && <p role="alert" className={`rounded-xl px-4 py-3 text-sm font-semibold ${message.type === "error" ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-200" : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"}`}>{message.text}</p>}

      <div className="max-h-[40vh] overflow-auto rounded-2xl border bg-card shadow-sm">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="sticky top-0 z-10 bg-muted/80"><tr>{COLUMNS.map((column) => <th key={column.label} className={`whitespace-nowrap px-3 py-2.5 font-bold ${alignClass(column.align)}`}>{column.label}</th>)}</tr></thead>
          <tbody>
            {loading && !rows.length ? <tr><td colSpan={COLUMNS.length} className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
              : !rows.length ? <tr><td colSpan={COLUMNS.length} className="py-8 text-center text-muted-foreground">{tr("لا توجد قراءات")}</td></tr>
              : rows.map((row) => (
                <tr key={row.id} onClick={() => void select(row)} className={`cursor-pointer border-t transition hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 ${selected?.id === row.id ? "bg-emerald-50 dark:bg-emerald-950/30" : ""}`}>
                  <td className="px-3 py-2 font-mono font-bold">{row.code}</td>
                  <td className="px-3 py-2 text-center"><span dir="ltr" className="font-mono">{row.reading_date}</span></td>
                  <td className="px-3 py-2 text-center">{row.period}</td>
                  <td className="px-3 py-2">{row.station_name}</td>
                  <td className="px-3 py-2 text-center">{num(row.counter_quantity, "qty")}{Number(row.missing_count) > 0 && <span className="ms-1 text-xs text-amber-600" title={tr("عدادات بلا قراءة حالية — تُرحَّل بكمية صفر")}>({tr("بلا قراءة")}: {row.missing_count})</span>}</td>
                  <td className="px-3 py-2 text-center">{num(row.counter_amount, "money")}</td>
                  <td className="px-3 py-2 text-center">{num(row.credit_amount, "money")}</td>
                  <td className="px-3 py-2 text-center">{num(row.check_amount, "money")}</td>
                  <td className="px-3 py-2 text-center">{row.sales_count}</td>
                  <td className="px-3 py-2 text-center"><StatusPill status={Number(row.status)} /></td>
                  <td className="max-w-56 truncate px-3 py-2 font-mono text-xs" title={row.invoices || ""}>{row.invoices || "—"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {selected && (
        <>
          <FormSection icon={<FileCheck2 className="h-4 w-4" />} title={tr("القراءة {0} — {1}", selected.code, selected.station_name)}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <StatusPill status={Number(selected.status)} />
                <span>{tr("التاريخ")}: <b dir="ltr">{selected.reading_date}</b></span>
                <span>{tr("الفترة")}: <b>{selected.period}</b></span>
                <span>{tr("عدد المبيعات")}: <b>{selected.sales?.length || 0}</b></span>
              </div>
              {canPost && Number(selected.status) === 2 && <Button variant="outline" onClick={() => void unpost()} disabled={busy} className="border-rose-300 text-rose-700 hover:bg-rose-50">{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Undo2 className="me-2 h-4 w-4" />}{tr("إلغاء الترحيل")}</Button>}
            </div>
            {(selected.invoices || []).length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60"><tr>{[[tr("الفاتورة"), "start"], [tr("النوع"), "center"], [tr("المبلغ"), "center"], [tr("الحالة"), "center"]].map(([label, align]) => <th key={label} className={`px-2 py-2 font-bold ${alignClass(align as Align)}`}>{label}</th>)}</tr></thead>
                  <tbody>{selected.invoices.map((invoice: any) => (
                    <tr key={`${invoice.kind}-${invoice.id}`} className="border-t"><td className="px-2 py-1.5 font-mono font-bold">{invoice.vch_code}</td><td className="px-2 py-1.5 text-center">{invoice.kind === "cash" ? tr("نقدية") : tr("ذمم")}</td>
                      <td className="px-2 py-1.5 text-center">{num(invoice.amount, "money")}</td><td className="px-2 py-1.5 text-center">{Number(invoice.voucher_status) === 3 ? tr("ملغاة") : tr("معتمدة")}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </FormSection>
          <ReadingSummary summary={selected.summary} />
        </>
      )}
    </div>
  )
}
