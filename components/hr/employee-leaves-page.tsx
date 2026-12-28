"use client"

import { tr, appDir } from "@/lib/i18n"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ReportMultiChoice } from "@/components/reports/account-statement-report"
import { CalendarClock, Loader2, Lock, Pencil, Plus, RefreshCw, Save, Trash2, Wand2, X } from "lucide-react"
import { HrPage, inputClass, selectClass } from "./hr-shared"

// الإجازات والمغادرات والعمل الإضافي — /api/hr/employee-leaves (lib/employee-leaves.ts).
// كل حركة تولّد حركات دوام معتمدة يسعّرها الراتب، ولا تُحفظ/تُعدَّل/تُحذف إلا وراتب الموظف للشهر مفتوح وغير مصروف.

type LeaveType = "annual" | "sick" | "unpaid" | "private_departure" | "official_departure" | "overtime"
const TYPES: Record<LeaveType, { label: string; unit: "days" | "hours"; hint: string; tone: string }> = {
  annual: { label: "إجازة سنوية", unit: "days", hint: "تُخصم من رصيد الإجازات السنوية — بدون خصم من الراتب", tone: "bg-teal-50 text-teal-800 ring-teal-200" },
  sick: { label: "إجازة مرضية", unit: "days", hint: "تُخصم من الراتب حسب شرائح المرضية في السنة", tone: "bg-cyan-50 text-cyan-800 ring-cyan-200" },
  unpaid: { label: "إجازة بدون راتب", unit: "days", hint: "يُخصم أجر الأيام كاملاً من الراتب", tone: "bg-rose-50 text-rose-800 ring-rose-200" },
  private_departure: { label: "مغادرة خاصة (مع خصم)", unit: "hours", hint: "يُخصم أجر الساعات من الراتب", tone: "bg-amber-50 text-amber-800 ring-amber-200" },
  official_departure: { label: "مغادرة رسمية", unit: "hours", hint: "للعلم — بدون خصم من الراتب", tone: "bg-slate-100 text-slate-700 ring-slate-200" },
  overtime: { label: "عمل إضافي", unit: "hours", hint: "يُضاف للراتب: الساعات × أجر الساعة × النسبة", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
}
const TRANS_LABEL: Record<string, string> = {
  annual_leave: "سنوية", sick_leave: "مرضية بدون خصم", sick_leave_deduction: "مرضية بخصم", unpaid_leave: "بدون راتب",
  private_departure: "مغادرة خاصة", official_departure: "مغادرة رسمية", overtime: "إضافي",
}
const WEEK_DAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
const card = "rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
const today = () => new Date().toISOString().slice(0, 10)
const fmt = (value: unknown) => { const n = Number(value) || 0; return Number.isInteger(n) ? String(n) : n.toFixed(2) }
const hoursBetween = (from: string, to: string) => {
  const parse = (value: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(value); return m ? +m[1] * 60 + +m[2] : null }
  const a = parse(from), b = parse(to)
  return a == null || b == null ? 0 : Math.round(((b - a + 1440) % 1440) / 60 * 100) / 100
}
const post = async (body: unknown, method = "POST") => {
  const response = await fetch("/api/hr/employee-leaves", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || tr("تعذر الحفظ"))
  return data
}

function Message({ text, tone }: { text: string; tone: "error" | "success" }) {
  if (!text) return null
  return <p className={`rounded-xl px-4 py-2.5 text-sm font-semibold ${tone === "error" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>{text}</p>
}
function TypeBadge({ type }: { type: LeaveType }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-bold ring-1 ${TYPES[type]?.tone || ""}`}>{tr(TYPES[type]?.label || type)}</span>
}

type Settings = { annualTiers: Array<{ from_years: number; days: number }>; sickTiers: Array<{ days: number; percent: number }>; sickBeyondPercent: number; weekendDays: number[]; excludeHolidays: boolean; allowNegativeAnnual: boolean; overtimeRates: number[] }

// ── الحركات ──
function LeavesTab({ employees, settings }: { employees: any[]; settings: Settings | null }) {
  const year = new Date().getFullYear()
  const empty = (type: LeaveType = "annual") => ({ id: 0, employee_id: "", leave_type: type, from_date: today(), to_date: today(), from_time: "", to_time: "", hours: "", rate: String(settings?.overtimeRates?.[2] ?? 150), notes: "" })
  const [filters, setFilters] = useState({ from: `${year}-01-01`, to: `${year}-12-31`, type: "", employeeIds: [] as number[] })
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: "error" | "success" }>({ text: "", tone: "success" })
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<any>(empty)
  const [saving, setSaving] = useState(false)
  const [dialogError, setDialogError] = useState("")
  const [balance, setBalance] = useState<any>(null)
  const employeeOptions = useMemo(() => employees.map((row) => ({ id: Number(row.id), code: row.employee_code, name: row.full_name })), [employees])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ from: filters.from, to: filters.to })
      if (filters.type) params.set("type", filters.type)
      if (filters.employeeIds.length) params.set("employee_ids", filters.employeeIds.join(","))
      const response = await fetch(`/api/hr/employee-leaves?${params}`, { cache: "no-store" })
      const data = await response.json().catch(() => null)
      if (!response.ok) { setRows([]); setMessage({ text: data?.error || tr("تعذر تحميل البيانات"), tone: "error" }); return }
      setRows(Array.isArray(data) ? data : [])
    } finally { setLoading(false) }
  }, [filters])
  useEffect(() => { void load() }, [load])

  // رصيد الموظف المختار لسنة الحركة
  const balanceYear = String(form.from_date || "").slice(0, 4)
  useEffect(() => {
    if (!open || !form.employee_id || !/^\d{4}$/.test(balanceYear)) { setBalance(null); return }
    let cancelled = false
    fetch(`/api/hr/employee-leaves?view=balances&year=${balanceYear}&employee_ids=${form.employee_id}`, { cache: "no-store" })
      .then((r) => r.json()).then((data) => { if (!cancelled) setBalance(Array.isArray(data) ? data[0] || null : null) }).catch(() => undefined)
    return () => { cancelled = true }
  }, [open, form.employee_id, balanceYear])

  const openForm = (row?: any, type?: LeaveType) => {
    setDialogError("")
    setForm(row ? { id: row.id, employee_id: String(row.employee_id), leave_type: row.leave_type, from_date: row.from_date, to_date: row.to_date, from_time: row.from_time || "", to_time: row.to_time || "", hours: row.from_time ? "" : fmt(row.hours), rate: row.rate == null ? "" : fmt(row.rate), notes: row.notes || "" } : empty(type))
    setOpen(true)
  }
  const unit = TYPES[form.leave_type as LeaveType]?.unit || "days"
  const computedHours = form.from_time && form.to_time ? hoursBetween(form.from_time, form.to_time) : Number(form.hours) || 0
  const save = async () => {
    setSaving(true); setDialogError("")
    try {
      await post({ ...form, employee_id: Number(form.employee_id) || 0, id: form.id || undefined, to_date: unit === "days" ? form.to_date : form.from_date }, form.id ? "PUT" : "POST")
      setOpen(false); await load(); setMessage({ text: tr("تم الحفظ وأُعيد احتساب راتب الشهر"), tone: "success" })
    } catch (reason) { setDialogError(reason instanceof Error ? reason.message : tr("تعذر الحفظ")) } finally { setSaving(false) }
  }
  const remove = async (row: any) => {
    if (!(await confirmYesNo(tr("حذف {0} للموظف {1}؟", tr(TYPES[row.leave_type as LeaveType]?.label || ""), row.employee_name)))) return
    const response = await fetch(`/api/hr/employee-leaves?id=${row.id}`, { method: "DELETE" })
    if (response.ok) { await load(); setMessage({ text: tr("تم الحذف وأُعيد احتساب راتب الشهر"), tone: "success" }) }
    else setMessage({ text: (await response.json().catch(() => ({}))).error || tr("تعذر الحذف"), tone: "error" })
  }
  const describe = (row: any) => (row.transactions as any[]).map((item) => `${tr(TRANS_LABEL[item.trans_type] || item.trans_type)} ${fmt(item.quantity)}${item.rate != null ? ` @${fmt(item.rate)}%` : ""} (${String(item.trans_date).slice(5, 7)})`).join(" · ")

  return (
    <>
      <div className={card}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" className={inputClass} value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></div>
          <div><Label>{tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" className={inputClass} value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></div>
          <div><Label>{tr("النوع")}</Label><select className={selectClass} value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}><option value="">{tr("الكل")}</option>{Object.entries(TYPES).map(([key, meta]) => <option key={key} value={key}>{tr(meta.label)}</option>)}</select></div>
          <div className="lg:col-span-2"><ReportMultiChoice label={tr("الموظفون")} options={employeeOptions} selected={filters.employeeIds} onChange={(employeeIds) => setFilters({ ...filters, employeeIds })} placeholder={tr("كل الموظفين")} /></div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {(Object.keys(TYPES) as LeaveType[]).map((type) => <Button key={type} variant={type === "annual" ? "default" : "outline"} size="sm" onClick={() => openForm(undefined, type)}><Plus className="me-1 h-4 w-4" />{tr(TYPES[type].label)}</Button>)}
          <Button variant="outline" size="sm" className="ms-auto" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-1 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>
        </div>
        <p className="mt-2 text-xs text-slate-500">{tr("يجب أن يكون راتب الموظف للشهر مفتوحاً (من «فتح راتب شهر») وغير مغلق أو مصروف — بعد الحفظ يُعاد احتساب الراتب المفتوح فوراً.")}</p>
      </div>
      <Message text={message.text} tone={message.tone} />
      <div className={`${card} max-h-[60vh] overflow-auto p-0`}>
        <table className="w-full min-w-[1000px] text-sm">
          <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <tr>{[tr("النوع"), tr("الموظف"), tr("من"), tr("إلى"), tr("أيام / ساعات"), tr("النسبة"), tr("أثرها على الراتب"), tr("ملاحظات"), ""].map((label, index) => <th key={index} className="px-3 py-2.5 text-start text-xs font-bold">{label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const hourly = TYPES[row.leave_type as LeaveType]?.unit === "hours"
              return (
                <tr key={row.id} className="border-b hover:bg-teal-50/50" onDoubleClick={() => { if (!row.locked) openForm(row) }}>
                  <td className="px-3 py-2"><TypeBadge type={row.leave_type} /></td>
                  <td className="px-3 py-2"><span className="font-mono text-xs text-teal-700">{row.employee_code}</span> <b>{row.employee_name}</b></td>
                  <td className="px-3 py-2 font-mono text-xs" dir="ltr">{row.from_date}{hourly && row.from_time ? ` ${row.from_time}` : ""}</td>
                  <td className="px-3 py-2 font-mono text-xs" dir="ltr">{hourly ? row.to_time || "" : row.to_date}</td>
                  <td className="px-3 py-2 font-mono">{hourly ? `${fmt(row.hours)} ${tr("ساعة")}` : `${fmt(row.days)} ${tr("يوم")}`}</td>
                  <td className="px-3 py-2 font-mono">{row.rate != null ? `${fmt(row.rate)}%` : ""}</td>
                  <td className="max-w-[280px] truncate px-3 py-2 text-xs text-slate-600" title={describe(row)}>{describe(row)}</td>
                  <td className="max-w-[200px] truncate px-3 py-2 text-xs text-slate-500">{row.notes || ""}</td>
                  <td className="whitespace-nowrap px-2 py-2">
                    {row.locked
                      ? <span className="inline-flex items-center gap-1 text-xs text-slate-400" title={tr("دخلت راتباً مغلقاً/مدفوعاً")}><Lock className="h-3.5 w-3.5" />{tr("مدفوع")}</span>
                      : <>
                          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => openForm(row)}><Pencil className="h-3.5 w-3.5" /></Button>
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-rose-600" onClick={() => void remove(row)}><Trash2 className="h-3.5 w-3.5" /></Button>
                        </>}
                  </td>
                </tr>
              )
            })}
            {!rows.length && <tr><td colSpan={9} className="py-14 text-center text-slate-500">{loading ? tr("جاري التحميل...") : tr("لا توجد حركات")}</td></tr>}
          </tbody>
        </table>
      </div>

      <Dialog open={open} onOpenChange={(value) => { if (!saving) setOpen(value) }}>
        <DialogContent dir={appDir()} className="max-w-2xl">
          <DialogHeader className="text-start">
            <DialogTitle>{form.id ? tr("تعديل {0}", tr(TYPES[form.leave_type as LeaveType].label)) : tr(TYPES[form.leave_type as LeaveType].label)}</DialogTitle>
            <DialogDescription>{tr(TYPES[form.leave_type as LeaveType].hint)}</DialogDescription>
          </DialogHeader>
          {!form.id && (
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(TYPES) as LeaveType[]).map((type) => (
                <button key={type} type="button" onClick={() => setForm({ ...form, leave_type: type })}
                  className={`rounded-full px-3 py-1 text-xs font-bold ring-1 transition ${form.leave_type === type ? TYPES[type].tone + " ring-2" : "bg-white text-slate-500 ring-slate-200 hover:bg-slate-50"}`}>{tr(TYPES[type].label)}</button>
              ))}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><Label>{tr("الموظف *")}</Label><select className={selectClass} value={form.employee_id} disabled={Boolean(form.id)} onChange={(e) => setForm({ ...form, employee_id: e.target.value })}><option value="">{tr("اختر الموظف")}</option>{employees.map((row) => <option key={row.id} value={row.id}>{row.employee_code} — {row.full_name}</option>)}</select></div>
            {unit === "days" ? (
              <>
                <div><Label>{tr("من تاريخ *")}</Label><Input type="date" dir="ltr" className={inputClass} value={form.from_date} onChange={(e) => setForm({ ...form, from_date: e.target.value, to_date: form.to_date < e.target.value ? e.target.value : form.to_date })} /></div>
                <div><Label>{tr("إلى تاريخ *")}</Label><Input type="date" dir="ltr" className={inputClass} value={form.to_date} onChange={(e) => setForm({ ...form, to_date: e.target.value })} /></div>
              </>
            ) : (
              <>
                <div><Label>{tr("التاريخ *")}</Label><Input type="date" dir="ltr" className={inputClass} value={form.from_date} onChange={(e) => setForm({ ...form, from_date: e.target.value })} /></div>
                <div className="grid grid-cols-2 gap-2">
                  <div><Label>{tr("من الساعة")}</Label><Input type="time" dir="ltr" className={inputClass} value={form.from_time} onChange={(e) => setForm({ ...form, from_time: e.target.value })} /></div>
                  <div><Label>{tr("إلى الساعة")}</Label><Input type="time" dir="ltr" className={inputClass} value={form.to_time} onChange={(e) => setForm({ ...form, to_time: e.target.value })} /></div>
                </div>
                <div><Label>{tr("عدد الساعات")}</Label><Input type="number" step="0.25" min="0" dir="ltr" className={inputClass} value={form.from_time && form.to_time ? String(computedHours) : form.hours} disabled={Boolean(form.from_time && form.to_time)} onChange={(e) => setForm({ ...form, hours: e.target.value })} /></div>
                {form.leave_type === "overtime" && (
                  <div>
                    <Label>{tr("نسبة العمل الإضافي % *")}</Label>
                    <Input type="number" step="1" min="1" dir="ltr" className={inputClass} value={form.rate} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setForm({ ...form, rate: e.target.value })} />
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {(settings?.overtimeRates || [50, 100, 150, 200]).map((rate) => (
                        <button key={rate} type="button" onClick={() => setForm({ ...form, rate: String(rate) })} className={`rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ${Number(form.rate) === rate ? "bg-emerald-600 text-white ring-emerald-600" : "bg-white text-slate-600 ring-slate-200"}`} dir="ltr">{rate}%</button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
            <div className="sm:col-span-2"><Label>{tr("ملاحظات")}</Label><Input className={inputClass} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          </div>
          {balance && ["annual", "sick", "unpaid"].includes(form.leave_type) && (
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-4">
              <div><p className="text-slate-500">{tr("سنوات الخدمة")}</p><b className="font-mono">{balance.service_years}</b></div>
              {form.leave_type === "annual" && <>
                <div><p className="text-slate-500">{tr("رصيد {0} + مدوّر", balanceYear)}</p><b className="font-mono">{fmt(balance.annual_entitled)} + {fmt(balance.annual_carried)}</b></div>
                <div><p className="text-slate-500">{tr("المستخدم")}</p><b className="font-mono">{fmt(balance.annual_used)}</b></div>
                <div><p className="text-slate-500">{tr("المتبقي")}</p><b className={`font-mono ${balance.annual_remaining <= 0 ? "text-rose-600" : "text-emerald-700"}`}>{fmt(balance.annual_remaining)}</b></div>
              </>}
              {form.leave_type === "sick" && <>
                <div><p className="text-slate-500">{tr("أيام مرضية مستخدمة")}</p><b className="font-mono">{fmt(balance.sick_used)}</b></div>
                <div className="col-span-2"><p className="text-slate-500">{tr("الشرائح")}</p><b className="font-mono text-[11px]" dir="ltr">{(balance.sick_tiers as any[]).map((tier) => `${tier.days}d@${tier.percent}%`).join(" → ")} → {balance.sick_beyond_percent}%</b><p className="text-slate-500">{tr("نسبة خصم اليوم التالي: {0}%", fmt(balance.sick_next_percent))}</p></div>
              </>}
              {form.leave_type === "unpaid" && <div><p className="text-slate-500">{tr("أيام بدون راتب هذه السنة")}</p><b className="font-mono">{fmt(balance.unpaid_used)}</b></div>}
            </div>
          )}
          {dialogError && <Message text={dialogError} tone="error" />}
          <DialogFooter><Button onClick={() => void save()} disabled={saving}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ── الأرصدة ──
function BalancesTab({ employees }: { employees: any[] }) {
  const now = new Date().getFullYear()
  const [year, setYear] = useState(String(now))
  const [employeeIds, setEmployeeIds] = useState<number[]>([])
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: "error" | "success" }>({ text: "", tone: "success" })
  const [edit, setEdit] = useState<any>(null)
  const [editError, setEditError] = useState("")
  const [carryMax, setCarryMax] = useState("")
  const employeeOptions = useMemo(() => employees.map((row) => ({ id: Number(row.id), code: row.employee_code, name: row.full_name })), [employees])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ view: "balances", year })
      if (employeeIds.length) params.set("employee_ids", employeeIds.join(","))
      const response = await fetch(`/api/hr/employee-leaves?${params}`, { cache: "no-store" })
      const data = await response.json().catch(() => null)
      if (!response.ok) { setRows([]); setMessage({ text: data?.error || tr("تعذر تحميل البيانات"), tone: "error" }); return }
      setRows(Array.isArray(data) ? data : [])
    } finally { setLoading(false) }
  }, [year, employeeIds])
  useEffect(() => { void load() }, [load])

  const run = async (body: any, done: (data: any) => string) => {
    setBusy(true); setMessage({ text: "", tone: "success" })
    try { const data = await post(body); await load(); setMessage({ text: done(data), tone: "success" }) }
    catch (reason) { setMessage({ text: reason instanceof Error ? reason.message : tr("تعذر التنفيذ"), tone: "error" }) } finally { setBusy(false) }
  }
  const generate = async () => {
    const overwrite = await confirmYesNo(tr("إعادة احتساب رصيد الإجازة السنوية للموظفين الذين لهم رصيد مخزّن لسنة {0}؟ (لا = توليد الناقص فقط)", year))
    await run({ action: "generate-balances", year: Number(year), overwrite }, (data) => tr("تم توليد/تحديث {0} رصيد", String(data.count ?? 0)))
  }
  const carry = async () => {
    if (!(await confirmYesNo(tr("تدوير المتبقي من رصيد {0} إلى {1}؟ (يستبدل المدوّر الحالي)", String(Number(year) - 1), year)))) return
    await run({ action: "carry-over", year: Number(year), max_days: carryMax }, (data) => tr("تم تدوير الرصيد لـ {0} موظف", String(data.count ?? 0)))
  }
  const saveEdit = async () => {
    setBusy(true); setEditError("")
    try { await post({ action: "save-balance", year: Number(year), ...edit }); setEdit(null); await load(); setMessage({ text: tr("تم الحفظ"), tone: "success" }) }
    catch (reason) { setEditError(reason instanceof Error ? reason.message : tr("تعذر الحفظ")) } finally { setBusy(false) }
  }
  const years = Array.from({ length: 7 }, (_, index) => now + 1 - index)

  return (
    <>
      <div className={card}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div><Label>{tr("السنة")}</Label><select className={selectClass} value={year} onChange={(e) => setYear(e.target.value)}>{years.map((item) => <option key={item} value={item}>{item}</option>)}</select></div>
          <div className="lg:col-span-2"><ReportMultiChoice label={tr("الموظفون")} options={employeeOptions} selected={employeeIds} onChange={setEmployeeIds} placeholder={tr("كل الموظفين")} /></div>
          <div><Label>{tr("حد أقصى للتدوير (أيام)")}</Label><Input type="number" min="0" dir="ltr" className={inputClass} value={carryMax} onChange={(e) => setCarryMax(e.target.value)} /></div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void generate()} disabled={busy}><Wand2 className="me-1 h-4 w-4" />{tr("توليد أرصدة السنة")}</Button>
          <Button size="sm" variant="outline" onClick={() => void carry()} disabled={busy}><CalendarClock className="me-1 h-4 w-4" />{tr("تدوير المتبقي من السنة السابقة")}</Button>
          <Button size="sm" variant="outline" className="ms-auto" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-1 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>
        </div>
        <p className="mt-2 text-xs text-slate-500">{tr("الرصيد السنوي حسب سنوات الخدمة في بداية السنة. يُثبَّت رصيد الموظف عند توليده أو عند أول إجازة، ويمكن تعديله أو تعديل شرائح المرضية لموظف بعينه.")}</p>
      </div>
      <Message text={message.text} tone={message.tone} />
      <div className={`${card} max-h-[62vh] overflow-auto p-0`}>
        <table className="w-full min-w-[1150px] text-sm">
          <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <tr>{[tr("الموظف"), tr("تاريخ التعيين"), tr("سنوات الخدمة"), tr("الرصيد السنوي"), tr("المدوّر"), tr("المستخدم"), tr("المتبقي"), tr("مرضية مستخدمة"), tr("خصم اليوم المرضي التالي"), tr("بدون راتب"), tr("مغادرة خاصة (س)"), tr("مغادرة رسمية (س)"), tr("إضافي (س)"), ""].map((label, index) => <th key={index} className="px-3 py-2.5 text-start text-xs font-bold">{label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b hover:bg-teal-50/50">
                <td className="px-3 py-2"><span className="font-mono text-xs text-teal-700">{row.employee_code}</span> <b>{row.full_name}</b></td>
                <td className="px-3 py-2 font-mono text-xs">{String(row.hire_date || "").slice(0, 10)}</td>
                <td className="px-3 py-2 font-mono">{row.service_years}</td>
                <td className="px-3 py-2 font-mono">{fmt(row.annual_entitled)}{!row.annual_stored && <span className="ms-1 text-[10px] text-slate-400" title={tr("محسوب — غير مثبّت بعد")}>*</span>}</td>
                <td className="px-3 py-2 font-mono">{fmt(row.annual_carried)}</td>
                <td className="px-3 py-2 font-mono">{fmt(row.annual_used)}</td>
                <td className={`px-3 py-2 font-mono font-bold ${row.annual_remaining < 0 ? "text-rose-600" : "text-emerald-700"}`}>{fmt(row.annual_remaining)}</td>
                <td className="px-3 py-2 font-mono">{fmt(row.sick_used)}</td>
                <td className="px-3 py-2 font-mono">{fmt(row.sick_next_percent)}%</td>
                <td className="px-3 py-2 font-mono">{fmt(row.unpaid_used)}</td>
                <td className="px-3 py-2 font-mono">{fmt(row.private_departure_hours)}</td>
                <td className="px-3 py-2 font-mono">{fmt(row.official_departure_hours)}</td>
                <td className="px-3 py-2 font-mono">{fmt(row.overtime_hours)}</td>
                <td className="whitespace-nowrap px-2 py-2">
                  <Button size="sm" variant="ghost" className="h-7 px-2" title={tr("تعديل الرصيد السنوي")} onClick={() => { setEditError(""); setEdit({ employee_id: row.id, name: row.full_name, balance_type: "annual", entitled_days: row.annual_entitled, carried_days: row.annual_carried, notes: row.annual_notes }) }}><Pencil className="h-3.5 w-3.5" /></Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-emerald-700" title={tr("شرائح المرضية لهذا الموظف")} onClick={() => { setEditError(""); setEdit({ employee_id: row.id, name: row.full_name, balance_type: "sick", sick_tiers: row.sick_tiers, sick_beyond_percent: row.sick_beyond_percent }) }}>%</Button>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={14} className="py-14 text-center text-slate-500">{loading ? tr("جاري التحميل...") : tr("لا يوجد موظفون")}</td></tr>}
          </tbody>
        </table>
      </div>

      <Dialog open={Boolean(edit)} onOpenChange={(value) => { if (!value && !busy) setEdit(null) }}>
        <DialogContent dir={appDir()} className="max-w-lg">
          <DialogHeader className="text-start">
            <DialogTitle>{edit?.balance_type === "sick" ? tr("شرائح الإجازة المرضية — {0}", edit?.name || "") : tr("رصيد الإجازة السنوية — {0}", edit?.name || "")}</DialogTitle>
            <DialogDescription>{tr("سنة {0}", year)}</DialogDescription>
          </DialogHeader>
          {edit?.balance_type === "annual" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label>{tr("الرصيد السنوي (أيام)")}</Label><Input type="number" step="0.5" min="0" dir="ltr" className={inputClass} value={edit.entitled_days} onChange={(e) => setEdit({ ...edit, entitled_days: e.target.value })} /></div>
              <div><Label>{tr("المدوّر من سنوات سابقة")}</Label><Input type="number" step="0.5" dir="ltr" className={inputClass} value={edit.carried_days} onChange={(e) => setEdit({ ...edit, carried_days: e.target.value })} /></div>
              <div className="sm:col-span-2"><Label>{tr("ملاحظات")}</Label><Input className={inputClass} value={edit.notes || ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></div>
            </div>
          )}
          {edit?.balance_type === "sick" && <SickTiersEditor tiers={edit.sick_tiers} beyond={edit.sick_beyond_percent} onChange={(sick_tiers, sick_beyond_percent) => setEdit({ ...edit, sick_tiers, sick_beyond_percent })} />}
          {editError && <Message text={editError} tone="error" />}
          <DialogFooter><Button onClick={() => void saveEdit()} disabled={busy}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function SickTiersEditor({ tiers, beyond, onChange }: { tiers: Array<{ days: number | string; percent: number | string }>; beyond: number | string; onChange: (tiers: any[], beyond: any) => void }) {
  let start = 0
  return (
    <div className="space-y-2">
      {tiers.map((tier, index) => {
        const from = start + 1
        start += Number(tier.days) || 0
        return (
          <div key={index} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
            <div><Label className="text-xs">{tr("الشريحة {0}: أيام", String(index + 1))}</Label><Input type="number" min="1" dir="ltr" className={inputClass} value={tier.days} onChange={(e) => onChange(tiers.map((item, i) => (i === index ? { ...item, days: e.target.value } : item)), beyond)} /></div>
            <div><Label className="text-xs">{tr("نسبة الخصم %")}</Label><Input type="number" min="0" max="100" dir="ltr" className={inputClass} value={tier.percent} onChange={(e) => onChange(tiers.map((item, i) => (i === index ? { ...item, percent: e.target.value } : item)), beyond)} /></div>
            <p className="pb-2.5 text-xs text-slate-500" dir="ltr">{tr("اليوم {0} – {1}", String(from), String(start))}</p>
            <Button type="button" size="sm" variant="ghost" className="mb-1 h-8 px-2 text-rose-600" onClick={() => onChange(tiers.filter((_, i) => i !== index), beyond)}><X className="h-4 w-4" /></Button>
          </div>
        )
      })}
      <div className="flex flex-wrap items-end gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([...tiers, { days: 14, percent: 100 }], beyond)}><Plus className="me-1 h-4 w-4" />{tr("إضافة شريحة")}</Button>
        <div className="w-44"><Label className="text-xs">{tr("بعد اليوم {0}: نسبة الخصم %", String(start))}</Label><Input type="number" min="0" max="100" dir="ltr" className={inputClass} value={beyond} onChange={(e) => onChange(tiers, e.target.value)} /></div>
      </div>
    </div>
  )
}

// ── الإعدادات ──
function SettingsTab({ settings, onSaved }: { settings: Settings | null; onSaved: (settings: Settings) => void }) {
  const [form, setForm] = useState<any>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: "error" | "success" }>({ text: "", tone: "success" })
  useEffect(() => { if (settings) setForm({ ...settings, overtimeRatesText: settings.overtimeRates.join(", ") }) }, [settings])
  if (!form) return <div className={`${card} py-10 text-center text-slate-500`}>{tr("جاري التحميل...")}</div>
  const save = async () => {
    setSaving(true); setMessage({ text: "", tone: "success" })
    try {
      const data = await post({ action: "save-settings", settings: { ...form, overtimeRates: String(form.overtimeRatesText || "").split(/[,\s،]+/).map(Number).filter((rate: number) => rate > 0) } })
      onSaved(data); setMessage({ text: tr("تم حفظ الإعدادات — تسري على الأرصدة غير المثبّتة والحركات الجديدة"), tone: "success" })
    } catch (reason) { setMessage({ text: reason instanceof Error ? reason.message : tr("تعذر الحفظ"), tone: "error" }) } finally { setSaving(false) }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className={card}>
        <h3 className="mb-1 font-bold">{tr("رصيد الإجازة السنوية حسب سنوات الخدمة")}</h3>
        <p className="mb-3 text-xs text-slate-500">{tr("كل شريحة تبدأ من عدد سنوات خدمة مكتملة في بداية السنة.")}</p>
        {form.annualTiers.map((tier: any, index: number) => (
          <div key={index} className="mb-2 grid grid-cols-[1fr_1fr_auto] items-end gap-2">
            <div><Label className="text-xs">{tr("من سنوات خدمة")}</Label><Input type="number" min="0" dir="ltr" className={inputClass} value={tier.from_years} onChange={(e) => setForm({ ...form, annualTiers: form.annualTiers.map((item: any, i: number) => (i === index ? { ...item, from_years: e.target.value } : item)) })} /></div>
            <div><Label className="text-xs">{tr("أيام الإجازة السنوية")}</Label><Input type="number" min="0" dir="ltr" className={inputClass} value={tier.days} onChange={(e) => setForm({ ...form, annualTiers: form.annualTiers.map((item: any, i: number) => (i === index ? { ...item, days: e.target.value } : item)) })} /></div>
            <Button type="button" size="sm" variant="ghost" className="mb-1 h-8 px-2 text-rose-600" onClick={() => setForm({ ...form, annualTiers: form.annualTiers.filter((_: any, i: number) => i !== index) })}><X className="h-4 w-4" /></Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={() => setForm({ ...form, annualTiers: [...form.annualTiers, { from_years: 10, days: 21 }] })}><Plus className="me-1 h-4 w-4" />{tr("إضافة شريحة")}</Button>
        <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.allowNegativeAnnual} onChange={(e) => setForm({ ...form, allowNegativeAnnual: e.target.checked })} />{tr("السماح بتجاوز رصيد الإجازة السنوية")}</label>
      </div>
      <div className={card}>
        <h3 className="mb-1 font-bold">{tr("شرائح الإجازة المرضية (لكل سنة)")}</h3>
        <p className="mb-3 text-xs text-slate-500">{tr("نسبة الخصم من أجر اليوم حسب ترتيب يوم المرضية في السنة.")}</p>
        <SickTiersEditor tiers={form.sickTiers} beyond={form.sickBeyondPercent} onChange={(sickTiers, sickBeyondPercent) => setForm({ ...form, sickTiers, sickBeyondPercent })} />
      </div>
      <div className={card}>
        <h3 className="mb-3 font-bold">{tr("احتساب أيام الإجازة")}</h3>
        <Label className="text-xs">{tr("أيام العطلة الأسبوعية (لا تُحسب من الإجازة)")}</Label>
        <div className="mb-3 mt-1 flex flex-wrap gap-3">
          {WEEK_DAYS.map((day, index) => (
            <label key={index} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={form.weekendDays.includes(index)} onChange={(e) => setForm({ ...form, weekendDays: e.target.checked ? [...form.weekendDays, index] : form.weekendDays.filter((item: number) => item !== index) })} />{tr(day)}</label>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.excludeHolidays} onChange={(e) => setForm({ ...form, excludeHolidays: e.target.checked })} />{tr("عدم احتساب العطل الرسمية من أيام الإجازة")}</label>
      </div>
      <div className={card}>
        <h3 className="mb-3 font-bold">{tr("العمل الإضافي")}</h3>
        <Label className="text-xs">{tr("النسب المقترحة % (مفصولة بفاصلة)")}</Label>
        <Input dir="ltr" className={inputClass} value={form.overtimeRatesText} onChange={(e) => setForm({ ...form, overtimeRatesText: e.target.value })} />
        <p className="mt-2 text-xs text-slate-500">{tr("قيمة الإضافي = الساعات × (الراتب الأساسي ÷ أيام الشهر ÷ ساعات اليوم) × النسبة. أيام الشهر وساعات اليوم من إعدادات حركات الدوام.")}</p>
      </div>
      <div className="lg:col-span-2">
        <Message text={message.text} tone={message.tone} />
        <Button className="mt-2" onClick={() => void save()} disabled={saving}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ الإعدادات")}</Button>
      </div>
    </div>
  )
}

export function EmployeeLeavesPage() {
  const [tab, setTab] = useState<"leaves" | "balances" | "settings">("leaves")
  const [employees, setEmployees] = useState<any[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  useEffect(() => {
    fetch("/api/hr/lookups", { cache: "no-store" }).then((r) => r.json()).then((data) => setEmployees(data.employees || [])).catch(() => undefined)
    fetch("/api/hr/employee-leaves?settings=1", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((data) => { if (data && !data.error) setSettings(data) }).catch(() => undefined)
  }, [])
  const tabs = [["leaves", tr("الحركات")], ["balances", tr("أرصدة الإجازات")], ["settings", tr("الإعدادات")]] as const
  return (
    <HrPage title={tr("الإجازات والمغادرات والعمل الإضافي")} subtitle={tr("إجازات سنوية ومرضية وبدون راتب، مغادرات خاصة ورسمية، وعمل إضافي بنسبة — تدخل راتب الشهر المفتوح")}>
      <div className="flex gap-1 border-b border-slate-200">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-bold transition ${tab === key ? "border-emerald-600 text-emerald-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>{label}</button>
        ))}
      </div>
      {tab === "leaves" && <LeavesTab employees={employees} settings={settings} />}
      {tab === "balances" && <BalancesTab employees={employees} />}
      {tab === "settings" && <SettingsTab settings={settings} onSaved={setSettings} />}
    </HrPage>
  )
}
