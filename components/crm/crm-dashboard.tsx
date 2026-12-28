"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { LayoutDashboard, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { crmGet, errorText, money, OwnerSelect, useCrmSetup } from "@/components/crm/crm-shared"

// لوحة CRM (crmDashboard): الفرص المفتوحة وقيمتها المرجّحة، الربح هذا الشهر، نسبة الفوز آخر 90 يوماً، قمع المراحل،
// المصادر الأكثر جلباً للعملاء، أداء المسؤولين وأسباب الخسارة.
type Dashboard = {
  kpi: Record<string, number>
  funnel: { id: number; name: string; color: string; kind: string; deals: number; value: number }[]
  sources: { name: string; leads: number; converted: number }[]
  owners: { name: string; open_deals: number; won_month: number; won_value: number }[]
  trend: { month: string; won_value: number; leads: number }[]
  lost_reasons: { name: string; deals: number }[]
}
const WON = "var(--color-emerald-500)"
const LEADS = "#94a3b8"

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warn" | "good" }) {
  return (
    <div className="rounded-xl border bg-white p-3 dark:bg-slate-950">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-xl font-bold tabular-nums ${tone === "warn" ? "text-red-600" : tone === "good" ? "text-emerald-700" : ""}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
    </div>
  )
}

function Bars({ rows, value, label, color }: { rows: any[]; value: (row: any) => number; label: (row: any) => string; color: (row: any) => string }) {
  const max = Math.max(1, ...rows.map(value))
  return <div className="space-y-2">
    {rows.map((row, index) => <div key={index}>
      <div className="flex justify-between gap-2 text-sm"><span className="truncate">{label(row)}</span><span className="shrink-0 tabular-nums text-slate-600">{money(value(row))}</span></div>
      <div className="mt-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-2 rounded-full" style={{ inlineSize: `${(value(row) / max) * 100}%`, background: color(row) }} /></div>
    </div>)}
  </div>
}

export default function CrmDashboard() {
  const { setup } = useCrmSetup()
  const [owner, setOwner] = useState("")
  const [data, setData] = useState<Dashboard | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    setBusy(true); setError("")
    try { setData(await crmGet<Dashboard>(`view=dashboard${owner ? `&owner_id=${owner}` : ""}`)) } catch (cause) { setError(errorText(cause, tr("تعذر تحميل لوحة CRM"))) } finally { setBusy(false) }
  }, [owner])
  useEffect(() => { void load() }, [load])
  const k = data?.kpi
  const closed = k ? Number(k.won_90) + Number(k.lost_90) : 0
  const winRate = closed ? Math.round((Number(k!.won_90) / closed) * 100) : null
  const openStages = data?.funnel.filter((row) => row.kind === "open") || []

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("لوحة CRM")} icon={LayoutDashboard} category={tr("إدارة علاقات العملاء CRM")} subtitle={tr("الفرص والمبيعات والمتابعات في نظرة واحدة")}
        actions={<div className="flex gap-2"><div className="w-44"><OwnerSelect users={setup.users} value={owner} onChange={setOwner} all={tr("كل المسؤولين")} /></div>
          <Button data-report-apply variant="outline" onClick={() => void load()} disabled={busy}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <RefreshCw className="me-2 h-4 w-4" />}{tr("تحديث")}</Button></div>} />
      <FormErrorMessages error={error} />
      {k && data && <>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] gap-2">
          <Kpi label={tr("فرص مفتوحة")} value={String(k.open_deals)} hint={tr("القيمة: {0}", money(k.open_value))} />
          <Kpi label={tr("القيمة المرجّحة")} value={money(k.weighted_value)} hint={tr("حسب نسبة احتمال كل مرحلة")} />
          <Kpi label={tr("ربح هذا الشهر")} value={money(k.won_month_value)} hint={tr("عدد الفرص: {0}", k.won_month)} tone="good" />
          <Kpi label={tr("نسبة الفوز (90 يوماً)")} value={winRate == null ? "—" : `${winRate}%`} hint={tr("ربح {0} · خسارة {1}", k.won_90, k.lost_90)} tone={winRate == null ? undefined : winRate >= 40 ? "good" : "warn"} />
          <Kpi label={tr("عملاء محتملون جدد هذا الشهر")} value={String(k.new_leads_month)} />
          <Kpi label={tr("متابعات اليوم")} value={String(k.today_activities)} />
          <Kpi label={tr("متابعات متأخرة")} value={String(k.overdue_activities)} tone={Number(k.overdue_activities) > 0 ? "warn" : undefined} />
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
            <h3 className="mb-3 text-sm font-semibold">{tr("قمع الفرص المفتوحة (القيمة)")}</h3>
            {openStages.length ? <Bars rows={openStages} value={(row) => Number(row.value)} label={(row) => `${row.name} (${row.deals})`} color={(row) => row.color} />
              : <div className="text-sm text-slate-500">{tr("لا فرص مفتوحة")}</div>}
          </section>
          <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
            <h3 className="mb-2 text-sm font-semibold">{tr("الربح والعملاء المحتملون آخر 6 أشهر")}</h3>
            <div dir="ltr" className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.trend.map((row) => ({ ...row, won_value: Number(row.won_value), leads: Number(row.leads) }))} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="value" tick={{ fontSize: 11 }} width={60} />
                  <YAxis yAxisId="count" orientation="right" allowDecimals={false} tick={{ fontSize: 11 }} width={32} />
                  <Tooltip formatter={(value: any) => money(value)} />
                  <Legend />
                  <Bar yAxisId="value" dataKey="won_value" name={tr("قيمة الربح")} fill={WON} radius={[4, 4, 0, 0]} />
                  <Bar yAxisId="count" dataKey="leads" name={tr("عملاء محتملون")} fill={LEADS} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
            <h3 className="mb-3 text-sm font-semibold">{tr("مصادر العملاء (6 أشهر)")}</h3>
            {data.sources.length ? <div className="space-y-2">{data.sources.map((row) => {
              const max = Math.max(1, ...data.sources.map((item) => Number(item.leads)))
              return <div key={row.name}>
                <div className="flex justify-between gap-2 text-sm"><span className="truncate">{tr(row.name)}</span><span className="shrink-0 tabular-nums text-slate-600">{row.leads} · {tr("أصبحوا عملاء {0}", row.converted)}</span></div>
                <div className="mt-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-2 rounded-full bg-emerald-700" style={{ inlineSize: `${(Number(row.leads) / max) * 100}%` }} /></div>
              </div>
            })}</div> : <div className="text-sm text-slate-500">{tr("لا بيانات")}</div>}
          </section>
          <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
            <h3 className="mb-3 text-sm font-semibold">{tr("أداء المسؤولين")}</h3>
            {data.owners.length ? <table className="w-full text-sm">
              <thead><tr className="text-xs text-slate-500"><th className="pb-1 text-start font-semibold">{tr("المسؤول")}</th><th className="pb-1 text-end font-semibold">{tr("مفتوحة")}</th><th className="pb-1 text-end font-semibold">{tr("ربح الشهر")}</th></tr></thead>
              <tbody>{data.owners.map((row) => <tr key={row.name} className="border-t"><td className="py-1.5">{row.name}</td><td className="py-1.5 text-end tabular-nums">{row.open_deals}</td><td className="py-1.5 text-end tabular-nums text-emerald-700">{money(row.won_value)}</td></tr>)}</tbody>
            </table> : <div className="text-sm text-slate-500">{tr("لا بيانات")}</div>}
          </section>
          <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
            <h3 className="mb-3 text-sm font-semibold">{tr("أسباب الخسارة (6 أشهر)")}</h3>
            {data.lost_reasons.length ? <Bars rows={data.lost_reasons} value={(row) => Number(row.deals)} label={(row) => row.name} color={() => "#dc2626"} />
              : <div className="text-sm text-slate-500">{tr("لا فرص خاسرة")}</div>}
          </section>
        </div>
      </>}
    </div>
  )
}
