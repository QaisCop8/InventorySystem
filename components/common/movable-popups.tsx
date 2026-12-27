"use client"

import { useEffect } from "react"

// تحريك نوافذ البحث: السحب من رأس النافذة (الشريط العلوي، لا أزراره وحقوله). أي نافذة بحث جديدة تكفيها السمة
// data-search-popup على DialogContent، أو على خلفية fixed inset-0 إن كانت النافذة مرسومة يدوياً. تعود للوسط عند كل فتح.
const HANDLE_HEIGHT = 72
const INTERACTIVE = "button, a, input, select, textarea, label, table, [role=button], [role=option], [role=combobox], [role=grid], [contenteditable=true], .wj-control"

/** النافذة إن كان المؤشر على رأسها، وإلا null */
function panelAt(target: EventTarget | null, clientY: number): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const marked = target.closest<HTMLElement>("[data-search-popup]")
  if (!marked) return null
  let panel: HTMLElement | null = marked
  if (marked.classList.contains("inset-0")) {
    panel = target as HTMLElement
    while (panel && panel.parentElement !== marked) panel = panel.parentElement
  }
  // نافذة أخرى مفتوحة من داخلها (تأكيد، قائمة) لا تحرّكها
  if (!panel || panel === target.closest(".universal-dialog-inline") || !panel.contains(target)) return null
  const nested = target.closest<HTMLElement>("[role=dialog]")
  if (nested && nested !== panel && nested !== marked && panel.contains(nested)) return null
  const control = target.closest(INTERACTIVE)
  if (control && panel.contains(control)) return null
  return clientY - panel.getBoundingClientRect().top <= HANDLE_HEIGHT ? panel : null
}

export function MovablePopups() {
  useEffect(() => {
    let stop: (() => void) | null = null
    let hovered: HTMLElement | null = null

    const onHover = (event: PointerEvent) => {
      if (stop || event.pointerType === "touch") return
      const next = window.innerWidth >= 640 && panelAt(event.target, event.clientY) ? (event.target as HTMLElement) : null
      if (next === hovered) return
      if (hovered) hovered.style.cursor = ""
      hovered = next
      if (hovered) hovered.style.cursor = "move"
    }

    const onDown = (event: PointerEvent) => {
      // الجوال: النوافذ بعرض الشاشة ولا مجال لتحريكها
      if (stop || event.button !== 0 || !event.isPrimary || window.innerWidth < 640) return
      const panel = panelAt(event.target, event.clientY)
      if (!panel) return
      const rect = panel.getBoundingClientRect()
      const computed = getComputedStyle(panel)
      const free = computed.position === "absolute" || computed.position === "fixed"
      // left/top لا transform: التحويل يجعل النافذة مرجعاً لكل عنصر fixed بداخلها فتنزاح قوائمه ونوافذه
      const baseLeft = parseFloat(computed.left) || 0, baseTop = parseFloat(computed.top) || 0
      const area = computed.position === "absolute" && panel.offsetParent ? panel.offsetParent.getBoundingClientRect() : new DOMRect(0, 0, window.innerWidth, window.innerHeight)
      const startX = event.clientX, startY = event.clientY
      let moving = false

      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== event.pointerId) return
        let dx = move.clientX - startX, dy = move.clientY - startY
        if (!moving) {
          if (Math.abs(dx) + Math.abs(dy) < 5) return
          moving = true
          document.body.style.userSelect = "none"
          if (!free) panel.style.position = "relative"
          panel.style.right = "auto"
          panel.style.bottom = "auto"
        }
        move.preventDefault()
        // يبقى جزء من الرأس ظاهراً دائماً حتى يمكن إرجاعها
        dx = Math.min(Math.max(dx, area.left + 120 - rect.right), area.right - 120 - rect.left)
        dy = Math.min(Math.max(dy, area.top - rect.top), area.bottom - 56 - rect.top)
        panel.style.left = `${baseLeft + dx}px`
        panel.style.top = `${baseTop + dy}px`
      }
      const onEnd = (end?: Event) => {
        if (end instanceof PointerEvent && end.pointerId !== event.pointerId) return
        window.removeEventListener("pointermove", onMove)
        window.removeEventListener("pointerup", onEnd)
        window.removeEventListener("pointercancel", onEnd)
        stop = null
        if (!moving) return
        document.body.style.userSelect = ""
        // النقرة التي تلي الإفلات قد تقع على الخلفية فتغلق النافذة
        const swallow = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault() }
        window.addEventListener("click", swallow, { capture: true, once: true })
        window.setTimeout(() => window.removeEventListener("click", swallow, true), 0)
      }
      window.addEventListener("pointermove", onMove)
      window.addEventListener("pointerup", onEnd)
      window.addEventListener("pointercancel", onEnd)
      stop = onEnd
    }

    document.addEventListener("pointerover", onHover, true)
    document.addEventListener("pointerdown", onDown, true)
    return () => {
      document.removeEventListener("pointerover", onHover, true)
      document.removeEventListener("pointerdown", onDown, true)
      stop?.()
    }
  }, [])
  return null
}
