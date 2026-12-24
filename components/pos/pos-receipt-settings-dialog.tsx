"use client"

// إعدادات طباعة فاتورة الكاشير والمطعم (lib/pos-receipt-options.ts) — زر في رأس «إعداد نقاط البيع» و«مواقع المطعم»
// يفتح نافذة: ماذا يُطبع (مفاتيح) + نصوص الترويسة والتذييل + وسائل التواصل، مع معاينة حيّة بنفس receiptHtml.
import { useEffect, useMemo, useState } from "react"
import { Loader2, Printer, Save } from "lucide-react"
import { tr } from "@/lib/i18n"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { DEFAULT_POS_RECEIPT_OPTIONS, normalizePosReceiptOptions, type PosReceiptOptions } from "@/lib/pos-receipt-options"
import { receiptHtml, type PosReceipt } from "@/lib/pos-receipt-print"

type BoolKey = { [K in keyof PosReceiptOptions]: PosReceiptOptions[K] extends boolean ? K : never }[keyof PosReceiptOptions]
type TextKey = Exclude<keyof PosReceiptOptions, BoolKey>

const GROUPS: { title: string; items: [BoolKey, string][] }[] = [
  { title: "الترويسة", items: [["show_logo", "شعار الشركة"], ["logo_banner", "الشعار بعرض الورقة"], ["show_company_name", "اسم الشركة"], ["show_company_address", "العنوان"], ["show_company_phone", "الهاتف"], ["show_company_email", "البريد الإلكتروني"], ["show_tax_number", "الرقم الضريبي"]] },
  { title: "بيانات الفاتورة", items: [["show_invoice_number", "رقم الفاتورة"], ["show_invoice_date", "تاريخ الفاتورة"], ["show_invoice_time", "وقت الفاتورة"], ["show_point_name", "اسم نقطة البيع / الموقع"], ["show_cashier", "اسم الكاشير"], ["show_customer", "العميل وهاتفه"]] },
  { title: "الأصناف والمجاميع", items: [["show_item_code", "رقم الصنف"], ["show_discount_columns", "أعمدة الخصم"], ["show_payments", "تفاصيل الدفع"], ["show_loyalty", "رصيد النقاط الذهبية"], ["show_notes", "ملاحظات الفاتورة"], ["show_tax_amount", "الضريبة"], ["show_tax_note", "عبارة «الأسعار تشمل الضريبة»"], ["show_barcode", "باركود رقم الفاتورة"]] },
]

const TEXTS: { title: string; items: [TextKey, string, string][] }[] = [
  { title: "نصوص إضافية", items: [
    ["header_text_1", "نص الترويسة 1", "مثال: فرع رام الله — الطابق الأرضي"],
    ["header_text_2", "نص الترويسة 2", "مثال: مفتوح يومياً 8 ص – 11 م"],
    ["footer_text_1", "نص التذييل 1", "شكراً لتسوقكم معنا"],
    ["footer_text_2", "نص التذييل 2", "مثال: البضاعة المباعة تستبدل خلال 7 أيام"],
  ] },
  { title: "وسائل التواصل", items: [
    ["whatsapp", "واتساب", "0599 000 000"],
    ["facebook", "فيسبوك", "facebook.com/..."],
    ["instagram", "انستغرام", "@..."],
    ["website", "الموقع الإلكتروني", "www..."],
  ] },
]

const SAMPLE: PosReceipt = {
  code: "POS-A1-000123", total: 47.5, pending: false, mode: "sale", date: "2026-12-06 14:20",
  customerName: "عميل نقدي", note: "", subtotal: 50, itemDiscount: 2.5, invoiceDiscount: 0, tax: 6.9,
  payments: [{ method: "cash", amount: 50 }], refundAmount: 2.5, currencyCode: "ILS", pointName: "نقطة البيع 1",
  loyalty: { program: "النقاط الذهبية", card: "7012345678", earned: 47, redeemed: 0, balance: 1250 },
  lines: [
    { name: "عصير برتقال 1 لتر", code: "1001", unitName: "حبة", quantity: 2, price: 10, discount: 0 },
    { name: "بسكويت شوكولاتة", code: "2040", unitName: "علبة", quantity: 1, price: 30, discount: 8.33 },
  ],
}

export function PosReceiptSettingsButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-white/15 px-4 text-sm font-bold text-white ring-1 ring-white/25 hover:bg-white/25">
        <Printer className="h-4 w-4" />{tr("إعدادات طباعة الفاتورة")}
      </button>
      {open && <PosReceiptSettingsDialog onClose={() => setOpen(false)} />}
    </>
  )
}

function PosReceiptSettingsDialog({ onClose }: { onClose: () => void }) {
  const [options, setOptions] = useState<PosReceiptOptions>(DEFAULT_POS_RECEIPT_OPTIONS)
  const [company, setCompany] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    let alive = true
    fetch("/api/settings/pos-receipt", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data?.error || "تعذر تحميل الإعدادات")
        if (!alive) return
        setOptions(normalizePosReceiptOptions(data.options))
        setCompany(data.company || {})
      })
      .catch((err) => alive && setError(err instanceof Error ? err.message : String(err)))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [])

  const update = <K extends keyof PosReceiptOptions>(key: K, value: PosReceiptOptions[K]) => { setOptions((current) => ({ ...current, [key]: value })); setSaved(false) }

  const preview = useMemo(() => receiptHtml(SAMPLE, {
    company_name: company.name || "اسم الشركة", company_address: company.address || "العنوان", company_phone: company.phone || "",
    company_email: company.email || "", tax_number: company.taxNumber || "", company_logo: company.logo || "",
    receipt_options: JSON.stringify(options),
  }, "qais", 16), [company, options])

  const save = async () => {
    setSaving(true); setError("")
    try {
      const response = await fetch("/api/settings/pos-receipt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ options }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error || "تعذر حفظ الإعدادات")
      setOptions(normalizePosReceiptOptions(data.options))
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className="flex max-h-[calc(100%-1.5rem)] w-[min(1180px,calc(100%-1.5rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <div className="shrink-0 border-b px-5 py-3">
          <DialogTitle className="flex items-center gap-2 text-base"><Printer className="h-5 w-5 text-emerald-600" />{tr("إعدادات طباعة فاتورة الكاشير والمطعم")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("تُطبّق على كل نقاط البيع ومواقع المطعم — تظهر في الكاشير بعد إعادة فتحه أو تحديث البيانات")}</DialogDescription>
        </div>
        {loading ? (
          <div className="grid h-64 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>
        ) : (
          <div className="grid min-h-0 flex-1 gap-0 overflow-hidden lg:grid-cols-[minmax(0,1fr)_400px]">
            <div className="min-h-0 space-y-4 overflow-y-auto p-4">
              <div className="grid gap-3 md:grid-cols-3">
                {GROUPS.map((group) => (
                  <section key={group.title} className="rounded-xl border bg-white p-3">
                    <h3 className="mb-2 text-sm font-bold text-slate-700">{tr(group.title)}</h3>
                    <div className="space-y-1">
                      {group.items.map(([key, label]) => (
                        <label key={key} className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                          <span>{tr(label)}</span>
                          <Switch checked={options[key]} onCheckedChange={(value) => update(key, value)} />
                        </label>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {TEXTS.map((group) => (
                  <section key={group.title} className="rounded-xl border bg-white p-3">
                    <h3 className="mb-2 text-sm font-bold text-slate-700">{tr(group.title)}</h3>
                    <div className="space-y-2">
                      {group.items.map(([key, label, placeholder]) => (
                        <div key={key} className="grid grid-cols-[120px_1fr] items-center gap-2">
                          <Label htmlFor={`pos-receipt-${key}`} className="text-sm font-medium">{tr(label)}</Label>
                          <Input id={`pos-receipt-${key}`} value={options[key]} maxLength={300} placeholder={tr(placeholder)} onChange={(event) => update(key, event.target.value)} />
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </div>
            <div className="hidden min-h-0 flex-col border-s bg-slate-50 lg:flex">
              <div className="shrink-0 px-4 py-2 text-xs font-bold text-slate-500">{tr("معاينة")}</div>
              <iframe title={tr("معاينة")} srcDoc={preview} className="min-h-0 flex-1 border-0" sandbox="allow-same-origin" />
            </div>
          </div>
        )}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-white px-4 py-3">
          {error && <span className="text-sm text-rose-600">{tr(error)}</span>}
          {saved && !error && <span className="text-sm text-emerald-700">{tr("تم حفظ إعدادات الطباعة")}</span>}
          <Button variant="outline" className="ms-auto" onClick={() => setOptions(DEFAULT_POS_RECEIPT_OPTIONS)} disabled={saving || loading}>{tr("الافتراضي")}</Button>
          <Button variant="outline" onClick={onClose}>{tr("إغلاق")}</Button>
          <Button onClick={() => void save()} disabled={saving || loading} className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
