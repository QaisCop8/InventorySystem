"use client"

import { useEffect } from "react"

/** الأخضر السابق لشاشات الكاشير والمطعم وصفحات الزبائن (app/brand-colors.css) — على <html> ليشمل النوافذ المنبثقة */
export function useClassicGreen(active = true) {
  useEffect(() => {
    if (!active) return
    const root = document.documentElement
    root.setAttribute("data-classic-green", "")
    return () => root.removeAttribute("data-classic-green")
  }, [active])
}
