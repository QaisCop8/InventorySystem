"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, CalendarCheck2, CheckCircle2, ListOrdered, Pencil, Phone, Plus, RefreshCw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import {
  Badge, errorText, Field, fmtDate, fmtDateTime, HOS_SMALL_DIALOG_CLASS, hosGet, hosPost, INPUT_CLASS, MiniTable, Notice, PatientPicker, ReasonDialog, type Row, SELECT_CLASS,
  todayIso, useHosSetup,
} from "@/components/hospitals/hos-shared"

// قوائم الانتظار (lib/hospital-support.ts): عمليات/إدخال/إجراءات اختيارية بأولوية وهدف (14/42/180 يوماً من الإدراج)، الجدولة،
// سجل الاتصالات، الإنهاء أو الإزالة بسبب، والتجاوزات وعدد المنتظرين والوسيط حسب التخصص.
const KIND: Record<string, string> = { surgery: "عملية", admission: "إدخال", procedure: "إجراء" }
const STATUS: Record<string, string> = { waiting: "منتظر", scheduled: "مجدول", done: "تم", removed: "أُزيل" }
const TONE: Record<string, string> = { waiting: "bg-amber-100 text-amber-800", scheduled: "bg-slate-100 text-slate-800", done: "bg-emerald-100 text-emerald-800", removed: "bg-slate-200 text-slate-500" }
const PRIORITY: Record<number, string> = { 1: "عاجل (14 يوماً)", 2: "مستعجل (42 يوماً)", 3: "اعتيادي (180 يوماً)" }
const OUTCOMES: Record<string, string> = { reached: "تم التواصل", no_answer: "لم يرد", declined: "اعتذر/أجّل", wrong_number: "رقم خاطئ" }

function EntryDialog({ entry, onClose, onDone }: { entry: Row | null; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => {
    if (!entry) return
    setError("")
    setPatient(entry.id ? { id: entry.patient_id, full_name: entry.full_name, mrn: entry.mrn } : null)
    setForm(entry.id ? { ...entry } : { kind: "surgery", priority: 3, listed_on: todayIso() })
  }, [entry])
  if (!entry) return null
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريض")); return }
    try { await hosPost({ action: "waiting", ...form, patient_id: patient.id }); onDone(entry.id ? tr("تم تعديل القيد") : tr("أُدرج المريض في قائمة الانتظار")) }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><ListOrdered className="h-5 w-5 text-teal-600" />{entry.id ? tr("تعديل قيد انتظار") : tr("إدراج في قائمة الانتظار")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("المريض")} wide required>
            {entry.id ? <div className="rounded-md border bg-slate-50 px-2 py-1.5 text-sm dark:bg-slate-900"><b>{entry.full_name}</b> {entry.mrn}</div> : <PatientPicker value={patient} onChange={setPatient} />}
          </Field>
          <Field label={tr("الإجراء المطلوب")} wide required><input className={INPUT_CLASS} value={form.procedure_name || ""} onChange={(e) => setForm({ ...form, procedure_name: e.target.value })} /></Field>
          <Field label={tr("النوع")}>
            <select className={SELECT_CLASS} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          <Field label={tr("الأولوية")}>
            <select className={SELECT_CLASS} value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}>{Object.entries(PRIORITY).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          <Field label={tr("التخصص")}>
            <select className={SELECT_CLASS} value={form.specialty_id || ""} onChange={(e) => setForm({ ...form, specialty_id: e.target.value })}>
              <option value="" />{setup.specialties.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label={tr("الطبيب")}>
            <select className={SELECT_CLASS} value={form.doctor_id || ""} onChange={(e) => setForm({ ...form, doctor_id: e.target.value })}>
              <option value="" />{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          {!entry.id && <Field label={tr("تاريخ الإدراج")}><input type="date" dir="ltr" max={todayIso()} className={INPUT_CLASS} value={form.listed_on} onChange={(e) => setForm({ ...form, listed_on: e.target.value })} /></Field>}
          <Field label={tr("ملاحظات")} wide><input className={INPUT_CLASS} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
        {entry.id && <p className="text-xs text-slate-500">{tr("تغيير الأولوية يعيد حساب التاريخ المستهدف من تاريخ الإدراج")}</p>}
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void save()}>{tr("حفظ")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function ContactDialog({ entry, onClose, onDone }: { entry: Row | null; onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [form, setForm] = useState<Row>({ method: "phone", outcome: "reached", note: "", scheduled_for: "" })
  const [error, setError] = useState("")
  const load = useCallback(() => { if (entry) hosGet<{ rows: Row[] }>(`view=waiting-contacts&id=${entry.id}`).then((r) => setRows(r.rows)).catch(() => setRows([])) }, [entry])
  useEffect(() => { setError(""); setForm({ method: "phone", outcome: "reached", note: "", scheduled_for: "" }); load() }, [load])
  if (!entry) return null
  const run = async (payload: Row) => {
    setError("")
    try { await hosPost({ action: "waiting_action", id: entry.id, ...payload }); onDone(); if (payload.op === "contact") load(); else onClose() }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const open = ["waiting", "scheduled"].includes(entry.status)
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{entry.full_name} — {entry.procedure_name}</DialogTitle>
        <div className="text-sm text-slate-600">{entry.wl_no} · {entry.phone || tr("بلا هاتف")} · {tr("منتظر منذ")} {entry.waited_days} {tr("يوم")}</div>
        <FormErrorMessages error={error} />
        <div className="grid grid-cols-2 gap-2 rounded-xl border p-3 sm:grid-cols-4">
          <Field label={tr("الوسيلة")}>
            <select className={SELECT_CLASS} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}><option value="phone">{tr("هاتف")}</option><option value="sms">SMS</option><option value="visit">{tr("حضور")}</option></select>
          </Field>
          <Field label={tr("النتيجة")}>
            <select className={SELECT_CLASS} value={form.outcome} onChange={(e) => setForm({ ...form, outcome: e.target.value })}>{Object.entries(OUTCOMES).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          <div className="col-span-2"><Field label={tr("ملاحظة")}><input className={INPUT_CLASS} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field></div>
          <div className="col-span-2 flex justify-end sm:col-span-4"><Button size="sm" variant="outline" onClick={() => void run({ op: "contact", method: form.method, outcome: form.outcome, note: form.note })}><Phone className="me-1 h-4 w-4" />{tr("تسجيل اتصال")}</Button></div>
        </div>
        {open && (
          <div className="flex flex-wrap items-end gap-2 rounded-xl border p-3">
            <Field label={tr("جدولة في")}><input type="date" dir="ltr" min={todayIso()} className={INPUT_CLASS} value={form.scheduled_for} onChange={(e) => setForm({ ...form, scheduled_for: e.target.value })} /></Field>
            <Button size="sm" className="bg-emerald-700 hover:bg-emerald-800" onClick={() => void run({ op: "schedule", scheduled_for: form.scheduled_for })}><CalendarCheck2 className="me-1 h-4 w-4" />{tr("جدولة")}</Button>
            <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => void run({ op: "done" })}><CheckCircle2 className="me-1 h-4 w-4" />{tr("تم الإجراء")}</Button>
          </div>
        )}
        <MiniTable rows={rows} rowKey={(c) => c.id} maxHeight={220} empty={tr("لا اتصالات مسجلة")}
          columns={[{ label: tr("الوقت"), render: (c) => fmtDateTime(c.created_at) }, { label: tr("الوسيلة"), render: (c) => c.method }, { label: tr("النتيجة"), render: (c) => tr(OUTCOMES[c.outcome] || c.outcome) },
            { label: tr("ملاحظة"), className: "w-full whitespace-normal", render: (c) => c.note || "" }, { label: tr("بواسطة"), render: (c) => c.user_name || "" }]} />
      </DialogContent>
    </Dialog>
  )
}

export function HosWaitingList() {
  const { setup } = useHosSetup()
  const [data, setData] = useState<Row>({ rows: [], stats: [] })
  const [filters, setFilters] = useState({ status: "open", kind: "", specialty_id: "", search: "" })
  const [editing, setEditing] = useState<Row | null>(null)
  const [contactFor, setContactFor] = useState<Row | null>(null)
  const [removing, setRemoving] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try { setData(await hosGet<Row>(`view=waiting&status=${filters.status}&kind=${filters.kind}&specialty_id=${filters.specialty_id}&search=${encodeURIComponent(filters.search)}`)); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [filters])
  useEffect(() => { void load() }, [load])
  const breaches = (data.rows as Row[]).filter((r) => r.breach).length
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <ListOrdered className="h-5 w-5 text-teal-600" /><b>{tr("قوائم الانتظار")}</b>
        {breaches > 0 && <span className="flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-bold text-white"><AlertTriangle className="h-3 w-3" />{tr("تجاوز الهدف")}: {breaches}</span>}
        <select className={cn(SELECT_CLASS, `w-32`)} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="open">{tr("المفتوحة")}</option><option value="">{tr("الكل")}</option>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
        </select>
        <select className={cn(SELECT_CLASS, `w-28`)} value={filters.kind} onChange={(e) => setFilters({ ...filters, kind: e.target.value })}>
          <option value="">{tr("كل الأنواع")}</option>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
        </select>
        <select className={cn(SELECT_CLASS, `w-36`)} value={filters.specialty_id} onChange={(e) => setFilters({ ...filters, specialty_id: e.target.value })}>
          <option value="">{tr("كل التخصصات")}</option>{setup.specialties.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <input className={cn(INPUT_CLASS, `w-48`)} value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder={tr("بحث")} />
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setEditing({})}><Plus className="me-1.5 h-4 w-4" />{tr("إدراج مريض")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />
      {(data.stats as Row[]).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {(data.stats as Row[]).map((s) => (
            <div key={s.specialty} className="rounded-xl border bg-white px-3 py-1.5 text-sm dark:bg-slate-950">
              <b>{s.specialty}</b> <span className="text-slate-500">· {s.waiting} {tr("منتظر")} · {tr("الوسيط")} {s.median_wait} {tr("يوم")}</span>
              {Number(s.breaches) > 0 && <span className="ms-1 font-bold text-rose-600">· {s.breaches} {tr("تجاوز")}</span>}
            </div>
          ))}
        </div>
      )}
      <MiniTable rows={data.rows} rowKey={(r) => r.id} maxHeight="calc(100dvh - 15rem)" empty={tr("لا مرضى في قائمة الانتظار")}
        rowClass={(r) => (r.breach ? "bg-rose-50/70 dark:bg-rose-950/30" : "")} onOpen={(r) => setContactFor(r)}
        columns={[
          { label: tr("الرقم"), render: (r) => r.wl_no },
          { label: tr("الأولوية"), render: (r) => <span className={`rounded-md px-1.5 py-0.5 text-xs font-black ${r.priority === 1 ? "bg-rose-600 text-white" : r.priority === 2 ? "bg-amber-400 text-amber-950" : "bg-slate-200 text-slate-700"}`}>P{r.priority}</span> },
          { label: tr("المريض"), className: "whitespace-normal", render: (r) => <span><b>{r.full_name}</b> <span className="text-xs text-slate-500">{r.mrn} · {r.phone || ""}</span></span> },
          { label: tr("الإجراء"), className: "w-full whitespace-normal", render: (r) => <span>{r.procedure_name} <span className="text-xs text-slate-500">({tr(KIND[r.kind])}{r.specialty_name ? ` · ${r.specialty_name}` : ""}{r.doctor_name ? ` · ${r.doctor_name}` : ""})</span></span> },
          { label: tr("الإدراج"), render: (r) => fmtDate(r.listed_on) },
          { label: tr("الانتظار"), render: (r) => `${r.waited_days} ${tr("يوم")}` },
          { label: tr("الهدف"), render: (r) => <span className={r.breach ? "font-bold text-rose-600" : ""}>{fmtDate(r.target_date)}</span> },
          { label: tr("الحالة"), render: (r) => <span title={r.remove_reason || ""}><Badge value={r.status} labels={STATUS} tone={TONE[r.status]} />{r.scheduled_for ? <span className="ms-1 text-xs">{fmtDate(r.scheduled_for)}</span> : null}</span> },
          { label: tr("آخر اتصال"), render: (r) => (r.last_contact ? `${fmtDate(r.last_contact.created_at)} · ${tr(OUTCOMES[r.last_contact.outcome] || r.last_contact.outcome)}` : "") },
          { label: "", render: (r) => <div className="flex gap-1">
            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" title={tr("اتصال وجدولة")} onClick={() => setContactFor(r)}><Phone className="h-3 w-3" /></Button>
            {["waiting", "scheduled"].includes(r.status) && <>
              <Button size="sm" variant="outline" className="h-7 px-2 text-xs" title={tr("تعديل")} onClick={() => setEditing(r)}><Pencil className="h-3 w-3" /></Button>
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-600" title={tr("إزالة من القائمة")} onClick={() => setRemoving(r)}><Trash2 className="h-3 w-3" /></Button>
            </>}
          </div> },
        ]} />
      <EntryDialog entry={editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); setNotice(m); void load() }} />
      <ContactDialog entry={contactFor} onClose={() => setContactFor(null)} onDone={() => void load()} />
      <ReasonDialog open={!!removing} title={`${tr("إزالة من قائمة الانتظار")} — ${removing?.full_name || ""}`} label={tr("السبب")} confirmLabel={tr("إزالة")} onClose={() => setRemoving(null)}
        onSubmit={async (reason) => { await hosPost({ action: "waiting_action", id: removing!.id, op: "remove", reason }); setRemoving(null); setNotice(tr("أُزيل من القائمة")); await load() }} />
    </div>
  )
}
