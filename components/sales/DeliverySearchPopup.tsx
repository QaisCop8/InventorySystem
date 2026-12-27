"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useRef, useState } from "react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SearchDialogHeader, searchInputClassName } from "@/components/common/search-dialog-kit"

interface DeliveryItem {
  id: number
  vch_code: string
  vch_date: string
  customer_name: string
  amount: number
  currency_code?: string
}

interface DeliverySearchPopupProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  deliveryType: number
  onSelect: (delivery: DeliveryItem) => void
}

export default function DeliverySearchPopup({
  open,
  onOpenChange,
  deliveryType,
  onSelect,
}: DeliverySearchPopupProps) {
  const [searchTerm, setSearchTerm] = useState("")
  const [items, setItems] = useState<DeliveryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const title = deliveryType === 18 ? tr("بحث إرسالية مشتريات") : tr("بحث إرسالية مبيعات")
  const searchPlaceholder = deliveryType === 18 ? tr("ابحث عن ارسالية مشتريات...") : tr("ابحث عن ارسالية مبيعات...")

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedId) || null,
    [items, selectedId],
  )

  useEffect(() => {
    if (!open) return
    setError(null)
    setSelectedId(null)
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const query = new URLSearchParams({ type: String(deliveryType) })
      if (searchTerm.trim()) query.set("search", searchTerm.trim())
      setLoading(true)
      fetch(`/api/vouchers/sales?${query.toString()}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(tr("فشل تحميل الإرساليات")))))
        .then((data) => {
          const rawItems = Array.isArray(data) ? data : []
          setItems(
            rawItems.map((item: any) => ({
              id: Number(item.id ?? 0),
              vch_code: String(item.voucher_code ?? item.order_number ?? ""),
              vch_date: String(item.voucher_date ?? "").slice(0, 10),
              customer_name: String(item.customer_name ?? ""),
              amount: Number(item.total_amount ?? 0),
              currency_code: String(item.currency_code ?? ""),
            })),
          )
        })
        .catch((err) => {
          if (err.name === "AbortError") return
          console.error("DeliverySearchPopup fetch error:", err)
          setError((err as Error).message || tr("حدث خطأ أثناء التحميل"))
          setItems([])
        })
        .finally(() => setLoading(false))
    }, 250)

    const focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 50)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      window.clearTimeout(focusTimer)
    }
  }, [open, searchTerm, deliveryType])

  const handleConfirm = () => {
    if (!selectedItem) return
    onSelect(selectedItem)
    onOpenChange(false)
  }

  const handleRowClick = (item: DeliveryItem) => {
    setSelectedId(item.id)
  }

  const handleRowDoubleClick = (item: DeliveryItem) => {
    onSelect(item)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-search-popup="" hideCloseButton dir={appDir()} className="flex h-[min(640px,88%)] w-[calc(100vw-1.5rem)] max-w-4xl flex-col gap-0 overflow-hidden rounded-2xl border border-border bg-card p-0">
          <DialogTitle className="sr-only">{title}</DialogTitle>
          <SearchDialogHeader title={title} count={items.length} subtitle={tr("ابحث برقم الإرسالية أو باسم العميل.")} onClose={() => onOpenChange(false)} />
          <div className="flex shrink-0 gap-2 border-b px-4 py-3">
            <Input
              ref={searchInputRef}
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder={searchPlaceholder}
              className={searchInputClassName}
            />
            <Button variant="outline" className="h-9 shrink-0" onClick={() => setSearchTerm("")}>{tr("مسح")}</Button>
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            {loading ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{tr("جارٍ تحميل البيانات...")}</div>
            ) : error ? (
              <div className="flex h-full items-center justify-center text-sm text-red-600">{error}</div>
            ) : items.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{tr("لا توجد نتائج")}</div>
            ) : (
                <table className="file-table w-full min-w-[560px] text-start text-sm">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>{tr("رقم الإرسالية")}</th>
                      <th>{tr("التاريخ")}</th>
                      <th>{tr("اسم العميل")}</th>
                      <th>{tr("المبلغ")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => {
                      const active = item.id === selectedId
                      return (
                        <tr
                          key={item.id}
                          className={`cursor-pointer ${active ? "bg-primary/12" : ""}`}
                          onClick={() => handleRowClick(item)}
                          onDoubleClick={() => handleRowDoubleClick(item)}
                        >
                          <td>{index + 1}</td>
                          <td className="font-bold text-primary">{item.vch_code}</td>
                          <td>{item.vch_date}</td>
                          <td>{item.customer_name}</td>
                          <td>{item.amount.toFixed(2)} {item.currency_code}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2 border-t bg-card px-4 py-3">
            <Button className="h-9 min-w-24" disabled={!selectedItem} onClick={handleConfirm}>{tr("اختيار")}</Button>
            <Button variant="outline" className="h-9 min-w-24" onClick={() => onOpenChange(false)}>{tr("إغلاق")}</Button>
          </div>
      </DialogContent>
    </Dialog>
  )
}
