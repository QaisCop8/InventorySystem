"use client"

import { tr, appDir, translateText } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Ban, Loader2, Printer, Receipt, RefreshCw, Save, Search, Send, Settings2, Trash2, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { errorText, MUN_DIALOG_CLASS, MUN_SMALL_DIALOG_CLASS, munDelete, munGet, munPost, SELECT_CLASS, useMunSetup } from "@/components/municipalities/mun-shared"
import { periodLabel } from "@/components/municipalities/mun-readings"

// فوترة البلديات (lib/municipality-billing.ts): دورة فوترة لكل خدمة وشهر تولّد مسودات الفواتير للمراجعة،
// ثم «ترحيل» يصدر فاتورة مبيعات حقيقية لكل اشتراك على حسابه، وطباعة فاتورة المواطن مع رسم الاستهلاك.
type Row = Record<string, any>
const str = (value: unknown) => (value == null ? "" : String(value))
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
const money = (value: unknown) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const STATUS_LABEL: Record<string, string> = { draft: "مسودة", posted: "معتمدة", failed: "فشل الاعتماد", cancelled: "ملغاة", partial: "معتمدة جزئياً" }
const STATUS_CLASS: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700", posted: "bg-emerald-100 text-emerald-800", failed: "bg-rose-100 text-rose-700", cancelled: "bg-slate-200 text-slate-500", partial: "bg-amber-100 text-amber-800",
}
const StatusBadge = ({ status }: { status: string }) => <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_CLASS[status] || STATUS_CLASS.draft}`}>{tr(STATUS_LABEL[status] || status)}</span>

export default function MunBilling() {
  const { setup, setupError } = useMunSetup()
  const [runs, setRuns] = useState<Row[]>([])
  const [filters, setFilters] = useState({ service_id: "", year: String(new Date().getFullYear()) })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [newRun, setNewRun] = useState<null | Record<string, string>>(null)
  const [settings, setSettings] = useState<null | { form: Record<string, string>; products: Record<number, string>; options: Row }>(null)
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState("")
  const [runId, setRunId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ view: "runs", ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)) })
      setRuns((await munGet<{ rows: Row[] }>(query.toString())).rows || [])
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل دورات الفوترة"))) } finally { setLoading(false) }
  }, [filters])
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const openNewRun = () => {
    const now = new Date()
    setDialogError("")
    setNewRun({ service_id: str(setup.services[0]?.id ?? ""), period_year: String(now.getFullYear()), period_month: String(now.getMonth() + 1), zone_id: "", bill_date: "", due_date: "", notes: "" })
  }
  const createRun = async () => {
    if (!newRun) return
    setBusy(true); setDialogError("")
    try {
      const body = await munPost<{ id: number; created: number; warnings: string[] }>({ action: "run", ...newRun })
      setNewRun(null); setNotice(tr("تم إنشاء دورة الفوترة — {0} فاتورة مسودة", body.created)); void load(); setRunId(body.id)
    } catch (cause) { setDialogError(errorText(cause, tr("تعذر إنشاء دورة الفوترة"))) } finally { setBusy(false) }
  }
  const openSettings = async () => {
    setDialogError("")
    try {
      const body = await munGet<Row>("view=billing-setup")
      const s = body.settings || {}
      setSettings({
        form: Object.fromEntries(["book_id", "branch_id", "warehouse_id", "fees_product_id", "vat_percent", "tax_account_id", "due_days"].map((key) => [key, str(s[key] ?? "")])),
        products: Object.fromEntries((body.services || []).map((row: Row) => [Number(row.id), str(row.product_id ?? "")])),
        options: body,
      })
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل إعدادات الفوترة"))) }
  }
  const saveSettings = async () => {
    if (!settings) return
    setBusy(true); setDialogError("")
    try {
      await munPost({ action: "billing_settings", ...settings.form, service_products: Object.entries(settings.products).map(([service_id, product_id]) => ({ service_id: Number(service_id), product_id })) })
      setSettings(null); setNotice(tr("تم حفظ إعدادات الفوترة"))
    } catch (cause) { setDialogError(errorText(cause, tr("تعذر حفظ الإعدادات"))) } finally { setBusy(false) }
  }

  const stats = useMemo(() => [
    { label: tr("دورات الفوترة"), value: String(runs.length) },
    { label: tr("فواتير مسودة"), value: String(runs.reduce((sum, row) => sum + Number(row.bills_count || 0) - Number(row.posted_count || 0), 0)) },
    { label: tr("فواتير معتمدة"), value: String(runs.reduce((sum, row) => sum + Number(row.posted_count || 0), 0)) },
    { label: tr("قيمة الفواتير"), value: money(runs.reduce((sum, row) => sum + Number(row.total_amount || 0), 0)) },
  ], [runs])

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("فوترة البلديات")} icon={Receipt} category={tr("البلديات")}
        subtitle={tr("دورة فوترة لكل خدمة وشهر: مسودات للمراجعة، ثم اعتماد كل فاتورة كفاتورة مبيعات على حساب الاشتراك")}
        addLabel={tr("دورة فوترة جديدة")} onNew={openNewRun}
        actions={<>
          <Button variant="outline" onClick={() => void openSettings()}><Settings2 className="me-2 h-4 w-4" />{tr("إعدادات الفوترة")}</Button>
          <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>
        </>} />
      <FormErrorMessages error={error || setupError} />
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <VoucherStats stats={stats} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,170px),1fr))] items-end gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
        <div className="grid gap-1"><Label>{tr("الخدمة")}</Label>
          <select value={filters.service_id} onChange={(event) => setFilters({ ...filters, service_id: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{setup.services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
          </select></div>
        <div className="grid gap-1"><Label>{tr("السنة")}</Label><Input type="number" dir="ltr" value={filters.year} onChange={(event) => setFilters({ ...filters, year: event.target.value })} className="h-9" /></div>
        <Button data-report-apply className="h-9" onClick={() => void load()} disabled={loading}><Search className="me-2 h-4 w-4" />{tr("بحث")}</Button>
      </div>
      <ReportGrid rows={runs} exportFileName={tr("دورات الفوترة")} emptyText={tr("لا دورات فوترة — اضغط «دورة فوترة جديدة»")}
        onRowDoubleClick={(row: Row) => setRunId(Number(row.id))} onRowEnter={(row: Row) => setRunId(Number(row.id))}
        columns={[
          { key: "period", label: tr("الفترة"), width: 90, value: (row: Row) => periodLabel(row.period_year, row.period_month) },
          { key: "service_name", label: tr("الخدمة"), width: 110 },
          { key: "town", label: tr("المنطقة"), width: "*", minWidth: 150, value: (row: Row) => (row.town ? [row.town, row.neighbourhood].filter(Boolean).join(" — ") : tr("كل المناطق")) },
          { key: "bill_date", label: tr("تاريخ الفاتورة"), width: 110, value: (row: Row) => str(row.bill_date).slice(0, 10) },
          { key: "due_date", label: tr("الاستحقاق"), width: 110, value: (row: Row) => str(row.due_date).slice(0, 10) },
          { key: "status", label: tr("الحالة"), width: 120, value: (row: Row) => tr(STATUS_LABEL[row.status] || row.status), render: (row: Row) => <StatusBadge status={row.status} /> },
          { key: "bills_count", label: tr("الفواتير"), type: "number", width: 90 },
          { key: "posted_count", label: tr("معتمدة"), type: "number", width: 90 },
          { key: "failed_count", label: tr("فشلت"), type: "number", width: 80 },
          { key: "total_consumption", label: tr("الاستهلاك"), type: "number", width: 110 },
          { key: "total_amount", label: tr("القيمة"), type: "number", width: 120 },
        ]} />

      <Dialog open={Boolean(newRun)} onOpenChange={(value) => { if (!value) setNewRun(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogTitle className="flex items-center gap-2 font-bold"><Receipt className="h-5 w-5 text-emerald-600" />{tr("دورة فوترة جديدة")}</DialogTitle>
          <FormErrorMessages error={dialogError} />
          {newRun && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,170px),1fr))] gap-3">
            <div className="grid gap-1"><Label>{tr("الخدمة")} *</Label>
              <select value={newRun.service_id} onChange={(event) => setNewRun({ ...newRun, service_id: event.target.value })} className={SELECT_CLASS}>
                {!newRun.service_id && <option value="">{tr("اختر الخدمة")}</option>}
                {setup.services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
              </select></div>
            <div className="grid gap-1"><Label>{tr("السنة")} *</Label><Input type="number" dir="ltr" value={newRun.period_year} onChange={(event) => setNewRun({ ...newRun, period_year: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("الشهر")} *</Label>
              <select value={newRun.period_month} onChange={(event) => setNewRun({ ...newRun, period_month: event.target.value })} className={SELECT_CLASS}>
                {MONTHS.map((month) => <option key={month} value={month}>{month}</option>)}
              </select></div>
            <div className="grid gap-1"><Label>{tr("المنطقة")}</Label>
              <select value={newRun.zone_id} onChange={(event) => setNewRun({ ...newRun, zone_id: event.target.value })} className={SELECT_CLASS}>
                <option value="">{tr("كل المناطق")}</option>
                {setup.zones.map((zone) => <option key={zone.id} value={zone.id}>{[zone.town, zone.neighbourhood].filter(Boolean).join(" — ")}</option>)}
              </select></div>
            <div className="grid gap-1"><Label>{tr("تاريخ الفاتورة")}</Label><Input type="date" value={newRun.bill_date} onChange={(event) => setNewRun({ ...newRun, bill_date: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("تاريخ الاستحقاق")}</Label><Input type="date" value={newRun.due_date} onChange={(event) => setNewRun({ ...newRun, due_date: event.target.value })} className="h-9" /></div>
            <div className="col-span-full grid gap-1"><Label>{tr("ملاحظات")}</Label><Input value={newRun.notes} onChange={(event) => setNewRun({ ...newRun, notes: event.target.value })} className="h-9" /></div>
            <p className="col-span-full text-xs text-slate-500">{tr("الخدمات بعداد تُفوتر من قراءات الدورات المغلقة، والخدمات الثابتة والدورية من مبلغ التعرفة لكل اشتراك موصول، وتُضاف رسوم الحركات غير المفوترة. تاريخ الفاتورة الفارغ = آخر يوم في الشهر")}</p>
          </div>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setNewRun(null)}>{tr("إلغاء")}</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={() => void createRun()}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("إنشاء المسودات")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(settings)} onOpenChange={(value) => { if (!value) setSettings(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogTitle className="flex items-center gap-2 font-bold"><Settings2 className="h-5 w-5 text-emerald-600" />{tr("إعدادات الفوترة")}</DialogTitle>
          <FormErrorMessages error={dialogError} />
          {settings && (() => {
            const pick = (key: string, label: string, options: Row[], empty: string) => (
              <div className="grid gap-1"><Label>{label}</Label>
                <select value={settings.form[key]} onChange={(event) => setSettings({ ...settings, form: { ...settings.form, [key]: event.target.value } })} className={SELECT_CLASS}>
                  <option value="">{empty}</option>{options.map((row) => <option key={row.id} value={row.id}>{row.code ? `${row.code} — ` : ""}{row.name}</option>)}
                </select></div>
            )
            return <div className="grid gap-3">
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] gap-3">
                {pick("book_id", tr("دفتر فواتير المبيعات") + " *", settings.options.books || [], tr("اختر الدفتر"))}
                {pick("branch_id", tr("الفرع") + " *", settings.options.branches || [], tr("اختر الفرع"))}
                {pick("warehouse_id", tr("المستودع") + " *", settings.options.warehouses || [], tr("اختر المستودع"))}
                {pick("fees_product_id", tr("صنف رسوم الحركات"), settings.options.products || [], tr("صنف الخدمة نفسها"))}
                <div className="grid gap-1"><Label>{tr("نسبة الضريبة %")}</Label><Input type="number" dir="ltr" value={settings.form.vat_percent} onChange={(event) => setSettings({ ...settings, form: { ...settings.form, vat_percent: event.target.value } })} className="h-9" /></div>
                <div className="grid gap-1"><Label>{tr("رقم حساب الضريبة")}</Label><Input type="number" dir="ltr" value={settings.form.tax_account_id} onChange={(event) => setSettings({ ...settings, form: { ...settings.form, tax_account_id: event.target.value } })} className="h-9" /></div>
                <div className="grid gap-1"><Label>{tr("أيام الاستحقاق")}</Label><Input type="number" dir="ltr" value={settings.form.due_days} onChange={(event) => setSettings({ ...settings, form: { ...settings.form, due_days: event.target.value } })} className="h-9" /></div>
              </div>
              <strong className="text-sm">{tr("صنف كل خدمة في فاتورة المبيعات")}</strong>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-3">
                {(settings.options.services || []).map((service: Row) => (
                  <div key={service.id} className="grid gap-1"><Label>{service.name}</Label>
                    <select value={settings.products[service.id] || ""} onChange={(event) => setSettings({ ...settings, products: { ...settings.products, [service.id]: event.target.value } })} className={SELECT_CLASS}>
                      <option value="">{tr("اختر صنف خدمة")}</option>
                      {(settings.options.products || []).map((row: Row) => <option key={row.id} value={row.id}>{row.code} — {row.name}</option>)}
                    </select></div>
                ))}
              </div>
              {!(settings.options.products || []).length && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">{tr("لا أصناف من نوع «خدمة» — عرّف صنفاً لكل خدمة بلدية من تعريف الأصناف (نوع الصنف: خدمة) حتى لا تتحرك الكميات في المخزون")}</p>}
            </div>
          })()}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setSettings(null)}>{tr("إلغاء")}</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={() => void saveSettings()}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {runId != null && <RunSheet runId={runId} onClose={() => { setRunId(null); void load() }} onDeleted={() => { setRunId(null); setNotice(tr("تم حذف دورة الفوترة")); void load() }} />}
    </div>
  )
}

function RunSheet({ runId, onClose, onDeleted }: { runId: number; onClose: () => void; onDeleted: () => void }) {
  const [run, setRun] = useState<Row | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<null | { kind: "post" | "delete_run" | "cancel_bill" | "delete_bill"; id?: number; message: string }>(null)

  const load = useCallback(async () => {
    try { setRun((await munGet<{ run: Row }>(`view=run&id=${runId}`)).run); setSelected([]) }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل دورة الفوترة"))) }
  }, [runId])
  useEffect(() => { void load() }, [load])

  const bills: Row[] = run?.bills || []
  const open = bills.filter((bill) => bill.status === "draft" || bill.status === "failed")
  const act = async () => {
    if (!confirm) return
    const target = confirm
    setConfirm(null); setBusy(true); setError(""); setNotice("")
    try {
      if (target.kind === "post") {
        const body = await munPost<{ posted: number; failed: { code: string; message: string }[] }>({ action: "run_post", id: runId, bill_ids: selected })
        setNotice(body.failed.length ? tr("تم اعتماد {0} فاتورة، وفشلت {1}", body.posted, body.failed.length) : tr("تم اعتماد {0} فاتورة", body.posted))
      } else if (target.kind === "delete_run") { await munDelete("run", runId); onDeleted(); return }
      else if (target.kind === "cancel_bill") { await munPost({ action: "bill_cancel", id: target.id }); setNotice(tr("تم إلغاء الفاتورة وفاتورة المبيعات")) }
      else { await munDelete("bill", target.id!); setNotice(tr("تم حذف المسودة")) }
      await load()
    } catch (cause) { setError(errorText(cause, tr("تعذر تنفيذ العملية"))) } finally { setBusy(false) }
  }
  const total = bills.filter((bill) => bill.status !== "cancelled").reduce((sum, bill) => sum + Number(bill.amount || 0), 0)
  const warnings: string[] = Array.isArray(run?.warnings) ? run!.warnings : []

  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className={MUN_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
        <div className="flex flex-wrap items-center gap-3 border-b px-5 py-3">
          <DialogTitle className="flex items-center gap-2 font-bold"><Receipt className="h-5 w-5 text-emerald-600" />
            {run ? tr("فوترة {0} — {1}", run.service_name, periodLabel(run.period_year, run.period_month)) : tr("دورة الفوترة")}</DialogTitle>
          {run && <span className="text-sm text-slate-500">{run.town ? [run.town, run.neighbourhood].filter(Boolean).join(" — ") : tr("كل المناطق")} · <span dir="ltr">{run.bill_date}</span> → <span dir="ltr">{run.due_date}</span></span>}
          {run && <StatusBadge status={run.status} />}
          <span className="ms-auto text-sm font-bold">{tr("{0} فاتورة", bills.filter((bill) => bill.status !== "cancelled").length)} · {money(total)}</span>
        </div>
        <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-4">
          <FormErrorMessages error={error} />
          {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
          {warnings.length > 0 && <div className="grid gap-1 rounded-xl bg-amber-50 px-4 py-2 text-sm text-amber-900">
            {warnings.map((warning, index) => <div key={index} className="flex items-start gap-2"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />{translateText(warning)}</div>)}
          </div>}
          <ReportGrid rows={bills} height={460} exportFileName={tr("فواتير الدورة")} emptyText={tr("لا فواتير في هذه الدورة")}
            onRowDoubleClick={(row: Row) => void printBill(Number(row.id))}
            columns={[
              { key: "pick", label: "", width: 44, value: () => "", render: (row: Row) => (row.status === "draft" || row.status === "failed")
                ? <input type="checkbox" aria-label={tr("تحديد")} checked={selected.includes(Number(row.id))} onChange={(event) => setSelected((current) => event.target.checked ? [...current, Number(row.id)] : current.filter((id) => id !== Number(row.id)))} /> : null },
              { key: "subscription_code", label: tr("الاشتراك"), width: 110 },
              { key: "citizen_name", label: tr("المواطن"), width: "*", minWidth: 170 },
              { key: "town", label: tr("المنطقة"), width: 130, value: (row: Row) => [row.town, row.neighbourhood].filter(Boolean).join(" — ") },
              { key: "consumption", label: tr("الاستهلاك"), type: "number", width: 100, value: (row: Row) => (row.consumption == null ? "" : `${Number(row.consumption)}${row.estimated ? ` ${tr("(تقديري)")}` : ""}`) },
              { key: "service_amount", label: tr("قيمة الخدمة"), type: "number", width: 110 },
              { key: "fees_amount", label: tr("الرسوم"), type: "number", width: 90 },
              { key: "amount", label: tr("الإجمالي"), type: "number", width: 110 },
              { key: "status", label: tr("الحالة"), width: 110, value: (row: Row) => tr(STATUS_LABEL[row.status] || row.status), render: (row: Row) => <span title={row.error || ""}><StatusBadge status={row.status} /></span> },
              { key: "vch_code", label: tr("فاتورة المبيعات"), width: 120 },
              { key: "error", label: tr("سبب الفشل"), width: 200 },
              { key: "actions", label: "", width: 120, value: () => "", render: (row: Row) => (
                <div className="flex gap-1">
                  <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={tr("طباعة")} onClick={() => void printBill(Number(row.id))}><Printer className="h-4 w-4" /></Button>
                  {row.status === "posted" && <Button size="icon" variant="ghost" className="h-7 w-7 text-rose-600" aria-label={tr("إلغاء الفاتورة")} onClick={() => setConfirm({ kind: "cancel_bill", id: Number(row.id), message: tr("إلغاء فاتورة الاشتراك {0} وفاتورة المبيعات {1}؟ تعود القراءة والرسوم لإعادة الفوترة", row.subscription_code, row.vch_code || "") })}><Ban className="h-4 w-4" /></Button>}
                  {(row.status === "draft" || row.status === "failed") && <Button size="icon" variant="ghost" className="h-7 w-7 text-rose-600" aria-label={tr("حذف")} onClick={() => setConfirm({ kind: "delete_bill", id: Number(row.id), message: tr("حذف مسودة فاتورة الاشتراك {0}؟", row.subscription_code) })}><Trash2 className="h-4 w-4" /></Button>}
                </div>
              ) },
            ]} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
          {bills.every((bill) => bill.status !== "posted") && <Button variant="outline" className="text-rose-600" disabled={busy} onClick={() => setConfirm({ kind: "delete_run", message: tr("حذف دورة الفوترة وكل مسوداتها؟ تعود القراءات والرسوم لإعادة الفوترة") })}><Trash2 className="me-2 h-4 w-4" />{tr("حذف الدورة")}</Button>}
          <span className="me-auto" />
          {open.length > 0 && <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={busy}
            onClick={() => setConfirm({ kind: "post", message: selected.length ? tr("اعتماد {0} فاتورة محددة كفواتير مبيعات؟", selected.length) : tr("اعتماد كل المسودات ({0}) كفواتير مبيعات؟", open.length) })}>
            {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Send className="me-2 h-4 w-4" />}{selected.length ? tr("اعتماد المحدد ({0})", selected.length) : tr("اعتماد الكل ({0})", open.length)}</Button>}
          <Button variant="outline" onClick={onClose}>{tr("إغلاق")}</Button>
        </div>
      </DialogContent>
      <ConfirmDialogYesNo useAppDialog visible={Boolean(confirm)} message={confirm?.message || ""} busy={busy}
        onConfirm={() => void act()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
    </Dialog>
  )
}

const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!))

/** طباعة فاتورة المواطن: البيانات، القراءات، أسطر الاحتساب، الرصيد، ورسم أعمدة لاستهلاك آخر 12 فترة. */
export async function printBill(billId: number) {
  const win = window.open("", "_blank", "width=820,height=1000")
  if (!win) return
  win.document.write(`<p style="font-family:sans-serif;padding:20px">${escapeHtml(tr("جارٍ التحميل..."))}</p>`)
  try {
    const { bill } = await munGet<{ bill: Row }>(`view=bill&id=${billId}`)
    const history: Row[] = bill.history || []
    const max = Math.max(1, ...history.map((row) => Number(row.consumption || 0)))
    const barWidth = 40
    const chart = history.length && bill.consumption != null ? `
      <svg viewBox="0 0 ${history.length * (barWidth + 10) + 10} 150" width="100%" height="150" style="direction:ltr">
        ${history.map((row, index) => {
          const value = Number(row.consumption || 0)
          const height = Math.round((value / max) * 100)
          const x = 10 + index * (barWidth + 10)
          const current = Number(row.period_key) === Number(bill.period_key)
          const key = String(row.period_key)
          return `<rect x="${x}" y="${115 - height}" width="${barWidth}" height="${height}" rx="4" fill="${current ? "#047857" : row.estimated ? "#fbbf24" : "#a7c4b5"}"/>
            <text x="${x + barWidth / 2}" y="${110 - height}" font-size="10" text-anchor="middle">${value}</text>
            <text x="${x + barWidth / 2}" y="132" font-size="10" text-anchor="middle">${key.slice(4)}/${key.slice(2, 4)}</text>`
        }).join("")}
      </svg>` : ""
    const lines = (bill.lines || []).map((line: Row) => `<tr><td>${escapeHtml(translateText(String(line.label)))}</td><td class="n">${Number(line.qty)}</td><td class="n">${Number(line.price)}</td><td class="n">${money(line.amount)}</td></tr>`).join("")
    const dir = appDir()
    win.document.open()
    win.document.write(`<!DOCTYPE html><html dir="${dir}"><head><meta charset="utf-8"><title>${escapeHtml(tr("فاتورة"))} ${escapeHtml(bill.subscription_code)}</title>
      <style>
        body{font-family:"IBM Plex Sans Arabic",Tahoma,sans-serif;margin:24px;color:#0f172a;font-size:13px}
        h1{font-size:20px;margin:0}.muted{color:#64748b}.head{display:flex;justify-content:space-between;border-bottom:3px solid #047857;padding-bottom:10px;margin-bottom:12px}
        .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px 16px;margin-bottom:12px}.grid div b{display:block;font-size:11px;color:#64748b;font-weight:600}
        table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border-bottom:1px solid #e2e8f0;padding:6px;text-align:start}th{background:#f1f5f9;font-size:12px}.n{text-align:end;direction:ltr}
        .total{display:flex;justify-content:space-between;font-size:18px;font-weight:800;background:#ecfdf5;border-radius:10px;padding:10px 14px;margin-top:8px}
        .box{border:1px solid #e2e8f0;border-radius:10px;padding:10px;margin-top:12px}@media print{button{display:none}}
      </style></head><body>
      <div class="head"><div><h1>${escapeHtml(tr("فاتورة {0}", bill.service_name))}</h1><div class="muted">${escapeHtml(tr("الفترة"))} ${String(bill.period_month).padStart(2, "0")}/${bill.period_year}${bill.vch_code ? ` · ${escapeHtml(tr("رقم الفاتورة"))} ${escapeHtml(bill.vch_code)}` : ""}</div></div>
        <div class="muted" style="text-align:end">${escapeHtml(tr("تاريخ الفاتورة"))}: ${bill.bill_date}<br>${escapeHtml(tr("تاريخ الاستحقاق"))}: <b>${bill.due_date}</b></div></div>
      <div class="grid">
        <div><b>${escapeHtml(tr("المواطن"))}</b>${escapeHtml(bill.citizen_name)}</div>
        <div><b>${escapeHtml(tr("رقم الاشتراك"))}</b>${escapeHtml(bill.subscription_code)}${bill.legacy_ref ? ` (${escapeHtml(bill.legacy_ref)})` : ""}</div>
        <div><b>${escapeHtml(tr("الفئة"))}</b>${escapeHtml(bill.category_name || "")}</div>
        <div><b>${escapeHtml(tr("العنوان"))}</b>${escapeHtml([bill.town, bill.neighbourhood, bill.premise_description].filter(Boolean).join(" — "))}</div>
        ${bill.meter_serial ? `<div><b>${escapeHtml(tr("العداد"))}</b>${escapeHtml(bill.meter_serial)}</div>` : ""}
        ${bill.tariff_name ? `<div><b>${escapeHtml(tr("التعرفة"))}</b>${escapeHtml(bill.tariff_name)}</div>` : ""}
      </div>
      ${bill.consumption != null ? `<table><tr><th>${escapeHtml(tr("القراءة السابقة"))}</th><th>${escapeHtml(tr("القراءة الحالية"))}</th><th>${escapeHtml(tr("الاستهلاك"))}${bill.unit ? ` (${escapeHtml(bill.unit)})` : ""}</th></tr>
        <tr><td class="n">${Number(bill.prev_reading ?? 0)}</td><td class="n">${Number(bill.current_reading ?? 0)}</td><td class="n"><b>${Number(bill.consumption)}</b>${bill.estimated ? ` ${escapeHtml(tr("(تقديري)"))}` : ""}</td></tr></table>` : ""}
      <table><tr><th>${escapeHtml(tr("البيان"))}</th><th class="n">${escapeHtml(tr("الكمية"))}</th><th class="n">${escapeHtml(tr("السعر"))}</th><th class="n">${escapeHtml(tr("المبلغ"))}</th></tr>${lines}</table>
      <div class="total"><span>${escapeHtml(tr("المطلوب لهذه الفاتورة"))}</span><span dir="ltr">${money(bill.amount)}</span></div>
      ${bill.balance != null ? `<div class="box">${escapeHtml(tr("الرصيد الكلي المستحق على الاشتراك"))}: <b dir="ltr">${money(bill.balance)}</b></div>` : ""}
      ${chart ? `<div class="box"><b>${escapeHtml(tr("الاستهلاك في آخر الفترات"))}</b>${chart}</div>` : ""}
      <p style="text-align:center;margin-top:16px"><button onclick="window.print()">${escapeHtml(tr("طباعة"))}</button></p>
      </body></html>`)
    win.document.close()
  } catch (cause) {
    win.document.body.innerHTML = `<p style="font-family:sans-serif;color:#b91c1c;padding:20px">${escapeHtml(errorText(cause, tr("تعذر تحميل الفاتورة")))}</p>`
  }
}
