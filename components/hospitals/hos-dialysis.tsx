"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, Ban, CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, History, Play, Plus, RefreshCw, UserX, Waves } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { ReportGrid } from "@/components/reports/report-grid"
import {
  Badge, errorText, Field, fmtDate, fmtTime, HOS_SMALL_DIALOG_CLASS, HosTabs, hosGet, hosPost, INPUT_CLASS, money, MiniTable, Notice, PatientPicker, ReasonDialog, type Row,
  SELECT_CLASS, shiftDay, todayIso, useHosSetup,
} from "@/components/hospitals/hos-shared"

// غسيل الكلى (lib/hospital-care.ts): خطة لكل مريض (الوزن الجاف، الأيام والفترة، الجهاز المفضل، التهاب الكبد ب)، توليد جلسات الأسبوع،
// لوحة اليوم حسب الفترة والجهاز: بدء (وزن وضغط قبل ⇐ هدف السحب) وإنهاء (وزن وضغط بعد والمسحوب ⇐ بند الخدمة)، زيادة الوزن بين الجلسات > 3 كغ تُنبَّه.
const SHIFT: Record<string, string> = { morning: "صباحية", noon: "ظهرية", evening: "مسائية" }
const STATUS: Record<string, string> = { scheduled: "مجدولة", in_progress: "جارية", done: "منتهية", missed: "غياب", cancelled: "ملغاة" }
const TONE: Record<string, string> = { scheduled: "bg-sky-100 text-sky-800", in_progress: "bg-amber-100 text-amber-800", done: "bg-emerald-100 text-emerald-800", missed: "bg-rose-100 text-rose-700" }
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]

function PlanDialog({ plan, onClose, onDone }: { plan: Row | null; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => {
    if (!plan) return
    setError("")
    setPatient(plan.id ? { id: plan.patient_id, full_name: plan.full_name, mrn: plan.mrn } : null)
    setForm(plan.id ? { ...plan, weekdays: (plan.weekdays || []).map(Number) } : { duration_min: 240, weekdays: [], shift: "morning", hbv_positive: false, access_type: "AVF", is_active: true })
  }, [plan])
  if (!plan) return null
  const stations = (setup.dialysis_stations || []).filter((s) => s.is_active && Boolean(s.hbv_only) === Boolean(form.hbv_positive))
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريض")); return }
    try { await hosPost({ action: "dialysis_plan", ...form, patient_id: patient.id }); onDone(plan.id ? tr("تم تعديل الخطة") : tr("أُنشئت خطة الغسيل")) }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const input = (key: string, label: string, type = "number", required = false) => (
    <Field label={tr(label)} required={required}><input type={type} dir="ltr" className={INPUT_CLASS} value={form[key] ?? ""} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></Field>
  )
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><Waves className="h-5 w-5 text-sky-600" />{plan.id ? tr("تعديل خطة غسيل") : tr("خطة غسيل جديدة")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-3"><Field label={tr("المريض")} required>
            {plan.id ? <div className="rounded-md border bg-slate-50 px-2 py-1.5 text-sm dark:bg-slate-900"><b>{plan.full_name}</b> {plan.mrn}</div> : <PatientPicker value={patient} onChange={setPatient} />}
          </Field></div>
          {input("dry_weight", "الوزن الجاف (كغ)", "number", true)}{input("duration_min", "مدة الجلسة (دقيقة)")}
          <Field label={tr("الوصول الوعائي")}>
            <select className={SELECT_CLASS} value={form.access_type || ""} onChange={(e) => setForm({ ...form, access_type: e.target.value })}>
              <option value="AVF">AVF — {tr("ناسور")}</option><option value="AVG">AVG — {tr("طُعم")}</option><option value="CVC">CVC — {tr("قسطرة")}</option>
            </select>
          </Field>
          {input("dialyzer", "الفلتر", "text")}{input("blood_flow", "سرعة الدم (مل/د)")}{input("dialysate_flow", "سرعة المحلول (مل/د)")}
          <div className="sm:col-span-3"><Field label={tr("أيام الغسيل")} required>
            <div className="flex flex-wrap gap-1">
              {DAYS.map((day, index) => {
                const on = (form.weekdays || []).includes(index)
                return <button key={index} type="button" onClick={() => setForm({ ...form, weekdays: on ? form.weekdays.filter((d: number) => d !== index) : [...form.weekdays, index] })}
                  className={`rounded-lg border px-3 py-1.5 text-sm ${on ? "border-sky-600 bg-sky-600 text-white" : "bg-white dark:bg-slate-950"}`}>{tr(day)}</button>
              })}
            </div>
          </Field></div>
          <Field label={tr("الفترة")}>
            <select className={SELECT_CLASS} value={form.shift} onChange={(e) => setForm({ ...form, shift: e.target.value })}>{Object.entries(SHIFT).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          <Field label={tr("الجهاز المفضل")}>
            <select className={SELECT_CLASS} value={form.station_id || ""} onChange={(e) => setForm({ ...form, station_id: e.target.value })}>
              <option value="">{tr("أي جهاز متاح")}</option>{stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label={tr("خدمة الجلسة (الفوترة)")}>
            <select className={SELECT_CLASS} value={form.service_id || ""} onChange={(e) => setForm({ ...form, service_id: e.target.value })}>
              <option value="">{tr("بلا فوترة")}</option>{setup.services.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.name} — {money(s.price)}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={!!form.hbv_positive} onChange={(e) => setForm({ ...form, hbv_positive: e.target.checked, station_id: "" })} />{tr("التهاب الكبد ب إيجابي (أجهزة مخصصة فقط)")}</label>
          {plan.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />{tr("خطة فعّالة")}</label>}
          <div className="sm:col-span-3"><Field label={tr("ملاحظات")}><input className={INPUT_CLASS} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field></div>
        </div>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-sky-600 hover:bg-sky-700" onClick={() => void save()}>{tr("حفظ")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function ReadingsDialog({ session, mode, onClose, onDone }: { session: Row | null; mode: "start" | "finish"; onClose: () => void; onDone: (message: string) => void }) {
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => { if (session) { setForm({}); setError("") } }, [session])
  if (!session) return null
  const pre = mode === "start"
  const goal = pre && form.pre_weight ? Math.max(0, Math.round((Number(form.pre_weight) - Number(session.dry_weight)) * 100) / 100) : null
  const idwg = pre && form.pre_weight && session.prev_post_weight != null ? Math.round((Number(form.pre_weight) - Number(session.prev_post_weight)) * 100) / 100 : null
  const save = async () => {
    setError("")
    try { await hosPost({ action: pre ? "dialysis_start" : "dialysis_finish", id: session.id, ...form }); onDone(pre ? tr("بدأت الجلسة") : tr("انتهت الجلسة")) }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const input = (key: string, label: string) => <Field label={tr(label)} required><input type="number" dir="ltr" step="0.1" className={INPUT_CLASS} value={form[key] ?? ""} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></Field>
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{pre ? tr("بدء جلسة الغسيل") : tr("إنهاء جلسة الغسيل")} — {session.full_name}</DialogTitle>
        <div className="text-sm text-slate-600">{tr("الوزن الجاف")}: <b>{session.dry_weight}</b> · {tr("آخر وزن بعد الغسيل")}: <b>{session.prev_post_weight ?? "—"}</b>{!pre && <> · {tr("هدف السحب")}: <b>{session.uf_goal}</b></>}</div>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-3">
          {pre ? <>{input("pre_weight", "الوزن قبل (كغ)")}{input("pre_bp_sys", "الضغط الانقباضي")}{input("pre_bp_dia", "الضغط الانبساطي")}</>
            : <>{input("post_weight", "الوزن بعد (كغ)")}{input("post_bp_sys", "الضغط الانقباضي")}{input("post_bp_dia", "الضغط الانبساطي")}{input("uf_removed", "السوائل المسحوبة (لتر)")}
              <div className="sm:col-span-2"><Field label={tr("ملاحظات")}><input className={INPUT_CLASS} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field></div></>}
        </div>
        {goal != null && <Notice text={`${tr("هدف السحب")}: ${goal} ${tr("لتر")}`} />}
        {idwg != null && idwg > 3 && <Notice tone="warn" text={`${tr("زيادة الوزن بين الجلستين")} ${idwg} ${tr("كغ — أكثر من 3 كغ")}`} />}
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
          <Button className={pre ? "bg-amber-500 hover:bg-amber-600" : "bg-emerald-600 hover:bg-emerald-700"} onClick={() => void save()}>{pre ? tr("بدء") : tr("إنهاء")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function HistoryDialog({ patient, onClose }: { patient: Row | null; onClose: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  useEffect(() => { if (patient) hosGet<{ rows: Row[] }>(`view=dialysis-history&id=${patient.patient_id}`).then((r) => setRows(r.rows)).catch(() => setRows([])) }, [patient])
  if (!patient) return null
  const max = Math.max(1, ...rows.map((r) => Number(r.pre_weight) || 0))
  const min = Math.min(...rows.filter((r) => r.post_weight != null).map((r) => Number(r.post_weight)), max) - 1
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()}>
        <DialogTitle className="font-bold">{tr("سجل الأوزان")} — {patient.full_name} <span className="text-sm font-normal text-slate-500">({tr("الوزن الجاف")} {patient.dry_weight})</span></DialogTitle>
        <MiniTable rows={rows} rowKey={(r) => `${r.session_date}`} maxHeight={420} empty={tr("لا جلسات")}
          columns={[
            { label: tr("التاريخ"), render: (r) => fmtDate(r.session_date) },
            { label: tr("قبل"), render: (r) => r.pre_weight ?? "" }, { label: tr("بعد"), render: (r) => r.post_weight ?? "" },
            { label: tr("المسحوب"), render: (r) => r.uf_removed ?? "" },
            { label: tr("الوزن"), className: "w-full", render: (r) => r.pre_weight == null ? <Badge value={r.status} labels={STATUS} tone={TONE[r.status]} /> : (
              <div className="relative h-3 rounded bg-slate-100 dark:bg-slate-800">
                <div className="absolute inset-y-0 rounded bg-sky-400" style={{ insetInlineStart: `${((Number(r.post_weight ?? r.pre_weight) - min) / (max - min)) * 100}%`, width: `${Math.max(2, ((Number(r.pre_weight) - Number(r.post_weight ?? r.pre_weight)) / (max - min)) * 100)}%` }} />
              </div>
            ) },
          ]} />
      </DialogContent>
    </Dialog>
  )
}

export function HosDialysis() {
  const [tab, setTab] = useState<"day" | "plans">("day")
  const [date, setDate] = useState(todayIso())
  const [day, setDay] = useState<Row>({ stations: [], sessions: [] })
  const [plans, setPlans] = useState<Row[]>([])
  const [showInactive, setShowInactive] = useState(false)
  const [planEdit, setPlanEdit] = useState<Row | null>(null)
  const [readings, setReadings] = useState<{ session: Row; mode: "start" | "finish" } | null>(null)
  const [cancelFor, setCancelFor] = useState<Row | null>(null)
  const [history, setHistory] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try {
      if (tab === "day") setDay(await hosGet<Row>(`view=dialysis-day&date=${date}`))
      else setPlans((await hosGet<{ rows: Row[] }>(`view=dialysis-plans&all=${showInactive ? 1 : 0}`)).rows)
      setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [tab, date, showInactive])
  useEffect(() => { void load() }, [load])
  const done = (message: string) => { setNotice(message); void load() }
  const act = async (payload: Row, message: string) => {
    setError(""); setNotice("")
    try { const res = await hosPost<Row>(payload); done(res?.created != null ? `${message}: ${res.created}${res.skipped?.length ? ` — ${tr("بلا جهاز شاغر")}: ${res.skipped.join("، ")}` : ""}` : message) }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const isToday = date === todayIso()

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Waves className="h-5 w-5 text-sky-600" /><b>{tr("غسيل الكلى")}</b>
        <HosTabs value={tab} onChange={setTab} tabs={[{ key: "day", label: tr("جلسات اليوم") }, { key: "plans", label: tr("خطط المرضى") }]} />
        {tab === "day" ? (
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => setDate(shiftDay(date, -1))}><ChevronRight className="h-4 w-4" /></Button>
            <input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-40`)} value={date} onChange={(e) => setDate(e.target.value || todayIso())} />
            <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => setDate(shiftDay(date, 1))}><ChevronLeft className="h-4 w-4" /></Button>
          </div>
        ) : <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />{tr("إظهار الموقوفة")}</label>}
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        {tab === "day" && date >= todayIso() && <Button variant="outline" onClick={() => void act({ action: "dialysis_generate", from: date }, tr("جلسات جديدة للأسبوع"))}><CalendarPlus className="me-1.5 h-4 w-4" />{tr("توليد جلسات الأسبوع")}</Button>}
        {tab === "plans" && <Button className="bg-sky-600 hover:bg-sky-700" onClick={() => setPlanEdit({})}><Plus className="me-1.5 h-4 w-4" />{tr("خطة غسيل")}</Button>}
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />

      {tab === "day" && (
        <div className="grid gap-3">
          {!day.stations.length && <div className="rounded-xl border border-dashed bg-white p-10 text-center text-slate-500 dark:bg-slate-950">{tr("لا أجهزة غسيل — عرّفها من إعدادات وتعريفات المستشفى")}</div>}
          {Object.entries(SHIFT).map(([shift, label]) => {
            const list = (day.sessions as Row[]).filter((s) => s.shift === shift)
            if (!list.length) return null
            return (
              <section key={shift} className="rounded-xl border bg-white p-3 dark:bg-slate-950">
                <b className="mb-2 block">{tr("الفترة")} {tr(label)} <span className="text-xs font-normal text-slate-500">({list.length})</span></b>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2">
                  {list.map((s) => (
                    <div key={s.id} className="grid gap-1 rounded-lg border p-2 text-sm">
                      <div className="flex items-center gap-2"><b>{s.station_name}</b>{s.hbv_positive && <span className="rounded bg-rose-100 px-1.5 text-[11px] font-bold text-rose-700">HBV</span>}<span className="grow" /><Badge value={s.status} labels={STATUS} tone={TONE[s.status]} /></div>
                      <button type="button" className="text-start font-semibold hover:underline" onClick={() => setHistory(s)}>{s.full_name} <span className="text-xs font-normal text-slate-500">{s.mrn}</span></button>
                      <div className="text-xs text-slate-600">{tr("الجاف")} {s.dry_weight} · {s.access_type || ""} · {s.duration_min} {tr("د")}</div>
                      {s.pre_weight != null && <div className="text-xs">{tr("قبل")} <b>{s.pre_weight}</b> ({s.pre_bp_sys}/{s.pre_bp_dia}) · {tr("الهدف")} <b>{s.uf_goal}</b>{s.started_at ? ` · ${fmtTime(s.started_at)}` : ""}</div>}
                      {s.post_weight != null && <div className="text-xs">{tr("بعد")} <b>{s.post_weight}</b> ({s.post_bp_sys}/{s.post_bp_dia}) · {tr("سُحب")} <b>{s.uf_removed}</b></div>}
                      {s.idwg_high && <div className="flex items-center gap-1 text-xs font-bold text-rose-600"><AlertTriangle className="h-3 w-3" />{tr("زيادة بين الجلستين")} {s.idwg} {tr("كغ")}</div>}
                      <div className="mt-1 flex flex-wrap gap-1">
                        {s.status === "scheduled" && isToday && <Button size="sm" className="h-7 bg-amber-500 px-2 text-xs hover:bg-amber-600" onClick={() => setReadings({ session: s, mode: "start" })}><Play className="me-1 h-3 w-3" />{tr("بدء")}</Button>}
                        {s.status === "in_progress" && <Button size="sm" className="h-7 bg-emerald-600 px-2 text-xs hover:bg-emerald-700" onClick={() => setReadings({ session: s, mode: "finish" })}><CheckCircle2 className="me-1 h-3 w-3" />{tr("إنهاء")}</Button>}
                        {s.status === "scheduled" && date <= todayIso() && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" title={tr("غياب")} onClick={() => void act({ action: "dialysis_mark", id: s.id, status: "missed" }, tr("سُجّل الغياب"))}><UserX className="h-3 w-3" /></Button>}
                        {s.status === "scheduled" && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-600" title={tr("إلغاء")} onClick={() => setCancelFor(s)}><Ban className="h-3 w-3" /></Button>}
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" title={tr("سجل الأوزان")} onClick={() => setHistory(s)}><History className="h-3 w-3" /></Button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )
          })}
          {day.stations.length > 0 && !day.sessions.length && <div className="rounded-xl border border-dashed bg-white p-10 text-center text-slate-500 dark:bg-slate-950">{tr("لا جلسات في هذا اليوم — استخدم «توليد جلسات الأسبوع»")}</div>}
        </div>
      )}

      {tab === "plans" && (
        <ReportGrid rows={plans} height="calc(100dvh - 12rem)" onRowDoubleClick={(r: Row) => setPlanEdit(r)}
          columns={[
            { key: "full_name", label: tr("المريض"), width: 200 }, { key: "mrn", label: tr("رقم الملف"), width: 90 },
            { key: "dry_weight", label: tr("الوزن الجاف"), width: 90, type: "number" }, { key: "last_post_weight", label: tr("آخر وزن"), width: 90, type: "number" },
            { key: "days", label: tr("الأيام"), width: 200, value: (r: Row) => (r.weekdays || []).map((d: number) => tr(DAYS[d])).join("، ") },
            { key: "shift", label: tr("الفترة"), width: 80, value: (r: Row) => tr(SHIFT[r.shift] || r.shift) },
            { key: "station_name", label: tr("الجهاز"), width: 110 }, { key: "access_type", label: tr("الوصول"), width: 70 },
            { key: "hbv", label: "HBV", width: 60, value: (r: Row) => (r.hbv_positive ? "+" : "") },
            { key: "service_name", label: tr("الخدمة"), width: 150 }, { key: "is_active", label: tr("فعّالة"), width: 70, value: (r: Row) => (r.is_active ? tr("نعم") : tr("لا")) },
          ]} />
      )}

      <PlanDialog plan={planEdit} onClose={() => setPlanEdit(null)} onDone={(m) => { setPlanEdit(null); done(m) }} />
      <ReadingsDialog session={readings?.session || null} mode={readings?.mode || "start"} onClose={() => setReadings(null)} onDone={(m) => { setReadings(null); done(m) }} />
      <HistoryDialog patient={history} onClose={() => setHistory(null)} />
      <ReasonDialog open={!!cancelFor} title={`${tr("إلغاء جلسة")} — ${cancelFor?.full_name || ""}`} label={tr("سبب الإلغاء")} onClose={() => setCancelFor(null)}
        onSubmit={async (reason) => { await hosPost({ action: "dialysis_mark", id: cancelFor!.id, status: "cancelled", reason }); setCancelFor(null); done(tr("أُلغيت الجلسة")) }} />
    </div>
  )
}
