"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CheckCircle2, Download, Loader2, Paperclip, Search, ShoppingCart } from "lucide-react"
import { useAuth } from "@/components/auth/auth-context"
import { useToast } from "@/hooks/use-toast"

// مراجعة مسودة طلبية وتأكيدها (قائمة التحقق + فحص توفر مواد الإنتاج + إنشاء طلبية المبيعات وبدء سير العمل).
// مشتركة بين «تأكيد الطلبيات» و«خط سير الطلبيات». draftId=null يغلقها.
export function DraftConfirmDialog({ draftId, onClose, onConfirmed }: { draftId: number | null; onClose: () => void; onConfirmed: () => void }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [draft, setDraft] = useState<any>(null)
  const [template, setTemplate] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [values, setValues] = useState<Record<string, any>>({})
  const [message, setMessage] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [availability, setAvailability] = useState<any[] | null>(null)
  const [specificationErrors, setSpecificationErrors] = useState<string[]>([])
  const [checkingAvailability, setCheckingAvailability] = useState(false)

  useEffect(() => {
    setDraft(null)
    setTemplate(null)
    setValues({})
    setMessage("")
    setAvailability(null)
    setSpecificationErrors([])
    if (!draftId) return
    let cancelled = false
    setLoading(true)
    ;(async () => {
      try {
        const response = await fetch(`/api/order-drafts/${draftId}`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || tr("تعذر تحميل المسودة"))
        if (cancelled) return
        setDraft(data)
        setValues(data.checklist_values || {})
        if (data.checklist_template_id) {
          const templates = await fetch("/api/order-checklists").then((r) => r.json()).catch(() => [])
          if (!cancelled) setTemplate((Array.isArray(templates) ? templates : []).find((item: any) => Number(item.id) === Number(data.checklist_template_id)) || null)
        }
      } catch (error: any) {
        if (!cancelled) setMessage(error.message || tr("تعذر تحميل المسودة"))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [draftId])

  const checkAvailability = async () => {
    if (!draft || checkingAvailability) return
    setCheckingAvailability(true)
    try {
      const response = await fetch(`/api/order-drafts/${draft.id}/availability`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر فحص توفر مواد الانتاج"))
      setAvailability(data.items || [])
      setSpecificationErrors(data.specification_errors || [])
    } catch (error: any) {
      setMessage(error.message || tr("تعذر فحص توفر مواد الانتاج"))
    } finally {
      setCheckingAvailability(false)
    }
  }

  const confirm = async () => {
    if (confirming || !draft) return
    const missing = template?.fields?.find((field: any) => {
      if (!field.is_required) return false
      const value = values[field.id]
      return value === undefined || value === null || value === "" || (field.field_type === "boolean" && value !== true)
    })
    if (missing) {
      const error = tr("يجب إدخال الحقل: {0}", missing.label)
      setMessage(error)
      toast({ title: tr("بيانات مطلوبة"), description: error, variant: "destructive" })
      return
    }

    setConfirming(true)
    try {
      const response = await fetch(`/api/order-drafts/${draft.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checklist_values: values, user_id: user?.id }),
      })
      const result = await response.json()
      if (!response.ok) {
        const error = result.error || tr("تعذر تأكيد الطلبية")
        setMessage(error)
        toast({ title: tr("تعذر تأكيد الطلبية"), description: error, variant: "destructive" })
        return
      }
      if (result.workflow_created === false) {
        toast({ title: tr("تم إنشاء الطلبية مع تنبيه"), description: result.workflow_message || tr("تعذر إنشاء سير العمل لبعض الأصناف"), variant: "destructive" })
      } else {
        toast({ title: tr("تم تأكيد الطلبية"), description: tr("تم إنشاء طلبية المبيعات {0} وبدء سير العمل", result.order_number) })
      }
      onConfirmed()
    } catch {
      const error = tr("تعذر الاتصال بالخادم أثناء تأكيد الطلبية")
      setMessage(error)
      toast({ title: tr("خطأ في الاتصال"), description: error, variant: "destructive" })
    } finally {
      setConfirming(false)
    }
  }

  const createPurchaseOrderForShortages = () => {
    const shortages = (availability || [])
      .filter((item: any) => !item.available)
      .map((item: any, index: number) => {
        const shortage = Math.max(0, Number(item.quantity || 0) - Number(item.available_stock || 0))
        const measuredBase = Number(item.length || 0) * Number(item.width || 0) * (Number(item.measurment_id || 1) === 3 ? Number(item.height || 0) : 1)
        return {
          ...item,
          id: `shortage-${index}-${item.product_id}`,
          qnty: shortage,
          quantity: shortage,
          count: Number(item.measurment_id || 1) === 1 || measuredBase <= 0 ? item.count : shortage / measuredBase,
          selected_attributes: item.features || {},
          specifications: { product: item.features || {}, reviewed: true },
        }
      })
      .filter((item: any) => item.qnty > 0)
    if (!shortages.length) return
    const token = `purchase-shortage-${Date.now()}-${Math.random().toString(36).slice(2)}`
    localStorage.setItem(token, JSON.stringify({ created_at: Date.now(), source_draft_id: draft?.id, source_draft_number: draft?.draft_number, items: shortages }))
    window.open(`/?section=purchase-orders&new=1&purchase_prefill=${encodeURIComponent(token)}`, "_blank", "noopener,noreferrer")
  }

  return (
    <Dialog open={draftId != null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent dir={appDir()} className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tr("مراجعة ")}{draft?.draft_number || ""}</DialogTitle>
        </DialogHeader>
        {loading && !draft ? (
          <div className="py-12 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400" /></div>
        ) : !draft ? (
          message ? <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{message}</div> : null
        ) : (
          <div className="space-y-5">
            <div className="grid gap-2 rounded border p-3 sm:grid-cols-2">
              <div>{tr("العميل: ")}<b>{draft.customer_name}</b></div>
              <div>{tr("التسليم: ")}<b>{String(draft.requested_delivery_date || "").slice(0, 10)}</b></div>
              {(draft.items || []).map((item: any) => (
                <div key={item.id} className="sm:col-span-2">{item.product_name}: {Number(item.quantity)} × {Number(item.price).toFixed(2)}</div>
              ))}
            </div>
            {draft.attachments?.length > 0 && (
              <div className="space-y-2 rounded border p-3">
                <h3 className="font-bold">{tr("المرفقات")}</h3>
                {draft.attachments.map((file: any, index: number) => (
                  <div key={index} className="flex items-center justify-between gap-2 rounded bg-muted px-2 py-1 text-sm">
                    <span className="flex items-center gap-2"><Paperclip className="h-4 w-4" />{file.name}</span>
                    {file.data && <a className="text-emerald-600 underline" href={file.data} download={file.name}><Download className="inline h-4 w-4" />{tr(" تنزيل")}</a>}
                  </div>
                ))}
              </div>
            )}
            {template ? (
              <div>
                <h3 className="mb-3 font-bold">{tr("قائمة التحقق: ")}{template.name}</h3>
                {template.fields.map((field: any) => (
                  <div key={field.id} className="mb-3">
                    <label className="mb-1 block text-sm">{field.label}{field.is_required && <span className="text-red-600"> *</span>}</label>
                    {field.field_type === "textarea" ? (
                      <Textarea maxLength={field.max_length || undefined} value={values[field.id] || ""} onChange={(event) => setValues({ ...values, [field.id]: event.target.value })} />
                    ) : field.field_type === "boolean" ? (
                      <label className="flex gap-2"><input type="checkbox" checked={values[field.id] === true} onChange={(event) => setValues({ ...values, [field.id]: event.target.checked })} />{tr("تم التحقق")}</label>
                    ) : (
                      <Input
                        type={field.field_type === "date" ? "date" : ["integer", "decimal"].includes(field.field_type) ? "number" : "text"}
                        step={field.field_type === "decimal" ? "any" : undefined}
                        maxLength={field.max_length || undefined}
                        value={values[field.id] ?? ""}
                        onChange={(event) => setValues({ ...values, [field.id]: event.target.value })}
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded bg-muted p-3">{tr("لا توجد قائمة تحقق مرتبطة بهذه المسودة.")}</div>
            )}
            {message && <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{message}</div>}
            <Button type="button" variant="outline" onClick={() => void checkAvailability()} disabled={checkingAvailability} className="w-full">
              <Search className="me-2 h-4 w-4" />{checkingAvailability ? tr("جاري الفحص...") : tr("فحص توفر مواد الانتاج")}
            </Button>
            {availability && (
              <div className="space-y-1 rounded border p-3 text-sm">
                {specificationErrors.map((error, index) => <div key={`spec-${index}`} className="text-red-700">{error}</div>)}
                {availability.map((item: any, index: number) => (
                  <div key={index} className={item.available ? "text-emerald-700" : "text-red-700"}>
                    {item.source_type === "component" ? `${item.parent_product_name} ← ${item.product_name}` : item.product_name}
                    {tr(": المطلوب ")}{Number(item.quantity).toFixed(4)}{tr("، المتوفر ")}{Number(item.available_stock).toFixed(4)}{tr(" بالوحدة الرئيسية ")}
                    {item.available ? tr("متوفر") : tr("غير متوفر بالكامل")}
                  </div>
                ))}
              </div>
            )}
            {availability?.some((item: any) => !item.available) && (
              <Button type="button" onClick={createPurchaseOrderForShortages} className="w-full bg-amber-600 hover:bg-amber-700">
                <ShoppingCart className="me-2 h-4 w-4" />{tr("إنشاء طلبية مشتريات")}
              </Button>
            )}
            <Button onClick={confirm} disabled={confirming} className="w-full">
              <CheckCircle2 className="me-2 h-4 w-4" />{confirming ? tr("جاري إنشاء الطلبية...") : tr("تأكيد وإنشاء طلبية المبيعات")}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export default DraftConfirmDialog
