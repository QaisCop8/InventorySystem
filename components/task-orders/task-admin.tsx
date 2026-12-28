"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useRef, useState, useMemo } from "react"
import { useAuth } from "@/components/auth/auth-context"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import PrimeDropdown from "@/components/common/FocusDropdown"
import MultiSelect from "@/components/common/MultiSelect"
import { WorkflowDesigner } from "./workflow-designer"
import { Checkbox } from "@/components/ui/checkbox"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Plus, Trash2, Loader2, Save, Search, Pencil, RefreshCw } from "lucide-react"
import { cn } from "@/lib/utils"
import "./task-orders.css"
import { VoucherStats } from "@/components/common/voucher-list-shell"
import type { AppUser, TaskSection, TaskStepType, TaskWorkflow } from "./types"
import ItemGroupSearch, { type ItemGroupRecord } from "./item-group-search"

// فروع النظام الحقيقية (تعريفات) — لا علاقة لها بـtask_branches المحلي القديم؛ نفس الجدول
// المستخدم في تعريف الحسابات البنكية وربط الأقسام (departments.branch_id).
interface RealBranch {
  id: number
  branch_code: string
  branch_name: string
  status: number
}

// أقسام النظام الحقيقية من صفحة "التعريفات" (جدول departments) — مصدر أسماء أقسام تتبع أوامر
// العمل بدل الإدخال الحر، حتى تبقى متسقة مع الهيكل التنظيمي الفعلي المُعرَّف مركزياً.
interface RealDepartment {
  id: number
  department_code: string
  department_name: string
  branch_id: number | null
  is_active: boolean
}

export function TaskAdmin() {
  const { user } = useAuth()
  const { toast } = useToast()
  const userId = user?.id ?? null

  const [branches, setBranches] = useState<RealBranch[]>([])
  const [departments, setDepartments] = useState<RealDepartment[]>([])
  const [sections, setSections] = useState<TaskSection[]>([])
  const [workflows, setWorkflows] = useState<TaskWorkflow[]>([])
  const [users, setUsers] = useState<AppUser[]>([])
  const [stepTypes, setStepTypes] = useState<TaskStepType[]>([])
  // منفصلة عن كل تحديث لاحق (بعد كل حفظ) عمداً — إظهار مؤشر التحميل بعد كل حفظ كان يُخفي كامل
  // الشجرة (Tabs وكل شيء تحتها)، فتُعاد Tabs للتبويب الافتراضي (defaultValue غير مُتحكَّم به)
  // وتفقد WorkflowsAdmin كل حالتها المحلية (السير المختار، النموذج المفتوح، الخطوات قيد التحرير).
  // التحميل الكامل هنا للتحميل الأول فقط؛ التحديثات اللاحقة صامتة (تُحدِّث البيانات فقط دون أي
  // إخفاء/إعادة تركيب للواجهة).
  const [initialLoading, setInitialLoading] = useState(true)
  const [activeTab, setActiveTab] = useState("sections")

  const loadAll = async () => {
    try {
      const [branchesRes, departmentsRes, sectionsRes, workflowsRes, usersRes, stepTypesRes] = await Promise.all([
        fetch("/api/branches"),
        fetch("/api/departments"),
        fetch("/api/task-orders/sections"),
        fetch("/api/task-orders/workflows"),
        fetch("/api/settings/user"),
        fetch("/api/task-orders/step-types"),
      ])
      setBranches(await branchesRes.json())
      const departmentsData = await departmentsRes.json()
      setDepartments(Array.isArray(departmentsData) ? departmentsData : [])
      setSections(await sectionsRes.json())
      setWorkflows(await workflowsRes.json())
      const usersData = await usersRes.json()
      setUsers(Array.isArray(usersData) ? usersData : [])
      const stepTypesData = await stepTypesRes.json()
      setStepTypes(Array.isArray(stepTypesData) ? stepTypesData : [])
    } catch {
      toast({ title: tr("خطأ"), description: tr("فشل في جلب بيانات الإدارة"), variant: "destructive" })
    } finally {
      setInitialLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (initialLoading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div dir={appDir()} className="tko w-full space-y-4">
      <VoucherStats stats={[{ label: tr("أقسام العمل"), value: sections.length }, { label: tr("مسارات سير العمل"), value: workflows.length }, { label: tr("الأعضاء المعيّنون"), value: sections.reduce((total, section) => total + section.members.length, 0) }]} />
      <Tabs dir={appDir()} value={activeTab} onValueChange={setActiveTab} className="w-full">
        <div className="tko-head border-b">
          <TabsList className="tko-tabs">
            <TabsTrigger value="sections">{tr("الأقسام والأعضاء")}</TabsTrigger>
            <TabsTrigger value="step-types">{tr("أنواع الخطوات")}</TabsTrigger>
            <TabsTrigger value="workflows">{tr("مخطط سير العمل")}</TabsTrigger>
          </TabsList>
          <Button variant="outline" size="sm" className="mb-1.5" onClick={() => void loadAll()}><RefreshCw className="me-2 h-4 w-4" />{tr("تحديث البيانات")}</Button>
        </div>
        <TabsContent value="sections" className="mt-4 w-full">
          <SectionsAdmin sections={sections} branches={branches} departments={departments} users={users} userId={userId} onChanged={loadAll} />
        </TabsContent>
        <TabsContent value="step-types" className="mt-4 w-full"><StepTypesAdmin stepTypes={stepTypes} onChanged={loadAll} /></TabsContent>
        <TabsContent value="workflows" className="mt-4 w-full">
          <WorkflowsAdmin
            workflows={workflows}
            sections={sections}
            departments={departments}
            branches={branches}
            users={users}
            userId={userId}
            stepTypes={stepTypes}
            onChanged={loadAll}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}

function SectionsAdmin({
  sections,
  branches,
  departments,
  users,
  userId,
  onChanged,
}: {
  sections: TaskSection[]
  branches: RealBranch[]
  departments: RealDepartment[]
  users: AppUser[]
  userId: string | null
  onChanged: () => void
}) {
  const { toast } = useToast()
  const [departmentId, setDepartmentId] = useState<number | null>(null)
  // branchId removed: sections are tied to department.branch_id, no separate branch selector here
  const [busy, setBusy] = useState(false)
  const [memberPicks, setMemberPicks] = useState<Record<number, { userId: string | null; isManager: boolean }>>({})

  const activeDepartments = departments.filter((d) => d.is_active)
  const activeBranches = branches.filter((b) => b.status === 1)

  const createSection = async () => {
    const department = activeDepartments.find((d) => d.id === departmentId)
    if (!department || !userId) return
    // Use the department's configured branch (do not allow selecting branch here)
    const targetBranchId = department.branch_id ?? null
    // Prevent duplicate section (same name + branch)
    const duplicate = sections.some((s) => s.name === department.department_name && (s.branch_id ?? null) === targetBranchId)
    if (duplicate) {
      toast({ title: tr("تعذّر الإنشاء"), description: tr("الفرع والقسم تم اضافتهم مسبقا"), variant: "destructive" })
      return
    }
    setBusy(true)
    try {
      const res = await fetch("/api/task-orders/sections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, name: department.department_name, branch_id: targetBranchId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error)
      setDepartmentId(null)
      onChanged()
    } catch (error: any) {
      toast({ title: tr("تعذّر الإنشاء"), description: error?.message, variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  const toggleActive = async (section: TaskSection) => {
    if (!userId) return
    await fetch(`/api/task-orders/sections/${section.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, is_active: !section.is_active }),
    })
    onChanged()
  }

  // حد العمل المتزامن للقسم (قيد العمل + المتوقفة) — يظهر بمركز العمل باللون الأحمر عند تجاوزه. فارغ/0 = بلا حد
  const saveWipLimit = async (section: TaskSection, raw: string) => {
    if (!userId) return
    const value = raw.trim() === "" ? null : Number(raw)
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      toast({ title: tr("حد العمل المتزامن"), description: tr("أدخل رقماً صحيحاً موجباً"), variant: "destructive" })
      return
    }
    if ((section.wip_limit ?? null) === (value && value > 0 ? Math.floor(value) : null)) return
    const res = await fetch(`/api/task-orders/sections/${section.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, wip_limit: value }),
    })
    if (!res.ok) {
      toast({ title: tr("تعذّر الحفظ"), description: (await res.json().catch(() => null))?.error, variant: "destructive" })
      return
    }
    onChanged()
  }

  // changeBranch removed — branch for a section is fixed to the department's branch and
  // should not be editable from this UI when mapping sections and members.

  const addMember = async (sectionId: number) => {
    const pick = memberPicks[sectionId]
    if (!pick?.userId || !userId) return
    try {
      const res = await fetch(`/api/task-orders/sections/${sectionId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, user_id: pick.userId, is_manager: pick.isManager }),
      })
      if (!res.ok) throw new Error((await res.json())?.error)
      setMemberPicks((m) => ({ ...m, [sectionId]: { userId: null, isManager: false } }))
      onChanged()
    } catch (error: any) {
      toast({ title: tr("تعذّر الإضافة"), description: error?.message, variant: "destructive" })
    }
  }

  const removeMember = async (sectionId: number, memberUserId: string) => {
    if (!userId) return
    await fetch(`/api/task-orders/sections/${sectionId}/members?user_id=${memberUserId}&userId=${userId}`, { method: "DELETE" })
    onChanged()
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="tko-panel tko-bar file-filters">
        <div className="tko-field w-full sm:w-80">
          <span className="tko-label">{tr("القسم (من تعريفات الأقسام)")}</span>
          <div className="invoice-currency-dropdown-wrap">
            <PrimeDropdown
              value={departmentId}
              options={activeDepartments}
              optionLabel="department_name"
              optionValue="id"
              filter
              className="invoice-currency-dropdown w-full"
              panelClassName="invoice-currency-dropdown-panel"
              appendTo="self"
              onChange={(e: any) => setDepartmentId(e.value ?? null)}
            />
          </div>
        </div>
        {/* branch selector removed: sections are tied to department.branch_id */}
        <Button onClick={createSection} disabled={busy || !departmentId} className="shrink-0 gap-1">
          <Plus className="h-4 w-4" />{tr("إضافة قسم")}
        </Button>
        {activeDepartments.length === 0 && (
          <p className="tko-note w-full">{tr("لا توجد أقسام معرَّفة بعد — أضِفها أولاً من التعريفات ثم عُد لهذه الصفحة")}</p>
        )}
      </div>

      {sections.length === 0 && activeDepartments.length > 0 && <div className="tko-empty">{tr("لا توجد أقسام عمل بعد — اختر قسماً ثم اضغط إضافة")}</div>}
      <div className="file-filters grid grid-cols-[repeat(auto-fill,minmax(min(100%,400px),1fr))] items-start gap-3">
          {sections.map((section) => (
            <div
              key={section.id}
              className="tko-step"
            >
              <div className="tko-rule tko-head">
                <div className="tko-heading">
                  {section.name}
                  {!section.is_active && (
                    <span className="tko-state ms-2">{tr("معطّل")}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <label className="tko-label flex items-center gap-1.5" title={tr("أقصى عدد مهام قيد العمل أو متوقفة في القسم معاً")}>
                    {tr("حد العمل المتزامن")}
                    <Input
                      key={`${section.id}-${section.wip_limit ?? ""}`}
                      type="number"
                      min={0}
                      defaultValue={section.wip_limit ?? ""}
                      onBlur={(e) => void saveWipLimit(section, e.target.value)}
                      className="h-8 w-16 text-center font-normal"
                    />
                  </label>
                  <Button size="sm" variant="outline" onClick={() => toggleActive(section)}>
                    {section.is_active ? tr("تعطيل") : tr("تفعيل")}
                  </Button>
                </div>
              </div>

              <div className="divide-y">
                {section.members.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 py-0.5 text-sm">
                    <span>
                      {m.full_name} {m.is_manager && <span className="tko-ok ms-1 text-[13px] font-bold">{tr("مدير القسم")}</span>}
                    </span>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={tr("حذف")} onClick={() => removeMember(section.id, m.user_id)}>
                      <Trash2 className="h-3.5 w-3.5 tko-late" />
                    </Button>
                  </div>
                ))}
                {section.members.length === 0 && <div className="tko-note">{tr("لا يوجد أعضاء بعد")}</div>}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="invoice-currency-dropdown-wrap min-w-0 flex-1 basis-[170px]">
                  <PrimeDropdown
                    value={memberPicks[section.id]?.userId ?? null}
                    options={users.filter((u) => !section.members.some((m) => m.user_id === u.user_id))}
                    optionLabel="full_name"
                    optionValue="user_id"
                    placeholder={tr("إضافة عضو")}
                    filter
                    className="invoice-currency-dropdown w-full"
                    panelClassName="invoice-currency-dropdown-panel"
                    appendTo="self"
                    onChange={(e: any) =>
                      setMemberPicks((p) => ({ ...p, [section.id]: { userId: e.value ?? null, isManager: p[section.id]?.isManager || false } }))
                    }
                  />
                </div>
                <label className="tko-check">
                  <Checkbox
                    checked={!!memberPicks[section.id]?.isManager}
                    onCheckedChange={(c) => setMemberPicks((p) => ({ ...p, [section.id]: { userId: p[section.id]?.userId ?? null, isManager: !!c } }))}
                  />
                  {tr("مدير")}
                </label>
                <Button size="sm" variant="outline" onClick={() => addMember(section.id)} disabled={!memberPicks[section.id]?.userId}>
                  {tr("إضافة")}
                </Button>
              </div>
            </div>
          ))}
      </div>
    </div>
  )
}

function StepTypesAdmin({ stepTypes, onChanged }: { stepTypes: TaskStepType[]; onChanged: () => void }) {
  const { toast } = useToast()
  const [drafts, setDrafts] = useState<Record<number, TaskStepType>>({})
  const [saving, setSaving] = useState<number | null>(null)
  const [newName, setNewName] = useState("")
  useEffect(() => {
    setDrafts(Object.fromEntries(stepTypes.map((type) => [type.id, { ...type }])))
  }, [stepTypes])
  const save = async (type: TaskStepType) => {
    setSaving(type.id)
    try {
      const response = await fetch("/api/task-orders/step-types", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(drafts[type.id]) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      toast({ title: tr("تم"), description: tr("تم حفظ نوع الخطوة") })
      onChanged()
    } catch (error: any) { toast({ title: tr("تعذر الحفظ"), description: error.message, variant: "destructive" }) } finally { setSaving(null) }
  }
  const add = async () => {
    if (!newName.trim()) return
    const response = await fetch("/api/task-orders/step-types", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newName }) })
    const data = await response.json()
    if (!response.ok) { toast({ title: tr("تعذر الإضافة"), description: data.error, variant: "destructive" }); return }
    setNewName("")
    onChanged()
  }
  const flags = [
    { key: "mandatory", label: tr("اجباري") },
    { key: "show_all_items", label: tr("إظهار كافة أصناف الطلبية") },
    { key: "print_barcode", label: tr("طباعة باركود") },
    { key: "attachment_required", label: tr("المرفق اجباري") },
  ] as const
  return (
    <div className="flex flex-col gap-3">
      <div className="tko-panel tko-bar">
        <label className="tko-field w-full sm:w-80">
          <span className="tko-label">{tr("اسم نوع خطوة جديد")}</span>
          <Input value={newName} onChange={(event) => setNewName(event.target.value)} className="h-9" />
        </label>
        <Button onClick={() => void add()}><Plus className="me-2 h-4 w-4" />{tr("إضافة")}</Button>
      </div>
      <div className="tko-panel overflow-x-auto">
        <table className="file-table min-w-[820px]">
          <thead>
            <tr>
              <th>{tr("نوع الخطوة")}</th>
              {flags.map((flag) => <th key={flag.key} className="!text-center">{flag.label}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {stepTypes.map((type) => {
              const draft = drafts[type.id] || type
              const change = (patch: Partial<TaskStepType>) => setDrafts((current) => ({ ...current, [type.id]: { ...draft, ...patch } }))
              return (
                <tr key={type.id}>
                  <td><Input value={draft.name} aria-label={tr("نوع الخطوة")} onChange={(event) => change({ name: event.target.value })} className="h-9 min-w-[180px]" /></td>
                  {flags.map((flag) => (
                    <td key={flag.key} className="text-center">
                      <Checkbox checked={draft[flag.key]} aria-label={flag.label} onCheckedChange={(checked) => change({ [flag.key]: checked === true })} />
                    </td>
                  ))}
                  <td className="text-end">
                    <Button size="sm" variant="outline" onClick={() => void save(draft)} disabled={saving === type.id}><Save className="me-2 h-4 w-4" />{tr("حفظ")}</Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function WorkflowsAdmin({
  workflows,
  sections,
  departments,
  branches,
  users,
  userId,
  stepTypes,
  onChanged,
}: {
  workflows: TaskWorkflow[]
  sections: TaskSection[]
  departments: RealDepartment[]
  branches: RealBranch[]
  users: AppUser[]
  userId: string | null
  stepTypes: TaskStepType[]
  onChanged: () => void
}) {
  const { toast } = useToast()
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [name, setName] = useState("")
  const [type, setType] = useState<"general" | "group" | "specific">("general")
  const [groupCode, setGroupCode] = useState("")
  const [groupId, setGroupId] = useState<number | null>(null)
  const [groupSearchOpen, setGroupSearchOpen] = useState(false)
  const [itemIds, setItemIds] = useState<number[]>([])
  const [branchId, setBranchId] = useState<number | null>(null)
  const [products, setProducts] = useState<{ id: number; product_code: string; product_name: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<number | null>(null)
  const groupInputRef = useRef<HTMLInputElement | null>(null)

  const selectedWorkflow = workflows.find((w) => w.id === selectedWorkflowId) || null
  const activeBranches = branches.filter((b) => b.status === 1)
  const branchOptions = [{ id: null as number | null, branch_name: tr("الكل") }, ...activeBranches]
  const [deletingWorkflow, setDeletingWorkflow] = useState<TaskWorkflow | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)

  // "القسم" في تعريف الخطوة يُعرَض من تعريفات الأقسام (departments) مباشرة لا من قائمة "الأقسام"
  // المحلية (task_sections) — لكن القيمة الفعلية المخزَّنة تبقى معرّف قسم تتبع أوامر العمل
  // (section_id، وهو ما يحمل الأعضاء الفعليين لتوجيه/إشعار المهام)، فيُطابَق كل تعريف قسم نشِط
  // باسمه مع قسم تتبع أوامر عمل مطابق؛ تعريف بلا قسم مطابق يُستبعد من القائمة (يجب إنشاء قسم له
  // أولاً من تبويب "الأقسام").
  // كل الأقسام الفعّالة تظهر: ما له قسم تتبع مطابق بمعرّفه، وما ليس له بمعرّف سالب (-رقم القسم) يُنشأ قسمه تلقائياً عند
  // اختياره (createdSections يبقيه بالقائمة دون إعادة تحميل الشاشة وفقدان الخطوات غير المحفوظة).
  const [createdSections, setCreatedSections] = useState<{ id: number; name: string }[]>([])
  const knownSections = useMemo(() => [...sections.map((s) => ({ id: s.id, name: s.name })), ...createdSections], [sections, createdSections])
  const departmentSectionOptions = departments
    .filter((d) => d.is_active)
    .map((d) => {
      const matchedSection = knownSections.find((s) => s.name === d.department_name)
      return { id: matchedSection ? matchedSection.id : -d.id, department_name: d.department_name }
    })

  // قسم من تعريفات الأقسام بلا قسم تتبع مطابق (معرّف سالب) يُنشأ قسمه تلقائياً عند اختياره في المصمم
  const ensureSectionId = async (value: number): Promise<number | null> => {
    const department = departments.find((d) => d.id === -value)
    if (!department) return null
    try {
      const res = await fetch("/api/task-orders/sections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, name: department.department_name, branch_id: department.branch_id ?? null }),
      })
      const data = await res.json()
      if (!res.ok || !data?.id) throw new Error(data?.error || tr("تعذّر إنشاء القسم"))
      setCreatedSections((current) => [...current, { id: Number(data.id), name: department.department_name }])
      return Number(data.id)
    } catch (error) {
      toast({ title: tr("خطأ"), description: error instanceof Error ? error.message : tr("تعذّر إنشاء القسم"), variant: "destructive" })
      return null
    }
  }

  // أصناف من النوع 1 فقط (الأصناف الفعلية لا الخدمات) — تُستخدم في مُتعدِّد الاختيار لسير عمل
  // "لصنف معين". تُجلَب مرة واحدة عند فتح هذا التبويب.
  useEffect(() => {
    fetch("/api/inventory/products?type=1&activeOnly=true")
      .then((res) => res.json())
      .then((data) => setProducts(Array.isArray(data) ? data : []))
      .catch(() => setProducts([]))
  }, [])

  const handleGroupSelect = (group: ItemGroupRecord) => {
    setGroupId(group.id)
    setGroupCode(`${group.group_code} - ${group.group_name}`)
  }

  const resetForm = () => {
    setEditingId(null)
    setName("")
    setType("general")
    setGroupCode("")
    setGroupId(null)
    setItemIds([])
    setBranchId(null)
  }

  const openCreateForm = () => {
    resetForm()
    setFormOpen(true)
  }

  const openEditForm = (w: TaskWorkflow) => {
    setEditingId(w.id)
    setName(w.name)
    setType(w.type)
    setGroupId(w.group_id ?? null)
    setGroupCode(w.group_name || "")
    setItemIds(w.item_ids || [])
    setBranchId(w.branch_id ?? null)
    setFormOpen(true)
  }

  const saveWorkflow = async () => {
    if (!userId) return
    if (!name.trim()) {
      toast({ title: tr("مطلوب"), description: tr("اكتب اسم سير العمل"), variant: "destructive" })
      return
    }
    if (type === "group" && !groupId) {
      toast({ title: tr("مطلوب"), description: tr("يجب تحديد مجموعة الصنف"), variant: "destructive" })
      groupInputRef.current?.focus()
      return
    }
    if (type === "specific" && itemIds.length === 0) {
      toast({ title: tr("مطلوب"), description: tr("يجب اختيار صنف واحد على الأقل"), variant: "destructive" })
      return
    }
    setBusy(true)
    try {
      const payload = {
        userId,
        name,
        type,
        group_id: type === "group" ? groupId : null,
        item_ids: type === "specific" ? itemIds : [],
        branch_id: branchId,
      }
      const res = await fetch(editingId ? `/api/task-orders/workflows/${editingId}` : "/api/task-orders/workflows", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error)
      // يُتابَع تحديداً بعد التعديل — لو كان السير الذي عُدِّل هو المختار حالياً لعرض خطواته، يبقى
      // معروضاً بعد الحفظ بدل أن يختفي فجأة (حالة النسخ لإصدار جديد تُغيّر المعرّف الفعلي).
      if (editingId && selectedWorkflowId === editingId) setSelectedWorkflowId(data.id)
      resetForm()
      setFormOpen(false)
      onChanged()
    } catch (error: any) {
      toast({ title: editingId ? tr("تعذّر التعديل") : tr("تعذّر الإنشاء"), description: error?.message, variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }

  const confirmDeleteWorkflow = async () => {
    if (!deletingWorkflow || !userId) return
    setDeletingBusy(true)
    try {
      const res = await fetch(`/api/task-orders/workflows/${deletingWorkflow.id}?userId=${encodeURIComponent(userId)}`, { method: "DELETE" })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error)
      if (selectedWorkflowId === deletingWorkflow.id) setSelectedWorkflowId(null)
      setDeletingWorkflow(null)
      onChanged()
    } catch (error: any) {
      toast({ title: tr("تعذّر الحذف"), description: error?.message, variant: "destructive" })
    } finally {
      setDeletingBusy(false)
    }
  }

  return (
    <div className="grid w-full items-start gap-3 2xl:grid-cols-[320px_minmax(0,1fr)]">
      <div className="tko-panel flex min-w-0 flex-col gap-3 px-4 py-3">
        <div className="tko-rule tko-head">
          <h2>{tr("مسارات سير العمل")}</h2>
          {!formOpen && (
            <Button size="sm" onClick={openCreateForm} className="gap-1">
              <Plus className="h-4 w-4" />{tr(" جديد")}
            </Button>
          )}
        </div>

          {formOpen && (
            <div className="tko-ask file-filters !grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] items-end !gap-3">
              <label className="tko-field">
                <span className="tko-label">{tr("اسم سير العمل")}</span>
                <Input value={name} onChange={(e) => setName(e.target.value)} className="h-9" autoFocus />
              </label>
              <div className="tko-field">
              <span className="tko-label">{tr("يطبق على")}</span>
              <div className="invoice-currency-dropdown-wrap w-full">
                <PrimeDropdown
                  value={type}
                  options={[
                    { value: "general", label: tr("عام") },
                    { value: "group", label: tr("حسب مجموعة صنف") },
                    { value: "specific", label: tr("لصنف معين") },
                  ]}
                  optionLabel="label"
                  optionValue="value"
                  className="invoice-currency-dropdown w-full"
                  panelClassName="invoice-currency-dropdown-panel"
                  appendTo="self"
                  onChange={(e: any) => setType(e.value)}
                />
              </div>
              </div>
              <div className="tko-field">
              <span className="tko-label">{tr("الفرع")}</span>
              <div className="invoice-currency-dropdown-wrap w-full">
                <PrimeDropdown
                  value={branchId}
                  options={branchOptions}
                  optionLabel="branch_name"
                  optionValue="id"
                  filter
                  className="invoice-currency-dropdown w-full"
                  panelClassName="invoice-currency-dropdown-panel"
                  appendTo="self"
                  onChange={(e: any) => setBranchId(e.value ?? null)}
                />
              </div>
              </div>
              {type === "group" && (
                <div className="tko-field">
                <span className="tko-label">{tr("مجموعة الصنف")}</span>
                <div className="flex gap-2">
                  <Input
                    ref={groupInputRef}
                    readOnly
                    value={groupCode}
                    onFocus={() => setGroupSearchOpen(true)}
                    className="h-9 flex-1 cursor-pointer"
                    onClick={() => setGroupSearchOpen(true)}
                  />
                  <Button type="button" variant="outline" size="icon" aria-label={tr("بحث")} onClick={() => setGroupSearchOpen(true)}>
                    <Search className="h-4 w-4" />
                  </Button>
                </div>
                </div>
              )}
              {type === "specific" && (
                <div className="tko-field">
                <span className="tko-label">{tr("الأصناف")}</span>
                <MultiSelect
                  value={itemIds}
                  options={products}
                  optionLabel="product_name"
                  optionValue="id"
                  filterBy="product_name,product_code"
                  showFilter
                  showMultiSelect
                  maxSelectedLabels={3}
                  selectedItemsLabel={tr("تم تحديد اكثر من 3 عناصر")}
                  placeholder={tr("اختر صنفاً واحداً أو أكثر")}
                  className="w-full"
                  onChange={(e: any) => setItemIds(Array.isArray(e.value) ? e.value : [])}
                />
                </div>
              )}
              <div className="flex gap-2">
                <Button onClick={saveWorkflow} disabled={busy} className="gap-1">
                  <Save className="h-4 w-4" /> {editingId ? tr("حفظ التعديل") : tr("إضافة سير عمل")}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    resetForm()
                    setFormOpen(false)
                  }}
                >
                  {tr("إلغاء")}
                </Button>
              </div>
            </div>
          )}

          {workflows.length === 0 && !formOpen && <div className="tko-empty">{tr("لا يوجد سير عمل بعد — اضغط جديد لإنشاء أول مسار")}</div>}
          <div className="tko-flows">
            {workflows.map((w) => (
              <div key={w.id} onClick={() => setSelectedWorkflowId(w.id)} className={cn("tko-flow", selectedWorkflowId === w.id && "is-on")}>
                <div className="min-w-0">
                  <button type="button" aria-pressed={selectedWorkflowId === w.id} className="text-start text-[15px] font-bold leading-6">{w.name}</button>
                  {!w.is_active && <span className="tko-state ms-2">{tr("قديم")}</span>}
                  <div className="tko-note">
                    {w.type === "specific"
                      ? tr("أصناف محددة ({0})", w.item_ids?.length || 0)
                      : w.type === "group"
                      ? tr("مجموعة: {0}", w.group_name || w.group_id || "-")
                      : tr("عام")}{" "}
                    · {w.branch_name || tr("كل الفروع")}
                  </div>
                  <div className="tko-note">{w.version > 1 && <>{tr("الإصدار {0}", w.version)} · </>}{w.steps.length}{tr(" خطوات · ")}{w.usage_count}{tr(" صنف")}</div>
                </div>
                <div className="flex shrink-0 items-center">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    aria-label={tr("تعديل")}
                    onClick={(e) => {
                      e.stopPropagation()
                      openEditForm(w)
                    }}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    aria-label={tr("حذف")}
                    onClick={(e) => {
                      e.stopPropagation()
                      setDeletingWorkflow(w)
                    }}
                  >
                    <Trash2 className="tko-late h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
      </div>

      {selectedWorkflow && (
        <WorkflowDesigner
          key={selectedWorkflow.id}
          workflow={selectedWorkflow}
          sections={sections}
          sectionOptions={departmentSectionOptions}
          ensureSection={ensureSectionId}
          users={users}
          stepTypes={stepTypes}
          userId={userId}
          onSaved={(id) => {
            setSelectedWorkflowId(id)
            onChanged()
          }}
        />
      )}

      <ItemGroupSearch open={groupSearchOpen} onOpenChange={setGroupSearchOpen} onSelect={handleGroupSelect} />

      <ConfirmDialogYesNo
        visible={!!deletingWorkflow}
        message={tr("هل انت متاكد من حذف سير العمل \"{0}\"؟", deletingWorkflow?.name)}
        onConfirm={confirmDeleteWorkflow}
        onCancel={() => setDeletingWorkflow(null)}
      />
    </div>
  )
}
