// «لون الأزرار والشريط» (اعدادات الخطوط والالوان): لون واحد يختاره المستخدم بدل أخضر الهوية.
// تُشتق منه كل درجات emerald/teal (app/brand-colors.css) واللون الأساسي والشريط العلوي، وتُكتب في وسم <style> واحد.
// الكاشير/المطعم/صفحات الزبائن ([data-classic-green]) تبقى بألوانها، ما عدا الشريط العلوي.
import { DESIGN } from "@/lib/design-defaults"

export const BRAND_CSS_STORAGE_KEY = "erp-brand-css"
const STYLE_ID = "user-brand-color"

type Rgb = [number, number, number]
const isHex = (value: unknown) => /^#[0-9a-f]{6}$/i.test(String(value ?? "").trim())
const toRgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb
const toHex = (rgb: Rgb) => `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`
/** share من اللون والباقي أبيض (255) أو أسود (0) */
const mix = (rgb: Rgb, share: number, other: 0 | 255) => toHex(rgb.map((part) => part * share + other * (1 - share)) as Rgb)
const contrastWithWhite = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((part) => { const c = part / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)
}

/** قيمة محفوظة: غير صالحة أو فارغة ⇐ أخضر الهوية */
export function designBrandColor(value: unknown): string {
  return isHex(value) ? String(value).trim().toLowerCase() : DESIGN.primary
}

/** نسخة مقروءة من اللون للنصوص والحدود فوق الخلفية البيضاء (اللون الفاتح يُغمَّق). الشريط والأزرار تأخذ اللون نفسه */
export function readableBrandColor(value: unknown): string {
  let rgb = toRgb(designBrandColor(value))
  while (contrastWithWhite(rgb) < 4.5) rgb = rgb.map((part) => part * 0.96) as Rgb
  return toHex(rgb)
}

/** لون الشريط العلوي (الوضع الفاتح): اللون المختار نفسه */
export const brandBarColor = (value: unknown) => designBrandColor(value) === DESIGN.primary ? "#1b4d29" : designBrandColor(value)

/** لون الكتابة فوق الشريط والأزرار: أبيض على الغامق وداكن على الفاتح */
export const BRAND_DARK_INK = "#07100c"
export const brandInkColor = (value: unknown) => contrastWithWhite(toRgb(designBrandColor(value))) >= 4.5 ? "#ffffff" : BRAND_DARK_INK

export function brandColorCss(value: unknown): string {
  if (designBrandColor(value) === DESIGN.primary) return ""
  const base = toRgb(readableBrandColor(value))
  const steps: [number, string][] = [
    [50, mix(base, 0.06, 255)], [100, mix(base, 0.13, 255)], [200, mix(base, 0.27, 255)], [300, mix(base, 0.45, 255)],
    [400, mix(base, 0.64, 255)], [500, mix(base, 0.8, 255)], [600, mix(base, 0.92, 255)], [700, toHex(base)],
    [800, mix(base, 0.86, 0)], [900, mix(base, 0.68, 0)], [950, mix(base, 0.4, 0)],
  ]
  const scale = steps.map(([step, color]) => `--color-emerald-${step}:${color};--color-teal-${step}:${color};`).join("")
  // !important على المتغيرات التي يكتبها الثيم مضمّنة على <html> (contexts/theme-context.tsx)
  const themed = "--primary:var(--brand-primary)!important;--ring:var(--brand-primary)!important;"
  const chosen = brandBarColor(value), ink = brandInkColor(value), light = ink !== "#ffffff"
  // الأزرار والعناصر المختارة (كل ما عليه كتابة بيضاء فوق لون الهوية) — خارج الكاشير والمطعم والوضع الداكن
  const filled = ":is(.bg-primary,.bg-emerald-600,.bg-emerald-700,.bg-teal-600,.bg-teal-700):is(.text-white,.text-primary-foreground):not(:is(.pos-workspace,.ro-root),:is(.pos-workspace,.ro-root) *)"
  const page = ":root:not([data-classic-green]):not(.dark)"
  const buttons = light ? [
    `${page}{--brand-fill:${chosen};--brand-fill-ink:${ink}}`,
    `${page} ${filled}{background-color:${chosen};color:${ink}}`,
    `${page} ${filled} .text-white{color:inherit}`,
    `${page} :is(button,a)${filled}:hover{filter:brightness(.94)}`,
  ] : []
  return [
    // --brand-bar يبقى غامقاً: تحته كتابة بيضاء في شريط أدوات السندات وشاشة القفل
    `:root:root{--brand-bar:${mix(base, 0.86, 0)}}`,
    `:root:root:not(.dark){--topbar-bg:${chosen};--topbar-ink:${ink};--topbar-raise:${light ? "rgb(0 0 0 / 8%)" : "rgb(255 255 255 / 15%)"};--topbar-line:${light ? "rgb(0 0 0 / 18%)" : "rgb(255 255 255 / 20%)"}}`,
    ...buttons,
    `.dark:root:root{--brand-bar:${mix(base, 0.6, 0)}}`,
    `:root:not([data-classic-green]){${scale}--brand-primary:${toHex(base)};--chart-1:${toHex(base)};--accent:${mix(base, 0.92, 255)}!important;${themed}}`,
    `.dark:root:not([data-classic-green]){--brand-primary:${mix(base, 0.82, 255)};--chart-1:${mix(base, 0.64, 255)};--dk-select:${mix(base, 0.5, 0)}}`,
  ].join("\n")
}

/** يطبّق اللون فوراً ويحفظ نصه ليُطبَّق قبل أول رسم في الفتح التالي (BRAND_BOOT_SCRIPT) */
export function applyBrandColor(value: unknown) {
  if (typeof document === "undefined") return
  const css = brandColorCss(value)
  let style = document.getElementById(STYLE_ID)
  if (!css) style?.remove()
  else {
    if (!style) { style = document.createElement("style"); style.id = STYLE_ID; document.head.appendChild(style) }
    if (style.textContent !== css) style.textContent = css
  }
  try { if (css) localStorage.setItem(BRAND_CSS_STORAGE_KEY, css); else localStorage.removeItem(BRAND_CSS_STORAGE_KEY) } catch { /* التخزين المحلي غير متاح */ }
}

/** يُنفَّذ مع USER_FONT_BOOT_SCRIPT في <head> — بلا وميض الأخضر الافتراضي عند الفتح */
export const BRAND_BOOT_SCRIPT = `
try {
  var bc = localStorage.getItem(${JSON.stringify(BRAND_CSS_STORAGE_KEY)});
  if (bc) { var bs = document.createElement("style"); bs.id = ${JSON.stringify(STYLE_ID)}; bs.textContent = bc; document.head.appendChild(bs); }
} catch (e) {}
`
