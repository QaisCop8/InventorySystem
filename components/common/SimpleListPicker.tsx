"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useRef, useState } from "react"
import { Coins, Layers, Package, Plus, Search, Tags } from "lucide-react"
import { openLookupAdd, watchReturn, type LookupAddTarget } from "@/lib/lookup-add"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { SoftPopupHeader, softPopup } from "@/components/ui/soft-popup"

export interface SimpleListPickerItem {
  id: number | string
  label: string
}

interface SimpleListPickerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  items: SimpleListPickerItem[]
  onSelect: (item: SimpleListPickerItem) => void
  /** زر «+»: يفتح شاشة التعريف في تبويب جديد؛ عند العودة onAddRefresh ثم يُختار العنصر الجديد تلقائياً */
  addTarget?: LookupAddTarget
  onAddRefresh?: () => unknown
}

// نافذة اختيار بسيطة (بحث + قائمة) لاختيار عنصر واحد من قائمة تعريفات مرجعية (وحدة/فئة سعر/عملة/
// مستودع/حالة) داخل خلية شبكة DataGridView — بديل موحَّد لِـColumn.editor المباشر (يتطلّب عنصر
// تحكم Wijmo حقيقي، غير عملي لهذه الحالات) مطابق لنمط أزرار البحث المستخدَم في باقي شاشات السندات.
export default function SimpleListPicker({ open, onOpenChange, title, items, onSelect, addTarget, onAddRefresh }: SimpleListPickerProps) {
  const [query, setQuery] = useState("")
  const pendingRef = useRef<{ known: Set<string>; stop: () => void } | null>(null)

  useEffect(() => {
    const pending = pendingRef.current
    if (!pending) return
    const added = items.find((item) => !pending.known.has(String(item.id)))
    if (!added) return
    pending.stop(); pendingRef.current = null
    onSelect(added)
    onOpenChange(false)
  }, [items]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { pendingRef.current?.stop() }, [])
  // أُغلقت النافذة قبل العودة ⇐ لا اختيار تلقائي لاحقاً لصف قديم
  useEffect(() => { if (!open) { pendingRef.current?.stop(); pendingRef.current = null } }, [open])

  const startAdd = () => {
    if (!addTarget) return
    pendingRef.current?.stop()
    pendingRef.current = { known: new Set(items.map((item) => String(item.id))), stop: watchReturn(() => onAddRefresh?.()) }
    openLookupAdd(addTarget)
  }

  useEffect(() => {
    if (open) setQuery("")
  }, [open])

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return items
    return items.filter((item) => item.label.toLowerCase().includes(normalized))
  }, [items, query])

  // أيقونة النافذة من نوع القائمة (وحدة/عملة/فئة سعر) — تصميم النوافذ الصغيرة الموحّد (components/ui/soft-popup.tsx)
  const icon = /وحد/.test(title) ? <Package /> : /عمل/.test(title) ? <Coins /> : /فئ|سعر/.test(title) ? <Tags /> : <Layers />

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-search-popup=""
        hideCloseButton
        data-ui-free=""
        className={`max-w-[440px] ${softPopup.dialog}`}
        dir={appDir()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{tr("ابحث بالاسم ثم اضغط على العنصر لاختياره")}</DialogDescription>
        <SoftPopupHeader icon={icon} title={title} subtitle={tr("ابحث بالاسم ثم اضغط على العنصر لاختياره")} onClose={() => onOpenChange(false)} />
        <div className="flex gap-2">
          <label className={`${softPopup.field} flex-1`}>
            <Search className="h-[18px] w-[18px] shrink-0 text-slate-400" />
            <input autoFocus className={softPopup.input} placeholder={tr("بحث...")} value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && filtered.length === 1) { e.preventDefault(); onSelect(filtered[0]); onOpenChange(false) } }} />
          </label>
          {addTarget && <button type="button" onClick={startAdd} title={tr("إضافة {0} — يفتح في تبويب جديد", tr(addTarget.title))} className={softPopup.softButton}>
            <Plus className="h-4 w-4" />{tr("إضافة")}</button>}
        </div>
        <div className="-mx-1 flex max-h-[min(320px,45dvh)] flex-col gap-1.5 overflow-y-auto px-1">
          {filtered.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-slate-200 p-5 text-center text-sm text-slate-400">{tr("لا توجد نتائج")}</div>
          ) : (
            filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                className={softPopup.item}
                onClick={() => {
                  onSelect(item)
                  onOpenChange(false)
                }}
              >
                {item.label}
              </button>
            ))
          )}
        </div>
        <button type="button" className={`${softPopup.secondary} w-full`} onClick={() => onOpenChange(false)}>{tr("إلغاء")}</button>
      </DialogContent>
    </Dialog>
  )
}
