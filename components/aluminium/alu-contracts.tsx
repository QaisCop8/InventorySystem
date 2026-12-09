"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Ban, CheckCircle2, FileSignature, Link2, Loader2, Plus, RefreshCw, RotateCcw, Save, Search, Sparkles, Trash2, Unlink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { normalizeArabicSearch } from "@/lib/arabic-search"
import { voucherHref } from "@/lib/voucher-links"
import { ALU_DIALOG_CLASS, AluDialogHead, AluEmpty, AluFilterBar, AluKpis, AluNotice, AluPage, AluPill, AluSection, AluSegments, AluSteps, AluTable, AluTabs } from "@/components/aluminium/alu-ui"
import { AlarmClock, Scale, Wallet } from "lucide-react"

// عقود ومالية مشاريع الألمنيوم: العقد + جدول الدفعات، ربط سندات القبض والفواتير، والتكلفة الفعلية مقابل التقديرية.
// كل الأرقام تُحسب من السندات (lib/aluminium-contracts.ts).

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const money = (value: unknown) => (value == null ? "—" : Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const pct = (value: unknown) => (value == null ? "—" : `${Number(value).toFixed(1)}%`)
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const CONTRACT_STATUS: Record<string, { label: string; tone: string }> = {
  draft: { label: "مسودة", tone: "slate" },
  signed: { label: "موقّع", tone: "emerald" },
  completed: { label: "منجز", tone: "teal" },
  cancelled: { label: "ملغى", tone: "rose" },
}
const KINDS: Record<string, string> = { advance: "دفعة مقدمة", progress: "دفعة مرحلية", delivery: "عند التوريد", installation: "عند التركيب", retention: "محتجز ضمان", other: "أخرى" }
const STATE: Record<string, { label: string; tone: string }> = {
  paid: { label: "مسددة", tone: "text-emerald-700" }, partial: { label: "جزئية", tone: "text-amber-700" },
  overdue: { label: "متأخرة", tone: "font-bold text-rose-600" }, pending: { label: "قادمة", tone: "text-muted-foreground" },
}
function Pill({ status }: { status: string | null }) {
  if (!status) return <span className="text-xs text-muted-foreground">{tr("بلا عقد")}</span>
  const info = CONTRACT_STATUS[status] || CONTRACT_STATUS.draft
  return <AluPill tone={info.tone}>{tr(info.label)}</AluPill>
}
type Milestone = { id?: number; title: string; kind: string; percent: string; amount: string; due_date: string; notes: string }
type Form = { id: number; quote_id: number | null; contract_date: string; value: string; retention_percent: string; warranty_months: string; start_date: string; end_date: string; terms: string; milestones: Milestone[] }
const openVoucher = (id: number, type: number) => window.open(voucherHref(id, type, sessionStorage.getItem("active_company_id")), "_blank", "noopener,noreferrer")

export default function AluContracts() {
  const can = useTransactionPermission()
  const canCreate = can("alu_contract", "create", true), canUpdate = can("alu_contract", "update", true), canDelete = can("alu_contract", "delete", true), canPost = can("alu_contract", "post", true)
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState("all")
  const [finance, setFinance] = useState<any>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [tab, setTab] = useState<"contract" | "receipts" | "invoices" | "cost">("contract")
  const [busy, setBusy] = useState("")
  const [formError, setFormError] = useState("")
  const [prompt, setPrompt] = useState<null | { action: "reopen" | "cancel" | "delete"; reason: string }>(null)
  const [candidates, setCandidates] = useState<any[] | null>(null)
  const [candidateKind, setCandidateKind] = useState<"receipt" | "invoice">("receipt")
  const [candidateSearch, setCandidateSearch] = useState("")
  const [linkDraft, setLinkDraft] = useState<Record<number, { amount: string; milestone_id: string }>>({})

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(""), 2500) }
  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch("/api/aluminium/contracts", { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تحميل عقود المشاريع")))
      setRows((await response.json()).projects || [])
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر تحميل عقود المشاريع")) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const apply = (data: any) => {
    setFinance(data)
    const contract = data.contract
    setForm(contract ? {
      id: contract.id, quote_id: contract.quote_id, contract_date: str(contract.contract_date), value: str(Number(contract.value)), retention_percent: str(Number(contract.retention_percent)),
      warranty_months: str(contract.warranty_months), start_date: str(contract.start_date), end_date: str(contract.end_date), terms: str(contract.terms),
      milestones: (data.milestones || []).map((row: any) => ({ id: row.id, title: row.title, kind: row.kind, percent: row.percent == null ? "" : str(row.percent), amount: str(row.amount), due_date: str(row.due_date), notes: str(row.notes) })),
    } : {
      id: 0, quote_id: data.quote?.id || null, contract_date: today(), value: data.quote ? str(Number(data.quote.grand_total)) : "", retention_percent: "0", warranty_months: "12",
      start_date: "", end_date: "", terms: "", milestones: [],
    })
  }
  const open = async (projectId: number) => {
    setBusy("open"); setFormError(""); setPrompt(null); setCandidates(null)
    try {
      const response = await fetch(`/api/aluminium/contracts?project_id=${projectId}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر فتح المشروع")))
      apply(await response.json()); setTab("contract")
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر فتح المشروع")) } finally { setBusy("") }
  }
  const post = async (body: Record<string, unknown>, okText: string) => {
    setBusy(String(body.action)); setFormError("")
    try {
      const response = await fetch("/api/aluminium/contracts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_id: finance.project.id, ...body }) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تنفيذ العملية")))
      const data = await response.json()
      if (data.finance) apply(data.finance)
      flash(okText); void load()
      return true
    } catch (err) { setFormError(err instanceof Error ? err.message : tr("تعذر تنفيذ العملية")); return false } finally { setBusy("") }
  }
  const suggest = async () => {
    if (!form) return
    const response = await fetch(`/api/aluminium/contracts?suggest=${Number(form.value) || 0}&retention=${Number(form.retention_percent) || 0}`, { cache: "no-store" })
    if (!response.ok) { setFormError(await errorText(response, tr("تعذر اقتراح الدفعات"))); return }
    const data = await response.json()
    setForm({ ...form, milestones: data.milestones.map((row: any) => ({ title: tr(row.title), kind: row.kind, percent: str(row.percent), amount: str(row.amount), due_date: "", notes: "" })) })
  }
  const findCandidates = async (kind = candidateKind) => {
    const response = await fetch(`/api/aluminium/contracts?project_id=${finance.project.id}&candidates=${kind}&q=${encodeURIComponent(candidateSearch)}`, { cache: "no-store" })
    if (!response.ok) { setFormError(await errorText(response, tr("تعذر البحث"))); return }
    setCandidates((await response.json()).vouchers || [])
  }
  const runPrompt = async () => {
    if (!prompt || !form) return
    if (prompt.action === "delete") {
      setBusy("delete")
      const response = await fetch(`/api/aluminium/contracts?id=${form.id}`, { method: "DELETE" })
      setBusy("")
      if (!response.ok) { setFormError(await errorText(response, tr("تعذر حذف العقد"))); return }
      setPrompt(null); flash(tr("تم حذف العقد")); void load(); void open(finance.project.id); return
    }
    if (await post({ action: prompt.action, id: form.id, reason: prompt.reason }, tr("تم تغيير حالة العقد"))) setPrompt(null)
  }

  const filtered = useMemo(() => {
    const needle = normalizeArabicSearch(search)
    return rows.filter((row) => {
      if (filter === "none" && row.contract_id) return false
      if (filter === "overdue" && !(row.overdue_milestones > 0)) return false
      if (["draft", "signed", "completed"].includes(filter) && row.contract_status !== filter) return false
      return !needle || normalizeArabicSearch(`${row.project_code} ${row.project_name} ${row.customer_name || ""} ${row.contract_no || ""}`).includes(needle)
    })
  }, [rows, search, filter])

  const contract = finance?.contract
  const editable = !!form && (!contract || contract.status === "draft") && (contract ? canUpdate : canCreate)
  const s = finance?.summary
  const value = Number(form?.value) || 0
  const scheduled = (form?.milestones || []).reduce((sum, row) => sum + (row.percent !== "" ? (value * Number(row.percent)) / 100 : Number(row.amount) || 0), 0)
  const kpis = useMemo(() => ({
    value: rows.reduce((sum, row) => sum + Number(row.contract_value || 0), 0),
    received: rows.reduce((sum, row) => sum + Number(row.received || 0), 0),
    balance: rows.reduce((sum, row) => sum + Number(row.balance || 0), 0),
    overdue: rows.filter((row) => Number(row.overdue_milestones) > 0).length,
  }), [rows])
  const filterCount = (key: string) => rows.filter((row) => key === "all" ? true : key === "none" ? !row.contract_id : key === "overdue" ? Number(row.overdue_milestones) > 0 : row.contract_status === key).length
  const setMilestone = (index: number, patch: Partial<Milestone>) => form && setForm({ ...form, milestones: form.milestones.map((row, i) => (i === index ? { ...row, ...patch } : row)) })

  return (
    <AluPage>
      <AluNotice text={notice} />
      <VoucherListHero title={tr("عقود ومالية المشاريع")} category={tr("الألمنيوم")} icon={FileSignature}
        subtitle={tr("العقد وجدول الدفعات، التحصيل والفواتير، والتكلفة الفعلية مقابل التقديرية لكل مشروع")}
        actions={<button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /><span className="max-sm:hidden">{tr("تحديث")}</span></button>} />
      {error && <FormErrorMessages error={error} />}
      <AluKpis items={[
        { label: tr("قيمة العقود"), value: money(kpis.value), icon: FileSignature, tone: "primary" },
        { label: tr("المقبوض"), value: money(kpis.received), icon: Wallet, tone: "emerald" },
        { label: tr("المتبقي"), value: money(kpis.balance), icon: Scale, tone: "amber" },
        { label: tr("مشاريع عليها دفعات متأخرة"), value: kpis.overdue, icon: AlarmClock, tone: kpis.overdue ? "rose" : "emerald" },
      ]} />
      <AluFilterBar search={search} onSearch={setSearch} placeholder={tr("بحث بالمشروع أو العميل أو رقم العقد")}>
        <AluSegments value={filter} onChange={setFilter} options={[["all", "الكل"], ["none", "بلا عقد"], ["overdue", "عليها دفعات متأخرة"], ...["draft", "signed", "completed"].map((key) => [key, CONTRACT_STATUS[key].label])].map(([key, label]) => ({ value: key, label: tr(label), count: filterCount(key) }))} />
      </AluFilterBar>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {loading && !rows.length ? <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          : !filtered.length ? <AluEmpty icon={FileSignature} text={tr("لا توجد مشاريع")} />
          : (
          <AluTable className="max-h-full" footer={<><span>{tr("{0} من {1} مشروع", filtered.length, rows.length)}</span><span>{tr("المتبقي")}: <b>{money(filtered.reduce((sum, row) => sum + Number(row.balance || 0), 0))}</b></span></>}>
            <table>
              <thead><tr>
                {["رقم العقد", "المشروع", "العميل", "تاريخ العقد", "قيمة العقد", "المقبوض", "المتبقي", "دفعات متأخرة", "العقد"].map((label) => <th key={label}>{tr(label)}</th>)}
              </tr></thead>
              <tbody>
                {filtered.map((row) => {
                  const paidPct = Number(row.contract_value) > 0 ? Math.min(100, Number(row.received || 0) / Number(row.contract_value) * 100) : 0
                  return (
                    <tr key={row.project_id} onClick={() => void open(row.project_id)} className="cursor-pointer">
                      <td>{row.contract_no ? <span className="alu-code">{row.contract_no}</span> : <span className="text-muted-foreground">—</span>}</td>
                      <td><span className="font-semibold">{row.project_name}</span><span className="block text-xs text-muted-foreground" dir="ltr">{row.project_code}</span></td>
                      <td>{row.customer_name || "—"}</td>
                      <td className="whitespace-nowrap tabular-nums">{row.contract_date || "—"}</td>
                      <td className="tabular-nums">{money(row.contract_value)}</td>
                      <td><div className="flex items-center gap-2 tabular-nums"><span className="h-1.5 w-12 overflow-hidden rounded-full bg-muted max-md:hidden"><span className="block h-full rounded-full bg-emerald-600" style={{ width: `${paidPct}%` }} /></span>{money(row.received)}</div></td>
                      <td className="font-semibold tabular-nums">{money(row.balance)}</td>
                      <td className={row.overdue_milestones > 0 ? "font-bold text-rose-600" : ""}>{row.contract_id ? row.overdue_milestones : "—"}</td>
                      <td><Pill status={row.contract_status} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </AluTable>
          )}
      </div>

      <Dialog open={finance !== null} onOpenChange={(value) => { if (!value) { setFinance(null); setForm(null) } }}>
        <DialogContent className={`${ALU_DIALOG_CLASS} alu-dialog-body gap-2.5 p-3 sm:max-w-[1400px] sm:p-4`} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {finance && form && s && (
            <>
              <div className="flex flex-wrap items-center gap-2 pe-8">
                <DialogTitle asChild>
                  <div className="min-w-0 flex-1"><AluDialogHead icon={FileSignature} title={finance.project.name} code={contract?.contract_no || finance.project.code}
                    badges={contract ? <Pill status={contract.status} /> : <AluPill tone="slate">{tr("بلا عقد")}</AluPill>}
                    meta={[finance.project.code, finance.project.customer_name, contract?.status_reason ? `${tr("السبب")}: ${contract.status_reason}` : ""].filter(Boolean).join(" · ")} /></div>
                </DialogTitle>
                <div className="flex flex-wrap gap-1.5">
                  {editable && <Button size="sm" onClick={() => void post({ action: "save", ...form }, tr("تم حفظ العقد"))} disabled={!!busy}>{busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{contract ? tr("حفظ") : tr("إنشاء العقد")}</Button>}
                  {contract && canPost && contract.status === "draft" && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => void post({ action: "sign", id: contract.id }, tr("تم توقيع العقد"))} disabled={!!busy}><FileSignature className="h-4 w-4" />{tr("توقيع")}</Button>}
                  {contract && canPost && contract.status === "signed" && <Button size="sm" variant="outline" onClick={() => void post({ action: "complete", id: contract.id }, tr("تم إنجاز العقد"))} disabled={!!busy}><CheckCircle2 className="h-4 w-4" />{tr("إنجاز العقد")}</Button>}
                  {contract && canPost && ["signed", "completed"].includes(contract.status) && <Button size="sm" variant="outline" onClick={() => setPrompt({ action: "reopen", reason: "" })} disabled={!!busy}><RotateCcw className="h-4 w-4" />{tr("إعادة فتح")}</Button>}
                  {contract && canPost && contract.status !== "cancelled" && <Button size="sm" variant="outline" onClick={() => setPrompt({ action: "cancel", reason: "" })} disabled={!!busy}><Ban className="h-4 w-4" />{tr("إلغاء العقد")}</Button>}
                  {contract && canDelete && contract.status === "draft" && <Button size="sm" variant="outline" className="text-rose-700" onClick={() => setPrompt({ action: "delete", reason: "" })} disabled={!!busy}><Trash2 className="h-4 w-4" />{tr("حذف")}</Button>}
                </div>
              </div>
              {formError && <FormErrorMessages error={formError} />}
              {prompt && (
                <div className="flex flex-wrap items-end gap-2 rounded-xl border-2 border-rose-300 bg-rose-50 p-2 dark:border-rose-800 dark:bg-rose-950/30">
                  <b className="text-sm">{prompt.action === "delete" ? tr("حذف العقد وجدول دفعاته؟") : prompt.action === "reopen" ? tr("سبب إعادة الفتح") : tr("سبب الإلغاء")}</b>
                  {prompt.action !== "delete" && <Input autoFocus value={prompt.reason} onChange={(event) => setPrompt({ ...prompt, reason: event.target.value })} className="h-9 max-w-md flex-1" />}
                  <Button size="sm" variant="destructive" onClick={() => void runPrompt()} disabled={!!busy}>{tr("تأكيد")}</Button>
                  <Button size="sm" variant="outline" onClick={() => setPrompt(null)}>{tr("تراجع")}</Button>
                </div>
              )}
              {contract && contract.status !== "cancelled" && (
                <div className="rounded-xl border bg-card px-2 py-2.5 sm:px-4">
                  <AluSteps steps={["draft", "signed", "completed"].map((key) => ({ value: key, label: tr(CONTRACT_STATUS[key].label) }))} current={contract.status} />
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {[["قيمة العقد", money(s.contract_value)], ["المفوتر", money(s.invoiced)], ["المقبوض", money(s.received)], ["متأخر الدفعات", money(s.overdue)],
                  ["التكلفة التقديرية", money(s.estimated_cost)], ["التكلفة الفعلية", money(s.actual_cost)]].map(([label, val]) => (
                  <div key={label} className={`rounded-xl border bg-card px-3 py-2 ${label === "متأخر الدفعات" && Number(s.overdue) > 0 ? "border-rose-300 bg-rose-50 dark:bg-rose-950/30" : ""}`}><div className="truncate text-[11px] font-semibold text-muted-foreground">{tr(label)}</div><div className="text-base font-bold tabular-nums" dir="ltr">{val}</div></div>
                ))}
              </div>
              <AluTabs value={tab} onChange={(key) => { setTab(key); setCandidates(null) }} tabs={([["contract", "العقد وجدول الدفعات", undefined], ["receipts", "التحصيل", finance.receipts.length], ["invoices", "الفواتير", finance.invoices.length], ["cost", "التكلفة والربحية", undefined]] as const).map(([key, label, count]) => ({ key, label: tr(label), count }))} />
              <div className="min-h-0 flex-1 overflow-auto">
                {tab === "contract" && (
                  <div className="space-y-3 pt-1">
                    {!finance.quote && !contract && <p className="text-sm text-amber-700">{tr("لا يوجد عرض سعر معتمد للمشروع — أدخل قيمة العقد يدوياً")}</p>}
                    {finance.quote && <p className="text-xs text-muted-foreground">{tr("العرض المعتمد")}: {finance.quote.quote_no} · {tr("الإجمالي")} {money(finance.quote.grand_total)} · {tr("التكلفة")} {money(finance.quote.cost_total)}{finance.quote.sales_order_number ? ` · ${tr("طلبية المبيعات")} ${finance.quote.sales_order_number}` : ""}</p>}
                    <AluSection title={tr("بيانات العقد")}>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                      {([["contract_date", "تاريخ العقد", "date"], ["value", "قيمة العقد", "number"], ["retention_percent", "محتجز الضمان %", "number"], ["warranty_months", "مدة الضمان (شهر)", "number"], ["start_date", "تاريخ البدء", "date"], ["end_date", "تاريخ الانتهاء", "date"]] as const).map(([key, label, type]) => (
                        <div key={key} className="grid gap-1"><Label className="text-xs">{tr(label)}</Label>
                          <Input type={type} disabled={!editable} value={(form as any)[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} className="h-9" /></div>
                      ))}
                    </div>
                    <div className="mt-2 grid gap-1"><Label className="text-xs">{tr("شروط العقد")}</Label>
                      <textarea disabled={!editable} value={form.terms} onChange={(event) => setForm({ ...form, terms: event.target.value })} rows={3} className="rounded-lg border bg-background p-2 text-sm" /></div>
                    </AluSection>
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="alu-section-title">{tr("جدول الدفعات")}</b>
                      <span className={`text-xs ${scheduled > value + 0.01 ? "font-bold text-rose-600" : "text-muted-foreground"}`}>{tr("المجدول")} {money(scheduled)} / {money(value)}</span>
                      {editable && <Button size="sm" variant="outline" onClick={() => void suggest()}><Sparkles className="h-4 w-4" />{tr("اقتراح جدول")}</Button>}
                      {editable && <Button size="sm" variant="outline" onClick={() => setForm({ ...form, milestones: [...form.milestones, { title: "", kind: "progress", percent: "", amount: "", due_date: "", notes: "" }] })}><Plus className="h-4 w-4" />{tr("دفعة")}</Button>}
                    </div>
                    <AluTable>
                    <table>
                      <thead><tr>{["الوصف", "النوع", "النسبة %", "المبلغ", "الاستحقاق", "المسدد", "الحالة", ""].map((label, index) => <th key={index}>{tr(label)}</th>)}</tr></thead>
                      <tbody>
                        {!form.milestones.length && <tr><td colSpan={8} className="p-4 text-center text-muted-foreground">{tr("لا توجد دفعات — اضغط «اقتراح جدول»")}</td></tr>}
                        {form.milestones.map((row, index) => {
                          const saved = finance.milestones.find((item: any) => Number(item.id) === Number(row.id))
                          return (
                            <tr key={row.id || `n${index}`} className="border-t">
                              <td className="px-1 py-1"><Input disabled={!editable} value={row.title} onChange={(event) => setMilestone(index, { title: event.target.value })} className="h-8" /></td>
                              <td className="px-1 py-1"><select disabled={!editable} className="h-8 rounded-lg border bg-background px-1 text-sm" value={row.kind} onChange={(event) => setMilestone(index, { kind: event.target.value })}>
                                {Object.entries(KINDS).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}</select></td>
                              <td className="px-1 py-1"><Input type="number" disabled={!editable} value={row.percent} onChange={(event) => setMilestone(index, { percent: event.target.value })} className="h-8 w-20" /></td>
                              <td className="px-1 py-1"><Input type="number" disabled={!editable || row.percent !== ""} value={row.percent !== "" ? str(Math.round((value * Number(row.percent))) / 100) : row.amount} onChange={(event) => setMilestone(index, { amount: event.target.value })} className="h-8 w-28" /></td>
                              <td className="px-1 py-1"><Input type="date" disabled={!editable} value={row.due_date} onChange={(event) => setMilestone(index, { due_date: event.target.value })} className="h-8" /></td>
                              <td className="px-2 py-1">{saved ? money(saved.paid) : "—"}</td>
                              <td className={`px-2 py-1 text-xs ${saved ? STATE[saved.state]?.tone : ""}`}>{saved ? tr(STATE[saved.state]?.label || "") : "—"}</td>
                              <td className="alu-cell-actions px-1 py-1">{editable && <button type="button" title={tr("حذف")} className="text-rose-600" onClick={() => setForm({ ...form, milestones: form.milestones.filter((_, i) => i !== index) })}><Trash2 className="h-4 w-4" /></button>}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    </AluTable>
                    {s.warranty_until && <p className="text-sm">{tr("الضمان ساري حتى")}: <b>{s.warranty_until}</b> · {tr("المحتجز")}: {money(s.retention)}</p>}
                  </div>
                )}

                {(tab === "receipts" || tab === "invoices") && (
                  <div className="space-y-3 pt-1">
                    <AluTable>
                    <table>
                      <thead><tr>{(tab === "receipts" ? ["السند", "التاريخ", "مبلغ السند", "المخصص للمشروع", "الدفعة", ""] : ["الفاتورة", "التاريخ", "المبلغ", "المصدر", ""]).map((label, index) => <th key={index}>{tr(label)}</th>)}</tr></thead>
                      <tbody>
                        {tab === "receipts" && finance.receipts.map((row: any) => (
                          <tr key={row.link_id} className={`border-t ${Number(row.status) === 3 ? "line-through opacity-50" : ""}`}>
                            <td className="px-2 py-1"><button type="button" className="alu-code underline" onClick={() => openVoucher(row.voucher_id, row.vch_type)}>{row.vch_code}</button></td>
                            <td className="px-2 py-1">{row.vch_date}</td><td className="px-2 py-1">{money(row.amount)}</td><td className="px-2 py-1 font-bold">{money(row.allocated)}</td>
                            <td className="px-2 py-1">{finance.milestones.find((m: any) => Number(m.id) === Number(row.milestone_id))?.title || tr("غير مخصص لدفعة")}</td>
                            <td className="px-2 py-1">{canUpdate && <button type="button" title={tr("فك الربط")} className="text-rose-600" onClick={() => void post({ action: "unlink", link_id: row.link_id }, tr("تم فك الربط"))}><Unlink className="h-4 w-4" /></button>}</td>
                          </tr>
                        ))}
                        {tab === "invoices" && finance.invoices.map((row: any) => {
                          const link = row.manual ? (finance.invoice_links || []).find((item: any) => Number(item.voucher_id) === Number(row.id)) : null
                          return (
                            <tr key={row.id} className="border-t">
                              <td className="px-2 py-1"><button type="button" className="alu-code underline" onClick={() => openVoucher(row.id, row.vch_type)}>{row.vch_code}</button></td>
                              <td className="px-2 py-1">{row.vch_date}</td><td className="px-2 py-1">{money(row.amount)}</td>
                              <td className="px-2 py-1 text-xs">{row.manual ? tr("ربط يدوي") : tr("من طلبية المبيعات")}</td>
                              <td className="px-2 py-1">{canUpdate && link && <button type="button" title={tr("فك الربط")} className="text-rose-600" onClick={() => void post({ action: "unlink", link_id: link.link_id }, tr("تم فك الربط"))}><Unlink className="h-4 w-4" /></button>}</td>
                            </tr>
                          )
                        })}
                        {tab === "invoices" && finance.returns.map((row: any) => (
                          <tr key={`r${row.id}`} className="border-t text-rose-700"><td className="px-2 py-1 font-mono">{row.vch_code}</td><td className="px-2 py-1">{row.vch_date}</td><td className="px-2 py-1">−{money(row.amount)}</td><td className="px-2 py-1 text-xs">{tr("مرتجع مبيعات")}</td><td /></tr>
                        ))}
                        {((tab === "receipts" && !finance.receipts.length) || (tab === "invoices" && !finance.invoices.length)) && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">{tr("لا توجد")}</td></tr>}
                      </tbody>
                    </table>
                    </AluTable>
                    {canUpdate && (
                      <div className="space-y-2 rounded-xl border-2 border-dashed bg-card p-3">
                        <div className="flex flex-wrap gap-2">
                          <Input value={candidateSearch} onChange={(event) => setCandidateSearch(event.target.value)} placeholder={tr("بحث برقم السند أو البيان")} className="h-9 max-w-sm"
                            onKeyDown={(event) => { if (event.key === "Enter") { const kind = tab === "invoices" ? "invoice" : "receipt"; setCandidateKind(kind); void findCandidates(kind) } }} />
                          <Button size="sm" variant="outline" onClick={() => { const kind = tab === "invoices" ? "invoice" : "receipt"; setCandidateKind(kind); void findCandidates(kind) }}><Search className="h-4 w-4" />
                            {tab === "invoices" ? tr("فواتير العميل غير المربوطة") : tr("سندات قبض العميل")}</Button>
                        </div>
                        {candidates && !candidates.length && <p className="text-xs text-muted-foreground">{tr("لا توجد سندات متاحة لعميل المشروع")}</p>}
                        {candidates?.map((row) => {
                          const draft = linkDraft[row.id] || { amount: "", milestone_id: "" }
                          return (
                            <div key={row.id} className="flex flex-wrap items-center gap-2 border-t py-1 text-sm">
                              <span className="font-mono">{row.vch_code}</span><span className="text-xs text-muted-foreground">{row.vch_date} · {row.note || ""}</span>
                              <span className="text-xs">{tr("المتاح")}: <b>{money(row.free_amount)}</b></span>
                              {candidateKind === "receipt" && <>
                                <Input type="number" value={draft.amount} placeholder={money(row.free_amount)} onChange={(event) => setLinkDraft({ ...linkDraft, [row.id]: { ...draft, amount: event.target.value } })} className="h-8 w-28" />
                                <select className="h-8 rounded-lg border bg-background px-1 text-sm" value={draft.milestone_id} onChange={(event) => setLinkDraft({ ...linkDraft, [row.id]: { ...draft, milestone_id: event.target.value } })}>
                                  <option value="">{tr("بلا دفعة")}</option>{finance.milestones.map((m: any) => <option key={m.id} value={m.id}>{m.title} ({money(m.remaining)})</option>)}</select></>}
                              <Button size="sm" variant="ghost" className="ms-auto h-7" disabled={!!busy}
                                onClick={async () => { if (await post({ action: "link", voucher_id: row.id, amount: draft.amount, milestone_id: draft.milestone_id }, tr("تم الربط"))) void findCandidates(candidateKind) }}><Link2 className="h-4 w-4" />{tr("ربط")}</Button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                {tab === "cost" && (
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                      {[["هامش تقديري", `${money(s.estimated_margin)} (${pct(s.estimated_margin_pct)})`], ["تكلفة الإنتاج الفعلية", money(s.production_cost)], ["مصاريف مباشرة (مركز التكلفة)", money(s.expense_cost)],
                        ["انحراف التكلفة", s.cost_variance == null ? "—" : `${money(s.cost_variance)} (${pct(s.cost_variance_pct)})`], ["الهامش الفعلي", s.actual_margin == null ? "—" : `${money(s.actual_margin)} (${pct(s.actual_margin_pct)})`],
                        ["غير مفوتر من العقد", money(s.uninvoiced)], ["ذمم المشروع (مفوتر − مقبوض)", money(s.receivable)], ["المحتجز", money(s.retention)]].map(([label, val]) => (
                        <div key={label} className="rounded-xl border bg-card px-3 py-2"><div className="text-[11px] font-semibold text-muted-foreground">{tr(label)}</div><div className={`text-base font-bold tabular-nums ${label === "انحراف التكلفة" && Number(s.cost_variance) > 0 ? "text-rose-600" : ""}`}>{val}</div></div>
                      ))}
                    </div>
                    <div className="grid gap-3 lg:grid-cols-2">
                      <div className="alu-section"><b className="alu-section-title mb-2">{tr("سندات الإنتاج المرحّلة (أوامر التصنيع)")}</b>
                        {!finance.production.length && <p className="p-2 text-xs text-muted-foreground">{tr("لا توجد")}</p>}
                        {finance.production.map((row: any) => <div key={row.id} className="flex gap-2 border-t py-1 text-sm"><span className="font-mono">{row.code}</span><span className="text-xs text-muted-foreground">{row.vch_date} · {row.wo_no}</span><span className="ms-auto">{money(row.cost)}</span></div>)}
                      </div>
                      <div className="alu-section"><b className="alu-section-title mb-2">{tr("المصاريف حسب الحساب")}</b>
                        {!finance.project.cost_center_id && <p className="p-2 text-xs text-amber-700">{tr("لا يوجد مركز تكلفة للمشروع — حدده في بطاقة المشروع وسجّل المصاريف عليه لتظهر هنا")}</p>}
                        {finance.project.cost_center_id && <p className="text-xs text-muted-foreground">{tr("مركز التكلفة")}: {finance.project.cost_center_name || finance.project.cost_center_id}</p>}
                        {finance.project.cost_center_id && !finance.expenses.length && <p className="p-2 text-xs text-muted-foreground">{tr("لا توجد مصاريف على مركز التكلفة")}</p>}
                        {finance.expenses.map((row: any) => <div key={row.account_id} className="flex gap-2 border-t py-1 text-sm"><span className="font-mono text-xs">{row.account_code}</span><span>{row.account_name}</span><span className="ms-auto">{money(row.amount)}</span></div>)}
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">{tr("التقديرية = تكلفة العرض المعتمد. الفعلية = تكلفة المنتجات في سندات الإنتاج المرحّلة + القيود المدينة على حسابات قائمة الدخل بمركز تكلفة المشروع (عدا فواتير المبيعات ومرتجعاتها). المبالغ بالعملة الأساسية.")}</p>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AluPage>
  )
}
