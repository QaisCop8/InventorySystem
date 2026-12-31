"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useState } from "react"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"
import { AccountField, api, enterAsTabKeyDown, type Row } from "@/components/fixed-assets/shared"
import { errorText } from "./shared"

const FIELDS: [string, string, string][] = [
  ["fee_account_id", "حساب مصروف العمولات البنكية", "يُختار تلقائياً عند إدخال عمولة، ويمكن تغييره في الحوالة"],
  ["transit_account_id", "حساب حوالات قيد التنفيذ (اختياري)", "للتحويل بين حساباتنا فقط: يبقى المبلغ عليه حتى تأكيد وصوله. إن تُرك فارغاً يُقيَّد التحويل مباشرة بين الحسابين"],
  ["difference_account_id", "حساب فروق العملة", "للتحويل بين حسابين بعملتين مختلفتين حين يختلف سعر البنك عن السعر المسجل"],
]

export default function BankTransferSettings() {
  const { toast } = useToast()
  const updates = useTransactionPermission()("bank_transfer_settings", "update", true)
  const [form, setForm] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  useEffect(() => { api<Row>("/api/bank-transfers/settings").then(setForm).catch((reason) => setError(errorText(reason))) }, [])
  const save = async () => {
    setSaving(true)
    setError("")
    try { setForm(await api<Row>("/api/bank-transfers/settings", { method: "PUT", json: form })); toast({ title: tr("تم حفظ الإعدادات") }) }
    catch (reason) { setError(errorText(reason)) }
    finally { setSaving(false) }
  }
  return <div dir={appDir()} className="flex min-h-full flex-col gap-4 p-3 sm:p-5" onKeyDown={enterAsTabKeyDown}>
    <VoucherListHero title={tr("إعدادات الحوالات")} category={tr("الحوالات البنكية")} />
    <FormErrorMessages error={error || null} />
    {!form ? !error && <Loader2 className="mx-auto mt-10 h-7 w-7 animate-spin text-teal-600" /> : <section className="max-w-2xl space-y-5 rounded-xl border bg-card p-4" data-enter-tab-root="true">
      {FIELDS.map(([key, label, hint]) => <div key={key} className="fa-field space-y-1.5">
        <h3 className="text-sm font-bold">{tr(label)}</h3>
        <AccountField value={form[key]} disabled={!updates} onChange={(value) => setForm((current) => ({ ...current, [key]: value }))} />
        <p className="text-xs text-slate-500">{tr(hint)}</p>
      </div>)}
      {updates && <Button disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{tr("حفظ")}</Button>}
    </section>}
  </div>
}
