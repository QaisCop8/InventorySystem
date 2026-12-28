"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { BadgeCheck, Ban, BellRing, CalendarClock, Link2, FileWarning, HandCoins, Loader2, RefreshCw, Search, ShieldCheck, Unplug, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { errorText, munGet, munPost, MUN_SMALL_DIALOG_CLASS, MunStatusBadge, MunTabs, optionName, SELECT_CLASS, SUBSCRIPTION_STATUS_OPTIONS, useMunSetup } from "@/components/municipalities/mun-shared"

// تحصيل البلديات (lib/municipality-collection.ts): صندوق المواطن (سند قبض لكل اشتراك، توزيع على الفواتير الأقدم)،
// المتأخرون وإجراءات المتابعة (إشعار / أمر فصل)، وبراءة الذمة والمطالبة المالية برقم ورمز تحقق.
type Row = Record<string, any>
type Tab = "desk" | "overdue" | "actions" | "plans" | "clearance"
const money = (value: unknown) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const str = (value: unknown) => (value == null ? "" : String(value))
const period = (key: unknown) => { const text = String(key || ""); return text.length === 6 ? `${text.slice(4)}/${text.slice(0, 4)}` : text }
/** المستحق من أقساط الترتيب حتى اليوم (غير المسدد). */
const dueNow = (plan: Row) => { const today = new Date().toISOString().slice(0, 10); return Math.round((plan.schedule || []).filter((row: Row) => row.due_date <= today).reduce((sum: number, row: Row) => sum + Number(row.remaining || 0), 0) * 1000) / 1000 }
const PLAN_STATUS: Record<string, string> = { active: "فعّال", completed: "مكتمل", cancelled: "ملغى" }
const ACTION_LABEL: Record<string, string> = { notice: "إشعار", order: "أمر فصل" }
const ACTION_STATUS: Record<string, string> = { open: "مفتوح", done: "منفّذ", paid: "سُدّد", cancelled: "ملغى" }

export default function MunCollection() {
  const [tab, setTab] = useState<Tab>("desk")
  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("تحصيل البلديات")} icon={HandCoins} category={tr("البلديات")}
        subtitle={tr("صندوق المواطن لكل اشتراكاته، متابعة المتأخرين، وبراءة الذمة")} />
      <MunTabs value={tab} onChange={setTab} tabs={[
        { key: "desk", label: tr("صندوق المواطن") }, { key: "overdue", label: tr("المتأخرون") },
        { key: "actions", label: tr("إجراءات المتابعة") }, { key: "plans", label: tr("التقسيط") }, { key: "clearance", label: tr("براءة الذمة") },
      ]} />
      {tab === "desk" && <CashDesk />}
      {tab === "overdue" && <Overdue />}
      {tab === "actions" && <DunningActions />}
      {tab === "plans" && <InstalmentPlans />}
      {tab === "clearance" && <Clearances />}
    </div>
  )
}

/** بحث مواطن مشترك بين التبويبات. */
function CitizenSearch({ onPick }: { onPick: (citizen: Row) => void }) {
  const [search, setSearch] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const find = async () => {
    if (!search.trim()) return
    setBusy(true); setError("")
    try {
      const body = await munGet<{ rows: Row[] }>(`view=citizens&search=${encodeURIComponent(search.trim())}`)
      const list = body.rows || []
      setRows(list)
      if (list.length === 1) { onPick(list[0]); setRows([]) }
    } catch (cause) { setError(errorText(cause, tr("تعذر البحث"))) } finally { setBusy(false) }
  }
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <Input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void find() }}
          placeholder={tr("اسم المواطن، رقم الهوية، رقم الاشتراك، الهاتف")} className="h-10" />
        <Button className="h-10" onClick={() => void find()} disabled={busy}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("بحث")}</Button>
      </div>
      <FormErrorMessages error={error} />
      {rows.length > 1 && <div className="grid max-h-60 gap-1 overflow-y-auto rounded-xl border p-1">
        {rows.map((row) => (
          <button key={row.id} type="button" onClick={() => { onPick(row); setRows([]) }} className="flex justify-between rounded-lg px-3 py-2 text-start text-sm hover:bg-emerald-50 dark:hover:bg-emerald-950">
            <span className="font-semibold">{row.name}</span><span className="text-xs text-slate-500" dir="ltr">{row.national_id || row.phone || ""}</span>
          </button>
        ))}
      </div>}
    </div>
  )
}

function CashDesk() {
  const [citizen, setCitizen] = useState<Row | null>(null)
  const [data, setData] = useState<Row | null>(null)
  const [amounts, setAmounts] = useState<Record<number, string>>({})
  const [discounts, setDiscounts] = useState<Record<number, string>>({})
  const [planFor, setPlanFor] = useState<Row | null>(null)
  const [form, setForm] = useState({ cash_account_id: "", branch_id: "", vch_date: new Date().toISOString().slice(0, 10), note: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState(false)

  const load = useCallback(async (citizenId: number) => {
    setError("")
    try {
      const body = await munGet<Row>(`view=dues&citizen_id=${citizenId}`)
      setData(body)
      // ترتيب تقسيط فعّال: المقترح = الأقساط المستحقة حتى اليوم، وإلا الرصيد كاملاً
      setAmounts(Object.fromEntries((body.dues.subscriptions as Row[]).filter((row) => row.balance > 0).map((row) => [Number(row.id), String(row.plan ? dueNow(row.plan) || "" : row.balance)])))
      setDiscounts({})
      setForm((current) => ({ ...current, branch_id: current.branch_id || str(body.branches?.[0]?.id ?? "") }))
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل مستحقات المواطن"))) }
  }, [])
  const pick = (row: Row) => { setCitizen(row); setNotice(""); void load(Number(row.id)) }
  // رابط بوابة العملاء على حساب الاشتراك: كشف الحساب + فواتير الاشتراك + رفع إشعار تحويل
  const portalLink = async (row: Row) => {
    setError(""); setNotice("")
    try {
      const response = await fetch("/api/customer-portal/links", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account_id: row.account_id }) })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || tr("تعذر إنشاء رابط البوابة"))
      const url = `${window.location.origin}${body.path}`
      await navigator.clipboard?.writeText(url).catch(() => undefined)
      setNotice(tr("رابط بوابة الاشتراك {0} (نُسخ): {1}", row.code, url))
    } catch (cause) { setError(errorText(cause, tr("تعذر إنشاء رابط البوابة"))) }
  }

  const subs: Row[] = data?.dues.subscriptions || []
  const total = subs.reduce((sum, row) => sum + (Number(amounts[Number(row.id)]) || 0), 0)
  const totalDiscount = subs.reduce((sum, row) => sum + (Number(discounts[Number(row.id)]) || 0), 0)
  const collect = async () => {
    setConfirm(false); setBusy(true); setError(""); setNotice("")
    try {
      const body = await munPost<{ receipts: Row[]; total: number }>({
        action: "collect", citizen_id: citizen?.id, ...form,
        lines: subs.map((row) => ({ subscription_id: Number(row.id), amount: Number(amounts[Number(row.id)]) || 0, discount: Number(discounts[Number(row.id)]) || 0 })),
      })
      setNotice(tr("تم التحصيل {0} — سندات القبض: {1}", money(body.total), body.receipts.map((row) => row.receipt_code + (row.discount_note_code ? ` (${tr("إشعار دائن")} ${row.discount_note_code})` : "")).join("، ")))
      await load(Number(citizen!.id))
    } catch (cause) { setError(errorText(cause, tr("تعذر التحصيل"))) } finally { setBusy(false) }
  }

  return (
    <div className="grid gap-4">
      <div className="rounded-xl border bg-white p-3 dark:bg-slate-950"><CitizenSearch onPick={pick} /></div>
      <FormErrorMessages error={error} />
      {notice && <p className="break-all rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      {data && <>
        <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-white p-4 dark:bg-slate-950">
          <Wallet className="h-6 w-6 text-emerald-600" />
          <div><div className="text-lg font-bold">{data.dues.citizen.name}</div><div className="text-xs text-slate-500" dir="ltr">{[data.dues.citizen.national_id, data.dues.citizen.phone].filter(Boolean).join(" · ")}</div></div>
          <div className="ms-auto text-end"><div className="text-xs text-slate-500">{tr("إجمالي المستحق")}</div><div className="text-2xl font-black text-rose-600" dir="ltr">{money(data.dues.total_balance)}</div></div>
        </div>
        <div className="overflow-x-auto rounded-xl border bg-white dark:bg-slate-950">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-900"><tr>
              <th className="p-2 text-start">{tr("الاشتراك")}</th><th className="p-2 text-start">{tr("الخدمة")}</th><th className="p-2 text-start">{tr("الحالة")}</th>
              <th className="p-2 text-start">{tr("الفواتير غير المسددة")}</th><th className="p-2 text-end">{tr("المتأخر")}</th><th className="p-2 text-end">{tr("الرصيد")}</th><th className="w-36 p-2 text-start">{tr("المبلغ المدفوع")}</th><th className="w-28 p-2 text-start">{tr("خصم التسوية")}</th><th className="p-2" />
            </tr></thead>
            <tbody>{subs.map((row) => (
              <tr key={row.id} className="border-t align-top">
                <td className="p-2 font-semibold" dir="ltr">{row.code}</td>
                <td className="p-2">{row.service_name}</td>
                <td className="p-2"><MunStatusBadge kind="subscription" status={row.status} />{row.plan && <div className="mt-1 text-xs text-emerald-700"><CalendarClock className="me-1 inline h-3 w-3" />{tr("تقسيط: مسدد {0} من {1}", money(row.plan.paid), money(row.plan.total))}{row.plan.next_due ? ` · ${tr("القسط القادم {0}", row.plan.next_due)}` : ""}{row.plan.overdue > 0 ? <span className="text-rose-600"> · {tr("متأخر {0}", money(row.plan.overdue))}</span> : null}</div>}</td>
                <td className="p-2 text-xs">{row.open_bills.length ? row.open_bills.map((bill: Row) => <div key={bill.id}>{period(bill.period_key)} · <span dir="ltr">{money(bill.remaining)}</span>{bill.due_date < new Date().toISOString().slice(0, 10) ? <span className="text-rose-600"> · {tr("متأخرة")}</span> : null}</div>) : <span className="text-slate-400">—</span>}</td>
                <td className="p-2 text-end font-mono text-rose-600">{row.overdue_amount ? money(row.overdue_amount) : ""}</td>
                <td className="p-2 text-end font-mono font-bold">{money(row.balance)}</td>
                <td className="p-2"><Input type="number" dir="ltr" value={amounts[Number(row.id)] ?? ""} onChange={(event) => setAmounts({ ...amounts, [Number(row.id)]: event.target.value })} className="h-8 font-mono" /></td>
                <td className="p-2"><Input type="number" dir="ltr" value={discounts[Number(row.id)] ?? ""} onChange={(event) => setDiscounts({ ...discounts, [Number(row.id)]: event.target.value })} className="h-8 font-mono" /></td>
                <td className="p-2"><div className="flex gap-1">{!row.plan && row.balance > 0 && <Button size="sm" variant="outline" className="h-8" onClick={() => setPlanFor(row)}><CalendarClock className="me-1 h-4 w-4" />{tr("تقسيط")}</Button>}
                  {row.account_id && <Button size="sm" variant="ghost" className="h-8" title={tr("رابط البوابة")} aria-label={tr("رابط البوابة")} onClick={() => void portalLink(row)}><Link2 className="h-4 w-4" /></Button>}</div></td>
              </tr>
            ))}
            {!subs.length && <tr><td colSpan={9} className="p-6 text-center text-slate-500">{tr("لا اشتراكات لهذا المواطن")}</td></tr>}</tbody>
          </table>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))] items-end gap-3 rounded-xl border bg-white p-3 dark:bg-slate-950">
          <div className="min-[560px]:col-span-2"><AutoCompleteAccount label={tr("حساب الصندوق / البنك *")} value={form.cash_account_id} valueMode="id" onValueChange={(value) => setForm((current) => ({ ...current, cash_account_id: value }))}
            onAccountSelect={(account) => setForm((current) => ({ ...current, cash_account_id: account ? String(account.id) : "" }))} showCostCenterButton={false} placeholder={tr("ابحث عن حساب الصندوق")} /></div>
          <div className="grid gap-1"><Label>{tr("الفرع")} *</Label>
            <select value={form.branch_id} onChange={(event) => setForm({ ...form, branch_id: event.target.value })} className={SELECT_CLASS}>
              <option value="">{tr("اختر الفرع")}</option>{(data.branches || []).map((row: Row) => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select></div>
          <div className="grid gap-1"><Label>{tr("تاريخ السند")}</Label><Input type="date" value={form.vch_date} onChange={(event) => setForm({ ...form, vch_date: event.target.value })} className="h-9" /></div>
          <div className="grid gap-1 min-[560px]:col-span-2"><Label>{tr("ملاحظات")}</Label><Input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} className="h-9" /></div>
          <Button className="h-10 bg-emerald-600 text-base hover:bg-emerald-700" disabled={busy} onClick={() => setConfirm(true)}>
            {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <HandCoins className="me-2 h-4 w-4" />}{tr("تحصيل {0}", money(total))}</Button>
        </div>
        {(data.payments || []).length > 0 && <ReportGrid rows={data.payments} height={240} exportFileName={tr("دفعات المواطن")} columns={[
          { key: "vch_date", label: tr("التاريخ"), width: 110, value: (row: Row) => str(row.vch_date).slice(0, 10) },
          { key: "receipt_code", label: tr("سند القبض"), width: 130 },
          { key: "subscription_code", label: tr("الاشتراك"), width: 120 },
          { key: "service_name", label: tr("الخدمة"), width: "*" },
          { key: "amount", label: tr("المبلغ"), type: "number", width: 120 },
          { key: "discount", label: tr("خصم التسوية"), type: "number", width: 110 },
          { key: "receipt_status", label: tr("الحالة"), width: 90, value: (row: Row) => (Number(row.receipt_status) === 3 ? tr("ملغى") : "") },
        ]} />}
      </>}
      <PlanDialog sub={planFor} onClose={() => setPlanFor(null)} onSaved={() => { setPlanFor(null); setNotice(tr("تم إنشاء ترتيب التقسيط")); void load(Number(citizen!.id)) }} />
      <ConfirmDialogYesNo visible={confirm} message={totalDiscount > 0 ? tr("إصدار سندات قبض بمبلغ {0} وخصم تسوية {1} للمواطن {2}؟", money(total), money(totalDiscount), citizen?.name || "") : tr("إصدار سندات قبض بمبلغ {0} للمواطن {1}؟", money(total), citizen?.name || "")} busy={busy}
        onConfirm={() => void collect()} onCancel={() => setConfirm(false)} onDismiss={() => setConfirm(false)} />
    </div>
  )
}

function Overdue() {
  const { setup } = useMunSetup()
  const [filters, setFilters] = useState({ days: "30", min_amount: "", service_id: "", zone_id: "" })
  const [rows, setRows] = useState<Row[]>([])
  const [selected, setSelected] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    setBusy(true); setError("")
    try {
      const query = new URLSearchParams({ view: "overdue", ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)) })
      setRows((await munGet<{ rows: Row[] }>(query.toString())).rows || []); setSelected([])
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل المتأخرين"))) } finally { setBusy(false) }
  }, [filters])
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (kind: "notice" | "order") => {
    setBusy(true); setError(""); setNotice("")
    try {
      const body = await munPost<{ created: number }>({ action: "dunning", kind, subscription_ids: selected })
      setNotice(kind === "order" ? tr("تم إصدار {0} أمر فصل", body.created) : tr("تم تسجيل {0} إشعار", body.created)); await load()
    } catch (cause) { setError(errorText(cause, tr("تعذر تنفيذ العملية"))) } finally { setBusy(false) }
  }
  const stats = useMemo(() => [
    { label: tr("اشتراكات متأخرة"), value: String(rows.length) },
    { label: tr("إجمالي المتأخر"), value: money(rows.reduce((sum, row) => sum + Number(row.overdue_amount || 0), 0)) },
    { label: tr("عليها إجراء مفتوح"), value: String(rows.filter((row) => row.open_action).length) },
  ], [rows])
  return (
    <div className="grid gap-3">
      <VoucherStats stats={stats} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,160px),1fr))] items-end gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
        <div className="grid gap-1"><Label>{tr("متأخر أكثر من (يوم)")}</Label><Input type="number" dir="ltr" value={filters.days} onChange={(event) => setFilters({ ...filters, days: event.target.value })} className="h-9" /></div>
        <div className="grid gap-1"><Label>{tr("مبلغ لا يقل عن")}</Label><Input type="number" dir="ltr" value={filters.min_amount} onChange={(event) => setFilters({ ...filters, min_amount: event.target.value })} className="h-9" /></div>
        <div className="grid gap-1"><Label>{tr("الخدمة")}</Label>
          <select value={filters.service_id} onChange={(event) => setFilters({ ...filters, service_id: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{setup.services.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>
        <div className="grid gap-1"><Label>{tr("المنطقة")}</Label>
          <select value={filters.zone_id} onChange={(event) => setFilters({ ...filters, zone_id: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("كل المناطق")}</option>{setup.zones.map((zone) => <option key={zone.id} value={zone.id}>{[zone.town, zone.neighbourhood].filter(Boolean).join(" — ")}</option>)}</select></div>
        <Button data-report-apply className="h-9" onClick={() => void load()} disabled={busy}><Search className="me-2 h-4 w-4" />{tr("بحث")}</Button>
      </div>
      <FormErrorMessages error={error} />
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setSelected(selected.length === rows.length ? [] : rows.map((row) => Number(row.id)))}>{selected.length === rows.length && rows.length ? tr("إلغاء التحديد") : tr("تحديد الكل")}</Button>
        <Button variant="outline" size="sm" disabled={!selected.length || busy} onClick={() => void act("notice")}><BellRing className="me-1 h-4 w-4" />{tr("تسجيل إشعار ({0})", selected.length)}</Button>
        <Button variant="outline" size="sm" className="text-rose-600" disabled={!selected.length || busy} onClick={() => void act("order")}><Unplug className="me-1 h-4 w-4" />{tr("إصدار أمر فصل ({0})", selected.length)}</Button>
      </div>
      <ReportGrid rows={rows} exportFileName={tr("المتأخرون")} emptyText={tr("لا اشتراكات متأخرة بهذه الشروط")} columns={[
        { key: "pick", label: "", width: 44, value: () => "", render: (row: Row) => <input type="checkbox" aria-label={tr("تحديد")} checked={selected.includes(Number(row.id))} onChange={(event) => setSelected((current) => event.target.checked ? [...current, Number(row.id)] : current.filter((id) => id !== Number(row.id)))} /> },
        { key: "code", label: tr("الاشتراك"), width: 110 },
        { key: "citizen_name", label: tr("المواطن"), width: "*", minWidth: 170 },
        { key: "phone", label: tr("الهاتف"), width: 110 },
        { key: "service_name", label: tr("الخدمة"), width: 90 },
        { key: "town", label: tr("المنطقة"), width: 130, value: (row: Row) => [row.town, row.neighbourhood].filter(Boolean).join(" — ") },
        { key: "status", label: tr("الحالة"), width: 90, value: (row: Row) => optionName(SUBSCRIPTION_STATUS_OPTIONS, row.status) },
        { key: "overdue_bills", label: tr("فواتير متأخرة"), type: "number", width: 90 },
        { key: "overdue_days", label: tr("أيام التأخير"), type: "number", width: 90 },
        { key: "overdue_amount", label: tr("المتأخر"), type: "number", width: 110 },
        { key: "balance", label: tr("الرصيد"), type: "number", width: 110 },
        { key: "open_action", label: tr("إجراء مفتوح"), width: 100, value: (row: Row) => (row.open_action ? tr(ACTION_LABEL[row.open_action] || row.open_action) : "") },
      ]} />
    </div>
  )
}

function DunningActions() {
  const [status, setStatus] = useState("open")
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<null | { kind: "execute" | "cancel"; row: Row }>(null)
  const load = useCallback(async () => {
    setBusy(true); setError("")
    try { setRows((await munGet<{ rows: Row[] }>(`view=dunning${status ? `&status=${status}` : ""}`)).rows || []) }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل الإجراءات"))) } finally { setBusy(false) }
  }, [status])
  useEffect(() => { void load() }, [load])
  const run = async () => {
    if (!confirm) return
    const target = confirm
    setConfirm(null); setBusy(true); setError(""); setNotice("")
    try {
      if (target.kind === "execute") { await munPost({ action: "disconnect_order", id: target.row.id }); setNotice(tr("تم فصل الخدمة عن الاشتراك {0}", target.row.subscription_code)) }
      else { await munPost({ action: "dunning_cancel", id: target.row.id }); setNotice(tr("تم إلغاء الإجراء")) }
      await load()
    } catch (cause) { setError(errorText(cause, tr("تعذر تنفيذ العملية"))) } finally { setBusy(false) }
  }
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1"><Label>{tr("الحالة")}</Label>
          <select value={status} onChange={(event) => setStatus(event.target.value)} className={`${SELECT_CLASS} w-44`}>
            <option value="">{tr("الكل")}</option>{Object.entries(ACTION_STATUS).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}</select></div>
        <Button variant="outline" className="h-9" onClick={() => void load()} disabled={busy}><RefreshCw className={`me-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>
      </div>
      <FormErrorMessages error={error} />
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <ReportGrid rows={rows} exportFileName={tr("إجراءات المتابعة")} emptyText={tr("لا إجراءات")} columns={[
        { key: "created_at", label: tr("التاريخ"), width: 110, value: (row: Row) => str(row.created_at).slice(0, 10) },
        { key: "kind", label: tr("الإجراء"), width: 90, value: (row: Row) => tr(ACTION_LABEL[row.kind] || row.kind) },
        { key: "subscription_code", label: tr("الاشتراك"), width: 110 },
        { key: "citizen_name", label: tr("المواطن"), width: "*", minWidth: 160 },
        { key: "phone", label: tr("الهاتف"), width: 110 },
        { key: "service_name", label: tr("الخدمة"), width: 90 },
        { key: "town", label: tr("المنطقة"), width: 120, value: (row: Row) => [row.town, row.neighbourhood].filter(Boolean).join(" — ") },
        { key: "amount", label: tr("المتأخر عند الإجراء"), type: "number", width: 130 },
        { key: "status", label: tr("الحالة"), width: 80, value: (row: Row) => tr(ACTION_STATUS[row.status] || row.status) },
        { key: "actions", label: "", width: 150, value: () => "", render: (row: Row) => row.status === "open" ? (
          <div className="flex gap-1">
            {row.kind === "order" && row.subscription_status === "connected" && <Button size="sm" variant="outline" className="h-7 text-rose-600" onClick={() => setConfirm({ kind: "execute", row })}><Unplug className="me-1 h-3.5 w-3.5" />{tr("تنفيذ الفصل")}</Button>}
            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={tr("إلغاء")} onClick={() => setConfirm({ kind: "cancel", row })}><Ban className="h-4 w-4" /></Button>
          </div>) : null },
      ]} />
      <ConfirmDialogYesNo visible={Boolean(confirm)} busy={busy} onConfirm={() => void run()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)}
        message={confirm?.kind === "execute" ? tr("فصل الخدمة عن الاشتراك {0} ({1})؟ تُسجَّل حركة «فصل الخدمة»", confirm.row.subscription_code, confirm.row.citizen_name) : tr("إلغاء هذا الإجراء؟")} />
    </div>
  )
}

function Clearances() {
  const [citizen, setCitizen] = useState<Row | null>(null)
  const [purpose, setPurpose] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [code, setCode] = useState("")
  const [verified, setVerified] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const load = useCallback(async (citizenId?: number) => {
    try { setRows((await munGet<{ rows: Row[] }>(`view=clearances${citizenId ? `&citizen_id=${citizenId}` : ""}`)).rows || []) } catch { /* القائمة اختيارية */ }
  }, [])
  useEffect(() => { void load() }, [load])
  const issue = async (kind: "clearance" | "claim") => {
    if (!citizen) return
    setBusy(true); setError("")
    try {
      const doc = await munPost<Row>({ action: "clearance", kind, citizen_id: citizen.id, purpose })
      printClearance(doc)
      await load(Number(citizen.id))
    } catch (cause) { setError(errorText(cause, tr("تعذر إصدار الوثيقة"))) } finally { setBusy(false) }
  }
  const verify = async () => {
    setVerified(null); setError("")
    try { setVerified((await munGet<{ clearance: Row }>(`view=verify-clearance&code=${encodeURIComponent(code.trim())}`)).clearance) }
    catch (cause) { setError(errorText(cause, tr("تعذر التحقق"))) }
  }
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 rounded-xl border bg-white p-3 dark:bg-slate-950">
        <CitizenSearch onPick={(row) => { setCitizen(row); void load(Number(row.id)) }} />
        {citizen && <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-2">
          <div className="grid gap-1"><Label>{tr("الغرض من الوثيقة")} — {citizen.name}</Label><Input value={purpose} onChange={(event) => setPurpose(event.target.value)} className="h-9" /></div>
          <Button className="h-9 bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={() => void issue("clearance")}><ShieldCheck className="me-2 h-4 w-4" />{tr("براءة ذمة")}</Button>
          <Button variant="outline" className="h-9" disabled={busy} onClick={() => void issue("claim")}><FileWarning className="me-2 h-4 w-4" />{tr("مطالبة مالية")}</Button>
        </div>}
      </div>
      <FormErrorMessages error={error} />
      <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
        <div className="grid flex-1 gap-1"><Label>{tr("التحقق من وثيقة")}</Label><Input dir="ltr" value={code} onChange={(event) => setCode(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void verify() }} placeholder={tr("رقم الوثيقة أو رمز التحقق")} className="h-9" /></div>
        <Button variant="outline" className="h-9" onClick={() => void verify()}><BadgeCheck className="me-2 h-4 w-4" />{tr("تحقق")}</Button>
        {verified && <div className={`w-full rounded-xl px-3 py-2 text-sm ${verified.expired ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>
          {verified.kind === "claim" ? tr("مطالبة مالية") : tr("براءة ذمة")} {verified.serial} — {verified.citizen_name} — {tr("صالحة حتى {0}", verified.valid_until)}{verified.expired ? ` (${tr("منتهية")})` : ""}
          {verified.kind === "claim" ? ` — ${tr("المستحق {0}", money(verified.total_due))}` : ""}</div>}
      </div>
      <ReportGrid rows={rows} height={300} exportFileName={tr("براءات الذمة")} emptyText={tr("لا وثائق")} columns={[
        { key: "serial", label: tr("الرقم"), width: 140 },
        { key: "kind", label: tr("النوع"), width: 110, value: (row: Row) => (row.kind === "claim" ? tr("مطالبة مالية") : tr("براءة ذمة")) },
        { key: "citizen_name", label: tr("المواطن"), width: "*", minWidth: 160 },
        { key: "purpose", label: tr("الغرض"), width: 180 },
        { key: "total_due", label: tr("المستحق"), type: "number", width: 110 },
        { key: "created_at", label: tr("التاريخ"), width: 110, value: (row: Row) => str(row.created_at).slice(0, 10) },
        { key: "valid_until", label: tr("صالحة حتى"), width: 110, value: (row: Row) => str(row.valid_until).slice(0, 10) },
      ]} />
    </div>
  )
}

const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!))

function printClearance(doc: Row) {
  const win = window.open("", "_blank", "width=820,height=1000")
  if (!win) return
  const claim = doc.kind === "claim"
  const rows = (doc.snapshot || []).map((row: Row) => `<tr><td>${escapeHtml(row.code)}</td><td>${escapeHtml(row.service)}</td><td>${escapeHtml(optionName(SUBSCRIPTION_STATUS_OPTIONS, row.status))}</td><td class="n">${money(row.balance)}</td></tr>`).join("")
  win.document.write(`<!DOCTYPE html><html dir="${appDir()}"><head><meta charset="utf-8"><title>${escapeHtml(doc.serial)}</title>
    <style>body{font-family:"IBM Plex Sans Arabic",Tahoma,sans-serif;margin:32px;color:#0f172a}h1{text-align:center;font-size:24px;margin:8px 0 4px}
    .meta{display:flex;justify-content:space-between;color:#475569;font-size:13px;border-bottom:3px solid #047857;padding-bottom:8px;margin-bottom:16px}
    table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border:1px solid #e2e8f0;padding:6px;text-align:start;font-size:13px}th{background:#f1f5f9}.n{text-align:end;direction:ltr}
    .body{font-size:15px;line-height:1.9}.verify{margin-top:24px;font-size:12px;color:#475569;border-top:1px dashed #94a3b8;padding-top:8px}@media print{button{display:none}}</style></head><body>
    <h1>${escapeHtml(claim ? tr("مطالبة مالية") : tr("براءة ذمة"))}</h1>
    <div class="meta"><span>${escapeHtml(tr("رقم الوثيقة"))}: <b>${escapeHtml(doc.serial)}</b></span><span>${escapeHtml(tr("صالحة حتى {0}", doc.valid_until))}</span></div>
    <p class="body">${escapeHtml(claim
      ? tr("نفيد بأن المواطن {0} مستحق عليه للبلدية مبلغ {1} حسب التفصيل أدناه.", doc.citizen?.name || "", money(doc.total_due))
      : tr("نشهد بأن المواطن {0} بريء الذمة من أي مستحقات للبلدية على اشتراكاته حتى تاريخه.", doc.citizen?.name || ""))}
      ${doc.purpose ? `<br>${escapeHtml(tr("الغرض"))}: ${escapeHtml(doc.purpose)}` : ""}</p>
    <table><tr><th>${escapeHtml(tr("الاشتراك"))}</th><th>${escapeHtml(tr("الخدمة"))}</th><th>${escapeHtml(tr("الحالة"))}</th><th class="n">${escapeHtml(tr("الرصيد"))}</th></tr>${rows}</table>
    <div class="verify">${escapeHtml(tr("رمز التحقق"))}: <span dir="ltr">${escapeHtml(doc.token)}</span> — ${escapeHtml(tr("يمكن التحقق من الوثيقة برقمها أو رمزها في شاشة تحصيل البلديات"))}</div>
    <p style="text-align:center;margin-top:20px"><button onclick="window.print()">${escapeHtml(tr("طباعة"))}</button></p></body></html>`)
  win.document.close()
}

function PlanDialog({ sub, onClose, onSaved }: { sub: Row | null; onClose: () => void; onSaved: () => void }) {
  const nextMonth = () => { const d = new Date(); d.setMonth(d.getMonth() + 1, 1); return d.toISOString().slice(0, 10) }
  const [form, setForm] = useState({ total: "", instalments: "6", first_due: nextMonth(), interval_months: "1", notes: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { if (sub) { setForm({ total: String(sub.balance), instalments: "6", first_due: nextMonth(), interval_months: "1", notes: "" }); setError("") } }, [sub])
  const count = Number(form.instalments) || 0
  const each = count > 0 ? (Number(form.total) || 0) / count : 0
  const save = async () => {
    setBusy(true); setError("")
    try { await munPost({ action: "instalment_plan", subscription_id: sub?.id, ...form }); onSaved() }
    catch (cause) { setError(errorText(cause, tr("تعذر إنشاء ترتيب التقسيط"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open={Boolean(sub)} onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><CalendarClock className="h-5 w-5 text-emerald-700" />{tr("ترتيب تقسيط — {0}", sub ? `${sub.code} · ${sub.service_name}` : "")}</DialogTitle>
        <p className="text-sm text-slate-500">{tr("الدفعات على الاشتراك بعد إنشاء الترتيب تسدد الأقساط بالترتيب، ولا يظهر في المتأخرين إلا إذا تأخر قسط.")}</p>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1"><Label>{tr("مبلغ التقسيط")}</Label><Input type="number" dir="ltr" value={form.total} onChange={(event) => setForm({ ...form, total: event.target.value })} className="h-9 font-mono" /></div>
          <div className="grid gap-1"><Label>{tr("عدد الأقساط")}</Label><Input type="number" dir="ltr" min={2} max={120} value={form.instalments} onChange={(event) => setForm({ ...form, instalments: event.target.value })} className="h-9 font-mono" /></div>
          <div className="grid gap-1"><Label>{tr("تاريخ القسط الأول")}</Label><Input type="date" value={form.first_due} onChange={(event) => setForm({ ...form, first_due: event.target.value })} className="h-9" /></div>
          <div className="grid gap-1"><Label>{tr("كل (أشهر)")}</Label><Input type="number" dir="ltr" min={1} value={form.interval_months} onChange={(event) => setForm({ ...form, interval_months: event.target.value })} className="h-9 font-mono" /></div>
          <div className="grid gap-1 sm:col-span-2"><Label>{tr("ملاحظات")}</Label><Input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className="h-9" /></div>
        </div>
        {each > 0 && <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-800 dark:bg-slate-800 dark:text-slate-200">{tr("القسط ≈ {0} × {1}", money(each), count)}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <CalendarClock className="me-2 h-4 w-4" />}{tr("حفظ الترتيب")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function InstalmentPlans() {
  const [status, setStatus] = useState("active")
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [cancel, setCancel] = useState<Row | null>(null)
  const [open, setOpen] = useState<Row | null>(null)
  const load = useCallback(async () => {
    setBusy(true); setError("")
    try { setRows((await munGet<{ rows: Row[] }>(`view=instalments${status ? `&status=${status}` : ""}`)).rows || []) }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل ترتيبات التقسيط"))) } finally { setBusy(false) }
  }, [status])
  useEffect(() => { void load() }, [load])
  const doCancel = async () => {
    const target = cancel
    setCancel(null); if (!target) return
    setBusy(true); setError(""); setNotice("")
    try { await munPost({ action: "instalment_cancel", id: target.id }); setNotice(tr("تم إلغاء ترتيب التقسيط")); await load() }
    catch (cause) { setError(errorText(cause, tr("تعذر تنفيذ العملية"))) } finally { setBusy(false) }
  }
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1"><Label>{tr("الحالة")}</Label>
          <select value={status} onChange={(event) => setStatus(event.target.value)} className={`${SELECT_CLASS} w-44`}>
            <option value="">{tr("الكل")}</option>{Object.entries(PLAN_STATUS).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}</select></div>
        <Button variant="outline" className="h-9" onClick={() => void load()} disabled={busy}><RefreshCw className={`me-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>
        <p className="text-xs text-slate-500">{tr("يُنشأ الترتيب من صندوق المواطن بزر «تقسيط» على الاشتراك")}</p>
      </div>
      <FormErrorMessages error={error} />
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <ReportGrid rows={rows} exportFileName={tr("ترتيبات التقسيط")} emptyText={tr("لا ترتيبات تقسيط")} onRowDoubleClick={(row: Row) => setOpen(row)} columns={[
        { key: "created_at", label: tr("التاريخ"), width: 110, value: (row: Row) => str(row.created_at).slice(0, 10) },
        { key: "subscription_code", label: tr("الاشتراك"), width: 110 },
        { key: "citizen_name", label: tr("المواطن"), width: "*", minWidth: 160 },
        { key: "phone", label: tr("الهاتف"), width: 110 },
        { key: "service_name", label: tr("الخدمة"), width: 90 },
        { key: "total", label: tr("مبلغ التقسيط"), type: "number", width: 110, total: true },
        { key: "instalments", label: tr("عدد الأقساط"), width: 90 },
        { key: "paid", label: tr("المسدد"), type: "number", width: 110, total: true },
        { key: "next_due", label: tr("القسط القادم"), width: 110, value: (row: Row) => str(row.next_due) },
        { key: "overdue", label: tr("المتأخر"), type: "number", width: 100, total: true },
        { key: "status", label: tr("الحالة"), width: 80, value: (row: Row) => tr(PLAN_STATUS[row.status] || row.status) },
        { key: "act", label: "", width: 90, value: () => "", render: (row: Row) => row.status === "active" ? <Button size="sm" variant="ghost" className="h-7 text-rose-600" onClick={() => setCancel(row)}><Ban className="me-1 h-3.5 w-3.5" />{tr("إلغاء")}</Button> : null },
      ]} />
      <Dialog open={Boolean(open)} onOpenChange={(value) => { if (!value) setOpen(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()}>
          <DialogTitle className="font-bold">{tr("جدول الأقساط — {0}", open ? `${open.subscription_code} · ${open.citizen_name}` : "")}</DialogTitle>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 dark:bg-slate-900"><tr><th className="p-2 text-start">#</th><th className="p-2 text-start">{tr("تاريخ الاستحقاق")}</th><th className="p-2 text-end">{tr("القسط")}</th><th className="p-2 text-end">{tr("المسدد")}</th><th className="p-2 text-end">{tr("المتبقي")}</th></tr></thead>
            <tbody>{(open?.schedule || []).map((row: Row) => (
              <tr key={row.seq} className={`border-t ${row.remaining > 0 && row.due_date < new Date().toISOString().slice(0, 10) ? "text-rose-600" : ""}`}>
                <td className="p-2">{row.seq}</td><td className="p-2">{row.due_date}</td><td className="p-2 text-end font-mono">{money(row.amount)}</td><td className="p-2 text-end font-mono">{money(row.paid)}</td><td className="p-2 text-end font-mono">{money(row.remaining)}</td>
              </tr>
            ))}</tbody>
          </table>
          {!(open?.schedule || []).length && <p className="text-sm text-slate-500">{tr("الجدول يظهر للترتيبات الفعّالة")}</p>}
        </DialogContent>
      </Dialog>
      <ConfirmDialogYesNo visible={Boolean(cancel)} message={tr("إلغاء ترتيب التقسيط على الاشتراك {0}؟ يعود الاشتراك لمتابعة الفواتير المتأخرة.", cancel?.subscription_code || "")} busy={busy}
        onConfirm={() => void doCancel()} onCancel={() => setCancel(null)} onDismiss={() => setCancel(null)} />
    </div>
  )
}
