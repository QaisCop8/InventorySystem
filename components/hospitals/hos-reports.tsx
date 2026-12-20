"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { BarChart3, Loader2, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { errorText, hosGet, INPUT_CLASS, type Row, SELECT_CLASS, todayIso } from "@/components/hospitals/hos-shared"

// تقارير المستشفى (lib/hospital-reports.ts): تقرير واحد لكل نوع ولفترة، بجدول ReportGrid (تصدير، مجاميع، قائمة يمين).
const n = (key: string, label: string, width = 100, decimals = 2, total = true): ReportGridColumn => ({ key, label: tr(label), width, type: "number", decimals, total })
const i = (key: string, label: string, width = 90, total = true) => n(key, label, width, 0, total)
const t = (key: string, label: string, width: number | string = 160): ReportGridColumn => ({ key, label: tr(label), width })
const METHOD: Record<string, string> = { cash: "نقداً", card: "بطاقة", transfer: "تحويل", cheque: "شيك" }

const REPORTS: { key: string; label: string; columns: ReportGridColumn[] }[] = [
  { key: "revenue-by-type", label: "الإيراد حسب نوع الخدمة", columns: [t("source", "النوع", "*"), i("lines", "عدد البنود"), n("quantity", "الكمية"), n("total", "المبلغ قبل خصم الفاتورة", 160)] },
  { key: "revenue-by-day", label: "الإيراد اليومي", columns: [t("day", "اليوم", 110), i("invoices", "الفواتير"), n("gross", "الإجمالي", 120), n("discount", "الخصم"), n("net", "الصافي", 120), n("insurance_share", "حصة التأمين", 120), n("patient_share", "حصة المرضى", 120)] },
  { key: "revenue-by-department", label: "الإيراد حسب القسم", columns: [t("department", "القسم", "*"), i("invoices", "الفواتير"), n("total", "المبلغ قبل خصم الفاتورة", 160)] },
  { key: "doctor-activity", label: "نشاط الأطباء", columns: [t("doctor_name", "الطبيب", "*"), t("specialty_name", "التخصص", 140), i("new_visits", "كشف جديد"), i("followups", "مراجعة"), i("emergency", "طوارئ"), i("admissions", "إدخالات"), i("surgeries", "عمليات"), n("revenue", "إيراد زياراته (قبل الخصم)", 160)] },
  { key: "census", label: "حركة التنويم حسب الجناح", columns: [t("ward_name", "الجناح", "*"), i("admissions", "الإدخالات"), i("discharged", "الخروج"), i("deaths", "الوفيات"), i("against_advice", "خروج على المسؤولية"), n("avg_stay_days", "متوسط الإقامة (يوم)", 130, 1, false)] },
  { key: "cashier", label: "المقبوضات حسب المستخدم", columns: [t("user_name", "المستخدم", "*"), { key: "method", label: tr("الطريقة"), width: 100, value: (r: Row) => tr(METHOD[r.method] || r.method) }, i("receipts", "السندات"), n("amount", "المبلغ", 130)] },
  { key: "insurance", label: "مطالبات التأمين", columns: [t("insurer_name", "شركة التأمين", "*"), i("invoices", "الفواتير"), n("net", "الصافي", 120), n("insurance_share", "حصة الشركة", 120), n("patient_share", "حصة المرضى", 120), n("avg_coverage", "متوسط التغطية %", 120, 1, false)] },
  { key: "lab-tests", label: "فحوص المختبر", columns: [t("code", "الرمز", 80), t("name", "الفحص", "*"), i("tests", "العدد"), i("abnormal", "غير طبيعي"), i("avg_turnaround_min", "متوسط زمن النتيجة (دقيقة)", 150, false), n("amount", "المبلغ", 120)] },
  { key: "radiology", label: "صور الأشعة", columns: [t("code", "الرمز", 80), t("name", "الصورة", "*"), t("modality", "الجهاز", 90), i("exams", "العدد"), i("reported", "بتقرير"), i("avg_turnaround_min", "متوسط زمن التقرير (دقيقة)", 150, false), n("amount", "المبلغ", 120)] },
  { key: "drug-consumption", label: "استهلاك الأدوية", columns: [t("item_name", "الصنف", "*"), n("quantity", "الكمية"), i("patients", "المرضى"), n("amount", "المبلغ", 130)] },
  { key: "diagnoses", label: "التشخيصات الأكثر", columns: [t("code", "الرمز", 90), t("name", "التشخيص", "*"), i("cases", "الحالات"), i("primary_cases", "تشخيص رئيسي"), i("patients", "المرضى")] },
  { key: "emergency", label: "الطوارئ حسب مستوى الفرز", columns: [{ key: "esi", label: tr("مستوى الفرز"), width: 110, value: (r: Row) => `ESI ${r.esi}` }, i("visits", "الزيارات"), n("avg_wait_min", "متوسط الانتظار (دقيقة)", 150, 1, false), i("over_target", "تجاوز الهدف"), i("overrides", "تعديل المستوى"), i("admitted", "أُدخلوا")] },
]

export function HosReports() {
  const [report, setReport] = useState(REPORTS[0].key)
  const [range, setRange] = useState(() => ({ from: `${todayIso().slice(0, 8)}01`, to: todayIso() }))
  const [rows, setRows] = useState<Row[]>([])
  const [ran, setRan] = useState<{ key: string; from: string; to: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const def = REPORTS.find((r) => r.key === (ran?.key || report))!

  const run = useCallback(async () => {
    setError("")
    if (range.from > range.to) { setError(tr("تاريخ البداية بعد تاريخ النهاية")); return }
    setLoading(true)
    try {
      const res = await hosGet<{ rows: Row[] }>(`view=report&report=${report}&from=${range.from}&to=${range.to}`)
      setRows(res.rows); setRan({ key: report, ...range })
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل التقرير"))) } finally { setLoading(false) }
  }, [report, range])
  useEffect(() => { void run() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="report-filters flex flex-wrap items-end gap-3 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <div className="flex items-center gap-2 self-center"><BarChart3 className="h-5 w-5 text-teal-600" /><b>{tr("تقارير المستشفى")}</b></div>
        <label className="grid gap-1 text-xs text-slate-600">{tr("التقرير")}
          <select className={cn(SELECT_CLASS, `w-60`)} value={report} onChange={(e) => setReport(e.target.value)}>{REPORTS.map((r) => <option key={r.key} value={r.key}>{tr(r.label)}</option>)}</select>
        </label>
        <label className="grid gap-1 text-xs text-slate-600">{tr("من تاريخ")}<input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-36`)} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label className="grid gap-1 text-xs text-slate-600">{tr("إلى تاريخ")}<input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-36`)} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        <Button data-report-apply onClick={() => void run()} disabled={loading} className="bg-teal-600 hover:bg-teal-700">
          {loading ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : <Search className="me-1.5 h-4 w-4" />}{tr("عرض التقرير")}
        </Button>
        {ran && <span className="self-center text-xs text-slate-500">{tr(def.label)} · {ran.from} → {ran.to}</span>}
      </div>
      <FormErrorMessages error={error} />
      <ReportGrid key={def.key} rows={rows} columns={def.columns} height="calc(100dvh - 11rem)" exportFileName={`${tr(def.label)} ${ran?.from || ""}_${ran?.to || ""}`}
        totalLabel={tr("المجموع")} showSerial emptyText={tr("لا بيانات في هذه الفترة")} />
    </div>
  )
}
