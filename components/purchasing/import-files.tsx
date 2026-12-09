"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Download, Link2, Loader2, Paperclip, Plus, RefreshCw, Save, Search, Ship, Trash2, Unlink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { openSectionWith } from "@/lib/section-intents"
import { voucherHref } from "@/lib/voucher-links"

// ملفات الاستيراد: اعتماد مستندي + شحنة/بوليصة + جمارك + حاويات، مربوطة بطلبيات وفواتير/إرساليات المشتريات.
// التكلفة تُقرأ من الفواتير المرتبطة ومستندات «تحميل تكاليف الشحن والجمارك» عليها (lib/import-files.ts).

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const kg = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const STATUS: Record<string, { label: string; tone: string }> = {
  open: { label: "مفتوح", tone: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  shipped: { label: "تم الشحن", tone: "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200" },
  arrived: { label: "وصلت الشحنة", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200" },
  cleared: { label: "تم التخليص", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200" },
  closed: { label: "مغلق", tone: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200" },
  cancelled: { label: "ملغى", tone: "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-200" },
}
const NEXT: Record<string, string[]> = { open: ["shipped", "cancelled"], shipped: ["arrived", "open"], arrived: ["cleared", "shipped"], cleared: ["closed", "arrived"], closed: ["cleared"], cancelled: ["open"] }
const DOC_TYPES: Record<string, string> = { lc: "اعتماد مستندي", bl: "بوليصة شحن", invoice: "فاتورة المورد", packing: "قائمة التعبئة", origin: "شهادة منشأ", customs: "بيان جمركي", other: "أخرى" }
const VOUCHER_TYPE: Record<number, string> = { 17: "فاتورة مشتريات", 18: "إرسالية مشتريات" }
function Pill({ status }: { status: string }) {
  const info = STATUS[status] || STATUS.open
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${info.tone}`}>{tr(info.label)}</span>
}
const EMPTY = {
  id: 0, file_date: today(), supplier_account_id: "", origin_country: "", incoterm: "", lc_no: "", lc_bank: "", lc_amount: "", lc_currency_id: "", lc_open_date: "", lc_expiry_date: "",
  bl_no: "", shipping_line: "", vessel: "", port_loading: "", port_discharge: "", etd: "", eta: "", arrival_date: "", customs_declaration_no: "", customs_date: "", clearance_agent: "", notes: "",
  containers: [] as any[],
}
type Form = typeof EMPTY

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
  const [tab, setTab] = useState<"info" | "containers" | "links" | "attachments" | "costs">("info")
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
      apply(await response.json()); setTab("info")
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر فتح الملف")) } finally { setBusy("") }
  }
  const startNew = () => { setFile({ id: 0, status: "open", orders: [], vouchers: [], attachments: [], landed_docs: [], costs: null }); setForm({ ...EMPTY, containers: [] }); setTab("info"); setFormError(""); setConfirmDelete(false) }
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

  const filtered = useMemo(() => {
    const needle = normalizeArabicSearch(search)
    return rows.filter((row) => {
      if (statusFilter === "active" && ["closed", "cancelled"].includes(row.status)) return false
      if (!["active", "all"].includes(statusFilter) && row.status !== statusFilter) return false
      return !needle || normalizeArabicSearch(`${row.code} ${row.bl_no || ""} ${row.lc_no || ""} ${row.vessel || ""} ${row.supplier_name || ""}`).includes(needle)
    })
  }, [rows, search, statusFilter])

  const editable = !!file && !["closed", "cancelled"].includes(file.status) && (file.id ? canUpdate : canCreate)
  const F = ({ k, label, type = "text", ltr = false }: { k: keyof Form; label: string; type?: string; ltr?: boolean }) => (
    <div className="grid gap-1"><Label className="text-xs">{tr(label)}</Label>
      <Input type={type} dir={ltr ? "ltr" : undefined} disabled={!editable} value={str(form?.[k])} onChange={(event) => setForm((prev) => (prev ? { ...prev, [k]: event.target.value } : prev))} className="h-9" /></div>
  )
  const costs = file?.costs

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      {notice && <div role="status" className="fixed inset-x-0 top-4 z-[5000] mx-auto w-fit max-w-[90vw] rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 shadow-xl dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{notice}</div>}
      <VoucherListHero title={tr("ملفات الاستيراد")} category={tr("المشتريات")} icon={Ship} addLabel={tr("ملف استيراد جديد")}
        subtitle={tr("الاعتماد المستندي والبوليصة والحاويات والتخليص، مع تكلفة الشحنة للكيلو من الفواتير وتكاليف الشحن والجمارك")}
        onNew={canCreate ? startNew : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />
      {error && <FormErrorMessages error={error} />}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1"><Search className="absolute start-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث برقم الملف أو البوليصة أو الاعتماد أو السفينة أو المورد")} className="h-9 ps-8" /></div>
        <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="active">{tr("النشطة")}</option><option value="all">{tr("الكل")}</option>
          {Object.entries(STATUS).map(([key, info]) => <option key={key} value={key}>{tr(info.label)}</option>)}
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-muted/80 text-xs backdrop-blur"><tr>
            {["رقم الملف", "التاريخ", "المورد", "الاعتماد المستندي", "البوليصة", "السفينة", "الوصول المتوقع", "الحاويات", "الفواتير", "الحالة"].map((label) => <th key={label} className="px-2 py-2 text-start font-semibold">{tr(label)}</th>)}
          </tr></thead>
          <tbody>
            {loading && !rows.length && <tr><td colSpan={10} className="p-6 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>}
            {!loading && !filtered.length && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">{tr("لا توجد ملفات استيراد")}</td></tr>}
            {filtered.map((row) => (
              <tr key={row.id} onClick={() => void open(row.id)} className="cursor-pointer border-t hover:bg-muted/40">
                <td className="px-2 py-1.5 font-mono font-bold">{row.code}</td><td className="px-2 py-1.5">{row.file_date}</td><td className="px-2 py-1.5">{row.supplier_name || "—"}</td>
                <td className="px-2 py-1.5" dir="ltr">{row.lc_no || "—"}</td><td className="px-2 py-1.5" dir="ltr">{row.bl_no || "—"}</td><td className="px-2 py-1.5">{row.vessel || "—"}</td>
                <td className={`px-2 py-1.5 ${row.eta && row.eta < today() && ["open", "shipped"].includes(row.status) ? "font-bold text-rose-600" : ""}`}>{row.arrival_date || row.eta || "—"}</td>
                <td className="px-2 py-1.5">{row.containers_count}</td><td className="px-2 py-1.5">{row.vouchers_count}</td><td className="px-2 py-1.5"><Pill status={row.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={file !== null} onOpenChange={(value) => { if (!value) { setFile(null); setForm(null) } }}>
        <DialogContent className="flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-[1300px] flex-col gap-2 overflow-hidden rounded-2xl p-3 sm:p-4" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {file && form && (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b pb-2 pe-8">
                <DialogTitle className="text-lg font-bold">{file.id ? `${tr("ملف استيراد")} ${file.code}` : tr("ملف استيراد جديد")}</DialogTitle>
                {file.id > 0 && <Pill status={file.status} />}
                <div className="ms-auto flex flex-wrap gap-1.5">
                  {editable && <Button size="sm" onClick={() => void post({ action: "save", ...form }, tr("تم حفظ ملف الاستيراد"))} disabled={!!busy}>{busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ")}</Button>}
                  {file.id > 0 && canPost && (NEXT[file.status] || []).map((status) => (
                    <Button key={status} size="sm" variant="outline" onClick={() => void post({ action: "status", id: file.id, status }, tr("تم تغيير الحالة"))} disabled={!!busy}>{tr("إلى")}: {tr(STATUS[status].label)}</Button>
                  ))}
                  {file.id > 0 && canDelete && ["open", "cancelled"].includes(file.status) && <Button size="sm" variant="outline" className="text-rose-700" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" />{tr("حذف")}</Button>}
                </div>
              </div>
              {formError && <FormErrorMessages error={formError} />}
              {confirmDelete && (
                <div className="flex items-center gap-2 rounded-xl border-2 border-rose-300 bg-rose-50 p-2 dark:border-rose-800 dark:bg-rose-950/30">
                  <b className="text-sm">{tr("حذف ملف الاستيراد مع حاوياته ومرفقاته؟")}</b>
                  <Button size="sm" variant="destructive" onClick={() => void remove()} disabled={!!busy}>{tr("تأكيد")}</Button>
                  <Button size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>{tr("تراجع")}</Button>
                </div>
              )}
              <div className="flex gap-1 overflow-x-auto border-b">
                {([["info", "البيانات"], ["containers", `الحاويات (${form.containers.length})`], ["links", "الطلبيات والفواتير"], ["attachments", `المرفقات (${file.attachments?.length || 0})`], ["costs", "التكلفة"]] as const).map(([key, label]) => (
                  <button key={key} type="button" disabled={key !== "info" && key !== "containers" && !file.id} onClick={() => setTab(key)}
                    className={`whitespace-nowrap rounded-t-lg px-3 py-1.5 text-sm disabled:opacity-40 ${tab === key ? "border-b-2 border-primary font-bold text-primary" : "text-muted-foreground"}`}>{tr(label)}</button>
                ))}
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                {tab === "info" && (
                  <div className="space-y-3">
                    <fieldset className="grid gap-2 rounded-xl border p-3 sm:grid-cols-4"><legend className="px-1 text-xs font-bold">{tr("عام")}</legend>
                      {F({ k: "file_date", label: "تاريخ الملف", type: "date" })}
                      <div className="sm:col-span-2"><AutoCompleteAccount label={tr("المورد")} value={form.supplier_account_id} valueMode="id" disabled={!editable} onValueChange={(value: string) => setForm({ ...form, supplier_account_id: str(value) })}
                        leafOnly showCostCenterButton={false} showCostCenterDialog={false} requiredTypeValues={[2, 3, 5]} searchAllowedTypeValues={[2, 3, 5]} /></div>
                      {F({ k: "origin_country", label: "بلد المنشأ" })}
                      {F({ k: "incoterm", label: "شرط التسليم (FOB/CIF...)", ltr: true })}
                    </fieldset>
                    <fieldset className="grid gap-2 rounded-xl border p-3 sm:grid-cols-6"><legend className="px-1 text-xs font-bold">{tr("الاعتماد المستندي")}</legend>
                      {F({ k: "lc_no", label: "رقم الاعتماد", ltr: true })}{F({ k: "lc_bank", label: "البنك" })}{F({ k: "lc_amount", label: "المبلغ", type: "number" })}
                      <div className="grid gap-1"><Label className="text-xs">{tr("العملة")}</Label>
                        <select disabled={!editable} className="h-9 rounded-lg border bg-background px-2 text-sm" value={form.lc_currency_id} onChange={(event) => setForm({ ...form, lc_currency_id: event.target.value })}>
                          <option value="">—</option>{currencies.map((row) => <option key={row.id} value={row.id}>{row.name || row.code}</option>)}</select></div>
                      {F({ k: "lc_open_date", label: "تاريخ الفتح", type: "date" })}{F({ k: "lc_expiry_date", label: "تاريخ الانتهاء", type: "date" })}
                    </fieldset>
                    <fieldset className="grid gap-2 rounded-xl border p-3 sm:grid-cols-4"><legend className="px-1 text-xs font-bold">{tr("الشحن والبوليصة")}</legend>
                      {F({ k: "bl_no", label: "رقم البوليصة", ltr: true })}{F({ k: "shipping_line", label: "الخط الملاحي" })}{F({ k: "vessel", label: "السفينة" })}
                      {F({ k: "port_loading", label: "ميناء الشحن" })}{F({ k: "port_discharge", label: "ميناء الوصول" })}
                      {F({ k: "etd", label: "تاريخ الإبحار", type: "date" })}{F({ k: "eta", label: "الوصول المتوقع", type: "date" })}{F({ k: "arrival_date", label: "تاريخ الوصول الفعلي", type: "date" })}
                    </fieldset>
                    <fieldset className="grid gap-2 rounded-xl border p-3 sm:grid-cols-4"><legend className="px-1 text-xs font-bold">{tr("الجمارك")}</legend>
                      {F({ k: "customs_declaration_no", label: "رقم البيان الجمركي", ltr: true })}{F({ k: "customs_date", label: "تاريخ البيان", type: "date" })}{F({ k: "clearance_agent", label: "المخلّص الجمركي" })}
                    </fieldset>
                    {F({ k: "notes", label: "ملاحظات" })}
                  </div>
                )}
                {tab === "containers" && (
                  <div className="space-y-2">
                    {editable && <Button size="sm" variant="outline" onClick={() => setForm({ ...form, containers: [...form.containers, { container_no: "", size_type: "40HC", seal_no: "", packages: "", gross_weight_kg: "", net_weight_kg: "", notes: "" }] })}><Plus className="h-4 w-4" />{tr("إضافة حاوية")}</Button>}
                    <table className="w-full text-sm">
                      <thead className="bg-muted/60 text-xs"><tr>{["رقم الحاوية", "النوع", "رقم الختم", "الطرود", "الوزن القائم (كغ)", "الوزن الصافي (كغ)", "ملاحظات", ""].map((label, index) => <th key={index} className="px-2 py-1.5 text-start">{tr(label)}</th>)}</tr></thead>
                      <tbody>
                        {!form.containers.length && <tr><td colSpan={8} className="p-4 text-center text-muted-foreground">{tr("لا توجد حاويات")}</td></tr>}
                        {form.containers.map((row: any, index: number) => {
                          const set = (patch: any) => setForm({ ...form, containers: form.containers.map((item: any, i: number) => (i === index ? { ...item, ...patch } : item)) })
                          return (
                            <tr key={row.id || `n${index}`} className="border-t">
                              <td className="px-1 py-1"><Input dir="ltr" disabled={!editable} value={str(row.container_no)} onChange={(event) => set({ container_no: event.target.value.toUpperCase() })} className="h-8 w-36 font-mono" placeholder="MSCU1234567" /></td>
                              <td className="px-1 py-1"><select disabled={!editable} className="h-8 rounded-lg border bg-background px-1 text-sm" value={str(row.size_type)} onChange={(event) => set({ size_type: event.target.value })}>
                                {["20", "40", "40HC", "45", "LCL"].map((size) => <option key={size} value={size}>{size}</option>)}</select></td>
                              <td className="px-1 py-1"><Input dir="ltr" disabled={!editable} value={str(row.seal_no)} onChange={(event) => set({ seal_no: event.target.value })} className="h-8 w-28" /></td>
                              <td className="px-1 py-1"><Input type="number" disabled={!editable} value={str(row.packages)} onChange={(event) => set({ packages: event.target.value })} className="h-8 w-20" /></td>
                              <td className="px-1 py-1"><Input type="number" disabled={!editable} value={str(row.gross_weight_kg)} onChange={(event) => set({ gross_weight_kg: event.target.value })} className="h-8 w-28" /></td>
                              <td className="px-1 py-1"><Input type="number" disabled={!editable} value={str(row.net_weight_kg)} onChange={(event) => set({ net_weight_kg: event.target.value })} className="h-8 w-28" /></td>
                              <td className="px-1 py-1"><Input disabled={!editable} value={str(row.notes)} onChange={(event) => set({ notes: event.target.value })} className="h-8" /></td>
                              <td className="px-1 py-1">{editable && <button type="button" title={tr("حذف")} className="text-rose-600" onClick={() => setForm({ ...form, containers: form.containers.filter((_: any, i: number) => i !== index) })}><Trash2 className="h-4 w-4" /></button>}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    {editable && <p className="text-xs text-muted-foreground">{tr("تُحفظ الحاويات مع زر «حفظ» أعلاه.")}</p>}
                  </div>
                )}
                {tab === "links" && (
                  <div className="space-y-3">
                    <div className="grid gap-3 lg:grid-cols-2">
                      <div className="rounded-xl border p-2"><b className="text-sm">{tr("طلبيات المشتريات")}</b>
                        {!file.orders.length && <p className="p-2 text-xs text-muted-foreground">{tr("لا توجد")}</p>}
                        {file.orders.map((row: any) => (
                          <div key={row.link_id} className="flex items-center gap-2 border-t py-1 text-sm">
                            <span className="font-mono">{row.order_number}</span><span className="text-xs text-muted-foreground">{row.order_date?.slice(0, 10)} · {row.supplier_name}</span>
                            <span className="ms-auto">{money(row.total_amount)}</span>
                            {editable && <button type="button" title={tr("فك الربط")} className="text-rose-600" onClick={() => void post({ action: "unlink", id: file.id, link_id: row.link_id }, tr("تم فك الربط"))}><Unlink className="h-4 w-4" /></button>}
                          </div>
                        ))}
                      </div>
                      <div className="rounded-xl border p-2"><b className="text-sm">{tr("فواتير وإرساليات المشتريات")}</b>
                        {!file.vouchers.length && <p className="p-2 text-xs text-muted-foreground">{tr("لا توجد")}</p>}
                        {file.vouchers.map((row: any) => (
                          <div key={row.link_id} className={`flex items-center gap-2 border-t py-1 text-sm ${Number(row.status) === 3 ? "line-through opacity-50" : ""}`}>
                            <button type="button" className="font-mono text-sky-700 underline" onClick={() => window.open(voucherHref(Number(row.id), Number(row.vch_type), sessionStorage.getItem("active_company_id")), "_blank", "noopener,noreferrer")}>{row.vch_code}</button>
                            <span className="text-xs text-muted-foreground">{tr(VOUCHER_TYPE[row.vch_type] || "")} · {row.vch_date}</span>
                            <span className="ms-auto">{money(row.amount)} {row.currency_name || ""}</span>
                            {editable && <button type="button" title={tr("فك الربط")} className="text-rose-600" onClick={() => void post({ action: "unlink", id: file.id, link_id: row.link_id }, tr("تم فك الربط"))}><Unlink className="h-4 w-4" /></button>}
                          </div>
                        ))}
                      </div>
                    </div>
                    {editable && (
                      <div className="space-y-2 rounded-xl border-2 border-dashed p-2">
                        <div className="flex gap-2"><Input value={candidateSearch} onChange={(event) => setCandidateSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void findCandidates() }}
                          placeholder={tr("ابحث برقم الطلبية/الفاتورة أو اسم المورد (يُقيَّد بمورد الملف إن حُدد)")} className="h-9" />
                          <Button size="sm" variant="outline" onClick={() => void findCandidates()}><Search className="h-4 w-4" />{tr("بحث")}</Button></div>
                        {candidates && (
                          <div className="grid gap-2 lg:grid-cols-2">
                            <div>{candidates.orders.map((row) => <div key={`o${row.id}`} className="flex items-center gap-2 border-t py-1 text-sm"><span className="font-mono">{row.code}</span><span className="text-xs text-muted-foreground">{row.date?.slice(0, 10)} · {row.supplier_name}</span>
                              <Button size="sm" variant="ghost" className="ms-auto h-7" onClick={() => void link("order", row.id)}><Link2 className="h-4 w-4" />{tr("ربط")}</Button></div>)}
                              {!candidates.orders.length && <p className="text-xs text-muted-foreground">{tr("لا توجد طلبيات غير مربوطة")}</p>}</div>
                            <div>{candidates.vouchers.map((row) => <div key={`v${row.id}`} className="flex items-center gap-2 border-t py-1 text-sm"><span className="font-mono">{row.code}</span><span className="text-xs text-muted-foreground">{tr(VOUCHER_TYPE[row.vch_type] || "")} · {row.date} · {row.supplier_name}</span>
                              <Button size="sm" variant="ghost" className="ms-auto h-7" onClick={() => void link("voucher", row.id)}><Link2 className="h-4 w-4" />{tr("ربط")}</Button></div>)}
                              {!candidates.vouchers.length && <p className="text-xs text-muted-foreground">{tr("لا توجد فواتير غير مربوطة")}</p>}</div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {tab === "attachments" && (
                  <div className="space-y-2">
                    {canUpdate && (
                      <div className="flex flex-wrap items-center gap-2">
                        <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={docType} onChange={(event) => setDocType(event.target.value)}>
                          {Object.entries(DOC_TYPES).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}</select>
                        <input ref={uploadRef} type="file" className="hidden" onChange={(event) => void upload(event.target.files?.[0])} />
                        <Button size="sm" variant="outline" onClick={() => uploadRef.current?.click()} disabled={!!busy}>{busy === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}{tr("رفع مرفق (حتى 10 ميغابايت)")}</Button>
                      </div>
                    )}
                    {!file.attachments.length && <p className="text-sm text-muted-foreground">{tr("لا توجد مرفقات")}</p>}
                    {file.attachments.map((row: any) => (
                      <div key={row.id} className="flex items-center gap-2 border-t py-1.5 text-sm">
                        <span className="rounded bg-muted px-1.5 text-xs">{tr(DOC_TYPES[row.doc_type] || row.doc_type || "أخرى")}</span>
                        <a className="truncate text-sky-700 underline" href={`/api/purchasing/import-files?id=${file.id}&attachment=${row.id}`}>{row.file_name}</a>
                        <span className="text-xs text-muted-foreground">{(Number(row.size_bytes) / 1024).toFixed(0)} KB · {row.uploaded_by_name || ""}</span>
                        <a className="ms-auto" title={tr("تنزيل")} href={`/api/purchasing/import-files?id=${file.id}&attachment=${row.id}`}><Download className="h-4 w-4" /></a>
                        {canUpdate && <button type="button" title={tr("حذف")} className="text-rose-600" onClick={() => void post({ action: "attachment_delete", id: file.id, attachment_id: row.id }, tr("تم حذف المرفق"))}><Trash2 className="h-4 w-4" /></button>}
                      </div>
                    ))}
                  </div>
                )}
                {tab === "costs" && costs && (
                  <div className="space-y-3">
                    <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                      {[["قيمة البضاعة", money(costs.goods)], ["تكاليف الشحن والجمارك", money(costs.landed)], ["التكلفة الكلية", money(costs.total)],
                        ["نسبة التكاليف للبضاعة", costs.landed_pct == null ? "—" : `${costs.landed_pct}%`], ["الوزن (كغ)", kg(costs.weight_kg)], ["التكلفة للكيلو", costs.cost_per_kg == null ? "—" : money(costs.cost_per_kg)]].map(([label, value]) => (
                        <div key={label} className="rounded-xl border p-3"><div className="text-xs text-muted-foreground">{tr(label)}</div><div className="text-lg font-bold">{value}</div></div>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {tr("المبالغ بالعملة الأساسية، من الفواتير غير الملغاة المرتبطة بالملف. الوزن")}: {costs.weight_source === "containers" ? tr("صافي أوزان الحاويات") : costs.weight_source === "items" ? tr("أوزان الأصناف في الفواتير (لا أوزان حاويات)") : tr("غير متوفر")}
                      {costs.landed_per_kg != null && ` · ${tr("تكاليف الشحن للكيلو")}: ${money(costs.landed_per_kg)}`}
                    </p>
                    <div className="rounded-xl border p-2"><b className="text-sm">{tr("مستندات تحميل تكاليف الشحن والجمارك")}</b>
                      {!file.landed_docs.length && <p className="p-2 text-xs text-muted-foreground">{tr("لا توجد — أنشئ مستند تحميل تكاليف على فاتورة الملف ليُحمَّل على تكلفة الأصناف (التوزيع حسب الوزن متاح هناك).")}</p>}
                      {file.landed_docs.map((row: any) => (
                        <div key={row.id} className="flex items-center gap-2 border-t py-1 text-sm"><span className="font-mono">{row.code}</span><span className="text-xs text-muted-foreground">{row.doc_date} · {tr(row.method === "weight" ? "حسب الوزن" : row.method === "quantity" ? "حسب الكمية" : "حسب القيمة")}</span><span className="ms-auto">{money(row.total_amount)}</span></div>
                      ))}
                      <Button size="sm" variant="ghost" className="mt-1" onClick={() => openSectionWith("landed-costs", {})}>{tr("فتح تحميل تكاليف الشحن والجمارك")}</Button>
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
