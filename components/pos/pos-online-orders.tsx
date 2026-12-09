"use client"

// «طلبات الزبائن» في الكاشير — الطلب أونلاين من المتجر (lib/pos-online-orders.ts، /api/pos/online-orders):
//   • زر بعدد الطلبات بانتظار التأكيد (صوت عند وصول طلب جديد، استطلاع كل 15 ثانية).
//   • نافذة الطلبات: تحميل في الفاتورة (يصبح «قيد التجهيز» ويُغلق «تم التسليم» عند حفظ الفاتورة) / جاهز / رفض بسبب.
//   • تبويب «رابط وQR المتجر»: تفعيل الطلب أونلاين والتوصيل، نسخ الرابط لفيسبوك/واتساب، تنزيل QR، طباعة ملصق، رمز جديد.
import { useCallback, useEffect, useRef, useState } from "react"
import { Bike, Check, Copy, Download, ExternalLink, Globe, Loader2, PackageCheck, Phone, Printer, QrCode, RefreshCw, ShoppingBag, Store, X } from "lucide-react"
import { tr, appDir } from "@/lib/i18n"
import { playPosBeep } from "@/lib/pos-beeps"
import { qrDataUrl } from "@/lib/restaurant-qr-cards"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"

export type OnlineOrderLine = { product_id: number; name: string; unit_id: number | null; unit_name: string; price: number; quantity: number; note: string; addons: { group: string; value: string }[] }
export type OnlineOrder = {
  id: number; customer_name: string; phone: string; fulfillment: "pickup" | "delivery"; address: string | null
  lines: OnlineOrderLine[]; total: number; note: string | null; status: "pending" | "accepted" | "ready"; created_at: string
}
type StoreInfo = { online_ordering: boolean; online_delivery: boolean; note: string; path: string }

const POLL_MS = 15_000
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2)
const minutesAgo = (value: string) => Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60_000))
const STATUS_LABEL: Record<OnlineOrder["status"], string> = { pending: "بانتظار التأكيد", accepted: "قيد التجهيز", ready: "جاهز" }
const STATUS_TONE: Record<OnlineOrder["status"], string> = { pending: "bg-amber-100 text-amber-800", accepted: "bg-sky-100 text-sky-800", ready: "bg-emerald-100 text-emerald-800" }

/** ملخص الزبون لملاحظة الفاتورة */
export const onlineOrderNote = (order: OnlineOrder) =>
  [tr("طلب أونلاين #{0}", order.id), order.customer_name, order.phone, order.fulfillment === "delivery" ? `${tr("توصيل")}: ${order.address || ""}` : tr("استلام من المحل"), order.note || ""].filter(Boolean).join(" · ")

export function PosOnlineOrdersButton({ pointId, onLoad, activeOrderId, variant }: {
  /** nav: زر بنمط أزرار شريط الكاشير */
  variant?: "nav"
  pointId: number | null
  /** تحميل أسطر الطلب في سلة الكاشير — يرجع false إن لم يُحمّل (سلة غير فارغة مثلاً) */
  onLoad: (order: OnlineOrder) => boolean | Promise<boolean>
  activeOrderId: number | null
}) {
  const [orders, setOrders] = useState<OnlineOrder[]>([])
  const [store, setStore] = useState<StoreInfo | null>(null)
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<"orders" | "share">("orders")
  const [error, setError] = useState("")
  const [working, setWorking] = useState(0)
  const [rejecting, setRejecting] = useState<OnlineOrder | null>(null)
  const [reason, setReason] = useState("")
  const seen = useRef<Set<number> | null>(null)

  const load = useCallback(async () => {
    if (!pointId) return
    const response = await fetch(`/api/pos/online-orders?point_id=${pointId}`, { cache: "no-store" }).catch(() => null)
    if (!response?.ok) return
    const data = await response.json().catch(() => null)
    const rows: OnlineOrder[] = Array.isArray(data?.orders) ? data.orders : []
    const pending = rows.filter((row) => row.status === "pending")
    if (seen.current && pending.some((row) => !seen.current!.has(row.id))) playPosBeep("noPrice")
    seen.current = new Set(pending.map((row) => row.id))
    setOrders(rows)
    if (data?.store) setStore(data.store)
  }, [pointId])

  useEffect(() => {
    seen.current = null
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === "visible" && navigator.onLine) void load() }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load])

  const post = async (body: Record<string, unknown>) => {
    const response = await fetch("/api/pos/online-orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ point_id: pointId, ...body }) })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(String(data?.error || tr("تعذر تنفيذ العملية")))
    return data
  }
  const run = async (id: number, task: () => Promise<void>) => {
    setWorking(id); setError("")
    try { await task(); await load() } catch (err) { setError(err instanceof Error ? err.message : String(err)); void load() } finally { setWorking(0) }
  }

  const loadIntoCart = (order: OnlineOrder) => run(order.id, async () => {
    if (order.status === "pending") await post({ action: "accept", id: order.id })
    if (await onLoad(order)) setOpen(false)
  })

  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => { setRefreshing(true); setError(""); try { await load() } finally { setRefreshing(false) } }

  const pendingCount = orders.filter((row) => row.status === "pending").length
  if (!pointId) return null
  return (
    <>
      <button type="button" onClick={() => { setTab(store && !store.online_ordering ? "share" : "orders"); setOpen(true); void load() }}
        title={tr("طلبات الزبائن")}
        className={variant === "nav" ? (pendingCount ? "animate-pulse" : undefined) : `relative inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold transition ${pendingCount ? "animate-pulse border-amber-400 bg-amber-50 text-amber-800" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
        {variant === "nav" ? <ShoppingBag size={16} /> : <ShoppingBag className="h-4 w-4" />}{tr("طلبات الزبائن")}
        {variant === "nav" ? (orders.length > 0 && <span className="pos-badge" style={pendingCount ? { background: "#e11d48" } : undefined}>{pendingCount || orders.length}</span>) : orders.length > 0 && <span className={`grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold text-white ${pendingCount ? "bg-rose-600" : "bg-emerald-600"}`}>{pendingCount || orders.length}</span>}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir={appDir()} className="max-h-[90vh] max-w-3xl overflow-hidden p-0">
          <div className="flex items-center gap-2 border-b bg-gradient-to-l from-emerald-50 to-white px-5 py-3">
            <ShoppingBag className="h-5 w-5 text-emerald-700" />
            <DialogTitle className="text-base font-bold">{tr("طلبات الزبائن")}</DialogTitle>
            <DialogDescription className="sr-only">{tr("الطلب أونلاين من المتجر")}</DialogDescription>
            <button type="button" title={tr("تحديث")} disabled={refreshing} onClick={() => void refresh()} className="ms-auto inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-60"><RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />{tr("تحديث")}</button>
            <div className="me-8 flex rounded-lg bg-slate-100 p-0.5 text-sm">
              {([["orders", tr("الطلبات"), ShoppingBag], ["share", tr("رابط وQR المتجر"), QrCode]] as const).map(([key, label, Icon]) => (
                <button key={key} type="button" onClick={() => setTab(key)} className={`flex items-center gap-1 rounded-md px-3 py-1.5 font-semibold ${tab === key ? "bg-white text-emerald-800 shadow-sm" : "text-slate-500"}`}><Icon className="h-4 w-4" />{label}</button>
              ))}
            </div>
          </div>
          {error && <p className="mx-5 mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          <div className="max-h-[calc(90vh-70px)] overflow-y-auto overflow-x-hidden p-5">
            {tab === "share" ? <StoreShare store={store} onSave={(body) => run(-1, async () => { const data = await post({ action: "settings", ...body }); setStore(data.store) })} onRegenerate={() => run(-2, async () => { const data = await post({ action: "regenerate" }); setStore(data.store) })} busy={working < 0} />
              : !orders.length
                ? <div className="rounded-xl border border-dashed p-10 text-center text-sm text-slate-500">
                    {store?.online_ordering ? tr("لا توجد طلبات حالياً — شارك رابط المتجر مع زبائنك") : tr("الطلب أونلاين غير مفعّل لهذه النقطة")}
                    <div className="mt-3"><Button size="sm" variant="outline" className="gap-1" onClick={() => setTab("share")}><QrCode className="h-4 w-4" />{tr("رابط وQR المتجر")}</Button></div>
                  </div>
                : <div className="space-y-3">
                    {orders.map((order) => (
                      <article key={order.id} className={`rounded-xl border bg-white p-3 shadow-sm ${activeOrderId === order.id ? "ring-2 ring-emerald-500" : ""}`}>
                        <header className="flex flex-wrap items-center gap-2">
                          <b className="text-slate-800">#{order.id} · {order.customer_name}</b>
                          <a href={`tel:${order.phone}`} dir="ltr" className="inline-flex items-center gap-1 text-sm text-sky-700"><Phone className="h-3.5 w-3.5" />{order.phone}</a>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_TONE[order.status]}`}>{tr(STATUS_LABEL[order.status])}</span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{order.fulfillment === "delivery" ? <><Bike className="h-3.5 w-3.5" />{tr("توصيل")}</> : <><Store className="h-3.5 w-3.5" />{tr("استلام")}</>}</span>
                          <span className="ms-auto text-xs text-slate-400">{tr("منذ {0} دقيقة", minutesAgo(order.created_at))}</span>
                        </header>
                        {order.fulfillment === "delivery" && order.address && <p className="mt-1 text-xs text-slate-600">{tr("العنوان")}: {order.address}</p>}
                        <ul className="mt-2 space-y-0.5 text-sm">
                          {order.lines.map((line, index) => (
                            <li key={index} className="flex gap-2"><span className="font-bold tabular-nums">{line.quantity}×</span><span className="flex-1">{line.name}{line.addons?.length ? ` (${line.addons.map((addon) => addon.value).join("، ")})` : ""}{line.note ? <em className="text-xs text-amber-700"> — {line.note}</em> : null}</span><span className="tabular-nums text-slate-500">{money(line.price * line.quantity)}</span></li>
                          ))}
                        </ul>
                        {order.note && <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">{order.note}</p>}
                        <footer className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2">
                          <b className="text-sm">{tr("الإجمالي")}: {money(order.total)}</b>
                          <div className="ms-auto flex flex-wrap gap-1.5">
                            <Button size="sm" disabled={working === order.id} onClick={() => void loadIntoCart(order)} className="gap-1 bg-emerald-600 text-white hover:bg-emerald-700">{working === order.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingBag className="h-4 w-4" />}{order.status === "pending" ? tr("قبول وتحميل في الفاتورة") : tr("تحميل في الفاتورة")}</Button>
                            {order.status !== "ready" && <Button size="sm" variant="outline" disabled={working === order.id} onClick={() => void run(order.id, async () => { await post({ action: "ready", id: order.id }) })} className="gap-1"><PackageCheck className="h-4 w-4" />{order.fulfillment === "delivery" ? tr("خرج للتوصيل") : tr("جاهز للاستلام")}</Button>}
                            <Button size="sm" variant="ghost" disabled={working === order.id} onClick={() => { setReason(""); setRejecting(order) }} className="gap-1 text-rose-600"><X className="h-4 w-4" />{tr("رفض")}</Button>
                          </div>
                        </footer>
                      </article>
                    ))}
                    <p className="text-center text-xs text-slate-400">{tr("الطلب المحمّل يُغلق «تم التسليم» تلقائياً عند حفظ الفاتورة")}</p>
                  </div>}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!rejecting} onOpenChange={(value) => { if (!value) setRejecting(null) }}>
        <DialogContent dir={appDir()} className="max-w-md">
          <DialogTitle>{tr("رفض طلب #{0}", rejecting?.id || "")}</DialogTitle>
          <DialogDescription>{tr("يظهر السبب للزبون على صفحة طلبه")}</DialogDescription>
          <Input value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} placeholder={tr("مثال: الصنف غير متوفر حالياً")} autoFocus />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRejecting(null)}>{tr("إلغاء")}</Button>
            <Button className="bg-rose-600 text-white hover:bg-rose-700" onClick={() => { const order = rejecting!; setRejecting(null); void run(order.id, async () => { await post({ action: "reject", id: order.id, reason }) }) }}>{tr("رفض الطلب")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

function StoreShare({ store, onSave, onRegenerate, busy }: { store: StoreInfo | null; onSave: (body: { online_ordering: boolean; online_delivery: boolean; note: string }) => void; onRegenerate: () => void; busy: boolean }) {
  const [enabled, setEnabled] = useState(false)
  const [delivery, setDelivery] = useState(false)
  const [note, setNote] = useState("")
  const [qr, setQr] = useState("")
  const [copied, setCopied] = useState(false)
  useEffect(() => { if (store) { setEnabled(store.online_ordering); setDelivery(store.online_delivery); setNote(store.note) } }, [store])
  const url = store ? `${window.location.origin}${store.path}` : ""
  useEffect(() => { if (url) void qrDataUrl(url).then(setQr).catch(() => setQr("")) }, [url])
  if (!store) return <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>
  const dirty = enabled !== store.online_ordering || delivery !== store.online_delivery || note !== store.note
  const shareText = `${tr("اطلب الآن أونلاين من متجرنا")} 🛍️\n${url}`

  const printPoster = async () => {
    const companyResponse = await fetch("/api/settings/pos-receipt", { cache: "no-store" }).catch(() => null)
    const company = companyResponse?.ok ? (await companyResponse.json().catch(() => ({})))?.company || {} : {}
    const esc = (value: string) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string))
    const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>QR</title><style>
      @page{size:A4;margin:12mm}body{margin:0;font-family:Cairo,"Segoe UI",Tahoma,sans-serif;color:#064e3b}
      .poster{height:265mm;border:2mm solid #065f46;border-radius:10mm;padding:12mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;text-align:center;background:linear-gradient(#fff,#ecfdf5)}
      .logo{max-height:30mm;max-width:90mm;object-fit:contain}.company{font-size:26pt;font-weight:900}
      .title{font-size:34pt;font-weight:900;line-height:1.2}.qr{width:120mm;height:120mm}.cta{font-size:16pt;font-weight:700}.url{font-size:10pt;color:#059669;direction:ltr}
    </style></head><body><section class="poster">
      ${company.logo ? `<img class="logo" src="${esc(String(company.logo))}" alt="">` : ""}
      <div class="company">${esc(String(company.name || ""))}</div>
      <div class="title">${esc(tr("اطلب أونلاين"))}</div>
      <img class="qr" src="${qr}" alt="">
      <div class="cta">${esc(tr("امسح الرمز بكاميرا الجوال واطلب من بيتك"))}<br>${esc(delivery ? tr("استلام من المحل أو توصيل") : tr("استلام من المحل"))}</div>
      <div class="url">${esc(url)}</div>
    </section></body></html>`
    const frame = document.createElement("iframe")
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;left:-9999px"
    document.body.appendChild(frame)
    const doc = frame.contentDocument!
    doc.open(); doc.write(html); doc.close()
    await Promise.all(Array.from(doc.images).map((img) => img.complete ? null : new Promise((resolve) => { img.onload = img.onerror = resolve })))
    frame.contentWindow?.focus(); frame.contentWindow?.print()
    window.setTimeout(() => frame.remove(), 60_000)
  }

  return (
    <div className="grid min-w-0 gap-5 md:grid-cols-[minmax(0,1fr)_240px]">
      <div className="min-w-0 space-y-4">
        <div className="space-y-3 rounded-xl border p-4">
          <label className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 font-semibold"><Globe className="h-4 w-4 text-emerald-600" />{tr("تفعيل الطلب أونلاين لهذه النقطة")}</span><Switch checked={enabled} onCheckedChange={setEnabled} /></label>
          <label className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 font-semibold"><Bike className="h-4 w-4 text-emerald-600" />{tr("السماح بالتوصيل (الزبون يكتب عنوانه)")}</span><Switch checked={delivery} onCheckedChange={setDelivery} /></label>
          <Input value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} placeholder={tr("ملاحظة تظهر للزبون (مثال: التوصيل داخل المدينة فقط)")} />
          <p className="text-xs text-slate-500">{tr("الأصناف والأسعار من فئة سعر نقطة البيع ومستودعها؛ الأصناف النافدة لا تظهر إلا إن سُمح بالرصيد السالب.")}</p>
          <Button disabled={!dirty || busy} onClick={() => onSave({ online_ordering: enabled, online_delivery: delivery, note })} className="gap-1 bg-emerald-600 text-white hover:bg-emerald-700">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{tr("حفظ")}</Button>
        </div>
        <div className="space-y-2 rounded-xl border p-4">
          <h3 className="font-semibold">{tr("رابط المتجر — للنشر على فيسبوك وواتساب")}</h3>
          {!store.online_ordering && <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">{tr("فعّل الطلب أونلاين أولاً وإلا يظهر للزبون أن الطلب غير متاح")}</p>}
          <pre dir="ltr" className="whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-2 text-xs">{url}</pre>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="gap-1" onClick={() => { void navigator.clipboard.writeText(shareText).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000) }) }}><Copy className="h-4 w-4" />{copied ? tr("تم النسخ") : tr("نسخ للنشر")}</Button>
            <Button size="sm" variant="outline" className="gap-1" onClick={() => window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`, "_blank", "noopener")}><Globe className="h-4 w-4" />{tr("مشاركة على فيسبوك")}</Button>
            <Button size="sm" variant="outline" className="gap-1" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(shareText)}`, "_blank", "noopener")}><Phone className="h-4 w-4" />{tr("واتساب")}</Button>
            <Button size="sm" variant="ghost" className="gap-1" onClick={() => window.open(url, "_blank", "noopener")}><ExternalLink className="h-4 w-4" />{tr("فتح الصفحة")}</Button>
          </div>
          <Button size="sm" variant="ghost" disabled={busy} className="gap-1 text-amber-700" onClick={() => { if (window.confirm(tr("إنشاء رابط جديد؟ الرابط وQR المنشوران سابقاً يتوقفان عن العمل."))) onRegenerate() }}><RefreshCw className="h-4 w-4" />{tr("رابط جديد (إبطال القديم)")}</Button>
        </div>
      </div>
      <div className="flex flex-col items-center gap-2 rounded-xl border bg-emerald-50/40 p-4">
        {qr ? <img src={qr} alt="QR" className="w-full rounded-lg bg-white p-2" /> : <Loader2 className="h-6 w-6 animate-spin" />}
        <a href={qr} download="store-qr.png" className="inline-flex w-full items-center justify-center gap-1 rounded-md border bg-white px-3 py-1.5 text-sm font-semibold"><Download className="h-4 w-4" />{tr("تنزيل QR")}</a>
        <Button size="sm" variant="outline" className="w-full gap-1" disabled={!qr} onClick={() => void printPoster()}><Printer className="h-4 w-4" />{tr("طباعة ملصق QR")}</Button>
      </div>
    </div>
  )
}
