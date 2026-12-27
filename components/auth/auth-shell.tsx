"use client"

import { tr, appDir } from "@/lib/i18n"
import type { CSSProperties, ReactNode } from "react"
import { PoweredBy } from "@/components/brand/powered-by"

// The app sets `[dir="rtl"] input { direction: rtl }` globally; inline direction wins so Latin email/password
// typing keeps the caret after the last character.
export const ltrInputStyle: CSSProperties = { direction: "ltr", unicodeBidi: "plaintext", textAlign: "left" }

/**
 * الإطار الموحّد لشاشات الدخول وإنشاء الحساب واستعادة كلمة المرور (2026-12-27):
 * جهة بأخضر الصبّاح المسطّح فيها الشعار وقوس نون فقط، وجهة نموذج بيضاء بحقول رمادية ناعمة وتبويبات بخط سفلي
 * مثل باقي النظام. أصناف .au-* مشتركة للحقول والأزرار. الألوان ثابتة (فاتحة) حتى في الوضع الداكن.
 */
const css = `
.au-root{--au-green:var(--color-emerald-700);--au-line:#e1e6eb;--au-field:#f6f8fa;--au-muted:#5d6b63;min-height:100vh;display:grid;background:#fff;color:#14231c;font-family:var(--font-family-custom,"IBM Plex Sans Arabic"),system-ui,sans-serif}
@media (min-width:1024px){.au-root{grid-template-columns:minmax(0,1fr) minmax(460px,52%)}}
.au-brand{position:relative;overflow:hidden;background:var(--color-emerald-700);color:#fff}
.au-arch{position:absolute;inset-inline-end:-5%;bottom:-8vh;width:min(112%,70vh);height:auto}
.au-list{margin:28px 0 0;border-top:1px solid rgb(255 255 255/.28)}
.au-list>div{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 24px;padding:11px 0;border-bottom:1px solid rgb(255 255 255/.18);font-size:14.5px}
.au-list dt{font-weight:600}.au-list dd{margin:0;color:rgb(255 255 255/.8)}
.au-panel{display:flex;flex-direction:column;min-height:100vh;background:#fff}
.au-form{width:100%;max-width:400px}
.au-title{font-size:25px;font-weight:700;line-height:1.4;color:#14231c}
.au-sub{margin-top:4px;font-size:14px;line-height:1.7;color:var(--au-muted)}
.au-label{display:block;margin-bottom:6px;font-size:13.5px;font-weight:600;color:#33443b}
.au-field{height:44px;width:100%;border-radius:8px;border:1px solid var(--au-line);background:var(--au-field);font-size:15px;color:#14231c;outline:none}
.au-field::placeholder{color:#8b968f}
.au-field:hover{border-color:#cfd7df}
.au-field:focus,.au-otp:focus{border-color:var(--au-green);background:#fff;box-shadow:0 0 0 3px color-mix(in srgb,var(--au-green) 16%,transparent)}
.au-field.is-bad{border-color:#b42318}
.au-field:-webkit-autofill{-webkit-text-fill-color:#14231c;box-shadow:0 0 0 40px var(--au-field) inset}
.au-eye{position:absolute;top:50%;display:grid;place-items:center;width:34px;height:34px;transform:translateY(-50%);border-radius:6px;color:var(--au-muted)}
.au-eye:hover{color:#14231c}
.au-btn{display:flex;height:46px;width:100%;align-items:center;justify-content:center;gap:8px;border-radius:8px;background:var(--au-green);color:#fff;font-size:15.5px;font-weight:700}
.au-btn:hover:not(:disabled){background:var(--color-emerald-800)}
.au-btn:disabled{opacity:.65;cursor:not-allowed}
.au-btn-ghost{display:flex;min-height:42px;align-items:center;justify-content:center;gap:6px;padding:6px 14px;border-radius:8px;border:1px solid var(--au-line);background:#fff;color:#33443b;font-size:14px;font-weight:600}
.au-btn-ghost:hover:not(:disabled){border-color:var(--au-green);color:var(--au-green)}
.au-btn-ghost:disabled{opacity:.6;cursor:not-allowed}
.au-root :is(.au-btn,.au-btn-ghost,.au-eye,.au-seg button,.au-link):focus-visible{outline:2px solid var(--au-green);outline-offset:2px}
.au-link{font-weight:600;color:var(--au-green)}
.au-link:hover{text-decoration:underline}
.au-seg{display:flex;gap:24px;border-bottom:1px solid var(--au-line)}
.au-seg button{margin-bottom:-1px;padding:8px 2px;border-bottom:2px solid transparent;font-size:14.5px;font-weight:600;color:var(--au-muted)}
.au-seg button:hover{color:var(--au-green)}
.au-seg button[aria-selected="true"]{border-color:var(--au-green);color:var(--au-green)}
.au-alert{display:flex;gap:8px;align-items:flex-start;padding:10px 12px;border:1px solid currentColor;border-radius:8px;font-size:14px;font-weight:600;line-height:1.6}
.au-alert.is-error{color:#b42318}
.au-alert.is-ok{color:var(--au-green)}
.au-alert.is-warn{color:#8a5a00}
.au-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:0;list-style:none}
.au-step{padding-top:7px;border-top:3px solid var(--au-line);font-size:12.5px;font-weight:600;color:var(--au-muted)}
.au-step.is-on,.au-step.is-done{border-color:var(--au-green)}
.au-step.is-on{color:var(--au-green)}
.au-otp{height:54px;width:100%;border-radius:8px;border:1px solid var(--au-line);background:var(--au-field);text-align:center;font-size:26px;font-weight:700;letter-spacing:.55em;color:#14231c;outline:none}
.au-foot{margin-top:28px;padding-top:18px;border-top:1px solid var(--au-line);text-align:center;font-size:14px;color:var(--au-muted)}
`

export function AuthShell({ title, text, points, children }: {
  /** جملة الجهة الخضراء (شاشات الحاسوب) */
  title: string
  text: string
  /** أسطر قصيرة تحتها: عنوان وتوضيح */
  points?: { title: string; text: string }[]
  children: ReactNode
}) {
  return <main dir={appDir()} className="au-root">
    <style dangerouslySetInnerHTML={{ __html: css }} />

    <aside className="au-brand hidden lg:block">
      {/* قوس شعار نون بلونين مسطّحين */}
      <svg className="au-arch" viewBox="0 60 516 390" aria-hidden="true">
        <path fill="var(--color-emerald-600)" d="M22 216C52 128 134 68 240 68c150 0 271 132 271 376-66-9-116-64-161-124-38-52-60-86-78-104-34-34-74-62-122-63-56-1-100 22-128 63Z" />
        <path fill="var(--color-emerald-800)" d="M5 440C5 352 2 278 22 216c28-41 72-64 128-63 48 1 88 29 122 63-10-6-20-9-32-9-76 0-58 84-115 163-32 42-72 62-120 70Z" />
      </svg>
      <div className="relative max-w-3xl p-12 xl:p-16">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/noonerp-logo-dark.png?v=6" alt="noon ERP" style={{ width: 180, height: "auto", filter: "brightness(0) invert(1)" }} />
        <h1 className="mt-14 text-[32px] font-bold leading-[1.45] text-white">{title}</h1>
        <p className="mt-2 max-w-xl text-[15.5px] leading-7 text-white/85">{text}</p>
        {points && <dl className="au-list">{points.map(item => <div key={item.title}><dt>{item.title}</dt><dd>{item.text}</dd></div>)}</dl>}
      </div>
    </aside>

    <section className="au-panel">
      <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 sm:px-10">
        <div className="au-form">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/noonerp-logo.png?v=6" alt="noon ERP" className="mb-9 lg:hidden" style={{ width: 150, height: "auto" }} />
          {children}
        </div>
      </div>
      <footer className="flex justify-center pb-6"><PoweredBy /></footer>
    </section>
  </main>
}

export function AuthAlert({ tone, children }: { tone: "error" | "ok" | "warn"; children: ReactNode }) {
  return <div role={tone === "ok" ? "status" : "alert"} className={`au-alert is-${tone}`}>{children}</div>
}

export function AuthHeading({ title, text }: { title: string; text?: ReactNode }) {
  return <div className="mb-6">
    <h2 className="au-title">{title}</h2>
    {text && <p className="au-sub">{text}</p>}
  </div>
}

/** نص إرشادي عربي داخل حقل LTR: علامة RLM تُبقي الرقم في أول الجملة («6 أحرف على الأقل») */
export const ltrPlaceholder = (text: string) => (appDir() === "rtl" ? `\u200F${text}` : text)
