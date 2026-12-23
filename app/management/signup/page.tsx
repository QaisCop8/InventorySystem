"use client"

import { tr } from "@/lib/i18n"
import { useState } from "react"
import Link from "next/link"
import { AlertCircle, ArrowLeft, Building2, CheckCircle2, Eye, EyeOff, LockKeyhole, Mail, Phone, Rocket, UserRound } from "lucide-react"
import { AuthAlert, AuthHeading, AuthShell, ltrInputStyle } from "@/components/auth/auth-shell"

// قوة كلمة المرور (للعرض فقط — الحد الأدنى المفروض يبقى 6 أحرف كما في الخادم)
function passwordStrength(password: string) {
  if (!password) return { score: 0, label: "", color: "" }
  let score = 0
  if (password.length >= 6) score++
  if (password.length >= 10) score++
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++
  if (/\d/.test(password)) score++
  if (/[^A-Za-z0-9]/.test(password)) score++
  const level = Math.min(4, Math.max(1, score))
  return [
    { score: 1, label: tr("ضعيفة"), color: "bg-rose-400" },
    { score: 2, label: tr("مقبولة"), color: "bg-amber-400" },
    { score: 3, label: tr("جيدة"), color: "bg-lime-500" },
    { score: 4, label: tr("قوية"), color: "bg-emerald-600" },
  ][level - 1]
}

export default function ManagementSignupPage() {
  const [form, setForm] = useState({ fullName: "", email: "", mobile: "", password: "", confirmPassword: "" })
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)

  const strength = passwordStrength(form.password)
  const confirmMismatch = form.confirmPassword.length > 0 && form.confirmPassword !== form.password
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm((current) => ({ ...current, [key]: event.target.value }))

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError("")
    if (form.password !== form.confirmPassword) {
      setError(tr("كلمة المرور وتأكيد كلمة المرور غير متطابقتين"))
      return
    }
    if (!/^\+?\d{9,15}$/.test(form.mobile.replace(/[\s-]/g, ""))) {
      setError(tr("رقم الجوال غير صحيح"))
      return
    }
    if (form.password.length < 6) {
      setError(tr("كلمة المرور يجب أن تكون 6 أحرف على الأقل"))
      return
    }

    setLoading(true)
    try {
      const response = await fetch("/api/management/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: form.fullName, email: form.email, mobile: form.mobile, password: form.password }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error || tr("حدث خطأ أثناء إنشاء الحساب"))
        return
      }
      setSuccess(true)
    } catch {
      setError(tr("تعذّر الاتصال بالخادم"))
    } finally {
      setLoading(false)
    }
  }

  const ic = "au-ic end-3.5"
  return (
    <AuthShell
      badge={tr("ابدأ مجاناً")}
      title={tr("ابدأ إدارة شركتك")}
      accent={tr("في دقائق")}
      text={tr("أنشئ حساب إدارة، أضف شركتك أو جرّب شركة تجريبية لمدة 10 أيام، وادخل إلى المخزون والمبيعات والحسابات والتقارير من مكان واحد.")}
      features={[
        { icon: UserRound, title: tr("أنشئ حسابك"), text: tr("الاسم والبريد وكلمة المرور") },
        { icon: Building2, title: tr("أضف شركتك"), text: tr("أو ابدأ بشركة تجريبية فوراً") },
        { icon: Rocket, title: tr("ادخل إلى النظام"), text: tr("كل شركة بقاعدة بيانات معزولة") },
      ]}>
      {success ? (
        <div className="py-2 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-[#e3f3ea] text-[#1a6a43]"><CheckCircle2 className="h-8 w-8" /></span>
          <h2 className="mt-5 text-2xl font-extrabold">{tr("تم إنشاء الحساب بنجاح")}</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-7 text-[#66746c]">{tr("يمكنك الآن تسجيل الدخول إلى بوابة الإدارة وإضافة شركتك الأولى.")}</p>
          <Link href="/management/login" className="au-btn group mt-7">
            {tr("الذهاب لتسجيل الدخول")}<ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-1" />
          </Link>
        </div>
      ) : (
        <>
          <AuthHeading title={tr("إنشاء حساب جديد")} text={tr("دقيقة واحدة وتبدأ بإدارة شركاتك من بوابة واحدة")} />

          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <AuthAlert tone="error"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</AuthAlert>}

            <div>
              <label htmlFor="signup-name" className="au-label">{tr("الاسم الكامل")}</label>
              <div className="relative">
                <UserRound className="au-ic start-3.5" />
                <input id="signup-name" autoComplete="name" autoFocus required className="au-field pe-3.5 ps-10 text-start" value={form.fullName} onChange={set("fullName")} />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="signup-email" className="au-label">{tr("البريد الإلكتروني")}</label>
                <div className="relative" dir="ltr">
                  <Mail className={ic} />
                  <input id="signup-email" type="email" inputMode="email" autoComplete="email" required dir="ltr" style={ltrInputStyle} spellCheck={false} autoCapitalize="none"
                    placeholder="name@company.com" className="au-field pe-10 ps-3.5" value={form.email} onChange={set("email")} />
                </div>
              </div>
              <div>
                <label htmlFor="signup-mobile" className="au-label">{tr("رقم الجوال")}</label>
                <div className="relative" dir="ltr">
                  <Phone className={ic} />
                  <input id="signup-mobile" type="tel" inputMode="tel" autoComplete="tel" required dir="ltr" style={ltrInputStyle}
                    placeholder="05XXXXXXXX" className="au-field pe-10 ps-3.5" value={form.mobile} onChange={set("mobile")} />
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="signup-password" className="au-label">{tr("كلمة المرور")}</label>
                <div className="relative" dir="ltr">
                  <LockKeyhole className={ic} />
                  <input id="signup-password" type={showPassword ? "text" : "password"} autoComplete="new-password" required dir="ltr" style={ltrInputStyle}
                    placeholder={tr("6 أحرف على الأقل")} className="au-field pe-10 ps-11" value={form.password} onChange={set("password")} />
                  <button type="button" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? tr("إخفاء كلمة المرور") : tr("إظهار كلمة المرور")} className="au-eye start-1.5">
                    {showPassword ? <EyeOff className="h-[17px] w-[17px]" /> : <Eye className="h-[17px] w-[17px]" />}
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="signup-confirm-password" className="au-label">{tr("تأكيد كلمة المرور")}</label>
                <div className="relative" dir="ltr">
                  <LockKeyhole className={ic} />
                  <input id="signup-confirm-password" type={showPassword ? "text" : "password"} autoComplete="new-password" required dir="ltr" style={ltrInputStyle}
                    placeholder={tr("أعد كتابتها")} className={`au-field pe-10 ps-3.5 ${confirmMismatch ? "is-bad" : ""}`} value={form.confirmPassword} onChange={set("confirmPassword")} />
                </div>
              </div>
            </div>

            {(form.password || form.confirmPassword) && (
              <div className="space-y-2">
                {form.password && (
                  <div className="flex items-center gap-3">
                    <div className="grid flex-1 grid-cols-4 gap-1.5" dir="ltr">
                      {[1, 2, 3, 4].map((step) => <span key={step} className={`h-1.5 rounded-full transition-colors ${step <= strength.score ? strength.color : "bg-[#e6ebe8]"}`} />)}
                    </div>
                    <span className="w-14 text-end text-xs font-bold text-[#4d5c54]">{strength.label}</span>
                  </div>
                )}
                {form.confirmPassword && (
                  <p className={`flex items-center gap-1.5 text-xs font-semibold ${confirmMismatch ? "text-rose-600" : "text-[#1a6a43]"}`}>
                    {confirmMismatch ? <AlertCircle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    {confirmMismatch ? tr("كلمتا المرور غير متطابقتين") : tr("كلمتا المرور متطابقتان")}
                  </p>
                )}
              </div>
            )}

            <button type="submit" disabled={loading} className="au-btn group !mt-6">
              {loading ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/35 border-t-white" />{tr("جاري إنشاء الحساب…")}</> : <>{tr("إنشاء الحساب")}<ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-1" /></>}
            </button>
          </form>
        </>
      )}

      <div className="mt-7 border-t border-[#e6ebe8] pt-5 text-center text-sm text-[#66746c]">
        {tr("لديك حساب بالفعل؟ ")}<Link href="/management/login" className="au-link">{tr("تسجيل الدخول")}</Link>
      </div>
    </AuthShell>
  )
}
