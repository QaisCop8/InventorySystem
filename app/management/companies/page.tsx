"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Gift, Loader2, Minus, Plus } from "lucide-react"
import { ONLINE_COMPANY_PAYMENT_VISIBLE, priceFor, type Pricing } from "@/lib/company-pricing"
import { SubscriptionDialog } from "@/components/management/subscription-dialog"
import { ConvertDemoDialog } from "@/components/management/convert-demo-dialog"
import { ChangePasswordDialog } from "@/components/management/change-password-dialog"
import { activateCompany, type ActivateCompanyResult } from "@/lib/tenant-client"
import Messages from "@/components/common/Messages"
import { deviceLabel, formatSessionTime } from "@/lib/device-label"
import { useToast } from "@/hooks/use-toast"
import { PoweredBy } from "@/components/brand/powered-by"
import { NoonLogo } from "@/components/brand/noon-logo"
import { appModeSection } from "@/lib/app-mode"
import "@/components/management/companies.css"

interface Company {
  id: number
  name: string
  status: "pending" | "approved" | "rejected" | "stopped" | "awaiting_payment" | "provisioning" | "provisioning_failed"
  created_at: string
  provisioning_error?: string | null
  provisioning_stale?: boolean | null
  is_trial?: boolean
  /** نسخة تجريبية أنشأها المستخدم الحالي (تبقى حتى بعد تحويلها لحقيقية) — حد 4 شركات */
  my_trial?: boolean
  /** شركة ببيانات تجريبية جاهزة — لا تُحوَّل لنسخة حقيقية */
  demo_kind?: string | null
  renewal_due?: boolean
  number_of_users?: number
  number_of_branches?: number
  number_of_pos_points?: number
  number_of_restaurant_locations?: number
  expiry_date?: string | null
  db_name?: string | null
  requested_by_name?: string | null
  requested_by_email?: string | null
  /** رمز الشركة للدخول باسم المستخدم (company_code أو رقم الشركة) */
  login_code?: string | null
  member_role?: string | null
}

// مطابقة لِـTRIAL_EXPIRY_DAYS بـapp/api/management/companies/trial/route.ts — للعرض فقط هنا (تاريخ
// الانتهاء الفعلي المحفوظ يُحتسَب/يُعاد من الخادم نفسه عند الإنشاء الفعلي، هذا فقط لمعاينة المستخدم
// قبل الضغط على "إنشاء").
const TRIAL_EXPIRY_DAYS = 10
const TRIAL_CONTENTS = [
  { value: "", label: tr("فارغة"), hint: tr("تبدأ من الصفر وتُدخل بياناتك بنفسك") },
  { value: "supermarket", label: tr("سوبرماركت"), hint: tr("150 صنفاً وعملاء وموردون وحركات 30 يوماً") },
  { value: "restaurant", label: tr("مطعم"), hint: tr("40 طبقاً مصوّراً و12 طاولة وشاشة مطبخ وحركات 30 يوماً") },
]
const formatArabicDate = (date: Date) => date.toLocaleDateString(appDir() === "rtl" ? "ar-u-nu-latn" : "en-GB", { year: "numeric", month: "long", day: "numeric" })

const STATUS_CONFIG: Record<Company["status"], { label: string; tone: "" | "is-wait" | "is-late" | "is-muted" }> = {
  approved: { label: tr("جاهزة"), tone: "" },
  pending: { label: tr("في انتظار الموافقة"), tone: "is-wait" },
  rejected: { label: tr("مرفوضة"), tone: "is-late" },
  stopped: { label: tr("موقوفة"), tone: "is-muted" },
  awaiting_payment: { label: tr("بانتظار الدفع"), tone: "is-wait" },
  provisioning: { label: tr("جاري اعتماد الشركة"), tone: "is-wait" },
  provisioning_failed: { label: tr("فشل اعتماد الشركة"), tone: "is-late" },
}

export default function ManagementCompaniesPage() {
  const router = useRouter()
  const { toast } = useToast()
  const [companies, setCompanies] = useState<Company[]>([])
  const [changePasswordOpen, setChangePasswordOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showAddDialog, setShowAddDialog] = useState(false)
  const [newCompanyName, setNewCompanyName] = useState("")
  const [newCompanyMobile, setNewCompanyMobile] = useState("")
  const [newCompanyUsers, setNewCompanyUsers] = useState("1")
  const [newCompanyBranches, setNewCompanyBranches] = useState("1")
  const [newCompanyPosPoints, setNewCompanyPosPoints] = useState("0")
  const [newCompanyRestaurants, setNewCompanyRestaurants] = useState("0")
  const [saving, setSaving] = useState(false)
  const [selecting, setSelecting] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  // جهاز واحد لكل مستخدم: رسالة «مسجَّل الدخول من جهاز آخر» بزر المتابعة هنا (app/api/management/select-company)
  const sessionMessagesRef = useRef<any>(null)
  // حساب الإدارة المسجَّل في هذا المتصفح (دخول واحد لكل متصفح — آخر من دخل) يظهر في الرأس حتى لا يُظن أنه حساب آخر
  const [account, setAccount] = useState<{ name: string; email: string } | null>(null)
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false)
  // شركة تجريبية (اعتماد فوري ذاتي، اشتراك TRIAL_EXPIRY_DAYS يوماً — انظر
  // app/api/management/companies/trial/route.ts) — حوار منفصل عن "اضافة شركة جديدة" العادية
  // (التي تبقى بانتظار موافقة مسؤول المنصة) حتى يبقى الفرق بين المسارين واضحاً للمستخدم.
  const [showTrialDialog, setShowTrialDialog] = useState(false)
  const [trialCompanyName, setTrialCompanyName] = useState("")
  const [trialMobile, setTrialMobile] = useState("")
  const [trialSaving, setTrialSaving] = useState(false)
  const [trialContent, setTrialContent] = useState("")
  // الدفع الإلكتروني عبر لحظة عند إنشاء شركة (مفعّل حين يضبط الخادم LAHZA_SECRET_KEY وسعراً أساسياً)
  const [pricing, setPricing] = useState<Pricing | null>(null)
  const [paymentEnabled, setPaymentEnabled] = useState(false)
  const [paymentTestMode, setPaymentTestMode] = useState(false)
  const [payingId, setPayingId] = useState<number | null>(null)
  // تجديد الاشتراك / تحويل النسخة التجريبية إلى حقيقية (نافذة لحظة المنبثقة — تتطلب المفتاح العام)
  const [paymentPopup, setPaymentPopup] = useState(false)
  const [subscription, setSubscription] = useState<{ company: Company; purpose: "renewal" | "upgrade" } | null>(null)
  // إفراغ شركة ببيانات تجريبية للعمل الحقيقي — مالك الشركة فقط
  const [convertDemo, setConvertDemo] = useState<Company | null>(null)
  // تغيير «رمز الشركة» (الدخول برمز الشركة + اسم المستخدم) — مالك الشركة فقط
  const [codeEdit, setCodeEdit] = useState<{ company: Company; code: string; error: string; saving: boolean } | null>(null)
  const saveLoginCode = async () => {
    if (!codeEdit) return
    setCodeEdit({ ...codeEdit, saving: true, error: "" })
    try {
      const res = await fetch(`/api/management/companies/${codeEdit.company.id}/login-code`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: codeEdit.code }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setCodeEdit((current) => current && { ...current, saving: false, error: tr(data.error || "تعذّر حفظ رمز الشركة") }); return }
      setCompanies((list) => list.map((item) => (item.id === codeEdit.company.id ? { ...item, login_code: data.code } : item)))
      setCodeEdit(null)
    } catch {
      setCodeEdit((current) => current && { ...current, saving: false, error: tr("تعذّر حفظ رمز الشركة") })
    }
  }

  useEffect(() => {
    fetch("/api/management/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        setIsPlatformAdmin(!!data?.isPlatformAdmin)
        setAccount(data ? { name: data.fullName || "", email: data.email || "" } : null)
        // رقم جوال الحساب (من آخر شركة أضافها) يُعبَّأ مسبقاً في نافذتي إضافة الشركة
        const mobile = String(data?.mobile || "")
        setNewCompanyMobile((current) => current || mobile)
        setTrialMobile((current) => current || mobile)
      })
      .catch(() => setIsPlatformAdmin(false))
  }, [])

  const autoOpenTriedRef = useRef(false)
  const loadCompanies = async () => {
    try {
      const res = await fetch("/api/management/companies")
      if (res.status === 401) {
        router.push("/management/login")
        return
      }
      const data = await res.json()
      const list: Company[] = Array.isArray(data) ? data : []
      setCompanies(list)
      // تطبيق الكاشير/المطعم بشركة واحدة جاهزة ⇐ تُفتح مباشرة (مرة لكل تحميل — فشلها يُبقي الصفحة لتعرض السبب)
      if (!autoOpenTriedRef.current && appModeSection() && list.length === 1 && list[0].status === "approved") {
        autoOpenTriedRef.current = true
        void handleSelectCompany(list[0])
      }
    } catch {
      setError(tr("تعذّر تحميل الشركات"))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetch("/api/management/pricing", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (!data) return; setPricing(data.pricing); setPaymentEnabled(Boolean(data.enabled)); setPaymentPopup(Boolean(data.popup)); setPaymentTestMode(Boolean(data.testMode)) })
      .catch(() => undefined)
  }, [])

  // صفحة "خيارات الدفع" للشركة: الدفع عبر الانترنت (لحظة) أو التواصل مع المبيعات
  const startPayment = async (companyId: number) => {
    setPayingId(companyId)
    window.location.href = `/management/companies/${companyId}/checkout`
  }

  const [retryingId, setRetryingId] = useState<number | null>(null)
  const retryProvisioning = async (companyId: number) => {
    setRetryingId(companyId)
    try {
      const res = await fetch(`/api/management/companies/${companyId}/retry-provisioning`, { method: "POST" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || tr("تعذّرت إعادة المحاولة"))
      await loadCompanies()
    } catch (e) {
      toast({ title: tr("خطأ"), description: e instanceof Error ? e.message : tr("تعذّرت إعادة المحاولة"), variant: "destructive" })
    } finally {
      setRetryingId(null)
    }
  }

  // تحديث تلقائي كل 4 ثوانٍ ما دامت شركة "جاري اعتماد الشركة" — تظهر جاهزة (أو فشل مع "اعادة المحاولة") بلا تحديث يدوي
  const provisioningActive = companies.some((company) => company.status === "provisioning" && !company.provisioning_stale)
  useEffect(() => {
    if (!provisioningActive) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadCompanies()
    }, 10000)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provisioningActive])

  useEffect(() => {
    loadCompanies()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const newCompanyMobileValid = /^\+?\d{9,15}$/.test(newCompanyMobile.replace(/[\s-]/g, ""))
  const handleAddCompany = async () => {
    // الخطأ يظهر توستاً فقط هنا — الحوار يبقى مفتوحاً عند الفشل (لا setShowAddDialog(false) إلا بالنجاح)،
    // وشارة الصفحة تُرسَم خلف الحوار المفتوح فتبقى غير مرئية عملياً بدل توست يظهر فوق كل شيء.
    if (!newCompanyName.trim() || !newCompanyMobileValid) return
    setSaving(true)
    try {
      const res = await fetch("/api/management/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newCompanyName.trim(), mobile: newCompanyMobile.trim(), number_of_users: Number(newCompanyUsers), number_of_branches: Number(newCompanyBranches), number_of_pos_points: Number(newCompanyPosPoints || 0), number_of_restaurant_locations: Number(newCompanyRestaurants || 0), pay: paymentEnabled }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast({ title: tr("خطأ"), description: data.error || tr("حدث خطأ أثناء إنشاء الشركة"), variant: "destructive" })
        return
      }
      setShowAddDialog(false)
      setNewCompanyName("")
      setNewCompanyPosPoints("0")
      setNewCompanyRestaurants("0")
      await loadCompanies()
      if (data.payment_required && data.company?.id) await startPayment(Number(data.company.id))
    } catch {
      toast({ title: tr("خطأ"), description: tr("تعذّر الاتصال بالخادم"), variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  // رقم الجوال إلزامي — نفس فحص الخادم (9-15 رقماً، + اختيارية، المسافات والشرطات مسموحة)
  const trialMobileValid = /^\+?\d{9,15}$/.test(trialMobile.replace(/[\s-]/g, ""))
  const trialLimitReached = companies.filter((company) => company.my_trial).length >= 4
  const handleAddTrialCompany = async () => {
    // نفس سبب عدم استخدام شارة الصفحة بـhandleAddCompany أعلاه.
    if (!trialCompanyName.trim() || !trialMobileValid) return
    setTrialSaving(true)
    setNotice("")
    try {
      const res = await fetch("/api/management/companies/trial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trialCompanyName.trim(), mobile: trialMobile.trim(), demo: trialContent || undefined }),
      })
      const data = await res.json()
      if (!res.ok) {
        // detail يحمل رسالة الخطأ الفعلية من provisionCompanyDatabase (إنشاء قاعدة كاملة — عدة نقاط فشل
        // محتملة)، تُرفَق بالتوست عند توفّرها بدل رسالة "حدث خطأ" العامة وحدها.
        const message = data.detail ? tr("{0} ({1})", data.error || "حدث خطأ أثناء إنشاء الشركة التجريبية", data.detail) : data.error || tr("حدث خطأ أثناء إنشاء الشركة التجريبية")
        toast({ title: tr("خطأ"), description: message, variant: "destructive" })
        return
      }
      setShowTrialDialog(false)
      setTrialCompanyName("")
      setTrialMobile("")
      setTrialContent("")
      const expiryLabel = data.expiryDate ? formatArabicDate(new Date(data.expiryDate)) : formatArabicDate(new Date(Date.now() + TRIAL_EXPIRY_DAYS * 24 * 60 * 60 * 1000))
      const created = tr("تم إنشاء الشركة التجريبية واعتمادها تلقائياً — ستنتهي صلاحيتها بتاريخ {0}", expiryLabel)
      const successMessage = data.demo ? `${created}. ${tr("ادخل الشركة لإضافة البيانات التجريبية")}` : created
      setNotice(successMessage)
      toast({ title: tr("تم الإنشاء"), description: successMessage })
      await loadCompanies()
    } catch {
      toast({ title: tr("خطأ"), description: tr("تعذّر الاتصال بالخادم"), variant: "destructive" })
    } finally {
      setTrialSaving(false)
    }
  }

  const showDeviceConflict = (company: Company, device: ActivateCompanyResult["device"], conflictAccount?: ActivateCompanyResult["account"]) => {
    const since = formatSessionTime(device?.last_seen_at || device?.created_at)
    sessionMessagesRef.current?.clear?.()
    sessionMessagesRef.current?.show?.([{
      severity: "warn",
      sticky: true,
      closable: false,
      content: (
        <div className="flex w-full flex-col gap-3" dir={appDir()}>
          <div>
            <div className="font-bold">{tr("حسابك مسجَّل الدخول الآن من جهاز آخر")}</div>
            {conflictAccount?.name || conflictAccount?.email ? (
              <div className="mt-1 text-sm">
                {tr("الحساب: {0}", conflictAccount.name || conflictAccount.email || "")}
                {conflictAccount.name && conflictAccount.email ? <>{" "}<span dir="ltr" className="break-all">({conflictAccount.email})</span></> : null}
              </div>
            ) : null}
            <div className="mt-1 text-sm">
              {tr("الجهاز: {0}", deviceLabel(device?.user_agent))}
              {since ? <span> · {tr("آخر نشاط")} <span dir="ltr">{since}</span></span> : null}
            </div>
            <div className="mt-1 text-sm">{tr("هل تريد تسجيل الخروج من الجهاز الآخر والدخول من هذا الجهاز؟")}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { sessionMessagesRef.current?.clear?.(); void handleSelectCompany(company, true) }} className="cp-btn">
              {tr("نعم، سجّل الخروج من الجهاز الآخر وادخل هنا")}
            </button>
            <button type="button" onClick={() => sessionMessagesRef.current?.clear?.()} className="cp-btn-ghost">
              {tr("إلغاء")}
            </button>
          </div>
        </div>
      ),
    }])
  }

  // هذا الجهاز أُخرج: الحساب فُتح من جهاز آخر أو أُوقف المستخدم (auth-context ⇐ ?reason=)
  useEffect(() => {
    const reason = new URLSearchParams(window.location.search).get("reason")
    if (reason !== "other_device" && reason !== "account_disabled") return
    sessionMessagesRef.current?.show?.([reason === "other_device"
      ? { severity: "info", sticky: true, summary: "", detail: tr("تم تسجيل خروجك لأن حسابك فُتح من جهاز آخر") }
      : { severity: "error", sticky: true, summary: "", detail: tr("تم إيقاف حسابك — راجع مدير النظام") }])
    window.history.replaceState(null, "", window.location.pathname)
  }, [])

  const handleSelectCompany = async (company: Company, force = false) => {
    if (company.status !== "approved") return
    setSelecting(company.id)
    try {
      const result = await activateCompany(company.id, { force })
      if (result.code === "active_elsewhere") {
        setSelecting(null)
        showDeviceConflict(company, result.device, result.account)
        return
      }
      if (!result.success) {
        setError(result.error || tr("تعذّر فتح الشركة"))
        setSelecting(null)
        return
      }
      window.location.href = `/?company=${company.id}`
    } catch {
      setError(tr("تعذّر الاتصال بالخادم"))
      setSelecting(null)
    }
  }

  const handleLogout = async () => {
    await fetch("/api/management/auth/logout", { method: "POST" }).catch(() => {})
    router.push("/management/login")
  }

  const isCompanyExpired = (company: Company) => !!company.expiry_date && new Date(company.expiry_date).getTime() < Date.now()

  const readyCount = companies.filter((company) => company.status === "approved" && !isCompanyExpired(company)).length
  const pendingCount = companies.filter((company) => company.status === "pending").length

  if (loading) {
    return (
      <div className="cp-root flex items-center justify-center">
        <Loader2 className="h-9 w-9 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div dir={appDir()} className="cp-root">
      <header className="cp-bar">
        <div className="cp-wrap flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <NoonLogo size="md" />
          <div className="flex flex-wrap items-center gap-1">
            {account && (
              <div className="hidden min-w-0 max-w-64 px-3 text-end sm:block">
                <div className="truncate text-sm font-bold">{account.name || account.email}</div>
                {account.name && <div className="cp-muted truncate text-xs" dir="ltr">{account.email}</div>}
              </div>
            )}
            {isPlatformAdmin && <a href="/management/admin">{tr(" لوحة الإدارة")}</a>}
            <button type="button" onClick={() => setChangePasswordOpen(true)}>{tr(" تغيير كلمة المرور")}</button>
            <button type="button" onClick={handleLogout}>{tr(" تسجيل الخروج")}</button>
          </div>
        </div>
      </header>

      <ChangePasswordDialog open={changePasswordOpen} onOpenChange={setChangePasswordOpen} />

      <main className="cp-wrap px-4 py-8 sm:px-6 sm:py-10">
        <section className="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="cp-title">{tr("شركاتي ")}</h1>
            <p className="cp-muted mt-1 text-[15px] leading-7">{tr("اختر شركة للمتابعة إلى نظامها، أو أضف شركة جديدة أو تجريبية.")}</p>
          </div>
          {companies.length > 0 && (
            <dl className="cp-stats">
              <div><dt>{tr("كل الشركات")}</dt><dd>{companies.length}</dd></div>
              <div><dt>{tr("جاهزة للدخول")}</dt><dd className="is-ready">{readyCount}</dd></div>
              <div><dt>{tr("بانتظار الموافقة")}</dt><dd className={pendingCount > 0 ? "is-wait" : undefined}>{pendingCount}</dd></div>
            </dl>
          )}
        </section>

        <div className="cp-messages mb-6"><Messages innerRef={sessionMessagesRef} /></div>
        {error && <div role="alert" className="cp-alert is-error mb-6">{error}</div>}
        {notice && <div role="status" className="cp-alert mb-6">{notice}</div>}
        {companies.length === 0 && <p className="mb-5 text-[15px] font-semibold">{tr("لا توجد شركات بعد — أضف أول شركة لك للبدء باستخدام النظام")}</p>}

        <ul className="cp-grid">
          {companies.map((company) => {
            const status = STATUS_CONFIG[company.status]
            const isSelecting = selecting === company.id
            const isExpired = isCompanyExpired(company)
            const isReady = company.status === "approved" && !isExpired
            const canOpenCompany = isReady && selecting === null
            const provisioningStuck = company.status === "provisioning_failed" || (company.status === "provisioning" && company.provisioning_stale)

            return (
              // النقر على البطاقة كلها يفتح الشركة (راحة للفأرة)، والزر هو طريق لوحة المفاتيح
              <li key={company.id} className={`cp-card ${canOpenCompany ? "is-open" : ""}`} onClick={() => { if (canOpenCompany) void handleSelectCompany(company) }}>
                <div className="cp-head">
                  <span className={`cp-initial ${isReady ? `tone-${company.id % 3}` : "is-off"}`} aria-hidden="true">{company.name.trim().charAt(0).toUpperCase()}</span>
                  <div className="min-w-0 flex-1">
                    <h2 className="cp-name">{company.name}</h2>
                    <p className="mt-1.5 flex flex-wrap gap-1.5">
                      {isExpired && company.status === "approved"
                        ? <span className="cp-status is-late">{tr("الاشتراك منتهي")}</span>
                        : <span className={`cp-status ${status.tone}`}>{status.label}</span>}
                      {company.is_trial && <span className="cp-status is-muted">{tr("نسخة تجريبية")}</span>}
                      {company.demo_kind && <span className="cp-status is-wait">{tr("بيانات تجريبية")}</span>}
                    </p>
                  </div>
                </div>

                <dl className="cp-facts">
                  <div><dt>{tr("أُنشئت ")}</dt><dd>{formatArabicDate(new Date(company.created_at))}</dd></div>
                  {company.expiry_date && <div className={isExpired ? "is-late" : undefined}><dt>{tr("ينتهي الاشتراك ")}</dt><dd>{formatArabicDate(new Date(company.expiry_date))}</dd></div>}
                  {company.status === "approved" && company.login_code && (
                    <div title={tr("رمز الشركة للدخول باسم المستخدم: ") + company.login_code}>
                      <dt>{tr("رمز الشركة")}</dt>
                      <dd className="flex flex-wrap items-baseline justify-end gap-x-2">
                        <b dir="ltr" className="break-all">{company.login_code}</b>
                        {(company.member_role === "owner" || isPlatformAdmin) && (
                          <button type="button" onClick={(event) => { event.stopPropagation(); setCodeEdit({ company, code: company.login_code || "", error: "", saving: false }) }} className="cp-link">{tr("تغيير")}</button>
                        )}
                      </dd>
                    </div>
                  )}
                </dl>

                {company.status === "provisioning" && !company.provisioning_stale && (
                  <div className="space-y-2">
                    <div className="cp-progress" />
                    <p className="cp-muted text-sm leading-6">{tr("تم استلام الدفع — يتم الآن تجهيز قاعدة بيانات الشركة واعتمادها تلقائياً، لحظات وتصبح جاهزة.")}</p>
                  </div>
                )}
                {provisioningStuck && (
                  <p className="cp-alert is-error">
                    {company.status === "provisioning_failed" ? tr("تعذّر اعتماد الشركة") : tr("تأخر اعتماد الشركة")}{tr(" — الدفع محفوظ ولن يُطلب منك الدفع مرة أخرى.")}
                    {company.provisioning_error ? <span className="mt-1 block font-normal" dir="auto">{company.provisioning_error}</span> : null}
                  </p>
                )}
                {company.status === "approved" && company.demo_kind && (
                  <p className="cp-muted text-sm">{tr("بعد التجربة أفرغ البيانات التجريبية وابدأ العمل في الشركة نفسها.")}</p>
                )}
                {company.status === "approved" && !company.demo_kind && (company.is_trial || company.renewal_due) && !(paymentPopup && pricing) && (
                  <p className="cp-muted text-sm">{company.is_trial ? tr("للتحويل إلى نسخة حقيقية") : tr("لتمديد الاشتراك")}{tr(" تواصل مع إدارة النظام.")}</p>
                )}

                <div className="cp-actions" onClick={(event) => event.stopPropagation()}>
                  {isReady && (
                    <button type="button" disabled={!canOpenCompany} onClick={() => void handleSelectCompany(company)} className="cp-btn">
                      {isSelecting && <Loader2 className="h-4 w-4 animate-spin" />}{tr("دخول الشركة ")}
                    </button>
                  )}
                  {company.status === "approved" && company.demo_kind && (company.member_role === "owner" || isPlatformAdmin) && (
                    <button type="button" disabled={selecting !== null} onClick={() => setConvertDemo(company)} className={isExpired ? "cp-btn" : "cp-btn-ghost"}>{tr("ابدأ العمل الحقيقي")}</button>
                  )}
                  {company.status === "approved" && !company.demo_kind && (company.is_trial || company.renewal_due) && paymentPopup && pricing && (
                    <button type="button" onClick={() => setSubscription({ company, purpose: company.is_trial ? "upgrade" : "renewal" })} className={isExpired ? "cp-btn" : "cp-btn-ghost"}>
                      {company.is_trial ? tr("التحويل إلى نسخة حقيقية") : tr("تمديد الاشتراك")}
                    </button>
                  )}
                  {provisioningStuck && (
                    <button type="button" disabled={retryingId !== null} onClick={() => void retryProvisioning(company.id)} className="cp-btn">
                      {retryingId === company.id && <Loader2 className="h-4 w-4 animate-spin" />}{tr("اعادة المحاولة")}
                    </button>
                  )}
                  {company.status === "awaiting_payment" && (
                    <button type="button" disabled={payingId !== null} onClick={() => void startPayment(company.id)} className="cp-btn">
                      {payingId === company.id && <Loader2 className="h-4 w-4 animate-spin" />}{ONLINE_COMPANY_PAYMENT_VISIBLE ? tr("إكمال الدفع") : tr("إرسال للمبيعات")}
                    </button>
                  )}
                </div>
              </li>
            )
          })}

          <li>
            <button type="button" onClick={() => setShowAddDialog(true)} className="cp-add">
              <Plus className="h-8 w-8" aria-hidden="true" />
              <span className="text-[17px] font-bold">{tr("اضافة شركة جديدة")}</span>
              <span className="cp-muted text-sm">{paymentEnabled ? (ONLINE_COMPANY_PAYMENT_VISIBLE ? tr("ادفع إلكترونياً وتُفعَّل فوراً") : tr("أرسل طلبك للمبيعات وتُفعَّل بعد الاعتماد")) : tr("تُفعَّل بعد موافقة إدارة النظام")}</span>
            </button>
          </li>
          <li>
            <button type="button" disabled={trialLimitReached} onClick={() => setShowTrialDialog(true)} className="cp-add">
              <Gift className="h-8 w-8" aria-hidden="true" />
              <span className="text-[17px] font-bold">{tr("شركة تجريبية")}</span>
              {/* معلومة الانتهاء ظاهرة بلا حاجة لفتح الحوار؛ التاريخ الفعلي (اليوم + المدة) يُحسب داخل الحوار. */}
              <span className="cp-muted text-sm">{trialLimitReached ? tr("استخدمت الحد الأقصى: 4 شركات تجريبية") : <>{tr("مجانية لمدة ")}{TRIAL_EXPIRY_DAYS}{tr(" أيام — اعتماد فوري بلا انتظار")}</>}</span>
            </button>
          </li>
        </ul>

        <div className="mt-12 flex justify-center"><PoweredBy /></div>
      </main>

      {subscription && pricing && (
        <SubscriptionDialog
          company={{
            id: subscription.company.id, name: subscription.company.name, expiry_date: subscription.company.expiry_date,
            number_of_users: Number(subscription.company.number_of_users) || 1, number_of_branches: Number(subscription.company.number_of_branches) || 1,
            number_of_pos_points: Number(subscription.company.number_of_pos_points) || 0,
            number_of_restaurant_locations: Number(subscription.company.number_of_restaurant_locations) || 0,
          }}
          purpose={subscription.purpose}
          pricing={pricing}
          testMode={paymentTestMode}
          account={account}
          onLeadSent={() => toast({ title: tr("تم إرسال طلبك"), description: tr("سيتواصل معك فريق المبيعات قريباً، ويُفعَّل الاشتراك فور اعتماده من الإدارة.") })}
          onClose={() => setSubscription(null)}
          onDone={(expiryDate) => {
            const label = subscription.purpose === "upgrade" ? tr("تم تحويل الشركة إلى نسخة حقيقية") : tr("تم تمديد الاشتراك")
            setSubscription(null)
            const message = expiryDate ? tr("{0} — ينتهي الاشتراك في {1}", label, formatArabicDate(new Date(expiryDate))) : label
            setNotice(message)
            toast({ title: tr("تم الدفع"), description: message })
            void loadCompanies()
          }}
        />
      )}

      <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
        {/* تصميم 2026-11-21: أقسام واضحة — بيانات الشركة، حجم الترخيص (عدّادات بأزرار − / + وسعر كل إضافة)، ملخص الاشتراك */}
        <DialogContent dir={appDir()} className="cp-dialog max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-2xl gap-0 overflow-y-auto p-0">
          <DialogHeader className="border-b px-6 pb-3 pt-5 text-start">
            <DialogTitle className="text-xl font-bold">{tr("اضافة شركة جديدة")}</DialogTitle>
            <DialogDescription>{paymentEnabled ? (ONLINE_COMPANY_PAYMENT_VISIBLE ? tr("ادفع الاشتراك إلكترونياً وتُفعَّل الشركة فوراً.") : tr("أرسل طلبك لفريق المبيعات وتُفعَّل الشركة لسنة كاملة فور اعتمادها.")) : tr("تُرسل للموافقة من إدارة النظام قبل تفعيلها.")}</DialogDescription>
          </DialogHeader>

          <div className="space-y-5 px-6 py-5">
            {/* بيانات الشركة */}
            <section className="space-y-3">
              <h3 className="cp-heading">{tr("بيانات الشركة")}</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="new-company-name" className="cp-label">{tr("اسم الشركة")}</label>
                  <input id="new-company-name" value={newCompanyName} onChange={(e) => setNewCompanyName(e.target.value)} className="cp-field text-start" autoFocus />
                </div>
                <div>
                  <label htmlFor="new-company-mobile" className="cp-label">{tr("رقم الجوال")} <span className="text-[#b42318]">*</span></label>
                  <input id="new-company-mobile" type="tel" inputMode="tel" dir="ltr" placeholder="05XXXXXXXX" value={newCompanyMobile} onChange={(e) => setNewCompanyMobile(e.target.value)} className="cp-field text-start tabular-nums" aria-invalid={Boolean(newCompanyMobile.trim()) && !newCompanyMobileValid} />
                  {newCompanyMobile.trim() && !newCompanyMobileValid && <p className="cp-status is-late mt-1">{tr("رقم الجوال غير صحيح")}</p>}
                </div>
              </div>
            </section>

            {/* حجم الترخيص: عدّاد لكل عنصر */}
            <section className="space-y-3">
              <h3 className="cp-heading">{tr("حجم الترخيص")}</h3>
              <div className="!mt-0 grid grid-cols-1 gap-x-8 lg:grid-cols-2">
                {[
                  { key: "users", label: tr("عدد المستخدمين"), value: newCompanyUsers, set: setNewCompanyUsers, min: 1, price: pricing?.per_user },
                  { key: "branches", label: tr("عدد الفروع"), value: newCompanyBranches, set: setNewCompanyBranches, min: 1, price: pricing?.per_branch },
                  { key: "pos", label: tr("عدد نقاط البيع"), value: newCompanyPosPoints, set: setNewCompanyPosPoints, min: 0, price: pricing?.per_pos_point },
                  { key: "restaurants", label: tr("مواقع المطاعم"), value: newCompanyRestaurants, set: setNewCompanyRestaurants, min: 0, price: Number(pricing?.per_restaurant_location) || 0 },
                ].map((field) => {
                  const current = Number(field.value) || 0
                  return (
                    <div key={field.key} className="cp-line">
                      <div className="min-w-0">
                        <div className="font-semibold">{field.label}</div>
                        {paymentEnabled && pricing && Number(field.price) > 0 && (
                          <div className="cp-muted text-[13px]" dir={appDir()}>+<span dir="ltr" className="tabular-nums">{Number(field.price).toFixed(2)}</span> {tr("لكل إضافي")}</div>
                        )}
                      </div>
                      <div className="cp-stepper" data-ui-free>
                        <button type="button" aria-label={tr("إنقاص {0}", field.label)} disabled={current <= field.min} onClick={() => field.set(String(Math.max(field.min, current - 1)))}><Minus className="h-4 w-4" /></button>
                        <input type="number" min={field.min} value={field.value} onChange={(e) => field.set(e.target.value)} aria-label={field.label} />
                        <button type="button" aria-label={tr("زيادة {0}", field.label)} onClick={() => field.set(String(current + 1))}><Plus className="h-4 w-4" /></button>
                      </div>
                    </div>
                  )
                })}
              </div>
              {!(paymentEnabled && pricing) && <p className="cp-muted text-[13px]">{tr("العدد المطلوب للترخيص — يُعتمد مع طلب الشركة من إدارة النظام ويمكن زيادته لاحقاً.")}</p>}
            </section>

            {/* ملخص الاشتراك السنوي */}
            {paymentEnabled && pricing ? (() => {
              const quote = priceFor(pricing, { users: Number(newCompanyUsers) || 1, branches: Number(newCompanyBranches) || 1, posPoints: Number(newCompanyPosPoints) || 0, restaurantLocations: Number(newCompanyRestaurants) || 0 })
              return (
                <section>
                  <h3 className="cp-heading">{tr("تكلفة الاشتراك السنوي")}</h3>
                  {quote.lines.filter((line) => line.amount > 0).map((line) => (
                    <div key={line.label} className="cp-line"><span>{line.label}</span><span dir="ltr">{line.amount.toFixed(2)}</span></div>
                  ))}
                  <div className="cp-total"><span>{tr("الإجمالي السنوي")}</span><span dir="ltr">{quote.total.toFixed(2)} {quote.currency}</span></div>
                  <p className="cp-muted pt-2 text-[13px]">{ONLINE_COMPANY_PAYMENT_VISIBLE ? tr("الدفع ببطاقة عبر بوابة لحظة الآمنة، وتُنشأ الشركة فوراً بعد نجاح الدفع.") : tr("بعد الإنشاء أرسل بطاقة لفريق المبيعات، وتُفعَّل الشركة لسنة كاملة فور اعتمادها.")}</p>
                  {ONLINE_COMPANY_PAYMENT_VISIBLE && paymentTestMode && <p className="cp-alert is-wait mt-2" dir={appDir()}>{tr("وضع تجريبي: استخدم البطاقة ")}<span dir="ltr">4111 1111 1111 1111</span>{tr(" — تاريخ ")}<span dir="ltr">03/30</span> — CVV <span dir="ltr">004</span></p>}
                </section>
              )
            })() : null}
          </div>

          <DialogFooter className="sticky bottom-0 flex-row gap-2 border-t bg-card px-6 py-4 sm:justify-start sm:gap-2">
            <button
              type="button"
              onClick={handleAddCompany}
              disabled={saving || !newCompanyName.trim() || !newCompanyMobileValid || !(Number(newCompanyUsers) >= 1) || !(Number(newCompanyBranches) >= 1) || !(Number(newCompanyPosPoints || 0) >= 0) || !(Number(newCompanyRestaurants || 0) >= 0)}
              className="cp-btn flex-1"
            >
              {saving ? <><Loader2 className="h-4 w-4 animate-spin" />{paymentEnabled && ONLINE_COMPANY_PAYMENT_VISIBLE ? tr("جاري التحويل للدفع...") : tr("جاري الإنشاء...")}</> : paymentEnabled && ONLINE_COMPANY_PAYMENT_VISIBLE ? tr("الدفع وإنشاء الشركة") : paymentEnabled ? tr("إنشاء وإرسال للمبيعات") : tr("إنشاء")}
            </button>
            <button type="button" onClick={() => setShowAddDialog(false)} className="cp-btn-ghost">
              {tr("إلغاء")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showTrialDialog} onOpenChange={setShowTrialDialog}>
        <DialogContent dir={appDir()} className="cp-dialog max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-md overflow-y-auto">
          <DialogHeader className="text-start">
            <DialogTitle className="text-xl font-bold">{tr("شركة تجريبية")}</DialogTitle>
            <DialogDescription>{tr("تجربة كاملة للنظام بلا انتظار موافقة.")}</DialogDescription>
          </DialogHeader>
          <div>
            <label htmlFor="trial-company-name" className="cp-label">{tr("اسم الشركة")}</label>
            <input id="trial-company-name" value={trialCompanyName} onChange={(e) => setTrialCompanyName(e.target.value)} className="cp-field text-start" autoFocus />
          </div>
          <div>
            <label htmlFor="trial-company-mobile" className="cp-label">{tr("رقم الجوال")} <span className="text-[#b42318]">*</span></label>
            <input id="trial-company-mobile" type="tel" inputMode="tel" dir="ltr" placeholder="05XXXXXXXX" value={trialMobile} onChange={(e) => setTrialMobile(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && trialCompanyName.trim() && trialMobileValid && !trialSaving) void handleAddTrialCompany() }} className="cp-field text-start" aria-invalid={Boolean(trialMobile.trim()) && !trialMobileValid} />
            {trialMobile.trim() && !trialMobileValid && <p className="cp-status is-late mt-1">{tr("رقم الجوال غير صحيح")}</p>}
          </div>
          <fieldset>
            <legend className="cp-label">{tr("محتوى الشركة")}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {TRIAL_CONTENTS.map((content) => (
                <label key={content.value} className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 ${trialContent === content.value ? "border-[var(--primary)]" : "border-[var(--cp-line)]"}`}>
                  <input type="radio" name="trial-content" value={content.value} checked={trialContent === content.value} onChange={() => setTrialContent(content.value)} className="mt-1.5 h-4 w-4 shrink-0 accent-[var(--primary)]" />
                  <span className="min-w-0">
                    <span className="block font-bold">{content.label}</span>
                    <span className="cp-muted block text-sm leading-6">{content.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="cp-muted text-sm leading-6">
            <span>
              {tr("ستُعتمَد الشركة فوراً بلا انتظار موافقة، وتنتهي صلاحيتها تلقائياً بعد ")}{TRIAL_EXPIRY_DAYS}{tr(" أيام من الآن — بتاريخ")}{" "}
              <strong>{formatArabicDate(new Date(Date.now() + TRIAL_EXPIRY_DAYS * 24 * 60 * 60 * 1000))}</strong>.
            </span>
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <button type="button" onClick={() => setShowTrialDialog(false)} className="cp-btn-ghost">
              {tr("إلغاء")}
            </button>
            <button type="button" onClick={handleAddTrialCompany} disabled={trialSaving || !trialCompanyName.trim() || !trialMobileValid} className="cp-btn">
              {trialSaving ? <><Loader2 className="h-4 w-4 animate-spin" />{tr("جاري الإنشاء...")}</> : tr("إنشاء")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {convertDemo && (
        <ConvertDemoDialog company={convertDemo} onClose={() => setConvertDemo(null)} onDone={(name) => {
          setConvertDemo(null)
          setError("")
          setNotice(tr("شركة «{0}» جاهزة للعمل الحقيقي. ادخلها وسجّل أول سند.", name))
          void loadCompanies()
        }} />
      )}

      <Dialog open={!!codeEdit} onOpenChange={(open) => { if (!open) setCodeEdit(null) }}>
        <DialogContent dir={appDir()} className="cp-dialog max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-md overflow-y-auto">
          <DialogHeader className="text-start">
            <DialogTitle className="text-xl font-bold">{tr("رمز الشركة")}</DialogTitle>
            <DialogDescription>{tr("يدخل به موظفو الشركة مع اسم المستخدم وكلمة المرور. اتركه فارغاً ليعود رقم الشركة رمزاً.")}</DialogDescription>
          </DialogHeader>
          <div>
            <label htmlFor="company-login-code" className="cp-label">{codeEdit?.company.name}</label>
            <input id="company-login-code" dir="ltr" autoFocus value={codeEdit?.code ?? ""} placeholder={String(codeEdit?.company.id ?? "")}
              onChange={(e) => setCodeEdit((current) => current && { ...current, code: e.target.value, error: "" })}
              onKeyDown={(e) => { if (e.key === "Enter" && !codeEdit?.saving) void saveLoginCode() }}
              className="cp-field text-start" />
            <p className="cp-muted mt-1 text-[13px]">{tr("أحرف إنجليزية وأرقام و - و _ (من 2 إلى 30)")}</p>
            {codeEdit?.error && <p role="alert" className="cp-status is-late mt-1">{codeEdit.error}</p>}
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <button type="button" onClick={() => setCodeEdit(null)} className="cp-btn-ghost">
              {tr("إلغاء")}
            </button>
            <button type="button" onClick={() => void saveLoginCode()} disabled={codeEdit?.saving} className="cp-btn">
              {codeEdit?.saving ? <><Loader2 className="h-4 w-4 animate-spin" />{tr("جاري الحفظ...")}</> : tr("حفظ")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
