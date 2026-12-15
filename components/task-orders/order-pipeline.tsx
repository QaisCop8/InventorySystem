"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useRef, useState } from "react"
import { useAuth } from "@/components/auth/auth-context"
import { useToast } from "@/hooks/use-toast"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { DraftConfirmDialog } from "@/components/order-drafts/draft-confirm-dialog"
import { DraftOrderForm } from "@/components/order-drafts/draft-order-form"
import { OrderTrackingDetail } from "./order-tracker"
import { PRIORITY_LABELS } from "./types"
import { PRIORITY_BADGE_CLASS } from "./utils"
import { cn } from "@/lib/utils"
import { AlertTriangle, CheckCircle2, Edit, GitMerge, Loader2, PackageCheck, Paperclip, RefreshCw, Search, Truck } from "lucide-react"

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

const LANES: { key: Lane; label: string; hint: string; bar: string }[] = [
  { key: "draft", label: "مسودات بانتظار التأكيد", hint: "راجع قائمة التحقق وتوفر المواد ثم أكّد", bar: "bg-slate-400" },
  { key: "execution", label: "قيد التنفيذ", hint: "أصنافها تمرّ بخطوات سير العمل", bar: "bg-blue-600" },
  { key: "approval", label: "بانتظار الاعتماد", hint: "اكتملت كل أصنافها", bar: "bg-amber-500" },
  { key: "delivery", label: "جاهزة للتسليم", hint: "معتمدة وتنتظر التسليم", bar: "bg-emerald-600" },
  { key: "delivered", label: "سُلّمت", hint: "آخر 14 يوماً", bar: "bg-emerald-800" },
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
  if (left == null) return <span className="text-[11px] text-slate-400">{tr("بلا موعد تسليم")}</span>
  const tone = done ? "text-slate-500" : left < 0 ? "font-semibold text-red-700" : left <= 1 ? "font-semibold text-amber-700" : "text-slate-500"
  const text = done ? tr("التسليم {0}", formatDate(date)) : left < 0 ? tr("متأخرة {0} يوم", -left) : left === 0 ? tr("التسليم اليوم") : tr("التسليم بعد {0} يوم", left)
  return <span className={cn("text-[11px]", tone)}>{text}</span>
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
    <div key={`d-${d.id}`} className={cn("flex flex-col gap-2 rounded-xl border bg-white p-3 dark:bg-slate-900", d.at_risk && "border-red-200")}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-bold">{d.draft_number}</div>
          <div className="truncate text-xs text-slate-600 dark:text-slate-300">{d.customer_name || "—"}</div>
        </div>
        {d.status === "confirming" ? (
          <Badge className="border-blue-200 bg-blue-50 text-blue-700">{tr("قيد التأكيد")}</Badge>
        ) : d.priority !== "normal" ? (
          <Badge className={cn("border", PRIORITY_BADGE_CLASS[d.priority as keyof typeof PRIORITY_BADGE_CLASS])}>{PRIORITY_LABELS[d.priority as keyof typeof PRIORITY_LABELS] || d.priority}</Badge>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
        <span>{tr("{0} أصناف", d.item_count)}</span>
        <span>{tr("الإجمالي {0}", d.total_amount.toFixed(2))}</span>
        {d.deposit_amount > 0 && <span>{tr("عربون {0}", d.deposit_amount.toFixed(2))}</span>}
        {d.attachment_count > 0 && <span className="flex items-center gap-0.5"><Paperclip className="h-3 w-3" />{d.attachment_count}</span>}
      </div>
      <DueLabel date={d.promised_date} />
      {d.status === "draft" && (can.confirm || can.edit_draft) && (
        <div className="flex gap-2">
          {can.confirm && (
            <Button size="sm" className="h-8 flex-1 rounded-lg" onClick={() => setConfirmDraftId(d.id)}>
              <CheckCircle2 className="me-1.5 h-3.5 w-3.5" />{tr("مراجعة وتأكيد")}
            </Button>
          )}
          {can.edit_draft && (
            <Button size="sm" variant="outline" className="h-8 rounded-lg" onClick={() => void openEditDraft(d.id)} aria-label={tr("تعديل المسودة")}>
              <Edit className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      )}
    </div>
  )

  const renderOrder = (o: PipelineOrder) => {
    const pct = o.item_count ? Math.round((o.completed_item_count / o.item_count) * 100) : 0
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
        className={cn(
          "flex cursor-pointer flex-col gap-2 rounded-xl border bg-white p-3 text-start transition hover:border-blue-300 dark:bg-slate-900",
          o.at_risk && "border-red-200",
          o.lane === "delivered" && "opacity-75",
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{o.order_number}</div>
            <div className="truncate text-xs text-slate-600 dark:text-slate-300">{o.customer_name || "—"}</div>
          </div>
          {o.lane === "delivery" && o.order_status2 === 3 ? (
            <Badge className="border-sky-200 bg-sky-50 text-sky-700">{tr("مسلّمة جزئياً")}</Badge>
          ) : o.priority !== "normal" ? (
            <Badge className={cn("border", PRIORITY_BADGE_CLASS[o.priority as keyof typeof PRIORITY_BADGE_CLASS])}>{PRIORITY_LABELS[o.priority as keyof typeof PRIORITY_LABELS] || o.priority}</Badge>
          ) : null}
        </div>
        {o.lane === "execution" && (
          <>
            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800">
              <div className="h-1.5 rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
            </div>
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              <span className="text-slate-500">{tr("{0} من {1} أصناف", o.completed_item_count, o.item_count)}</span>
              {o.blocked_count > 0 && <span className="rounded bg-red-100 px-1.5 font-semibold text-red-700">{tr("عوائق {0}", o.blocked_count)}</span>}
              {o.overdue_count > 0 && <span className="rounded bg-amber-100 px-1.5 font-semibold text-amber-800">{tr("متأخرة {0}", o.overdue_count)}</span>}
            </div>
            {o.current_steps && <span className="truncate text-[11px] text-slate-400">{o.current_steps}</span>}
          </>
        )}
        {o.lane !== "execution" && <span className="text-[11px] text-slate-500">{tr("{0} أصناف", o.item_count)}</span>}
        <DueLabel date={o.promised_date} done={o.lane === "delivered"} />
        {o.lane === "approval" && can.approve && (
          <Button
            size="sm"
            className="h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700"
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
    <div dir={appDir()} className="flex flex-col gap-4">
      <VoucherListHero
        title={tr("خط سير الطلبيات")}
        subtitle={tr("كل طلبية من المسودة حتى التسليم في شاشة واحدة: أكّد، تابع التنفيذ، واعتمد")}
        icon={GitMerge}
        category={tr("تتبع أوامر العمل")}
        onNew={can.create_draft ? () => setDraftForm({ open: true, draft: null }) : undefined}
        addLabel={can.create_draft ? tr("إنشاء مسودة طلبية") : undefined}
        actions={
          <Button variant="outline" className="h-9 rounded-lg" disabled={loading} onClick={() => void load()}>
            <RefreshCw className={cn("me-2 h-4 w-4", loading && "animate-spin")} />
            {tr("تحديث")}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("رقم الطلبية أو المسودة أو العميل")} className="h-9 ps-8" />
        </div>
        <button
          type="button"
          onClick={() => setRiskOnly((v) => !v)}
          aria-pressed={riskOnly}
          className={cn(
            "flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold transition",
            riskOnly ? "border-red-300 bg-red-50 text-red-700" : "bg-white text-slate-600 hover:border-red-200 dark:bg-slate-900 dark:text-slate-300",
          )}
        >
          <AlertTriangle className="h-4 w-4" />
          {tr("المعرضة للتأخير فقط ({0})", riskCount)}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {visibleLanes.map((lane) => (
          <div key={lane.key} className="flex flex-col gap-0.5 rounded-xl border bg-white px-4 py-3 dark:bg-slate-900">
            <span className="text-xs text-slate-500">{tr(lane.label)}</span>
            <span className="text-2xl font-bold">{counts[lane.key]}</span>
            <span className="text-[11px] text-slate-400">{tr(lane.hint)}</span>
          </div>
        ))}
      </div>

      {!loaded && loading ? (
        <div className="py-20 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400" /></div>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {visibleLanes.map((lane) => {
            const items = lanes[lane.key]
            return (
              <section key={lane.key} aria-label={tr(lane.label)} className="flex min-w-[250px] flex-1 flex-col gap-2 rounded-2xl bg-slate-50 p-2.5 dark:bg-slate-800/40">
                <div className={cn("h-1 rounded-full", lane.bar)} />
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-sm font-bold">{tr(lane.label)}</h2>
                  <span className="rounded-full bg-white px-2 text-xs font-semibold text-slate-600 dark:bg-slate-900 dark:text-slate-300">{items.length}</span>
                </div>
                <div className="flex max-h-[62vh] flex-col gap-2 overflow-y-auto">
                  {items.length === 0 ? (
                    <div className="rounded-xl border border-dashed py-8 text-center text-xs text-slate-400">{tr("لا توجد طلبيات")}</div>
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
          className="min-w-0 max-h-[94vh] w-[calc(100%-1rem)] max-w-[1400px] overflow-x-hidden overflow-y-auto rounded-xl border-4 border-emerald-600 p-0 shadow-[0_24px_80px_rgba(0,0,0,0.35)] ring-4 ring-emerald-600/20"
          dir={appDir()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogHeader className="sticky top-0 z-10 border-b bg-background px-6 py-4">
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
        <DialogContent dir={appDir()} className="max-h-[92vh] w-[calc(100%-1rem)] max-w-6xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Truck className="h-5 w-5 text-slate-500" />{tr("مسار الطلبية")}</DialogTitle>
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
