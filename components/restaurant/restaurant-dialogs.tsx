"use client"

import { tr, appDir } from "@/lib/i18n"
import { roundedPercentDiscount } from "@/lib/discount-rounding"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { ArrowLeft, ArrowRight, Check, Loader2, MapPin, Minus, Phone, Plus, ShoppingBag, Trash2, User, Users, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export type FloorLocation = { id: number; code: string; name: string; color: string | null; configured: boolean; settings_at?: string | null; takeaway_only?: boolean; takeaway_skip_customer_info?: boolean; takeaway_direct_pay?: boolean }
export type FloorTable = {
  id: number; name: string; seats: number; shape: string; location_id: number
  order_id: number | null; order_no: string | null; guests: number | null; opened_at: string | null; revision: number | null
  is_primary: boolean | null; opened_by_name: string | null; remaining: number; items_count: number; paid_amount: number; merged_with: string | null
  waiter_id?: string | null; waiter_name?: string | null; bill_requested_at?: string | null; kitchen_status?: string | null; kitchen_changed_at?: string | null; kitchen_reason?: string | null
}
export type OrderItem = {
  id: number; product_id: number; product_code: string; product_name: string; unit_id: number | null; unit_name: string | null
  price: number; quantity: number; paid_quantity: number; remaining_quantity: number; discount: number; note: string | null; created_at: string
  addons?: Addon[]
  // سطر خدمة الطاولات المضاف تلقائياً عند فتح الطاولة (حذفه بصلاحية "حذف خدمة الطاولة")
  is_table_service?: boolean
}
export type Addon = { group: string; value: string }
/** prices: فرق سعر كل قيمة عن سعر الصنف («المتغيرات والخصائص» — lib/attribute-prices.ts) */
export type AddonGroup = { name: string; values: string[]; prices?: Record<string, number> }
/** اضافات المطعم (تبويب «اضافات المطعم» في تعريف الصنف): تُختار «مع/بدون» بمعالج، وتُحفظ على السطر كـ addons بهذه المجموعة */
/** اضافة مطعم: «مع / بدون» بسعرها، أو «اختيار واحد من متعدد» من خياراتها (لكل خيار سعره) */
export type RestaurantExtra = { name: string; price: number; mode?: "toggle" | "multi"; options?: { name: string; price: number }[] }
export const EXTRAS_GROUP = "اضافات المطعم"
export const isExtraAddon = (addon: Addon) => addon.group === EXTRAS_GROUP
export const addonsText = (addons?: Addon[] | null) => (addons || []).map((addon) => addon.value).join("، ")
/** خصائص الصنف فقط (بلا «مع ...» من اضافات المطعم — تلك تُطبع أسطراً تحت الصنف في قسيمة المطبخ) */
export const attributesText = (addons?: Addon[] | null) => addonsText((addons || []).filter((addon) => !isExtraAddon(addon)))
export const extrasLines = (addons?: Addon[] | null) => (addons || []).filter(isExtraAddon).map((addon) => addon.value)

export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
export const round4 = (value: number) => Math.round(value * 10000) / 10000
export const money = (value: number) => round2(value).toFixed(2)
export const qtyText = (value: number) => (Number.isInteger(value) ? String(value) : String(round4(value)))

function Stepper({ value, max, step = 1, onChange }: { value: number; max?: number; step?: number; onChange: (value: number) => void }) {
  const clamp = (next: number) => Math.max(0, max === undefined ? next : Math.min(max, next))
  return (
    <div className="flex items-center gap-1">
      <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={() => onChange(round4(clamp(value - step)))}><Minus className="h-4 w-4" /></Button>
      <Input type="number" inputMode="decimal" className="h-8 w-16 text-center" value={qtyText(value)} min={0} max={max}
        onChange={(event) => onChange(round4(clamp(Number(event.target.value) || 0)))} onFocus={(event) => event.currentTarget.select()} />
      <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={() => onChange(round4(clamp(value + step)))}><Plus className="h-4 w-4" /></Button>
    </div>
  )
}

/** اختيار طاولة/طاولات من لوحة الفرع، مجمّعة حسب الموقع */
export function TablePickerDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string
  tables: FloorTable[]; locations: FloorLocation[]; allow: (table: FloorTable) => boolean; multiple?: boolean
  busy?: boolean; confirmLabel?: string; onConfirm: (ids: number[]) => void; children?: ReactNode
}) {
  const { open, onOpenChange, title, description, tables, locations, allow, multiple, busy, confirmLabel, onConfirm, children } = props
  const [selected, setSelected] = useState<number[]>([])
  useEffect(() => { if (open) setSelected([]) }, [open])
  const groups = useMemo(() => locations.map((location) => ({ location, tables: tables.filter((table) => table.location_id === location.id && allow(table)) })).filter((group) => group.tables.length), [locations, tables, allow])
  const toggle = (id: number) => setSelected((current) => multiple ? (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]) : [id])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={appDir()} className="flex max-h-[calc(100%-1.5rem)] w-[calc(100vw-1rem)] max-w-2xl flex-col">
        <DialogHeader><DialogTitle>{title}</DialogTitle>{description && <DialogDescription>{description}</DialogDescription>}</DialogHeader>
        {children}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          {groups.map(({ location, tables: list }) => (
            <div key={location.id}>
              <div className="mb-2 text-sm font-bold text-muted-foreground">{location.name}</div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
                {list.map((table) => {
                  const active = selected.includes(table.id)
                  return (
                    <button key={table.id} type="button" onClick={() => toggle(table.id)}
                      className={`rounded-lg border-2 p-2 text-center text-sm transition ${active ? "border-teal-600 bg-teal-50 ring-2 ring-teal-200" : table.order_id ? "border-amber-300 bg-amber-50" : "border-emerald-200 bg-emerald-50/60"}`}>
                      <div className="font-bold">{table.name}</div>
                      <div className="text-xs text-muted-foreground">{table.order_id ? `${money(table.remaining)}` : tr("فارغة")}</div>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          {!groups.length && <div className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">{tr("لا توجد طاولات متاحة")}</div>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("إلغاء")}</Button>
          <Button disabled={!selected.length || busy} onClick={() => onConfirm(selected)}>{busy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}{confirmLabel || tr("تأكيد")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export type EditableLine = { name: string; quantity: number; minQuantity: number; discount: number; note: string; units?: { unitId: number | null; unitName: string; price: number }[]; unitId?: number | null }

/** تعديل سطر (كمية/خصم/ملاحظة للمطبخ، والوحدة للأصناف غير المرسلة) */
export function ItemEditDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void; line: EditableLine | null; canDiscount: boolean; canDelete: boolean; canReduce: boolean
  busy?: boolean; onSave: (value: { quantity: number; discount: number; note: string; unitId?: number | null }) => void; onDelete: () => void
}) {
  const { open, onOpenChange, line, canDiscount, canDelete, canReduce, busy, onSave, onDelete } = props
  const [quantity, setQuantity] = useState(1)
  const [discount, setDiscount] = useState(0)
  const [note, setNote] = useState("")
  const [unitId, setUnitId] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    if (!open || !line) return
    setQuantity(line.quantity); setDiscount(line.discount); setNote(line.note); setUnitId(line.unitId)
  }, [open, line])
  if (!line) return null
  const minimum = canReduce ? Math.max(line.minQuantity, 0) : line.quantity
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-sm">
        <DialogHeader><DialogTitle>{line.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2"><Label>{tr("الكمية")}</Label><Stepper value={quantity} onChange={(value) => setQuantity(Math.max(minimum, value))} /></div>
          {line.minQuantity > 0 && <p className="text-xs text-amber-700">{tr("مدفوع منه ")}{qtyText(line.minQuantity)}{tr(" — لا تقل الكمية عن ذلك")}</p>}
          {line.units && line.units.length > 1 && (
            <div className="space-y-1">
              <Label>{tr("الوحدة")}</Label>
              <Select value={String(unitId ?? "")} onValueChange={(value) => setUnitId(Number(value) || null)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{line.units.map((unit) => <SelectItem key={String(unit.unitId)} value={String(unit.unitId ?? "")}>{unit.unitName} — {money(unit.price)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {canDiscount && <div className="flex items-center justify-between gap-2"><Label>{tr("خصم %")}</Label><Input type="number" min={0} max={100} className="w-24" value={discount} onChange={(e) => setDiscount(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} /></div>}
          <div className="space-y-1"><Label>{tr("ملاحظة للمطبخ")}</Label><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        </div>
        <DialogFooter className="flex-row flex-wrap gap-2 sm:justify-between">
          {canDelete ? <Button variant="outline" className="text-red-600" disabled={busy} onClick={onDelete}><Trash2 className="me-1 h-4 w-4" />{tr("حذف")}</Button> : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("إلغاء")}</Button>
            <Button disabled={busy || !(quantity > 0)} onClick={() => onSave({ quantity, discount, note, unitId })}>{busy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}<Check className="me-1 h-4 w-4" />{tr("حفظ")}</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** كميات لكل سطر غير مدفوع — للفصل (نقل لطاولة أخرى) وللدفع الجزئي */
export function LineQuantities({ items, values, onChange }: { items: OrderItem[]; values: Record<number, number>; onChange: (values: Record<number, number>) => void }) {
  const open = items.filter((item) => item.remaining_quantity > 0)
  return (
    <div className="max-h-[45vh] space-y-2 overflow-y-auto">
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => onChange(Object.fromEntries(open.map((item) => [item.id, item.remaining_quantity])))}>{tr("تحديد الكل")}</Button>
        <Button size="sm" variant="ghost" onClick={() => onChange({})}>{tr("إلغاء التحديد")}</Button>
      </div>
      {open.map((item) => (
        <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2">
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{item.product_name}</div>
            <div className="text-xs text-muted-foreground">{tr("المتاح ")}{qtyText(item.remaining_quantity)} × {money(item.price * (1 - item.discount / 100))}</div>
          </div>
          <Stepper value={values[item.id] || 0} max={item.remaining_quantity} onChange={(value) => onChange({ ...values, [item.id]: value })} />
        </div>
      ))}
    </div>
  )
}

export type PayScope = { mode: "all" | "items" | "equal"; quantities: Record<number, number>; people: number; share: number }

/** اختيار ما سيُدفع: كامل المتبقي، أصناف/كميات محددة، أو حصة متساوية (عدد الأشخاص) */
export function PayScopeDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void; items: OrderItem[]; guests: number
  amountFor: (lines: { item: OrderItem; quantity: number }[]) => number; onContinue: (lines: { item: OrderItem; quantity: number }[], partial: boolean) => void
  currencyCode: string; busy?: boolean
}) {
  const { open, onOpenChange, items, guests, amountFor, onContinue, currencyCode, busy } = props
  const [scope, setScope] = useState<PayScope>({ mode: "all", quantities: {}, people: 2, share: 1 })
  useEffect(() => { if (open) setScope({ mode: "all", quantities: {}, people: Math.max(2, guests || 2), share: 1 }) }, [open, guests])
  const remainingItems = items.filter((item) => item.remaining_quantity > 0)
  const lines = useMemo(() => {
    if (scope.mode === "all") return remainingItems.map((item) => ({ item, quantity: item.remaining_quantity }))
    if (scope.mode === "items") return remainingItems.map((item) => ({ item, quantity: scope.quantities[item.id] || 0 })).filter((line) => line.quantity > 0)
    const people = Math.max(1, Math.trunc(scope.people)), share = Math.min(people, Math.max(1, Math.trunc(scope.share)))
    if (share >= people) return remainingItems.map((item) => ({ item, quantity: item.remaining_quantity }))
    return remainingItems.map((item) => ({ item, quantity: round4(item.remaining_quantity * share / people) })).filter((line) => line.quantity > 0)
  }, [scope, remainingItems])
  const amount = amountFor(lines)
  const total = amountFor(remainingItems.map((item) => ({ item, quantity: item.remaining_quantity })))
  const partial = lines.some((line) => line.quantity < line.item.remaining_quantity - 0.00001) || lines.length < remainingItems.length
  const tabs: { key: PayScope["mode"]; label: string }[] = [{ key: "all", label: tr("كامل الحساب") }, { key: "items", label: tr("أصناف محددة") }, { key: "equal", label: tr("تقسيم بالتساوي") }]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={appDir()} className="flex max-h-[calc(100%-1.5rem)] w-[calc(100vw-1rem)] max-w-lg flex-col">
        <DialogHeader><DialogTitle>{tr("دفع حساب الطاولة")}</DialogTitle><DialogDescription>{tr("المتبقي على الطاولة ")}{money(total)} {currencyCode}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
          {tabs.map((tab) => (
            <button key={tab.key} type="button" onClick={() => setScope({ ...scope, mode: tab.key })}
              className={`rounded-md px-2 py-2 text-xs font-bold sm:text-sm ${scope.mode === tab.key ? "bg-background shadow" : "text-muted-foreground"}`}>{tab.label}</button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {scope.mode === "all" && <p className="rounded-lg bg-emerald-50 p-4 text-center text-sm">{tr("سيتم دفع كامل المتبقي وإغلاق الطاولة.")}</p>}
          {scope.mode === "items" && <LineQuantities items={items} values={scope.quantities} onChange={(quantities) => setScope({ ...scope, quantities })} />}
          {scope.mode === "equal" && (
            <div className="grid grid-cols-2 gap-3 rounded-lg border p-3">
              <div className="space-y-1"><Label className="flex items-center gap-1"><Users className="h-4 w-4" />{tr("عدد الأشخاص")}</Label><Input type="number" min={1} value={scope.people} onChange={(e) => setScope({ ...scope, people: Math.max(1, Math.trunc(Number(e.target.value) || 1)) })} /></div>
              <div className="space-y-1"><Label>{tr("يدفع الآن عن")}</Label><Input type="number" min={1} max={scope.people} value={scope.share} onChange={(e) => setScope({ ...scope, share: Math.max(1, Math.min(scope.people, Math.trunc(Number(e.target.value) || 1))) })} /></div>
              <p className="col-span-2 text-xs text-muted-foreground">{tr("حصة كل شخص ≈ ")}{money(total / Math.max(1, scope.people))} {currencyCode}{tr(". بعد كل دفعة يُحسب الباقي على من تبقى.")}</p>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between rounded-lg bg-slate-900 px-4 py-3 text-white"><span>{tr("المبلغ المطلوب الآن")}</span><strong className="text-lg">{money(amount)} {currencyCode}</strong></div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("إلغاء")}</Button>
          <Button disabled={!lines.length || !(amount > 0) || busy} onClick={() => onContinue(lines, partial)}>{tr("متابعة للدفع")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** إضافات السطر: مجموعات "المتغيرات والخصائص" من تعريف الصنف، اختيار متعدد لكل مجموعة + ملاحظة للمطبخ */
/**
 * معالج اضافات المطعم (كشاشات الطلب الذاتي): شريحة لكل إضافة — «مع X» أو «بدون X» — ثم مراجعة.
 * الاختيار ينتقل للشريحة التالية تلقائياً؛ السعر الإضافي يظهر على «مع» ويُجمع في سطر «اضافات».
 */
/** اختيار من «اضافات المطعم»: النص الذي يُطبع تحت الصنف (مع بندورة / صوص: كاتشب) وسعره */
export type ExtraChoice = { label: string; price: number }

type ExtrasDialogProps = {
  open: boolean; title: string; price: number; currency: string; extras: RestaurantExtra[]
  onCancel: () => void; onDone: (chosen: ExtraChoice[]) => void
}

/**
 * معالج «اضافات المطعم»: خطوة لكل إضافة حسب «طريقة الاختيار» في تعريفها —
 * «مع / بدون» (نعم/لا بسعر الإضافة)، أو «اختيار واحد من متعدد» (أكثر من خيار من خيارات الإضافة، لكل خيار سعره).
 */
export function ExtrasWizard({ open, title, price, currency, extras, onCancel, onDone }: ExtrasDialogProps) {
  const [step, setStep] = useState(0)
  // مع/بدون: true/false — متعدد: قائمة الخيارات المختارة
  const [choice, setChoice] = useState<Record<string, boolean | string[]>>({})
  useEffect(() => { if (open) { setStep(0); setChoice({}) } }, [open])
  const review = step >= extras.length
  const isMulti = (extra: RestaurantExtra) => extra.mode === "multi" && (extra.options || []).length > 0
  const choicesOf = (extra: RestaurantExtra): ExtraChoice[] => {
    const value = choice[extra.name]
    if (isMulti(extra)) return (extra.options || []).filter((option) => Array.isArray(value) && value.includes(option.name)).map((option) => ({ label: `${extra.name}: ${option.name}`, price: option.price }))
    return value === true ? [{ label: tr("مع {0}", extra.name), price: extra.price }] : []
  }
  const chosen: ExtraChoice[] = extras.flatMap(choicesOf)
  const extraTotal = round2(chosen.reduce((sum, row) => sum + row.price, 0))
  const extra = extras[step]
  const pick = (value: boolean) => {
    if (!extra) return
    setChoice((current) => ({ ...current, [extra.name]: value }))
    setStep((current) => current + 1)
  }
  // خيار واحد فقط من خيارات الإضافة: اختياره ينتقل للخطوة التالية (كمع/بدون)؛ «التالي» بلا اختيار = تخطي
  const toggleOption = (name: string) => {
    if (!extra) return
    setChoice((current) => ({ ...current, [extra.name]: [name] }))
    setStep((current) => current + 1)
  }
  // «اختيار واحد من متعدد» يمكن تخطيه بلا اختيار؛ «مع / بدون» يحتاج جواباً
  const answered = (row: RestaurantExtra) => isMulti(row) || choice[row.name] !== undefined
  const card = "flex min-h-40 flex-col items-center justify-center gap-3 rounded-3xl border-4 bg-white p-4 text-xl font-black shadow-sm transition hover:-translate-y-0.5 dark:bg-slate-800"
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) onCancel() }}>
      <DialogContent dir={appDir()} className="flex max-h-[calc(100%-1rem)] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0"
        onPointerDownOutside={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
        <div className="bg-emerald-800 px-5 pb-4 pt-5 text-white">
          <DialogHeader className="space-y-1 text-start">
            <DialogTitle className="text-xl font-black text-white">{title}</DialogTitle>
            <DialogDescription className="text-emerald-100">
              {money(price)}{extraTotal > 0 ? ` + ${money(extraTotal)}` : ""} {currency} — {review ? tr("مراجعة الإضافات") : tr("الإضافة {0} من {1}", step + 1, extras.length)}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-3 flex gap-1.5">
            {extras.map((row, index) => (
              <span key={row.name} className={`h-1.5 flex-1 rounded-full ${index < step ? (choicesOf(row).length ? "bg-orange-400" : "bg-white/70") : index === step ? "bg-white" : "bg-white/25"}`} />
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto bg-[#f6f1e9] p-5 dark:bg-slate-900">
          {!review && extra && !isMulti(extra) && (
            <div className="space-y-4">
              <div className="text-center">
                <div className="text-3xl font-black text-slate-800 dark:text-slate-100">{extra.name}</div>
                {extra.price > 0 && <div className="mt-1 text-sm font-bold text-orange-600">+{money(extra.price)} {currency}</div>}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <button type="button" onClick={() => pick(true)} className={`${card} hover:border-emerald-500 ${choice[extra.name] === true ? "border-emerald-600" : "border-transparent"}`}>
                  <span className="grid h-16 w-16 place-items-center rounded-full bg-emerald-600 text-white"><Check className="h-9 w-9" /></span>
                  {tr("مع {0}", extra.name)}
                </button>
                <button type="button" onClick={() => pick(false)} className={`${card} hover:border-rose-400 ${choice[extra.name] === false ? "border-rose-500" : "border-transparent"}`}>
                  <span className="grid h-16 w-16 place-items-center rounded-full bg-rose-500 text-white"><X className="h-9 w-9" /></span>
                  {tr("بدون {0}", extra.name)}
                </button>
              </div>
            </div>
          )}
          {!review && extra && isMulti(extra) && (
            <div className="space-y-4">
              <div className="text-center">
                <div className="text-3xl font-black text-slate-800 dark:text-slate-100">{extra.name}</div>
                <div className="mt-1 text-sm font-semibold text-muted-foreground">{tr("اختر خياراً واحداً — أو «التالي» للتخطي")}</div>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {(extra.options || []).map((option) => {
                  const on = Array.isArray(choice[extra.name]) && (choice[extra.name] as string[]).includes(option.name)
                  return (
                    <button key={option.name} type="button" onClick={() => toggleOption(option.name)} aria-pressed={on}
                      className={`relative flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border-4 bg-white p-3 text-center text-lg font-black shadow-sm transition hover:-translate-y-0.5 dark:bg-slate-800 ${on ? "border-emerald-600" : "border-transparent hover:border-emerald-300"}`}>
                      <span className={`absolute end-2 top-2 grid h-6 w-6 place-items-center rounded-full ${on ? "bg-emerald-600 text-white" : "bg-slate-100 text-transparent dark:bg-slate-700"}`}><Check className="h-4 w-4" /></span>
                      {option.name}
                      {option.price > 0 && <span className="text-sm font-bold text-orange-600">+{money(option.price)}</span>}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {review && (
            <div className="space-y-2">
              {extras.map((row) => {
                const rowChoices = choicesOf(row)
                if (!rowChoices.length) return (
                  <div key={row.name} className="flex items-center justify-between rounded-2xl bg-white px-4 py-3 shadow-sm dark:bg-slate-800">
                    <span className="flex items-center gap-2 font-bold text-slate-400 line-through"><X className="h-4 w-4" />{tr("بدون {0}", row.name)}</span>
                  </div>
                )
                return rowChoices.map((item) => (
                  <div key={item.label} className="flex items-center justify-between rounded-2xl bg-white px-4 py-3 shadow-sm dark:bg-slate-800">
                    <span className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-400"><Check className="h-4 w-4" />{item.label}</span>
                    {item.price > 0 && <b className="text-orange-600">+{money(item.price)}</b>}
                  </div>
                ))
              })}
              {extraTotal > 0 && (
                <div className="flex items-center justify-between rounded-2xl border-2 border-dashed border-orange-300 px-4 py-3 font-black">
                  <span>{tr("اضافات")}</span><span>{money(extraTotal)} {currency}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t bg-background p-3">
          <Button variant="outline" className="h-12 px-5" onClick={() => (step > 0 ? setStep(step - 1) : onCancel())}>
            <ArrowRight className="me-1 h-4 w-4 ltr:rotate-180" />{step > 0 ? tr("رجوع") : tr("إلغاء")}
          </Button>
          {review
            ? <Button className="h-12 bg-orange-500 px-6 text-base font-black hover:bg-orange-600" onClick={() => onDone(chosen)}><Check className="me-1 h-5 w-5" />{tr("إضافة للطلب")}</Button>
            : <Button variant="ghost" className="h-12 px-5" disabled={!extra || !answered(extra)} onClick={() => setStep(step + 1)}>{tr("التالي")}<ArrowLeft className="ms-1 h-4 w-4 ltr:rotate-180" /></Button>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** «اظهار الاصناف التابعة للمجموعة بعد الاختيار»: صنف واحد من المجموعة المحددة (مثل مشروب بعد الساندويش) أو تخطي */
export function FollowupPickDialog(props: {
  open: boolean; title: string; currency: string
  options: { id: number; name: string; unitName: string; price: number; category: string }[]
  onSkip: () => void; onPick: (option: any) => void
}) {
  const { open, title, currency, options, onSkip, onPick } = props
  const group = options[0]?.category || ""
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) onSkip() }}>
      <DialogContent dir={appDir()} className="flex max-h-[calc(100%-1rem)] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0"
        onPointerDownOutside={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
        <div className="bg-emerald-800 px-5 pb-4 pt-5 text-white">
          <DialogHeader className="space-y-1 text-start">
            <DialogTitle className="text-xl font-black text-white">{tr("اختر من {0}", group)}</DialogTitle>
            <DialogDescription className="text-emerald-100">{tr("مع {0}", title)}</DialogDescription>
          </DialogHeader>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto bg-[#f6f1e9] p-5 dark:bg-slate-900">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {options.map((option) => (
              <button key={option.id} type="button" onClick={() => onPick(option)}
                className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border-4 border-transparent bg-white p-3 text-center font-black shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-500 dark:bg-slate-800">
                <span className="text-base leading-snug">{option.name}{option.unitName ? <small className="block text-xs font-semibold text-muted-foreground">{option.unitName}</small> : null}</span>
                <span className="text-sm font-bold text-orange-600">{money(option.price)} {currency}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 border-t bg-background p-3">
          <Button variant="outline" className="h-12 px-6" onClick={onSkip}>{tr("تخطي")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function AddonsDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; groups: AddonGroup[]; selected: Addon[]; note: string
  busy?: boolean; onSave: (addons: Addon[], note: string) => void
  /** سعر الصنف بفئة السعر الحالية (قبل الخصائص): يُعرض السعر الفعلي لكل قيمة والإجمالي بدل «+5» */
  basePrice?: number
}) {
  const { open, onOpenChange, title, groups, selected, note, busy, onSave, basePrice } = props
  const priced = (group: AddonGroup) => Object.keys(group.prices || {}).length > 0
  const [picked, setPicked] = useState<Addon[]>([])
  const [text, setText] = useState("")
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setPicked([...new Map(selected.map((addon) => [addon.group, addon])).values()]); setText(note); setError("") } }, [open, selected, note])
  // كل مجموعة مطلوبة: قيمة واحدة بالضبط
  const save = () => {
    const missing = groups.filter((group) => !picked.some((addon) => addon.group === group.name)).map((group) => group.name)
    if (missing.length) { setError(tr("اختر قيمة من: {0}", missing.join("، "))); return }
    onSave(picked, text.trim())
  }
  const has = (group: string, value: string) => picked.some((addon) => addon.group === group && addon.value === value)
  // قيمة واحدة فقط لكل مجموعة: اختيار قيمة يستبدل السابقة في نفس المجموعة
  // 2026-12-14: الاختيار الذي يُكمل كل المجموعات يحفظ مباشرة (بلا ضغط «حفظ») — مع الملاحظة إن كُتبت
  const toggle = (group: string, value: string) => {
    setError("")
    const next = [...picked.filter((addon) => addon.group !== group), { group, value }]
    setPicked(next)
    if (!busy && groups.every((row) => next.some((addon) => addon.group === row.name))) onSave(next, text.trim())
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={appDir()} className="flex max-h-[calc(100%-1.5rem)] w-[calc(100vw-1rem)] max-w-lg flex-col">
        <DialogHeader><DialogTitle>{tr("إضافات — ")}{title}</DialogTitle><DialogDescription>{tr("اختر الإضافات لتظهر على الطلب وفي قسيمة المطبخ")}</DialogDescription></DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          {groups.map((group) => (
            <div key={group.name}>
              <div className="mb-2 text-base font-bold text-muted-foreground">{group.name} <span className="text-red-600">*</span></div>
              <div className="flex flex-wrap gap-3">
                {group.values.map((value) => {
                  const active = has(group.name, value)
                  return (
                    <button key={value} type="button" onClick={() => toggle(group.name, value)}
                      className={`min-h-[5.5rem] min-w-[7.5rem] rounded-2xl border-2 px-6 text-xl font-bold transition ${active ? "border-rose-600 bg-rose-600 text-white" : "border-slate-200 bg-background hover:border-rose-300"}`}>
                      {active && <Check className="me-1.5 inline h-6 w-6" />}{value}{basePrice !== undefined
                        ? priced(group) && <span className={`ms-2 text-base font-bold ${active ? "text-white/90" : "text-orange-600"}`}>{money(Math.max(0, basePrice + Number(group.prices?.[value] || 0)))}</span>
                        : group.prices?.[value] ? <span className={`ms-2 text-base font-bold ${active ? "text-white/90" : group.prices[value] > 0 ? "text-orange-600" : "text-emerald-600"}`}>{group.prices[value] > 0 ? "+" : "−"}{money(Math.abs(group.prices[value]))}</span> : null}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          {!groups.length && <p className="rounded-lg bg-muted p-4 text-center text-sm text-muted-foreground">{tr("لا توجد إضافات معرّفة لهذا الصنف (تُعرّف من تبويب \"المتغيرات والخصائص\" في تعريف الصنف)")}</p>}
          {error && <p className="rounded-md bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</p>}
          <div className="space-y-1"><Label>{tr("ملاحظة للمطبخ")}</Label><Textarea rows={2} value={text} onChange={(event) => setText(event.target.value)} /></div>
        </div>
        <DialogFooter className="gap-2 sm:items-center">
          {basePrice !== undefined && groups.some(priced) && (
            <span className="me-auto rounded-full bg-orange-50 px-3 py-1.5 text-sm font-black text-orange-700 dark:bg-orange-950/40 dark:text-orange-300">
              {tr("السعر")}: {money(Math.max(0, basePrice + picked.reduce((sum, addon) => sum + Number(groups.find((group) => group.name === addon.group)?.prices?.[addon.value] || 0), 0)))}
            </span>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("إلغاء")}</Button>
          <Button disabled={busy} onClick={save}>{busy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}<Check className="me-1 h-4 w-4" />{tr("حفظ")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** نافذة إدخال قيمة واحدة داخل التطبيق (بدل window.prompt) — رقم مع أزرار سريعة، أو نص */
export function ValueDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; label: string; value: string
  kind?: "number" | "text"; min?: number; max?: number; suffix?: string; presets?: number[]; placeholder?: string
  busy?: boolean; onConfirm: (value: string) => void
}) {
  const { open, onOpenChange, title, label, value, kind = "text", min, max, suffix, presets, placeholder, busy, onConfirm } = props
  const [text, setText] = useState("")
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setText(value); setError("") } }, [open, value])
  const submit = () => {
    if (kind === "number") {
      const number = Number(text)
      if (text.trim() === "" || !Number.isFinite(number) || (min !== undefined && number < min) || (max !== undefined && number > max)) {
        setError(tr("أدخل رقماً{0}", min !== undefined && max !== undefined ? ` بين ${min} و${max}` : " صالحاً"))
        return
      }
    }
    onConfirm(text.trim())
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-sm">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label>{label}</Label>
            <div className="relative">
              <Input autoFocus className="h-12 text-lg font-bold" type={kind === "number" ? "number" : "text"} inputMode={kind === "number" ? "decimal" : undefined}
                min={min} max={max} value={text} placeholder={placeholder} onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => { setText(event.target.value); setError("") }} onKeyDown={(event) => { if (event.key === "Enter") submit() }} />
              {suffix && <span className="absolute end-3 top-3 text-lg font-bold text-muted-foreground">{suffix}</span>}
            </div>
          </div>
          {presets && presets.length > 0 && (
            <div className="grid grid-cols-4 gap-2">
              {presets.map((preset) => (
                <Button key={preset} type="button" variant={Number(text) === preset ? "default" : "outline"} className="h-11 font-bold" onClick={() => { setText(String(preset)); setError("") }}>
                  {preset}{suffix || ""}
                </Button>
              ))}
            </div>
          )}
          {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("إلغاء")}</Button>
          <Button className="h-11" disabled={busy} onClick={submit}>{busy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}<Check className="me-1 h-4 w-4" />{tr("حفظ")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * خصم الطلب: نسبة أو مبلغ. المبلغ يُحوَّل لنسبة من غير المدفوع قبل الخصم (6 خانات عشرية) فيبقى خصم الطلب
 * نسبة واحدة تُطبَّق على كل دفعة جزئية/تقسيم، ومجموعها = المبلغ المُدخل.
 */
export function OrderDiscountDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void; percent: number; base: number; currency?: string; busy?: boolean; onConfirm: (percent: number) => void
}) {
  const { open, onOpenChange, percent, base, currency = "", busy, onConfirm } = props
  const [mode, setMode] = useState<"percent" | "amount">("percent")
  const [text, setText] = useState("")
  const [error, setError] = useState("")
  useEffect(() => {
    if (!open) return
    setMode("percent"); setText(String(Math.round(percent * 1000) / 1000)); setError("")
  }, [open, percent])
  const value = Number(text)
  const valid = text.trim() !== "" && Number.isFinite(value) && value >= 0
  const asPercent = mode === "percent" ? value : base > 0 ? (value / base) * 100 : 0
  const asAmount = mode === "amount" ? value : (base * value) / 100
  // المعروض بعد تقريب الإجمالي لخانة عشرية — كما يُحسب عند الدفع (lib/discount-rounding.ts)
  const roundedAmount = roundedPercentDiscount(base, asPercent)
  const switchMode = (next: "percent" | "amount") => {
    if (next === mode) return
    // يحوّل القيمة الحالية للنمط الجديد بدل تصفيرها
    if (valid) setText(String(next === "amount" ? round2(asAmount) : Math.round(asPercent * 1000) / 1000))
    setMode(next); setError("")
  }
  const submit = () => {
    if (!valid) { setError(tr("أدخل رقماً صالحاً")); return }
    if (mode === "percent" && value > 100) { setError(tr("أدخل رقماً{0}", " بين 0 و100")); return }
    if (mode === "amount" && value > 0 && base <= 0) { setError(tr("لا يوجد مبلغ غير مدفوع للخصم منه")); return }
    if (mode === "amount" && value > base) { setError(tr("مبلغ الخصم أكبر من المطلوب ({0})", money(base))); return }
    onConfirm(Math.round(asPercent * 1e6) / 1e6)
  }
  const presets = mode === "percent" ? [0, 5, 10, 15, 20, 25, 30, 50] : [0, 1, 2, 5, 10, 20, 50, 100].filter((preset) => preset <= base || preset === 0)
  const suffix = mode === "percent" ? "%" : currency
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-sm">
        <DialogHeader><DialogTitle>{tr("خصم الطلب")}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
            {(["percent", "amount"] as const).map((key) => (
              <Button key={key} type="button" variant={mode === key ? "default" : "ghost"} className="h-9 font-bold" onClick={() => switchMode(key)}>
                {key === "percent" ? tr("نسبة الخصم %") : tr("مبلغ الخصم")}
              </Button>
            ))}
          </div>
          <div className="space-y-1">
            <Label>{mode === "percent" ? tr("نسبة الخصم على الطلب") : tr("مبلغ الخصم على الطلب")}</Label>
            <div className="relative">
              <Input autoFocus className="h-12 pe-14 text-lg font-bold" type="number" inputMode="decimal" min={0} value={text} onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => { setText(event.target.value); setError("") }} onKeyDown={(event) => { if (event.key === "Enter") submit() }} />
              {suffix && <span className="absolute end-3 top-3 text-lg font-bold text-muted-foreground">{suffix}</span>}
            </div>
            {valid && base > 0 && <p className="text-sm text-muted-foreground">
              {mode === "percent" ? tr("مبلغ الخصم: {0} {1}", money(round2(roundedAmount)), currency) : tr("تعادل {0}% من {1}", Math.round(asPercent * 100) / 100, money(base))}
              {" · "}{tr("المطلوب بعد الخصم: {0}", money(round2(base - roundedAmount)))}
            </p>}
          </div>
          <div className="grid grid-cols-4 gap-2">
            {presets.map((preset) => (
              <Button key={preset} type="button" variant={valid && value === preset ? "default" : "outline"} className="h-11 font-bold" onClick={() => { setText(String(preset)); setError("") }}>
                {preset}{mode === "percent" ? "%" : ""}
              </Button>
            ))}
          </div>
          {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{tr("إلغاء")}</Button>
          <Button className="h-11" disabled={busy} onClick={submit}>{busy && <Loader2 className="me-1 h-4 w-4 animate-spin" />}<Check className="me-1 h-4 w-4" />{tr("حفظ")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export type TakeawayInfo = { name: string; mobile: string; address: string }

/** بيانات زبون الطلب السفري: الاسم (مطلوب قبل الإرسال للمطبخ)، الجوال والعنوان اختياريان */
export function TakeawayInfoDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void; value: TakeawayInfo; busy?: boolean; onConfirm: (value: TakeawayInfo) => void
}) {
  const { open, onOpenChange, value, busy, onConfirm } = props
  const [form, setForm] = useState<TakeawayInfo>({ name: "", mobile: "", address: "" })
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setForm(value); setError("") } }, [open, value])
  const set = (patch: Partial<TakeawayInfo>) => { setForm((current) => ({ ...current, ...patch })); setError("") }
  const submit = () => {
    if (!form.name.trim()) { setError(tr("اسم الزبون مطلوب قبل الإرسال للمطبخ")); return }
    if (form.mobile.trim() && !/^[+\d][\d\s-]{5,}$/.test(form.mobile.trim())) { setError(tr("رقم الجوال غير صالح")); return }
    onConfirm({ name: form.name.trim(), mobile: form.mobile.trim(), address: form.address.trim() })
  }
  const field = "h-12 rounded-xl border-slate-200 bg-white ps-11 text-base font-semibold shadow-sm transition focus-visible:border-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-100"
  const icon = "pointer-events-none absolute start-3 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg bg-emerald-50 text-emerald-700"
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-md gap-0 overflow-hidden rounded-2xl border-0 p-0 shadow-2xl">
        <DialogHeader className="relative overflow-hidden bg-gradient-to-l from-emerald-800 via-emerald-700 to-teal-600 px-5 py-4 text-start text-white">
          <span aria-hidden className="pointer-events-none absolute -top-10 end-6 h-28 w-28 rounded-full bg-white/10 blur-2xl" />
          <DialogTitle className="relative flex items-center gap-3 text-lg font-extrabold">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/15 ring-1 ring-white/30"><ShoppingBag className="h-5 w-5" /></span>
            <span className="flex flex-col">
              {tr("بيانات الطلب السفري")}
              <span className="text-xs font-medium text-emerald-50/90">{tr("الاسم مطلوب قبل الإرسال للمطبخ")}</span>
            </span>
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 bg-gradient-to-b from-emerald-50/60 to-white px-5 py-5">
          <div className="space-y-2.5">
            <Label htmlFor="takeaway-name" className="block text-sm font-bold leading-6 text-slate-700">{tr("اسم الزبون")} <span className="text-red-500">*</span></Label>
            <div className="relative">
              <span className={icon}><User className="h-4 w-4" /></span>
              <Input id="takeaway-name" autoFocus className={field} value={form.name} maxLength={100}
                onChange={(event) => set({ name: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") submit() }} />
            </div>
          </div>
          <div className="space-y-2.5">
            <Label htmlFor="takeaway-mobile" className="block text-sm font-bold leading-6 text-slate-700">{tr("رقم الجوال")}</Label>
            <div className="relative">
              <span className={icon}><Phone className="h-4 w-4" /></span>
              <Input id="takeaway-mobile" type="tel" inputMode="tel" dir="ltr" className={`${field} text-end tabular-nums`} value={form.mobile} maxLength={30}
                onChange={(event) => set({ mobile: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") submit() }} />
            </div>
          </div>
          <div className="space-y-2.5">
            <Label htmlFor="takeaway-address" className="block text-sm font-bold leading-6 text-slate-700">{tr("العنوان")}</Label>
            <div className="relative">
              <span className={`${icon} top-6`}><MapPin className="h-4 w-4" /></span>
              <Textarea id="takeaway-address" rows={2} className="min-h-[3rem] resize-none rounded-xl border-slate-200 bg-white ps-11 pt-3 text-base font-semibold shadow-sm focus-visible:border-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-100"
                value={form.address} maxLength={300} onChange={(event) => set({ address: event.target.value })} />
            </div>
          </div>
          {error && <p className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
        </div>
        <DialogFooter className="flex-row gap-2 border-t border-slate-100 bg-white px-5 py-3 sm:justify-start">
          <Button className="h-11 flex-1 rounded-xl bg-emerald-700 text-base font-bold shadow-md hover:bg-emerald-800" disabled={busy} onClick={submit}>
            {busy ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Check className="me-1 h-4 w-4" />}{tr("حفظ")}
          </Button>
          <Button variant="outline" className="h-11 rounded-xl px-6 font-bold" onClick={() => onOpenChange(false)}>{tr("إلغاء")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
