"use client"

import { tr } from "@/lib/i18n"
import type React from "react"

import { useEffect, useRef, useState } from "react"
import { AlertCircle, ArrowRight, CheckCircle2, Eye, EyeOff, KeyRound, LockKeyhole, Mail, MailCheck, ShieldCheck } from "lucide-react"
import { AuthAlert, AuthShell, ltrInputStyle } from "./auth-shell"

interface PasswordResetProps {
  onBack: () => void
  initialEmail?: string
  initialCode?: string
}

const callResetApi = async (body: Record<string, unknown>) => {
  const response = await fetch("/api/auth/password-reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || tr("حدث خطأ في النظام"))
  return data
}

const RESEND_SECONDS = 60

type Step = "request" | "verify" | "reset"

/**
 * نسيت كلمة المرور: (1) البريد ← إرسال رمز تحقق من 6 أرقام بالبريد (صالح 15 دقيقة، 5 محاولات)
 * (2) إدخال الرمز والتحقق منه ← (3) تعيين كلمة المرور الجديدة — الخطوات الثلاث داخل نفس الإطار (AuthShell).
 * رابط البريد (?set_password=1&email=&code=) يفتح الخطوة 3 مباشرة.
 */
export function PasswordReset({ onBack, initialEmail = "", initialCode = "" }: PasswordResetProps) {
  const fromLink = Boolean(initialEmail && initialCode)
  const [step, setStep] = useState<Step>(fromLink ? "reset" : "request")
  const [email, setEmail] = useState(initialEmail)
  const [verificationCode, setVerificationCode] = useState(initialCode)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")
  const [resendIn, setResendIn] = useState(0)

  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showNew, setShowNew] = useState(false)
  const [resetDone, setResetDone] = useState(false)
  const codeRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = window.setTimeout(() => setResendIn((value) => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [resendIn])

  const sendCode = async () => {
    setError("")
    setIsLoading(true)
    try {
      const data = await callResetApi({ step: "request", email })
      setSuccess(data.message || tr("تم إرسال رمز التحقق إلى بريدك الإلكتروني"))
      setVerificationCode("")
      setStep("verify")
      setResendIn(RESEND_SECONDS)
      requestAnimationFrame(() => codeRef.current?.focus())
    } catch (err: any) {
      setError(err.message || tr("حدث خطأ في إرسال رمز التحقق"))
    } finally {
      setIsLoading(false)
    }
  }

  const handleRequestReset = (e: React.FormEvent) => {
    e.preventDefault()
    void sendCode()
  }

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!/^\d{6}$/.test(verificationCode.trim())) {
      setError(tr("رمز التحقق مكوّن من 6 أرقام"))
      return
    }
    setIsLoading(true)
    try {
      await callResetApi({ step: "verify", email, code: verificationCode.trim() })
      setSuccess("")
      setStep("reset")
    } catch (err: any) {
      setError(err.message || tr("حدث خطأ في التحقق من الرمز"))
    } finally {
      setIsLoading(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (newPassword.length < 6) { setError(tr("كلمة المرور يجب أن تكون 6 أحرف على الأقل")); return }
    if (newPassword !== confirmPassword) { setError(tr("كلمة المرور وتأكيدها غير متطابقتين")); return }
    setIsLoading(true)
    try {
      await callResetApi({ step: "reset", email, code: verificationCode.trim(), newPassword })
      setResetDone(true)
      window.setTimeout(() => onBack(), 2500)
    } catch (err: any) {
      setError(err.message || tr("حدث خطأ في تغيير كلمة المرور"))
    } finally {
      setIsLoading(false)
    }
  }

  const strength = newPassword.length === 0 ? 0 : newPassword.length < 6 ? 1 : /[0-9]/.test(newPassword) && /[^0-9]/.test(newPassword) && newPassword.length >= 8 ? 3 : 2
  const strengthLabel = ["", tr("ضعيفة"), tr("متوسطة"), tr("قوية")][strength]
  const strengthTone = ["", "bg-rose-400", "bg-amber-400", "bg-emerald-600"][strength]
  const confirmMismatch = confirmPassword.length > 0 && confirmPassword !== newPassword

  const order: Step[] = ["request", "verify", "reset"]
  const current = resetDone ? 3 : order.indexOf(step)
  const steps = [tr("البريد الإلكتروني"), tr("رمز التحقق"), tr("كلمة المرور الجديدة")]
  const head = {
    request: { icon: Mail, title: tr("استعادة كلمة المرور"), text: tr("أدخل بريدك المسجّل وسنرسل لك رمز تحقق من 6 أرقام") },
    verify: { icon: MailCheck, title: tr("تحقق من بريدك"), text: <>{tr("أُرسل الرمز إلى: ")}<b dir="ltr" className="text-[#14231c]">{email}</b></> },
    reset: { icon: KeyRound, title: tr("تعيين كلمة مرور جديدة"), text: <>{tr("للحساب ")}<b dir="ltr" className="text-[#14231c]">{email}</b></> },
  }[step]
  const busy = (label: string) => <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/35 border-t-white" />{label}</>

  return (
    <AuthShell
      badge={tr("استعادة الوصول")}
      title={tr("نسيت كلمة المرور؟")}
      accent={tr("نعيدك خلال دقيقة")}
      text={tr("رمز تحقق يصل إلى بريدك، ثم تختار كلمة مرور جديدة وتعود إلى عملك مباشرة.")}
      features={[
        { icon: Mail, title: tr("1. البريد الإلكتروني"), text: tr("سيصلك رمز تحقق من 6 أرقام على هذا البريد (صالح 15 دقيقة)") },
        { icon: MailCheck, title: tr("2. رمز التحقق"), text: tr("أدخل الرمز كما وصلك في البريد") },
        { icon: ShieldCheck, title: tr("3. كلمة المرور الجديدة"), text: tr("6 أحرف على الأقل") },
      ]}>
      <button type="button" onClick={onBack} className="mb-6 inline-flex items-center gap-1.5 text-sm font-bold text-[#4d5c54] hover:text-[#1a6a43]">
        <ArrowRight className="h-4 w-4 rtl:rotate-0 ltr:rotate-180" />{tr("رجوع لتسجيل الدخول")}
      </button>

      <div className="au-steps mb-7">
        {steps.map((label, index) => <div key={label} className="contents">
          {index > 0 && <span className="au-step-line" />}
          <span className={`au-step ${index === current ? "is-on" : index < current ? "is-done" : ""}`}><b>{index < current ? "✓" : index + 1}</b><span className="hidden sm:inline">{label}</span></span>
        </div>)}
      </div>

      {resetDone ? (
        <div className="py-4 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-[#e3f3ea] text-[#1a6a43]"><CheckCircle2 className="h-8 w-8" /></span>
          <h2 className="mt-5 text-2xl font-extrabold">{tr("تم تغيير كلمة المرور بنجاح")}</h2>
          <p className="mt-2 text-sm text-[#66746c]">{tr("جاري تحويلك لتسجيل الدخول...")}</p>
        </div>
      ) : (
        <>
          <div className="mb-6 flex items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#e3f3ea] text-[#1a6a43]"><head.icon className="h-5 w-5" /></span>
            <div>
              <h2 className="text-[1.45rem] font-extrabold leading-tight">{head.title}</h2>
              <p className="mt-1 text-sm leading-6 text-[#66746c]">{head.text}</p>
            </div>
          </div>

          <div className="space-y-4">
            {step === "verify" && success && <AuthAlert tone="ok"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{success}</AuthAlert>}
            {error && <AuthAlert tone="error"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span className="whitespace-pre-line break-words">{error}</span></AuthAlert>}

            {step === "request" && (
              <form onSubmit={handleRequestReset} className="space-y-4">
                <div>
                  <label htmlFor="email" className="au-label">{tr("البريد الإلكتروني")}</label>
                  <div className="relative" dir="ltr">
                    <Mail className="au-ic end-3.5" />
                    <input id="email" type="email" dir="ltr" style={ltrInputStyle} autoComplete="email" placeholder="name@company.com" className="au-field pe-10 ps-3.5"
                      value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus spellCheck={false} autoCapitalize="none" />
                  </div>
                  <p className="mt-2 text-xs text-[#7b8880]">{tr("سيصلك رمز تحقق من 6 أرقام على هذا البريد (صالح 15 دقيقة)")}</p>
                </div>
                <button type="submit" className="au-btn" disabled={isLoading}>{isLoading ? busy(tr("جاري الإرسال...")) : tr("إرسال رمز التحقق")}</button>
              </form>
            )}

            {step === "verify" && (
              <form onSubmit={handleVerifyCode} className="space-y-4">
                <div>
                  <label htmlFor="code" className="au-label">{tr("رمز التحقق")}</label>
                  <input ref={codeRef} id="code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" placeholder="••••••" className="au-otp"
                    value={verificationCode} onChange={(e) => { setVerificationCode(e.target.value.replace(/\D/g, "").slice(0, 6)); setError("") }} maxLength={6} required />
                </div>
                <button type="submit" className="au-btn" disabled={isLoading}>{isLoading ? busy(tr("جاري التحقق...")) : tr("تحقق من الرمز")}</button>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="au-btn-ghost" disabled={isLoading || resendIn > 0} onClick={() => void sendCode()}>
                    {resendIn > 0 ? tr("إعادة الإرسال بعد {0} ث", resendIn) : tr("إعادة إرسال الرمز")}
                  </button>
                  <button type="button" className="au-btn-ghost" onClick={() => { setStep("request"); setError(""); setSuccess("") }}>{tr("تغيير البريد")}</button>
                </div>
              </form>
            )}

            {step === "reset" && (
              <form onSubmit={handleResetPassword} className="space-y-4">
                <div>
                  <label htmlFor="newPassword" className="au-label">{tr("كلمة المرور الجديدة")}</label>
                  <div className="relative" dir="ltr">
                    <LockKeyhole className="au-ic end-3.5" />
                    <input id="newPassword" type={showNew ? "text" : "password"} dir="ltr" style={ltrInputStyle} autoComplete="new-password" placeholder={tr("6 أحرف على الأقل")} className="au-field pe-10 ps-11"
                      value={newPassword} onChange={(e) => { setNewPassword(e.target.value); setError("") }} required autoFocus />
                    <button type="button" className="au-eye start-1.5" onClick={() => setShowNew((value) => !value)} aria-label={showNew ? tr("إخفاء") : tr("إظهار")}>
                      {showNew ? <EyeOff className="h-[17px] w-[17px]" /> : <Eye className="h-[17px] w-[17px]" />}
                    </button>
                  </div>
                  {strength > 0 && (
                    <div className="mt-2 flex items-center gap-2 text-xs">
                      <div className="grid flex-1 grid-cols-3 gap-1.5" dir="ltr">{[1, 2, 3].map((level) => <span key={level} className={`h-1.5 rounded-full ${level <= strength ? strengthTone : "bg-[#e6ebe8]"}`} />)}</div>
                      <span className="w-12 text-end font-bold text-[#4d5c54]">{strengthLabel}</span>
                    </div>
                  )}
                </div>
                <div>
                  <label htmlFor="confirmPassword" className="au-label">{tr("تأكيد كلمة المرور")}</label>
                  <div className="relative" dir="ltr">
                    <LockKeyhole className="au-ic end-3.5" />
                    <input id="confirmPassword" type={showNew ? "text" : "password"} dir="ltr" style={ltrInputStyle} autoComplete="new-password" placeholder={tr("أعد إدخال كلمة المرور")}
                      className={`au-field pe-10 ps-3.5 ${confirmMismatch ? "is-bad" : ""}`} value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); setError("") }} required />
                  </div>
                  {confirmMismatch && <p className="mt-1.5 text-xs font-semibold text-rose-600">{tr("غير مطابقة لكلمة المرور الجديدة")}</p>}
                </div>
                <button type="submit" className="au-btn" disabled={isLoading}>{isLoading ? busy(tr("جاري الحفظ...")) : tr("حفظ كلمة المرور")}</button>
              </form>
            )}
          </div>
        </>
      )}
    </AuthShell>
  )
}
