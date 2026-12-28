"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { FlaskConical, PackageCheck, RefreshCw, RotateCcw, Send, ShieldAlert, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import {
  Badge, errorText, Field, fmtDate, fmtDateTime, HOS_SMALL_DIALOG_CLASS, HosTabs, hosGet, hosPost, INPUT_CLASS, MiniTable, Notice, type Row, SELECT_CLASS, todayIso, useHosSetup,
} from "@/components/hospitals/hos-shared"

// التعقيم المركزي (lib/hospital-support.ts): الأطقم وحالتها، دورة تعقيم (نفس الطريقة، المؤشر الكيميائي)، صرف المعقّم غير المنتهي
// لعملية أو قسم، الاسترجاع، نتيجة المؤشر الحيوي (الفشل يحجز الأطقم غير المستخدمة) وقائمة الاستدعاء.
const SET_STATUS: Record<string, string> = { dirty: "يحتاج تعقيم", sterile: "معقّم", issued: "مصروف", quarantine: "محجوز" }
const SET_TONE: Record<string, string> = { dirty: "bg-amber-100 text-amber-800", sterile: "bg-emerald-100 text-emerald-800", issued: "bg-slate-100 text-slate-800", quarantine: "bg-rose-100 text-rose-700" }
const METHOD: Record<string, string> = { steam: "بخار", eto: "أكسيد الإيثيلين", plasma: "بلازما" }
const BIO: Record<string, string> = { pending: "بانتظار النتيجة", pass: "سليم", fail: "فشل" }

function CycleDialog({ open, sets, onClose, onDone }: { open: boolean; sets: Row[]; onClose: () => void; onDone: (message: string) => void }) {
  const [method, setMethod] = useState("steam")
  const [chosen, setChosen] = useState<number[]>([])
  const [form, setForm] = useState<Row>({ machine: "", chem_ok: "", notes: "" })
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setChosen([]); setForm({ machine: "", chem_ok: "", notes: "" }); setError("") } }, [open])
  const ready = sets.filter((s) => ["dirty", "quarantine"].includes(s.status) && s.method === method)
  const save = async () => {
    setError("")
    if (!chosen.length) { setError(tr("اختر الأطقم")); return }
    if (form.chem_ok === "") { setError(tr("حدد نتيجة المؤشر الكيميائي")); return }
    try {
      const res = await hosPost<Row>({ action: "cssd_cycle", method, set_ids: chosen, machine: form.machine, chem_ok: form.chem_ok === "1", notes: form.notes })
      onDone(res.passed ? `${tr("نجحت الدورة")} ${res.cycle_no} — ${tr("الأطقم معقّمة")}` : `${tr("فشلت الدورة")} ${res.cycle_no} — ${tr("الأطقم ما زالت بحاجة لتعقيم")}`)
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><ShieldCheck className="h-5 w-5 text-teal-600" />{tr("دورة تعقيم")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tr("الطريقة")}>
            <select className={SELECT_CLASS} value={method} onChange={(e) => { setMethod(e.target.value); setChosen([]) }}>{Object.entries(METHOD).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          <Field label={tr("الجهاز")}><input className={INPUT_CLASS} value={form.machine} onChange={(e) => setForm({ ...form, machine: e.target.value })} /></Field>
          <Field label={tr("المؤشر الكيميائي")} required>
            <select className={SELECT_CLASS} value={form.chem_ok} onChange={(e) => setForm({ ...form, chem_ok: e.target.value })}><option value="" /><option value="1">{tr("سليم")}</option><option value="0">{tr("فشل")}</option></select>
          </Field>
        </div>
        <Field label={`${tr("الأطقم")} (${chosen.length})`} required>
          <div className="grid max-h-60 gap-1 overflow-y-auto sm:grid-cols-2">
            {!ready.length && <p className="text-sm text-slate-500">{tr("لا أطقم تحتاج تعقيماً بهذه الطريقة")}</p>}
            {ready.map((s) => (
              <label key={s.id} className="flex items-center gap-2 rounded-lg border px-2 py-1.5 text-sm">
                <input type="checkbox" checked={chosen.includes(Number(s.id))} onChange={(e) => setChosen(e.target.checked ? [...chosen, Number(s.id)] : chosen.filter((x) => x !== Number(s.id)))} />
                <b>{s.code}</b> {s.name}{s.status === "quarantine" && <span className="text-xs text-rose-600">({tr("محجوز")})</span>}
              </label>
            ))}
          </div>
        </Field>
        <Field label={tr("ملاحظات")}><input className={INPUT_CLASS} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void save()}>{tr("تسجيل الدورة")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function IssueDialog({ set, onClose, onDone }: { set: Row | null; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [surgeries, setSurgeries] = useState<Row[]>([])
  const [target, setTarget] = useState({ surgery_id: "", department_id: "" })
  const [error, setError] = useState("")
  useEffect(() => {
    if (!set) return
    setTarget({ surgery_id: "", department_id: "" }); setError("")
    hosGet<Row>(`view=surgery-board&date=${todayIso()}`).then((r) => setSurgeries((r.rows || []).filter((s: Row) => ["scheduled", "in_progress"].includes(s.status)))).catch(() => setSurgeries([]))
  }, [set])
  if (!set) return null
  const save = async () => {
    setError("")
    try { await hosPost({ action: "cssd_issue", id: set.id, ...target }); onDone(`${tr("صُرف الطقم")} ${set.code}`) } catch (cause) { setError(errorText(cause, tr("تعذر الصرف"))) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{tr("صرف طقم")} — {set.code} {set.name}</DialogTitle>
        <div className="text-sm text-slate-600">{tr("معقّم حتى")} <b>{fmtDate(set.sterile_until)}</b> · {tr("الدورة")} {set.cycle_no}</div>
        <FormErrorMessages error={error} />
        <Field label={tr("عملية اليوم")}>
          <select className={SELECT_CLASS} value={target.surgery_id} onChange={(e) => setTarget({ surgery_id: e.target.value, department_id: "" })}>
            <option value="" />{surgeries.map((s) => <option key={s.id} value={s.id}>{s.start_time} · {s.room_name} · {s.procedure_name} — {s.full_name}</option>)}
          </select>
        </Field>
        <Field label={tr("أو قسم")}>
          <select className={SELECT_CLASS} value={target.department_id} onChange={(e) => setTarget({ surgery_id: "", department_id: e.target.value })}>
            <option value="" />{setup.departments.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void save()}><Send className="me-1 h-4 w-4" />{tr("صرف")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

export function HosCssd() {
  const [tab, setTab] = useState<"sets" | "cycles">("sets")
  const [board, setBoard] = useState<Row>({ sets: [], cycles: [], open_issues: 0 })
  const [statusFilter, setStatusFilter] = useState("")
  const [cycleOpen, setCycleOpen] = useState(false)
  const [issueFor, setIssueFor] = useState<Row | null>(null)
  const [recall, setRecall] = useState<{ cycle: Row; rows: Row[] } | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => { try { setBoard(await hosGet<Row>("view=cssd-board")); setError("") } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) } }, [])
  useEffect(() => { void load() }, [load])
  const act = async (payload: Row, message: string) => {
    setError(""); setNotice("")
    try { const res = await hosPost<Row>(payload); setNotice(res?.quarantined != null && res.quarantined > 0 ? `${message} — ${tr("حُجز")} ${res.quarantined} ${tr("طقم")}` : message); await load() }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const showRecall = async (cycle: Row) => { try { setRecall({ cycle, rows: (await hosGet<{ rows: Row[] }>(`view=cssd-recall&id=${cycle.id}`)).rows }) } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) } }
  const sets = (board.sets as Row[]).filter((s) => !statusFilter || s.status === statusFilter)
  const counts = useMemo(() => Object.fromEntries(Object.keys(SET_STATUS).map((k) => [k, (board.sets as Row[]).filter((s) => s.status === k).length])), [board.sets])

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <ShieldCheck className="h-5 w-5 text-teal-600" /><b>{tr("التعقيم المركزي")}</b>
        <HosTabs value={tab} onChange={setTab} tabs={[{ key: "sets", label: tr("الأطقم"), count: (board.sets as Row[]).length }, { key: "cycles", label: tr("الدورات") }]} />
        {tab === "sets" && Object.entries(SET_STATUS).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setStatusFilter(statusFilter === k ? "" : k)} className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${SET_TONE[k]} ${statusFilter === k ? "ring-2 ring-slate-700" : ""}`}>{tr(l)}: {counts[k] || 0}</button>
        ))}
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setCycleOpen(true)}><FlaskConical className="me-1.5 h-4 w-4" />{tr("دورة تعقيم")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />
      {tab === "sets" && (
        <MiniTable rows={sets} rowKey={(s) => s.id} maxHeight="calc(100dvh - 12rem)" empty={tr("لا أطقم — عرّفها من إعدادات وتعريفات المستشفى")}
          columns={[
            { label: tr("الرمز"), render: (s) => <b>{s.code}</b> },
            { label: tr("الطقم"), className: "w-full", render: (s) => <span>{s.name} <span className="text-xs text-slate-500">{s.department_name || ""}</span></span> },
            { label: tr("الطريقة"), render: (s) => tr(METHOD[s.method] || s.method) },
            { label: tr("الحالة"), render: (s) => <Badge value={s.status} labels={SET_STATUS} tone={SET_TONE[s.status]} /> },
            { label: tr("معقّم حتى"), render: (s) => (s.status === "sterile" ? <span className={Number(s.days_left) <= 2 ? "font-bold text-amber-600" : ""}>{fmtDate(s.sterile_until)}</span> : "") },
            { label: tr("الدورة"), render: (s) => s.cycle_no || "" },
            { label: tr("مصروف إلى"), render: (s) => (s.open_issue ? (s.open_issue.surgery_no ? `${s.open_issue.surgery_no} — ${s.open_issue.patient_name}` : s.open_issue.to_department) : "") },
            { label: "", render: (s) => s.status === "sterile" ? <Button size="sm" className="h-7 bg-teal-600 px-2 text-xs hover:bg-teal-700" onClick={() => setIssueFor(s)}><Send className="me-1 h-3 w-3" />{tr("صرف")}</Button>
              : s.status === "issued" ? <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void act({ action: "cssd_return", id: s.id }, `${tr("استُرجع الطقم")} ${s.code}`)}><RotateCcw className="me-1 h-3 w-3" />{tr("استرجاع")}</Button> : null },
          ]} />
      )}
      {tab === "cycles" && (
        <MiniTable rows={board.cycles} rowKey={(c) => c.id} maxHeight="calc(100dvh - 12rem)" empty={tr("لا دورات")}
          rowClass={(c) => (c.bio_result === "fail" ? "bg-rose-50/70 dark:bg-rose-950/30" : "")}
          columns={[
            { label: tr("الدورة"), render: (c) => <b>{c.cycle_no}</b> }, { label: tr("الوقت"), render: (c) => fmtDateTime(c.created_at) },
            { label: tr("الطريقة"), render: (c) => tr(METHOD[c.method] || c.method) }, { label: tr("الجهاز"), render: (c) => c.machine || "" },
            { label: tr("الأطقم"), render: (c) => c.sets },
            { label: tr("الكيميائي"), render: (c) => (c.chem_ok ? <span className="text-emerald-700">✓</span> : <span className="font-bold text-rose-600">✗</span>) },
            { label: tr("الحيوي"), render: (c) => (c.status === "passed" ? <Badge value={c.bio_result} labels={BIO} tone={c.bio_result === "fail" ? "bg-rose-100 text-rose-700" : c.bio_result === "pass" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"} /> : "") },
            { label: tr("بواسطة"), className: "w-full", render: (c) => c.user_name || "" },
            { label: "", render: (c) => <div className="flex gap-1">
              {c.status === "passed" && c.bio_result === "pending" && <>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs text-emerald-700" onClick={() => void act({ action: "cssd_bio", id: c.id, pass: true }, tr("المؤشر الحيوي سليم"))}><PackageCheck className="me-1 h-3 w-3" />{tr("سليم")}</Button>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs text-rose-600" onClick={() => void act({ action: "cssd_bio", id: c.id, pass: false }, tr("فشل المؤشر الحيوي"))}><ShieldAlert className="me-1 h-3 w-3" />{tr("فشل")}</Button>
              </>}
              {c.bio_result === "fail" && <Button size="sm" className="h-7 bg-rose-600 px-2 text-xs hover:bg-rose-700" onClick={() => void showRecall(c)}>{tr("قائمة الاستدعاء")}</Button>}
            </div> },
          ]} />
      )}
      <CycleDialog open={cycleOpen} sets={board.sets} onClose={() => setCycleOpen(false)} onDone={(m) => { setCycleOpen(false); setNotice(m); void load() }} />
      <IssueDialog set={issueFor} onClose={() => setIssueFor(null)} onDone={(m) => { setIssueFor(null); setNotice(m); void load() }} />
      {recall && (
        <Dialog open onOpenChange={(v) => { if (!v) setRecall(null) }}>
          <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()}>
            <DialogTitle className="flex items-center gap-2 font-bold text-rose-700"><ShieldAlert className="h-5 w-5" />{tr("قائمة الاستدعاء")} — {recall.cycle.cycle_no}</DialogTitle>
            <p className="text-sm text-slate-600">{tr("أطقم هذه الدورة التي صُرفت — المرضى والعمليات التي استُخدمت فيها")}</p>
            <MiniTable rows={recall.rows} rowKey={(r) => r.id} maxHeight={380} empty={tr("لم يُصرف أي طقم من هذه الدورة")}
              columns={[
                { label: tr("الطقم"), render: (r) => r.code }, { label: tr("الصرف"), render: (r) => fmtDateTime(r.issued_at) },
                { label: tr("العملية"), className: "w-full whitespace-normal", render: (r) => (r.surgery_no ? `${r.surgery_no} — ${r.procedure_name}` : r.department_name || "") },
                { label: tr("المريض"), render: (r) => (r.patient_name ? `${r.patient_name} (${r.mrn})` : "") }, { label: tr("الهاتف"), render: (r) => r.phone || "" },
              ]} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
