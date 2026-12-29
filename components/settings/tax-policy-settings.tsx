"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { BadgePercent, History, Pencil, Play, Plus, Save, Square, Trash2, X } from "lucide-react"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { SearchableSelect } from "@/components/common/searchable-select"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { Button } from "@/components/ui/button"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { localIsoDate } from "@/lib/local-date"
import { useNavigationGuard } from "@/lib/navigation-guard"
import type { TaxClass, TaxPolicy, TaxPolicyRule, TaxPolicyRuleKind } from "@/lib/tax-policy-shared"

// الإعدادات ← سياسة التعامل مع الضريبة: قواعد احتساب ضريبة السندات الجديدة (المنطق والفرض في lib/tax-policy.ts).
// لا تؤثر على ظهور أي سند في التقارير أو البحث أو التنقل.

type PolicyRow = TaxPolicy & { branch_name: string | null; voucher_count: number }
type Named = { id: number; name: string; code?: string }
type Setup = {
  policies: PolicyRow[]; branches: Named[]; groups: Named[]; item_level: boolean; general_rate: number; general_rate_clearing: number
  can_edit: boolean; can_activate: boolean; can_view_log: boolean
}
type LogRow = { id: number; policy_name: string; action: string; old_value: TaxPolicy | null; new_value: TaxPolicy | null; user_name: string; created_at: string }
type Form = Omit<TaxPolicy, "vat_rate" | "vat_rate_clearing" | "require_tax_number_above" | "end_date"> & { vat_rate: string; vat_rate_clearing: string; require_tax_number_above: string; end_date: string }

const SELECT = "h-9 w-full rounded-lg border bg-white px-2 text-sm dark:bg-slate-950"
const CLASSES: [TaxClass, string][] = [[1, "ضريبية"], [2, "معفاه"], [3, "صفرية"]]
const className = (id: unknown) => tr(CLASSES.find(([key]) => key === Number(id))?.[1] || "—")
const ACTIONS: Record<string, string> = { create: "إضافة", update: "تعديل", activate: "تفعيل", deactivate: "إيقاف", delete: "حذف" }

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
  return data as T
}
const errorText = (cause: unknown, fallback: string) => (cause instanceof Error && cause.message ? cause.message : fallback)

const toForm = (policy: TaxPolicy): Form => ({
  ...policy, end_date: policy.end_date || "", vat_rate: String(policy.vat_rate), vat_rate_clearing: policy.vat_rate_clearing == null ? "" : String(policy.vat_rate_clearing),
  require_tax_number_above: policy.require_tax_number_above == null ? "" : String(policy.require_tax_number_above), rules: policy.rules.map((rule) => ({ ...rule })),
})

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className="grid content-start gap-3 rounded-xl border bg-white p-4 dark:bg-slate-950">
    <div><h3 className="!text-base font-bold">{title}</h3>{hint && <p className="mt-1 text-xs leading-5 text-slate-500">{hint}</p>}</div>
    {children}
  </section>
}
const Field = ({ label, children }: { label: string; children: ReactNode }) => <div className="grid min-w-0 content-start gap-1.5"><Label className="font-bold">{label}</Label>{children}</div>
const Check = ({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) =>
  <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-700" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />{label}</label>

function describeChanges(row: LogRow, branches: Named[], accounts: Record<string, string>): string[] {
  const account = (value: unknown) => (value ? accounts[String(value)] || String(value) : "—")
  const rules = (value: TaxPolicyRule[]) => CLASSES.map(([id, label]) => [label, (value || []).filter((rule) => rule.classification === id).length] as const).filter(([, count]) => count).map(([label, count]) => `${tr(label)} ${count}`).join("، ") || "0"
  const labels: [keyof TaxPolicy, string, (value: any) => string][] = [
    ["name", "اسم السياسة", String], ["start_date", "من تاريخ", String], ["end_date", "إلى تاريخ", (value) => value || tr("مفتوحة")],
    ["branch_id", "الفرع", (value) => (value ? branches.find((branch) => branch.id === value)?.name || String(value) : tr("كل الفروع"))],
    ["vat_rate", "نسبة الضريبة", (value) => `${value}%`], ["vat_rate_clearing", "نسبة المقاصة", (value) => (value == null ? "—" : `${value}%`)],
    ["default_classification", "التصنيف الافتراضي", className],
    ["prices_include_vat", "أسعار البيع", (value) => tr(value == null ? "حسب إعداد المستخدم" : value ? "شاملة الضريبة" : "غير شاملة الضريبة")],
    ["vat_rounding", "تقريب الضريبة", (value) => tr(value === "line" ? "كل سطر ثم الجمع" : "مجموع السند")],
    ["sales_tax_account_id", "حساب ضريبة المبيعات", account], ["purchase_tax_account_id", "حساب ضريبة المشتريات", account],
    ["lock_rate", "منع تغيير النسبة", (value) => tr(value ? "نعم" : "لا")], ["apply_to_unclassified", "الأصناف بلا تصنيف", (value) => tr(value ? "نعم" : "لا")],
    ["require_tax_number_clearing", "رقم الملف للمقاصة", (value) => tr(value ? "نعم" : "لا")], ["require_tax_number_above", "رقم الملف فوق مبلغ", (value) => (value == null ? "—" : String(value))],
    ["rules", "قواعد التصنيف", rules], ["note", "ملاحظة", (value) => value || "—"],
  ]
  const before = row.old_value, after = row.new_value
  if (!before || !after) return []
  return labels.filter(([key]) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map(([key, label, show]) => `${tr(label)}: ${show(before[key])} ← ${show(after[key])}`)
}

export function TaxPolicySettings() {
  const { toast } = useToast()
  const [setup, setSetup] = useState<Setup | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<Form | null>(null)
  const [clean, setClean] = useState("")
  const [formKey, setFormKey] = useState(0)
  const [log, setLog] = useState<LogRow[] | null>(null)
  const [accountNames, setAccountNames] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    try { setSetup(await api<Setup>("/api/tax-policy")) } catch (cause) { setError(errorText(cause, tr("تعذر تحميل سياسات الضريبة"))) }
  }, [])
  useEffect(() => { void load() }, [load])

  const dirty = form != null && JSON.stringify(form) !== clean
  const leave = async () => !dirty || (await confirmYesNo(tr("هناك تغييرات غير محفوظة. هل تريد المتابعة بدون حفظ؟")))
  useNavigationGuard(() => dirty, (proceed) => { void leave().then((ok) => { if (ok) { setForm(null); proceed() } }) })

  const open = async (policy: TaxPolicy | null) => {
    if (!setup || !(await leave())) return
    const next = policy ? toForm(policy) : toForm({
      id: 0, name: "", branch_id: null, start_date: localIsoDate(), end_date: null, vat_rate: setup.general_rate, vat_rate_clearing: setup.general_rate_clearing || null, standard_rate: 0,
      apply_to_unclassified: false, default_classification: 1, prices_include_vat: null, vat_rounding: "voucher", sales_tax_account_id: null, purchase_tax_account_id: null,
      lock_rate: false, require_tax_number_clearing: false, require_tax_number_above: null, is_active: false, note: "", rules: [],
    })
    setError(""); setLog(null); setForm(next); setClean(JSON.stringify(next)); setFormKey((value) => value + 1)
  }
  const patch = (values: Partial<Form>) => setForm((current) => (current ? { ...current, ...values } : current))
  const used = Boolean(form?.id && (setup?.policies.find((row) => row.id === form.id)?.voucher_count || 0) > 0)
  const readOnly = !setup?.can_edit

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true); setError("")
    try { await action(); toast({ title: message }); await load(); return true }
    catch (cause) { setError(errorText(cause, tr("تعذر التنفيذ"))); return false }
    finally { setBusy(false) }
  }
  const save = async () => {
    if (!form) return
    if (await run(() => api("/api/tax-policy", { method: "POST", body: JSON.stringify(form) }), tr("تم حفظ السياسة"))) setForm(null)
  }
  const toggle = async (row: PolicyRow) => {
    if (!(await confirmYesNo(row.is_active
      ? tr("إيقاف «{0}»؟ السندات الجديدة تعود إلى الإعدادات العامة، والسندات المحفوظة لا تتغير.", row.name)
      : tr("تفعيل «{0}»؟ تُطبَّق على السندات الجديدة بتاريخ {1} فما بعد، والسندات المحفوظة لا تتغير.", row.name, row.start_date)))) return
    await run(() => api("/api/tax-policy", { method: "PATCH", body: JSON.stringify({ id: row.id, is_active: !row.is_active }) }), row.is_active ? tr("تم إيقاف السياسة") : tr("تم تفعيل السياسة"))
  }
  const remove = async (row: PolicyRow) => {
    if (!(await confirmYesNo(tr("حذف السياسة «{0}»؟", row.name)))) return
    if (await run(() => api(`/api/tax-policy?id=${row.id}`, { method: "DELETE" }), tr("تم حذف السياسة")) && form?.id === row.id) setForm(null)
  }
  const showLog = async () => {
    if (log) { setLog(null); return }
    if (!(await leave())) return
    setForm(null); setError("")
    try {
      const data = await api<{ log: LogRow[]; account_names: Record<string, string> }>("/api/tax-policy?view=log")
      setAccountNames(data.account_names || {}); setLog(data.log)
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل السجل"))) }
  }

  const addRule = (kind: TaxPolicyRuleKind, item: Named) => {
    if (!form || form.rules.some((rule) => rule.kind === kind && rule.ref_id === item.id)) return
    patch({ rules: [...form.rules, { kind, ref_id: item.id, classification: 2, name: item.name, code: item.code || "" }] })
  }
  const changeRule = (target: TaxPolicyRule, classification: TaxClass | null) => form && patch({
    rules: classification == null ? form.rules.filter((rule) => rule !== target) : form.rules.map((rule) => (rule === target ? { ...rule, classification } : rule)),
  })
  const ruleList = (kind: TaxPolicyRuleKind, disabled: boolean) => {
    const rules = form?.rules.filter((rule) => rule.kind === kind) || []
    return rules.length > 0 && <div className="grid max-h-72 gap-1.5 overflow-y-auto">
      {rules.map((rule) => <div key={`${kind}-${rule.ref_id}`} className="flex items-center gap-2 rounded-lg bg-slate-50 p-1.5 dark:bg-slate-900">
        <span className="min-w-0 flex-1 truncate px-1 text-sm font-semibold" title={rule.name}>{rule.name || rule.ref_id}</span>
        <select aria-label={tr("التصنيف الضريبي")} className="h-8 w-28 shrink-0 rounded-md border bg-white px-1 text-sm dark:bg-slate-950" disabled={disabled} value={rule.classification} onChange={(event) => changeRule(rule, Number(event.target.value) as TaxClass)}>
          {CLASSES.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}</select>
        <button type="button" aria-label={tr("حذف")} disabled={disabled} onClick={() => changeRule(rule, null)} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-rose-600 hover:bg-rose-50 disabled:opacity-40"><Trash2 className="h-4 w-4" /></button>
      </div>)}
    </div>
  }
  const groupOptions = useMemo(() => (setup?.groups || []).map((group) => ({ ...group, label: `${group.code ? `${group.code} - ` : ""}${group.name}` })), [setup?.groups])

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("سياسة التعامل مع الضريبة")} icon={BadgePercent} category={tr("الإعدادات")}
        subtitle={tr("كيف تُحتسب ضريبة السندات الجديدة. السندات المحفوظة تبقى كما هي وتظهر في كل التقارير")}
        addLabel={setup?.can_edit ? tr("سياسة جديدة") : undefined} onNew={setup?.can_edit ? () => void open(null) : undefined}
        actions={setup?.can_view_log ? <Button variant="outline" onClick={() => void showLog()}><History className="me-1.5 h-4 w-4" />{log ? tr("إخفاء السجل") : tr("سجل التغييرات")}</Button> : undefined} />
      <FormErrorMessages error={error} />

      {setup && !log && <>
        <div className="rounded-xl border bg-white px-4 py-3 text-sm dark:bg-slate-950">
          {tr("بلا سياسة نشطة تُستعمل الإعدادات العامة: {0}%", setup.general_rate)}{setup.general_rate_clearing ? ` · ${tr("المقاصة {0}%", setup.general_rate_clearing)}` : ""}
          <span className="mx-2 text-slate-300">|</span>
          {setup.item_level ? tr("الضريبة محسوبة حالياً على مستوى الصنف") : tr("الضريبة محسوبة حالياً على مستوى السند")}
        </div>
        {setup.policies.length === 0 ? !form && <p className="rounded-xl border border-dashed p-10 text-center text-sm text-slate-500">{tr("لا توجد سياسات بعد")}</p>
          : <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
            {setup.policies.map((row) => <article key={row.id} className={`grid content-start gap-3 rounded-xl border bg-white p-4 dark:bg-slate-950 ${form?.id === row.id ? "ring-2 ring-emerald-600" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><h3 className="truncate font-bold" title={row.name}>{row.name}</h3>
                  <p className="text-xs text-slate-500">{row.branch_name || tr("كل الفروع")} · <span dir="ltr">{row.start_date}</span> — {row.end_date ? <span dir="ltr">{row.end_date}</span> : tr("مفتوحة")}</p></div>
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${row.is_active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{row.is_active ? tr("نشطة") : tr("غير نشطة")}</span>
              </div>
              <p className="text-sm"><b className="text-lg tabular-nums">{row.vat_rate}%</b>{row.vat_rate_clearing != null && <span className="text-slate-500"> · {tr("المقاصة {0}%", row.vat_rate_clearing)}</span>}
                <span className="text-slate-500"> · {className(row.default_classification)} · {tr("{0} قاعدة", row.rules.length)} · {tr("{0} سند", row.voucher_count)}</span></p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void open(row)}><Pencil className="me-1.5 h-3.5 w-3.5" />{readOnly ? tr("عرض") : tr("تعديل")}</Button>
                {setup.can_activate && <Button size="sm" variant="outline" disabled={busy} onClick={() => void toggle(row)}>{row.is_active ? <><Square className="me-1.5 h-3.5 w-3.5" />{tr("إيقاف")}</> : <><Play className="me-1.5 h-3.5 w-3.5" />{tr("تفعيل")}</>}</Button>}
                {setup.can_edit && !row.is_active && row.voucher_count === 0 && <Button size="sm" variant="outline" className="text-rose-600" disabled={busy} onClick={() => void remove(row)}><Trash2 className="me-1.5 h-3.5 w-3.5" />{tr("حذف")}</Button>}
              </div>
            </article>)}
          </div>}
      </>}

      {setup && form && <div key={formKey} ref={(node) => { if (node && node.dataset.shown !== "1") { node.dataset.shown = "1"; node.scrollIntoView({ block: "start", behavior: "smooth" }) } }} className="grid scroll-mt-3 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{form.id ? form.name || tr("تعديل السياسة") : tr("سياسة جديدة")}</h2>
          <div className="flex gap-2">
            {!readOnly && <Button disabled={busy} onClick={() => void save()}><Save className="me-1.5 h-4 w-4" />{tr("حفظ")}</Button>}
            <Button variant="outline" onClick={() => void leave().then((ok) => { if (ok) setForm(null) })}><X className="me-1.5 h-4 w-4" />{tr("إغلاق")}</Button>
          </div>
        </div>
        {used && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">{tr("السياسة مستعملة في سندات: الفرع والبداية والنسب والتقريب وقواعد الأصناف مقفلة. لتغييرها حدد تاريخ نهاية ثم أضف سياسة جديدة.")}</p>}
        <fieldset disabled={readOnly} className="grid min-w-0 gap-4 lg:grid-cols-2">
          <Section title={tr("السياسة والفترة")}>
            <Field label={`${tr("اسم السياسة")} *`}><Input value={form.name} maxLength={150} onChange={(event) => patch({ name: event.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={tr("الفرع")}><select className={SELECT} disabled={used} value={form.branch_id ?? ""} onChange={(event) => patch({ branch_id: Number(event.target.value) || null })}>
                <option value="">{tr("كل الفروع")}</option>{setup.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></Field>
              <Field label={`${tr("من تاريخ")} *`}><Input type="date" disabled={used} value={form.start_date} onChange={(event) => patch({ start_date: event.target.value })} /></Field>
              <Field label={tr("إلى تاريخ")}><Input type="date" value={form.end_date} onChange={(event) => patch({ end_date: event.target.value })} /></Field>
            </div>
            <Field label={tr("ملاحظة")}><Input value={form.note} maxLength={1000} onChange={(event) => patch({ note: event.target.value })} /></Field>
          </Section>

          <Section title={tr("النسبة والأسعار")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={`${tr("نسبة الضريبة (%)")} *`}><Input type="number" dir="ltr" min={0} max={100} step="0.01" disabled={used} value={form.vat_rate} onChange={(event) => patch({ vat_rate: event.target.value })} /></Field>
              <Field label={tr("نسبة ضريبة المقاصة (%)")}><Input type="number" dir="ltr" min={0} max={100} step="0.01" disabled={used} value={form.vat_rate_clearing} onChange={(event) => patch({ vat_rate_clearing: event.target.value })} /></Field>
              <Field label={tr("أسعار البيع عند الإدخال")}><select className={SELECT} value={form.prices_include_vat == null ? "" : form.prices_include_vat ? "1" : "0"} onChange={(event) => patch({ prices_include_vat: event.target.value === "" ? null : event.target.value === "1" })}>
                <option value="">{tr("حسب إعداد المستخدم")}</option><option value="1">{tr("شاملة الضريبة")}</option><option value="0">{tr("غير شاملة الضريبة")}</option></select></Field>
              <Field label={tr("تقريب الضريبة")}><select className={SELECT} disabled={used} value={form.vat_rounding} onChange={(event) => patch({ vat_rounding: event.target.value === "line" ? "line" : "voucher" })}>
                <option value="voucher">{tr("مجموع السند")}</option><option value="line">{tr("كل سطر ثم الجمع")}</option></select></Field>
            </div>
            <Check label={tr("منع تغيير النسبة في فاتورة المبيعات")} checked={form.lock_rate} onChange={(value) => patch({ lock_rate: value })} />
            <p className="text-xs leading-5 text-slate-500">{tr("الكاشير والمطعم والمحروقات يأخذون النسبة والحساب فقط، وأسعارهم تبقى حسب إعداداتهم.")}</p>
          </Section>

          <Section title={tr("تصنيف المبيعات")} hint={tr("التصنيف يُملأ في السند الجديد عند اختيار العميل، ويمكن تغييره قبل الحفظ.")}>
            <Field label={tr("التصنيف الافتراضي")}><select className={SELECT} value={form.default_classification} onChange={(event) => patch({ default_classification: Number(event.target.value) as TaxClass })}>
              {CLASSES.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}</select></Field>
            <Field label={tr("عملاء بتصنيف خاص")}>
              {!readOnly && <AutoCompleteAccount key={`customer-${form.rules.length}`} label="" value="" valueMode="id" onValueChange={() => undefined} requiredTypeValues={[2]} searchAllowedTypeValues={[2]} showCostCenterButton={false}
                className="w-full" placeholder={tr("ابحث عن العميل لإضافته")} onAccountSelect={(account) => { if (account) addRule("customer", { id: Number(account.id), name: account.name, code: account.code }) }} />}
            </Field>
            {ruleList("customer", false)}
          </Section>

          <Section title={tr("مجموعات الأصناف")} hint={setup.item_level
            ? tr("تشمل المجموعات الفرعية. ضريبية تعني نسبة السياسة، ومعفاه وصفرية تعني بلا ضريبة.")
            : tr("تعمل فقط عند تفعيل «الضريبة على مستوى الصنف» في إعدادات النظام، وهي غير مفعّلة الآن.")}>
            {!readOnly && !used && <SearchableSelect value="" options={groupOptions} optionLabel="label" optionValue="id" placeholder={tr("أضف مجموعة")} searchPlaceholder={tr("بحث...")} emptyText={tr("لا توجد نتائج")}
              onChange={(id) => { const group = setup.groups.find((row) => row.id === Number(id)); if (group) addRule("item_group", group) }} />}
            {ruleList("item_group", used)}
            <Check label={tr("الأصناف بلا تصنيف ضريبي تأخذ نسبة السياسة")} disabled={used} checked={form.apply_to_unclassified} onChange={(value) => patch({ apply_to_unclassified: value })} />
          </Section>

          <Section title={tr("حسابات الضريبة")} hint={tr("الفارغ يأخذ الحساب الافتراضي من إعدادات النظام.")}>
            <Field label={tr("حساب ضريبة المبيعات")}><AutoCompleteAccount label="" value={form.sales_tax_account_id ? String(form.sales_tax_account_id) : ""} valueMode="id" disabled={readOnly} showCostCenterButton={false} showClearButton className="w-full"
              onValueChange={() => undefined} onAccountSelect={(account) => patch({ sales_tax_account_id: account ? Number(account.id) : null })} /></Field>
            <Field label={tr("حساب ضريبة المشتريات")}><AutoCompleteAccount label="" value={form.purchase_tax_account_id ? String(form.purchase_tax_account_id) : ""} valueMode="id" disabled={readOnly} showCostCenterButton={false} showClearButton className="w-full"
              onValueChange={() => undefined} onAccountSelect={(account) => patch({ purchase_tax_account_id: account ? Number(account.id) : null })} /></Field>
          </Section>

          <Section title={tr("رقم الملف الضريبي للعميل")} hint={tr("يُمنع حفظ فاتورة المبيعات إن لم يكن الرقم معرّفاً في بطاقة العميل. لا يشمل الكاشير والمطعم.")}>
            <Check label={tr("إجباري في فواتير المقاصة")} checked={form.require_tax_number_clearing} onChange={(value) => patch({ require_tax_number_clearing: value })} />
            <Field label={tr("إجباري للفواتير التي تزيد عن (بالعملة الأساسية)")}><Input type="number" dir="ltr" min={0} step="0.01" value={form.require_tax_number_above} onChange={(event) => patch({ require_tax_number_above: event.target.value })} /></Field>
          </Section>
        </fieldset>
      </div>}

      {log && <section className="overflow-hidden rounded-xl border bg-white dark:bg-slate-950">
        {log.length === 0 ? <p className="p-10 text-center text-sm text-slate-500">{tr("لا توجد تغييرات بعد")}</p> : <ul className="divide-y">
          {log.map((row) => <li key={row.id} className="grid gap-1 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><b>{tr(ACTIONS[row.action] || row.action)}</b><span>{row.policy_name}</span>
              <span className="text-xs text-slate-500">{row.user_name || "—"} · <span dir="ltr">{new Date(row.created_at).toLocaleString("en-GB")}</span></span></div>
            {row.action === "update" && describeChanges(row, setup?.branches || [], accountNames).map((line) => <p key={line} className="text-xs text-slate-600 dark:text-slate-300">{line}</p>)}
          </li>)}
        </ul>}
      </section>}
    </div>
  )
}
