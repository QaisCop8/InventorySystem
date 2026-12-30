"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { tr, appDir } from "@/lib/i18n"

type Progress = { step: number; total: number; title: string }

/**
 * شركة تجريبية ببيانات جاهزة: عند أول دخول تُضاف البيانات على دفعات (app/api/demo/fill) خلف شاشة تقدّم، ثم يُعاد تحميل النظام.
 * الشركات الأخرى: فحص واحد فقط لكل متصفح ثم لا شيء.
 */
export function DemoFillGate() {
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState("")
  const running = useRef(false)

  const fill = useCallback(async () => {
    if (running.current) return
    running.current = true
    setError("")
    try {
      for (;;) {
        const response = await fetch("/api/demo/fill", { method: "POST" })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || tr("تعذر إضافة البيانات التجريبية"))
        if (data.done) { window.location.href = "/"; return }
        setProgress({ step: Number(data.step), total: Number(data.total), title: String(data.title || "") })
        // تبويب آخر ينفّذ الدفعة نفسها
        if (data.busy) await new Promise((resolve) => setTimeout(resolve, 2000))
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("تعذر إضافة البيانات التجريبية"))
    } finally {
      running.current = false
    }
  }, [])

  useEffect(() => {
    const company = sessionStorage.getItem("active_company_id") || localStorage.getItem("active_company_id") || ""
    const key = `demo-fill-checked:${company}`
    if (company && localStorage.getItem(key)) return
    fetch("/api/demo/fill")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!data) return
        if (!data.pending) { if (company) localStorage.setItem(key, "1"); return }
        setProgress({ step: Number(data.step), total: Number(data.total), title: String(data.title || "") })
        void fill()
      })
      .catch(() => undefined)
  }, [fill])

  if (!progress) return null
  const percent = progress.total ? Math.round((progress.step / progress.total) * 100) : 0
  return (
    <div dir={appDir()} role="dialog" aria-modal="true" aria-labelledby="demo-fill-title" className="fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto bg-background p-4">
      <div className="w-full max-w-md space-y-5">
        <div>
          <h1 id="demo-fill-title" className="text-xl font-bold text-foreground">{tr("نجهّز شركتك التجريبية")}</h1>
          <p className="mt-1.5 leading-7 text-muted-foreground">{tr("نضيف الأصناف والعملاء وحركات 30 يوماً. يستغرق ذلك دقيقة أو أكثر، فأبقِ الصفحة مفتوحة.")}</p>
        </div>
        <div>
          <div className="mb-2 flex items-baseline justify-between gap-3 font-bold text-foreground">
            <span aria-live="polite">{tr(progress.title)}</span>
            <span dir="ltr" className="tabular-nums">{percent}%</span>
          </div>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={tr("نجهّز شركتك التجريبية")} className="h-2.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${percent}%` }} />
          </div>
        </div>
        {error && (
          <div role="alert" className="space-y-3 rounded-lg border border-red-300 p-3 text-red-700 dark:text-red-300">
            <p>{tr(error)}</p>
            <button type="button" onClick={() => void fill()} className="rounded-md bg-primary px-4 py-2 font-bold text-primary-foreground">{tr("متابعة من حيث توقفت")}</button>
          </div>
        )}
      </div>
    </div>
  )
}
