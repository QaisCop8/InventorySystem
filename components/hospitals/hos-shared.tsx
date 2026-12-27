"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { Loader2, Search, UserPlus } from "lucide-react"

// مشترك بين شاشات المستشفيات (lib/hospitals.ts): نداء الـ API، التهيئة، التسميات والشارات.
export type Row = Record<string, any>
export type HosSetup = {
  departments: Row[]; specialties: Row[]; doctors: Row[]; service_categories: Row[]; services: Row[]; lab_tests: Row[]
  radiology_exams: Row[]; insurers: Row[]; diagnoses: Row[]; settings: Row; wards?: Row[]; beds?: Row[]; or_rooms?: Row[]; blood_components?: Row[]; dialysis_stations?: Row[]
  cssd_sets?: Row[]; mortuary_drawers?: Row[]; survey_questions?: Row[]; consent_templates?: Row[]; devices?: Row[]; room_classes?: Row[]; admission_categories?: Row[]; nurses?: Row[]
}
const EMPTY_SETUP: HosSetup = { departments: [], specialties: [], doctors: [], service_categories: [], services: [], lab_tests: [], radiology_exams: [], insurers: [], diagnoses: [], settings: {} }

export const HOS_DIALOG_CLASS = "flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-7xl flex-col gap-0 overflow-hidden rounded-2xl p-0 max-sm:h-[calc(100%-1rem)] max-sm:max-h-[calc(100%-1rem)] max-sm:w-[calc(100%-1rem)] max-sm:rounded-xl"
export const HOS_MID_DIALOG_CLASS = "flex max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-4xl flex-col gap-0 overflow-hidden rounded-2xl p-0"
export const HOS_SMALL_DIALOG_CLASS = "max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-2xl"
export const SELECT_CLASS = "h-9 w-full min-w-0 rounded-md border bg-white px-2 text-sm dark:bg-slate-950"
export const INPUT_CLASS = "h-9 w-full min-w-0 rounded-md border bg-white px-2 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100 dark:bg-slate-950"

export async function hosGet<T = any>(query: string): Promise<T> {
  const response = await fetch(`/api/hospitals?${query}`, { cache: "no-store" })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر تحميل بيانات المستشفى"))
  return body as T
}
export async function hosPost<T = any>(payload: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/hospitals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر حفظ بيانات المستشفى"))
  return body as T
}
export async function hosDelete(query: string) {
  const response = await fetch(`/api/hospitals?${query}`, { method: "DELETE" })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر الحذف"))
}
export const errorText = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback)

export function useHosSetup() {
  const [setup, setSetup] = useState<HosSetup>(EMPTY_SETUP)
  const [error, setError] = useState("")
  const reload = useCallback(async () => {
    try { setSetup(await hosGet<HosSetup>("view=setup")); setError("") } catch (cause) { setError(errorText(cause, tr("تعذر تحميل تعريفات المستشفى"))) }
  }, [])
  useEffect(() => { void reload() }, [reload])
  return { setup, setupError: error, reloadSetup: reload }
}

export const todayIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
export const shiftDay = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
export const fmtDate = (value: unknown) => (value ? String(value).slice(0, 10) : "")
export const fmtTime = (value: unknown) => {
  if (!value) return ""
  const d = new Date(String(value))
  return Number.isNaN(d.getTime()) ? "" : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}
export const fmtDateTime = (value: unknown) => {
  if (!value) return ""
  const d = new Date(String(value))
  if (Number.isNaN(d.getTime())) return ""
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${fmtTime(value)}`
}
export const money = (value: unknown) => (Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const genderName = (g: unknown) => (g === "F" ? tr("أنثى") : tr("ذكر"))
export const matches = (textValue: unknown, query: string) => {
  const q = normalizeArabicSearch(query).trim()
  if (!q) return true
  const hay = normalizeArabicSearch(String(textValue ?? ""))
  return q.split(/\s+/).every((word) => hay.includes(word))
}

export const VISIT_STATUS: Record<string, string> = { waiting: "بالانتظار", in_progress: "عند الطبيب", done: "منتهية", cancelled: "ملغاة" }
export const LAB_STATUS: Record<string, string> = { ordered: "مطلوب", collected: "سُحبت العينة", completed: "النتيجة جاهزة", cancelled: "ملغى" }
export const RAD_STATUS: Record<string, string> = { ordered: "مطلوب", performed: "قيد التقرير", reported: "التقرير جاهز", cancelled: "ملغى" }
export const PRIORITY: Record<string, string> = { routine: "عادي", urgent: "مستعجل", stat: "طارئ فوري" }
const TONE: Record<string, string> = {
  waiting: "bg-amber-100 text-amber-800", in_progress: "bg-sky-100 text-sky-800", done: "bg-emerald-100 text-emerald-800", cancelled: "bg-slate-200 text-slate-500",
  ordered: "bg-amber-100 text-amber-800", collected: "bg-sky-100 text-sky-800", performed: "bg-sky-100 text-sky-800", completed: "bg-emerald-100 text-emerald-800",
  reported: "bg-emerald-100 text-emerald-800", posted: "bg-emerald-100 text-emerald-800", active: "bg-sky-100 text-sky-800",
  routine: "bg-slate-100 text-slate-700", urgent: "bg-amber-100 text-amber-800", stat: "bg-rose-100 text-rose-700",
}
export function Badge({ value, labels, tone }: { value: string; labels?: Record<string, string>; tone?: string }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${tone || TONE[value] || "bg-slate-100 text-slate-700"}`}>{tr(labels?.[value] || value)}</span>
}

export function HosTabs<K extends string>({ value, onChange, tabs }: { value: K; onChange: (key: K) => void; tabs: { key: K; label: string; count?: number }[] }) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1 rounded-xl border bg-slate-50 p-1 dark:bg-slate-900">
      {tabs.map((tab) => (
        <button key={tab.key} type="button" role="tab" aria-selected={value === tab.key} onClick={() => onChange(tab.key)}
          className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${value === tab.key ? "bg-white text-teal-700 shadow-sm dark:bg-slate-950 dark:text-teal-300" : "text-slate-600 hover:text-slate-900 dark:text-slate-300"}`}>
          {tab.label}{tab.count != null && <span className="ms-1.5 rounded-full bg-slate-200 px-1.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">{tab.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Field({ label, children, wide, required }: { label: string; children: ReactNode; wide?: boolean; required?: boolean }) {
  return (
    <label className={`grid min-w-0 gap-1 ${wide ? "col-span-full" : ""}`}>
      <span className="text-xs font-bold text-slate-600 dark:text-slate-300">{label}{required ? " *" : ""}</span>
      {children}
    </label>
  )
}

/** جدول بسيط قابل للتحديد (للقوائم الصغيرة داخل الشاشات) */
export function MiniTable<T extends Row>({ rows, columns, selectedKey, rowKey, onSelect, onOpen, empty, rowClass, maxHeight }: {
  rows: T[]; columns: { label: string; header?: ReactNode; render: (row: T) => ReactNode; className?: string; footer?: ReactNode }[]
  rowKey: (row: T) => string | number; selectedKey?: string | number | null; onSelect?: (row: T) => void; onOpen?: (row: T) => void
  empty?: string; rowClass?: (row: T) => string; maxHeight?: number | string
}) {
  const hasFooter = columns.some((column) => column.footer != null)
  return (
    <div className="min-h-0 overflow-auto rounded-xl border bg-white dark:bg-slate-950" style={{ maxHeight }}>
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0 z-[1] bg-slate-50 dark:bg-slate-900">
          <tr>{columns.map((column, index) => <th key={index} className={`border-b px-2.5 py-2 text-start text-xs font-bold text-slate-600 dark:text-slate-300 ${column.className || ""}`}>{column.header ?? column.label}</th>)}</tr>
        </thead>
        <tbody>
          {!rows.length && <tr><td colSpan={columns.length} className="px-3 py-6 text-center text-sm text-slate-400">{empty || tr("لا توجد بيانات")}</td></tr>}
          {rows.map((row) => {
            const key = rowKey(row)
            const on = selectedKey != null && key === selectedKey
            return (
              <tr key={key} onClick={() => onSelect?.(row)} onDoubleClick={() => onOpen?.(row)}
                className={`border-b last:border-0 ${onSelect || onOpen ? "cursor-pointer" : ""} ${on ? "bg-teal-50 dark:bg-teal-950" : "hover:bg-slate-50 dark:hover:bg-slate-900"} ${rowClass?.(row) || ""}`}>
                {columns.map((column, index) => <td key={index} className={`whitespace-nowrap px-2.5 py-1.5 ${column.className || ""}`}>{column.render(row)}</td>)}
              </tr>
            )
          })}
        </tbody>
        {hasFooter && rows.length > 0 && (
          <tfoot className="sticky bottom-0 bg-slate-50 font-bold dark:bg-slate-900">
            <tr>{columns.map((column, index) => <td key={index} className={`border-t px-2.5 py-2 ${column.className || ""}`}>{column.footer}</td>)}</tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}

export function Notice({ text, tone = "ok" }: { text: string; tone?: "ok" | "warn" }) {
  if (!text) return null
  return <p className={`rounded-xl px-4 py-2 text-sm font-semibold ${tone === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{text}</p>
}

/** نافذة طباعة بسيطة (سند/تقرير) */
export function printHtml(title: string, body: string) {
  const win = window.open("", "_blank", "width=820,height=900")
  if (!win) return
  win.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${title}</title>
    <style>body{font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif;margin:24px;color:#18252f}h1{font-size:20px;margin:0 0 4px}
    table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #d6e0e3;padding:6px 8px;text-align:start;font-size:13px}
    th{background:#f1f6f6}.meta{display:flex;flex-wrap:wrap;gap:6px 22px;font-size:13px;margin-top:8px}.tot{font-weight:700;font-size:15px}
    .muted{color:#6b7c86;font-size:12px}</style></head><body>${body}<script>window.onload=()=>{window.print()}</script></body></html>`)
  win.document.close()
}
export const esc = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!))

/** بحث واختيار مريض (الاسم/رقم الملف/الهوية/الهاتف) */
export function PatientPicker({ value, onChange }: { value: Row | null; onChange: (patient: Row | null) => void }) {
  const [query, setQuery] = useState("")
  const [hits, setHits] = useState<Row[]>([])
  useEffect(() => {
    if (!query.trim()) { setHits([]); return }
    const timer = setTimeout(() => { hosGet<{ rows: Row[] }>(`view=patients&limit=15&search=${encodeURIComponent(query)}`).then((r) => setHits(r.rows)).catch(() => setHits([])) }, 250)
    return () => clearTimeout(timer)
  }, [query])
  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-md border bg-teal-50 px-2 py-1.5 text-sm dark:bg-teal-950">
        <b className="grow">{value.full_name}</b><span className="text-xs text-slate-500">{value.mrn}</span>
        <button type="button" className="text-xs text-rose-600" onClick={() => onChange(null)}>{tr("تغيير")}</button>
      </div>
    )
  }
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute start-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input className={cn(INPUT_CLASS, `ps-8`)} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("اسم المريض أو رقم الملف أو الهوية")} autoFocus />
      {hits.length > 0 && (
        <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border bg-white shadow-lg dark:bg-slate-950">
          {hits.map((p) => (
            <button key={p.id} type="button" className="flex w-full items-center gap-2 px-2 py-1.5 text-start text-sm hover:bg-teal-50 dark:hover:bg-slate-900" onClick={() => { onChange(p); setQuery(""); setHits([]) }}>
              <b className="grow">{p.full_name}</b><span className="text-xs text-slate-500">{p.mrn}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** نافذة نص إجباري (سبب إلغاء/إعادة فرز/تقرير) — الحفظ متاح دائماً والتحقق عند الضغط */
export function ReasonDialog({ open, title, label, multiline, initial, confirmLabel, onClose, onSubmit }: {
  open: boolean; title: string; label: string; multiline?: boolean; initial?: string; confirmLabel?: string
  onClose: () => void; onSubmit: (value: string) => Promise<void>
}) {
  const [value, setValue] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setValue(initial || ""); setError("") } }, [open, initial])
  const submit = async () => {
    if (!value.trim()) { setError(tr("هذا الحقل إجباري")); return }
    setBusy(true); setError("")
    try { await onSubmit(value.trim()) } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{title}</DialogTitle>
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}
        <Field label={label} required>
          {multiline
            ? <textarea className={cn(INPUT_CLASS, `h-48 py-1.5`)} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
            : <input className={INPUT_CLASS} value={value} onChange={(e) => setValue(e.target.value)} autoFocus onKeyDown={(e) => { if (e.key === "Enter") void submit() }} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tr("رجوع")}</Button>
          <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => { if (!busy) void submit() }}>{confirmLabel || tr("حفظ")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** قائمة أطباء قابلة للبحث (الاسم، التخصص، الرمز) — أسهم + Enter للاختيار، Esc للإغلاق */
export function DoctorCombo({ doctors, value, onChange, placeholder, disabled, className }: {
  doctors: Row[]; value: string; onChange: (id: string) => void; placeholder?: string; disabled?: boolean; className?: string
}) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const selected = doctors.find((d) => String(d.id) === String(value))
  const hits = doctors.filter((d) => matches(`${d.name} ${d.specialty_name ?? ""} ${d.code ?? ""}`, query)).slice(0, 60)
  const pick = (d: Row | null) => { onChange(d ? String(d.id) : ""); setQuery(""); setOpen(false) }
  return (
    <div className={cn("relative min-w-0 flex-1", className)}>
      <Search className="pointer-events-none absolute start-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input className={cn(INPUT_CLASS, "ps-8 pe-7", selected && !open ? "font-semibold" : "")} disabled={disabled}
        value={open ? query : selected ? `${selected.name}${selected.specialty_name ? ` — ${selected.specialty_name}` : ""}` : ""}
        placeholder={placeholder || tr("ابحث عن طبيب بالاسم أو التخصص")}
        onFocus={(e) => { setOpen(true); setActive(0); setQuery(""); e.currentTarget.select() }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true) }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(hits.length - 1, i + 1)) }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
          else if (e.key === "Enter" && open && hits[active]) { e.preventDefault(); e.stopPropagation(); pick(hits[active]) }
          else if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false) }
        }} />
      {selected && !disabled && <button type="button" tabIndex={-1} className="absolute end-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-rose-600" title={tr("مسح")} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(null)}>×</button>}
      {open && !disabled && (
        <div className="absolute inset-x-0 top-10 z-30 max-h-72 overflow-y-auto rounded-lg border bg-white py-1 shadow-xl dark:bg-slate-950">
          {!hits.length && <p className="px-3 py-2 text-xs text-slate-400">{tr("لا نتائج")}</p>}
          {hits.map((d, i) => (
            <button key={d.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(d)} onMouseEnter={() => setActive(i)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm ${i === active ? "bg-teal-50 dark:bg-teal-950" : ""} ${String(d.id) === String(value) ? "font-bold text-teal-700" : ""}`}>
              <span className="grow truncate">{d.name}<span className="ms-2 text-xs font-normal text-slate-500">{d.specialty_name || ""}</span></span>
              {d.consultation_fee != null && <span className="text-xs tabular-nums text-slate-500">{money(d.consultation_fee)}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** نافذة البحث عن ملف مريض: الاسم، رقم الملف، الهاتف، الهوية — أسهم + Enter أو نقرتان للاختيار */
export function PatientSearchDialog({ open, initial, onClose, onPick, onNew }: { open: boolean; initial?: string; onClose: () => void; onPick: (patient: Row) => void; onNew?: () => void }) {
  const [query, setQuery] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [active, setActive] = useState(0)
  const [loading, setLoading] = useState(false)
  useEffect(() => { if (open) { setQuery(initial || ""); setActive(0) } }, [open, initial])
  useEffect(() => {
    if (!open) return
    setLoading(true)
    const timer = setTimeout(() => {
      hosGet<{ rows: Row[] }>(`view=patients&limit=60&search=${encodeURIComponent(query.trim())}`).then((r) => { setRows(r.rows); setActive(0) }).catch(() => setRows([])).finally(() => setLoading(false))
    }, 250)
    return () => clearTimeout(timer)
  }, [open, query])
  if (!open) return null
  const choose = (p: Row | undefined) => { if (p) onPick(p) }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent data-search-popup="" blockParent className={cn(HOS_MID_DIALOG_CLASS, "w-[min(980px,calc(100%-1.5rem))] max-w-none")} dir={appDir()}
        onKeyDown={(e) => {
          // F5 = إضافة ملف جديد (الاختصار العام F5 «جديد» متوقف ما دامت نافذة البحث مفتوحة)
          if (e.key === "F5") { e.preventDefault(); e.stopPropagation(); if (onNew && !e.repeat) onNew() }
          else if (e.key === "F10") { e.preventDefault(); e.stopPropagation() }
        }}>
        <div className="flex items-center gap-3 border-b bg-gradient-to-l from-teal-50 to-white px-4 py-2.5 dark:from-teal-950/40 dark:to-slate-950">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600 text-white shadow-sm"><Search className="h-5 w-5" /></span>
          <div className="min-w-0">
            <DialogTitle className="text-base font-bold">{tr("البحث عن ملف مريض")}</DialogTitle>
            <p className="text-[11px] text-slate-500">{loading ? tr("جارٍ البحث...") : tr("{0} ملف", String(rows.length))}</p>
          </div>
          <span className="grow" />
          {onNew && <Button size="sm" className="me-8 h-9 rounded-xl bg-teal-600 px-3 hover:bg-teal-700" onClick={onNew} title="F5"><UserPlus className="me-1.5 h-4 w-4" />{tr("إضافة ملف جديد")}<kbd className="ms-2 rounded bg-white/20 px-1 font-mono text-[10px]">F5</kbd></Button>}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 bg-slate-50/60 p-3 dark:bg-slate-950">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className={cn(INPUT_CLASS, "h-10 rounded-xl bg-white ps-9 pe-9 text-[15px] focus:ring-2 focus:ring-teal-500/15 dark:bg-slate-900")} autoFocus value={query} placeholder={tr("الاسم، رقم الملف، الهاتف أو رقم الهوية")}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(rows.length - 1, i + 1)) }
                else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
                else if (e.key === "Enter") { e.preventDefault(); choose(rows[active]) }
              }} />
            {loading && <Loader2 className="absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-teal-600" />}
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-950">
            <MiniTable rows={rows} rowKey={(r) => r.id} selectedKey={rows[active]?.id} onSelect={(r) => setActive(rows.indexOf(r))} onOpen={choose} maxHeight="min(60dvh, 460px)"
              empty={loading ? tr("جارٍ البحث...") : tr("لا ملفات مطابقة")} rowClass={(r) => (r.is_active === false ? "text-slate-400" : "")}
              columns={[
                { label: tr("رقم الملف"), className: "font-mono", render: (r) => <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">{r.mrn}</span> },
                { label: tr("اسم المريض"), className: "w-full", render: (r) => <span className="flex items-center gap-2"><b className="font-semibold">{r.full_name}</b>{r.is_active === false && <span className="rounded-full bg-rose-50 px-1.5 text-[10px] font-bold text-rose-600">{tr("موقوف")}</span>}</span> },
                { label: tr("الجنس / العمر"), render: (r) => `${genderName(r.gender)} ${r.age ?? ""}` },
                { label: tr("الهاتف"), render: (r) => <bdi dir="ltr">{r.phone || ""}</bdi> },
                { label: tr("الهوية"), render: (r) => <bdi dir="ltr">{r.national_id || ""}</bdi> },
                { label: tr("التأمين"), render: (r) => (r.insurer_name ? <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-800">{r.insurer_name}</span> : <span className="text-xs text-slate-400">{tr("نقدي")}</span>) },
                { label: tr("آخر زيارة"), render: (r) => (r.last_visit ? fmtDate(r.last_visit) : "") },
              ]} />
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
            <span><kbd className="rounded border bg-white px-1 font-mono dark:bg-slate-900">↑↓</kbd> {tr("للتنقل")}</span>
            <span><kbd className="rounded border bg-white px-1 font-mono dark:bg-slate-900">Enter</kbd> {tr("أو نقرتان لاختيار الملف")}</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** قيمة حقل datetime-local (وقت محلي بلا منطقة) → ISO كامل بالمنطقة، كي لا يقرأها الخادم بتوقيته هو */
export const localInputToIso = (value: unknown): string | null => {
  const raw = value == null ? "" : String(value).trim()
  if (!raw) return null
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? raw : date.toISOString()
}

/** أنواع الخروج من الإدخال */
export const DISCHARGE_TYPE: Record<string, string> = { home: "خروج إلى المنزل", transfer: "تحويل إلى مستشفى آخر", against_advice: "خروج على مسؤوليته", death: "وفاة", other: "أخرى", forced: "إخراج إجباري" }
