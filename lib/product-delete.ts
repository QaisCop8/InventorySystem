import sql, { getTenantPool } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { findUsages, usageMessage } from "@/lib/delete-guard"

/** جداول حركات تمنع حذف الصنف. */
export const PRODUCT_USAGE_TABLES: Array<[table: string, column: string]> = [
  ["voucher_items_tbl", "item_id"],
  ["order_items", "product_id"],
  ["sales_order_draft_items", "product_id"],
  ["stock_count_items", "item_id"],
  ["product_manufacturing_components", "component_id"],
]

/**
 * جداول تعريف الصنف نفسه (باركودات، وحدات، أسعار، أرصدة، أرقام، ماركات، خصائص…) — تُكتشف من قاعدة الشركة: كل جدول
 * product_* بعمود product_id/item_id، وتُحذف صفوف الصنف فيها فقط. أي إشارة أخرى (حركات، عروض، نماذج عملاء، صنف آخر
 * يجعله تابعاً/بديلاً/مكوّناً…) تمنع الحذف كلياً.
 */
const EXTRA_OWN_TABLES: string[] = []
const OWN_COLUMNS = ["product_id", "item_id"]

async function productOwnTables(client: { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> }) {
  const result = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND data_type IN ('integer', 'bigint', 'smallint')
       AND column_name = ANY($1::text[])
       AND (table_name LIKE 'product\\_%' OR table_name = ANY($2::text[]))
       AND table_name NOT LIKE 'production%'
       AND NOT (table_name = 'product_manufacturing_components' AND column_name = 'component_id')
     ORDER BY table_name, column_name`,
    [OWN_COLUMNS, EXTRA_OWN_TABLES],
  )
  return result.rows.filter((row) => /^[a-z0-9_]+$/.test(row.table_name) && /^[a-z0-9_]+$/.test(row.column_name)) as Array<{ table_name: string; column_name: string }>
}

export class ProductInUseError extends Error {
  constructor(public table?: string) { super("PRODUCT_IN_USE") }
}

/** أماكن استخدام الصنف خارج جداول تعريفه — فارغة = يمكن الحذف. */
export async function productUsages(id: number): Promise<string[]> {
  if (await productHasTransactions(id)) return ["حركات"]
  const own = await productOwnTables({ query: (text, params) => sql.unsafe(text, params as any[]).then((rows: any) => ({ rows })) })
  return findUsages(id, {
    idColumns: /^(product_id|item_id|component_id|related_id|related_product_id|alternative_id|alternative_product_id|followup_product_id|product_item_id)$/,
    excludeTables: ["products"],
    excludeColumns: [...own.map((row) => `${row.table_name}.${row.column_name}`), "employee_salary_items_tbl.item_id"],
  })
}

export function productUsageMessage(name: string, usages: string[]) {
  return usageMessage("الصنف", name, usages)
}

/** هل للصنف حركات؟ */
export async function productHasTransactions(id: number): Promise<boolean> {
  for (const [table, column] of PRODUCT_USAGE_TABLES) {
    const [exists] = await sql`SELECT to_regclass(${table}) IS NOT NULL AS ok`
    if (!exists?.ok) continue
    const used = await sql`SELECT 1 FROM ${sql.unsafe(table)} WHERE ${sql.unsafe(column)} = ${id} LIMIT 1`
    if (used.length) return true
  }
  return false
}

/**
 * حذف فعلي للصنف مع جداول تعريفه في معاملة واحدة — رقمه وباركوده يصبحان متاحين لصنف جديد.
 * أي مرجع آخر بمفتاح أجنبي يُلغي الحذف كاملاً (ProductInUseError) بدل ترك بيانات يتيمة.
 * يعيد false إن لم يوجد الصنف.
 */
export async function deleteProductPhysically(id: number): Promise<boolean> {
  const client = await (await getTenantPool()).connect()
  try {
    await client.query("BEGIN")
    // عدة جولات: جدول تابع يشير لجدول تابع آخر (سعر ⇐ وحدة) يُحذف في الجولة التالية
    let pending = await productOwnTables(client)
    for (let pass = 0; pass < 4 && pending.length; pass += 1) {
      const failed: typeof pending = []
      for (const { table_name: table, column_name: column } of pending) {
        await client.query("SAVEPOINT own_rows")
        try {
          await client.query(`DELETE FROM "${table}" WHERE "${column}" = $1`, [id])
          await client.query("RELEASE SAVEPOINT own_rows")
        } catch (error: any) {
          await client.query("ROLLBACK TO SAVEPOINT own_rows")
          if (error?.code === "23503") failed.push({ table_name: table, column_name: column })
        }
      }
      if (failed.length === pending.length) throw new ProductInUseError(failed[0]?.table_name)
      pending = failed
    }
    const result = await client.query("DELETE FROM products WHERE id = $1 RETURNING id", [id])
    await client.query("COMMIT")
    return result.rows.length > 0
  } catch (error: any) {
    await client.query("ROLLBACK").catch(() => undefined)
    if (error?.code === "23503") throw new ProductInUseError(error.table)
    throw error
  } finally {
    client.release()
  }
}

/**
 * قواعد سابقة: الحذف كان منطقياً (products.deleted = true) فبقي الرقم والباركود محجوزين.
 * مرة واحدة لكل قاعدة: ما لا حركات له يُحذف فعلياً، وما بقي مرتبطاً يُحرَّر رقمه وباركوداته ويبقى مخفياً.
 */
export async function purgeLegacyDeletedProducts() {
  return runSchemaOnce("lib/product-delete.ts#purgeLegacyDeletedProducts", async () => {
    const [column] = await sql`SELECT 1 FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'deleted' LIMIT 1`
    if (!column) return
    const rows = await sql`SELECT id FROM products WHERE deleted = true`
    for (const row of rows as Array<{ id: number }>) {
      const id = Number(row.id)
      try {
        if (!(await productUsages(id)).length && (await deleteProductPhysically(id))) continue
      } catch (error) {
        if (!(error instanceof ProductInUseError)) console.error("purge deleted product", id, error)
      }
      // باركوداته تُحرَّر عند حفظ صنف جديد يستخدمها (POST الأصناف)
      await sql`UPDATE products SET product_code = '~' || id WHERE id = ${id}`
    }
  })
}
