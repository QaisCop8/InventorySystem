"use client"
import { tr } from "@/lib/i18n"
import { amountFractionOptions } from "@/lib/decimals"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw, Search } from "lucide-react"
import Messages from "@/components/common/Messages"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { Grid, HrPage, inputClass, selectClass, type Column } from "./hr-shared"

const englishInteger = (value: any) => String(Number(value) || 0)
const englishMoney = (value: any) => Number(value || 0).toLocaleString("en-US", amountFractionOptions())
const isSalaryClosed = (value: any) => value === true || value === 1 || ["true", "1"].includes(String(value ?? "").trim().toLowerCase())

export function SalaryJournalPage() {
  const messages = useRef<any>(null)
  const [rows, setRows] = useState<any[]>([]), [periods, setPeriods] = useState<any[]>([]), [lookups, setLookups] = useState<any>({ currencies: [], departments: [], jobs: [] })
  const [period, setPeriod] = useState(""), [search, setSearch] = useState("")
  const [employee, setEmployee] = useState(""), [department, setDepartment] = useState(""), [job, setJob] = useState(""), [currency, setCurrency] = useState(""), [salaryType, setSalaryType] = useState("all"), [contractType, setContractType] = useState("all")
  const [busy, setBusy] = useState(false), [confirm, setConfirm] = useState<"close" | "post" | "reopen" | null>(null)
  const can = useTransactionPermission()
  const canReopenPermission = can("hr_salary_journal", "delete", true)
  // إلغاء الإغلاق: الضغطة الأولى تُظهر عمود التحديد ويصير الزر «تنفيذ»، والثانية تُلغي إغلاق المحدد فقط
  const [reopenMode, setReopenMode] = useState(false), [picked, setPicked] = useState<Set<number>>(() => new Set())
  const notify = (severity: "success" | "error", detail: string) => { messages.current?.clear?.(); messages.current?.show?.([{ severity, summary: "", detail, life: 5000 }]) }
  const load = useCallback(async () => { setBusy(true); try { const response = await fetch("/api/hr/salary-journal"); if (response.ok) setRows(await response.json()); else notify("error",tr("تعذر تحميل الرواتب")) } finally { setBusy(false) } }, [])
  useEffect(() => { void Promise.all([fetch("/api/hr/lookups"),fetch("/api/hr/periods")]).then(async ([lookupsResponse,periodsResponse]) => { if (lookupsResponse.ok) { const data=await lookupsResponse.json(); setLookups(data); setCurrency(current => current || String(data.currencies?.[0]?.id || "")); setDepartment(current => current || String(data.departments?.[0]?.id || "")) } if (periodsResponse.ok) setPeriods(await periodsResponse.json()) }) }, [])
  useEffect(() => {
    document.querySelectorAll("select").forEach(select => {
      if (select.parentElement?.querySelector("label")?.textContent?.trim() === "العملة") select.querySelector('option[value=""]')?.remove()
    })
  }, [lookups.currencies])

  const shown = useMemo(() => rows.filter(row => {
    if (period && String(row.period_id) !== period) return false
    if (employee && String(row.employee_id)!==employee) return false
    if (department && String(row.department_id)!==department) return false
    if (job && String(row.job_id)!==job) return false
    if (currency && String(row.currency_id || row.salary_currency)!==currency) return false
    if (salaryType!=="all" && row.salary_type!==salaryType) return false
    if (contractType!=="all" && row.contract_type!==contractType) return false
    return `${row.employee_code} ${row.full_name} ${row.other_name||""} ${row.department_name||""} ${row.job_name||""}`.toLowerCase().includes(search.trim().toLowerCase())
  }), [rows,period,employee,department,job,currency,salaryType,contractType,search])
  const months = new Set(shown.map(row => `${row.year}-${row.month}`)), currencies = new Set(shown.map(row => String(row.currency_id || row.salary_currency)))
  const hasOpenSalary = shown.some(row => !isSalaryClosed(row.is_closed))
  const allDisplayedPosted = shown.length>0 && shown.every(row => Number(row.journal_id)>0)
  const selectedDepartment = (lookups.departments||[]).find((item:any) => String(item.id)===department)
  const selectedBranchId = Number(selectedDepartment?.branch_id) || 0
  const canClose = shown.length>0 && hasOpenSalary && months.size===1
  const canPost = shown.length>0 && shown.every(row => isSalaryClosed(row.is_closed)) && !allDisplayedPosted && months.size===1 && currencies.size===1 && selectedBranchId>0
  const canReopen = shown.some(row => isSalaryClosed(row.is_closed))
  const reopenable = (row: any) => isSalaryClosed(row.is_closed) && !Number(row.journal_id)
  const pickable = shown.filter(reopenable)
  const pickedShown = pickable.filter(row => picked.has(Number(row.id)))
  const togglePick = (id: number, on: boolean) => setPicked(current => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next })
  const exitReopen = () => { setReopenMode(false); setPicked(new Set()) }
  const pressReopen = () => {
    if (!reopenMode) { setReopenMode(true); setPicked(new Set()); return }
    if (!pickedShown.length) return notify("error", tr("حدد راتباً واحداً على الأقل لإلغاء إغلاقه"))
    setConfirm("reopen")
  }
  const execute = async (action: "close" | "post" | "reopen") => {
    setConfirm(null)
    if (action === "post" && !selectedBranchId) return notify("error", tr("يجب اختيار قسم مرتبط بفرع صحيح"))
    const affectedIds = (action === "close" ? shown.filter(row => !isSalaryClosed(row.is_closed)) : action === "reopen" ? pickedShown : shown.filter(row => !Number(row.journal_id))).map(row => Number(row.id)).filter(Boolean)
    if (!affectedIds.length) return notify("error", action === "close" ? tr("جميع الرواتب المعروضة مغلقة") : action === "reopen" ? tr("لا توجد رواتب مغلقة لإلغاء إغلاقها") : tr("لا توجد رواتب لتنفيذ العملية"))
    if (action !== "close") setRows(current => current.map(row => ({ ...row, journal_error: "" })))
    setBusy(true)
    try {
      const response = await fetch("/api/hr/salary-journal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, payroll_ids: affectedIds, branch_id: selectedBranchId }) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (Array.isArray(data.row_errors)) {
          const errors = new Map(data.row_errors.map((item: any) => [Number(item.payroll_id), String(item.error || "")]))
          setRows(current => current.map(row => ({ ...row, journal_error: errors.get(Number(row.id)) || "" })))
        }
        return notify("error", data.error || tr("تعذر تنفيذ العملية ({0})", response.status))
      }
      if (action === "close") setRows(current => current.map(row => affectedIds.includes(Number(row.id)) ? { ...row, is_closed: true, closed_at: data.closed_at || new Date().toISOString() } : row))
      if (action === "reopen") exitReopen()
      notify("success", action === "close" ? tr("تم إغلاق الرواتب بنجاح") : action === "reopen" ? tr("تم إلغاء إغلاق {0} راتب", data.reopened_count) : tr("تم تنفيذ قيد الراتب بنجاح - رقم القيد {0}", data.journal_code))
      await load()
    } catch (error) {
      notify("error", error instanceof Error ? error.message : tr("تعذر الاتصال بالخادم"))
    } finally {
      setBusy(false)
    }
  }
  const options = (items:any[], name:(item:any)=>string) => items.map(item=><option key={item.id} value={item.id}>{name(item)}</option>)
  const currencyFilterOptions = options(lookups.currencies||[], item => `${item.currency_code} / ${item.currency_name}`)
  const hasRowErrors = rows.some(row => String(row.journal_error || "").trim())
  const columns=useMemo<Column[]>(()=>[
    ...(reopenMode ? [{key:"__pick",label:tr("تحديد"),width:80,render:(row:any)=>isSalaryClosed(row.is_closed) ? <span className="flex justify-center" title={Number(row.journal_id) ? tr("مرتبط بقيد — احذف قيد الراتب أولاً") : undefined} onClick={e=>e.stopPropagation()}><input type="checkbox" className="h-4 w-4 accent-red-600" disabled={!reopenable(row)} checked={picked.has(Number(row.id))} onChange={e=>togglePick(Number(row.id), e.target.checked)}/></span> : null} as Column] : []),
    {key:"year",label:tr("السنة"),width:80,format:englishInteger},{key:"month",label:tr("الشهر"),width:75,format:englishInteger},{key:"employee_code",label:tr("رقم الموظف"),width:120},{key:"full_name",label:tr("اسم الموظف"),width:"*"},
    {key:"job_name",label:tr("المسمى الوظيفي"),width:150},{key:"department_name",label:tr("القسم"),width:130},{key:"basic_salary",label:tr("الراتب الأساسي"),width:130,format:englishMoney},{key:"total_salary",label:tr("إجمالي الراتب"),width:130,format:englishMoney},{key:"income_tax",label:tr("الضريبة"),width:100,format:englishMoney},{key:"net_salary",label:tr("الصافي"),width:120,format:englishMoney},
    ...(hasRowErrors ? [{key:"journal_error",label:tr("الأخطاء"),width:"*",render:(row:any)=><span className="font-semibold text-red-600">{row.journal_error}</span>} as Column] : [])
  ],[hasRowErrors,reopenMode,picked])
  return <HrPage title={tr("قيد الراتب")} subtitle={tr("إغلاق الرواتب وتنفيذ القيد المحاسبي")}>
    <Messages innerRef={messages}/>
    <Card><CardContent className="p-4"><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"><div><Label>{tr("شهر الراتب")}</Label><select className={selectClass} value={period} onChange={e=>setPeriod(e.target.value)}><option value="">{tr("اختر الشهر...")}</option>{periods.map(item=><option key={item.id} value={item.id}>{item.month}/{item.year} - {item.status === "open" ? tr("مفتوح") : tr("مغلق")}</option>)}</select></div><div><Label>{tr("الموظف")}</Label><select className={selectClass} value={employee} onChange={e=>setEmployee(e.target.value)}><option value="">{tr("الكل")}</option>{options(rows.map(row=>({id:row.employee_id,employee_code:row.employee_code,full_name:row.full_name})).filter((item,index,array)=>array.findIndex(x=>x.id===item.id)===index),item=>`${item.employee_code} / ${item.full_name}`)}</select></div><div><Label>{tr("القسم")}</Label><select className={selectClass} value={department} onChange={e=>setDepartment(e.target.value)}>{options(lookups.departments||[],item=>item.department_name||item.name)}</select></div><div><Label>{tr("المسمى الوظيفي")}</Label><select className={selectClass} value={job} onChange={e=>setJob(e.target.value)}><option value="">{tr("الكل")}</option>{options(lookups.jobs||[],item=>item.name)}</select></div><div><Label>{tr("العملة")}</Label><select className={selectClass} value={currency} onChange={e=>setCurrency(e.target.value)}><option value="">{tr("الكل")}</option>{options(lookups.currencies||[],item=>`${item.currency_code} / ${item.currency_name}`)}</select></div><div><Label>{tr("نوع الراتب")}</Label><select className={selectClass} value={salaryType} onChange={e=>setSalaryType(e.target.value)}><option value="all">{tr("الكل")}</option><option value="monthly">{tr("شهري")}</option><option value="daily">{tr("يومي")}</option><option value="hourly">{tr("بالساعة")}</option></select></div><div><Label>{tr("نوع العقد")}</Label><select className={selectClass} value={contractType} onChange={e=>setContractType(e.target.value)}><option value="all">{tr("الكل")}</option><option value="permanent">{tr("دائم")}</option><option value="temporary">{tr("مؤقت")}</option></select></div><div className="flex items-end"><Button className="w-full bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={()=>void load()}><RefreshCw className={`me-2 h-4 w-4 ${busy?"animate-spin":""}`}/>{tr("تحديث")}</Button></div></div></CardContent></Card>
    <Card><CardContent className="space-y-3 p-4"><div className={`grid gap-3 ${canReopenPermission ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}><Button className="border-orange-300 text-orange-700" variant="outline" disabled={!canClose||busy} onClick={()=>void execute("close")}>{tr("إغلاق الراتب")}</Button><Button className="border-orange-300 text-orange-700" variant="outline" disabled={!canPost||busy} onClick={()=>void execute("post")}>{tr("تنفيذ قيد الراتب")}</Button>{canReopenPermission&&<div className="flex gap-2"><Button className={`flex-1 ${reopenMode ? "bg-red-600 text-white hover:bg-red-700" : "border-red-300 text-red-700"}`} variant={reopenMode ? "default" : "outline"} disabled={(!reopenMode&&!canReopen)||busy} onClick={pressReopen}>{reopenMode ? tr("تنفيذ") + (pickedShown.length ? ` (${pickedShown.length})` : "") : tr("إلغاء إغلاق الراتب")}</Button>{reopenMode&&<Button variant="outline" disabled={busy} onClick={exitReopen}>{tr("رجوع")}</Button>}</div>}</div>{reopenMode&&<label className="flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-800"><input type="checkbox" className="h-4 w-4 accent-red-600" disabled={!pickable.length} checked={pickable.length>0&&pickedShown.length===pickable.length} onChange={e=>setPicked(e.target.checked ? new Set(pickable.map(row=>Number(row.id))) : new Set())}/>{tr("تحديد كل الرواتب المغلقة المعروضة ({0})", pickable.length)}</label>}<div className="relative"><Search className="absolute start-3 top-3 h-4 w-4 text-slate-400"/><Input className={`${inputClass} ps-9`} value={search} onChange={e=>setSearch(e.target.value)} placeholder={tr("البحث العام")}/></div><Grid rows={shown} columns={columns} height="52vh"/></CardContent></Card>
    <ConfirmDialogYesNo visible={confirm==="close"} message={tr("هل تريد إغلاق جميع الرواتب المعروضة؟")} onConfirm={()=>void execute("close")} onCancel={()=>setConfirm(null)}/><ConfirmDialogYesNo useAppDialog visible={confirm==="reopen"} message={tr("هل تريد إلغاء إغلاق {0} من الرواتب المحددة؟ ستعود مفتوحة ويُعاد احتسابها عند الإغلاق.", pickedShown.length)} onConfirm={()=>void execute("reopen")} onCancel={()=>setConfirm(null)}/><ConfirmDialogYesNo visible={confirm==="post"} message={tr("هل تريد تنفيذ قيد الرواتب المغلقة المعروضة؟")} onConfirm={()=>void execute("post")} onCancel={()=>setConfirm(null)}/>
  </HrPage>
}
