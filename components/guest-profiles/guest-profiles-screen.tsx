"use client"

// بيانات زبائن QR (نافذة أول زيارة في /s و /t — lib/guest-profiles.ts): عرض وفلترة (أعياد الميلاد، المصدر، الموافقة)
// وإرسال SMS جماعي من الخادم أو واتساب من المتصفح (wa.me) زبوناً زبوناً. تُفتح من القائمة ومن الكاشير والمطعم.
import { useCallback, useEffect, useMemo, useState } from "react"
import { Cake, Loader2, MapPin, MessageCircle, MessageSquareText, Pencil, RefreshCw, Search, Send, Trash2, UsersRound, X } from "lucide-react"
import { tr, appDir } from "@/lib/i18n"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"

type Profile = {
  id: number; name: string; phone: string; birth_date: string | null; age: number | null; birthday_this_year: string | null; gender: "M" | "F" | null
  city: string | null; address: string | null; latitude: number | null; longitude: number | null; favourite_names: string[]; favourite_note: string | null
  consent_sms: boolean; consent_whatsapp: boolean; source: "store" | "table"; source_name: string | null
  visits: number; notes: string | null; created_at: string; updated_at: string
}
type Filters = { q: string; birthday: "" | "today" | "week" | "month"; source: "" | "store" | "table"; consent: "" | "sms" | "whatsapp" }

const day = (value: string | null) => (value ? String(value).slice(0, 10) : "")
const waNumber = (phone: string, cc: string) => { let digits = phone.replace(/\D/g, "").replace(/^00/, ""); if (cc && digits.startsWith("0")) digits = cc + digits.slice(1); return digits }
const render = (template: string, name: string) => template.split("{اسم}").join(name).split("{الاسم_الأول}").join(name.split(/\s+/)[0] || name)
const TEMPLATES = () => [
  { label: tr("تهنئة عيد ميلاد"), text: tr("كل عام وأنت بخير يا {الاسم_الأول}! بمناسبة عيد ميلادك لك هدية خاصة عند زيارتك القادمة 🎂") },
  { label: tr("عرض جديد"), text: tr("مرحباً {الاسم_الأول}، لدينا عروض جديدة على أصنافك المفضلة — بانتظارك!") },
  { label: tr("اشتقنا لك"), text: tr("اشتقنا لك يا {الاسم_الأول}! زُرنا هذا الأسبوع واستمتع بخصم خاص.") },
]

export function GuestProfilesPanel({ compact = false }: { compact?: boolean }) {
  const [filters, setFilters] = useState<Filters>({ q: "", birthday: "", source: "", consent: "" })
  const [rows, setRows] = useState<Profile[]>([])
  const [countryCode, setCountryCode] = useState("")
  const [smsReady, setSmsReady] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [compose, setCompose] = useState<{ channel: "sms" | "whatsapp"; ids: number[] } | null>(null)
  const [editing, setEditing] = useState<Profile | null>(null)
  const [deleting, setDeleting] = useState<Profile | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const params = new URLSearchParams({ birthday: filters.birthday, source: filters.source, consent: filters.consent })
      const response = await fetch(`/api/guest-profiles?${params}`, { cache: "no-store" })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || tr("تعذر تحميل بيانات الزبائن"))
      setRows(body.rows || []); setCountryCode(body.country_code || ""); setSmsReady(Boolean(body.sms_ready))
      setSelected(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("تعذر تحميل بيانات الزبائن"))
    } finally {
      setLoading(false)
    }
  }, [filters.birthday, filters.source, filters.consent])
  useEffect(() => { void load() }, [load])

  // البحث النصي محلياً (lib/arabic-search) — بالاسم والجوال والمدينة والأصناف المفضلة
  const visible = useMemo(() => {
    const words = normalizeArabicSearch(filters.q).split(/\s+/).filter(Boolean)
    if (!words.length) return rows
    return rows.filter((row) => {
      const hay = normalizeArabicSearch([row.name, row.phone, row.city, row.address, ...(row.favourite_names || [])].filter(Boolean).join(" "))
      return words.every((word) => hay.includes(word))
    })
  }, [rows, filters.q])

  const todayKey = new Date().toISOString().slice(5, 10)
  const birthdaysToday = rows.filter((row) => row.birth_date && day(row.birth_date).slice(5) === todayKey).length
  const allChecked = visible.length > 0 && visible.every((row) => selected.has(row.id))
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(visible.map((row) => row.id)))
  const toggle = (id: number) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const selectedIds = visible.filter((row) => selected.has(row.id)).map((row) => row.id)

  const remove = async () => {
    if (!deleting) return
    const response = await fetch(`/api/guest-profiles?id=${deleting.id}`, { method: "DELETE" })
    const body = await response.json().catch(() => ({}))
    setDeleting(null)
    if (!response.ok) { setError(body?.error || tr("تعذر الحذف")); return }
    void load()
  }

  const box = "h-8 rounded-md border border-slate-200 bg-slate-50 px-2 text-sm outline-none focus:border-sky-500 focus:bg-white"
  return (
    <div dir={appDir()} className={compact ? "flex h-full flex-col gap-3" : "flex flex-col gap-3 p-4"}>
      {!compact && (
        <VoucherListHero title={tr("بيانات زبائن QR")} category={tr("نظام البيع بالتجزئة")} icon={UsersRound}
          subtitle={tr("الزبائن الذين سجّلوا بياناتهم من صفحة المتجر أو QR الطاولة — للعروض وتهاني أعياد الميلاد")} />
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-[minmax(14rem,1fr)_auto_auto_auto_auto] md:items-end">
        <label className="col-span-2 flex flex-col gap-1 text-xs text-slate-500 md:col-span-1">{tr("بحث")}
          <span className="relative"><Search className="pointer-events-none absolute start-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className={`${box} w-full ps-8`} value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder={tr("الاسم أو الجوال أو المدينة أو الصنف")} /></span>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">{tr("عيد الميلاد")}
          <select className={box} value={filters.birthday} onChange={(event) => setFilters({ ...filters, birthday: event.target.value as Filters["birthday"] })}>
            <option value="">{tr("الكل")}</option><option value="today">{tr("اليوم")}</option><option value="week">{tr("خلال 7 أيام")}</option><option value="month">{tr("هذا الشهر")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">{tr("المصدر")}
          <select className={box} value={filters.source} onChange={(event) => setFilters({ ...filters, source: event.target.value as Filters["source"] })}>
            <option value="">{tr("الكل")}</option><option value="store">{tr("المتجر (الكاشير)")}</option><option value="table">{tr("طاولات المطعم")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">{tr("الموافقة على الرسائل")}
          <select className={box} value={filters.consent} onChange={(event) => setFilters({ ...filters, consent: event.target.value as Filters["consent"] })}>
            <option value="">{tr("الكل")}</option><option value="sms">{tr("موافق على SMS")}</option><option value="whatsapp">{tr("موافق على واتساب")}</option>
          </select>
        </label>
        <button type="button" onClick={() => void load()} data-report-apply className="flex h-8 items-center justify-center gap-1.5 rounded-md bg-slate-100 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-200">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-700">{tr("عدد الزبائن")}: {visible.length}</span>
        {birthdaysToday > 0 && (
          <button type="button" onClick={() => setFilters({ ...filters, birthday: "today" })} className="flex items-center gap-1 rounded-full bg-pink-50 px-3 py-1 font-semibold text-pink-700 ring-1 ring-pink-200">
            <Cake className="h-4 w-4" />{tr("أعياد ميلاد اليوم")}: {birthdaysToday}
          </button>
        )}
        <span className="ms-auto text-slate-500">{tr("المحدد")}: {selectedIds.length}</span>
        <button type="button" onClick={() => setCompose({ channel: "whatsapp", ids: selectedIds })} disabled={!selectedIds.length}
          className="flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 font-semibold text-white disabled:opacity-40"><MessageCircle className="h-4 w-4" />{tr("واتساب للمحددين")}</button>
        <button type="button" onClick={() => setCompose({ channel: "sms", ids: selectedIds })} disabled={!selectedIds.length}
          className="flex h-8 items-center gap-1.5 rounded-md bg-sky-600 px-3 font-semibold text-white disabled:opacity-40"><MessageSquareText className="h-4 w-4" />{tr("SMS للمحددين")}</button>
      </div>

      {error && <div className="rounded-md bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</div>}
      {notice && <div className="flex items-center gap-2 rounded-md bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">{notice}<button type="button" className="ms-auto" onClick={() => setNotice("")}><X className="h-4 w-4" /></button></div>}

      <div className={`overflow-auto rounded-lg border border-slate-200 bg-white ${compact ? "min-h-0 flex-1" : "max-h-[calc(100vh-20rem)]"}`}>
        <table className="w-full min-w-[60rem] text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 text-xs text-slate-600">
            <tr className="[&>th]:border-b [&>th]:border-slate-200 [&>th]:px-2 [&>th]:py-2 [&>th]:text-start [&>th]:font-semibold">
              <th className="w-8"><input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label={tr("تحديد الكل")} /></th>
              <th>{tr("الاسم")}</th><th>{tr("الجوال")}</th><th>{tr("تاريخ الميلاد")}</th><th>{tr("الموقع")}</th><th>{tr("الأصناف المفضلة")}</th>
              <th>{tr("المصدر")}</th><th>{tr("الزيارات")}</th><th>{tr("آخر تحديث")}</th><th className="w-36" />
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const isBirthday = row.birth_date && day(row.birth_date).slice(5) === todayKey
              return (
                <tr key={row.id} className={`border-b border-slate-100 hover:bg-sky-50/50 ${selected.has(row.id) ? "bg-sky-50" : ""}`}>
                  <td className="px-2 py-1.5"><input type="checkbox" checked={selected.has(row.id)} onChange={() => toggle(row.id)} /></td>
                  <td className="px-2 py-1.5 font-semibold text-slate-800">
                    {row.name}{isBirthday && <Cake className="ms-1 inline h-4 w-4 text-pink-600" />}
                    {!row.consent_sms && !row.consent_whatsapp && <span className="ms-1 rounded bg-slate-100 px-1 text-[11px] font-normal text-slate-500">{tr("لا يقبل الرسائل")}</span>}
                  </td>
                  <td className="px-2 py-1.5 tabular-nums" dir="ltr" style={{ textAlign: appDir() === "rtl" ? "right" : "left" }}>{row.phone}</td>
                  <td className="px-2 py-1.5 tabular-nums">{day(row.birth_date)}{row.age != null && <span className="text-slate-400"> ({row.age})</span>}</td>
                  <td className="px-2 py-1.5">
                    <span className="line-clamp-1">{[row.city, row.address].filter(Boolean).join(" — ")}</span>
                    {row.latitude != null && row.longitude != null && (
                      <a href={`https://www.google.com/maps?q=${row.latitude},${row.longitude}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-xs text-sky-700 hover:underline"><MapPin className="h-3 w-3" />{tr("الخريطة")}</a>
                    )}
                  </td>
                  <td className="max-w-[16rem] px-2 py-1.5"><span className="line-clamp-2 text-xs text-slate-600">{(row.favourite_names || []).join("، ")}</span></td>
                  <td className="px-2 py-1.5 text-xs">{row.source === "store" ? tr("المتجر") : tr("المطعم")}<div className="text-slate-400">{row.source_name || ""}</div></td>
                  <td className="px-2 py-1.5 tabular-nums">{row.visits}</td>
                  <td className="px-2 py-1.5 tabular-nums text-xs text-slate-500">{day(row.updated_at)}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex justify-end gap-1">
                      <button type="button" title={tr("واتساب")} onClick={() => setCompose({ channel: "whatsapp", ids: [row.id] })} className="grid h-7 w-7 place-items-center rounded-md text-emerald-700 hover:bg-emerald-50"><MessageCircle className="h-4 w-4" /></button>
                      <button type="button" title={tr("SMS")} onClick={() => setCompose({ channel: "sms", ids: [row.id] })} className="grid h-7 w-7 place-items-center rounded-md text-sky-700 hover:bg-sky-50"><MessageSquareText className="h-4 w-4" /></button>
                      <button type="button" title={tr("تعديل")} onClick={() => setEditing(row)} className="grid h-7 w-7 place-items-center rounded-md text-slate-600 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                      <button type="button" title={tr("حذف")} onClick={() => setDeleting(row)} className="grid h-7 w-7 place-items-center rounded-md text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </td>
                </tr>
              )
            })}
            {!visible.length && !loading && <tr><td colSpan={10} className="px-3 py-10 text-center text-slate-400">{tr("لا يوجد زبائن مسجلون")}</td></tr>}
          </tbody>
        </table>
      </div>

      {compose && (
        <ComposeDialog channel={compose.channel} profiles={rows.filter((row) => compose.ids.includes(row.id))} countryCode={countryCode} smsReady={smsReady}
          onClose={() => setCompose(null)} onSent={(text) => { setCompose(null); setNotice(text) }} />
      )}
      {editing && <EditDialog profile={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load() }} />}
      <ConfirmDialogYesNo useAppDialog visible={!!deleting} title={tr("حذف زبون")} message={`${tr("هل تريد حذف بيانات الزبون")} ${deleting?.name || ""}؟`}
        onConfirm={() => void remove()} onCancel={() => setDeleting(null)} />
    </div>
  )
}

function ComposeDialog({ channel, profiles, countryCode, smsReady, onClose, onSent }: {
  channel: "sms" | "whatsapp"; profiles: Profile[]; countryCode: string; smsReady: boolean; onClose: () => void; onSent: (text: string) => void
}) {
  const allowed = profiles.filter((row) => (channel === "sms" ? row.consent_sms : row.consent_whatsapp))
  const [message, setMessage] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")
  const [opened, setOpened] = useState<Set<number>>(new Set())

  const sendSms = async () => {
    if (!message.trim()) { setError(tr("اكتب نص الرسالة")); return }
    setSending(true); setError("")
    try {
      const response = await fetch("/api/guest-profiles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: allowed.map((row) => row.id), message }) })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || tr("تعذر الإرسال"))
      const failed = (body.failed || []) as { name: string; error: string }[]
      if (failed.length && !body.sent) throw new Error(`${tr("لم تُرسل الرسائل")}: ${failed[0].error}`)
      onSent(`${tr("أُرسلت")} ${body.sent} ${tr("رسالة")}${failed.length ? ` — ${tr("فشل")} ${failed.length}` : ""}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("تعذر الإرسال"))
    } finally {
      setSending(false)
    }
  }
  const openWhatsapp = (row: Profile) => {
    if (!message.trim()) { setError(tr("اكتب نص الرسالة")); return }
    setError("")
    window.open(`https://wa.me/${waNumber(row.phone, countryCode)}?text=${encodeURIComponent(render(message, row.name))}`, "_blank", "noopener")
    setOpened((current) => new Set(current).add(row.id))
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent dir={appDir()} className="max-w-xl">
        <DialogTitle className="flex items-center gap-2">
          {channel === "sms" ? <MessageSquareText className="h-5 w-5 text-sky-600" /> : <MessageCircle className="h-5 w-5 text-emerald-600" />}
          {channel === "sms" ? tr("إرسال SMS") : tr("إرسال واتساب")} — {allowed.length} {tr("زبون")}
        </DialogTitle>
        {allowed.length < profiles.length && <p className="text-xs text-amber-700">{profiles.length - allowed.length} {tr("زبون لم يوافق على هذا النوع من الرسائل ولن يُرسل له")}</p>}
        <div className="flex flex-wrap gap-1.5">
          {TEMPLATES().map((template) => (
            <button key={template.label} type="button" onClick={() => setMessage(template.text)} className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">{template.label}</button>
          ))}
        </div>
        <textarea className="min-h-28 w-full rounded-md border border-slate-200 p-2 text-sm outline-none focus:border-sky-500" value={message} onChange={(event) => setMessage(event.target.value)} />
        <p className="text-xs text-slate-500">{tr("يُستبدل {اسم} باسم الزبون و {الاسم_الأول} باسمه الأول")}</p>
        {error && <p className="rounded-md bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}
        {channel === "sms" ? (
          <>
            {!smsReady && <p className="text-xs text-amber-700">{tr("إرسال الرسائل غير مفعّل — راجع إعدادات الرسائل SMS")}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="h-9 rounded-md bg-slate-100 px-4 text-sm font-semibold">{tr("إلغاء")}</button>
              <button type="button" onClick={() => void sendSms()} disabled={sending || !allowed.length} className="flex h-9 items-center gap-1.5 rounded-md bg-sky-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{tr("إرسال")}
              </button>
            </div>
          </>
        ) : (
          <div className="max-h-64 overflow-y-auto rounded-md border border-slate-200">
            {allowed.map((row) => (
              <div key={row.id} className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 text-sm last:border-b-0">
                <span className="font-semibold">{row.name}</span><span className="text-slate-500" dir="ltr">{row.phone}</span>
                <button type="button" onClick={() => openWhatsapp(row)} className={`ms-auto flex h-8 items-center gap-1 rounded-md px-3 text-xs font-semibold ${opened.has(row.id) ? "bg-emerald-50 text-emerald-700" : "bg-emerald-600 text-white"}`}>
                  <MessageCircle className="h-4 w-4" />{opened.has(row.id) ? tr("تم الفتح") : tr("فتح واتساب")}
                </button>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function EditDialog({ profile, onClose, onSaved }: { profile: Profile; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: profile.name, consent_sms: profile.consent_sms, consent_whatsapp: profile.consent_whatsapp, notes: profile.notes || "" })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const save = async () => {
    setSaving(true); setError("")
    try {
      const response = await fetch("/api/guest-profiles", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: profile.id, ...form }) })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || tr("تعذر الحفظ"))
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("تعذر الحفظ"))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent dir={appDir()} className="max-w-md">
        <DialogTitle>{tr("تعديل بيانات الزبون")}</DialogTitle>
        <label className="flex flex-col gap-1 text-xs text-slate-500">{tr("الاسم")}
          <input className="h-9 rounded-md border border-slate-200 px-2 text-sm" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.consent_sms} onChange={(event) => setForm({ ...form, consent_sms: event.target.checked })} />{tr("موافق على SMS")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.consent_whatsapp} onChange={(event) => setForm({ ...form, consent_whatsapp: event.target.checked })} />{tr("موافق على واتساب")}</label>
        <label className="flex flex-col gap-1 text-xs text-slate-500">{tr("ملاحظات")}
          <textarea className="min-h-20 rounded-md border border-slate-200 p-2 text-sm" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
        {error && <p className="rounded-md bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-md bg-slate-100 px-4 text-sm font-semibold">{tr("إلغاء")}</button>
          <button type="button" onClick={() => void save()} disabled={saving} className="h-9 rounded-md bg-sky-600 px-4 text-sm font-semibold text-white">{tr("حفظ")}</button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** زر في الكاشير والمطعم يفتح الشاشة في نافذة كاملة */
export function GuestProfilesButton({ className, label = true }: { className?: string; label?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" title={tr("بيانات زبائن QR")} onClick={() => setOpen(true)} className={className}>
        <UsersRound size={16} />{label && tr("بيانات الزبائن")}
      </button>
      {open && (
        <Dialog open onOpenChange={(value) => { if (!value) setOpen(false) }}>
          <DialogContent inline dir={appDir()} className="flex h-[92vh] w-[96vw] max-w-[96vw] flex-col">
            <DialogTitle className="flex items-center gap-2"><UsersRound className="h-5 w-5" />{tr("بيانات زبائن QR")}</DialogTitle>
            <div className="min-h-0 flex-1"><GuestProfilesPanel compact /></div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

export default function GuestProfilesScreen() {
  return <GuestProfilesPanel />
}
