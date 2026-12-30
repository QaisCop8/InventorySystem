import type { DemoKind } from "./state"

/**
 * جولة الشركة التجريبية: خطوات قصيرة يجرّب بها الزبون النظام وحده. كل خطوة تفتح شاشتها، وتكتمل عندما تحدث الحركة فعلاً في
 * قاعدة الشركة (app/api/demo/tour)؛ خطوات المشاهدة (view) تكتمل عند فتح شاشتها.
 */
export type TourStep = {
  id: string
  title: string
  /** قسم من componentMap في app/page.tsx، أو نافذة «ربح اليوم» في الشريط العلوي */
  section?: string
  dialog?: "daily-profit"
  view?: boolean
  how: string[]
}

const PROFIT: TourStep = { id: "profit", title: "شاهد ربح اليوم", dialog: "daily-profit", view: true, how: ["تظهر المبيعات والتكلفة والمصاريف وصافي الربح حتى هذه اللحظة", "الزر نفسه موجود دائماً في الشريط العلوي"] }

const STEPS: Record<DemoKind, TourStep[]> = {
  supermarket: [
    { id: "sale", title: "سجّل عملية بيع", section: "pos-cashier", how: ["افتح العهدة بأي مبلغ ثم اضغط «موافق F3»", "اختر صنفاً أو أكثر", "اضغط «الدفع والحفظ» ثم «تأكيد الدفع F3»"] },
    { id: "purchase", title: "أدخل فاتورة مشتريات", section: "purchase-invoices", how: ["اضغط «جديد» واختر أحد الموردين", "أضف صنفاً مع الكمية والسعر", "احفظ الفاتورة واعتمدها، فتزيد كمية الصنف في المخزن"] },
    { id: "receipt", title: "اقبض دفعة من زبون", section: "receipt-vouchers", how: ["اضغط «جديد» واختر زبوناً عليه رصيد", "أدخل المبلغ النقدي", "احفظ السند واعتمده، فينقص ما على الزبون"] },
    { id: "stock", title: "اعرف ما أوشك على النفاد", section: "product-reports", view: true, how: ["يعرض التقرير كميات الأصناف وما وصل إلى الحد الأدنى"] },
    PROFIT,
  ],
  restaurant: [
    { id: "kitchen", title: "أرسل طلباً إلى المطبخ", section: "restaurant-pos", how: ["اختر طاولة فارغة واضغط «فتح الطاولة»", "اختر الأطباق", "اضغط «إرسال للمطبخ»"] },
    { id: "ready", title: "جهّز الطلب في المطبخ", section: "restaurant-kitchen", how: ["تظهر الطلبات المرسلة بترتيب وصولها", "اضغط «تم» على طلب، فيظهر جاهزاً في الصالة"] },
    { id: "pay", title: "حصّل حساب طاولة", section: "restaurant-pos", how: ["افتح طاولة عليها طلب واضغط «دفع الحساب»", "إن طُلبت العهدة فافتحها بأي مبلغ", "أكّد الدفع، فتُحفظ الفاتورة وتفرغ الطاولة"] },
    { id: "monitor", title: "راقب ما يحدث في المطعم", section: "restaurant-monitor-report", view: true, how: ["يعرض التقرير كل طلب ومن فتحه أو عدّله أو ألغى منه"] },
    PROFIT,
  ],
}

export const tourSteps = (kind: DemoKind): TourStep[] => STEPS[kind]
export type TourStatus = { active: false; pending?: boolean } | { active: true; kind: DemoKind; done: string[] }
/** حدث يفتح نافذة «ربح اليوم» (components/header.tsx) */
export const OPEN_DAILY_PROFIT = "OPEN_DAILY_PROFIT"
