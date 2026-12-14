import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { createAutoJournal, getBaseCurrencyId, getRateByDate, INTERNAL_VOUCHER, round2, AutoJournalError } from "@/lib/auto-journals"
import { loadStoredSettings, saveSettingsPayload } from "@/app/api/settings/system/route"

// الكمبيالات (2026-12-14) — على غرار وحدة الكمبيالات في الشامل (BillPage/BillPayment) مع ما تتيحه أنظمة أوراق القبض والدفع:
// - «إصدار» = مجموعة كمبيالات لطرف واحد (bill_note_sets_tbl) تُولَّد أقساطاً (عدد/مبلغ/كل شهر أو كل N يوم) مع الكفيل و«قيمة عن».
// - الحركات على الكمبيالة (bill_note_moves_tbl): تسديد (جزئي/كلي)، تجيير لمورد (الواردة)، ارتداد/احتجاج، إغلاق.
//   التراجع عن أي حركة = إلغاؤها مع قيدها؛ حالة الكمبيالة تُشتق من حركاتها الفعالة (recalcBillNote).
// - المحاسبة: «حساب الكمبيالات» (أوراق قبض للواردة/أوراق دفع للصادرة) في الإعدادات اختياري:
//   • غير محدد (طريقة الشامل): الإصدار بلا قيد، والتسديد يُقيَّد على حساب الطرف مباشرة.
//   • محدد: الإصدار يقيد من الطرف إلى حساب الكمبيالات، والتسديد/التجيير يقفله، والارتداد يعيد المتبقي على الطرف.

export type BillDirection = 1 | 2 // 1 = واردة (لنا على العميل) · 2 = صادرة (علينا للمورد)
export const BILL_DIRECTION_LABEL: Record<BillDirection, string> = { 1: "واردة", 2: "صادرة" }

export const BILL_STATUS = { UNPAID: 1, PARTIAL: 2, PAID: 3, CLOSED: 4, PROTESTED: 5, ENDORSED: 6 } as const
export const BILL_STATUS_LABEL: Record<number, string> = {
  1: "غير مسددة", 2: "مسددة جزئياً", 3: "مسددة", 4: "مغلقة", 5: "مرتدة", 6: "مجيّرة",
}
export type BillMoveKind = "payment" | "endorse" | "protest" | "close"
export const BILL_MOVE_LABEL: Record<BillMoveKind, string> = { payment: "تسديد", endorse: "تجيير", protest: "ارتداد / احتجاج", close: "إغلاق" }

export const BILL_SETTINGS_KEY = "bill_notes_settings"
export type BillNoteSettings = {
  receivable_account_id: number | null // أوراق القبض (الكمبيالات الواردة)
  payable_account_id: number | null // أوراق الدفع (الكمبيالات الصادرة)
  default_cash_account_id: number | null // الصندوق الافتراضي في التسديد
  due_alert_days: number // تنبيه الاستحقاق: الكمبيالات المستحقة خلال N يوم
}

const num = (value: unknown) => Number(value) || 0
const idOrNull = (value: unknown) => (Number(value) > 0 ? Number(value) : null)
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : "")
const today = () => new Date().toISOString().slice(0, 10)

export class BillNoteError extends Error {}

export async function ensureBillNoteTables() {
  return runSchemaOnce("lib/bill-notes.ts#ensureBillNoteTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS bill_note_sets_tbl (
        id SERIAL PRIMARY KEY,
        direction SMALLINT NOT NULL,
        ref_code VARCHAR(30) NOT NULL,
        set_date DATE NOT NULL DEFAULT CURRENT_DATE,
        account_id INTEGER NOT NULL,
        branch_id INTEGER,
        currency_id INTEGER,
        rate NUMERIC(18,6) NOT NULL DEFAULT 1,
        total_amount NUMERIC(18,3) NOT NULL DEFAULT 0,
        bondsman VARCHAR(150),
        bondsman2 VARCHAR(150),
        bondsman_address VARCHAR(250),
        payment_for VARCHAR(250),
        note TEXT,
        issue_journal_id INTEGER,
        status SMALLINT NOT NULL DEFAULT 1,
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS bill_note_sets_code_uq ON bill_note_sets_tbl(direction, ref_code) WHERE status <> 3`
    await sql`CREATE INDEX IF NOT EXISTS bill_note_sets_account_idx ON bill_note_sets_tbl(account_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS bill_notes_tbl (
        id SERIAL PRIMARY KEY,
        set_id INTEGER NOT NULL REFERENCES bill_note_sets_tbl(id) ON DELETE CASCADE,
        direction SMALLINT NOT NULL,
        seq INTEGER NOT NULL DEFAULT 1,
        bill_no VARCHAR(30) NOT NULL,
        issue_date DATE NOT NULL,
        due_date DATE NOT NULL,
        amount NUMERIC(18,3) NOT NULL,
        paid_amount NUMERIC(18,3) NOT NULL DEFAULT 0,
        status SMALLINT NOT NULL DEFAULT 1,
        note VARCHAR(250)
      )`
    await sql`CREATE INDEX IF NOT EXISTS bill_notes_set_idx ON bill_notes_tbl(set_id)`
    await sql`CREATE INDEX IF NOT EXISTS bill_notes_due_idx ON bill_notes_tbl(direction, due_date)`
    await sql`
      CREATE TABLE IF NOT EXISTS bill_note_moves_tbl (
        id SERIAL PRIMARY KEY,
        bill_id INTEGER NOT NULL REFERENCES bill_notes_tbl(id) ON DELETE CASCADE,
        kind VARCHAR(20) NOT NULL,
        move_date DATE NOT NULL,
        amount NUMERIC(18,3) NOT NULL DEFAULT 0,
        currency_id INTEGER,
        rate NUMERIC(18,6) NOT NULL DEFAULT 1,
        account_id INTEGER,
        journal_voucher_id INTEGER,
        note VARCHAR(250),
        status SMALLINT NOT NULL DEFAULT 1,
        user_id TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        cancelled_at TIMESTAMP,
        cancelled_by TEXT
      )`
    await sql`CREATE INDEX IF NOT EXISTS bill_note_moves_bill_idx ON bill_note_moves_tbl(bill_id)`
    await sql`CREATE INDEX IF NOT EXISTS bill_note_moves_journal_idx ON bill_note_moves_tbl(journal_voucher_id)`
  })
}

// ───────────── الإعدادات ─────────────
export function normalizeBillSettings(input: any): BillNoteSettings {
  const value = typeof input === "string" ? (() => { try { return JSON.parse(input) } catch { return {} } })() : input || {}
  return {
    receivable_account_id: idOrNull(value.receivable_account_id),
    payable_account_id: idOrNull(value.payable_account_id),
    default_cash_account_id: idOrNull(value.default_cash_account_id),
    due_alert_days: Math.max(0, Math.min(365, Math.round(num(value.due_alert_days ?? 7)))),
  }
}
export async function getBillSettings() {
  const stored = await loadStoredSettings()
  return normalizeBillSettings(stored[BILL_SETTINGS_KEY])
}
export async function saveBillSettings(input: unknown) {
  const normalized = normalizeBillSettings(input)
  await saveSettingsPayload({ [BILL_SETTINGS_KEY]: JSON.stringify(normalized) }, await loadStoredSettings())
  return normalized
}

// ───────────── القراءة ─────────────
const accountName = (alias: string) => `COALESCE(NULLIF(${alias}.name, ''), ${alias}.code)`

export async function nextSetCode(direction: BillDirection) {
  await ensureBillNoteTables()
  const [row] = (await sql`
    SELECT COALESCE(MAX(NULLIF(regexp_replace(ref_code, '[^0-9]', '', 'g'), '')::bigint), 0) + 1 AS next
    FROM bill_note_sets_tbl WHERE direction = ${direction} AND status <> 3`) as any[]
  return String(row?.next || 1)
}

export async function listSets(direction: BillDirection, search = "", limit = 300) {
  await ensureBillNoteTables()
  const term = `%${search.trim()}%`
  return sql.unsafe(`
    SELECT s.id, s.ref_code, TO_CHAR(s.set_date, 'YYYY-MM-DD') set_date, s.account_id, a.code account_code, ${accountName("a")} account_name,
      s.total_amount::float total_amount, s.currency_id, c.currency_name, s.status, s.issue_journal_id, jh.vch_code issue_journal_code,
      COUNT(b.id)::int bills_count, COALESCE(SUM(b.paid_amount), 0)::float paid_amount,
      TO_CHAR(MIN(b.due_date) FILTER (WHERE b.status IN (1,2)), 'YYYY-MM-DD') next_due
    FROM bill_note_sets_tbl s
    JOIN account_tbl a ON a.id = s.account_id
    LEFT JOIN currency c ON c.id = s.currency_id
    LEFT JOIN voucher_header_tbl jh ON jh.id = s.issue_journal_id
    LEFT JOIN bill_notes_tbl b ON b.set_id = s.id
    WHERE s.direction = $1 AND s.status <> 3
      AND ($2 = '%%' OR s.ref_code ILIKE $2 OR a.code ILIKE $2 OR a.name ILIKE $2 OR s.bondsman ILIKE $2
           OR EXISTS (SELECT 1 FROM bill_notes_tbl x WHERE x.set_id = s.id AND x.bill_no ILIKE $2))
    GROUP BY s.id, a.code, a.name, c.currency_name, jh.vch_code
    ORDER BY s.set_date DESC, s.id DESC
    LIMIT ${Math.max(1, Math.min(2000, limit))}`, [direction, term])
}

export async function loadSet(id: number) {
  await ensureBillNoteTables()
  const [set] = (await sql.unsafe(`
    SELECT s.*, TO_CHAR(s.set_date, 'YYYY-MM-DD') set_date, s.total_amount::float total_amount, s.rate::float rate,
      a.code account_code, ${accountName("a")} account_name, jh.vch_code issue_journal_code
    FROM bill_note_sets_tbl s JOIN account_tbl a ON a.id = s.account_id
    LEFT JOIN voucher_header_tbl jh ON jh.id = s.issue_journal_id
    WHERE s.id = $1 AND s.status <> 3`, [id])) as any[]
  if (!set) return null
  const bills = await sql`
    SELECT b.id, b.seq, b.bill_no, TO_CHAR(b.issue_date, 'YYYY-MM-DD') issue_date, TO_CHAR(b.due_date, 'YYYY-MM-DD') due_date,
      b.amount::float amount, b.paid_amount::float paid_amount, b.status, b.note,
      (SELECT COUNT(*)::int FROM bill_note_moves_tbl m WHERE m.bill_id = b.id AND m.status = 1) moves_count
    FROM bill_notes_tbl b WHERE b.set_id = ${id} ORDER BY b.seq, b.id`
  return { ...set, bills }
}

/** كمبيالات طرف (أو كمبيالة برقمها) لشاشة التسديد مع حركاتها. */
export async function billsForPayment(direction: BillDirection, filter: { accountId?: number | null; billNo?: string; onlyOpen?: boolean }) {
  await ensureBillNoteTables()
  const bills = await sql.unsafe(`
    SELECT b.id, b.set_id, s.ref_code, b.bill_no, TO_CHAR(b.issue_date, 'YYYY-MM-DD') issue_date, TO_CHAR(b.due_date, 'YYYY-MM-DD') due_date,
      b.amount::float amount, b.paid_amount::float paid_amount, (b.amount - b.paid_amount)::float remaining, b.status, b.note,
      s.account_id, a.code account_code, ${accountName("a")} account_name, s.currency_id, c.currency_name, s.rate::float rate,
      s.bondsman, s.payment_for, (CURRENT_DATE - b.due_date)::int days_late
    FROM bill_notes_tbl b
    JOIN bill_note_sets_tbl s ON s.id = b.set_id AND s.status <> 3
    JOIN account_tbl a ON a.id = s.account_id
    LEFT JOIN currency c ON c.id = s.currency_id
    WHERE b.direction = $1
      AND ($2::int IS NULL OR s.account_id = $2)
      AND ($3 = '' OR b.bill_no = $3 OR s.ref_code = $3)
      AND ($4::boolean = false OR b.status IN (1, 2))
    ORDER BY b.due_date, b.id
    LIMIT 2000`, [direction, filter.accountId || null, String(filter.billNo || "").trim(), Boolean(filter.onlyOpen)]) as any[]
  if (!bills.length) return []
  const moves = await sql.unsafe(`
    SELECT m.id, m.bill_id, m.kind, TO_CHAR(m.move_date, 'YYYY-MM-DD') move_date, m.amount::float amount, m.rate::float rate, m.note, m.status,
      m.account_id, ac.code account_code, ${accountName("ac")} account_name, m.journal_voucher_id, jh.vch_code journal_code
    FROM bill_note_moves_tbl m
    LEFT JOIN account_tbl ac ON ac.id = m.account_id
    LEFT JOIN voucher_header_tbl jh ON jh.id = m.journal_voucher_id
    WHERE m.bill_id = ANY($1::int[]) AND m.status = 1
    ORDER BY m.move_date, m.id`, [bills.map((bill) => Number(bill.id))]) as any[]
  const byBill = new Map<number, any[]>()
  for (const move of moves) byBill.set(Number(move.bill_id), [...(byBill.get(Number(move.bill_id)) || []), move])
  return bills.map((bill) => ({ ...bill, moves: byBill.get(Number(bill.id)) || [] }))
}

// ───────────── القيود ─────────────
async function cancelJournal(voucherId: number | null | undefined) {
  if (!voucherId) return
  await sql`UPDATE voucher_header_tbl SET status = 3, vch_status = 1, last_update_date = CURRENT_TIMESTAMP WHERE id = ${voucherId} AND status <> 3`
}

async function partyLabel(accountId: number) {
  const [row] = (await sql`SELECT code, name FROM account_tbl WHERE id = ${accountId}`) as any[]
  return row ? `${row.name || row.code}` : String(accountId)
}

/** الحساب الذي تقف عليه الكمبيالة: حساب الكمبيالات من الإعدادات، أو حساب الطرف (طريقة الشامل). */
function holdingAccount(direction: BillDirection, settings: BillNoteSettings, partyAccountId: number) {
  const configured = direction === 1 ? settings.receivable_account_id : settings.payable_account_id
  return configured || partyAccountId
}

// ───────────── الإصدار ─────────────
export type BillSetInput = {
  id?: number | null
  direction: BillDirection
  ref_code?: string
  set_date: string
  account_id: number
  currency_id?: number | null
  rate?: number
  bondsman?: string; bondsman2?: string; bondsman_address?: string; payment_for?: string; note?: string
  bills: { id?: number | null; bill_no: string; issue_date?: string; due_date: string; amount: number; note?: string }[]
}

export async function saveSet(input: BillSetInput, ctx: { userId: string; branchId: number }) {
  await ensureBillNoteTables()
  const direction: BillDirection = input.direction === 2 ? 2 : 1
  const setDate = isoDate(input.set_date) || today()
  const accountId = Number(input.account_id) || 0
  if (!accountId) throw new BillNoteError(direction === 1 ? "اختر العميل (الساحب)" : "اختر المورد (المستفيد)")
  const bills = (input.bills || [])
    .map((bill, index) => ({ ...bill, seq: index + 1, bill_no: String(bill.bill_no || "").trim(), amount: round2(num(bill.amount)), due_date: isoDate(bill.due_date), issue_date: isoDate(bill.issue_date) || setDate }))
    .filter((bill) => bill.bill_no || bill.amount)
  if (!bills.length) throw new BillNoteError("أضف كمبيالة واحدة على الأقل")
  for (const bill of bills) {
    if (!bill.bill_no) throw new BillNoteError(`أدخل رقم الكمبيالة في السطر ${bill.seq}`)
    if (!(bill.amount > 0)) throw new BillNoteError(`مبلغ الكمبيالة ${bill.bill_no} يجب أن يكون أكبر من صفر`)
    if (!bill.due_date) throw new BillNoteError(`أدخل تاريخ استحقاق الكمبيالة ${bill.bill_no}`)
    if (bill.due_date < bill.issue_date) throw new BillNoteError(`تاريخ استحقاق الكمبيالة ${bill.bill_no} قبل تاريخ إصدارها`)
  }
  const numbers = bills.map((bill) => bill.bill_no)
  const duplicate = numbers.find((value, index) => numbers.indexOf(value) !== index)
  if (duplicate) throw new BillNoteError(`رقم الكمبيالة ${duplicate} مكرر`)

  const [account] = (await sql`SELECT id, COALESCE(status, 1) status, EXISTS(SELECT 1 FROM account_tbl c WHERE c.father_id = account_tbl.id) is_parent FROM account_tbl WHERE id = ${accountId}`) as any[]
  if (!account || Number(account.status) === 3) throw new BillNoteError("الحساب غير موجود أو موقوف")
  if (account.is_parent) throw new BillNoteError("الحساب حساب أب ولا يقبل حركات")

  const baseCurrency = (await getBaseCurrencyId()) || 1
  const currencyId = Number(input.currency_id) || baseCurrency
  const rate = num(input.rate) > 0 ? num(input.rate) : (await getRateByDate(currencyId, setDate, baseCurrency)) ?? 1
  const total = round2(bills.reduce((sum, bill) => sum + bill.amount, 0))
  const settings = await getBillSettings()

  return withTenantTransaction(async () => {
    let setId = Number(input.id) || 0
    let refCode = String(input.ref_code || "").trim()
    if (setId) {
      const [old] = (await sql`SELECT * FROM bill_note_sets_tbl WHERE id = ${setId} AND status <> 3 FOR UPDATE`) as any[]
      if (!old) throw new BillNoteError("الإصدار غير موجود")
      if (Number(old.direction) !== direction) throw new BillNoteError("نوع الإصدار لا يطابق الشاشة")
      const [moved] = (await sql`SELECT COUNT(*)::int n FROM bill_note_moves_tbl m JOIN bill_notes_tbl b ON b.id = m.bill_id WHERE b.set_id = ${setId} AND m.status = 1`) as any[]
      if (num(moved?.n) > 0) throw new BillNoteError("لا يمكن تعديل الإصدار: يوجد تسديد أو حركات على كمبيالاته — ألغِ الحركات أولاً")
      refCode ||= String(old.ref_code)
    } else {
      refCode ||= await nextSetCode(direction)
    }
    const [codeClash] = (await sql`SELECT id FROM bill_note_sets_tbl WHERE direction = ${direction} AND ref_code = ${refCode} AND status <> 3 AND id <> ${setId}`) as any[]
    if (codeClash) throw new BillNoteError(`رقم الإصدار ${refCode} مستخدم`)
    const [billClash] = (await sql`
      SELECT b.bill_no FROM bill_notes_tbl b JOIN bill_note_sets_tbl s ON s.id = b.set_id AND s.status <> 3
      WHERE b.direction = ${direction} AND b.bill_no = ANY(${numbers}::text[]) AND b.set_id <> ${setId} LIMIT 1`) as any[]
    if (billClash) throw new BillNoteError(`رقم الكمبيالة ${billClash.bill_no} مستخدم في إصدار آخر`)

    const fields = {
      set_date: setDate, account_id: accountId, currency_id: currencyId, rate, total_amount: total,
      bondsman: String(input.bondsman || "").slice(0, 150), bondsman2: String(input.bondsman2 || "").slice(0, 150),
      bondsman_address: String(input.bondsman_address || "").slice(0, 250), payment_for: String(input.payment_for || "").slice(0, 250),
      note: String(input.note || "").slice(0, 2000),
    }
    if (setId) {
      const [old] = (await sql`SELECT issue_journal_id FROM bill_note_sets_tbl WHERE id = ${setId}`) as any[]
      await cancelJournal(old?.issue_journal_id)
      await sql`UPDATE bill_note_sets_tbl SET ref_code = ${refCode}, set_date = ${fields.set_date}, account_id = ${fields.account_id}, currency_id = ${fields.currency_id},
        rate = ${fields.rate}, total_amount = ${fields.total_amount}, bondsman = ${fields.bondsman}, bondsman2 = ${fields.bondsman2}, bondsman_address = ${fields.bondsman_address},
        payment_for = ${fields.payment_for}, note = ${fields.note}, issue_journal_id = NULL, updated_at = NOW() WHERE id = ${setId}`
      await sql`DELETE FROM bill_notes_tbl WHERE set_id = ${setId}`
    } else {
      const [created] = (await sql`
        INSERT INTO bill_note_sets_tbl (direction, ref_code, set_date, account_id, branch_id, currency_id, rate, total_amount, bondsman, bondsman2, bondsman_address, payment_for, note, insert_user)
        VALUES (${direction}, ${refCode}, ${fields.set_date}, ${fields.account_id}, ${ctx.branchId}, ${fields.currency_id}, ${fields.rate}, ${fields.total_amount},
          ${fields.bondsman}, ${fields.bondsman2}, ${fields.bondsman_address}, ${fields.payment_for}, ${fields.note}, ${ctx.userId})
        RETURNING id`) as any[]
      setId = Number(created.id)
    }
    for (const bill of bills) {
      await sql`INSERT INTO bill_notes_tbl (set_id, direction, seq, bill_no, issue_date, due_date, amount, note)
        VALUES (${setId}, ${direction}, ${bill.seq}, ${bill.bill_no}, ${bill.issue_date}, ${bill.due_date}, ${bill.amount}, ${String(bill.note || "").slice(0, 250)})`
    }

    // قيد الإصدار فقط حين يُعرَّف حساب الكمبيالات (أوراق القبض/الدفع)
    let journal: { id: number; code: string } | null = null
    const holding = holdingAccount(direction, settings, accountId)
    if (holding !== accountId) {
      const party = await partyLabel(accountId)
      const note = `إصدار كمبيالات ${BILL_DIRECTION_LABEL[direction]} رقم ${refCode} — ${party} (${bills.length} كمبيالة)`
      journal = await createAutoJournal({
        userId: ctx.userId, branchId: ctx.branchId, date: setDate, currencyId, rate, note, internalVoucherId: INTERNAL_VOUCHER.BILL_NOTE_ISSUE, manualVoucher: refCode,
        lines: direction === 1
          ? [{ accountId: holding, creditDebit: 1, amount: total, currencyId, rate, note }, { accountId, creditDebit: 2, amount: total, currencyId, rate, note }]
          : [{ accountId, creditDebit: 1, amount: total, currencyId, rate, note }, { accountId: holding, creditDebit: 2, amount: total, currencyId, rate, note }],
      })
      await sql`UPDATE bill_note_sets_tbl SET issue_journal_id = ${journal.id} WHERE id = ${setId}`
    }
    return { id: setId, ref_code: refCode, journal }
  })
}

export async function deleteSet(id: number) {
  await ensureBillNoteTables()
  return withTenantTransaction(async () => {
    const [set] = (await sql`SELECT * FROM bill_note_sets_tbl WHERE id = ${id} AND status <> 3 FOR UPDATE`) as any[]
    if (!set) throw new BillNoteError("الإصدار غير موجود")
    const [moved] = (await sql`SELECT COUNT(*)::int n FROM bill_note_moves_tbl m JOIN bill_notes_tbl b ON b.id = m.bill_id WHERE b.set_id = ${id} AND m.status = 1`) as any[]
    if (num(moved?.n) > 0) throw new BillNoteError("لا يمكن حذف الإصدار: يوجد تسديد أو حركات على كمبيالاته — ألغِ الحركات أولاً")
    await cancelJournal(set.issue_journal_id)
    await sql`UPDATE bill_note_sets_tbl SET status = 3, updated_at = NOW() WHERE id = ${id}`
    return { ok: true }
  })
}

// ───────────── الحركات ─────────────
export async function recalcBillNote(billId: number) {
  const [bill] = (await sql`SELECT amount::float amount FROM bill_notes_tbl WHERE id = ${billId}`) as any[]
  if (!bill) return
  const moves = (await sql`SELECT kind, amount::float amount FROM bill_note_moves_tbl WHERE bill_id = ${billId} AND status = 1`) as any[]
  const paid = round2(moves.filter((move) => move.kind === "payment").reduce((sum, move) => sum + num(move.amount), 0))
  const has = (kind: BillMoveKind) => moves.some((move) => move.kind === kind)
  const status = has("endorse") ? BILL_STATUS.ENDORSED
    : has("protest") ? BILL_STATUS.PROTESTED
    : paid >= round2(bill.amount) - 0.0005 ? BILL_STATUS.PAID
    : has("close") ? BILL_STATUS.CLOSED
    : paid > 0 ? BILL_STATUS.PARTIAL : BILL_STATUS.UNPAID
  await sql`UPDATE bill_notes_tbl SET paid_amount = ${paid}, status = ${status} WHERE id = ${billId}`
}

export type BillMoveInput = {
  bill_id: number
  kind: BillMoveKind
  move_date: string
  amount?: number
  rate?: number
  account_id?: number | null // التسديد: الصندوق/البنك · التجيير: المورد المستفيد
  note?: string
}

export async function addMove(input: BillMoveInput, ctx: { userId: string; branchId: number }) {
  await ensureBillNoteTables()
  const kind = input.kind
  if (!["payment", "endorse", "protest", "close"].includes(kind)) throw new BillNoteError("نوع الحركة غير صالح")
  const date = isoDate(input.move_date) || today()
  const settings = await getBillSettings()
  return withTenantTransaction(async () => {
    const [bill] = (await sql`
      SELECT b.*, b.amount::float amount, b.paid_amount::float paid_amount, s.account_id party_id, s.currency_id, s.rate::float set_rate, s.ref_code, s.direction set_direction
      FROM bill_notes_tbl b JOIN bill_note_sets_tbl s ON s.id = b.set_id AND s.status <> 3
      WHERE b.id = ${Number(input.bill_id)} FOR UPDATE OF b`) as any[]
    if (!bill) throw new BillNoteError("الكمبيالة غير موجودة")
    const direction: BillDirection = Number(bill.direction) === 2 ? 2 : 1
    const status = Number(bill.status)
    // رسالة كاملة لكل حالة (لا حالة عربية مُدرجة داخل جملة) كي تُترجم بالإنجليزية كاملة
    if (status === BILL_STATUS.PAID) throw new BillNoteError(`الكمبيالة ${bill.bill_no} مسددة بالكامل — تراجع عن تسديدها أولاً`)
    if (status === BILL_STATUS.CLOSED) throw new BillNoteError(`الكمبيالة ${bill.bill_no} مغلقة — تراجع عن إغلاقها أولاً`)
    if (status === BILL_STATUS.PROTESTED) throw new BillNoteError(`الكمبيالة ${bill.bill_no} مرتدة — تراجع عن ارتدادها أولاً`)
    if (status === BILL_STATUS.ENDORSED) throw new BillNoteError(`الكمبيالة ${bill.bill_no} مجيّرة — تراجع عن تجييرها أولاً`)
    if (status !== BILL_STATUS.UNPAID && status !== BILL_STATUS.PARTIAL) throw new BillNoteError(`لا يمكن تنفيذ حركة على الكمبيالة ${bill.bill_no} بحالتها الحالية`)
    if (date < String(bill.issue_date instanceof Date ? bill.issue_date.toISOString().slice(0, 10) : bill.issue_date).slice(0, 10))
      throw new BillNoteError("تاريخ الحركة قبل تاريخ إصدار الكمبيالة")
    const remaining = round2(num(bill.amount) - num(bill.paid_amount))
    const partyId = Number(bill.party_id)
    const currencyId = Number(bill.currency_id) || (await getBaseCurrencyId()) || 1
    const rate = num(input.rate) > 0 ? num(input.rate) : (await getRateByDate(currencyId, date)) ?? (num(bill.set_rate) || 1)
    const holding = holdingAccount(direction, settings, partyId)
    const party = await partyLabel(partyId)
    const label = `كمبيالة ${BILL_DIRECTION_LABEL[direction]} ${bill.bill_no}`
    let amount = 0
    let accountId: number | null = null
    let journal: { id: number; code: string } | null = null
    const extra = String(input.note || "").trim()

    if (kind === "payment") {
      amount = round2(num(input.amount))
      if (!(amount > 0)) throw new BillNoteError("مبلغ التسديد يجب أن يكون أكبر من صفر")
      if (amount > remaining + 0.0005) throw new BillNoteError(`مبلغ التسديد أكبر من المتبقي على الكمبيالة (${remaining})`)
      accountId = Number(input.account_id) || settings.default_cash_account_id || 0
      if (!accountId) throw new BillNoteError("اختر الصندوق أو البنك")
      if (accountId === holding) throw new BillNoteError("حساب التسديد هو نفسه حساب الكمبيالة")
      const note = `تسديد ${label} — ${party}${extra ? ` — ${extra}` : ""}`
      journal = await createAutoJournal({
        userId: ctx.userId, branchId: ctx.branchId, date, currencyId, rate, note, internalVoucherId: INTERNAL_VOUCHER.BILL_NOTE_PAYMENT, manualVoucher: bill.bill_no,
        lines: direction === 1
          ? [{ accountId, creditDebit: 1, amount, currencyId, rate, note }, { accountId: holding, creditDebit: 2, amount, currencyId, rate, note }]
          : [{ accountId: holding, creditDebit: 1, amount, currencyId, rate, note }, { accountId, creditDebit: 2, amount, currencyId, rate, note }],
      })
    } else if (kind === "endorse") {
      if (direction !== 1) throw new BillNoteError("التجيير للكمبيالات الواردة فقط")
      amount = remaining
      accountId = Number(input.account_id) || 0
      if (!accountId) throw new BillNoteError("اختر المورد المجيَّر له")
      if (accountId === partyId || accountId === holding) throw new BillNoteError("لا يمكن التجيير لنفس حساب الكمبيالة")
      const target = await partyLabel(accountId)
      const note = `تجيير ${label} من ${party} إلى ${target}${extra ? ` — ${extra}` : ""}`
      journal = await createAutoJournal({
        userId: ctx.userId, branchId: ctx.branchId, date, currencyId, rate, note, internalVoucherId: INTERNAL_VOUCHER.BILL_NOTE_ENDORSE, manualVoucher: bill.bill_no,
        lines: [{ accountId, creditDebit: 1, amount, currencyId, rate, note }, { accountId: holding, creditDebit: 2, amount, currencyId, rate, note }],
      })
    } else if (kind === "protest") {
      amount = remaining
      // الارتداد يعيد المتبقي من حساب الكمبيالات إلى الطرف؛ بطريقة الشامل (بلا حساب كمبيالات) لا قيد — الدين على الطرف أصلاً
      if (holding !== partyId) {
        const note = `ارتداد ${label} — ${party}${extra ? ` — ${extra}` : ""}`
        journal = await createAutoJournal({
          userId: ctx.userId, branchId: ctx.branchId, date, currencyId, rate, note, internalVoucherId: INTERNAL_VOUCHER.BILL_NOTE_PROTEST, manualVoucher: bill.bill_no,
          lines: direction === 1
            ? [{ accountId: partyId, creditDebit: 1, amount, currencyId, rate, note }, { accountId: holding, creditDebit: 2, amount, currencyId, rate, note }]
            : [{ accountId: holding, creditDebit: 1, amount, currencyId, rate, note }, { accountId: partyId, creditDebit: 2, amount, currencyId, rate, note }],
        })
      }
    } else {
      // إغلاق (الشامل): إنهاء متابعة المتبقي بلا قيد
      amount = remaining
    }

    const [move] = (await sql`
      INSERT INTO bill_note_moves_tbl (bill_id, kind, move_date, amount, currency_id, rate, account_id, journal_voucher_id, note, user_id)
      VALUES (${Number(bill.id)}, ${kind}, ${date}, ${amount}, ${currencyId}, ${rate}, ${accountId}, ${journal?.id ?? null}, ${extra.slice(0, 250)}, ${ctx.userId})
      RETURNING id`) as any[]
    await recalcBillNote(Number(bill.id))
    return { id: Number(move.id), journal }
  })
}

export async function cancelMove(moveId: number, userId: string) {
  await ensureBillNoteTables()
  return withTenantTransaction(async () => {
    const [move] = (await sql`SELECT * FROM bill_note_moves_tbl WHERE id = ${moveId} AND status = 1 FOR UPDATE`) as any[]
    if (!move) throw new BillNoteError("الحركة غير موجودة أو ملغاة")
    await cancelJournal(move.journal_voucher_id)
    await sql`UPDATE bill_note_moves_tbl SET status = 3, cancelled_at = NOW(), cancelled_by = ${userId} WHERE id = ${moveId}`
    await recalcBillNote(Number(move.bill_id))
    return { ok: true }
  })
}

/** إلغاء قيد كمبيالة من شاشة سند القيد (releaseAutoJournal): تُلغى الحركة المرتبطة، أو يُفصل قيد الإصدار. */
export async function releaseBillNoteJournal(voucherId: number) {
  await ensureBillNoteTables()
  const moves = (await sql`UPDATE bill_note_moves_tbl SET status = 3, cancelled_at = NOW(), cancelled_by = 'journal' WHERE journal_voucher_id = ${voucherId} AND status = 1 RETURNING bill_id`) as any[]
  for (const move of moves) await recalcBillNote(Number(move.bill_id))
  await sql`UPDATE bill_note_sets_tbl SET issue_journal_id = NULL, updated_at = NOW() WHERE issue_journal_id = ${voucherId}`
}

export { AutoJournalError }
