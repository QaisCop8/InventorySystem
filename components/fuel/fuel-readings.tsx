"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CalendarClock, Edit, Gauge, Loader2, RefreshCw, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { KeyAction } from "@grapecity/wijmo.grid"
import * as wjcCore from "@grapecity/wijmo"
import DataGridView from "@/components/common/DataGridView"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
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
// القراءة (السابقة/الحالية) بحد أقصى 15 رقماً (بلا الفاصلة العشرية)
const MAX_READING_DIGITS = 15
const readingDigits = (value: unknown) => String(value ?? "").replace(/[^0-9]/g, "").length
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
  // Enter = Tab في بيانات القراءة — بعد آخر حقل ينتقل التركيز لأول خلية قابلة للتحرير في شبكة العدادات
  const gridSentinelRef = useRef<HTMLButtonElement>(null)
  const dateInputRef = useRef<HTMLInputElement>(null)
  // قراءة جديدة (زر جديد أو فتح النافذة): المؤشر على تاريخ القراءة
  const focusDate = () => { for (const delay of [60, 250]) setTimeout(() => { const input = dateInputRef.current; if (input && !input.disabled) { input.focus(); try { input.select() } catch { /* */ } } }, delay) }
  const focusGridRef = useRef<(() => void) | null>(null)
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

  // readings: قراءات حالية مقروءة من مرفق (المساعد الذكي) تُوضع على العدادات — النموذج يبقى «غير محفوظ» للمراجعة
  const prepare = async (stationId: number, date: string, base?: Partial<Reading>, readings?: Map<number, number>) => {
    setPreparing(true); setFormError("")
    try {
      const response = await fetch(`/api/fuel/readings?new=1&station_id=${stationId}&date=${date}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تحميل عدادات المحطة")))
      const data = await response.json()
      const value: Reading = { code: data.code, station_id: stationId, salesman_id: null, reading_date: date, period: data.period, from_time: "", to_time: "", note: "", ...base, lines: withCurrentDefaults(data.lines || []) }
      const filled: Reading = readings?.size ? {
        ...value,
        lines: value.lines.map((line) => {
          if (!readings.has(Number(line.counter_id))) return line
          const next = { ...line, current_reading: readings.get(Number(line.counter_id))!, rolled_over: false }
          const quantity = lineQuantity(next)
          return { ...next, quantity, amount: Math.round(quantity * next.price * 10000) / 10000 }
        }),
      } : value
      setForm((current) => (current && current.id ? current : filled))
      // الأساس بلا القراءات المقروءة ⇐ تبقى «تغييرات غير محفوظة» حتى يراجعها المستخدم ويحفظ
      if (!base?.id) initialRef.current = JSON.stringify(readings?.size ? { ...value, salesman_id: null, from_time: "", to_time: "" } : value)
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) } finally { setPreparing(false) }
  }

  const openNew = () => {
    const stationId = stationFilter || (meta.stations.length === 1 ? Number(meta.stations[0].id) : null)
    openWith({ code: "", station_id: stationId, salesman_id: null, reading_date: todayIso(), period: 1, from_time: "", to_time: "", note: "", lines: [] })
    if (stationId) void prepare(stationId, todayIso())
    focusDate()
  }
  // بريد رسائل الموظفين ⇐ معالجة ⇐ المساعد الذكي يقرأ صورة العدادات ⇐ تبويب جديد بـ fuel_reading_prefill (مرة واحدة)
  const [pendingPrefill, setPendingPrefill] = useState<any | null>(null)
  useEffect(() => {
    const stored = sessionStorage.getItem("fuel_reading_prefill")
    if (!stored) return
    const companyParam = new URLSearchParams(window.location.search).get("company")
    if (companyParam && sessionStorage.getItem("active_company_id") !== companyParam) return
    sessionStorage.removeItem("fuel_reading_prefill")
    try { setPendingPrefill(JSON.parse(stored)) } catch { /* ignore */ }
  }, [])
  useEffect(() => {
    if (!pendingPrefill || (!pendingPrefill.station_id && !meta.stations.length)) return
    const prefill = pendingPrefill
    setPendingPrefill(null)
    const stationId = Number(prefill.station_id) || (meta.stations.length === 1 ? Number(meta.stations[0].id) : null)
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(prefill.reading_date || "")) ? String(prefill.reading_date) : todayIso()
    const base = { salesman_id: Number(prefill.salesman_id) || null, reading_date: date, to_time: String(prefill.reading_time || ""), note: tr("من صورة العدادات (بريد رسائل الموظفين)") }
    openWith({ code: "", station_id: stationId, period: 1, from_time: "", lines: [], ...base })
    const readings = new Map<number, number>((prefill.lines || []).map((line: any) => [Number(line.counter_id), Number(line.current_reading)]))
    const warnUnmatched = () => { if (prefill.unmatched?.length) setFormError(tr("عدادات في الصورة لم تُطابق: {0}", prefill.unmatched.join("، "))) }
    // prepare يمسح رسالة الخطأ عند بدئه ⇐ التنبيه بعده
    if (stationId) void prepare(stationId, date, base, readings).then(warnUnmatched)
    else warnUnmatched()
  }, [pendingPrefill, meta.stations]) // eslint-disable-line react-hooks/exhaustive-deps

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
    if (!form.salesman_id) { setFormError(tr("اختر البائع / المندوب")); return }
    if (!form.lines.length) { setFormError(tr("لا توجد عدادات نشطة لهذه المحطة — عرّفها من «العدادات»")); return }
    // القراءة الحالية الفارغة تُحفظ مساوية للسابقة (كمية صفر)
    const lines = withCurrentDefaults(form.lines)
    if (lines.some((line, index) => line !== form.lines[index])) setForm({ ...form, lines })
    const tooLong = lines.find((line) => readingDigits(line.current_reading) > MAX_READING_DIGITS || readingDigits(line.previous_reading) > MAX_READING_DIGITS)
    if (tooLong) { setFormError(tr("القراءة للعداد {0} أطول من {1} رقماً", tooLong.counter_name, MAX_READING_DIGITS)); return }
    const bad = lines.find((line) => line.current_reading !== null && line.current_reading < line.previous_reading && !line.rolled_over)
    if (bad) { setFormError(tr("القراءة الحالية للعداد {0} أقل من السابقة — فعّل «قلب العداد» إن كان العداد قد بدأ من جديد", bad.counter_name)); return }
    setSaving(true); setFormError("")
    try {
      const response = await fetch("/api/fuel/readings", {
        method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, lines: lines.map(({ counter_id, previous_reading, current_reading, rolled_over, price }) => ({ counter_id, previous_reading, current_reading, rolled_over, price })) }),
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

  // حذف من داخل النافذة: السؤال داخلها (confirmYesNo يُرسم خلف نافذة Radix) — confirmed=true يتخطى السؤال
  const [pendingDelete, setPendingDelete] = useState<any | null>(null)
  const remove = async (row: any, confirmed = false) => {
    if (!confirmed && !(await confirmYesNo(tr("هل أنت متأكد من حذف القراءة {0} ومبيعاتها؟", row.code)))) return
    setPendingDelete(null)
    const response = await fetch(`/api/fuel/readings?id=${row.id}`, { method: "DELETE" })
    if (!response.ok) { const text = await errorText(response, tr("تعذر الحذف")); setError(text); notice.failure(text); return }
    notice.success()
    if (form?.id === row.id) { initialRef.current = ""; setForm(null) }
    await load()
  }

  // التنقل بين القراءات من شريط الأدوات (الأول/السابق/التالي/الأخير) بترتيب القائمة — يُسأل عن التغييرات غير المحفوظة
  // التنقل بترتيب المعرّف تصاعدياً (الأول = الأقدم، التالي = الأحدث) كسندات النظام — القائمة نفسها مرتبة من الأحدث
  // السجل الجديد بعد الأخير: السابق = آخر سجل، التالي لا شيء
  const navRows = useMemo(() => [...rows].sort((a, b) => Number(a.id) - Number(b.id)), [rows])
  const currentIndex = form?.id ? navRows.findIndex((row) => row.id === form.id) : -1
  const navigate = (direction: "first" | "previous" | "next" | "last") => {
    if (!navRows.length) return
    const last = navRows.length - 1
    const target = direction === "first" ? 0 : direction === "last" ? last
      : currentIndex < 0 ? (direction === "next" ? -1 : last)
      : Math.min(last, Math.max(0, currentIndex + (direction === "next" ? 1 : -1)))
    if (target < 0 || target === currentIndex) return
    const go = () => void openExisting(navRows[target])
    if (dirty) { setPendingClose(() => go); return }
    go()
  }
  const startNew = () => { if (dirty) { setPendingClose(() => openNew); return } openNew() }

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
        <DialogContent className="flex h-auto max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-7xl flex-col gap-0 overflow-hidden p-0" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {/* شريط الأدوات ملاصق لأعلى النافذة وزر الإغلاق فوقه في زاويته (كسند القبض — globals.css universal-dialog-close) */}
          <UniversalToolbar
            currentRecord={currentIndex >= 0 ? currentIndex + 1 : navRows.length + 1}
            totalRecords={navRows.length}
            isNewRecord={!form?.id}
            onNew={canCreate ? startNew : undefined}
            onSave={() => void save()}
            onDelete={() => { const row = rows.find((item) => item.id === form?.id); if (row) { setPendingClose(null); setPendingDelete(row) } }}
            onFirst={() => navigate("first")} onPrevious={() => navigate("previous")} onNext={() => navigate("next")} onLast={() => navigate("last")}
            isSaving={saving}
            canSave={!saving && !readOnly}
            canDelete={Boolean(form?.id) && canDelete && !posted}
            isFirstRecord={currentIndex === 0}
            isLastRecord={currentIndex < 0 || currentIndex === navRows.length - 1}
          />
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 pt-2 sm:px-4 sm:pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 px-1 text-base"><Gauge className="h-5 w-5 text-emerald-600" />{form?.id ? tr("قراءة رقم {0}", form.code) : tr("قراءة جديدة")}{form?.status && <StatusPill status={form.status} />}</DialogTitle>
          <FormErrorMessages error={formError} />
          {pendingDelete && (
            <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100">
              <span>{tr("هل أنت متأكد من حذف القراءة {0} ومبيعاتها؟", pendingDelete.code)}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setPendingDelete(null)}>{tr("رجوع")}</Button>
                <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => void remove(pendingDelete, true)}>{tr("حذف")}</Button>
              </span>
            </div>
          )}
          {form && (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1" onKeyDown={(event) => enterAsTab(event, gridSentinelRef.current)}>
              <button ref={gridSentinelRef} type="button" tabIndex={-1} aria-hidden className="sr-only" onFocus={() => focusGridRef.current?.()} />
              {posted && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{tr("القراءة مرحّلة وصدرت فواتيرها — ألغِ الترحيل من شاشة «الترحيل وإصدار الفواتير» لتعديلها")}</p>}
              <FormSection icon={<CalendarClock className="h-4 w-4" />} title={tr("بيانات القراءة")}>
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4 xl:grid-cols-6">
                  <div className="col-span-2 space-y-1.5">
                    <Label>{tr("المحطة")} <span className="text-rose-600">*</span></Label>
                    <SearchableSelect value={form.station_id || null} options={stations} optionLabel="label" optionValue="id" disabled={readOnly || Boolean(form.id)} placeholder={tr("اختر المحطة")}
                      onChange={(value) => { const stationId = Number(value) || null; setForm({ ...form, station_id: stationId, lines: [] }); if (stationId) void prepare(stationId, form.reading_date, { code: form.code }) }} />
                  </div>
                  <div className="space-y-1.5"><Label>{tr("رقم القراءة")}</Label><Input value={form.code || tr("تلقائي")} readOnly tabIndex={-1} dir="ltr" className="rounded-xl bg-muted font-mono font-bold" title={tr("يُولَّد تلقائياً")} /></div>
                  <div className="space-y-1.5"><Label>{tr("تاريخ القراءة")}</Label><Input ref={dateInputRef} type="date" dir="ltr" value={form.reading_date} disabled={readOnly} onChange={(event) => {
                    const date = event.target.value; setForm({ ...form, reading_date: date }); if (!form.id && form.station_id && date) void prepare(form.station_id, date, { code: form.code })
                  }} className="rounded-xl" /></div>
                  <div className="col-span-2 space-y-1.5"><Label>{tr("البائع / المندوب")} <span className="text-rose-600">*</span></Label><SearchableSelect value={form.salesman_id || 0} options={salesmen} optionLabel="label" optionValue="id" disabled={readOnly} onChange={(value) => setForm({ ...form, salesman_id: Number(value) || null })} /></div>
                  <div className="space-y-1.5"><Label>{tr("الفترة / الوردية")}</Label><Input type="number" min={1} dir="ltr" value={form.period} disabled={readOnly} onChange={(event) => setForm({ ...form, period: Number(event.target.value) || 1 })} className="rounded-xl" /></div>
                  <div className="space-y-1.5"><Label>{tr("من ساعة")}</Label><Input type="time" dir="ltr" value={form.from_time} disabled={readOnly} onChange={(event) => setForm({ ...form, from_time: event.target.value })} className="rounded-xl" /></div>
                  <div className="space-y-1.5"><Label>{tr("الى ساعة")}</Label><Input type="time" dir="ltr" value={form.to_time} disabled={readOnly} onChange={(event) => setForm({ ...form, to_time: event.target.value })} className="rounded-xl" /></div>
                  <div className="col-span-2 space-y-1.5 md:col-span-4 xl:col-span-3"><Label>{tr("ملاحظات")}</Label><Input value={form.note} disabled={readOnly} onChange={(event) => setForm({ ...form, note: event.target.value })} className="rounded-xl" /></div>
                </div>
              </FormSection>

              <FormSection icon={<Gauge className="h-4 w-4" />} title={tr("قراءات العدادات")} hint={tr("القراءة الحالية تبدأ مساوية للسابقة (كمية صفر) — والفارغة تُحفظ مساوية للسابقة. عند قلب العداد: الكمية = (الحد الأعلى − السابقة) + الحالية.")}>
                {preparing ? <div className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></div> : !form.lines.length ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{form.station_id ? tr("لا توجد عدادات نشطة لهذه المحطة — عرّفها من «العدادات»") : tr("اختر المحطة لتحميل عداداتها")}</p>
                ) : (
                  <>
                    <ReadingLinesGrid lines={form.lines} readOnly={readOnly} onPatch={setLine} focusRef={focusGridRef} />
                    <div className="mt-2 flex justify-end gap-6 rounded-lg bg-muted/50 px-3 py-1.5 text-sm font-bold">
                      <span>{tr("مجموع الكمية")}: <span dir="ltr" className="font-mono">{qty(totals.quantity)}</span></span>
                      <span>{tr("مجموع المبلغ")}: <span dir="ltr" className="font-mono">{money(totals.amount)}</span></span>
                    </div>
                  </>
                )}
              </FormSection>
              {form.summary && <ReadingSummary summary={form.summary} />}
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
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// شبكة قراءات العدادات (DataGridView): Enter/Tab ينتقل للخلية القابلة للتحرير التالية (السابقة في أول قراءة فقط،
// الحالية، قلب العداد عند الحاجة، السعر) ثم العداد التالي. القيم تُحفظ في النموذج عند انتهاء تحرير الخلية.
// القراءة الحالية الفارغة = السابقة (الكمية والمبلغ صفر) — عند تجهيز قراءة جديدة وعند الحفظ
function withCurrentDefaults(lines: Line[]): Line[] {
  return lines.map((line) => line.current_reading === null || line.current_reading === undefined || Number.isNaN(line.current_reading)
    ? { ...line, current_reading: Number(line.previous_reading) || 0, rolled_over: false, quantity: 0, amount: 0 }
    : line)
}
const flexOf = (grid: any): any => (grid && "control" in grid ? grid.control : grid)
function ReadingLinesGrid({ lines, readOnly, onPatch, focusRef }: { lines: Line[]; readOnly: boolean; onPatch: (index: number, patch: Partial<Line>) => void; focusRef: { current: (() => void) | null } }) {
  const gridRef = useRef<any>(null)
  const linesRef = useRef(lines)
  linesRef.current = lines
  const patchRef = useRef(onPatch)
  patchRef.current = onPatch
  const view = useMemo(() => { const v = new wjcCore.CollectionView<any>([]); try { v.refreshOnEdit = false } catch { /* */ } return v }, [])

  const editableOf = (line: Line | undefined) => {
    if (!line || readOnly) return [] as string[]
    const needsRollover = line.current_reading !== null && line.current_reading < line.previous_reading && line.max_reading > 0
    return [...(line.previous_locked ? [] : ["previous_reading"]), "current_reading", ...(needsRollover ? ["rolled_over"] : []), "price"]
  }
  const focusCell = (row: number, col: string) => {
    const grid = flexOf(gridRef.current)
    if (!grid?.rows || row < 0 || row >= grid.rows.length) return false
    try { grid.select(row, grid.columns.getColumn(col)?.index ?? 0); grid.focus() } catch { return false }
    return true
  }
  focusRef.current = () => { const first = editableOf(linesRef.current[0])[0]; if (first) focusCell(0, first) }

  useEffect(() => {
    const grid = flexOf(gridRef.current)
    if (grid?.activeEditor) return
    view.sourceCollection = lines.map((line, index) => ({
      ser: index + 1, counter: line.counter_code || line.counter_name, product_name: line.product_name,
      previous_reading: line.previous_reading, current_reading: line.current_reading, rolled_over: line.rolled_over,
      quantity: line.quantity, price: line.price, amount: line.amount,
    }))
  }, [lines, view])

  // ارتفاع الصندوق = الارتفاع الفعلي للرأس + الصفوف (ارتفاع الصف يتبع إعداد المستخدم) + شريط التمرير الأفقي إن ظهر
  const [fitHeight, setFitHeight] = useState<number | null>(null)
  useEffect(() => {
    const measure = () => {
      const grid = flexOf(gridRef.current)
      if (!grid?.rows || grid.disposed) return
      try {
        const host = grid.hostElement as HTMLElement
        const root = (host?.querySelector("[wj-part=\"root\"]") || host?.querySelector(".wj-root")) as HTMLElement | null
        const hScroll = root ? Math.max(0, root.offsetHeight - root.clientHeight) : 0
        // + صف احتياط و20px لشريط التمرير حتى لا يظهر التمرير العمودي (الذي يُظهر بدوره الأفقي)
        const rowSize = Number(grid.rows.defaultSize) || 36
        setFitHeight(Math.ceil(grid.columnHeaders.rows.getTotalSize() + grid.rows.getTotalSize() + rowSize + Math.max(hScroll, 20) + 4))
      } catch { /* */ }
    }
    const timers = [setTimeout(measure, 30), setTimeout(measure, 300)]
    window.addEventListener("resize", measure)
    return () => { timers.forEach(clearTimeout); window.removeEventListener("resize", measure) }
  }, [lines])

  const scheme = useMemo(() => ({
    name: "FuelReadingLines", showFooter: false, sortable: false, filter: false,
    columns: [
      { header: "#", name: "ser", width: 45, isReadOnly: true },
      { header: tr("العداد"), name: "counter", width: 130, isReadOnly: true },
      { header: tr("الصنف"), name: "product_name", width: "*", minWidth: 130, isReadOnly: true },
      { header: tr("القراءة السابقة"), name: "previous_reading", width: 130, dataType: wjcCore.DataType.Number, format: "n3", isReadOnly: readOnly },
      { header: tr("القراءة الحالية"), name: "current_reading", width: 130, dataType: wjcCore.DataType.Number, format: "n3", isReadOnly: readOnly },
      { header: tr("قلب العداد"), name: "rolled_over", width: 90, dataType: wjcCore.DataType.Boolean, isReadOnly: readOnly },
      { header: tr("الكمية"), name: "quantity", width: 110, dataType: wjcCore.DataType.Number, format: "n3", isReadOnly: true },
      { header: tr("السعر"), name: "price", width: 100, dataType: wjcCore.DataType.Number, isReadOnly: readOnly },
      { header: tr("المبلغ"), name: "amount", width: 120, dataType: wjcCore.DataType.Number, isReadOnly: true },
    ],
  }), [readOnly])

  // الخلايا غير المسموح بها: السابقة بعد أول قراءة، وقلب العداد حين لا تكون الحالية أقل من السابقة
  const beginningEdit = (grid: any, e: any) => {
    const col = grid?.columns?.[e.col]?.binding
    if (["previous_reading", "current_reading", "rolled_over", "price"].includes(col) && !editableOf(linesRef.current[e.row]).includes(col)) e.cancel = true
  }
  const cellEditEnded = (grid: any, e: any) => {
    if (grid?.disposed || e?.cancel) return
    const col = grid?.columns?.[e.col]?.binding
    const raw = grid.getCellData(e.row, e.col, false)
    // قيمة ملصقة أطول من 15 رقماً: تُرفض وتعود الخلية لقيمتها (إعادة ضبط السطر تعيد رسم الشبكة)
    if ((col === "current_reading" || col === "previous_reading") && readingDigits(raw) > MAX_READING_DIGITS) {
      const line = linesRef.current[e.row]
      if (line) patchRef.current(e.row, { [col]: line[col as "current_reading" | "previous_reading"] } as Partial<Line>)
      return
    }
    if (col === "current_reading") patchRef.current(e.row, { current_reading: raw === null || raw === undefined || raw === "" ? null : Number(raw) })
    else if (col === "previous_reading") patchRef.current(e.row, { previous_reading: Number(raw) || 0 })
    else if (col === "price") patchRef.current(e.row, { price: Number(raw) || 0 })
    else if (col === "rolled_over") patchRef.current(e.row, { rolled_over: raw === true })
  }
  const keyDownCapture = (grid: any, e: any) => {
    // منع كتابة أكثر من 15 رقماً في القراءة (ما لم يكن جزء من النص محدداً فيُستبدل)
    if (/^[0-9٠-٩]$/.test(e.key) && !e.ctrlKey && !e.metaKey) {
      const binding = grid?.columns?.[grid?.selection?.col]?.binding
      if (binding === "current_reading" || binding === "previous_reading") {
        const editor = grid.activeEditor as HTMLInputElement | null
        const text = editor ? editor.value : ""
        const selected = editor ? (editor.selectionEnd ?? 0) - (editor.selectionStart ?? 0) : 0
        if (editor && selected === 0 && readingDigits(text) >= MAX_READING_DIGITS) { e.preventDefault(); e.stopPropagation(); return }
      }
    }
    if (e.key !== "Enter" && e.key !== "Tab") return
    const sel = grid?.selection
    if (!sel || sel.row < 0) return
    e.preventDefault(); e.stopPropagation()
    try { grid.finishEditing() } catch { /* */ }
    const row = sel.row, col = grid.columns[sel.col]?.binding
    // بعد انتهاء التحرير قد يتغيّر «قلب العداد» المسموح — يُعاد الحساب بعد تحديث النموذج
    setTimeout(() => {
      const editable = editableOf(linesRef.current[row])
      const index = editable.indexOf(col)
      if (index >= 0 && index < editable.length - 1) { focusCell(row, editable[index + 1]); return }
      if (index < 0 && editable.length) { focusCell(row, editable[0]); return }
      const nextEditable = editableOf(linesRef.current[row + 1])
      if (nextEditable.length) focusCell(row + 1, nextEditable[0])
    }, 30)
  }

  return (
    // ارتفاع الشبكة بقدر محتواها المقاس (fitHeight)، بين 120px وحدّ الشاشة
    <div
      className="min-w-0 overflow-hidden rounded-lg border"
      style={{ height: `clamp(160px, ${fitHeight ?? 40 + (lines.length + 1) * 33}px, max(200px, calc(100dvh - 26rem)))` }}
    >
      <DataGridView
        innerRef={gridRef}
        containerStyle={{ height: "100%", minHeight: 0 }}
        style={{ height: "100%", minHeight: 0 }}
        scheme={scheme}
        dataSource={view}
        idProperty="ser"
        isReport={false}
        allowSorting={false}
        showContextMenu={false}
        dontConvertToCards
        beginningEdit={beginningEdit}
        cellEditEnded={cellEditEnded}
        onKeyDownCapture={keyDownCapture}
        keyActionEnter={KeyAction.None}
        keyActionTab={KeyAction.None}
      />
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
