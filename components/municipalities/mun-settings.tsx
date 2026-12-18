"use client"

import { tr, appDir } from "@/lib/i18n"
import { useRef, useState } from "react"
import { Eraser, Landmark, Loader2, Save, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { ReportGrid } from "@/components/reports/report-grid"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { errorText, munDelete, munPost, MunTabs, optionName, SELECT_CLASS, SERVICE_KIND_OPTIONS, useMunSetup } from "@/components/municipalities/mun-shared"

// إعدادات البلديات: الخدمات (مع الحساب الأب لحسابات مشتركيها)، فئات المشتركين، المناطق (بلدة/حي/خط قراءة/خزان)، أنواع العدادات.
type Tab = "service" | "category" | "zone" | "meter_type"
type Form = Record<string, string | boolean>

const EMPTY: Record<Tab, Form> = {
  service: { id: "", code: "", code_prefix: "", name: "", name_en: "", kind: "metered", unit: "", parent_account_id: "", billing_months: "1", is_active: true },
  category: { id: "", name: "", name_en: "", is_active: true },
  zone: { id: "", town: "", neighbourhood: "", route_code: "", reservoir: "", notes: "", is_active: true },
  meter_type: { id: "", service_id: "", name: "", digits: "6", multiplier: "1", max_monthly_consumption: "", is_prepaid: false, is_active: true },
}
const toForm = (tab: Tab, row: any): Form => Object.fromEntries(Object.entries(EMPTY[tab]).map(([key, fallback]) => {
  const value = row?.[key]
  if (typeof fallback === "boolean") return [key, value == null ? fallback : Boolean(value)]
  return [key, value == null ? "" : String(value)]
}))

export default function MunSettings() {
  const { setup, setupError, reloadSetup } = useMunSetup()
  const [tab, setTab] = useState<Tab>("service")
  const [form, setForm] = useState<Form>(EMPTY.service)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<null | "delete" | "unsaved">(null)
  const pendingRef = useRef<(() => void) | null>(null)

  const guarded = (action: () => void) => {
    if (dirty) { pendingRef.current = action; setConfirm("unsaved"); return }
    action()
  }
  useNavigationGuard(() => dirty && !saving, (continueNavigation) => { pendingRef.current = continueNavigation; setConfirm("unsaved") })

  const patch = (next: Form) => { setForm((current) => ({ ...current, ...next })); setDirty(true) }
  const select = (nextTab: Tab, row: any) => { setTab(nextTab); setForm(toForm(nextTab, row)); setDirty(false); setError(""); setNotice("") }

  const save = async () => {
    setSaving(true); setError(""); setNotice("")
    try {
      const body = await munPost<{ id: number }>({ action: tab, ...form, id: Number(form.id) || null })
      await reloadSetup()
      setForm((current) => ({ ...current, id: String(body.id) })); setDirty(false); setNotice(tr("تم الحفظ"))
      return true
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))); return false } finally { setSaving(false) }
  }
  const remove = async () => {
    setConfirm(null)
    if (!Number(form.id)) return
    setSaving(true); setError("")
    try {
      await munDelete(tab, Number(form.id)); await reloadSetup(); select(tab, null); setNotice(tr("تم الحذف"))
    } catch (cause) { setError(errorText(cause, tr("تعذر الحذف"))) } finally { setSaving(false) }
  }

  const text = (key: string, label: string, props: { type?: string; required?: boolean; wide?: boolean } = {}) => (
    <div className={`grid gap-1 ${props.wide ? "col-span-full min-[560px]:col-span-2" : ""}`}>
      <Label>{label}{props.required ? " *" : ""}</Label>
      <Input type={props.type || "text"} dir={props.type === "number" ? "ltr" : undefined} value={String(form[key] ?? "")} onChange={(event) => patch({ [key]: event.target.value })} className="h-9" />
    </div>
  )
  const check = (key: string, label: string) => (
    <label className="flex h-9 items-center gap-2 self-end text-sm font-semibold">
      <input type="checkbox" checked={Boolean(form[key])} onChange={(event) => patch({ [key]: event.target.checked })} className="h-4 w-4" />{label}
    </label>
  )

  const editor = (
    <section className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))] gap-3 rounded-2xl border bg-white p-4 dark:bg-slate-950">
      {tab === "service" && <>
        {text("code", tr("رمز الخدمة"), { required: true })}
        {text("name", tr("اسم الخدمة"), { required: true })}
        {text("name_en", tr("الاسم بالإنجليزية"))}
        {text("code_prefix", tr("بداية رقم الاشتراك"))}
        <div className="grid gap-1"><Label>{tr("طريقة الاحتساب")} *</Label>
          <select value={String(form.kind)} onChange={(event) => patch({ kind: event.target.value })} className={SELECT_CLASS}>
            {SERVICE_KIND_OPTIONS.map((option) => <option key={option.id} value={option.id}>{tr(option.name)}</option>)}
          </select></div>
        {form.kind === "metered" && text("unit", tr("وحدة الاستهلاك"))}
        {text("billing_months", tr("دورة الفوترة (شهر)"), { type: "number" })}
        <div className="col-span-full grid gap-1 min-[560px]:col-span-2">
          <AutoCompleteAccount label={tr("الحساب الأب لحسابات المشتركين")} value={String(form.parent_account_id || "")} valueMode="id" leafOnly={false}
            showClearButton showCostCenterButton={false} showCostCenterDialog={false} onValueChange={(value: string) => patch({ parent_account_id: value })} />
          <p className="text-xs text-muted-foreground">{tr("كل اشتراك جديد بهذه الخدمة يُنشئ مشتركاً بحساب ذمم تحت هذا الحساب. فارغ: الحساب الأب للمشتركين من الحسابات الافتراضية")}</p>
        </div>
        {check("is_active", tr("فعّالة"))}
      </>}
      {tab === "category" && <>
        {text("name", tr("اسم الفئة"), { required: true })}
        {text("name_en", tr("الاسم بالإنجليزية"))}
        {check("is_active", tr("فعّالة"))}
      </>}
      {tab === "zone" && <>
        {text("town", tr("البلدة / القرية"), { required: true })}
        {text("neighbourhood", tr("الحي"))}
        {text("route_code", tr("خط القراءة"))}
        {text("reservoir", tr("الخزان / مصدر التغذية"))}
        {text("notes", tr("ملاحظات"), { wide: true })}
        {check("is_active", tr("فعّالة"))}
      </>}
      {tab === "meter_type" && <>
        <div className="grid gap-1"><Label>{tr("الخدمة")} *</Label>
          <select value={String(form.service_id)} onChange={(event) => patch({ service_id: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("اختر الخدمة")}</option>
            {setup.services.filter((service) => service.kind === "metered").map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
          </select></div>
        {text("name", tr("اسم النوع"), { required: true })}
        {text("digits", tr("عدد خانات العداد"), { type: "number" })}
        {text("multiplier", tr("معامل التكبير"), { type: "number" })}
        {text("max_monthly_consumption", tr("أعلى استهلاك شهري مقبول"), { type: "number" })}
        {check("is_prepaid", tr("عداد دفع مسبق"))}
        {check("is_active", tr("فعّال"))}
      </>}
      <div className="col-span-full flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={() => guarded(() => select(tab, null))}><Eraser className="me-2 h-4 w-4" />{tr("جديد")}</Button>
        {tab !== "service" && Number(form.id) > 0 && <Button variant="outline" className="text-rose-600" disabled={saving} onClick={() => setConfirm("delete")}><Trash2 className="me-2 h-4 w-4" />{tr("حذف")}</Button>}
        <Button className="min-w-28 bg-emerald-600 hover:bg-emerald-700" disabled={saving} onClick={() => void save()}>
          {saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
      </div>
    </section>
  )

  const yes = (value: boolean) => (value ? tr("نعم") : tr("لا"))
  const grid = tab === "service"
    ? <ReportGrid rows={setup.services} exportFileName={tr("خدمات البلدية")} onRowDoubleClick={(row) => guarded(() => select("service", row))} onRowEnter={(row) => guarded(() => select("service", row))}
        columns={[
          { key: "code", label: tr("الرمز"), width: 80 }, { key: "name", label: tr("الخدمة"), width: "*", minWidth: 160 },
          { key: "code_prefix", label: tr("بداية رقم الاشتراك"), width: 130 },
          { key: "kind", label: tr("طريقة الاحتساب"), width: 170, value: (row) => optionName(SERVICE_KIND_OPTIONS, row.kind) },
          { key: "unit", label: tr("الوحدة"), width: 80 }, { key: "billing_months", label: tr("دورة الفوترة (شهر)"), width: 120, type: "number", decimals: 0 },
          { key: "parent_account_name", label: tr("الحساب الأب"), width: 220, value: (row) => [row.parent_account_code, row.parent_account_name].filter(Boolean).join(" - ") },
          { key: "is_active", label: tr("فعّالة"), width: 70, value: (row) => yes(row.is_active) },
        ]} />
    : tab === "category"
      ? <ReportGrid rows={setup.categories} exportFileName={tr("فئات المشتركين")} onRowDoubleClick={(row) => guarded(() => select("category", row))} onRowEnter={(row) => guarded(() => select("category", row))}
          columns={[{ key: "name", label: tr("الفئة"), width: "*" }, { key: "name_en", label: tr("الاسم بالإنجليزية"), width: 200 }, { key: "is_active", label: tr("فعّالة"), width: 70, value: (row) => yes(row.is_active) }]} />
      : tab === "zone"
        ? <ReportGrid rows={setup.zones} exportFileName={tr("المناطق")} onRowDoubleClick={(row) => guarded(() => select("zone", row))} onRowEnter={(row) => guarded(() => select("zone", row))}
            columns={[
              { key: "town", label: tr("البلدة / القرية"), width: 180 }, { key: "neighbourhood", label: tr("الحي"), width: "*", minWidth: 150 },
              { key: "route_code", label: tr("خط القراءة"), width: 110 }, { key: "reservoir", label: tr("الخزان / مصدر التغذية"), width: 170 },
              { key: "is_active", label: tr("فعّالة"), width: 70, value: (row) => yes(row.is_active) },
            ]} />
        : <ReportGrid rows={setup.meter_types} exportFileName={tr("أنواع العدادات")} onRowDoubleClick={(row) => guarded(() => select("meter_type", row))} onRowEnter={(row) => guarded(() => select("meter_type", row))}
            columns={[
              { key: "service_name", label: tr("الخدمة"), width: 120 }, { key: "name", label: tr("النوع"), width: "*", minWidth: 150 },
              { key: "digits", label: tr("الخانات"), width: 80, type: "number", decimals: 0 }, { key: "multiplier", label: tr("معامل التكبير"), width: 110, type: "number" },
              { key: "max_monthly_consumption", label: tr("أعلى استهلاك شهري"), width: 140, type: "number" },
              { key: "is_prepaid", label: tr("دفع مسبق"), width: 90, value: (row) => yes(row.is_prepaid) },
            ]} />

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("إعدادات البلديات")} icon={Landmark} category={tr("البلديات")}
        subtitle={tr("الخدمات وحساباتها، فئات المشتركين، المناطق وخطوط القراءة، وأنواع العدادات")} />
      <MunTabs value={tab} onChange={(key) => guarded(() => select(key, null))} tabs={[
        { key: "service", label: tr("الخدمات"), count: setup.services.length },
        { key: "category", label: tr("فئات المشتركين"), count: setup.categories.length },
        { key: "zone", label: tr("المناطق"), count: setup.zones.length },
        { key: "meter_type", label: tr("أنواع العدادات"), count: setup.meter_types.length },
      ]} />
      <FormErrorMessages error={error || setupError} />
      {notice && !error && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      {editor}
      {grid}
      <ConfirmDialogYesNo useAppDialog visible={confirm === "delete"} message={tr("هل تريد حذف السجل المحدد؟")} busy={saving}
        onConfirm={() => void remove()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "unsaved"} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
        onConfirm={async () => { setConfirm(null); const saved = await save(); const action = pendingRef.current; pendingRef.current = null; if (saved) action?.() }}
        onCancel={() => { setConfirm(null); setDirty(false); const action = pendingRef.current; pendingRef.current = null; action?.() }}
        onBack={() => { setConfirm(null); pendingRef.current = null }} onDismiss={() => { setConfirm(null); pendingRef.current = null }} />
    </div>
  )
}
