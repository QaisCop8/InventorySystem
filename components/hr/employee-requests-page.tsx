"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Check, Inbox, Loader2, Paperclip, RefreshCw, X } from "lucide-react"
import { HrPage, inputClass, selectClass } from "./hr-shared"

// طلبات الموظفين من الخدمة الذاتية (/ess) — /api/hr/ess-requests. الاعتماد ينشئ الإجازة/المغادرة أو السلفة/القرض الحقيقية
// بنفس شاشاتها (فيحتاج المعتمِد صلاحية الإضافة فيها أيضاً، وتنطبق شروطها: الرصيد، راتب الشهر مفتوح...).

type Row = {
  id: number; employee_id: number; employee_code: string; employee_name: string; department_name: string | null
  request_type: string; from_date: string | null; to_date: string | null; from_time: string | null; to_time: string | null
  hours: number | null; amount: number | null; installments: number | null; reason: string | null
  status: "pending" | "approved" | "rejected" | "cancelled"; review_note: string | null
  has_attachment: boolean; attachment_name: string | null; created_at: string; reviewed_at: string | null
}

const TYPES: Record<string, { label: string; kind: "leave" | "deduction"; unit: "days" | "hours" | "amount"; tone: string }> = {
  annual: { label: "إجازة سنوية", kind: "leave", unit: "days", tone: "bg-teal-50 text-teal-800 ring-teal-200" },
  sick: { label: "إجازة مرضية", kind: "leave", unit: "days", tone: "bg-cyan-50 text-cyan-800 ring-cyan-200" },
  unpaid: { label: "إجازة بدون راتب", kind: "leave", unit: "days", tone: "bg-rose-50 text-rose-800 ring-rose-200" },
  private_departure: { label: "مغادرة خاصة", kind: "leave", unit: "hours", tone: "bg-amber-50 text-amber-800 ring-amber-200" },
  official_departure: { label: "مغادرة رسمية", kind: "leave", unit: "hours", tone: "bg-slate-100 text-slate-700 ring-slate-200" },
  advance: { label: "سلفة", kind: "deduction", unit: "amount", tone: "bg-violet-50 text-violet-800 ring-violet-200" },
  loan: { label: "قرض", kind: "deduction", unit: "amount", tone: "bg-indigo-50 text-indigo-800 ring-indigo-200" },
}
const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: "بانتظار الموافقة", tone: "bg-amber-50 text-amber-700 ring-amber-200" },
  approved: { label: "معتمد", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  rejected: { label: "مرفوض", tone: "bg-rose-50 text-rose-700 ring-rose-200" },
  cancelled: { label: "ألغاه الموظف", tone: "bg-slate-100 text-slate-600 ring-slate-200" },
}
const fmt = (value: unknown) => { const n = Number(value) || 0; return Number.isInteger(n) ? String(n) : n.toFixed(2) }
const daysBetween = (from: string | null, to: string | null) => (from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 : 0)

export function describeRequest(row: Pick<Row, "request_type" | "from_date" | "to_date" | "from_time" | "to_time" | "hours" | "amount" | "installments">) {
  const meta = TYPES[row.request_type]
  if (!meta) return ""
  if (meta.unit === "days") return row.from_date === row.to_date ? String(row.from_date) : tr("من {0} إلى {1} ({2} يوم)", row.from_date || "", row.to_date || "", String(daysBetween(row.from_date, row.to_date)))
  if (meta.unit === "hours") return tr("{0} من {1} إلى {2} ({3} ساعة)", row.from_date || "", row.from_time || "", row.to_time || "", fmt(row.hours))
  return row.request_type === "loan" ? tr("{0} على {1} قسط", fmt(row.amount), String(row.installments || 1)) : fmt(row.amount)
}

export function EmployeeRequestsPage() {
  const [status, setStatus] = useState("pending")
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [review, setReview] = useState<{ row: Row; action: "approve" | "reject" } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const response = await fetch(`/api/hr/ess-requests?status=${status}`, { cache: "no-store" })
      const data = await response.json().catch(() => [])
      if (!response.ok) throw new Error(data.error || tr("تعذر تحميل الطلبات"))
      setRows(Array.isArray(data) ? data : [])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : tr("تعذر تحميل الطلبات"))
    } finally {
      setLoading(false)
    }
  }, [status])
  useEffect(() => { void load() }, [load])

  return <HrPage title={tr("طلبات الموظفين")} subtitle={tr("طلبات الإجازات والمغادرات والسلف والقروض من الخدمة الذاتية")} icon={Inbox} category={tr("الموظفين والرواتب")}>
    <div className="mb-3 flex flex-wrap items-center gap-2" dir={appDir()}>
      {(["pending", "approved", "rejected", "cancelled", "all"] as const).map((key) => (
        <button key={key} type="button" onClick={() => setStatus(key)}
          className={`rounded-full px-4 py-1.5 text-sm font-bold ring-1 transition ${status === key ? "bg-emerald-600 text-white ring-emerald-600" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
          {key === "all" ? tr("الكل") : tr(STATUS[key].label)}
        </button>
      ))}
      <Button type="button" size="sm" variant="outline" className="ms-auto" onClick={() => void load()} disabled={loading}>
        <RefreshCw className={`me-1 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}
      </Button>
    </div>
    {error && <p className="mb-3 rounded-xl bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700">{error}</p>}
    {!loading && !rows.length && <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">{tr("لا توجد طلبات")}</div>}
    <div className="grid gap-3 lg:grid-cols-2" dir={appDir()}>
      {rows.map((row) => {
        const meta = TYPES[row.request_type]
        return <div key={row.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-bold text-slate-800">{row.employee_name} <span className="text-xs font-normal text-slate-500">{row.employee_code}{row.department_name ? ` · ${row.department_name}` : ""}</span></p>
              <p className="mt-1 text-xs text-slate-500">{tr("قُدِّم في {0}", row.created_at)} · #{row.id}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ${meta?.tone || ""}`}>{tr(meta?.label || row.request_type)}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ${STATUS[row.status]?.tone || ""}`}>{tr(STATUS[row.status]?.label || row.status)}</span>
            </div>
          </div>
          <p className="mt-3 text-base font-bold text-slate-900" dir="auto">{describeRequest(row)}</p>
          {row.reason && <p className="mt-2 whitespace-pre-wrap rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">{row.reason}</p>}
          {row.has_attachment && <a href={`/api/hr/ess-requests?attachment=${row.id}`} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-emerald-700 hover:underline"><Paperclip className="h-4 w-4" />{row.attachment_name || tr("المرفق")}</a>}
          {row.review_note && row.status !== "pending" && <p className="mt-2 text-sm text-slate-600"><span className="font-bold">{tr("ملاحظة المراجعة:")}</span> {row.review_note}</p>}
          {row.status === "pending" && <div className="mt-3 flex justify-end gap-2">
            <Button type="button" size="sm" variant="outline" className="border-rose-200 text-rose-700 hover:bg-rose-50" onClick={() => setReview({ row, action: "reject" })}><X className="me-1 h-4 w-4" />{tr("رفض")}</Button>
            <Button type="button" size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setReview({ row, action: "approve" })}><Check className="me-1 h-4 w-4" />{tr("اعتماد")}</Button>
          </div>}
        </div>
      })}
    </div>
    {review && <ReviewDialog row={review.row} action={review.action} onClose={() => setReview(null)} onDone={() => { setReview(null); void load() }} />}
  </HrPage>
}

function ReviewDialog({ row, action, onClose, onDone }: { row: Row; action: "approve" | "reject"; onClose: () => void; onDone: () => void }) {
  const meta = TYPES[row.request_type]
  const now = new Date()
  const [form, setForm] = useState({
    from_date: row.from_date || "", to_date: row.to_date || "", from_time: row.from_time || "", to_time: row.to_time || "",
    amount: String(row.amount ?? ""), installments: String(row.installments ?? 1),
    start_year: String(now.getFullYear()), start_month: String(now.getMonth() + 1), note: "",
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }))
  const submit = async () => {
    setSaving(true)
    setError("")
    try {
      const response = await fetch("/api/hr/ess-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: row.id, action, ...form }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || tr("تعذر حفظ المراجعة"))
      onDone()
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : tr("تعذر حفظ المراجعة"))
    } finally {
      setSaving(false)
    }
  }
  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
    <DialogContent className="max-w-lg" dir={appDir()}>
      <DialogHeader><DialogTitle className="text-start">{action === "approve" ? tr("اعتماد طلب {0}", tr(meta?.label || "")) : tr("رفض طلب {0}", tr(meta?.label || ""))} — {row.employee_name}</DialogTitle></DialogHeader>
      {action === "approve" && meta?.unit === "days" && <div className="grid gap-3 sm:grid-cols-2">
        <div><Label className="mb-1.5 block">{tr("من تاريخ")}</Label><Input type="date" className={inputClass} value={form.from_date} onChange={(e) => set("from_date", e.target.value)} /></div>
        <div><Label className="mb-1.5 block">{tr("إلى تاريخ")}</Label><Input type="date" className={inputClass} value={form.to_date} onChange={(e) => set("to_date", e.target.value)} /></div>
      </div>}
      {action === "approve" && meta?.unit === "hours" && <div className="grid gap-3 sm:grid-cols-3">
        <div><Label className="mb-1.5 block">{tr("التاريخ")}</Label><Input type="date" className={inputClass} value={form.from_date} onChange={(e) => set("from_date", e.target.value)} /></div>
        <div><Label className="mb-1.5 block">{tr("من ساعة")}</Label><Input type="time" className={inputClass} value={form.from_time} onChange={(e) => set("from_time", e.target.value)} /></div>
        <div><Label className="mb-1.5 block">{tr("إلى ساعة")}</Label><Input type="time" className={inputClass} value={form.to_time} onChange={(e) => set("to_time", e.target.value)} /></div>
      </div>}
      {action === "approve" && meta?.kind === "deduction" && <div className="grid gap-3 sm:grid-cols-2">
        <div><Label className="mb-1.5 block">{tr("المبلغ")}</Label><Input type="number" min={0} className={inputClass} value={form.amount} onChange={(e) => set("amount", e.target.value)} /></div>
        {row.request_type === "loan" && <div><Label className="mb-1.5 block">{tr("عدد الأقساط")}</Label><Input type="number" min={1} max={120} className={inputClass} value={form.installments} onChange={(e) => set("installments", e.target.value)} /></div>}
        <div><Label className="mb-1.5 block">{tr("الخصم من راتب شهر")}</Label><select className={selectClass} value={form.start_month} onChange={(e) => set("start_month", e.target.value)}>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></div>
        <div><Label className="mb-1.5 block">{tr("سنة")}</Label><Input type="number" className={inputClass} value={form.start_year} onChange={(e) => set("start_year", e.target.value)} /></div>
      </div>}
      <div><Label className="mb-1.5 block">{action === "reject" ? tr("سبب الرفض (يظهر للموظف) *") : tr("ملاحظة (تظهر للموظف)")}</Label>
        <textarea className="min-h-20 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm outline-none focus:border-emerald-400" value={form.note} onChange={(e) => set("note", e.target.value)} /></div>
      {action === "approve" && <p className="text-xs text-slate-500">{meta?.kind === "leave" ? tr("تُسجَّل في «الإجازات والمغادرات» وتُطبَّق شروطها: رصيد الإجازة وراتب الشهر مفتوح.") : tr("تُسجَّل في «السلف»/«القروض» وتُخصم من الراتب ابتداءً من الشهر المختار.")}</p>}
      {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
        <Button type="button" disabled={saving} className={action === "approve" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700"} onClick={() => void submit()}>
          {saving && <Loader2 className="me-1 h-4 w-4 animate-spin" />}{action === "approve" ? tr("اعتماد") : tr("رفض")}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
