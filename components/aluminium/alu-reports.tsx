"use client"
import { tr } from "@/lib/i18n"

import { useCallback, useEffect, useState } from "react"
import { BarChart3, Loader2, Printer, RefreshCw } from "lucide-react"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ALU_PROJECT_STATUSES } from "@/lib/aluminium-shared"

// تقارير الألمنيوم (app/api/aluminium/reports?view=): ربحية المشاريع، التحصيل وأعمار الدفعات، أوامر التصنيع، هدر القص
// والفضلات، المتبقي للتركيب، وبلاغات الصيانة. كل جدول ReportGrid (ترتيب/تجميع/تصدير بالزر الأيمن).

type View = "projects" | "collections" | "production" | "cutting" | "installations" | "service"
const VIEWS: { key: View; label: string; dated: boolean }[] = [
  { key: "projects", label: "ربحية المشاريع", dated: true },
  { key: "collections", label: "التحصيل وأعمار الدفعات", dated: false },
  { key: "production", label: "أوامر التصنيع", dated: true },
  { key: "cutting", label: "هدر القص والفضلات", dated: true },
  { key: "installations", label: "المتبقي للتركيب", dated: false },
  { key: "service", label: "بلاغات الصيانة", dated: true },
]
const PROJECT_STATUS = Object.fromEntries(ALU_PROJECT_STATUSES.map((row) => [row.value, row.label]))
const WO_STATUS: Record<string, string> = { planned: "مخطط", in_progress: "قيد التصنيع", completed: "منتهي", cancelled: "ملغى" }
const BUCKET: Record<string, string> = { paid: "مسددة", not_due: "غير مستحقة", "0_30": "حتى 30 يوماً", "31_60": "31–60 يوماً", "61_90": "61–90 يوماً", "90_plus": "أكثر من 90 يوماً" }
const KIND: Record<string, string> = { advance: "دفعة مقدمة", progress: "دفعة مرحلية", delivery: "عند التوريد", installation: "عند التركيب", retention: "محتجز ضمان", other: "أخرى" }
const TYPES: Record<string, string> = { leak: "تسريب مياه/هواء", glass: "زجاج مكسور/مشروخ", hardware: "إكسسوارات/مفصلات/أقفال", adjustment: "ضبط/تعديل", seal: "مطاط/عزل", other: "أخرى" }
const pctText = (value: unknown) => (value == null ? "—" : `${Number(value).toFixed(1)}%`)

const COLUMNS: Record<View, ReportGridColumn[]> = {
  projects: [
    { key: "code", label: "المشروع", width: 110 }, { key: "name", label: "الاسم", minWidth: 160 }, { key: "customer_name", label: "العميل", minWidth: 140 },
    { key: "status", label: "المرحلة", value: (row) => tr(PROJECT_STATUS[row.status] || row.status) },
    { key: "contract_value", label: "قيمة العقد", type: "number", total: true }, { key: "invoiced", label: "المفوتر", type: "number", total: true },
    { key: "received", label: "المقبوض", type: "number", total: true }, { key: "balance", label: "المتبقي من العقد", type: "number", total: true },
    { key: "estimated_cost", label: "التكلفة التقديرية", type: "number", total: true }, { key: "production_cost", label: "تكلفة الإنتاج", type: "number", total: true },
    { key: "expense_cost", label: "مصاريف مباشرة", type: "number", total: true }, { key: "actual_cost", label: "التكلفة الفعلية", type: "number", total: true },
    { key: "estimated_margin_pct", label: "هامش تقديري", value: (row) => pctText(row.estimated_margin_pct) }, { key: "actual_margin_pct", label: "هامش فعلي", value: (row) => pctText(row.actual_margin_pct) },
    { key: "cost_variance_pct", label: "انحراف التكلفة", value: (row) => pctText(row.cost_variance_pct) },
  ],
  collections: [
    { key: "project_code", label: "المشروع", width: 110 }, { key: "customer_name", label: "العميل", minWidth: 140 }, { key: "contract_no", label: "العقد", width: 120 },
    { key: "title", label: "الدفعة", minWidth: 150 }, { key: "kind", label: "النوع", value: (row) => tr(KIND[row.kind] || row.kind) }, { key: "due_date", label: "الاستحقاق", width: 100 },
    { key: "amount", label: "المبلغ", type: "number", total: true }, { key: "paid", label: "المسدد", type: "number", total: true }, { key: "remaining", label: "المتبقي", type: "number", total: true },
    { key: "days_overdue", label: "أيام التأخير", type: "number", decimals: 0 }, { key: "bucket", label: "الفئة", value: (row) => tr(BUCKET[row.bucket] || row.bucket) },
  ],
  production: [
    { key: "wo_no", label: "أمر التصنيع", width: 120 }, { key: "project_code", label: "المشروع", width: 110 }, { key: "project_name", label: "الاسم", minWidth: 140 },
    { key: "status", label: "الحالة", value: (row) => tr(WO_STATUS[row.status] || row.status) }, { key: "start_date", label: "البدء", width: 100 }, { key: "due_date", label: "التسليم", width: 100 },
    { key: "quantity", label: "الكمية", type: "number", total: true, decimals: 2 }, { key: "received", label: "المستلم", type: "number", total: true, decimals: 2 },
    { key: "progress_pct", label: "نسبة الإنجاز", value: (row) => pctText(row.progress_pct) }, { key: "rejected", label: "المرفوض", type: "number", total: true, decimals: 2 },
    { key: "reject_pct", label: "نسبة الرفض", value: (row) => pctText(row.reject_pct) }, { key: "late_days", label: "أيام التأخير", type: "number", decimals: 0 },
  ],
  cutting: [
    { key: "product_code", label: "رمز القطاع", width: 110 }, { key: "product_name", label: "القطاع", minWidth: 160 },
    { key: "new_bars", label: "بارات جديدة", type: "number", total: true, decimals: 0 }, { key: "offcuts_used", label: "فضلات مستعملة", type: "number", total: true, decimals: 0 },
    { key: "stock_m", label: "الطول المستهلك (م)", type: "number", total: true }, { key: "used_m", label: "قطع فعلية (م)", type: "number", total: true },
    { key: "waste_m", label: "هدر (م)", type: "number", total: true }, { key: "offcut_m", label: "فضلات ناتجة (م)", type: "number", total: true },
    { key: "waste_pct", label: "نسبة الهدر", value: (row) => pctText(row.waste_pct) }, { key: "yield_pct", label: "نسبة الاستغلال", value: (row) => pctText(row.yield_pct) },
    { key: "waste_kg", label: "هدر (كغ)", type: "number", total: true }, { key: "stock_pieces", label: "فضلات متاحة (قطعة)", type: "number", total: true, decimals: 0 },
    { key: "stock_length_m", label: "فضلات متاحة (م)", type: "number", total: true },
  ],
  installations: [
    { key: "code", label: "المشروع", width: 110 }, { key: "name", label: "الاسم", minWidth: 150 }, { key: "customer_name", label: "العميل", minWidth: 140 },
    { key: "status", label: "المرحلة", value: (row) => tr(PROJECT_STATUS[row.status] || row.status) },
    { key: "ordered", label: "كمية الأوامر", type: "number", total: true, decimals: 2 }, { key: "received", label: "المستلم", type: "number", total: true, decimals: 2 },
    { key: "installed", label: "المركّب", type: "number", total: true, decimals: 2 }, { key: "scheduled", label: "مجدول", type: "number", total: true, decimals: 2 },
    { key: "awaiting", label: "بانتظار الجدولة", type: "number", total: true, decimals: 2 }, { key: "installed_pct", label: "نسبة التركيب", value: (row) => pctText(row.installed_pct) },
    { key: "last_done", label: "آخر تركيب", width: 100 }, { key: "next_visit", label: "الزيارة القادمة", width: 100 },
  ],
  service: [
    { key: "issue_type", label: "نوع المشكلة", minWidth: 160, value: (row) => tr(TYPES[row.issue_type] || row.issue_type) },
    { key: "tickets", label: "البلاغات", type: "number", total: true, decimals: 0 }, { key: "open", label: "مفتوحة", type: "number", total: true, decimals: 0 },
    { key: "under_warranty", label: "ضمن الضمان", type: "number", total: true, decimals: 0 }, { key: "warranty_pct", label: "نسبة الضمان", value: (row) => pctText(row.warranty_pct) },
    { key: "chargeable", label: "برسوم", type: "number", total: true, decimals: 0 }, { key: "charges", label: "الرسوم", type: "number", total: true },
    { key: "avg_days", label: "متوسط أيام الحل", type: "number", decimals: 1 },
  ],
}

export default function AluReports() {
  const [view, setView] = useState<View>("projects")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const current = VIEWS.find((row) => row.key === view)!

  const load = useCallback(async (target: View = view) => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ view: target })
      if (from) query.set("from", from)
      if (to) query.set("to", to)
      const response = await fetch(`/api/aluminium/reports?${query}`, { cache: "no-store" })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل التقرير"))
      setRows(body.rows || [])
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر تحميل التقرير")); setRows([]) } finally { setLoading(false) }
  }, [view, from, to])
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ReportPage loading={loading}>
      <ReportHeader icon={BarChart3} category={tr("الألمنيوم")} title={tr("تقارير الألمنيوم")} description={tr(current.label)}
        actions={<Button className="bg-white text-emerald-800 hover:bg-emerald-50" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!rows.length}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>} />
      <div className="flex shrink-0 flex-wrap items-end gap-3 rounded-2xl border bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-950">
        <div className="space-y-1.5"><Label>{tr("التقرير")}</Label>
          <select className="h-10 rounded-xl border bg-background px-2 text-sm" value={view} onChange={(event) => { const next = event.target.value as View; setView(next); setRows([]); void load(next) }}>
            {VIEWS.map((row) => <option key={row.key} value={row.key}>{tr(row.label)}</option>)}</select></div>
        {current.dated && <>
          <div className="space-y-1.5"><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" value={from} onChange={(event) => setFrom(event.target.value)} className="w-44 max-w-full rounded-xl" /></div>
          <div className="space-y-1.5"><Label>{tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" value={to} onChange={(event) => setTo(event.target.value)} className="w-44 max-w-full rounded-xl" /></div>
        </>}
        <Button data-report-apply onClick={() => void load()} disabled={loading} className="rounded-xl bg-gradient-to-l from-teal-600 to-emerald-600">
          {loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <RefreshCw className="me-2 h-4 w-4" />}{tr("عرض")}
        </Button>
        {current.dated && <p className="text-xs text-muted-foreground">{tr(view === "projects" ? "الفترة على تاريخ إنشاء المشروع" : view === "production" ? "الفترة على تاريخ إنشاء الأمر" : view === "cutting" ? "الفترة على تاريخ تنفيذ القص" : "الفترة على تاريخ البلاغ")}</p>}
      </div>
      {error && <p className="shrink-0 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      <ReportGrid key={view} rows={rows} columns={COLUMNS[view].map((column) => ({ ...column, label: tr(column.label) }))} exportFileName={tr(current.label)} totalLabel={tr("الإجمالي")} showSerial emptyText={tr("لا توجد بيانات")} />
    </ReportPage>
  )
}
