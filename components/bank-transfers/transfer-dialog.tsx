"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useRef, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { Check, CheckCheck, Loader2, Undo2, XCircle } from "lucide-react"
import { CHARGE_BEARERS, TRANSFER_KINDS } from "@/lib/bank-transfers/constants"
import { formatIban } from "@/lib/iban"
import { AccountField, api, Field, FormSelect, money, n, NumberField, recordOptions, today, type Row } from "@/components/fixed-assets/shared"
import { bankAccountOptions, errorText, isPrintable, kindName, openJournal, printTransfers, TransferStatusBadge, type TransferLookups } from "./shared"

const OTHER = "other" // حساب غير بنكي (صندوق) في التحويل بين حساباتنا

const blank = (kind: string): Row => ({
  kind, transfer_date: today(), bank_account_id: null, own_account_id: null, target_bank_account_id: null, party_account_id: null, beneficiary_id: null, beneficiary_name: "",
  bank_name: "", bank_branch: "", account_no: "", iban: "", swift_code: "", country: "", address: "", correspondent_bank: "", currency_id: null, rate: "", amount: "",
  received_rate: "", received_amount: "", fee_amount: "", fee_account_id: null, charge_bearer: "SHA", purpose: "", bank_ref: "", note: "", save_beneficiary: true,
})
const KEYS = Object.keys(blank("OUT"))
const snapshot = (form: Row) => JSON.stringify(KEYS.map((key) => String(form[key] ?? "")))
const fromRecord = (record: Row): Row => ({
  ...Object.fromEntries(KEYS.map((key) => [key, record[key] ?? blank("OUT")[key]])),
  bank_account_id: record.bank_account_id ?? OTHER, target_bank_account_id: record.kind === "INTERNAL" ? record.target_bank_account_id ?? OTHER : null,
  iban: formatIban(record.iban), fee_amount: n(record.fee_amount) || "", save_beneficiary: false,
})

type Step = "confirm" | "return"
type Props = {
  open: boolean; transferId: number | null; newKind: string; ids: number[]; lookups: TransferLookups
  onClose: () => void; onChanged: (message: string) => void; onNavigate: (id: number | null) => void
}

export function TransferDialog({ open, transferId, newKind, ids, lookups, onClose, onChanged, onNavigate }: Props) {
  const can = useTransactionPermission()
  const [record, setRecord] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>(blank("OUT"))
  const baseline = useRef(snapshot(blank("OUT")))
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [pending, setPending] = useState<(() => void) | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmUndo, setConfirmUndo] = useState(false)
  const [step, setStep] = useState<{ type: Step; date: string; bank_ref: string; received_amount: string; fee_amount: string; reason: string } | null>(null)

  const status = record?.status ?? "DRAFT"
  const draft = status === "DRAFT"
  const saves = can("bank_transfer", record ? "update" : "create", true)
  const adds = can("bank_transfer", "create", true)
  const posts = can("bank_transfer", "post", true) && can("journal", "create", true) && can("journal", "post", true)
  const editable = draft && saves
  const set = (patch: Row) => setForm((current) => ({ ...current, ...patch }))
  const dirty = () => snapshot(form) !== baseline.current
  const guard = (next: () => void) => { if (open && editable && dirty()) setPending(() => next); else next() }
  useNavigationGuard(() => Boolean(open && editable && dirty()), (next) => guard(next))

  const show = (data: Row) => { const next = fromRecord(data); setRecord(data); setForm(next); baseline.current = snapshot(next) }
  // حوالة حُفظت الآن من هذه النافذة: بياناتها معروضة، وإعادة تحميلها قد تُظهر حالة ما قبل الاعتماد
  const justSaved = useRef<number | null>(null)
  useEffect(() => {
    if (!open) return
    if (transferId && justSaved.current === transferId) { justSaved.current = null; return }
    justSaved.current = null
    setError("")
    setStep(null)
    if (!transferId) {
      // حساب بنك واحد معرّف: يُختار مباشرة
      const only = lookups.bankAccounts.length === 1 ? lookups.bankAccounts[0] : null
      const fresh = { ...blank(newKind), fee_account_id: lookups.settings.fee_account_id, bank_account_id: only ? Number(only.id) : null, currency_id: Number(only?.currency_id) || lookups.baseCurrencyId }
      setRecord(null)
      setForm(fresh)
      baseline.current = snapshot(fresh)
      return
    }
    let active = true
    setLoading(true)
    api<Row>(`/api/bank-transfers/${transferId}`).then((data) => { if (active) show(data) }).catch((reason) => { if (active) setError(errorText(reason)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [open, transferId, newKind])

  const internal = form.kind === "INTERNAL"
  const outgoing = form.kind === "OUT"
  const bankOf = (id: unknown) => lookups.bankAccounts.find((row) => Number(row.id) === Number(id))
  const currencyName = (id: unknown) => lookups.currencies.find((row) => Number(row.id) === Number(id))?.name ?? ""
  const foreign = Number(form.currency_id) > 0 && Number(form.currency_id) !== Number(lookups.baseCurrencyId)
  const sourceCurrency = Number(bankOf(form.bank_account_id)?.currency_id ?? record?.own_currency_id) || null
  const targetCurrency = Number(bankOf(form.target_bank_account_id)?.currency_id ?? record?.received_currency_id) || null
  const exchanges = internal && Boolean(sourceCurrency && targetCurrency) && sourceCurrency !== targetCurrency
  const banks = bankAccountOptions(lookups.bankAccounts)
  const banksAndCash = [...banks, { value: OTHER, label: tr("حساب آخر (صندوق)") }]
  const beneficiaries = lookups.beneficiaries.filter((row) => (Number(row.status) === 1 || Number(row.id) === Number(form.beneficiary_id))
    && (!form.party_account_id || !row.account_id || Number(row.account_id) === Number(form.party_account_id)))

  const pickBank = (value: any) => {
    const currency = Number(bankOf(value)?.currency_id) || null
    set({ bank_account_id: value, ...(value === OTHER ? {} : { own_account_id: null }), ...(currency && currency !== Number(form.currency_id) ? { currency_id: currency, rate: "" } : {}) })
  }
  const pickBeneficiary = (value: any) => {
    const row = lookups.beneficiaries.find((item) => Number(item.id) === Number(value))
    if (!row) { set({ beneficiary_id: null }); return }
    set({
      beneficiary_id: Number(row.id), beneficiary_name: row.name, party_account_id: form.party_account_id || (row.account_id ? Number(row.account_id) : null), bank_name: row.bank_name ?? "", bank_branch: row.bank_branch ?? "",
      account_no: row.account_no ?? "", iban: formatIban(row.iban), swift_code: row.swift_code ?? "", country: row.country ?? "", address: row.address ?? "", correspondent_bank: row.correspondent_bank ?? "",
    })
  }
  const pickParty = (value: number | null) => {
    // مستفيد واحد محفوظ لهذا الحساب: تُعبأ بياناته البنكية
    const own = value ? lookups.beneficiaries.filter((row) => Number(row.account_id) === value && Number(row.status) === 1) : []
    const chosen = lookups.beneficiaries.find((row) => Number(row.id) === Number(form.beneficiary_id))
    set({ party_account_id: value, ...(chosen?.account_id && Number(chosen.account_id) !== value ? { beneficiary_id: null } : {}) })
    if (outgoing && own.length === 1 && !form.beneficiary_name && !form.iban) {
      const row = own[0]
      set({ beneficiary_id: Number(row.id), beneficiary_name: row.name, bank_name: row.bank_name ?? "", bank_branch: row.bank_branch ?? "", account_no: row.account_no ?? "", iban: formatIban(row.iban), swift_code: row.swift_code ?? "", country: row.country ?? "", address: row.address ?? "", correspondent_bank: row.correspondent_bank ?? "" })
    }
  }

  const save = async (approve = false) => {
    // زر الحفظ مفعّل دائماً: الحقول الناقصة تظهر في Messages
    const missing = [
      !form.bank_account_id || (form.bank_account_id === OTHER && !form.own_account_id) ? tr(internal ? "اختر الحساب المحوَّل منه" : "اختر حسابنا البنكي") : "",
      internal ? (!form.target_bank_account_id || (form.target_bank_account_id === OTHER && !form.party_account_id) ? tr("اختر الحساب المحوَّل إليه") : "") : !form.party_account_id ? tr("اختر حساب الطرف الآخر") : "",
      !(n(form.amount) > 0) ? tr("مبلغ الحوالة يجب أن يكون أكبر من صفر") : "",
    ].filter(Boolean)
    if (missing.length) { setError(missing.join("\n")); return }
    setSaving(true)
    setError("")
    try {
      const json = { ...form, id: record?.id ?? null, bank_account_id: form.bank_account_id === OTHER ? null : form.bank_account_id, target_bank_account_id: form.target_bank_account_id === OTHER ? null : form.target_bank_account_id }
      const saved = await api<Row>("/api/bank-transfers", { method: "POST", json })
      show(saved)
      if (Number(saved.id) !== transferId) { justSaved.current = Number(saved.id); onNavigate(Number(saved.id)) }
      if (approve) show(await api<Row>(`/api/bank-transfers/${saved.id}`, { method: "POST", json: { action: "approve" } }))
      onChanged(approve ? tr("تم اعتماد الحوالة") : tr("تم حفظ الحوالة"))
    } catch (reason) {
      setError(errorText(reason))
      if (approve) onChanged("")
    } finally {
      setSaving(false)
    }
  }

  const act = async (json: Row, message: string) => {
    if (!record) return
    setSaving(true)
    setError("")
    try {
      show(await api<Row>(`/api/bank-transfers/${record.id}`, { method: "POST", json }))
      setStep(null)
      onChanged(message)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setConfirmDelete(false)
    if (!record) return
    setSaving(true)
    try {
      await api(`/api/bank-transfers/${record.id}`, { method: "DELETE" })
      onChanged(tr("تم حذف الحوالة"))
      onClose()
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setSaving(false)
    }
  }

  const index = record ? ids.indexOf(Number(record.id)) : -1
  const go = (target: number) => { const id = ids[target]; if (id) guard(() => onNavigate(id)) }
  const undoText = status === "RETURNED" ? tr("التراجع عن الارتجاع") : status === "DONE" && (record?.kind === "OUT" || record?.transit_account_id) ? tr("التراجع عن تأكيد الوصول") : tr("التراجع عن الاعتماد")
  const openStep = (type: Step) => { setError(""); setStep({ type, date: today() < record!.transfer_date ? record!.transfer_date : today(), bank_ref: record!.bank_ref ?? "", received_amount: String(record!.received_amount ?? ""), fee_amount: "", reason: "" }) }
  const asksReceived = Boolean(record?.transit_account_id) && Number(record?.received_currency_id) !== Number(record?.currency_id)
  const journals = [[record?.journal_id, record?.journal_code, tr("قيد الاعتماد")], [record?.confirm_journal_id, record?.confirm_journal_code, tr("قيد الوصول")], [record?.return_journal_id, record?.return_journal_code, tr("قيد الارتجاع")]].filter(([id]) => id)
  const disabled = !editable
  const input = (key: string, label: string, options: { required?: boolean; ltr?: boolean; hint?: string; className?: string; max?: number } = {}) =>
    <Field label={label} htmlFor={`bt-${key}`} required={options.required} hint={options.hint} className={options.className}>
      <Input id={`bt-${key}`} dir={options.ltr ? "ltr" : undefined} className={options.ltr ? "text-start" : undefined} maxLength={options.max ?? 150} value={form[key] ?? ""} disabled={disabled} onChange={(event) => set({ [key]: event.target.value })} />
    </Field>
  const group = "grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3"

  return <>
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) guard(onClose) }}>
      <DialogContent dir={appDir()} className="flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-[1000px] flex-col gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
        <UniversalToolbar
          currentRecord={index + 1} totalRecords={ids.length} isNewRecord={!record} isSaving={saving} isFirstRecord={index <= 0} isLastRecord={index < 0 || index >= ids.length - 1}
          canSave={!saving && draft} canDelete={Boolean(record && draft)} canPrint={Boolean(record && isPrintable(record))}
          onFirst={() => go(0)} onPrevious={() => go(index - 1)} onNext={() => go(index + 1)} onLast={() => go(ids.length - 1)}
          onNew={adds ? () => guard(() => onNavigate(null)) : undefined} onSave={saves ? () => void save() : undefined} onDelete={can("bank_transfer", "delete", true) ? () => setConfirmDelete(true) : undefined}
          onPrint={record && isPrintable(record) ? () => void printTransfers([record], lookups.bankAccounts, "request") : undefined}
        />
        <div className="border-b px-3 py-2.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-base font-black">{record ? `${kindName(record.kind)} — ${record.transfer_no}` : tr("حوالة جديدة")}</DialogTitle>
              <DialogDescription className="truncate text-xs">{draft ? tr("تُحفظ كمسودة، والقيد يُنشأ عند الاعتماد") : record?.branch_name}</DialogDescription>
            </div>
            <TransferStatusBadge status={status} />
            {posts && editable && <Button size="sm" disabled={saving} onClick={() => void save(true)}><Check className="me-1.5 h-4 w-4" />{tr("حفظ واعتماد")}</Button>}
            {posts && status === "SENT" && <Button size="sm" disabled={saving} onClick={() => openStep("confirm")}><CheckCheck className="me-1.5 h-4 w-4" />{tr("وصل المبلغ")}</Button>}
            {posts && record?.kind !== "IN" && ["SENT", "DONE"].includes(status) && <Button size="sm" variant="outline" className="border-rose-200 text-rose-700" disabled={saving} onClick={() => openStep("return")}><XCircle className="me-1.5 h-4 w-4" />{tr("ارتجعت")}</Button>}
            {posts && !draft && <Button size="sm" variant="outline" disabled={saving} onClick={() => setConfirmUndo(true)}><Undo2 className="me-1.5 h-4 w-4" />{undoText}</Button>}
          </div>
          {record && !draft && <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
            {journals.map(([id, code, label]) => <span key={String(label)}><span className="text-slate-500">{label} </span><button type="button" dir="ltr" className="font-bold underline underline-offset-2" onClick={() => openJournal(id)}>{code}</button></span>)}
            {record.confirm_date && record.kind !== "IN" && <span><span className="text-slate-500">{tr("تاريخ الوصول")} </span><b dir="ltr">{record.confirm_date}</b></span>}
            {record.return_date && <span><span className="text-slate-500">{tr("تاريخ الارتجاع")} </span><b dir="ltr">{record.return_date}</b> {record.return_reason}</span>}
          </div>}
        </div>

        <div className="@container min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-5 sm:py-4" data-enter-tab-root="true">
          <FormErrorMessages error={error ? error.split("\n") : null} />
          {draft && record?.similar && <Alert className="mb-3 border-amber-200 bg-amber-50 text-amber-800"><AlertDescription>{tr("يوجد حوالة رقم {0} بتاريخ {1} لنفس الطرف وبنفس المبلغ. تأكد أنها ليست مكررة.", record.similar.transfer_no, record.similar.transfer_date)}</AlertDescription></Alert>}
          {loading ? <div className="grid h-64 place-items-center"><Loader2 className="h-7 w-7 animate-spin text-teal-600" /></div> : <div className="space-y-5">
            <div className={group}>
              <Field label={tr("نوع الحوالة")} htmlFor="bt-kind" required><FormSelect id="bt-kind" value={form.kind} options={recordOptions(TRANSFER_KINDS)} disabled={disabled}
                onChange={(value) => { if (value && value !== form.kind) set({ kind: value, party_account_id: null, target_bank_account_id: null, beneficiary_id: null, ...(value !== "INTERNAL" && form.bank_account_id === OTHER ? { bank_account_id: null, own_account_id: null } : {}) }) }} /></Field>
              <Field label={tr("تاريخ الحوالة")} htmlFor="bt-date" required><Input id="bt-date" type="date" value={form.transfer_date} disabled={disabled} onChange={(event) => set({ transfer_date: event.target.value })} /></Field>
              {input("bank_ref", tr("رقم المرجع في البنك"), { ltr: true, max: 50, hint: tr("يساعد في مطابقة الحوالة مع كشف البنك") })}
              <Field label={internal ? tr("من حساب") : outgoing ? tr("من حسابنا البنكي") : tr("إلى حسابنا البنكي")} htmlFor="bt-own" required>
                <FormSelect id="bt-own" value={form.bank_account_id} options={internal ? banksAndCash : banks} disabled={disabled} onChange={pickBank} />
                {internal && form.bank_account_id === OTHER && <AccountField value={form.own_account_id} disabled={disabled} onChange={(value) => set({ own_account_id: value })} />}
              </Field>
              {internal ? <Field label={tr("إلى حساب")} htmlFor="bt-target" required>
                <FormSelect id="bt-target" value={form.target_bank_account_id} options={banksAndCash} disabled={disabled} onChange={(value) => set({ target_bank_account_id: value, party_account_id: null, received_rate: "", received_amount: "" })} />
                {form.target_bank_account_id === OTHER && <AccountField value={form.party_account_id} disabled={disabled} onChange={(value) => set({ party_account_id: value })} />}
              </Field> : <Field label={outgoing ? tr("إلى حساب (مورد، عميل، موظف…)") : tr("من حساب (عميل، مورد…)")} required><AccountField value={form.party_account_id} disabled={disabled} onChange={pickParty} /></Field>}
            </div>

            <div className={group}>
              <Field label={tr("المبلغ")} htmlFor="bt-amount" required><NumberField id="bt-amount" value={form.amount} min={0} disabled={disabled} onChange={(value) => set({ amount: value })} /></Field>
              {internal ? sourceCurrency && <Field label={tr("العملة")} htmlFor="bt-cur-name"><Input id="bt-cur-name" value={currencyName(sourceCurrency)} disabled readOnly /></Field>
                : <Field label={tr("العملة")} htmlFor="bt-currency" required><FormSelect id="bt-currency" value={form.currency_id} options={lookups.currencies.map((row) => ({ value: Number(row.id), label: row.name }))} disabled={disabled} onChange={(value) => set({ currency_id: value, rate: "" })} /></Field>}
              {foreign && <Field label={tr("سعر الصرف")} htmlFor="bt-rate" hint={tr("فارغ = سعر يوم الحوالة")}><NumberField id="bt-rate" value={form.rate} min={0} disabled={disabled} onChange={(value) => set({ rate: value })} /></Field>}
              {exchanges && <Field label={tr("المبلغ الواصل ({0})", currencyName(targetCurrency))} htmlFor="bt-received" hint={tr("فارغ = يُحسب من أسعار الصرف")}><NumberField id="bt-received" value={form.received_amount} min={0} disabled={disabled} onChange={(value) => set({ received_amount: value })} /></Field>}
              {outgoing && <Field label={tr("من يدفع العمولات")} htmlFor="bt-bearer"><FormSelect id="bt-bearer" value={form.charge_bearer} options={recordOptions(CHARGE_BEARERS)} disabled={disabled} onChange={(value) => set({ charge_bearer: value, ...(value === "BEN" ? { fee_amount: "" } : {}) })} /></Field>}
              {(!outgoing || form.charge_bearer !== "BEN") && <>
                <Field label={tr("عمولة البنك علينا")} htmlFor="bt-fee" hint={sourceCurrency ? tr("بعملة حسابنا: {0}", currencyName(sourceCurrency)) : undefined}><NumberField id="bt-fee" value={form.fee_amount} min={0} disabled={disabled} onChange={(value) => set({ fee_amount: value })} /></Field>
                {n(form.fee_amount) > 0 && <Field label={tr("حساب مصروف العمولات")} required><AccountField value={form.fee_account_id} disabled={disabled} onChange={(value) => set({ fee_account_id: value })} /></Field>}
              </>}
            </div>

            {!internal && <section className="space-y-3 rounded-xl border p-3 sm:p-4">
              <h3 className="text-sm font-black">{outgoing ? tr("بيانات المستفيد البنكية") : tr("بيانات المرسل")}</h3>
              <div className={group}>
                {outgoing && <Field label={tr("مستفيد محفوظ")} htmlFor="bt-ben"><FormSelect id="bt-ben" value={form.beneficiary_id} clearable placeholder={tr("بدون")} options={beneficiaries.map((row) => ({ value: Number(row.id), label: [row.name, row.bank_name].filter(Boolean).join(" — ") }))} disabled={disabled} onChange={pickBeneficiary} /></Field>}
                {input("beneficiary_name", outgoing ? tr("اسم المستفيد كما في البنك") : tr("اسم المرسل"))}
                {input("bank_name", tr("البنك"))}
                {outgoing && <>
                  {input("bank_branch", tr("فرع البنك"))}
                  {input("iban", tr("رقم الآيبان"), { ltr: true, max: 42 })}
                  {input("account_no", tr("رقم الحساب"), { ltr: true, max: 50 })}
                  {input("swift_code", tr("رمز السويفت"), { ltr: true, max: 11 })}
                  {input("country", tr("الدولة"), { max: 80 })}
                  {input("address", tr("العنوان"), { max: 250 })}
                  {input("correspondent_bank", tr("البنك الوسيط"), { max: 250, hint: tr("للحوالات الدولية إن طلبه البنك") })}
                </>}
              </div>
              {outgoing && editable && !form.beneficiary_id && <label className="flex items-center gap-2 text-sm"><Checkbox checked={Boolean(form.save_beneficiary)} onCheckedChange={(value) => set({ save_beneficiary: value === true })} />{tr("حفظ المستفيد للحوالات القادمة")}</label>}
            </section>}

            <div className="grid gap-3">
              {input("purpose", tr("الغرض من الحوالة"), { max: 250 })}
              <Field label={tr("ملاحظات")} htmlFor="bt-note"><Textarea id="bt-note" rows={2} value={form.note ?? ""} disabled={disabled} onChange={(event) => set({ note: event.target.value })} /></Field>
            </div>
          </div>}
        </div>
      </DialogContent>
    </Dialog>

    <Dialog open={step !== null} onOpenChange={(next) => { if (!next && !saving) setStep(null) }}>
      <DialogContent dir={appDir()} className="w-[94vw] max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
        {step && <>
          <DialogHeader><DialogTitle>{step.type === "confirm" ? tr("تأكيد وصول المبلغ") : tr("ارتجاع الحوالة")}</DialogTitle>
            <DialogDescription>{step.type === "return" ? tr("يُنشأ قيد عكسي يعيد المبلغ إلى حسابنا بتاريخ الارتجاع") : record?.transit_account_id ? tr("يُنشأ قيد ينقل المبلغ من حوالات قيد التنفيذ إلى الحساب المحوَّل إليه") : tr("الحوالة تصبح مكتملة، بلا قيد جديد")}</DialogDescription></DialogHeader>
          <FormErrorMessages error={error || null} />
          <div className="grid gap-3 sm:grid-cols-2" data-enter-tab-root="true">
            <Field label={step.type === "confirm" ? tr("تاريخ الوصول") : tr("تاريخ الارتجاع")} htmlFor="bt-step-date" required><Input id="bt-step-date" type="date" value={step.date} onChange={(event) => setStep({ ...step, date: event.target.value })} /></Field>
            {step.type === "confirm" ? <>
              <Field label={tr("رقم المرجع في البنك")} htmlFor="bt-step-ref"><Input id="bt-step-ref" dir="ltr" className="text-start" maxLength={50} value={step.bank_ref} onChange={(event) => setStep({ ...step, bank_ref: event.target.value })} /></Field>
              {asksReceived && <Field label={tr("المبلغ الواصل ({0})", record?.received_currency_name ?? "")} htmlFor="bt-step-received"><NumberField id="bt-step-received" min={0} value={step.received_amount} onChange={(value) => setStep({ ...step, received_amount: value })} /></Field>}
            </> : <>
              <Field label={tr("عمولة الارتجاع علينا")} htmlFor="bt-step-fee"><NumberField id="bt-step-fee" min={0} value={step.fee_amount} onChange={(value) => setStep({ ...step, fee_amount: value })} /></Field>
              <Field label={tr("السبب")} htmlFor="bt-step-reason" className="sm:col-span-2"><Input id="bt-step-reason" maxLength={250} value={step.reason} onChange={(event) => setStep({ ...step, reason: event.target.value })} /></Field>
            </>}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" disabled={saving} onClick={() => setStep(null)}>{tr("إلغاء")}</Button>
            <Button disabled={saving} onClick={() => void act({ action: step.type, date: step.date, bank_ref: step.bank_ref, received_amount: step.received_amount, fee_amount: step.fee_amount, reason: step.reason }, step.type === "confirm" ? tr("تم تأكيد وصول المبلغ") : tr("تم تسجيل ارتجاع الحوالة"))}>
              {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{step.type === "confirm" ? tr("تأكيد الوصول") : tr("تسجيل الارتجاع")}</Button>
          </DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
    <ConfirmDialogYesNo useAppDialog visible={confirmDelete} message={tr("حذف الحوالة رقم {0}؟", record?.transfer_no ?? "")} onConfirm={() => void remove()} onCancel={() => setConfirmDelete(false)} />
    <ConfirmDialogYesNo useAppDialog visible={confirmUndo} message={tr("{0}؟ يُلغى قيد هذه الخطوة إن وُجد.", undoText)} onConfirm={() => { setConfirmUndo(false); void act({ action: "undo" }, tr("تم التراجع")) }} onCancel={() => setConfirmUndo(false)} />
    <ConfirmDialogYesNo useAppDialog visible={pending !== null} message={tr("لديك تغييرات غير محفوظة. هل تريد المتابعة دون حفظ؟")} onConfirm={() => { const next = pending; setPending(null); baseline.current = snapshot(form); next?.() }} onCancel={() => setPending(null)} />
  </>
}
