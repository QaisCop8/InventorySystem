"use client"
import { tr } from "@/lib/i18n"
import { amountNumberFormat } from "@/lib/decimals"

import { useCallback, useEffect, useState } from "react"
import { Bar, BarChart, CartesianGrid, Line, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { AlertTriangle, ClipboardList, Factory, FolderKanban, Hammer, Loader2, Printer, RefreshCw, Scissors, TrendingUp, Wallet, Wrench } from "lucide-react"
import { ReportPage, ReportHeader } from "@/components/reports/report-page"
import { VizCard, VizEmpty, VizKpi, VizRankBars, VizTooltip } from "@/components/reports/statistical-dashboards"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { Button } from "@/components/ui/button"
import { ALU_PROJECT_STATUSES } from "@/lib/aluminium-shared"

// لوحة الألمنيوم (app/api/aluminium/reports?dashboard=1): خط المبيعات، الإنتاج والتأخير، التركيب والصيانة، التحصيل وأعمار
// الدفعات المتأخرة، والهدر. كل بطاقة تفتح شاشتها. الألوان من رموز .viz-root كباقي اللوحات الاحصائية.

type Data = {
  kpis: Record<string, number | null>
  statuses: { status: string; count: number }[]
  months: { month: string; won_value: number; produced: number; collected: number }[]
  aging: { bucket: string; amount: number }[]
}
const money = amountNumberFormat("en-US")
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })
const S1 = "var(--viz-series-1)", S2 = "var(--viz-series-2)"
const AXIS = { stroke: "var(--viz-axis)", fontSize: 11, tickLine: false } as const
const AGING: Record<string, string> = { "0_30": "حتى 30 يوماً", "31_60": "31–60 يوماً", "61_90": "61–90 يوماً", "90_plus": "أكثر من 90 يوماً" }
const openSection = (section: string) => window.dispatchEvent(new CustomEvent("OPEN_SECTION", { detail: { section } }))
const n = (value: unknown) => Number(value || 0)

export default function AluDashboard() {
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch("/api/aluminium/reports?dashboard=1", { cache: "no-store" })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل لوحة الألمنيوم"))
      setData(body)
    } catch (reason) { setError(reason instanceof Error ? reason.message : tr("تعذر تحميل لوحة الألمنيوم")) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const k = data?.kpis
  const statuses = ALU_PROJECT_STATUSES.map((status) => ({ name: tr(status.label), value: data?.statuses.find((row) => row.status === status.value)?.count || 0 })).filter((row) => row.value > 0)

  return (
    <ReportPage loading={loading}>
      <ReportHeader icon={TrendingUp} category={tr("الألمنيوم")} title={tr("لوحة الألمنيوم")}
        description={tr("من العرض إلى الضمان: خط المبيعات، الورشة، التركيب، الصيانة، والتحصيل")}
        actions={<div className="flex gap-2">
          <Button className="bg-white text-emerald-800 hover:bg-emerald-50" data-report-apply onClick={() => void load()} disabled={loading}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <RefreshCw className="me-2 h-4 w-4" />}{tr("تحديث")}</Button>
          <Button className="bg-white text-emerald-800 hover:bg-emerald-50" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!data}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button></div>} />
      {error && <p className="shrink-0 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      <div className={`viz-root flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-6 transition-opacity ${loading && data ? "pointer-events-none opacity-60" : ""}`}>
        {!data || !k ? (!error && <div className="grid h-64 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-teal-600" /></div>) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <button type="button" className="text-start" onClick={() => openSection("alu-projects")}><VizKpi label="مشاريع نشطة" value={String(n(k.active_projects))} icon={FolderKanban} hint={tr("غير منجزة ولا ملغاة")} /></button>
              <button type="button" className="text-start" onClick={() => openSection("alu-quotes")}><VizKpi label="عروض مفتوحة" value={money.format(n(k.pipeline_value))} icon={ClipboardList} hint={`${n(k.open_quotes)} ${tr("عرض")} · ${tr("نسبة الفوز 90 يوماً")} ${k.win_rate_90 == null ? "—" : `${k.win_rate_90}%`}`} /></button>
              <button type="button" className="text-start" onClick={() => openSection("alu-production")}><VizKpi label="أوامر تصنيع نشطة" value={String(n(k.active_work_orders))} icon={Factory} tone={n(k.late_work_orders) > 0 ? "bad" : undefined} hint={n(k.late_work_orders) > 0 ? `${n(k.late_work_orders)} ${tr("متأخرة عن موعد التسليم")}` : tr("لا يوجد تأخير")} /></button>
              <button type="button" className="text-start" onClick={() => openSection("alu-contracts")}><VizKpi label="دفعات متأخرة" value={money.format(n(k.overdue_amount))} icon={Wallet} tone={n(k.overdue_amount) > 0 ? "bad" : "good"} hint={`${n(k.overdue_count)} ${tr("دفعة")}`} /></button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <button type="button" className="text-start" onClick={() => openSection("alu-installations")}><VizKpi label="زيارات تركيب مفتوحة" value={String(n(k.open_installations))} icon={Hammer} hint={tr("مجدولة أو جارية")} /></button>
              <button type="button" className="text-start" onClick={() => openSection("alu-service")}><VizKpi label="بلاغات صيانة مفتوحة" value={String(n(k.open_tickets))} icon={Wrench} tone={n(k.urgent_tickets) > 0 ? "bad" : undefined} hint={`${n(k.urgent_tickets)} ${tr("عاجل")}`} /></button>
              <button type="button" className="text-start" onClick={() => openSection("alu-cutting")}><VizKpi label="هدر القص (90 يوماً)" value={k.waste_pct_90 == null ? "—" : `${k.waste_pct_90}%`} icon={Scissors} hint={tr("عرض المنشار + بواقي أقصر من الحد")} /></button>
              <button type="button" className="text-start" onClick={() => openSection("alu-cutting")}><VizKpi label="مخزون الفضلات" value={`${n(k.offcut_m)} ${tr("م")}`} icon={AlertTriangle} hint={`${n(k.offcut_pieces)} ${tr("قطعة متاحة")}`} /></button>
            </div>
            <VizCard title="آخر 12 شهراً" subtitle="قيمة العروض المعتمدة والمحصّل من المشاريع (أعمدة) والكمية المستلمة من الورشة (خط)" legend={[{ label: "عروض معتمدة", color: S1 }, { label: "المحصّل", color: S2 }]}>
              {data.months.some((row) => row.won_value || row.collected || row.produced) ? (
                <div style={{ height: 280 }} dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={data.months} barGap={2}>
                      <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
                      <XAxis dataKey="month" {...AXIS} axisLine={false} />
                      <YAxis yAxisId="v" {...AXIS} axisLine={false} width={56} tickFormatter={(value) => compact.format(Number(value))} />
                      <YAxis yAxisId="q" orientation="right" {...AXIS} axisLine={false} width={40} tickFormatter={(value) => compact.format(Number(value))} />
                      <Tooltip cursor={{ fill: "var(--viz-hover)" }} content={<VizTooltip />} />
                      <Bar yAxisId="v" dataKey="won_value" name={tr("عروض معتمدة")} fill={S1} radius={[4, 4, 0, 0]} maxBarSize={22} />
                      <Bar yAxisId="v" dataKey="collected" name={tr("المحصّل")} fill={S2} radius={[4, 4, 0, 0]} maxBarSize={22} />
                      <Line yAxisId="q" dataKey="produced" name={tr("المستلم من الورشة")} stroke="var(--viz-axis)" strokeWidth={2} dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              ) : <VizEmpty />}
            </VizCard>
            <div className="grid gap-4 xl:grid-cols-2">
              <VizCard title="المشاريع حسب المرحلة">
                {statuses.length ? <VizRankBars rows={statuses} dataKey="value" name="المشاريع" color={S1} height={Math.max(160, statuses.length * 40)} /> : <VizEmpty />}
              </VizCard>
              <VizCard title="أعمار الدفعات المتأخرة" subtitle="المتبقي من دفعات العقود الموقعة بعد تاريخ الاستحقاق">
                {data.aging.some((row) => row.amount > 0) ? (
                  <div style={{ height: 220 }} dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.aging.map((row) => ({ ...row, name: tr(AGING[row.bucket]) }))}>
                        <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
                        <XAxis dataKey="name" {...AXIS} axisLine={false} />
                        <YAxis {...AXIS} axisLine={false} width={56} tickFormatter={(value) => compact.format(Number(value))} />
                        <Tooltip cursor={{ fill: "var(--viz-hover)" }} content={<VizTooltip />} />
                        <Bar dataKey="amount" name={tr("المبلغ")} fill={S2} radius={[4, 4, 0, 0]} maxBarSize={40} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : <VizEmpty />}
              </VizCard>
            </div>
          </>
        )}
      </div>
    </ReportPage>
  )
}
