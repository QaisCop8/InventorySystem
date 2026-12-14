"use client"

import { tr, appDir } from "@/lib/i18n"
import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { Ban, ChevronDown, ChevronLeft, HandCoins, Loader2, Lock, RefreshCw, Repeat2, Search, Undo2, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { formatAmount } from "@/lib/decimals"
import { voucherHref } from "@/lib/voucher-links"
import { BillStatusBadge } from "@/components/bill-notes/bill-notes-shared"

// تسديد الكمبيالات الواردة/الصادرة (lib/bill-notes.ts): تسديد جزئي/كلي بقيد، تجيير الواردة لمورد،
// ارتداد/احتجاج، إغلاق (الشامل) — والتراجع عن أي حركة يلغيها مع قيدها.
type Move = { id: number; kind: string; move_date: string; amount: number; account_name: string | null; journal_voucher_id: number | null; journal_code: string | null; note: string | null }
type Bill = {
  id: number; ref_code: string; bill_no: string; issue_date: string; due_date: string; amount: number; paid_amount: number; remaining: number; status: number
  account_id: number; account_code: string; account_name: string; currency_id: number; currency_name: string; rate: number; bondsman: string | null; days_late: number; moves: Move[]
}
type Kind = "payment" | "endorse" | "protest" | "close"
const MOVE_LABEL: Record<string, string> = { payment: "تسديد", endorse: "تجيير", protest: "ارتداد / احتجاج", close: "إغلاق" }
const today = () => new Date().toISOString().slice(0, 10)
const num = (value: unknown) => Number(value) || 0
const companyId = () => (typeof window !== "undefined" ? sessionStorage.getItem("active_company_id") : null)

export default function BillNotesPayment({ direction }: { direction: 1 | 2 }) {
  const incoming = direction === 1
  const title = incoming ? tr("تسديد الكمبيالات الواردة") : tr("تسديد الكمبيالات الصادرة")
  const [accountId, setAccountId] = useState("")
  const [billNo, setBillNo] = useState("")
  const [onlyOpen, setOnlyOpen] = useState(true)
  const [bills, setBills] = useState<Bill[]>([])
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [defaultCash, setDefaultCash] = useState<number | null>(null)
  const [baseCurrencyId, setBaseCurrencyId] = useState(1)
  const [action, setAction] = useState<{ kind: Kind; bill: Bill } | null>(null)
  const [form, setForm] = useState({ date: today(), amount: "", account_id: "", rate: "", note: "" })
  const [saving, setSaving] = useState(false)
  const [dialogError, setDialogError] = useState("")
  const [cancelMove, setCancelMove] = useState<Move | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ direction: String(direction), view: "payment", account_id: accountId, bill_no: billNo.trim(), open: onlyOpen ? "1" : "0" })
      const response = await fetch(`/api/bill-notes?${query}`, { cache: "no-store" })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل الكمبيالات"))
      setBills(body.bills || [])
      setDefaultCash(body.settings?.default_cash_account_id || null)
    } catch (cause) { setError(cause instanceof Error ? cause.message : tr("تعذر تحميل الكمبيالات")) } finally { setLoading(false) }
  }, [accountId, billNo, direction, onlyOpen])

  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    fetch(`/api/bill-notes?direction=${direction}&view=meta`, { cache: "no-store" }).then((response) => response.json())
      .then((body) => setBaseCurrencyId(Number(body.base_currency_id) || 1)).catch(() => undefined)
  }, [direction])

  const stats = useMemo(() => {
    const open = bills.filter((bill) => bill.status === 1 || bill.status === 2)
    return [
      { label: tr("كمبيالات مفتوحة"), value: String(open.length) },
      { label: tr("المتبقي"), value: formatAmount(open.reduce((sum, bill) => sum + num(bill.remaining), 0)) },
      { label: tr("متأخرة"), value: String(open.filter((bill) => bill.days_late > 0).length) },
      { label: tr("المتأخر"), value: formatAmount(open.filter((bill) => bill.days_late > 0).reduce((sum, bill) => sum + num(bill.remaining), 0)) },
    ]
  }, [bills])

  const openAction = async (kind: Kind, bill: Bill) => {
    setDialogError("")
    setForm({ date: today(), amount: kind === "payment" ? String(bill.remaining) : "", account_id: kind === "payment" && defaultCash ? String(defaultCash) : "", rate: String(bill.rate || 1), note: "" })
    setAction({ kind, bill })
    if (bill.currency_id && bill.currency_id !== baseCurrencyId) {
      try {
        const response = await fetch(`/api/exchange-rates/lookup?currency_id=${bill.currency_id}&date=${today()}`, { cache: "no-store" })
        const body = await response.json()
        if (Number(body.rate) > 0) setForm((current) => ({ ...current, rate: String(body.rate) }))
      } catch { /* يبقى سعر الإصدار */ }
    }
  }

  const submit = async () => {
    if (!action) return
    setSaving(true); setDialogError("")
    try {
      const response = await fetch("/api/bill-notes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "move", bill_id: action.bill.id, kind: action.kind, move_date: form.date, amount: num(form.amount), rate: num(form.rate), account_id: Number(form.account_id) || null, note: form.note }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر تنفيذ العملية"))
      setNotice(body.journal?.code ? tr("تم {0} الكمبيالة {1} — سند القيد {2}", tr(MOVE_LABEL[action.kind]), action.bill.bill_no, body.journal.code) : tr("تم {0} الكمبيالة {1}", tr(MOVE_LABEL[action.kind]), action.bill.bill_no))
      setExpanded((current) => new Set(current).add(action.bill.id))
      setAction(null)
      await load()
    } catch (cause) { setDialogError(cause instanceof Error ? cause.message : tr("تعذر تنفيذ العملية")) } finally { setSaving(false) }
  }

  const undo = async () => {
    if (!cancelMove) return
    setSaving(true); setError("")
    try {
      const response = await fetch("/api/bill-notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel-move", move_id: cancelMove.id }) })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر التراجع عن الحركة"))
      setNotice(tr("تم التراجع عن الحركة وإلغاء قيدها"))
      await load()
    } catch (cause) { setError(cause instanceof Error ? cause.message : tr("تعذر التراجع عن الحركة")) } finally { setSaving(false); setCancelMove(null) }
  }

  const toggle = (id: number) => setExpanded((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const kind = action?.kind
  const foreign = Boolean(action && action.bill.currency_id && action.bill.currency_id !== baseCurrencyId)

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={title} icon={HandCoins} category={tr("الكمبيالات")}
        subtitle={incoming ? tr("تحصيل الكمبيالات من العملاء جزئياً أو كلياً، تجييرها لمورد، ارتدادها أو إغلاقها") : tr("تسديد كمبيالاتنا للموردين جزئياً أو كلياً، أو إغلاقها")}
        actions={<Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>} />
      <VoucherStats stats={stats} />

      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-white p-3 dark:bg-slate-950">
        <div className="min-w-72 flex-1">
          <AutoCompleteAccount label={incoming ? tr("العميل") : tr("المورد")} value={accountId} valueMode="id" leafOnly showCostCenterButton={false} showCostCenterDialog={false} showClearButton
            searchAllowedTypeValues={[2, 3, 5, 6]} searchDefaultTypeValue={incoming ? "2" : "3"} onValueChange={(value: string) => setAccountId(value)} />
        </div>
        <div className="grid gap-1"><Label>{tr("رقم الكمبيالة أو الإصدار")}</Label>
          <Input value={billNo} onChange={(event) => setBillNo(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void load() }} className="h-9 w-48" /></div>
        <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={onlyOpen} onChange={(event) => setOnlyOpen(event.target.checked)} />{tr("المفتوحة فقط")}</label>
        <Button data-report-apply className="h-9" onClick={() => void load()} disabled={loading}><Search className="me-2 h-4 w-4" />{tr("عرض")}</Button>
      </div>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{notice}</p>}

      <section className="overflow-hidden rounded-2xl border bg-white dark:bg-slate-950">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-600 dark:bg-slate-900 dark:text-slate-300">
              <tr>
                <th className="w-8 p-2" /><th className="p-2 text-start">{tr("رقم الكمبيالة")}</th><th className="p-2 text-start">{tr("الإصدار")}</th>
                <th className="p-2 text-start">{incoming ? tr("العميل") : tr("المورد")}</th><th className="p-2 text-start">{tr("الاستحقاق")}</th>
                <th className="p-2 text-end">{tr("المبلغ")}</th><th className="p-2 text-end">{tr("المسدد")}</th><th className="p-2 text-end">{tr("المتبقي")}</th>
                <th className="p-2 text-start">{tr("الحالة")}</th><th className="p-2 text-start">{tr("العمليات")}</th>
              </tr>
            </thead>
            <tbody>
              {bills.map((bill) => {
                const open = bill.status === 1 || bill.status === 2
                const isExpanded = expanded.has(bill.id)
                return (
                  <Fragment key={bill.id}>
                    <tr className={`border-t ${open && bill.days_late > 0 ? "bg-rose-50/60 dark:bg-rose-950/20" : ""}`}>
                      <td className="p-1 text-center">{bill.moves.length > 0 && <button type="button" onClick={() => toggle(bill.id)} className="rounded p-1 hover:bg-slate-100" aria-expanded={isExpanded} title={tr("الحركات")}>
                        {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4 rtl:rotate-0 ltr:rotate-180" />}</button>}</td>
                      <td className="p-2 font-semibold">{bill.bill_no}</td>
                      <td className="p-2">{bill.ref_code}</td>
                      <td className="p-2">{bill.account_name}</td>
                      <td className="p-2 whitespace-nowrap">{bill.due_date}{open && bill.days_late > 0 && <span className="ms-1 text-xs font-bold text-rose-600">({tr("متأخرة {0} يوم", bill.days_late)})</span>}</td>
                      <td className="p-2 text-end">{formatAmount(bill.amount)} <span className="text-xs text-slate-500">{bill.currency_name}</span></td>
                      <td className="p-2 text-end">{formatAmount(bill.paid_amount)}</td>
                      <td className="p-2 text-end font-bold">{formatAmount(open ? bill.remaining : 0)}</td>
                      <td className="p-2"><BillStatusBadge status={bill.status} /></td>
                      <td className="p-1">
                        {open && <div className="flex flex-wrap gap-1">
                          <Button size="sm" className="h-7 bg-emerald-600 px-2 hover:bg-emerald-700" onClick={() => void openAction("payment", bill)}><Wallet className="me-1 h-3.5 w-3.5" />{tr("تسديد")}</Button>
                          {incoming && <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => void openAction("endorse", bill)}><Repeat2 className="me-1 h-3.5 w-3.5" />{tr("تجيير")}</Button>}
                          <Button size="sm" variant="outline" className="h-7 px-2 text-rose-700" onClick={() => void openAction("protest", bill)}><Ban className="me-1 h-3.5 w-3.5" />{tr("ارتداد")}</Button>
                          <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => void openAction("close", bill)}><Lock className="me-1 h-3.5 w-3.5" />{tr("إغلاق")}</Button>
                        </div>}
                      </td>
                    </tr>
                    {isExpanded && bill.moves.map((move) => (
                      <tr key={`m${move.id}`} className="border-t bg-slate-50/70 text-xs dark:bg-slate-900/40">
                        <td />
                        <td className="p-2" colSpan={2}>↳ {tr(MOVE_LABEL[move.kind] || move.kind)} · {move.move_date}</td>
                        <td className="p-2">{move.account_name || ""}{move.note ? ` — ${move.note}` : ""}</td>
                        <td className="p-2">{move.journal_voucher_id ? <a className="font-semibold text-emerald-700 underline" href={voucherHref(move.journal_voucher_id, 3, companyId())} target="_blank" rel="noreferrer">{move.journal_code}</a> : tr("بلا قيد")}</td>
                        <td className="p-2 text-end" colSpan={3}>{formatAmount(move.amount)}</td>
                        <td colSpan={2} className="p-1"><Button size="sm" variant="ghost" className="h-7 px-2 text-rose-700" onClick={() => setCancelMove(move)}><Undo2 className="me-1 h-3.5 w-3.5" />{tr("تراجع")}</Button></td>
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
              {!bills.length && <tr><td colSpan={10} className="p-8 text-center text-sm text-muted-foreground">{loading ? tr("جارٍ التحميل…") : tr("لا توجد كمبيالات — اختر الطرف أو أدخل رقم الكمبيالة ثم «عرض»")}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog open={Boolean(action)} onOpenChange={(open) => { if (!open && !saving) setAction(null) }}>
        <DialogContent dir={appDir()} className="max-w-lg" data-enter-tab-root="true">
          <DialogHeader><DialogTitle>{action ? `${tr(MOVE_LABEL[action.kind])} — ${tr("كمبيالة")} ${action.bill.bill_no}` : ""}</DialogTitle></DialogHeader>
          {action && <div className="grid gap-3">
            <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-900">
              <div><div className="text-xs text-slate-500">{tr("المبلغ")}</div><b>{formatAmount(action.bill.amount)}</b></div>
              <div><div className="text-xs text-slate-500">{tr("المسدد")}</div><b>{formatAmount(action.bill.paid_amount)}</b></div>
              <div><div className="text-xs text-slate-500">{tr("المتبقي")}</div><b className="text-emerald-700">{formatAmount(action.bill.remaining)}</b></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1"><Label>{tr("التاريخ")}</Label><Input type="date" dir="ltr" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} className="h-9" /></div>
              {kind === "payment" && <div className="grid gap-1"><Label>{tr("مبلغ التسديد")}</Label><Input type="number" dir="ltr" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} className="h-9" /></div>}
              {foreign && kind !== "close" && <div className="grid gap-1"><Label>{tr("سعر الصرف")}</Label><Input type="number" dir="ltr" value={form.rate} onChange={(event) => setForm({ ...form, rate: event.target.value })} className="h-9" /></div>}
            </div>
            {kind === "payment" && <AutoCompleteAccount label={incoming ? tr("الصندوق / البنك المستلم") : tr("الصندوق / البنك الدافع")} value={form.account_id} valueMode="id" leafOnly
              showCostCenterButton={false} showCostCenterDialog={false} voucherCurrencyId={action.bill.currency_id || null} onValueChange={(value: string) => setForm((current) => ({ ...current, account_id: value }))} />}
            {kind === "endorse" && <AutoCompleteAccount label={tr("المورد المجيَّر له")} value={form.account_id} valueMode="id" leafOnly showCostCenterButton={false} showCostCenterDialog={false}
              requiredTypeValues={[2, 3, 5, 6]} searchAllowedTypeValues={[2, 3, 5, 6]} searchDefaultTypeValue="3" onValueChange={(value: string) => setForm((current) => ({ ...current, account_id: value }))} />}
            {kind === "protest" && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{tr("الكمبيالة ارتدت (لم تُدفع في استحقاقها): يعود المتبقي على حساب الطرف إن كان حساب الكمبيالات معرّفاً في الإعدادات")}</p>}
            {kind === "close" && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{tr("إغلاق الكمبيالة يوقف متابعة المتبقي عليها دون قيد محاسبي")}</p>}
            <div className="grid gap-1"><Label>{tr("ملاحظة")}</Label><Input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} className="h-9" /></div>
            {dialogError && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{dialogError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={saving} onClick={() => setAction(null)}>{tr("إلغاء")}</Button>
              <Button className="min-w-28 bg-emerald-600 hover:bg-emerald-700" disabled={saving} onClick={() => void submit()}>{saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{tr("تنفيذ")}</Button>
            </div>
          </div>}
        </DialogContent>
      </Dialog>

      <ConfirmDialogYesNo useAppDialog visible={Boolean(cancelMove)} busy={saving}
        message={cancelMove ? tr("التراجع عن «{0}» بتاريخ {1} وإلغاء قيده؟", tr(MOVE_LABEL[cancelMove.kind] || cancelMove.kind), cancelMove.move_date) : ""}
        onConfirm={() => void undo()} onCancel={() => setCancelMove(null)} />
    </div>
  )
}

export const BillNotesInPayment = () => <BillNotesPayment direction={1} />
export const BillNotesOutPayment = () => <BillNotesPayment direction={2} />
