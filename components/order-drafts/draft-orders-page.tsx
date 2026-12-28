"use client"

import { tr, appDir } from "@/lib/i18n"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { confirmYesNo, showAlert } from "@/components/ui/confirm-host"
import { useEffect, useMemo, useState } from "react"
import { DraftOrderForm } from "./draft-order-form"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PriorityTag } from "@/components/task-orders/task-parts"
import { ReportMultiChoice } from "@/components/reports/account-statement-report"
import { Edit, FileText, Plus, RefreshCw, Search, Trash2 } from "lucide-react"

export function DraftOrdersPage() {
  const [drafts, setDrafts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const statusOptions = useMemo(() => [
    { value: "draft", label: tr("مسودة") },
    { value: "ready", label: tr("جاهز") },
  ], [])
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>(["draft", "ready"])
  const [editingDraft, setEditingDraft] = useState<any>(null)
  const [readOnly, setReadOnly] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const response = await fetch("/api/order-drafts")
      const data = await response.json()
      setDrafts(Array.isArray(data) ? data : [])
    } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  useEffect(() => {
    const openFromAI = async () => {
      const raw = sessionStorage.getItem("ai_open_document")
      if (!raw) return
      try {
        const target = JSON.parse(raw) as { section?: string; id?: number }
        if (target.section !== "draft-sales-order" || !target.id) return
        const response = await fetch(`/api/order-drafts/${target.id}`)
        const draft = await response.json()
        if (!response.ok) return
        sessionStorage.removeItem("ai_open_document")
        setEditingDraft(draft)
        setReadOnly(draft.status !== "draft")
        setOpen(true)
      } catch { sessionStorage.removeItem("ai_open_document") }
    }
    window.addEventListener("ai-open-document", openFromAI)
    void openFromAI()
    return () => window.removeEventListener("ai-open-document", openFromAI)
  }, [])

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    return drafts.filter((draft) => {
      const filterStatus = draft.status === "confirmed" && draft.confirmed_order_id ? "ready" : "draft"
      return (!selectedStatuses.length || selectedStatuses.includes(filterStatus)) && (!term || String(draft.draft_number || "").toLowerCase().includes(term) || String(draft.customer_name || "").toLowerCase().includes(term))
    })
  }, [drafts, search, selectedStatuses])

  const statusLabel = (draft: any) => draft.status === "confirmed" && draft.confirmed_order_id ? tr("جاهز") : draft.status === "cancelled" ? tr("ملغاة") : tr("مسودة")
  const statusClass = (draft: any) => draft.status === "confirmed" && draft.confirmed_order_id ? "is-ok" : draft.status === "cancelled" ? "" : "is-wait"
  const createNew = () => { setEditingDraft(null); setReadOnly(false); setOpen(true) }
  const removeDraft = async (draft: any) => {
    if (!(await confirmYesNo(tr("هل تريد حذف المسودة {0}؟", draft.draft_number)))) return
    const response = await fetch(`/api/order-drafts/${draft.id}`, { method: "DELETE" })
    if (!response.ok) { const result = await response.json(); showAlert(result.error || tr("تعذر حذف المسودة")); return }
    void load()
  }

  return <div dir={appDir()} className="tko space-y-4 p-1">
    <VoucherListHero title={tr("مسودات طلبيات المبيعات")} subtitle={tr("أنشئ المسودات وراجعها قبل تحويلها إلى طلبيات مبيعات فعلية.")} icon={FileText} category={tr("الطلبيات")} onNew={createNew} addLabel={tr("إنشاء مسودة طلبية")} />

    <div className="tko-panel tko-bar">
      <label className="tko-field flex-1 basis-[240px] sm:max-w-md">
        <span className="tko-label">{tr("بحث")}</span>
        <span className="relative">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-9 ps-8" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث برقم المسودة أو اسم العميل...")} />
        </span>
      </label>
      <div className="min-w-0 flex-1 basis-[200px] sm:max-w-xs [&>div]:space-y-1">
        <ReportMultiChoice label={tr("حالة المسودة")} options={statusOptions.map((option, index) => ({ id: index + 1, name: option.label }))} selected={statusOptions.flatMap((option, index) => (selectedStatuses.includes(option.value) ? [index + 1] : []))} onChange={(ids) => setSelectedStatuses(statusOptions.filter((_, index) => ids.includes(index + 1)).map((option) => option.value))} placeholder={tr("كل الحالات")} />
      </div>
      <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>
    </div>

    {loading ? (
      <div className="py-16 text-center text-muted-foreground">{tr("جاري تحميل المسودات...")}</div>
    ) : visible.length === 0 ? (
      <div className="tko-empty py-14">
        <h2 className="tko-heading">{tr("لا توجد مسودات")}</h2>
        {drafts.length === 0 && <>
          <p className="mb-4 mt-1">{tr("ابدأ بإنشاء أول مسودة طلبية.")}</p>
          <Button onClick={createNew}><Plus className="me-2 h-4 w-4" />{tr("إنشاء مسودة طلبية")}</Button>
        </>}
      </div>
    ) : (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-3">
        {visible.map((draft) => (
          <section key={draft.id} className="tko-step">
            <div className="tko-rule flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="tko-heading">{draft.draft_number}</h2>
                <div className="truncate text-sm font-normal">{draft.customer_name}</div>
              </div>
              <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                <PriorityTag priority={draft.priority} />
                <span className={`tko-state ${statusClass(draft)}`}>{statusLabel(draft)}</span>
              </div>
            </div>
            <dl className="tko-facts !grid-cols-2">
              <div><dt>{tr("التسليم")}</dt><dd>{String(draft.requested_delivery_date || "").slice(0, 10) || "—"}</dd></div>
              <div><dt>{tr("العربون")}</dt><dd>{Number(draft.deposit_amount || 0).toFixed(2)}</dd></div>
            </dl>
            <div className="tko-note">{draft.items?.length || 0}{tr(" أصناف")} · {draft.attachments?.length || 0}{tr(" مرفقات")}</div>
            {draft.status === "draft" ? (
              <div className="mt-auto grid grid-cols-2 gap-2">
                <Button variant="outline" onClick={() => { setEditingDraft(draft); setReadOnly(false); setOpen(true) }}><Edit className="me-2 h-4 w-4" />{tr("تعديل")}</Button>
                <Button variant="outline" className="tko-late" onClick={() => void removeDraft(draft)}><Trash2 className="me-2 h-4 w-4" />{tr("حذف")}</Button>
              </div>
            ) : (
              <Button variant="outline" className="mt-auto w-full" onClick={() => { setEditingDraft(draft); setReadOnly(true); setOpen(true) }}><Search className="me-2 h-4 w-4" />{tr("مشاهدة")}</Button>
            )}
          </section>
        ))}
      </div>
    )}

    <Dialog modal={false} open={open} onOpenChange={setOpen}><DialogContent className="min-w-0 max-h-[94vh] w-[calc(100%-1rem)] max-w-[1400px] overflow-x-hidden overflow-y-auto p-0" dir={appDir()} onPointerDownOutside={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
      <DialogHeader className="sr-only"><DialogTitle>{readOnly ? tr("مشاهدة مسودة طلبية") : editingDraft ? tr("تعديل مسودة طلبية") : tr("إنشاء مسودة طلبية")}</DialogTitle></DialogHeader>
      <DraftOrderForm key={`${editingDraft?.id || "new"}-${readOnly}`} initialDraft={editingDraft} readOnly={readOnly} onSaved={() => { setOpen(false); setEditingDraft(null); void load() }} />
    </DialogContent></Dialog>
  </div>
}
