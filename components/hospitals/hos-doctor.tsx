"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { BedDouble, CalendarDays, RefreshCw, Stethoscope } from "lucide-react"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VisitChart } from "@/components/hospitals/hos-visit-chart"
import { Badge, errorText, genderName, hosGet, matches, type Row, SELECT_CLASS, todayIso, useHosSetup, VISIT_STATUS } from "@/components/hospitals/hos-shared"

// صفحة الطبيب: مرضى العيادة لليوم (الطبيب المرتبط بالمستخدم يرى مرضاه فقط) وملف الزيارة الكامل.
export default function HosDoctor() {
  const { setup } = useHosSetup()
  const [date, setDate] = useState(todayIso())
  const [status, setStatus] = useState("")
  const [doctorId, setDoctorId] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [mine, setMine] = useState<Row | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [search, setSearch] = useState("")
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    try {
      const res = await hosGet<{ rows: Row[]; doctor: Row | null }>(`view=doctor-queue&date=${date}&status=${status}&doctor_id=${doctorId}`)
      setRows(res.rows); setMine(res.doctor); setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل المرضى"))) }
  }, [date, status, doctorId])
  useEffect(() => { void load(); const t = setInterval(() => void load(), 60000); return () => clearInterval(t) }, [load])
  const list = rows.filter((r) => matches(`${r.full_name} ${r.mrn} ${r.visit_no}`, search))

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Stethoscope className="h-5 w-5 text-teal-600" /><b>{mine ? `${tr("صفحة الطبيب")} — ${mine.name}` : tr("صفحة الطبيب")}</b><span className="grow" />
        {!mine && <select className={cn(SELECT_CLASS, `w-52`)} value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
          <option value="">{tr("كل الأطباء")}</option>{setup.doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
        <select className={cn(SELECT_CLASS, `w-36`)} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{tr("كل الحالات")}</option>{Object.entries(VISIT_STATUS).filter(([k]) => k !== "cancelled").map(([k, v]) => <option key={k} value={k}>{tr(v)}</option>)}</select>
        <span className="flex items-center gap-1 rounded-md border px-2"><CalendarDays className="h-4 w-4 text-slate-500" /><input type="date" className="h-9 bg-transparent text-sm outline-none" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></span>
        <Button variant="outline" size="icon" title={tr("تحديث")} onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
      </div>
      <FormErrorMessages error={error} />
      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="flex min-h-[260px] flex-col overflow-hidden rounded-xl border max-lg:max-h-[45vh] bg-white dark:bg-slate-950">
          <div className="border-b p-2"><input className="h-8 w-full rounded-lg border px-2 text-sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث")} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {!list.length && <p className="p-4 text-center text-sm text-slate-400">{tr("لا مرضى")}</p>}
            {list.map((r) => (
              <button key={r.id} type="button" onClick={() => setSelected(r.id)}
                className={`mb-1 flex w-full items-center gap-2 rounded-lg border px-2 py-2 text-start ${selected === r.id ? "border-teal-500 bg-teal-50 dark:bg-teal-950" : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-900"}`}>
                <span className="flex h-8 min-w-8 items-center justify-center rounded-full bg-slate-800 text-sm font-bold text-white">{r.admission_id ? <BedDouble className="h-4 w-4" /> : r.queue_no ?? "—"}</span>
                <span className="min-w-0 grow"><b className="block truncate text-sm">{r.full_name}</b>
                  <span className="block text-[11px] text-slate-500">{r.mrn} · {genderName(r.gender)} {r.age ?? ""}{!mine && r.doctor_name ? ` · ${r.doctor_name}` : ""}</span>{r.admission_id && <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-indigo-50 px-1.5 text-[10px] font-bold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">{tr("منوَّم")} {r.admission_no}{r.ward_name ? ` · ${r.ward_name}` : ""}{r.bed_code ? ` / ${r.bed_code}` : ""}</span>}</span>
                <span className="flex flex-col items-end gap-1"><Badge value={r.status} labels={VISIT_STATUS} />
                  {(r.lab_ready > 0 || r.rad_ready > 0) && <span className="rounded-full bg-emerald-100 px-1.5 text-[10px] font-bold text-emerald-800">{tr("نتائج")} {r.lab_ready + r.rad_ready}</span>}</span>
              </button>
            ))}
          </div>
        </aside>
        {selected ? <VisitChart visitId={selected} mode="doctor" onChanged={() => void load()} />
          : <div className="flex items-center justify-center rounded-xl border border-dashed bg-white p-10 text-slate-500 dark:bg-slate-950">{tr("اختر مريضاً من القائمة")}</div>}
      </div>
    </div>
  )
}
