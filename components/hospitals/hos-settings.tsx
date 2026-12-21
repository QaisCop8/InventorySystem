"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useRef, useState } from "react"
import { Eraser, Hospital, Loader2, Save, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { SearchableSelect } from "@/components/common/searchable-select"
import { ReportGrid } from "@/components/reports/report-grid"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { errorText, Field, hosDelete, hosGet, hosPost, HosTabs, INPUT_CLASS, Notice, type Row, SELECT_CLASS, useHosSetup } from "@/components/hospitals/hos-shared"

// إعدادات وتعريفات المستشفى: الربط مع نون (الحسابات، أصناف الفوترة، دفتر الفواتير، الفرع والمستودع) + الأقسام والتخصصات والأطباء
// والخدمات والفحوص وصور الأشعة وشركات التأمين والتشخيصات.
type Kind = "department" | "specialty" | "doctor" | "nurse" | "service_category" | "service" | "lab_test" | "radiology_exam" | "insurer" | "diagnosis" | "ward" | "bed" | "or_room" | "blood_component" | "dialysis_station" | "cssd_set" | "mortuary_drawer" | "survey_question" | "consent_template" | "room_class" | "admission_category"
type Tab = "general" | Kind
type FieldDef = { key: string; label: string; type: "text" | "longtext" | "num" | "bool" | "select" | "account" | "product" | "user"; options?: () => Row[]; required?: boolean; wide?: boolean }
type Options = { books: Row[]; branches: Row[]; warehouses: Row[]; products: Row[]; users: Row[]; price_categories?: Row[] }

const DEPARTMENT_KINDS = [
  { id: "clinic", name: "عيادات" }, { id: "emergency", name: "طوارئ" }, { id: "lab", name: "مختبر" }, { id: "radiology", name: "أشعة" },
  { id: "ward", name: "قسم إيواء" }, { id: "pharmacy", name: "صيدلية" }, { id: "other", name: "أخرى" },
]

export default function HosSettings({ only }: { only?: Tab } = {}) {
  const { setup, setupError, reloadSetup } = useHosSetup()
  const [options, setOptions] = useState<Options>({ books: [], branches: [], warehouses: [], products: [], users: [] })
  const [stockTemplates, setStockTemplates] = useState<Row[]>([])
  const [tab, setTab] = useState<Tab>(only ?? "general")
  const [form, setForm] = useState<Row>({})
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<null | "delete" | "unsaved">(null)
  const pendingRef = useRef<(() => void) | null>(null)

  useEffect(() => { if (only && only !== "general") select(only, null) }, [only]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === "department") hosGet<{ rows: Row[] }>("view=stock-templates").then((r) => setStockTemplates(r.rows)).catch(() => setStockTemplates([])) }, [tab])
  useEffect(() => { hosGet<Options>("view=settings-options").then(setOptions).catch((cause) => setError(errorText(cause, tr("تعذر تحميل القوائم")))) }, [])
  useEffect(() => { if (tab === "general" && !dirty) setForm({ ...setup.settings }) }, [setup.settings]) // eslint-disable-line react-hooks/exhaustive-deps

  const FIELDS: Record<Kind, FieldDef[]> = {
    department: [{ key: "code", label: "الرمز", type: "text" }, { key: "name", label: "اسم القسم", type: "text", required: true },
      { key: "kind", label: "النوع", type: "select", options: () => DEPARTMENT_KINDS },
      { key: "warehouse_id", label: "مستودع القسم", type: "select", options: () => options.warehouses },
      { key: "stock_template_id", label: "قالب الحد الأدنى والأعلى", type: "select", options: () => stockTemplates }, { key: "is_active", label: "فعّال", type: "bool" }],
    specialty: [{ key: "name", label: "التخصص", type: "text", required: true }, { key: "is_active", label: "فعّال", type: "bool" }],
    doctor: [
      { key: "code", label: "الرمز", type: "text" }, { key: "name", label: "اسم الطبيب", type: "text", required: true },
      { key: "specialty_id", label: "التخصص", type: "select", options: () => setup.specialties }, { key: "department_id", label: "القسم", type: "select", options: () => setup.departments },
      { key: "consultation_fee", label: "أجرة الكشفية", type: "num" }, { key: "followup_fee", label: "أجرة المراجعة", type: "num" },
      { key: "followup_days", label: "مدة المراجعة (يوم)", type: "num" }, { key: "phone", label: "الهاتف", type: "text" }, { key: "license_no", label: "رقم مزاولة المهنة", type: "text" },
      { key: "user_id", label: "مستخدم الدخول (صفحة الطبيب)", type: "user" }, { key: "is_active", label: "فعّال", type: "bool" },
    ],
    nurse: [
      { key: "code", label: "الرمز", type: "text" }, { key: "name", label: "اسم الممرض", type: "text", required: true },
      { key: "department_id", label: "القسم", type: "select", options: () => setup.departments }, { key: "ward_id", label: "الجناح", type: "select", options: () => setup.wards || [] },
      { key: "qualification", label: "المؤهل", type: "text" }, { key: "phone", label: "الهاتف", type: "text" }, { key: "license_no", label: "رقم مزاولة المهنة", type: "text" },
      { key: "user_id", label: "مستخدم الدخول (محطة التمريض)", type: "user" }, { key: "is_active", label: "فعّال", type: "bool" },
    ],
    service_category: [{ key: "name", label: "اسم المجموعة", type: "text", required: true }, { key: "is_active", label: "فعّالة", type: "bool" }],
    service: [
      { key: "code", label: "الرمز", type: "text" }, { key: "name", label: "اسم الخدمة", type: "text", required: true },
      { key: "category_id", label: "المجموعة", type: "select", options: () => setup.service_categories }, { key: "price", label: "سعر المراجعين", type: "num" }, { key: "inpatient_price", label: "سعر المنوَّمين (فارغ = نفس السعر)", type: "num" },
      { key: "product_id", label: "صنف الفوترة (اختياري)", type: "product", wide: true }, { key: "is_active", label: "فعّالة", type: "bool" },
    ],
    lab_test: [
      { key: "code", label: "الرمز", type: "text" }, { key: "name", label: "اسم الفحص", type: "text", required: true }, { key: "sample_type", label: "نوع العينة", type: "text" },
      { key: "unit", label: "الوحدة", type: "text" }, { key: "normal_range", label: "المدى الطبيعي", type: "text" },
      { key: "low", label: "الحد الأدنى", type: "num" }, { key: "high", label: "الحد الأعلى", type: "num" }, { key: "price", label: "سعر المراجعين", type: "num" }, { key: "inpatient_price", label: "سعر المنوَّمين (فارغ = نفس السعر)", type: "num" }, { key: "is_active", label: "فعّال", type: "bool" },
    ],
    radiology_exam: [
      { key: "code", label: "الرمز", type: "text" }, { key: "name", label: "اسم الصورة", type: "text", required: true }, { key: "modality", label: "الجهاز (X-Ray, CT, MRI, US)", type: "text" },
      { key: "price", label: "سعر المراجعين", type: "num" }, { key: "inpatient_price", label: "سعر المنوَّمين (فارغ = نفس السعر)", type: "num" }, { key: "is_active", label: "فعّالة", type: "bool" },
    ],
    insurer: [
      { key: "code", label: "الرمز", type: "text" }, { key: "name", label: "اسم الشركة", type: "text", required: true }, { key: "phone", label: "الهاتف", type: "text" },
      { key: "default_coverage", label: "نسبة التغطية الافتراضية %", type: "num" }, { key: "account_id", label: "حساب الشركة (تُفوتر عليه حصة التأمين)", type: "account", wide: true },
      { key: "is_active", label: "فعّالة", type: "bool" },
    ],
    diagnosis: [{ key: "code", label: "الرمز (ICD-10)", type: "text" }, { key: "name", label: "التشخيص", type: "text", required: true, wide: true }, { key: "is_active", label: "فعّال", type: "bool" }],
    room_class: [{ key: "code", label: "الرمز", type: "text" }, { key: "name", label: "اسم الدرجة", type: "text", required: true },
      { key: "level", label: "المستوى (لسقف التغطية اليومي)", type: "select", options: () => [{ id: "1", name: "درجة أولى" }, { id: "2", name: "درجة ثانية" }, { id: "3", name: "درجة ثالثة" }, { id: "icu", name: "عناية مركزة" }] },
      { key: "daily_price", label: "أجرة الدرجة اليومية (تغطية «حسب الدرجة»)", type: "num" }, { key: "is_active", label: "فعّالة", type: "bool" }],
    admission_category: [{ key: "name", label: "التصنيف", type: "text", required: true }, { key: "is_active", label: "فعّال", type: "bool" }],
    ward: [{ key: "name", label: "اسم الجناح", type: "text", required: true }, { key: "department_id", label: "القسم", type: "select", options: () => setup.departments },
      { key: "room_class_id", label: "درجة الغرف", type: "select", options: () => setup.room_classes || [] },
      { key: "daily_price", label: "أجرة السرير اليومية", type: "num" }, { key: "is_active", label: "فعّال", type: "bool" }],
    bed: [{ key: "code", label: "رمز السرير", type: "text", required: true }, { key: "ward_id", label: "الجناح", type: "select", options: () => setup.wards || [], required: true },
      { key: "room", label: "الغرفة", type: "text" }, { key: "daily_price", label: "أجرة يومية خاصة (فارغ = أجرة الجناح)", type: "num" }, { key: "is_active", label: "فعّال", type: "bool" }],
    or_room: [{ key: "name", label: "اسم غرفة العمليات", type: "text", required: true }, { key: "is_active", label: "فعّالة", type: "bool" }],
    blood_component: [{ key: "code", label: "الرمز", type: "text", required: true }, { key: "name", label: "اسم المكوّن", type: "text", required: true },
      { key: "kind", label: "قاعدة التوافق", type: "select", options: () => [{ id: "rbc", name: "كريات حمراء / دم كامل" }, { id: "plasma", name: "بلازما" }, { id: "platelet", name: "صفائح" }] },
      { key: "shelf_days", label: "مدة الصلاحية (يوم)", type: "num", required: true }, { key: "price", label: "سعر الوحدة", type: "num" },
      { key: "product_id", label: "صنف الفوترة (اختياري)", type: "product", wide: true }, { key: "is_active", label: "فعّال", type: "bool" }],
    cssd_set: [{ key: "code", label: "رمز الطقم", type: "text", required: true }, { key: "name", label: "اسم الطقم", type: "text", required: true },
      { key: "method", label: "طريقة التعقيم", type: "select", options: () => [{ id: "steam", name: "بخار (أوتوكلاف)" }, { id: "eto", name: "أكسيد الإيثيلين" }, { id: "plasma", name: "بلازما" }] },
      { key: "shelf_days", label: "يبقى معقماً (يوم)", type: "num", required: true }, { key: "department_id", label: "القسم المالك", type: "select", options: () => setup.departments },
      { key: "is_active", label: "فعّال", type: "bool" }],
    mortuary_drawer: [{ key: "name", label: "اسم/رقم الدرج", type: "text", required: true }, { key: "is_active", label: "فعّال", type: "bool" }],
    survey_question: [{ key: "text", label: "نص السؤال", type: "text", required: true, wide: true },
      { key: "kind", label: "نوع الإجابة", type: "select", options: () => [{ id: "rating", name: "تقييم 1–5" }, { id: "nps", name: "احتمال التوصية 0–10" }, { id: "yesno", name: "نعم / لا" }, { id: "text", name: "نص حر" }] },
      { key: "sort", label: "الترتيب", type: "num" }, { key: "is_active", label: "فعّال", type: "bool" }],
    consent_template: [{ key: "code", label: "الرمز", type: "text", required: true }, { key: "name", label: "اسم النموذج", type: "text", required: true },
      { key: "body", label: "نص الموافقة — المتغيرات: {patient} {mrn} {procedure} {doctor} {date} {hospital}", type: "longtext", required: true, wide: true },
      { key: "requires_witness", label: "يحتاج شاهداً", type: "bool" }, { key: "is_active", label: "فعّال", type: "bool" }],
    dialysis_station: [{ key: "name", label: "اسم الجهاز", type: "text", required: true }, { key: "hbv_only", label: "مخصص لمرضى التهاب الكبد ب", type: "bool" }, { key: "is_active", label: "فعّال", type: "bool" }],
  }
  const ROWS: Record<Kind, Row[]> = {
    department: setup.departments, specialty: setup.specialties, doctor: setup.doctors, nurse: setup.nurses || [], service_category: setup.service_categories, service: setup.services,
    lab_test: setup.lab_tests, radiology_exam: setup.radiology_exams, insurer: setup.insurers, diagnosis: setup.diagnoses,
    ward: setup.wards || [], bed: setup.beds || [], or_room: setup.or_rooms || [], blood_component: setup.blood_components || [], dialysis_station: setup.dialysis_stations || [],
    cssd_set: setup.cssd_sets || [], mortuary_drawer: setup.mortuary_drawers || [], survey_question: setup.survey_questions || [], consent_template: setup.consent_templates || [],
    room_class: setup.room_classes || [], admission_category: setup.admission_categories || [],
  }
  const blank = (kind: Tab): Row => kind === "general" ? { ...setup.settings } : { is_active: true, ...(kind === "doctor" ? { followup_days: 7 } : {}), ...(kind === "insurer" ? { default_coverage: 80 } : {}), ...(kind === "department" ? { kind: "clinic" } : {}), ...(kind === "blood_component" ? { kind: "rbc", shelf_days: 35 } : {}), ...(kind === "dialysis_station" ? { hbv_only: false } : {}), ...(kind === "cssd_set" ? { method: "steam", shelf_days: 30 } : {}), ...(kind === "survey_question" ? { kind: "rating", sort: 0 } : {}), ...(kind === "consent_template" ? { requires_witness: true } : {}), ...(kind === "room_class" ? { level: "1", daily_price: 0 } : {}) }

  const guarded = (action: () => void) => {
    if (dirty) { pendingRef.current = action; setConfirm("unsaved"); return }
    action()
  }
  useNavigationGuard(() => dirty && !saving, (go) => { pendingRef.current = go; setConfirm("unsaved") })
  const patch = (next: Row) => { setForm((current) => ({ ...current, ...next })); setDirty(true) }
  const select = (nextTab: Tab, row: Row | null) => { setTab(nextTab); setForm(row ? { ...row } : blank(nextTab)); setDirty(false); setError(""); setNotice("") }

  const save = async () => {
    setSaving(true); setError(""); setNotice("")
    try {
      if (tab === "general") await hosPost({ action: "settings", ...form })
      else {
        const body = await hosPost<{ id: number }>({ action: "lookup", ...form, lookup_kind: tab })
        setForm((current) => ({ ...current, id: body.id }))
      }
      await reloadSetup(); setDirty(false); setNotice(tr("تم الحفظ"))
      return true
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))); return false } finally { setSaving(false) }
  }
  const remove = async () => {
    setConfirm(null)
    if (!Number(form.id) || tab === "general") return
    setSaving(true); setError("")
    try { await hosDelete(`kind=lookup&type=${tab}&id=${form.id}`); await reloadSetup(); select(tab, null); setNotice(tr("تم الحذف")) }
    catch (cause) { setError(errorText(cause, tr("تعذر الحذف"))) } finally { setSaving(false) }
  }

  const control = (field: FieldDef) => {
    const value = form[field.key]
    if (field.type === "bool") {
      return <label key={field.key} className="flex h-9 items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" checked={Boolean(value)} onChange={(e) => patch({ [field.key]: e.target.checked })} className="h-4 w-4 accent-teal-600" />{tr(field.label)}</label>
    }
    if (field.type === "account") {
      return <div key={field.key} className={`grid gap-1 ${field.wide ? "col-span-full" : ""}`}>
        <AutoCompleteAccount label={tr(field.label)} value={String(value || "")} valueMode="id" showClearButton showCostCenterButton={false} showCostCenterDialog={false}
          onValueChange={(next: string) => patch({ [field.key]: next || null })} /></div>
    }
    return (
      <Field key={field.key} label={tr(field.label)} required={field.required} wide={field.wide}>
        {field.type === "select" ? (
          <select value={String(value ?? "")} onChange={(e) => patch({ [field.key]: e.target.value || null })} className={SELECT_CLASS}>
            <option value="">{tr("—")}</option>
            {field.options!().map((option) => <option key={option.id} value={option.id}>{tr(option.name)}</option>)}
          </select>
        ) : field.type === "product" ? (
          <SearchableSelect value={value ?? ""} options={[{ id: "", name: tr("صنف الخدمات العام في الإعدادات") }, ...options.products]} optionLabel="name" optionValue="id"
            onChange={(next) => patch({ [field.key]: next || null })} />
        ) : field.type === "user" ? (
          <SearchableSelect value={value ?? ""} options={[{ id: "", name: tr("بدون") }, ...options.users]} optionLabel="name" optionValue="id"
            onChange={(next) => patch({ [field.key]: next || null })} />
        ) : field.type === "longtext" ? (
          <textarea rows={7} className="w-full rounded-md border bg-white p-2 text-sm leading-6 dark:bg-slate-950" value={value ?? ""} onChange={(e) => patch({ [field.key]: e.target.value })} />
        ) : (
          <input className={INPUT_CLASS} type={field.type === "num" ? "number" : "text"} dir={field.type === "num" ? "ltr" : undefined} value={value ?? ""}
            onChange={(e) => patch({ [field.key]: e.target.value })} />
        )}
      </Field>
    )
  }

  const productSelect = (key: string, label: string) => (
    <Field label={tr(label)}>
      <SearchableSelect value={form[key] ?? ""} options={[{ id: "", name: tr("—") }, ...options.products]} optionLabel="name" optionValue="id" onChange={(next) => patch({ [key]: next || null })} />
    </Field>
  )
  const plainSelect = (key: string, label: string, list: Row[]) => (
    <Field label={tr(label)}>
      <select value={String(form[key] ?? "")} onChange={(e) => patch({ [key]: e.target.value || null })} className={SELECT_CLASS}>
        <option value="">{tr("—")}</option>{list.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </Field>
  )

  const general = (
    <section className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-3 rounded-2xl border bg-white p-4 dark:bg-slate-950">
      <h3 className="col-span-full text-sm font-bold text-teal-700">{tr("الفوترة في نون")}</h3>
      {plainSelect("book_id", "دفتر فواتير المبيعات", options.books)}
      {plainSelect("branch_id", "الفرع", options.branches)}
      {plainSelect("warehouse_id", "المستودع", options.warehouses)}
      <Field label={tr("نسبة الضريبة %")}><input className={INPUT_CLASS} type="number" dir="ltr" value={form.vat_percent ?? 0} onChange={(e) => patch({ vat_percent: e.target.value })} /></Field>
      {Number(form.vat_percent) > 0 && <div className="col-span-full"><AutoCompleteAccount label={tr("حساب الضريبة")} value={String(form.tax_account_id || "")} valueMode="id" showClearButton
        showCostCenterButton={false} showCostCenterDialog={false} onValueChange={(next: string) => patch({ tax_account_id: next || null })} /></div>}
      <h3 className="col-span-full mt-2 text-sm font-bold text-teal-700">{tr("حسابات المرضى")}</h3>
      <div className="col-span-full grid gap-1 min-[700px]:col-span-2">
        <AutoCompleteAccount label={tr("حساب ذمم المرضى (تُفوتر عليه حصة المريض)")} value={String(form.patient_account_id || "")} valueMode="id" showClearButton
          showCostCenterButton={false} showCostCenterDialog={false} onValueChange={(next: string) => patch({ patient_account_id: next || null })} />
      </div>
      <div className="col-span-full grid gap-1 min-[700px]:col-span-2">
        <AutoCompleteAccount label={tr("الحساب الأب لحسابات المرضى الخاصة")} value={String(form.patient_parent_account_id || "")} valueMode="id" leafOnly={false} showClearButton
          showCostCenterButton={false} showCostCenterDialog={false} onValueChange={(next: string) => patch({ patient_parent_account_id: next || null })} />
        <p className="text-xs text-muted-foreground">{tr("لمريض بحساب خاص («إنشاء حساب للمريض» في ملفه) — غير ذلك تُفوتر حصته على حساب ذمم المرضى")}</p>
      </div>
      <h3 className="col-span-full mt-2 text-sm font-bold text-teal-700">{tr("أصناف الفوترة (أصناف خدمة — منها حساب الإيراد)")}</h3>
      {productSelect("consultation_product_id", "صنف الكشفيات")}
      {productSelect("service_product_id", "صنف الخدمات")}
      {productSelect("lab_product_id", "صنف المختبر")}
      {productSelect("radiology_product_id", "صنف الأشعة")}
      {productSelect("bed_product_id", "صنف أجرة السرير (التنويم)")}
      <h3 className="col-span-full mt-2 text-sm font-bold text-teal-700">{tr("الصيدلية")}</h3>
      {plainSelect("price_category_id", "فئة سعر الأدوية", options.price_categories || [])}
      <p className="col-span-full text-xs text-muted-foreground">{tr("الأدوية المصروفة تُفوتر بأصنافها وتخرج من المستودع أعلاه بفاتورة المبيعات")}</p>
      <h3 className="col-span-full mt-2 text-sm font-bold text-teal-700">{tr("المواعيد")}</h3>
      <Field label={tr("بداية دوام العيادات")}><input className={INPUT_CLASS} type="time" dir="ltr" value={form.appt_start || "08:00"} onChange={(e) => patch({ appt_start: e.target.value })} /></Field>
      <Field label={tr("نهاية دوام العيادات")}><input className={INPUT_CLASS} type="time" dir="ltr" value={form.appt_end || "16:00"} onChange={(e) => patch({ appt_end: e.target.value })} /></Field>
      <Field label={tr("اسم المستشفى (في الموافقات والشهادات)")}><input className={INPUT_CLASS} value={form.hospital_name ?? ""} onChange={(e) => patch({ hospital_name: e.target.value })} /></Field>
      <Field label={tr("صلاحية رابط استبيان الرضا (يوم)")}><input className={INPUT_CLASS} type="number" dir="ltr" min={1} max={90} value={form.survey_expiry_days ?? 14} onChange={(e) => patch({ survey_expiry_days: e.target.value })} /></Field>
      <h3 className="col-span-full mt-2 text-sm font-bold text-teal-700">{tr("التسجيل الخارجي")}</h3>
      <Field label={tr("ترقيم الدور")}>
        <select className={SELECT_CLASS} value={form.queue_mode || "doctor"} onChange={(e) => patch({ queue_mode: e.target.value })}>
          <option value="doctor">{tr("دور لكل طبيب")}</option><option value="department">{tr("دور لكل عيادة (قسم)")}</option><option value="day">{tr("دور واحد لليوم")}</option><option value="none">{tr("بدون دور")}</option>
        </select>
      </Field>
      <label className="flex items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" checked={!!form.queue_with_appointments} onChange={(e) => patch({ queue_with_appointments: e.target.checked })} />{tr("الدور يبدأ بعد عدد المواعيد المحجوزة لليوم")}</label>
      <label className="flex items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" checked={!!form.require_phone} onChange={(e) => patch({ require_phone: e.target.checked })} />{tr("لا تسجيل لمريض بلا رقم هاتف/جوال صالح")}</label>
      <label className="flex items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" checked={!!form.require_national_id} onChange={(e) => patch({ require_national_id: e.target.checked })} />{tr("رقم الهوية اجباري في ملف المريض")}</label>
      <Field label={tr("مدة الموعد (دقيقة)")}><input className={INPUT_CLASS} type="number" dir="ltr" min={5} max={120} value={form.appt_slot ?? 15} onChange={(e) => patch({ appt_slot: e.target.value })} /></Field>
    </section>
  )

  const editor = tab === "general" ? general : (
    <section className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))] gap-3 rounded-2xl border bg-white p-4 dark:bg-slate-950">
      {FIELDS[tab].map(control)}
    </section>
  )

  const yes = (value: unknown) => (value ? tr("نعم") : tr("لا"))
  const columns: Record<Kind, any[]> = {
    department: [{ key: "code", label: tr("الرمز"), width: 90 }, { key: "name", label: tr("القسم"), width: "*" }, { key: "kind", label: tr("النوع"), width: 120, value: (r: Row) => tr(DEPARTMENT_KINDS.find((k) => k.id === r.kind)?.name || r.kind) },
      { key: "warehouse_id", label: tr("مستودع القسم"), width: 140, value: (r: Row) => options.warehouses.find((w) => String(w.id) === String(r.warehouse_id))?.name || "" }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    specialty: [{ key: "name", label: tr("التخصص"), width: "*" }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    nurse: [{ key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("الممرض"), width: "*", minWidth: 160 }, { key: "department_name", label: tr("القسم"), width: 130 },
      { key: "ward_name", label: tr("الجناح"), width: 120 }, { key: "qualification", label: tr("المؤهل"), width: 120 }, { key: "phone", label: tr("الهاتف"), width: 110 },
      { key: "user_name", label: tr("المستخدم"), width: 140 }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    doctor: [{ key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("الطبيب"), width: "*", minWidth: 160 }, { key: "specialty_name", label: tr("التخصص"), width: 130 },
      { key: "department_name", label: tr("القسم"), width: 130 }, { key: "consultation_fee", label: tr("الكشفية"), width: 90, type: "number" }, { key: "followup_fee", label: tr("المراجعة"), width: 90, type: "number" },
      { key: "user_name", label: tr("المستخدم"), width: 140 }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    service_category: [{ key: "name", label: tr("المجموعة"), width: "*" }, { key: "is_active", label: tr("فعّالة"), width: 70, value: (r: Row) => yes(r.is_active) }],
    service: [{ key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("الخدمة"), width: "*", minWidth: 160 }, { key: "category_name", label: tr("المجموعة"), width: 140 },
      { key: "price", label: tr("سعر المراجعين"), width: 100, type: "number" }, { key: "inpatient_price", label: tr("سعر المنوَّمين"), width: 100, type: "number" }, { key: "product_name", label: tr("صنف الفوترة"), width: 160 }, { key: "is_active", label: tr("فعّالة"), width: 70, value: (r: Row) => yes(r.is_active) }],
    lab_test: [{ key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("الفحص"), width: "*", minWidth: 160 }, { key: "sample_type", label: tr("العينة"), width: 100 },
      { key: "unit", label: tr("الوحدة"), width: 80 }, { key: "normal_range", label: tr("المدى الطبيعي"), width: 120 }, { key: "price", label: tr("سعر المراجعين"), width: 100, type: "number" }, { key: "inpatient_price", label: tr("سعر المنوَّمين"), width: 100, type: "number" }],
    radiology_exam: [{ key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("الصورة"), width: "*" }, { key: "modality", label: tr("الجهاز"), width: 100 }, { key: "price", label: tr("سعر المراجعين"), width: 100, type: "number" }, { key: "inpatient_price", label: tr("سعر المنوَّمين"), width: 100, type: "number" }],
    insurer: [{ key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("الشركة"), width: "*" }, { key: "default_coverage", label: tr("التغطية %"), width: 90, type: "number" },
      { key: "account_name", label: tr("الحساب"), width: 200, value: (r: Row) => [r.account_code, r.account_name].filter(Boolean).join(" - ") }, { key: "is_active", label: tr("فعّالة"), width: 70, value: (r: Row) => yes(r.is_active) }],
    diagnosis: [{ key: "code", label: tr("الرمز"), width: 100 }, { key: "name", label: tr("التشخيص"), width: "*" }],
    ward: [{ key: "name", label: tr("الجناح"), width: "*" }, { key: "department_name", label: tr("القسم"), width: 140 }, { key: "daily_price", label: tr("أجرة اليوم"), width: 100, type: "number" },
      { key: "beds", label: tr("الأسرّة"), width: 80, type: "number", decimals: 0 }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    bed: [{ key: "code", label: tr("السرير"), width: 100 }, { key: "ward_name", label: tr("الجناح"), width: "*" }, { key: "room", label: tr("الغرفة"), width: 90 },
      { key: "daily_price", label: tr("أجرة خاصة"), width: 100, type: "number" }, { key: "status", label: tr("الحالة"), width: 90 }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    or_room: [{ key: "name", label: tr("غرفة العمليات"), width: "*" }, { key: "is_active", label: tr("فعّالة"), width: 70, value: (r: Row) => yes(r.is_active) }],
    blood_component: [{ key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("المكوّن"), width: "*" }, { key: "shelf_days", label: tr("الصلاحية (يوم)"), width: 100, type: "number", decimals: 0 },
      { key: "price", label: tr("السعر"), width: 90, type: "number" }, { key: "product_name", label: tr("صنف الفوترة"), width: 160 }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    cssd_set: [{ key: "code", label: tr("الرمز"), width: 90 }, { key: "name", label: tr("الطقم"), width: "*" }, { key: "method", label: tr("الطريقة"), width: 90 },
      { key: "shelf_days", label: tr("الصلاحية (يوم)"), width: 100, type: "number", decimals: 0 }, { key: "department_name", label: tr("القسم"), width: 130 }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    mortuary_drawer: [{ key: "name", label: tr("الدرج"), width: "*" }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    survey_question: [{ key: "sort", label: tr("الترتيب"), width: 70, type: "number", decimals: 0 }, { key: "text", label: tr("السؤال"), width: "*" }, { key: "kind", label: tr("النوع"), width: 90 },
      { key: "answers", label: tr("الإجابات"), width: 80, type: "number", decimals: 0 }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    room_class: [{ key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("الدرجة"), width: "*" }, { key: "level", label: tr("المستوى"), width: 90, value: (r: Row) => (r.level === "icu" ? tr("عناية") : r.level) },
      { key: "daily_price", label: tr("الأجرة اليومية"), width: 110, type: "number" }, { key: "is_active", label: tr("فعّالة"), width: 70, value: (r: Row) => yes(r.is_active) }],
    admission_category: [{ key: "name", label: tr("التصنيف"), width: "*" }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    consent_template: [{ key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("النموذج"), width: "*" }, { key: "requires_witness", label: tr("شاهد"), width: 70, value: (r: Row) => yes(r.requires_witness) },
      { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
    dialysis_station: [{ key: "name", label: tr("الجهاز"), width: "*" }, { key: "hbv_only", label: tr("التهاب الكبد ب"), width: 110, value: (r: Row) => yes(r.hbv_only) }, { key: "is_active", label: tr("فعّال"), width: 70, value: (r: Row) => yes(r.is_active) }],
  }

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "general", label: tr("الربط مع نون") },
    { key: "doctor", label: tr("الأطباء"), count: setup.doctors.length },
    { key: "nurse", label: tr("الممرضون"), count: (setup.nurses || []).length },
    { key: "department", label: tr("الأقسام"), count: setup.departments.length },
    { key: "specialty", label: tr("التخصصات"), count: setup.specialties.length },
    { key: "service_category", label: tr("مجموعات الخدمات"), count: setup.service_categories.length },
    { key: "service", label: tr("الخدمات"), count: setup.services.length },
    { key: "lab_test", label: tr("فحوص المختبر"), count: setup.lab_tests.length },
    { key: "radiology_exam", label: tr("صور الأشعة"), count: setup.radiology_exams.length },
    { key: "insurer", label: tr("شركات التأمين"), count: setup.insurers.length },
    { key: "diagnosis", label: tr("التشخيصات"), count: setup.diagnoses.length },
    { key: "ward", label: tr("الأجنحة"), count: (setup.wards || []).length },
    { key: "bed", label: tr("الأسرّة"), count: (setup.beds || []).length },
    { key: "room_class", label: tr("درجات الغرف"), count: (setup.room_classes || []).length },
    { key: "admission_category", label: tr("تصنيفات الإدخال"), count: (setup.admission_categories || []).length },
    { key: "or_room", label: tr("غرف العمليات"), count: (setup.or_rooms || []).length },
    { key: "blood_component", label: tr("مكوّنات الدم"), count: (setup.blood_components || []).length },
    { key: "dialysis_station", label: tr("أجهزة الغسيل"), count: (setup.dialysis_stations || []).length },
    { key: "cssd_set", label: tr("أطقم التعقيم"), count: (setup.cssd_sets || []).length },
    { key: "mortuary_drawer", label: tr("أدراج المشرحة"), count: (setup.mortuary_drawers || []).length },
    { key: "survey_question", label: tr("أسئلة الاستبيان"), count: (setup.survey_questions || []).length },
    { key: "consent_template", label: tr("نماذج الموافقة"), count: (setup.consent_templates || []).length },
  ]

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={only === "general" ? tr("إعدادات المستشفى") : only ? `${tabs.find((t) => t.key === only)?.label ?? ""}` : tr("إعدادات وتعريفات المستشفى")} icon={Hospital}
        category={only && only !== "general" ? tr("ملفات المستشفى") : tr("المستشفيات")}
        subtitle={only === "general" ? tr("الربط مع حسابات نون وأصنافها، الفوترة والصيدلية والمواعيد والتسجيل الخارجي") : only ? "" : tr("الربط مع حسابات نون وأصنافها، الأطباء والأقسام، الخدمات والفحوص وصور الأشعة، شركات التأمين والتشخيصات")} />
      {!only && <HosTabs value={tab} onChange={(key) => guarded(() => select(key, null))} tabs={tabs} />}
      <FormErrorMessages error={error || setupError} />
      <Notice text={!error ? notice : ""} />
      {editor}
      <div className="flex flex-wrap justify-end gap-2">
        {tab !== "general" && <Button variant="outline" onClick={() => guarded(() => select(tab, null))}><Eraser className="me-2 h-4 w-4" />{tr("جديد")}</Button>}
        {tab !== "general" && Number(form.id) > 0 && <Button variant="outline" className="text-rose-600" disabled={saving} onClick={() => setConfirm("delete")}><Trash2 className="me-2 h-4 w-4" />{tr("حذف")}</Button>}
        <Button className="min-w-28 bg-teal-600 hover:bg-teal-700" disabled={saving} onClick={() => void save()}>
          {saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
      </div>
      {tab !== "general" && (
        <ReportGrid rows={ROWS[tab]} exportFileName={tabs.find((t) => t.key === tab)?.label} columns={columns[tab]}
          onRowDoubleClick={(row) => guarded(() => select(tab, row))} onRowEnter={(row) => guarded(() => select(tab, row))} />
      )}
      {tab === "doctor" && <p className="text-xs text-muted-foreground">{tr("الطبيب المرتبط بمستخدم يرى في «صفحة الطبيب» مرضاه فقط. الكشفية تُحسب تلقائياً عند التسجيل، والمراجعة خلال مدة المراجعة بأجرة المراجعة.")}</p>}
      <ConfirmDialogYesNo useAppDialog visible={confirm === "delete"} message={tr("هل تريد حذف السجل المحدد؟")} busy={saving}
        onConfirm={() => void remove()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "unsaved"} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
        onConfirm={async () => { setConfirm(null); const saved = await save(); const action = pendingRef.current; pendingRef.current = null; if (saved) action?.() }}
        onCancel={() => { setConfirm(null); setDirty(false); const action = pendingRef.current; pendingRef.current = null; action?.() }}
        onBack={() => { setConfirm(null); pendingRef.current = null }} onDismiss={() => { setConfirm(null); pendingRef.current = null }} />
    </div>
  )
}

/** صفحات منفصلة لكل تعريف (قائمة «ملفات المستشفى») + صفحة الإعدادات العامة — نفس المحرر بلا شريط التبويبات */
export const HOS_DEFINITION_PAGES: Record<Tab, () => JSX.Element> = Object.fromEntries(
  (["general", "doctor", "nurse", "department", "specialty", "service_category", "service", "lab_test", "radiology_exam", "insurer", "diagnosis", "ward", "bed", "room_class", "admission_category", "or_room", "blood_component", "dialysis_station", "cssd_set", "mortuary_drawer", "survey_question", "consent_template"] as Tab[]).map((kind) => [kind, () => <HosSettings only={kind} />]),
) as Record<Tab, () => JSX.Element>
