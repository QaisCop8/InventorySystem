"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Copy, MessageCircle, MessageSquareText, RefreshCw, Send, SmilePlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import {
  errorText, fmtDateTime, HOS_SMALL_DIALOG_CLASS, HosTabs, hosGet, hosPost, INPUT_CLASS, MiniTable, Notice, ReasonDialog, type Row, shiftDay, todayIso,
} from "@/components/hospitals/hos-shared"

// استبيانات رضا المرضى (lib/hospital-support.ts): دعوة الزيارات المنتهية برابط عام لمرة واحدة (SMS أو نسخ/واتساب)،
// النتائج (نسبة الاستجابة، NPS، النسبة العليا لكل سؤال وقسم) ومتابعة الإجابات المنخفضة.
const KIND: Record<string, string> = { outpatient: "عيادات", emergency: "طوارئ", inpatient: "تنويم", surgery: "عمليات", dialysis: "غسيل كلى", rehab: "علاج طبيعي" }

const waLink = (phone: string | null, text: string) => {
  const digits = String(phone || "").replace(/\D/g, "").replace(/^00/, "")
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-white px-4 py-3 dark:bg-slate-950">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-black ${tone || "text-slate-800 dark:text-slate-100"}`}>{value}</div>
    </div>
  )
}

function Bar({ value }: { value: number | null }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0))
  const color = v >= 80 ? "bg-emerald-500" : v >= 60 ? "bg-amber-400" : "bg-rose-500"
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-28 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><div className={`h-full ${color}`} style={{ width: `${v}%` }} /></div>
      <span className="text-xs font-bold">{value == null ? "—" : `${value}%`}</span>
    </div>
  )
}

export function HosSurveys() {
  const [tab, setTab] = useState<"invite" | "results">("invite")
  const [days, setDays] = useState(7)
  const [candidates, setCandidates] = useState<Row[]>([])
  const [chosen, setChosen] = useState<number[]>([])
  const [links, setLinks] = useState<Row[] | null>(null)
  const [range, setRange] = useState({ from: shiftDay(todayIso(), -30), to: todayIso() })
  const [results, setResults] = useState<Row | null>(null)
  const [following, setFollowing] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const loadCandidates = useCallback(async () => {
    try { setCandidates((await hosGet<{ rows: Row[] }>(`view=survey-candidates&days=${days}`)).rows); setChosen([]); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [days])
  const loadResults = useCallback(async () => {
    try { setResults(await hosGet<Row>(`view=survey-results&from=${range.from}&to=${range.to}`)); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [range])
  useEffect(() => { if (tab === "invite") void loadCandidates(); else void loadResults() }, [tab, loadCandidates, loadResults])

  const invite = async (sendSms: boolean) => {
    setError(""); setNotice("")
    if (!chosen.length) { setError(tr("اختر الزيارات")); return }
    try {
      const res = await hosPost<{ links: Row[] }>({ action: "survey_invite", visit_ids: chosen, send_sms: sendSms, base_url: window.location.origin })
      setLinks(res.links)
      if (sendSms) {
        const sent = res.links.filter((l) => l.sms === true).length
        setNotice(`${tr("أُنشئت")} ${res.links.length} ${tr("دعوة")} — ${tr("أُرسلت")} ${sent} SMS`)
      }
      await loadCandidates()
    } catch (cause) { setError(errorText(cause, tr("تعذر إنشاء الدعوات"))) }
  }
  const message = (l: Row) => `${String(l.full_name || "").split(" ")[0]}، ${tr("نرجو تقييم زيارتك لنا")}: ${l.url}`
  const copy = (textValue: string) => { void navigator.clipboard?.writeText(textValue); setNotice(tr("نُسخ الرابط")) }

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <SmilePlus className="h-5 w-5 text-teal-600" /><b>{tr("استبيانات رضا المرضى")}</b>
        <HosTabs value={tab} onChange={setTab} tabs={[{ key: "invite", label: tr("إرسال الدعوات"), count: candidates.length }, { key: "results", label: tr("النتائج") }]} />
        {tab === "invite" ? (
          <label className="flex items-center gap-1.5 text-sm">{tr("زيارات آخر")}
            <select className="h-9 rounded-md border bg-white px-2 text-sm dark:bg-slate-950" value={days} onChange={(e) => setDays(Number(e.target.value))}>{[1, 3, 7, 14, 30, 60].map((d) => <option key={d} value={d}>{d}</option>)}</select>{tr("يوم")}
          </label>
        ) : (
          <>
            <input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-36`)} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
            <input type="date" dir="ltr" className={cn(INPUT_CLASS, `w-36`)} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </>
        )}
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void (tab === "invite" ? loadCandidates() : loadResults())}><RefreshCw className="h-4 w-4" /></Button>
        {tab === "invite" && <>
          <Button variant="outline" onClick={() => void invite(false)}><Copy className="me-1.5 h-4 w-4" />{tr("إنشاء الروابط")}</Button>
          <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void invite(true)}><Send className="me-1.5 h-4 w-4" />{tr("إرسال SMS")} ({chosen.length})</Button>
        </>}
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />

      {tab === "invite" && (
        <MiniTable rows={candidates} rowKey={(r) => r.visit_id} maxHeight="calc(100dvh - 12rem)" empty={tr("لا زيارات منتهية بلا دعوة في هذه الفترة")}
          onSelect={(r) => setChosen(chosen.includes(Number(r.visit_id)) ? chosen.filter((x) => x !== Number(r.visit_id)) : [...chosen, Number(r.visit_id)])}
          rowClass={(r) => (chosen.includes(Number(r.visit_id)) ? "bg-teal-50 dark:bg-teal-950" : "")}
          columns={[
            { label: "", render: (r) => <input type="checkbox" readOnly checked={chosen.includes(Number(r.visit_id))} /> },
            { label: tr("الزيارة"), render: (r) => r.visit_no },
            { label: tr("النوع"), render: (r) => tr(KIND[r.kind] || r.kind) },
            { label: tr("المريض"), className: "w-full", render: (r) => <span><b>{r.full_name}</b> <span className="text-xs text-slate-500">{r.mrn}</span></span> },
            { label: tr("الهاتف"), render: (r) => r.phone || <span className="text-xs text-rose-600">{tr("بلا هاتف")}</span> },
            { label: tr("القسم"), render: (r) => r.department_name || "" },
            { label: tr("الطبيب"), render: (r) => r.doctor_name || "" },
            { label: tr("الانتهاء"), render: (r) => fmtDateTime(r.closed_at) },
          ]} />
      )}
      {tab === "invite" && candidates.length > 0 && (
        <div className="flex gap-2 text-sm">
          <Button size="sm" variant="ghost" onClick={() => setChosen(candidates.filter((r) => r.phone).map((r) => Number(r.visit_id)))}>{tr("تحديد من لهم هاتف")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setChosen([])}>{tr("إلغاء التحديد")}</Button>
        </div>
      )}

      {tab === "results" && results && (
        <div className="grid min-h-0 gap-3 overflow-y-auto">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Kpi label={tr("الدعوات")} value={String(results.invited)} />
            <Kpi label={tr("الإجابات")} value={String(results.answered)} />
            <Kpi label={tr("نسبة الاستجابة")} value={`${results.response_rate}%`} />
            <Kpi label={`NPS (${results.nps_answers})`} value={results.nps == null ? "—" : String(results.nps)}
              tone={results.nps == null ? undefined : results.nps >= 50 ? "text-emerald-600" : results.nps >= 0 ? "text-amber-600" : "text-rose-600"} />
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="grid gap-1">
              <b className="text-sm">{tr("الأسئلة")}</b>
              <MiniTable rows={results.questions} rowKey={(q) => q.id} empty={tr("لا إجابات")}
                columns={[
                  { label: tr("السؤال"), className: "w-full whitespace-normal", render: (q) => q.text },
                  { label: tr("الإجابات"), render: (q) => q.answers },
                  { label: tr("المتوسط"), render: (q) => (q.average == null ? "—" : q.average) },
                  { label: tr("النسبة العليا"), render: (q) => <Bar value={q.top_box == null ? null : Number(q.top_box)} /> },
                ]} />
            </div>
            <div className="grid gap-1">
              <b className="text-sm">{tr("حسب القسم")}</b>
              <MiniTable rows={results.departments} rowKey={(d) => d.department} empty={tr("لا إجابات")}
                columns={[
                  { label: tr("القسم"), className: "w-full", render: (d) => d.department },
                  { label: tr("الإجابات"), render: (d) => d.responses },
                  { label: tr("رضا (4–5)"), render: (d) => <Bar value={d.top_box == null ? null : Number(d.top_box)} /> },
                ]} />
            </div>
          </div>
          <div className="grid gap-1">
            <b className="text-sm text-rose-700">{tr("إجابات منخفضة بانتظار المتابعة")} ({(results.low as Row[]).length})</b>
            <MiniTable rows={results.low} rowKey={(l) => l.id} empty={tr("لا إجابات منخفضة معلّقة")}
              columns={[
                { label: tr("الوقت"), render: (l) => fmtDateTime(l.answered_at) },
                { label: tr("المريض"), render: (l) => <span><b>{l.full_name}</b> <span className="text-xs text-slate-500">{l.mrn} · {l.phone || ""}</span></span> },
                { label: tr("القسم"), render: (l) => l.department_name || "" },
                { label: tr("الإجابات المنخفضة"), className: "w-full whitespace-normal", render: (l) => <span>{l.low_answers}{l.comment ? <span className="block text-xs italic text-slate-500">«{l.comment}»</span> : null}</span> },
                { label: "", render: (l) => <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setFollowing(l)}><MessageSquareText className="me-1 h-3 w-3" />{tr("متابعة")}</Button> },
              ]} />
          </div>
        </div>
      )}

      {links && (
        <Dialog open onOpenChange={(v) => { if (!v) setLinks(null) }}>
          <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()}>
            <DialogTitle className="font-bold">{tr("روابط الاستبيان")} ({links.length})</DialogTitle>
            <p className="text-xs text-slate-500">{tr("كل رابط صالح لإجابة واحدة — احفظه الآن، لا يُعرض مرة أخرى")}</p>
            <div className="grid max-h-[60dvh] gap-2 overflow-y-auto">
              {links.map((l) => (
                <div key={l.visit_id} className="rounded-lg border p-2 text-sm">
                  <div className="flex items-center gap-2"><b>{l.full_name}</b><span className="text-xs text-slate-500">{l.phone || ""}</span>
                    {l.sms === true && <span className="text-xs text-emerald-700">SMS ✓</span>}{l.sms === false && <span className="text-xs text-rose-600">{tr("فشل SMS")}</span>}
                    <span className="grow" />
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => copy(l.url)}><Copy className="h-3 w-3" /></Button>
                    {l.phone && <a href={waLink(l.phone, message(l))} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center rounded-md border px-2 text-xs text-emerald-700"><MessageCircle className="h-3 w-3" /></a>}
                  </div>
                  <input readOnly dir="ltr" className={cn(INPUT_CLASS, `mt-1 text-xs`)} value={l.url} onFocus={(e) => e.target.select()} />
                </div>
              ))}
            </div>
          </DialogContent>
        </Dialog>
      )}
      <ReasonDialog open={!!following} multiline title={`${tr("متابعة")} — ${following?.full_name || ""}`} label={tr("ما تم في المتابعة")} confirmLabel={tr("حفظ")} onClose={() => setFollowing(null)}
        onSubmit={async (note) => { await hosPost({ action: "survey_followup", id: following!.id, note }); setFollowing(null); setNotice(tr("سُجّلت المتابعة")); await loadResults() }} />
    </div>
  )
}
