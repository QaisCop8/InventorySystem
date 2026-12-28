"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Ban, CalendarClock, ChevronLeft, ChevronRight, LogIn, Pencil, Plus, RefreshCw, UserX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import {
  Badge, errorText, Field, HOS_SMALL_DIALOG_CLASS, hosGet, hosPost, INPUT_CLASS, matches, MiniTable, Notice, PatientPicker, ReasonDialog, type Row, SELECT_CLASS,
  shiftDay, todayIso, useHosSetup,
} from "@/components/hospitals/hos-shared"

// مواعيد العيادات (lib/hospital-scheduling.ts): يوم واحد لكل الأطباء أو طبيب محدد، حجز بفتحات الطبيب المتاحة (بلا تعارض)،
// الحضور يفتح تسجيلاً عند الطبيب برقم دور، عدم الحضور والإلغاء بسبب.
const APPT_STATUS: Record<string, string> = { booked: "محجوز", arrived: "حضر", cancelled: "ملغى", no_show: "لم يحضر" }
const APPT_TONE: Record<string, string> = {
  booked: "bg-slate-100 text-slate-800", arrived: "bg-emerald-100 text-emerald-800", cancelled: "bg-slate-200 text-slate-500", no_show: "bg-rose-100 text-rose-700",
}

function BookDialog({ open, initial, date, doctorId, onClose, onDone }: { open: boolean; initial: Row | null; date: string; doctorId: string; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState({ doctor_id: "", appt_date: date, start_time: "", duration_min: "", reason: "" })
  const [slots, setSlots] = useState<string[]>([])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setError("")
    if (initial) {
      setPatient({ id: initial.patient_id, full_name: initial.full_name, mrn: initial.mrn })
      setForm({ doctor_id: String(initial.doctor_id), appt_date: date, start_time: initial.start_time, duration_min: String(initial.duration_min), reason: initial.reason || "" })
    } else {
      setPatient(null)
      setForm({ doctor_id: doctorId, appt_date: date < todayIso() ? todayIso() : date, start_time: "", duration_min: "", reason: "" })
    }
  }, [open, initial, date, doctorId])
  useEffect(() => {
    if (!open || !form.doctor_id || !form.appt_date) { setSlots([]); return }
    hosGet<{ slots: string[] }>(`view=free-slots&doctor_id=${form.doctor_id}&date=${form.appt_date}&duration=${form.duration_min || ""}`)
      .then((r) => setSlots(r.slots)).catch(() => setSlots([]))
  }, [open, form.doctor_id, form.appt_date, form.duration_min])
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريض")); return }
    if (!form.doctor_id) { setError(tr("اختر الطبيب")); return }
    if (!form.start_time) { setError(tr("حدد وقت الموعد")); return }
    setBusy(true)
    try {
      const res = await hosPost<Row>({ action: "appointment", id: initial?.id || null, patient_id: patient.id, ...form })
      onDone(initial ? tr("تم تعديل الموعد") : `${tr("تم حجز الموعد")} ${res.appt_no || ""}`)
    } catch (cause) { setError(errorText(cause, tr("تعذر حجز الموعد"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><CalendarClock className="h-5 w-5 text-teal-600" />{initial ? tr("تعديل موعد") : tr("حجز موعد")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("المريض")} wide required>
            {initial ? <div className="rounded-md border bg-slate-50 px-2 py-1.5 text-sm dark:bg-slate-900"><b>{initial.full_name}</b> <span className="text-xs text-slate-500">{initial.mrn}</span></div>
              : <PatientPicker value={patient} onChange={setPatient} />}
          </Field>
          <Field label={tr("الطبيب")} required>
            <select className={SELECT_CLASS} value={form.doctor_id} onChange={(e) => setForm({ ...form, doctor_id: e.target.value, start_time: "" })}>
              <option value="" />{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}{d.specialty_name ? ` — ${d.specialty_name}` : ""}</option>)}
            </select>
          </Field>
          <Field label={tr("التاريخ")} required><input type="date" dir="ltr" className={INPUT_CLASS} value={form.appt_date} min={todayIso()} onChange={(e) => setForm({ ...form, appt_date: e.target.value, start_time: "" })} /></Field>
          <Field label={tr("الوقت")} required><input type="time" dir="ltr" className={INPUT_CLASS} value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} /></Field>
          <Field label={tr("المدة (دقيقة)")}><input type="number" dir="ltr" min={5} className={INPUT_CLASS} value={form.duration_min} placeholder={tr("الافتراضية")} onChange={(e) => setForm({ ...form, duration_min: e.target.value })} /></Field>
          {form.doctor_id && (
            <div className="sm:col-span-2">
              <div className="mb-1 text-xs font-bold text-slate-600">{tr("الأوقات المتاحة")}</div>
              {slots.length ? (
                <div className="flex max-h-36 flex-wrap gap-1 overflow-y-auto" dir="ltr">
                  {slots.map((slot) => (
                    <button key={slot} type="button" onClick={() => setForm({ ...form, start_time: slot })}
                      className={`rounded-md border px-2 py-1 text-xs font-semibold ${form.start_time === slot ? "border-teal-600 bg-teal-600 text-white" : "bg-white hover:border-teal-400 dark:bg-slate-950"}`}>{slot}</button>
                  ))}
                </div>
              ) : <p className="text-xs text-slate-500">{tr("لا أوقات متاحة ضمن دوام العيادات في هذا اليوم")}</p>}
            </div>
          )}
          <Field label={tr("سبب الزيارة")} wide><input className={INPUT_CLASS} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
          <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => { if (!busy) void save() }}><CalendarClock className="me-1.5 h-4 w-4" />{tr("حفظ الموعد")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function HosAppointments() {
  const { setup } = useHosSetup()
  const [date, setDate] = useState(todayIso())
  const [doctorId, setDoctorId] = useState("")
  const [status, setStatus] = useState("")
  const [search, setSearch] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [selected, setSelected] = useState<Row | null>(null)
  const [book, setBook] = useState<{ initial: Row | null } | null>(null)
  const [cancelling, setCancelling] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const load = useCallback(async () => {
    try {
      const res = await hosGet<{ rows: Row[] }>(`view=appointments&date=${date}&doctor_id=${doctorId}`)
      setRows(res.rows); setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل المواعيد"))) }
  }, [date, doctorId])
  useEffect(() => { void load() }, [load])

  const list = useMemo(() => rows.filter((r) => (!status || r.status === status) && matches(`${r.full_name} ${r.mrn} ${r.phone || ""} ${r.appt_no}`, search)), [rows, status, search])
  const counts = useMemo(() => Object.fromEntries(Object.keys(APPT_STATUS).map((key) => [key, rows.filter((r) => r.status === key).length])), [rows])
  const isToday = date === todayIso()

  const act = async (payload: Row, message: string) => {
    setError(""); setNotice("")
    try { const res = await hosPost<Row>(payload); setNotice(res?.visit_no ? `${message} — ${tr("تسجيل")} ${res.visit_no} · ${tr("الدور")} ${res.queue_no}` : message); await load() }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <CalendarClock className="h-5 w-5 text-teal-600" /><b>{tr("مواعيد العيادات")}</b>
        <div className="ms-2 flex items-center gap-1">
          <Button variant="outline" size="icon" className="h-9 w-9" title={tr("اليوم السابق")} onClick={() => setDate(shiftDay(date, -1))}><ChevronRight className="h-4 w-4 rtl:rotate-0 ltr:rotate-180" /></Button>
          <input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-40`)} value={date} onChange={(e) => setDate(e.target.value || todayIso())} />
          <Button variant="outline" size="icon" className="h-9 w-9" title={tr("اليوم التالي")} onClick={() => setDate(shiftDay(date, 1))}><ChevronLeft className="h-4 w-4 rtl:rotate-0 ltr:rotate-180" /></Button>
          {!isToday && <Button variant="ghost" size="sm" onClick={() => setDate(todayIso())}>{tr("اليوم")}</Button>}
        </div>
        <select className={cn(SELECT_CLASS, `w-48`)} value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
          <option value="">{tr("كل الأطباء")}</option>{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select className={cn(SELECT_CLASS, `w-32`)} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{tr("كل الحالات")}</option>{Object.entries(APPT_STATUS).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
        </select>
        <input className={cn(INPUT_CLASS, `w-48`)} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث بالاسم أو الملف أو الهاتف")} />
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setBook({ initial: null })}><Plus className="me-1.5 h-4 w-4" />{tr("حجز موعد")}</Button>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {Object.entries(APPT_STATUS).map(([key, label]) => (
          <span key={key} className={`rounded-full px-3 py-1 font-bold ${APPT_TONE[key]}`}>{tr(label)}: {counts[key] || 0}</span>
        ))}
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />

      <MiniTable rows={list} rowKey={(r) => r.id} selectedKey={selected?.id ?? null} onSelect={setSelected}
        onOpen={(r) => { if (r.status === "booked") setBook({ initial: r }) }} maxHeight="calc(100dvh - 15rem)"
        empty={tr("لا مواعيد في هذا اليوم")}
        columns={[
          { label: tr("الوقت"), render: (r) => <b dir="ltr">{r.start_time}</b> },
          { label: tr("المدة"), render: (r) => `${r.duration_min} ${tr("د")}` },
          { label: tr("المريض"), className: "w-full whitespace-normal", render: (r) => <span><b>{r.full_name}</b> <span className="text-xs text-slate-500">{r.mrn}{r.phone ? ` · ${r.phone}` : ""}</span>{r.reason && <span className="block text-xs text-slate-500">{r.reason}</span>}</span> },
          { label: tr("الطبيب"), render: (r) => r.doctor_name },
          { label: tr("الحالة"), render: (r) => <span title={r.cancel_reason || ""}><Badge value={r.status} labels={APPT_STATUS} tone={APPT_TONE[r.status]} /></span> },
          { label: tr("التسجيل"), render: (r) => (r.visit_no ? `${r.visit_no} · ${tr("دور")} ${r.queue_no}` : "") },
          {
            label: "", render: (r) => r.status !== "booked" ? null : (
              <div className="flex gap-1">
                {isToday && <Button size="sm" className="h-7 bg-teal-600 px-2 text-xs hover:bg-teal-700" onClick={(e) => { e.stopPropagation(); void act({ action: "appointment_checkin", id: r.id }, tr("تم تسجيل الحضور")) }}><LogIn className="me-1 h-3 w-3" />{tr("حضر")}</Button>}
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" title={tr("تعديل")} onClick={(e) => { e.stopPropagation(); setBook({ initial: r }) }}><Pencil className="h-3 w-3" /></Button>
                {date <= todayIso() && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" title={tr("لم يحضر")} onClick={(e) => { e.stopPropagation(); void act({ action: "appointment_status", id: r.id, status: "no_show" }, tr("سُجّل عدم الحضور")) }}><UserX className="h-3 w-3" /></Button>}
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-600" title={tr("إلغاء الموعد")} onClick={(e) => { e.stopPropagation(); setCancelling(r) }}><Ban className="h-3 w-3" /></Button>
              </div>
            ),
          },
        ]} />

      <BookDialog open={!!book} initial={book?.initial || null} date={date} doctorId={doctorId} onClose={() => setBook(null)}
        onDone={(message) => { setBook(null); setNotice(message); void load() }} />
      <ReasonDialog open={!!cancelling} title={`${tr("إلغاء موعد")} — ${cancelling?.full_name || ""}`} label={tr("سبب الإلغاء")} confirmLabel={tr("إلغاء الموعد")}
        onClose={() => setCancelling(null)}
        onSubmit={async (reason) => { await hosPost({ action: "appointment_status", id: cancelling!.id, status: "cancelled", reason }); setCancelling(null); setNotice(tr("تم إلغاء الموعد")); await load() }} />
    </div>
  )
}
