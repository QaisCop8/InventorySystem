"use client"

// زر «QR الطلب السفري» على بطاقة الموقع (شاشة المواقع): رابط عام لأي زبون (بلا طاولة) يطلب منه سفري — مثل رابط متجر
// الكاشير. الطلب يصل «طلبات الزبائن» في شاشة المطعم ويُقبل بفتح طلب سفري. app/api/restaurant/locations/qr
import { useState } from "react"
import { Copy, ExternalLink, Loader2, Printer, QrCode } from "lucide-react"
import { tr, appDir } from "@/lib/i18n"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { printTableQrCards, qrDataUrl, tableQrUrl, type TableQr } from "@/lib/restaurant-qr-cards"

export function LocationQrButton({ locationId, locationName, canUpdate }: { locationId: number; locationName: string; canUpdate: boolean }) {
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState<TableQr | null>(null)
  const [image, setImage] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)

  const load = async (regenerate = false) => {
    setBusy(true); setError("")
    if (regenerate) setImage("")
    try {
      const response = regenerate
        ? await fetch("/api/restaurant/locations/qr", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ location_id: locationId, regenerate: true }) })
        : await fetch(`/api/restaurant/locations/qr?location_id=${locationId}`, { cache: "no-store" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(data?.error || tr("تعذر تحميل الرابط")))
      setLink(data)
      setImage(await qrDataUrl(tableQrUrl(data.path)))
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : String(err))
    } finally {
      setBusy(false)
    }
  }
  const show = () => { setOpen(true); setLink(null); setImage(""); setCopied(false); void load() }
  const url = link ? tableQrUrl(link.path) : ""

  return (
    <>
      <Button size="sm" variant="outline" className="text-emerald-700" title={tr("QR الطلب السفري")} onClick={show}><QrCode className="me-1 h-4 w-4" />{tr("QR")}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-sm">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><QrCode className="h-5 w-5 text-emerald-700" />{tr("QR الطلب السفري — {0}", locationName)}</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">{tr("رابط عام لأي زبون خارج الطاولات: يختار الأصناف ويرسل طلباً باسمه وجواله، فيصل «طلبات الزبائن» في شاشة المطعم ويُقبل كطلب سفري. انشره على فيسبوك أو اطبعه")}</p>
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          {link && !link.guest_ordering && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{tr("الطلب الذاتي غير مفعّل لهذا الموقع — فعّل «الطلب الذاتي عبر QR الطاولة» في إعدادات الموقع ليعمل الرابط")}</p>}
          <div className="grid place-items-center rounded-xl border bg-white p-3">
            {image ? <img src={image} alt="" className="h-56 w-56" /> : <Loader2 className="my-20 h-6 w-6 animate-spin text-emerald-600" />}
          </div>
          {link && (
            <div className="flex items-center gap-2">
              <Input readOnly value={url} dir="ltr" className="text-xs" onFocus={(event) => event.currentTarget.select()} />
              <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(url).then(() => setCopied(true))} title={tr("نسخ الرابط")}><Copy className={`h-4 w-4 ${copied ? "text-emerald-600" : ""}`} /></Button>
              <Button size="sm" variant="outline" onClick={() => window.open(url, "_blank", "noopener")} title={tr("فتح للتجربة")}><ExternalLink className="h-4 w-4" /></Button>
            </div>
          )}
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            {canUpdate && <Button variant="outline" disabled={busy || !link} className="text-rose-700" onClick={() => void confirmYesNo(tr("سيتوقف الرابط والرمز المنشوران حالياً عن العمل. هل تريد إنشاء رابط جديد؟")).then((ok) => { if (ok) void load(true) })}>{tr("رمز جديد")}</Button>}
            <Button disabled={busy || !link} className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => { if (link) void printTableQrCards([link]).catch((err) => setError(err instanceof Error ? tr(err.message) : String(err))) }}><Printer className="h-4 w-4" />{tr("طباعة البطاقة")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
