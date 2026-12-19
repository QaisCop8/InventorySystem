"use client"

// نافذة أول زيارة لصفحتي QR (المتجر /s والطاولة /t): الاسم، تاريخ الميلاد، الجوال، الموقع، الأصناف المفضلة وموافقة الرسائل.
// تُحفظ في guest_profiles_tbl (lib/guest-profiles.ts) لحملات SMS/واتساب وتهاني أعياد الميلاد. الزبون يستطيع «لاحقاً».
import { useEffect, useState } from "react"
import { Cake, Check, Gift, Heart, Loader2, MapPin, Phone, Search, User, X } from "lucide-react"

type Item = { id: number; name: string; category: string }
export type GuestProfileSaved = { name: string; phone: string; address: string }

const toLatinDigits = (value: string) => value.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
const normalize = (value: string) => value.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[ً-ْ]/g, "").trim()

export function GuestProfilePopup({ api, device, items, initial, onDone, onLater }: {
  api: string; device: string; items: Item[]; initial: { name: string; phone: string; address: string }
  onDone: (saved: GuestProfileSaved) => void; onLater: () => void
}) {
  const [name, setName] = useState(initial.name)
  const [phone, setPhone] = useState(initial.phone)
  const [birth, setBirth] = useState("")
  const [gender, setGender] = useState<"" | "M" | "F">("")
  const [city, setCity] = useState("")
  const [address, setAddress] = useState(initial.address)
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [locating, setLocating] = useState(false)
  const [favourites, setFavourites] = useState<Item[]>([])
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<Item[]>(items.slice(0, 24))
  const [consent, setConsent] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  // بحث الأصناف من الخادم (قوائم المتجر مقسّمة لصفحات) مع رجوع إلى الأصناف المحمّلة
  useEffect(() => {
    const q = query.trim()
    if (!q) { setFound(items.slice(0, 24)); return }
    const local = items.filter((item) => normalize(item.name).includes(normalize(q))).slice(0, 24)
    setFound(local)
    const timer = window.setTimeout(() => {
      void fetch(`${api}?items=1&q=${encodeURIComponent(q)}&offset=0`, { cache: "no-store" })
        .then((response) => response.ok ? response.json() : null)
        .then((body) => { if (Array.isArray(body?.items)) setFound(body.items.slice(0, 24)) })
        .catch(() => {})
    }, 300)
    return () => window.clearTimeout(timer)
  }, [query, items, api])

  const toggle = (item: Item) => setFavourites((current) => current.some((row) => row.id === item.id) ? current.filter((row) => row.id !== item.id) : current.length >= 15 ? current : [...current, item])

  const locate = () => {
    if (!("geolocation" in navigator)) { setError("تحديد الموقع غير مدعوم في هذا المتصفح"); return }
    setLocating(true); setError("")
    navigator.geolocation.getCurrentPosition(
      (position) => { setCoords({ lat: Number(position.coords.latitude.toFixed(6)), lng: Number(position.coords.longitude.toFixed(6)) }); setLocating(false) },
      () => { setError("لم نتمكن من تحديد موقعك — اكتب العنوان بدلاً من ذلك"); setLocating(false) },
      { enableHighAccuracy: true, timeout: 12000 },
    )
  }

  const today = new Date().toISOString().slice(0, 10)
  const save = async () => {
    if (saving) return
    const digits = toLatinDigits(phone).replace(/\D/g, "")
    const problem = name.trim().length < 2 ? "اكتب اسمك" : digits.length < 9 ? "اكتب رقم جوال صحيح" : birth && birth > today ? "تاريخ الميلاد بعد اليوم" : ""
    if (problem) { setError(problem); return }
    setSaving(true); setError("")
    try {
      const response = await fetch(api, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "profile", device, name: name.trim(), phone: digits, birth_date: birth || null, gender: gender || null, city, address,
          latitude: coords?.lat ?? null, longitude: coords?.lng ?? null,
          favourite_product_ids: favourites.map((item) => item.id), favourite_names: favourites.map((item) => item.name),
          consent_sms: consent, consent_whatsapp: consent,
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || "تعذر الحفظ")
      onDone({ name: name.trim(), phone: digits, address })
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر الحفظ")
    } finally {
      setSaving(false)
    }
  }

  const input = "h-11 w-full rounded-xl border border-stone-200 bg-stone-50 px-3 text-sm outline-none focus:border-emerald-500 focus:bg-white"
  const label = "mb-1 flex items-center gap-1.5 text-xs font-bold text-stone-600"

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="relative bg-gradient-to-l from-emerald-700 to-emerald-900 px-5 pb-5 pt-6 text-white">
          <button type="button" aria-label="لاحقاً" onClick={onLater} className="absolute end-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-white/15"><X className="h-4 w-4" /></button>
          <div className="mb-2 grid h-12 w-12 place-items-center rounded-2xl bg-lime-300 text-emerald-900"><Gift className="h-6 w-6" /></div>
          <h2 className="text-xl font-extrabold">أهلاً بك! عرّفنا عليك</h2>
          <p className="mt-1 text-sm text-white/80">سجّل بياناتك مرة واحدة لتصلك العروض الخاصة وهدية عيد ميلادك، وليكون طلبك القادم أسرع.</p>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div>
            <label className={label}><User className="h-3.5 w-3.5" />الاسم *</label>
            <input className={input} value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={120} />
          </div>
          <div>
            <label className={label}><Phone className="h-3.5 w-3.5" />رقم الجوال *</label>
            <input className={input} dir="ltr" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" maxLength={20} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}><Cake className="h-3.5 w-3.5" />تاريخ الميلاد</label>
              <input type="date" className={input} max={today} value={birth} onChange={(event) => setBirth(event.target.value)} />
            </div>
            <div>
              <label className={label}>الجنس</label>
              <div className="flex h-11 gap-1 rounded-xl bg-stone-100 p-1">
                {([["M", "ذكر"], ["F", "أنثى"]] as const).map(([value, text]) => (
                  <button key={value} type="button" onClick={() => setGender(gender === value ? "" : value)} className={`flex-1 rounded-lg text-sm font-bold ${gender === value ? "bg-white text-emerald-800 shadow-sm" : "text-stone-500"}`}>{text}</button>
                ))}
              </div>
            </div>
          </div>
          <div>
            <label className={label}><MapPin className="h-3.5 w-3.5" />الموقع</label>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input className={input} value={city} onChange={(event) => setCity(event.target.value)} placeholder="المدينة / المنطقة" maxLength={80} />
              <button type="button" onClick={locate} className={`flex h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-bold ${coords ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200" : "bg-stone-100 text-stone-700"}`}>
                {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : coords ? <Check className="h-4 w-4" /> : <MapPin className="h-4 w-4" />}
                {coords ? "تم تحديد موقعي" : "موقعي الحالي"}
              </button>
            </div>
            <input className={`${input} mt-2`} value={address} onChange={(event) => setAddress(event.target.value)} placeholder="العنوان بالتفصيل" maxLength={250} />
          </div>
          <div>
            <label className={label}><Heart className="h-3.5 w-3.5" />أصنافك المفضلة {favourites.length ? `(${favourites.length})` : ""}</label>
            {favourites.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {favourites.map((item) => (
                  <button key={item.id} type="button" onClick={() => toggle(item)} className="flex items-center gap-1 rounded-full bg-emerald-700 px-3 py-1 text-xs font-bold text-white">{item.name}<X className="h-3 w-3" /></button>
                ))}
              </div>
            )}
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input className={`${input} ps-9`} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث عن صنف" />
            </div>
            <div className="mt-2 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
              {found.filter((item) => !favourites.some((row) => row.id === item.id)).map((item) => (
                <button key={item.id} type="button" onClick={() => toggle(item)} className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold text-stone-700 hover:bg-emerald-50">{item.name}</button>
              ))}
            </div>
          </div>
          <label className="flex items-start gap-2 rounded-xl bg-stone-50 p-3 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-emerald-700" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            <span>أوافق على استلام العروض والتهاني عبر الرسائل القصيرة وواتساب</span>
          </label>
          {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-bold text-rose-700">{error}</p>}
        </div>

        <div className="flex gap-2 border-t border-stone-100 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={() => void save()} disabled={saving} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-700 text-base font-extrabold text-white">
            {saving ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}حفظ ومتابعة
          </button>
          <button type="button" onClick={onLater} className="h-12 rounded-2xl bg-stone-100 px-5 text-sm font-bold text-stone-600">لاحقاً</button>
        </div>
      </div>
    </div>
  )
}
