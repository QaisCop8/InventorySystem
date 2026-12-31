import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { createAutoJournal, getBaseCurrencyId, getRateByDate, INTERNAL_VOUCHER, round2, type AutoJournalLine } from "@/lib/auto-journals"
import { loadStoredSettings, saveSettingsPayload } from "@/app/api/settings/system/route"
import { normalizeIban, normalizeSwift } from "@/lib/iban"
import { CHARGE_BEARERS, TRANSFER_KINDS, type TransferKind, type TransferStatus } from "./constants"

// الحوالات البنكية (2026-12-31)
// مسودة ← اعتماد (قيد) ← تأكيد الوصول ← أو ارتجاع بقيد عكسي بتاريخ الارتجاع. كل خطوة يمكن التراجع عنها.
// - صادرة: من ح/ الطرف إلى ح/ البنك، وعمولة بنكنا سطران مستقلان (كشف البنك يظهرها سطراً مستقلاً).
// - واردة: من ح/ البنك إلى ح/ الطرف، وتكتمل عند الاعتماد لأن المبلغ وصل.
// - بين حساباتنا: إن عُرّف حساب «حوالات قيد التنفيذ» يقف المبلغ عليه حتى تأكيد الوصول (كما في Odoo)، وإلا قيد واحد مباشر.
//   عند اختلاف العملة أو المبلغ الواصل يذهب الفرق إلى حساب فروق العملة.
// كل الدوال تُستدعى داخل معاملة (lib/bank-transfers/api.ts).

export class BankTransferError extends Error {}

export const TRANSFER_SETTINGS_KEY = "bank_transfer_settings"
export type TransferSettings = { fee_account_id: number | null; transit_account_id: number | null; difference_account_id: number | null }

const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
const idOrNull = (value: unknown) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null)
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max)
const isDate = (value: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) && !Number.isNaN(Date.parse(String(value)))

export async function ensureBankTransferTables() {
  return runSchemaOnce("lib/bank-transfers/service.ts#ensureBankTransferTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS bank_transfer_beneficiaries_tbl (
        id SERIAL PRIMARY KEY,
        account_id INTEGER,
        name VARCHAR(150) NOT NULL,
        bank_name VARCHAR(150),
        bank_branch VARCHAR(150),
        account_no VARCHAR(50),
        iban VARCHAR(34),
        swift_code VARCHAR(11),
        country VARCHAR(80),
        address VARCHAR(250),
        correspondent_bank VARCHAR(250),
        note VARCHAR(250),
        status SMALLINT NOT NULL DEFAULT 1,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS bank_transfer_beneficiaries_account_idx ON bank_transfer_beneficiaries_tbl(account_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS bank_transfers_tbl (
        id SERIAL PRIMARY KEY,
        transfer_no INTEGER NOT NULL,
        kind VARCHAR(10) NOT NULL,
        status VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
        transfer_date DATE NOT NULL,
        branch_id INTEGER NOT NULL,
        bank_account_id INTEGER,
        own_account_id INTEGER NOT NULL,
        target_bank_account_id INTEGER,
        party_account_id INTEGER NOT NULL,
        beneficiary_id INTEGER,
        beneficiary_name VARCHAR(150),
        bank_name VARCHAR(150),
        bank_branch VARCHAR(150),
        account_no VARCHAR(50),
        iban VARCHAR(34),
        swift_code VARCHAR(11),
        country VARCHAR(80),
        address VARCHAR(250),
        correspondent_bank VARCHAR(250),
        currency_id INTEGER NOT NULL,
        rate NUMERIC(18,6) NOT NULL DEFAULT 1,
        amount NUMERIC(18,3) NOT NULL,
        received_currency_id INTEGER,
        received_rate NUMERIC(18,6),
        received_amount NUMERIC(18,3),
        fee_amount NUMERIC(18,3) NOT NULL DEFAULT 0,
        fee_account_id INTEGER,
        charge_bearer VARCHAR(3) NOT NULL DEFAULT 'SHA',
        purpose VARCHAR(250),
        bank_ref VARCHAR(50),
        note TEXT,
        transit_account_id INTEGER,
        journal_id INTEGER,
        confirm_date DATE,
        confirm_journal_id INTEGER,
        return_date DATE,
        return_reason VARCHAR(250),
        return_journal_id INTEGER,
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS bank_transfers_no_uq ON bank_transfers_tbl(transfer_no)`
    await sql`CREATE INDEX IF NOT EXISTS bank_transfers_date_idx ON bank_transfers_tbl(transfer_date)`
    await sql`CREATE INDEX IF NOT EXISTS bank_transfers_party_idx ON bank_transfers_tbl(party_account_id)`
    await sql`CREATE INDEX IF NOT EXISTS bank_transfers_journal_idx ON bank_transfers_tbl(journal_id)`
  })
}

// ───────────── الإعدادات والقوائم ─────────────
const normalizeSettings = (input: unknown): TransferSettings => {
  let value: any = input
  if (typeof input === "string") { try { value = JSON.parse(input) } catch { value = {} } }
  return {
    fee_account_id: idOrNull(value?.fee_account_id),
    transit_account_id: idOrNull(value?.transit_account_id),
    difference_account_id: idOrNull(value?.difference_account_id),
  }
}
export async function getTransferSettings() {
  return normalizeSettings((await loadStoredSettings())[TRANSFER_SETTINGS_KEY])
}
export async function saveTransferSettings(input: unknown) {
  const settings = normalizeSettings(input)
  for (const id of Object.values(settings)) if (id) await requireAccount(id, "الحساب")
  await saveSettingsPayload({ [TRANSFER_SETTINGS_KEY]: JSON.stringify(settings) }, await loadStoredSettings())
  return settings
}

/** حسابات الشركة في البنوك: الحساب الجاري لكل حساب بنك هو ما تُقيَّد عليه الحوالة. */
export async function listOwnBankAccounts() {
  if (!(await sql`SELECT to_regclass('bank_accounts') t`)[0]?.t) return []
  return sql.unsafe(`
    SELECT ba.id, ba.code, ba.name, ba.actual_bank_code, ba.jary_account_id account_id, to_jsonb(ba)->>'iban' iban,
      b.bank_name, to_jsonb(b)->>'swift_code' swift_code, br.branch_name bank_branch,
      COALESCE(a.currency_id, ba.currency_id) currency_id
    FROM bank_accounts ba
    JOIN account_tbl a ON a.id = ba.jary_account_id
    LEFT JOIN branches br ON br.id = ba.branch_id
    LEFT JOIN banks b ON b.id = br.bank_id
    WHERE COALESCE(ba.status, 1) = 1
    ORDER BY ba.name`) as Promise<any[]>
}

export async function transferLookups() {
  const [bankAccounts, currencies, beneficiaries, settings, baseCurrencyId] = [
    await listOwnBankAccounts(),
    await sql`SELECT id, currency_code code, currency_name name FROM currency ORDER BY id`,
    await listBeneficiaries(),
    await getTransferSettings(),
    await getBaseCurrencyId(),
  ]
  return { bankAccounts, currencies, beneficiaries, settings, baseCurrencyId }
}

// ───────────── المستفيدون ─────────────
export const listBeneficiaries = () => sql`
  SELECT n.*, a.code account_code, COALESCE(NULLIF(a.name, ''), a.code) account_name,
    (SELECT COUNT(*)::int FROM bank_transfers_tbl t WHERE t.beneficiary_id = n.id) transfers_count
  FROM bank_transfer_beneficiaries_tbl n LEFT JOIN account_tbl a ON a.id = n.account_id
  WHERE n.status <> 3 ORDER BY n.name, n.id` as Promise<any[]>

function bankDetails(input: Record<string, any>) {
  const iban = normalizeIban(input.iban)
  if (iban.error) throw new BankTransferError(iban.error)
  const swift = normalizeSwift(input.swift_code)
  if (swift.error) throw new BankTransferError(swift.error)
  return {
    bank_name: text(input.bank_name, 150), bank_branch: text(input.bank_branch, 150), account_no: text(input.account_no, 50),
    iban: iban.iban, swift_code: swift.swift, country: text(input.country, 80), address: text(input.address, 250),
    correspondent_bank: text(input.correspondent_bank, 250),
  }
}

export async function saveBeneficiary(input: Record<string, any>) {
  const name = text(input.name, 150)
  if (!name) throw new BankTransferError("اسم المستفيد مطلوب")
  const accountId = idOrNull(input.account_id)
  if (accountId) await requireAccount(accountId, "حساب المستفيد")
  const bank = bankDetails(input)
  if (!bank.iban && !bank.account_no) throw new BankTransferError("أدخل رقم الآيبان أو رقم حساب المستفيد")
  const status = Number(input.status) === 2 ? 2 : 1
  const id = idOrNull(input.id)
  if (bank.iban) {
    const [same] = await sql`SELECT name FROM bank_transfer_beneficiaries_tbl WHERE iban = ${bank.iban} AND status <> 3 AND id <> ${id ?? 0} AND account_id IS NOT DISTINCT FROM ${accountId}::int LIMIT 1`
    if (same) throw new BankTransferError(`رقم الآيبان محفوظ مسبقاً للمستفيد ${same.name}`)
  }
  const note = text(input.note, 250)
  const [row] = id
    ? await sql`
        UPDATE bank_transfer_beneficiaries_tbl SET account_id = ${accountId}, name = ${name}, bank_name = ${bank.bank_name}, bank_branch = ${bank.bank_branch},
          account_no = ${bank.account_no}, iban = ${bank.iban}, swift_code = ${bank.swift_code}, country = ${bank.country}, address = ${bank.address},
          correspondent_bank = ${bank.correspondent_bank}, note = ${note}, status = ${status}, updated_at = NOW()
        WHERE id = ${id} AND status <> 3 RETURNING id`
    : await sql`
        INSERT INTO bank_transfer_beneficiaries_tbl (account_id, name, bank_name, bank_branch, account_no, iban, swift_code, country, address, correspondent_bank, note, status)
        VALUES (${accountId}, ${name}, ${bank.bank_name}, ${bank.bank_branch}, ${bank.account_no}, ${bank.iban}, ${bank.swift_code}, ${bank.country}, ${bank.address},
          ${bank.correspondent_bank}, ${note}, ${status}) RETURNING id`
  if (!row) throw new BankTransferError("المستفيد غير موجود")
  return { id: Number(row.id) }
}

/** بيانات المستفيد منسوخة في كل حوالة، فالحذف لا يغيّر الحوالات السابقة. */
export async function deleteBeneficiary(id: number) {
  const [row] = await sql`UPDATE bank_transfer_beneficiaries_tbl SET status = 3, updated_at = NOW() WHERE id = ${id} AND status <> 3 RETURNING id`
  if (!row) throw new BankTransferError("المستفيد غير موجود")
  return { ok: true }
}

// ───────────── القراءة ─────────────
const TRANSFER_COLUMNS = `
  t.id, t.transfer_no, t.kind, t.status, TO_CHAR(t.transfer_date, 'YYYY-MM-DD') transfer_date, t.branch_id, bb.branch_name,
  t.bank_account_id, t.own_account_id, oa.code own_account_code, COALESCE(NULLIF(oa.name, ''), oa.code) own_account_name, oa.currency_id own_currency_id,
  t.target_bank_account_id, t.party_account_id, pa.code party_account_code, COALESCE(NULLIF(pa.name, ''), pa.code) party_account_name,
  t.beneficiary_id, t.beneficiary_name, t.bank_name, t.bank_branch, t.account_no, t.iban, t.swift_code, t.country, t.address, t.correspondent_bank,
  t.currency_id, c.currency_name, c.currency_code, t.rate::float rate, t.amount::float amount,
  t.received_currency_id, rc.currency_name received_currency_name, t.received_rate::float received_rate, t.received_amount::float received_amount,
  t.fee_amount::float fee_amount, t.fee_account_id, fc.currency_name fee_currency_name, t.charge_bearer, t.purpose, t.bank_ref, t.note, t.transit_account_id,
  t.journal_id, j.vch_code journal_code, TO_CHAR(t.confirm_date, 'YYYY-MM-DD') confirm_date, t.confirm_journal_id, cj.vch_code confirm_journal_code,
  TO_CHAR(t.return_date, 'YYYY-MM-DD') return_date, t.return_reason, t.return_journal_id, rj.vch_code return_journal_code,
  CASE WHEN t.status = 'SENT' THEN GREATEST(0, CURRENT_DATE - t.transfer_date) END::int waiting_days`
const TRANSFER_JOINS = `
  FROM bank_transfers_tbl t
  LEFT JOIN branches bb ON bb.id = t.branch_id
  LEFT JOIN account_tbl oa ON oa.id = t.own_account_id
  LEFT JOIN account_tbl pa ON pa.id = t.party_account_id
  LEFT JOIN currency c ON c.id = t.currency_id
  LEFT JOIN currency rc ON rc.id = t.received_currency_id
  LEFT JOIN currency fc ON fc.id = COALESCE(oa.currency_id, t.currency_id)
  LEFT JOIN voucher_header_tbl j ON j.id = t.journal_id
  LEFT JOIN voucher_header_tbl cj ON cj.id = t.confirm_journal_id
  LEFT JOIN voucher_header_tbl rj ON rj.id = t.return_journal_id`

export type TransferFilters = { from?: string | null; to?: string | null; kind?: string | null; status?: string | null; ownAccountId?: unknown; partyAccountId?: unknown; currencyId?: unknown; search?: string | null }

export async function listTransfers(filters: TransferFilters, branchIds: number[], deniedAccounts: Set<number>) {
  const rows = await sql.unsafe(`
    SELECT ${TRANSFER_COLUMNS} ${TRANSFER_JOINS}
    WHERE t.branch_id = ANY($1::int[])
      AND ($2::date IS NULL OR t.transfer_date >= $2::date) AND ($3::date IS NULL OR t.transfer_date <= $3::date)
      AND ($4::text IS NULL OR t.kind = $4) AND ($5::text IS NULL OR t.status = $5)
      AND ($6::int IS NULL OR t.own_account_id = $6 OR (t.kind = 'INTERNAL' AND t.party_account_id = $6))
      AND ($7::int IS NULL OR t.party_account_id = $7) AND ($8::int IS NULL OR t.currency_id = $8)
      AND ($9 = '' OR t.transfer_no::text = $9 OR t.bank_ref ILIKE '%' || $9 || '%' OR t.beneficiary_name ILIKE '%' || $9 || '%'
        OR t.iban ILIKE '%' || REPLACE($9, ' ', '') || '%' OR t.purpose ILIKE '%' || $9 || '%' OR pa.name ILIKE '%' || $9 || '%' OR pa.code ILIKE $9 || '%')
      AND NOT (t.own_account_id = ANY($10::int[]) OR t.party_account_id = ANY($10::int[]))
    ORDER BY t.transfer_date DESC, t.id DESC LIMIT 5001`,
    [branchIds, isDate(filters.from) ? filters.from : null, isDate(filters.to) ? filters.to : null, filters.kind || null, filters.status || null,
      idOrNull(filters.ownAccountId), idOrNull(filters.partyAccountId), idOrNull(filters.currencyId), text(filters.search, 80), [...deniedAccounts]]) as any[]
  // حوالة قديمة لم يؤكد وصولها لا تختفي بصمت خلف فلتر الفترة
  const [before] = isDate(filters.from) ? await sql`
    SELECT COUNT(*)::int count FROM bank_transfers_tbl WHERE status = 'SENT' AND transfer_date < ${filters.from!}::date AND branch_id = ANY(${branchIds}::int[])
      AND NOT (own_account_id = ANY(${[...deniedAccounts]}::int[]) OR party_account_id = ANY(${[...deniedAccounts]}::int[]))` : [{ count: 0 }]
  // أكثر من 5000 حوالة: لا تُعرض مجاميع ناقصة دون تنبيه
  return { waiting_before: Number(before.count), rows: rows.slice(0, 5000), truncated: rows.length > 5000 }
}

export async function getTransfer(id: number) {
  const [row] = await sql.unsafe(`SELECT ${TRANSFER_COLUMNS} ${TRANSFER_JOINS} WHERE t.id = $1`, [id]) as any[]
  if (!row) throw new BankTransferError("الحوالة غير موجودة")
  // تنبيه الدفع مرتين: حوالة بنفس الطرف والمبلغ والعملة خلال أسبوع
  const similar = await sql`
    SELECT transfer_no, TO_CHAR(transfer_date, 'YYYY-MM-DD') transfer_date FROM bank_transfers_tbl
    WHERE id <> ${id} AND kind = ${row.kind} AND party_account_id = ${row.party_account_id} AND own_account_id = ${row.own_account_id} AND currency_id = ${row.currency_id} AND amount = ${row.amount}
      AND status <> 'RETURNED' AND ABS(transfer_date - ${row.transfer_date}::date) <= 7 ORDER BY transfer_date DESC, id DESC LIMIT 1`
  return { ...row, similar: similar[0] ?? null }
}

async function lockTransfer(id: number) {
  const [row] = await sql`SELECT id FROM bank_transfers_tbl WHERE id = ${id} FOR UPDATE`
  if (!row) throw new BankTransferError("الحوالة غير موجودة")
  return getTransfer(id)
}

async function requireAccount(id: number, label: string) {
  const [row] = await sql`
    SELECT id, code, name, currency_id, COALESCE(status, 1) status, EXISTS(SELECT 1 FROM account_tbl c WHERE c.father_id = account_tbl.id) is_parent
    FROM account_tbl WHERE id = ${id}`
  if (!row) throw new BankTransferError(`${label} غير موجود`)
  if (Number(row.status) === 3) throw new BankTransferError(`${label} موقوف`)
  if (row.is_parent) throw new BankTransferError(`${label} حساب أب ولا يقبل حركات`)
  return row
}

async function rateOf(currencyId: number, date: string) {
  const rate = await getRateByDate(currencyId, date)
  if (rate) return rate
  const [currency] = await sql`SELECT currency_name FROM currency WHERE id = ${currencyId}`
  throw new BankTransferError(`لا يوجد سعر صرف لعملة ${currency?.currency_name ?? currencyId} بتاريخ ${date}`)
}

// ───────────── الحفظ ─────────────
export async function saveTransfer(input: Record<string, any>, ctx: { userId: string; branchId: number }) {
  const kind = String(input.kind ?? "") as TransferKind
  if (!Object.hasOwn(TRANSFER_KINDS, kind)) throw new BankTransferError("اختر نوع الحوالة")
  if (!isDate(input.transfer_date)) throw new BankTransferError("تاريخ الحوالة مطلوب")
  const date = String(input.transfer_date)

  const bankAccounts = await listOwnBankAccounts()
  // حساب البنك المختار يحدد الحساب المحاسبي؛ في التحويل بين حساباتنا يمكن اختيار صندوق أيضاً
  const own = bankAccounts.find((row) => Number(row.id) === Number(input.bank_account_id))
  const ownId = own ? Number(own.account_id) : kind === "INTERNAL" ? idOrNull(input.own_account_id) : null
  if (!ownId) throw new BankTransferError(kind === "INTERNAL" ? "اختر الحساب المحوَّل منه" : "اختر حسابنا البنكي")
  const target = kind === "INTERNAL" ? bankAccounts.find((row) => Number(row.id) === Number(input.target_bank_account_id)) : undefined
  const partyId = target ? Number(target.account_id) : idOrNull(input.party_account_id)
  if (!partyId) throw new BankTransferError(kind === "INTERNAL" ? "اختر الحساب المحوَّل إليه" : "اختر حساب الطرف الآخر")
  if (partyId === ownId) throw new BankTransferError("لا يمكن التحويل إلى الحساب نفسه")
  const ownAccount = await requireAccount(ownId, "حسابنا البنكي")
  const partyAccount = await requireAccount(partyId, kind === "INTERNAL" ? "الحساب المحوَّل إليه" : "حساب الطرف الآخر")

  const base = (await getBaseCurrencyId()) || 1
  const currencyId = kind === "INTERNAL" ? Number(ownAccount.currency_id) || base : idOrNull(input.currency_id) ?? (Number(ownAccount.currency_id) || base)
  if (!(await sql`SELECT 1 FROM currency WHERE id = ${currencyId}`).length) throw new BankTransferError("العملة غير موجودة")
  const amount = round2(num(input.amount))
  if (!(amount > 0)) throw new BankTransferError("مبلغ الحوالة يجب أن يكون أكبر من صفر")
  const rate = currencyId === base ? 1 : num(input.rate) > 0 ? num(input.rate) : await rateOf(currencyId, date)

  let receivedCurrencyId: number | null = null, receivedRate: number | null = null, receivedAmount: number | null = null
  if (kind === "INTERNAL") {
    receivedCurrencyId = Number(partyAccount.currency_id) || base
    if (receivedCurrencyId === currencyId) { receivedRate = rate; receivedAmount = amount }
    else {
      receivedRate = receivedCurrencyId === base ? 1 : num(input.received_rate) > 0 ? num(input.received_rate) : await rateOf(receivedCurrencyId, date)
      receivedAmount = num(input.received_amount) > 0 ? round2(num(input.received_amount)) : round2((amount * rate) / receivedRate)
    }
  }

  const bearer = kind === "OUT" && Object.hasOwn(CHARGE_BEARERS, String(input.charge_bearer)) ? String(input.charge_bearer) : "SHA"
  const fee = round2(num(input.fee_amount))
  if (fee < 0) throw new BankTransferError("العمولة لا يمكن أن تكون سالبة")
  if (fee > 0 && bearer === "BEN") throw new BankTransferError("المستفيد يدفع كل العمولات، فلا تُدخل عمولة علينا")
  const feeAccountId = fee > 0 ? idOrNull(input.fee_account_id) ?? (await getTransferSettings()).fee_account_id : null
  if (fee > 0 && !feeAccountId) throw new BankTransferError("اختر حساب مصروف العمولات البنكية")
  if (feeAccountId) await requireAccount(feeAccountId, "حساب العمولات")
  if (feeAccountId === ownId) throw new BankTransferError("حساب العمولات لا يمكن أن يكون الحساب البنكي نفسه")

  const bank = kind === "INTERNAL"
    ? { bank_name: target?.bank_name ?? "", bank_branch: target?.bank_branch ?? "", account_no: target?.actual_bank_code ?? "", iban: target?.iban ?? null, swift_code: target?.swift_code ?? null, country: "", address: "", correspondent_bank: "" }
    : bankDetails(input)
  const beneficiaryName = kind === "INTERNAL" ? "" : text(input.beneficiary_name, 150)
  let beneficiaryId = kind === "INTERNAL" ? null : idOrNull(input.beneficiary_id)

  const id = idOrNull(input.id)
  if (id) {
    const current = await lockTransfer(id)
    if (current.status !== "DRAFT") throw new BankTransferError("لا يمكن تعديل حوالة معتمدة — تراجع عن الاعتماد أولاً")
  }
  if (!beneficiaryId && input.save_beneficiary && beneficiaryName && (bank.iban || bank.account_no)) {
    const [existing] = bank.iban ? await sql`SELECT id FROM bank_transfer_beneficiaries_tbl WHERE iban = ${bank.iban} AND account_id = ${partyId} AND status <> 3 LIMIT 1` : []
    beneficiaryId = existing ? Number(existing.id) : (await saveBeneficiary({ ...bank, name: beneficiaryName, account_id: partyId })).id
  }

  const purpose = text(input.purpose, 250), bankRef = text(input.bank_ref, 50), note = text(input.note, 2000)
  const bankAccountId = own ? Number(own.id) : null, targetBankId = target ? Number(target.id) : null
  if (id) {
    await sql`
      UPDATE bank_transfers_tbl SET kind = ${kind}, transfer_date = ${date}, branch_id = ${ctx.branchId}, bank_account_id = ${bankAccountId}, own_account_id = ${ownId},
        target_bank_account_id = ${targetBankId}, party_account_id = ${partyId}, beneficiary_id = ${beneficiaryId}, beneficiary_name = ${beneficiaryName},
        bank_name = ${bank.bank_name}, bank_branch = ${bank.bank_branch}, account_no = ${bank.account_no}, iban = ${bank.iban}, swift_code = ${bank.swift_code},
        country = ${bank.country}, address = ${bank.address}, correspondent_bank = ${bank.correspondent_bank}, currency_id = ${currencyId}, rate = ${rate}, amount = ${amount},
        received_currency_id = ${receivedCurrencyId}, received_rate = ${receivedRate}, received_amount = ${receivedAmount}, fee_amount = ${fee}, fee_account_id = ${feeAccountId},
        charge_bearer = ${bearer}, purpose = ${purpose}, bank_ref = ${bankRef}, note = ${note}, updated_at = NOW()
      WHERE id = ${id}`
    return { id }
  }
  await sql`SELECT pg_advisory_xact_lock(hashtext('bank_transfers_no'))`
  const [created] = await sql`
    INSERT INTO bank_transfers_tbl (transfer_no, kind, transfer_date, branch_id, bank_account_id, own_account_id, target_bank_account_id, party_account_id, beneficiary_id, beneficiary_name,
      bank_name, bank_branch, account_no, iban, swift_code, country, address, correspondent_bank, currency_id, rate, amount, received_currency_id, received_rate, received_amount,
      fee_amount, fee_account_id, charge_bearer, purpose, bank_ref, note, insert_user)
    SELECT COALESCE(MAX(transfer_no), 0) + 1, ${kind}, ${date}::date, ${ctx.branchId}::int, ${bankAccountId}::int, ${ownId}::int, ${targetBankId}::int, ${partyId}::int, ${beneficiaryId}::int, ${beneficiaryName},
      ${bank.bank_name}, ${bank.bank_branch}, ${bank.account_no}, ${bank.iban}, ${bank.swift_code}, ${bank.country}, ${bank.address}, ${bank.correspondent_bank}, ${currencyId}::int, ${rate}::numeric, ${amount}::numeric,
      ${receivedCurrencyId}::int, ${receivedRate}::numeric, ${receivedAmount}::numeric, ${fee}::numeric, ${feeAccountId}::int, ${bearer}, ${purpose}, ${bankRef}, ${note}, ${ctx.userId}
    FROM bank_transfers_tbl RETURNING id`
  return { id: Number(created.id) }
}

export async function deleteTransfer(id: number) {
  const transfer = await lockTransfer(id)
  if (transfer.status !== "DRAFT") throw new BankTransferError("لا يمكن حذف حوالة معتمدة — تراجع عن الاعتماد أولاً")
  await sql`DELETE FROM bank_transfers_tbl WHERE id = ${id}`
  return { ok: true }
}

// ───────────── الاعتماد والتأكيد والارتجاع ─────────────
export type ActionContext = {
  userId: string
  /** فحص حدود الحسابات قبل كتابة القيد (lib/account-limits.ts) */
  checkLimits?: (lines: AutoJournalLine[], branchId: number) => Promise<void>
}

const FEE_NOTE = "عمولة حوالة"
const RETURN_FEE_NOTE = "عمولة ارتجاع حوالة"
const party = (transfer: any) => transfer.beneficiary_name || transfer.party_account_name
const describe = (transfer: any) => `${TRANSFER_KINDS[transfer.kind as TransferKind]} رقم ${transfer.transfer_no} — ${party(transfer)}`

async function post(transfer: any, date: string, note: string, lines: AutoJournalLine[], ctx: ActionContext, bankRef = transfer.bank_ref) {
  await ctx.checkLimits?.(lines, Number(transfer.branch_id))
  return createAutoJournal({
    userId: ctx.userId, branchId: Number(transfer.branch_id), date, currencyId: Number(transfer.currency_id), rate: num(transfer.rate) || 1, note,
    internalVoucherId: INTERNAL_VOUCHER.BANK_TRANSFER, manualVoucher: String(bankRef || transfer.transfer_no), lines,
  })
}

/** العمولة بعملة حسابنا البنكي (كما يخصمها البنك)، بسطرين مستقلين عن مبلغ الحوالة. */
async function feeLines(transfer: any, amount: number, accountId: number, date: string, label: string): Promise<AutoJournalLine[]> {
  if (!(amount > 0)) return []
  const currencyId = Number(transfer.own_currency_id) || Number(transfer.currency_id)
  const rate = currencyId === Number(transfer.currency_id) ? num(transfer.rate) || 1 : await rateOf(currencyId, date)
  const note = `${label} رقم ${transfer.transfer_no}`
  return [{ accountId, creditDebit: 1, amount, currencyId, rate, note }, { accountId: Number(transfer.own_account_id), creditDebit: 2, amount, currencyId, rate, note }]
}

/** وصول المبلغ للحساب الآخر: المدين ما وصل فعلاً، والدائن ما خرج، والفرق على حساب فروق العملة. */
function arrivalLines(transfer: any, creditAccountId: number, differenceAccountId: number | null, note: string): AutoJournalLine[] {
  const sent = { amount: num(transfer.amount), currencyId: Number(transfer.currency_id), rate: num(transfer.rate) || 1 }
  const received = { amount: num(transfer.received_amount), currencyId: Number(transfer.received_currency_id), rate: num(transfer.received_rate) || 1 }
  const sentBase = round2(sent.amount * sent.rate)
  const difference = round2(sentBase - round2(received.amount * received.rate))
  const debit: AutoJournalLine = { accountId: Number(transfer.party_account_id), creditDebit: 1, ...received, note }
  const credit: AutoJournalLine = { accountId: creditAccountId, creditDebit: 2, ...sent, note }
  // فرق تقريب قرش واحد لا يحتاج حساباً
  if (Math.abs(difference) <= 0.01) return [{ ...debit, baseAmountOverride: sentBase }, credit]
  if (!differenceAccountId) throw new BankTransferError("يوجد فرق بين قيمة المبلغ المرسل والواصل — حدد حساب فروق العملة في إعدادات الحوالات")
  return [debit, credit, { accountId: differenceAccountId, creditDebit: difference > 0 ? 1 : 2, amount: Math.abs(difference), currencyId: transfer.base_currency_id, rate: 1, note: `فرق عملة ${note}` }]
}

export async function approveTransfer(id: number, ctx: ActionContext) {
  const transfer = await lockTransfer(id)
  if (transfer.status !== "DRAFT") throw new BankTransferError("الحوالة معتمدة مسبقاً")
  const settings = await getTransferSettings()
  transfer.base_currency_id = (await getBaseCurrencyId()) || 1
  const date = transfer.transfer_date
  const note = describe(transfer)
  const main = { amount: num(transfer.amount), currencyId: Number(transfer.currency_id), rate: num(transfer.rate) || 1, note }
  const own = Number(transfer.own_account_id), other = Number(transfer.party_account_id)

  let lines: AutoJournalLine[]
  let status: TransferStatus = "SENT"
  let transit: number | null = null
  if (transfer.kind === "OUT") lines = [{ accountId: other, creditDebit: 1, ...main }, { accountId: own, creditDebit: 2, ...main }]
  else if (transfer.kind === "IN") {
    lines = [{ accountId: own, creditDebit: 1, ...main }, { accountId: other, creditDebit: 2, ...main }]
    status = "DONE"
  } else if (settings.transit_account_id) {
    transit = settings.transit_account_id
    if (transit === own || transit === other) throw new BankTransferError("حساب «حوالات قيد التنفيذ» لا يمكن أن يكون أحد طرفي التحويل")
    lines = [{ accountId: transit, creditDebit: 1, ...main }, { accountId: own, creditDebit: 2, ...main }]
  } else {
    lines = arrivalLines(transfer, own, settings.difference_account_id, note)
    status = "DONE"
  }
  lines.push(...await feeLines(transfer, num(transfer.fee_amount), Number(transfer.fee_account_id), date, FEE_NOTE))
  const journal = await post(transfer, date, note, lines, ctx)
  await sql`UPDATE bank_transfers_tbl SET status = ${status}, journal_id = ${journal.id}, transit_account_id = ${transit}, confirm_date = ${status === "DONE" ? date : null}, updated_at = NOW() WHERE id = ${id}`
  return { status, journal }
}

export async function confirmTransfer(id: number, input: Record<string, any>, ctx: ActionContext) {
  const transfer = await lockTransfer(id)
  if (transfer.status !== "SENT") throw new BankTransferError("الحوالة ليست بانتظار التأكيد")
  const date = String(input.date ?? "")
  if (!isDate(date)) throw new BankTransferError("تاريخ الوصول مطلوب")
  if (date < transfer.transfer_date) throw new BankTransferError("تاريخ الوصول قبل تاريخ الحوالة")
  const bankRef = text(input.bank_ref, 50) || transfer.bank_ref || ""
  let journal: { id: number; code: string } | null = null
  if (transfer.transit_account_id) {
    transfer.base_currency_id = (await getBaseCurrencyId()) || 1
    if (Number(transfer.received_currency_id) !== Number(transfer.currency_id)) {
      const amount = num(input.received_amount) > 0 ? round2(num(input.received_amount)) : num(transfer.received_amount)
      transfer.received_amount = amount
      transfer.received_rate = await rateOf(Number(transfer.received_currency_id), date)
      await sql`UPDATE bank_transfers_tbl SET received_amount = ${amount}, received_rate = ${transfer.received_rate} WHERE id = ${id}`
    }
    const settings = await getTransferSettings()
    const note = `وصول ${describe(transfer)}`
    journal = await post(transfer, date, note, arrivalLines(transfer, Number(transfer.transit_account_id), settings.difference_account_id, note), ctx, bankRef)
  }
  if (bankRef && bankRef !== (transfer.bank_ref ?? "")) await updateJournalReference(Number(transfer.journal_id), bankRef)
  await sql`UPDATE bank_transfers_tbl SET status = 'DONE', confirm_date = ${date}, confirm_journal_id = ${journal?.id ?? null}, bank_ref = ${bankRef}, updated_at = NOW() WHERE id = ${id}`
  return { status: "DONE", journal }
}

/** مرجع البنك يُعرف غالباً بعد التنفيذ: يُكتب في قيد الاعتماد كي تجده التسوية البنكية. فترة مقفلة لا تمنع تأكيد الوصول. */
async function updateJournalReference(voucherId: number, bankRef: string) {
  await sql`SAVEPOINT transfer_reference`
  try {
    await sql`UPDATE voucher_header_tbl SET manual_voucher = ${bankRef} WHERE id = ${voucherId}`
    await sql`RELEASE SAVEPOINT transfer_reference`
  } catch {
    await sql`ROLLBACK TO SAVEPOINT transfer_reference`
  }
}

export async function returnTransfer(id: number, input: Record<string, any>, ctx: ActionContext) {
  const transfer = await lockTransfer(id)
  if (transfer.kind === "IN") throw new BankTransferError("الحوالة الواردة لا تُرتجع — تراجع عن اعتمادها أو سجّل حوالة صادرة")
  if (!["SENT", "DONE"].includes(transfer.status)) throw new BankTransferError("لا يمكن إرجاع حوالة غير معتمدة")
  const date = String(input.date ?? "")
  if (!isDate(date)) throw new BankTransferError("تاريخ الارتجاع مطلوب")
  if (date < (transfer.confirm_date ?? transfer.transfer_date)) throw new BankTransferError("تاريخ الارتجاع قبل تاريخ الحوالة")
  const fee = round2(num(input.fee_amount))
  if (fee < 0) throw new BankTransferError("العمولة لا يمكن أن تكون سالبة")
  const feeAccountId = fee > 0 ? idOrNull(transfer.fee_account_id) ?? (await getTransferSettings()).fee_account_id : null
  if (fee > 0 && !feeAccountId) throw new BankTransferError("حدد حساب مصروف العمولات البنكية في إعدادات الحوالات")

  // عكس سطور القيود كما قُيّدت (بأسعارها ومبالغ حساباتها)؛ عمولة الإرسال لا يعيدها البنك
  const booked = await sql`
    SELECT d.account_id, d.credit_debit, d.amount::float amount, d.currency_id, d.rate::float rate, d.base_curr_amount::float base_amount, d.account_amount::float account_amount
    FROM voucher_journal_detail_tbl d JOIN voucher_header_tbl h ON h.id = d.voucher_id AND h.status <> 3
    WHERE d.voucher_id = ANY(${[transfer.journal_id, transfer.confirm_journal_id].filter(Boolean).map(Number)}::int[]) AND COALESCE(d.note, '') NOT LIKE ${`${FEE_NOTE}%`}
    ORDER BY d.voucher_id DESC, d.order_no`
  const note = `ارتجاع ${describe(transfer)}`
  const lines: AutoJournalLine[] = booked.map((line: any) => ({
    accountId: Number(line.account_id), creditDebit: Number(line.credit_debit) === 1 ? 2 : 1, amount: num(line.amount), currencyId: Number(line.currency_id), rate: num(line.rate),
    baseAmountOverride: num(line.base_amount), accountAmountOverride: num(line.account_amount), note,
  }))
  if (fee > 0) lines.push(...await feeLines(transfer, fee, feeAccountId!, date, RETURN_FEE_NOTE))
  const journal = await post(transfer, date, note, lines, ctx)
  await sql`UPDATE bank_transfers_tbl SET status = 'RETURNED', return_date = ${date}, return_reason = ${text(input.reason, 250)}, return_journal_id = ${journal.id}, updated_at = NOW() WHERE id = ${id}`
  return { status: "RETURNED", journal }
}

async function cancelJournal(voucherId: unknown) {
  const id = idOrNull(voucherId)
  if (!id) return
  if ((await sql`SELECT to_regclass('bank_reconciliation_matches_tbl') t`)[0]?.t) {
    const [matched] = await sql`SELECT 1 FROM bank_reconciliation_matches_tbl m JOIN voucher_journal_detail_tbl d ON d.id = m.journal_detail_id WHERE d.voucher_id = ${id} LIMIT 1`
    if (matched) throw new BankTransferError("قيد الحوالة مطابق مع كشف البنك — ألغِ المطابقة من التسوية البنكية أولاً")
  }
  await sql`UPDATE voucher_header_tbl SET status = 3, vch_status = 1, last_update_date = CURRENT_TIMESTAMP WHERE id = ${id} AND status <> 3`
}

/** التراجع عن آخر خطوة فقط: الارتجاع، ثم تأكيد الوصول، ثم الاعتماد. */
export async function undoTransfer(id: number) {
  const transfer = await lockTransfer(id)
  if (transfer.status === "RETURNED") {
    await cancelJournal(transfer.return_journal_id)
    const status = transfer.confirm_date ? "DONE" : "SENT"
    await sql`UPDATE bank_transfers_tbl SET status = ${status}, return_date = NULL, return_reason = NULL, return_journal_id = NULL, updated_at = NOW() WHERE id = ${id}`
    return { status }
  }
  // حوالة اكتملت بخطوة تأكيد مستقلة (الصادرة دائماً، والداخلية عبر حساب قيد التنفيذ)
  if (transfer.status === "DONE" && (transfer.kind === "OUT" || transfer.transit_account_id)) {
    await cancelJournal(transfer.confirm_journal_id)
    await sql`UPDATE bank_transfers_tbl SET status = 'SENT', confirm_date = NULL, confirm_journal_id = NULL, updated_at = NOW() WHERE id = ${id}`
    return { status: "SENT" }
  }
  if (transfer.status === "DRAFT") throw new BankTransferError("الحوالة مسودة ولا توجد خطوة للتراجع عنها")
  await cancelJournal(transfer.journal_id)
  await sql`UPDATE bank_transfers_tbl SET status = 'DRAFT', journal_id = NULL, confirm_date = NULL, transit_account_id = NULL, updated_at = NOW() WHERE id = ${id}`
  return { status: "DRAFT" }
}

/** إلغاء قيد الحوالة من شاشة سند القيد (releaseAutoJournal): تعود الحوالة إلى الخطوة التي قبله، وتُلغى قيود الخطوات اللاحقة. */
export async function releaseBankTransferJournal(voucherId: number) {
  await ensureBankTransferTables()
  const [transfer] = await sql`SELECT id, journal_id, confirm_journal_id, return_journal_id, confirm_date FROM bank_transfers_tbl WHERE ${voucherId} IN (journal_id, confirm_journal_id, return_journal_id) FOR UPDATE`
  if (!transfer) return
  const id = Number(transfer.id)
  if (Number(transfer.return_journal_id) === voucherId) {
    await sql`UPDATE bank_transfers_tbl SET status = ${transfer.confirm_date ? "DONE" : "SENT"}, return_date = NULL, return_reason = NULL, return_journal_id = NULL, updated_at = NOW() WHERE id = ${id}`
    return
  }
  await cancelJournal(transfer.return_journal_id)
  if (Number(transfer.confirm_journal_id) === voucherId) {
    await sql`UPDATE bank_transfers_tbl SET status = 'SENT', confirm_date = NULL, confirm_journal_id = NULL, return_date = NULL, return_reason = NULL, return_journal_id = NULL, updated_at = NOW() WHERE id = ${id}`
    return
  }
  await cancelJournal(transfer.confirm_journal_id)
  await sql`
    UPDATE bank_transfers_tbl SET status = 'DRAFT', journal_id = NULL, transit_account_id = NULL, confirm_date = NULL, confirm_journal_id = NULL,
      return_date = NULL, return_reason = NULL, return_journal_id = NULL, updated_at = NOW() WHERE id = ${id}`
}
