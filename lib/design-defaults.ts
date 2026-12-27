// المظهر الافتراضي للنظام — «خيار A: هادئ احترافي» (اعتُمد 2026-12-07 بعد رفض عميل للخط والألوان القديمة)،
// ومنذ 2026-12-27 لون الهوية الواحد أخضر الصبّاح بدل الأزرق (app/brand-colors.css).
// المرجع الوحيد للقيم الافتراضية: globals.css (:root) وإعدادات الثيم (contexts/theme-context.tsx)
// وإعدادات الخطوط (components/settings/font-settings.tsx) وThemeLoader يقرأون من هنا.
//
// القيم القديمة المحفوظة للمستخدمين (في theme_settings / user_settings / localStorage) كانت في الغالب
// "الافتراضي القديم" لا اختياراً واعياً (تُحفظ كاملة عند أي تغيير كزر الوضع الداكن). لذلك تُعامل القيم
// الافتراضية القديمة كأنها غير محددة فيظهر المظهر الجديد للجميع، ويبقى أي اختيار مخصص مختلف كما هو.

export const DESIGN_FONT_FAMILY = "IBM Plex Sans Arabic"
export const DESIGN_FONT_SIZE = 15

export const DESIGN = {
  fontFamily: DESIGN_FONT_FAMILY,
  fontSize: DESIGN_FONT_SIZE,
  primary: "#1d5a2e",
  secondary: "#5b6b7b",
  accent: "#2b6d39",
  background: "#f4f6f8",
  /** «لون خلفية الشاشات» (اعدادات الخطوط) — نفس globals.css --page-background */
  pageBackground: "#f6f8f5",
  text: "#17212b",
  muted: "#f1f4f7",
  mutedText: "#5b6b7b",
  border: "#e1e6eb",
  radius: 8,
  gridHeaderHeight: 40,
  gridHeaderColor: "#f1f4f7",
  gridHeaderText: "#3a4a5a",
  gridHeaderFontFamily: DESIGN_FONT_FAMILY,
  gridRowHeight: 40,
  gridSelectedRowColor: "#e4efe0",
} as const

const LEGACY_FONTS = new Set(["", "cairo", "var(--font-geist-sans)", "geist", "inter", "arial", "tahoma"])
const LEGACY_PRIMARY = new Set(["#059669", "#3182ce", "#10b981", "#1f5f8b"])
const LEGACY_ACCENT = new Set(["#10b981", "#e6fffa", "#059669", "#2a7ab0"])
const LEGACY_BACKGROUND = new Set(["#ffffff", "#fff", "#fafbfc"])
const LEGACY_TEXT = new Set(["#1f2937", "#1a202c", "#2d3748"])
const LEGACY_GRID_HEADER = new Set(["#2c3e50", "#253f50", "#263b4e"])
const LEGACY_SELECTED = new Set(["#6fe27b", "#90f199", "#e3eef7"])
const LEGACY_PAGE_BACKGROUND = new Set(["#dee9f7"])

const norm = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/^["']|["']$/g, "")

/** خط محفوظ: القديم الافتراضي (Cairo/Geist/فارغ) ⇐ خط التصميم الحالي؛ غير ذلك اختيار المستخدم */
export function designFont(value: unknown): string {
  return LEGACY_FONTS.has(norm(value)) ? DESIGN_FONT_FAMILY : String(value)
}

/** حجم خط محفوظ: 14 (الافتراضي القديم) أو قيمة غير صالحة ⇐ 15 */
export function designFontSize(value: unknown): number {
  const n = Number(value)
  return !Number.isFinite(n) || n <= 0 || n === 14 ? DESIGN_FONT_SIZE : n
}

export function designPrimary(value: unknown): string {
  return !value || LEGACY_PRIMARY.has(norm(value)) ? DESIGN.primary : String(value)
}
/** قيمة --primary: لون الهوية يتبع الوضع الفاتح/الداكن (--brand-primary)، ولون المستخدم المخصص كما هو */
export function primaryCss(value: unknown): string {
  const color = designPrimary(value)
  return norm(color) === DESIGN.primary ? "var(--brand-primary)" : color
}
export function designAccent(value: unknown): string {
  return !value || LEGACY_ACCENT.has(norm(value)) ? DESIGN.accent : String(value)
}
export function designBackground(value: unknown): string {
  return !value || LEGACY_BACKGROUND.has(norm(value)) ? DESIGN.background : String(value)
}
export function designText(value: unknown): string {
  return !value || LEGACY_TEXT.has(norm(value)) ? DESIGN.text : String(value)
}
export function designGridHeaderColor(value: unknown): string {
  return !value || LEGACY_GRID_HEADER.has(norm(value)) ? DESIGN.gridHeaderColor : String(value)
}
export function designSelectedRowColor(value: unknown): string {
  return !value || LEGACY_SELECTED.has(norm(value)) ? DESIGN.gridSelectedRowColor : String(value)
}
export function designPageBackground(value: unknown): string {
  const color = norm(value)
  return !/^#[0-9a-f]{6}$/.test(color) || LEGACY_PAGE_BACKGROUND.has(color) ? DESIGN.pageBackground : color
}
/** ارتفاع صف الجدول: 50 (القديم) ⇐ 40 */
export function designRowHeight(value: unknown): number {
  const n = Number(value)
  return !Number.isFinite(n) || n <= 0 || n === 50 ? DESIGN.gridRowHeight : n
}

/** لون نص رأس الجدول حسب خلفيته: الخلفيات الفاتحة (الجديد) نص داكن، والداكنة (اختيار مخصص) نص أبيض */
export function gridHeaderTextFor(background: string): string {
  const hex = String(background || "").replace("#", "")
  if (!/^[0-9a-f]{6}$/i.test(hex)) return DESIGN.gridHeaderText
  const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16)
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? DESIGN.gridHeaderText : "#ffffff"
}
