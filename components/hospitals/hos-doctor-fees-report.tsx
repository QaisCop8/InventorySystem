"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { HandCoins, Loader2, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { errorText, hosGet, HosTabs, INPUT_CLASS, type Row, SELECT_CLASS, todayIso, useHosSetup } from "@/components/hospitals/hos-shared"

// تقرير أجور الأطباء (lib/hospital-doctor-fees.ts doctorFeesReport): تفصيلي لكل بند بقيده، أو إجمالي لكل طبيب. القيود الملغاة لا تظهر.
const n = (key: string, label: string, width = 100, decimals = 2, total = true): ReportGridColumn => ({ key, label: tr(label), width, type: "number", decimals, total })
const t = (key: string, label: string, width: number | string = 140): ReportGridColumn => ({ key, label: tr(label), width })

const COLUMNS: Record<"detail" | "total", ReportGridColumn[]> = {
  detail: [
    t("day", "التاريخ", 100), t("doctor_name", "الطبيب", 150), t("journal_code", "رقم القيد", 120), t("patient_name", "المريض", 160), t("mrn", "رقم الملف", 90),
    t("visit_no", "رقم التسجيل", 100), { key: "source", label: tr("النوع"), width: 80, value: (r: Row) => tr(r.source) }, t("description", "البند", "*"),
    n("base", "قيمة البند", 110), n("percent", "النسبة %", 80, 2, false), n("fixed_amount", "مبلغ ثابت", 100), n("fee", "أجر الطبيب", 120),
  ],
  total: [
    t("doctor_name", "الطبيب", "*"), t("account_code", "رمز الحساب", 110), t("account_name", "الحساب", 180), n("visits", "التسجيلات", 90, 0), n("consultations", "كشفيات", 90, 0),
    n("lines", "البنود", 80, 0), n("base", "قيمة البنود", 120), n("consultation_fees", "أجور الكشفيات", 130), n("service_fees", "أجور الخدمات", 130), n("lab_fees", "أجور المختبر", 120), n("radiology_fees", "أجور الأشعة", 120), n("fee", "إجمالي الأجور", 130),
  ],
}

export function HosDoctorFeesReport() {
  const { setup } = useHosSetup()
  const [mode, setMode] = useState<"detail" | "total">("total")
  const [doctor, setDoctor] = useState("")
  const [range, setRange] = useState(() => ({ from: `${todayIso().slice(0, 8)}01`, to: todayIso() }))
  const [rows, setRows] = useState<Row[]>([])
  const [ran, setRan] = useState<{ mode: "detail" | "total"; from: string; to: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const run = useCallback(async (nextMode = mode) => {
    setError("")
    if (range.from > range.to) { setError(tr("تاريخ البداية بعد تاريخ النهاية")); return }
    setLoading(true)
    try {
      const res = await hosGet<{ rows: Row[] }>(`view=doctor-fees-report&mode=${nextMode}&from=${range.from}&to=${range.to}${doctor ? `&doctor_id=${doctor}` : ""}`)
      setRows(res.rows); setRan({ mode: nextMode, ...range })
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل التقرير"))) } finally { setLoading(false) }
  }, [mode, range, doctor])
  useEffect(() => { void run() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = ran?.mode || mode
  const title = shown === "total" ? tr("أجور الأطباء — إجمالي") : tr("أجور الأطباء — تفصيلي")
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="report-filters flex flex-wrap items-end gap-3 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <div className="flex items-center gap-2 self-center"><HandCoins className="h-5 w-5 text-teal-600" /><b>{tr("تقرير أجور الأطباء")}</b></div>
        <div className="self-center"><HosTabs value={mode} onChange={(k) => { setMode(k); void run(k) }} tabs={[{ key: "total", label: tr("إجمالي لكل طبيب") }, { key: "detail", label: tr("تفصيلي") }]} /></div>
        <label className="grid gap-1 text-xs text-slate-600">{tr("الطبيب")}
          <select className={cn(SELECT_CLASS, "w-52")} value={doctor} onChange={(e) => setDoctor(e.target.value)}>
            <option value="">{tr("كل الأطباء")}</option>{setup.doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-slate-600">{tr("من تاريخ")}<input type="date" dir="ltr" className={cn(INPUT_CLASS, "w-36")} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label className="grid gap-1 text-xs text-slate-600">{tr("إلى تاريخ")}<input type="date" dir="ltr" className={cn(INPUT_CLASS, "w-36")} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        <Button data-report-apply onClick={() => void run()} disabled={loading} className="bg-teal-600 hover:bg-teal-700">
          {loading ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : <Search className="me-1.5 h-4 w-4" />}{tr("عرض التقرير")}
        </Button>
        {ran && <span className="self-center text-xs text-slate-500">{title} · {ran.from} → {ran.to}</span>}
      </div>
      <FormErrorMessages error={error} />
      <ReportGrid key={shown} rows={rows} columns={COLUMNS[shown]} height="calc(100dvh - 11rem)" exportFileName={`${title} ${ran?.from || ""}_${ran?.to || ""}`}
        totalLabel={tr("المجموع")} showSerial emptyText={tr("لا أجور في هذه الفترة")} />
    </div>
  )
}
