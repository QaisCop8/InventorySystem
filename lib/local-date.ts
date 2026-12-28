// تاريخ اليوم/تاريخ مختار بتوقيت الجهاز بصيغة YYYY-MM-DD. toISOString() يحوّل إلى UTC فيُرجع اليوم السابق:
// منتصف الليل المحلي (تاريخ مكتوب في شبكة) صار أمس دائماً، و«اليوم» بين 12 و3 ليلاً كذلك.
export const localIsoDate = (date: Date = new Date()): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

/** بعد عدد من الأشهر من تاريخ YYYY-MM-DD (فارغ/غير صالح ⇐ اليوم)؛ 31/1 + شهر = آخر شباط لا أول آذار. */
export const addMonthsIso = (value: string | null | undefined, months: number): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || "")) || /^(\d{4})-(\d{2})-(\d{2})/.exec(localIsoDate())!
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1 + months, Number(match[3])]
  return localIsoDate(new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate())))
}
