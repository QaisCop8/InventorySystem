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
import { ALU_DIALOG_CLASS, AluDialogHead, AluEmpty, AluFilterBar, AluKpis, AluNotice, AluPage, AluPill, AluSection, AluSegments, AluSteps, AluTable } from "@/components/aluminium/alu-ui"
import { CalendarClock, CalendarDays, PlayCircle } from "lucide-react"

// زيارات تركيب الألمنيوم: الكمية لكل سطر ≤ المستلم للمخزون من أوامر التصنيع − المجدول في زيارات أخرى.
// الإنجاز بتوقيع مستلم العميل؛ يبدأ الضمان من آخر تركيب منجز، وينتقل المشروع «منجز» عند تركيب كل شيء (lib/aluminium-installation.ts).

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const qty = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const STATUS: Record<string, { label: string; tone: string }> = {
  scheduled: { label: "مجدولة", tone: "sky" },
  in_progress: { label: "جارية", tone: "amber" },
  completed: { label: "منجزة", tone: "emerald" },
  cancelled: { label: "ملغاة", tone: "rose" },
}
const isLateVisit = (row: any) => Boolean(row.scheduled_date) && row.scheduled_date < today() && ["scheduled", "in_progress"].includes(row.status)
function Pill({ status }: { status: string }) {
  const info = STATUS[status] || STATUS.scheduled
  return <AluPill tone={info.tone}>{tr(info.label)}</AluPill>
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
    <AluPage>
      <AluNotice text={notice} />
      <VoucherListHero title={tr("تركيب الألمنيوم")} category={tr("الألمنيوم")} icon={Hammer} addLabel={tr("زيارة تركيب جديدة")}
        subtitle={tr("جدولة فرق التركيب على المستلم من أوامر التصنيع، توقيع العميل وصور قبل/بعد، وبدء الضمان")}
        onNew={canCreate ? startNew : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />
      {error && <FormErrorMessages error={error} />}
      <AluKpis items={[
        { label: tr("زيارات مجدولة"), value: rows.filter((row) => row.status === "scheduled").length, icon: CalendarDays, tone: "sky" },
        { label: tr("جارية الآن"), value: rows.filter((row) => row.status === "in_progress").length, icon: PlayCircle, tone: "amber" },
        { label: tr("منجزة"), value: rows.filter((row) => row.status === "completed").length, icon: CheckCircle2, tone: "emerald" },
        { label: tr("متأخرة عن الموعد"), value: rows.filter(isLateVisit).length, icon: CalendarClock, tone: rows.some(isLateVisit) ? "rose" : "slate" },
      ]} />
      <AluFilterBar search={search} onSearch={setSearch} placeholder={tr("بحث بالزيارة أو المشروع أو العميل أو الفريق")}>
        <AluSegments value={filter} onChange={setFilter} options={[["open", "المفتوحة"], ["all", "الكل"], ...Object.entries(STATUS).map(([key, info]) => [key, info.label])].map(([key, label]) => ({
          value: key, label: tr(label), count: key === "all" ? rows.length : key === "open" ? rows.filter((row) => ["scheduled", "in_progress"].includes(row.status)).length : rows.filter((row) => row.status === key).length,
        }))} />
      </AluFilterBar>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {loading && !rows.length ? <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          : !filtered.length ? <AluEmpty icon={Hammer} text={tr("لا توجد زيارات تركيب")} />
          : (
          <AluTable className="max-h-full">
            <table>
              <thead><tr>
                {["الزيارة", "المشروع", "العميل", "موعد التركيب", "الفريق", "الكمية", "تاريخ الإنجاز", "الحالة"].map((label) => <th key={label}>{tr(label)}</th>)}
              </tr></thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.id} onClick={() => void open(row.id)} className="cursor-pointer">
                    <td><span className="alu-code">{row.code}</span></td>
                    <td><span className="font-semibold">{row.project_name}</span><span className="block text-xs text-muted-foreground" dir="ltr">{row.project_code}</span></td>
                    <td>{row.customer_name || "—"}</td>
                    <td className={`whitespace-nowrap tabular-nums ${isLateVisit(row) ? "font-bold text-rose-600" : ""}`}>{row.scheduled_date}</td>
                    <td>{row.team || "—"}</td><td className="tabular-nums">{qty(row.quantity)}</td><td className="whitespace-nowrap tabular-nums">{row.completed_date || "—"}</td><td><Pill status={row.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AluTable>
          )}
      </div>

      <Dialog open={record !== null} onOpenChange={(value) => { if (!value) { setRecord(null); setForm(null) } }}>
        <DialogContent className={`${ALU_DIALOG_CLASS} alu-dialog-body gap-2.5 p-3 sm:max-w-[1200px] sm:p-4`} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {record && form && (
            <>
              <div className="flex flex-wrap items-center gap-2 pe-8">
                <DialogTitle asChild>
                  <div className="min-w-0 flex-1"><AluDialogHead icon={Hammer} title={record.id ? (record.project_name || tr("زيارة تركيب")) : tr("زيارة تركيب جديدة")} code={record.id ? record.code : undefined}
                    badges={record.id > 0 ? <Pill status={record.status} /> : undefined}
                    meta={[record.project_code, record.customer_name, record.status_reason ? `${tr("السبب")}: ${record.status_reason}` : ""].filter(Boolean).join(" · ") || undefined} /></div>
                </DialogTitle>
                <div className="flex flex-wrap gap-1.5">
                  {editable && <Button size="sm" onClick={save} disabled={!!busy}>{busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ")}</Button>}
                  {record.id > 0 && canUpdate && record.status === "scheduled" && <Button size="sm" variant="outline" onClick={() => void post({ action: "start", id: record.id }, tr("بدأ التركيب"))} disabled={!!busy}><Play className="h-4 w-4" />{tr("بدء التركيب")}</Button>}
                  {record.id > 0 && canPost && ["scheduled", "in_progress"].includes(record.status) && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setPrompt({ action: "complete", reason: "", signoff_name: "", signoff_notes: "", completed_date: today() })} disabled={!!busy}><CheckCircle2 className="h-4 w-4" />{tr("إنجاز وتوقيع العميل")}</Button>}
                  {record.id > 0 && canPost && record.status === "completed" && <Button size="sm" variant="outline" onClick={() => setPrompt({ action: "reopen", reason: "", signoff_name: "", signoff_notes: "", completed_date: "" })} disabled={!!busy}><RotateCcw className="h-4 w-4" />{tr("إعادة فتح")}</Button>}
                  {record.id > 0 && canUpdate && ["scheduled", "in_progress"].includes(record.status) && <Button size="sm" variant="outline" onClick={() => setPrompt({ action: "cancel", reason: "", signoff_name: "", signoff_notes: "", completed_date: "" })} disabled={!!busy}><Ban className="h-4 w-4" />{tr("إلغاء")}</Button>}
                  {record.id > 0 && canDelete && ["scheduled", "cancelled"].includes(record.status) && <Button size="sm" variant="outline" className="text-rose-700" onClick={() => setPrompt({ action: "delete", reason: "", signoff_name: "", signoff_notes: "", completed_date: "" })} disabled={!!busy}><Trash2 className="h-4 w-4" />{tr("حذف")}</Button>}
                </div>
              </div>
              {record.id > 0 && record.status !== "cancelled" && (
                <div className="rounded-xl border bg-card px-2 py-2.5 sm:px-4">
                  <AluSteps steps={["scheduled", "in_progress", "completed"].map((key) => ({ value: key, label: tr(STATUS[key].label) }))} current={record.status} />
                </div>
              )}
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
                <AluSection title={tr("بيانات الزيارة")}>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <div className="grid gap-1 sm:col-span-2"><Label className="text-xs">{tr("المشروع")}</Label>
                    {record.id ? <div className="flex h-9 items-center rounded-lg border bg-muted/40 px-2 text-sm">{record.project_code} — {record.project_name} · {record.customer_name}</div> : (
                      <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={form.project_id} onChange={(event) => void pickProject(event.target.value)}>
                        <option value="">{tr("اختر...")}</option>{projects.map((row) => <option key={row.id} value={row.id}>{row.code} — {row.name} ({row.customer_name || ""})</option>)}</select>)}</div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("موعد التركيب")}</Label><Input type="date" disabled={!editable} value={form.scheduled_date} onChange={(event) => setForm({ ...form, scheduled_date: event.target.value })} className="h-9" /></div>
                  <div className="grid gap-1"><Label className="text-xs">{tr("الفريق")}</Label><Input disabled={!editable} value={form.team} onChange={(event) => setForm({ ...form, team: event.target.value })} className="h-9" /></div>
                  <div className="grid gap-1 sm:col-span-4"><Label className="text-xs">{tr("ملاحظات")}</Label><Input disabled={!editable} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className="h-9" /></div>
                </div>
                {record.id > 0 && (record.site_address || record.contact_name) && <p className="mt-2 text-xs text-muted-foreground">{tr("الموقع")}: {record.site_address || "—"} · {record.contact_name || ""} <span dir="ltr">{record.contact_phone || ""}</span></p>}
                {record.signoff_name && <p className="flex items-center gap-1 text-sm text-emerald-700"><ShieldCheck className="h-4 w-4" />{tr("استلمها")}: <b>{record.signoff_name}</b> · {record.completed_date}{record.signoff_notes ? ` · ${record.signoff_notes}` : ""}</p>}
                {record.warranty?.until && <p className="mt-2 text-sm">{tr("ضمان المشروع")}: {record.warranty.start} ⇐ <b>{record.warranty.until}</b> ({record.warranty.months} {tr("شهر")})</p>}
                </AluSection>
                <h4 className="alu-section-title">{tr("ما يُركّب في هذه الزيارة")}</h4>
                <AluTable>
                  <table>
                    <thead><tr>{["الفتحة", "أمر التصنيع", "الوصف", "كمية الأمر", "المستلم للمخزون", "في زيارات أخرى", "المتاح", "كمية هذه الزيارة", "ملاحظة"].map((label) => <th key={label}>{tr(label)}</th>)}</tr></thead>
                    <tbody>
                      {!items.length && <tr><td colSpan={9} className="p-4 text-center text-muted-foreground">{form.project_id ? tr("لا توجد أسطر — يُركّب ما استُلم للمخزون من أوامر التصنيع") : tr("اختر المشروع")}</td></tr>}
                      {items.map((row) => (
                        <tr key={row.id} className="border-t">
                          <td className="px-2 py-1"><span className="alu-code">{row.ref_code}</span></td><td className="px-2 py-1 text-xs" dir="ltr">{row.wo_no}</td><td className="px-2 py-1">{row.description || row.product_name}</td>
                          <td className="px-2 py-1">{qty(row.quantity)}</td><td className="px-2 py-1">{qty(row.received)}</td><td className="px-2 py-1">{qty(row.scheduled_elsewhere)}</td>
                          <td className={`px-2 py-1 font-bold ${row.available > 0 ? "text-emerald-700" : "text-muted-foreground"}`}>{qty(row.available)}</td>
                          <td className="px-2 py-1"><Input type="number" min="0" step="any" disabled={!editable} value={form.quantities[row.id] ?? ""} onChange={(event) => setForm({ ...form, quantities: { ...form.quantities, [row.id]: event.target.value } })} className="h-8 w-24" /></td>
                          <td className="px-2 py-1"><Input disabled={!editable} value={form.issues[row.id] ?? ""} onChange={(event) => setForm({ ...form, issues: { ...form.issues, [row.id]: event.target.value } })} className="h-8" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </AluTable>
                {record.id > 0 && (
                  <div className="alu-section space-y-2">
                    <div className="flex flex-wrap items-center gap-2"><b className="alu-section-title">{tr("صور التركيب")}</b>
                      {canUpdate && <>
                        <select className="h-8 rounded-lg border bg-background px-1 text-sm" value={phase} onChange={(event) => setPhase(event.target.value)}><option value="before">{tr("قبل")}</option><option value="after">{tr("بعد")}</option></select>
                        <input ref={uploadRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => void upload(event.target.files?.[0])} />
                        <Button size="sm" variant="outline" onClick={() => uploadRef.current?.click()} disabled={!!busy}>{busy === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}{tr("رفع صورة")}</Button></>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {!record.files.length && <p className="text-xs text-muted-foreground">{tr("لا توجد صور")}</p>}
                      {record.files.map((file: any) => (
                        <div key={file.id} className="w-[calc(50%-0.25rem)] rounded-lg border bg-card p-1 text-xs sm:w-36">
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
    </AluPage>
  )
}
