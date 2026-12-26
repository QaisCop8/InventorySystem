"use client"

import type { ReactNode } from "react"
import { X } from "lucide-react"
import { tr } from "@/lib/i18n"

// تصميم النوافذ الصغيرة الموحّد (2026-12-26، مثل نافذة «طلب عضوية جديد»): بطاقة بيضاء بزوايا كبيرة، زر إغلاق دائري،
// أيقونة ملوّنة في الوسط، عنوان ووصف في الوسط، حقول رمادية ناعمة، زر رئيسي كبير وزر ثانوي رمادي.
// المستخدمون: SimpleListPicker، ProductNumbers (الباركود/الأرقام)، UnitsSearchPopup.

export const softPopup = {
  /** إطار البطاقة (للنوافذ المرسومة يدوياً؛ مع DialogContent استعمل softPopup.dialog) */
  card: "relative flex w-full flex-col gap-4 overflow-hidden rounded-[28px] bg-white px-6 pb-6 pt-7 text-slate-900 shadow-[0_24px_60px_rgba(15,23,42,.25)]",
  dialog: "gap-4 rounded-[28px] border-0 bg-white px-6 pb-6 pt-7 text-slate-900 shadow-[0_24px_60px_rgba(15,23,42,.25)]",
  overlay: "fixed inset-0 flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4",
  field: "flex h-12 items-center gap-2 rounded-2xl border-2 border-transparent bg-[#f1f4f7] px-3.5 transition focus-within:border-emerald-600 focus-within:bg-white",
  input: "h-full w-0 min-w-0 flex-1 border-0 bg-transparent text-[15px] text-slate-900 shadow-none outline-none placeholder:text-slate-400 focus-visible:ring-0",
  softButton: "inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-emerald-50 px-4 text-sm font-bold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50",
  primary: "inline-flex h-[52px] flex-1 items-center justify-center gap-2 rounded-[18px] bg-emerald-700 px-6 text-base font-bold text-white shadow-[0_8px_18px_rgba(4,120,87,.28)] transition hover:bg-emerald-800 disabled:opacity-50",
  secondary: "inline-flex h-[52px] shrink-0 items-center justify-center rounded-[18px] bg-[#f1f4f7] px-6 text-base font-bold text-slate-700 transition hover:bg-slate-200",
  item: "flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border-2 border-transparent bg-[#f8fafc] px-4 py-2.5 text-start text-[15px] font-semibold text-slate-700 transition hover:border-emerald-200 hover:bg-emerald-50/60",
  itemSelected: "flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border-2 border-emerald-500 bg-emerald-50 px-4 py-2.5 text-start text-[15px] font-bold text-emerald-900",
}

export function SoftPopupHeader({ icon, title, subtitle, onClose }: { icon: ReactNode; title: ReactNode; subtitle?: ReactNode; onClose?: () => void }) {
  return (
    <>
      {onClose && (
        <button type="button" aria-label={tr("إغلاق")} onClick={onClose}
          className="absolute end-4 top-4 grid h-9 w-9 place-items-center rounded-full bg-[#f1f4f7] text-slate-500 transition hover:bg-slate-200 hover:text-slate-700">
          <X className="h-4 w-4" />
        </button>
      )}
      <div className="flex flex-col items-center gap-2 px-8 text-center">
        <div className="mb-1 grid h-16 w-16 place-items-center rounded-[20px] bg-gradient-to-br from-emerald-400 to-emerald-700 text-white shadow-[0_10px_22px_rgba(4,120,87,.28)] [&_svg]:h-8 [&_svg]:w-8">{icon}</div>
        <h2 className="text-[22px] font-bold leading-tight">{title}</h2>
        {subtitle && <p className="text-sm leading-6 text-slate-500">{subtitle}</p>}
      </div>
    </>
  )
}
