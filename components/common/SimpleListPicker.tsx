"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useRef, useState } from "react"
import { Plus } from "lucide-react"
import { openLookupAdd, watchReturn, type LookupAddTarget } from "@/lib/lookup-add"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md"
        dir={appDir()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="flex gap-2">
          <Input autoFocus placeholder={tr("بحث...")} value={query} onChange={(e) => setQuery(e.target.value)} />
          {addTarget && <button type="button" onClick={startAdd} title={tr("إضافة {0} — يفتح في تبويب جديد", tr(addTarget.title))}
            className="flex shrink-0 items-center gap-1 rounded-md border border-input px-3 text-sm text-slate-600 hover:border-primary hover:text-primary">
            <Plus className="h-4 w-4" />{tr("إضافة")}</button>}
        </div>
        <div className="max-h-80 overflow-y-auto rounded-md border border-slate-200">
          {filtered.length === 0 ? (
            <div className="p-4 text-center text-sm text-slate-400">{tr("لا توجد نتائج")}</div>
          ) : (
            filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                className="block w-full border-b border-slate-100 px-3 py-2 text-start text-sm last:border-b-0 hover:bg-slate-50"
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
      </DialogContent>
    </Dialog>
  )
}
