"use client"
import { tr, appDir } from "@/lib/i18n"

import { useEffect, useMemo, useState } from "react"
import { Archive, Copy, FilePen, FilePlus2, FileSearch, Loader2, RefreshCw, Search, Trash2 } from "lucide-react"
import { ReportHeader, ReportPage } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"

// تقرير ارشفة الملفات: إضافة/تعديل/حذف التعريفات مع نسخة السجل قبل التعديل أو الحذف (lib/file-audit.ts)

type AuditRow = {
  id: number
  entity: string
  record_id: number | null
  record_code: string | null
  record_name: string | null
  action: string
  user_id: string | null
  user_name: string | null
  changed_fields: string[] | null
  details: { source?: string } | null
  created_at: string
  has_before: boolean
  has_after: boolean
}
type Snapshot = { record: Record<string, any>; related?: Record<string, any[]> }
type AuditDetail = AuditRow & { before_data: Snapshot | null; after_data: Snapshot | null }

const ACTION_LABELS: Record<string, string> = { create: tr("إضافة"), update: tr("تعديل"), delete: tr("حذف") }
const ACTION_TONES: Record<string, string> = { create: "bg-emerald-100 text-emerald-800", update: "bg-amber-100 text-amber-800", delete: "bg-red-100 text-red-800" }
const ENTITY_LABELS: Record<string, string> = {
  items: tr("الأصناف"), customers: tr("العملاء"), suppliers: tr("الموردين"), subscribers: tr("المشتركين"), accounts: tr("الحسابات"),
  item_groups: tr("مجموعات الأصناف"), warehouses: tr("المستودعات"), units: tr("الوحدات"), salesmen: tr("المندوبين"), banks: tr("البنوك"),
  bank_accounts: tr("حسابات البنوك"), branches: tr("الفروع"), cost_centers: tr("مراكز التكلفة"), cars: tr("السيارات"), drivers: tr("السائقين"),
  credit_cards: tr("بطاقات الائتمان"),
}

// أسماء الحقول الشائعة — بقية الحقول تُعرض باسمها التقني
const FIELD_LABELS: Record<string, string> = {
  code: tr("الرمز"), name: tr("الاسم"), product_code: tr("رقم الصنف"), product_name: tr("اسم الصنف"), english_name: tr("الاسم الإنجليزي"),
  customer_code: tr("الرمز"), customer_name: tr("الاسم"), supplier_code: tr("الرمز"), supplier_name: tr("الاسم"), account_code: tr("رقم الحساب"),
  account_name: tr("اسم الحساب"), group_code: tr("الرمز"), group_name: tr("اسم المجموعة"), warehouse_code: tr("الرمز"), warehouse_name: tr("اسم المستودع"),
  unit_name: tr("الوحدة"), bank_code: tr("الرمز"), bank_name: tr("اسم البنك"), branch_code: tr("الرمز"), branch_name: tr("اسم الفرع"),
  phone: tr("الهاتف"), mobile: tr("الجوال"), mobile1: tr("الجوال"), mobile2: tr("جوال 2"), email: tr("البريد الإلكتروني"), address: tr("العنوان"),
  city: tr("المدينة"), notes: tr("ملاحظات"), note: tr("ملاحظات"), status: tr("الحالة"), type: tr("النوع"), barcode: tr("الباركود"),
  category_id: tr("المجموعة"), parent_id: tr("الأب"), father_id: tr("الحساب الأب"), account_id: tr("الحساب"), currency_id: tr("العملة"),
  branch_id: tr("الفرع"), salesman_id: tr("المندوب"), pricecategory: tr("فئة السعر"), price_category_id: tr("فئة السعر"),
  max_balance_amount: tr("حد الائتمان"), tax_number: tr("الرقم الضريبي"), vat_percent: tr("نسبة الضريبة"), first_price: tr("السعر"),
  price: tr("السعر"), cost: tr("التكلفة"), last_cost: tr("آخر تكلفة"), min_quantity: tr("الحد الأدنى"), max_quantity: tr("الحد الأعلى"),
  main_stock_id: tr("المستودع الرئيسي"), default_store: tr("المستودع الافتراضي"), selling_account_id: tr("حساب المبيعات"),
  purchase_account_id: tr("حساب المشتريات"), default_printer: tr("الطابعة"), is_active: tr("فعال"), discount_percent: tr("نسبة الخصم"),
}
const STATUS_TEXT: Record<string, string> = { "1": tr("فعال"), "2": tr("موقوف"), "3": tr("محذوف") }
const label = (key: string) => key.startsWith("@") ? key.slice(1) : FIELD_LABELS[key] || key

const dateTime = (value?: string | null) => {
  if (!value) return "-"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const part = (number: number) => String(number).padStart(2, "0")
  return `${part(date.getDate())}/${part(date.getMonth() + 1)}/${date.getFullYear()} ${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`
}
const today = (offset = 0) => { const value = new Date(); value.setDate(value.getDate() + offset); return value.toISOString().slice(0, 10) }
const show = (key: string, value: unknown) => {
  if (value == null || value === "") return ""
  if (key === "status") return STATUS_TEXT[String(value)] || String(value)
  if (typeof value === "boolean") return value ? tr("نعم") : tr("لا")
  if (typeof value === "object") return JSON.stringify(value)
  const text = String(value)
  return /^\d{4}-\d{2}-\d{2}T/.test(text) ? text.slice(0, 10) : text
}
const HIDDEN_FIELDS = new Set(["id", "company_id", "organization_id", "updated_at", "last_update_date", "update_date", "update_user", "insert_date", "created_at", "modified_at"])

export default function FileAuditReport() {
  const [rows, setRows] = useState<AuditRow[]>([])
  const [users, setUsers] = useState<Array<{ user_id: string; user_name: string | null }>>([])
  const [from, setFrom] = useState(today(-30))
  const [to, setTo] = useState(today())
  const [action, setAction] = useState("")
  const [entity, setEntity] = useState("")
  const [userId, setUserId] = useState("")
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [selected, setSelected] = useState<AuditRow | null>(null)

  const load = async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ from, to, action, entity, user_id: userId, q: search })
      const response = await fetch(`/api/file-audit?${query}`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر تحميل التقرير"))
      setRows(Array.isArray(data.rows) ? data.rows : [])
      setUsers(Array.isArray(data.users) ? data.users : [])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر تحميل التقرير"))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const totals = useMemo(() => ({
    all: rows.length,
    creates: rows.filter(row => row.action === "create").length,
    updates: rows.filter(row => row.action === "update").length,
    deletes: rows.filter(row => row.action === "delete").length,
  }), [rows])

  return <ReportPage loading={loading}>
    <ReportHeader title={tr("تقرير ارشفة الملفات")} icon={Archive} category={tr("الرقابة والتدقيق")}
      description={tr("كل ما حدث على الملفات والتعريفات (الأصناف، العملاء، الموردين، الحسابات، المجموعات، المستودعات، ...): الإضافة والتعديل والحذف — مع نسخة السجل قبل التعديل أو الحذف.")}
      actions={<Button onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>} />

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {([[tr("إجمالي العمليات"), totals.all, Archive], [tr("إضافة"), totals.creates, FilePlus2], [tr("تعديلات"), totals.updates, FilePen], [tr("حذف"), totals.deletes, Trash2]] as const).map(([title, value, Icon]) =>
        <Card key={title} className="report-summary-card"><CardContent className="flex items-center justify-between p-5"><div><p className="report-summary-label text-sm text-muted-foreground">{title}</p><p className="report-summary-value mt-1 text-2xl font-bold">{value}</p></div><Icon className="h-7 w-7 text-indigo-600" /></CardContent></Card>)}
    </div>

    <ReportFilters>
      <CardContent className="grid gap-3 p-4 md:grid-cols-3 xl:grid-cols-[150px_150px_1fr_1fr_1fr_1.3fr_auto] xl:items-end">
        <div><Label htmlFor="fa-from">{tr("من تاريخ")}</Label><Input id="fa-from" className="mt-1" type="date" value={from} onChange={event => setFrom(event.target.value)} /></div>
        <div><Label htmlFor="fa-to">{tr("إلى تاريخ")}</Label><Input id="fa-to" className="mt-1" type="date" value={to} onChange={event => setTo(event.target.value)} /></div>
        <div><Label htmlFor="fa-entity">{tr("نوع الملف")}</Label>
          <select id="fa-entity" className="mt-1 h-10 w-full rounded-md border bg-background px-3" value={entity} onChange={event => setEntity(event.target.value)}>
            <option value="">{tr("الكل")}</option>
            {Object.entries(ENTITY_LABELS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select></div>
        <div><Label htmlFor="fa-action">{tr("العملية")}</Label>
          <select id="fa-action" className="mt-1 h-10 w-full rounded-md border bg-background px-3" value={action} onChange={event => setAction(event.target.value)}>
            <option value="">{tr("الكل")}</option>
            {Object.entries(ACTION_LABELS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select></div>
        <div><Label htmlFor="fa-user">{tr("المستخدم")}</Label>
          <select id="fa-user" className="mt-1 h-10 w-full rounded-md border bg-background px-3" value={userId} onChange={event => setUserId(event.target.value)}>
            <option value="">{tr("الكل")}</option>
            {users.map(user => <option key={user.user_id} value={user.user_id}>{user.user_name || user.user_id}</option>)}
          </select></div>
        <div><Label htmlFor="fa-search">{tr("الرمز / الاسم / المستخدم")}</Label>
          <div className="relative mt-1"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="fa-search" data-report-apply-on-enter className="ps-9" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => event.key === "Enter" && void load()} /></div></div>
        <Button data-report-apply onClick={() => void load()}>{tr("عرض")}</Button>
      </CardContent>
    </ReportFilters>

    {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">{error}</div>}

    <div className="overflow-hidden rounded-2xl border bg-white shadow-sm">
      <ReportGrid rows={rows} exportFileName={tr("سجل الملفات")} onRowDoubleClick={(row: any) => setSelected(row)}
        columns={[
          { key: "created_at", label: tr("الوقت"), width: 160, value: (row: any) => dateTime(row.created_at) },
          { key: "user", label: tr("المستخدم"), width: 130, value: (row: any) => row.user_name || row.user_id || "" },
          { key: "action", label: tr("العملية"), width: 100, value: (row: any) => ACTION_LABELS[row.action] || row.action, render: (row: any) => <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${ACTION_TONES[row.action] || "bg-slate-100 text-slate-700"}`}>{ACTION_LABELS[row.action] || row.action}</span> },
          { key: "entity", label: tr("نوع الملف"), width: 130, value: (row: any) => ENTITY_LABELS[row.entity] || row.entity },
          { key: "record_code", label: tr("الرمز"), width: 120 },
          { key: "record_name", label: tr("الاسم"), width: "*", minWidth: 180 },
          { key: "source", label: tr("المصدر"), width: 170, value: (row: any) => row.details?.source ? tr(row.details.source) : tr("شاشة التعريف") },
          { key: "changed", label: tr("الحقول المعدلة"), width: 220, value: (row: any) => (row.changed_fields || []).map(label).join("، ") },
          { key: "details", label: tr("التفاصيل"), width: 100, render: (row: any) => <button type="button" onClick={() => setSelected(row)} className="inline-flex h-7 items-center gap-1 rounded-full bg-emerald-50 px-2.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100"><FileSearch className="h-3.5 w-3.5" style={{ fill: "none" }} />{tr("عرض")}</button> },
        ]}/>
      {!loading && !rows.length && <div className="py-16 text-center text-muted-foreground">{tr("لا توجد عمليات مطابقة للفلاتر")}</div>}
    </div>

    <Dialog open={!!selected} onOpenChange={open => !open && setSelected(null)}>
      <DialogContent dir={appDir()} className="max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-6xl overflow-y-auto p-4 sm:p-6">
        <DialogHeader><DialogTitle>{selected ? `${ENTITY_LABELS[selected.entity] || selected.entity} — ${[selected.record_code, selected.record_name].filter(Boolean).join(" - ")} — ${ACTION_LABELS[selected.action] || selected.action}` : ""}</DialogTitle></DialogHeader>
        {selected && <AuditDetails row={selected} />}
      </DialogContent>
    </Dialog>
  </ReportPage>
}

function AuditDetails({ row }: { row: AuditRow }) {
  const [detail, setDetail] = useState<AuditDetail | null>(null)
  const [timeline, setTimeline] = useState<AuditRow[]>([])
  const [error, setError] = useState("")
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch(`/api/file-audit?id=${row.id}`, { cache: "no-store" })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || tr("تعذر تحميل التفاصيل"))
        if (!cancelled) setDetail(data)
        if (row.record_id) {
          const history = await fetch(`/api/file-audit?record_id=${row.record_id}&entity=${row.entity}&from=&to=&limit=300`, { cache: "no-store" }).then(r => r.json())
          if (!cancelled) setTimeline(Array.isArray(history.rows) ? [...history.rows].reverse() : [])
        }
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : tr("تعذر تحميل التفاصيل"))
      }
    })()
    return () => { cancelled = true }
  }, [row])

  if (error) return <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">{error}</div>
  if (!detail) return <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />{tr("جاري التحميل...")}</div>

  const before = detail.before_data
  const after = detail.after_data
  return <div className="@container min-w-0 space-y-6">
    <div className="grid gap-3 rounded-2xl bg-indigo-50 p-4 text-sm @md:grid-cols-2 @3xl:grid-cols-4">
      <div>{tr("المستخدم: ")}<b>{detail.user_name || detail.user_id || "-"}</b></div>
      <div>{tr("الوقت: ")}<b dir="ltr">{dateTime(detail.created_at)}</b></div>
      <div>{tr("نوع الملف: ")}<b>{ENTITY_LABELS[detail.entity] || detail.entity}</b></div>
      <div>{tr("الرمز: ")}<b>{detail.record_code || "-"}</b>{detail.details?.source ? <span className="ms-2 text-muted-foreground">({tr(detail.details.source)})</span> : null}</div>
    </div>

    {before && after && <FieldDiff before={before.record} after={after.record} />}
    {before && after && <RelatedDiff before={before} after={after} />}
    {before && !after && <SnapshotView title={detail.action === "delete" ? tr("نسخة السجل قبل الحذف") : tr("نسخة السجل قبل العملية")} snapshot={before} tone="red" />}
    {!before && after && <SnapshotView title={tr("السجل كما حُفظ")} snapshot={after} tone="emerald" />}

    {timeline.length > 0 && <div>
      <h3 className="mb-3 font-bold">{tr("سجل الملف الكامل")}</h3>
      <ol className="relative space-y-2 border-s-2 border-indigo-100 ps-4">
        {timeline.map(event => <li key={event.id} className={`rounded-xl border p-3 text-sm ${event.id === detail.id ? "border-indigo-400 bg-indigo-50" : "bg-white"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${ACTION_TONES[event.action] || "bg-slate-100 text-slate-700"}`}>{ACTION_LABELS[event.action] || event.action}</span>
            <span className="font-mono text-xs text-muted-foreground" dir="ltr">{dateTime(event.created_at)}</span>
          </div>
          <div className="mt-1 text-xs text-muted-foreground">{event.user_name || event.user_id || "-"}{event.changed_fields?.length ? ` · ${event.changed_fields.map(label).join("، ")}` : ""}</div>
        </li>)}
      </ol>
    </div>}
  </div>
}

function FieldDiff({ before, after }: { before: Record<string, any>; after: Record<string, any> }) {
  const keys = Array.from(new Set([...Object.keys(before || {}), ...Object.keys(after || {})]))
    .filter(key => !HIDDEN_FIELDS.has(key) && show(key, before?.[key]) !== show(key, after?.[key]))
  if (!keys.length) return <p className="rounded-xl border bg-slate-50 p-3 text-sm text-muted-foreground">{tr("لا تغيير على بيانات السجل الرئيسية — راجع الجداول التابعة أدناه.")}</p>
  return <div>
    <h3 className="mb-2 font-bold">{tr("الحقول التي تغيّرت")}</h3>
    <div className="overflow-x-auto"><table className="w-full min-w-[420px] text-sm">
      <thead className="bg-slate-100"><tr><th className="p-2 text-start">{tr("الحقل")}</th><th className="p-2 text-start">{tr("قبل")}</th><th className="p-2 text-start">{tr("بعد")}</th></tr></thead>
      <tbody>{keys.map(key => <tr key={key} className="border-t">
        <td className="p-2 font-semibold">{label(key)}</td>
        <td className="break-all p-2 text-red-700 line-through decoration-red-300">{show(key, before?.[key]) || "—"}</td>
        <td className="break-all p-2 font-semibold text-emerald-700">{show(key, after?.[key]) || "—"}</td>
      </tr>)}</tbody>
    </table></div>
  </div>
}

/** الجداول التابعة التي تغيّرت (وحدات/باركودات/أسعار ...): قبل وبعد جنباً إلى جنب */
function RelatedDiff({ before, after }: { before: Snapshot; after: Snapshot }) {
  const groups = Array.from(new Set([...Object.keys(before.related || {}), ...Object.keys(after.related || {})]))
    .filter(group => JSON.stringify(before.related?.[group] || []) !== JSON.stringify(after.related?.[group] || []))
  if (!groups.length) return null
  return <div className="space-y-4">{groups.map(group => <div key={group}>
    <h3 className="mb-2 font-bold">{group}</h3>
    <div className="grid gap-4 @5xl:grid-cols-2">
      <RowsGrid title={tr("قبل التعديل")} rows={before.related?.[group] || []} tone="red" />
      <RowsGrid title={tr("بعد التعديل")} rows={after.related?.[group] || []} tone="emerald" />
    </div>
  </div>)}</div>
}

function RowsGrid({ title, rows, tone }: { title: string; rows: any[]; tone: "red" | "emerald" }) {
  const keys = Array.from(new Set(rows.flatMap(row => Object.keys(row || {})))).filter(key => !HIDDEN_FIELDS.has(key) && rows.some(row => show(key, row?.[key]) !== ""))
  return <div className={`min-w-0 rounded-2xl border-2 p-3 ${tone === "red" ? "border-red-200 bg-red-50/30" : "border-emerald-200 bg-emerald-50/30"}`}>
    <h4 className="mb-2 text-sm font-bold">{title} ({rows.length})</h4>
    {rows.length ? <ReportGrid rows={rows} exportFileName={title} height={Math.min(320, 90 + rows.length * 38)}
      columns={keys.map((key): ReportGridColumn => ({ key, label: label(key), width: "*", minWidth: 100, value: (row: any) => show(key, row?.[key]) }))} />
      : <p className="text-sm text-muted-foreground">{tr("لا يوجد")}</p>}
  </div>
}

function SnapshotView({ title, snapshot, tone }: { title: string; snapshot: Snapshot; tone: "red" | "emerald" }) {
  const record = snapshot.record || {}
  const keys = Object.keys(record).filter(key => !HIDDEN_FIELDS.has(key) && show(key, record[key]) !== "")
  return <div className={`min-w-0 space-y-4 rounded-2xl border-2 p-3 @md:p-4 ${tone === "red" ? "border-red-200 bg-red-50/30" : "border-emerald-200 bg-emerald-50/30"}`}>
    <h3 className="flex items-center gap-2 font-bold"><Copy className="h-4 w-4" />{title}</h3>
    <div className="grid gap-x-4 gap-y-1 text-sm @md:grid-cols-2 @3xl:grid-cols-3">
      {keys.map(key => <div key={key} className="flex min-w-0 gap-2"><span className="shrink-0 text-muted-foreground">{label(key)}:</span><b className="break-all">{show(key, record[key])}</b></div>)}
    </div>
    {Object.entries(snapshot.related || {}).map(([group, rows]) => <RowsGrid key={group} title={group} rows={rows} tone={tone} />)}
  </div>
}
