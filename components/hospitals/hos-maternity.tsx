"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Baby, Ban, Plus, RefreshCw, Stethoscope, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { ReportGrid } from "@/components/reports/report-grid"
import { localInputToIso, Badge, errorText, Field, fmtDate, fmtDateTime, HOS_DIALOG_CLASS, HOS_SMALL_DIALOG_CLASS, HosTabs, hosGet, hosPost, INPUT_CLASS, MiniTable, Notice, PatientPicker, ReasonDialog,
  type Row, SELECT_CLASS, todayIso, useHosSetup,
} from "@/components/hospitals/hos-shared"

// الأمومة والولادة (lib/hospital-care.ts): ملف حمل لكل مريضة (الموعد المتوقع = آخر دورة + 280 يوماً، عمر الحمل، G/P/A، الخطورة)،
// زيارات ما قبل الولادة، تسجيل الولادة (يفتح ملف مريض لكل مولود حي)، إغلاق الملف بسبب.
const PREG_STATUS: Record<string, string> = { active: "حامل", delivered: "ولدت", closed: "مغلق" }
const MODE: Record<string, string> = { normal: "طبيعية", assisted: "مساعَدة (شفط/ملقط)", cesarean: "قيصرية" }
const PRESENTATION: Record<string, string> = { cephalic: "رأسي", breech: "مقعدي", transverse: "عرضي" }
const addDays = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + days); return d.toISOString().slice(0, 10) }

function PregnancyDialog({ initial, onClose, onDone }: { initial: Row | null; onClose: () => void; onDone: (id: number, message: string) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => {
    if (!initial) return
    setError("")
    setPatient(initial.id ? { id: initial.patient_id, full_name: initial.full_name, mrn: initial.mrn } : null)
    setForm(initial.id ? { ...initial, lmp: fmtDate(initial.lmp) } : { gravida: 1, para: 0, abortions: 0, risk: "low" })
  }, [initial])
  if (!initial) return null
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريضة")); return }
    try { const res = await hosPost<Row>({ action: "pregnancy", ...form, patient_id: patient.id }); onDone(Number(res.id), initial.id ? tr("تم تعديل ملف الحمل") : tr("فُتح ملف الحمل")) }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const num = (key: string, label: string) => <Field label={tr(label)}><input type="number" dir="ltr" min={0} className={INPUT_CLASS} value={form[key] ?? ""} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></Field>
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><Baby className="h-5 w-5 text-pink-600" />{initial.id ? tr("تعديل ملف حمل") : tr("ملف حمل جديد")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-3"><Field label={tr("المريضة")} required>
            {initial.id ? <div className="rounded-md border bg-slate-50 px-2 py-1.5 text-sm dark:bg-slate-900"><b>{initial.full_name}</b> {initial.mrn}</div> : <PatientPicker value={patient} onChange={setPatient} />}
          </Field></div>
          <Field label={tr("أول يوم من آخر دورة")} required><input type="date" dir="ltr" max={todayIso()} className={INPUT_CLASS} value={form.lmp || ""} onChange={(e) => setForm({ ...form, lmp: e.target.value })} /></Field>
          <Field label={tr("موعد الولادة المتوقع")}><div className="flex h-9 items-center rounded-md border bg-slate-50 px-2 text-sm font-bold dark:bg-slate-900" dir="ltr">{form.lmp ? addDays(form.lmp, 280) : ""}</div></Field>
          <Field label={tr("الطبيب المتابع")}>
            <select className={SELECT_CLASS} value={form.doctor_id || ""} onChange={(e) => setForm({ ...form, doctor_id: e.target.value })}>
              <option value="" />{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          {num("gravida", "عدد مرات الحمل (G)")}{num("para", "الولادات السابقة (P)")}{num("abortions", "الإجهاضات (A)")}
          <Field label={tr("الخطورة")}>
            <select className={SELECT_CLASS} value={form.risk} onChange={(e) => setForm({ ...form, risk: e.target.value })}><option value="low">{tr("منخفضة")}</option><option value="high">{tr("عالية")}</option></select>
          </Field>
          <div className="sm:col-span-2"><Field label={tr("عوامل الخطورة")} required={form.risk === "high"}><input className={INPUT_CLASS} value={form.risk_factors || ""} onChange={(e) => setForm({ ...form, risk_factors: e.target.value })} /></Field></div>
          <div className="sm:col-span-3"><Field label={tr("ملاحظات")}><input className={INPUT_CLASS} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field></div>
        </div>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-pink-600 hover:bg-pink-700" onClick={() => void save()}>{tr("حفظ")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

const EMPTY_BABY = { gender: "", outcome: "live", weight_g: "", apgar1: "", apgar5: "" }

function PregnancyView({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { setup } = useHosSetup()
  const [data, setData] = useState<Row | null>(null)
  const [tab, setTab] = useState<"visits" | "delivery">("visits")
  const [visit, setVisit] = useState<Row>({ visit_date: todayIso() })
  const [delivery, setDelivery] = useState<Row>({ mode: "normal", delivered_at: "", doctor_id: "" })
  const [babies, setBabies] = useState<Row[]>([{ ...EMPTY_BABY }])
  const [editing, setEditing] = useState<Row | null>(null)
  const [closing, setClosing] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try { const res = await hosGet<Row>(`view=pregnancy&id=${id}`); setData(res); if (res.delivery) setTab("delivery") } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [id])
  useEffect(() => { void load() }, [load])
  const g = data?.pregnancy
  const active = g?.status === "active"
  const run = async (payload: Row, message: string, after?: () => void) => {
    setError(""); setNotice("")
    try { const res = await hosPost<Row>(payload); setNotice(res?.newborn_files?.length ? `${message} — ${tr("ملفات المواليد")}: ${res.newborn_files.join("، ")}` : message); after?.(); await load(); onChanged() }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const vnum = (key: string, label: string) => <Field label={tr(label)}><input type="number" dir="ltr" className={INPUT_CLASS} value={visit[key] ?? ""} onChange={(e) => setVisit({ ...visit, [key]: e.target.value })} /></Field>
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="sr-only">{tr("ملف الحمل")}</DialogTitle>
        {!g ? <div className="p-6"><FormErrorMessages error={error} /></div> : (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b bg-pink-50/70 px-4 py-3 dark:bg-pink-950/30">
              <Baby className="h-7 w-7 text-pink-600" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><b className="text-lg">{g.full_name}</b><span className="text-xs text-slate-500">{g.mrn} · {g.age ?? ""} {tr("سنة")} · {g.blood_type || ""}</span>
                  <Badge value={g.status} labels={PREG_STATUS} tone={active ? "bg-pink-100 text-pink-700" : undefined} />
                  {g.risk === "high" && <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">{tr("حمل عالي الخطورة")}</span>}</div>
                <div className="text-xs text-slate-600">G{g.gravida} P{g.para} A{g.abortions} · {tr("آخر دورة")} {fmtDate(g.lmp)} · {tr("الموعد المتوقع")} <b>{fmtDate(g.edd)}</b>{g.doctor_name ? ` · ${g.doctor_name}` : ""}</div>
                {g.risk_factors && <div className="text-xs font-semibold text-rose-600">{g.risk_factors}</div>}
              </div>
              <span className="grow" />
              {active && <div className="text-center"><div className="text-xs text-slate-500">{tr("عمر الحمل")}</div><b className="text-2xl text-pink-700">{g.ga_weeks}<span className="text-sm">+{g.ga_days}</span></b><div className="text-[11px] text-slate-500">{tr("أسبوع")}</div></div>}
              {active && <Button variant="outline" size="sm" onClick={() => setEditing(g)}>{tr("تعديل")}</Button>}
              {active && <Button variant="ghost" size="sm" className="text-rose-600" onClick={() => setClosing(true)}><Ban className="me-1 h-4 w-4" />{tr("إغلاق الملف")}</Button>}
            </div>
            <div className="px-4 pt-2"><FormErrorMessages error={error} /><Notice text={notice} /></div>
            <div className="px-4 pt-2"><HosTabs value={tab} onChange={setTab} tabs={[{ key: "visits", label: tr("زيارات ما قبل الولادة"), count: data!.visits.length }, { key: "delivery", label: tr("الولادة") }]} /></div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {tab === "visits" && (
                <div className="grid gap-3">
                  {active && (
                    <div className="grid grid-cols-2 gap-2 rounded-xl border bg-white p-3 sm:grid-cols-4 lg:grid-cols-8 dark:bg-slate-950">
                      <Field label={tr("التاريخ")}><input type="date" dir="ltr" max={todayIso()} className={INPUT_CLASS} value={visit.visit_date} onChange={(e) => setVisit({ ...visit, visit_date: e.target.value })} /></Field>
                      {vnum("weight", "الوزن")}{vnum("bp_systolic", "الضغط الانقباضي")}{vnum("bp_diastolic", "الضغط الانبساطي")}{vnum("fundal_height", "قاع الرحم (سم)")}{vnum("fetal_hr", "نبض الجنين")}
                      <Field label={tr("المجيء")}>
                        <select className={SELECT_CLASS} value={visit.presentation || ""} onChange={(e) => setVisit({ ...visit, presentation: e.target.value })}>
                          <option value="" />{Object.entries(PRESENTATION).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
                        </select>
                      </Field>
                      <Field label={tr("بروتين البول")}><input className={INPUT_CLASS} value={visit.urine_protein || ""} onChange={(e) => setVisit({ ...visit, urine_protein: e.target.value })} /></Field>
                      <div className="col-span-2 sm:col-span-3 lg:col-span-7"><Field label={tr("ملاحظات")}><input className={INPUT_CLASS} value={visit.notes || ""} onChange={(e) => setVisit({ ...visit, notes: e.target.value })} /></Field></div>
                      <div className="flex items-end"><Button className="w-full bg-pink-600 hover:bg-pink-700" onClick={() => void run({ action: "antenatal", id, ...visit }, tr("سُجّلت الزيارة"), () => setVisit({ visit_date: todayIso() }))}><Stethoscope className="me-1 h-4 w-4" />{tr("حفظ")}</Button></div>
                    </div>
                  )}
                  <MiniTable rows={data!.visits} rowKey={(v) => v.id} empty={tr("لا زيارات")}
                    columns={[
                      { label: tr("التاريخ"), render: (v) => fmtDate(v.visit_date) }, { label: tr("الأسبوع"), render: (v) => v.ga_weeks },
                      { label: tr("الوزن"), render: (v) => v.weight ?? "" },
                      { label: tr("الضغط"), render: (v) => (v.bp_systolic ? <span dir="ltr" className={Number(v.bp_systolic) >= 140 || Number(v.bp_diastolic) >= 90 ? "font-bold text-rose-600" : ""}>{v.bp_systolic}/{v.bp_diastolic}</span> : "") },
                      { label: tr("قاع الرحم"), render: (v) => v.fundal_height ?? "" }, { label: tr("نبض الجنين"), render: (v) => v.fetal_hr ?? "" },
                      { label: tr("المجيء"), render: (v) => tr(PRESENTATION[v.presentation] || "") }, { label: tr("بروتين"), render: (v) => v.urine_protein || "" },
                      { label: tr("ملاحظات"), className: "w-full whitespace-normal", render: (v) => v.notes || "" }, { label: tr("بواسطة"), render: (v) => v.user_name || "" },
                    ]} />
                </div>
              )}
              {tab === "delivery" && (data!.delivery ? (
                <div className="grid gap-3">
                  <div className="grid gap-1 rounded-xl border bg-white p-3 text-sm sm:grid-cols-3 dark:bg-slate-950">
                    <div><span className="text-slate-500">{tr("وقت الولادة")}: </span><b>{fmtDateTime(data!.delivery.delivered_at)}</b></div>
                    <div><span className="text-slate-500">{tr("الطريقة")}: </span><b>{tr(MODE[data!.delivery.mode] || data!.delivery.mode)}</b></div>
                    <div><span className="text-slate-500">{tr("الطبيب")}: </span>{data!.delivery.doctor_name || ""}</div>
                    <div><span className="text-slate-500">{tr("النزف")}: </span>{data!.delivery.blood_loss_ml ?? ""} {tr("مل")}</div>
                    <div className="sm:col-span-2"><span className="text-slate-500">{tr("المضاعفات")}: </span>{data!.delivery.complications || tr("لا يوجد")}</div>
                  </div>
                  <MiniTable rows={data!.newborns} rowKey={(n) => n.id}
                    columns={[
                      { label: tr("الجنس"), render: (n) => (n.gender === "F" ? tr("أنثى") : tr("ذكر")) }, { label: tr("الحالة"), render: (n) => (n.outcome === "live" ? tr("حي") : tr("ولادة ميتة")) },
                      { label: tr("الوزن (غم)"), render: (n) => n.weight_g ?? "" }, { label: tr("أبغار 1/5"), render: (n) => `${n.apgar1 ?? "-"} / ${n.apgar5 ?? "-"}` },
                      { label: tr("ملف المولود"), className: "w-full", render: (n) => (n.mrn ? <b>{n.mrn} — {n.full_name}</b> : "") },
                    ]} />
                </div>
              ) : active ? (
                <div className="grid gap-3 rounded-xl border bg-white p-3 dark:bg-slate-950">
                  <div className="grid gap-2 sm:grid-cols-4">
                    <Field label={tr("وقت الولادة")} required><input type="datetime-local" dir="ltr" className={INPUT_CLASS} value={delivery.delivered_at} onChange={(e) => setDelivery({ ...delivery, delivered_at: e.target.value })} /></Field>
                    <Field label={tr("الطريقة")} required>
                      <select className={SELECT_CLASS} value={delivery.mode} onChange={(e) => setDelivery({ ...delivery, mode: e.target.value })}>{Object.entries(MODE).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
                    </Field>
                    <Field label={tr("الطبيب")}>
                      <select className={SELECT_CLASS} value={delivery.doctor_id} onChange={(e) => setDelivery({ ...delivery, doctor_id: e.target.value })}>
                        <option value="" />{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    </Field>
                    <Field label={tr("النزف (مل)")}><input type="number" dir="ltr" className={INPUT_CLASS} value={delivery.blood_loss_ml || ""} onChange={(e) => setDelivery({ ...delivery, blood_loss_ml: e.target.value })} /></Field>
                    <div className="sm:col-span-4"><Field label={tr("المضاعفات")}><input className={INPUT_CLASS} value={delivery.complications || ""} onChange={(e) => setDelivery({ ...delivery, complications: e.target.value })} /></Field></div>
                  </div>
                  <b className="text-sm">{tr("المواليد")}</b>
                  {babies.map((b, index) => (
                    <div key={index} className="grid grid-cols-2 items-end gap-2 rounded-lg border p-2 sm:grid-cols-6">
                      <Field label={`${tr("الجنس")} ${index + 1}`} required>
                        <select className={SELECT_CLASS} value={b.gender} onChange={(e) => setBabies(babies.map((x, i) => (i === index ? { ...x, gender: e.target.value } : x)))}><option value="" /><option value="M">{tr("ذكر")}</option><option value="F">{tr("أنثى")}</option></select>
                      </Field>
                      <Field label={tr("الحالة")}>
                        <select className={SELECT_CLASS} value={b.outcome} onChange={(e) => setBabies(babies.map((x, i) => (i === index ? { ...x, outcome: e.target.value } : x)))}><option value="live">{tr("حي")}</option><option value="stillbirth">{tr("ولادة ميتة")}</option></select>
                      </Field>
                      {(["weight_g", "apgar1", "apgar5"] as const).map((key) => (
                        <Field key={key} label={tr(key === "weight_g" ? "الوزن (غم)" : key === "apgar1" ? "أبغار 1" : "أبغار 5")}>
                          <input type="number" dir="ltr" className={INPUT_CLASS} value={b[key]} onChange={(e) => setBabies(babies.map((x, i) => (i === index ? { ...x, [key]: e.target.value } : x)))} />
                        </Field>
                      ))}
                      {babies.length > 1 && <Button variant="ghost" size="sm" className="text-rose-600" onClick={() => setBabies(babies.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></Button>}
                    </div>
                  ))}
                  <div className="flex flex-wrap justify-between gap-2">
                    <Button variant="outline" size="sm" onClick={() => setBabies([...babies, { ...EMPTY_BABY }])}><Plus className="me-1 h-4 w-4" />{tr("مولود آخر (توأم)")}</Button>
                    <Button className="bg-pink-600 hover:bg-pink-700" onClick={() => void run({ action: "delivery", id, ...delivery, delivered_at: localInputToIso(delivery.delivered_at), babies }, tr("سُجّلت الولادة"))}><Baby className="me-1.5 h-4 w-4" />{tr("تسجيل الولادة")}</Button>
                  </div>
                  <p className="text-xs text-slate-500">{tr("يُفتح ملف مريض لكل مولود حي باسم «مولود/مولودة» وعائلة الأم وتأمينها — عدّل الاسم لاحقاً من ملفات المرضى")}</p>
                </div>
              ) : <p className="text-sm text-slate-500">{g.close_reason || tr("الملف مغلق")}</p>)}
            </div>
            <PregnancyDialog initial={editing} onClose={() => setEditing(null)} onDone={(_id, message) => { setEditing(null); setNotice(message); void load(); onChanged() }} />
            <ReasonDialog open={closing} title={tr("إغلاق ملف الحمل")} label={tr("السبب")} confirmLabel={tr("إغلاق الملف")} onClose={() => setClosing(false)}
              onSubmit={async (reason) => { await hosPost({ action: "pregnancy_close", id, reason }); setClosing(false); await load(); onChanged() }} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function HosMaternity() {
  const [rows, setRows] = useState<Row[]>([])
  const [status, setStatus] = useState("active")
  const [search, setSearch] = useState("")
  const [creating, setCreating] = useState<Row | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=pregnancies&status=${status}&search=${encodeURIComponent(search)}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [status, search])
  useEffect(() => { void load() }, [load])
  const due = rows.filter((r) => r.status === "active" && Number(r.days_to_edd) <= 14).length
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Baby className="h-5 w-5 text-pink-600" /><b>{tr("الأمومة والولادة")}</b>
        {due > 0 && <span className="rounded-full bg-pink-100 px-2.5 py-0.5 text-xs font-bold text-pink-700">{tr("موعد ولادة خلال أسبوعين")}: {due}</span>}
        <select className={cn(SELECT_CLASS, `w-32`)} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{tr("الكل")}</option>{Object.entries(PREG_STATUS).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
        </select>
        <input className={cn(INPUT_CLASS, `w-52`)} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث بالاسم أو الملف أو الهاتف")} />
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-pink-600 hover:bg-pink-700" onClick={() => setCreating({})}><Plus className="me-1.5 h-4 w-4" />{tr("ملف حمل")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <ReportGrid rows={rows} height="calc(100dvh - 10rem)" onRowDoubleClick={(r: Row) => setOpenId(Number(r.id))} onRowEnter={(r: Row) => setOpenId(Number(r.id))}
        columns={[
          { key: "full_name", label: tr("المريضة"), width: 200 },
          { key: "mrn", label: tr("رقم الملف"), width: 90 },
          { key: "phone", label: tr("الهاتف"), width: 110 },
          { key: "ga", label: tr("عمر الحمل"), width: 90, value: (r: Row) => (r.status === "active" ? `${r.ga_weeks}+${r.ga_days}` : "") },
          { key: "edd", label: tr("الموعد المتوقع"), width: 110, value: (r: Row) => fmtDate(r.edd) },
          { key: "gpa", label: "G/P/A", width: 80, value: (r: Row) => `${r.gravida}/${r.para}/${r.abortions}` },
          { key: "risk", label: tr("الخطورة"), width: 80, value: (r: Row) => (r.risk === "high" ? tr("عالية") : tr("منخفضة")) },
          { key: "visits", label: tr("الزيارات"), width: 70, type: "number", decimals: 0 },
          { key: "last_visit", label: tr("آخر زيارة"), width: 100, value: (r: Row) => fmtDate(r.last_visit) },
          { key: "doctor_name", label: tr("الطبيب"), width: 140 },
          { key: "status", label: tr("الحالة"), width: 80, value: (r: Row) => tr(PREG_STATUS[r.status] || r.status) },
        ]} />
      <PregnancyDialog initial={creating} onClose={() => setCreating(null)} onDone={(id) => { setCreating(null); void load(); setOpenId(id) }} />
      {openId && <PregnancyView id={openId} onClose={() => setOpenId(null)} onChanged={() => void load()} />}
    </div>
  )
}
