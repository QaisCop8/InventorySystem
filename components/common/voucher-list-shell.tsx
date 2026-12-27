"use client"

import type { ReactNode } from "react"
import { Plus, type LucideIcon } from "lucide-react"
import "./voucher-list-theme.css"

// قوالب صفحات قوائم الحركات (فواتير، إرساليات، سندات قبض/صرف/قيد، إشعارات، سندات المخزون) وصفحات الملفات:
// رأس بسيط (عنوان + سطر التصنيف/التاريخ/الوصف + الأزرار، F5 للإضافة) وشريط مؤشرات بفواصل رفيعة (2026-12-27).
// بطاقات البحث والجدول تُنسَّق عبر .voucher-list-page في voucher-list-theme.css.

export function VoucherListHero({ title, subtitle, addLabel, onNew, category = "الحركات", actions, addDisabled = false }: {
  title: ReactNode
  subtitle?: ReactNode
  /** زر الإضافة (F5) — يُحذف لشاشة بلا إضافة (مثل تخطيط المشتريات) وتكفي `actions` */
  addLabel?: ReactNode
  onNew?: () => void
  /** أيقونة الشاشة — لا تُعرض في الرأس البسيط */
  icon?: LucideIcon
  /** النص الصغير تحت العنوان (الحركات / الملفات…) */
  category?: ReactNode
  /** أزرار إضافية بجانب زر الإضافة (مثل الاستيراد) */
  actions?: ReactNode
  addDisabled?: boolean
}) {
  const today = new Date().toLocaleDateString(typeof document !== "undefined" && document.documentElement.dir === "ltr" ? "en-GB" : "ar-u-nu-latn", { weekday: "long", day: "numeric", month: "long" })
  return (
    <header className="horizon-hero shrink-0">
      <div className="horizon-heading">
        <h1 className="horizon-title">{title}</h1>
        <div className="horizon-sub">
          <span>{category}</span>
          <span>{today}</span>
          {subtitle && <span>{subtitle}</span>}
        </div>
      </div>
      <div className="horizon-actions">
        {actions}
        {onNew && <button type="button" data-hotkey-new onClick={onNew} disabled={addDisabled} className="horizon-add">
          <Plus className="h-4 w-4" />
          {addLabel}
          <kbd dir="ltr">F5</kbd>
        </button>}
      </div>
    </header>
  )
}

/** شريط المؤشرات: أرقام متجاورة بفواصل رفيعة بلا صناديق ولا أيقونات */
export function VoucherStats({ stats }: { stats: { label: ReactNode; value: ReactNode; hint?: ReactNode; danger?: boolean }[] }) {
  return (
    <dl className="stat-strip" data-count={Math.min(stats.length, 6)}>
      {stats.map((stat, index) => (
        <div key={index}>
          <dt>{stat.label}</dt>
          <dd data-danger={stat.danger || undefined}><span dir="ltr">{stat.value}</span></dd>
          {stat.hint && <dd className="stat-hint">{stat.hint}</dd>}
        </div>
      ))}
    </dl>
  )
}
