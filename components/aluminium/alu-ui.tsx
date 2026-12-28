"use client"

import { useLayoutEffect, useRef, type ReactNode } from "react"
import { Check, Search, X, type LucideIcon } from "lucide-react"
import { tr } from "@/lib/i18n"
import { Input } from "@/components/ui/input"
import "./alu-ui.css"

// مكوّنات التصميم الموحّد لشاشات الألمنيوم (2026-12-09، معاينة معتمدة من المستخدم):
// بطاقات مؤشرات + شريط بحث وفلاتر في بطاقة واحدة + جدول بترويسة فاتحة يتحول لبطاقات على الموبايل
// + أقسام نماذج بعنوان + مسار مراحل. الألوان من رموز النظام (--primary) — خيار A.

export type AluTone = "primary" | "amber" | "teal" | "rose" | "violet" | "sky" | "emerald" | "slate" | "orange" | "zinc"

const TONE_VAR: Record<AluTone, string> = {
  primary: "var(--primary)", amber: "#b45309", teal: "var(--color-emerald-700)", rose: "#be123c", violet: "#475569",
  sky: "#64748b", emerald: "var(--color-emerald-700)", slate: "#475569", orange: "#b45309", zinc: "#52525b",
}
export const aluToneColor = (tone: string | undefined) => TONE_VAR[(tone as AluTone)] || TONE_VAR.slate

/** صفحة الألمنيوم: حشوة متجاوبة + ارتفاع كامل */
export function AluPage({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`alu-page flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4 ${className}`}>{children}</div>
}

/** بطاقات المؤشرات أعلى الصفحة */
export function AluKpis({ items }: { items: { label: ReactNode; value: ReactNode; icon: LucideIcon; tone?: AluTone; hint?: ReactNode; onClick?: () => void }[] }) {
  return (
    <div className={`grid shrink-0 grid-cols-2 gap-2 sm:gap-3 ${items.length >= 4 ? "lg:grid-cols-4" : items.length === 3 ? "lg:grid-cols-3" : ""}`}>
      {items.map((item, index) => {
        const Icon = item.icon
        const Tag = item.onClick ? "button" : "div"
        return (
          <Tag key={index} type={item.onClick ? "button" : undefined} onClick={item.onClick} className="alu-kpi text-start" style={{ ["--c" as string]: aluToneColor(item.tone || "primary") }}>
            <div className="min-w-0">
              <p className="truncate text-[11.5px] font-semibold text-muted-foreground">{item.label}</p>
              <p className="mt-0.5 truncate text-lg font-extrabold leading-tight tabular-nums sm:text-[1.35rem]" dir="ltr">{item.value}</p>
              {item.hint && <p className="truncate text-[11px] text-muted-foreground">{item.hint}</p>}
            </div>
            <span className="alu-kpi-icon"><Icon className="h-[18px] w-[18px]" /></span>
          </Tag>
        )
      })}
    </div>
  )
}

/** شريط البحث والفلاتر (بطاقة واحدة) */
export function AluFilterBar({ search, onSearch, placeholder, children, end }: {
  search?: string
  onSearch?: (value: string) => void
  placeholder?: string
  /** فلاتر إضافية (AluSegments أو قوائم) */
  children?: ReactNode
  /** عناصر في نهاية الشريط */
  end?: ReactNode
}) {
  return (
    <div className="alu-bar flex shrink-0 flex-col gap-2 lg:flex-row lg:items-center">
      {onSearch && (
        <div className="relative w-full lg:w-80 lg:shrink-0">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search || ""} onChange={(event) => onSearch(event.target.value)} placeholder={placeholder || tr("بحث...")} className="h-10 rounded-lg ps-9 pe-9" />
          {search && <button type="button" onClick={() => onSearch("")} className="absolute end-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted" aria-label={tr("مسح")}><X className="h-3.5 w-3.5" /></button>}
        </div>
      )}
      {children && <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>}
      {end && <div className="flex flex-wrap items-center gap-2 lg:ms-auto">{end}</div>}
    </div>
  )
}

/** فلاتر مقطعية بعدّاد (الحالات…) — شريط أفقي قابل للسحب على الشاشات الصغيرة */
export function AluSegments<T extends string>({ options, value, onChange }: { options: { value: T; label: ReactNode; count?: number }[]; value: T; onChange: (value: T) => void }) {
  return (
    <div className="alu-seg" role="tablist">
      {options.map((option) => (
        <button key={option.value} type="button" role="tab" aria-selected={value === option.value} onClick={() => onChange(option.value)} className={value === option.value ? "on" : ""}>
          {option.label}
          {option.count !== undefined && <em>{option.count}</em>}
        </button>
      ))}
    </div>
  )
}

/**
 * غلاف جدول القوائم: ترويسة فاتحة ثابتة، وعلى الشاشات الصغيرة (< 768px) يتحول كل صف لبطاقة —
 * عنوان كل خلية يُنسخ تلقائياً من ترويسة عمودها (data-label) فلا حاجة لتعديل الخلايا.
 * خلية بصنف alu-cell-actions تُعرض كشريط أزرار، وalu-cell-hide-mobile تُخفى على الموبايل.
 */
export function AluTable({ children, footer, className = "" }: { children: ReactNode; footer?: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const label = () => {
      root.querySelectorAll("table").forEach((table) => {
        const heads = Array.from(table.querySelectorAll(":scope > thead > tr:last-child > th")).map((th) => (th.textContent || "").trim())
        table.querySelectorAll(":scope > tbody > tr").forEach((row) => {
          let col = 0
          Array.from(row.children).forEach((cell) => {
            const text = heads[col] || ""
            if (cell.getAttribute("data-label") !== text) cell.setAttribute("data-label", text)
            col += Number((cell as HTMLTableCellElement).colSpan || 1)
          })
        })
      })
    }
    label()
    const observer = new MutationObserver(label)
    observer.observe(root, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={ref} className={`alu-table ${className}`}>
      <div className="alu-table-scroll">{children}</div>
      {footer && <div className="alu-table-foot">{footer}</div>}
    </div>
  )
}

/** حالة فارغة */
export function AluEmpty({ icon: Icon, text, action }: { icon: LucideIcon; text: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-card/60 p-6 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="h-6 w-6" /></span>
      <p className="text-sm text-muted-foreground">{text}</p>
      {action}
    </div>
  )
}

/** شارة حالة بنقطة ولون */
export function AluPill({ tone, children }: { tone?: string; children: ReactNode }) {
  return <span className="alu-pill" style={{ ["--c" as string]: aluToneColor(tone) }}>{children}</span>
}

/** قسم داخل نموذج: عنوان بخط جانبي + محتوى */
export function AluSection({ title, icon: Icon, actions, children, className = "" }: { title: ReactNode; icon?: LucideIcon; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`alu-section ${className}`}>
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="alu-section-title">{Icon && <Icon className="h-4 w-4 text-primary" />}{title}</h3>
        {actions && <div className="ms-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </section>
  )
}

/** صف مفتاح/قيمة لملخص جانبي */
export function AluKv({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div className="alu-kv"><span>{label}</span><b>{children}</b></div>
}

/** مسار مراحل (مشروع/أمر عمل…) — على الموبايل شرائط فقط */
export function AluSteps({ steps, current, muted = false }: { steps: { value: string; label: ReactNode }[]; current: string; muted?: boolean }) {
  const index = steps.findIndex((step) => step.value === current)
  return (
    <ol className={`alu-steps ${muted ? "is-muted" : ""}`} aria-label={tr("المراحل")}>
      {steps.map((step, position) => {
        // المرحلة الأخيرة (منجز/محوَّل/منتهي) تُعرض مكتملة لا «حالية»
        const state = index < 0 ? "" : position < index || (position === index && index === steps.length - 1) ? "done" : position === index ? "cur" : ""
        return (
          <li key={step.value} className={state} aria-current={state === "cur" ? "step" : undefined}>
            <span className="alu-step-dot">{state === "done" ? <Check className="h-3.5 w-3.5" /> : position + 1}</span>
            <span className="alu-step-label">{step.label}</span>
          </li>
        )
      })}
    </ol>
  )
}

/** تبويبات النوافذ: خط سفلي على الشاشة الكبيرة، حبوب قابلة للسحب على الموبايل */
export function AluTabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: ReactNode; icon?: LucideIcon; count?: number; disabled?: boolean; title?: string }[]; value: T; onChange: (value: T) => void }) {
  return (
    <div className="alu-tabs" role="tablist">
      {tabs.map((tab) => {
        const Icon = tab.icon
        return (
          <button key={tab.key} type="button" role="tab" aria-selected={value === tab.key} disabled={tab.disabled} title={tab.title} onClick={() => onChange(tab.key)} className={value === tab.key ? "on" : ""}>
            {Icon && <Icon className="h-4 w-4" />}{tab.label}
            {tab.count ? <em>{tab.count}</em> : null}
          </button>
        )
      })}
    </div>
  )
}

/** أصناف نافذة التحرير: شبه ملء الشاشة على الكبيرة، ملء كامل على الموبايل */
export const ALU_DIALOG_CLASS = "alu-dialog flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-7xl flex-col gap-0 overflow-hidden rounded-xl p-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:rounded-none"

/** رأس نافذة التحرير: أيقونة + عنوان + رمز + شارات */
export function AluDialogHead({ icon: Icon, title, code, meta, badges }: { icon: LucideIcon; title: ReactNode; code?: ReactNode; meta?: ReactNode; badges?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="alu-head-icon"><Icon className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-base font-bold sm:text-lg">{title}</span>
          {code && <span className="alu-code text-sm">{code}</span>}
          {badges}
        </div>
        {meta && <div className="truncate text-xs text-muted-foreground">{meta}</div>}
      </div>
    </div>
  )
}

/** إشعار علوي مؤقت */
export function AluNotice({ text }: { text: string }) {
  if (!text) return null
  return <div role="status" className="fixed inset-x-0 top-4 z-[5000] mx-auto w-fit max-w-[90vw] rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 shadow-xl dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{text}</div>
}
