"use client"

import { useEffect, useRef, useState } from "react"
import { Camera, FileText, Loader2, Search, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import NativeSelect from "@/components/common/native-select"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { storeVoucherPrefill } from "@/lib/ai-voucher-prefill"
import { appDir, tr } from "@/lib/i18n"

// «قراءة من صورة» في شاشة فاتورة المشتريات: صورة فاتورة المورد (أو PDF) تُقرأ في الخادم وتُطابق مع الأصناف، ثم تُراجع هنا
// قبل فتح فاتورة جديدة معبّأة. لا يُحفظ شيء من هذه الشاشة.

const MAX_PAGES = 5
const MAX_SIDE = 2200
const PURCHASE_INVOICE = 17
const SUPPLIER_TYPES = [3, 2, 5]

type Unit = { unit_id: number; unit_name: string }
type Line = {
  key: number
  /** النص كما ورد في الفاتورة */
  text: string
  documentUnit: string
  unitFound: boolean
  product: { id: number; code: string; name: string } | null
  units: Unit[]
  unitId: number | null
  hasExpiry: boolean
  quantity: string
  price: string
  discount: string
  expiry: string
}
type Review = {
  supplier: { id: number; code: string; name: string } | null
  supplierText: string
  documentNumber: string
  date: string
  currency: string
  pricesIncludeTax: boolean
  discount: string
  tax: number
  total: number | null
  duplicates: { id: number; code: string; date: string; amount: number }[]
  lines: Line[]
}

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const amount = (value: string) => Number(value.replace(/,/g, "")) || 0
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

/** صور الجوال كبيرة: تُصغَّر قبل الإرسال (أسرع)، والملف الذي لا يفتحه المتصفح يُرسل كما هو */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size < 1_500_000) { bitmap.close(); return file }
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88))
    return blob ? new File([blob], "page.jpg", { type: "image/jpeg" }) : file
  } catch {
    return file
  }
}

function toReview(data: any): Review {
  return {
    supplier: data.party || null,
    supplierText: text(data.party_name),
    documentNumber: text(data.document_number),
    date: text(data.date),
    currency: text(data.currency),
    pricesIncludeTax: Boolean(data.prices_include_tax),
    discount: Number(data.discount_total) > 0 ? String(data.discount_total) : "",
    tax: Number(data.tax_total) || 0,
    total: data.total == null ? null : Number(data.total),
    duplicates: Array.isArray(data.duplicates) ? data.duplicates : [],
    lines: (Array.isArray(data.lines) ? data.lines : []).map((line: any, index: number): Line => ({
      key: index,
      text: [line.name, line.barcode || line.code].filter(Boolean).join(" · "),
      documentUnit: text(line.unit),
      unitFound: line.unit_found !== false,
      product: line.product_id ? { id: Number(line.product_id), code: text(line.product_code), name: text(line.product_name) } : null,
      units: Array.isArray(line.units) ? line.units : [],
      unitId: line.unit_id ?? null,
      hasExpiry: Boolean(line.has_expiry),
      quantity: text(line.quantity),
      // سعر غير مقروء مع إجمالي سطر واضح ⇐ يُحسب منه
      price: text(line.unit_price ?? (Number(line.line_total) > 0 && Number(line.quantity) > 0 ? round(Number(line.line_total) / Number(line.quantity)) : "")),
      discount: Number(line.discount_percent) > 0 ? String(line.discount_percent) : "",
      expiry: /^\d{4}-\d{2}-\d{2}$/.test(text(line.expiry_date)) ? line.expiry_date : "",
    })),
  }
}

export function PurchasePhotoReview({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([])
  const [previews, setPreviews] = useState<string[]>([])
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | string[]>("")
  const [review, setReview] = useState<Review | null>(null)
  const [searchKey, setSearchKey] = useState<number | null>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const urls = files.map((file) => (file.type.startsWith("image/") ? URL.createObjectURL(file) : ""))
    setPreviews(urls)
    return () => urls.forEach((url) => url && URL.revokeObjectURL(url))
  }, [files])
  useEffect(() => () => requestRef.current?.abort(), [])

  const addFiles = (list: FileList | null) => {
    const picked = Array.from(list || [])
    if (!picked.length) return
    setError(files.length + picked.length > MAX_PAGES ? tr("يمكن قراءة {0} صفحات كحد أقصى في المرة الواحدة", MAX_PAGES) : "")
    setFiles((current) => [...current, ...picked].slice(0, MAX_PAGES))
  }

  const read = async () => {
    if (reading) return
    if (!files.length) { setError(tr("صوّر الفاتورة أو اختر ملفها أولاً")); return }
    setReading(true)
    setError("")
    const controller = new AbortController()
    requestRef.current = controller
    // الخادم يعيد المحاولة وحده حتى 130 ثانية عند انشغال خدمة القراءة
    const timer = window.setTimeout(() => controller.abort(), 145_000)
    try {
      const body = new FormData()
      body.append("purpose", "purchase_photo")
      for (const file of await Promise.all(files.map(shrink))) body.append("file", file)
      const response = await fetch("/api/ai-assistant/document-extract", { method: "POST", body, signal: controller.signal })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(tr(data.error || "تعذرت قراءة الفاتورة"))
      if (!data.lines?.length) throw new Error(tr("لم نجد أصنافاً في الصورة. صوّر الفاتورة كاملة بإضاءة جيدة ثم أعد المحاولة"))
      setReview(toReview(data))
    } catch (cause) {
      setError(controller.signal.aborted ? tr("استغرقت القراءة وقتاً طويلاً. أعد المحاولة") : cause instanceof Error ? cause.message : tr("تعذرت قراءة الفاتورة"))
    } finally {
      window.clearTimeout(timer)
      setReading(false)
    }
  }

  const patchLine = (key: number, patch: Partial<Line>) => setReview((current) => current && { ...current, lines: current.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)) })
  const chooseProduct = async (key: number, product: any) => {
    const units: Unit[] = await fetch(`/api/products/${product.id}/units?price_category_id=1`).then((response) => (response.ok ? response.json() : [])).catch(() => [])
    const list = (Array.isArray(units) ? units : []).map((unit) => ({ unit_id: Number(unit.unit_id), unit_name: text(unit.unit_name).trim() }))
    const documentUnit = review?.lines.find((line) => line.key === key)?.documentUnit.trim()
    const sameName = list.find((unit) => documentUnit && unit.unit_name === documentUnit)
    patchLine(key, {
      product: { id: Number(product.id), code: text(product.product_code), name: text(product.product_name) }, units: list,
      unitId: sameName?.unit_id ?? (Number(product.selected_unit?.unit_id) || list[0]?.unit_id || null), unitFound: !documentUnit || Boolean(sameName), hasExpiry: Boolean(product.has_expiry_date),
    })
  }

  const lineTotal = (line: Line) => amount(line.quantity) * amount(line.price) * (1 - amount(line.discount) / 100)
  const linesTotal = review ? review.lines.reduce((sum, line) => sum + lineTotal(line), 0) : 0
  const computed = review ? round(linesTotal - amount(review.discount) + (review.pricesIncludeTax ? 0 : review.tax)) : 0
  const difference = review?.total != null ? round(review.total - computed) : 0

  const openInvoice = () => {
    if (!review) return
    const problems = [
      review.lines.length ? "" : tr("لا توجد أصناف في الفاتورة"),
      ...review.lines.flatMap((line, index) => [
        line.product ? "" : tr("السطر {0}: اختر الصنف المقابل أو احذف السطر", index + 1),
        amount(line.quantity) > 0 ? "" : tr("السطر {0}: أدخل الكمية", index + 1),
      ]),
    ].filter(Boolean)
    if (problems.length) { setError(problems); return }
    storeVoucherPrefill({
      vch_type: PURCHASE_INVOICE,
      account_id: review.supplier?.id ?? null,
      account_name: review.supplier?.name || "",
      vch_date: review.date || null,
      // رقم فاتورة المورد يُحفظ في الملاحظة، وبه يُكتشف إدخالها مرة ثانية (lib/purchase-document.ts)
      manual_voucher: "",
      note: review.documentNumber.trim() ? `${tr("رقم فاتورة المورد")}: ${review.documentNumber.trim()}` : "",
      price_tax: review.pricesIncludeTax ? "gross" : "net",
      discount_amount: amount(review.discount) || null,
      lines: review.lines.map((line) => ({
        product_id: line.product!.id, unit_id: line.unitId, quantity: amount(line.quantity), unit_price: line.price.trim() ? amount(line.price) : null,
        discount_percent: line.discount.trim() ? amount(line.discount) : null, expiry_date: line.expiry || null,
      })),
    })
    onClose()
  }

  const number = (line: Line, field: "quantity" | "price" | "discount", label: string) => (
    <label className="grid min-w-0 content-start gap-1">
      <span className="text-sm font-bold">{label}</span>
      <Input dir="ltr" inputMode="decimal" className="text-end tabular-nums" value={line[field]} onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => patchLine(line.key, { [field]: event.target.value.replace(/[^\d.,]/g, "") })} />
    </label>
  )

  return (
    <div dir={appDir()} className="mx-auto w-full max-w-6xl space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{tr("فاتورة مشتريات من صورة")}</h1>
          <p className="mt-1 leading-7 text-muted-foreground">{review ? tr("راجع ما قُرئ وصحّحه، ثم افتح الفاتورة. لا يُحفظ شيء قبل أن تحفظها بنفسك.") : tr("صوّر فاتورة المورد كاملة بإضاءة جيدة، أو اختر صورتها أو ملف PDF.")}</p>
        </div>
        <Button type="button" variant="outline" onClick={onClose}>{tr("رجوع إلى القائمة")}</Button>
      </header>

      <FormErrorMessages error={error} />

      {!review ? (
        <section className="space-y-5 rounded-xl border bg-card p-4 sm:p-6">
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(event) => { addFiles(event.target.files); event.target.value = "" }} />
          <input ref={uploadRef} type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/heif,application/pdf" multiple className="hidden" onChange={(event) => { addFiles(event.target.files); event.target.value = "" }} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={reading} onClick={() => cameraRef.current?.click()}><Camera className="me-2 h-4 w-4" aria-hidden="true" />{tr("تصوير الفاتورة")}</Button>
            <Button type="button" variant="outline" disabled={reading} onClick={() => uploadRef.current?.click()}><Upload className="me-2 h-4 w-4" aria-hidden="true" />{tr("اختيار ملف")}</Button>
          </div>
          {files.length > 0 && (
            <ul className="flex flex-wrap gap-3">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="relative w-32 overflow-hidden rounded-lg border">
                  {previews[index]
                    ? <img src={previews[index]} alt={tr("صفحة {0}", index + 1)} className="h-40 w-full object-cover" />
                    : <div className="flex h-40 flex-col items-center justify-center gap-2 p-2 text-center text-sm"><FileText className="h-6 w-6" aria-hidden="true" /><span className="line-clamp-3 break-all" dir="auto">{file.name}</span></div>}
                  <Button type="button" variant="secondary" size="icon" disabled={reading} className="absolute end-1 top-1 h-9 w-9" aria-label={tr("حذف صفحة {0}", index + 1)} onClick={() => setFiles((current) => current.filter((_, position) => position !== index))}><Trash2 className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => void read()} disabled={reading}>{reading && <Loader2 className="me-2 h-4 w-4 animate-spin" aria-hidden="true" />}{reading ? tr("نقرأ الفاتورة...") : tr("قراءة الفاتورة")}</Button>
            <p className="text-sm text-muted-foreground">{tr("تُرسل الصورة إلى خدمة ذكاء اصطناعي خارجية لقراءتها. حتى {0} صفحات لفاتورة واحدة.", MAX_PAGES)}</p>
          </div>
        </section>
      ) : (
        <>
          {review.duplicates.length > 0 && (
            <div role="alert" className="rounded-lg border border-amber-400 bg-amber-50 p-3 leading-7 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              <b className="block">{tr("قد تكون هذه الفاتورة مُدخلة سابقاً")}</b>
              {review.duplicates.map((row) => <span key={row.id} className="block">{tr("{0} بتاريخ {1} بمبلغ {2}", row.code, row.date, money(row.amount))}</span>)}
            </div>
          )}

          <section className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <p className="mb-1 text-sm font-bold">{tr("المورد")}</p>
              <AutoCompleteAccount label="" value={review.supplier ? String(review.supplier.id) : ""} valueMode="id" onValueChange={(value) => { if (!value) setReview({ ...review, supplier: null }) }}
                onAccountSelect={(account: any) => setReview((current) => current && { ...current, supplier: account ? { id: Number(account.id), code: text(account.code), name: text(account.name) } : null })}
                leafOnly displayNameFirst showSearchButton showCostCenterButton={false} showCostCenterDialog={false} requiredTypeValues={SUPPLIER_TYPES} searchAllowedTypeValues={SUPPLIER_TYPES} searchDefaultTypeValue="3" />
              {!review.supplier && review.supplierText && <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">{tr("في الفاتورة: {0}. اختر المورد المقابل", review.supplierText)}</p>}
            </div>
            <label className="grid content-start gap-1"><span className="text-sm font-bold">{tr("تاريخ الفاتورة")}</span><Input type="date" value={review.date} onChange={(event) => setReview({ ...review, date: event.target.value })} /></label>
            <label className="grid content-start gap-1"><span className="text-sm font-bold">{tr("رقم فاتورة المورد")}</span><Input dir="ltr" className="text-start" value={review.documentNumber} onChange={(event) => setReview({ ...review, documentNumber: event.target.value })} /></label>
          </section>

          <section aria-label={tr("الأصناف")} className="divide-y rounded-xl border bg-card">
            {review.lines.map((line, index) => (
              <div key={line.key} className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_6rem] lg:items-start">
                <div className="min-w-0">
                  <p className="text-sm text-muted-foreground">{tr("السطر {0} في الفاتورة", index + 1)}</p>
                  <p className="font-bold" dir="auto">{line.text}</p>
                  {line.product
                    ? <p className="mt-1 leading-7"><span className="font-bold text-primary">{line.product.name}</span> <span dir="ltr" className="text-sm text-muted-foreground">{line.product.code}</span></p>
                    : <p className="mt-1 font-bold text-amber-700 dark:text-amber-300">{tr("لم نجد صنفاً مطابقاً")}</p>}
                  <Button type="button" size="sm" variant={line.product ? "ghost" : "outline"} className={line.product ? "-ms-3" : "mt-1"} onClick={() => setSearchKey(line.key)}><Search className="me-1.5 h-4 w-4" aria-hidden="true" />{line.product ? tr("تغيير الصنف") : tr("اختيار الصنف")}</Button>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <div className="grid min-w-0 content-start gap-1">
                    <label htmlFor={`photo-unit-${line.key}`} className="text-sm font-bold text-foreground">{tr("الوحدة")}</label>
                    <NativeSelect id={`photo-unit-${line.key}`} value={line.unitId ?? ""} options={line.units} optionLabel="unit_name" optionValue="unit_id" disabled={!line.units.length} onChange={(event) => patchLine(line.key, { unitId: Number(event.value) || null, unitFound: true })} />
                    {line.product && !line.unitFound && <p className="text-xs text-amber-700 dark:text-amber-300">{tr("في الفاتورة: {0}", line.documentUnit)}</p>}
                  </div>
                  {number(line, "quantity", tr("الكمية"))}
                  {number(line, "price", tr("السعر"))}
                  {number(line, "discount", tr("الخصم %"))}
                  {line.hasExpiry && <label className="grid min-w-0 content-start gap-1"><span className="text-sm font-bold">{tr("تاريخ الصلاحية")}</span><Input type="date" value={line.expiry} onChange={(event) => patchLine(line.key, { expiry: event.target.value })} /></label>}
                </div>
                <div className="flex items-center justify-between gap-3 lg:flex-col lg:items-end">
                  <span dir="ltr" className="font-bold tabular-nums">{money(lineTotal(line))}</span>
                  <Button type="button" variant="ghost" size="icon" aria-label={tr("حذف السطر {0}", index + 1)} onClick={() => setReview({ ...review, lines: review.lines.filter((row) => row.key !== line.key) })}><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>
            ))}
          </section>

          <section className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2">
            <div className="space-y-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 font-bold"><input type="checkbox" className="h-5 w-5 accent-[var(--primary)]" checked={review.pricesIncludeTax} onChange={(event) => setReview({ ...review, pricesIncludeTax: event.target.checked })} />{tr("أسعار الفاتورة شاملة الضريبة")}</label>
              <label className="grid max-w-56 gap-1"><span className="text-sm font-bold">{tr("خصم على الفاتورة كلها")}</span><Input dir="ltr" inputMode="decimal" className="text-end tabular-nums" value={review.discount} onChange={(event) => setReview({ ...review, discount: event.target.value.replace(/[^\d.,]/g, "") })} /></label>
            </div>
            <dl className="space-y-1.5 [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&_dd]:font-bold [&_dd]:tabular-nums">
              <div><dt>{tr("مجموع الأسطر")}</dt><dd dir="ltr">{money(linesTotal)}</dd></div>
              {!review.pricesIncludeTax && review.tax > 0 && <div><dt>{tr("الضريبة في الفاتورة")}</dt><dd dir="ltr">{money(review.tax)}</dd></div>}
              <div><dt>{tr("الإجمالي المحسوب")}</dt><dd dir="ltr">{money(computed)}</dd></div>
              {review.total != null && <div><dt>{tr("الإجمالي في الفاتورة")}</dt><dd dir="ltr">{money(review.total)}{review.currency ? ` ${review.currency}` : ""}</dd></div>}
              {Math.abs(difference) >= 0.05 && <p role="status" className="pt-1 leading-7 text-amber-700 dark:text-amber-300">{tr("يوجد فرق {0}. راجع الكميات والأسعار مع الفاتورة الورقية.", money(Math.abs(difference)))}</p>}
            </dl>
          </section>

          <div className="flex flex-wrap gap-2 pb-4">
            <Button type="button" onClick={openInvoice}>{tr("فتح الفاتورة")}</Button>
            <Button type="button" variant="outline" onClick={() => { setReview(null); setError("") }}>{tr("قراءة صورة أخرى")}</Button>
          </div>
        </>
      )}

      {searchKey !== null && (
        <ProductSearchPopup visible onClose={() => setSearchKey(null)} priceCategoryId={1} ShowSelect searchText="" productTypes={[1, 2]} priceSource="purchase" defaultUnitRole="purchase" title={tr("اختيار الصنف المقابل")}
          onSelect={(products) => { const key = searchKey; setSearchKey(null); if (products?.[0]) void chooseProduct(key, products[0]) }} />
      )}
    </div>
  )
}
