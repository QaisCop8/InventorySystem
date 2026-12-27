"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import { Card, CardContent } from "@/components/ui/card"
import { useWorkspace } from "@/contexts/workspace-context"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import Messages from "@/components/common/Messages"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { useNavigationGuard } from "@/lib/navigation-guard"
import PrimeDropdown from "@/components/common/FocusDropdown"

export interface SalesmanRecord {
  id?: number
  code: string
  name: string
  other_name?: string
  job_title?: string
  classification?: string
  region?: string
  address?: string
  mobile?: string
  email?: string
  parent_account_id?: number | null
  parent_account_code?: string
  parent_account_name?: string
  /** حساب المندوب نفسه: «الى حساب» في سند صرف العمولة */
  account_id?: number | null
  account_code?: string
  account_name?: string
  is_supervisor: boolean
  supervisor_id: number | null
  employee_id?: number | null
  /** المستخدم المرتبط (البيع المتجول: عند دخوله تُعبّأ فواتيره بمندوبه ومستودع وصندوق سيارته) */
  user_id?: string | null
  sales_commission_percent: number | string
  collection_commission_percent: number | string
  portal_active: boolean
  login_code?: string
  portal_password?: string
  notes?: string
  is_active: boolean
}

interface UnifiedSalesmenProps {
  open: boolean
  form: SalesmanRecord
  rows: SalesmanRecord[]
  saving: boolean
  messagesRef: React.RefObject<any>
  onOpenChange: (open: boolean) => void
  onFormChange: (form: SalesmanRecord) => void
  onCodeBlur: () => void
  onNew: () => void
  /** keepOpen: حفظ من نافذة «تم تعديل البيانات» ثم متابعة التنقل — يعيد true عند النجاح */
  onSave: (keepOpen?: boolean) => Promise<boolean | void> | void
  onDelete: () => void
  onNavigate: (index: number) => void
  /** يزداد مع كل تحميل سجل (فتح/تنقل/جديد) ليُعاد ضبط مرجع التغييرات غير المحفوظة */
  loadKey: number
}

// مقارنة التغييرات: null/""/undefined متساوية والأرقام كنص، ورمز/اسم الحساب الأب مشتقان من رقمه
const DERIVED_KEYS = new Set(["parent_account_code", "parent_account_name", "account_code", "account_name"])
const dirtyKey = (record: SalesmanRecord) => JSON.stringify(Object.entries(record)
  .filter(([key, value]) => !DERIVED_KEYS.has(key) && value != null && value !== "")
  .map(([key, value]) => [key, String(value)])
  .sort(([a], [b]) => a.localeCompare(b)))

export default function UnifiedSalesmen({ open, form, rows, saving, messagesRef, onOpenChange, onFormChange, onCodeBlur, onNew, onSave, onDelete, onNavigate, loadKey }: UnifiedSalesmenProps) {
  const workspaceTabActive = useWorkspaceTabActive()
  const { fullscreenEnabled } = useWorkspace()
  const index = rows.findIndex((row) => row.id === form.id)
  const nameRef = useRef<HTMLInputElement>(null)
  const initialHashRef = useRef("")
  const initialNameRef = useRef("")
  const [pendingAction, setPendingAction] = useState<null | (() => void)>(null)
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  // الموظف المرتبط بالمندوب: راتبه يُحمَّل على سيارته في تقرير ربح/خسارة البيع المتجول
  const [employees, setEmployees] = useState<{ label: string; value: number }[]>([])
  const [users, setUsers] = useState<{ label: string; value: string }[]>([])
  useEffect(() => {
    if (!open) return
    let alive = true
    fetch("/api/salesmen?employees=1", { cache: "no-store" }).then((r) => r.ok ? r.json() : { data: [] }).then((body) => {
      if (alive) setEmployees((body?.data || []).map((row: any) => ({ label: `${row.code} — ${row.name}`, value: Number(row.id) })))
    }).catch(() => undefined)
    fetch("/api/salesmen?users=1", { cache: "no-store" }).then((r) => r.ok ? r.json() : { data: [] }).then((body) => {
      if (alive) setUsers((body?.data || []).map((row: any) => ({ label: row.username && row.username !== row.name ? `${row.name} (${row.username})` : String(row.name), value: String(row.id) })))
    }).catch(() => undefined)
    return () => { alive = false }
  }, [open])
  const set = (key: keyof SalesmanRecord, value: any) => onFormChange({ ...form, [key]: value })
  const field = (label: string, key: keyof SalesmanRecord, type = "text", span = "") => <label className={`space-y-2 text-sm ${span}`}><span className="font-semibold">{label}</span><Input ref={key === "name" ? nameRef : undefined} className="h-10 shadow-none" type={type} maxLength={key === "code" ? 10 : undefined} value={(form[key] as string | number) ?? ""} onChange={(event) => set(key, key === "code" ? event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) : event.target.value)} onBlur={key === "code" ? onCodeBlur : key === "name" && !form.other_name?.trim() && form.name.trim() && form.name !== initialNameRef.current ? () => set("other_name", form.name) : undefined} /></label>
  const formHash = dirtyKey(form)
  // نقطة المقارنة تتجدد مع كل تحميل سجل (loadKey) — لا مع form.id فقط، وإلا بقي «جديد» بعد «جديد» متسخاً دائماً
  useEffect(() => { if (!open) return; initialHashRef.current = dirtyKey(form); initialNameRef.current = form.name; window.requestAnimationFrame(() => nameRef.current?.focus()) }, [open, loadKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const isDirty = () => Boolean(open && formHash !== initialHashRef.current)
  const guarded = (action: () => void) => isDirty() ? setPendingAction(() => action) : action()

  // تبديل الشاشة من القائمة/إغلاق التبويب/رجوع المتصفح/تحديث الصفحة مع تغييرات غير محفوظة ⇐ نفس نافذة
  // التحقق من التغييرات — كما في كاشير نقطة البيع (lib/navigation-guard.ts)
  useNavigationGuard(
    isDirty,
    (continueNavigation) => guarded(continueNavigation),
  )
  // F3 حفظ / F9 حذف وبقية الاختصارات الموحّدة: UniversalToolbar (lib/hotkeys.ts)
  const enterAsTab = (event: React.KeyboardEvent) => { if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || (event.target as HTMLElement).tagName === "TEXTAREA") return; event.preventDefault(); const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled])')).filter(control => control.tabIndex !== -1); controls[controls.indexOf(event.target as HTMLElement) + 1]?.focus() }

  return <Dialog open={open} onOpenChange={(next) => next ? onOpenChange(true) : guarded(() => onOpenChange(false))}>
    <DialogContent inline={fullscreenEnabled && open} className="flex max-h-[94vh] w-[98vw] max-w-6xl flex-col overflow-hidden p-0" dir={appDir()}>
      <UniversalToolbar currentRecord={index >= 0 ? index + 1 : 0} totalRecords={rows.length} onNew={() => guarded(onNew)} onSave={() => void onSave()} onDelete={form.id ? () => setDeleteConfirm(true) : undefined} onFirst={() => guarded(() => onNavigate(0))} onPrevious={() => guarded(() => onNavigate(index < 0 ? rows.length - 1 : Math.max(0, index - 1)))} onNext={() => { if (index >= 0) guarded(() => onNavigate(Math.min(rows.length - 1, index + 1))) }} onLast={() => guarded(() => onNavigate(rows.length - 1))} isSaving={saving} canSave canDelete={!!form.id} isFirstRecord={rows.length === 0 || index === 0} isLastRecord={rows.length === 0 || index < 0 || index === rows.length - 1} />
      <div className="min-h-0 flex-1 overflow-y-auto bg-muted/50 p-4" onKeyDown={enterAsTab}><Messages innerRef={messagesRef} /><DialogHeader className="mb-3 px-1"><DialogTitle className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-start text-xl font-bold"><span>{tr("المندوبين ")}{!form.id && tr("(إضافة)")}</span>{form.code && <span className="text-lg tabular-nums text-primary" dir="ltr">{form.code}</span>}{!!form.id && form.name && <span className="min-w-0 truncate text-[15px] font-semibold">{form.name}</span>}</DialogTitle></DialogHeader><Card className="py-0 shadow-none"><CardContent className="space-y-5 p-5"><div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{field(tr("رقم المندوب *"), "code")}{field(tr("اسم المندوب *"), "name")}{field(tr("الاسم بالإنجليزي"), "other_name")}{field(tr("الوظيفة"), "job_title")}{field(tr("التصنيف"), "classification")}{field(tr("المنطقة"), "region")}{field(tr("الجوال"), "mobile")}{field(tr("البريد الإلكتروني"), "email")}{field(tr("عمولة المبيعات %"), "sales_commission_percent", "number")}{field(tr("عمولة التحصيل %"), "collection_commission_percent", "number")}<label className="space-y-2 text-sm"><span className="font-semibold">{tr("حساب الأب (الحساب الرئيسي)")}</span><AutoCompleteAccount label="" leafOnly={false} value={form.parent_account_code || ""} placeholder={tr("حساب أب المندوبين")} showCostCenterButton={false} requiredTypeValues={[1]} onValueChange={(value) => { if (!value) onFormChange({ ...form, parent_account_id: null, parent_account_code: "", parent_account_name: "" }) }} onAccountSelect={(account) => onFormChange({ ...form, parent_account_id: account?.id ?? null, parent_account_code: account?.code || "", parent_account_name: account?.name || "" })} /></label><label className="space-y-2 text-sm"><span className="font-semibold">{tr("حساب المندوب (لصرف العمولات)")}</span><AutoCompleteAccount label="" value={form.account_code || ""} placeholder={tr("ابحث عن حساب المندوب")} showCostCenterButton={false} onValueChange={(value) => { if (!value) onFormChange({ ...form, account_id: null, account_code: "", account_name: "" }) }} onAccountSelect={(account) => onFormChange({ ...form, account_id: account?.id ?? null, account_code: account?.code || "", account_name: account?.name || "" })} /></label><label className="file-filters fa-field space-y-2 text-sm"><span className="font-semibold">{tr("الموظف المرتبط (للراتب)")}</span><PrimeDropdown value={form.employee_id ?? null} options={[{ label: tr("بلا"), value: null }, ...employees]} optionLabel="label" optionValue="value" filter className="invoice-currency-dropdown w-full" panelClassName="invoice-currency-dropdown-panel" appendTo={() => document.body} onChange={(e: any) => set("employee_id", e.value ?? null)} /></label><label className="file-filters fa-field space-y-2 text-sm"><span className="font-semibold">{tr("المستخدم المرتبط (البيع المتجول)")}</span><PrimeDropdown value={form.user_id ?? null} options={[{ label: tr("بلا"), value: null }, ...users]} optionLabel="label" optionValue="value" filter className="invoice-currency-dropdown w-full" panelClassName="invoice-currency-dropdown-panel" appendTo={() => document.body} onChange={(e: any) => set("user_id", e.value ?? null)} /></label></div><div className="grid gap-4 md:grid-cols-2">{field(tr("العنوان"), "address")}<label className="space-y-2 text-sm"><span className="font-semibold">{tr("ملاحظات")}</span><textarea className="min-h-24 w-full rounded-xl border p-3" value={form.notes || ""} onChange={(event) => set("notes", event.target.value)} /></label></div></CardContent></Card></div>
      <ConfirmDialogYesNo useAppDialog visible={!!pendingAction} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
        onConfirm={() => { const action = pendingAction; setPendingAction(null); void (async () => { if (await onSave(true)) action?.() })() }}
        onCancel={() => { const action = pendingAction; setPendingAction(null); action?.() }} onBack={() => setPendingAction(null)} onDismiss={() => setPendingAction(null)} />
      <ConfirmDialogYesNo useAppDialog onDismiss={() => setDeleteConfirm(false)} visible={deleteConfirm} message={tr("هل أنت متأكد من حذف المندوب؟")} onConfirm={() => { setDeleteConfirm(false); onDelete() }} onCancel={() => setDeleteConfirm(false)} />
    </DialogContent>
  </Dialog>
}
