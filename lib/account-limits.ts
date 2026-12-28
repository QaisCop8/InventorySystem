import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { amountFractionOptions } from "@/lib/decimals"
import { LIMIT_CHECK_HEADER } from "@/lib/account-limit-header"
import { creditIncreasesFromJournal, validateCustomerCreditLimit } from "@/lib/credit-limit"

// «محددات الحساب» في تعريف الحساب (account_tbl): الحد الأقصى للحركة والحد الأقصى للرصيد وإجراء تجاوز كل منهما
// (0/فارغ = تحذير، 1 = منع، 2 = السماح). حد 0 = بلا حد. المبالغ بعملة الحساب نفسه، والرصيد يُقارن بلا إشارة
// (مدين أو دائن) ولا يُعترض على حركة تُنقصه.
// العملاء لا تفتح لهم هذه المحددات: سقفهم «حد الائتمان» من شاشة العملاء (lib/credit-limit.ts) ويُرفض تجاوزه دائماً
// إلا بصلاحية.

const WARN = 0
const BLOCK = 1
const ALLOW = 2

type LimitRow = { account_id: unknown; credit_debit: unknown; amount: unknown; base_curr_amount?: unknown; currency_id?: unknown; rate?: unknown }

const round2 = (value: number) => Math.round(value * 100) / 100
const money = (value: number) => round2(value).toLocaleString("en-US", amountFractionOptions())

async function findLimitIssues(vouchers: LimitRow[][], excludeVoucherId: number) {
  const rows = vouchers.flat()
  const accountIds = [...new Set(rows.map((row) => Number(row.account_id)).filter((id) => Number.isInteger(id) && id > 0))]
  if (!accountIds.length) return { blocked: null as string | null, warnings: [] as string[] }
  const accounts = (await sql`
    SELECT a.id, a.code, a.name, a.currency_id,
           COALESCE(a.max_transaction_amount, 0)::float8 AS transaction_limit, COALESCE(a.max_transaction_amount_action, 0)::int AS transaction_action,
           COALESCE(a.max_balance_amount, 0)::float8 AS balance_limit, COALESCE(a.max_balance_action, 0)::int AS balance_action,
           (SELECT MIN(id) FROM currency)::int AS base_currency_id,
           COALESCE((SELECT er.exchange_rate FROM exchange_rates er WHERE er.currency_id = a.currency_id AND er.is_active = true
                     ORDER BY er.rate_date DESC, er.created_at DESC LIMIT 1), 1)::float8 AS latest_rate
    FROM account_tbl a
    WHERE a.id = ANY(${accountIds}::int[])
      AND ((COALESCE(a.max_transaction_amount, 0) > 0 AND COALESCE(a.max_transaction_amount_action, 0) <> ${ALLOW})
        OR (COALESCE(a.max_balance_amount, 0) > 0 AND COALESCE(a.max_balance_action, 0) <> ${ALLOW}))
      AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.account_id = a.id AND COALESCE(c.isDeleted, false) = false)
    ORDER BY a.code
  `) as any[]

  let blocked: string | null = null
  const warnings: string[] = []
  const report = (action: number, message: string) => {
    if (action === BLOCK) blocked ??= message
    else if (action === WARN) warnings.push(message)
  }

  for (const account of accounts) {
    const isBase = account.currency_id == null || Number(account.currency_id) === Number(account.base_currency_id)
    const latestRate = Number(account.latest_rate) || 1
    // مبلغ السطر بعملة الحساب: نفس العملة ⇐ المبلغ، حساب بعملة الأساس ⇐ المقيّم، غير ذلك ⇐ المقيّم على آخر سعر للعملة
    const amountOf = (row: LimitRow) => {
      if (account.currency_id != null && Number(row.currency_id) === Number(account.currency_id)) return Number(row.amount || 0)
      const base = Number(row.base_curr_amount ?? Number(row.amount || 0) * (Number(row.rate) || 1))
      return isBase ? base : base / latestRate
    }
    // حد الحركة لكل سند وحده، والرصيد لمجموع السندات (عملية جماعية على الشيكات = سند لكل شيك)
    let debit = 0
    let credit = 0
    let movement = 0
    for (const voucher of vouchers) {
      let voucherDebit = 0
      let voucherCredit = 0
      for (const row of voucher) {
        if (Number(row.account_id) !== Number(account.id)) continue
        if (Number(row.credit_debit) === 1) voucherDebit += amountOf(row)
        else voucherCredit += amountOf(row)
      }
      debit += voucherDebit
      credit += voucherCredit
      movement = Math.max(movement, round2(Math.max(voucherDebit, voucherCredit)))
    }
    const label = `${account.code} - ${account.name}`

    const transactionLimit = Number(account.transaction_limit)
    if (transactionLimit > 0 && movement > round2(transactionLimit)) {
      report(Number(account.transaction_action), `تجاوز الحد الأقصى للحركة على الحساب ${label}: الحد ${money(transactionLimit)}، ومبلغ الحركة ${money(movement)}`)
    }

    const balanceLimit = Number(account.balance_limit)
    if (balanceLimit > 0 && Number(account.balance_action) !== ALLOW) {
      const [stored] = (await sql`
        SELECT COALESCE(SUM(CASE WHEN vjd.credit_debit = 1 THEN 1 ELSE -1 END * (CASE
            WHEN vjd.currency_id = ${Number(account.currency_id) || 0} THEN vjd.amount
            ELSE COALESCE(vjd.base_curr_amount, vjd.amount * COALESCE(NULLIF(vjd.rate, 0), 1)) / ${isBase ? 1 : latestRate}::float8
          END)), 0)::float8 AS balance
        FROM voucher_journal_detail_tbl vjd
        JOIN voucher_header_tbl vh ON vh.id = vjd.voucher_id AND vh.status <> 3
        WHERE vjd.account_id = ${Number(account.id)} AND vjd.voucher_id <> ${excludeVoucherId}
      `) as any[]
      const before = round2(Number(stored?.balance || 0))
      const after = round2(before + debit - credit)
      if (Math.abs(after) > round2(balanceLimit) && Math.abs(after) > Math.abs(before)) {
        report(Number(account.balance_action), `تجاوز الحد الأقصى للرصيد على الحساب ${label}: الحد ${money(balanceLimit)}، والرصيد بعد الحركة ${money(Math.abs(after))}`)
      }
    }
  }
  return { blocked, warnings }
}

/**
 * يُستدعى قبل الكتابة عند حفظ سند له قيد. null = لا مانع؛ وإلا رد جاهز: 400 منع، أو 409 مع limit_warnings حين تستطيع
 * الشاشة أن تسأل المستخدم (LIMIT_CHECK_HEADER = ask؛ lib/account-limit-client.ts يسأل ثم يعيد الطلب بـ confirmed).
 * الحفظ الداخلي (الكاشير، المطعم، الفوترة الآلية...) لا يسأل أحداً: التحذير لا يوقفه، والمنع يوقفه.
 */
export async function accountLimitsResponse({ request, rows = [], vouchers = [rows], excludeVoucherId = null, userId, branchId, checkCustomers = true }: {
  request: NextRequest
  rows?: LimitRow[]
  // عدة سندات تُحفظ معاً (بدل rows)
  vouchers?: LimitRow[][]
  excludeVoucherId?: number | null
  userId: string
  branchId?: number | null
  // فاتورة المبيعات تفحص حد ائتمان العميل بنفسها (تستثني المدفوع نقداً في الكاشير)
  checkCustomers?: boolean
}): Promise<NextResponse | null> {
  if (checkCustomers) {
    const creditError = await validateCustomerCreditLimit({ increases: creditIncreasesFromJournal(vouchers.flat()), excludeVoucherId, userId, branchId })
    if (creditError) return NextResponse.json({ error: creditError }, { status: 400 })
  }
  const { blocked, warnings } = await findLimitIssues(vouchers, Number(excludeVoucherId) || 0)
  if (blocked) return NextResponse.json({ error: blocked }, { status: 400 })
  if (warnings.length && request.headers.get(LIMIT_CHECK_HEADER) === "ask") {
    return NextResponse.json({ error: warnings.join("\n"), limit_warnings: warnings }, { status: 409 })
  }
  return null
}
