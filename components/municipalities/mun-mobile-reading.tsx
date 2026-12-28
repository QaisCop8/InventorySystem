"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, CloudOff, CloudUpload, Gauge, Loader2, MapPin, RefreshCw, Search, SkipForward, TriangleAlert, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { arabicWordsMatch } from "@/lib/arabic-search"
import { errorText, munGet } from "@/components/municipalities/mun-shared"
import { flagText, periodLabel, ReadingStatusBadge } from "@/components/municipalities/mun-readings"

// قراءة العدادات من الجوال: القارئ يختار دورة مفتوحة فتنزل ورقتها للجهاز (تعمل بلا إنترنت)، ثم عداد بعد عداد حسب
// ترتيب القراءة. الحفظ يذهب للخادم مباشرة، وإن انقطع الاتصال يُحفظ في طابور على الجهاز ويُرسل تلقائياً عند عودته.
// أخطاء التحقق من الخادم (قراءة أقل من السابقة…) تظهر للقارئ فوراً ولا تدخل الطابور.
type Reading = Record<string, any>
type Cycle = Record<string, any>
type Queued = { id: number; cycle_id: number; current_reading: string; rollover: boolean; notes: string; export_current: string; reading_date: string; queued_at: string; error?: string }
const QUEUE_KEY = "mun-mobile-queue"
const CYCLES_KEY = "mun-mobile-cycles"
const cycleKey = (id: number) => `mun-mobile-cycle-${id}`
const today = () => new Date().toISOString().slice(0, 10)
const readJson = <T,>(key: string, fallback: T): T => { try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback } catch { return fallback } }
const writeJson = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* مساحة الجهاز ممتلئة */ } }

class OfflineError extends Error {}
async function postReading(item: Queued) {
  let response: Response
  try {
    response = await fetch("/api/municipalities", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reading", id: item.id, current_reading: item.current_reading, rollover: item.rollover, notes: item.notes, export_current: item.export_current || null, reading_date: item.reading_date, source: "mobile" }),
    })
  } catch {
    throw new OfflineError(tr("لا يوجد اتصال"))
  }
  const body = await response.json().catch(() => ({}))
  if (response.status >= 500 || response.status === 0) throw new OfflineError(body.error || tr("الخادم غير متاح"))
  if (!response.ok) throw new Error(body.error || tr("تعذر حفظ القراءة"))
  return body as Reading
}

export default function MunMobileReading() {
  const [cycles, setCycles] = useState<Cycle[]>([])
  const [cycle, setCycle] = useState<Cycle | null>(null)
  const [rows, setRows] = useState<Reading[]>([])
  const [queue, setQueue] = useState<Queued[]>([])
  const [online, setOnline] = useState(true)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState("")
  const [index, setIndex] = useState(0)
  const [onlyPending, setOnlyPending] = useState(true)
  const [search, setSearch] = useState("")
  const [form, setForm] = useState({ reading: "", rollover: false, notes: "", export_reading: "" })
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState("")
  const [warning, setWarning] = useState<null | { flags: string[]; consumption: number }>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setQueue(readJson<Queued[]>(QUEUE_KEY, []))
    setCycles(readJson<Cycle[]>(CYCLES_KEY, []))
    setOnline(navigator.onLine)
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener("online", up); window.addEventListener("offline", down)
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down) }
  }, [])
  const saveQueue = (next: Queued[]) => { setQueue(next); writeJson(QUEUE_KEY, next) }

  const loadCycles = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const body = await munGet<{ rows: Cycle[] }>("view=cycles&status=open")
      setCycles(body.rows || []); writeJson(CYCLES_KEY, body.rows || [])
    } catch (cause) { setError(navigator.onLine ? errorText(cause, tr("تعذر تحميل دورات القراءة")) : tr("لا يوجد اتصال — تُعرض الدورات المحفوظة على الجهاز")) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void loadCycles() }, [loadCycles])

  // الطابور يُطبَّق فوق الورقة المحفوظة حتى يرى القارئ ما أدخله وهو بلا اتصال
  const withQueue = useCallback((list: Reading[], pending: Queued[]) => list.map((row) => {
    const item = pending.find((entry) => entry.id === Number(row.id))
    return item ? { ...row, current_reading: item.current_reading, status: "queued", queue_error: item.error || "" } : row
  }), [])

  const openCycle = async (target: Cycle) => {
    setLoading(true); setError(""); setSaveError(""); setWarning(null)
    try {
      const body = await munGet<{ cycle: Cycle }>(`view=cycle&id=${target.id}`)
      writeJson(cycleKey(Number(target.id)), body.cycle)
      setCycle(body.cycle); setRows(withQueue(body.cycle.rows || [], readJson<Queued[]>(QUEUE_KEY, [])))
    } catch (cause) {
      const cached = readJson<Cycle | null>(cycleKey(Number(target.id)), null)
      if (!cached) { setError(errorText(cause, tr("تعذر تحميل ورقة القراءة"))); return }
      setCycle(cached); setRows(withQueue(cached.rows || [], readJson<Queued[]>(QUEUE_KEY, [])))
      setError(tr("لا يوجد اتصال — تعمل على نسخة الورقة المحفوظة على الجهاز"))
    } finally { setLoading(false); setIndex(0) }
  }

  const list = useMemo(() => rows.filter((row) => {
    if (search.trim()) return arabicWordsMatch([row.subscription_code, row.citizen_name, row.meter_serial, row.legacy_ref, row.town, row.neighbourhood].filter(Boolean).join(" "), search)
    return !onlyPending || row.status === "pending" || row.queue_error
  }), [rows, onlyPending, search])
  const current = list[Math.min(index, Math.max(0, list.length - 1))] || null

  useEffect(() => {
    if (!current) return
    setForm({ reading: current.current_reading == null ? "" : String(current.current_reading), rollover: false, notes: current.notes || "", export_reading: current.export_current == null ? "" : String(current.export_current) })
    setSaveError(current.queue_error || "")
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [current?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const advance = () => {
    setWarning(null)
    // في وضع «غير المقروء فقط» يخرج السطر المحفوظ من القائمة فيبقى المؤشر على التالي تلقائياً
    if (!onlyPending || search.trim()) setIndex((value) => Math.min(value + 1, Math.max(0, list.length - 1)))
  }

  const save = async () => {
    if (!current || !cycle) return
    if (form.reading.trim() === "" || !Number.isFinite(Number(form.reading))) { setSaveError(tr("أدخل القراءة الحالية")); return }
    const item: Queued = { id: Number(current.id), cycle_id: Number(cycle.id), current_reading: form.reading.trim(), rollover: form.rollover, notes: form.notes, export_current: form.export_reading, reading_date: today(), queued_at: new Date().toISOString() }
    setSaving(true); setSaveError(""); setWarning(null)
    try {
      const saved = await postReading(item)
      saveQueue(queue.filter((entry) => entry.id !== item.id))
      const next = rows.map((row) => (Number(row.id) === item.id ? { ...row, ...saved, notes: item.notes, queue_error: "" } : row))
      setRows(next); writeJson(cycleKey(Number(cycle.id)), { ...cycle, rows: next })
      if (saved.flags?.length) setWarning({ flags: saved.flags, consumption: Number(saved.consumption) })
      else advance()
    } catch (cause) {
      if (cause instanceof OfflineError) {
        const nextQueue = [...queue.filter((entry) => entry.id !== item.id), item]
        saveQueue(nextQueue)
        setRows(withQueue(rows, nextQueue)); setOnline(false)
        advance()
      } else {
        setSaveError(errorText(cause, tr("تعذر حفظ القراءة")))
      }
    } finally { setSaving(false) }
  }

  const sync = useCallback(async () => {
    const pending = readJson<Queued[]>(QUEUE_KEY, [])
    if (!pending.length || syncing) return
    setSyncing(true)
    const left: Queued[] = []
    let offline = false
    for (const item of pending) {
      if (offline) { left.push(item); continue }
      try { await postReading(item) } catch (cause) {
        if (cause instanceof OfflineError) { offline = true; left.push(item) }
        else left.push({ ...item, error: errorText(cause, tr("تعذر حفظ القراءة")) })
      }
    }
    saveQueue(left); setSyncing(false)
    if (!offline) setOnline(true)
    if (cycle) void openCycle(cycle)
  }, [syncing, cycle]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (online && queue.length) void sync() }, [online]) // eslint-disable-line react-hooks/exhaustive-deps

  const done = rows.filter((row) => row.status !== "pending").length
  const queueErrors = queue.filter((item) => item.error)

  const statusBar = (
    <div className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm ${online ? "bg-emerald-50 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
      {online ? <CloudUpload className="h-4 w-4" /> : <CloudOff className="h-4 w-4" />}
      <span className="flex-1">{online ? tr("متصل") : tr("بلا اتصال — القراءات تُحفظ على الجهاز")}{queue.length ? ` · ${tr("{0} قراءة بانتظار الإرسال", queue.length)}` : ""}</span>
      {queue.length > 0 && <Button size="sm" variant="outline" className="h-7" disabled={syncing} onClick={() => void sync()}>{syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : tr("إرسال")}</Button>}
    </div>
  )

  if (!cycle) {
    return (
      <div dir={appDir()} className="mx-auto grid max-w-xl gap-3 p-3">
        <div className="flex items-center gap-2"><Gauge className="h-6 w-6 text-emerald-600" /><h1 className="text-xl font-bold">{tr("قراءة العدادات")}</h1>
          <Button size="sm" variant="outline" className="ms-auto" disabled={loading} onClick={() => void loadCycles()}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button></div>
        {statusBar}
        <FormErrorMessages error={error} />
        <p className="text-sm text-slate-500">{tr("اختر دورة القراءة — تُحفظ ورقتها على الجهاز لتعمل بلا إنترنت")}</p>
        {cycles.map((row) => (
          <button key={row.id} type="button" onClick={() => void openCycle(row)} className="grid gap-1 rounded-xl border bg-white p-4 text-start shadow-sm active:bg-slate-50 dark:bg-slate-950">
            <div className="flex items-center justify-between"><strong className="text-lg">{row.service_name} · {periodLabel(row.period_year, row.period_month)}</strong>
              <span className="text-sm text-slate-500">{tr("{0} / {1}", Number(row.total) - Number(row.pending_count), row.total)}</span></div>
            <div className="flex items-center gap-1 text-sm text-slate-500"><MapPin className="h-4 w-4" />{row.town ? [row.town, row.neighbourhood].filter(Boolean).join(" — ") : tr("كل المناطق")}</div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-emerald-500" style={{ width: `${row.total ? ((Number(row.total) - Number(row.pending_count)) / Number(row.total)) * 100 : 0}%` }} /></div>
          </button>
        ))}
        {!cycles.length && !loading && <p className="rounded-xl bg-slate-50 p-4 text-center text-sm text-slate-500">{tr("لا دورات قراءة مفتوحة")}</p>}
      </div>
    )
  }

  return (
    <div dir={appDir()} className="mx-auto grid max-w-xl gap-3 p-3">
      <div className="flex items-center gap-2">
        <Button size="icon" variant="ghost" aria-label={tr("رجوع")} onClick={() => { setCycle(null); setRows([]); void loadCycles() }}><X className="h-5 w-5" /></Button>
        <div className="min-w-0 flex-1"><div className="truncate font-bold">{cycle.service_name} · {periodLabel(cycle.period_year, cycle.period_month)}</div>
          <div className="text-xs text-slate-500">{tr("{0} من {1} مقروء", done, rows.length)}</div></div>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-emerald-500" style={{ width: `${rows.length ? (done / rows.length) * 100 : 0}%` }} /></div>
      {statusBar}
      {queueErrors.length > 0 && <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{tr("{0} قراءة مرسلة رفضها الخادم — افتحها وصحّحها", queueErrors.length)}</div>}
      <FormErrorMessages error={error} />
      <div className="flex items-center gap-2">
        <div className="relative flex-1"><Search className="pointer-events-none absolute start-2 top-2.5 h-4 w-4 text-slate-400" />
          <Input value={search} onChange={(event) => { setSearch(event.target.value); setIndex(0) }} placeholder={tr("رقم الاشتراك، العداد، المواطن")} className="h-9 ps-8" /></div>
        <label className="flex items-center gap-1 whitespace-nowrap text-sm"><input type="checkbox" checked={onlyPending} onChange={(event) => { setOnlyPending(event.target.checked); setIndex(0) }} />{tr("غير المقروء")}</label>
      </div>

      {current ? (
        <div className="grid gap-3 rounded-xl border bg-white p-4 shadow-sm dark:bg-slate-950">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><div className="text-lg font-bold">{current.citizen_name}</div>
              <div className="text-sm text-slate-500" dir="ltr">{current.subscription_code}</div>
              <div className="flex items-center gap-1 text-sm text-slate-500"><MapPin className="h-4 w-4 shrink-0" />{[current.town, current.neighbourhood, current.premise_description].filter(Boolean).join(" — ")}</div></div>
            {current.status === "queued" ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800">{tr("بانتظار الإرسال")}</span> : <ReadingStatusBadge status={current.status} />}
          </div>
          <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center dark:bg-slate-900">
            <div><div className="text-xs text-slate-500">{tr("العداد")}</div><div className="font-mono font-bold" dir="ltr">{current.meter_serial}</div></div>
            <div><div className="text-xs text-slate-500">{tr("السابقة")}</div><div className="font-mono text-lg font-bold">{Number(current.prev_reading)}</div></div>
            <div><div className="text-xs text-slate-500">{tr("المعدل")}</div><div className="font-mono">{current.average_consumption == null ? "—" : Number(current.average_consumption)}</div></div>
          </div>
          <div className="grid gap-1"><Label className="text-base">{tr("القراءة الحالية")}</Label>
            <Input ref={inputRef} type="number" inputMode="decimal" dir="ltr" value={form.reading} onChange={(event) => setForm({ ...form, reading: event.target.value })}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void save() } }} className="h-14 text-center font-mono text-2xl font-bold" /></div>
          {current.is_net_metering && <div className="grid gap-1"><Label>{tr("قراءة التصدير (صافي القياس)")}</Label>
            <Input type="number" inputMode="decimal" dir="ltr" value={form.export_reading} placeholder={current.export_prev == null ? "" : String(Number(current.export_prev))} onChange={(event) => setForm({ ...form, export_reading: event.target.value })} className="h-11 text-center font-mono text-lg" /></div>}
          {form.reading !== "" && Number(form.reading) < Number(current.prev_reading) && <label className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900"><input type="checkbox" checked={form.rollover} onChange={(event) => setForm({ ...form, rollover: event.target.checked })} />{tr("القراءة أقل من السابقة — دار العداد إلى الصفر")}</label>}
          <div className="grid gap-1"><Label>{tr("ملاحظة")}</Label><Input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className="h-10" /></div>
          {saveError && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{saveError}</p>}
          {warning ? (
            <div className="grid gap-2 rounded-xl bg-amber-100 p-3 text-amber-900">
              <div className="flex items-center gap-2 font-bold"><TriangleAlert className="h-5 w-5" />{flagText(warning.flags)}</div>
              <div className="text-sm">{tr("الاستهلاك {0} — تأكد من القراءة، وصحّحها إن كانت خاطئة", warning.consumption)}</div>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" onClick={() => { setWarning(null); inputRef.current?.focus(); inputRef.current?.select() }}>{tr("تصحيح")}</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={advance}>{tr("القراءة صحيحة")}</Button>
              </div>
            </div>
          ) : (
            <Button className="h-12 bg-emerald-600 text-base hover:bg-emerald-700" disabled={saving} onClick={() => void save()}>{saving ? <Loader2 className="me-2 h-5 w-5 animate-spin" /> : null}{tr("حفظ والتالي")}</Button>
          )}
          <div className="grid grid-cols-3 gap-2">
            <Button variant="outline" disabled={index <= 0} onClick={() => setIndex(Math.max(0, index - 1))}>{appDir() === "rtl" ? <ArrowRight className="me-1 h-4 w-4" /> : <ArrowLeft className="me-1 h-4 w-4" />}{tr("السابق")}</Button>
            <span className="self-center text-center text-sm text-slate-500">{Math.min(index + 1, list.length)} / {list.length}</span>
            <Button variant="outline" disabled={index >= list.length - 1} onClick={() => setIndex(index + 1)}><SkipForward className="me-1 h-4 w-4 rtl:rotate-180" />{tr("تخطي")}</Button>
          </div>
        </div>
      ) : (
        <p className="rounded-xl bg-emerald-50 p-6 text-center font-semibold text-emerald-800">{rows.length ? tr("تمت قراءة كل العدادات في هذه الدورة") : tr("الورقة فارغة")}</p>
      )}
    </div>
  )
}
