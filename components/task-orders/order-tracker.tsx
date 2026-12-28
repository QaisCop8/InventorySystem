"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useState } from "react"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { Loader2, RefreshCw, Route, Search } from "lucide-react"
import { cn, formatDateTimeToBritish } from "@/lib/utils"
import { holdReasonLabel } from "@/lib/task-orders-shared"
import { ACTION_LABELS, PRIORITY_LABELS } from "./types"
import { PRIORITY_BADGE_CLASS, formatDuration } from "./utils"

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
    <div dir={appDir()} className="flex flex-col gap-4">
      <VoucherListHero
        title={tr("متتبع الطلبيات")}
        subtitle={tr("مسار كل طلبية من المسودة حتى التسليم، مع الموعد الموعود والمتوقع")}
        icon={Route}
        category={tr("تتبع أوامر العمل")}
        actions={
          <Button
            variant="outline"
            className="h-9 rounded-lg"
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
        <aside className="flex w-full flex-col gap-3 rounded-2xl border bg-white p-3 dark:bg-slate-900 lg:w-[360px] lg:shrink-0">
          <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setStatusFilter(f.value)}
                className={cn(
                  "h-8 flex-1 rounded-md text-xs font-semibold transition",
                  statusFilter === f.value ? "bg-white text-emerald-700 shadow-sm dark:bg-slate-900" : "text-slate-600 dark:text-slate-300",
                )}
              >
                {tr(f.label)}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("رقم الطلبية أو العميل")} className="h-9 ps-8" />
          </div>
          <div className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto">
            {loadingList && rows.length === 0 ? (
              <div className="py-10 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" /></div>
            ) : rows.length === 0 ? (
              <div className="rounded-xl border border-dashed py-10 text-center text-xs text-slate-400">{tr("لا توجد طلبيات")}</div>
            ) : (
              rows.map((row) => {
                const pct = row.item_count ? Math.round((row.completed_item_count / row.item_count) * 100) : 0
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => setSelectedId(row.id)}
                    className={cn(
                      "flex flex-col gap-1.5 rounded-xl border p-3 text-start transition hover:border-emerald-300",
                      selectedId === row.id && "border-emerald-400 bg-emerald-50/60 dark:bg-emerald-950/30",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-bold">{row.order_number}</span>
                      <span className="shrink-0 text-[11px] text-slate-500">{tr("التسليم {0}", formatDate(row.promised_date))}</span>
                    </div>
                    <span className="truncate text-xs text-slate-600 dark:text-slate-300">{row.customer_name || "—"}</span>
                    <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className={cn("h-1.5 rounded-full", pct === 100 ? "bg-emerald-600" : "bg-emerald-400")} style={{ width: `${pct}%` }} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-[11px]">
                      <span className="text-slate-500">{tr("{0} من {1} أصناف", row.completed_item_count, row.item_count)}</span>
                      {row.blocked_count > 0 && <span className="rounded bg-red-100 px-1.5 font-semibold text-red-700">{tr("عوائق {0}", row.blocked_count)}</span>}
                      {row.overdue_count > 0 && <span className="rounded bg-amber-100 px-1.5 font-semibold text-amber-800">{tr("متأخرة {0}", row.overdue_count)}</span>}
                    </div>
                    {row.current_steps && <span className="truncate text-[11px] text-slate-400">{row.current_steps}</span>}
                  </button>
                )
              })
            )}
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 basis-[560px] flex-col gap-4">
          {!selectedId ? (
            <div className="rounded-2xl border border-dashed py-20 text-center text-sm text-slate-400">{tr("اختر طلبية من القائمة لعرض مسارها")}</div>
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
        tone: ["reject", "force_reject", "force_close"].includes(l.action)
          ? "bg-red-600"
          : l.action === "complete" || l.action === "force_complete"
            ? "bg-emerald-600"
            : l.action === "stop"
              ? "bg-amber-500"
              : "bg-emerald-400",
      })),
      ...detail.transfers.map((t) => ({
        key: `t-${t.id}`,
        at: t.at,
        title: tr("تحويل إداري"),
        detail: [t.admin_name, t.item_title, [t.from_section_name, t.to_section_name].filter(Boolean).join(" ← "), t.to_user_name, t.reason].filter(Boolean).join(" · "),
        tone: "bg-slate-500",
      })),
    ]
    return events.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  }, [detail])

  if (loadingDetail && !detail) return <div className="py-20 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400" /></div>
  if (!detail) return null
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-1 border-b pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-bold">{tr("طلبية {0}", detail.order_number)}</h2>
          {detail.customer_name && <span className="text-base text-slate-600 dark:text-slate-300">· {detail.customer_name}</span>}
          {detail.priority !== "normal" && (
            <Badge className={cn("border", PRIORITY_BADGE_CLASS[detail.priority])}>{PRIORITY_LABELS[detail.priority as keyof typeof PRIORITY_LABELS] || detail.priority}</Badge>
          )}
          {detail.at_risk && <Badge className="border-red-200 bg-red-50 text-red-700">{tr("معرضة لتأخير التسليم")}</Badge>}
          {detail.status === "completed" && <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">{tr("اكتمل التنفيذ")}</Badge>}
          {detail.status === "cancelled" && <Badge className="border-slate-200 bg-slate-100 text-slate-600">{tr("ملغاة")}</Badge>}
        </div>
        <div className="text-sm text-slate-500">
          {tr("التسليم الموعود: {0}", formatDate(detail.promised_date))}
          {detail.forecast_at && <> · {tr("المتوقع حسب المدد المتبقية: {0}", formatDate(detail.forecast_at))}</>}
        </div>
      </div>

      <section aria-label={tr("دورة حياة الطلبية")} className="grid grid-cols-2 gap-3 rounded-2xl border bg-white p-4 dark:bg-slate-900 sm:grid-cols-5">
        {detail.stages.map((stage) => (
          <div key={stage.key} className="flex flex-col gap-1.5">
            <div
              className={cn(
                "h-1.5 rounded-full",
                stage.state === "done" ? "bg-emerald-600" : stage.state === "current" ? "bg-amber-500" : "bg-slate-200 dark:bg-slate-700",
              )}
            />
            <span
              className={cn(
                "text-sm font-bold",
                stage.state === "done" ? "text-emerald-700" : stage.state === "current" ? "text-[#8a5a00] dark:text-[#e3b04b]" : "text-slate-500",
              )}
            >
              {tr(STAGE_LABELS[stage.key] || stage.key)}
            </span>
            <span className="text-xs text-slate-500">{stageNote(stage)}</span>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: tr("نسبة الإنجاز"), value: `${detail.progress}%`, tone: "" },
          { label: tr("وقت العمل الفعلي"), value: hoursLabel(detail.metrics.work_seconds), tone: "" },
          { label: tr("وقت الانتظار بين الأقسام"), value: hoursLabel(detail.metrics.wait_seconds), tone: detail.metrics.wait_seconds > detail.metrics.work_seconds ? "text-amber-700" : "" },
          { label: tr("مرات الإرجاع"), value: String(detail.metrics.rework_count), tone: detail.metrics.rework_count > 0 ? "text-red-700" : "" },
        ].map((m) => (
          <div key={m.label} className="rounded-xl border bg-white px-4 py-3 dark:bg-slate-900">
            <div className="text-xs text-slate-500">{m.label}</div>
            <div className={cn("text-2xl font-bold", m.tone)}>{m.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1 basis-[480px] overflow-x-auto rounded-2xl border bg-white dark:bg-slate-900">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b bg-slate-50 text-xs text-slate-500 dark:bg-slate-800">
                <th scope="col" className="px-3 py-2 text-start font-semibold">{tr("الصنف")}</th>
                <th scope="col" className="px-3 py-2 text-start font-semibold">{tr("الكمية")}</th>
                <th scope="col" className="px-3 py-2 text-start font-semibold">{tr("الخطوة الحالية")}</th>
                <th scope="col" className="px-3 py-2 text-start font-semibold">{tr("التقدم")}</th>
                <th scope="col" className="px-3 py-2 text-start font-semibold">{tr("المدة")}</th>
                <th scope="col" className="px-3 py-2 text-start font-semibold">{tr("المسؤول")}</th>
              </tr>
            </thead>
            <tbody>
              {detail.items.map((item) => {
                const open = item.open_tasks
                const first = open[0]
                const overdue = open.some((t) => t.due_at && new Date(t.due_at).getTime() < Date.now())
                const due = first?.due_at ? new Date(first.due_at).getTime() - Date.now() : null
                return (
                  <tr key={item.id} className="border-b last:border-0">
                    <th scope="row" className="px-3 py-2.5 text-start font-semibold">
                      <div>{item.title}</div>
                      <div className="font-mono text-[11px] font-normal text-slate-400">{item.item_code}</div>
                    </th>
                    <td className="px-3 py-2.5">{item.qty ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      {item.status === "completed" ? (
                        <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">{tr("مكتمل")}</span>
                      ) : item.status === "cancelled" ? (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-500">{tr("ملغى")}</span>
                      ) : open.length === 0 ? (
                        "—"
                      ) : (
                        <div className="flex flex-col gap-1">
                          {open.map((t) => {
                            const reason = holdReasonLabel(t.hold_reason)
                            return (
                              <span
                                key={t.id}
                                className={cn(
                                  "w-fit rounded-md px-2 py-0.5 text-xs font-semibold",
                                  t.status === "paused" && t.is_blocked
                                    ? "bg-red-50 text-red-700"
                                    : t.status === "paused"
                                      ? "bg-amber-50 text-amber-800"
                                      : t.status === "in_progress"
                                        ? "bg-emerald-50 text-emerald-800"
                                        : "bg-slate-100 text-slate-700",
                                )}
                              >
                                {t.step_label}
                                {t.status === "pending" && ` · ${tr("بانتظار الاستلام")}`}
                                {t.status === "paused" && reason && ` · ${t.is_blocked ? tr("عائق: {0}", tr(reason)) : tr(reason)}`}
                              </span>
                            )
                          })}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-24 rounded-full bg-slate-100 dark:bg-slate-800">
                          <div className={cn("h-1.5 rounded-full", item.progress === 100 ? "bg-emerald-600" : "bg-emerald-400")} style={{ width: `${item.progress}%` }} />
                        </div>
                        <span className="text-xs text-slate-500">{item.progress}%</span>
                      </div>
                    </td>
                    <td className={cn("px-3 py-2.5 text-xs", overdue ? "font-semibold text-red-700" : "text-slate-600")}>
                      {due == null ? formatDuration(item.work_seconds) : due < 0 ? tr("متأخرة {0}", hoursLabel(-due / 1000)) : tr("متبقٍ {0}", hoursLabel(due / 1000))}
                    </td>
                    <td className="px-3 py-2.5 text-xs">{first ? first.claimed_by_name || first.section_name : "—"}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <aside aria-label={tr("سجل النشاط")} className="flex w-full flex-col gap-3 rounded-2xl border bg-white p-4 dark:bg-slate-900 xl:w-[340px] xl:shrink-0">
          <h3 className="text-sm font-bold">{tr("سجل النشاط")}</h3>
          {activity.length === 0 ? (
            <div className="text-xs text-slate-400">{tr("لا يوجد نشاط بعد")}</div>
          ) : (
            <div className="flex max-h-[55vh] flex-col gap-3 overflow-y-auto">
              {activity.map((e) => (
                <div key={e.key} className="flex gap-2.5">
                  <span className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", e.tone)} />
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-semibold">{e.title}</span>
                    {e.detail && <span className="text-xs text-slate-600 dark:text-slate-300">{e.detail}</span>}
                    <span className="text-[11px] text-slate-400">{formatDateTimeToBritish(e.at)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

export default OrderTracker
