"use client"

import { tr } from "@/lib/i18n"
import { useState } from "react"
import Link from "next/link"
import { Eye, EyeOff } from "lucide-react"
import { AuthAlert, AuthHeading, AuthShell, ltrInputStyle, ltrPlaceholder } from "@/components/auth/auth-shell"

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
    { score: 3, label: tr("جيدة"), color: "bg-emerald-400" },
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

  return (
    <AuthShell
      title={tr("ابدأ إدارة شركتك في دقائق")}
      text={tr("أنشئ حساب إدارة، أضف شركتك أو جرّب شركة تجريبية لمدة 10 أيام، وادخل إلى المخزون والمبيعات والحسابات والتقارير من مكان واحد.")}
      points={[
        { title: tr("أنشئ حسابك"), text: tr("الاسم والبريد وكلمة المرور") },
        { title: tr("أضف شركتك"), text: tr("أو ابدأ بشركة تجريبية فوراً") },
        { title: tr("ادخل إلى النظام"), text: tr("كل شركة بقاعدة بيانات معزولة") },
      ]}>
      {success ? (
        <div role="status">
          <AuthHeading title={tr("تم إنشاء الحساب بنجاح")} text={tr("يمكنك الآن تسجيل الدخول إلى إدارة الشركات وإضافة شركتك الأولى.")} />
          <Link href="/management/login" className="au-btn">{tr("الذهاب لتسجيل الدخول")}</Link>
        </div>
      ) : (
        <>
          <AuthHeading title={tr("إنشاء حساب جديد")} text={tr("دقيقة واحدة وتبدأ بإدارة شركاتك من بوابة واحدة")} />

          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <AuthAlert tone="error">{error}</AuthAlert>}

            <div>
              <label htmlFor="signup-name" className="au-label">{tr("الاسم الكامل")}</label>
              <input id="signup-name" autoComplete="name" autoFocus required className="au-field px-3.5 text-start" value={form.fullName} onChange={set("fullName")} />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="signup-email" className="au-label">{tr("البريد الإلكتروني")}</label>
                <div className="relative" dir="ltr">
                  <input id="signup-email" type="email" inputMode="email" autoComplete="email" required dir="ltr" style={ltrInputStyle} spellCheck={false} autoCapitalize="none"
                    placeholder="name@company.com" className="au-field px-3.5" value={form.email} onChange={set("email")} />
                </div>
              </div>
              <div>
                <label htmlFor="signup-mobile" className="au-label">{tr("رقم الجوال")}</label>
                <div className="relative" dir="ltr">
                  <input id="signup-mobile" type="tel" inputMode="tel" autoComplete="tel" required dir="ltr" style={ltrInputStyle}
                    placeholder="05XXXXXXXX" className="au-field px-3.5" value={form.mobile} onChange={set("mobile")} />
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="signup-password" className="au-label">{tr("كلمة المرور")}</label>
                <div className="relative" dir="ltr">
                  <input id="signup-password" type={showPassword ? "text" : "password"} autoComplete="new-password" required dir="ltr" style={ltrInputStyle}
                    placeholder={ltrPlaceholder(tr("6 أحرف على الأقل"))} className="au-field pe-12 ps-3.5" value={form.password} onChange={set("password")} />
                  <button type="button" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? tr("إخفاء كلمة المرور") : tr("إظهار كلمة المرور")} className="au-eye end-1.5">
                    {showPassword ? <EyeOff className="h-[17px] w-[17px]" /> : <Eye className="h-[17px] w-[17px]" />}
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="signup-confirm-password" className="au-label">{tr("تأكيد كلمة المرور")}</label>
                <div className="relative" dir="ltr">
                  <input id="signup-confirm-password" type={showPassword ? "text" : "password"} autoComplete="new-password" required dir="ltr" style={ltrInputStyle}
                    placeholder={tr("أعد كتابتها")} className={`au-field px-3.5 ${confirmMismatch ? "is-bad" : ""}`} value={form.confirmPassword} onChange={set("confirmPassword")} />
                </div>
              </div>
            </div>

            {(form.password || form.confirmPassword) && (
              <div className="space-y-2">
                {form.password && (
                  <div className="flex items-center gap-3">
                    <div className="grid flex-1 grid-cols-4 gap-1.5" dir="ltr">
                      {[1, 2, 3, 4].map((step) => <span key={step} className={`h-1.5 rounded-full ${step <= strength.score ? strength.color : "bg-[#e6ebe8]"}`} />)}
                    </div>
                    <span className="w-14 text-end text-xs font-bold text-[#33443b]">{strength.label}</span>
                  </div>
                )}
                {form.confirmPassword && (
                  <p className={`text-[13px] font-semibold ${confirmMismatch ? "text-[#b42318]" : "text-emerald-700"}`}>
                    {confirmMismatch ? tr("كلمتا المرور غير متطابقتين") : tr("كلمتا المرور متطابقتان")}
                  </p>
                )}
              </div>
            )}

            <button type="submit" disabled={loading} className="au-btn !mt-6">
              {loading ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/35 border-t-white" />{tr("جاري إنشاء الحساب…")}</> : tr("إنشاء الحساب")}
            </button>
          </form>
        </>
      )}

      <div className="au-foot">
        {tr("لديك حساب بالفعل؟ ")}<Link href="/management/login" className="au-link">{tr("تسجيل الدخول")}</Link>
      </div>
    </AuthShell>
  )
}
