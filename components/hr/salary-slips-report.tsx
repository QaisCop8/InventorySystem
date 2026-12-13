"use client"

import { tr } from "@/lib/i18n"
import { readJsonResponse } from "@/lib/read-json-response"
import { useEffect, useMemo, useRef, useState } from "react"
import { FileText, Loader2, MessageCircle, Printer, Search, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import Dropdown from "@/components/common/FocusDropdown"
import { loadReportPrintSettings, printInFrame } from "@/lib/voucher-print/report-print"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportMultiChoice } from "@/components/reports/account-statement-report"
import { waNumber } from "@/components/reports/report-share-button"
import { useReportAccess } from "@/components/auth/use-report-access"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { logReportAudit } from "@/lib/audit-client"
import { reportPdfBlob } from "@/lib/report-pdf"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { appDir } from "@/lib/i18n"

// طباعة كشف الراتب — قسيمة لكل موظف (صفحة مستقلة عند الطباعة): /api/hr/salary-slips
// التنسيق في SLIP_CSS نفسه للشاشة ولإطار الطباعة (الإطار لا يحمل Tailwind).

const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num = (value: unknown) => { const n = Number(value) || 0; return Number.isInteger(n) ? String(n) : n.toFixed(2) }
const thisMonth = () => new Date().toISOString().slice(0, 7)
const SALARY_TYPE: Record<string, string> = { monthly: "شهري", daily: "يومي", hourly: "بالساعة" }
const STATE: Record<string, { label: string; tone: string }> = {
  open: { label: "مفتوح", tone: "open" }, closed: { label: "مغلق", tone: "closed" }, paid: { label: "مغلق ومنفّذ قيده", tone: "closed" },
  estimate: { label: "تقديري — لم يُفتح راتب الشهر", tone: "estimate" }, none: { label: "لا توجد بيانات راتب", tone: "estimate" },
}

const SLIP_CSS = `
.slip-root .slip{direction:rtl;font-family:"IBM Plex Sans Arabic",Tahoma,Arial,sans-serif;color:#0f172a;background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:14px 16px;margin:0 0 16px;font-size:11.5px;line-height:1.45}
.slip-root .slip h2{margin:0;font-size:16px}
.slip-root .slip .head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;border-bottom:2px solid #0f172a;padding-bottom:8px;margin-bottom:8px}
.slip-root .slip .company{font-weight:700;font-size:13px}
.slip-root .slip .muted{color:#64748b}
.slip-root .slip .badge{display:inline-block;border-radius:999px;padding:1px 9px;font-size:10.5px;font-weight:700;border:1px solid}
.slip-root .slip .badge.open{color:#1d4ed8;border-color:#93c5fd;background:#eff6ff}
.slip-root .slip .badge.closed{color:#047857;border-color:#6ee7b7;background:#ecfdf5}
.slip-root .slip .badge.estimate{color:#b45309;border-color:#fcd34d;background:#fffbeb}
.slip-root .slip .info{display:grid;grid-template-columns:repeat(4,1fr);gap:4px 14px;margin-bottom:10px}
.slip-root .slip .info b{font-weight:600}
.slip-root .slip .grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:10px}
.slip-root .slip table{width:100%;border-collapse:collapse}
.slip-root .slip th,.slip-root .slip td{border:1px solid #e2e8f0;padding:3px 6px;text-align:start;vertical-align:top}
.slip-root .slip th{background:#f1f5f9;font-weight:700;font-size:10.5px}
.slip-root .slip td.n,.slip-root .slip th.n{text-align:end;direction:ltr;font-variant-numeric:tabular-nums;white-space:nowrap}
.slip-root .slip tr.off td{background:#f8fafc;color:#94a3b8}
.slip-root .slip tr.mark td{background:#fefce8}
.slip-root .slip tfoot td{font-weight:700;background:#f8fafc}
.slip-root .slip .net{font-size:14px;font-weight:800;background:#0f172a!important;color:#fff}
.slip-root .slip .section{font-weight:700;margin:8px 0 4px;font-size:12px}
.slip-root .slip .ded{color:#be123c}.slip .ear{color:#047857}
.slip-root .slip .sign{display:flex;justify-content:space-between;margin-top:18px;padding-top:6px}
.slip-root .slip .sign span{border-top:1px dashed #94a3b8;padding-top:4px;min-width:160px;text-align:center}
.slip-root .slip table thead{background:none;color:inherit}
.slip-root .slip tbody tr,.slip-root .slip tbody tr:hover{background:transparent}
.slip-root .slip th{color:#0f172a;padding:3px 6px;border-bottom:1px solid #e2e8f0}
.slip-root .slip td{padding:3px 6px}
.slip-root .slip .warn{margin:0 0 8px;padding:6px 10px;border-radius:8px;background:#fff7ed;color:#9a3412;border:1px solid #fed7aa;font-weight:600}
`
const SECTION = "salary-slips-report"
const PDF_CSS = `body{margin:0;background:#fff}.slip-root .slip{border:none;border-radius:0;padding:0;margin:0}`
/** قسيمة موظف واحد كـPDF (A4) من نفس عنصر الشاشة. */
async function slipPdf(element: HTMLElement, title: string) {
  const html = `<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><title>${title}</title><style>${SLIP_CSS}${PDF_CSS}</style></head><body><div class="slip-root">${element.outerHTML}</div></body></html>`
  return reportPdfBlob({ html, title, landscape: false, paper: { widthMm: 210, heightMm: 297 }, margins: { top: 9, right: 9, bottom: 9, left: 9 } } as any)
}
const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url; link.download = filename
  document.body.appendChild(link); link.click(); link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
const PRINT_CSS = `@page{size:A4;margin:9mm}body{margin:0}.slip-root .slip{border:none;border-radius:0;padding:0;margin:0;page-break-after:always;break-after:page}.slip-root .slip:last-child{page-break-after:auto;break-after:auto}.slip-root .slip tr{break-inside:avoid}`

function Slip({ slip, year, month, company, showDays }: { slip: any; year: number; month: number; company: string; showDays: boolean }) {
  const e = slip.employee
  const pay = slip.pay
  const state = STATE[slip.state] || STATE.none
  const byWork = ["daily", "hourly"].includes(e.salary_type)
  const lb = slip.leave_balance
  const attendanceLines = (pay?.attendance_details || []) as any[]
  return (
    <div className="slip" data-employee-id={e.id}>
      <div className="head">
        <div>
          <div className="company">{company}</div>
          <h2>{tr("كشف راتب شهر")} <span dir="ltr">{String(month).padStart(2, "0")}/{year}</span></h2>
        </div>
        <span className={`badge ${state.tone}`}>{tr(state.label)}</span>
      </div>
      {slip.warning && <div className="warn">{tr(slip.warning)}</div>}
      <div className="info">
        <div><span className="muted">{tr("الموظف")}: </span><b>{e.employee_code} — {e.full_name}</b></div>
        <div><span className="muted">{tr("القسم")}: </span><b>{e.department_name || ""}</b></div>
        <div><span className="muted">{tr("الوظيفة")}: </span><b>{e.job_name || ""}</b></div>
        <div><span className="muted">{tr("تاريخ التعيين")}: </span><b dir="ltr">{String(e.hire_date || "").slice(0, 10)}</b></div>
        <div><span className="muted">{tr("نوع الراتب")}: </span><b>{tr(SALARY_TYPE[e.salary_type] || "شهري")}</b></div>
        {byWork && <div><span className="muted">{e.salary_type === "hourly" ? tr("أجر الساعة") : tr("أجر اليوم")}: </span><b dir="ltr">{money(pay?.pay_rate)}</b></div>}
        {byWork && <div><span className="muted">{e.salary_type === "hourly" ? tr("ساعات العمل") : tr("أيام العمل")}: </span><b dir="ltr">{num(e.salary_type === "hourly" ? pay?.worked_hours : pay?.worked_days)}</b></div>}
        <div><span className="muted">{tr("العملة")}: </span><b>{e.currency_name || ""}</b></div>
      </div>

      <div className="grid2">
        <table>
          <thead><tr><th>{tr("بنود الراتب")}</th><th className="n">{tr("المبلغ")}</th></tr></thead>
          <tbody>
            {(slip.items as any[]).map((item, index) => <tr key={index}><td>{item.name}{item.kind === "deduction" ? ` (${tr("خصم")})` : item.kind === "basic" ? ` (${tr("أساسي")})` : ""}</td><td className={`n ${item.kind === "deduction" ? "ded" : ""}`}>{money(item.amount)}</td></tr>)}
            {attendanceLines.map((line, index) => <tr key={`a${index}`}><td>{line.label} <span className="muted" dir="ltr">({num(line.quantity)})</span></td><td className={`n ${line.kind === "deduction" ? "ded" : "ear"}`}>{line.kind === "deduction" ? "-" : "+"}{money(line.amount)}</td></tr>)}
          </tbody>
        </table>
        <table>
          <tbody>
            <tr><td>{tr("الراتب الأساسي")}</td><td className="n">{money(pay?.basic_salary)}</td></tr>
            <tr><td>{tr("الإضافات")}</td><td className="n ear">{money(pay?.earnings)}</td></tr>
            <tr><td>{tr("الخصومات")}</td><td className="n ded">{money(pay?.deductions)}</td></tr>
            <tr><td>{tr("إجمالي الراتب")}</td><td className="n">{money(pay?.total_salary)}</td></tr>
            <tr><td>{tr("ضريبة الدخل")}</td><td className="n ded">{money(pay?.income_tax)}</td></tr>
            {Number(pay?.advance_deductions) > 0 && <tr><td>{tr("قسط السلف")}</td><td className="n ded">{money(pay?.advance_deductions)}</td></tr>}
            {Number(pay?.loan_deductions) > 0 && <tr><td>{tr("قسط القروض")}</td><td className="n ded">{money(pay?.loan_deductions)}</td></tr>}
            {Number(pay?.cash_deductions) > 0 && <tr><td>{tr("خصم نقدي")}</td><td className="n ded">{money(pay?.cash_deductions)}</td></tr>}
            <tr><td className="net">{tr("صافي الراتب")}</td><td className="n net">{money(pay?.net_salary)}</td></tr>
          </tbody>
        </table>
      </div>

      <div className="grid2">
        <div>
          <div className="section">{tr("أرصدة الإجازات لسنة {0}", String(year))}</div>
          <table>
            <thead><tr><th>{tr("البند")}</th><th className="n">{tr("الرصيد")}</th><th className="n">{tr("المستخدم")}</th><th className="n">{tr("المتبقي")}</th></tr></thead>
            <tbody>
              <tr><td>{tr("إجازة سنوية")}{Number(lb?.annual_carried) ? ` (+${num(lb.annual_carried)} ${tr("مدوّر")})` : ""}</td><td className="n">{num(Number(lb?.annual_entitled || 0) + Number(lb?.annual_carried || 0))}</td><td className="n">{num(lb?.annual_used)}</td><td className="n">{num(lb?.annual_remaining)}</td></tr>
              <tr><td>{tr("إجازة مرضية")} <span className="muted">({tr("خصم اليوم التالي {0}%", num(lb?.sick_next_percent))})</span></td><td className="n">{num((lb?.sick_tiers || []).reduce((sum: number, tier: any) => sum + Number(tier.days), 0))}</td><td className="n">{num(lb?.sick_used)}</td><td className="n"></td></tr>
              <tr><td>{tr("إجازة بدون راتب")}</td><td className="n"></td><td className="n">{num(lb?.unpaid_used)}</td><td className="n"></td></tr>
              <tr><td>{tr("مغادرات خاصة / رسمية (ساعة)")}</td><td className="n"></td><td className="n">{num(lb?.private_departure_hours)} / {num(lb?.official_departure_hours)}</td><td className="n"></td></tr>
            </tbody>
          </table>
        </div>
        <div>
          <div className="section">{tr("السلف والقروض والخصم النقدي")}</div>
          <table>
            <thead><tr><th>{tr("النوع")}</th><th className="n">{tr("الإجمالي")}</th><th className="n">{tr("المسدد")}</th><th className="n">{tr("قسط الشهر")}</th><th className="n">{tr("المتبقي")}</th></tr></thead>
            <tbody>
              {(slip.loans as any[]).map((row) => <tr key={row.type}><td>{tr(row.label)}</td><td className="n">{money(row.total)}</td><td className="n">{money(row.paid)}</td><td className="n">{money(row.this_month)}</td><td className="n ded">{money(row.remaining)}</td></tr>)}
              {!slip.loans.length && <tr><td colSpan={5} className="muted">{tr("لا توجد سلف أو قروض")}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {showDays && <>
        <div className="section">{tr("الحضور والانصراف اليومي")}</div>
        <table>
          <thead><tr><th>{tr("التاريخ")}</th><th>{tr("اليوم")}</th><th className="n">{tr("دخول")}</th><th className="n">{tr("خروج")}</th><th className="n">{tr("الساعات")}</th><th className="n">{tr("إضافي")}</th><th className="n">{tr("تأخير (د)")}</th><th>{tr("الحالة")}</th><th>{tr("إجازات وحركات اليوم")}</th></tr></thead>
          <tbody>
            {(slip.daily as any[]).map((day) => (
              <tr key={day.date} className={day.notes.length ? "mark" : !day.check_in && (day.holiday || day.status === "يوم راحة") ? "off" : ""}>
                <td className="n">{day.date.slice(8)}/{day.date.slice(5, 7)}</td>
                <td>{tr(day.weekday)}</td>
                <td className="n">{day.check_in}</td>
                <td className="n">{day.check_out}</td>
                <td className="n">{day.worked_hours ? num(day.worked_hours) : ""}</td>
                <td className="n">{day.overtime_hours ? num(day.overtime_hours) : ""}</td>
                <td className="n">{day.late_minutes || ""}</td>
                <td>{tr(day.status)}{day.holiday && day.status !== "عطلة رسمية" ? ` — ${day.holiday}` : day.holiday ? ` (${day.holiday})` : ""}</td>
                <td>{day.notes.join(" · ")}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={2}>{tr("الإجمالي")}</td><td colSpan={2}>{tr("{0} يوم حضور", String(slip.day_totals.present_days))}</td><td className="n">{num(slip.day_totals.worked_hours)}</td><td className="n">{num(slip.day_totals.overtime_hours)}</td><td className="n">{slip.day_totals.late_minutes || ""}</td><td colSpan={2}></td></tr></tfoot>
        </table>
      </>}
      <div className="sign"><span>{tr("توقيع المحاسب")}</span><span>{tr("توقيع الموظف")}</span></div>
    </div>
  )
}

export function SalarySlipsReport() {
  const [month, setMonth] = useState(thisMonth())
  const [departmentId, setDepartmentId] = useState<number | null>(null)
  const [employeeIds, setEmployeeIds] = useState<number[]>([])
  const [showDays, setShowDays] = useState(true)
  const [lookups, setLookups] = useState<{ employees: any[]; departments: any[] }>({ employees: [], departments: [] })
  const [data, setData] = useState<{ year: number; month: number; slips: any[] } | null>(null)
  const [company, setCompany] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const slipsRef = useRef<HTMLDivElement>(null)
  const { toast } = useToast()
  const canAccessReport = useReportAccess()
  const canWhatsApp = canAccessReport(SECTION, "whatsapp")
  const [directReady, setDirectReady] = useState(false)
  const [share, setShare] = useState<{ slip: any; phone: string; message: string } | null>(null)
  const [sending, setSending] = useState<"" | "direct" | "wa" | "bulk">("")
  useEffect(() => {
    fetch("/api/whatsapp/send-document", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => setDirectReady(Boolean(d?.configured))).catch(() => setDirectReady(false))
  }, [])

  useEffect(() => {
    fetch("/api/hr/lookups", { cache: "no-store" }).then((r) => r.json()).then((body) => setLookups({ employees: body.employees || [], departments: body.departments || [] })).catch(() => undefined)
    loadReportPrintSettings().then((bundle) => setCompany(bundle.company?.name || "")).catch(() => undefined)
  }, [])
  const employeeOptions = useMemo(() => lookups.employees
    .filter((row) => !departmentId || Number(row.department_id) === departmentId)
    .map((row) => ({ id: Number(row.id), code: row.employee_code, name: row.full_name })), [lookups.employees, departmentId])

  const loadReport = async () => {
    const [year, monthNumber] = month.split("-").map(Number)
    setLoading(true); setError("")
    try {
      const params = new URLSearchParams({ year: String(year || 0), month: String(monthNumber || 0) })
      if (departmentId) params.set("department_id", String(departmentId))
      if (employeeIds.length) params.set("employee_ids", employeeIds.join(","))
      const response = await fetch(`/api/hr/salary-slips?${params}`, { cache: "no-store" })
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل كشوف الرواتب"))
      setData(body)
    } catch (cause) {
      setData(null); setError(cause instanceof Error ? cause.message : tr("تعذر تحميل كشوف الرواتب"))
    } finally { setLoading(false) }
  }

  const monthLabel = data ? `${String(data.month).padStart(2, "0")}/${data.year}` : ""
  const fileOf = (slip: any) => `${tr("كشف راتب")} ${slip.employee.employee_code} ${monthLabel.replace("/", "-")}.pdf`
  const messageOf = (slip: any) => tr("مرحباً {0}، مرفق كشف راتب شهر {1}.", slip.employee.full_name, monthLabel) + (company ? `\n${company}` : "")
  const slipElement = (slip: any) => slipsRef.current?.querySelector<HTMLElement>(`.slip[data-employee-id="${slip.employee.id}"]`) || null
  const audit = (slip: any, phone: string, channel: string) => logReportAudit({ action: "whatsapp", report_key: SECTION, report_title: tr("طباعة كشف الراتب"), filters: [{ label: tr("شهر الراتب"), value: monthLabel }], phone, recipient: slip.employee.full_name, channel } as any)
  /** إرسال مباشر (WhatsApp Business) — يرمي خطأ عند الفشل. */
  const sendDirect = async (slip: any, phone: string, message: string) => {
    const element = slipElement(slip)
    if (!element) throw new Error(tr("اعرض التقرير أولاً"))
    const filename = fileOf(slip)
    const blob = await slipPdf(element, filename)
    const form = new FormData()
    form.append("phone", phone); form.append("file", blob, filename); form.append("filename", filename)
    form.append("caption", message); form.append("recipient", slip.employee.full_name); form.append("report_key", SECTION)
    const response = await fetch("/api/whatsapp/send-document", { method: "POST", body: form })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || tr("تعذر الإرسال عبر واتساب"))
    audit(slip, phone, "business_api")
  }
  const runShare = async (mode: "direct" | "wa") => {
    if (!share) return
    if (!waNumber(share.phone)) { toast({ title: tr("أدخل رقم واتساب الموظف"), variant: "destructive" }); return }
    // نافذة واتساب تُفتح فوراً وإلا يحجبها المتصفح
    const waWindow = mode === "wa" ? window.open("about:blank", "_blank") : null
    setSending(mode)
    try {
      if (mode === "direct") {
        await sendDirect(share.slip, share.phone, share.message)
        toast({ title: tr("تم إرسال كشف الراتب إلى {0}", share.slip.employee.full_name) })
      } else {
        const element = slipElement(share.slip)
        if (!element) throw new Error(tr("اعرض التقرير أولاً"))
        const filename = fileOf(share.slip)
        downloadBlob(await slipPdf(element, filename), filename)
        const url = `https://wa.me/${waNumber(share.phone)}?text=${encodeURIComponent(`${share.message}\n(${filename})`)}`
        if (waWindow) waWindow.location.href = url; else window.open(url, "_blank")
        audit(share.slip, share.phone, "wa_link")
        toast({ title: tr("تم تنزيل ملف PDF"), description: tr("أرفق الملف في محادثة واتساب التي فُتحت للموظف.") })
      }
      setShare(null)
    } catch (cause) {
      waWindow?.close()
      toast({ title: tr("تعذر الإرسال"), description: cause instanceof Error ? cause.message : String(cause), variant: "destructive" })
    } finally { setSending("") }
  }
  const sendAll = async () => {
    const slips = (data?.slips || []).filter((slip) => waNumber(String(slip.employee.phone || "")))
    const skipped = (data?.slips.length || 0) - slips.length
    if (!slips.length) { toast({ title: tr("لا يوجد موظفون لديهم رقم هاتف"), variant: "destructive" }); return }
    if (!(await confirmYesNo(tr("إرسال كشف الراتب عبر واتساب إلى {0} موظف؟", String(slips.length)) + (skipped ? `\n${tr("{0} موظف بلا رقم هاتف لن يُرسل لهم", String(skipped))}` : "")))) return
    setSending("bulk")
    const failed: string[] = []
    for (const slip of slips) {
      try { await sendDirect(slip, String(slip.employee.phone), messageOf(slip)) } catch (cause) { failed.push(`${slip.employee.full_name}: ${cause instanceof Error ? cause.message : String(cause)}`) }
    }
    setSending("")
    toast(failed.length
      ? { title: tr("أُرسل {0} من {1}", String(slips.length - failed.length), String(slips.length)), description: failed.slice(0, 5).join("\n"), variant: "destructive" }
      : { title: tr("تم إرسال {0} كشف راتب عبر واتساب", String(slips.length)) })
  }

  const print = () => {
    if (!slipsRef.current) return
    const html = Array.from(slipsRef.current.querySelectorAll<HTMLElement>(".slip")).map((node) => node.outerHTML).join("")
    if (!html) return
    printInFrame(`<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><title>${tr("كشف الراتب")}</title><style>${SLIP_CSS}${PRINT_CSS}</style></head><body><div class="slip-root">${html}</div></body></html>`)
  }

  return <ReportPage loading={loading}>
    <style>{SLIP_CSS}</style>
    <ReportHeader icon={FileText} category={tr("الموظفين والرواتب")} title={tr("طباعة كشف الراتب")}
      description={tr("قسيمة راتب لكل موظف: البنود والصافي، الحضور والانصراف اليومي مع الإجازات والحركات، وأرصدة الإجازات والسلف والقروض")}
      actions={<div className="flex flex-wrap gap-2">
        {canWhatsApp && <Button className="bg-white text-emerald-700 hover:bg-emerald-50" onClick={() => void sendAll()} disabled={!data?.slips.length || !directReady || Boolean(sending)} title={directReady ? "" : tr("الإرسال الجماعي يتطلب ربط WhatsApp Business — أرسل لكل موظف من زر واتساب على كشفه")}>{sending === "bulk" ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Send className="me-2 h-4 w-4" />}{tr("إرسال للجميع عبر واتساب")}</Button>}
        <Button className="bg-white text-slate-900 hover:bg-slate-100" onClick={print} disabled={!data?.slips.length}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>
      </div>} />
    <ReportFilters>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div><Label>{tr("شهر الراتب")}</Label><Input type="month" lang="en" dir="ltr" value={month} onChange={(event) => setMonth(event.target.value)} /></div>
        <div><Label>{tr("القسم")}</Label><Dropdown value={departmentId} showClear options={lookups.departments.map((row) => ({ label: row.department_name, value: Number(row.id) }))} optionLabel="label" optionValue="value" placeholder={tr("كل الأقسام")} onChange={(event: any) => { setDepartmentId(event.value ? Number(event.value) : null); setEmployeeIds([]) }} className="w-full" aria-label={tr("القسم")} /></div>
        <div className="xl:col-span-2"><ReportMultiChoice label={tr("الموظفون")} options={employeeOptions} selected={employeeIds} onChange={setEmployeeIds} placeholder={tr("كل الموظفين")} /></div>
        <div><label className="flex items-center gap-2 text-sm"><Checkbox checked={showDays} onCheckedChange={(value) => setShowDays(value === true)} />{tr("إظهار الحضور والانصراف اليومي")}</label></div>
      </div>
      <div className="report-filter-actions">
        <Button data-report-apply onClick={() => void loadReport()} disabled={loading}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض التقرير")}</Button>
      </div>
    </ReportFilters>
    {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    <section className="slip-root shrink-0 rounded-xl border border-slate-200 bg-white p-4">
      {!data && !loading && <p className="py-14 text-center text-slate-500">{tr("اختر الشهر ثم اضغط عرض التقرير")}</p>}
      {data && !data.slips.length && <p className="py-14 text-center text-slate-500">{tr("لا يوجد موظفون لهذا الشهر")}</p>}
      <div ref={slipsRef}>
        {data?.slips.map((slip) => (
          <div key={slip.employee.id}>
            {canWhatsApp && <div className="slip-tools mb-1 flex items-center justify-end gap-2 text-xs text-slate-500">
              {slip.employee.phone ? <span dir="ltr">{slip.employee.phone}</span> : <span>{tr("لا يوجد رقم هاتف في بطاقة الموظف")}</span>}
              <Button size="sm" variant="outline" className="h-7 text-emerald-700" onClick={() => setShare({ slip, phone: String(slip.employee.phone || ""), message: messageOf(slip) })}><MessageCircle className="me-1 h-3.5 w-3.5" />{tr("واتساب")}</Button>
            </div>}
            <Slip slip={slip} year={data.year} month={data.month} company={company} showDays={showDays} />
          </div>
        ))}
      </div>
    </section>
    <Dialog open={Boolean(share)} onOpenChange={(value) => { if (!value && !sending) setShare(null) }}>
      <DialogContent dir={appDir()} className="max-w-md">
        <DialogHeader className="text-start">
          <DialogTitle>{tr("إرسال كشف الراتب عبر واتساب")}</DialogTitle>
          <DialogDescription>{share?.slip.employee.employee_code} — {share?.slip.employee.full_name}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div><Label>{tr("رقم واتساب الموظف")}</Label><Input dir="ltr" value={share?.phone || ""} onChange={(event) => setShare((current) => (current ? { ...current, phone: event.target.value } : current))} /></div>
          <div><Label>{tr("الرسالة")}</Label><Textarea rows={3} value={share?.message || ""} onChange={(event) => setShare((current) => (current ? { ...current, message: event.target.value } : current))} /></div>
        </div>
        <DialogFooter className="gap-2">
          {directReady && <Button onClick={() => void runShare("direct")} disabled={Boolean(sending)}>{sending === "direct" ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Send className="me-2 h-4 w-4" />}{tr("إرسال مباشر")}</Button>}
          <Button variant={directReady ? "outline" : "default"} onClick={() => void runShare("wa")} disabled={Boolean(sending)}>{sending === "wa" ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <MessageCircle className="me-2 h-4 w-4" />}{tr("تنزيل PDF وفتح واتساب")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </ReportPage>
}
