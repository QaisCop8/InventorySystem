"use client"

// نافذة أول زيارة لصفحتي QR (المتجر /s والطاولة /t) — 3 خطوات: الاسم والجوال، الميلاد والجنس والموقع، الأصناف المفضلة والموافقة.
// تُحفظ في guest_profiles_tbl (lib/guest-profiles.ts) لحملات SMS/واتساب وتهاني أعياد الميلاد. الزبون يستطيع «لاحقاً».
import { useEffect, useState } from "react"
import { Cake, Check, Crown, Gift, Heart, KeyRound, Loader2, Mail, MapPin, MessageCircle, MessageSquareText, Phone, Search, ShieldCheck, User, X } from "lucide-react"

type Item = { id: number; name: string; category: string }
export type GuestProfileSaved = { name: string; phone: string; address: string }

const toLatinDigits = (value: string) => value.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
const normalize = (value: string) => value.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[ً-ْ]/g, "").trim()

const MONTHS = ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"]
const daysIn = (year: number, month: number) => new Date(year || 2000, month, 0).getDate()

/** نافذة أول زيارة — 3 خطوات قصيرة (التصميم المعتمد 2026-12-19): 1 الاسم والجوال، 2 الميلاد والجنس والموقع، 3 الأصناف المفضلة والموافقة. */
export type GuestProfileInitial = {
  name: string; phone: string; address: string
  birth_date?: string | null; gender?: string | null; city?: string | null; latitude?: number | null; longitude?: number | null; favourites?: Item[]; consent_sms?: boolean
}

/** edit = «بياناتي»: نفس الخطوات معبأة بالبيانات المحفوظة، والحفظ يستبدل سجل هذا الجهاز */
/** loyaltyEnabled: برنامج النقاط الذهبية مفعّل ⇐ خيار «تفعيل النقاط الذهبية» في الخطوة الأخيرة: عند اختياره يظهر البريد ورمز التحقق
 *  (api: action=loyalty_otp)، والحفظ يُنشئ العضو (loyalty_join — lib/store-loyalty.ts) ثم تظهر بطاقة العضوية */
export function GuestProfilePopup({ api, device, items, initial, edit = false, loyaltyEnabled = false, whatsAppOtp = false, onDone, onLater }: {
  api: string; device: string; items: Item[]; initial: GuestProfileInitial; edit?: boolean; loyaltyEnabled?: boolean; whatsAppOtp?: boolean
  onDone: (saved: GuestProfileSaved) => void; onLater: () => void
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [joinLoyalty, setJoinLoyalty] = useState(false)
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [codeSentTo, setCodeSentTo] = useState("")
  // رمز التفعيل: واتساب لجوال الزبون (إن فُعّل في إعدادات الرسائل) أو البريد — مع واتساب يصبح البريد اختيارياً
  const [loyaltyChannel, setLoyaltyChannel] = useState<"whatsapp" | "email">(whatsAppOtp ? "whatsapp" : "email")
  const [sendingCode, setSendingCode] = useState(false)
  const [joined, setJoined] = useState<{ card_number: string; points: number; created: boolean; program_name: string; saved: GuestProfileSaved } | null>(null)
  const totalSteps = 3
  const [name, setName] = useState(initial.name)
  const [phone, setPhone] = useState(initial.phone)
  const [dob, setDob] = useState(() => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(initial.birth_date || "")
    return m ? { day: String(Number(m[3])), month: String(Number(m[2])), year: m[1] } : { day: "", month: "", year: "" }
  })
  const [gender, setGender] = useState<"" | "M" | "F">(initial.gender === "M" || initial.gender === "F" ? initial.gender : "")
  const [city, setCity] = useState(initial.city || "")
  const [address, setAddress] = useState(initial.address)
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(initial.latitude != null && initial.longitude != null ? { lat: Number(initial.latitude), lng: Number(initial.longitude) } : null)
  const [locating, setLocating] = useState(false)
  const [favourites, setFavourites] = useState<Item[]>(initial.favourites || [])
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState("")
  const [found, setFound] = useState<Item[]>(items.slice(0, 40))
  const [consent, setConsent] = useState(initial.consent_sms !== false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  // جوال مسجّل من جهاز/متصفح غير مربوط به: تحقق برمز (SMS أو البريد المسجّل) قبل استعادة البيانات أو تعديلها — lib/guest-profiles.ts
  type VerifyChannel = { kind: "whatsapp" | "sms" | "email"; to: string }
  const [verify, setVerify] = useState<null | { channels: VerifyChannel[]; sent: "" | VerifyChannel["kind"]; code: string; busy: boolean }>(null)
  const [restored, setRestored] = useState(false)
  const [checking, setChecking] = useState(false)

  const categories = [...new Set(items.map((item) => item.category).filter(Boolean))].slice(0, 12)

  // بحث الأصناف: محلياً أولاً ثم من الخادم (قوائم المتجر مقسّمة لصفحات)
  useEffect(() => {
    const q = query.trim()
    if (!q && !category) { setFound(items.slice(0, 40)); return }
    setFound(items.filter((item) => (!category || item.category === category) && (!q || normalize(item.name).includes(normalize(q)))).slice(0, 40))
    const timer = window.setTimeout(() => {
      void fetch(`${api}?items=1&q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}&offset=0`, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((body) => { if (Array.isArray(body?.items) && body.items.length) setFound(body.items.slice(0, 40)) })
        .catch(() => {})
    }, 300)
    return () => window.clearTimeout(timer)
  }, [query, category, items, api])

  const toggle = (item: Item) => setFavourites((current) => current.some((row) => row.id === item.id) ? current.filter((row) => row.id !== item.id) : current.length >= 15 ? current : [...current, item])

  const locate = () => {
    if (!("geolocation" in navigator)) { setError("تحديد الموقع غير مدعوم في هذا المتصفح"); return }
    setLocating(true); setError("")
    navigator.geolocation.getCurrentPosition(
      (position) => { setCoords({ lat: Number(position.coords.latitude.toFixed(6)), lng: Number(position.coords.longitude.toFixed(6)) }); setLocating(false) },
      () => { setError("لم نتمكن من تحديد موقعك — اكتب مدينتك بدلاً من ذلك"); setLocating(false) },
      { enableHighAccuracy: true, timeout: 12000 },
    )
  }

  const thisYear = new Date().getFullYear()
  const years = Array.from({ length: 100 }, (_, index) => thisYear - index)
  const maxDay = daysIn(Number(dob.year), Number(dob.month) || 1)
  const birthDate = () => {
    if (!dob.day && !dob.month && !dob.year) return { value: null as string | null, problem: "" }
    if (!dob.day || !dob.month || !dob.year) return { value: null, problem: "أكمل تاريخ الميلاد (اليوم والشهر والسنة) أو اتركه فارغاً" }
    const value = `${dob.year}-${dob.month.padStart(2, "0")}-${String(Math.min(Number(dob.day), maxDay)).padStart(2, "0")}`
    return { value, problem: value > new Date().toISOString().slice(0, 10) ? "تاريخ الميلاد بعد اليوم" : "" }
  }

  const postAction = async (payload: Record<string, unknown>) => {
    const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device, ...payload }) })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw Object.assign(new Error(body?.error || "تعذر تنفيذ الطلب"), { code: body?.code })
    return body
  }
  /** true = يمكن المتابعة؛ false = الرقم مسجّل وهذا الجهاز غير مربوط ⇐ تظهر شاشة التحقق */
  const checkPhone = async () => {
    if (edit || restored) return true
    const status = await postAction({ action: "profile_status", phone: toLatinDigits(phone).replace(/\D/g, "") })
    if (status?.exists && !status?.linked) {
      setVerify({ channels: Array.isArray(status.channels) ? status.channels : [], sent: "", code: "", busy: false })
      return false
    }
    return true
  }
  /** «سجّلت من قبل؟» على جهاز جديد/بعد مسح الذاكرة: الجوال فقط ⇐ رمز تحقق ⇐ استرجاع البيانات وبطاقة النقاط */
  const restoreByPhone = async () => {
    setError("")
    const digits = toLatinDigits(phone).replace(/\D/g, "")
    if (digits.length < 9) { setError("اكتب رقم جوالك المسجّل ثم اضغط «استرجاع بياناتي»"); return }
    if (checking) return
    setChecking(true)
    try {
      const status = await postAction({ action: "profile_status", phone: digits })
      if (!status?.exists) { setError("هذا الرقم غير مسجّل لدينا — أكمل التسجيل كزبون جديد"); return }
      if (status?.linked) { setRestored(true); return }
      setVerify({ channels: Array.isArray(status.channels) ? status.channels : [], sent: "", code: "", busy: false })
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر التحقق من الرقم")
    } finally {
      setChecking(false)
    }
  }
  const sendVerifyCode = async (kind: VerifyChannel["kind"]) => {
    if (!verify || verify.busy) return
    setVerify({ ...verify, busy: true }); setError("")
    try {
      await postAction({ action: "profile_otp", phone: toLatinDigits(phone).replace(/\D/g, ""), channel: kind })
      setVerify((current) => current && { ...current, sent: kind, code: "", busy: false })
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر إرسال الرمز")
      setVerify((current) => current && { ...current, busy: false })
    }
  }
  const confirmVerify = async () => {
    if (!verify || verify.busy) return
    if (!verify.sent) { setError(verify.channels.length ? "اختر طريقة إرسال الرمز أولاً" : "لا يمكن إرسال رمز تحقق الآن"); return }
    const value = toLatinDigits(verify.code).replace(/\D/g, "")
    if (value.length !== 6) { setError("أدخل رمز التحقق (6 أرقام)"); return }
    setVerify({ ...verify, busy: true }); setError("")
    try {
      const body = await postAction({ action: "profile_verify", phone: toLatinDigits(phone).replace(/\D/g, ""), code: value })
      const saved = body?.profile
      // بطاقة النقاط الذهبية لنفس الجوال ⇐ «رصيد النقاط الذهبية» يعمل على هذا الجهاز دون كتابة الرقم
      if (body?.loyalty_card) { try { localStorage.setItem("store_loyalty_card", String(body.loyalty_card)) } catch { /* */ } }
      if (saved) {
        // بيانات الزبون المحفوظة بدل كتابتها من جديد
        setName(String(saved.name || name))
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(saved.birth_date || "")
        if (m) setDob({ day: String(Number(m[3])), month: String(Number(m[2])), year: m[1] })
        if (saved.gender === "M" || saved.gender === "F") setGender(saved.gender)
        if (saved.city) setCity(String(saved.city))
        if (saved.address) setAddress(String(saved.address))
        if (saved.latitude != null && saved.longitude != null) setCoords({ lat: Number(saved.latitude), lng: Number(saved.longitude) })
        if (Array.isArray(saved.favourites) && saved.favourites.length) setFavourites(saved.favourites)
        setConsent(saved.consent_sms !== false)
      }
      setRestored(true); setVerify(null); setStep(1)
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر التحقق")
      setVerify((current) => current && { ...current, busy: false })
    }
  }

  const next = async () => {
    setError("")
    if (step === 1) {
      const digits = toLatinDigits(phone).replace(/\D/g, "")
      if (digits.length < 9) { setError(name.trim().length < 2 ? "اكتب اسمك ورقم جوالك" : "اكتب رقم جوال صحيح"); return }
      if (checking) return
      setChecking(true)
      try {
        // الجوال أولاً: رقم مسجّل ⇐ التحقق والاسترجاع حتى لو لم يُكتب الاسم
        if (!(await checkPhone())) return
        if (name.trim().length < 2) { setError("اكتب اسمك"); return }
        setStep(2)
      } catch (err) {
        setError(err instanceof Error ? err.message : "تعذر التحقق من الرقم")
      } finally {
        setChecking(false)
      }
    } else if (step === 2) {
      const { problem } = birthDate()
      if (problem) { setError(problem); return }
      setStep(3)
    }
  }

  const sendCode = async () => {
    if (sendingCode) return
    const value = email.trim()
    const digits = toLatinDigits(phone).replace(/\D/g, "")
    if (loyaltyChannel === "whatsapp") {
      if (digits.length < 9) { setError("اكتب رقم جوالك أولاً — يصلك الرمز عليه عبر واتساب"); return }
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) { setError("اكتب بريداً إلكترونياً صحيحاً"); return }
    setSendingCode(true); setError("")
    try {
      const payload = loyaltyChannel === "whatsapp" ? { action: "loyalty_otp", device, channel: "whatsapp", phone: digits, name: name.trim() } : { action: "loyalty_otp", device, email: value }
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || "تعذر إرسال الرمز")
      setCodeSentTo(loyaltyChannel === "whatsapp" ? `wa:${digits}` : value.toLowerCase()); setCode("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر إرسال الرمز")
    } finally {
      setSendingCode(false)
    }
  }

  const save = async () => {
    if (saving) return
    const digits = toLatinDigits(phone).replace(/\D/g, "")
    // الحفظ ممكن من الخطوة الأولى (تفعيل النقاط الذهبية مباشرة) — نفس فحص الاسم والجوال
    if (name.trim().length < 2) { setStep(1); setError("اكتب اسمك"); return }
    if (digits.length < 9) { setStep(1); setError("اكتب رقم جوال صحيح"); return }
    const { problem } = birthDate()
    if (problem) { setStep(2); setError(problem); return }
    if (joinLoyalty) {
      if (!codeSentTo) { setError(loyaltyChannel === "whatsapp" ? "اضغط «إرسال الرمز» ليصلك رمز التحقق على واتساب" : "اضغط «إرسال الرمز» ليصلك رمز التحقق على بريدك"); return }
      if (loyaltyChannel === "whatsapp" ? codeSentTo !== `wa:${digits}` : codeSentTo !== email.trim().toLowerCase()) { setError(loyaltyChannel === "whatsapp" ? "تغيّر رقم الجوال — أرسل الرمز من جديد" : "تغيّر البريد — أرسل الرمز من جديد"); return }
      if (toLatinDigits(code).replace(/\D/g, "").length !== 6) { setError("أدخل رمز التحقق (6 أرقام)"); return }
    }
    setSaving(true); setError("")
    try {
      const response = await fetch(api, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "profile", edit, device, name: name.trim(), phone: digits, birth_date: birthDate().value, gender: gender || null, city, address,
          latitude: coords?.lat ?? null, longitude: coords?.lng ?? null,
          favourite_product_ids: favourites.map((item) => item.id), favourite_names: favourites.map((item) => item.name),
          consent_sms: consent, consent_whatsapp: consent,
          ...(joinLoyalty ? { loyalty_join: true, loyalty_channel: loyaltyChannel, loyalty_email: loyaltyChannel === "whatsapp" ? email.trim() : codeSentTo, loyalty_code: toLatinDigits(code).replace(/\D/g, "") } : {}),
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw Object.assign(new Error(body?.error || "تعذر الحفظ"), { code: body?.code })
      const saved = { name: name.trim(), phone: digits, address }
      if (body?.loyalty?.card_number) {
        try { localStorage.setItem("store_loyalty_card", String(body.loyalty.card_number)) } catch { /* */ }
        setJoined({ ...body.loyalty, saved })
        return
      }
      onDone(saved)
    } catch (err) {
      // الرقم مسجّل من جهاز آخر ⇐ شاشة التحقق بدل رسالة خطأ
      if ((err as any)?.code === "verify_required") {
        try { await checkPhone(); setError(""); return } catch { /* الرسالة الأصلية أدناه */ }
      }
      const message = err instanceof Error ? err.message : "تعذر الحفظ"
      // خطأ يخص الجوال (مسجّل لزبون آخر...) ⇐ العودة لخطوة الجوال ليُصحَّح مكانه
      if (message.includes("الجوال")) setStep(1)
      setError(message)
    } finally {
      setSaving(false)
    }
  }

  const field = "flex h-14 items-center gap-3 rounded-2xl border-2 border-transparent bg-[#f4f6fa] px-4 transition focus-within:border-[#1e2a4a] focus-within:bg-white"
  const select = "h-[52px] w-full min-w-0 appearance-none rounded-2xl bg-[#f4f6fa] bg-[length:12px] bg-[position:left_14px_center] bg-no-repeat px-3 text-[15px] font-bold text-[#1e2a4a] outline-none focus:ring-2 focus:ring-[#1e2a4a]"
  const chevron = { backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' fill='none' stroke='%239aa3b8' stroke-width='2'/%3E%3C/svg%3E\")" }
  const label = "mb-1.5 block text-[13px] font-bold text-[#4a5578]"

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-[#0f1628]/60 backdrop-blur-[3px] sm:items-center sm:p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[94dvh] w-full max-w-[440px] flex-col overflow-hidden rounded-t-[28px] bg-white text-[#1e2a4a] shadow-2xl sm:rounded-[28px]">
        <div className="mx-auto mt-2.5 h-1.5 w-11 shrink-0 rounded-full bg-[#d5dae5] sm:hidden" />
        <div className="flex shrink-0 items-center gap-3 px-5 pb-1 pt-3.5">
          <div className="flex flex-1 gap-1.5">{Array.from({ length: totalSteps }, (_, index) => index + 1).map((n) => <i key={n} className={`h-1.5 flex-1 rounded-full transition-colors ${n <= step || joined ? "bg-amber-500" : "bg-[#e6e9f0]"}`} />)}</div>
          <span className="text-xs font-bold text-[#9aa3b8]">{joined ? "تم" : `${step} من ${totalSteps}`}</span>
          <button type="button" aria-label="لاحقاً" onClick={onLater} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#f1f3f8] text-[#6b7590]"><X className="h-4 w-4" /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-2">
          {verify && (
            <div className="grid gap-3 px-1 pb-2 pt-3">
              <div className="text-center">
                <div className="mx-auto mb-3 grid h-[64px] w-[64px] place-items-center rounded-3xl bg-gradient-to-br from-emerald-200 to-emerald-600 text-white shadow-[0_10px_24px_rgba(5,150,105,.3)]"><ShieldCheck className="h-8 w-8" /></div>
                <h2 className="text-xl font-extrabold">هذا الرقم مسجّل مسبقاً</h2>
                <p className="mt-1 text-sm leading-7 text-[#6b7590]">لحماية بياناتك نرسل رمز تحقق لصاحب الرقم، ثم نسترجع بياناتك على هذا الجهاز دون كتابتها من جديد</p>
              </div>
              {!verify.channels.length && <p className="rounded-2xl bg-amber-50 px-3.5 py-2.5 text-[13px] leading-6 text-amber-800">لا يمكن إرسال رمز تحقق الآن — اطلب من المتجر تحديث بياناتك، أو تابع الطلب بدون حفظ البيانات</p>}
              {verify.channels.map((channel) => (
                <button key={channel.kind} type="button" disabled={verify.busy} onClick={() => void sendVerifyCode(channel.kind)}
                  className={`flex h-[54px] items-center gap-3 rounded-2xl border-2 px-4 text-start text-[14px] font-bold transition disabled:opacity-60 ${verify.sent === channel.kind ? "border-emerald-500 bg-emerald-50 text-emerald-900" : "border-[#edf0f5] bg-white text-[#1e2a4a]"}`}>
                  {channel.kind === "whatsapp" ? <MessageCircle className="h-5 w-5 shrink-0 text-emerald-600" /> : channel.kind === "sms" ? <MessageSquareText className="h-5 w-5 shrink-0 text-[#9aa3b8]" /> : <Mail className="h-5 w-5 shrink-0 text-[#9aa3b8]" />}
                  <span className="min-w-0 flex-1">{verify.sent === channel.kind ? "إعادة الإرسال" : channel.kind === "whatsapp" ? "إرسال الرمز عبر واتساب إلى" : channel.kind === "sms" ? "إرسال الرمز برسالة إلى" : "إرسال الرمز إلى البريد"} <b dir="ltr" className="inline-block">{channel.to}</b></span>
                  {verify.busy && verify.sent !== channel.kind ? null : verify.sent === channel.kind ? <Check className="h-5 w-5 text-emerald-600" /> : null}
                </button>
              ))}
              {verify.sent && (
                <label className={field}><KeyRound className="h-5 w-5 shrink-0 text-[#9aa3b8]" />
                  <input autoFocus className="h-full w-0 min-w-0 flex-1 bg-transparent text-center text-xl font-extrabold tracking-[0.5em] outline-none placeholder:text-base placeholder:font-normal placeholder:tracking-normal placeholder:text-[#9aa3b8]" dir="ltr" inputMode="numeric" autoComplete="one-time-code" value={verify.code} onChange={(event) => setVerify({ ...verify, code: toLatinDigits(event.target.value).replace(/\D/g, "").slice(0, 6) })} placeholder="رمز التحقق" maxLength={6} /></label>
              )}
            </div>
          )}
          {!verify && step === 1 && (
            <>
              <div className="px-2 pb-2 pt-3 text-center">
                <div className="mx-auto mb-3 grid h-[72px] w-[72px] place-items-center rounded-3xl bg-gradient-to-br from-amber-200 to-amber-500 text-white shadow-[0_10px_24px_rgba(245,158,11,.35)]"><Gift className="h-9 w-9" /></div>
                <h2 className="text-[22px] font-extrabold">{edit ? "تعديل بياناتي" : "أهلاً بك! عرّفنا عليك"}</h2>
                <p className="mt-1 text-sm leading-7 text-[#6b7590]">{edit ? "حدّث بياناتك لتصلك العروض المناسبة لك" : "سجّل مرة واحدة لتصلك العروض الخاصة وهدية عيد ميلادك"}</p>
              </div>
              <div className="grid gap-3 pt-3">
                <label className={field}><User className="h-5 w-5 shrink-0 text-[#9aa3b8]" />
                  <input className="h-full w-0 min-w-0 flex-1 bg-transparent text-base font-semibold outline-none placeholder:font-normal placeholder:text-[#9aa3b8]" value={name} onChange={(event) => setName(event.target.value)} placeholder="الاسم" autoComplete="name" maxLength={120} /></label>
                <label className={field}><Phone className="h-5 w-5 shrink-0 text-[#9aa3b8]" />
                  <input className="h-full w-0 min-w-0 flex-1 bg-transparent text-base font-semibold outline-none placeholder:font-normal placeholder:text-[#9aa3b8]" dir="ltr" style={{ textAlign: "right" }} inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="رقم الجوال" autoComplete="tel" maxLength={20} /></label>
                {!edit && !restored && (
                  <button type="button" onClick={() => void restoreByPhone()} disabled={checking}
                    className="flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-emerald-300 bg-emerald-50/50 px-3 py-2.5 text-[13.5px] font-bold text-emerald-800 disabled:opacity-60">
                    {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}سجّلت من قبل؟ اكتب جوالك واضغط هنا لاسترجاع بياناتي ونقاطي</button>
                )}
                {restored && <div className="flex items-center gap-2 rounded-2xl bg-emerald-50 px-3.5 py-2.5 text-[13px] font-bold text-emerald-800"><ShieldCheck className="h-4 w-4 shrink-0" />تم التحقق — استرجعنا بياناتك المحفوظة</div>}
                {loyaltyEnabled && (
                  <div className={`grid gap-3 rounded-2xl border-2 p-3.5 transition ${joinLoyalty ? "border-amber-500 bg-amber-50/60" : "border-[#edf0f5] bg-white"}`}>
                    <label className="flex cursor-pointer items-start gap-3">
                      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-amber-500" checked={joinLoyalty} onChange={(event) => { setJoinLoyalty(event.target.checked); setError("") }} />
                      <span className="min-w-0">
                        <b className="flex items-center gap-1.5 text-[15px] font-extrabold"><Crown className="h-4 w-4 text-amber-500" />تفعيل النقاط الذهبية</b>
                        <span className="block text-[12.5px] leading-6 text-[#6b7590]">اكسب نقاطاً مع كل طلب واستبدلها بخصومات</span>
                      </span>
                    </label>
                    {joinLoyalty && (
                      <>
                    {loyaltyChannel === "whatsapp" ? (
                      <button type="button" onClick={() => void sendCode()} disabled={sendingCode} className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 text-[15px] font-extrabold text-white disabled:opacity-60">
                        {sendingCode ? <Loader2 className="h-5 w-5 animate-spin" /> : <MessageCircle className="h-5 w-5" />}{codeSentTo ? "إعادة إرسال الرمز عبر واتساب" : "إرسال الرمز عبر واتساب إلى جوالي"}</button>
                    ) : null}
                    {whatsAppOtp && (
                      <button type="button" onClick={() => { setLoyaltyChannel(loyaltyChannel === "whatsapp" ? "email" : "whatsapp"); setCodeSentTo(""); setCode(""); setError("") }} className="text-[12.5px] font-bold text-[#4a5578] underline underline-offset-4">
                        {loyaltyChannel === "whatsapp" ? "أرسل الرمز إلى بريدي الإلكتروني بدلاً من ذلك" : "أرسل الرمز عبر واتساب بدلاً من ذلك"}</button>
                    )}
                    {loyaltyChannel === "whatsapp" && (
                      <label className={field}><Mail className="h-5 w-5 shrink-0 text-[#9aa3b8]" />
                        <input className="h-full w-0 min-w-0 flex-1 bg-transparent text-base font-semibold outline-none placeholder:font-normal placeholder:text-[#9aa3b8]" dir="ltr" style={{ textAlign: "right" }} type="email" inputMode="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="البريد الإلكتروني (اختياري)" maxLength={190} /></label>
                    )}
                    {loyaltyChannel === "email" && <div className="grid grid-cols-[1fr_auto] gap-2">
                      <label className={field}><Mail className="h-5 w-5 shrink-0 text-[#9aa3b8]" />
                        <input className="h-full w-0 min-w-0 flex-1 bg-transparent text-base font-semibold outline-none placeholder:font-normal placeholder:text-[#9aa3b8]" dir="ltr" style={{ textAlign: "right" }} type="email" inputMode="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="البريد الإلكتروني" maxLength={190} /></label>
                      <button type="button" onClick={() => void sendCode()} disabled={sendingCode} className="h-14 whitespace-nowrap rounded-2xl bg-[#1e2a4a] px-4 text-sm font-extrabold text-white disabled:opacity-60">
                        {sendingCode ? <Loader2 className="h-5 w-5 animate-spin" /> : codeSentTo ? "إعادة الإرسال" : "إرسال الرمز"}</button>
                    </div>}
                    {codeSentTo && (
                      <>
                        <p className="rounded-2xl bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-800">{codeSentTo.startsWith("wa:")
                          ? <>أرسلنا رمزاً من 6 أرقام عبر واتساب إلى <b dir="ltr">{codeSentTo.slice(3)}</b></>
                          : <>أرسلنا رمزاً من 6 أرقام إلى <b dir="ltr">{codeSentTo}</b> — تحقق من البريد الوارد أو الرسائل غير المرغوبة</>}</p>
                        <label className={field}><KeyRound className="h-5 w-5 shrink-0 text-[#9aa3b8]" />
                          <input className="h-full w-0 min-w-0 flex-1 bg-transparent text-center text-xl font-extrabold tracking-[0.5em] outline-none placeholder:text-base placeholder:font-normal placeholder:tracking-normal placeholder:text-[#9aa3b8]" dir="ltr" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(toLatinDigits(event.target.value).replace(/\D/g, "").slice(0, 6))} placeholder="رمز التحقق" maxLength={6} /></label>
                      </>
                    )}
                          </>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {!verify && step === 2 && (
            <div className="grid gap-4 pt-2">
              <div><h2 className="flex items-center gap-2 text-xl font-extrabold"><Cake className="h-6 w-6 text-pink-500" />متى عيد ميلادك؟</h2><p className="text-[13px] text-[#6b7590]">لنرسل لك هدية في يومك — اختياري</p></div>
              <div>
                <span className={label}>تاريخ الميلاد</span>
                <div className="grid grid-cols-[0.8fr_1.4fr_1.1fr] gap-2">
                  <select aria-label="اليوم" className={select} style={chevron} value={dob.day} onChange={(event) => setDob({ ...dob, day: event.target.value })}>
                    <option value="">اليوم</option>{Array.from({ length: maxDay }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
                  </select>
                  <select aria-label="الشهر" className={select} style={chevron} value={dob.month} onChange={(event) => setDob({ ...dob, month: event.target.value })}>
                    <option value="">الشهر</option>{MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                  </select>
                  <select aria-label="السنة" className={select} style={chevron} value={dob.year} onChange={(event) => setDob({ ...dob, year: event.target.value })}>
                    <option value="">السنة</option>{years.map((year) => <option key={year} value={year}>{year}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <span className={label}>الجنس</span>
                <div className="grid grid-cols-2 gap-2">
                  {([["M", "ذكر"], ["F", "أنثى"]] as const).map(([value, text]) => (
                    <button key={value} type="button" onClick={() => setGender(gender === value ? "" : value)}
                      className={`h-12 rounded-2xl text-[15px] font-bold transition ${gender === value ? "bg-[#1e2a4a] text-white" : "bg-[#f4f6fa] text-[#6b7590]"}`}>{text}</button>
                  ))}
                </div>
              </div>
              <div className="grid gap-2">
                <span className={label}>موقعك</span>
                <button type="button" onClick={locate} className={`flex h-[52px] items-center justify-center gap-2 rounded-2xl border-2 text-[15px] font-bold transition ${coords ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-dashed border-[#c9d0e0] text-[#1e2a4a]"}`}>
                  {locating ? <Loader2 className="h-5 w-5 animate-spin" /> : coords ? <Check className="h-5 w-5" /> : <MapPin className="h-5 w-5 text-rose-500" />}
                  {coords ? "تم تحديد موقعي" : "استخدم موقعي الحالي"}
                </button>
                <input className="h-[52px] w-full min-w-0 rounded-2xl bg-[#f4f6fa] px-4 text-[15px] outline-none placeholder:text-[#9aa3b8] focus:ring-2 focus:ring-[#1e2a4a]" value={city} onChange={(event) => setCity(event.target.value)} placeholder="المدينة / المنطقة" maxLength={80} />
                <input className="h-[52px] w-full min-w-0 rounded-2xl bg-[#f4f6fa] px-4 text-[15px] outline-none placeholder:text-[#9aa3b8] focus:ring-2 focus:ring-[#1e2a4a]" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="العنوان بالتفصيل" maxLength={250} />
              </div>
            </div>
          )}

          {!verify && step === 3 && (
            <div className="grid gap-3 pt-2">
              <div><h2 className="flex items-center gap-2 text-xl font-extrabold"><Heart className="h-6 w-6 fill-rose-500 text-rose-500" />ماذا تحب؟</h2>
                <p className="text-[13px] text-[#6b7590]">اختر أصنافك المفضلة{favourites.length ? ` — ${favourites.length} مختارة` : " — اختياري"}</p></div>
              <label className="flex h-12 items-center gap-2 rounded-2xl bg-[#f4f6fa] px-4 focus-within:ring-2 focus-within:ring-[#1e2a4a]">
                <Search className="h-4 w-4 shrink-0 text-[#9aa3b8]" />
                <input className="h-full w-0 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[#9aa3b8]" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث عن صنف" />
              </label>
              {categories.length > 1 && (
                <div className="-mx-5 flex gap-1.5 overflow-x-auto px-5 pb-0.5 [scrollbar-width:none]">
                  {["", ...categories].map((cat) => (
                    <button key={cat || "all"} type="button" onClick={() => setCategory(cat)}
                      className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-bold ${category === cat ? "bg-[#1e2a4a] text-white" : "bg-[#f1f3f8] text-[#4a5578]"}`}>{cat || "الكل"}</button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                {[...favourites.filter((item) => !found.some((row) => row.id === item.id)), ...found].map((item) => {
                  const on = favourites.some((row) => row.id === item.id)
                  return (
                    <button key={item.id} type="button" onClick={() => toggle(item)} aria-pressed={on}
                      className={`flex min-h-[62px] items-start gap-2 rounded-2xl border-2 p-2.5 text-start text-[13px] font-bold leading-snug transition ${on ? "border-amber-500 bg-amber-50" : "border-[#edf0f5] bg-white"}`}>
                      <span className={`mt-0.5 grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border-2 ${on ? "border-amber-500 bg-amber-500 text-white" : "border-[#c9d0e0]"}`}>{on && <Check className="h-3 w-3" strokeWidth={3} />}</span>
                      <span className="line-clamp-2">{item.name}</span>
                    </button>
                  )
                })}
                {!found.length && <p className="col-span-2 py-6 text-center text-sm text-[#9aa3b8]">لا أصناف مطابقة</p>}
              </div>
              <label className="flex items-center gap-2.5 rounded-2xl bg-[#f4f6fa] p-3 text-[13px] text-[#4a5578]">
                <input type="checkbox" className="h-5 w-5 shrink-0 accent-[#1e2a4a]" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                أوافق على استلام العروض والتهاني عبر الرسائل القصيرة وواتساب
              </label>
            </div>
          )}
          {joined && (
            <div className="px-2 pb-2 pt-4 text-center">
              <div className="mx-auto mb-3 grid h-[72px] w-[72px] place-items-center rounded-3xl bg-gradient-to-br from-amber-200 to-amber-500 text-white shadow-[0_10px_24px_rgba(245,158,11,.35)]"><Crown className="h-9 w-9" /></div>
              <h2 className="text-[22px] font-extrabold">{joined.created ? "أهلاً بك عضواً في " + joined.program_name : "أهلاً بعودتك — عضويتك مفعّلة"}</h2>
              <p className="mt-1 text-sm text-[#6b7590]">احتفظ برقم بطاقتك — تستخدمه لمعرفة رصيدك وعند الدفع</p>
              <div className="mx-auto mt-4 max-w-[300px] rounded-2xl bg-gradient-to-br from-[#1e2a4a] to-[#3a4a78] p-4 text-start text-white shadow-lg">
                <span className="text-xs text-white/70">رقم البطاقة</span>
                <b className="mt-1 block text-2xl tracking-[0.15em]" dir="ltr">{joined.card_number}</b>
                <span className="mt-2 block text-sm text-amber-300">رصيدك: {joined.points} نقطة</span>
              </div>
            </div>
          )}
        </div>

        <div className="shrink-0 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
          {/* الخطأ في الشريط الثابت فوق الأزرار — كان آخر المحتوى المتمرّر فلا يُرى في خطوة طويلة (المفضلة) */}
          {error && <p role="alert" className="mb-2.5 rounded-2xl bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-700">{error}</p>}
          {verify ? (
            <div className="grid grid-cols-[auto_1fr] gap-2">
              <button type="button" onClick={() => { setVerify(null); setError("") }} className="h-[54px] rounded-2xl bg-[#f1f3f8] px-5 font-bold text-[#4a5578]">رجوع</button>
              <button type="button" onClick={() => void confirmVerify()} disabled={verify.busy} className="flex h-[54px] items-center justify-center gap-2 rounded-2xl bg-[#1e2a4a] text-[17px] font-extrabold text-white disabled:opacity-50">
                {verify.busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ShieldCheck className="h-5 w-5" />}تحقق واسترجاع بياناتي</button>
            </div>
          ) : joined ? (
            <button type="button" onClick={() => onDone(joined.saved)} className="flex h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-amber-500 text-[17px] font-extrabold text-[#1e2a4a]"><Check className="h-5 w-5" strokeWidth={3} />تم</button>
          ) : step === 1 ? (
            <div className="grid gap-1">
              {joinLoyalty ? (
                <>
                  {/* تفعيل النقاط الذهبية من الشاشة الأولى مباشرة — عيد الميلاد والمفضلة اختياريان لاحقاً */}
                  <button type="button" onClick={() => void save()} disabled={saving} className="flex h-[54px] items-center justify-center gap-2 rounded-2xl bg-amber-500 text-[17px] font-extrabold text-[#1e2a4a] disabled:opacity-70">
                    {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" strokeWidth={3} />}تأكيد وتفعيل العضوية</button>
                  <button type="button" onClick={next} className="h-10 text-sm font-bold text-[#1e2a4a]">أكمل بياناتي (عيد الميلاد والمفضلة) <span aria-hidden>←</span></button>
                </>
              ) : (
                <button type="button" onClick={() => void next()} disabled={checking} className="flex h-[54px] items-center justify-center gap-2 rounded-2xl bg-[#1e2a4a] text-[17px] font-extrabold text-white disabled:opacity-70">{checking ? <Loader2 className="h-5 w-5 animate-spin" /> : <>التالي <span aria-hidden>←</span></>}</button>
              )}
              <button type="button" onClick={onLater} className="h-10 text-sm font-semibold text-[#6b7590]">{edit ? "إلغاء" : "لاحقاً"}</button>
            </div>
          ) : (
            <div className="grid grid-cols-[auto_1fr] gap-2">
              <button type="button" onClick={() => { setError(""); setStep(step === 3 ? 2 : 1) }} className="h-[54px] rounded-2xl bg-[#f1f3f8] px-5 font-bold text-[#4a5578]">رجوع</button>
              {step === 2
                ? <button type="button" onClick={next} className="flex h-[54px] items-center justify-center gap-2 rounded-2xl bg-[#1e2a4a] text-[17px] font-extrabold text-white">التالي <span aria-hidden>←</span></button>
                : <button type="button" onClick={() => void save()} disabled={saving} className="flex h-[54px] items-center justify-center gap-2 rounded-2xl bg-amber-500 text-[17px] font-extrabold text-[#1e2a4a] disabled:opacity-70">
                    {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" strokeWidth={3} />}{joinLoyalty ? "تأكيد وتفعيل العضوية" : edit ? "حفظ التعديلات" : "حفظ والبدء"}</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** «رصيد النقاط الذهبية» في صفحة المتجر: رقم البطاقة ⇐ الرصيد وقيمته والمستوى (lib/store-loyalty.ts). الرقم يُحفظ على الجهاز. */
export function StoreLoyaltyDialog({ api, device, currency, onClose }: { api: string; device?: string; currency: string; onClose: () => void }) {
  const [card, setCard] = useState(() => { try { return localStorage.getItem("store_loyalty_card") || "" } catch { return "" } })
  // جهاز جديد/ذاكرة ممسوحة: رقم البطاقة من سجل الزبون المربوط بهذا الجهاز (بعد التحقق برمز) ثم الاستعلام مباشرة
  const [autoCard, setAutoCard] = useState("")
  useEffect(() => {
    if (card || !device) return
    let alive = true
    void fetch(`${api}?loyalty_card=1&device=${encodeURIComponent(device)}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (alive && body?.card) { setCard(String(body.card)); setAutoCard(String(body.card)) } })
      .catch(() => {})
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, device])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState<any>(null)
  const check = async () => {
    const value = toLatinDigits(card).trim()
    if (value.length < 4) { setError("أدخل رقم البطاقة أو رقم الجوال"); return }
    setBusy(true); setError(""); setResult(null)
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "loyalty_balance", card: value }) })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || "تعذر الاستعلام")
      setResult(body)
      try { localStorage.setItem("store_loyalty_card", value) } catch { /* */ }
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر الاستعلام")
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { if (autoCard) void check() }, [autoCard]) // eslint-disable-line react-hooks/exhaustive-deps
  const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="w-full max-w-md overflow-hidden rounded-t-[28px] bg-white shadow-2xl sm:rounded-[28px]" onClick={(event) => event.stopPropagation()}>
        <div className="mx-auto mt-2.5 h-1.5 w-11 rounded-full bg-stone-200 sm:hidden" />
        <div className="flex items-center gap-3 border-b border-stone-100 px-5 py-4">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-amber-50 text-amber-500"><Crown className="h-6 w-6" /></div>
          <div className="min-w-0"><h2 className="text-lg font-extrabold text-[#1e2a4a]">{result?.program_name || "رصيد النقاط الذهبية"}</h2><p className="text-xs text-stone-500">أدخل رقم بطاقتك أو رقم جوالك لمعرفة رصيدك</p></div>
          <button type="button" aria-label="إغلاق" onClick={onClose} className="ms-auto grid h-9 w-9 shrink-0 place-items-center rounded-full bg-stone-100 text-stone-500"><X className="h-4 w-4" /></button>
        </div>
        <div className="grid gap-3 p-5">
          <div className="flex gap-2">
            <input dir="ltr" inputMode="numeric" autoFocus value={card} onChange={(event) => setCard(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void check() }}
              placeholder="رقم البطاقة أو الجوال" className="h-12 w-0 min-w-0 flex-1 rounded-2xl border-[1.5px] border-stone-200 px-4 text-center text-lg font-bold tracking-widest text-[#1e2a4a] outline-none focus:border-[#1e2a4a]" />
            <button type="button" onClick={() => void check()} disabled={busy} className="flex h-12 shrink-0 items-center gap-2 rounded-2xl bg-[#1e2a4a] px-5 font-extrabold text-white">
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}استعلام
            </button>
          </div>
          {error && <p className="rounded-2xl bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-700">{error}</p>}
          {result && (
            <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-[#1e2a4a] to-[#2c3d66] p-5 text-white">
              <div className="flex items-center gap-2 text-sm text-white/80">أهلاً {result.first_name}{result.tier && <span className="ms-auto rounded-full bg-amber-400 px-3 py-0.5 text-xs font-extrabold text-[#1e2a4a]">{result.tier}</span>}</div>
              <div className="mt-2 flex items-end gap-2"><b className="text-4xl font-black tabular-nums">{fmt(result.points)}</b><span className="pb-1 text-sm text-white/80">نقطة</span></div>
              <div className="mt-1 text-sm text-amber-300">قيمتها {fmt(result.value)} {currency}</div>
              {result.next_tier && <div className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-xs">باقي {fmt(result.next_tier.remaining)} {currency} مشتريات للوصول إلى «{result.next_tier.name}»</div>}
              {result.expiring_soon && <div className="mt-2 rounded-xl bg-rose-500/20 px-3 py-2 text-xs">{fmt(result.expiring_soon.points)} نقطة تنتهي في {result.expiring_soon.first_date}</div>}
              {result.points < result.min_redeem_points && <div className="mt-2 text-xs text-white/70">يمكن الاستبدال من {fmt(result.min_redeem_points)} نقطة</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
