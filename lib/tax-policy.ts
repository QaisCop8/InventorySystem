import sql, { memoInTransaction, withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { validateLeafAccountFields } from "@/lib/leaf-accounts"
import { getSystemSettings } from "@/lib/system-settings"
import {
  policiesOverlap, TAX_POLICY_SALES_VCH_TYPES, TAX_POLICY_VCH_TYPES,
  type ResolvedTaxPolicy, type TaxClass, type TaxPolicy, type TaxPolicyRule,
} from "@/lib/tax-policy-shared"

// ─────────────────────────────────────────────────────────────────────────────
// سياسة التعامل مع الضريبة: كيف تُحتسب ضريبة السندات الجديدة (نسبة لكل فترة وفرع، التصنيف الافتراضي، السعر شامل أم
// لا، التقريب، حسابات الضريبة، شروط رقم الملف الضريبي).
// • تُطبَّق عند إنشاء السند فقط: يُحفظ رقم السياسة وطريقة التقريب في رأس السند، فتعديله لاحقاً يبقى على سياسته.
// • لا تُخفي ولا تستثني أي سند من تقرير أو بحث أو تنقل — لا يقرأها أي تقرير.
// • بلا سياسة نشطة لتاريخ السند وفرعه تبقى الإعدادات العامة (tax_rate ...) كما هي.
// ─────────────────────────────────────────────────────────────────────────────

export class TaxPolicyError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export const ensureTaxPolicyTables = () => runSchemaOnce("lib/tax-policy.ts#policies-v1", async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS tax_policies_tbl (
      id SERIAL PRIMARY KEY,
      name VARCHAR(150) NOT NULL,
      branch_id INTEGER,
      start_date DATE NOT NULL,
      end_date DATE,
      vat_rate NUMERIC(6, 3) NOT NULL,
      vat_rate_clearing NUMERIC(6, 3),
      standard_rate NUMERIC(6, 3) NOT NULL DEFAULT 0,
      apply_to_unclassified BOOLEAN NOT NULL DEFAULT false,
      default_classification SMALLINT NOT NULL DEFAULT 1,
      prices_include_vat BOOLEAN,
      vat_rounding VARCHAR(10) NOT NULL DEFAULT 'voucher',
      sales_tax_account_id INTEGER,
      purchase_tax_account_id INTEGER,
      lock_rate BOOLEAN NOT NULL DEFAULT false,
      require_tax_number_clearing BOOLEAN NOT NULL DEFAULT false,
      require_tax_number_above NUMERIC(18, 3),
      is_active BOOLEAN NOT NULL DEFAULT false,
      activated_at TIMESTAMPTZ,
      note TEXT,
      created_by VARCHAR(80),
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_by VARCHAR(80),
      updated_at TIMESTAMPTZ
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS tax_policy_rules_tbl (
      policy_id INTEGER NOT NULL REFERENCES tax_policies_tbl(id) ON DELETE CASCADE,
      kind VARCHAR(12) NOT NULL,
      ref_id INTEGER NOT NULL,
      classification SMALLINT NOT NULL,
      PRIMARY KEY (policy_id, kind, ref_id)
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS tax_policies_log_tbl (
      id BIGSERIAL PRIMARY KEY,
      policy_id INTEGER NOT NULL,
      policy_name VARCHAR(150),
      action VARCHAR(20) NOT NULL,
      old_value JSONB,
      new_value JSONB,
      user_id VARCHAR(80),
      user_name VARCHAR(200),
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `
  await sql`ALTER TABLE voucher_header_tbl ADD COLUMN IF NOT EXISTS tax_policy_id INTEGER`
  await sql`ALTER TABLE voucher_header_tbl ADD COLUMN IF NOT EXISTS vat_round_lines BOOLEAN`
  await sql`CREATE INDEX IF NOT EXISTS idx_voucher_header_tax_policy ON voucher_header_tbl (tax_policy_id) WHERE tax_policy_id IS NOT NULL`
})

const num = (value: unknown) => (value == null || value === "" ? null : Number(value))
const toPolicy = (row: any): TaxPolicy => ({
  id: Number(row.id), name: String(row.name || ""), branch_id: num(row.branch_id), start_date: String(row.start_date), end_date: row.end_date ? String(row.end_date) : null,
  vat_rate: Number(row.vat_rate), vat_rate_clearing: num(row.vat_rate_clearing), standard_rate: Number(row.standard_rate || 0),
  apply_to_unclassified: row.apply_to_unclassified === true, default_classification: (Number(row.default_classification) || 1) as TaxClass,
  prices_include_vat: row.prices_include_vat ?? null, vat_rounding: row.vat_rounding === "line" ? "line" : "voucher",
  sales_tax_account_id: num(row.sales_tax_account_id), purchase_tax_account_id: num(row.purchase_tax_account_id),
  lock_rate: row.lock_rate === true, require_tax_number_clearing: row.require_tax_number_clearing === true, require_tax_number_above: num(row.require_tax_number_above),
  is_active: row.is_active === true, note: String(row.note || ""),
  rules: (Array.isArray(row.rules) ? row.rules : []).map((rule: any) => ({ kind: rule.kind, ref_id: Number(rule.ref_id), classification: Number(rule.classification) as TaxClass, ...(rule.name ? { name: String(rule.name), code: String(rule.code || "") } : {}) })),
})

const POLICY_COLUMNS = `p.id, p.name, p.branch_id, p.start_date::text AS start_date, p.end_date::text AS end_date, p.vat_rate, p.vat_rate_clearing, p.standard_rate,
  p.apply_to_unclassified, p.default_classification, p.prices_include_vat, p.vat_rounding, p.sales_tax_account_id, p.purchase_tax_account_id,
  p.lock_rate, p.require_tax_number_clearing, p.require_tax_number_above, p.is_active, p.note,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'ref_id', r.ref_id, 'classification', r.classification) ORDER BY r.kind, r.ref_id) FROM tax_policy_rules_tbl r WHERE r.policy_id = p.id), '[]'::jsonb) AS rules`

const isoDay = (value: unknown) => {
  if (value instanceof Date) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
  const day = String(value || "").slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day ? day : null
}

/** السياسة النشطة لتاريخ وفرع: سياسة الفرع أولاً ثم سياسة كل الفروع. createdAt: سند/طلبية أُنشئت قبل التفعيل ⇐ بلا سياسة. */
export async function activeTaxPolicy(input: { date: unknown; branchId: unknown; createdAt?: unknown }): Promise<TaxPolicy | null> {
  const day = isoDay(input.date), branchId = Number(input.branchId) || 0
  if (!day) return null
  const created = input.createdAt ? new Date(String(input.createdAt)) : null
  const createdIso = created && !Number.isNaN(created.getTime()) ? created.toISOString() : null
  return memoInTransaction(`tax-policy:${day}:${branchId}:${createdIso || ""}`, async () => {
    await ensureTaxPolicyTables()
    const rows = await sql`
      SELECT ${sql.unsafe(POLICY_COLUMNS)} FROM tax_policies_tbl p
      WHERE p.is_active AND p.start_date <= ${day}::date AND (p.end_date IS NULL OR p.end_date >= ${day}::date)
        AND (p.branch_id IS NULL OR p.branch_id = ${branchId})
        AND (${createdIso}::timestamptz IS NULL OR p.activated_at <= ${createdIso}::timestamptz)
      ORDER BY p.branch_id NULLS LAST, p.start_date DESC, p.id DESC LIMIT 1` as any[]
    return rows[0] ? toPolicy(rows[0]) : null
  })
}

/** السياسة المحفوظة في السند (نشطة كانت أم لا) — لتعديل سند سابق على نفس قواعده */
export async function taxPolicyById(id: unknown): Promise<TaxPolicy | null> {
  const policyId = Number(id) || 0
  if (!policyId) return null
  return memoInTransaction(`tax-policy-id:${policyId}`, async () => {
    await ensureTaxPolicyTables()
    const rows = await sql`SELECT ${sql.unsafe(POLICY_COLUMNS)} FROM tax_policies_tbl p WHERE p.id = ${policyId}` as any[]
    return rows[0] ? toPolicy(rows[0]) : null
  })
}

/** نسبة الكاشير والمطعم والمحروقات: نسبة السياسة النشطة وإلا نسبة الإعدادات العامة */
export async function salesTaxRate(settings: Record<string, unknown>, input: { date: unknown; branchId: unknown }) {
  const policy = await activeTaxPolicy(input)
  return { policy, rate: Math.max(0, policy ? policy.vat_rate : Number(settings.tax_rate || 0) || 0) }
}

/**
 * نسب الأصناف حسب السياسة (عند تفعيل "الضريبة على مستوى الصنف"): قاعدة أقرب مجموعة للصنف (هو أو مجموعة أعلى) أولاً؛ ثم
 * الصنف المعرّف بالنسبة العامة يأخذ نسبة السياسة، والصنف بلا تصنيف يأخذها فقط إن فُعِّل ذلك، وغيرها يبقى على نسبته.
 */
export async function applyPolicyToItemRates(rates: Map<number, number | null>, policy: TaxPolicy | null) {
  if (!policy || !rates.size) return rates
  const groupRules = new Map(policy.rules.filter((rule) => rule.kind === "item_group").map((rule) => [rule.ref_id, rule.classification]))
  const groupOf = new Map<number, number>(), parentOf = new Map<number, number>()
  if (groupRules.size) {
    const ids = [...rates.keys()]
    // المجموعة الفرعية إن وُجدت وإلا الرئيسية — نفس ما يعرضه الكاشير
    const products = await sql`SELECT p.id, COALESCE(g.id, p.main_stock_id) AS group_id FROM products p LEFT JOIN item_groups g ON g.id = p.category_id WHERE p.id = ANY(${ids}::int[])` as any[]
    const groups = await sql`SELECT id, parent_id FROM item_groups` as any[]
    for (const row of products) groupOf.set(Number(row.id), Number(row.group_id) || 0)
    for (const row of groups) parentOf.set(Number(row.id), Number(row.parent_id) || 0)
  }
  const ruleOf = (productId: number) => {
    for (let group = groupOf.get(productId) || 0, steps = 0; group && steps < 50; group = parentOf.get(group) || 0, steps += 1) {
      const rule = groupRules.get(group)
      if (rule) return rule
    }
    return null
  }
  return new Map([...rates].map(([id, own]): [number, number | null] => {
    const rule = ruleOf(id)
    if (rule) return [id, rule === 1 ? policy.vat_rate : 0]
    if (own == null) return [id, policy.apply_to_unclassified ? policy.vat_rate : null]
    return [id, own > 0 && Math.abs(own - policy.standard_rate) < 0.0005 ? policy.vat_rate : own]
  }))
}

/** ما تملؤه شاشة سند جديد: النسبة، تصنيف العميل أو التصنيف الافتراضي، حساب الضريبة، السعر شامل */
export async function resolveForVoucher(input: { date: unknown; branchId: unknown; accountId?: unknown; vchType: number; createdAt?: unknown }): Promise<ResolvedTaxPolicy | null> {
  const policy = await activeTaxPolicy(input)
  if (!policy) return null
  const sales = [6, ...TAX_POLICY_SALES_VCH_TYPES].includes(input.vchType)
  const accountId = sales ? policy.sales_tax_account_id : policy.purchase_tax_account_id
  const account = accountId ? (await sql`SELECT id, code, name FROM account_tbl WHERE id = ${accountId}` as any[])[0] : null
  // التصنيف الافتراضي وقواعد العملاء للمبيعات؛ المشتريات حسب فاتورة المورد
  const customerRule = policy.rules.find((rule) => rule.kind === "customer" && rule.ref_id === Number(input.accountId))
  return {
    id: policy.id, name: policy.name, vat_rate: policy.vat_rate, vat_rate_clearing: policy.vat_rate_clearing,
    classification: sales ? customerRule?.classification ?? policy.default_classification : 1,
    prices_include_vat: sales ? policy.prices_include_vat : null,
    round_lines: policy.vat_rounding === "line", lock_rate: policy.lock_rate && input.vchType === 12,
    tax_account: account ? { id: Number(account.id), code: String(account.code || ""), name: String(account.name || "") } : null,
  }
}

/** شروط السياسة على فاتورة المبيعات المدخلة يدوياً (لا الكاشير ولا الفواتير الآلية). null = مقبولة */
export async function taxPolicyInvoiceError(policy: TaxPolicy | null, data: any, input: { itemLevel: boolean; total: number; previous?: any }): Promise<string | null> {
  if (!policy || Number(data.vch_type) !== 12) return null
  const classification = Number(data.vat_classification_id) || 1
  const clearing = data.is_maqasa === true
  const rate = Number(data.vat_percent || 0)
  const rateTouched = !input.previous || Math.abs(Number(input.previous.vat_percent || 0) - rate) > 0.0005
    || (Number(input.previous.vat_classification_id) || 1) !== classification || Boolean(input.previous.is_maqasa) !== clearing
  if (policy.lock_rate && !input.itemLevel && classification === 1 && rateTouched) {
    const allowed = [policy.vat_rate, ...(clearing && policy.vat_rate_clearing != null ? [policy.vat_rate_clearing] : [])]
    if (!allowed.some((value) => Math.abs(value - rate) < 0.0005)) return `نسبة الضريبة حسب «${policy.name}» هي ${allowed.join("% أو ")}%`
  }
  const totalBase = input.total * (Number(data.rate) || 1)
  const forClearing = policy.require_tax_number_clearing && clearing
  const forAmount = policy.require_tax_number_above != null && totalBase > policy.require_tax_number_above + 0.004
  if (!forClearing && !forAmount) return null
  const accountId = Number(data.account_id) || 0
  const customer = accountId ? (await sql`
    SELECT COALESCE(NULLIF(BTRIM(to_jsonb(c)->>'tax_number'), ''), '') AS tax_number FROM customers c
    WHERE c.account_id = ${accountId} AND COALESCE(c.isdeleted, false) = false ORDER BY (COALESCE(BTRIM(to_jsonb(c)->>'tax_number'), '') <> '') DESC LIMIT 1` as any[])[0] : null
  if (customer?.tax_number) return null
  const reason = forClearing ? "فاتورة مقاصة" : `فاتورة تزيد عن ${policy.require_tax_number_above}`
  return accountId ? `${reason}: يجب تعريف رقم الملف الضريبي للعميل (سياسة «${policy.name}»)` : `${reason}: يجب اختيار عميل له رقم ملف ضريبي (سياسة «${policy.name}»)`
}

// ─── الإدارة ───────────────────────────────────────────────────────────────────

type Actor = { id: string; name: string }
const LOCKED_AFTER_USE = ["branch_id", "start_date", "vat_rate", "vat_rate_clearing", "standard_rate", "apply_to_unclassified", "vat_rounding"] as const

export async function listTaxPolicies() {
  await ensureTaxPolicyTables()
  const rows = await sql`
    SELECT ${sql.unsafe(POLICY_COLUMNS)}, b.branch_name, p.updated_at, p.created_at,
      (SELECT COUNT(*)::int FROM voucher_header_tbl v WHERE v.tax_policy_id = p.id) AS voucher_count
    FROM tax_policies_tbl p LEFT JOIN branches b ON b.id = p.branch_id
    ORDER BY p.is_active DESC, p.start_date DESC, p.id DESC` as any[]
  const refs = (kind: string) => [...new Set(rows.flatMap((row) => (row.rules || []).filter((rule: any) => rule.kind === kind).map((rule: any) => Number(rule.ref_id))))]
  const customers = refs("customer"), groups = refs("item_group")
  const accounts = [...new Set([...customers, ...rows.flatMap((row) => [num(row.sales_tax_account_id), num(row.purchase_tax_account_id)])].filter(Boolean))] as number[]
  const accountRows = accounts.length ? await sql`SELECT id, code, name FROM account_tbl WHERE id = ANY(${accounts}::int[])` as any[] : []
  const groupRows = groups.length ? await sql`SELECT id, group_code AS code, group_name AS name FROM item_groups WHERE id = ANY(${groups}::int[])` as any[] : []
  const names = { customer: new Map(accountRows.map((row) => [Number(row.id), row])), item_group: new Map(groupRows.map((row) => [Number(row.id), row])) }
  return rows.map((row) => {
    const policy = toPolicy(row)
    return {
      ...policy, branch_name: row.branch_name || null, voucher_count: Number(row.voucher_count),
      rules: policy.rules.map((rule) => ({ ...rule, name: String(names[rule.kind].get(rule.ref_id)?.name || rule.ref_id), code: String(names[rule.kind].get(rule.ref_id)?.code || "") })),
    }
  })
}

export async function listTaxPolicyLog(limit = 300) {
  await ensureTaxPolicyTables()
  const log = await sql`SELECT id, policy_id, policy_name, action, old_value, new_value, user_name, created_at FROM tax_policies_log_tbl ORDER BY id DESC LIMIT ${limit}` as any[]
  const values = log.flatMap((row) => [row.old_value, row.new_value]).filter(Boolean)
  const accountIds = [...new Set(values.flatMap((value) => [value.sales_tax_account_id, value.purchase_tax_account_id]).filter(Boolean).map(Number))]
  const accounts = accountIds.length ? await sql`SELECT id, code, name FROM account_tbl WHERE id = ANY(${accountIds}::int[])` as any[] : []
  return { log, account_names: Object.fromEntries(accounts.map((row) => [row.id, `${row.code} - ${row.name}`])) }
}

const loadLocked = async (id: number) => {
  const row = (await sql`SELECT ${sql.unsafe(POLICY_COLUMNS)} FROM tax_policies_tbl p WHERE p.id = ${id} FOR UPDATE OF p` as any[])[0]
  if (!row) throw new TaxPolicyError("السياسة غير موجودة", 404)
  return toPolicy(row)
}
const usage = async (id: number) => (await sql`SELECT COUNT(*)::int AS count, MAX(vch_date)::date::text AS last_date FROM voucher_header_tbl WHERE tax_policy_id = ${id}` as any[])[0]

async function writeLog(action: string, policy: TaxPolicy, before: TaxPolicy | null, after: TaxPolicy | null, actor: Actor) {
  await sql`INSERT INTO tax_policies_log_tbl (policy_id, policy_name, action, old_value, new_value, user_id, user_name)
    VALUES (${policy.id}, ${policy.name}, ${action}, ${before ? JSON.stringify(before) : null}::jsonb, ${after ? JSON.stringify(after) : null}::jsonb, ${actor.id}, ${actor.name})`
}

async function assertNoOverlap(policy: TaxPolicy) {
  // قفل واحد لكل عمليات التفعيل: طلبان متزامنان لا يفعّلان سياستين متداخلتين
  await sql`SELECT pg_advisory_xact_lock(hashtext('tax_policies_active'))`
  const others = (await sql`SELECT ${sql.unsafe(POLICY_COLUMNS)} FROM tax_policies_tbl p WHERE p.is_active AND p.id <> ${policy.id}` as any[]).map(toPolicy)
  const clash = others.find((other) => policiesOverlap(policy, other))
  if (clash) throw new TaxPolicyError(`الفترة تتداخل مع السياسة النشطة «${clash.name}» (${clash.start_date} — ${clash.end_date || "مفتوحة"}) لنفس الفرع`, 409)
}

const rateOf = (value: unknown, label: string) => {
  const rate = Number(value)
  if (value === "" || value == null || !Number.isFinite(rate) || rate < 0 || rate > 100) throw new TaxPolicyError(`${label} يجب أن تكون بين 0 و 100`)
  return Math.round(rate * 1000) / 1000
}
const classOf = (value: unknown): TaxClass => {
  const id = Number(value)
  if (![1, 2, 3].includes(id)) throw new TaxPolicyError("التصنيف الضريبي غير صالح")
  return id as TaxClass
}

async function parsePolicy(data: any, standardRate: number): Promise<TaxPolicy> {
  const name = String(data.name || "").trim().slice(0, 150)
  if (!name) throw new TaxPolicyError("اسم السياسة مطلوب")
  const start = isoDay(data.start_date), end = data.end_date ? isoDay(data.end_date) : null
  if (!start) throw new TaxPolicyError("حدد تاريخ بداية السياسة")
  if (data.end_date && !end) throw new TaxPolicyError("تاريخ نهاية السياسة غير صالح")
  if (end && end < start) throw new TaxPolicyError("نهاية الفترة تسبق بدايتها")
  const above = data.require_tax_number_above === "" || data.require_tax_number_above == null ? null : Number(data.require_tax_number_above)
  if (above != null && !(above >= 0 && above < 1e14)) throw new TaxPolicyError("مبلغ إلزام رقم الملف الضريبي غير صالح")
  const seen = new Set<string>()
  const rules: TaxPolicyRule[] = []
  for (const rule of Array.isArray(data.rules) ? data.rules.slice(0, 2000) : []) {
    const refId = Number(rule?.ref_id)
    if (!["customer", "item_group"].includes(rule?.kind) || !Number.isInteger(refId) || refId <= 0) throw new TaxPolicyError("قاعدة التصنيف غير صالحة")
    const key = `${rule.kind}:${refId}`
    if (seen.has(key)) throw new TaxPolicyError("العميل أو المجموعة مكرر في قواعد التصنيف")
    seen.add(key)
    rules.push({ kind: rule.kind, ref_id: refId, classification: classOf(rule.classification) })
  }
  rules.sort((a, b) => a.kind.localeCompare(b.kind) || a.ref_id - b.ref_id)
  const accountId = (value: unknown) => (Number(value) > 0 ? Number(value) : null)
  const policy: TaxPolicy = {
    id: Number(data.id) || 0, name, branch_id: accountId(data.branch_id), start_date: start, end_date: end,
    vat_rate: rateOf(data.vat_rate, "نسبة الضريبة"),
    vat_rate_clearing: data.vat_rate_clearing === "" || data.vat_rate_clearing == null ? null : rateOf(data.vat_rate_clearing, "نسبة ضريبة المقاصة"),
    standard_rate: standardRate, apply_to_unclassified: data.apply_to_unclassified === true, default_classification: classOf(data.default_classification ?? 1),
    prices_include_vat: typeof data.prices_include_vat === "boolean" ? data.prices_include_vat : null, vat_rounding: data.vat_rounding === "line" ? "line" : "voucher",
    sales_tax_account_id: accountId(data.sales_tax_account_id), purchase_tax_account_id: accountId(data.purchase_tax_account_id),
    lock_rate: data.lock_rate === true, require_tax_number_clearing: data.require_tax_number_clearing === true, require_tax_number_above: above,
    is_active: false, note: String(data.note || "").trim().slice(0, 1000), rules,
  }
  if (policy.branch_id && !(await sql`SELECT 1 FROM branches WHERE id = ${policy.branch_id} AND COALESCE(status, 1) <> 3`).length) throw new TaxPolicyError("الفرع غير موجود")
  const accounts = [policy.sales_tax_account_id, policy.purchase_tax_account_id, ...rules.filter((rule) => rule.kind === "customer").map((rule) => rule.ref_id)].filter(Boolean) as number[]
  if (accounts.length) {
    const found = new Set((await sql`SELECT id FROM account_tbl WHERE id = ANY(${accounts}::int[]) AND COALESCE(status, 1) <> 3` as any[]).map((row) => Number(row.id)))
    if (accounts.some((id) => !found.has(id))) throw new TaxPolicyError("أحد الحسابات أو العملاء غير موجود")
  }
  const groups = rules.filter((rule) => rule.kind === "item_group").map((rule) => rule.ref_id)
  if (groups.length && (await sql`SELECT id FROM item_groups WHERE id = ANY(${groups}::int[])`).length !== groups.length) throw new TaxPolicyError("إحدى مجموعات الأصناف غير موجودة")
  const leafError = await validateLeafAccountFields({ "حساب ضريبة المبيعات": policy.sales_tax_account_id, "حساب ضريبة المشتريات": policy.purchase_tax_account_id })
  if (leafError) throw new TaxPolicyError(leafError)
  return policy
}

const groupRulesKey = (policy: TaxPolicy) => JSON.stringify(policy.rules.filter((rule) => rule.kind === "item_group").map((rule) => [rule.ref_id, rule.classification]))

/** إضافة أو تعديل. السياسة الجديدة تُحفظ غير نشطة؛ والمستعملة في سندات لا تُغيَّر نسبتها ولا بدايتها — تُنهى وتُضاف سياسة جديدة. */
export async function saveTaxPolicy(data: any, actor: Actor): Promise<number> {
  await ensureTaxPolicyTables()
  const settings = await getSystemSettings()
  return withTenantTransaction(async () => {
    const before = Number(data.id) > 0 ? await loadLocked(Number(data.id)) : null
    const used = before ? await usage(before.id) : null
    // النسبة العامة تُثبَّت مع أول استعمال حتى لا يغيّر تعديل الإعدادات العامة لاحقاً سندات محفوظة عند إعادة حفظها
    const next = await parsePolicy(data, used?.count ? before!.standard_rate : Number(settings.tax_rate || 0) || 0)
    next.is_active = before?.is_active ?? false
    if (before && used.count) {
      if (LOCKED_AFTER_USE.some((key) => before[key] !== next[key]) || groupRulesKey(before) !== groupRulesKey(next))
        throw new TaxPolicyError("السياسة مستعملة في سندات: لا يمكن تعديل الفرع أو البداية أو النسب أو التقريب أو قواعد الأصناف. حدد تاريخ نهايتها وأضف سياسة جديدة", 409)
      if (next.end_date && next.end_date < used.last_date) throw new TaxPolicyError(`يوجد سند على هذه السياسة بتاريخ ${used.last_date} — النهاية لا تسبقه`, 409)
    }
    if (next.is_active) await assertNoOverlap(next)
    const fields = [next.name, next.branch_id, next.start_date, next.end_date, next.vat_rate, next.vat_rate_clearing, next.standard_rate, next.apply_to_unclassified, next.default_classification, next.prices_include_vat, next.vat_rounding, next.sales_tax_account_id, next.purchase_tax_account_id, next.lock_rate, next.require_tax_number_clearing, next.require_tax_number_above, next.note] as const
    const [name, branch, start, end, rate, clearing, standard, unclassified, classification, inclusive, rounding, salesAccount, purchaseAccount, lock, needClearing, needAbove, note] = fields
    if (before) await sql`
      UPDATE tax_policies_tbl SET name = ${name}, branch_id = ${branch}, start_date = ${start}::date, end_date = ${end}::date, vat_rate = ${rate}, vat_rate_clearing = ${clearing},
        standard_rate = ${standard}, apply_to_unclassified = ${unclassified}, default_classification = ${classification}, prices_include_vat = ${inclusive}, vat_rounding = ${rounding},
        sales_tax_account_id = ${salesAccount}, purchase_tax_account_id = ${purchaseAccount}, lock_rate = ${lock}, require_tax_number_clearing = ${needClearing},
        require_tax_number_above = ${needAbove}, note = ${note}, updated_by = ${actor.id}, updated_at = CURRENT_TIMESTAMP WHERE id = ${before.id}`
    else next.id = Number((await sql`
      INSERT INTO tax_policies_tbl (name, branch_id, start_date, end_date, vat_rate, vat_rate_clearing, standard_rate, apply_to_unclassified, default_classification, prices_include_vat,
        vat_rounding, sales_tax_account_id, purchase_tax_account_id, lock_rate, require_tax_number_clearing, require_tax_number_above, note, created_by)
      VALUES (${name}, ${branch}, ${start}::date, ${end}::date, ${rate}, ${clearing}, ${standard}, ${unclassified}, ${classification}, ${inclusive},
        ${rounding}, ${salesAccount}, ${purchaseAccount}, ${lock}, ${needClearing}, ${needAbove}, ${note}, ${actor.id}) RETURNING id` as any[])[0].id)
    await sql`DELETE FROM tax_policy_rules_tbl WHERE policy_id = ${next.id}`
    if (next.rules.length) await sql`
      INSERT INTO tax_policy_rules_tbl (policy_id, kind, ref_id, classification)
      SELECT ${next.id}, r.kind, r.ref_id, r.classification FROM jsonb_to_recordset(${JSON.stringify(next.rules)}::jsonb) AS r(kind varchar, ref_id int, classification smallint)`
    await writeLog(before ? "update" : "create", next, before, next, actor)
    return next.id
  })
}

export async function setTaxPolicyActive(id: number, active: boolean, actor: Actor) {
  await ensureTaxPolicyTables()
  await withTenantTransaction(async () => {
    const before = await loadLocked(id)
    if (before.is_active === active) return
    const after = { ...before, is_active: active }
    if (active) await assertNoOverlap(after)
    await sql`UPDATE tax_policies_tbl SET is_active = ${active}, activated_at = CASE WHEN ${active} THEN CURRENT_TIMESTAMP ELSE activated_at END, updated_by = ${actor.id}, updated_at = CURRENT_TIMESTAMP WHERE id = ${id}`
    await writeLog(active ? "activate" : "deactivate", after, before, after, actor)
  })
}

export async function deleteTaxPolicy(id: number, actor: Actor) {
  await ensureTaxPolicyTables()
  await withTenantTransaction(async () => {
    const before = await loadLocked(id)
    if ((await usage(id)).count) throw new TaxPolicyError("السياسة مستعملة في سندات فلا يمكن حذفها — أوقفها أو حدد تاريخ نهايتها", 409)
    if (before.is_active) throw new TaxPolicyError("أوقف السياسة قبل حذفها", 409)
    await sql`DELETE FROM tax_policies_tbl WHERE id = ${id}`
    await writeLog("delete", before, before, null, actor)
  })
}

export const policyAppliesTo = (vchType: unknown) => TAX_POLICY_VCH_TYPES.includes(Number(vchType))
