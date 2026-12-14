"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useRef, useState } from "react"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Loader2, Save, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { useNavigationGuard } from "@/lib/navigation-guard"

// إعدادات الكمبيالات: حسابا أوراق القبض/الدفع (اختياريان — بدونهما تعمل كطريقة الشامل بلا قيد إصدار)، الصندوق الافتراضي للتسديد.
type Settings = { receivable_account_id: string; payable_account_id: string; default_cash_account_id: string; due_alert_days: string }
const toForm = (value: any): Settings => ({
  receivable_account_id: value?.receivable_account_id ? String(value.receivable_account_id) : "",
  payable_account_id: value?.payable_account_id ? String(value.payable_account_id) : "",
  default_cash_account_id: value?.default_cash_account_id ? String(value.default_cash_account_id) : "",
  due_alert_days: String(value?.due_alert_days ?? 7),
})

export default function BillNotesSettings() {
  const [form, setForm] = useState<Settings>(toForm(null))
  const [dirty, setDirty] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [unsaved, setUnsaved] = useState(false)
  const pendingRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    fetch("/api/bill-notes?view=settings", { cache: "no-store" }).then(async (response) => {
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل الإعدادات"))
      setForm(toForm(body.settings))
    }).catch((cause) => setError(cause instanceof Error ? cause.message : tr("تعذر تحميل الإعدادات"))).finally(() => setLoading(false))
  }, [])

  const patch = (next: Partial<Settings>) => { setForm((current) => ({ ...current, ...next })); setDirty(true) }
  const save = async () => {
    setSaving(true); setError(""); setNotice("")
    try {
      const response = await fetch("/api/bill-notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "settings", settings: form }) })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر حفظ الإعدادات"))
      setForm(toForm(body.settings)); setDirty(false); setNotice(tr("تم حفظ إعدادات الكمبيالات"))
      return true
    } catch (cause) { setError(cause instanceof Error ? cause.message : tr("تعذر حفظ الإعدادات")); return false } finally { setSaving(false) }
  }
  useNavigationGuard(() => dirty && !saving, (continueNavigation) => { pendingRef.current = continueNavigation; setUnsaved(true) })

  const accountField = (key: keyof Settings, label: string, hint: string) => (
    <div className="grid gap-1">
      <AutoCompleteAccount label={label} value={form[key]} valueMode="id" leafOnly showClearButton showCostCenterButton={false} showCostCenterDialog={false} disabled={loading}
        onValueChange={(value: string) => patch({ [key]: value } as Partial<Settings>)} />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  )

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("إعدادات الكمبيالات")} icon={Settings2} category={tr("الكمبيالات")}
        subtitle={tr("الحسابات التي تُقيَّد عليها الكمبيالات عند الإصدار والتسديد")} />
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{notice}</p>}
      <section className="grid gap-5 rounded-2xl border bg-white p-5 dark:bg-slate-950 md:grid-cols-2">
        {accountField("receivable_account_id", tr("حساب أوراق القبض (الكمبيالات الواردة)"),
          tr("عند تحديده: الإصدار يقيد من العميل إلى هذا الحساب، والتسديد يقفله. فارغ: لا قيد عند الإصدار والتسديد يقيد على العميل مباشرة"))}
        {accountField("payable_account_id", tr("حساب أوراق الدفع (الكمبيالات الصادرة)"),
          tr("عند تحديده: الإصدار يقيد من المورد إلى هذا الحساب، والتسديد يقفله. فارغ: التسديد يقيد على المورد مباشرة"))}
        {accountField("default_cash_account_id", tr("الصندوق الافتراضي للتسديد"), tr("يُقترح في شاشة التسديد ويمكن تغييره"))}
        <div className="grid content-start gap-1"><Label>{tr("تنبيه الاستحقاق قبل (يوم)")}</Label>
          <Input type="number" dir="ltr" value={form.due_alert_days} disabled={loading} onChange={(event) => patch({ due_alert_days: event.target.value })} className="h-9 w-32" /></div>
      </section>
      <div className="flex justify-end">
        <Button className="min-w-32 bg-emerald-600 hover:bg-emerald-700" disabled={saving || loading} onClick={() => void save()}>
          {saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
      </div>
      <ConfirmDialogYesNo useAppDialog visible={unsaved} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
        onConfirm={async () => { setUnsaved(false); const action = pendingRef.current; pendingRef.current = null; if (await save()) action?.() }}
        onCancel={() => { setUnsaved(false); setDirty(false); const action = pendingRef.current; pendingRef.current = null; action?.() }}
        onBack={() => { setUnsaved(false); pendingRef.current = null }} onDismiss={() => { setUnsaved(false); pendingRef.current = null }} />
    </div>
  )
}
