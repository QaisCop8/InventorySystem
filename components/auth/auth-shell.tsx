"use client"

import { tr, appDir } from "@/lib/i18n"
import type { CSSProperties, ReactNode } from "react"
import { CheckCircle2, ShieldCheck } from "lucide-react"
import { PoweredBy } from "@/components/brand/powered-by"

// The app sets `[dir="rtl"] input { direction: rtl }` globally; inline direction wins so Latin email/password
// typing keeps the caret after the last character.
export const ltrInputStyle: CSSProperties = { direction: "ltr", unicodeBidi: "plaintext", textAlign: "left" }

/**
 * الإطار الموحّد لشاشات الدخول وإنشاء الحساب واستعادة كلمة المرور (2026-12-23):
 * لوحة هوية خضراء داكنة (ألوان نون/الصبّاح) + جهة نموذج بيضاء هادئة. أصناف .au-* مشتركة للحقول والأزرار.
 */
const css = `
.au-root{min-height:100vh;display:grid;background:#f5f7f6;color:#14231c;font-family:var(--font-family-custom,"IBM Plex Sans Arabic"),system-ui,sans-serif}
@media (min-width:1024px){.au-root{grid-template-columns:minmax(0,1fr) minmax(420px,44%)}}
.au-brand{position:relative;overflow:hidden;color:#eaf4ee;background:
  radial-gradient(80% 60% at 100% 0%,rgba(132,184,92,.28),transparent 60%),
  radial-gradient(70% 60% at 0% 100%,rgba(20,120,90,.35),transparent 65%),
  linear-gradient(160deg,#123d2b 0%,#0e3324 55%,#0a2a1d 100%)}
.au-brand::before{content:"";position:absolute;inset:0;opacity:.07;background-image:linear-gradient(#fff 1px,transparent 1px),linear-gradient(90deg,#fff 1px,transparent 1px);background-size:44px 44px;
  mask-image:radial-gradient(75% 75% at 60% 40%,#000,transparent);-webkit-mask-image:radial-gradient(75% 75% at 60% 40%,#000,transparent)}
.au-ring{position:absolute;border-radius:9999px;border:1px solid rgba(190,225,160,.16)}
.au-feature{display:flex;gap:14px;align-items:flex-start;padding:14px 16px;border-radius:14px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08)}
.au-feature-ic{display:grid;place-items:center;width:38px;height:38px;flex:none;border-radius:11px;background:rgba(163,212,120,.14);color:#b9e08f}
.au-panel{display:flex;flex-direction:column;min-height:100vh;background:#fff;box-shadow:0 0 0 1px #e6ebe8}
.au-form{width:100%;max-width:400px}
.au-label{display:block;margin-bottom:6px;font-size:13px;font-weight:700;color:#33443b}
.au-field{height:44px;width:100%;border-radius:10px;border:1px solid #d9e1dc;background:#fbfcfb;font-size:14.5px;color:#14231c;outline:none;transition:border-color .15s,box-shadow .15s,background .15s}
.au-field::placeholder{color:#a3ada7}
.au-field:hover{border-color:#c3cec7}
.au-field:focus{border-color:#1f7a4d;background:#fff;box-shadow:0 0 0 3px rgba(31,122,77,.14)}
.au-field.is-bad{border-color:#e08a8a}
.au-field:-webkit-autofill{-webkit-text-fill-color:#14231c;box-shadow:0 0 0 40px #fbfcfb inset}
.au-ic{pointer-events:none;position:absolute;top:50%;width:17px;height:17px;transform:translateY(-50%);color:#8a978f}
.au-eye{position:absolute;top:50%;display:grid;place-items:center;width:34px;height:34px;transform:translateY(-50%);border-radius:8px;color:#7b8880;transition:background .15s,color .15s}
.au-eye:hover{background:#eef2ef;color:#14231c}
.au-btn{display:flex;height:46px;width:100%;align-items:center;justify-content:center;gap:8px;border-radius:10px;background:#1a6a43;color:#fff;font-size:14.5px;font-weight:800;
  box-shadow:0 1px 0 rgba(255,255,255,.15) inset,0 8px 18px -10px rgba(26,106,67,.8);transition:background .15s,transform .1s}
.au-btn:hover:not(:disabled){background:#155b39}
.au-btn:active:not(:disabled){transform:translateY(1px)}
.au-btn:disabled{opacity:.65;cursor:not-allowed}
.au-btn-ghost{display:flex;height:42px;align-items:center;justify-content:center;gap:6px;border-radius:10px;border:1px solid #d9e1dc;background:#fff;color:#33443b;font-size:13.5px;font-weight:700;transition:background .15s,border-color .15s}
.au-btn-ghost:hover:not(:disabled){background:#f3f6f4;border-color:#c3cec7}
.au-btn-ghost:disabled{opacity:.55;cursor:not-allowed}
.au-link{font-weight:700;color:#1a6a43}
.au-link:hover{color:#124f31;text-decoration:underline}
.au-seg{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:11px;background:#eef2ef}
.au-seg button{height:36px;border-radius:8px;font-size:13.5px;font-weight:700;color:#66746c;transition:background .15s,color .15s}
.au-seg button[aria-selected="true"]{background:#fff;color:#1a6a43;box-shadow:0 1px 2px rgba(20,35,28,.12)}
.au-alert{display:flex;gap:8px;align-items:flex-start;padding:10px 12px;border-radius:10px;font-size:13px;font-weight:600;line-height:1.6}
.au-alert.is-error{background:#fdf1f1;color:#a12f2f;border:1px solid #f3d0d0}
.au-alert.is-ok{background:#eef8f2;color:#1a6a43;border:1px solid #cfe9da}
.au-alert.is-warn{background:#fdf7ea;color:#7a5410;border:1px solid #f0dfb5}
.au-steps{display:flex;align-items:center;gap:8px}
.au-step{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:700;color:#97a39c;white-space:nowrap}
.au-step b{display:grid;place-items:center;width:22px;height:22px;border-radius:9999px;background:#eef2ef;font-size:11px}
.au-step.is-on{color:#1a6a43}.au-step.is-on b{background:#1a6a43;color:#fff}
.au-step.is-done{color:#1a6a43}.au-step.is-done b{background:#d7efe1;color:#1a6a43}
.au-step-line{flex:1;height:1px;min-width:12px;background:#e1e7e3}
.au-otp{height:54px;width:100%;border-radius:12px;border:1px solid #d9e1dc;background:#fbfcfb;text-align:center;font-size:26px;font-weight:800;letter-spacing:.55em;color:#14231c;outline:none}
.au-otp:focus{border-color:#1f7a4d;background:#fff;box-shadow:0 0 0 3px rgba(31,122,77,.14)}
@keyframes au-in{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
.au-in{animation:au-in .45s cubic-bezier(.2,.8,.2,1) both}
@media (prefers-reduced-motion:reduce){.au-root *{animation:none!important;transition:none!important}}
`

export type AuthFeature = { icon: React.ComponentType<{ className?: string }>; title: string; text: string }

export function AuthShell({ badge, title, accent, text, features, children }: {
  badge: string
  title: string
  accent: string
  text: string
  features: AuthFeature[]
  children: ReactNode
}) {
  return <main dir={appDir()} className="au-root">
    <style dangerouslySetInnerHTML={{ __html: css }} />

    <aside className="au-brand hidden lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
      <span className="au-ring -end-40 -top-40 h-[520px] w-[520px]" aria-hidden="true" />
      <span className="au-ring -end-20 -top-20 h-[360px] w-[360px]" aria-hidden="true" />
      <span className="au-ring -bottom-56 -start-40 h-[480px] w-[480px]" aria-hidden="true" />

      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/noonerp-logo-dark.png?v=6" alt="noon ERP" style={{ width: 170, height: "auto" }} />
      </div>

      <div className="au-in relative max-w-xl">
        <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-semibold text-[#c9e6ad]">
          <CheckCircle2 className="h-3.5 w-3.5" />{badge}
        </p>
        <h1 className="text-[2.6rem] font-extrabold leading-[1.25] text-white xl:text-5xl">
          {title}<br /><span className="text-[#b9e08f]">{accent}</span>
        </h1>
        <p className="mt-5 max-w-md text-[15px] leading-8 text-[#bcd3c5]">{text}</p>
      </div>

      <div className="au-in relative grid max-w-xl gap-3 [animation-delay:.1s]">
        {features.map(item => <div key={item.title} className="au-feature">
          <span className="au-feature-ic"><item.icon className="h-[18px] w-[18px]" /></span>
          <span><b className="block text-sm text-white">{item.title}</b><span className="text-[13px] leading-6 text-[#a9c2b3]">{item.text}</span></span>
        </div>)}
      </div>
    </aside>

    <section className="au-panel">
      <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 sm:px-10">
        <div className="mb-8 lg:hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/noonerp-logo.png?v=6" alt="noon ERP" style={{ width: 150, height: "auto" }} />
        </div>
        <div className="au-form au-in">{children}</div>
      </div>
      <footer className="flex flex-col items-center gap-1.5 pb-6 text-xs text-[#7b8880]">
        <span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-[#1a6a43]" />{tr("اتصال مشفّر · ")}<span dir="ltr">Noon ERP</span></span>
        <PoweredBy />
      </footer>
    </section>
  </main>
}

export function AuthAlert({ tone, children }: { tone: "error" | "ok" | "warn"; children: ReactNode }) {
  return <div role={tone === "ok" ? "status" : "alert"} className={`au-alert is-${tone}`}>{children}</div>
}

export function AuthHeading({ title, text }: { title: string; text?: ReactNode }) {
  return <div className="mb-7">
    <h2 className="text-[1.65rem] font-extrabold leading-tight text-[#14231c]">{title}</h2>
    {text && <p className="mt-1.5 text-sm leading-6 text-[#66746c]">{text}</p>}
  </div>
}
