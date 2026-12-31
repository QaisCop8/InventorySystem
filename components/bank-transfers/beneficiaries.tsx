"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Alert, AlertDescription } from "@/components/ui/alert"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { useToast } from "@/hooks/use-toast"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { Loader2, Trash2 } from "lucide-react"
import { formatIban } from "@/lib/iban"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { AccountField, api, DataTable, enterAsTabKeyDown, Field, FormSelect, type Row } from "@/components/fixed-assets/shared"
import { errorText } from "./shared"

const blank = (): Row => ({ name: "", account_id: null, bank_name: "", bank_branch: "", iban: "", account_no: "", swift_code: "", country: "", address: "", correspondent_bank: "", note: "", status: 1 })

export default function BankTransferBeneficiaries() {
  const { toast } = useToast()
  const can = useTransactionPermission()
  const adds = can("bank_transfer_beneficiary", "create", true)
  const edits = can("bank_transfer_beneficiary", "update", true)
  const deletes = can("bank_transfer_beneficiary", "delete", true)
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [form, setForm] = useState<Row | null>(null)
  const [original, setOriginal] = useState("")
  const [formError, setFormError] = useState("")
  const [saving, setSaving] = useState(false)
  const [remove, setRemove] = useState<Row | null>(null)
  const [pending, setPending] = useState<(() => void) | null>(null)

  const load = useCallback(async () => {
    setError("")
    try { setRows(await api<Row[]>("/api/bank-transfers/beneficiaries")) }
    catch (reason) { setError(errorText(reason)) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const dirty = () => form !== null && JSON.stringify(form) !== original
  const guard = (next: () => void) => { if (dirty()) setPending(() => next); else next() }
  useNavigationGuard(dirty, (next) => guard(next))
  const edit = (row: Row) => { const next = { ...row, iban: formatIban(row.iban) }; setFormError(""); setForm(next); setOriginal(JSON.stringify(next)) }
  const set = (patch: Row) => setForm((current) => ({ ...current, ...patch }))

  const shown = useMemo(() => {
    const term = normalizeArabicSearch(search)
    const code = search.replace(/\s+/g, "").toUpperCase()
    return term ? rows.filter((row) => normalizeArabicSearch([row.name, row.bank_name, row.account_name, row.account_code].filter(Boolean).join(" ")).includes(term) || `${row.iban ?? ""} ${row.account_no ?? ""}`.includes(code)) : rows
  }, [rows, search])

  const save = async () => {
    if (!form) return
    setSaving(true)
    setFormError("")
    try {
      await api("/api/bank-transfers/beneficiaries", { method: form.id ? "PUT" : "POST", json: form })
      setForm(null)
      toast({ title: tr("تم حفظ المستفيد") })
      void load()
    } catch (reason) {
      setFormError(errorText(reason))
    } finally {
      setSaving(false)
    }
  }
  const doRemove = async () => {
    const row = remove
    setRemove(null)
    if (!row) return
    try { await api(`/api/bank-transfers/beneficiaries?id=${row.id}`, { method: "DELETE" }); toast({ title: tr("تم حذف المستفيد") }); void load() }
    catch (reason) { setError(errorText(reason)) }
  }
  const input = (key: string, label: string, max: number, ltr = false, required = false) => <Field label={label} htmlFor={`btb-${key}`} required={required}>
    <Input id={`btb-${key}`} dir={ltr ? "ltr" : undefined} className={ltr ? "text-start" : undefined} maxLength={max} value={form?.[key] ?? ""} onChange={(event) => set({ [key]: event.target.value })} />
  </Field>

  return <div dir={appDir()} className="flex min-h-full flex-col gap-4 p-3 sm:p-5" onKeyDown={enterAsTabKeyDown}>
    <VoucherListHero title={tr("مستفيدو الحوالات")} category={tr("الحوالات البنكية")} addLabel={tr("مستفيد جديد")} onNew={adds ? () => edit(blank()) : undefined} />
    {error && <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
    <section className="rounded-xl border bg-card p-3 sm:p-4">
      <Input className="mb-3 max-w-md" aria-label={tr("بحث")} value={search} placeholder={tr("الاسم أو البنك أو الآيبان")} onChange={(event) => setSearch(event.target.value)} />
      <DataTable rows={shown} footer={false} onRowClick={edits ? edit : undefined} empty={loading ? tr("جاري التحميل…") : tr("لا يوجد مستفيدون. يمكن حفظهم أيضاً من شاشة الحوالة.")} columns={[
        { key: "name", label: tr("المستفيد") },
        { key: "account_name", label: tr("الحساب"), render: (row) => row.account_id ? `${row.account_code} — ${row.account_name}` : "" },
        { key: "bank_name", label: tr("البنك") },
        { key: "iban", label: tr("رقم الآيبان"), render: (row) => <span dir="ltr">{formatIban(row.iban)}</span> },
        { key: "account_no", label: tr("رقم الحساب") },
        { key: "swift_code", label: tr("رمز السويفت") },
        { key: "transfers_count", label: tr("الحوالات") },
        { key: "status", label: tr("الحالة"), render: (row) => Number(row.status) === 1 ? tr("فعّال") : tr("موقوف") },
        ...(deletes ? [{ key: "delete", label: "", render: (row: Row) => <Button size="icon" variant="ghost" aria-label={tr("حذف")} className="h-7 w-7 text-rose-600" onClick={(event) => { event.stopPropagation(); setRemove(row) }}><Trash2 className="h-4 w-4" /></Button> }] : []),
      ]} />
    </section>
    <Dialog open={form !== null} onOpenChange={(next) => { if (!next && !saving) guard(() => setForm(null)) }}>
      <DialogContent dir={appDir()} className="max-h-[90dvh] w-[94vw] max-w-3xl overflow-y-auto" onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader><DialogTitle>{form?.id ? tr("تعديل المستفيد") : tr("مستفيد جديد")}</DialogTitle><DialogDescription>{tr("الحوالات السابقة تحتفظ ببياناتها عند التعديل أو الحذف")}</DialogDescription></DialogHeader>
        <FormErrorMessages error={formError || null} />
        {form && <div className="grid gap-3 sm:grid-cols-2" data-enter-tab-root="true">
          {input("name", tr("اسم المستفيد كما في البنك"), 150, false, true)}
          <Field label={tr("حسابه عندنا (مورد، عميل، موظف…)")}><AccountField value={form.account_id} onChange={(value) => set({ account_id: value })} /></Field>
          {input("bank_name", tr("البنك"), 150)}
          {input("bank_branch", tr("فرع البنك"), 150)}
          {input("iban", tr("رقم الآيبان"), 42, true)}
          {input("account_no", tr("رقم الحساب"), 50, true)}
          {input("swift_code", tr("رمز السويفت"), 11, true)}
          {input("country", tr("الدولة"), 80)}
          {input("address", tr("العنوان"), 250)}
          {input("correspondent_bank", tr("البنك الوسيط"), 250)}
          {input("note", tr("ملاحظات"), 250)}
          <Field label={tr("الحالة")} htmlFor="btb-status"><FormSelect id="btb-status" value={Number(form.status ?? 1)} options={[{ label: tr("فعّال"), value: 1 }, { label: tr("موقوف"), value: 2 }]} onChange={(value) => set({ status: value })} /></Field>
        </div>}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={saving} onClick={() => guard(() => setForm(null))}>{tr("إلغاء")}</Button>
          <Button disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{tr("حفظ")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialogYesNo useAppDialog visible={remove !== null} message={tr("حذف المستفيد {0}؟", remove?.name ?? "")} onConfirm={() => void doRemove()} onCancel={() => setRemove(null)} />
    <ConfirmDialogYesNo useAppDialog visible={pending !== null} message={tr("لديك تغييرات غير محفوظة. هل تريد المتابعة دون حفظ؟")} onConfirm={() => { const next = pending; setPending(null); setForm(null); next?.() }} onCancel={() => setPending(null)} />
  </div>
}
