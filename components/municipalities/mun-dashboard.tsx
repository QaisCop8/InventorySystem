"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Gauge, LayoutDashboard, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { errorText, munGet, optionName, SUBSCRIPTION_STATUS_OPTIONS } from "@/components/municipalities/mun-shared"

// لوحة مؤشرات البلديات (munDashboard): المشتركون، المفوتر مقابل المحصّل آخر 12 شهراً، الذمم المفتوحة والمتأخرة حسب الخدمة، وعمل القراءات.
type Dashboard = {
  statuses: { status: string; n: number }[]
  months: { period_key: number; label: string; billed: number; collected: number; consumption: number }[]
  by_service: { service_name: string; bills: number; outstanding: number; overdue_bills: number; overdue: number }[]
  kpis: { subscribers: number; connected: number; billed_12: number; collected_12: number; collection_rate: number | null; outstanding: number; overdue: number; unread_meters: number; review_readings: number; open_disconnect_orders: number }
}
const money = (value: unknown) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const BILLED = "#94a3b8"
const COLLECTED = "var(--color-emerald-500)"
const OVERDUE = "#dc2626"

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warn" | "good" }) {
  return (
    <div className="rounded-xl border bg-white p-3 dark:bg-slate-950">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-xl font-bold tabular-nums ${tone === "warn" ? "text-red-600" : tone === "good" ? "text-emerald-700" : ""}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
    </div>
  )
}

export default function MunDashboard() {
  const [data, setData] = useState<Dashboard | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    setBusy(true); setError("")
    try { setData(await munGet<Dashboard>("view=dashboard")) } catch (cause) { setError(errorText(cause, tr("تعذر تحميل لوحة المؤشرات"))) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const k = data?.kpis

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("لوحة مؤشرات البلديات")} icon={LayoutDashboard} category={tr("البلديات")} subtitle={tr("الفوترة والتحصيل والذمم وعمل القراءات في نظرة واحدة")}
        actions={<Button data-report-apply variant="outline" onClick={() => void load()} disabled={busy}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <RefreshCw className="me-2 h-4 w-4" />}{tr("تحديث")}</Button>} />
      <FormErrorMessages error={error} />
      {k && (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] gap-2">
            <Kpi label={tr("المشتركون")} value={String(k.subscribers)} hint={tr("موصول: {0}", k.connected)} />
            <Kpi label={tr("المفوتر آخر 12 شهراً")} value={money(k.billed_12)} />
            <Kpi label={tr("المحصّل آخر 12 شهراً")} value={money(k.collected_12)} />
            <Kpi label={tr("نسبة التحصيل")} value={k.collection_rate == null ? "—" : `${k.collection_rate}%`} tone={k.collection_rate != null && k.collection_rate >= 80 ? "good" : k.collection_rate != null ? "warn" : undefined} />
            <Kpi label={tr("الذمم المفتوحة")} value={money(k.outstanding)} />
            <Kpi label={tr("المتأخر عن الاستحقاق")} value={money(k.overdue)} tone={k.overdue > 0 ? "warn" : undefined} />
            <Kpi label={tr("عدادات غير مقروءة")} value={String(k.unread_meters)} hint={tr("للمراجعة: {0}", k.review_readings)} tone={k.review_readings > 0 ? "warn" : undefined} />
            <Kpi label={tr("أوامر فصل مفتوحة")} value={String(k.open_disconnect_orders)} />
          </div>
          <div className="grid gap-3 lg:grid-cols-[2fr_1fr]">
            <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
              <h3 className="mb-2 text-sm font-semibold">{tr("المفوتر مقابل المحصّل")}</h3>
              <div dir="ltr" className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data!.months} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} width={60} />
                    <Tooltip formatter={(value: any) => money(value)} />
                    <Legend />
                    <Bar dataKey="billed" name={tr("المفوتر")} fill={BILLED} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="collected" name={tr("المحصّل")} fill={COLLECTED} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
            <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
              <h3 className="mb-2 text-sm font-semibold">{tr("حالات الاشتراكات")}</h3>
              <div className="space-y-2">
                {data!.statuses.map((row) => {
                  const share = k.subscribers ? (row.n / k.subscribers) * 100 : 0
                  return (
                    <div key={row.status}>
                      <div className="flex justify-between text-sm"><span>{optionName(SUBSCRIPTION_STATUS_OPTIONS, row.status)}</span><span className="tabular-nums">{row.n}</span></div>
                      <div className="mt-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-2 rounded-full bg-emerald-700" style={{ inlineSize: `${share}%` }} /></div>
                    </div>
                  )
                })}
                {data!.statuses.length === 0 && <div className="text-sm text-slate-500">{tr("لا يوجد مشتركون")}</div>}
              </div>
            </section>
          </div>
          <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Gauge className="h-4 w-4" />{tr("الذمم المفتوحة حسب الخدمة")}</h3>
            {data!.by_service.length === 0 ? <div className="text-sm text-slate-500">{tr("لا فواتير مفتوحة")}</div> : (
              <div dir="ltr" className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data!.by_service.map((row) => ({ ...row, current: Math.max(0, Number(row.outstanding) - Number(row.overdue)), overdue: Number(row.overdue) }))} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="service_name" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 11 }} width={60} />
                    <Tooltip formatter={(value: any) => money(value)} />
                    <Legend />
                    <Bar dataKey="current" stackId="a" name={tr("غير متأخر")} fill={BILLED} />
                    <Bar dataKey="overdue" stackId="a" name={tr("متأخر")} fill={OVERDUE} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
