"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Receipt, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { printHospitalReceipt } from "@/components/hospitals/hos-registration"
import { errorText, fmtDateTime, hosGet, hosPost, HosTabs, INPUT_CLASS, Notice, type Row, SELECT_CLASS, todayIso } from "@/components/hospitals/hos-shared"

// فواتير ومقبوضات المستشفى: كل فاتورة مستشفى مع فاتورتي المبيعات في نون (المريض/التأمين)، وإلغاؤها؛ وسندات القبض مع إعادة الطباعة.
export default function HosBilling() {
  const [tab, setTab] = useState<"invoices" | "payments">("invoices")
  const [from, setFrom] = useState(todayIso())
  const [to, setTo] = useState(todayIso())
  const [status, setStatus] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [cancel, setCancel] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      const res = await hosGet<{ rows: Row[] }>(tab === "invoices" ? `view=invoices&from=${from}&to=${to}&status=${status}` : `view=payments&from=${from}&to=${to}`)
      setRows(res.rows); setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [tab, from, to, status])
  useEffect(() => { void load() }, [load])
  const doCancel = async () => {
    const row = cancel; setCancel(null)
    if (!row) return
    setBusy(true)
    try { await hosPost({ action: "invoice_cancel", id: row.id }); setNotice(tr("أُلغيت الفاتورة وفواتير المبيعات المرتبطة بها")); await load() }
    catch (cause) { setError(errorText(cause, tr("تعذر الإلغاء"))) } finally { setBusy(false) }
  }
  return (
    <div dir={appDir()} className="space-y-3 p-3 md:p-5">
      <VoucherListHero title={tr("فواتير ومقبوضات المستشفى")} icon={Receipt} category={tr("المستشفيات")} subtitle={tr("فاتورة المستشفى تُرحَّل كفاتورة مبيعات لحصة المريض وأخرى لحصة التأمين، والقبض سند قبض")} />
      <HosTabs value={tab} onChange={setTab} tabs={[{ key: "invoices", label: tr("الفواتير") }, { key: "payments", label: tr("المقبوضات") }]} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs font-bold">{tr("من")}<input type="date" className={cn(INPUT_CLASS, `w-40`)} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="grid gap-1 text-xs font-bold">{tr("إلى")}<input type="date" className={cn(INPUT_CLASS, `w-40`)} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {tab === "invoices" && <label className="grid gap-1 text-xs font-bold">{tr("الحالة")}<select className={cn(SELECT_CLASS, `w-36`)} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{tr("الكل")}</option><option value="posted">{tr("مرحّلة")}</option><option value="cancelled">{tr("ملغاة")}</option></select></label>}
        <Button variant="outline" data-report-apply onClick={() => void load()}><RefreshCw className="me-1.5 h-4 w-4" />{tr("عرض")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />
      {tab === "invoices" ? (
        <>
          <ReportGrid rows={rows} exportFileName={tr("فواتير المستشفى")} onRowDoubleClick={(r) => { if (r.status === "posted") setCancel(r) }}
            rowClassName={(r) => (r.status === "cancelled" ? "text-slate-400 line-through" : undefined)}
            columns={[
              { key: "id", label: tr("الرقم"), width: 70 }, { key: "created_at", label: tr("التاريخ"), width: 130, value: (r) => fmtDateTime(r.created_at) },
              { key: "patient_name", label: tr("المريض"), width: "*", minWidth: 160 }, { key: "visit_no", label: tr("التسجيل"), width: 100 },
              { key: "gross", label: tr("الإجمالي"), width: 95, type: "number", total: true }, { key: "discount", label: tr("الخصم"), width: 85, type: "number", total: true },
              { key: "insurer_name", label: tr("التأمين"), width: 120 }, { key: "insurance_share", label: tr("حصة التأمين"), width: 100, type: "number", total: true },
              { key: "patient_share", label: tr("حصة المريض"), width: 100, type: "number", total: true }, { key: "paid", label: tr("المقبوض"), width: 95, type: "number", total: true },
              { key: "patient_vch_code", label: tr("فاتورة المريض"), width: 120 }, { key: "insurer_vch_code", label: tr("فاتورة التأمين"), width: 120 },
              { key: "status", label: tr("الحالة"), width: 80, value: (r) => (r.status === "cancelled" ? tr("ملغاة") : tr("مرحّلة")) }, { key: "user_name", label: tr("المستخدم"), width: 120 },
            ]} />
          <p className="text-xs text-slate-500">{tr("نقرتان على فاتورة مرحّلة لإلغائها")}</p>
        </>
      ) : (
        <>
          <ReportGrid rows={rows} exportFileName={tr("مقبوضات المستشفى")} onRowDoubleClick={(r) => void printHospitalReceipt(r.id)}
            rowClassName={(r) => (Number(r.receipt_status) === 3 ? "text-slate-400 line-through" : undefined)}
            columns={[
              { key: "receipt_code", label: tr("رقم السند"), width: 120 }, { key: "created_at", label: tr("التاريخ"), width: 130, value: (r) => fmtDateTime(r.created_at) },
              { key: "patient_name", label: tr("المريض"), width: "*", minWidth: 160 }, { key: "mrn", label: tr("الملف"), width: 90 }, { key: "visit_no", label: tr("التسجيل"), width: 100 },
              { key: "amount", label: tr("المبلغ"), width: 100, type: "number", total: true }, { key: "user_name", label: tr("المستخدم"), width: 130 },
              { key: "receipt_status", label: tr("الحالة"), width: 80, value: (r) => (Number(r.receipt_status) === 3 ? tr("ملغى") : tr("فعّال")) },
            ]} />
          <p className="text-xs text-slate-500">{tr("نقرتان على السند لإعادة طباعته. إلغاء سند القبض من شاشة سندات القبض.")}</p>
        </>
      )}
      <ConfirmDialogYesNo useAppDialog visible={Boolean(cancel)} busy={busy} message={tr("إلغاء فاتورة المستشفى رقم {0} وفواتير المبيعات المرتبطة بها؟ تعود البنود غير مفوترة.", String(cancel?.id ?? ""))}
        onConfirm={() => void doCancel()} onCancel={() => setCancel(null)} onDismiss={() => setCancel(null)} />
    </div>
  )
}
