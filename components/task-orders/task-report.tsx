"use client"

import { tr, appDir } from "@/lib/i18n"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"

import { ReportFilters } from "@/components/reports/report-filters"

import { useEffect, useMemo, useState } from "react"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { RefreshCw, Loader2 } from "lucide-react"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { formatDateTimeToBritish } from "@/lib/utils"
import type { TaskOrderItemDetail, TaskOrderItemRow, TaskWorkflow } from "./types"
import { ACTION_LABELS, STEP_STATUS_LABELS } from "./types"
import { STEP_STATE_CLASS, formatDuration } from "./utils"
import { PriorityTag } from "./task-parts"

const ITEM_STATUS_LABELS: Record<string, string> = {
  in_workflow: tr("جارٍ"),
  completed: tr("مكتمل"),
  cancelled: tr("ملغى"),
}
const ITEM_STATE_CLASS: Record<string, string> = { in_workflow: "is-run" }

export function TaskReport() {
  const { toast } = useToast()
  const [workflows, setWorkflows] = useState<TaskWorkflow[]>([])
  const [items, setItems] = useState<TaskOrderItemRow[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [workflowFilter, setWorkflowFilter] = useState("all")
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")

  const [detailId, setDetailId] = useState<number | null>(null)
  const [detailItem, setDetailItem] = useState<TaskOrderItemDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const fetchWorkflows = async () => {
    try {
      const res = await fetch("/api/task-orders/workflows")
      const data = await res.json()
      setWorkflows(Array.isArray(data) ? data : [])
    } catch {
      // صامت — فلتر سير العمل غير أساسي لعمل التقرير
    }
  }

  const fetchItems = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (statusFilter !== "all") params.set("status", statusFilter)
      if (workflowFilter !== "all") params.set("workflow_id", workflowFilter)
      if (search.trim()) params.set("search", search.trim())
      if (fromDate) params.set("from_date", fromDate)
      if (toDate) params.set("to_date", toDate)
      const res = await fetch(`/api/task-orders/order-items?${params}`)
      const data = await res.json()
      setItems(Array.isArray(data) ? data : [])
    } catch {
      toast({ title: tr("خطأ"), description: tr("فشل في جلب تقرير أصناف الطلبية"), variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchWorkflows()
  }, [])

  useEffect(() => {
    const timeout = setTimeout(fetchItems, 300)
    return () => clearTimeout(timeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, workflowFilter, search, fromDate, toDate])

  const openDetail = async (id: number) => {
    setDetailId(id)
    setDetailLoading(true)
    try {
      const res = await fetch(`/api/task-orders/order-items/${id}`)
      if (!res.ok) throw new Error()
      setDetailItem(await res.json())
    } catch {
      toast({ title: tr("خطأ"), description: tr("فشل في جلب تفاصيل الصنف"), variant: "destructive" })
      setDetailId(null)
    } finally {
      setDetailLoading(false)
    }
  }

  const summary = useMemo(() => {
    const total = items.length
    const inWorkflow = items.filter((i) => i.status === "in_workflow").length
    const completed = items.filter((i) => i.status === "completed").length
    const cancelled = items.filter((i) => i.status === "cancelled").length
    const overdue = items.filter((i) => Number(i.overdue_task_count || 0) > 0).length
    return { total, inWorkflow, completed, cancelled, overdue }
  }, [items])

  return (
    <ReportPage loading={loading}>
      <ReportHeader title={<>{tr("تقرير متابعة أصناف الطلبية")}</>} description={<>{tr("كل الأصناف بحالاتها ومراحلها الحالية وآخر ملاحظة مسجَّلة عليها")}</>} />

      <ReportFilters><div className="grid">
        <div>
          <Label>{tr("بحث")}</Label>
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("رقم الصنف، العنوان، العميل أو الطلبية")} />
        </div>
        <div>
          <Label>{tr("من تاريخ")}</Label>
          <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </div>
        <div>
          <Label>{tr("إلى تاريخ")}</Label>
          <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>
        <div>
          <Label>{tr("الحالة")}</Label>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tr("كل الحالات")}</SelectItem>
            <SelectItem value="in_workflow">{tr("جارٍ")}</SelectItem>
            <SelectItem value="completed">{tr("مكتمل")}</SelectItem>
            <SelectItem value="cancelled">{tr("ملغى")}</SelectItem>
          </SelectContent>
        </Select>
        </div>
        <div>
          <Label>{tr("سير العمل")}</Label>
          <Select value={workflowFilter} onValueChange={setWorkflowFilter}>
          <SelectTrigger>
            <SelectValue placeholder={tr("كل سير العمل")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tr("كل سير العمل")}</SelectItem>
            {workflows.map((w) => (
              <SelectItem key={w.id} value={String(w.id)}>
                {w.name}
                {w.version > 1 ? ` v${w.version}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button data-report-apply onClick={fetchItems}>
          <RefreshCw className={cn("me-2 h-4 w-4", loading && "animate-spin")} />{tr("تحديث")}
        </Button>
      </div></ReportFilters>

      <section className="grid shrink-0 grid-cols-2 gap-[10px] lg:grid-cols-5">
        <ReportSummaryCard label={tr("الإجمالي")} highlight>{summary.total}</ReportSummaryCard>
        <ReportSummaryCard label={tr("جارٍ بسير العمل")}>{summary.inWorkflow}</ReportSummaryCard>
        <ReportSummaryCard label={tr("مكتمل")}>{summary.completed}</ReportSummaryCard>
        <ReportSummaryCard label={tr("ملغى")}>{summary.cancelled}</ReportSummaryCard>
        <ReportSummaryCard label={tr("متأخرة عن المدة المتوقعة")}><span className={summary.overdue > 0 ? "text-[#b42318] dark:text-[#f08a7e]" : undefined}>{summary.overdue}</span></ReportSummaryCard>
      </section>

      <div className="report-results tko">
        <div className="overflow-auto">
          <table className="file-table min-w-[1180px]">
            <thead className="sticky top-0 z-10">
              <tr>
                {[tr("رقم الصنف"), tr("العنوان"), tr("الطلبية / العميل"), tr("سير العمل"), tr("الحالة"), tr("المرحلة الحالية"), tr("الأولوية"), tr("وقت العمل"), tr("آخر ملاحظة"), tr("أنشئ بواسطة"), tr("تاريخ الإنشاء")].map((label) => <th key={label}>{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="cursor-pointer" onClick={() => openDetail(item.id)}>
                  <td>{item.item_code}</td>
                  <td className="max-w-[220px]">
                    <button type="button" className="line-clamp-2 text-start font-bold hover:underline" onClick={(event) => { event.stopPropagation(); void openDetail(item.id) }}>{item.title}</button>
                  </td>
                  <td className="max-w-[200px]">
                    <div className="font-bold">{item.source_order_number || item.customer_order_code || "-"}</div>
                    {item.customer_name && <div className="tko-note truncate">{item.customer_name}</div>}
                  </td>
                  <td>{item.workflow_name}</td>
                  <td><span className={cn("tko-state whitespace-nowrap", ITEM_STATE_CLASS[item.status])}>{ITEM_STATUS_LABELS[item.status] || item.status}</span></td>
                  <td>
                    {item.current_steps || "—"}
                    {Number(item.overdue_task_count || 0) > 0 && <span className="tko-state is-late ms-1.5 whitespace-nowrap">{tr(" متأخر")}</span>}
                  </td>
                  <td>{item.priority === "normal" ? "—" : <PriorityTag priority={item.priority} />}</td>
                  <td className="tko-time whitespace-nowrap">{formatDuration(Number(item.total_work_seconds || 0))}</td>
                  <td className="max-w-[240px] truncate" title={item.last_note || ""}>{item.last_note || "—"}</td>
                  <td>{item.created_by_name || "—"}</td>
                  <td className="whitespace-nowrap">{formatDateTimeToBritish(item.created_at)}</td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={11} className="!py-10 text-center text-muted-foreground">
                    {loading ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : tr("لا توجد أصناف مطابقة")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* نافذة عرض تفاصيل صنف — للعرض والتدقيق فقط (بلا أزرار إجراءات)؛ التحكم الفعلي بالمهام من
          لوحة Kanban، هذه شاشة تقرير/تتبّع تُبرز الحالة والملاحظات وسجلّ الأحداث الكامل. */}
      <Dialog open={detailId !== null} onOpenChange={(open) => !open && setDetailId(null)}>
        <DialogContent className="tko max-h-[90vh] max-w-2xl overflow-y-auto bg-card" dir={appDir()}>
          {detailLoading || !detailItem ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-x-3 gap-y-1 pe-10">
                  {detailItem.title}
                  <span className={cn("tko-state", ITEM_STATE_CLASS[detailItem.status])}>{ITEM_STATUS_LABELS[detailItem.status] || detailItem.status}</span>
                </DialogTitle>
              </DialogHeader>

              <dl className="tko-facts">
                <div>
                  <dt>{tr("رقم الصنف")}</dt>
                  <dd><bdi>{detailItem.item_code}</bdi></dd>
                </div>
                <div>
                  <dt>{tr("سير العمل")}</dt>
                  <dd>{detailItem.workflow_name}</dd>
                </div>
                <div>
                  <dt>{tr("أنشئ بواسطة")}</dt>
                  <dd>{detailItem.created_by_name || "-"}</dd>
                </div>
              </dl>
              {detailItem.description && <p className="text-sm leading-7">{detailItem.description}</p>}

              <div>
                <h3 className="tko-rule">{tr("مراحل التنفيذ")}</h3>
                <ul className="divide-y">
                  {detailItem.instances.map((instance) => (
                    <li key={instance.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                      <div>
                        <b className="text-sm">{instance.step_label}</b>
                        <div className="tko-note">
                          {instance.section_name} · {instance.claimed_by_name || tr("غير مسند")} · <span className="tko-time">{formatDuration(instance.total_duration_seconds)}</span>
                        </div>
                      </div>
                      <span className={cn("tko-state", instance.status === "paused" && instance.is_blocked ? "is-late" : STEP_STATE_CLASS[instance.status])}>{STEP_STATUS_LABELS[instance.status]}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <h3 className="tko-rule">{tr("سجلّ الأحداث والملاحظات")}</h3>
                <ScrollArea dir={appDir()} className="max-h-64">
                  <ol className="tko-log pe-2">
                    {detailItem.logs.map((log) => (
                      <li key={log.id}>
                        <span>
                          <b>{log.user_name || tr("النظام")}</b> {ACTION_LABELS[log.action] || log.action}
                          {log.duration_sec > 0 && <> — <span className="tko-time">{formatDuration(log.duration_sec)}</span></>}
                        </span>
                        <span className="tko-note">{formatDateTimeToBritish(log.at)}</span>
                        {log.note && <span className="tko-note col-span-2">{log.note}</span>}
                      </li>
                    ))}
                  </ol>
                  {detailItem.logs.length === 0 && <div className="tko-note py-3">{tr("لا توجد أحداث بعد")}</div>}
                </ScrollArea>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </ReportPage>
  )
}
