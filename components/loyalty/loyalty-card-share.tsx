"use client"

import { useEffect, useState } from "react"
import { Copy, ExternalLink, Loader2, Mail, MessageCircle, MessageSquareText, RefreshCw } from "lucide-react"
import { tr } from "@/lib/i18n"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

type CardLink = { path: string; member: { id: number; name: string; phone: string; card_number: string; email: string }; program_name: string; company_name: string; whatsapp_api?: boolean }

/** رقم واتساب دولي من 05xxxxxxxx: 059/056 (جوال/أوريدو) ⇐ 970، غيرها ⇐ 972. */
function whatsappNumber(phone: string) {
  let digits = String(phone || "").replace(/\D/g, "").replace(/^00/, "")
  if (/^(970|972)\d{9}$/.test(digits)) return digits
  if (/^5\d{8}$/.test(digits)) digits = `0${digits}`
  if (/^05\d{8}$/.test(digits)) return `${/^05[69]/.test(digits) ? "970" : "972"}${digits.slice(1)}`
  return digits
}

async function call(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", headers: { "Content-Type": "application/json" }, ...init })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(String(data?.error || tr("تعذر التنفيذ")))
  return data
}

/** إرسال البطاقة الرقمية لعضو: واتساب (رابط wa.me برسالة جاهزة)، بريد، SMS، نسخ/فتح الرابط. */
export function LoyaltyCardShare({ memberId, canRenew = false }: { memberId: number; canRenew?: boolean }) {
  const [link, setLink] = useState<CardLink | null>(null)
  const [email, setEmail] = useState("")
  const [busy, setBusy] = useState("")
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmRenew, setConfirmRenew] = useState(false)

  const load = async () => {
    try {
      const data: CardLink = await call(`/api/loyalty/members/${memberId}/card`)
      setLink(data); setEmail((current) => current || data.member.email)
    } catch (error) { setStatus({ ok: false, text: error instanceof Error ? error.message : String(error) }) }
  }
  useEffect(() => { setLink(null); setStatus(null); setEmail(""); setConfirmRenew(false); void load() }, [memberId]) // eslint-disable-line react-hooks/exhaustive-deps

  const url = link ? `${window.location.origin}${link.path}` : ""

  const whatsapp = async () => {
    if (!link) return
    // مزوّد واتساب مفعّل ⇐ إرسال مباشر من رقم الشركة بدل فتح محادثة wa.me
    if (link.whatsapp_api) { await send("whatsapp"); return }
    setBusy("whatsapp"); setStatus(null)
    // تُفتح النافذة فوراً (قبل await) كي لا يحجبها المتصفح كنافذة منبثقة
    const popup = window.open("about:blank", "_blank")
    try {
      const data = await call(`/api/loyalty/members/${memberId}/card?url=${encodeURIComponent(url)}`)
      const target = `https://wa.me/${whatsappNumber(link.member.phone)}?text=${encodeURIComponent(data.message)}`
      if (popup) popup.location.href = target; else window.open(target, "_blank")
    } catch (error) { popup?.close(); setStatus({ ok: false, text: error instanceof Error ? error.message : String(error) }) } finally { setBusy("") }
  }

  const send = async (channel: "email" | "sms" | "whatsapp") => {
    if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setStatus({ ok: false, text: tr("أدخل بريداً إلكترونياً صحيحاً") }); return }
    setBusy(channel); setStatus(null)
    try {
      const data = await call(`/api/loyalty/members/${memberId}/card`, { method: "POST", body: JSON.stringify({ action: "send", channel, url, email: email.trim() }) })
      setStatus({ ok: true, text: tr("تم إرسال البطاقة إلى {0}", data.to) })
    } catch (error) { setStatus({ ok: false, text: error instanceof Error ? error.message : String(error) }) } finally { setBusy("") }
  }

  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setStatus({ ok: true, text: tr("تم نسخ رابط البطاقة") }) }
    catch { setStatus({ ok: false, text: tr("تعذر النسخ — انسخ الرابط يدوياً") }) }
  }

  const renew = async () => {
    if (!confirmRenew) { setConfirmRenew(true); return }
    setBusy("renew"); setStatus(null); setConfirmRenew(false)
    try { setLink(await call(`/api/loyalty/members/${memberId}/card`, { method: "POST", body: JSON.stringify({ action: "renew" }) })); setStatus({ ok: true, text: tr("أُنشئ رابط جديد — الرابط القديم لم يعد يعمل") }) }
    catch (error) { setStatus({ ok: false, text: error instanceof Error ? error.message : String(error) }) } finally { setBusy("") }
  }

  if (!link) return status ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{status.text}</p> : <div className="grid h-16 place-items-center"><Loader2 className="h-5 w-5 animate-spin text-emerald-700" /></div>

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <Input dir="ltr" readOnly value={url} className="h-9 flex-1 font-mono text-xs" onFocus={(event) => event.currentTarget.select()} />
        <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" onClick={() => void copy()} title={tr("نسخ")}><Copy className="h-4 w-4" /></Button>
        <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0" onClick={() => window.open(url, "_blank", "noopener")} title={tr("فتح البطاقة")}><ExternalLink className="h-4 w-4" /></Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" onClick={() => void whatsapp()} disabled={busy !== ""} className="gap-1.5 bg-[#1f9d55] text-white hover:bg-[#178246]">
          {busy === "whatsapp" ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />}{link.whatsapp_api ? tr("إرسال واتساب مباشر") : tr("واتساب")}
        </Button>
        <Button type="button" variant="outline" onClick={() => void send("sms")} disabled={busy !== ""} className="gap-1.5">
          {busy === "sms" ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquareText className="h-4 w-4" />}{tr("رسالة SMS")}
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <Input dir="ltr" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={tr("البريد الإلكتروني")} className="h-9 flex-1" />
        <Button type="button" variant="outline" onClick={() => void send("email")} disabled={busy !== ""} className="h-9 shrink-0 gap-1.5">
          {busy === "email" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}{tr("إرسال بالبريد")}
        </Button>
      </div>
      {status && <p role="alert" className={`rounded-lg px-3 py-2 text-sm ${status.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{status.text}</p>}
      {canRenew && (
        <button type="button" onClick={() => void renew()} disabled={busy !== ""} className={`flex items-center gap-1 text-xs ${confirmRenew ? "font-bold text-rose-700" : "text-slate-500 hover:text-slate-700"}`}>
          {busy === "renew" ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          {confirmRenew ? tr("اضغط مرة أخرى للتأكيد: الرابط القديم سيتوقف عن العمل") : tr("رابط جديد (إبطال الرابط القديم إن فُقد الجوال)")}
        </button>
      )}
    </div>
  )
}
