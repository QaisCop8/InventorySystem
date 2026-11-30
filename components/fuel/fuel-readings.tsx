"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CalendarClock, Edit, Gauge, Loader2, RefreshCw, RotateCcw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { SearchableSelect } from "@/components/common/searchable-select"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { enterAsTab, useFuelNotice, errorText, FormSection, money, optionLabel, qty, StatusPill, todayIso, useFuelMeta } from "./fuel-shared"

// قراءات العدادات (الشامل: «القراءات»): وردية لمحطة — سطر لكل عداد نشط، السابقة من آخر قراءة للعداد (تُعدَّل في
// أول قراءة فقط)، الحالية تُدخل نهاية الوردية (يمكن حفظ القراءة بدونها لإدخال المبيعات أثناء الوردية).
type Line = {
  counter_id: number; counter_code: string; counter_name: string; product_name: string; warehouse_name?: string; max_reading: number
  previous_reading: number; previous_locked?: boolean; current_reading: number | null; rolled_over: boolean; quantity: number
  price: number; amount: number; salesman_id: number | null
}
type Reading = {
  id?: number; code: string; station_id: number | null; salesman_id: number | null; reading_date: string; period: number; from_time: string; to_time: string; note: string
  status?: number; lines: Line[]; summary?: any; sales?: any[]
}

const r3 = (value: number) => Math.round(value * 1000) / 1000
function lineQuantity(line: Line) {
  if (line.current_reading === null || Number.isNaN(line.current_reading)) return 0
  if (line.current_reading >= line.previous_reading && !line.rolled_over) return r3(line.current_reading - line.previous_reading)
  if (line.rolled_over && line.max_reading > 0) return r3(line.max_reading - line.previous_reading + line.current_reading)
  return 0
}

export default function FuelReadings() {
  const can = useTransactionPermission()
  const canCreate = can("fuel_reading", "create", true), canUpdate = can("fuel_reading", "update", true), canDelete = can("fuel_reading", "delete", true)
  const { meta } = useFuelMeta()
  const [rows, setRows] = useState<any[]>([])
  const [stationFilter, setStationFilter] = useState<number | null>(null)
  // الفترة: افتراضياً من أول الشهر الحالي حتى اليوم
  const [fromDate, setFromDate] = useState(() => `${todayIso().slice(0, 7)}-01`)
  const [toDate, setToDate] = useState(todayIso)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [form, setForm] = useState<Reading | null>(null)
  const [formError, setFormError] = useState("")
  const [saving, setSaving] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const initialRef = useRef("")
  const notice = useFuelNotice()
  // Enter = Tab في نافذة القراءة — بعد آخر حقل يُركَّز زر الحفظ
  const saveButtonRef = useRef<HTMLButtonElement>(null)
  // إغلاق بتغييرات غير محفوظة: يُسأل داخل النافذة (لا confirmYesNo — يظهر خلف نافذة Radix ولا يُضغط)
  const [pendingClose, setPendingClose] = useState<null | (() => void)>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch(`/api/fuel/readings?list=1&from=${fromDate}&to=${toDate}${stationFilter ? `&station_id=${stationFilter}` : ""}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تحميل القراءات")))
      setRows(await response.json())
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر تحميل القراءات")) } finally { setLoading(false) }
  }, [stationFilter, fromDate, toDate])
  useEffect(() => { void load() }, [load])

  const dirty = form !== null && JSON.stringify(form) !== initialRef.current
  useNavigationGuard(() => dirty, (continueNavigation) => {
    setPendingClose(() => () => { setForm(null); continueNavigation() })
  })
  const openWith = (value: Reading) => { initialRef.current = JSON.stringify(value); setFormError(""); setForm(value) }

  const prepare = async (stationId: number, date: string, base?: Partial<Reading>) => {
    setPreparing(true); setFormError("")
    try {
      const response = await fetch(`/api/fuel/readings?new=1&station_id=${stationId}&date=${date}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تحميل عدادات المحطة")))
      const data = await response.json()
      const value: Reading = { code: data.code, station_id: stationId, salesman_id: null, reading_date: date, period: data.period, from_time: "", to_time: "", note: "", ...base, lines: data.lines }
      setForm((current) => (current && current.id ? current : value))
      if (!base?.id) initialRef.current = JSON.stringify(value)
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) } finally { setPreparing(false) }
  }

  const openNew = () => {
    const stationId = stationFilter || (meta.stations.length === 1 ? Number(meta.stations[0].id) : null)
    openWith({ code: "", station_id: stationId, salesman_id: null, reading_date: todayIso(), period: 1, from_time: "", to_time: "", note: "", lines: [] })
    if (stationId) void prepare(stationId, todayIso())
  }
  const openExisting = async (row: any) => {
    const response = await fetch(`/api/fuel/readings?id=${row.id}`, { cache: "no-store" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر تحميل القراءة"))); return }
    const data = await response.json()
    openWith({
      id: data.id, code: data.code, station_id: Number(data.station_id), salesman_id: Number(data.salesman_id || data.lines?.find((line: any) => line.salesman_id)?.salesman_id) || null, reading_date: data.reading_date, period: Number(data.period), from_time: data.from_time || "",
      to_time: data.to_time || "", note: data.note || "", status: Number(data.status), summary: data.summary, sales: data.sales,
      lines: data.lines.map((line: any) => ({ ...line, previous_locked: true, rolled_over: line.rolled_over === true, salesman_id: line.salesman_id ? Number(line.salesman_id) : null })),
    })
  }
  const close = () => {
    if (dirty) { setPendingClose(() => () => setForm(null)); return }
    setPendingClose(null)
    setForm(null)
  }

  const setLine = (index: number, patch: Partial<Line>) => setForm((current) => {
    if (!current) return current
    const lines = current.lines.map((line, i) => {
      if (i !== index) return line
      const next = { ...line, ...patch }
      if (next.current_reading !== null && next.current_reading >= next.previous_reading) next.rolled_over = false
      const quantity = lineQuantity(next)
      return { ...next, quantity, amount: Math.round(quantity * next.price * 10000) / 10000 }
    })
    return { ...current, lines }
  })

  const totals = useMemo(() => ({
    quantity: (form?.lines || []).reduce((sum, line) => sum + line.quantity, 0),
    amount: (form?.lines || []).reduce((sum, line) => sum + line.amount, 0),
  }), [form])

  const save = async () => {
    if (!form?.station_id) { setFormError(tr("اختر المحطة")); return }
    const bad = form.lines.find((line) => line.current_reading !== null && line.current_reading < line.previous_reading && !line.rolled_over)
    if (bad) { setFormError(tr("القراءة الحالية للعداد {0} أقل من السابقة — فعّل «قلب العداد» إن كان العداد قد بدأ من جديد", bad.counter_name)); return }
    setSaving(true); setFormError("")
    try {
      const response = await fetch("/api/fuel/readings", {
        method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, lines: form.lines.map(({ counter_id, previous_reading, current_reading, rolled_over, price }) => ({ counter_id, previous_reading, current_reading, rolled_over, price })) }),
      })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ القراءة")))
      const data = await response.json()
      const value: Reading = {
        id: data.id, code: data.code, station_id: Number(data.station_id), salesman_id: Number(data.salesman_id || data.lines?.find((line: any) => line.salesman_id)?.salesman_id) || null, reading_date: data.reading_date, period: Number(data.period), from_time: data.from_time || "",
        to_time: data.to_time || "", note: data.note || "", status: Number(data.status), summary: data.summary, sales: data.sales,
        lines: data.lines.map((line: any) => ({ ...line, previous_locked: true, rolled_over: line.rolled_over === true, salesman_id: line.salesman_id ? Number(line.salesman_id) : null })),
      }
      openWith(value)
      notice.success()
      await load()
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر حفظ القراءة")); notice.failure(reason instanceof Error ? reason : tr("تعذر حفظ القراءة")) } finally { setSaving(false) }
  }

  const remove = async (row: any) => {
    if (!(await confirmYesNo(tr("هل أنت متأكد من حذف القراءة {0} ومبيعاتها؟", row.code)))) return
    const response = await fetch(`/api/fuel/readings?id=${row.id}`, { method: "DELETE" })
    if (!response.ok) { const text = await errorText(response, tr("تعذر الحذف")); setError(text); notice.failure(text); return }
    notice.success()
    await load()
  }

  const posted = form?.status === 2
  const readOnly = posted || (form?.id ? !canUpdate : !canCreate)
  const stations = meta.stations.filter((station) => station.is_active !== false).map((station) => ({ id: Number(station.id), label: optionLabel(station) }))
  const salesmen = [{ id: 0, label: tr("— بلا —") }, ...meta.salesmen.map((salesman) => ({ id: Number(salesman.id), label: optionLabel(salesman) }))]

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-4 p-3 sm:p-4">
      {notice.element}
      <VoucherListHero title={tr("قراءات العدادات")} subtitle={tr("قراءة عدادات المحطة لكل وردية: السابقة تلقائياً من آخر قراءة، والكمية = الحالية − السابقة (أو قلب العداد)")}
        category={tr("نظام ادارة محطات الوقود")} icon={Gauge} addLabel={tr("قراءة جديدة")} onNew={canCreate ? openNew : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</button>} />

      <div className="flex flex-wrap items-end gap-3">
        <div className="w-72 space-y-1.5">
          <Label>{tr("المحطة")}</Label>
          <SearchableSelect value={stationFilter || 0} options={[{ id: 0, label: tr("كل المحطات") }, ...stations]} optionLabel="label" optionValue="id" onChange={(value) => setStationFilter(Number(value) || null)} />
        </div>
        <div className="w-44 space-y-1.5"><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="rounded-xl" /></div>
        <div className="w-44 space-y-1.5"><Label>{tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" value={toDate} onChange={(event) => setToDate(event.target.value)} className="rounded-xl" /></div>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}

      <div className="min-h-0 flex-1 overflow-auto rounded-2xl border bg-card shadow-sm">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
            <tr>{[tr("رقم القراءة"), tr("التاريخ"), tr("الفترة"), tr("المحطة"), tr("من - الى"), tr("كمية العدادات"), tr("مبلغ العدادات"), tr("الذمم"), tr("فحص عداد"), tr("المبيعات"), tr("الحالة"), tr("الفواتير"), ""].map((label, index) => <th key={index} className={`whitespace-nowrap px-3 py-2.5 font-bold ${[0, 3, 11, 12].includes(index) ? "text-start" : "text-center"}`}>{label}</th>)}</tr>
          </thead>
          <tbody>
            {loading && !rows.length ? (
              <tr><td colSpan={13} className="py-10 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
            ) : !rows.length ? (
              <tr><td colSpan={13} className="py-10 text-center text-muted-foreground">{tr("لا توجد قراءات")}</td></tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="border-t transition hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20" onDoubleClick={() => void openExisting(row)}>
                <td className="px-3 py-2 font-mono font-bold">{row.code}</td>
                <td className="px-3 py-2 font-mono text-center"><span dir="ltr">{row.reading_date}</span></td>
                <td className="px-3 py-2 text-center">{row.period}</td>
                <td className="px-3 py-2">{row.station_name}</td>
                <td className="px-3 py-2 font-mono text-xs text-center"><span dir="ltr">{row.from_time || "—"} → {row.to_time || "—"}</span></td>
                <td className="px-3 py-2 font-mono text-center"><span dir="ltr">{qty(row.counter_quantity)}{Number(row.missing_count) > 0 && <span className="ms-1 text-amber-600" title={tr("عدادات بلا قراءة حالية")}>⚠ {row.missing_count}</span>}</span></td>
                <td className="px-3 py-2 font-mono text-center"><span dir="ltr">{money(row.counter_amount)}</span></td>
                <td className="px-3 py-2 font-mono text-center"><span dir="ltr">{money(row.credit_amount)}</span></td>
                <td className="px-3 py-2 font-mono text-center"><span dir="ltr">{money(row.check_amount)}</span></td>
                <td className="px-3 py-2 text-center">{row.sales_count}</td>
                <td className="px-3 py-2 text-center"><StatusPill status={Number(row.status)} /></td>
                <td className="max-w-48 truncate px-3 py-2 font-mono text-xs" title={row.invoices || ""}>{row.invoices || "—"}</td>
                <td className="px-3 py-2">
                  <div className="flex justify-end gap-1">
                    <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => void openExisting(row)} title={tr("فتح")}><Edit className="h-4 w-4" /></Button>
                    {canDelete && Number(row.status) === 1 && <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" onClick={() => void remove(row)} title={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={form !== null} onOpenChange={(open) => { if (!open) close() }}>
        {/* نافذة وسطية كبيرة (النسخة المضمّنة inline ظهرت فارغة) — لا تُغلق بالضغط خارجها */}
        <DialogContent className="flex max-h-[calc(100vh-7rem)] w-[calc(100vw-2rem)] max-w-7xl flex-col gap-3 overflow-hidden" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2"><Gauge className="h-5 w-5 text-emerald-600" />{form?.id ? tr("قراءة رقم {0}", form.code) : tr("قراءة جديدة")}{form?.status && <StatusPill status={form.status} />}</DialogTitle>
          </DialogHeader>
          {form && (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1" onKeyDown={(event) => enterAsTab(event, saveButtonRef.current)}>
              {posted && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{tr("القراءة مرحّلة وصدرت فواتيرها — ألغِ الترحيل من شاشة «الترحيل وإصدار الفواتير» لتعديلها")}</p>}
              <FormSection icon={<CalendarClock className="h-4 w-4" />} title={tr("بيانات القراءة")}>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <div className="col-span-2 space-y-1.5">
                    <Label>{tr("المحطة")} <span className="text-rose-600">*</span></Label>
                    <SearchableSelect value={form.station_id || null} options={stations} optionLabel="label" optionValue="id" disabled={readOnly || Boolean(form.id)} placeholder={tr("اختر المحطة")}
                      onChange={(value) => { const stationId = Number(value) || null; setForm({ ...form, station_id: stationId, lines: [] }); if (stationId) void prepare(stationId, form.reading_date, { code: form.code }) }} />
                  </div>
                  <div className="space-y-1.5"><Label>{tr("رقم القراءة")}</Label><Input value={form.code || tr("تلقائي")} readOnly tabIndex={-1} dir="ltr" className="rounded-xl bg-muted font-mono font-bold" title={tr("يُولَّد تلقائياً")} /></div>
                  <div className="space-y-1.5"><Label>{tr("تاريخ القراءة")}</Label><Input type="date" dir="ltr" value={form.reading_date} disabled={readOnly} onChange={(event) => {
                    const date = event.target.value; setForm({ ...form, reading_date: date }); if (!form.id && form.station_id && date) void prepare(form.station_id, date, { code: form.code })
                  }} className="rounded-xl" /></div>
                  <div className="col-span-2 space-y-1.5"><Label>{tr("البائع / المندوب")}</Label><SearchableSelect value={form.salesman_id || 0} options={salesmen} optionLabel="label" optionValue="id" disabled={readOnly} onChange={(value) => setForm({ ...form, salesman_id: Number(value) || null })} /></div>
                  <div className="space-y-1.5"><Label>{tr("الفترة / الوردية")}</Label><Input type="number" min={1} dir="ltr" value={form.period} disabled={readOnly} onChange={(event) => setForm({ ...form, period: Number(event.target.value) || 1 })} className="rounded-xl" /></div>
                  <div className="space-y-1.5"><Label>{tr("من ساعة")}</Label><Input type="time" dir="ltr" value={form.from_time} disabled={readOnly} onChange={(event) => setForm({ ...form, from_time: event.target.value })} className="rounded-xl" /></div>
                  <div className="space-y-1.5"><Label>{tr("الى ساعة")}</Label><Input type="time" dir="ltr" value={form.to_time} disabled={readOnly} onChange={(event) => setForm({ ...form, to_time: event.target.value })} className="rounded-xl" /></div>
                  <div className="col-span-2 space-y-1.5 md:col-span-4"><Label>{tr("ملاحظات")}</Label><Input value={form.note} disabled={readOnly} onChange={(event) => setForm({ ...form, note: event.target.value })} className="rounded-xl" /></div>
                </div>
              </FormSection>

              <FormSection icon={<Gauge className="h-4 w-4" />} title={tr("قراءات العدادات")} hint={tr("القراءة الحالية فارغة = لم تُقرأ بعد (يمكن حفظ القراءة وإدخال المبيعات أثناء الوردية). عند قلب العداد: الكمية = (الحد الأعلى − السابقة) + الحالية.")}>
                {preparing ? <div className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></div> : !form.lines.length ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{form.station_id ? tr("لا توجد عدادات نشطة لهذه المحطة — عرّفها من «العدادات»") : tr("اختر المحطة لتحميل عداداتها")}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] table-fixed text-sm">
                      <colgroup>{["22%", "18%", "13%", "13%", "7%", "9%", "9%", "9%"].map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
                      <thead className="bg-muted/60"><tr>{[tr("العداد"), tr("الصنف"), tr("القراءة السابقة"), tr("القراءة الحالية"), tr("قلب العداد"), tr("الكمية"), tr("السعر"), tr("المبلغ")].map((label, index) => <th key={label} className={`whitespace-nowrap px-2 py-2 font-bold ${index < 4 ? "text-start" : "text-center"}`}>{label}</th>)}</tr></thead>
                      <tbody>
                        {form.lines.map((line, index) => {
                          const needsRollover = line.current_reading !== null && line.current_reading < line.previous_reading
                          return (
                            <tr key={line.counter_id} className="border-t">
                              <td className="truncate px-2 py-1.5" title={`${line.counter_code} ${line.counter_name}`}><span className="font-mono text-xs text-muted-foreground">{line.counter_code}</span> {line.counter_name}</td>
                              <td className="truncate px-2 py-1.5" title={line.product_name}>{line.product_name}</td>
                              <td className="px-2 py-1.5"><Input type="number" step="any" dir="ltr" className="h-9 w-full rounded-lg font-mono" value={line.previous_reading} disabled={readOnly || line.previous_locked}
                                title={line.previous_locked ? tr("من آخر قراءة للعداد") : tr("أول قراءة للعداد — يمكن تعديل السابقة")} onChange={(event) => setLine(index, { previous_reading: Number(event.target.value) || 0 })} /></td>
                              <td className="px-2 py-1.5"><Input type="number" step="any" dir="ltr" className={`h-9 w-full rounded-lg font-mono ${needsRollover && !line.rolled_over ? "border-rose-400" : ""}`} value={line.current_reading ?? ""} disabled={readOnly}
                                onChange={(event) => setLine(index, { current_reading: event.target.value === "" ? null : Number(event.target.value) })} /></td>
                              <td className="px-2 py-1.5 text-center">
                                {needsRollover ? <label className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700"><Checkbox checked={line.rolled_over} disabled={readOnly || !(line.max_reading > 0)}
                                  title={tr("قلب العداد: العداد وصل حده الأعلى وبدأ من الصفر")} onCheckedChange={(checked) => setLine(index, { rolled_over: checked === true })} /><RotateCcw className="h-3.5 w-3.5" /></label> : <span className="text-muted-foreground">—</span>}
                              </td>
                              <td className="px-2 py-1.5 font-mono font-bold text-center"><span dir="ltr">{qty(line.quantity)}</span></td>
                              <td className="px-2 py-1.5"><Input type="number" step="any" dir="ltr" className="h-9 w-full rounded-lg font-mono" value={line.price} disabled={readOnly} onChange={(event) => setLine(index, { price: Number(event.target.value) || 0 })} /></td>
                              <td className="px-2 py-1.5 font-mono text-center"><span dir="ltr">{money(line.amount)}</span></td>
                            </tr>
                          )
                        })}
                      </tbody>
                      <tfoot><tr className="border-t-2 bg-muted/40 font-bold"><td colSpan={5} className="px-2 py-2">{tr("المجموع")}</td><td className="px-2 py-2 font-mono text-center"><span dir="ltr">{qty(totals.quantity)}</span></td><td /><td className="px-2 py-2 font-mono text-center"><span dir="ltr">{money(totals.amount)}</span></td></tr></tfoot>
                    </table>
                  </div>
                )}
              </FormSection>
              {form.summary && <ReadingSummary summary={form.summary} />}
              {formError && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{formError}</p>}
            </div>
          )}
          {pendingClose && (
            <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              <span>{tr("توجد تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟")}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setPendingClose(null)}>{tr("رجوع")}</Button>
                <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => { const action = pendingClose; setPendingClose(null); action() }}>{tr("إغلاق دون حفظ")}</Button>
              </span>
            </div>
          )}
          <DialogFooter className="shrink-0 gap-2 border-t pt-3">
            <Button variant="outline" onClick={() => close()}>{tr("إغلاق")}</Button>
            {!readOnly && <Button ref={saveButtonRef} onClick={() => void save()} disabled={saving || !form?.lines.length} className="bg-gradient-to-l from-teal-600 to-emerald-600">{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{tr("حفظ")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** ملخص القراءة لكل عداد (يُستخدم في شاشة القراءات والترحيل) */
export function ReadingSummary({ summary }: { summary: any }) {
  const rows: any[] = summary?.counters || []
  if (!rows.length) return null
  return (
    <FormSection icon={<Gauge className="h-4 w-4" />} title={tr("ملخص القراءة")} hint={tr("الصافي النقدي = الكوبونات النقدية + (كمية العداد − الذمم − النقدي − فحص العداد) × السعر")}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-muted/60"><tr>{[tr("العداد"), tr("الصنف"), tr("كمية العداد"), tr("ذمم"), tr("نقدي (كوبونات)"), tr("فحص عداد"), tr("الباقي النقدي"), tr("مبلغ الذمم"), tr("الصافي النقدي")].map((label, index) => <th key={label} className={`whitespace-nowrap px-2 py-2 font-bold ${index < 2 ? "text-start" : "text-center"}`}>{label}</th>)}</tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.counter_id} className={`border-t ${row.remaining_quantity < -0.0005 ? "bg-rose-50 dark:bg-rose-950/30" : ""}`}>
                <td className="px-2 py-1.5">{row.counter_name}</td><td className="px-2 py-1.5">{row.product_name}</td>
                <td className="px-2 py-1.5 font-mono text-center"><span dir="ltr">{qty(row.counter_quantity)}</span></td><td className="px-2 py-1.5 font-mono text-center"><span dir="ltr">{qty(row.credit_quantity)}</span></td>
                <td className="px-2 py-1.5 font-mono text-center"><span dir="ltr">{qty(row.cash_quantity)}</span></td><td className="px-2 py-1.5 font-mono text-center"><span dir="ltr">{qty(row.check_quantity)}</span></td>
                <td className={`px-2 py-1.5 text-center font-mono font-bold ${row.remaining_quantity < -0.0005 ? "text-rose-700" : ""}`}><span dir="ltr">{qty(row.remaining_quantity)}</span></td>
                <td className="px-2 py-1.5 font-mono text-center"><span dir="ltr">{money(row.credit_amount)}</span></td><td className="px-2 py-1.5 font-mono font-bold text-center"><span dir="ltr">{money(row.net_cash)}</span></td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="border-t-2 bg-muted/40 font-bold">
            <td colSpan={2} className="px-2 py-2">{tr("المجموع")}{summary.totals?.outside_count ? ` (${tr("خارج العداد")}: ${summary.totals.outside_count})` : ""}</td>
            <td className="px-2 py-2 font-mono text-center"><span dir="ltr">{qty(summary.totals?.counter_quantity)}</span></td><td colSpan={4} />
            <td className="px-2 py-2 font-mono text-center"><span dir="ltr">{money(summary.totals?.credit_amount)}</span></td><td className="px-2 py-2 font-mono text-center"><span dir="ltr">{money(summary.totals?.net_cash)}</span></td>
          </tr></tfoot>
        </table>
      </div>
    </FormSection>
  )
}
