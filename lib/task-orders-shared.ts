// ثوابت «تتبع أوامر العمل» المشتركة بين الخادم والواجهة (بلا أي استيراد خادمي).

// أسباب الإيقاف في مركز العمل: blocking = عائق حقيقي (يُبلَّغ مشرفو القسم ويظهر بلون العائق)،
// غيره إيقاف عادي. "other" يتطلب كتابة السبب.
export const HOLD_REASONS = [
  { code: "materials", label: "نقص مواد", blocking: true },
  { code: "machine", label: "عطل آلة", blocking: true },
  { code: "customer", label: "بانتظار العميل", blocking: true },
  { code: "upstream", label: "بانتظار قسم آخر", blocking: true },
  { code: "quality", label: "مشكلة جودة", blocking: true },
  { code: "break", label: "استراحة أو نهاية الدوام", blocking: false },
  { code: "priority", label: "انتقال لمهمة أولى", blocking: false },
  { code: "other", label: "سبب آخر", blocking: false },
] as const

export type HoldReasonCode = (typeof HOLD_REASONS)[number]["code"]

export function holdReasonLabel(code: string | null | undefined): string | null {
  if (!code) return null
  return HOLD_REASONS.find((r) => r.code === code)?.label ?? null
}

// ------------------------------------------------------------------
// مصمم سير العمل (المرحلة 2)
// ------------------------------------------------------------------

// التعيين: all = كل أعضاء القسم (أول من يستلم)، specific = مستخدم محدد،
// least_loaded = يُسنَد آلياً لعضو القسم الأقل مهاماً مفتوحة، round_robin = بالتناوب بين أعضاء القسم.
export const ASSIGNMENT_MODES = [
  { value: "all", label: "كل أعضاء القسم (أول من يستلم)" },
  { value: "specific", label: "مستخدم محدد" },
  { value: "least_loaded", label: "آلياً: الأقل مهاماً في القسم" },
  { value: "round_robin", label: "آلياً: بالتناوب بين أعضاء القسم" },
] as const
export type AssignmentMode = (typeof ASSIGNMENT_MODES)[number]["value"]

export const CONDITION_OPS = [
  { value: "eq", label: "يساوي" },
  { value: "neq", label: "لا يساوي" },
  { value: "gt", label: "أكبر من" },
  { value: "lt", label: "أصغر من" },
  { value: "else", label: "وإلا (إن لم يتحقق غيره)" },
] as const
export type ConditionOp = (typeof CONDITION_OPS)[number]["value"]

// مفاتيح سمات الصنف التي تُملأ آلياً من الطلبية (إضافة لخصائص الصنف المختارة بأسمائها)
export const ITEM_GROUP_ATTRIBUTE = "مجموعة الصنف"
export const ITEM_QTY_ATTRIBUTE = "الكمية"

export type TransitionLike = { condition_key?: string | null; condition_value?: string | null; condition_op?: string | null }

export function isConditional(t: TransitionLike) {
  return (t.condition_op || "eq") === "else" || !!t.condition_key
}

function matchOne(t: TransitionLike, attributes: Record<string, any>) {
  const op = (t.condition_op || "eq") as ConditionOp
  if (!t.condition_key) return true
  const raw = attributes?.[t.condition_key]
  const actual = raw === undefined || raw === null ? "" : String(raw).trim()
  const expected = String(t.condition_value ?? "").trim()
  if (op === "eq") return actual === expected
  if (op === "neq") return actual !== expected
  const a = Number(actual)
  const b = Number(expected)
  if (actual === "" || !Number.isFinite(a) || !Number.isFinite(b)) return false
  return op === "gt" ? a > b : a < b
}

// الانتقالات الخارجة من خطوة التي تعمل لصنف بهذه السمات: غير المشروطة دائماً (تفرّع متوازٍ)، المشروطة
// إن تحقق شرطها، و«وإلا» فقط إن لم يتحقق أي انتقال مشروط آخر من نفس الخطوة.
export function matchingTransitions<T extends TransitionLike>(outgoing: T[], attributes: Record<string, any>): T[] {
  const conditional = outgoing.filter((t) => (t.condition_op || "eq") !== "else" && !!t.condition_key)
  const anyConditionalMatched = conditional.some((t) => matchOne(t, attributes))
  return outgoing.filter((t) => {
    const op = t.condition_op || "eq"
    if (op === "else") return !anyConditionalMatched
    return matchOne(t, attributes)
  })
}
