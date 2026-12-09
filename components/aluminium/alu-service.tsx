"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Ban, CheckCircle2, Link2, Loader2, Lock, Play, RefreshCw, RotateCcw, Save, Search, ShieldCheck, ShieldOff, Trash2, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { voucherHref } from "@/lib/voucher-links"

// بلاغات صيانة الألمنيوم: «ضمن الضمان» يُحسب عند التسجيل من تاريخ البلاغ وضمان المشروع؛ البلاغ برسوم يحتاج فاتورة مبيعات
// مرتبطة قبل الإغلاق (lib/aluminium-installation.ts).

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const money = (value: unknown) => (value == null ? "—" : Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const STATUS: Record<string, { label: string; tone: string }> = {
  open: { label: "مفتوح", tone: "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200" },
  scheduled: { label: "مجدول", tone: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200" },
  in_progress: { label: "قيد المعالجة", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200" },
  resolved: { label: "تم الحل", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200" },
  closed: { label: "مغلق", tone: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200" },
  cancelled: { label: "ملغى", tone: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-200" },
}
const TYPES: Record<string, string> = { leak: "تسريب مياه/هواء", glass: "زجاج مكسور/مشروخ", hardware: "إكسسوارات/مفصلات/أقفال", adjustment: "ضبط/تعديل", seal: "مطاط/عزل", other: "أخرى" }
const PRIORITY: Record<string, { label: string; tone: string }> = { normal: { label: "عادي", tone: "" }, high: { label: "مرتفع", tone: "text-amber-700 font-bold" }, urgent: { label: "عاجل", tone: "text-rose-600 font-bold" } }
function Pill({ status }: { status: string }) {
  const info = STATUS[status] || STATUS.open
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${info.tone}`}>{tr(info.label)}</span>
}
const EMPTY = { id: 0, project_id: "", opening_id: "", reported_date: today(), reporter_name: "", reporter_phone: "", issue_type: "other", priority: "normal", description: "", scheduled_date: "", assigned_to: "", chargeable: false, charge_amount: "" }
type Form = typeof EMPTY
type Prompt = { action: "resolve" | "reopen" | "cancel" | "delete"; text: string }

export default function AluService() {
  const can = useTransactionPermission()
  const canCreate = can("alu_service", "create", true), canUpdate = can("alu_service", "update", true), canDelete = can("alu_service", "delete", true), canPost = can("alu_service", "post", true)
  const [rows, setRows] = useState<any[]>([])
  const [projects, setProjects] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState("open")
  const [ticket, setTicket] = useState<any>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [context, setContext] = useState<{ openings: any[]; warranty: any } | null>(null)
  const [busy, setBusy] = useState("")
  const [formError, setFormError] = useState("")
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [invoices, setInvoices] = useState<any[] | null>(null)

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(""), 2500) }
  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [list, meta] = await Promise.all([fetch("/api/aluminium/service", { cache: "no-store" }), fetch("/api/aluminium/service?meta=1", { cache: "no-store" })])
      if (!list.ok) throw new Error(await errorText(list, tr("تعذر تحميل بلاغات الصيانة")))
      setRows((await list.json()).tickets || [])
      if (meta.ok) setProjects((await meta.json()).projects || [])
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر تحميل بلاغات الصيانة")) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const apply = (data: any) => {
    setTicket(data); setContext(data.context || null); setInvoices(null)
    setForm({ id: data.id, project_id: str(data.project_id), opening_id: str(data.opening_id), reported_date: str(data.reported_date), reporter_name: str(data.reporter_name), reporter_phone: str(data.reporter_phone),
      issue_type: data.issue_type, priority: data.priority, description: str(data.description), scheduled_date: str(data.scheduled_date), assigned_to: str(data.assigned_to), chargeable: !!data.chargeable, charge_amount: data.charge_amount == null ? "" : str(Number(data.charge_amount)) })
  }
  const open = async (id: number) => {
    setBusy("open"); setFormError(""); setPrompt(null)
    try {
      const response = await fetch(`/api/aluminium/service?id=${id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر فتح البلاغ")))
      apply(await response.json())
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر فتح البلاغ")) } finally { setBusy("") }
  }
  const startNew = () => { setTicket({ id: 0, status: "open" }); setForm({ ...EMPTY, reported_date: today() }); setContext(null); setFormError(""); setPrompt(null); setInvoices(null) }
  const pickProject = async (projectId: string) => {
    if (!form) return
    const project = projects.find((row) => String(row.id) === projectId)
    setForm({ ...form, project_id: projectId, opening_id: "", reporter_name: form.reporter_name || str(project?.contact_name), reporter_phone: form.reporter_phone || str(project?.contact_phone) })
    setContext(null)
    if (!projectId) return
    const response = await fetch(`/api/aluminium/service?project_id=${projectId}`, { cache: "no-store" })
    if (response.ok) setContext(await response.json())
  }
  const post = async (body: Record<string, unknown>, okText: string) => {
    setBusy(String(body.action)); setFormError("")
    try {
      const response = await fetch("/api/aluminium/service", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تنفيذ العملية")))
      const data = await response.json()
      if (data.ticket) apply(data.ticket)
      flash(okText); void load()
      return true
    } catch (err) { setFormError(err instanceof Error ? err.message : tr("تعذر تنفيذ العملية")); return false } finally { setBusy("") }
  }
  const runPrompt = async () => {
    if (!prompt || !ticket) return
    if (prompt.action === "delete") {
      setBusy("delete")
      const response = await fetch(`/api/aluminium/service?id=${ticket.id}`, { method: "DELETE" })
      setBusy("")
      if (!response.ok) { setFormError(await errorText(response, tr("تعذر حذف البلاغ"))); return }
      setTicket(null); setForm(null); setPrompt(null); flash(tr("تم حذف البلاغ")); void load(); return
    }
    const body = prompt.action === "resolve" ? { resolution: prompt.text } : { reason: prompt.text }
    if (await post({ action: prompt.action, id: ticket.id, ...body }, tr("تم تغيير حالة البلاغ"))) setPrompt(null)
  }
  const loadInvoices = async () => {
    const response = await fetch(`/api/aluminium/service?id=${ticket.id}&invoices=1`, { cache: "no-store" })
    if (!response.ok) { setFormError(await errorText(response, tr("تعذر تحميل الفواتير"))); return }
    setInvoices((await response.json()).invoices || [])
  }

  const filtered = useMemo(() => {
    const needle = normalizeArabicSearch(search)
    return rows.filter((row) => {
      if (filter === "open" && ["closed", "cancelled"].includes(row.status)) return false
      if (filter === "warranty" && !row.under_warranty) return false
      if (!["open", "all", "warranty"].includes(filter) && row.status !== filter) return false
      return !needle || normalizeArabicSearch(`${row.code} ${row.project_code} ${row.project_name} ${row.customer_name || ""} ${row.description || ""} ${row.assigned_to || ""}`).includes(needle)
    })
  }, [rows, search, filter])

  const editable = !!ticket && !["closed", "cancelled"].includes(ticket.status) && (ticket.id ? canUpdate : canCreate)
  const warranty = ticket?.id ? { until: ticket.warranty_until, under: ticket.under_warranty } : context?.warranty ? { until: context.warranty.until, under: !!context.warranty.until && form!.reported_date <= context.warranty.until } : null

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      {notice && <div role="status" className="fixed inset-x-0 top-4 z-[5000] mx-auto w-fit max-w-[90vw] rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 shadow-xl dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{notice}</div>}
      <VoucherListHero title={tr("صيانة وضمان الألمنيوم")} category={tr("الألمنيوم")} icon={Wrench} addLabel={tr("بلاغ صيانة جديد")}
        subtitle={tr("بلاغات العملاء، التحقق التلقائي من الضمان، الجدولة والإسناد، والحل مع ربط فاتورة الزيارات المدفوعة")}
        onNew={canCreate ? startNew : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />
      {error && <FormErrorMessages error={error} />}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1"><Search className="absolute start-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث بالبلاغ أو المشروع أو العميل أو الوصف أو الفني")} className="h-9 ps-8" /></div>
        <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="open">{tr("المفتوحة")}</option><option value="all">{tr("الكل")}</option><option value="warranty">{tr("ضمن الضمان")}</option>
          {Object.entries(STATUS).map(([key, info]) => <option key={key} value={key}>{tr(info.label)}</option>)}
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-muted/80 text-xs backdrop-blur"><tr>
            {["البلاغ", "التاريخ", "المشروع", "العميل", "الفتحة", "النوع", "الأولوية", "الضمان", "الموعد", "الفني", "الحالة"].map((label) => <th key={label} className="px-2 py-2 text-start font-semibold">{tr(label)}</th>)}
          </tr></thead>
          <tbody>
            {loading && !rows.length && <tr><td colSpan={11} className="p-6 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>}
            {!loading && !filtered.length && <tr><td colSpan={11} className="p-6 text-center text-muted-foreground">{tr("لا توجد بلاغات صيانة")}</td></tr>}
            {filtered.map((row) => (
              <tr key={row.id} onClick={() => void open(row.id)} className="cursor-pointer border-t hover:bg-muted/40">
                <td className="px-2 py-1.5 font-mono font-bold">{row.code}</td><td className="px-2 py-1.5">{row.reported_date}</td><td className="px-2 py-1.5">{row.project_code} — {row.project_name}</td>
                <td className="px-2 py-1.5">{row.customer_name || "—"}</td><td className="px-2 py-1.5 font-mono">{row.opening_ref || "—"}</td><td className="px-2 py-1.5">{tr(TYPES[row.issue_type] || row.issue_type)}</td>
                <td className={`px-2 py-1.5 ${PRIORITY[row.priority]?.tone || ""}`}>{tr(PRIORITY[row.priority]?.label || row.priority)}</td>
                <td className="px-2 py-1.5">{row.under_warranty ? <span className="text-emerald-700">{tr("ضمن الضمان")}</span> : row.chargeable ? `${tr("برسوم")} ${money(row.charge_amount)}` : "—"}</td>
                <td className="px-2 py-1.5">{row.scheduled_date || "—"}</td><td className="px-2 py-1.5">{row.assigned_to || "—"}</td><td className="px-2 py-1.5"><Pill status={row.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={ticket !== null} onOpenChange={(value) => { if (!value) { setTicket(null); setForm(null) } }}>
        <DialogContent className="flex max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-[1000px] flex-col gap-2 overflow-hidden rounded-2xl p-3 sm:p-4" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {ticket && form && (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b pb-2 pe-8">
                <DialogTitle className="text-lg font-bold">{ticket.id ? `${tr("بلاغ صيانة")} ${ticket.code}` : tr("بلاغ صيانة جديد")}</DialogTitle>
                {ticket.id > 0 && <Pill status={ticket.status} />}
                {warranty && (warranty.under ? <span className="flex items-center gap-1 text-xs font-bold text-emerald-700"><ShieldCheck className="h-4 w-4" />{tr("ضمن الضمان حتى")} {warranty.until}</span>
                  : <span className="flex items-center gap-1 text-xs text-muted-foreground"><ShieldOff className="h-4 w-4" />{warranty.until ? `${tr("الضمان انتهى")} ${warranty.until}` : tr("لا يوجد ضمان مسجل للمشروع")}</span>)}
                <div className="ms-auto flex flex-wrap gap-1.5">
                  {editable && <Button size="sm" onClick={() => void post({ action: "save", ...form }, tr("تم حفظ البلاغ"))} disabled={!!busy}>{busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ")}</Button>}
                  {ticket.id > 0 && canUpdate && ["open", "scheduled"].includes(ticket.status) && <Button size="sm" variant="outline" onClick={() => void post({ action: "start", id: ticket.id }, tr("بدأت المعالجة"))} disabled={!!busy}><Play className="h-4 w-4" />{tr("بدء المعالجة")}</Button>}
                  {ticket.id > 0 && canPost && ["open", "scheduled", "in_progress"].includes(ticket.status) && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setPrompt({ action: "resolve", text: "" })} disabled={!!busy}><CheckCircle2 className="h-4 w-4" />{tr("تم الحل")}</Button>}
                  {ticket.id > 0 && canPost && ticket.status === "resolved" && <Button size="sm" variant="outline" onClick={() => void post({ action: "close", id: ticket.id }, tr("تم إغلاق البلاغ"))} disabled={!!busy}><Lock className="h-4 w-4" />{tr("إغلاق")}</Button>}
                  {ticket.id > 0 && canPost && ["resolved", "closed"].includes(ticket.status) && <Button size="sm" variant="outline" onClick={() => setPrompt({ action: "reopen", text: "" })} disabled={!!busy}><RotateCcw className="h-4 w-4" />{tr("إعادة فتح")}</Button>}
                  {ticket.id > 0 && canUpdate && !["closed", "cancelled"].includes(ticket.status) && <Button size="sm" variant="outline" onClick={() => setPrompt({ action: "cancel", text: "" })} disabled={!!busy}><Ban className="h-4 w-4" />{tr("إلغاء")}</Button>}
                  {ticket.id > 0 && canDelete && ["open", "cancelled"].includes(ticket.status) && <Button size="sm" variant="outline" className="text-rose-700" onClick={() => setPrompt({ action: "delete", text: "" })} disabled={!!busy}><Trash2 className="h-4 w-4" />{tr("حذف")}</Button>}
                </div>
              </div>
              {formError && <FormErrorMessages error={formError} />}
              {prompt && (
                <div className={`flex flex-wrap items-end gap-2 rounded-xl border-2 p-2 ${prompt.action === "resolve" ? "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30" : "border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/30"}`}>
                  <b className="text-sm">{prompt.action === "delete" ? tr("حذف البلاغ؟") : prompt.action === "resolve" ? tr("ما الذي تم لحل المشكلة؟") : prompt.action === "reopen" ? tr("سبب إعادة الفتح") : tr("سبب الإلغاء")}</b>
                  {prompt.action !== "delete" && <Input autoFocus value={prompt.text} onChange={(event) => setPrompt({ ...prompt, text: event.target.value })} className="h-9 max-w-xl flex-1" />}
                  <Button size="sm" variant={prompt.action === "resolve" ? "default" : "destructive"} onClick={() => void runPrompt()} disabled={!!busy}>{tr("تأكيد")}</Button>
                  <Button size="sm" variant="outline" onClick={() => setPrompt(null)}>{tr("تراجع")}</Button>
                </div>
              )}
              <div className="min-h-0 flex-1 space-y-3 overflow-auto">
                <div className="grid gap-2 sm:grid-cols-4">
                  <div className="grid gap-1 sm:col-span-2"><Label className="text-xs">{tr("المشروع *")}</Label>
                    {ticket.id ? <div className="flex h-9 items-center rounded-lg border bg-muted/40 px-2 text-sm">{ticket.project_code} — {ticket.project_name} · {ticket.customer_name}</div> : (
                      <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={form.project_id} onChange={(event) => void pickProject(event.target.value)}>
                        <option value="">{tr("اختر...")}</option>{projects.map((row) => <option key={row.id} value={row.id}>{row.code} — {row.name} ({row.customer_name || ""})</option>)}</select>)}</div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("الفتحة")}</Label>
                    <select disabled={!editable} className="h-9 rounded-lg border bg-background px-2 text-sm" value={form.opening_id} onChange={(event) => setForm({ ...form, opening_id: event.target.value })}>
                      <option value="">{tr("المشروع كله")}</option>{(context?.openings || []).map((row: any) => <option key={row.id} value={row.id}>{row.ref_code}{row.location ? ` — ${row.location}` : ""}</option>)}</select></div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("تاريخ البلاغ")}</Label><Input type="date" disabled={!!ticket.id} value={form.reported_date} onChange={(event) => setForm({ ...form, reported_date: event.target.value })} className="h-9" /></div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("المبلّغ")}</Label><Input disabled={!editable} value={form.reporter_name} onChange={(event) => setForm({ ...form, reporter_name: event.target.value })} className="h-9" /></div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("الهاتف")}</Label><Input dir="ltr" disabled={!editable} value={form.reporter_phone} onChange={(event) => setForm({ ...form, reporter_phone: event.target.value })} className="h-9" /></div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("نوع المشكلة")}</Label>
                    <select disabled={!editable} className="h-9 rounded-lg border bg-background px-2 text-sm" value={form.issue_type} onChange={(event) => setForm({ ...form, issue_type: event.target.value })}>
                      {Object.entries(TYPES).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}</select></div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("الأولوية")}</Label>
                    <select disabled={!editable} className="h-9 rounded-lg border bg-background px-2 text-sm" value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}>
                      {Object.entries(PRIORITY).map(([key, info]) => <option key={key} value={key}>{tr(info.label)}</option>)}</select></div>
                </div>
                <div className="grid gap-1"><Label className="text-xs">{tr("وصف المشكلة *")}</Label>
                  <textarea disabled={!editable} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} rows={3} className="rounded-lg border bg-background p-2 text-sm" /></div>
                <div className="grid gap-2 sm:grid-cols-4">
                  <div className="grid gap-1"><Label className="text-xs">{tr("موعد الزيارة")}</Label><Input type="date" disabled={!editable} value={form.scheduled_date} onChange={(event) => setForm({ ...form, scheduled_date: event.target.value })} className="h-9" /></div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("الفني المسؤول")}</Label><Input disabled={!editable} value={form.assigned_to} onChange={(event) => setForm({ ...form, assigned_to: event.target.value })} className="h-9" /></div>
                  {!warranty?.under && <>
                    <div className="flex items-end gap-2 pb-2"><Switch disabled={!editable} checked={form.chargeable} onCheckedChange={(value) => setForm({ ...form, chargeable: value })} /><Label className="text-xs">{tr("زيارة برسوم")}</Label></div>
                    {form.chargeable && <div className="grid gap-1"><Label className="text-xs">{tr("الرسوم")}</Label><Input type="number" min="0" disabled={!editable} value={form.charge_amount} onChange={(event) => setForm({ ...form, charge_amount: event.target.value })} className="h-9" /></div>}
                  </>}
                </div>
                {ticket.resolution && <div className="rounded-xl border border-emerald-300 bg-emerald-50/50 p-2 text-sm dark:border-emerald-800 dark:bg-emerald-950/20"><b>{tr("الحل")}:</b> {ticket.resolution}</div>}
                {ticket.id > 0 && ticket.chargeable && (
                  <div className="space-y-2 rounded-xl border p-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2"><b>{tr("فاتورة الزيارة")}</b>
                      {ticket.invoice_voucher_id ? <button type="button" className="font-mono text-sky-700 underline" onClick={() => window.open(voucherHref(Number(ticket.invoice_voucher_id), 12, sessionStorage.getItem("active_company_id")), "_blank", "noopener,noreferrer")}>{ticket.invoice_code}</button>
                        : <span className="text-xs text-amber-700">{tr("أنشئ فاتورة مبيعات للعميل بقيمة الرسوم ثم اربطها هنا")}</span>}
                      {canUpdate && ticket.status !== "closed" && <Button size="sm" variant="outline" onClick={() => void loadInvoices()}><Link2 className="h-4 w-4" />{ticket.invoice_voucher_id ? tr("تغيير") : tr("ربط فاتورة")}</Button>}
                      {canUpdate && ticket.invoice_voucher_id && ticket.status !== "closed" && <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => void post({ action: "link_invoice", id: ticket.id, invoice_voucher_id: null }, tr("تم فك الربط"))}>{tr("فك الربط")}</Button>}
                    </div>
                    {invoices && !invoices.length && <p className="text-xs text-muted-foreground">{tr("لا توجد فواتير مبيعات لعميل المشروع")}</p>}
                    {invoices?.map((row) => (
                      <div key={row.id} className="flex items-center gap-2 border-t py-1"><span className="font-mono">{row.vch_code}</span><span className="text-xs text-muted-foreground">{row.vch_date}</span><span>{money(row.amount)}</span>
                        <Button size="sm" variant="ghost" className="ms-auto h-7" onClick={() => void post({ action: "link_invoice", id: ticket.id, invoice_voucher_id: row.id }, tr("تم الربط"))}><Link2 className="h-4 w-4" />{tr("ربط")}</Button></div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
