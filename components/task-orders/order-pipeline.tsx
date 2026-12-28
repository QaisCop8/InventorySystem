"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useRef, useState } from "react"
import { useAuth } from "@/components/auth/auth-context"
import { useToast } from "@/hooks/use-toast"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { DraftConfirmDialog } from "@/components/order-drafts/draft-confirm-dialog"
import { DraftOrderForm } from "@/components/order-drafts/draft-order-form"
import { OrderTrackingDetail } from "./order-tracker"
import { PriorityTag, ProgressLine } from "./task-parts"
import { cn } from "@/lib/utils"
import { CheckCircle2, Edit, GitMerge, Loader2, PackageCheck, Paperclip, RefreshCw, Search } from "lucide-react"

type Lane = "draft" | "execution" | "approval" | "delivery" | "delivered"

interface PipelineDraft {
  id: number
  draft_number: string
  customer_name: string | null
  promised_date: string | null
  deposit_amount: number
  total_amount: number
  priority: string
  status: string
  item_count: number
  attachment_count: number
  at_risk: boolean
}

interface PipelineOrder {
  id: number
  order_number: string
  customer_name: string | null
  priority: string
  promised_date: string | null
  item_count: number
  completed_item_count: number
  blocked_count: number
  overdue_count: number
  current_steps: string | null
  order_status2: number | null
  completed_at: string | null
  approved_at: string | null
  lane: Exclude<Lane, "draft">
  at_risk: boolean
}

interface PipelineCan {
  view_drafts: boolean
  create_draft: boolean
  edit_draft: boolean
  confirm: boolean
  approve: boolean
}

const LANES: { key: Lane; label: string; hint: string }[] = [
  { key: "draft", label: "مسودات بانتظار التأكيد", hint: "راجع قائمة التحقق وتوفر المواد ثم أكّد" },
  { key: "execution", label: "قيد التنفيذ", hint: "أصنافها تمرّ بخطوات سير العمل" },
  { key: "approval", label: "بانتظار الاعتماد", hint: "اكتملت كل أصنافها" },
  { key: "delivery", label: "جاهزة للتسليم", hint: "معتمدة وتنتظر التسليم" },
  { key: "delivered", label: "سُلّمت", hint: "آخر 14 يوماً" },
]

function formatDate(value: string | null | undefined) {
  if (!value) return "—"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10)
  return d.toLocaleDateString("en-GB")
}

function daysLeft(value: string | null | undefined) {
  if (!value) return null
  const end = new Date(value)
  end.setHours(23, 59, 59, 999)
  return Math.floor((end.getTime() - Date.now()) / 86400000)
}

function DueLabel({ date, done }: { date: string | null; done?: boolean }) {
  const left = daysLeft(date)
  if (left == null) return <span className="tko-note">{tr("بلا موعد تسليم")}</span>
  const tone = done || left > 1 ? "tko-note" : left < 0 ? "tko-late text-[13px] font-bold" : "tko-wait text-[13px] font-bold"
  const text = done ? tr("التسليم {0}", formatDate(date)) : left < 0 ? tr("متأخرة {0} يوم", -left) : left === 0 ? tr("التسليم اليوم") : tr("التسليم بعد {0} يوم", left)
  return <span className={tone}>{text}</span>
}

export function OrderPipeline() {
  const { user } = useAuth()
  const { toast } = useToast()
  const [drafts, setDrafts] = useState<PipelineDraft[]>([])
  const [orders, setOrders] = useState<PipelineOrder[]>([])
  const [can, setCan] = useState<PipelineCan>({ view_drafts: false, create_draft: false, edit_draft: false, confirm: false, approve: false })
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [search, setSearch] = useState("")
  const [riskOnly, setRiskOnly] = useState(false)
  const [confirmDraftId, setConfirmDraftId] = useState<number | null>(null)
  const [draftForm, setDraftForm] = useState<{ open: boolean; draft: any | null }>({ open: false, draft: null })
  const [detailId, setDetailId] = useState<number | null>(null)
  const [approveTarget, setApproveTarget] = useState<PipelineOrder | null>(null)
  const [approving, setApproving] = useState(false)
  const searchRef = useRef(search)
  searchRef.current = search

  const load = async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const params = new URLSearchParams()
      if (searchRef.current.trim()) params.set("search", searchRef.current.trim())
      const res = await fetch(`/api/task-orders/pipeline?${params}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || tr("فشل في جلب خط سير الطلبيات"))
      setDrafts(Array.isArray(data.drafts) ? data.drafts : [])
      setOrders(Array.isArray(data.orders) ? data.orders : [])
      if (data.can) setCan(data.can)
      setLoaded(true)
    } catch (error: any) {
      if (!silent) toast({ title: tr("خطأ"), description: error?.message || tr("فشل في جلب خط سير الطلبيات"), variant: "destructive" })
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => {
    const handle = setTimeout(() => void load(), search ? 300 : 0)
    return () => clearTimeout(handle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  // تحديث هادئ كل دقيقة ما دامت الشاشة ظاهرة
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(true)
    }, 60000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const lanes = useMemo(() => {
    const byLane: Record<Lane, (PipelineDraft | PipelineOrder)[]> = { draft: [], execution: [], approval: [], delivery: [], delivered: [] }
    for (const d of drafts) if (!riskOnly || d.at_risk) byLane.draft.push(d)
    for (const o of orders) if (!riskOnly || o.at_risk) byLane[o.lane].push(o)
    return byLane
  }, [drafts, orders, riskOnly])

  const counts = useMemo(() => {
    const result: Record<Lane, number> = { draft: drafts.length, execution: 0, approval: 0, delivery: 0, delivered: 0 }
    for (const o of orders) result[o.lane] += 1
    return result
  }, [drafts, orders])
  const riskCount = drafts.filter((d) => d.at_risk).length + orders.filter((o) => o.at_risk).length

  const openEditDraft = async (id: number) => {
    try {
      const res = await fetch(`/api/order-drafts/${id}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || tr("تعذر تحميل المسودة"))
      setDraftForm({ open: true, draft: data })
    } catch (error: any) {
      toast({ title: tr("خطأ"), description: error?.message || tr("تعذر تحميل المسودة"), variant: "destructive" })
    }
  }

  const approve = async (order: PipelineOrder) => {
    setApproving(true)
    try {
      const res = await fetch(`/api/task-orders/customer-orders/${order.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user?.id, receivedBy: user?.fullName || null }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || tr("فشل اعتماد الطلبية"))
      toast({ title: tr("تم"), description: tr("تم اعتماد الطلبية {0} وأصبحت جاهزة", order.order_number) })
      await load(true)
    } catch (error: any) {
      toast({ title: tr("تعذّر الاعتماد"), description: error?.message || tr("خطأ غير متوقع"), variant: "destructive" })
    } finally {
      setApproving(false)
      setApproveTarget(null)
    }
  }

  const visibleLanes = LANES.filter((lane) => lane.key !== "draft" || can.view_drafts)

  const renderDraft = (d: PipelineDraft) => (
    <div key={`d-${d.id}`} className={cn("tko-card", d.at_risk && "is-late")}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-bold">{d.draft_number}</div>
          <div className="truncate text-sm">{d.customer_name || "—"}</div>
        </div>
        {d.status === "confirming" ? (
          <span className="tko-state is-wait shrink-0">{tr("قيد التأكيد")}</span>
        ) : (
          <PriorityTag priority={d.priority} />
        )}
      </div>
      <div className="tko-note flex flex-wrap items-center gap-x-3">
        <span>{tr("{0} أصناف", d.item_count)}</span>
        <span>{tr("الإجمالي {0}", d.total_amount.toFixed(2))}</span>
        {d.deposit_amount > 0 && <span>{tr("عربون {0}", d.deposit_amount.toFixed(2))}</span>}
        {d.attachment_count > 0 && <span className="flex items-center gap-0.5"><Paperclip className="h-3 w-3" />{d.attachment_count}</span>}
      </div>
      <DueLabel date={d.promised_date} />
      {d.status === "draft" && (can.confirm || can.edit_draft) && (
        <div className="mt-1 flex gap-2">
          {can.confirm && (
            <Button size="sm" className="h-8 flex-1" onClick={() => setConfirmDraftId(d.id)}>
              <CheckCircle2 className="me-1.5 h-3.5 w-3.5" />{tr("مراجعة وتأكيد")}
            </Button>
          )}
          {can.edit_draft && (
            <Button size="sm" variant="outline" className="h-8" onClick={() => void openEditDraft(d.id)} aria-label={tr("تعديل المسودة")}>
              <Edit className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      )}
    </div>
  )

  const renderOrder = (o: PipelineOrder) => {
    return (
      <div
        key={`o-${o.id}`}
        role="button"
        tabIndex={0}
        onClick={() => setDetailId(o.id)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault()
            setDetailId(o.id)
          }
        }}
        className={cn("tko-card cursor-pointer", o.at_risk && "is-late", o.lane === "delivered" && "is-done")}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-bold">{o.order_number}</div>
            <div className="truncate text-sm">{o.customer_name || "—"}</div>
          </div>
          {o.lane === "delivery" && o.order_status2 === 3 ? (
            <span className="tko-state is-wait shrink-0">{tr("مسلّمة جزئياً")}</span>
          ) : (
            <PriorityTag priority={o.priority} />
          )}
        </div>
        {o.lane === "execution" && (
          <>
            <ProgressLine done={o.completed_item_count} total={o.item_count} />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="tko-note">{tr("{0} من {1} أصناف", o.completed_item_count, o.item_count)}</span>
              {o.blocked_count > 0 && <span className="tko-state is-late">{tr("عوائق {0}", o.blocked_count)}</span>}
              {o.overdue_count > 0 && <span className="tko-state is-late">{tr("متأخرة {0}", o.overdue_count)}</span>}
            </div>
            {o.current_steps && <span className="tko-note max-w-full truncate">{o.current_steps}</span>}
          </>
        )}
        {o.lane !== "execution" && <span className="tko-note">{tr("{0} أصناف", o.item_count)}</span>}
        <DueLabel date={o.promised_date} done={o.lane === "delivered"} />
        {o.lane === "approval" && can.approve && (
          <Button
            size="sm"
            className="mt-1 h-8 w-full"
            onClick={(event) => {
              event.stopPropagation()
              setApproveTarget(o)
            }}
          >
            <PackageCheck className="me-1.5 h-3.5 w-3.5" />{tr("اعتماد الطلبية")}
          </Button>
        )}
      </div>
    )
  }

  return (
    <div dir={appDir()} className="tko flex flex-col gap-4">
      <VoucherListHero
        title={tr("خط سير الطلبيات")}
        subtitle={tr("كل طلبية من المسودة حتى التسليم في شاشة واحدة: أكّد، تابع التنفيذ، واعتمد")}
        icon={GitMerge}
        category={tr("تتبع أوامر العمل")}
        onNew={can.create_draft ? () => setDraftForm({ open: true, draft: null }) : undefined}
        addLabel={can.create_draft ? tr("إنشاء مسودة طلبية") : undefined}
        actions={
          <Button variant="outline" disabled={loading} onClick={() => void load()}>
            <RefreshCw className={cn("me-2 h-4 w-4", loading && "animate-spin")} />
            {tr("تحديث")}
          </Button>
        }
      />

      <div className="tko-panel tko-bar">
        <label className="tko-field w-full sm:w-80">
          <span className="tko-label">{tr("بحث")}</span>
          <span className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("رقم الطلبية أو المسودة أو العميل")} className="h-9 ps-8" />
          </span>
        </label>
        <button type="button" onClick={() => setRiskOnly((v) => !v)} aria-pressed={riskOnly} className="tko-choice is-late h-9">
          {tr("المعرضة للتأخير فقط ({0})", riskCount)}
        </button>
      </div>

      <VoucherStats stats={visibleLanes.map((lane) => ({ label: tr(lane.label), value: counts[lane.key], hint: tr(lane.hint) }))} />

      {!loaded && loading ? (
        <div className="py-20 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="tko-columns">
          {visibleLanes.map((lane) => {
            const items = lanes[lane.key]
            return (
              <section key={lane.key} aria-label={tr(lane.label)} className="tko-column">
                <header>
                  <h2 className="tko-heading">{tr(lane.label)}</h2>
                  <span className="tko-count">{items.length}</span>
                </header>
                <div>
                  {items.length === 0 ? (
                    <div className="tko-empty">{tr("لا توجد طلبيات")}</div>
                  ) : lane.key === "draft" ? (
                    (items as PipelineDraft[]).map(renderDraft)
                  ) : (
                    (items as PipelineOrder[]).map(renderOrder)
                  )}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <DraftConfirmDialog
        draftId={confirmDraftId}
        onClose={() => setConfirmDraftId(null)}
        onConfirmed={() => {
          setConfirmDraftId(null)
          void load(true)
        }}
      />

      <Dialog modal={false} open={draftForm.open} onOpenChange={(open) => !open && setDraftForm({ open: false, draft: null })}>
        <DialogContent
          className="min-w-0 max-h-[94vh] w-[calc(100%-1rem)] max-w-[1400px] overflow-x-hidden overflow-y-auto p-0"
          dir={appDir()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogHeader className="sr-only">
            <DialogTitle>{draftForm.draft ? tr("تعديل مسودة طلبية") : tr("إنشاء مسودة طلبية")}</DialogTitle>
          </DialogHeader>
          {draftForm.open && (
            <DraftOrderForm
              key={draftForm.draft?.id || "new"}
              initialDraft={draftForm.draft}
              readOnly={false}
              onSaved={() => {
                setDraftForm({ open: false, draft: null })
                void load(true)
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={detailId != null} onOpenChange={(open) => !open && setDetailId(null)}>
        <DialogContent dir={appDir()} className="max-h-[92vh] w-[calc(100%-1rem)] max-w-6xl overflow-y-auto bg-card">
          <DialogHeader>
            <DialogTitle>{tr("مسار الطلبية")}</DialogTitle>
          </DialogHeader>
          {detailId != null && <OrderTrackingDetail orderId={detailId} />}
        </DialogContent>
      </Dialog>

      <ConfirmDialogYesNo
        visible={approveTarget !== null}
        useAppDialog
        title={tr("اعتماد الطلبية")}
        message={approveTarget ? tr("سيتم اعتماد الطلبية {0} وتحويل حالة الطلب الفعلي إلى \"جاهز\". هل تريد المتابعة؟", approveTarget.order_number) : ""}
        busy={approving}
        onConfirm={() => approveTarget && approve(approveTarget)}
        onCancel={() => setApproveTarget(null)}
      />
    </div>
  )
}

export default OrderPipeline
