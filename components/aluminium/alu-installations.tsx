"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Ban, CheckCircle2, Hammer, ImagePlus, Loader2, Play, RefreshCw, RotateCcw, Save, Search, ShieldCheck, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { normalizeArabicSearch } from "@/lib/arabic-search"

// زيارات تركيب الألمنيوم: الكمية لكل سطر ≤ المستلم للمخزون من أوامر التصنيع − المجدول في زيارات أخرى.
// الإنجاز بتوقيع مستلم العميل؛ يبدأ الضمان من آخر تركيب منجز، وينتقل المشروع «منجز» عند تركيب كل شيء (lib/aluminium-installation.ts).

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const qty = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const STATUS: Record<string, { label: string; tone: string }> = {
  scheduled: { label: "مجدولة", tone: "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200" },
  in_progress: { label: "جارية", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200" },
  completed: { label: "منجزة", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200" },
  cancelled: { label: "ملغاة", tone: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-200" },
}
function Pill({ status }: { status: string }) {
  const info = STATUS[status] || STATUS.scheduled
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${info.tone}`}>{tr(info.label)}</span>
}
type Form = { id: number; project_id: string; scheduled_date: string; team: string; notes: string; quantities: Record<number, string>; issues: Record<number, string> }
type Prompt = { action: "complete" | "cancel" | "reopen" | "delete"; reason: string; signoff_name: string; signoff_notes: string; completed_date: string }

export default function AluInstallations() {
  const can = useTransactionPermission()
  const canCreate = can("alu_installation", "create", true), canUpdate = can("alu_installation", "update", true), canDelete = can("alu_installation", "delete", true), canPost = can("alu_installation", "post", true)
  const [rows, setRows] = useState<any[]>([])
  const [projects, setProjects] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState("open")
  const [record, setRecord] = useState<any>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [items, setItems] = useState<any[]>([])
  const [busy, setBusy] = useState("")
  const [formError, setFormError] = useState("")
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [phase, setPhase] = useState("after")
  const uploadRef = useRef<HTMLInputElement>(null)

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(""), 2500) }
  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [list, meta] = await Promise.all([fetch("/api/aluminium/installations", { cache: "no-store" }), fetch("/api/aluminium/installations?meta=1", { cache: "no-store" })])
      if (!list.ok) throw new Error(await errorText(list, tr("تعذر تحميل زيارات التركيب")))
      setRows((await list.json()).installations || [])
      if (meta.ok) setProjects((await meta.json()).projects || [])
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر تحميل زيارات التركيب")) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const apply = (data: any) => {
    setRecord(data); setItems(data.items || [])
    const quantities: Record<number, string> = {}, issues: Record<number, string> = {}
    for (const line of data.lines || []) { quantities[line.wo_item_id] = str(line.quantity); issues[line.wo_item_id] = str(line.issue) }
    setForm({ id: data.id, project_id: str(data.project_id), scheduled_date: str(data.scheduled_date), team: str(data.team), notes: str(data.notes), quantities, issues })
  }
  const open = async (id: number) => {
    setBusy("open"); setFormError(""); setPrompt(null)
    try {
      const response = await fetch(`/api/aluminium/installations?id=${id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر فتح الزيارة")))
      apply(await response.json())
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر فتح الزيارة")) } finally { setBusy("") }
  }
  const startNew = () => {
    setRecord({ id: 0, status: "scheduled", files: [], lines: [] }); setItems([]); setFormError(""); setPrompt(null)
    setForm({ id: 0, project_id: "", scheduled_date: today(), team: "", notes: "", quantities: {}, issues: {} })
  }
  const pickProject = async (projectId: string) => {
    if (!form) return
    setForm({ ...form, project_id: projectId, quantities: {}, issues: {} }); setItems([])
    if (!projectId) return
    const response = await fetch(`/api/aluminium/installations?project_id=${projectId}`, { cache: "no-store" })
    if (!response.ok) { setFormError(await errorText(response, tr("تعذر تحميل أسطر المشروع"))); return }
    const list = (await response.json()).items || []
    setItems(list)
    // افتراضياً: كل المتاح
    setForm((prev) => prev && { ...prev, quantities: Object.fromEntries(list.filter((row: any) => row.available > 0).map((row: any) => [row.id, str(row.available)])) })
  }
  const post = async (body: Record<string, unknown>, okText: string) => {
    setBusy(String(body.action)); setFormError("")
    try {
      const response = await fetch("/api/aluminium/installations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تنفيذ العملية")))
      const data = await response.json()
      if (data.installation) apply(data.installation)
      flash(okText); void load()
      return true
    } catch (err) { setFormError(err instanceof Error ? err.message : tr("تعذر تنفيذ العملية")); return false } finally { setBusy("") }
  }
  const save = () => {
    if (!form) return
    const lines = Object.entries(form.quantities).filter(([, value]) => Number(value) > 0).map(([id, value]) => ({ wo_item_id: Number(id), quantity: value, issue: form.issues[Number(id)] || "" }))
    void post({ action: "save", id: form.id, project_id: form.project_id, scheduled_date: form.scheduled_date, team: form.team, notes: form.notes, lines }, tr("تم حفظ زيارة التركيب"))
  }
  const runPrompt = async () => {
    if (!prompt || !record) return
    if (prompt.action === "delete") {
      setBusy("delete")
      const response = await fetch(`/api/aluminium/installations?id=${record.id}`, { method: "DELETE" })
      setBusy("")
      if (!response.ok) { setFormError(await errorText(response, tr("تعذر حذف زيارة التركيب"))); return }
      setRecord(null); setForm(null); setPrompt(null); flash(tr("تم حذف زيارة التركيب")); void load(); return
    }
    if (await post({ action: prompt.action, id: record.id, reason: prompt.reason, signoff_name: prompt.signoff_name, signoff_notes: prompt.signoff_notes, completed_date: prompt.completed_date },
      prompt.action === "complete" ? tr("تم إنجاز التركيب") : tr("تم تغيير الحالة"))) setPrompt(null)
  }
  const upload = async (file: File | undefined) => {
    if (!file || !record?.id) return
    setBusy("upload"); setFormError("")
    try {
      const body = new FormData(); body.append("id", String(record.id)); body.append("phase", phase); body.append("file", file)
      const response = await fetch("/api/aluminium/installations", { method: "POST", body })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر رفع الصورة")))
      apply((await response.json()).installation); flash(tr("تم رفع الصورة"))
    } catch (err) { setFormError(err instanceof Error ? err.message : tr("تعذر رفع الصورة")) } finally { setBusy(""); if (uploadRef.current) uploadRef.current.value = "" }
  }

  const filtered = useMemo(() => {
    const needle = normalizeArabicSearch(search)
    return rows.filter((row) => {
      if (filter === "open" && ["completed", "cancelled"].includes(row.status)) return false
      if (!["open", "all"].includes(filter) && row.status !== filter) return false
      return !needle || normalizeArabicSearch(`${row.code} ${row.project_code} ${row.project_name} ${row.customer_name || ""} ${row.team || ""}`).includes(needle)
    })
  }, [rows, search, filter])

  const editable = !!record && ["scheduled", "in_progress"].includes(record.status) && (record.id ? canUpdate : canCreate)

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      {notice && <div role="status" className="fixed inset-x-0 top-4 z-[5000] mx-auto w-fit max-w-[90vw] rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 shadow-xl dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{notice}</div>}
      <VoucherListHero title={tr("تركيب الألمنيوم")} category={tr("الألمنيوم")} icon={Hammer} addLabel={tr("زيارة تركيب جديدة")}
        subtitle={tr("جدولة فرق التركيب على المستلم من أوامر التصنيع، توقيع العميل وصور قبل/بعد، وبدء الضمان")}
        onNew={canCreate ? startNew : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />
      {error && <FormErrorMessages error={error} />}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1"><Search className="absolute start-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث بالزيارة أو المشروع أو العميل أو الفريق")} className="h-9 ps-8" /></div>
        <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="open">{tr("المفتوحة")}</option><option value="all">{tr("الكل")}</option>
          {Object.entries(STATUS).map(([key, info]) => <option key={key} value={key}>{tr(info.label)}</option>)}
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-muted/80 text-xs backdrop-blur"><tr>
            {["الزيارة", "المشروع", "العميل", "موعد التركيب", "الفريق", "الكمية", "تاريخ الإنجاز", "الحالة"].map((label) => <th key={label} className="px-2 py-2 text-start font-semibold">{tr(label)}</th>)}
          </tr></thead>
          <tbody>
            {loading && !rows.length && <tr><td colSpan={8} className="p-6 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>}
            {!loading && !filtered.length && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">{tr("لا توجد زيارات تركيب")}</td></tr>}
            {filtered.map((row) => (
              <tr key={row.id} onClick={() => void open(row.id)} className="cursor-pointer border-t hover:bg-muted/40">
                <td className="px-2 py-1.5 font-mono font-bold">{row.code}</td><td className="px-2 py-1.5">{row.project_code} — {row.project_name}</td><td className="px-2 py-1.5">{row.customer_name || "—"}</td>
                <td className={`px-2 py-1.5 ${row.scheduled_date < today() && ["scheduled", "in_progress"].includes(row.status) ? "font-bold text-rose-600" : ""}`}>{row.scheduled_date}</td>
                <td className="px-2 py-1.5">{row.team || "—"}</td><td className="px-2 py-1.5">{qty(row.quantity)}</td><td className="px-2 py-1.5">{row.completed_date || "—"}</td><td className="px-2 py-1.5"><Pill status={row.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={record !== null} onOpenChange={(value) => { if (!value) { setRecord(null); setForm(null) } }}>
        <DialogContent className="flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-[1200px] flex-col gap-2 overflow-hidden rounded-2xl p-3 sm:p-4" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {record && form && (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b pb-2 pe-8">
                <DialogTitle className="text-lg font-bold">{record.id ? `${tr("زيارة تركيب")} ${record.code}` : tr("زيارة تركيب جديدة")}</DialogTitle>
                {record.id > 0 && <Pill status={record.status} />}
                {record.status_reason && <span className="text-xs text-rose-600">{tr("السبب")}: {record.status_reason}</span>}
                <div className="ms-auto flex flex-wrap gap-1.5">
                  {editable && <Button size="sm" onClick={save} disabled={!!busy}>{busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ")}</Button>}
                  {record.id > 0 && canUpdate && record.status === "scheduled" && <Button size="sm" variant="outline" onClick={() => void post({ action: "start", id: record.id }, tr("بدأ التركيب"))} disabled={!!busy}><Play className="h-4 w-4" />{tr("بدء التركيب")}</Button>}
                  {record.id > 0 && canPost && ["scheduled", "in_progress"].includes(record.status) && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setPrompt({ action: "complete", reason: "", signoff_name: "", signoff_notes: "", completed_date: today() })} disabled={!!busy}><CheckCircle2 className="h-4 w-4" />{tr("إنجاز وتوقيع العميل")}</Button>}
                  {record.id > 0 && canPost && record.status === "completed" && <Button size="sm" variant="outline" onClick={() => setPrompt({ action: "reopen", reason: "", signoff_name: "", signoff_notes: "", completed_date: "" })} disabled={!!busy}><RotateCcw className="h-4 w-4" />{tr("إعادة فتح")}</Button>}
                  {record.id > 0 && canUpdate && ["scheduled", "in_progress"].includes(record.status) && <Button size="sm" variant="outline" onClick={() => setPrompt({ action: "cancel", reason: "", signoff_name: "", signoff_notes: "", completed_date: "" })} disabled={!!busy}><Ban className="h-4 w-4" />{tr("إلغاء")}</Button>}
                  {record.id > 0 && canDelete && ["scheduled", "cancelled"].includes(record.status) && <Button size="sm" variant="outline" className="text-rose-700" onClick={() => setPrompt({ action: "delete", reason: "", signoff_name: "", signoff_notes: "", completed_date: "" })} disabled={!!busy}><Trash2 className="h-4 w-4" />{tr("حذف")}</Button>}
                </div>
              </div>
              {formError && <FormErrorMessages error={formError} />}
              {prompt && (
                <div className={`flex flex-wrap items-end gap-2 rounded-xl border-2 p-2 ${prompt.action === "complete" ? "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30" : "border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/30"}`}>
                  {prompt.action === "complete" ? (
                    <>
                      <div className="grid gap-1"><Label className="text-xs">{tr("اسم مستلم الأعمال (العميل) *")}</Label><Input autoFocus value={prompt.signoff_name} onChange={(event) => setPrompt({ ...prompt, signoff_name: event.target.value })} className="h-9 w-56" /></div>
                      <div className="grid gap-1"><Label className="text-xs">{tr("تاريخ الإنجاز")}</Label><Input type="date" value={prompt.completed_date} max={today()} onChange={(event) => setPrompt({ ...prompt, completed_date: event.target.value })} className="h-9" /></div>
                      <div className="grid flex-1 gap-1"><Label className="text-xs">{tr("ملاحظات الاستلام")}</Label><Input value={prompt.signoff_notes} onChange={(event) => setPrompt({ ...prompt, signoff_notes: event.target.value })} className="h-9" /></div>
                    </>
                  ) : (
                    <><b className="text-sm">{prompt.action === "delete" ? tr("حذف زيارة التركيب؟") : prompt.action === "reopen" ? tr("سبب إعادة الفتح") : tr("سبب الإلغاء")}</b>
                      {prompt.action !== "delete" && <Input autoFocus value={prompt.reason} onChange={(event) => setPrompt({ ...prompt, reason: event.target.value })} className="h-9 max-w-md flex-1" />}</>
                  )}
                  <Button size="sm" variant={prompt.action === "complete" ? "default" : "destructive"} onClick={() => void runPrompt()} disabled={!!busy}>{tr("تأكيد")}</Button>
                  <Button size="sm" variant="outline" onClick={() => setPrompt(null)}>{tr("تراجع")}</Button>
                </div>
              )}
              <div className="min-h-0 flex-1 space-y-3 overflow-auto">
                <div className="grid gap-2 sm:grid-cols-4">
                  <div className="grid gap-1 sm:col-span-2"><Label className="text-xs">{tr("المشروع")}</Label>
                    {record.id ? <div className="flex h-9 items-center rounded-lg border bg-muted/40 px-2 text-sm">{record.project_code} — {record.project_name} · {record.customer_name}</div> : (
                      <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={form.project_id} onChange={(event) => void pickProject(event.target.value)}>
                        <option value="">{tr("اختر...")}</option>{projects.map((row) => <option key={row.id} value={row.id}>{row.code} — {row.name} ({row.customer_name || ""})</option>)}</select>)}</div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("موعد التركيب")}</Label><Input type="date" disabled={!editable} value={form.scheduled_date} onChange={(event) => setForm({ ...form, scheduled_date: event.target.value })} className="h-9" /></div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("الفريق")}</Label><Input disabled={!editable} value={form.team} onChange={(event) => setForm({ ...form, team: event.target.value })} className="h-9" /></div>
                </div>
                {record.id > 0 && (record.site_address || record.contact_name) && <p className="text-xs text-muted-foreground">{tr("الموقع")}: {record.site_address || "—"} · {record.contact_name || ""} <span dir="ltr">{record.contact_phone || ""}</span></p>}
                {record.signoff_name && <p className="flex items-center gap-1 text-sm text-emerald-700"><ShieldCheck className="h-4 w-4" />{tr("استلمها")}: <b>{record.signoff_name}</b> · {record.completed_date}{record.signoff_notes ? ` · ${record.signoff_notes}` : ""}</p>}
                {record.warranty?.until && <p className="text-sm">{tr("ضمان المشروع")}: {record.warranty.start} ⇐ <b>{record.warranty.until}</b> ({record.warranty.months} {tr("شهر")})</p>}
                <div className="overflow-x-auto rounded-xl border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/60 text-xs"><tr>{["أمر التصنيع", "الفتحة", "الوصف", "كمية الأمر", "المستلم للمخزون", "في زيارات أخرى", "المتاح", "كمية هذه الزيارة", "ملاحظة"].map((label) => <th key={label} className="px-2 py-1.5 text-start">{tr(label)}</th>)}</tr></thead>
                    <tbody>
                      {!items.length && <tr><td colSpan={9} className="p-4 text-center text-muted-foreground">{form.project_id ? tr("لا توجد أسطر — يُركّب ما استُلم للمخزون من أوامر التصنيع") : tr("اختر المشروع")}</td></tr>}
                      {items.map((row) => (
                        <tr key={row.id} className="border-t">
                          <td className="px-2 py-1 font-mono text-xs">{row.wo_no}</td><td className="px-2 py-1 font-mono">{row.ref_code}</td><td className="px-2 py-1">{row.description || row.product_name}</td>
                          <td className="px-2 py-1">{qty(row.quantity)}</td><td className="px-2 py-1">{qty(row.received)}</td><td className="px-2 py-1">{qty(row.scheduled_elsewhere)}</td>
                          <td className={`px-2 py-1 font-bold ${row.available > 0 ? "text-emerald-700" : "text-muted-foreground"}`}>{qty(row.available)}</td>
                          <td className="px-2 py-1"><Input type="number" min="0" step="any" disabled={!editable} value={form.quantities[row.id] ?? ""} onChange={(event) => setForm({ ...form, quantities: { ...form.quantities, [row.id]: event.target.value } })} className="h-8 w-24" /></td>
                          <td className="px-2 py-1"><Input disabled={!editable} value={form.issues[row.id] ?? ""} onChange={(event) => setForm({ ...form, issues: { ...form.issues, [row.id]: event.target.value } })} className="h-8" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="grid gap-1"><Label className="text-xs">{tr("ملاحظات")}</Label><Input disabled={!editable} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className="h-9" /></div>
                {record.id > 0 && (
                  <div className="space-y-2 rounded-xl border p-2">
                    <div className="flex flex-wrap items-center gap-2"><b className="text-sm">{tr("صور التركيب")}</b>
                      {canUpdate && <>
                        <select className="h-8 rounded-lg border bg-background px-1 text-sm" value={phase} onChange={(event) => setPhase(event.target.value)}><option value="before">{tr("قبل")}</option><option value="after">{tr("بعد")}</option></select>
                        <input ref={uploadRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => void upload(event.target.files?.[0])} />
                        <Button size="sm" variant="outline" onClick={() => uploadRef.current?.click()} disabled={!!busy}>{busy === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}{tr("رفع صورة")}</Button></>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {!record.files.length && <p className="text-xs text-muted-foreground">{tr("لا توجد صور")}</p>}
                      {record.files.map((file: any) => (
                        <div key={file.id} className="w-36 rounded-lg border p-1 text-xs">
                          <a href={`/api/aluminium/installations?id=${record.id}&file=${file.id}`} target="_blank" rel="noreferrer">
                            {String(file.mime_type).startsWith("image/") ? <img src={`/api/aluminium/installations?id=${record.id}&file=${file.id}`} alt={file.file_name} className="h-24 w-full rounded object-cover" /> : <div className="flex h-24 items-center justify-center bg-muted">{file.file_name}</div>}
                          </a>
                          <div className="flex items-center gap-1"><span className="rounded bg-muted px-1">{file.phase === "before" ? tr("قبل") : tr("بعد")}</span>
                            {canUpdate && <button type="button" title={tr("حذف")} className="ms-auto text-rose-600" onClick={() => void post({ action: "file_delete", id: record.id, file_id: file.id }, tr("تم حذف الصورة"))}><Trash2 className="h-3.5 w-3.5" /></button>}</div>
                        </div>
                      ))}
                    </div>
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
