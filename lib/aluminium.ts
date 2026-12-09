import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { ensureUnitsTable } from "@/lib/units-schema"

// بند «بروفيل الألمنيوم» — المرحلة 1: بطاقة الصنف (خطة كاملة: ~/.claude/plans/aluminium-profiles.md)
// الصنف يُعرَّف بوزن المتر (كغم/م) وطول البار (م) ⇐ التحويل بين البار والكيلو والمتر محسوب لا يُدخل يدوياً.
// products.weight = وزن الوحدة الرئيسية بالكيلو؛ يقرأه توزيع المصاريف الإضافية «حسب الوزن» (lib/landed-costs.ts)
// ومجاميع الوزن في الفواتير والإرساليات.

export * from "@/lib/aluminium-shared"
import { aluminiumMainKind, aluminiumMainUnitWeight, aluminiumMaterialType, glassKind, type AluminiumMainKind } from "@/lib/aluminium-shared"

/** أعمدة الصنف — تُستدعى خارج معاملة الحفظ (ALTER TABLE يقفل جدول products) */
export function ensureAluminiumColumns() {
  return runSchemaOnce("lib/aluminium.ts#ensureAluminiumColumns", async () => {
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_enabled BOOLEAN NOT NULL DEFAULT FALSE`
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_series VARCHAR(80)`
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_die_no VARCHAR(80)`
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_kg_per_m NUMERIC(12,4)`
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_bar_length_m NUMERIC(10,3)`
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_thickness_mm NUMERIC(8,3)`
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_main_kind VARCHAR(10)`
    // وزن الوحدة الرئيسية (كغم) — عام لكل الأصناف، والألمنيوم يحسبه تلقائياً
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS weight NUMERIC(14,4)`
    // نوع مادة الألمنيوم (قطاع/إكسسوار/زجاج/…) واللون ونوع الزجاج — الشركة المصنعة = العلامة التجارية للصنف
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_material_type VARCHAR(20)`
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_color VARCHAR(60)`
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS alu_glass_kind VARCHAR(20)`
    await sql`UPDATE products SET alu_material_type = 'profile' WHERE alu_enabled AND alu_material_type IS NULL`
    // بدائل الصنف (في الاتجاهين عند العرض)
    await sql`
      CREATE TABLE IF NOT EXISTS product_alternatives (
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        alternative_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (product_id, alternative_id),
        CHECK (product_id <> alternative_id)
      )`
  })
}

const UNIT_DEFS: Record<AluminiumMainKind, { code: string; name: string; name_en: string; aliases: string[] }> = {
  bar: { code: "ALU-BAR", name: "بار", name_en: "Bar", aliases: ["بار", "قضيب", "عود", "bar"] },
  kg: { code: "KG", name: "كغم", name_en: "Kilogram", aliases: ["كغم", "كغ", "كيلو", "كيلوغرام", "كيلوجرام", "kg"] },
  meter: { code: "M", name: "متر", name_en: "Meter", aliases: ["متر", "م", "m", "meter"] },
}
const normalizeName = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/[ًٌٍَُِّْ]/g, "")

/** معرّفات وحدات البار/الكيلو/المتر — تُنشأ الناقصة منها (تعريف الوحدات) */
export async function ensureAluminiumUnits(): Promise<Record<AluminiumMainKind, { id: number; unit_name: string }>> {
  await ensureUnitsTable()
  const rows = await sql`SELECT id, unit_code, unit_name, unit_name_en FROM units WHERE COALESCE(status, 1) <> 3 ORDER BY id` as any[]
  const result = {} as Record<AluminiumMainKind, { id: number; unit_name: string }>
  for (const kind of Object.keys(UNIT_DEFS) as AluminiumMainKind[]) {
    const def = UNIT_DEFS[kind]
    const found = rows.find((row) => def.aliases.includes(normalizeName(row.unit_name)) || def.aliases.includes(normalizeName(row.unit_name_en)))
      || rows.find((row) => normalizeName(row.unit_code) === normalizeName(def.code))
    if (found) { result[kind] = { id: Number(found.id), unit_name: String(found.unit_name) }; continue }
    // رمز الوحدة فريد ⇐ لاحقة رقمية عند التعارض
    let code = def.code
    for (let i = 2; rows.some((row) => normalizeName(row.unit_code) === normalizeName(code)); i++) code = `${def.code}${i}`
    const [created] = await sql`
      INSERT INTO units (unit_code, unit_name, unit_name_en, is_active, status) VALUES (${code}, ${def.name}, ${def.name_en}, true, 1)
      RETURNING id, unit_name` as any[]
    rows.push({ id: created.id, unit_code: code, unit_name: created.unit_name })
    result[kind] = { id: Number(created.id), unit_name: String(created.unit_name) }
  }
  return result
}

/** يحفظ حقول الألمنيوم + الوزن للصنف (داخل معاملة حفظ الصنف) */
export async function persistAluminiumFields(client: { query: (text: string, params?: unknown[]) => Promise<unknown> }, productId: number, data: Record<string, unknown>) {
  if (data.alu_material_type === undefined && data.alu_enabled === undefined && data.weight === undefined) return
  // alu_enabled (الصيغة الأولى) = بروفيل
  const material = data.alu_material_type !== undefined ? aluminiumMaterialType(data.alu_material_type) : (data.alu_enabled === true || data.alu_enabled === "true") ? "profile" : ""
  const isProfile = material === "profile"
  const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null
  const decimal = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : null }
  const fields = { alu_kg_per_m: decimal(data.alu_kg_per_m), alu_bar_length_m: decimal(data.alu_bar_length_m), alu_main_kind: aluminiumMainKind(data.alu_main_kind) }
  // الوزن: محسوب للبروفيل، ويدوي لغيره
  const weight = isProfile ? (aluminiumMainUnitWeight(fields) || null) : decimal(data.weight)
  await client.query(
    `UPDATE products SET alu_enabled=$1, alu_material_type=$2, alu_series=$3, alu_die_no=$4, alu_kg_per_m=$5, alu_bar_length_m=$6, alu_thickness_mm=$7,
       alu_main_kind=$8, alu_color=$9, alu_glass_kind=$10, weight=$11 WHERE id=$12`,
    [isProfile, material || null, material ? text(data.alu_series, 80) : null, isProfile ? text(data.alu_die_no, 80) : null,
      isProfile ? fields.alu_kg_per_m : null, isProfile ? fields.alu_bar_length_m : null, material ? decimal(data.alu_thickness_mm) : null,
      isProfile ? fields.alu_main_kind : null, material ? text(data.alu_color, 60) : null, material === "glass" ? glassKind(data.alu_glass_kind) || null : null,
      weight, productId],
  )
}

/** بدائل الصنف (في الاتجاهين) */
export async function listAlternatives(productId: number) {
  await ensureAluminiumColumns()
  return await sql`
    SELECT p.id, p.product_code, p.product_name FROM (
      SELECT alternative_id AS id FROM product_alternatives WHERE product_id = ${productId}
      UNION SELECT product_id FROM product_alternatives WHERE alternative_id = ${productId}
    ) x JOIN products p ON p.id = x.id WHERE COALESCE(p.deleted, false) = false ORDER BY p.product_code` as any[]
}

/** يستبدل قائمة بدائل الصنف (الروابط في الاتجاهين تُستبدل معاً) */
export async function saveAlternatives(productId: number, ids: unknown[]) {
  await ensureAluminiumColumns()
  const clean = [...new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0 && id !== productId))].slice(0, 100)
  await sql`DELETE FROM product_alternatives WHERE product_id = ${productId} OR alternative_id = ${productId}`
  if (clean.length) await sql`
    INSERT INTO product_alternatives (product_id, alternative_id)
    SELECT ${productId}, p.id FROM products p WHERE p.id = ANY(${clean}::int[]) ON CONFLICT DO NOTHING`
  return listAlternatives(productId)
}
