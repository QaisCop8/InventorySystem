"use client"

import { tr, appDir } from "@/lib/i18n"
import type React from "react"

import { useState, useEffect, useRef, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { UNIT_ROLE_COLUMNS, UNIT_ROLE_LABELS } from "@/lib/product-unit-roles"
import { notifyProductsChanged } from "@/lib/products-changed"
import { isScaleProduct, validateScaleProductBarcodes } from "@/lib/scale-barcode"
import { Separator } from "@/components/ui/separator"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import { Package, Save, X, Barcode, DollarSign, Warehouse, Truck, Info, Settings, Package2, Plus, Currency, SlidersHorizontal, Copy, FileSpreadsheet, Boxes, Tag, Landmark, Sparkles, BadgeCheck, Ruler, Calculator, Network, StickyNote, Paperclip, Link2, Factory, UtensilsCrossed, Layers, GripVertical, ChevronLeft, ChevronRight } from "lucide-react"
import { WarehouseInventoryTable } from "./warehouse-inventory-table"
import { BatchTrackingTable } from "./batch-tracking-table"
import { UNITS } from "@/lib/constants"
import DataGridView from "@/components/common/DataGridView"
import SimpleListPicker, { type SimpleListPickerItem } from "@/components/common/SimpleListPicker"
import * as wjGrid from "@grapecity/wijmo.grid";
import { readonly } from "zod/v4"
import ProductBarcodes from "./ProductBarcodes"
import ProductNumbers from "./ProductNumbers"
import ProductSearchPopup from "./ProductSearchPopup"
import { Toast } from 'primereact/toast';
import PrimeDropdown from '@/components/common/FocusDropdown'
import { LOOKUP_TARGETS } from "@/lib/lookup-add"
import MultiSelect from '@/components/common/MultiSelect'
import SearchCostCenterDialog from "@/components/customer/search-cost-center-dialog"
import SearchBrandDialog from "@/components/customer/search-brand-dialog"
import './compact-product-form.css'
import ProgressSpinner from "../ProgressSpinner/ProgressSpinner"
import ConfirmDialogYesNo from "../ui/ConfirmDialogYesNo"
import Messages from "@/components/common/Messages"
import { isPopupOpenOver } from "@/lib/hotkeys"
import { useFileAccess } from "@/components/auth/use-file-access"
import ProductCodeInput from "./ProductCodeInput"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import sharedDropdownStyles from "../common/Dropdown.module.scss"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import AttachmentManager from "@/components/common/AttachmentManager"
import { ImageUploadField } from "@/components/common/ImageUploadField"
import { attachEnterAsTab } from "@/components/common/enterAsTab"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { ALUMINIUM_MAIN_KINDS, ALUMINIUM_MATERIAL_TYPES, GLASS_KINDS, aluminiumMainKind, aluminiumMainUnitWeight, aluminiumMaterialType, aluminiumUnitFactors, barWeightKg, glassKgPerM2, type AluminiumMainKind } from "@/lib/aluminium-shared"
import { ManufacturingComponentsImportDialog, type ImportedComponentLine } from "@/components/import/manufacturing-components-import"

// ارتفاع موحَّد لكل شبكات DataGridView في هذه الشاشة (الوحدات/الأسعار/المستودعات/مراكز التكلفة) —
// يُمرَّر إلى DataGridView مباشرة (كخاصية style) لا إلى العنصر الملفوف، فيتولى Wijmo تمرير الصفوف
// داخلياً بشريط تمرير عمودي واحد فقط بدل شريطين متداخلين (الجدول + العنصر الملفوف معاً).
const TABS_GRID_HEIGHT = 260

interface ProductAttributeLine {
  name: string
  values: string[]
  value_images?: Record<string, string | null>
  /** سعر كل قيمة لكل فئة سعر { [price_category_id]: السعر الفعلي } (2026-11-20؛ رقم واحد = الصيغة القديمة) — lib/attribute-prices.ts */
  value_prices?: Record<string, number | string | Record<string, number | string>>
}

interface AttributeCatalogItem extends ProductAttributeLine {}

/** اضافة مطعم: «مع / بدون» بسعرها، أو «اختيار واحد من متعدد» من خياراتها (لكل خيار سعره) */
type RestaurantExtraLine = { name: string; price: number | string; mode?: "toggle" | "multi"; options?: { name: string; price: number | string }[] }

function AttributeNameInput({ value, catalog, onChange, onCreate }: { value: string; catalog: AttributeCatalogItem[]; onChange: (value: string) => void; onCreate: (name: string) => void }) {
  const [query, setQuery] = useState(value)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => setQuery(value), [value])
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
        setQuery(value)
      }
    }
    document.addEventListener("pointerdown", handlePointerDown)
    return () => document.removeEventListener("pointerdown", handlePointerDown)
  }, [value])
  const matches = catalog.filter((item) => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const exactMatch = catalog.some((item) => item.name.toLocaleLowerCase() === query.trim().toLocaleLowerCase())
  return <div ref={rootRef} className="relative">
    <Input value={query} placeholder={tr("ابحث أو اكتب متغيراً")} onFocus={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true) }} />
    {open && <div className="absolute z-30 mt-1 max-h-44 w-full overflow-auto rounded-md border bg-popover p-1 shadow-lg">
      {matches.map((item) => <button type="button" key={item.name} className="block w-full rounded px-3 py-2 text-start text-sm hover:bg-muted" onMouseDown={(event) => event.preventDefault()} onClick={() => { setQuery(item.name); setOpen(false); onChange(item.name) }}>{item.name}</button>)}
      {query.trim() && !exactMatch && <button type="button" className="block w-full rounded px-3 py-2 text-start text-sm font-semibold text-emerald-700 hover:bg-emerald-50" onMouseDown={(event) => event.preventDefault()} onClick={() => { setOpen(false); onCreate(query.trim()) }}>
        {tr("+ إنشاء المتغير “")}{query.trim()}”
      </button>}
    </div>}
  </div>
}

type AttributePriceCategory = { id: number; name: string; price: number }

/** أسعار قيمة خاصية لكل فئات السعر المعرّفة في الصنف (السعر الفعلي للسطر بتلك الفئة) */
function AttributeValuePricesDialog({ value, categories, prices, onClose, onSave }: {
  value: string; categories: AttributePriceCategory[]; prices: number | string | Record<string, number | string> | undefined
  onClose: () => void; onSave: (prices: Record<string, number | string>) => void
}) {
  const initial = () => Object.fromEntries(categories.map((category) => {
    const current = prices && typeof prices === "object" ? prices[String(category.id)] : prices
    return [String(category.id), current === undefined || current === "" ? category.price : current]
  }))
  const [draft, setDraft] = useState<Record<string, number | string>>(initial)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-md">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Tag className="h-5 w-5 text-violet-600" />{tr("أسعار «{0}»", value)}</DialogTitle></DialogHeader>
        {!categories.length
          ? <p className="rounded-lg bg-muted p-4 text-center text-sm text-muted-foreground">{tr("عرّف أسعار الصنف (فئات السعر) في تبويب الأسعار أولاً")}</p>
          : <div className="max-h-[60vh] space-y-2 overflow-y-auto">
              {categories.map((category) => (
                <div key={category.id} className="grid grid-cols-[minmax(0,1fr)_130px] items-center gap-3 rounded-lg border bg-card px-3 py-2">
                  <div className="min-w-0"><div className="truncate text-sm font-semibold">{category.name}</div><div className="text-xs text-muted-foreground">{tr("سعر الصنف")}: {category.price.toFixed(2)}</div></div>
                  <Input type="number" min={0} step="0.01" className="h-10 text-center font-bold" aria-label={tr("سعر {0} — {1}", value, category.name)}
                    value={draft[String(category.id)] ?? ""} onChange={(event) => setDraft((current) => ({ ...current, [String(category.id)]: event.target.value === "" ? "" : Math.max(0, Number(event.target.value)) }))} />
                </div>
              ))}
            </div>}
        <p className="text-xs text-muted-foreground">{tr("السعر الفعلي للصنف عند اختيار هذه القيمة في الكاشير والمطعم حسب فئة السعر.")}</p>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
          <Button type="button" disabled={!categories.length} onClick={() => onSave(draft)}>{tr("حفظ الأسعار")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AttributeValueInput({ values, valueImages = {}, valuePrices, onPriceChange, priceCategories = [], suggestions, disabled = false, onChange, onImageChange, onCreate }: { values: string[]; valueImages?: Record<string, string | null>; valuePrices?: Record<string, number | string | Record<string, number | string>>; onPriceChange?: (value: string, prices: Record<string, number | string>) => void; priceCategories?: AttributePriceCategory[]; suggestions: string[]; disabled?: boolean; onChange: (values: string[]) => void; onImageChange: (value: string, image: string | null) => void; onCreate: (value: string) => void }) {
  const [pricesFor, setPricesFor] = useState<string | null>(null)
  // ترتيب الخصائص: سحب وإفلات (فأرة) أو زرّا التقديم/التأخير (لمس) — الترتيب يُحفظ ويُعرض به في الكاشير والمطعم والسندات
  const [dragging, setDragging] = useState<string | null>(null)
  const moveValue = (value: string, toIndex: number) => {
    const from = values.indexOf(value)
    if (from < 0 || toIndex < 0 || toIndex >= values.length || from === toIndex) return
    const next = [...values]
    next.splice(from, 1)
    next.splice(toIndex, 0, value)
    onChange(next)
  }
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
        setQuery("")
      }
    }
    document.addEventListener("pointerdown", handlePointerDown)
    return () => document.removeEventListener("pointerdown", handlePointerDown)
  }, [])
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const filtered = suggestions.filter((value) => value.toLocaleLowerCase().includes(normalizedQuery) && !values.includes(value))
  const exactMatch = suggestions.find((value) => value.toLocaleLowerCase() === normalizedQuery)
  const addValue = (value: string) => {
    const text = value.trim()
    if (!text || values.some((item) => item.toLocaleLowerCase() === text.toLocaleLowerCase())) return
    onChange([...values, text])
    setQuery("")
    setOpen(false)
  }
  return <div ref={rootRef} className={`relative min-w-0 ${disabled ? "opacity-60" : ""}`}>
    <div className="flex min-h-10 flex-wrap items-center gap-1 rounded-md border bg-background px-2 py-1">
      {values.map((value, index) => <span key={value}
        draggable={!disabled && values.length > 1}
        onDragStart={(event) => { setDragging(value); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", value) }}
        onDragOver={(event) => { if (dragging && dragging !== value) { event.preventDefault(); event.dataTransfer.dropEffect = "move" } }}
        onDrop={(event) => { event.preventDefault(); if (dragging) moveValue(dragging, index); setDragging(null) }}
        onDragEnd={() => setDragging(null)}
        className={`inline-flex items-center gap-2 rounded-xl bg-violet-100 px-2 py-1 text-xs font-medium text-violet-800 ${dragging === value ? "opacity-40" : ""} ${dragging && dragging !== value ? "ring-1 ring-dashed ring-violet-300" : ""}`}>
        {!disabled && values.length > 1 && <span className="flex flex-col items-center gap-0.5">
          <GripVertical className="h-3.5 w-3.5 cursor-grab text-violet-400" aria-hidden />
          <span className="flex">
            <button type="button" disabled={index === 0} title={tr("تقديم")} aria-label={tr("تقديم {0}", value)} onClick={() => moveValue(value, index - 1)} className="rounded p-0.5 hover:bg-violet-200 disabled:opacity-25"><ChevronRight className="h-3 w-3 rtl:rotate-0 ltr:rotate-180" /></button>
            <button type="button" disabled={index === values.length - 1} title={tr("تأخير")} aria-label={tr("تأخير {0}", value)} onClick={() => moveValue(value, index + 1)} className="rounded p-0.5 hover:bg-violet-200 disabled:opacity-25"><ChevronLeft className="h-3 w-3 rtl:rotate-0 ltr:rotate-180" /></button>
          </span>
        </span>}
        <ImageUploadField value={valueImages[value]} onChange={(image) => onImageChange(value, image)} size={36} rounded="2xl" />
        <span>{value}</span>
        {onPriceChange && <button type="button" title={tr("أسعار القيمة لكل فئات السعر")} aria-label={tr("أسعار {0}", value)} onClick={() => setPricesFor(value)}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-violet-200 bg-white px-2 text-xs font-bold text-violet-700 hover:bg-violet-50 dark:bg-slate-900 dark:text-violet-300">
          <Tag className="h-3.5 w-3.5" />{tr("الأسعار")}
        </button>}
        <button type="button" title={tr("إزالة القيمة")} onClick={() => onChange(values.filter((item) => item !== value))}><X className="h-3 w-3" /></button>
      </span>)}
      <input disabled={disabled} className="h-7 min-w-[120px] flex-1 bg-transparent text-sm outline-none" value={query} placeholder={disabled ? tr("اختر متغيراً أولاً") : tr("ابحث أو اكتب قيمة")} onFocus={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true) }} onKeyDown={(event) => {
        if ((event.key === " " || event.key === "Enter") && query.trim()) { event.preventDefault(); addValue(exactMatch || query) }
      }} />
    </div>
    {open && !disabled && <div className="absolute z-30 mt-1 max-h-44 w-full overflow-auto rounded-md border bg-popover p-1 shadow-lg">
      {filtered.map((value) => <button type="button" key={value} className="block w-full rounded px-3 py-2 text-start text-sm hover:bg-muted" onMouseDown={(event) => event.preventDefault()} onClick={() => addValue(value)}>{value}</button>)}
      {query.trim() && !exactMatch && <button type="button" className="block w-full rounded px-3 py-2 text-start text-sm font-semibold text-emerald-700 hover:bg-emerald-50" onMouseDown={(event) => event.preventDefault()} onClick={() => { addValue(query); onCreate(query.trim()) }}>{tr("+ إنشاء القيمة “")}{query.trim()}”</button>}
    </div>}
    {pricesFor !== null && onPriceChange && <AttributeValuePricesDialog value={pricesFor} categories={priceCategories} prices={valuePrices?.[pricesFor]}
      onClose={() => setPricesFor(null)} onSave={(prices) => { onPriceChange(pricesFor, prices); setPricesFor(null) }} />}
  </div>
}

interface ProductCostCenterItem {
  id?: number
  product_id?: number
  cost_center_type_id: number | null
  required_in_transactions?: number | null
  default_cost_center_id?: number | null
  cost_center_type_name?: string
  cost_center_name?: string
}

// صف واحد لكل نوع علامة تجارية (brand_types) — بنفس نمط ProductCostCenterItem أعلاه تماماً؛ قد
// يُسنَد له علامة تجارية (brands) محدَّدة أو يبقى بلا إسناد (brand_id فارغ).
interface ProductBrandItem {
  id?: number
  product_id?: number
  brand_type_id: number | null
  required_in_transactions?: number | null
  brand_id?: number | null
  brand_type_name?: string
  brand_name?: string
}

interface RelatedProductItem {
  id?: number
  product_id: number
  related_id: number
  related_code?: string
  related_name?: string
  /** اضافة السعر عند الاختيار — لا = يُضاف التابع بسعر صفر */
  add_price?: boolean
  /** عدم الاظهار في فواتير المطعم: لا يُضاف لطلب الطاولة، ويُضاف لفاتورة الدفع (app/api/restaurant/orders/route.ts) */
  no_kitchen_print?: boolean
  ser?: number
  /** كمية التابع لكل 1 من الصنف، بوحدة unit_id (فارغة = أول وحدة للتابع) */
  quantity?: number
  unit_id?: number | null
  unit_name?: string
  units?: { unit_id: number; unit_name: string }[]
}

// استيراد الأصناف التابعة من Excel: نفس معالج مكونات التصنيع (رقم الصنف + الوحدة + الكمية) بنصوص خاصة
const RELATED_IMPORT_LABELS = {
  title: "استيراد الأصناف التابعة من Excel",
  description: "يُبحث عن الصنف التابع برقمه أو باركوده؛ الوحدة اختيارية (الرئيسية إن تُركت فارغة)، والصنف الموجود في الجدول تُستبدل كميته ووحدته",
  templateFileName: "نموذج-الأصناف-التابعة",
  importButtonLabel: "إضافة إلى الأصناف التابعة",
  duplicate: "الصنف مكرر في الملف (السطر {0})",
}

interface ManufacturingComponentItem {
  id?: number
  product_id: number
  component_id: number
  component_code?: string
  component_name?: string
  quantity: number
  unit_id?: number | null
  units?: { unit_id: number; unit_name: string; factor: number }[]
  measurment_id?: number | null
  length?: number | null
  width?: number | null
  height?: number | null
  count?: number | null
  /** نسبة الهدر المتوقعة % (lib/production-recipe.ts) */
  waste_percent?: number | null
  ser?: number
}

interface ProductFormData {
  id: number
  product_code: string
  product_name: string
  product_name_en: string
  description: string
  category_id: number
  main_stock_id: number
  default_store: number
  brand: string
  model: string
  measurment_unit: number
  measurment_id: number
  last_purchase_price: number
  minimum_order_quantity: number
  related_items_mode: number
  pos_sold_using_scale: boolean
  default_printer?: string | null
  // صنف دخان (عهدة الدخان في الكاشير)
  is_tobacco: boolean
  // بروفيل ألمنيوم (lib/aluminium.ts): وزن المتر وطول البار ⇐ تحويل البار/الكيلو/المتر ووزن الوحدة الرئيسية
  alu_enabled?: boolean
  alu_series?: string | null
  alu_die_no?: string | null
  alu_kg_per_m?: number | string | null
  alu_bar_length_m?: number | string | null
  alu_thickness_mm?: number | string | null
  alu_main_kind?: string | null
  alu_material_type?: string | null
  alu_color?: string | null
  alu_glass_kind?: string | null
  weight?: number | string | null
  barcode?: string

  currency_id: number
  tax_rate: number
  discount_rate: number

  original_numbers: string[]
  factory_numbers: string[]
  location: string

  expiry_tracking: boolean
  batch_tracking: boolean
  serial_tracking: boolean
  status: number
  type: number
  service_type: number
  product_type: number
  tax_classification_id: number

  manufacturer_company: string
  length: number
  width: number
  height: number
  density: number

  color: string
  size: string

  notes: string
  transaction_notes: string
  entry_date: string
  selling_account_id: number
  selling_account_code: string
  purchase_account_id: number
  purchase_account_code: string
  selling_returns_account_id: number
  selling_returns_account_code: string
  purchase_returns_account_id: number
  purchase_returns_account_code: string
  stock_end_account_id: number
  stock_end_account_code: string
  stock_start_account_id: number
  stock_start_account_code: string
  production_account_id: number
  production_account_code: string
  municipality_service_account_id: number
  municipality_service_account_code: string
  lsti3mal_account_id: number
  lsti3mal_account_code: string

  units?: UnitItem[],
  prices?: PriceItem[],
  stores?: StoreItem[],
  cost_centers?: ProductCostCenterItem[],
  product_brands?: ProductBrandItem[],
  product_image?: string | null,
  // فروع تقييد ظهور الصنف بالبحث (اختياري) — مصفوفة فارغة = يظهر لكل الفروع (الافتراضي/الحالي)،
  // وإلا يظهر فقط لمستخدم فرعه أحد هذه المعرّفات (انظر product_branches بـapp/api/inventory/
  // products/route.ts وتصفية x-branch-id بـauth-context.tsx).
  branch_ids?: number[],
  attributes?: ProductAttributeLine[],
  // اضافات المطعم: «مع/بدون» في شاشة المطعم؛ السعر (0–1000) يُجمع في سطر «اضافات» على خدمة الموقع
  restaurant_extras?: RestaurantExtraLine[],
  /** طريقة اختيار اضافات المطعم: toggle = «مع/بدون» لكل إضافة، multi = اختيار واحد من متعدد بشاشة واحدة */
  restaurant_extras_mode?: "toggle" | "multi",
  /** «اظهار الاصناف التابعة للمجموعة بعد الاختيار»: مجموعة أصناف يُختار منها صنف بعد هذا الصنف في المطعم */
  restaurant_followup_group_id?: number | null,
}

type ProductAccountField =
  | "selling_account_id"
  | "purchase_account_id"
  | "selling_returns_account_id"
  | "purchase_returns_account_id"
  | "stock_end_account_id"
  | "stock_start_account_id"
  | "production_account_id"
  | "lsti3mal_account_id"

const PRODUCT_ACCOUNT_FIELDS: Array<{ field: ProductAccountField; label: string }> = [
  { field: "selling_account_id", label: tr("حساب المبيعات") },
  { field: "purchase_account_id", label: tr("حساب المشتريات") },
  { field: "selling_returns_account_id", label: tr("حساب مرتجعات المبيعات") },
  { field: "purchase_returns_account_id", label: tr("حساب مرتجعات المشتريات") },
  { field: "stock_end_account_id", label: tr("حساب تقييم بضاعة آخر المدة") },
  { field: "stock_start_account_id", label: tr("حساب تقييم بضاعة أول المدة") },
  { field: "production_account_id", label: tr("حساب الإنتاج") },
  { field: "lsti3mal_account_id", label: tr("حساب المصروف في سند الاستعمال") },
]

export const initialFormData: ProductFormData = {
  id: 0,
  product_code: "",
  product_name: "",
  product_name_en: "",
  description: "",
  category_id: 0,
  main_stock_id: 0,
  default_store: 0,
  brand: "",
  model: "",
  measurment_unit: 1,
  measurment_id: 1,
  last_purchase_price: 0,
  minimum_order_quantity: 0,
  related_items_mode: 1,
  pos_sold_using_scale: false,
  is_tobacco: false,
  alu_enabled: false,
  alu_series: "",
  alu_die_no: "",
  alu_kg_per_m: "",
  alu_bar_length_m: "",
  alu_thickness_mm: "",
  alu_main_kind: "bar",
  alu_material_type: "",
  alu_color: "",
  alu_glass_kind: "",
  weight: "",

  currency_id: 0,
  tax_rate: 15,
  discount_rate: 0,

  tax_classification_id: 0,

  original_numbers: [],
  factory_numbers: [],
  location: "",

  expiry_tracking: false,
  batch_tracking: false,
  serial_tracking: false,
  status: 1,
  type: 1,
  service_type: 0,
  product_type: 1,

  manufacturer_company: "",
  length: 0,
  width: 0,
  height: 0,
  density: 0,

  color: "",
  size: "",

  notes: "",
  transaction_notes: "",
  entry_date: new Date().toISOString().split("T")[0],
  selling_account_id: 0,
  selling_account_code: "",
  purchase_account_id: 0,
  purchase_account_code: "",
  selling_returns_account_id: 0,
  selling_returns_account_code: "",
  purchase_returns_account_id: 0,
  purchase_returns_account_code: "",
  stock_end_account_id: 0,
  stock_end_account_code: "",
  stock_start_account_id: 0,
  stock_start_account_code: "",
  production_account_id: 0,
  production_account_code: "",
  municipality_service_account_id: 0,
  municipality_service_account_code: "",
  lsti3mal_account_id: 0,
  lsti3mal_account_code: "",

  units: [],
  prices: [],
  stores: [],
  cost_centers: [],
  product_brands: [],
  product_image: null,
  branch_ids: [],
  attributes: [],
  restaurant_extras: [],
  restaurant_extras_mode: "toggle",
  restaurant_followup_group_id: null,
};

export interface CompactProductFormProps {
  visible?: any,
  editingProduct?: any
  onHideDialog: (e: any) => void
  /** بعد الحفظ: معرّف الصنف المحفوظ — القائمة تحدّث سطره فقط بدل إعادة تحميل كل الأصناف */
  onSuccess?: (productId?: number) => void
  isSubmitting?: boolean
  entityType?: "products" | "services"
}
interface UnitItem {
  id: number;
  ser: number;
  unit_id: number;
  barcode_list: string[],

  [key: string]: any;
}

interface PriceItem {
  id: number;
  unit_id: number;
  price_category_id?: number;

  [key: string]: any;
}
interface StoreItem {
  id: number;
  store_id: number;
  [key: string]: any;
}
export function CompactProductForm({
  visible,
  editingProduct,
  onHideDialog,
  onSuccess,
  entityType = "products",
}: CompactProductFormProps) {
  const workspaceTabActive = useWorkspaceTabActive()
  const isService = entityType === "services"
  const can = useFileAccess(isService ? "services" : "items")
  const canView = can("view"), canCreate = can("create"), canUpdate = can("update"), canDelete = can("delete")
  const toast = useRef<Toast>(null);
  const messagesRef = useRef<any>(null)
  const [formData, setFormData] = useState<ProductFormData>(initialFormData)
  // سعر الصنف المرجعي لأسعار «المتغيرات والخصائص»: أول سعر أكبر من صفر (نفس ما يحفظه الخادم base_price)
  const itemReferencePrice = Number((formData.prices || []).find((row) => Number(row?.price) > 0)?.price || 0)
  const [isSearching, setIsSearching] = useState(false)
  const [productCodeError, setProductCodeError] = useState("")
  const [showConfirm, setShowConfirm] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const [copyAccountField, setCopyAccountField] = useState<ProductAccountField | null>(null)
  const [copyAccountBusy, setCopyAccountBusy] = useState(false)
  const [showSearchDialog, setShowSearchDialog] = useState(false);
  const [nextFunction, setNextFunction] = useState<(() => void) | null>(null);
  const [definitions, setDefinitions] = useState({
    categories: [] as Array<{ id: number; group_name: string }>,
    suppliers: [] as Array<{ id: number; name: string; code?: string }>,
    warehouses: [] as Array<{ id: number; warehouse_name: string }>,
    units: [] as Array<{ id: number; unit_name: string }>,
    currencies: [] as Array<{ id: number; currency_name: string }>,
    price_category: [] as Array<{ id: number; name: string }>,
    product_category: [] as Array<{ id: number; name: string }>,
    cost_center_types: [] as Array<{ id: number; name: string }>,
    cost_centers: [] as Array<{ id: number; name: string; cost_type_id?: number; parent_id?: number | null }>,
    tax_classifications: [] as Array<{ id: number; name: string }>,
    measurment_types: [] as Array<{ id: number; name: string }>,
    branches: [] as Array<{ id: number; branch_name: string }>,
    brand_types: [] as Array<{ id: number; name: string }>,
    brands: [] as Array<{ id: number; name: string; brand_type_id: number }>,
  })
  // فئات السعر المعرّفة في الصنف (لأسعار قيم «المتغيرات والخصائص»): فئة واحدة لكل price_category_id بسعر الوحدة الأولى
  const attributePriceCategories = useMemo(() => {
    const firstUnitId = Number([...(formData.units || [])].sort((a: any, b: any) => Number(a?.ser || 0) - Number(b?.ser || 0))[0]?.unit_id) || null
    const byCategory = new Map<number, { id: number; name: string; price: number; firstUnit: boolean }>()
    for (const row of formData.prices || []) {
      const id = Number(row?.price_category_id)
      if (!(id > 0)) continue
      const firstUnit = firstUnitId !== null && Number(row?.unit_id) === firstUnitId
      const existing = byCategory.get(id)
      if (existing && (existing.firstUnit || !firstUnit)) continue
      const name = (definitions.price_category || []).find((category: any) => Number(category.id) === id)?.name || tr("فئة {0}", id)
      byCategory.set(id, { id, name, price: Number(row?.price) || 0, firstUnit })
    }
    return [...byCategory.values()].map(({ id, name, price }) => ({ id, name, price }))
  }, [formData.prices, formData.units, definitions.price_category])

  // تتبع تاريخ الصلاحية/الرقم التشغيلي/الرقم المتسلسل يفترض صنفاً بوحدات عد صحيحة بسيطة — نوع قياس
  // غير "عادي" (1) يحسب الكمية تلقائياً من أبعاد/عدد متغيّرَين لكل حركة (مساحة/حجم/وزن...)، فلا
  // معنى لربط دفعة/تسلسل واحد بكمية متغيّرة كهذه. يُفرَض التبادل بالاتجاهين: لا يمكن تفعيل أي من
  // الثلاث خانات إن كان نوع القياس غير عادي، ولا تغيير نوع القياس عن عادي إن كانت إحداها مُفعَّلة.
  const MEASUREMENT_TRACKING_CONFLICT_MSG =
    "لا يمكن تفعيل تاريخ صلاحية / له رقم تشغيلي / له رقم متسلسل لصنف نوع القياس غير عادي"
  // تُعطَّل هذه الخانات كلياً (لا تُعرَض هذه الرسالة إلا لتوضيح السبب عند محاولة تفعيلها من الشاشات
  // التي لا تُطبِّق disabled على العنصر نفسه) إن كان للصنف سطر واحد على الأقل بـvoucher_items_tbl
  // ضمن سند لم يُلغَ منطقياً — انظر isUsedInVouchers وGET /api/inventory/products/[id]/voucher-usage.
  const VOUCHER_USAGE_TRACKING_LOCK_MSG =
    "لا يمكن تغيير تاريخ الصلاحية / الرقم التشغيلي / الرقم المتسلسل لصنف له حركة مخزون فعلية"

  const PRODUCT_TYPE_OPTIONS = [
    { label: tr("بضاعة تجارية"), value: 1 },
    { label: tr("مواد خام"), value: 2 },
    { label: tr("لوازم إنتاج"), value: 3 },
    { label: tr("تحت التصنيع"), value: 4 },
    { label: tr("بضاعة مصنعة"), value: 5 },
    { label: tr("مواد للاستهلاك"), value: 6 },
  ]
  const definitionsRef = useRef({
    categories: [] as Array<{ id: number; group_name: string }>,
    suppliers: [] as Array<{ id: number; name: string; code?: string }>,
    warehouses: [] as Array<{ id: number; warehouse_name: string }>,
    units: [] as Array<{ id: number; unit_name: string }>,
    currencies: [] as Array<{ id: number; currency_name: string }>,
    price_category: [] as Array<{ id: number; name: string }>,
    product_category: [] as Array<{ id: number; name: string }>,
    cost_center_types: [] as Array<{ id: number; name: string }>,
    cost_centers: [] as Array<{ id: number; name: string; cost_type_id?: number; parent_id?: number | null }>,
    tax_classifications: [] as Array<{ id: number; name: string }>,
    measurment_types: [] as Array<{ id: number; name: string }>,
    branches: [] as Array<{ id: number; branch_name: string }>,
    brand_types: [] as Array<{ id: number; name: string }>,
    brands: [] as Array<{ id: number; name: string; brand_type_id: number }>,
  });
  const unitGridRef = useRef<wjGrid.FlexGrid>(null);
  const [loading, setLoading] = useState(false);
  const [costCenterTypes, setCostCenterTypes] = useState<Array<{ id: number; name: string }>>([]);
  const [costCenters, setCostCenters] = useState<Array<{ id: number; name: string; cost_type_id?: number; parent_id?: number | null }>>([]);
  const [costCenterSearchOpen, setCostCenterSearchOpen] = useState(false)
  const [selectedCostCenterRowIndex, setSelectedCostCenterRowIndex] = useState<number | null>(null)
  const [selectedCostCenterType, setSelectedCostCenterType] = useState<{ id: number; name: string } | null>(null)
  // نفس نمط مراكز التكلفة أعلاه تماماً (costCenterTypes/costCenters/costCenterSearchOpen...) لكن
  // للعلامات التجارية — انظر تبويب "brand" وbrandScheme/buildBrandRows أدناه.
  const [brandTypes, setBrandTypes] = useState<Array<{ id: number; name: string }>>([]);
  const [brands, setBrands] = useState<Array<{ id: number; name: string; brand_type_id?: number }>>([]);
  const [brandSearchOpen, setBrandSearchOpen] = useState(false)
  const [selectedBrandRowIndex, setSelectedBrandRowIndex] = useState<number | null>(null)
  const [selectedBrandType, setSelectedBrandType] = useState<{ id: number; name: string } | null>(null)
  const [relatedProducts, setRelatedProducts] = useState<RelatedProductItem[]>([])
  const [relatedProductSearchOpen, setRelatedProductSearchOpen] = useState(false)
  const [relatedProductRow, setRelatedProductRow] = useState<number | null>(null)
  // نافذة خيارات الصنف التابع بعد اختياره من البحث
  const [relatedOptionsDraft, setRelatedOptionsDraft] = useState<RelatedProductItem | null>(null)
  const [relatedImportOpen, setRelatedImportOpen] = useState(false)
  const [manufacturingComponents, setManufacturingComponents] = useState<ManufacturingComponentItem[]>([])
  const [manufacturingComponentSearchOpen, setManufacturingComponentSearchOpen] = useState(false)
  // تكاليف الوصفة المعيارية لكل وحدة منتَجة — تُضاف تلقائياً لتكاليف سند الانتاج (2026-11-24)
  const [recipeCosts, setRecipeCosts] = useState({ labor_cost: "", overhead_cost: "", packaging_cost: "", shelf_life_days: "" })
  const [manufacturingComponentsImportOpen, setManufacturingComponentsImportOpen] = useState(false)
  // منتقيات SimpleListPicker لأعمدة الوحدات/الأسعار/المستودعات/حالة مركز التكلفة — بديل موحَّد عن
  // Column.editor المباشر (DataGridView الفعلي يتطلّب عنصر تحكم Wijmo حقيقياً لا JSX، انظر
  // editor?: Control | null في @grapecity/wijmo.react.grid/index.d.ts)، بنفس نمط أزرار البحث
  // الأخرى في شاشات السندات (بحث صنف/مستودع/وحدة/حساب).
  const [unitPickerOpen, setUnitPickerOpen] = useState(false)
  const [unitPickerRow, setUnitPickerRow] = useState<number | null>(null)
  const [pricesPickerOpen, setPricesPickerOpen] = useState(false)
  const [pricesPickerRow, setPricesPickerRow] = useState<number | null>(null)
  const [pricesPickerField, setPricesPickerField] = useState<"category" | "unit" | "currency">("category")
  const [storePickerOpen, setStorePickerOpen] = useState(false)
  const [storePickerRow, setStorePickerRow] = useState<number | null>(null)
  const [statusPickerOpen, setStatusPickerOpen] = useState(false)
  const [statusPickerRow, setStatusPickerRow] = useState<number | null>(null)

  const [unitCurrentRow, setUnitCurrentRow] = useState(0)
  const [barcodeDialogOpen, setBarcodeDialogOpen] = useState(false);
  const [originalNumbersDialogOpen, setOriginalNumbersDialogOpen] = useState(false);
  const [factoryNumbersDialogOpen, setFactoryNumbersDialogOpen] = useState(false);
  const [dialogUnitName, setDialogUnitName] = useState("");
  const [dialogBarcodes, setDialogBarcodes] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<string>("units");
  const [attributeCatalog, setAttributeCatalog] = useState<AttributeCatalogItem[]>([])
  const product_code = useRef<HTMLInputElement>(null);
  const product_name = useRef<HTMLInputElement>(null);
  const initialized = useRef(false);
  useEffect(() => {
    // When the dialog opens or mode changes, default to the units tab
    if (visible) {
      setActiveTab("units");
    }
  }, [visible]);
  useEffect(() => {
    if (!visible || isService) return
    fetch("/api/product-attributes").then((response) => response.ok ? response.json() : []).then((data) => setAttributeCatalog(Array.isArray(data) ? data : [])).catch(() => setAttributeCatalog([]))
  }, [visible, isService])
  const createAttributeCatalogItem = async (name: string, value?: string) => {
    const cleanName = name.trim()
    const cleanValue = value?.trim() || ""
    if (!cleanName || (value !== undefined && !cleanValue)) return
    try {
      const response = await fetch("/api/product-attributes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: cleanName, value: cleanValue || undefined }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error || tr("تعذر إنشاء المتغير"))
      setAttributeCatalog((current) => {
        const existing = current.find((item) => item.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase())
        if (existing) return current.map((item) => item === existing && cleanValue && !item.values.includes(cleanValue) ? { ...item, values: [...item.values, cleanValue] } : item)
        return [...current, { name: cleanName, values: cleanValue ? [cleanValue] : [] }]
      })
      toast.current?.show({ severity: "success", summary: tr("نجاح"), detail: tr("تم إنشاء المتغير أو القيمة"), life: 1800 })
    } catch (error) {
      toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: error instanceof Error ? error.message : tr("تعذر الإنشاء"), life: 2500 })
    }
  }
  // إعداد «مجموعة الصنف اجباري» من إعدادات السندات العامة
  const [itemGroupMandatory, setItemGroupMandatory] = useState(false)
  // «جلب اخر رقم صنف تابع للمجموعة عند تعريف صنف جديد» (اعدادات عامة) — مفعّل افتراضياً (غير محفوظ = نعم)
  const codeByGroupRef = useRef(true)
  useEffect(() => {
    let cancelled = false
    fetch("/api/settings/system", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((data) => {
      const value = (data?.settings ?? data)?.item_group_mandatory
      const byGroup = (data?.settings ?? data)?.item_code_by_group
      codeByGroupRef.current = !(byGroup === false || String(byGroup).toLowerCase() === "false")
      if (!cancelled) setItemGroupMandatory(value === true || String(value).toLowerCase() === "true")
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [])

  const validateProduct = () => {
    if (formData.product_code === "") {
      toast.current?.show({
        severity: 'error',
        summary: tr("خطأ"),
        detail: isService ? tr("يجب ادخال رقم الخدمة") : tr("يجب ادخال رقم الصنف"),
        life: 1500
      });
      product_code.current?.focus();
      return false
    }
    if (formData.product_name === "") {
      toast.current?.show({
        severity: 'error',
        summary: tr("خطأ"),
        detail: isService ? tr("يجب ادخال اسم الخدمة") : tr("يجب ادخال اسم الصنف"),
        life: 1500
      });
      product_name.current?.focus();
      return false
    }
    // «مجموعة الصنف اجباري في ملف تعريف الصنف» — للأصناف لا الخدمات (الخادم يفحصها أيضاً)
    if (!isService && itemGroupMandatory && !(Number(formData.main_stock_id) > 0)) {
      toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: tr("مجموعة الصنف اجبارية — اختر مجموعة الصنف ثم احفظ"), life: 2500 })
      return false
    }
    if (!formData.units || formData.units.length === 0) {
      toast.current?.show({
        severity: "error",
        summary: tr("خطأ"),
        detail: tr("يجب ادخال وحدة واحدة على الاقل"),
        life: 1500,
      });
      product_name.current?.focus();
      return false;
    }
    const primaryUnit = [...formData.units].sort((a, b) => Number(a.ser || 0) - Number(b.ser || 0))[0];
    if (Number(primaryUnit?.to_main_qnty) !== 1) {
      toast.current?.show({
        severity: "error",
        summary: "\u062e\u0637\u0623",
        detail: "\u0627\u0644\u0639\u0644\u0627\u0642\u0629 \u0628\u0627\u0644\u0648\u062d\u062f\u0629 \u0627\u0644\u0631\u0626\u064a\u0633\u064a\u0629 \u0641\u064a \u0623\u0648\u0644 \u0648\u062d\u062f\u0629 \u064a\u062c\u0628 \u0623\u0646 \u062a\u0643\u0648\u0646 1",
        life: 3000,
      });
      setActiveTab("units");
      return false;
    }
    if (!formData.prices || formData.prices.length === 0) {
      toast.current?.show({
        severity: "error",
        summary: tr("خطأ"),
        detail: tr("يجب ادخال سعر بيع واحد على الاقل"),
        life: 1500,
      });
      return false;
    }

    // حاجز أخير عند الحفظ (بمعزل عن منع التفعيل التفاعلي بالخانات/القائمة نفسها) — يلتقط أي حالة
    // وصلت لهذا التعارض بطريقة لم تمر عبر onCheckedChange/onChange (كصنف مُحمَّل من بيانات قديمة
    // سابقة لهذا القيد).
    if (
      Number(formData.measurment_id || 1) !== 1 &&
      (formData.expiry_tracking || formData.serial_tracking || formData.batch_tracking)
    ) {
      toast.current?.show({
        severity: "error",
        summary: tr("خطأ"),
        detail: MEASUREMENT_TRACKING_CONFLICT_MSG,
        life: 3000,
      });
      return false;
    }

    const unitIds = new Set<number>();
    const scaleError = validateScaleProductBarcodes(formData.pos_sold_using_scale, [formData.barcode, ...(formData.units ?? []).flatMap(unit => unit.barcode_list ?? [])]);
    if (scaleError) {
      toast.current?.show({ severity: "error", summary: tr("باركود الميزان"), detail: scaleError, life: 4000 });
      return false;
    }
    const barcodeOwners = new Map<string, string>();
    for (const unit of formData.units ?? []) {
      if (unitIds.has(unit.unit_id)) {
        toast.current?.show({
          severity: "error",
          summary: tr("خطأ"),
          detail: tr("الوحدة {0} مكررة", unit.unit_name),
          life: 1500,
        });
        return false;
      }
      unitIds.add(unit.unit_id);
      for (const rawBarcode of unit.barcode_list ?? []) {
        const barcode = String(rawBarcode ?? "").trim();
        if (!barcode) continue;
        const key = barcode.toLocaleLowerCase("en");
        const previousUnit = barcodeOwners.get(key);
        if (previousUnit) {
          toast.current?.show({
            severity: "error",
            summary: tr("باركود مكرر"),
            detail: tr("الباركود {0} مكرر في وحدتي {1} و{2}", barcode, previousUnit, unit.unit_name || "بدون اسم"),
            life: 4000,
          });
          setActiveTab("units");
          return false;
        }
        barcodeOwners.set(key, unit.unit_name || "بدون اسم");
      }
    }

    const storeIds = new Set<number>();
    for (const store of formData.stores ?? []) {
      if (storeIds.has(store.store_id)) {
        toast.current?.show({
          severity: "error",
          summary: tr("خطأ"),
          detail: tr("المستودع {0} مكرر", store.store_name),
          life: 1500,
        });
        return false;
      }
      storeIds.add(store.store_id);
    }
    if (formData.prices && formData.prices.length > 0) {
      const priceKeys = new Set<string>();
      for (const price of formData.prices) {
        if (!unitIds.has(Number(price.unit_id))) {
          toast.current?.show({
            severity: "error",
            summary: tr("خطأ"),
            detail: tr("وحدة سعر البيع {0} غير مضافة إلى وحدات الصنف. اختر وحدة من وحدات الصنف.", price.unit_name || ""),
            life: 3000,
          });
          return false;
        }
        const key = `${price.unit_id}-${price.price_category_id}`;
        if (priceKeys.has(key)) {
          toast.current?.show({
            severity: "error",
            summary: tr("خطأ"),
            detail: tr("الوحدة {0} مع الفئة {1} مكررة", price.unit_name, price.price_name),
            life: 1500,
          });
          return false;
        }
        priceKeys.add(key);
      }
    }

    // Validate stores/warehouses
    if (formData.stores && formData.stores.length > 0) {
      const warehouseIds = new Set<number>();
      for (const store of formData.stores) {
        if (warehouseIds.has(store.store_id)) {
          toast.current?.show({
            severity: "error",
            summary: tr("خطأ"),
            detail: tr("المستودع {0} مكرر", store.store_name),
            life: 1500,
          });
          return false;
        }
        warehouseIds.add(store.store_id);
      }
    }

    const attributeNames = new Set<string>()
    for (const attribute of formData.attributes || []) {
      const name = attribute.name.trim()
      if (!name || attribute.values.length === 0) {
        setActiveTab("attributes")
        toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: tr("يجب كتابة اسم الخاصية وإضافة قيمة واحدة على الأقل"), life: 3000 })
        return false
      }
      const key = name.toLocaleLowerCase()
      if (attributeNames.has(key)) {
        setActiveTab("attributes")
        toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: tr("الخاصية {0} مكررة", name), life: 3000 })
        return false
      }
      attributeNames.add(key)
    }

    // اضافات المطعم: اسم ≤ 50 حرفاً بلا تكرار، وسعر بين 0 و1000
    const extraNames = new Set<string>()
    for (const extra of formData.restaurant_extras || []) {
      const name = String(extra.name || "").trim()
      const price = Number(extra.price || 0)
      const fail = (detail: string) => { setActiveTab("restaurant-extras"); toast.current?.show({ severity: "error", summary: tr("خطأ"), detail, life: 3000 }); return false }
      if (!name) return fail(tr("اكتب اسم الإضافة أو احذف السطر الفارغ"))
      if (name.length > 50) return fail(tr("اسم الإضافة {0} أطول من 50 حرفاً", name))
      if (!Number.isFinite(price) || price < 0 || price > 1000) return fail(tr("سعر الإضافة {0} يجب أن يكون بين 0 و1000", name))
      if (extraNames.has(name)) return fail(tr("الإضافة {0} مكررة", name))
      extraNames.add(name)
      if (extra.mode === "multi") {
        const options = extra.options || []
        if (!options.length) return fail(tr("أضف خيارات للإضافة {0} (اختيار واحد من متعدد)", name))
        const optionNames = new Set<string>()
        for (const option of options) {
          const optionName = String(option.name || "").trim()
          const optionPrice = Number(option.price || 0)
          if (!optionName) return fail(tr("اكتب اسم الخيار في الإضافة {0} أو احذفه", name))
          if (optionName.length > 50) return fail(tr("الخيار {0} أطول من 50 حرفاً", optionName))
          if (!Number.isFinite(optionPrice) || optionPrice < 0 || optionPrice > 1000) return fail(tr("سعر الخيار {0} يجب أن يكون بين 0 و1000", optionName))
          if (optionNames.has(optionName)) return fail(tr("الخيار {0} مكرر في الإضافة {1}", optionName, name))
          optionNames.add(optionName)
        }
      }
    }

    return true;
  }
  // خلية قيد التحرير في جدول (السعر مثلاً) تُعتمد قيمتها فقط عند Enter/Tab أو بعد فقد التركيز (بمهلة داخل Wijmo).
  // الانتقال لتبويب آخر يزيل الجدول من الصفحة قبل تلك المهلة، والحفظ بـ F3 من داخل الخلية يسبقها ⇐ كان السعر يُحفظ 0.
  // لذلك تُعتمد أي خلية مفتوحة صراحةً قبل تبديل التبويب وقبل الحفظ.
  function commitActiveGridEdits() {
    const root = formRootRef.current
    if (!root) return
    root.querySelectorAll<HTMLElement>(".wj-flexgrid").forEach((element) => {
      const grid = wjGrid.FlexGrid.getControl(element) as wjGrid.FlexGrid | null
      if (grid?.activeEditor) grid.finishEditing()
    })
  }

  const handleSaveProduct = async (): Promise<boolean | undefined> => {
    commitActiveGridEdits()
    try {
      const productNameEn = formData.product_name_en.trim()
      if (!(formData.id > 0 ? canUpdate : canCreate)) {
        toast.current?.show({
          severity: 'error',
          summary: '',
          detail: formData.id === 0 ? tr("لا يوجد لديك صلاحية اضافة صنف ") : tr("لا يوجد لديك صلاحية تعديل صنف"),
          life: 3000
        });
        return
      }
      setIsSubmitting(true)
      setError(null)
      setSuccess(null)

      const validateItem = validateProduct()
      if (!validateItem) {
        setIsSubmitting(false)
        return
      }
        const componentIds = new Set<number>()
        for (const component of manufacturingComponents) {
          if (Number(component.component_id) === Number(formData.id)) {
            setActiveTab("manufacturing-components")
            toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: tr("لا يمكن إضافة الصنف نفسه كمكون تصنيع"), life: 3000 })
            setIsSubmitting(false)
            return
          }
          if (componentIds.has(Number(component.component_id))) {
            setActiveTab("manufacturing-components")
            toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: tr("مكون التصنيع مكرر"), life: 3000 })
            setIsSubmitting(false)
            return
          }
          if (!Number.isFinite(Number(component.quantity)) || Number(component.quantity) <= 0) {
            setActiveTab("manufacturing-components")
            toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: tr("يجب أن تكون كمية كل مكون أكبر من صفر"), life: 3000 })
            setIsSubmitting(false)
            return
          }
          componentIds.add(Number(component.component_id))
        }

      // وحدة الجرد/الشراء/التقارير غير محددة لأي وحدة ⇐ تُسند للوحدة الأولى (والخادم يطبق نفس القاعدة)
      const savedUnits = (() => {
        const list = (formData.units || []).map((unit) => ({ ...unit }))
        const first = list.find((unit) => Number(unit.unit_id || 0) > 0)
        if (first) for (const column of Object.values(UNIT_ROLE_COLUMNS)) {
          if (!list.some((unit) => Number(unit.unit_id || 0) > 0 && (unit as any)[column] === true)) (first as any)[column] = true
        }
        return list
      })()
      setFormData((prev) => ({ ...prev, units: savedUnits }))

      const response = await fetch("/api/inventory/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...formData,
          units: savedUnits,
          product_name_en: productNameEn,
          type: isService ? 2 : 1,
          service_type: isService ? 1 : 0,
          ...(formData.id > 0 ? {} : {
            related_item_ids: relatedProducts.map((row) => row.related_id),
            related_items_mode: formData.related_items_mode,
            manufacturing_components: manufacturingComponents.map((row) => ({
              component_id: row.component_id, quantity: calculateManufacturingComponentQuantity(row), unit_id: row.unit_id,
              length: row.length, width: row.width, height: row.height, count: row.count, waste_percent: Number(row.waste_percent) || 0,
            })),
          }),
        }),
      })

      const responseData = await response.json()
      if (!response.ok) {
        throw new Error(responseData.error || responseData.message || tr("فشل في حفظ المنتج"))
      }
      const savedProductId = Number(responseData.id || responseData.productId || responseData.product?.id || formData.id)
      // الأصناف التابعة ومكونات التصنيع مستقلتان — تُحفظان معاً بدل واحدة بعد الأخرى
      if (savedProductId > 0 && formData.id > 0 && canUpdate) await Promise.all([saveRelatedProducts(savedProductId), saveManufacturingComponents(savedProductId)])

      setSuccess(formData.id ? "تم تحديث المنتج بنجاح ✅" : "تم إنشاء المنتج بنجاح ✅")
      toast.current?.show({
        severity: 'success',
        summary: tr("نجاح"),
        detail: tr("تمت العملية بنجاح ✅"),
        life: 3000
      });
      onSuccess?.(savedProductId > 0 ? savedProductId : undefined)
      notifyProductsChanged() // نوافذ بحث الأصناف المفتوحة (في أي تبويب) تُحدّث قائمتها
      // بعد الحفظ (إضافة أو تعديل): تفريغ الحقول وفتح سجل جديد برقم صنف جديد — مثل زر "جديد"
      if (canCreate) await reset_fields()
      else onHideDialog(true)
      return true

    } catch (err) {
      console.error("[ProductDialog] Error saving product:", err)
      toast.current?.show({
        severity: 'error',
        summary: tr("خطأ"),
        detail: err instanceof Error ? err.message : tr("فشلت العملية"),
        life: 5000
      });
      return false
    } finally {
      setIsSubmitting(false)
    }
  }

  const confirmDelete = async () => {
    setShowConfirm(false);
    popupHasClosed()
    await handleDeleteProduct(); // your existing function
  };

  const handleDeleteClick = (checkUnsaved: any) => {
    if (!canDelete) return

    const currentHash = getFormDataHash(formData);
    if (checkUnsaved === true && currentHash !== initialHash.current) {
      setShowUnsaved(true)
      return
    }

    if (!formData.id) {
      toast.current?.show({
        severity: 'warn',
        summary: tr("تنبيه"),
        detail: tr("لا يوجد صنف لحذفه"),
        life: 3000
      });
      return;
    }

    if (!canDelete) {
      toast.current?.show({
        severity: 'error',
        summary: '',
        detail: tr("لا يوجد لديك صلاحية حذف صنف"),
        life: 3000
      });
      return
    }

    setShowConfirm(true);
    popupHasCalled()
  };

  const handleDeleteProduct = async () => {
    if (!canDelete) return
    if (!formData.id) {
      toast.current?.show({
        severity: 'warn',
        summary: tr("تنبيه"),
        detail: tr("لا يوجد صنف لحذفه"),
        life: 3000
      });
      return;
    }

    setLoading(true)
    try {
      const response = await fetch(`/api/inventory/products?id=${formData.id}`, {
        method: "DELETE",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || tr("فشل في حذف الصنف"));
      }

      toast.current?.show({
        severity: 'success',
        summary: tr("نجاح"),
        detail: tr("تم حذف الصنف بنجاح ✅"),
        life: 3000
      });
      notifyProductsChanged()

      await reset_fields(); // clear form

    } catch (err) {
      console.error("Error deleting product:", err);
      // سبب الرفض من الخادم (مثل "لا يمكن حذف الصنف لارتباطه بحركات") في مكوّن الرسائل أعلى النموذج
      messagesRef.current?.clear?.()
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail: err instanceof Error && err.message ? err.message : tr("تعذر حذف الصنف"), life: 6000 }])
    } finally {
      setLoading(false)
    }
  };


  const getNewProductCode = async (groupId = 0): Promise<string> => {
    if (!canCreate) return ""
    try {
      // الخدمات: آخر رقم خدمة + 1، والأصناف: آخر رقم صنف + 1 (أو آخر رقم في مجموعة الصنف + 1)
      const res = await fetch(`/api/utilities/getLastProductCode?type=${isService ? "services" : "products"}${groupId > 0 ? `&group_id=${groupId}` : ""}`);
      if (!res.ok) {
        throw new Error(`Product code request failed with status ${res.status}`)
      }
      const data = await res.json();
      if (data?.lastCode === undefined || data?.lastCode === null) {
        throw new Error("Product code response does not contain lastCode")
      }
      return data.lastCode.toString();
    } catch (error) {
      console.warn("Unable to generate a new product code:", error)
      toast.current?.show({
        severity: "warn",
        summary: tr("تنبيه"),
        detail: tr("تعذر توليد رقم الصنف. تحقق من الاتصال ثم حاول مرة أخرى."),
        life: 4000,
      })
      return ""
    }
  };
  const [currentProductId, setCurrentProductId] = useState<number>(0);
  // موقع الصنف الحالي وعدد الأصناف الكلي لعرض "رقم السجل" وتفعيل أزرار التنقل بشكل صحيح
  const [recordPosition, setRecordPosition] = useState(0);
  const [recordTotal, setRecordTotal] = useState(0);
  // true إن كان للصنف الحالي (بمعرّفه) سطر واحد على الأقل بـvoucher_items_tbl ضمن سند لم يُلغَ
  // منطقياً (status != 3) — يُعطِّل خانات "له تاريخ صلاحية"/"له رقم متسلسل"/"له رقم تشغيلي" أدناه
  // إذ تغييرها بأثر رجعي على صنف استُخدِم فعلياً يُناقض بيانات تلك السطور القائمة. يُعاد ضبطه false
  // عند فتح صنف جديد (reset_fields) وعند كل تحميل صنف موجود (loadData) قبل الفحص الفعلي.
  const [isUsedInVouchers, setIsUsedInVouchers] = useState(false);
  const navigationRequestRef = useRef(0)
  const navigationBusyRef = useRef(false)

  // يُطبَّق على أي صنف مُحمَّل بنجاح (تصفّح تسلسلي أو اختيار مباشر عبر البحث بـByid) — مُستخرَجة
  // كدالة مشتركة بدل تكرارها لكل مسار، بعد أن كانت مسارات النجاح المختلفة (لا الأخطاء فقط) تُكرِّر
  // نفس تحويل الوحدات/الأسعار/المستودعات وضبط formData/initialHash/currentProductId حرفياً.
  const applyLoadedProduct = async (product: any) => {
    if (!canView) return
    // definitionsRef.current لا الحالة definitions — الحالة مُحدَّثة عبر setDefinitions (غير متزامنة،
    // تُطبَّق بالعرض التالي) بينما هذه الدالة تُستدعى من نفس تشغيلة useEffect التي استدعت
    // fetchDefinitions أصلاً (مرة واحدة فقط، محروسة بـinitialized.current)، فتبقى definitions هنا
    // دوماً بقيمتها الأولية الفارغة عند أول تحميل صنف — تماماً سبب ظهور اسم الوحدة/فئة السعر فارغين
    // بتبويب "أسعار البيع" عند فتح/حفظ صنف لأول مرة. نفس النمط الصحيح المُستخدَم أصلاً أدناه لـ
    // costCenterRows/brandRows.
    const unitsWithNames = (product.units ?? []).map((unit: any, index: number) => {
      const unitDef = definitionsRef.current.units.find((u: any) => u.id === unit.unit_id);
      return { ...unit, ser: index + 1, unit_name: unitDef?.unit_name || "", is_stock_count_unit: unit.is_stock_count_unit === true, is_purchase_unit: unit.is_purchase_unit === true, is_report_unit: unit.is_report_unit === true };
    });

    const pricesWithNames = (product.prices ?? []).map((price: any, index: number) => {
      const unitDef = definitionsRef.current.units.find((u: any) => u.id === price.unit_id);
      const priceCategoryDef = definitionsRef.current.price_category.find((p: any) => p.id === price.price_category_id);
      const currencyDef = definitionsRef.current.currencies.find((c: any) => c.id === price.currency_id);
      return {
        ...price,
        ser: index + 1,
        unit_name: unitDef?.unit_name || "",
        price_name: priceCategoryDef?.name || "",
        currency_name: currencyDef?.currency_name || "",
      };
    });

    const storesWithNames = (product.stores ?? []).map((store: any) => {
      const storeDef = definitionsRef.current.warehouses.find((w: any) => w.id === store.warehouse_id);
      return {
        ...store,
        store_name: storeDef?.warehouse_name || "",
        store_id: storeDef?.id || 0,
      };
    });

    const costCenterRows = buildCostCenterRows(product.cost_centers ?? [], definitionsRef.current.cost_center_types, definitionsRef.current.cost_centers);
    const brandRows = buildBrandRows(product.product_brands ?? [], definitionsRef.current.brand_types, definitionsRef.current.brands);

    const newFormData = {
      ...product,
      pos_sold_using_scale: isScaleProduct(product.pos_sold_using_scale),
      default_printer: product.default_printer || "",
      is_tobacco: product.is_tobacco === true || product.is_tobacco === "true",
      alu_enabled: product.alu_enabled === true || product.alu_enabled === "true",
      alu_series: product.alu_series || "",
      alu_die_no: product.alu_die_no || "",
      alu_kg_per_m: product.alu_kg_per_m != null ? Number(product.alu_kg_per_m) : "",
      alu_bar_length_m: product.alu_bar_length_m != null ? Number(product.alu_bar_length_m) : "",
      alu_thickness_mm: product.alu_thickness_mm != null ? Number(product.alu_thickness_mm) : "",
      alu_main_kind: aluminiumMainKind(product.alu_main_kind),
      alu_material_type: aluminiumMaterialType(product.alu_material_type) || (product.alu_enabled === true ? "profile" : ""),
      alu_color: product.alu_color || "",
      alu_glass_kind: product.alu_glass_kind || "",
      weight: product.weight != null ? Number(product.weight) : "",
      restaurant_extras: Array.isArray(product.restaurant_extras) ? product.restaurant_extras.map((extra: any) => ({
        name: String(extra?.name || ""), price: Number(extra?.price || 0), mode: extra?.mode === "multi" ? "multi" as const : "toggle" as const,
        options: (Array.isArray(extra?.options) ? extra.options : []).map((option: any) => ({ name: String(option?.name || ""), price: Number(option?.price || 0) })),
      })) : [],
      restaurant_extras_mode: product.restaurant_extras_mode === "multi" ? "multi" : "toggle",
      restaurant_followup_group_id: Number(product.restaurant_followup_group_id) > 0 ? Number(product.restaurant_followup_group_id) : null,
      product_type: Number(product.product_type ?? 1) || 1,
      units: unitsWithNames,
      prices: pricesWithNames,
      stores: storesWithNames,
      cost_centers: costCenterRows,
      product_brands: brandRows,
      default_store: product.default_store ?? 0,
      notes: product.notes ?? "",
      transaction_notes: product.transaction_notes ?? "",
      original_numbers: Array.isArray(product.original_numbers) ? product.original_numbers : [],
      factory_numbers: Array.isArray(product.factory_numbers) ? product.factory_numbers : [],
      branch_ids: Array.isArray(product.branch_ids) ? product.branch_ids : [],
      related_products: Array.isArray(product.related_products) ? product.related_products : [],
      // GET /api/inventory/ProductsNavigations/[navigationType] يُعيد "SELECT * FROM products"
      // خاماً — أعمدة الصلاحية/الدفعة الفعلية على الجدول هي has_expiry_date/has_batch_number لا
      // expiry_tracking/batch_tracking (المستخدَمان في formData وفي حفظ /api/inventory/products
      // POST)، فيُطابَق هنا صراحةً بدل الاعتماد على الانتشار الخام أعلاه (كان سيترك خانتي
      // "له تاريخ صلاحية"/"له رقم تشغيلي" غير مؤشَّرتين دوماً عند تعديل صنف قائم فعلياً يحملهما).
      expiry_tracking: Boolean(product.expiry_tracking ?? product.has_expiry_date ?? product.has_expiry ?? false),
      batch_tracking: Boolean(product.batch_tracking ?? product.has_batch_number ?? product.has_batch ?? false),
    };
    setFormData(newFormData);
    setRelatedProducts([])
    setManufacturingComponents([])
    if (Number(product.id) > 0) fetch(`/api/inventory/products/${product.id}/related-items`).then((r) => r.ok ? r.json() : []).then((rows) => setRelatedProducts(Array.isArray(rows) ? rows.map((row: RelatedProductItem, index: number) => ({ ...row, add_price: row.add_price !== false, no_kitchen_print: row.no_kitchen_print === true, quantity: Number(row.quantity) > 0 ? Number(row.quantity) : 1, product_id: Number(product.id), ser: index + 1 })) : [])).catch(() => setRelatedProducts([]))
    setRecipeCosts({ labor_cost: "", overhead_cost: "", packaging_cost: "", shelf_life_days: "" })
    if (Number(product.id) > 0) fetch(`/api/inventory/products/${product.id}/manufacturing-components?settings=1`).then((r) => r.ok ? r.json() : null).then((row) => { if (row) setRecipeCosts({ labor_cost: Number(row.labor_cost) ? String(row.labor_cost) : "", overhead_cost: Number(row.overhead_cost) ? String(row.overhead_cost) : "", packaging_cost: Number(row.packaging_cost) ? String(row.packaging_cost) : "", shelf_life_days: Number(row.shelf_life_days) ? String(row.shelf_life_days) : "" }) }).catch(() => undefined)
    if (Number(product.id) > 0) fetch(`/api/inventory/products/${product.id}/manufacturing-components`).then((r) => r.ok ? r.json() : []).then((rows) => setManufacturingComponents(Array.isArray(rows) ? rows.map((row: ManufacturingComponentItem, index: number) => ({ ...row, product_id: Number(product.id), ser: index + 1 })) : [])).catch(() => setManufacturingComponents([]))
    initialHash.current = getFormDataHash(newFormData);
    baselineCodeRef.current = String(newFormData.product_code || "");
    setCurrentProductId(product.id);
    setRecordPosition(Number(product.record_position) || 0);
    setRecordTotal(Number(product.record_total) || 0);
    setIsUsedInVouchers(false);
    fetch(`/api/inventory/products/${product.id}/voucher-usage`)
      .then((r) => (r.ok ? r.json() : { used: false }))
      .then((data) => setIsUsedInVouchers(Boolean(data?.used)))
      .catch(() => setIsUsedInVouchers(false));
    setLoading(false)
  };

  const loadData = async (
    navigationType: "first" | "previous" | "next" | "last" | "Byid",
    productId?: number, checkUnsaved?: any // explicitly pass ID when needed
  ) => {
    if (!canView) return
    const currentHash = getFormDataHash(formData);
    if (checkUnsaved === undefined) checkUnsaved = true
    if (checkUnsaved === true && currentHash !== initialHash.current && initialHash.current !== 0) {
      setShowUnsaved(true)
      setNextFunction(() => () => loadData(navigationType, productId, false));
      return
    }
    navigationBusyRef.current = true
    const requestId = navigationRequestRef.current + 1
    navigationRequestRef.current = requestId
    try {
      if (!canView) {
        toast.current?.show({
          severity: 'error',
          summary: '',
          detail: tr("لا يوجد لديك استعلام صنف"),
          life: 3000
        });
        return;
      }

      setLoading(true)
      let url = new URL(`/api/inventory/ProductsNavigations/${navigationType}`, location.origin);
      url.searchParams.set("type", isService ? "services" : "products");
      console.log("productId ",productId)
      // Determine ID to use
      if (navigationType === "Byid" && productId) {
        url.searchParams.set("id", String(productId));
      } else if (navigationType === "previous" || navigationType === "next") {
        url.searchParams.set("currentId", currentProductId.toString());
      }

      const res = await fetch(url.toString());
      if (requestId !== navigationRequestRef.current) return
      console.log("loadData response:", res);

      // Byid (اختيار صنف من نافذة البحث) له معالجة أخطاء مستقلة عن رسائل حدود التصفّح
      // (بداية/نهاية السجلات) التي لا معنى لها هنا أصلاً — طلب صنف بعينه بمعرّفه، لا تنقّل تسلسلي.
      if (navigationType === "Byid") {
        if (!res.ok) {
          const errorBody = await res.json().catch(() => null)
          toast.current?.show({
            severity: 'error',
            summary: '',
            detail: errorBody?.error === "No product found" ? tr("لم يتم العثور على الصنف") : (errorBody?.error || tr("تعذّر تحميل الصنف")),
            life: 3000
          });
          setLoading(false)
          return;
        }
        const product = await res.json();
        if (!product?.id) {
          toast.current?.show({ severity: 'error', summary: '', detail: tr("لم يتم العثور على الصنف"), life: 3000 });
          setLoading(false)
          return;
        }
        await applyLoadedProduct(product)
        return
      }

      if (!res.ok) {
        toast.current?.show({
          severity: 'error',
          summary: '',
          detail: navigationType === "previous" || navigationType === "first"
            ? tr("بداية السجلات")
            : tr("نهاية السجلات"),
          life: 3000
        });
        setLoading(false)
        return;
      }
      const product = await res.json();
      console.log("loadData product:", product);
      if (!product.id || product.id === currentProductId) {
        toast.current?.show({
          severity: 'error',
          summary: '',
          detail: navigationType === "previous" || navigationType === "first"
            ? tr("بداية السجلات")
            : tr("نهاية السجلات"),
          life: 3000
        });
        setLoading(false)
        return;
      }

      await applyLoadedProduct(product)
    } catch (err) {
      console.error(err);
      toast.current?.show({ severity: 'error', summary: '', detail: tr("تعذر تحميل بيانات الصنف"), life: 3000 })
    } finally {
      navigationBusyRef.current = false
      if (requestId === navigationRequestRef.current) setLoading(false)
    }
  };


  const handleBarcodeClick = (item: any) => {
    setDialogUnitName(item.unit_name);
    const existingBarcodes = item.barcode_list || [];
    setDialogBarcodes([...existingBarcodes]);

    setBarcodeDialogOpen(true);
  };
  const handleCloseBarcodeDialog = () => {
    setFormData(prev => {
      if (!prev.units) return prev; // nothing to update

      const updatedUnits = [...prev.units];

      if (!updatedUnits[unitCurrentRow]) {
        console.error("No unit found at unitCurrentRow", unitCurrentRow);
        return prev; // prevent crash
      }

      updatedUnits[unitCurrentRow] = {
        ...updatedUnits[unitCurrentRow],
        barcode_list: [...dialogBarcodes], // update barcodes
      };

      return {
        ...prev,
        units: updatedUnits,
      };
    });

    setBarcodeDialogOpen(false);
  };
  const handleDeleteUnit = (index: number) => {
    setFormData(prev => {
      if (!prev.units) return prev; // nothing to delete

      const updatedUnits = prev.units
        .filter((_, i) => i !== index) // remove the unit at index
        .map((unit, i) => ({ ...unit, ser: i + 1 })); // reindex `ser`

      // أسعار البيع المعرّفة على وحدة حُذفت (ولم تبقَ بسطر آخر) تُحذف معها — لا تبقى على وحدة غير موجودة بالصنف
      const removedUnitId = Number(prev.units[index]?.unit_id) || 0
      const stillUsed = updatedUnits.some((unit) => Number(unit.unit_id) === removedUnitId)
      const prices = removedUnitId && !stillUsed
        ? (prev.prices ?? []).filter((price) => Number(price.unit_id) !== removedUnitId).map((price, i) => ({ ...price, ser: i + 1 }))
        : prev.prices

      return {
        ...prev,
        units: updatedUnits,
        prices,
      };
    });
  };

  const handleDeletePrice = (index: number) => {
    setFormData(prev => {
      if (!prev.prices) return prev; // nothing to delete

      const updatedPrices = prev.prices
        .filter((_, i) => i !== index) // remove the price at index
        .map((price, i) => ({ ...price, ser: i + 1 })); // reindex `ser`

      return {
        ...prev,
        prices: updatedPrices,
      };
    });
  };

  const handleDeleteStore = (index: number) => {
    setFormData(prev => {
      if (!prev.stores) return prev; // nothing to delete

      const updatedPrices = prev.stores
        .filter((_, i) => i !== index) // remove the price at index
        .map((store, i) => ({ ...store, ser: i + 1 })); // reindex `ser`

      return {
        ...prev,
        stores: updatedPrices,
      };
    });
  };

  const updateUnitRow = (index: number, patch: Partial<UnitItem>) => {
    setFormData((prev) => {
      const units = [...(prev.units ?? [])]
      if (!units[index]) return prev
      const oldUnitId = Number(units[index].unit_id) || 0
      units[index] = { ...units[index], ...patch }
      const newUnitId = Number(units[index].unit_id) || 0
      // تغيير وحدة السطر (مثلاً قطعة ← كرتونة): أسطر "أسعار البيع" المعرّفة على الوحدة القديمة تنتقل للوحدة الجديدة —
      // كانت تبقى على القديمة فيظهر بتبويب الأسعار اسم الوحدة السابق (ما لم تبقَ الوحدة القديمة مستخدمة بسطر آخر)
      if (patch.unit_id === undefined || !oldUnitId || oldUnitId === newUnitId || units.some((unit) => Number(unit.unit_id) === oldUnitId)) {
        return { ...prev, units }
      }
      const prices = (prev.prices ?? []).map((price) =>
        Number(price.unit_id) === oldUnitId ? { ...price, unit_id: newUnitId, unit_name: String(units[index].unit_name || "") } : price,
      )
      return { ...prev, units, prices }
    })
  }

  const updatePriceRow = (index: number, patch: Partial<PriceItem>) => {
    setFormData((prev) => {
      const prices = [...(prev.prices ?? [])]
      if (!prices[index]) return prev
      prices[index] = { ...prices[index], ...patch }
      return { ...prev, prices }
    })
  }

  const moveGridOnEnter = (grid: wjGrid.FlexGrid, event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    const selection = grid.selection
    if (!selection || selection.row < 0 || selection.col < 0) return
    event.preventDefault()
    event.stopPropagation()
    grid.finishEditing()
    const editableColumns = grid.columns.filter((column: any) => column.visible && !column.isReadOnly)
    const current = editableColumns.findIndex((column: any) => column.index === selection.col)
    let row = selection.row
    let column = editableColumns[current + 1]
    if (!column) { row += 1; column = editableColumns[0] }
    if (!column || row >= grid.rows.length) return
    grid.select(row, column.index)
    grid.startEditing(true, row, column.index)
  }

  const updateStoreRow = (index: number, patch: Partial<StoreItem>) => {
    setFormData((prev) => {
      const stores = [...(prev.stores ?? [])]
      if (!stores[index]) return prev
      stores[index] = { ...stores[index], ...patch }
      return { ...prev, stores }
    })
  }

  const countries = [
    "السعودية",
    "الإمارات",
    "الكويت",
    "قطر",
    "البحرين",
    "عمان",
    "الأردن",
    "لبنان",
    "سوريا",
    "العراق",
    "مصر",
    "المغرب",
    "تونس",
    "الجزائر",
    "أخرى",
  ]

  const initialHash = useRef(0);
  // رقم السجل المعروض (أو الرقم المولَّد للجديد) — مغادرة حقل الرقم دون تغييره لا تعيد تحميل شيء
  const baselineCodeRef = useRef("");
  const hashCode = (str: string) => {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const chr = str.charCodeAt(i);
      hash = (hash << 5) - hash + chr;
      hash |= 0; // Convert to 32bit integer
    }
    return hash;
  };

  const getFormDataHash = (data: any) => {
    return hashCode(JSON.stringify(data));
  };

  const stockStatuses = ["متوفر", "تحت الحد الأدنى", "نفد المخزون", "محجوز", "تالف"]
  const doHotKeys = useRef(true)
  const reset_fields = async (from_code = 0, code = "") => {
    if (!canCreate) {
      setFormData({ ...initialFormData })
      setCurrentProductId(0)
      initialHash.current = getFormDataHash(initialFormData)
      return
    }
    // Cancel any product navigation still in flight. Otherwise a slow response
    // can overwrite the new blank form after the user presses "جديد".
    navigationRequestRef.current += 1
    navigationBusyRef.current = false
    
    let newCode = code;
    if (from_code === 0) newCode = await getNewProductCode();
    console.log("from_code ",from_code ," code ",code," newCode ",newCode)

    // --- Units ---
    const firstUnit = definitionsRef.current.units[0] || { id: 0, unit_name: "" };
    const newUnit: UnitItem = {
      id: 0,
      unit_id: firstUnit.id,
      unit_name: firstUnit.unit_name,
      to_main_qnty: 1,
      ser: 1,
      barcode_list: [],
      // الوحدة الأولى للصنف الجديد: وحدة الجرد والشراء والتقارير افتراضياً
      is_stock_count_unit: true, is_purchase_unit: true, is_report_unit: true,
    };

    // --- Prices ---
    const firstPriceCategory = definitionsRef.current.price_category[0] || { id: 0, name: "" };
    const firstCurrency = definitionsRef.current.currencies[0] || { id: 0, currency_name: "" };
    const newPrice: PriceItem = {
      id: 0,
      price_category_id: firstPriceCategory.id,
      price_name: firstPriceCategory.name,
      ser: 1,
      unit_id: firstUnit.id,
      unit_name: firstUnit.unit_name,
      currency_id: firstCurrency.id,
      currency_name: firstCurrency.currency_name,
    };

    // --- Stores ---
    const firstStore = definitionsRef.current.warehouses[0] || { id: 0, warehouse_name: "" };
    const newStore: StoreItem = {
      id: 0,
      ser: 1,
      store_id: firstStore.id,
      store_name: firstStore.warehouse_name,
      quantity: 0,
    };

    // --- Build new form data ---
    const costCenterRows = buildCostCenterRows([], definitionsRef.current.cost_center_types, definitionsRef.current.cost_centers);
    const brandRows = buildBrandRows([], definitionsRef.current.brand_types, definitionsRef.current.brands);

    const defaultProductAccounts = await loadProductAccountDefaults()

    let newFormData = {
      ...initialFormData,
      product_code: newCode,
      units: [newUnit],
      prices: [newPrice],
      stores: [newStore],
      cost_centers: costCenterRows,
      product_brands: brandRows,
      type: isService ? 2 : 1,
      service_type: isService ? 1 : 0,
      ...defaultProductAccounts,
      tax_classification_id: definitionsRef.current.tax_classifications?.[0]?.id || 0,
    };

    if (definitionsRef.current.currencies.length > 0) {
      newFormData.currency_id = definitionsRef.current.currencies[0].id;
    }

    setFormData(newFormData);
    setRelatedProducts([])
    setManufacturingComponents([])
    initialHash.current = getFormDataHash(newFormData);
    baselineCodeRef.current = String(newFormData.product_code || "");
    setCurrentProductId(0);
    setRecordPosition(0);
    fetch(`/api/inventory/ProductsNavigations/count?type=${isService ? "services" : "products"}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data) setRecordTotal(Number(data.total) || 0) })
      .catch(() => undefined);
    setIsUsedInVouchers(false);
    setActiveTab("units");

    product_name.current?.focus();
  };


  const onNew = async (checkUnsaved: any) => {
    if (!canCreate) return
    const currentHash = getFormDataHash(formData);
    if (checkUnsaved === true && currentHash !== initialHash.current) {
      setShowUnsaved(true)
      setNextFunction(() => () => reset_fields());
      return
    }
    setLoading(true)
    try {
      await reset_fields()
    } finally {
      setLoading(false)
    }

  }

  useEffect(() => {
    if (initialized.current) {
      const requestedId = Number(editingProduct?.id || 0)
      if (visible && requestedId > 0 && requestedId !== currentProductId) void loadData("Byid", requestedId, false)
      return;
    }
    initialized.current = true;
    const initFormData = async () => {
      setLoading(true)
      try {
        await fetchDefinitions();
        if (editingProduct) {
          await loadData("Byid", editingProduct.id);
        } else {
          // Populate from initial form data + first currency if available
          await reset_fields()
        }
      } catch (error) {
        console.warn("Unable to initialize compact product form:", error)
        toast.current?.show({
          severity: "error",
          summary: tr("خطأ في الاتصال"),
          detail: tr("تعذر تحميل بيانات الصنف. تحقق من الاتصال ثم حاول مرة أخرى."),
          life: 5000,
        })
      } finally {
        setLoading(false)
      }
    };

    void initFormData();
  }, [editingProduct?.id, visible, canView, canCreate]);

  // يضمن ظهور مراكز التكلفة في الشبكة حتى لو اكتمل جلبها (fetchDefinitions) بعد استدعاء
  // reset_fields/loadData بلحظة — نفس مصدر البيانات المستخدَم في unified-accounts-refactored.tsx
  // (/api/cost-center-types و/api/cost-centers)، لكن هنا يُعاد بناء صفوف formData.cost_centers من
  // التعريفات فور توفّرها إن كانت الشبكة لا تزال فارغة رغم توفّر أنواع مراكز التكلفة.
  useEffect(() => {
    if (definitions.cost_center_types.length === 0) return
    if ((formData.cost_centers?.length ?? 0) > 0) return
    const costCenterRows = buildCostCenterRows(formData.cost_centers ?? [], definitions.cost_center_types, definitions.cost_centers)
    // صفوف محسوبة لا تعديل من المستخدم: يُحدَّث خط الأساس معها إن كان النموذج غير معدَّل (لا رسالة "تم تعديل السجل" زائفة)
    const wasClean = getFormDataHash(formData) === initialHash.current
    const next = { ...formData, cost_centers: costCenterRows }
    setFormData(next)
    if (wasClean) initialHash.current = getFormDataHash(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [definitions.cost_center_types, definitions.cost_centers])

  // نفس منطق تأثير مراكز التكلفة أعلاه تماماً لكن للعلامات التجارية
  useEffect(() => {
    if (definitions.brand_types.length === 0) return
    if ((formData.product_brands?.length ?? 0) > 0) return
    const brandRows = buildBrandRows(formData.product_brands ?? [], definitions.brand_types, definitions.brands)
    const wasClean = getFormDataHash(formData) === initialHash.current
    const next = { ...formData, product_brands: brandRows }
    setFormData(next)
    if (wasClean) initialHash.current = getFormDataHash(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [definitions.brand_types, definitions.brands])

  const popupHasCalled = () => {
    doHotKeys.current = false
  };
  const popupHasClosed = () => {
    doHotKeys.current = true

  };


  useEffect(() => {
    if (!visible) return; // attach only when dialog is open

    const handler = (e: KeyboardEvent) => { if (!workspaceTabActive.current) return;
      /*if (e.key === "Escape") {
        e.preventDefault();
        if (doHotKeys.current) onHideDialog(doHotKeys.current); // close only your nested popup
      }*/
      // F3 حفظ / F9 حذف / F4 نسخ / F5 جديد: UniversalToolbar (lib/hotkeys.ts)
      if (e.key === "F7") {
        e.preventDefault();
        if (activeTab === "related") deleteRelatedProduct(relatedProductRow ?? -1)
      }
    };

    window.addEventListener("keydown", handler, true); // ✅ capture phase
    return () => window.removeEventListener("keydown", handler, true);
  }, [visible, onHideDialog, handleDeleteClick]);

  const formRootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!visible || !formRootRef.current) return;
    const root = formRootRef.current
    // Enter = Tab يعمل ما لم تكن نافذة منبثقة مفتوحة فعلاً فوق النموذج — لا يعتمد على doHotKeys وحده
    // (علَم يدوي قد يبقى false إن لم يُستدعَ popupHasClosed بعد نافذة ما، فيتوقف Enter في النموذج كله)
    const enabled = { get current() { return doHotKeys.current || !isPopupOpenOver(root) } }
    return attachEnterAsTab(root, enabled);
  }, [visible]);


  const adjustCode = (code: string, codeLen: number = 10): string => {
    if (!code || !code.trim()) return '';

    code = code.trim().toUpperCase();

    // Separate prefix (letters) and numeric part
    const match = code.match(/^([A-Z]*)(\d*)$/);
    if (!match) return code; // invalid pattern (contains symbols)

    let [, prefix, numPart] = match;
    const padLen = Math.max(codeLen - prefix.length, 0);
    const paddedNum = numPart.padStart(padLen, '0');

    return `${prefix}${paddedNum}`;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    handleSaveProduct()
  }

  const updateFormData = (field: keyof ProductFormData, value: any) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

  const copySelectedAccountToAllItems = async () => {
    if (!copyAccountField) return
    // حساب فارغ يُنسخ كـ null (يُفرَّغ الحساب في الأصناف التالية)
    const accountId = Number(formData[copyAccountField]) > 0 ? Number(formData[copyAccountField]) : null
    if (!(Number(formData.id) > 0)) return
    setCopyAccountBusy(true)
    try {
      const response = await fetch("/api/inventory/products/copy-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field: copyAccountField, account_id: accountId, after_product_id: Number(formData.id) }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error || tr("تعذر نسخ الحساب إلى الأصناف"))
      toast.current?.show({
        severity: "success",
        summary: tr("تم النسخ"),
        detail: tr("تم تحديث الحساب في {0} صنف", Number(data.updated_count || 0)),
        life: 3500,
      })
      setCopyAccountField(null)
    } catch (error) {
      toast.current?.show({
        severity: "error",
        summary: tr("خطأ"),
        detail: error instanceof Error ? error.message : tr("تعذر نسخ الحساب إلى الأصناف"),
        life: 3500,
      })
    } finally {
      setCopyAccountBusy(false)
    }
  }

  const fetchAccountById = async (accountId: number) => {
    if (!Number.isInteger(accountId) || accountId <= 0) return null
    try {
      const response = await fetch(`/api/accounts/${accountId}`)
      if (!response.ok) return null
      return await response.json()
    } catch (error) {
      console.error("Failed to load account by id:", error)
      return null
    }
  }

  const loadProductAccountDefaults = async () => {
    try {
      const response = await fetch("/api/settings/system")
      if (!response.ok) return {}
      const settings = await response.json()
      const accountKeys = [
        { setting: "default_selling_account_id", idKey: "selling_account_id", codeKey: "selling_account_code" },
        { setting: "default_purchase_account_id", idKey: "purchase_account_id", codeKey: "purchase_account_code" },
        { setting: "default_selling_returns_account_id", idKey: "selling_returns_account_id", codeKey: "selling_returns_account_code" },
        { setting: "default_purchase_returns_account_id", idKey: "purchase_returns_account_id", codeKey: "purchase_returns_account_code" },
        { setting: "default_stock_end_account_id", idKey: "stock_end_account_id", codeKey: "stock_end_account_code" },
        { setting: "default_stock_start_account_id", idKey: "stock_start_account_id", codeKey: "stock_start_account_code" },
        { setting: "default_production_account_id", idKey: "production_account_id", codeKey: "production_account_code" },
        { setting: "default_municipality_service_account_id", idKey: "municipality_service_account_id", codeKey: "municipality_service_account_code" },
        { setting: "default_lsti3mal_account_id", idKey: "lsti3mal_account_id", codeKey: "lsti3mal_account_code" },
      ]

      const defaults: Partial<ProductFormData> = {}
      const accountPromises = accountKeys.map(async ({ setting, idKey, codeKey }) => {
        const accountId = Number(settings[setting])
        if (!Number.isInteger(accountId) || accountId <= 0) {
          return null
        }
        const account = await fetchAccountById(accountId)
        if (!account) return null
        defaults[idKey as keyof ProductFormData] = account.id
        defaults[codeKey as keyof ProductFormData] = account.code
        return null
      })
      await Promise.all(accountPromises)
      return defaults
    } catch (error) {
      console.error("Error loading product account defaults:", error)
      return {}
    }
  }

  const validateProductCode = (code: string): boolean => {
    // يجب أن يكون الكود بحد أقصى 10 خانات (كان 8 — طول التوليد التلقائي بـ
    // app/api/utilities/getLastProductCode أصبح 10 خانات) ويحتوي على أرقام وحروف إنجليزية فقط
    const regex = /^[A-Za-z0-9]{1,10}$/
    return regex.test(code)
  }
  const gridStyle = {
    maxHeight: '30vh',
    minHeight: '30vh',
    transition: 'all 0.3s ease-in-out',
  };
  // بروفيل الألمنيوم: يولّد وحدات البار/الكيلو/المتر بعلاقاتها المحسوبة من وزن المتر وطول البار
  const [aluBusy, setAluBusy] = useState(false)
  // بدائل الصنف (/api/aluminium/alternatives) — خارج formData فلا تؤثر على «تغييرات غير محفوظة»
  const [alternatives, setAlternatives] = useState<Array<{ id: number; product_code: string; product_name: string }>>([])
  const [alternativesBusy, setAlternativesBusy] = useState(false)
  const [alternativeSearchOpen, setAlternativeSearchOpen] = useState(false)
  useEffect(() => {
    const id = Number(formData.id)
    setAlternatives([])
    if (!(id > 0)) return
    let cancelled = false
    fetch(`/api/aluminium/alternatives?product_id=${id}`, { cache: "no-store" }).then((response) => response.ok ? response.json() : null)
      .then((body) => { if (!cancelled && Array.isArray(body?.alternatives)) setAlternatives(body.alternatives) }).catch(() => {})
    return () => { cancelled = true }
  }, [formData.id])
  const saveAlternativeIds = async (ids: number[]) => {
    setAlternativesBusy(true)
    try {
      const response = await fetch("/api/aluminium/alternatives", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ product_id: Number(formData.id), alternative_ids: ids }) })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || tr("تعذر حفظ البدائل"))
      setAlternatives(body.alternatives || [])
    } catch (error) {
      toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: error instanceof Error ? error.message : tr("تعذر حفظ البدائل"), life: 3000 })
    } finally {
      setAlternativesBusy(false)
    }
  }
  const generateAluminiumUnits = async () => {
    const factors = aluminiumUnitFactors(formData)
    if (!factors) {
      toast.current?.show({ severity: "warn", summary: tr("تنبيه"), detail: tr("أدخل وزن المتر وطول البار أولاً"), life: 3000 })
      return
    }
    setAluBusy(true)
    try {
      const response = await fetch("/api/aluminium/units", { method: "POST" })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !body?.units) throw new Error(body?.error || tr("تعذر تجهيز وحدات الألمنيوم"))
      const units = body.units as Record<AluminiumMainKind, { id: number; unit_name: string }>
      // وحدات أُنشئت للتو ⇐ تحديث تعريف الوحدات في الشاشة (قائمة الوحدات في الجدول)
      if (Object.values(units).some((unit) => !definitionsRef.current.units.some((row: any) => Number(row.id) === unit.id))) {
        const refreshed = await fetch("/api/units").then((r) => r.ok ? r.json() : null).catch(() => null)
        if (Array.isArray(refreshed)) { definitionsRef.current.units = refreshed; setDefinitions((prev) => ({ ...prev, units: refreshed })) }
      }
      const main = aluminiumMainKind(formData.alu_main_kind)
      const current = [...(formData.units || [])].sort((a, b) => Number(a.ser || 0) - Number(b.ser || 0))
      // صنف محفوظ: تغيير الوحدة الرئيسية يُفسد كميات حركاته السابقة ⇐ ممنوع من هنا
      if (Number(formData.id) > 0 && current[0] && Number(current[0].unit_id) > 0 && Number(current[0].unit_id) !== units[main].id) {
        toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: tr("الوحدة الرئيسية لصنف محفوظ هي «{0}» — اختر نوع الوحدة الرئيسية المطابق لها", current[0].unit_name || ""), life: 5000 })
        return
      }
      const kinds: AluminiumMainKind[] = [main, ...(["bar", "kg", "meter"] as AluminiumMainKind[]).filter((kind) => kind !== main)]
      setFormData((prev) => {
        const existing = prev.units || []
        const rows = kinds.map((kind, index) => {
          const unit = units[kind]
          const old = existing.find((row) => Number(row.unit_id) === unit.id)
          return {
            ...(old || { id: 0, barcode_list: [] }),
            unit_id: unit.id, unit_name: unit.unit_name, to_main_qnty: factors[kind], ser: index + 1,
            // الشراء بالكيلو غالباً، والجرد والتقارير بالوحدة الرئيسية
            is_stock_count_unit: kind === main, is_purchase_unit: kind === "kg", is_report_unit: kind === main,
          } as UnitItem
        })
        const others = existing.filter((row) => Number(row.unit_id) > 0 && !rows.some((item) => item.unit_id === Number(row.unit_id)))
          .map((row, index) => ({ ...row, ser: rows.length + index + 1, is_stock_count_unit: false, is_purchase_unit: false, is_report_unit: false }))
        return { ...prev, units: [...rows, ...others] }
      })
      toast.current?.show({ severity: "success", summary: tr("نجاح"), detail: tr("تم توليد وحدات البار والكيلو والمتر — راجعها في تبويب الوحدات ثم احفظ"), life: 3500 })
    } catch (error) {
      toast.current?.show({ severity: "error", summary: tr("خطأ"), detail: error instanceof Error ? error.message : tr("تعذر تجهيز وحدات الألمنيوم"), life: 3000 })
    } finally {
      setAluBusy(false)
    }
  }

  const handleAddUnit = async () => {
    setFormData(prev => {
      const units = prev.units || [];
      const maxSer = units.reduce((max, row) => (row.ser > max ? row.ser : max), 0);

      const firstUnit = definitionsRef.current.units[0] || { id: 0, unit_name: "" }; // fallback

      const newUnit: UnitItem = {
        id: 0,                       // temporary unique id
        unit_id: firstUnit.id,       // first unit id
        unit_name: firstUnit.unit_name, // first unit name
        to_main_qnty: 1,                  // default value
        ser: maxSer + 1,
        barcode_list: [],
        // أول وحدة تُضاف ⇐ الأدوار الثلاثة محددة؛ ما بعدها بلا أدوار (وحدة واحدة لكل دور)
        ...(() => {
          const first = !units.some((row) => Number(row.unit_id || 0) > 0)
          return { is_stock_count_unit: first, is_purchase_unit: first, is_report_unit: first }
        })(),
      };
      return {
        ...prev,
        units: [...units, newUnit],
      };
    });
  };


  const handleAddPriceRow = async () => {
    setFormData(prev => {
      const prevPrices = prev.prices || [];
      const maxSer = prevPrices.reduce((max, row) => (row.ser > max ? row.ser : max), 0);

      const firstPrice = definitionsRef.current.price_category[0] || { id: 0, name: "" };
      const productUnit = prev.units?.[0];
      const firstUnit = productUnit ? { id: productUnit.unit_id, unit_name: productUnit.unit_name || "" } : { id: 0, unit_name: "" };
      const firstCurrency = definitionsRef.current.currencies[0] || { id: 0, currency_name: "" };

      const newPrice: PriceItem = {
        id: 0,
        price_category_id: firstPrice.id,
        price_name: firstPrice.name,
        ser: maxSer + 1,
        unit_id: firstUnit.id,
        unit_name: firstUnit.unit_name,
        currency_id: firstCurrency.id,
        currency_name: firstCurrency.currency_name,
        price: 0,
      };

      return {
        ...prev,
        prices: [...prevPrices, newPrice],
      };
    });
  };


  const handleAddStoreRow = async () => {
    setFormData(prev => {
      const prevStores = prev.stores || [];
      const maxSer = prevStores.reduce((max, row) => (row.ser > max ? row.ser : max), 0);

      const firstStore = definitionsRef.current.warehouses[0] || { id: 0, warehouse_name: "" };

      const newStore: StoreItem = {
        id: 0,
        ser: maxSer + 1,
        store_id: firstStore.id,
        store_name: firstStore.warehouse_name,
        quantity: 0,
      };

      return {
        ...prev,
        stores: [...prevStores, newStore],
      };
    });
  };


  // تبويبات الوحدات/الأسعار/المستودعات/مراكز التكلفة تُصيَّر عبر <DataGridView> (نفس مكوّن سندات
  // الحركة/الاستلام لتوحيد الشكل) — أعمدة الاختيار (اسم الوحدة/فئة السعر/عملة البيع/المستودع/حالة
  // مركز التكلفة) للقراءة فقط بجانبها زر بحث يفتح SimpleListPicker، بدل Column.editor مباشرةً
  // (DataGridView الفعلي يتطلّب عنصر تحكم Wijmo حقيقياً واحداً ثابتاً للعمود بأكمله — انظر
  // editor?: Control | null في @grapecity/wijmo.react.grid/index.d.ts — لا دالة تُستدعى لكل خلية؛
  // محاولة سابقة بدالة تُعيد <div> فيه wjcInput.ComboBox مُنشأ يدوياً كانت تتحطّم فوراً عند فتح
  // "صنف جديد" بخطأ Wijmo الداخلي "Element is already hosting a control"). هذا النمط (نص + زر بحث)
  // مطابق تماماً لبقية أعمدة الاختيار في شاشات السندات (بحث صنف/مستودع/وحدة/حساب).
  const selectionChanged = (s: wjGrid.FlexGrid, e: wjGrid.CellRangeEventArgs) => {
    setUnitCurrentRow(Math.max(0, s.selection.row));
  }
  const cellEditEnded = (s: wjGrid.FlexGrid, e: wjGrid.CellRangeEventArgs) => {
    const editedItem = s.rows[e.row]?.dataItem;
    const colName = s.columns[e.col]?.name;
    // وحدة الجرد/الشراء/التقارير: وحدة واحدة فقط لكل دور — تأشير وحدة يلغي تأشير البقية
    if (editedItem && colName && (Object.values(UNIT_ROLE_COLUMNS) as string[]).includes(colName)) {
      const checked = editedItem[colName] === true;
      setFormData((prev) => ({
        ...prev,
        units: (prev.units || []).map((unit) => Number(unit.ser) === Number(editedItem.ser) ? { ...unit, [colName]: checked } : checked ? { ...unit, [colName]: false } : unit),
      }));
      return;
    }
    if (!editedItem || colName !== "to_main_qnty") return;
    const isPrimaryUnit = Number(editedItem.ser) === 1;
    const raw = Number(editedItem.to_main_qnty);
    const isValid = Number.isFinite(raw) && raw >= 0.000001 && raw <= 100000;
    if (isPrimaryUnit && raw !== 1) {
      toast.current?.show({
        severity: "error",
        summary: "\u062e\u0637\u0623",
        detail: "\u0627\u0644\u0639\u0644\u0627\u0642\u0629 \u0628\u0627\u0644\u0648\u062d\u062f\u0629 \u0627\u0644\u0631\u0626\u064a\u0633\u064a\u0629 \u0641\u064a \u0623\u0648\u0644 \u0648\u062d\u062f\u0629 \u064a\u062c\u0628 \u0623\u0646 \u062a\u0643\u0648\u0646 1",
        life: 3000,
      });
    }
    const value = isPrimaryUnit ? 1 : isValid ? raw : 1;
    if (!isValid && !isPrimaryUnit) {
      toast.current?.show({
        severity: "error",
        summary: tr("خطأ"),
        detail: tr("العلاقة بالوحدة الرئيسية يجب أن تكون رقماً بين 0.000001 و100000"),
        life: 3000,
      });
    }
    editedItem.to_main_qnty = value;
    setFormData((prev) => {
      const units = [...(prev.units || [])];
      const unitIndex = units.findIndex((unit) => Number(unit.ser) === Number(editedItem.ser));
      const targetIndex = unitIndex >= 0 ? unitIndex : e.row;
      if (!units[targetIndex]) return prev;
      units[targetIndex] = { ...units[targetIndex], to_main_qnty: value };
      return { ...prev, units };
    });
  };

  const getScheme = () => {
    let scheme = {
      name: 'UnitsScheme_Table',
      responsiveColumnIndex: 2,
      columns: [
        {
          header: "##", name: "ser", width: 50
        },
        { header: "id", name: "id", width: 150, visible: false },
        { header: tr("رقم الوحدة"), name: "unit_id", width: 150, visible: false },
        {
          header: tr("اسم الوحدة"),
          name: "unit_name",
          width: "*",
          minWidth: 180,
          isReadOnly: true,
        },
        {
          name: "btnSearchUnit",
          header: " ",
          width: 56,
          buttonBody: "button" as const,
          align: "center" as const,
          title: tr("بحث"),
          iconType: "search",
          isReadOnly: true,
          // ser (رقم تسلسلي مُخزَّن على الصف نفسه وقت البناء) لا ctx.row.index — هذه الشبكة
          // sortable/filter مُفعَّلان، فقد يختلف ترتيب العرض المرئي عن الفهرس الفعلي في formData.units.
          onClick: (e: any, ctx: any) => {
            setUnitPickerRow(Number(ctx.row.dataItem?.ser || 0) - 1)
            setUnitPickerOpen(true)
          },
          visible: true,
          visibleInColumnChooser: true,
        },
        { header: tr("العلاقة بالرئيسية"), name: "to_main_qnty", width: 150, dataType: "Number", visible: true },
        { header: UNIT_ROLE_LABELS.stock_count, name: UNIT_ROLE_COLUMNS.stock_count, width: 110, dataType: 3, align: "center" as const },
        { header: UNIT_ROLE_LABELS.purchase, name: UNIT_ROLE_COLUMNS.purchase, width: 110, dataType: 3, align: "center" as const },
        { header: UNIT_ROLE_LABELS.report, name: UNIT_ROLE_COLUMNS.report, width: 120, dataType: 3, align: "center" as const },
        {
          header: tr("الباركود"),
          name: "barcode",
          buttonBody: "button" as const,
          width: 100,
          iconType: "barcode",
          title: tr("باركود"),
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            setUnitCurrentRow(Math.max(0, Number(ctx.row.dataItem?.ser || 1) - 1));
            handleBarcodeClick(ctx.row.dataItem);
          }
        },

        {
          header: "barcodeList",
          name: "barcode_list",
          width: 100,
          iconType: "barcode",
          isReadOnly: true,
          visible: false

        },
        {
          header: " ",
          name: "delete",
          width: 80,
          buttonBody: "button" as const,
          iconType: "delete",
          title: tr("حذف"),
          onClick: (e: any, ctx: any) => handleDeleteUnit(Number(ctx.row.dataItem?.ser || 0) - 1)
        }
      ],
    }
    return scheme;
  }

  const getPricesScheme = () => {
    let scheme = {
      name: 'PricesScheme_Table',
      responsiveColumnIndex: 2,
      columns: [
        { header: "##", name: "ser", width: 50 },
        { header: tr("رقم الفئة"), name: "price_category_id", width: 150, visible: false },
        {
          header: tr("فئة السعر"),
          name: "price_name",
          width: "*",
          minWidth: 180,
          isReadOnly: true,
        },
        {
          name: "btnSearchPriceCategory",
          header: " ",
          width: 56,
          buttonBody: "button" as const,
          align: "center" as const,
          title: tr("بحث"),
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            setPricesPickerField("category")
            setPricesPickerRow(Number(ctx.row.dataItem?.ser || 0) - 1)
            setPricesPickerOpen(true)
          },
          visible: true,
          visibleInColumnChooser: true,
        },
        { header: tr("رقم الوحدة"), name: "unit_id", width: 150, visible: false },
        {
          header: tr("اسم الوحدة"),
          name: "unit_name",
          width: "*",
          minWidth: 150,
          isReadOnly: true,
        },
        {
          name: "btnSearchPriceUnit",
          header: " ",
          width: 56,
          buttonBody: "button" as const,
          align: "center" as const,
          title: tr("بحث"),
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            setPricesPickerField("unit")
            setPricesPickerRow(Number(ctx.row.dataItem?.ser || 0) - 1)
            setPricesPickerOpen(true)
          },
          visible: true,
          visibleInColumnChooser: true,
        },
        { header: tr("السعر شامل الضريبة"), name: "price", width: 150 },
        { header: tr("رقم العملة"), name: "currency_id", width: 150, visible: false },
        {
          header: tr("عملة البيع"),
          name: "currency_name",
          width: 150,
          isReadOnly: true,
        },
        {
          name: "btnSearchPriceCurrency",
          header: " ",
          width: 56,
          buttonBody: "button" as const,
          align: "center" as const,
          title: tr("بحث"),
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            setPricesPickerField("currency")
            setPricesPickerRow(Number(ctx.row.dataItem?.ser || 0) - 1)
            setPricesPickerOpen(true)
          },
          visible: true,
          visibleInColumnChooser: true,
        },
        {
          header: " ",
          name: "delete",
          width: 80,
          buttonBody: "button" as const,
          iconType: "delete",
          title: tr("حذف"),
          onClick: (e: any, ctx: any) => handleDeletePrice(Number(ctx.row.dataItem?.ser || 0) - 1)
        }
      ],
    };
    return scheme;
  };
  const getStoresScheme = () => ({
    name: "warehouseInventory",
    responsiveColumnIndex: 0,
    columns: [
      { header: tr("رقم الستودع"), name: "store_id", width: 150, visible: false },
      {
        name: "store_name",
        header: tr("المستودع"),
        width: "*",
        minWidth: 180,
        isReadOnly: true,
      },
      {
        name: "btnSearchStore",
        header: " ",
        width: 56,
        buttonBody: "button" as const,
        align: "center" as const,
        title: tr("بحث"),
        iconType: "search",
        isReadOnly: true,
        onClick: (e: any, ctx: any) => {
          setStorePickerRow(Number(ctx.row.dataItem?.ser || 0) - 1)
          setStorePickerOpen(true)
        },
        visible: true,
        visibleInColumnChooser: true,
      },
      { name: "shelf", header: tr("الرف"), width: 120 },
      { name: "reorder_quantity", header: tr("كمية اعادة الطلب"), width: 120 },
      { name: "min_quantity", header: tr("حد أدنى"), width: 120 },
      { name: "max_quantity", header: tr("حد أقصى"), width: 120 },
      {
        name: "actions",
        header: " ",
        buttonBody: "button" as const,
        iconType: "delete",
        className: "btn-delete",
        title: tr("حذف"),
        width: 100,
        onClick: (e: any, ctx: any) => handleDeleteStore(Number(ctx.row.dataItem?.ser || 0) - 1)
      }
    ]
  });

  // الشبكة تُبنى مرة (useMemo بلا تبعيات) — أزرارها تستدعي أحدث الدوال عبر المرجع، وإلا رأت relatedProducts الأولى (فارغة) فلا يفتح زر التعديل
  const relatedHandlersRef = useRef({ edit: (_index: number) => {}, remove: (_index: number) => {} })
  const relatedProductScheme = useMemo(() => ({
    name: "ProductRelatedItemsScheme",
    responsiveColumnIndex: 2,
    columns: [
      { header: "##", name: "ser", width: 55 },
      { header: tr("رقم الصنف"), name: "related_code", width: 180, isReadOnly: true },
      { header: tr("اسم الصنف"), name: "related_name", width: "*", minWidth: 200, isReadOnly: true },
      { header: tr("الكمية"), name: "quantity", width: 100, dataType: 2, format: "n4" },
      { header: tr("الوحدة"), name: "unit_name", width: 120, isReadOnly: true },
      { header: " ", name: "edit", width: 56, buttonBody: "button" as const, iconType: "edit", title: tr("الكمية والوحدة والخيارات"), isReadOnly: true, onClick: (_e: any, ctx: any) => relatedHandlersRef.current.edit(Number(ctx.row.dataItem?.ser || 0) - 1) },
      { header: tr("اضافة السعر عند الاختيار"), name: "add_price", width: 170, dataType: 3, align: "center" },
      { header: tr("عدم الاظهار في فواتير المطعم"), name: "no_kitchen_print", width: 220, dataType: 3, align: "center" },
      // ترويسة فارغة (مسافة) — النص الفارغ يجعل الشبكة تعرض اسم الحقل "delete"
      { header: " ", name: "delete", width: 80, buttonBody: "button" as const, iconType: "delete", title: tr("حذف"), onClick: (_e: any, ctx: any) => relatedHandlersRef.current.remove(Number(ctx.row.dataItem?.ser || 0) - 1) },
    ],
  }), [])

  const addRelatedProduct = (product: any) => {
    const relatedId = Number(product?.id)
    if (!relatedId || relatedId === Number(formData.id)) {
      toast.current?.show({ severity: "error", summary: "", detail: tr("لا يمكن إضافة الصنف نفسه ضمن الأصناف التابعة"), life: 3000 })
      return
    }
    if (relatedProducts.some((row) => Number(row.related_id) === relatedId)) {
      toast.current?.show({ severity: "error", summary: "", detail: tr("الصنف التابع مضاف مسبقاً"), life: 3000 })
      return
    }
    setRelatedProductSearchOpen(false)
    setRelatedOptionsDraft({ product_id: Number(formData.id), related_id: relatedId, related_code: product.product_code, related_name: product.product_name, add_price: true, no_kitchen_print: false, quantity: 1, unit_id: null, unit_name: "", units: [] })
    void loadRelatedUnits(relatedId).then((units) => setRelatedOptionsDraft((current) => current && current.related_id === relatedId
      ? { ...current, units, unit_id: current.unit_id || units[0]?.unit_id || null, unit_name: current.unit_name || units[0]?.unit_name || "" } : current))
  }

  // وحدات الصنف التابع (لاختيار وحدة الكمية — مثلاً غرام/كيلو)
  const loadRelatedUnits = async (relatedId: number): Promise<{ unit_id: number; unit_name: string }[]> => {
    try {
      const response = await fetch(`/api/products/${relatedId}/units`, { cache: "no-store" })
      const rows = response.ok ? await response.json() : []
      return (Array.isArray(rows) ? rows : []).map((row: any) => ({ unit_id: Number(row.unit_id), unit_name: String(row.unit_name || "") })).filter((row) => row.unit_id > 0)
    } catch { return [] }
  }

  // تعديل كمية/وحدة/خيارات تابع موجود بنفس النافذة
  const editRelatedOptions = (index: number) => {
    const row = relatedProducts[index]
    if (!row) return
    setRelatedOptionsDraft({ ...row })
    if (!row.units?.length) void loadRelatedUnits(Number(row.related_id)).then((units) => setRelatedOptionsDraft((current) => current && current.related_id === row.related_id ? { ...current, units } : current))
  }

  // من Excel: الصنف الموجود تُستبدل كميته ووحدته، والجديد يُضاف بالخيارات الافتراضية
  const importRelatedProducts = (lines: ImportedComponentLine[]) => {
    setRelatedProducts((current) => {
      const next = [...current]
      for (const { product, unit, quantity } of lines) {
        if (Number(product.id) === Number(formData.id)) continue
        const values = { related_code: product.product_code, related_name: product.product_name, quantity, unit_id: unit?.unit_id ?? null, unit_name: unit?.unit_name || "", units: product.units.map((entry) => ({ unit_id: entry.unit_id, unit_name: entry.unit_name })) }
        const index = next.findIndex((row) => Number(row.related_id) === Number(product.id))
        if (index >= 0) next[index] = { ...next[index], ...values }
        else next.push({ product_id: Number(formData.id), related_id: Number(product.id), add_price: true, no_kitchen_print: false, ...values, ser: next.length + 1 })
      }
      return next.map((row, index) => ({ ...row, ser: index + 1 }))
    })
  }

  const confirmRelatedOptions = () => {
    const draft = relatedOptionsDraft
    if (!draft) return
    if (!(Number(draft.quantity) > 0)) {
      toast.current?.show({ severity: "error", summary: "", detail: tr("كمية الصنف التابع يجب أن تكون أكبر من صفر"), life: 3000 })
      return
    }
    // موجود ⇐ تعديل خياراته، وإلا يُضاف سطراً جديداً
    setRelatedProducts((current) => current.some((row) => Number(row.related_id) === Number(draft.related_id))
      ? current.map((row) => Number(row.related_id) === Number(draft.related_id) ? { ...row, ...draft, ser: row.ser } : row)
      : [...current, { ...draft, ser: current.length + 1 }])
    setRelatedOptionsDraft(null)
  }

  // تعديل خانتي الخيارات مباشرة في الشبكة
  const onRelatedCellEditEnded = (grid: wjGrid.FlexGrid, event: wjGrid.CellRangeEventArgs) => {
    const item = grid.rows[event.row]?.dataItem as RelatedProductItem | undefined
    if (!item) return
    const quantity = Number(item.quantity)
    setRelatedProducts((current) => current.map((row) => row.ser === item.ser ? { ...row, add_price: item.add_price !== false, no_kitchen_print: item.no_kitchen_print === true, quantity: quantity > 0 ? quantity : Number(row.quantity) > 0 ? Number(row.quantity) : 1 } : row))
  }

  const deleteRelatedProduct = (index: number) => {
    if (index < 0 || index >= relatedProducts.length) return
    setRelatedProducts((current) => current.filter((_row, rowIndex) => rowIndex !== index).map((row, rowIndex) => ({ ...row, ser: rowIndex + 1 })))
    setRelatedProductRow(null)
  }
  relatedHandlersRef.current = { edit: editRelatedOptions, remove: deleteRelatedProduct }

  const saveRelatedProducts = async (productId: number) => {
    const response = await fetch(`/api/inventory/products/${productId}/related-items`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ related_items: relatedProducts.map((row) => ({ related_id: row.related_id, add_price: row.add_price !== false, no_kitchen_print: row.no_kitchen_print === true, quantity: Number(row.quantity) > 0 ? Number(row.quantity) : 1, unit_id: Number(row.unit_id) || null })) }) })
    if (!response.ok) { const data = await response.json().catch(() => null); throw new Error(data?.error || tr("فشل حفظ الأصناف التابعة")) }
  }
  const calculateManufacturingComponentQuantity = (row: ManufacturingComponentItem) => {
    if (Number(row.measurment_id || 1) === 1) return Number(row.quantity || 0)
    return Number(row.length || 0) * Number(row.width || 0) * (Number(row.measurment_id) === 3 ? Number(row.height || 0) : 1) * Number(row.count || 0)
  }

  // Use one guard for actions that leave or replace the currently edited product.
  // The pending action is resumed only after Save succeeds, or immediately when
  // the user chooses No. Back/Cancel clears it and keeps the current form open.
  const requestAfterUnsavedCheck = (action: () => void) => {
    if (getFormDataHash(formData) !== initialHash.current) {
      setNextFunction(() => action)
      setShowUnsaved(true)
      popupHasCalled()
      return
    }
    action()
  }
  // تبديل الشاشة من القائمة/إغلاق التبويب/رجوع المتصفح/تحديث الصفحة مع تغييرات غير محفوظة ⇐ نفس نافذة
  // التحقق من التغييرات — كما في كاشير نقطة البيع (lib/navigation-guard.ts)
  useNavigationGuard(
    () => Boolean(visible && getFormDataHash(formData) !== initialHash.current),
    (continueNavigation) => requestAfterUnsavedCheck(continueNavigation),
  )

  const hasMeasuredComponents = manufacturingComponents.some((row) => Number(row.measurment_id || 1) !== 1)
  const hasVolumeComponents = manufacturingComponents.some((row) => Number(row.measurment_id) === 3)
  // الوحدة: DataMap واحد بكل وحدات المكونات، والقائمة المنسدلة لكل سطر تعرض وحدات صنفه فقط
  const manufacturingUnitsKey = manufacturingComponents.map((row) => (row.units || []).map((unit) => `${unit.unit_id}:${unit.unit_name}`).join(",")).join("|")
  const manufacturingUnitMap = useMemo(() => {
    const all = new Map<number, string>()
    for (const row of manufacturingComponents) for (const unit of row.units || []) all.set(unit.unit_id, unit.unit_name)
    const map = new wjGrid.DataMap([...all].map(([unit_id, unit_name]) => ({ unit_id, unit_name })), "unit_id", "unit_name")
    map.getDisplayValues = (dataItem?: any) => (dataItem?.units || []).map((unit: any) => unit.unit_name)
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manufacturingUnitsKey])
  const manufacturingComponentScheme = useMemo(() => ({
    name: "ProductManufacturingComponentsScheme",
    columns: [
      { header: "##", name: "ser", width: 55 },
      { header: tr("رقم الصنف"), name: "component_code", width: 180, isReadOnly: true },
      { header: tr("اسم الصنف"), name: "component_name", width: "*", minWidth: 220, isReadOnly: true },
      { header: tr("الطول"), name: "length", width: 110, dataType: "Number", visible: hasMeasuredComponents },
      { header: tr("العرض"), name: "width", width: 110, dataType: "Number", visible: hasMeasuredComponents },
      { header: tr("الارتفاع"), name: "height", width: 110, dataType: "Number", visible: hasVolumeComponents },
      { header: tr("العدد"), name: "count", width: 110, dataType: "Number", visible: hasMeasuredComponents },
      { header: tr("الوحدة"), name: "unit_id", width: 140, dataMap: manufacturingUnitMap },
      { header: tr("الكمية المطلوبة"), name: "quantity", width: 150, isReadOnly: false },
      { header: tr("نسبة الهدر %"), name: "waste_percent", width: 120, dataType: "Number", isReadOnly: false },
      { header: " ", name: "delete", width: 80, buttonBody: "button" as const, iconType: "delete", title: tr("حذف"), onClick: (_e: any, ctx: any) => deleteManufacturingComponent(Number(ctx.row.dataItem?.ser || 0) - 1) },
    ],
  }), [hasMeasuredComponents, hasVolumeComponents, manufacturingUnitMap])
  const manufacturingComponentBeginningEdit = (grid: wjGrid.FlexGrid, event: wjGrid.CellRangeEventArgs) => {
    const row = grid.rows[event.row]?.dataItem as ManufacturingComponentItem | undefined
    const column = grid.columns[event.col]?.name
    if (row && column === "quantity" && Number(row.measurment_id || 1) !== 1) event.cancel = true
    if (row && ["length", "width", "height", "count"].includes(column || "") && Number(row.measurment_id || 1) === 1) event.cancel = true
    if (row && column === "height" && Number(row.measurment_id) !== 3) event.cancel = true
    // أصناف القياس كميتها محسوبة بوحدتها الرئيسية من الأبعاد
    if (row && column === "unit_id" && (Number(row.measurment_id || 1) !== 1 || (row.units || []).length < 2)) event.cancel = true
  }
  const manufacturingComponentCellEditEnded = (grid: wjGrid.FlexGrid, event: wjGrid.CellRangeEventArgs) => {
    const column = grid.columns[event.col]?.name
    if (!["length", "width", "height", "count"].includes(column || "")) return
    const edited = grid.rows[event.row]?.dataItem as ManufacturingComponentItem | undefined
    if (!edited || Number(edited.measurment_id || 1) === 1) return
    edited.quantity = calculateManufacturingComponentQuantity(edited)
    setManufacturingComponents((current) => current.map((row, index) => index === event.row ? { ...edited } : row))
  }
  const addManufacturingComponent = (product: any) => {
    const componentId = Number(product?.id)
    if (!componentId || componentId === Number(formData.id)) {
      toast.current?.show({ severity: "error", summary: "", detail: tr("لا يمكن إضافة الصنف نفسه كمكون تصنيع"), life: 3000 })
      return
    }
    if (manufacturingComponents.some((row) => Number(row.component_id) === componentId)) {
      toast.current?.show({ severity: "error", summary: "", detail: tr("مكون التصنيع مكرر"), life: 3000 })
      return
    }
    // Manufacturing components reference the base product itself, not a temporary
    // attribute choice made in ProductSearchPopup (for example "النوع: MDF").
    const componentName = String(product.base_product_name || product.product_name || "").replace(/\s*\([^)]*\)\s*$/, "").trim()
    const measurmentId = Number(product.measurment_id || 1)
    setManufacturingComponents((current) => [...current, { product_id: Number(formData.id), component_id: componentId, component_code: product.product_code, component_name: componentName, measurment_id: measurmentId, length: measurmentId === 1 ? null : 1, width: measurmentId === 1 ? null : 1, height: measurmentId === 3 ? 1 : null, count: measurmentId === 1 ? null : 1, quantity: 1, ser: current.length + 1 }])
    setManufacturingComponentSearchOpen(false)
    // وحدات المكوّن (للقائمة المنسدلة) — الرئيسية افتراضياً
    fetch(`/api/inventory/products/${formData.id}/manufacturing-components`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codes: [product.product_code] }) })
      .then((response) => response.ok ? response.json() : [])
      .then((rows: any[]) => {
        const found = rows.find((row) => Number(row.id) === componentId)
        if (!found) return
        setManufacturingComponents((current) => current.map((row) => Number(row.component_id) === componentId && !row.units?.length ? { ...row, units: found.units, unit_id: found.units[0]?.unit_id ?? null } : row))
      })
      .catch(() => {})
  }
  // استيراد Excel: المكوّن الموجود تُستبدل وحدته وكميته، والجديد يُضاف في آخر الجدول
  const importManufacturingComponents = (lines: ImportedComponentLine[]) => {
    setManufacturingComponents((current) => {
      const next = [...current]
      for (const { product, unit, quantity } of lines) {
        const measured = Number(product.measurment_id || 1) !== 1
        const values = { component_code: product.product_code, component_name: product.product_name, measurment_id: product.measurment_id, units: product.units, unit_id: measured ? product.units[0]?.unit_id ?? null : unit?.unit_id ?? null, quantity, length: measured ? 1 : null, width: measured ? 1 : null, height: Number(product.measurment_id) === 3 ? 1 : null, count: measured ? quantity : null }
        const index = next.findIndex((row) => Number(row.component_id) === product.id)
        if (index >= 0) next[index] = { ...next[index], ...values }
        else next.push({ product_id: Number(formData.id), component_id: product.id, ...values, ser: next.length + 1 })
      }
      return next.map((row, index) => ({ ...row, ser: index + 1 }))
    })
  }
  const deleteManufacturingComponent = (index: number) => setManufacturingComponents((current) => current.filter((_row, rowIndex) => rowIndex !== index).map((row, rowIndex) => ({ ...row, ser: rowIndex + 1 })))
  const saveManufacturingComponents = async (productId: number) => {
    const response = await fetch(`/api/inventory/products/${productId}/manufacturing-components`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ components: manufacturingComponents.map((row) => ({ component_id: row.component_id, quantity: calculateManufacturingComponentQuantity(row), unit_id: row.unit_id, length: row.length, width: row.width, height: row.height, count: row.count, waste_percent: Number(row.waste_percent) || 0 })), settings: { labor_cost: Number(recipeCosts.labor_cost) || 0, overhead_cost: Number(recipeCosts.overhead_cost) || 0, packaging_cost: Number(recipeCosts.packaging_cost) || 0, shelf_life_days: Number(recipeCosts.shelf_life_days) || 0 } }) })
    if (!response.ok) { const data = await response.json().catch(() => null); throw new Error(data?.error || tr("فشل حفظ مكونات التصنيع")) }
  }
  const searchProductByCode = async (code: string) => {
    if (!canView) return
    if (!code || code.length === 0) return
    // الرقم لم يتغيّر (رقم السجل المعروض أو الرقم المولَّد للجديد) ⇐ لا بحث: كانت مغادرة حقل الرقم تعيد
    // تحميل نفس السجل بلا فحص التغييرات فتُفقَد التعديلات غير المحفوظة بصمت
    if (code.trim().toUpperCase() === String(baselineCodeRef.current || "").trim().toUpperCase()) return
    const restoreCode = () => setFormData((prev) => ({ ...prev, product_code: baselineCodeRef.current }))

    try {
      setIsSearching(true)
      setProductCodeError("")

      const response = await fetch(`/api/inventory/products/search?code=${encodeURIComponent(code)}`)
      if (response.ok) {
        const product = await response.json()
        if (product && product.id) {
          const isProductServiceType = Number(product.type) === 2
          if (isService && !isProductServiceType) {
            toast.current?.show({
              severity: 'error',
              summary: tr("خطأ"),
              detail: tr("الرقم المدخل رقم صنف لا يمكن عرض تفاصيله"),
              life: 2500,
            })
            restoreCode()
            return
          }
          if (!isService && isProductServiceType) {
            toast.current?.show({
              severity: 'error',
              summary: tr("خطأ"),
              detail: tr("الرقم المدخل رقم خدمة لا يمكن عرض التفاصيل"),
              life: 2500,
            })
            restoreCode()
            return
          }

          // Use the single navigation loader for every existing product. The old
          // code below rebuilt only part of the form from the code-search response,
          // racing with ProductCodeInput's Byid request and sometimes replacing
          // prices/navigation state with an incomplete product snapshot.
          // مع فحص التغييرات غير المحفوظة (نافذة "تم تعديل السجل هل تريد الحفظ؟")
          // كتابة رقم صنف موجود للانتقال إليه ليست تعديلاً: يُقارَن النموذج بخط الأساس مع إرجاع الرقم الأصلي —
          // إن لم يتغيّر غيره يُحمَّل الصنف مباشرة بلا سؤال «تغييرات غير محفوظة»
          const onlyCodeChanged = getFormDataHash({ ...formData, product_code: baselineCodeRef.current }) === initialHash.current
          await loadData("Byid", Number(product.id), !onlyCodeChanged)
          return

          const unitsWithNames = (product.units ?? []).map((unit: any) => {
            const unitDef = definitions.units.find((u: any) => u.id === unit.unit_id);
            return {
              ...unit,
              unit_name: unitDef ? unitDef.unit_name : "", // fallback to empty string
            };
          });

          const pricesWithNames = (product.prices ?? []).map((price: any) => {
            const unitDef = definitions.units.find((u: any) => u.id === price.unit_id);
            const priceCategoryDef = definitions.price_category.find((p: any) => p.id === price.price_category_id);
            const currencyDef = definitions.currencies.find((c: any) => c.id === price.currency_id);

            return {
              ...price,
              unit_name: unitDef ? unitDef.unit_name : "",
              price_name: priceCategoryDef ? priceCategoryDef.name : "",
              currency_name: currencyDef ? currencyDef.currency_name : "",
            };
          });

          const costCenterRows = buildCostCenterRows(product.cost_centers ?? [], definitionsRef.current.cost_center_types, definitionsRef.current.cost_centers);
          const brandRows = buildBrandRows(product.product_brands ?? [], definitionsRef.current.brand_types, definitionsRef.current.brands);

          setFormData({
            ...product,
            product_type: Number(product.product_type ?? 1) || 1,
            units: unitsWithNames,
            prices: pricesWithNames,
            cost_centers: costCenterRows,
            product_brands: brandRows,
            notes: product.notes ?? "",
            transaction_notes: product.transaction_notes ?? "",
            original_numbers: Array.isArray(product.original_numbers) ? product.original_numbers : [],
            factory_numbers: Array.isArray(product.factory_numbers) ? product.factory_numbers : [],
            branch_ids: Array.isArray(product.branch_ids) ? product.branch_ids : [],

          });
          setCurrentProductId(product.id);
        }
      } else if (response.status === 403) {
        toast.current?.show({
          severity: 'error',
          summary: tr("خطأ"),
          detail: tr("الصنف محذوف لا يمكن عرض بياناته"),
          life: 1500
        });
        reset_fields()
      }
      else if (response.status === 404) {
        // رقم جديد على سجل محفوظ ⇐ سجل جديد بهذا الرقم (بعد فحص التغييرات)؛ على سجل جديد يبقى ما أُدخل كما هو
        if (currentProductId > 0) requestAfterUnsavedCheck(() => { void reset_fields(1, code) })
      }
    } catch (error) {
      console.error("Error searching for product:", error)
    } finally {
      setIsSearching(false)
    }
  }

  const handleProductCodeChange = (value: string) => {
    // تنظيف القيمة للسماح بالأرقام والحروف الإنجليزية فقط
    const cleanValue = value.replace(/[^A-Za-z0-9]/g, "").slice(0, 10)

    if (cleanValue !== value) {
      setProductCodeError(tr("يُسمح بالأرقام والحروف الإنجليزية فقط (حد أقصى 10 خانات)"))
    } else {
      setProductCodeError("")
    }

    updateFormData("product_code", cleanValue)
  }

  const handleProductCodeBlur = async () => {
    const adjustedCode = adjustCode(formData.product_code)
    updateFormData("product_code", adjustedCode)
    await searchProductByCode(adjustedCode)
  }

  const buildCostCenterRows = (assignedRows: any[] = [], types: any[] = [], centers: any[] = []) => {
    return (types || []).map((type: any) => {
      const assignment = (assignedRows || []).find((row: any) => Number(row?.cost_center_type_id) === Number(type.id))
      const selectedId = assignment?.default_cost_center_id != null ? Number(assignment.default_cost_center_id) : null
      const requiredValue = Number(assignment?.required_in_transactions ?? 1)
      const requiredLabel = costCenterStatusOptions.find((option) => option.value === requiredValue)?.label || tr("اختياري")
      return {
        id: assignment?.id ?? 0,
        product_id: assignment?.product_id ?? 0,
        cost_center_type_id: Number(type.id),
        cost_center_type_name: type.name || "",
        required_in_transactions: requiredValue,
        required_label: requiredLabel,
        default_cost_center_id: selectedId,
        cost_center_name: selectedId != null
          ? centers.find((center: any) => Number(center.id) === selectedId)?.name || ""
          : "",
      }
    })
  }

  const updateCostCenterRow = (index: number, field: string, value: any) => {
    setFormData((prev) => {
      const rows = [...(prev.cost_centers ?? [])]
      rows[index] = { ...rows[index], [field]: value }
      return { ...prev, cost_centers: rows }
    })
  }

  // نفس منطق buildCostCenterRows أعلاه تماماً لكن للعلامات التجارية — صف واحد لكل نوع علامة تجارية
  // (brand_types)، مع إسناد اختياري لعلامة تجارية (brands) محدَّدة من نفس النوع.
  const buildBrandRows = (assignedRows: any[] = [], types: any[] = [], brandsList: any[] = []) => {
    return (types || []).map((type: any) => {
      const assignment = (assignedRows || []).find((row: any) => Number(row?.brand_type_id) === Number(type.id))
      const selectedId = assignment?.brand_id != null ? Number(assignment.brand_id) : null
      const requiredValue = Number(assignment?.required_in_transactions ?? 1)
      const requiredLabel = costCenterStatusOptions.find((option) => option.value === requiredValue)?.label || tr("اختياري")
      return {
        id: assignment?.id ?? 0,
        product_id: assignment?.product_id ?? 0,
        brand_type_id: Number(type.id),
        brand_type_name: type.name || "",
        required_in_transactions: requiredValue,
        required_label: requiredLabel,
        brand_id: selectedId,
        brand_name: selectedId != null
          ? brandsList.find((brand: any) => Number(brand.id) === selectedId)?.name || ""
          : "",
      }
    })
  }

  const updateBrandRow = (index: number, field: string, value: any) => {
    setFormData((prev) => {
      const rows = [...(prev.product_brands ?? [])]
      rows[index] = { ...rows[index], [field]: value }
      return { ...prev, product_brands: rows }
    })
  }

  // زر «+» بجانب القوائم (lib/lookup-add.ts): عند العودة من تبويب الإضافة تُعاد قراءة القائمة المعنية فقط
  // (fetchDefinitions كاملة تعيد بناء صفوف العلامات التجارية وغيرها)
  const refreshDefinition = async (key: "units" | "price_category" | "product_category" | "categories" | "tax_classifications" | "warehouses" | "currencies" | "measurment_types") => {
    const url = { units: "/api/units", price_category: "/api/pricecategory", product_category: "/api/product-categories", categories: "/api/item-groups",
      tax_classifications: "/api/tax-classifications", warehouses: "/api/warehouses", currencies: "/api/exchange-rates", measurment_types: "/api/measurment-types" }[key]
    try {
      const response = await fetch(url, { cache: "no-store" })
      if (!response.ok) return
      const body = await response.json()
      let list: any = body
      if (key === "product_category") list = body.categories
      else if (key === "tax_classifications") list = body.categories || body || []
      else if (key === "currencies") list = (body.rates || []).map((currency: any) => ({ ...currency, id: Number(currency.currency_id) })).filter((currency: any) => Number.isInteger(currency.id) && currency.id > 0)
      if (!Array.isArray(list)) return
      ;(definitionsRef.current as any)[key] = list
      setDefinitions((prev) => ({ ...prev, [key]: list }))
    } catch { /* تبقى القائمة الحالية */ }
  }

  const fetchDefinitions = async () => {
    try {
      const definitionsObj: any = {}
      let failedRequests = 0
      const startFetch = async (url: string): Promise<Response> => {
        try {
          return await fetch(url)
        } catch (error) {
          failedRequests += 1
          console.warn(`Unable to load product definition ${url}:`, error)
          return new Response(null, { status: 503, statusText: "Network request failed" })
        }
      }
      // كل التعريفات تُطلب معاً من البداية (كانت تُطلب واحداً تلو الآخر: 14 رحلة متتالية للخادم — بطيء جداً
      // مع خادم بعيد). المعالجة أدناه تبقى بنفس الترتيب تماماً؛ كل خطوة تنتظر طلبها الذي بدأ مسبقاً.
      const definitionUrls = [
        "/api/item-groups", "/api/suppliers", "/api/warehouses", "/api/units", "/api/exchange-rates",
        "/api/pricecategory", "/api/measurment-types", "/api/branches", "/api/tax-classifications",
        "/api/product-categories", "/api/cost-center-types", "/api/cost-centers", "/api/brand-types", "/api/brands",
      ]
      const startedFetches = new Map(definitionUrls.map((url) => [url, startFetch(url)] as const))
      const fetchDefinition = (url: string): Promise<Response> => startedFetches.get(url) ?? startFetch(url)

      // Categories
      const categoriesResponse = await fetchDefinition("/api/item-groups")
      if (categoriesResponse.ok) {
        const categoriesData = await categoriesResponse.json()
        definitionsObj.categoriesData = categoriesData
        definitionsRef.current.categories = categoriesData
        setDefinitions((prev) => ({ ...prev, categories: categoriesData }))
      }

      // Suppliers
      const suppliersResponse = await fetchDefinition("/api/suppliers")
      if (suppliersResponse.ok) {
        const suppliersData = await suppliersResponse.json()
        definitionsObj.suppliersData = suppliersData
        setDefinitions((prev) => ({ ...prev, suppliers: suppliersData }))
      }

      // Warehouses
      const warehousesResponse = await fetchDefinition("/api/warehouses")
      if (warehousesResponse.ok) {
        const warehousesData = await warehousesResponse.json()
        definitionsObj.warehousesData = warehousesData
        definitionsRef.current.warehouses = warehousesData
        setDefinitions((prev) => ({ ...prev, warehouses: warehousesData }))
      }

      // Units
      const unitsResponse = await fetchDefinition("/api/units")
      if (unitsResponse.ok) {
        const unitsData = await unitsResponse.json()
        definitionsObj.unitsData = unitsData
        definitionsRef.current.units = unitsData
        setDefinitions((prev) => ({ ...prev, units: unitsData }))
      }

      // Currencies
      const currenciesResponse = await fetchDefinition("/api/exchange-rates")
      if (currenciesResponse.ok) {
        const currenciesData = await currenciesResponse.json()
        // The response id belongs to exchange_rates; product_prices references currency.id.
        const currencies = (currenciesData.rates || [])
          .map((currency: any) => ({ ...currency, id: Number(currency.currency_id) }))
          .filter((currency: any) => Number.isInteger(currency.id) && currency.id > 0)
        definitionsObj.currenciesData = currencies
        definitionsRef.current.currencies = currencies
        setDefinitions((prev) => ({ ...prev, currencies }))
      }

      // Price categories
      const pricesResponse = await fetchDefinition("/api/pricecategory")
      if (pricesResponse.ok) {
        const pricesData = await pricesResponse.json()
        definitionsObj.pricesData = pricesData
        definitionsRef.current.price_category = pricesData
        setDefinitions((prev) => ({ ...prev, price_category: pricesData }))
      }

      // Measurment types (نوع القياس)
      const measurmentTypesResponse = await fetchDefinition("/api/measurment-types")
      if (measurmentTypesResponse.ok) {
        const measurmentTypesData = await measurmentTypesResponse.json()
        definitionsObj.measurmentTypesData = measurmentTypesData
        definitionsRef.current.measurment_types = measurmentTypesData
        setDefinitions((prev) => ({ ...prev, measurment_types: measurmentTypesData }))
      }

      // فروع تقييد ظهور الصنف بالبحث (اختياري — انظر حقل "الفروع" أدناه بتبويب "عام")
      try {
        const branchesResp = await fetchDefinition("/api/branches")
        if (branchesResp.ok) {
          const branchesData = await branchesResp.json()
          const list = Array.isArray(branchesData) ? branchesData : []
          definitionsObj.branches = list
          definitionsRef.current.branches = list
          setDefinitions((prev) => ({ ...prev, branches: list }))
        }
      } catch (e) {
        console.warn("Failed to load branches", e)
      }

      // Tax classifications
      try {
        const taxResp = await fetchDefinition("/api/tax-classifications")
        if (taxResp.ok) {
          const taxData = await taxResp.json()
          // endpoint returns { categories }
          const list = taxData.categories || taxData || []
          definitionsObj.tax_classifications = list
          definitionsRef.current.tax_classifications = list
          setDefinitions((prev) => ({ ...prev, tax_classifications: list }))
        }
      } catch (e) {
        console.warn("Failed to load tax classifications", e)
      }

      const productCategoryResponse = await fetchDefinition("/api/product-categories")
      if (productCategoryResponse.ok) {
        const productCategory = await productCategoryResponse.json()
        definitionsObj.product_category = productCategory
        definitionsRef.current.product_category = productCategory.categories
        setDefinitions((prev) => ({ ...prev, product_category: productCategory.categories }))
      }

      const costCenterTypeResponse = await fetchDefinition("/api/cost-center-types")
      if (costCenterTypeResponse.ok) {
        const costCenterTypesData = (await costCenterTypeResponse.json()) as Array<{ id: number; name: string }>
        // مطابقاً لِـunified-accounts-refactored.tsx: ترتيب تصاعدي حسب الرقم — الاستجابة الخام غير
        // مُرتَّبة بالضرورة.
        costCenterTypesData.sort((a, b) => (a.id || 0) - (b.id || 0))
        definitionsObj.costCenterTypes = costCenterTypesData
        definitionsRef.current.cost_center_types = costCenterTypesData
        setCostCenterTypes(costCenterTypesData)
        setDefinitions((prev) => ({ ...prev, cost_center_types: costCenterTypesData }))
      }

      const costCentersResponse = await fetchDefinition("/api/cost-centers")
      if (costCentersResponse.ok) {
        const costCentersData = await costCentersResponse.json()
        definitionsObj.costCenters = costCentersData
        definitionsRef.current.cost_centers = costCentersData
        setCostCenters(costCentersData)
        setDefinitions((prev) => ({ ...prev, cost_centers: costCentersData }))
      }

      const brandTypesResponse = await fetchDefinition("/api/brand-types")
      if (brandTypesResponse.ok) {
        const brandTypesData = (await brandTypesResponse.json()) as Array<{ id: number; name: string }>
        brandTypesData.sort((a, b) => (a.id || 0) - (b.id || 0))
        definitionsObj.brandTypes = brandTypesData
        definitionsRef.current.brand_types = brandTypesData
        setBrandTypes(brandTypesData)
        setDefinitions((prev) => ({ ...prev, brand_types: brandTypesData }))
      }

      const brandsResponse = await fetchDefinition("/api/brands")
      if (brandsResponse.ok) {
        const brandsData = await brandsResponse.json()
        definitionsObj.brands = brandsData
        definitionsRef.current.brands = brandsData
        setBrands(brandsData)
        setDefinitions((prev) => ({ ...prev, brands: brandsData }))
      }
      if (failedRequests > 0) {
        toast.current?.show({
          severity: "warn",
          summary: tr("اتصال غير مستقر"),
          detail: tr("تعذر تحميل بعض تعريفات الأصناف. يمكنك متابعة العمل أو إعادة المحاولة."),
          life: 4000,
        })
      }
      return definitionsObj
    } catch (error) {
      console.warn("Error fetching product definitions:", error)
      return {}
    }
  }




  // صنف جديد + اختيار مجموعة ⇐ رقم الصنف = آخر رقم صنف في المجموعة + 1 (إن كان الإعداد مفعّلاً)
  const groupCodeRequestRef = useRef(0)
  const applyGroupProductCode = async (groupId: number) => {
    if (!codeByGroupRef.current || isService || !(groupId > 0) || formData.id || !canCreate) return
    const request = ++groupCodeRequestRef.current
    const code = await getNewProductCode(groupId)
    if (!code || request !== groupCodeRequestRef.current) return
    baselineCodeRef.current = code
    setFormData((prev) => (prev.id ? prev : { ...prev, product_code: code }))
  }

  const handleCategoryChange = (value: number) => {
    setFormData((prev) => ({
      ...prev,
      main_stock_id: value,
    }));
  }

  const costCenterStatusOptions = [
    { label: tr("اختياري"), value: 1 },
    { label: tr("إجباري"), value: 2 },
    { label: tr("ممنوع"), value: 3 },
  ]

  // ترتيب ثابت بلا إعادة فرز حسب القيمة المُختارة حالياً — النسخة السابقة كانت تُعيد بناء المصفوفة
  // (بمرجع جديد) وتُقدِّم العنصر المُختار لأول القائمة في كل عرض، ما كان يُربك حالة Dropdown
  // الداخلية (فتح/تحديد) ويمنع فعلياً تغيير الخيار عند الضغط على عنصر آخر.
  const defaultStoreOptions = useMemo(
    () => [
      { label: tr("بلا تحديد"), value: null as number | null },
      ...(definitions.warehouses || []).map((warehouse: any) => ({
        label: warehouse.warehouse_name,
        value: Number(warehouse.id),
      })),
    ],
    [definitions.warehouses],
  )

  const costCenterScheme = useMemo(() => ({
    name: "ProductCostCenterScheme",
    columns: [
      { header: tr("نوع مركز التكلفة"), name: "cost_center_type_name", width: '*', minWidth: 100, isReadOnly: true },
      {
        header: tr("الحالة"),
        name: "required_label",
        width: 140,
        minWidth: 120,
        isReadOnly: true,
      },
      {
        name: "btnStatus",
        header: " ",
        width: 56,
        buttonBody: "button" as const,
        align: "center" as const,
        title: tr("تغيير الحالة"),
        iconType: "edit",
        className: "btn-status",
        isReadOnly: true,
        onClick: (e: any, ctx: any) => {
          setStatusPickerRow(ctx.row.index)
          setStatusPickerOpen(true)
        },
        visible: true,
        visibleInColumnChooser: true,
      },
      {
        header: tr("مركز التكلفة"),
        name: "cost_center_name",
        width: 260,
        minWidth: 220,
        isReadOnly: true,
      },
      {
        name: "btnSearch",
        header: " ",
        width: 56,
        buttonBody: "button" as const,
        align: "center" as const,
        title: tr("بحث"),
        iconType: "search",
        className: "btn-search",
        isReadOnly: true,
        onClick: (e: any, ctx: any) => {
          const row = ctx.row.dataItem
          if (!row) return
          setSelectedCostCenterRowIndex(ctx.row.index)
          setSelectedCostCenterType({ id: Number(row.cost_center_type_id), name: row.cost_center_type_name || "" })
          setCostCenterSearchOpen(true)
        },
        visible: true,
        visibleInColumnChooser: true,
      },
      {
        name: "btnDelete",
        header: " ",
        width: 56,
        buttonBody: "button" as const,
        align: "center" as const,
        title: tr("حذف"),
        iconType: "delete",
        className: "btn-delete",
        isReadOnly: true,
        onClick: (e: any, ctx: any) => {
          const rowIndex = ctx.row.index
          updateCostCenterRow(rowIndex, "default_cost_center_id", null)
          updateCostCenterRow(rowIndex, "cost_center_name", "")
        },
        visible: true,
        visibleInColumnChooser: true,
      },
    ],
  }), [costCenterStatusOptions, formData.cost_centers])

  // نفس نمط costCenterScheme أعلاه تماماً لكن للعلامات التجارية
  const brandScheme = useMemo(() => ({
    name: "ProductBrandScheme",
    columns: [
      { header: tr("نوع العلامة التجارية"), name: "brand_type_name", width: '*', minWidth: 100, isReadOnly: true },
      {
        header: tr("العلامة التجارية"),
        name: "brand_name",
        width: 260,
        minWidth: 220,
        isReadOnly: true,
      },
      {
        name: "btnSearch",
        header: " ",
        width: 56,
        buttonBody: "button" as const,
        align: "center" as const,
        title: tr("بحث"),
        iconType: "search",
        className: "btn-search",
        isReadOnly: true,
        onClick: (e: any, ctx: any) => {
          const row = ctx.row.dataItem
          if (!row) return
          setSelectedBrandRowIndex(ctx.row.index)
          setSelectedBrandType({ id: Number(row.brand_type_id), name: row.brand_type_name || "" })
          setBrandSearchOpen(true)
        },
        visible: true,
        visibleInColumnChooser: true,
      },
      {
        name: "btnDelete",
        header: " ",
        width: 56,
        buttonBody: "button" as const,
        align: "center" as const,
        title: tr("حذف"),
        iconType: "delete",
        className: "btn-delete",
        isReadOnly: true,
        onClick: (e: any, ctx: any) => {
          const rowIndex = ctx.row.index
          updateBrandRow(rowIndex, "brand_id", null)
          updateBrandRow(rowIndex, "brand_name", "")
        },
        visible: true,
        visibleInColumnChooser: true,
      },
    ],
  }), [formData.product_brands])

  return (
    <div className={`h-full ${isService ? "min-h-0 text-sm compact-service-form-root" : "min-h-[70vh] text-lg"} min-w-0 flex flex-col overflow-hidden compact-product-form-root${isService ? "" : " cpf-fit"}`} dir={appDir()}>
      {/* Keep the toolbar flush with the dialog, matching the sales-delivery form. */}
      <div className="relative flex flex-shrink-0 items-center" dir={appDir()}>
        <button
          type="button"
          onClick={() => requestAfterUnsavedCheck(() => onHideDialog(true))}
          aria-label={tr("إغلاق")}
          className="absolute end-[14px] top-[10px] z-50 inline-flex h-10 w-10 items-center justify-center rounded-full border border-rose-300/60 bg-rose-50 text-rose-600 shadow-lg transition-colors hover:bg-rose-100 focus:outline-none focus:ring-2 focus:ring-rose-400 focus:ring-offset-2"
        >
          <X className="h-4 w-4" />
          <span className="sr-only">{tr("إغلاق")}</span>
        </button>
        <UniversalToolbar
          fileFamily={isService ? "services" : "items"}
          currentRecord={currentProductId > 0 ? recordPosition : recordTotal + 1}
          totalRecords={currentProductId > 0 ? recordTotal : recordTotal + 1}
          onFirst={async () => { await loadData('first') }}
          onPrevious={async () => { await loadData(currentProductId > 0 ? 'previous' : 'last') }}
          onNext={async () => { await loadData(currentProductId > 0 ? 'next' : 'first') }}
          onLast={async () => { await loadData('last') }}
          onNew={() => onNew(true)}
          onSave={() => { handleSaveProduct(); }}
          onDelete={() => { handleDeleteClick(true) }}
          isLoading={loading || isSearching}
          isSaving={isSubmitting}
          canSave={currentProductId > 0 ? canUpdate : canCreate}
          canDelete={currentProductId > 0 && canDelete}
          isFirstRecord={currentProductId > 0 ? recordPosition <= 1 : recordTotal === 0}
          isLastRecord={currentProductId > 0 ? recordPosition >= recordTotal : recordTotal === 0}
          isNewRecord={currentProductId === 0}
        />
      </div>
      <Messages innerRef={messagesRef} />
      {/* useAppDialog: نوافذ التأكيد من نفس نظام نافذة الصنف (Radix) — نافذة PrimeReact خارجها كانت تُعرض
          فوق نافذة صنف "modal" لا تسمح بالنقر/التركيز خارجها، فيتجمّد النظام حتى تحديث الصفحة */}
      <ConfirmDialogYesNo
        useAppDialog
        title={tr("حذف الصنف")}
        visible={showConfirm}
        onConfirm={confirmDelete}
        onCancel={() => { setShowConfirm(false); popupHasClosed() }}
        message={tr("هل تريد حذف هذا الصنف؟")}
      />

      <ConfirmDialogYesNo
        useAppDialog
        visible={copyAccountField !== null}
        title={tr("تأكيد نسخ الحساب")}
        message={copyAccountField && Number(formData[copyAccountField]) > 0
          ? tr("سيتم نسخ {0} المحدد إلى جميع الأصناف التالية لهذا الصنف (غير المحذوفة). هل تريد المتابعة؟", PRODUCT_ACCOUNT_FIELDS.find(({ field }) => field === copyAccountField)?.label || "الحساب")
          : tr("{0} فارغ: سيتم تفريغه في جميع الأصناف التالية لهذا الصنف (غير المحذوفة). هل تريد المتابعة؟", PRODUCT_ACCOUNT_FIELDS.find(({ field }) => field === copyAccountField)?.label || "الحساب")}
        confirmLabel={tr("نسخ إلى جميع الأصناف")}
        busy={copyAccountBusy}
        onConfirm={() => void copySelectedAccountToAllItems()}
        onCancel={() => setCopyAccountField(null)}
      />

      <ConfirmDialogYesNo
        useAppDialog
        title={tr("تغييرات غير محفوظة")}
        onDismiss={() => { setShowUnsaved(false); setNextFunction(null); popupHasClosed(); }}
        visible={showUnsaved}
        onConfirm={async () => {
          const requestedAction = nextFunction
          setShowUnsaved(false)
          const saved = await handleSaveProduct()
          popupHasClosed()
          if (saved && requestedAction) requestedAction()
          if (saved) setNextFunction(null)
        }}
        onCancel={async () => {
          setShowUnsaved(false); popupHasClosed();
          if (nextFunction) {
            nextFunction();
            setNextFunction(null);

          }
        }}
        message={tr("تم تعديل السجل هل تريد الحفظ؟")}
        onBack={() => { setShowUnsaved(false); setNextFunction(null); popupHasClosed(); }}
        showBack={true}
      />

      <Toast ref={toast} position="top-left" className="custom-toast" />
      <ProgressSpinner loading={loading} />
      <div ref={formRootRef} className={`cpf-scroll flex-1 overflow-y-auto overflow-x-hidden min-h-0 ${isService ? "compact-service-form-scroll" : ""}`}>
        <div className={`cpf-page mx-auto w-full max-w-full ${isService ? "space-y-2 p-2 pb-3 sm:space-y-3 sm:p-3" : "space-y-4 p-2 pb-8 sm:space-y-6 sm:p-4 sm:pb-10 lg:p-6 lg:pb-12"}`}>
          <form onSubmit={handleSubmit} className={isService ? "space-y-2" : "space-y-4"}>
            <Card className="cpf-head rounded-2xl border-slate-200 shadow-sm dark:border-slate-800">
              {/* بطاقة مدمجة (2026-11-17): الرقم والاسمان بسطر واحد، صورة أصغر، وحشوة/فراغات أقل */}
              <CardContent className={isService ? "space-y-2 p-2 sm:p-3" : "space-y-3 p-3 sm:p-4"}>
                <div className={`flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200 ${isService ? "text-xs" : "text-sm"}`}><Info className="h-4 w-4 text-emerald-600" />{tr("المعلومات الأساسية والتعريف")}</div>
                {/* نفس تصميم components/products/unified-customers.tsx: الصورة يساراً، وأكواد
                    التعريف (الرقم/الاسم العربي/الاسم الإنجليزي) يميناً — الرقم في سطره الخاص،
                    ثم كل اسم بسطر كامل العرض تحته. */}
                <div className={`flex flex-col items-stretch ${isService ? "gap-2 md:flex-row" : "gap-4 md:flex-row md:items-center"}`}>
                  {/* الحقول (الرقم والاسمان ثم التصنيفات) عمود واحد بجانب الصورة — صف أقل ارتفاعاً بلا تمرير */}
                  <div className="min-w-0 flex-1 space-y-3">
                  <div className={isService ? "flex-1 space-y-2" : "grid flex-1 grid-cols-1 items-end gap-3 md:grid-cols-3"}>
                    <div className={isService ? "grid grid-cols-1 gap-2 md:grid-cols-3" : "contents"}>
                      <div>
                        <ProductCodeInput
                          formData={formData}
                          handleProductCodeChange={(code) => setFormData((prev) => ({ ...prev, product_code: code }))}
                          onBlur={async () => {
                            const adjustedCode = adjustCode(formData.product_code || "")
                            setFormData((prev) => ({ ...prev, product_code: adjustedCode }))
                            await searchProductByCode(adjustedCode)
                          }}
                          onSelectProductId={(id) => {
                            // لا يُعدَّل formData.id هنا مباشرة قبل اكتمال التحميل — كان هذا يُخطئ
                            // مقارنة الهاش في loadData (تُحسَب من formData الحالي الذي أصبح يحمل
                            // معرّف الصنف الجديد بينما initialHash لا يزال لبيانات الصنف/النموذج
                            // السابق)، فتظهر رسالة تصفّح غير صحيحة بدل تحميل الصنف المختار فعلياً.
                            // loadData("Byid", ...) وحدها من تُحدِّث formData بالكامل عند النجاح.
                            loadData("Byid", id)
                          }}
                          visible={true}
                          priceCategoryId={1}
                          productTypes={isService ? [2] : [1]}
                          onRequestSearch={(openSearch) => { if (canView) requestAfterUnsavedCheck(openSearch) }}
                          codeLabel={isService ? tr("رقم الخدمة *") : tr("رقم الصنف *")}
                          searchTitle={isService ? tr("بحث الخدمات") : tr("بحث الأصناف")}
                        />
                      </div>
                    </div>

                    <div className={isService ? "grid grid-cols-1 gap-2 md:grid-cols-2" : "contents"}>
                      <div>
                        <Label htmlFor="product_name" className="text-sm font-medium">
                          {isService ? tr("اسم الخدمة *") : tr("اسم الصنف *")}
                        </Label>
                        <Input
                          ref={product_name}
                          id="product_name"
                          value={formData.product_name}
                          onChange={(e) => updateFormData("product_name", e.target.value)}
                          // الاسم الإنجليزي فارغ ⇐ يُعبّأ بالاسم العربي عند مغادرة الحقل (يمكن تعديله بعدها)
                          onBlur={(e) => {
                            const arabicName = e.target.value.trim()
                            if (arabicName && !String(formData.product_name_en || "").trim()) updateFormData("product_name_en", arabicName)
                          }}
                          className="text-start"
                          placeholder={isService ? tr("اسم الخدمة باللغة العربية") : tr("اسم الصنف باللغة العربية")}
                          required
                        />
                      </div>

                      <div>
                        <Label htmlFor="product_name_en" className="text-sm font-medium">
                          {isService ? tr("اسم الخدمة بالإنجليزية") : tr("اسم الصنف بالإنجليزية")}
                        </Label>
                        <Input
                          id="product_name_en"
                          value={formData.product_name_en}
                          onChange={(e) => updateFormData("product_name_en", e.target.value)}
                          className="text-end"
                          placeholder={isService ? tr("اسم الخدمة بالإنجليزية") : tr("اسم الصنف بالإنجليزية")}
                        />
                      </div>
                    </div>
                  </div>
                <div className={`grid grid-cols-1 sm:grid-cols-2 ${isService ? "gap-2 sm:grid-cols-3" : "gap-3 xl:grid-cols-4"}`}>
                  {!isService && (
                    <>
                      <div>
                        <Label htmlFor="category" className="text-sm font-medium">
                          {tr("التصنيف")}
                        </Label>
                        <div className={sharedDropdownStyles.dropDownWrapper}>
                          <PrimeDropdown
                            inputId="category_id" addTarget={LOOKUP_TARGETS.product_category} onAddRefresh={() => refreshDefinition("product_category")}
                            value={formData.category_id ? Number(formData.category_id) : null}
                            options={[
                              { label: tr("بلا"), value: null },
                              ...(definitions.product_category || []).map((category) => ({
                                label: category.name,
                                value: Number(category.id),
                              })),
                            ]}
                            optionLabel="label"
                            optionValue="value"
                            placeholder={tr("اختر التصنيف")}
                            className={`${sharedDropdownStyles.dropDown} w-full`}
                            panelClassName={sharedDropdownStyles.dropDownPanel}
                            appendTo={() => document.body}
                            onChange={(e: any) => updateFormData("category_id", Number(e.value) || 0)}
                          />
                        </div>
                      </div>

                      <div>
                        <Label htmlFor="category" className="text-sm font-medium">
                          {tr("مجموعة الصنف")}{itemGroupMandatory ? " *" : ""}
                        </Label>
                        <div className={sharedDropdownStyles.dropDownWrapper}>
                          <PrimeDropdown
                            inputId="main_stock_id" addTarget={LOOKUP_TARGETS.item_group} onAddRefresh={() => refreshDefinition("categories")}
                            value={formData.main_stock_id ? Number(formData.main_stock_id) : null}
                            options={[
                              { label: tr("بلا"), value: null },
                              ...(definitions.categories || []).map((category) => ({
                                label: category.group_name,
                                value: Number(category.id),
                              })),
                            ]}
                            optionLabel="label"
                            optionValue="value"
                            placeholder={tr("اختر المجموعة")}
                            className={`${sharedDropdownStyles.dropDown} w-full`}
                            panelClassName={sharedDropdownStyles.dropDownPanel}
                            appendTo={() => document.body}
                            onChange={(e: any) => { const groupId = Number(e.value) || 0; updateFormData("main_stock_id", groupId); void applyGroupProductCode(groupId) }}
                          />
                        </div>
                      </div>

                      <div>
                        <Label htmlFor="product_type" className="text-sm font-medium">
                          {tr("نوع الصنف")}
                        </Label>
                        <div className={sharedDropdownStyles.dropDownWrapper}>
                          <PrimeDropdown
                            inputId="product_type"
                            value={formData.product_type || null}
                            options={PRODUCT_TYPE_OPTIONS}
                            optionLabel="label"
                            optionValue="value"
                            placeholder={tr("اختر نوع الصنف")}
                            className={`${sharedDropdownStyles.dropDown} w-full`}
                            panelClassName={sharedDropdownStyles.dropDownPanel}
                            appendTo={() => document.body}
                            onChange={(e: any) => updateFormData("product_type", e.value || 1)}
                          />
                        </div>
                      </div>
                      <div>
                        <Label htmlFor="tax_classification" className="text-sm font-medium">
                          {tr("التصنيف الضريبي")}
                        </Label>
                        <div className={sharedDropdownStyles.dropDownWrapper}>
                          <PrimeDropdown
                            inputId="tax_classification" addTarget={LOOKUP_TARGETS.tax_classification} onAddRefresh={() => refreshDefinition("tax_classifications")}
                            value={formData.tax_classification_id || null}
                            options={[
                              { label: tr("بلا"), value: null },
                              ...(definitions.tax_classifications || []).map((t: any) => ({ label: t.name, value: Number(t.id) })),
                            ]}
                            optionLabel="label"
                            optionValue="value"
                            placeholder={tr("اختر التصنيف الضريبي")}
                            className={`${sharedDropdownStyles.dropDown} w-full`}
                            panelClassName={sharedDropdownStyles.dropDownPanel}
                            appendTo={() => document.body}
                            onChange={(e: any) => updateFormData("tax_classification_id", Number(e.value) || 0)}
                          />
                        </div>
                      </div>

                    </>
                  )}

                  {isService && (
                    <div className="sm:col-span-2">
                      <Label className="text-sm font-medium">{tr("نوع الخدمة")}</Label>
                      <div className="mt-1 flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="radio"
                            name="service_type"
                            value="1"
                            checked={formData.service_type === 1}
                            onChange={() => updateFormData("service_type", 1)}
                          />
                          {tr("خدمة مقدمة")}
                        </label>
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="radio"
                            name="service_type"
                            value="0"
                            checked={formData.service_type === 0}
                            onChange={() => updateFormData("service_type", 0)}
                          />
                          {tr("خدمة متلقاة")}
                        </label>
                      </div>
                    </div>
                  )}

                </div>
                  </div>

                  <ImageUploadField
                    value={formData.product_image}
                    onChange={(value) => updateFormData("product_image", value)}
                    label={isService ? tr("صورة الخدمة") : tr("صورة الصنف")}
                    size={isService ? 88 : 104}
                  />
                </div>
              </CardContent>
            </Card>

            {/* أقسام الصنف: شريط أفقي (2026-11-27 بطلب المستخدم بدل القائمة الجانبية) يلتفّ لسطرين على الشاشات الكبيرة،
                مجموعات مفصولة بخط رأسي؛ على الجوال يتمرّر أفقياً. المحتوى بعرض كامل تحته. */}
            <Tabs value={activeTab} onValueChange={(v) => { commitActiveGridEdits(); setActiveTab(v) }} dir={appDir()} orientation="horizontal"
              className={isService ? "min-w-0" : "cpf-sections flex min-w-0 flex-col gap-3"}>
              <TabsList className={isService
                ? "flex h-auto w-full min-w-0 flex-nowrap justify-start gap-1 overflow-x-auto rounded-xl border bg-card p-1 shadow-sm"
                : "cpf-nav flex h-auto w-full min-w-0 flex-nowrap items-center justify-start gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-card p-1.5 shadow-sm dark:border-slate-800 lg:flex-wrap lg:overflow-visible"}
                style={{ direction: appDir() }}>
                {([
                  { group: "البيانات الأساسية", items: [
                    { value: "units", label: "الوحدات", icon: Boxes },
                    { value: "prices", label: "اسعار البيع", icon: Tag },
                    { value: "accounts", label: isService ? "الحسابات المحاسبية" : "الحسابات", icon: Landmark },
                  ] },
                  ...(isService ? [] : [
                    { group: "المخزون والتسعير", items: [
                      { value: "pricing", label: "سعر الشراء والضريبة", icon: Calculator },
                      { value: "stores", label: "تفاصيل المستودعات", icon: Warehouse },
                      { value: "measurements", label: "القياسات", icon: Ruler },
                      { value: "aluminium", label: "بروفيل ألمنيوم", icon: Layers },
                    ] },
                    { group: "إضافي", items: [
                      { value: "attributes", label: "المتغيرات والخصائص", icon: Sparkles },
                      { value: "restaurant-extras", label: "اضافات المطعم", icon: UtensilsCrossed },
                      { value: "brand", label: "العلامة التجارية", icon: BadgeCheck },
                      { value: "related", label: "الأصناف التابعة", icon: Link2 },
                      { value: "manufacturing-components", label: "مكونات التصنيع", icon: Factory },
                      { value: "costcenters", label: "مراكز التكلفة", icon: Network },
                      { value: "additional", label: "معلومات إضافية", icon: SlidersHorizontal },
                      { value: "notes", label: "ملاحظات", icon: StickyNote },
                      { value: "attachments", label: "المرفقات", icon: Paperclip },
                    ] },
                  ]),
                ]).map((section, sectionIndex) => (
                  <div key={section.group} className="contents">
                    {/* فاصل رأسي بين مجموعات الأقسام في الشريط الأفقي */}
                    {!isService && sectionIndex > 0 && <span aria-hidden className="mx-1 h-6 w-px shrink-0 self-center bg-slate-200 dark:bg-slate-700" />}
                    {section.items.map(({ value, label, icon: Icon }) => (
                      <TabsTrigger key={value} value={value}
                        className={`flex-none justify-start gap-2.5 whitespace-nowrap rounded-xl text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-sm dark:text-slate-300 dark:hover:bg-slate-800 ${isService ? "px-3 py-1.5 text-xs" : "px-3 py-1.5 text-[13px] font-medium"}`}>
                        <Icon className="h-4 w-4 shrink-0" />{tr(label)}
                      </TabsTrigger>
                    ))}
                  </div>
                ))}
              </TabsList>
              <div className="cpf-panel min-w-0">

              <TabsContent value="units">
                <Card>
                  <CardHeader className="pb-2 flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <Package className="h-5 w-5 text-primary" />
                      {tr("الوحدات")}
                    </CardTitle>
                    {!isService && (
                      <button type="button"
                        className="flex items-center gap-1 bg-primary text-white px-3 py-1 rounded hover:bg-blue-600 transition"
                        onClick={() => handleAddUnit()}
                      >
                        <Plus className="h-4 w-4" />
                        {tr("إضافة")}
                      </button>
                    )}
                  </CardHeader>

                  <CardContent>
                    <div className="grid grid-cols-12 gap-4">
                      <div className="col-span-12 md:col-span-12">
                        <div className="w-full overflow-x-auto">
                          <DataGridView
                            key={`product-prices-${currentProductId}`}
                            style={{ height: isService ? 190 : TABS_GRID_HEIGHT }}
                            dataSource={formData.units ?? []}
                            scheme={getScheme()}
                            selectionChanged={selectionChanged}
                            cellEditEnded={(s: any, e: any) => cellEditEnded(s, e)}
                            onKeyDownCapture={moveGridOnEnter}
                            isReport={false}
                            showContextMenu={false}
                            dontConvertToCards={true}
                          />
                        </div>
                        <ProductBarcodes
                          open={barcodeDialogOpen}
                          onOpenChange={(open) => {
                            if (!open) handleCloseBarcodeDialog();
                            setBarcodeDialogOpen(open);
                          }}
                          unitName={dialogUnitName}
                          barcodes={dialogBarcodes}
                          reservedBarcodes={(formData.units ?? []).flatMap((unit, index) => index === unitCurrentRow ? [] : (unit.barcode_list ?? []))}
                          soldUsingScale={Boolean(formData.pos_sold_using_scale)}
                          onUpdateBarcodes={(newBarcodes) => setDialogBarcodes(newBarcodes)}
                        />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="prices">
                <Card>
                  <CardHeader className="pb-2 flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <Package className="h-5 w-5 text-primary" />
                      {tr("اسعار البيع")}
                    </CardTitle>
                    <button type="button"
                      className="flex items-center gap-1 bg-primary text-white px-3 py-1 rounded hover:bg-blue-600 transition"
                      onClick={() => handleAddPriceRow()}
                    >
                      <Plus className="h-4 w-4" />
                      {tr("إضافة")}
                    </button>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-12 gap-4">
                      <div className="col-span-12 md:col-span-12">
                        <div className="w-full overflow-x-auto">
                          <DataGridView
                            style={{ height: isService ? 190 : TABS_GRID_HEIGHT }}
                            dataSource={formData.prices ?? []}
                            scheme={getPricesScheme()}
                            onKeyDownCapture={moveGridOnEnter}
                            isReport={false}
                            showContextMenu={false}
                            dontConvertToCards={true}
                          />
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="accounts">
                <Card>
                  <CardHeader className="pb-4">
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <Currency className="h-5 w-5 text-primary" />
                      {tr("الحسابات")}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                      {PRODUCT_ACCOUNT_FIELDS.map(({ field, label }) => (
                        <div key={field} className="flex min-w-0 items-end gap-2">
                          <div className="min-w-0 flex-1">
                            <AutoCompleteAccount
                              value={formData[field] ? String(formData[field]) : ""}
                              valueMode="id"
                              onValueChange={(value) => updateFormData(field, Number(value) || 0)}
                              onAccountSelect={(account) => updateFormData(field, account?.id ?? 0)}
                              label={label}
                              placeholder=""
                              showClearButton={true}
                              showSearchButton={true}
                              className="w-full"
                              showCostCenterButton={false}
                              leafOnly
                            />
                          </div>
                          {!isService && (
                            <Button
                              type="button"
                              size="icon"
                              variant="outline"
                              className="mb-0.5 h-10 w-10 shrink-0"
                              title={tr("نسخ هذا الحساب إلى جميع الأصناف التالية")}
                              aria-label={tr("نسخ {0} إلى جميع الأصناف التالية", label)}
                              disabled={!canUpdate || !(Number(formData.id) > 0) || copyAccountBusy}
                              onClick={() => setCopyAccountField(field)}
                            >
                              <Copy className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              {!isService && (
                <>
                  <TabsContent value="attributes">
                    <Card>
                      <CardHeader className="pb-3"><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><CardTitle className="flex items-center gap-2 text-lg"><SlidersHorizontal className="h-5 w-5 text-violet-600" />{tr("المتغيرات والخصائص")}</CardTitle><Button type="button" variant="outline" onClick={() => setFormData((previous) => ({ ...previous, attributes: [...(previous.attributes || []), { name: "", values: [] }] }))}><Plus className="me-2 h-4 w-4" />{tr("إضافة متغير")}</Button></div></CardHeader>
                      <CardContent className="space-y-3">
                        {!(formData.attributes || []).length && <button type="button" onClick={() => setFormData((previous) => ({ ...previous, attributes: [{ name: "", values: [] }] }))} className="w-full rounded-xl border-2 border-dashed p-8 text-muted-foreground hover:border-violet-400 hover:text-violet-700">{tr("+ إضافة أول متغير للصنف")}</button>}
                        {(formData.attributes || []).map((attribute, index) => {
                          const normalizedName = attribute.name.trim().toLocaleLowerCase()
                          const catalogEntry = attributeCatalog.find((item) => item.name.toLocaleLowerCase() === normalizedName)
                          const updateAttribute = (patch: Partial<ProductAttributeLine>) => setFormData((previous) => ({ ...previous, attributes: (previous.attributes || []).map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) }))
                          return <div key={index} className="grid min-w-0 gap-3 rounded-xl border bg-card p-4 md:grid-cols-[minmax(180px,.7fr)_minmax(260px,1.3fr)_44px]">
                            <div className="min-w-0"><Label>{tr("المتغير *")}</Label><div className="mt-1"><AttributeNameInput value={attribute.name} catalog={attributeCatalog} onChange={(name) => updateAttribute({ name })} onCreate={(name) => { updateAttribute({ name }); void createAttributeCatalogItem(name) }} /></div></div>
                            <div className="min-w-0"><Label>{tr("الخصائص *")}</Label><div className="mt-1"><AttributeValueInput disabled={!catalogEntry} values={attribute.values} valueImages={attribute.value_images}
                              valuePrices={attribute.value_prices || {}} priceCategories={attributePriceCategories}
                              onPriceChange={(value, prices) => updateAttribute({ value_prices: { ...(attribute.value_prices || {}), [value]: prices } })}
                              suggestions={catalogEntry?.values || []} onChange={(values) => updateAttribute({
                                values,
                                value_images: Object.fromEntries(Object.entries(attribute.value_images || {}).filter(([value]) => values.includes(value))),
                                // قيمة جديدة: سعرها افتراضياً سعر الصنف نفسه في كل فئة سعر
                                value_prices: Object.fromEntries(values.map((value) => [value, attribute.value_prices?.[value] ?? Object.fromEntries(attributePriceCategories.map((category) => [String(category.id), category.price]))])),
                              })} onImageChange={(value, image) => updateAttribute({ value_images: { ...(attribute.value_images || {}), [value]: image } })} onCreate={(value) => void createAttributeCatalogItem(attribute.name, value)} /></div></div>
                            <Button type="button" size="icon" variant="ghost" className="self-end text-red-600" onClick={() => setFormData((previous) => ({ ...previous, attributes: (previous.attributes || []).filter((_, itemIndex) => itemIndex !== index) }))}><X className="h-4 w-4" /></Button>
                          </div>
                        })}
                        <p className="text-xs text-muted-foreground">{tr("يبقى هذا صنفاً واحداً؛ تُختار خصائص المتغير المطلوبة عند إضافته إلى أي حركة.")}</p>
                      </CardContent>
                    </Card>
                  </TabsContent>
                  <TabsContent value="restaurant-extras">
                    <Card>
                      <CardHeader className="pb-3">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <CardTitle className="flex items-center gap-2 text-lg"><UtensilsCrossed className="h-5 w-5 text-orange-600" />{tr("اضافات المطعم")}</CardTitle>
                          <Button type="button" variant="outline" onClick={() => setFormData((previous) => ({ ...previous, restaurant_extras: [...(previous.restaurant_extras || []), { name: "", price: 0 }] }))}><Plus className="me-2 h-4 w-4" />{tr("إضافة")}</Button>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-2">
                        {!(formData.restaurant_extras || []).length && <button type="button" onClick={() => setFormData((previous) => ({ ...previous, restaurant_extras: [{ name: "", price: 0 }] }))} className="w-full rounded-xl border-2 border-dashed p-8 text-muted-foreground hover:border-orange-400 hover:text-orange-700">{tr("+ إضافة أول إضافة (مثال: بندورة، بطاطا)")}</button>}
                        {(formData.restaurant_extras || []).map((extra, index) => {
                          const updateExtra = (patch: Partial<RestaurantExtraLine>) => setFormData((previous) => ({ ...previous, restaurant_extras: (previous.restaurant_extras || []).map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) }))
                          const multi = extra.mode === "multi"
                          const options = extra.options || []
                          const updateOption = (optionIndex: number, patch: Partial<{ name: string; price: number | string }>) => updateExtra({ options: options.map((option, i) => (i === optionIndex ? { ...option, ...patch } : option)) })
                          return (
                            <div key={index} className="space-y-3 rounded-xl border bg-card p-3">
                              <div className={`grid items-end gap-3 ${multi ? "sm:grid-cols-[minmax(0,1fr)_180px_44px]" : "sm:grid-cols-[minmax(0,1fr)_180px_140px_44px]"}`}>
                                <div className="min-w-0"><Label>{tr("الاضافة *")}</Label><Input className="mt-1" maxLength={50} value={extra.name} onChange={(event) => updateExtra({ name: event.target.value.slice(0, 50) })} /></div>
                                <div>
                                  <Label>{tr("طريقة الاختيار")}</Label>
                                  <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100" value={multi ? "multi" : "toggle"}
                                    onChange={(event) => updateExtra(event.target.value === "multi" ? { mode: "multi", options: options.length ? options : [{ name: "", price: 0 }] } : { mode: "toggle" })}>
                                    <option value="toggle">{tr("مع / بدون")}</option>
                                    <option value="multi">{tr("اختيار واحد من متعدد")}</option>
                                  </select>
                                </div>
                                {!multi && <div><Label>{tr("السعر")}</Label><Input className="mt-1" type="number" min={0} max={1000} step="0.01" value={extra.price} onChange={(event) => updateExtra({ price: event.target.value === "" ? "" : Math.min(1000, Math.max(0, Number(event.target.value))) })} /></div>}
                                <Button type="button" size="icon" variant="ghost" className="text-red-600" title={tr("حذف الإضافة")} onClick={() => setFormData((previous) => ({ ...previous, restaurant_extras: (previous.restaurant_extras || []).filter((_, itemIndex) => itemIndex !== index) }))}><X className="h-4 w-4" /></Button>
                              </div>
                              {multi && (
                                <div className="space-y-2 rounded-lg border border-dashed border-orange-200 bg-orange-50/40 p-3 dark:border-orange-900 dark:bg-orange-950/10">
                                  <div className="text-xs font-bold text-orange-700 dark:text-orange-300">{tr("خيارات {0}", extra.name || tr("الإضافة"))}</div>
                                  {options.map((option, optionIndex) => (
                                    <div key={optionIndex} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_140px_36px]">
                                      <Input maxLength={50} value={option.name} aria-label={tr("اسم الخيار")} onChange={(event) => updateOption(optionIndex, { name: event.target.value.slice(0, 50) })} />
                                      <Input type="number" min={0} max={1000} step="0.01" value={option.price} aria-label={tr("سعر الخيار")} onChange={(event) => updateOption(optionIndex, { price: event.target.value === "" ? "" : Math.min(1000, Math.max(0, Number(event.target.value))) })} />
                                      <Button type="button" size="icon" variant="ghost" className="h-9 w-9 text-red-600" title={tr("حذف الخيار")} onClick={() => updateExtra({ options: options.filter((_, i) => i !== optionIndex) })}><X className="h-4 w-4" /></Button>
                                    </div>
                                  ))}
                                  <Button type="button" variant="outline" size="sm" onClick={() => updateExtra({ options: [...options, { name: "", price: 0 }] })}><Plus className="me-1 h-3.5 w-3.5" />{tr("إضافة خيار")}</Button>
                                </div>
                              )}
                            </div>
                          )
                        })}
                        <p className="text-xs text-muted-foreground">{tr("عند إضافة الصنف في شاشة المطعم يظهر معالج بخطوة لكل إضافة حسب «طريقة الاختيار»: «مع / بدون»، أو «اختيار واحد من متعدد» من خيارات الإضافة. المختار يُطبع تحت الصنف في قسيمة المطبخ، والأسعار تُجمع في سطر «اضافات» على «خدمة اضافات المطعم» المحددة في الموقع.")}</p>
                        <RestaurantExtrasOptions
                          followupGroupId={formData.restaurant_followup_group_id ?? null}
                          onChange={(patch) => setFormData((previous) => ({ ...previous, ...patch }))}
                        />
                      </CardContent>
                    </Card>
                  </TabsContent>
                  <TabsContent value="brand">
                    <Card>
                      <CardHeader className="pb-4">
                        <CardTitle className="flex items-center gap-2 text-lg">
                          <Settings className="h-5 w-5 text-primary" />
                          {tr("العلامة التجارية")}
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-6">
                        {/* شبكة العلامات التجارية بنفس أسلوب تبويب "مراكز التكلفة" تماماً: صف واحد
                            لكل نوع علامة تجارية، بزر بحث يفتح SearchBrandDialog مقيَّداً بذلك النوع. */}
                        <div className="w-full overflow-x-auto rounded-lg border">
                          <DataGridView
                            style={{ height: TABS_GRID_HEIGHT }}
                            scheme={brandScheme}
                            dataSource={formData.product_brands ?? []}
                            isReport={false}
                            showContextMenu={false}
                            dontConvertToCards={true}
                          />
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="aluminium">
                    <Card>
                      <CardHeader className="pb-3">
                        <CardTitle className="flex items-center gap-2 text-lg">
                          <Layers className="h-5 w-5 text-primary" />
                          {tr("بروفيل ألمنيوم")}
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        {(() => {
                          const material = aluminiumMaterialType(formData.alu_material_type)
                          const isProfile = material === "profile"
                          const setAlu = (patch: Partial<ProductFormData>) => setFormData((prev) => ({ ...prev, ...patch }))
                          const fmt = (value: number, digits = 3) => value.toLocaleString("en-US", { maximumFractionDigits: digits })
                          return <>
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                              <div>
                                <Label htmlFor="alu_material_type">{tr("نوع مادة الألمنيوم")}</Label>
                                <select id="alu_material_type" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={material}
                                  onChange={(event) => { const value = aluminiumMaterialType(event.target.value); setAlu({ alu_material_type: value, alu_enabled: value === "profile", alu_main_kind: formData.alu_main_kind || "bar" }) }}>
                                  <option value="">{tr("ليس من مواد الألمنيوم")}</option>
                                  {ALUMINIUM_MATERIAL_TYPES.map((type) => <option key={type.value} value={type.value}>{tr(type.label)}</option>)}
                                </select>
                              </div>
                              {material && <>
                                <div><Label htmlFor="alu_series">{tr("السلسلة / النظام")}</Label><Input id="alu_series" maxLength={80} value={formData.alu_series || ""} onChange={(event) => setAlu({ alu_series: event.target.value })} placeholder={tr("مثال: 4500")} /></div>
                                <div><Label htmlFor="alu_color">{tr("اللون / التشطيب")}</Label><Input id="alu_color" maxLength={60} value={formData.alu_color || ""} onChange={(event) => setAlu({ alu_color: event.target.value })} /></div>
                                <div><Label htmlFor="alu_thickness_mm">{tr(isProfile ? "سماكة الجدار (مم)" : "السماكة (مم)")}</Label><Input id="alu_thickness_mm" type="number" step="0.01" min={0} dir="ltr" value={formData.alu_thickness_mm ?? ""} onChange={(event) => setAlu({ alu_thickness_mm: event.target.value })} /></div>
                              </>}
                              {material === "glass" && (
                                <div>
                                  <Label htmlFor="alu_glass_kind">{tr("نوع الزجاج")}</Label>
                                  <select id="alu_glass_kind" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={formData.alu_glass_kind || ""} onChange={(event) => setAlu({ alu_glass_kind: event.target.value })}>
                                    <option value="">{tr("اختر")}</option>
                                    {GLASS_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{tr(kind.label)}</option>)}
                                  </select>
                                </div>
                              )}
                              {isProfile && <>
                                <div><Label htmlFor="alu_die_no">{tr("رقم القالب")}</Label><Input id="alu_die_no" dir="ltr" maxLength={80} value={formData.alu_die_no || ""} onChange={(event) => setAlu({ alu_die_no: event.target.value })} /></div>
                                <div><Label htmlFor="alu_kg_per_m">{tr("وزن المتر (كغم/م)")} <span className="text-red-500">*</span></Label><Input id="alu_kg_per_m" type="number" step="0.0001" min={0} dir="ltr" value={formData.alu_kg_per_m ?? ""} onChange={(event) => setAlu({ alu_kg_per_m: event.target.value })} /></div>
                                <div><Label htmlFor="alu_bar_length_m">{tr("طول البار (م)")} <span className="text-red-500">*</span></Label><Input id="alu_bar_length_m" type="number" step="0.01" min={0} dir="ltr" value={formData.alu_bar_length_m ?? ""} onChange={(event) => setAlu({ alu_bar_length_m: event.target.value })} placeholder="6" /></div>
                                <div>
                                  <Label htmlFor="alu_main_kind">{tr("الوحدة الرئيسية للمخزون")}</Label>
                                  <select id="alu_main_kind" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={aluminiumMainKind(formData.alu_main_kind)} onChange={(event) => setAlu({ alu_main_kind: event.target.value })}>
                                    {ALUMINIUM_MAIN_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{tr(kind.label)}</option>)}
                                  </select>
                                </div>
                              </>}
                              {!isProfile && (
                                <div><Label htmlFor="product_weight">{tr("وزن الوحدة الرئيسية (كغم)")}</Label><Input id="product_weight" type="number" step="0.0001" min={0} dir="ltr" value={formData.weight ?? ""} onChange={(event) => setAlu({ weight: event.target.value })} />
                                  {material === "glass" && Number(formData.alu_thickness_mm) > 0 && <p className="mt-1 text-xs text-slate-500">{tr("وزن تقريبي للمتر المربع: {0} كغم", fmt(glassKgPerM2(formData.alu_thickness_mm)))}</p>}
                                </div>
                              )}
                            </div>
                            {isProfile && (() => {
                              const factors = aluminiumUnitFactors(formData)
                              const barKg = barWeightKg(formData.alu_kg_per_m, formData.alu_bar_length_m)
                              const mainWeight = aluminiumMainUnitWeight(formData)
                              return (
                                <div className="grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-sm sm:grid-cols-3">
                                  <div><span className="block text-xs text-slate-500">{tr("وزن البار")}</span><b dir="ltr">{barKg ? `${fmt(barKg)} kg` : "—"}</b></div>
                                  <div><span className="block text-xs text-slate-500">{tr("عدد البارات في الطن")}</span><b dir="ltr">{barKg ? fmt(1000 / barKg, 1) : "—"}</b></div>
                                  <div><span className="block text-xs text-slate-500">{tr("وزن الوحدة الرئيسية (يُحفظ تلقائياً)")}</span><b dir="ltr">{mainWeight ? `${fmt(mainWeight)} kg` : "—"}</b></div>
                                  <div className="flex flex-wrap items-center gap-3 border-t border-emerald-200 pt-3 sm:col-span-3">
                                    <span className="text-xs text-slate-600">{factors ? tr("العلاقات: بار = {0} · كغم = {1} · متر = {2} (من الوحدة الرئيسية)", fmt(factors.bar, 6), fmt(factors.kg, 6), fmt(factors.meter, 6)) : tr("أدخل وزن المتر وطول البار لحساب العلاقات بين الوحدات")}</span>
                                    <Button type="button" size="sm" className="ms-auto bg-emerald-600 text-white hover:bg-emerald-700" disabled={aluBusy} onClick={() => void generateAluminiumUnits()}>{tr("توليد وحدات البار / الكيلو / المتر")}</Button>
                                  </div>
                                </div>
                              )
                            })()}
                            {material && <p className="text-xs text-slate-500">{tr("الشركة المصنعة: من تبويب «العلامة التجارية». الصور من بطاقة الصنف، والحد الأدنى للمخزون من «تفاصيل المستودعات».")}</p>}
                            {/* بدائل الصنف — تُحفظ فوراً (في الاتجاهين) */}
                            <div className="rounded-xl border border-slate-200 p-3">
                              <div className="mb-2 flex items-center justify-between gap-2">
                                <b className="text-sm">{tr("بدائل الصنف")}</b>
                                <Button type="button" size="sm" variant="outline" disabled={!(Number(formData.id) > 0) || alternativesBusy || !canUpdate} onClick={() => setAlternativeSearchOpen(true)}><Plus className="me-1 h-4 w-4" />{tr("إضافة بديل")}</Button>
                              </div>
                              {!(Number(formData.id) > 0)
                                ? <p className="text-xs text-slate-500">{tr("احفظ الصنف أولاً لإضافة بدائله")}</p>
                                : alternatives.length === 0
                                  ? <p className="text-xs text-slate-500">{tr("لا توجد بدائل")}</p>
                                  : <ul className="flex flex-wrap gap-2">{alternatives.map((row) => (
                                    <li key={row.id} className="flex items-center gap-2 rounded-full bg-slate-100 py-1 pe-1 ps-3 text-sm">
                                      <span className="font-mono text-xs text-slate-500">{row.product_code}</span>{row.product_name}
                                      {canUpdate && <button type="button" aria-label={tr("حذف")} disabled={alternativesBusy} onClick={() => void saveAlternativeIds(alternatives.filter((item) => item.id !== row.id).map((item) => item.id))} className="grid h-6 w-6 place-items-center rounded-full text-slate-500 hover:bg-rose-100 hover:text-rose-600"><X className="h-3.5 w-3.5" /></button>}
                                    </li>
                                  ))}</ul>}
                            </div>
                          </>
                        })()}
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="measurements">
                    <Card>
                      <CardHeader className="pb-4">
                        <CardTitle className="flex items-center gap-2 text-lg">
                          <Package className="h-5 w-5 text-primary" />
                          {tr("القياسات")}
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-4">
                          <div>
                            <Label htmlFor="measurment_id" className="text-sm font-medium">
                              {tr("نوع القياس")}
                            </Label>
                            <div className={sharedDropdownStyles.dropDownWrapper}>
                              <PrimeDropdown
                                inputId="measurment_id"
                                value={formData?.measurment_id != null ? Number(formData.measurment_id) : null}
                                options={definitions.measurment_types}
                                optionLabel="name"
                                optionValue="id"
                                placeholder={tr("اختر نوع القياس")}
                                className={`${sharedDropdownStyles.dropDown} w-full`}
                                panelClassName={sharedDropdownStyles.dropDownPanel}
                                appendTo={() => document.body}
                                onChange={(e: any) => {
                                  const newValue = Number(e.value) || 1
                                  if (
                                    newValue !== 1 &&
                                    (formData.expiry_tracking || formData.serial_tracking || formData.batch_tracking)
                                  ) {
                                    toast.current?.show({
                                      severity: "error",
                                      summary: tr("خطأ"),
                                      detail: MEASUREMENT_TRACKING_CONFLICT_MSG,
                                      life: 3000,
                                    })
                                    return
                                  }
                                  updateFormData("measurment_id", newValue)
                                }}
                              />
                            </div>
                          </div>
                          <div>
                            <Label htmlFor="length" className="text-sm font-medium">
                              {tr("الطول")}
                            </Label>
                            <Input
                              id="length"
                              type="number"
                              step="0.01"
                              value={formData.length}
                              onChange={(e) => updateFormData("length", Number.parseFloat(e.target.value) || 1)}
                              className="text-start"
                            />
                          </div>
                          <div>
                            <Label htmlFor="width" className="text-sm font-medium">
                              {tr("العرض")}
                            </Label>
                            <Input
                              id="width"
                              type="number"
                              step="0.01"
                              value={formData.width}
                              onChange={(e) => updateFormData("width", Number.parseFloat(e.target.value) || 0)}
                              className="text-start"
                            />
                          </div>
                          <div>
                            <Label htmlFor="height" className="text-sm font-medium">
                              {tr("الارتفاع")}
                            </Label>
                            <Input
                              id="height"
                              value={formData.height}
                              onChange={(e) => updateFormData("height", e.target.value)}
                              className="text-start"
                              placeholder=""
                            />
                          </div>
                          <div>
                            <Label htmlFor="density" className="text-sm font-medium">
                              {tr("الكثافة")}
                            </Label>
                            <Input
                              id="density"
                              value={formData.density}
                              onChange={(e) => updateFormData("density", e.target.value)}
                              className="text-start"
                              placeholder=""
                            />
                          </div>
                          <div>
                            <Label htmlFor="color" className="text-sm font-medium">
                              {tr("اللون")}
                            </Label>
                            <Input
                              id="color"
                              value={formData.color}
                              onChange={(e) => updateFormData("color", e.target.value)}
                              className="text-start"
                              placeholder={tr("لون الصنف")}
                            />
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="pricing">
                    <Card>
                      <CardHeader className="pb-4">
                        <CardTitle className="flex items-center gap-2 text-lg">
                          <DollarSign className="h-5 w-5 text-primary" />
                          {tr("سعر الشراء والضريبة")}
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-4">
                          <div>
                            <Label htmlFor="last_purchase_price" className="text-sm font-medium">
                              {tr("آخر سعر شراء")}
                            </Label>
                            <Input
                              id="last_purchase_price"
                              type="number"
                              step="0.01"
                              value={formData.last_purchase_price}
                              onChange={(e) => updateFormData("last_purchase_price", Number.parseFloat(e.target.value) || 0)}
                              className="text-start"
                              disabled
                            />
                          </div>
                          {/* تُحدَّث تلقائياً من فاتورة/إرسالية المشتريات (lib/last-purchase.ts) */}
                          <div>
                            <Label htmlFor="last_purchase_date" className="text-sm font-medium">{tr("تاريخ آخر شراء")}</Label>
                            <Input id="last_purchase_date" value={String((formData as any).last_purchase_date || "").slice(0, 10)} className="text-start" disabled readOnly />
                          </div>
                          <div>
                            <Label htmlFor="last_purchase_currency" className="text-sm font-medium">{tr("عملة آخر شراء")}</Label>
                            <Input
                              id="last_purchase_currency"
                              value={(() => {
                                const currencyId = Number((formData as any).last_purchase_currency_id) || 0
                                if (!currencyId) return ""
                                const currency: any = definitionsRef.current.currencies.find((item: any) => Number(item.id) === currencyId)
                                return currency?.currency_code || currency?.currency_name || String(currencyId)
                              })()}
                              className="text-start"
                              disabled
                              readOnly
                            />
                          </div>
                          <div>
                            <Label htmlFor="minimum_order_quantity" className="text-sm font-medium">
                              {tr("أقل كمية للطلب")}
                            </Label>
                            <Input
                              id="minimum_order_quantity"
                              type="number"
                              min="0"
                              step="0.0001"
                              value={formData.minimum_order_quantity ?? 0}
                              onChange={(e) => updateFormData("minimum_order_quantity", Number.parseFloat(e.target.value) || 0)}
                              className="text-start"
                            />
                          </div>
                          <div>
                            <Label htmlFor="currency_id" className="text-sm font-medium">
                              {tr("عملة الشراء")}
                            </Label>
                            <div className={sharedDropdownStyles.dropDownWrapper}>
                              <PrimeDropdown
                                inputId="currency_id" addTarget={LOOKUP_TARGETS.currency} onAddRefresh={() => refreshDefinition("currencies")}
                                value={formData.currency_id ? Number(formData.currency_id) : null}
                                options={(definitions.currencies || []).map((currency) => ({
                                  label: currency.currency_name,
                                  value: Number(currency.id),
                                }))}
                                optionLabel="label"
                                optionValue="value"
                                placeholder={tr("اختر العملة")}
                                className={`${sharedDropdownStyles.dropDown} w-full`}
                                panelClassName={sharedDropdownStyles.dropDownPanel}
                                appendTo={() => document.body}
                                onChange={(e: any) => updateFormData("currency_id", Number(e.value) || 0)}
                              />
                            </div>
                          </div>
                          <div>
                            <Label htmlFor="tax_rate" className="text-sm font-medium">
                              {tr("نسبة الضريبة (%)")}
                            </Label>
                            <Input
                              id="tax_rate"
                              type="number"
                              step="0.01"
                              value={formData.tax_rate}
                              onChange={(e) => updateFormData("tax_rate", Number.parseFloat(e.target.value) || 0)}
                              className="text-start"
                            />
                          </div>
                        </div>
                        <Separator className="my-4" />
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="additional">
                    <Card>
                      <CardHeader className="pb-4">
                        <CardTitle className="flex items-center gap-2 text-lg">
                          <Warehouse className="h-5 w-5 text-primary" />
                          {tr("معلومات إضافية")}
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                          <div>
                            <Label className="text-sm font-medium">
                              {tr("الرقم الأصلي")}
                            </Label>
                            <Button
                              type="button"
                              variant="outline"
                              className="w-full justify-between text-start"
                              onClick={() => setOriginalNumbersDialogOpen(true)}
                            >
                              <span>
                                {formData.original_numbers.length > 0
                                  ? tr("{0} رقم", formData.original_numbers.length)
                                  : tr("اضافة")}
                              </span>
                            </Button>
                          </div>
                          <div>
                            <Label className="text-sm font-medium">
                              {tr("رقم المصنع")}
                            </Label>
                            <Button
                              type="button"
                              variant="outline"
                              className="w-full justify-between text-start"
                              onClick={() => setFactoryNumbersDialogOpen(true)}
                            >
                              <span>
                                {formData.factory_numbers.length > 0
                                  ? tr("{0} رقم", formData.factory_numbers.length)
                                  : tr("اضافة")}
                              </span>
                            </Button>
                          </div>
                          <div>
                            <Label htmlFor="measurment_unit" className="text-sm font-medium">
                              {tr("وحدة عد كميات الصنف ")}<span className="text-red-500">*</span>
                            </Label>
                            <div className={sharedDropdownStyles.dropDownWrapper}>
                              <PrimeDropdown
                                inputId="measurment_unit"
                                value={formData?.measurment_unit != null ? Number(formData.measurment_unit) : 1}
                                options={[
                                  { label: tr("عشري"), value: 1 },
                                  { label: tr("عدد صحيح"), value: 2 },
                                ]}
                                optionLabel="label"
                                optionValue="value"
                                placeholder={tr("عشري")}
                                className={`${sharedDropdownStyles.dropDown} w-full`}
                                panelClassName={sharedDropdownStyles.dropDownPanel}
                                appendTo={() => document.body}
                                onChange={(e: any) => updateFormData("measurment_unit", Number(e.value) || 1)}
                              />
                            </div>
                          </div>
                        </div>
                        <Separator className="my-4" />
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                          {!isService && <div className="space-y-2 sm:col-span-3">
                            <div className="flex items-center gap-2"><Checkbox id="pos_sold_using_scale" checked={Boolean(formData.pos_sold_using_scale)} onCheckedChange={checked => updateFormData("pos_sold_using_scale", checked === true)} /><Label htmlFor="pos_sold_using_scale">{tr("يباع بالميزان الالكتروني")}</Label></div>
                            {formData.pos_sold_using_scale && <p className="text-xs text-muted-foreground">{tr("باركود الصنف 7 أرقام مثل 2000001. الأرقام الستة التالية في باركود الميزان تمثل الكمية مقسومة على 1000.")}</p>}
                          </div>}
                          {!isService && <div className="space-y-2 sm:col-span-3">
                            <Label htmlFor="default_printer">{tr("الطابعة الافتراضية")}</Label>
                            <Input id="default_printer" dir="ltr" maxLength={150} className="max-w-md" value={formData.default_printer || ""} onChange={(e) => updateFormData("default_printer", e.target.value)} placeholder={tr("اسم الطابعة في Windows")} />
                            <p className="text-xs text-muted-foreground">{tr("مع تفعيل \"طباعة على المخزون الرئيسي\" في الكاشير والمطعم: تُطبع ورقة الصنف على هذه الطابعة، وإن تُركت فارغة فعلى طابعة مجموعة الصنف.")}</p>
                          </div>}
                          {!isService && <div className="space-y-2 sm:col-span-3">
                            <div className="flex items-center gap-2"><Checkbox id="is_tobacco" checked={Boolean(formData.is_tobacco)} onCheckedChange={checked => updateFormData("is_tobacco", checked === true)} /><Label htmlFor="is_tobacco">{tr("دخان")}</Label></div>
                            {formData.is_tobacco && <p className="text-xs text-muted-foreground">{tr("يدخل في \"عهدة الدخان\" بالكاشير: يستلم الكاشير كميته عند فتح العهدة ويسلّم المتبقي عند تسليمها.")}</p>}
                          </div>}
                          <div className="flex items-center gap-2">
                            <Checkbox
                              id="expiry_tracking"
                              checked={formData.expiry_tracking}
                              disabled={isUsedInVouchers}
                              onCheckedChange={(checked) => {
                                if (isUsedInVouchers) {
                                  toast.current?.show({
                                    severity: "error",
                                    summary: tr("خطأ"),
                                    detail: VOUCHER_USAGE_TRACKING_LOCK_MSG,
                                    life: 3000,
                                  })
                                  return
                                }
                                const isChecked = checked === true
                                if (isChecked && Number(formData.measurment_id || 1) !== 1) {
                                  toast.current?.show({
                                    severity: "error",
                                    summary: tr("خطأ"),
                                    detail: MEASUREMENT_TRACKING_CONFLICT_MSG,
                                    life: 3000,
                                  })
                                  return
                                }
                                updateFormData("expiry_tracking", isChecked)
                              }}
                            />
                            <Label
                              htmlFor="expiry_tracking"
                              className={`text-sm font-medium ${isUsedInVouchers ? "text-muted-foreground cursor-not-allowed" : "cursor-pointer"}`}
                            >
                              {tr("له تاريخ صلاحية")}
                            </Label>
                          </div>
                          <div className="flex items-center gap-2">
                            <Checkbox
                              id="serial_tracking"
                              checked={formData.serial_tracking}
                              disabled={isUsedInVouchers}
                              onCheckedChange={(checked) => {
                                if (isUsedInVouchers) {
                                  toast.current?.show({
                                    severity: "error",
                                    summary: tr("خطأ"),
                                    detail: VOUCHER_USAGE_TRACKING_LOCK_MSG,
                                    life: 3000,
                                  })
                                  return
                                }
                                const isChecked = checked === true
                                if (isChecked && Number(formData.measurment_id || 1) !== 1) {
                                  toast.current?.show({
                                    severity: "error",
                                    summary: tr("خطأ"),
                                    detail: MEASUREMENT_TRACKING_CONFLICT_MSG,
                                    life: 3000,
                                  })
                                  return
                                }
                                updateFormData("serial_tracking", isChecked)
                              }}
                            />
                            <Label
                              htmlFor="serial_tracking"
                              className={`text-sm font-medium ${isUsedInVouchers ? "text-muted-foreground cursor-not-allowed" : "cursor-pointer"}`}
                            >
                              {tr("له رقم متسلسل")}
                            </Label>
                          </div>
                          <div className="flex items-center gap-2">
                            <Checkbox
                              id="batch_tracking"
                              checked={formData.batch_tracking}
                              disabled={isUsedInVouchers}
                              onCheckedChange={(checked) => {
                                if (isUsedInVouchers) {
                                  toast.current?.show({
                                    severity: "error",
                                    summary: tr("خطأ"),
                                    detail: VOUCHER_USAGE_TRACKING_LOCK_MSG,
                                    life: 3000,
                                  })
                                  return
                                }
                                const isChecked = checked === true
                                if (isChecked && Number(formData.measurment_id || 1) !== 1) {
                                  toast.current?.show({
                                    severity: "error",
                                    summary: tr("خطأ"),
                                    detail: MEASUREMENT_TRACKING_CONFLICT_MSG,
                                    life: 3000,
                                  })
                                  return
                                }
                                // تفعيل "له رقم تشغيلي" يُفعِّل "له تاريخ صلاحية" تلقائياً معه (دفعة
                                // بلا تاريخ صلاحية غير منطقية عملياً) — أما إلغاؤه فلا يُلغي تاريخ
                                // الصلاحية تلقائياً، لأنه قد يبقى مطلوباً بذاته دون تتبع دفعات.
                                setFormData((prev) => ({
                                  ...prev,
                                  batch_tracking: isChecked,
                                  expiry_tracking: isChecked ? true : prev.expiry_tracking,
                                }))
                              }}
                            />
                            <Label
                              htmlFor="batch_tracking"
                              className={`text-sm font-medium ${isUsedInVouchers ? "text-muted-foreground cursor-not-allowed" : "cursor-pointer"}`}
                            >
                              {tr("له رقم تشغيلي")}
                            </Label>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="stores">
                    <Card>
                      <CardHeader className="pb-2 flex items-center justify-between">
                        <CardTitle className="flex items-center gap-2 text-lg">
                          <Warehouse className="h-5 w-5 text-primary" />
                          {tr("تفاصيل المستودعات")}
                        </CardTitle>
                        <button type="button"
                          className="flex items-center gap-1 bg-primary text-white px-3 py-1 rounded hover:bg-blue-600 transition"
                          onClick={() => handleAddStoreRow()}
                        >
                          <Plus className="h-4 w-4" />
                          {tr("إضافة")}
                        </button>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
                          <div>
                            <Label htmlFor="default_store" className="text-sm font-medium">
                              {tr("المستودع الافتراضي في الحركات")}
                            </Label>
                            <div className={sharedDropdownStyles.dropDownWrapper}>
                              <PrimeDropdown
                                inputId="default_store" addTarget={LOOKUP_TARGETS.warehouse} onAddRefresh={() => refreshDefinition("warehouses")}
                                value={formData.default_store ? Number(formData.default_store) : null}
                                className={`${sharedDropdownStyles.dropDown} w-full`}
                                panelClassName={sharedDropdownStyles.dropDownPanel}
                                options={defaultStoreOptions}
                                optionLabel="label"
                                optionValue="value"
                                placeholder={tr("اختر المستودع")}
                                filter={true}
                                filterInputAutoFocus={true}
                                onChange={(e) => updateFormData("default_store", e.value ?? 0)}
                              />
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-4">
                          <div className="w-full overflow-x-auto">
                            <DataGridView
                              style={{ height: TABS_GRID_HEIGHT }}
                              dataSource={formData.stores ?? []}
                              scheme={getStoresScheme()}
                              isReport={false}
                              showContextMenu={false}
                              dontConvertToCards={true}
                            />
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="costcenters">
                    <Card>
                      <CardHeader className="pb-4">
                        <CardTitle className="flex items-center gap-2 text-lg">
                          <Settings className="h-5 w-5 text-primary" />
                          {tr("مراكز التكلفة")}
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        {/* نفس الارتفاع الثابت المستخدَم في بقية تبويبات هذه الشاشة (TABS_GRID_HEIGHT)
                            — تمرَّر إلى DataGridView مباشرة (لا على العنصر الملفوف) ليتولى Wijmo
                            تمرير الصفوف داخلياً بشريط تمرير واحد بدل شريطين متداخلين. */}
                        <div className="w-full overflow-x-auto rounded-lg border">
                          <DataGridView
                            style={{ height: TABS_GRID_HEIGHT }}
                            scheme={costCenterScheme}
                            dataSource={formData.cost_centers ?? []}
                            isReport={false}
                            showContextMenu={false}
                            dontConvertToCards={true}
                          />
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="notes">
                    <Card>
                      <CardHeader className="pb-4">
                        <CardTitle className="text-lg">{tr("ملاحظات وتفاصيل إضافية")}</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div>
                          <Label htmlFor="notes" className="text-sm font-medium">
                            {tr("ملاحظات")}
                          </Label>
                          <Textarea
                            id="notes"
                            value={formData.notes}
                            onChange={(e) => updateFormData("notes", e.target.value)}
                            className="text-start"
                            rows={3}
                          />
                          <Label htmlFor="transaction_notes" className="mt-4 block text-sm font-medium">
                            {tr("ملاحظات تظهر في الحركات")}
                          </Label>
                          <Textarea
                            id="transaction_notes"
                            value={formData.transaction_notes ?? ""}
                            maxLength={100}
                            onChange={(e) => updateFormData("transaction_notes", e.target.value.slice(0, 100))}
                            className="text-start"
                            rows={3}
                            placeholder={tr("ملاحظة تظهر عند اختيار الصنف في الحركات")}
                          />
                          <div className="mt-1 text-end text-xs text-muted-foreground">
                            {(formData.transaction_notes ?? "").length}/100
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="attachments">
                    <Card>
                      <CardHeader className="pb-4">
                        <CardTitle className="text-lg">{tr("المرفقات")}</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <AttachmentManager modelName="product" recordId={formData.id > 0 ? formData.id : null} />
                      </CardContent>
                    </Card>
                  </TabsContent>
                  {!isService && <TabsContent value="related">
                    <Card>
                      <CardHeader className="pb-2"><div className="flex items-center justify-between gap-2"><CardTitle className="text-lg">{tr("الأصناف التابعة")}</CardTitle><div className="flex flex-wrap items-center gap-2"><Button type="button" variant="outline" onClick={() => setRelatedImportOpen(true)} disabled={!formData.id || !canUpdate}><FileSpreadsheet className="me-2 h-4 w-4" />{tr("استيراد من Excel")}</Button><Button type="button" onClick={() => setRelatedProductSearchOpen(true)} disabled={!formData.id}><Plus className="me-2 h-4 w-4" />{tr("إضافة صنف")}</Button></div></div></CardHeader>
                      <CardContent><div className="mb-4 max-w-xl"><Label>{tr("إضافة الأصناف التابعة")}</Label><select className="mt-1 h-10 w-full rounded-md border bg-background px-3" value={formData.related_items_mode || 1} onChange={(event) => updateFormData("related_items_mode", Number(event.target.value))}><option value={1}>{tr("عدم المعالجة")}</option><option value={2}>{tr("إضافة الأصناف التابعة فقط")}</option><option value={3}>{tr("إضافة الصنف والاصناف التابعة")}</option><option value={4}>{tr("اختيار يدوي من الاصناف التابعة")}</option></select></div>{!formData.id && <p className="mb-3 text-sm text-muted-foreground">{tr("احفظ الصنف أولاً لإضافة أصناف تابعة.")}</p>}<div className="w-full overflow-x-auto rounded-lg border"><DataGridView style={{ height: TABS_GRID_HEIGHT }} dataSource={relatedProducts} scheme={relatedProductScheme} cellEditEnded={onRelatedCellEditEnded} selectionChanged={(grid: wjGrid.FlexGrid) => setRelatedProductRow(grid.selection.row)} isReport={false} showContextMenu={false} dontConvertToCards={true} /></div><p className="mt-2 text-xs text-muted-foreground">{tr("F7: حذف الصف المحدد")}</p></CardContent>
                    </Card>
                  </TabsContent>}
                  {!isService && <TabsContent value="manufacturing-components">
                    <Card>
                      <CardHeader className="pb-2"><div className="flex items-center justify-between gap-2"><CardTitle className="text-lg">{tr("مكونات التصنيع")}</CardTitle><div className="flex flex-wrap items-center gap-2"><Button type="button" variant="outline" onClick={() => setManufacturingComponentsImportOpen(true)} disabled={!formData.id || !canUpdate}><FileSpreadsheet className="me-2 h-4 w-4" />{tr("استيراد من Excel")}</Button><Button type="button" onClick={() => setManufacturingComponentSearchOpen(true)} disabled={!formData.id}><Plus className="me-2 h-4 w-4" />{tr("إضافة مكون")}</Button></div></div></CardHeader>
                      <CardContent>{!formData.id && <p className="mb-3 text-sm text-muted-foreground">{tr("احفظ الصنف أولاً لإضافة مكونات التصنيع.")}</p>}<div className="w-full overflow-x-auto rounded-lg border"><DataGridView style={{ height: TABS_GRID_HEIGHT }} dataSource={manufacturingComponents} scheme={manufacturingComponentScheme} isReport={false} showContextMenu={false} dontConvertToCards={true} beginningEdit={manufacturingComponentBeginningEdit} cellEditEnded={manufacturingComponentCellEditEnded} /></div><p className="mt-2 text-xs text-muted-foreground">{tr("الكمية تُحتسب تلقائياً من الأبعاد والعدد لمكونات القياس غير العادي، ويمكن تعديلها مباشرة للمكونات العادية.")} {tr("نسبة الهدر تُضاف لكمية المكوّن المصروفة في سند الانتاج.")}</p>
                        <div className="mt-4 rounded-lg border bg-muted/30 p-3">
                          <p className="mb-2 text-sm font-semibold">{tr("تكاليف الانتاج المعيارية لكل وحدة منتَجة")}</p>
                          <div className="grid gap-3 sm:grid-cols-4">
                            {([["labor_cost", "أجور عمال"], ["overhead_cost", "مصاريف تشغيل (كهرباء، ماء، آلات)"], ["packaging_cost", "تغليف وتعبئة"], ["shelf_life_days", "مدة الصلاحية (يوم)"]] as const).map(([key, label]) => (
                              <div key={key} className="space-y-1">
                                <Label className="text-xs">{tr(label)}</Label>
                                <Input type="number" min={0} step="any" dir="ltr" disabled={!formData.id || !canUpdate} value={recipeCosts[key]} onChange={(event) => setRecipeCosts((value) => ({ ...value, [key]: event.target.value }))} />
                              </div>
                            ))}
                          </div>
                          <p className="mt-2 text-xs text-muted-foreground">{tr("التكاليف تُضاف تلقائياً (× الكمية المنتَجة) إلى التكاليف الإضافية في سند الانتاج فتدخل في كلفة المنتَج؛ مدة الصلاحية تملأ تاريخ صلاحية المنتَج تلقائياً.")}</p>
                        </div></CardContent>
                    </Card>
                  </TabsContent>}
                </>
              )}
              </div>
            </Tabs>
          </form>
        </div>
      </div>
      {/* خارج <Tabs> عمداً — زرّا "اضافة" لهما في تبويب "معلومات إضافية"، بينما كانت هاتان
          النافذتان مُعشَّشتين سابقاً داخل TabsContent="units"؛ Radix Tabs لا يُبقي محتوى التبويبات
          غير النشطة في DOM افتراضياً، فكان الضغط على "اضافة" من تبويب آخر لا يُظهر شيئاً إطلاقاً
          لأن هاتين النافذتين لم تكونا موجودتين في DOM أصلاً حينها. */}
      <ProductNumbers
        open={originalNumbersDialogOpen}
        onOpenChange={setOriginalNumbersDialogOpen}
        title={tr("الرقم الأصلي")}
        numbers={formData.original_numbers}
        onUpdateNumbers={(newNumbers) => updateFormData("original_numbers", newNumbers)}
        numberType={1}
        excludeProductId={formData.id}
        currentProductName={formData.product_name}
        onDuplicateError={(message) => toast.current?.show({ severity: "error", summary: "", detail: message, life: 4000 })}
      />
      <ProductSearchPopup
        visible={relatedProductSearchOpen && canView && canUpdate}
        onClose={() => { setRelatedProductSearchOpen(false); setRelatedProductRow(null) }}
        onSelect={(products) => addRelatedProduct(products[0])}
        priceCategoryId={1}
        ShowSelect={false}
        searchText=""
        productTypes={[1]}
      />
      <Dialog open={Boolean(relatedOptionsDraft)} onOpenChange={(open) => { if (!open) setRelatedOptionsDraft(null) }}>
        <DialogContent className="max-w-md" dir={appDir()}>
          <DialogHeader><DialogTitle>{tr("خيارات الصنف التابع")}</DialogTitle></DialogHeader>
          {relatedOptionsDraft && <div className="space-y-4">
            <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm"><span className="font-mono">{relatedOptionsDraft.related_code}</span> — {relatedOptionsDraft.related_name}</div>
            {/* الكمية لكل 1 من الصنف ووحدتها (مثلاً 150 غرام بطاطا لكل ساندويش) */}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5"><Label htmlFor="related-quantity">{tr("الكمية")}</Label>
                <Input id="related-quantity" type="number" min={0} step="any" dir="ltr" value={relatedOptionsDraft.quantity ?? 1}
                  onChange={(event) => setRelatedOptionsDraft((draft) => draft && { ...draft, quantity: event.target.value === "" ? 0 : Number(event.target.value) })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="related-unit">{tr("الوحدة")}</Label>
                <select id="related-unit" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={relatedOptionsDraft.unit_id ? String(relatedOptionsDraft.unit_id) : ""}
                  onChange={(event) => { const unit = relatedOptionsDraft.units?.find((row) => String(row.unit_id) === event.target.value); setRelatedOptionsDraft((draft) => draft && { ...draft, unit_id: unit?.unit_id || null, unit_name: unit?.unit_name || "" }) }}>
                  {!relatedOptionsDraft.units?.length && <option value={relatedOptionsDraft.unit_id ? String(relatedOptionsDraft.unit_id) : ""}>{relatedOptionsDraft.unit_name || tr("الوحدة الافتراضية")}</option>}
                  {(relatedOptionsDraft.units || []).map((unit) => <option key={unit.unit_id} value={String(unit.unit_id)}>{unit.unit_name}</option>)}
                </select></div>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={relatedOptionsDraft.add_price !== false} onCheckedChange={(checked) => setRelatedOptionsDraft((draft) => draft && { ...draft, add_price: checked === true })} />{tr("اضافة السعر عند الاختيار")}</label>
            <label className="flex cursor-pointer items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={relatedOptionsDraft.no_kitchen_print === true} onCheckedChange={(checked) => setRelatedOptionsDraft((draft) => draft && { ...draft, no_kitchen_print: checked === true })} /><span>{tr("عدم الاظهار في فواتير المطعم")}<span className="block text-xs text-muted-foreground">{tr("لا يُضاف لطلب الطاولة ولا يُطبع في المطبخ، ويُضاف لفاتورة المبيعات عند الدفع بسعر صفر")}</span></span></label>
          </div>}
          <DialogFooter className="gap-2"><Button type="button" variant="outline" onClick={() => setRelatedOptionsDraft(null)}>{tr("إلغاء")}</Button><Button type="button" onClick={confirmRelatedOptions}>{tr("موافق")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      {formData.id > 0 && <ManufacturingComponentsImportDialog open={relatedImportOpen && canUpdate} onOpenChange={setRelatedImportOpen} productId={Number(formData.id)} onLines={importRelatedProducts} labels={RELATED_IMPORT_LABELS} />}
      {formData.id > 0 && <ManufacturingComponentsImportDialog open={manufacturingComponentsImportOpen && canUpdate} onOpenChange={setManufacturingComponentsImportOpen} productId={Number(formData.id)} onLines={importManufacturingComponents} />}
      <ProductSearchPopup
        visible={alternativeSearchOpen && canView && canUpdate}
        onClose={() => setAlternativeSearchOpen(false)}
        onSelect={(products) => { setAlternativeSearchOpen(false); const picked = Number(products[0]?.id); if (picked > 0 && picked !== Number(formData.id)) void saveAlternativeIds([...alternatives.map((row) => row.id), picked]) }}
        priceCategoryId={1}
        ShowSelect={false}
        searchText=""
        productTypes={[1]}
        selectBaseProduct
        title={tr("اختيار صنف بديل")}
      />
      <ProductSearchPopup
        visible={manufacturingComponentSearchOpen && canView && canUpdate}
        onClose={() => setManufacturingComponentSearchOpen(false)}
        onSelect={(products) => addManufacturingComponent(products[0])}
        priceCategoryId={1}
        ShowSelect={false}
        searchText=""
        productTypes={[1]}
        selectBaseProduct
        title={tr("اختيار مكون تصنيع")}
      />
      <ProductNumbers
        open={factoryNumbersDialogOpen}
        onOpenChange={setFactoryNumbersDialogOpen}
        title={tr("رقم المصنع")}
        numbers={formData.factory_numbers}
        onUpdateNumbers={(newNumbers) => updateFormData("factory_numbers", newNumbers)}
        numberType={2}
        excludeProductId={formData.id}
        currentProductName={formData.product_name}
        onDuplicateError={(message) => toast.current?.show({ severity: "error", summary: "", detail: message, life: 4000 })}
      />
      {costCenterSearchOpen && selectedCostCenterType && (
        <SearchCostCenterDialog
          open={costCenterSearchOpen}
          onOpenChange={(open) => {
            setCostCenterSearchOpen(open)
            if (!open) {
              setSelectedCostCenterRowIndex(null)
              setSelectedCostCenterType(null)
            }
          }}
          type={selectedCostCenterType}
          costCenters={costCenters as any}
          onSelect={(center) => {
            if (selectedCostCenterRowIndex == null) return
            updateCostCenterRow(selectedCostCenterRowIndex, "default_cost_center_id", Number(center.id))
            updateCostCenterRow(selectedCostCenterRowIndex, "cost_center_name", center.name || "")
            setSelectedCostCenterRowIndex(null)
            setSelectedCostCenterType(null)
            setCostCenterSearchOpen(false)
          }}
        />
      )}

      <SimpleListPicker
        open={unitPickerOpen}
        onOpenChange={setUnitPickerOpen}
        title={tr("اختر الوحدة")}
        addTarget={LOOKUP_TARGETS.unit} onAddRefresh={() => refreshDefinition("units")}
        items={(definitions.units || []).map((u: any): SimpleListPickerItem => ({ id: u.id, label: u.unit_name }))}
        onSelect={(item) => {
          if (unitPickerRow == null) return
          updateUnitRow(unitPickerRow, { unit_id: Number(item.id), unit_name: item.label })
        }}
      />

      <SimpleListPicker
        open={pricesPickerOpen}
        onOpenChange={setPricesPickerOpen}
        addTarget={pricesPickerField === "category" ? LOOKUP_TARGETS.price_category : pricesPickerField === "unit" ? undefined : LOOKUP_TARGETS.currency}
        onAddRefresh={() => refreshDefinition(pricesPickerField === "category" ? "price_category" : "currencies")}
        title={pricesPickerField === "category" ? tr("اختر فئة السعر") : pricesPickerField === "unit" ? tr("اختر الوحدة") : tr("اختر العملة")}
        items={
          pricesPickerField === "category"
            ? (definitions.price_category || []).map((c: any): SimpleListPickerItem => ({ id: c.id, label: c.name }))
            : pricesPickerField === "unit"
              ? Array.from(new Map((formData.units || []).filter((u: UnitItem) => Number(u.unit_id) > 0).map((u: UnitItem) => [Number(u.unit_id), { id: Number(u.unit_id), label: String(u.unit_name || "") }])).values()) as SimpleListPickerItem[]
              : (definitions.currencies || []).map((c: any): SimpleListPickerItem => ({ id: c.id, label: c.currency_name }))
        }
        onSelect={(item) => {
          if (pricesPickerRow == null) return
          if (pricesPickerField === "category") {
            updatePriceRow(pricesPickerRow, { price_category_id: Number(item.id), price_name: item.label })
          } else if (pricesPickerField === "unit") {
            updatePriceRow(pricesPickerRow, { unit_id: Number(item.id), unit_name: item.label })
          } else {
            updatePriceRow(pricesPickerRow, { currency_id: Number(item.id), currency_name: item.label })
          }
        }}
      />

      <SimpleListPicker
        open={storePickerOpen}
        onOpenChange={setStorePickerOpen}
        title={tr("اختر المستودع")}
        addTarget={LOOKUP_TARGETS.warehouse} onAddRefresh={() => refreshDefinition("warehouses")}
        items={(definitions.warehouses || []).map((w: any): SimpleListPickerItem => ({ id: w.id, label: w.warehouse_name }))}
        onSelect={(item) => {
          if (storePickerRow == null) return
          updateStoreRow(storePickerRow, { store_id: Number(item.id), store_name: item.label })
        }}
      />

      <SimpleListPicker
        open={statusPickerOpen}
        onOpenChange={setStatusPickerOpen}
        title={tr("حالة مركز التكلفة")}
        items={costCenterStatusOptions.map((option): SimpleListPickerItem => ({ id: option.value, label: option.label }))}
        onSelect={(item) => {
          if (statusPickerRow == null) return
          updateCostCenterRow(statusPickerRow, "required_in_transactions", Number(item.id))
          updateCostCenterRow(statusPickerRow, "required_label", item.label)
        }}
      />

      {brandSearchOpen && selectedBrandType && (
        <SearchBrandDialog
          open={brandSearchOpen}
          onOpenChange={(open) => {
            setBrandSearchOpen(open)
            if (!open) {
              setSelectedBrandRowIndex(null)
              setSelectedBrandType(null)
            }
          }}
          type={selectedBrandType}
          brands={brands as any}
          onSelect={(brand) => {
            if (selectedBrandRowIndex == null) return
            updateBrandRow(selectedBrandRowIndex, "brand_id", Number(brand.id))
            updateBrandRow(selectedBrandRowIndex, "brand_name", brand.name || "")
            setSelectedBrandRowIndex(null)
            setSelectedBrandType(null)
            setBrandSearchOpen(false)
          }}
        />
      )}
    </div>
  )
}

/** خيارات اضافات المطعم: طريقة الاختيار + «اظهار الاصناف التابعة للمجموعة بعد الاختيار» ومجموعتها */
function RestaurantExtrasOptions({ followupGroupId, onChange }: {
  followupGroupId: number | null
  onChange: (patch: { restaurant_followup_group_id?: number | null }) => void
}) {
  const [groups, setGroups] = useState<{ id: number; name: string }[]>([])
  const [showFollowup, setShowFollowup] = useState(Boolean(followupGroupId))
  useEffect(() => { if (followupGroupId) setShowFollowup(true) }, [followupGroupId])
  useEffect(() => {
    let alive = true
    fetch("/api/item-groups", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : []))
      .then((rows) => { if (alive && Array.isArray(rows)) setGroups(rows.filter((row: any) => row.status !== "غير نشط").map((row: any) => ({ id: Number(row.id), name: String(row.group_name || row.group_code || row.id) }))) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [])
  const select = "mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
  return (
    <div className="mt-3 rounded-xl border border-orange-200 bg-orange-50/50 p-3 dark:border-orange-900 dark:bg-orange-950/20">
      <div>
        <label className="flex h-6 items-center gap-2 text-sm font-medium">
          <Checkbox checked={showFollowup} onCheckedChange={(checked) => { const on = checked === true; setShowFollowup(on); if (!on) onChange({ restaurant_followup_group_id: null }) }} />
          {tr("اظهار الاصناف التابعة للمجموعة بعد الاختيار")}
        </label>
        {showFollowup && (
          <select aria-label={tr("مجموعة الأصناف")} className={select} value={followupGroupId ?? ""} onChange={(event) => onChange({ restaurant_followup_group_id: Number(event.target.value) > 0 ? Number(event.target.value) : null })}>
            <option value="">{tr("اختر المجموعة (مثال: المشروبات)")}</option>
            {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        )}
      </div>
    </div>
  )
}
