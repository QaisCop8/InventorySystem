"use client"

import { tr } from "@/lib/i18n"
import { readJsonResponse } from "@/lib/read-json-response"
import { useEffect, useMemo, useState } from "react"
import { CalendarCheck2, Loader2, Printer, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import Dropdown from "@/components/common/FocusDropdown"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { openSectionInNewTab } from "@/lib/new-tab-handoff"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { ReportGrid } from "@/components/reports/report-grid"
import { ReportMultiChoice } from "@/components/reports/account-statement-report"

// أرصدة إجازات الموظفين — /api/hr/employee-leaves?view=balances&report=1 (lib/employee-leaves.ts)
const fmt = (value: unknown, digits = 2) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: digits })

export function EmployeeLeaveBalancesReport() {
  const now = new Date().getFullYear()
  const [year, setYear] = useState(now)
  const [departmentId, setDepartmentId] = useState<number | null>(null)
  const [employeeIds, setEmployeeIds] = useState<number[]>([])
  const [onlyRemaining, setOnlyRemaining] = useState(false)
  const [lookups, setLookups] = useState<{ employees: any[]; departments: any[] }>({ employees: [], departments: [] })
  const [rows, setRows] = useState<any[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [resultSearch, setResultSearch] = useState("")

  useEffect(() => {
    fetch("/api/hr/lookups", { cache: "no-store" }).then((r) => r.json()).then((data) => setLookups({ employees: data.employees || [], departments: data.departments || [] })).catch(() => undefined)
  }, [])
  const employeeOptions = useMemo(() => lookups.employees
    .filter((row) => !departmentId || Number(row.department_id) === departmentId)
    .map((row) => ({ id: Number(row.id), code: row.employee_code, name: row.full_name })), [lookups.employees, departmentId])

  const loadReport = async () => {
    setLoading(true); setError("")
    try {
      const params = new URLSearchParams({ view: "balances", report: "1", year: String(year) })
      if (departmentId) params.set("department_id", String(departmentId))
      if (employeeIds.length) params.set("employee_ids", employeeIds.join(","))
      const response = await fetch(`/api/hr/employee-leaves?${params}`, { cache: "no-store" })
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل أرصدة الإجازات"))
      setRows(Array.isArray(body) ? body : [])
    } catch (cause) {
      setRows(null); setError(cause instanceof Error ? cause.message : tr("تعذر تحميل أرصدة الإجازات"))
    } finally { setLoading(false) }
  }

  const shown = useMemo(() => {
    let list = rows || []
    if (onlyRemaining) list = list.filter((row) => Number(row.annual_remaining) > 0)
    const term = resultSearch.trim().toLowerCase()
    return term ? list.filter((row) => `${row.employee_code} ${row.full_name} ${row.department_name || ""} ${row.job_name || ""}`.toLowerCase().includes(term)) : list
  }, [rows, onlyRemaining, resultSearch])
  const totals = useMemo(() => shown.reduce((acc, row) => ({
    entitled: acc.entitled + Number(row.annual_entitled || 0) + Number(row.annual_carried || 0),
    used: acc.used + Number(row.annual_used || 0),
    remaining: acc.remaining + Number(row.annual_remaining || 0),
    sick: acc.sick + Number(row.sick_used || 0),
  }), { entitled: 0, used: 0, remaining: 0, sick: 0 }), [shown])
  const years = Array.from({ length: 7 }, (_, index) => now + 1 - index)

  return <ReportPage loading={loading}>
    <ReportHeader icon={CalendarCheck2} category={tr("الموظفين والرواتب")} title={tr("أرصدة إجازات الموظفين")}
      description={tr("رصيد الإجازة السنوية والمستخدم والمتبقي، والإجازات المرضية وشريحتها، والمغادرات والعمل الإضافي لكل موظف في السنة")}
      actions={<Button className="bg-white text-slate-900 hover:bg-slate-100" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!shown.length}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>} />
    <ReportFilters>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div><Label>{tr("السنة")}</Label><Dropdown value={year} options={years.map((item) => ({ label: String(item), value: item }))} optionLabel="label" optionValue="value" onChange={(event: any) => setYear(Number(event.value))} className="w-full" aria-label={tr("السنة")} /></div>
        <div><Label>{tr("القسم")}</Label><Dropdown value={departmentId} showClear options={lookups.departments.map((row) => ({ label: row.department_name, value: Number(row.id) }))} optionLabel="label" optionValue="value" placeholder={tr("كل الأقسام")} onChange={(event: any) => { setDepartmentId(event.value ? Number(event.value) : null); setEmployeeIds([]) }} className="w-full" aria-label={tr("القسم")} /></div>
        <div className="xl:col-span-2"><ReportMultiChoice label={tr("الموظفون")} options={employeeOptions} selected={employeeIds} onChange={setEmployeeIds} placeholder={tr("كل الموظفين")} /></div>
        <div><label className="flex items-center gap-2 text-sm"><Checkbox checked={onlyRemaining} onCheckedChange={(value) => setOnlyRemaining(value === true)} />{tr("من لديهم رصيد سنوي متبقٍ فقط")}</label></div>
      </div>
      <div className="report-filter-actions">
        <Button data-report-apply onClick={() => void loadReport()} disabled={loading}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض التقرير")}</Button>
      </div>
    </ReportFilters>
    {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    <section className="grid shrink-0 grid-cols-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-4">
      <ReportSummaryCard label={tr("إجمالي الرصيد السنوي + المدوّر")}>{fmt(totals.entitled)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("المستخدم من السنوية")}>{fmt(totals.used)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("المتبقي من السنوية")} highlight>{fmt(totals.remaining)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("أيام مرضية")}>{fmt(totals.sick)}</ReportSummaryCard>
    </section>
    <section className="report-results">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div><h2 className="font-bold">{tr("أرصدة إجازات سنة")} <span dir="ltr">{year}</span></h2><p className="text-xs text-muted-foreground">{shown.length.toLocaleString("en-US")}{tr(" موظف")}</p></div>
        <div className="relative w-full sm:w-80"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={resultSearch} onChange={(event) => setResultSearch(event.target.value)} placeholder={tr("ابحث داخل النتائج...")} className="rounded-xl bg-muted/40 ps-9" /></div>
      </div>
      <ReportGrid rows={shown} exportFileName={tr("أرصدة إجازات الموظفين")} emptyText={loading ? undefined : rows ? tr("لا توجد نتائج لعرضها") : tr("اختر الفلاتر ثم اضغط عرض التقرير")}
        onRowDoubleClick={() => openSectionInNewTab("employee-leaves", {})}
        columns={[
          { key: "employee_code", label: tr("رقم الموظف"), width: 120, render: (row: any) => <span className="font-mono font-bold text-teal-700" dir="ltr">{row.employee_code}</span> },
          { key: "full_name", label: tr("الموظف"), width: "*", minWidth: 200 },
          { key: "department_name", label: tr("القسم"), width: 130 },
          { key: "hire_date", label: tr("تاريخ التعيين"), width: 110, value: (row: any) => String(row.hire_date || "").slice(0, 10) },
          { key: "service_years", label: tr("سنوات الخدمة"), type: "number", width: 100, decimals: 0 },
          { key: "annual_entitled", label: tr("الرصيد السنوي"), type: "number", width: 110, total: true },
          { key: "annual_carried", label: tr("المدوّر"), type: "number", width: 90, total: true },
          { key: "annual_used", label: tr("المستخدم"), type: "number", width: 100, total: true },
          { key: "annual_remaining", label: tr("المتبقي"), type: "number", width: 100, total: true, render: (row: any) => <span className={`font-bold tabular-nums ${Number(row.annual_remaining) < 0 ? "text-rose-600" : "text-emerald-700"}`}>{fmt(row.annual_remaining)}</span> },
          { key: "sick_used", label: tr("أيام مرضية"), type: "number", width: 100, total: true },
          { key: "sick_next_percent", label: tr("خصم اليوم المرضي التالي %"), type: "number", width: 140, decimals: 0 },
          { key: "unpaid_used", label: tr("بدون راتب (يوم)"), type: "number", width: 110, total: true },
          { key: "private_departure_hours", label: tr("مغادرة خاصة (ساعة)"), type: "number", width: 130, total: true },
          { key: "official_departure_hours", label: tr("مغادرة رسمية (ساعة)"), type: "number", width: 130, total: true },
          { key: "overtime_hours", label: tr("عمل إضافي (ساعة)"), type: "number", width: 120, total: true },
        ]} />
    </section>
  </ReportPage>
}
