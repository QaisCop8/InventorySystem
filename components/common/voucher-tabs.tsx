"use client"

import type { ComponentType, ReactNode } from "react"
import { TabsTrigger } from "@/components/ui/tabs"

// تبويبات السندات (2026-12-27): نص بخط سفلي بلون الهوية للفعّال، بلا حبوب ولا أيقونات ولا ظلال.
// مستخدمة في سند البضاعة، فاتورة المبيعات/التسليم، القيد، الإشعارات، وسند القبض/الصرف.
// لا تُضَف هنا حركة (animate-in) على اللوحات: التحويل أثناء الحركة يُدخل عنصر Wijmo المخفي
// (المتموضع بعيداً خارج الشاشة) في منطقة التمرير فيُزاح السند كله أفقياً.

export const voucherTabListClass =
  "flex h-auto flex-wrap justify-start gap-x-6 gap-y-0 rounded-none border-b border-border bg-transparent p-0"

export const voucherTabTriggerClass =
  "-mb-px gap-1.5 rounded-none border-b-2 border-transparent bg-transparent px-0.5 py-2 text-sm font-semibold text-muted-foreground shadow-none transition-colors hover:text-primary " +
  "data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none"

export function VoucherTabTrigger({
  value,
  count,
  dot,
  children,
}: {
  value: string
  /** لا تُعرض في التبويب البسيط */
  icon?: ComponentType<{ className?: string }>
  /** رقم صغير بجانب العنوان (مثل عدد الأصناف) */
  count?: number
  /** نقطة تنبيه (مثل وجود ملاحظة) */
  dot?: boolean
  children: ReactNode
}) {
  return (
    <TabsTrigger value={value} className={voucherTabTriggerClass}>
      {children}
      {count !== undefined && <span className="text-xs font-normal tabular-nums text-muted-foreground">{count}</span>}
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
    </TabsTrigger>
  )
}
