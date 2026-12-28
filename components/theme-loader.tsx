"use client"

import { useEffect } from "react"
import { useTheme } from "next-themes"
import { reapplyUserFont } from "@/lib/user-font"
import { designBrandColor } from "@/lib/brand-color"
import { designAccent, designFont, designFontSize, designGridHeaderColor, designPageBackground, designRowHeight, designSelectedRowColor, gridHeaderTextFor, primaryCss } from "@/lib/design-defaults"

interface ThemeLoaderProps {
  userId?: string
}

export function ThemeLoader({ userId }: ThemeLoaderProps) {
  const { setTheme } = useTheme()

  useEffect(() => {
    const loadUserTheme = async () => {
      if (!userId) return
      // الخط المحفوظ فوراً — لا ينتظر الشبكة (وإن فشل الطلب يبقى الخط الصحيح)
      reapplyUserFont()

      try {
        let userData: any = null

        const userResponse = await fetch(`/api/settings/user?user_id=${userId}`)
        if (userResponse.ok) {
          userData = await userResponse.json()
          if (userData.theme_preference) {
            setTheme(userData.theme_preference)
          }
          if (userData.font_family || userData.font_size) {
            const root = document.documentElement
            const gridSettings = userData.datagrid_settings || {}
            // القيم الافتراضية القديمة المحفوظة ⇐ مظهر التصميم الحالي (lib/design-defaults.ts)
            const fontFamily = designFont(userData.font_family)
            const fontSize = designFontSize(userData.font_size)
            const headerColor = designGridHeaderColor(gridSettings.headerColor)
            const headerFont = designFont(gridSettings.headerFontFamily)
            const rowHeight = designRowHeight(gridSettings.rowHeight)
            const selectedColor = designSelectedRowColor(gridSettings.selectedRowColor)
            root.style.setProperty("--font-family-custom", fontFamily)
            root.style.setProperty("--font-size-custom", `calc(${fontSize}px * var(--ui-scale, 1))`)
            root.style.setProperty("--datagrid-header-height", `${gridSettings.headerHeight || 40}px`)
            root.style.setProperty("--datagrid-header-color", headerColor)
            root.style.setProperty("--datagrid-header-text", gridHeaderTextFor(headerColor))
            root.style.setProperty("--datagrid-header-font-family", headerFont)
            root.style.setProperty("--datagrid-row-height", `${rowHeight}px`)
            root.style.setProperty("--datagrid-selected-row-color", selectedColor)
            const saved = JSON.parse(localStorage.getItem("erp-font-settings") || "{}")
            localStorage.setItem("erp-font-settings", JSON.stringify({
              ...saved,
              fontFamily: fontFamily,
              fontSize: fontSize,
              gridHeaderHeight: gridSettings.headerHeight || 40,
              gridHeaderColor: headerColor,
              gridHeaderFontFamily: headerFont,
              gridRowHeight: rowHeight,
              gridSelectedRowColor: selectedColor,
              // reapplyUserFont أدناه يطبّقهما — ليظهر اختيار المستخدم على أي جهاز
              pageBackground: designPageBackground(gridSettings.pageBackground),
              brandColor: designBrandColor(gridSettings.brandColor),
            }))
            window.dispatchEvent(new CustomEvent("datagrid-settings-updated", {
              detail: {
                gridHeaderHeight: gridSettings.headerHeight || 40,
                gridRowHeight: rowHeight,
              },
            }))
          }
        }

        const themeResponse = await fetch("/api/settings/theme")
        if (themeResponse.ok) {
          const themeData = await themeResponse.json()
          if (themeData && themeData.id) {
            // Apply theme settings to CSS variables
            const root = document.documentElement
            root.style.setProperty("--primary", primaryCss(themeData.primary_color))
            root.style.setProperty("--accent", designAccent(themeData.accent_color))
            root.style.setProperty("--radius", `${themeData.border_radius || 8}px`)
            // خط الثيم لم يعد يتجاوز خط المستخدم (--font-sans وحجم body كانا يُكتبان هنا بعد خط المستخدم فيلغيانه)

            // Apply dark mode if enabled
            if (themeData.dark_mode && userData?.theme_preference !== "light") {
              setTheme("dark")
            }
          }
        }
      } catch (error) {
        console.error("[v0] Error loading theme settings:", error)
      } finally {
        // خط المستخدم آخر ما يُطبَّق دائماً
        reapplyUserFont()
      }
    }

    loadUserTheme()
  }, [userId, setTheme])

  return null
}
