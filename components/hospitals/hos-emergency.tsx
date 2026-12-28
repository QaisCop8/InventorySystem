"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Activity, AlertTriangle, BedDouble, CheckCircle2, Play, RefreshCw, Siren, Stethoscope, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import { VisitChart } from "@/components/hospitals/hos-visit-chart"
import { CheckoutDialog, printHospitalReceipt } from "@/components/hospitals/hos-registration"
import {
  errorText, Field, fmtTime, genderName, HOS_DIALOG_CLASS, HOS_MID_DIALOG_CLASS, hosGet, hosPost, INPUT_CLASS, Notice, PatientPicker, ReasonDialog, type Row,
  SELECT_CLASS, useHosSetup, VISIT_STATUS, Badge,
} from "@/components/hospitals/hos-shared"

// الطوارئ والفرز (lib/hospital-scheduling.ts): تسجيل مريض طوارئ مع فرز ESI 1–5 (مستوى مقترح من علامات الخطر والموارد المتوقعة
// والعلامات الحيوية؛ اختيار مستوى أقل خطورة يحتاج سبباً)، لوحة مرتبة حسب المستوى مع الانتظار مقابل الوقت المستهدف حتى الطبيب.
const ESI_TONE: Record<number, string> = {
  1: "bg-rose-600 text-white", 2: "bg-orange-500 text-white", 3: "bg-amber-300 text-amber-950", 4: "bg-emerald-500 text-white", 5: "bg-sky-500 text-white",
}
const ESI_NAME: Record<number, string> = { 1: "إنعاش", 2: "طارئ جداً", 3: "طارئ", 4: "أقل إلحاحاً", 5: "غير طارئ" }
const ARRIVAL: Record<string, string> = { walk_in: "حضر بنفسه", ambulance: "إسعاف", referral: "تحويل", police: "شرطة" }
const RESOURCES = [
  { value: 0, label: "لا شيء (فحص فقط)" }, { value: 1, label: "مورد واحد (مختبر أو أشعة أو إجراء بسيط)" }, { value: 2, label: "موردان أو أكثر" },
]
const VITAL_FIELDS: [string, string][] = [["temperature", "الحرارة"], ["pulse", "النبض"], ["bp_systolic", "الضغط الانقباضي"], ["bp_diastolic", "الضغط الانبساطي"], ["resp_rate", "التنفس"], ["spo2", "الأكسجين %"], ["pain_score", "الألم 0–10"]]

/** نفس منطق lib/hospital-scheduling.ts suggestEsi (للعرض الفوري؛ الخادم يعيد الحساب) */
function suggest(signs: string[], dangerSigns: Row, resources: number, vitals: Row) {
  const levels = signs.map((key) => dangerSigns[key]?.level).filter(Boolean)
  if (levels.includes(1)) return 1
  if (levels.includes(2)) return 2
  if (resources <= 0) return 5
  if (resources === 1) return 4
  const pulse = Number(vitals.pulse) || 0, resp = Number(vitals.resp_rate) || 0, spo2 = Number(vitals.spo2) || 0
  if (pulse > 100 || resp > 20 || (spo2 && spo2 < 92)) return 2
  return 3
}

function EsiChip({ level, large }: { level: number; large?: boolean }) {
  if (!level) return <span className="text-xs text-slate-400">—</span>
  return <span className={`inline-flex items-center justify-center rounded-lg font-black ${ESI_TONE[level]} ${large ? "h-12 w-12 text-2xl" : "h-7 min-w-7 px-1.5 text-sm"}`} title={tr(ESI_NAME[level])}>{level}</span>
}

function RegisterDialog({ open, dangerSigns, onClose, onDone }: { open: boolean; dangerSigns: Row; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [vitals, setVitals] = useState<Row>({})
  const [signs, setSigns] = useState<string[]>([])
  const [esi, setEsi] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const reset = () => { setPatient(null); setForm({ arrival_mode: "walk_in", resources: 1, chief_complaint: "", doctor_id: "", override_reason: "" }); setVitals({}); setSigns([]); setEsi(null); setError("") }
  useEffect(() => { if (open) reset() }, [open])
  const suggested = suggest(signs, dangerSigns, Number(form.resources), vitals)
  const level = esi ?? suggested
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريض")); return }
    if (!String(form.chief_complaint || "").trim()) { setError(tr("اكتب الشكوى الرئيسية")); return }
    if (level > suggested && !String(form.override_reason || "").trim()) { setError(tr("اكتب سبب اختيار مستوى أقل خطورة من المقترح")); return }
    setBusy(true)
    try {
      const res = await hosPost<Row>({ action: "er_register", patient_id: patient.id, ...form, danger_signs: signs, esi: level, vitals })
      onDone(`${tr("سُجّل مريض الطوارئ")} ${res.visit_no} — ESI ${res.esi}`)
    } catch (cause) { setError(errorText(cause, tr("تعذر التسجيل"))) } finally { setBusy(false) }
  }
  const toggle = (key: string) => setSigns(signs.includes(key) ? signs.filter((s) => s !== key) : [...signs, key])
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent blockParent className={cn(HOS_MID_DIALOG_CLASS, "w-[min(1180px,calc(100%-1.5rem))] max-w-none")} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 border-b bg-slate-50 px-4 py-2.5 font-bold dark:bg-slate-900"><Siren className="h-5 w-5 text-rose-600" />{tr("تسجيل وفرز مريض طوارئ")}</DialogTitle>
        <UniversalToolbar isNewRecord totalRecords={0} onNew={reset} onSave={() => { if (!busy) void save() }} isSaving={busy} canSave={!busy}
          labels={{ new: tr("جديد"), save: tr("تسجيل وفرز"), previous: tr("السابق"), next: tr("التالي"), first: tr("الأول"), last: tr("الأخير"), delete: tr("حذف"), report: tr("استعلام"), exportExcel: tr("تصدير"), print: tr("طباعة"), clone: tr("نسخ") }} />
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <FormErrorMessages error={error} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("المريض")} wide required><PatientPicker value={patient} onChange={setPatient} /></Field>
            {patient?.allergies && <div className="sm:col-span-2"><Notice tone="warn" text={`${tr("حساسية")}: ${patient.allergies}`} /></div>}
            <Field label={tr("الشكوى الرئيسية")} wide required><input className={INPUT_CLASS} value={form.chief_complaint || ""} onChange={(e) => setForm({ ...form, chief_complaint: e.target.value })} /></Field>
            <Field label={tr("طريقة الوصول")}>
              <select className={SELECT_CLASS} value={form.arrival_mode} onChange={(e) => setForm({ ...form, arrival_mode: e.target.value })}>
                {Object.entries(ARRIVAL).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
              </select>
            </Field>
            <Field label={tr("طبيب الطوارئ")}>
              <select className={SELECT_CLASS} value={form.doctor_id} onChange={(e) => setForm({ ...form, doctor_id: e.target.value })}>
                <option value="">{tr("لاحقاً")}</option>{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
          </div>
          <h3 className="mb-1 mt-4 text-sm font-bold text-rose-700">{tr("علامات الخطر")}</h3>
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(dangerSigns).map(([key, sign]: [string, any]) => (
              <label key={key} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-sm ${signs.includes(key) ? (sign.level === 1 ? "border-rose-400 bg-rose-50 dark:bg-rose-950/40" : "border-orange-300 bg-orange-50 dark:bg-orange-950/40") : "bg-white dark:bg-slate-950"}`}>
                <input type="checkbox" checked={signs.includes(key)} onChange={() => toggle(key)} />
                <span className="grow">{tr(sign.label)}</span><EsiChip level={sign.level} />
              </label>
            ))}
          </div>
          <h3 className="mb-1 mt-4 text-sm font-bold text-slate-700 dark:text-slate-200">{tr("الموارد المتوقعة")}</h3>
          <div className="flex flex-wrap gap-1.5">
            {RESOURCES.map((r) => (
              <button key={r.value} type="button" onClick={() => setForm({ ...form, resources: r.value })}
                className={`rounded-lg border px-3 py-1.5 text-sm ${Number(form.resources) === r.value ? "border-teal-600 bg-teal-600 text-white" : "bg-white dark:bg-slate-950"}`}>{tr(r.label)}</button>
            ))}
          </div>
          <h3 className="mb-1 mt-4 text-sm font-bold text-slate-700 dark:text-slate-200">{tr("العلامات الحيوية")}</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {VITAL_FIELDS.map(([key, label]) => (
              <Field key={key} label={tr(label)}><input type="number" dir="ltr" className={INPUT_CLASS} value={vitals[key] ?? ""} onChange={(e) => setVitals({ ...vitals, [key]: e.target.value })} /></Field>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border bg-slate-50 p-3 dark:bg-slate-900">
            <div className="text-sm"><div className="text-xs text-slate-500">{tr("المستوى المقترح")}</div><EsiChip level={suggested} /> <span className="text-xs">{tr(ESI_NAME[suggested])}</span></div>
            <div className="flex items-center gap-1">
              <span className="me-1 text-xs font-bold text-slate-600">{tr("المستوى المعتمد")}</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => setEsi(n === suggested ? null : n)}
                  className={`h-9 w-9 rounded-lg border-2 font-black ${level === n ? `${ESI_TONE[n]} border-slate-900 dark:border-white` : "bg-white text-slate-600 dark:bg-slate-950"}`}>{n}</button>
              ))}
            </div>
            {level > suggested && (
              <div className="min-w-56 grow"><Field label={tr("سبب اختيار مستوى أقل خطورة")} required>
                <input className={INPUT_CLASS} value={form.override_reason || ""} onChange={(e) => setForm({ ...form, override_reason: e.target.value })} />
              </Field></div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ErCase({ row, onClose, onChanged }: { row: Row; onClose: () => void; onChanged: () => void }) {
  const [checkout, setCheckout] = useState(false)
  const [due, setDue] = useState<Row | null>(null)
  const loadDue = useCallback(() => { hosGet<Row>(`view=billing-state&id=${row.visit_id}`).then(setDue).catch(() => setDue(null)) }, [row.visit_id])
  useEffect(() => { loadDue() }, [loadDue])
  const unbilled = (due?.lines || []).reduce((s: number, l: Row) => s + Number(l.quantity) * Number(l.price), 0)
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="sr-only">{tr("ملف الطوارئ")}</DialogTitle>
        <div className="flex flex-wrap items-center gap-3 border-b bg-rose-50/60 px-4 py-3 dark:bg-rose-950/30">
          <EsiChip level={Number(row.esi)} large />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><b className="text-lg">{row.full_name}</b><span className="text-xs text-slate-500">{row.mrn} · {genderName(row.gender)} {row.age ?? ""}</span></div>
            <div className="text-xs text-slate-600">{row.visit_no} · {row.chief_complaint} · {row.doctor_name || tr("بلا طبيب")}</div>
            {row.allergies && <div className="text-xs font-bold text-rose-600">{tr("حساسية")}: {row.allergies}</div>}
          </div>
          <span className="grow" />
          <Button variant="outline" size="sm" onClick={() => setCheckout(true)}><Wallet className="me-1.5 h-4 w-4" />{tr("الفوترة والقبض")}</Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <VisitChart visitId={Number(row.visit_id)} mode="doctor" onChanged={() => { onChanged(); loadDue() }} />
        </div>
        <CheckoutDialog open={checkout} patient={{ full_name: row.full_name }} visits={[{ id: row.visit_id, visit_no: row.visit_no, doctor_name: row.doctor_name, due: due?.due || 0, unbilled }]}
          onClose={() => setCheckout(false)} onDone={(paymentId) => { setCheckout(false); loadDue(); onChanged(); if (paymentId) void printHospitalReceipt(paymentId) }} />
      </DialogContent>
    </Dialog>
  )
}

export function HosEmergency() {
  const { setup } = useHosSetup()
  const [rows, setRows] = useState<Row[]>([])
  const [dangerSigns, setDangerSigns] = useState<Row>({})
  const [showClosed, setShowClosed] = useState(false)
  const [registering, setRegistering] = useState(false)
  const [openRow, setOpenRow] = useState<Row | null>(null)
  const [retriage, setRetriage] = useState<Row | null>(null)
  const [retriageLevel, setRetriageLevel] = useState(3)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const load = useCallback(async () => {
    try {
      const res = await hosGet<{ rows: Row[]; danger_signs: Row }>(`view=er-board&closed=${showClosed ? 1 : 0}`)
      setRows(res.rows); setDangerSigns(res.danger_signs); setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل لوحة الطوارئ"))) }
  }, [showClosed])
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 30000); return () => clearInterval(timer) }, [load])

  const act = async (payload: Row, message: string) => {
    setError(""); setNotice("")
    try { await hosPost(payload); setNotice(message); await load() } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const open = rows.filter((r) => r.status === "waiting" || r.status === "in_progress")
  const stats = useMemo(() => ({
    waiting: open.filter((r) => r.status === "waiting").length, inProgress: open.filter((r) => r.status === "in_progress").length,
    overdue: open.filter((r) => r.overdue).length, critical: open.filter((r) => Number(r.esi) <= 2).length,
  }), [open])

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Siren className="h-5 w-5 text-rose-600" /><b>{tr("الطوارئ والفرز")}</b>
        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">{tr("بالانتظار")}: {stats.waiting}</span>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-800">{tr("قيد المعاينة")}: {stats.inProgress}</span>
        <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-700">{tr("حرجة (1–2)")}: {stats.critical}</span>
        {stats.overdue > 0 && <span className="flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-bold text-white"><AlertTriangle className="h-3 w-3" />{tr("متأخرة عن الهدف")}: {stats.overdue}</span>}
        <span className="grow" />
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />{tr("إظهار المنتهية اليوم")}</label>
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-rose-600 hover:bg-rose-700" onClick={() => setRegistering(true)}><Siren className="me-1.5 h-4 w-4" />{tr("مريض طوارئ")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />

      <div className="grid gap-2">
        {!rows.length && <div className="rounded-xl border border-dashed bg-white p-10 text-center text-slate-500 dark:bg-slate-950">{tr("لا مرضى في الطوارئ حالياً")}</div>}
        {rows.map((r) => {
          const closed = !(r.status === "waiting" || r.status === "in_progress")
          return (
            <div key={r.visit_id} className={`flex flex-wrap items-center gap-3 rounded-xl border-2 bg-white p-2.5 dark:bg-slate-950 ${r.overdue ? "border-rose-400" : "border-transparent"} ${closed ? "opacity-60" : ""}`}>
              <EsiChip level={Number(r.esi)} large />
              <button type="button" className="min-w-48 grow text-start" onClick={() => setOpenRow(r)}>
                <div className="flex flex-wrap items-center gap-2"><b>{r.full_name}</b><span className="text-xs text-slate-500">{r.mrn} · {genderName(r.gender)} {r.age ?? ""}</span>
                  <Badge value={r.status} labels={VISIT_STATUS} />{r.admitted && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700"><BedDouble className="me-1 inline h-3 w-3" />{tr("أُدخل")}</span>}</div>
                <div className="text-sm text-slate-700 dark:text-slate-300">{r.chief_complaint}</div>
                {(r.danger_signs || []).length > 0 && <div className="text-xs font-semibold text-rose-600">{(r.danger_signs as string[]).map((k) => tr(dangerSigns[k]?.label || k)).join(" · ")}</div>}
                {r.allergies && <div className="text-xs font-bold text-rose-600">{tr("حساسية")}: {r.allergies}</div>}
              </button>
              {r.last_vitals && (
                <div className="flex flex-wrap gap-x-3 text-xs text-slate-600" dir="ltr">
                  {r.last_vitals.bp_systolic && <span>BP {r.last_vitals.bp_systolic}/{r.last_vitals.bp_diastolic}</span>}
                  {r.last_vitals.pulse && <span>HR {r.last_vitals.pulse}</span>}
                  {r.last_vitals.spo2 && <span>SpO₂ {r.last_vitals.spo2}%</span>}
                  {r.last_vitals.temperature && <span>T {r.last_vitals.temperature}</span>}
                </div>
              )}
              <div className="w-28 text-center text-xs">
                <div className="text-slate-500">{tr("وصل")} {fmtTime(r.created_at)}</div>
                <div className={`text-base font-black ${r.overdue ? "text-rose-600" : "text-slate-800 dark:text-slate-100"}`}>{r.wait_min} {tr("د")}</div>
                <div className="text-slate-500">{r.seen_at ? `${tr("رآه الطبيب")} ${fmtTime(r.seen_at)}` : `${tr("الهدف")} ${r.target_min} ${tr("د")}`}</div>
              </div>
              {!closed && (
                <div className="flex flex-wrap items-center gap-1">
                  <select className={cn(SELECT_CLASS, `w-40`)} value={r.doctor_id || ""} onChange={(e) => void act({ action: "er_doctor", visit_id: r.visit_id, doctor_id: e.target.value || null }, tr("تم تعيين الطبيب"))}>
                    <option value="">{tr("بلا طبيب")}</option>{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  {r.status === "waiting" && <Button size="sm" className="bg-emerald-700 hover:bg-emerald-800" onClick={() => void act({ action: "visit_status", visit_id: r.visit_id, status: "in_progress" }, tr("بدأت المعاينة"))}><Play className="me-1 h-4 w-4" />{tr("بدء المعاينة")}</Button>}
                  <Button size="sm" variant="outline" onClick={() => setOpenRow(r)}><Stethoscope className="me-1 h-4 w-4" />{tr("الملف")}</Button>
                  <Button size="sm" variant="outline" title={tr("إعادة الفرز")} onClick={() => { setRetriage(r); setRetriageLevel(Number(r.esi) || 3) }}><Activity className="h-4 w-4" /></Button>
                  {r.status === "in_progress" && <Button size="sm" variant="outline" className="text-emerald-700" onClick={() => void act({ action: "visit_status", visit_id: r.visit_id, status: "done" }, tr("أُنهيت زيارة الطوارئ"))}><CheckCircle2 className="me-1 h-4 w-4" />{tr("إنهاء")}</Button>}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <RegisterDialog open={registering} dangerSigns={dangerSigns} onClose={() => setRegistering(false)} onDone={(message) => { setRegistering(false); setNotice(message); void load() }} />
      {openRow && <ErCase row={openRow} onClose={() => setOpenRow(null)} onChanged={() => void load()} />}
      <ReasonDialog open={!!retriage} title={`${tr("إعادة الفرز")} — ${retriage?.full_name || ""}`} label={`${tr("السبب")} (ESI ${retriageLevel})`} confirmLabel={tr("حفظ الفرز")}
        onClose={() => setRetriage(null)}
        onSubmit={async (reason) => { await hosPost({ action: "er_retriage", visit_id: retriage!.visit_id, esi: retriageLevel, reason }); setRetriage(null); setNotice(tr("تم تحديث مستوى الفرز")); await load() }} />
      {retriage && (
        <div className="fixed bottom-4 start-1/2 z-[60] flex -translate-x-1/2 gap-1 rounded-xl border bg-white p-2 shadow-xl dark:bg-slate-950 rtl:translate-x-1/2">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" onClick={() => setRetriageLevel(n)} className={`h-9 w-9 rounded-lg border-2 font-black ${retriageLevel === n ? `${ESI_TONE[n]} border-slate-900` : "bg-white text-slate-600"}`}>{n}</button>
          ))}
        </div>
      )}
    </div>
  )
}
