"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { appDir, tr } from "@/lib/i18n"

const CHOICES = [
  { keepItems: true, title: tr("مع الأصناف"), note: tr("تبقى الأصناف ومجموعاتها ووحداتها وأسعارها بكميات صفر، وتعدّلها كما تريد.") },
  { keepItems: false, title: tr("بلا أصناف"), note: tr("تُحذف الأصناف ومجموعاتها أيضاً، وتضيف أصنافك من جديد.") },
]

/** تحويل شركة ببيانات تجريبية إلى شركة فارغة للعمل الحقيقي (app/api/management/companies/[id]/convert-demo) */
export function ConvertDemoDialog({ company, onClose, onDone }: { company: { id: number; name: string }; onClose: () => void; onDone: (name: string) => void }) {
  const [keepItems, setKeepItems] = useState(true)
  const [confirmName, setConfirmName] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  const convert = async () => {
    if (saving) return
    if (confirmName.trim() !== company.name.trim()) { setError(tr("اكتب اسم الشركة كما هو مكتوب أعلاه")); return }
    setSaving(true)
    setError("")
    try {
      const response = await fetch(`/api/management/companies/${company.id}/convert-demo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keep_items: keepItems, confirm_name: confirmName.trim() }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) { setError(tr(data.error || "تعذّر تحويل الشركة، ولم يُحذف شيء")); return }
      onDone(company.name)
    } catch {
      setError(tr("انقطع الاتصال قبل وصول النتيجة. حدّث الصفحة لمعرفة حالة الشركة."))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent dir={appDir()} className="cp-dialog max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-lg overflow-y-auto">
        <DialogHeader className="text-start">
          <DialogTitle className="text-xl font-bold">{tr("ابدأ العمل الحقيقي")}</DialogTitle>
          <DialogDescription>{tr("تُفرَّغ شركة «{0}» من البيانات التجريبية وتبقى جاهزة لأول سند حقيقي.", company.name)}</DialogDescription>
        </DialogHeader>

        <fieldset>
          <legend className="cp-label">{tr("كيف تريد أن تبدأ؟")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {CHOICES.map((choice) => (
              <label key={String(choice.keepItems)} className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 ${keepItems === choice.keepItems ? "border-primary bg-primary/5" : ""}`}>
                <input type="radio" name="convert-demo-items" checked={keepItems === choice.keepItems} onChange={() => setKeepItems(choice.keepItems)} className="mt-1.5 accent-[var(--primary)]" />
                <span><b className="block">{choice.title}</b><span className="cp-muted text-sm leading-6">{choice.note}</span></span>
              </label>
            ))}
          </div>
        </fieldset>

        <dl className="space-y-3 text-sm leading-7">
          <div>
            <dt className="font-bold">{tr("يبقى")}</dt>
            <dd className="cp-muted">{tr("الإعدادات ودليل الحسابات والمستخدمون ونقاط البيع وطاولات المطعم، والعملاء والموردون الذين أضفتهم بنفسك بلا أرصدة.")}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#b42318] dark:text-red-300">{tr("يُحذف نهائياً")}</dt>
            <dd className="cp-muted">{tr("كل السندات والطلبات والأرصدة والكميات والعروض، حتى التي أدخلتها أنت أثناء التجربة، والعملاء والموردون التجريبيون والبنك التجريبي ونوع بطاقته.")}</dd>
          </div>
        </dl>

        <div>
          <label htmlFor="convert-demo-name" className="cp-label">{tr("للتأكيد اكتب اسم الشركة")}</label>
          <input id="convert-demo-name" value={confirmName} autoComplete="off" onChange={(event) => { setConfirmName(event.target.value); setError("") }}
            onKeyDown={(event) => { if (event.key === "Enter") void convert() }} className="cp-field text-start" aria-invalid={Boolean(error)} />
          {error && <p role="alert" className="cp-status is-late mt-1.5">{error}</p>}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="cp-btn-ghost">{tr("إلغاء")}</button>
          <button type="button" onClick={() => void convert()} disabled={saving} className="cp-btn">
            {saving ? <><Loader2 className="h-4 w-4 animate-spin" />{tr("جاري التحويل...")}</> : tr("حذف البيانات التجريبية والبدء")}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
