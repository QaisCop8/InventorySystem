// حسابات بروفيل الألمنيوم المشتركة بين الخادم والواجهة (بلا قاعدة بيانات) — lib/aluminium.ts للخادم

export type AluminiumMainKind = "bar" | "kg" | "meter"
export const ALUMINIUM_MAIN_KINDS: { value: AluminiumMainKind; label: string }[] = [
  { value: "bar", label: "بار (قضيب)" },
  { value: "kg", label: "كيلوغرام" },
  { value: "meter", label: "متر" },
]


const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0 }
export const aluminiumMainKind = (value: unknown): AluminiumMainKind => value === "kg" || value === "meter" ? value : "bar"

/** وزن البار الواحد بالكيلو */
export function barWeightKg(kgPerMeter: unknown, barLength: unknown) {
  return Math.round(num(kgPerMeter) * num(barLength) * 10000) / 10000
}

/** وزن الوحدة الرئيسية بالكيلو (0 إن نقصت البيانات) */
export function aluminiumMainUnitWeight(product: { alu_kg_per_m?: unknown; alu_bar_length_m?: unknown; alu_main_kind?: unknown }) {
  const kgm = num(product.alu_kg_per_m), length = num(product.alu_bar_length_m)
  const kind = aluminiumMainKind(product.alu_main_kind)
  if (kind === "kg") return 1
  if (kind === "meter") return kgm
  return kgm && length ? barWeightKg(kgm, length) : 0
}

/** كم وحدة رئيسية في وحدة واحدة من كل نوع (= product_units.to_main_qnty). null إن نقصت البيانات اللازمة */
export function aluminiumUnitFactors(product: { alu_kg_per_m?: unknown; alu_bar_length_m?: unknown; alu_main_kind?: unknown }): Record<AluminiumMainKind, number> | null {
  const kgm = num(product.alu_kg_per_m), length = num(product.alu_bar_length_m)
  if (!kgm || !length) return null
  const perMain: Record<AluminiumMainKind, number> = { bar: kgm * length, kg: 1, meter: kgm } // وزن كل وحدة بالكيلو
  const main = perMain[aluminiumMainKind(product.alu_main_kind)]
  const round = (value: number) => Math.round(value * 1e8) / 1e8
  return { bar: round(perMain.bar / main), kg: round(perMain.kg / main), meter: round(perMain.meter / main) }
}


// نوع مادة الألمنيوم للصنف (فارغ = ليس من مواد الألمنيوم). البروفيل وحده يُحسب وزنه من وزن المتر وطول البار.
export const ALUMINIUM_MATERIAL_TYPES = [
  { value: "profile", label: "قطاع ألمنيوم (بروفيل)" },
  { value: "accessory", label: "إكسسوار (مفصلات/مقابض/أقفال)" },
  { value: "glass", label: "زجاج" },
  { value: "gasket", label: "مطاط / جوانات" },
  { value: "sealant", label: "سيليكون ومواد عزل" },
  { value: "mesh", label: "شبك (منخل)" },
  { value: "consumable", label: "براغي ومواد استهلاكية" },
  { value: "finishing", label: "مواد تصنيع وتشطيب" },
  { value: "packaging", label: "مواد تغليف" },
] as const
export type AluminiumMaterialType = (typeof ALUMINIUM_MATERIAL_TYPES)[number]["value"]
export const aluminiumMaterialType = (value: unknown): AluminiumMaterialType | "" =>
  ALUMINIUM_MATERIAL_TYPES.some((type) => type.value === value) ? value as AluminiumMaterialType : ""

export const GLASS_KINDS = [
  { value: "single", label: "زجاج مفرد" },
  { value: "double", label: "زجاج مزدوج (دبل)" },
  { value: "tempered", label: "زجاج سيكوريت (مقسّى)" },
  { value: "laminated", label: "زجاج مُصفّح (لاميناتد)" },
  { value: "reflective", label: "زجاج عاكس" },
  { value: "lowe", label: "Low-E" },
  { value: "frosted", label: "زجاج مُثلّج (فروستد)" },
] as const
export const glassKind = (value: unknown) => GLASS_KINDS.some((kind) => kind.value === value) ? String(value) : ""
/** وزن الزجاج التقريبي كغم/م² = السماكة (مم) × 2.5 */
export const glassKgPerM2 = (thicknessMm: unknown) => { const n = Number(thicknessMm); return Number.isFinite(n) && n > 0 ? Math.round(n * 2.5 * 1000) / 1000 : 0 }

// ── أنظمة الألمنيوم (المرحلة B) ──
export const ALU_SYSTEM_KINDS = [
  { value: "sliding_window", label: "شباك سحاب (Sliding)" },
  { value: "casement_window", label: "شباك مفصلي (Casement)" },
  { value: "tilt_turn", label: "قلاب ومفصلي (Tilt & Turn)" },
  { value: "fixed_window", label: "شباك ثابت (Fixed)" },
  { value: "sliding_door", label: "باب سحاب" },
  { value: "hinged_door", label: "باب مفصلي" },
  { value: "folding_door", label: "باب طيّ (Folding)" },
  { value: "curtain_wall", label: "واجهة ستائرية (Curtain Wall)" },
  { value: "shopfront", label: "واجهة محل (Shopfront)" },
  { value: "shower", label: "كابينة دش" },
  { value: "kitchen", label: "مطبخ ألمنيوم" },
  { value: "partition", label: "قواطع ألمنيوم" },
  { value: "shutter", label: "أباجور / رولر شتر" },
  { value: "other", label: "أخرى" },
] as const
export const aluSystemKind = (value: unknown) => ALU_SYSTEM_KINDS.some((kind) => kind.value === value) ? String(value) : "other"

/** دور المكوّن في النظام — يحدد طريقة احتساب الكمية: طول (قطاعات/جوانات)، مساحة (زجاج/شبك)، عدد (إكسسوار) */
export const ALU_COMPONENT_ROLES = [
  { value: "profile", label: "قطاع", basis: "length" },
  { value: "gasket", label: "مطاط / جوان", basis: "length" },
  { value: "glass", label: "زجاج", basis: "area" },
  { value: "mesh", label: "شبك", basis: "area" },
  { value: "accessory", label: "إكسسوار", basis: "count" },
  { value: "sealant", label: "سيليكون / عزل", basis: "count" },
  { value: "consumable", label: "مواد استهلاكية", basis: "count" },
] as const
export type AluComponentRole = (typeof ALU_COMPONENT_ROLES)[number]["value"]
export const aluComponentRole = (value: unknown): AluComponentRole => ALU_COMPONENT_ROLES.some((role) => role.value === value) ? value as AluComponentRole : "accessory"

export const ALU_PRICING_BASES = [
  { value: "m2", label: "بالمتر المربع" },
  { value: "lm", label: "بالمتر الطولي" },
  { value: "unit", label: "بالقطعة" },
  { value: "kg", label: "بالوزن (كغم)" },
] as const
export const aluPricingBasis = (value: unknown) => ALU_PRICING_BASES.some((basis) => basis.value === value) ? String(value) : "m2"

/** حالات مشروع الألمنيوم بالترتيب — بعد «معتمد» تحتاج تعديلات الفتحات سبباً (تُسجَّل في سجل التعديلات) */
export const ALU_PROJECT_STATUSES = [
  { value: "lead", label: "عميل محتمل", tone: "slate" },
  { value: "measuring", label: "قيد القياس", tone: "sky" },
  { value: "quoted", label: "تم التسعير", tone: "violet" },
  { value: "approved", label: "معتمد", tone: "emerald" },
  { value: "production", label: "قيد التصنيع", tone: "amber" },
  { value: "installation", label: "قيد التركيب", tone: "orange" },
  { value: "completed", label: "منجز", tone: "teal" },
  { value: "on_hold", label: "متوقف", tone: "zinc" },
  { value: "cancelled", label: "ملغى", tone: "rose" },
] as const
export type AluProjectStatus = (typeof ALU_PROJECT_STATUSES)[number]["value"]
export const aluProjectStatus = (value: unknown): AluProjectStatus => ALU_PROJECT_STATUSES.some((status) => status.value === value) ? value as AluProjectStatus : "lead"
/** حالات تُقفل الفتحات: التعديل مسموح لكن بسبب إجباري */
export const ALU_LOCKED_STATUSES: readonly AluProjectStatus[] = ["approved", "production", "installation", "completed"]
export const ALU_PROJECT_MAX_FILE_BYTES = 10 * 1024 * 1024

/** sessionStorage: عرض سعر يُفتح في شاشة العروض (يُنشأ من شاشة المشاريع) + حدث alu-open-quote إن كانت مفتوحة */
export const ALU_OPEN_QUOTE_KEY = "alu-open-quote-id"
