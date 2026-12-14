import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { findUsages, usageMessage } from "@/lib/delete-guard"

/**
 * أماكن استخدام مجموعة أصناف — فارغة = يمكن الحذف. الأصناف تحفظ مجموعتها في products.main_stock_id
 * (وقواعد قديمة في products.group_id)، وقواعد العمولات وغيرها في item_group_id، ومجموعة المتابعة في المطعم.
 */
export async function itemGroupUsages(id: number): Promise<string[]> {
  const usages = new Set<string>()
  const children = await sql`SELECT 1 FROM item_groups WHERE parent_id = ${id} AND COALESCE(status, 1) <> 3 LIMIT 1`
  if (children.length) usages.add("مجموعات فرعية")
  const [groupIdColumn] = await sql`SELECT 1 FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'group_id' LIMIT 1`
  if (groupIdColumn) {
    const linked = await sql`SELECT 1 FROM products WHERE group_id = ${id} LIMIT 1`
    if (linked.length) usages.add("بطاقات الأصناف")
  }
  for (const usage of await findUsages(id, {
    idColumns: /^(main_stock_id|item_group_id|restaurant_followup_group_id|parent_group_id)$/,
    excludeTables: ["item_groups"],
  })) usages.add(usage)
  return [...usages]
}

export function itemGroupUsageMessage(name: string, usages: string[]) {
  return usageMessage("مجموعة الأصناف", name, usages)
}

export class ItemGroupInUseError extends Error {
  constructor(public table?: string) { super("ITEM_GROUP_IN_USE") }
}

/** حذف فعلي — رمز المجموعة يصبح متاحاً لمجموعة جديدة. يعيد false إن لم توجد. */
export async function deleteItemGroupPhysically(id: number): Promise<boolean> {
  try {
    // فروع محذوفة سابقاً (منطقياً) لا تبقى تشير لمجموعة لم تعد موجودة
    await sql`UPDATE item_groups SET parent_id = NULL WHERE parent_id = ${id} AND status = 3`
    const rows = await sql`DELETE FROM item_groups WHERE id = ${id} RETURNING id`
    return rows.length > 0
  } catch (error: any) {
    if (error?.code === "23503") throw new ItemGroupInUseError(error.table)
    throw error
  }
}

/**
 * قواعد سابقة: الحذف كان منطقياً (status = 3) فبقي الرمز محجوزاً. مرة واحدة لكل قاعدة: ما لا ارتباط له
 * يُحذف فعلياً، وما بقي مرتبطاً يُحرَّر رمزه ويبقى مخفياً.
 */
export async function purgeLegacyDeletedItemGroups() {
  return runSchemaOnce("lib/item-group-delete.ts#purgeLegacyDeletedItemGroups", async () => {
    const rows = await sql`SELECT id FROM item_groups WHERE status = 3`
    for (const row of rows as Array<{ id: number }>) {
      const id = Number(row.id)
      try {
        if (!(await itemGroupUsages(id)).length && (await deleteItemGroupPhysically(id))) continue
      } catch (error) {
        if (!(error instanceof ItemGroupInUseError)) console.error("purge deleted item group", id, error)
      }
      await sql`UPDATE item_groups SET group_code = '~' || id WHERE id = ${id} AND group_code NOT LIKE '~%'`
    }
  })
}
