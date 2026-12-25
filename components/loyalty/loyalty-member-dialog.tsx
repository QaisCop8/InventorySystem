"use client"

// اختيار عضو النقاط الذهبية في الكاشير والمطعم (lib/loyalty.ts): بحث بالجوال أو مسح/إدخال رقم البطاقة، عرض الرصيد والمستوى،
// وتسجيل سريع إن لم يوجد. العضو المختار يُرسل مع الفاتورة (loyalty_member_id) فيكسب نقاطاً، ويُتيح طريقة الدفع «النقاط الذهبية».
import { useEffect, useRef, useState } from "react"
import { CreditCard, Crown, Loader2, Search, UserPlus, X } from "lucide-react"
import { tr, appDir } from "@/lib/i18n"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { LoyaltyCardShare } from "@/components/loyalty/loyalty-card-share"

export type LoyaltyConfig = { enabled: boolean; program_name: string; point_value: number; min_redeem_points: number; max_redeem_percent: number; earn_amount: number; earn_points: number; can_redeem: boolean }
export type LoyaltyMemberInfo = {
  id: number; name: string; phone: string; card_number: string; points_balance: number; value: number; tier: string; multiplier: number
  can_redeem: boolean; next_tier: { name: string; remaining: number } | null; expiring_soon: { points: number; first_date: string } | null
}

let configCache: Promise<LoyaltyConfig | null> | null = null
/** إعدادات النقاط الذهبية العامة (مرة لكل تحميل صفحة) — null إن كان البرنامج غير مفعل أو دون اتصال. */
export function useLoyaltyConfig() {
  const [config, setConfig] = useState<LoyaltyConfig | null>(null)
  useEffect(() => {
    if (!configCache) configCache = fetch("/api/loyalty/lookup?config=1", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null).then((data) => data?.config?.enabled ? data.config as LoyaltyConfig : null)
      .catch(() => { configCache = null; return null })
    let alive = true
    void configCache.then((value) => { if (alive) setConfig(value) })
    return () => { alive = false }
  }, [])
  return config
}

/** أقصى ما يُدفع بالنقاط لفاتورة: رصيد العضو بقيمته، ونسبة الفاتورة المسموحة. 0 إن كان الرصيد دون الحد الأدنى. */
export function loyaltyRedeemCap(member: LoyaltyMemberInfo | null, config: LoyaltyConfig | null, total: number) {
  if (!member || !config?.can_redeem || !member.can_redeem) return 0
  return Math.max(0, Math.floor(Math.min(member.points_balance * config.point_value, total * config.max_redeem_percent / 100) * 100) / 100)
}

export function LoyaltyMemberDialog({ open, onOpenChange, member, onSelect, config }: {
  open: boolean; onOpenChange: (open: boolean) => void; member: LoyaltyMemberInfo | null; onSelect: (member: LoyaltyMemberInfo | null) => void; config: LoyaltyConfig | null
}) {
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<LoyaltyMemberInfo | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [register, setRegister] = useState<{ name: string; phone: string } | null>(null)
  const [shareFor, setShareFor] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [cardNote, setCardNote] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!open) return
    setQuery(""); setFound(null); setNotFound(false); setRegister(null); setError(""); setShareFor(0)
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [open])

  const search = async () => {
    const q = query.trim()
    if (q.length < 4) { setError(tr("أدخل رقم الجوال أو رقم البطاقة")); return }
    setBusy(true); setError(""); setFound(null); setNotFound(false)
    try {
      const response = await fetch(`/api/loyalty/lookup?q=${encodeURIComponent(q)}`, { cache: "no-store" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(data?.error || tr("تعذر البحث")))
      if (data.member) setFound(data.member)
      else { setNotFound(true); if (/^[\d+\s-]{9,}$/.test(q)) setRegister({ name: "", phone: q }) }
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر البحث — يلزم اتصال بالإنترنت")) } finally { setBusy(false) }
  }

  const create = async () => {
    if (!register) return
    setBusy(true); setError("")
    try {
      const response = await fetch("/api/loyalty/lookup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(register) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(data?.error || tr("تعذر التسجيل")))
      setFound(data.member); setRegister(null); setNotFound(false)
      setCardNote(data?.card_sent ? tr("أُرسلت البطاقة الرقمية إلى واتساب العضو") : "")
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) } finally { setBusy(false) }
  }

  const choose = (value: LoyaltyMemberInfo | null) => { onSelect(value); onOpenChange(false) }
  const shown = found || (!notFound && !register ? member : null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-md">
        <DialogTitle className="flex items-center gap-2"><Crown className="h-5 w-5 text-amber-500" />{config?.program_name || tr("عضو النقاط الذهبية")}</DialogTitle>
        <DialogDescription>{tr("ابحث برقم الجوال أو امسح بطاقة النقاط الذهبية. العضو يكسب نقاطاً على هذه الفاتورة ويمكنه الدفع بنقاطه.")}</DialogDescription>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void search() }}>
          <Input ref={inputRef} dir="ltr" inputMode="tel" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("الجوال أو رقم البطاقة")} />
          <Button type="submit" disabled={busy} className="gap-1">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{tr("بحث")}</Button>
        </form>
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        {cardNote && found && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">{cardNote}</p>}
        {notFound && !register && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{tr("لا يوجد عضو بهذا الرقم")}</p>}
        {register && (
          <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
            <p className="text-sm font-bold text-emerald-800">{tr("تسجيل عضو جديد")}</p>
            <Input value={register.name} onChange={(event) => setRegister({ ...register, name: event.target.value })} placeholder={tr("اسم العميل")} />
            <Input dir="ltr" inputMode="tel" value={register.phone} onChange={(event) => setRegister({ ...register, phone: event.target.value })} placeholder="059xxxxxxx" />
            <Button type="button" onClick={() => void create()} disabled={busy} className="w-full gap-1 bg-emerald-700 text-white hover:bg-emerald-800"><UserPlus className="h-4 w-4" />{tr("تسجيل واختيار")}</Button>
          </div>
        )}
        {shown && (
          <div className="space-y-2 rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-white p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-base font-extrabold">{shown.name || shown.phone}</p>
                <p className="text-xs text-slate-500" dir="ltr">{shown.phone} · {shown.card_number}</p>
              </div>
              {shown.tier && <span className="rounded-full bg-amber-500 px-3 py-1 text-xs font-bold text-white">{shown.tier}</span>}
            </div>
            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="rounded-xl bg-white p-2 ring-1 ring-amber-100"><p className="text-[11px] text-slate-500">{tr("النقاط")}</p><p className="text-xl font-black tabular-nums">{shown.points_balance}</p></div>
              <div className="rounded-xl bg-white p-2 ring-1 ring-amber-100"><p className="text-[11px] text-slate-500">{tr("قيمتها")}</p><p className="text-xl font-black tabular-nums text-emerald-700">{shown.value.toFixed(2)}</p></div>
            </div>
            {shown.expiring_soon && <p className="text-xs text-amber-700">{tr("{0} نقطة تنتهي بتاريخ {1}", shown.expiring_soon.points, shown.expiring_soon.first_date)}</p>}
            {shown.next_tier && <p className="text-xs text-slate-500">{tr("باقي {0} مشتريات للمستوى {1}", shown.next_tier.remaining, shown.next_tier.name)}</p>}
            {!shown.can_redeem && config && <p className="text-xs text-slate-500">{tr("الصرف متاح من {0} نقطة", config.min_redeem_points)}</p>}
            <div className="flex gap-2 pt-1">
              {found && <Button type="button" onClick={() => choose(found)} className="flex-1 bg-emerald-700 text-white hover:bg-emerald-800">{tr("اختيار العضو")}</Button>}
              <Button type="button" variant="outline" onClick={() => setShareFor(shareFor === shown.id ? 0 : shown.id)} className="gap-1" title={tr("البطاقة الرقمية")}><CreditCard className="h-4 w-4" />{tr("البطاقة")}</Button>
              {member && member.id === shown.id && <Button type="button" variant="outline" onClick={() => choose(null)} className="gap-1 text-rose-700"><X className="h-4 w-4" />{tr("إزالة من الفاتورة")}</Button>}
            </div>
            {shareFor === shown.id && <div className="border-t border-amber-200 pt-3"><LoyaltyCardShare memberId={shown.id} /></div>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
