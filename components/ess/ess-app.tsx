"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import {
  BadgeCheck, CalendarDays, CalendarOff, Clock3, Fingerprint, HandCoins, Home, KeyRound, Landmark, ListChecks, Loader2, LogOut,
  Paperclip, Plus, Stethoscope, Timer, Wallet, X, XCircle,
} from "lucide-react"

// الخدمة الذاتية للموظف (/ess) — /api/ess/*. الدخول برمز الشركة + اسم المستخدم + كلمة المرور من «تعريف الموظف».

type Me = {
  company: { name: string; logo: string }
  employee: { id: number; employee_code: string; full_name: string; hire_date: string; department_name: string | null; job_name: string | null; branch_name: string | null; image_url: string | null; username: string }
  year: number
  balance: { annual_entitled: number; annual_carried: number; annual_used: number; annual_remaining: number; sick_used: number; unpaid_used: number; private_departure_hours: number; official_departure_hours: number } | null
  loans: Array<{ type: string; label: string; total: number; paid: number; remaining: number }>
  pending: number
  today: { check_in: string; check_out: string; status: string } | null
}
type RequestRow = {
  id: number; request_type: string; from_date: string | null; to_date: string | null; from_time: string | null; to_time: string | null
  hours: number | null; amount: number | null; installments: number | null; reason: string | null; status: string; review_note: string | null
  has_attachment: boolean; attachment_name: string | null; created_at: string; reviewed_at: string | null
}
type Tab = "home" | "requests" | "salary" | "attendance" | "leaves"

const REQUEST_TYPES: Record<string, { label: string; unit: "days" | "hours" | "amount"; icon: typeof CalendarDays; tone: string }> = {
  annual: { label: "إجازة سنوية", unit: "days", icon: CalendarDays, tone: "from-emerald-500 to-teal-600" },
  sick: { label: "إجازة مرضية", unit: "days", icon: Stethoscope, tone: "from-cyan-500 to-sky-600" },
  unpaid: { label: "إجازة بدون راتب", unit: "days", icon: CalendarOff, tone: "from-rose-400 to-rose-600" },
  private_departure: { label: "مغادرة خاصة", unit: "hours", icon: Timer, tone: "from-amber-400 to-orange-500" },
  official_departure: { label: "مغادرة رسمية", unit: "hours", icon: Clock3, tone: "from-slate-400 to-slate-600" },
  advance: { label: "سلفة", unit: "amount", icon: HandCoins, tone: "from-violet-500 to-purple-600" },
  loan: { label: "قرض", unit: "amount", icon: Landmark, tone: "from-indigo-500 to-blue-700" },
}
const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: "بانتظار الموافقة", tone: "bg-amber-50 text-amber-700 ring-amber-200" },
  approved: { label: "تمت الموافقة", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  rejected: { label: "مرفوض", tone: "bg-rose-50 text-rose-700 ring-rose-200" },
  cancelled: { label: "ملغى", tone: "bg-slate-100 text-slate-600 ring-slate-200" },
}
const SLIP_STATE: Record<string, string> = { paid: "مصروف", closed: "مغلق", open: "مفتوح (قابل للتعديل)", estimate: "تقديري — لم يُفتح راتب الشهر بعد", none: "غير متوفر" }
const MONTHS = ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"]

const num = (value: unknown, digits = 2) => (Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits })
const money = (value: unknown) => (Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const today = () => new Date().toISOString().slice(0, 10)
const monthStart = () => `${today().slice(0, 8)}01`
const logoSrc = (logo: string) => (!logo ? "" : /^(https?:|data:|\/)/i.test(logo) ? logo : `data:image/png;base64,${logo}`)
const daysBetween = (from: string | null, to: string | null) => (from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 : 0)

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...init })
  const data = await response.json().catch(() => ({}))
  if (response.status === 401) throw Object.assign(new Error(data.error || tr("انتهت الجلسة")), { unauthorized: true })
  if (!response.ok) throw new Error(data.error || tr("تعذر تنفيذ الطلب"))
  return data as T
}

function describe(row: RequestRow) {
  const meta = REQUEST_TYPES[row.request_type]
  if (!meta) return ""
  if (meta.unit === "days") return row.from_date === row.to_date ? String(row.from_date) : tr("من {0} إلى {1} ({2} يوم)", row.from_date || "", row.to_date || "", String(daysBetween(row.from_date, row.to_date)))
  if (meta.unit === "hours") return tr("{0} من {1} إلى {2} ({3} ساعة)", row.from_date || "", row.from_time || "", row.to_time || "", num(row.hours))
  return row.request_type === "loan" ? tr("{0} على {1} قسط", money(row.amount), String(row.installments || 1)) : money(row.amount)
}

export default function EssApp({ initialCompanyCode }: { initialCompanyCode: string }) {
  const [me, setMe] = useState<Me | null>(null)
  const [state, setState] = useState<"loading" | "login" | "ready">("loading")
  const [tab, setTab] = useState<Tab>("home")
  const [requestType, setRequestType] = useState<string | null>(null)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [requestsVersion, setRequestsVersion] = useState(0)

  const loadMe = useCallback(async () => {
    try {
      setMe(await api<Me>("/api/ess/me"))
      setState("ready")
    } catch (error: any) {
      if (error?.unauthorized) setState("login")
      else { setState((current) => (current === "loading" ? "login" : current)) }
    }
  }, [])
  useEffect(() => { void loadMe() }, [loadMe])

  const logout = async () => {
    await fetch("/api/ess/logout", { method: "POST" }).catch(() => undefined)
    setMe(null)
    setTab("home")
    setState("login")
  }

  if (state === "loading") return <Shell><div className="grid min-h-[70vh] place-items-center"><Loader2 className="h-8 w-8 animate-spin text-emerald-700" /></div></Shell>
  if (state === "login" || !me) return <Shell><LoginView initialCompanyCode={initialCompanyCode} onDone={() => void loadMe()} /></Shell>

  return <Shell>
    <header className="bg-gradient-to-bl from-emerald-700 via-emerald-800 to-teal-900 px-4 pb-16 pt-5 text-white">
      <div className="mx-auto flex max-w-3xl items-center gap-3">
        {me.company.logo ? <img src={logoSrc(me.company.logo)} alt="" className="h-10 w-10 rounded-xl bg-white object-contain p-1" /> : null}
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-emerald-100">{me.company.name || tr("الخدمة الذاتية للموظف")}</p>
          <p className="truncate text-sm font-bold">{tr("الخدمة الذاتية للموظف")}</p>
        </div>
        <button type="button" onClick={() => setPasswordOpen(true)} className="rounded-xl bg-white/10 p-2 hover:bg-white/20" title={tr("تغيير كلمة المرور")}><KeyRound className="h-5 w-5" /></button>
        <button type="button" onClick={() => void logout()} className="rounded-xl bg-white/10 p-2 hover:bg-white/20" title={tr("تسجيل الخروج")}><LogOut className="h-5 w-5" /></button>
      </div>
      <div className="mx-auto mt-5 flex max-w-3xl items-center gap-3">
        <div className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-2xl bg-white/15 text-xl font-bold ring-2 ring-white/30">
          {me.employee.image_url ? <img src={me.employee.image_url} alt="" className="h-full w-full object-cover" /> : me.employee.full_name.slice(0, 1)}
        </div>
        <div className="min-w-0">
          <p className="truncate text-lg font-bold">{me.employee.full_name}</p>
          <p className="truncate text-xs text-emerald-100">{[me.employee.employee_code, me.employee.job_name, me.employee.department_name].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
    </header>

    <main className="mx-auto -mt-10 max-w-3xl px-3 pb-28">
      {tab === "home" && <HomeTab me={me} onRequest={setRequestType} onTab={setTab} />}
      {tab === "requests" && <RequestsTab version={requestsVersion} onNew={() => setRequestType("annual")} onChanged={() => void loadMe()} />}
      {tab === "salary" && <SalaryTab />}
      {tab === "attendance" && <AttendanceTab />}
      {tab === "leaves" && <LeavesTab />}
    </main>

    <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div className="mx-auto grid max-w-3xl grid-cols-5">
        {([
          ["home", tr("الرئيسية"), Home],
          ["requests", tr("طلباتي"), ListChecks],
          ["salary", tr("راتبي"), Wallet],
          ["attendance", tr("الدوام"), Fingerprint],
          ["leaves", tr("إجازاتي"), CalendarDays],
        ] as Array<[Tab, string, typeof Home]>).map(([key, label, Icon]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`relative flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-bold ${tab === key ? "text-emerald-700" : "text-slate-500"}`}>
            <Icon className="h-5 w-5" />{label}
            {key === "requests" && me.pending > 0 && <span className="absolute top-1.5 ms-6 min-w-4 rounded-full bg-amber-500 px-1 text-[10px] text-white">{me.pending}</span>}
          </button>
        ))}
      </div>
    </nav>

    {requestType && <RequestSheet initialType={requestType} me={me} onClose={() => setRequestType(null)} onSaved={() => { setRequestType(null); setRequestsVersion((v) => v + 1); setTab("requests"); void loadMe() }} />}
    {passwordOpen && <PasswordSheet onClose={() => setPasswordOpen(false)} />}
  </Shell>
}

function Shell({ children }: { children: ReactNode }) {
  return <div dir={appDir()} className="min-h-screen bg-slate-100 text-slate-800" style={{ fontFamily: "var(--font-ibm-plex-arabic, 'IBM Plex Sans Arabic'), Tahoma, sans-serif" }}>{children}</div>
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${className}`}>{children}</section>
}

function ErrorText({ text }: { text: string }) {
  return text ? <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{text}</p> : null
}

const field = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
const label = "mb-1.5 block text-xs font-bold text-slate-600"

// ── الدخول ──
function LoginView({ initialCompanyCode, onDone }: { initialCompanyCode: string; onDone: () => void }) {
  const [form, setForm] = useState({ companyCode: initialCompanyCode, username: "", password: "" })
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (initialCompanyCode) return
    const saved = window.localStorage.getItem("ess_company_code")
    if (saved) setForm((current) => ({ ...current, companyCode: saved }))
  }, [initialCompanyCode])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      await api("/api/ess/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) })
      window.localStorage.setItem("ess_company_code", form.companyCode.trim())
      onDone()
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : tr("تعذر تسجيل الدخول"))
    } finally {
      setBusy(false)
    }
  }
  return <div className="grid min-h-screen place-items-center bg-gradient-to-bl from-emerald-700 via-emerald-800 to-teal-900 p-4">
    <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 shadow-2xl">
      <div className="text-center">
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-700"><BadgeCheck className="h-7 w-7" /></div>
        <h1 className="text-xl font-bold text-slate-900">{tr("الخدمة الذاتية للموظف")}</h1>
        <p className="mt-1 text-sm text-slate-500">{tr("ادخل باسم المستخدم وكلمة المرور من قسم شؤون الموظفين")}</p>
      </div>
      <div><label className={label}>{tr("رمز الشركة")}</label><input dir="ltr" className={field} value={form.companyCode} onChange={(e) => setForm({ ...form, companyCode: e.target.value })} autoComplete="organization" /></div>
      <div><label className={label}>{tr("اسم المستخدم")}</label><input dir="ltr" className={field} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="username" autoCapitalize="none" /></div>
      <div><label className={label}>{tr("كلمة المرور")}</label><input dir="ltr" type="password" className={field} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" /></div>
      <ErrorText text={error} />
      <button type="submit" disabled={busy} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 font-bold text-white shadow hover:bg-emerald-800 disabled:opacity-70">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}{tr("دخول")}
      </button>
    </form>
  </div>
}

// ── الرئيسية ──
function HomeTab({ me, onRequest, onTab }: { me: Me; onRequest: (type: string) => void; onTab: (tab: Tab) => void }) {
  const loans = me.loans.filter((row) => row.remaining > 0)
  return <div className="space-y-3">
    <div className="grid grid-cols-2 gap-3">
      <Card>
        <p className="text-xs font-bold text-slate-500">{tr("رصيد الإجازة السنوية {0}", String(me.year))}</p>
        <p className="mt-1 text-3xl font-bold text-emerald-700">{num(me.balance?.annual_remaining)}<span className="ms-1 text-sm font-semibold text-slate-500">{tr("يوم")}</span></p>
        <p className="mt-1 text-xs text-slate-500">{tr("المستحق {0} · المستخدم {1}", num((me.balance?.annual_entitled || 0) + (me.balance?.annual_carried || 0)), num(me.balance?.annual_used))}</p>
      </Card>
      <Card>
        <p className="text-xs font-bold text-slate-500">{tr("دوام اليوم")}</p>
        {me.today?.check_in
          ? <p className="mt-1 text-2xl font-bold text-slate-800" dir="ltr">{me.today.check_in}{me.today.check_out ? ` – ${me.today.check_out}` : ""}</p>
          : <p className="mt-2 text-sm font-semibold text-slate-400">{tr("لا توجد بصمة بعد")}</p>}
        <button type="button" onClick={() => onTab("attendance")} className="mt-1 text-xs font-bold text-emerald-700">{tr("تقرير الدخول والخروج")}</button>
      </Card>
    </div>

    <Card>
      <h2 className="mb-3 text-sm font-bold text-slate-700">{tr("طلب جديد")}</h2>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {Object.entries(REQUEST_TYPES).map(([key, meta]) => {
          const Icon = meta.icon
          return <button key={key} type="button" onClick={() => onRequest(key)} className="flex flex-col items-center gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-3 text-center hover:border-emerald-200 hover:bg-emerald-50">
            <span className={`grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br text-white shadow ${meta.tone}`}><Icon className="h-5 w-5" /></span>
            <span className="text-xs font-bold leading-tight text-slate-700">{tr(meta.label)}</span>
          </button>
        })}
      </div>
    </Card>

    {me.pending > 0 && <button type="button" onClick={() => onTab("requests")} className="flex w-full items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
      <span>{tr("لديك {0} طلب بانتظار الموافقة", String(me.pending))}</span><ListChecks className="h-5 w-5" />
    </button>}

    {loans.length > 0 && <Card>
      <h2 className="mb-2 text-sm font-bold text-slate-700">{tr("السلف والقروض")}</h2>
      <div className="divide-y divide-slate-100">
        {loans.map((row) => <div key={row.type} className="flex items-center justify-between py-2 text-sm">
          <span className="font-semibold">{tr(row.label)}</span>
          <span className="text-slate-500">{tr("المتبقي")} <b className="text-slate-800">{money(row.remaining)}</b> / {money(row.total)}</span>
        </div>)}
      </div>
    </Card>}

    <Card>
      <h2 className="mb-2 text-sm font-bold text-slate-700">{tr("بياناتي")}</h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div><dt className="text-xs text-slate-500">{tr("رقم الموظف")}</dt><dd className="font-semibold">{me.employee.employee_code}</dd></div>
        <div><dt className="text-xs text-slate-500">{tr("تاريخ التعيين")}</dt><dd className="font-semibold">{me.employee.hire_date}</dd></div>
        <div><dt className="text-xs text-slate-500">{tr("القسم")}</dt><dd className="font-semibold">{me.employee.department_name || "—"}</dd></div>
        <div><dt className="text-xs text-slate-500">{tr("الفرع")}</dt><dd className="font-semibold">{me.employee.branch_name || "—"}</dd></div>
      </dl>
    </Card>
  </div>
}

// ── طلب جديد ──
function RequestSheet({ initialType, me, onClose, onSaved }: { initialType: string; me: Me; onClose: () => void; onSaved: () => void }) {
  const [type, setType] = useState(initialType)
  const [form, setForm] = useState({ from_date: today(), to_date: today(), from_time: "", to_time: "", amount: "", installments: "6", reason: "" })
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const meta = REQUEST_TYPES[type]
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }))
  const days = meta.unit === "days" ? daysBetween(form.from_date, form.to_date) : 0
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const body = new FormData()
      body.set("request_type", type)
      for (const [key, value] of Object.entries(form)) body.set(key, value)
      if (file) body.set("file", file)
      await api("/api/ess/requests", { method: "POST", body })
      onSaved()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : tr("تعذر إرسال الطلب"))
    } finally {
      setBusy(false)
    }
  }
  return <Sheet title={tr("طلب جديد")} onClose={onClose}>
    <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(REQUEST_TYPES).map(([key, item]) => <button key={key} type="button" onClick={() => setType(key)}
          className={`rounded-full px-3 py-1.5 text-xs font-bold ring-1 ${type === key ? "bg-emerald-700 text-white ring-emerald-700" : "bg-white text-slate-600 ring-slate-200"}`}>{tr(item.label)}</button>)}
      </div>
      {type === "annual" && me.balance && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{tr("رصيدك المتبقي {0} يوم", num(me.balance.annual_remaining))}</p>}
      {meta.unit === "days" && <div className="grid grid-cols-2 gap-3">
        <div><label className={label}>{tr("من تاريخ")}</label><input type="date" className={field} value={form.from_date} onChange={(e) => { set("from_date", e.target.value); if (form.to_date < e.target.value) set("to_date", e.target.value) }} /></div>
        <div><label className={label}>{tr("إلى تاريخ")}</label><input type="date" className={field} value={form.to_date} min={form.from_date} onChange={(e) => set("to_date", e.target.value)} /></div>
        {days > 0 && <p className="col-span-2 text-xs text-slate-500">{tr("{0} يوم تقويمي — تُستثنى العطل عند الاعتماد حسب إعدادات الشركة", String(days))}</p>}
      </div>}
      {meta.unit === "hours" && <div className="grid grid-cols-3 gap-3">
        <div className="col-span-3 sm:col-span-1"><label className={label}>{tr("التاريخ")}</label><input type="date" className={field} value={form.from_date} onChange={(e) => set("from_date", e.target.value)} /></div>
        <div><label className={label}>{tr("من ساعة")}</label><input type="time" className={field} value={form.from_time} onChange={(e) => set("from_time", e.target.value)} /></div>
        <div><label className={label}>{tr("إلى ساعة")}</label><input type="time" className={field} value={form.to_time} onChange={(e) => set("to_time", e.target.value)} /></div>
      </div>}
      {meta.unit === "amount" && <div className="grid grid-cols-2 gap-3">
        <div className={type === "loan" ? "" : "col-span-2"}><label className={label}>{tr("المبلغ")}</label><input type="number" inputMode="decimal" min={0} step="any" className={field} value={form.amount} onChange={(e) => set("amount", e.target.value)} /></div>
        {type === "loan" && <div><label className={label}>{tr("عدد الأقساط الشهرية")}</label><input type="number" inputMode="numeric" min={1} max={120} className={field} value={form.installments} onChange={(e) => set("installments", e.target.value)} /></div>}
        {type === "loan" && Number(form.amount) > 0 && Number(form.installments) > 0 && <p className="col-span-2 text-xs text-slate-500">{tr("القسط الشهري التقريبي {0}", money(Number(form.amount) / Number(form.installments)))}</p>}
      </div>}
      <div><label className={label}>{tr("السبب / ملاحظات")}</label><textarea className={`${field} h-24 py-2`} value={form.reason} onChange={(e) => set("reason", e.target.value)} /></div>
      <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-slate-300 px-3 py-3 text-sm text-slate-600 hover:bg-slate-50">
        <Paperclip className="h-4 w-4" /><span className="min-w-0 flex-1 truncate">{file ? file.name : type === "sick" ? tr("إرفاق التقرير الطبي (صورة أو PDF)") : tr("إرفاق ملف (اختياري)")}</span>
        {file && <button type="button" onClick={(e) => { e.preventDefault(); setFile(null) }} className="text-rose-600"><X className="h-4 w-4" /></button>}
        <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
      </label>
      <ErrorText text={error} />
      <button type="submit" disabled={busy} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 font-bold text-white hover:bg-emerald-800 disabled:opacity-70">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}{tr("إرسال الطلب")}
      </button>
    </form>
  </Sheet>
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center" onClick={onClose}>
    <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()} dir={appDir()}>
      <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold">{title}</h2><button type="button" onClick={onClose} className="rounded-xl p-1.5 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
      {children}
    </div>
  </div>
}

function PasswordSheet({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ current: "", next: "", confirm: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [done, setDone] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (form.next !== form.confirm) { setError(tr("تأكيد كلمة المرور غير مطابق")); return }
    setBusy(true)
    setError("")
    try {
      await api("/api/ess/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ current: form.current, next: form.next }) })
      setDone(true)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : tr("تعذر تغيير كلمة المرور"))
    } finally {
      setBusy(false)
    }
  }
  return <Sheet title={tr("تغيير كلمة المرور")} onClose={onClose}>
    {done ? <p className="rounded-xl bg-emerald-50 px-3 py-3 text-sm font-bold text-emerald-700">{tr("تم تغيير كلمة المرور")}</p> : <form onSubmit={submit} className="space-y-3">
      <div><label className={label}>{tr("كلمة المرور الحالية")}</label><input dir="ltr" type="password" className={field} value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} autoComplete="current-password" /></div>
      <div><label className={label}>{tr("كلمة المرور الجديدة")}</label><input dir="ltr" type="password" className={field} value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} autoComplete="new-password" /></div>
      <div><label className={label}>{tr("تأكيد كلمة المرور الجديدة")}</label><input dir="ltr" type="password" className={field} value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} autoComplete="new-password" /></div>
      <ErrorText text={error} />
      <button type="submit" disabled={busy} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 font-bold text-white disabled:opacity-70">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{tr("حفظ")}</button>
    </form>}
  </Sheet>
}

// ── طلباتي ──
function RequestsTab({ version, onNew, onChanged }: { version: number; onNew: () => void; onChanged: () => void }) {
  const [rows, setRows] = useState<RequestRow[] | null>(null)
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    try { setRows((await api<{ rows: RequestRow[] }>("/api/ess/requests")).rows) } catch (loadError) { setError(loadError instanceof Error ? loadError.message : "") }
  }, [])
  useEffect(() => { void load() }, [load, version])
  const cancel = async (row: RequestRow) => {
    if (!window.confirm(tr("إلغاء طلب {0}؟", tr(REQUEST_TYPES[row.request_type]?.label || "")))) return
    try { await api(`/api/ess/requests?id=${row.id}`, { method: "DELETE" }); await load(); onChanged() } catch (cancelError) { setError(cancelError instanceof Error ? cancelError.message : "") }
  }
  return <div className="space-y-3">
    <Card className="flex items-center justify-between">
      <h2 className="font-bold">{tr("طلباتي")}</h2>
      <button type="button" onClick={onNew} className="flex items-center gap-1 rounded-xl bg-emerald-700 px-3 py-2 text-sm font-bold text-white"><Plus className="h-4 w-4" />{tr("طلب جديد")}</button>
    </Card>
    <ErrorText text={error} />
    {!rows ? <Spinner /> : !rows.length ? <Card className="text-center text-sm text-slate-500">{tr("لا توجد طلبات بعد")}</Card> : rows.map((row) => {
      const meta = REQUEST_TYPES[row.request_type]
      const Icon = meta?.icon || ListChecks
      return <Card key={row.id}>
        <div className="flex items-start gap-3">
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white ${meta?.tone || "from-slate-400 to-slate-600"}`}><Icon className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">{tr(meta?.label || row.request_type)}</p>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ${STATUS[row.status]?.tone || ""}`}>{tr(STATUS[row.status]?.label || row.status)}</span>
            </div>
            <p className="mt-1 text-sm text-slate-700" dir="auto">{describe(row)}</p>
            {row.reason && <p className="mt-1 text-xs text-slate-500">{row.reason}</p>}
            {row.review_note && row.status !== "pending" && <p className={`mt-2 rounded-lg px-2 py-1 text-xs ${row.status === "rejected" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>{row.review_note}</p>}
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
              <span>{tr("قُدِّم في {0}", row.created_at)}</span>
              {row.status === "pending" && <button type="button" onClick={() => void cancel(row)} className="flex items-center gap-1 font-bold text-rose-600"><XCircle className="h-3.5 w-3.5" />{tr("إلغاء الطلب")}</button>}
            </div>
          </div>
        </div>
      </Card>
    })}
  </div>
}

function Spinner() {
  return <div className="grid place-items-center py-10"><Loader2 className="h-6 w-6 animate-spin text-emerald-700" /></div>
}

// ── راتبي ──
function SalaryTab() {
  const now = new Date()
  const [period, setPeriod] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 })
  const [slip, setSlip] = useState<any>(undefined)
  const [error, setError] = useState("")
  useEffect(() => {
    let cancelled = false
    setSlip(undefined)
    setError("")
    api<{ slip: any }>(`/api/ess/salary?year=${period.year}&month=${period.month}`)
      .then((data) => { if (!cancelled) setSlip(data.slip) })
      .catch((loadError) => { if (!cancelled) { setSlip(null); setError(loadError instanceof Error ? loadError.message : "") } })
    return () => { cancelled = true }
  }, [period])
  const step = (delta: number) => setPeriod((current) => { const index = current.year * 12 + current.month - 1 + delta; return { year: Math.floor(index / 12), month: (index % 12) + 1 } })
  const pay = slip?.pay
  const lines: Array<[string, number, string?]> = pay ? [
    [tr("الراتب الأساسي"), pay.basic_salary],
    [tr("الإضافات"), pay.earnings, "text-emerald-700"],
    [tr("إضافات الدوام (إضافي)"), pay.attendance_earnings, "text-emerald-700"],
    [tr("الخصومات"), -pay.deductions, "text-rose-700"],
    [tr("خصومات الدوام والإجازات"), -pay.attendance_deductions, "text-rose-700"],
    [tr("ضريبة الدخل"), -pay.income_tax, "text-rose-700"],
    [tr("قسط السلف"), -pay.advance_deductions, "text-rose-700"],
    [tr("قسط القروض"), -pay.loan_deductions, "text-rose-700"],
    [tr("خصم نقدي"), -pay.cash_deductions, "text-rose-700"],
  ] : []
  return <div className="space-y-3">
    <MonthPicker year={period.year} month={period.month} onStep={step} />
    <ErrorText text={error} />
    {slip === undefined ? <Spinner /> : !slip || !pay ? <Card className="text-center text-sm text-slate-500">{slip?.warning || tr("لا يوجد راتب لهذا الشهر")}</Card> : <>
      <Card className="bg-gradient-to-bl from-emerald-600 to-teal-700 text-white">
        <p className="text-xs text-emerald-100">{tr("صافي الراتب")} · {tr(SLIP_STATE[slip.state] || slip.state)}</p>
        <p className="mt-1 text-4xl font-bold" dir="ltr">{money(pay.net_salary)}</p>
        <p className="mt-1 text-xs text-emerald-100">{slip.employee?.currency_name}</p>
      </Card>
      <Card>
        <h2 className="mb-2 text-sm font-bold text-slate-700">{tr("تفاصيل الراتب")}</h2>
        <div className="divide-y divide-slate-100 text-sm">
          {lines.filter(([, value], index) => index === 0 || Math.abs(Number(value) || 0) > 0.0001).map(([name, value, tone]) => <div key={name} className="flex justify-between py-2"><span>{name}</span><b className={tone || ""} dir="ltr">{money(value)}</b></div>)}
        </div>
      </Card>
      {Array.isArray(slip.items) && slip.items.length > 1 && <Card>
        <h2 className="mb-2 text-sm font-bold text-slate-700">{tr("بنود الراتب")}</h2>
        <div className="divide-y divide-slate-100 text-sm">
          {slip.items.map((item: any, index: number) => <div key={index} className="flex justify-between py-2"><span>{item.name}</span><b className={item.kind === "deduction" ? "text-rose-700" : ""} dir="ltr">{money(item.amount)}</b></div>)}
        </div>
      </Card>}
      {Array.isArray(slip.loans) && slip.loans.length > 0 && <Card>
        <h2 className="mb-2 text-sm font-bold text-slate-700">{tr("السلف والقروض")}</h2>
        <div className="divide-y divide-slate-100 text-sm">
          {slip.loans.map((row: any) => <div key={row.type} className="flex justify-between py-2"><span>{row.label}</span><span className="text-slate-500">{tr("المتبقي")} <b className="text-slate-800">{money(row.remaining)}</b></span></div>)}
        </div>
      </Card>}
      {slip.day_totals && <Card>
        <h2 className="mb-2 text-sm font-bold text-slate-700">{tr("دوام الشهر")}</h2>
        <div className="grid grid-cols-2 gap-2 text-center text-sm sm:grid-cols-4">
          <Stat label={tr("أيام الحضور")} value={num(slip.day_totals.present_days, 0)} />
          <Stat label={tr("ساعات العمل")} value={num(slip.day_totals.worked_hours)} />
          <Stat label={tr("ساعات إضافية")} value={num(slip.day_totals.overtime_hours)} />
          <Stat label={tr("دقائق التأخير")} value={num(slip.day_totals.late_minutes, 0)} />
        </div>
      </Card>}
    </>}
  </div>
}

function Stat({ label: text, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-slate-50 px-2 py-3"><p className="text-lg font-bold text-slate-800">{value}</p><p className="text-[11px] text-slate-500">{text}</p></div>
}

function MonthPicker({ year, month, onStep }: { year: number; month: number; onStep: (delta: number) => void }) {
  return <Card className="flex items-center justify-between py-2">
    <button type="button" onClick={() => onStep(-1)} className="rounded-xl px-3 py-2 text-xl font-bold text-emerald-700 hover:bg-emerald-50">‹</button>
    <p className="font-bold">{tr(MONTHS[month - 1])} {year}</p>
    <button type="button" onClick={() => onStep(1)} className="rounded-xl px-3 py-2 text-xl font-bold text-emerald-700 hover:bg-emerald-50">›</button>
  </Card>
}

// ── تقرير الدخول والخروج ──
function AttendanceTab() {
  const [range, setRange] = useState({ from: monthStart(), to: today() })
  const [data, setData] = useState<any>(undefined)
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    setData(undefined)
    setError("")
    try { setData(await api(`/api/ess/attendance?from=${range.from}&to=${range.to}`)) } catch (loadError) { setData(null); setError(loadError instanceof Error ? loadError.message : "") }
  }, [range])
  useEffect(() => { void load() }, [load])
  return <div className="space-y-3">
    <Card className="grid grid-cols-2 gap-3">
      <div><label className={label}>{tr("من تاريخ")}</label><input type="date" className={field} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
      <div><label className={label}>{tr("إلى تاريخ")}</label><input type="date" className={field} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
    </Card>
    <ErrorText text={error} />
    {data === undefined ? <Spinner /> : data && <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={tr("أيام الحضور")} value={num(data.totals.days, 0)} />
        <Stat label={tr("ساعات العمل")} value={num(data.totals.hours)} />
        <Stat label={tr("ساعات إضافية")} value={num(data.totals.overtime)} />
        <Stat label={tr("دقائق التأخير")} value={num(data.totals.late, 0)} />
      </div>
      {!data.rows.length ? <Card className="text-center text-sm text-slate-500">{tr("لا توجد حركات دخول وخروج في الفترة")}</Card> : <Card className="p-0">
        <div className="divide-y divide-slate-100">
          {data.rows.map((row: any) => <div key={row.date} className="flex items-center gap-3 px-4 py-3">
            <div className="w-20 shrink-0"><p className="text-sm font-bold">{row.date.slice(5)}</p><p className="text-[11px] text-slate-500">{row.weekday}</p></div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold" dir="ltr" style={{ textAlign: "start" }}>{row.check_in || "—"} → {row.check_out || "—"}</p>
              <p className="text-[11px] text-slate-500">{[row.status, row.late_minutes ? tr("تأخير {0} د", String(row.late_minutes)) : "", row.early_minutes ? tr("خروج مبكر {0} د", String(row.early_minutes)) : "", row.overtime_hours ? tr("إضافي {0} س", num(row.overtime_hours)) : ""].filter(Boolean).join(" · ")}</p>
            </div>
            <p className="shrink-0 text-sm font-bold text-emerald-700">{row.worked_hours ? tr("{0} س", num(row.worked_hours)) : ""}</p>
          </div>)}
        </div>
      </Card>}
    </>}
  </div>
}

// ── تقرير الإجازات ──
function LeavesTab() {
  const [year, setYear] = useState(new Date().getFullYear())
  const [data, setData] = useState<any>(undefined)
  const [error, setError] = useState("")
  useEffect(() => {
    let cancelled = false
    setData(undefined)
    setError("")
    api(`/api/ess/leaves?year=${year}`).then((result) => { if (!cancelled) setData(result) }).catch((loadError) => { if (!cancelled) { setData(null); setError(loadError instanceof Error ? loadError.message : "") } })
    return () => { cancelled = true }
  }, [year])
  const balance = data?.balance
  const summary = useMemo(() => balance ? [
    [tr("المستحق"), num(balance.annual_entitled)], [tr("المدوّر"), num(balance.annual_carried)], [tr("المستخدم"), num(balance.annual_used)], [tr("المتبقي"), num(balance.annual_remaining)],
  ] : [], [balance])
  return <div className="space-y-3">
    <Card className="flex items-center justify-between py-2">
      <button type="button" onClick={() => setYear(year - 1)} className="rounded-xl px-3 py-2 text-xl font-bold text-emerald-700 hover:bg-emerald-50">‹</button>
      <p className="font-bold">{year}</p>
      <button type="button" onClick={() => setYear(year + 1)} className="rounded-xl px-3 py-2 text-xl font-bold text-emerald-700 hover:bg-emerald-50">›</button>
    </Card>
    <ErrorText text={error} />
    {data === undefined ? <Spinner /> : data && <>
      {balance && <Card>
        <h2 className="mb-2 text-sm font-bold text-slate-700">{tr("رصيد الإجازة السنوية")}</h2>
        <div className="grid grid-cols-4 gap-2 text-center">{summary.map(([name, value]) => <Stat key={name} label={name} value={value} />)}</div>
        <div className="mt-3 grid grid-cols-2 gap-2 text-center text-sm sm:grid-cols-4">
          <Stat label={tr("مرضية (يوم)")} value={num(balance.sick_used)} />
          <Stat label={tr("بدون راتب (يوم)")} value={num(balance.unpaid_used)} />
          <Stat label={tr("مغادرة خاصة (س)")} value={num(balance.private_departure_hours)} />
          <Stat label={tr("مغادرة رسمية (س)")} value={num(balance.official_departure_hours)} />
        </div>
      </Card>}
      {!data.rows.length ? <Card className="text-center text-sm text-slate-500">{tr("لا توجد إجازات أو مغادرات في هذه السنة")}</Card> : <Card className="p-0">
        <div className="divide-y divide-slate-100">
          {data.rows.map((row: any) => <div key={row.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <div className="min-w-0"><p className="font-bold">{tr(row.label)}</p><p className="text-xs text-slate-500" dir="auto">{row.from_date === row.to_date ? row.from_date : `${row.from_date} → ${row.to_date}`}{row.from_time ? ` · ${row.from_time}–${row.to_time || ""}` : ""}</p></div>
            <b className="shrink-0 text-emerald-700">{row.hours ? tr("{0} س", num(row.hours)) : tr("{0} يوم", num(row.days))}</b>
          </div>)}
        </div>
      </Card>}
    </>}
  </div>
}
