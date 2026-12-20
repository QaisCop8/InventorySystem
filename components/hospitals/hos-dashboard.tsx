"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Activity, AlertTriangle, BedDouble, CalendarClock, ClipboardList, FlaskConical, LayoutDashboard, RefreshCw, ScanLine, Scissors, Siren, Stethoscope, Wallet } from "lucide-react"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { errorText, hosGet, money, type Row } from "@/components/hospitals/hos-shared"

// لوحة المستشفى (lib/hospital-reports.ts hospitalDashboard): عدادات اليوم، اتجاه 14 يوماً، وإشغال الأجنحة. تتحدّث كل دقيقة.
// الألوان: سلسلة واحدة لكل مخطط (تيل) — #0d9488 فاتح / #0f9e91 داكن، مُتحقَّق منهما؛ لا محورين في مخطط واحد.
const SERIES = "var(--hos-series)"

function Tile({ icon, label, value, hint, alert }: { icon: ReactNode; label: string; value: ReactNode; hint?: ReactNode; alert?: boolean }) {
  return (
    <div className={`flex items-start gap-3 rounded-xl border bg-white p-3 dark:bg-slate-950 ${alert ? "border-rose-300 dark:border-rose-800" : ""}`}>
      <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${alert ? "bg-rose-50 text-rose-600 dark:bg-rose-950" : "bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300"}`}>{icon}</div>
      <div className="min-w-0">
        <div className="text-xs text-slate-500">{label}</div>
        <div className="text-2xl font-black tabular-nums text-slate-800 dark:text-slate-100">{value}</div>
        {hint && <div className="text-xs text-slate-500">{hint}</div>}
      </div>
    </div>
  )
}

function ChartTooltip({ active, payload, label, format }: { active?: boolean; payload?: any[]; label?: string; format: (v: number) => string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-lg border bg-white px-3 py-2 text-xs shadow-md dark:bg-slate-900" dir={appDir()}>
      <div className="font-bold text-slate-700 dark:text-slate-200">{label}</div>
      <div className="tabular-nums text-slate-600 dark:text-slate-300">{format(Number(payload[0].value))}</div>
    </div>
  )
}

function DayChart({ title, data, dataKey, format }: { title: string; data: Row[]; dataKey: string; format: (v: number) => string }) {
  const total = data.reduce((sum, r) => sum + (Number(r[dataKey]) || 0), 0)
  return (
    <div className="rounded-xl border bg-white p-3 dark:bg-slate-950">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <b className="text-sm">{title}</b>
        <span className="text-xs text-slate-500">{tr("مجموع 14 يوماً")}: <b className="tabular-nums text-slate-700 dark:text-slate-200">{format(total)}</b></span>
      </div>
      <div dir="ltr" className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.08} />
            <XAxis dataKey="day" tickFormatter={(d: string) => d.slice(8, 10)} tick={{ fontSize: 11, fill: "currentColor", opacity: 0.6 }} tickLine={false} axisLine={false} />
            <YAxis width={48} tick={{ fontSize: 11, fill: "currentColor", opacity: 0.6 }} tickLine={false} axisLine={false} allowDecimals={false} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v))} />
            <Tooltip cursor={{ fill: "currentColor", fillOpacity: 0.06 }} content={<ChartTooltip format={format} />} />
            <Bar dataKey={dataKey} fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={28} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

export function HosDashboard() {
  const [data, setData] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [updated, setUpdated] = useState("")
  const load = useCallback(async () => {
    try { setData(await hosGet<Row>("view=dashboard")); setError(""); setUpdated(new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })) }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load() }, 60000)
    return () => window.clearInterval(timer)
  }, [load])
  const c = data?.counts || {}
  const totalBeds = (Number(c.beds_free) || 0) + (Number(c.beds_occupied) || 0) + (Number(c.beds_unavailable) || 0)
  const occupancy = totalBeds ? Math.round((Number(c.beds_occupied) / totalBeds) * 100) : 0

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-3 p-2 [--hos-series:#0d9488] md:p-3 dark:[--hos-series:#0f9e91]">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <LayoutDashboard className="h-5 w-5 text-teal-600" /><b>{tr("لوحة المستشفى")}</b>
        <span className="text-xs text-slate-500">{tr("اليوم")}{updated ? ` · ${tr("آخر تحديث")} ${updated}` : ""}</span>
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
      </div>
      <FormErrorMessages error={error} />
      {data && (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            <Tile icon={<CalendarClock className="h-5 w-5" />} label={tr("مواعيد اليوم")} value={c.appointments} />
            <Tile icon={<Stethoscope className="h-5 w-5" />} label={tr("زيارات العيادات")} value={c.outpatient_visits} hint={`${tr("بالانتظار")}: ${c.waiting}`} />
            <Tile icon={<Siren className="h-5 w-5" />} label={tr("زيارات الطوارئ")} value={c.emergency_visits} />
            <Tile icon={<Scissors className="h-5 w-5" />} label={tr("عمليات اليوم")} value={c.surgeries_today} />
            <Tile icon={<Wallet className="h-5 w-5" />} label={tr("فواتير اليوم")} value={money(c.billed_today)} />
            <Tile icon={<Wallet className="h-5 w-5" />} label={tr("المقبوض اليوم")} value={money(c.collected_today)} />
            <Tile icon={<BedDouble className="h-5 w-5" />} label={tr("المنوَّمون")} value={c.inpatients} hint={`${tr("دخول")} ${c.admitted_today} · ${tr("خروج")} ${c.discharged_today}`} />
            <Tile icon={<Activity className="h-5 w-5" />} label={tr("إشغال الأسرّة")} value={`${occupancy}%`} hint={`${tr("شاغر")} ${c.beds_free} · ${tr("غير جاهز")} ${c.beds_unavailable}`} alert={occupancy >= 90} />
            <Tile icon={<FlaskConical className="h-5 w-5" />} label={tr("طلبات مختبر معلّقة")} value={c.lab_pending} />
            <Tile icon={<ScanLine className="h-5 w-5" />} label={tr("طلبات أشعة معلّقة")} value={c.radiology_pending} />
            <Tile icon={c.waiting_breaches > 0 ? <AlertTriangle className="h-5 w-5" /> : <ClipboardList className="h-5 w-5" />} label={tr("قوائم انتظار تجاوزت الهدف")} value={c.waiting_breaches} alert={c.waiting_breaches > 0} />
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <DayChart title={tr("الزيارات يومياً (آخر 14 يوماً)")} data={data.trend} dataKey="visits" format={(v) => String(Math.round(v))} />
            <DayChart title={tr("المقبوض يومياً (آخر 14 يوماً)")} data={data.trend} dataKey="collected" format={(v) => money(v)} />
          </div>
          <div className="rounded-xl border bg-white p-3 dark:bg-slate-950">
            <b className="mb-2 block text-sm">{tr("إشغال الأجنحة")}</b>
            {!(data.wards as Row[]).length && <p className="text-sm text-slate-500">{tr("لا أجنحة معرّفة")}</p>}
            <div className="grid gap-2 md:grid-cols-2">
              {(data.wards as Row[]).map((w) => {
                const pct = w.beds ? Math.round((w.occupied / w.beds) * 100) : 0
                return (
                  <div key={w.id} className="grid grid-cols-[minmax(0,8rem)_1fr_auto] items-center gap-2 text-sm" title={`${w.occupied} / ${w.beds}`}>
                    <span className="truncate">{w.name}</span>
                    <div className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: SERIES }} />
                    </div>
                    <span className="tabular-nums text-xs text-slate-600 dark:text-slate-300">{w.occupied}/{w.beds} · {pct}%</span>
                  </div>
                )
              })}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
