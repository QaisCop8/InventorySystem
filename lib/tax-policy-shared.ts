// سياسة التعامل مع الضريبة — الأنواع والقواعد المشتركة بين الشاشة والخادم (الخادم: lib/tax-policy.ts).

export type TaxClass = 1 | 2 | 3 // نفس تصنيف السند: ضريبية / معفاه / صفرية (lib/tax-reports.ts VAT_CLASSIFICATIONS)
export type TaxPolicyRuleKind = "customer" | "item_group"
export type TaxPolicyRule = { kind: TaxPolicyRuleKind; ref_id: number; classification: TaxClass; name?: string; code?: string }

export type TaxPolicy = {
  id: number
  name: string
  branch_id: number | null
  start_date: string
  end_date: string | null
  vat_rate: number
  vat_rate_clearing: number | null
  /** النسبة العامة وقت الحفظ: الأصناف المعرّفة بها تأخذ نسبة السياسة (الضريبة على مستوى الصنف) */
  standard_rate: number
  apply_to_unclassified: boolean
  default_classification: TaxClass
  prices_include_vat: boolean | null
  vat_rounding: "voucher" | "line"
  sales_tax_account_id: number | null
  purchase_tax_account_id: number | null
  lock_rate: boolean
  require_tax_number_clearing: boolean
  require_tax_number_above: number | null
  is_active: boolean
  note: string
  rules: TaxPolicyRule[]
}

/** السندات التي تأخذ ضريبة: فاتورة/إرسالية/مرتجع مبيعات ومشتريات (لا إرسالية برسم البيع) */
export const TAX_POLICY_VCH_TYPES: readonly number[] = [12, 13, 16, 17, 18, 19]
export const TAX_POLICY_SALES_VCH_TYPES: readonly number[] = [12, 13, 16]

/** سياستان نشطتان لنفس الفرع (أو لكل الفروع) لا تتداخل فترتاهما */
export const policiesOverlap = (a: Pick<TaxPolicy, "branch_id" | "start_date" | "end_date">, b: Pick<TaxPolicy, "branch_id" | "start_date" | "end_date">) =>
  (a.branch_id ?? 0) === (b.branch_id ?? 0) && a.start_date <= (b.end_date || "9999-12-31") && b.start_date <= (a.end_date || "9999-12-31")

/** ما تحتاجه شاشة السند من السياسة (GET /api/tax-policy/resolve) */
export type ResolvedTaxPolicy = {
  id: number
  name: string
  vat_rate: number
  vat_rate_clearing: number | null
  classification: TaxClass
  prices_include_vat: boolean | null
  round_lines: boolean
  lock_rate: boolean
  tax_account: { id: number; code: string; name: string } | null
}
