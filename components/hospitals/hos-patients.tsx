"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { AlertTriangle, CheckCircle2, HeartPulse, IdCard, Loader2, Phone, PhoneCall, Plus, RefreshCw, Search, ShieldCheck, UserRound, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { errorText, esc, Field, fmtDate, genderName, HOS_MID_DIALOG_CLASS, hosGet, hosPost, INPUT_CLASS, printHtml, type Row, SELECT_CLASS, useHosSetup } from "@/components/hospitals/hos-shared"

// ملفات المرضى: بحث برقم الملف أو الاسم أو الهاتف أو الهوية، ونموذج الملف (بيانات شخصية، تأمين، تنبيهات طبية).
const EMPTY: Row = {
  id: null, first_name: "", father_name: "", grandfather_name: "", family_name: "", national_id: "", gender: "M", birth_date: "", blood_type: "", marital_status: "",
  phone: "", phone2: "", city: "", address: "", insurer_id: "", policy_no: "", coverage_percent: "", insurance_expiry: "", allergies: "", chronic_diseases: "",
  emergency_contact: "", emergency_phone: "", notes: "", is_active: true, create_account: false,
}
const BLOOD = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]
const MARITAL = [{ id: "", name: "—" }, { id: "single", name: "أعزب" }, { id: "married", name: "متزوج" }, { id: "divorced", name: "مطلق" }, { id: "widowed", name: "أرمل" }]

/** ملف المريض: شريط الأدوات الموحد (جديد/حفظ/طباعة + التنقل بين ملفات القائمة إن مُرِّرت ids) وبطاقات مقسّمة */
export function PatientDialog({ open, patientId, ids = [], onClose, onSaved }: { open: boolean; patientId: number | null; ids?: number[]; onClose: () => void; onSaved: (id: number) => void }) {
  const { setup } = useHosSetup()
  const [form, setForm] = useState<Row>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  // التركيز على «الاسم الأول» عند فتح النافذة وعند «جديد»
  const firstRef = useRef<HTMLInputElement>(null)
  const focusFirst = () => setTimeout(() => { firstRef.current?.focus(); firstRef.current?.select() }, 60)
  const load = useCallback((id: number | null) => {
    setError(""); setNotice("")
    if (!id) { setForm(EMPTY); return }
    hosGet<{ patient: Row }>(`view=patient&id=${id}`).then(({ patient }) => setForm({
      ...EMPTY, ...Object.fromEntries(Object.entries(patient).map(([key, value]) => [key, value == null ? "" : value])),
      birth_date: fmtDate(patient.birth_date), insurance_expiry: fmtDate(patient.insurance_expiry), is_active: patient.is_active !== false,
    })).catch((cause) => setError(errorText(cause, tr("تعذر تحميل الملف"))))
  }, [])
  useEffect(() => { if (open) load(patientId) }, [open, patientId, load])
  const set = (patch: Row) => setForm((current) => ({ ...current, ...patch }))
  const save = async () => {
    if (!String(form.national_id || "").trim() && setup.settings?.require_national_id) { setError(tr("رقم الهوية اجباري في ملف المريض")); return }
    setSaving(true); setError(""); setNotice("")
    try {
      const body = await hosPost<{ id: number }>({ action: "patient", ...form, id: form.id || null })
      load(body.id); setNotice(tr("تم حفظ الملف"))
      onSaved(body.id)
    } catch (cause) { setError(errorText(cause, tr("تعذر حفظ الملف"))) } finally { setSaving(false) }
  }
  // رقم الهوية مكرر: تنبيه فوري عند مغادرة الحقل (الحفظ يرفضه في الخادم أيضاً)
  const checkNationalId = async () => {
    const nid = String(form.national_id || "").trim()
    if (!nid) return
    try {
      const res = await hosGet<{ rows: Row[] }>(`view=patients&limit=20&search=${encodeURIComponent(nid)}`)
      const dup = res.rows.find((r) => String(r.national_id || "").trim() === nid && Number(r.id) !== Number(form.id || 0))
      if (dup) setError(tr("رقم الهوية مكرر مع ملف آخر - رقم الملف {0} ({1})", String(dup.mrn), String(dup.full_name)))
      else setError((current) => (current.startsWith(tr("رقم الهوية مكرر مع ملف آخر").slice(0, 10)) ? "" : current))
    } catch { /* الحفظ يتحقق */ }
  }
  const pos = form.id ? ids.indexOf(Number(form.id)) + 1 : 0
  const goTo = (i: number) => { const id = ids[i]; if (id) load(id) }
  const fullName = [form.first_name, form.father_name, form.grandfather_name, form.family_name].filter(Boolean).join(" ")
  const insurer = setup.insurers.find((i) => String(i.id) === String(form.insurer_id))
  const print = () => {
    if (!form.id) { setError(tr("احفظ الملف أولاً")); return }
    const row = (label: string, value: unknown) => (value ? `<span>${esc(tr(label))}: <b>${esc(value)}</b></span>` : "")
    printHtml(tr("ملف المريض"), `
      <h1>${esc(tr("ملف المريض"))} ${esc(form.mrn)}</h1>
      <div class="meta">${row("الاسم", fullName)}${row("رقم الهوية", form.national_id)}${row("الجنس", genderName(form.gender))}${row("تاريخ الميلاد", form.birth_date)}${row("فصيلة الدم", form.blood_type)}</div>
      <div class="meta">${row("الهاتف", form.phone)}${row("هاتف آخر", form.phone2)}${row("المدينة", form.city)}${row("العنوان", form.address)}</div>
      <div class="meta">${row("شركة التأمين", insurer?.name || tr("بدون تأمين"))}${row("رقم البطاقة / البوليصة", form.policy_no)}${row("انتهاء التأمين", form.insurance_expiry)}</div>
      <div class="meta">${row("الحساسية", form.allergies)}${row("الأمراض المزمنة", form.chronic_diseases)}</div>
      <div class="meta">${row("شخص للطوارئ", form.emergency_contact)}${row("هاتف الطوارئ", form.emergency_phone)}${row("ملاحظات", form.notes)}</div>`)
  }

  const text = (key: string, label: string, props: { required?: boolean; type?: string; ltr?: boolean; wide?: boolean; inputRef?: RefObject<HTMLInputElement> } = {}) => (
    <Field label={tr(label)} required={props.required} wide={props.wide}>
      <input ref={props.inputRef} className={INPUT_CLASS} type={props.type || "text"} dir={props.ltr ? "ltr" : undefined} value={form[key] ?? ""} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  )
  const area = (key: string, label: string) => (
    <Field label={tr(label)} wide><textarea rows={2} className={cn(INPUT_CLASS, `h-auto py-1.5`)} value={form[key] ?? ""} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  )
  const card = (icon: ReactNode, title: string, body: ReactNode, className = "") => (
    <section className={cn("min-w-0 rounded-xl border border-slate-200/80 bg-white p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-slate-800 dark:bg-slate-950", className)}>
      <div className="mb-2 flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-600 dark:bg-teal-950 dark:text-teal-300">{icon}</span><b className="text-[13px]">{tr(title)}</b></div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,150px),1fr))] gap-x-3 gap-y-2">{body}</div>
    </section>
  )
  const check = (key: string, label: string) => (
    <label className="flex h-9 items-center gap-2 whitespace-nowrap text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={Boolean(form[key])} onChange={(e) => set({ [key]: e.target.checked })} />{tr(label)}</label>
  )
  const alert = Boolean(String(form.allergies || "").trim())

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className={cn(HOS_MID_DIALOG_CLASS, "w-[min(1080px,calc(100%-1.5rem))] max-w-none")} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => { event.preventDefault(); focusFirst() }}
        onKeyDown={(e) => {
          // F3 / Ctrl+S = حفظ الملف — احتياط حين لا يلتقطه الاختصار العام (النافذة فوق نموذج التسجيل)؛ لا يصل للنموذج تحته
          const isSave = (e.key === "F3" && !e.ctrlKey && !e.altKey) || (e.ctrlKey && ["s", "S", "س"].includes(e.key))
          if (!isSave) return
          e.preventDefault(); e.stopPropagation()
          if (!e.repeat && !saving) { (document.activeElement as HTMLElement | null)?.blur?.(); setTimeout(() => void save(), 0) }
        }}>
        <UniversalToolbar currentRecord={pos || ids.length + 1} totalRecords={ids.length} isNewRecord={!form.id}
          onFirst={() => goTo(0)} onPrevious={() => goTo(pos > 1 ? pos - 2 : ids.length - 1)} onNext={() => goTo(pos > 0 && pos < ids.length ? pos : 0)} onLast={() => goTo(ids.length - 1)}
          isFirstRecord={pos <= 1} isLastRecord={pos === 0 || pos === ids.length}
          onNew={() => { load(null); focusFirst() }} onSave={() => void save()} onPrint={print}
          isSaving={saving} canSave={!saving}
          labels={{ new: tr("جديد"), save: tr("حفظ"), previous: tr("السابق"), next: tr("التالي"), first: tr("الأول"), last: tr("الأخير"), delete: tr("حذف"), report: tr("استعلام"), exportExcel: tr("تصدير"), print: tr("طباعة"), clone: tr("نسخ") }} />
        <div className="flex items-center gap-3 border-b bg-gradient-to-l from-teal-50 to-white px-4 py-2 dark:from-teal-950/40 dark:to-slate-950">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600 text-white shadow-sm"><UserRound className="h-5 w-5" /></span>
          <div className="min-w-0">
            <DialogTitle className="truncate text-base font-bold">{form.id ? (fullName || tr("ملف المريض")) : tr("ملف مريض جديد")}</DialogTitle>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              {form.id ? <span className="rounded-full bg-slate-100 px-2 py-0.5 font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">{tr("ملف")} <bdi dir="ltr">{form.mrn}</bdi></span>
                : <span className="rounded-full bg-slate-100 px-2 py-0.5 font-bold text-slate-600 dark:bg-slate-800">{tr("جديد")}</span>}
              {form.id && !form.is_active && <span className="rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-700">{tr("موقوف")}</span>}
              <span className="rounded-full bg-sky-100 px-2 py-0.5 font-bold text-sky-800">{insurer ? insurer.name : tr("نقدي")}</span>
              {alert && <span className="flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 font-bold text-rose-700 ring-1 ring-rose-200"><AlertTriangle className="h-3 w-3" />{tr("حساسية")}</span>}
            </div>
          </div>
        </div>
        <div className="@container min-h-0 flex-1 space-y-2.5 overflow-y-auto bg-slate-50/60 p-2.5 sm:p-3 dark:bg-slate-950" data-enter-tab-root="true">
          <FormErrorMessages error={error} />
          {notice && <p className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"><CheckCircle2 className="h-4 w-4" />{notice}</p>}
          {card(<IdCard className="h-4 w-4" />, "البيانات الشخصية", <>
            {text("first_name", "الاسم الأول", { required: true, inputRef: firstRef })}{text("father_name", "اسم الأب")}{text("grandfather_name", "اسم الجد")}{text("family_name", "اسم العائلة", { required: true })}
            <Field label={tr("رقم الهوية")} required={Boolean(setup.settings?.require_national_id)}>
              <input className={INPUT_CLASS} dir="ltr" value={form.national_id ?? ""} onChange={(e) => set({ national_id: e.target.value })} onBlur={() => void checkNationalId()} />
            </Field>
            <Field label={tr("الجنس")}><select className={SELECT_CLASS} value={form.gender} onChange={(e) => set({ gender: e.target.value })}><option value="M">{tr("ذكر")}</option><option value="F">{tr("أنثى")}</option></select></Field>
            {text("birth_date", "تاريخ الميلاد", { type: "date" })}
            <Field label={tr("فصيلة الدم")}><select className={SELECT_CLASS} value={form.blood_type} onChange={(e) => set({ blood_type: e.target.value })}>{BLOOD.map((b) => <option key={b} value={b}>{b || "—"}</option>)}</select></Field>
            <Field label={tr("الحالة الاجتماعية")}><select className={SELECT_CLASS} value={form.marital_status} onChange={(e) => set({ marital_status: e.target.value })}>{MARITAL.map((m) => <option key={m.id} value={m.id}>{tr(m.name)}</option>)}</select></Field>
          </>)}
          <div className="grid gap-2.5 @2xl:grid-cols-2">
            {card(<Phone className="h-4 w-4" />, "الاتصال والعنوان", <>
              {text("phone", "الهاتف", { ltr: true })}{text("phone2", "هاتف آخر", { ltr: true })}{text("city", "المدينة")}{text("address", "العنوان", { wide: true })}
            </>)}
            {card(<ShieldCheck className="h-4 w-4" />, "التأمين", <>
              <Field label={tr("شركة التأمين")} wide>
                <select className={SELECT_CLASS} value={form.insurer_id ?? ""} onChange={(e) => set({ insurer_id: e.target.value })}>
                  <option value="">{tr("بدون تأمين")}</option>{setup.insurers.filter((i) => i.is_active || String(i.id) === String(form.insurer_id)).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </Field>
              {form.insurer_id ? <>{text("policy_no", "رقم البطاقة / البوليصة", { ltr: true })}{text("coverage_percent", "نسبة التغطية % (فارغ = نسبة الشركة)", { type: "number", ltr: true })}{text("insurance_expiry", "انتهاء التأمين", { type: "date" })}</> : null}
            </>)}
            {card(<HeartPulse className="h-4 w-4" />, "تنبيهات طبية", <>{area("allergies", "الحساسية")}{area("chronic_diseases", "الأمراض المزمنة")}</>, alert ? "border-rose-200 dark:border-rose-900" : "")}
            {card(<PhoneCall className="h-4 w-4" />, "الطوارئ والملاحظات", <>
              {text("emergency_contact", "شخص للطوارئ")}{text("emergency_phone", "هاتف الطوارئ", { ltr: true })}{area("notes", "ملاحظات")}
            </>)}
          </div>
          {/* الحالة والحساب: سطر واحد يلتف على الشاشات الضيقة */}
          <section className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-slate-200/80 bg-white px-3 py-1.5 dark:border-slate-800 dark:bg-slate-950">
            <span className="flex items-center gap-2 text-[13px] font-bold"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-600 dark:bg-teal-950 dark:text-teal-300"><Wallet className="h-4 w-4" /></span>{tr("الحالة والحساب")}</span>
            {check("is_active", "ملف فعّال")}
            {!form.account_id && check("create_account", "إنشاء حساب ذمم خاص للمريض")}
            {form.account_id ? <p className="flex min-w-0 items-center gap-1.5 text-sm text-teal-700">{tr("حساب المريض")}: <b dir="ltr">{form.account_code}</b> - <span className="truncate">{form.account_name}</span></p> : null}
          </section>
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
      <PatientDialog open={Boolean(edit)} patientId={edit?.id ?? null} ids={rows.map((r) => Number(r.id))} onClose={() => setEdit(null)} onSaved={() => void load(search)} />
    </div>
  )
}
