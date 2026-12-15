"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useRef, useState, useMemo } from "react"
import { useAuth } from "@/components/auth/auth-context"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import PrimeDropdown from "@/components/common/FocusDropdown"
import MultiSelect from "@/components/common/MultiSelect"
import { WorkflowDesigner } from "./workflow-designer"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Plus, Trash2, Loader2, Save, Users, Search, Pencil, GitBranch, Building2, UserRoundCheck, RefreshCw } from "lucide-react"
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
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    )
  }

  return (
    <div dir={appDir()} className="w-full space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="border-indigo-100 bg-gradient-to-br from-white to-indigo-50/70"><CardContent className="flex items-center gap-3 p-4"><span className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white"><Building2 className="h-5 w-5" /></span><div><div className="text-2xl font-bold text-slate-900">{sections.length}</div><div className="text-xs text-slate-500">{tr("أقسام العمل")}</div></div></CardContent></Card>
        <Card className="border-violet-100 bg-gradient-to-br from-white to-violet-50/70"><CardContent className="flex items-center gap-3 p-4"><span className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-600 text-white"><GitBranch className="h-5 w-5" /></span><div><div className="text-2xl font-bold text-slate-900">{workflows.length}</div><div className="text-xs text-slate-500">{tr("مسارات سير العمل")}</div></div></CardContent></Card>
        <Card className="border-emerald-100 bg-gradient-to-br from-white to-emerald-50/70"><CardContent className="flex items-center gap-3 p-4"><span className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-600 text-white"><UserRoundCheck className="h-5 w-5" /></span><div><div className="text-2xl font-bold text-slate-900">{sections.reduce((total, section) => total + section.members.length, 0)}</div><div className="text-xs text-slate-500">{tr("الأعضاء المعيّنون")}</div></div></CardContent></Card>
      </div>
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <div className="flex flex-col gap-3 rounded-2xl border bg-white p-3 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <TabsList className="grid h-auto w-full grid-cols-3 rounded-xl bg-slate-100 p-1 sm:w-[620px]">
            <TabsTrigger value="sections" className="gap-2 rounded-lg py-2.5 data-[state=active]:bg-white data-[state=active]:text-indigo-700 data-[state=active]:shadow-sm"><Users className="h-4 w-4" />{tr("الأقسام والأعضاء")}</TabsTrigger>
            <TabsTrigger value="step-types" className="gap-2 rounded-lg py-2.5">{tr("انواع الخطوات")}</TabsTrigger>
            <TabsTrigger value="workflows" className="gap-2 rounded-lg py-2.5 data-[state=active]:bg-white data-[state=active]:text-violet-700 data-[state=active]:shadow-sm"><GitBranch className="h-4 w-4" />{tr("مخطط سير العمل")}</TabsTrigger>
          </TabsList>
          <Button variant="outline" size="sm" onClick={() => void loadAll()}><RefreshCw className="me-2 h-4 w-4" />{tr("تحديث البيانات")}</Button>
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
    <Card className="flex min-h-[calc(100vh-260px)] flex-col overflow-visible border-indigo-100 bg-gradient-to-b from-indigo-50/40 to-white shadow-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-400 to-purple-600 text-white shadow-sm">
            <Users className="h-4 w-4" />
          </span>
          {tr("الأقسام وأعضاؤها")}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex-1 space-y-4 overflow-visible">
        <div className="flex flex-wrap gap-2 rounded-xl border border-indigo-100 bg-white/70 p-3">
          <div className="invoice-currency-dropdown-wrap w-72">
            <PrimeDropdown
              value={departmentId}
              options={activeDepartments}
              optionLabel="department_name"
              optionValue="id"
              placeholder={tr("القسم (من تعريفات الأقسام)")}
              filter
              className="invoice-currency-dropdown w-full"
              panelClassName="invoice-currency-dropdown-panel"
              appendTo="self"
              onChange={(e: any) => setDepartmentId(e.value ?? null)}
            />
          </div>
          {/* branch selector removed: sections are tied to department.branch_id */}
          <Button onClick={createSection} disabled={busy || !departmentId} className="shrink-0 gap-1">
            <Plus className="h-4 w-4" />{tr(" إضافة")}
          </Button>
        </div>
        {activeDepartments.length === 0 && (
          <p className="text-xs text-slate-400">{tr("لا توجد أقسام معرَّفة بعد — أضِفها أولاً من التعريفات ثم عُد لهذه الصفحة")}</p>
        )}

        <Separator />

        <div className="space-y-3">
          {sections.map((section) => (
            <div
              key={section.id}
              className="rounded-xl border border-s-4 border-slate-200 border-s-indigo-400 bg-white p-3 shadow-sm transition-shadow hover:shadow-md"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-slate-800">
                  {section.name}
                  {!section.is_active && (
                    <Badge variant="outline" className="ms-2 border-red-200 text-red-500">
                      {tr("معطّل")}
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-slate-500" title={tr("أقصى عدد مهام قيد العمل أو متوقفة في القسم معاً")}>
                    {tr("حد العمل المتزامن")}
                    <Input
                      key={`${section.id}-${section.wip_limit ?? ""}`}
                      type="number"
                      min={0}
                      defaultValue={section.wip_limit ?? ""}
                      onBlur={(e) => void saveWipLimit(section, e.target.value)}
                      className="h-8 w-20 text-center"
                    />
                  </label>
                  <Button size="sm" variant="ghost" onClick={() => toggleActive(section)}>
                    {section.is_active ? tr("تعطيل") : tr("تفعيل")}
                  </Button>
                </div>
              </div>

              <div className="space-y-1 rounded-lg bg-slate-50 p-2">
                {section.members.map((m) => (
                  <div key={m.id} className="flex items-center justify-between text-sm">
                    <span>
                      {m.full_name} {m.is_manager && <Badge className="ms-1 bg-indigo-50 text-indigo-700 border-indigo-200">{tr("مدير القسم")}</Badge>}
                    </span>
                    <Button size="icon" variant="ghost" onClick={() => removeMember(section.id, m.user_id)}>
                      <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    </Button>
                  </div>
                ))}
                {section.members.length === 0 && <div className="text-xs text-slate-400">{tr("لا يوجد أعضاء بعد")}</div>}
              </div>

              <div className="mt-2 flex items-center gap-2">
                <div className="invoice-currency-dropdown-wrap flex-1">
                  <PrimeDropdown
                    value={memberPicks[section.id]?.userId ?? null}
                    options={users.filter((u) => !section.members.some((m) => m.user_id === u.user_id))}
                    optionLabel="full_name"
                    optionValue="user_id"
                    placeholder={tr("إضافة عضو")}
                    filter
                    className="invoice-currency-dropdown h-8 w-full text-xs"
                    panelClassName="invoice-currency-dropdown-panel"
                    appendTo="self"
                    onChange={(e: any) =>
                      setMemberPicks((p) => ({ ...p, [section.id]: { userId: e.value ?? null, isManager: p[section.id]?.isManager || false } }))
                    }
                  />
                </div>
                <label className="flex items-center gap-1 text-xs text-slate-500">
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
      </CardContent>
    </Card>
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
  return <Card><CardHeader><CardTitle className="text-base">{tr("انواع الخطوات")}</CardTitle></CardHeader><CardContent className="space-y-3"><div className="flex gap-2"><Input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder={tr("اسم نوع خطوة جديد")} /><Button onClick={() => void add()}><Plus className="me-2 h-4 w-4" />{tr("إضافة")}</Button></div>{stepTypes.map((type) => { const draft = drafts[type.id] || type; return <div key={type.id} className="grid gap-3 rounded-lg border p-3 md:grid-cols-[1fr_auto_auto_auto_auto_auto]"><Input value={draft.name} onChange={(event) => setDrafts((current) => ({ ...current, [type.id]: { ...draft, name: event.target.value } }))} /><Label className="flex items-center gap-2"><Checkbox checked={draft.mandatory} onCheckedChange={(checked) => setDrafts((current) => ({ ...current, [type.id]: { ...draft, mandatory: checked === true } }))} />{tr("اجباري")}</Label><Label className="flex items-center gap-2"><Checkbox checked={draft.show_all_items} onCheckedChange={(checked) => setDrafts((current) => ({ ...current, [type.id]: { ...draft, show_all_items: checked === true } }))} />{tr("إظهار كافة أصناف الطلبية")}</Label><Label className="flex items-center gap-2"><Checkbox checked={draft.print_barcode} onCheckedChange={(checked) => setDrafts((current) => ({ ...current, [type.id]: { ...draft, print_barcode: checked === true } }))} />{tr("طباعة باركود")}</Label><Label className="flex items-center gap-2"><Checkbox checked={draft.attachment_required} onCheckedChange={(checked) => setDrafts((current) => ({ ...current, [type.id]: { ...draft, attachment_required: checked === true } }))} />{tr("المرفق اجباري")}</Label><Button onClick={() => void save(draft)} disabled={saving === type.id}><Save className="me-2 h-4 w-4" />{tr("حفظ")}</Button></div>})}</CardContent></Card>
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
  const branchOptions = [{ id: null as number | null, branch_name: "الكل" }, ...activeBranches]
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
    if (!name.trim() || !userId) return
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
    <div className="grid w-full gap-4 2xl:grid-cols-[380px_1fr]">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("سير العمل")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {!formOpen && (
            <Button onClick={openCreateForm} className="w-full gap-1">
              <Plus className="h-4 w-4" />{tr(" جديد")}
            </Button>
          )}

          {formOpen && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <Input placeholder={tr("اسم سير العمل")} value={name} onChange={(e) => setName(e.target.value)} />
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
              <div className="invoice-currency-dropdown-wrap w-full">
                <PrimeDropdown
                  value={branchId}
                  options={branchOptions}
                  optionLabel="branch_name"
                  optionValue="id"
                  placeholder={tr("الفرع")}
                  filter
                  className="invoice-currency-dropdown w-full"
                  panelClassName="invoice-currency-dropdown-panel"
                  appendTo="self"
                  onChange={(e: any) => setBranchId(e.value ?? null)}
                />
              </div>
              {type === "group" && (
                <div className="flex gap-2">
                  <Input
                    ref={groupInputRef}
                    readOnly
                    value={groupCode}
                    onFocus={() => setGroupSearchOpen(true)}
                    placeholder={tr("مجموعة الصنف")}
                    className="flex-1 cursor-pointer"
                    onClick={() => setGroupSearchOpen(true)}
                  />
                  <Button type="button" variant="outline" size="icon" onClick={() => setGroupSearchOpen(true)}>
                    <Search className="h-4 w-4" />
                  </Button>
                </div>
              )}
              {type === "specific" && (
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
              )}
              <div className="flex gap-2">
                <Button onClick={saveWorkflow} disabled={busy || !name.trim()} className="flex-1 gap-1">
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

          <Separator />

          <div className="space-y-1">
            {workflows.map((w) => (
              <div
                key={w.id}
                onClick={() => setSelectedWorkflowId(w.id)}
                className={`w-full cursor-pointer rounded-md border p-2 text-start text-sm ${
                  selectedWorkflowId === w.id ? "border-blue-400 bg-blue-50" : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium">
                    {w.name} {w.version > 1 ? `v${w.version}` : ""}
                  </span>
                  <div className="flex items-center gap-1">
                    {!w.is_active && (
                      <Badge variant="outline" className="border-slate-300 text-slate-400 text-[10px]">
                        {tr("قديم")}
                      </Badge>
                    )}
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6"
                      onClick={(e) => {
                        e.stopPropagation()
                        openEditForm(w)
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6"
                      onClick={(e) => {
                        e.stopPropagation()
                        setDeletingWorkflow(w)
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    </Button>
                  </div>
                </div>
                <div className="text-xs text-slate-400">
                  {w.type === "specific"
                    ? tr("أصناف محددة ({0})", w.item_ids?.length || 0)
                    : w.type === "group"
                    ? tr("مجموعة: {0}", w.group_name || w.group_id || "-")
                    : tr("عام")}{" "}
                  · {w.branch_name || tr("كل الفروع")} · {w.steps.length}{tr(" خطوات · ")}{w.usage_count}{tr(" صنف")}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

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
