"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { HandCoins, RefreshCw, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { errorText, Field, hosGet, hosPost, INPUT_CLASS, matches, MiniTable, money, Notice, type Row } from "@/components/hospitals/hos-shared"

// أجور الأطباء (lib/hospital-doctor-fees.ts): لكل طبيب حسابه، نصيبه من الكشفية (نسبة و/أو مبلغ لكل كشفية جديدة)، ونسبة الخدمات
// الافتراضية مع نسبة/مبلغ خاص لخدمة معيّنة. عند الفوترة يُرحَّل قيد: مدين مصروف أجور الأطباء / دائن حساب الطبيب.
// نسبة المختبر/الأشعة تخص طبيب المختبر/الأشعة الذي يُدخل النتيجة (الطبيب المربوط بمستخدمه في تعريف الأطباء).
type Setup = { account_id: string; consult_percent: string; consult_amount: string; service_percent: string; lab_percent: string; radiology_percent: string }
type Kind = "service" | "lab" | "radiology"
const KINDS: { kind: Kind; label: string; item: string; percentKey: keyof Setup }[] = [
  { kind: "service", label: "الخدمات", item: "الخدمة", percentKey: "service_percent" },
  { kind: "lab", label: "فحوص المختبر", item: "الفحص", percentKey: "lab_percent" },
  { kind: "radiology", label: "صور الأشعة", item: "الصورة", percentKey: "radiology_percent" },
]
type Rule = { percent: string; amount: string }
const txt = (value: unknown) => (value == null || value === "" || Number(value) === 0 ? "" : String(Number(value)))
const txtKeepZero = (value: unknown) => (value == null || value === "" ? "" : String(Number(value)))

export function HosDoctorFees() {
  const [doctors, setDoctors] = useState<Row[]>([])
  const [expense, setExpense] = useState("")
  const [expenseSaved, setExpenseSaved] = useState("")
  const [doctorId, setDoctorId] = useState<number | null>(null)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [kind, setKind] = useState<Kind>("service")
  const [rules, setRules] = useState<Record<Kind, Row[]>>({ service: [], lab: [], radiology: [] })
  const [ruleEdits, setRuleEdits] = useState<Record<string, Rule>>({})
  const [dirty, setDirty] = useState(false)
  const [search, setSearch] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [pending, setPending] = useState<(() => void) | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await hosGet<{ settings: Row; doctors: Row[] }>("view=doctor-fees")
      setDoctors(res.doctors); setExpense(res.settings.expense_account_id ? String(res.settings.expense_account_id) : ""); setExpenseSaved(res.settings.expense_account_id ? String(res.settings.expense_account_id) : "")
      setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [])
  useEffect(() => { void load() }, [load])

  const loadRules = async (id: number) => {
    const [service, lab, radiology] = await Promise.all((["service", "lab", "radiology"] as Kind[]).map((k) => hosGet<{ rows: Row[] }>(`view=doctor-fee-rules&doctor_id=${id}&kind=${k}`).then((r) => r.rows)))
    setRules({ service, lab, radiology })
  }
  const pick = async (doctor: Row) => {
    setNotice(""); setError(""); setDirty(false); setRuleEdits({})
    setDoctorId(Number(doctor.id))
    setSetup({ account_id: doctor.account_id ? String(doctor.account_id) : "", consult_percent: txt(doctor.consult_percent), consult_amount: txt(doctor.consult_amount), service_percent: txt(doctor.service_percent),
      lab_percent: txt(doctor.lab_percent), radiology_percent: txt(doctor.radiology_percent) })
    try { await loadRules(Number(doctor.id)) } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }
  const guarded = (action: () => void) => { if (dirty) setPending(() => action); else action() }
  useNavigationGuard(() => dirty, (continueNavigation) => setPending(() => continueNavigation))

  const patch = (values: Partial<Setup>) => { setSetup((current) => (current ? { ...current, ...values } : current)); setDirty(true) }
  const ruleKey = (r: Row) => `${kind}:${r.item_id}`
  const ruleValue = (r: Row): Rule => ruleEdits[ruleKey(r)] ?? { percent: txtKeepZero(r.percent), amount: txtKeepZero(r.amount) }
  const setRule = (r: Row, values: Partial<Rule>) => { setRuleEdits((all) => ({ ...all, [ruleKey(r)]: { ...ruleValue(r), ...values } })); setDirty(true) }

  const save = async (): Promise<boolean> => {
    setError(""); setNotice("")
    setBusy(true)
    try {
      if (expense !== expenseSaved) { await hosPost({ action: "doctor_fee_settings", expense_account_id: expense || null }); setExpenseSaved(expense) }
      if (doctorId && setup) {
        await hosPost({ action: "doctor_fee_setup", doctor_id: doctorId, ...setup, rules: Object.entries(ruleEdits).map(([key, rule]) => {
          const [k, item_id] = key.split(":") as [Kind, string]
          return { kind: k, item_id, ...rule, name: rules[k].find((r) => String(r.item_id) === item_id)?.name }
        }) })
        setRuleEdits({})
        await loadRules(doctorId)
      }
      setDirty(false); setNotice(tr("تم الحفظ"))
      await load()
      return true
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))); return false } finally { setBusy(false) }
  }

  const doctor = doctors.find((d) => Number(d.id) === doctorId)
  const kindInfo = KINDS.find((k) => k.kind === kind)!
  const visibleRules = useMemo(() => rules[kind].filter((r) => !search || matches(`${r.code || ""} ${r.name} ${r.group_name || ""}`, search)), [rules, kind, search])
  const consultExample = doctor ? Number(doctor.consultation_fee) * (Number(setup?.consult_percent) || 0) / 100 + (Number(setup?.consult_amount) || 0) : 0

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <HandCoins className="h-5 w-5 text-teal-600" /><b>{tr("أجور الأطباء")}</b>
        <span className="ms-3 text-sm text-slate-500">{tr("حساب مصروف أجور الأطباء")}</span>
        <div className="w-72">
          <AutoCompleteAccount label="" value={expense} valueMode="id" onValueChange={() => undefined} showCostCenterButton={false} className="w-full"
            onAccountSelect={(account) => { setExpense(account ? String(account.id) : ""); setDirty(true) }} placeholder={tr("ابحث عن الحساب")} />
        </div>
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} onClick={() => guarded(() => void load())}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => void save()}><Save className="me-1.5 h-4 w-4" />{tr("حفظ")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />
      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div className="rounded-xl border bg-white p-2 dark:bg-slate-950">
          <MiniTable rows={doctors} rowKey={(r) => r.id} selectedKey={doctorId ?? undefined} onSelect={(r) => guarded(() => void pick(r))} maxHeight="calc(100dvh - 12rem)" empty={tr("عرّف الأطباء أولاً")}
            rowClass={(r) => (r.is_active ? "" : "opacity-50")}
            columns={[
              { label: tr("الطبيب"), className: "w-full whitespace-normal", render: (r) => <span><b>{r.name}</b><span className="block text-xs text-slate-500">{r.account_name ? `${r.account_code} — ${r.account_name}` : tr("بلا حساب")}</span></span> },
              { label: tr("الكشفية"), className: "w-24 text-end tabular-nums", render: (r) => [Number(r.consult_percent) ? `${Number(r.consult_percent)}%` : "", Number(r.consult_amount) ? money(r.consult_amount) : ""].filter(Boolean).join(" + ") || "—" },
              { label: tr("الخدمات"), className: "w-20 text-end tabular-nums", render: (r) => `${Number(r.service_percent) ? `${Number(r.service_percent)}%` : "—"}${Number(r.rules) ? ` +${r.rules}` : ""}` },
              { label: tr("مختبر/أشعة"), className: "w-24 text-end tabular-nums", render: (r) => [Number(r.lab_percent) ? `${Number(r.lab_percent)}%` : "—", Number(r.radiology_percent) ? `${Number(r.radiology_percent)}%` : "—"].join(" / ") },
            ]} />
        </div>
        {!doctor || !setup ? (
          <div className="grid place-items-center rounded-xl border border-dashed bg-white p-10 text-center text-slate-500 dark:bg-slate-950">{tr("اختر الطبيب لتحديد حسابه ونسبته من الكشفية والخدمات")}</div>
        ) : (
          <div className="flex min-h-0 flex-col gap-2">
            <div className="grid gap-3 rounded-xl border bg-white p-3 sm:grid-cols-2 xl:grid-cols-4 dark:bg-slate-950">
              <div className="sm:col-span-2 xl:col-span-4"><b>{doctor.name}</b>{doctor.specialty_name ? <span className="ms-2 text-sm text-slate-500">{doctor.specialty_name}</span> : null}</div>
              <div className="sm:col-span-2 xl:col-span-4">
                <Field label={tr("حساب الطبيب (تُقيَّد له الأجور)")}>
                  <AutoCompleteAccount label="" value={setup.account_id} valueMode="id" onValueChange={() => undefined} showCostCenterButton={false} className="w-full"
                    onAccountSelect={(account) => patch({ account_id: account ? String(account.id) : "" })} placeholder={tr("ابحث عن الحساب")} />
                </Field>
              </div>
              <Field label={tr("نسبة الطبيب من الكشفية %")}><input type="number" min={0} max={100} step="0.5" dir="ltr" className={cn(INPUT_CLASS, "text-end")} value={setup.consult_percent} onChange={(e) => patch({ consult_percent: e.target.value })} /></Field>
              <Field label={tr("مبلغ ثابت لكل كشفية")}><input type="number" min={0} step="0.5" dir="ltr" className={cn(INPUT_CLASS, "text-end")} value={setup.consult_amount} onChange={(e) => patch({ consult_amount: e.target.value })} /></Field>
              <Field label={tr("نسبة الطبيب من الخدمات %")}><input type="number" min={0} max={100} step="0.5" dir="ltr" className={cn(INPUT_CLASS, "text-end")} value={setup.service_percent} onChange={(e) => patch({ service_percent: e.target.value })} /></Field>
              <Field label={tr("نسبة طبيب المختبر من الفحوص %")}><input type="number" min={0} max={100} step="0.5" dir="ltr" className={cn(INPUT_CLASS, "text-end")} value={setup.lab_percent} onChange={(e) => patch({ lab_percent: e.target.value })} /></Field>
              <Field label={tr("نسبة طبيب الأشعة من الصور %")}><input type="number" min={0} max={100} step="0.5" dir="ltr" className={cn(INPUT_CLASS, "text-end")} value={setup.radiology_percent} onChange={(e) => patch({ radiology_percent: e.target.value })} /></Field>
              <div className={cn("sm:col-span-2 self-end rounded-lg px-3 py-2 text-xs", doctor.user_id ? "bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-300" : "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200")}>
                {doctor.user_id ? tr("أجر المختبر/الأشعة يُحسب لهذا الطبيب على النتائج التي يدخلها بمستخدمه.") : tr("لاستحقاق أجر المختبر/الأشعة اربط الطبيب بمستخدمه في تعريف الأطباء — الأجر للطبيب الذي يُدخل النتيجة.")}
              </div>
              <div className="self-end rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-800 dark:bg-teal-950/40 dark:text-teal-200">
                {tr("كشفية بـ {0} ⇐ للطبيب {1}", money(doctor.consultation_fee), money(consultExample))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 text-sm dark:bg-slate-950">
              <b>{tr("نسبة خاصة لبند معيّن")}</b>
              <div className="flex rounded-lg border p-0.5">
                {KINDS.map((k) => <button key={k.kind} type="button" onClick={() => setKind(k.kind)} className={cn("rounded-md px-3 py-1", kind === k.kind ? "bg-teal-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>{tr(k.label)}</button>)}
              </div>
              <input className={cn(INPUT_CLASS, "w-56")} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث")} />
              <span className="text-xs text-slate-500">{kind === "service" ? tr("الفارغ = نسبة الخدمات العامة للطبيب. المبلغ يُضرب بالكمية.") : tr("الفارغ = النسبة العامة للطبيب.")}</span>
            </div>
            <MiniTable rows={visibleRules} rowKey={(r) => r.item_id} maxHeight="calc(100dvh - 26rem)" empty={tr("لا بنود")}
              columns={[
                { label: tr("الرمز"), className: "w-20", render: (r) => r.code || "" },
                { label: tr(kindInfo.item), className: "w-full whitespace-normal", render: (r) => <span><b>{r.name}</b> <span className="text-xs text-slate-500">{r.group_name || ""}</span></span> },
                { label: tr("السعر"), className: "w-24 text-end tabular-nums", render: (r) => money(r.price) },
                { label: tr("النسبة %"), className: "w-28", render: (r) => <input type="number" min={0} max={100} step="0.5" dir="ltr" placeholder={String(setup[kindInfo.percentKey] || "0")} value={ruleValue(r).percent} onChange={(e) => setRule(r, { percent: e.target.value })} className={cn(INPUT_CLASS, "h-8 w-24 text-end", ruleEdits[ruleKey(r)] && "border-amber-400 bg-amber-50 dark:bg-amber-950/40")} /> },
                { label: tr("أو مبلغ"), className: "w-28", render: (r) => <input type="number" min={0} step="0.5" dir="ltr" value={ruleValue(r).amount} onChange={(e) => setRule(r, { amount: e.target.value })} className={cn(INPUT_CLASS, "h-8 w-24 text-end", ruleEdits[ruleKey(r)] && "border-amber-400 bg-amber-50 dark:bg-amber-950/40")} /> },
              ]} />
          </div>
        )}
      </div>
      <p className="text-xs text-slate-500">{tr("عند فوترة التسجيل يُرحَّل قيد آلي: مدين حساب مصروف أجور الأطباء / دائن حساب الطبيب. أساس النسبة = قيمة البند قبل خصم الفاتورة، والمبلغ الثابت للكشفية الجديدة فقط (لا يُحسب على المراجعة).")} {tr("أجر المختبر/الأشعة يُرحَّل بقيد مستقل حين يكون البند مفوتراً وله نتيجة معتمدة.")}</p>
      <ConfirmDialogYesNo useAppDialog visible={!!pending} busy={busy} title={tr("التحقق من التغييرات")} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
        confirmLabel={tr("حفظ")} cancelLabel={tr("عدم الحفظ")} backLabel={tr("رجوع")}
        onConfirm={async () => { const next = pending; if (await save()) { setPending(null); next?.() } }}
        onCancel={() => { const next = pending; setPending(null); setDirty(false); setRuleEdits({}); setExpense(expenseSaved); next?.() }}
        onBack={() => setPending(null)} onDismiss={() => setPending(null)} />
    </div>
  )
}
