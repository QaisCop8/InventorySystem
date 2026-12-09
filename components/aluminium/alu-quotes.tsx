"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, Ban, CheckCircle2, Copy, Edit, FileSignature, Loader2, PackageSearch, Plus, Printer, RefreshCw, RotateCcw, Search, Send, ShoppingCart, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { ALU_OPEN_QUOTE_KEY, ALU_PRICING_BASES } from "@/lib/aluminium-shared"
import { priceLine, quoteTotals } from "@/lib/alu-quote-calc"
import { openingSvg } from "@/lib/alu-drawing"

// عروض أسعار الألمنيوم: عرض من فتحات مشروع (تكلفة من معادلات الأنظمة) ⇐ تسعير بهامش أو بسعر للمتر/القطعة/الكغم
// ⇐ نقل/خصم/ضريبة ⇐ إرسال ⇐ اعتماد ⇐ طلبية مبيعات. المنطق في lib/aluminium-quotes.ts، والحساب الفوري lib/alu-quote-calc.ts.


type Line = Record<string, any> & { key: string }
type Header = {
  id: number; quote_date: string; valid_until: string; transport_amount: string; other_amount: string; other_label: string
  discount_percent: string; discount_amount: string; vat_percent: string; terms: string; notes: string
}
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const qty = (value: unknown, digits = 3) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: digits })
const dateOnly = (value: unknown) => str(value).slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
let keySeq = 0
const newKey = () => `l${Date.now()}_${++keySeq}`

const STATUS: Record<string, [string, string]> = {
  draft: ["مسودة", "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"],
  sent: ["مُرسل", "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200"],
  approved: ["معتمد", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"],
  rejected: ["مرفوض", "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200"],
  converting: ["قيد التحويل", "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200"],
  converted: ["محوَّل لطلبية", "bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-200"],
  superseded: ["مستبدل", "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"],
}
function StatusPill({ status }: { status: string }) {
  const [label, tone] = STATUS[status] || STATUS.draft
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{tr(label)}</span>
}
const quoteRef = (quote: any) => `${quote.quote_no}${Number(quote.revision) > 1 ? ` R${quote.revision}` : ""}`
const toHeader = (quote: any): Header => ({
  id: Number(quote.id), quote_date: dateOnly(quote.quote_date), valid_until: dateOnly(quote.valid_until), transport_amount: str(Number(quote.transport_amount)),
  other_amount: str(Number(quote.other_amount)), other_label: str(quote.other_label), discount_percent: str(Number(quote.discount_percent)),
  discount_amount: str(Number(quote.discount_amount)), vat_percent: str(Number(quote.vat_percent)), terms: str(quote.terms), notes: str(quote.notes),
})
const toLines = (quote: any): Line[] => (quote.lines || []).map((line: any) => ({
  ...line, key: newKey(), margin_percent: str(Number(line.margin_percent)), rate: line.rate === null || line.rate === undefined ? "" : str(Number(line.rate)),
  sale_product_id: str(line.sale_product_id), sale_label: line.sale_product_id ? `${str(line.sale_product_code)} - ${str(line.sale_product_name)}` : "",
  description: str(line.description), quantity: str(Number(line.quantity)), cost_total: str(Number(line.cost_total)),
}))
/** ما يُرسل للخادم ويُقارن لكشف التغييرات */
const payloadOf = (header: Header, lines: Line[]) => ({
  ...header,
  lines: lines.map((line) => ({
    id: line.id || undefined, line_type: line.line_type, description: line.description, sale_product_id: line.sale_product_id, pricing_basis: line.pricing_basis,
    margin_percent: line.margin_percent, rate: line.rate, ...(line.id ? {} : { quantity: line.quantity, cost_total: line.cost_total, ref_code: line.ref_code }),
  })),
})

export default function AluQuotes() {
  const can = useTransactionPermission()
  const canCreate = can("alu_quote", "create", true), canUpdate = can("alu_quote", "update", true), canDelete = can("alu_quote", "delete", true), canApprove = can("alu_quote", "post", true)
  const [rows, setRows] = useState<any[]>([])
  const [meta, setMeta] = useState<{ projects: any[]; warehouses: any[] }>({ projects: [], warehouses: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("open")
  const [notice, setNotice] = useState("")

  const [quote, setQuote] = useState<any>(null)
  const [header, setHeader] = useState<Header | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [formError, setFormError] = useState("")
  const [busy, setBusy] = useState("")
  const [pendingClose, setPendingClose] = useState<null | (() => void)>(null)
  const [prompt, setPrompt] = useState<null | { kind: "reject" | "draft" | "convert" | "delete" | "approve"; reason: string; warehouse_id: string }>(null)
  const [pickerLine, setPickerLine] = useState<string | null>(null)
  const [newFor, setNewFor] = useState<string | null>(null) // اختيار مشروع لعرض جديد
  const initialRef = useRef("")

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [list, metaResponse] = await Promise.all([fetch("/api/aluminium/quotes", { cache: "no-store" }), fetch("/api/aluminium/quotes?meta=1", { cache: "no-store" })])
      if (!list.ok) throw new Error(await errorText(list, tr("تعذر التحميل")))
      setRows((await list.json()).quotes || [])
      if (metaResponse.ok) setMeta(await metaResponse.json())
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 3500); return () => clearTimeout(timer) }, [notice])

  const filtered = useMemo(() => {
    const term = normalizeArabicSearch(search).trim()
    return rows.filter((row) => (statusFilter === "all" || (statusFilter === "open" ? !["superseded", "rejected"].includes(row.status) : row.status === statusFilter))
      && (!term || [row.quote_no, row.project_code, row.project_name, row.customer_name, row.sales_order_number].some((value) => normalizeArabicSearch(str(value)).includes(term))))
  }, [rows, search, statusFilter])

  const editable = Boolean(quote?.editable) && canUpdate
  const dirty = header !== null && JSON.stringify(payloadOf(header, lines)) !== initialRef.current
  useNavigationGuard(() => dirty, (continueNavigation) => { setPendingClose(() => () => { closeNow(); continueNavigation() }) })
  const currentIndex = quote ? filtered.findIndex((row) => Number(row.id) === Number(quote.id)) : -1

  const closeNow = () => { setQuote(null); setHeader(null); setLines([]); setPrompt(null) }
  const apply = (data: any) => {
    const nextHeader = toHeader(data), nextLines = toLines(data)
    initialRef.current = JSON.stringify(payloadOf(nextHeader, nextLines))
    setQuote(data); setHeader(nextHeader); setLines(nextLines); setFormError(""); setPrompt(null)
  }
  const openQuote = useCallback(async (id: number) => {
    try {
      const response = await fetch(`/api/aluminium/quotes?id=${id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر التحميل")))
      apply(await response.json())
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) }
  }, [])
  // فتح عرض أُنشئ من شاشة المشاريع
  useEffect(() => {
    const check = () => {
      const id = Number(sessionStorage.getItem(ALU_OPEN_QUOTE_KEY))
      if (id > 0) { sessionStorage.removeItem(ALU_OPEN_QUOTE_KEY); void openQuote(id); void load() }
    }
    check()
    window.addEventListener("alu-open-quote", check) // الشاشة مفتوحة مسبقاً في تبويب
    return () => window.removeEventListener("alu-open-quote", check)
  }, [openQuote, load])
  const guarded = (action: () => void) => { if (dirty) setPendingClose(() => action); else action() }
  const navigate = (where: "first" | "previous" | "next" | "last") => {
    if (!filtered.length) return
    let index = where === "first" ? 0 : where === "last" ? filtered.length - 1 : currentIndex
    if (where === "previous") index = currentIndex < 0 ? filtered.length - 1 : currentIndex - 1
    if (where === "next") { if (currentIndex < 0) return; index = currentIndex + 1 }
    const target = filtered[index]
    if (target) guarded(() => void openQuote(Number(target.id)))
  }

  const createQuote = async () => {
    if (!newFor) return
    setBusy("create")
    try {
      const response = await fetch("/api/aluminium/quotes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: Number(newFor) }) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ عرض السعر")))
      const data = await response.json()
      setNewFor(null); apply(data.quote); setNotice(tr("تم إنشاء العرض {0}", quoteRef(data.quote))); void load()
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر حفظ عرض السعر")) } finally { setBusy("") }
  }
  const save = async (markSent = false) => {
    if (!header || busy) return
    const problems: string[] = []
    if (header.valid_until && header.quote_date && header.valid_until < header.quote_date) problems.push(tr("تاريخ الصلاحية قبل تاريخ العرض"))
    for (const [index, line] of lines.entries()) {
      if (line.line_type === "extra" && !line.description.trim()) problems.push(tr("السطر الإضافي {0}: اكتب الوصف", String(index + 1)))
      if (line.rate !== "" && Number(line.rate) < 0) problems.push(tr("السطر {0}: السعر لا يكون سالباً", String(index + 1)))
    }
    if (Number(header.discount_percent) < 0 || Number(header.discount_percent) > 100) problems.push(tr("نسبة الخصم بين 0 و100"))
    if (problems.length) { setFormError(problems.join("\n")); return }
    setBusy("save"); setFormError("")
    try {
      const response = await fetch("/api/aluminium/quotes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payloadOf(header, lines), status: markSent ? "sent" : undefined }) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ عرض السعر")))
      apply((await response.json()).quote); setNotice(markSent ? tr("تم حفظ العرض وتعليمه «مُرسل»") : tr("تم حفظ العرض")); void load()
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر حفظ عرض السعر")) } finally { setBusy("") }
  }
  const action = async (name: string, extra: Record<string, unknown> = {}) => {
    if (!quote || busy) return
    if (dirty && ["recalc", "revise", "approve"].includes(name)) { setFormError(tr("احفظ التعديلات أولاً")); return }
    setBusy(name); setFormError("")
    try {
      const response = await fetch("/api/aluminium/quotes/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: quote.id, action: name, ...extra }) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تنفيذ الإجراء")))
      const data = await response.json()
      apply(data.quote)
      setNotice(name === "convert" ? tr("تم إنشاء طلبية المبيعات {0}", str(data.order?.order_number)) : name === "revise" ? tr("تم إنشاء المراجعة {0}", quoteRef(data.quote)) : tr("تمت العملية بنجاح"))
      void load()
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر تنفيذ الإجراء")) } finally { setBusy("") }
  }
  const removeQuote = async () => {
    if (!quote) return
    setBusy("delete")
    try {
      const response = await fetch(`/api/aluminium/quotes?id=${quote.id}`, { method: "DELETE" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حذف عرض السعر")))
      closeNow(); setNotice(tr("تم حذف العرض")); void load()
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر حذف عرض السعر")) } finally { setBusy(""); setPrompt(null) }
  }
  const printQuote = (internal: boolean) => { if (quote) window.open(`/api/aluminium/quotes/print?id=${quote.id}${internal ? "&cost=1" : ""}`, "_blank", "noopener") }

  const setH = (patch: Partial<Header>) => setHeader((current) => current && { ...current, ...patch })
  const setL = (key: string, patch: Partial<Line>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)))
  const priced = useMemo(() => lines.map((line) => { try { return priceLine(line) } catch { return { ...line, unit_price: 0, line_total: 0, effective_margin: null, effective_rate: 0 } } }), [lines])
  const totals = useMemo(() => (header ? quoteTotals(header, priced as any) : null), [header, priced])
  const [marginAll, setMarginAll] = useState("")
  const applyMarginAll = () => {
    const margin = marginAll
    if (margin.trim() === "" || !Number.isFinite(Number(margin))) return
    setLines((current) => current.map((line) => (line.line_type === "extra" ? line : { ...line, margin_percent: String(Number(margin)), rate: "" })))
  }
  const inputClass = "h-8 rounded-md px-2 font-mono text-xs"

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      {notice && <div role="status" className="fixed inset-x-0 top-4 z-[5000] mx-auto w-fit max-w-[90vw] rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 shadow-xl dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{notice}</div>}
      <VoucherListHero title={tr("عروض أسعار الألمنيوم")} category={tr("الألمنيوم")} icon={FileSignature} addLabel={tr("عرض سعر جديد")}
        subtitle={tr("عروض من فتحات المشاريع: التكلفة من معادلات الأنظمة، التسعير بهامش أو بسعر للمتر، الاعتماد والتحويل لطلبية مبيعات")}
        onNew={canCreate ? () => setNewFor("") : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />

      {newFor !== null && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border-2 border-sky-300 bg-sky-50/60 p-3 dark:border-sky-800 dark:bg-sky-950/20">
          <div className="grid min-w-64 flex-1 gap-1">
            <Label className="text-xs font-semibold">{tr("المشروع (يُنشأ العرض من كل فتحاته)")}</Label>
            <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={newFor} onChange={(event) => setNewFor(event.target.value)}>
              <option value="">{tr("اختر...")}</option>
              {meta.projects.map((project) => <option key={project.id} value={project.id} disabled={!project.openings_count}>{project.code} - {project.name}{project.customer_name ? ` (${project.customer_name})` : ""} — {project.openings_count} {tr("فتحة")}</option>)}
            </select>
          </div>
          <Button size="sm" className="h-9" disabled={!newFor || busy === "create"} onClick={() => void createQuote()}>{busy === "create" ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Plus className="me-1 h-4 w-4" />}{tr("إنشاء العرض")}</Button>
          <Button size="sm" variant="outline" className="h-9" onClick={() => setNewFor(null)}>{tr("إلغاء")}</Button>
        </div>
      )}

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث بالرقم أو المشروع أو العميل...")} className="h-10 rounded-xl ps-9 pe-9" />
          {search && <button type="button" onClick={() => setSearch("")} className="absolute end-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted" aria-label={tr("مسح")}><X className="h-3.5 w-3.5" /></button>}
        </div>
        <div className="flex flex-wrap gap-1 rounded-xl border bg-muted/40 p-1">
          {[["open", "الحالية"], ["all", "الكل"], ...Object.entries(STATUS).filter(([key]) => key !== "converting").map(([key, [label]]) => [key, label])].map(([key, label]) => (
            <button key={key} type="button" onClick={() => setStatusFilter(key)} className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${statusFilter === key ? "bg-background text-sky-700 shadow-sm dark:text-sky-300" : "text-muted-foreground hover:text-foreground"}`}>{tr(label)}</button>
          ))}
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}

      <div className="min-h-0 flex-1 overflow-auto">
        {loading && !rows.length ? <div className="grid h-40 place-items-center text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin" /></div>
          : !filtered.length ? (
            <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed bg-card/50 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"><FileSignature className="h-6 w-6" /></span>
              <p className="text-sm text-muted-foreground">{rows.length ? tr("لا توجد نتائج") : tr("لا توجد عروض أسعار بعد")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border bg-card shadow-sm">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-muted/70 backdrop-blur">
                  <tr>{[tr("رقم العرض"), tr("المشروع"), tr("العميل"), tr("التاريخ"), tr("صالح حتى"), tr("الحالة"), tr("الإجمالي"), tr("الربح"), tr("طلبية المبيعات")].map((label) => <th key={label} className="whitespace-nowrap px-4 py-3 text-start text-xs font-bold text-muted-foreground">{label}</th>)}<th className="w-14" /></tr>
                </thead>
                <tbody className="divide-y">
                  {filtered.map((row) => (
                    <tr key={row.id} className="group cursor-pointer transition hover:bg-sky-50/60 dark:hover:bg-sky-950/20" onDoubleClick={() => void openQuote(Number(row.id))}>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono font-semibold">{quoteRef(row)}</td>
                      <td className="px-4 py-2.5">{row.project_code} - {row.project_name}</td>
                      <td className="whitespace-nowrap px-4 py-2.5">{row.customer_name || "—"}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{dateOnly(row.quote_date)}</td>
                      <td className={`whitespace-nowrap px-4 py-2.5 tabular-nums ${row.valid_until && dateOnly(row.valid_until) < new Date().toISOString().slice(0, 10) && ["draft", "sent"].includes(row.status) ? "font-bold text-rose-600" : ""}`}>{dateOnly(row.valid_until) || "—"}</td>
                      <td className="px-4 py-2.5"><StatusPill status={row.status} /></td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-semibold tabular-nums">{money(row.grand_total)} {row.currency_code}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 tabular-nums">{money(Number(row.taxable_total) - Number(row.cost_total))}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono">{row.sales_order_number || "—"}</td>
                      <td className="px-2"><Button size="icon" variant="ghost" className="h-8 w-8 opacity-60 group-hover:opacity-100" onClick={() => void openQuote(Number(row.id))} title={tr("فتح")}><Edit className="h-4 w-4" /></Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>

      <Dialog open={quote !== null} onOpenChange={(open) => { if (!open) guarded(closeNow) }}>
        <DialogContent className="flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-[1400px] flex-col gap-0 overflow-hidden rounded-2xl p-0" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <UniversalToolbar
            currentRecord={currentIndex >= 0 ? currentIndex + 1 : filtered.length}
            totalRecords={filtered.length}
            isNewRecord={false}
            onSave={() => void save()}
            onDelete={() => setPrompt({ kind: "delete", reason: "", warehouse_id: "" })}
            onFirst={() => navigate("first")} onPrevious={() => navigate("previous")} onNext={() => navigate("next")} onLast={() => navigate("last")}
            isSaving={busy === "save"}
            canSave={editable && !busy}
            canDelete={canDelete && ["draft", "rejected"].includes(str(quote?.status))}
            isFirstRecord={currentIndex === 0}
            isLastRecord={currentIndex < 0 || currentIndex === filtered.length - 1}
          />
          {quote && header && (
            <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 pt-2 sm:px-4 sm:pb-4">
              <DialogTitle className="flex min-w-0 flex-wrap items-center gap-2 px-1 text-base">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-sky-600 text-white"><FileSignature className="h-4 w-4" /></span>
                <span className="font-mono">{quoteRef(quote)}</span><StatusPill status={quote.status} />
                <span className="truncate text-sm font-normal text-muted-foreground">{quote.project_code} - {quote.project_name} · {quote.customer_name}</span>
                {quote.sales_order_number && <span className="rounded-full bg-teal-100 px-2 py-0.5 text-xs font-bold text-teal-800">{tr("طلبية")} {quote.sales_order_number}</span>}
              </DialogTitle>

              {/* أزرار دورة العرض */}
              <div className="flex flex-wrap gap-1.5">
                {editable && quote.status === "draft" && <Button size="sm" variant="outline" className="h-8" disabled={!!busy} onClick={() => void save(true)}><Send className="me-1 h-3.5 w-3.5" />{tr("حفظ وتعليم «مُرسل»")}</Button>}
                {editable && <Button size="sm" variant="outline" className="h-8" disabled={!!busy} onClick={() => void action("recalc")} title={tr("تحديث المقاسات والتكلفة من فتحات المشروع ومعادلات الأنظمة وأسعار الشراء الحالية — يبقى التسعير")}>{busy === "recalc" ? <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="me-1 h-3.5 w-3.5" />}{tr("إعادة الحساب من الفتحات")}</Button>}
                {canApprove && ["draft", "sent"].includes(quote.status) && <Button size="sm" className="h-8 bg-emerald-600 hover:bg-emerald-700" disabled={!!busy} onClick={() => setPrompt({ kind: "approve", reason: "", warehouse_id: "" })}><CheckCircle2 className="me-1 h-3.5 w-3.5" />{tr("اعتماد")}</Button>}
                {canApprove && ["draft", "sent", "approved"].includes(quote.status) && <Button size="sm" variant="outline" className="h-8 text-rose-700" disabled={!!busy} onClick={() => setPrompt({ kind: "reject", reason: "", warehouse_id: "" })}><Ban className="me-1 h-3.5 w-3.5" />{tr("رفض")}</Button>}
                {canApprove && ["approved", "rejected", "sent"].includes(quote.status) && <Button size="sm" variant="outline" className="h-8" disabled={!!busy} onClick={() => setPrompt({ kind: "draft", reason: "", warehouse_id: "" })}><RotateCcw className="me-1 h-3.5 w-3.5" />{tr("إعادة لمسودة")}</Button>}
                {canApprove && quote.status === "approved" && <Button size="sm" className="h-8 bg-teal-600 hover:bg-teal-700" disabled={!!busy} onClick={() => setPrompt({ kind: "convert", reason: "", warehouse_id: meta.warehouses.length === 1 ? String(meta.warehouses[0].id) : "" })}><ShoppingCart className="me-1 h-3.5 w-3.5" />{tr("تحويل لطلبية مبيعات")}</Button>}
                {canCreate && !["converted", "converting", "superseded"].includes(quote.status) && <Button size="sm" variant="outline" className="h-8" disabled={!!busy} onClick={() => void action("revise")} title={tr("نسخة جديدة برقم مراجعة أعلى (مسودة) — الحالية تصبح «مستبدلة»")}><Copy className="me-1 h-3.5 w-3.5" />{tr("مراجعة جديدة")}</Button>}
                <span className="ms-auto flex gap-1.5">
                  <Button size="sm" variant="outline" className="h-8" onClick={() => printQuote(false)} disabled={dirty} title={dirty ? tr("احفظ التعديلات أولاً") : undefined}><Printer className="me-1 h-3.5 w-3.5" />{tr("طباعة للعميل")}</Button>
                  {canUpdate && <Button size="sm" variant="ghost" className="h-8" onClick={() => printQuote(true)} disabled={dirty}>{tr("نسخة داخلية بالتكلفة")}</Button>}
                </span>
              </div>

              <FormErrorMessages error={formError} />
              {prompt && (
                <div role="alertdialog" className={`flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold ${prompt.kind === "delete" || prompt.kind === "reject" ? "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100" : "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-100"}`}>
                  <span>{prompt.kind === "approve" ? tr("اعتماد العرض {0} بإجمالي {1}؟ بعد الاعتماد يُقفل العرض ويصبح المشروع «معتمد».", quoteRef(quote), `${money(quote.totals.grand_total)} ${str(quote.currency_code)}`)
                    : prompt.kind === "reject" ? tr("سبب رفض العرض:") : prompt.kind === "draft" ? tr("إعادة العرض لمسودة للتعديل؟") : prompt.kind === "delete" ? tr("حذف العرض {0} نهائياً؟", quoteRef(quote))
                    : tr("إنشاء طلبية مبيعات من العرض — سطر لكل فتحة بصنف البيع وسعر الوحدة. المستودع:")}</span>
                  {(prompt.kind === "reject" || prompt.kind === "draft") && <Input value={prompt.reason} onChange={(event) => setPrompt({ ...prompt, reason: event.target.value })} placeholder={prompt.kind === "reject" ? tr("السبب *") : tr("السبب (اختياري)")} className="h-8 max-w-xs rounded-lg bg-background" />}
                  {prompt.kind === "convert" && (
                    <select className="h-8 rounded-lg border bg-background px-2 text-sm" value={prompt.warehouse_id} onChange={(event) => setPrompt({ ...prompt, warehouse_id: event.target.value })}>
                      <option value="">{tr("اختر...")}</option>
                      {meta.warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code ? `${warehouse.code} - ` : ""}{warehouse.name}</option>)}
                    </select>
                  )}
                  <span className="ms-auto flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setPrompt(null)}>{tr("رجوع")}</Button>
                    <Button size="sm" disabled={!!busy || (prompt.kind === "reject" && !prompt.reason.trim()) || (prompt.kind === "convert" && !prompt.warehouse_id)}
                      className={prompt.kind === "delete" || prompt.kind === "reject" ? "bg-rose-600 hover:bg-rose-700" : ""}
                      onClick={() => prompt.kind === "delete" ? void removeQuote() : prompt.kind === "convert" ? void action("convert", { warehouse_id: Number(prompt.warehouse_id) }) : void action(prompt.kind, { reason: prompt.reason })}>
                      {busy ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : null}{tr("تأكيد")}
                    </Button>
                  </span>
                </div>
              )}
              {pendingClose && (
                <div role="alertdialog" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                  <span>{tr("توجد تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟")}</span>
                  <span className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setPendingClose(null)}>{tr("رجوع")}</Button>
                    <Button size="sm" className="bg-rose-600 hover:bg-rose-700" onClick={() => { const next = pendingClose; setPendingClose(null); next() }}>{tr("متابعة دون حفظ")}</Button>
                  </span>
                </div>
              )}
              {quote.status_reason && <p className="rounded-lg bg-muted px-3 py-1.5 text-xs">{tr("ملاحظة الحالة")}: {quote.status_reason}</p>}
              {quote.lines.some((line: any) => line.opening_changed) && editable && <p className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><AlertTriangle className="h-4 w-4" />{tr("بعض فتحات المشروع تغيّرت أو حُذفت بعد إنشاء العرض — اضغط «إعادة الحساب من الفتحات»")}</p>}

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-0.5">
                <div className="overflow-x-auto rounded-xl border">
                  <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-1.5">
                    <h4 className="text-sm font-bold">{tr("بنود العرض")}</h4>
                    {editable && <div className="flex gap-1">
                      <span className="flex items-center gap-1"><Input type="number" dir="ltr" value={marginAll} onChange={(event) => setMarginAll(event.target.value)} placeholder="%" className="h-7 w-16 text-xs" title={tr("نسبة الربح % لكل أسطر الفتحات (تلغي السعر المحدد)")} /><Button size="sm" variant="ghost" className="h-7 text-xs" disabled={marginAll.trim() === ""} onClick={applyMarginAll}>{tr("هامش موحّد")}</Button></span>
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setLines((current) => [...current, { key: newKey(), line_type: "extra", description: "", quantity: "1", rate: "0", margin_percent: "0", cost_total: "0", pricing_basis: "unit", sale_product_id: "", sale_label: "" }])}><Plus className="me-1 h-3.5 w-3.5" />{tr("بند إضافي")}</Button>
                    </div>}
                  </div>
                  <table className="w-full min-w-[1250px] text-xs">
                    <thead className="bg-muted/30">
                      <tr>{[tr("الفتحة"), "", tr("الوصف"), tr("المقاس"), tr("الكمية"), tr("م²"), tr("التكلفة"), tr("التسعير"), tr("ربح %"), tr("السعر"), tr("سعر الوحدة"), tr("الإجمالي"), tr("الهامش الفعلي"), tr("صنف البيع"), ""].map((label, index) => <th key={index} className="whitespace-nowrap px-2 py-2 text-start font-bold text-muted-foreground">{label}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y align-middle">
                      {lines.map((line, index) => {
                        const price = priced[index] as any
                        const extra = line.line_type === "extra"
                        const hasErrors = Number(line.calc_errors) > 0
                        return (
                          <tr key={line.key} className={hasErrors ? "bg-rose-50/70 dark:bg-rose-950/20" : line.opening_changed ? "bg-amber-50/60 dark:bg-amber-950/20" : ""}>
                            <td className="px-2 py-1.5 font-mono font-bold">{extra ? <span className="font-sans text-[10px] font-semibold text-muted-foreground">{tr("إضافي")}</span> : line.ref_code}
                              {hasErrors && <span className="block font-sans text-[10px] font-semibold text-rose-600" title={(line.breakdown?.errors || []).join("\n")}>{tr("خطأ حساب")}</span>}
                              {line.opening_changed && <span className="block font-sans text-[10px] font-semibold text-amber-700">{tr("الفتحة تغيّرت")}</span>}
                            </td>
                            <td className="w-14 px-1 py-1">{!extra && Number(line.width_mm) > 0 && <span className="block h-12 w-12" dangerouslySetInnerHTML={{ __html: openingSvg({ width_mm: Number(line.width_mm), height_mm: Number(line.height_mm), sashes: Number(line.sashes), kind: line.system_kind, box: 48 }).replace(/<text[^>]*>[^<]*<\/text>|<line[^>]*stroke="#667"[^>]*\/>/g, "") }} />}</td>
                            <td className="w-56 px-2 py-1.5"><Input value={line.description} disabled={!editable} onChange={(event) => setL(line.key, { description: event.target.value })} className="h-8 rounded-md text-xs" />
                              {!extra && <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{[line.location, line.color, line.glass_name].filter(Boolean).join(" · ")}</span>}</td>
                            <td className="whitespace-nowrap px-2 py-1.5 font-mono" dir="ltr">{extra ? "—" : `${qty(line.width_mm, 0)}×${qty(line.height_mm, 0)}`}</td>
                            <td className="w-16 px-2 py-1.5">{extra ? <Input type="number" dir="ltr" min={0} value={line.quantity} disabled={!editable} onChange={(event) => setL(line.key, { quantity: event.target.value })} className={inputClass} /> : <span className="tabular-nums">{qty(line.quantity)}</span>}</td>
                            <td className="px-2 py-1.5 tabular-nums">{extra ? "—" : qty(line.area_m2)}</td>
                            <td className="w-24 px-2 py-1.5 tabular-nums" title={extra ? undefined : tr("مواد {0} + تصنيع {1} + عمالة {2} + تركيب {3}", money(line.breakdown?.materials), money(line.breakdown?.manufacturing), money(line.breakdown?.labor), money(line.breakdown?.installation))}>
                              {extra ? <Input type="number" dir="ltr" min={0} value={line.cost_total} disabled={!editable} onChange={(event) => setL(line.key, { cost_total: event.target.value })} className={inputClass} /> : money(line.cost_total)}</td>
                            <td className="w-28 px-2 py-1.5">{extra ? <span className="text-muted-foreground">{tr("بالقطعة")}</span> : (
                              <select className="h-8 w-full rounded-md border bg-background px-1 text-xs disabled:opacity-60" value={line.pricing_basis} disabled={!editable} onChange={(event) => setL(line.key, { pricing_basis: event.target.value })}>
                                {ALU_PRICING_BASES.map((basis) => <option key={basis.value} value={basis.value}>{tr(basis.label)}</option>)}
                              </select>)}</td>
                            <td className="w-20 px-2 py-1.5">{extra ? "—" : <Input type="number" dir="ltr" value={line.margin_percent} disabled={!editable || line.rate !== ""} title={line.rate !== "" ? tr("امسح السعر للتسعير بالهامش") : undefined} onChange={(event) => setL(line.key, { margin_percent: event.target.value })} className={inputClass} />}</td>
                            <td className="w-24 px-2 py-1.5"><Input type="number" dir="ltr" min={0} value={line.rate} disabled={!editable} placeholder={extra ? "0" : qty(price.effective_rate, 2)} onChange={(event) => setL(line.key, { rate: event.target.value })} className={inputClass} title={extra ? tr("سعر القطعة") : tr("سعر لكل {0} — فارغ = بالهامش", tr(ALU_PRICING_BASES.find((basis) => basis.value === line.pricing_basis)?.label || ""))} /></td>
                            <td className="px-2 py-1.5 tabular-nums">{money(price.unit_price)}</td>
                            <td className="px-2 py-1.5 font-semibold tabular-nums">{money(price.line_total)}</td>
                            <td className={`px-2 py-1.5 tabular-nums ${price.effective_margin != null && price.effective_margin < 0 ? "font-bold text-rose-600" : ""}`}>{price.effective_margin == null ? "—" : `${qty(price.effective_margin, 1)}%`}</td>
                            <td className="w-44 px-2 py-1.5">
                              <button type="button" disabled={!editable} onClick={() => setPickerLine(line.key)} className={`flex h-8 w-full items-center gap-1 rounded-md border px-1.5 text-start ${line.sale_product_id ? "bg-background" : "border-dashed border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"}`}>
                                <PackageSearch className="h-3 w-3 shrink-0 opacity-60" /><span className="truncate">{line.sale_label || tr("اختر...")}</span>
                              </button>
                            </td>
                            <td className="px-1 py-1.5">{editable && extra && <Button size="icon" variant="ghost" className="h-7 w-7 text-rose-600" onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))} title={tr("حذف")}><Trash2 className="h-3.5 w-3.5" /></Button>}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="grid gap-3 xl:grid-cols-[1fr_360px]">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border p-3 md:grid-cols-4">
                    <div className="grid gap-1"><Label className="text-xs text-muted-foreground">{tr("تاريخ العرض")}</Label><Input type="date" value={header.quote_date} disabled={!editable} onChange={(event) => setH({ quote_date: event.target.value })} className="h-9" /></div>
                    <div className="grid gap-1"><Label className="text-xs text-muted-foreground">{tr("صالح حتى")}</Label><Input type="date" value={header.valid_until} disabled={!editable} onChange={(event) => setH({ valid_until: event.target.value })} className="h-9" /></div>
                    <div className="grid gap-1"><Label className="text-xs text-muted-foreground">{tr("النقل")}</Label><Input type="number" dir="ltr" min={0} value={header.transport_amount} disabled={!editable} onChange={(event) => setH({ transport_amount: event.target.value })} className="h-9 font-mono" /></div>
                    <div className="grid gap-1"><Label className="text-xs text-muted-foreground">{tr("الضريبة %")}</Label><Input type="number" dir="ltr" min={0} value={header.vat_percent} disabled={!editable} onChange={(event) => setH({ vat_percent: event.target.value })} className="h-9 font-mono" /></div>
                    <div className="grid gap-1"><Label className="text-xs text-muted-foreground">{tr("مصاريف أخرى — البيان")}</Label><Input value={header.other_label} disabled={!editable} placeholder={tr("مثل: رافعة")} onChange={(event) => setH({ other_label: event.target.value })} className="h-9" /></div>
                    <div className="grid gap-1"><Label className="text-xs text-muted-foreground">{tr("مصاريف أخرى — المبلغ")}</Label><Input type="number" dir="ltr" min={0} value={header.other_amount} disabled={!editable} onChange={(event) => setH({ other_amount: event.target.value })} className="h-9 font-mono" /></div>
                    <div className="grid gap-1"><Label className="text-xs text-muted-foreground">{tr("خصم %")}</Label><Input type="number" dir="ltr" min={0} max={100} value={header.discount_percent} disabled={!editable} onChange={(event) => setH({ discount_percent: event.target.value })} className="h-9 font-mono" /></div>
                    <div className="grid gap-1"><Label className="text-xs text-muted-foreground">{tr("خصم مبلغ")}</Label><Input type="number" dir="ltr" min={0} value={header.discount_amount} disabled={!editable} onChange={(event) => setH({ discount_amount: event.target.value })} className="h-9 font-mono" /></div>
                    <div className="col-span-2 grid gap-1"><Label className="text-xs text-muted-foreground">{tr("الشروط (تظهر في الطباعة)")}</Label><Textarea rows={3} value={header.terms} disabled={!editable} onChange={(event) => setH({ terms: event.target.value })} /></div>
                    <div className="col-span-2 grid gap-1"><Label className="text-xs text-muted-foreground">{tr("ملاحظات")}</Label><Textarea rows={3} value={header.notes} disabled={!editable} onChange={(event) => setH({ notes: event.target.value })} /></div>
                  </div>
                  {totals && (
                    <div className="rounded-xl border p-3 text-sm">
                      {[[tr("مجموع البنود"), totals.lines_total], [tr("النقل"), header.transport_amount], [header.other_label || tr("مصاريف أخرى"), header.other_amount], [tr("الخصم"), -totals.discount_total], [tr("الصافي قبل الضريبة"), totals.taxable_total], [tr("الضريبة"), totals.vat_amount]].map(([label, value]) => (
                        <div key={String(label)} className="flex justify-between py-1"><span className="text-muted-foreground">{label}</span><span className="font-mono tabular-nums">{money(value)}</span></div>
                      ))}
                      <div className="mt-1 flex justify-between border-t-2 pt-2 text-lg font-extrabold text-sky-700 dark:text-sky-300"><span>{tr("الإجمالي")}</span><span className="font-mono tabular-nums">{money(totals.grand_total)} {quote.currency_code}</span></div>
                      {canUpdate && (
                        <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-muted/50 p-2 text-center text-[11px]">
                          <div><p className="text-muted-foreground">{tr("التكلفة")}</p><p className="font-mono font-bold">{money(totals.cost_total)}</p></div>
                          <div><p className="text-muted-foreground">{tr("الربح")}</p><p className={`font-mono font-bold ${totals.profit < 0 ? "text-rose-600" : "text-emerald-700 dark:text-emerald-300"}`}>{money(totals.profit)}</p></div>
                          <div><p className="text-muted-foreground">{tr("الهامش")}</p><p className="font-mono font-bold">{totals.cost_total ? `${qty(totals.profit / totals.cost_total * 100, 1)}%` : "—"}</p></div>
                        </div>
                      )}
                      {quote.approved_at && <p className="mt-2 text-[11px] text-muted-foreground">{tr("اعتمده")} {quote.approved_by_name || ""} · {str(quote.approved_at).replace("T", " ").slice(0, 16)}</p>}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ProductSearchPopup
        visible={pickerLine !== null}
        onClose={() => setPickerLine(null)}
        onSelect={(products) => { const picked = products[0]; const key = pickerLine; setPickerLine(null); if (key && picked?.id) setL(key, { sale_product_id: str(picked.id), sale_label: `${picked.product_code} - ${picked.product_name}` }) }}
        priceCategoryId={1}
        ShowSelect={false}
        searchText=""
        productTypes={[1]}
        selectBaseProduct
        title={tr("اختيار صنف البيع")}
      />
    </div>
  )
}
