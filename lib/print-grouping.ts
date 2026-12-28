/** «تجميع الاصناف» لموقع المطعم: عدم التجميع / تجميع عند الادخال (الافتراضي) / تجميع عند الطباعة */
export const ITEM_GROUPING_MODES = ["none", "on_entry", "on_print"] as const
export type ItemGroupingMode = (typeof ITEM_GROUPING_MODES)[number]

export const itemGroupingMode = (value: unknown): ItemGroupingMode =>
  ITEM_GROUPING_MODES.includes(value as ItemGroupingMode) ? (value as ItemGroupingMode) : "on_entry"

/**
 * «تجميع عند الطباعة»: الأسطر التي ستُطبع متطابقة تُجمع بسطر واحد بمجموع كمياتها، بترتيب أول ظهور.
 * keyOf يعيد كل ما يظهر على الورقة لهذا السطر (عدا الكمية) — ما يختلف في المطبوع لا يُجمع.
 */
export function groupPrintLines<T>(lines: T[], keyOf: (line: T) => unknown[], merge: (first: T, next: T) => T): T[] {
  const groups = new Map<string, T>()
  for (const line of lines) {
    const key = JSON.stringify(keyOf(line))
    const first = groups.get(key)
    groups.set(key, first === undefined ? line : merge(first, line))
  }
  return [...groups.values()]
}

/** مفتاح «المتغيرات والخصائص» والإضافات للسطر بغض النظر عن ترتيب اختيارها: كبير ≠ صغير، وكبير = كبير */
export const addonsKey = (addons?: { group: string; value: string }[] | null) =>
  JSON.stringify((addons || []).map((addon) => [addon.group, addon.value]).sort((a, b) => (a.join("|") < b.join("|") ? -1 : 1)))

type EntryLine = { key: string; productId: number; unitId: number | null; price: number; quantity: number; discount: number; note: string; addons: { group: string; value: string }[]; relatedOf?: string; extrasOf?: string }

/**
 * «تجميع عند الادخال» لصنف له خصائص أو اضافات مطعم: يزيد كمية سطر سابق بنفس الاختيار تماماً (وسطر «اضافات» التابع له معه).
 * يعيد null إن لم يوجد سطر مطابق ⇐ يُضاف سطر جديد.
 */
export function mergeVariantLine<T extends EntryLine>(rows: T[], line: { productId: number; unitId: number | null; price: number; note: string; addons: EntryLine["addons"]; extrasTotal: number }): T[] | null {
  const childOf = (row: T) => rows.find((other) => other.extrasOf === row.key)
  const match = rows.find((row) => !row.extrasOf && !row.relatedOf && !row.discount && row.productId === line.productId && row.unitId === line.unitId && row.price === line.price
    && row.note === line.note && addonsKey(row.addons) === addonsKey(line.addons) && (childOf(row)?.price ?? 0) === line.extrasTotal && !childOf(row)?.discount)
  if (!match) return null
  return rows.map((row) => row.key === match.key || row.extrasOf === match.key ? { ...row, quantity: Math.round((row.quantity + 1) * 10000) / 10000 } : row)
}
