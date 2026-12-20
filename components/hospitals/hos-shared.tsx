"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { Search } from "lucide-react"

// مشترك بين شاشات المستشفيات (lib/hospitals.ts): نداء الـ API، التهيئة، التسميات والشارات.
export type Row = Record<string, any>
export type HosSetup = {
  departments: Row[]; specialties: Row[]; doctors: Row[]; service_categories: Row[]; services: Row[]; lab_tests: Row[]
  radiology_exams: Row[]; insurers: Row[]; diagnoses: Row[]; settings: Row; wards?: Row[]; beds?: Row[]; or_rooms?: Row[]; blood_components?: Row[]; dialysis_stations?: Row[]
  cssd_sets?: Row[]; mortuary_drawers?: Row[]; survey_questions?: Row[]; consent_templates?: Row[]; devices?: Row[]; room_classes?: Row[]; admission_categories?: Row[]
}
const EMPTY_SETUP: HosSetup = { departments: [], specialties: [], doctors: [], service_categories: [], services: [], lab_tests: [], radiology_exams: [], insurers: [], diagnoses: [], settings: {} }

export const HOS_DIALOG_CLASS = "flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-7xl flex-col gap-0 overflow-hidden rounded-2xl p-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:rounded-none"
export const HOS_MID_DIALOG_CLASS = "flex max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-4xl flex-col gap-0 overflow-hidden rounded-2xl p-0"
export const HOS_SMALL_DIALOG_CLASS = "max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-2xl"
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
