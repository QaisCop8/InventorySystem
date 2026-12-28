import sql, { resolveCurrentDbName } from "@/lib/database"

// أعمدة جدول كما هي في قاعدة الشركة الحالية — قواعد قديمة قد ينقصها عمود أُضيف لاحقاً. تُحفظ دقائق فقط لأن شاشات
// التعريف تضيف الأعمدة الناقصة عند أول استخدام.
const cache = new Map<string, { at: number; columns: Promise<Set<string>> }>()

export async function tableColumns(table: string): Promise<Set<string>> {
  const key = `${await resolveCurrentDbName()}:${table}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.columns
  const columns = (async () => new Set(((await sql`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=${table}`) as any[]).map((row) => String(row.column_name))))()
  columns.catch(() => cache.delete(key))
  cache.set(key, { at: Date.now(), columns })
  return columns
}

/** «t.a, t.b» للأعمدة الموجودة فقط — الأسماء ثابتة من الكود (لا من المستخدم). */
export const existingColumns = (available: Set<string>, names: readonly string[], alias: string) =>
  names.filter((name) => available.has(name)).map((name) => `${alias}.${name}`).join(", ")
