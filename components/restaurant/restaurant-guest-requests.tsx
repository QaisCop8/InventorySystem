"use client"

// طلبات الزبائن من QR الطاولة (lib/restaurant-guest-orders.ts) في شاشة المطعم: زر عائم بعدد الطلبات المعلقة (يومض مع صوت
// عند وصول طلب جديد) ونافذة بها لكل طلب: قبول وإرسال للمطبخ / فتح للتعديل / رفض، ولنداء النادل وطلب الحساب: «تم».
import { useCallback, useEffect, useRef, useState } from "react"
import { Bell, Check, ChefHat, Pencil, QrCode, Receipt, X } from "lucide-react"
import { tr, appDir } from "@/lib/i18n"
import { playPosBeep } from "@/lib/pos-beeps"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"

export type GuestRequestLine = { product_id: number; name: string; unit_id: number | null; unit_name: string; price: number; quantity: number; note: string; addons: { group: string; value: string }[] }
export type GuestRequest = {
  id: number; kind: "order" | "waiter" | "bill"; table_id: number; table_name: string; location_id: number; location_name: string
  lines: GuestRequestLine[]; total: number; note: string | null; created_at: string
  /** طلب سفري من رابط الموقع (table_id = 0): اسم الزبون وجواله */
  customer_name?: string | null; phone?: string | null
}

const POLL_MS = 15_000
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2)
const minutesAgo = (value: string) => Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60_000))

export function GuestRequestsButton({ onAccept, busy, variant = "floating" }: {
  /** header: زر في رأس شاشة الطاولات (بجانب «سفري جديد»)؛ floating: عائم داخل شاشة الطلب */
  variant?: "header" | "floating"
  /** mode=send: فتح الطاولة وإرسال الأسطر للمطبخ مباشرة؛ edit: فتح الطاولة والأسطر في السلة للمراجعة */
  onAccept: (request: GuestRequest, mode: "send" | "edit") => Promise<void>
  busy: boolean
}) {
  const [requests, setRequests] = useState<GuestRequest[]>([])
  const [open, setOpen] = useState(false)
  const [rejecting, setRejecting] = useState<GuestRequest | null>(null)
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [working, setWorking] = useState(0)
  const seen = useRef<Set<number> | null>(null)

  const load = useCallback(async () => {
    const response = await fetch("/api/restaurant/guest-requests", { cache: "no-store" }).catch(() => null)
    if (!response?.ok) return
    const data = await response.json().catch(() => null)
    const rows: GuestRequest[] = Array.isArray(data?.requests) ? data.requests : []
    // صوت عند وصول طلب لم يُرَ من قبل (ليس عند أول تحميل)
    if (seen.current && rows.some((row) => !seen.current!.has(row.id))) playPosBeep("noPrice")
    seen.current = new Set(rows.map((row) => row.id))
    setRequests(rows)
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load() }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load])

  const post = async (body: Record<string, unknown>) => {
    const response = await fetch("/api/restaurant/guest-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(String(data?.error || tr("تعذر تنفيذ العملية")))
    return data
  }

  const run = async (request: GuestRequest, task: () => Promise<unknown>) => {
    setWorking(request.id); setError("")
    try { await task() } catch (err) { setError(err instanceof Error ? err.message : String(err)) } finally { setWorking(0); void load() }
  }

  const accept = (request: GuestRequest, mode: "send" | "edit") => run(request, async () => { setOpen(false); await onAccept(request, mode) })
  const done = (request: GuestRequest) => run(request, () => post({ action: "done", id: request.id }))
  const reject = () => {
    const request = rejecting
    if (!request) return
    setRejecting(null)
    void run(request, () => post({ action: "reject", id: request.id, reason }))
  }

  const orders = requests.filter((row) => row.kind === "order").length
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        title={tr("طلبات الزبائن ونداءات النادل وطلبات الحساب من QR الطاولات")}
        className={variant === "header"
          ? (requests.length
            ? "inline-flex h-10 items-center gap-1.5 rounded-xl bg-orange-600 px-3 text-sm font-bold text-white shadow ring-2 ring-orange-200 animate-[pulse_1.6s_ease-in-out_infinite] hover:bg-orange-700"
            : "inline-flex h-10 items-center gap-1.5 rounded-xl border bg-white px-3 text-sm font-medium text-slate-600 hover:bg-slate-50")
          : (requests.length
            ? "fixed bottom-24 end-5 z-40 flex items-center gap-2 rounded-2xl bg-orange-600 px-4 py-3 text-sm font-extrabold text-white shadow-2xl ring-4 ring-orange-200 animate-[pulse_1.6s_ease-in-out_infinite] hover:bg-orange-700"
            : "hidden")}>
        <QrCode className={variant === "header" ? "h-4 w-4" : "h-5 w-5"} />
        {tr("طلبات الزبائن")}
        <span className={`grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-xs tabular-nums ${requests.length ? "bg-white text-orange-700" : "bg-slate-100 text-slate-500"}`}>{requests.length}</span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir={appDir()} className="flex max-h-[calc(100%-1.5rem)] w-[min(720px,calc(100%-1.5rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
          <div className="shrink-0 border-b px-5 py-3">
            <DialogTitle className="flex items-center gap-2 text-base"><QrCode className="h-5 w-5 text-orange-600" />{tr("طلبات الزبائن (QR)")}</DialogTitle>
            <DialogDescription className="text-xs">{tr("{0} طلب طعام · {1} نداء", orders, requests.length - orders)}</DialogDescription>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
            {!requests.length && <p className="py-10 text-center text-sm text-muted-foreground">{tr("لا توجد طلبات معلقة")}</p>}
            {requests.map((request) => (
              <article key={request.id} className="rounded-xl border bg-white p-3 shadow-sm">
                <header className="mb-2 flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${request.kind === "order" ? "bg-orange-100 text-orange-800" : request.kind === "bill" ? "bg-sky-100 text-sky-800" : "bg-violet-100 text-violet-800"}`}>
                    {request.kind === "order" ? <ChefHat className="h-3.5 w-3.5" /> : request.kind === "bill" ? <Receipt className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
                    {request.kind === "order" ? tr("طلب طعام") : request.kind === "bill" ? tr("طلب الحساب") : tr("استدعاء النادل")}
                  </span>
                  {request.table_id ? <b className="text-sm">{tr("طاولة {0}", request.table_name)}</b> : <b className="text-sm">{tr("سفري — {0}", request.customer_name || "")}{request.phone ? <span className="ms-1 font-normal text-muted-foreground" dir="ltr">{request.phone}</span> : null}</b>}
                  <span className="text-xs text-muted-foreground">{request.location_name} · {tr("منذ {0} د", minutesAgo(request.created_at))}</span>
                  {request.kind === "order" && <b className="ms-auto text-sm tabular-nums">{money(request.total)}</b>}
                </header>
                {request.kind === "order" && (
                  <ul className="mb-2 space-y-1 rounded-lg bg-slate-50 p-2 text-sm">
                    {request.lines.map((line, index) => (
                      <li key={index} className="flex gap-2">
                        <b className="tabular-nums">{line.quantity}×</b>
                        <span className="min-w-0 flex-1">
                          {line.name}
                          {line.addons?.length ? <span className="text-muted-foreground"> — {line.addons.map((addon) => addon.value).join("، ")}</span> : null}
                          {line.note ? <span className="block text-xs text-amber-700">{line.note}</span> : null}
                        </span>
                        <span className="tabular-nums text-muted-foreground">{money(line.price * line.quantity)}</span>
                      </li>
                    ))}
                    {request.note && <li className="border-t pt-1 text-xs text-amber-700">{tr("ملاحظة الزبون: ")}{request.note}</li>}
                  </ul>
                )}
                <div className="flex flex-wrap gap-2">
                  {request.kind === "order" ? (
                    <>
                      <Button size="sm" disabled={busy || working === request.id} onClick={() => void accept(request, "send")} className="gap-1 bg-emerald-600 text-white hover:bg-emerald-700"><Check className="h-4 w-4" />{tr("قبول وإرسال للمطبخ")}</Button>
                      <Button size="sm" variant="outline" disabled={busy || working === request.id} onClick={() => void accept(request, "edit")} className="gap-1"><Pencil className="h-4 w-4" />{tr("فتح للتعديل")}</Button>
                    </>
                  ) : (
                    <Button size="sm" disabled={working === request.id} onClick={() => void done(request)} className="gap-1 bg-emerald-600 text-white hover:bg-emerald-700"><Check className="h-4 w-4" />{tr("تم")}</Button>
                  )}
                  <Button size="sm" variant="outline" disabled={working === request.id} onClick={() => { setReason(""); setRejecting(request) }} className="ms-auto gap-1 border-rose-200 text-rose-700 hover:bg-rose-50"><X className="h-4 w-4" />{request.kind === "order" ? tr("رفض") : tr("تجاهل")}</Button>
                </div>
              </article>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={rejecting !== null} onOpenChange={(value) => { if (!value) setRejecting(null) }}>
        <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-sm">
          <DialogTitle>{rejecting?.table_id ? tr("رفض طلب طاولة {0}", rejecting.table_name) : tr("رفض طلب سفري — {0}", rejecting?.customer_name || "")}</DialogTitle>
          <DialogDescription>{tr("السبب يظهر للزبون على جواله (اختياري)")}</DialogDescription>
          <Input value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRejecting(null)}>{tr("إلغاء")}</Button>
            <Button onClick={reject} className="bg-rose-600 text-white hover:bg-rose-700">{tr("رفض")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
