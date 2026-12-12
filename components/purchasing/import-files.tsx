"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import {
  Anchor, Calculator, Check, Container, Download, FileText, Globe2, Landmark, Link2, Loader2, Paperclip, Plus, RefreshCw, Save, Search, Ship, ShieldCheck, StickyNote, Trash2, Unlink,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { openSectionWith } from "@/lib/section-intents"
import { voucherHref } from "@/lib/voucher-links"

// ملفات الاستيراد: اعتماد مستندي + شحنة/بوليصة + جمارك + حاويات، مربوطة بطلبيات وفواتير/إرساليات المشتريات.
// التكلفة تُقرأ من الفواتير المرتبطة ومستندات «تحميل تكاليف الشحن والجمارك» عليها (lib/import-files.ts).
// 2026-12-10: إعادة تصميم — شرائح الحالات بعدّاداتها، مسار الحالة في النافذة، أقسام كبطاقات، وشريط إجراءات سفلي.

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const kg = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const STATUS: Record<string, { label: string; tone: string; dot: string }> = {
  open: { label: "مفتوح", tone: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200", dot: "bg-slate-400" },
  shipped: { label: "تم الشحن", tone: "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200", dot: "bg-sky-500" },
  arrived: { label: "وصلت الشحنة", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200", dot: "bg-amber-500" },
  cleared: { label: "تم التخليص", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200", dot: "bg-emerald-500" },
  closed: { label: "مغلق", tone: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200", dot: "bg-zinc-500" },
  cancelled: { label: "ملغى", tone: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-200", dot: "bg-rose-500" },
}
const FLOW = ["open", "shipped", "arrived", "cleared", "closed"]
const NEXT: Record<string, string[]> = { open: ["shipped", "cancelled"], shipped: ["arrived", "open"], arrived: ["cleared", "shipped"], cleared: ["closed", "arrived"], closed: ["cleared"], cancelled: ["open"] }
const DOC_TYPES: Record<string, string> = { lc: "اعتماد مستندي", bl: "بوليصة شحن", invoice: "فاتورة المورد", packing: "قائمة التعبئة", origin: "شهادة منشأ", customs: "بيان جمركي", other: "أخرى" }
const VOUCHER_TYPE: Record<number, string> = { 17: "فاتورة مشتريات", 18: "إرسالية مشتريات" }
function Pill({ status }: { status: string }) {
  const info = STATUS[status] || STATUS.open
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold ${info.tone}`}><span className={`h-1.5 w-1.5 rounded-full ${info.dot}`} />{tr(info.label)}</span>
}
const EMPTY = {
  id: 0, file_date: today(), supplier_account_id: "", origin_country: "", incoterm: "", lc_no: "", lc_bank: "", lc_amount: "", lc_currency_id: "", lc_open_date: "", lc_expiry_date: "",
  bl_no: "", shipping_line: "", vessel: "", port_loading: "", port_discharge: "", etd: "", eta: "", arrival_date: "", customs_declaration_no: "", customs_date: "", clearance_agent: "", notes: "",
  containers: [] as any[],
}
type Form = typeof EMPTY
type Tab = "info" | "containers" | "links" | "attachments" | "costs"

function Section({ icon, title, tone = "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300", children, className = "" }: { icon: ReactNode; title: string; tone?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border bg-card p-4 shadow-sm ${className}`}>
      <h3 className="mb-3 flex items-center gap-2 text-sm font-bold"><span className={`grid h-7 w-7 place-items-center rounded-lg ${tone}`}>{icon}</span>{title}</h3>
      {children}
    </section>
  )
}

/** مسار الحالة: مفتوح ← تم الشحن ← وصلت ← تم التخليص ← مغلق (الملغى يظهر شريطاً أحمر) */
function StatusStepper({ status }: { status: string }) {
  if (status === "cancelled") return <div className="rounded-xl bg-rose-50 px-3 py-2 text-center text-sm font-bold text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">{tr("ملف الاستيراد ملغى")}</div>
  const current = Math.max(0, FLOW.indexOf(status))
  return (
    <ol className="flex items-center gap-1 overflow-x-auto">
      {FLOW.map((key, index) => {
        const done = index < current, active = index === current
        return (
          <li key={key} className="flex min-w-0 flex-1 items-center gap-1">
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-black ${done ? "bg-emerald-500 text-white" : active ? "bg-primary text-primary-foreground ring-4 ring-primary/15" : "bg-muted text-muted-foreground"}`}>{done ? <Check className="h-3.5 w-3.5" /> : index + 1}</span>
            <span className={`truncate text-xs ${active ? "font-bold text-foreground" : done ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`}>{tr(STATUS[key].label)}</span>
            {index < FLOW.length - 1 && <span className={`mx-1 h-0.5 min-w-[12px] flex-1 rounded ${done ? "bg-emerald-400" : "bg-muted"}`} />}
          </li>
        )
      })}
    </ol>
  )
}

export default function ImportFiles() {
  const can = useTransactionPermission()
  const canCreate = can("import_file", "create", true), canUpdate = can("import_file", "update", true), canDelete = can("import_file", "delete", true), canPost = can("import_file", "post", true)
  const [rows, setRows] = useState<any[]>([])
  const [currencies, setCurrencies] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("active")
  const [file, setFile] = useState<any>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [tab, setTab] = useState<Tab>("info")
  const [busy, setBusy] = useState("")
  const [formError, setFormError] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [candidateSearch, setCandidateSearch] = useState("")
  const [candidates, setCandidates] = useState<{ orders: any[]; vouchers: any[] } | null>(null)
  const [docType, setDocType] = useState("bl")
  const uploadRef = useRef<HTMLInputElement>(null)

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(""), 2500) }
  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [list, meta] = await Promise.all([fetch("/api/purchasing/import-files", { cache: "no-store" }), fetch("/api/purchasing/import-files?meta=1", { cache: "no-store" })])
      if (!list.ok) throw new Error(await errorText(list, tr("تعذر تحميل ملفات الاستيراد")))
      setRows((await list.json()).files || [])
      if (meta.ok) setCurrencies((await meta.json()).currencies || [])
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر تحميل ملفات الاستيراد")) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const apply = (data: any) => {
    setFile(data)
    const next: any = { ...EMPTY }
    for (const key of Object.keys(EMPTY)) if (key !== "containers") next[key] = str(data[key])
    next.id = data.id
    next.containers = (data.containers || []).map((row: any) => ({ ...row, gross_weight_kg: str(row.gross_weight_kg), net_weight_kg: str(row.net_weight_kg), packages: str(row.packages) }))
    setForm(next)
  }
  const open = async (id: number) => {
    setBusy("open"); setFormError(""); setConfirmDelete(false); setCandidates(null)
    try {
      const response = await fetch(`/api/purchasing/import-files?id=${id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر فتح الملف")))
      apply(await response.json()); setTab("info"); setFocusTick((n) => n + 1)
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر فتح الملف")) } finally { setBusy("") }
  }
  const startNew = () => { setFile({ id: 0, status: "open", orders: [], vouchers: [], attachments: [], landed_docs: [], costs: null }); setForm({ ...EMPTY, file_date: today(), containers: [] }); setTab("info"); setFocusTick((n) => n + 1); setFormError(""); setConfirmDelete(false); setCandidates(null) }
  const post = async (body: Record<string, unknown>, okText: string) => {
    setBusy(String(body.action)); setFormError("")
    try {
      const response = await fetch("/api/purchasing/import-files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تنفيذ العملية")))
      const data = await response.json()
      if (data.file) apply(data.file)
      flash(okText); void load()
      return data
    } catch (err) { setFormError(err instanceof Error ? err.message : tr("تعذر تنفيذ العملية")); return null } finally { setBusy("") }
  }
  const findCandidates = async () => {
    if (!file?.id) return
    const response = await fetch(`/api/purchasing/import-files?id=${file.id}&candidates=${encodeURIComponent(candidateSearch)}`, { cache: "no-store" })
    if (!response.ok) { setFormError(await errorText(response, tr("تعذر البحث"))); return }
    setCandidates(await response.json())
  }
  const link = async (linkType: string, refId: number) => { if (await post({ action: "link", id: file.id, link_type: linkType, ref_id: refId }, tr("تم الربط"))) void findCandidates() }
  const upload = async (picked: File | undefined) => {
    if (!picked || !file?.id) return
    setBusy("upload"); setFormError("")
    try {
      const body = new FormData(); body.append("id", String(file.id)); body.append("doc_type", docType); body.append("file", picked)
      const response = await fetch("/api/purchasing/import-files", { method: "POST", body })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر رفع المرفق")))
      apply((await response.json()).file); flash(tr("تم رفع المرفق"))
    } catch (err) { setFormError(err instanceof Error ? err.message : tr("تعذر رفع المرفق")) } finally { setBusy(""); if (uploadRef.current) uploadRef.current.value = "" }
  }
  const remove = async () => {
    setBusy("delete")
    const response = await fetch(`/api/purchasing/import-files?id=${file.id}`, { method: "DELETE" })
    setBusy("")
    if (!response.ok) { setFormError(await errorText(response, tr("تعذر حذف ملف الاستيراد"))); return }
    setFile(null); setForm(null); flash(tr("تم حذف ملف الاستيراد")); void load()
  }

  const counts = useMemo(() => {
    const result: Record<string, number> = { active: 0, all: rows.length }
    for (const row of rows) {
      result[row.status] = (result[row.status] || 0) + 1
      if (!["closed", "cancelled"].includes(row.status)) result.active += 1
    }
    return result
  }, [rows])
  const filtered = useMemo(() => {
    const needle = normalizeArabicSearch(search)
    return rows.filter((row) => {
      if (statusFilter === "active" && ["closed", "cancelled"].includes(row.status)) return false
      if (!["active", "all"].includes(statusFilter) && row.status !== statusFilter) return false
      return !needle || normalizeArabicSearch(`${row.code} ${row.bl_no || ""} ${row.lc_no || ""} ${row.vessel || ""} ${row.supplier_name || ""}`).includes(needle)
    })
  }, [rows, search, statusFilter])
  const overdue = (row: any) => !!row.eta && !row.arrival_date && row.eta < today() && ["open", "shipped"].includes(row.status)

  const editable = !!file && !["closed", "cancelled"].includes(file.status) && (file.id ? canUpdate : canCreate)
  const save = () => { if (form) void post({ action: "save", ...form }, tr("تم حفظ ملف الاستيراد")) }
  const deletable = !!file?.id && canDelete && ["open", "cancelled"].includes(file.status)
  // التنقل بين الملفات (شريط الأدوات) ضمن القائمة المعروضة
  const currentIndex = file?.id ? filtered.findIndex((row) => row.id === file.id) : -1
  const goTo = (where: "first" | "previous" | "next" | "last") => {
    if (!filtered.length || busy) return
    const index = where === "first" ? 0 : where === "last" ? filtered.length - 1
      : currentIndex < 0 ? (where === "next" ? 0 : filtered.length - 1)
      : Math.min(filtered.length - 1, Math.max(0, currentIndex + (where === "next" ? 1 : -1)))
    void open(filtered[index].id)
  }
  // Enter = Tab داخل النموذج، والتركيز على «تاريخ الملف» عند الفتح/الجديد
  // (معالج فقاعي لا capture: حقل المورد يعالج Enter بنفسه لكود حساب مكتوب ويمنع الافتراضي ⇐ نتركه)
  const enterAsTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.defaultPrevented || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    const target = event.target as HTMLElement
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return
    if (target instanceof HTMLInputElement && ["checkbox", "radio", "file", "button", "submit"].includes(target.type)) return
    const fields = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input:not([disabled]):not([readonly]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), select:not([disabled]), textarea:not([disabled])'))
      .filter((el) => el.offsetWidth || el.offsetHeight || el.getClientRects().length)
    const index = fields.indexOf(target)
    if (index < 0) return
    event.preventDefault()
    fields[index + 1]?.focus()
  }
  const [focusTick, setFocusTick] = useState(0)
  useEffect(() => {
    if (!focusTick) return
    const timer = window.setTimeout(() => {
      const input = document.querySelector<HTMLInputElement>("[data-import-first-field]")
      if (input && !input.disabled) { input.focus(); input.select?.() }
    }, 60)
    return () => window.clearTimeout(timer)
  }, [focusTick])
  const F = ({ k, label, type = "text", ltr = false, placeholder, first = false }: { k: keyof Form; label: string; type?: string; ltr?: boolean; placeholder?: string; first?: boolean }) => (
    <div className="grid gap-1.5"><Label className="text-xs text-muted-foreground">{tr(label)}</Label>
      <Input data-import-first-field={first ? "" : undefined} type={type} dir={ltr ? "ltr" : undefined} disabled={!editable} value={str(form?.[k])} placeholder={placeholder} onChange={(event) => setForm((prev) => (prev ? { ...prev, [k]: event.target.value } : prev))} className="h-9" /></div>
  )
  const costs = file?.costs
  const tabs: [Tab, string, ReactNode, number | null][] = file && form ? [
    ["info", "البيانات", <FileText key="i" className="h-4 w-4" />, null],
    ["containers", "الحاويات", <Container key="c" className="h-4 w-4" />, form.containers.length],
    ["links", "الطلبيات والفواتير", <Link2 key="l" className="h-4 w-4" />, (file.orders?.length || 0) + (file.vouchers?.length || 0)],
    ["attachments", "المرفقات", <Paperclip key="a" className="h-4 w-4" />, file.attachments?.length || 0],
    ["costs", "التكلفة", <Calculator key="k" className="h-4 w-4" />, null],
  ] : []

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      {notice && <div role="status" className="fixed inset-x-0 top-4 z-[5000] mx-auto w-fit max-w-[90vw] rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 shadow-xl dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{notice}</div>}
      <VoucherListHero title={tr("ملفات الاستيراد")} category={tr("المشتريات")} icon={Ship} addLabel={tr("ملف استيراد جديد")}
        subtitle={tr("الاعتماد المستندي والبوليصة والحاويات والتخليص، مع تكلفة الشحنة للكيلو من الفواتير وتكاليف الشحن والجمارك")}
        onNew={canCreate ? startNew : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />
      {error && <FormErrorMessages error={error} />}

      {/* شرائح الحالات + البحث */}
      <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3 shadow-sm">
        <div className="flex flex-wrap gap-1.5">
          {([["active", "النشطة"], ["all", "الكل"], ...Object.entries(STATUS).map(([key, info]) => [key, info.label])] as [string, string][]).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setStatusFilter(key)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition ${statusFilter === key ? "border-primary bg-primary text-primary-foreground shadow-sm" : "bg-background hover:bg-muted"}`}>
              {STATUS[key] && <span className={`h-2 w-2 rounded-full ${STATUS[key].dot}`} />}
              {tr(label)}
              <span className={`rounded-full px-1.5 text-[11px] font-bold ${statusFilter === key ? "bg-white/20" : "bg-muted text-muted-foreground"}`}>{counts[key] || 0}</span>
            </button>
          ))}
        </div>
        <div className="relative"><Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث برقم الملف أو البوليصة أو الاعتماد أو السفينة أو المورد")} className="h-9 ps-8" /></div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-2xl border bg-card shadow-sm">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-muted/90 text-xs text-muted-foreground backdrop-blur"><tr>
            {["رقم الملف", "التاريخ", "المورد", "الاعتماد المستندي", "البوليصة / السفينة", "الوصول", "الحاويات", "الفواتير", "الحالة"].map((label) => <th key={label} className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{tr(label)}</th>)}
          </tr></thead>
          <tbody>
            {loading && !rows.length && <tr><td colSpan={9} className="p-10 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /></td></tr>}
            {!loading && !filtered.length && (
              <tr><td colSpan={9} className="p-10 text-center text-muted-foreground">
                <Ship className="mx-auto mb-2 h-10 w-10 opacity-30" />{tr("لا توجد ملفات استيراد")}
                {canCreate && <div className="mt-3"><Button size="sm" onClick={startNew}><Plus className="h-4 w-4" />{tr("ملف استيراد جديد")}</Button></div>}
              </td></tr>
            )}
            {filtered.map((row) => (
              <tr key={row.id} onClick={() => void open(row.id)} className="cursor-pointer border-t transition hover:bg-muted/40">
                <td className="px-3 py-2.5 font-mono font-bold text-primary">{row.code}</td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{row.file_date}</td>
                <td className="px-3 py-2.5">{row.supplier_name || <span className="text-muted-foreground">—</span>}</td>
                <td className="px-3 py-2.5" dir="ltr">{row.lc_no || <span className="text-muted-foreground">—</span>}</td>
                <td className="px-3 py-2.5"><div dir="ltr" className="text-start font-mono text-xs">{row.bl_no || "—"}</div>{row.vessel && <div className="flex items-center gap-1 text-[11px] text-muted-foreground"><Anchor className="h-3 w-3" />{row.vessel}</div>}</td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                  {row.arrival_date ? <span className="text-emerald-700 dark:text-emerald-300">{row.arrival_date}</span>
                    : row.eta ? <span className={overdue(row) ? "font-bold text-rose-600" : ""}>{row.eta}{overdue(row) && <span className="ms-1 rounded bg-rose-100 px-1 text-[10px] dark:bg-rose-950/50">{tr("متأخر")}</span>}</span>
                    : <span className="text-muted-foreground">—</span>}
                </td>
                <td className="px-3 py-2.5"><span className="inline-flex items-center gap-1 tabular-nums"><Container className="h-3.5 w-3.5 text-muted-foreground" />{row.containers_count}</span></td>
                <td className="px-3 py-2.5 tabular-nums">{row.vouchers_count}</td>
                <td className="px-3 py-2.5"><Pill status={row.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={file !== null} onOpenChange={(value) => { if (!value) { setFile(null); setForm(null) } }}>
        <DialogContent onKeyDown={enterAsTab}className="flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-[1300px] flex-col gap-0 overflow-hidden rounded-2xl p-0" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => event.preventDefault()}>
          {file && form && (
            <>
              <div className="pe-14">
                <UniversalToolbar
                  currentRecord={currentIndex >= 0 ? currentIndex + 1 : filtered.length + 1}
                  totalRecords={filtered.length}
                  isNewRecord={!file.id}
                  onNew={canCreate ? startNew : undefined}
                  onSave={save}
                  onDelete={() => setConfirmDelete(true)}
                  onFirst={() => goTo("first")} onPrevious={() => goTo("previous")} onNext={() => goTo("next")} onLast={() => goTo("last")}
                  isSaving={busy === "save"}
                  canSave={editable && !busy}
                  canDelete={deletable && !busy}
                  isFirstRecord={currentIndex === 0}
                  isLastRecord={currentIndex < 0 || currentIndex === filtered.length - 1}
                />
              </div>
              {/* الرأس */}
              <div className="border-b bg-gradient-to-l from-emerald-50 via-sky-50/40 to-transparent px-5 pb-3 pt-3 dark:from-emerald-950/30 dark:via-sky-950/10">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-600 text-white shadow"><Ship className="h-5 w-5" /></span>
                  <div className="min-w-0">
                    <DialogTitle className="flex items-center gap-2 text-lg font-black">
                      {file.id ? tr("ملف استيراد") : tr("ملف استيراد جديد")}
                      {file.id > 0 && <span className="rounded-lg bg-white/80 px-2 py-0.5 font-mono text-sm shadow-sm dark:bg-slate-900/60">{file.code}</span>}
                    </DialogTitle>
                    <DialogDescription className="text-xs">{[file.supplier_name || form.origin_country, form.bl_no && `B/L ${form.bl_no}`, form.vessel].filter(Boolean).join(" · ") || tr("أدخل بيانات الشحنة ثم احفظ لتفعيل الربط والمرفقات والتكلفة")}</DialogDescription>
                  </div>
                  {file.id > 0 && <div className="ms-auto"><Pill status={file.status} /></div>}
                </div>
                {file.id > 0 && <div className="mt-3"><StatusStepper status={file.status} /></div>}
              </div>

              {/* التبويبات */}
              <div className="flex gap-1 overflow-x-auto border-b bg-muted/30 px-4 py-2">
                {tabs.map(([key, label, icon, count]) => {
                  const disabled = key !== "info" && key !== "containers" && !file.id
                  return (
                    <button key={key} type="button" disabled={disabled} onClick={() => setTab(key)} title={disabled ? tr("احفظ الملف أولاً") : undefined}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition disabled:cursor-not-allowed disabled:opacity-40 ${tab === key ? "bg-card font-bold text-primary shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-card/60"}`}>
                      {icon}{tr(label)}{count != null && <span className={`rounded-full px-1.5 text-[11px] font-bold ${tab === key ? "bg-primary/10" : "bg-muted"}`}>{count}</span>}
                    </button>
                  )
                })}
              </div>

              <div className="min-h-0 flex-1 overflow-auto bg-muted/20 p-4">
                {formError && <div className="mb-3"><FormErrorMessages error={formError} /></div>}
                {tab === "info" && (
                  <div className="grid gap-4 xl:grid-cols-2">
                    <Section icon={<Globe2 className="h-4 w-4" />} title={tr("عام")}>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {F({ k: "file_date", label: "تاريخ الملف", type: "date", first: true })}
                        {F({ k: "incoterm", label: "شرط التسليم (FOB/CIF...)", ltr: true, placeholder: "FOB / CIF / EXW" })}
                        <div className="sm:col-span-2"><AutoCompleteAccount label={tr("المورد")} value={form.supplier_account_id} valueMode="id" disabled={!editable} onValueChange={(value: string) => setForm({ ...form, supplier_account_id: str(value) })}
                          leafOnly showCostCenterButton={false} showCostCenterDialog={false} requiredTypeValues={[2, 3, 5]} searchAllowedTypeValues={[2, 3, 5]} /></div>
                        {F({ k: "origin_country", label: "بلد المنشأ" })}
                      </div>
                    </Section>
                    <Section icon={<Landmark className="h-4 w-4" />} title={tr("الاعتماد المستندي")} tone="bg-violet-100 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300">
                      <div className="grid gap-3 sm:grid-cols-2">
                        {F({ k: "lc_no", label: "رقم الاعتماد", ltr: true })}{F({ k: "lc_bank", label: "البنك" })}
                        {F({ k: "lc_amount", label: "المبلغ", type: "number" })}
                        <div className="grid gap-1.5"><Label className="text-xs text-muted-foreground">{tr("العملة")}</Label>
                          <select disabled={!editable} className="h-9 rounded-md border bg-background px-2 text-sm disabled:opacity-60" value={form.lc_currency_id} onChange={(event) => setForm({ ...form, lc_currency_id: event.target.value })}>
                            <option value="">—</option>{currencies.map((row) => <option key={row.id} value={row.id}>{row.name || row.code}</option>)}</select></div>
                        {F({ k: "lc_open_date", label: "تاريخ الفتح", type: "date" })}{F({ k: "lc_expiry_date", label: "تاريخ الانتهاء", type: "date" })}
                      </div>
                    </Section>
                    <Section icon={<Anchor className="h-4 w-4" />} title={tr("الشحن والبوليصة")} tone="bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                      <div className="grid gap-3 sm:grid-cols-2">
                        {F({ k: "bl_no", label: "رقم البوليصة", ltr: true })}{F({ k: "shipping_line", label: "الخط الملاحي" })}
                        {F({ k: "vessel", label: "السفينة" })}{F({ k: "port_loading", label: "ميناء الشحن" })}
                        {F({ k: "port_discharge", label: "ميناء الوصول" })}{F({ k: "etd", label: "تاريخ الإبحار", type: "date" })}
                        {F({ k: "eta", label: "الوصول المتوقع", type: "date" })}{F({ k: "arrival_date", label: "تاريخ الوصول الفعلي", type: "date" })}
                      </div>
                    </Section>
                    <div className="grid content-start gap-4">
                      <Section icon={<ShieldCheck className="h-4 w-4" />} title={tr("الجمارك")} tone="bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                        <div className="grid gap-3 sm:grid-cols-2">
                          {F({ k: "customs_declaration_no", label: "رقم البيان الجمركي", ltr: true })}{F({ k: "customs_date", label: "تاريخ البيان", type: "date" })}
                          <div className="sm:col-span-2">{F({ k: "clearance_agent", label: "المخلّص الجمركي" })}</div>
                        </div>
                      </Section>
                      <Section icon={<StickyNote className="h-4 w-4" />} title={tr("ملاحظات")} tone="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        <textarea disabled={!editable} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} rows={3} placeholder={tr("ملاحظات اختيارية")}
                          className="w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-60" />
                      </Section>
                    </div>
                  </div>
                )}
                {tab === "containers" && (
                  <Section icon={<Container className="h-4 w-4" />} title={tr("الحاويات")}>
                    {editable && <Button size="sm" variant="outline" className="mb-3" onClick={() => setForm({ ...form, containers: [...form.containers, { container_no: "", size_type: "40HC", seal_no: "", packages: "", gross_weight_kg: "", net_weight_kg: "", notes: "" }] })}><Plus className="h-4 w-4" />{tr("إضافة حاوية")}</Button>}
                    <div className="overflow-x-auto rounded-xl border">
                      <table className="w-full text-sm">
                        <thead className="bg-muted/60 text-xs text-muted-foreground"><tr>{["#", "رقم الحاوية", "النوع", "رقم الختم", "الطرود", "الوزن القائم (كغ)", "الوزن الصافي (كغ)", "ملاحظات", ""].map((label, index) => <th key={index} className="whitespace-nowrap px-2 py-2 text-start">{tr(label)}</th>)}</tr></thead>
                        <tbody>
                          {!form.containers.length && <tr><td colSpan={9} className="p-8 text-center text-muted-foreground"><Container className="mx-auto mb-2 h-8 w-8 opacity-30" />{tr("لا توجد حاويات")}</td></tr>}
                          {form.containers.map((row: any, index: number) => {
                            const set = (patch: any) => setForm({ ...form, containers: form.containers.map((item: any, i: number) => (i === index ? { ...item, ...patch } : item)) })
                            return (
                              <tr key={row.id || `n${index}`} className="border-t">
                                <td className="px-2 py-1 text-xs text-muted-foreground">{index + 1}</td>
                                <td className="px-1 py-1"><Input dir="ltr" disabled={!editable} value={str(row.container_no)} onChange={(event) => set({ container_no: event.target.value.toUpperCase() })} className="h-8 w-36 font-mono" placeholder="MSCU1234567" /></td>
                                <td className="px-1 py-1"><select disabled={!editable} className="h-8 rounded-md border bg-background px-1 text-sm" value={str(row.size_type)} onChange={(event) => set({ size_type: event.target.value })}>
                                  {["20", "40", "40HC", "45", "LCL"].map((size) => <option key={size} value={size}>{size}</option>)}</select></td>
                                <td className="px-1 py-1"><Input dir="ltr" disabled={!editable} value={str(row.seal_no)} onChange={(event) => set({ seal_no: event.target.value })} className="h-8 w-28" /></td>
                                <td className="px-1 py-1"><Input type="number" disabled={!editable} value={str(row.packages)} onChange={(event) => set({ packages: event.target.value })} className="h-8 w-20" /></td>
                                <td className="px-1 py-1"><Input type="number" disabled={!editable} value={str(row.gross_weight_kg)} onChange={(event) => set({ gross_weight_kg: event.target.value })} className="h-8 w-28" /></td>
                                <td className="px-1 py-1"><Input type="number" disabled={!editable} value={str(row.net_weight_kg)} onChange={(event) => set({ net_weight_kg: event.target.value })} className="h-8 w-28" /></td>
                                <td className="px-1 py-1"><Input disabled={!editable} value={str(row.notes)} onChange={(event) => set({ notes: event.target.value })} className="h-8 min-w-[140px]" /></td>
                                <td className="px-1 py-1">{editable && <button type="button" title={tr("حذف")} className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setForm({ ...form, containers: form.containers.filter((_: any, i: number) => i !== index) })}><Trash2 className="h-4 w-4" /></button>}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                        {form.containers.length > 0 && (
                          <tfoot className="border-t bg-muted/40 text-xs font-bold"><tr>
                            <td colSpan={4} className="px-2 py-2">{tr("المجموع")}</td>
                            <td className="px-2 py-2 tabular-nums">{kg(form.containers.reduce((sum: number, row: any) => sum + Number(row.packages || 0), 0))}</td>
                            <td className="px-2 py-2 tabular-nums">{kg(form.containers.reduce((sum: number, row: any) => sum + Number(row.gross_weight_kg || 0), 0))}</td>
                            <td className="px-2 py-2 tabular-nums">{kg(form.containers.reduce((sum: number, row: any) => sum + Number(row.net_weight_kg || 0), 0))}</td>
                            <td colSpan={2} />
                          </tr></tfoot>
                        )}
                      </table>
                    </div>
                    {editable && <p className="mt-2 text-xs text-muted-foreground">{tr("تُحفظ الحاويات مع زر «حفظ» في شريط الأدوات.")}</p>}
                  </Section>
                )}
                {tab === "links" && (
                  <div className="space-y-4">
                    <div className="grid gap-4 lg:grid-cols-2">
                      <Section icon={<FileText className="h-4 w-4" />} title={tr("طلبيات المشتريات")} tone="bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                        {!file.orders.length && <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">{tr("لا توجد")}</p>}
                        {file.orders.map((row: any) => (
                          <div key={row.link_id} className="flex items-center gap-2 border-t py-2 text-sm first:border-t-0">
                            <span className="font-mono font-bold">{row.order_number}</span><span className="truncate text-xs text-muted-foreground">{row.order_date?.slice(0, 10)} · {row.supplier_name}</span>
                            <span className="ms-auto tabular-nums">{money(row.total_amount)}</span>
                            {editable && <button type="button" title={tr("فك الربط")} className="rounded-md p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => void post({ action: "unlink", id: file.id, link_id: row.link_id }, tr("تم فك الربط"))}><Unlink className="h-4 w-4" /></button>}
                          </div>
                        ))}
                      </Section>
                      <Section icon={<FileText className="h-4 w-4" />} title={tr("فواتير وإرساليات المشتريات")}>
                        {!file.vouchers.length && <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">{tr("لا توجد")}</p>}
                        {file.vouchers.map((row: any) => (
                          <div key={row.link_id} className={`flex items-center gap-2 border-t py-2 text-sm first:border-t-0 ${Number(row.status) === 3 ? "line-through opacity-50" : ""}`}>
                            <button type="button" className="font-mono font-bold text-sky-700 underline dark:text-sky-300" onClick={() => window.open(voucherHref(Number(row.id), Number(row.vch_type), sessionStorage.getItem("active_company_id")), "_blank", "noopener,noreferrer")}>{row.vch_code}</button>
                            <span className="truncate text-xs text-muted-foreground">{tr(VOUCHER_TYPE[row.vch_type] || "")} · {row.vch_date}</span>
                            <span className="ms-auto whitespace-nowrap tabular-nums">{money(row.amount)} {row.currency_name || ""}</span>
                            {editable && <button type="button" title={tr("فك الربط")} className="rounded-md p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => void post({ action: "unlink", id: file.id, link_id: row.link_id }, tr("تم فك الربط"))}><Unlink className="h-4 w-4" /></button>}
                          </div>
                        ))}
                      </Section>
                    </div>
                    {editable && (
                      <Section icon={<Link2 className="h-4 w-4" />} title={tr("ربط طلبيات وفواتير")} tone="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        <div className="flex gap-2"><Input value={candidateSearch} onChange={(event) => setCandidateSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void findCandidates() } }}
                          placeholder={tr("ابحث برقم الطلبية/الفاتورة أو اسم المورد (يُقيَّد بمورد الملف إن حُدد)")} className="h-9" />
                          <Button size="sm" className="h-9" onClick={() => void findCandidates()}><Search className="h-4 w-4" />{tr("بحث")}</Button></div>
                        {candidates && (
                          <div className="mt-3 grid gap-3 lg:grid-cols-2">
                            <div className="rounded-xl border p-2"><div className="mb-1 text-xs font-bold text-muted-foreground">{tr("طلبيات")}</div>
                              {candidates.orders.map((row) => <div key={`o${row.id}`} className="flex items-center gap-2 border-t py-1.5 text-sm first:border-t-0"><span className="font-mono">{row.code}</span><span className="truncate text-xs text-muted-foreground">{row.date?.slice(0, 10)} · {row.supplier_name}</span>
                                <Button size="sm" variant="outline" className="ms-auto h-7" onClick={() => void link("order", row.id)}><Link2 className="h-3.5 w-3.5" />{tr("ربط")}</Button></div>)}
                              {!candidates.orders.length && <p className="p-2 text-xs text-muted-foreground">{tr("لا توجد طلبيات غير مربوطة")}</p>}</div>
                            <div className="rounded-xl border p-2"><div className="mb-1 text-xs font-bold text-muted-foreground">{tr("فواتير وإرساليات")}</div>
                              {candidates.vouchers.map((row) => <div key={`v${row.id}`} className="flex items-center gap-2 border-t py-1.5 text-sm first:border-t-0"><span className="font-mono">{row.code}</span><span className="truncate text-xs text-muted-foreground">{tr(VOUCHER_TYPE[row.vch_type] || "")} · {row.date} · {row.supplier_name}</span>
                                <Button size="sm" variant="outline" className="ms-auto h-7" onClick={() => void link("voucher", row.id)}><Link2 className="h-3.5 w-3.5" />{tr("ربط")}</Button></div>)}
                              {!candidates.vouchers.length && <p className="p-2 text-xs text-muted-foreground">{tr("لا توجد فواتير غير مربوطة")}</p>}</div>
                          </div>
                        )}
                      </Section>
                    )}
                  </div>
                )}
                {tab === "attachments" && (
                  <Section icon={<Paperclip className="h-4 w-4" />} title={tr("المرفقات")}>
                    {canUpdate && (
                      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-dashed p-3">
                        <Label className="text-xs text-muted-foreground">{tr("نوع المستند")}</Label>
                        <select className="h-9 rounded-md border bg-background px-2 text-sm" value={docType} onChange={(event) => setDocType(event.target.value)}>
                          {Object.entries(DOC_TYPES).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}</select>
                        <input ref={uploadRef} type="file" className="hidden" onChange={(event) => void upload(event.target.files?.[0])} />
                        <Button size="sm" className="h-9" onClick={() => uploadRef.current?.click()} disabled={!!busy}>{busy === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}{tr("رفع مرفق (حتى 10 ميغابايت)")}</Button>
                      </div>
                    )}
                    {!file.attachments.length && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{tr("لا توجد مرفقات")}</p>}
                    <div className="grid gap-2 md:grid-cols-2">
                      {file.attachments.map((row: any) => (
                        <div key={row.id} className="flex items-center gap-3 rounded-xl border p-2.5 text-sm">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-muted"><FileText className="h-4 w-4 text-muted-foreground" /></span>
                          <div className="min-w-0 flex-1">
                            <a className="block truncate font-medium text-sky-700 hover:underline dark:text-sky-300" href={`/api/purchasing/import-files?id=${file.id}&attachment=${row.id}`}>{row.file_name}</a>
                            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><span className="rounded bg-muted px-1.5">{tr(DOC_TYPES[row.doc_type] || row.doc_type || "أخرى")}</span>{(Number(row.size_bytes) / 1024).toFixed(0)} KB · {row.uploaded_by_name || ""}</div>
                          </div>
                          <a className="rounded-md p-1.5 hover:bg-muted" title={tr("تنزيل")} href={`/api/purchasing/import-files?id=${file.id}&attachment=${row.id}`}><Download className="h-4 w-4" /></a>
                          {canUpdate && <button type="button" title={tr("حذف")} className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => void post({ action: "attachment_delete", id: file.id, attachment_id: row.id }, tr("تم حذف المرفق"))}><Trash2 className="h-4 w-4" /></button>}
                        </div>
                      ))}
                    </div>
                  </Section>
                )}
                {tab === "costs" && costs && (
                  <div className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                      {([["قيمة البضاعة", money(costs.goods), ""], ["تكاليف الشحن والجمارك", money(costs.landed), ""], ["التكلفة الكلية", money(costs.total), "primary"],
                        ["نسبة التكاليف للبضاعة", costs.landed_pct == null ? "—" : `${costs.landed_pct}%`, ""], ["الوزن (كغ)", kg(costs.weight_kg), ""], ["التكلفة للكيلو", costs.cost_per_kg == null ? "—" : money(costs.cost_per_kg), "primary"]] as [string, string, string][]).map(([label, value, tone]) => (
                        <div key={label} className={`rounded-2xl border p-3 shadow-sm ${tone ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30" : "bg-card"}`}>
                          <div className="text-xs text-muted-foreground">{tr(label)}</div><div className={`mt-1 text-xl font-black tabular-nums ${tone ? "text-emerald-700 dark:text-emerald-300" : ""}`}>{value}</div>
                        </div>
                      ))}
                    </div>
                    <p className="rounded-lg bg-card p-2 text-xs text-muted-foreground ring-1 ring-border">
                      {tr("المبالغ بالعملة الأساسية، من الفواتير غير الملغاة المرتبطة بالملف. الوزن")}: {costs.weight_source === "containers" ? tr("صافي أوزان الحاويات") : costs.weight_source === "items" ? tr("أوزان الأصناف في الفواتير (لا أوزان حاويات)") : tr("غير متوفر")}
                      {costs.landed_per_kg != null && ` · ${tr("تكاليف الشحن للكيلو")}: ${money(costs.landed_per_kg)}`}
                    </p>
                    <Section icon={<Calculator className="h-4 w-4" />} title={tr("مستندات تحميل تكاليف الشحن والجمارك")} tone="bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                      {!file.landed_docs.length && <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">{tr("لا توجد — أنشئ مستند تحميل تكاليف على فاتورة الملف ليُحمَّل على تكلفة الأصناف (التوزيع حسب الوزن متاح هناك).")}</p>}
                      {file.landed_docs.map((row: any) => (
                        <div key={row.id} className="flex items-center gap-2 border-t py-2 text-sm first:border-t-0"><span className="font-mono font-bold">{row.code}</span><span className="text-xs text-muted-foreground">{row.doc_date} · {tr(row.method === "weight" ? "حسب الوزن" : row.method === "quantity" ? "حسب الكمية" : "حسب القيمة")}</span><span className="ms-auto tabular-nums">{money(row.total_amount)}</span></div>
                      ))}
                      <Button size="sm" variant="outline" className="mt-3" onClick={() => openSectionWith("landed-costs", {})}><Calculator className="h-4 w-4" />{tr("فتح تحميل تكاليف الشحن والجمارك")}</Button>
                    </Section>
                  </div>
                )}
              </div>

              {/* شريط الإجراءات */}
              <div className="flex flex-wrap items-center gap-2 border-t bg-card px-4 py-3">
                {file.id > 0 && canPost && (NEXT[file.status] || []).map((status) => {
                  const forward = FLOW.indexOf(status) > FLOW.indexOf(file.status) && status !== "cancelled"
                  return (
                    <Button key={status} variant="outline" onClick={() => void post({ action: "status", id: file.id, status }, tr("تم تغيير الحالة"))} disabled={!!busy}
                      className={forward ? "border-sky-300 text-sky-700 hover:bg-sky-50 dark:border-sky-800 dark:text-sky-300" : status === "cancelled" ? "text-rose-700" : ""}>
                      <span className={`h-2 w-2 rounded-full ${STATUS[status].dot}`} />{tr("إلى")}: {tr(STATUS[status].label)}
                    </Button>
                  )
                })}
                <Button variant="outline" className="ms-auto" onClick={() => { setFile(null); setForm(null) }}>{tr("إغلاق")}</Button>
              </div>
            </>
          )}
          <ConfirmDialogYesNo
            useAppDialog
            title={tr("تأكيد الحذف")}
            visible={confirmDelete}
            busy={busy === "delete"}
            message={tr("حذف ملف الاستيراد مع حاوياته ومرفقاته؟")}
            onConfirm={() => { setConfirmDelete(false); void remove() }}
            onCancel={() => setConfirmDelete(false)}
            onDismiss={() => setConfirmDelete(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}
