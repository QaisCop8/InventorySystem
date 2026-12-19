"use client"

import { useEffect, useState } from "react"
import { CheckCircle2, HeartPulse, Loader2 } from "lucide-react"

// صفحة استبيان الرضا العامة (app/survey/[token]) — للمريض على الجوال: تقييم 1–5، احتمال التوصية 0–10، نعم/لا، ونص.
type Question = { id: number; text: string; kind: "rating" | "nps" | "yesno" | "text" }
type State = { state: "open"; first_name: string; department: string | null; questions: Question[] } | { state: "answered" | "expired" }

const FACES = ["😞", "🙁", "😐", "🙂", "😍"]

export default function SurveyView({ token }: { token: string }) {
  const api = `/api/hospital-survey/${encodeURIComponent(token)}`
  const [data, setData] = useState<State | null>(null)
  const [answers, setAnswers] = useState<Record<number, number | string>>({})
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    fetch(api, { cache: "no-store" }).then(async (r) => {
      const body = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(body.error || "تعذر تحميل الاستبيان")
      setData(body)
    }).catch((cause) => setError(cause instanceof Error ? cause.message : "تعذر تحميل الاستبيان"))
  }, [api])

  const submit = async () => {
    setError("")
    if (!Object.keys(answers).length) { setError("أجب على سؤال واحد على الأقل"); return }
    setBusy(true)
    try {
      const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answers }) })
      const body = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(body.error || "تعذر حفظ الإجابات")
      setDone(true)
    } catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر حفظ الإجابات") } finally { setBusy(false) }
  }
  const set = (id: number, value: number | string) => setAnswers((a) => ({ ...a, [id]: value }))

  const shell = (children: React.ReactNode) => (
    <main dir="rtl" className="min-h-[100dvh] bg-gradient-to-b from-teal-50 to-white px-4 py-6 text-slate-800">
      <div className="mx-auto w-full max-w-lg">{children}</div>
    </main>
  )
  const message = (title: string, text: string) => shell(
    <div className="mt-16 grid place-items-center gap-3 rounded-3xl bg-white p-8 text-center shadow-sm">
      <CheckCircle2 className="h-14 w-14 text-teal-600" /><h1 className="text-xl font-bold">{title}</h1><p className="text-slate-500">{text}</p>
    </div>,
  )

  if (done || data?.state === "answered") return message("شكراً لك!", "وصلتنا إجاباتك — رأيك يساعدنا على تحسين خدماتنا")
  if (data?.state === "expired") return message("انتهت صلاحية الرابط", "شكراً لاهتمامك — يمكنك التواصل معنا مباشرة")
  if (!data) return shell(error ? <p className="mt-16 rounded-2xl bg-rose-50 p-6 text-center font-semibold text-rose-700">{error}</p> : <div className="mt-24 grid place-items-center"><Loader2 className="h-8 w-8 animate-spin text-teal-600" /></div>)
  if (data.state !== "open") return null

  return shell(
    <>
      <header className="mb-4 flex items-center gap-3">
        <div className="grid h-12 w-12 place-items-center rounded-2xl bg-teal-600 text-white"><HeartPulse className="h-6 w-6" /></div>
        <div><h1 className="text-xl font-bold">أهلاً {data.first_name}</h1><p className="text-sm text-slate-500">قيّم تجربتك{data.department ? ` في ${data.department}` : ""} — دقيقة واحدة</p></div>
      </header>
      <div className="grid gap-3">
        {data.questions.map((q) => (
          <section key={q.id} className="rounded-2xl bg-white p-4 shadow-sm">
            <p className="mb-3 font-semibold">{q.text}</p>
            {q.kind === "rating" && (
              <div className="grid grid-cols-5 gap-1.5">
                {FACES.map((face, index) => (
                  <button key={index} type="button" onClick={() => set(q.id, index + 1)} aria-label={String(index + 1)}
                    className={`grid h-14 place-items-center rounded-xl border-2 text-2xl transition ${answers[q.id] === index + 1 ? "border-teal-600 bg-teal-50" : "border-slate-100"}`}>{face}</button>
                ))}
              </div>
            )}
            {q.kind === "nps" && (
              <>
                <div className="grid grid-cols-11 gap-1" dir="ltr">
                  {Array.from({ length: 11 }, (_, n) => (
                    <button key={n} type="button" onClick={() => set(q.id, n)}
                      className={`h-10 rounded-lg border text-sm font-bold ${answers[q.id] === n ? (n >= 9 ? "border-emerald-600 bg-emerald-600 text-white" : n >= 7 ? "border-amber-500 bg-amber-500 text-white" : "border-rose-500 bg-rose-500 text-white") : "border-slate-200"}`}>{n}</button>
                  ))}
                </div>
                <div className="mt-1 flex justify-between text-[11px] text-slate-400"><span>بالتأكيد</span><span>مستبعد</span></div>
              </>
            )}
            {q.kind === "yesno" && (
              <div className="grid grid-cols-2 gap-2">
                {[[1, "نعم"], [0, "لا"]].map(([value, label]) => (
                  <button key={value} type="button" onClick={() => set(q.id, value as number)}
                    className={`h-11 rounded-xl border-2 font-bold ${answers[q.id] === value ? "border-teal-600 bg-teal-50 text-teal-700" : "border-slate-100"}`}>{label}</button>
                ))}
              </div>
            )}
            {q.kind === "text" && <textarea className="h-24 w-full rounded-xl border border-slate-200 p-3 text-base outline-none focus:border-teal-500" value={String(answers[q.id] ?? "")} onChange={(e) => set(q.id, e.target.value)} />}
          </section>
        ))}
      </div>
      {error && <p className="mt-3 rounded-xl bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700">{error}</p>}
      <button type="button" onClick={() => { if (!busy) void submit() }} className="mt-4 h-14 w-full rounded-2xl bg-teal-600 text-lg font-bold text-white shadow-lg shadow-teal-600/20 active:scale-[.99]">
        {busy ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : "إرسال التقييم"}
      </button>
    </>,
  )
}
