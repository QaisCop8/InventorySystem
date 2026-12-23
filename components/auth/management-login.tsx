"use client"

import { tr } from "@/lib/i18n"
import { useEffect, useState, type ReactNode } from "react"
import { PasswordReset } from "./password-reset"
import { Switch } from "@/components/ui/switch"
import { AlertCircle, ArrowLeft, Building2, Database, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, UserRound } from "lucide-react"
import { AuthAlert, AuthHeading, AuthShell, ltrInputStyle as credentialStyle } from "./auth-shell"

export type LoginMode = "email" | "username"
export type LoginCredentials = { mode: LoginMode; companyCode: string; username: string; password: string; rememberMe: boolean; force?: boolean }

// آخر طريقة دخول ورمز شركة على هذا الجهاز — جهاز الكاشير يفتح جاهزاً على «اسم المستخدم» ورمز شركته
const MODE_KEY = "login_mode"
const COMPANY_CODE_KEY = "login_company_code"

type Props = {
  /** خطأ برمز active_elsewhere ⇐ رسالة «مسجَّل من جهاز آخر» بزر متابعة يعيد الإرسال بـforce */
  onLogin: (credentials: LoginCredentials) => void | Promise<void>
  footer?: ReactNode
}

export function ManagementLogin({ onLogin, footer }: Props) {
  const [credentials, setCredentials] = useState<LoginCredentials>({ mode: "email", companyCode: "", username: "", password: "", rememberMe: false })
  const [otherDevice, setOtherDevice] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [showReset, setShowReset] = useState(false)
  const [inviteLink, setInviteLink] = useState<{ email: string; code: string } | null>(null)

  // رابط "تعيين كلمة المرور" من بريد الدعوة/الاستعادة: ?set_password=1&email=...&code=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get("set_password") !== "1") return
    setInviteLink({ email: params.get("email") || "", code: params.get("code") || "" })
    setShowReset(true)
  }, [])

  useEffect(() => {
    try {
      const mode: LoginMode = localStorage.getItem(MODE_KEY) === "username" ? "username" : "email"
      const companyCode = localStorage.getItem(COMPANY_CODE_KEY) || ""
      setCredentials(current => ({ ...current, mode, companyCode }))
    } catch { /* localStorage غير متاح */ }
  }, [])

  const setMode = (mode: LoginMode) => {
    setError("")
    setOtherDevice(null)
    setCredentials(current => ({ ...current, mode, username: "" }))
  }


  if (showReset) return <PasswordReset onBack={() => { setShowReset(false); if (inviteLink) { setInviteLink(null); window.history.replaceState(null, "", window.location.pathname) } }} initialEmail={inviteLink?.email} initialCode={inviteLink?.code} />

  const runLogin = async (force: boolean) => {
    setError("")
    setOtherDevice(null)
    setLoading(true)
    try {
      try {
        localStorage.setItem(MODE_KEY, credentials.mode)
        if (credentials.mode === "username") localStorage.setItem(COMPANY_CODE_KEY, credentials.companyCode.trim())
      } catch { /* localStorage غير متاح */ }
      await onLogin({ ...credentials, force })
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : tr("حدث خطأ في تسجيل الدخول")
      if ((caught as { code?: string })?.code === "active_elsewhere") setOtherDevice(message)
      else setError(message)
    } finally {
      setLoading(false)
    }
  }
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    void runLogin(false)
  }
  const byUsername = credentials.mode === "username"

  const ic = "au-ic end-3.5"
  return <AuthShell
    badge={tr("بوابة إدارة النظام")}
    title={tr("أدِر شركاتك")}
    accent={tr("بذكاء وأمان")}
    text={tr("مساحة واحدة لإدارة الشركات وقواعد بياناتها واشتراكاتها، والدخول إلى أي منها بضغطة واحدة.")}
    features={[
      { icon: Building2, title: tr("عدة شركات"), text: tr("بيانات معزولة لكل شركة") },
      { icon: Database, title: tr("اشتراكات وتراخيص"), text: tr("متابعة حالة كل شركة") },
      { icon: ShieldCheck, title: tr("أمان وصلاحيات"), text: tr("جلسات وصلاحيات دقيقة") },
    ]}>
    <AuthHeading title={tr("تسجيل الدخول")} text={tr("سجّل الدخول للمتابعة إلى بوابة الإدارة")} />

    <form onSubmit={submit} className="space-y-4">
      <div role="tablist" className="au-seg">
        {([["email", tr("البريد الإلكتروني")], ["username", tr("اسم المستخدم")]] as const).map(([mode, label]) =>
          <button key={mode} type="button" role="tab" aria-selected={credentials.mode === mode} onClick={() => setMode(mode)}>{label}</button>)}
      </div>

      {error && <AuthAlert tone="error"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</AuthAlert>}

      {otherDevice && <AuthAlert tone="warn"><div className="w-full space-y-3">
        <p className="flex items-start gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{otherDevice}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={loading} onClick={() => void runLogin(true)} className="rounded-lg bg-amber-600 px-3 py-2 font-bold text-white hover:bg-amber-700 disabled:opacity-70">{tr("الدخول هنا وتسجيل الخروج من الجهاز الآخر")}</button>
          <button type="button" onClick={() => setOtherDevice(null)} className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-semibold text-amber-800 hover:bg-amber-50">{tr("إلغاء")}</button>
        </div>
      </div></AuthAlert>}

      {byUsername && <div>
        <label htmlFor="login-company-code" className="au-label">{tr("رمز الشركة")}</label>
        <div className="relative" dir="ltr">
          <Building2 className={ic} />
          <input id="login-company-code" dir="ltr" style={credentialStyle} className="au-field pe-10 ps-3.5" autoComplete="organization" required spellCheck={false} autoCapitalize="none"
            autoFocus={!credentials.companyCode} value={credentials.companyCode} onChange={event => setCredentials(current => ({ ...current, companyCode: event.target.value }))} />
        </div>
      </div>}

      <div>
        <label htmlFor="mgmt-username" className="au-label">{byUsername ? tr("اسم المستخدم") : tr("البريد الإلكتروني")}</label>
        <div className="relative" dir="ltr">
          {byUsername ? <UserRound className={ic} /> : <Mail className={ic} />}
          <input key={credentials.mode} id="mgmt-username" dir="ltr" style={credentialStyle} className="au-field pe-10 ps-3.5" autoComplete="username" autoFocus={!byUsername || !!credentials.companyCode} required spellCheck={false} autoCapitalize="none"
            placeholder={byUsername ? undefined : "name@company.com"} value={credentials.username} onChange={event => setCredentials(current => ({ ...current, username: event.target.value }))} />
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <label htmlFor="mgmt-password" className="au-label !mb-0">{tr("كلمة المرور")}</label>
          {byUsername
            ? <span className="text-xs text-[#7b8880]">{tr("نسيت كلمة المرور؟ اطلبها من مسؤول الشركة")}</span>
            : <button type="button" onClick={() => setShowReset(true)} className="au-link text-xs">{tr("نسيت كلمة المرور؟")}</button>}
        </div>
        <div className="relative" dir="ltr">
          <LockKeyhole className={ic} />
          <input id="mgmt-password" dir="ltr" style={credentialStyle} type={showPassword ? "text" : "password"} className="au-field pe-10 ps-11" autoComplete="current-password" required
            placeholder="••••••••" value={credentials.password} onChange={event => setCredentials(current => ({ ...current, password: event.target.value }))} />
          <button type="button" onClick={() => setShowPassword(current => !current)} aria-label={showPassword ? tr("إخفاء كلمة المرور") : tr("إظهار كلمة المرور")} className="au-eye start-1.5">
            {showPassword ? <EyeOff className="h-[17px] w-[17px]" /> : <Eye className="h-[17px] w-[17px]" />}
          </button>
        </div>
      </div>

      <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#4d5c54]">
        <Switch checked={credentials.rememberMe} onCheckedChange={rememberMe => setCredentials(current => ({ ...current, rememberMe }))} />
        {tr("تذكرني على هذا الجهاز")}
      </label>

      <button type="submit" disabled={loading} className="au-btn group">
        {loading ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/35 border-t-white" />{tr("جاري التحقق…")}</> : <>{tr("دخول")}<ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-1" /></>}
      </button>
    </form>

    {footer && <div className="mt-7 border-t border-[#e6ebe8] pt-5 text-center text-sm text-[#66746c]">{tr("ليس لديك حساب؟ ")}{footer}</div>}
  </AuthShell>
}
