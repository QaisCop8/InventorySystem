// التقارير الضريبية — تعريف مشترك بين الخادم (app/api/reports/tax) والواجهة والقائمة والصلاحيات.

export const TAX_REPORTS = {
  calculation: { section: "tax-calculation-report", title: "تقرير كشف احتساب الضريبة" },
  sales: { section: "tax-sales-statement-report", title: "كشف المبيعات الضريبية" },
  purchases: { section: "tax-purchases-statement-report", title: "كشف المشتريات الضريبية" },
  "sales-purchases": { section: "tax-sales-purchases-report", title: "تقرير المبيعات والمشتريات الضريبية" },
  "maqasa-sales": { section: "tax-maqasa-sales-report", title: "تقرير مبيعات المقاصة" },
  "maqasa-purchases": { section: "tax-maqasa-purchases-report", title: "تقرير مشتريات المقاصة" },
} as const

export type TaxReportKind = keyof typeof TAX_REPORTS
export const TAX_REPORT_KINDS = Object.keys(TAX_REPORTS) as TaxReportKind[]

// قيم حقول تبويب "الضريبة" في السندات (components/sales/unified-sales-delivery.tsx)
export const VAT_CLASSIFICATIONS: Record<number, string> = { 1: "ضريبية", 2: "معفاه", 3: "صفرية" }
export const TAX_ANALYSIS_REPORT = { section: "tax-analysis-report", title: "تقرير الضريبة تحليلي" } as const
export const INVOICE_TYPES: Record<number, string> = { 1: "للتجارة", 2: "خدمات", 3: "أصول" }

/**
 * تقسيم مبلغ السند إلى صافٍ وضريبة ومعفى — قاعدة واحدة للكشوف الضريبية (app/api/reports/tax) وللتقرير التحليلي (lib/tax-analysis.ts) حتى لا يختلف رقم بينهما. عمود vat الصريح يُعتمد محوَّلاً بنسبة تحويل المبلغ، وإلا يُشتق من النسبة.
 */
export function splitVoucherTax(row: { amount: unknown; source_amount: unknown; source_vat: unknown; vat_percent: unknown; classification: unknown }) {
  const total = Number(row.amount) || 0
  const percent = Number(row.vat_percent) || 0
  const classification = Number(row.classification) || 1
  const ratio = Number(row.source_amount) ? total / Number(row.source_amount) : 1
  const explicitVat = Number(row.source_vat) > 0 ? Number(row.source_vat) * ratio : null
  const taxable = classification === 1 && (percent > 0 || (explicitVat ?? 0) > 0)
  const vat = !taxable ? 0 : explicitVat ?? total - total / (1 + percent / 100)
  return { total, percent, classification, taxable, vat, net: total - vat }
}

export const MAQASA_CODES: Record<number, string> = { 1: "تجارية", 2: "أصول", 3: "خدمات" }
