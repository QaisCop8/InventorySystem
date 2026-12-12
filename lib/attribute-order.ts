/**
 * ترتيب المتغيرات والخصائص (2026-12-12): المستخدم يرتّب الخصائص في تعريف الصنف، والترتيب محفوظ في
 * products.attributes (JSON). جداول الروابط (product_atrributes_values_tbl) بلا ترتيب — كل من يقرأها يعيد ترتيبها بهذا.
 * names تُرتَّب حسب موضعها في order، وما ليس فيه يبقى في آخرها بترتيبه الحالي.
 */
export function orderLike(names: string[], order: string[]): string[] {
  const position = new Map(order.map((name, index) => [name, index]))
  return [...names].sort((a, b) => (position.get(a) ?? Number.MAX_SAFE_INTEGER) - (position.get(b) ?? Number.MAX_SAFE_INTEGER))
}

/** نفس orderLike لعناصر لها اسم (مثل { name, ... }) */
export function orderByNames<T>(items: T[], order: string[], nameOf: (item: T) => string): T[] {
  const position = new Map(order.map((name, index) => [name, index]))
  return [...items].sort((a, b) => (position.get(nameOf(a)) ?? Number.MAX_SAFE_INTEGER) - (position.get(nameOf(b)) ?? Number.MAX_SAFE_INTEGER))
}
