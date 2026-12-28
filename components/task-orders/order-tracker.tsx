"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useState } from "react"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { Loader2, RefreshCw, Route, Search } from "lucide-react"
import { cn, formatDateTimeToBritish } from "@/lib/utils"
import { holdReasonLabel } from "@/lib/task-orders-shared"
import { ACTION_LABELS } from "./types"
import { STEP_STATE_CLASS, formatDuration } from "./utils"
import { PriorityTag, ProgressLine } from "./task-parts"

// متتبع الطلبيات: نظرة على مستوى الطلبية كاملة — دورة الحياة من المسودة حتى التسليم، الموعد الموعود
// مقابل المتوقع، وقت العمل مقابل وقت الانتظار بين الأقسام، الإرجاع، وسجل النشاط لكل الأصناف.

type TrackedOrderRow = {
  id: number
  order_number: string
  customer_name: string | null
  status: string
  priority: string
  created_at: string
  promised_date: string | null
  item_count: number
  completed_item_count: number
  blocked_count: number
  overdue_count: number
  current_steps: string | null
}

type OpenTask = {
  id: number
  order_item_id: number
  status: string
  is_blocked: boolean
  hold_reason: string | null
  hold_note: string | null
  done_qty: number | string | null
  step_label: string
  section_name: string
  claimed_by_name: string | null
  due_at: string | null
}

type TrackingItem = {
  id: number
  item_code: string
  title: string
  qty: number | null
  status: string
  workflow_name: string
  progress: number
  work_seconds: number
  wait_seconds: number
  rework_count: number
  open_tasks: OpenTask[]
}

type Stage = { key: string; state: "done" | "current" | "pending" | "skipped"; at: string | null; ref: string | null }

type TrackingDetail = {
  id: number
  order_number: string
  customer_name: string | null
  status: string
  priority: string
  created_at: string
  promised_date: string | null
  forecast_at: string | null
  at_risk: boolean
  progress: number
  metrics: { work_seconds: number; wait_seconds: number; rework_count: number; overdue_count: number; blocked_count: number }
  stages: Stage[]
  items: TrackingItem[]
  logs: { id: number; action: string; at: string; note: string | null; user_name: string | null; item_title: string; step_label: string; duration_sec: number }[]
  transfers: { id: number; at: string; reason: string; admin_name: string | null; from_section_name: string | null; to_section_name: string | null; to_user_name: string | null; item_title: string }[]
}

const STAGE_LABELS: Record<string, string> = {
  draft: "مسودة",
  confirm: "تأكيد الطلبية",
  execution: "التنفيذ",
  approval: "الاعتماد النهائي",
  delivery: "التسليم",
}

const STATUS_FILTERS = [
  { value: "open", label: "قيد التنفيذ" },
  { value: "done", label: "منتهية" },
  { value: "all", label: "الكل" },
] as const

function formatDate(value: string | null | undefined) {
  if (!value) return "—"
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleDateString("en-GB")
}

function hoursLabel(seconds: number) {
  const h = seconds / 3600
  if (h >= 24) return tr("{0} يوم", (h / 24).toFixed(1))
  if (h >= 1) return tr("{0} س", h.toFixed(1))
  return tr("{0} د", Math.round(seconds / 60))
}

function stageNote(stage: Stage) {
  if (stage.key === "draft") return stage.state === "skipped" ? tr("بدون مسودة") : `${stage.ref || ""} · ${formatDate(stage.at)}`
  if (stage.key === "confirm") return formatDate(stage.at)
  if (stage.key === "execution") return stage.state === "done" ? formatDate(stage.at) : tr("{0} أصناف منجزة", stage.ref || "")
  if (stage.key === "approval") return stage.state === "done" ? [stage.ref, formatDate(stage.at)].filter(Boolean).join(" · ") : stage.state === "current" ? tr("بانتظار الاعتماد") : tr("بعد اكتمال الأصناف")
  if (stage.key === "delivery") return stage.state === "done" ? tr("مرسلة كلياً") : stage.ref === "partial" ? tr("مرسلة جزئياً") : tr("لم تُرسل بعد")
  return ""
}

export function OrderTracker() {
  const { toast } = useToast()
  const [rows, setRows] = useState<TrackedOrderRow[]>([])
  const [loadingList, setLoadingList] = useState(false)
  const [statusFilter, setStatusFilter] = useState<"open" | "done" | "all">("open")
  const [search, setSearch] = useState("")
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const loadList = async () => {
    setLoadingList(true)
    try {
      const params = new URLSearchParams({ status: statusFilter })
      if (search.trim()) params.set("search", search.trim())
      const res = await fetch(`/api/task-orders/tracking?${params}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || tr("فشل في جلب متابعة الطلبيات"))
      setRows(Array.isArray(data) ? data : [])
    } catch (error: any) {
      toast({ title: tr("خطأ"), description: error?.message || tr("فشل في جلب متابعة الطلبيات"), variant: "destructive" })
    } finally {
      setLoadingList(false)
    }
  }

  useEffect(() => {
    const handle = setTimeout(() => void loadList(), search ? 300 : 0)
    return () => clearTimeout(handle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, search])


  return (
    <div dir={appDir()} className="tko flex flex-col gap-4">
      <VoucherListHero
        title={tr("متتبع الطلبيات")}
        subtitle={tr("مسار كل طلبية من المسودة حتى التسليم، مع الموعد الموعود والمتوقع")}
        icon={Route}
        category={tr("تتبع أوامر العمل")}
        actions={
          <Button
            variant="outline"
            disabled={loadingList}
            onClick={() => {
              void loadList()
              setReloadKey((k) => k + 1)
            }}
          >
            <RefreshCw className={cn("me-2 h-4 w-4", loadingList && "animate-spin")} />
            {tr("تحديث")}
          </Button>
        }
      />

      <div className="flex flex-wrap items-start gap-4">
        <aside className="tko-panel flex w-full flex-col gap-3 p-3 lg:w-[340px] lg:shrink-0">
          <div role="group" aria-label={tr("الحالة")} className="tko-seg">
            {STATUS_FILTERS.map((f) => (
              <button key={f.value} type="button" aria-pressed={statusFilter === f.value} onClick={() => setStatusFilter(f.value)}>
                {tr(f.label)}
              </button>
            ))}
          </div>
          <label className="tko-field">
            <span className="tko-label">{tr("بحث")}</span>
            <span className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("رقم الطلبية أو العميل")} className="h-9 ps-8" />
            </span>
          </label>
          <div className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto">
            {loadingList && rows.length === 0 ? (
              <div className="py-10 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : rows.length === 0 ? (
              <div className="tko-empty">{tr("لا توجد طلبيات")}</div>
            ) : (
              rows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  aria-pressed={selectedId === row.id}
                  onClick={() => setSelectedId(row.id)}
                  className={cn("tko-card", selectedId === row.id && "is-picked")}
                >
                  <span className="flex w-full items-baseline justify-between gap-2">
                    <span className="truncate text-[15px] font-bold">{row.order_number}</span>
                    <span className="tko-note shrink-0">{tr("التسليم {0}", formatDate(row.promised_date))}</span>
                  </span>
                  <span className="truncate text-sm">{row.customer_name || "—"}</span>
                  <ProgressLine done={row.completed_item_count} total={row.item_count} />
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="tko-note">{tr("{0} من {1} أصناف", row.completed_item_count, row.item_count)}</span>
                    {row.blocked_count > 0 && <span className="tko-state is-late">{tr("عوائق {0}", row.blocked_count)}</span>}
                    {row.overdue_count > 0 && <span className="tko-state is-late">{tr("متأخرة {0}", row.overdue_count)}</span>}
                  </span>
                  {row.current_steps && <span className="tko-note max-w-full truncate">{row.current_steps}</span>}
                </button>
              ))
            )}
          </div>
        </aside>

        <main className="min-w-0 flex-1 basis-[300px] sm:basis-[520px]">
          {!selectedId ? (
            <div className="tko-empty py-20">{tr("اختر طلبية من القائمة لعرض مسارها")}</div>
          ) : (
            <OrderTrackingDetail orderId={selectedId} reloadKey={reloadKey} />
          )}
        </main>
      </div>
    </div>
  )
}

// تفاصيل طلبية واحدة (دورة الحياة، المؤشرات، الأصناف، سجل النشاط) — تُستخدم في المتتبع وفي «خط سير الطلبيات».
export function OrderTrackingDetail({ orderId, reloadKey = 0 }: { orderId: number; reloadKey?: number }) {
  const { toast } = useToast()
  const [detail, setDetail] = useState<TrackingDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const loadDetail = async (id: number) => {
    setLoadingDetail(true)
    try {
      const res = await fetch(`/api/task-orders/tracking?id=${id}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || tr("فشل في جلب الطلبية"))
      setDetail(data)
    } catch (error: any) {
      toast({ title: tr("خطأ"), description: error?.message || tr("فشل في جلب الطلبية"), variant: "destructive" })
      setDetail(null)
    } finally {
      setLoadingDetail(false)
    }
  }

  useEffect(() => {
    void loadDetail(orderId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, reloadKey])

  // السجل الموحَّد: أحداث التنفيذ + التحويلات الإدارية، الأحدث أولاً
  const activity = useMemo(() => {
    if (!detail) return []
    const events = [
      ...detail.logs.map((l) => ({
        key: `l-${l.id}`,
        at: l.at,
        title: tr("{0} — {1}", ACTION_LABELS[l.action] || l.action, l.step_label),
        detail: [l.user_name, l.item_title, l.note].filter(Boolean).join(" · "),
        tone: ["reject", "force_reject", "force_close"].includes(l.action) ? "tko-late" : l.action === "stop" ? "tko-wait" : l.action === "complete" || l.action === "force_complete" ? "tko-ok" : "",
      })),
      ...detail.transfers.map((t) => ({
        key: `t-${t.id}`,
        at: t.at,
        title: tr("تحويل إداري"),
        detail: [t.admin_name, t.item_title, [t.from_section_name, t.to_section_name].filter(Boolean).join(" ← "), t.to_user_name, t.reason].filter(Boolean).join(" · "),
        tone: "",
      })),
    ]
    return events.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  }, [detail])

  if (loadingDetail && !detail) return <div className="py-20 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /></div>
  if (!detail) return null
  return (
    <div className="tko flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="tko-title">{tr("طلبية {0}", detail.order_number)}{detail.customer_name && <span className="font-normal"> · {detail.customer_name}</span>}</h2>
          <PriorityTag priority={detail.priority} />
          {detail.at_risk && <span className="tko-state is-late">{tr("معرضة لتأخير التسليم")}</span>}
          {detail.status === "completed" && <span className="tko-state is-ok">{tr("اكتمل التنفيذ")}</span>}
          {detail.status === "cancelled" && <span className="tko-state">{tr("ملغاة")}</span>}
        </div>
        <div className="tko-note">
          {tr("التسليم الموعود: {0}", formatDate(detail.promised_date))}
          {detail.forecast_at && <> · {tr("المتوقع حسب المدد المتبقية: {0}", formatDate(detail.forecast_at))}</>}
        </div>
      </div>

      <ol aria-label={tr("دورة حياة الطلبية")} className="tko-panel tko-stages px-4 py-3">
        {detail.stages.map((stage) => (
          <li key={stage.key} className={`is-${stage.state}`} aria-current={stage.state === "current" ? "step" : undefined}>
            <b>{tr(STAGE_LABELS[stage.key] || stage.key)}</b>
            {stageNote(stage)}
          </li>
        ))}
      </ol>

      <VoucherStats
        stats={[
          { label: tr("نسبة الإنجاز"), value: `${detail.progress}%` },
          { label: tr("وقت العمل الفعلي"), value: <bdi>{hoursLabel(detail.metrics.work_seconds)}</bdi> },
          { label: tr("وقت الانتظار بين الأقسام"), value: <bdi className={detail.metrics.wait_seconds > detail.metrics.work_seconds ? "tko-wait" : undefined}>{hoursLabel(detail.metrics.wait_seconds)}</bdi> },
          { label: tr("مرات الإرجاع"), value: detail.metrics.rework_count, danger: detail.metrics.rework_count > 0 },
        ]}
      />

      <div className="flex flex-wrap items-start gap-4">
        <div className="tko-panel min-w-0 flex-1 basis-[300px] overflow-x-auto sm:basis-[480px]">
          <table className="file-table min-w-[680px]">
            <thead>
              <tr>
                <th scope="col">{tr("الصنف")}</th>
                <th scope="col">{tr("الكمية")}</th>
                <th scope="col">{tr("الخطوة الحالية")}</th>
                <th scope="col">{tr("التقدم")}</th>
                <th scope="col">{tr("المدة")}</th>
                <th scope="col">{tr("المسؤول")}</th>
              </tr>
            </thead>
            <tbody>
              {detail.items.map((item) => {
                const open = item.open_tasks
                const first = open[0]
                const overdue = open.some((t) => t.due_at && new Date(t.due_at).getTime() < Date.now())
                const due = first?.due_at ? new Date(first.due_at).getTime() - Date.now() : null
                return (
                  <tr key={item.id}>
                    <td>
                      <div className="font-bold">{item.title}</div>
                      <div className="tko-note">{item.item_code}</div>
                    </td>
                    <td>{item.qty ?? "—"}</td>
                    <td>
                      {item.status === "completed" ? (
                        <span className="tko-state">{tr("مكتمل")}</span>
                      ) : item.status === "cancelled" ? (
                        <span className="tko-state">{tr("ملغى")}</span>
                      ) : open.length === 0 ? (
                        "—"
                      ) : (
                        <div className="flex flex-col items-start gap-1">
                          {open.map((t) => {
                            const reason = holdReasonLabel(t.hold_reason)
                            return (
                              <span key={t.id} className={cn("tko-state", t.status === "paused" && t.is_blocked ? "is-late" : STEP_STATE_CLASS[t.status])}>
                                {t.step_label}
                                {t.status === "pending" && ` · ${tr("بانتظار الاستلام")}`}
                                {t.status === "paused" && reason && ` · ${t.is_blocked ? tr("عائق: {0}", tr(reason)) : tr(reason)}`}
                              </span>
                            )
                          })}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="w-24"><ProgressLine done={item.progress} total={100} /></div>
                        <span className="tko-note">{item.progress}%</span>
                      </div>
                    </td>
                    <td>
                      <span className={overdue ? "tko-late font-bold" : undefined}>{due == null ? formatDuration(item.work_seconds) : due < 0 ? tr("متأخرة {0}", hoursLabel(-due / 1000)) : tr("متبقٍ {0}", hoursLabel(due / 1000))}</span>
                    </td>
                    <td>{first ? first.claimed_by_name || first.section_name : "—"}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <aside aria-label={tr("سجل النشاط")} className="tko-panel flex w-full flex-col gap-1 px-4 py-3 xl:w-[340px] xl:shrink-0">
          <h3 className="tko-rule">{tr("سجل النشاط")}</h3>
          {activity.length === 0 ? (
            <div className="tko-note py-3">{tr("لا يوجد نشاط بعد")}</div>
          ) : (
            <ol className="tko-log max-h-[55vh] overflow-y-auto pe-2">
              {activity.map((e) => (
                <li key={e.key} className="!block">
                  <b className={e.tone}>{e.title}</b>
                  {e.detail && <div>{e.detail}</div>}
                  <div className="tko-note">{formatDateTimeToBritish(e.at)}</div>
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>
    </div>
  )
}

export default OrderTracker
