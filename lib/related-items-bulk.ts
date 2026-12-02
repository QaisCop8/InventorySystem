import sql, { getTenantPool } from "@/lib/database"
import { lookupComponentsByCode, type ComponentUnit } from "@/lib/manufacturing-component-units"

// أدوات ⇐ استيراد الأصناف التابعة من Excel: كل سطر = صنف + صنف تابع + وحدة + كمية (لكل 1 من الصنف).
// "إضافة فقط": التابع الموجود مسبقاً على الصنف خطأ. "تعديل": يُضاف الجديد وتُستبدل وحدة/كمية الموجود
// (إضافة السعر / عدم الاظهار في فواتير المطعم تبقى كما هي). نفس قواعد شاشة الصنف (related-items route).

export type BulkRelatedMode = "add" | "update"
export type BulkRelatedInput = { key: string; product_code: string; related_code: string; unit: string; quantity: unknown }
export type BulkRelatedRow = {
  key: string
  product_id: number | null
  product_name: string
  related_id: number | null
  related_name: string
  units: ComponentUnit[]
  unit_id: number | null
  unit_name: string
  quantity: number | null
  exists: boolean
  existing_unit_name: string
  existing_quantity: number | null
  errors: string[]
  warnings: string[]
}

export class BulkRelatedError extends Error {}

export async function ensureRelatedItemsTable() {
  await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS related_items_mode INTEGER NOT NULL DEFAULT 1`
  await sql`CREATE TABLE IF NOT EXISTS product_related_items (id SERIAL PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, related_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, UNIQUE(product_id, related_id), CHECK (product_id <> related_id))`
  await sql`ALTER TABLE product_related_items ADD COLUMN IF NOT EXISTS add_price BOOLEAN NOT NULL DEFAULT TRUE`
  await sql`ALTER TABLE product_related_items ADD COLUMN IF NOT EXISTS no_kitchen_print BOOLEAN NOT NULL DEFAULT FALSE`
  await sql`ALTER TABLE product_related_items ADD COLUMN IF NOT EXISTS quantity NUMERIC(18,6) NOT NULL DEFAULT 1`
  await sql`ALTER TABLE product_related_items ADD COLUMN IF NOT EXISTS unit_id INTEGER`
}

const text = (value: unknown) => String(value ?? "").trim()
const sameText = (a: unknown, b: unknown) => text(a).toLowerCase() === text(b).toLowerCase()

export async function validateBulkRelated(inputs: BulkRelatedInput[], mode: BulkRelatedMode): Promise<BulkRelatedRow[]> {
  if (inputs.length > 5000) throw new BulkRelatedError("الحد الأقصى 5000 سطر في المرة الواحدة")
  await ensureRelatedItemsTable()
  // الأصناف التابعة قد تكون خدمات (مثل الإضافات) — لا يُقتصر على البضاعة
  const found = new Map((await lookupComponentsByCode(inputs.flatMap((row) => [text(row.product_code), text(row.related_code)]), 0, false)).map((row) => [row.code, row]))

  // كل العلاقات الحالية: للمطابقة (إضافة/تعديل) ولكشف الحلقات عبر عدة مستويات
  const existingRows = (await sql`
    SELECT pri.product_id, pri.related_id, pri.quantity::float8 AS quantity, COALESCE(u.unit_name, '') AS unit_name
    FROM product_related_items pri LEFT JOIN units u ON u.id = pri.unit_id
  `) as any[]
  const existing = new Map(existingRows.map((row) => [`${row.product_id}:${row.related_id}`, row]))
  const graph = new Map<number, Set<number>>()
  const addEdge = (from: number, to: number) => graph.set(from, (graph.get(from) || new Set<number>()).add(to))
  for (const row of existingRows) addEdge(Number(row.product_id), Number(row.related_id))
  const reaches = (start: number, target: number) => {
    const stack = [start]
    const visited = new Set<number>()
    while (stack.length) {
      const node = stack.pop()!
      if (node === target) return true
      if (visited.has(node)) continue
      visited.add(node)
      graph.get(node)?.forEach((next) => stack.push(next))
    }
    return false
  }

  const seen = new Map<string, number>()
  return inputs.map((input, index) => {
    const product = found.get(text(input.product_code))
    const related = found.get(text(input.related_code))
    const row: BulkRelatedRow = {
      key: input.key, product_id: product?.id ?? null, product_name: product?.product_name || "", related_id: related?.id ?? null,
      related_name: related?.product_name || "", units: related?.units || [], unit_id: null, unit_name: "", quantity: null,
      exists: false, existing_unit_name: "", existing_quantity: null, errors: [], warnings: [],
    }
    if (!text(input.product_code)) row.errors.push("رقم الصنف مطلوب")
    else if (!product) row.errors.push(`الصنف ${text(input.product_code)} غير موجود`)
    if (!text(input.related_code)) row.errors.push("رقم الصنف التابع مطلوب")
    else if (!related) row.errors.push(`الصنف التابع ${text(input.related_code)} غير موجود`)
    if (product && related && product.id === related.id) row.errors.push("لا يمكن إضافة الصنف نفسه ضمن الأصناف التابعة")

    const rawQuantity = text(input.quantity).replace(/,/g, "")
    const quantity = Number(rawQuantity)
    if (!rawQuantity) row.errors.push("الكمية مطلوبة")
    else if (!Number.isFinite(quantity)) row.errors.push("الكمية يجب أن تكون رقماً")
    else if (quantity <= 0) row.errors.push("الكمية يجب أن تكون أكبر من صفر")
    else row.quantity = Math.round(quantity * 1e6) / 1e6

    if (related) {
      if (!related.units.length) row.errors.push("الصنف التابع بلا وحدات معرّفة")
      else if (text(input.unit)) {
        const unit = related.units.find((item) => sameText(item.unit_name, input.unit))
        if (!unit) row.errors.push(`الوحدة ${text(input.unit)} ليست من وحدات الصنف التابع (${related.units.map((item) => item.unit_name).join("، ")})`)
        else { row.unit_id = unit.unit_id; row.unit_name = unit.unit_name }
      } else {
        // بلا وحدة ⇐ وحدة الباركود إن أُدخل باركود وحدة، وإلا الرئيسية
        const unit = related.units.find((item) => item.unit_id === related.barcode_unit_id) || related.units[0]
        row.unit_id = unit.unit_id; row.unit_name = unit.unit_name
        row.warnings.push("الوحدة الافتراضية")
      }
    }

    if (product && related && product.id !== related.id) {
      const pairKey = `${product.id}:${related.id}`
      if (seen.has(pairKey)) row.errors.push(`مكرر — نفس الصنف والصنف التابع في السطر ${seen.get(pairKey)}`)
      else seen.set(pairKey, index + 1)
      const current = existing.get(pairKey)
      if (current) {
        row.exists = true
        row.existing_quantity = Number(current.quantity)
        row.existing_unit_name = String(current.unit_name || "")
        if (mode === "add") row.errors.push("الصنف التابع موجود مسبقاً على الصنف — اختر «تعديل» لتغييره")
      } else if (reaches(related.id, product.id)) {
        row.errors.push("لا يمكن إضافة علاقة تسبب تكراراً أو دورة بين الأصناف")
      } else if (!row.errors.length) {
        addEdge(product.id, related.id)
      }
    }
    return row
  })
}

export async function saveBulkRelated(inputs: BulkRelatedInput[], mode: BulkRelatedMode) {
  const rows = await validateBulkRelated(inputs, mode)
  const valid = rows.filter((row) => !row.errors.length)
  const pool = await getTenantPool()
  const client = await pool.connect()
  let added = 0
  let updated = 0
  try {
    await client.query("BEGIN")
    for (const row of valid) {
      const result = await client.query(
        `INSERT INTO product_related_items (product_id, related_id, add_price, no_kitchen_print, quantity, unit_id)
         VALUES ($1, $2, TRUE, FALSE, $3, $4)
         ON CONFLICT (product_id, related_id) DO ${mode === "update" ? "UPDATE SET quantity = EXCLUDED.quantity, unit_id = EXCLUDED.unit_id" : "NOTHING"}
         RETURNING (xmax = 0) AS inserted`,
        [row.product_id, row.related_id, row.quantity, row.unit_id],
      )
      if (!result.rows.length) row.errors.push("الصنف التابع موجود مسبقاً على الصنف")
      else if (result.rows[0].inserted) added++
      else updated++
    }
    // صنف أُضيفت له توابع وطريقته «عدم المعالجة» ⇐ «إضافة الصنف والاصناف التابعة» حتى تعمل التوابع المستوردة
    const touched = [...new Set(valid.filter((row) => !row.errors.length).map((row) => row.product_id))]
    if (touched.length) await client.query("UPDATE products SET related_items_mode = 3 WHERE id = ANY($1::int[]) AND COALESCE(related_items_mode, 1) = 1", [touched])
    await client.query("COMMIT")
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
  return { rows, added, updated, failed: rows.filter((row) => row.errors.length).length }
}
