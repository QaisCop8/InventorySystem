"use client"

import { tr } from "@/lib/i18n"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import PrimeDropdown from "@/components/common/FocusDropdown"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { AlertTriangle, CheckCircle2, FlaskConical, Loader2, Plus, Save, Trash2, X } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  ASSIGNMENT_MODES, CONDITION_OPS, HOLD_REASONS, matchingTransitions,
  type AssignmentMode, type ConditionOp,
} from "@/lib/task-orders-shared"
import type { AppUser, TaskSection, TaskStepType, TaskWorkflow } from "./types"

// مصمم سير العمل المرئي: مخطط الخطوات بطبقات (من البداية إلى النهاية) مع خطوط الانتقالات وشروطها،
// لوحة خصائص للخطوة المختارة، تحقق حيّ من صحة المخطط، ومحاكاة مسار صنف حسب سماته قبل الحفظ.

type DesignerStep = {
  key: string
  label: string
  section_id: string
  assignment_type: AssignmentMode
  assigned_user_id: string
  sla_hours: string
  sla_actions: string[]
  step_type: string
  join_type: "none" | "and" | "or"
  escalate_manager_after_hours: string
  escalate_admin_after_hours: string
  hold_reasons: string[]
  require_done_qty: boolean
}

type DesignerTransition = {
  uid: string
  from_key: string
  to_key: string
  condition_op: ConditionOp | "always"
  condition_key: string
  condition_value: string
}

type Issue = { level: "error" | "warning"; text: string; key?: string }

type AttributeOption = { key: string; values: string[] }

let uidSeq = 0
const nextUid = (prefix: string) => `${prefix}_${Date.now()}_${++uidSeq}`

const numText = (v: unknown) => (v === null || v === undefined || v === "" ? "" : String(Number(v)))

function fromWorkflow(workflow: TaskWorkflow): { steps: DesignerStep[]; transitions: DesignerTransition[] } {
  const steps: DesignerStep[] = workflow.steps.map((s) => ({
    key: s.key,
    label: s.label,
    section_id: String(s.section_id),
    assignment_type: (s.assignment_type || "all") as AssignmentMode,
    assigned_user_id: s.assigned_user_id ? String(s.assigned_user_id) : "",
    sla_hours: numText(s.sla_hours),
    sla_actions: s.sla_actions || [],
    step_type: s.step_type || "normal",
    join_type: (s.join_type || "none") as DesignerStep["join_type"],
    escalate_manager_after_hours: numText(s.escalate_manager_after_hours),
    escalate_admin_after_hours: numText(s.escalate_admin_after_hours),
    hold_reasons: s.hold_reasons || [],
    require_done_qty: Boolean(s.require_done_qty),
  }))
  const keyOf = (id: number) => workflow.steps.find((s) => s.id === id)?.key || ""
  const transitions: DesignerTransition[] = workflow.transitions.map((t) => {
    const op = (t.condition_op || "eq") as ConditionOp
    return {
      uid: nextUid("t"),
      from_key: keyOf(t.from_step_id),
      to_key: keyOf(t.to_step_id),
      condition_op: op === "else" ? "else" : t.condition_key ? op : "always",
      condition_key: t.condition_key || "",
      condition_value: t.condition_value || "",
    }
  })
  return { steps, transitions }
}

// طبقات المخطط: أطول مسار من خطوات البداية (بلا وارد) — حماية من الحلقات بحد للتكرار
function computeLevels(steps: DesignerStep[], transitions: DesignerTransition[]) {
  const level = new Map<string, number>(steps.map((s) => [s.key, 0]))
  for (let i = 0; i < steps.length + 1; i++) {
    let changed = false
    for (const t of transitions) {
      const from = level.get(t.from_key)
      const to = level.get(t.to_key)
      if (from === undefined || to === undefined) continue
      if (to < from + 1 && from + 1 <= steps.length) {
        level.set(t.to_key, from + 1)
        changed = true
      }
    }
    if (!changed) break
  }
  const columns: string[][] = []
  for (const s of steps) {
    const l = level.get(s.key) || 0
    ;(columns[l] ||= []).push(s.key)
  }
  return columns.filter(Boolean)
}

function hasCycle(steps: DesignerStep[], transitions: DesignerTransition[]) {
  const adjacency = new Map<string, string[]>()
  for (const t of transitions) adjacency.set(t.from_key, [...(adjacency.get(t.from_key) || []), t.to_key])
  const state = new Map<string, 1 | 2>()
  const visit = (key: string): boolean => {
    state.set(key, 1)
    for (const next of adjacency.get(key) || []) {
      const s = state.get(next)
      if (s === 1) return true
      if (!s && visit(next)) return true
    }
    state.set(key, 2)
    return false
  }
  return steps.some((s) => !state.get(s.key) && visit(s.key))
}

const toEngineTransition = (t: DesignerTransition) => ({
  condition_op: t.condition_op === "always" ? "eq" : t.condition_op,
  condition_key: t.condition_op === "always" || t.condition_op === "else" ? null : t.condition_key,
  condition_value: t.condition_op === "always" || t.condition_op === "else" ? null : t.condition_value,
})

// محاكاة المحرك: البداية ← إنهاء كل خطوة مفتوحة بالترتيب ← الانتقالات المطابقة ← الالتقاء «الكل» ينتظر كل مصادره
function simulate(steps: DesignerStep[], transitions: DesignerTransition[], attributes: Record<string, string>) {
  const starts = steps.filter((s) => !transitions.some((t) => t.to_key === s.key))
  if (starts.length !== 1) return { visited: [] as string[], edges: [] as string[], stuck: null as string | null, ended: false, hours: 0 }
  const visited: string[] = []
  const edges: string[] = []
  const finishAt = new Map<string, number>()
  const queue: { key: string; readyAt: number }[] = [{ key: starts[0].key, readyAt: 0 }]
  let stuck: string | null = null
  let ended = false
  let guard = 0
  while (queue.length && guard++ < 500) {
    const { key, readyAt } = queue.shift()!
    if (visited.includes(key)) continue
    visited.push(key)
    const step = steps.find((s) => s.key === key)!
    const done = readyAt + (Number(step.sla_hours) || 0)
    finishAt.set(key, done)
    const outgoing = transitions.filter((t) => t.from_key === key)
    if (outgoing.length === 0) {
      ended = true
      continue
    }
    const taken = matchingTransitions(outgoing.map((t) => ({ ...t, ...toEngineTransition(t) })), attributes)
    if (taken.length === 0) {
      stuck = key
      continue
    }
    for (const t of taken) {
      edges.push(t.uid)
      const target = steps.find((s) => s.key === t.to_key)
      if (!target || visited.includes(target.key) || queue.some((q) => q.key === target.key)) continue
      if (target.join_type === "and") {
        const sources = [...new Set(transitions.filter((x) => x.to_key === target.key).map((x) => x.from_key))]
        if (!sources.every((src) => finishAt.has(src))) continue
        queue.push({ key: target.key, readyAt: Math.max(...sources.map((src) => finishAt.get(src) || 0)) })
      } else {
        queue.push({ key: target.key, readyAt: done })
      }
    }
  }
  const hours = Math.max(0, ...[...finishAt.values()])
  return { visited, edges, stuck, ended, hours }
}

export function WorkflowDesigner({
  workflow,
  sections,
  sectionOptions,
  ensureSection,
  users,
  stepTypes,
  userId,
  onSaved,
}: {
  workflow: TaskWorkflow
  sections: TaskSection[]
  sectionOptions: { id: number; department_name: string }[]
  ensureSection: (value: number) => Promise<number | null>
  users: AppUser[]
  stepTypes: TaskStepType[]
  userId: string | null
  onSaved: (workflowId: number) => void
}) {
  const { toast } = useToast()
  const initial = useMemo(() => fromWorkflow(workflow), [workflow])
  const [steps, setSteps] = useState<DesignerStep[]>(initial.steps)
  const [transitions, setTransitions] = useState<DesignerTransition[]>(initial.transitions)
  const [selectedKey, setSelectedKey] = useState<string | null>(initial.steps[0]?.key ?? null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [attributes, setAttributes] = useState<AttributeOption[]>([])
  const [simOpen, setSimOpen] = useState(false)
  const [simValues, setSimValues] = useState<Record<string, string>>({})
  const [simResult, setSimResult] = useState<ReturnType<typeof simulate> | null>(null)
  const [deleteKey, setDeleteKey] = useState<string | null>(null)
  const readOnly = !workflow.is_active

  useEffect(() => {
    fetch("/api/task-orders/workflows/attributes")
      .then((r) => r.json())
      .then((data) => setAttributes(Array.isArray(data) ? data : []))
      .catch(() => setAttributes([]))
  }, [])

  const sectionById = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections])
  const sectionName = (id: string) =>
    sectionById.get(Number(id))?.name || sectionOptions.find((o) => o.id === Number(id))?.department_name || ""
  const typeName = (code: string) => stepTypes.find((t) => t.code === code)?.name || code
  const stepLabel = (key: string) => steps.find((s) => s.key === key)?.label || tr("بدون اسم")

  const mutateSteps = (fn: (s: DesignerStep[]) => DesignerStep[]) => {
    setSteps(fn)
    setDirty(true)
    setSimResult(null)
  }
  const mutateTransitions = (fn: (t: DesignerTransition[]) => DesignerTransition[]) => {
    setTransitions(fn)
    setDirty(true)
    setSimResult(null)
  }
  const updateStep = (key: string, patch: Partial<DesignerStep>) => mutateSteps((list) => list.map((s) => (s.key === key ? { ...s, ...patch } : s)))

  const addStep = (typeCode: string, connectFrom: string | null) => {
    const key = nextUid("step")
    const type = stepTypes.find((t) => t.code === typeCode)
    const fromStep = connectFrom ? steps.find((s) => s.key === connectFrom) : null
    mutateSteps((list) => [
      ...list,
      {
        key,
        label: type && typeCode !== "normal" ? type.name : "",
        section_id: fromStep?.section_id || "",
        assignment_type: "all",
        assigned_user_id: "",
        sla_hours: "",
        sla_actions: [],
        step_type: typeCode,
        join_type: "none",
        escalate_manager_after_hours: "",
        escalate_admin_after_hours: "",
        hold_reasons: [],
        require_done_qty: false,
      },
    ])
    if (connectFrom) {
      mutateTransitions((list) => [
        ...list,
        { uid: nextUid("t"), from_key: connectFrom, to_key: key, condition_op: "always", condition_key: "", condition_value: "" },
      ])
    }
    setSelectedKey(key)
  }

  const removeStep = (key: string) => {
    mutateSteps((list) => list.filter((s) => s.key !== key))
    mutateTransitions((list) => list.filter((t) => t.from_key !== key && t.to_key !== key))
    setSelectedKey(null)
  }

  // ---------------- التحقق الحيّ ----------------
  const issues: Issue[] = useMemo(() => {
    const out: Issue[] = []
    if (steps.length === 0) {
      out.push({ level: "error", text: tr("أضف خطوة واحدة على الأقل") })
      return out
    }
    for (const s of steps) {
      if (!s.label.trim()) out.push({ level: "error", text: tr("خطوة بلا اسم"), key: s.key })
      if (!s.section_id) out.push({ level: "error", text: tr("الخطوة «{0}» بلا قسم", s.label || "—"), key: s.key })
      if (s.assignment_type === "specific" && !s.assigned_user_id) out.push({ level: "error", text: tr("اختر المستخدم للخطوة «{0}»", s.label || "—"), key: s.key })
      const hours = Number(s.sla_hours)
      if (s.sla_hours && (!Number.isFinite(hours) || hours < 0 || hours > 999)) out.push({ level: "error", text: tr("المدة المتوقعة للخطوة «{0}» يجب أن تكون بين 0 و999", s.label || "—"), key: s.key })
      const members = s.section_id ? sectionById.get(Number(s.section_id))?.members.length ?? 0 : 0
      if (s.section_id && members === 0) out.push({ level: "warning", text: tr("قسم الخطوة «{0}» بلا أعضاء — لن يستلمها أحد", s.label || "—"), key: s.key })
      if (!s.sla_hours) out.push({ level: "warning", text: tr("الخطوة «{0}» بلا مدة متوقعة — لن يظهر تأخيرها ولا تصعيدها", s.label || "—"), key: s.key })
    }
    const starts = steps.filter((s) => !transitions.some((t) => t.to_key === s.key))
    if (starts.length === 0) out.push({ level: "error", text: tr("لا توجد خطوة بداية (كل خطوة يصل إليها انتقال)") })
    if (starts.length > 1) out.push({ level: "error", text: tr("يجب أن تكون خطوة البداية واحدة — الخطوات بلا انتقال وارد: {0}", starts.map((s) => s.label || "—").join("، ")) })
    if (hasCycle(steps, transitions)) out.push({ level: "error", text: tr("الانتقالات تشكّل حلقة — لإعادة العمل استخدم الرفض لا انتقالاً عكسياً") })
    if (steps.length > 1) {
      for (const s of steps) {
        if (!transitions.some((t) => t.from_key === s.key || t.to_key === s.key)) out.push({ level: "error", text: tr("الخطوة «{0}» غير مرتبطة بأي انتقال", s.label || "—"), key: s.key })
      }
    }
    for (const fromKey of new Set(transitions.map((t) => t.from_key))) {
      const outgoing = transitions.filter((t) => t.from_key === fromKey)
      const label = stepLabel(fromKey)
      const elses = outgoing.filter((t) => t.condition_op === "else")
      const conditional = outgoing.filter((t) => t.condition_op !== "always" && t.condition_op !== "else")
      if (elses.length > 1) out.push({ level: "error", text: tr("الخطوة «{0}» لها أكثر من انتقال «وإلا»", label), key: fromKey })
      if (elses.length === 1 && conditional.length === 0) out.push({ level: "error", text: tr("انتقال «وإلا» من «{0}» يحتاج انتقالاً مشروطاً بجانبه", label), key: fromKey })
      for (const t of conditional) {
        if (!t.condition_key.trim()) out.push({ level: "error", text: tr("حدد السمة لشرط الانتقال من «{0}»", label), key: fromKey })
        if ((t.condition_op === "gt" || t.condition_op === "lt") && !Number.isFinite(Number(t.condition_value)))
          out.push({ level: "error", text: tr("قيمة المقارنة من «{0}» يجب أن تكون رقماً", label), key: fromKey })
      }
      if (conditional.length > 0 && elses.length === 0 && !outgoing.some((t) => t.condition_op === "always"))
        out.push({ level: "warning", text: tr("قد لا يتحقق أي شرط من «{0}» فيتوقف الصنف — أضف انتقال «وإلا»", label), key: fromKey })
      const targets = outgoing.map((t) => t.to_key)
      if (new Set(targets).size !== targets.length) out.push({ level: "warning", text: tr("انتقالان من «{0}» إلى نفس الخطوة", label), key: fromKey })
    }
    for (const type of stepTypes.filter((t) => t.mandatory && t.is_active !== false)) {
      if (!steps.some((s) => s.step_type === type.code)) out.push({ level: "error", text: tr("نوع الخطوة «{0}» إجباري — أضفه إلى المخطط", type.name) })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps, transitions, sectionById, stepTypes])

  const errors = issues.filter((i) => i.level === "error")
  const issueKeys = new Set(errors.map((i) => i.key).filter(Boolean) as string[])

  // ---------------- المخطط والخطوط ----------------
  const columns = useMemo(() => computeLevels(steps, transitions), [steps, transitions])
  const innerRef = useRef<HTMLDivElement | null>(null)
  const nodeRefs = useRef(new Map<string, HTMLDivElement>())
  const [paths, setPaths] = useState<{ uid: string; d: string; mx: number; my: number }[]>([])
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 })

  useLayoutEffect(() => {
    const inner = innerRef.current
    if (!inner) return
    const measure = () => {
      const base = inner.getBoundingClientRect()
      setCanvasSize({ w: inner.scrollWidth, h: inner.scrollHeight })
      const next: { uid: string; d: string; mx: number; my: number }[] = []
      for (const t of transitions) {
        const a = nodeRefs.current.get(t.from_key)?.getBoundingClientRect()
        const b = nodeRefs.current.get(t.to_key)?.getBoundingClientRect()
        if (!a || !b) continue
        const forward = b.left + b.width / 2 < a.left + a.width / 2
        const x1 = (forward ? a.left : a.right) - base.left
        const x2 = (forward ? b.right : b.left) - base.left
        const y1 = a.top + a.height / 2 - base.top
        const y2 = b.top + b.height / 2 - base.top
        const dx = Math.max(28, Math.abs(x1 - x2) / 2) * (forward ? -1 : 1)
        next.push({ uid: t.uid, d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 })
      }
      setPaths(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [steps, transitions, columns])

  const conditionText = (t: DesignerTransition) => {
    if (t.condition_op === "always") return null
    if (t.condition_op === "else") return tr("وإلا")
    const op = CONDITION_OPS.find((o) => o.value === t.condition_op)?.label || ""
    return `${t.condition_key} ${tr(op)} ${t.condition_value}`
  }

  // ---------------- الحفظ ----------------
  const save = async () => {
    if (readOnly || !userId) return
    if (errors.length > 0) {
      toast({ title: tr("لا يمكن الحفظ"), description: errors[0].text, variant: "destructive" })
      if (errors[0].key) setSelectedKey(errors[0].key)
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/task-orders/workflows/${workflow.id}/steps`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          steps: steps.map((s) => ({
            key: s.key,
            label: s.label.trim(),
            section_id: Number(s.section_id),
            assignment_type: s.assignment_type,
            assigned_user_id: s.assignment_type === "specific" ? s.assigned_user_id || null : null,
            join_type: s.join_type,
            sla_hours: s.sla_hours ? Number(s.sla_hours) : null,
            sla_actions: s.sla_actions,
            step_type: s.step_type,
            escalate_manager_after_hours: s.escalate_manager_after_hours === "" ? null : Number(s.escalate_manager_after_hours),
            escalate_admin_after_hours: s.escalate_admin_after_hours === "" ? null : Number(s.escalate_admin_after_hours),
            hold_reasons: s.hold_reasons,
            require_done_qty: s.require_done_qty,
          })),
          transitions: transitions.map((t) => ({ from_key: t.from_key, to_key: t.to_key, ...toEngineTransition(t) })),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || tr("فشل في حفظ خطوات سير العمل"))
      setDirty(false)
      toast({ title: tr("تم"), description: tr("تم حفظ مخطط سير العمل") })
      onSaved(Number(data.id))
    } catch (error: any) {
      toast({ title: tr("تعذّر الحفظ"), description: error?.message, variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  const conditionKeys = useMemo(
    () => [...new Set(transitions.filter((t) => t.condition_op !== "always" && t.condition_op !== "else" && t.condition_key).map((t) => t.condition_key))],
    [transitions],
  )

  const selected = steps.find((s) => s.key === selectedKey) || null
  const selectedOutgoing = selected ? transitions.filter((t) => t.from_key === selected.key) : []
  const selectedIncoming = selected ? transitions.filter((t) => t.to_key === selected.key).length : 0
  const selectedType = selected ? stepTypes.find((t) => t.code === selected.step_type) : null
  const memberOptions = selected?.section_id
    ? (sectionById.get(Number(selected.section_id))?.members || []).map((m) => ({ user_id: String(m.user_id), full_name: m.full_name || String(m.user_id) }))
    : []
  const userOptions = memberOptions.length ? memberOptions : users.map((u) => ({ user_id: String(u.user_id), full_name: u.full_name || u.username }))
  const valuesFor = (key: string) => attributes.find((a) => a.key === key)?.values || []
  const simVisited = new Set(simResult?.visited || [])
  const simEdges = new Set(simResult?.edges || [])

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2.5 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base font-bold">{tr("مخطط: {0}", workflow.name)}</span>
          <Badge variant="outline">{tr("الإصدار {0}", workflow.version)}</Badge>
          {workflow.usage_count > 0 && <Badge className="border-amber-200 bg-amber-50 text-amber-800">{tr("{0} صنف جارٍ عليه", workflow.usage_count)}</Badge>}
          {readOnly && <Badge className="border-slate-200 bg-slate-100 text-slate-600">{tr("إصدار قديم — للعرض فقط")}</Badge>}
          {dirty && <Badge className="border-blue-200 bg-blue-50 text-blue-700">{tr("تغييرات غير محفوظة")}</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setSimOpen((v) => !v)}>
            <FlaskConical className="me-1.5 h-4 w-4" />
            {tr("محاكاة على صنف")}
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={saving || readOnly}>
            {saving ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : <Save className="me-1.5 h-4 w-4" />}
            {tr("حفظ المخطط")}
          </Button>
        </div>
      </div>

      {simOpen && (
        <div className="flex flex-col gap-3 rounded-xl border border-violet-200 bg-violet-50/60 p-3 dark:border-violet-900 dark:bg-violet-950/20">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold">{tr("محاكاة مسار صنف")}</span>
            <button type="button" aria-label={tr("إغلاق")} onClick={() => { setSimOpen(false); setSimResult(null) }} className="rounded p-1 hover:bg-violet-100">
              <X className="h-4 w-4" />
            </button>
          </div>
          {conditionKeys.length === 0 ? (
            <span className="text-xs text-slate-600">{tr("لا توجد شروط في المخطط — كل الأصناف تسلك نفس المسار")}</span>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))] gap-2">
              {conditionKeys.map((key) => (
                <label key={key} className="flex flex-col gap-1 text-xs text-slate-600">
                  {key}
                  <Input
                    list={`sim-${key}`}
                    value={simValues[key] ?? ""}
                    onChange={(e) => setSimValues((v) => ({ ...v, [key]: e.target.value }))}
                    className="h-8 bg-white dark:bg-slate-900"
                  />
                  <datalist id={`sim-${key}`}>{valuesFor(key).map((v) => <option key={v} value={v} />)}</datalist>
                </label>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" className="bg-violet-700 hover:bg-violet-800" onClick={() => setSimResult(simulate(steps, transitions, simValues))}>
              {tr("تشغيل المحاكاة")}
            </Button>
            {simResult && (
              <span className="text-xs text-slate-700 dark:text-slate-200">
                {simResult.visited.length === 0
                  ? tr("لا يمكن المحاكاة قبل تصحيح خطوة البداية")
                  : tr("المسار: {0}", simResult.visited.map(stepLabel).join(" ← "))}
                {simResult.visited.length > 0 && <> · {tr("المدة المتوقعة {0} ساعة", simResult.hours)}</>}
                {simResult.stuck && <span className="font-semibold text-red-700"> · {tr("يتوقف بعد «{0}»: لم يتحقق أي انتقال", stepLabel(simResult.stuck))}</span>}
                {simResult.ended && !simResult.stuck && <span className="font-semibold text-emerald-700"> · {tr("يصل إلى النهاية")}</span>}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 basis-[560px] flex-col gap-3">
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white px-3 py-2 dark:bg-slate-900">
              <span className="text-xs text-slate-500">{selected ? tr("أضف بعد «{0}»:", selected.label || "—") : tr("أضف خطوة:")}</span>
              {stepTypes.filter((t) => t.is_active !== false).map((type) => (
                <button
                  key={type.code}
                  type="button"
                  onClick={() => addStep(type.code, selected?.key ?? null)}
                  className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 dark:text-slate-200"
                >
                  <Plus className="h-3 w-3" />
                  {type.name}
                </button>
              ))}
            </div>
          )}

          <div
            className="overflow-auto rounded-xl border bg-white dark:bg-slate-900"
            style={{ backgroundImage: "radial-gradient(rgba(148,163,184,.35) 1px, transparent 1px)", backgroundSize: "18px 18px" }}
          >
            <div ref={innerRef} className="relative flex min-h-[320px] w-max min-w-full items-center gap-16 p-6">
              <svg className="pointer-events-none absolute inset-0" width={canvasSize.w} height={canvasSize.h} aria-hidden>
                <defs>
                  {(["slate", "blue", "amber", "green"] as const).map((c) => (
                    <marker key={c} id={`wf-arrow-${c}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill={{ slate: "#94a3b8", blue: "#2563eb", amber: "#d97706", green: "#059669" }[c]} />
                    </marker>
                  ))}
                </defs>
                {paths.map((p) => {
                  const t = transitions.find((x) => x.uid === p.uid)
                  if (!t) return null
                  const color = simEdges.has(t.uid) ? "green" : t.condition_op === "else" ? "amber" : t.condition_op === "always" ? "slate" : "blue"
                  const stroke = { slate: "#94a3b8", blue: "#2563eb", amber: "#d97706", green: "#059669" }[color]
                  return (
                    <path
                      key={p.uid}
                      d={p.d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={simEdges.has(t.uid) || (selectedKey && (t.from_key === selectedKey || t.to_key === selectedKey)) ? 2.5 : 1.6}
                      strokeDasharray={t.condition_op === "else" ? "6 4" : undefined}
                      markerEnd={`url(#wf-arrow-${color})`}
                    />
                  )
                })}
              </svg>
              {paths.map((p) => {
                const t = transitions.find((x) => x.uid === p.uid)
                const text = t ? conditionText(t) : null
                if (!t || !text) return null
                return (
                  <span
                    key={`label-${p.uid}`}
                    className={cn(
                      "pointer-events-none absolute z-10 max-w-[160px] -translate-x-1/2 -translate-y-1/2 truncate rounded-md border bg-white px-1.5 py-0.5 text-[10px] font-semibold shadow-sm dark:bg-slate-900",
                      t.condition_op === "else" ? "border-amber-200 text-amber-800" : "border-blue-200 text-blue-800",
                    )}
                    style={{ left: p.mx, top: p.my }}
                  >
                    {text}
                  </span>
                )
              })}

              {steps.length === 0 && (
                <div className="w-full py-12 text-center text-sm text-slate-400">{tr("المخطط فارغ — أضف أول خطوة من الأعلى")}</div>
              )}
              {columns.map((column, index) => (
                <div key={index} className="relative z-10 flex flex-col gap-6">
                  {column.map((key) => {
                    const s = steps.find((x) => x.key === key)!
                    const incoming = transitions.filter((t) => t.to_key === key).length
                    const outgoing = transitions.filter((t) => t.from_key === key).length
                    const isStart = incoming === 0
                    const isEnd = outgoing === 0
                    const assign = ASSIGNMENT_MODES.find((m) => m.value === s.assignment_type)
                    return (
                      <div
                        key={key}
                        ref={(el) => {
                          if (el) nodeRefs.current.set(key, el)
                          else nodeRefs.current.delete(key)
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedKey(key)}
                          className={cn(
                            "flex w-[190px] flex-col gap-1 rounded-xl border bg-white p-2.5 text-start shadow-sm transition hover:shadow-md dark:bg-slate-900",
                            selectedKey === key && "border-blue-500 ring-2 ring-blue-200",
                            issueKeys.has(key) && selectedKey !== key && "border-red-300",
                            simResult && (simVisited.has(key) ? "border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30" : "opacity-50"),
                          )}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate text-[10px] font-semibold text-violet-700">{typeName(s.step_type)}</span>
                            <span className="flex gap-1">
                              {isStart && <span className="rounded bg-slate-900 px-1.5 text-[10px] font-bold text-white">{tr("بداية")}</span>}
                              {isEnd && <span className="rounded bg-emerald-700 px-1.5 text-[10px] font-bold text-white">{tr("نهاية")}</span>}
                            </span>
                          </div>
                          <span className={cn("truncate text-sm font-bold", !s.label && "text-red-600")}>{s.label || tr("بدون اسم")}</span>
                          <span className="truncate text-xs text-slate-500">{sectionName(s.section_id) || tr("بلا قسم")}</span>
                          <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
                            {s.sla_hours && <span className="rounded bg-slate-100 px-1 dark:bg-slate-800">{tr("{0} س", s.sla_hours)}</span>}
                            {s.assignment_type !== "all" && assign && <span className="truncate rounded bg-indigo-50 px-1 text-indigo-700">{tr(assign.label)}</span>}
                            {incoming > 1 && (
                              <span className="rounded bg-violet-50 px-1 text-violet-700">{s.join_type === "and" ? tr("التقاء: الكل") : tr("التقاء: أول وصول")}</span>
                            )}
                          </div>
                        </button>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5 rounded-xl border bg-white p-3 dark:bg-slate-900">
            {issues.length === 0 ? (
              <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                {tr("المخطط صالح: بداية واحدة، بلا حلقات، وكل الخطوات مرتبطة")}
              </span>
            ) : (
              issues.slice(0, 12).map((issue, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => issue.key && setSelectedKey(issue.key)}
                  className={cn("flex items-start gap-1.5 text-start text-xs", issue.level === "error" ? "text-red-700" : "text-amber-700")}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {issue.text}
                </button>
              ))
            )}
          </div>
        </div>

        <aside className="flex w-full flex-col gap-4 rounded-xl border bg-white p-3 dark:bg-slate-900 xl:w-[360px] xl:shrink-0">
          {!selected ? (
            <div className="py-10 text-center text-sm text-slate-400">{tr("اختر خطوة من المخطط لتعديل خصائصها")}</div>
          ) : (
            <fieldset disabled={readOnly} className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="truncate text-sm font-bold">{tr("خطوة: {0}", selected.label || tr("بدون اسم"))}</h3>
                {!readOnly && (
                  <Button size="icon" variant="ghost" aria-label={tr("حذف الخطوة")} onClick={() => setDeleteKey(selected.key)}>
                    <Trash2 className="h-4 w-4 text-red-600" />
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="col-span-2 flex flex-col gap-1 text-xs text-slate-500">
                  {tr("اسم الخطوة")}
                  <Input value={selected.label} onChange={(e) => updateStep(selected.key, { label: e.target.value })} className="h-9" />
                </label>
                <div className="col-span-2 flex flex-col gap-1 text-xs text-slate-500">
                  {tr("القسم")}
                  <div className="invoice-currency-dropdown-wrap">
                    <PrimeDropdown
                      value={selected.section_id ? Number(selected.section_id) : null}
                      options={sectionOptions}
                      optionLabel="department_name"
                      optionValue="id"
                      filter
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      onChange={async (e: any) => {
                        const value = e.value != null ? Number(e.value) : null
                        if (value == null) return updateStep(selected.key, { section_id: "", assigned_user_id: "" })
                        const id = value > 0 ? value : await ensureSection(value)
                        if (id) updateStep(selected.key, { section_id: String(id), assigned_user_id: "" })
                      }}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1 text-xs text-slate-500">
                  {tr("نوع الخطوة")}
                  <div className="invoice-currency-dropdown-wrap">
                    <PrimeDropdown
                      value={selected.step_type}
                      options={stepTypes.map((t) => ({ value: t.code, label: t.name }))}
                      optionLabel="label"
                      optionValue="value"
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      onChange={(e: any) => updateStep(selected.key, { step_type: e.value })}
                    />
                  </div>
                </div>
                <label className="flex flex-col gap-1 text-xs text-slate-500">
                  {tr("المدة المتوقعة (ساعة)")}
                  <Input type="number" min={0} max={999} value={selected.sla_hours} onChange={(e) => updateStep(selected.key, { sla_hours: e.target.value })} className="h-9" />
                </label>
                <div className="col-span-2 flex flex-col gap-1 text-xs text-slate-500">
                  {tr("التعيين")}
                  <div className="invoice-currency-dropdown-wrap">
                    <PrimeDropdown
                      value={selected.assignment_type}
                      options={ASSIGNMENT_MODES.map((m) => ({ value: m.value, label: tr(m.label) }))}
                      optionLabel="label"
                      optionValue="value"
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      onChange={(e: any) => updateStep(selected.key, { assignment_type: e.value })}
                    />
                  </div>
                </div>
                {selected.assignment_type === "specific" && (
                  <div className="col-span-2 flex flex-col gap-1 text-xs text-slate-500">
                    {tr("المستخدم")}
                    <div className="invoice-currency-dropdown-wrap">
                      <PrimeDropdown
                        value={selected.assigned_user_id || null}
                        options={userOptions}
                        optionLabel="full_name"
                        optionValue="user_id"
                        filter
                        className="invoice-currency-dropdown w-full"
                        panelClassName="invoice-currency-dropdown-panel"
                        appendTo="self"
                        onChange={(e: any) => updateStep(selected.key, { assigned_user_id: e.value ? String(e.value) : "" })}
                      />
                    </div>
                  </div>
                )}
              </div>

              {selectedIncoming > 1 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold">{tr("عند التقاء أكثر من فرع")}</span>
                  {[
                    { value: "and", label: tr("انتظار اكتمال كل الفروع") },
                    { value: "or", label: tr("البدء عند وصول أول فرع") },
                  ].map((o) => (
                    <label key={o.value} className="flex items-center gap-2 text-xs">
                      <input
                        type="radio"
                        name={`join-${selected.key}`}
                        checked={(selected.join_type === "and" ? "and" : "or") === o.value}
                        onChange={() => updateStep(selected.key, { join_type: o.value as "and" | "or" })}
                      />
                      {o.label}
                    </label>
                  ))}
                </div>
              )}

              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold">{tr("عند تجاوز المدة المتوقعة")}</span>
                {!selected.sla_hours && <span className="text-[11px] text-amber-700">{tr("حدد المدة المتوقعة أولاً ليعمل التصعيد")}</span>}
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox
                    checked={selected.sla_actions.includes("notify_assignee")}
                    onCheckedChange={(c) => updateStep(selected.key, { sla_actions: c === true ? [...new Set([...selected.sla_actions, "notify_assignee"])] : selected.sla_actions.filter((a) => a !== "notify_assignee") })}
                  />
                  {tr("تنبيه المنفّذ فور التأخير")}
                </label>
                {(
                  [
                    { action: "notify_manager", field: "escalate_manager_after_hours", label: tr("تصعيد لمدير القسم") },
                    { action: "notify_admin", field: "escalate_admin_after_hours", label: tr("تصعيد لمسؤول النظام") },
                  ] as const
                ).map((level) => {
                  const on = selected.sla_actions.includes(level.action)
                  return (
                    <div key={level.action} className="flex flex-wrap items-center gap-2 text-xs">
                      <label className="flex items-center gap-2">
                        <Checkbox
                          checked={on}
                          onCheckedChange={(c) =>
                            updateStep(selected.key, {
                              sla_actions: c === true ? [...new Set([...selected.sla_actions, level.action])] : selected.sla_actions.filter((a) => a !== level.action),
                            })
                          }
                        />
                        {level.label}
                      </label>
                      {on && (
                        <span className="flex items-center gap-1 text-slate-500">
                          {tr("بعد")}
                          <Input
                            type="number"
                            min={0}
                            value={selected[level.field]}
                            onChange={(e) => updateStep(selected.key, { [level.field]: e.target.value } as Partial<DesignerStep>)}
                            className="h-7 w-16 text-center"
                          />
                          {tr("ساعة من التأخير")}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold">{tr("قبل إنهاء الخطوة")}</span>
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox checked={selected.require_done_qty} onCheckedChange={(c) => updateStep(selected.key, { require_done_qty: c === true })} />
                  {tr("تسجيل الكمية المنجزة إجباري")}
                </label>
                {selectedType?.attachment_required && <span className="text-[11px] text-slate-500">• {tr("إرفاق ملف إجباري (من نوع الخطوة)")}</span>}
                {selectedType?.print_barcode && <span className="text-[11px] text-slate-500">• {tr("طباعة باركود الأصناف (من نوع الخطوة)")}</span>}
                {selectedType?.show_all_items && <span className="text-[11px] text-slate-500">• {tr("تعرض كل أصناف الطلبية معاً (من نوع الخطوة)")}</span>}
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold">{tr("أسباب الإيقاف المسموحة")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {HOLD_REASONS.map((r) => {
                    const on = selected.hold_reasons.includes(r.code)
                    return (
                      <button
                        key={r.code}
                        type="button"
                        onClick={() =>
                          updateStep(selected.key, {
                            hold_reasons: on ? selected.hold_reasons.filter((c) => c !== r.code) : [...selected.hold_reasons, r.code],
                          })
                        }
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-[11px] font-semibold",
                          on ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600",
                        )}
                      >
                        {tr(r.label)}
                      </button>
                    )
                  })}
                </div>
                <span className="text-[11px] text-slate-400">{tr("بدون اختيار = كل الأسباب مسموحة")}</span>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold">{tr("الانتقالات الخارجة")}</span>
                {selectedOutgoing.length === 0 && <span className="text-[11px] text-slate-400">{tr("لا انتقالات — هذه خطوة نهاية")}</span>}
                {selectedOutgoing.map((t) => (
                  <div key={t.uid} className="flex flex-col gap-1.5 rounded-lg border p-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-slate-500">{tr("إلى")}</span>
                      <select
                        value={t.to_key}
                        onChange={(e) => mutateTransitions((list) => list.map((x) => (x.uid === t.uid ? { ...x, to_key: e.target.value } : x)))}
                        className="h-8 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-xs"
                      >
                        {steps.filter((s) => s.key !== selected.key).map((s) => (
                          <option key={s.key} value={s.key}>{s.label || tr("بدون اسم")}</option>
                        ))}
                      </select>
                      <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={tr("حذف الانتقال")} onClick={() => mutateTransitions((list) => list.filter((x) => x.uid !== t.uid))}>
                        <Trash2 className="h-3.5 w-3.5 text-red-600" />
                      </Button>
                    </div>
                    <select
                      value={t.condition_op}
                      onChange={(e) => mutateTransitions((list) => list.map((x) => (x.uid === t.uid ? { ...x, condition_op: e.target.value as DesignerTransition["condition_op"] } : x)))}
                      className="h-8 rounded-md border bg-transparent px-2 text-xs"
                    >
                      <option value="always">{tr("دائماً")}</option>
                      {CONDITION_OPS.map((o) => (
                        <option key={o.value} value={o.value}>{o.value === "else" ? tr(o.label) : tr("إذا كانت السمة {0}", tr(o.label))}</option>
                      ))}
                    </select>
                    {t.condition_op !== "always" && t.condition_op !== "else" && (
                      <div className="grid grid-cols-2 gap-1.5">
                        <Input
                          list={`attr-keys-${t.uid}`}
                          value={t.condition_key}
                          placeholder={tr("السمة")}
                          onChange={(e) => mutateTransitions((list) => list.map((x) => (x.uid === t.uid ? { ...x, condition_key: e.target.value } : x)))}
                          className="h-8 text-xs"
                        />
                        <datalist id={`attr-keys-${t.uid}`}>{attributes.map((a) => <option key={a.key} value={a.key} />)}</datalist>
                        <Input
                          list={`attr-values-${t.uid}`}
                          value={t.condition_value}
                          placeholder={tr("القيمة")}
                          onChange={(e) => mutateTransitions((list) => list.map((x) => (x.uid === t.uid ? { ...x, condition_value: e.target.value } : x)))}
                          className="h-8 text-xs"
                        />
                        <datalist id={`attr-values-${t.uid}`}>{valuesFor(t.condition_key).map((v) => <option key={v} value={v} />)}</datalist>
                      </div>
                    )}
                  </div>
                ))}
                {steps.length > 1 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const target = steps.find((s) => s.key !== selected.key && !transitions.some((t) => t.from_key === selected.key && t.to_key === s.key))
                      if (!target) return
                      mutateTransitions((list) => [
                        ...list,
                        { uid: nextUid("t"), from_key: selected.key, to_key: target.key, condition_op: "always", condition_key: "", condition_value: "" },
                      ])
                    }}
                  >
                    <Plus className="me-1 h-3.5 w-3.5" />
                    {tr("إضافة انتقال")}
                  </Button>
                )}
              </div>
            </fieldset>
          )}
        </aside>
      </div>

      <ConfirmDialogYesNo
        visible={deleteKey !== null}
        message={tr("حذف الخطوة «{0}» وكل انتقالاتها؟", stepLabel(deleteKey || ""))}
        onConfirm={() => {
          if (deleteKey) removeStep(deleteKey)
          setDeleteKey(null)
        }}
        onCancel={() => setDeleteKey(null)}
      />
    </div>
  )
}

export default WorkflowDesigner
