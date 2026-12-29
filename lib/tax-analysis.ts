import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { reportAmountSql } from "@/lib/report-currency"
import { splitVoucherTax, VAT_CLASSIFICATIONS } from "@/lib/tax-reports"
import { loadDiscountBonusLines } from "@/lib/discount-bonus-report"

// ─────────────────────────────────────────────────────────────────────────────
// تقرير الضريبة تحليلي: مراجعة داخلية لمبيعات الفترة — قراءة فقط من السندات والقيود.
// • كل فواتير ومرتجعات الفترة (معتمدة وغير معتمدة) داخلة في الإجمالي دائماً؛ لا فلتر ولا إعداد يُخرج فاتورة منه،
//   والملغاة تُعرض منفصلة. نفس قاعدة الكشوف الضريبية (splitVoucherTax) فلا يختلف رقم بينهما.
// • المبلغ المستهدف رقم للمقارنة فقط: لا يغيّر أي تقرير ولا يختار فواتير.
// ─────────────────────────────────────────────────────────────────────────────

const SALES = 12, SALES_RETURN = 16, CREDIT_NOTE = 6, DEBIT_NOTE = 7
const TYPES = [SALES, SALES_RETURN, CREDIT_NOTE, DEBIT_NOTE]
export const TAX_ANALYSIS_TYPE_NAMES: Record<number, string> = { [SALES]: "فاتورة مبيعات", [SALES_RETURN]: "مرتجع مبيعات", [CREDIT_NOTE]: "إشعار دائن", [DEBIT_NOTE]: "إشعار مدين" }
// أنواع أسطر القيد في السندات: 5 الطرف (زبون/صندوق)، 7 الضريبة
const PARTY_LINE = 5, TAX_LINE = 7
const TOLERANCE = 0.05

const round = (value: unknown) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100
export class TaxAnalysisError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export const ensureTaxAnalysisTables = () => runSchemaOnce("lib/tax-analysis.ts#tables-v1", async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS sales_review_targets_tbl (
      id SERIAL PRIMARY KEY,
      from_date DATE NOT NULL,
      to_date DATE NOT NULL,
      branch_id INTEGER,
      currency_id INTEGER NOT NULL,
      basis VARCHAR(5) NOT NULL DEFAULT 'net',
      target_amount NUMERIC(18, 3) NOT NULL,
      notes TEXT,
      deleted BOOLEAN NOT NULL DEFAULT false,
      created_by VARCHAR(80),
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_by VARCHAR(80),
      updated_at TIMESTAMPTZ
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS sales_review_targets_log_tbl (
      id BIGSERIAL PRIMARY KEY,
      target_id INTEGER,
      action VARCHAR(20) NOT NULL,
      old_value JSONB,
      new_value JSONB,
      user_id VARCHAR(80),
      user_name VARCHAR(200),
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `
})

export type TaxAnalysisFilters = { from: string; to: string; branchIds: number[]; currencyId: number; baseId: number; compare: "none" | "previous" | "year" }

const branchCondition = (ids: number[], alias = "vh") => sql.unsafe(ids.length ? `${alias}.branch_id = ANY(ARRAY[${ids.join(",")}]::int[])` : "TRUE")

type Level = "error" | "warning" | "info"
type Finding = { check: string; id: number | null; vch_type: number | null; vch_code: string; vch_date: string; customer_name: string; amount: number | null; detail: string; detail_args?: string[]; user_name?: string }
// ترتيب العرض: الأخطر أولاً
const CHECKS: { key: string; level: Level; title: string }[] = [
  { key: "no_journal", level: "error", title: "سندات بلا قيد محاسبي" },
  { key: "unbalanced", level: "error", title: "قيود غير متوازنة" },
  { key: "amount_mismatch", level: "error", title: "مبلغ السند يختلف عن قيده" },
  { key: "vat_mismatch", level: "error", title: "ضريبة السند تختلف عن قيده" },
  { key: "duplicate_code", level: "error", title: "رقم سند مكرر" },
  { key: "missing_numbers", level: "warning", title: "أرقام ناقصة في التسلسل" },
  { key: "deleted", level: "warning", title: "سندات محذوفة" },
  { key: "cancelled", level: "warning", title: "سندات ملغاة" },
  { key: "unapproved", level: "warning", title: "سندات غير معتمدة" },
  { key: "edited_after_approval", level: "warning", title: "سندات عُدّلت بعد اعتمادها" },
  { key: "duplicate_manual", level: "warning", title: "رقم يدوي مكرر" },
  { key: "taxable_no_vat", level: "warning", title: "مصنفة ضريبية وبلا ضريبة" },
  { key: "exempt_with_vat", level: "warning", title: "معفاة أو صفرية وعليها ضريبة" },
  { key: "maqasa_no_file", level: "warning", title: "مقاصة بلا رقم مشتغل" },
  { key: "future_date", level: "warning", title: "تاريخها بعد اليوم" },
  { key: "late_entry", level: "info", title: "أُدخلت بعد نهاية شهرها" },
  { key: "zero_amount", level: "info", title: "سندات بمبلغ صفر" },
]

const signOf = (type: number) => (type === SALES_RETURN || type === CREDIT_NOTE ? -1 : 1)

async function periodTotals(from: string, to: string, filters: TaxAnalysisFilters) {
  const rows = await sql`
    SELECT vh.vch_type, COALESCE(vh.amount, 0)::float AS source_amount, COALESCE(vh.vat, 0)::float AS source_vat, COALESCE(vh.vat_percent, 0)::float AS vat_percent,
      COALESCE(vh.vat_classification_id, 1) AS classification, (${sql.unsafe(reportAmountSql(filters.currencyId, filters.baseId, "vh"))})::float AS amount
    FROM voucher_header_tbl vh
    WHERE vh.vch_type = ANY(${[SALES, SALES_RETURN]}::int[]) AND vh.status IS DISTINCT FROM 3 AND ${branchCondition(filters.branchIds)}
      AND vh.vch_date >= ${from}::date AND vh.vch_date < (${to}::date + INTERVAL '1 day')
  ` as any[]
  let net = 0, total = 0
  for (const row of rows) {
    const tax = splitVoucherTax(row), sign = signOf(Number(row.vch_type))
    net += sign * tax.net; total += sign * tax.total
  }
  return { from, to, net: round(net), total: round(total), count: rows.length }
}

const shiftDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
export function comparisonRange(from: string, to: string, compare: TaxAnalysisFilters["compare"]): [string, string] | null {
  if (compare === "previous") {
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1
    return [shiftDays(from, -days), shiftDays(from, -1)]
  }
  if (compare !== "year") return null
  // 29 شباط ⇐ 28 شباط من السنة السابقة
  const back = (iso: string) => `${Number(iso.slice(0, 4)) - 1}${iso.slice(4) === "-02-29" ? "-02-28" : iso.slice(4)}`
  return [back(from), back(to)]
}

export async function buildTaxAnalysisReview(filters: TaxAnalysisFilters, taxAccountId: number | null) {
  const { from, to, branchIds, currencyId, baseId } = filters
  const inPeriod = sql.unsafe(`vh.vch_date >= '${from}'::date AND vh.vch_date < ('${to}'::date + INTERVAL '1 day')`)
  const lineAmount = sql.unsafe(reportAmountSql(currencyId, baseId, "vjd"))
  const range = comparisonRange(from, to, filters.compare)

  const [headers, journals, gaps, edited, deleted, discountLines, comparison, [clock]] = await Promise.all([
    sql`
      SELECT vh.id, vh.vch_type, vh.vch_code, vh.vch_date::date::text AS vch_date, vh.insert_date::date::text AS insert_date, vh.status, vh.account_id,
        COALESCE(vh.manual_voucher, '') AS manual_voucher, COALESCE(vh.note, '') AS note, COALESCE(vh.vat_reg, '') AS vat_reg,
        COALESCE(NULLIF(a.name, ''), NULLIF(vh.customer_name, ''), '') AS customer_name, COALESCE(s.name, '') AS salesman_name, COALESCE(b.branch_name, '') AS branch_name,
        COALESCE(u.full_name, '') AS user_name, COALESCE(vh.is_maqasa, false) AS is_maqasa,
        COALESCE(vh.vat_percent, 0)::float AS vat_percent, COALESCE(vh.vat_classification_id, 1) AS classification,
        COALESCE(vh.amount, 0)::float AS source_amount, COALESCE(vh.vat, 0)::float AS source_vat, COALESCE(NULLIF(vh.rate, 0), 1)::float AS rate,
        (${sql.unsafe(reportAmountSql(currencyId, baseId, "vh"))})::float AS amount
      FROM voucher_header_tbl vh
      LEFT JOIN account_tbl a ON a.id = vh.account_id
      LEFT JOIN salesmen s ON s.id = vh.salesman_id
      LEFT JOIN branches b ON b.id = vh.branch_id
      LEFT JOIN user_settings u ON u.user_id::text = vh.insert_user::text
      WHERE vh.vch_type = ANY(${TYPES}::int[]) AND ${branchCondition(branchIds)} AND ${inPeriod}
      ORDER BY vh.vch_date, vh.id
    ` as unknown as Promise<any[]>,
    sql`
      SELECT vjd.voucher_id, COUNT(*)::int AS lines,
        SUM(CASE WHEN vjd.credit_debit = 1 THEN ${lineAmount} ELSE -(${lineAmount}) END)::float AS difference,
        ABS(COALESCE(SUM(CASE WHEN vjd.credit_debit = 1 THEN ${lineAmount} ELSE -(${lineAmount}) END) FILTER (WHERE vjd.journal_type_id = ${PARTY_LINE}), 0))::float AS party,
        COUNT(*) FILTER (WHERE vjd.journal_type_id = ${PARTY_LINE})::int AS party_lines,
        ABS(COALESCE(SUM(CASE WHEN vjd.credit_debit = 1 THEN ${lineAmount} ELSE -(${lineAmount}) END) FILTER (WHERE vjd.journal_type_id = ${TAX_LINE}), 0))::float AS vat,
        ARRAY_AGG(DISTINCT vjd.account_id) FILTER (WHERE vjd.journal_type_id = ${TAX_LINE}) AS tax_accounts
      FROM voucher_journal_detail_tbl vjd JOIN voucher_header_tbl vh ON vh.id = vjd.voucher_id
      WHERE vh.vch_type = ANY(${TYPES}::int[]) AND vh.status IS DISTINCT FROM 3 AND ${branchCondition(branchIds)} AND ${inPeriod}
      GROUP BY vjd.voucher_id
    ` as unknown as Promise<any[]>,
    // فجوات الترقيم: لكل (نوع، دفتر، بادئة) بين أول وآخر رقم في الفترة. وجود الرقم في أي تاريخ أو فرع أو حالة (حتى الملغى) يعني أنه غير ناقص
    sql`
      WITH codes AS (
        SELECT vh.vch_type, COALESCE(vh.vch_book_id, 0) AS book, regexp_replace(vh.vch_code, '[0-9]+$', '') AS prefix,
          substring(vh.vch_code FROM '[0-9]+$') AS digits, (${branchCondition(branchIds)} AND ${inPeriod}) AS in_period, vh.vch_date::date AS day
        FROM voucher_header_tbl vh WHERE vh.vch_type = ANY(${TYPES}::int[]) AND vh.vch_code ~ '[0-9]$'
      ), numbers AS (
        SELECT vch_type, book, prefix, digits::numeric AS n, MAX(LENGTH(digits)) AS width, BOOL_OR(in_period) AS in_period, MIN(day) AS day
        FROM codes GROUP BY vch_type, book, prefix, digits::numeric
      ), bounds AS (
        SELECT vch_type, book, prefix, MIN(n) FILTER (WHERE in_period) AS lo, MAX(n) FILTER (WHERE in_period) AS hi FROM numbers GROUP BY 1, 2, 3
      ), series AS (
        SELECT *, LEAD(n) OVER (PARTITION BY vch_type, book, prefix ORDER BY n) AS next_n, LEAD(day) OVER (PARTITION BY vch_type, book, prefix ORDER BY n) AS next_day FROM numbers
      )
      SELECT s.vch_type, s.prefix, s.width, (s.n + 1)::text AS first_n, (s.next_n - 1)::text AS last_n, (s.next_n - s.n - 1)::float AS missing, s.next_day::text AS day
      FROM series s JOIN bounds b USING (vch_type, book, prefix)
      WHERE s.next_n - s.n > 1 AND s.next_n > b.lo AND s.n < b.hi
      ORDER BY s.vch_type, s.prefix, s.n LIMIT 500
    ` as unknown as Promise<any[]>,
    sql`
      WITH approved AS (
        SELECT l.voucher_id, MIN(l.id) AS log_id FROM voucher_audit_log_tbl l JOIN voucher_header_tbl vh ON vh.id = l.voucher_id
        WHERE l.source = 'voucher' AND l.action = 'post' AND vh.vch_type = ANY(${TYPES}::int[]) AND ${branchCondition(branchIds)} AND ${inPeriod}
        GROUP BY l.voucher_id
      )
      SELECT l.voucher_id, COUNT(*)::int AS edits, (ARRAY_AGG(l.user_name ORDER BY l.id DESC))[1] AS user_name, MAX(l.created_at) AS last_at
      FROM voucher_audit_log_tbl l JOIN approved a ON a.voucher_id = l.voucher_id AND l.id > a.log_id
      WHERE l.source = 'voucher' AND l.action = 'update' GROUP BY l.voucher_id
    ` as unknown as Promise<any[]>,
    sql`
      SELECT vh.id, vh.vch_type, vh.vch_code, vh.vch_date::text AS vch_date, vh.amount::float AS amount, vh.user_name, vh.created_at,
        COALESCE(vh.before_data->'header'->>'customer_name', '') AS customer_name
      FROM voucher_audit_log_tbl vh
      WHERE vh.source = 'voucher' AND vh.action = 'delete' AND vh.vch_type = ANY(${TYPES}::int[]) AND ${branchCondition(branchIds)} AND ${inPeriod}
        AND NOT EXISTS (SELECT 1 FROM voucher_header_tbl kept WHERE kept.id = vh.voucher_id)
      ORDER BY vh.id
    ` as unknown as Promise<any[]>,
    loadDiscountBonusLines({ from, to, branchIds, productIds: [], groupIds: [], warehouseIds: [], customerIds: [], salesmanIds: [], voucherCode: "" }, "sales"),
    range ? periodTotals(range[0], range[1], filters) : null,
    sql`SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Hebron')::date::text AS today` as unknown as Promise<any[]>,
  ])

  // الخصم من أسطر الأصناف بعملة الأساس (تقرير الخصم) ⇐ يُحوَّل بنسبة تحويل السند نفسه
  const discountOf = new Map<number, number>()
  for (const line of discountLines) discountOf.set(line.voucher_id, (discountOf.get(line.voucher_id) || 0) + line.item_discount + line.invoice_discount)
  const journalOf = new Map(journals.map((row) => [Number(row.voucher_id), row]))

  const rows = headers.map((row) => {
    const type = Number(row.vch_type), sign = signOf(type), tax = splitVoucherTax(row), journal = journalOf.get(Number(row.id))
    const cancelled = Number(row.status) === 3
    const baseAmount = Number(row.source_amount) * Number(row.rate)
    const toReport = baseAmount ? tax.total / baseAmount : 1
    const total = round(sign * tax.total), vat = round(sign * tax.vat)
    return {
      id: Number(row.id), vch_type: type, type_name: TAX_ANALYSIS_TYPE_NAMES[type], vch_code: String(row.vch_code || ""), vch_date: row.vch_date, insert_date: row.insert_date,
      status: Number(row.status) || 1, cancelled, account_id: Number(row.account_id) || null, customer_name: row.customer_name, vat_reg: row.vat_reg,
      manual_voucher: String(row.manual_voucher).trim(), note: row.note, salesman_name: row.salesman_name, branch_name: row.branch_name, user_name: row.user_name,
      classification: tax.classification, classification_name: VAT_CLASSIFICATIONS[tax.classification] || "", vat_percent: tax.percent, is_maqasa: Boolean(row.is_maqasa),
      discount: round((discountOf.get(Number(row.id)) || 0) * toReport),
      net: round(sign * (tax.taxable ? tax.net : 0)), vat, exempt: round(sign * (tax.taxable ? 0 : tax.total)), total,
      journal_lines: cancelled ? null : Number(journal?.lines || 0),
      journal_total: cancelled || !journal?.party_lines ? null : round(sign * Number(journal.party)),
      journal_vat: cancelled || !journal ? null : round(sign * Number(journal.vat)),
      journal_difference: journal ? round(journal.difference) : 0,
    }
  })

  const findings: Finding[] = []
  const flag = (check: string, row: (typeof rows)[number], detail = "", detail_args: string[] = []) => findings.push({
    check, id: row.id, vch_type: row.vch_type, vch_code: row.vch_code, vch_date: row.vch_date, customer_name: row.customer_name, amount: row.total, detail, detail_args, user_name: row.user_name,
  })
  const editedOf = new Map(edited.map((row) => [Number(row.voucher_id), row]))
  const byCode = new Map<string, number>(), byManual = new Map<string, number>()
  const manualKey = (row: (typeof rows)[number]) => `${row.vch_type}|${row.account_id}|${row.manual_voucher}`
  for (const row of rows) {
    byCode.set(`${row.vch_type}|${row.vch_code}`, (byCode.get(`${row.vch_type}|${row.vch_code}`) || 0) + 1)
    if (row.manual_voucher && !row.cancelled) byManual.set(manualKey(row), (byManual.get(manualKey(row)) || 0) + 1)
  }
  const today = String(clock.today)
  for (const row of rows) {
    if ((byCode.get(`${row.vch_type}|${row.vch_code}`) || 0) > 1) flag("duplicate_code", row)
    if (row.cancelled) { flag("cancelled", row, row.note); continue }
    if (!row.journal_lines) { if (Math.abs(row.total) > TOLERANCE) flag("no_journal", row) }
    else {
      if (Math.abs(row.journal_difference) > TOLERANCE) flag("unbalanced", row, "الفرق {0}", [Math.abs(row.journal_difference).toFixed(2)])
      if (row.journal_total != null && Math.abs(row.journal_total - row.total) > TOLERANCE) flag("amount_mismatch", row, "في القيد {0}", [row.journal_total.toFixed(2)])
      if (Math.abs((row.journal_vat || 0) - row.vat) > TOLERANCE) flag("vat_mismatch", row, "في السند {0} وفي القيد {1}", [row.vat.toFixed(2), (row.journal_vat || 0).toFixed(2)])
    }
    if (row.status !== 2) flag("unapproved", row)
    const change = editedOf.get(row.id)
    if (change) { flag("edited_after_approval", row, "عدد التعديلات {0}", [String(change.edits)]); findings[findings.length - 1].user_name = change.user_name || "" }
    if (row.manual_voucher && (byManual.get(manualKey(row)) || 0) > 1) flag("duplicate_manual", row, row.manual_voucher)
    if (row.classification === 1 && !row.vat && Math.abs(row.total) > TOLERANCE) flag("taxable_no_vat", row)
    if (row.classification !== 1 && (row.vat_percent > 0 || Math.abs(row.journal_vat || 0) > TOLERANCE)) flag("exempt_with_vat", row, row.classification_name)
    if (row.is_maqasa && !row.vat_reg.trim()) flag("maqasa_no_file", row)
    if (row.vch_date > today) flag("future_date", row)
    if (row.insert_date && row.insert_date.slice(0, 7) > row.vch_date.slice(0, 7)) flag("late_entry", row, "تاريخ الإدخال {0}", [row.insert_date])
    if (!row.total) flag("zero_amount", row)
  }
  const codeOf = (gap: any, n: string) => `${gap.prefix}${n.padStart(Number(gap.width), "0")}`
  for (const gap of gaps) {
    const first = codeOf(gap, gap.first_n), last = codeOf(gap, gap.last_n)
    findings.push({
      check: "missing_numbers", id: null, vch_type: Number(gap.vch_type), vch_code: first === last ? first : `${first} - ${last}`, vch_date: gap.day || "", customer_name: "", amount: null,
      detail: "عدد الأرقام الناقصة {0}", detail_args: [Number(gap.missing).toLocaleString("en-US")],
    })
  }
  for (const row of deleted) findings.push({
    check: "deleted", id: null, vch_type: Number(row.vch_type), vch_code: row.vch_code || "", vch_date: row.vch_date || "", customer_name: row.customer_name, amount: null,
    detail: "المبلغ بعملة السند {0}", detail_args: [Number(row.amount || 0).toFixed(2)], user_name: row.user_name || "",
  })
  const checks = CHECKS.map((check) => {
    const list = findings.filter((finding) => finding.check === check.key)
    return { ...check, count: list.length, amount: round(list.reduce((sum, finding) => sum + (finding.amount || 0), 0)) }
  })

  const live = rows.filter((row) => !row.cancelled)
  const line = (key: string, label: string, list: typeof rows, extra: { bold?: boolean; outside?: boolean } = {}) => ({
    key, label, ...extra, count: list.length,
    ...Object.fromEntries((["discount", "net", "vat", "exempt", "total"] as const).map((field) => [field, round(list.reduce((sum, row) => sum + row[field], 0))])) as Record<"discount" | "net" | "vat" | "exempt" | "total", number>,
  })
  const of = (...types: number[]) => live.filter((row) => types.includes(row.vch_type))
  const documents = of(SALES, SALES_RETURN)
  const summary = [
    line("sales", "فواتير المبيعات", of(SALES)),
    line("returns", "مرتجع المبيعات", of(SALES_RETURN)),
    line("sales_net", "صافي المبيعات", documents, { bold: true }),
    line("approved", "منها معتمد", documents.filter((row) => row.status === 2), { outside: true }),
    line("unapproved", "منها غير معتمد", documents.filter((row) => row.status !== 2), { outside: true }),
    line("credit_notes", "إشعارات دائنة", of(CREDIT_NOTE)),
    line("debit_notes", "إشعارات مدينة", of(DEBIT_NOTE)),
    line("after_notes", "الصافي بعد الإشعارات", live, { bold: true }),
    line("cancelled", "سندات ملغاة (خارج الإجمالي)", rows.filter((row) => row.cancelled), { outside: true }),
  ]

  // مطابقة حساب ضريبة المبيعات: ما في السندات مقابل حركة الحساب، مع إظهار ما قُيّد عليه من سندات أخرى
  const taxAccounts = [...new Set([taxAccountId, ...journals.flatMap((row) => row.tax_accounts || [])].map(Number).filter((id) => id > 0))]
  const ledger = taxAccounts.length ? await sql`
    SELECT vh.vch_type, SUM(CASE WHEN vjd.credit_debit = 1 THEN -(${lineAmount}) ELSE ${lineAmount} END)::float AS amount
    FROM voucher_journal_detail_tbl vjd JOIN voucher_header_tbl vh ON vh.id = vjd.voucher_id
    WHERE vjd.account_id = ANY(${taxAccounts}::int[]) AND vh.status IS DISTINCT FROM 3 AND ${branchCondition(branchIds)} AND ${inPeriod}
    GROUP BY vh.vch_type` as any[] : []
  const accountNames = taxAccounts.length ? await sql`SELECT id, code, name FROM account_tbl WHERE id = ANY(${taxAccounts}::int[]) ORDER BY code` as any[] : []
  const ledgerOf = (types: number[]) => round(ledger.filter((row) => types.includes(Number(row.vch_type))).reduce((sum, row) => sum + Number(row.amount || 0), 0))
  const matching = [
    ...TYPES.map((type) => ({ key: String(type), label: TAX_ANALYSIS_TYPE_NAMES[type], documents: round(of(type).reduce((sum, row) => sum + row.vat, 0)), ledger: ledgerOf([type]) })),
    { key: "other", label: "سندات أخرى على حساب الضريبة", documents: 0, ledger: round(ledger.filter((row) => !TYPES.includes(Number(row.vch_type))).reduce((sum, row) => sum + Number(row.amount || 0), 0)) },
  ].map((row) => ({ ...row, difference: round(row.ledger - row.documents) }))

  return { rows, summary, checks, findings, matching, tax_accounts: accountNames, comparison }
}

// ── المبالغ المستهدفة ──
type TargetInput = { id?: unknown; from_date?: unknown; to_date?: unknown; branch_id?: unknown; currency_id?: unknown; basis?: unknown; target_amount?: unknown; notes?: unknown }
type Actor = { id: string; name: string }
const isoDay = (value: unknown) => {
  const text = String(value || "")
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text) ? text : null
}
const targetColumns = `t.id, t.from_date::text AS from_date, t.to_date::text AS to_date, t.branch_id, t.currency_id, t.basis, t.target_amount::float AS target_amount, COALESCE(t.notes, '') AS notes`

export async function listTargets(permitted: number[]) {
  await ensureTaxAnalysisTables()
  return await sql`
    SELECT ${sql.unsafe(targetColumns)}, b.branch_name, c.currency_code FROM sales_review_targets_tbl t
    LEFT JOIN branches b ON b.id = t.branch_id LEFT JOIN currency c ON c.id = t.currency_id
    WHERE NOT t.deleted AND (${permitted.length} = 0 OR t.branch_id IS NULL OR t.branch_id = ANY(${permitted}::int[]))
    ORDER BY t.from_date DESC, t.id DESC` as any[]
}

const writeLog = (targetId: number, action: "create" | "update" | "delete", before: unknown, after: unknown, actor: Actor) => sql`
  INSERT INTO sales_review_targets_log_tbl (target_id, action, old_value, new_value, user_id, user_name)
  VALUES (${targetId}, ${action}, ${before ? JSON.stringify(before) : null}::jsonb, ${after ? JSON.stringify(after) : null}::jsonb, ${actor.id}, ${actor.name})`

async function lockTarget(id: number, permitted: number[]) {
  const [row] = await sql`SELECT ${sql.unsafe(targetColumns)} FROM sales_review_targets_tbl t WHERE t.id = ${id} AND NOT t.deleted FOR UPDATE` as any[]
  if (!row) throw new TaxAnalysisError("المبلغ المستهدف غير موجود", 404)
  if (permitted.length && row.branch_id != null && !permitted.includes(Number(row.branch_id))) throw new TaxAnalysisError("لا تملك صلاحية على هذا الفرع", 403)
  return row
}

export async function saveTarget(input: TargetInput, permitted: number[], actor: Actor) {
  await ensureTaxAnalysisTables()
  const from = isoDay(input.from_date), to = isoDay(input.to_date), amount = Number(input.target_amount), currencyId = Number(input.currency_id)
  const branchId = Number(input.branch_id) > 0 ? Number(input.branch_id) : null
  const basis = input.basis === "total" ? "total" : "net"
  const notes = String(input.notes || "").trim().slice(0, 500) || null
  if (!from || !to) throw new TaxAnalysisError("أدخل فترة صحيحة")
  if (from > to) throw new TaxAnalysisError("تاريخ البداية بعد تاريخ النهاية")
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e14) throw new TaxAnalysisError("أدخل مبلغاً مستهدفاً أكبر من صفر")
  if (branchId && permitted.length && !permitted.includes(branchId)) throw new TaxAnalysisError("لا تملك صلاحية على هذا الفرع", 403)
  if (!(await sql`SELECT 1 FROM currency WHERE id = ${Number.isInteger(currencyId) ? currencyId : 0}` as any[]).length) throw new TaxAnalysisError("العملة المحددة غير موجودة")
  return withTenantTransaction(async () => {
    const id = Number(input.id) || 0
    const before = id ? await lockTarget(id, permitted) : null
    const [saved] = (before
      ? await sql`UPDATE sales_review_targets_tbl t SET from_date = ${from}::date, to_date = ${to}::date, branch_id = ${branchId}, currency_id = ${currencyId}, basis = ${basis},
          target_amount = ${amount}, notes = ${notes}, updated_by = ${actor.id}, updated_at = CURRENT_TIMESTAMP WHERE t.id = ${id} RETURNING ${sql.unsafe(targetColumns)}`
      : await sql`INSERT INTO sales_review_targets_tbl AS t (from_date, to_date, branch_id, currency_id, basis, target_amount, notes, created_by)
          VALUES (${from}::date, ${to}::date, ${branchId}, ${currencyId}, ${basis}, ${amount}, ${notes}, ${actor.id}) RETURNING ${sql.unsafe(targetColumns)}`) as any[]
    await writeLog(Number(saved.id), before ? "update" : "create", before, saved, actor)
    return saved
  })
}

export async function deleteTarget(id: number, permitted: number[], actor: Actor) {
  await ensureTaxAnalysisTables()
  await withTenantTransaction(async () => {
    const before = await lockTarget(id, permitted)
    await sql`UPDATE sales_review_targets_tbl SET deleted = true, updated_by = ${actor.id}, updated_at = CURRENT_TIMESTAMP WHERE id = ${id}`
    await writeLog(id, "delete", before, null, actor)
  })
}

export async function listTargetLog(permitted: number[]) {
  await ensureTaxAnalysisTables()
  return await sql`
    SELECT l.id, l.action, l.old_value, l.new_value, l.user_name, l.created_at, b.branch_name, c.currency_code
    FROM sales_review_targets_log_tbl l
    LEFT JOIN branches b ON b.id = (COALESCE(l.new_value, l.old_value)->>'branch_id')::int
    LEFT JOIN currency c ON c.id = (COALESCE(l.new_value, l.old_value)->>'currency_id')::int
    WHERE ${permitted.length} = 0 OR (COALESCE(l.new_value, l.old_value)->>'branch_id') IS NULL OR (COALESCE(l.new_value, l.old_value)->>'branch_id')::int = ANY(${permitted}::int[])
    ORDER BY l.id DESC LIMIT 1000` as any[]
}
