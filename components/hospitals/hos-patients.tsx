"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Loader2, Plus, RefreshCw, Save, Search, UserRound, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { errorText, Field, fmtDate, genderName, HOS_MID_DIALOG_CLASS, hosGet, hosPost, INPUT_CLASS, type Row, SELECT_CLASS, useHosSetup } from "@/components/hospitals/hos-shared"

// ملفات المرضى: بحث برقم الملف أو الاسم أو الهاتف أو الهوية، ونموذج الملف (بيانات شخصية، تأمين، تنبيهات طبية).
const EMPTY: Row = {
  id: null, first_name: "", father_name: "", grandfather_name: "", family_name: "", national_id: "", gender: "M", birth_date: "", blood_type: "", marital_status: "",
  phone: "", phone2: "", city: "", address: "", insurer_id: "", policy_no: "", coverage_percent: "", insurance_expiry: "", allergies: "", chronic_diseases: "",
  emergency_contact: "", emergency_phone: "", notes: "", is_active: true, create_account: false,
}
const BLOOD = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]
const MARITAL = [{ id: "", name: "—" }, { id: "single", name: "أعزب" }, { id: "married", name: "متزوج" }, { id: "divorced", name: "مطلق" }, { id: "widowed", name: "أرمل" }]

export function PatientDialog({ open, patientId, onClose, onSaved }: { open: boolean; patientId: number | null; onClose: () => void; onSaved: (id: number) => void }) {
  const { setup } = useHosSetup()
  const [form, setForm] = useState<Row>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!open) return
    setError("")
    if (!patientId) { setForm(EMPTY); return }
    hosGet<{ patient: Row }>(`view=patient&id=${patientId}`).then(({ patient }) => setForm({
      ...EMPTY, ...Object.fromEntries(Object.entries(patient).map(([key, value]) => [key, value == null ? "" : value])),
      birth_date: fmtDate(patient.birth_date), insurance_expiry: fmtDate(patient.insurance_expiry), is_active: patient.is_active !== false,
    })).catch((cause) => setError(errorText(cause, tr("تعذر تحميل الملف"))))
  }, [open, patientId])
  const set = (patch: Row) => setForm((current) => ({ ...current, ...patch }))
  const save = async () => {
    setSaving(true); setError("")
    try {
      const body = await hosPost<{ id: number }>({ action: "patient", ...form, id: form.id || null })
      onSaved(body.id)
    } catch (cause) { setError(errorText(cause, tr("تعذر حفظ الملف"))) } finally { setSaving(false) }
  }
  const text = (key: string, label: string, props: { required?: boolean; type?: string; ltr?: boolean; wide?: boolean } = {}) => (
    <Field label={tr(label)} required={props.required} wide={props.wide}>
      <input className={INPUT_CLASS} type={props.type || "text"} dir={props.ltr ? "ltr" : undefined} value={form[key] ?? ""} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  )
  const area = (key: string, label: string) => (
    <Field label={tr(label)} wide><textarea rows={2} className={cn(INPUT_CLASS, `h-auto py-1.5`)} value={form[key] ?? ""} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  )
  const section = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,170px),1fr))] gap-3 rounded-xl border p-3"
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
        <div className="flex items-center gap-2 border-b bg-slate-50 px-4 py-3 dark:bg-slate-900">
          <UserRound className="h-5 w-5 text-teal-600" />
          <DialogTitle className="text-base font-bold">{form.id ? tr("ملف المريض {0}", form.mrn) : tr("ملف مريض جديد")}</DialogTitle>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4" data-enter-tab-root="true">
          <FormErrorMessages error={error} />
          <section className={section}>
            {text("first_name", "الاسم الأول", { required: true })}{text("father_name", "اسم الأب")}{text("grandfather_name", "اسم الجد")}{text("family_name", "اسم العائلة", { required: true })}
            {text("national_id", "رقم الهوية", { ltr: true })}
            <Field label={tr("الجنس")}><select className={SELECT_CLASS} value={form.gender} onChange={(e) => set({ gender: e.target.value })}><option value="M">{tr("ذكر")}</option><option value="F">{tr("أنثى")}</option></select></Field>
            {text("birth_date", "تاريخ الميلاد", { type: "date" })}
            <Field label={tr("فصيلة الدم")}><select className={SELECT_CLASS} value={form.blood_type} onChange={(e) => set({ blood_type: e.target.value })}>{BLOOD.map((b) => <option key={b} value={b}>{b || "—"}</option>)}</select></Field>
            <Field label={tr("الحالة الاجتماعية")}><select className={SELECT_CLASS} value={form.marital_status} onChange={(e) => set({ marital_status: e.target.value })}>{MARITAL.map((m) => <option key={m.id} value={m.id}>{tr(m.name)}</option>)}</select></Field>
            {text("phone", "الهاتف", { ltr: true })}{text("phone2", "هاتف آخر", { ltr: true })}{text("city", "المدينة")}{text("address", "العنوان", { wide: true })}
          </section>
          <section className={section}>
            <Field label={tr("شركة التأمين")}>
              <select className={SELECT_CLASS} value={form.insurer_id ?? ""} onChange={(e) => set({ insurer_id: e.target.value })}>
                <option value="">{tr("بدون تأمين")}</option>{setup.insurers.filter((i) => i.is_active || String(i.id) === String(form.insurer_id)).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </Field>
            {form.insurer_id ? <>{text("policy_no", "رقم البطاقة / البوليصة", { ltr: true })}{text("coverage_percent", "نسبة التغطية % (فارغ = نسبة الشركة)", { type: "number", ltr: true })}{text("insurance_expiry", "انتهاء التأمين", { type: "date" })}</> : null}
          </section>
          <section className={section}>
            {area("allergies", "الحساسية")}{area("chronic_diseases", "الأمراض المزمنة")}
            {text("emergency_contact", "شخص للطوارئ")}{text("emergency_phone", "هاتف الطوارئ", { ltr: true })}
            {area("notes", "ملاحظات")}
            <label className="flex h-9 items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={Boolean(form.is_active)} onChange={(e) => set({ is_active: e.target.checked })} />{tr("ملف فعّال")}</label>
            {!form.account_id && <label className="flex h-9 items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={Boolean(form.create_account)} onChange={(e) => set({ create_account: e.target.checked })} />{tr("إنشاء حساب ذمم خاص للمريض")}</label>}
            {form.account_id ? <p className="flex items-center gap-1.5 text-sm text-teal-700"><Wallet className="h-4 w-4" />{tr("حساب المريض")}: {form.account_code} - {form.account_name}</p> : null}
          </section>
        </div>
        <div className="flex justify-end gap-2 border-t bg-slate-50 px-4 py-3 dark:bg-slate-900">
          <Button variant="outline" onClick={onClose}>{tr("إغلاق")}</Button>
          <Button className="min-w-28 bg-teal-600 hover:bg-teal-700" disabled={saving} onClick={() => void save()}>
            {saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default function HosPatients() {
  const [search, setSearch] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [edit, setEdit] = useState<{ id: number | null } | null>(null)
  const load = useCallback(async (query: string) => {
    setLoading(true)
    try { setRows((await hosGet<{ rows: Row[] }>(`view=patients&limit=500&search=${encodeURIComponent(query)}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل المرضى"))) } finally { setLoading(false) }
  }, [])
  useEffect(() => { const t = setTimeout(() => void load(search), 300); return () => clearTimeout(t) }, [search, load])

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("ملفات المرضى")} icon={UserRound} category={tr("المستشفيات")} subtitle={tr("البحث برقم الملف أو الاسم أو الهاتف أو رقم الهوية")} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[min(260px,100%)] flex-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className={cn(INPUT_CLASS, `ps-8`)} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث عن مريض")} />
        </div>
        <Button variant="outline" onClick={() => void load(search)} disabled={loading}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <RefreshCw className="me-2 h-4 w-4" />}{tr("تحديث")}</Button>
        <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setEdit({ id: null })}><Plus className="me-2 h-4 w-4" />{tr("ملف جديد")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <ReportGrid rows={rows} exportFileName={tr("ملفات المرضى")} onRowDoubleClick={(row) => setEdit({ id: row.id })} onRowEnter={(row) => setEdit({ id: row.id })}
        columns={[
          { key: "mrn", label: tr("رقم الملف"), width: 100 }, { key: "full_name", label: tr("اسم المريض"), width: "*", minWidth: 200 },
          { key: "gender", label: tr("الجنس"), width: 70, value: (r) => genderName(r.gender) }, { key: "age", label: tr("العمر"), width: 70, type: "number", decimals: 0 },
          { key: "phone", label: tr("الهاتف"), width: 120 }, { key: "national_id", label: tr("الهوية"), width: 120 }, { key: "insurer_name", label: tr("التأمين"), width: 140 },
          { key: "last_visit", label: tr("آخر زيارة"), width: 110, value: (r) => fmtDate(r.last_visit) },
          { key: "is_active", label: tr("فعّال"), width: 70, value: (r) => (r.is_active ? tr("نعم") : tr("لا")) },
        ]} />
      <PatientDialog open={Boolean(edit)} patientId={edit?.id ?? null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void load(search) }} />
    </div>
  )
}
