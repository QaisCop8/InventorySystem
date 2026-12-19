"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { ArrowLeftRight, BedDouble, Ban, ClipboardList, LogOut, Pill, Plus, Printer, RefreshCw, Search, Sparkles, Wallet, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { ReportGrid } from "@/components/reports/report-grid"
import { VisitChart } from "@/components/hospitals/hos-visit-chart"
import { CheckoutDialog, printHospitalReceipt } from "@/components/hospitals/hos-registration"
import {
  Badge, errorText, esc, Field, fmtDate, fmtDateTime, genderName, HOS_DIALOG_CLASS, HOS_SMALL_DIALOG_CLASS, HosTabs, hosGet, hosPost, INPUT_CLASS, matches, MiniTable,
  money, Notice, printHtml, type Row, SELECT_CLASS, useHosSetup,
} from "@/components/hospitals/hos-shared"

// التنويم: لوحة الأسرّة حسب الأجنحة، الإدخال (من لوحة الأسرّة أو زر «إدخال مريض»)، ملف الإدخال (الملف الطبي، MAR، الأدوية المصروفة،
// حركة الأسرّة)، النقل والخروج والإلغاء، والقبض بنفس نافذة القبض في التسجيل (lib/hospital-inpatient.ts).
const BED_STATUS: Record<string, string> = { available: "متاح", occupied: "مشغول", cleaning: "تنظيف", maintenance: "صيانة" }
const BED_TONE: Record<string, string> = {
  available: "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40", occupied: "border-sky-300 bg-sky-50 dark:bg-sky-950/40",
  cleaning: "border-amber-300 bg-amber-50 dark:bg-amber-950/40", maintenance: "border-slate-300 bg-slate-100 dark:bg-slate-800",
}
const ADMISSION_STATUS: Record<string, string> = { admitted: "منوَّم", discharged: "خرج", cancelled: "ملغى" }
const DISCHARGE_TYPE: Record<string, string> = { home: "خروج إلى المنزل", transfer: "تحويل إلى مستشفى آخر", against_advice: "خروج على مسؤوليته", death: "وفاة", other: "أخرى" }
const MAR_STATUS: Record<string, string> = { given: "أُعطيت", held: "أُجّلت", refused: "رفض المريض" }

function PatientPicker({ value, onChange }: { value: Row | null; onChange: (patient: Row | null) => void }) {
  const [query, setQuery] = useState("")
  const [hits, setHits] = useState<Row[]>([])
  useEffect(() => {
    if (!query.trim()) { setHits([]); return }
    const timer = setTimeout(() => { hosGet<{ rows: Row[] }>(`view=patients&limit=15&search=${encodeURIComponent(query)}`).then((r) => setHits(r.rows)).catch(() => setHits([])) }, 250)
    return () => clearTimeout(timer)
  }, [query])
  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-md border bg-teal-50 px-2 py-1.5 text-sm dark:bg-teal-950">
        <b className="grow">{value.full_name}</b><span className="text-xs text-slate-500">{value.mrn}</span>
        <button type="button" className="text-xs text-rose-600" onClick={() => onChange(null)}>{tr("تغيير")}</button>
      </div>
    )
  }
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute start-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input className={`${INPUT_CLASS} ps-8`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("اسم المريض أو رقم الملف أو الهوية")} autoFocus />
      {hits.length > 0 && (
        <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border bg-white shadow-lg dark:bg-slate-950">
          {hits.map((p) => (
            <button key={p.id} type="button" className="flex w-full items-center gap-2 px-2 py-1.5 text-start text-sm hover:bg-teal-50 dark:hover:bg-slate-900" onClick={() => { onChange(p); setQuery(""); setHits([]) }}>
              <b className="grow">{p.full_name}</b><span className="text-xs text-slate-500">{p.mrn}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function freeBeds(board: Row | null, exceptId?: number) {
  return (board?.wards || []).flatMap((w: Row) => w.beds.filter((b: Row) => b.status === "available" && b.id !== exceptId).map((b: Row) => ({ ...b, ward_name: w.name })))
}

function AdmitDialog({ open, bedId, board, onClose, onDone }: { open: boolean; bedId: number | null; board: Row | null; onClose: () => void; onDone: (admissionId: number) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState({ doctor_id: "", bed_id: "", reason: "", admit_diagnosis: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setPatient(null); setForm({ doctor_id: "", bed_id: bedId ? String(bedId) : "", reason: "", admit_diagnosis: "" }); setError("") } }, [open, bedId])
  const beds = freeBeds(board)
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريض")); return }
    setBusy(true)
    try { const res = await hosPost<Row>({ action: "admit", patient_id: patient.id, ...form }); onDone(Number(res.id)) }
    catch (cause) { setError(errorText(cause, tr("تعذر إدخال المريض"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><BedDouble className="h-5 w-5 text-teal-600" />{tr("إدخال مريض")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("المريض")} wide required><PatientPicker value={patient} onChange={setPatient} /></Field>
          {patient?.allergies && <div className="sm:col-span-2"><Notice tone="warn" text={`${tr("حساسية")}: ${patient.allergies}`} /></div>}
          <Field label={tr("الطبيب المعالج")} required>
            <select className={SELECT_CLASS} value={form.doctor_id} onChange={(e) => setForm({ ...form, doctor_id: e.target.value })}>
              <option value="" />{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label={tr("السرير")} required>
            <select className={SELECT_CLASS} value={form.bed_id} onChange={(e) => setForm({ ...form, bed_id: e.target.value })}>
              <option value="" />{beds.map((b: Row) => <option key={b.id} value={b.id}>{b.ward_name} / {b.code}{b.room ? ` (${b.room})` : ""} — {money(b.daily_price)}</option>)}
            </select>
          </Field>
          <Field label={tr("سبب الإدخال")} wide required><textarea className={`${INPUT_CLASS} h-20 py-1`} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <Field label={tr("التشخيص المبدئي")} wide><input className={INPUT_CLASS} value={form.admit_diagnosis} onChange={(e) => setForm({ ...form, admit_diagnosis: e.target.value })} /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
          <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => void save()}><BedDouble className="me-1.5 h-4 w-4" />{tr("إدخال")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** نافذة صغيرة عامة: نقل/خروج/إلغاء */
function ActionDialog({ kind, admission, board, onClose, onDone }: { kind: "transfer" | "discharge" | "cancel" | null; admission: Row; board: Row | null; onClose: () => void; onDone: (kind: string) => void }) {
  const { setup } = useHosSetup()
  const [form, setForm] = useState<Row>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { setForm(kind === "discharge" ? { discharge_type: "home", discharge_summary: "" } : {}); setError("") }, [kind])
  if (!kind) return null
  const title = kind === "transfer" ? tr("نقل المريض إلى سرير آخر") : kind === "discharge" ? tr("خروج المريض") : tr("إلغاء الإدخال")
  const save = async () => {
    setError(""); setBusy(true)
    try {
      const action = kind === "transfer" ? "bed_transfer" : kind === "discharge" ? "discharge" : "admission_cancel"
      await hosPost({ action, id: admission.id, ...form })
      onDone(kind)
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{title} — {admission.patient_name}</DialogTitle>
        <FormErrorMessages error={error} />
        {kind === "transfer" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("السرير الجديد")} required>
              <select className={SELECT_CLASS} value={form.bed_id || ""} onChange={(e) => setForm({ ...form, bed_id: e.target.value })}>
                <option value="" />{freeBeds(board, admission.bed_id).map((b: Row) => <option key={b.id} value={b.id}>{b.ward_name} / {b.code} — {money(b.daily_price)}</option>)}
              </select>
            </Field>
            <Field label={tr("الطبيب المعالج")}>
              <select className={SELECT_CLASS} value={form.doctor_id || ""} onChange={(e) => setForm({ ...form, doctor_id: e.target.value })}>
                <option value="">{tr("بدون تغيير")}</option>{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
            <Field label={tr("ملاحظة")} wide><input className={INPUT_CLASS} value={form.note || ""} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
          </div>
        )}
        {kind === "discharge" && (
          <div className="grid gap-3">
            <Field label={tr("نوع الخروج")} required>
              <select className={SELECT_CLASS} value={form.discharge_type} onChange={(e) => setForm({ ...form, discharge_type: e.target.value })}>
                {Object.entries(DISCHARGE_TYPE).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
              </select>
            </Field>
            <Field label={tr("ملخص الخروج")} required>
              <textarea className={`${INPUT_CLASS} h-40 py-1`} value={form.discharge_summary} onChange={(e) => setForm({ ...form, discharge_summary: e.target.value })}
                placeholder={tr("التشخيص النهائي، العلاج خلال الإقامة، الحالة عند الخروج، الأدوية والتعليمات والمراجعة")} />
            </Field>
          </div>
        )}
        {kind === "cancel" && (
          <Field label={tr("سبب الإلغاء")} required><input className={INPUT_CLASS} value={form.reason || ""} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tr("إغلاق")}</Button>
          <Button className={kind === "cancel" ? "bg-rose-600 hover:bg-rose-700" : "bg-teal-600 hover:bg-teal-700"} disabled={busy} onClick={() => void save()}>{tr("حفظ")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function printDischarge(data: Row) {
  const a = data.admission
  printHtml(tr("ملخص الخروج"), `
    <h1>${esc(tr("ملخص الخروج"))} — ${esc(a.admission_no)}</h1>
    <table><tbody>
      <tr><th>${esc(tr("المريض"))}</th><td>${esc(a.patient_name)} (${esc(a.mrn)}) ${esc(genderName(a.gender))} ${esc(a.age ?? "")}</td></tr>
      <tr><th>${esc(tr("الطبيب المعالج"))}</th><td>${esc(a.doctor_name || "")}</td></tr>
      <tr><th>${esc(tr("تاريخ الإدخال"))}</th><td>${esc(fmtDateTime(a.admitted_at))}</td></tr>
      <tr><th>${esc(tr("تاريخ الخروج"))}</th><td>${esc(fmtDateTime(a.discharged_at))} — ${esc(tr(DISCHARGE_TYPE[a.discharge_type] || ""))}</td></tr>
      <tr><th>${esc(tr("سبب الإدخال"))}</th><td>${esc(a.reason || "")}</td></tr>
      <tr><th>${esc(tr("التشخيص المبدئي"))}</th><td>${esc(a.admit_diagnosis || "")}</td></tr>
    </tbody></table>
    <h2>${esc(tr("ملخص الخروج"))}</h2><p style="white-space:pre-wrap">${esc(a.discharge_summary || "")}</p>
    <h2>${esc(tr("الأدوية"))}</h2>
    <ul>${data.medications.map((m: Row) => `<li>${esc([m.drug_name, m.dose, m.frequency, m.instructions].filter(Boolean).join(" — "))}</li>`).join("")}</ul>`)
}

function AdmissionView({ admissionId, board, onClose, onChanged }: { admissionId: number; board: Row | null; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<Row | null>(null)
  const [tab, setTab] = useState<"chart" | "mar" | "drugs" | "beds">("chart")
  const [action, setAction] = useState<"transfer" | "discharge" | "cancel" | null>(null)
  const [checkout, setCheckout] = useState(false)
  const [due, setDue] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [marForm, setMarForm] = useState<Row | null>(null)
  const load = useCallback(async () => {
    try {
      const res = await hosGet<Row>(`view=admission&id=${admissionId}`)
      setData(res); setError("")
      hosGet<Row>(`view=billing-state&id=${res.admission.visit_id}`).then(setDue).catch(() => setDue(null))
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل الإدخال"))) }
  }, [admissionId])
  useEffect(() => { void load() }, [load])
  const a = data?.admission
  const active = a?.status === "admitted"
  const unbilled = (due?.lines || []).reduce((s: number, l: Row) => s + Number(l.quantity) * Number(l.price), 0)
  const saveMar = async () => {
    if (!marForm) return
    try { await hosPost({ action: "mar", id: admissionId, ...marForm }); setMarForm(null); await load() }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="sr-only">{tr("ملف الإدخال")}</DialogTitle>
        {!a ? <div className="p-6"><FormErrorMessages error={error} /></div> : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b bg-teal-50/60 px-4 py-3 dark:bg-teal-950/40">
              <BedDouble className="h-6 w-6 text-teal-700" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><b className="text-lg">{a.patient_name}</b><span className="text-xs text-slate-500">{a.mrn} · {genderName(a.gender)} {a.age ?? ""}</span>
                  <Badge value={a.status} labels={ADMISSION_STATUS} tone={active ? "bg-sky-100 text-sky-800" : undefined} /></div>
                <div className="text-xs text-slate-600">{a.admission_no} · {a.ward_name} / {a.bed_code} · {a.doctor_name} · {tr("منذ")} {fmtDate(a.admitted_at)} ({a.days} {tr("يوم")})</div>
                {a.allergies && <div className="text-xs font-bold text-rose-600">{tr("حساسية")}: {a.allergies}</div>}
              </div>
              <span className="grow" />
              <div className="text-end text-xs"><div className="text-slate-500">{tr("غير مفوتر")}</div><b className="text-base">{money(unbilled)}</b>
                {Number(due?.due) > 0 && <div className="text-rose-600">{tr("مستحق")} {money(due?.due)}</div>}</div>
              {active && <Button variant="outline" size="sm" onClick={() => setAction("transfer")}><ArrowLeftRight className="me-1.5 h-4 w-4" />{tr("نقل")}</Button>}
              {active && <Button size="sm" className="bg-teal-600 hover:bg-teal-700" onClick={() => setAction("discharge")}><LogOut className="me-1.5 h-4 w-4" />{tr("خروج")}</Button>}
              <Button variant="outline" size="sm" onClick={() => setCheckout(true)}><Wallet className="me-1.5 h-4 w-4" />{tr("الفوترة والقبض")}</Button>
              {a.status === "discharged" && <Button variant="outline" size="sm" onClick={() => printDischarge(data!)}><Printer className="me-1.5 h-4 w-4" />{tr("ملخص الخروج")}</Button>}
              {active && <Button variant="ghost" size="sm" className="text-rose-600" onClick={() => setAction("cancel")}><Ban className="me-1.5 h-4 w-4" />{tr("إلغاء الإدخال")}</Button>}
            </div>
            <div className="px-4 pt-2"><FormErrorMessages error={error} />{notice && <Notice text={notice} />}</div>
            <div className="px-4 pt-2">
              <HosTabs value={tab} onChange={setTab} tabs={[
                { key: "chart", label: tr("الملف الطبي") }, { key: "mar", label: tr("إعطاء الأدوية (MAR)"), count: data!.medications.length },
                { key: "drugs", label: tr("الأدوية المصروفة"), count: data!.dispenses.length }, { key: "beds", label: tr("حركة الأسرّة"), count: data!.moves.length },
              ]} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {tab === "chart" && <VisitChart visitId={Number(a.visit_id)} mode="doctor" onChanged={() => void load()} />}
              {tab === "mar" && (
                <div className="grid gap-3">
                  <MiniTable rows={data!.medications} rowKey={(m) => m.id} empty={tr("لا أدوية موصوفة — أضفها من تبويب الوصفات في الملف الطبي")}
                    columns={[
                      { label: tr("الدواء"), className: "w-full whitespace-normal", render: (m) => <span><b>{m.drug_name}</b> <span className="text-xs text-slate-500">{[m.dose, m.route, m.frequency].filter(Boolean).join(" · ")}</span></span> },
                      { label: tr("الجرعات المعطاة"), render: (m) => m.given_count },
                      { label: tr("آخر جرعة"), render: (m) => fmtDateTime(m.last_given) },
                      { label: "", render: (m) => active ? <Button size="sm" className="bg-teal-600 hover:bg-teal-700" onClick={() => setMarForm({ prescription_item_id: m.id, drug_name: m.drug_name, status: "given", dose: m.dose || "", reason: "" })}><Pill className="me-1 h-4 w-4" />{tr("تسجيل جرعة")}</Button> : null },
                    ]} />
                  {marForm && (
                    <div className="grid gap-2 rounded-xl border bg-white p-3 sm:grid-cols-[1fr_10rem_10rem_auto] sm:items-end dark:bg-slate-950">
                      <b className="sm:col-span-4">{marForm.drug_name}</b>
                      <Field label={tr("الحالة")}>
                        <select className={SELECT_CLASS} value={marForm.status} onChange={(e) => setMarForm({ ...marForm, status: e.target.value })}>
                          {Object.entries(MAR_STATUS).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
                        </select>
                      </Field>
                      <Field label={tr("الجرعة")}><input className={INPUT_CLASS} value={marForm.dose} onChange={(e) => setMarForm({ ...marForm, dose: e.target.value })} /></Field>
                      <Field label={tr("السبب")} required={marForm.status !== "given"}><input className={INPUT_CLASS} value={marForm.reason} onChange={(e) => setMarForm({ ...marForm, reason: e.target.value })} /></Field>
                      <div className="flex gap-1"><Button size="sm" className="bg-teal-600 hover:bg-teal-700" onClick={() => void saveMar()}>{tr("حفظ")}</Button><Button size="sm" variant="outline" onClick={() => setMarForm(null)}>{tr("إلغاء")}</Button></div>
                    </div>
                  )}
                  <b className="text-sm">{tr("سجل الجرعات")}</b>
                  <MiniTable rows={data!.mar} rowKey={(m) => m.id} empty={tr("لا جرعات مسجلة")} maxHeight={320}
                    columns={[{ label: tr("الوقت"), render: (m) => fmtDateTime(m.given_at) }, { label: tr("الدواء"), className: "w-full", render: (m) => m.drug_name },
                      { label: tr("الجرعة"), render: (m) => m.dose || "" }, { label: tr("الحالة"), render: (m) => <Badge value={m.status} labels={MAR_STATUS} tone={m.status === "given" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"} /> },
                      { label: tr("السبب"), render: (m) => m.reason || "" }, { label: tr("الممرض"), render: (m) => m.user_name || "" }]} />
                </div>
              )}
              {tab === "drugs" && (
                <MiniTable rows={data!.dispenses} rowKey={(d) => d.id} empty={tr("لم يُصرف شيء من الصيدلية")}
                  columns={[{ label: tr("الوقت"), render: (d) => fmtDateTime(d.created_at) }, { label: tr("الصنف"), className: "w-full", render: (d) => d.item_name },
                    { label: tr("الكمية"), render: (d) => Number(d.quantity) - Number(d.returned_qty) }, { label: tr("السعر"), render: (d) => money(d.unit_price) },
                    { label: tr("مفوتر"), render: (d) => (d.billed ? "✓" : "") }, { label: tr("الصيدلي"), render: (d) => d.user_name || "" }]} />
              )}
              {tab === "beds" && (
                <MiniTable rows={data!.moves} rowKey={(m) => m.id}
                  columns={[{ label: tr("السرير"), className: "w-full", render: (m) => `${m.ward_name} / ${m.bed_code}` }, { label: tr("من"), render: (m) => fmtDateTime(m.from_at) },
                    { label: tr("إلى"), render: (m) => (m.to_at ? fmtDateTime(m.to_at) : tr("حالياً")) }, { label: tr("الليالي"), render: (m) => m.nights },
                    { label: tr("أجرة اليوم"), render: (m) => money(m.daily_price) }, { label: tr("ملاحظة"), render: (m) => m.note || "" }]} />
              )}
            </div>
            <ActionDialog kind={action} admission={a} board={board} onClose={() => setAction(null)}
              onDone={(kind) => { setAction(null); setNotice(kind === "discharge" ? tr("تم خروج المريض — أصدر الفاتورة واقبض المستحق") : kind === "transfer" ? tr("تم نقل المريض") : tr("تم إلغاء الإدخال")); void load(); onChanged() }} />
            <CheckoutDialog open={checkout} patient={{ full_name: a.patient_name }} visits={[{ id: a.visit_id, visit_no: a.admission_no, doctor_name: a.doctor_name, due: due?.due || 0, unbilled }]}
              onClose={() => setCheckout(false)}
              onDone={(paymentId) => { setCheckout(false); void load(); onChanged(); if (paymentId) void printHospitalReceipt(paymentId) }} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function HosInpatient() {
  const [view, setView] = useState<"board" | "list">("board")
  const [board, setBoard] = useState<Row | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [filters, setFilters] = useState({ status: "admitted", search: "" })
  const [admitBed, setAdmitBed] = useState<number | null | undefined>(undefined)
  const [openId, setOpenId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [wardFilter, setWardFilter] = useState("")

  const loadBoard = useCallback(async () => {
    try { setBoard(await hosGet<Row>("view=bed-board")); setError("") } catch (cause) { setError(errorText(cause, tr("تعذر تحميل الأسرّة"))) }
  }, [])
  const loadList = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=admissions&status=${filters.status}`)).rows); setError("") } catch (cause) { setError(errorText(cause, tr("تعذر تحميل الإدخالات"))) }
  }, [filters.status])
  useEffect(() => { void loadBoard(); const timer = setInterval(() => void loadBoard(), 60000); return () => clearInterval(timer) }, [loadBoard])
  useEffect(() => { if (view === "list") void loadList() }, [view, loadList])
  const refresh = () => { void loadBoard(); if (view === "list") void loadList() }

  const setStatus = async (bedId: number, status: string) => {
    try { await hosPost({ action: "bed_status", id: bedId, status }); await loadBoard() } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const totals = useMemo(() => {
    const beds = (board?.wards || []).flatMap((w: Row) => w.beds)
    return { total: beds.length, occupied: beds.filter((b: Row) => b.status === "occupied").length, free: beds.filter((b: Row) => b.status === "available").length }
  }, [board])
  const list = rows.filter((r) => matches(`${r.patient_name} ${r.mrn} ${r.admission_no} ${r.ward_name} ${r.bed_code}`, filters.search))
  const wards = (board?.wards || []).filter((w: Row) => !wardFilter || String(w.id) === wardFilter)

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <BedDouble className="h-5 w-5 text-teal-600" /><b>{tr("التنويم والأسرّة")}</b>
        <span className="text-xs text-slate-500">{tr("{0} سرير — {1} مشغول — {2} متاح", String(totals.total), String(totals.occupied), String(totals.free))}</span>
        <div className="ms-2 flex overflow-hidden rounded-md border text-sm">
          <button type="button" className={`px-3 py-1.5 ${view === "board" ? "bg-teal-600 text-white" : ""}`} onClick={() => setView("board")}><BedDouble className="me-1 inline h-4 w-4" />{tr("لوحة الأسرّة")}</button>
          <button type="button" className={`px-3 py-1.5 ${view === "list" ? "bg-teal-600 text-white" : ""}`} onClick={() => setView("list")}><ClipboardList className="me-1 inline h-4 w-4" />{tr("سجل الإدخالات")}</button>
        </div>
        <span className="grow" />
        {view === "board" && (
          <select className={`${SELECT_CLASS} w-44`} value={wardFilter} onChange={(e) => setWardFilter(e.target.value)}>
            <option value="">{tr("كل الأجنحة")}</option>{(board?.wards || []).map((w: Row) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        )}
        {view === "list" && (
          <>
            <select className={`${SELECT_CLASS} w-36`} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">{tr("الكل")}</option>{Object.entries(ADMISSION_STATUS).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
            </select>
            <input className={`${INPUT_CLASS} w-56`} value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder={tr("بحث")} />
          </>
        )}
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={refresh}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setAdmitBed(null)}><Plus className="me-1.5 h-4 w-4" />{tr("إدخال مريض")}</Button>
      </div>
      <FormErrorMessages error={error} />

      {view === "board" && (
        <div className="grid gap-3">
          {!wards.length && <div className="rounded-xl border border-dashed bg-white p-10 text-center text-slate-500 dark:bg-slate-950">{tr("لا أجنحة أو أسرّة — عرّفها من إعدادات وتعريفات المستشفى")}</div>}
          {wards.map((w: Row) => (
            <section key={w.id} className="rounded-xl border bg-white p-3 dark:bg-slate-950">
              <div className="mb-2 flex items-center gap-2"><b>{w.name}</b><span className="text-xs text-slate-500">{w.occupied}/{w.beds.length}</span></div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2">
                {w.beds.map((b: Row) => (
                  <div key={b.id} className={`flex min-h-24 flex-col gap-1 rounded-lg border-2 p-2 text-sm ${BED_TONE[b.status] || ""}`}>
                    <div className="flex items-center gap-1"><BedDouble className="h-4 w-4" /><b>{b.code}</b>{b.room && <span className="text-xs text-slate-500">({b.room})</span>}
                      <span className="grow" /><span className="text-[11px] text-slate-600">{tr(BED_STATUS[b.status] || b.status)}</span></div>
                    {b.admission_id ? (
                      <button type="button" className="flex grow flex-col items-start text-start hover:underline" onClick={() => setOpenId(Number(b.admission_id))}>
                        <span className="font-semibold">{b.patient_name}</span>
                        <span className="text-[11px] text-slate-600">{b.mrn} · {genderName(b.gender)} {b.age ?? ""}</span>
                        <span className="text-[11px] text-slate-600">{b.doctor_name} · {fmtDate(b.admitted_at)}</span>
                      </button>
                    ) : (
                      <div className="mt-auto flex flex-wrap gap-1">
                        {b.status === "available" && <Button size="sm" className="h-7 bg-teal-600 px-2 text-xs hover:bg-teal-700" onClick={() => setAdmitBed(Number(b.id))}><Plus className="me-1 h-3 w-3" />{tr("إدخال")}</Button>}
                        {b.status !== "available" && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void setStatus(Number(b.id), "available")}><Sparkles className="me-1 h-3 w-3" />{tr("جاهز")}</Button>}
                        {b.status === "available" && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" title={tr("صيانة")} onClick={() => void setStatus(Number(b.id), "maintenance")}><Wrench className="h-3 w-3" /></Button>}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {view === "list" && (
        <ReportGrid rows={list} height="calc(100dvh - 12rem)" onRowDoubleClick={(r: Row) => setOpenId(Number(r.id))} onRowEnter={(r: Row) => setOpenId(Number(r.id))}
          columns={[
            { key: "admission_no", label: tr("رقم الإدخال"), width: 110 },
            { key: "patient_name", label: tr("المريض"), width: 200 },
            { key: "mrn", label: tr("رقم الملف"), width: 100 },
            { key: "ward", label: tr("السرير"), width: 150, value: (r: Row) => `${r.ward_name || ""} / ${r.bed_code || ""}` },
            { key: "doctor_name", label: tr("الطبيب"), width: 150 },
            { key: "admitted_at", label: tr("الإدخال"), width: 140, value: (r: Row) => fmtDateTime(r.admitted_at) },
            { key: "discharged_at", label: tr("الخروج"), width: 140, value: (r: Row) => fmtDateTime(r.discharged_at) },
            { key: "days", label: tr("الأيام"), width: 70, type: "number", decimals: 0 },
            { key: "status", label: tr("الحالة"), width: 90, value: (r: Row) => tr(ADMISSION_STATUS[r.status] || r.status) },
            { key: "reason", label: tr("سبب الإدخال"), width: 220 },
          ]} />
      )}

      <AdmitDialog open={admitBed !== undefined} bedId={admitBed ?? null} board={board} onClose={() => setAdmitBed(undefined)}
        onDone={(id) => { setAdmitBed(undefined); refresh(); setOpenId(id) }} />
      {openId && <AdmissionView admissionId={openId} board={board} onClose={() => setOpenId(null)} onChanged={refresh} />}
    </div>
  )
}
