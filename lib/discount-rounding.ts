// تقريب خصم الفاتورة (2026-12-15، طلب المستخدم): عند إدخال نسبة خصم على الفاتورة في الكاشير أو المطعم يُقرَّب
// الإجمالي بعد الخصم لخانة عشرية واحدة (نصف للأعلى): 31 − 5% = 29.45 → 29.5، ويتعدّل مبلغ الخصم بالفرق (1.55 → 1.5).
// الخادم يستقبل «النسبة الفعلية» = مبلغ الخصم المعدّل ÷ قيمة الأسطر، فيطابق مجموع الفاتورة ما رآه الكاشير.

export const roundHalfUp1 = (value: number) => Math.round(value * 10 + 1e-9) / 10

/**
 * مبلغ خصم نسبة على الفاتورة بعد تقريب الإجمالي لخانة عشرية.
 * subtotal: قيمة الأسطر بعد خصم الأصناف والحملات، otherDiscounts: خصومات أخرى على الفاتورة (حملة/بطاقة خصم).
 */
export function roundedPercentDiscount(subtotal: number, percent: number, otherDiscounts = 0) {
  const base = Number(subtotal) || 0
  const rate = Number(percent) || 0
  if (rate <= 0 || base <= 0) return 0
  const raw = (base * rate) / 100
  const other = Number(otherDiscounts) || 0
  const discount = base - other - roundHalfUp1(base - raw - other)
  return Math.round(Math.min(base, Math.max(0, discount)) * 1e6) / 1e6
}

/** النسبة الفعلية المرسلة للخادم (discount_value) لمبلغ خصم معدّل */
export const effectiveDiscountPercent = (subtotal: number, discount: number, fallback: number) =>
  subtotal > 0 ? Math.round((discount / subtotal) * 100 * 1e6) / 1e6 : fallback
