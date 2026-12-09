import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { getBaseCurrencyId, getRateByDate } from "@/lib/auto-journals"
import { ensureAluminiumColumns } from "@/lib/aluminium"
import {
  ALU_COMPONENT_ROLES, aluComponentRole, aluPricingBasis, aluSystemKind, aluminiumUnitFactors, type AluComponentRole,
} from "@/lib/aluminium-shared"
import { evalFormula, FormulaError, validateFormula } from "@/lib/alu-formula"

// أنظمة الألمنيوم (المرحلة B — ~/.claude/plans/aluminium-profiles.md): النظام = نوع (سحاب/مفصلي/…) + مكوّنات
// (قطاعات/إكسسوارات/زجاج/جوانات) لكل منها معادلات (العدد، طول القطعة، عرض/ارتفاع اللوح) بدلالة W/H/S،
// + هدر وتكاليف تصنيع/عمالة/تركيب وهامش. calcOpening تحسب قائمة المواد والتكلفة لفتحة بمقاس محدد.

export class AluError extends Error {
  status: number
  constructor(message: string, status = 400) { super(message); this.status = status }
}

export function ensureAluSystemTables() {
  return runSchemaOnce("lib/aluminium-systems.ts#ensureAluSystemTables", async () => {
    await ensureAluminiumColumns()
    await sql`
      CREATE TABLE IF NOT EXISTS alu_systems_tbl (
        id SERIAL PRIMARY KEY,
        code VARCHAR(30) NOT NULL,
        name VARCHAR(150) NOT NULL,
        name_en VARCHAR(150),
        kind VARCHAR(30) NOT NULL DEFAULT 'other',
        series VARCHAR(80),
        default_sashes INTEGER NOT NULL DEFAULT 1,
        min_width_mm NUMERIC(10,1), max_width_mm NUMERIC(10,1),
        min_height_mm NUMERIC(10,1), max_height_mm NUMERIC(10,1),
        waste_percent NUMERIC(6,2) NOT NULL DEFAULT 0,
        manufacturing_cost_m2 NUMERIC(14,4) NOT NULL DEFAULT 0,
        labor_cost_m2 NUMERIC(14,4) NOT NULL DEFAULT 0,
        labor_cost_unit NUMERIC(14,4) NOT NULL DEFAULT 0,
        installation_cost_m2 NUMERIC(14,4) NOT NULL DEFAULT 0,
        margin_percent NUMERIC(6,2) NOT NULL DEFAULT 0,
        pricing_basis VARCHAR(10) NOT NULL DEFAULT 'm2',
        notes TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by TEXT, updated_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_systems_code_uq ON alu_systems_tbl (LOWER(code))`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_system_components_tbl (
        id SERIAL PRIMARY KEY,
        system_id INTEGER NOT NULL REFERENCES alu_systems_tbl(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        role VARCHAR(20) NOT NULL,
        product_id INTEGER REFERENCES products(id),
        unit_id INTEGER,
        label VARCHAR(120),
        qty_formula TEXT NOT NULL DEFAULT '1',
        length_formula TEXT,
        width_formula TEXT,
        height_formula TEXT,
        cut_angle VARCHAR(10),
        waste_percent NUMERIC(6,2),
        notes TEXT
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_system_components_system_idx ON alu_system_components_tbl (system_id, sort_order)`
    // صنف البيع الافتراضي (مثل «شباك سحاب 4500») — سطور طلبية المبيعات عند تحويل عرض السعر
    await sql`ALTER TABLE alu_systems_tbl ADD COLUMN IF NOT EXISTS sale_product_id INTEGER REFERENCES products(id)`
  })
}

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null
const decimal = (value: unknown, fallback: number | null = null) => {
  if (value === null || value === undefined || String(value).trim() === "") return fallback
  const n = Number(value); return Number.isFinite(n) ? n : fallback
}
const nonNegative = (value: unknown) => Math.max(0, decimal(value, 0) ?? 0)

export type AluComponentInput = {
  role?: unknown; product_id?: unknown; unit_id?: unknown; label?: unknown; qty_formula?: unknown; length_formula?: unknown
  width_formula?: unknown; height_formula?: unknown; cut_angle?: unknown; waste_percent?: unknown; notes?: unknown
}

/** تحقق من النظام ومكوّناته قبل الحفظ — يرمي AluError برسالة تحدد السطر */
function normalizeSystem(input: Record<string, any>) {
  const code = text(input.code, 30), name = text(input.name, 150)
  if (!code) throw new AluError("رمز النظام مطلوب")
  if (!name) throw new AluError("اسم النظام مطلوب")
  const sashes = Math.trunc(decimal(input.default_sashes, 1) ?? 1)
  if (sashes < 1 || sashes > 20) throw new AluError("عدد الدرف الافتراضي بين 1 و20")
  const range = (min: unknown, max: unknown, label: string) => {
    const a = decimal(min), b = decimal(max)
    if (a !== null && a < 0 || b !== null && b < 0) throw new AluError(`${label}: القيم لا تكون سالبة`)
    if (a !== null && b !== null && a > b) throw new AluError(`${label}: الحد الأدنى أكبر من الأعلى`)
    return [a, b]
  }
  const [minW, maxW] = range(input.min_width_mm, input.max_width_mm, "العرض")
  const [minH, maxH] = range(input.min_height_mm, input.max_height_mm, "الارتفاع")
  const percent = (value: unknown, label: string) => {
    const n = nonNegative(value)
    if (n > 500) throw new AluError(`${label} غير منطقية`)
    return n
  }
  const components = (Array.isArray(input.components) ? input.components : []) as AluComponentInput[]
  if (components.length > 300) throw new AluError("عدد المكوّنات كبير جداً")
  const rows = components.map((component, index) => {
    const line = index + 1
    const role = aluComponentRole(component.role)
    const basis = ALU_COMPONENT_ROLES.find((item) => item.value === role)!.basis
    const productId = Number(component.product_id) || null
    if (!productId) throw new AluError(`المكوّن ${line}: اختر الصنف`)
    const formulas = {
      qty_formula: text(component.qty_formula, 500) || "1",
      length_formula: basis === "length" ? text(component.length_formula, 500) : null,
      width_formula: basis === "area" ? text(component.width_formula, 500) : null,
      height_formula: basis === "area" ? text(component.height_formula, 500) : null,
    }
    if (basis === "length" && !formulas.length_formula) throw new AluError(`المكوّن ${line}: معادلة طول القطعة مطلوبة`)
    if (basis === "area" && (!formulas.width_formula || !formulas.height_formula)) throw new AluError(`المكوّن ${line}: معادلتا عرض وارتفاع اللوح مطلوبتان`)
    for (const [field, label] of [["qty_formula", "العدد"], ["length_formula", "الطول"], ["width_formula", "العرض"], ["height_formula", "الارتفاع"]] as const) {
      const error = validateFormula(formulas[field])
      if (error) throw new AluError(`المكوّن ${line} — معادلة ${label}: ${error}`)
    }
    const waste = decimal(component.waste_percent)
    if (waste !== null && (waste < 0 || waste > 500)) throw new AluError(`المكوّن ${line}: نسبة الهدر غير منطقية`)
    const angle = ["90", "45", "45/90"].includes(String(component.cut_angle)) ? String(component.cut_angle) : role === "profile" ? "90" : null
    return {
      sort_order: line, role, product_id: productId, unit_id: Number(component.unit_id) || null, label: text(component.label, 120),
      ...formulas, cut_angle: role === "profile" ? angle : null, waste_percent: waste, notes: text(component.notes, 500),
    }
  })
  return {
    code, name, name_en: text(input.name_en, 150), kind: aluSystemKind(input.kind), series: text(input.series, 80), default_sashes: sashes,
    min_width_mm: minW, max_width_mm: maxW, min_height_mm: minH, max_height_mm: maxH,
    waste_percent: percent(input.waste_percent, "نسبة الهدر"), margin_percent: percent(input.margin_percent, "نسبة الربح"),
    manufacturing_cost_m2: nonNegative(input.manufacturing_cost_m2), labor_cost_m2: nonNegative(input.labor_cost_m2),
    labor_cost_unit: nonNegative(input.labor_cost_unit), installation_cost_m2: nonNegative(input.installation_cost_m2),
    pricing_basis: aluPricingBasis(input.pricing_basis), sale_product_id: Number(input.sale_product_id) || null, notes: text(input.notes, 2000), is_active: input.is_active !== false,
    components: rows,
  }
}

export async function listAluSystems() {
  await ensureAluSystemTables()
  return await sql`
    SELECT s.*, (SELECT COUNT(*)::int FROM alu_system_components_tbl c WHERE c.system_id = s.id) AS components_count
    FROM alu_systems_tbl s ORDER BY s.code` as any[]
}

export async function getAluSystem(id: number) {
  await ensureAluSystemTables()
  const [system] = await sql`SELECT s.*, sp.product_code AS sale_product_code, sp.product_name AS sale_product_name FROM alu_systems_tbl s LEFT JOIN products sp ON sp.id = s.sale_product_id WHERE s.id = ${id}` as any[]
  if (!system) return null
  const components = await sql`
    SELECT c.*, p.product_code, p.product_name, u.unit_name,
      COALESCE((SELECT json_agg(json_build_object('unit_id', pu.unit_id, 'unit_name', pu_u.unit_name) ORDER BY pu.id)
        FROM product_units pu LEFT JOIN units pu_u ON pu_u.id = pu.unit_id WHERE pu.product_id = c.product_id), '[]') AS units
    FROM alu_system_components_tbl c
    LEFT JOIN products p ON p.id = c.product_id
    LEFT JOIN units u ON u.id = c.unit_id
    WHERE c.system_id = ${id} ORDER BY c.sort_order, c.id` as any[]
  return { ...system, components }
}

/** حفظ (إضافة/تعديل) النظام ومكوّناته — يُستدعى داخل withTenantTransaction */
export async function saveAluSystem(input: Record<string, any>, userId: string) {
  const data = normalizeSystem(input)
  const id = Number(input.id) || 0
  const [duplicate] = await sql`SELECT id FROM alu_systems_tbl WHERE LOWER(code) = LOWER(${data.code}) AND id <> ${id}` as any[]
  if (duplicate) throw new AluError(`الرمز «${data.code}» مستخدم لنظام آخر`)
  const productIds = [...new Set([...data.components.map((row) => row.product_id), ...(data.sale_product_id ? [data.sale_product_id] : [])])]
  if (productIds.length) {
    const found = await sql`SELECT id FROM products WHERE id = ANY(${productIds}::int[]) AND COALESCE(deleted, false) = false` as any[]
    const missing = productIds.filter((pid) => !found.some((row) => Number(row.id) === pid))
    if (missing.length) throw new AluError(missing.includes(data.sale_product_id as number) ? "صنف البيع غير موجود أو محذوف" : "بعض أصناف المكوّنات غير موجودة أو محذوفة")
  }
  let systemId = id
  if (id) {
    const rows = await sql`
      UPDATE alu_systems_tbl SET code=${data.code}, name=${data.name}, name_en=${data.name_en}, kind=${data.kind}, series=${data.series},
        default_sashes=${data.default_sashes}, min_width_mm=${data.min_width_mm}, max_width_mm=${data.max_width_mm},
        min_height_mm=${data.min_height_mm}, max_height_mm=${data.max_height_mm}, waste_percent=${data.waste_percent},
        manufacturing_cost_m2=${data.manufacturing_cost_m2}, labor_cost_m2=${data.labor_cost_m2}, labor_cost_unit=${data.labor_cost_unit},
        installation_cost_m2=${data.installation_cost_m2}, margin_percent=${data.margin_percent}, pricing_basis=${data.pricing_basis}, sale_product_id=${data.sale_product_id},
        notes=${data.notes}, is_active=${data.is_active}, updated_by=${userId}, updated_at=NOW()
      WHERE id = ${id} RETURNING id` as any[]
    if (!rows.length) throw new AluError("النظام غير موجود", 404)
    await sql`DELETE FROM alu_system_components_tbl WHERE system_id = ${id}`
  } else {
    const [row] = await sql`
      INSERT INTO alu_systems_tbl (code, name, name_en, kind, series, default_sashes, min_width_mm, max_width_mm, min_height_mm, max_height_mm,
        waste_percent, manufacturing_cost_m2, labor_cost_m2, labor_cost_unit, installation_cost_m2, margin_percent, pricing_basis, sale_product_id, notes, is_active, created_by, updated_by)
      VALUES (${data.code}, ${data.name}, ${data.name_en}, ${data.kind}, ${data.series}, ${data.default_sashes}, ${data.min_width_mm}, ${data.max_width_mm},
        ${data.min_height_mm}, ${data.max_height_mm}, ${data.waste_percent}, ${data.manufacturing_cost_m2}, ${data.labor_cost_m2}, ${data.labor_cost_unit},
        ${data.installation_cost_m2}, ${data.margin_percent}, ${data.pricing_basis}, ${data.sale_product_id}, ${data.notes}, ${data.is_active}, ${userId}, ${userId})
      RETURNING id` as any[]
    systemId = Number(row.id)
  }
  for (const component of data.components) {
    await sql`
      INSERT INTO alu_system_components_tbl (system_id, sort_order, role, product_id, unit_id, label, qty_formula, length_formula, width_formula, height_formula, cut_angle, waste_percent, notes)
      VALUES (${systemId}, ${component.sort_order}, ${component.role}, ${component.product_id}, ${component.unit_id}, ${component.label}, ${component.qty_formula},
        ${component.length_formula}, ${component.width_formula}, ${component.height_formula}, ${component.cut_angle}, ${component.waste_percent}, ${component.notes})`
  }
  return systemId
}

export async function deleteAluSystem(id: number) {
  await ensureAluSystemTables()
  // نظام مستخدم في فتحات مشاريع ⇐ يُرفض (يُوقف بدلاً من ذلك)
  const [usage] = await sql`SELECT CASE WHEN to_regclass('alu_openings_tbl') IS NULL THEN 0 ELSE (SELECT COUNT(*) FROM alu_openings_tbl WHERE system_id = ${id}) END::int AS n` as any[]
  if (Number(usage?.n) > 0) throw new AluError(`لا يمكن حذف النظام لأنه مستخدم في ${usage.n} فتحة في المشاريع — يمكنك إيقافه بدلاً من حذفه`)
  const rows = await sql`DELETE FROM alu_systems_tbl WHERE id = ${id} RETURNING id` as any[]
  if (!rows.length) throw new AluError("النظام غير موجود", 404)
}

// ── الحساب ──
export type OpeningInput = { width_mm: number; height_mm: number; sashes?: number; quantity?: number; date?: string }

type ProductInfo = {
  id: number; product_code: string; product_name: string; weight: number; cost_main: number; main_unit_name: string
  alu_kg_per_m: number | null; alu_bar_length_m: number | null; alu_main_kind: string | null
  units: Array<{ unit_id: number; unit_name: string; to_main_qnty: number }>
}

/** بيانات الأصناف للحساب: الوزن، التكلفة بعملة الأساس للوحدة الرئيسية (آخر سعر شراء)، الوحدات */
export async function loadProductInfo(productIds: number[], date: string): Promise<Map<number, ProductInfo>> {
  const ids = [...new Set(productIds.filter((id) => id > 0))]
  const map = new Map<number, ProductInfo>()
  if (!ids.length) return map
  const rows = await sql`
    SELECT p.id, p.product_code, p.product_name, COALESCE(p.weight, 0) AS weight, p.alu_kg_per_m, p.alu_bar_length_m, p.alu_main_kind,
      COALESCE(NULLIF(to_jsonb(p)->>'last_purchase_price', '')::numeric, 0) AS last_price,
      NULLIF(to_jsonb(p)->>'last_purchase_currency_id', '')::int AS last_currency_id,
      COALESCE((SELECT json_agg(json_build_object('unit_id', pu.unit_id, 'unit_name', u.unit_name, 'to_main_qnty', pu.to_main_qnty) ORDER BY pu.id)
        FROM product_units pu LEFT JOIN units u ON u.id = pu.unit_id WHERE pu.product_id = p.id), '[]') AS units
    FROM products p WHERE p.id = ANY(${ids}::int[])` as any[]
  const base = await getBaseCurrencyId()
  const rates = new Map<number, number>()
  for (const row of rows) {
    let rate = 1
    const currency = Number(row.last_currency_id) || null
    if (currency && currency !== base) {
      if (!rates.has(currency)) rates.set(currency, (await getRateByDate(currency, date, base)) ?? 0)
      rate = rates.get(currency) || 0
    }
    const units = (Array.isArray(row.units) ? row.units : []).map((unit: any) => ({ unit_id: Number(unit.unit_id), unit_name: String(unit.unit_name || ""), to_main_qnty: Number(unit.to_main_qnty) || 1 }))
    map.set(Number(row.id), {
      id: Number(row.id), product_code: row.product_code, product_name: row.product_name, weight: Number(row.weight) || 0,
      cost_main: Number(row.last_price) * rate, main_unit_name: units[0]?.unit_name || "",
      alu_kg_per_m: row.alu_kg_per_m != null ? Number(row.alu_kg_per_m) : null, alu_bar_length_m: row.alu_bar_length_m != null ? Number(row.alu_bar_length_m) : null,
      alu_main_kind: row.alu_main_kind, units,
    })
  }
  return map
}

export type OpeningLine = {
  component_id: number | null; role: AluComponentRole; label: string; product_id: number; product_code: string; product_name: string
  pieces: number; piece_length_mm: number | null; piece_width_mm: number | null; piece_height_mm: number | null; cut_angle: string | null
  measure: number; measure_unit: "m" | "m2" | "pcs"; main_qty: number; main_unit_name: string
  waste_percent: number; unit_cost_main: number; cost: number; weight_kg: number; error: string | null; warning: string | null
}

const r = (value: number, digits = 4) => { const f = 10 ** digits; return Math.round(value * f) / f }

/** قائمة المواد والتكلفة لفتحة واحدة (× الكمية) — لا ترمي عند خطأ معادلة سطر؛ يُسجَّل الخطأ على السطر */
export function calcOpening(system: any, components: any[], products: Map<number, ProductInfo>, opening: OpeningInput) {
  const W = Number(opening.width_mm), H = Number(opening.height_mm)
  const S = Math.max(1, Math.trunc(Number(opening.sashes) || Number(system.default_sashes) || 1))
  const quantity = Math.max(1, Math.trunc(Number(opening.quantity) || 1))
  if (!(W > 0) || !(H > 0)) throw new AluError("أدخل عرض وارتفاع الفتحة بالمليمتر")
  const warnings: string[] = []
  const limit = (value: number, min: unknown, max: unknown, label: string) => {
    if (min != null && Number(min) > 0 && value < Number(min)) warnings.push(`${label} ${value} أقل من الحد الأدنى للنظام (${Number(min)})`)
    if (max != null && Number(max) > 0 && value > Number(max)) warnings.push(`${label} ${value} أكبر من الحد الأعلى للنظام (${Number(max)})`)
  }
  limit(W, system.min_width_mm, system.max_width_mm, "العرض")
  limit(H, system.min_height_mm, system.max_height_mm, "الارتفاع")
  const vars = { W, H, S }
  const systemWaste = Number(system.waste_percent) || 0
  const lines: OpeningLine[] = components.map((component) => {
    const role = aluComponentRole(component.role)
    const basis = ALU_COMPONENT_ROLES.find((item) => item.value === role)!.basis
    const product = products.get(Number(component.product_id))
    const line: OpeningLine = {
      component_id: Number(component.id) || null, role, label: component.label || "", product_id: Number(component.product_id),
      product_code: product?.product_code || component.product_code || "", product_name: product?.product_name || component.product_name || "",
      pieces: 0, piece_length_mm: null, piece_width_mm: null, piece_height_mm: null, cut_angle: component.cut_angle || null,
      measure: 0, measure_unit: basis === "length" ? "m" : basis === "area" ? "m2" : "pcs", main_qty: 0, main_unit_name: product?.main_unit_name || "",
      waste_percent: component.waste_percent != null && component.waste_percent !== "" ? Number(component.waste_percent) : systemWaste,
      unit_cost_main: product?.cost_main || 0, cost: 0, weight_kg: 0, error: null, warning: null,
    }
    if (!product) { line.error = "الصنف غير موجود"; return line }
    try {
      const pieces = evalFormula(component.qty_formula, vars, 1)
      if (pieces < 0) throw new FormulaError("العدد سالب")
      line.pieces = r(pieces * quantity, 4)
      // الوحدة التي تمثل «المتر/المتر المربع/القطعة» لهذا المكوّن ⇐ علاقتها بالوحدة الرئيسية
      const basisUnit = product.units.find((unit) => unit.unit_id === Number(component.unit_id))
      let toMain = basisUnit ? basisUnit.to_main_qnty : 1
      if (basis === "length") {
        const length = evalFormula(component.length_formula, vars)
        if (length <= 0) throw new FormulaError("طول القطعة صفر أو سالب")
        line.piece_length_mm = r(length, 1)
        line.measure = r(line.pieces * length / 1000, 4)
        // القطاع المعرّف بوزن المتر: علاقة المتر محسوبة من بطاقة الصنف
        const factors = role === "profile" ? aluminiumUnitFactors(product) : null
        if (factors) toMain = factors.meter
        else if (!basisUnit) line.warning = "لم تُحدد وحدة المتر للمكوّن — اعتُبرت الوحدة الرئيسية متراً"
        if (role === "profile" && product.alu_bar_length_m && length > product.alu_bar_length_m * 1000) line.warning = `طول القطعة أكبر من طول البار (${product.alu_bar_length_m} م)`
      } else if (basis === "area") {
        const width = evalFormula(component.width_formula, vars), height = evalFormula(component.height_formula, vars)
        if (width <= 0 || height <= 0) throw new FormulaError("مقاس اللوح صفر أو سالب")
        line.piece_width_mm = r(width, 1); line.piece_height_mm = r(height, 1)
        line.measure = r(line.pieces * width * height / 1e6, 4)
        if (!basisUnit) line.warning = "لم تُحدد وحدة المتر المربع للمكوّن — اعتُبرت الوحدة الرئيسية متراً مربعاً"
      } else {
        line.measure = line.pieces
      }
      line.main_qty = r(line.measure * toMain, 6)
      const withWaste = line.main_qty * (1 + line.waste_percent / 100)
      line.cost = r(withWaste * line.unit_cost_main, 4)
      line.weight_kg = r(withWaste * product.weight, 3)
      if (!line.unit_cost_main) line.warning = line.warning || "لا يوجد سعر شراء للصنف — التكلفة صفر"
    } catch (error) {
      line.error = error instanceof Error ? error.message : "خطأ في المعادلة"
    }
    return line
  })
  const areaM2 = r(W * H / 1e6 * quantity, 4)
  const perimeterLm = r(2 * (W + H) / 1000 * quantity, 4)
  const materials = r(lines.reduce((sum, line) => sum + line.cost, 0), 4)
  const byRole: Record<string, number> = {}
  for (const line of lines) byRole[line.role] = r((byRole[line.role] || 0) + line.cost, 4)
  const manufacturing = r((Number(system.manufacturing_cost_m2) || 0) * areaM2, 4)
  const labor = r((Number(system.labor_cost_m2) || 0) * areaM2 + (Number(system.labor_cost_unit) || 0) * quantity, 4)
  const installation = r((Number(system.installation_cost_m2) || 0) * areaM2, 4)
  const totalCost = r(materials + manufacturing + labor + installation, 4)
  const margin = Number(system.margin_percent) || 0
  const suggestedPrice = r(totalCost * (1 + margin / 100), 2)
  const weightKg = r(lines.reduce((sum, line) => sum + line.weight_kg, 0), 3)
  return {
    opening: { width_mm: W, height_mm: H, sashes: S, quantity },
    lines, warnings, errors: lines.filter((line) => line.error).length,
    totals: {
      area_m2: areaM2, perimeter_lm: perimeterLm, weight_kg: weightKg, materials, by_role: byRole, manufacturing, labor, installation,
      total_cost: totalCost, margin_percent: margin, suggested_price: suggestedPrice,
      price_per_m2: areaM2 ? r(suggestedPrice / areaM2, 2) : 0, price_per_lm: perimeterLm ? r(suggestedPrice / perimeterLm, 2) : 0,
      price_per_unit: r(suggestedPrice / quantity, 2), price_per_kg: weightKg ? r(suggestedPrice / weightKg, 2) : 0,
    },
  }
}

/** حساب فتحة لنظام محفوظ أو لمسودة (system + components) */
export async function calcSystemOpening(params: { system_id?: unknown; system?: any; opening: OpeningInput }) {
  await ensureAluSystemTables()
  let system = params.system
  let components = Array.isArray(system?.components) ? system.components : null
  if (!system || !components) {
    const saved = await getAluSystem(Number(params.system_id) || 0)
    if (!saved) throw new AluError("النظام غير موجود", 404)
    system = saved; components = saved.components
  }
  const date = params.opening.date && /^\d{4}-\d{2}-\d{2}$/.test(params.opening.date) ? params.opening.date : new Date().toISOString().slice(0, 10)
  const products = await loadProductInfo(components.map((row: any) => Number(row.product_id)), date)
  return calcOpening(system, components, products, params.opening)
}
