"use client"

import { tr, appDir } from "@/lib/i18n"
import { useState, useEffect, useMemo, useCallback, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Plus, Search, Download, Package, Layers, BarChart3, TrendingUp, Trash2, Edit, FolderPlus, Snowflake, FolderTree, Folder, FolderOpen, FileText, Minus, X } from "lucide-react"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { ItemGroupTree } from "@/components/products/item-group-tree"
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
  const itemGroupsRef = useRef<ItemGroup[]>([])
  itemGroupsRef.current = itemGroups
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
  const [pendingAction, setPendingAction] = useState<"new" | "close" | "open" | null>(null)
  // نقر مزدوج على مجموعة في شجرة النافذة مع تغييرات غير محفوظة ⇐ تُفتح بعد حفظ/عدم حفظ
  const pendingOpenRef = useRef<ItemGroup | null>(null)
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
  const [selectedTreeId, setSelectedTreeId] = useState<number | null>(null)
  const selectedTreeIdRef = useRef<number | null>(null)
  selectedTreeIdRef.current = selectedTreeId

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

  const saveGroup = useCallback(async (options?: { afterSaveAction?: "new" | "close" | "stay" }) => {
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
      if (options?.afterSaveAction === "stay") return true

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

  const handleOpenFromTree = useCallback((group: ItemGroup) => {
    if (group.id === form.id) return
    if (hasUnsavedChanges) {
      pendingOpenRef.current = group
      setPendingAction("open")
      setShowUnsavedConfirm(true)
      return
    }
    handleNavigateRecord(group)
  }, [form.id, hasUnsavedChanges, handleNavigateRecord])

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
    } else if (pendingAction === "open") {
      const target = pendingOpenRef.current
      pendingOpenRef.current = null
      const saved = await saveGroup({ afterSaveAction: "stay" })
      if (saved && target) handleNavigateRecord(itemGroupsRef.current.find((group) => group.id === target.id) || target)
    } else if (pendingAction === "close") {
      const saved = await saveGroup({ afterSaveAction: "close" })
      const continuation = navigationContinuationRef.current
      navigationContinuationRef.current = null
      if (saved && continuation) continuation()
    }
    setPendingAction(null)
  }, [pendingAction, saveGroup, handleNavigateRecord])

  const handleDiscardUnsaved = useCallback(() => {
    setShowUnsavedConfirm(false)
    setPendingAction(null)
    if (pendingAction === "new") {
      void openNewGroupDialog()
    } else if (pendingAction === "open") {
      const target = pendingOpenRef.current
      pendingOpenRef.current = null
      if (target) handleNavigateRecord(target)
    } else if (pendingAction === "close") {
      void fetchItemGroups()
      setDialogOpen(false)
      const continuation = navigationContinuationRef.current
      navigationContinuationRef.current = null
      continuation?.()
    }
  }, [fetchItemGroups, pendingAction, syncInitialFormHash, handleNavigateRecord])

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

  const selectedTreeGroup = useMemo(() => itemGroups.find((group) => Number(group.id) === selectedTreeId) ?? null, [itemGroups, selectedTreeId])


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
    <div className="voucher-list-page min-h-full w-full space-y-4 p-3 sm:p-5" dir={appDir()}>
      <VoucherListHero
        title={tr("مجموعات الأصناف")}
        subtitle={tr("إدارة مجموعات الأصناف ورموزها الأساسية")}
        icon={Layers}
        category={tr("الأصناف")}
        onNew={() => void handleRequestNew()}
        addLabel={selectedTreeGroup ? tr("مجموعة فرعية جديدة") : tr("إضافة مجموعة جديدة")}
      />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm shadow-sm">
        <span className="flex items-center gap-2 text-slate-500"><Layers className="h-4 w-4 text-sky-600" />{tr("إجمالي المجموعات")}<b className="text-base text-slate-900">{statistics.totalGroups}</b></span>
        <span className="flex items-center gap-2 text-slate-500"><Package className="h-4 w-4 text-emerald-600" />{tr("إجمالي الأصناف")}<b className="text-base text-slate-900">{statistics.totalProducts}</b></span>
        <span className="flex min-w-0 items-center gap-2 text-slate-500"><BarChart3 className="h-4 w-4 text-amber-600" />{tr("أكبر مجموعة")}<b className="max-w-[14rem] truncate text-slate-900">{statistics.largestGroup.product_count ? statistics.largestGroup.group_name : "—"}</b>{statistics.largestGroup.product_count ? <span className="text-xs text-slate-400">({statistics.largestGroup.product_count})</span> : null}</span>
        <span className="flex items-center gap-2 text-slate-500"><TrendingUp className="h-4 w-4 text-violet-600" />{tr("متوسط الأصناف")}<b className="text-base text-slate-900">{statistics.averageProducts}</b></span>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row-reverse lg:items-start">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2">
          <div className="relative min-w-[16rem] flex-1 sm:max-w-sm">
            <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input placeholder={tr("بحث برقم أو اسم المجموعة")} value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="h-9 ps-9 text-sm" />
          </div>
          {selectedTreeGroup && <span className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs text-emerald-800"><FolderTree className="h-3.5 w-3.5" />{selectedTreeGroup.group_name}<button type="button" onClick={() => setSelectedTreeId(null)} aria-label={tr("مسح اختيار المجموعة")} className="rounded-full p-0.5 hover:bg-emerald-100"><X className="h-3 w-3" /></button></span>}
          <span className="ms-auto text-xs text-slate-500">{tr("{0} مجموعة", filteredGroups.length)}</span>
        </div>
        <div className="max-h-[calc(100dvh-19rem)] min-h-64 overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 text-xs text-slate-600">
            <tr className="border-b border-slate-200">
              <th className="px-3 py-2.5 text-start font-semibold">{tr("رقم المجموعة")}</th>
              <th className="px-3 py-2.5 text-start font-semibold">{tr("اسم المجموعة")}</th>
              <th className="px-3 py-2.5 text-start font-semibold">{tr("المجموعة الأب")}</th>
              <th className="px-3 py-2.5 text-start font-semibold">{tr("الوصف")}</th>
              <th className="px-3 py-2.5 text-center font-semibold">{tr("عدد الأصناف")}</th>
              <th className="px-3 py-2.5 text-center font-semibold">{tr("الحالة")}</th>
              <th className="w-24 px-3 py-2.5 text-center font-semibold">{tr("إجراءات")}</th>
            </tr>
          </thead>
          <tbody>
            {filteredGroups.length === 0 && <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-500">{tr("لا توجد مجموعات مطابقة")}</td></tr>}
            {filteredGroups.map((group, index) => (
              <tr key={group.id} className={`cursor-pointer border-b border-slate-100 transition hover:bg-sky-50/60 ${selectedTreeId === Number(group.id) ? "bg-emerald-50/70" : ""}`} onClick={() => openEditGroupDialog(group, index)}>
                <td className="px-3 py-2 font-mono text-[13px] text-slate-700" dir="ltr">{group.group_code}</td>
                <td className="px-3 py-2 font-semibold text-slate-900">{group.group_name}</td>
                <td className="px-3 py-2 text-slate-600">{itemGroups.find((parent) => parent.id === group.parent_id)?.group_name || <span className="text-slate-300">—</span>}</td>
                <td className="max-w-[16rem] truncate px-3 py-2 text-slate-500">{group.description || <span className="text-slate-300">—</span>}</td>
                <td className="px-3 py-2 text-center tabular-nums">{group.product_count ? <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">{group.product_count}</span> : <span className="text-slate-300">0</span>}</td>
                <td className="px-3 py-2 text-center">{group.status === "نشط" ? <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />{tr("نشط")}</span> : <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500"><span className="h-1.5 w-1.5 rounded-full bg-slate-400" />{tr("مجمّد")}</span>}</td>
                <td className="px-3 py-2">
                  <div className="flex justify-center gap-1">
                    <button type="button" title={tr("تعديل")} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-sky-700" onClick={(e) => { e.stopPropagation(); openEditGroupDialog(group, index) }}><Edit className="h-4 w-4" /></button>
                    <button type="button" title={group.status === "نشط" ? tr("تجميد") : tr("الغاء التجميد")} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-amber-700" onClick={(e) => { e.stopPropagation(); handleFreeze(group, index) }}><Snowflake className="h-4 w-4" /></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>

      <ItemGroupTree
        groups={itemGroups}
        selectedId={selectedTreeId}
        onSelect={setSelectedTreeId}
        onOpen={(group) => { setSelectedTreeId(Number(group.id)); const index = filteredGroups.findIndex((row) => Number(row.id) === Number(group.id)); openEditGroupDialog(group, index >= 0 ? index : 0) }}
        onAddChild={(group) => { setSelectedTreeId(Number(group.id)); selectedTreeIdRef.current = Number(group.id); handleRequestNew() }}
        onToggleFreeze={(group) => handleFreeze(group, Math.max(0, filteredGroups.findIndex((row) => Number(row.id) === Number(group.id))))}
        hint={tr("اختر مجموعة لعرضها مع فروعها. زر الفأرة الأيمن لإضافة مجموعة فرعية، ونقر مزدوج للتعديل.")}
        className="max-h-[70dvh] lg:max-h-[calc(100dvh-14rem)] lg:w-[320px] xl:w-[360px]"
      />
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
        onOpenGroup={handleOpenFromTree}
        onAddChildGroup={(group) => { setSelectedTreeId(Number(group.id)); selectedTreeIdRef.current = Number(group.id); handleRequestNew() }}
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
