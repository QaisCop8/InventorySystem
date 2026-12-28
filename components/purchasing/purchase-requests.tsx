"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Award, Ban, CheckCircle2, ClipboardList, Edit, ExternalLink, Loader2, Plus, RefreshCw, RotateCcw, Save, Search, Send, ShoppingCart, Trash2, X, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { useSectionIntent } from "@/lib/section-intents"

// طلبات الشراء: طلب ⇐ اعتماد ⇐ عروض الموردين ⇐ مقارنة وترسية لكل سطر ⇐ طلبية مشتريات لكل مورد (شاشة الطلبيات الموجودة
// تُفتح معبّأة، والمرجع = رقم الطلب). المنطق lib/purchase-requests.ts.

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const qty = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: "مسودة", tone: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  submitted: { label: "مُقدَّم للاعتماد", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200" },
  approved: { label: "معتمد", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200" },
  rejected: { label: "مرفوض", tone: "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200" },
  ordered: { label: "صدرت طلبياته", tone: "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100" },
  closed: { label: "مغلق", tone: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200" },
  cancelled: { label: "ملغى", tone: "bg-rose-50 text-rose-600 dark:bg-rose-950/30 dark:text-rose-300" },
}
const SOURCE: Record<string, string> = { manual: "يدوي", alu_work_order: "أمر تصنيع ألمنيوم", planning: "تخطيط المشتريات" }
function Pill({ status }: { status: string }) {
  const info = STATUS[status] || STATUS.draft
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${info.tone}`}>{tr(info.label)}</span>
}
type Line = { id?: number; product_id: number; product_code: string; product_name: string; unit_id?: number | null; unit_name?: string; quantity: string; notes: string }
type Header = { id: number; req_date: string; needed_date: string; warehouse_id: string; notes: string; lines: Line[] }
type QuoteDraft = { id: number; supplier_account_id: string; quote_ref: string; quote_date: string; valid_until: string; lead_days: string; payment_terms: string; notes: string; prices: Record<number, { unit_price: string; quantity: string; lead_days: string }> }
type Prompt = { action: "reject" | "cancel" | "delete" | "quote_delete"; reason: string; quote_id?: number }

export default function PurchaseRequests() {
  const can = useTransactionPermission()
  const canCreate = can("purchase_request", "create", true), canUpdate = can("purchase_request", "update", true), canDelete = can("purchase_request", "delete", true), canApprove = can("purchase_request", "post", true)
  const canQuoteCreate = can("supplier_quote", "create", true), canQuoteUpdate = can("supplier_quote", "update", true), canQuoteDelete = can("supplier_quote", "delete", true), canAward = can("supplier_quote", "post", true)
  const [rows, setRows] = useState<any[]>([])
  const [warehouses, setWarehouses] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("open")
  const [request, setRequest] = useState<any>(null)
  const [header, setHeader] = useState<Header | null>(null)
  const [tab, setTab] = useState<"lines" | "quotes" | "compare">("lines")
  const [busy, setBusy] = useState("")
  const [formError, setFormError] = useState("")
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [picker, setPicker] = useState(false)
  const [quote, setQuote] = useState<QuoteDraft | null>(null)

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(""), 2500) }
  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [list, meta] = await Promise.all([fetch("/api/purchasing/requests", { cache: "no-store" }), fetch("/api/purchasing/requests?meta=1", { cache: "no-store" })])
      if (!list.ok) throw new Error(await errorText(list, tr("تعذر تحميل طلبات الشراء")))
      setRows((await list.json()).requests || [])
      if (meta.ok) setWarehouses((await meta.json()).warehouses || [])
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر تحميل طلبات الشراء")) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  // فتح طلب محدد من شاشة أخرى (مثل «طلب شراء للنواقص» في أوامر تصنيع الألمنيوم)
  useSectionIntent<{ open_id: number }>("purchase-requests", (data) => { if (Number(data?.open_id) > 0) void open(Number(data.open_id)) })

  const applyRequest = (data: any) => {
    setRequest(data)
    setHeader({ id: data.id, req_date: str(data.req_date), needed_date: str(data.needed_date), warehouse_id: str(data.warehouse_id), notes: str(data.notes),
      lines: (data.lines || []).map((line: any) => ({ id: line.id, product_id: line.product_id, product_code: line.product_code, product_name: line.product_name, unit_id: line.unit_id, unit_name: line.unit_name, quantity: str(Number(line.quantity)), notes: str(line.notes) })) })
  }
  const open = async (id: number) => {
    setBusy("open"); setFormError(""); setPrompt(null); setQuote(null)
    try {
      const response = await fetch(`/api/purchasing/requests?id=${id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر فتح الطلب")))
      const data = await response.json()
      applyRequest(data)
      setTab(["approved", "ordered", "closed"].includes(data.status) ? "compare" : "lines")
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر فتح الطلب")) } finally { setBusy("") }
  }
  const startNew = () => {
    setRequest({ id: 0, status: "draft", lines: [], quotes: [], orders: [], comparison: { best: {}, totals: {} } })
    setHeader({ id: 0, req_date: today(), needed_date: "", warehouse_id: "", notes: "", lines: [] })
    setTab("lines"); setFormError(""); setPrompt(null); setQuote(null)
  }
  const post = async (body: Record<string, unknown>, okText: string) => {
    setBusy(String(body.action)); setFormError("")
    try {
      const response = await fetch("/api/purchasing/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تنفيذ العملية")))
      const data = await response.json()
      if (data.request) applyRequest(data.request)
      flash(okText); void load()
      return data
    } catch (err) { setFormError(err instanceof Error ? err.message : tr("تعذر تنفيذ العملية")); return null } finally { setBusy("") }
  }
  const save = async (submit = false) => {
    if (!header) return
    const lines = header.lines.map((line) => ({ id: line.id, product_id: line.product_id, unit_id: line.unit_id, quantity: line.quantity, notes: line.notes }))
    const data = await post({ action: "save", id: header.id, req_date: header.req_date, needed_date: header.needed_date, warehouse_id: header.warehouse_id, notes: header.notes, lines, submit }, tr("تم حفظ طلب الشراء"))
    if (data && submit && header.id) await post({ action: "submit", id: header.id }, tr("تم تقديم الطلب للاعتماد"))
  }
  const runPrompt = async () => {
    if (!prompt || !request) return
    if (prompt.action === "delete") {
      setBusy("delete")
      const response = await fetch(`/api/purchasing/requests?id=${request.id}`, { method: "DELETE" })
      setBusy("")
      if (!response.ok) { setFormError(await errorText(response, tr("تعذر حذف طلب الشراء"))); return }
      setPrompt(null); setRequest(null); setHeader(null); flash(tr("تم حذف طلب الشراء")); void load(); return
    }
    if (prompt.action === "quote_delete") { if (await post({ action: "quote_delete", quote_id: prompt.quote_id }, tr("تم حذف العرض"))) setPrompt(null); return }
    if (await post({ action: prompt.action, id: request.id, reason: prompt.reason }, prompt.action === "reject" ? tr("تم رفض الطلب") : tr("تم إلغاء الطلب"))) setPrompt(null)
  }

  const startQuote = (existing?: any) => {
    const prices: QuoteDraft["prices"] = {}
    for (const line of request?.lines || []) {
      const offer = existing?.lines?.find((row: any) => Number(row.request_line_id) === Number(line.id))
      prices[line.id] = { unit_price: offer ? str(Number(offer.unit_price)) : "", quantity: offer?.quantity == null ? "" : str(Number(offer.quantity)), lead_days: str(offer?.lead_days) }
    }
    setQuote({ id: existing?.id || 0, supplier_account_id: str(existing?.supplier_account_id), quote_ref: str(existing?.quote_ref), quote_date: str(existing?.quote_date) || today(),
      valid_until: str(existing?.valid_until), lead_days: str(existing?.lead_days), payment_terms: str(existing?.payment_terms), notes: str(existing?.notes), prices })
  }
  const saveQuote = async () => {
    if (!quote || !request) return
    const lines = Object.entries(quote.prices).filter(([, value]) => value.unit_price !== "").map(([lineId, value]) => ({ request_line_id: Number(lineId), ...value }))
    if (await post({ action: "quote_save", quote: { ...quote, request_id: request.id, lines } }, tr("تم حفظ عرض المورد"))) setQuote(null)
  }
  const award = (requestLineId: number, quoteLineId: number | null) => post({ action: "award", id: request.id, awards: [{ request_line_id: requestLineId, quote_line_id: quoteLineId }] }, tr("تم تحديث الترسية"))
  const createOrder = async (supplierAccountId: number) => {
    const data = await post({ action: "po_draft", id: request.id, supplier_account_id: supplierAccountId }, tr("تُفتح طلبية المشتريات في نافذة جديدة — احفظها هناك"))
    if (!data?.draft) return
    const token = `purchase-request-${Date.now()}-${Math.random().toString(36).slice(2)}`
    localStorage.setItem(token, JSON.stringify({ created_at: Date.now(), ...data.draft }))
    window.open(`/?section=purchase-orders&new=1&purchase_prefill=${encodeURIComponent(token)}`, "_blank", "noopener,noreferrer")
  }

  const filtered = useMemo(() => {
    const needle = normalizeArabicSearch(search)
    return rows.filter((row) => {
      if (statusFilter === "open" && ["closed", "cancelled", "rejected"].includes(row.status)) return false
      if (statusFilter !== "open" && statusFilter !== "all" && row.status !== statusFilter) return false
      return !needle || normalizeArabicSearch(`${row.code} ${row.warehouse_name || ""} ${row.requested_by_name || ""} ${row.source_ref || ""}`).includes(needle)
    })
  }, [rows, search, statusFilter])

  const editable = !!request && ["draft", "submitted"].includes(request.status) && (request.id ? canUpdate : canCreate)
  const quotable = !!request && ["approved", "ordered"].includes(request.status)
  // لكل مورد: الأسطر المُرسّاة عليه وقيمتها، وهل صدرت طلبيته
  const suppliers = useMemo(() => {
    if (!request) return []
    return (request.quotes || []).map((q: any) => {
      const awarded = (request.lines || []).filter((line: any) => (q.lines || []).some((offer: any) => Number(offer.id) === Number(line.awarded_quote_line_id)))
      const total = awarded.reduce((sum: number, line: any) => {
        const offer = q.lines.find((row: any) => Number(row.id) === Number(line.awarded_quote_line_id))
        return sum + Number(offer.unit_price) * Number(offer.quantity ?? line.quantity)
      }, 0)
      const order = (request.orders || []).find((row: any) => Number(row.supplier_account_id) === Number(q.supplier_account_id))
      return { quote: q, awarded: awarded.length, total, order }
    })
  }, [request])

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      {notice && <div role="status" className="fixed inset-x-0 top-4 z-[5000] mx-auto w-fit max-w-[90vw] rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 shadow-xl dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{notice}</div>}
      <VoucherListHero title={tr("طلبات الشراء")} category={tr("المشتريات")} icon={ClipboardList} addLabel={tr("طلب شراء جديد")}
        subtitle={tr("طلب ⇐ اعتماد ⇐ عروض الموردين ⇐ مقارنة وترسية ⇐ طلبية مشتريات لكل مورد")}
        onNew={canCreate ? startNew : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />
      {error && <FormErrorMessages error={error} />}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1"><Search className="absolute start-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث برقم الطلب أو المستودع أو مقدم الطلب")} className="h-9 ps-8" /></div>
        <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="open">{tr("المفتوحة")}</option><option value="all">{tr("الكل")}</option>
          {Object.entries(STATUS).map(([key, info]) => <option key={key} value={key}>{tr(info.label)}</option>)}
        </select>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-muted/80 text-xs backdrop-blur"><tr className="text-start">
            {["رقم الطلب", "التاريخ", "تاريخ الحاجة", "المستودع", "المصدر", "الأسطر", "العروض", "المُرسّى", "مقدم الطلب", "الحالة"].map((label) => <th key={label} className="px-2 py-2 text-start font-semibold">{tr(label)}</th>)}
          </tr></thead>
          <tbody>
            {loading && !rows.length && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>}
            {!loading && !filtered.length && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">{tr("لا توجد طلبات شراء")}</td></tr>}
            {filtered.map((row) => (
              <tr key={row.id} onClick={() => void open(row.id)} className="cursor-pointer border-t hover:bg-muted/40">
                <td className="px-2 py-1.5 font-mono font-bold">{row.code}</td><td className="px-2 py-1.5">{row.req_date}</td>
                <td className={`px-2 py-1.5 ${row.needed_date && row.needed_date < today() && ["draft", "submitted", "approved"].includes(row.status) ? "font-bold text-rose-600" : ""}`}>{row.needed_date || "—"}</td>
                <td className="px-2 py-1.5">{row.warehouse_name || "—"}</td><td className="px-2 py-1.5">{tr(SOURCE[row.source] || row.source)}{row.source_ref ? ` · ${row.source_ref}` : ""}</td>
                <td className="px-2 py-1.5">{row.lines_count}</td><td className="px-2 py-1.5">{row.quotes_count}</td><td className="px-2 py-1.5">{row.awarded_count}/{row.lines_count}</td>
                <td className="px-2 py-1.5">{row.requested_by_name || "—"}</td><td className="px-2 py-1.5"><Pill status={row.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={request !== null} onOpenChange={(value) => { if (!value) { setRequest(null); setHeader(null) } }}>
        <DialogContent className="txn-labels flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-[1400px] flex-col gap-2 overflow-hidden rounded-2xl p-3 sm:p-4" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {request && header && (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b pb-2 pe-8">
                <DialogTitle className="text-lg font-bold">{request.id ? `${tr("طلب شراء")} ${request.code}` : tr("طلب شراء جديد")}</DialogTitle>
                {request.id > 0 && <Pill status={request.status} />}
                {request.status_reason && <span className="text-xs text-rose-600">{tr("السبب")}: {request.status_reason}</span>}
                {request.approved_by_name && <span className="text-xs text-muted-foreground">{tr("اعتمده")}: {request.approved_by_name}</span>}
                <div className="ms-auto flex flex-wrap gap-1.5">
                  {editable && <Button size="sm" onClick={() => void save(false)} disabled={!!busy}>{busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ")}</Button>}
                  {editable && request.status === "draft" && <Button size="sm" variant="outline" onClick={() => void save(true)} disabled={!!busy}><Send className="h-4 w-4" />{tr("حفظ وتقديم للاعتماد")}</Button>}
                  {request.id > 0 && canApprove && ["draft", "submitted"].includes(request.status) && <>
                    <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => void post({ action: "approve", id: request.id }, tr("تم اعتماد الطلب"))} disabled={!!busy}><CheckCircle2 className="h-4 w-4" />{tr("اعتماد")}</Button>
                    <Button size="sm" variant="outline" className="text-rose-700" onClick={() => setPrompt({ action: "reject", reason: "" })} disabled={!!busy}><XCircle className="h-4 w-4" />{tr("رفض")}</Button></>}
                  {request.id > 0 && canApprove && ["rejected", "approved"].includes(request.status) && <Button size="sm" variant="outline" onClick={() => void post({ action: "reopen", id: request.id }, tr("أُعيد الطلب لمسودة"))} disabled={!!busy}><RotateCcw className="h-4 w-4" />{tr("إعادة فتح")}</Button>}
                  {request.id > 0 && canUpdate && quotable && <Button size="sm" variant="outline" onClick={() => void post({ action: "close", id: request.id }, tr("تم إغلاق الطلب"))} disabled={!!busy}><X className="h-4 w-4" />{tr("إغلاق الطلب")}</Button>}
                  {request.id > 0 && canUpdate && !["ordered", "closed", "cancelled"].includes(request.status) && <Button size="sm" variant="outline" onClick={() => setPrompt({ action: "cancel", reason: "" })} disabled={!!busy}><Ban className="h-4 w-4" />{tr("إلغاء الطلب")}</Button>}
                  {request.id > 0 && canDelete && ["draft", "rejected", "cancelled"].includes(request.status) && <Button size="sm" variant="outline" className="text-rose-700" onClick={() => setPrompt({ action: "delete", reason: "" })} disabled={!!busy}><Trash2 className="h-4 w-4" />{tr("حذف")}</Button>}
                </div>
              </div>
              {formError && <FormErrorMessages error={formError} />}
              {prompt && (
                <div className="flex flex-wrap items-end gap-2 rounded-xl border-2 border-rose-300 bg-rose-50 p-2 dark:border-rose-800 dark:bg-rose-950/30">
                  <b className="text-sm">{prompt.action === "delete" ? tr("حذف طلب الشراء نهائياً؟") : prompt.action === "quote_delete" ? tr("حذف عرض المورد؟") : prompt.action === "reject" ? tr("سبب الرفض") : tr("سبب الإلغاء")}</b>
                  {["reject", "cancel"].includes(prompt.action) && <Input autoFocus value={prompt.reason} onChange={(event) => setPrompt({ ...prompt, reason: event.target.value })} className="h-9 max-w-md flex-1" />}
                  <Button size="sm" variant="destructive" onClick={() => void runPrompt()} disabled={!!busy}>{tr("تأكيد")}</Button>
                  <Button size="sm" variant="outline" onClick={() => setPrompt(null)}>{tr("تراجع")}</Button>
                </div>
              )}

              <div className="grid gap-2 sm:grid-cols-4">
                <div className="grid gap-1"><Label className="text-xs">{tr("تاريخ الطلب")}</Label><Input type="date" disabled={!editable} value={header.req_date} onChange={(event) => setHeader({ ...header, req_date: event.target.value })} className="h-9" /></div>
                <div className="grid gap-1"><Label className="text-xs">{tr("تاريخ الحاجة")}</Label><Input type="date" disabled={!editable} value={header.needed_date} onChange={(event) => setHeader({ ...header, needed_date: event.target.value })} className="h-9" /></div>
                <div className="grid gap-1"><Label className="text-xs">{tr("مستودع الاستلام")}</Label>
                  <select disabled={!editable} className="h-9 rounded-lg border bg-background px-2 text-sm" value={header.warehouse_id} onChange={(event) => setHeader({ ...header, warehouse_id: event.target.value })}>
                    <option value="">{tr("اختر...")}</option>{warehouses.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>
                <div className="grid gap-1"><Label className="text-xs">{tr("ملاحظات")}</Label><Input disabled={!editable} value={header.notes} onChange={(event) => setHeader({ ...header, notes: event.target.value })} className="h-9" /></div>
              </div>

              <div className="flex gap-1 border-b">
                {([["lines", "الأصناف المطلوبة"], ["quotes", `عروض الموردين (${request.quotes?.length || 0})`], ["compare", "المقارنة والترسية"]] as const).map(([key, label]) => (
                  <button key={key} type="button" disabled={key !== "lines" && !request.id} onClick={() => setTab(key)}
                    className={`rounded-t-lg px-3 py-1.5 text-sm disabled:opacity-40 ${tab === key ? "border-b-2 border-primary font-bold text-primary" : "text-muted-foreground"}`}>{tr(label)}</button>
                ))}
              </div>

              <div className="min-h-0 flex-1 overflow-auto">
                {tab === "lines" && (
                  <div className="space-y-2">
                    {editable && <Button size="sm" variant="outline" onClick={() => setPicker(true)}><Plus className="h-4 w-4" />{tr("إضافة أصناف")}</Button>}
                    <table className="w-full text-sm">
                      <thead className="bg-muted/60 text-xs"><tr>{["#", "الصنف", "الوحدة", "الكمية", "آخر سعر شراء", "ملاحظات", ""].map((label, index) => <th key={index} className="px-2 py-1.5 text-start">{tr(label)}</th>)}</tr></thead>
                      <tbody>
                        {!header.lines.length && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">{tr("أضف الأصناف المطلوب شراؤها")}</td></tr>}
                        {header.lines.map((line, index) => {
                          const saved = request.lines?.find((row: any) => Number(row.id) === Number(line.id))
                          return (
                            <tr key={line.id || `n${index}`} className="border-t">
                              <td className="px-2 py-1">{index + 1}</td>
                              <td className="px-2 py-1"><span className="font-mono text-xs text-muted-foreground">{line.product_code}</span> {line.product_name}</td>
                              <td className="px-2 py-1">{line.unit_name || "—"}</td>
                              <td className="px-2 py-1"><Input type="number" min="0" step="any" disabled={!editable} value={line.quantity} className="h-8 w-28"
                                onChange={(event) => setHeader({ ...header, lines: header.lines.map((row, i) => (i === index ? { ...row, quantity: event.target.value } : row)) })} /></td>
                              <td className="px-2 py-1 text-xs">{saved?.last_purchase ? `${money(saved.last_purchase.price)} · ${saved.last_purchase.date} · ${saved.last_purchase.supplier || ""}` : "—"}</td>
                              <td className="px-2 py-1"><Input disabled={!editable} value={line.notes} className="h-8"
                                onChange={(event) => setHeader({ ...header, lines: header.lines.map((row, i) => (i === index ? { ...row, notes: event.target.value } : row)) })} /></td>
                              <td className="px-2 py-1">{editable && <button type="button" title={tr("حذف")} className="text-rose-600" onClick={() => setHeader({ ...header, lines: header.lines.filter((_, i) => i !== index) })}><Trash2 className="h-4 w-4" /></button>}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {tab === "quotes" && (
                  <div className="space-y-3">
                    {!quotable && <p className="text-sm text-muted-foreground">{tr("تُسجَّل عروض الموردين بعد اعتماد الطلب")}</p>}
                    {quotable && canQuoteCreate && !quote && <Button size="sm" variant="outline" onClick={() => startQuote()}><Plus className="h-4 w-4" />{tr("إضافة عرض مورد")}</Button>}
                    {quote && (
                      <div className="space-y-2 rounded-xl border-2 border-emerald-300 bg-emerald-50/50 p-3 dark:border-emerald-800 dark:bg-emerald-950/20">
                        <div className="grid gap-2 md:grid-cols-[2fr_1fr_1fr_1fr_1fr_2fr]">
                          <AutoCompleteAccount label={tr("المورد *")} value={quote.supplier_account_id} valueMode="id" onValueChange={(value: string) => setQuote({ ...quote, supplier_account_id: str(value) })}
                            leafOnly showCostCenterButton={false} showCostCenterDialog={false} requiredTypeValues={[2, 3, 5]} searchAllowedTypeValues={[2, 3, 5]} />
                          <div className="grid gap-1"><Label className="text-xs">{tr("رقم عرض المورد")}</Label><Input value={quote.quote_ref} onChange={(event) => setQuote({ ...quote, quote_ref: event.target.value })} className="h-9" /></div>
                          <div className="grid gap-1"><Label className="text-xs">{tr("تاريخ العرض")}</Label><Input type="date" value={quote.quote_date} onChange={(event) => setQuote({ ...quote, quote_date: event.target.value })} className="h-9" /></div>
                          <div className="grid gap-1"><Label className="text-xs">{tr("صالح حتى")}</Label><Input type="date" value={quote.valid_until} onChange={(event) => setQuote({ ...quote, valid_until: event.target.value })} className="h-9" /></div>
                          <div className="grid gap-1"><Label className="text-xs">{tr("مدة التوريد (يوم)")}</Label><Input type="number" min="0" value={quote.lead_days} onChange={(event) => setQuote({ ...quote, lead_days: event.target.value })} className="h-9" /></div>
                          <div className="grid gap-1"><Label className="text-xs">{tr("شروط الدفع")}</Label><Input value={quote.payment_terms} onChange={(event) => setQuote({ ...quote, payment_terms: event.target.value })} className="h-9" /></div>
                        </div>
                        <table className="w-full text-sm">
                          <thead className="text-xs"><tr>{["الصنف", "الكمية المطلوبة", "سعر الوحدة", "الكمية المعروضة", "مدة التوريد"].map((label) => <th key={label} className="px-2 py-1 text-start">{tr(label)}</th>)}</tr></thead>
                          <tbody>{(request.lines || []).map((line: any) => {
                            const price = quote.prices[line.id] || { unit_price: "", quantity: "", lead_days: "" }
                            const set = (patch: Partial<typeof price>) => setQuote({ ...quote, prices: { ...quote.prices, [line.id]: { ...price, ...patch } } })
                            return (
                              <tr key={line.id} className="border-t">
                                <td className="px-2 py-1">{line.product_name}</td><td className="px-2 py-1">{qty(line.quantity)} {line.unit_name || ""}</td>
                                <td className="px-2 py-1"><Input type="number" min="0" step="any" value={price.unit_price} onChange={(event) => set({ unit_price: event.target.value })} className="h-8 w-28" placeholder={tr("لم يُسعَّر")} /></td>
                                <td className="px-2 py-1"><Input type="number" min="0" step="any" value={price.quantity} onChange={(event) => set({ quantity: event.target.value })} className="h-8 w-28" placeholder={qty(line.quantity)} /></td>
                                <td className="px-2 py-1"><Input type="number" min="0" value={price.lead_days} onChange={(event) => set({ lead_days: event.target.value })} className="h-8 w-20" placeholder={quote.lead_days} /></td>
                              </tr>
                            )
                          })}</tbody>
                        </table>
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => void saveQuote()} disabled={!!busy}>{busy === "quote_save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ العرض")}</Button>
                          <Button size="sm" variant="outline" onClick={() => setQuote(null)}>{tr("إلغاء")}</Button>
                        </div>
                      </div>
                    )}
                    <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                      {(request.quotes || []).map((q: any) => (
                        <div key={q.id} className="rounded-xl border p-3 text-sm">
                          <div className="flex items-center gap-2"><b>{q.supplier_name}</b><span className="font-mono text-xs text-muted-foreground">{q.supplier_code}</span>
                            <div className="ms-auto flex gap-1">
                              {quotable && canQuoteUpdate && <button type="button" title={tr("تعديل")} onClick={() => startQuote(q)}><Edit className="h-4 w-4" /></button>}
                              {quotable && canQuoteDelete && <button type="button" title={tr("حذف")} className="text-rose-600" onClick={() => setPrompt({ action: "quote_delete", reason: "", quote_id: q.id })}><Trash2 className="h-4 w-4" /></button>}
                            </div></div>
                          <div className="mt-1 grid grid-cols-2 gap-x-3 text-xs text-muted-foreground">
                            <span>{tr("رقم العرض")}: {q.quote_ref || "—"}</span><span>{tr("التاريخ")}: {q.quote_date}</span>
                            <span className={q.valid_until && q.valid_until < today() ? "font-bold text-rose-600" : ""}>{tr("صالح حتى")}: {q.valid_until || "—"}</span>
                            <span>{tr("مدة التوريد")}: {q.lead_days ?? "—"}</span><span className="col-span-2">{tr("شروط الدفع")}: {q.payment_terms || "—"}</span>
                          </div>
                          <div className="mt-1 text-xs">{tr("أسطر مسعّرة")}: {request.comparison?.totals?.[q.id]?.priced || 0}/{request.lines.length} · {tr("الإجمالي")}: <b>{money(request.comparison?.totals?.[q.id]?.total)}</b></div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {tab === "compare" && (
                  <div className="space-y-3">
                    {!request.quotes?.length ? <p className="text-sm text-muted-foreground">{tr("لا توجد عروض موردين بعد")}</p> : (
                      <>
                        {canAward && quotable && <Button size="sm" variant="outline" onClick={() => void post({ action: "award", id: request.id, mode: "best" }, tr("تمت ترسية كل سطر على أقل سعر"))} disabled={!!busy}><Award className="h-4 w-4" />{tr("ترسية أفضل الأسعار")}</Button>}
                        <div className="overflow-auto rounded-xl border">
                          <table className="w-full text-sm">
                            <thead className="bg-muted/60 text-xs"><tr>
                              <th className="px-2 py-1.5 text-start">{tr("الصنف")}</th><th className="px-2 py-1.5 text-start">{tr("الكمية")}</th><th className="px-2 py-1.5 text-start">{tr("آخر سعر شراء")}</th>
                              {request.quotes.map((q: any) => <th key={q.id} className="px-2 py-1.5 text-start">{q.supplier_name}</th>)}
                            </tr></thead>
                            <tbody>
                              {request.lines.map((line: any) => {
                                const best = request.comparison?.best?.[line.id]
                                return (
                                  <tr key={line.id} className="border-t">
                                    <td className="px-2 py-1">{line.product_name}</td><td className="px-2 py-1">{qty(line.quantity)}</td>
                                    <td className="px-2 py-1 text-xs">{line.last_purchase ? money(line.last_purchase.price) : "—"}</td>
                                    {request.quotes.map((q: any) => {
                                      const offer = (q.lines || []).find((row: any) => Number(row.request_line_id) === Number(line.id))
                                      if (!offer) return <td key={q.id} className="px-2 py-1 text-muted-foreground">—</td>
                                      const isBest = best?.quote_id === q.id
                                      const isAwarded = Number(line.awarded_quote_line_id) === Number(offer.id)
                                      const lastPrice = Number(line.last_purchase?.price || 0)
                                      return (
                                        <td key={q.id} className="px-2 py-1">
                                          <button type="button" disabled={!canAward || !quotable || !!busy} onClick={() => void award(Number(line.id), isAwarded ? null : Number(offer.id))}
                                            title={isAwarded ? tr("إلغاء الترسية") : tr("ترسية هذا السطر على المورد")}
                                            className={`w-full rounded-lg border px-2 py-1 text-start disabled:cursor-default ${isAwarded ? "border-emerald-500 bg-emerald-100 font-bold text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100" : isBest ? "border-emerald-400 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100" : "bg-background"}`}>
                                            {money(offer.unit_price)}{isAwarded && <Award className="ms-1 inline h-3.5 w-3.5" />}
                                            <span className="block text-[11px] font-normal text-muted-foreground">
                                              {offer.quantity != null ? `${tr("كمية")} ${qty(offer.quantity)} · ` : ""}{offer.lead_days ?? q.lead_days ?? "—"} {tr("يوم")}
                                              {lastPrice > 0 && ` · ${Number(offer.unit_price) > lastPrice ? "▲" : Number(offer.unit_price) < lastPrice ? "▼" : "="}${Math.abs(((Number(offer.unit_price) - lastPrice) / lastPrice) * 100).toFixed(1)}%`}
                                            </span>
                                          </button>
                                        </td>
                                      )
                                    })}
                                  </tr>
                                )
                              })}
                            </tbody>
                            <tfoot className="bg-muted/40 text-xs font-bold"><tr><td className="px-2 py-1.5" colSpan={3}>{tr("إجمالي العرض / عدد أفضل سعر")}</td>
                              {request.quotes.map((q: any) => <td key={q.id} className="px-2 py-1.5">{money(request.comparison?.totals?.[q.id]?.total)} / {request.comparison?.totals?.[q.id]?.best || 0}</td>)}</tr></tfoot>
                          </table>
                        </div>
                        <p className="text-xs text-muted-foreground">{tr("الأخضر = أقل سعر، البنفسجي = المُرسّى. اضغط على السعر للترسية أو إلغائها. ▲▼ مقارنة بآخر سعر شراء فعلي.")}</p>

                        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                          {suppliers.filter((row: any) => row.awarded || row.order).map((row: any) => (
                            <div key={row.quote.id} className="flex items-center gap-2 rounded-xl border p-3 text-sm">
                              <div className="min-w-0 flex-1"><b>{row.quote.supplier_name}</b>
                                <div className="text-xs text-muted-foreground">{tr("أسطر مُرسّاة")}: {row.awarded} · {tr("القيمة")}: {money(row.total)}</div>
                                {row.order && <div className="text-xs text-emerald-700">{tr("طلبية المشتريات")}: {row.order.order_number} ({row.order.order_date?.slice(0, 10)})</div>}</div>
                              {!row.order && row.awarded > 0 && canAward && quotable &&
                                <Button size="sm" onClick={() => void createOrder(Number(row.quote.supplier_account_id))} disabled={!!busy}><ShoppingCart className="h-4 w-4" />{tr("إنشاء طلبية مشتريات")}<ExternalLink className="h-3 w-3" /></Button>}
                            </div>
                          ))}
                        </div>
                        {quotable && <p className="text-xs text-muted-foreground">{tr("بعد حفظ الطلبية في النافذة الجديدة اضغط «تحديث» أو أعد فتح الطلب ليظهر رقمها؛ يصبح الطلب «صدرت طلبياته» عند إصدار طلبية لكل مورد مُرسّى.")}</p>}
                        {quotable && <Button size="sm" variant="ghost" onClick={() => void open(request.id)}><RefreshCw className="h-4 w-4" />{tr("تحديث")}</Button>}
                      </>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ProductSearchPopup visible={picker} onClose={() => setPicker(false)} priceCategoryId={1} ShowSelect={false} searchText="" productTypes={[1]} selectBaseProduct title={tr("اختيار الأصناف")}
        onSelect={(products) => {
          setPicker(false)
          if (!header) return
          const added = products.filter((product: any) => product?.id && !header.lines.some((line) => Number(line.product_id) === Number(product.id)))
            .map((product: any) => ({ product_id: Number(product.id), product_code: str(product.product_code), product_name: str(product.product_name), unit_id: Number(product.unit_id || product.measurment_unit) || null, unit_name: str(product.unit_name), quantity: "1", notes: "" }))
          setHeader({ ...header, lines: [...header.lines, ...added] })
        }} />
    </div>
  )
}
