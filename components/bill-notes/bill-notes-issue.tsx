"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Plus, RefreshCw, ScrollText, Search, Trash2, Wand2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { ReportGrid } from "@/components/reports/report-grid"
import { formatAmount } from "@/lib/decimals"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { voucherHref } from "@/lib/voucher-links"
import { BillStatusBadge, type BillCurrency, printBills } from "@/components/bill-notes/bill-notes-shared"

// إصدار الكمبيالات الواردة/الصادرة (lib/bill-notes.ts): إصدار لطرف واحد يضم كمبيالة أو أكثر،
// مع مولّد أقساط (العدد، المبلغ، أول استحقاق، شهري أو كل N يوم، تقريب) والكفيل و«قيمة عن» — كالشامل.

type BillRow = { key: string; id?: number; bill_no: string; due_date: string; amount: string; note: string; status?: number; paid_amount?: number }
type SetForm = {
  id: number | null; ref_code: string; set_date: string; account_id: string; account_name: string; currency_id: string; rate: string
  payment_for: string; bondsman: string; bondsman2: string; bondsman_address: string; note: string; issue_journal_id: number | null; issue_journal_code: string
}
type SetRow = { id: number; ref_code: string; set_date: string; account_code: string; account_name: string; total_amount: number; paid_amount: number; bills_count: number; next_due: string | null; currency_name: string; issue_journal_code: string | null }

// نافذة كبيرة كشاشات الألمنيوم (ALU_DIALOG_CLASS)
const DIALOG_CLASS = "flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-7xl flex-col gap-0 overflow-hidden rounded-2xl p-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:rounded-none"
const today = () => new Date().toISOString().slice(0, 10)
const newKey = () => Math.random().toString(36).slice(2)
const num = (value: unknown) => Number(value) || 0
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
const emptyForm = (): SetForm => ({
  id: null, ref_code: "", set_date: today(), account_id: "", account_name: "", currency_id: "", rate: "1",
  payment_for: "", bondsman: "", bondsman2: "", bondsman_address: "", note: "", issue_journal_id: null, issue_journal_code: "",
})
const emptyGenerator = () => ({ first_no: "", count: "12", total: "", each: "", round_to: "", first_due: "", period: "month" as "month" | "days", days: "30" })

/** الرقم التالي مع الحفاظ على الأصفار البادئة: A-009 ← A-010 */
export function incrementCode(code: string, step = 1) {
  const match = /^(.*?)(\d+)(\D*)$/.exec(code)
  if (!match) return `${code}${step}`
  const next = String(Number(match[2]) + step).padStart(match[2].length, "0")
  return `${match[1]}${next}${match[3]}`
}
function addMonths(iso: string, months: number) {
  const [year, month, day] = iso.split("-").map(Number)
  const target = new Date(Date.UTC(year, month - 1 + months, 1))
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(day, last))
  return target.toISOString().slice(0, 10)
}
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

export default function BillNotesIssue({ direction }: { direction: 1 | 2 }) {
  const incoming = direction === 1
  const title = incoming ? tr("إصدار الكمبيالات الواردة") : tr("إصدار الكمبيالات الصادرة")
  const partyLabel = incoming ? tr("العميل (المدين بالكمبيالة)") : tr("المورد (المستفيد)")

  const [open, setOpen] = useState(false)
  const [formError, setFormError] = useState("")
  const [rows, setRows] = useState<SetRow[]>([])
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [currencies, setCurrencies] = useState<BillCurrency[]>([])
  const [baseCurrencyId, setBaseCurrencyId] = useState(1)
  const [form, setForm] = useState<SetForm>(emptyForm)
  const [bills, setBills] = useState<BillRow[]>([])
  const [generator, setGenerator] = useState(emptyGenerator)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState<null | "delete" | "unsaved" | "regenerate">(null)
  const pendingRef = useRef<(() => void) | null>(null)

  const locked = bills.some((bill) => (bill.status || 1) !== 1 || num(bill.paid_amount) > 0)
  const total = useMemo(() => round2(bills.reduce((sum, bill) => sum + num(bill.amount), 0)), [bills])
  const currency = currencies.find((row) => String(row.id) === form.currency_id)

  const loadList = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch(`/api/bill-notes?direction=${direction}&search=${encodeURIComponent(search)}`, { cache: "no-store" })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل الكمبيالات"))
      setRows(body.rows || [])
    } catch (cause) { setError(cause instanceof Error ? cause.message : tr("تعذر تحميل الكمبيالات")) } finally { setLoading(false) }
  }, [direction, search])

  useEffect(() => { void loadList() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    fetch(`/api/bill-notes?direction=${direction}&view=meta`, { cache: "no-store" }).then((response) => response.json()).then((body) => {
      setCurrencies(body.currencies || []); setBaseCurrencyId(Number(body.base_currency_id) || 1)
    }).catch(() => undefined)
  }, [direction])

  const patch = (next: Partial<SetForm>) => { setForm((current) => ({ ...current, ...next })); setDirty(true) }
  const patchBill = (key: string, next: Partial<BillRow>) => { setBills((current) => current.map((bill) => bill.key === key ? { ...bill, ...next } : bill)); setDirty(true) }

  const lookupRate = useCallback(async (currencyId: string, date: string) => {
    if (!currencyId || Number(currencyId) === baseCurrencyId) { setForm((current) => ({ ...current, rate: "1" })); return }
    try {
      const response = await fetch(`/api/exchange-rates/lookup?currency_id=${currencyId}&date=${date}`, { cache: "no-store" })
      const body = await response.json()
      if (Number(body.rate) > 0) setForm((current) => ({ ...current, rate: String(body.rate) }))
    } catch { /* السعر يدوي */ }
  }, [baseCurrencyId])

  const startNew = useCallback(async () => {
    setFormError("")
    const next = emptyForm()
    next.currency_id = String(baseCurrencyId)
    try {
      const response = await fetch(`/api/bill-notes?direction=${direction}&view=next-code`, { cache: "no-store" })
      const body = await response.json()
      if (body.code) next.ref_code = String(body.code)
    } catch { /* يُولَّد عند الحفظ */ }
    setForm(next)
    setBills([])
    setGenerator({ ...emptyGenerator(), first_due: addMonths(today(), 1) })
    setDirty(false)
    setOpen(true)
  }, [baseCurrencyId, direction])

  const openSet = useCallback(async (id: number) => {
    setFormError("")
    try {
      const response = await fetch(`/api/bill-notes?direction=${direction}&id=${id}`, { cache: "no-store" })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر فتح الإصدار"))
      const set = body.set
      setForm({
        id: Number(set.id), ref_code: String(set.ref_code || ""), set_date: String(set.set_date || today()), account_id: String(set.account_id || ""),
        account_name: String(set.account_name || ""), currency_id: String(set.currency_id || baseCurrencyId), rate: String(set.rate || 1),
        payment_for: set.payment_for || "", bondsman: set.bondsman || "", bondsman2: set.bondsman2 || "", bondsman_address: set.bondsman_address || "",
        note: set.note || "", issue_journal_id: set.issue_journal_id ? Number(set.issue_journal_id) : null, issue_journal_code: set.issue_journal_code || "",
      })
      setBills((set.bills || []).map((bill: any) => ({
        key: newKey(), id: Number(bill.id), bill_no: String(bill.bill_no), due_date: String(bill.due_date), amount: String(bill.amount),
        note: bill.note || "", status: Number(bill.status), paid_amount: Number(bill.paid_amount) || 0,
      })))
      setGenerator(emptyGenerator())
      setDirty(false)
      setOpen(true)
    } catch (cause) { (open ? setFormError : setError)(cause instanceof Error ? cause.message : tr("تعذر فتح الإصدار")) }
  }, [baseCurrencyId, direction])

  const generate = (force = false) => {
    const count = Math.round(num(generator.count))
    if (!(count > 0)) { setFormError(tr("أدخل عدد الكمبيالات")); return }
    if (!generator.first_no.trim()) { setFormError(tr("أدخل رقم أول كمبيالة")); return }
    if (!generator.first_due) { setFormError(tr("أدخل تاريخ أول استحقاق")); return }
    const totalAmount = num(generator.total) || num(generator.each) * count
    if (!(totalAmount > 0)) { setFormError(tr("أدخل المبلغ الإجمالي أو قيمة الكمبيالة")); return }
    if (bills.length && !force) { setConfirm("regenerate"); return }
    const roundTo = num(generator.round_to)
    const raw = num(generator.each) > 0 && !num(generator.total) ? num(generator.each) : totalAmount / count
    const each = roundTo > 0 ? Math.floor(raw / roundTo) * roundTo : round2(raw)
    const lastAmount = round2(totalAmount - each * (count - 1))
    const days = Math.max(1, Math.round(num(generator.days)))
    const next: BillRow[] = Array.from({ length: count }, (_, index) => ({
      key: newKey(),
      bill_no: incrementCode(generator.first_no.trim(), index),
      due_date: generator.period === "month" ? addMonths(generator.first_due, index) : addDays(generator.first_due, days * index),
      amount: String(index === count - 1 ? lastAmount : round2(each)),
      note: "",
    }))
    setBills(next); setDirty(true); setFormError("")
  }

  const save = async () => {
    setSaving(true); setFormError(""); setNotice("")
    try {
      const response = await fetch("/api/bill-notes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save", direction, id: form.id, ref_code: form.ref_code, set_date: form.set_date, account_id: Number(form.account_id) || 0,
          currency_id: Number(form.currency_id) || null, rate: num(form.rate), payment_for: form.payment_for, bondsman: form.bondsman, bondsman2: form.bondsman2,
          bondsman_address: form.bondsman_address, note: form.note,
          bills: bills.map((bill) => ({ id: bill.id, bill_no: bill.bill_no, due_date: bill.due_date, amount: num(bill.amount), note: bill.note, issue_date: form.set_date })),
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر حفظ الكمبيالات"))
      setDirty(false)
      setNotice(body.journal?.code ? tr("تم حفظ الإصدار {0} وإنشاء سند القيد {1}", body.ref_code, body.journal.code) : tr("تم حفظ الإصدار {0}", body.ref_code))
      await openSet(Number(body.id))
      void loadList()
      return true
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : tr("تعذر حفظ الكمبيالات"))
      return false
    } finally { setSaving(false) }
  }

  const remove = async () => {
    if (!form.id) return
    setSaving(true); setError("")
    try {
      const response = await fetch(`/api/bill-notes?id=${form.id}`, { method: "DELETE" })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر حذف الإصدار"))
      setDirty(false); setOpen(false); setNotice(tr("تم حذف الإصدار {0}", form.ref_code)); void loadList()
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : tr("تعذر حذف الإصدار")) } finally { setSaving(false); setConfirm(null) }
  }

  const currentIndex = form.id ? rows.findIndex((row) => row.id === form.id) : -1
  const closeNow = () => { setOpen(false); setDirty(false); setFormError("") }
  const navigate = (where: "first" | "previous" | "next" | "last") => {
    if (!rows.length) return
    let index = where === "first" ? 0 : where === "last" ? rows.length - 1 : currentIndex
    if (where === "previous") index = currentIndex < 0 ? rows.length - 1 : currentIndex - 1
    if (where === "next") { if (currentIndex < 0) return; index = currentIndex + 1 }
    const target = rows[index]
    if (target) guarded(() => void openSet(target.id))
  }
  const guarded = (action: () => void) => {
    if (open && dirty) { pendingRef.current = action; setConfirm("unsaved"); return }
    action()
  }
  useNavigationGuard(() => open && dirty && !saving, (continueNavigation) => { pendingRef.current = continueNavigation; setConfirm("unsaved") })

  const print = () => printBills({
    direction, refCode: form.ref_code, partyName: form.account_name, paymentFor: form.payment_for, bondsman: form.bondsman, bondsman2: form.bondsman2,
    bondsmanAddress: form.bondsman_address, issueDate: form.set_date, currencyName: currency?.currency_name || "",
    bills: bills.map((bill) => ({ bill_no: bill.bill_no, due_date: bill.due_date, amount: num(bill.amount) })),
  })

  const stats = useMemo(() => {
    const totalAmount = rows.reduce((sum, row) => sum + num(row.total_amount), 0)
    const paid = rows.reduce((sum, row) => sum + num(row.paid_amount), 0)
    return [
      { label: tr("عدد الإصدارات"), value: String(rows.length) },
      { label: tr("عدد الكمبيالات"), value: String(rows.reduce((sum, row) => sum + num(row.bills_count), 0)) },
      { label: tr("مبلغ الكمبيالات"), value: formatAmount(totalAmount) },
      { label: incoming ? tr("المحصّل") : tr("المسدد"), value: formatAmount(paid) },
    ]
  }, [incoming, rows])

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={title} icon={ScrollText} category={tr("الكمبيالات")}
        subtitle={incoming ? tr("كمبيالات على العملاء: إصدار دفعة أقساط بتواريخ استحقاق، مع الكفيل وقيمة الكمبيالة") : tr("كمبيالات لصالح الموردين: إصدار دفعة أقساط بتواريخ استحقاق")}
        addLabel={tr("إصدار جديد")} onNew={() => guarded(() => void startNew())}
        actions={<Button variant="outline" onClick={() => void loadList()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>} />

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{notice}</p>}

      <>
        <VoucherStats stats={stats} />
        <div className="flex flex-wrap items-end gap-2 rounded-2xl border bg-white p-3 dark:bg-slate-950">
          <div className="grid min-w-64 flex-1 gap-1"><Label>{tr("بحث")}</Label>
            <Input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void loadList() }} placeholder={tr("رقم الإصدار، رقم الكمبيالة، الحساب، الكفيل")} className="h-9" /></div>
          <Button data-report-apply className="h-9" onClick={() => void loadList()} disabled={loading}><Search className="me-2 h-4 w-4" />{tr("بحث")}</Button>
        </div>
        <ReportGrid rows={rows} exportFileName={title} emptyText={tr("لا توجد إصدارات — اضغط «إصدار جديد»")}
          onRowDoubleClick={(row: SetRow) => void openSet(row.id)} onRowEnter={(row: SetRow) => void openSet(row.id)}
          columns={[
            { key: "ref_code", label: tr("رقم الإصدار"), width: 100 },
            { key: "set_date", label: tr("التاريخ"), width: 110 },
            { key: "account_code", label: tr("رقم الحساب"), width: 110 },
            { key: "account_name", label: incoming ? tr("العميل") : tr("المورد"), width: "*", minWidth: 200 },
            { key: "bills_count", label: tr("عدد الكمبيالات"), type: "number", width: 110, decimals: 0, total: true },
            { key: "total_amount", label: tr("المبلغ"), type: "number", width: 130, total: true },
            { key: "paid_amount", label: incoming ? tr("المحصّل") : tr("المسدد"), type: "number", width: 130, total: true },
            { key: "remaining", label: tr("المتبقي"), type: "number", width: 130, total: true, value: (row: SetRow) => round2(num(row.total_amount) - num(row.paid_amount)) },
            { key: "next_due", label: tr("أقرب استحقاق"), width: 120 },
            { key: "currency_name", label: tr("العملة"), width: 100 },
            { key: "issue_journal_code", label: tr("سند القيد"), width: 110 },
          ]} />
      </>

      <Dialog open={open} onOpenChange={(value) => { if (!value) guarded(closeNow) }}>
        <DialogContent className={DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <UniversalToolbar
            currentRecord={currentIndex >= 0 ? currentIndex + 1 : rows.length + 1} totalRecords={rows.length} isNewRecord={!form.id}
            onNew={() => guarded(() => void startNew())} onSave={() => void save()} onDelete={() => setConfirm("delete")} onPrint={print}
            onFirst={() => navigate("first")} onPrevious={() => navigate("previous")} onNext={() => navigate("next")} onLast={() => navigate("last")}
            isSaving={saving} canSave={!saving && !locked} canDelete={Boolean(form.id) && !locked} canPrint={bills.length > 0}
            isFirstRecord={currentIndex === 0} isLastRecord={currentIndex < 0 || currentIndex === rows.length - 1} />
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 sm:p-4 *:shrink-0" data-enter-tab-root="true">
            <DialogTitle className="flex items-center gap-2 text-lg font-bold"><ScrollText className="h-5 w-5 text-emerald-600" />
              {form.id ? `${title} — ${form.ref_code}` : `${title} — ${tr("إصدار جديد")}`}{form.account_name ? <span className="text-sm font-semibold text-muted-foreground">· {form.account_name}</span> : null}</DialogTitle>
            <FormErrorMessages error={formError} />
            {notice && !formError && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
          {locked && <p className="shrink-0 rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">{tr("على كمبيالات هذا الإصدار تسديد أو حركات — لا يمكن تعديله أو حذفه إلا بعد التراجع عنها من شاشة التسديد")}</p>}
          <section className="shrink-0 grid grid-cols-[repeat(auto-fill,minmax(min(100%,210px),1fr))] gap-3 rounded-2xl border bg-white p-3 dark:bg-slate-950 sm:p-4">
            <div className="grid gap-1"><Label>{tr("رقم الإصدار")}</Label><Input value={form.ref_code} disabled={locked} onChange={(event) => patch({ ref_code: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("تاريخ الإصدار")}</Label><Input type="date" dir="ltr" value={form.set_date} disabled={locked}
              onChange={(event) => { patch({ set_date: event.target.value }); void lookupRate(form.currency_id, event.target.value) }} className="h-9" /></div>
            <div className="col-span-full min-[560px]:col-span-2">
              <AutoCompleteAccount label={`${partyLabel} *`} value={form.account_id} valueMode="id" disabled={locked} leafOnly showCostCenterButton={false} showCostCenterDialog={false}
                requiredTypeValues={[2, 3, 5, 6]} searchAllowedTypeValues={[2, 3, 5, 6]} searchDefaultTypeValue={incoming ? "2" : "3"}
                onValueChange={(value: string) => patch({ account_id: value })} onAccountSelect={(account: any) => setForm((current) => ({ ...current, account_name: account?.name || account?.account_name || "" }))} />
            </div>
            <div className="grid gap-1"><Label>{tr("العملة")}</Label>
              <select value={form.currency_id} disabled={locked} onChange={(event) => { patch({ currency_id: event.target.value }); void lookupRate(event.target.value, form.set_date) }}
                className="h-9 rounded-md border bg-white px-2 text-sm dark:bg-slate-950">
                {currencies.map((row) => <option key={row.id} value={row.id}>{row.currency_name || row.currency_code}</option>)}
              </select></div>
            <div className="grid gap-1"><Label>{tr("سعر الصرف")}</Label><Input type="number" dir="ltr" value={form.rate} disabled={locked || Number(form.currency_id) === baseCurrencyId} onChange={(event) => patch({ rate: event.target.value })} className="h-9" /></div>
            <div className="col-span-full grid gap-1 min-[560px]:col-span-2"><Label>{tr("القيمة عن")}</Label><Input value={form.payment_for} disabled={locked} onChange={(event) => patch({ payment_for: event.target.value })} placeholder={tr("سبب تحرير الكمبيالة")} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("الكفيل")}</Label><Input value={form.bondsman} disabled={locked} onChange={(event) => patch({ bondsman: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("الكفيل الثاني")}</Label><Input value={form.bondsman2} disabled={locked} onChange={(event) => patch({ bondsman2: event.target.value })} className="h-9" /></div>
            <div className="col-span-full grid gap-1 min-[560px]:col-span-2"><Label>{tr("عنوان الكفيل")}</Label><Input value={form.bondsman_address} disabled={locked} onChange={(event) => patch({ bondsman_address: event.target.value })} className="h-9" /></div>
            <div className="col-span-full grid gap-1"><Label>{tr("ملاحظات")}</Label><Input value={form.note} disabled={locked} onChange={(event) => patch({ note: event.target.value })} className="h-9" /></div>
            {form.issue_journal_id && <div className="grid gap-1"><Label>{tr("سند قيد الإصدار")}</Label>
              <a className="flex h-9 items-center font-semibold text-emerald-700 underline" href={voucherHref(form.issue_journal_id, 3, typeof window !== "undefined" ? sessionStorage.getItem("active_company_id") : null)} target="_blank" rel="noreferrer">{form.issue_journal_code}</a></div>}
          </section>

          {!locked && <section className="shrink-0 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3 sm:p-4 dark:border-emerald-900 dark:bg-emerald-950/20">
            <div className="mb-3 flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-300"><Wand2 className="h-4 w-4" />{tr("توليد الكمبيالات (أقساط)")}</div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,150px),1fr))] items-end gap-3">
              <div className="grid gap-1"><Label>{tr("رقم أول كمبيالة")}</Label><Input value={generator.first_no} onChange={(event) => setGenerator({ ...generator, first_no: event.target.value })} className="h-9" /></div>
              <div className="grid gap-1"><Label>{tr("العدد")}</Label><Input type="number" dir="ltr" value={generator.count} onChange={(event) => setGenerator({ ...generator, count: event.target.value })} className="h-9" /></div>
              <div className="grid gap-1"><Label>{tr("المبلغ الإجمالي")}</Label><Input type="number" dir="ltr" value={generator.total} onChange={(event) => setGenerator({ ...generator, total: event.target.value, each: "" })} className="h-9" /></div>
              <div className="grid gap-1"><Label>{tr("أو قيمة الكمبيالة")}</Label><Input type="number" dir="ltr" value={generator.each} onChange={(event) => setGenerator({ ...generator, each: event.target.value, total: "" })} className="h-9" /></div>
              <div className="grid gap-1"><Label>{tr("تقريب القيمة إلى")}</Label><Input type="number" dir="ltr" value={generator.round_to} onChange={(event) => setGenerator({ ...generator, round_to: event.target.value })} placeholder={tr("الفرق على آخر كمبيالة")} className="h-9" /></div>
              <div className="grid gap-1"><Label>{tr("أول استحقاق")}</Label><Input type="date" dir="ltr" value={generator.first_due} onChange={(event) => setGenerator({ ...generator, first_due: event.target.value })} className="h-9" /></div>
              <div className="grid gap-1"><Label>{tr("الدورية")}</Label>
                <div className="flex gap-1">
                  <select value={generator.period} onChange={(event) => setGenerator({ ...generator, period: event.target.value as "month" | "days" })} className="h-9 min-w-0 w-full flex-1 rounded-md border bg-white px-2 text-sm dark:bg-slate-950">
                    <option value="month">{tr("شهرياً")}</option><option value="days">{tr("كل عدد أيام")}</option>
                  </select>
                  {generator.period === "days" && <Input type="number" dir="ltr" value={generator.days} onChange={(event) => setGenerator({ ...generator, days: event.target.value })} className="h-9 w-16" />}
                </div></div>
              <div className="flex items-end"><Button type="button" className="h-9 w-full whitespace-nowrap bg-emerald-600 hover:bg-emerald-700" onClick={() => generate()}><Wand2 className="me-2 h-4 w-4" />{tr("توليد")}</Button></div>
            </div>
          </section>}

          <section className="shrink-0 rounded-2xl border bg-white dark:bg-slate-950">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
              <strong className="text-sm">{tr("الكمبيالات")} ({bills.length})</strong>
              <span className="text-sm font-bold">{tr("المجموع")}: {formatAmount(total)} {currency?.currency_name || ""}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                  <tr><th className="w-10 p-2">#</th><th className="p-2 text-start">{tr("رقم الكمبيالة")}</th><th className="p-2 text-start">{tr("تاريخ الاستحقاق")}</th>
                    <th className="p-2 text-start">{tr("المبلغ")}</th><th className="p-2 text-start">{tr("ملاحظة")}</th><th className="p-2 text-start">{tr("الحالة")}</th><th className="w-10 p-2" /></tr>
                </thead>
                <tbody>
                  {bills.map((bill, index) => (
                    <tr key={bill.key} className="border-t">
                      <td className="p-1 text-center text-slate-500">{index + 1}</td>
                      <td className="p-1"><Input value={bill.bill_no} disabled={locked} onChange={(event) => patchBill(bill.key, { bill_no: event.target.value })} className="h-8" /></td>
                      <td className="p-1"><Input type="date" dir="ltr" value={bill.due_date} disabled={locked} onChange={(event) => patchBill(bill.key, { due_date: event.target.value })} className="h-8" /></td>
                      <td className="p-1"><Input type="number" dir="ltr" value={bill.amount} disabled={locked} onChange={(event) => patchBill(bill.key, { amount: event.target.value })} className="h-8" /></td>
                      <td className="p-1"><Input value={bill.note} disabled={locked} onChange={(event) => patchBill(bill.key, { note: event.target.value })} className="h-8" /></td>
                      <td className="p-1"><BillStatusBadge status={bill.status || 1} /></td>
                      <td className="p-1 text-center">{!locked && <button type="button" title={tr("حذف السطر")} onClick={() => { setBills((current) => current.filter((row) => row.key !== bill.key)); setDirty(true) }}
                        className="rounded p-1 text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>}</td>
                    </tr>
                  ))}
                  {!bills.length && <tr><td colSpan={7} className="p-6 text-center text-sm text-muted-foreground">{tr("استخدم «توليد» لإنشاء الأقساط أو أضف كمبيالة يدوياً")}</td></tr>}
                </tbody>
              </table>
            </div>
            {!locked && <div className="border-t p-2"><Button type="button" variant="outline" size="sm" onClick={() => {
              const last = bills[bills.length - 1]
              setBills([...bills, { key: newKey(), bill_no: last ? incrementCode(last.bill_no) : "", due_date: last?.due_date ? addMonths(last.due_date, 1) : addMonths(form.set_date, 1), amount: last?.amount || "", note: "" }])
              setDirty(true)
            }}><Plus className="me-1 h-4 w-4" />{tr("إضافة كمبيالة")}</Button></div>}
          </section>

          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialogYesNo useAppDialog visible={confirm === "delete"} message={tr("هل تريد حذف الإصدار {0} وكل كمبيالاته؟", form.ref_code)}
        busy={saving} onConfirm={() => void remove()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "regenerate"} message={tr("سيتم استبدال الكمبيالات الحالية بالمولّدة، هل تريد المتابعة؟")}
        onConfirm={() => { setConfirm(null); generate(true) }} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "unsaved"} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
        onConfirm={async () => { setConfirm(null); const saved = await save(); const action = pendingRef.current; pendingRef.current = null; if (saved) action?.() }}
        onCancel={() => { setConfirm(null); setDirty(false); const action = pendingRef.current; pendingRef.current = null; action?.() }}
        onBack={() => { setConfirm(null); pendingRef.current = null }} onDismiss={() => { setConfirm(null); pendingRef.current = null }} />
    </div>
  )
}

export const BillNotesInIssue = () => <BillNotesIssue direction={1} />
export const BillNotesOutIssue = () => <BillNotesIssue direction={2} />
