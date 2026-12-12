"use client"

import { tr } from "@/lib/i18n"

/**
 * قائمة منسدلة أصلية (select) بنفس شكل حقل «الفرع» في رأس السندات.
 * تقبل نفس خصائص PrimeDropdown الأساسية (value/options/optionLabel/optionValue/onChange({ value }))
 * لتكون بديلاً مباشراً لها؛ أي خصائص خاصة بـ PrimeDropdown (filter/panelClassName/appendTo...) تُتجاهل.
 */
export default function NativeSelect({
  id,
  inputId,
  value,
  options,
  optionLabel = "label",
  optionValue = "value",
  optionDisabled,
  placeholder,
  disabled = false,
  onChange,
  onBlur,
  title,
}: {
  id?: string
  inputId?: string
  value: unknown
  options: any[] | null | undefined
  optionLabel?: string
  optionValue?: string
  optionDisabled?: string
  placeholder?: string
  disabled?: boolean
  onChange?: (event: { value: any; originalEvent?: unknown }) => void
  onBlur?: () => void
  title?: string
  [key: string]: unknown
}) {
  const list = Array.isArray(options) ? options : []
  const valueOf = (option: any) => (option && typeof option === "object" ? option[optionValue] : option)
  const labelOf = (option: any) => (option && typeof option === "object" ? option[optionLabel] : option)
  const selectedIndex = value === null || value === undefined || value === ""
    ? -1
    : list.findIndex((option) => String(valueOf(option)) === String(value))

  return (
    <select
      id={inputId || id}
      value={selectedIndex >= 0 ? String(selectedIndex) : ""}
      title={title}
      disabled={disabled}
      onBlur={onBlur}
      onChange={(event) => {
        const index = Number(event.target.value)
        const next = event.target.value === "" || !Number.isFinite(index) ? null : valueOf(list[index]) ?? null
        onChange?.({ value: next, originalEvent: event })
      }}
      className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm shadow-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100"
    >
      {/* «اختر …» يظهر نصاً فقط حين لا يوجد اختيار — ليس خياراً داخل القائمة */}
      {selectedIndex < 0 && <option value="" disabled hidden>{placeholder || tr("اختر")}</option>}
      {list.map((option, index) => (
        <option key={index} value={String(index)} disabled={Boolean(optionDisabled && option?.[optionDisabled])}>
          {String(labelOf(option) ?? "")}
        </option>
      ))}
    </select>
  )
}
