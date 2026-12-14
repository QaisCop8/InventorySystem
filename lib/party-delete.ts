import sql, { getTenantPool } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { findAccountUsages, findUsages } from "@/lib/delete-guard"

// حذف فعلي للعملاء/الموردين/المشتركين والحسابات: لا يُحذف شيء إن كان على السجل أي سند (حتى الملغى) أو أي ارتباط
// آخر؛ وإلا تُحذف البطاقة وحسابها وجداول تعريفهما في معاملة واحدة، فيصبح الرقم متاحاً لسجل جديد.

type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> }

/** جداول تعريف البطاقة نفسها: [الجدول، العمود، بماذا يُطابَق] */
const CUSTOMER_OWN: Array<[table: string, column: string, by: "customer" | "account"]> = [
  ["customer_branches", "customer_id", "customer"],
  ["customer_users", "customer_id", "customer"],
  ["customer_portal_links_tbl", "account_id", "account"],
]
/** جداول تعريف الحساب نفسه */
const ACCOUNT_OWN = ["account_stop_transactions_tbl", "account_costcenters_tbl", "account_classifications_tbl", "account_branches"]
export const CUSTOMER_OWN_TABLES = ["customers", "customer_branches", "customer_users", "customer_portal_links_tbl", "customer_categories", "supplier_categories"]

/** سندات على الحساب بأي حالة (الملغاة أيضاً — حذف الحساب كان سيترك أسطرها يتيمة). */
export async function accountVoucherCount(accountId: number): Promise<{ count: number; last_code: string | null }> {
  const [row] = await sql`
    SELECT COUNT(DISTINCT vh.id)::int AS count,
      (ARRAY_AGG(vh.vch_code ORDER BY vh.vch_date DESC, vh.id DESC))[1] AS last_code
    FROM voucher_header_tbl vh
    WHERE vh.id IN (
      SELECT voucher_id FROM voucher_journal_detail_tbl WHERE account_id = ${accountId}
      UNION SELECT id FROM voucher_header_tbl WHERE account_id = ${accountId}
    )
  ` as any[]
  return { count: Number(row?.count) || 0, last_code: row?.last_code ?? null }
}

/** أماكن استخدام بطاقة عميل/مورد (وحسابها) — فارغة = يمكن الحذف. */
export async function customerUsages(customer: { id: number; account_id?: number | null }): Promise<string[]> {
  const usages = new Set<string>()
  const accountId = Number(customer.account_id) || 0
  if (accountId) {
    if ((await accountVoucherCount(accountId)).count) usages.add("سندات")
    for (const usage of await findAccountUsages(accountId, CUSTOMER_OWN_TABLES)) usages.add(usage)
    // أعمدة customer_id/supplier_id تحفظ حساب العميل (الطلبيات، الشيكات…)
    for (const usage of await findUsages(accountId, { idColumns: /^(customer_id|supplier_id|party_id|customer_account_id)$/, excludeTables: CUSTOMER_OWN_TABLES })) usages.add(usage)
    const children = await sql`SELECT 1 FROM account_tbl WHERE father_id = ${accountId} LIMIT 1`
    if (children.length) usages.add("حسابات فرعية")
  }
  // ارتباطات ببطاقة العميل نفسها (نماذج العملاء والأصناف…)
  for (const usage of await findUsages(customer.id, { idColumns: /^(customer_card_id|customers_id)$/, excludeTables: CUSTOMER_OWN_TABLES })) usages.add(usage)
  return [...usages]
}

export class PartyInUseError extends Error {
  constructor(public table?: string) { super("PARTY_IN_USE") }
}

async function deleteWhere(db: Db, table: string, column: string, value: number) {
  const exists = await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2", [table, column])
  if (!exists.rows.length) return
  await db.query(`DELETE FROM "${table}" WHERE "${column}" = $1`, [value])
}

async function deleteAccountRows(db: Db, accountId: number) {
  for (const table of ACCOUNT_OWN) await deleteWhere(db, table, "account_id", accountId)
  await db.query("DELETE FROM account_tbl WHERE id = $1", [accountId])
}

async function inTransaction<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const client = await (await getTenantPool()).connect()
  try {
    await client.query("BEGIN")
    const result = await work(client)
    await client.query("COMMIT")
    return result
  } catch (error: any) {
    await client.query("ROLLBACK").catch(() => undefined)
    if (error?.code === "23503") throw new PartyInUseError(error.table)
    throw error
  } finally {
    client.release()
  }
}

/** حذف فعلي لبطاقة عميل/مورد مع حسابها وجداول تعريفهما (بعد التأكد من customerUsages). */
export async function deleteCustomerPhysically(customer: { id: number; account_id?: number | null }) {
  const accountId = Number(customer.account_id) || 0
  return inTransaction(async (db) => {
    for (const [table, column, by] of CUSTOMER_OWN) {
      const value = by === "customer" ? customer.id : accountId
      if (value) await deleteWhere(db, table, column, value)
    }
    const deleted = await db.query("DELETE FROM customers WHERE id = $1 RETURNING id", [customer.id])
    // الحساب يُحذف فقط إن لم تبقَ بطاقة أخرى تستخدمه
    if (accountId) {
      const other = await db.query("SELECT 1 FROM customers WHERE account_id = $1 LIMIT 1", [accountId])
      if (!other.rows.length) await deleteAccountRows(db, accountId)
    }
    return deleted.rows.length > 0
  })
}

/** حذف فعلي لحساب وجداول تعريفه (بعد فحوص الاستخدام في مسار الحسابات). */
export async function deleteAccountPhysically(accountId: number) {
  return inTransaction(async (db) => {
    // بطاقات محذوفة منطقياً سابقاً على هذا الحساب تُحذف معه (لا تبقى تشير لحساب غير موجود)
    const [hasFlag] = (await db.query("SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'customers' AND column_name = 'isdeleted'")).rows
    if (hasFlag) {
      for (const card of (await db.query("SELECT id FROM customers WHERE account_id = $1 AND isdeleted = true", [accountId])).rows) {
        for (const [table, column, by] of CUSTOMER_OWN) await deleteWhere(db, table, column, by === "customer" ? Number(card.id) : accountId)
        await db.query("DELETE FROM customers WHERE id = $1", [card.id])
      }
    }
    await deleteAccountRows(db, accountId)
    return true
  })
}

/**
 * قواعد سابقة: حذف العملاء/الموردين كان منطقياً (customers.isdeleted، account_tbl.status = 3) فبقيت الأرقام
 * محجوزة. مرة واحدة لكل قاعدة: ما لا ارتباط له يُحذف فعلياً، وما بقي مرتبطاً يُحرَّر رقم حسابه ويبقى مخفياً.
 */
export async function purgeLegacyDeletedParties() {
  return runSchemaOnce("lib/party-delete.ts#purgeLegacyDeletedParties", async () => {
    const [hasFlag] = await sql`SELECT 1 FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'isdeleted' LIMIT 1`
    if (hasFlag) {
      for (const row of await sql`SELECT id, account_id FROM customers WHERE isdeleted = true` as any[]) {
        const customer = { id: Number(row.id), account_id: Number(row.account_id) || null }
        try {
          if (!(await customerUsages(customer)).length) { await deleteCustomerPhysically(customer); continue }
        } catch (error) {
          if (!(error instanceof PartyInUseError)) console.error("purge deleted customer", customer.id, error)
        }
        if (customer.account_id) await sql`UPDATE account_tbl SET code = '~' || id WHERE id = ${customer.account_id} AND status = 3 AND code NOT LIKE '~%'`
      }
    }
    // حسابات محذوفة منطقياً بلا بطاقة
    for (const row of await sql`SELECT id FROM account_tbl a WHERE status = 3 AND code NOT LIKE '~%' AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.account_id = a.id)` as any[]) {
      const id = Number(row.id)
      try {
        const children = await sql`SELECT 1 FROM account_tbl WHERE father_id = ${id} LIMIT 1`
        if (!children.length && !(await accountVoucherCount(id)).count && !(await findAccountUsages(id)).length) { await deleteAccountPhysically(id); continue }
      } catch (error) {
        if (!(error instanceof PartyInUseError)) console.error("purge deleted account", id, error)
      }
      await sql`UPDATE account_tbl SET code = '~' || id WHERE id = ${id}`
    }
  })
}
