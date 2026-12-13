"use client"

import { tr, appDir } from "@/lib/i18n"
import { useState, useEffect, useMemo, useCallback, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Plus, Search, Download, Package, Layers, BarChart3, TrendingUp, Trash2, Edit, FolderPlus, Snowflake, FolderTree, Folder, FolderOpen, FileText, Minus, X } from "lucide-react"
import UnifiedProductGroups from "@/components/products/unified-product-groups"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu"
import { useNavigationGuard } from "@/lib/navigation-guard"

interface ItemGroup {
  id: number
  group_code: string
  group_name: string
  description?: string | null
  default_printer?: string | null
  product_count?: number | null
  parent_id?: number | null
  parent_name?: string | null
  status: "نشط" | "غير نشط" | "متوقف"
}

interface FormData {
  id: number
  group_code: string
  group_name: string
  description: string
  default_printer: string
  parent_id: number | null
  status: "نشط" | "غير نشط"
}

const buildEmptyForm = (): FormData => ({
  id: 0,
  group_code: "",
  group_name: "",
  description: "",
  default_printer: "",
  parent_id: null,
  status: "نشط",
})

interface GroupTreeNode extends ItemGroup {
  children: GroupTreeNode[]
  totalProducts: number
}

const normalizeGroupStatus = (value?: string | null): FormData["status"] => (value === "غير نشط" ? "غير نشط" : "نشط")

const formatGroupCode = (code: string): string => {
  const cleaned = (code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "")
  if (!cleaned) return ""

  const letters = cleaned.replace(/\d/g, "")
  const digits = cleaned.replace(/\D/g, "")
  const prefix = letters.slice(0, 10)

  if (!digits) return prefix.slice(0, 10)

  const paddingLength = Math.max(1, 10 - prefix.length)
  return `${prefix}${digits.padStart(paddingLength, "0")}`.slice(0, 10)
}

export default function ProductGroups() {
  const [itemGroups, setItemGroups] = useState<ItemGroup[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [searchTerm, setSearchTerm] = useState("")
  const [form, setForm] = useState<FormData>(buildEmptyForm())
  const [currentIndex, setCurrentIndex] = useState(0)
  const [isNewMode, setIsNewMode] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleteError, setDeleteError] = useState("")
  const [deleteConfirmMessage, setDeleteConfirmMessage] = useState("هل تريد حذف هذه المجموعة؟")
  const [showFreezeConfirm, setShowFreezeConfirm] = useState(false)
  const [freezeConfirmMessage, setFreezeConfirmMessage] = useState("")
  const [freezeAction, setFreezeAction] = useState<"freeze" | "unfreeze" | null>(null)
  const [validationError, setValidationError] = useState("")
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false)
  const [pendingAction, setPendingAction] = useState<"new" | "close" | null>(null)
  const navigationContinuationRef = useRef<(() => void) | null>(null)
  const initialFormHashRef = useRef("")

  const getFormHash = useCallback((value: FormData) => JSON.stringify({
    id: value.id,
    group_code: value.group_code,
    group_name: value.group_name,
    description: value.description,
    default_printer: value.default_printer,
    parent_id: value.parent_id,
    status: value.status,
  }), [])

  const syncInitialFormHash = useCallback((value: FormData) => {
    initialFormHashRef.current = getFormHash(value)
  }, [getFormHash])

  const hasUnsavedChanges = useMemo(() => {
    if (!initialFormHashRef.current) return false
    return initialFormHashRef.current !== getFormHash(form)
  }, [form, getFormHash])

  // شجرة المجموعات (مثل شجرة الحسابات): اختيار مجموعة يحصر الجدول بها وبفروعها، و«إضافة مجموعة» تنشئ فرعاً تحتها
  const [treeSearch, setTreeSearch] = useState("")
  const [expandedTreeIds, setExpandedTreeIds] = useState<Set<number>>(() => new Set())
  const [selectedTreeId, setSelectedTreeId] = useState<number | null>(null)
  const selectedTreeIdRef = useRef<number | null>(null)
  selectedTreeIdRef.current = selectedTreeId

  const groupTree = useMemo(() => {
    const nodes = new Map<number, GroupTreeNode>()
    for (const group of itemGroups) nodes.set(Number(group.id), { ...group, children: [], totalProducts: 0 })
    const roots: GroupTreeNode[] = []
    for (const node of nodes.values()) {
      const parent = node.parent_id ? nodes.get(Number(node.parent_id)) : undefined
      if (parent && parent !== node) parent.children.push(node)
      else roots.push(node)
    }
    const finish = (list: GroupTreeNode[], seen: Set<number>): number => {
      list.sort((a, b) => String(a.group_code).localeCompare(String(b.group_code), "en", { numeric: true }))
      let total = 0
      for (const node of list) {
        if (seen.has(node.id)) continue
        seen.add(node.id)
        node.totalProducts = (Number(node.product_count) || 0) + finish(node.children, seen)
        total += node.totalProducts
      }
      return total
    }
    finish(roots, new Set())
    return roots
  }, [itemGroups])

  const subtreeIds = useMemo(() => {
    if (selectedTreeId == null) return null
    const ids = new Set<number>([selectedTreeId])
    let changed = true
    while (changed) {
      changed = false
      for (const group of itemGroups) if (group.parent_id && ids.has(Number(group.parent_id)) && !ids.has(Number(group.id))) { ids.add(Number(group.id)); changed = true }
    }
    return ids
  }, [itemGroups, selectedTreeId])

  const filteredGroupTree = useMemo(() => {
    const query = treeSearch.trim().toLocaleLowerCase()
    if (!query) return groupTree
    const filterNodes = (nodes: GroupTreeNode[]): GroupTreeNode[] => nodes.flatMap((node) => {
      const children = filterNodes(node.children)
      const matches = `${node.group_code} ${node.group_name}`.toLocaleLowerCase().includes(query)
      return matches || children.length ? [{ ...node, children }] : []
    })
    return filterNodes(groupTree)
  }, [groupTree, treeSearch])

  const filteredGroups = useMemo(() => {
    const search = searchTerm.trim().toLowerCase()
    return itemGroups.filter((group) => {
      if (subtreeIds && !subtreeIds.has(Number(group.id))) return false
      if (!search) return true
      return (
        group.group_name?.toLowerCase().includes(search) ||
        group.group_code?.toLowerCase().includes(search) ||
        (group.description || "").toLowerCase().includes(search)
      )
    })
  }, [itemGroups, searchTerm, subtreeIds])

  const statistics = useMemo(() => {
    const totalGroups = itemGroups.length
    const totalProducts = itemGroups.reduce((sum, g) => sum + (Number(g.product_count) || 0), 0)
    const largestGroup = itemGroups.reduce(
      (max, g) => (g.product_count && g.product_count > (max.product_count || 0) ? g : max),
      { group_name: "لا يوجد", product_count: 0 } as ItemGroup,
    )
    const averageProducts = totalGroups ? Math.round(totalProducts / totalGroups) : 0
    return { totalGroups, totalProducts, largestGroup, averageProducts }
  }, [itemGroups])

  const fetchItemGroups = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent === true
    if (!silent) setLoading(true)
    if (!silent) setError(null)
    try {
      const res = await fetch("/api/item-groups")
      if (!res.ok) throw new Error(tr("فشل في تحميل المجموعات"))
      const data: ItemGroup[] = await res.json()
      setItemGroups(data)
      return data
    } catch (err: any) {
      if (!silent) setError(err.message || tr("حدث خطأ"))
      return []
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchItemGroups()
  }, [fetchItemGroups])

  const initializeNewGroupForm = useCallback(async () => {
    setDeleteError("")
    // مجموعة محددة في الشجرة ⇐ المجموعة الجديدة فرع تحتها
    let nextForm = { ...buildEmptyForm(), parent_id: selectedTreeIdRef.current }
    try {
      const response = await fetch("/api/item-groups/generate-number")
      const data = await response.json()
      const generatedCode = formatGroupCode(String(data.number || ""))
      nextForm = { ...nextForm, group_code: generatedCode }
    } catch (error) {
      console.error(error)
    }
    setForm(nextForm)
    syncInitialFormHash(nextForm)
    setCurrentIndex(0)
    setIsNewMode(true)
    setValidationError("")
    setShowDeleteConfirm(false)
    return nextForm
  }, [syncInitialFormHash])

  const openNewGroupDialog = useCallback(async () => {
    await initializeNewGroupForm()
    setDialogOpen(true)
  }, [initializeNewGroupForm])

  const openEditGroupDialog = useCallback((group: ItemGroup, index: number) => {
    setDeleteError("")
    const nextForm = {
      id: group.id,
      group_code: group.group_code,
      group_name: group.group_name,
      description: group.description || "",
      default_printer: group.default_printer || "",
      parent_id: group.parent_id ?? null,
      status: normalizeGroupStatus(group.status === "متوقف" ? "نشط" : group.status || "نشط"),
    }
    setForm(nextForm)
    syncInitialFormHash(nextForm)
    setCurrentIndex(index)
    setIsNewMode(false)
    setDialogOpen(true)
  }, [syncInitialFormHash])

  const handleGroupCodeBlur = useCallback(async (group_code: string) => {
    const normalized = formatGroupCode(group_code)
    setForm((prev) => ({ ...prev, group_code: normalized }))

    if (!normalized) return

    try {
      const response = await fetch(`/api/item-groups?code=${encodeURIComponent(normalized)}`)
      if (!response.ok) return

      const existingGroup = await response.json()
      if (!existingGroup?.id) return

      const targetIndex = itemGroups.findIndex((group) => group.id === existingGroup.id)
      setForm({
        id: existingGroup.id,
        group_code: existingGroup.group_code,
        group_name: existingGroup.group_name,
        description: existingGroup.description || "",
        default_printer: existingGroup.default_printer || "",
        parent_id: existingGroup.parent_id ?? null,
        status: existingGroup.status === "غير نشط" ? "غير نشط" : "نشط",
      })
      setCurrentIndex(targetIndex >= 0 ? targetIndex : 0)
      setIsNewMode(false)
      setDeleteError("")
    } catch (error) {
      console.error(error)
    }
  }, [itemGroups])

  const normalizedGroupCode = useMemo(() => formatGroupCode(form.group_code), [form.group_code])

  const hasDuplicateCode = useMemo(() => {
    return itemGroups.some((group) => group.id !== form.id && group.group_code.trim().toLowerCase() === normalizedGroupCode.trim().toLowerCase() && normalizedGroupCode.trim() !== "")
  }, [form.id, itemGroups, normalizedGroupCode])

  const normalizedGroupName = useMemo(() => form.group_name.trim().toLowerCase(), [form.group_name])

  const hasDuplicateName = useMemo(() => {
    return (
      normalizedGroupName.length > 0 &&
      itemGroups.some((group) => group.id !== form.id && group.group_name.trim().toLowerCase() === normalizedGroupName)
    )
  }, [form.id, itemGroups, normalizedGroupName])

  const canSaveForm = !!form.group_name.trim() && !!normalizedGroupCode && !hasDuplicateCode && !hasDuplicateName

  const saveGroup = useCallback(async (options?: { afterSaveAction?: "new" | "close" }) => {
    if (!canSaveForm) {
      if (hasDuplicateName) {
        setValidationError(tr("اسم المجموعة مكرر لا يمكن الاستمرار"))
      } else if (hasDuplicateCode) {
        setValidationError(tr("هذا الرقم مستخدم بالفعل. الرجاء اختيار رقم آخر."))
      } else {
        setValidationError(tr("يرجى إدخال اسم المجموعة ورقم المجموعة"))
      }
      return false
    }

    setDeleteError("")
    setValidationError("")
    setIsSaving(true)
    try {
      const payload = {
        ...form,
        group_code: normalizedGroupCode,
        group_name: form.group_name.trim(),
        description: form.description || "",
        default_printer: form.default_printer || "",
        status: form.status === "غير نشط" ? "غير نشط" : "نشط",
      }
      const method = form.id > 0 ? "PUT" : "POST"
      const response = await fetch(form.id > 0 ? `/api/item-groups/${form.id}` : "/api/item-groups", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        let errorMessage = tr("فشل في حفظ المجموعة")
        try {
          const errorPayload = await response.json()
          errorMessage = errorPayload?.error || errorPayload?.message || errorMessage
        } catch {
          errorMessage = response.statusText || errorMessage
        }
        throw new Error(errorMessage)
      }

      await fetchItemGroups({ silent: true })
      if (options?.afterSaveAction === "close") {
        setDialogOpen(false)
        return true
      }

      await initializeNewGroupForm()
      setDialogOpen(true)
    } catch (error) {
      console.error(error)
      setValidationError(error instanceof Error ? error.message : tr("فشل في حفظ المجموعة"))
    } finally {
      setIsSaving(false)
    }
  }, [canSaveForm, fetchItemGroups, form, hasDuplicateCode, hasDuplicateName, initializeNewGroupForm, normalizedGroupCode, syncInitialFormHash])

  const deleteGroup = useCallback(async () => {
    if (!form.id) return
    try {
      const response = await fetch(`/api/item-groups/${form.id}`, { method: "DELETE" })
      if (!response.ok) {
        let errorMessage = tr("فشل في حذف المجموعة")
        try {
          const errorPayload = await response.json()
          errorMessage = errorPayload?.error || errorPayload?.message || errorMessage
        } catch {
          errorMessage = response.statusText || errorMessage
        }
        throw new Error(errorMessage)
      }
      const updatedGroups = await fetchItemGroups({ silent: true })
      if (updatedGroups.length > 0) {
        const nextGroup = updatedGroups[Math.min(currentIndex, updatedGroups.length - 1)]
        const nextForm: FormData = {
          id: nextGroup.id,
          group_code: nextGroup.group_code,
          group_name: nextGroup.group_name,
          description: nextGroup.description || "",
          default_printer: nextGroup.default_printer || "",
          parent_id: nextGroup.parent_id ?? null,
          status: normalizeGroupStatus(nextGroup.status === "متوقف" ? "نشط" : nextGroup.status || "نشط"),
        }
        setForm(nextForm)
        syncInitialFormHash(nextForm)
        setCurrentIndex(Math.min(currentIndex, updatedGroups.length - 1))
        setIsNewMode(false)
      } else {
        const emptyForm = buildEmptyForm()
        setForm(emptyForm)
        syncInitialFormHash(emptyForm)
        setIsNewMode(true)
      }
      setShowDeleteConfirm(false)
      setDeleteConfirmMessage(tr("هل تريد حذف هذه المجموعة؟"))
      setDeleteError("")
    } catch (error) {
      console.error(error)
      const message = error instanceof Error ? error.message : tr("حدث خطأ أثناء الحذف")
      setDeleteConfirmMessage(message)
      setDeleteError(message)
      setShowDeleteConfirm(true)
    }
  }, [currentIndex, fetchItemGroups, form.id, syncInitialFormHash])

  const handleNavigateRecord = useCallback((record: ItemGroup) => {
    const nextForm: FormData = {
      id: record.id,
      group_code: record.group_code,
      group_name: record.group_name,
      description: record.description || "",
      default_printer: record.default_printer || "",
      parent_id: record.parent_id ?? null,
      status: normalizeGroupStatus(record.status === "متوقف" ? "نشط" : record.status || "نشط"),
    }
    setForm(nextForm)
    syncInitialFormHash(nextForm)
    const targetIndex = filteredGroups.findIndex((group) => group.id === record.id)
    setCurrentIndex(targetIndex >= 0 ? targetIndex : 0)
    setIsNewMode(false)
    setDialogOpen(true)
  }, [filteredGroups, syncInitialFormHash])

  const handleRequestNew = useCallback(() => {
    // Only prompt about unsaved changes when the editor popup is currently open.
    if (dialogOpen && hasUnsavedChanges) {
      setPendingAction("new")
      setShowUnsavedConfirm(true)
      return
    }
    void openNewGroupDialog()
  }, [dialogOpen, hasUnsavedChanges, openNewGroupDialog])

  const handleOpenChange = useCallback((open: boolean) => {
    if (!open && (showDeleteConfirm || showUnsavedConfirm)) return
    if (!open && hasUnsavedChanges) {
      setPendingAction("close")
      setShowUnsavedConfirm(true)
      return
    }

    if (!open) {
      void fetchItemGroups()
    }

    setDialogOpen(open)
  }, [fetchItemGroups, hasUnsavedChanges, showDeleteConfirm, showUnsavedConfirm])

  const handleUnsavedConfirm = useCallback(async () => {
    setShowUnsavedConfirm(false)
    if (pendingAction === "new") {
      await saveGroup({ afterSaveAction: "new" })
    } else if (pendingAction === "close") {
      const saved = await saveGroup({ afterSaveAction: "close" })
      const continuation = navigationContinuationRef.current
      navigationContinuationRef.current = null
      if (saved && continuation) continuation()
    }
    setPendingAction(null)
  }, [pendingAction, saveGroup])

  const handleDiscardUnsaved = useCallback(() => {
    setShowUnsavedConfirm(false)
    setPendingAction(null)
    if (pendingAction === "new") {
      void openNewGroupDialog()
    } else if (pendingAction === "close") {
      void fetchItemGroups()
      setDialogOpen(false)
      const continuation = navigationContinuationRef.current
      navigationContinuationRef.current = null
      continuation?.()
    }
  }, [fetchItemGroups, pendingAction, syncInitialFormHash])

  // تبديل الشاشة من القائمة/إغلاق التبويب/رجوع المتصفح/تحديث الصفحة مع تغييرات غير محفوظة ⇐ نفس نافذة
  // التحقق (حفظ/عدم حفظ/إلغاء) — كما في كاشير نقطة البيع (lib/navigation-guard.ts)
  useNavigationGuard(
    () => dialogOpen && hasUnsavedChanges,
    (continueNavigation) => {
      navigationContinuationRef.current = continueNavigation
      setPendingAction("close")
      setShowUnsavedConfirm(true)
    },
  )

  const handleCancelUnsaved = useCallback(() => {
    setShowUnsavedConfirm(false)
    setPendingAction(null)
    navigationContinuationRef.current = null
  }, [])

  const handleFormChange = useCallback((field: string, value: string | number | null) => {
    setValidationError("")
    setForm((prev) => ({ ...prev, [field]: value }))
  }, [])

  const handleDelete = useCallback(() => {
    setDeleteConfirmMessage(tr("هل تريد حذف هذه المجموعة؟"))
    setDeleteError("")
    setShowDeleteConfirm(true)
  }, [])
  const handleFreeze = useCallback((group: ItemGroup, index: number) => {
    const isFrozen = group.status === "غير نشط"
    setForm({
      id: group.id,
      group_code: group.group_code,
      group_name: group.group_name,
      description: group.description || "",
      default_printer: group.default_printer || "",
      parent_id: group.parent_id ?? null,
      status: isFrozen ? "غير نشط" : "نشط",
    })
    setCurrentIndex(index)
    setFreezeAction(isFrozen ? "unfreeze" : "freeze")
    setFreezeConfirmMessage(isFrozen ? tr("هل تريد إلغاء التجميد لهذه المجموعة؟") : tr("هل تريد تجميد هذه المجموعة؟"))
    setShowFreezeConfirm(true)
  }, [])
  const handleConfirmDelete = useCallback(() => void deleteGroup(), [deleteGroup])
  const handleCancelDelete = useCallback(() => setShowDeleteConfirm(false), [])

  const handleConfirmFreeze = useCallback(() => {
    if (!form.id || !freezeAction) return
    const targetStatus = freezeAction === "freeze" ? "غير نشط" : "نشط"
    const doUpdate = async () => {
      setIsSaving(true)
      try {
        const payload = {
          ...form,
          status: targetStatus,
          group_code: normalizedGroupCode,
          group_name: form.group_name.trim(),
          description: form.description || "",
          default_printer: form.default_printer || "",
        }
        const res = await fetch(`/api/item-groups/${form.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
        if (!res.ok) {
          let message = tr("فشل في تحديث حالة المجموعة")
          try {
            const err = await res.json()
            message = err?.error || err?.message || message
          } catch {}
          throw new Error(message)
        }

        // fetch the updated single row
        const getRes = await fetch(`/api/item-groups/${form.id}`)
        if (getRes.ok) {
          const updated = await getRes.json()
          setItemGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)))
          const nextForm: FormData = {
            id: updated.id,
            group_code: updated.group_code,
            group_name: updated.group_name,
            description: updated.description || "",
            default_printer: updated.default_printer || "",
            parent_id: updated.parent_id ?? null,
            status: updated.status === "غير نشط" ? "غير نشط" : "نشط",
          }
          setForm(nextForm)
          syncInitialFormHash(nextForm)
        }
      } catch (err) {
        console.error(err)
        setValidationError(err instanceof Error ? err.message : tr("فشل في تحديث الحالة"))
      } finally {
        setIsSaving(false)
        setShowFreezeConfirm(false)
        setFreezeAction(null)
        setFreezeConfirmMessage("")
      }
    }
    void doUpdate()
  }, [form, freezeAction])

  const handleCancelFreeze = useCallback(() => {
    setShowFreezeConfirm(false)
    setFreezeAction(null)
    setFreezeConfirmMessage("")
  }, [])

  const toggleTreeNode = (id: number) => setExpandedTreeIds((previous) => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const allParentIds = useMemo(() => itemGroups.filter((group) => itemGroups.some((child) => Number(child.parent_id) === Number(group.id))).map((group) => Number(group.id)), [itemGroups])
  const selectedTreeGroup = useMemo(() => itemGroups.find((group) => Number(group.id) === selectedTreeId) ?? null, [itemGroups, selectedTreeId])

  const renderGroupNode = (node: GroupTreeNode, depth = 0, seen = new Set<number>()): React.ReactNode => {
    if (seen.has(node.id)) return null
    const path = new Set(seen).add(node.id)
    const expanded = Boolean(treeSearch.trim()) || expandedTreeIds.has(Number(node.id))
    const selected = selectedTreeId === Number(node.id)
    const hasChildren = node.children.length > 0
    const editNode = () => {
      setSelectedTreeId(Number(node.id))
      const index = filteredGroups.findIndex((group) => Number(group.id) === Number(node.id))
      openEditGroupDialog(node, index >= 0 ? index : 0)
    }
    // زر الفأرة الأيمن ⇐ مجموعة فرعية جديدة أبوها هذه المجموعة
    const addChild = () => {
      setSelectedTreeId(Number(node.id))
      selectedTreeIdRef.current = Number(node.id)
      setExpandedTreeIds((previous) => new Set(previous).add(Number(node.id)))
      handleRequestNew()
    }
    return (
      <div key={node.id}>
        <ContextMenu>
        <ContextMenuTrigger asChild>
        <div className={`flex min-h-7 min-w-0 items-center gap-1 rounded-sm px-1 ${selected ? "bg-emerald-100 text-emerald-900 ring-1 ring-emerald-300" : "hover:bg-slate-100"}`} style={{ paddingInlineEnd: `${depth * 13}px` }}>
          <button
            type="button"
            className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[2px] border border-slate-400 bg-white text-slate-700 ${hasChildren ? "visible" : "invisible"}`}
            aria-label={expanded ? tr("طي") : tr("توسيع")}
            onClick={() => toggleTreeNode(Number(node.id))}
          >
            {expanded ? <Minus className="h-2.5 w-2.5" strokeWidth={2.5} /> : <Plus className="h-2.5 w-2.5" strokeWidth={2.5} />}
          </button>
          {hasChildren ? (expanded ? <FolderOpen className="h-4 w-4 shrink-0 text-emerald-600" /> : <Folder className="h-4 w-4 shrink-0 text-emerald-600" />) : <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />}
          <button
            type="button"
            onClick={() => setSelectedTreeId(selected ? null : Number(node.id))}
            onDoubleClick={editNode}
            className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-start text-xs"
            title={`${node.group_code} - ${node.group_name}`}
            dir={appDir()}
          >
            <span className={`min-w-0 flex-1 truncate text-start ${hasChildren ? "font-bold text-emerald-700" : "font-medium"} ${node.status !== "نشط" ? "text-slate-400 line-through" : ""}`}>{node.group_name}</span>
            <span className="shrink-0 rounded bg-slate-100 px-1 text-[10px] font-semibold text-slate-600" title={tr("عدد الأصناف مع المجموعات الفرعية")}>{node.totalProducts}</span>
            <span className="shrink-0 font-mono text-[12px] font-bold text-slate-700" dir="ltr">{node.group_code}</span>
          </button>
        </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-[14rem]">
          <ContextMenuItem onSelect={addChild}><FolderPlus className="h-4 w-4" />{tr("إضافة مجموعة فرعية تحت «{0}»", node.group_name)}</ContextMenuItem>
          <ContextMenuItem onSelect={editNode}><Edit className="h-4 w-4" />{tr("تعديل المجموعة")}</ContextMenuItem>
          {hasChildren && <ContextMenuItem onSelect={() => toggleTreeNode(Number(node.id))}>{expanded ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}{expanded ? tr("طي الفروع") : tr("توسيع الفروع")}</ContextMenuItem>}
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => handleFreeze(node, Math.max(0, filteredGroups.findIndex((group) => Number(group.id) === Number(node.id))))}><Snowflake className="h-4 w-4" />{node.status === "نشط" ? tr("تجميد") : tr("الغاء التجميد")}</ContextMenuItem>
        </ContextMenuContent>
        </ContextMenu>
        {expanded && hasChildren && (
          <div className="me-[7px] border-e border-emerald-300 pe-0.5">
            {node.children.map((child) => renderGroupNode(child, depth + 1, path))}
          </div>
        )}
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-center">
          <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-b-2 border-primary"></div>
          <p className="text-muted-foreground">{tr("جاري تحميل المجموعات...")}</p>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="text-center">
          <p className="mb-4 text-destructive">{tr("خطأ: ")}{error}</p>
          <Button onClick={() => void fetchItemGroups()} variant="outline">{tr("إعادة المحاولة")}</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="w-full space-y-6 p-6" dir={appDir()}>
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        <Card className="border-blue-200 bg-gradient-to-br from-blue-50 to-blue-100">
          <CardContent className="flex items-center justify-between p-6">
            <div>
              <p className="text-sm font-medium text-blue-700">{tr("إجمالي المجموعات")}</p>
              <p className="text-3xl font-bold text-blue-900">{statistics.totalGroups}</p>
            </div>
            <Layers className="h-10 w-10 text-blue-600" />
          </CardContent>
        </Card>
        <Card className="border-green-200 bg-gradient-to-br from-green-50 to-green-100">
          <CardContent className="flex items-center justify-between p-6">
            <div>
              <p className="text-sm font-medium text-green-700">{tr("إجمالي الأصناف")}</p>
              <p className="text-3xl font-bold text-green-900">{statistics.totalProducts}</p>
            </div>
            <Package className="h-10 w-10 text-green-600" />
          </CardContent>
        </Card>
        <Card className="border-orange-200 bg-gradient-to-br from-orange-50 to-orange-100">
          <CardContent className="flex items-center justify-between p-6">
            <div>
              <p className="text-sm font-medium text-orange-700">{tr("أكبر مجموعة")}</p>
              <p className="truncate text-lg font-bold text-orange-900">{statistics.largestGroup.group_name}</p>
              <p className="text-sm text-orange-600">{statistics.largestGroup.product_count}{tr(" صنف")}</p>
            </div>
            <BarChart3 className="h-10 w-10 text-orange-600" />
          </CardContent>
        </Card>
        <Card className="border-purple-200 bg-gradient-to-br from-purple-50 to-purple-100">
          <CardContent className="flex items-center justify-between p-6">
            <div>
              <p className="text-sm font-medium text-purple-700">{tr("متوسط الأصناف")}</p>
              <p className="text-3xl font-bold text-purple-900">{statistics.averageProducts}</p>
            </div>
            <TrendingUp className="h-10 w-10 text-purple-600" />
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2">
          <div className="text-xl font-semibold">{tr("مجموعات الأصناف")}</div>
          <div className="text-sm text-muted-foreground">{tr("إدارة مجموعات الأصناف ورموزها الأساسية")}</div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Input
              placeholder={tr("بحث برقم أو اسم المجموعة")}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="min-w-[260px]"
              disabled={loading}
            />
            <Button variant="outline" size="sm" disabled={loading} onClick={() => setSearchTerm(searchTerm)}>
              <Search className="h-4 w-4" />
              {tr("بحث")}
            </Button>
          </div>
          <Button onClick={() => void handleRequestNew()} className="whitespace-nowrap" disabled={loading}>
            <Plus className="me-2 h-4 w-4" />{tr(" إضافة مجموعة جديدة")}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row">
      <div className="min-w-0 flex-1 overflow-auto rounded-lg border border-slate-200">
        <table className="w-full">
          <thead className="bg-gray-50">
            <tr>
              <th className="p-4 text-start font-semibold">{tr("رقم المجموعة")}</th>
              <th className="p-4 text-start font-semibold">{tr("اسم المجموعة")}</th>
              <th className="p-4 text-start font-semibold">{tr("الوصف")}</th>
              <th className="p-4 text-start font-semibold">{tr("المجموعة الأب")}</th>
              <th className="p-4 text-start font-semibold">{tr("عدد الأصناف")}</th>
              <th className="p-4 text-start font-semibold">{tr("الحالة")}</th>
              <th className="p-4 text-start font-semibold">{tr("إجراءات")}</th>
            </tr>
          </thead>
          <tbody>
            {filteredGroups.map((group, index) => (
              <tr key={group.id} className="cursor-pointer border-b transition hover:bg-slate-50" onClick={() => openEditGroupDialog(group, index)}>
                <td className="p-4 font-mono">{group.group_code}</td>
                <td className="p-4 font-semibold">{group.group_name}</td>
                <td className="p-4">{group.description || "-"}</td>
                <td className="p-4">{itemGroups.find((parent) => parent.id === group.parent_id)?.group_name || "-"}</td>
                <td className="p-4 font-medium">{group.product_count || 0}</td>
                <td className="p-4">{group.status === "نشط" ? <Badge className="bg-green-100 text-green-800">{tr("نشط")}</Badge> : <Badge className="bg-red-100 text-red-800">{tr("غير نشط")}</Badge>}</td>
                <td className="p-4">
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        openEditGroupDialog(group, index)
                      }}
                    >
                      <Edit className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleFreeze(group, index)
                      }}
                      className="whitespace-nowrap"
                    >
                      {group.status === "نشط" ? tr("تجميد") : tr("الغاء التجميد")}
                    </Button>
                    {/* Delete button removed per user request */}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <aside className="flex max-h-[70dvh] min-w-0 shrink-0 flex-col overflow-hidden rounded-md border border-slate-300 bg-white shadow-sm lg:max-h-[calc(100dvh-16rem)] lg:w-[340px] xl:w-[380px]">
        <div className="border-b border-slate-200 bg-white p-2">
          <div className="mb-2 flex items-center gap-2 font-bold text-slate-800">
            <FolderTree className="h-4 w-4 text-emerald-700" />
            <span>{tr("شجرة المجموعات")}</span>
            <span className="text-xs font-normal text-slate-500">{itemGroups.length.toLocaleString("en-US")}</span>
            <div className="ms-auto flex overflow-hidden rounded-md border border-slate-200 text-[11px] font-medium">
              <button type="button" className="bg-white px-2 py-1 text-slate-600 hover:bg-slate-50" onClick={() => setExpandedTreeIds(new Set(allParentIds))}>{tr("توسيع الكل")}</button>
              <button type="button" className="border-s border-slate-200 bg-white px-2 py-1 text-slate-600 hover:bg-slate-50" onClick={() => setExpandedTreeIds(new Set())}>{tr("طي الكل")}</button>
            </div>
          </div>
          <div className="relative">
            <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={treeSearch} onChange={(event) => setTreeSearch(event.target.value)} placeholder={tr("بحث برقم أو اسم المجموعة")} className="h-9 ps-9 text-sm" />
          </div>
          {selectedTreeGroup && (
            <div className="mt-2 flex min-w-0 items-center gap-2 rounded-lg bg-emerald-50 px-2.5 py-2 text-xs text-emerald-900">
              <span className="shrink-0">{tr("المجموعة المحددة:")}</span>
              <span className="min-w-0 flex-1 truncate font-semibold">{selectedTreeGroup.group_code} - {selectedTreeGroup.group_name}</span>
              <button type="button" onClick={() => setSelectedTreeId(null)} className="shrink-0 rounded p-0.5 hover:bg-emerald-100" aria-label={tr("مسح اختيار المجموعة")}><X className="h-3.5 w-3.5" /></button>
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-1 font-sans text-[11px]" dir="ltr">
          {filteredGroupTree.length ? filteredGroupTree.map((node) => renderGroupNode(node)) : (
            <p className="px-2 py-6 text-center text-xs text-slate-500">{tr("لا توجد مجموعات مطابقة")}</p>
          )}
        </div>
        <div className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-500">
          {tr("اختر مجموعة لعرضها مع فروعها، ثم «إضافة مجموعة جديدة» لإنشاء مجموعة فرعية. نقر مزدوج للتعديل.")}
        </div>
      </aside>
      </div>

      <UnifiedProductGroups
        dialogOpen={dialogOpen}
        currentIndex={currentIndex}
        totalRecords={filteredGroups.length}
        form={form}
        isSaving={isSaving}
        loading={loading}
        showDeleteConfirm={showDeleteConfirm}
        onOpenChange={handleOpenChange}
        onNew={handleRequestNew}
        onSave={async (options) => { await saveGroup(options) }}
        onDelete={handleDelete}
        onNavigateRecord={handleNavigateRecord}
        onFormChange={handleFormChange}
        groups={itemGroups}
        onCodeBlur={handleGroupCodeBlur}
        canSave={true}
        hasDuplicateCode={hasDuplicateCode}
        hasDuplicateName={hasDuplicateName}
        deleteError={deleteError}
        deleteConfirmMessage={deleteConfirmMessage}
        validationError={validationError}
        isFirstRecord={currentIndex <= 0}
        isLastRecord={filteredGroups.length === 0 ? true : currentIndex >= filteredGroups.length - 1}
        isNewMode={isNewMode}
        onConfirmDelete={handleConfirmDelete}
        onCancelDelete={handleCancelDelete}
      />

      <ConfirmDialogYesNo
        visible={showUnsavedConfirm}
        useAppDialog
        title={tr("حفظ التغييرات")}
        message={tr("تم تعديل السجل هل تريد الحفظ؟")}
        onConfirm={handleUnsavedConfirm}
        onCancel={handleDiscardUnsaved}
        onBack={handleCancelUnsaved}
        showBack={true}
      />
      <ConfirmDialogYesNo
        visible={showFreezeConfirm}
        useAppDialog
        title={tr("تأكيد حالة المجموعة")}
        message={freezeConfirmMessage || tr("هل أنت متأكد؟")}
        onConfirm={handleConfirmFreeze}
        onCancel={handleCancelFreeze}
        isCompact={true}
      />
    </div>
  )
}
