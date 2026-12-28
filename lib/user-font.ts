// خط المستخدم وحجمه (شاشة "اعدادات الخطوط") — المرجع الوحيد لمتغيرات الخط في الواجهة.
// كانت ثلاثة مصادر تكتب نفس المتغيرات (--font-family-custom/--font-size-custom وخط body): إعدادات الخط، وثيم
// الشركة (contexts/theme-context.tsx)، وThemeLoader — فيفوز آخرها تحميلاً، ولذلك كان الخط "أحياناً" غير صحيح.
// الآن: كل من يغيّر النمط يعيد تطبيق خط المستخدم بعده (reapplyUserFont)، ويُطبَّق المحفوظ قبل أول رسم (USER_FONT_BOOT_SCRIPT).

import { DESIGN, designFont, designFontSize, designGridHeaderColor, designPageBackground, designRowHeight, designSelectedRowColor, gridHeaderTextFor } from "@/lib/design-defaults"
import { applyBrandColor, designBrandColor, BRAND_BOOT_SCRIPT } from "@/lib/brand-color"

export const USER_FONT_STORAGE_KEY = "erp-font-settings"

export type UserFont = {
  fontFamily?: string
  fontSize?: number
  fontWeight?: string | number
  lineHeight?: number
  letterSpacing?: number
  gridHeaderHeight?: number
  gridHeaderColor?: string
  gridHeaderFontFamily?: string
  gridRowHeight?: number
  gridSelectedRowColor?: string
  /** لون خلفية الشاشات (مساحة العمل) — الوضع الفاتح فقط */
  pageBackground?: string
  /** «لون الأزرار والشريط» — lib/brand-color.ts */
  brandColor?: string
}

export function readUserFont(): UserFont | null {
  if (typeof window === "undefined") return null
  try {
    const value = JSON.parse(localStorage.getItem(USER_FONT_STORAGE_KEY) || "null")
    return value && typeof value === "object" ? modernizeUserFont(value) : null
  } catch {
    return null
  }
}

/** القيم الافتراضية القديمة المحفوظة (Cairo 14، رأس جدول كحلي، صف محدد أخضر) ⇐ مظهر التصميم الحالي (lib/design-defaults.ts) */
export function modernizeUserFont(font: UserFont): UserFont {
  return {
    ...font,
    fontFamily: designFont(font.fontFamily),
    fontSize: designFontSize(font.fontSize),
    gridHeaderColor: designGridHeaderColor(font.gridHeaderColor),
    gridHeaderFontFamily: designFont(font.gridHeaderFontFamily),
    gridRowHeight: designRowHeight(font.gridRowHeight),
    gridSelectedRowColor: designSelectedRowColor(font.gridSelectedRowColor),
    pageBackground: designPageBackground(font.pageBackground),
    brandColor: designBrandColor(font.brandColor),
  }
}

export function applyUserFont(font: UserFont) {
  if (typeof document === "undefined") return
  const root = document.documentElement
  const set = (name: string, value: unknown) => { if (value !== undefined && value !== null && value !== "") root.style.setProperty(name, String(value)) }
  set("--font-family-custom", font.fontFamily)
  if (Number(font.fontSize) > 0) set("--font-size-custom", `calc(${Number(font.fontSize)}px * var(--ui-scale, 1))`)
  set("--font-weight-custom", font.fontWeight)
  set("--line-height-custom", font.lineHeight)
  if (font.letterSpacing !== undefined) set("--letter-spacing-custom", `${font.letterSpacing}px`)
  if (Number(font.gridHeaderHeight) > 0) set("--datagrid-header-height", `${Number(font.gridHeaderHeight)}px`)
  set("--datagrid-header-color", font.gridHeaderColor)
  if (font.gridHeaderColor) set("--datagrid-header-text", gridHeaderTextFor(String(font.gridHeaderColor)))
  set("--datagrid-header-font-family", font.gridHeaderFontFamily)
  if (Number(font.gridRowHeight) > 0) set("--datagrid-row-height", `${Number(font.gridRowHeight)}px`)
  // لون الصف المحدد الافتراضي (أخضر فاتح) يتبع «لون الأزرار والشريط» إن غيّره المستخدم، ولونه المخصص يبقى
  const followBrand = designBrandColor(font.brandColor) !== DESIGN.primary && designSelectedRowColor(font.gridSelectedRowColor) === DESIGN.gridSelectedRowColor
  set("--datagrid-selected-row-color", followBrand ? "var(--color-emerald-100)" : font.gridSelectedRowColor)
  set("--page-background-custom", font.pageBackground)
  applyBrandColor(font.brandColor)
  // خط body يتبع المتغيرات (لا قيمة ثابتة من الثيم تتجاوزها)
  if (document.body) {
    document.body.style.fontFamily = `var(--font-family-custom), "${DESIGN.fontFamily}", sans-serif`
    document.body.style.fontSize = "var(--font-size-custom, 14px)"
  }
}

/** بعد أي تطبيق لثيم/نمط يكتب الخط: يعيد خط المستخدم المحفوظ فيبقى هو الفائز دائماً */
export function reapplyUserFont() {
  const font = readUserFont()
  if (font) applyUserFont(font)
}

/** يُضمَّن في <head> (app/layout.tsx): يطبّق الخط المحفوظ قبل أول رسم — بلا وميض الحجم الافتراضي وبلا انتظار الشبكة */
export const USER_FONT_BOOT_SCRIPT = `${BRAND_BOOT_SCRIPT}
try {
  var f = JSON.parse(localStorage.getItem(${JSON.stringify(USER_FONT_STORAGE_KEY)}) || "null");
  if (f) {
    var legacyFont = function (v) { v = String(v || "").trim().toLowerCase().replace(/^["']|["']$/g, ""); return v === "" || v === "cairo" || v === "var(--font-geist-sans)" || v === "geist" || v === "inter" || v === "arial" || v === "tahoma"; };
    if (legacyFont(f.fontFamily)) f.fontFamily = ${JSON.stringify(DESIGN.fontFamily)};
    if (legacyFont(f.gridHeaderFontFamily)) f.gridHeaderFontFamily = ${JSON.stringify(DESIGN.fontFamily)};
    if (!(Number(f.fontSize) > 0) || Number(f.fontSize) === 14) f.fontSize = ${DESIGN.fontSize};
    if (!(Number(f.gridRowHeight) > 0) || Number(f.gridRowHeight) === 50) f.gridRowHeight = ${DESIGN.gridRowHeight};
    var hc = String(f.gridHeaderColor || "").toLowerCase();
    if (!hc || hc === "#2c3e50" || hc === "#253f50" || hc === "#263b4e") f.gridHeaderColor = ${JSON.stringify(DESIGN.gridHeaderColor)};
    var sc = String(f.gridSelectedRowColor || "").toLowerCase();
    if (!sc || sc === "#6fe27b" || sc === "#90f199" || sc === "#e3eef7") f.gridSelectedRowColor = ${JSON.stringify(DESIGN.gridSelectedRowColor)};
    if (String(f.pageBackground || "").toLowerCase() === "#dee9f7") f.pageBackground = ${JSON.stringify(DESIGN.pageBackground)};
    var r = document.documentElement.style;
    if (f.fontFamily) r.setProperty("--font-family-custom", f.fontFamily);
    if (Number(f.fontSize) > 0) r.setProperty("--font-size-custom", "calc(" + Number(f.fontSize) + "px * var(--ui-scale, 1))");
    if (Number(f.gridHeaderHeight) > 0) r.setProperty("--datagrid-header-height", Number(f.gridHeaderHeight) + "px");
    if (f.gridHeaderColor) {
      r.setProperty("--datagrid-header-color", f.gridHeaderColor);
      var hx = String(f.gridHeaderColor).replace("#", "");
      if (/^[0-9a-f]{6}$/i.test(hx)) r.setProperty("--datagrid-header-text", (parseInt(hx.slice(0, 2), 16) * 299 + parseInt(hx.slice(2, 4), 16) * 587 + parseInt(hx.slice(4, 6), 16) * 114) / 1000 > 160 ? ${JSON.stringify(DESIGN.gridHeaderText)} : "#ffffff");
    }
    if (f.gridHeaderFontFamily) r.setProperty("--datagrid-header-font-family", f.gridHeaderFontFamily);
    if (Number(f.gridRowHeight) > 0) r.setProperty("--datagrid-row-height", Number(f.gridRowHeight) + "px");
    if (f.gridSelectedRowColor) r.setProperty("--datagrid-selected-row-color", f.gridSelectedRowColor);
    if (f.pageBackground) r.setProperty("--page-background-custom", f.pageBackground);
  }
} catch (e) {}
`
