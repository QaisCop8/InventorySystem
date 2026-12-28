"use client"

import { tr } from "@/lib/i18n"
import { readJsonResponse } from "@/lib/read-json-response"
import { useEffect, useMemo, useState } from "react"
import { Activity, AlertTriangle, Loader2, Printer, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import Dropdown from "@/components/common/FocusDropdown"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { ReportGrid } from "@/components/reports/report-grid"
import { holdReasonLabel } from "@/lib/task-orders-shared"
import { cn } from "@/lib/utils"
import "./task-orders.css"

// تحليل الاختناقات وزمن الدورة والانتظار — app/api/task-orders/analytics
interface StepRow {
  workflow_name: string
  label: string
  section_name: string
  wip_limit: number | null
  sla_hours: number | null
  done_count: number
  avg_wait_sec: number | null
  avg_work_sec: number | null
  avg_cycle_sec: number | null
  p90_cycle_sec: number | null
  breached_count: number
  rework_count: number
  queued_now: number
  running_now: number
  paused_now: number
  blocked_now: number
  oldest_open_sec: number | null
  total_wait_sec: number
}

interface AnalyticsData {
  range: { from: string; to: string }
  workflow: string | null
  workflows: string[]
  summary: {
    orders_completed: number
    on_time_pct: number | null
    avg_lead_sec: number | null
    avg_draft_to_confirm_sec: number | null
    avg_execution_sec: number | null
    avg_approval_wait_sec: number | null
    flow_efficiency_pct: number | null
    steps_completed: number
    rework_count: number
    open_now: number
  }
  bottleneck: { workflow_name: string; label: string; section_name: string; total_wait_sec: number } | null
  steps: StepRow[]
  holds: { reason: string | null; stop_count: number; held_sec: number }[]
  orders: any[]
  daily: { day: string; started: number; completed: number }[]
}

const today = () => new Date().toISOString().slice(0, 10)
const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
const hours = (sec: number | null | undefined) => (sec == null ? null : Math.round((sec / 3600) * 10) / 10)

// مدة مقروءة: دقائق تحت الساعة، ساعات تحت يومين، وإلا أيام
function duration(sec: number | null | undefined) {
  if (sec == null) return "—"
  if (sec < 3600) return tr("{0} د", Math.max(0, Math.round(sec / 60)))
  if (sec < 48 * 3600) return tr("{0} س", (Math.round((sec / 3600) * 10) / 10).toLocaleString("en-US"))
  return tr("{0} يوم", (Math.round((sec / 86400) * 10) / 10).toLocaleString("en-US"))
}

export function TaskAnalytics() {
  const [from, setFrom] = useState(daysAgo(29))
  const [to, setTo] = useState(today())
  const [workflow, setWorkflow] = useState<string | null>(null)
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [workflows, setWorkflows] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const loadReport = async () => {
    setLoading(true)
    setError("")
    try {
      const params = new URLSearchParams({ from, to })
      if (workflow) params.set("workflow", workflow)
      const response = await fetch(`/api/task-orders/analytics?${params}`)
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("فشل في جلب تحليل الاختناقات"))
      setData(body)
      setWorkflows(body.workflows || [])
    } catch (cause) {
      setData(null)
      setError(cause instanceof Error ? cause.message : tr("فشل في جلب تحليل الاختناقات"))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadReport()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const summary = data?.summary
  const phases = useMemo(() => {
    if (!summary) return []
    return [
      { key: "draft", label: tr("من المسودة حتى التأكيد"), sec: summary.avg_draft_to_confirm_sec, color: "bg-slate-400" },
      { key: "execution", label: tr("التنفيذ"), sec: summary.avg_execution_sec, color: "bg-primary" },
      { key: "approval", label: tr("انتظار الاعتماد"), sec: summary.avg_approval_wait_sec, color: "bg-amber-500" },
    ]
  }, [summary])
  const phaseTotal = phases.reduce((s, p) => s + (p.sec || 0), 0)

  const stepBars = useMemo(() => {
    const rows = (data?.steps || []).filter((r) => r.done_count > 0 || r.queued_now > 0)
    const max = Math.max(1, ...rows.map((r) => (r.avg_wait_sec || 0) + (r.avg_work_sec || 0)))
    return { rows, max }
  }, [data])

  const dailyMax = Math.max(1, ...(data?.daily || []).map((d) => Math.max(d.started, d.completed)))
  const isBottleneck = (r: StepRow) => !!data?.bottleneck && data.bottleneck.label === r.label && data.bottleneck.workflow_name === r.workflow_name && data.bottleneck.section_name === r.section_name

  return (
    <ReportPage loading={loading}>
      <ReportHeader
        icon={Activity}
        category={tr("تتبع أوامر العمل")}
        title={tr("تحليل الاختناقات وزمن الدورة")}
        description={tr("أين تتراكم الطلبيات، كم تنتظر بين الأقسام، وكم يستغرق كل جزء من دورة الطلبية")}
        actions={
          <Button onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!data}>
            <Printer className="me-2 h-4 w-4" />
            {tr("طباعة")}
          </Button>
        }
      />
      <ReportFilters>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <Label>{tr("من تاريخ")}</Label>
            <Input type="date" lang="en" dir="ltr" value={from} onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div>
            <Label>{tr("إلى تاريخ")}</Label>
            <Input type="date" lang="en" dir="ltr" value={to} onChange={(event) => setTo(event.target.value)} />
          </div>
          <div className="file-filters">
            <Label>{tr("سير العمل")}</Label>
            <Dropdown
              value={workflow}
              options={[{ label: tr("كل مسارات العمل"), value: null }, ...workflows.map((name) => ({ label: name, value: name }))]}
              optionLabel="label"
              optionValue="value"
              onChange={(event: any) => setWorkflow(event.value ?? null)}
              className="w-full"
              aria-label={tr("سير العمل")}
            />
          </div>
        </div>
        <div className="report-filter-actions">
          <Button data-report-apply onClick={() => void loadReport()} disabled={loading}>
            {loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}
            {tr("عرض التقرير")}
          </Button>
        </div>
      </ReportFilters>

      {error && <p role="alert" className="rounded-xl border border-[#b42318]/30 bg-[#b42318]/5 px-4 py-3 text-sm font-semibold text-[#b42318] dark:text-[#f08a7e]">{error}</p>}

      {data && summary && (
        <>
          <section className="grid shrink-0 grid-cols-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <ReportSummaryCard label={tr("طلبيات اكتمل تنفيذها")}>{summary.orders_completed.toLocaleString("en-US")}</ReportSummaryCard>
            <ReportSummaryCard label={tr("الالتزام بموعد التسليم")} highlight>{summary.on_time_pct == null ? "—" : `${summary.on_time_pct}%`}</ReportSummaryCard>
            <ReportSummaryCard label={tr("متوسط زمن الطلبية كاملة")}><bdi>{duration(summary.avg_lead_sec)}</bdi></ReportSummaryCard>
            <ReportSummaryCard label={tr("كفاءة التدفق (عمل فعلي ÷ زمن التنفيذ)")}>{summary.flow_efficiency_pct == null ? "—" : `${summary.flow_efficiency_pct}%`}</ReportSummaryCard>
            <ReportSummaryCard label={tr("مرات الإرجاع")}>{summary.rework_count.toLocaleString("en-US")}</ReportSummaryCard>
            <ReportSummaryCard label={tr("مهام مفتوحة الآن")}>{summary.open_now.toLocaleString("en-US")}</ReportSummaryCard>
          </section>

          {data.bottleneck && (
            <div role="status" className="tko tko-panel flex items-start gap-3 px-4 py-3">
              <AlertTriangle className="tko-wait mt-1 h-5 w-5 shrink-0" />
              <div className="text-sm">
                <div className="tko-wait text-[15px] font-bold">{tr("أكبر اختناق: خطوة «{0}» في قسم {1}", data.bottleneck.label, data.bottleneck.section_name)}</div>
                <div>{tr("تراكم عندها {0} من الانتظار (الأصناف المنجزة بالفترة + المنتظرة الآن) — أكثر من أي خطوة أخرى في «{1}».", duration(data.bottleneck.total_wait_sec), data.bottleneck.workflow_name)}</div>
              </div>
            </div>
          )}

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="report-results !min-h-0 !flex-none p-4">
              <h2 className="mb-1 text-[15px] font-bold">{tr("أين يذهب زمن الطلبية")}</h2>
              <p className="mb-3 text-[13px] text-muted-foreground">{tr("متوسط كل مرحلة للطلبيات التي اكتمل تنفيذها في الفترة")}</p>
              {phaseTotal > 0 ? (
                <>
                  <div className="flex h-4 gap-[2px] overflow-hidden rounded bg-muted" role="img" aria-label={phases.map((p) => `${p.label}: ${duration(p.sec)}`).join("، ")}>
                    {phases.map((p) => (p.sec ? <div key={p.key} className={p.color} style={{ width: `${(p.sec / phaseTotal) * 100}%` }} /> : null))}
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {phases.map((p) => (
                      <div key={p.key} className="flex items-center gap-2 text-sm">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${p.color}`} />
                        <span className="text-muted-foreground">{p.label}</span>
                        <b className="ms-auto tabular-nums">{duration(p.sec)}</b>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="py-6 text-center text-sm text-muted-foreground">{tr("لا توجد طلبيات مكتملة في الفترة")}</p>
              )}
            </section>

            <section className="report-results !min-h-0 !flex-none p-4">
              <h2 className="mb-1 text-[15px] font-bold">{tr("الوارد مقابل المنجز يومياً")}</h2>
              <p className="mb-3 text-[13px] text-muted-foreground">{tr("إذا زاد الوارد عن المنجز باستمرار فالعمل يتراكم")}</p>
              <div className="flex h-32 items-end gap-[2px]" role="img" aria-label={tr("الوارد مقابل المنجز يومياً")}>
                {data.daily.map((d) => (
                  <div key={String(d.day)} className="flex h-full min-w-0 flex-1 items-end gap-px" title={`${String(d.day).slice(0, 10)} — ${tr("وارد {0}، منجز {1}", d.started, d.completed)}`}>
                    <div className="w-1/2 rounded-t-sm bg-slate-300 dark:bg-slate-600" style={{ height: `${(d.started / dailyMax) * 100}%` }} />
                    <div className="w-1/2 rounded-t-sm bg-primary" style={{ height: `${(d.completed / dailyMax) * 100}%` }} />
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-4 text-[13px] text-muted-foreground">
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-slate-300 dark:bg-slate-600" />{tr("أصناف دخلت سير العمل")}</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary" />{tr("أصناف اكتملت")}</span>
              </div>
            </section>
          </div>

          <section className="report-results !min-h-0 !flex-none p-4">
            <h2 className="mb-1 text-[15px] font-bold">{tr("الانتظار مقابل العمل لكل خطوة")}</h2>
            <p className="mb-3 text-[13px] text-muted-foreground">{tr("الانتظار: من وصول المهمة للقسم حتى بدء العمل. العمل: وقت العداد الفعلي")}</p>
            {stepBars.rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{tr("لا توجد خطوات منجزة في الفترة")}</p>
            ) : (
              <div className="flex flex-col gap-2">
                {stepBars.rows.map((r) => (
                  <div key={`${r.workflow_name}-${r.label}-${r.section_name}`} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-sm sm:grid-cols-[minmax(120px,220px)_1fr_auto]">
                    <span className={cn("tko truncate", isBottleneck(r) && "font-bold")} title={`${r.workflow_name} · ${r.section_name}`}>
                      {isBottleneck(r) && <AlertTriangle aria-label={tr("أكبر اختناق")} className="tko-wait me-1 inline h-3.5 w-3.5" />}
                      {r.label}
                      <span className="text-[13px] text-muted-foreground"> · {r.section_name}</span>
                    </span>
                    <div className="flex h-3 gap-[2px] overflow-hidden rounded-sm bg-muted max-sm:order-last max-sm:col-span-2">
                      <div className="bg-amber-500" style={{ width: `${((r.avg_wait_sec || 0) / stepBars.max) * 100}%` }} />
                      <div className="bg-primary" style={{ width: `${((r.avg_work_sec || 0) / stepBars.max) * 100}%` }} />
                    </div>
                    <span className="w-32 text-end text-[13px] tabular-nums text-muted-foreground">{duration(r.avg_wait_sec)} / {duration(r.avg_work_sec)}</span>
                  </div>
                ))}
                <div className="mt-1 flex gap-4 text-[13px] text-muted-foreground">
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />{tr("متوسط الانتظار")}</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary" />{tr("متوسط العمل")}</span>
                </div>
              </div>
            )}
          </section>

          <section className="report-results">
            <div className="border-b p-4">
              <h2 className="text-[15px] font-bold">{tr("أداء الخطوات")}</h2>
              <p className="text-[13px] text-muted-foreground">{tr("المتوسطات للمهام المنجزة في الفترة؛ أعمدة «الآن» للوضع الحالي")}</p>
            </div>
            <ReportGrid
              rows={data.steps}
              height={360}
              exportFileName={tr("أداء خطوات سير العمل")}
              emptyText={tr("لا توجد نتائج لعرضها")}
              rowClassName={(row: StepRow) => (isBottleneck(row) ? "report-row-subtotal" : undefined)}
              columns={[
                { key: "workflow_name", label: tr("سير العمل"), width: 150 },
                { key: "label", label: tr("الخطوة"), width: "*", minWidth: 160 },
                { key: "section_name", label: tr("القسم"), width: 130 },
                { key: "done_count", label: tr("منجزة"), type: "number", width: 90, decimals: 0, total: true },
                { key: "avg_wait_h", label: tr("متوسط الانتظار (س)"), type: "number", width: 130, decimals: 1, value: (r: StepRow) => hours(r.avg_wait_sec) },
                { key: "avg_work_h", label: tr("متوسط العمل (س)"), type: "number", width: 120, decimals: 1, value: (r: StepRow) => hours(r.avg_work_sec) },
                { key: "avg_cycle_h", label: tr("متوسط زمن الخطوة (س)"), type: "number", width: 140, decimals: 1, value: (r: StepRow) => hours(r.avg_cycle_sec) },
                { key: "p90_cycle_h", label: tr("90% تنتهي خلال (س)"), type: "number", width: 130, decimals: 1, value: (r: StepRow) => hours(r.p90_cycle_sec) },
                { key: "sla_hours", label: tr("المدة المتوقعة (س)"), type: "number", width: 120, decimals: 1 },
                { key: "breached_pct", label: tr("تجاوز المدة %"), type: "number", width: 110, decimals: 0, value: (r: StepRow) => (r.sla_hours == null || !r.done_count ? null : Math.round((r.breached_count / r.done_count) * 100)) },
                { key: "rework_count", label: tr("إرجاع"), type: "number", width: 80, decimals: 0, total: true },
                { key: "queued_now", label: tr("بانتظار الاستلام الآن"), type: "number", width: 140, decimals: 0, total: true },
                { key: "running_now", label: tr("قيد التنفيذ الآن"), type: "number", width: 120, decimals: 0, total: true },
                { key: "blocked_now", label: tr("عوائق الآن"), type: "number", width: 100, decimals: 0, total: true },
                { key: "oldest_open_h", label: tr("أقدم مهمة مفتوحة (س)"), type: "number", width: 140, decimals: 1, value: (r: StepRow) => hours(r.oldest_open_sec) },
                { key: "wip_limit", label: tr("حد العمل المتزامن"), type: "number", width: 130, decimals: 0 },
              ]}
            />
          </section>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <section className="report-results">
              <div className="border-b p-4">
                <h2 className="text-[15px] font-bold">{tr("أسباب الإيقاف")}</h2>
                <p className="text-[13px] text-muted-foreground">{tr("الإيقافات التي بدأت في الفترة ومدة بقائها متوقفة")}</p>
              </div>
              <ReportGrid
                rows={data.holds}
                height={300}
                exportFileName={tr("أسباب الإيقاف")}
                emptyText={tr("لا توجد إيقافات في الفترة")}
                columns={[
                  { key: "reason_label", label: tr("السبب"), width: "*", minWidth: 160, value: (r: any) => (r.reason ? tr(holdReasonLabel(r.reason) || r.reason) : tr("غير محدد")) },
                  { key: "stop_count", label: tr("مرات الإيقاف"), type: "number", width: 110, decimals: 0, total: true },
                  { key: "held_h", label: tr("ساعات التوقف"), type: "number", width: 120, decimals: 1, total: true, value: (r: any) => hours(r.held_sec) },
                ]}
              />
            </section>

            <section className="report-results">
              <div className="border-b p-4">
                <h2 className="text-[15px] font-bold">{tr("زمن دورة الطلبيات")}</h2>
                <p className="text-[13px] text-muted-foreground">{tr("الطلبيات التي اكتمل تنفيذها في الفترة")}</p>
              </div>
              <ReportGrid
                rows={data.orders}
                height={300}
                exportFileName={tr("زمن دورة الطلبيات")}
                emptyText={tr("لا توجد طلبيات مكتملة في الفترة")}
                rowClassName={(row: any) => (row.on_time === false ? "text-[#b42318] dark:text-[#f08a7e]" : undefined)}
                columns={[
                  { key: "order_number", label: tr("الطلبية"), width: 120 },
                  { key: "customer_name", label: tr("العميل"), width: "*", minWidth: 160 },
                  { key: "item_count", label: tr("أصناف"), type: "number", width: 80, decimals: 0 },
                  { key: "promised", label: tr("الموعد"), width: 100, value: (r: any) => (r.promised_date ? String(r.promised_date).slice(0, 10) : "") },
                  { key: "on_time_label", label: tr("في الموعد"), width: 90, value: (r: any) => (r.on_time == null ? "—" : r.on_time ? tr("نعم") : tr("لا")) },
                  { key: "d2c_h", label: tr("مسودة ← تأكيد (س)"), type: "number", width: 130, decimals: 1, value: (r: any) => hours(r.draft_to_confirm_sec) },
                  { key: "exec_h", label: tr("التنفيذ (س)"), type: "number", width: 110, decimals: 1, value: (r: any) => hours(r.execution_sec) },
                  { key: "work_h", label: tr("منها عمل فعلي (س)"), type: "number", width: 130, decimals: 1, value: (r: any) => hours(r.work_sec) },
                  { key: "appr_h", label: tr("انتظار الاعتماد (س)"), type: "number", width: 130, decimals: 1, value: (r: any) => hours(r.approval_wait_sec) },
                  { key: "lead_h", label: tr("الزمن الكلي (س)"), type: "number", width: 120, decimals: 1, value: (r: any) => hours(r.lead_sec) },
                  { key: "rework_count", label: tr("إرجاع"), type: "number", width: 80, decimals: 0, total: true },
                ]}
              />
            </section>
          </div>
        </>
      )}
    </ReportPage>
  )
}

export default TaskAnalytics
