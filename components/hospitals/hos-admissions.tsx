"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { BedDouble, ClipboardList, FileText, LogOut, Pencil, Plus, RefreshCw, Search, Undo2, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import { sectionHref } from "@/lib/section-url"
import { CheckoutDialog, printHospitalReceipt } from "@/components/hospitals/hos-registration"
import { DISCHARGE_TYPE, matches, localInputToIso, HOS_SMALL_DIALOG_CLASS, errorText, Field, HOS_MID_DIALOG_CLASS, MiniTable, fmtDateTime, HosTabs, hosGet, hosPost, INPUT_CLASS, money, Notice, PatientPicker, ReasonDialog, type Row, SELECT_CLASS, todayIso, shiftDay,
  useHosSetup,
} from "@/components/hospitals/hos-shared"

// مكتب الدخول (الشامل: MainRegistration + Registeration): نموذج الإدخال الكامل (المصدر والمحوِّل، المرافق، الدرجة، التصنيف، الاتفاقية،
// التأمين ونوع التغطية والسقوف)، سجل الإدخالات، المغادرون بانتظار المحاسبة (مع تحذير الفحوص غير المنجزة)، الإخراج الإجباري،
// وأزرار المحاسبة. lib/hospital-inpatient.ts (admissionFields, updateAdmission, forcedExit, leavingPatients) + lib/hospital-billing.ts insurerTotals.
export const ADMISSION_SOURCE: Record<string, string> = {
  er: "قسم الطوارئ", clinic: "العيادات الخارجية", private_doctor: "طبيب خاص", outside_hospital: "مستشفى خارجي", delivery_room: "غرفة الولادة", delivery: "الولادة",
}
const COVERAGE_TYPE: Record<string, string> = { percent: "نسبة على كل البنود", class: "حسب درجة الغرفة المستحقة", daily: "سقف يومي لكل درجة", ceiling: "سقف مبلغ للإدخال" }
const RELATIONS = ["أب", "أم", "زوج", "زوجة", "ابن", "ابنة", "أخ", "أخت", "قريب", "صديق"]
const ADMISSION_STATUS: Record<string, string> = { admitted: "منوَّم", discharged: "خرج", cancelled: "ملغى" }
const toLocalInput = (value: unknown) => {
  if (!value) return ""
  const d = new Date(String(value))
  if (Number.isNaN(d.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const blankAdmission = (): Row => ({
  doctor_id: "", bed_id: "", reason: "", admit_diagnosis: "", source_kind: "", referrer_name: "", has_companion: false, companion_name: "", companion_id_no: "",
  companion_relation: "", room_class_id: "", category_id: "", with_deal: false, covered_code: "", insurer: "file", insurance_card_no: "", coverage_percent: "",
  coverage_type: "percent", ceiling_1: "", ceiling_2: "", ceiling_3: "", ceiling_icu: "", ceiling_amount: "", patient_pays_excess: true, readmit_reason: "", admitted_at: "",
})

/** إرجاع مريض من المحاسبة إلى القسم: سبب + نفس السرير (إن كان شاغراً) أو سرير آخر */
function ReturnToSectionDialog({ row, onClose, onDone }: { row: Row | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("")
  const [bedId, setBedId] = useState("")
  const [wards, setWards] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!row) return
    setReason(""); setBedId(""); setError("")
    hosGet<Row>("view=bed-board").then((board) => setWards(board.wards || [])).catch(() => setWards([]))
  }, [row])
  if (!row) return null
  const sameBed = wards.flatMap((w: Row) => w.beds || []).find((b: Row) => Number(b.id) === Number(row.bed_id))
  const sameFree = !!sameBed && !sameBed.admission_id && sameBed.status !== "maintenance"
  const submit = async () => {
    setError("")
    if (reason.trim().length < 3) { setError(tr("اكتب سبب الإرجاع إلى القسم")); return }
    if (!sameFree && !bedId) { setError(tr("السرير السابق مشغول — اختر سريراً")); return }
    setBusy(true)
    try { await hosPost({ action: "return_to_section", id: row.id, reason, bed_id: bedId || null }); onDone() }
    catch (cause) { setError(errorText(cause, tr("تعذر الإرجاع"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent blockParent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{tr("إرجاع إلى القسم")} — {row.patient_name} ({row.admission_no})</DialogTitle>
        <FormErrorMessages error={error} />
        <p className="text-sm text-slate-600 dark:text-slate-300">{tr("يُلغى الخروج ويعود المريض منوَّماً في القسم، ويظهر في محطة التمريض وشاشة الطبيب. الفواتير الصادرة تبقى كما هي.")}</p>
        <Field label={tr("السرير")}>
          <select className={SELECT_CLASS} value={bedId} onChange={(e) => setBedId(e.target.value)}>
            <option value="">{sameFree ? `${tr("نفس السرير")} — ${row.ward_name || ""} / ${row.bed_code || ""}` : tr("السرير السابق مشغول — اختر سريراً")}</option>
            {wards.map((w: Row) => { const beds = (w.beds || []).filter((b: Row) => b.status === "available" && Number(b.id) !== Number(row.bed_id)); return beds.length ? <optgroup key={w.id} label={w.name}>{beds.map((b: Row) => <option key={b.id} value={b.id}>{b.code}{b.room ? ` (${b.room})` : ""}</option>)}</optgroup> : null })}
          </select>
        </Field>
        <Field label={tr("سبب الإرجاع")} required><textarea rows={3} className={cn(INPUT_CLASS, "h-auto py-1.5")} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tr("رجوع")}</Button>
          <Button className="bg-amber-600 hover:bg-amber-700" onClick={() => { if (!busy) void submit() }}><Undo2 className="me-1.5 h-4 w-4" />{tr("إرجاع إلى القسم")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** نموذج الإدخال: جديد (admissionId = null) أو تعديل البيانات الإدارية لإدخال قائم */
export function AdmissionDialog({ open, admissionId, bedId, onClose, onDone }: { open: boolean; admissionId: number | null; bedId?: number | null; onClose: () => void; onDone: (admissionId: number) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>(blankAdmission())
  const [beds, setBeds] = useState<Row[]>([])
  const [bedsLoaded, setBedsLoaded] = useState(false)
  const [loaded, setLoaded] = useState<Row | null>(null)
  const [needsReadmit, setNeedsReadmit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [orig, setOrig] = useState("")
  const [confirm, setConfirm] = useState<null | { message: string; run: () => void }>(null)
  const snapOf = (f: Row, p: Row | null) => JSON.stringify([f, p?.id ?? null])
  const dirty = open && orig !== "" && snapOf(form, patient) !== orig
  const guard = (go: () => void) => (dirty ? setConfirm({ message: tr("توجد تعديلات غير محفوظة. تجاهلها؟"), run: go }) : go())
  const set = (patch: Row) => setForm((f) => ({ ...f, ...patch }))
  const startNew = (bed: number | null) => {
    setError(""); setNeedsReadmit(false); setPatient(null); setLoaded(null); setBedsLoaded(false)
    const next = { ...blankAdmission(), bed_id: bed ? String(bed) : "" }
    setForm(next); setOrig(snapOf(next, null))
    hosGet<Row>("view=bed-board").then((board) => setBeds((board.wards || []).flatMap((w: Row) => (w.beds || []).filter((b: Row) => b.status === "available").map((b: Row) => ({ ...b, ward_name: w.name })))))
      .catch((cause) => { setBeds([]); setError(errorText(cause, tr("تعذر تحميل الأسرّة"))) }).finally(() => setBedsLoaded(true))
  }
  useEffect(() => {
    if (!open) return
    setError(""); setNeedsReadmit(false); setPatient(null); setLoaded(null); setOrig(""); setConfirm(null)
    if (admissionId) {
      hosGet<Row>(`view=admission&id=${admissionId}`).then(({ admission: a }) => {
        setLoaded(a)
        const str = (v: unknown) => (v == null ? "" : String(v))
        const next: Row = {
          ...blankAdmission(), reason: str(a.reason), admit_diagnosis: str(a.admit_diagnosis), source_kind: str(a.source_kind), referrer_name: str(a.referrer_name),
          has_companion: !!a.has_companion, companion_name: str(a.companion_name), companion_id_no: str(a.companion_id_no), companion_relation: str(a.companion_relation),
          room_class_id: str(a.room_class_id), category_id: str(a.category_id), with_deal: !!a.with_deal, covered_code: str(a.covered_code),
          insurer: a.insurance_set ? str(a.insurer_id) : "file", insurance_card_no: str(a.insurance_card_no), coverage_percent: a.coverage_percent == null ? "" : String(Number(a.coverage_percent)),
          coverage_type: a.coverage_type || "percent", ceiling_1: str(a.ceiling_1), ceiling_2: str(a.ceiling_2), ceiling_3: str(a.ceiling_3), ceiling_icu: str(a.ceiling_icu),
          ceiling_amount: str(a.ceiling_amount), patient_pays_excess: a.patient_pays_excess !== false, admitted_at: toLocalInput(a.admitted_at),
        }
        setForm(next); setOrig(snapOf(next, null))
      }).catch((cause) => setError(errorText(cause, tr("تعذر تحميل الإدخال"))))
    } else {
      startNew(bedId ?? null)
    }
  }, [open, admissionId, bedId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null
  const save = async () => {
    setError("")
    if (!admissionId && !patient) { setError(tr("اختر المريض")); return }
    const { insurer, ...rest } = form
    const body: Row = { ...rest, admitted_at: localInputToIso(rest.admitted_at) ?? "", ...(insurer === "file" ? {} : { insurer_id: insurer || null }) }
    if (insurer === "file") delete body.insurance_card_no
    setBusy(true)
    try {
      if (admissionId) { await hosPost({ action: "admission_update", id: admissionId, ...body }); onDone(admissionId) }
      else { const res = await hosPost<Row>({ action: "admit", patient_id: patient!.id, ...body }); onDone(Number(res.id)) }
    } catch (cause) {
      const message = errorText(cause, tr("تعذر الحفظ"))
      if (message.includes("سبب إعادة الإدخال")) setNeedsReadmit(true)
      setError(message)
    } finally { setBusy(false) }
  }
  const money3 = (key: string, label: string) => <Field label={tr(label)}><input className={INPUT_CLASS} type="number" dir="ltr" min={0} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  const legend = "rounded-full border border-teal-100 bg-teal-50 px-3 text-xs font-bold text-teal-800"
  return (
    <Dialog open onOpenChange={(v) => { if (!v) guard(onClose) }}>
      <DialogContent blockParent className={cn(HOS_MID_DIALOG_CLASS, "w-[min(1180px,calc(100%-1.5rem))] max-w-none")} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 border-b bg-slate-50 px-4 py-2.5 font-bold dark:bg-slate-900"><BedDouble className="h-5 w-5 text-teal-600" />
          {admissionId ? `${tr("بيانات الإدخال")} ${loaded?.admission_no || ""} — ${loaded?.patient_name || ""}` : tr("إدخال مريض")}</DialogTitle>
        <UniversalToolbar isNewRecord={!admissionId} totalRecords={0} onNew={admissionId ? undefined : () => guard(() => startNew(null))} onSave={() => { if (!busy) void save() }} isSaving={busy} canSave={!busy}
          labels={{ new: tr("جديد"), save: admissionId ? tr("حفظ") : tr("إدخال"), previous: tr("السابق"), next: tr("التالي"), first: tr("الأول"), last: tr("الأخير"), delete: tr("حذف"), report: tr("استعلام"), exportExcel: tr("تصدير"), print: tr("طباعة"), clone: tr("نسخ") }} />
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-3">
          {!admissionId && <>
            <Field label={tr("المريض")} wide required><PatientPicker value={patient} onChange={setPatient} /></Field>
            {patient?.allergies && <div className="sm:col-span-3"><Notice tone="warn" text={`${tr("حساسية")}: ${patient.allergies}`} /></div>}
            <Field label={tr("الطبيب المعالج")} required>
              <select className={SELECT_CLASS} value={form.doctor_id} onChange={(e) => set({ doctor_id: e.target.value })}>
                <option value="" />{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
            <Field label={tr("السرير")} required>
              <select className={SELECT_CLASS} value={form.bed_id} onChange={(e) => set({ bed_id: e.target.value })}>
                <option value="">{bedsLoaded && !beds.length ? tr("لا أسرّة متاحة — عرّف الأجنحة والأسرّة في الإعدادات") : ""}</option>{beds.map((b: Row) => <option key={b.id} value={b.id}>{b.ward_name} / {b.code}{b.room ? ` (${b.room})` : ""} — {money(b.daily_price)}</option>)}
              </select>
            </Field>
          </>}
          {admissionId && <Field label={tr("تاريخ ووقت الدخول (بصلاحية مكتب الدخول)")}><input className={INPUT_CLASS} type="datetime-local" dir="ltr" value={form.admitted_at} onChange={(e) => set({ admitted_at: e.target.value })} /></Field>}
          <Field label={tr("مصدر الإدخال")}>
            <select className={SELECT_CLASS} value={form.source_kind} onChange={(e) => set({ source_kind: e.target.value })}>
              <option value="" />{Object.entries(ADMISSION_SOURCE).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
            </select>
          </Field>
          {(form.source_kind === "private_doctor" || form.source_kind === "outside_hospital") && (
            <Field label={form.source_kind === "private_doctor" ? tr("اسم الطبيب المحوِّل") : tr("اسم المستشفى المحوِّل")} required><input className={INPUT_CLASS} value={form.referrer_name} onChange={(e) => set({ referrer_name: e.target.value })} /></Field>
          )}
          <Field label={tr("سبب الإدخال")} wide required><textarea className={cn(INPUT_CLASS, `h-16 py-1`)} value={form.reason} onChange={(e) => set({ reason: e.target.value })} /></Field>
          <Field label={tr("التشخيص المبدئي")} wide required={form.with_deal}><input className={INPUT_CLASS} value={form.admit_diagnosis} onChange={(e) => set({ admit_diagnosis: e.target.value })} /></Field>
          <Field label={tr("درجة الغرفة المستحقة")}>
            <select className={SELECT_CLASS} value={form.room_class_id} onChange={(e) => set({ room_class_id: e.target.value })}>
              <option value="">{tr("بلا")}</option>{(setup.room_classes || []).filter((c) => c.is_active || String(c.id) === form.room_class_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label={tr("التصنيف")}>
            <select className={SELECT_CLASS} value={form.category_id} onChange={(e) => set({ category_id: e.target.value })}>
              <option value="">{tr("بلا")}</option>{(setup.admission_categories || []).filter((c) => c.is_active || String(c.id) === form.category_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" className="accent-teal-600" checked={form.with_deal} onChange={(e) => set({ with_deal: e.target.checked })} />{tr("إدخال باتفاقية (يحتاج التشخيص)")}</label>
        </div>

        <fieldset className="min-w-0 grid gap-3 rounded-xl border p-3 sm:grid-cols-4">
          <legend className={legend}>{tr("المرافق")}</legend>
          <label className="flex items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" className="accent-teal-600" checked={form.has_companion} onChange={(e) => set({ has_companion: e.target.checked })} />{tr("مع مرافق")}</label>
          {form.has_companion && <>
            <Field label={tr("اسم المرافق")} required><input className={INPUT_CLASS} value={form.companion_name} onChange={(e) => set({ companion_name: e.target.value })} /></Field>
            <Field label={tr("هوية المرافق")}><input className={INPUT_CLASS} dir="ltr" value={form.companion_id_no} onChange={(e) => set({ companion_id_no: e.target.value })} /></Field>
            <Field label={tr("صلة القرابة")}><input list="hos-relations" className={INPUT_CLASS} value={form.companion_relation} onChange={(e) => set({ companion_relation: e.target.value })} />
              <datalist id="hos-relations">{RELATIONS.map((r) => <option key={r} value={tr(r)} />)}</datalist></Field>
          </>}
        </fieldset>

        <fieldset className="min-w-0 grid gap-3 rounded-xl border p-3 sm:grid-cols-4">
          <legend className={legend}>{tr("التأمين والتغطية")}</legend>
          <Field label={tr("شركة التأمين")}>
            <select className={SELECT_CLASS} value={form.insurer} onChange={(e) => set({ insurer: e.target.value })}>
              <option value="file">{tr("حسب ملف المريض")}</option><option value="">{tr("بدون تأمين — نقدي")}</option>
              {setup.insurers.filter((c) => c.is_active || String(c.id) === form.insurer).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label={tr("رقم البطاقة")}><input className={INPUT_CLASS} dir="ltr" disabled={form.insurer === "file"} value={form.insurance_card_no} onChange={(e) => set({ insurance_card_no: e.target.value })} /></Field>
          <Field label={tr("نسبة تغطية خاصة % (فارغ = نسبة الشركة)")}><input className={INPUT_CLASS} type="number" dir="ltr" min={0} max={100} value={form.coverage_percent} onChange={(e) => set({ coverage_percent: e.target.value })} /></Field>
          <Field label={tr("رمز التغطية / الموافقة")}><input className={INPUT_CLASS} dir="ltr" value={form.covered_code} onChange={(e) => set({ covered_code: e.target.value })} /></Field>
          <Field label={tr("نوع التغطية")} wide>
            <select className={SELECT_CLASS} value={form.coverage_type} onChange={(e) => set({ coverage_type: e.target.value })}>{Object.entries(COVERAGE_TYPE).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          {form.coverage_type === "class" && <p className="self-end text-xs text-slate-500 sm:col-span-2">{tr("يغطي التأمين أجرة السرير حتى أجرة الدرجة المستحقة أعلاه؛ الفرق على المريض.")}</p>}
          {form.coverage_type === "daily" && <>{money3("ceiling_1", "سقف يومي — درجة أولى")}{money3("ceiling_2", "سقف يومي — درجة ثانية")}{money3("ceiling_3", "سقف يومي — درجة ثالثة")}{money3("ceiling_icu", "سقف يومي — عناية")}</>}
          {form.coverage_type === "ceiling" && <>
            {money3("ceiling_amount", "سقف مبلغ التغطية")}
            <label className="flex items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" className="accent-teal-600" checked={form.patient_pays_excess} onChange={(e) => set({ patient_pays_excess: e.target.checked })} />{tr("المريض يدفع الفرق فوق السقف")}</label>
          </>}
        </fieldset>
        {needsReadmit && <Field label={tr("سبب إعادة الإدخال (المريض منوَّم حالياً)")} required><input className={INPUT_CLASS} value={form.readmit_reason} onChange={(e) => set({ readmit_reason: e.target.value })} /></Field>}
        {loaded?.update_user_name && <p className="text-xs text-slate-500">{tr("آخر تعديل")}: {loaded.update_user_name} — {fmtDateTime(loaded.updated_at)}</p>}
        </div>
        <ConfirmDialogYesNo useAppDialog visible={Boolean(confirm)} message={confirm?.message || ""}
          onConfirm={() => { const run = confirm?.run; setConfirm(null); run?.() }} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      </DialogContent>
    </Dialog>
  )
}

/** مكتب الدخول */
export function HosAdmissionsOffice() {
  const [tab, setTab] = useState<"list" | "leaving">("leaving")
  const [filters, setFilters] = useState({ status: "admitted", from: shiftDay(todayIso(), -30), to: todayIso(), search: "" })
  const [rows, setRows] = useState<Row[]>([])
  const [leaving, setLeaving] = useState<Row[]>([])
  const [editing, setEditing] = useState<{ id: number | null } | null>(null)
  const [selected, setSelected] = useState<Row | null>(null)
  const [checkout, setCheckout] = useState<Row | null>(null)
  const [exiting, setExiting] = useState<Row | null>(null)
  const [returning, setReturning] = useState<Row | null>(null)
  const [leavingSearch, setLeavingSearch] = useState("")
  const [confirmExit, setConfirmExit] = useState<{ row: Row; reason: string; message: string } | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try {
      const status = filters.status === "all" ? "" : filters.status
      const [list, out] = await Promise.all([
        hosGet<{ rows: Row[] }>(`view=admissions&status=${status}&from=${filters.status === "admitted" ? "" : filters.from}&to=${filters.status === "admitted" ? "" : filters.to}&search=${encodeURIComponent(filters.search)}`),
        hosGet<{ rows: Row[] }>("view=admissions-leaving"),
      ])
      setRows(list.rows); setLeaving(out.rows); setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [filters])
  useEffect(() => { void load() }, [load])
  const openSection = (section: string) => window.open(sectionHref(section), "_blank", "noopener")
  const doExit = async (row: Row, reason: string, confirmUnfinished: boolean) => {
    try {
      await hosPost({ action: "forced_exit", id: row.id, reason, confirm_unfinished: confirmUnfinished })
      setExiting(null); setConfirmExit(null); setNotice(`${tr("أُخرج المريض")} ${row.patient_name}`); await load()
    } catch (cause) {
      const message = errorText(cause, tr("تعذر الإخراج"))
      if (!confirmUnfinished && message.includes("غير منجزة")) { setExiting(null); setConfirmExit({ row, reason, message }); return }
      throw cause
    }
  }
  const columns = [
    { key: "admission_no", label: tr("رقم الإدخال"), width: 100 },
    { key: "patient_name", label: tr("المريض"), width: "*", minWidth: 170 },
    { key: "mrn", label: tr("الملف"), width: 90 },
    { key: "status", label: tr("الحالة"), width: 80, value: (r: Row) => tr(ADMISSION_STATUS[r.status] || r.status) },
    { key: "admitted_at", label: tr("الدخول"), width: 140, value: (r: Row) => fmtDateTime(r.admitted_at) },
    { key: "source_kind", label: tr("المصدر"), width: 130, value: (r: Row) => [tr(ADMISSION_SOURCE[r.source_kind] || ""), r.referrer_name].filter(Boolean).join(" — ") },
    { key: "has_companion", label: tr("المرافق"), width: 110, value: (r: Row) => (r.has_companion ? r.companion_name || tr("مع مرافق") : tr("بدون مرافق")) },
    { key: "ward_name", label: tr("الجناح / السرير"), width: 130, value: (r: Row) => `${r.ward_name || ""} / ${r.bed_code || ""}` },
    { key: "room_class_name", label: tr("الدرجة"), width: 90 },
    { key: "insurer_name", label: tr("التأمين"), width: 110 },
    { key: "doctor_name", label: tr("الطبيب"), width: 130 },
    { key: "days", label: tr("الأيام"), width: 60, type: "number" as const },
    { key: "insert_user_name", label: tr("أدخله"), width: 110 },
    { key: "update_user_name", label: tr("عدّله"), width: 110 },
    { key: "readmit_reason", label: tr("ملاحظة"), width: 160, value: (r: Row) => r.forced_exit_reason ? `${tr("إخراج إجباري")}: ${r.forced_exit_reason}` : r.readmit_reason ? `${tr("إعادة إدخال")}: ${r.readmit_reason}` : "" },
  ]
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <ClipboardList className="h-5 w-5 text-teal-600" /><b>{tr("مكتب الدخول")}</b>
        <HosTabs value={tab} onChange={setTab} tabs={[{ key: "leaving", label: tr("المغادرون بانتظار المحاسبة"), count: leaving.length }, { key: "list", label: tr("سجل الإدخالات") }]} />
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setEditing({ id: null })}><Plus className="me-1.5 h-4 w-4" />{tr("إدخال مريض")}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border bg-white px-2 py-1.5 text-sm dark:bg-slate-950">
        <span className="text-xs font-bold text-slate-500">{tr("المحاسبة")}:</span>
        {[["receivables-statement-report", "كشف حساب المريض"], ["receipt-vouchers", "سند قبض"], ["payment-vouchers", "سند صرف"], ["debit-notes", "اشعار مدين"], ["credit-notes", "اشعار دائن"]].map(([section, label]) => (
          <Button key={section} size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => openSection(section)}><FileText className="me-1 h-3.5 w-3.5" />{tr(label)}</Button>
        ))}
      </div>
      <FormErrorMessages error={error} /><Notice text={notice} />
      {tab === "leaving" && (() => {
        const shown = leaving.filter((r) => matches(`${r.patient_name} ${r.mrn} ${r.admission_no} ${r.ward_name || ""}`, leavingSearch))
        const sum = (key: string) => shown.reduce((s, r) => s + (Number(r[key]) || 0), 0)
        return (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 rounded-xl border bg-white px-3 py-2 dark:bg-slate-950"><span className="text-xs text-slate-500">{tr("المرضى")}</span><b className="text-lg">{shown.length}</b></div>
              <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 dark:border-amber-900 dark:bg-amber-950/40"><span className="text-xs text-amber-800 dark:text-amber-200">{tr("غير مفوتر")}</span><b className="font-mono text-lg text-amber-900 dark:text-amber-100" dir="ltr">{money(sum("unbilled"))}</b></div>
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 dark:border-rose-900 dark:bg-rose-950/40"><span className="text-xs text-rose-800 dark:text-rose-200">{tr("مستحق")}</span><b className="font-mono text-lg text-rose-900 dark:text-rose-100" dir="ltr">{money(sum("due"))}</b></div>
              <span className="grow" />
              <span className="flex h-9 w-full items-center gap-1.5 rounded-lg border bg-white px-2 sm:w-72 dark:bg-slate-950"><Search className="h-4 w-4 text-slate-400" />
                <input className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none" value={leavingSearch} onChange={(e) => setLeavingSearch(e.target.value)} placeholder={tr("الاسم، الملف، رقم الإدخال")} /></span>
            </div>
            {!shown.length && <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-white p-10 text-slate-500 dark:bg-slate-950"><Wallet className="h-8 w-8 text-slate-300" />{tr("لا مرضى مغادرين عليهم مستحقات")}</div>}
            <div className="grid content-start gap-2 overflow-y-auto md:grid-cols-2 2xl:grid-cols-3">
              {shown.map((r) => (
                <div key={r.id} className={cn("flex flex-col gap-2 rounded-xl border bg-white p-3 shadow-sm dark:bg-slate-950", r.unfinished && "border-amber-300")}>
                  <div className="flex items-start gap-2">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-50 text-base font-bold text-teal-700 dark:bg-teal-950 dark:text-teal-200">{String(r.patient_name || "?").trim().charAt(0)}</span>
                    <div className="min-w-0 grow">
                      <b className="block truncate">{r.patient_name}</b>
                      <span className="block text-xs text-slate-500"><span dir="ltr">{r.mrn}</span> · {r.admission_no}{r.doctor_name ? ` · ${r.doctor_name}` : ""}</span>
                    </div>
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold", r.discharge_type === "forced" ? "bg-rose-100 text-rose-800" : r.discharge_type === "death" ? "bg-slate-200 text-slate-800" : "bg-slate-100 text-slate-800")}>{tr(DISCHARGE_TYPE[r.discharge_type] || r.discharge_type || "")}</span>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                    <span><BedDouble className="me-1 inline h-3.5 w-3.5 text-slate-400" />{r.ward_name || "—"}{r.bed_code ? ` / ${r.bed_code}` : ""}</span>
                    <span><LogOut className="me-1 inline h-3.5 w-3.5 text-slate-400" /><span dir="ltr">{fmtDateTime(r.discharged_at)}</span></span>
                  </div>
                  {r.unfinished > 0 && <div className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">⚠ {tr("فحوص غير منجزة")}: {r.unfinished}</div>}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-slate-900"><div className="text-[11px] text-slate-500">{tr("غير مفوتر")}</div><b className="font-mono" dir="ltr">{money(r.unbilled)}</b></div>
                    <div className="rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-slate-900"><div className="text-[11px] text-slate-500">{tr("مستحق")}</div><b className={cn("font-mono", Number(r.due) > 0 && "text-rose-700")} dir="ltr">{money(r.due)}</b></div>
                  </div>
                  <div className="mt-auto flex gap-2">
                    <Button className="flex-1 bg-teal-600 hover:bg-teal-700" onClick={() => setCheckout(r)}><Wallet className="me-1.5 h-4 w-4" />{tr("المحاسبة")}</Button>
                    {r.discharge_type !== "death" && <Button variant="outline" className="border-amber-300 text-amber-800 hover:bg-amber-50" onClick={() => setReturning(r)}><Undo2 className="me-1.5 h-4 w-4" />{tr("إرجاع للقسم")}</Button>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      })()}
      {tab === "list" && <>
        <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
          <Field label={tr("الحالة")}>
            <select className={cn(SELECT_CLASS, `w-40`)} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="admitted">{tr("في المستشفى")}</option><option value="discharged">{tr("خرجوا")}</option><option value="cancelled">{tr("ملغاة")}</option><option value="all">{tr("الكل")}</option>
            </select>
          </Field>
          {filters.status !== "admitted" && <>
            <Field label={tr("من")}><input className={cn(INPUT_CLASS, `w-36`)} type="date" dir="ltr" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></Field>
            <Field label={tr("إلى")}><input className={cn(INPUT_CLASS, `w-36`)} type="date" dir="ltr" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></Field>
          </>}
          <Field label={tr("بحث")}><input className={cn(INPUT_CLASS, `w-56`)} placeholder={tr("الاسم، الملف، رقم الإدخال")} value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} /></Field>
          <Button variant="outline" onClick={() => void load()}><Search className="h-4 w-4" /></Button>
          <span className="grow" />
          <Button variant="outline" disabled={!selected} onClick={() => selected && setEditing({ id: Number(selected.id) })}><Pencil className="me-1.5 h-4 w-4" />{tr("بيانات الإدخال")}</Button>
          <Button variant="outline" className="text-amber-800" disabled={selected?.status !== "discharged" || selected?.discharge_type === "death"} onClick={() => selected && setReturning(selected)}><Undo2 className="me-1.5 h-4 w-4" />{tr("إرجاع للقسم")}</Button>
          <Button variant="outline" className="text-rose-700" disabled={selected?.status !== "admitted"} onClick={() => selected && setExiting(selected)}><LogOut className="me-1.5 h-4 w-4" />{tr("إخراج إجباري")}</Button>
        </div>
        <MiniTable rows={rows} rowKey={(r) => r.id} selectedKey={selected?.id} onSelect={setSelected} onOpen={(r) => { setSelected(r); setEditing({ id: Number(r.id) }) }}
          maxHeight="calc(100dvh - 19rem)" empty={tr("لا إدخالات")} columns={columns.map((c) => ({ label: c.label, className: c.width === "*" ? "w-full" : "whitespace-nowrap", render: (r: Row) => (c.value ? c.value(r) : r[c.key] ?? "") }))} />
        <p className="text-xs text-slate-500">{tr("انقر صفاً لاختياره، ومرتين لفتح بيانات الإدخال.")}</p>
      </>}
      <AdmissionDialog open={!!editing} admissionId={editing?.id ?? null} onClose={() => setEditing(null)}
        onDone={() => { setNotice(editing?.id ? tr("حُفظت بيانات الإدخال") : tr("تم إدخال المريض")); setEditing(null); void load() }} />
      <ReturnToSectionDialog row={returning} onClose={() => setReturning(null)} onDone={() => { setReturning(null); setSelected(null); setNotice(tr("أُرجع المريض إلى القسم")); void load() }} />
      <ReasonDialog open={!!exiting} title={`${tr("إخراج إجباري")} — ${exiting?.patient_name || ""}`} label={tr("سبب الإخراج")} multiline confirmLabel={tr("إخراج")}
        onClose={() => setExiting(null)} onSubmit={(reason: string) => doExit(exiting!, reason, false)} />
      <ConfirmDialogYesNo useAppDialog visible={!!confirmExit} message={`${confirmExit?.message || ""}`} onCancel={() => setConfirmExit(null)} onDismiss={() => setConfirmExit(null)}
        onConfirm={() => { const c = confirmExit!; void doExit(c.row, c.reason, true).catch((cause) => { setConfirmExit(null); setError(errorText(cause, tr("تعذر الإخراج"))) }) }} />
      <CheckoutDialog open={!!checkout} patient={checkout ? { id: checkout.patient_id, full_name: checkout.patient_name } : null}
        visits={checkout ? [{ id: checkout.visit_id, visit_no: checkout.admission_no, doctor_name: checkout.doctor_name }] : []}
        onClose={() => setCheckout(null)} onDone={(paymentId) => { setCheckout(null); setNotice(tr("تمت المحاسبة")); void load(); if (paymentId) void printHospitalReceipt(paymentId) }} />
    </div>
  )
}
