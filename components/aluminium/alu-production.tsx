"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { ShoppingCart, AlertTriangle, Ban, CheckCheck, Edit, ExternalLink, Factory, Loader2, PackageCheck, RefreshCw, RotateCcw, Save, Search, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { openSectionWith } from "@/lib/section-intents"
import { ALU_WO_STAGES, ALU_WO_STATUSES } from "@/lib/alu-production-flow"
import { ALU_DIALOG_CLASS, AluDialogHead, AluEmpty, AluFilterBar, AluKpis, AluNotice, AluPage, AluPill, AluSection, AluSegments, AluSteps, AluTable, AluTabs } from "@/components/aluminium/alu-ui"
import { CalendarClock, Hammer, PackageOpen } from "lucide-react"

// أوامر تصنيع الألمنيوم: أمر من فتحات العرض المعتمد ⇐ المواد المحجوزة مقابل رصيد الخام ⇐ مراحل (إنجاز/رفض وإعادة تصنيع)
// ⇐ استلام جزئي للمخزون بسند انتاج بضاعة ⇐ التسليم من طلبية المبيعات. المنطق lib/aluminium-production.ts.

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const qty = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const TONES: Record<string, string> = { planned: "slate", in_progress: "amber", completed: "emerald", cancelled: "rose" }
const isLateOrder = (row: any) => Boolean(row.due_date) && String(row.due_date).slice(0, 10) < today() && ["planned", "in_progress"].includes(row.status)
const ROLE_LABELS: Record<string, string> = { profile: "قطاع", gasket: "مطاط / جوان", glass: "زجاج", mesh: "شبك", accessory: "إكسسوار", sealant: "سيليكون / عزل", consumable: "مواد استهلاكية" }
const PRODUCTION_STATUS: Record<number, string> = { 1: "محفوظ (غير معتمد)", 2: "معتمد", 3: "ملغى", 4: "قيد المعالجة", 5: "قيد المعالجة" }
function Pill({ status }: { status: string }) {
  const label = ALU_WO_STATUSES.find((row) => row.value === status)?.label || status
  return <AluPill tone={TONES[status] || TONES.planned}>{tr(label)}</AluPill>
}
type Draft = { project_id: string; line_ids: number[]; raw_store_id: string; finished_store_id: string; start_date: string; due_date: string; cut_plan_id: string; notes: string }
type StageEdit = { item_id: number; stage: string; ref: string; waiting: number; qty_done: string; qty_rejected: string; reason: string }

export default function AluProduction() {
  const can = useTransactionPermission()
  const canCreate = can("alu_production", "create", true), canUpdate = can("alu_production", "update", true), canDelete = can("alu_production", "delete", true), canPost = can("alu_production", "post", true)
  const canPostProduction = can("production", "post", true)
  const canRequestPurchase = can("purchase_request", "create", true)
  const [orders, setOrders] = useState<any[]>([])
  const [meta, setMeta] = useState<{ projects: any[]; warehouses: any[]; defaults: any }>({ projects: [], warehouses: [], defaults: {} })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("open")
  const [draft, setDraft] = useState<Draft | null>(null)
  const [order, setOrder] = useState<any>(null)
  const [tab, setTab] = useState<"stages" | "materials" | "receipts" | "log">("stages")
  const [busy, setBusy] = useState("")
  const [formError, setFormError] = useState("")
  const [stageEdit, setStageEdit] = useState<StageEdit | null>(null)
  const [prompt, setPrompt] = useState<null | { action: "close" | "cancel" | "delete"; reason: string }>(null)
  const [header, setHeader] = useState<{ due_date: string; cut_plan_id: string; notes: string } | null>(null)
  const [receipt, setReceipt] = useState<{ vch_date: string; post: boolean; quantities: Record<number, string> }>({ vch_date: today(), post: true, quantities: {} })

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [list, info] = await Promise.all([fetch("/api/aluminium/production", { cache: "no-store" }), fetch("/api/aluminium/production?meta=1", { cache: "no-store" })])
      if (!list.ok) throw new Error(await errorText(list, tr("تعذر التحميل")))
      setOrders((await list.json()).orders || [])
      if (info.ok) { const data = await info.json(); setMeta({ projects: data.projects || [], warehouses: data.warehouses || [], defaults: data.defaults || {} }) }
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 4000); return () => clearTimeout(timer) }, [notice])

  const filtered = useMemo(() => {
    const term = normalizeArabicSearch(search).trim()
    return orders.filter((row) => (statusFilter === "all" || (statusFilter === "open" ? ["planned", "in_progress"].includes(row.status) : row.status === statusFilter))
      && (!term || [row.wo_no, row.project_code, row.project_name, row.customer_name, row.sales_order_number].some((value) => normalizeArabicSearch(str(value)).includes(term))))
  }, [orders, search, statusFilter])
  const draftProject = meta.projects.find((project) => String(project.project_id) === draft?.project_id)
  const active = order && ["planned", "in_progress"].includes(order.status)

  const applyOrder = (data: any) => {
    setOrder(data); setStageEdit(null); setPrompt(null); setFormError("")
    setHeader({ due_date: str(data.due_date), cut_plan_id: str(data.cut_plan_id), notes: str(data.notes) })
    setReceipt((current) => ({ ...current, quantities: {} }))
  }
  const openOrder = async (id: number) => {
    const response = await fetch(`/api/aluminium/production?id=${id}`, { cache: "no-store" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر التحميل"))); return }
    applyOrder(await response.json()); setTab("stages")
  }
  const post = async (body: Record<string, unknown>, done: string) => {
    setBusy(String(body.action)); setFormError("")
    try {
      const response = await fetch("/api/aluminium/production", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تنفيذ العملية")))
      const data = await response.json()
      applyOrder(data.order); setDraft(null)
      if (body.action === "receive") {
        const code = data.production?.code || ""
        setNotice(data.post_error ? tr("حُفظ سند الانتاج {0} لكن تعذر اعتماده: {1}", code, data.post_error) : Number(data.production?.status) === 2 ? tr("تم الاستلام للمخزون بسند الانتاج {0} (معتمد)", code) : tr("حُفظ سند الانتاج {0} (غير معتمد)", code))
      } else if (done) setNotice(done)
      void load()
      return true
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : tr("تعذر تنفيذ العملية")
      if (body.action === "create") setError(message); else setFormError(message)
      return false
    } finally { setBusy("") }
  }
  // نواقص المواد ⇐ طلب شراء (مستودع الخام، الوحدة الرئيسية) ثم يُفتح في شاشة طلبات الشراء
  const requestShortages = async () => {
    if (!order) return
    setBusy("shortage"); setFormError("")
    try {
      const lines = (order.materials || []).filter((row: any) => Number(row.shortage) > 0).map((row: any) => ({ product_id: row.product_id, quantity: row.shortage, notes: `${tr("نقص أمر التصنيع")} ${order.wo_no}` }))
      const response = await fetch("/api/purchasing/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        action: "save", source: "alu_work_order", source_ref: order.wo_no, warehouse_id: order.raw_store_id, needed_date: String(order.start_date || "").slice(0, 10) >= today() ? String(order.start_date).slice(0, 10) : "", submit: true,
        notes: `${tr("نواقص مواد أمر التصنيع")} ${order.wo_no}`, lines }) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر إنشاء طلب الشراء")))
      const data = await response.json()
      setNotice(tr("تم إنشاء طلب الشراء {0}", String(data.request?.code || "")))
      openSectionWith("purchase-requests", { open_id: data.id })
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : tr("تعذر إنشاء طلب الشراء")) } finally { setBusy("") }
  }
  const startDraft = () => {
    setError("")
    setDraft({ project_id: "", line_ids: [], raw_store_id: str(meta.defaults?.raw_store_id), finished_store_id: str(meta.defaults?.finished_store_id), start_date: today(), due_date: "", cut_plan_id: "", notes: "" })
  }
  const createOrder = async () => {
    if (!draft) return
    const problems = [!draft.project_id && tr("اختر المشروع"), !draft.line_ids.length && tr("اختر فتحة واحدة على الأقل"), (!draft.raw_store_id || !draft.finished_store_id) && tr("اختر مستودع المواد الخام ومستودع المنتجات الجاهزة")].filter(Boolean)
    if (problems.length) { setError(problems.join("\n")); return }
    await post({ action: "create", project_id: Number(draft.project_id), line_ids: draft.line_ids, raw_store_id: Number(draft.raw_store_id), finished_store_id: Number(draft.finished_store_id),
      start_date: draft.start_date, due_date: draft.due_date, cut_plan_id: Number(draft.cut_plan_id) || null, notes: draft.notes }, tr("تم إنشاء أمر التصنيع"))
  }
  const passAll = (stageIndex: number) => {
    const entries = (order?.items || []).filter((item: any) => item.flow.waiting[stageIndex] > 0).map((item: any) => ({ item_id: item.id, stage: ALU_WO_STAGES[stageIndex].value, qty_done: item.flow.waiting[stageIndex] }))
    if (!entries.length) { setFormError(tr("لا توجد كميات بانتظار هذه المرحلة")); return }
    void post({ action: "progress", id: order.id, entries }, tr("تم تسجيل إنجاز مرحلة {0}", tr(ALU_WO_STAGES[stageIndex].label)))
  }
  const saveStage = async () => {
    if (!stageEdit) return
    const done = Number(stageEdit.qty_done) || 0, rejected = Number(stageEdit.qty_rejected) || 0
    if (done < 0 || rejected < 0 || !(done + rejected > 0)) { setFormError(tr("أدخل كمية منجزة أو مرفوضة")); return }
    if (done + rejected > stageEdit.waiting + 1e-9) { setFormError(tr("المتاح للمرحلة {0} فقط", qty(stageEdit.waiting))); return }
    if (rejected > 0 && !stageEdit.reason.trim()) { setFormError(tr("سبب الرفض مطلوب")); return }
    await post({ action: "progress", id: order.id, entries: [{ item_id: stageEdit.item_id, stage: stageEdit.stage, qty_done: done, qty_rejected: rejected, reason: stageEdit.reason }] }, tr("تم التسجيل"))
  }
  const receive = async () => {
    const lines = Object.entries(receipt.quantities).map(([itemId, value]) => ({ item_id: Number(itemId), quantity: Number(value) || 0 })).filter((line) => line.quantity > 0)
    if (!lines.length) { setFormError(tr("أدخل كمية مستلمة لسطر واحد على الأقل")); return }
    await post({ action: "receive", id: order.id, vch_date: receipt.vch_date, post: receipt.post && canPostProduction, lines }, "")
  }
  const runPrompt = async () => {
    if (!prompt || !order) return
    if (prompt.action !== "delete" && !prompt.reason.trim()) { setFormError(tr("اكتب السبب")); return }
    if (prompt.action === "delete") {
      const response = await fetch(`/api/aluminium/production?id=${order.id}`, { method: "DELETE" })
      if (!response.ok) { setFormError(await errorText(response, tr("تعذر حذف أمر التصنيع"))); return }
      setOrder(null); setNotice(tr("تم حذف أمر التصنيع")); void load(); return
    }
    await post({ action: prompt.action, id: order.id, reason: prompt.reason }, prompt.action === "close" ? tr("تم إغلاق أمر التصنيع") : tr("تم إلغاء أمر التصنيع"))
  }
  const deliveryOf = (productId: number) => (order?.delivery || []).find((row: any) => Number(row.product_id) === Number(productId))
  const totals = useMemo(() => {
    const items = order?.items || []
    return { qty: items.reduce((s: number, i: any) => s + Number(i.quantity), 0), ready: items.reduce((s: number, i: any) => s + i.flow.ready, 0), received: items.reduce((s: number, i: any) => s + Number(i.received), 0), rejected: items.reduce((s: number, i: any) => s + i.flow.rejected_total, 0) }
  }, [order])
  const shortages = (order?.materials || []).filter((row: any) => Number(row.shortage) > 0).length
  const kpis = useMemo(() => {
    const open = orders.filter((row) => ["planned", "in_progress"].includes(row.status))
    return {
      open: open.length,
      inProgress: orders.filter((row) => row.status === "in_progress").length,
      awaiting: open.reduce((sum, row) => sum + Math.max(0, Number(row.ready_qty || 0) - Number(row.received_qty || 0)), 0),
      late: orders.filter(isLateOrder).length,
    }
  }, [orders])

  return (
    <AluPage>
      <AluNotice text={notice} />
      <VoucherListHero title={tr("أوامر تصنيع الألمنيوم")} category={tr("الألمنيوم")} icon={Factory} addLabel={tr("أمر تصنيع جديد")}
        subtitle={tr("من العرض المعتمد إلى المخزون: حجز المواد، مراحل الورشة مع الرفض وإعادة التصنيع، والاستلام بسند انتاج")}
        onNew={canCreate ? startDraft : undefined}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />
      {error && <FormErrorMessages error={error} />}
      <AluKpis items={[
        { label: tr("أوامر مفتوحة"), value: kpis.open, icon: Factory, tone: "primary" },
        { label: tr("قيد التصنيع"), value: kpis.inProgress, icon: Hammer, tone: "amber" },
        { label: tr("جاهز بانتظار الاستلام"), value: qty(kpis.awaiting), icon: PackageOpen, tone: "teal" },
        { label: tr("متأخرة عن التسليم"), value: kpis.late, icon: CalendarClock, tone: kpis.late ? "rose" : "emerald" },
      ]} />

      {draft && (
        <AluSection title={tr("أمر تصنيع جديد")} icon={Factory} className="space-y-3 border-2 border-primary/40">
          {!meta.projects.length && <p className="text-sm text-muted-foreground">{tr("لا توجد مشاريع بعرض سعر معتمد — اعتمد عرض السعر أولاً من شاشة عروض الأسعار")}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
            <div className="grid gap-1"><Label className="text-xs">{tr("المشروع (عرض معتمد)")}</Label>
              <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={draft.project_id} onChange={(event) => {
                const project = meta.projects.find((row) => String(row.project_id) === event.target.value)
                setDraft({ ...draft, project_id: event.target.value, cut_plan_id: "", line_ids: (project?.lines || []).filter((line: any) => !line.in_order).map((line: any) => Number(line.id)) })
              }}>
                <option value="">{tr("اختر...")}</option>
                {meta.projects.map((project) => <option key={project.project_id} value={project.project_id}>{project.project_code} - {project.project_name} ({project.quote_no})</option>)}
              </select></div>
            <div className="grid gap-1"><Label className="text-xs">{tr("مستودع المواد الخام")}</Label>
              <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={draft.raw_store_id} onChange={(event) => setDraft({ ...draft, raw_store_id: event.target.value })}>
                <option value="">{tr("اختر...")}</option>{meta.warehouses.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>
            <div className="grid gap-1"><Label className="text-xs">{tr("مستودع المنتجات الجاهزة")}</Label>
              <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={draft.finished_store_id} onChange={(event) => setDraft({ ...draft, finished_store_id: event.target.value })}>
                <option value="">{tr("اختر...")}</option>{meta.warehouses.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>
            <div className="grid gap-1"><Label className="text-xs">{tr("تاريخ البدء")}</Label><Input type="date" value={draft.start_date} onChange={(event) => setDraft({ ...draft, start_date: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label className="text-xs">{tr("تاريخ التسليم المطلوب")}</Label><Input type="date" value={draft.due_date} onChange={(event) => setDraft({ ...draft, due_date: event.target.value })} className="h-9" /></div>
          </div>
          {draftProject && (
            <>
              <div>
                <div className="mb-1 flex items-center gap-3 text-xs"><b>{tr("فتحات العرض")}</b>
                  <button type="button" className="text-primary underline" onClick={() => setDraft({ ...draft, line_ids: draftProject.lines.filter((line: any) => !line.in_order).map((line: any) => Number(line.id)) })}>{tr("الكل")}</button>
                  <button type="button" className="text-primary underline" onClick={() => setDraft({ ...draft, line_ids: [] })}>{tr("لا شيء")}</button></div>
                <div className="flex flex-wrap gap-1.5">
                  {draftProject.lines.map((line: any) => {
                    const on = draft.line_ids.includes(Number(line.id))
                    return <button key={line.id} type="button" disabled={line.in_order} title={line.in_order ? tr("في أمر تصنيع آخر") : line.sale_product_name || ""}
                      onClick={() => setDraft({ ...draft, line_ids: on ? draft.line_ids.filter((id) => id !== Number(line.id)) : [...draft.line_ids, Number(line.id)] })}
                      className={`rounded-lg border px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-40 ${on ? "border-primary bg-primary/10 font-bold text-primary" : "bg-background text-muted-foreground"}`}>
                      <span className="font-mono">{line.ref_code}</span> <span dir="ltr">{qty(line.width_mm)}×{qty(line.height_mm)}</span> ×{qty(line.quantity)}{!line.sale_product_id && <span className="ms-1 text-rose-600">⚠</span>}</button>
                  })}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_3fr]">
                <div className="grid gap-1"><Label className="text-xs">{tr("خطة القص")}</Label>
                  <select className="h-9 rounded-lg border bg-background px-2 text-sm" value={draft.cut_plan_id} onChange={(event) => setDraft({ ...draft, cut_plan_id: event.target.value })}>
                    <option value="">{tr("بدون")}</option>{draftProject.cut_plans.map((plan: any) => <option key={plan.id} value={plan.id}>{plan.plan_no}</option>)}</select></div>
                <div className="grid gap-1"><Label className="text-xs">{tr("ملاحظات")}</Label><Input value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} className="h-9" /></div>
              </div>
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setDraft(null)}>{tr("إلغاء")}</Button>
            <Button size="sm" disabled={busy === "create"} onClick={() => void createOrder()}>{busy === "create" ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Factory className="me-1 h-4 w-4" />}{tr("إنشاء أمر التصنيع")}</Button>
          </div>
        </AluSection>
      )}

      <AluFilterBar search={search} onSearch={setSearch} placeholder={tr("بحث بالأمر أو المشروع أو العميل...")}>
        <AluSegments value={statusFilter} onChange={setStatusFilter}
          options={[["open", "المفتوحة"], ...ALU_WO_STATUSES.map((row) => [row.value, row.label]), ["all", "الكل"]].map(([key, label]) => ({
            value: key, label: tr(label), count: key === "all" ? orders.length : key === "open" ? orders.filter((row) => ["planned", "in_progress"].includes(row.status)).length : orders.filter((row) => row.status === key).length,
          }))} />
      </AluFilterBar>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {loading && !orders.length ? <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          : !filtered.length ? <AluEmpty icon={Factory} text={tr("لا توجد أوامر تصنيع")} />
          : (
            <AluTable className="max-h-full" footer={<><span>{tr("{0} من {1} أمر", filtered.length, orders.length)}</span><span>{tr("الكمية")}: <b>{qty(filtered.reduce((sum, row) => sum + Number(row.total_qty || 0), 0))}</b> · {tr("جاهز")}: <b>{qty(filtered.reduce((sum, row) => sum + Number(row.ready_qty || 0), 0))}</b></span></>}>
              <table>
                <thead><tr>{[tr("الأمر"), tr("المشروع"), tr("العميل"), tr("الحالة"), tr("الكمية"), tr("جاهز"), tr("مستلم للمخزون"), tr("خطة القص"), tr("طلبية المبيعات"), tr("التسليم المطلوب")].map((label) => <th key={label}>{label}</th>)}<th className="w-12" /></tr></thead>
                <tbody>
                  {filtered.map((row) => {
                    const late = isLateOrder(row)
                    const total = Number(row.total_qty || 0), ready = Number(row.ready_qty || 0)
                    return (
                      <tr key={row.id} className="cursor-pointer" onDoubleClick={() => void openOrder(Number(row.id))}>
                        <td><span className="alu-code">{row.wo_no}</span></td>
                        <td><span className="font-semibold">{row.project_name}</span><span className="block text-xs text-muted-foreground" dir="ltr">{row.project_code}</span></td>
                        <td>{row.customer_name || "—"}</td>
                        <td><Pill status={row.status} /></td>
                        <td className="tabular-nums">{qty(row.total_qty)}</td>
                        <td><div className="flex items-center gap-2 tabular-nums"><span className="h-1.5 w-14 overflow-hidden rounded-full bg-muted max-md:hidden"><span className="block h-full rounded-full bg-primary" style={{ width: `${total > 0 ? Math.min(100, ready / total * 100) : 0}%` }} /></span>{qty(row.ready_qty)}</div></td>
                        <td className="tabular-nums">{qty(row.received_qty)}</td>
                        <td className="text-xs">{row.cut_plan_no ? <span className="alu-code">{row.cut_plan_no}</span> : "—"}</td>
                        <td className="text-xs">{row.sales_order_number ? <span className="alu-code">{row.sales_order_number}</span> : "—"}</td>
                        <td className={`whitespace-nowrap tabular-nums ${late ? "font-bold text-rose-600" : ""}`}>{row.due_date || "—"}{late ? ` (${tr("متأخر")})` : ""}</td>
                        <td className="alu-cell-actions"><div className="flex justify-end"><Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => void openOrder(Number(row.id))}><Edit className="h-4 w-4" /></Button></div></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </AluTable>
          )}
      </div>

      <Dialog open={order !== null} onOpenChange={(open) => { if (!open) setOrder(null) }}>
        <DialogContent className={`${ALU_DIALOG_CLASS} alu-dialog-body gap-2.5 p-3 sm:max-w-[1400px] sm:p-4`} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {order && header && (
            <>
              <DialogTitle asChild>
                <div className="pe-8">
                  <AluDialogHead icon={Factory} title={order.project_name} code={order.wo_no} badges={<Pill status={order.status} />}
                    meta={[order.project_code, order.customer_name].filter(Boolean).join(" · ")} />
                </div>
              </DialogTitle>
              {order.status !== "cancelled" && (
                <div className="rounded-xl border bg-card px-2 py-2.5 sm:px-4">
                  <AluSteps steps={ALU_WO_STATUSES.filter((row) => row.value !== "cancelled").map((row) => ({ value: row.value, label: tr(row.label) }))} current={order.status} />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border bg-card px-3 py-2 text-xs text-muted-foreground">
                <span>{tr("عرض السعر")}: <b className="font-mono">{order.quote_no}{Number(order.quote_revision) > 1 ? ` R${order.quote_revision}` : ""}</b></span>
                <span>{tr("طلبية المبيعات")}: <b className="font-mono">{order.sales_order_number || tr("لم تُحوَّل بعد")}</b></span>
                <span>{tr("الخام")}: <b>{order.raw_store_name}</b></span><span>{tr("الجاهز")}: <b>{order.finished_store_name}</b></span>
                <span>{tr("البدء")}: <b>{order.start_date || "—"}</b></span>
                {order.close_reason && <span>{tr("السبب")}: <b>{order.close_reason}</b></span>}
              </div>
              <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-2">
                {active && canUpdate ? (
                  <>
                    <div className="grid gap-0.5"><Label className="text-[10px] text-muted-foreground">{tr("التسليم المطلوب")}</Label><Input type="date" value={header.due_date} onChange={(event) => setHeader({ ...header, due_date: event.target.value })} className="h-8 w-36 text-xs" /></div>
                    <div className="grid gap-0.5"><Label className="text-[10px] text-muted-foreground">{tr("خطة القص")}</Label>
                      <select className="h-8 rounded-md border bg-background px-2 text-xs" value={header.cut_plan_id} onChange={(event) => setHeader({ ...header, cut_plan_id: event.target.value })}>
                        <option value="">{tr("بدون")}</option>
                        {(meta.projects.find((project) => Number(project.project_id) === Number(order.project_id))?.cut_plans || (order.cut_plan_id ? [{ id: order.cut_plan_id, plan_no: order.cut_plan_no }] : [])).map((plan: any) => <option key={plan.id} value={plan.id}>{plan.plan_no}</option>)}
                      </select></div>
                    <div className="grid gap-0.5"><Label className="text-[10px] text-muted-foreground">{tr("ملاحظات")}</Label><Input value={header.notes} onChange={(event) => setHeader({ ...header, notes: event.target.value })} className="h-8 w-56 text-xs" /></div>
                    <Button size="sm" variant="outline" className="h-8" disabled={!!busy} onClick={() => void post({ action: "update", id: order.id, due_date: header.due_date, cut_plan_id: Number(header.cut_plan_id) || null, notes: header.notes }, tr("تم الحفظ"))}><Save className="me-1 h-3.5 w-3.5" />{tr("حفظ")}</Button>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">{tr("خطة القص")}: <b className="font-mono">{order.cut_plan_no || "—"}</b> · {tr("التسليم المطلوب")}: <b>{order.due_date || "—"}</b></span>
                )}
                <div className="ms-auto flex flex-wrap gap-2">
                  {active && canPost && <Button size="sm" variant="outline" className="h-8" onClick={() => setPrompt({ action: "close", reason: "" })}><CheckCheck className="me-1 h-3.5 w-3.5" />{tr("إغلاق (إنتاج جزئي)")}</Button>}
                  {active && canUpdate && <Button size="sm" variant="outline" className="h-8 text-rose-700" onClick={() => setPrompt({ action: "cancel", reason: "" })}><Ban className="me-1 h-3.5 w-3.5" />{tr("إلغاء الأمر")}</Button>}
                  {canDelete && (order.status === "cancelled" || (order.status === "planned" && !order.log.length && !order.receipts.length)) && <Button size="sm" variant="ghost" className="h-8 text-rose-700" onClick={() => setPrompt({ action: "delete", reason: "" })}><Trash2 className="me-1 h-3.5 w-3.5" />{tr("حذف")}</Button>}
                </div>
              </div>
              {prompt && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/30">
                  <b>{prompt.action === "close" ? tr("إغلاق الأمر نهائياً؟ يُحرَّر حجز المواد المتبقي ولا تُستلم كميات أخرى.") : prompt.action === "cancel" ? tr("إلغاء أمر التصنيع؟") : tr("حذف أمر التصنيع {0}؟", order.wo_no)}</b>
                  {prompt.action !== "delete" && <Input autoFocus value={prompt.reason} onChange={(event) => setPrompt({ ...prompt, reason: event.target.value })} placeholder={tr("السبب")} className="h-8 w-72" />}
                  <Button size="sm" className="h-8" disabled={!!busy} onClick={() => void runPrompt()}>{tr("تأكيد")}</Button>
                  <Button size="sm" variant="ghost" className="h-8" onClick={() => setPrompt(null)}><X className="h-3.5 w-3.5" /></Button>
                </div>
              )}
              <FormErrorMessages error={formError} />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {[[tr("الكمية"), qty(totals.qty)], [tr("جاهز (اجتاز كل المراحل)"), qty(totals.ready)], [tr("مستلم للمخزون"), qty(totals.received)], [tr("مرفوض (أعيد تصنيعه)"), qty(totals.rejected)], [tr("نواقص المواد"), shortages]].map(([label, value], index) => (
                  <div key={String(label)} className={`rounded-xl border px-3 py-2 ${index === 4 && Number(value) > 0 ? "border-rose-300 bg-rose-50 dark:bg-rose-950/30" : "bg-card"}`}><p className="truncate text-[11px] font-semibold text-muted-foreground">{label}</p><p className="text-base font-bold tabular-nums" dir="ltr">{value}</p></div>
                ))}
              </div>
              <AluTabs value={tab} onChange={setTab} tabs={([["stages", "المراحل"], ["materials", "المواد والحجز"], ["receipts", "الاستلام والتسليم"], ["log", "سجل الحركات"]] as const).map(([key, label]) => ({ key, label: tr(label), count: key === "materials" ? shortages : key === "log" ? order.log.length : undefined }))} />
              <div className="min-h-0 flex-1 overflow-y-auto">
                {tab === "stages" && (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">{tr("كل خانة: المنجز في المرحلة، وتحته ما ينتظرها. اضغط خانة فيها كمية منتظرة لتسجيل إنجاز أو رفض — المرفوض يعود للقص (إعادة تصنيع).")}</p>
                    <div className="overflow-x-auto rounded-xl border bg-card">
                      <table className="w-full text-sm">
                        <thead className="bg-[#f1f4f7] dark:bg-white/5"><tr>
                          <th className="px-3 py-2 text-start text-xs font-bold text-muted-foreground">{tr("الفتحة")}</th>
                          <th className="px-3 py-2 text-start text-xs font-bold text-muted-foreground">{tr("الكمية")}</th>
                          {ALU_WO_STAGES.map((stage, index) => (
                            <th key={stage.value} className="px-2 py-2 text-center text-xs font-bold text-muted-foreground">
                              <div>{tr(stage.label)}</div>
                              {active && canUpdate && order.items.some((item: any) => item.flow.waiting[index] > 0) && <button type="button" disabled={!!busy} onClick={() => passAll(index)} className="mt-0.5 text-[10px] font-semibold text-primary underline">{tr("إنجاز الكل")}</button>}
                            </th>
                          ))}
                          <th className="px-3 py-2 text-start text-xs font-bold text-muted-foreground">{tr("جاهز")}</th>
                          <th className="px-3 py-2 text-start text-xs font-bold text-muted-foreground">{tr("مستلم")}</th>
                        </tr></thead>
                        <tbody className="divide-y">
                          {order.items.map((item: any) => (
                            <tr key={item.id}>
                              <td className="px-3 py-2"><b className="font-mono">{item.ref_code}</b> <span dir="ltr" className="text-xs text-muted-foreground">{qty(item.width_mm)}×{qty(item.height_mm)}</span><div className="text-xs text-muted-foreground">{item.description}</div></td>
                              <td className="px-3 py-2 font-bold tabular-nums">{qty(item.quantity)}</td>
                              {ALU_WO_STAGES.map((stage, index) => {
                                const waiting = item.flow.waiting[index], selected = stageEdit?.item_id === item.id && stageEdit?.stage === stage.value
                                const clickable = active && canUpdate && waiting > 0
                                return (
                                  <td key={stage.value} className="px-1 py-1 text-center">
                                    <button type="button" disabled={!clickable} onClick={() => setStageEdit({ item_id: item.id, stage: stage.value, ref: item.ref_code, waiting, qty_done: String(waiting), qty_rejected: "", reason: "" })}
                                      className={`w-full min-w-16 rounded-lg border px-1 py-1 text-xs ${selected ? "border-primary ring-2 ring-primary/30" : ""} ${item.flow.effective[index] >= Number(item.quantity) ? "bg-emerald-50 dark:bg-emerald-950/30" : waiting > 0 ? "bg-amber-50 dark:bg-amber-950/30" : "bg-background"} ${clickable ? "cursor-pointer hover:border-primary" : "cursor-default"}`}>
                                      <div className="font-mono font-bold">{qty(item.flow.effective[index])}</div>
                                      {waiting > 0 && <div className="text-[10px] text-amber-700 dark:text-amber-300">{tr("ينتظر")} {qty(waiting)}</div>}
                                      {item.flow.rejected[index] > 0 && <div className="text-[10px] text-rose-600">{tr("رُفض")} {qty(item.flow.rejected[index])}</div>}
                                    </button>
                                  </td>
                                )
                              })}
                              <td className="px-3 py-2 font-bold tabular-nums text-emerald-700">{qty(item.flow.ready)}</td>
                              <td className="px-3 py-2 tabular-nums">{qty(item.received)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {stageEdit && (
                      <div className="flex flex-wrap items-end gap-2 rounded-xl border-2 border-primary/40 bg-card p-3">
                        <span className="pb-2 text-sm"><b className="font-mono">{stageEdit.ref}</b> — <b>{tr(ALU_WO_STAGES.find((stage) => stage.value === stageEdit.stage)?.label || "")}</b> · {tr("ينتظر")} {qty(stageEdit.waiting)}</span>
                        <div className="grid gap-0.5"><Label className="text-[10px]">{tr("منجز")}</Label><Input type="number" dir="ltr" min={0} value={stageEdit.qty_done} onChange={(event) => setStageEdit({ ...stageEdit, qty_done: event.target.value })} className="h-8 w-24 font-mono" /></div>
                        <div className="grid gap-0.5"><Label className="text-[10px]">{tr("مرفوض")}</Label><Input type="number" dir="ltr" min={0} value={stageEdit.qty_rejected} onChange={(event) => setStageEdit({ ...stageEdit, qty_rejected: event.target.value })} className="h-8 w-24 font-mono" /></div>
                        {Number(stageEdit.qty_rejected) > 0 && <div className="grid gap-0.5"><Label className="text-[10px]">{tr("سبب الرفض")}</Label><Input value={stageEdit.reason} onChange={(event) => setStageEdit({ ...stageEdit, reason: event.target.value })} className="h-8 w-64" /></div>}
                        <Button size="sm" className="h-8" disabled={!!busy} onClick={() => void saveStage()}>{busy === "progress" ? <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" /> : <Save className="me-1 h-3.5 w-3.5" />}{tr("تسجيل")}</Button>
                        <Button size="sm" variant="ghost" className="h-8" onClick={() => setStageEdit(null)}><X className="h-3.5 w-3.5" /></Button>
                      </div>
                    )}
                  </div>
                )}

                {tab === "materials" && (
                  <div className="space-y-2">
                    {shortages > 0 && canRequestPurchase && ["planned", "in_progress"].includes(order.status) && (
                      <Button size="sm" variant="outline" onClick={() => void requestShortages()} disabled={!!busy}>{busy === "shortage" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingCart className="h-4 w-4" />}{tr("طلب شراء للنواقص")}</Button>
                    )}
                    <p className="text-xs text-muted-foreground">{tr("الاحتياج من معادلات الأنظمة مع نسبة الهدر بالوحدة الرئيسية. المحجوز = المتبقي غير المستلم؛ النقص = المحجوز + محجوز الأوامر الأخرى − رصيد مستودع الخام.")}</p>
                    <AluTable>
                      <table>
                        <thead><tr>{[tr("النوع"), tr("الصنف"), tr("الوحدة"), tr("احتياج الأمر"), tr("محجوز (متبقٍ)"), tr("رصيد الخام"), tr("محجوز لأوامر أخرى"), tr("النقص")].map((label) => <th key={label}>{label}</th>)}</tr></thead>
                        <tbody className="divide-y">
                          {order.materials.map((row: any) => (
                            <tr key={row.product_id} className={Number(row.shortage) > 0 ? "bg-rose-50/60 dark:bg-rose-950/20" : ""}>
                              <td className="px-3 py-1.5 text-xs">{tr(ROLE_LABELS[row.role] || row.role)}</td>
                              <td className="px-3 py-1.5">{row.product_code} - {row.product_name}</td>
                              <td className="px-3 py-1.5 text-xs">{row.unit_name}</td>
                              <td className="px-3 py-1.5 font-mono">{qty(row.required)}</td>
                              <td className="px-3 py-1.5 font-mono">{qty(row.remaining)}</td>
                              <td className="px-3 py-1.5 font-mono">{qty(row.available)}</td>
                              <td className="px-3 py-1.5 font-mono">{qty(row.reserved_others)}</td>
                              <td className={`px-3 py-1.5 font-mono font-bold ${Number(row.shortage) > 0 ? "text-rose-600" : "text-emerald-700"}`}>{Number(row.shortage) > 0 ? qty(row.shortage) : "✓"}</td>
                            </tr>
                          ))}
                          {!order.materials.length && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">{tr("لا توجد مواد")}</td></tr>}
                        </tbody>
                      </table>
                    </AluTable>
                  </div>
                )}

                {tab === "receipts" && (
                  <div className="space-y-3">
                    {active && canPost && (
                      <div className="space-y-2 rounded-xl border-2 border-emerald-300 bg-emerald-50/50 p-3 dark:border-emerald-800 dark:bg-emerald-950/20">
                        <p className="text-sm font-bold">{tr("استلام إنتاج للمخزون")}</p>
                        <p className="text-xs text-muted-foreground">{tr("يُنشأ سند انتاج بضاعة: صرف المواد (لكل وحدة × الكمية) من مستودع الخام وإدخال صنف البيع لمستودع الجاهز بكلفة آلية + تكاليف التصنيع والعمالة.")}</p>
                        <div className="flex flex-wrap gap-2">
                          {order.items.map((item: any) => {
                            const ready = Math.max(0, item.flow.ready - Number(item.received))
                            return (
                              <label key={item.id} className={`flex items-center gap-1.5 rounded-lg border bg-background px-2 py-1 text-xs ${ready > 0 ? "" : "opacity-50"}`}>
                                <b className="font-mono">{item.ref_code}</b><span className="text-muted-foreground">{tr("جاهز")} {qty(ready)}</span>
                                <Input type="number" dir="ltr" min={0} max={ready} disabled={!(ready > 0)} value={receipt.quantities[item.id] ?? ""} placeholder="0"
                                  onChange={(event) => setReceipt({ ...receipt, quantities: { ...receipt.quantities, [item.id]: event.target.value } })} className="h-7 w-20 font-mono text-xs" />
                                {ready > 0 && <button type="button" className="text-primary underline" onClick={() => setReceipt({ ...receipt, quantities: { ...receipt.quantities, [item.id]: String(ready) } })}>{tr("الكل")}</button>}
                              </label>
                            )
                          })}
                        </div>
                        <div className="flex flex-wrap items-end gap-3">
                          <div className="grid gap-0.5"><Label className="text-[10px]">{tr("تاريخ السند")}</Label><Input type="date" value={receipt.vch_date} onChange={(event) => setReceipt({ ...receipt, vch_date: event.target.value })} className="h-8 w-40" /></div>
                          {canPostProduction && <label className="flex items-center gap-1.5 pb-1.5 text-xs"><Switch checked={receipt.post} onCheckedChange={(value) => setReceipt({ ...receipt, post: value })} />{tr("اعتماد السند مباشرة")}</label>}
                          <Button size="sm" className="h-8 bg-emerald-600 hover:bg-emerald-700" disabled={!!busy} onClick={() => void receive()}>{busy === "receive" ? <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" /> : <PackageCheck className="me-1 h-3.5 w-3.5" />}{tr("استلام للمخزون")}</Button>
                        </div>
                      </div>
                    )}
                    <section>
                      <h4 className="alu-section-title mb-2">{tr("سندات الانتاج المرتبطة")}</h4>
                      <AluTable><table className="text-xs"><thead><tr>{[tr("التاريخ"), tr("سند الانتاج"), tr("حالة السند"), tr("الكميات"), tr("المستخدم")].map((label) => <th key={label} className="px-3 py-2 text-start font-bold text-muted-foreground">{label}</th>)}<th /></tr></thead>
                        <tbody className="divide-y">
                          {order.receipts.map((row: any) => {
                            const gone = row.status === "linked" && !row.production_code
                            return (
                              <tr key={row.id} className={gone || Number(row.production_status) === 3 ? "text-muted-foreground line-through" : ""}>
                                <td className="px-3 py-1.5">{row.vch_date}</td>
                                <td className="px-3 py-1.5 font-mono">{row.production_code || (row.status === "pending" ? tr("قيد الإنشاء") : tr("محذوف"))}</td>
                                <td className="px-3 py-1.5">{row.production_status ? tr(PRODUCTION_STATUS[Number(row.production_status)] || "") : "—"}</td>
                                <td className="px-3 py-1.5">{(row.lines || []).map((line: any) => `${order.items.find((item: any) => Number(item.id) === Number(line.item_id))?.ref_code || "?"}×${qty(line.quantity)}`).join("، ")}</td>
                                <td className="px-3 py-1.5">{row.user_name || ""}</td>
                                <td className="px-2">{row.production_code && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => openSectionWith("production-vouchers", { open_id: Number(row.production_voucher_id) })}><ExternalLink className="me-1 h-3 w-3" />{tr("فتح")}</Button>}</td>
                              </tr>
                            )
                          })}
                          {!order.receipts.length && <tr><td colSpan={6} className="p-5 text-center text-muted-foreground">{tr("لم يُستلم شيء بعد")}</td></tr>}
                        </tbody></table></AluTable>
                    </section>
                    <section>
                      <h4 className="alu-section-title mb-2">{tr("التسليم للعميل (من طلبية المبيعات)")}</h4>
                      {!order.sales_order_id ? <p className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">{tr("حوّل عرض السعر المعتمد لطلبية مبيعات من شاشة عروض الأسعار؛ يتم التسليم بإرسالية مبيعات من الطلبية.")}</p> : (
                        <AluTable><table className="text-xs"><thead><tr>{[tr("الصنف"), tr("في هذا الأمر"), tr("مستلم للمخزون"), tr("كمية الطلبية"), tr("مُسلَّم")].map((label) => <th key={label} className="px-3 py-2 text-start font-bold text-muted-foreground">{label}</th>)}</tr></thead>
                          <tbody className="divide-y">
                            {[...new Map(order.items.map((item: any) => [Number(item.sale_product_id), item])).values()].map((item: any) => {
                              const same = order.items.filter((row: any) => Number(row.sale_product_id) === Number(item.sale_product_id))
                              const delivery = deliveryOf(item.sale_product_id)
                              return (
                                <tr key={item.sale_product_id}>
                                  <td className="px-3 py-1.5">{item.sale_product_code} - {item.sale_product_name}</td>
                                  <td className="px-3 py-1.5 font-mono">{qty(same.reduce((s: number, row: any) => s + Number(row.quantity), 0))}</td>
                                  <td className="px-3 py-1.5 font-mono">{qty(same.reduce((s: number, row: any) => s + Number(row.received), 0))}</td>
                                  <td className="px-3 py-1.5 font-mono">{delivery ? qty(delivery.quantity) : "—"}</td>
                                  <td className="px-3 py-1.5 font-mono font-bold">{delivery ? qty(delivery.delivered) : "—"}</td>
                                </tr>
                              )
                            })}
                          </tbody></table></AluTable>
                      )}
                    </section>
                  </div>
                )}

                {tab === "log" && (
                  <AluTable>
                    <table className="text-xs"><thead><tr>{[tr("الوقت"), tr("الفتحة"), tr("المرحلة"), tr("منجز"), tr("مرفوض"), tr("السبب"), tr("المستخدم")].map((label) => <th key={label} className="px-3 py-2 text-start font-bold text-muted-foreground">{label}</th>)}<th /></tr></thead>
                      <tbody className="divide-y">
                        {order.log.map((row: any) => (
                          <tr key={row.id}>
                            <td className="whitespace-nowrap px-3 py-1.5" dir="ltr">{new Date(row.created_at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</td>
                            <td className="px-3 py-1.5 font-mono">{row.ref_code}</td>
                            <td className="px-3 py-1.5">{tr(ALU_WO_STAGES.find((stage) => stage.value === row.stage)?.label || row.stage)}</td>
                            <td className="px-3 py-1.5 font-mono">{Number(row.qty_done) ? qty(row.qty_done) : ""}</td>
                            <td className="px-3 py-1.5 font-mono text-rose-600">{Number(row.qty_rejected) ? qty(row.qty_rejected) : ""}</td>
                            <td className="px-3 py-1.5">{row.reason || ""}</td>
                            <td className="px-3 py-1.5">{row.user_name || ""}</td>
                            <td className="px-2">{active && canUpdate && <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={!!busy} title={tr("تراجع عن الحركة (خطأ إدخال)")} onClick={() => void post({ action: "undo", id: order.id, progress_id: row.id }, tr("تم التراجع عن الحركة"))}><RotateCcw className="me-1 h-3 w-3" />{tr("تراجع")}</Button>}</td>
                          </tr>
                        ))}
                        {!order.log.length && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">{tr("لا توجد حركات بعد")}</td></tr>}
                      </tbody></table>
                  </AluTable>
                )}
              </div>
              {shortages > 0 && active && tab !== "materials" && <p className="flex items-center gap-2 text-xs font-semibold text-rose-700"><AlertTriangle className="h-3.5 w-3.5" />{tr("يوجد نقص في {0} من المواد — راجع تبويب المواد والحجز", String(shortages))}</p>}
            </>
          )}
        </DialogContent>
      </Dialog>
    </AluPage>
  )
}
