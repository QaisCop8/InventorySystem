"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Activity, BedDouble, FlaskConical, Gauge, Loader2, ScanLine, Scissors, Search, ShieldAlert, Siren, SmilePlus, Stethoscope } from "lucide-react"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { errorText, hosGet, INPUT_CLASS, MiniTable, type Row, todayIso } from "@/components/hospitals/hos-shared"

// مؤشرات الجودة (lib/hospital-quality.ts qualityKpis): لكل مجال مجموعة مؤشرات بتعريفها، لفترة مختارة، واتجاه 12 شهراً.
type Metric = { label: string; value: unknown; unit?: string; hint: string }

const fmt = (value: unknown, unit?: string) => {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "—"
  const n = Number(value)
  const text = Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 2 })
  return unit ? `${text} ${unit}` : text
}

function Group({ icon, title, metrics }: { icon: ReactNode; title: string; metrics: Metric[] }) {
  return (
    <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-bold"><span className="text-teal-600">{icon}</span>{title}</h3>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
        {metrics.map((m) => (
          <div key={m.label} title={m.hint} className="min-w-0 rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-900">
            <dt className="truncate text-xs text-slate-500">{m.label}</dt>
            <dd className="text-lg font-black tabular-nums text-slate-800 dark:text-slate-100">{fmt(m.value, m.unit)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export function HosQuality() {
  const [range, setRange] = useState(() => ({ from: `${todayIso().slice(0, 8)}01`, to: todayIso() }))
  const [data, setData] = useState<Row | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    setError("")
    if (range.from > range.to) { setError(tr("تاريخ البداية بعد تاريخ النهاية")); return }
    setLoading(true)
    try { setData(await hosGet<Row>(`view=quality-kpis&from=${range.from}&to=${range.to}`)) }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) } finally { setLoading(false) }
  }, [range])
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const d = data || {}
  const ip = d.inpatient || {}, op = d.outpatient || {}, er = d.emergency || {}, lab = d.lab || {}, rad = d.radiology || {}, or = d.surgery || {}, sf = d.safety || {}, ex = d.experience || {}
  const min = tr("دقيقة"), pct = "%"

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-3 p-2 md:p-3">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <div className="flex items-center gap-2 self-center"><Gauge className="h-5 w-5 text-teal-600" /><b>{tr("مؤشرات الجودة")}</b></div>
        <label className="grid gap-1 text-xs text-slate-600">{tr("من تاريخ")}<input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-36`)} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label className="grid gap-1 text-xs text-slate-600">{tr("إلى تاريخ")}<input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-36`)} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        <Button data-report-apply onClick={() => void load()} disabled={loading} className="bg-teal-600 hover:bg-teal-700">
          {loading ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : <Search className="me-1.5 h-4 w-4" />}{tr("عرض التقرير")}
        </Button>
        {data && <span className="self-center text-xs text-slate-500">{d.from} → {d.to} · {tr("مرّر المؤشر لرؤية تعريفه")}</span>}
      </div>
      <FormErrorMessages error={error} />
      {data && (
        <div className="grid gap-3 xl:grid-cols-2">
          <Group icon={<BedDouble className="h-4 w-4" />} title={tr("التنويم")} metrics={[
            { label: tr("الإدخالات"), value: ip.admissions, hint: tr("عدد الإدخالات في الفترة") },
            { label: tr("حالات الخروج"), value: ip.discharges, hint: tr("عدد حالات الخروج في الفترة (أساس النِّسب)") },
            { label: tr("متوسط مدة الإقامة"), value: ip.alos_days, unit: tr("يوم"), hint: tr("متوسط (الخروج − الدخول) لمن خرجوا في الفترة") },
            { label: tr("إشغال الأسرّة"), value: ip.bed_occupancy, unit: pct, hint: tr("أيام الأسرّة المشغولة ÷ (الأسرّة الفعّالة × أيام الفترة)") },
            { label: tr("معدل الوفيات"), value: ip.mortality_rate, unit: pct, hint: tr("وفيات المنوَّمين ÷ حالات الخروج") },
            { label: tr("إعادة الإدخال خلال 30 يوماً"), value: ip.readmission_rate, unit: pct, hint: tr("من خرجوا (غير الوفاة) وأُدخلوا مجدداً خلال 30 يوماً ÷ حالات الخروج") },
            { label: tr("الخروج على المسؤولية"), value: ip.dama_rate, unit: pct, hint: tr("الخروج ضد النصيحة الطبية ÷ حالات الخروج") },
            { label: tr("الوفيات"), value: ip.deaths, hint: tr("عدد وفيات المنوَّمين") },
            { label: tr("الأسرّة الفعّالة"), value: ip.beds, hint: tr("عدد الأسرّة الفعّالة الآن") },
          ]} />
          <Group icon={<Stethoscope className="h-4 w-4" />} title={tr("العيادات الخارجية")} metrics={[
            { label: tr("الزيارات"), value: op.visits, hint: tr("زيارات العيادات غير الملغاة") },
            { label: tr("متوسط الانتظار حتى الطبيب"), value: op.wait_min, unit: min, hint: tr("من التسجيل حتى بدء المعاينة") },
            { label: tr("المواعيد"), value: op.appointments, hint: tr("المواعيد غير الملغاة") },
            { label: tr("عدم الحضور"), value: op.no_show_rate, unit: pct, hint: tr("مواعيد لم يحضر أصحابها ÷ المواعيد") },
            { label: tr("تسجيلات ملغاة"), value: op.cancelled, hint: tr("تسجيلات عيادات أُلغيت") },
          ]} />
          <Group icon={<Siren className="h-4 w-4" />} title={tr("الطوارئ")} metrics={[
            { label: tr("الزيارات"), value: er.visits, hint: tr("كل زيارات الطوارئ") },
            { label: tr("من الوصول حتى الفرز"), value: er.door_to_triage, unit: min, hint: tr("متوسط الوقت من التسجيل حتى الفرز") },
            { label: tr("من الوصول حتى الطبيب"), value: er.door_to_doctor, unit: min, hint: tr("متوسط الوقت من التسجيل حتى بدء المعاينة") },
            { label: tr("ضمن الهدف حسب الفرز"), value: er.within_target, unit: pct, hint: tr("من رآهم الطبيب ضمن الوقت المستهدف لمستوى الفرز (0/10/30/60/120 دقيقة)") },
            { label: tr("غادروا دون معاينة"), value: er.left_without_seen, hint: tr("زيارات أُلغيت قبل رؤية الطبيب") },
            { label: tr("دون فرز"), value: er.not_triaged, hint: tr("زيارات طوارئ بلا فرز مسجّل") },
          ]} />
          <Group icon={<FlaskConical className="h-4 w-4" />} title={tr("المختبر والأشعة")} metrics={[
            { label: tr("طلبات المختبر"), value: lab.orders, hint: tr("طلبات المختبر غير الملغاة") },
            { label: tr("زمن النتيجة"), value: lab.tat_min, unit: min, hint: tr("متوسط الوقت من الطلب حتى اكتمال النتائج") },
            { label: tr("زمن النتيجة المستعجلة"), value: lab.urgent_tat_min, unit: min, hint: tr("للطلبات المستعجلة والطارئة") },
            { label: tr("مستعجل خلال ساعة"), value: lab.urgent_within_1h, unit: pct, hint: tr("الطلبات المستعجلة المكتملة خلال ساعة ÷ المكتملة") },
            { label: tr("طلبات الأشعة"), value: rad.orders, hint: tr("طلبات الأشعة غير الملغاة") },
            { label: tr("زمن تقرير الأشعة"), value: rad.tat_min, unit: min, hint: tr("متوسط الوقت من الطلب حتى التقرير") },
          ]} />
          <Group icon={<Scissors className="h-4 w-4" />} title={tr("العمليات")} metrics={[
            { label: tr("المجدولة"), value: or.scheduled, hint: tr("عمليات بتاريخ ضمن الفترة") },
            { label: tr("المنجزة"), value: or.done, hint: tr("العمليات المنتهية") },
            { label: tr("نسبة الإلغاء"), value: or.cancel_rate, unit: pct, hint: tr("الملغاة ÷ المجدولة") },
          ]} />
          <Group icon={<ShieldAlert className="h-4 w-4" />} title={tr("سلامة المرضى")} metrics={[
            { label: tr("الحوادث"), value: sf.incidents, hint: tr("بلاغات حوادث (وقعت) في الفترة") },
            { label: tr("حوادث لكل 1000 يوم-مريض"), value: sf.incidents_per_1000, hint: tr("الحوادث × 1000 ÷ أيام المنوَّمين في الفترة") },
            { label: tr("السقوط لكل 1000 يوم-مريض"), value: sf.falls_per_1000, hint: tr("حوادث السقوط × 1000 ÷ أيام المنوَّمين") },
            { label: tr("كادت أن تقع"), value: sf.near_misses, hint: tr("بلاغات أحداث لم تصل للمريض") },
            { label: tr("أخطاء دوائية"), value: sf.medication, hint: tr("حوادث وكادت أن تقع من تصنيف الأدوية") },
            { label: tr("أيام المرضى"), value: sf.patient_days, hint: tr("مجموع أيام إقامة المنوَّمين ضمن الفترة") },
          ]} />
          <Group icon={<SmilePlus className="h-4 w-4" />} title={tr("تجربة المريض")} metrics={[
            { label: tr("الشكاوى"), value: sf.complaints, hint: tr("بلاغات من نوع شكوى") },
            { label: tr("الإشادات"), value: sf.compliments, hint: tr("بلاغات من نوع إشادة") },
            { label: tr("نسبة الاستجابة للاستبيان"), value: ex.response_rate, unit: pct, hint: tr("الإجابات ÷ الدعوات المرسلة في الفترة") },
            { label: "NPS", value: ex.nps, hint: tr("المروّجون (9–10) − المنتقدون (0–6) كنسبة من المجيبين") },
            { label: tr("قوائم انتظار تجاوزت الهدف"), value: ex.waiting_breaches, hint: tr("قيود مفتوحة تجاوزت تاريخها المستهدف (الآن)") },
          ]} />
          <section className="rounded-xl border bg-white p-3 dark:bg-slate-950">
            <h3 className="mb-2 flex items-center gap-2 text-sm font-bold"><Activity className="h-4 w-4 text-teal-600" />{tr("اتجاه 12 شهراً")}</h3>
            <MiniTable rows={d.trend || []} rowKey={(r) => r.month} maxHeight={330}
              columns={[
                { label: tr("الشهر"), render: (r) => r.month },
                { label: tr("العيادات"), render: (r) => fmt(r.outpatient) }, { label: tr("الطوارئ"), render: (r) => fmt(r.emergency) },
                { label: tr("الإدخالات"), render: (r) => fmt(r.admissions) }, { label: tr("الحوادث"), render: (r) => fmt(r.incidents) },
              ]} />
          </section>
        </div>
      )}
      {!data && !error && <div className="grid place-items-center p-10"><ScanLine className="h-6 w-6 animate-pulse text-slate-300" /></div>}
    </div>
  )
}
