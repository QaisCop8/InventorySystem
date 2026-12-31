"use client"

import { tr, appDir } from "@/lib/i18n"
import { useMemo, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Loader2 } from "lucide-react"
import { DISPOSAL_TYPES } from "@/lib/fixed-assets/constants"
import { DEPRECIATION_METHODS } from "@/lib/fixed-assets/depreciation"
import { AccountField, api, day, Field, money, n, NumberField, recordOptions, FormSelect, today, toOptions, transactionLabel, type Lookups, type Row } from "./shared"

export type AssetAction = "addition" | "revaluation" | "impairment" | "adjust" | "transfer" | "suspend" | "resume" | "dispose" | "impairment_reversal" | "construction" | "undo"

export const ACTION_LABELS: Record<AssetAction, string> = {
  addition: tr("إضافة رأسمالية"),
  revaluation: tr("إعادة تقييم"),
  impairment: tr("انخفاض قيمة"),
  adjust: tr("تعديل سياسة الإهلاك"),
  transfer: tr("نقل الأصل"),
  suspend: tr("إيقاف الإهلاك"),
  resume: tr("استئناف الإهلاك"),
  dispose: tr("استبعاد / بيع"),
  impairment_reversal: tr("عكس انخفاض قيمة"),
  construction: tr("تكلفة مشروع"),
  undo: tr("تراجع عن آخر عملية"),
}

const DESCRIPTIONS: Record<AssetAction, string> = {
  addition: "تكلفة رأسمالية تُضاف إلى تكلفة الأصل ويُعاد توزيعها على العمر المتبقي. القيد: مدين حساب الأصل / دائن الحساب المختار.",
  revaluation: "تعديل القيمة الدفترية إلى القيمة العادلة. الزيادة تعكس أولاً خسارة سابقة على الأصل ثم تذهب للفائض، والنقص يُخصم أولاً من فائض سابق ثم يُسجَّل خسارة.",
  impairment: "تُخصم أولاً من فائض تقييم سابق لنفس الأصل إن وُجد، والباقي خسارة. الطرف الدائن: الإهلاك المتراكم.",
  adjust: "تغيير مستقبلي للعمر الإنتاجي أو القيمة المتبقية أو الطريقة — لا يغيّر الإهلاك المعتمد سابقاً.",
  transfer: "نقل الأصل بين الفروع أو المواقع أو الأقسام أو مراكز التكلفة أو العهدة. يُحفظ سجل النقل بشكل دائم.",
  suspend: "يتوقف احتساب الإهلاك حتى استئنافه ويُحفظ العمر المتبقي. انتبه: المعيار الدولي IAS 16 لا يوقف الإهلاك لمجرد عدم استخدام الأصل مؤقتاً — راجع محاسبك.",
  resume: "يُستأنف الإهلاك من تاريخ الاستئناف على العمر المتبقي المحفوظ.",
  dispose: "إخراج الأصل من الدفاتر. يجب اعتماد الإهلاك حتى الشهر السابق لتاريخ الاستبعاد أولاً.",
  impairment_reversal: "عند زوال سبب الانخفاض: تعود القيمة بما لا يتجاوز ما كانت ستكون عليه لولا الانخفاض. القيد: مدين الإهلاك المتراكم / دائن خسارة الانخفاض.",
  construction: "دفعة على أصل لم يكتمل. القيد: مدين مشاريع قيد الإنشاء / دائن الحساب المختار، وتُقفل إلى حساب الأصل عند التفعيل.",
  undo: "يُنشأ قيد عكسي ويعود الأصل وجدول إهلاكه إلى ما قبل العملية. تبقى العملية وعكسها ظاهرتين في سجل الحركات.",
}

export function AssetActionDialog({ action, asset, lookups, onClose, onDone }: {
  action: AssetAction | null; asset: Row | null; lookups: Lookups; onClose: () => void; onDone: (message: string) => void
}) {
  const [form, setForm] = useState<Row>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const open = Boolean(action && asset)
  const set = (patch: Row) => setForm(current => ({ ...current, ...patch }))
  const nbv = n(asset?.net_book_value)

  const category = lookups.categories.find(row => Number(row.id) === Number(asset?.category_id))

  const resetFor = (next: AssetAction) => ({
    date: today(),
    post_journal: true,
    useful_life_months: asset?.books?.[0]?.useful_life_months ?? asset?.useful_life_months,
    residual_value: asset?.books?.[0]?.residual_value ?? asset?.residual_value,
    depreciation_method: asset?.books?.[0]?.depreciation_method ?? asset?.depreciation_method,
    declining_rate: asset?.books?.[0]?.declining_rate ?? "",
    to_branch_id: asset?.branch_id, to_location_id: asset?.location_id, to_department_id: asset?.department_id,
    to_cost_center_id: asset?.cost_center_id, to_custodian_id: asset?.custodian_employee_id,
    disposal_type: "SALE", disposal_scope: "FULL", depreciate_to_date: true, tax_account_id: category?.sales_tax_account_id ?? null,
    transaction_id: asset?.undo?.id,
    new_value: next === "revaluation" ? nbv : "",
  })

  const [lastKey, setLastKey] = useState("")
  const key = `${action}:${asset?.id}`
  if (open && key !== lastKey) {
    setLastKey(key)
    setForm(resetFor(action!))
    setError("")
  }

  const submit = async () => {
    if (!action || !asset) return
    setSaving(true)
    setError("")
    try {
      const done = await api<Row>(`/api/fixed-assets/${asset.id}/actions`, { method: "POST", json: { ...form, action } })
      onDone(done.result?.warning ? tr(done.result.warning) : tr("تم تنفيذ {0} على {1}", ACTION_LABELS[action], asset.asset_no))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر تنفيذ العملية"))
    } finally {
      setSaving(false)
    }
  }

  // تقدير قبل إهلاك أيام شهر الاستبعاد؛ المبلغ النهائي يحسبه الخادم
  const share = form.disposal_scope === "PARTIAL" && n(asset?.book_cost) ? Math.min(1, n(form.disposed_cost) / n(asset?.book_cost)) : 1
  const gainLoss = action === "dispose" ? n(form.disposal_type === "SALE" ? form.sale_amount : 0) - nbv * share : 0
  const branchChanged = action === "transfer" && Number(form.to_branch_id) !== Number(asset?.branch_id) && Boolean(asset?.books?.length)

  return <Dialog open={open} onOpenChange={next => { if (!next && !saving) onClose() }}>
    <DialogContent dir={appDir()} className="txn-labels max-h-[90dvh] w-[94vw] max-w-2xl overflow-y-auto" onInteractOutside={event => event.preventDefault()}>
      <DialogHeader>
        <DialogTitle>{action ? ACTION_LABELS[action] : ""} — {asset?.asset_no} {asset?.name}</DialogTitle>
        <DialogDescription className="leading-6">{action ? tr(DESCRIPTIONS[action]) : ""}</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center text-xs dark:bg-slate-800/60">
        <div><p className="text-slate-500">{tr("التكلفة")}</p><b dir="ltr">{money(asset?.book_cost)}</b></div>
        <div><p className="text-slate-500">{tr("الإهلاك المتراكم")}</p><b dir="ltr">{money(asset?.accumulated_depreciation)}</b></div>
        <div><p className="text-slate-500">{tr("القيمة الدفترية")}</p><b dir="ltr" className="text-teal-700">{money(nbv)}</b></div>
      </div>
      {error && <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="grid gap-4 sm:grid-cols-2" data-enter-tab-root="true">
        <Field label={tr("التاريخ")} htmlFor="fa-action-date" required><Input id="fa-action-date" type="date" value={form.date ?? ""} onChange={event => set({ date: event.target.value })} /></Field>

        {action === "addition" && <>
          <Field label={tr("المبلغ")} htmlFor="fa-action-amount" required><NumberField id="fa-action-amount" value={form.amount} min={0} onChange={value => set({ amount: value })} /></Field>
          <Field label={tr("تمديد العمر (أشهر)")} htmlFor="fa-action-extend"><NumberField id="fa-action-extend" value={form.extend_life_months} min={0} step="1" onChange={value => set({ extend_life_months: value })} /></Field>
          <Field label={tr("الحساب الدائن")} htmlFor="fa-action-credit" required={form.post_journal} hint={tr("المورد أو الصندوق أو حساب وسيط")}><AccountField value={form.credit_account_id} clearable={false} onChange={value => set({ credit_account_id: value })} /></Field>
          <Field label={tr("البيان")} htmlFor="fa-action-desc" className="sm:col-span-2"><Input id="fa-action-desc" value={form.description ?? ""} onChange={event => set({ description: event.target.value })} /></Field>
          <label className="flex items-center justify-between rounded-xl border px-3 py-2 text-sm sm:col-span-2"><span>{tr("إنشاء قيد محاسبي")}</span><Switch checked={form.post_journal !== false} onCheckedChange={value => set({ post_journal: value })} /></label>
        </>}

        {action === "revaluation" && <>
          <Field label={tr("القيمة العادلة الجديدة")} htmlFor="fa-action-new" required hint={tr("الفرق: {0}", money(n(form.new_value) - nbv))}><NumberField id="fa-action-new" value={form.new_value} min={0} onChange={value => set({ new_value: value })} /></Field>
          <Field label={tr("حساب بديل (اختياري)")} htmlFor="fa-action-account" hint={tr("افتراضياً: فائض إعادة التقييم أو خسارة الانخفاض من التصنيف")}><AccountField value={form.account_id} onChange={value => set({ account_id: value })} /></Field>
        </>}

        {action === "impairment" && <>
          <Field label={tr("مبلغ الانخفاض")} htmlFor="fa-action-imp" required><NumberField id="fa-action-imp" value={form.amount} min={0} onChange={value => set({ amount: value })} /></Field>
          {n(asset?.valuation?.surplus) > 0 && <p className="self-end pb-2 text-xs text-slate-600">{tr("فائض التقييم القائم للأصل: {0}", money(asset?.valuation?.surplus))}</p>}
          <Field label={tr("حساب الخسارة (اختياري)")} htmlFor="fa-action-imp-account" className="sm:col-span-2"><AccountField value={form.account_id} onChange={value => set({ account_id: value })} /></Field>
        </>}

        {action === "impairment_reversal" && <>
          <Field label={tr("المبلغ")} htmlFor="fa-action-impr" required hint={tr("أقصى مبلغ يمكن عكسه: {0}", money(asset?.valuation?.loss))}><NumberField id="fa-action-impr" value={form.amount} min={0} onChange={value => set({ amount: value })} /></Field>
          <Field label={tr("حساب الخسارة (اختياري)")} htmlFor="fa-action-impr-account" className="sm:col-span-2"><AccountField value={form.account_id} onChange={value => set({ account_id: value })} /></Field>
        </>}

        {action === "construction" && <>
          <Field label={tr("المبلغ")} htmlFor="fa-action-wip" required><NumberField id="fa-action-wip" value={form.amount} min={0} onChange={value => set({ amount: value })} /></Field>
          <Field label={tr("الحساب الدائن")} htmlFor="fa-action-wip-credit" required hint={tr("المورد أو الصندوق أو حساب وسيط")}><AccountField value={form.credit_account_id} clearable={false} onChange={value => set({ credit_account_id: value })} /></Field>
          <Field label={tr("البيان")} htmlFor="fa-action-wip-desc"><Input id="fa-action-wip-desc" value={form.description ?? ""} onChange={event => set({ description: event.target.value })} /></Field>
          {!category?.wip_account_id && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800 sm:col-span-2">{tr("عرّف حساب «مشاريع قيد الإنشاء» في التصنيف أولاً.")}</p>}
        </>}

        {action === "undo" && <p className="self-end pb-2 text-sm">{tr("العملية: ")}<b>{transactionLabel(asset?.undo?.transaction_type)}</b> {asset?.undo?.transaction_no} · {day(asset?.undo?.transaction_date)}</p>}

        {action === "adjust" && <>
          <Field label={tr("طريقة الإهلاك")} htmlFor="fa-action-method"><FormSelect id="fa-action-method" value={form.depreciation_method} options={recordOptions(DEPRECIATION_METHODS)} onChange={value => set({ depreciation_method: value })} /></Field>
          <Field label={tr("العمر الإنتاجي الكلي (أشهر)")} htmlFor="fa-action-life" hint={n(form.useful_life_months) ? tr("{0} سنة", (n(form.useful_life_months) / 12).toFixed(1)) : undefined}><NumberField id="fa-action-life" value={form.useful_life_months} min={1} step="1" onChange={value => set({ useful_life_months: value })} /></Field>
          <Field label={tr("القيمة المتبقية")} htmlFor="fa-action-residual"><NumberField id="fa-action-residual" value={form.residual_value} min={0} onChange={value => set({ residual_value: value })} /></Field>
          {form.depreciation_method === "DECLINING_BALANCE" && <Field label={tr("نسبة القسط المتناقص السنوية %")} htmlFor="fa-action-rate" hint={tr("فارغ = ضعف القسط الثابت")}><NumberField id="fa-action-rate" value={form.declining_rate} min={0} onChange={value => set({ declining_rate: value })} /></Field>}
        </>}

        {action === "transfer" && <>
          <Field label={tr("الفرع")} htmlFor="fa-action-branch"><FormSelect id="fa-action-branch" value={form.to_branch_id} options={toOptions(lookups.branches)} onChange={value => set({ to_branch_id: value })} /></Field>
          <Field label={tr("الموقع")} htmlFor="fa-action-location"><FormSelect id="fa-action-location" value={form.to_location_id} options={toOptions(lookups.locations)} clearable onChange={value => set({ to_location_id: value })} /></Field>
          <Field label={tr("القسم")} htmlFor="fa-action-dept"><FormSelect id="fa-action-dept" value={form.to_department_id} options={toOptions(lookups.departments)} clearable onChange={value => set({ to_department_id: value })} /></Field>
          <Field label={tr("مركز التكلفة")} htmlFor="fa-action-cc"><FormSelect id="fa-action-cc" value={form.to_cost_center_id} options={toOptions(lookups.costCenters)} clearable onChange={value => set({ to_cost_center_id: value })} /></Field>
          <Field label={tr("المسؤول / العهدة")} htmlFor="fa-action-custodian"><FormSelect id="fa-action-custodian" value={form.to_custodian_id} options={toOptions(lookups.employees)} clearable onChange={value => set({ to_custodian_id: value })} /></Field>
          {branchChanged && <p className={`rounded-xl p-3 text-xs sm:col-span-2 ${category?.interbranch_account_id ? "bg-slate-50 text-slate-700" : "bg-amber-50 text-amber-800"}`}>{category?.interbranch_account_id
            ? tr("سيُنشأ قيدان ينقلان التكلفة والإهلاك المتراكم بين الفرعين عبر حساب جاري الفروع.")
            : tr("حساب «جاري الفروع» غير معرف في التصنيف: سيُنقل الأصل بلا قيد، فلا تتطابق أرصدة كل فرع مع الأستاذ العام.")}</p>}
        </>}

        {action === "dispose" && <>
          <Field label={tr("نوع الاستبعاد")} htmlFor="fa-action-dtype"><FormSelect id="fa-action-dtype" value={form.disposal_type} options={recordOptions(DISPOSAL_TYPES)} onChange={value => set({ disposal_type: value })} /></Field>
          <Field label={tr("المستبعد")} htmlFor="fa-action-scope"><FormSelect id="fa-action-scope" value={form.disposal_scope} options={[{ value: "FULL", label: tr("الأصل كاملاً") }, { value: "PARTIAL", label: tr("جزء من الأصل") }]} onChange={value => set({ disposal_scope: value })} /></Field>
          {form.disposal_scope === "PARTIAL" && <Field label={tr("تكلفة الجزء المستبعد")} htmlFor="fa-action-part" required hint={n(form.disposed_cost) ? tr("{0}% من الأصل", (share * 100).toFixed(1)) : tr("من تكلفة الأصل {0}", money(asset?.book_cost))}><NumberField id="fa-action-part" value={form.disposed_cost} min={0} onChange={value => set({ disposed_cost: value })} /></Field>}
          {form.disposal_type === "SALE" && <>
            <Field label={tr("قيمة البيع قبل الضريبة")} htmlFor="fa-action-sale" required><NumberField id="fa-action-sale" value={form.sale_amount} min={0} onChange={value => set({ sale_amount: value })} /></Field>
            <Field label={tr("حساب المتحصلات")} htmlFor="fa-action-proceeds" required hint={tr("الصندوق أو البنك أو حساب العميل")}><AccountField value={form.proceeds_account_id} clearable={false} onChange={value => set({ proceeds_account_id: value })} /></Field>
            <Field label={tr("ضريبة البيع")} htmlFor="fa-action-tax"><NumberField id="fa-action-tax" value={form.tax_amount} min={0} onChange={value => set({ tax_amount: value })} /></Field>
            {n(form.tax_amount) > 0 && <Field label={tr("حساب ضريبة المبيعات")} htmlFor="fa-action-tax-account" required><AccountField value={form.tax_account_id} onChange={value => set({ tax_account_id: value })} /></Field>}
          </>}
          <label className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm sm:col-span-2"><span>{tr("احتساب إهلاك شهر الاستبعاد حتى تاريخه")}</span><Switch checked={form.depreciate_to_date !== false} onCheckedChange={value => set({ depreciate_to_date: value })} /></label>
          <div className={`rounded-xl p-3 text-sm font-bold sm:col-span-2 ${gainLoss >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
            {gainLoss >= 0 ? tr("ربح") : tr("خسارة")}{tr(" الاستبعاد المتوقع: ")}<span dir="ltr">{money(Math.abs(gainLoss))}</span>
          </div>
        </>}

        <Field label={tr("السبب / ملاحظات")} htmlFor="fa-action-reason" className="sm:col-span-2"><Textarea id="fa-action-reason" rows={2} value={form.reason ?? ""} onChange={event => set({ reason: event.target.value })} /></Field>
      </div>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onClose} disabled={saving}>{tr("إلغاء")}</Button>
        <Button onClick={() => void submit()} disabled={saving} className={action === "dispose" || action === "undo" ? "bg-rose-600 hover:bg-rose-700" : "bg-teal-600 hover:bg-teal-700"}>
          {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{tr("تنفيذ")}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
