"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { CalendarClock, CheckCircle2, Circle, ClipboardList, Mail, MessageCircle, Phone, StickyNote, Trash2, Users, ArrowLeftRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"

// مشترك بين شاشات CRM (lib/crm.ts): نداء الـ API، التهيئة (المراحل، المصادر، أسباب الخسارة، المستخدمون)، الأنشطة وسجلها.
export type CrmStage = { id: number; name: string; probability: number; color: string; kind: "open" | "won" | "lost"; sort_order: number; is_active: boolean }
export type CrmLookup = { id: number; kind: string; name: string; sort_order: number; is_active: boolean }
export type CrmSetup = { stages: CrmStage[]; sources: CrmLookup[]; lost_reasons: CrmLookup[]; users: { id: number; name: string }[]; me: number }
export type CrmActivity = Record<string, any>

export const SELECT_CLASS = "h-9 w-full min-w-0 rounded-md border bg-white px-2 text-sm dark:bg-slate-950"
export const CRM_DIALOG_CLASS = "flex max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-4xl flex-col gap-0 overflow-hidden rounded-xl p-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:rounded-none"

export const LEAD_STATUS_OPTIONS = [
  { id: "new", name: "جديد", cls: "bg-slate-100 text-slate-700" },
  { id: "contacted", name: "تم التواصل", cls: "bg-amber-100 text-amber-800" },
  { id: "qualified", name: "مؤهَّل", cls: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-300" },
  { id: "converted", name: "أصبح عميلاً", cls: "bg-emerald-700 text-white" },
  { id: "lost", name: "خسارة", cls: "bg-rose-100 text-rose-700" },
] as const

export const ACTIVITY_KIND_OPTIONS = [
  { id: "call", name: "اتصال", icon: Phone },
  { id: "meeting", name: "اجتماع", icon: Users },
  { id: "whatsapp", name: "واتساب", icon: MessageCircle },
  { id: "email", name: "بريد إلكتروني", icon: Mail },
  { id: "task", name: "مهمة", icon: ClipboardList },
  { id: "note", name: "ملاحظة", icon: StickyNote },
] as const
export const activityKind = (kind: string) => ACTIVITY_KIND_OPTIONS.find((row) => row.id === kind)

export function LeadStatusBadge({ status }: { status: string }) {
  const option = LEAD_STATUS_OPTIONS.find((row) => row.id === status) || LEAD_STATUS_OPTIONS[0]
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${option.cls}`}>{tr(option.name)}</span>
}

export const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })
export const shortDate = (value: unknown) => (value ? String(value).slice(0, 10) : "")
export const dateTime = (value: unknown) => {
  if (!value) return ""
  const date = new Date(String(value))
  if (Number.isNaN(date.getTime())) return ""
  return `${date.toLocaleDateString("en-CA")} ${date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
}
/** قيمة حقل datetime-local من طابع زمني (بالتوقيت المحلي) */
export const toLocalInput = (value: unknown) => {
  const date = value ? new Date(String(value)) : null
  if (!date || Number.isNaN(date.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
export const isOverdue = (value: unknown) => Boolean(value) && new Date(String(value)).getTime() < Date.now()

export async function crmGet<T = any>(query: string): Promise<T> {
  const response = await fetch(`/api/crm?${query}`, { cache: "no-store" })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر تحميل بيانات CRM"))
  return body as T
}
export async function crmPost<T = any>(payload: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر حفظ بيانات CRM"))
  return body as T
}
export async function crmDelete(kind: string, id: number) {
  const response = await fetch(`/api/crm?kind=${kind}&id=${id}`, { method: "DELETE" })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر الحذف"))
}
export const errorText = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback)

export function useCrmSetup() {
  const [setup, setSetup] = useState<CrmSetup>({ stages: [], sources: [], lost_reasons: [], users: [], me: 0 })
  const [error, setError] = useState("")
  const reload = useCallback(async () => {
    try { setSetup(await crmGet<CrmSetup>("view=setup")); setError("") } catch (cause) { setError(errorText(cause, tr("تعذر تحميل إعدادات CRM"))) }
  }, [])
  useEffect(() => { void reload() }, [reload])
  return { setup, setupError: error, reloadSetup: reload }
}

export function Field({ label, children, wide }: { label: ReactNode; children: ReactNode; wide?: boolean }) {
  return <div className={`grid gap-1 ${wide ? "col-span-full" : ""}`}><Label>{label}</Label>{children}</div>
}

export function OwnerSelect({ users, value, onChange, all }: { users: CrmSetup["users"]; value: string; onChange: (value: string) => void; all?: string }) {
  return <select value={value} onChange={(event) => onChange(event.target.value)} className={SELECT_CLASS}>
    {all != null && <option value="">{all}</option>}
    {users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
  </select>
}

// ───── نافذة النشاط (جديد/تعديل) — من الفرصة أو العميل المحتمل أو شاشة المهام ─────
export type ActivityTarget = { deal_id?: number | null; lead_id?: number | null; label?: string }
type ActivityForm = { id: number | null; kind: string; subject: string; due_at: string; notes: string; result: string; owner_id: string; done: boolean }

const nextHour = () => { const date = new Date(Date.now() + 60 * 60 * 1000); date.setMinutes(0, 0, 0); return toLocalInput(date.toISOString()) }

export function ActivityDialog({ open, activity, target, setup, onClose, onSaved }: {
  open: boolean
  activity: CrmActivity | null
  target: ActivityTarget | null
  setup: CrmSetup
  onClose: () => void
  onSaved: () => void
}) {
  const [form, setForm] = useState<ActivityForm | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!open) return
    setError("")
    setForm(activity
      ? { id: Number(activity.id), kind: String(activity.kind), subject: String(activity.subject || ""), due_at: toLocalInput(activity.due_at), notes: String(activity.notes || ""), result: String(activity.result || ""), owner_id: String(activity.owner_id || setup.me || ""), done: Boolean(activity.done_at) }
      : { id: null, kind: "call", subject: "", due_at: nextHour(), notes: "", result: "", owner_id: String(setup.me || ""), done: false })
  }, [open, activity, setup.me])
  const patch = (values: Partial<ActivityForm>) => setForm((current) => (current ? { ...current, ...values } : current))
  const save = async () => {
    if (!form) return
    setSaving(true); setError("")
    try {
      await crmPost({
        action: "activity", id: form.id, kind: form.kind, subject: form.subject, notes: form.notes, result: form.result, owner_id: form.owner_id, done: form.done,
        due_at: form.due_at ? new Date(form.due_at).toISOString() : null,
        deal_id: activity?.deal_id ?? target?.deal_id ?? null, lead_id: activity?.lead_id ?? target?.lead_id ?? null,
      })
      onSaved()
    } catch (cause) { setError(errorText(cause, tr("تعذر حفظ النشاط"))) } finally { setSaving(false) }
  }
  const isNote = form?.kind === "note"
  return <Dialog open={open} onOpenChange={(value) => { if (!value) onClose() }}>
    <DialogContent dir={appDir()} className="max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto rounded-xl" onInteractOutside={(event) => event.preventDefault()}>
      <DialogTitle className="flex items-center gap-2"><CalendarClock className="h-5 w-5 text-emerald-600" />{form?.id ? tr("تعديل النشاط") : tr("نشاط جديد")}</DialogTitle>
      {(target?.label || activity?.contact_name) && <p className="-mt-2 text-sm text-slate-500">{target?.label || activity?.deal_title || activity?.contact_name}</p>}
      <FormErrorMessages error={error} />
      {form && <div className="grid gap-3" data-enter-tab-root="true">
        <div className="flex flex-wrap gap-1.5">
          {ACTIVITY_KIND_OPTIONS.map((option) => <button key={option.id} type="button" onClick={() => patch({ kind: option.id })}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold transition ${form.kind === option.id ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-950"}`}>
            <option.icon className="h-4 w-4" />{tr(option.name)}</button>)}
        </div>
        <Field label={`${tr("العنوان")} *`}><Input autoFocus value={form.subject} onChange={(event) => patch({ subject: event.target.value })} className="h-9" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          {!isNote && <Field label={`${tr("الموعد")} *`}><Input type="datetime-local" value={form.due_at} onChange={(event) => patch({ due_at: event.target.value })} className="h-9" /></Field>}
          <Field label={tr("المسؤول")}><OwnerSelect users={setup.users} value={form.owner_id} onChange={(owner_id) => patch({ owner_id })} /></Field>
        </div>
        <Field label={tr("التفاصيل")}><textarea value={form.notes} onChange={(event) => patch({ notes: event.target.value })} rows={3} className="w-full rounded-md border bg-white p-2 text-sm dark:bg-slate-950" /></Field>
        {!isNote && <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.done} onChange={(event) => patch({ done: event.target.checked })} className="h-4 w-4 accent-emerald-600" />{tr("تم الإنجاز")}</label>}
        {!isNote && form.done && <Field label={tr("النتيجة")}><Input value={form.result} onChange={(event) => patch({ result: event.target.value })} className="h-9" /></Field>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
          <Button onClick={() => void save()} disabled={saving}>{saving ? tr("جاري الحفظ...") : tr("حفظ")}</Button>
        </div>
      </div>}
    </DialogContent>
  </Dialog>
}

/** سجل الأنشطة (الخط الزمني) لفرصة أو عميل محتمل: المفتوحة أولاً ثم المنجزة وتغييرات المرحلة */
export function ActivityTimeline({ rows, onEdit, onToggle, onDelete }: {
  rows: CrmActivity[]
  onEdit: (row: CrmActivity) => void
  onToggle: (row: CrmActivity) => void
  onDelete: (row: CrmActivity) => void
}) {
  if (!rows.length) return <p className="rounded-xl border border-dashed p-4 text-center text-sm text-slate-500">{tr("لا أنشطة بعد — سجّل أول اتصال أو اجتماع")}</p>
  const open = rows.filter((row) => !row.done_at), done = rows.filter((row) => row.done_at)
  return <ol className="grid gap-2">
    {[...open, ...done].map((row) => {
      const kind = activityKind(row.kind)
      const Icon = row.kind === "stage" ? ArrowLeftRight : kind?.icon || ClipboardList
      const late = !row.done_at && isOverdue(row.due_at)
      return <li key={row.id} className={`flex items-start gap-3 rounded-xl border p-3 ${row.done_at ? "bg-slate-50/60 dark:bg-slate-900/40" : "bg-white dark:bg-slate-950"} ${late ? "border-rose-200" : ""}`}>
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${row.kind === "stage" ? "bg-slate-50 text-slate-700" : row.done_at ? "bg-slate-100 text-slate-500" : "bg-emerald-50 text-emerald-700"}`}><Icon className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <b className={`text-sm ${row.done_at && row.kind !== "stage" ? "text-slate-500 line-through decoration-slate-300" : ""}`}>{row.kind === "stage" ? row.subject : row.subject}</b>
            {row.kind !== "stage" && <span className="text-xs text-slate-500">{tr(kind?.name || "")}</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
            {row.due_at && row.kind !== "stage" && <span className={late ? "font-bold text-rose-600" : ""} dir="ltr">{dateTime(row.due_at)}</span>}
            {row.done_at && <span>{tr("أُنجز")} <span dir="ltr">{dateTime(row.done_at)}</span></span>}
            {row.owner_name && <span>{row.owner_name}</span>}
          </div>
          {row.notes && <p className="mt-1 whitespace-pre-line text-sm text-slate-600 dark:text-slate-300">{row.notes}</p>}
          {row.result && <p className="mt-1 text-sm text-emerald-700">{tr("النتيجة: ")}{row.result}</p>}
        </div>
        {row.kind !== "stage" && <div className="flex shrink-0 items-center gap-1">
          {row.kind !== "note" && <button type="button" title={row.done_at ? tr("إعادة فتح") : tr("تم الإنجاز")} onClick={() => onToggle(row)} className="grid h-8 w-8 place-items-center rounded-lg text-emerald-700 hover:bg-emerald-50">
            {row.done_at ? <CheckCircle2 className="h-5 w-5" /> : <Circle className="h-5 w-5" />}</button>}
          <button type="button" onClick={() => onEdit(row)} className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100">{tr("تعديل")}</button>
          <button type="button" title={tr("حذف")} onClick={() => onDelete(row)} className="grid h-8 w-8 place-items-center rounded-lg text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
        </div>}
      </li>
    })}
  </ol>
}
