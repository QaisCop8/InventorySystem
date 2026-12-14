// مظهر الكاشير لكل مستخدم (2026-12-12): لون رئيسي + خلفية + شكل الحواف + حجم بطاقات الأصناف.
// يُحفظ في user_settings.pos_theme (app/api/settings/pos-theme) ونسخة على الجهاز (localStorage) ليُطبَّق فوراً ودون اتصال.
// الألوان تُطبَّق كمتغيرات --pos-t-* على :root (حتى نوافذ الدفع/الخصم المعروضة خارج .pos-workspace تتبعها)،
// وpos-workspace.css يقرأها مع القيم الأصلية (الأخضر) احتياطاً. وضعا المرتجع/الهدية يبقيان بلونيهما.

export type PosThemeBackground = "gradient" | "plain" | "white"
export type PosThemeCorners = "round" | "square"
export type PosThemeCards = "small" | "medium" | "large"
/** عرض مجموعات الأصناف في شاشة المطعم: عمود جانبي أو شريط أفقي أعلى الأصناف */
export type PosThemeGroups = "vertical" | "horizontal"
export type PosTheme = { accent: string; background: PosThemeBackground; corners: PosThemeCorners; cards: PosThemeCards; groups: PosThemeGroups }

export const DEFAULT_POS_THEME: PosTheme = { accent: "#10a37f", background: "gradient", corners: "round", cards: "medium", groups: "vertical" }

export const POS_THEME_PRESETS: { name: string; accent: string }[] = [
  { name: "زمردي", accent: "#10a37f" },
  { name: "أزرق", accent: "#2563eb" },
  { name: "سماوي", accent: "#0891b2" },
  { name: "نيلي", accent: "#4f46e5" },
  { name: "بنفسجي", accent: "#7c3aed" },
  { name: "وردي", accent: "#db2777" },
  { name: "أحمر", accent: "#dc2626" },
  { name: "برتقالي", accent: "#ea580c" },
  { name: "ذهبي", accent: "#ca8a04" },
  { name: "زيتي", accent: "#4d7c0f" },
  { name: "بني", accent: "#92400e" },
  { name: "رمادي", accent: "#475569" },
]

const HEX = /^#[0-9a-f]{6}$/i
const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => allowed.includes(value as T) ? value as T : fallback

export function sanitizePosTheme(value: unknown): PosTheme {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {}
  return {
    accent: typeof raw.accent === "string" && HEX.test(raw.accent) ? raw.accent.toLowerCase() : DEFAULT_POS_THEME.accent,
    background: pick(raw.background, ["gradient", "plain", "white"] as const, DEFAULT_POS_THEME.background),
    corners: pick(raw.corners, ["round", "square"] as const, DEFAULT_POS_THEME.corners),
    cards: pick(raw.cards, ["small", "medium", "large"] as const, DEFAULT_POS_THEME.cards),
    groups: pick(raw.groups, ["vertical", "horizontal"] as const, DEFAULT_POS_THEME.groups),
  }
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const toHex = (parts: number[]) => "#" + parts.map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0")).join("")
/** يمزج اللون مع الأبيض (amount>0) أو الأسود (amount<0) */
const shade = (hex: string, amount: number) => toHex(rgb(hex).map((c) => amount >= 0 ? c + (255 - c) * amount : c * (1 + amount)))

/** متغيرات CSS للون الرئيسي — المفاتيح بلا «--» */
export function posThemeVars(theme: PosTheme): Record<string, string> {
  const a = theme.accent
  const [r, g, b] = rgb(a)
  return {
    "pos-t-accent": a,
    "pos-t-strong": shade(a, -0.24),
    "pos-t-light": shade(a, 0.22),
    "pos-t-soft": shade(a, 0.84),
    "pos-t-edge": shade(a, 0.82),
    "pos-t-edge-strong": shade(a, 0.7),
    "pos-t-tint": shade(a, 0.95),
    "pos-t-glow": shade(a, 0.78),
    "pos-t-ink": shade(a, -0.75),
    "pos-t-shadow": `rgb(${Math.round(r * 0.6)} ${Math.round(g * 0.6)} ${Math.round(b * 0.6)} / 45%)`,
  }
}

const STORAGE_KEY = "pos_theme"
export function readCachedPosTheme(): PosTheme {
  try { return sanitizePosTheme(JSON.parse(localStorage.getItem(STORAGE_KEY) || "null")) } catch { return DEFAULT_POS_THEME }
}
export function cachePosTheme(theme: PosTheme) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(theme)) } catch { /* التخزين غير متاح */ }
}

/** يطبّق ألوان المظهر على :root (اللون الافتراضي ⇐ تُزال المتغيرات فتعود القيم الأصلية في CSS) */
export function applyPosThemeVars(theme: PosTheme | null) {
  if (typeof document === "undefined") return
  const style = document.documentElement.style
  const vars = posThemeVars(theme || DEFAULT_POS_THEME)
  for (const [key, value] of Object.entries(vars)) {
    if (!theme || theme.accent === DEFAULT_POS_THEME.accent) style.removeProperty(`--${key}`)
    else style.setProperty(`--${key}`, value)
  }
}
