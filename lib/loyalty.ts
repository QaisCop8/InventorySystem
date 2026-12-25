import { randomInt } from "node:crypto"
import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { loadStoredSettings, saveSettingsPayload } from "@/app/api/settings/system/route"

// نظام النقاط الذهبية (نقاط) — على غرار تطبيقات الكاش باك (واو بلس): العضو يُعرَّف برقم جواله أو رقم بطاقته، يكسب نقاطاً من
// فواتير البيع (الكاشير/المطعم/فاتورة المبيعات) ويصرفها كطريقة دفع «النقاط الذهبية» في الكاشير والمطعم.
// - الإعدادات صف JSON في system_settings (loyalty_program).
// - loyalty_ledger_tbl دفتر غير قابل للتعديل: كل حركة نقاط (كسب/صرف/عكس/انتهاء/تعديل يدوي) صف بإشارة. الرصيد المخزن
//   في loyalty_members_tbl يُحدَّث مع كل صف (CHECK >= 0) ويُطابق مجموع الدفتر.
// - الكسب يُحسب «بالمزامنة» لكل فاتورة (syncVoucherEarn): الهدف من حالة الفاتورة الحالية − ما كُسب منها سابقاً ⇐ صف فرق.
//   فالإلغاء/التعديل/الحذف يصحح النقاط تلقائياً ومرة واحدة.
// - الصرف: الدفعة على «حساب مصروف النقاط الذهبية» من الإعدادات، فالقيد مدين المصروف دائن المبيعات (كقسيمة المساعدة).
// - الانتهاء: صفوف الكسب لها expires_at؛ النقاط المنتهية = ما انتهى من الكسب − كل ما خرج من الرصيد (الصرف يستهلك الأقدم أولاً).

export const LOYALTY_SETTING_KEY = "loyalty_program"
export const LOYALTY_PAYMENT_METHOD = "loyalty_points"

export type LoyaltyTier = { name: string; min_spend: number; multiplier: number }
/** سطر نسبة: عدة مجموعات بنفس النسبة */
export type LoyaltyCategoryRate = { category_ids: number[]; percent: number }
export type LoyaltySettings = {
  enabled: boolean
  program_name: string
  /** كل earn_amount من قيمة الفاتورة ⇐ earn_points نقطة */
  earn_amount: number
  earn_points: number
  /** قيمة النقطة الواحدة عند الصرف بعملة نقطة البيع */
  point_value: number
  min_redeem_points: number
  /** أعلى نسبة من الفاتورة تُدفع بالنقاط (100 = كامل الفاتورة) */
  max_redeem_percent: number
  /** 0 = لا تنتهي */
  expiry_months: number
  expense_account_id: number | null
  earn_on_sales_invoices: boolean
  /** نقاط ترحيبية عند التسجيل */
  signup_points: number
  excluded_product_ids: number[]
  excluded_category_ids: number[]
  /**
   * نسبة كسب خاصة لكل مجموعة أصناف: percent من قيمة سطر المجموعة يعود للعضو نقاطاً بقيمتها
   * (نقاط = القيمة × percent ÷ 100 ÷ قيمة النقطة). المجموعات بلا نسبة تتبع القاعدة العامة.
   */
  category_rates: LoyaltyCategoryRate[]
  /** مستويات حسب مشتريات آخر 12 شهراً؛ multiplier يضاعف نقاط الكسب */
  tiers: LoyaltyTier[]
  sms_on_earn: boolean
  sms_template: string
}

export const DEFAULT_LOYALTY_SETTINGS: LoyaltySettings = {
  enabled: false, program_name: "النقاط الذهبية", earn_amount: 10, earn_points: 1, point_value: 0.1, min_redeem_points: 50,
  max_redeem_percent: 100, expiry_months: 12, expense_account_id: null, earn_on_sales_invoices: true, signup_points: 0,
  excluded_product_ids: [], excluded_category_ids: [], category_rates: [],
  tiers: [
    { name: "فضي", min_spend: 0, multiplier: 1 },
    { name: "ذهبي", min_spend: 3000, multiplier: 1.5 },
    { name: "بلاتيني", min_spend: 10000, multiplier: 2 },
  ],
  sms_on_earn: false,
  sms_template: "[CompanyName]: ربحت [Points] نقطة، رصيدك [Balance] نقطة بقيمة [Value]. شكراً لزيارتك",
}

export class LoyaltyError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const num = (value: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}
const ids = (value: unknown) => Array.isArray(value) ? [...new Set(value.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))] : []
export const round2 = (value: number) => Math.round(value * 100) / 100
/** سطور النسب: كل مجموعة في سطر واحد فقط (الأول يغلب)، نسبة 0..100. الشكل القديم {category_id} يُقبل. */
const categoryRates = (value: unknown): LoyaltyCategoryRate[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<number>()
  const rows: LoyaltyCategoryRate[] = []
  for (const row of value as any[]) {
    const raw = Array.isArray(row?.category_ids) ? row.category_ids : row?.category_id != null ? [row.category_id] : []
    const category_ids = ids(raw).filter((id) => !seen.has(id))
    if (!category_ids.length) continue
    category_ids.forEach((id) => seen.add(id))
    rows.push({ category_ids, percent: num(row?.percent, 0, 0, 100) })
  }
  return rows
}

export function normalizeLoyaltySettings(raw: unknown): LoyaltySettings {
  let input: any = raw
  if (typeof raw === "string") { try { input = JSON.parse(raw) } catch { input = {} } }
  if (!input || typeof input !== "object") input = {}
  const d = DEFAULT_LOYALTY_SETTINGS
  const tiers = Array.isArray(input.tiers)
    ? input.tiers.map((tier: any) => ({ name: String(tier?.name || "").trim().slice(0, 40), min_spend: num(tier?.min_spend, 0), multiplier: num(tier?.multiplier, 1, 0, 20) }))
        .filter((tier: LoyaltyTier) => tier.name).sort((a: LoyaltyTier, b: LoyaltyTier) => a.min_spend - b.min_spend).slice(0, 8)
    : d.tiers
  return {
    enabled: input.enabled === true,
    program_name: ((name) => name && name !== "نقاط الولاء" ? name : d.program_name)(String(input.program_name ?? d.program_name).trim().slice(0, 60)), // الاسم القديم الافتراضي ⇐ «النقاط الذهبية»
    earn_amount: num(input.earn_amount, d.earn_amount, 0.01) || d.earn_amount,
    earn_points: num(input.earn_points, d.earn_points, 0),
    point_value: num(input.point_value, d.point_value, 0),
    min_redeem_points: num(input.min_redeem_points, d.min_redeem_points, 0),
    max_redeem_percent: num(input.max_redeem_percent, d.max_redeem_percent, 0, 100),
    expiry_months: Math.round(num(input.expiry_months, d.expiry_months, 0, 120)),
    expense_account_id: Number(input.expense_account_id) > 0 ? Number(input.expense_account_id) : null,
    earn_on_sales_invoices: input.earn_on_sales_invoices !== false,
    signup_points: num(input.signup_points, 0, 0, 1_000_000),
    excluded_product_ids: ids(input.excluded_product_ids),
    excluded_category_ids: ids(input.excluded_category_ids),
    category_rates: categoryRates(input.category_rates),
    tiers,
    sms_on_earn: input.sms_on_earn === true,
    sms_template: String(input.sms_template ?? d.sms_template).slice(0, 400),
  }
}

export async function getLoyaltySettings(): Promise<LoyaltySettings> {
  const settings = await loadStoredSettings()
  return normalizeLoyaltySettings(settings[LOYALTY_SETTING_KEY])
}

export async function saveLoyaltySettings(input: unknown) {
  const normalized = normalizeLoyaltySettings(input)
  await saveSettingsPayload({ [LOYALTY_SETTING_KEY]: JSON.stringify(normalized) }, await loadStoredSettings())
  return normalized
}

export function ensureLoyaltyTables() {
  return runSchemaOnce("lib/loyalty.ts#ensureLoyaltyTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS loyalty_members_tbl (
        id SERIAL PRIMARY KEY,
        phone VARCHAR(20) NOT NULL,
        card_number VARCHAR(30) NOT NULL,
        name VARCHAR(150) NOT NULL DEFAULT '',
        account_id INTEGER,
        birth_date DATE,
        points_balance NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
        status INTEGER NOT NULL DEFAULT 1,
        branch_id INTEGER,
        notes TEXT,
        created_by INTEGER,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_members_phone ON loyalty_members_tbl (phone)`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_members_card ON loyalty_members_tbl (card_number)`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_members_account ON loyalty_members_tbl (account_id) WHERE account_id IS NOT NULL`
    await sql`
      CREATE TABLE IF NOT EXISTS loyalty_ledger_tbl (
        id SERIAL PRIMARY KEY,
        member_id INTEGER NOT NULL REFERENCES loyalty_members_tbl(id),
        kind VARCHAR(20) NOT NULL,
        points NUMERIC(14,2) NOT NULL,
        amount NUMERIC(18,2) NOT NULL DEFAULT 0,
        balance_after NUMERIC(14,2),
        voucher_id INTEGER,
        expires_at DATE,
        idem_key VARCHAR(80) UNIQUE,
        note TEXT,
        branch_id INTEGER,
        created_by INTEGER,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    await sql`CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_member ON loyalty_ledger_tbl (member_id, created_at)`
    await sql`CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_voucher ON loyalty_ledger_tbl (voucher_id) WHERE voucher_id IS NOT NULL`
    await sql`ALTER TABLE voucher_header_tbl ADD COLUMN IF NOT EXISTS loyalty_member_id INTEGER`
    await sql`CREATE INDEX IF NOT EXISTS idx_voucher_header_loyalty_member ON voucher_header_tbl (loyalty_member_id) WHERE loyalty_member_id IS NOT NULL`
  })
}

export const LOYALTY_KIND_LABELS: Record<string, string> = {
  earn: "كسب نقاط", reverse_earn: "عكس كسب", redeem: "صرف نقاط", reverse_redeem: "إرجاع صرف", expire: "انتهاء صلاحية",
  adjust: "تعديل يدوي", signup: "نقاط ترحيبية",
}

/** رقم الجوال بصيغة محلية موحّدة (05xxxxxxxx): أرقام فقط، 970/972 ⇐ 0. */
export function normalizePhone(raw: unknown) {
  let digits = String(raw ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "").replace(/^00/, "")
  if (/^(970|972)\d{9}$/.test(digits)) digits = `0${digits.slice(3)}`
  if (/^5\d{8}$/.test(digits)) digits = `0${digits}`
  return digits
}

async function newCardNumber() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const card = `7${String(randomInt(0, 1e9)).padStart(9, "0")}`
    if (!(await sql`SELECT 1 FROM loyalty_members_tbl WHERE card_number = ${card}`).length) return card
  }
  throw new LoyaltyError("تعذر توليد رقم بطاقة")
}

const MEMBER_SELECT = sql`
  SELECT m.id, m.phone, m.card_number, m.name, m.account_id, a.name account_name, to_char(m.birth_date, 'YYYY-MM-DD') birth_date,
    m.points_balance::float8 points_balance, m.status, m.branch_id, COALESCE(m.notes, '') notes, m.created_at
  FROM loyalty_members_tbl m LEFT JOIN account_tbl a ON a.id = m.account_id`

export type LoyaltyMember = { id: number; phone: string; card_number: string; name: string; account_id: number | null; account_name: string | null; birth_date: string | null; points_balance: number; status: number; branch_id: number | null; notes: string }

/** بحث عضو برقم الجوال أو رقم البطاقة (للكاشير) أو المعرّف أو الحساب. */
export async function findMember(input: { id?: number; query?: string; accountId?: number; lock?: boolean }): Promise<LoyaltyMember | null> {
  await ensureLoyaltyTables()
  let rows: any[] = []
  if (input.id) rows = await sql`${MEMBER_SELECT} WHERE m.id = ${input.id}`
  else if (input.accountId) rows = await sql`${MEMBER_SELECT} WHERE m.account_id = ${input.accountId}`
  else if (input.query) {
    const raw = String(input.query).trim()
    const phone = normalizePhone(raw)
    rows = await sql`${MEMBER_SELECT} WHERE m.card_number = ${raw} OR (${phone.length >= 7} AND m.phone = ${phone}) LIMIT 1`
  }
  const member = rows[0]
  if (!member) return null
  if (input.lock) await sql`SELECT id FROM loyalty_members_tbl WHERE id = ${member.id} FOR UPDATE`
  return member as LoyaltyMember
}

/** إدراج صف دفتر + تحديث الرصيد (الصف أولاً؛ نفس idem_key ⇐ لا شيء). يرجع الرصيد الجديد أو null إن كان مكرراً. */
async function postLedger(entry: { memberId: number; kind: string; points: number; amount?: number; voucherId?: number | null; expiresAt?: string | null; idemKey?: string | null; note?: string | null; branchId?: number | null; userId?: number | null }) {
  const points = round2(entry.points)
  if (!points) return null
  const updated = (await sql`
    UPDATE loyalty_members_tbl SET points_balance = points_balance + ${points}, updated_at = NOW()
    WHERE id = ${entry.memberId} AND points_balance + ${points} >= 0
    RETURNING points_balance::float8 balance`)[0]
  if (!updated) throw new LoyaltyError("رصيد النقاط غير كافٍ")
  const inserted = await sql`
    INSERT INTO loyalty_ledger_tbl (member_id, kind, points, amount, balance_after, voucher_id, expires_at, idem_key, note, branch_id, created_by)
    VALUES (${entry.memberId}, ${entry.kind}, ${points}, ${round2(entry.amount || 0)}, ${updated.balance}, ${entry.voucherId ?? null}, ${entry.expiresAt ?? null},
      ${entry.idemKey ?? null}, ${entry.note ?? null}, ${entry.branchId ?? null}, ${entry.userId ?? null})
    ON CONFLICT (idem_key) DO NOTHING RETURNING id`
  if (!inserted.length) {
    // مكرر: نعيد الرصيد كما كان (الأمر نفسه في المعاملة)
    await sql`UPDATE loyalty_members_tbl SET points_balance = points_balance - ${points} WHERE id = ${entry.memberId}`
    return null
  }
  return Number(updated.balance)
}

const addMonths = (date: string, months: number) => {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + months)
  return d.toISOString().slice(0, 10)
}
const today = () => new Date().toISOString().slice(0, 10)

/** يسجّل انتهاء النقاط المستحقة لعضو (كسل: عند البحث والصرف والتقارير). */
export async function expireMemberPoints(memberId: number) {
  // المنح: صافي كل فاتورة (كسب − عكس كسبها) أو صف منح مستقل (ترحيبية/تعديل موجب) بتاريخ انتهائه.
  // المستهلك: الصرف الصافي (صرف − إرجاعه) + التعديلات السالبة + ما انتهى سابقاً. عكس الكسب لا يُعدّ استهلاكاً.
  const row = (await sql`
    WITH grants AS (
      SELECT COALESCE('v' || voucher_id::text, 'r' || id::text) k, SUM(points) net, MIN(expires_at) FILTER (WHERE points > 0) exp
      FROM loyalty_ledger_tbl
      WHERE member_id = ${memberId} AND (kind IN ('earn', 'reverse_earn', 'signup') OR (kind = 'adjust' AND points > 0))
      GROUP BY 1
    )
    SELECT
      COALESCE((SELECT SUM(GREATEST(net, 0)) FROM grants WHERE exp IS NOT NULL AND exp <= CURRENT_DATE), 0)::float8 expired_earned,
      COALESCE((SELECT -SUM(points) FROM loyalty_ledger_tbl WHERE member_id = ${memberId}
        AND (kind IN ('redeem', 'reverse_redeem', 'expire') OR (kind = 'adjust' AND points < 0))), 0)::float8 consumed,
      (SELECT points_balance::float8 FROM loyalty_members_tbl WHERE id = ${memberId}) balance`)[0]
  if (!row) return 0
  const due = round2(Math.min(Number(row.balance || 0), Number(row.expired_earned) - Number(row.consumed)))
  if (due <= 0) return 0
  await postLedger({ memberId, kind: "expire", points: -due, idemKey: `expire:${memberId}:${today()}:${due}`, note: "انتهاء صلاحية النقاط" })
  return due
}

/** مشتريات العضو خلال 12 شهراً (أساس الكسب) ⇐ المستوى. */
/** excludeVoucherId: مستوى فاتورة يُحسب دون مشترياتها هي (وإلا رفعتها لمستوى أعلى فتتضاعف نقاطها عند كل إعادة مزامنة). */
export async function memberTier(memberId: number, settings: LoyaltySettings, excludeVoucherId = 0) {
  const spend = Number((await sql`
    SELECT COALESCE(SUM(amount) FILTER (WHERE kind = 'earn'), 0) - COALESCE(SUM(amount) FILTER (WHERE kind = 'reverse_earn'), 0) spend
    FROM loyalty_ledger_tbl WHERE member_id = ${memberId} AND created_at >= NOW() - INTERVAL '12 months'
      AND (voucher_id IS NULL OR voucher_id <> ${excludeVoucherId})`)[0]?.spend || 0)
  const tiers = settings.tiers.length ? settings.tiers : [{ name: "", min_spend: 0, multiplier: 1 }]
  let tier = tiers[0]
  for (const candidate of tiers) if (spend >= candidate.min_spend) tier = candidate
  const next = tiers.find((candidate) => candidate.min_spend > spend) || null
  return { tier, spend: round2(spend), next }
}

/** ملخص العضو للكاشير/البوابة: الرصيد بعد الانتهاء، قيمته، المستوى، وما يمكن صرفه. */
export async function memberSummary(member: LoyaltyMember, settings?: LoyaltySettings) {
  const config = settings || (await getLoyaltySettings())
  await expireMemberPoints(member.id)
  const fresh = (await sql`SELECT points_balance::float8 b FROM loyalty_members_tbl WHERE id = ${member.id}`)[0]
  const balance = Number(fresh?.b || 0)
  const { tier, spend, next } = await memberTier(member.id, config)
  const expiring = config.expiry_months ? (await sql`
    SELECT COALESCE(SUM(points), 0)::float8 p, MIN(expires_at)::text d FROM loyalty_ledger_tbl
    WHERE member_id = ${member.id} AND points > 0 AND expires_at > CURRENT_DATE AND expires_at <= CURRENT_DATE + 30`)[0] : null
  return {
    ...member, points_balance: balance, value: round2(balance * config.point_value), tier: tier.name, multiplier: tier.multiplier, spend_12m: spend,
    next_tier: next ? { name: next.name, remaining: round2(next.min_spend - spend) } : null,
    can_redeem: member.status === 1 && balance >= config.min_redeem_points && config.point_value > 0,
    expiring_soon: expiring && Number(expiring.p) > 0 ? { points: Math.min(balance, Number(expiring.p)), first_date: expiring.d } : null,
  }
}

// حذف عضو: الدفتر غير قابل للتعديل ⇐ يُحذف فقط عضو بلا أي حركة نقاط؛ غير ذلك يُوقف (status 3) بدلاً من الحذف
export async function deleteMember(id: number) {
  await ensureLoyaltyTables()
  const member = (await sql`SELECT id FROM loyalty_members_tbl WHERE id = ${id} FOR UPDATE`)[0]
  if (!member) throw new LoyaltyError("العضو غير موجود", 404)
  if ((await sql`SELECT 1 FROM loyalty_ledger_tbl WHERE member_id = ${id} LIMIT 1`).length) throw new LoyaltyError("لا يمكن حذف عضو عليه حركات نقاط — عدّل حالته إلى موقوف بدلاً من ذلك", 409)
  await sql`DELETE FROM loyalty_members_tbl WHERE id = ${id}`
}

export async function saveMember(input: any, userId: number | null) {
  await ensureLoyaltyTables()
  const phone = normalizePhone(input.phone)
  if (phone.length < 9 || phone.length > 15) throw new LoyaltyError("رقم الجوال غير صحيح")
  const name = String(input.name || "").trim().slice(0, 150)
  const accountId = Number(input.account_id) > 0 ? Number(input.account_id) : null
  const birth = /^\d{4}-\d{2}-\d{2}$/.test(String(input.birth_date || "")) ? String(input.birth_date) : null
  const status = Number(input.status) === 3 ? 3 : 1
  const notes = String(input.notes || "").slice(0, 500) || null
  const id = Number(input.id) || 0
  const duplicate = (await sql`SELECT id FROM loyalty_members_tbl WHERE phone = ${phone} AND id <> ${id}`)[0]
  if (duplicate) throw new LoyaltyError("رقم الجوال مسجل لعضو آخر", 409)
  if (accountId && (await sql`SELECT id FROM loyalty_members_tbl WHERE account_id = ${accountId} AND id <> ${id}`)[0]) throw new LoyaltyError("الحساب مرتبط بعضو آخر", 409)
  if (id) {
    const card = String(input.card_number || "").trim()
    if (card && (await sql`SELECT id FROM loyalty_members_tbl WHERE card_number = ${card} AND id <> ${id}`)[0]) throw new LoyaltyError("رقم البطاقة مستخدم", 409)
    const rows = await sql`
      UPDATE loyalty_members_tbl SET phone = ${phone}, name = ${name}, account_id = ${accountId}, birth_date = ${birth}, status = ${status}, notes = ${notes},
        card_number = COALESCE(NULLIF(${card}, ''), card_number), updated_at = NOW()
      WHERE id = ${id} RETURNING id`
    if (!rows.length) throw new LoyaltyError("العضو غير موجود", 404)
    return id
  }
  const card = String(input.card_number || "").trim() || (await newCardNumber())
  if ((await sql`SELECT id FROM loyalty_members_tbl WHERE card_number = ${card}`)[0]) throw new LoyaltyError("رقم البطاقة مستخدم", 409)
  const created = (await sql`
    INSERT INTO loyalty_members_tbl (phone, card_number, name, account_id, birth_date, status, branch_id, notes, created_by)
    VALUES (${phone}, ${card}, ${name}, ${accountId}, ${birth}, ${status}, ${Number(input.branch_id) || null}, ${notes}, ${userId})
    RETURNING id`)[0]
  const settings = await getLoyaltySettings()
  if (settings.enabled && settings.signup_points > 0) {
    await postLedger({
      memberId: Number(created.id), kind: "signup", points: settings.signup_points, idemKey: `signup:${created.id}`, note: "نقاط ترحيبية",
      expiresAt: settings.expiry_months ? addMonths(today(), settings.expiry_months) : null, userId,
    })
  }
  return Number(created.id)
}

export async function adjustMemberPoints(memberId: number, points: number, note: string, userId: number | null) {
  if (!Number.isFinite(points) || !points) throw new LoyaltyError("عدد النقاط غير صالح")
  if (!String(note || "").trim()) throw new LoyaltyError("سبب التعديل مطلوب")
  await sql`SELECT id FROM loyalty_members_tbl WHERE id = ${memberId} FOR UPDATE`
  const settings = await getLoyaltySettings()
  return postLedger({
    memberId, kind: "adjust", points, note: String(note).slice(0, 300), userId,
    expiresAt: points > 0 && settings.expiry_months ? addMonths(today(), settings.expiry_months) : null,
  })
}

// ───────────────────────── الكسب لكل فاتورة ─────────────────────────

const SALES_INVOICE = 12
const SALES_RETURN = 16

/** نقاط مبلغ حسب القاعدة العامة (كل earn_amount ⇐ earn_points). */
const generalPoints = (amount: number, settings: LoyaltySettings) => amount / settings.earn_amount * settings.earn_points

/**
 * كسب فاتورة قبل مضاعف المستوى. الأساس = إجمالي الفاتورة − المدفوع بالنقاط، يُوزَّع على السطور بنسبة قيمتها
 * (فتُحمَّل خصومات الفاتورة على كل سطر). السطر المستثنى لا يكسب، وسطر مجموعة لها نسبة خاصة يكسب
 * قيمته × النسبة ÷ قيمة النقطة، والباقي حسب القاعدة العامة. base = مجموع حصص السطور الكاسبة (لحساب المستوى).
 */
async function voucherEarn(voucher: any, settings: LoyaltySettings) {
  const loyaltyPaid = Number((await sql`
    SELECT COALESCE(SUM(amount), 0) s FROM pos_sale_payments_tbl WHERE voucher_id = ${voucher.id} AND payment_method = ${LOYALTY_PAYMENT_METHOD}`.catch(() => [{ s: 0 }]))[0]?.s || 0)
  const total = Math.max(0, Number(voucher.amount || 0) - loyaltyPaid)
  const rates = new Map(settings.point_value > 0 ? settings.category_rates.flatMap((r) => r.category_ids.map((id) => [id, r.percent] as const)) : [])
  if (!settings.excluded_product_ids.length && !settings.excluded_category_ids.length && !rates.size) {
    return { base: round2(total), points: generalPoints(total, settings) }
  }
  const lines = await sql`
    SELECT v.item_id, p.category_id, p.main_stock_id, GREATEST(0, COALESCE(v.qnty, 0) * COALESCE(v.price, 0) * (1 - COALESCE(v.discount, 0) / 100) - COALESCE(v.campaign_discount, 0))::float8 line
    FROM voucher_items_tbl v LEFT JOIN products p ON p.id = v.item_id
    WHERE v.voucher_id = ${voucher.id}` as any[]
  const lineSum = lines.reduce((sum, row) => sum + Number(row.line || 0), 0)
  if (!(lineSum > 0)) return { base: round2(total), points: generalPoints(total, settings) }
  const excludedProducts = new Set(settings.excluded_product_ids), excludedGroups = new Set(settings.excluded_category_ids)
  let base = 0, points = 0
  for (const row of lines) {
    const share = Number(row.line || 0) * total / lineSum
    const groupId = Number(row.category_id) || 0, mainGroupId = Number(row.main_stock_id) || 0
    if (!share || excludedProducts.has(Number(row.item_id)) || excludedGroups.has(groupId)) continue
    base += share
    // نسبة مجموعة الصنف أولاً، ثم نسبة مجموعته الرئيسية (مثل «المشروبات» لكل أصنافها)
    const percent = rates.has(groupId) ? rates.get(groupId) : rates.get(mainGroupId)
    points += percent === undefined ? generalPoints(share, settings) : share * percent / 100 / settings.point_value
  }
  return { base: round2(base), points }
}

/**
 * يجعل نقاط الكسب لفاتورة مطابقة لحالتها الحالية: (الهدف − ما سُجّل) ⇐ صف earn أو reverse_earn.
 * forceZero: الإلغاء/الحذف (قد يُستدعى قبل تحديث الحالة). المردود (16) ينقص النقاط بقدر قيمته.
 * يُستدعى داخل معاملة الحفظ. يرجع النقاط المضافة (للرسالة).
 */
export async function syncVoucherEarn(voucherId: number, options: { forceZero?: boolean; userId?: number | null } = {}) {
  await ensureLoyaltyTables()
  const voucher = (await sql`SELECT id, vch_type, vch_date, amount, status, account_id, loyalty_member_id, branch_id, pos_point_id FROM voucher_header_tbl WHERE id = ${voucherId}`)[0]
  const recorded = (await sql`
    SELECT member_id, COALESCE(SUM(points), 0)::float8 points,
      COALESCE(SUM(CASE WHEN kind = 'earn' THEN amount ELSE -amount END), 0)::float8 amount FROM loyalty_ledger_tbl
    WHERE voucher_id = ${voucherId} AND kind IN ('earn', 'reverse_earn') GROUP BY member_id`) as any[]
  const settings = await getLoyaltySettings()
  let memberId = Number(voucher?.loyalty_member_id) || 0
  const isPos = Number(voucher?.pos_point_id) > 0
  if (!memberId && voucher?.account_id && settings.earn_on_sales_invoices && !isPos) {
    memberId = Number((await sql`SELECT id FROM loyalty_members_tbl WHERE account_id = ${voucher.account_id} AND status = 1`)[0]?.id) || 0
  }
  const type = Number(voucher?.vch_type)
  let target = 0, base = 0
  const live = voucher && !options.forceZero && Number(voucher.status) !== 3 && (type === SALES_INVOICE || type === SALES_RETURN)
  if (live && memberId && settings.enabled && settings.earn_amount > 0) {
    const earn = await voucherEarn(voucher, settings)
    base = earn.base
    const { tier } = await memberTier(memberId, settings, voucherId)
    target = Math.floor(earn.points * (tier.multiplier || 1) * 100 + 1e-6) / 100
    if (type === SALES_RETURN) { target = -target; base = -base }
  } else if (live && memberId && !settings.enabled) {
    // البرنامج موقوف: لا كسب جديد، لكن ما كُسب سابقاً من هذه الفاتورة يبقى
    return 0
  }
  let added = 0
  // عضو تغيّر على الفاتورة: يُعكس كل ما سُجّل لغيره
  for (const row of recorded) {
    const desired = Number(row.member_id) === memberId ? target : 0
    const delta = round2(desired - Number(row.points))
    if (!delta) continue
    await sql`SELECT id FROM loyalty_members_tbl WHERE id = ${row.member_id} FOR UPDATE`
    const balance = Number((await sql`SELECT points_balance::float8 b FROM loyalty_members_tbl WHERE id = ${row.member_id}`)[0]?.b || 0)
    // النقاط المصروفة مسبقاً لا تُسحب تحت الصفر
    const applied = delta < 0 ? -Math.min(balance, -delta) : delta
    if (applied) await postLedger({
      memberId: Number(row.member_id), kind: applied > 0 ? "earn" : "reverse_earn", points: applied,
      // المبلغ (أساس المستوى) بنسبة النقاط: الزيادة من أساس الفاتورة الحالي، والعكس من نسبة ما سُجّل
      amount: applied > 0 && target ? Math.abs(base) * applied / Math.abs(target) : Number(row.points) ? Math.abs(Number(row.amount) * applied / Number(row.points)) : 0,
      voucherId, branchId: Number(voucher?.branch_id) || null, userId: options.userId ?? null,
      expiresAt: applied > 0 && settings.expiry_months ? addMonths(String(voucher?.vch_date || today()), settings.expiry_months) : null,
      note: delta < 0 ? (options.forceZero || Number(voucher?.status) === 3 ? "إلغاء الفاتورة" : "تعديل الفاتورة") : null,
    })
    if (Number(row.member_id) === memberId && applied > 0) added += applied
  }
  if (memberId && target && !recorded.some((row) => Number(row.member_id) === memberId)) {
    await sql`SELECT id FROM loyalty_members_tbl WHERE id = ${memberId} AND status = 1 FOR UPDATE`
    let points = target
    if (points < 0) {
      const balance = Number((await sql`SELECT points_balance::float8 b FROM loyalty_members_tbl WHERE id = ${memberId}`)[0]?.b || 0)
      points = -Math.min(balance, -points)
    }
    if (points) {
      await postLedger({
        memberId, kind: points > 0 ? "earn" : "reverse_earn", points, amount: Math.abs(base), voucherId, branchId: Number(voucher?.branch_id) || null, userId: options.userId ?? null,
        expiresAt: points > 0 && settings.expiry_months ? addMonths(String(voucher?.vch_date || today()), settings.expiry_months) : null,
        note: type === SALES_RETURN ? "مردود مبيعات" : null,
      })
      if (points > 0) added += points
    }
  }
  return round2(added)
}

// ───────────────────────── الصرف (طريقة دفع) ─────────────────────────

/** فحص دفعة «النقاط الذهبية» قبل حفظ فاتورة الكاشير/المطعم. يقفل صف العضو حتى نهاية المعاملة. */
export async function checkLoyaltyPayment(input: { memberId: number; amount: number; invoiceTotal: number }) {
  const settings = await getLoyaltySettings()
  if (!settings.enabled) throw new LoyaltyError("برنامج النقاط الذهبية غير مفعل")
  if (!settings.expense_account_id) throw new LoyaltyError("حدد حساب مصروف النقاط الذهبية في إعدادات برنامج النقاط الذهبية")
  if (!(settings.point_value > 0)) throw new LoyaltyError("قيمة النقطة غير محددة في إعدادات برنامج النقاط الذهبية")
  const member = await findMember({ id: input.memberId, lock: true })
  if (!member || member.status !== 1) throw new LoyaltyError("عضو النقاط الذهبية غير موجود أو موقوف")
  await expireMemberPoints(member.id)
  const balance = Number((await sql`SELECT points_balance::float8 b FROM loyalty_members_tbl WHERE id = ${member.id}`)[0]?.b || 0)
  const amount = round2(input.amount)
  const points = round2(amount / settings.point_value)
  if (!(amount > 0)) throw new LoyaltyError("مبلغ النقاط غير صالح")
  if (points < settings.min_redeem_points - 0.001) throw new LoyaltyError(`أقل عدد نقاط للصرف ${settings.min_redeem_points}`)
  if (points > balance + 0.004) throw new LoyaltyError(`رصيد النقاط غير كافٍ (المتاح ${balance} نقطة = ${round2(balance * settings.point_value)})`)
  const cap = round2(input.invoiceTotal * settings.max_redeem_percent / 100)
  if (amount > cap + 0.009) throw new LoyaltyError(`أقصى مبلغ يُدفع بالنقاط لهذه الفاتورة ${cap.toFixed(2)} (${settings.max_redeem_percent}%)`)
  return { member, points, amount, settings }
}

export async function redeemLoyaltyPoints(input: { memberId: number; points: number; amount: number; voucherId: number; clientSaleId: string; branchId: number | null; userId: number | null }) {
  const balance = await postLedger({
    memberId: input.memberId, kind: "redeem", points: -input.points, amount: input.amount, voucherId: input.voucherId,
    idemKey: `redeem:${input.clientSaleId || input.voucherId}`, branchId: input.branchId, userId: input.userId,
  })
  if (balance === null) throw new LoyaltyError("تم صرف نقاط هذه العملية مسبقاً", 409)
  return balance
}

/** إلغاء فاتورة: يُرجع النقاط المصروفة ويعكس المكتسبة (مرة واحدة). */
export async function reverseLoyaltyForVoucher(voucherId: number, userId: number | null = null) {
  const exists = (await sql`SELECT to_regclass('loyalty_ledger_tbl') t`)[0]
  if (!exists?.t) return
  const redeems = await sql`
    SELECT l.* FROM loyalty_ledger_tbl l WHERE l.voucher_id = ${voucherId} AND l.kind = 'redeem'
      AND NOT EXISTS (SELECT 1 FROM loyalty_ledger_tbl r WHERE r.idem_key = 'reverse_redeem:' || l.id)
    ORDER BY l.id`
  for (const entry of redeems) {
    await sql`SELECT id FROM loyalty_members_tbl WHERE id = ${entry.member_id} FOR UPDATE`
    await postLedger({
      memberId: Number(entry.member_id), kind: "reverse_redeem", points: -Number(entry.points), amount: Number(entry.amount), voucherId,
      idemKey: `reverse_redeem:${entry.id}`, note: "إلغاء الفاتورة", userId,
    })
  }
  await syncVoucherEarn(voucherId, { forceZero: true, userId })
}

// ───────────────────────── رسالة SMS بعد الكسب ─────────────────────────

/** يُستدعى بعد الحفظ (خارج المعاملة الحرجة): يرسل في الخلفية على قاعدة الشركة الحالية، ولا يرمي. */
export async function queueLoyaltySms(memberId: number, earned: number, voucherId: number | null, userId: string | null) {
  try {
    if (!(earned > 0)) return
    const settings = await getLoyaltySettings()
    if (!settings.sms_on_earn || !settings.sms_template.trim()) return
    const { resolveCurrentDbName, withTenantDb } = await import("@/lib/database")
    const dbName = await resolveCurrentDbName()
    void withTenantDb(dbName, async () => {
      try {
        // بعد اكتمال معاملة الحفظ (الرصيد الجديد يُقرأ بعد الالتزام)
        await new Promise((resolve) => setTimeout(resolve, 2500))
        const { getSmsSettings, sendSmsRaw, logSms } = await import("@/lib/sms")
        const sms = await getSmsSettings()
        if (!sms.enabled) return
        const member = await findMember({ id: memberId })
        if (!member) return
        const stored = await loadStoredSettings()
        const balance = Number(member.points_balance)
        const message = Object.entries({
          "[CustomerName]": member.name || "", "[Points]": String(earned), "[Balance]": String(balance),
          "[Value]": round2(balance * settings.point_value).toFixed(2), "[CompanyName]": String(stored.company_name || ""), "[CardNumber]": member.card_number,
        }).reduce((text, [key, value]) => text.split(key).join(value), settings.sms_template)
        const result = await sendSmsRaw(member.phone, message, sms)
        await logSms({ docKey: "loyalty", documentId: voucherId, accountId: member.account_id, partyName: member.name, mobile: member.phone, message, result, auto: true, userId })
      } catch (error) {
        console.error("[loyalty] sms failed", error)
      }
    })
  } catch (error) {
    console.error("[loyalty] sms queue failed", error)
  }
}

/** بوابة العملاء: رصيد نقاط العميل إن كان حسابه مرتبطاً بعضو والبرنامج مفعلاً — لا يرمي أبداً. */
export async function portalLoyalty(accountId: number) {
  try {
    const settings = await getLoyaltySettings()
    if (!settings.enabled || !(await sql`SELECT to_regclass('loyalty_members_tbl') t`)[0]?.t) return null
    const member = await findMember({ accountId })
    if (!member || member.status !== 1) return null
    const { withTenantTransaction } = await import("@/lib/database")
    const summary = await withTenantTransaction(() => memberSummary(member, settings))
    return {
      program_name: settings.program_name, card_number: summary.card_number, points: summary.points_balance, value: summary.value,
      tier: summary.tier, next_tier: summary.next_tier, expiring_soon: summary.expiring_soon, min_redeem_points: settings.min_redeem_points,
    }
  } catch (error) {
    console.error("[loyalty] portal", error)
    return null
  }
}
