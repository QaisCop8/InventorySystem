"use client"

import { tr, appDir, translateText } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  BookCheck, CheckCheck, Download, Eraser, FileSpreadsheet, Gauge, Loader2, Lock, LockOpen, RefreshCw, Save, Search, Settings2, Sparkles, Trash2, Upload, Wand2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { arabicWordsMatch } from "@/lib/arabic-search"
import { READING_FLAG_LABEL, READING_STATUS_LABEL, type ReadingFlag, type ReadingStatus } from "@/lib/municipality-calc"
import { errorText, MUN_DIALOG_CLASS, MUN_SMALL_DIALOG_CLASS, munDelete, munGet, munPost, SELECT_CLASS, useMunSetup } from "@/components/municipalities/mun-shared"

// قراءات العدادات (lib/municipality-readings.ts): دورة قراءة لكل خدمة وشهر (ومنطقة اختيارياً) تولّد ورقة القراءة،
// ثم إدخال سريع بلوحة المفاتيح (Enter يحفظ وينتقل للتالي)، مع تعليم القراءات المشكوك فيها للمراجعة والاعتماد،
// وتقدير غير المقروء بالمعدل، واستيراد القراءات من Excel، وإغلاق الدورة تمهيداً للفوترة (المرحلة C).
type Cycle = Record<string, any>
type Reading = Record<string, any>
type SheetFilter = "all" | "pending" | "review" | "estimated" | "read"
const str = (value: unknown) => (value == null ? "" : String(value))
const PAGE = 300
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
export const periodLabel = (year: unknown, month: unknown) => `${String(month).padStart(2, "0")}/${year}`
const READING_STATUS_CLASS: Record<string, string> = {
  pending: "bg-slate-100 text-slate-600", read: "bg-emerald-100 text-emerald-800", estimated: "bg-amber-100 text-amber-800",
}
export function ReadingStatusBadge({ status }: { status: string }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${READING_STATUS_CLASS[status] || READING_STATUS_CLASS.pending}`}>{tr(READING_STATUS_LABEL[status as ReadingStatus] || status)}</span>
}
export const flagText = (flags: unknown) => (Array.isArray(flags) ? flags : []).map((flag) => tr(READING_FLAG_LABEL[flag as ReadingFlag] || String(flag))).join("، ")

export default function MunReadings() {
  const { setup, setupError } = useMunSetup()
  const meteredServices = setup.services.filter((service) => service.kind === "metered")
  const [cycles, setCycles] = useState<Cycle[]>([])
  const [filters, setFilters] = useState({ service_id: "", year: String(new Date().getFullYear()), status: "" })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [newCycle, setNewCycle] = useState<null | Record<string, string>>(null)
  const [settings, setSettings] = useState<null | Record<string, string>>(null)
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState("")
  const [sheetId, setSheetId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ view: "cycles", ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)) })
      setCycles((await munGet<{ rows: Cycle[] }>(query.toString())).rows || [])
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل دورات القراءة"))) } finally { setLoading(false) }
  }, [filters])
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const openNewCycle = () => {
    const now = new Date()
    const service = meteredServices[0]
    setDialogError("")
    setNewCycle({ service_id: str(service?.id ?? ""), period_year: String(now.getFullYear()), period_month: String(now.getMonth() + 1), zone_id: "", months: str(service?.billing_months || 1), reading_date: "", notes: "" })
  }
  const createCycle = async () => {
    if (!newCycle) return
    setBusy(true); setDialogError("")
    try {
      const body = await munPost<{ id: number; added: number }>({ action: "cycle", ...newCycle })
      setNewCycle(null); setNotice(tr("تم إنشاء دورة القراءة — {0} عداد في الورقة", body.added)); void load(); setSheetId(body.id)
    } catch (cause) { setDialogError(errorText(cause, tr("تعذر إنشاء دورة القراءة"))) } finally { setBusy(false) }
  }
  const openSettings = async () => {
    setDialogError("")
    try {
      const body = await munGet<{ settings: Record<string, number> }>("view=reading-settings")
      setSettings(Object.fromEntries(Object.entries(body.settings).map(([key, value]) => [key, String(value)])))
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل الإعدادات"))) }
  }
  const saveSettings = async () => {
    if (!settings) return
    setBusy(true); setDialogError("")
    try { await munPost({ action: "reading_settings", ...settings }); setSettings(null); setNotice(tr("تم حفظ إعدادات القراءات")) }
    catch (cause) { setDialogError(errorText(cause, tr("تعذر حفظ الإعدادات"))) } finally { setBusy(false) }
  }

  const stats = useMemo(() => [
    { label: tr("دورات مفتوحة"), value: String(cycles.filter((row) => row.status === "open").length) },
    { label: tr("عدادات غير مقروءة"), value: String(cycles.reduce((sum, row) => sum + Number(row.pending_count || 0), 0)) },
    { label: tr("قراءات تحتاج مراجعة"), value: String(cycles.reduce((sum, row) => sum + Number(row.review_count || 0), 0)) },
    { label: tr("قراءات تقديرية"), value: String(cycles.reduce((sum, row) => sum + Number(row.estimated_count || 0), 0)) },
  ], [cycles])

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("قراءات العدادات")} icon={Gauge} category={tr("البلديات")}
        subtitle={tr("دورة قراءة لكل خدمة وشهر: ورقة القراءة، تدقيق القراءات الشاذة، التقدير، ثم الإغلاق للفوترة")}
        addLabel={tr("دورة قراءة جديدة")} onNew={openNewCycle}
        actions={<>
          <Button variant="outline" onClick={() => void openSettings()}><Settings2 className="me-2 h-4 w-4" />{tr("إعدادات التدقيق")}</Button>
          <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>
        </>} />
      <FormErrorMessages error={error || setupError} />
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <VoucherStats stats={stats} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,170px),1fr))] items-end gap-2 rounded-2xl border bg-white p-3 dark:bg-slate-950">
        <div className="grid gap-1"><Label>{tr("الخدمة")}</Label>
          <select value={filters.service_id} onChange={(event) => setFilters({ ...filters, service_id: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{meteredServices.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
          </select></div>
        <div className="grid gap-1"><Label>{tr("السنة")}</Label><Input type="number" dir="ltr" value={filters.year} onChange={(event) => setFilters({ ...filters, year: event.target.value })} className="h-9" /></div>
        <div className="grid gap-1"><Label>{tr("الحالة")}</Label>
          <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option><option value="open">{tr("مفتوحة")}</option><option value="closed">{tr("مغلقة")}</option>
          </select></div>
        <Button data-report-apply className="h-9" onClick={() => void load()} disabled={loading}><Search className="me-2 h-4 w-4" />{tr("بحث")}</Button>
      </div>
      <ReportGrid rows={cycles} exportFileName={tr("دورات القراءة")} emptyText={tr("لا دورات قراءة — اضغط «دورة قراءة جديدة»")}
        onRowDoubleClick={(row: Cycle) => setSheetId(Number(row.id))} onRowEnter={(row: Cycle) => setSheetId(Number(row.id))}
        columns={[
          { key: "period", label: tr("الفترة"), width: 90, value: (row: Cycle) => periodLabel(row.period_year, row.period_month) },
          { key: "service_name", label: tr("الخدمة"), width: 100 },
          { key: "town", label: tr("المنطقة"), width: "*", minWidth: 150, value: (row: Cycle) => (row.town ? [row.town, row.neighbourhood].filter(Boolean).join(" — ") : tr("كل المناطق")) },
          { key: "months", label: tr("الأشهر"), type: "number", width: 70 },
          { key: "reading_date", label: tr("تاريخ القراءة"), width: 110, value: (row: Cycle) => str(row.reading_date).slice(0, 10) },
          { key: "status", label: tr("الحالة"), width: 90, value: (row: Cycle) => (row.status === "open" ? tr("مفتوحة") : tr("مغلقة")) },
          { key: "total", label: tr("العدادات"), type: "number", width: 90 },
          { key: "read_count", label: tr("مقروء"), type: "number", width: 80 },
          { key: "estimated_count", label: tr("تقديري"), type: "number", width: 80 },
          { key: "pending_count", label: tr("غير مقروء"), type: "number", width: 90 },
          { key: "review_count", label: tr("للمراجعة"), type: "number", width: 90 },
          { key: "consumption", label: tr("الاستهلاك"), type: "number", width: 110 },
        ]} />

      <Dialog open={Boolean(newCycle)} onOpenChange={(value) => { if (!value) setNewCycle(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogTitle className="flex items-center gap-2 font-bold"><Gauge className="h-5 w-5 text-emerald-600" />{tr("دورة قراءة جديدة")}</DialogTitle>
          <FormErrorMessages error={dialogError} />
          {newCycle && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,170px),1fr))] gap-3">
            <div className="grid gap-1"><Label>{tr("الخدمة")} *</Label>
              <select value={newCycle.service_id} onChange={(event) => {
                const service = meteredServices.find((row) => String(row.id) === event.target.value)
                setNewCycle({ ...newCycle, service_id: event.target.value, months: str(service?.billing_months || newCycle.months) })
              }} className={SELECT_CLASS}>
                {!newCycle.service_id && <option value="">{meteredServices.length ? tr("اختر الخدمة") : tr("لا خدمات بعداد — عرّفها في إعدادات البلديات")}</option>}
                {meteredServices.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
              </select></div>
            <div className="grid gap-1"><Label>{tr("السنة")} *</Label><Input type="number" dir="ltr" value={newCycle.period_year} onChange={(event) => setNewCycle({ ...newCycle, period_year: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("الشهر")} *</Label>
              <select value={newCycle.period_month} onChange={(event) => setNewCycle({ ...newCycle, period_month: event.target.value })} className={SELECT_CLASS}>
                {MONTHS.map((month) => <option key={month} value={month}>{month}</option>)}
              </select></div>
            <div className="grid gap-1"><Label>{tr("المنطقة")}</Label>
              <select value={newCycle.zone_id} onChange={(event) => setNewCycle({ ...newCycle, zone_id: event.target.value })} className={SELECT_CLASS}>
                <option value="">{tr("كل المناطق")}</option>
                {setup.zones.map((zone) => <option key={zone.id} value={zone.id}>{[zone.town, zone.neighbourhood].filter(Boolean).join(" — ")}</option>)}
              </select></div>
            <div className="grid gap-1"><Label>{tr("أشهر الدورة")}</Label><Input type="number" dir="ltr" value={newCycle.months} onChange={(event) => setNewCycle({ ...newCycle, months: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("تاريخ القراءة")}</Label><Input type="date" value={newCycle.reading_date} onChange={(event) => setNewCycle({ ...newCycle, reading_date: event.target.value })} className="h-9" /></div>
            <div className="col-span-full grid gap-1"><Label>{tr("ملاحظات")}</Label><Input value={newCycle.notes} onChange={(event) => setNewCycle({ ...newCycle, notes: event.target.value })} className="h-9" /></div>
            <p className="col-span-full text-xs text-slate-500">{tr("تُضاف للورقة كل الاشتراكات الموصولة والمفصولة بعداد مركّب (عدا الدفع المسبق)، مرتبة حسب ترتيب القراءة. تاريخ القراءة الفارغ = آخر يوم في الشهر")}</p>
          </div>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setNewCycle(null)}>{tr("إلغاء")}</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={() => void createCycle()}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("إنشاء الورقة")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(settings)} onOpenChange={(value) => { if (!value) setSettings(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogTitle className="flex items-center gap-2 font-bold"><Settings2 className="h-5 w-5 text-emerald-600" />{tr("إعدادات تدقيق القراءات")}</DialogTitle>
          <FormErrorMessages error={dialogError} />
          {settings && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,170px),1fr))] gap-3">
            <div className="grid gap-1"><Label>{tr("أعلى من المعدل إذا تجاوز (%)")}</Label><Input type="number" dir="ltr" value={settings.high_pct} onChange={(event) => setSettings({ ...settings, high_pct: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("أقل من المعدل إذا نزل عن (%)")}</Label><Input type="number" dir="ltr" value={settings.low_pct} onChange={(event) => setSettings({ ...settings, low_pct: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("عدد القراءات لحساب المعدل")}</Label><Input type="number" dir="ltr" value={settings.average_readings} onChange={(event) => setSettings({ ...settings, average_readings: event.target.value })} className="h-9" /></div>
            <p className="col-span-full text-xs text-slate-500">{tr("المعدل = متوسط الاستهلاك الشهري لآخر القراءات الفعلية للاشتراك، ويُستعمل للتدقيق وللتقدير")}</p>
          </div>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setSettings(null)}>{tr("إلغاء")}</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={() => void saveSettings()}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {sheetId != null && <ReadingSheet cycleId={sheetId} onClose={() => { setSheetId(null); void load() }} onDeleted={() => { setSheetId(null); setNotice(tr("تم حذف دورة القراءة")); void load() }} />}
    </div>
  )
}

function ReadingSheet({ cycleId, onClose, onDeleted }: { cycleId: number; onClose: () => void; onDeleted: () => void }) {
  const [cycle, setCycle] = useState<Cycle | null>(null)
  const [rows, setRows] = useState<Reading[]>([])
  const [filter, setFilter] = useState<SheetFilter>("all")
  const [search, setSearch] = useState("")
  const [limit, setLimit] = useState(PAGE)
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({})
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [savingId, setSavingId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [withAmounts, setWithAmounts] = useState(false)
  const [confirm, setConfirm] = useState<null | "delete" | "estimate" | "close">(null)
  const [estimateReason, setEstimateReason] = useState("")
  const [importResult, setImportResult] = useState<null | { saved: number; failed: number; results: { line: number; ok: boolean; message: string }[] }>(null)
  const inputs = useRef(new Map<number, HTMLInputElement>())
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async (amounts = withAmounts) => {
    setError("")
    try {
      const body = await munGet<{ cycle: Cycle }>(`view=cycle&id=${cycleId}${amounts ? "&amounts=1" : ""}`)
      setCycle(body.cycle); setRows(body.cycle.rows || []); setDrafts({}); setRowErrors({})
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل ورقة القراءة"))) }
  }, [cycleId, withAmounts])
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const open = cycle?.status === "open"
  const counts = useMemo(() => ({
    all: rows.length, pending: rows.filter((row) => row.status === "pending").length, review: rows.filter((row) => row.review_required).length,
    estimated: rows.filter((row) => row.status === "estimated").length, read: rows.filter((row) => row.status === "read").length,
  }), [rows])
  const visible = useMemo(() => rows.filter((row) => {
    if (filter === "pending" && row.status !== "pending") return false
    if (filter === "review" && !row.review_required) return false
    if (filter === "estimated" && row.status !== "estimated") return false
    if (filter === "read" && row.status !== "read") return false
    if (!search.trim()) return true
    return arabicWordsMatch([row.subscription_code, row.citizen_name, row.meter_serial, row.legacy_ref, row.town, row.neighbourhood, row.phone].filter(Boolean).join(" "), search)
  }), [rows, filter, search])
  const shown = visible.slice(0, limit)
  const selected = rows.find((row) => Number(row.id) === selectedId) || null

  const patchRow = (id: number, patch: Reading) => setRows((current) => current.map((row) => (Number(row.id) === id ? { ...row, ...patch } : row)))
  const focusNext = (id: number) => {
    const index = shown.findIndex((row) => Number(row.id) === id)
    const next = shown.slice(index + 1).find((row) => row.status === "pending") || shown[index + 1]
    if (next) { setSelectedId(Number(next.id)); requestAnimationFrame(() => { const el = inputs.current.get(Number(next.id)); el?.focus(); el?.select() }) }
  }

  const saveRow = async (row: Reading, extra: Record<string, unknown> = {}, advance = true) => {
    const id = Number(row.id)
    const draft = drafts[id]
    if (draft === undefined && !extra.estimate && extra.export_current === undefined && extra.rollover === undefined && extra.notes === undefined) { if (advance) focusNext(id); return }
    setSavingId(id); setRowErrors((current) => ({ ...current, [id]: "" }))
    try {
      const saved = await munPost<Reading>({
        action: "reading", id, current_reading: draft ?? row.current_reading, export_current: row.export_current, notes: row.notes, ...extra,
      })
      patchRow(id, { ...saved, notes: extra.notes ?? row.notes, export_current: extra.export_current ?? row.export_current, estimate_reason: extra.estimate ? extra.estimate_reason : null })
      setDrafts((current) => { const next = { ...current }; delete next[id]; return next })
      if (advance) focusNext(id)
    } catch (cause) { setRowErrors((current) => ({ ...current, [id]: errorText(cause, tr("تعذر حفظ القراءة")) })) } finally { setSavingId(null) }
  }
  const clearRow = async (row: Reading) => {
    setSavingId(Number(row.id))
    try { await munPost({ action: "reading_clear", id: row.id }); patchRow(Number(row.id), { current_reading: null, consumption: null, status: "pending", flags: [], review_required: false, rollover: false, estimate_reason: null, amount: null }) }
    catch (cause) { setRowErrors((current) => ({ ...current, [Number(row.id)]: errorText(cause, tr("تعذر مسح القراءة")) })) } finally { setSavingId(null) }
  }
  const approve = async (ids: number[]) => {
    setBusy(true); setError("")
    try {
      const body = await munPost<{ approved: number }>({ action: "reading_approve", ids })
      setRows((current) => current.map((row) => (ids.includes(Number(row.id)) ? { ...row, review_required: false } : row)))
      setNotice(tr("تم اعتماد {0} قراءة", body.approved))
    } catch (cause) { setError(errorText(cause, tr("تعذر اعتماد القراءات"))) } finally { setBusy(false) }
  }
  const run = async (task: () => Promise<string | void>) => {
    setBusy(true); setError(""); setNotice("")
    try { const message = await task(); if (message) setNotice(message) } catch (cause) { setError(errorText(cause, tr("تعذر تنفيذ العملية"))) } finally { setBusy(false) }
  }
  const refreshSheet = () => run(async () => {
    const body = await munPost<{ removed: number; added: number }>({ action: "cycle_refresh", id: cycleId })
    await load()
    return tr("تم تحديث الورقة: أُضيف {0} وأُعيد ربط {1}", body.added, body.removed)
  })
  const estimateAll = () => run(async () => {
    setConfirm(null)
    const body = await munPost<{ estimated: number; failed: { id: number; message: string }[] }>({ action: "estimate", id: cycleId, reason: estimateReason })
    await load()
    if (body.failed.length) {
      setRowErrors(Object.fromEntries(body.failed.map((row) => [row.id, row.message])))
      return tr("تم تقدير {0} عداد، وتعذر تقدير {1} (بلا معدل استهلاك)", body.estimated, body.failed.length)
    }
    return tr("تم تقدير {0} عداد", body.estimated)
  })
  const setStatus = (status: "open" | "closed") => run(async () => {
    setConfirm(null)
    await munPost({ action: "cycle_status", id: cycleId, status })
    await load()
    return status === "closed" ? tr("أُغلقت الدورة وأصبحت جاهزة للفوترة") : tr("أُعيد فتح الدورة")
  })
  const removeCycle = () => run(async () => { setConfirm(null); await munDelete("cycle", cycleId); onDeleted() })

  const downloadTemplate = async () => {
    const XLSX = await import("xlsx")
    const sheet = XLSX.utils.aoa_to_sheet([
      [tr("رقم العداد"), tr("رقم الاشتراك"), tr("المواطن"), tr("المنطقة"), tr("القراءة السابقة"), tr("القراءة الحالية"), tr("قراءة التصدير")],
      ...rows.map((row) => [row.meter_serial, row.subscription_code, row.citizen_name, [row.town, row.neighbourhood].filter(Boolean).join(" — "), Number(row.prev_reading), row.current_reading == null ? "" : Number(row.current_reading), row.is_net_metering ? (row.export_current ?? "") : ""]),
    ])
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, sheet, tr("القراءات"))
    XLSX.writeFile(book, `${tr("ورقة القراءة")} ${cycle ? `${cycle.service_name} ${periodLabel(cycle.period_year, cycle.period_month).replace("/", "-")}` : ""}.xlsx`)
  }
  const importFile = (file: File) => run(async () => {
    const XLSX = await import("xlsx")
    const book = XLSX.read(await file.arrayBuffer(), { cellDates: true })
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1, defval: "", raw: true })
    const header = (matrix[0] || []).map((cell) => String(cell).trim())
    const find = (...names: string[]) => header.findIndex((cell) => names.some((name) => cell === name || cell === tr(name)))
    const keyCol = find("رقم العداد") >= 0 ? find("رقم العداد") : find("رقم الاشتراك")
    const subCol = find("رقم الاشتراك")
    const readCol = find("القراءة الحالية", "القراءة")
    const exportCol = find("قراءة التصدير")
    if (keyCol < 0 || readCol < 0) throw new Error(tr("الملف يحتاج عمودي «رقم العداد» أو «رقم الاشتراك» و«القراءة الحالية»"))
    const lines = matrix.slice(1)
      .filter((line) => String(line[readCol] ?? "").trim() !== "")
      .map((line) => ({ key: String(line[keyCol] || (subCol >= 0 ? line[subCol] : "") || "").trim(), reading: line[readCol], export_reading: exportCol >= 0 && String(line[exportCol] ?? "").trim() !== "" ? line[exportCol] : undefined }))
    if (!lines.length) throw new Error(tr("لا قراءات في الملف"))
    const body = await munPost<{ saved: number; failed: number; results: { line: number; ok: boolean; message: string }[] }>({ action: "reading_import", id: cycleId, lines })
    setImportResult(body)
    await load()
    return tr("تم استيراد {0} قراءة، وتعذر {1}", body.saved, body.failed)
  })

  const reviewIds = rows.filter((row) => row.review_required).map((row) => Number(row.id))
  const progress = rows.length ? Math.round(((counts.read + counts.estimated) / rows.length) * 100) : 0

  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className={MUN_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
        <div className="flex flex-wrap items-center gap-3 border-b px-5 py-3">
          <DialogTitle className="flex items-center gap-2 font-bold"><Gauge className="h-5 w-5 text-emerald-600" />
            {cycle ? tr("ورقة قراءة {0} — {1}", cycle.service_name, periodLabel(cycle.period_year, cycle.period_month)) : tr("ورقة القراءة")}</DialogTitle>
          {cycle && <span className="text-sm text-slate-500">{cycle.town ? [cycle.town, cycle.neighbourhood].filter(Boolean).join(" — ") : tr("كل المناطق")} · {tr("{0} شهر", cycle.months)} · <span dir="ltr">{cycle.reading_date}</span></span>}
          {cycle && <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${open ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"}`}>{open ? tr("مفتوحة") : tr("مغلقة")}</span>}
          <div className="ms-auto flex min-w-40 items-center gap-2 text-xs text-slate-500">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-emerald-500" style={{ width: `${progress}%` }} /></div>{progress}%
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b px-5 py-2">
          {([["all", "الكل"], ["pending", "غير مقروء"], ["review", "للمراجعة"], ["estimated", "تقديري"], ["read", "مقروء"]] as [SheetFilter, string][]).map(([key, label]) => (
            <button key={key} type="button" onClick={() => { setFilter(key); setLimit(PAGE) }}
              className={`rounded-lg px-3 py-1 text-sm font-semibold ${filter === key ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-900 dark:text-slate-300"}`}>
              {tr(label)} <span className="opacity-75">{counts[key]}</span></button>
          ))}
          <Input value={search} onChange={(event) => { setSearch(event.target.value); setLimit(PAGE) }} placeholder={tr("رقم الاشتراك، المواطن، رقم العداد، المنطقة")} className="h-8 w-64 max-w-full" />
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={withAmounts} onChange={(event) => { setWithAmounts(event.target.checked); void load(event.target.checked) }} />{tr("عرض القيمة بالتعرفة")}</label>
          <div className="ms-auto flex flex-wrap gap-2">
            {open && <Button size="sm" variant="outline" disabled={busy} onClick={() => void refreshSheet()}><RefreshCw className="me-1 h-4 w-4" />{tr("تحديث الورقة")}</Button>}
            <Button size="sm" variant="outline" onClick={() => void downloadTemplate()}><Download className="me-1 h-4 w-4" />{tr("تصدير الورقة")}</Button>
            {open && <Button size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}><Upload className="me-1 h-4 w-4" />{tr("استيراد قراءات")}</Button>}
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importFile(file) }} />
            {open && counts.pending > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEstimateReason(""); setConfirm("estimate") }}><Wand2 className="me-1 h-4 w-4" />{tr("تقدير غير المقروء")}</Button>}
            {open && reviewIds.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => void approve(reviewIds)}><CheckCheck className="me-1 h-4 w-4" />{tr("اعتماد كل المراجعات ({0})", reviewIds.length)}</Button>}
          </div>
        </div>

        <FormErrorMessages error={error} />
        {notice && <p className="mx-5 mt-2 rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
        {importResult && importResult.failed > 0 && <div className="mx-5 mt-2 max-h-32 overflow-y-auto rounded-xl bg-rose-50 px-4 py-2 text-xs text-rose-700">
          <button type="button" className="float-end font-bold" onClick={() => setImportResult(null)}>{tr("إخفاء")}</button>
          {importResult.results.filter((row) => !row.ok).map((row) => <div key={row.line}>{tr("سطر {0}", row.line)}: {translateText(row.message)}</div>)}
        </div>}

        <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-h-0 overflow-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 text-xs text-slate-500 dark:bg-slate-900">
                <tr>
                  <th className="p-2 text-start">#</th><th className="p-2 text-start">{tr("الاشتراك")}</th><th className="p-2 text-start">{tr("المواطن")}</th>
                  <th className="p-2 text-start">{tr("العداد")}</th><th className="p-2 text-end">{tr("السابقة")}</th><th className="w-36 p-2 text-start">{tr("الحالية")}</th>
                  <th className="p-2 text-end">{tr("الاستهلاك")}</th><th className="p-2 text-end">{tr("المعدل")}</th>
                  {withAmounts && <th className="p-2 text-end">{tr("القيمة")}</th>}<th className="p-2 text-start">{tr("الحالة")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => {
                  const id = Number(row.id)
                  const draft = drafts[id]
                  const rowError = rowErrors[id]
                  const active = selectedId === id
                  return (
                    <tr key={id} onClick={() => setSelectedId(id)}
                      className={`border-b align-top ${active ? "bg-emerald-50 dark:bg-emerald-950/40" : row.review_required ? "bg-amber-50/60 dark:bg-amber-950/20" : ""}`}>
                      <td className="p-2 text-xs text-slate-400">{row.route_order ?? ""}</td>
                      <td className="p-2 font-semibold" dir="ltr">{row.subscription_code}</td>
                      <td className="p-2"><div>{row.citizen_name}</div><div className="text-xs text-slate-500">{[row.town, row.neighbourhood].filter(Boolean).join(" — ")}</div></td>
                      <td className="p-2" dir="ltr">{row.meter_serial}{Number(row.multiplier) !== 1 ? <span className="text-xs text-slate-500"> ×{Number(row.multiplier)}</span> : null}</td>
                      <td className="p-2 text-end font-mono">{Number(row.prev_reading)}</td>
                      <td className="p-2">
                        <div className="flex items-center gap-1">
                          <Input ref={(el) => { if (el) inputs.current.set(id, el); else inputs.current.delete(id) }} type="number" dir="ltr" disabled={!open || Boolean(row.bill_id)}
                            value={draft ?? str(row.current_reading)} onFocus={() => setSelectedId(id)}
                            onChange={(event) => setDrafts((current) => ({ ...current, [id]: event.target.value }))}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") { event.preventDefault(); void saveRow(row) }
                              if (event.key === "Escape") setDrafts((current) => { const next = { ...current }; delete next[id]; return next })
                            }}
                            className={`h-8 font-mono ${draft !== undefined ? "border-amber-400" : ""} ${rowError ? "border-rose-500" : ""}`} />
                          {savingId === id && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
                        </div>
                        {rowError && <div className="mt-1 text-xs text-rose-600">{rowError}
                          {open && draft !== undefined && Number(draft) < Number(row.prev_reading) && <button type="button" className="ms-1 font-bold underline" onClick={() => void saveRow(row, { rollover: true })}>{tr("حفظ كدوران عداد")}</button>}
                        </div>}
                      </td>
                      <td className="p-2 text-end font-mono font-semibold">{row.consumption == null ? "" : Number(row.consumption)}{Number(row.carry_consumption) ? <div className="text-xs font-normal text-slate-500">{tr("منها {0} من العداد المفكوك", Number(row.carry_consumption))}</div> : null}</td>
                      <td className="p-2 text-end font-mono text-slate-500">{row.average_consumption == null ? "" : Number(row.average_consumption)}</td>
                      {withAmounts && <td className="p-2 text-end font-mono">{row.amount == null ? "" : Number(row.amount).toFixed(2)}</td>}
                      <td className="p-2"><ReadingStatusBadge status={row.status} />{row.flags?.length ? <div className={`mt-1 text-xs ${row.review_required ? "text-amber-700" : "text-slate-500"}`}>{flagText(row.flags)}</div> : null}</td>
                    </tr>
                  )
                })}
                {!shown.length && <tr><td colSpan={withAmounts ? 10 : 9} className="p-6 text-center text-slate-500">{rows.length ? tr("لا نتائج") : tr("الورقة فارغة — لا اشتراكات بعداد مركّب لهذه الخدمة والمنطقة")}</td></tr>}
              </tbody>
            </table>
            {visible.length > limit && <div className="p-3 text-center"><Button variant="outline" size="sm" onClick={() => setLimit(limit + PAGE)}>{tr("عرض المزيد ({0} متبقٍ)", visible.length - limit)}</Button></div>}
          </div>

          <aside className="min-h-0 overflow-y-auto border-s bg-slate-50 p-3 max-lg:hidden dark:bg-slate-900">
            {selected ? <ReadingDetail row={selected} open={open} busy={savingId === Number(selected.id)}
              onSave={(extra) => void saveRow(selected, extra, false)} onClear={() => void clearRow(selected)} onApprove={() => void approve([Number(selected.id)])}
              onPatch={(patch) => patchRow(Number(selected.id), patch)} />
              : <p className="text-sm text-slate-500">{tr("اختر سطراً لعرض تفاصيله. اكتب القراءة واضغط Enter للحفظ والانتقال للعداد التالي")}</p>}
          </aside>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t px-5 py-3">
          {open && <Button variant="outline" className="text-rose-600" disabled={busy} onClick={() => setConfirm("delete")}><Trash2 className="me-2 h-4 w-4" />{tr("حذف الدورة")}</Button>}
          <span className="me-auto" />
          {open ? <Button variant="outline" disabled={busy} onClick={() => setConfirm("close")}><Lock className="me-2 h-4 w-4" />{tr("إغلاق الدورة")}</Button>
            : cycle && <Button variant="outline" disabled={busy} onClick={() => void setStatus("open")}><LockOpen className="me-2 h-4 w-4" />{tr("إعادة فتح الدورة")}</Button>}
          <Button onClick={onClose}>{tr("إغلاق")}</Button>
        </div>
      </DialogContent>
      <ConfirmDialogYesNo useAppDialog visible={confirm === "delete"} message={tr("هل تريد حذف دورة القراءة وكل قراءاتها؟")} busy={busy}
        onConfirm={() => void removeCycle()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "close"} message={tr("إغلاق الدورة يمنع تعديل قراءاتها ويجعلها جاهزة للفوترة. متابعة؟")} busy={busy}
        onConfirm={() => void setStatus("closed")} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <Dialog open={confirm === "estimate"} onOpenChange={(value) => { if (!value) setConfirm(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()}>
          <DialogTitle className="flex items-center gap-2 font-bold"><Sparkles className="h-5 w-5 text-amber-500" />{tr("تقدير {0} عداد غير مقروء", counts.pending)}</DialogTitle>
          <p className="text-sm text-slate-600">{tr("تُقدّر القراءة بمعدل الاستهلاك الشهري للاشتراك × أشهر الدورة، وتُعلَّم «تقديري» ليُصحَّح الفرق في القراءة الفعلية التالية")}</p>
          <div className="grid gap-1"><Label>{tr("سبب التقدير")}</Label><Input value={estimateReason} onChange={(event) => setEstimateReason(event.target.value)} className="h-9" /></div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(null)}>{tr("إلغاء")}</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={() => void estimateAll()}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Wand2 className="me-2 h-4 w-4" />}{tr("تقدير")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  )
}

function ReadingDetail({ row, open, busy, onSave, onClear, onApprove, onPatch }: {
  row: Reading; open: boolean; busy: boolean; onSave: (extra: Record<string, unknown>) => void; onClear: () => void; onApprove: () => void; onPatch: (patch: Reading) => void
}) {
  const [reason, setReason] = useState("")
  useEffect(() => { setReason("") }, [row.id])
  const editable = open && !row.bill_id
  return (
    <div className="grid gap-3 text-sm">
      <div>
        <div className="text-base font-bold">{row.citizen_name}</div>
        <div className="text-xs text-slate-500" dir="ltr">{row.subscription_code}{row.legacy_ref ? ` · ${row.legacy_ref}` : ""}</div>
        {row.premise_description && <div className="text-xs text-slate-500">{row.premise_description}</div>}
        {row.phone && <div className="text-xs text-slate-500" dir="ltr">{row.phone}</div>}
      </div>
      <dl className="grid grid-cols-2 gap-x-2 gap-y-1 rounded-xl bg-white p-2 dark:bg-slate-950">
        <dt className="text-slate-500">{tr("العداد")}</dt><dd dir="ltr" className="text-end">{row.meter_serial}</dd>
        <dt className="text-slate-500">{tr("خانات العداد")}</dt><dd className="text-end">{row.digits}</dd>
        <dt className="text-slate-500">{tr("معامل التكبير")}</dt><dd className="text-end">{Number(row.multiplier)}</dd>
        <dt className="text-slate-500">{tr("حالة الاشتراك")}</dt><dd className="text-end">{row.subscription_status === "disconnected" ? tr("مفصول") : tr("موصول")}</dd>
        {row.tariff_name && <><dt className="text-slate-500">{tr("التعرفة")}</dt><dd className="text-end">{row.tariff_name}</dd></>}
        {row.entered_at && <><dt className="text-slate-500">{tr("المصدر")}</dt><dd className="text-end">{row.source === "mobile" ? tr("الجوال") : row.source === "import" ? tr("استيراد") : tr("المكتب")}</dd></>}
      </dl>
      {row.flags?.length > 0 && <div className={`rounded-xl px-3 py-2 text-xs ${row.review_required ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-600"}`}>
        {flagText(row.flags)}{row.review_required ? "" : ` — ${tr("معتمدة")}`}</div>}
      {row.estimate_reason && <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">{tr("سبب التقدير")}: {row.estimate_reason}</div>}
      {row.is_net_metering && <div className="grid gap-1"><Label>{tr("قراءة التصدير (صافي القياس)")}</Label>
        <div className="flex gap-1">
          <Input type="number" dir="ltr" disabled={!editable} value={str(row.export_current)} placeholder={str(row.export_prev)} onChange={(event) => onPatch({ export_current: event.target.value })} className="h-8" />
          <Button size="sm" variant="outline" disabled={!editable || busy || row.current_reading == null} onClick={() => onSave({ export_current: row.export_current })}><Save className="h-4 w-4" /></Button>
        </div>
        {row.export_consumption != null && <span className="text-xs text-slate-500">{tr("المصدّر: {0}", Number(row.export_consumption))}</span>}
      </div>}
      <div className="grid gap-1"><Label>{tr("ملاحظة القارئ")}</Label>
        <div className="flex gap-1">
          <Input disabled={!editable} value={str(row.notes)} onChange={(event) => onPatch({ notes: event.target.value })} className="h-8" />
          <Button size="sm" variant="outline" disabled={!editable || busy || row.current_reading == null} onClick={() => onSave({ notes: row.notes || "" })}><Save className="h-4 w-4" /></Button>
        </div></div>
      {editable && <div className="grid gap-2 border-t pt-3">
        {row.review_required && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={onApprove}><BookCheck className="me-2 h-4 w-4" />{tr("اعتماد القراءة")}</Button>}
        <div className="grid gap-1"><Label>{tr("سبب التقدير")}</Label><Input value={reason} onChange={(event) => setReason(event.target.value)} className="h-8" /></div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onSave({ estimate: true, estimate_reason: reason })}><Wand2 className="me-2 h-4 w-4" />{tr("تقدير بالمعدل")}</Button>
        {row.status !== "pending" && <Button size="sm" variant="outline" className="text-rose-600" disabled={busy} onClick={onClear}><Eraser className="me-2 h-4 w-4" />{tr("مسح القراءة")}</Button>}
      </div>}
      {row.bill_id && <p className="flex items-center gap-1 text-xs text-slate-500"><FileSpreadsheet className="h-4 w-4" />{tr("صدرت فاتورة على هذه القراءة")}</p>}
    </div>
  )
}
