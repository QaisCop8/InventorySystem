"use client"

import { useClassicGreen } from "@/hooks/use-classic-green"
import { useEffect, useRef, useState } from "react"
import JsBarcode from "jsbarcode"
import { Crown, Loader2, Sparkles, XCircle } from "lucide-react"
import { tr, appDir } from "@/lib/i18n"

type CardData = {
  program_name: string; enabled: boolean; active: boolean
  company: { name: string; phone: string; logo: string }
  name: string; phone_tail: string; card_number: string
  points: number; value: number; tier: string
  next_tier: { name: string; remaining: number } | null
  expiring_soon: { points: number; first_date: string } | null
}

const fmt = (value: number, digits = 2) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: digits })

/** البطاقة الرقمية للنقاط الذهبية (/card/<token>): باركود رقم البطاقة يُمسح عند الكاشير + الرصيد. */
export default function LoyaltyCardView({ token }: { token: string }) {
  useClassicGreen()
  const [data, setData] = useState<CardData | null>(null)
  const [error, setError] = useState("")
  const barcodeRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    let alive = true
    fetch(`/api/portal/loyalty-card/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(String(body?.error || tr("تعذر تحميل البطاقة")))
        if (alive) setData(body)
      })
      .catch((err) => { if (alive) setError(err instanceof Error ? err.message : String(err)) })
    return () => { alive = false }
  }, [token])

  useEffect(() => {
    if (!data || !barcodeRef.current) return
    try {
      JsBarcode(barcodeRef.current, data.card_number, { format: "CODE128", displayValue: false, height: 78, width: 2.4, margin: 0, background: "transparent", lineColor: "#0f172a" })
    } catch { /* رقم غير قابل للترميز: يبقى الرقم المكتوب */ }
  }, [data])

  if (error) {
    return (
      <main dir={appDir()} className="grid min-h-dvh place-items-center bg-[#f3f1ea] p-6 text-center">
        <div className="max-w-sm space-y-3"><XCircle className="mx-auto h-12 w-12 text-rose-500" /><p className="text-lg font-bold text-slate-800">{error}</p></div>
      </main>
    )
  }
  if (!data) return <main className="grid min-h-dvh place-items-center bg-[#f3f1ea]"><Loader2 className="h-8 w-8 animate-spin text-[#14532d]" /></main>

  const inactive = !data.active || !data.enabled
  return (
    <main dir={appDir()} className="min-h-dvh bg-[#f3f1ea] px-4 py-6 text-slate-900">
      <div className="mx-auto w-full max-w-sm space-y-4">
        <section className="relative overflow-hidden rounded-[22px] bg-gradient-to-br from-[#14532d] via-[#166534] to-[#0b3b20] p-5 text-white shadow-xl shadow-emerald-900/25">
          <div className="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full bg-amber-300/15 blur-2xl" />
          <div className="relative flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm text-emerald-100/90">{data.company.name}</p>
              <h1 className="mt-0.5 flex items-center gap-1.5 text-xl font-extrabold text-amber-200"><Crown className="h-5 w-5 shrink-0" />{data.program_name}</h1>
            </div>
            {data.company.logo && <img src={data.company.logo} alt="" className="h-12 w-12 shrink-0 rounded-xl bg-white object-contain p-1" />}
          </div>
          <div className="relative mt-6 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-emerald-100/80">{tr("حامل البطاقة")}</p>
              <p className="truncate text-lg font-bold">{data.name || `••• ${data.phone_tail}`}</p>
            </div>
            {data.tier && <span className="shrink-0 rounded-full bg-amber-300 px-3 py-1 text-xs font-extrabold text-[#3b2a05]">{data.tier}</span>}
          </div>
        </section>

        <section className="rounded-[22px] bg-white p-5 text-center shadow-sm ring-1 ring-black/5">
          {inactive ? (
            <p className="rounded-xl bg-rose-50 px-3 py-3 font-bold text-rose-700">{tr("هذه البطاقة موقوفة حالياً")}</p>
          ) : (
            <>
              <p className="text-sm text-slate-500">{tr("اعرض الباركود للكاشير عند الدفع")}</p>
              <div className="mt-3 rounded-xl bg-white px-2 py-3"><svg ref={barcodeRef} className="mx-auto h-[78px] w-full max-w-[300px]" /></div>
              <p dir="ltr" className="mt-1 font-mono text-xl font-bold tracking-[0.25em]">{data.card_number}</p>
            </>
          )}
        </section>

        <section className="grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
            <p className="text-xs text-slate-500">{tr("رصيد النقاط")}</p>
            <p className="mt-1 text-2xl font-extrabold text-[#14532d]">{fmt(data.points)}</p>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
            <p className="text-xs text-slate-500">{tr("قيمتها")}</p>
            <p className="mt-1 text-2xl font-extrabold text-amber-600">{fmt(data.value)}</p>
          </div>
        </section>

        {(data.next_tier || data.expiring_soon) && (
          <section className="space-y-2 rounded-2xl bg-white p-4 text-sm shadow-sm ring-1 ring-black/5">
            {data.next_tier && <p className="flex items-center gap-2"><Sparkles className="h-4 w-4 shrink-0 text-amber-500" />{tr("باقي {0} للمستوى {1}", fmt(data.next_tier.remaining), data.next_tier.name)}</p>}
            {data.expiring_soon && <p className="text-rose-700">{tr("{0} نقطة تنتهي صلاحيتها في {1}", fmt(data.expiring_soon.points), data.expiring_soon.first_date)}</p>}
          </section>
        )}

        <p className="px-2 text-center text-xs leading-6 text-slate-500">{tr("احفظ هذه الصفحة أو أضفها إلى الشاشة الرئيسية لتجد بطاقتك بسرعة.")}</p>
      </div>
    </main>
  )
}
