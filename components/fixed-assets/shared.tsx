"use client"
import { tr, appDir } from "@/lib/i18n"
import { localIsoDate } from "@/lib/local-date"
import { amountFractionOptions } from "@/lib/decimals"

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Select as ListSelect, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import PrimeDropdown from "@/components/common/FocusDropdown"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { ASSET_STATUSES, TRANSACTION_TYPES } from "@/lib/fixed-assets/constants"
import { Download, Inbox } from "lucide-react"

export type Row = Record<string, any>
export type Option = { label: string; value: any }

export type Lookups = {
  categories: Row[]
  locations: Row[]
  accounts: Row[]
  branches: Row[]
  costCenters: Row[]
  departments: Row[]
  currencies: Row[]
  employees: Row[]
}

export const emptyLookups: Lookups = { categories: [], locations: [], accounts: [], branches: [], costCenters: [], departments: [], currencies: [], employees: [] }

export const today = () => localIsoDate()
export const thisPeriod = () => today().slice(0, 7)
export const n = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
export const money = (value: unknown) => n(value).toLocaleString("en-US", amountFractionOptions())
export const day = (value: unknown) => String(value ?? "").slice(0, 10)

export async function api<T = any>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {}
  const response = await fetch(url, {
    cache: "no-store",
    ...rest,
    headers: json !== undefined ? { "Content-Type": "application/json", ...(rest.headers || {}) } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data?.error || tr("تعذر تنفيذ الطلب"))
  return data as T
}

export const toOptions = (rows: Row[], label = (row: Row) => (row.code ? `${row.code} — ${row.name}` : row.name)): Option[] =>
  rows.map(row => ({ label: label(row), value: Number(row.id) }))

export const recordOptions = (record: Record<string, string>): Option[] => Object.entries(record).map(([value, label]) => ({ value, label: tr(label) }))

export function Select({ id, value, options, onChange, placeholder = "—", clearable, disabled, filter }: {
  id: string; value: any; options: Option[]; onChange: (value: any) => void; placeholder?: string; clearable?: boolean; disabled?: boolean; filter?: boolean
}) {
  const large = options.length > 60
  return <PrimeDropdown
    inputId={id}
    value={value ?? null}
    options={options}
    optionLabel="label"
    optionValue="value"
    placeholder={placeholder}
    filter={filter ?? options.length > 8}
    filterInputAutoFocus
    showClear={clearable}
    disabled={disabled}
    virtualScrollerOptions={large ? { itemSize: 36 } : undefined}
    className="invoice-currency-dropdown w-full"
    panelClassName="invoice-currency-dropdown-panel customer-popup-dropdown-panel"
    appendTo="self"
    onChange={(event: any) => onChange(event.value ?? null)}
  />
}

// لون السطر المحدد: أخضر فاتح بنص غامق واضح
const LIST_ITEM = "focus:!bg-emerald-50 focus:!text-emerald-900 dark:focus:!bg-emerald-900/40 dark:focus:!text-emerald-50"

/** نفس قائمة التقارير لحقول البطاقة: الاختيار الفارغ أول خيار بدل زر المسح، والقوائم الطويلة تبقى بمربع بحث.
 *  اختيار بـEnter ينقل إلى الحقل التالي كبقية الحقول. */
export function FormSelect({ id, value, options, onChange, placeholder = "—", clearable, disabled, filter, className }: {
  id: string; value: any; options: Option[]; onChange: (value: any) => void; placeholder?: string; clearable?: boolean; disabled?: boolean; filter?: boolean; className?: string
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const byEnter = useRef(false)
  const [open, setOpen] = useState(false)
  // Escape يغلق القائمة وحدها؛ بدون هذا يصل أيضاً إلى نافذة البطاقة فتُغلق أو تسأل عن الحفظ
  useEffect(() => {
    if (!open) return
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    window.addEventListener("keydown", onEscape, true)
    return () => window.removeEventListener("keydown", onEscape, true)
  }, [open])
  if (filter || options.length > 15) return <Select id={id} value={value} options={options} onChange={onChange} placeholder={placeholder} clearable={clearable} disabled={disabled} filter />
  const current = options.find(option => value != null && String(option.value) === String(value))
  return <ListSelect dir={appDir()} disabled={disabled} value={current ? String(current.value) : clearable ? "none" : ""}
    open={open} onOpenChange={next => { if (next) byEnter.current = false; setOpen(next) }}
    onValueChange={next => { if (next) onChange(options.find(option => String(option.value) === next)?.value ?? null) }}>
    <SelectTrigger ref={trigger} id={id} data-enter-tab-stop="" className={cn("[&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:shrink-0 [&>svg]:opacity-50", className ?? "fa-select")}><SelectValue placeholder={placeholder} /></SelectTrigger>
    <SelectContent
      onKeyDownCapture={event => { if (event.key === "Enter") byEnter.current = true }}
      onCloseAutoFocus={event => { if (byEnter.current && trigger.current && focusNextField(trigger.current)) event.preventDefault() }}>
      {clearable && <SelectItem className={LIST_ITEM} value="none">{placeholder}</SelectItem>}
      {options.map(option => <SelectItem className={LIST_ITEM} key={String(option.value)} value={String(option.value)}>{option.label}</SelectItem>)}
    </SelectContent>
  </ListSelect>
}

/** قائمة الفلاتر: نفس قائمة التقارير، و«الكل» أول خيار بدل زر المسح. القوائم الطويلة تبقى بمربع بحث. */
export function FilterSelect({ id, value, options, onChange, placeholder = tr("الكل") }: {
  id: string; value: any; options: Option[]; onChange: (value: any) => void; placeholder?: string
}) {
  const list = <FormSelect id={id} value={value} clearable placeholder={placeholder} options={options} onChange={onChange} className="" />
  return options.length > 15 ? <div className="fa-filter">{list}</div> : list
}

// Enter يعمل كـTab في كل صفحات ونوافذ الأصول الثابتة (يُركَّب مرة على جذر الوحدة في fixed-assets-module.tsx —
// أحداث React تصعد من نوافذ الحوار أيضاً). القوائم المنسدلة (FocusDropdown) تعالج Enter بنفسها (اختيار ثم
// الانتقال)، لذا يُتجاهل Enter داخلها وداخل الشبكات/الأزرار/المفاتيح/النصوص متعددة الأسطر. حقل يستخدم Enter
// كإجراء (بحث مثلاً) يُعلَّم بـdata-enter-action. ترتيب الحقول نفس ترتيب FocusDropdown حتى يتطابق التنقّل.
const ENTER_TAB_FOCUSABLE = 'input:not([disabled]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])[data-enter-tab-stop], [tabindex]:not([tabindex="-1"])'
const ENTER_TAB_SKIP = ".p-dropdown, .p-dropdown-panel, .p-multiselect, .p-autocomplete, .p-calendar, .wj-flexgrid, [role='listbox']"

export function enterAsTabKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return
  const target = event.target as HTMLElement
  if (!(target instanceof HTMLElement) || target.isContentEditable) return
  if (target.tagName === "TEXTAREA" || target.tagName === "BUTTON" || target.getAttribute("role") === "switch") return
  if (target.hasAttribute("data-enter-action") || target.closest(ENTER_TAB_SKIP)) return
  if (target instanceof HTMLInputElement && ["checkbox", "radio", "submit", "button"].includes(target.type)) return
  if (focusNextField(target, event.currentTarget)) event.preventDefault()
}

function focusNextField(target: HTMLElement, fallbackRoot?: HTMLElement) {
  const root = target.closest<HTMLElement>('[data-enter-tab-root="true"]') ?? target.closest<HTMLElement>('[role="dialog"]') ?? fallbackRoot
  if (!root) return false
  const focusable = Array.from(root.querySelectorAll<HTMLElement>(ENTER_TAB_FOCUSABLE)).filter((el) =>
    (el === target || el.offsetParent !== null) && el.tabIndex !== -1 && !el.closest(".wj-flexgrid") && !el.closest(".p-dropdown-panel"),
  )
  const index = focusable.indexOf(target)
  if (index === -1) return false
  const next = focusable[index + 1]
  if (!next) return true
  next.focus()
  if (next instanceof HTMLInputElement && next.type !== "date" && next.type !== "number" && typeof next.select === "function") next.select()
  return true
}

// حقول الحسابات في الأصول الثابتة: نفس AutoCompleteAccount المستخدم في بقية الشاشات (كتابة رمز الحساب، بحث F10،
// مسح) بدل قائمة منسدلة بكل الحسابات. حسابات فرعية فقط — الخادم يرفض حساباً له حسابات أبناء (لا يُرحَّل عليه).
export function AccountField({ value, onChange, disabled, clearable = true }: { value: any; onChange: (value: number | null) => void; disabled?: boolean; clearable?: boolean }) {
  const id = Number(value)
  return <AutoCompleteAccount
    valueMode="id"
    value={Number.isInteger(id) && id > 0 ? String(id) : ""}
    onValueChange={(next) => onChange(Number(next) > 0 ? Number(next) : null)}
    leafOnly
    label=""
    showCostCenterButton={false}
    showClearButton={clearable}
    disabled={disabled}
  />
}

export function Field({ label, htmlFor, children, hint, className, required }: { label: string; htmlFor?: string; children: ReactNode; hint?: string; className?: string; required?: boolean }) {
  // fa-field: ارتفاع موحّد 40px لكل الحقول (globals.css)؛ content-start حتى لا يتمدد الحقل بارتفاع جاره في الصف
  return <div className={cn("fa-field grid min-w-0 content-start gap-1.5", className)}>
    <Label htmlFor={htmlFor} className="text-xs font-semibold text-slate-600 dark:text-slate-300">{label}{required && <span className="text-rose-500"> *</span>}</Label>
    {children}
    {hint && <p className="truncate text-[11px] leading-4 text-slate-400" title={hint}>{hint}</p>}
  </div>
}

export function NumberField({ id, value, onChange, min, step = "any", disabled }: { id: string; value: any; onChange: (value: string) => void; min?: number; step?: string; disabled?: boolean }) {
  return <Input id={id} type="number" dir="ltr" className="text-start" min={min} step={step} value={value ?? ""} disabled={disabled} onChange={event => onChange(event.target.value)} />
}

const STATUS_TONES: Record<string, string> = {
  DRAFT: "bg-slate-100 text-slate-600",
  UNDER_CONSTRUCTION: "bg-amber-100 text-amber-700",
  ACTIVE: "bg-emerald-100 text-emerald-700",
  SUSPENDED: "bg-amber-50 text-amber-700 ring-1 ring-amber-300",
  FULLY_DEPRECIATED: "bg-slate-200 text-slate-700",
  DISPOSED: "bg-rose-100 text-rose-700",
  POSTED: "bg-emerald-100 text-emerald-700",
  PLANNED: "bg-slate-100 text-slate-600",
  REVERSED: "bg-rose-100 text-rose-700",
}

export function StatusBadge({ status }: { status: string }) {
  const label = (ASSET_STATUSES as Record<string, string>)[status] ?? ({ POSTED: "معتمد", PLANNED: "مخطط", REVERSED: "معكوس" } as Record<string, string>)[status] ?? status
  return <span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold", STATUS_TONES[status] ?? "bg-slate-100 text-slate-600")}>{tr(label)}</span>
}

export const transactionLabel = (type: string) => tr((TRANSACTION_TYPES as Record<string, string>)[type] ?? type)

export function Stat({ label, value, hint, tone = "slate", icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "slate" | "teal" | "amber" | "rose" | "sky" | "violet"; icon?: ReactNode }) {
  const tones = {
    slate: "", teal: "", sky: "", violet: "",
    amber: "text-[#8a5a00] dark:text-[#e3b04b]",
    rose: "text-[#b42318] dark:text-[#f08a7e]",
  }
  return <div className={cn("rounded-xl border bg-card p-4", tones[tone])}>
    <div className="flex items-center justify-between gap-2"><span className="text-xs font-bold text-slate-500">{label}</span>{icon}</div>
    <div className="mt-2 text-2xl font-bold tabular-nums" dir="ltr">{value}</div>
    {hint && <div className="mt-1 text-[11px] text-slate-500">{hint}</div>}
  </div>
}

export type Column = { key: string; label: string; numeric?: boolean; render?: (row: Row) => ReactNode; total?: boolean; csv?: (row: Row) => unknown }

export function DataTable({ columns, rows, onRowClick, empty = "لا توجد بيانات", maxHeight = "calc(100dvh - 320px)", footer = true, selectedId }: {
  columns: Column[]; rows: Row[]; onRowClick?: (row: Row) => void; empty?: string; maxHeight?: string; footer?: boolean; selectedId?: unknown
}) {
  const totals = useMemo(() => Object.fromEntries(columns.filter(column => column.total).map(column => [column.key, rows.reduce((sum, row) => sum + n(column.csv ? column.csv(row) : row[column.key]), 0)])), [columns, rows])
  const hasTotals = footer && columns.some(column => column.total) && rows.length > 0
  return <div className="overflow-auto rounded-xl border border-slate-200 dark:border-slate-800" style={{ maxHeight }}>
    <table className="w-full min-w-max text-sm">
      <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
        <tr>{columns.map(column => <th key={column.key} className={cn("whitespace-nowrap px-3 py-2.5 text-xs font-bold", column.numeric ? "text-end" : "text-start")}>{column.label}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row, index) => <tr key={row.id ?? index} onClick={onRowClick ? () => onRowClick(row) : undefined}
          className={cn("border-b border-slate-100 transition dark:border-slate-800", index % 2 && "bg-slate-50/60 dark:bg-slate-900/40", onRowClick && "cursor-pointer hover:bg-teal-50 dark:hover:bg-teal-950/30", selectedId != null && row.id === selectedId && "!bg-teal-100 dark:!bg-teal-900/40")}>
          {columns.map(column => <td key={column.key} className={cn("whitespace-nowrap px-3 py-2", column.numeric && "text-end font-mono tabular-nums")} dir={column.numeric ? "ltr" : undefined}>
            {column.render ? column.render(row) : column.numeric ? money(row[column.key]) : row[column.key] ?? ""}
          </td>)}
        </tr>)}
        {!rows.length && <tr><td colSpan={columns.length} className="py-14 text-center text-slate-400"><Inbox className="mx-auto mb-2 h-8 w-8" />{empty}</td></tr>}
      </tbody>
      {hasTotals && <tfoot className="sticky bottom-0 bg-slate-100 font-black dark:bg-slate-800">
        <tr>{columns.map((column, index) => <td key={column.key} className={cn("whitespace-nowrap px-3 py-2", column.numeric && "text-end font-mono tabular-nums")} dir={column.numeric ? "ltr" : undefined}>
          {column.total ? money(totals[column.key]) : index === 0 ? tr("الإجمالي ({0})", rows.length) : ""}
        </td>)}</tr>
      </tfoot>}
    </table>
  </div>
}

export function exportCsv(fileName: string, columns: Column[], rows: Row[]) {
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`
  const lines = [columns.map(column => escape(column.label)).join(","), ...rows.map(row => columns.map(column => escape(column.csv ? column.csv(row) : row[column.key])).join(","))]
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = `${fileName}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

export function CsvButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
    <Download className="h-4 w-4" />{tr("تصدير")}
  </button>
}

export function SectionCard({ title, icon, actions, children, className }: { title: ReactNode; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={cn("rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900", className)}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-black">{icon && <span className="rounded-lg bg-teal-50 p-1.5 text-teal-700 dark:bg-teal-950 dark:text-teal-300">{icon}</span>}{title}</h3>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
    {children}
  </section>
}
