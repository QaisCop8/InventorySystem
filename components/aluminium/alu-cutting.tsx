"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertTriangle, Ban, CheckCircle2, Edit, Loader2, PackageSearch, Plus, Printer, RefreshCw, Scissors, Search, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"

// خطط قص الألمنيوم ومخزون الفضلات: خطة لمشروع ⇐ تحسين القص لكل قطاع (فضلات ثم بارات جديدة، شفرة وتشذيب)
// ⇐ اعتماد (حجز الفضلات) ⇐ تنفيذ (فضلات جديدة للمخزون) + ورقة قص للورشة. المنطق lib/aluminium-cutting.ts.

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const mm = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 1 })
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const STATUS: Record<string, [string, string]> = {
  draft: ["مسودة", "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"],
  confirmed: ["معتمدة", "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200"],
  cut: ["منفَّذة", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"],
  cancelled: ["ملغاة", "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200"],
}
const OFFCUT_STATUS: Record<string, string> = { available: "متاحة", reserved: "محجوزة", used: "مستخدمة", scrapped: "متلفة", all: "الكل" }
const PALETTE = ["#2f80b7", "#3aa17e", "#c9822b", "#8a5cc2", "#c4495a", "#2a9aa5", "#6d7d2f", "#b8578f"]
function Pill({ status }: { status: string }) {
  const [label, tone] = STATUS[status] || STATUS.draft
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{tr(label)}</span>
}
const defaultsSettings = { kerf_mm: "4", trim_mm: "10", min_offcut_mm: "500", use_offcuts: true }

/** رسم بار: القطع ملوّنة حسب الفتحة + الباقي (فضلة/هدر) */
function BarDiagram({ bar, colorOf }: { bar: any; colorOf: (ref: string) => string }) {
  const total = Number(bar.stock_length_mm) || 1
  return (
    <div className="flex h-6 overflow-hidden rounded border-[1.5px] border-slate-700 bg-white dark:bg-slate-900" dir="ltr">
      {(bar.cuts || []).map((cut: any, index: number) => (
        <span key={index} title={`${cut.label} — ${cut.length_mm}`} className="flex h-full items-center justify-center overflow-hidden whitespace-nowrap border-e border-white text-[10px] font-bold text-white"
          style={{ width: `${Number(cut.length_mm) / total * 100}%`, background: colorOf(cut.ref || cut.label) }}>{Number(cut.length_mm) / total > 0.08 ? mm(cut.length_mm) : ""}</span>
      ))}
      {Number(bar.remaining_mm) > 0 && (
        <span className={`flex h-full items-center justify-center overflow-hidden text-[10px] font-bold ${bar.leftover_kind === "offcut" ? "bg-emerald-100 text-emerald-800" : "bg-[repeating-linear-gradient(45deg,#f3c0c0_0_4px,#fbe3e3_4px_8px)] text-rose-800"}`}
          style={{ width: `${Number(bar.remaining_mm) / total * 100}%` }}>{Number(bar.remaining_mm) / total > 0.08 ? mm(bar.remaining_mm) : ""}</span>
      )}
    </div>
  )
}

export default function AluCutting() {
  const can = useTransactionPermission()
  const canCreate = can("alu_cutting", "create", true), canUpdate = can("alu_cutting", "update", true), canDelete = can("alu_cutting", "delete", true), canPost = can("alu_cutting", "post", true)
  const [tab, setTab] = useState<"plans" | "offcuts">("plans")
  const [plans, setPlans] = useState<any[]>([])
  const [projects, setProjects] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [search, setSearch] = useState("")

  const [draft, setDraft] = useState<null | { project_id: string; opening_ids: number[]; kerf_mm: string; trim_mm: string; min_offcut_mm: string; use_offcuts: boolean; notes: string }>(null)
  const [plan, setPlan] = useState<any>(null)
  const [settings, setSettings] = useState(defaultsSettings)
  const [busy, setBusy] = useState("")
  const [formError, setFormError] = useState("")
  const [executeLocation, setExecuteLocation] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const [offcuts, setOffcuts] = useState<any[]>([])
  const [offcutStatus, setOffcutStatus] = useState("available")
  const [offcutSearch, setOffcutSearch] = useState("")
  const [newOffcut, setNewOffcut] = useState<null | { product_id: string; product_label: string; length_mm: string; count: string; location: string; notes: string }>(null)
  const [productPicker, setProductPicker] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [list, meta] = await Promise.all([fetch("/api/aluminium/cutting", { cache: "no-store" }), fetch("/api/aluminium/cutting?meta=1", { cache: "no-store" })])
      if (!list.ok) throw new Error(await errorText(list, tr("تعذر التحميل")))
      setPlans((await list.json()).plans || [])
      if (meta.ok) setProjects((await meta.json()).projects || [])
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) } finally { setLoading(false) }
  }, [])
  const loadOffcuts = useCallback(async () => {
    const response = await fetch(`/api/aluminium/cutting/offcuts?status=${offcutStatus}`, { cache: "no-store" })
    if (response.ok) setOffcuts((await response.json()).offcuts || [])
    else setError(await errorText(response, tr("تعذر تحميل الفضلات")))
  }, [offcutStatus])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (tab === "offcuts") void loadOffcuts() }, [tab, loadOffcuts])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 3500); return () => clearTimeout(timer) }, [notice])

  const filteredPlans = useMemo(() => {
    const term = normalizeArabicSearch(search).trim()
    return plans.filter((row) => !term || [row.plan_no, row.project_code, row.project_name].some((value) => normalizeArabicSearch(str(value)).includes(term)))
  }, [plans, search])
  const filteredOffcuts = useMemo(() => {
    const term = normalizeArabicSearch(offcutSearch).trim()
    return offcuts.filter((row) => !term || [row.product_code, row.product_name, row.location].some((value) => normalizeArabicSearch(str(value)).includes(term)))
  }, [offcuts, offcutSearch])
  const offcutSummary = useMemo(() => {
    const map = new Map<string, { label: string; count: number; mm: number }>()
    for (const row of filteredOffcuts) {
      const key = String(row.product_id), entry = map.get(key) || { label: `${row.product_code} - ${row.product_name}`, count: 0, mm: 0 }
      entry.count++; entry.mm += Number(row.length_mm); map.set(key, entry)
    }
    return [...map.values()]
  }, [filteredOffcuts])

  const draftProject = projects.find((project) => String(project.id) === draft?.project_id)
  const openPlan = async (id: number) => {
    const response = await fetch(`/api/aluminium/cutting?id=${id}`, { cache: "no-store" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر التحميل"))); return }
    const data = await response.json()
    setPlan(data); setFormError(""); setExecuteLocation(null); setConfirmDelete(false)
    setSettings({ kerf_mm: str(Number(data.kerf_mm)), trim_mm: str(Number(data.trim_mm)), min_offcut_mm: str(Number(data.min_offcut_mm)), use_offcuts: data.use_offcuts !== false })
  }
  const post = async (body: Record<string, unknown>, done: string) => {
    setBusy(String(body.action)); setFormError("")
    try {
      const response = await fetch("/api/aluminium/cutting", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تنفيذ العملية")))
      const data = await response.json()
      setPlan(data.plan); setDraft(null); setExecuteLocation(null)
      setNotice(body.action === "execute" ? tr("تم تنفيذ القص — أُضيفت {0} فضلة للمخزون", String(data.produced_offcuts)) : done)
      void load()
      return true
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : tr("تعذر تنفيذ العملية")
      if (body.action === "create") setError(message); else setFormError(message)
      return false
    } finally { setBusy("") }
  }
  const createPlan = async () => {
    if (!draft) return
    if (!draft.project_id) { setError(tr("اختر المشروع")); return }
    if (!draft.opening_ids.length) { setError(tr("اختر فتحة واحدة على الأقل")); return }
    const all = draftProject && draft.opening_ids.length === draftProject.openings.length
    await post({ action: "create", project_id: Number(draft.project_id), opening_ids: all ? [] : draft.opening_ids, kerf_mm: Number(draft.kerf_mm), trim_mm: Number(draft.trim_mm), min_offcut_mm: Number(draft.min_offcut_mm), use_offcuts: draft.use_offcuts, notes: draft.notes }, tr("تم إنشاء خطة القص"))
  }
  const deletePlan = async () => {
    if (!plan) return
    setConfirmDelete(false)
    const response = await fetch(`/api/aluminium/cutting?id=${plan.id}`, { method: "DELETE" })
    if (!response.ok) { setFormError(await errorText(response, tr("تعذر حذف خطة القص"))); return }
    setPlan(null); setNotice(tr("تم حذف خطة القص")); void load()
  }
  const saveOffcut = async () => {
    if (!newOffcut) return
    const problems = [!newOffcut.product_id && tr("اختر صنف القطاع"), !(Number(newOffcut.length_mm) > 0) && tr("أدخل طول الفضلة بالمليمتر"), !(Number(newOffcut.count) >= 1) && tr("العدد بين 1 و500")].filter(Boolean)
    if (problems.length) { setError(problems.join("\n")); return }
    const response = await fetch("/api/aluminium/cutting/offcuts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...newOffcut, length_mm: Number(newOffcut.length_mm), count: Number(newOffcut.count) }) })
    if (!response.ok) { setError(await errorText(response, tr("تعذر إدخال الفضلات"))); return }
    setError(""); setNotice(tr("تمت إضافة {0} فضلة", newOffcut.count)); setNewOffcut({ ...newOffcut, length_mm: "", count: "1", notes: "" }); void loadOffcuts()
  }
  const scrap = async (row: any) => {
    if (!(await confirmYesNo(tr("إتلاف الفضلة {0} مم من {1}؟", mm(row.length_mm), str(row.product_name))))) return
    const response = await fetch(`/api/aluminium/cutting/offcuts?id=${row.id}&reason=${encodeURIComponent(tr("أُتلفت يدوياً"))}`, { method: "DELETE" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر إتلاف الفضلة"))); return }
    void loadOffcuts()
  }

  const summary = plan?.summary || {}
  const colorOf = useMemo(() => {
    const refs: string[] = []
    return (ref: string) => { if (!refs.includes(ref)) refs.push(ref); return PALETTE[refs.indexOf(ref) % PALETTE.length] }
  }, [plan]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      {notice && <div role="status" className="fixed inset-x-0 top-4 z-[5000] mx-auto w-fit max-w-[90vw] rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 shadow-xl dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{notice}</div>}
      <VoucherListHero title={tr("قص الألمنيوم والفضلات")} category={tr("الألمنيوم")} icon={Scissors} addLabel={tab === "plans" ? tr("خطة قص جديدة") : tr("إدخال فضلات")}
        subtitle={tr("تحسين قص القطاعات لكل مشروع بأقل هدر: استخدام الفضلات أولاً، سماكة الشفرة والتشذيب، ورقة قص للورشة ومخزون الفضلات")}
        onNew={tab === "plans" ? (canCreate ? () => setDraft({ project_id: "", opening_ids: [], ...defaultsSettings, notes: "" }) : undefined) : (canUpdate ? () => setNewOffcut({ product_id: "", product_label: "", length_mm: "", count: "1", location: "", notes: "" }) : undefined)}
        actions={<button type="button" onClick={() => { void load(); if (tab === "offcuts") void loadOffcuts() }} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />

      <div className="flex gap-1 border-b">
        {([["plans", "خطط القص"], ["offcuts", "مخزون الفضلات"]] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === key ? "border-sky-600 text-sky-700 dark:text-sky-300" : "border-transparent text-muted-foreground"}`}>{tr(label)}</button>
        ))}
      </div>
      {error && <FormErrorMessages error={error} />}

      {tab === "plans" && (
        <>
          {draft && (
            <div className="space-y-3 rounded-xl border-2 border-sky-300 bg-sky-50/50 p-3 dark:border-sky-800 dark:bg-sky-950/20">
              <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                <div className="grid gap-1"><Label className="text-xs">{tr("المشروع")}</Label>
                  <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={draft.project_id} onChange={(event) => { const project = projects.find((row) => String(row.id) === event.target.value); setDraft({ ...draft, project_id: event.target.value, opening_ids: (project?.openings || []).map((row: any) => Number(row.id)) }) }}>
                    <option value="">{tr("اختر...")}</option>
                    {projects.map((project) => <option key={project.id} value={project.id} disabled={!project.openings.length}>{project.code} - {project.name} ({project.openings.length} {tr("فتحة")})</option>)}
                  </select></div>
                <div className="grid gap-1"><Label className="text-xs">{tr("سماكة الشفرة (مم)")}</Label><Input type="number" dir="ltr" value={draft.kerf_mm} onChange={(event) => setDraft({ ...draft, kerf_mm: event.target.value })} className="h-9 font-mono" /></div>
                <div className="grid gap-1"><Label className="text-xs">{tr("تشذيب كل طرف (مم)")}</Label><Input type="number" dir="ltr" value={draft.trim_mm} onChange={(event) => setDraft({ ...draft, trim_mm: event.target.value })} className="h-9 font-mono" /></div>
                <div className="grid gap-1"><Label className="text-xs">{tr("أقل طول فضلة (مم)")}</Label><Input type="number" dir="ltr" value={draft.min_offcut_mm} onChange={(event) => setDraft({ ...draft, min_offcut_mm: event.target.value })} className="h-9 font-mono" /></div>
                <label className="flex items-end gap-2 pb-2 text-sm"><Switch checked={draft.use_offcuts} onCheckedChange={(value) => setDraft({ ...draft, use_offcuts: value })} />{tr("استخدام الفضلات")}</label>
              </div>
              {draftProject && (
                <div>
                  <div className="mb-1 flex items-center gap-3 text-xs"><b>{tr("الفتحات")}</b>
                    <button type="button" className="text-sky-700 underline" onClick={() => setDraft({ ...draft, opening_ids: draftProject.openings.map((row: any) => Number(row.id)) })}>{tr("الكل")}</button>
                    <button type="button" className="text-sky-700 underline" onClick={() => setDraft({ ...draft, opening_ids: [] })}>{tr("لا شيء")}</button></div>
                  <div className="flex flex-wrap gap-1.5">
                    {draftProject.openings.map((opening: any) => {
                      const on = draft.opening_ids.includes(Number(opening.id))
                      return <button key={opening.id} type="button" onClick={() => setDraft({ ...draft, opening_ids: on ? draft.opening_ids.filter((id) => id !== Number(opening.id)) : [...draft.opening_ids, Number(opening.id)] })}
                        className={`rounded-lg border px-2 py-1 text-xs ${on ? "border-sky-500 bg-sky-100 font-bold text-sky-900 dark:bg-sky-900/40 dark:text-sky-100" : "bg-background text-muted-foreground"}`}>
                        <span className="font-mono">{opening.ref_code}</span> <span dir="ltr">{mm(opening.width_mm)}×{mm(opening.height_mm)}</span> ×{opening.quantity}</button>
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setDraft(null)}>{tr("إلغاء")}</Button>
                <Button size="sm" disabled={busy === "create"} onClick={() => void createPlan()}>{busy === "create" ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Scissors className="me-1 h-4 w-4" />}{tr("احسب خطة القص")}</Button>
              </div>
            </div>
          )}
          <div className="relative w-full sm:max-w-sm">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث...")} className="h-10 rounded-xl ps-9" />
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {loading && !plans.length ? <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
              : !filteredPlans.length ? <p className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">{tr("لا توجد خطط قص بعد")}</p>
              : (
                <div className="overflow-x-auto rounded-2xl border bg-card shadow-sm">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/70"><tr>{[tr("الخطة"), tr("المشروع"), tr("الحالة"), tr("بارات جديدة"), tr("فضلات مستخدمة"), tr("قطع"), tr("الكفاءة"), tr("هدر (مم)"), tr("تنبيهات")].map((label) => <th key={label} className="whitespace-nowrap px-4 py-3 text-start text-xs font-bold text-muted-foreground">{label}</th>)}<th className="w-12" /></tr></thead>
                    <tbody className="divide-y">
                      {filteredPlans.map((row) => (
                        <tr key={row.id} className="cursor-pointer hover:bg-sky-50/60 dark:hover:bg-sky-950/20" onDoubleClick={() => void openPlan(Number(row.id))}>
                          <td className="px-4 py-2.5 font-mono font-semibold">{row.plan_no}</td>
                          <td className="px-4 py-2.5">{row.project_code} - {row.project_name}</td>
                          <td className="px-4 py-2.5"><Pill status={row.status} /></td>
                          <td className="px-4 py-2.5 tabular-nums">{row.totals?.new_bars ?? 0}</td>
                          <td className="px-4 py-2.5 tabular-nums">{row.totals?.offcuts_used ?? 0}</td>
                          <td className="px-4 py-2.5 tabular-nums">{row.totals?.pieces ?? 0}</td>
                          <td className="px-4 py-2.5 tabular-nums">{row.totals?.efficiency ?? 0}%</td>
                          <td className="px-4 py-2.5 tabular-nums">{mm(row.totals?.waste_mm)}</td>
                          <td className="px-4 py-2.5">{Number(row.errors_count) ? <span className="font-bold text-rose-600">{row.errors_count}</span> : "—"}</td>
                          <td className="px-2"><Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => void openPlan(Number(row.id))}><Edit className="h-4 w-4" /></Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </div>
        </>
      )}

      {tab === "offcuts" && (
        <>
          {newOffcut && (
            <div className="grid gap-2 rounded-xl border-2 border-sky-300 bg-sky-50/50 p-3 md:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto] dark:border-sky-800 dark:bg-sky-950/20">
              <div className="grid gap-1"><Label className="text-xs">{tr("صنف القطاع")}</Label>
                <button type="button" onClick={() => setProductPicker(true)} className="flex h-9 items-center gap-1.5 rounded-lg border bg-background px-2 text-start text-sm"><PackageSearch className="h-3.5 w-3.5 opacity-60" /><span className="truncate">{newOffcut.product_label || tr("اختر الصنف...")}</span></button></div>
              <div className="grid gap-1"><Label className="text-xs">{tr("الطول (مم)")}</Label><Input type="number" dir="ltr" value={newOffcut.length_mm} onChange={(event) => setNewOffcut({ ...newOffcut, length_mm: event.target.value })} className="h-9 font-mono" /></div>
              <div className="grid gap-1"><Label className="text-xs">{tr("العدد")}</Label><Input type="number" dir="ltr" min={1} value={newOffcut.count} onChange={(event) => setNewOffcut({ ...newOffcut, count: event.target.value })} className="h-9 font-mono" /></div>
              <div className="grid gap-1"><Label className="text-xs">{tr("المكان")}</Label><Input value={newOffcut.location} placeholder={tr("مثل: رف 3")} onChange={(event) => setNewOffcut({ ...newOffcut, location: event.target.value })} className="h-9" /></div>
              <div className="grid gap-1"><Label className="text-xs">{tr("ملاحظات")}</Label><Input value={newOffcut.notes} onChange={(event) => setNewOffcut({ ...newOffcut, notes: event.target.value })} className="h-9" /></div>
              <div className="flex items-end gap-1"><Button size="sm" className="h-9" onClick={() => void saveOffcut()}><Plus className="me-1 h-4 w-4" />{tr("إضافة")}</Button><Button size="sm" variant="ghost" className="h-9" onClick={() => setNewOffcut(null)}><X className="h-4 w-4" /></Button></div>
            </div>
          )}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-sm"><Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={offcutSearch} onChange={(event) => setOffcutSearch(event.target.value)} placeholder={tr("بحث بالصنف أو المكان...")} className="h-10 rounded-xl ps-9" /></div>
            <div className="flex gap-1 rounded-xl border bg-muted/40 p-1">
              {Object.entries(OFFCUT_STATUS).map(([key, label]) => <button key={key} type="button" onClick={() => setOffcutStatus(key)} className={`rounded-lg px-2.5 py-1 text-xs font-bold ${offcutStatus === key ? "bg-background text-sky-700 shadow-sm dark:text-sky-300" : "text-muted-foreground"}`}>{tr(label)}</button>)}
            </div>
          </div>
          {offcutSummary.length > 0 && (
            <div className="flex flex-wrap gap-2">{offcutSummary.map((row) => <span key={row.label} className="rounded-lg border bg-card px-3 py-1.5 text-xs">{row.label}: <b>{row.count}</b> {tr("قطعة")} · <b>{mm(row.mm / 1000)}</b> {tr("م")}</span>)}</div>
          )}
          <div className="min-h-0 flex-1 overflow-auto rounded-2xl border bg-card shadow-sm">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/70"><tr>{["#", tr("الصنف"), tr("الطول (مم)"), tr("الوزن كغم"), tr("الحالة"), tr("المكان"), tr("المصدر"), tr("الخطة"), tr("ملاحظات")].map((label) => <th key={label} className="whitespace-nowrap px-3 py-2.5 text-start text-xs font-bold text-muted-foreground">{label}</th>)}<th className="w-12" /></tr></thead>
              <tbody className="divide-y">
                {filteredOffcuts.map((row) => (
                  <tr key={row.id}>
                    <td className="px-3 py-2 font-mono text-xs">{row.id}</td>
                    <td className="px-3 py-2">{row.product_code} - {row.product_name}</td>
                    <td className="px-3 py-2 font-mono font-bold tabular-nums">{mm(row.length_mm)}</td>
                    <td className="px-3 py-2 tabular-nums">{row.alu_kg_per_m ? mm(Number(row.length_mm) / 1000 * Number(row.alu_kg_per_m)) : "—"}</td>
                    <td className="px-3 py-2 text-xs">{tr(OFFCUT_STATUS[row.status] || row.status)}</td>
                    <td className="px-3 py-2">{row.location || "—"}</td>
                    <td className="px-3 py-2 font-mono text-xs">{row.source_plan_no || tr("إدخال يدوي")}</td>
                    <td className="px-3 py-2 font-mono text-xs">{row.reserved_plan_no || row.used_plan_no || "—"}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{row.notes || ""}</td>
                    <td className="px-2">{canUpdate && row.status === "available" && <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" title={tr("إتلاف")} onClick={() => void scrap(row)}><Trash2 className="h-4 w-4" /></Button>}</td>
                  </tr>
                ))}
                {!filteredOffcuts.length && <tr><td colSpan={10} className="p-8 text-center text-muted-foreground">{tr("لا توجد فضلات")}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Dialog open={plan !== null} onOpenChange={(open) => { if (!open) setPlan(null) }}>
        <DialogContent className="flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-[1400px] flex-col gap-2 overflow-hidden rounded-2xl p-3 sm:p-4" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {plan && (
            <>
              <DialogTitle className="flex flex-wrap items-center gap-2 pe-8 text-base">
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-sky-600 text-white"><Scissors className="h-4 w-4" /></span>
                <span className="font-mono">{plan.plan_no}</span><Pill status={plan.status} />
                <span className="text-sm font-normal text-muted-foreground">{plan.project_code} - {plan.project_name}</span>
              </DialogTitle>
              <div className="flex flex-wrap items-end gap-2">
                {plan.status === "draft" && canUpdate && (
                  <>
                    {([["kerf_mm", "الشفرة"], ["trim_mm", "التشذيب"], ["min_offcut_mm", "أقل فضلة"]] as const).map(([key, label]) => (
                      <div key={key} className="grid gap-0.5"><Label className="text-[10px] text-muted-foreground">{tr(label)}</Label><Input type="number" dir="ltr" value={settings[key]} onChange={(event) => setSettings({ ...settings, [key]: event.target.value })} className="h-8 w-20 font-mono text-xs" /></div>
                    ))}
                    <label className="flex items-center gap-1.5 pb-1.5 text-xs"><Switch checked={settings.use_offcuts} onCheckedChange={(value) => setSettings({ ...settings, use_offcuts: value })} />{tr("الفضلات")}</label>
                    <Button size="sm" variant="outline" className="h-8" disabled={!!busy} onClick={() => void post({ action: "recompute", id: plan.id, kerf_mm: Number(settings.kerf_mm), trim_mm: Number(settings.trim_mm), min_offcut_mm: Number(settings.min_offcut_mm), use_offcuts: settings.use_offcuts }, tr("تمت إعادة الحساب"))}>
                      {busy === "recompute" ? <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="me-1 h-3.5 w-3.5" />}{tr("إعادة الحساب")}</Button>
                  </>
                )}
                {plan.status === "draft" && canPost && <Button size="sm" className="h-8 bg-sky-600 hover:bg-sky-700" disabled={!!busy} onClick={() => void post({ action: "confirm", id: plan.id }, tr("تم اعتماد الخطة وحجز الفضلات"))}><CheckCircle2 className="me-1 h-3.5 w-3.5" />{tr("اعتماد وحجز الفضلات")}</Button>}
                {plan.status === "confirmed" && canPost && executeLocation === null && <Button size="sm" className="h-8 bg-emerald-600 hover:bg-emerald-700" disabled={!!busy} onClick={() => setExecuteLocation("")}><Scissors className="me-1 h-3.5 w-3.5" />{tr("تنفيذ القص")}</Button>}
                {executeLocation !== null && (
                  <span className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs dark:bg-emerald-950/30">
                    {tr("مكان تخزين الفضلات الناتجة:")}<Input value={executeLocation} onChange={(event) => setExecuteLocation(event.target.value)} placeholder={tr("مثل: رف 3")} className="h-7 w-32 text-xs" />
                    <Button size="sm" className="h-7 bg-emerald-600" disabled={!!busy} onClick={() => void post({ action: "execute", id: plan.id, location: executeLocation }, "")}>{tr("تأكيد التنفيذ")}</Button>
                    <Button size="sm" variant="ghost" className="h-7" onClick={() => setExecuteLocation(null)}><X className="h-3.5 w-3.5" /></Button>
                  </span>
                )}
                {["draft", "confirmed"].includes(plan.status) && canUpdate && <Button size="sm" variant="outline" className="h-8 text-rose-700" disabled={!!busy} onClick={() => void post({ action: "cancel", id: plan.id }, tr("تم إلغاء الخطة"))}><Ban className="me-1 h-3.5 w-3.5" />{tr("إلغاء الخطة")}</Button>}
                {["draft", "cancelled"].includes(plan.status) && canDelete && <Button size="sm" variant="ghost" className="h-8 text-rose-700" onClick={() => setConfirmDelete(true)}><Trash2 className="me-1 h-3.5 w-3.5" />{tr("حذف")}</Button>}
                {confirmDelete && (
                  <span className="flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
                    {tr("حذف خطة القص {0}؟", plan.plan_no)}
                    <Button size="sm" className="h-7 bg-rose-600 hover:bg-rose-700" onClick={() => void deletePlan()}>{tr("نعم")}</Button>
                    <Button size="sm" variant="ghost" className="h-7" onClick={() => setConfirmDelete(false)}>{tr("لا")}</Button>
                  </span>
                )}
                <Button size="sm" variant="outline" className="ms-auto h-8" onClick={() => window.open(`/api/aluminium/cutting/print?id=${plan.id}`, "_blank", "noopener")}><Printer className="me-1 h-3.5 w-3.5" />{tr("ورقة القص")}</Button>
              </div>
              <FormErrorMessages error={formError} />
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
                  {[[tr("بارات جديدة"), summary.totals?.new_bars ?? 0], [tr("فضلات مستخدمة"), summary.totals?.offcuts_used ?? 0], [tr("قطع"), summary.totals?.pieces ?? 0], [tr("الكفاءة"), `${summary.totals?.efficiency ?? 0}%`],
                    [tr("هدر (مم)"), mm(summary.totals?.waste_mm)], [tr("فضلات ناتجة (مم)"), mm(summary.totals?.new_offcuts_mm)], [tr("وزن البارات الجديدة كغم"), mm(summary.totals?.weight_kg)]].map(([label, value]) => (
                    <div key={String(label)} className="rounded-lg border bg-muted/30 px-3 py-2"><p className="text-[10px] font-semibold text-muted-foreground">{label}</p><p className="font-mono text-sm font-bold">{value}</p></div>
                  ))}
                </div>
                {(summary.errors || []).length > 0 && <div className="space-y-1">{summary.errors.map((message: string, index: number) => <p key={index} className="flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{message}</p>)}</div>}
                {(summary.products || []).map((product: any) => (
                  <section key={product.product_id} className="rounded-xl border p-3">
                    <h4 className="mb-1 text-sm font-bold text-sky-800 dark:text-sky-300">{product.product_code} — {product.product_name}</h4>
                    <p className="mb-2 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                      <span>{tr("طول البار")}: <b>{mm(product.bar_length_mm)}</b></span><span>{tr("بارات جديدة")}: <b>{product.new_bars}</b></span><span>{tr("فضلات مستخدمة")}: <b>{product.offcuts_used}</b></span>
                      <span>{tr("الكفاءة")}: <b>{product.efficiency}%</b></span><span>{tr("هدر (مم)")}: <b>{mm(product.waste_mm)}</b></span><span>{tr("فضلات ناتجة (مم)")}: <b>{mm(product.new_offcuts_mm)}</b></span>
                    </p>
                    <div className="space-y-1.5">
                      {plan.bars.filter((bar: any) => Number(bar.product_id) === Number(product.product_id)).map((bar: any) => (
                        <div key={bar.id} className="grid grid-cols-[2.5rem_6.5rem_1fr_6rem] items-center gap-2 text-xs">
                          <b className="text-center">{bar.bar_no}</b>
                          <span className={bar.source === "offcut" ? "font-semibold text-emerald-700" : "text-muted-foreground"}>{bar.source === "offcut" ? `${tr("فضلة")} #${bar.offcut_id}` : tr("بار جديد")} <span className="font-mono">{mm(bar.stock_length_mm)}</span></span>
                          <BarDiagram bar={bar} colorOf={colorOf} />
                          <span className={bar.leftover_kind === "offcut" ? "font-semibold text-emerald-700" : bar.leftover_kind === "waste" ? "text-rose-600" : "text-muted-foreground"}>
                            {bar.leftover_kind === "offcut" ? `${tr("فضلة")} ${mm(bar.remaining_mm)}${bar.produced_offcut_id ? ` #${bar.produced_offcut_id}` : ""}` : bar.leftover_kind === "waste" ? `${tr("هدر")} ${mm(bar.remaining_mm)}` : "—"}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
                {(summary.glass || []).length > 0 && (
                  <section className="overflow-x-auto rounded-xl border">
                    <h4 className="border-b bg-muted/40 px-3 py-2 text-sm font-bold">{tr("قائمة ألواح الزجاج / الشبك")}</h4>
                    <table className="w-full text-xs"><thead><tr>{[tr("الصنف"), tr("العرض"), tr("الارتفاع"), tr("العدد"), tr("م²"), tr("الفتحات")].map((label) => <th key={label} className="px-3 py-2 text-start font-bold text-muted-foreground">{label}</th>)}</tr></thead>
                      <tbody className="divide-y">{summary.glass.map((row: any, index: number) => <tr key={index}><td className="px-3 py-1.5">{row.product_code} - {row.product_name}</td><td className="px-3 py-1.5 font-mono">{mm(row.width_mm)}</td><td className="px-3 py-1.5 font-mono">{mm(row.height_mm)}</td><td className="px-3 py-1.5 font-bold">{row.count}</td><td className="px-3 py-1.5">{row.area_m2}</td><td className="px-3 py-1.5">{(row.refs || []).join("، ")}</td></tr>)}</tbody></table>
                  </section>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ProductSearchPopup visible={productPicker} onClose={() => setProductPicker(false)} priceCategoryId={1} ShowSelect={false} searchText="" productTypes={[1]} selectBaseProduct title={tr("اختيار صنف القطاع")}
        onSelect={(products) => { setProductPicker(false); const picked = products[0]; if (picked?.id && newOffcut) setNewOffcut({ ...newOffcut, product_id: str(picked.id), product_label: `${picked.product_code} - ${picked.product_name}` }) }} />
    </div>
  )
}
