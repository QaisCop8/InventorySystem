"use client"

import { forwardRef, useEffect, useRef } from "react"
import { Dropdown as PrimeDropdown, type DropdownProps, type DropdownChangeEvent } from "primereact/dropdown"
import { Plus } from "lucide-react"
import { tr } from "@/lib/i18n"
import { openLookupAdd, watchReturn, type LookupAddTarget } from "@/lib/lookup-add"

const FOCUSABLE = 'input:not([disabled]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])[data-enter-tab-stop], [tabindex]:not([tabindex="-1"])'

// غلاف شفاف حول Dropdown من PrimeReact — لا يُغيّر أي شكل/سلوك افتراضي (بلا نماذج عرض خاصة، بلا
// div إضافي)، يُضيف فقط:
// 1) إعادة التركيز لحقل القائمة المنسدلة بعد اختيار عنصر بالنقر (النقر يُفقِد التركيز).
// 2) Enter كـTab: القائمة مغلقة ← ينتقل للحقل التالي مباشرة. القائمة مفتوحة ← يختار العنصر المحدد
//    (سلوك PrimeReact) ثم ينتقل للحقل التالي.
// يُستبدَل به `import { Dropdown as PrimeDropdown } from "primereact/dropdown"` في كل الملفات التي
// تستخدم هذا الاسم المستعار، دون أي تغيير آخر بالكود.
// 3) addTarget (اختياري — 2026-12-18): زر «+» بجانب القائمة يفتح شاشة التعريف في تبويب جديد (lib/lookup-add.ts)؛
//    عند العودة للتبويب يُستدعى onAddRefresh لإعادة قراءة الخيارات، وأول خيار جديد لم يكن موجوداً يُختار تلقائياً.
export type FocusDropdownProps = DropdownProps & { addTarget?: LookupAddTarget; onAddRefresh?: () => unknown }

const optionKey = (value: unknown) => (value != null && typeof value === "object" ? JSON.stringify(value) : String(value))

const FocusDropdown = forwardRef<PrimeDropdown, FocusDropdownProps>((props, ref) => {
  const focusInputRef = useRef<HTMLInputElement | null>(null)
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const advanceAfterSelectRef = useRef(false)
  const { onKeyDownCapture, addTarget, onAddRefresh, ...restProps } = props
  // قيم الخيارات لحظة الضغط على «+»؛ أول قيمة جديدة تظهر بعد إعادة القراءة تُختار
  const pendingAddRef = useRef<{ known: Set<string>; stop: () => void } | null>(null)
  const optionValues = () => (props.options || []).map((option: any) =>
    props.optionValue ? option?.[props.optionValue as string] : option?.value !== undefined && props.optionLabel ? option.value : option)

  useEffect(() => {
    const pending = pendingAddRef.current
    if (!pending) return
    const added = optionValues().find((value) => value != null && value !== "" && !pending.known.has(optionKey(value)))
    if (added === undefined) return
    pending.stop(); pendingAddRef.current = null
    props.onChange?.({ value: added, originalEvent: undefined as any, stopPropagation: () => undefined, preventDefault: () => undefined, target: { name: props.name, id: props.id, value: added } } as DropdownChangeEvent)
  }, [props.options]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { pendingAddRef.current?.stop() }, [])

  const startAdd = () => {
    if (!addTarget) return
    pendingAddRef.current?.stop()
    pendingAddRef.current = { known: new Set(optionValues().map(optionKey)), stop: watchReturn(() => onAddRefresh?.()) }
    openLookupAdd(addTarget)
  }

  // الحقل التالي ضمن نفس النموذج/النافذة — بترتيب DOM، متجاوزاً الحقول المخفية والمعطلة وخلايا الشبكات.
  const focusNextField = () => {
    const anchor = focusInputRef.current ?? wrapperRef.current
    if (!anchor) return
    const root = anchor.closest<HTMLElement>('[data-enter-tab-root="true"]')
      ?? anchor.closest<HTMLElement>("form")
      ?? anchor.closest<HTMLElement>('[role="dialog"]')
      ?? document.body
    const focusable = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) =>
      (el === anchor || el.offsetParent !== null) && el.tabIndex !== -1 && !el.closest(".wj-flexgrid") && !el.closest(".p-dropdown-panel"),
    )
    const currentIndex = focusable.indexOf(anchor)
    if (currentIndex === -1) return
    const next = focusable[currentIndex + 1]
    if (!next) return
    next.focus()
    if (next instanceof HTMLInputElement && typeof next.select === "function" && next.type !== "date") next.select()
  }

  const handleChange = (e: DropdownChangeEvent) => {
    props.onChange?.(e)
    if (advanceAfterSelectRef.current) {
      advanceAfterSelectRef.current = false
      setTimeout(focusNextField, 0)
      return
    }
    setTimeout(() => focusInputRef.current?.focus(), 0)
  }

  // يُستدعى onKeyDownCapture الممرَّر من المستدعي أولاً (مثل createDropdownKeyHandler)؛ إذا استهلك
  // الحدث نفسه (preventDefault) فلا نتدخّل.
  const handleKeyDownCapture = (e: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDownCapture?.(e)
    if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.altKey || e.isDefaultPrevented()) return
    const trigger = wrapperRef.current?.querySelector("[aria-expanded]")
    const isOpen = trigger?.getAttribute("aria-expanded") === "true"
    if (!isOpen) {
      e.preventDefault()
      e.stopPropagation()
      focusNextField()
      return
    }
    // مفتوحة: يترك PrimeReact يختار العنصر المحدد ويغلق القائمة، ثم ينتقل للحقل التالي. إن لم يتغير
    // شيء (اختيار نفس القيمة/لا عنصر محدد) فلا يصل onChange — ننتقل بعد إغلاق القائمة على أي حال.
    advanceAfterSelectRef.current = true
    setTimeout(() => {
      if (!advanceAfterSelectRef.current) return
      advanceAfterSelectRef.current = false
      focusNextField()
    }, 60)
  }

  const dropdown = (
    <div ref={wrapperRef} onKeyDownCapture={handleKeyDownCapture} style={{ display: "contents" }}>
      <PrimeDropdown {...restProps} ref={ref} focusInputRef={focusInputRef} onChange={handleChange} />
    </div>
  )
  if (!addTarget) return dropdown
  return (
    <div className="flex w-full min-w-0 items-stretch gap-1 [&_.p-dropdown]:min-w-0 [&_.p-dropdown]:flex-1">
      {dropdown}
      <button type="button" tabIndex={-1} onClick={startAdd} disabled={props.disabled}
        title={tr("إضافة {0} — يفتح في تبويب جديد", tr(addTarget.title))} aria-label={tr("إضافة {0}", tr(addTarget.title))}
        className="grid w-9 shrink-0 place-items-center rounded-md border border-input bg-background text-slate-500 hover:border-primary hover:text-primary disabled:opacity-50">
        <Plus className="h-4 w-4" />
      </button>
    </div>
  )
})
FocusDropdown.displayName = "FocusDropdown"

export default FocusDropdown
