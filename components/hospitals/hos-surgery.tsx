"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Ban, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, FileText, LayoutGrid, Pencil, Play, Plus, Printer, RefreshCw, Scissors } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { ReportGrid } from "@/components/reports/report-grid"
import {
  Badge, errorText, esc, Field, fmtDate, fmtDateTime, HOS_SMALL_DIALOG_CLASS, hosGet, hosPost, INPUT_CLASS, money, Notice, PatientPicker, printHtml, ReasonDialog,
  type Row, SELECT_CLASS, shiftDay, todayIso, useHosSetup,
} from "@/components/hospitals/hos-shared"

// العمليات الجراحية (lib/hospital-scheduling.ts): لوحة اليوم حسب غرف العمليات، الجدولة بمنع تعارض الغرفة والجرّاح، البدء والإنهاء
// (تقرير العملية إجباري ⇐ أجرة العملية بند على تسجيل المريض: إدخاله إن كان منوَّماً أو تسجيل «عملية يومية» يُقبض من مكتب التسجيل).
const SURGERY_STATUS: Record<string, string> = { scheduled: "مجدولة", in_progress: "جارية", done: "منتهية", cancelled: "ملغاة" }
const SURGERY_TONE: Record<string, string> = {
  scheduled: "bg-slate-100 text-slate-800", in_progress: "bg-amber-100 text-amber-800", done: "bg-emerald-100 text-emerald-800", cancelled: "bg-slate-200 text-slate-500",
}
const CARD_TONE: Record<string, string> = {
  scheduled: "border-slate-200 bg-slate-50 dark:bg-slate-800/40", in_progress: "border-amber-400 bg-amber-50 dark:bg-amber-950/40",
  done: "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40", cancelled: "border-slate-200 bg-slate-50 opacity-60 dark:bg-slate-900",
}
const ANESTHESIA: Record<string, string> = { general: "تخدير عام", spinal: "تخدير نصفي", epidural: "فوق الجافية", regional: "تخدير موضعي ناحي", local: "تخدير موضعي", sedation: "تهدئة" }
const PRIORITY: Record<string, string> = { elective: "اختيارية", urgent: "مستعجلة", emergency: "طارئة" }

const EMPTY = { room_id: "", surgeon_id: "", assistant_id: "", anesthetist_id: "", anesthesia_type: "general", procedure_name: "", service_id: "", fee: "", surg_date: "", start_time: "", duration_min: "60", priority: "elective" }

function ScheduleDialog({ open, initial, date, onClose, onDone }: { open: boolean; initial: Row | null; date: string; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>(EMPTY)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setError("")
    if (initial) {
      setPatient({ id: initial.patient_id, full_name: initial.full_name, mrn: initial.mrn })
      const pick = (key: string) => (initial[key] == null ? "" : String(initial[key]))
      setForm({ ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((key) => [key, pick(key)])), surg_date: fmtDate(initial.surg_date) })
    } else {
      setPatient(null)
      setForm({ ...EMPTY, surg_date: date < todayIso() ? todayIso() : date, room_id: String(setup.or_rooms?.find((r) => r.is_active)?.id || "") })
    }
  }, [open, initial, date]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Row) => setForm((f) => ({ ...f, ...patch }))
  const pickService = (serviceId: string) => {
    const service = setup.services.find((s) => String(s.id) === serviceId)
    set({ service_id: serviceId, ...(service ? { fee: String(service.price ?? ""), procedure_name: form.procedure_name || service.name } : {}) })
  }
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريض")); return }
    if (!String(form.procedure_name).trim()) { setError(tr("اكتب اسم العملية")); return }
    setBusy(true)
    try {
      const res = await hosPost<Row>({ action: "surgery", id: initial?.id || null, patient_id: patient.id, ...form })
      onDone(initial ? tr("تم تعديل العملية") : `${tr("جُدولت العملية")} ${res.surgery_no || ""}`)
    } catch (cause) { setError(errorText(cause, tr("تعذر جدولة العملية"))) } finally { setBusy(false) }
  }
  const doctors = setup.doctors.filter((d) => d.is_active)
  const doctorSelect = (key: string, blank = true) => (
    <select className={SELECT_CLASS} value={form[key]} onChange={(e) => set({ [key]: e.target.value })}>
      {blank && <option value="" />}{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}{d.specialty_name ? ` — ${d.specialty_name}` : ""}</option>)}
    </select>
  )
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><Scissors className="h-5 w-5 text-teal-600" />{initial ? tr("تعديل عملية") : tr("جدولة عملية")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("المريض")} wide required>
            {initial ? <div className="rounded-md border bg-slate-50 px-2 py-1.5 text-sm dark:bg-slate-900"><b>{initial.full_name}</b> <span className="text-xs text-slate-500">{initial.mrn}</span></div>
              : <PatientPicker value={patient} onChange={setPatient} />}
          </Field>
          {patient?.allergies && <div className="sm:col-span-2"><Notice tone="warn" text={`${tr("حساسية")}: ${patient.allergies}`} /></div>}
          <Field label={tr("خدمة العملية (التسعير)")}>
            <select className={SELECT_CLASS} value={form.service_id} onChange={(e) => pickService(e.target.value)}>
              <option value="">{tr("بلا خدمة — أجرة يدوية")}</option>{setup.services.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.name} — {money(s.price)}</option>)}
            </select>
          </Field>
          <Field label={tr("أجرة العملية")}><input type="number" dir="ltr" min={0} className={INPUT_CLASS} value={form.fee} onChange={(e) => set({ fee: e.target.value })} /></Field>
          <Field label={tr("اسم العملية")} wide required><input className={INPUT_CLASS} value={form.procedure_name} onChange={(e) => set({ procedure_name: e.target.value })} /></Field>
          <Field label={tr("غرفة العمليات")} required>
            <select className={SELECT_CLASS} value={form.room_id} onChange={(e) => set({ room_id: e.target.value })}>
              <option value="" />{(setup.or_rooms || []).filter((r) => r.is_active).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field label={tr("الأولوية")}>
            <select className={SELECT_CLASS} value={form.priority} onChange={(e) => set({ priority: e.target.value })}>
              {Object.entries(PRIORITY).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
            </select>
          </Field>
          <Field label={tr("التاريخ")} required><input type="date" dir="ltr" className={INPUT_CLASS} value={form.surg_date} onChange={(e) => set({ surg_date: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={tr("وقت البدء")} required><input type="time" dir="ltr" className={INPUT_CLASS} value={form.start_time} onChange={(e) => set({ start_time: e.target.value })} /></Field>
            <Field label={tr("المدة (دقيقة)")}><input type="number" dir="ltr" min={10} className={INPUT_CLASS} value={form.duration_min} onChange={(e) => set({ duration_min: e.target.value })} /></Field>
          </div>
          <Field label={tr("الجرّاح")} required>{doctorSelect("surgeon_id")}</Field>
          <Field label={tr("مساعد الجرّاح")}>{doctorSelect("assistant_id")}</Field>
          <Field label={tr("طبيب التخدير")}>{doctorSelect("anesthetist_id")}</Field>
          <Field label={tr("نوع التخدير")}>
            <select className={SELECT_CLASS} value={form.anesthesia_type} onChange={(e) => set({ anesthesia_type: e.target.value })}>
              <option value="" />{Object.entries(ANESTHESIA).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
            </select>
          </Field>
        </div>
        {!(setup.or_rooms || []).length && <Notice tone="warn" text={tr("لا غرف عمليات — عرّفها من إعدادات وتعريفات المستشفى")} />}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
          <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => { if (!busy) void save() }}><Scissors className="me-1.5 h-4 w-4" />{tr("حفظ")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function printOperativeReport(s: Row) {
  printHtml(`${tr("تقرير عملية")} ${s.surgery_no}`, `
    <h1>${esc(tr("تقرير العملية"))} — ${esc(s.surgery_no)}</h1>
    <div class="meta"><span><b>${esc(tr("المريض"))}:</b> ${esc(s.full_name)} (${esc(s.mrn)})</span><span><b>${esc(tr("العمر"))}:</b> ${esc(s.age ?? "")}</span>
      <span><b>${esc(tr("فصيلة الدم"))}:</b> ${esc(s.blood_type || "")}</span><span><b>${esc(tr("التاريخ"))}:</b> ${esc(fmtDate(s.surg_date))}</span></div>
    <table><tr><th>${esc(tr("العملية"))}</th><td>${esc(s.procedure_name)}</td></tr>
      <tr><th>${esc(tr("الجرّاح"))}</th><td>${esc(s.surgeon_name)}</td></tr><tr><th>${esc(tr("المساعد"))}</th><td>${esc(s.assistant_name || "")}</td></tr>
      <tr><th>${esc(tr("التخدير"))}</th><td>${esc(tr(ANESTHESIA[s.anesthesia_type] || s.anesthesia_type || ""))} ${s.anesthetist_name ? "— " + esc(s.anesthetist_name) : ""}</td></tr>
      <tr><th>${esc(tr("الغرفة"))}</th><td>${esc(s.room_name)}</td></tr>
      <tr><th>${esc(tr("البدء / الانتهاء"))}</th><td>${esc(fmtDateTime(s.started_at))} — ${esc(fmtDateTime(s.ended_at))}</td></tr></table>
    <h3>${esc(tr("وصف العملية"))}</h3><div style="white-space:pre-wrap;border:1px solid #d6e0e3;padding:10px;min-height:160px">${esc(s.operative_note || "")}</div>
    <p class="muted" style="margin-top:40px">${esc(tr("توقيع الجرّاح"))}: ____________________</p>`)
}

export function HosSurgery() {
  const [view, setView] = useState<"board" | "list">("board")
  const [date, setDate] = useState(todayIso())
  const [board, setBoard] = useState<{ rooms: Row[]; rows: Row[] }>({ rooms: [], rows: [] })
  const [rows, setRows] = useState<Row[]>([])
  const [filters, setFilters] = useState({ from: shiftDay(todayIso(), -30), to: todayIso(), status: "" })
  const [schedule, setSchedule] = useState<{ initial: Row | null } | null>(null)
  const [noteFor, setNoteFor] = useState<Row | null>(null)
  const [cancelFor, setCancelFor] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const loadBoard = useCallback(async () => {
    try { setBoard(await hosGet(`view=surgery-board&date=${date}`)); setError("") } catch (cause) { setError(errorText(cause, tr("تعذر تحميل العمليات"))) }
  }, [date])
  const loadList = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=surgeries&from=${filters.from}&to=${filters.to}&status=${filters.status}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل العمليات"))) }
  }, [filters])
  useEffect(() => { if (view === "board") void loadBoard() }, [view, loadBoard])
  useEffect(() => { if (view === "list") void loadList() }, [view, loadList])
  const refresh = () => (view === "board" ? void loadBoard() : void loadList())

  const status = async (s: Row, next: string, message: string, extra: Row = {}) => {
    setError(""); setNotice("")
    await hosPost({ action: "surgery_status", id: s.id, status: next, ...extra })
    setNotice(message); refresh()
  }
  const run = (fn: () => Promise<void>) => { fn().catch((cause) => setError(errorText(cause, tr("تعذر الحفظ")))) }
  const openFull = async (id: number, action: (s: Row) => void) => { try { action(await hosGet<Row>(`view=surgery&id=${id}`)) } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) } }

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Scissors className="h-5 w-5 text-teal-600" /><b>{tr("العمليات الجراحية")}</b>
        <div className="ms-2 flex overflow-hidden rounded-md border text-sm">
          <button type="button" className={`px-3 py-1.5 ${view === "board" ? "bg-teal-600 text-white" : ""}`} onClick={() => setView("board")}><LayoutGrid className="me-1 inline h-4 w-4" />{tr("لوحة الغرف")}</button>
          <button type="button" className={`px-3 py-1.5 ${view === "list" ? "bg-teal-600 text-white" : ""}`} onClick={() => setView("list")}><ClipboardList className="me-1 inline h-4 w-4" />{tr("سجل العمليات")}</button>
        </div>
        {view === "board" ? (
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => setDate(shiftDay(date, -1))}><ChevronRight className="h-4 w-4" /></Button>
            <input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-40`)} value={date} onChange={(e) => setDate(e.target.value || todayIso())} />
            <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => setDate(shiftDay(date, 1))}><ChevronLeft className="h-4 w-4" /></Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1">
            <input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-36`)} value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
            <input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-36`)} value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
            <select className={cn(SELECT_CLASS, `w-32`)} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">{tr("كل الحالات")}</option>{Object.entries(SURGERY_STATUS).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
            </select>
          </div>
        )}
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={refresh}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setSchedule({ initial: null })}><Plus className="me-1.5 h-4 w-4" />{tr("جدولة عملية")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />

      {view === "board" && (
        <div className="grid gap-3 md:grid-cols-[repeat(auto-fit,minmax(18rem,1fr))]">
          {!board.rooms.length && <div className="rounded-xl border border-dashed bg-white p-10 text-center text-slate-500 dark:bg-slate-950">{tr("لا غرف عمليات — عرّفها من إعدادات وتعريفات المستشفى")}</div>}
          {board.rooms.map((room) => {
            const list = board.rows.filter((s) => s.room_id === room.id)
            return (
              <section key={room.id} className="flex flex-col gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
                <div className="flex items-center gap-2"><b>{room.name}</b><span className="text-xs text-slate-500">{list.filter((s) => s.status !== "cancelled").length} {tr("عملية")}</span></div>
                {!list.length && <p className="py-6 text-center text-xs text-slate-400">{tr("لا عمليات")}</p>}
                {list.map((s) => (
                  <div key={s.id} className={`grid gap-1 rounded-lg border-2 p-2 text-sm ${CARD_TONE[s.status]}`}>
                    <div className="flex items-center gap-2"><b dir="ltr">{s.start_time}</b><span className="text-xs text-slate-500">{s.duration_min} {tr("د")}</span>
                      <span className="grow" /><Badge value={s.status} labels={SURGERY_STATUS} tone={SURGERY_TONE[s.status]} /></div>
                    <b>{s.procedure_name}</b>
                    <div className="text-xs text-slate-700 dark:text-slate-300">{s.full_name} · {s.mrn}{s.admission_no ? ` · ${s.admission_no}` : ` · ${tr("عملية يومية")}`}</div>
                    <div className="text-xs text-slate-600">{tr("الجرّاح")}: {s.surgeon_name}{s.anesthetist_name ? ` · ${tr("التخدير")}: ${s.anesthetist_name}` : ""}</div>
                    {s.priority !== "elective" && <div className="text-xs font-bold text-rose-600">{tr(PRIORITY[s.priority])}</div>}
                    {s.allergies && <div className="text-xs font-bold text-rose-600">{tr("حساسية")}: {s.allergies}</div>}
                    <div className="mt-1 flex flex-wrap gap-1">
                      {s.status === "scheduled" && <>
                        <Button size="sm" className="h-7 bg-amber-500 px-2 text-xs hover:bg-amber-600" onClick={() => run(() => status(s, "in_progress", tr("بدأت العملية")))}><Play className="me-1 h-3 w-3" />{tr("بدء")}</Button>
                        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void openFull(s.id, (full) => setSchedule({ initial: full }))}><Pencil className="h-3 w-3" /></Button>
                      </>}
                      {s.status === "in_progress" && <Button size="sm" className="h-7 bg-emerald-600 px-2 text-xs hover:bg-emerald-700" onClick={() => setNoteFor({ ...s, mode: "finish" })}><CheckCircle2 className="me-1 h-3 w-3" />{tr("إنهاء وتقرير")}</Button>}
                      {s.status === "done" && <>
                        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void openFull(s.id, (full) => setNoteFor({ ...full, mode: "edit" }))}><FileText className="me-1 h-3 w-3" />{tr("التقرير")}</Button>
                        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void openFull(s.id, printOperativeReport)}><Printer className="h-3 w-3" /></Button>
                      </>}
                      {(s.status === "scheduled" || s.status === "in_progress") && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-600" onClick={() => setCancelFor(s)}><Ban className="h-3 w-3" /></Button>}
                    </div>
                  </div>
                ))}
              </section>
            )
          })}
        </div>
      )}

      {view === "list" && (
        <ReportGrid rows={rows} height="calc(100dvh - 12rem)" onRowDoubleClick={(r: Row) => { if (r.status === "done") void openFull(r.id, printOperativeReport) }}
          columns={[
            { key: "surgery_no", label: tr("الرقم"), width: 100 },
            { key: "surg_date", label: tr("التاريخ"), width: 100, value: (r: Row) => fmtDate(r.surg_date) },
            { key: "start_time", label: tr("الوقت"), width: 70 },
            { key: "full_name", label: tr("المريض"), width: 190 },
            { key: "mrn", label: tr("رقم الملف"), width: 90 },
            { key: "procedure_name", label: tr("العملية"), width: 220 },
            { key: "room_name", label: tr("الغرفة"), width: 110 },
            { key: "surgeon_name", label: tr("الجرّاح"), width: 150 },
            { key: "fee", label: tr("الأجرة"), width: 90, type: "number" },
            { key: "status", label: tr("الحالة"), width: 90, value: (r: Row) => tr(SURGERY_STATUS[r.status] || r.status) },
            { key: "cancel_reason", label: tr("سبب الإلغاء"), width: 180 },
          ]} />
      )}

      <ScheduleDialog open={!!schedule} initial={schedule?.initial || null} date={date} onClose={() => setSchedule(null)}
        onDone={(message) => { setSchedule(null); setNotice(message); refresh() }} />
      <ReasonDialog open={!!noteFor} multiline initial={noteFor?.operative_note || ""}
        title={`${noteFor?.mode === "finish" ? tr("إنهاء العملية") : tr("تقرير العملية")} — ${noteFor?.procedure_name || ""}`} label={tr("تقرير العملية (الإجراء، الموجودات، المضاعفات، التعليمات)")}
        confirmLabel={noteFor?.mode === "finish" ? tr("إنهاء العملية") : tr("حفظ التقرير")} onClose={() => setNoteFor(null)}
        onSubmit={async (note) => {
          if (noteFor!.mode === "finish") await status(noteFor!, "done", tr("انتهت العملية وأُضيفت أجرتها لبنود المريض"), { operative_note: note })
          else { await hosPost({ action: "surgery_note", id: noteFor!.id, operative_note: note }); setNotice(tr("تم حفظ تقرير العملية")) }
          setNoteFor(null)
        }} />
      <ReasonDialog open={!!cancelFor} title={`${tr("إلغاء العملية")} — ${cancelFor?.procedure_name || ""}`} label={tr("سبب الإلغاء")} confirmLabel={tr("إلغاء العملية")}
        onClose={() => setCancelFor(null)}
        onSubmit={async (reason) => { await status(cancelFor!, "cancelled", tr("أُلغيت العملية"), { reason }); setCancelFor(null) }} />
    </div>
  )
}
