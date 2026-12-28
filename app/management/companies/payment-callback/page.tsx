"use client"

import { tr, appDir } from "@/lib/i18n"
import { Suspense, useEffect, useState } from "react"
import { useSearchParams } from "next/navigation"
import { ArrowLeft, CheckCircle2, Loader2, XCircle } from "lucide-react"

// رابط العودة من صفحة الدفع (لحظة): ?reference=... — التحقق الفعلي يتم بالخادم لدى لحظة ثم تُنشأ قاعدة الشركة.
type Result =
  | { kind: "checking" }
  | { kind: "approved"; companyName: string }
  | { kind: "provisioning" }
  | { kind: "unpaid"; message: string }
  | { kind: "error"; message: string }

function PaymentCallback() {
  const params = useSearchParams()
  const reference = params.get("reference") || params.get("trxref") || ""
  const [result, setResult] = useState<Result>({ kind: "checking" })

  const verify = async () => {
    setResult({ kind: "checking" })
    try {
      const response = await fetch("/api/management/payments/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reference }) })
      const data = await response.json().catch(() => ({}))
      if (response.status === 401) { window.location.href = "/management/login"; return }
      if (!response.ok) { setResult({ kind: "error", message: data.error || tr("تعذّر التحقق من الدفع") }); return }
      if (data.status === "approved") setResult({ kind: "approved", companyName: data.companyName || "" })
      else if (data.status === "provisioning" || data.status === "failed") {
        // الدفع مؤكَّد والاعتماد يجري بالخلفية ⇒ "شركاتي" تعرض "جاري اعتماد الشركة" (أو "اعادة المحاولة" عند الفشل)
        setResult({ kind: "provisioning" })
        window.setTimeout(() => { window.location.href = "/management/companies" }, 1200)
      } else setResult({ kind: "unpaid", message: data.message || tr("لم تكتمل عملية الدفع") })
    } catch {
      setResult({ kind: "error", message: tr("تعذّر الاتصال بالخادم") })
    }
  }

  useEffect(() => {
    if (!reference) { setResult({ kind: "error", message: tr("مرجع الدفع غير موجود في الرابط") }); return }
    void verify()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference])

  return (
    <main dir={appDir()} className="grid min-h-screen place-items-center bg-background text-foreground px-5 py-10">
      <div className="w-full rounded-xl border bg-card shadow-sm max-w-md p-8 text-center">
        {result.kind === "checking" || result.kind === "provisioning" ? (
          <>
            <Loader2 className="mx-auto h-14 w-14 animate-spin text-emerald-700" />
            <h1 className="mt-5 text-2xl font-bold">{result.kind === "checking" ? tr("جاري التحقق من الدفع…") : tr("تم الدفع — جاري إنشاء شركتك…")}</h1>
            <p className="mt-2 text-sm leading-7 text-muted-foreground">{result.kind === "checking" ? tr("نتأكد من عملية الدفع لدى بوابة لحظة.") : tr("يتم تجهيز قاعدة بيانات الشركة، قد يستغرق ذلك دقيقة.")}</p>
          </>
        ) : result.kind === "approved" ? (
          <>
            <span className="mx-auto grid h-20 w-20 place-items-center rounded-xl bg-emerald-700 shadow-sm"><CheckCircle2 className="h-10 w-10 text-white" /></span>
            <h1 className="mt-6 text-2xl font-bold">{tr("تم الدفع وإنشاء الشركة 🎉")}</h1>
            <p className="mt-2 text-sm leading-7 text-muted-foreground">{tr("شركة ")}<b className="text-foreground">{result.companyName}</b>{tr(" جاهزة، واشتراكها ساري لمدة سنة.")}</p>
            <a href="/management/companies" className="mt-7 inline-flex rounded-lg bg-emerald-700 hover:bg-emerald-800 h-12 w-full items-center justify-center gap-2 text-sm font-bold text-white">{tr("الذهاب إلى شركاتي")}<ArrowLeft className="h-4 w-4" /></a>
          </>
        ) : (
          <>
            <XCircle className="mx-auto h-14 w-14 text-rose-600" />
            <h1 className="mt-5 text-2xl font-bold">{result.kind === "unpaid" ? tr("لم يكتمل الدفع") : tr("تعذّر التحقق")}</h1>
            <p className="mt-2 text-sm leading-7 text-muted-foreground">{result.message}</p>
            <div className="mt-7 grid gap-2">
              <a href="/management/companies" className="inline-flex rounded-lg bg-emerald-700 hover:bg-emerald-800 h-12 items-center justify-center gap-2 text-sm font-bold text-white">{tr("العودة إلى شركاتي")}<ArrowLeft className="h-4 w-4" /></a>
            </div>
          </>
        )}
        {reference && <p className="mt-6 text-[11px] text-slate-500" dir="ltr">{reference}</p>}
      </div>
    </main>
  )
}

export default function PaymentCallbackPage() {
  return <Suspense fallback={null}><PaymentCallback /></Suspense>
}
