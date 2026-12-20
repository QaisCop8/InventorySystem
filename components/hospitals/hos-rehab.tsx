"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Accessibility, CheckCircle2, Plus, RefreshCw, UserX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { ReportGrid } from "@/components/reports/report-grid"
import {
  Badge, errorText, Field, fmtDate, HOS_MID_DIALOG_CLASS, HOS_SMALL_DIALOG_CLASS, hosGet, hosPost, INPUT_CLASS, money, MiniTable, Notice, PatientPicker, type Row, SELECT_CLASS,
  shiftDay, todayIso, useHosSetup,
} from "@/components/hospitals/hos-shared"

// التأهيل والعلاج الطبيعي (lib/hospital-care.ts): خطة بإحالة وأهداف وعدد جلسات، جلسات حضور (الألم قبل/بعد، درجة الوظيفة ⇐ بند مالي) أو غياب،
// الإغلاق بالنتيجة والدرجات النهائية، ومؤشرات: نسبة الغياب، متوسط انخفاض الألم، نسبة تحقيق الأهداف.
const DISCIPLINE: Record<string, string> = { physio: "علاج طبيعي", occupational: "علاج وظيفي", speech: "نطق وتخاطب" }
const PLAN_STATUS: Record<string, string> = { active: "نشطة", closed: "مغلقة", cancelled: "ملغاة" }
const OUTCOME: Record<string, string> = { goals_met: "تحققت الأهداف", partial: "تحقق جزئي", not_met: "لم تتحقق", cancelled: "ملغاة" }

function CreateDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (id: number) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setPatient(null); setForm({ discipline: "physio", planned_sessions: 10 }); setError("") } }, [open])
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريض")); return }
    try { const res = await hosPost<Row>({ action: "rehab_plan", ...form, patient_id: patient.id }); onDone(Number(res.id)) } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const pickService = (id: string) => { const s = setup.services.find((x) => String(x.id) === id); setForm({ ...form, service_id: id, price: s ? s.price : form.price }) }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><Accessibility className="h-5 w-5 text-violet-600" />{tr("خطة تأهيل جديدة")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("المريض")} wide required><PatientPicker value={patient} onChange={setPatient} /></Field>
          <Field label={tr("النوع")}>
            <select className={SELECT_CLASS} value={form.discipline} onChange={(e) => setForm({ ...form, discipline: e.target.value })}>{Object.entries(DISCIPLINE).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          <Field label={tr("الطبيب المحيل")}>
            <select className={SELECT_CLASS} value={form.referring_doctor_id || ""} onChange={(e) => setForm({ ...form, referring_doctor_id: e.target.value })}>
              <option value="" />{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label={tr("التشخيص")} wide><input className={INPUT_CLASS} value={form.diagnosis || ""} onChange={(e) => setForm({ ...form, diagnosis: e.target.value })} /></Field>
          <Field label={tr("أهداف الخطة")} wide required><textarea className={cn(INPUT_CLASS, `h-20 py-1`)} value={form.goals || ""} onChange={(e) => setForm({ ...form, goals: e.target.value })} /></Field>
          <Field label={tr("عدد الجلسات")} required><input type="number" dir="ltr" min={1} className={INPUT_CLASS} value={form.planned_sessions ?? ""} onChange={(e) => setForm({ ...form, planned_sessions: e.target.value })} /></Field>
          <Field label={tr("خدمة الجلسة")}>
            <select className={SELECT_CLASS} value={form.service_id || ""} onChange={(e) => pickService(e.target.value)}>
              <option value="">{tr("بلا خدمة")}</option>{setup.services.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.name} — {money(s.price)}</option>)}
            </select>
          </Field>
          <Field label={tr("سعر الجلسة")}><input type="number" dir="ltr" min={0} className={INPUT_CLASS} value={form.price ?? ""} onChange={(e) => setForm({ ...form, price: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={tr("الألم الأولي 0–10")}><input type="number" dir="ltr" min={0} max={10} className={INPUT_CLASS} value={form.initial_pain ?? ""} onChange={(e) => setForm({ ...form, initial_pain: e.target.value })} /></Field>
            <Field label={tr("الوظيفة الأولية 0–100")}><input type="number" dir="ltr" min={0} max={100} className={INPUT_CLASS} value={form.initial_function ?? ""} onChange={(e) => setForm({ ...form, initial_function: e.target.value })} /></Field>
          </div>
        </div>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-violet-600 hover:bg-violet-700" onClick={() => void save()}>{tr("إنشاء الخطة")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function PlanView({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<Row | null>(null)
  const [session, setSession] = useState<Row>({ session_date: todayIso() })
  const [closing, setClosing] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => { try { setData(await hosGet<Row>(`view=rehab-plan&id=${id}`)) } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) } }, [id])
  useEffect(() => { void load() }, [load])
  const p = data?.plan
  const attended = (data?.sessions || []).filter((s: Row) => s.attended).length
  const run = async (payload: Row, message: string, after?: () => void) => {
    setError(""); setNotice("")
    try { await hosPost(payload); setNotice(message); after?.(); await load(); onChanged() } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const sNum = (key: string, label: string) => <Field label={tr(label)}><input type="number" dir="ltr" className={INPUT_CLASS} value={session[key] ?? ""} onChange={(e) => setSession({ ...session, [key]: e.target.value })} /></Field>
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="sr-only">{tr("خطة التأهيل")}</DialogTitle>
        {!p ? <div className="p-6"><FormErrorMessages error={error} /></div> : (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b bg-violet-50/70 px-4 py-3 dark:bg-violet-950/30">
              <Accessibility className="h-7 w-7 text-violet-600" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><b className="text-lg">{p.full_name}</b><span className="text-xs text-slate-500">{p.mrn} · {p.plan_no} · {tr(DISCIPLINE[p.discipline])}</span>
                  <Badge value={p.status} labels={PLAN_STATUS} /></div>
                <div className="text-xs text-slate-600">{p.doctor_name ? `${tr("المحيل")}: ${p.doctor_name} · ` : ""}{p.therapist_name ? `${tr("المعالج")}: ${p.therapist_name} · ` : ""}{tr("سعر الجلسة")} {money(p.price)}</div>
                <div className="text-xs text-slate-700 dark:text-slate-300">{p.goals}</div>
              </div>
              <span className="grow" />
              <div className="text-center"><div className="text-xs text-slate-500">{tr("الجلسات")}</div><b className="text-2xl text-violet-700">{attended}<span className="text-sm">/{p.planned_sessions}</span></b></div>
              {p.status === "active" && <Button size="sm" variant="outline" onClick={() => setClosing({ outcome: "goals_met" })}>{tr("إغلاق الخطة")}</Button>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <FormErrorMessages error={error} /><Notice text={notice} />
              {p.status === "active" && !closing && (
                <div className="mb-3 grid grid-cols-2 items-end gap-2 rounded-xl border bg-white p-3 sm:grid-cols-6 dark:bg-slate-950">
                  <Field label={tr("التاريخ")}><input type="date" dir="ltr" max={todayIso()} className={INPUT_CLASS} value={session.session_date} onChange={(e) => setSession({ ...session, session_date: e.target.value })} /></Field>
                  {sNum("pain_before", "الألم قبل")}{sNum("pain_after", "الألم بعد")}{sNum("function_score", "الوظيفة 0–100")}
                  <div className="col-span-2"><Field label={tr("ملاحظات")}><input className={INPUT_CLASS} value={session.notes || ""} onChange={(e) => setSession({ ...session, notes: e.target.value })} /></Field></div>
                  <div className="col-span-2 flex gap-2 sm:col-span-6 sm:justify-end">
                    <Button variant="outline" onClick={() => void run({ action: "rehab_session", id, session_date: session.session_date, attended: false, notes: session.notes }, tr("سُجّل الغياب"), () => setSession({ session_date: todayIso() }))}><UserX className="me-1 h-4 w-4" />{tr("غياب")}</Button>
                    <Button className="bg-violet-600 hover:bg-violet-700" onClick={() => void run({ action: "rehab_session", id, ...session, attended: true }, tr("سُجّلت الجلسة"), () => setSession({ session_date: todayIso() }))}><CheckCircle2 className="me-1 h-4 w-4" />{tr("تسجيل جلسة")}</Button>
                  </div>
                </div>
              )}
              {closing && (
                <div className="mb-3 grid grid-cols-2 items-end gap-2 rounded-xl border-2 border-violet-300 bg-white p-3 sm:grid-cols-4 dark:bg-slate-950">
                  <Field label={tr("النتيجة")} required>
                    <select className={SELECT_CLASS} value={closing.outcome} onChange={(e) => setClosing({ ...closing, outcome: e.target.value })}>{Object.entries(OUTCOME).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
                  </Field>
                  <Field label={tr("الألم النهائي")}><input type="number" dir="ltr" className={INPUT_CLASS} value={closing.final_pain ?? ""} onChange={(e) => setClosing({ ...closing, final_pain: e.target.value })} /></Field>
                  <Field label={tr("الوظيفة النهائية")}><input type="number" dir="ltr" className={INPUT_CLASS} value={closing.final_function ?? ""} onChange={(e) => setClosing({ ...closing, final_function: e.target.value })} /></Field>
                  <Field label={tr("ملاحظة الإغلاق")} required={closing.outcome === "cancelled"}><input className={INPUT_CLASS} value={closing.close_note || ""} onChange={(e) => setClosing({ ...closing, close_note: e.target.value })} /></Field>
                  <div className="col-span-2 flex justify-end gap-2 sm:col-span-4">
                    <Button variant="outline" onClick={() => setClosing(null)}>{tr("رجوع")}</Button>
                    <Button className="bg-violet-600 hover:bg-violet-700" onClick={() => void run({ action: "rehab_close", id, ...closing }, tr("أُغلقت الخطة"), () => setClosing(null))}>{tr("إغلاق الخطة")}</Button>
                  </div>
                </div>
              )}
              {p.status !== "active" && <Notice text={`${tr(OUTCOME[p.outcome] || "")}${p.final_pain != null ? ` · ${tr("الألم")} ${p.initial_pain ?? "-"} ← ${p.final_pain}` : ""}${p.final_function != null ? ` · ${tr("الوظيفة")} ${p.initial_function ?? "-"} ← ${p.final_function}` : ""}${p.close_note ? ` · ${p.close_note}` : ""}`} />}
              <MiniTable rows={data!.sessions} rowKey={(s) => s.id} empty={tr("لا جلسات بعد")}
                columns={[
                  { label: tr("التاريخ"), render: (s) => fmtDate(s.session_date) },
                  { label: tr("الحضور"), render: (s) => (s.attended ? <span className="font-bold text-emerald-700">{tr("حضر")}</span> : <span className="font-bold text-rose-600">{tr("غياب")}</span>) },
                  { label: tr("الألم"), render: (s) => (s.attended ? `${s.pain_before ?? "-"} ← ${s.pain_after ?? "-"}` : "") },
                  { label: tr("الوظيفة"), render: (s) => s.function_score ?? "" },
                  { label: tr("ملاحظات"), className: "w-full whitespace-normal", render: (s) => s.notes || "" },
                  { label: tr("المعالج"), render: (s) => s.user_name || "" },
                ]} />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function HosRehab() {
  const [rows, setRows] = useState<Row[]>([])
  const [kpis, setKpis] = useState<Row | null>(null)
  const [status, setStatus] = useState("active")
  const [search, setSearch] = useState("")
  const [creating, setCreating] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    try {
      const [list, k] = await Promise.all([
        hosGet<{ rows: Row[] }>(`view=rehab-plans&status=${status}&search=${encodeURIComponent(search)}`),
        hosGet<Row>(`view=rehab-kpis&from=${shiftDay(todayIso(), -90)}&to=${todayIso()}`),
      ])
      setRows(list.rows); setKpis(k); setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [status, search])
  useEffect(() => { void load() }, [load])
  const tile = (label: string, value: string) => <div className="rounded-xl border bg-white px-4 py-2 dark:bg-slate-950"><div className="text-xs text-slate-500">{label}</div><b className="text-lg">{value}</b></div>
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Accessibility className="h-5 w-5 text-violet-600" /><b>{tr("التأهيل والعلاج الطبيعي")}</b>
        <select className={cn(SELECT_CLASS, `w-32`)} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{tr("الكل")}</option>{Object.entries(PLAN_STATUS).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
        </select>
        <input className={cn(INPUT_CLASS, `w-52`)} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث بالاسم أو الملف أو رقم الخطة")} />
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-violet-600 hover:bg-violet-700" onClick={() => setCreating(true)}><Plus className="me-1.5 h-4 w-4" />{tr("خطة تأهيل")}</Button>
      </div>
      <FormErrorMessages error={error} />
      {kpis && (
        <div className="flex flex-wrap gap-2">
          <span className="self-center text-xs text-slate-500">{tr("آخر 90 يوماً")}:</span>
          {tile(tr("الجلسات"), String(kpis.sessions))}{tile(tr("نسبة الغياب"), `${kpis.no_show_rate}%`)}
          {tile(tr("متوسط انخفاض الألم"), kpis.avg_pain_drop == null ? "—" : String(kpis.avg_pain_drop))}{tile(tr("تحقيق الأهداف"), `${kpis.goals_met_rate}% (${kpis.closed})`)}
        </div>
      )}
      <ReportGrid rows={rows} height="calc(100dvh - 14rem)" onRowDoubleClick={(r: Row) => setOpenId(Number(r.id))} onRowEnter={(r: Row) => setOpenId(Number(r.id))}
        columns={[
          { key: "plan_no", label: tr("رقم الخطة"), width: 100 }, { key: "full_name", label: tr("المريض"), width: 190 }, { key: "mrn", label: tr("رقم الملف"), width: 90 },
          { key: "discipline", label: tr("النوع"), width: 110, value: (r: Row) => tr(DISCIPLINE[r.discipline] || r.discipline) },
          { key: "progress", label: tr("الجلسات"), width: 90, value: (r: Row) => `${r.attended}/${r.planned_sessions}` },
          { key: "missed", label: tr("غياب"), width: 70, type: "number", decimals: 0 },
          { key: "doctor_name", label: tr("المحيل"), width: 140 }, { key: "therapist_name", label: tr("المعالج"), width: 140 },
          { key: "created_at", label: tr("البدء"), width: 100, value: (r: Row) => fmtDate(r.created_at) },
          { key: "status", label: tr("الحالة"), width: 80, value: (r: Row) => tr(PLAN_STATUS[r.status] || r.status) },
          { key: "outcome", label: tr("النتيجة"), width: 120, value: (r: Row) => tr(OUTCOME[r.outcome] || "") },
        ]} />
      <CreateDialog open={creating} onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); void load(); setOpenId(id) }} />
      {openId && <PlanView id={openId} onClose={() => setOpenId(null)} onChanged={() => void load()} />}
    </div>
  )
}
