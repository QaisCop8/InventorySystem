"use client"

import { tr, appDir } from "@/lib/i18n"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Alert, AlertDescription } from "@/components/ui/alert"
import ProgressSpinner from "@/components/ProgressSpinner/ProgressSpinner"
import { useEffect, useRef, useState } from "react"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { Layers } from "lucide-react"
import { ItemGroupTree } from "@/components/products/item-group-tree"

interface ItemGroup {
  id: number
  group_code: string
  group_name: string
  description?: string | null
  default_printer?: string | null
  hide_public?: boolean | null
  show_pos?: boolean | null
  show_restaurant?: boolean | null
  product_count?: number | null
  parent_id?: number | null
  parent_name?: string | null
  status: "نشط" | "غير نشط" | "متوقف"
}

interface UnifiedProductGroupsProps {
  dialogOpen: boolean
  currentIndex: number
  totalRecords: number
  form: {
    id: number
    group_code: string
    group_name: string
    description: string
    default_printer?: string
    hide_public?: boolean
    show_pos?: boolean
    show_restaurant?: boolean
    parent_id: number | null
    status: "نشط" | "غير نشط"
  }
  isSaving: boolean
  loading: boolean
  showDeleteConfirm: boolean
  onOpenChange: (open: boolean) => void
  onNew?: () => void
  onSave: (options?: { afterSaveAction?: "new" | "close" }) => void | Promise<void>
  onDelete?: () => void
  onNavigateRecord?: (record: ItemGroup) => void
  onFormChange: (field: string, value: string | number | boolean | null) => void
  groups: ItemGroup[]
  onConfirmDelete: () => void
  onCancelDelete: () => void
  onCodeBlur?: (group_code: string) => void
  canSave?: boolean
  hasDuplicateCode?: boolean
  hasDuplicateName?: boolean
  deleteError?: string
  deleteConfirmMessage?: string
  validationError?: string
  isFirstRecord?: boolean
  isLastRecord?: boolean
  isNewMode?: boolean
  /** نقر مزدوج في الشجرة ⇐ فتح المجموعة في النموذج (مع فحص التغييرات غير المحفوظة) */
  onOpenGroup?: (group: ItemGroup) => void
  /** زر الفأرة الأيمن في الشجرة ⇐ مجموعة فرعية جديدة تحت المجموعة */
  onAddChildGroup?: (group: ItemGroup) => void
}

export default function UnifiedProductGroups({
  dialogOpen,
  currentIndex,
  totalRecords,
  form,
  isSaving,
  loading,
  showDeleteConfirm,
  onOpenChange,
  onNew,
  onSave,
  onDelete,
  onNavigateRecord,
  onFormChange,
  groups,
  onConfirmDelete,
  onCancelDelete,
  onCodeBlur,
  canSave,
  hasDuplicateCode,
  hasDuplicateName,
  deleteError,
  deleteConfirmMessage,
  validationError,
  isFirstRecord,
  isLastRecord,
  isNewMode,
  onOpenGroup,
  onAddChildGroup,
}: UnifiedProductGroupsProps) {
  const workspaceTabActive = useWorkspaceTabActive()
  const [navLoading, setNavLoading] = useState(false)
  // تظليل في الشجرة فقط — لا يغيّر المجموعة الأب
  const [treeHighlightId, setTreeHighlightId] = useState<number | null>(null)
  // بعد «مجموعة فرعية» أو فتح مجموعة من الشجرة: التركيز على حقل الاسم عند تحميل السجل المطلوب
  const focusNameForRef = useRef<"new" | number | null>(null)
  const [focusTick, setFocusTick] = useState(0)
  useEffect(() => {
    const target = focusNameForRef.current
    if (target == null) return
    const reached = target === "new" ? form.id <= 0 : form.id === target
    if (!reached) return
    focusNameForRef.current = null
    const timer = setTimeout(() => { nameInputRef.current?.focus(); nameInputRef.current?.select() }, 150)
    return () => clearTimeout(timer)
  }, [form.id, form.group_code, form.parent_id, focusTick])
  const combinedLoading = Boolean(isSaving || loading || navLoading)
  const codeInputRef = useRef<HTMLInputElement | null>(null)
  const nameInputRef = useRef<HTMLInputElement | null>(null)
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wasDialogOpenRef = useRef(false)
  const visibleValidationMessage = validationError || ""

  const handleNavigate = async (direction: "first" | "previous" | "next" | "last") => {
    setNavLoading(true)
    try {
      const currentId = form.id > 0 ? form.id : 0
      const isNewRecord = form.id <= 0
      const effectiveDirection =
        direction === "previous" && isNewRecord
          ? "last"
          : direction === "next" && isNewRecord
            ? "first"
            : direction

      const query = new URLSearchParams()
      if (effectiveDirection === "previous" || effectiveDirection === "next") {
        query.set("currentId", String(currentId))
      }

      const response = await fetch(`/api/item-groups/navigation/${effectiveDirection}${query.toString() ? `?${query.toString()}` : ""}`)
      if (!response.ok) return

      const record = await response.json()
      if (record?.id) {
        onNavigateRecord?.({
          id: record.id,
          group_code: record.group_code,
          group_name: record.group_name,
          description: record.description || "",
          default_printer: record.default_printer || "",
          hide_public: record.hide_public === true,
          show_pos: record.show_pos !== false,
          show_restaurant: record.show_restaurant !== false,
          parent_id: record.parent_id ?? null,
          product_count: record.product_count || 0,
          status: record.status || "نشط",
        })
      }
    } catch (error) {
      console.error("Failed to navigate item group", error)
    } finally {
      setNavLoading(false)
    }
  }

  useEffect(() => {
    if (typeof window === "undefined") return

    if (!dialogOpen) {
      wasDialogOpenRef.current = false
      return
    }

    if (wasDialogOpenRef.current) return
    wasDialogOpenRef.current = true

    if (focusTimerRef.current) {
      clearTimeout(focusTimerRef.current)
      focusTimerRef.current = null
    }

    focusTimerRef.current = setTimeout(() => {
      nameInputRef.current?.focus()
      focusTimerRef.current = null
    }, 120)

    const handleKeyDown = (event: KeyboardEvent) => { if (!workspaceTabActive.current) return;
      // F3 حفظ / F9 حذف / F4 نسخ / F5 جديد: UniversalToolbar (lib/hotkeys.ts)
      if (event.key === "Escape") {
        event.preventDefault()
        if (!combinedLoading) {
          onOpenChange(false)
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => {
      if (focusTimerRef.current) {
        clearTimeout(focusTimerRef.current)
        focusTimerRef.current = null
      }
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [dialogOpen, isNewMode, onDelete, onOpenChange, onSave, combinedLoading])

  const handleDialogOpenChange = (open: boolean) => {
    if (!open && combinedLoading) return
    onOpenChange(open)
  }

  return (
    <>
      <ProgressSpinner loading={combinedLoading} />
      <Dialog open={dialogOpen} onOpenChange={handleDialogOpenChange}>
        <DialogContent
          className="flex h-[min(88dvh,720px)] w-full max-w-6xl flex-col overflow-hidden p-0"
          dir={appDir()}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <UniversalToolbar
            currentRecord={currentIndex + 1}
            totalRecords={totalRecords}
            onNew={onNew}
            onSave={onSave}
            onDelete={onDelete}
            onFirst={() => handleNavigate("first")}
            onPrevious={() => handleNavigate("previous")}
            onNext={() => handleNavigate("next")}
            onLast={() => handleNavigate("last")}
            isSaving={isSaving}
            canSave={canSave}
            canDelete={form.id > 0 && !isSaving}
            isFirstRecord={isFirstRecord}
            isLastRecord={isLastRecord}
          />

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4 pt-2 sm:px-5 lg:flex-row lg:overflow-hidden">
          <main className="flex min-w-0 flex-col lg:min-h-0 lg:flex-1">
            <DialogHeader className="shrink-0 space-y-0">
              <div className="flex flex-wrap items-center gap-2 rounded-xl px-5 py-3 border-b bg-card text-card-foreground">
                <Layers className="h-5 w-5" />
                <DialogTitle className="text-lg font-bold tracking-tight sm:text-xl">{form.id > 0 ? tr("تعديل مجموعة الأصناف") : tr("إضافة مجموعة جديدة")}</DialogTitle>
                <span className="rounded-full bg-muted px-2.5 py-0.5 font-mono text-xs font-semibold ring-1 ring-border" dir="ltr">{form.group_code || "—"}</span>
                {form.id > 0 && form.group_name && <span className="truncate text-sm font-semibold text-muted-foreground">{form.group_name}</span>}
                {form.status !== "نشط" && <span className="rounded-full bg-amber-400/90 px-2 py-0.5 text-xs font-bold text-amber-950">{tr("مجمّد")}</span>}
              </div>
            </DialogHeader>

            <div className="customer-definition-form space-y-4 px-1 py-4 sm:px-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {visibleValidationMessage && (
                <Alert variant="destructive" className="border-red-200 bg-red-50 text-red-700" role="alert">
                  <AlertDescription>{visibleValidationMessage}</AlertDescription>
                </Alert>
              )}

              <div className="grid items-end gap-4 border-b pb-4 md:grid-cols-2">
                <div>
                  <Label htmlFor="group-code" className="mb-2 block text-sm font-medium">{tr("رقم المجموعة")}</Label>
                  <Input
                    id="group-code"
                    value={form.group_code}
                    onChange={(e) => onFormChange("group_code", e.target.value)}
                    onBlur={() => {
                      if (focusTimerRef.current) {
                        clearTimeout(focusTimerRef.current)
                        focusTimerRef.current = null
                      }
                      onCodeBlur?.(form.group_code)
                    }}
                    ref={codeInputRef}
                    maxLength={10}
                    dir="ltr"
                    className="text-start font-mono text-lg font-semibold tracking-widest"
                  />
                </div>
                <div>
                  <Label className="mb-2 block text-sm font-medium">{tr("المجموعة الأب")}</Label>
                  <Select
                    value={form.parent_id ? String(form.parent_id) : "none"}
                    onValueChange={(value) => onFormChange("parent_id", value === "none" ? null : Number(value))}
                  >
                    <SelectTrigger><SelectValue placeholder={tr("بدون مجموعة أب")} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{tr("بدون مجموعة أب")}</SelectItem>
                      {groups.filter((group) => group.id !== form.id).map((group) => (
                        <SelectItem key={group.id} value={String(group.id)}>{group.group_code} - {group.group_name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <Label htmlFor="group-name" className="mb-2 block text-sm font-medium">{tr("اسم المجموعة")}</Label>
                  <Input id="group-name" ref={nameInputRef} value={form.group_name} onChange={(e) => onFormChange("group_name", e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="group-description" className="mb-2 block text-sm font-medium">{tr("الوصف")}</Label>
                  <Input id="group-description" value={form.description} onChange={(e) => onFormChange("description", e.target.value)} />
                </div>
                <div className="md:col-span-2">
                  <Label htmlFor="group-printer" className="mb-2 block text-sm font-medium">{tr("الطابعة")}</Label>
                  <Input
                    id="group-printer"
                    dir="ltr"
                    value={form.default_printer || ""}
                    onChange={(e) => onFormChange("default_printer", e.target.value)}
                    placeholder={tr("اسم الطابعة في Windows — تُطبع عليها أصناف المجموعة في نقطة البيع")}
                    maxLength={150}
                  />
                </div>
                <label htmlFor="group-show-pos" className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-3">
                  <span>
                    <span className="block text-sm font-medium">{tr("اظهار في نقاط البيع")}</span>
                    <span className="block text-xs text-muted-foreground">{tr("عند الإيقاف لا تظهر المجموعة وفروعها وأصنافها في الكاشير ولا في بحثه وباركوده")}</span>
                  </span>
                  <Switch id="group-show-pos" checked={form.show_pos !== false} onCheckedChange={(value) => onFormChange("show_pos", value)} />
                </label>
                <label htmlFor="group-show-restaurant" className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-3">
                  <span>
                    <span className="block text-sm font-medium">{tr("اظهار في المطعم")}</span>
                    <span className="block text-xs text-muted-foreground">{tr("عند الإيقاف لا تظهر المجموعة وفروعها وأصنافها في شاشة طلبات المطعم ولا في بحثها")}</span>
                  </span>
                  <Switch id="group-show-restaurant" checked={form.show_restaurant !== false} onCheckedChange={(value) => onFormChange("show_restaurant", value)} />
                </label>
                <label htmlFor="group-hide-public" className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-3 md:col-span-2">
                  <span>
                    <span className="block text-sm font-medium">{tr("عدم اظهار المجموعة للعامة")}</span>
                    <span className="block text-xs text-muted-foreground">{tr("لا تظهر المجموعة وأصنافها في الكتالوج الأونلاين للزبائن (رابط المتجر وقائمة QR المطعم) ولا تُقبل في طلباتهم. لا يؤثر على الكاشير وشاشة المطعم")}</span>
                  </span>
                  <Switch id="group-hide-public" checked={form.hide_public === true} onCheckedChange={(value) => onFormChange("hide_public", value)} />
                </label>
              </div>
              {deleteError && <p className="text-sm text-destructive">{deleteError}</p>}
            </div>
          </main>

          <ItemGroupTree
            groups={groups}
            selectedId={treeHighlightId}
            currentId={form.id > 0 ? form.id : null}
            onSelect={setTreeHighlightId}
            onSetParent={(group) => { if (Number(group.id) !== form.id) onFormChange("parent_id", Number(group.id)) }}
            onOpen={onOpenGroup ? (group) => { focusNameForRef.current = Number(group.id); setFocusTick((tick) => tick + 1); setTreeHighlightId(Number(group.id)); onOpenGroup(group) } : undefined}
            onAddChild={onAddChildGroup ? (group) => { focusNameForRef.current = "new"; setFocusTick((tick) => tick + 1); onAddChildGroup(group) } : undefined}
            hint={tr("نقر مزدوج = فتح المجموعة، زر الفأرة الأيمن = مجموعة فرعية جديدة أو تعيين كمجموعة أب.")}
            className="h-[45dvh] lg:h-auto lg:max-h-none lg:w-[300px] xl:w-[340px]"
          />
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialogYesNo
        visible={showDeleteConfirm}
        useAppDialog
        title={tr("تأكيد حذف المجموعة")}
        message={deleteConfirmMessage || tr("هل تريد حذف هذه المجموعة؟")}
        onConfirm={onConfirmDelete}
        onCancel={onCancelDelete}
      />
    </>
  )
}
