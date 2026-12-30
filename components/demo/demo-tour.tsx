"use client"

import { useCallback, useEffect, useState } from "react"
import { Check, ListChecks, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { appDir, tr } from "@/lib/i18n"
import { OPEN_DAILY_PROFIT, tourSteps, type TourStatus, type TourStep } from "@/lib/demo/tour"

type ActiveTour = Extract<TourStatus, { active: true }>
const POLL_MS = 15_000

/**
 * جولة الشركة التجريبية (lib/demo/tour.ts): لسان على حافة الشاشة يفتح قائمة خطوات قصيرة، وكل خطوة تفتح شاشتها.
 * يبقى اللسان في منتصف الحافة لأنه المكان الوحيد الذي لا يغطي أزرار الكاشير والمطعم والسندات.
 */
export function DemoTour({ onOpen }: { onOpen: (section: string) => void }) {
  const [tour, setTour] = useState<ActiveTour | null>(null)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState("")

  const apply = useCallback((status: TourStatus | null) => { if (status) setTour(status.active ? status : null) }, [])
  const refresh = useCallback(async () => {
    const response = await fetch("/api/demo/tour", { cache: "no-store" }).catch(() => null)
    const status: TourStatus | null = response?.ok ? await response.json().catch(() => null) : null
    apply(status)
    return status
  }, [apply])

  useEffect(() => {
    const company = sessionStorage.getItem("active_company_id") || localStorage.getItem("active_company_id") || ""
    const key = `demo-tour:${company}`
    // شركة عادية: فحص واحد لكل متصفح ثم لا شيء
    if (company && localStorage.getItem(key) === "off") return
    void refresh().then((status) => {
      if (!status) return
      if (!status.active) { if (company && !status.pending) localStorage.setItem(key, "off"); return }
      // تُفتح القائمة وحدها أول مرة فقط
      if (localStorage.getItem(key) !== "opened") { localStorage.setItem(key, "opened"); setOpen(true) }
    })
  }, [refresh])

  const steps = tour ? tourSteps(tour.kind) : []
  const finished = Boolean(tour) && steps.every((step) => tour!.done.includes(step.id))
  const waiting = Boolean(tour) && !finished
  useEffect(() => {
    if (!waiting) return
    const check = () => { if (document.visibilityState === "visible") void refresh() }
    const timer = window.setInterval(check, POLL_MS)
    return () => window.clearInterval(timer)
  }, [waiting, refresh])

  if (!tour) return null

  const send = async (body: Record<string, string>) => {
    const response = await fetch("/api/demo/tour", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
    if (response?.ok) apply(await response.json().catch(() => null))
  }
  const start = (step: TourStep) => {
    setSelected(step.id)
    if (step.dialog) window.dispatchEvent(new Event(OPEN_DAILY_PROFIT))
    else if (step.section) onOpen(step.section)
    if (step.view) void send({ action: "seen", step: step.id })
    // على الجوال تغطي القائمة الشاشة التي فُتحت
    if (step.dialog || window.innerWidth < 768) setOpen(false)
  }

  const next = steps.find((step) => !tour.done.includes(step.id))
  const current = steps.some((step) => step.id === selected) ? selected : next?.id || ""
  const progress = `${tour.done.length}/${steps.length}`

  if (!open) {
    return (
      <button type="button" dir={appDir()} onClick={() => { setOpen(true); void refresh() }} aria-label={tr("جرّب النظام خطوة بخطوة")}
        className="fixed end-0 top-1/2 z-[45] flex -translate-y-1/2 flex-col items-center gap-1.5 rounded-s-lg bg-primary px-1.5 py-3 text-primary-foreground shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring print:hidden">
        <ListChecks className="h-4 w-4" aria-hidden="true" />
        <span className="text-sm font-bold [writing-mode:vertical-rl]">{tr("جرّب النظام")}</span>
        <span dir="ltr" className="text-xs font-bold tabular-nums">{progress}</span>
      </button>
    )
  }

  return (
    <aside dir={appDir()} aria-labelledby="demo-tour-title" className="fixed end-3 top-1/2 z-[45] flex max-h-[calc(100dvh-1.5rem)] w-[min(20rem,calc(100vw-1.5rem))] -translate-y-1/2 flex-col rounded-xl border bg-card text-card-foreground shadow-lg print:hidden">
      <header className="flex shrink-0 items-start gap-3 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 id="demo-tour-title" className="text-base font-bold">{finished ? tr("أكملت التجربة") : tr("جرّب النظام خطوة بخطوة")}</h2>
          <p className="text-sm text-muted-foreground" aria-live="polite">{tr("{0} من {1}", tour.done.length, steps.length)}</p>
        </div>
        <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => setOpen(false)} aria-label={tr("إغلاق")}><X className="h-4 w-4" /></Button>
      </header>

      <ol className="min-h-0 flex-1 overflow-y-auto p-2">
        {steps.map((step, index) => {
          const done = tour.done.includes(step.id)
          const expanded = step.id === current
          return (
            <li key={step.id} className={expanded ? "rounded-lg bg-muted/60" : undefined}>
              <button type="button" aria-expanded={expanded} onClick={() => setSelected(step.id)} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-start hover:bg-muted">
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums ${done ? "border-primary bg-primary text-primary-foreground" : ""}`}>
                  {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
                </span>
                <span className="flex-1 font-bold">{tr(step.title)}</span>
                {done && <span className="sr-only">{tr("تمت")}</span>}
              </button>
              {expanded && (
                <div className="space-y-2.5 pb-3 pe-3 ps-11">
                  <ul className="list-disc space-y-1 ps-4 text-sm leading-6 text-muted-foreground">
                    {step.how.map((line) => <li key={line}>{tr(line)}</li>)}
                  </ul>
                  <Button type="button" size="sm" variant={done ? "outline" : "default"} onClick={() => start(step)}>{tr("افتح الشاشة")}</Button>
                </div>
              )}
            </li>
          )
        })}
      </ol>

      <footer className="shrink-0 space-y-2 border-t px-4 py-3 text-sm">
        {finished && (
          <>
            <p className="leading-6">{tr("أعجبك النظام؟ أفرغ البيانات التجريبية من «شركاتي» وابدأ العمل في الشركة نفسها.")}</p>
            <Button type="button" size="sm" onClick={() => { window.location.href = "/management/companies" }}>{tr("الانتقال إلى شركاتي")}</Button>
          </>
        )}
        <button type="button" onClick={() => void send({ action: "dismiss" })} className="block font-bold text-muted-foreground underline-offset-4 hover:underline">{tr("إخفاء هذه القائمة نهائياً")}</button>
      </footer>
    </aside>
  )
}
