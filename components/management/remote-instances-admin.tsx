"use client"

// الخوادم المحلية (lib/remote-sync.ts): خوادم العملاء (standalone) المرتبطة بالإدارة — حالة الاتصال، الشركات، ومن هو
// متصل الآن، وعدد رسائلهم. إنشاء «مفتاح ربط» يُوضع في .env.local على خادم العميل (يظهر مرة واحدة فقط).
import { useCallback, useEffect, useState } from "react"
import { Ban, Copy, KeyRound, Loader2, Plus, RefreshCw, RotateCcw, Server, Trash2, Users } from "lucide-react"
import { tr } from "@/lib/i18n"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatStoredUtcDateTimeInHebron } from "@/lib/date-utils"

type OnlineUser = { name: string; username: string; last_seen: string | null }
type Company = { id: number | null; name: string; db_name: string; users_total: number; last_login: string | null; online: OnlineUser[] }
type Instance = {
  id: number; name: string; notes: string | null; key_hint: string; created_at: string; revoked_at: string | null; last_seen_at: string | null
  last_ip: string | null; app_version: string | null; hostname: string | null; payload: { companies?: Company[] } | null; online: boolean; requests: number; new_requests: number
}

const ago = (iso: string | null) => {
  if (!iso) return tr("لم يتصل بعد")
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso.endsWith("Z") ? iso : `${iso}Z`).getTime()) / 60_000))
  if (minutes < 1) return tr("الآن")
  if (minutes < 60) return tr("منذ {0} دقيقة", minutes)
  if (minutes < 60 * 48) return tr("منذ {0} ساعة", Math.round(minutes / 60))
  return tr("منذ {0} يوم", Math.round(minutes / 1440))
}

export function RemoteInstancesAdmin() {
  const [rows, setRows] = useState<Instance[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(0)
  const [issued, setIssued] = useState<{ name: string; key: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/management/admin/remote-instances", { cache: "no-store" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(String(data?.error || tr("تعذر التحميل")))
      setRows(data.rows || []); setError("")
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) } finally { setLoading(false) }
  }, [])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load() }, 60_000)
    return () => window.clearInterval(timer)
  }, [load])

  const call = async (method: string, body?: unknown, query = "") => {
    const response = await fetch(`/api/management/admin/remote-instances${query}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(String(data?.error || tr("تعذر تنفيذ العملية")))
    return data
  }
  const run = async (id: number, task: () => Promise<void>) => {
    setBusy(id); setError("")
    try { await task(); await load() } catch (err) { setError(err instanceof Error ? err.message : String(err)) } finally { setBusy(0) }
  }

  const create = () => run(-1, async () => {
    const data = await call("POST", { name })
    setIssued({ name, key: data.key }); setName(""); setCopied(false)
  })
  const regenerate = (row: Instance) => {
    if (!window.confirm(tr("تجديد مفتاح «{0}»؟ المفتاح الحالي يتوقف ويجب وضع الجديد على خادم العميل.", row.name))) return
    void run(row.id, async () => { const data = await call("PATCH", { id: row.id, action: "regenerate" }); setIssued({ name: row.name, key: data.key }); setCopied(false) })
  }
  const envText = issued ? `NOON_INSTANCE_KEY=${issued.key}\nNOON_CENTRAL_URL=${typeof window !== "undefined" ? window.location.origin : ""}` : ""

  const onlineCount = rows.filter((row) => row.online).length
  const usersOnline = rows.reduce((sum, row) => sum + (row.online ? (row.payload?.companies || []).reduce((s, c) => s + c.online.length, 0) : 0), 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-white p-4 shadow-sm">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-800"><Server className="h-5 w-5 text-emerald-700" />{tr("الخوادم المحلية")}</h2>
          <p className="mt-1 text-xs text-slate-500">{tr("عملاء التثبيت على خادم محلي: يظهر هنا اتصالهم ومن يعمل الآن، وتصل رسائلهم إلى بريد الرسائل والبريد الإلكتروني. بلا إنترنت يعمل خادم العميل عادياً وتُرسل الرسائل لاحقاً.")}</p>
          <p className="mt-1 text-xs font-semibold text-slate-600">{tr("{0} من {1} متصل · {2} مستخدم يعمل الآن", onlineCount, rows.length, usersOnline)}</p>
        </div>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("اسم العميل / الخادم")} className="w-60" />
        <Button onClick={() => void create()} disabled={!name.trim() || busy === -1} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">{busy === -1 ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}{tr("إضافة خادم")}</Button>
        <Button variant="outline" onClick={() => { setLoading(true); void load() }} className="gap-1"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button>
      </div>

      {issued && (
        <div className="space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <p className="flex items-center gap-2 text-sm font-bold text-amber-900"><KeyRound className="h-4 w-4" />{tr("مفتاح ربط «{0}» — يظهر مرة واحدة فقط، انسخه الآن", issued.name)}</p>
          <p className="text-xs text-amber-900">{tr("على خادم العميل: أضف السطرين إلى ملف .env.local في مجلد البرنامج ثم أعد تشغيله. للتشفير: scripts\\encrypt-env.ps1 -Keys DATABASE_URL,NOON_INSTANCE_KEY")}</p>
          <pre dir="ltr" className="overflow-x-auto rounded-lg bg-white p-3 text-xs">{envText}</pre>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="gap-1" onClick={() => { void navigator.clipboard.writeText(envText).then(() => setCopied(true)) }}><Copy className="h-4 w-4" />{copied ? tr("تم النسخ") : tr("نسخ")}</Button>
            <Button size="sm" variant="ghost" onClick={() => setIssued(null)}>{tr("إغلاق")}</Button>
          </div>
        </div>
      )}

      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {loading && !rows.length ? <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-emerald-700" /></div>
        : !rows.length ? <div className="rounded-xl border border-dashed p-10 text-center text-sm text-slate-500">{tr("لا توجد خوادم محلية بعد — أضف خادماً وضع مفتاحه على خادم العميل.")}</div>
        : <div className="grid gap-3 lg:grid-cols-2">
          {rows.map((row) => {
            const companies = row.payload?.companies || []
            return (
              <article key={row.id} className={`rounded-xl border bg-white p-4 shadow-sm ${row.revoked_at ? "opacity-60" : ""}`}>
                <header className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${row.revoked_at ? "bg-slate-400" : row.online ? "bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,.2)]" : "bg-rose-500"}`} />
                      <b className="truncate text-slate-800">{row.name}</b>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${row.revoked_at ? "bg-slate-100 text-slate-600" : row.online ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                        {row.revoked_at ? tr("موقوف") : row.online ? tr("متصل") : tr("غير متصل")}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {tr("آخر اتصال")}: {ago(row.last_seen_at)}{row.hostname ? ` · ${row.hostname}` : ""}{row.last_ip ? ` · ${row.last_ip}` : ""}{row.app_version ? ` · v${row.app_version}` : ""} · …{row.key_hint}
                    </p>
                    <p className="text-xs text-slate-500">{tr("الرسائل: {0} (جديدة {1})", row.requests, row.new_requests)}</p>
                  </div>
                  <div className="flex gap-1">
                    <Button size="icon" variant="ghost" title={tr("تجديد المفتاح")} disabled={busy === row.id} onClick={() => regenerate(row)}><KeyRound className="h-4 w-4" /></Button>
                    {row.revoked_at
                      ? <Button size="icon" variant="ghost" title={tr("تفعيل")} disabled={busy === row.id} onClick={() => void run(row.id, () => call("PATCH", { id: row.id, action: "restore" }))}><RotateCcw className="h-4 w-4" /></Button>
                      : <Button size="icon" variant="ghost" title={tr("إيقاف الربط")} disabled={busy === row.id} onClick={() => void run(row.id, () => call("PATCH", { id: row.id, action: "revoke" }))}><Ban className="h-4 w-4 text-amber-600" /></Button>}
                    <Button size="icon" variant="ghost" title={tr("حذف")} disabled={busy === row.id} onClick={() => { if (window.confirm(tr("حذف الخادم «{0}»؟", row.name))) void run(row.id, () => call("DELETE", undefined, `?id=${row.id}`)) }}><Trash2 className="h-4 w-4 text-rose-600" /></Button>
                  </div>
                </header>
                {companies.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {companies.map((company) => (
                      <li key={company.db_name} className="rounded-lg bg-slate-50 p-2.5 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <b className="text-slate-700">{company.name || company.db_name}</b>
                          <span className="text-xs text-slate-400">({company.db_name})</span>
                          <span className="ms-auto inline-flex items-center gap-1 text-xs text-slate-500"><Users className="h-3.5 w-3.5" />{tr("{0} متصل من {1}", row.online ? company.online.length : 0, company.users_total)}</span>
                        </div>
                        {row.online && company.online.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {company.online.map((user) => (
                              <span key={user.username || user.name} title={user.last_seen ? formatStoredUtcDateTimeInHebron(user.last_seen) : ""} className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />{user.name || user.username}
                              </span>
                            ))}
                          </div>
                        )}
                        {company.last_login && <p className="mt-1 text-[11px] text-slate-400">{tr("آخر دخول")}: {formatStoredUtcDateTimeInHebron(company.last_login)}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            )
          })}
        </div>}
    </div>
  )
}
