"use client"
import { tr, appDir } from "@/lib/i18n"
import { amountNumberFormat } from "@/lib/decimals"
import "@/components/common/voucher-paper.css"
import "@/components/accounting/cheque-theme.css"

import { createChequeCsvBlob } from "@/lib/cheque-csv"
import { VoucherLink } from "@/components/reports/voucher-link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { Button } from "@/components/ui/button"
import { voucherTabListClass, voucherTabTriggerClass } from "@/components/common/voucher-tabs"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import Messages from "@/components/common/Messages"
import { Download, Loader2, RotateCcw, Search } from "lucide-react"

type Option={id:number;name?:string;code?:string;currency_code?:string;currency_name?:string;bank_code?:string;bank_name?:string;bank_account_id?:number;jary_account_id?:number;tahsil_account_id?:number;branch_name?:string}
type Operation={code:string;name:string;needsDate?:boolean;needsAccount?:boolean;accountKind?:"bank"|"ledger";createsJournal?:boolean}
type Cheque={id:number;cheq_type:number;cheq_num:string;bank_account:string;amount:number;rate:number;received_date?:string;due_date?:string;pay_date?:string;return_date?:string;cheq_owner_name?:string;status_id:number;status_name:string;currency_code?:string;currency_name?:string;bank_name?:string;branch_name?:string;bank_account_code?:string;bank_account_name?:string;customer_code?:string;customer_name?:string;current_account_code?:string;current_account_name?:string;vch_code?:string;last_update_date:string;allowed_operations?:Operation[]}
type Meta={statuses:Option[];currencies:Option[];banks:Option[];bank_accounts:Option[];accounts:Option[]}
type Summary={count:number;total:number;due:number;returned:number}
type Filters={q:string;statusId:string;currencyId:string;bankId:string;fromDueDate:string;toDueDate:string;minAmount:string;maxAmount:string}
type Log={id:number;operation_name:string;operation_date:string;previous_status_name?:string;new_status_name?:string;account_code?:string;account_name?:string;note?:string;user_name?:string;voucher_id?:number;voucher_type?:number;journal_voucher_code?:string}

const emptyMeta:Meta={statuses:[],currencies:[],banks:[],bank_accounts:[],accounts:[]}
const emptySummary:Summary={count:0,total:0,due:0,returned:0}
const today=()=>new Date().toISOString().slice(0,10)
const firstDay=()=>`${today().slice(0,4)}-01-01`
const initialFilters:Filters={q:"",statusId:"all",currencyId:"all",bankId:"all",fromDueDate:firstDay(),toDueDate:"",minAmount:"",maxAmount:""}
const money=amountNumberFormat("ar")
const dateText=(value?:string)=>value?String(value).slice(0,10):"—"
// حالة الشيك نص ملوّن: 4 محصّل أخضر، 5 راجع أحمر، 7/8/9 منتهية رمادي، والباقي بانتظار الإجراء
const statusTone=(id:number)=>id===4?"is-done":id===5?"is-late":id===7||id===8||id===9?"is-muted":"is-wait"

function buildQuery(type:number,filters:Filters,meta=false){const p=new URLSearchParams({type:String(type)});if(meta)p.set("meta","1");if(filters.q.trim())p.set("q",filters.q.trim());if(filters.statusId!=="all")p.set("status_id",filters.statusId);if(filters.currencyId!=="all")p.set("currency_id",filters.currencyId);if(filters.bankId!=="all")p.set("bank_id",filters.bankId);if(filters.fromDueDate)p.set("from_due_date",filters.fromDueDate);if(filters.toDueDate)p.set("to_due_date",filters.toDueDate);if(filters.minAmount)p.set("min_amount",filters.minAmount);if(filters.maxAmount)p.set("max_amount",filters.maxAmount);return p}

function ChequeTypeTabs({value,onChange}:{value:number;onChange:(value:number)=>void}){return <Tabs value={String(value)} onValueChange={value=>onChange(Number(value))} dir={appDir()}><TabsList className={voucherTabListClass}><TabsTrigger value="1" className={voucherTabTriggerClass}>{tr("شيكات واردة")}</TabsTrigger><TabsTrigger value="2" className={voucherTabTriggerClass}>{tr("شيكات صادرة")}</TabsTrigger></TabsList></Tabs>}

function FiltersPanel({filters,setFilters,meta,onSearch,loading}:{filters:Filters;setFilters:(value:Filters)=>void;meta:Meta;onSearch:()=>void;loading:boolean}){const update=(key:keyof Filters,value:string)=>setFilters({...filters,[key]:value});return <section className="chq-panel p-4"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><div className="sm:col-span-2"><Label>{tr("بحث شامل")}</Label><div className="relative mt-1"><Search className="absolute start-3 top-2.5 h-4 w-4 text-slate-400"/><Input value={filters.q} onChange={e=>update("q",e.target.value)} onKeyDown={e=>e.key==="Enter"&&onSearch()} className="ps-9" placeholder={tr("رقم الشيك، الحساب، العميل، البنك أو رقم السند...")}/></div></div><SelectFilter label={tr("حالة الشيك")} value={filters.statusId} onChange={v=>update("statusId",v)} options={meta.statuses}/><SelectFilter label={tr("العملة")} value={filters.currencyId} onChange={v=>update("currencyId",v)} options={meta.currencies}/><SelectFilter label={tr("البنك")} value={filters.bankId} onChange={v=>update("bankId",v)} options={meta.banks}/><Field label={tr("استحقاق من")} type="date" value={filters.fromDueDate} onChange={v=>update("fromDueDate",v)}/><Field label={tr("استحقاق إلى")} type="date" value={filters.toDueDate} onChange={v=>update("toDueDate",v)}/><div className="grid grid-cols-2 gap-2"><Field label={tr("مبلغ من")} type="number" value={filters.minAmount} onChange={v=>update("minAmount",v)}/><Field label={tr("مبلغ إلى")} type="number" value={filters.maxAmount} onChange={v=>update("maxAmount",v)}/></div></div><div className="mt-4 flex flex-wrap gap-2"><Button onClick={onSearch} disabled={loading} className="gap-2">{loading?<Loader2 className="h-4 w-4 animate-spin"/>:<Search className="h-4 w-4"/>}{tr("عرض الشيكات")}</Button><Button variant="outline" onClick={()=>setFilters(initialFilters)}><RotateCcw className="me-2 h-4 w-4"/>{tr("مسح الفلاتر")}</Button></div></section>}
function SelectFilter({label,value,onChange,options}:{label:string;value:string;onChange:(value:string)=>void;options:Option[]}){return <div><Label>{label}</Label><Select value={value} onValueChange={onChange}><SelectTrigger className="mt-1"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">{tr("الكل")}</SelectItem>{options.map(o=><SelectItem key={o.id} value={String(o.id)}>{o.name||o.currency_name||o.bank_name||o.code}</SelectItem>)}</SelectContent></Select></div>}
function Field({label,type="text",value,onChange}:{label:string;type?:string;value:string;onChange:(value:string)=>void}){return <div><Label>{label}</Label><Input dir={type==="number"?"ltr":undefined} type={type} value={value} onChange={e=>onChange(e.target.value)} className="mt-1" min={type==="number"?0:undefined}/></div>}

function SummaryCards({summary}:{summary:Summary}){return <VoucherStats stats={[{label:tr("عدد الشيكات"),value:String(summary.count)},{label:tr("إجمالي القيمة"),value:money.format(summary.total)},{label:tr("قيد الاستحقاق"),value:String(summary.due)},{label:tr("شيكات راجعة"),value:String(summary.returned),danger:Number(summary.returned)>0}]}/>}

function ChequesTable({ rows, selectedId, onSelect, onDetails, operations }: { rows: Cheque[]; selectedId?: number; onSelect?: (row: Cheque) => void; onDetails: (row: Cheque) => void; operations?: boolean }) {
  const titles = [tr("رقم الشيك"), tr("الحساب البنكي"), tr("صاحب الشيك / المستفيد"), tr("المبلغ"), tr("العملة"), tr("الاستحقاق"), tr("البنك والفرع"), tr("السند"), tr("الحالة"), operations ? tr("عملية") : tr("تفاصيل")]
  return <div className="chq-panel overflow-auto">
    <table className="chq-table min-w-[1180px]">
      <thead><tr>{titles.map(title => <th key={title}>{title}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.id} onClick={() => onSelect?.(row)} onDoubleClick={() => onDetails(row)} className={selectedId === row.id ? "is-selected" : undefined}>
        <td className="chq-num">{row.cheq_num || "—"}</td>
        <td>{row.bank_account_name || row.bank_account || "—"}<small dir="ltr">{row.bank_account_code || row.bank_account || ""}</small></td>
        <td>{row.customer_name || row.cheq_owner_name || "—"}<small>{row.customer_code || row.cheq_owner_name || ""}</small></td>
        <td className="chq-amount"><span dir="ltr">{money.format(Number(row.amount || 0))}</span></td>
        <td>{row.currency_code || row.currency_name || "—"}</td>
        <td><span dir="ltr">{dateText(row.due_date)}</span></td>
        <td>{row.bank_name || "—"}<small>{row.branch_name || ""}</small></td>
        <td>{row.vch_code || "—"}</td>
        <td><span className={`chq-status ${statusTone(Number(row.status_id))}`}>{row.status_name || "—"}</span></td>
        <td><Button size="sm" variant="outline" onClick={event => { event.stopPropagation(); operations ? onSelect?.(row) : onDetails(row) }}>{operations ? tr("تنفيذ") : tr("عرض")}</Button></td>
      </tr>)}</tbody>
    </table>
    {!rows.length && <div className="chq-empty">{tr("لا توجد شيكات مطابقة للفلاتر")}</div>}
  </div>
}

function DetailsDialog({ cheque, open, onOpenChange }: { cheque: Cheque | null; open: boolean; onOpenChange: (value: boolean) => void }) {
  const [logs, setLogs] = useState<Log[]>([])
  const [currentCheque, setCurrentCheque] = useState<{ id: number; status_id: number; status_name: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open || !cheque) return
    const controller = new AbortController()
    setLogs([])
    setCurrentCheque(null)
    setError("")
    setLoading(true)
    void (async () => {
      try {
        const response = await fetch(`/api/cheques/operations?cheque_id=${cheque.id}`, { cache: "no-store", signal: controller.signal })
        const data = await response.json()
        if (controller.signal.aborted) return
        if (!response.ok) throw new Error(data.error || tr("تعذر تحميل سجل عمليات الشيك"))
        setLogs(data.logs || [])
        setCurrentCheque(data.cheque || null)
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : tr("تعذر تحميل سجل عمليات الشيك"))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    })()
    return () => controller.abort()
  }, [open, cheque?.id])

  if (!cheque) return null
  const statusName = Number(currentCheque?.id) === Number(cheque.id) ? currentCheque?.status_name : cheque.status_name
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent dir={appDir()} className="voucher-paper chq-dialog max-h-[88vh] max-w-3xl overflow-y-auto pt-0">
      <DialogHeader className="vp-head">
        <div>
          <DialogTitle className="vp-title">{tr("تفاصيل الشيك رقم ")}<span className="vp-code" dir="ltr">{cheque.cheq_num}</span></DialogTitle>
          <DialogDescription>{tr("بيانات الشيك وسجل العمليات الكامل")}</DialogDescription>
        </div>
      </DialogHeader>
      <div className="grid gap-x-8 gap-y-3 pb-5 sm:grid-cols-2 lg:grid-cols-3">
        <Info label={tr("المبلغ")} value={`${money.format(Number(cheque.amount || 0))} ${cheque.currency_code || ""}`} />
        <Info label={tr("الحالة")} value={statusName} />
        <Info label={tr("تاريخ الاستحقاق")} value={dateText(cheque.due_date)} />
        <Info label={tr("الحساب البنكي")} value={cheque.bank_account_name || cheque.bank_account} />
        <Info label={tr("العميل / المستفيد")} value={cheque.customer_name || cheque.cheq_owner_name} />
        <Info label={tr("السند المصدر")} value={cheque.vch_code} />
      </div>
      <div>
        <h3 className="vp-heading">{tr("سجل العمليات")}</h3>
        {error && <p role="alert" className="chq-error mt-3">{error}</p>}
        {loading ? <Loader2 className="mx-auto mt-4 h-6 w-6 animate-spin" /> : <div>
          {logs.map(log => {
            const voucherType = Number(log.voucher_type)
            const voucherLabel = voucherType === 21 ? tr("سند صرف شيكات") : voucherType === 3 ? tr("سند القيد") : voucherType === 4 ? tr("سند قبض") : voucherType === 5 ? tr("سند صرف") : tr("السند")
            return <div key={log.id} className="border-b py-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><b>{log.operation_name}</b><span className="text-xs text-muted-foreground" dir="ltr">{String(log.operation_date).slice(0, 16).replace("T", " ")}</span></div>
              <div className="mt-1 text-[13px] text-muted-foreground">{log.previous_status_name || "—"} {appDir() === "ltr" ? "→" : "←"} {log.new_status_name || "—"}{log.account_name && ` · ${log.account_code} - ${log.account_name}`}{log.user_name && ` · ${log.user_name}`}</div>
              {log.journal_voucher_code && <div className="mt-1 flex gap-1 text-[13px] font-semibold text-primary">
                {voucherLabel}:
                {log.voucher_id && Number.isInteger(voucherType) && voucherType > 0
                  ? <VoucherLink id={Number(log.voucher_id)} type={voucherType} code={log.journal_voucher_code} />
                  : log.journal_voucher_code}
              </div>}
              {log.note && <p className="mt-1 text-sm">{log.note}</p>}
            </div>
          })}
          {!error && !logs.length && <p className="chq-empty">{tr("لم تُنفذ عمليات على هذا الشيك بعد")}</p>}
        </div>}
      </div>
    </DialogContent>
  </Dialog>
}
function Info({label,value}:{label:string;value?:string}){return <div><span className="text-[13px] text-muted-foreground">{label}</span><p className="font-semibold">{value||"—"}</p></div>}

function PageHeader({operations,type,setType,actions}:{operations?:boolean;type:number;setType:(value:number)=>void;actions?:React.ReactNode}){return <><VoucherListHero category={tr("الشيكات")} title={operations?tr("عمليات الشيكات"):tr("الشيكات")} subtitle={operations?tr("نفّذ عمليات الإيداع والإرجاع والتجيير وتغيير الاستحقاق مع حفظ سجل كامل لكل حركة."):tr("تابع الشيكات الواردة والصادرة، تواريخ الاستحقاق والحالة الحالية من مكان واحد.")} actions={actions}/><ChequeTypeTabs value={type} onChange={setType}/></>}

function useCheques(type:number){const [meta,setMeta]=useState<Meta>(emptyMeta),[rows,setRows]=useState<Cheque[]>([]),[summary,setSummary]=useState<Summary>(emptySummary),[filters,setFilters]=useState<Filters>(initialFilters),[loading,setLoading]=useState(false),[error,setError]=useState("");const load=useCallback(async()=>{setLoading(true);setError("");try{const response=await fetch(`/api/cheques?${buildQuery(type,filters)}`),data=await response.json();if(!response.ok)throw new Error(data.error||tr("تعذر تحميل الشيكات"));setRows(data.rows||[]);setSummary(data.summary||emptySummary);setMeta(data.meta||emptyMeta)}catch(reason){setError(reason instanceof Error?reason.message:tr("تعذر تحميل الشيكات"))}finally{setLoading(false)}},[type,filters]);useEffect(()=>{void load()},[type]);return{meta,rows,setRows,summary,filters,setFilters,loading,error,setError,load}}

export function ChequesPage(){const [type,setType]=useState(1),[details,setDetails]=useState<Cheque|null>(null);const state=useCheques(type);const exportCsv=()=>{const headers=[tr("رقم الشيك"),tr("الحساب البنكي"),tr("العميل / المستفيد"),tr("المبلغ"),tr("العملة"),tr("الاستحقاق"),tr("البنك"),tr("الفرع"),tr("رقم السند"),tr("الحالة")],lines=state.rows.map(r=>[r.cheq_num,r.bank_account_name||r.bank_account,r.customer_name||r.cheq_owner_name,r.amount,r.currency_code||r.currency_name,dateText(r.due_date),r.bank_name,r.branch_name,r.vch_code,r.status_name]),blob=createChequeCsvBlob([headers,...lines]),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`cheques-${type}-${today()}.csv`;document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(a.href),1000)};return <main dir={appDir()} className="min-h-full space-y-4 p-3 sm:p-5"><PageHeader type={type} setType={value=>{setType(value);setDetails(null)}} actions={<button type="button" onClick={exportCsv} disabled={!state.rows.length}><Download className="h-4 w-4"/>{tr("تصدير CSV")}</button>}/><SummaryCards summary={state.summary}/><FiltersPanel {...state} onSearch={state.load}/>{state.error&&<div role="alert" className="chq-error">{state.error}</div>}<ChequesTable rows={state.rows} onDetails={row=>setDetails(row)}/><DetailsDialog cheque={details} open={Boolean(details)} onOpenChange={open=>!open&&setDetails(null)}/></main>}

export function ChequeOperationsPage() {
  const [type, setType] = useState(1)
  const [selected, setSelected] = useState<Cheque | null>(null)
  const [operation, setOperation] = useState<Operation | null>(null)
  const [operationDate, setOperationDate] = useState(today())
  const [newDueDate, setNewDueDate] = useState("")
  const [accountId, setAccountId] = useState("")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [operationOpen, setOperationOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const operationMessagesRef = useRef<any>(null)
  const state = useCheques(type)
  const available = selected?.allowed_operations || []
  const accountOptions = useMemo(
    () => operation?.accountKind === "bank" ? state.meta.bank_accounts : state.meta.accounts,
    [operation, state.meta],
  )

  const resetOperationFields = useCallback(() => {
    setOperation(null)
    setOperationDate(today())
    setNewDueDate("")
    setAccountId("")
    setNote("")
    operationMessagesRef.current?.clear?.()
  }, [])

  useEffect(() => {
    setSelected(null)
    setOperationOpen(false)
    resetOperationFields()
  }, [type, resetOperationFields])

  const openOperation = (cheque: Cheque) => {
    setSelected(cheque)
    resetOperationFields()
    setOperationOpen(true)
  }

  const showOperationMessage = (severity: "success" | "error", detail: string) => {
    operationMessagesRef.current?.clear?.()
    operationMessagesRef.current?.show?.([{ severity, summary: "", detail, sticky: true }])
  }

  const execute = async () => {
    if (!selected || !operation) return
    setSaving(true)
    operationMessagesRef.current?.clear?.()
    try {
      const response = await fetch("/api/cheques/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cheque_id: selected.id,
          operation_code: operation.code,
          operation_date: operationDate,
          new_due_date: newDueDate || null,
          account_id: accountId === "" ? null : Number(accountId),
          note,
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || tr("تعذر تنفيذ العملية"))

      setSelected(current => current ? { ...current, ...data.cheque } : data.cheque)
      setOperation(null)
      setNewDueDate("")
      setAccountId("")
      setNote("")
      showOperationMessage("success", data.message || "تم تنفيذ عملية الشيك بنجاح")
      await state.load()
    } catch (reason) {
      showOperationMessage("error", reason instanceof Error ? reason.message : "تعذر تنفيذ العملية")
    } finally {
      setSaving(false)
    }
  }

  return <main dir={appDir()} className="min-h-full space-y-4 p-3 sm:p-5">
    <PageHeader operations type={type} setType={setType}/>
    <FiltersPanel {...state} onSearch={state.load}/>
    {state.error && <div role="alert" className="chq-error">{state.error}</div>}
    <ChequesTable
      rows={state.rows}
      selectedId={selected?.id}
      onSelect={openOperation}
      onDetails={row => { setSelected(row); setDetailsOpen(true) }}
      operations
    />

    <Dialog open={operationOpen} onOpenChange={open => { setOperationOpen(open); if (!open) resetOperationFields() }}>
      <DialogContent dir={appDir()} className="voucher-paper chq-dialog flex max-h-[92vh] max-w-3xl flex-col overflow-hidden px-5 pb-5 pt-0">
        <DialogHeader className="vp-head shrink-0">
          <div>
            <DialogTitle className="vp-title">{tr("تنفيذ عملية على الشيك #")}<span className="vp-code" dir="ltr">{selected?.cheq_num}</span></DialogTitle>
            <DialogDescription>{tr("تظهر العمليات المسموحة فقط وفق حالة الشيك الحالية.")}</DialogDescription>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-1">
          <Messages innerRef={operationMessagesRef}/>
          {selected && <>
            <div className="grid gap-x-8 gap-y-3 sm:grid-cols-3">
              <Info label={tr("حالة الشيك")} value={selected.status_name}/>
              <Info label={tr("صاحب الشيك / المستفيد")} value={selected.customer_name || selected.cheq_owner_name}/>
              <Info label={tr("المبلغ")} value={`${money.format(Number(selected.amount || 0))} ${selected.currency_code || ""}`}/>
              <Info label={tr("تاريخ الاستحقاق")} value={dateText(selected.due_date)}/>
              <Info label={tr("البنك")} value={selected.bank_name}/>
              <Info label={tr("الحساب الحالي")} value={selected.current_account_name || selected.bank_account_name || selected.bank_account}/>
            </div>

            <section>
              <h3 className="vp-heading mb-3">{tr("العمليات المتاحة")}</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {available.map(item => <button
                  type="button"
                  key={item.code}
                  onClick={() => { setOperation(item); setAccountId(""); setNewDueDate(""); operationMessagesRef.current?.clear?.() }}
                  aria-pressed={operation?.code === item.code}
                  className="chq-choice"
                >
                  <span>{item.name}</span>{item.createsJournal && <small>{tr("سند قيد")}</small>}
                </button>)}
              </div>
              {!available.length && <p className="chq-empty">{tr("لا توجد عمليات متاحة لحالة هذا الشيك.")}</p>}
            </section>

            {operation && <section className="space-y-3">
              <h3 className="vp-heading flex items-baseline justify-between gap-3"><span>{operation.name}</span>{operation.createsJournal && <span className="text-[13px] font-semibold text-primary">{tr("سيُنشأ سند قيد معتمد")}</span>}</h3>
              <Field label={tr("تاريخ العملية")} type="date" value={operationDate} onChange={setOperationDate}/>
              {operation.needsDate && <Field label={tr("تاريخ الاستحقاق الجديد")} type="date" value={newDueDate} onChange={setNewDueDate}/>}
              {operation.needsAccount && operation.accountKind === "bank" && <div>
                {/* حساب البنك هنا سجل من حسابات البنوك (bank_accounts) لا حساب محاسبي — يبقى قائمة اختيار */}
                <Label>{tr("حساب البنك")}</Label>
                <Select value={accountId} onValueChange={setAccountId}>
                  <SelectTrigger className="mt-1"><SelectValue placeholder={tr("اختر حساب البنك")}/></SelectTrigger>
                  <SelectContent>{accountOptions.map(option => <SelectItem key={option.id} value={String(option.id)}>{option.code ? `${option.code} - ` : ""}{option.name}{option.bank_name ? ` · ${option.bank_name}` : ""}</SelectItem>)}</SelectContent>
                </Select>
              </div>}
              {operation.needsAccount && operation.accountKind !== "bank" && <AutoCompleteAccount
                label={tr("الحساب الجديد")}
                value={accountId}
                valueMode="id"
                onValueChange={value => setAccountId(String(value || ""))}
                onAccountSelect={account => setAccountId(account ? String(account.id) : "")}
                showCostCenterButton={false}
                showCostCenterDialog={false}
                disabled={saving}
                placeholder={tr("رقم الحساب أو افتح البحث")}
              />}
              <div><Label>{tr("ملاحظة العملية")}</Label><Input className="mt-1" value={note} onChange={event => setNote(event.target.value)}/></div>
              <Button onClick={execute} disabled={saving || (operation.needsDate && !newDueDate) || (operation.needsAccount && !accountId)} className="w-full gap-2">
                {saving && <Loader2 className="h-4 w-4 animate-spin"/>}{tr("تنفيذ العملية")}
              </Button>
            </section>}

            <Button variant="outline" className="w-full" onClick={() => setDetailsOpen(true)}>{tr("عرض سجل عمليات الشيك")}</Button>
          </>}
        </div>
      </DialogContent>
    </Dialog>

    <DetailsDialog cheque={selected} open={detailsOpen} onOpenChange={setDetailsOpen}/>
  </main>
}
