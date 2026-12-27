"use client"

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { isEnglish } from "@/lib/i18n"
import { reapplyUserFont } from "@/lib/user-font"
import { DESIGN, designAccent, designBackground, designFont, designFontSize, designPrimary, designText, primaryCss } from "@/lib/design-defaults"
import { useTheme } from "next-themes"
import { useAuth } from "@/components/auth/auth-context"

export interface ThemeSettings {
  id?: number
  organization_id?: number
  user_id?: string
  theme_name: string
  primary_color: string
  secondary_color: string
  accent_color: string
  background_color: string
  text_color: string
  font_family: string
  font_size: number
  font_weight: number
  line_height: number
  letter_spacing: number
  border_radius: number
  sidebar_width: number
  header_height: number
  dark_mode: boolean
  rtl_support: boolean
  card_style: "flat" | "elevated" | "outlined"
  button_style: "rounded" | "square" | "pill"
  toolbar_style: "modern" | "gradient" | "compact" | "classic"
  animation_speed: "slow" | "normal" | "fast"
  compact_mode: boolean
  high_contrast: boolean
  created_at?: string
  updated_at?: string
}

export interface ThemeContextType {
  settings: ThemeSettings
  updateSettings: (newSettings: Partial<ThemeSettings>) => void
  /** overrides: قيم تُحفظ فوراً (updateSettings لا تكون قد طُبِّقت على الحالة بعد عند استدعاء الحفظ مباشرة) */
  saveSettings: (overrides?: Partial<ThemeSettings>) => Promise<void>
  resetToDefaults: () => void
  applyTheme: () => void
  loading: boolean
  previewMode: boolean
  setPreviewMode: (enabled: boolean) => void
}

// الافتراضي = مظهر التصميم «خيار A» (lib/design-defaults.ts)
const defaultSettings: ThemeSettings = {
  theme_name: "default",
  primary_color: DESIGN.primary,
  secondary_color: DESIGN.secondary,
  accent_color: DESIGN.accent,
  background_color: DESIGN.background,
  text_color: DESIGN.text,
  font_family: DESIGN.fontFamily,
  font_size: DESIGN.fontSize,
  font_weight: 400,
  line_height: 1.55,
  letter_spacing: 0.0,
  border_radius: 8,
  sidebar_width: 256,
  header_height: 64,
  dark_mode: false,
  rtl_support: true,
  card_style: "elevated",
  button_style: "rounded",
  toolbar_style: "modern",
  animation_speed: "normal",
  compact_mode: false,
  high_contrast: false,
}

/** القيم الافتراضية القديمة المحفوظة (أخضر/أزرق قديم، Geist/Cairo، 14px، خلفية بيضاء) ⇐ قيم التصميم الحالي؛ الاختيار المخصص يبقى */
function modernizeTheme(settings: ThemeSettings): ThemeSettings {
  return {
    ...settings,
    primary_color: designPrimary(settings.primary_color),
    accent_color: designAccent(settings.accent_color),
    background_color: designBackground(settings.background_color),
    text_color: designText(settings.text_color),
    font_family: designFont(settings.font_family),
    font_size: designFontSize(settings.font_size),
    secondary_color: String(settings.secondary_color || "").toLowerCase() === "#64748b" ? DESIGN.secondary : settings.secondary_color,
    line_height: Number(settings.line_height) === 1.5 ? 1.55 : settings.line_height,
  }
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined)

export function useThemeSettings() {
  const context = useContext(ThemeContext)
  if (context === undefined) {
    throw new Error("useThemeSettings must be used within a ThemeSettingsProvider")
  }
  return context
}

interface ThemeSettingsProviderProps {
  children: ReactNode
}

export function ThemeSettingsProvider({ children }: ThemeSettingsProviderProps) {
  const [settings, setSettings] = useState<ThemeSettings>(defaultSettings)
  // true بعد تحميل إعدادات المستخدم من الخادم — قبلها لا يُحفظ شيء فوق الإعدادات المحفوظة بقيم افتراضية
  const loadedRef = useRef(false)
  const cacheKey = (userId: unknown) => `theme-settings:${String(userId || "")}`
  const [loading, setLoading] = useState(false) // Start with false to prevent blocking
  const [previewMode, setPreviewMode] = useState(false)
  const { setTheme } = useTheme()
  const { user } = useAuth()

  const fetchSettings = async (): Promise<ThemeSettings | null> => {
    try {

      const url = new URL("/api/settings/theme", window.location.origin)
      if (user?.id) {
        url.searchParams.set("user_id", user.id)
      }
      url.searchParams.set("organization_id", "1")

      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 15000)

      const response = await fetch(url.toString(), {
        signal: controller.signal,
        headers: {
          Accept: "application/json",
        },
      })

      clearTimeout(timeoutId)

      if (response.ok) {
        const data = await response.json()

        const loadedSettings: ThemeSettings = modernizeTheme({
          ...defaultSettings,
          ...data,
          theme_name: data.theme_name || defaultSettings.theme_name,
          primary_color: data.primary_color || defaultSettings.primary_color,
          font_family: data.font_family || defaultSettings.font_family,
          toolbar_style: ["modern", "gradient", "compact", "classic"].includes(data.toolbar_style)
            ? data.toolbar_style
            : defaultSettings.toolbar_style,
          rtl_support: data.rtl_support !== undefined ? data.rtl_support : defaultSettings.rtl_support,
        })
        setSettings(loadedSettings)
        loadedRef.current = true
        try { localStorage.setItem(cacheKey(user?.id), JSON.stringify(loadedSettings)) } catch { /* التخزين المحلي غير متاح */ }
        return loadedSettings
      }
      // فشل التحميل: تبقى الإعدادات الحالية (المخزّنة محلياً) بدل الرجوع للافتراضي
      return null
    } catch {
      return null
    }
  }

  const updateSettings = (newSettings: Partial<ThemeSettings>) => {
    setSettings((prev) => ({ ...prev, ...newSettings }))
  }

  const saveSettings = async (overrides: Partial<ThemeSettings> = {}) => {
    try {
      console.log("[v0] Saving theme settings for user:", user?.id)
      console.log("[v0] Settings to save:", settings)

      // لم تُحمَّل إعدادات المستخدم بعد (مثلاً زر الوضع الداكن فور فتح الصفحة): تُحمَّل أولاً حتى لا تُكتب
      // القيم الافتراضية (مثل شكل شريط الأدوات) فوق إعداداته المحفوظة
      const base = loadedRef.current ? settings : (await fetchSettings()) ?? settings
      const settingsToSave = {
        ...base,
        ...overrides,
        user_id: user?.id,
        organization_id: base.organization_id || 1,
      }

      console.log("[v0] Final settings payload:", settingsToSave)

      const method = base.id ? "PUT" : "POST"
      console.log("[v0] Using HTTP method:", method)

      const response = await fetch("/api/settings/theme", {
        method,
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(settingsToSave),
      })

      console.log("[v0] Response status:", response.status)
      console.log("[v0] Response ok:", response.ok)

      if (response.ok) {
        const savedData = await response.json()
        console.log("[v0] Theme settings saved successfully:", savedData)
        loadedRef.current = true
        try { localStorage.setItem(cacheKey(user?.id), JSON.stringify({ ...settingsToSave, id: savedData.id })) } catch { /* التخزين المحلي غير متاح */ }

        setSettings((prev) => ({
          ...prev,
          id: savedData.id,
          organization_id: savedData.organization_id,
          user_id: savedData.user_id,
          updated_at: savedData.updated_at,
        }))

        if (!previewMode) {
          applyTheme()
        }

        return Promise.resolve()
      } else {
        const errorText = await response.text()
        console.error("[v0] API response error:", errorText)
        console.error("[v0] Response status:", response.status)
        throw new Error(`Failed to save settings: ${response.status} - ${errorText}`)
      }
    } catch (error) {
      console.error("[v0] Error saving theme settings:", error)
      if (error instanceof Error) {
        console.error("[v0] Error message:", error.message)
        console.error("[v0] Error stack:", error.stack)
      }
      return Promise.reject(error)
    }
  }

  const resetToDefaults = () => {
    console.log("[v0] Resetting theme to defaults")
    setSettings(defaultSettings)
  }

  const applyTheme = () => {
    const root = document.documentElement

    // Apply color variables
    root.style.setProperty("--primary", primaryCss(settings.primary_color))
    root.style.setProperty("--primary-foreground", "#ffffff")
    root.style.setProperty("--secondary", settings.secondary_color)
    root.style.setProperty("--secondary-foreground", "#ffffff")
    root.style.setProperty("--accent", settings.accent_color)
    root.style.setProperty("--accent-foreground", "#ffffff")
    // الوضع الداكن: ألوان الخلفية/النص/البطاقات/الحدود تأتي من رموز .dark في globals.css — لا تُكتب فوقها
    // ألوان الوضع الفاتح المحفوظة كقيم مضمّنة (inline) وإلا تبقى الخلفيات بيضاء رغم تفعيل الداكن.
    const darkOwned = ["--background", "--foreground", "--muted", "--muted-foreground", "--border", "--input", "--card", "--card-foreground"]
    if (settings.dark_mode) darkOwned.forEach((name) => root.style.removeProperty(name))
    if (!settings.dark_mode) root.style.setProperty("--background", settings.background_color)
    if (!settings.dark_mode) root.style.setProperty("--foreground", settings.text_color)

    // ألوان محايدة هادئة (خيار A): muted رمادي مزرق فاتح ونص ثانوي أخف من النص الأساسي — كانت صبغة من اللون
    // الأساسي ونصاً بنفس لون النص فلا يتميز الثانوي عن الأساسي
    if (!settings.dark_mode) {
      root.style.setProperty("--muted", DESIGN.muted)
      root.style.setProperty("--muted-foreground", DESIGN.mutedText)
      root.style.setProperty("--border", DESIGN.border)
      root.style.setProperty("--input", DESIGN.border)
    }
    root.style.setProperty("--ring", primaryCss(settings.primary_color))

    // Card styling based on card_style (الداكن: بطاقات من رموز .dark)
    if (settings.dark_mode) root.style.setProperty("--card-shadow", "0 4px 6px -1px rgb(0 0 0 / 0.3)")
    else switch (settings.card_style) {
      case "flat":
        root.style.setProperty("--card", settings.background_color)
        root.style.setProperty("--card-foreground", settings.text_color)
        root.style.setProperty("--card-shadow", "none")
        break
      case "elevated":
        root.style.setProperty("--card", settings.dark_mode ? "#1f2937" : "#ffffff")
        root.style.setProperty("--card-foreground", settings.text_color)
        root.style.setProperty("--card-shadow", "0 1px 2px rgb(16 33 49 / 0.06), 0 1px 3px rgb(16 33 49 / 0.04)")
        break
      case "outlined":
        root.style.setProperty("--card", settings.background_color)
        root.style.setProperty("--card-foreground", settings.text_color)
        root.style.setProperty("--card-shadow", "none")
        break
    }

    // Apply typography
    root.style.setProperty("--font-family-custom", settings.font_family)
    root.style.setProperty("--font-size-custom", `calc(${settings.font_size}px * var(--ui-scale, 1))`)
    root.style.setProperty("--font-weight-custom", settings.font_weight.toString())
    root.style.setProperty("--line-height-custom", settings.line_height.toString())
    root.style.setProperty("--letter-spacing-custom", `${settings.letter_spacing}em`)

    // Apply dimensions
    root.style.setProperty("--border-radius-custom", `${settings.border_radius}px`)
    root.style.setProperty("--sidebar-width-custom", `${settings.sidebar_width}px`)
    root.style.setProperty("--header-height-custom", `${settings.header_height}px`)
    root.dataset.toolbarStyle = settings.toolbar_style

    // Apply animation speed
    const animationDuration = {
      slow: "0.5s",
      normal: "0.3s",
      fast: "0.15s",
    }[settings.animation_speed]
    root.style.setProperty("--animation-duration", animationDuration)

    // Apply spacing for compact mode
    const spacing = settings.compact_mode ? "0.75rem" : "1rem"
    root.style.setProperty("--spacing-default", spacing)

    // Apply high contrast adjustments
    if (settings.high_contrast) {
      root.style.setProperty("--contrast-multiplier", "1.2")
    } else {
      root.style.setProperty("--contrast-multiplier", "1")
    }

    // Apply dark mode
    if (settings.dark_mode) {
      setTheme("dark")
      root.classList.add("dark")
    } else {
      setTheme("light")
      root.classList.remove("dark")
    }

    // الاتجاه تحدده لغة الواجهة (lib/i18n.ts): الإنجليزية دائماً LTR، والعربية حسب إعداد rtl_support
    root.setAttribute("dir", isEnglish() ? "ltr" : settings.rtl_support ? "rtl" : "ltr")

    // Apply to body
    document.body.style.fontSize = `${settings.font_size}px`
    document.body.style.fontFamily = settings.font_family
    document.body.style.lineHeight = settings.line_height.toString()
    document.body.style.letterSpacing = `${settings.letter_spacing}em`
    // خط المستخدم (اعدادات الخطوط) يفوز دائماً على خط الثيم — وإلا يفوز آخر ما يُحمَّل فيظهر الخط "أحياناً" خطأ
    reapplyUserFont()
  }

  // Helper function to convert hex to RGB
  const hexToRgb = (hex: string) => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
    return result
      ? {
          r: Number.parseInt(result[1], 16),
          g: Number.parseInt(result[2], 16),
          b: Number.parseInt(result[3], 16),
        }
      : null
  }

  useEffect(() => {
    // Apply default theme immediately
    applyTheme()

    // Then try to fetch user settings in the background (cached copy first so the page doesn't flip styles)
    if (user?.id) {
      try {
        const cached = localStorage.getItem(cacheKey(user.id))
        if (cached) setSettings(modernizeTheme({ ...defaultSettings, ...JSON.parse(cached) }))
      } catch { /* تخزين محلي غير متاح أو تالف */ }
      void fetchSettings()
    }
  }, [user])

  useEffect(() => {
    applyTheme()
  }, [settings])

  const contextValue: ThemeContextType = {
    settings,
    updateSettings,
    saveSettings,
    resetToDefaults,
    applyTheme,
    loading,
    previewMode,
    setPreviewMode,
  }

  return <ThemeContext.Provider value={contextValue}>{children}</ThemeContext.Provider>
}
