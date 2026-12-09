import { aluPricingBasis } from "@/lib/aluminium-shared"

// تسعير أسطر عرض سعر الألمنيوم وإجمالياته — مشترك بين الخادم (lib/aluminium-quotes.ts) والواجهة (حساب فوري قبل الحفظ)

export class QuotePriceError extends Error {}
const round = (value: number, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits
const num = (value: unknown, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? n : fallback }

/** وحدة القياس لكل قطعة حسب أساس التسعير */
export function measurePerUnit(line: { pricing_basis: string; quantity: number; area_m2: number; perimeter_lm: number; weight_kg: number }) {
  const qty = Math.max(num(line.quantity), 0.000001)
  switch (line.pricing_basis) {
    case "m2": return num(line.area_m2) / qty
    case "lm": return num(line.perimeter_lm) / qty
    case "kg": return num(line.weight_kg) / qty
    default: return 1
  }
}
/**
 * تسعير سطر: rate محدد ⇐ سعر القطعة = rate × مقياس القطعة (م²/م.ط/كغم/1)، وإلا ⇐ تكلفة القطعة × (1 + الهامش).
 * سطر إضافي (بلا فتحة): rate = سعر القطعة مباشرة.
 */
export function priceLine<T extends Record<string, any>>(line: T) {
  const quantity = Math.max(num(line.quantity, 1), 0)
  const basis = line.line_type === "extra" ? "unit" : aluPricingBasis(line.pricing_basis)
  const costTotal = num(line.cost_total)
  const unitCost = quantity ? costTotal / quantity : 0
  const measure = measurePerUnit({ pricing_basis: basis, quantity, area_m2: num(line.area_m2), perimeter_lm: num(line.perimeter_lm), weight_kg: num(line.weight_kg) })
  const rate = line.rate === null || line.rate === undefined || line.rate === "" ? null : num(line.rate)
  if (rate !== null && rate < 0) throw new QuotePriceError("السعر لا يكون سالباً")
  const margin = num(line.margin_percent)
  const unitPrice = rate !== null ? round(rate * measure, 4) : round(unitCost * (1 + margin / 100), 4)
  return {
    ...line, pricing_basis: basis, quantity, rate, margin_percent: margin, unit_price: unitPrice, line_total: round(unitPrice * quantity, 4),
    effective_rate: measure ? round(unitPrice / measure, 4) : unitPrice,
    effective_margin: unitCost ? round((unitPrice - unitCost) / unitCost * 100, 2) : null,
  }
}
/** إجماليات العرض: الأسطر + النقل + أخرى − الخصم (نسبة أو مبلغ) ثم الضريبة */
export function quoteTotals(header: Record<string, any>, lines: { line_total: number; cost_total: number }[]) {
  const linesTotal = round(lines.reduce((sum, line) => sum + num(line.line_total), 0), 4)
  const costTotal = round(lines.reduce((sum, line) => sum + num(line.cost_total), 0), 4)
  const gross = linesTotal + num(header.transport_amount) + num(header.other_amount)
  const discount = round(Math.min(gross, num(header.discount_amount) + gross * num(header.discount_percent) / 100), 4)
  const taxable = round(gross - discount, 4)
  const vat = round(taxable * num(header.vat_percent) / 100, 4)
  return { lines_total: linesTotal, cost_total: costTotal, discount_total: discount, taxable_total: taxable, vat_amount: vat, grand_total: round(taxable + vat, 4), profit: round(taxable - costTotal, 4) }
}

