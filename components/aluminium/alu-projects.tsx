"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, Calculator, FileSignature, Download, Edit, FileText, FolderKanban, History, Layers, Loader2, PackageSearch, Paperclip, Plus, RefreshCw, Ruler, Save, Search, Trash2, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { ALU_OPEN_QUOTE_KEY, ALU_LOCKED_STATUSES, ALU_PROJECT_MAX_FILE_BYTES, ALU_PROJECT_STATUSES, ALU_COMPONENT_ROLES } from "@/lib/aluminium-shared"
import { ALU_DIALOG_CLASS, AluDialogHead, AluEmpty, AluFilterBar, AluKpis, AluKv, AluNotice, AluPage, AluPill, AluSection, AluSegments, AluSteps, AluTable, AluTabs } from "@/components/aluminium/alu-ui"
import { CalendarClock, Factory, Square } from "lucide-react"

// مشاريع الألمنيوم: رأس المشروع (عميل/موقع/حالة + مركز تكلفة تلقائي) + الفتحات (نظام × مقاس × كمية) + التقدير
// (معادلات الأنظمة ⇐ قائمة مواد مجمّعة وتكلفة وسعر مقترح) + المرفقات + سجل التعديلات. المنطق في lib/aluminium-projects.ts.

type Tab = "info" | "openings" | "estimate" | "files" | "history"
type HeaderForm = {
  id?: number; code: string; name: string; customer_account_id: string; site_address: string; contact_name: string; contact_phone: string
  responsible: string; status: string; start_date: string; due_date: string; notes: string; reason: string
}
type OpeningForm = {
  id?: number; ref_code: string; location: string; system_id: string; width_mm: string; height_mm: string; sashes: string; quantity: string
  color: string; glass_product_id: string; glass_label: string; notes: string; reason: string
}

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const num = (value: unknown, digits = 2) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: digits })
const dateOnly = (value: unknown) => str(value).slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
function StatusPill({ status }: { status: string }) {
  const item = ALU_PROJECT_STATUSES.find((entry) => entry.value === status) || ALU_PROJECT_STATUSES[0]
  return <AluPill tone={item.tone}>{tr(item.label)}</AluPill>
}
/** مراحل المشروع في المسار (متوقف/ملغى خارج المسار) */
const PROJECT_STEPS = ALU_PROJECT_STATUSES.filter((status) => !["on_hold", "cancelled"].includes(status.value))
const todayIso = () => new Date().toISOString().slice(0, 10)
const isLate = (row: any) => Boolean(row.due_date) && dateOnly(row.due_date) < todayIso() && !["completed", "cancelled"].includes(str(row.status))
/** أسماء الحقول في سجل التعديلات */
const FIELD_LABELS: Record<string, string> = {
  code: "رقم المشروع", name: "اسم المشروع", customer_account_id: "العميل", site_address: "الموقع", contact_name: "جهة الاتصال", contact_phone: "الهاتف",
  responsible: "المسؤول", status: "الحالة", start_date: "تاريخ البدء", due_date: "تاريخ التسليم", notes: "ملاحظات", cost_center: "مركز التكلفة",
  ref_code: "رمز الفتحة", location: "المكان", system_id: "النظام", width_mm: "العرض", height_mm: "الارتفاع", sashes: "الدرف", quantity: "الكمية",
  color: "اللون", glass_product_id: "الزجاج", size: "المقاس", recalculated: "إعادة حساب (عدد الفتحات)", sales_order: "طلبية المبيعات",
}
const ACTION_LABELS: Record<string, string> = { create: "إضافة", update: "تعديل", delete: "حذف", status: "تغيير الحالة", close: "إغلاق", cancel: "إلغاء" }
const ENTITY_LABELS: Record<string, string> = { project: "المشروع", opening: "فتحة", file: "مرفق", quote: "عرض سعر", work_order: "أمر تصنيع", contract: "عقد", installation: "زيارة تركيب", ticket: "بلاغ صيانة" }
const QUOTE_STATUS_LABELS: Record<string, string> = { draft: "مسودة", sent: "مُرسل", approved: "معتمد", rejected: "مرفوض", converted: "محوَّل لطلبية", superseded: "مستبدل" }

const emptyHeader = (): HeaderForm => ({ code: "", name: "", customer_account_id: "", site_address: "", contact_name: "", contact_phone: "", responsible: "", status: "lead", start_date: "", due_date: "", notes: "", reason: "" })
const toHeader = (project: any): HeaderForm => ({
  id: Number(project.id), code: str(project.code), name: str(project.name), customer_account_id: str(project.customer_account_id), site_address: str(project.site_address),
  contact_name: str(project.contact_name), contact_phone: str(project.contact_phone), responsible: str(project.responsible), status: str(project.status) || "lead",
  start_date: dateOnly(project.start_date), due_date: dateOnly(project.due_date), notes: str(project.notes), reason: "",
})
const headerKey = (form: HeaderForm) => JSON.stringify({ ...form, reason: "" })
const emptyOpening = (openings: any[], systems: any[]): OpeningForm => {
  const used = new Set(openings.map((row) => str(row.ref_code).toUpperCase()))
  let index = openings.length + 1
  while (used.has(`W${index}`)) index++
  const last = openings[openings.length - 1]
  const system = last ? systems.find((row) => Number(row.id) === Number(last.system_id)) : systems.find((row) => row.is_active !== false)
  return { ref_code: `W${index}`, location: last ? str(last.location) : "", system_id: system ? str(system.id) : "", width_mm: "", height_mm: "", sashes: system ? str(system.default_sashes) : "1", quantity: "1", color: last ? str(last.color) : "", glass_product_id: "", glass_label: "", notes: "", reason: "" }
}
const toOpening = (row: any): OpeningForm => ({
  id: Number(row.id), ref_code: str(row.ref_code), location: str(row.location), system_id: str(row.system_id), width_mm: str(Number(row.width_mm)), height_mm: str(Number(row.height_mm)),
  sashes: str(row.sashes), quantity: str(row.quantity), color: str(row.color), glass_product_id: str(row.glass_product_id),
  glass_label: row.glass_product_id ? `${str(row.glass_code)} - ${str(row.glass_name)}` : "", notes: str(row.notes), reason: "",
})

function Field({ label, children, wide, hint }: { label: string; children: React.ReactNode; wide?: boolean; hint?: string }) {
  return (
    <div className={`grid min-w-0 gap-1 ${wide ? "sm:col-span-2" : ""}`}>
      <Label className="text-xs font-semibold text-muted-foreground">{label}</Label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  )
}

export default function AluProjects() {
  const can = useTransactionPermission()
  const canCreateQuote = can("alu_quote", "create", true)
  const canCreate = can("alu_project", "create", true), canUpdate = can("alu_project", "update", true), canDelete = can("alu_project", "delete", true)
  const [rows, setRows] = useState<any[]>([])
  const [systems, setSystems] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [notice, setNotice] = useState("")

  const [project, setProject] = useState<any>(null) // آخر نسخة محفوظة (فتحات/مرفقات/سجل)
  const [header, setHeader] = useState<HeaderForm | null>(null)
  const [tab, setTab] = useState<Tab>("info")
  const [formError, setFormError] = useState("")
  const [saving, setSaving] = useState(false)
  const [pendingClose, setPendingClose] = useState<null | (() => void)>(null)
  const [pendingDelete, setPendingDelete] = useState(false)
  const initialRef = useRef("")

  const [opening, setOpening] = useState<OpeningForm | null>(null)
  const [openingError, setOpeningError] = useState("")
  const [openingSaving, setOpeningSaving] = useState(false)
  const [deleteOpening, setDeleteOpening] = useState<{ id: number; ref: string; reason: string } | null>(null)
  const [glassPicker, setGlassPicker] = useState(false)

  const [estimate, setEstimate] = useState<any>(null)
  const [estimating, setEstimating] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [fileNote, setFileNote] = useState("")
  const fileInputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [list, meta] = await Promise.all([
        fetch("/api/aluminium/projects", { cache: "no-store" }),
        fetch("/api/aluminium/projects?meta=1", { cache: "no-store" }),
      ])
      if (!list.ok) throw new Error(await errorText(list, tr("تعذر التحميل")))
      setRows((await list.json()).projects || [])
      if (meta.ok) setSystems((await meta.json()).systems || [])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر التحميل"))
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 3000); return () => clearTimeout(timer) }, [notice])

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: rows.length }
    for (const row of rows) map[row.status] = (map[row.status] || 0) + 1
    return map
  }, [rows])
  const filtered = useMemo(() => {
    const term = normalizeArabicSearch(search).trim()
    return rows.filter((row) => (statusFilter === "all" || row.status === statusFilter)
      && (!term || [row.code, row.name, row.customer_name, row.customer_code, row.site_address, row.responsible].some((value) => normalizeArabicSearch(str(value)).includes(term))))
  }, [rows, search, statusFilter])
  const kpis = useMemo(() => {
    const live = rows.filter((row) => !["completed", "cancelled"].includes(str(row.status)))
    return {
      active: live.length,
      production: rows.filter((row) => row.status === "production").length,
      area: live.reduce((sum, row) => sum + Number(row.area_m2 || 0), 0),
      late: rows.filter(isLate).length,
    }
  }, [rows])
  const listTotals = useMemo(() => ({
    openings: filtered.reduce((sum, row) => sum + Number(row.openings_count || 0), 0),
    area: filtered.reduce((sum, row) => sum + Number(row.area_m2 || 0), 0),
  }), [filtered])

  const dirty = header !== null && headerKey(header) !== initialRef.current
  const openingDirty = opening !== null
  useNavigationGuard(() => dirty || openingDirty, (continueNavigation) => { setPendingClose(() => () => { closeNow(); continueNavigation() }) })
  const readOnly = header ? (header.id ? !canUpdate : !canCreate) : true
  const savedStatus = str(project?.status)
  const locked = (ALU_LOCKED_STATUSES as readonly string[]).includes(savedStatus)
  const cancelled = savedStatus === "cancelled"
  const currentIndex = header?.id ? filtered.findIndex((row) => Number(row.id) === header.id) : -1

  const closeNow = () => { setHeader(null); setProject(null); setOpening(null); setEstimate(null); setDeleteOpening(null) }
  const applyProject = (data: any, keepTab = true) => {
    const next = toHeader(data)
    initialRef.current = headerKey(next)
    setProject(data); setHeader(next); setFormError(""); setPendingDelete(false); setEstimate(null)
    if (!keepTab) setTab("info")
  }
  const openProject = async (row?: any) => {
    setOpening(null); setDeleteOpening(null); setPendingClose(null)
    if (!row) {
      const value = emptyHeader()
      const response = await fetch("/api/aluminium/projects?next-code=1", { cache: "no-store" }).catch(() => null)
      if (response?.ok) value.code = str((await response.json()).code)
      initialRef.current = headerKey(value)
      setProject(null); setHeader(value); setTab("info"); setFormError(""); setEstimate(null)
      return
    }
    try {
      const response = await fetch(`/api/aluminium/projects?id=${row.id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر التحميل")))
      applyProject(await response.json(), false)
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) }
  }
  const guarded = (action: () => void) => { if (dirty || openingDirty) setPendingClose(() => action); else action() }
  const navigate = (where: "first" | "previous" | "next" | "last") => {
    if (!filtered.length) return
    let index = where === "first" ? 0 : where === "last" ? filtered.length - 1 : currentIndex
    if (where === "previous") index = currentIndex < 0 ? filtered.length - 1 : currentIndex - 1
    if (where === "next") { if (currentIndex < 0) return; index = currentIndex + 1 }
    const target = filtered[index]
    if (target) guarded(() => void openProject(target))
  }
  const setH = (patch: Partial<HeaderForm>) => setHeader((current) => current && { ...current, ...patch })

  const saveHeader = async () => {
    if (!header || saving) return
    const problems: string[] = []
    if (!header.code.trim()) problems.push(tr("رقم المشروع مطلوب"))
    if (!header.name.trim()) problems.push(tr("اسم المشروع مطلوب"))
    if (!header.customer_account_id) problems.push(tr("اختر العميل"))
    if (header.start_date && header.due_date && header.due_date < header.start_date) problems.push(tr("تاريخ التسليم قبل تاريخ البدء"))
    if (problems.length) { setTab("info"); setFormError(problems.join("\n")); return }
    setSaving(true); setFormError("")
    try {
      const response = await fetch("/api/aluminium/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(header) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ المشروع")))
      const data = await response.json()
      const isNew = !header.id
      applyProject(data.project)
      setNotice(isNew ? tr("تم حفظ المشروع وإنشاء مركز التكلفة «{0}»", str(data.project.cost_center_name)) : tr("تم حفظ المشروع"))
      if (isNew) setTab("openings")
      void load()
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : tr("تعذر حفظ المشروع"))
    } finally { setSaving(false) }
  }
  const deleteProject = async () => {
    if (!header?.id) return
    setPendingDelete(false)
    try {
      const response = await fetch(`/api/aluminium/projects?id=${header.id}`, { method: "DELETE" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حذف المشروع")))
      closeNow(); setNotice(tr("تم حذف المشروع")); void load()
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر حذف المشروع")) }
  }
  const removeRow = async (row: any) => {
    if (!(await confirmYesNo(tr("هل أنت متأكد من حذف {0}؟", `${row.code} - ${row.name}`)))) return
    const response = await fetch(`/api/aluminium/projects?id=${row.id}`, { method: "DELETE" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر حذف المشروع"))); return }
    setNotice(tr("تم حذف المشروع")); void load()
  }

  // ── الفتحات ──
  const setO = (patch: Partial<OpeningForm>) => setOpening((current) => current && { ...current, ...patch })
  const startOpening = (row?: any) => { setOpeningError(""); setDeleteOpening(null); setOpening(row ? toOpening(row) : emptyOpening(project?.openings || [], systems)) }
  const saveOpening = async (addAnother = false) => {
    if (!opening || !project || openingSaving) return
    const problems: string[] = []
    if (!opening.ref_code.trim()) problems.push(tr("رمز الفتحة مطلوب (مثل W1)"))
    if (!opening.system_id) problems.push(tr("اختر نظام الفتحة"))
    if (!(Number(opening.width_mm) > 0) || !(Number(opening.height_mm) > 0)) problems.push(tr("أدخل عرض وارتفاع الفتحة بالمليمتر"))
    if (!(Number(opening.quantity) >= 1)) problems.push(tr("الكمية بين 1 و10000"))
    if (locked && !opening.reason.trim()) problems.push(tr("المشروع معتمد — اكتب سبب التعديل"))
    if (problems.length) { setOpeningError(problems.join("\n")); return }
    setOpeningSaving(true); setOpeningError("")
    try {
      const response = await fetch("/api/aluminium/projects/openings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...opening, project_id: project.id }) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ الفتحة")))
      const data = await response.json()
      applyProject(data.project)
      setNotice(tr("تم حفظ الفتحة {0}", opening.ref_code))
      setOpening(addAnother ? { ...emptyOpening(data.project.openings, systems), system_id: opening.system_id, sashes: opening.sashes, location: opening.location, color: opening.color } : null)
      void load()
    } catch (reason) {
      setOpeningError(reason instanceof Error ? reason.message : tr("تعذر حفظ الفتحة"))
    } finally { setOpeningSaving(false) }
  }
  const confirmDeleteOpening = async () => {
    if (!deleteOpening || !project) return
    if (locked && !deleteOpening.reason.trim()) { setOpeningError(tr("المشروع معتمد — اكتب سبب الحذف")); return }
    try {
      const response = await fetch(`/api/aluminium/projects/openings?project_id=${project.id}&id=${deleteOpening.id}&reason=${encodeURIComponent(deleteOpening.reason)}`, { method: "DELETE" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حذف الفتحة")))
      applyProject((await response.json()).project)
      setDeleteOpening(null); setOpeningError(""); setNotice(tr("تم حذف الفتحة")); void load()
    } catch (reason) { setOpeningError(reason instanceof Error ? reason.message : tr("تعذر حذف الفتحة")) }
  }

  // ── التقدير والمرفقات ──
  const [quoting, setQuoting] = useState(false)
  /** عرض سعر جديد من فتحات المشروع ثم فتحه في شاشة العروض */
  const createQuote = async () => {
    if (!project?.id || quoting) return
    setQuoting(true); setFormError("")
    try {
      const response = await fetch("/api/aluminium/quotes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: project.id }) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ عرض السعر")))
      const data = await response.json()
      sessionStorage.setItem(ALU_OPEN_QUOTE_KEY, String(data.id))
      window.dispatchEvent(new CustomEvent("OPEN_SECTION", { detail: { section: "alu-quotes" } }))
      window.dispatchEvent(new Event("alu-open-quote"))
      void reloadProject(); void load()
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر حفظ عرض السعر")) } finally { setQuoting(false) }
  }
  const runEstimate = async () => {
    if (!project) return
    setEstimating(true)
    try {
      const response = await fetch(`/api/aluminium/projects/estimate?id=${project.id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حساب تقدير المشروع")))
      setEstimate(await response.json())
    } catch (reason) { setEstimate({ failed: reason instanceof Error ? reason.message : tr("تعذر حساب تقدير المشروع") }) } finally { setEstimating(false) }
  }
  useEffect(() => { if (tab === "estimate" && project?.id && !estimate && !estimating) void runEstimate() }, [tab, project?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const reloadProject = async () => {
    if (!project?.id) return
    const response = await fetch(`/api/aluminium/projects?id=${project.id}`, { cache: "no-store" })
    if (response.ok) { const data = await response.json(); setProject(data) }
  }
  const upload = async (files: FileList | null) => {
    if (!files?.length || !project) return
    const list = Array.from(files)
    const tooBig = list.find((file) => file.size > ALU_PROJECT_MAX_FILE_BYTES)
    if (tooBig) { setFormError(tr("حجم الملف «{0}» أكبر من 10 ميغابايت", tooBig.name)); return }
    setUploading(true); setFormError("")
    try {
      const body = new FormData()
      body.set("project_id", String(project.id)); body.set("note", fileNote)
      for (const file of list) body.append("files", file)
      const response = await fetch("/api/aluminium/projects/files", { method: "POST", body })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر رفع الملف")))
      setFileNote(""); setNotice(tr("تم رفع الملفات")); await reloadProject()
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر رفع الملف")) } finally {
      setUploading(false); if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }
  const removeFile = async (file: any) => {
    if (!project) return
    const response = await fetch(`/api/aluminium/projects/files?project_id=${project.id}&id=${file.id}`, { method: "DELETE" })
    if (!response.ok) { setFormError(await errorText(response, tr("تعذر حذف الملف"))); return }
    await reloadProject()
  }

  const systemName = (id: unknown) => { const system = systems.find((row) => Number(row.id) === Number(id)); return system ? `${system.code} - ${system.name}` : str(id) }
  const formatChange = (field: string, value: unknown) => {
    if (value === null || value === undefined || value === "") return "—"
    if (field === "system_id") return systemName(value)
    if (field === "status") { const item = ALU_PROJECT_STATUSES.find((status) => status.value === value); return item ? tr(item.label) : tr(QUOTE_STATUS_LABELS[String(value)] || String(value)) }
    return String(value)
  }
  const openingTotals = useMemo(() => {
    const list = project?.openings || []
    return { count: list.length, units: list.reduce((sum: number, row: any) => sum + Number(row.quantity || 0), 0), area: list.reduce((sum: number, row: any) => sum + Number(row.width_mm) * Number(row.height_mm) * Number(row.quantity) / 1e6, 0) }
  }, [project])
  const selectClass = "h-9 w-full rounded-lg border bg-background px-2 text-sm disabled:opacity-60"
  const tabs: { key: Tab; label: string; icon: typeof Layers; count?: number }[] = [
    { key: "info", label: tr("بيانات المشروع"), icon: FolderKanban },
    { key: "openings", label: tr("الفتحات والقياسات"), icon: Ruler, count: project?.openings?.length },
    { key: "estimate", label: tr("التقدير وقائمة المواد"), icon: Calculator },
    { key: "files", label: tr("المرفقات"), icon: Paperclip, count: project?.files?.length },
    { key: "history", label: tr("سجل التعديلات"), icon: History, count: project?.revisions?.length },
  ]

  return (
    <AluPage>
      <AluNotice text={notice} />
      <VoucherListHero title={tr("مشاريع الألمنيوم")} category={tr("الألمنيوم")} icon={FolderKanban} addLabel={tr("مشروع جديد")}
        subtitle={tr("مشاريع العملاء: الموقع والحالة والفتحات بالقياسات، تقدير المواد والتكلفة من معادلات الأنظمة، ومركز تكلفة لكل مشروع")}
        onNew={canCreate ? () => void openProject() : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />

      <AluKpis items={[
        { label: tr("مشاريع نشطة"), value: kpis.active, icon: FolderKanban, tone: "primary" },
        { label: tr("قيد التصنيع"), value: kpis.production, icon: Factory, tone: "amber" },
        { label: tr("مساحة الفتحات م²"), value: num(kpis.area, 1), icon: Square, tone: "teal" },
        { label: tr("متأخرة عن التسليم"), value: kpis.late, icon: CalendarClock, tone: kpis.late ? "rose" : "emerald" },
      ]} />

      <AluFilterBar search={search} onSearch={setSearch} placeholder={tr("بحث بالرقم أو الاسم أو العميل...")}>
        <AluSegments value={statusFilter} onChange={setStatusFilter}
          options={[{ value: "all", label: "الكل" }, ...ALU_PROJECT_STATUSES].filter((item) => item.value === "all" || counts[item.value]).map((item) => ({ value: item.value, label: tr(item.label), count: counts[item.value] || 0 }))} />
      </AluFilterBar>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}

      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {loading && !rows.length ? (
          <div className="grid h-40 place-items-center text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : !filtered.length ? (
          <AluEmpty icon={FolderKanban} text={rows.length ? tr("لا توجد نتائج") : tr("لا توجد مشاريع بعد")}
            action={!rows.length && canCreate ? <Button size="sm" onClick={() => void openProject()} className="rounded-lg"><Plus className="me-1 h-4 w-4" />{tr("مشروع جديد")}</Button> : undefined} />
        ) : (
          <AluTable className="max-h-full"
            footer={<><span>{tr("{0} من {1} مشروع", filtered.length, rows.length)}</span><span>{tr("الإجمالي")}: <b>{num(listTotals.openings, 0)}</b> {tr("فتحة")} · <b>{num(listTotals.area)}</b> {tr("م²")}</span></>}>
            <table>
              <thead>
                <tr>
                  {[tr("الرقم"), tr("المشروع"), tr("العميل"), tr("الحالة"), tr("الفتحات"), tr("القطع"), tr("المساحة م²"), tr("التسليم"), tr("المسؤول")].map((label) => (
                    <th key={label}>{label}</th>
                  ))}
                  <th className="w-24" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.id} className="group cursor-pointer" onDoubleClick={() => void openProject(row)}>
                    <td className="whitespace-nowrap"><span className="alu-code">{row.code}</span></td>
                    <td><span className="font-semibold">{row.name}</span>{row.site_address && <span className="block text-xs text-muted-foreground">{row.site_address}</span>}</td>
                    <td className="whitespace-nowrap">{row.customer_name || "—"}</td>
                    <td><StatusPill status={row.status} /></td>
                    <td className="tabular-nums">{row.openings_count}</td>
                    <td className="tabular-nums">{row.units_count}</td>
                    <td className="tabular-nums">{num(row.area_m2)}</td>
                    <td className={`whitespace-nowrap tabular-nums ${isLate(row) ? "font-bold text-orange-700 dark:text-orange-300" : ""}`} title={isLate(row) ? tr("متأخر عن التسليم") : undefined}>{dateOnly(row.due_date) || "—"}</td>
                    <td className="whitespace-nowrap">{row.responsible || "—"}</td>
                    <td className="alu-cell-actions">
                      <div className="flex justify-end gap-1 opacity-60 transition group-hover:opacity-100">
                        <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg" onClick={() => void openProject(row)} title={tr("تعديل")}><Edit className="h-4 w-4" /></Button>
                        {canDelete && <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg text-rose-600" onClick={() => void removeRow(row)} title={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AluTable>
        )}
      </div>

      <Dialog open={header !== null} onOpenChange={(open) => { if (!open) guarded(closeNow) }}>
        <DialogContent className={ALU_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <UniversalToolbar
            currentRecord={currentIndex >= 0 ? currentIndex + 1 : filtered.length + 1}
            totalRecords={filtered.length}
            isNewRecord={!header?.id}
            onNew={canCreate ? () => guarded(() => void openProject()) : undefined}
            onSave={() => void saveHeader()}
            onDelete={() => { setPendingClose(null); setPendingDelete(true) }}
            onFirst={() => navigate("first")} onPrevious={() => navigate("previous")} onNext={() => navigate("next")} onLast={() => navigate("last")}
            isSaving={saving}
            canSave={!saving && !readOnly}
            canDelete={Boolean(header?.id) && canDelete}
            isFirstRecord={currentIndex === 0}
            isLastRecord={currentIndex < 0 || currentIndex === filtered.length - 1}
          />
          <div className="alu-dialog-body flex min-h-0 flex-1 flex-col gap-3 p-3 pt-3 sm:px-4 sm:pb-4">
            <DialogTitle asChild>
              <div>
                <AluDialogHead icon={FolderKanban}
                  title={header?.id ? (project?.name || header.name) : tr("مشروع جديد")}
                  code={header?.id ? header.code : undefined}
                  badges={project ? <StatusPill status={project.status} /> : undefined}
                  meta={[project?.customer_name, project?.cost_center_name ? `${tr("مركز التكلفة")}: ${project.cost_center_name}` : ""].filter(Boolean).join(" · ") || undefined} />
              </div>
            </DialogTitle>
            {project && (
              <div className="rounded-xl border bg-card px-2 py-2.5 sm:px-4">
                <AluSteps steps={PROJECT_STEPS.map((status) => ({ value: status.value, label: tr(status.label) }))} current={savedStatus} muted={["on_hold", "cancelled"].includes(savedStatus)} />
                {["on_hold", "cancelled"].includes(savedStatus) && <p className="mt-1 text-center text-xs font-semibold text-muted-foreground">{tr("المشروع {0}", tr(ALU_PROJECT_STATUSES.find((status) => status.value === savedStatus)?.label || ""))}</p>}
              </div>
            )}
            <FormErrorMessages error={formError} />
            {pendingDelete && (
              <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100">
                <span>{tr("حذف المشروع {0} مع فتحاته ومرفقاته وسجله؟ (يُرفض إن استُخدم مركز تكلفته في أي حركة)", `${header?.code} - ${header?.name}`)}</span>
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setPendingDelete(false)}>{tr("رجوع")}</Button>
                  <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => void deleteProject()}>{tr("حذف")}</Button>
                </span>
              </div>
            )}
            {pendingClose && (
              <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                <span>{tr("توجد تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟")}</span>
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setPendingClose(null)}>{tr("رجوع")}</Button>
                  <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => { const action = pendingClose; setPendingClose(null); setOpening(null); action() }}>{tr("متابعة دون حفظ")}</Button>
                </span>
              </div>
            )}

            <AluTabs value={tab} onChange={setTab}
              tabs={tabs.map((item) => ({ ...item, disabled: item.key !== "info" && !project?.id, title: item.key !== "info" && !project?.id ? tr("احفظ المشروع أولاً") : undefined }))} />

            {header && (
              <div className="min-h-0 flex-1 overflow-y-auto px-0.5 pt-1">
                {tab === "info" && (
                  <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_300px]">
                    <div className="space-y-3">
                      <AluSection title={tr("بيانات أساسية")}>
                        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
                          <Field label={tr("رقم المشروع *")}><Input dir="ltr" value={header.code} disabled={readOnly} onChange={(event) => setH({ code: event.target.value })} className="h-9 rounded-lg font-mono" /></Field>
                          <Field label={tr("اسم المشروع *")} wide><Input value={header.name} disabled={readOnly} onChange={(event) => setH({ name: event.target.value })} className="h-9 rounded-lg" /></Field>
                          <Field label={tr("الحالة")}>
                            <select className={selectClass} value={header.status} disabled={readOnly} onChange={(event) => setH({ status: event.target.value })}>
                              {ALU_PROJECT_STATUSES.map((status) => <option key={status.value} value={status.value}>{tr(status.label)}</option>)}
                            </select>
                          </Field>
                          <div className="sm:col-span-2">
                            <AutoCompleteAccount label={tr("العميل *")} value={header.customer_account_id} valueMode="id" disabled={readOnly}
                              onValueChange={(value: string) => setH({ customer_account_id: str(value) })} leafOnly showCostCenterButton={false} showCostCenterDialog={false}
                              requiredTypeValues={[2, 3, 5]} searchAllowedTypeValues={[2, 3, 5]} />
                          </div>
                          <Field label={tr("المسؤول / المهندس")}><Input value={header.responsible} disabled={readOnly} onChange={(event) => setH({ responsible: event.target.value })} className="h-9 rounded-lg" /></Field>
                        </div>
                      </AluSection>
                      <AluSection title={tr("الموقع والتواصل")}>
                        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
                          <Field label={tr("موقع المشروع / العنوان")} wide><Input value={header.site_address} disabled={readOnly} onChange={(event) => setH({ site_address: event.target.value })} className="h-9 rounded-lg" /></Field>
                          <Field label={tr("جهة الاتصال")}><Input value={header.contact_name} disabled={readOnly} onChange={(event) => setH({ contact_name: event.target.value })} className="h-9 rounded-lg" /></Field>
                          <Field label={tr("الهاتف")}><Input dir="ltr" value={header.contact_phone} disabled={readOnly} onChange={(event) => setH({ contact_phone: event.target.value })} className="h-9 rounded-lg" /></Field>
                        </div>
                      </AluSection>
                      <AluSection title={tr("المواعيد والملاحظات")}>
                        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
                          <Field label={tr("تاريخ البدء")}><Input type="date" value={header.start_date} disabled={readOnly} onChange={(event) => setH({ start_date: event.target.value })} className="h-9 rounded-lg" /></Field>
                          <Field label={tr("تاريخ التسليم")}><Input type="date" value={header.due_date} disabled={readOnly} onChange={(event) => setH({ due_date: event.target.value })} className="h-9 rounded-lg" /></Field>
                          <Field label={tr("ملاحظات")} wide><Textarea rows={3} value={header.notes} disabled={readOnly} onChange={(event) => setH({ notes: event.target.value })} className="rounded-lg" /></Field>
                          {header.id && dirty && (
                            <Field label={tr("سبب التعديل (يُسجَّل في سجل التعديلات)")} wide><Input value={header.reason} disabled={readOnly} onChange={(event) => setH({ reason: event.target.value })} className="h-9 rounded-lg" /></Field>
                          )}
                        </div>
                      </AluSection>
                      {!header.id && <p className="flex items-start gap-2 rounded-lg bg-primary/10 px-3 py-2 text-xs text-foreground"><FolderKanban className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{tr("عند الحفظ يُنشأ مركز تكلفة باسم المشروع تحت «مشاريع الألمنيوم» لتتبع إيراداته ومصاريفه، ثم تُضاف الفتحات")}</p>}
                    </div>
                    {project && (
                      <div className="space-y-3">
                        <AluSection title={tr("ملخص المشروع")}>
                          <AluKv label={tr("الفتحات")}>{openingTotals.count}</AluKv>
                          <AluKv label={tr("القطع")}>{num(openingTotals.units, 0)}</AluKv>
                          <AluKv label={tr("المساحة م²")}>{num(openingTotals.area, 3)}</AluKv>
                          <AluKv label={tr("المرفقات")}>{project.files?.length || 0}</AluKv>
                          {project.cost_center_name && <AluKv label={tr("مركز التكلفة")}>{project.cost_center_name}</AluKv>}
                        </AluSection>
                        <AluSection title={tr("المواعيد")}>
                          <AluKv label={tr("تاريخ البدء")}>{dateOnly(project.start_date) || "—"}</AluKv>
                          <AluKv label={tr("تاريخ التسليم")}><span className={isLate(project) ? "text-orange-700 dark:text-orange-300" : ""}>{dateOnly(project.due_date) || "—"}</span></AluKv>
                          {isLate(project) && <p className="mt-1 rounded-lg bg-orange-50 px-2 py-1 text-xs font-semibold text-orange-800 dark:bg-orange-950/40 dark:text-orange-200">{tr("متأخر عن التسليم")}</p>}
                        </AluSection>
                      </div>
                    )}
                  </div>
                )}

                {tab === "openings" && project && (
                  <div className="space-y-3">
                    {locked && <p className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><AlertTriangle className="h-4 w-4" />{tr("المشروع بحالة «{0}» — أي تعديل أو حذف لفتحة يتطلب سبباً ويُسجَّل في سجل التعديلات", tr(ALU_PROJECT_STATUSES.find((status) => status.value === savedStatus)?.label || ""))}</p>}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-2 text-xs">
                        <span className="rounded-lg border bg-muted/30 px-3 py-1.5">{tr("الفتحات")}: <b className="tabular-nums">{openingTotals.count}</b></span>
                        <span className="rounded-lg border bg-muted/30 px-3 py-1.5">{tr("القطع")}: <b className="tabular-nums">{openingTotals.units}</b></span>
                        <span className="rounded-lg border bg-muted/30 px-3 py-1.5">{tr("المساحة م²")}: <b className="tabular-nums">{num(openingTotals.area, 3)}</b></span>
                      </div>
                      {canUpdate && !cancelled && !opening && <Button size="sm" className="rounded-lg" onClick={() => startOpening()} disabled={!systems.length}><Plus className="me-1 h-4 w-4" />{tr("إضافة فتحة")}</Button>}
                    </div>
                    {!systems.length && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">{tr("لا توجد أنظمة ألمنيوم معرّفة — عرّفها من «أنظمة الألمنيوم» أولاً")}</p>}

                    {opening && (
                      <div className="rounded-xl border-2 border-primary/40 bg-card p-3" onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void saveOpening() } }}>
                        <h4 className="mb-2 flex items-center gap-2 text-sm font-bold"><Ruler className="h-4 w-4 text-primary" />{opening.id ? tr("تعديل الفتحة {0}", opening.ref_code) : tr("فتحة جديدة")}</h4>
                        <FormErrorMessages error={openingError} />
                        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4 xl:grid-cols-8">
                          <Field label={tr("الرمز *")}><Input dir="ltr" value={opening.ref_code} onChange={(event) => setO({ ref_code: event.target.value })} className="h-9 rounded-lg font-mono" /></Field>
                          <Field label={tr("المكان")}><Input value={opening.location} placeholder={tr("مثل: غرفة النوم")} onChange={(event) => setO({ location: event.target.value })} className="h-9 rounded-lg" /></Field>
                          <div className="col-span-2">
                            <Field label={tr("النظام *")}>
                              <select className={selectClass} value={opening.system_id} onChange={(event) => { const system = systems.find((row) => str(row.id) === event.target.value); setO({ system_id: event.target.value, sashes: system ? str(system.default_sashes) : opening.sashes }) }}>
                                <option value="">{tr("اختر...")}</option>
                                {systems.filter((row) => row.is_active !== false || str(row.id) === opening.system_id).map((row) => <option key={row.id} value={str(row.id)}>{row.code} - {row.name}</option>)}
                              </select>
                            </Field>
                          </div>
                          <Field label={tr("العرض (مم) *")}><Input type="number" dir="ltr" min={1} value={opening.width_mm} onChange={(event) => setO({ width_mm: event.target.value })} className="h-9 rounded-lg font-mono" /></Field>
                          <Field label={tr("الارتفاع (مم) *")}><Input type="number" dir="ltr" min={1} value={opening.height_mm} onChange={(event) => setO({ height_mm: event.target.value })} className="h-9 rounded-lg font-mono" /></Field>
                          <Field label={tr("الدرف")}><Input type="number" dir="ltr" min={1} value={opening.sashes} onChange={(event) => setO({ sashes: event.target.value })} className="h-9 rounded-lg font-mono" /></Field>
                          <Field label={tr("الكمية *")}><Input type="number" dir="ltr" min={1} value={opening.quantity} onChange={(event) => setO({ quantity: event.target.value })} className="h-9 rounded-lg font-mono" /></Field>
                          <Field label={tr("اللون")}><Input value={opening.color} placeholder={tr("مثل: أبيض، خشبي")} onChange={(event) => setO({ color: event.target.value })} className="h-9 rounded-lg" /></Field>
                          <div className="col-span-2">
                            <Field label={tr("الزجاج (اختياري — بدل زجاج النظام)")}>
                              <div className="flex gap-1">
                                <button type="button" onClick={() => setGlassPicker(true)} className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-lg border bg-background px-2 text-start text-sm">
                                  <PackageSearch className="h-3.5 w-3.5 shrink-0 opacity-60" /><span className="truncate">{opening.glass_label || tr("زجاج النظام")}</span>
                                </button>
                                {opening.glass_product_id && <Button type="button" size="icon" variant="ghost" className="h-9 w-9" onClick={() => setO({ glass_product_id: "", glass_label: "" })} title={tr("مسح")}><X className="h-4 w-4" /></Button>}
                              </div>
                            </Field>
                          </div>
                          <div className="col-span-2 md:col-span-4 xl:col-span-3"><Field label={tr("ملاحظات")}><Input value={opening.notes} onChange={(event) => setO({ notes: event.target.value })} className="h-9 rounded-lg" /></Field></div>
                          {locked && <div className="col-span-2 md:col-span-4 xl:col-span-3"><Field label={tr("سبب التعديل *")}><Input value={opening.reason} onChange={(event) => setO({ reason: event.target.value })} className="h-9 rounded-lg border-amber-400" /></Field></div>}
                        </div>
                        <div className="mt-3 flex flex-wrap justify-end gap-2">
                          <Button type="button" variant="outline" size="sm" onClick={() => { setOpening(null); setOpeningError("") }}>{tr("إلغاء")}</Button>
                          {!opening.id && <Button type="button" variant="outline" size="sm" disabled={openingSaving} onClick={() => void saveOpening(true)}><Plus className="me-1 h-4 w-4" />{tr("حفظ وإضافة أخرى")}</Button>}
                          <Button type="button" size="sm" disabled={openingSaving} onClick={() => void saveOpening()}>{openingSaving ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Save className="me-1 h-4 w-4" />}{tr("حفظ الفتحة")}</Button>
                        </div>
                      </div>
                    )}
                    {deleteOpening && (
                      <div role="alertdialog" className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100">
                        <span>{tr("حذف الفتحة {0}؟", deleteOpening.ref)}</span>
                        {locked && <Input value={deleteOpening.reason} onChange={(event) => setDeleteOpening({ ...deleteOpening, reason: event.target.value })} placeholder={tr("سبب الحذف *")} className="h-8 max-w-xs rounded-lg bg-background" />}
                        <span className="ms-auto flex gap-2">
                          <Button size="sm" variant="outline" onClick={() => { setDeleteOpening(null); setOpeningError("") }}>{tr("رجوع")}</Button>
                          <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => void confirmDeleteOpening()}>{tr("حذف")}</Button>
                        </span>
                      </div>
                    )}
                    {!opening && openingError && <FormErrorMessages error={openingError} />}

                    {project.openings.length ? (
                      <AluTable>
                        <table className="min-w-[900px]">
                          <thead>
                            <tr>{[tr("الرمز"), tr("المكان"), tr("النظام"), tr("العرض × الارتفاع (مم)"), tr("الدرف"), tr("الكمية"), tr("المساحة م²"), tr("اللون"), tr("الزجاج"), tr("المراجعة"), ""].map((label, index) => <th key={index} className="whitespace-nowrap px-3 py-2 text-start text-xs font-bold text-muted-foreground">{label}</th>)}</tr>
                          </thead>
                          <tbody className="divide-y">
                            {project.openings.map((row: any) => (
                              <tr key={row.id} className={opening?.id === row.id ? "is-selected" : ""} onDoubleClick={() => canUpdate && !cancelled && startOpening(row)}>
                                <td><span className="alu-code">{row.ref_code}</span></td>
                                <td className="px-3 py-2">{row.location || "—"}</td>
                                <td className="whitespace-nowrap px-3 py-2">{row.system_code} - {row.system_name}</td>
                                <td className="px-3 py-2 font-mono" dir="ltr">{num(row.width_mm, 1)} × {num(row.height_mm, 1)}</td>
                                <td className="px-3 py-2 tabular-nums">{row.sashes}</td>
                                <td className="px-3 py-2 tabular-nums">{row.quantity}</td>
                                <td className="px-3 py-2 tabular-nums">{num(Number(row.width_mm) * Number(row.height_mm) * Number(row.quantity) / 1e6, 3)}</td>
                                <td className="px-3 py-2">{row.color || "—"}</td>
                                <td className="px-3 py-2 text-xs">{row.glass_name || tr("زجاج النظام")}</td>
                                <td className="px-3 py-2 text-xs tabular-nums">r{row.revision}</td>
                                <td className="alu-cell-actions">
                                  {canUpdate && !cancelled && (
                                    <div className="flex justify-end gap-1">
                                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => startOpening(row)} title={tr("تعديل")}><Edit className="h-4 w-4" /></Button>
                                      <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" onClick={() => { setOpening(null); setOpeningError(""); setDeleteOpening({ id: Number(row.id), ref: row.ref_code, reason: "" }) }} title={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </AluTable>
                    ) : !opening && <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{tr("لا توجد فتحات — أضف فتحات المشروع بالقياسات")}</p>}
                  </div>
                )}

                {tab === "estimate" && project && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">{tr("محسوب من معادلات أنظمة الفتحات وآخر سعر شراء لكل صنف — للمراجعة قبل التسعير وطلب المواد")}</p>
                      <span className="flex gap-2">
                      {canCreateQuote && !cancelled && <Button size="sm" className="rounded-lg" onClick={() => void createQuote()} disabled={quoting || !project.openings.length}>{quoting ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <FileSignature className="me-1 h-4 w-4" />}{tr("إنشاء عرض سعر")}</Button>}
                      <Button size="sm" variant="outline" className="rounded-lg" onClick={() => void runEstimate()} disabled={estimating}>{estimating ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <RefreshCw className="me-1 h-4 w-4" />}{tr("إعادة الحساب")}</Button>
                      </span>
                    </div>
                    {estimating && !estimate && <div className="grid h-32 place-items-center text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin" /></div>}
                    {estimate?.failed && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{estimate.failed}</p>}
                    {estimate && !estimate.failed && (
                      <>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
                          {[
                            [tr("المساحة م²"), num(estimate.totals.area_m2, 3)], [tr("الوزن كغم"), num(estimate.totals.weight_kg, 3)], [tr("المواد"), num(estimate.totals.materials)],
                            [tr("تصنيع + عمالة + تركيب"), num(Number(estimate.totals.manufacturing) + Number(estimate.totals.labor) + Number(estimate.totals.installation))],
                            [tr("إجمالي التكلفة"), num(estimate.totals.total_cost)], [tr("السعر المقترح"), num(estimate.totals.suggested_price)],
                            [tr("سعر م² المقترح"), estimate.totals.area_m2 ? num(estimate.totals.suggested_price / estimate.totals.area_m2) : "—"],
                          ].map(([label, value]) => (
                            <div key={label} className="rounded-xl border bg-card px-3 py-2"><p className="text-[11px] font-semibold text-muted-foreground">{label}</p><p className="text-base font-bold tabular-nums" dir="ltr">{value}</p></div>
                          ))}
                        </div>
                        {estimate.openings.some((row: any) => row.error || row.errors?.length || row.warnings?.length) && (
                          <div className="space-y-1">
                            {estimate.openings.flatMap((row: any) => [
                              ...(row.error ? [[row.ref_code, row.error, true]] : []), ...(row.errors || []).map((text: string) => [row.ref_code, text, true]), ...(row.warnings || []).map((text: string) => [row.ref_code, text, false]),
                            ]).map(([ref, text, isError]: any, index: number) => (
                              <p key={index} className={`flex items-center gap-2 rounded-lg px-3 py-1 text-xs font-semibold ${isError ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-200" : "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"}`}><AlertTriangle className="h-3.5 w-3.5 shrink-0" /><b className="font-mono">{ref}</b> {text}</p>
                            ))}
                          </div>
                        )}
                        <div className="grid gap-3 xl:grid-cols-[2fr_1fr]">
                          <div className="min-w-0">
                            <h4 className="alu-section-title mb-2">{tr("قائمة المواد المجمّعة")}</h4>
                            <AluTable><table className="min-w-[640px] text-xs">
                              <thead><tr>{[tr("النوع"), tr("الصنف"), tr("القطع"), tr("الكمية الصافية"), tr("مع الهدر"), tr("الوزن كغم"), tr("التكلفة")].map((label) => <th key={label} className="whitespace-nowrap px-3 py-2 text-start font-bold text-muted-foreground">{label}</th>)}</tr></thead>
                              <tbody className="divide-y">
                                {estimate.materials.map((row: any) => (
                                  <tr key={row.product_id}>
                                    <td className="px-3 py-1.5">{tr(ALU_COMPONENT_ROLES.find((role) => role.value === row.role)?.label || "")}</td>
                                    <td className="px-3 py-1.5">{row.product_code} - {row.product_name}</td>
                                    <td className="px-3 py-1.5 tabular-nums">{num(row.pieces, 3)}</td>
                                    <td className="px-3 py-1.5 tabular-nums">{num(row.main_qty, 3)} {row.main_unit_name}</td>
                                    <td className="px-3 py-1.5 font-semibold tabular-nums">{num(row.with_waste, 3)} {row.main_unit_name}</td>
                                    <td className="px-3 py-1.5 tabular-nums">{num(row.weight_kg, 3)}</td>
                                    <td className="px-3 py-1.5 tabular-nums">{num(row.cost)}</td>
                                  </tr>
                                ))}
                                {!estimate.materials.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">{tr("لا توجد مواد — أضف فتحات بأنظمة لها مكوّنات")}</td></tr>}
                              </tbody>
                            </table></AluTable>
                          </div>
                          <div className="min-w-0">
                            <h4 className="alu-section-title mb-2">{tr("حسب الفتحة")}</h4>
                            <AluTable><table className="text-xs">
                              <thead><tr>{[tr("الفتحة"), tr("التكلفة"), tr("السعر المقترح")].map((label) => <th key={label} className="px-3 py-2 text-start font-bold text-muted-foreground">{label}</th>)}</tr></thead>
                              <tbody className="divide-y">
                                {estimate.openings.map((row: any) => (
                                  <tr key={row.opening_id}><td className="px-3 py-1.5 font-mono">{row.ref_code}</td><td className="px-3 py-1.5 tabular-nums">{row.error ? "—" : num(row.total_cost)}</td><td className="px-3 py-1.5 font-semibold tabular-nums">{row.error ? "—" : num(row.suggested_price)}</td></tr>
                                ))}
                              </tbody>
                            </table></AluTable>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {tab === "files" && project && (
                  <div className="space-y-3">
                    {canUpdate && (
                      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-dashed p-3">
                        <Field label={tr("وصف (اختياري)")}><Input value={fileNote} onChange={(event) => setFileNote(event.target.value)} placeholder={tr("مثل: مخطط الطابق الأول")} className="h-9 w-64 rounded-lg" /></Field>
                        <input ref={fileInputRef} type="file" multiple accept="image/*,application/pdf,.dwg,.dxf" className="hidden" onChange={(event) => void upload(event.target.files)} />
                        <Button size="sm" className="h-9 rounded-lg" disabled={uploading} onClick={() => fileInputRef.current?.click()}>{uploading ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Upload className="me-1 h-4 w-4" />}{tr("رفع ملفات")}</Button>
                        <p className="text-[11px] text-muted-foreground">{tr("صور، PDF، مخططات DWG/DXF — حتى 10 ميغابايت للملف")}</p>
                      </div>
                    )}
                    {project.files.length ? (
                      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                        {project.files.map((file: any) => (
                          <div key={file.id} className="flex items-center gap-3 rounded-xl border bg-card p-3">
                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><FileText className="h-5 w-5" /></span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold" dir="auto">{file.file_name}</p>
                              <p className="truncate text-[11px] text-muted-foreground">{file.note ? `${file.note} · ` : ""}{num(file.file_size / 1024, 0)} KB · {dateOnly(file.created_at)}{file.uploaded_by_name ? ` · ${file.uploaded_by_name}` : ""}</p>
                            </div>
                            <a href={`/api/aluminium/projects/files?project_id=${project.id}&id=${file.id}`} target="_blank" rel="noopener noreferrer" className="grid h-8 w-8 place-items-center rounded-lg hover:bg-muted" title={tr("فتح / تنزيل")}><Download className="h-4 w-4" /></a>
                            {canUpdate && <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" onClick={() => void removeFile(file)} title={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>}
                          </div>
                        ))}
                      </div>
                    ) : <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{tr("لا توجد مرفقات")}</p>}
                  </div>
                )}

                {tab === "history" && project && (
                  <ol className="space-y-2">
                    {project.revisions.map((revision: any) => (
                      <li key={revision.id} className="rounded-xl border bg-card px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded-full bg-muted px-2 py-0.5 font-bold">{tr(ENTITY_LABELS[revision.entity] || revision.entity)} {revision.ref && <span className="font-mono">{revision.ref}</span>}</span>
                          <span className="font-semibold">{tr(ACTION_LABELS[revision.action] || revision.action)}</span>
                          <span className="text-muted-foreground">{str(revision.created_at).replace("T", " ").slice(0, 16)}</span>
                          {revision.user_name && <span className="text-muted-foreground">· {revision.user_name}</span>}
                        </div>
                        {Object.keys(revision.changes || {}).length > 0 && (
                          <ul className="mt-1 space-y-0.5 text-xs">
                            {Object.entries(revision.changes as Record<string, [unknown, unknown]>).map(([field, [before, after]]) => (
                              <li key={field}><b>{tr(FIELD_LABELS[field] || field)}:</b> <span className="text-rose-600 line-through decoration-rose-300">{formatChange(field, before)}</span> ← <span className="font-semibold text-emerald-700 dark:text-emerald-300">{formatChange(field, after)}</span></li>
                            ))}
                          </ul>
                        )}
                        {revision.reason && <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">{tr("السبب")}: {revision.reason}</p>}
                      </li>
                    ))}
                    {!project.revisions.length && <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{tr("لا يوجد سجل")}</p>}
                  </ol>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ProductSearchPopup
        visible={glassPicker}
        onClose={() => setGlassPicker(false)}
        onSelect={(products) => { setGlassPicker(false); const picked = products[0]; if (picked?.id) setO({ glass_product_id: str(picked.id), glass_label: `${picked.product_code} - ${picked.product_name}` }) }}
        priceCategoryId={1}
        ShowSelect={false}
        searchText=""
        productTypes={[1]}
        selectBaseProduct
        title={tr("اختيار صنف الزجاج")}
      />
    </AluPage>
  )
}
