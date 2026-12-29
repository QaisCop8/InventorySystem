import { activeTaxPolicy } from "@/lib/tax-policy"
import { localIsoDate } from "@/lib/local-date"
import sql from "@/lib/database"
import { getSystemSettings } from "@/lib/system-settings"

// Cash, incoming cheques and cards are configured per user and currency.
// Sales tax and sales returns use the existing system accounting defaults.
export async function resolvePosAccounts(point: any, userId: string) {
  // كل حساب يُحلّ منفرداً: تعريف نقطة البيع ← الحسابات الافتراضية للمستخدم بعملة النقطة (صف الفرع أولاً ثم صف كل
  // الفروع) ← الحسابات الافتراضية للنظام بالعملة (virtual_cash_bank_accounts). سابقاً كان يؤخذ صف مستخدم واحد فقط،
  // فإن كان حقل "حسابات البطاقات" فارغاً فيه لا يُنظر في صف آخر معبّأ.
  const rows = await sql`
    WITH selected_user AS (
      SELECT id,user_id FROM user_settings
      WHERE user_id::text=${userId} OR id::text=${userId}
      ORDER BY CASE WHEN user_id::text=${userId} THEN 0 ELSE 1 END LIMIT 1
    )
    SELECT d.* FROM users_currencies_default_account_tbl d
    JOIN selected_user u ON d.user_id::text=u.id::text OR d.user_id::text=u.user_id::text
    WHERE d.currency_id=${Number(point.currency_id)}
      AND (to_jsonb(d)->>'branch_id' IS NULL OR to_jsonb(d)->>'branch_id'=${String(point.branch_id)})
    ORDER BY CASE WHEN to_jsonb(d)->>'branch_id'=${String(point.branch_id)} THEN 0 ELSE 1 END,
      CASE WHEN d.user_id::text=u.id::text THEN 0 ELSE 1 END,d.id DESC
  ` as any[]
  // فحص وجود الجدول أولاً (لا try/catch: استعلام فاشل داخل معاملة البيع يُبطل المعاملة كلها)
  let virtual: any = {}
  const hasVirtual = (await sql`SELECT to_regclass('virtual_cash_bank_accounts') IS NOT NULL AS ok`)[0]?.ok
  if (hasVirtual) virtual = (await sql`SELECT * FROM virtual_cash_bank_accounts WHERE currency_id=${Number(point.currency_id)} ORDER BY id DESC LIMIT 1`)[0] || {}
  const system = await getSystemSettings()
  const taxPolicy = await activeTaxPolicy({ date: localIsoDate(), branchId: point.branch_id })
  const id = (...values: unknown[]) => values.map(Number).find(value => Number.isSafeInteger(value) && value > 0) || null
  const user = (field: string) => id(...rows.map(row => row[field]))
  return {
    ...point,
    pos_configured_cash_account_id: id(point.cash_account_id),
    cash_account_id: id(point.cash_account_id, user("account_id"), virtual.cash_account_id),
    cheque_account_id: id(point.cheque_account_id, user("received_cheqs_account_id"), virtual.incoming_checks_account_id),
    card_account_id: id(point.card_account_id, user("cards_account_id"), virtual.card_account_id),
    tax_account_id: id(point.tax_account_id, taxPolicy?.sales_tax_account_id, system.default_sales_tax_account),
    // حساب المردودات: من تعريف الصنف (products.selling_returns_account_id) وإلا هذا الافتراضي من إعدادات النظام
    // (حسابات الأصناف). لم يعد يُعرَّف في نقطة البيع.
    return_account_id: id(system.default_selling_returns_account_id),
    walk_in_account_id: id(point.walk_in_account_id),
    receivable_account_id: null,
  }
}

export async function resolvePosCashAccount(point: any, userId: string, currencyId: number) {
  const configuredAccountId = Number(point.pos_configured_cash_account_id)
  if (Number.isSafeInteger(configuredAccountId) && configuredAccountId > 0) return configuredAccountId

  if (currencyId === Number(point.currency_id)) {
    const pointCurrencyAccountId = Number(point.cash_account_id)
    if (Number.isSafeInteger(pointCurrencyAccountId) && pointCurrencyAccountId > 0) return pointCurrencyAccountId
  }

  const defaults = await sql`
    WITH selected_user AS (
      SELECT id,user_id FROM user_settings
      WHERE user_id::text=${userId} OR id::text=${userId}
      ORDER BY CASE WHEN user_id::text=${userId} THEN 0 ELSE 1 END LIMIT 1
    )
    SELECT d.account_id FROM users_currencies_default_account_tbl d
    JOIN selected_user u ON d.user_id::text=u.id::text OR d.user_id::text=u.user_id::text
    WHERE d.currency_id=${currencyId}
      AND (to_jsonb(d)->>'branch_id' IS NULL OR to_jsonb(d)->>'branch_id'=${String(point.branch_id)})
    ORDER BY CASE WHEN to_jsonb(d)->>'branch_id'=${String(point.branch_id)} THEN 0 ELSE 1 END,
      CASE WHEN d.user_id::text=u.id::text THEN 0 ELSE 1 END,d.id DESC LIMIT 1
  `
  const accountId = Number(defaults[0]?.account_id)
  return Number.isSafeInteger(accountId) && accountId > 0 ? accountId : null
}
