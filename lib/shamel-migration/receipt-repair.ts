import sql from "@/lib/database"

// أنواع أسطر القيد والسندات — نفس قيم app/api/receipts/_lib.ts (لا تُستورد منه: هو من يستورد هذا الملف)
const CASH = 2
const CHEQUE = 3
const RECEIPT = 4
const PAYMENT = 5

/**
 * سندات القبض/الصرف المرحّلة من الشامل: الشاشة تعرض «نقدي/شيكات» من نوع سطر القيد و«على حساب» من to_account_id.
 *  1) طرف الدفع بلا تصنيف (رُحِّل قبل التصنيف، أو أعادته تهيئة جداول السندات إلى «حساب» لأن ملاحظته ليست «نقدي/شيكات»):
 *     حساب الشيك المسجّل بالسند أو حساب شيكات معرّف بالإعدادات ⇐ شيكات، وغيره نقدي.
 *  2) «على حساب» الفارغ = حساب رأس السند إن وُجد بالطرف المقابل، وإلا أول حساب مقابل (سند مصروف بلا عميل).
 * لا يغيّر أي مبلغ أو حساب أو طرف (مدين/دائن)، ويمكن تكراره بأمان.
 */
export async function repairMigratedReceipts() {
  const [tables] = await sql`
    SELECT to_regclass('shamel_migration_map') IS NOT NULL AND to_regclass('users_currencies_default_account_tbl') IS NOT NULL
      AND to_regclass('bank_accounts') IS NOT NULL AND to_regclass('cheques_tbl') IS NOT NULL AS ok`
  if (!tables?.ok) return
  await sql`
    WITH migrated AS (
      SELECT h.id, h.vch_type, h.account_id AS party_id, CASE WHEN h.vch_type = ${RECEIPT}::int THEN 1 ELSE 2 END AS payment_side
      FROM voucher_header_tbl h
      WHERE h.vch_type IN (${RECEIPT}::int, ${PAYMENT}::int)
        AND h.id IN (SELECT web_id FROM shamel_migration_map WHERE kind IN ('voucher', 'prev_cheque'))
        AND NOT EXISTS (SELECT 1 FROM voucher_journal_detail_tbl t WHERE t.voucher_id = h.id AND t.journal_type_id IN (${CASH}::int, ${CHEQUE}::int))
    ),
    cheque_accounts AS (
      SELECT received_cheqs_account_id AS account_id, ${RECEIPT}::int AS vch_type FROM users_currencies_default_account_tbl WHERE received_cheqs_account_id IS NOT NULL
      UNION SELECT payed_checks_account_id, ${PAYMENT}::int FROM bank_accounts WHERE payed_checks_account_id IS NOT NULL
    ),
    payment_lines AS (
      SELECT j.id, j.voucher_id, j.account_id,
        EXISTS (SELECT 1 FROM cheque_accounts ca WHERE ca.account_id = j.account_id AND ca.vch_type = m.vch_type)
          OR EXISTS (SELECT 1 FROM cheques_tbl c WHERE c.voucher_id = j.voucher_id AND c.rec_cheq_account_id = j.account_id) AS is_cheque
      FROM voucher_journal_detail_tbl j JOIN migrated m ON m.id = j.voucher_id
      WHERE j.credit_debit = m.payment_side AND j.account_id IS DISTINCT FROM m.party_id
    ),
    cash_account AS (
      SELECT DISTINCT ON (voucher_id) voucher_id, account_id FROM payment_lines WHERE NOT is_cheque ORDER BY voucher_id, id
    )
    UPDATE voucher_journal_detail_tbl j
    SET journal_type_id = CASE WHEN p.is_cheque THEN ${CHEQUE}::int ELSE ${CASH}::int END
    FROM payment_lines p
    LEFT JOIN cash_account c ON c.voucher_id = p.voucher_id
    WHERE j.id = p.id AND (p.is_cheque OR c.account_id = p.account_id)`
  await sql`
    WITH target AS (
      SELECT DISTINCT ON (h.id) h.id, j.account_id
      FROM voucher_header_tbl h
      JOIN voucher_journal_detail_tbl j ON j.voucher_id = h.id
        AND j.credit_debit = CASE WHEN h.vch_type = ${RECEIPT}::int THEN 2 ELSE 1 END AND j.account_id IS NOT NULL
      WHERE h.vch_type IN (${RECEIPT}::int, ${PAYMENT}::int) AND h.to_account_id IS NULL
        AND h.id IN (SELECT web_id FROM shamel_migration_map WHERE kind IN ('voucher', 'prev_cheque'))
      ORDER BY h.id, (j.account_id IS NOT DISTINCT FROM h.account_id) DESC, j.order_no, j.id
    )
    UPDATE voucher_header_tbl h SET to_account_id = t.account_id FROM target t WHERE h.id = t.id`
}
