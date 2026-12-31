"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useState } from "react"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CalendarClock, Check, History, Loader2, Pencil, Plus, Trash2, Wrench } from "lucide-react"
import { MAINTENANCE_TYPES } from "@/lib/fixed-assets/constants"
import { api, DataTable, day, Field, NumberField, recordOptions, SectionCard, FormSelect, today, type Column, type Row } from "./shared"

const typeLabel = (value: string) => tr((MAINTENANCE_TYPES as Row)[value] ?? value)

/** مواعيد الصيانة وسجلها: لكل الأصول (شاشة الصيانة) أو لأصل واحد (تبويب في بطاقته) */
export function MaintenancePanel({ assetId, assets = [], readOnly, refreshKey = 0 }: { refreshKey?: number; assetId?: number; assets?: Row[]; readOnly?: boolean }) {
  const [data, setData] = useState<{ plans: Row[]; logs: Row[] } | null>(null)
  const [form, setForm] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const set = (patch: Row) => setForm(current => ({ ...current, ...patch }))
  const single = Boolean(assetId)
  const can = useTransactionPermission()
  const creates = !readOnly && can("fixed_asset_maintenance", "create", true)
  const updates = !readOnly && can("fixed_asset_maintenance", "update", true)

  const load = async () => {
    try { setData(await api(`/api/fixed-assets/maintenance${assetId ? `?asset_id=${assetId}` : ""}`)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")) }
  }
  useEffect(() => { void load() }, [assetId, refreshKey])

  const newPlan = () => { setError(""); setForm({ mode: "plan", asset_id: assetId ?? null, title: "", maintenance_type: "PREVENTIVE", every_months: "", next_due_date: today(), vendor: "", notes: "" }) }
  const newLog = (plan?: Row) => { setError(""); setForm({ mode: "log", action: "complete", asset_id: plan?.asset_id ?? assetId ?? null, maintenance_id: plan?.id ?? null, title: plan?.title ?? "", done_date: today(), cost: "", vendor: plan?.vendor ?? "", description: "" }) }

  const save = async () => {
    if (!form || busy) return
    if (!form.asset_id) { setError(tr("اختر الأصل")); return }
    setBusy(true)
    setError("")
    try {
      await api("/api/fixed-assets/maintenance", { method: "POST", json: form })
      setForm(null)
      await load()
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر الحفظ")) } finally { setBusy(false) }
  }
  const remove = async () => {
    if (!form?.id) return
    setBusy(true)
    try { await api(`/api/fixed-assets/maintenance?id=${form.id}&asset_id=${form.asset_id}`, { method: "DELETE" }); setForm(null); await load() }
    catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر الحذف")) } finally { setBusy(false) }
  }

  const assetColumn: Column[] = single ? [] : [{ key: "asset_no", label: tr("الأصل"), render: row => <span><b className="font-mono">{row.asset_no}</b> {row.asset_name}</span> }]
  const plan = form?.mode === "plan"
  return <div className="space-y-4">
    {error && !form && <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
    <SectionCard title={tr("مواعيد الصيانة")} icon={<CalendarClock className="h-4 w-4" />} actions={!creates ? null : <>
      <Button size="sm" variant="outline" onClick={() => newLog()}><Wrench className="me-1 h-4 w-4" />{tr("تسجيل صيانة")}</Button>
      <Button size="sm" onClick={newPlan}><Plus className="me-1 h-4 w-4" />{tr("موعد جديد")}</Button>
    </>}>
      <DataTable rows={data?.plans ?? []} footer={false} maxHeight="45dvh" empty={data ? tr("لا توجد مواعيد صيانة") : tr("جاري التحميل…")} columns={[
        ...assetColumn,
        { key: "title", label: tr("العمل المطلوب") },
        { key: "maintenance_type", label: tr("النوع"), render: row => typeLabel(row.maintenance_type) },
        { key: "next_due_date", label: tr("الموعد القادم"), render: row => { const due = day(row.next_due_date); return !row.is_active ? tr("منتهٍ") : <span className={due < today() ? "font-bold text-rose-600" : ""}>{due}</span> } },
        { key: "every_months", label: tr("التكرار"), render: row => row.every_months ? tr("كل {0} شهر", row.every_months) : tr("مرة واحدة") },
        { key: "last_done_date", label: tr("آخر تنفيذ"), render: row => day(row.last_done_date) },
        { key: "vendor", label: tr("الجهة المنفذة") },
        ...(!updates ? [] : [{ key: "actions", label: "", render: (row: Row) => <span className="flex gap-1">
          {row.is_active && <Button size="sm" variant="outline" onClick={() => newLog(row)}><Check className="me-1 h-4 w-4" />{tr("تم التنفيذ")}</Button>}
          <Button size="icon" variant="ghost" aria-label={tr("تعديل")} onClick={() => { setError(""); setForm({ ...row, mode: "plan", next_due_date: day(row.next_due_date), is_active: true }) }}><Pencil className="h-4 w-4" /></Button>
        </span> }]),
      ]} />
    </SectionCard>
    <SectionCard title={tr("سجل الصيانة المنفذة")} icon={<History className="h-4 w-4" />}>
      <DataTable rows={data?.logs ?? []} maxHeight="45dvh" empty={data ? tr("لا توجد صيانة مسجلة") : tr("جاري التحميل…")} columns={[
        ...assetColumn,
        { key: "done_date", label: tr("التاريخ"), render: row => day(row.done_date) },
        { key: "title", label: tr("العمل المنفذ") }, { key: "vendor", label: tr("الجهة المنفذة") },
        { key: "description", label: tr("التفاصيل") },
        { key: "cost", label: tr("التكلفة"), numeric: true, total: true },
      ]} />
      <p className="mt-2 text-xs text-slate-500">{tr("التكلفة هنا للمتابعة ولا تُنشئ قيداً. سجّل المصروف بسنده المعتاد، أو استخدم «إضافة رأسمالية» إذا زادت الصيانة عمر الأصل.")}</p>
    </SectionCard>
    <Dialog open={form !== null} onOpenChange={next => { if (!next && !busy) setForm(null) }}>
      <DialogContent dir={appDir()} className="txn-labels max-h-[90dvh] w-[94vw] max-w-xl overflow-y-auto" onInteractOutside={event => event.preventDefault()}>
        <DialogHeader><DialogTitle>{plan ? (form?.id ? tr("تعديل موعد الصيانة") : tr("موعد صيانة جديد")) : tr("تسجيل صيانة منفذة")}</DialogTitle>
          <DialogDescription>{plan ? tr("يظهر الموعد في لوحة المعلومات قبل 30 يوماً") : tr("الموعد المتكرر ينتقل تلقائياً إلى تاريخه التالي")}</DialogDescription></DialogHeader>
        {error && <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
        {form && <div className="grid gap-4 sm:grid-cols-2" data-enter-tab-root="true">
          {!single && !form.id && !form.maintenance_id && <Field label={tr("الأصل")} htmlFor="fa-mt-asset" required className="sm:col-span-2"><FormSelect id="fa-mt-asset" value={form.asset_id} filter
            options={assets.filter(row => row.status !== "DISPOSED").map(row => ({ value: Number(row.id), label: `${row.asset_no} — ${row.name}` }))} onChange={value => set({ asset_id: value })} /></Field>}
          <Field label={plan ? tr("العمل المطلوب") : tr("العمل المنفذ")} htmlFor="fa-mt-title" required className="sm:col-span-2"><Input id="fa-mt-title" value={form.title ?? ""} onChange={event => set({ title: event.target.value })} /></Field>
          {plan ? <>
            <Field label={tr("النوع")} htmlFor="fa-mt-type"><FormSelect id="fa-mt-type" value={form.maintenance_type} options={recordOptions(MAINTENANCE_TYPES)} onChange={value => set({ maintenance_type: value })} /></Field>
            <Field label={tr("الموعد القادم")} htmlFor="fa-mt-due" required><Input id="fa-mt-due" type="date" value={form.next_due_date ?? ""} onChange={event => set({ next_due_date: event.target.value })} /></Field>
            <Field label={tr("يتكرر كل (أشهر)")} htmlFor="fa-mt-every" hint={tr("فارغ = مرة واحدة")}><NumberField id="fa-mt-every" min={1} step="1" value={form.every_months} onChange={value => set({ every_months: value })} /></Field>
          </> : <>
            <Field label={tr("تاريخ التنفيذ")} htmlFor="fa-mt-done" required><Input id="fa-mt-done" type="date" value={form.done_date ?? ""} onChange={event => set({ done_date: event.target.value })} /></Field>
            <Field label={tr("التكلفة")} htmlFor="fa-mt-cost"><NumberField id="fa-mt-cost" min={0} value={form.cost} onChange={value => set({ cost: value })} /></Field>
          </>}
          <Field label={tr("الجهة المنفذة")} htmlFor="fa-mt-vendor"><Input id="fa-mt-vendor" value={form.vendor ?? ""} onChange={event => set({ vendor: event.target.value })} /></Field>
          <Field label={plan ? tr("ملاحظات") : tr("التفاصيل")} htmlFor="fa-mt-notes" className="sm:col-span-2"><Textarea id="fa-mt-notes" rows={2} value={(plan ? form.notes : form.description) ?? ""} onChange={event => set(plan ? { notes: event.target.value } : { description: event.target.value })} /></Field>
        </div>}
        <DialogFooter className="gap-2">
          {plan && form?.id && can("fixed_asset_maintenance", "delete", true) && <Button variant="outline" className="text-rose-700 sm:me-auto" disabled={busy} onClick={() => void remove()}><Trash2 className="me-1 h-4 w-4" />{tr("حذف الموعد")}</Button>}
          <Button variant="outline" disabled={busy} onClick={() => setForm(null)}>{tr("إلغاء")}</Button>
          <Button disabled={busy} onClick={() => void save()}>{busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{tr("حفظ")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}
