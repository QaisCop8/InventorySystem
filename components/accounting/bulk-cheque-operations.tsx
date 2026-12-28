"use client"
import { listYearStart, listToday } from "@/components/common/voucher-list-table"
import { tr, appDir } from "@/lib/i18n"
import { amountNumberFormat } from "@/lib/decimals"
import "@/components/common/voucher-paper.css"
import "@/components/accounting/cheque-theme.css"

import {useCallback,useEffect,useMemo,useRef,useState} from "react"
import {CheckCheck,Loader2,RefreshCcw,Search,X} from "lucide-react"
import {Button} from "@/components/ui/button"
import {Input} from "@/components/ui/input"
import {Label} from "@/components/ui/label"
import Messages from "@/components/common/Messages"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import {VoucherListHero} from "@/components/common/voucher-list-shell"

type Mode="deposit"|"endorse"|"clear_outgoing"
type Cheque={id:number;cheq_num:string;amount:number;currency_id?:number;currency_code?:string;due_date?:string;status_name?:string;bank_name?:string;branch_name?:string;voucher_branch_id?:number;bank_account_name?:string;bank_account?:string;customer_name?:string;cheq_owner_name?:string;vch_code?:string;allowed_operations?:{code:string}[]}
type Option={id:number;type?:number;code?:string;name?:string;currency_id?:number;currency_name?:string;currency_code?:string;bank_name?:string;branch_name?:string}
type Meta={currencies:Option[];banks:Option[];bank_accounts:Option[];accounts:Option[]}
const emptyMeta:Meta={currencies:[],banks:[],bank_accounts:[],accounts:[]}
const today=()=>new Date().toISOString().slice(0,10)
const money=amountNumberFormat("ar")
const config:Record<Mode,{title:string;description:string;operation:string;type:number;targetLabel?:string}>={
 deposit:{title:tr("إيداع الشيكات الواردة"),description:tr("حدد عدة شيكات مستحقة وأودعها بحساب البنك، مع إنشاء سند مستقل لكل شيك."),operation:"deposit",type:1,targetLabel:tr("حساب البنك")},
 endorse:{title:tr("تجيير الشيكات"),description:tr("اختر الشيكات الواردة وحساب المستفيد، وسيُنشأ سند مستقل لكل شيك."),operation:"endorse",type:1,targetLabel:tr("حساب المستفيد")},
 clear_outgoing:{title:tr("إخراج الشيكات الصادرة"),description:tr("اعتمد عدة شيكات صادرة مستحقة، مع إنشاء سند مستقل لكل شيك."),operation:"clear_outgoing",type:2},
}

function BulkChequeOperation({mode}:{mode:Mode}){
 const view=config[mode],messagesRef=useRef<any>(null),loadRequestRef=useRef(0)
 const [rows,setRows]=useState<Cheque[]>([]),[meta,setMeta]=useState<Meta>(emptyMeta),[selected,setSelected]=useState<Set<number>>(new Set()),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false)
 const [q,setQ]=useState(""),[fromDue,setFromDue]=useState(listYearStart),[toDue,setToDue]=useState(listToday),[currencyId,setCurrencyId]=useState(""),[bankId,setBankId]=useState("all"),[operationDate,setOperationDate]=useState(today()),[targetId,setTargetId]=useState(""),[targetQuery,setTargetQuery]=useState(""),[targetOpen,setTargetOpen]=useState(false),[note,setNote]=useState(""),[journals,setJournals]=useState<{id:number;code:string}[]>([])
 const show=(severity:"success"|"error"|"info",detail:string)=>{messagesRef.current?.clear?.();messagesRef.current?.show?.([{severity,summary:"",detail,sticky:true}])}
 const load=useCallback(async()=>{const requestId=++loadRequestRef.current;setLoading(true);setJournals([]);try{const p=new URLSearchParams({type:String(view.type),operation_code:view.operation});if(q.trim())p.set("q",q.trim());if(fromDue)p.set("from_due_date",fromDue);if(toDue)p.set("to_due_date",toDue);if(currencyId)p.set("currency_id",currencyId);if(bankId!=="all")p.set("bank_id",bankId);const r=await fetch(`/api/cheques?${p}`,{cache:"no-store"}),d=await r.json();if(requestId!==loadRequestRef.current)return;if(!r.ok)throw new Error(d.error||tr("تعذر تحميل الشيكات"));const eligible=(d.rows||[]).filter((row:Cheque)=>row.allowed_operations?.some(op=>op.code===view.operation));const nextCurrency=currencyId||String(d.meta?.currencies?.[0]?.id||"");setCurrencyId(nextCurrency);setRows(eligible.filter((row:Cheque)=>String(row.currency_id)===nextCurrency));setMeta(d.meta||emptyMeta);setSelected(new Set())}catch(e){show("error",e instanceof Error?e.message:tr("تعذر تحميل الشيكات"))}finally{if(requestId===loadRequestRef.current)setLoading(false)}},[bankId,currencyId,fromDue,q,toDue,view.operation,view.type])
 useEffect(()=>{void load()},[mode,currencyId])
 const selectedRows=useMemo(()=>rows.filter(row=>selected.has(row.id)),[rows,selected]),total=selectedRows.reduce((sum,row)=>sum+Number(row.amount||0),0),selectedCurrencies=Array.from(new Set(selectedRows.map(row=>Number(row.currency_id)||0)))
 const targets=mode==="deposit"?meta.bank_accounts:meta.accounts.filter(item=>Number(item.type)>1)
 const filteredTargets=useMemo(()=>{const term=targetQuery.trim().toLowerCase(),currency=selectedCurrencies.length===1?selectedCurrencies[0]:Number(currencyId)||0;return targets.filter(item=>(mode!=="deposit"||Number(item.currency_id)===currency)&&(!term||`${item.code||""} ${item.name||""} ${item.bank_name||""} ${item.branch_name||""}`.toLowerCase().includes(term))).slice(0,30)},[currencyId,selectedCurrencies,targetQuery,targets,mode])
 const toggle=(id:number)=>{if(saving)return;setSelected(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next})}
 const allSelected=rows.length>0&&rows.every(row=>selected.has(row.id))
 const toggleAll=()=>{if(saving)return;setSelected(allSelected?new Set():new Set(rows.map(row=>row.id)))}
 useEffect(()=>{setSelected(new Set());setRows([]);setTargetId("");setTargetQuery("");setTargetOpen(false)},[currencyId,mode])
 const execute=async()=>{messagesRef.current?.clear?.();if(!selected.size)return show("error",tr("اختر شيكاً واحداً على الأقل"));if(selectedCurrencies.length!==1)return show("error",tr("يجب أن تكون الشيكات المحددة من نفس العملة"));if(view.targetLabel&&!targetId)return show("error",tr("يجب اختيار {0}", view.targetLabel));setSaving(true);try{const r=await fetch("/api/cheques/bulk-operations",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({operation_code:view.operation,cheque_ids:Array.from(selected),operation_date:operationDate,account_id:targetId?Number(targetId):null,note})}),d=await r.json();if(!r.ok)throw new Error(d.error||tr("تعذر تنفيذ العملية"));show("success",d.message);const savedJournals=d.journal_vouchers||(d.journal_voucher?[d.journal_voucher]:[]);setNote("");setTargetId("");setTargetQuery("");await load();setJournals(savedJournals)}catch(e){show("error",e instanceof Error?e.message:tr("تعذر تنفيذ العملية"))}finally{setSaving(false)}}
 return <main dir={appDir()} className="h-full min-h-0 w-full overflow-auto p-3 sm:p-5">
  <div className="flex min-h-full w-full flex-col gap-4">
   <VoucherListHero category={tr("عمليات الشيكات الجماعية")} title={view.title} subtitle={view.description}/>
   <Messages innerRef={messagesRef}/>
   <section className="chq-panel p-4"><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6"><div className="md:col-span-2 xl:col-span-2"><Label>{tr("بحث شامل")}</Label><div className="relative mt-1"><Search className="absolute start-3 top-3 h-4 w-4 text-slate-400"/><Input value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>e.key==="Enter"&&void load()} className="ps-9" placeholder={tr("رقم الشيك، العميل، البنك أو السند...")}/></div></div><Field label={tr("استحقاق من")}><Input type="date" value={fromDue} onChange={e=>setFromDue(e.target.value)}/></Field><Field label={tr("استحقاق إلى")}><Input type="date" value={toDue} onChange={e=>setToDue(e.target.value)}/></Field><Field label={tr("العملة")}><select value={currencyId} disabled={saving} onChange={e=>setCurrencyId(e.target.value)} className="h-10 w-full rounded-md border bg-background px-3">{meta.currencies.map(x=><option key={x.id} value={x.id}>{x.currency_code} — {x.currency_name}</option>)}</select></Field><Field label={tr("البنك")}><select value={bankId} onChange={e=>setBankId(e.target.value)} className="h-10 w-full rounded-md border bg-background px-3"><option value="all">{tr("جميع البنوك")}</option>{meta.banks.map(x=><option key={x.id} value={x.id}>{x.name||x.bank_name}</option>)}</select></Field></div><div className="mt-4 flex flex-wrap gap-2"><Button onClick={()=>void load()} disabled={loading}>{loading?<Loader2 className="me-2 h-4 w-4 animate-spin"/>:<Search className="me-2 h-4 w-4"/>}{tr("عرض الشيكات المطابقة")}</Button><Button variant="outline" onClick={()=>{setQ("");setFromDue(listYearStart());setToDue(listToday());setCurrencyId(String(meta.currencies[0]?.id||""));setBankId("all")}}><RefreshCcw className="me-2 h-4 w-4"/>{tr("مسح الفلاتر")}</Button></div></section>
   <section className="grid min-h-[460px] flex-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
    <div className="chq-panel flex min-h-0 min-w-0 flex-col overflow-hidden">
     <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"><div><h2 className="chq-panel-title">{tr("الشيكات المتاحة للعملية")}</h2><p className="text-xs text-muted-foreground">{tr("تظهر الشيكات التي تسمح حالتها الحالية بتنفيذ العملية فقط.")}</p></div><div className="flex items-center gap-3">{selected.size>0&&<span className="text-sm font-semibold text-primary">{tr("تم اختيار ")}{selected.size}{tr(" شيكات")}</span>}<Button variant="outline" onClick={toggleAll} disabled={!rows.length||saving||loading}>{allSelected?<X className="me-2 h-4 w-4"/>:<CheckCheck className="me-2 h-4 w-4"/>}{allSelected?tr("إلغاء تحديد الكل"):tr("تحديد الكل")}</Button></div></div>
     <div className="min-h-[320px] flex-1 overflow-auto">
      <table className="chq-table min-w-[980px]">
       <thead><tr><th className="w-14">{tr("تحديد")}</th>{[tr("رقم الشيك"),tr("العميل / المستفيد"),tr("المبلغ"),tr("العملة"),tr("الاستحقاق"),tr("البنك والفرع"),tr("السند"),tr("الحالة")].map(x=><th key={x}>{x}</th>)}</tr></thead>
       <tbody>{rows.map(row=><tr key={row.id} onClick={()=>toggle(row.id)} className={selected.has(row.id)?"is-selected":undefined}>
        <td><input type="checkbox" checked={selected.has(row.id)} disabled={saving||loading} aria-label={row.cheq_num} onClick={e=>e.stopPropagation()} onChange={()=>toggle(row.id)} className="h-5 w-5 cursor-pointer accent-emerald-600"/></td>
        <td className="chq-num">{row.cheq_num}</td>
        <td>{row.customer_name||row.cheq_owner_name||"—"}</td>
        <td className="chq-amount"><span dir="ltr">{money.format(Number(row.amount))}</span></td>
        <td>{row.currency_code||"—"}</td>
        <td><span dir="ltr">{String(row.due_date||"").slice(0,10)}</span></td>
        <td>{row.bank_name||row.bank_account_name||row.bank_account||"—"}<small>{row.branch_name}</small></td>
        <td>{row.vch_code||"—"}</td>
        <td><span className="chq-status is-wait">{row.status_name}</span></td>
       </tr>)}</tbody>
      </table>
      {!rows.length&&!loading&&<div className="chq-empty">{tr("لا توجد شيكات تنطبق عليها العملية والفلاتر")}</div>}
     </div>
    </div>
    <aside className="voucher-paper chq-panel h-fit space-y-4 p-4 xl:sticky xl:top-3">
     <div><h2 className="vp-heading">{tr("تنفيذ المجموعة")}</h2><p className="vp-hint">{tr("تنفذ لكل الشيكات المحددة، بسند قيد لكل فرع")}</p>
      <div className="vp-line"><span>{tr("عدد الشيكات")}</span><span dir="ltr">{selected.size}</span></div>
      <div className="vp-total"><span>{tr("الإجمالي")}</span><span dir="ltr">{money.format(total)}</span></div></div>
     <Field label={tr("تاريخ العملية")}><Input type="date" value={operationDate} onChange={e=>setOperationDate(e.target.value)}/></Field>
     {view.targetLabel&&mode==="deposit"&&<div className="relative" onBlur={()=>setTimeout(()=>setTargetOpen(false),100)}><Label>{view.targetLabel}</Label><Input value={targetQuery} onFocus={()=>setTargetOpen(true)} onChange={e=>{setTargetQuery(e.target.value);setTargetId("");setTargetOpen(true)}} placeholder={tr("ابحث بالرقم أو الاسم...")} className="mt-1"/>{targetOpen&&<div className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">{filteredTargets.map(item=><button key={item.id} onMouseDown={e=>e.preventDefault()} onClick={()=>{setTargetId(String(item.id));setTargetQuery(`${item.code?item.code+" — ":""}${item.name||item.bank_name||""}`);setTargetOpen(false)}} className="block w-full rounded-lg p-2 text-start text-sm hover:bg-accent"><b>{item.code}</b> {item.name||item.bank_name}<small className="block text-muted-foreground">{item.branch_name}</small></button>)}{!filteredTargets.length&&<p className="p-3 text-center text-sm text-muted-foreground">{tr("لا توجد نتائج")}</p>}</div>}</div>}
     {view.targetLabel&&mode!=="deposit"&&<div><AutoCompleteAccount label={view.targetLabel} value={targetId} valueMode="id" onValueChange={value=>setTargetId(String(value||""))} onAccountSelect={account=>setTargetId(account?String(account.id):"")} requiredTypeValues={[2,3,4,5,6]} searchAllowedTypeValues={[2,3,4,5,6]} notFoundMessage={tr("الحساب غير موجود أو أنه حساب محاسبي — اختر عميلاً أو مورداً أو مندوباً أو مشتركاً")} showCostCenterButton={false} showCostCenterDialog={false} disabled={saving} placeholder={tr("رقم الحساب أو افتح البحث")} className="w-full"/></div>}
     <Field label={tr("ملاحظة / رقم مستند البنك")}><textarea value={note} onChange={e=>setNote(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border p-3 text-sm outline-none"/></Field>
     {journals.map(journal=><a key={journal.id} href={`/?section=journal-vouchers&voucher_id=${journal.id}`} target="_blank" rel="noopener noreferrer" className="block border-b py-1 text-sm font-semibold text-primary hover:underline">{journal.code}</a>)}
     <Button onClick={()=>void execute()} disabled={saving||loading||!selected.size} className="h-11 w-full text-base font-bold">{saving&&<Loader2 className="me-2 h-5 w-5 animate-spin"/>}{tr("تنفيذ ")}{view.title}</Button>
     <p className="text-xs leading-5 text-muted-foreground">{tr("يتم التحقق من حالة كل شيك مرة أخرى عند الحفظ. عند فشل أي شيك لن تتغير بقية المجموعة.")}</p>
    </aside>
   </section>
  </div>
 </main>
}

function Field({label,children}:{label:string;children:React.ReactNode}){return <div className="space-y-1"><Label>{label}</Label>{children}</div>}
export function ChequeDepositBulkPage(){return <BulkChequeOperation mode="deposit"/>}
export function ChequeEndorseBulkPage(){return <BulkChequeOperation mode="endorse"/>}
export function OutgoingChequeClearBulkPage(){return <BulkChequeOperation mode="clear_outgoing"/>}
