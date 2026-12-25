"use client"
import { tr, appDir } from "@/lib/i18n"
import { amountFractionOptions } from "@/lib/decimals"
import { confirmYesNo, showAlert } from "@/components/ui/confirm-host"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogHeader, DialogTitle, PreventDialogOutsideClose } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import DataGridView from "@/components/common/DataGridView"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { useWorkspace } from "@/contexts/workspace-context"
import Messages from "@/components/common/Messages"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Calculator, ImageIcon, Lock, Pencil, Plus, Printer, RefreshCw, Search, Trash2, Unlock, Upload, Users, type LucideIcon } from "lucide-react"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { useNavigationGuard } from "@/lib/navigation-guard"

export type Option = { value: string | number; label: string }
export type Field = { key: string; label: string; type?: "text" | "number" | "checkbox" | "select" | "date" | "textarea" | "account" | "password"; options?: Option[]; required?: boolean; span?: string; dir?: "ltr" | "rtl" }
export type Column = { key: string; label: string; width?: number | string; type?: "number" | "boolean"; format?: (value: any, row: any) => any; render?: (row: any) => React.ReactNode }
export const inputClass = "h-10 rounded-xl border-slate-200 bg-white shadow-sm focus-visible:ring-blue-500"
export const selectClass = "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
export const money = (v: any) => Number(v || 0).toLocaleString("ar-EG-u-nu-latn", amountFractionOptions())
export const englishMoney = (v: any) => Number(v || 0).toLocaleString("en-US", amountFractionOptions())

// رأس موحّد مثل صفحة العملاء (VoucherListHero الأخضر بنص أبيض) + أزرار اختيارية (إضافة F5 / أزرار إضافية)
export function HrPage({ title, subtitle = "نظام ادارة الموظفين", children, report = false, loading = false, icon = Users, category = "الموظفين والرواتب", onNew, addLabel, actions }: { title: string; subtitle?: string; children: React.ReactNode; report?: boolean; loading?: boolean; icon?: LucideIcon; category?: string; onNew?: () => void; addLabel?: React.ReactNode; actions?: React.ReactNode }) {
  if (report) return <PreventDialogOutsideClose><ReportPage loading={loading}><ReportHeader title={title} description={subtitle} category={tr("تقارير الموظفين والرواتب")} />{children}</ReportPage></PreventDialogOutsideClose>
  return <PreventDialogOutsideClose><div className="voucher-list-page min-h-full w-full space-y-4 p-3 sm:p-5" dir={appDir()}><VoucherListHero title={title} subtitle={subtitle || undefined} icon={icon} category={tr(category)} onNew={onNew} addLabel={addLabel} actions={actions} />{children}</div></PreventDialogOutsideClose>
}
export function ListActions({ onNew, onEdit, onRefresh, onPrint }: { onNew?: () => void; onEdit?: () => void; onRefresh?: () => void; onPrint?: () => void }) {
  return <Card className="border-slate-200 shadow-sm"><CardContent className="flex flex-wrap gap-2 p-3">{onNew && <Button onClick={onNew} className="rounded-xl"><Plus className="me-2 h-4 w-4" />{tr("جديد")}</Button>}{onEdit && <Button variant="outline" onClick={onEdit} className="rounded-xl"><Pencil className="me-2 h-4 w-4" />{tr("تعديل")}</Button>}{onRefresh && <Button variant="outline" onClick={onRefresh} className="rounded-xl"><RefreshCw className="me-2 h-4 w-4" />{tr("تحديث")}</Button>}{onPrint && <Button variant="outline" onClick={onPrint} className="rounded-xl"><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>}</CardContent></Card>
}
export function FilterBar({ search, onSearch, status, onStatus, count }: { search: string; onSearch: (v: string) => void; status?: string; onStatus?: (v: string) => void; count: number }) {
  return <Card className="border-slate-200 shadow-sm"><CardContent className="flex flex-wrap items-end gap-3 p-4"><div className="min-w-64 flex-1"><Label className="mb-2 block text-slate-600">{tr("بحث")}</Label><div className="relative"><Search className="absolute start-3 top-3 h-4 w-4 text-slate-400" /><Input className={`${inputClass} ps-9`} value={search} onChange={e => onSearch(e.target.value)} placeholder={tr("اكتب للبحث في السجلات...")} /></div></div>{onStatus && <div className="w-44"><Label className="mb-2 block text-slate-600">{tr("الحالة")}</Label><select className={selectClass} value={status} onChange={e => onStatus(e.target.value)}><option value="active">{tr("فعال")}</option><option value="inactive">{tr("غير فعال")}</option><option value="all">{tr("الكل")}</option></select></div>}<Badge variant="secondary" className="mb-1 rounded-lg px-3 py-2">{tr("عدد السجلات: ")}{count}</Badge></CardContent></Card>
}
export function Grid({ rows, columns, onSelect, onDoubleClick, height = "52vh", rowSelection = false }: { rows: any[]; columns: Column[]; onSelect?: (row: any) => void; onDoubleClick?: (row: any) => void; height?: string; rowSelection?: boolean }) {
  const displayRows = useMemo(() => rows.map((row, i) => { const next = { ...row, __ser: i + 1 }; columns.forEach(c => { if (c.format) next[`__${c.key}`] = c.format(row[c.key], row) }); return next }), [rows, columns])
  const scheme = useMemo(() => ({ name: "HrGrid", columns: [{ header: "#", name: "__ser", width: 50, isReadOnly: true, align: "center" }, ...columns.map(c => ({ header: c.label, name: c.format ? `__${c.key}` : c.key, width: c.width || "*", minWidth: 110, isReadOnly: true, dataType: c.type === "number" ? "Number" : c.type === "boolean" ? "Boolean" : undefined, body: c.render ? (cell: any) => c.render?.(cell.row.dataItem) : undefined }))] }), [columns])
  return <Card className="overflow-hidden border-slate-200 shadow-sm"><CardContent className="p-0"><div style={{ height }} className="min-h-72 overflow-hidden"><DataGridView scheme={scheme} dataSource={displayRows} idProperty="id" isReport={rowSelection} defaultRowHeight={40} autoRowHeights={false} wordWrap={false} dontConvertToCards containerStyle={{ height: "100%", minHeight: 0 }} style={{ height: "100%", minHeight: 0 }} onRowClick={onSelect} onRowDoubleClick={onDoubleClick} /></div></CardContent></Card>
}
function FormField({ field, value, onChange }: { field: Field; value: any; onChange: (v: any) => void }) {
  if (field.type === "checkbox") return <label className={`mt-7 flex h-10 self-end items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm ${field.span || ""}`}><span className="leading-none">{field.label}</span><Checkbox checked={!!value} onCheckedChange={onChange} /></label>
  if (field.type === "account") return <div className={field.span || ""}><AutoCompleteAccount label={`${field.label}${field.required ? " *" : ""}`} value={String(value || "")} valueMode={field.key === "salary_account" || field.key === "father_account" ? "id" : "code"} onValueChange={onChange} requiredTypeValues={[1]} leafOnly={field.key !== "father_account"} /></div>
  return <div className={field.span || ""}><Label className="mb-2 block text-slate-600">{field.label}{field.required && <span className="ms-1 text-red-500">*</span>}</Label>{field.type === "select" ? <select className={selectClass} value={value ?? ""} onChange={e => onChange(e.target.value)}><option value="">{tr("اختر...")}</option>{field.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select> : field.type === "textarea" ? <textarea className="min-h-24 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm outline-none" value={value ?? ""} onChange={e => onChange(e.target.value)} /> : <Input className={inputClass} type={field.type || "text"} dir={field.dir} autoComplete={field.type === "password" ? "new-password" : field.key === "ess_username" ? "off" : undefined} value={value ?? ""} onChange={e => onChange(e.target.value)} />}</div>
}
function EmployeeIdentity({ form, onChange, onCodeBlur, nameRef }: { form: any; onChange: (value: any) => void; onCodeBlur?: () => void; nameRef?: React.Ref<HTMLInputElement> }) {
  const readImage = (file?: File) => { if (!file) return; const reader = new FileReader(); reader.onload = () => onChange({ ...form, image_url: String(reader.result || "") }); reader.readAsDataURL(file) }
  return <div className="mb-3 grid gap-3 lg:grid-cols-2">
    <Card className="order-2 min-h-60 border-slate-200"><CardContent className="flex h-full items-center justify-center gap-3 p-4"><div className="flex h-48 w-56 items-center justify-center overflow-hidden rounded-lg border border-slate-300 bg-white shadow-inner">{form.image_url ? <img src={form.image_url} alt={tr("صورة الموظف")} className="h-full w-full object-contain" /> : <ImageIcon className="h-24 w-24 text-slate-300" />}</div><div className="flex flex-col gap-2"><label className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-sky-400 bg-white text-sky-600 hover:bg-sky-50" title={tr("تحميل صورة")}><Upload className="h-4 w-4" /><input type="file" accept="image/*" className="hidden" onChange={e => readImage(e.target.files?.[0])} /></label><Button type="button" size="icon" variant="outline" className="h-9 w-9 border-red-300 text-red-600" onClick={() => onChange({ ...form, image_url: "" })}><Trash2 className="h-4 w-4" /></Button></div></CardContent></Card>
    <Card className="order-1 border-slate-200"><CardContent className="grid gap-3 p-4"><div><Label className="mb-2 block text-slate-600">{tr("الرقم")}<span className="ms-1 text-red-500">*</span></Label><Input className={inputClass} value={form.employee_code || ""} maxLength={10} onChange={event => onChange({ ...form, employee_code: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) })} onBlur={onCodeBlur} /></div><div><Label className="mb-2 block text-slate-600">{tr("الاسم (ar)")}<span className="ms-1 text-red-500">*</span></Label><Input ref={nameRef} className={inputClass} value={form.full_name || ""} onChange={event => onChange({ ...form, full_name: event.target.value })} onBlur={() => { if (!String(form.other_name || "").trim()) onChange({ ...form, other_name: form.full_name }) }} /></div><FormField field={{ key: "other_name", label: tr("الاسم بالإنجليزي"), required: true }} value={form.other_name} onChange={value => onChange({ ...form, other_name: value })} /></CardContent></Card>
  </div>
}
function SalaryAmountInput({ value, max, onCommit }: { value: number; max?: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value ?? 0))
  useEffect(() => setDraft(String(value ?? 0)), [value])
  const commit = () => onCommit(Math.max(0, Math.min(max ?? Number.MAX_SAFE_INTEGER, Number(draft) || 0)))
  return <Input type="number" min={0} max={max} className="h-8 border-0" value={draft} onChange={event => setDraft(max == null ? event.target.value : String(Math.min(max, Math.max(0, Number(event.target.value)))))} onBlur={commit} onKeyDown={event => { event.stopPropagation(); if (event.key === "Enter") { event.preventDefault(); commit(); event.currentTarget.blur() } }} />
}
export function SalaryItemFields({ value, onChange, nameRef }: { value: any; onChange: (value: any) => void; nameRef?: React.Ref<HTMLInputElement> }) {
  const method = value.calculation_method || value.calculation_type || "fixed"
  const set = (changes: Record<string, any>) => onChange({ ...value, ...changes })
  return <div className="grid gap-4 p-5 sm:grid-cols-2">
    <div className="sm:col-span-2"><Label className="mb-2 block">{tr("الاسم (ar) *")}</Label><Input ref={nameRef} className={inputClass} autoFocus value={value.name || ""} onChange={event => set({ name: event.target.value })} /></div>
    <div className="sm:col-span-2"><Label className="mb-2 block">{tr("الاسم (en) *")}</Label><Input className={inputClass} dir="ltr" value={value.other_name || ""} onChange={event => set({ other_name: event.target.value })} /></div>
    <div><Label className="mb-2 block">{tr("نوع البند *")}</Label><select className={selectClass} value={value.item_type || "basic_salary"} onChange={event => set({ item_type: event.target.value, add_to_total_salary: event.target.value !== "deduction" })}><option value="basic_salary">{tr("الراتب الأساسي")}</option><option value="earning">{tr("إضافة على الراتب")}</option><option value="deduction">{tr("خصم من الراتب")}</option></select></div>
    <label className="mt-7 flex h-10 items-center justify-between rounded-xl border bg-slate-50 px-3"><span className="text-sm">{tr("يضاف للراتب الإجمالي")}</span><Checkbox disabled={value.item_type === "deduction"} checked={!!value.add_to_total_salary} onCheckedChange={checked => set({ add_to_total_salary: !!checked })} /></label>
    <div><Label className="mb-2 block">{tr("طريقة الاحتساب *")}</Label><select className={selectClass} value={method} onChange={event => set({ calculation_method: event.target.value, calculation_type: event.target.value, default_amount: event.target.value === "percentage" ? Math.min(100, Number(value.default_amount) || 0) : Number(value.default_amount) || 0 })}><option value="fixed">{tr("مبلغ ثابت")}</option><option value="percentage">{tr("نسبة")}</option></select></div>
    <div><Label className="mb-2 block">{tr("نوع المبلغ *")}</Label><select className={selectClass} value={value.amount_period || "monthly"} onChange={event => set({ amount_period: event.target.value })}><option value="monthly">{tr("شهري")}</option><option value="daily">{tr("يومي")}</option></select></div>
    <div><Label className="mb-2 block">{method === "percentage" ? tr("النسبة الافتراضية *") : tr("القيمة الافتراضية *")}</Label><Input className={inputClass} type="number" min={0} max={method === "percentage" ? 100 : undefined} value={value.default_amount ?? 0} onChange={event => set({ default_amount: method === "percentage" ? Math.min(100, Math.max(0, Number(event.target.value))) : Math.max(0, Number(event.target.value)) })} /></div>
    <label className="mt-7 flex h-10 items-center justify-between rounded-xl border bg-slate-50 px-3"><span className="text-sm">{tr("خاضع للضريبة")}</span><Checkbox checked={!!value.taxable} onCheckedChange={checked => set({ taxable: !!checked })} /></label>
    <div className="sm:col-span-2"><AutoCompleteAccount label={tr("الحساب المحاسبي *")} value={value.account_code || ""} valueMode="code" onValueChange={account_code => set({ account_code })} requiredTypeValues={[1]} leafOnly /></div>
  </div>
}
// الخدمة الذاتية للموظف (/ess): الرابط ورمز الشركة لإرسالهما للموظف مع اسم المستخدم وكلمة المرور
function EssAccountHint({ form, companyCode }: { form: any; companyCode: string }) {
  const link = typeof window === "undefined" ? "/ess" : `${window.location.origin}/ess${companyCode ? `?c=${encodeURIComponent(companyCode)}` : ""}`
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); window.setTimeout(() => setCopied(false), 1500) } catch { /* المتصفح منع النسخ */ } }
  return <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-sm text-slate-700">
    <p className="font-bold text-emerald-800">{tr("دخول الموظف إلى الخدمة الذاتية")}</p>
    <p>{tr("يطلب الموظف منها الإجازات والمغادرات والسلف والقروض، ويطّلع على راتبه وتقرير الدخول والخروج وتقرير إجازاته.")}</p>
    <div className="grid gap-1"><span className="text-xs font-bold text-slate-500">{tr("الرابط")}</span><div className="flex items-center gap-2"><code dir="ltr" className="min-w-0 flex-1 truncate rounded-lg border border-emerald-200 bg-white px-2 py-1.5 text-xs">{link}</code><Button type="button" size="sm" variant="outline" onClick={() => void copy()}>{copied ? tr("تم النسخ") : tr("نسخ")}</Button></div></div>
    {companyCode && <div className="grid gap-1"><span className="text-xs font-bold text-slate-500">{tr("رمز الشركة")}</span><code dir="ltr" className="w-fit rounded-lg border border-emerald-200 bg-white px-3 py-1.5 font-bold">{companyCode}</code></div>}
    <p className="text-xs text-slate-500">{form.id && form.ess_username ? tr("اترك كلمة المرور فارغة للإبقاء على الحالية. تغييرها أو إيقاف الحساب يُخرج الموظف من كل أجهزته.") : tr("كلمة المرور 6 أحرف على الأقل. اترك اسم المستخدم فارغاً إن لم يكن للموظف دخول.")}</p>
  </div>
}

function EmployeeTabExtra({ tab, form, lookups, onChange, onSalaryItemCreated, onTaxExemptionCreated }: { tab: string; form: any; lookups: any; onChange: (value: any) => void; onSalaryItemCreated?: (item: any) => void; onTaxExemptionCreated?: (item: any) => void }) {
  const [salaryItemOpen, setSalaryItemOpen] = useState(false)
  const [salaryItemSaving, setSalaryItemSaving] = useState(false)
  const [salaryItemForm, setSalaryItemForm] = useState<any>({ name: "", other_name: "", item_type: "basic_salary", calculation_type: "fixed", calculation_method: "fixed", amount_period: "monthly", add_to_total_salary: true, default_amount: 0, taxable: true, account_code: "" })
  const [exemptionOpen, setExemptionOpen] = useState(false)
  const [exemptionSaving, setExemptionSaving] = useState(false)
  const [exemptionForm, setExemptionForm] = useState<any>({ name: "", other_name: "", tax_law_id: "", exemption_nature: "personal", exemption_value_type: "amount", annual_amount: 0, max_amount: 0, max_amount_type: "amount" })
  const salaryRows = Array.isArray(form.salary_items) ? form.salary_items : []
  const stopRows = Array.isArray(form.stop_transactions) ? form.stop_transactions : []
  const exemptionRows = Array.isArray(form.tax_exemptions) ? form.tax_exemptions : []
  const salaryItemsLookupKey = (lookups.items || []).map((item: any) => item.id).join("-") || "empty"
  const taxExemptionsLookupKey = (lookups.exemptions || []).map((item: any) => item.id).join("-") || "empty"
  const updateSalary = (index: number, key: string, value: any) => onChange({ ...form, salary_items: salaryRows.map((row: any, i: number) => i === index ? { ...row, [key]: value, ...(key === "amount" ? { amount_edit: String(value) } : {}) } : row) })
  const selectSalaryItem = (index: number, salaryItemId: number) => {
    const item = (lookups.items || []).find((candidate: any) => Number(candidate.id) === salaryItemId)
    const amount = Number(item?.default_amount) || 0
    onChange({
      ...form,
      salary_items: salaryRows.map((row: any, rowIndex: number) => rowIndex === index ? {
        ...row,
        salary_item_id: salaryItemId || "",
        salary_item_name: item?.name || "",
        item_type: item?.item_type || "",
        calculation_method: item?.calculation_method || item?.calculation_type || "fixed",
        calculation_type: item?.calculation_method || item?.calculation_type || "fixed",
        amount,
        amount_edit: String(amount),
      } : row),
    })
  }
  useEffect(() => {
    if (tab !== "salary" || !(lookups.items || []).length || !salaryRows.some((row: any) => !row.salary_item_id)) return
    const firstItem = lookups.items[0]
    onChange({ ...form, salary_items: salaryRows.map((row: any) => row.salary_item_id ? row : { ...row, salary_item_id: firstItem.id, salary_item_name: firstItem.name || "", item_type: firstItem.item_type || "", calculation_method: firstItem.calculation_method || firstItem.calculation_type || "fixed", calculation_type: firstItem.calculation_method || firstItem.calculation_type || "fixed", amount: Number(firstItem.default_amount) || 0, amount_edit: String(Number(firstItem.default_amount) || 0) }) })
  }, [tab, lookups.items, salaryRows, form, onChange])
  const salaryScheme = { name: "EmployeeSalaryItems", columns: [
    { header: "#", name: "ser", width: 50, isReadOnly: true },
    { header: tr("بند الراتب"), name: "salary_item_name", width: "*", minWidth: 210, isReadOnly: true, body: (cell: any) => <select className="h-8 w-full cursor-pointer border-0 bg-transparent px-2" value={cell.row.dataItem.salary_item_id || ""} onChange={e => selectSalaryItem(cell.row.index, Number(e.target.value))}><option value="">{tr("اختر...")}</option>{(lookups.items || []).map((item: any) => <option key={item.id} value={item.id}>{item.code} - {item.name}</option>)}</select> },
    { header: tr("النوع"), name: "item_type", width: 110, isReadOnly: true, body: (cell: any) => { const item = (lookups.items || []).find((x: any) => Number(x.id) === Number(cell.row.dataItem.salary_item_id)); return <span>{item?.item_type === "basic_salary" ? tr("الراتب الأساسي") : item?.item_type === "earning" ? tr("إضافة") : item?.item_type === "deduction" ? tr("خصم") : "-"}</span> } },
    { header: tr("طريقة الاحتساب"), name: "calculation_method", width: 135, isReadOnly: true, body: (cell: any) => { const item = (lookups.items || []).find((x: any) => Number(x.id) === Number(cell.row.dataItem.salary_item_id)); return <span>{(item?.calculation_method || item?.calculation_type) === "percentage" ? tr("نسبة") : tr("مبلغ ثابت")}</span> } },
    { header: tr("المبلغ"), name: "amount_edit", width: 120, isReadOnly: true, body: (cell: any) => { const item = (lookups.items || []).find((x: any) => Number(x.id) === Number(cell.row.dataItem.salary_item_id)); const percentage = (item?.calculation_method || item?.calculation_type) === "percentage"; return <SalaryAmountInput value={Number(cell.row.dataItem.amount) || 0} max={percentage ? 100 : undefined} onCommit={value => updateSalary(cell.row.index, "amount", value)} /> } },
    { header: "", name: "delete", width: 55, isReadOnly: true, body: (cell: any) => <Button size="icon" variant="ghost" onClick={() => onChange({ ...form, salary_items: salaryRows.filter((_: any, i: number) => i !== cell.row.index) })}><Trash2 className="h-4 w-4 text-red-600" /></Button> },
  ] }
  const stopScheme = { name: "EmployeeStopTransactions", columns: [
    { header: tr("إيقاف الحركات"), name: "is_stopped", width: 120, isReadOnly: true, body: (cell: any) => <div className="flex h-full items-center justify-center"><Checkbox checked={!!cell.row.dataItem.is_stopped} onCheckedChange={checked => onChange({ ...form, stop_transactions: stopRows.map((row: any, i: number) => i === cell.row.index ? { ...row, is_stopped: !!checked, stop_date: checked ? row.stop_date || new Date().toISOString().slice(0, 10) : "" } : row) })} /></div> },
    { header: tr("نوع الحركة"), name: "voucher_type_name", width: "*", minWidth: 240, isReadOnly: true },
    { header: tr("تاريخ إيقاف الحركة"), name: "stop_date", width: 160, isReadOnly: true },
  ] }
  const updateExemption = (index: number, key: string, value: any) => onChange({ ...form, tax_exemptions: exemptionRows.map((row: any, i: number) => i === index ? { ...row, [key]: value } : row) })
  const exemptionScheme = { name: "EmployeeTaxExemptions", columns: [
    { header: "#", name: "ser", width: 50, isReadOnly: true },
    { header: tr("الإعفاء الضريبي"), name: "tax_exemption_name", width: "*", minWidth: 210, isReadOnly: true, body: (cell: any) => <select className="h-8 w-full cursor-pointer border-0 bg-transparent px-2" value={cell.row.dataItem.tax_exemption_id || ""} onChange={e => { const id = Number(e.target.value); const exemption = (lookups.exemptions || []).find((item: any) => Number(item.id) === id); onChange({ ...form, tax_exemptions: exemptionRows.map((row: any, i: number) => i === cell.row.index ? { ...row, tax_exemption_id: id, amount: exemption?.annual_amount || 0 } : row) }) }}><option value="">{tr("اختر...")}</option>{(lookups.exemptions || []).map((item: any) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> },
    { header: tr("النوع"), name: "exemption_type", width: 110, isReadOnly: true, body: () => <span>{tr("سنوي")}</span> },
    { header: tr("المبلغ"), name: "amount", width: 130, isReadOnly: true, body: (cell: any) => <Input type="number" className="h-8 border-0" value={cell.row.dataItem.amount || 0} onChange={e => updateExemption(cell.row.index, "amount", Number(e.target.value))} /> },
    { header: "", name: "delete", width: 55, isReadOnly: true, body: (cell: any) => <Button size="icon" variant="ghost" onClick={() => onChange({ ...form, tax_exemptions: exemptionRows.filter((_: any, i: number) => i !== cell.row.index) })}><Trash2 className="h-4 w-4 text-red-600" /></Button> },
  ] }
  const openSalaryItem = () => { setSalaryItemForm({ name: "", other_name: "", item_type: "basic_salary", calculation_type: "fixed", calculation_method: "fixed", amount_period: "monthly", add_to_total_salary: true, default_amount: 0, taxable: true, account_code: "" }); setSalaryItemOpen(true) }
  if (tab === "tax" && !(lookups.exemptions || []).length) return null
  const saveSalaryItem = async () => { if (!salaryItemForm.name.trim() || !salaryItemForm.account_code) return void showAlert(tr("اسم بند الراتب والحساب المحاسبي مطلوبان")); setSalaryItemSaving(true); const nextNumber = Math.max(0, ...(lookups.items || []).map((item: any) => Number(String(item.code || "").match(/\d+$/)?.[0] || 0))) + 1; const response = await fetch("/api/hr/salary-items", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...salaryItemForm, code: `SI${String(nextNumber).padStart(4, "0")}`, is_active: true }) }); if (response.ok) { const item = await response.json(); const amount = Number(item.default_amount) || 0; onSalaryItemCreated?.(item); onChange({ ...form, salary_items: [...salaryRows, { ser: salaryRows.length + 1, salary_item_id: item.id, amount, amount_edit: String(amount), percentage: 0 }] }); setSalaryItemOpen(false) } else showAlert((await response.json()).error || tr("تعذر حفظ بند الراتب")); setSalaryItemSaving(false) }
  if (tab === "salary") return <div>
    <div className="mb-3 flex flex-wrap justify-end gap-2"><Button size="sm" variant="outline" onClick={() => onChange({ ...form, salary_items: [...salaryRows, { ser: salaryRows.length + 1, salary_item_id: "", amount: 0, percentage: 0 }] })}><Plus className="me-2 h-4 w-4" />{tr("إضافة سطر جديد")}</Button><Button size="sm" onClick={openSalaryItem}><Plus className="me-2 h-4 w-4" />{tr("إضافة بند راتب")}</Button></div>
    <div className="h-64 overflow-hidden rounded-lg border" dir={appDir()}><DataGridView key={`employee-salary-items-${salaryItemsLookupKey}`} scheme={salaryScheme} dataSource={salaryRows.map((row: any, i: number) => ({ ...row, ser: i + 1 }))} containerStyle={{ height: "100%" }} style={{ height: "100%" }} /></div>
    <Dialog open={salaryItemOpen} onOpenChange={setSalaryItemOpen}><DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto p-0" dir={appDir()}><DialogHeader className="border-b bg-slate-50 px-5 py-4"><DialogTitle className="text-start">{tr("بنود الراتب ")}<span className="text-red-600">{tr("(إضافة)")}</span></DialogTitle></DialogHeader><SalaryItemFields value={salaryItemForm} onChange={setSalaryItemForm} /><div className="flex justify-end gap-2 border-t p-4"><Button variant="outline" onClick={() => setSalaryItemOpen(false)}>{tr("إلغاء")}</Button><Button onClick={() => void saveSalaryItem()} disabled={salaryItemSaving}>{salaryItemSaving ? tr("جاري الحفظ...") : tr("حفظ")}</Button></div></DialogContent></Dialog>
  </div>
  const openExemption = () => { setExemptionForm({ name: "", other_name: "", tax_law_id: lookups.taxLaws?.[0]?.id || "", exemption_nature: "personal", exemption_value_type: "amount", annual_amount: 0, max_amount: 0, max_amount_type: "amount" }); setExemptionOpen(true) }
  const saveExemption = async () => { if (!exemptionForm.name.trim() || !exemptionForm.other_name.trim() || !exemptionForm.tax_law_id || !exemptionForm.exemption_nature) return void showAlert(tr("أكمل حقول الإعفاء الضريبي المطلوبة")); setExemptionSaving(true); const response = await fetch("/api/hr/tax-exemptions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...exemptionForm, is_active: true }) }); if (response.ok) { const item = await response.json(); onTaxExemptionCreated?.(item); onChange({ ...form, tax_exemptions: [...exemptionRows, { tax_exemption_id: item.id, exemption_type: "annual", amount: Number(item.annual_amount) || 0 }] }); setExemptionOpen(false) } else showAlert((await response.json()).error || tr("تعذر حفظ الإعفاء الضريبي")); setExemptionSaving(false) }
  if (tab === "tax") return <div><div className="mb-3 flex justify-end"><Button size="sm" variant="outline" onClick={openExemption}><Plus className="me-2 h-4 w-4" />{tr("إضافة إعفاء ضريبي جديد")}</Button></div><div className="h-64 overflow-hidden rounded-lg border" dir={appDir()}><DataGridView scheme={exemptionScheme} dataSource={exemptionRows.map((row: any, i: number) => ({ ...row, ser: i + 1 }))} containerStyle={{ height: "100%" }} style={{ height: "100%" }} /></div><Dialog open={exemptionOpen} onOpenChange={setExemptionOpen}><DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto p-0" dir={appDir()}><DialogHeader className="border-b bg-slate-50 px-5 py-4"><DialogTitle className="text-start">{tr("الإعفاء الضريبي ")}<span className="text-red-600">{tr("(إضافة)")}</span></DialogTitle></DialogHeader><div className="grid gap-4 p-5 sm:grid-cols-2"><div className="sm:col-span-2"><Label className="mb-2 block">{tr("الاسم (ar) *")}</Label><Input autoFocus className={inputClass} value={exemptionForm.name} onChange={e => setExemptionForm({ ...exemptionForm, name: e.target.value })} /></div><div className="sm:col-span-2"><Label className="mb-2 block">{tr("الاسم (en) *")}</Label><Input dir="ltr" className={inputClass} value={exemptionForm.other_name} onChange={e => setExemptionForm({ ...exemptionForm, other_name: e.target.value })} /></div><div className="sm:col-span-2"><Label className="mb-2 block">{tr("قانون الضريبة *")}</Label><select className={selectClass} value={exemptionForm.tax_law_id} onChange={e => setExemptionForm({ ...exemptionForm, tax_law_id: e.target.value })}><option value="">{tr("اختر...")}</option>{(lookups.taxLaws || []).map((law: any) => <option key={law.id} value={law.id}>{law.name}</option>)}</select></div><div className="sm:col-span-2"><Label className="mb-2 block">{tr("طبيعة الإعفاء *")}</Label><select className={selectClass} value={exemptionForm.exemption_nature} onChange={e => setExemptionForm({ ...exemptionForm, exemption_nature: e.target.value })}><option value="personal">{tr("شخصي")}</option><option value="transportation">{tr("مواصلات")}</option><option value="education">{tr("تعليم")}</option><option value="housing">{tr("سكن")}</option></select></div><div><Label className="mb-2 block">{tr("نوع الإعفاء *")}</Label><select className={selectClass} value={exemptionForm.exemption_value_type} onChange={e => setExemptionForm({ ...exemptionForm, exemption_value_type: e.target.value })}><option value="amount">{tr("مبلغ")}</option><option value="percentage">{tr("نسبة")}</option></select></div><div><Label className="mb-2 block">{tr("قيمة الإعفاء *")}</Label><Input type="number" className={inputClass} value={exemptionForm.annual_amount} onChange={e => setExemptionForm({ ...exemptionForm, annual_amount: Number(e.target.value) })} /></div><div><Label className="mb-2 block">{tr("الحد الأعلى للإعفاء *")}</Label><Input type="number" className={inputClass} value={exemptionForm.max_amount} onChange={e => setExemptionForm({ ...exemptionForm, max_amount: Number(e.target.value) })} /></div><div><Label className="mb-2 block">{tr("نوع الحد الأعلى *")}</Label><select className={selectClass} value={exemptionForm.max_amount_type} onChange={e => setExemptionForm({ ...exemptionForm, max_amount_type: e.target.value })}><option value="amount">{tr("مبلغ")}</option><option value="percentage">{tr("نسبة")}</option></select></div></div><div className="flex justify-end gap-2 border-t p-4"><Button variant="outline" onClick={() => setExemptionOpen(false)}>{tr("إلغاء")}</Button><Button disabled={exemptionSaving} onClick={() => void saveExemption()}>{exemptionSaving ? tr("جاري الحفظ...") : tr("حفظ")}</Button></div></DialogContent></Dialog></div>
  if (tab === "ess") return <EssAccountHint form={form} companyCode={lookups.essCompanyCode || ""} />
  if (tab === "account") { const allStopped = stopRows.length > 0 && stopRows.every((row: any) => row.is_stopped); return <div><label className="mb-3 flex h-10 items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4"><span className="text-sm font-medium">{tr("إيقاف كافة الحركات")}</span><Checkbox checked={allStopped} onCheckedChange={checked => onChange({ ...form, stop_transactions: stopRows.map((row: any) => ({ ...row, is_stopped: !!checked, stop_date: checked ? row.stop_date || new Date().toISOString().slice(0, 10) : "" })) })} /></label><div className="h-64 overflow-hidden rounded-lg border" dir={appDir()}><DataGridView scheme={stopScheme} dataSource={stopRows} containerStyle={{ height: "100%" }} style={{ height: "100%" }} /></div></div> }
  return null
}
export function RecordDialog({ open, title, rows, form, fields, tabs, lookups, saving, onOpenChange, onChange, onNavigate, onCodeBlur, onSalaryItemCreated, onTaxExemptionCreated, messagesRef, onNew, onSave, onDelete }: { open: boolean; title: string; rows: any[]; form: any; fields: Field[]; tabs?: { value: string; label: string; fields: Field[] }[]; lookups?: any; saving: boolean; onOpenChange: (v: boolean) => void; onChange: (v: any) => void; onNavigate?: (v: any) => void; onCodeBlur?: () => void; onSalaryItemCreated?: (item: any) => void; onTaxExemptionCreated?: (item: any) => void; messagesRef?: any; onNew: () => void; onSave: () => void; onDelete?: () => void }) {
  const workspaceTabActive = useWorkspaceTabActive()
  const { fullscreenEnabled } = useWorkspace()
  const index = rows.findIndex(r => r.id === form.id), nav = (i: number) => rows[i] && (onNavigate || onChange)({ ...rows[i] })
  const nameRef = useRef<HTMLInputElement>(null)
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const renderFields = (items: Field[], compact = false) => <div className={`grid gap-4 sm:grid-cols-2 ${compact ? "" : "lg:grid-cols-4"}`}>{items.map(f => <FormField key={f.key} field={f} value={form[f.key]} onChange={v => onChange({ ...form, [f.key]: v, ...(f.key === "father_account" ? { father_account_code: v } : {}) })} />)}</div>
  useEffect(() => {
    if (open && tabs) window.requestAnimationFrame(() => nameRef.current?.focus())
  }, [open, form.id, Boolean(tabs)])
  useEffect(() => {
    if (!open || !tabs) return
    const handleKeyDown = (event: KeyboardEvent) => { if (!workspaceTabActive.current) return;
      // F3 حفظ / F9 حذف وبقية الاختصارات الموحّدة: UniversalToolbar (lib/hotkeys.ts)
      if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.altKey && (event.target as HTMLElement)?.tagName !== "TEXTAREA") {
        const target = event.target as HTMLElement
        const dialog = target.closest('[role="dialog"]')
        if (!dialog) return
        event.preventDefault()
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>('input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled])')).filter(control => control.tabIndex !== -1)
        controls[controls.indexOf(target) + 1]?.focus()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [open, tabs, form.id, onSave, onDelete])
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent inline={fullscreenEnabled && open} className={`flex max-h-[96vh] w-[98vw] flex-col overflow-hidden p-0 ${tabs ? "max-w-[1500px]" : "max-w-6xl rounded-2xl"}`} dir={appDir()}><UniversalToolbar currentRecord={index >= 0 ? index + 1 : 0} totalRecords={rows.length} onNew={onNew} onSave={onSave} onDelete={onDelete ? () => setDeleteConfirm(true) : undefined} canDelete={Number(form.id) > 0} onFirst={() => nav(0)} onPrevious={() => nav(index < 0 ? rows.length - 1 : Math.max(0, index - 1))} onNext={() => { if (index >= 0) nav(Math.min(rows.length - 1, index + 1)) }} onLast={() => nav(rows.length - 1)} isSaving={saving} isNewRecord={!form.id} isFirstRecord={rows.length === 0 || index === 0} isLastRecord={rows.length === 0 || index < 0 || index === rows.length - 1} /><div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/60 p-3 text-start"><DialogHeader className="mb-3 rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 px-4 py-3 text-white shadow"><DialogTitle className="text-start text-white">{title}{!form.id && <span className="ms-2 text-sm font-normal text-emerald-50">{tr("(إضافة)")}</span>}</DialogTitle></DialogHeader>{messagesRef && <Messages innerRef={messagesRef} />}{tabs && <EmployeeIdentity form={form} onChange={onChange} onCodeBlur={onCodeBlur} nameRef={nameRef} />}<Card><CardContent className="p-3 sm:p-4">{tabs ? <Tabs defaultValue={tabs[0]?.value} dir={appDir()} className="text-start"><TabsList className="mb-3 flex h-auto w-full flex-wrap justify-start gap-1 rounded-none border-b bg-transparent p-0">{tabs.map(tab => <TabsTrigger key={tab.value} value={tab.value} className="rounded-t-lg border border-b-0 px-4 py-2 data-[state=active]:bg-white data-[state=active]:text-sky-600">{tab.label}</TabsTrigger>)}</TabsList>{tabs.map(tab => <TabsContent key={tab.value} value={tab.value} className="mt-0 min-h-56 rounded-lg border border-slate-200 bg-white p-4" dir={appDir()}><div className={["salary", "tax", "account", "ess"].includes(tab.value) ? "grid gap-4 lg:grid-cols-2" : ""}><div>{renderFields(tab.fields, ["salary", "tax", "account", "ess"].includes(tab.value))}</div><EmployeeTabExtra tab={tab.value} form={form} lookups={lookups || {}} onChange={onChange} onSalaryItemCreated={onSalaryItemCreated} onTaxExemptionCreated={onTaxExemptionCreated} /></div></TabsContent>)}</Tabs> : renderFields(fields)}</CardContent></Card></div><ConfirmDialogYesNo visible={deleteConfirm} message={tr("هل أنت متأكد من حذف الموظف؟")} onConfirm={() => { setDeleteConfirm(false); onDelete?.() }} onCancel={() => setDeleteConfirm(false)} /></DialogContent></Dialog>
}
export function DefinitionsPage({ resource, title, fields }: { resource: string; title: string; fields: Field[] }) {
  const blank = useCallback(() => Object.fromEntries(fields.map(f => [f.key, f.type === "checkbox" ? true : ""])), [fields])
  const [rows, setRows] = useState<any[]>([]), [form, setForm] = useState<any>(blank()), [selected, setSelected] = useState<any>(null), [open, setOpen] = useState(false), [saving, setSaving] = useState(false), [search, setSearch] = useState(""), [status, setStatus] = useState("active")
  const load = useCallback(async () => { const r = await fetch(`/api/hr/${resource}`); setRows(r.ok ? await r.json() : []) }, [resource]); useEffect(() => { void load() }, [load])
  const show = (r?: any) => { setForm(r ? { ...r } : blank()); setOpen(true) }
  const save = async () => { if (fields.some(f => f.required && !String(form[f.key] ?? "").trim())) return void showAlert(tr("أكمل الحقول المطلوبة")); setSaving(true); const r = await fetch(`/api/hr/${resource}`, { method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) }); if (r.ok) { await load(); setOpen(false) } else showAlert((await r.json()).error || tr("تعذر الحفظ")); setSaving(false) }
  const remove = async () => { if (!form.id || !(await confirmYesNo(tr("هل تريد حذف السجل؟")))) return; if ((await fetch(`/api/hr/${resource}?id=${form.id}`, { method: "DELETE" })).ok) { await load(); setOpen(false) } }
  const filtered = rows.filter(r => (status === "all" || !!r.is_active === (status === "active")) && Object.values(r).join(" ").toLowerCase().includes(search.toLowerCase()))
  const cols: Column[] = fields.filter(f => f.type !== "textarea").map(f => ({ key: f.key, label: f.label, type: f.type === "number" ? "number" : f.type === "checkbox" ? "boolean" : undefined, format: f.type === "select" ? v => f.options?.find(o => String(o.value) === String(v))?.label || v : undefined }))
  return <HrPage title={title}><ListActions onNew={() => show()} onEdit={() => selected && show(selected)} onRefresh={load} onPrint={() => void printReportFrom(document.activeElement as HTMLElement | null)} /><FilterBar search={search} onSearch={setSearch} status={status} onStatus={setStatus} count={filtered.length} /><Grid rows={filtered} columns={cols} onSelect={setSelected} onDoubleClick={show} /><RecordDialog open={open} title={title} rows={rows} form={form} fields={fields} saving={saving} onOpenChange={setOpen} onChange={setForm} onNew={() => setForm(blank())} onSave={save} onDelete={remove} /></HrPage>
}
const active: Field = { key: "is_active", label: tr("فعال"), type: "checkbox" }
export const EmployeeJobsPage = () => <DefinitionsPage resource="jobs" title={tr("الوظائف")} fields={[{ key: "code", label: tr("الرمز"), required: true }, { key: "name", label: tr("اسم الوظيفة"), required: true, span: "sm:col-span-2" }, active]} />
export const SalaryItemsPage = () => <DefinitionsPage resource="salary-items" title={tr("بنود الراتب")} fields={[{ key: "code", label: tr("الرمز"), required: true }, { key: "name", label: tr("اسم البند"), required: true, span: "sm:col-span-2" }, { key: "item_type", label: tr("النوع"), type: "select", required: true, options: [{ value: "earning", label: tr("إضافة") }, { value: "deduction", label: tr("خصم") }] }, { key: "calculation_type", label: tr("طريقة الاحتساب"), type: "select", required: true, options: [{ value: "fixed", label: tr("مبلغ ثابت") }, { value: "percentage", label: tr("نسبة") }] }, { key: "default_amount", label: tr("القيمة"), type: "number" }, { key: "taxable", label: tr("خاضع للضريبة"), type: "checkbox" }, active]} />
export const TaxRulesPage = () => <DefinitionsPage resource="tax-rules" title={tr("قوانين ضريبة الدخل")} fields={[{ key: "name", label: tr("اسم الشريحة"), required: true, span: "sm:col-span-2" }, { key: "from_amount", label: tr("من"), type: "number", required: true }, { key: "to_amount", label: tr("إلى"), type: "number" }, { key: "rate", label: tr("النسبة %"), type: "number", required: true }, { key: "fixed_amount", label: tr("مبلغ ثابت"), type: "number" }, active]} />
export const TaxExemptionsPage = () => <DefinitionsPage resource="tax-exemptions" title={tr("الإعفاءات الضريبية")} fields={[{ key: "name", label: tr("اسم الإعفاء"), required: true, span: "sm:col-span-2" }, { key: "annual_amount", label: tr("القيمة السنوية"), type: "number", required: true }, active]} />

export function DepartmentsPage() {
  const fields: Field[] = [{ key: "department_code", label: tr("الرمز") }, { key: "department_name", label: tr("اسم القسم"), required: true, span: "sm:col-span-2" }, { key: "manager", label: tr("مدير القسم") }, { key: "employee_count", label: tr("عدد الموظفين"), type: "number" }, active]
  const blank = () => ({ department_code: "تلقائي", department_name: "", manager: "", employee_count: 0, is_active: true })
  const [rows, setRows] = useState<any[]>([]), [form, setForm] = useState<any>(blank()), [selected, setSelected] = useState<any>(null), [open, setOpen] = useState(false), [saving, setSaving] = useState(false), [search, setSearch] = useState(""), [status, setStatus] = useState("active")
  const load = useCallback(async () => { const r = await fetch("/api/departments"); setRows(r.ok ? await r.json() : []) }, []); useEffect(() => { void load() }, [load])
  const show = (r?: any) => { setForm(r ? { ...r } : blank()); setOpen(true) }
  const save = async () => { if (!form.department_name.trim()) return void showAlert(tr("اسم القسم مطلوب")); setSaving(true); const r = await fetch("/api/departments", { method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) }); if (r.ok) { await load(); setOpen(false) } else showAlert((await r.json()).error || tr("تعذر الحفظ")); setSaving(false) }
  const filtered = rows.filter(r => (status === "all" || !!r.is_active === (status === "active")) && `${r.department_code} ${r.department_name} ${r.manager || ""}`.toLowerCase().includes(search.toLowerCase()))
  const columns: Column[] = [{ key: "department_code", label: tr("الرمز"), width: 120 }, { key: "department_name", label: tr("اسم القسم") }, { key: "manager", label: tr("المدير") }, { key: "employee_count", label: tr("عدد الموظفين"), width: 130, type: "number" }, { key: "is_active", label: tr("فعال"), width: 90, type: "boolean" }]
  return <HrPage title={tr("الأقسام")}><ListActions onNew={() => show()} onEdit={() => selected && show(selected)} onRefresh={load} onPrint={() => void printReportFrom(document.activeElement as HTMLElement | null)} /><FilterBar search={search} onSearch={setSearch} status={status} onStatus={setStatus} count={filtered.length} /><Grid rows={filtered} columns={columns} onSelect={setSelected} onDoubleClick={show} /><RecordDialog open={open} title={tr("الأقسام")} rows={rows} form={form} fields={fields} saving={saving} onOpenChange={setOpen} onChange={setForm} onNew={() => setForm(blank())} onSave={save} /></HrPage>
}

export function EmployeesPage() {
  const blank = () => ({
    employee_code: "",
    full_name: "",
    other_name: "",
    image_url: "",
    national_id: "",
    passport_no: "",
    gender: "male",
    birth_date: "",
    hire_date: new Date().toISOString().slice(0, 10),
    end_date: "",
    department_id: "",
    job_id: "",
    branch_id: "",
    tax_exemption_id: "",
    tax_law_id: "",
    salary_type: "monthly",
    basic_salary: 0,
    salary_currency: "",
    contract_type: "permanent",
    bank_name: "",
    bank_branch: "",
    bank_account: "",
    iban: "",
    salary_account: "",
    device_user_id: "", // رقم الكرت
    ess_username: "", // الخدمة الذاتية (lib/employee-self-service.ts)
    ess_password: "",
    ess_active: true,
    salary_items: [],
    tax_exemptions: [],
    is_taxed: true,
    social_status: "",
    phone: "",
    email: "",
    region: "",
    address: "",
    permanent_address: "",
    father_account: "",
    account_currency: "",
    allow_different_currency: "0",
    currency_difference: false,
    stop_transactions: [],
    status: 1,
    notes: ""
  })
  const [rows, setRows] = useState<any[]>([]), [lookups, setLookups] = useState<any>({ jobs: [], departments: [], branches: [], exemptions: [] }), [form, setForm] = useState<any>(blank()), [selected, setSelected] = useState<any>(null), [open, setOpen] = useState(false), [saving, setSaving] = useState(false), [search, setSearch] = useState(""), [status, setStatus] = useState("active")
  const messagesRef = useRef<any>(null)
  // القوائم (الإعفاءات، البنود، العملات، قوانين الضريبة...) تُحمَّل من جديد عند كل فتح لنموذج الموظف ويُبنى النموذج منها
  // مباشرة: سابقاً كانت تُحمَّل مرة واحدة مع الصفحة، فالفتح قبل اكتمال التحميل (أو بعد تعريف إعفاء جديد بشاشة أخرى)
  // كان يبني النموذج من قوائم فارغة/قديمة — شبكات وقيم افتراضية فارغة حتى الإغلاق وإعادة الفتح.
  const lookupsRef = useRef<any>(lookups)
  const lookupsLoadRef = useRef<Promise<any> | null>(null)
  const loadLookups = useCallback(() => {
    if (lookupsLoadRef.current) return lookupsLoadRef.current
    const pending = (async () => {
      const [lookupsResponse, departmentsResponse, settingsResponse] = await Promise.all([fetch("/api/hr/lookups", { cache: "no-store" }), fetch("/api/departments", { cache: "no-store" }), fetch("/api/settings/system", { cache: "no-store" })])
      const lookupData = lookupsResponse.ok ? await lookupsResponse.json() : {}
      const definitionDepartments = departmentsResponse.ok ? await departmentsResponse.json() : []
      const settingsData = settingsResponse.ok ? await settingsResponse.json() : {}
      const defaultAccountId = Number(settingsData.default_new_employee_account) || 0
      let defaultEmployeeAccountCode = ""
      if (defaultAccountId) { const accountResponse = await fetch(`/api/accounts/${defaultAccountId}`); if (accountResponse.ok) { const account = await accountResponse.json(); defaultEmployeeAccountCode = String(account.code || account.account_code || "") } }
      const next = { ...lookupData, departments: (Array.isArray(definitionDepartments) ? definitionDepartments : []).filter((department: any) => department.is_active !== false), defaultEmployeeAccountCode }
      lookupsRef.current = next
      setLookups(next)
      return next
    })().finally(() => { lookupsLoadRef.current = null })
    lookupsLoadRef.current = pending
    return pending
  }, [])
  const load = useCallback(async () => { const [employeesResponse] = await Promise.all([fetch("/api/hr/employees", { cache: "no-store" }), loadLookups()]); if (employeesResponse.ok) setRows(await employeesResponse.json()) }, [loadLookups]); useEffect(() => { void load() }, [load])
  const allDefaultExemptions = (source: any = lookupsRef.current) => (source.exemptions || []).map((item: any) => ({ tax_exemption_id: item.id, exemption_type: "annual", amount: Number(item.annual_amount) || 0 }))
  const mergeExemptions = (saved: any[] = [], source: any = lookupsRef.current) => (source.exemptions || []).map((item: any) => { const existing = saved.find(row => Number(row.tax_exemption_id) === Number(item.id)); return existing || { tax_exemption_id: item.id, exemption_type: "annual", amount: Number(item.annual_amount) || 0 } })
  const normalizeEmployee = (r: any, lookups: any = lookupsRef.current) => ({
    ...r,
    father_account: r.father_account || "",
    allow_different_currency: r.allow_different_currency ? "1" : "0",
    salary_items: (r.salary_items || []).map((row: any) => {
      const item = (lookups.items || []).find((lookup: any) => Number(lookup.id) === Number(row.salary_item_id))
      return { ...row, salary_item_name: item ? `${item.code} - ${item.name}` : "", amount_edit: String(row.amount ?? 0) }
    }),
    tax_exemptions: mergeExemptions(r.tax_exemptions || [], lookups).map((row: any) => {
      const exemption = (lookups.exemptions || []).find((lookup: any) => Number(lookup.id) === Number(row.tax_exemption_id))
      return { ...row, tax_exemption_name: exemption?.name || "" }
    }),
    stop_transactions: r.stop_transactions || [],
    ess_username: r.ess_username || "",
    ess_password: "",
    ess_active: r.ess_active !== false,
  })
  const generateEmployeeNumber = async () => { const response = await fetch("/api/hr/employee-number"); if (!response.ok) return ""; return String((await response.json()).employeeNumber || "") }
  // ── التحقق من التغييرات غير المحفوظة ──
  // التغيير يُحسب فقط بعد تفاعل المستخدم داخل النموذج (كتابة/نقر): تبويبات النموذج تعدّل بعض القيم تلقائياً عند الفتح
  // (أول بند راتب، الإعفاءات الافتراضية...) فتُمتص تلك التعديلات في نقطة المقارنة بدل إظهار "تم تعديل السجل" بلا تعديل.
  const formHash = (value: any) => JSON.stringify(value ?? null)
  const baselineRef = useRef("")
  const userTouchedRef = useRef(false)
  const formRef = useRef<any>(form)
  formRef.current = form
  const [opening, setOpening] = useState(false)
  const [unsavedOpen, setUnsavedOpen] = useState(false)
  const pendingActionRef = useRef<(() => void | Promise<void>) | null>(null)
  const resetBaseline = (value: any) => { baselineRef.current = formHash(value); userTouchedRef.current = false }
  const applyForm = (value: any) => { setForm(value); resetBaseline(value) }
  useEffect(() => { if (open && !userTouchedRef.current) baselineRef.current = formHash(form) }, [form, open])
  useEffect(() => {
    if (!open) return
    // تفاعل داخل نافذة النموذج فقط (لا نافذة التأكيد نفسها)
    // التنقل بين التبويبات ليس تعديلاً (تبويب الراتب يختار أول بند تلقائياً عند فتحه)
    const markTouched = (event: Event) => { const target = event.target as HTMLElement | null; if (target?.closest?.('[role="dialog"]') && !target.closest('[role="tab"]')) userTouchedRef.current = true }
    window.addEventListener("keydown", markTouched, true)
    window.addEventListener("pointerdown", markTouched, true)
    return () => { window.removeEventListener("keydown", markTouched, true); window.removeEventListener("pointerdown", markTouched, true) }
  }, [open])
  const isDirty = () => open && userTouchedRef.current && formHash(formRef.current) !== baselineRef.current
  const guarded = (action: () => void | Promise<void>) => { if (!isDirty()) { void action(); return } pendingActionRef.current = action; setUnsavedOpen(true) }
  useNavigationGuard(isDirty, (continueNavigation) => guarded(continueNavigation))

  const show = async (r?: any) => {
    messagesRef.current?.clear?.()
    setOpening(true)
    try {
      const current = await loadLookups().catch(() => lookupsRef.current)
      if (r) applyForm(normalizeEmployee(r, current))
      else {
        const employeeCode = await generateEmployeeNumber()
        const firstCurrency = current.currencies?.[0]?.id || ""
        applyForm({ ...blank(), employee_code: employeeCode, department_id: current.departments?.[0]?.id || "", job_id: current.jobs?.[0]?.id || "", salary_currency: firstCurrency, account_currency: firstCurrency, tax_law_id: current.taxLaws?.[0]?.id || "", father_account: current.defaultEmployeeAccountCode || "", contract_type: "permanent", tax_exemptions: allDefaultExemptions(current), stop_transactions: (current.voucherTypes || []).map((type: any) => ({ voucher_type_id: type.id, voucher_type_name: type.name, is_stopped: false, stop_date: "" })) })
      }
      setOpen(true)
    } finally {
      setOpening(false)
    }
  }
  const adjustEmployeeCode = (value: string) => { const code = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10); const match = code.match(/^([A-Z]*)(\d+)$/); if (!match) return code; return `${match[1]}${match[2].padStart(Math.max(1, 10 - match[1].length), "0")}`.slice(0, 10) }
  const handleCodeBlur = async () => { const enteredCode = String(form.employee_code || "").trim().toUpperCase(); if (!enteredCode) { const employeeCode = await generateEmployeeNumber(); setForm((current: any) => ({ ...current, employee_code: employeeCode })); return } const exactEmployee = rows.find(row => String(row.employee_code || "").trim().toUpperCase() === enteredCode); if (exactEmployee) { applyForm(normalizeEmployee(exactEmployee)); return } const code = adjustEmployeeCode(enteredCode); const adjustedEmployee = rows.find(row => String(row.employee_code || "").trim().toUpperCase() === code); if (adjustedEmployee) applyForm(normalizeEmployee(adjustedEmployee)); else setForm((current: any) => ({ ...current, employee_code: code })) }
  const showError = (detail: string) => { messagesRef.current?.clear?.(); messagesRef.current?.show?.([{ severity: "error", summary: "", detail, life: 5000 }]) }
  const validateEmployeeAssignment = () => {
    if (!form.department_id) return tr("القسم مطلوب")
    if (!form.job_id) return tr("الوظيفة مطلوبة")
    return ""
  }
  // close=false: الحفظ من نافذة "تم تعديل السجل" قبل جديد/تنقّل — يبقى النموذج مفتوحاً ويُكمل الإجراء المؤجَّل. يُرجع نجاح الحفظ.
  const save = async ({ close = true }: { close?: boolean } = {}): Promise<boolean> => {
    const form = formRef.current
    const fail = (message: string) => { showError(message); return false }
    if (!form.employee_code || !form.full_name || !form.hire_date || !form.department_id) return fail(tr("رقم الموظف والاسم وتاريخ التعيين والقسم مطلوبة"))
    if (!form.salary_currency) return fail(tr("عملة الراتب مطلوبة"))
    const salaryItems = (form.salary_items || []).filter((item: any) => item.salary_item_id)
    if (!salaryItems.length) return fail(tr("يجب إضافة بند راتب واحد على الأقل"))
    const seenSalaryItems = new Set<string>()
    const duplicateSalaryItemId = salaryItems.map((item: any) => String(item.salary_item_id)).find((id: string) => seenSalaryItems.has(id) || !seenSalaryItems.add(id))
    if (duplicateSalaryItemId) { const duplicateItem = (lookups.items || []).find((item: any) => String(item.id) === duplicateSalaryItemId); return fail(tr("البند - {0} مكرر", duplicateItem?.name || duplicateSalaryItemId)) }
    if (!form.tax_law_id) return fail(tr("قانون الضريبة مطلوب"))
    if (!form.father_account_code) return fail(tr("حساب الأب مطلوب"))
    if (!form.account_currency) return fail(tr("عملة الحساب مطلوبة"))
    setSaving(true)
    try {
      const r = await fetch("/api/hr/employees", { method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) })
      if (!r.ok) return fail((await r.json().catch(() => ({}))).error || tr("تعذر الحفظ"))
      resetBaseline(form)
      await load()
      if (close) setOpen(false)
      return true
    } finally {
      setSaving(false)
    }
  }
  const remove = async () => { if (!(Number(form.id) > 0)) return; setSaving(true); const response = await fetch(`/api/hr/employees?id=${form.id}`, { method: "DELETE" }); if (response.ok) { await load(); setOpen(false); setSelected(null) } else showError((await response.json()).error || tr("تعذر حذف الموظف")); setSaving(false) }
  const opts = (items: any[], name: string): Option[] => items.map(x => ({ value: x.id, label: x[name] }))
  const fields: Field[] = [{ key: "employee_code", label: tr("رقم الموظف"), required: true }, { key: "full_name", label: tr("اسم الموظف"), required: true, span: "sm:col-span-2" }, { key: "device_user_id", label: tr("رقم الكرت عند الجهاز"), span: "sm:col-span-2" }, { key: "national_id", label: tr("رقم الهوية") }, { key: "department_id", label: tr("القسم"), type: "select", required: true, options: opts(lookups.departments, "department_name") }, { key: "job_id", label: tr("الوظيفة"), type: "select", options: opts(lookups.jobs, "name") }, { key: "branch_id", label: tr("الفرع"), type: "select", options: opts(lookups.branches, "branch_name") }, { key: "tax_exemption_id", label: tr("الإعفاء الضريبي"), type: "select", options: opts(lookups.exemptions, "name") }, { key: "hire_date", label: tr("تاريخ التعيين"), type: "date", required: true }, { key: "birth_date", label: tr("تاريخ الميلاد"), type: "date" }, { key: "end_date", label: tr("انتهاء الخدمة"), type: "date" }, { key: "status", label: tr("الحالة"), type: "select", options: [{ value: 1, label: tr("على رأس العمل") }, { value: 2, label: tr("منتهي الخدمة") }] }, { key: "salary_type", label: tr("نوع الراتب"), type: "select", options: [{ value: "monthly", label: tr("شهري") }, { value: "daily", label: tr("يومي") }, { value: "hourly", label: tr("بالساعة") }] }, { key: "basic_salary", label: tr("الراتب الأساسي"), type: "number" }, { key: "bank_account", label: tr("الحساب البنكي") }, { key: "gender", label: tr("الجنس"), type: "select", options: [{ value: "male", label: tr("ذكر") }, { value: "female", label: tr("أنثى") }] }, { key: "phone", label: tr("الهاتف") }, { key: "email", label: tr("البريد الإلكتروني") }, { key: "address", label: tr("العنوان"), span: "sm:col-span-2" }, { key: "notes", label: tr("ملاحظات"), type: "textarea", span: "sm:col-span-2 lg:col-span-4" }]
  const findField = (key: string) => fields.find(field => field.key === key)!
  findField("job_id").required = true
  findField("department_id").required = true
  const tabs: { value: string; label: string; fields: Field[] }[] = [
    { value: "main", label: tr("الرئيسية"), fields: [{ key: "salary_account", label: tr("حساب صرف الراتب"), type: "account", required: true, span: "sm:col-span-2" }, findField("job_id"), findField("department_id"), findField("device_user_id")] },
    { value: "salary", label: tr("تفاصيل الراتب"), fields: [{ key: "salary_currency", label: tr("عملة الراتب"), type: "select", options: (lookups.currencies || []).map((currency: any) => ({ value: currency.id, label: `${currency.currency_code} / ${currency.currency_name}` })) }, findField("salary_type"), { key: "contract_type", label: tr("نوع العقد"), type: "select", options: [{ value: "permanent", label: tr("دائم") }, { value: "temporary", label: tr("مؤقت") }, { value: "part_time", label: tr("دوام جزئي") }] }, { key: "bank_name", label: tr("البنك") }, { key: "bank_branch", label: tr("فرع البنك") }, findField("bank_account"), { key: "iban", label: "IBAN" }] },
    { value: "tax", label: tr("تفاصيل الاقتطاعات الضريبية"), fields: [{ key: "is_taxed", label: tr("خاضع للضريبة"), type: "checkbox" }, { key: "tax_law_id", label: tr("قانون الضريبة"), type: "select", options: opts(lookups.taxLaws || [], "name") }, findField("gender"), { key: "social_status", label: tr("الحالة الاجتماعية"), type: "select", options: [{ value: "single", label: tr("أعزب") }, { value: "married", label: tr("متزوج") }, { value: "divorced", label: tr("مطلق") }, { value: "widowed", label: tr("أرمل") }] }] },
    { value: "account", label: tr("تفاصيل الحساب"), fields: [{ key: "father_account", label: tr("حساب الأب"), type: "account", required: true, span: "sm:col-span-2" }, { key: "account_currency", label: tr("عملة الحساب"), type: "select", options: (lookups.currencies || []).map((currency: any) => ({ value: currency.id, label: `${currency.currency_code} / ${currency.currency_name}` })) }, { key: "allow_different_currency", label: tr("السماح بحركة بعملة مختلفة"), type: "select", options: [{ value: "0", label: tr("غير مسموح") }, { value: "1", label: tr("مسموح مع تنبيه") }] }, { key: "currency_difference", label: tr("الحساب يخضع لفروقات العملة"), type: "checkbox" }] },
    { value: "address", label: tr("العنوان"), fields: [{ key: "region", label: tr("المنطقة") }, findField("address"), { key: "permanent_address", label: tr("العنوان الدائم"), span: "sm:col-span-2" }, findField("phone"), findField("email")] },
    { value: "ess", label: tr("الخدمة الذاتية"), fields: [{ key: "ess_username", label: tr("اسم المستخدم"), span: "sm:col-span-2", dir: "ltr" }, { key: "ess_password", label: tr("كلمة المرور"), type: "password", span: "sm:col-span-2", dir: "ltr" }, { key: "ess_active", label: tr("الحساب فعّال"), type: "checkbox", span: "sm:col-span-2" }] },
    { value: "additional", label: tr("بيانات إضافية"), fields: [findField("national_id"), { key: "passport_no", label: tr("رقم جواز السفر") }, findField("hire_date"), findField("end_date"), findField("birth_date"), findField("notes")] },
  ]
  const filtered = rows.filter(r => (status === "all" || (status === "active" ? r.status === 1 : r.status !== 1)) && `${r.employee_code} ${r.full_name} ${r.department_name || ""} ${r.job_name || ""}`.toLowerCase().includes(search.toLowerCase()))
  const columns: Column[] = [{ key: "employee_code", label: tr("الرقم"), width: 110 }, { key: "full_name", label: tr("اسم الموظف") }, { key: "device_user_id", label: tr("رقم الكرت"), width: 140 }, { key: "department_name", label: tr("القسم") }, { key: "job_name", label: tr("الوظيفة") }, { key: "basic_salary", label: tr("الراتب الأساسي"), format: money }, { key: "phone", label: tr("الهاتف") }, { key: "status", label: tr("الحالة"), format: v => v === 1 ? "على رأس العمل" : "منتهي الخدمة" }]
  return <HrPage title={tr("الموظفين")} subtitle={tr("ملفات الموظفين والبيانات الوظيفية والمالية")}><ListActions onNew={() => void show()} onEdit={() => selected && void show(selected)} onRefresh={load} onPrint={() => void printReportFrom(document.activeElement as HTMLElement | null)} /><FilterBar search={search} onSearch={setSearch} status={status} onStatus={setStatus} count={filtered.length} /><Grid rows={filtered} columns={columns} onSelect={setSelected} onDoubleClick={row => void show(row)} /><RecordDialog open={open} title={tr("تعريف الموظف")} rows={rows} form={form} fields={fields} tabs={tabs} lookups={lookups} saving={saving || opening}
      onOpenChange={value => { if (value) setOpen(true); else guarded(() => setOpen(false)) }}
      onChange={setForm}
      onNavigate={row => guarded(() => applyForm(normalizeEmployee(row)))}
      onCodeBlur={() => void handleCodeBlur()}
      onSalaryItemCreated={item => setLookups((current: any) => { const next = { ...current, items: [...(current.items || []), item] }; lookupsRef.current = next; return next })}
      onTaxExemptionCreated={item => setLookups((current: any) => { const next = { ...current, exemptions: [...(current.exemptions || []), item] }; lookupsRef.current = next; return next })}
      messagesRef={messagesRef} onNew={() => guarded(() => show())} onSave={() => void save()} onDelete={() => void remove()} />
    <ConfirmDialogYesNo
      useAppDialog
      visible={unsavedOpen}
      title={tr("حفظ التعديلات")}
      message={tr("تم تعديل السجل هل تريد الحفظ؟")}
      onConfirm={async () => {
        // نعم: حفظ ثم متابعة الإجراء المؤجَّل — فقط إن نجح الحفظ (وإلا يبقى المستخدم على سجله مع رسالة الخطأ)
        const action = pendingActionRef.current
        pendingActionRef.current = null
        setUnsavedOpen(false)
        if (await save({ close: false }) && action) await action()
      }}
      onCancel={async () => {
        // لا: متابعة الإجراء دون حفظ
        const action = pendingActionRef.current
        pendingActionRef.current = null
        setUnsavedOpen(false)
        resetBaseline(formRef.current)
        if (action) await action()
      }}
      onBack={() => { pendingActionRef.current = null; setUnsavedOpen(false) }}
    /></HrPage>
}

export function EmployeeSalaryItemsPage() {
  const [data, setData] = useState<any>({ employees: [], items: [] }), [rows, setRows] = useState<any[]>([]), [employeeId, setEmployeeId] = useState(""), [itemId, setItemId] = useState(""), [amount, setAmount] = useState(0), [search, setSearch] = useState("")
  const load = useCallback(async () => { const [a, b, c] = await Promise.all([fetch("/api/hr/employees"), fetch("/api/hr/lookups"), fetch("/api/hr/employee-items")]); const lookup = b.ok ? await b.json() : {}; setData({ employees: a.ok ? await a.json() : [], items: lookup.items || [] }); setRows(c.ok ? await c.json() : []) }, []); useEffect(() => { void load() }, [load])
  const save = async () => { if (!employeeId || !itemId) return void showAlert(tr("اختر الموظف وبند الراتب")); if ((await fetch("/api/hr/employee-items", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employee_id: Number(employeeId), salary_item_id: Number(itemId), amount }) })).ok) await load() }
  const shown = rows.filter(r => `${r.employee_code} ${r.full_name} ${r.item_name}`.toLowerCase().includes(search.toLowerCase()))
  const columns: Column[] = [{ key: "employee_code", label: tr("رقم الموظف"), width: 120 }, { key: "full_name", label: tr("الموظف") }, { key: "item_name", label: tr("البند") }, { key: "item_type", label: tr("النوع"), format: v => v === "earning" ? "إضافة" : "خصم" }, { key: "amount", label: tr("القيمة"), format: money }]
  return <HrPage title={tr("بنود رواتب الموظفين")} subtitle={tr("ربط الإضافات والخصومات بملفات الموظفين")}><UniversalToolbar totalRecords={rows.length} onNew={() => { setEmployeeId(""); setItemId(""); setAmount(0) }} onSave={save} onPrint={() => void printReportFrom(document.activeElement as HTMLElement | null)} /><Card><CardContent className="grid gap-4 p-5 md:grid-cols-3"><div><Label className="mb-2 block">{tr("الموظف")}</Label><select className={selectClass} value={employeeId} onChange={e => setEmployeeId(e.target.value)}><option value="">{tr("اختر الموظف...")}</option>{data.employees.map((x: any) => <option key={x.id} value={x.id}>{x.employee_code} - {x.full_name}</option>)}</select></div><div><Label className="mb-2 block">{tr("بند الراتب")}</Label><select className={selectClass} value={itemId} onChange={e => setItemId(e.target.value)}><option value="">{tr("اختر البند...")}</option>{data.items.map((x: any) => <option key={x.id} value={x.id}>{x.code} - {x.name}</option>)}</select></div><div><Label className="mb-2 block">{tr("القيمة")}</Label><Input className={inputClass} type="number" value={amount} onChange={e => setAmount(Number(e.target.value))} /></div></CardContent></Card><FilterBar search={search} onSearch={setSearch} count={shown.length} /><Grid rows={shown} columns={columns} /></HrPage>
}

export function SalaryPeriodsPage() {
  const now = new Date(), [rows, setRows] = useState<any[]>([]), [year, setYear] = useState(now.getFullYear()), [month, setMonth] = useState(now.getMonth() + 1), [selected, setSelected] = useState<any>(null)
  const load = useCallback(async () => { const r = await fetch("/api/hr/periods"); setRows(r.ok ? await r.json() : []) }, []); useEffect(() => { void load() }, [load])
  const open = async () => { await fetch("/api/hr/periods", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ year, month }) }); await load() }
  const close = async () => { if (!selected || selected.status !== "open") return; await fetch("/api/hr/periods", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: selected.id, action: "close" }) }); await load() }
  const columns: Column[] = [{ key: "year", label: tr("السنة"), width: 140 }, { key: "month", label: tr("الشهر"), width: 140 }, { key: "status", label: tr("الحالة"), format: v => v === "open" ? "مفتوح" : "مغلق" }, { key: "closed_at", label: tr("تاريخ الإغلاق"), format: v => v ? new Date(v).toLocaleDateString("en-GB") : "-" }]
  return <HrPage title={tr("فتح وإغلاق راتب شهر")} subtitle={tr("إدارة الفترات الشهرية قبل احتساب الرواتب")}><ListActions onRefresh={load} /><Card><CardContent className="flex flex-wrap items-end gap-4 p-5"><div><Label className="mb-2 block">{tr("السنة")}</Label><Input className={`${inputClass} w-36`} type="number" value={year} onChange={e => setYear(Number(e.target.value))} /></div><div><Label className="mb-2 block">{tr("الشهر")}</Label><select className={`${selectClass} w-44`} value={month} onChange={e => setMonth(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></div><Button onClick={open} className="rounded-xl"><Unlock className="me-2 h-4 w-4" />{tr("فتح الشهر")}</Button><Button variant="destructive" onClick={close} disabled={!selected || selected.status !== "open"} className="rounded-xl"><Lock className="me-2 h-4 w-4" />{tr("إغلاق الشهر المحدد")}</Button></CardContent></Card><Grid rows={rows} columns={columns} onSelect={setSelected} /></HrPage>
}

function EmployeeSalaryItemsReport() {
  const [rows, setRows] = useState<any[]>([])
  const [lookups, setLookups] = useState<any>({ employees: [], items: [] })
  const [employee, setEmployee] = useState("")
  const [salaryItem, setSalaryItem] = useState("")
  const [itemType, setItemType] = useState("all")
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(false)
  const load = useCallback(async () => {
    setLoading(true)
    const [itemsResponse, employeesResponse, lookupsResponse] = await Promise.all([fetch("/api/hr/employee-items"), fetch("/api/hr/employees"), fetch("/api/hr/lookups")])
    setRows(itemsResponse.ok ? await itemsResponse.json() : [])
    const employees = employeesResponse.ok ? await employeesResponse.json() : []
    const data = lookupsResponse.ok ? await lookupsResponse.json() : {}
    setLookups({ employees, items: data.items || [] })
    setLoading(false)
  }, [])
  useEffect(() => { void load() }, [load])
  const shown = useMemo(() => rows.filter(row => {
    if (employee && String(row.employee_id) !== employee) return false
    if (salaryItem && String(row.salary_item_id) !== salaryItem) return false
    if (itemType !== "all" && row.item_type !== itemType) return false
    return `${row.employee_code} ${row.full_name} ${row.other_name || ""} ${row.item_code || ""} ${row.item_name || ""}`.toLowerCase().includes(search.trim().toLowerCase())
  }), [rows, employee, salaryItem, itemType, search])
  const columns = useMemo<Column[]>(() => [
    { key: "employee_code", label: tr("رقم الموظف"), width: 125 },
    { key: "full_name", label: tr("اسم الموظف"), width: "*" },
    { key: "item_name", label: tr("بند الراتب"), width: "*" },
    { key: "item_type", label: tr("نوع البند"), width: 140, format: value => value === "basic_salary" ? "الراتب الأساسي" : value === "earning" ? "إضافة" : "خصم" },
    { key: "amount", label: tr("المبلغ"), width: 140, format: englishMoney },
    { key: "percentage", label: tr("النسبة"), width: 110, format: englishMoney },
    { key: "calculation_type", label: tr("نوع المبلغ"), width: 130, format: value => value === "daily" ? "يومي" : value === "monthly" ? "شهري" : value === "percentage" ? "نسبة" : "مبلغ ثابت" },
  ], [])
  return <HrPage report loading={loading} title={tr("تقرير بنود الرواتب للموظفين")} subtitle="">
    <ReportFilters><div className="grid gap-4 md:grid-cols-3"><div><Label className="mb-2 block">{tr("الموظف")}</Label><select className={selectClass} value={employee} onChange={event => setEmployee(event.target.value)}><option value="">{tr("الكل")}</option>{lookups.employees.map((item: any) => <option key={item.id} value={item.id}>{item.employee_code} / {item.full_name}</option>)}</select></div><div><Label className="mb-2 block">{tr("البند")}</Label><select className={selectClass} value={salaryItem} onChange={event => setSalaryItem(event.target.value)}><option value="">{tr("الكل")}</option>{lookups.items.map((item: any) => <option key={item.id} value={item.id}>{item.code} / {item.name}</option>)}</select></div><div><Label className="mb-2 block">{tr("نوع البند")}</Label><select className={selectClass} value={itemType} onChange={event => setItemType(event.target.value)}><option value="all">{tr("الكل")}</option><option value="basic_salary">{tr("الراتب الأساسي")}</option><option value="earning">{tr("إضافة")}</option><option value="deduction">{tr("خصم")}</option></select></div></div><div className="flex justify-end"><Button data-report-apply variant="outline" disabled={loading} onClick={() => void load()}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button></div></ReportFilters>
    <FilterBar search={search} onSearch={setSearch} count={shown.length} />
    <PrintableGrid rows={shown} columns={columns} height="58vh" />
  </HrPage>
}

/** شبكة تقارير الرواتب: ReportGrid (طباعة كل الأسطر + تصدير + مجاميع) — شبكة Grid العامة لا تُطبع (الطباعة تقرأ الجداول وReportGrid فقط). */
export function PrintableGrid({ rows, columns, height }: { rows: any[]; columns: Column[]; height?: string }) {
  const reportColumns: ReportGridColumn[] = columns.map((column) => {
    const money = column.format === englishMoney
    return {
      key: column.key, label: column.label, width: column.width, minWidth: column.width === "*" ? 200 : undefined,
      type: money || column.type === "number" ? "number" : "text",
      total: money ? true : undefined,
      value: column.format && !money ? (row: any) => column.format?.(row[column.key], row) : undefined,
      render: column.render,
    }
  })
  return <ReportGrid rows={rows} columns={reportColumns} height={height} />
}
const SALARY_TYPE_LABEL: Record<string, string> = { monthly: tr("شهري"), daily: tr("يومي"), hourly: tr("بالساعة") }
export function PayrollPage({ report = "payroll" }: { report?: string }) {
  if (report === "items") return <EmployeeSalaryItemsReport />
  const [periods, setPeriods] = useState<any[]>([]), [period, setPeriod] = useState(""), [rows, setRows] = useState<any[]>([]), [search, setSearch] = useState("")
  useEffect(() => { fetch("/api/hr/periods").then(r => r.ok ? r.json() : []).then(setPeriods) }, [])
  const [payrollLoading, setPayrollLoading] = useState(false)
  const load = useCallback(async (id = period) => { if (!id) return setRows([]); setPayrollLoading(true); try { const r = await fetch(`/api/hr/payroll?period_id=${id}`); setRows(r.ok ? await r.json() : []) } finally { setPayrollLoading(false) } }, [period])
  const calculate = async () => { if (!period) return void showAlert(tr("اختر الشهر")); const response = await fetch("/api/hr/payroll", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ period_id: Number(period) }) }); if (!response.ok) return void showAlert((await response.json()).error || tr("تعذر احتساب الرواتب")); await load() }
  const title = report === "tax" ? tr("كشف اقتطاعات ضريبة الدخل") : report === "items" ? tr("تقرير بنود رواتب الموظفين") : tr("كشف الرواتب")
  const columns: Column[] = report === "items" ? [{ key: "employee_code", label: tr("الرقم"), width: 110 }, { key: "full_name", label: tr("اسم الموظف"), width: "*" }, { key: "earnings", label: tr("الإضافات"), format: englishMoney }, { key: "deductions", label: tr("الخصومات"), format: englishMoney }] : report === "tax" ? [{ key: "employee_code", label: tr("الرقم"), width: 110 }, { key: "full_name", label: tr("اسم الموظف"), width: "*" }, { key: "income_tax", label: tr("ضريبة الدخل"), format: englishMoney }] : [{ key: "employee_code", label: tr("الرقم"), width: 105 }, { key: "full_name", label: tr("اسم الموظف"), width: "*" }, { key: "department_name", label: tr("القسم") }, { key: "salary_type", label: tr("نوع الراتب"), format: (value: any) => SALARY_TYPE_LABEL[String(value || "monthly")] || "" }, { key: "pay_rate", label: tr("الأجر"), format: (value: any, row: any) => (["daily", "hourly"].includes(row.salary_type) ? englishMoney(value) : "") }, { key: "worked_days", label: tr("أيام العمل"), format: (value: any, row: any) => (["daily", "hourly"].includes(row.salary_type) ? String(Number(value) || 0) : "") }, { key: "worked_hours", label: tr("ساعات العمل"), format: (value: any, row: any) => (row.salary_type === "hourly" ? String(Number(value) || 0) : "") }, { key: "basic_salary", label: tr("الأساسي"), format: englishMoney }, { key: "earnings", label: tr("الإضافات"), format: englishMoney }, { key: "deductions", label: tr("الخصومات"), format: englishMoney }, { key: "income_tax", label: tr("الضريبة"), format: englishMoney }, { key: "advance_deductions", label: tr("السلف"), format: englishMoney }, { key: "loan_deductions", label: tr("القروض"), format: englishMoney }, { key: "cash_deductions", label: tr("خصم نقدي"), format: englishMoney }, { key: "net_salary", label: tr("الصافي"), format: englishMoney }]
  const shown = rows.filter(r => `${r.employee_code} ${r.full_name} ${r.department_name || ""}`.toLowerCase().includes(search.toLowerCase()))
  return <HrPage report loading={payrollLoading} title={title} subtitle={tr("تقارير الرواتب الشهرية")}><ReportFilters><div className="grid"><div className="min-w-64"><Label className="mb-2 block">{tr("شهر الراتب")}</Label><select className={selectClass} value={period} onChange={e => { setPeriod(e.target.value); void load(e.target.value) }}><option value="">{tr("اختر الشهر...")}</option>{periods.map(p => <option key={p.id} value={p.id}>{p.month}/{p.year} - {p.status === "open" ? tr("مفتوح") : tr("مغلق")}</option>)}</select></div></div><div className="report-filter-actions">{report === "payroll" && <Button onClick={calculate} className="rounded-xl"><Calculator className="me-2 h-4 w-4" />{tr("احتساب الرواتب")}</Button>}<Button data-report-apply variant="outline" onClick={() => void load()} className="rounded-xl"><RefreshCw className="me-2 h-4 w-4" />{tr("تحديث")}</Button><Button variant="outline" onClick={event => void printReportFrom(event.currentTarget)} className="rounded-xl"><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button></div></ReportFilters><FilterBar search={search} onSearch={setSearch} count={shown.length} /><PrintableGrid rows={shown} columns={columns} /><div className="grid gap-3 sm:grid-cols-3"><Summary label={tr("إجمالي الإضافات")} value={rows.reduce((s, r) => s + Number(r.earnings || 0), 0)} color="text-emerald-700" /><Summary label={tr("إجمالي الخصومات والضريبة")} value={rows.reduce((s, r) => s + Number(r.deductions || 0) + Number(r.income_tax || 0) + Number(r.advance_deductions || 0) + Number(r.loan_deductions || 0) + Number(r.cash_deductions || 0), 0)} color="text-red-700" /><Summary label={tr("إجمالي صافي الرواتب")} value={rows.reduce((s, r) => s + Number(r.net_salary || 0), 0)} color="text-blue-700" /></div></HrPage>
}
function Summary({ label, value, color }: { label: string; value: number; color: string }) { return <Card><CardContent className="p-4"><p className="text-xs text-slate-500">{label}</p><p className={`mt-1 text-xl font-bold ${color}`}>{englishMoney(value)}</p></CardContent></Card> }
