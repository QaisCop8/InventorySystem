"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Eye, Loader2, Lock, LockOpen, Play, RefreshCw, Timer, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { SearchableSelect } from "@/components/common/searchable-select"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { enterAsTab, errorText, money, optionLabel, qty, todayIso, useFuelMeta, useFuelNotice } from "./fuel-shared"
import { ReadingSummary } from "./fuel-readings"

// الشفتات: فتح شفت لبائع على عدادات يختارها (القراءة الافتتاحية تثبت) ← الكوبونات تُفوتر فوراً من شاشة المبيعات
// ← إغلاق الشفت بالقراءات الختامية = ترحيل الباقي النقدي (كمية العداد − كل الكوبونات) بفاتورة نقدية كـ«الترحيل وإصدار الفواتير».
const nowTime = () => { const date = new Date(); return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}` }
const r3 = (value: number) => Math.round(value * 1000) / 1000

// شفت مغلق ولم يُرحَّل (إعداد «ترحيل الفواتير تلقائياً عند إغلاق الشفت» موقوف): الحالة 1 مع closed_at
const isOpenShift = (row: any) => Number(row?.status) === 1 && !row?.closed_at
const isPendingShift = (row: any) => Number(row?.status) === 1 && !!row?.closed_at

function ShiftStatus({ status, pending }: { status: number; pending?: boolean }) {
  if (pending) return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800 dark:bg-sky-950/50 dark:text-sky-200"><Lock className="h-3 w-3" />{tr("مغلق — بانتظار الترحيل")}</span>
  return Number(status) === 1
    ? <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-950/50 dark:text-amber-200"><LockOpen className="h-3 w-3" />{tr("مفتوح")}</span>
    : <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"><Lock className="h-3 w-3" />{tr("مغلق ومرحّل")}</span>
}

export default function FuelShifts() {
  const can = useTransactionPermission()
  const canOpen = can("fuel_shift", "create", true), canClose = can("fuel_shift", "post", true), canDelete = can("fuel_shift", "delete", true)
  const { meta } = useFuelMeta()
  const notice = useFuelNotice()
  const [stationId, setStationId] = useState<number | null>(null)
  const [fromDate, setFromDate] = useState(() => `${todayIso().slice(0, 7)}-01`)
  const [toDate, setToDate] = useState(todayIso)
  const [status, setStatus] = useState(0)
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => { if (!stationId && meta.stations.length === 1) setStationId(Number(meta.stations[0].id)) }, [meta.stations, stationId])

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch(`/api/fuel/shifts?station_id=${stationId || 0}&from=${fromDate}&to=${toDate}&status=${status}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تحميل الشفتات")))
      setRows(await response.json())
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) } finally { setLoading(false) }
  }, [stationId, fromDate, toDate, status])
  useEffect(() => { void load() }, [load])

  // ── فتح شفت ──
  const [openForm, setOpenForm] = useState<null | { station_id: number | null; salesman_id: number | null; date: string; time: string; note: string; counter_ids: number[] }>(null)
  const [counters, setCounters] = useState<any[]>([])
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState("")
  const startOpen = () => {
    setDialogError("")
    setOpenForm({ station_id: stationId || (meta.stations.length === 1 ? Number(meta.stations[0].id) : null), salesman_id: null, date: todayIso(), time: nowTime(), note: "", counter_ids: [] })
  }
  useEffect(() => {
    if (!openForm?.station_id) { setCounters([]); return }
    let alive = true
    fetch(`/api/fuel/shifts?counters=1&station_id=${openForm.station_id}&date=${openForm.date}`, { cache: "no-store" })
      .then(async (response) => (response.ok ? response.json() : Promise.reject(new Error(await errorText(response, tr("تعذر تحميل العدادات"))))))
      .then((data) => { if (alive) setCounters(data) })
      .catch((reason) => { if (alive) setDialogError(reason instanceof Error ? reason.message : String(reason)) })
    return () => { alive = false }
  }, [openForm?.station_id, openForm?.date])
  const toggleCounter = (counterId: number, checked: boolean) => setOpenForm((current) => current && ({ ...current, counter_ids: checked ? [...new Set([...current.counter_ids, counterId])] : current.counter_ids.filter((value) => value !== counterId) }))
  const submitOpen = async () => {
    if (!openForm) return
    if (!openForm.station_id) { setDialogError(tr("اختر المحطة")); return }
    if (!openForm.salesman_id) { setDialogError(tr("اختر البائع / المندوب")); return }
    if (!openForm.counter_ids.length) { setDialogError(tr("اختر عداداً واحداً على الأقل للشفت")); return }
    setBusy(true); setDialogError("")
    try {
      const response = await fetch("/api/fuel/shifts?action=open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(openForm) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر فتح الشفت")))
      setOpenForm(null); notice.success(); void load()
    } catch (reason) { setDialogError(reason instanceof Error ? reason.message : tr("تعذر فتح الشفت")); notice.failure(reason) } finally { setBusy(false) }
  }

  // ── إغلاق / عرض شفت ──
  const [shift, setShift] = useState<any | null>(null)
  const [closing, setClosing] = useState<Record<number, { current: string; rolled: boolean }>>({})
  const [closeTime, setCloseTime] = useState(nowTime)
  const [confirmClose, setConfirmClose] = useState(false)
  // Enter = Tab في نافذتي الفتح والإغلاق (الحفظ/الإغلاق من شريط الأدوات F3)
  const showShift = async (row: any) => {
    setDialogError(""); setConfirmClose(false)
    const response = await fetch(`/api/fuel/shifts?id=${row.id}`, { cache: "no-store" })
    if (!response.ok) { notice.failure(await errorText(response, tr("تعذر تحميل الشفت"))); return }
    const data = await response.json()
    setClosing(Object.fromEntries((data.lines || []).map((line: any) => [Number(line.counter_id), { current: line.current_reading == null ? "" : String(line.current_reading), rolled: Boolean(line.rolled_over) }])))
    setCloseTime(nowTime()); setShift(data)
  }
  const shiftOpen = isOpenShift(shift)
  const closeRows = useMemo(() => (shift?.lines || []).map((line: any) => {
    const entry = closing[Number(line.counter_id)] || { current: "", rolled: false }
    const previous = Number(line.previous_reading || 0), max = Number(line.max_reading || 0)
    const current = entry.current === "" ? null : Number(entry.current)
    let quantity = 0, problem = ""
    if (current != null) {
      if (!Number.isFinite(current) || current < 0) problem = tr("قيمة غير صالحة")
      else if (current >= previous && !entry.rolled) quantity = r3(current - previous)
      else if (entry.rolled && max > 0) quantity = r3(max - previous + current)
      else problem = max > 0 ? tr("أقل من الافتتاحية — فعّل قلب العداد") : tr("أقل من الافتتاحية")
    }
    const sold = r3((shift?.sales || []).filter((sale: any) => Number(sale.counter_id) === Number(line.counter_id)).reduce((sum: number, sale: any) => sum + Number(sale.quantity || 0), 0))
    const remaining = r3(quantity - sold)
    if (!problem && remaining < -0.0005) problem = tr("الكوبونات أكبر من كمية العداد")
    return { line, entry, quantity, sold, remaining, cash: Math.round(Math.max(0, remaining) * Number(line.price || 0) * 10000) / 10000, problem }
  }), [shift, closing])
  const closeTotals = closeRows.reduce((sum: any, row: any) => ({ quantity: sum.quantity + row.quantity, sold: sum.sold + row.sold, cash: sum.cash + row.cash }), { quantity: 0, sold: 0, cash: 0 })
  const submitClose = async () => {
    if (!shift) return
    if (closeRows.some((row: any) => row.problem)) { setDialogError(tr("صحّح القراءات الختامية المعلّمة بالأحمر")); return }
    // تأكيد داخل النافذة (confirmYesNo يُرسم خلف نافذة Radix)
    if (!confirmClose) { setConfirmClose(true); return }
    setConfirmClose(false); setBusy(true); setDialogError("")
    try {
      const response = await fetch("/api/fuel/shifts?action=close", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: shift.id, time: closeTime, lines: closeRows.map((row: any) => ({ counter_id: Number(row.line.counter_id), current_reading: row.entry.current === "" ? null : Number(row.entry.current), rolled_over: row.entry.rolled })) }),
      })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر إغلاق الشفت")))
      const data = await response.json()
      setShift(data.shift); notice.success(data.pending_post ? tr("أُغلق الشفت — بانتظار الترحيل من «ترحيل الفواتير»") : undefined); void load()
    } catch (reason) { setDialogError(reason instanceof Error ? reason.message : tr("تعذر إغلاق الشفت")); notice.failure(reason) } finally { setBusy(false) }
  }
  const reopen = async (row: any) => {
    if (!(await confirmYesNo(tr("إعادة فتح الشفت {0}؟ تُلغى فاتورة الإغلاق النقدية (فواتير الكوبونات تبقى).", String(row.code))))) return
    const response = await fetch("/api/fuel/shifts?action=reopen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: row.id }) })
    if (!response.ok) { notice.failure(await errorText(response, tr("تعذر إعادة فتح الشفت"))); return }
    notice.success(); void load()
    if (shift && Number(shift.id) === Number(row.id)) setShift((await response.json()).shift)
  }
  const remove = async (row: any) => {
    if (!(await confirmYesNo(tr("حذف الشفت {0}؟", String(row.code))))) return
    const response = await fetch(`/api/fuel/shifts?id=${row.id}`, { method: "DELETE" })
    if (!response.ok) { notice.failure(await errorText(response, tr("تعذر حذف الشفت"))); return }
    notice.success(); void load()
  }

  // شريط الأدوات في نافذتي الشفت: التنقل بين الشفتات المعروضة يفتح نافذة الشفت، جديد = فتح شفت
  // الحذف وإعادة الفتح بسؤال داخل النافذة (confirmYesNo يُرسم خلف نافذة Radix)
  const [pendingAction, setPendingAction] = useState<null | "delete" | "reopen">(null)
  const toolbarLabels = (save: string) => ({
    new: tr("فتح شفت"), save, previous: tr("السابق"), next: tr("التالي"), first: tr("الأول"), last: tr("الأخير"),
    delete: tr("حذف"), report: tr("استعلام"), exportExcel: tr("تصدير إكسل"), print: tr("طباعة"), clone: tr("نسخ"),
  })
  // التنقل بترتيب المعرّف تصاعدياً (التالي = الأحدث) — القائمة نفسها مرتبة من الأحدث؛ فتح شفت جديد بعد الأخير
  const navRows = useMemo(() => [...rows].sort((a, b) => Number(a.id) - Number(b.id)), [rows])
  const shiftIndex = shift ? navRows.findIndex((row) => Number(row.id) === Number(shift.id)) : -1
  const goShift = (direction: "first" | "previous" | "next" | "last") => {
    if (!navRows.length || busy) return
    const index = direction === "first" ? 0 : direction === "last" ? navRows.length - 1
      : direction === "next" ? (shiftIndex < 0 ? -1 : Math.min(navRows.length - 1, shiftIndex + 1))
      : (shiftIndex < 0 ? navRows.length - 1 : Math.max(0, shiftIndex - 1))
    if (index < 0 || index === shiftIndex) return
    setPendingAction(null); setOpenForm(null); void showShift(navRows[index])
  }
  const newShift = () => { if (busy) return; setPendingAction(null); setShift(null); startOpen() }
  const runPending = async () => {
    if (!shift || !pendingAction) return
    const action = pendingAction
    setPendingAction(null); setBusy(true); setDialogError("")
    try {
      if (action === "delete") {
        const response = await fetch(`/api/fuel/shifts?id=${shift.id}`, { method: "DELETE" })
        if (!response.ok) throw new Error(await errorText(response, tr("تعذر حذف الشفت")))
        notice.success(); setShift(null); void load()
      } else {
        const response = await fetch("/api/fuel/shifts?action=reopen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: shift.id }) })
        if (!response.ok) throw new Error(await errorText(response, tr("تعذر إعادة فتح الشفت")))
        notice.success(); void load()
        const data = await response.json()
        if (data?.shift) await showShift(data.shift)
      }
    } catch (reason) { setDialogError(reason instanceof Error ? reason.message : String(reason)); notice.failure(reason) } finally { setBusy(false) }
  }
  const shiftPending = isPendingShift(shift)
  const shiftDeletable = shiftOpen && canDelete && !(shift?.sales || []).length

  const stations = meta.stations.map((station) => ({ id: Number(station.id), label: optionLabel(station) }))
  const salesmen = meta.salesmen.map((salesman) => ({ id: Number(salesman.id), label: optionLabel(salesman) }))
  const statusOptions = [{ id: 0, label: tr("الكل") }, { id: 1, label: tr("مفتوح") }, { id: 2, label: tr("مغلق") }]
  const num = "px-3 py-2 text-center font-mono"

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-3 sm:p-4">
      {notice.element}
      <VoucherListHero title={tr("الشفتات")} subtitle={tr("فتح شفت لبائع على عدادات محددة، الكوبونات تُفوتر فوراً، والإغلاق بالقراءات الختامية يرحّل الباقي النقدي")}
        category={tr("نظام ادارة محطات الوقود")} icon={Timer}
        actions={<div className="flex gap-2">
          <button type="button" onClick={() => void load()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</button>
          {canOpen && <button type="button" onClick={startOpen} className="inline-flex h-11 items-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-teal-700 shadow transition hover:bg-teal-50"><Play className="h-4 w-4" />{tr("فتح شفت")}</button>}
        </div>} />

      <div className="grid gap-3 rounded-2xl border bg-card p-3 shadow-sm sm:grid-cols-2 sm:p-4 lg:grid-cols-4">
        <div className="space-y-1.5"><Label>{tr("المحطة")}</Label><SearchableSelect value={stationId || 0} options={[{ id: 0, label: tr("كل المحطات") }, ...stations]} optionLabel="label" optionValue="id" onChange={(value) => setStationId(Number(value) || null)} /></div>
        <div className="space-y-1.5"><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="rounded-xl" /></div>
        <div className="space-y-1.5"><Label>{tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" value={toDate} onChange={(event) => setToDate(event.target.value)} className="rounded-xl" /></div>
        <div className="space-y-1.5"><Label>{tr("الحالة")}</Label><SearchableSelect value={status} options={statusOptions} optionLabel="label" optionValue="id" onChange={(value) => setStatus(Number(value) || 0)} /></div>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}

      <div className="overflow-auto rounded-2xl border bg-card shadow-sm">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="sticky top-0 bg-muted/80"><tr>
            {[tr("الشفت"), tr("المحطة"), tr("البائع"), tr("العدادات"), tr("الفتح"), tr("الإغلاق")].map((label) => <th key={label} className="whitespace-nowrap px-3 py-2.5 text-start font-bold">{label}</th>)}
            {[tr("كوبونات"), tr("ذمم"), tr("نقدي (كوبونات)"), tr("كمية العدادات"), tr("الحالة")].map((label) => <th key={label} className="whitespace-nowrap px-3 py-2.5 text-center font-bold">{label}</th>)}
            <th className="px-3 py-2.5" />
          </tr></thead>
          <tbody>
            {!rows.length ? <tr><td colSpan={12} className="py-10 text-center text-muted-foreground">{loading ? tr("جاري التحميل...") : tr("لا توجد شفتات ضمن الفلاتر")}</td></tr> : rows.map((row) => (
              <tr key={row.id} className="border-t transition hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20" onDoubleClick={() => void showShift(row)}>
                <td className="px-3 py-2 font-mono font-bold">{row.code}</td>
                <td className="px-3 py-2">{row.station_name}</td>
                <td className="px-3 py-2 font-semibold">{row.salesman_name || "—"}</td>
                <td className="max-w-[240px] truncate px-3 py-2 text-xs" title={row.counters}>{row.counters}</td>
                <td className="whitespace-nowrap px-3 py-2 font-mono text-xs"><span dir="ltr">{row.opened_at || `${row.reading_date} ${row.from_time || ""}`}</span></td>
                <td className="whitespace-nowrap px-3 py-2 font-mono text-xs"><span dir="ltr">{row.closed_at || "—"}</span></td>
                <td className={num}>{row.sales_count}</td>
                <td className={num}><span dir="ltr">{money(row.credit_amount)}</span></td>
                <td className={num}><span dir="ltr">{money(row.cash_amount)}</span></td>
                <td className={num}><span dir="ltr">{isOpenShift(row) ? "—" : qty(row.counter_quantity)}</span></td>
                <td className="px-3 py-2 text-center"><ShiftStatus status={row.status} pending={isPendingShift(row)} /></td>
                <td className="px-3 py-2"><div className="flex justify-end gap-1">
                  {isOpenShift(row) && canClose && <Button size="sm" onClick={() => void showShift(row)} className="h-8 bg-gradient-to-l from-teal-600 to-emerald-600"><Lock className="me-1 h-3.5 w-3.5" />{tr("إغلاق")}</Button>}
                  {(!isOpenShift(row) || !canClose) && <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => void showShift(row)} title={tr("عرض")}><Eye className="h-4 w-4" /></Button>}
                  {(Number(row.status) === 2 || isPendingShift(row)) && canClose && <Button size="icon" variant="ghost" className="h-8 w-8 text-amber-700" onClick={() => void reopen(row)} title={tr("إعادة فتح")}><LockOpen className="h-4 w-4" /></Button>}
                  {isOpenShift(row) && canDelete && !row.sales_count && <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" onClick={() => void remove(row)} title={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* نافذة فتح شفت — تصميم 2026-12-08: شريط الأدوات الموحّد ملاصق للأعلى وزر الإغلاق فوقه في زاويته (كسند القبض) */}
      <Dialog open={Boolean(openForm)} onOpenChange={(value) => { if (!value && !busy) setOpenForm(null) }}>
        <DialogContent className="flex max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <UniversalToolbar
            currentRecord={rows.length + 1}
            totalRecords={rows.length}
            isNewRecord
            isLastRecord
            onNew={canOpen ? newShift : undefined}
            onSave={() => void submitOpen()}
            onFirst={() => goShift("first")} onPrevious={() => goShift("previous")} onNext={() => goShift("next")} onLast={() => goShift("last")}
            isSaving={busy}
            canSave={!busy && canOpen}
            labels={toolbarLabels(`${tr("فتح الشفت")} (${openForm?.counter_ids.length || 0})`)}
          />
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 pt-2 sm:px-4 sm:pb-4">
          <DialogTitle className="flex items-center gap-2 px-1 text-base"><Play className="h-5 w-5 text-emerald-600" />{tr("فتح شفت")}</DialogTitle>
          <FormErrorMessages error={dialogError} />
          {openForm && (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1 pb-1" onKeyDown={(event) => enterAsTab(event)}>
              <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5"><Label>{tr("المحطة")} <span className="text-rose-600">*</span></Label><SearchableSelect value={openForm.station_id} options={stations} optionLabel="label" optionValue="id" placeholder={tr("اختر المحطة")} onChange={(value) => setOpenForm({ ...openForm, station_id: Number(value) || null, counter_ids: [] })} /></div>
                <div className="space-y-1.5"><Label>{tr("البائع / المندوب")} <span className="text-rose-600">*</span></Label><SearchableSelect value={openForm.salesman_id} options={salesmen} optionLabel="label" optionValue="id" placeholder={tr("اختر البائع")} onChange={(value) => setOpenForm({ ...openForm, salesman_id: Number(value) || null })} /></div>
                <div className="space-y-1.5"><Label>{tr("التاريخ")}</Label><Input type="date" dir="ltr" value={openForm.date} onChange={(event) => setOpenForm({ ...openForm, date: event.target.value })} className="rounded-xl" /></div>
                <div className="space-y-1.5"><Label>{tr("وقت الفتح")}</Label><Input type="time" dir="ltr" value={openForm.time} onChange={(event) => setOpenForm({ ...openForm, time: event.target.value })} className="rounded-xl" /></div>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between"><Label>{tr("العدادات التي يعمل عليها")} *</Label>
                  {counters.some((counter) => !counter.busy_in) && <button type="button" className="text-xs font-semibold text-teal-700 hover:underline" onClick={() => setOpenForm({ ...openForm, counter_ids: counters.filter((counter) => !counter.busy_in).map((counter) => Number(counter.id)) })}>{tr("اختيار كل المتاح")}</button>}</div>
                <div className="overflow-hidden rounded-xl border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/70"><tr>
                      <th className="w-10 px-3 py-2" /><th className="px-3 py-2 text-start">{tr("العداد")}</th><th className="px-3 py-2 text-start">{tr("الصنف")}</th>
                      <th className="px-3 py-2 text-center">{tr("القراءة الافتتاحية")}</th><th className="px-3 py-2 text-center">{tr("السعر")}</th><th className="px-3 py-2 text-start">{tr("الحالة")}</th>
                    </tr></thead>
                    <tbody>
                      {!counters.length ? <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">{openForm.station_id ? tr("لا توجد عدادات نشطة للمحطة") : tr("اختر المحطة")}</td></tr> : counters.map((counter) => {
                        const checked = openForm.counter_ids.includes(Number(counter.id))
                        return (
                          <tr key={counter.id} className={`border-t ${counter.busy_in ? "opacity-60" : "cursor-pointer hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20"} ${checked ? "bg-emerald-50 dark:bg-emerald-950/30" : ""}`} onClick={() => { if (!counter.busy_in) toggleCounter(Number(counter.id), !checked) }}>
                            <td className="px-3 py-2" onClick={(event) => event.stopPropagation()}><Checkbox checked={checked} disabled={Boolean(counter.busy_in)} onCheckedChange={(value) => toggleCounter(Number(counter.id), value === true)} /></td>
                            <td className="px-3 py-2 font-semibold">{counter.name} <span className="font-mono text-xs text-muted-foreground">{counter.code}</span></td>
                            <td className="px-3 py-2">{counter.product_name}</td>
                            <td className={num}><span dir="ltr">{qty(counter.opening_reading)}</span></td>
                            <td className={num}><span dir="ltr">{money(counter.price)}</span></td>
                            <td className="px-3 py-2 text-xs">{counter.busy_in ? <span className="font-semibold text-amber-700">{tr("مشغول")}: {counter.busy_in}</span> : <span className="text-emerald-700">{tr("متاح")}</span>}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="space-y-1.5"><Label>{tr("ملاحظات")}</Label><Input value={openForm.note} onChange={(event) => setOpenForm({ ...openForm, note: event.target.value })} className="rounded-xl" /></div>
            </div>
          )}
          </div>
        </DialogContent>
      </Dialog>

      {/* نافذة إغلاق / عرض شفت — شريط الأدوات: تنقل بين الشفتات، جديد = فتح شفت، حفظ = إغلاق الشفت وترحيله */}
      <Dialog open={Boolean(shift)} onOpenChange={(value) => { if (!value && !busy) { setPendingAction(null); setShift(null) } }}>
        <DialogContent className="flex max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <UniversalToolbar
            currentRecord={shiftIndex >= 0 ? shiftIndex + 1 : rows.length}
            totalRecords={rows.length}
            onNew={canOpen ? newShift : undefined}
            onSave={shiftOpen && canClose ? () => void submitClose() : undefined}
            onDelete={shiftDeletable ? () => { setConfirmClose(false); setPendingAction("delete") } : undefined}
            onFirst={() => goShift("first")} onPrevious={() => goShift("previous")} onNext={() => goShift("next")} onLast={() => goShift("last")}
            isSaving={busy}
            canSave={!busy}
            canDelete={shiftDeletable && !busy}
            isFirstRecord={shiftIndex === 0}
            isLastRecord={shiftIndex === navRows.length - 1}
            labels={toolbarLabels(tr("إغلاق الشفت وترحيله"))}
          />
          <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 pt-2 sm:px-4 sm:pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 px-1 text-base">{shiftOpen ? <Lock className="h-5 w-5 text-emerald-600" /> : <Eye className="h-5 w-5 text-emerald-600" />}
            {shiftOpen ? tr("إغلاق الشفت") : tr("الشفت")} <span className="font-mono">{shift?.code}</span>
            {shift && <ShiftStatus status={shift.status} pending={shiftPending} />}
            <span className="text-sm font-normal text-muted-foreground">{shift?.station_name} — {shift?.salesman_name}</span></DialogTitle>
          <FormErrorMessages error={dialogError} />
          {confirmClose && shift && (
            <div role="alertdialog" className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              <span>{tr("إغلاق الشفت {0} وترحيله؟ تصدر فاتورة نقدية بالباقي ولا يمكن إضافة كوبونات بعدها.", String(shift.code))}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setConfirmClose(false)}>{tr("رجوع")}</Button>
                <Button size="sm" autoFocus className="bg-emerald-600 hover:bg-emerald-700" onClick={() => void submitClose()}>{tr("نعم، أغلق الشفت")}</Button>
              </span>
            </div>
          )}
          {pendingAction && shift && (
            <div role="alertdialog" className={`flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2 text-sm font-semibold ${pendingAction === "delete" ? "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"}`}>
              <span>{pendingAction === "delete" ? tr("حذف الشفت {0}؟", String(shift.code)) : tr("إعادة فتح الشفت {0}؟ تُلغى فاتورة الإغلاق النقدية (فواتير الكوبونات تبقى).", String(shift.code))}</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setPendingAction(null)}>{tr("رجوع")}</Button>
                <Button size="sm" autoFocus className={pendingAction === "delete" ? "bg-rose-600 hover:bg-rose-700" : "bg-amber-600 hover:bg-amber-700"} onClick={() => void runPending()}>{pendingAction === "delete" ? tr("حذف") : tr("إعادة فتح")}</Button>
              </span>
            </div>
          )}
          {shift && (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1 pb-1" onKeyDown={(event) => enterAsTab(event)}>
              {/* وقت الإغلاق (شفت مفتوح) أو إعادة الفتح (مغلق/بانتظار الترحيل) */}
              {((shiftOpen && canClose) || ((Number(shift.status) === 2 || shiftPending) && canClose)) && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl bg-muted/50 px-3 py-2 text-sm">
                  {shiftOpen && canClose && <><Label>{tr("وقت الإغلاق")}</Label><Input type="time" dir="ltr" value={closeTime} onChange={(event) => setCloseTime(event.target.value)} className="h-9 w-32 rounded-lg" /></>}
                  {(Number(shift.status) === 2 || shiftPending) && canClose && <Button size="sm" variant="outline" disabled={busy} className="border-amber-300 text-amber-800 hover:bg-amber-50" onClick={() => { setConfirmClose(false); setPendingAction("reopen") }}><LockOpen className="me-1 h-4 w-4" />{tr("إعادة فتح")}</Button>}
                </div>
              )}
              <div className="overflow-auto rounded-xl border">
                <table className="w-full min-w-[860px] table-fixed text-sm">
                  <colgroup><col className="w-[20%]" /><col className="w-[14%]" /><col className="w-[12%]" /><col className="w-[14%]" /><col className="w-[7%]" /><col className="w-[11%]" /><col className="w-[11%]" /><col className="w-[11%]" /></colgroup>
                  <thead className="bg-muted/70"><tr>
                    <th className="px-3 py-2 text-start">{tr("العداد")}</th><th className="px-3 py-2 text-start">{tr("الصنف")}</th>
                    <th className="px-3 py-2 text-center">{tr("الافتتاحية")}</th><th className="px-3 py-2 text-center">{tr("الختامية")}</th><th className="px-3 py-2 text-center">{tr("قلب")}</th>
                    <th className="px-3 py-2 text-center">{tr("كمية العداد")}</th><th className="px-3 py-2 text-center">{tr("الكوبونات")}</th><th className="px-3 py-2 text-center">{tr("الباقي نقدي")}</th>
                  </tr></thead>
                  <tbody>
                    {closeRows.map((row: any) => (
                      <tr key={row.line.counter_id} className={`border-t ${row.problem ? "bg-rose-50 dark:bg-rose-950/30" : ""}`}>
                        <td className="truncate px-3 py-2 font-semibold">{row.line.counter_name}</td>
                        <td className="truncate px-3 py-2">{row.line.product_name}</td>
                        <td className={num}><span dir="ltr">{qty(row.line.previous_reading)}</span></td>
                        <td className="px-2 py-1.5">{shiftOpen
                          ? <Input type="number" step="any" dir="ltr" value={row.entry.current} placeholder={qty(row.line.previous_reading)} disabled={busy || !canClose}
                              onChange={(event) => setClosing((current) => ({ ...current, [Number(row.line.counter_id)]: { ...row.entry, current: event.target.value } }))} className={`h-9 w-full rounded-lg text-center font-mono ${row.problem ? "border-rose-400" : ""}`} />
                          : <div className="text-center font-mono" dir="ltr">{qty(row.line.current_reading)}</div>}
                          {row.problem && <p className="mt-0.5 text-center text-[11px] font-semibold text-rose-600">{row.problem}</p>}</td>
                        <td className="px-3 py-2 text-center"><Checkbox checked={row.entry.rolled} disabled={!shiftOpen || busy || !(Number(row.line.max_reading) > 0)} onCheckedChange={(value) => setClosing((current) => ({ ...current, [Number(row.line.counter_id)]: { ...row.entry, rolled: value === true } }))} /></td>
                        <td className={`${num} font-bold`}><span dir="ltr">{qty(row.quantity)}</span></td>
                        <td className={num}><span dir="ltr">{qty(row.sold)}</span></td>
                        <td className={`${num} font-bold text-emerald-700`}><span dir="ltr">{qty(row.remaining)}</span><span className="block text-[11px] font-normal text-muted-foreground" dir="ltr">{money(row.cash)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 bg-muted/50 font-bold"><tr>
                    <td className="px-3 py-2" colSpan={5}>{tr("الإجمالي")}</td>
                    <td className={num}><span dir="ltr">{qty(closeTotals.quantity)}</span></td>
                    <td className={num}><span dir="ltr">{qty(closeTotals.sold)}</span></td>
                    <td className={`${num} text-emerald-700`}><span dir="ltr">{money(closeTotals.cash)}</span></td>
                  </tr></tfoot>
                </table>
              </div>
              {shiftOpen && <p className="text-xs text-muted-foreground">{tr("الختامية الفارغة = لم يعمل العداد (كمية صفر). الكوبونات مفوترة مسبقاً؛ الإغلاق يصدر فاتورة نقدية بالباقي فقط.")}</p>}
              {!shiftOpen && <ReadingSummary summary={shift.summary} />}
              {(shift.invoices || []).length > 0 && (
                <div className="rounded-xl border p-3">
                  <p className="mb-2 text-sm font-bold">{tr("الفواتير")} ({shift.invoices.length})</p>
                  <div className="flex flex-wrap gap-2">{shift.invoices.map((invoice: any) => (
                    <span key={`${invoice.id}-${invoice.voucher_id}`} className={`rounded-lg border px-2 py-1 font-mono text-xs ${Number(invoice.voucher_status) === 3 ? "text-muted-foreground line-through" : ""}`}>
                      {invoice.vch_code} · {invoice.kind === "credit" ? tr("ذمم") : tr("نقدي")} · <span dir="ltr">{money(invoice.amount)}</span></span>
                  ))}</div>
                </div>
              )}
            </div>
          )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
