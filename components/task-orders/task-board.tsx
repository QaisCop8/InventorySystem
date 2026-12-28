"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useAuth } from "@/components/auth/auth-context"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import PrimeDropdown from "@/components/common/FocusDropdown"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { NotificationCenter } from "@/components/notifications/notification-center"
import {
  Search, RefreshCw, Play, Pause, CheckCircle2, Undo2, ArrowRightLeft, Loader2, ShieldAlert,
  KanbanSquare, ScanLine, OctagonAlert,
} from "lucide-react"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { HOLD_REASONS, holdReasonLabel } from "@/lib/task-orders-shared"
import { cn } from "@/lib/utils"
import { formatDateTimeToBritish } from "@/lib/utils"
import type { TaskOpenTask, TaskOrderItemDetail, TaskSection, TaskStepInstance, TaskWorkflow, TaskWorkflowStep } from "./types"
import { ACTION_LABELS, STEP_STATUS_LABELS, STEP_TYPE_LABELS } from "./types"
import { STEP_STATE_CLASS, elapsedSecondsSince, formatDuration } from "./utils"
import { PriorityTag, ProgressLine } from "./task-parts"
import { OrderItemsPanel } from "./order-items-panel"
import AttachmentManager from "@/components/common/AttachmentManager"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import "./task-orders.css"

const SPECIAL_STEP_TYPES = new Set(["audit", "approval", "preparation", "loading"])

type GroupedTask = TaskOpenTask & { siblingItemIds: number[] }

type Scope = "mine" | "section" | "all"

const COMPLETED_DAYS_OPTIONS = [
  { value: 1, label: tr("اليوم") },
  { value: 3, label: tr("3 أيام") },
  { value: 7, label: tr("أسبوع") },
  { value: 30, label: tr("شهر") },
]

// حالة SLA لمهمة مفتوحة: due_at يُحسَب بالخادم (إنشاء المهمة + sla_hours للخطوة). كان sla_hours
// يُعرَّف بإدارة سير العمل ولا يظهر في أي مكان باللوحة إطلاقاً.
function slaInfo(task: { due_at?: string | null; status: string }): { overdue: boolean; label: string } | null {
  if (!task.due_at || task.status === "completed") return null
  const diffSeconds = Math.floor((new Date(task.due_at).getTime() - Date.now()) / 1000)
  if (Number.isNaN(diffSeconds)) return null
  const abs = Math.abs(diffSeconds)
  const days = Math.floor(abs / 86400)
  const hours = Math.floor((abs % 86400) / 3600)
  const minutes = Math.floor((abs % 3600) / 60)
  const span = days > 0 ? tr("{0} يوم {1} س", days, hours) : hours > 0 ? tr("{0} س {1} د", hours, minutes) : tr("{0} د", minutes)
  return diffSeconds < 0 ? { overdue: true, label: tr("متأخرة {0}", span) } : { overdue: false, label: tr("متبقٍ {0}", span) }
}

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 }

// ترتيب البطاقات: العائق أولاً ثم المتأخر ثم الجاري ثم المتوقف ثم الجديد — وداخلها الأولوية فالأقدم
function stateRank(t: TaskOpenTask) {
  if (t.status === "completed") return 9
  if (t.status === "paused" && t.is_blocked) return 0
  if (slaInfo(t)?.overdue) return 1
  if (t.status === "in_progress") return 2
  if (t.status === "paused") return 3
  return 4
}

function compareTasks(a: TaskOpenTask, b: TaskOpenTask) {
  return (
    stateRank(a) - stateRank(b) ||
    (PRIORITY_RANK[a.item_priority] ?? 2) - (PRIORITY_RANK[b.item_priority] ?? 2) ||
    new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  )
}

// الحالة مكتوبة بلونها (.tko-state): أخضر معبّأ = يُعمل عليها، كهرماني = متوقفة، أحمر = عائق، رمادي = بانتظار أو منجزة
function taskState(t: TaskOpenTask): { label: string; tone: string } {
  if (t.status === "completed") return { label: tr("منجزة"), tone: "" }
  if (t.status === "in_progress") return { label: tr("قيد التنفيذ"), tone: "is-run" }
  if (t.status === "paused") {
    const reason = holdReasonLabel(t.hold_reason)
    if (t.is_blocked) return { label: reason ? tr("عائق: {0}", tr(reason)) : tr("عائق"), tone: "is-late" }
    return { label: reason ? tr("متوقفة: {0}", tr(reason)) : tr("متوقفة"), tone: "is-wait" }
  }
  return { label: t.claimed_by_user_id ? tr("مسندة") : tr("بانتظار الاستلام"), tone: "" }
}

function qtyNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

interface RealBranch {
  id: number
  branch_code: string
  branch_name: string
  status: number
}

// ترتيب أعمدة اللوحة: BFS بدءاً من خطوة البداية عبر الانتقالات — يُعطي قراءة يسار→يمين منطقية حتى
// مع تفرّع/التقاء متوازيَين؛ أي خطوة معزولة لم تُزرها BFS (لن يحدث عادة بسير عمل سليم) تُذيَّل بالنهاية.
function orderStepsForColumns(workflow: TaskWorkflow): TaskWorkflowStep[] {
  const start = workflow.steps.find((s) => s.is_start)
  if (!start) return workflow.steps
  const visited = new Set<number>([start.id])
  const ordered = [start]
  let frontier = [start.id]
  while (frontier.length > 0) {
    const next: number[] = []
    for (const stepId of frontier) {
      const outgoing = workflow.transitions.filter((t) => t.from_step_id === stepId)
      for (const t of outgoing) {
        if (visited.has(t.to_step_id)) continue
        visited.add(t.to_step_id)
        const step = workflow.steps.find((s) => s.id === t.to_step_id)
        if (step) {
          ordered.push(step)
          next.push(step.id)
        }
      }
    }
    frontier = next
  }
  for (const step of workflow.steps) {
    if (!visited.has(step.id)) ordered.push(step)
  }
  return ordered
}

export function TaskBoard() {
  const { user } = useAuth()
  const { toast } = useToast()
  const userId = user?.id ?? null
  // صلاحيات متابعة الطلبات (شاشة الصلاحيات): رؤية كل المهام، التحويل، والإجراءات الإجبارية — قبل وصولها لقائمة
  // المستخدم المخزّنة يبقى السلوك القديم (مدير النظام)
  const can = useTransactionPermission()
  const roleAdmin = user?.role === "مدير النظام"
  const canSeeAll = can("task_board", "view", roleAdmin)
  const canTransfer = can("task_board", "update", roleAdmin)
  const canForce = can("task_board", "delete", roleAdmin)

  const [workflows, setWorkflows] = useState<TaskWorkflow[]>([])
  const [sections, setSections] = useState<TaskSection[]>([])
  const [branches, setBranches] = useState<RealBranch[]>([])
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<number | "all">("all")
  const [tasks, setTasks] = useState<TaskOpenTask[]>([])
  const [loadingTasks, setLoadingTasks] = useState(false)
  const [searchText, setSearchText] = useState("")
  const [scope, setScope] = useState<Scope>("mine")
  const [branchFilter, setBranchFilter] = useState<string>("all")
  const [completedDays, setCompletedDays] = useState(1)
  const [overdueOnly, setOverdueOnly] = useState(false)
  const [forceRejectInstanceId, setForceRejectInstanceId] = useState<number | null>(null)
  const [, setTick] = useState(0)

  const [detailItemId, setDetailItemId] = useState<number | null>(null)
  const [detailItem, setDetailItem] = useState<TaskOrderItemDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [rejectingInstanceId, setRejectingInstanceId] = useState<number | null>(null)
  // مُضبَطة فقط عند الرفض من الشريط المبسَّط (خطوات تدقيق/اعتماد/تجهيز/تحميل) — تُحوِّل confirmReject
  // لرفض كل أصناف الطلبية المفتوحة بنفس الخطوة دفعة واحدة بدل صنف واحد فقط.
  const [rejectOrderContext, setRejectOrderContext] = useState<{ customerOrderId: number; stepId: number } | null>(null)
  const [rejectNote, setRejectNote] = useState("")
  const [transferringInstanceId, setTransferringInstanceId] = useState<number | null>(null)
  const [transferTarget, setTransferTarget] = useState<{ sectionId: string; userId: string; reason: string }>({ sectionId: "", userId: "", reason: "" })
  const [noteDialog, setNoteDialog] = useState<{ instanceId: number; action: "stop" | "complete" | "force_complete" | "start"; label: string } | null>(null)
  const [noteDialogExtra, setNoteDialogExtra] = useState<{ needStartFirst?: boolean } | null>(null)
  const [noteDialogText, setNoteDialogText] = useState("")
  const [allLoadingChecked, setAllLoadingChecked] = useState(true)
  const [forceCloseInstanceId, setForceCloseInstanceId] = useState<number | null>(null)
  // مركز العمل: إظهار المنجزة بالأعمدة، نافذة الإيقاف بسبب، مسودات الكمية المنجزة، مسح الباركود
  const [showCompleted, setShowCompleted] = useState(false)
  const [holdDialog, setHoldDialog] = useState<{ instanceId: number; mode: "pause" | "block" } | null>(null)
  const [holdReason, setHoldReason] = useState<string>("")
  const [holdNote, setHoldNote] = useState("")
  const [qtyDrafts, setQtyDrafts] = useState<Record<number, string>>({})
  const [scanText, setScanText] = useState("")

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 1000)
    return () => clearInterval(interval)
  }, [])

  const fetchWorkflows = async () => {
    try {
      const res = await fetch("/api/task-orders/workflows")
      const data = await res.json()
      const active = (Array.isArray(data) ? data : []).filter((w: TaskWorkflow) => w.is_active)
      setWorkflows(active)
    } catch {
      toast({ title: tr("خطأ"), description: tr("فشل في جلب سير العمل"), variant: "destructive" })
    }
  }

  const fetchSections = async () => {
    try {
      const res = await fetch("/api/task-orders/sections")
      const data = await res.json()
      setSections(Array.isArray(data) ? data : [])
    } catch {
      // صامت
    }
  }

  const fetchBranches = async () => {
    try {
      const res = await fetch("/api/branches")
      const data = await res.json()
      setBranches(Array.isArray(data) ? data : [])
    } catch {
      // صامت
    }
  }

  const fetchTasks = async (workflowId: number | "all") => {
    setLoadingTasks(true)
    try {
      const params = new URLSearchParams({ completed_days: String(completedDays) })
      if (workflowId !== "all") params.set("workflow_id", String(workflowId))
      const res = await fetch(`/api/task-orders/tasks?${params}`)
      const data = await res.json()
      setTasks(Array.isArray(data) ? data : [])
    } catch {
      toast({ title: tr("خطأ"), description: tr("فشل في جلب المهام"), variant: "destructive" })
    } finally {
      setLoadingTasks(false)
    }
  }

  useEffect(() => {
    fetchWorkflows()
    fetchSections()
    fetchBranches()
  }, [])

  useEffect(() => {
    fetchTasks(selectedWorkflowId)
    const interval = setInterval(() => fetchTasks(selectedWorkflowId), 20000)
    return () => clearInterval(interval)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWorkflowId, completedDays])

  const mySectionIds = useMemo(() => {
    if (!userId) return new Set<number>()
    return new Set(sections.filter((s) => s.members.some((m) => Number(m.user_id) === Number(userId))).map((s) => s.id))
  }, [sections, userId])

  // فرع "الكل" (branch_id = null) في سير عمل أو قسم يُعامَل كمتقاطع مع كل فرع محدَّد — نفس منطق
  // التداخل الموسَّع المعتمد بإدارة سير العمل، بدل استبعاده عند اختيار فرع بعينه.
  const sectionBranchMap = useMemo(() => new Map(sections.map((s) => [s.id, s.branch_id])), [sections])

  const filteredWorkflows = useMemo(() => {
    if (branchFilter === "all") return workflows
    const branchId = Number(branchFilter)
    return workflows.filter((w) => w.branch_id === null || w.branch_id === branchId)
  }, [workflows, branchFilter])

  // "الكل" هو الافتراضي دوماً — لا يُستبدَل تلقائياً بأي سير عمل بعينه؛ فقط اختيار سير عمل محدد
  // يعود لـ"الكل" إن خرج عن نطاق فلتر الفرع الحالي.
  useEffect(() => {
    setSelectedWorkflowId((prev) => {
      if (prev === "all") return "all"
      return filteredWorkflows.some((w) => w.id === prev) ? prev : "all"
    })
  }, [branchFilter, filteredWorkflows])

  const selectedWorkflow = selectedWorkflowId === "all" ? null : workflows.find((w) => w.id === selectedWorkflowId) || null
  const orderedSteps = useMemo(() => (selectedWorkflow ? orderStepsForColumns(selectedWorkflow) : []), [selectedWorkflow])

  // ترتيب خطوات كل سير عمل نشِط مسبقاً — يُستخدَم بوضع "الكل" لتجميع المهام بحسب موضع الخطوة
  // (الأولى، الثانية...) عبر كل سير عمل معاً، بدل الاعتماد على معرّف خطوة بعينه من سير عمل واحد.
  const workflowStepOrder = useMemo(() => {
    const map = new Map<number, TaskWorkflowStep[]>()
    for (const w of workflows) map.set(w.id, orderStepsForColumns(w))
    return map
  }, [workflows])

  // من يعمل على المهمة (مطابق لـ assertWorkAccess بالخادم): خطوة "لمستخدم معين" ⇐ مستلمها فقط؛ خطوة "كل القسم" ⇐
  // عضو القسم ما لم يستلمها غيره. ما عدا ذلك (حتى بـ"كل المهام" أو لمدير النظام) يُعرض للقراءة فقط.
  const canWork = useCallback((t: { assignment_type?: string | null; claimed_by_user_id?: string | number | null; effective_section_id: number }) => {
    if (!userId) return false
    const claimedBy = t.claimed_by_user_id ? Number(t.claimed_by_user_id) : null
    if (t.assignment_type === "specific") return claimedBy === Number(userId)
    if (claimedBy && claimedBy !== Number(userId)) return false
    return mySectionIds.has(t.effective_section_id)
  }, [userId, mySectionIds])

  const visibleTasks = useMemo(() => {
    let list = tasks
    if (branchFilter !== "all") {
      const branchId = Number(branchFilter)
      list = list.filter((t) => {
        const b = sectionBranchMap.get(t.effective_section_id)
        return b === null || b === undefined || b === branchId
      })
    }
    if (scope === "mine") list = list.filter((t) => canWork(t) || Number(t.claimed_by_user_id) === Number(userId))
    else if (scope === "section") list = list.filter((t) => mySectionIds.has(t.effective_section_id) || Number(t.claimed_by_user_id) === Number(userId))
    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase()
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.item_code.toLowerCase().includes(q) ||
          (t.customer_name || "").toLowerCase().includes(q) ||
          (t.source_order_number || "").toLowerCase().includes(q),
      )
    }
    if (overdueOnly) list = list.filter((t) => slaInfo(t)?.overdue)
    return list
  }, [tasks, scope, mySectionIds, userId, searchText, branchFilter, sectionBranchMap, overdueOnly, canWork])

  const overdueCount = visibleTasks.filter((t) => slaInfo(t)?.overdue).length

  interface BoardColumn {
    key: string
    label: string
    subtitle: string
    tasks: GroupedTask[]
  }

  // خطوات تدقيق/اعتماد/تجهيز/تحميل تُراجَع لكل أصناف الطلبية معاً (لوحة الأصناف الشقيقة أصلاً تعرضها
  // دفعة واحدة داخل نافذة التفاصيل) — فبطاقة واحدة بلوحة Kanban تكفي لتمثيل الطلبية كلها بهذه الخطوة،
  // لا بطاقة منفصلة لكل صنف. التجميع بحسب (step_id, customer_order_id) فقط — أصناف بلا طلبية (أُنشئت
  // مباشرة من لوحة الإدارة) أو خطوات عادية تبقى بطاقة لكل صنف كما هي.
  const groupTasksForDisplay = (list: TaskOpenTask[]): GroupedTask[] => {
    const groups = new Map<string, GroupedTask>()
    const passthrough: GroupedTask[] = []
    for (const t of list) {
      if (!(SPECIAL_STEP_TYPES.has(t.step_type) || t.show_all_items || t.print_barcode) || !t.customer_order_id) {
        passthrough.push({ ...t, siblingItemIds: [t.order_item_id] })
        continue
      }
      const key = `${t.step_id}:${t.customer_order_id}`
      const existing = groups.get(key)
      if (existing) existing.siblingItemIds.push(t.order_item_id)
      else groups.set(key, { ...t, siblingItemIds: [t.order_item_id] })
    }
    return [...passthrough, ...groups.values()]
  }

  const openVisible = useMemo(() => visibleTasks.filter((t) => t.status !== "completed"), [visibleTasks])

  const kpi = useMemo(() => {
    const paused = openVisible.filter((t) => t.status === "paused")
    return {
      pending: openVisible.filter((t) => t.status === "pending").length,
      running: openVisible.filter((t) => t.status === "in_progress").length,
      paused: paused.length,
      blocked: paused.filter((t) => t.is_blocked).length,
      completed: visibleTasks.filter((t) => t.status === "completed").length,
    }
  }, [openVisible, visibleTasks])

  // حمل كل قسم (قيد العمل + المتوقفة) من كل المهام لا من نطاق العرض — يُقارَن بحد العمل المتزامن للقسم
  const sectionLoad = useMemo(() => {
    const load = new Map<number, number>()
    for (const t of tasks) {
      if (t.status === "in_progress" || t.status === "paused") load.set(t.effective_section_id, (load.get(t.effective_section_id) || 0) + 1)
    }
    return load
  }, [tasks])
  const sectionById = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections])

  interface StageColumn {
    key: string
    label: string
    subtitle: string
    sectionId: number | null
    tasks: GroupedTask[]
  }

  // أعمدة اللوحة = مراحل سير العمل (عند اختيار سير عمل) أو أقسام التنفيذ (عند «الكل») مرتبة حسب أول
  // موضع لها في سير العمل — بدل أعمدة الحالة القديمة، ليظهر أين تتكدس الطلبيات.
  const stageColumns: StageColumn[] = useMemo(() => {
    const list = showCompleted ? visibleTasks : openVisible
    const sortTasks = (arr: GroupedTask[]) => [...arr].sort(compareTasks)
    if (selectedWorkflow) {
      return orderedSteps.map((step) => ({
        key: `step-${step.id}`,
        label: step.label,
        subtitle: sectionById.get(step.section_id)?.name || step.section_name || "",
        sectionId: step.section_id,
        tasks: sortTasks(groupTasksForDisplay(list.filter((t) => t.step_id === step.id))),
      }))
    }
    const bySection = new Map<number, { rank: number; name: string; tasks: TaskOpenTask[] }>()
    for (const t of list) {
      const steps = workflowStepOrder.get(t.workflow_id) || []
      const index = steps.findIndex((s) => s.id === t.step_id)
      const entry = bySection.get(t.effective_section_id) || { rank: Number.MAX_SAFE_INTEGER, name: t.section_name, tasks: [] }
      entry.rank = Math.min(entry.rank, index < 0 ? 999 : index)
      entry.tasks.push(t)
      bySection.set(t.effective_section_id, entry)
    }
    return [...bySection.entries()]
      .sort((a, b) => a[1].rank - b[1].rank || a[1].name.localeCompare(b[1].name))
      .map(([sectionId, entry]) => ({
        key: `sec-${sectionId}`,
        label: entry.name,
        subtitle: tr("{0} عضو", sectionById.get(sectionId)?.members.length ?? 0),
        sectionId,
        tasks: sortTasks(groupTasksForDisplay(entry.tasks)),
      }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showCompleted, visibleTasks, openVisible, selectedWorkflow, orderedSteps, sectionById, workflowStepOrder])

  // طابوري: ما أعمل عليه الآن + التالي مما يحق لي استلامه، مرتباً بالعائق/التأخير/الأولوية
  const myCurrent = useMemo(
    () => tasks.filter((t) => t.status === "in_progress" && Number(t.claimed_by_user_id) === Number(userId)).sort(compareTasks),
    [tasks, userId],
  )
  const myNext = useMemo(
    () =>
      groupTasksForDisplay(
        tasks.filter((t) => (t.status === "pending" || (t.status === "paused" && Number(t.claimed_by_user_id) === Number(userId))) && canWork(t)),
      )
        .sort(compareTasks)
        .slice(0, 8),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, userId, canWork],
  )

  const openItem = async (id: number) => {
    setDetailItemId(id)
    setDetailLoading(true)
    setRejectingInstanceId(null)
    setRejectOrderContext(null)
    setTransferringInstanceId(null)
    setForceRejectInstanceId(null)
    setAllLoadingChecked(true)
    try {
      const res = await fetch(`/api/task-orders/order-items/${id}`)
      if (!res.ok) throw new Error()
      setDetailItem(await res.json())
    } catch {
      toast({ title: tr("خطأ"), description: tr("فشل في جلب تفاصيل الصنف"), variant: "destructive" })
      setDetailItemId(null)
    } finally {
      setDetailLoading(false)
    }
  }

  const refreshDetail = async () => {
    if (detailItemId === null) return
    setDetailLoading(true)
    try {
      const res = await fetch(`/api/task-orders/order-items/${detailItemId}`)
      if (!res.ok) throw new Error()
      setDetailItem(await res.json())
    } catch {
      toast({ title: tr("خطأ"), description: tr("فشل في تحديث تفاصيل الصنف"), variant: "destructive" })
      setDetailItemId(null)
    } finally {
      setDetailLoading(false)
    }
  }

  const callInstanceAction = async (path: string, instanceId: number, body: Record<string, any> = {}) => {
    if (!userId) return false
    setActionBusy(true)
    try {
      const res = await fetch(`/api/task-orders/tasks/${instanceId}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, ...body }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || tr("فشل تنفيذ العملية"))
      await refreshDetail()
      await fetchTasks(selectedWorkflowId)
      toast({ title: tr("تم"), description: tr("تم تنفيذ العملية بنجاح") })
      return true
    } catch (error: any) {
      toast({ title: tr("تعذّر التنفيذ"), description: error?.message || tr("خطأ غير متوقع"), variant: "destructive" })
      return false
    } finally {
      setActionBusy(false)
    }
  }

  const handleStart = (instanceId: number) => callInstanceAction("start", instanceId)
  // خطوات تدقيق/اعتماد/تجهيز/تحميل لا تعرض "بدء"/"إيقاف مؤقت" (لا تتبّع وقت عمل تفصيلي بها، فقط
  // مراجعة/تجهيز/فحص أصناف الطلبية دفعة واحدة) — زر "تم" يبدأ المهمة ضمنياً إن لم تكن قد بدأت بعد
  // ثم يُنهيها مباشرة، فيبدو للمستخدم كإجراء واحد بسيط. ولأن بطاقة اللوحة تمثِّل الطلبية كلها لا صنفاً
  // بمفرده لهذه الخطوات (انظر groupTasksForDisplay)، "تم" هنا يُنهي كل صنف مفتوح بنفس الخطوة على نفس
  // الطلبية دفعة واحدة عبر نقطة النهاية الجماعية، لا هذا الصنف وحده.
  const handleMarkDone = async (instance: TaskStepInstance, customerOrderId: number | null) => {
    if (!userId) return
    if (customerOrderId) {
      setActionBusy(true)
      try {
        const res = await fetch(`/api/task-orders/customer-orders/${customerOrderId}/steps/${instance.step_id}/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data?.error || tr("فشل تنفيذ العملية"))
        await refreshDetail()
        toast({ title: tr("تم"), description: tr("تم إنهاء المرحلة لكل أصناف الطلبية") })
        setDetailItemId(null)
      } catch (error: any) {
        toast({ title: tr("تعذّر التنفيذ"), description: error?.message || tr("خطأ غير متوقع"), variant: "destructive" })
      } finally {
        setActionBusy(false)
      }
      return
    }
    if (instance.status !== "in_progress") {
      const started = await callInstanceAction("start", instance.id)
      if (!started) return
    }
    await callInstanceAction("complete", instance.id, {})
  }
  // إغلاق إجباري: يُلغي كل مهام/أصناف الطلبية بالكامل (لا هذا الصنف وحده) ويُحدِّث الطلب الفعلي
  // المرتبط بها إلى "مغلق" (orders.order_status2 = 6) — إجراء مدير النظام حصراً، لذا يُشترَط تأكيد
  // صريح عبر ConfirmDialogYesNo قبل التنفيذ.
  const confirmForceClose = async () => {
    if (!forceCloseInstanceId || !userId) return
    setActionBusy(true)
    try {
      const res = await fetch(`/api/task-orders/tasks/${forceCloseInstanceId}/force-close-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || tr("فشل الإغلاق الإجباري"))
      toast({ title: tr("تم"), description: tr("تم إغلاق الطلبية بشكل إجباري") })
      setForceCloseInstanceId(null)
      await refreshDetail()
      setDetailItemId(null)
    } catch (error: any) {
      toast({ title: tr("تعذّر الإغلاق"), description: error?.message || tr("خطأ غير متوقع"), variant: "destructive" })
    } finally {
      setActionBusy(false)
    }
  }
  const openNoteDialog = (instanceId: number, action: "stop" | "complete" | "force_complete" | "start", label: string) => {
    setNoteDialog({ instanceId, action, label })
    setNoteDialogText("")
  }
  const confirmNoteAction = async () => {
    if (!noteDialog) return
    const body: Record<string, any> = { note: noteDialogText.trim() || undefined }
    setActionBusy(true)
    try {
      if (noteDialog.action === "start") {
        const ok = await callInstanceAction("start", noteDialog.instanceId, body)
        if (ok) {
          setNoteDialog(null)
          setNoteDialogText("")
          setNoteDialogExtra(null)
        }
        return
      }

      if (noteDialog.action === "complete") {
        // If we need to start first (paused -> completed), start then complete
        if (noteDialogExtra?.needStartFirst) {
          const started = await callInstanceAction("start", noteDialog.instanceId, body)
          if (!started) throw new Error(tr("فشل بدء المهمة"))
          const completed = await callInstanceAction("complete", noteDialog.instanceId, body)
          if (!completed) throw new Error(tr("فشل إنهاء المهمة"))
          setNoteDialog(null)
          setNoteDialogText("")
          setNoteDialogExtra(null)
          return
        }

        const ok = await callInstanceAction("complete", noteDialog.instanceId, body)
        if (ok) {
          setNoteDialog(null)
          setNoteDialogText("")
          setNoteDialogExtra(null)
        }
        return
      }

      const path = noteDialog.action === "force_complete" ? "complete" : noteDialog.action
      if (noteDialog.action === "force_complete") body.force = true
      const ok = await callInstanceAction(path, noteDialog.instanceId, body)
      if (ok) {
        setNoteDialog(null)
        setNoteDialogText("")
        setNoteDialogExtra(null)
      }
    } catch (error: any) {
      // callInstanceAction already toasts on error; nothing extra required
      setNoteDialogExtra(null)
    } finally {
      setActionBusy(false)
    }
  }
  const confirmReject = async () => {
    if (!rejectingInstanceId || !rejectNote.trim()) return
    if (rejectOrderContext) {
      if (!userId) return
      setActionBusy(true)
      try {
        const res = await fetch(
          `/api/task-orders/customer-orders/${rejectOrderContext.customerOrderId}/steps/${rejectOrderContext.stepId}/reject`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, reason: rejectNote }),
          },
        )
        const data = await res.json()
        if (!res.ok) throw new Error(data?.error || tr("فشل تنفيذ العملية"))
        await refreshDetail()
        toast({ title: tr("تم"), description: tr("تم رفض كل أصناف الطلبية بهذه المرحلة") })
        setRejectingInstanceId(null)
        setRejectOrderContext(null)
        setRejectNote("")
      } catch (error: any) {
        toast({ title: tr("تعذّر التنفيذ"), description: error?.message || tr("خطأ غير متوقع"), variant: "destructive" })
      } finally {
        setActionBusy(false)
      }
      return
    }
    const ok = await callInstanceAction("reject", rejectingInstanceId, { reason: rejectNote })
    if (ok) {
      setRejectingInstanceId(null)
      setRejectNote("")
      setDetailItemId(null)
    }
  }
  const forceReject = (instanceId: number, reason: string) => callInstanceAction("reject", instanceId, { reason, force: true })
  const confirmTransfer = async () => {
    if (!transferringInstanceId || !transferTarget.reason.trim()) return
    const ok = await callInstanceAction("transfer", transferringInstanceId, {
      toSectionId: transferTarget.sectionId ? Number(transferTarget.sectionId) : null,
      toUserId: transferTarget.userId || null,
      reason: transferTarget.reason,
    })
    if (ok) {
      setTransferringInstanceId(null)
      setTransferTarget({ sectionId: "", userId: "", reason: "" })
    }
  }

  // بطاقات خطوات التدقيق/الاعتماد/التجهيز/التحميل تمثّل الطلبية كلها (انظر groupTasksForDisplay) —
  // إجراؤها الصحيح "تم" الجماعي من نافذة التفاصيل، لا البدء المباشر من الطابور.
  const isOrderLevelTask = (t: TaskOpenTask) =>
    !!t.customer_order_id && (SPECIAL_STEP_TYPES.has(t.step_type) || !!t.show_all_items || !!t.print_barcode)

  const startFromQueue = async (t: GroupedTask) => {
    if (isOrderLevelTask(t)) {
      await openItem(t.order_item_id)
      return
    }
    await callInstanceAction("start", t.id)
  }

  const saveDoneQty = async (t: TaskOpenTask) => {
    const raw = qtyDrafts[t.id]
    if (raw === undefined || raw.trim() === "") {
      toast({ title: tr("الكمية المنجزة"), description: tr("أدخل الكمية المنجزة أولاً"), variant: "destructive" })
      return
    }
    const ok = await callInstanceAction("progress", t.id, { done_qty: Number(raw) })
    if (ok) setQtyDrafts((drafts) => {
      const next = { ...drafts }
      delete next[t.id]
      return next
    })
  }

  // أسباب الإيقاف المعروضة: ما تسمح به الخطوة (فارغ = الكل)، ثم حسب نوع النافذة (العائق = الأسباب المعيقة + سبب آخر)
  const holdOptionsFor = (instanceId: number, mode: "pause" | "block") => {
    const allowed =
      tasks.find((t) => t.id === instanceId)?.hold_reasons ||
      detailItem?.instances.find((i) => i.id === instanceId)?.hold_reasons ||
      []
    const byStep = allowed.length ? HOLD_REASONS.filter((r) => allowed.includes(r.code)) : [...HOLD_REASONS]
    const byMode = mode === "block" ? byStep.filter((r) => r.blocking || r.code === "other") : byStep
    return byMode.length ? byMode : byStep
  }
  const holdOptions = holdDialog ? holdOptionsFor(holdDialog.instanceId, holdDialog.mode) : []

  const openHold = (instanceId: number, mode: "pause" | "block") => {
    const options = holdOptionsFor(instanceId, mode)
    const preferred = mode === "block" ? "materials" : "break"
    setHoldDialog({ instanceId, mode })
    setHoldReason(options.some((r) => r.code === preferred) ? preferred : options[0]?.code || "")
    setHoldNote("")
  }

  const confirmHold = async () => {
    if (!holdDialog) return
    if (!holdReason) {
      toast({ title: tr("سبب الإيقاف"), description: tr("اختر سبب الإيقاف"), variant: "destructive" })
      return
    }
    if (holdReason === "other" && !holdNote.trim()) {
      toast({ title: tr("سبب الإيقاف"), description: tr("اكتب سبب الإيقاف"), variant: "destructive" })
      return
    }
    const ok = await callInstanceAction("stop", holdDialog.instanceId, { reason: holdReason, note: holdNote.trim() || undefined })
    if (ok) setHoldDialog(null)
  }

  const handleScan = () => {
    const code = scanText.trim().toLowerCase()
    if (!code) return
    const same = (t: TaskOpenTask) => (t.item_code || "").toLowerCase() === code
    const match = tasks.find((t) => t.status !== "completed" && same(t)) || tasks.find(same)
    if (!match) {
      toast({ title: tr("لا توجد مهمة"), description: tr("لا توجد مهمة مفتوحة للصنف {0}", scanText.trim()), variant: "destructive" })
      return
    }
    setScanText("")
    void openItem(match.order_item_id)
  }

  const liveSecondsOf = (t: TaskOpenTask) =>
    t.has_running_timer ? t.total_duration_seconds + elapsedSecondsSince(t.running_since) : t.total_duration_seconds

  const slaText = (t: TaskOpenTask) => {
    const sla = slaInfo(t)
    return sla && <span className={cn("text-[13px] font-bold", sla.overdue ? "tko-late" : "tko-ok")}>{sla.label}</span>
  }

  const renderTaskCard = (t: GroupedTask) => {
    const state = taskState(t)
    const isGroup = t.siblingItemIds.length > 1
    return (
      <button
        key={`${t.id}-${t.siblingItemIds.length}`}
        type="button"
        onClick={() => openItem(t.order_item_id)}
        className={cn("tko-card", t.status === "paused" && t.is_blocked && "is-late", t.status === "completed" && "is-done")}
      >
        <span className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className={cn("tko-state", state.tone)}>{state.label}</span>
          <span dir="ltr" className="tko-note truncate">{t.source_order_number || t.item_code}</span>
        </span>
        <span className="line-clamp-2 text-[15px] font-bold leading-6">
          {isGroup ? tr("الطلبية — {0} أصناف", t.siblingItemIds.length) : t.title}
        </span>
        {t.customer_name && <span className="tko-note truncate">{t.customer_name}</span>}
        {!selectedWorkflow && <span className="tko-note truncate">{t.step_label} · {t.workflow_name}</span>}
        {t.status !== "completed" && <ProgressLine done={qtyNumber(t.done_qty)} total={qtyNumber(t.item_qty)} />}
        {(t.item_priority !== "normal" || slaInfo(t)) && (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {slaText(t)}
            <PriorityTag priority={t.item_priority} />
          </span>
        )}
        <span className="mt-0.5 flex w-full items-center justify-between gap-2 border-t pt-1.5">
          <span className="tko-note truncate">{t.claimed_by_name || tr("غير مسند")}</span>
          {(t.status === "in_progress" || t.total_duration_seconds > 0) && <span className="tko-time">{formatDuration(liveSecondsOf(t))}</span>}
        </span>
      </button>
    )
  }

  const stats = [
    { key: "pending", label: tr("بانتظار الاستلام"), value: kpi.pending, hint: tr("في نطاق العرض"), tone: "" },
    { key: "running", label: tr("قيد التنفيذ"), value: kpi.running, hint: tr("العداد يعمل"), tone: "tko-ok" },
    { key: "paused", label: tr("متوقفة أو عليها عائق"), value: kpi.paused, hint: tr("عوائق: {0}", kpi.blocked), tone: kpi.paused > 0 ? "tko-wait" : "" },
    {
      key: "overdue",
      label: tr("متأخرة عن المدة المتوقعة"),
      value: overdueCount,
      hint: overdueOnly ? tr("إلغاء التصفية") : tr("عرض المتأخرة فقط"),
      tone: overdueCount > 0 ? "tko-late" : "",
      onClick: () => setOverdueOnly((v) => !v),
      active: overdueOnly,
    },
    {
      key: "completed",
      label: tr("منجزة خلال الفترة"),
      value: kpi.completed,
      hint: showCompleted ? tr("إخفاؤها من اللوحة") : tr("إظهارها في اللوحة"),
      tone: "",
      onClick: () => setShowCompleted((v) => !v),
      active: showCompleted,
    },
  ]

  return (
    <div dir={appDir()} className="tko flex flex-col gap-4">
      <VoucherListHero
        title={tr("مركز العمل")}
        subtitle={tr("كل ما ينتظرك الآن، مرتباً حسب الموعد والأولوية")}
        icon={KanbanSquare}
        category={tr("تتبع أوامر العمل")}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => fetchTasks(selectedWorkflowId)} disabled={loadingTasks}>
              <RefreshCw className={cn("me-2 h-4 w-4", loadingTasks && "animate-spin")} />
              {tr("تحديث")}
            </Button>
            {userId && <NotificationCenter userId={userId} />}
          </div>
        }
      />

      <div className="tko-panel tko-bar file-filters">
        <div className="tko-field max-sm:w-full">
          <span className="tko-label">{tr("نطاق العرض")}</span>
          <div role="group" aria-label={tr("نطاق العرض")} className="tko-seg">
            {[
              { label: tr("مهامي"), value: "mine" as Scope },
              { label: tr("أقسامي"), value: "section" as Scope },
              ...(canSeeAll ? [{ label: tr("كل الأقسام"), value: "all" as Scope }] : []),
            ].map((option) => (
              <button key={option.value} type="button" aria-pressed={scope === option.value} onClick={() => setScope(option.value)}>
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="tko-field flex-1 basis-[210px]">
          <span className="tko-label">{tr("سير العمل")}</span>
          <div className="invoice-currency-dropdown-wrap">
            <PrimeDropdown
              value={selectedWorkflowId}
              options={[
                { id: "all", label: tr("كل سير العمل (حسب القسم)") },
                ...filteredWorkflows.map((w) => ({ id: w.id, label: w.version > 1 ? tr("{0} (إصدار {1})", w.name, w.version) : w.name })),
              ]}
              optionLabel="label"
              optionValue="id"
              filter
              className="invoice-currency-dropdown w-full"
              panelClassName="invoice-currency-dropdown-panel"
              appendTo="self"
              onChange={(e: any) => setSelectedWorkflowId(e.value)}
            />
          </div>
        </div>
        <div className="tko-field flex-1 basis-[150px]">
          <span className="tko-label">{tr("الفرع")}</span>
          <div className="invoice-currency-dropdown-wrap">
            <PrimeDropdown
              value={branchFilter}
              options={[{ label: tr("الكل"), value: "all" }, ...branches.map((b) => ({ label: b.branch_name, value: String(b.id) }))]}
              optionLabel="label"
              optionValue="value"
              filter
              className="invoice-currency-dropdown w-full"
              panelClassName="invoice-currency-dropdown-panel"
              appendTo="self"
              onChange={(e: any) => setBranchFilter(e.value)}
            />
          </div>
        </div>
        <label className="tko-field flex-[2] basis-[230px]">
          <span className="tko-label">{tr("بحث")}</span>
          <span className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder={tr("رقم الصنف، العنوان، العميل أو رقم الطلبية")} className="h-9 ps-8" />
          </span>
        </label>
        <label className="tko-field flex-1 basis-[160px]">
          <span className="tko-label">{tr("مسح باركود الصنف")}</span>
          <span className="relative">
            <ScanLine className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={scanText}
              onChange={(e) => setScanText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  handleScan()
                }
              }}
              className="h-9 ps-8"
            />
          </span>
        </label>
        <div className="tko-field max-sm:w-full">
          <span className="tko-label">{tr("فترة المهام المنجزة")}</span>
          <div role="group" aria-label={tr("فترة المهام المنجزة")} className="tko-seg">
            {COMPLETED_DAYS_OPTIONS.map((option) => (
              <button key={option.value} type="button" aria-pressed={completedDays === option.value} onClick={() => setCompletedDays(option.value)}>
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <dl className="stat-strip tko-stats" data-count={5}>
        {stats.map((stat) => (
          <div key={stat.key} className={stat.active ? "is-on" : undefined}>
            <dt>{stat.label}</dt>
            <dd className={stat.tone}>{stat.value}</dd>
            <dd className="stat-hint">
              {stat.onClick ? <button type="button" aria-pressed={stat.active} onClick={stat.onClick}>{stat.hint}</button> : stat.hint}
            </dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-start gap-4">
        <aside aria-label={tr("طابوري")} className="tko-panel flex w-full flex-col gap-2.5 p-3 lg:w-[330px] lg:shrink-0">
          <div className="tko-rule tko-head">
            <h2>{tr("طابوري")}</h2>
            <span className="tko-note font-normal">{tr("{0} مهمة", myCurrent.length + myNext.length)}</span>
          </div>

          {myCurrent.map((t) => {
            const itemQty = qtyNumber(t.item_qty)
            const doneQty = qtyNumber(t.done_qty)
            return (
              <div key={t.id} className="tko-card is-current">
                <div className="flex items-center justify-between gap-2">
                  <span className="tko-state is-run">{tr("أعمل عليها الآن")}</span>
                  <span className="tko-time text-[17px]">{formatDuration(liveSecondsOf(t))}</span>
                </div>
                <button type="button" onClick={() => openItem(t.order_item_id)} className="text-start text-[15px] font-bold leading-6 hover:underline">
                  {t.step_label} — {t.title}
                </button>
                <div className="tko-note">{[t.source_order_number, t.customer_name].filter(Boolean).join(" · ")}</div>
                {slaText(t)}
                {!isOrderLevelTask(t) && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="number"
                      min={0}
                      value={qtyDrafts[t.id] ?? (doneQty != null ? String(doneQty) : "")}
                      onChange={(e) => setQtyDrafts((d) => ({ ...d, [t.id]: e.target.value }))}
                      className="h-8 w-20 text-center"
                      aria-label={tr("الكمية المنجزة")}
                    />
                    <span className="tko-note">{itemQty != null ? tr("من {0}", itemQty) : tr("الكمية المنجزة")}</span>
                    <Button size="sm" variant="outline" className="ms-auto h-8" disabled={actionBusy} onClick={() => saveDoneQty(t)}>
                      {tr("حفظ الكمية")}
                    </Button>
                  </div>
                )}
                <ProgressLine done={doneQty} total={itemQty} />
                <div className="grid grid-cols-2 gap-1.5">
                  {isOrderLevelTask(t) ? (
                    <Button size="sm" className="col-span-2" onClick={() => openItem(t.order_item_id)}>{tr("فتح الطلبية")}</Button>
                  ) : (
                    <Button size="sm" className="col-span-2" disabled={actionBusy} onClick={() => openNoteDialog(t.id, "complete", tr("إنهاء الخطوة"))}>
                      <CheckCircle2 className="me-1 h-3.5 w-3.5" />{tr("إنهاء الخطوة")}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" disabled={actionBusy} onClick={() => openHold(t.id, "pause")}>
                    <Pause className="me-1 h-3.5 w-3.5" />{tr("إيقاف مؤقت")}
                  </Button>
                  <Button size="sm" variant="outline" className="tko-late" disabled={actionBusy} onClick={() => openHold(t.id, "block")}>
                    <OctagonAlert className="me-1 h-3.5 w-3.5" />{tr("إبلاغ عن عائق")}
                  </Button>
                </div>
              </div>
            )
          })}

          {myCurrent.length === 0 && myNext.length === 0 && <div className="tko-empty">{tr("لا توجد مهام بانتظارك الآن")}</div>}

          {myNext.map((t) => {
            const isMinePaused = t.status === "paused"
            return (
              <div key={`${t.id}-${t.siblingItemIds.length}`} className={cn("tko-card !flex-row items-center !gap-2.5", t.is_blocked && "is-late")}>
                <button type="button" onClick={() => openItem(t.order_item_id)} className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-start">
                  <span className="line-clamp-2 text-sm font-bold leading-6">
                    {t.siblingItemIds.length > 1 ? tr("الطلبية — {0} أصناف", t.siblingItemIds.length) : `${t.step_label} — ${t.title}`}
                  </span>
                  <span className="tko-note max-w-full truncate">{[t.source_order_number, t.customer_name].filter(Boolean).join(" · ")}</span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {isMinePaused ? <span className={cn("tko-state", taskState(t).tone)}>{taskState(t).label}</span> : slaText(t)}
                    <PriorityTag priority={t.item_priority} />
                  </span>
                </button>
                <Button size="sm" variant="outline" className="tko-ok shrink-0" disabled={actionBusy} onClick={() => startFromQueue(t)}>
                  {isOrderLevelTask(t) ? tr("فتح") : isMinePaused ? tr("استئناف") : tr("استلام")}
                </Button>
              </div>
            )
          })}
        </aside>

        <main className="flex min-w-0 flex-1 basis-[300px] flex-col gap-2 sm:basis-[520px]">
          <h2 className="tko-heading">{selectedWorkflow ? tr("مراحل سير العمل") : tr("الأقسام")}</h2>
          {workflows.length === 0 && !loadingTasks ? (
            <div className="tko-empty">{tr("لا يوجد سير عمل نشِط بعد — أنشئ واحداً من شاشة إدارة الأقسام وسير العمل")}</div>
          ) : stageColumns.length === 0 ? (
            <div className="tko-empty">
              {loadingTasks ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : tr("لا توجد مهام في نطاق العرض الحالي")}
            </div>
          ) : (
            <div className="tko-columns">
              {stageColumns.map((column) => {
                const limit = column.sectionId ? sectionById.get(column.sectionId)?.wip_limit ?? null : null
                const load = column.sectionId ? sectionLoad.get(column.sectionId) || 0 : 0
                const over = !!limit && load > limit
                return (
                  <section key={column.key} className="tko-column">
                    <header>
                      <div className="min-w-0">
                        <h3 className="tko-heading truncate">{column.label}</h3>
                        <div className="tko-note truncate">{column.subtitle}</div>
                      </div>
                      <span
                        className={cn("tko-count", over && "tko-late")}
                        title={limit ? tr("الأعمال الجارية في القسم مقابل الحد المسموح") : tr("عدد البطاقات")}
                      >
                        {limit ? tr("{0} من {1}", load, limit) : column.tasks.length}
                      </span>
                    </header>
                    <div>
                      {column.tasks.length === 0 ? <div className="tko-empty">{tr("لا توجد مهام")}</div> : column.tasks.map(renderTaskCard)}
                    </div>
                  </section>
                )
              })}
            </div>
          )}
        </main>
      </div>

      {/* نافذة تفاصيل الصنف — تعرض كل المهام (StepInstance) المفتوحة/المكتملة له معاً، لأن التفرّع
          المتوازي قد يعني أكثر من مهمة مفتوحة في آنٍ واحد بأقسام مختلفة. */}
      <Dialog open={detailItemId !== null} onOpenChange={(open) => !open && setDetailItemId(null)}>
        <DialogContent className="tko max-h-[90vh] w-[95vw] max-w-3xl gap-0 overflow-y-auto bg-card p-0" dir={appDir()}>
          {detailLoading || !detailItem ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <>
              <DialogHeader className="space-y-0 border-b px-5 py-4 text-start">
                <DialogTitle className="flex flex-wrap items-center gap-x-3 gap-y-1 pe-10">
                  <span className="text-lg font-bold leading-7">{detailItem.title}</span>
                  <span className="tko-state">
                    {detailItem.status === "completed" ? tr("مكتمل") : detailItem.status === "cancelled" ? tr("ملغى") : tr("جارٍ بسير العمل")}
                  </span>
                  <PriorityTag priority={detailItem.priority} />
                </DialogTitle>
              </DialogHeader>

              <div className="flex flex-col gap-4 px-5 py-4">
              <dl className="tko-facts">
                <div>
                  <dt>{tr("رقم الصنف")}</dt>
                  <dd><bdi>{detailItem.item_code}</bdi></dd>
                </div>
                {detailItem.qty != null && (
                  <div>
                    <dt>{tr("الكمية")}</dt>
                    <dd>{Number(detailItem.qty)}</dd>
                  </div>
                )}
                <div>
                  <dt>{tr("الطلبية")}</dt>
                  <dd>{detailItem.customer_order_code ? detailItem.source_order_number || detailItem.customer_order_code : "-"}</dd>
                </div>
                {detailItem.customer_name && (
                  <div>
                    <dt>{tr("العميل")}</dt>
                    <dd>{detailItem.customer_name}</dd>
                  </div>
                )}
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

              {(() => {
                const activeSpecialInstance = detailItem.instances.find(
                  (i) => ["pending", "in_progress", "paused"].includes(i.status) && (SPECIAL_STEP_TYPES.has(i.step_type) || !!i.show_all_items || !!i.print_barcode || !!i.attachment_required),
                )
                if (!activeSpecialInstance || !userId) return null
                // مطابق لشرط الوصول الخادمي (assertOrderItemStepAccess بـlib/task-orders.ts): مستلم
                // المهمة، أو عضو قسمها لخطوة "كل القسم"، أو مدير نظام — من عداهم يرى اللوحة للقراءة
                // فقط ولا يظهر له تم/رفض إطلاقاً.
                const canActOnSpecial = canWork(activeSpecialInstance)
                const loadingBlocked = activeSpecialInstance.step_type === "loading" && !allLoadingChecked
                return (
                  <>
                    {activeSpecialInstance.attachment_required && (
                      <AttachmentManager modelName="task_order_item" recordId={detailItem.id} uploadedBy={Number(userId)} />
                    )}
                    <OrderItemsPanel
                      customerOrderId={detailItem.customer_order_id}
                      stepType={activeSpecialInstance.step_type}
                      showAllItems={activeSpecialInstance.show_all_items}
                      printBarcode={activeSpecialInstance.print_barcode}
                      userId={userId}
                      canEdit={canActOnSpecial}
                      onAllLoadingCheckedChange={setAllLoadingChecked}
                    />

                    {canActOnSpecial && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          className="gap-1"
                          disabled={actionBusy || loadingBlocked}
                          title={loadingBlocked ? tr("يجب فحص كل الأصناف أولاً") : undefined}
                          onClick={() => handleMarkDone(activeSpecialInstance, detailItem.customer_order_id)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />{tr(" تم")}
                        </Button>
                        {!activeSpecialInstance.first_started_at && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="tko-late gap-1"
                            disabled={actionBusy || !activeSpecialInstance.parent_instance_id}
                            onClick={() => {
                              setRejectingInstanceId(activeSpecialInstance.id)
                              setRejectOrderContext(
                                detailItem.customer_order_id ? { customerOrderId: detailItem.customer_order_id, stepId: activeSpecialInstance.step_id } : null,
                              )
                            }}
                          >
                            <Undo2 className="h-3.5 w-3.5" />{tr(" رفض")}
                          </Button>
                        )}
                        {canForce && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1"
                            disabled={actionBusy}
                            onClick={() => setForceCloseInstanceId(activeSpecialInstance.id)}
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />{tr(" إغلاق إجباري")}
                          </Button>
                        )}
                      </div>
                    )}

                    {rejectingInstanceId === activeSpecialInstance.id && (
                      <div className="tko-ask is-late">
                        <Textarea value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder={tr("سبب إعادة المهمة للمرحلة السابقة (مطلوب)")} rows={2} />
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setRejectingInstanceId(null)
                              setRejectOrderContext(null)
                            }}
                          >
                            {tr("إلغاء")}
                          </Button>
                          <Button size="sm" variant="destructive" onClick={confirmReject} disabled={actionBusy || !rejectNote.trim()}>
                            {tr("تأكيد الرفض")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )
              })()}

              <div className="flex flex-col gap-2.5">
                <h3 className="tko-rule">{tr("مراحل التنفيذ")}</h3>
                {/* خطوات تدقيق/اعتماد/تجهيز/تحميل (التي تعرض لوحة أصناف الطلبية أعلاه) لا تظهر هنا
                    إطلاقاً — إجراؤها عبر أزرار تم/رفض/إغلاق إجباري المبسّطة فقط، لا سجل المراحل
                    التفصيلي (بدء/إيقاف مؤقت/تحويل إداري...) المخصَّص للخطوات العادية. */}
                {detailItem.instances.filter((instance) => !SPECIAL_STEP_TYPES.has(instance.step_type)).map((instance) => {
                  const isOpen = ["pending", "in_progress", "paused"].includes(instance.status)
                  const canAct = canWork(instance)
                  const liveSeconds =
                    instance.status === "in_progress"
                      ? instance.total_duration_seconds +
                        elapsedSecondsSince(detailItem.logs.find((l) => l.step_instance_id === instance.id && l.action === "start")?.at)
                      : instance.total_duration_seconds
                  return (
                    <section key={instance.id} className="tko-step">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[15px] font-bold">
                              {instance.step_label}
                              {instance.step_type !== "normal" && <span className="tko-note font-normal"> · {STEP_TYPE_LABELS[instance.step_type]}</span>}
                            </div>
                            <div className="tko-note">
                              {instance.section_name} · {instance.claimed_by_name || tr("غير مسند")} · <span className="tko-time">{formatDuration(liveSeconds)}</span>
                              {qtyNumber(instance.done_qty) != null && <> · {tr("المنجز: {0}", qtyNumber(instance.done_qty))}</>}
                            </div>
                            {instance.status === "paused" && holdReasonLabel(instance.hold_reason) && (
                              <div className={cn("text-[13px] font-bold", instance.is_blocked ? "tko-late" : "tko-wait")}>
                                {instance.is_blocked ? tr("عائق: {0}", tr(holdReasonLabel(instance.hold_reason) || "")) : tr("متوقفة: {0}", tr(holdReasonLabel(instance.hold_reason) || ""))}
                                {instance.hold_note ? ` — ${instance.hold_note}` : ""}
                              </div>
                            )}
                          </div>
                          <span className={cn("tko-state", instance.status === "paused" && instance.is_blocked ? "is-late" : STEP_STATE_CLASS[instance.status])}>{STEP_STATUS_LABELS[instance.status]}</span>
                        </div>

                        {isOpen && canAct && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {instance.status !== "in_progress" ? (
                              <Button size="sm" onClick={() => handleStart(instance.id)} disabled={actionBusy} className="gap-1">
                                <Play className="h-3.5 w-3.5" />{tr(" بدء")}
                              </Button>
                            ) : (
                              <Button size="sm" variant="outline" onClick={() => openHold(instance.id, "pause")} disabled={actionBusy} className="gap-1">
                                <Pause className="h-3.5 w-3.5" />{tr(" إيقاف مؤقت")}
                              </Button>
                            )}
                            <Button
                              size="sm"
                              className="gap-1"
                              disabled={actionBusy || instance.status !== "in_progress" || (instance.step_type === "loading" && !allLoadingChecked)}
                              onClick={() => openNoteDialog(instance.id, "complete", tr("إنهاء"))}
                              title={instance.step_type === "loading" && !allLoadingChecked ? tr("يجب فحص كل الأصناف أولاً") : undefined}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />{tr(" إنهاء")}
                            </Button>
                            {!instance.first_started_at && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="tko-late gap-1"
                                disabled={actionBusy || !instance.parent_instance_id}
                                onClick={() => setRejectingInstanceId(instance.id)}
                              >
                                <Undo2 className="h-3.5 w-3.5" />{tr(" رفض")}
                              </Button>
                            )}
                          </div>
                        )}

                        {isOpen && (canTransfer || canForce) && (
                          <div className="flex flex-wrap items-center gap-2 border-t pt-2.5">
                            {canTransfer && <Button
                              size="sm"
                              variant="outline"
                              className="gap-1"
                              disabled={actionBusy}
                              onClick={() => setTransferringInstanceId(instance.id)}
                            >
                              <ArrowRightLeft className="h-3.5 w-3.5" />{tr(" تحويل إداري")}
                            </Button>}
                            {canForce && <Button
                              size="sm"
                              variant="outline"
                              className="gap-1"
                              disabled={actionBusy}
                              onClick={() => openNoteDialog(instance.id, "force_complete", tr("إنهاء إجباري"))}
                            >
                              <ShieldAlert className="h-3.5 w-3.5" />{tr(" إنهاء إجباري")}
                            </Button>}
                            {canForce && instance.parent_instance_id && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="tko-late gap-1"
                                disabled={actionBusy}
                                onClick={() => {
                                  setRejectNote("")
                                  setForceRejectInstanceId(instance.id)
                                }}
                              >
                                <ShieldAlert className="h-3.5 w-3.5" />{tr(" رفض إجباري")}
                              </Button>
                            )}
                          </div>
                        )}

                        {rejectingInstanceId === instance.id && (
                          <div className="tko-ask is-late">
                            <Textarea value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder={tr("سبب إعادة المهمة للمرحلة السابقة (مطلوب)")} rows={2} />
                            <div className="flex justify-end gap-2">
                              <Button size="sm" variant="ghost" onClick={() => setRejectingInstanceId(null)}>
                                {tr("إلغاء")}
                              </Button>
                              <Button size="sm" variant="destructive" onClick={confirmReject} disabled={actionBusy || !rejectNote.trim()}>
                                {tr("تأكيد الرفض")}
                              </Button>
                            </div>
                          </div>
                        )}

                        {forceRejectInstanceId === instance.id && (
                          <div className="tko-ask is-late">
                            <div className="tko-late text-[13px] font-bold">{tr("رفض إجباري (إداري) — تُعاد المهمة للمرحلة السابقة حتى لو بدأ العمل عليها")}</div>
                            <Textarea value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder={tr("سبب الرفض الإجباري (مطلوب)")} rows={2} autoFocus />
                            <div className="flex justify-end gap-2">
                              <Button size="sm" variant="ghost" onClick={() => setForceRejectInstanceId(null)}>
                                {tr("إلغاء")}
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                disabled={actionBusy || !rejectNote.trim()}
                                onClick={async () => {
                                  const ok = await forceReject(instance.id, rejectNote.trim())
                                  if (ok) {
                                    setForceRejectInstanceId(null)
                                    setRejectNote("")
                                  }
                                }}
                              >
                                {tr("تأكيد الرفض الإجباري")}
                              </Button>
                            </div>
                          </div>
                        )}

                        {transferringInstanceId === instance.id && (
                          <div className="tko-ask">
                            <div className="file-filters grid gap-2 sm:grid-cols-2">
                              <div className="invoice-currency-dropdown-wrap">
                                <PrimeDropdown
                                  value={transferTarget.sectionId}
                                  options={sections.map((s) => ({ id: String(s.id), name: s.name }))}
                                  optionLabel="name"
                                  optionValue="id"
                                  placeholder={tr("قسم آخر (اختياري)")}
                                  showClear
                                  filter
                                  className="invoice-currency-dropdown w-full text-xs"
                                  panelClassName="invoice-currency-dropdown-panel"
                                  appendTo="self"
                                  onChange={(e: any) => setTransferTarget((f) => ({ ...f, sectionId: e.value ?? "", userId: "" }))}
                                />
                              </div>
                              <div className="invoice-currency-dropdown-wrap">
                                <PrimeDropdown
                                  value={transferTarget.userId}
                                  options={(sections.find((s) => s.id === Number(transferTarget.sectionId))?.members || sections.find((s) => s.id === instance.effective_section_id)?.members || []).map(
                                    (m) => ({ user_id: m.user_id, full_name: m.full_name }),
                                  )}
                                  optionLabel="full_name"
                                  optionValue="user_id"
                                  placeholder={tr("مستخدم محدد (اختياري)")}
                                  showClear
                                  filter
                                  className="invoice-currency-dropdown w-full text-xs"
                                  panelClassName="invoice-currency-dropdown-panel"
                                  appendTo="self"
                                  onChange={(e: any) => setTransferTarget((f) => ({ ...f, userId: e.value ?? "" }))}
                                />
                              </div>
                            </div>
                            <Textarea
                              value={transferTarget.reason}
                              onChange={(e) => setTransferTarget((f) => ({ ...f, reason: e.target.value }))}
                              placeholder={tr("سبب التحويل (مطلوب)")}
                              rows={2}
                            />
                            <div className="flex justify-end gap-2">
                              <Button size="sm" variant="ghost" onClick={() => setTransferringInstanceId(null)}>
                                {tr("إلغاء")}
                              </Button>
                              <Button size="sm" onClick={confirmTransfer} disabled={actionBusy || !transferTarget.reason.trim()}>
                                {tr("تأكيد التحويل")}
                              </Button>
                            </div>
                          </div>
                        )}
                    </section>
                  )
                })}
              </div>

              <div>
                <h3 className="tko-rule">{tr("سجلّ الأحداث")}</h3>
                <ScrollArea dir={appDir()} className="max-h-56">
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
                </ScrollArea>
              </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* نافذة ملاحظة عند الإيقاف المؤقت أو الإنهاء — اختيارية، لا تمنع التأكيد بلا نص. */}
      <Dialog open={noteDialog !== null} onOpenChange={(open) => !open && setNoteDialog(null)}>
        <DialogContent dir={appDir()} className="tko max-w-md">
          <DialogHeader>
            <DialogTitle>{noteDialog?.label}</DialogTitle>
          </DialogHeader>
          <Textarea
            value={noteDialogText}
            onChange={(e) => setNoteDialogText(e.target.value)}
            placeholder={tr("ملاحظة (اختياري)")}
            rows={3}
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => { setNoteDialog(null); setNoteDialogExtra(null); }}>
              {tr("إلغاء")}
            </Button>
            <Button onClick={confirmNoteAction} disabled={actionBusy}>
              {actionBusy && <Loader2 className="me-1 h-4 w-4 animate-spin" />} {(noteDialog?.action === "start" || noteDialog?.action === "complete" || noteDialog?.action === "stop" || noteDialog?.action === "force_complete") ? tr("تم") : tr("تأكيد")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialogYesNo
        visible={forceCloseInstanceId !== null}
        message={tr("سيتم إلغاء كل مهام هذه الطلبية بالكامل وإغلاق الطلب الفعلي المرتبط بها نهائياً. هل تريد تأكيد الإغلاق الإجباري؟")}
        onConfirm={confirmForceClose}
        onCancel={() => setForceCloseInstanceId(null)}
      />

      {/* إيقاف بسبب: العائق (blocking) يُبلَّغ به مشرفو القسم ويظهر باللون الأحمر على اللوحة */}
      <Dialog open={holdDialog !== null} onOpenChange={(open) => !open && setHoldDialog(null)}>
        <DialogContent dir={appDir()} className="tko max-w-md">
          <DialogHeader>
            <DialogTitle>{holdDialog?.mode === "block" ? tr("إبلاغ عن عائق") : tr("إيقاف مؤقت")}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="tko-label">{tr("السبب")}</div>
            <div className="flex flex-wrap gap-2">
              {holdOptions.map((r) => (
                <button
                  key={r.code}
                  type="button"
                  onClick={() => setHoldReason(r.code)}
                  aria-pressed={holdReason === r.code}
                  className={cn("tko-choice", r.blocking && "is-late")}
                >
                  {tr(r.label)}
                </button>
              ))}
            </div>
            {HOLD_REASONS.find((r) => r.code === holdReason)?.blocking && (
              <div className="tko-late text-[13px] font-bold">{tr("سيتم إبلاغ مشرفي القسم بهذا العائق")}</div>
            )}
            <Textarea
              value={holdNote}
              onChange={(e) => setHoldNote(e.target.value)}
              placeholder={holdReason === "other" ? tr("اكتب السبب") : tr("تفاصيل (اختياري)")}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHoldDialog(null)}>
              {tr("إلغاء")}
            </Button>
            <Button onClick={confirmHold} disabled={actionBusy} className={holdDialog?.mode === "block" ? "bg-red-600 hover:bg-red-700" : undefined}>
              {actionBusy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}
              {tr("تأكيد الإيقاف")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
