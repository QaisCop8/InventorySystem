"use client"

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react"

// وضع داكن مستقل تماماً عن settings.dark_mode العام (contexts/theme-context.tsx) — ذاك يُبدِّل صنف
// "dark" على document.documentElement فيُغيّر النظام كله، بينما هذا يُبقي الصنف محصوراً بجذر
// القائمة الجانبية (Sidebar) فقط عبر useMenuTheme، فتستجيب أصناف dark: الموجودة أصلاً داخل
// sidebar.tsx دون أي أثر خارج القائمة.
//
// لون القائمة (2026-12-09): يختار المستخدم أي لون خلفية؛ لون الخط يُحسب تلقائياً من سطوع اللون —
// خلفية داكنة ⇐ صنف "dark" (خط فاتح)، خلفية فاتحة ⇐ بدونه (خط داكن). "" = الأبيض الافتراضي.
interface MenuThemeContextType {
  menuDarkMode: boolean
  /** لون خلفية القائمة (#rrggbb) أو "" للافتراضي */
  menuColor: string
  setMenuColor: (color: string) => void
  toggleMenuDarkMode: () => void
  /** اتجاه القائمة لكل مستخدم (2026-12-09): جانبية أو شريط أفقي أعلى الشاشة (سطح المكتب فقط) */
  menuLayout: MenuLayout
  setMenuLayout: (layout: MenuLayout) => void
}

export type MenuLayout = "vertical" | "horizontal"

// القائمة البيضاء هي الافتراضي (طلب المستخدم 2026-12-08)؛ اللون لكل مستخدم (2026-12-09)
const COLOR_KEY = "menu_bg_color"
const LAST_USER_KEY = "menu_bg_color_last_user"
const LAYOUT_KEY = "menu_layout"
const cleanLayout = (value: unknown): MenuLayout => (value === "horizontal" ? "horizontal" : "vertical")
export const MENU_DARK_COLOR = "#102131"

function normalizeHex(value: string): string {
  const v = String(value || "").trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(v)) return v
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`
  return ""
}

/** هل اللون داكن بما يكفي ليحتاج خطاً فاتحاً؟ (تباين WCAG مع الأبيض أعلى منه مع الأسود) */
export function isDarkColor(hex: string): boolean {
  const v = normalizeHex(hex)
  if (!v) return false
  const channel = (i: number) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const L = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  return (1.05 / (L + 0.05)) > ((L + 0.05) / 0.05)
}

const MenuThemeContext = createContext<MenuThemeContextType | undefined>(undefined)

export function useMenuTheme() {
  const context = useContext(MenuThemeContext)
  if (context === undefined) {
    throw new Error("useMenuTheme must be used within a MenuThemeProvider")
  }
  return context
}

export function MenuThemeProvider({ children }: { children: ReactNode }) {
  const [menuColor, setMenuColorState] = useState("")
  const [menuLayout, setMenuLayoutState] = useState<MenuLayout>("vertical")
  const userIdRef = useRef<string>("")
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // اللون محفوظ لكل مستخدم على الخادم (user_settings.menu_color عبر /api/settings/menu-color).
  // نسخة محلية مفتاحها رقم المستخدم تُستعمل فقط لرسم أول لحظة دون وميض أبيض، ثم قيمة الخادم تحسم.
  useEffect(() => {
    if (typeof window === "undefined") return
    const lastUser = window.localStorage.getItem(LAST_USER_KEY) || ""
    if (lastUser) {
      setMenuColorState(normalizeHex(window.localStorage.getItem(`${COLOR_KEY}:${lastUser}`) || ""))
      setMenuLayoutState(cleanLayout(window.localStorage.getItem(`${LAYOUT_KEY}:${lastUser}`)))
    }
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch("/api/settings/menu-color", { cache: "no-store" })
        if (!response.ok || cancelled) return
        const data = await response.json()
        const userId = String(data?.user_id ?? "")
        const color = normalizeHex(data?.color || "")
        userIdRef.current = userId
        const layout = cleanLayout(data?.layout)
        setMenuColorState(color)
        setMenuLayoutState(layout)
        if (userId) {
          window.localStorage.setItem(LAST_USER_KEY, userId)
          window.localStorage.setItem(`${COLOR_KEY}:${userId}`, color)
          window.localStorage.setItem(`${LAYOUT_KEY}:${userId}`, layout)
        }
      } catch (error) {
        console.error("Failed to load menu color", error)
      }
    })()
    return () => { cancelled = true }
  }, [])

  const setMenuColor = (color: string) => {
    const next = normalizeHex(color)
    setMenuColorState(next)
    if (typeof window === "undefined") return
    if (userIdRef.current) window.localStorage.setItem(`${COLOR_KEY}:${userIdRef.current}`, next)
    // منتقي الألوان يُطلق تغييرات متتالية أثناء السحب ⇐ حفظ واحد بعد التوقف
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      void fetch("/api/settings/menu-color", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ color: next }),
      }).catch((error) => console.error("Failed to save menu color", error))
    }, 400)
  }

  const setMenuLayout = (layout: MenuLayout) => {
    const next = cleanLayout(layout)
    setMenuLayoutState(next)
    if (typeof window === "undefined") return
    if (userIdRef.current) window.localStorage.setItem(`${LAYOUT_KEY}:${userIdRef.current}`, next)
    void fetch("/api/settings/menu-color", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ layout: next }),
    }).catch((error) => console.error("Failed to save menu layout", error))
  }

  const menuDarkMode = isDarkColor(menuColor)
  const toggleMenuDarkMode = () => setMenuColor(menuDarkMode ? "" : MENU_DARK_COLOR)

  return (
    <MenuThemeContext.Provider value={{ menuDarkMode, menuColor, setMenuColor, toggleMenuDarkMode, menuLayout, setMenuLayout }}>
      {children}
    </MenuThemeContext.Provider>
  )
}
