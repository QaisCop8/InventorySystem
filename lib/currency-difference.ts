import sql, { withTenantTransaction } from "@/lib/database"
import { INTERNAL_VOUCHER, createAutoJournal, resolveJournalContext, round2 } from "@/lib/auto-journals"

// قيود فرق عملة (ShamelAPI: AccountCurrencyDifferenceJournals، أُعيدت كتابتها 2026-12-23) — إعادة تقييم أرصدة
// حسابات الميزانية (finanical_list_id=1) الخاضعة لفرق العملة (iscalc_curr_diff_rates) بسعر صرف جديد.
// مركز العملة X لكل حساب (مدين موجب):
//   • حساب عملته X (زبون/صندوق بالدولار): كل حركاته — رصيده بعملته = المبلغ إن كان السطر بـX وإلا account_amount
//     (دفعة بالشيكل على حساب دولاري تُسدّد الدولار فعلاً). كان الاحتساب على أسطر X فقط فيُظهر حساباً مُسدَّداً
//     كأنه مدين ويُنشئ ربحاً/خسارة وهمية. حساب عملته X يُقيَّم بعملته فقط.
//   • حساب بعملة الأساس (متعدد العملات كما في Shamel): أسطره بالعملة X فقط.
//   • حساب بعملة أجنبية أخرى: لا يدخل في تقييم X.
//   الرصيد بعملة الأساس = مجموع base_curr_amount لنفس الأسطر؛ فروقات سابقة = قيود فرق العملة السابقة لنفس العملة
//   (internal_voucher_id=10 و manual_voucher = رمز العملة) — تُستثنى من الحركات وتُطرح مرة واحدة.
//   فرق العملة = الرصيد بالعملة × السعر − الرصيد بعملة الأساس − فروقات سابقة.
// التنفيذ (كما في Shamel CreateVoucher): قيد واحد بعملة الأساس لكل الحسابات المختارة — ربح: مدين الحساب، خسارة: دائن
// الحساب (account_amount=0 فلا يتغير رصيده بعملته) — وسطر صافٍ واحد لحساب فرق العملة يُصفّر القيد (لا يضاف إن كان الصافي صفراً).
// الاحتساب يُعاد على الخادم داخل المعاملة (لا يُوثق بأرقام المتصفح).

export async function currencyDifferences(date: string, currencyId: number, currencyCode: string, rate: number, baseCurrencyId: number, accountIds: number[], denied: Set<number>) {
  const rows = await sql`
    WITH eligible AS (
      SELECT a.id, a.code, a.name, a.currency_id,
        (a.currency_id = ${currencyId}) AS own_currency
      FROM account_tbl a
      WHERE COALESCE(a.status, 1) <> 3
        AND a.finanical_list_id = 1 AND COALESCE(a.iscalc_curr_diff_rates, false) = true
        AND NOT EXISTS (SELECT 1 FROM account_tbl child WHERE child.father_id = a.id)
        AND (a.currency_id = ${currencyId} OR a.currency_id IS NULL OR a.currency_id = ${baseCurrencyId})
        AND (${accountIds.length === 0} OR a.id = ANY(${accountIds}::int[]))
    ),
    movements AS (
      SELECT e.id AS account_id,
        SUM((CASE WHEN vjd.credit_debit = 1 THEN 1 ELSE -1 END) * (CASE
          WHEN NOT e.own_currency OR vjd.currency_id = ${currencyId} THEN vjd.amount
          ELSE COALESCE(vjd.account_amount, vjd.base_curr_amount / NULLIF(vjd.account_rate, 0), 0) END)) AS balance,
        SUM((CASE WHEN vjd.credit_debit = 1 THEN 1 ELSE -1 END) * COALESCE(vjd.base_curr_amount, 0)) AS base_balance
      FROM eligible e
      JOIN voucher_journal_detail_tbl vjd ON vjd.account_id = e.id
      JOIN voucher_header_tbl vh ON vh.id = vjd.voucher_id
      WHERE vh.status <> 3 AND vh.vch_status = 2 AND vh.vch_date::date <= ${date}::date
        AND (e.own_currency OR vjd.currency_id = ${currencyId})
        AND NOT (COALESCE(vh.internal_voucher_id, 0) = ${INTERNAL_VOUCHER.CURRENCY_DIFFERENCE} AND vh.manual_voucher = ${currencyCode})
      GROUP BY e.id
    ),
    previous AS (
      SELECT vjd.account_id,
        SUM(CASE WHEN vjd.credit_debit = 1 THEN vjd.base_curr_amount ELSE -vjd.base_curr_amount END) AS previous_differences
      FROM voucher_journal_detail_tbl vjd
      JOIN voucher_header_tbl vh ON vh.id = vjd.voucher_id
      WHERE vh.status <> 3 AND vh.vch_status = 2 AND vh.vch_date::date <= ${date}::date
        AND vh.internal_voucher_id = ${INTERNAL_VOUCHER.CURRENCY_DIFFERENCE} AND vh.manual_voucher = ${currencyCode}
        AND vjd.account_id IN (SELECT id FROM eligible)
      GROUP BY vjd.account_id
    )
    SELECT e.id AS account_id, e.code AS account_code, e.name AS account_name, e.own_currency,
      c.currency_code AS account_currency_code,
      ROUND(COALESCE(m.balance, 0)::numeric, 4)::float8 AS balance,
      ROUND(COALESCE(m.base_balance, 0)::numeric, 4)::float8 AS base_balance,
      ROUND(COALESCE(p.previous_differences, 0)::numeric, 4)::float8 AS previous_differences
    FROM eligible e
    LEFT JOIN movements m ON m.account_id = e.id
    LEFT JOIN previous p ON p.account_id = e.id
    LEFT JOIN currency c ON c.id = e.currency_id
    WHERE m.account_id IS NOT NULL OR p.account_id IS NOT NULL
    ORDER BY e.code
  `
  return rows
    .filter((row: any) => !denied.has(Number(row.account_id)))
    .map((row: any) => {
      const balance = Number(row.balance)
      const baseBalance = round2(Number(row.base_balance))
      const previous = round2(Number(row.previous_differences))
      const evaluated = round2(balance * rate)
      const difference = round2(evaluated - baseBalance - previous)
      return { ...row, balance: round2(balance), base_balance: baseBalance, previous_differences: previous, evaluated_balance: evaluated, difference }
    })
    .filter((row: any) => Math.abs(row.difference) >= 0.01)
}

export async function postCurrencyDifference(args: { date: string; currency: { id: number; code: string }; rate: number; baseCurrencyId: number; differenceAccountId: number; accountIds: number[]; userId: string; branchId: number; note: string }) {
  const { date, currency, rate, baseCurrencyId, differenceAccountId, accountIds, note } = args
  return withTenantTransaction(async () => {
    // قفل لكل عملة: تنفيذان متزامنان لنفس العملة كانا سيحتسبان نفس الفرق مرتين.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`currency-difference:${currency.id}`}))`
    const rows = await currencyDifferences(date, currency.id, currency.code, rate, Number(baseCurrencyId), accountIds, new Set())
    if (!rows.length) return { error: "لا يوجد فرق عملة للحسابات المختارة" as string }

    const lines: any[] = []
    let net = 0 // صافي (مدين − دائن) لأسطر الحسابات
    for (const row of rows) {
      const gain = row.difference > 0
      const amount = round2(Math.abs(row.difference))
      net = round2(net + (gain ? amount : -amount))
      // إعادة التقييم تغيّر قيمة الرصيد بعملة الأساس فقط — لا أثر على رصيد الحساب بعملته.
      lines.push({
        accountId: Number(row.account_id), creditDebit: gain ? 1 : 2, amount, currencyId: baseCurrencyId, rate: 1, accountAmountOverride: 0,
        note: `${gain ? "ربح" : "خسارة"} فرق عملة ${currency.code} @ ${rate}`,
      })
    }
    if (Math.abs(net) >= 0.01) {
      lines.push({ accountId: differenceAccountId, creditDebit: net > 0 ? 2 : 1, amount: Math.abs(net), currencyId: baseCurrencyId, rate: 1, note: `فرق عملة ${currency.code} @ ${rate}` })
    }
    const context = await resolveJournalContext(args.userId)
    const journal = await createAutoJournal({
      userId: args.userId,
      branchId: args.branchId,
      date,
      currencyId: baseCurrencyId,
      rate: 1,
      manualVoucher: currency.code,
      internalVoucherId: INTERNAL_VOUCHER.CURRENCY_DIFFERENCE,
      note: `${note} ${currency.code} @ ${rate} — ${rows.length} حساب`,
      lines,
    }, context)

    const profit = round2(rows.reduce((sum: number, row: any) => sum + Math.max(0, row.difference), 0))
    const loss = round2(rows.reduce((sum: number, row: any) => sum + Math.max(0, -row.difference), 0))
    return { message: `تم إنشاء قيد فرق العملة ${journal.code} لـ${rows.length} حساب (ربح ${profit} / خسارة ${loss} / الصافي ${round2(profit - loss)})`, journal_vouchers: [journal] }
  })
}
