"use client"

import { openSectionInNewTab } from "@/lib/new-tab-handoff"

// زر «+» بجانب القوائم المنسدلة في الملفات (الأصناف، العملاء…): يفتح شاشة التعريف في تبويب متصفح جديد،
// وعند العودة للتبويب الأصلي تُعاد قراءة القائمة ويُختار العنصر الجديد تلقائياً (components/common/FocusDropdown).
// التعريفات الأساسية (components/settings/definitions.tsx) تفتح على البطاقة الصحيحة ونموذج الإضافة مفتوح
// عبر definitions_focus.

export type LookupAddTarget = { section: string; focus?: string; title: string }

export const LOOKUP_TARGETS = {
  unit: { section: "definitions", focus: "units", title: "الوحدات" },
  price_category: { section: "definitions", focus: "prices", title: "فئات الأسعار" },
  product_category: { section: "definitions", focus: "product_categories", title: "تصنيفات الأصناف" },
  customer_category: { section: "definitions", focus: "customer_categories", title: "تصنيفات العملاء" },
  supplier_category: { section: "definitions", focus: "supplier_categories", title: "تصنيفات الموردين" },
  city: { section: "definitions", focus: "cities", title: "المدن" },
  tax_classification: { section: "definitions", focus: "tax_classifications", title: "التصنيف الضريبي" },
  cost_center: { section: "definitions", focus: "cost_centers", title: "مراكز التكلفة" },
  item_group: { section: "product-groups", title: "مجموعات الأصناف" },
  brand_type: { section: "brand-types", title: "أنواع العلامات التجارية" },
  brand: { section: "brands", title: "العلامات التجارية" },
  warehouse: { section: "warehouses", title: "المستودعات" },
  supplier: { section: "suppliers", title: "الموردين" },
  salesman: { section: "salesmen", title: "المندوبين" },
  currency: { section: "exchange-rates", title: "العملات" },
} satisfies Record<string, LookupAddTarget>

export type LookupKind = keyof typeof LOOKUP_TARGETS

export function openLookupAdd(target: LookupAddTarget) {
  // بيانات مرة واحدة دائماً: تنقل جلسة الشركة للتبويب الجديد (وإلا يطلب اختيار الشركة)
  openSectionInNewTab(target.section, { lookup_add: target.section, ...(target.focus ? { definitions_focus: target.focus } : {}) })
}

/**
 * للقوائم التي ليست Dropdown (أعمدة الشبكات مثل وحدة الصنف وفئة السعر): يفتح شاشة التعريف ثم يستدعي refresh
 * عند العودة للتبويب (focus/visibilitychange) — مرة لكل عودة خلال 15 دقيقة.
 */
let stopGridWatch: (() => void) | null = null
export function openLookupAddAndRefresh(target: LookupAddTarget, refresh: () => unknown) {
  openLookupAdd(target)
  stopGridWatch?.()
  stopGridWatch = watchReturn(refresh)
}

export function watchReturn(refresh: () => unknown, ttlMs = 15 * 60_000) {
  const until = Date.now() + ttlMs
  const onBack = () => {
    if (document.visibilityState !== "visible") return
    if (Date.now() > until) { stop(); return }
    void refresh()
  }
  const stop = () => {
    window.removeEventListener("focus", onBack)
    document.removeEventListener("visibilitychange", onBack)
  }
  window.addEventListener("focus", onBack)
  document.addEventListener("visibilitychange", onBack)
  return stop
}
