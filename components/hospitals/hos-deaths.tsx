"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Archive, BadgeCheck, FileHeart, Plus, Printer, RefreshCw, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { ReportGrid } from "@/components/reports/report-grid"
import { localInputToIso, Badge, errorText, esc, Field, fmtDate, fmtDateTime, HOS_MID_DIALOG_CLASS, HosTabs, hosGet, hosPost, INPUT_CLASS, Notice, PatientPicker, printHtml, type Row, SELECT_CLASS,
  useHosSetup,
} from "@/components/hospitals/hos-shared"

// الوفيات والمشرحة (lib/hospital-support.ts): تسجيل الوفاة (سلسلة الأسباب أ–د، الطريقة، التشريح، الطب الشرعي) وأثره على الإدخال والمواعيد،
// اعتماد الشهادة للطبيب المصدِّق، طباعتها، والمشرحة: الأدراج، الاستلام، والتسليم (شهادة معتمدة + هوية المستلم + إذن للطب الشرعي).
const PLACE: Record<string, string> = { ward: "قسم التنويم", er: "الطوارئ", icu: "العناية المركزة", or: "غرفة العمليات", dead_on_arrival: "متوفى عند الوصول", other: "أخرى" }
const MANNER: Record<string, string> = { natural: "طبيعية", accident: "حادث", suicide: "انتحار", homicide: "جنائية", pending: "قيد التحقيق", undetermined: "غير محددة" }
const STATUS: Record<string, string> = { draft: "مسودة", final: "معتمدة" }
const CHAIN: [string, string, string][] = [["cause_a", "interval_a", "(أ) السبب المباشر"], ["cause_b", "interval_b", "(ب) ناتج عن"], ["cause_c", "interval_c", "(ج) ناتج عن"], ["cause_d", "interval_d", "(د) السبب الأساسي"]]

function DeathForm({ form, setForm, locked }: { form: Row; setForm: (f: Row) => void; locked: boolean }) {
  const { setup } = useHosSetup()
  const input = (key: string, placeholder?: string) => <input disabled={locked} className={INPUT_CLASS} value={form[key] || ""} placeholder={placeholder} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={tr("مكان الوفاة")}>
          <select disabled={locked} className={SELECT_CLASS} value={form.place || "ward"} onChange={(e) => setForm({ ...form, place: e.target.value })}>{Object.entries(PLACE).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
        </Field>
        <Field label={tr("طريقة الوفاة")}>
          <select disabled={locked} className={SELECT_CLASS} value={form.manner || "natural"} onChange={(e) => setForm({ ...form, manner: e.target.value })}>{Object.entries(MANNER).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
        </Field>
        <Field label={tr("الطبيب المصدِّق")} required>
          <select disabled={locked} className={SELECT_CLASS} value={form.certifying_doctor_id || ""} onChange={(e) => setForm({ ...form, certifying_doctor_id: e.target.value })}>
            <option value="" />{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="rounded-xl border p-3">
        <b className="mb-2 block text-sm">{tr("سلسلة أسباب الوفاة")}</b>
        {CHAIN.map(([cause, interval, label]) => (
          <div key={cause} className="mb-2 grid gap-2 sm:grid-cols-[1fr_9rem]">
            <Field label={tr(label)} required={cause === "cause_a"}>{input(cause)}</Field>
            <Field label={tr("المدة قبل الوفاة")}>{input(interval)}</Field>
          </div>
        ))}
        <Field label={tr("حالات أخرى ساهمت في الوفاة")}>{input("other_conditions")}</Field>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" disabled={locked} checked={!!form.autopsy} onChange={(e) => setForm({ ...form, autopsy: e.target.checked })} />{tr("أُجري تشريح")}</label>
        <label className="flex items-center gap-2"><input type="checkbox" disabled={locked} checked={!!form.medico_legal} onChange={(e) => setForm({ ...form, medico_legal: e.target.checked })} />{tr("حالة طب شرعي")}</label>
      </div>
      <Field label={tr("ملاحظات")}>{input("notes")}</Field>
    </div>
  )
}

function printCertificate(d: Row) {
  const chain = CHAIN.filter(([cause]) => d[cause]).map(([cause, interval, label]) => `<tr><th>${esc(tr(label))}</th><td>${esc(d[cause])}</td><td>${esc(d[interval] || "")}</td></tr>`).join("")
  printHtml(`${tr("شهادة وفاة")} ${d.death_no}`, `
    <h1>${esc(tr("شهادة وفاة"))} — ${esc(d.death_no)}</h1>
    ${d.status !== "final" ? `<p style="color:#b91c1c;font-weight:700">${esc(tr("مسودة — غير معتمدة"))}</p>` : ""}
    <div class="meta"><span><b>${esc(tr("المتوفى"))}:</b> ${esc(d.full_name)}</span><span><b>${esc(tr("رقم الملف"))}:</b> ${esc(d.mrn)}</span>
      <span><b>${esc(tr("رقم الهوية"))}:</b> ${esc(d.national_id || "")}</span><span><b>${esc(tr("الجنس"))}:</b> ${esc(d.gender === "F" ? tr("أنثى") : tr("ذكر"))}</span>
      <span><b>${esc(tr("العمر"))}:</b> ${esc(d.age ?? "")}</span><span><b>${esc(tr("وقت الوفاة"))}:</b> ${esc(fmtDateTime(d.died_at))}</span>
      <span><b>${esc(tr("المكان"))}:</b> ${esc(tr(PLACE[d.place] || d.place))}${d.ward_name ? ` — ${esc(d.ward_name)}` : ""}</span><span><b>${esc(tr("الطريقة"))}:</b> ${esc(tr(MANNER[d.manner] || d.manner))}</span></div>
    <table><tr><th>${esc(tr("السبب"))}</th><th></th><th>${esc(tr("المدة قبل الوفاة"))}</th></tr>${chain}</table>
    ${d.other_conditions ? `<p><b>${esc(tr("حالات أخرى ساهمت"))}:</b> ${esc(d.other_conditions)}</p>` : ""}
    <p>${esc(tr("تشريح"))}: ${d.autopsy ? "✓" : "✗"} · ${esc(tr("طب شرعي"))}: ${d.medico_legal ? "✓" : "✗"}</p>
    <p style="margin-top:40px"><b>${esc(tr("الطبيب المصدِّق"))}:</b> ${esc(d.doctor_name || "")} ${d.license_no ? `(${esc(d.license_no)})` : ""}<br/>
    ${esc(tr("تاريخ الاعتماد"))}: ${esc(fmtDateTime(d.finalized_at))}<br/><br/>${esc(tr("التوقيع والختم"))}: ____________________</p>`)
}

function RegisterDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (id: number, message: string) => void }) {
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setPatient(null); setForm({ place: "ward", manner: "natural", died_at: "" }); setError("") } }, [open])
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريض")); return }
    try {
      const res = await hosPost<Row>({ action: "death", ...form, died_at: localInputToIso(form.died_at), patient_id: patient.id })
      onDone(Number(res.id), `${tr("سُجّلت الوفاة")} ${res.death_no}${res.discharged ? ` — ${tr("أُخرج المريض من التنويم وحُرِّر سريره للتنظيف")}` : ""}`)
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 border-b px-4 py-3 font-bold"><FileHeart className="h-5 w-5 text-slate-700" />{tr("تسجيل وفاة")}</DialogTitle>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <FormErrorMessages error={error} />
          <div className="mb-3 grid gap-3 sm:grid-cols-2">
            <Field label={tr("المريض")} required><PatientPicker value={patient} onChange={setPatient} /></Field>
            <Field label={tr("وقت الوفاة")} required><input type="datetime-local" dir="ltr" className={INPUT_CLASS} value={form.died_at} onChange={(e) => setForm({ ...form, died_at: e.target.value })} /></Field>
          </div>
          <DeathForm form={form} setForm={setForm} locked={false} />
          <Notice tone="warn" text={tr("التسجيل يُخرج المريض المنوَّم «وفاة» ويلغي مواعيده وتسجيلاته المنتظرة وجلساته وخططه وقوائم انتظاره، ولا يُفتح له بعدها تسجيل أو موعد")} />
        </div>
        <div className="flex justify-end gap-2 border-t px-4 py-3"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-slate-800 hover:bg-slate-900" onClick={() => void save()}>{tr("تسجيل الوفاة")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function DeathView({ id, drawers, onClose, onChanged }: { id: number; drawers: Row[]; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [drawerId, setDrawerId] = useState("")
  const [release, setRelease] = useState<Row>({})
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try { const res = await hosGet<Row>(`view=death&id=${id}`); setData(res); setForm(res.death) } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [id])
  useEffect(() => { void load() }, [load])
  const d = data?.death
  const run = async (payload: Row, message: string) => {
    setError(""); setNotice("")
    try { await hosPost(payload); setNotice(message); await load(); onChanged() } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const inside = (data?.mortuary || []).find((m: Row) => !m.released_at)
  const released = (data?.mortuary || []).find((m: Row) => m.released_at)
  const freeDrawers = drawers.filter((dr) => !dr.record_id)
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="sr-only">{tr("سجل الوفاة")}</DialogTitle>
        {!d ? <div className="p-6"><FormErrorMessages error={error} /></div> : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b bg-slate-100 px-4 py-3 dark:bg-slate-900">
              <FileHeart className="h-6 w-6 text-slate-700" />
              <div><div className="flex items-center gap-2"><b className="text-lg">{d.full_name}</b><span className="text-xs text-slate-500">{d.mrn} · {d.death_no}</span><Badge value={d.status} labels={STATUS} tone={d.status === "final" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"} /></div>
                <div className="text-xs text-slate-600">{fmtDateTime(d.died_at)} · {tr(PLACE[d.place] || d.place)}{d.admission_no ? ` · ${d.admission_no}` : ""}{d.medico_legal ? ` · ${tr("طب شرعي")}` : ""}</div></div>
              <span className="grow" />
              {d.status === "draft" && <Button size="sm" variant="outline" onClick={() => void run({ action: "death_update", id, ...form }, tr("حُفظت التعديلات"))}><Save className="me-1 h-4 w-4" />{tr("حفظ")}</Button>}
              {d.status === "draft" && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => void run({ action: "death_finalize", id }, tr("اعتُمدت شهادة الوفاة"))}><BadgeCheck className="me-1 h-4 w-4" />{tr("اعتماد")}</Button>}
              <Button size="sm" variant="outline" onClick={() => printCertificate(d)}><Printer className="me-1 h-4 w-4" />{tr("الشهادة")}</Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <FormErrorMessages error={error} /><Notice text={notice} />
              <DeathForm form={form} setForm={setForm} locked={d.status !== "draft"} />
              <div className="mt-4 rounded-xl border p-3">
                <b className="mb-2 flex items-center gap-2 text-sm"><Archive className="h-4 w-4" />{tr("المشرحة")}</b>
                {released ? (
                  <p className="text-sm">{tr("سُلِّم")} {fmtDateTime(released.released_at)} {tr("إلى")} <b>{released.receiver_name}</b> ({released.receiver_id_no}{released.receiver_relation ? ` · ${released.receiver_relation}` : ""}){released.clearance_ref ? ` · ${tr("إذن")} ${released.clearance_ref}` : ""}</p>
                ) : inside ? (
                  <div className="grid gap-2">
                    <p className="text-sm">{tr("في الدرج")} <b>{inside.drawer_name}</b> {tr("منذ")} {fmtDateTime(inside.received_at)}</p>
                    <div className="grid gap-2 sm:grid-cols-4">
                      <Field label={tr("اسم المستلم")} required><input className={INPUT_CLASS} value={release.receiver_name || ""} onChange={(e) => setRelease({ ...release, receiver_name: e.target.value })} /></Field>
                      <Field label={tr("رقم هويته")} required><input dir="ltr" className={INPUT_CLASS} value={release.receiver_id_no || ""} onChange={(e) => setRelease({ ...release, receiver_id_no: e.target.value })} /></Field>
                      <Field label={tr("صلة القرابة")}><input className={INPUT_CLASS} value={release.receiver_relation || ""} onChange={(e) => setRelease({ ...release, receiver_relation: e.target.value })} /></Field>
                      <Field label={tr("رقم إذن التسليم")} required={!!d.medico_legal}><input dir="ltr" className={INPUT_CLASS} value={release.clearance_ref || ""} onChange={(e) => setRelease({ ...release, clearance_ref: e.target.value })} /></Field>
                    </div>
                    <div className="flex justify-end"><Button size="sm" className="bg-slate-800 hover:bg-slate-900" onClick={() => void run({ action: "mortuary_release", id: inside.id, ...release }, tr("سُلِّم الجثمان"))}>{tr("تسليم الجثمان")}</Button></div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label={tr("الدرج")}><select className={cn(SELECT_CLASS, `w-40`)} value={drawerId} onChange={(e) => setDrawerId(e.target.value)}><option value="" />{freeDrawers.map((dr) => <option key={dr.id} value={dr.id}>{dr.name}</option>)}</select></Field>
                    <Button size="sm" variant="outline" onClick={() => void run({ action: "mortuary_receive", id, drawer_id: drawerId }, tr("استُلم الجثمان في المشرحة"))}>{tr("استلام في المشرحة")}</Button>
                    {!freeDrawers.length && <span className="text-xs text-rose-600">{tr("لا أدراج شاغرة")}</span>}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function HosDeaths() {
  const [tab, setTab] = useState<"deaths" | "mortuary">("deaths")
  const [rows, setRows] = useState<Row[]>([])
  const [drawers, setDrawers] = useState<Row[]>([])
  const [status, setStatus] = useState("")
  const [search, setSearch] = useState("")
  const [registering, setRegistering] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try {
      const [list, mort] = await Promise.all([hosGet<{ rows: Row[] }>(`view=deaths&status=${status}&search=${encodeURIComponent(search)}`), hosGet<{ rows: Row[] }>("view=mortuary")])
      setRows(list.rows); setDrawers(mort.rows); setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [status, search])
  useEffect(() => { void load() }, [load])
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <FileHeart className="h-5 w-5 text-slate-700" /><b>{tr("الوفيات والمشرحة")}</b>
        <HosTabs value={tab} onChange={setTab} tabs={[{ key: "deaths", label: tr("سجل الوفيات"), count: rows.length }, { key: "mortuary", label: tr("أدراج المشرحة"), count: drawers.filter((d) => d.record_id).length }]} />
        {tab === "deaths" && <>
          <select className={cn(SELECT_CLASS, `w-28`)} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{tr("الكل")}</option>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          <input className={cn(INPUT_CLASS, `w-48`)} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث")} />
        </>}
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-slate-800 hover:bg-slate-900" onClick={() => setRegistering(true)}><Plus className="me-1.5 h-4 w-4" />{tr("تسجيل وفاة")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />
      {tab === "deaths" && (
        <ReportGrid rows={rows} height="calc(100dvh - 12rem)" onRowDoubleClick={(r: Row) => setOpenId(Number(r.id))}
          columns={[
            { key: "death_no", label: tr("الرقم"), width: 100 }, { key: "full_name", label: tr("المتوفى"), width: 200 }, { key: "mrn", label: tr("رقم الملف"), width: 90 },
            { key: "age", label: tr("العمر"), width: 60, type: "number", decimals: 0 }, { key: "died_at", label: tr("وقت الوفاة"), width: 140, value: (r: Row) => fmtDateTime(r.died_at) },
            { key: "place", label: tr("المكان"), width: 110, value: (r: Row) => tr(PLACE[r.place] || r.place) }, { key: "cause_a", label: tr("السبب المباشر"), width: 200 },
            { key: "manner", label: tr("الطريقة"), width: 90, value: (r: Row) => tr(MANNER[r.manner] || r.manner) }, { key: "doctor_name", label: tr("الطبيب المصدِّق"), width: 140 },
            { key: "status", label: tr("الشهادة"), width: 80, value: (r: Row) => tr(STATUS[r.status] || r.status) },
            { key: "mortuary", label: tr("المشرحة"), width: 140, value: (r: Row) => (r.mortuary ? (r.mortuary.released_at ? `${tr("سُلِّم")} ${fmtDate(r.mortuary.released_at)}` : `${tr("درج")} ${r.mortuary.drawer}`) : "") },
          ]} />
      )}
      {tab === "mortuary" && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-2">
          {!drawers.length && <div className="col-span-full rounded-xl border border-dashed bg-white p-10 text-center text-slate-500 dark:bg-slate-950">{tr("لا أدراج — عرّفها من إعدادات وتعريفات المستشفى")}</div>}
          {drawers.map((dr) => (
            <button key={dr.id} type="button" disabled={!dr.death_id} onClick={() => dr.death_id && setOpenId(Number(dr.death_id))}
              className={`flex min-h-24 flex-col items-start gap-1 rounded-xl border-2 p-3 text-start text-sm ${dr.death_id ? "border-slate-400 bg-slate-100 dark:bg-slate-800" : "border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30"}`}>
              <b>{dr.name}</b>
              {dr.death_id ? <><span className="font-semibold">{dr.full_name}</span><span className="text-xs text-slate-500">{dr.mrn} · {tr("منذ")} {fmtDateTime(dr.received_at)}</span>
                <span className="text-xs">{dr.death_status === "final" ? tr("الشهادة معتمدة") : <span className="text-amber-700">{tr("الشهادة مسودة")}</span>}{dr.medico_legal ? ` · ${tr("طب شرعي")}` : ""}</span></>
                : <span className="text-xs text-emerald-700">{tr("شاغر")}</span>}
            </button>
          ))}
        </div>
      )}
      <RegisterDialog open={registering} onClose={() => setRegistering(false)} onDone={(id, m) => { setRegistering(false); setNotice(m); void load(); setOpenId(id) }} />
      {openId && <DeathView id={openId} drawers={drawers} onClose={() => setOpenId(null)} onChanged={() => void load()} />}
    </div>
  )
}
