"use client"

import { useItemWeights, totalWeightKg } from "@/hooks/use-item-weights"
import NativeSelect from "@/components/common/native-select"
import { tr, appDir } from "@/lib/i18n"
import { roundAmount, amountDecimals } from "@/lib/decimals"
import { useVoucherPricingPermission, voucherPricingPermissionLabel } from "@/components/auth/transaction-access-gate"
import type { VoucherPricingAction } from "@/lib/transaction-permission-definitions"
import { useEffect, useMemo, useRef, useState } from "react"
import { armVoucherWhatsApp } from "@/lib/voucher-print/whatsapp-share"
import { useMyVan, useVanCar } from "@/lib/use-van-car"
import { fetchCustomerDefaultSalesman, useCustomerDefaultSalesman } from "@/lib/use-customer-default-salesman"
import { computeVoucherTax } from "@/lib/item-vat"
import { itemVatRateFor, useItemVatRates } from "@/lib/use-item-vat-rates"
import {
  applyItemAmountAction,
  finiteItemNumber,
  guardItemAmountInput,
  handleItemAmountKeyDown,
  parseItemAmount,
  type AppliedItemAmountAction,
} from "@/lib/item-amount"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import Messages from "@/components/common/Messages"
import ProgressSpinner from "@/components/ProgressSpinner/ProgressSpinner"
import DataGridView from "@/components/common/DataGridView"
import AttachmentManager from "@/components/common/AttachmentManager"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import AccountBalanceField from "@/components/common/account-balance-field"
import { takeVoucherPrefill } from "@/lib/ai-voucher-prefill"
import AccountSearchDialog, { type AccountItem } from "@/components/customer/account-search-dialog"
import AccountCostCenters, { type JournalCostCenterSelection } from "@/components/customer/account-cost-centers"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { requestProductVariant } from "@/components/products/product-variant-service"
import StoresSearchPopup from "@/components/products/StoresSearchPopup"
import UnitsSearchPopup from "@/components/products/UnitsSearchPopup"
import InvoiceFromDeliveryPopup from "@/components/sales/InvoiceFromDeliveryPopup"
import InvoiceFromOrderPopup from "@/components/sales/InvoiceFromOrderPopup"
import PostVoucherDialog, { type PostVoucherAction } from "@/components/common/post-voucher-dialog"
import ItemExpiryDatePicker, { autoPickExpiryLots, type ExpiryLotAllocation } from "@/components/common/ItemExpiryDatePicker"
import MeasurementInputDialog from "@/components/common/MeasurementInputDialog"
import { ItemSerialsDialog, requiredSerials, resolveSerialFlags, serialsSummary } from "@/components/inventory/item-serials-dialog"
import { ConsignmentPickerDialog, type ConsignmentHeader, type ConsignmentLine as ConsignmentPickerLine } from "@/components/sales/consignment-picker-dialog"
import { KeyAction } from "@grapecity/wijmo.grid"
import * as wjcCore from "@grapecity/wijmo"
import { Menu } from "@grapecity/wijmo.input"
import PrimeDropdown from "@/components/common/FocusDropdown"
import DateTimeControl from "@/components/common/date-time-control"
import Util from "@/components/common/Util"
import { useToast } from "@/hooks/use-toast"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { FileText, Package, Calculator, MessageSquare, UserRound, Wallet, TrendingUp, Percent, Truck, BadgeCheck, PackageSearch, ClipboardList, Layers, Paperclip } from "lucide-react"
import { VoucherTabTrigger, voucherTabListClass } from "@/components/common/voucher-tabs"
import { ShippingAddressDialog, shippingSummary, type ShippingInfo } from "@/components/sales/shipping-address-dialog"
import { BillsPaymentDialog } from "@/components/sales/bills-payment-dialog"
import { readVoucherClipboard, writeVoucherClipboard, type VoucherClipboardPayload } from "@/lib/voucher-clipboard"
import TransactionBranchField from "@/components/common/transaction-branch-field"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { keepDialogOpenOnEscape } from "@/lib/dialog-escape"
import { VoucherSearchButton, VoucherSearchDialog } from "@/components/common/voucher-search-dialog"
import { useTransactionSuccessMessages } from "@/lib/transaction-success"
import { SmsSendDialog } from "@/components/sms/sms-send-dialog"
import { pickRoleUnit } from "@/lib/product-unit-roles"
import VoucherItemCards, { type ItemCardField } from "@/components/sales/voucher-item-cards"
import { useIsMobile } from "@/hooks/use-mobile"
import { baseVariantName, normalizeVariantSelection, variantAddDelta, variantPriceChange } from "@/lib/variant-pricing"


// vch_type per voucher_types_tbl (app/api/sales-vouchers/_lib.ts, IDs 16-23) — هذا المكوّن يخدم
// الأنواع الثمانية جميعها الآن عبر خاصية voucherType (بنفس أسلوب unified-stock-voucher.tsx مع
// أنواعه الأربعة)، بدل خدمة النوع 17 (إرسالية مبيعات) حصراً كما كان. الثوابت هنا بدل استيرادها من
// _lib.ts (كود خادم يستخدم `sql` مباشرة، لا يجوز استيراده داخل مكوّن "use client").
export type SalesVoucherSubType = 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19
export const SALES_INVOICE_VCH_TYPE: SalesVoucherSubType = 12
export const DELIVERY_SELL_VCH_TYPE: SalesVoucherSubType = 13
export const DELIVERY_CONSIGNMENT_SALE_VCH_TYPE: SalesVoucherSubType = 14
export const RETURN_DELIVERY_CONSIGNMENT_SALE_VCH_TYPE: SalesVoucherSubType = 15
export const RETURN_SELL_VCH_TYPE: SalesVoucherSubType = 16
export const PURCHASE_INVOICE_VCH_TYPE: SalesVoucherSubType = 17
export const DELIVERY_PAY_VCH_TYPE: SalesVoucherSubType = 18
export const RETURN_PURCHASE_VCH_TYPE: SalesVoucherSubType = 19

export const SALES_VOUCHER_TYPE_LABELS: Record<SalesVoucherSubType, { title: string; listTitle: string }> = {
  12: { title: tr("فاتورة مبيعات"), listTitle: tr("فواتير المبيعات") },
  13: { title: tr("إرسالية مبيعات"), listTitle: tr("إرساليات المبيعات") },
  14: { title: tr("إرسالية برسم البيع"), listTitle: tr("إرساليات برسم البيع") },
  15: { title: tr("مرتجع إرسالية برسم البيع"), listTitle: tr("مرتجعات إرسالية برسم البيع") },
  16: { title: tr("مرتجع مبيعات"), listTitle: tr("مرتجعات المبيعات") },
  17: { title: tr("فاتورة مشتريات"), listTitle: tr("فواتير المشتريات") },
  18: { title: tr("إرسالية مشتريات"), listTitle: tr("إرساليات المشتريات") },
  19: { title: tr("مرتجع مشتريات"), listTitle: tr("مرتجعات المشتريات") },
}

// شكل التبويبات الحديث المشترك مع سند البضاعة وسند القبض — components/common/voucher-tabs.tsx

// خيارات تبويب "الضريبة" — نفس تسميات/قيم taxClassificationOptions وinvoiceTypeOptions
// وoffsetCodeOptions في components/orders/unified-sale-invoices.tsx حرفياً.
export const TAX_CLASSIFICATION_OPTIONS = [
  { label: tr("ضريبية"), value: 1 },
  { label: tr("معفاه"), value: 2 },
  { label: tr("صفرية"), value: 3 },
]
export const INVOICE_SOURCE_TYPE_OPTIONS = [
  { label: tr("عادية"), value: 1 },
  { label: tr("من ارسالية"), value: 2 },
  { label: tr("من طلبية"), value: 3 },
  // فاتورة مبيعات فقط: تُفوتر الأصناف من المتبقي في ارسالية برسم البيع (المندوب يُؤخذ منها)
  { label: tr("من ارسالية برسم البيع"), value: 4 },
]
// "أصول" (3) أُزيل من الاختيار بطلب المستخدم (الأصول تُشترى بفاتورة مشتريات ثم تُرسمل من شاشة الأصول الثابتة)،
// ويبقى ظاهراً فقط لسند محفوظ سابقاً بهذا النوع حتى لا تظهر قيمته فارغة.
const LEGACY_ASSETS_INVOICE_TYPE = { label: tr("أصول"), value: 3 }
export const INVOICE_TYPE_OPTIONS = [
  { label: tr("للتجارة"), value: 1 },
  { label: tr("خدمات"), value: 2 },
]
const SERVICES_ONLY_ERROR = tr("نوع الفاتورة خدمات — يمكن اختيار الخدمات فقط")
export const MAQASA_CODE_OPTIONS = [
  { label: tr("تجارية"), value: 1 },
  { label: tr("أصول"), value: 2 },
  { label: tr("خدمات"), value: 3 },
]

// حساب الضريبة الافتراضي حسب اتجاه السند: مبيعات (فاتورة/إرسالية/مرتجع مبيعات وبرسم البيع) أم
// مشتريات (فاتورة/إرسالية/مرتجع مشتريات) — يقرر أي حقل إعدادات عامة (sales/purchase tax account)
// يُستخدَم كافتراضي لحقل "حساب الضريبة" بتبويب "بيانات اضافية".
export const SALES_DIRECTION_VCH_TYPES: readonly SalesVoucherSubType[] = [12, 13, 14, 15, 16]

export interface SalesVoucherItemRow {
  product_id: number | null
  product_code: string
  product_name: string
  transaction_notes?: string
  base_product_name?: string
  attributes?: Array<{ name: string; values: string[]; value_images?: Record<string, string | null> }>
  selected_attributes?: Record<string, string>
  attribute_summary?: string
  barcode: string
  warehouse_id: number | null
  warehouse_name: string
  unit: string
  unit_id?: number | null
  unit_name?: string
  quantity: number | null
  bonus_quantity: number | null
  unit_price: number | null
  // السعر الأصلي معبراً عنه بعملة النظام/الأساس (التخزين الثابت لغرض إعادة التحويل عند تبديل العملات)
  base_unit_price?: number | null
  discount_percent: number | null
  total_price: number | null
  line_amount?: number | null
  batch_number: string
  expiry_date: string
  serial_numbers: string[]
  // الصنف له رقم تسلسلي: الأرقام المُدخلة (العدد = الكمية + البونص) وملخّص العرض في الشبكة
  has_serial?: boolean
  serials?: string[]
  serials_text?: string
  source_voucher_id: number | null
  source_voucher_type: number | null
  source_currency_id?: number | null
  source_currency_code?: string
  source_rate?: number
  order_item_id?: number | null
  delivery_item_id?: number | null
  item_name?: string
  note: string
  // أبعاد/عدد اختيارية بمستوى السطر — نفس الآلية والأعمدة الأربعة في unified-stock-voucher.tsx
  // (تظهر فقط إن فُعِّلت أعمدتها من إعدادات السند أو احتاجها صنف نوع قياسه غير عادي فعلياً).
  length: number | null
  width: number | null
  height: number | null
  count: number | null
  // مُخزَّنان من بيانات الصنف عند اختياره — لفتح ItemExpiryDatePicker تلقائياً عند إدخال كمية موجبة
  // لصنف متتبَّع، بنفس منطق سند اخراج بضاعة (إرسالية المبيعات تستهلك من مخزون قائم دوماً).
  has_expiry?: boolean
  has_batch?: boolean
  // نوع القياس وأبعاد الصنف الافتراضية — نفس measurment_id/product_length/product_width/product_density
  // في unified-stock-voucher.tsx، تقرر recalcQuantityFromMeasurement أدناه.
  measurment_id?: number | null
  product_length?: number | null
  product_width?: number | null
  product_density?: number | null
  // للعرض فقط (تفاصيل كميات الصنف) — لا تُرسَل للحفظ.
  current_stock?: number
  // العروض والأسعار الخاصة (lib/promotions.ts): آخر قيمة طبّقها العرض — تُحدَّث تلقائياً ما دام المستخدم لم
  // يغيّر الحقل يدوياً (القيمة الحالية = قيمة العرض)، وتُرجَع عند زوال العرض. promo_free: سطر صنف مجاني أضافه العرض.
  promo_price?: number | null
  promo_original_price?: number | null
  promo_discount?: number | null
  promo_bonus?: number | null
  promo_free?: string | null
  promo_label?: string
  // حركات المشتريات: آخر سعر شراء للصنف بالوحدة الرئيسية — سعر السطر الافتراضي = هذا × معامل الوحدة المختارة
  purchase_base_price?: number | null
  units?: { unit_id: number; unit_name: string; price: number; barcode: string; to_main_qnty: number }[]
  // تبويب "تفاصيل حسابات الاصناف" — يظهر فقط لفاتورة مبيعات/مشتريات ومردود مبيعات/مشتريات (انظر
  // ITEM_ACCOUNT_CONFIG أدناه). حساب واحد لكل سطر (بخلاف سند الاستعمال في unified-stock-voucher.tsx
  // الذي يحمل حسابَي مشتريات/مصروف معاً)، يُملأ تلقائياً من حساب الصنف نفسه إن وُجد وإلا من الحساب
  // الافتراضي المُعرَّف بالإعدادات العامة، وقابل للتعديل يدوياً عبر زر البحث.
  account_id: number | null
  account_code?: string
  account_name?: string
  account_cost_centers?: JournalCostCenterSelection[]
  // السعر شامل (الضريبة) — للعرض فقط، يُحتسَب من unit_price (المُخزَّن دوماً غير شامل الضريبة)
  // ونسبة ضريبة السند كاملاً (form.vat_percent) عند كل مزامنة لـitemsCollectionView، وليس حقلاً
  // محفوظاً بذاته.
  unit_price_incl_tax?: number
}

export interface SalesDeliveryRecord {
  id: number
  vch_type: number
  vch_code: string
  vch_date: string
  vch_book_id: number | null
  branch_id: number | null
  currency_id: number | null
  rate: number
  account_id: number | null
  customer_name: string
  to_store_id: number | null
  salesman_id: number | null
  shipping_address: string
  shipping_info?: ShippingInfo | null
  linked_order_id: number | null
  // خصم/ضريبة على مستوى السند كاملاً (لا لكل سطر) — نفس نموذج unified-sales-order.tsx بالضبط:
  // discount_type "percentage"|"amount"، discount_value إما نسبة أو مبلغ ثابت بحسبه، vat_percent
  // نسبة ضريبة واحدة تُطبَّق على (المجموع الفرعي - الخصم). بلا تكلفة شحن/رسوم أخرى (غير مطلوبة هنا).
  discount_type: "percentage" | "amount"
  discount_value: number
  vat_percent: number
  amount: number
  manual_voucher: string
  manual_date: string
  note: string
  status: number
  is_printed: number
  // تبويب "الضريبة" — تصنيف ضريبي (1=ضريبية، 2=معفاة، 3=صفرية)، نوع الفاتورة (1=للتجارة، 2=خدمات،
  // 3=أصول)، هل السعر بالطباعة يشمل الضريبة، مقاصة (تحوّل بضاعة بين طرفين تُحصَّل ضريبتها لاحقاً)
  // وكودها (1=تجارية، 2=أصول، 3=خدمات) — كلها أعمدة محجوزة أصلاً على voucher_header_tbl
  // (vat_classification_id/invoice_type/vat_included/is_maqasa/maqasa_type، انظر receipts/_lib.ts).
  vat_classification_id: number | null
  invoice_type: number | null
  vat_included: boolean
  is_maqasa: boolean
  maqasa_type: number | null
  // تبويب "بيانات اضافية" — حساب الصندوق (من إعدادات المستخدم بحسب العملة) وحساب الضريبة (من
  // الحسابات الافتراضية بالإعدادات العامة)، للعرض فقط code/name (تُجلَب عبر JOIN من الخادم).
  cash_account_id: number | null
  cash_account_code?: string
  cash_account_name?: string
  tax_account_id: number | null
  tax_account_code?: string
  tax_account_name?: string
  phone: string
  due_date: string
  is_exported_sales: boolean
  // المنطقة — بجانب المندوب أسفل حقل العميل مباشرة، مصدرها المدن المُعرَّفة بالتعريفات
  // (cities/voucher_header_tbl.location_id، أقرب عمود محجوز مطابق لمعنى "منطقة").
  city_id: number | null
  invoice_source_type?: number | null
  source_voucher_id: number | null
  source_voucher_type: number | null
  has_linked_invoice?: boolean
  items: SalesVoucherItemRow[]
}

interface LookupOption {
  id: number
  name: string
}
interface CurrencyOption {
  value: number
  label: string
}
interface WarehouseOption {
  id: number
  warehouse_name: string
  code: string
}

interface UnifiedSalesDeliveryProps {
  /** عرض سند بالمعرّف (من نافذة بحث السندات) — يحمّله المكوّن الأب */
  onOpenVoucherById?: (voucherId: number) => void
  voucherType: SalesVoucherSubType
  dialogOpen: boolean
  openFullscreen?: boolean
  onOpenChange: (open: boolean) => void
  form: SalesDeliveryRecord
  onFormChange: <K extends keyof SalesDeliveryRecord>(field: K, value: SalesDeliveryRecord[K]) => void
  onBookChange?: (bookId: number | null) => void
  onInvoiceSourceTypeChange?: (value: number) => Promise<void>
  // يُستدعى عند كل تغيير للعملة (بما فيها تعيينها الأولي بسند جديد) — يُحدِّث حساب الصندوق الافتراضي
  // (تبويب "بيانات اضافية") وفق إعدادات المستخدم لتلك العملة. انظر handleCurrencyChange في
  // sales-delivery.tsx.
  onCurrencyChange?: (currencyId: number | null) => void
  onItemsChange: (items: SalesVoucherItemRow[]) => void
  voucherBooks?: LookupOption[]
  currencyOptions?: CurrencyOption[]
  baseCurrencyId?: number | null
  warehouses?: WarehouseOption[]
  defaultItemWarehouseId?: number | null
  salesmen?: LookupOption[]
  cities?: LookupOption[]
  // "اعدادات اخرى" (تبويب الحسابات الافتراضية للمستخدم) — إن فُعِّل، يُعامَل ما يكتبه المستخدم في
  // عمود "السعر" كسعر شامل الضريبة فيُحوَّل فوراً لغير شامل قبل تخزينه في unit_price (انظر
  // handleCellEditEnded أدناه).
  priceEntryIncludesTax?: boolean
  // نسبة الضريبة الافتراضية من الإعدادات العامة (نسبة الضريبة / نسبة الضريبة-مقاصة) — تُقرَأ فقط
  // عند تأكيد المستخدم إعادة نسبة الضريبة الافتراضية بعد الرجوع لتصنيف "ضريبية" من معفاه/صفرية
  // (انظر handleVatClassificationChange أدناه)؛ isMaqasa يحدّد أيهما (18 مثلاً بدل 16 إن مقاصة).
  resolveDefaultVatPercent?: (isMaqasa: boolean) => number
  isSaving?: boolean
  isLoading?: boolean
  currentIndex?: number
  totalRecords?: number
  isFirstRecord?: boolean
  isLastRecord?: boolean
  onNew?: () => void
  onSave: (action?: PostVoucherAction, keepSavedVoucher?: boolean) => Promise<boolean>
  // قيمة محسوبة تلقائياً (ليست تعديلاً من المستخدم) ⇐ لا تُعتبر "تم تعديل البيانات" عند فتح سند محفوظ
  onDerivedFormChange?: <K extends keyof SalesDeliveryRecord>(field: K, value: SalesDeliveryRecord[K]) => void
  onValidateSave?: () => string | null | Promise<string | null>
  onDelete?: () => void
  onNavigate?: (direction: "first" | "previous" | "next" | "last") => void
  onPrint?: () => void
  onClone?: () => void
  onCodeResolved?: (id: number) => void
  onCodeNotFound?: (code: string) => void
  errorMessages?: string[]
  hasUnsavedChanges: (items?: SalesVoucherItemRow[]) => boolean
  gridResetToken?: number
}

// تاريخ اصطلاحي لصنف بلا تتبع صلاحية فعلي — نفس القيمة والسبب المُستخدَمين في unified-stock-voucher.tsx
// وstock-vouchers/_lib.ts (NO_EXPIRY_SENTINEL_DATE) للتوافق مع نفس ledger "المتاح".
const DEFAULT_EXPIRY_DATE = "1990-01-01"

const numberValue = (value: number | null | undefined) => (value === null || value === undefined ? "" : value)

const normalizeVoucherCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 10)

export const toGridDateString = (value: string | null | undefined): string => (value || "").trim().slice(0, 10)

// سندات تُدخل بضاعة (مرتجع إرسالية برسم البيع/مرتجع مبيعات/فاتورة وإرسالية مشتريات): الدفعة تُكتب يدوياً
// (صلاحية/رقم تشغيلي جديدان) بدل اختيارها من مخزون قائم كسندات الإخراج.
const INCOMING_LOT_VCH_TYPES = [15, 16, 17, 18]

// تاريخ صلاحية مكتوب: YYYY-MM-DD أو DD-MM-YYYY بفواصل - . / (نفس parseFlexibleDate في unified-stock-voucher.tsx)
const parseLotDate = (raw: string): string | null => {
  const match = raw.trim().match(/^(\d{1,4})[-./](\d{1,2})[-./](\d{1,4})$/)
  if (!match) return null
  const [, p1, p2, p3] = match
  let [year, month, day] = p1.length === 4 ? [Number(p1), Number(p2), Number(p3)] : [Number(p3), Number(p2), Number(p1)]
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null
  if (year < 100) year += 2000
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

// نفس resolveFlexControl/selectCell/waitForGridReady في unified-stock-voucher.tsx حرفياً — انظر
// شرحهما هناك (يطبّعان غلاف React الخاص بـWijmo عن عنصر التحكم الفعلي).
const resolveFlexControl = (grid: any): any => {
  if (!grid) return null
  if ("control" in grid) {
    const control = grid.control
    return control && control.columns ? control : null
  }
  return grid.columns ? grid : null
}

// الشبكة تُزال من DOM عند الانتقال لتبويب آخر (بيانات اضافية...) لكن مرجعها (من initialized) يبقى
// يشير للنسخة المُتلَفة — finishEditing عليها يرمي استثناءً فيوقف F3 قبل الانتقال لتبويب الأصناف والحفظ.
const safeFinishEditing = (grid: any) => {
  const control = resolveFlexControl(grid)
  if (!control || typeof control.finishEditing !== "function") return
  if (control.hostElement && !control.hostElement.isConnected) return
  try { control.finishEditing() } catch { /* شبكة مُتلَفة أو قيد إعادة البناء */ }
}

// قراءة .selection الآمنة — نفس عطل "Cannot read properties of null (reading 'selection')" الذي
// كان يُظَنّ مُعالَجاً بالفعل عبر resolveFlexControl (انظر تعليقها بـunified-stock-voucher.tsx):
// control وcontrol.columns كلاهما صحيحان فعلاً فيمرّ فحصها، لكن getter الخاص بـ.selection نفسه في
// Wijmo يتحطّم داخلياً بحالة حدّية أخرى (حقل باطني آخر لا يزال null أثناء نافذة زمنية قصيرة من
// إعادة بناء تخطيط الشبكة) — try/catch يكفي إذ هذه القراءة مجرد تحسين (حفظ موضع التحديد السابق قبل
// تحديث itemsSource) لا حرج بتجاهله عند فشله.
const readGridSelection = (grid: any): { row: number; col: number } | null => {
  try {
    const sel = grid?.selection
    return sel ? { row: sel.row, col: sel.col } : null
  } catch {
    return null
  }
}

const selectCell = (rawGrid: any, row: number, colName: string) => {
  const grid = resolveFlexControl(rawGrid)
  if (!grid || !grid.columns || typeof grid.select !== 'function') return
  if (!grid.rows || grid.rows.length <= row) return
  try {
    grid.select(row, colName)
  } catch {
    // The Wijmo control may still be initializing internally; ignore this and
    // let focus restoration retry later via waitForGridReady or other handlers.
  }
}

const waitForGridReady = (getGrid: () => any, onReady: (grid: any) => void, attempts = 10, minRows = 0) => {
  const grid = resolveFlexControl(getGrid())
  if (grid && grid.columns && (!minRows || (grid.rows && grid.rows.length >= minRows))) {
    onReady(grid)
    return
  }
  if (attempts <= 0) return
  setTimeout(() => waitForGridReady(getGrid, onReady, attempts - 1, minRows), 50)
}

// ترتيب أعمدة الشبكة القابلة للتوقف عبر Tab/Enter — batch_number/expiry_date مُستثنيان (كالإرسالية
// الداخلية في unified-stock-voucher.tsx) لأنهما للقراءة فقط، يُملآن حصراً عبر ItemExpiryDatePicker.
// أعمدة الأبعاد الأربعة لم تعد ضمن هذا الترتيب — تُدخَل عبر MeasurementInputDialog بدل أن تكون
// أعمدة شبكة منفصلة.
const fieldOrder = ["product_code", "quantity", "bonus_quantity", "unit_price", "discount_percent", "note"]

const emptyItemRow: SalesVoucherItemRow = {
  product_id: null,
  product_code: "",
  product_name: "",
  barcode: "",
  warehouse_id: null,
  warehouse_name: "",
  unit: "",
  unit_name: "",
  quantity: null,
  bonus_quantity: null,
  unit_price: null,
  base_unit_price: null,
  discount_percent: null,
  total_price: null,
  line_amount: null,
  batch_number: "",
  expiry_date: "",
  serial_numbers: [],
  source_voucher_id: null,
  source_voucher_type: null,
  source_currency_id: null,
  source_currency_code: "",
  source_rate: undefined,
  note: "",
  length: null,
  width: null,
  height: null,
  count: null,
  account_id: null,
}

// تبويب "تفاصيل حسابات الاصناف" يظهر فقط لفاتورة مبيعات/مشتريات ومردود مبيعات/مشتريات (وليس
// لأنواع الإرسالية الأربعة الأخرى) — لكل نوع حقل حساب على الصنف نفسه (products.<productField>)
// يُقرأ أولاً، وإلا فالحساب الافتراضي من الإعدادات العامة (system_settings.<settingsKey>، انظر
// default_selling_account_id وأخواتها في components/settings/system-settings.tsx).
const ITEM_ACCOUNT_CONFIG: Partial<Record<SalesVoucherSubType, { productField: string; settingsKey: string }>> = {
  [SALES_INVOICE_VCH_TYPE]: { productField: "selling_account_id", settingsKey: "default_selling_account_id" },
  [RETURN_SELL_VCH_TYPE]: { productField: "selling_returns_account_id", settingsKey: "default_selling_returns_account_id" },
  [PURCHASE_INVOICE_VCH_TYPE]: { productField: "purchase_account_id", settingsKey: "default_purchase_account_id" },
  [RETURN_PURCHASE_VCH_TYPE]: { productField: "purchase_returns_account_id", settingsKey: "default_purchase_returns_account_id" },
}

// مبلغ السطر = الكمية × السعر فقط — لا خصم/ضريبة بمستوى السطر (نُقِلا لمستوى السند كاملاً، انظر
// discount_type/discount_value/vat_percent في SalesDeliveryRecord وtotals أدناه، بنفس نموذج
// unified-sales-order.tsx تماماً).
const recalcLineAmounts = (row: SalesVoucherItemRow): Pick<SalesVoucherItemRow, "total_price" | "line_amount"> => {
  const quantity = finiteItemNumber(row.quantity) ?? 0
  const price = finiteItemNumber(row.unit_price) ?? 0
  const discountPercent = finiteItemNumber(row.discount_percent) ?? 0
  const amount = roundAmount(quantity * price * (1 - discountPercent / 100))
  return { total_price: amount, line_amount: amount }
}

export default function UnifiedSalesDelivery({
  onOpenVoucherById,
  voucherType,
  dialogOpen,
  openFullscreen = false,
  onOpenChange,
  form,
  onFormChange,
  onBookChange,
  onInvoiceSourceTypeChange,
  onCurrencyChange,
  onItemsChange,
  voucherBooks = [],
  currencyOptions = [],
  baseCurrencyId,
  warehouses = [],
  defaultItemWarehouseId = null,
  salesmen = [],
  cities = [],
  priceEntryIncludesTax = false,
  resolveDefaultVatPercent,
  isSaving = false,
  isLoading = false,
  currentIndex = 0,
  totalRecords = 0,
  isFirstRecord = true,
  isLastRecord = true,
  onNew,
  onSave,
  onValidateSave,
  onDerivedFormChange,
  onDelete,
  onNavigate,
  onPrint,
  onClone,
  onCodeResolved,
  onCodeNotFound,
  errorMessages = [],
  gridResetToken = 0,
  hasUnsavedChanges,
}: UnifiedSalesDeliveryProps) {
  const workspaceTabActive = useWorkspaceTabActive()
  const TITLE = SALES_VOUCHER_TYPE_LABELS[voucherType].title
  const isDeliveryVoucher = [DELIVERY_SELL_VCH_TYPE, DELIVERY_CONSIGNMENT_SALE_VCH_TYPE, RETURN_DELIVERY_CONSIGNMENT_SALE_VCH_TYPE, DELIVERY_PAY_VCH_TYPE].includes(voucherType)
  const isSalesDeliveryVoucher = [DELIVERY_SELL_VCH_TYPE, DELIVERY_CONSIGNMENT_SALE_VCH_TYPE, RETURN_DELIVERY_CONSIGNMENT_SALE_VCH_TYPE].includes(voucherType)
  const isPurchaseDeliveryVoucher = [PURCHASE_INVOICE_VCH_TYPE, DELIVERY_PAY_VCH_TYPE, RETURN_PURCHASE_VCH_TYPE].includes(voucherType)
  // فرق سعر المتغير المختار عند إضافة صنف: البيع ⇐ سعر القيمة − سعر السطر؛ المشتريات (سعر السطر = سعر شراء) ⇐
  // فرق القيمة عن سعر بيع الصنف فقط (كبير 40 لصنف سعره 35 ⇐ +5 على سعر الشراء) لا استبداله بسعر البيع
  const voucherVariantDelta = async (product: any, basePrice: number) => !product?.selected_attributes || !Object.keys(product.selected_attributes).length ? 0
    : isPurchaseDeliveryVoucher ? variantPriceChange(Number(product?.product_id || product?.id), {}, product?.selected_attributes, 1)
    : variantAddDelta(product, basePrice, 1)
  // عنوان بطاقة الملخص أعلى الشاشة يتبع نوع السند الفعلي بدل "ملخص الطلبية" الثابت: فاتورة
  // لفاتورة مبيعات/مشتريات، مرتجع لمرتجع مبيعات/مشتريات (بما فيها مرتجع إرسالية برسم البيع)،
  // وإرسالية لبقية الأنواع (إرسالية مبيعات/برسم البيع/مشتريات).
  const summaryLabel = TITLE.includes("مرتجع") ? tr("ملخص المرتجع") : TITLE.includes("فاتورة") ? tr("ملخص الفاتورة") : tr("ملخص الارسالية")
  const { toast } = useToast()
  const isLocked = form.status === 2 || form.status === 3
  // مندوب العميل يُعبّأ تلقائياً عند اختيار العميل (إن كان له مندوب، وإلا يبقى كما هو)
  useCustomerDefaultSalesman({ recordId: form.id, accountId: form.account_id, locked: isLocked || (voucherType === SALES_INVOICE_VCH_TYPE && Number(form.invoice_source_type || 1) === 4), onSalesman: (salesmanId) => onFormChange("salesman_id", salesmanId) })
  // عنوان الشحن (فاتورة/إرسالية مبيعات) وتسديد الفواتير (فاتورة/مرتجع مبيعات محفوظ).
  const [shippingOpen, setShippingOpen] = useState(false)
  const [billsPaymentOpen, setBillsPaymentOpen] = useState(false)
  const supportsShipping = voucherType === SALES_INVOICE_VCH_TYPE || voucherType === DELIVERY_SELL_VCH_TYPE
  const supportsBillsPayment = voucherType === SALES_INVOICE_VCH_TYPE || voucherType === RETURN_SELL_VCH_TYPE
  const shippingText = shippingSummary(form.shipping_info)
  const isFromDelivery = Number(form.invoice_source_type || 1) === 2
  const isIncomingLotVoucher = INCOMING_LOT_VCH_TYPES.includes(Number(voucherType))
  const isFromOrder = Number(form.invoice_source_type || 1) === 3
  // ارسالية برسم البيع (14) ومرتجعها (15) تتبع المندوب لا العميل؛ الفاتورة "من ارسالية برسم البيع" (4)
  // والمرتجع أسطرهما مربوطة بأسطر الارسالية (المتبقي فقط).
  const isConsignment = voucherType === DELIVERY_CONSIGNMENT_SALE_VCH_TYPE
  const isConsignmentReturn = voucherType === RETURN_DELIVERY_CONSIGNMENT_SALE_VCH_TYPE
  const isConsignmentDocument = isConsignment || isConsignmentReturn
  const isFromConsignment = voucherType === SALES_INVOICE_VCH_TYPE && Number(form.invoice_source_type || 1) === 4
  const isSalesmanVoucher = isConsignment || isConsignmentReturn
  const consignmentLinked = isFromConsignment || isConsignmentReturn
  const isMobile = useIsMobile()
  const consignmentCode = String((form as any).consignment_code || ((form.items || []) as any[]).find((row: any) => Number(row.delivery_item_id) > 0 && row.source_voucher_code)?.source_voucher_code || "")
  // إرسالية مبيعات ومشتريات: "عادية" أو "من طلبية" فقط (من طلبية = نفس إجراء الفاتورة: اختيار الطلبية والمتبقي وربط الأسطر)
  const invoiceSourceOptions = voucherType === SALES_INVOICE_VCH_TYPE
    ? INVOICE_SOURCE_TYPE_OPTIONS
    : voucherType === DELIVERY_SELL_VCH_TYPE || voucherType === DELIVERY_PAY_VCH_TYPE
      ? INVOICE_SOURCE_TYPE_OPTIONS.filter((option) => option.value === 1 || option.value === 3)
      : INVOICE_SOURCE_TYPE_OPTIONS.filter((option) => option.value !== 4)
  const statusBadge = form.has_linked_invoice
    ? "معتمد - تم إصدار فاتورة"
    : form.status === 3
      ? "ملغي منطقياً"
      : form.status === 2
        ? (form.is_printed === 1 ? "معتمد - مطبوع" : "معتمد")
        : ""

  const messagesRef = useRef<any>(null)
  // صلاحيات تسعير السند (lib/transaction-permission-definitions.ts VOUCHER_PRICING_ACTIONS): تعديل السعر/المبلغ،
  // خصم الصنف، الخصم العام (ومعه الصافي للدفع لأنه يعيد حساب الخصم)، ونسبة الضريبة — تُمنع في الشاشة عند الإدخال اليدوي.
  const canPricing = useVoucherPricingPermission(voucherType)
  const denyPricing = (action: VoucherPricingAction) => {
    messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("لا توجد لديك صلاحية {0}", voucherPricingPermissionLabel(voucherType, action)), life: 3500 }])
  }
  const pricingActionForColumn = (colName: string): VoucherPricingAction | null =>
    colName === "discount_percent" ? "item_discount" : colName === "unit_price" || colName === "total_price" ? "price" : null

  // "تمت العملية بنجاح" بعد حفظ السند (lib/transaction-success.ts)

  useTransactionSuccessMessages(messagesRef)
  // رسالة SMS للعميل (lib/sms.ts)
  const [smsOpen, setSmsOpen] = useState(false)
  const dateInputRef = useRef<HTMLInputElement | null>(null)
  const vchCodeInputRef = useRef<HTMLInputElement | null>(null)
  const [activeTab, setActiveTab] = useState("items")
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const pendingCurrencyIdRef = useRef<number | null>(null)
  const pendingCurrencyOldRateRef = useRef<number>(Number(form.rate || 1))
  const [showCurrencyRecalcConfirm, setShowCurrencyRecalcConfirm] = useState(false)
  // تأكيد إعادة نسبة الضريبة الافتراضية عند الرجوع لتصنيف "ضريبية" من معفاه/صفرية — انظر
  // handleVatClassificationChange أدناه.
  const [showVatRestoreConfirm, setShowVatRestoreConfirm] = useState(false)
  const [invoiceFromDeliveryOpen, setInvoiceFromDeliveryOpen] = useState(false)
  const [invoiceFromOrderOpen, setInvoiceFromOrderOpen] = useState(false)
  const [consignmentPickerOpen, setConsignmentPickerOpen] = useState(false)
  const [productSearchOpen, setProductSearchOpen] = useState(false)
  const [warehouseSearchOpen, setWarehouseSearchOpen] = useState(false)
  const [warehouseSearchRow, setWarehouseSearchRow] = useState<number | null>(null)
  const [unitsSearchOpen, setUnitsSearchOpen] = useState(false)
  const [unitsSearchRow, setUnitsSearchRow] = useState<number | null>(null)

  const applyCurrencyChange = async (newCurrencyId: number | null): Promise<number> => {
    onFormChange("currency_id", newCurrencyId)
    onCurrencyChange?.(newCurrencyId)
    if (!newCurrencyId || newCurrencyId === baseCurrencyId) {
      onFormChange("rate", 1)
      return 1
    }
    try {
      const query = new URLSearchParams({
        currency_id: String(newCurrencyId),
        date: form.vch_date ? form.vch_date.slice(0, 10) : "",
      })
      const response = await fetch(`/api/exchange-rates/lookup?${query.toString()}`)
      const data = response.ok ? await response.json() : null
      const rate = data?.rate ?? 1
      onFormChange("rate", rate)
      return rate
    } catch {
      onFormChange("rate", 1)
      return 1
    }
  }

  const rescaleItemPricesForRate = (newRate: number) => {
    if (!newRate || !itemsRef.current.some((row) => row.product_id)) return
    const oldRate = Number(pendingCurrencyOldRateRef.current || form.rate || 1)
    const next = itemsRef.current.map((row) => {
      if (!row.product_id) return row
      const quantity = Number(row.quantity || 0)
      // determine base price in system/base currency: prefer stored base_unit_price, otherwise derive
      const basePrice = row.base_unit_price != null
        ? Number(row.base_unit_price)
        : row.unit_price != null
        ? Number(row.unit_price) * oldRate
        : null
      if (basePrice == null) return row
      const convertedPrice = Math.round((basePrice / newRate) * 1e6) / 1e6
      const amount = roundAmount(quantity * convertedPrice)
      return { ...row, unit_price: convertedPrice, base_unit_price: basePrice, total_price: amount, line_amount: amount }
    })
    itemsRef.current = next
    onItemsChange(next)
  }

  const handleCurrencyChangeSelection = async (newCurrencyId: number | null) => {
    if (newCurrencyId === form.currency_id) return
    const hasItems = itemsRef.current.some((row) => row.product_id)
    if (!hasItems) {
      await applyCurrencyChange(newCurrencyId)
      return
    }
    // capture current rate so we can derive base prices from existing row.unit_price values
    pendingCurrencyOldRateRef.current = Number(form.rate || 1)
    pendingCurrencyIdRef.current = newCurrencyId
    setShowCurrencyRecalcConfirm(true)
  }

  const handleInvoiceSourceTypeChange = async (value: number) => {
    const currentValue = Number(form.invoice_source_type || 1)
    if (value === currentValue) return

    setInvoiceFromDeliveryOpen(false)
    setInvoiceFromOrderOpen(false)
    setConsignmentPickerOpen(false)
    if (onInvoiceSourceTypeChange) {
      await onInvoiceSourceTypeChange(value)
    } else {
      // Changing the invoice source invalidates the customer and rows inherited
      // from the previous source. Clear those values so stale links cannot be saved.
      onFormChange("invoice_source_type", value)
      onFormChange("source_voucher_id" as keyof SalesDeliveryRecord, null)
      onFormChange("source_voucher_type" as keyof SalesDeliveryRecord, null)
      onFormChange("linked_order_id", null)
      onFormChange("account_id", null)
      onFormChange("customer_name", "")
      onFormChange("discount_type", "percentage")
      onFormChange("discount_value", 0)
      const resetItems = [{ ...emptyItemRow }]
      itemsRef.current = resetItems
      onItemsChange(resetItems)
    }

    if (value === 2 && dialogOpen) {
      setTimeout(() => setInvoiceFromDeliveryOpen(true), 0)
      return
    }
    if (value === 3 && dialogOpen) {
      setTimeout(() => setInvoiceFromOrderOpen(true), 0)
      return
    }
    if (value === 4 && dialogOpen) {
      setTimeout(() => setConsignmentPickerOpen(true), 0)
    }
  }

  // مرتجع ارسالية برسم البيع جديد: يبدأ دائماً باختيار الارسالية (لا إدخال حر — كما في شامل)
  const consignmentAutoOpenedRef = useRef("")
  useEffect(() => {
    if (!dialogOpen || !isConsignmentReturn || form.id > 0 || isLocked) return
    if ((form.items || []).some((row) => Number(row.delivery_item_id) > 0)) return
    const key = `${form.vch_code}|${form.vch_book_id}`
    if (consignmentAutoOpenedRef.current === key) return
    const timer = window.setTimeout(() => { consignmentAutoOpenedRef.current = key; setConsignmentPickerOpen(true) }, 150)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, isConsignmentReturn, form.id, form.vch_code, form.vch_book_id])

  // تعبئة الفاتورة/المرتجع من ارسالية برسم البيع المختارة: أسطر بالمتبقي مربوطة بأسطر الارسالية
  // (delivery_item_id)، والمندوب من الارسالية. الكمية قابلة للتخفيض (فاتورة جزئية) لا للزيادة.
  const applyConsignment = async (header: ConsignmentHeader, lines: ConsignmentPickerLine[]) => {
    setConsignmentPickerOpen(false)
    const invoiceRate = Number(form.rate || 1)
    const sourceRate = Number(header.rate || 1)
    const rows = await Promise.all(lines.map(async (line) => {
      const account = showAccountsTab ? await resolveItemAccountDefault({ selling_account_id: line.selling_account_id }) : null
      const unitPrice = sourceRate && invoiceRate ? Math.round((line.price * sourceRate / invoiceRate) * 1e6) / 1e6 : line.price
      const base: any = {
        ...emptyItemRow,
        product_id: line.product_id,
        product_code: line.product_code,
        product_name: line.product_name,
        barcode: line.barcode || "",
        unit: line.unit_name,
        unit_name: line.unit_name,
        unit_id: line.unit_id,
        warehouse_id: line.store_id,
        warehouse_name: line.warehouse_name || "",
        quantity: line.remaining,
        bonus_quantity: 0,
        unit_price: unitPrice,
        discount_percent: Number(line.discount || 0),
        batch_number: line.batch_no || "",
        expiry_date: line.expiry_date ? toGridDateString(line.expiry_date) : "",
        has_expiry: Boolean(line.has_expiry),
        has_serial: Boolean(line.has_serial),
        serials: [],
        delivery_item_id: line.id,
        source_voucher_id: header.id,
        source_voucher_type: DELIVERY_CONSIGNMENT_SALE_VCH_TYPE,
        consignment_remaining: line.remaining,
        ...(account ? { account_id: account.id, account_code: account.code, account_name: account.name } : {}),
      }
      const row = { ...base, ...recalcLineAmounts(base) }
      row.serials_text = serialsSummary(row)
      return row
    }))
    onFormChange("salesman_id", header.salesman_id ?? null)
    onFormChange("source_voucher_id" as keyof SalesDeliveryRecord, header.id)
    onFormChange("source_voucher_type" as keyof SalesDeliveryRecord, DELIVERY_CONSIGNMENT_SALE_VCH_TYPE)
    onFormChange("consignment_code" as keyof SalesDeliveryRecord, header.vch_code)
    itemsRef.current = rows
    onItemsChange(rows)
    rows.forEach((_, index) => void applyLineCostCenters(index))
    requestAnimationFrame(refreshItemsGrid)
  }
  // نافذة اختيار الدفعة/تاريخ الصلاحية — إرسالية المبيعات تستهلك من مخزون قائم دوماً (بخلاف سند
  // ادخال بضاعة)، فتُفتَح دائماً لصنف متتبَّع عند إدخال كمية موجبة، بنفس منطق سند اخراج بضاعة
  // تماماً في unified-stock-voucher.tsx.
  const [expiryLotPickerOpen, setExpiryLotPickerOpen] = useState(false)
  const [expiryLotPickerRow, setExpiryLotPickerRow] = useState<number | null>(null)
  const [expiryLotPickerQuantity, setExpiryLotPickerQuantity] = useState(0)
  const [expiryLotPickerReservedByLot, setExpiryLotPickerReservedByLot] = useState<Record<string, number>>({})
  const expiryLotPickerQuantityFieldRef = useRef<"quantity" | "bonus_quantity">("quantity")
  // نافذة "بيانات القياس" (الطول/العرض/الارتفاع/العدد) — تفتح بدل الكتابة المباشرة في خلية "الكمية"
  // لأي صنف نوع قياسه غير عادي (measurment_id != 1)، انظر handleBeginningEdit أدناه.
  const [measurementDialogOpen, setMeasurementDialogOpen] = useState(false)
  const [measurementDialogRow, setMeasurementDialogRow] = useState<number | null>(null)
  const [postDialogOpen, setPostDialogOpen] = useState(false)
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false)
  const pendingActionRef = useRef<(() => void) | null>(null)
  const [customerInfo, setCustomerInfo] = useState<{ credit_limit: string; address: string } | null>(null)
  const [stockByProductId, setStockByProductId] = useState<Record<number, number>>({})

  // تبويب "تفاصيل حسابات الاصناف" — نفس نمط ensureAccountsLoaded/ensureDefaultItemAccountsLoaded/
  // resolveAccountDefaults في unified-stock-voucher.tsx (سند الاستعمال)، لكن بحساب واحد لكل سطر
  // بدل حسابَي مشتريات/مصروف معاً.
  const itemAccountConfig = ITEM_ACCOUNT_CONFIG[voucherType]
  const showAccountsTab = Boolean(itemAccountConfig)
  const [accountsList, setAccountsList] = useState<AccountItem[]>([])
  const accountsListRef = useRef<AccountItem[]>([])
  const accountsFetchRef = useRef<Promise<AccountItem[]> | null>(null)
  const defaultAccountIdRef = useRef<number | null | undefined>(undefined)
  const defaultAccountFetchRef = useRef<Promise<number | null> | null>(null)
  const [itemAccountsSearchOpen, setItemAccountsSearchOpen] = useState(false)
  const [itemAccountsSearchRow, setItemAccountsSearchRow] = useState<number | null>(null)
  const [itemCostCenterOpen, setItemCostCenterOpen] = useState(false)
  const [itemCostCenterAccount, setItemCostCenterAccount] = useState<AccountItem | null>(null)
  const [itemCostCenterRow, setItemCostCenterRow] = useState<number | null>(null)
  // شبكة الحسابات FlexGrid منفصل فعلياً عن شبكة الأصناف الرئيسية (itemsGridRef) — تحتاج مرجع
  // تركيز خاصاً بها، نفس accountsGridRef/lastAccountsFocusedCellRef في unified-stock-voucher.tsx.
  const accountsGridRef = useRef<any>(null)
  const pendingAccountsFocusRef = useRef<{ row: number; col: string } | null>(null)
  const lastAccountsFocusedCellRef = useRef<{ row: number; col: string } | null>(null)

  useEffect(() => {
    if (errorMessages.length > 0) {
      messagesRef.current?.show?.(errorMessages.map((detail) => ({ severity: "error", summary: "", detail, life: 4000 })))
    }
  }, [errorMessages])

  useEffect(() => {
    if (typeof window === "undefined" || !dialogOpen) return
    const t = setTimeout(() => {
      if (document.activeElement === vchCodeInputRef.current) return
      dateInputRef.current?.focus()
    }, 120)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, form.vch_code])

  // When dialog opens, ensure the grid and its collection view are refreshed so
  // that a newly-created (empty) form's single empty item appears immediately.
  useEffect(() => {
    if (!dialogOpen) return
    try {
      safeFinishEditing(itemsGridRef.current)
    } catch (e) {
      /* ignore */
    }
    try {
      if (itemsCollectionViewRef.current) itemsCollectionViewRef.current.refresh()
    } catch (e) {
      /* ignore */
    }
    try {
      const g = resolveFlexControl(itemsGridRef.current)
      if (g && typeof g.invalidate === "function") g.invalidate()
    } catch (e) {
      /* ignore */
    }
  }, [dialogOpen])

  const saveInFlightRef = useRef(false)

  const guardedAction = (action: () => void) => {
    if (isSaving || isLoading || saveInFlightRef.current || showUnsavedConfirm) return
    if ([2, 3].includes(Number(form.status))) { action(); return }
    commitGridItemsBeforeSave()
    const dirty = hasUnsavedChanges(itemsRef.current)
    if (dirty) {
      pendingActionRef.current = action
      setShowUnsavedConfirm(true)
    } else action()
  }
  // تبديل الشاشة من القائمة/إغلاق التبويب/رجوع المتصفح/تحديث الصفحة مع تغييرات غير محفوظة ⇐ نفس نافذة
  // التحقق من التغييرات (حفظ/عدم حفظ/إلغاء) — كما في كاشير نقطة البيع (lib/navigation-guard.ts)
  useNavigationGuard(
    () => dialogOpen && ![2, 3].includes(Number(form.status)) && hasUnsavedChanges(itemsRef.current),
    (continueNavigation) => guardedAction(continueNavigation),
  )

  // بحث السندات (زر بجانب رقم السند): اختيار سند يمرّ بنافذة التحقق من التغييرات ثم يعرضه
  const [voucherSearchOpen, setVoucherSearchOpen] = useState(false)
  const openSearchedVoucher = (voucherId: number) => guardedAction(() => onOpenVoucherById?.(voucherId))


  const saveAndContinue = async (action: PostVoucherAction) => {
    if (saveInFlightRef.current || isSaving || isLoading) return
    saveInFlightRef.current = true
    try {
      commitGridItemsBeforeSave()
      const saved = await onSave(action, Boolean(pendingActionRef.current))
      // Surface validation/server errors on the form, outside the action picker.
      setPostDialogOpen(false)
      if (!saved) { pendingActionRef.current = null; return }
      const continuation = pendingActionRef.current
      pendingActionRef.current = null
      continuation?.()
    } finally { saveInFlightRef.current = false }
  }

  // بيانات العميل الإضافية (حد الائتمان/العنوان) — تُجلَب من جدول customers عبر account_id (انظر
  // فلتر account_id الإضافي في app/api/customers/route.ts)، منفصلة عن AutoCompleteAccount (بحث
  // account_tbl الخام بلا هذه الحقول). تُصفَّر عند غياب عميل مختار.
  useEffect(() => {
    if (!form.account_id) {
      setCustomerInfo(null)
      return
    }
    let cancelled = false
    fetch(`/api/customers?account_id=${form.account_id}`)
      .then((res) => (res.ok ? res.json() : []))
      .then((rows) => {
        if (cancelled) return
        const customer = Array.isArray(rows) ? rows[0] : null
        setCustomerInfo(customer ? { credit_limit: customer.credit_limit || "", address: customer.address || "" } : null)
      })
      .catch(() => {
        if (!cancelled) setCustomerInfo(null)
      })
    return () => {
      cancelled = true
    }
  }, [form.account_id])

  const codeEditedRef = useRef(false)
  const handleCodeBlur = async () => {
    if (!codeEditedRef.current) return
    codeEditedRef.current = false
    const raw = form.vch_code.trim()
    if (!raw) return
    try {
      const query = new URLSearchParams({ vch_type: String(voucherType), raw })
      if (form.vch_book_id) query.set("vch_book_id", String(form.vch_book_id))
      if ((form as any).branch_id) query.set("branch_id", String((form as any).branch_id))
      const response = await fetch(`/api/sales-vouchers/resolve-code?${query.toString()}`)
      const data = await response.json()
      if (!response.ok) {
        messagesRef.current?.show?.([{ severity: "error", summary: "", detail: data.error || tr("تعذر تحديد رقم السند"), life: 3000 }])
        return
      }
      if (data.code && data.code !== form.vch_code) {
        onFormChange("vch_code", data.code)
      }
      if (data.exists && data.id) {
        if (data.id === form.id) return
        guardedAction(() => onCodeResolved?.(data.id))
      } else if (!data.exists && data.code) {
        guardedAction(() => onCodeNotFound?.(data.code))
      }
    } catch (error) {
      console.error("Failed to resolve voucher code", error)
    }
  }

  const isMountedRef = useRef(true)
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const items = form.items || []
  const hasDeliverySourceItems = items.some((item) => Number(item.delivery_item_id || 0) > 0)
  // فاتورة من إرسالية فيها أسطر مربوطة: العميل والفرع مثبّتان على الإرسالية (تغييرهما كان يُفشل الحفظ/الترحيل
  // بـ"الإرسالية المصدرية لا تطابق ...") — لتغييرهما تُحذف أسطر الإرسالية أولاً
  const deliveryPartyLocked = isFromDelivery && hasDeliverySourceItems && !isFromConsignment
  const hasOrderSourceItems = !hasDeliverySourceItems && items.some((item) => Number(item.order_item_id || 0) > 0)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const amountEditSnapshotRef = useRef<{ grid: any; row: number; value: any } | null>(null)
  const amountVatAdjustmentRef = useRef(new Map<number, AppliedItemAmountAction>())
  // مستوى الضريبة المطبَّق بـ+/- على مبلغ كل سطر: -1 (أُزيلت) .. +1 (أُضيفت). + مسموح حتى +1 فقط (مرة واحدة، أو
  // مرتين إن سبقها -)، و- حتى -1. يُصفَّر عند كتابة مبلغ يدوياً.
  const amountVatLevelRef = useRef(new Map<number, number>())
  useEffect(() => {
    amountVatAdjustmentRef.current.clear()
    amountVatLevelRef.current.clear()
  }, [form.id, form.vch_code, gridResetToken])
  // نفس نمط formRef في unified-stock-voucher.tsx — يقرأه معالِج Alt+C (نسخ سند للحافظة العابرة
  // لنوع السند، انظر lib/voucher-clipboard.ts) دون حاجة لإدراج كل حقل رأس يقرأه بمصفوفة تبعيات
  // useEffect أدناه (المُقتصرة على id/status اللازمين لِـF3/F4 فقط).
  const formRef = useRef(form)
  formRef.current = form
  const warehousesRef = useRef(warehouses)
  warehousesRef.current = warehouses
  const defaultItemWarehouseIdRef = useRef(defaultItemWarehouseId)
  defaultItemWarehouseIdRef.current = defaultItemWarehouseId

  // ───── البيع المتجول (2026-11-18): المستخدم المرتبط بمندوب سيارة ⇐ سند جديد بمندوبه ومستودع سيارته، والفاتورة/المرتجع
  // النقدي لمندوب أو مستودع سيارة ⇐ حساب الصندوق مقفل على صندوق السيارة (الخادم يفرضه أيضاً — lib/van-car.ts)
  const vanCashTypes = voucherType === SALES_INVOICE_VCH_TYPE || voucherType === RETURN_SELL_VCH_TYPE
  const vanDefaultTypes = vanCashTypes || voucherType === DELIVERY_SELL_VCH_TYPE || voucherType === DELIVERY_CONSIGNMENT_SALE_VCH_TYPE
  const myVan = useMyVan(dialogOpen && vanDefaultTypes)
  const vanCar = useVanCar(form.salesman_id, items.map((row: any) => row.warehouse_id ?? row.store_id), dialogOpen && vanCashTypes && !form.account_id)
  const vanWarehouseIdRef = useRef<number | null>(null)
  vanWarehouseIdRef.current = !form.id && myVan?.car?.warehouse_id ? myVan.car.warehouse_id : null
  const vanWarehouseNameRef = useRef("")
  vanWarehouseNameRef.current = myVan?.car?.warehouse_name || ""
  const vanDefaultAppliedRef = useRef("")
  useEffect(() => {
    if (!dialogOpen || form.id || isLocked || !myVan) return
    const key = `${gridResetToken}`
    if (vanDefaultAppliedRef.current === key) return
    vanDefaultAppliedRef.current = key
    if (!form.salesman_id) (onDerivedFormChange ?? onFormChange)("salesman_id", myVan.salesman_id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, myVan, gridResetToken, isLocked])
  // «تحميل/تفريغ السيارة» من شاشة البيع المتجول يفتح الإرسالية بمندوب السيارة (lib/new-tab-handoff — مرة واحدة)
  useEffect(() => {
    if (!dialogOpen || form.id || isLocked || voucherType !== DELIVERY_CONSIGNMENT_SALE_VCH_TYPE) return
    let prefill = 0
    try { prefill = Number(sessionStorage.getItem("van_prefill_salesman")) || 0; sessionStorage.removeItem("van_prefill_salesman") } catch { prefill = 0 }
    if (prefill) (onDerivedFormChange ?? onFormChange)("salesman_id", prefill)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, gridResetToken, isLocked, voucherType])

  // ───── فاتورة مندوب سيارة (2026-11-18): نوع الفاتورة «من ارسالية برسم البيع» فقط (القائمة معطّلة)، ومندوبها مندوب
  // الإرسالية، و«عنوان الشحن» يُعبّأ بالسيارة وسائقها. الخادم يرفض فاتورة مندوب سيارة من نوع آخر (lib/van-car.ts)
  const salesCar = useVanCar(form.salesman_id ?? myVan?.salesman_id, [], dialogOpen && voucherType === SALES_INVOICE_VCH_TYPE, false)
  const vanSourceAppliedRef = useRef("")
  useEffect(() => {
    if (!salesCar || isLocked || form.id || Number(form.invoice_source_type || 1) === 4) return
    const key = `${gridResetToken}:${salesCar.id}`
    if (vanSourceAppliedRef.current === key) return
    vanSourceAppliedRef.current = key
    // تغيير نوع الفاتورة يبني نموذجاً جديداً (يمسح المندوب) — يُعاد مندوب السيارة بعده
    const salesmanId = salesCar.salesman_id
    void handleInvoiceSourceTypeChange(4).then(() => { if (salesmanId) onFormChange("salesman_id", salesmanId) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salesCar, isLocked, form.id, form.invoice_source_type, gridResetToken])
  useEffect(() => {
    if (!salesCar || isLocked || !supportsShipping) return
    const info = form.shipping_info || {}
    if (Number(info.car_id) === salesCar.id && (!salesCar.driver_id || Number(info.driver_id) === salesCar.driver_id)) return
    ;(onDerivedFormChange ?? onFormChange)("shipping_info", { ...info, car_id: salesCar.id, driver_id: salesCar.driver_id ?? info.driver_id ?? null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salesCar, isLocked, form.shipping_info])
  useEffect(() => {
    if (!vanCar || isLocked || Number(form.cash_account_id) === vanCar.cash_account_id) return
    const set = onDerivedFormChange ?? onFormChange
    set("cash_account_id", vanCar.cash_account_id)
    set("cash_account_code", vanCar.cash_account_code)
    set("cash_account_name", vanCar.cash_account_name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vanCar, isLocked, form.cash_account_id])

  // تاريخ الانتهاء: يظهر فقط إن كان مفعّلاً بإعدادات السند وكان يوجد فعلياً صنف واحد على الأقل متتبَّع
  // (تاريخ صلاحية أو رقم تشغيلي) بالسند — لا فائدة من عمود يبقى فارغاً دوماً لسند لا يحوي أي صنف متتبَّع.
  const showExpiryColumn =
    (Util.getVoucherSettingScreenData(voucherType, "expiry_date") || isIncomingLotVoucher) && items.some((i) => i.has_expiry || i.has_batch)
  const showBatchColumn = Util.getVoucherSettingScreenData(voucherType, "batch") || (isIncomingLotVoucher && items.some((i) => i.has_batch))
  // عمودا الأرقام التسلسلية مخفيّان حتى يُضاف صنف بتتبّع تسلسلي (has_serial) — بنفس أسلوب عمود الصلاحية أعلاه
  const showSerialColumns = items.some((i) => i.has_serial || (i.serials?.length ?? 0) > 0)

  // كل حقول fieldOrder محطة توقف دائمة الآن (الأبعاد/العدد لم تعد أعمدة شبكة، تُدخَل عبر
  // MeasurementInputDialog بدلاً من ذلك) — ابحث عن الحقل التالي الظاهر فعلياً في الشبكة.
  const findNextRelevantFieldIndex = (grid: any, startIndex: number): number => {
    for (let i = startIndex; i < fieldOrder.length; i++) {
      const fieldName = fieldOrder[i]
      const column = grid?.columns?.find((c: any) => c.binding === fieldName)
      if (column && column.visible !== false) {
        return i
      }
    }
    return -1
  }

  // A copied voucher gets a new grid. Give it its own view as well so the
  // source grid's deferred disposal cannot interfere with the copy's edits.
  const itemsCollectionView = useMemo(() => {
    const v = new wjcCore.CollectionView<any>([])
    try {
      // Avoid automatic refresh-on-edit which can trigger synchronous grid bindings
      // and cause timing issues with the grid's internal editor lifecycle.
      v.refreshOnEdit = false
    } catch (e) {
      /* ignore if property not available */
    }
    return v
  }, [gridResetToken, form.id, form.status])
  const itemsCollectionViewRef = useRef(itemsCollectionView)
  itemsCollectionViewRef.current = itemsCollectionView
  const accountsCollectionView = useMemo(() => {
    const v = new wjcCore.CollectionView<any>([])
    try {
      v.refreshOnEdit = false
    } catch (e) {
      /* ignore if property not available */
    }
    return v
  }, [gridResetToken, form.id, form.status])
  const accountsCollectionViewRef = useRef(accountsCollectionView)
  accountsCollectionViewRef.current = accountsCollectionView
  const itemsGridRef = useRef<any>(null)
  const pendingFocusRef = useRef<{ row: number; col: string } | null>(null)
  const pendingFocusRow = useRef<number | null>(null)
  const skipAutoLookupRef = useRef(false)
  const doHotKeys = useRef(true)
  const lastFocusedCellRef = useRef<{ row: number; col: string } | null>(null)
  const popupHasCalled = () => {
    doHotKeys.current = false
  }
  const popupHasClosed = () => {
    doHotKeys.current = true
  }
  const restoreGridFocus = (target: { row: number; col: string } | null) => {
    if (!target) return
    waitForGridReady(
      () => itemsGridRef.current,
      (grid) => {
        selectCell(grid, target.row, target.col)
        grid.focus()
      },
      20,
      target.row + 1,
    )
  }

  const restoreAccountsGridFocus = (target: { row: number; col: string } | null) => {
    if (!target) return
    waitForGridReady(
      () => accountsGridRef.current,
      (grid) => {
        selectCell(grid, target.row, target.col)
        grid.focus()
      },
      20,
      target.row + 1,
    )
  }

  const handleRequestSaveRef = useRef<() => void>(() => {})
  // أحدث نسخة من مسار إغلاق النافذة (مع التحقق من التغييرات) لمعالج المفاتيح العام
  const requestCloseRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (typeof window === "undefined" || !dialogOpen) return
    const onGlobalKeyDown = (event: KeyboardEvent) => { if (!workspaceTabActive.current) return;
      if (!doHotKeys.current || showDeleteConfirm || postDialogOpen || showUnsavedConfirm || isSaving) return
      // Intercept Escape to close inner popups first, and prevent closing parent dialog while saving or popups open
      if (event.key === "Escape") {
        // Close popups in priority order
        if (productSearchOpen) {
          event.preventDefault()
          setProductSearchOpen(false)
          popupHasClosed()
          return
        }
        if (warehouseSearchOpen) {
          event.preventDefault()
          setWarehouseSearchOpen(false)
          popupHasClosed()
          return
        }
        if (unitsSearchOpen) {
          event.preventDefault()
          setUnitsSearchOpen(false)
          popupHasClosed()
          return
        }
        if (expiryLotPickerOpen) {
          event.preventDefault()
          setExpiryLotPickerOpen(false)
          return
        }
        if (measurementDialogOpen) {
          event.preventDefault()
          setMeasurementDialogOpen(false)
          return
        }
        if (invoiceFromDeliveryOpen) {
          event.preventDefault()
          setInvoiceFromDeliveryOpen(false)
          return
        }
        if (invoiceFromOrderOpen) {
          event.preventDefault()
          setInvoiceFromOrderOpen(false)
          return
        }
        if (itemAccountsSearchOpen) {
          event.preventDefault()
          setItemAccountsSearchOpen(false)
          return
        }
        if (itemCostCenterOpen) {
          event.preventDefault()
          setItemCostCenterOpen(false)
          return
        }
        // If none of the inner popups are open, allow Dialog to handle closing (it will run guardedAction)
        // وضع الصفحة الكاملة (DialogContent inline) بلا طبقة Radix فلا يصله ESC ⇐ نُغلق من هنا بنفس مسار
        // الإغلاق (التحقق من التغييرات غير المحفوظة). نافذة داخلية مفتوحة تُغلق نفسها فقط.
        if (openFullscreen && !event.defaultPrevented) {
          const nestedOpen = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], .p-dialog'))
            .some((element) => element.getClientRects().length > 0)
          if (nestedOpen || keepDialogOpenOnEscape(event)) return
          event.preventDefault()
          requestCloseRef.current()
          return
        }
      }
      // F3 حفظ / F9 حذف / F4 نسخ / F5 جديد / Ctrl+P طباعة: يتولاها UniversalToolbar (lib/hotkeys.ts)

      // Alt+C/Alt+V: نسخ/لصق سند عابر لنوع السند (ارسالية مبيعات ↔ سند مخزون بـunified-stock-
      // voucher.tsx) عبر حافظة مشتركة بـlocalStorage — نفس الآلية والتعليق التفصيلي هناك.
      if (event.altKey && (event.key === "c" || event.key === "C")) {
        event.preventDefault()
        const currentForm = formRef.current
        if (!(currentForm.id > 0)) {
          messagesRef.current?.show?.([{ severity: "warn", summary: "", detail: tr("يجب حفظ السند أولاً قبل نسخه"), life: 2500 }])
          return
        }
        const payload: VoucherClipboardPayload = {
          sourceKind: "sales_delivery",
          sourceVchType: currentForm.vch_type,
          sourceVchCode: currentForm.vch_code,
          copiedAt: new Date().toISOString(),
          header: {
            currency_id: currentForm.currency_id,
            rate: currentForm.rate,
            account_id: currentForm.account_id,
            customer_name: currentForm.customer_name,
            to_store_id: currentForm.to_store_id,
            note: currentForm.note,
          },
          items: itemsRef.current
            .filter((r) => r.product_id)
            .map((r) => ({
              product_id: r.product_id,
              product_code: r.product_code,
              product_name: r.product_name,
              barcode: r.barcode,
              warehouse_id: r.warehouse_id,
              warehouse_name: r.warehouse_name,
              unit: r.unit,
              quantity: r.quantity,
              unit_price: r.unit_price,
              total_price: r.total_price,
              batch_number: r.batch_number,
              expiry_date: r.expiry_date,
              note: r.note,
              measurment_id: r.measurment_id ?? null,
              product_length: r.product_length ?? null,
              product_width: r.product_width ?? null,
              product_density: r.product_density ?? null,
              length: r.length,
              width: r.width,
              height: r.height,
              count: r.count,
              has_expiry: r.has_expiry,
              has_batch: r.has_batch,
              units: r.units,
            })),
        }
        writeVoucherClipboard(payload)
        messagesRef.current?.show?.([
          { severity: "success", summary: "", detail: tr("تم نسخ السند {0} ({1} صنف)", currentForm.vch_code, payload.items.length), life: 2500 },
        ])
        return
      }

      if (event.altKey && (event.key === "v" || event.key === "V")) {
        event.preventDefault()
        if (isLocked) return
        const clipboard = readVoucherClipboard()
        if (!clipboard || clipboard.items.length === 0) {
          messagesRef.current?.show?.([{ severity: "warn", summary: "", detail: tr("لا يوجد سند منسوخ للصقه"), life: 2500 }])
          return
        }
        onFormChange("currency_id", clipboard.header.currency_id)
        onFormChange("rate", clipboard.header.rate)
        onFormChange("account_id", clipboard.header.account_id)
        onFormChange("customer_name", clipboard.header.customer_name)
        onFormChange("to_store_id", clipboard.header.to_store_id)
        onFormChange("note", clipboard.header.note)

        const pastedRows: SalesVoucherItemRow[] = clipboard.items.map((it) => ({
          ...emptyItemRow,
          product_id: it.product_id,
          product_code: it.product_code,
          product_name: it.product_name,
          barcode: it.barcode,
          warehouse_id: it.warehouse_id,
          warehouse_name: it.warehouse_name,
          unit: it.unit,
          quantity: it.quantity,
          unit_price: it.unit_price,
          total_price: it.total_price,
          batch_number: it.batch_number,
          expiry_date: it.expiry_date,
          note: it.note,
          measurment_id: it.measurment_id ?? 1,
          product_length: it.product_length,
          product_width: it.product_width,
          product_density: it.product_density,
          length: it.length,
          width: it.width,
          height: it.height,
          count: it.count,
          has_expiry: it.has_expiry,
          has_batch: it.has_batch,
          units: it.units,
        }))
        const existing = itemsRef.current.filter((r) => r.product_id)
        const nextItems = [...existing, ...pastedRows]
        itemsRef.current = nextItems
        onItemsChange(nextItems)
        messagesRef.current?.show?.([
          { severity: "success", summary: "", detail: tr("تم لصق {0} صنف من السند {1}", pastedRows.length, clipboard.sourceVchCode), life: 2500 },
        ])
        return
      }
    }
    window.addEventListener("keydown", onGlobalKeyDown)
    return () => window.removeEventListener("keydown", onGlobalKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, form.status, showDeleteConfirm, postDialogOpen, showUnsavedConfirm])

  // الضريبة على مستوى الصنف (الإعدادات العامة): نسبة كل سطر من الصنف — نفس معادلة الخادم (lib/item-vat.ts)
  const itemVat = useItemVatRates(items.map((row) => row.product_id))
  const itemVatRef = useRef(itemVat)
  itemVatRef.current = itemVat

  useEffect(() => {
    if (!dialogOpen) return

    try {
      const gridBeforeSync = resolveFlexControl(itemsGridRef.current)
      const prevSelection = readGridSelection(gridBeforeSync)

      // السعر شامل (الضريبة) — حقل عرض فقط يُحتسَب هنا من unit_price (المُخزَّن دوماً غير شامل
      // الضريبة) ونسبة ضريبة السند كاملاً (form.vat_percent، ضريبة على مستوى السند وليس السطر)،
      // وليس حقلاً محفوظاً بذاته.
      const vatPercent = Number(form.vat_percent || 0)
      const normalizedItems = items.map((row, i) => {
        const unitName = String(row.unit_name || row.unit || "").trim()
        const amount = row.total_price ?? row.line_amount ?? (Number(row.quantity || 0) * Number(row.unit_price || 0))
        return {
          ...row,
          ser: i + 1,
          unit: unitName,
          unit_name: unitName,
          total_price: amount,
          line_amount: amount,
          unit_price_incl_tax: (() => {
            const lineRate = itemVatRef.current.enabled ? (itemVatRef.current.rateOf(row.product_id) ?? 0) : vatPercent
            return lineRate > 0 ? roundAmount(Number(row.unit_price || 0) * (1 + lineRate / 100)) : Number(row.unit_price || 0)
          })(),
        }
      })
      // Ensure any in-progress cell edits are finished before we replace the collection
      try {
        safeFinishEditing(itemsGridRef.current)
      } catch (e) {
        // ignore
      }
      const syncCollectionView = (view: any, grid: any) => {
        if (!view || !Array.isArray(normalizedItems)) return
        // Attach the current grid first. During reopen, the old grid may still be
        // subscribed to the CollectionView and can fail when its editor is torn down.
        if (grid) {
          try {
            grid.itemsSource = view
          } catch {}
        }
        view.sourceCollection = normalizedItems
        try {
          view.refresh()
        } catch {}
        if (grid) {
          if (typeof grid.invalidate === "function") {
            try {
              grid.invalidate()
            } catch {}
          }
          if (typeof grid.refresh === "function") {
            try {
              grid.refresh()
            } catch {}
          }
        }
      }

      if (itemsCollectionViewRef.current && Array.isArray(normalizedItems)) {
        try {
          syncCollectionView(itemsCollectionViewRef.current, resolveFlexControl(itemsGridRef.current))
        } catch (err) {
          // If the primary update fails, fall back to a direct sourceCollection assignment.
          // eslint-disable-next-line no-console
          console.warn("CollectionView update failed, retrying shortly:", err)
          setTimeout(() => {
            try {
              syncCollectionView(itemsCollectionViewRef.current, resolveFlexControl(itemsGridRef.current))
            } catch (err2) {
              // eslint-disable-next-line no-console
              console.error("Deferred CollectionView update failed:", err2)
            }
          }, 80)
        }
      }

      if (accountsCollectionViewRef.current && Array.isArray(normalizedItems)) {
        try {
          syncCollectionView(accountsCollectionViewRef.current, resolveFlexControl(accountsGridRef.current))
        } catch (err) {
          // The account-detail tab uses its own CollectionView so it stays in sync even when hidden.
          // eslint-disable-next-line no-console
          console.warn("Accounts CollectionView update failed:", err)
        }
      }
      const pending = pendingFocusRef.current
      if (pending) {
        pendingFocusRef.current = null
        // نفس السبب والتعليق التفصيلي في unified-stock-voucher.tsx: إعادة تعيين sourceCollection أعلاه
        // تُصفِّر currentPosition الداخلي لِـWijmo فوراً، فيتسابق ذلك مع استرجاع الصف عبر
        // waitForGridReady (المبنية على setTimeout) وحدها — يُطبَّق الاسترجاع أولاً بنفس التِّك مباشرة
        // إن كانت الشبكة جاهزة فعلاً (كفرع prevSelection أدناه المُثبَت أصلاً)، ولا يُلجَأ لِـ
        // waitForGridReady إلا إن لم تكن الشبكة جاهزة بعد.
        const gridNow = resolveFlexControl(itemsGridRef.current)
        if (gridNow && gridNow.rows && gridNow.rows.length > pending.row) {
          selectCell(gridNow, pending.row, pending.col)
          gridNow.focus()
        } else {
          waitForGridReady(
            () => itemsGridRef.current,
            (grid) => {
              selectCell(grid, pending.row, pending.col)
              grid.focus()
            },
            20,
            pending.row + 1,
          )
        }
      } else if (prevSelection) {
        const grid = resolveFlexControl(itemsGridRef.current)
        if (grid && grid.rows && grid.rows.length > prevSelection.row) {
          try {
            const colIndex = prevSelection.col
            const colBinding = grid.columns && grid.columns[colIndex] ? grid.columns[colIndex].binding : null
            if (colBinding) {
              try {
                grid.select(prevSelection.row, colBinding)
              } catch {
                // ignore
              }
            } else {
              try {
                grid.select(prevSelection.row, colIndex)
              } catch {
                // ignore
              }
            }
          } catch {
            // Safe to ignore initialization race here.
          }
        }
      }

      const pendingAccounts = pendingAccountsFocusRef.current
      if (pendingAccounts) {
        pendingAccountsFocusRef.current = null
        waitForGridReady(
          () => accountsGridRef.current,
          (grid) => {
            selectCell(grid, pendingAccounts.row, pendingAccounts.col)
            grid.focus()
          },
          20,
          pendingAccounts.row + 1,
        )
      }
    } catch (err) {
      console.error("Error synchronizing items grid:", err)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, form.vat_percent, dialogOpen, itemsCollectionView, accountsCollectionView, itemVat.version, itemVat.enabled])

  // تفاصيل كميات الصنف: يجلب current_stock الفعلي (product_stock) لأصناف السند دفعة واحدة لكل 500 صنف عبر
  // /api/inventory/products?ids=... (كان طلباً لكل صنف — مئات الطلبات لسند كبير) — يُعاد الجلب فقط عند تغيّر
  // مجموعة الأصناف المختارة فعلياً (لا كل تعديل كمية) لتفادي طلبات متكررة أثناء الكتابة.
  const uniqueProductIds = useMemo(
    () => Array.from(new Set(items.filter((r) => r.product_id).map((r) => Number(r.product_id)))),
    [items],
  )
  useEffect(() => {
    if (uniqueProductIds.length === 0) {
      setStockByProductId({})
      return
    }
    let cancelled = false
    const chunks: number[][] = []
    for (let index = 0; index < uniqueProductIds.length; index += 500) chunks.push(uniqueProductIds.slice(index, index + 500))
    Promise.all(
      chunks.map((ids) =>
        fetch(`/api/inventory/products?lite=1&activeOnly=false&ids=${ids.join(",")}`)
          .then((res) => (res.ok ? res.json() : []))
          .then((data) => (Array.isArray(data) ? data : Array.isArray(data?.products) ? data.products : []))
          .catch(() => []),
      ),
    ).then((results) => {
      if (cancelled) return
      const map: Record<number, number> = {}
      uniqueProductIds.forEach((id) => { map[id] = 0 })
      results.flat().forEach((product: any) => {
        if (product?.id) map[Number(product.id)] = Number(product.current_stock ?? 0)
      })
      setStockByProductId(map)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uniqueProductIds.join(",")])

  const refreshItemsGrid = () => {
    try {
      const view = itemsCollectionViewRef.current
      if (view && typeof view.refresh === "function") view.refresh()
    } catch (e) {
      /* ignore */
    }
    try {
      const grid = resolveFlexControl(itemsGridRef.current)
      if (grid && typeof grid.invalidate === "function") grid.invalidate()
      if (grid && typeof grid.refresh === "function") grid.refresh()
    } catch (e) {
      /* ignore */
    }
  }

  // "السعر عند الادخال يشمل الضريبة" (إعدادات المستخدم): كل سعر يدخل السطر — يدوياً، أو من بطاقة الصنف عند
  // اختياره (رقم/باركود/بحث الأصناف)، أو عند تغيير الوحدة — يُعامَل كسعر شامل ويُحوَّل لغير شامل
  // (السعر ÷ (1+نسبة الضريبة/100))؛ unit_price يبقى دوماً غير شامل داخلياً. مثال: 4.5 بضريبة 16% ⇐ 3.88.
  // lineRate: نسبة ضريبة الصنف عند تفعيل "الضريبة على مستوى الصنف" (null/undefined ⇐ نسبة السند)
  const entryPriceToNet = (price: number | null, lineRate?: number | null) => {
    if (price === null || !Number.isFinite(price)) return price
    const vatPercent = lineRate === undefined ? Number(formRef.current.vat_percent || 0) : (lineRate ?? 0)
    return priceEntryIncludesTax && vatPercent > 0 ? roundAmount(price / (1 + vatPercent / 100)) : price
  }

  // + / - في خلية المبلغ: تطبيق فوري (لا يُكتب الرمز في الخلية) — + يضرب المبلغ في (1 + نسبة الضريبة) و- يقسمه عليها،
  // ثم يُعاد حساب السعر من المبلغ الجديد. الحد: مستوى السطر بين -1 و+1 (انظر amountVatLevelRef).
  const applyAmountVatStep = (row: number, action: "add" | "remove", typedAmount: number | null) => {
    const currentForm = formRef.current
    if (Number(currentForm.status) === 2 || Number(currentForm.status) === 3) return
    const currentRow = itemsRef.current[row]
    if (!currentRow?.product_id) return
    if (!canPricing("price")) { denyPricing("price"); return }
    const level = amountVatLevelRef.current.get(row) ?? 0
    if (action === "add" && level >= 1) {
      messagesRef.current?.show?.([{ severity: "warn", summary: "", detail: tr("تمت إضافة الضريبة لهذا السطر مسبقاً"), life: 2000 }])
      return
    }
    if (action === "remove" && level <= -1) {
      messagesRef.current?.show?.([{ severity: "warn", summary: "", detail: tr("تمت إزالة الضريبة من هذا السطر مسبقاً"), life: 2000 }])
      return
    }
    const vatDisabled = Number(currentForm.vat_classification_id) === 2 || Number(currentForm.vat_classification_id) === 3
    const vatRate = vatDisabled
      ? 0
      : itemVatRef.current.enabled
        ? (itemVatRef.current.rateOf(currentRow.product_id) ?? 0)
        : (finiteItemNumber(currentForm.vat_percent) ?? 0)
    if (!(vatRate > 0)) {
      messagesRef.current?.show?.([{ severity: "warn", summary: "", detail: tr("لا توجد نسبة ضريبة لهذا الصنف"), life: 2000 }])
      return
    }
    const quantity = finiteItemNumber(currentRow.quantity)
    const discountPercent = finiteItemNumber(currentRow.discount_percent) ?? 0
    const discountFactor = 1 - Math.min(Math.max(discountPercent, 0), 100) / 100
    const base = typedAmount ?? finiteItemNumber(currentRow.total_price)
    if (base == null || quantity === null || quantity <= 0 || discountFactor <= 0) return
    // المبلغ المكتوب قبل الضغط يبدأ دورة جديدة (لم تُطبَّق عليه ضريبة بعد)
    const startLevel = typedAmount != null && Math.abs(typedAmount - (finiteItemNumber(currentRow.total_price) ?? NaN)) > 0.0001 ? 0 : level
    if (action === "add" && startLevel >= 1) return
    if (action === "remove" && startLevel <= -1) return
    const factor = 1 + vatRate / 100
    const amount = roundAmount(action === "add" ? base * factor : base / factor)
    const unitPrice = amount / (quantity * discountFactor)
    if (!Number.isFinite(unitPrice)) return
    amountVatAdjustmentRef.current.delete(row)
    amountVatLevelRef.current.set(row, startLevel + (action === "add" ? 1 : -1))
    patchItemRow(row, { unit_price: unitPrice, total_price: amount, line_amount: amount })
  }

  const patchItemRow = (index: number, patch: Partial<SalesVoucherItemRow>) => {
    // A retained grid callback may belong to the posted/deleted source voucher.
    // Always apply edits using the current form after cloning or navigation.
    const currentForm = formRef.current
    if (Number(currentForm.status) === 2 || Number(currentForm.status) === 3) return
    // If caller updated unit_price without providing base_unit_price, compute base price
    const incoming = { ...patch }
    if (incoming.unit_price !== undefined && incoming.base_unit_price === undefined) {
      const rate = Number(currentForm.rate || 1)
      const unitPriceNum = incoming.unit_price != null ? Number(incoming.unit_price) : null
      incoming.base_unit_price = unitPriceNum != null ? unitPriceNum * rate : null
    }
    const safePatch = incoming.expiry_date !== undefined ? { ...incoming, expiry_date: toGridDateString(incoming.expiry_date) } : incoming
    const next = itemsRef.current.map((row, i) => {
      if (i !== index) return row
      const merged = { ...row, ...safePatch }
      return { ...merged, serials_text: serialsSummary(merged) }
    })
    itemsRef.current = next
    onItemsChange(next)
    requestAnimationFrame(refreshItemsGrid)
  }

  // مراكز التكلفة الافتراضية لسطر الصنف — كما في شامل (GetItemDefaultCostCenter): الصنف ← المستودع ←
  // حساب الصنف (lib/cost-center-defaults.ts). تُطبَّق عند اختيار الصنف وتغيير المستودع وتغيير حساب الصنف،
  // وفقط إن بقي السطر على نفس الصنف/المستودع/الحساب لحظة وصول الرد (تفادي رد متأخر يكتب فوق تغيير أحدث).
  const applyLineCostCenters = async (index: number) => {
    if (!showAccountsTab) return
    const row = itemsRef.current[index]
    if (!row?.product_id) return
    const key = `${row.product_id}|${row.warehouse_id ?? ""}|${row.account_id ?? ""}`
    try {
      const query = new URLSearchParams()
      if (row.account_id) query.set("account_id", String(row.account_id))
      query.set("product_id", String(row.product_id))
      if (row.warehouse_id) query.set("warehouse_id", String(row.warehouse_id))
      const response = await fetch(`/api/cost-centers/line-defaults?${query}`, { cache: "no-store" })
      if (!response.ok || !isMountedRef.current) return
      const data = await response.json()
      const current = itemsRef.current[index]
      if (!current || `${current.product_id}|${current.warehouse_id ?? ""}|${current.account_id ?? ""}` !== key) return
      patchItemRow(index, { account_cost_centers: Array.isArray(data?.cost_centers) ? data.cost_centers : [] })
    } catch {
      // مراكز التكلفة الافتراضية تحسين — فشلها لا يمنع إدخال السطر (تبقى قابلة للتحديد يدوياً)
    }
  }

  // أسطر بلا has_serial (من طلبية/ارسالية مصدر، لصق، استيراد) — تُعرَف أصنافها ذات الرقم التسلسلي
  useEffect(() => {
    let cancelled = false
    void resolveSerialFlags(form.items || []).then((resolved) => {
      if (cancelled || !resolved) return
      const next = itemsRef.current.map((row, index) => (resolved[index] && resolved[index].product_id === row.product_id && row.has_serial === undefined ? { ...row, has_serial: resolved[index].has_serial, serials: resolved[index].serials, serials_text: resolved[index].serials_text } : row))
      itemsRef.current = next
      onItemsChange(next)
      requestAnimationFrame(refreshItemsGrid)
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.items])

  // نافذة الأرقام التسلسلية لسطر — سطر منقول من ارسالية يأخذ أرقامها (لا تُدخل مرة أخرى)
  const [serialsRow, setSerialsRow] = useState<number | null>(null)
  const openSerialsDialog = (rowIndex: number, fromButton = false) => {
    const row = itemsRef.current[rowIndex]
    if (!row?.product_id) return
    if (!row.has_serial) {
      if (fromButton) toast({ title: tr("هذا الصنف ليس له رقم تسلسلي") })
      return
    }
    if (Number((row as any).delivery_item_id) > 0) {
      if (fromButton) toast({ title: tr("أرقام هذا السطر مسجلة على الارسالية المصدر") })
      return
    }
    popupHasCalled()
    setTimeout(() => setSerialsRow(rowIndex), 0)
  }

  const openAttributeEditor = async (rowIndex: number) => {
    const row = itemsRef.current[rowIndex]
    if (!row?.product_id) return
    const productId = row.product_id
    const existingSelection = row.selected_attributes && Object.keys(row.selected_attributes).length > 0
      ? row.selected_attributes
      : (row.attributes || []).reduce<Record<string, string>>((selection, attribute) => {
          const source = row.attribute_summary || row.product_name || ""
          const value = attribute.values.find((candidate) => source.includes(`${attribute.name}: ${candidate}`))
          if (value) selection[attribute.name] = value
          return selection
        }, {})
    let product = row
    if (!Array.isArray(product.attributes) || product.attributes.length === 0) {
      try {
        const response = await fetch(`/api/inventory/products?productId=${productId}`)
        const products = response.ok ? await response.json() : []
        const fetchedProduct = Array.isArray(products) ? products[0] : null
        if (fetchedProduct) {
          product = {
            ...row,
            ...fetchedProduct,
            product_id: productId,
            product_name: row.product_name,
            selected_attributes: Object.keys(existingSelection).length > 0
              ? existingSelection
              : fetchedProduct.selected_attributes,
          }
        }
      } catch (error) {
        console.error("Failed to load product attributes", error)
      }
    }
    if (!Array.isArray(product.attributes) || product.attributes.length === 0) return
    const savedSelection = Object.keys(existingSelection).length > 0
      ? existingSelection
      : product.attributes.reduce<Record<string, string>>((selection, attribute) => {
          const source = row.product_name || row.item_name || ""
          const value = attribute.values.find((candidate) => source.includes(`${attribute.name}: ${candidate}`))
          if (value) selection[attribute.name] = value
          return selection
        }, {})
    const editable = form.id === 0 || form.status === 1
    const selected = await requestProductVariant({
      ...product,
      id: productId,
      product_name: baseVariantName(product.base_product_name || product.product_name || ""),
      base_product_name: baseVariantName(product.base_product_name || product.product_name || ""),
      selected_attributes: savedSelection,
    }, { forceEdit: true, readOnly: !editable })
    if (selected && editable) {
      // 2026-11-24: تغيير القيمة يستبدل فرق سعر القيمة القديمة بفرق الجديدة (كل أنواع السندات في هذه الشاشة)
      const attributes = Array.isArray(selected.attributes) && selected.attributes.length ? selected.attributes : product.attributes
      // أسعار القيم من تعريف الصنف الحالي (lib/variant-pricing.ts) — السطر المحفوظ قد لا يحملها
      const entryChange = await variantPriceChange(productId, savedSelection, selected.selected_attributes, 1, String(row.product_name || ""))
      const netChange = entryChange ? (entryPriceToNet(entryChange, await itemVatRateFor(productId)) ?? 0) : 0
      const repriced = netChange ? (() => {
        const unit_price = Math.round((Number(row.unit_price || 0) + netChange) * 10000) / 10000
        const base_unit_price = unit_price * Number(formRef.current.rate || 1)
        return { unit_price, base_unit_price, ...recalcLineAmounts({ ...row, unit_price, base_unit_price }) }
      })() : {}
      patchItemRow(rowIndex, {
        ...repriced,
        product_name: selected.product_name || row.product_name,
        base_product_name: selected.base_product_name || row.base_product_name,
        attributes: selected.attributes,
        selected_attributes: selected.selected_attributes,
        attribute_summary: selected.attribute_summary,
      })
    }
  }

  const addItemRow = () => {
    if (isLocked) return
    const next = [...itemsRef.current, { ...emptyItemRow }]
    itemsRef.current = next
    onItemsChange(next)
    requestAnimationFrame(refreshItemsGrid)
  }

  const removeItemRow = async (index: number) => {
    if (isLocked) return
    if (isConsignmentReturn) {
      toast({ title: tr("لا يمكن حذف سطر"), description: tr("مرتجع الارسالية يُرجع كل المتبقي من الارسالية — لا يمكن حذف صنف أو تعديل كميته"), variant: "destructive" })
      return
    }
    const row = itemsRef.current[index]
    // سند محفوظ وسطر بأرقام تسلسلية: لا يُحذف إن كان على أحد أرقامه حركة لاحقة في سند آخر
    // (يُفحص هنا للتنبيه فوراً، ويُعاد الفحص نفسه في الخادم عند الحفظ).
    if (form.id > 0 && (row?.serials?.length ?? 0) > 0) {
      try {
        const remaining = itemsRef.current.filter((_, i) => i !== index)
        const response = await fetch("/api/item-serials", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "check_removal", voucher_id: form.id, items: remaining }),
        })
        const result = await response.json().catch(() => ({}))
        if (result?.error) {
          messagesRef.current?.show?.([{ severity: "error", summary: "", detail: result.error, life: 6000 }])
          return
        }
      } catch {
        // تعذّر الفحص المسبق — يبقى فحص الخادم عند الحفظ هو الحاجز
      }
    }
    const next = itemsRef.current.filter((_, i) => i !== index)
    itemsRef.current = next.length > 0 ? next : [{ ...emptyItemRow }]
    onItemsChange(itemsRef.current)
    requestAnimationFrame(refreshItemsGrid)
  }

  // نفس منطق applyExpiryAllocations في unified-stock-voucher.tsx: الدفعة الأولى على السطر الحالي،
  // وأي دفعات إضافية (تخصيص متعدد الدفعات لتغطية كمية واحدة) كسطور جديدة مطابقة للصنف مباشرة بعده.
  const applyExpiryAllocations = (index: number, allocations: ExpiryLotAllocation[]) => {
    if (isLocked || allocations.length === 0) return
    const baseRow = itemsRef.current[index]
    if (!baseRow) return
    const [first, ...rest] = allocations
    const buildRow = (allocation: ExpiryLotAllocation, position: number): SalesVoucherItemRow => {
      // الكمية تُقسَم على الدفعات؛ البونص: نصيب الدفعة من الاختيار التلقائي، وإلا يبقى على السطر الأول فقط
      const allocatedQuantity =
        expiryLotPickerQuantityFieldRef.current === "bonus_quantity"
          ? { bonus_quantity: allocation.quantity }
          : allocation.bonus_quantity !== undefined
            ? { quantity: allocation.quantity || null, bonus_quantity: allocation.bonus_quantity || null }
            : position > 0 ? { quantity: allocation.quantity, bonus_quantity: null } : { quantity: allocation.quantity }
      const patched: SalesVoucherItemRow = {
        ...baseRow,
        batch_number: allocation.batch_number,
        expiry_date: toGridDateString(allocation.expiry_date),
        ...allocatedQuantity,
      }
      return { ...patched, ...recalcLineAmounts(patched) }
    }
    const updatedFirst = buildRow(first, 0)
    const extraRows = rest.map((allocation, position) => buildRow(allocation, position + 1))
    const next = [...itemsRef.current]
    next.splice(index, 1, updatedFirst, ...extraRows)
    itemsRef.current = next
    onItemsChange(next)
  }

  const quantityTotal = items.reduce((sum, row) => sum + Number(row.quantity || 0), 0)
  // الوزن الإجمالي (كغم) من وزن الوحدة الرئيسية للصنف (بروفيل الألمنيوم أو وزن يدوي) — يظهر فقط إن وُجد وزن
  const itemWeights = useItemWeights(items.map((row) => row.product_id))
  const weightTotal = totalWeightKg(items.map((row) => ({
    product_id: row.product_id, quantity: row.quantity, bonus_quantity: row.bonus_quantity,
    toMain: row.units?.find((unit) => (row.unit_id ? Number(unit.unit_id) === Number(row.unit_id) : unit.unit_name === row.unit))?.to_main_qnty ?? 1,
  })), itemWeights)

  // نفس معادلة totals في unified-sales-order.tsx بالضبط (بلا تكلفة شحن/رسوم أخرى): المجموع الفرعي من
  // الأصناف، ثم خصم بمستوى السند كاملاً (نسبة أو مبلغ ثابت)، ثم ضريبة على الصافي بعد الخصم.
  const totals = useMemo(() => {
    // الخصم بمستوى السطر (عمود "الخصم %") يُطبَّق أولاً قبل خصم/ضريبة السند كاملاً — نفس معادلة
    // app/api/sales-vouchers/route.ts بالضبط (computeVoucherTax المشتركة).
    const result = computeVoucherTax(
      items.map((row) => ({
        quantity: Number(row.quantity || 0),
        unitPrice: Number(row.unit_price || 0),
        discountPercent: Number(row.discount_percent || 0),
        discountAmount: Number((row as any).campaign_discount || 0),
        vatRate: itemVat.rateOf(row.product_id) ?? null,
      })),
      {
        discountType: form.discount_type,
        discountValue: Number(form.discount_value || 0),
        vatPercent: Number(form.vat_percent || 0),
        itemLevel: itemVat.enabled && form.vat_classification_id !== 2 && form.vat_classification_id !== 3,
      },
    )
    return { subtotal: result.subtotal, discount: result.discount, tax: result.tax, total: result.total }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, form.discount_type, form.discount_value, form.vat_percent, form.vat_classification_id, itemVat.enabled, itemVat.version])

  // الضريبة على مستوى الصنف: حقل "نسبة الضريبة" معطَّل ويعرض النسبة الفعلية للسند (ضريبة الأسطر ÷ الصافي)
  useEffect(() => {
    if (!itemVat.enabled || isLocked || form.vat_classification_id === 2 || form.vat_classification_id === 3) return
    const netBase = totals.subtotal - totals.discount
    const effective = netBase > 0 ? Math.round((totals.tax / netBase) * 10000) / 100 : 0
    // نسبة مشتقة من الأسطر (والأسطر نفسها تُتابَع كتعديل) ⇐ تحديثها وحده لا يجعل السند "معدَّلاً" (وإلا يسأل "نسخ"
    // عن حفظ تعديلات وهمية فيحفظ السند الأصلي بدل نسخه)
    if (Math.abs(effective - Number(form.vat_percent || 0)) > 0.001) (onDerivedFormChange ?? onFormChange)("vat_percent", effective)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemVat.enabled, totals.subtotal, totals.discount, totals.tax, isLocked, form.vat_classification_id])

  // مسودة نص حقل "الصافي للدفع" أثناء الكتابة فيه فقط (خلاف ذلك null فتُعرَض totals.total مباشرة) —
  // إبقاء الحقل غير مربوط بـtotals.total مباشرة أثناء الكتابة يمنع "قفز" المؤشّر/القيمة المعروضة مع
  // كل حرف بسبب إعادة الحساب الفورية؛ يُطبَّق الخصم الجديد فقط عند مغادرة الحقل (onBlur).
  const [netPayableDraft, setNetPayableDraft] = useState<string | null>(null)

  // يُعيد احتساب "قيمة الخصم" من الصافي للدفع الذي كتبه المستخدم مباشرة (نسبة الضريبة تبقى كما هي)
  // — قد تصبح قيمة الخصم سالبة إن رفع المستخدم الصافي فوق المجموع الحالي (كتقريب فاتورة 10.89 الى
  // 11 مثلاً)، وهذا مقصود ومسموح به هنا (انظر تخفيف حد قيمة الخصم الأدنى أدناه).
  const applyDesiredNetPayable = (desiredTotal: number) => {
    // الضريبة على مستوى الصنف: النسبة الفعلية للسند (ضريبة الأسطر ÷ الصافي) بدل نسبة السند الواحدة
    const netBase = totals.subtotal - totals.discount
    const taxPercent = itemVat.enabled && netBase > 0 ? (totals.tax / netBase) * 100 : Number(form.vat_percent || 0)
    const netBeforeTax = taxPercent > 0 ? desiredTotal / (1 + taxPercent / 100) : desiredTotal
    const requiredDiscount = totals.subtotal - netBeforeTax
    if (form.discount_type === "amount") {
      onFormChange("discount_value", roundAmount(Math.min(requiredDiscount, totals.subtotal)))
    } else {
      const percent = totals.subtotal > 0 ? (requiredDiscount / totals.subtotal) * 100 : 0
      onFormChange("discount_value", Math.round(Math.min(percent, 100) * 100) / 100)
    }
  }

  const normalizeUnits = (rawUnits: any[] | undefined): NonNullable<SalesVoucherItemRow["units"]> =>
    (rawUnits || []).map((u) => ({
      unit_id: u.unit_id,
      unit_name: u.unit_name || "",
      price: Number(u.price ?? u.unit_price ?? 0),
      barcode: u.barcode || "",
      to_main_qnty: Number(u.to_main_qnty ?? 1),
    }))

  const resolveDefaultWarehouse = (product: any): { id: number; name: string } | null => {
    const currentWarehouses = warehousesRef.current
    const productWarehouseId = product?.default_store ? Number(product.default_store) : null
    // مندوب سيارة: مستودع السيارة قبل مستودع الصنف الافتراضي
    const candidateId = vanWarehouseIdRef.current || productWarehouseId || (defaultItemWarehouseIdRef.current ? Number(defaultItemWarehouseIdRef.current) : null)
    if (candidateId) {
      const match = currentWarehouses.find((w) => Number(w.id) === candidateId)
      if (match) return { id: match.id, name: match.warehouse_name }
      return { id: candidateId, name: candidateId === vanWarehouseIdRef.current ? vanWarehouseNameRef.current : "" }
    }
    const first = currentWarehouses[0]
    return first ? { id: first.id, name: first.warehouse_name } : null
  }

  const resolveBatchExpiryFlags = (product: any): { hasExpiry: boolean; hasBatch: boolean } => ({
    hasExpiry: Boolean(product?.has_expiry_date),
    hasBatch: Boolean(product?.has_batch_number),
  })

  // نفس ensureAccountsLoaded في unified-stock-voucher.tsx (سند الاستعمال) — تُجلَب مرة واحدة فقط
  // لهذه الشاشة ولا تُعاد إن كانت مُحمَّلة مسبقاً.
  const ensureAccountsLoaded = (): Promise<AccountItem[]> => {
    if (accountsListRef.current.length > 0) return Promise.resolve(accountsListRef.current)
    if (!accountsFetchRef.current) {
      accountsFetchRef.current = fetch("/api/accounts")
        .then((res) => (res.ok ? res.json() : []))
        .then((data) => {
          const mapped: AccountItem[] = Array.isArray(data)
            ? data.map((item: any) => ({
                id: Number(item.id),
                code: String(item.code || item.account_code || ""),
                name: String(item.name || item.account_name || ""),
                name_lang2: item.name_lang2 ?? null,
                level_no: Number(item.level_no || 1),
                finanical_list_id: Number(item.finanical_list_id || 1),
                currency_id: item.currency_id != null ? Number(item.currency_id) : null,
                allow_trans_with_diff_curr: Number(item.allow_trans_with_diff_curr || 0),
                iscalc_curr_diff_rates: Boolean(item.iscalc_curr_diff_rates),
                transaction_type: Number(item.transaction_type || 0),
                transaction_type_action: Number(item.transaction_type_action || 0),
                max_transaction_amount: Number(item.max_transaction_amount || 0),
                max_transaction_amount_action: Number(item.max_transaction_amount_action || 0),
                max_balance_amount: Number(item.max_balance_amount || 0),
                show_notes_in_transactions_soa: Boolean(item.show_notes_in_transactions_soa),
                status: item.status || "نشط",
                cost_centers: Array.isArray(item.cost_centers) ? item.cost_centers : [],
              }))
            : []
          accountsListRef.current = mapped
          setAccountsList(mapped)
          return mapped
        })
        .catch(() => {
          accountsListRef.current = []
          setAccountsList([])
          return []
        })
    }
    return accountsFetchRef.current
  }

  // الحساب الافتراضي لهذا النوع من إعدادات النظام العامة (system_settings.<settingsKey> —
  // default_selling_account_id وأخواتها) — يُستخدَم فقط إن لم يحمل الصنف نفسه حساباً خاصاً به.
  const ensureDefaultAccountLoaded = (): Promise<number | null> => {
    if (defaultAccountIdRef.current !== undefined) return Promise.resolve(defaultAccountIdRef.current)
    if (!defaultAccountFetchRef.current) {
      defaultAccountFetchRef.current = fetch("/api/settings/system")
        .then((res) => (res.ok ? res.json() : {}))
        .then((settings: any) => {
          const key = itemAccountConfig?.settingsKey
          const resolved = key && settings?.[key] ? Number(settings[key]) : null
          defaultAccountIdRef.current = resolved
          return resolved
        })
        .catch(() => {
          defaultAccountIdRef.current = null
          return null
        })
    }
    return defaultAccountFetchRef.current
  }

  // حساب الصنف لهذا السطر: أولاً حقل حساب الصنف نفسه (products.<productField>) إن كان أكبر من
  // صفر، وإلا الحساب الافتراضي بالإعدادات العامة — نفس منطق resolveAccountDefaults في
  // unified-stock-voucher.tsx بحساب واحد بدل حسابَين.
  const resolveItemAccountDefault = async (product: any): Promise<{ id: number; code: string; name: string } | null> => {
    if (!itemAccountConfig) return null
    const [accounts, defaultAccountId] = await Promise.all([ensureAccountsLoaded(), ensureDefaultAccountLoaded()])
    const productAccountId = Number(product?.[itemAccountConfig.productField]) > 0 ? Number(product[itemAccountConfig.productField]) : null
    const accountId = productAccountId || defaultAccountId
    if (!accountId) return null
    const account = accounts.find((a) => a.id === accountId)
    return account ? { id: account.id, code: account.code, name: account.name } : { id: accountId, code: "", name: "" }
  }

  // زر "مراكز التكلفة" بشبكة الحسابات — نفس openItemCostCenter في unified-stock-voucher.tsx.
  const openItemCostCenter = (index: number) => {
    const row = itemsRef.current[index]
    const accountId = row?.account_id
    if (!accountId) return
    const account = accountsListRef.current.find((a) => a.id === accountId) || null
    lastAccountsFocusedCellRef.current = { row: index, col: "btnCostCenter" }
    popupHasCalled()
    setItemCostCenterAccount(account)
    setItemCostCenterOpen(true)
    setItemCostCenterRow(index)
  }

  // تُجلَب مسبقاً عند فتح الشاشة فقط لأنواع السندات الأربعة التي تستخدم هذا التبويب فعلياً.
  useEffect(() => {
    if (!dialogOpen || !showAccountsTab) return
    void ensureAccountsLoaded()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, showAccountsTab])

  // "نسخ الحساب الى اسفل" / "نسخ مراكز التكلفة الى اسفل" — قائمة كليك يمين على عمود "رقم الحساب"
  // بشبكة تفاصيل حسابات الاصناف. تُطبَّق فقط على الأسطر التي تحمل صنفاً فعلياً (product_id) أسفل
  // السطر المُختار (لا فوقه، ولا على أسطر فارغة بلا صنف بعد)، عبر patchItemRow/onItemsChange بدل
  // التعديل المباشر على itemsCollectionView حتى تبقى حالة React (form.items) متزامنة قبل الحفظ.
  const copyAccountToRowsBelow = (sourceIndex: number) => {
    if (isLocked) return
    const source = itemsRef.current[sourceIndex]
    if (!source?.account_id) return
    const next = itemsRef.current.map((row, i) => {
      if (i <= sourceIndex || !(Number(row.product_id) > 0)) return row
      return { ...row, account_id: source.account_id, account_code: source.account_code, account_name: source.account_name }
    })
    itemsRef.current = next
    onItemsChange(next)
  }

  const copyCostCentersToRowsBelow = (sourceIndex: number) => {
    if (isLocked) return
    const source = itemsRef.current[sourceIndex]
    const sourceCostCenters = Array.isArray(source?.account_cost_centers) ? source!.account_cost_centers : []
    const next = itemsRef.current.map((row, i) => {
      if (i <= sourceIndex || !(Number(row.product_id) > 0)) return row
      return { ...row, account_cost_centers: [...sourceCostCenters] }
    })
    itemsRef.current = next
    onItemsChange(next)
  }

  // قائمة الكليك يمين نفسها تُبنى وتُربَط من جديد كل مرة يُفتَح فيها تبويب "تفاصيل حسابات الاصناف"
  // فعلياً (لا فقط عند فتح الشاشة) — Radix Tabs يُلغي تركيب محتوى التبويب غير النشط افتراضياً
  // (unmount)، فتُستبدَل شبكة الحسابات (accountsGridRef) بمثيل Wijmo جديد كل مرة يُعاد فيها فتح هذا
  // التبويب تحديداً، ويجب إرفاق المستمع بمثيلها الجديد في كل مرة.
  useEffect(() => {
    if (!showAccountsTab || activeTab !== "accounts") return
    waitForGridReady(
      () => accountsGridRef.current,
      (grid) => {
        // قد يكون التبويب تبدَّل بعيداً عن "الحسابات" (فيُفكَّك عنصر Wijmo، وتُصفَّر hostElement)
        // أثناء محاولات الاستطلاع المتكررة لـwaitForGridReady (حتى 20 محاولة كل 50ms) قبل أن
        // يستدعي onReady فعلياً — فحص دفاعي يمنع محاولة إرفاق المستمع بعنصر لم يعد موجوداً.
        if (!grid?.hostElement) return
        const menuHost = document.createElement("div")
        menuHost.dir = appDir()
        const menu = new Menu(menuHost, {
          owner: grid.hostElement,
          displayMemberPath: "header",
          subItemsPath: "",
          commandParameterPath: "cmd",
          openOnHover: true,
          closeOnLeave: false,
          itemsSource: [
            { header: tr("نسخ الحساب الى اسفل"), cmd: "copyAccountDown" },
            { header: tr("نسخ مراكز التكلفة الى اسفل"), cmd: "copyCostCentersDown" },
          ],
          command: {
            canExecuteCommand: () => true,
            executeCommand: (cmd: string) => {
              const row = grid.selection?.row ?? -1
              if (row < 0) return
              if (cmd === "copyAccountDown") copyAccountToRowsBelow(row)
              else if (cmd === "copyCostCentersDown") copyCostCentersToRowsBelow(row)
            },
          },
        })
        grid.menu = menu
        grid.hostElement.addEventListener(
          "contextmenu",
          (e: any) => {
            const ht = grid.hitTest(e)
            if (ht.panel !== grid.cells) return
            const col = grid.columns[ht.col]
            if (!col || !["account_code", "account_name"].includes(col.name)) return
            try {
              grid.select(ht.row, ht.col)
            } catch {
              // Ignore selection failure on context menu open if grid is not ready.
            }
            e.preventDefault()
            menu.show(e)
          },
          true,
        )
      },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAccountsTab, activeTab])

  // كمية نفس الصنف/المستودع "المحجوزة" فعلياً بسطور أخرى غير محفوظة بعد — نفس computeReservedByLot
  // في unified-stock-voucher.tsx.
  const computeReservedByLot = (excludeRow: number, productId: number, warehouseId: number): Record<string, number> => {
    const reserved: Record<string, number> = {}
    itemsRef.current.forEach((row, idx) => {
      if (idx === excludeRow) return
      if (row.product_id !== productId) return
      if (Number(row.warehouse_id) !== warehouseId) return
      const rowToMainQty = row.units?.find((u) => u.unit_name === row.unit)?.to_main_qnty ?? 1
      const mainQty = (Number(row.quantity || 0) + Number(row.bonus_quantity || 0)) * rowToMainQty
      if (mainQty <= 0) return
      const key = `${row.batch_number || ""}||${row.expiry_date ? row.expiry_date.slice(0, 10) : ""}`
      reserved[key] = (reserved[key] || 0) + mainQty
    })
    return reserved
  }

  const openExpiryLotPickerForRow = (
    rowIndex: number,
    quantityField: "quantity" | "bonus_quantity" = "quantity",
  ): boolean => {
    const item = itemsRef.current[rowIndex]
    if (!item?.product_id) return false
    const requiredQuantity = Number(item[quantityField] || 0)
    if (requiredQuantity <= 0) return false
    if (!item.warehouse_id) {
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("يجب تحديد المستودع أولاً"), life: 3000 }])
      pendingFocusRef.current = { row: rowIndex, col: "warehouse_name" }
      restoreGridFocus(pendingFocusRef.current)
      return false
    }

    const reservedByLot = computeReservedByLot(rowIndex, item.product_id, Number(item.warehouse_id))
    const openPicker = () => {
      expiryLotPickerQuantityFieldRef.current = quantityField
      lastFocusedCellRef.current = { row: rowIndex, col: quantityField }
      popupHasCalled()
      setExpiryLotPickerRow(rowIndex)
      setExpiryLotPickerQuantity(requiredQuantity)
      setExpiryLotPickerReservedByLot(reservedByLot)
      setExpiryLotPickerOpen(true)
    }
    // «اختيار تواريخ الصلاحية تلقائي»: توزيع بلا نافذة؛ النافذة فقط إن لم يكفِ المتاح للكمية والبونص (أو الإعداد مُطفأ)
    const toMainQty = item.units?.find((u) => u.unit_name === item.unit)?.to_main_qnty ?? 1
    const productId = item.product_id
    void autoPickExpiryLots({
      productId, warehouseId: Number(item.warehouse_id), toMainQty, reservedByLot, quantity: requiredQuantity,
      extraQuantity: quantityField === "quantity" ? Number(item.bonus_quantity || 0) : 0,
    }).then((allocations) => {
      const current = itemsRef.current[rowIndex]
      // السطر تغيّر أثناء الجلب (صنف/كمية أخرى) ⇐ النافذة تعرض الوضع الحالي
      const unchanged = current?.product_id === productId && Number(current?.[quantityField] || 0) === requiredQuantity
      if (allocations && unchanged) {
        expiryLotPickerQuantityFieldRef.current = quantityField
        applyExpiryAllocations(rowIndex, allocations)
      } else if (unchanged) openPicker()
    })
    return true
  }

  const validateRowBeforeAdd = (rowIndex: number): boolean => {
    const item = itemsRef.current[rowIndex]
    if (!item?.product_id) return false
    const itemLabel = item.product_name || item.product_code || ""
    const quantity = Number(item.quantity || 0)
    const bonusQuantity = Number(item.bonus_quantity || 0)

    if (quantity <= 0 && bonusQuantity <= 0) {
      messagesRef.current?.show?.([
        { severity: "error", summary: "", detail: tr("يجب إدخال الكمية أو البونص للصنف {0}", itemLabel), life: 3000 },
      ])
      pendingFocusRef.current = { row: rowIndex, col: "quantity" }
      restoreGridFocus(pendingFocusRef.current)
      return false
    }

    const missingExpiry = item.has_expiry && !String(item.expiry_date || "").trim()
    const missingBatch = item.has_batch && !String(item.batch_number || "").trim()
    // سند إدخال: الدفعة تُكتب بخانتها (مرتجع من فاتورة/إرسالية يأخذ دفعة السطر الأصلي عند الحفظ)
    if (isIncomingLotVoucher && (missingExpiry || missingBatch)) {
      if ((item as any).return_sales_invoice_id || (item as any).delivery_item_id) return true
      const detail = missingExpiry ? tr("يجب إدخال تاريخ الصلاحية للصنف: {0}", itemLabel) : tr("يجب إدخال الرقم التشغيلي للصنف: {0}", itemLabel)
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail, life: 3000 }])
      pendingFocusRef.current = { row: rowIndex, col: missingExpiry ? "expiry_date" : "batch_number" }
      restoreGridFocus(pendingFocusRef.current)
      return false
    }
    if (missingExpiry || missingBatch) {
      const detail = missingExpiry
        ? `يجب تحديد تاريخ الصلاحية للصنف ${itemLabel}`
        : `يجب تحديد الرقم التشغيلي للصنف ${itemLabel}`
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail, life: 3000 }])
      const quantityField = quantity > 0 ? "quantity" : "bonus_quantity"
      if (!openExpiryLotPickerForRow(rowIndex, quantityField)) {
        const missingColumn = missingExpiry ? "expiry_date" : "batch_number"
        pendingFocusRef.current = { row: rowIndex, col: missingColumn }
        restoreGridFocus(pendingFocusRef.current)
      }
      return false
    }

    return true
  }

  // نوع الفاتورة "خدمات" (invoice_type = 2): البحث وإدخال الرقم/الباركود على الخدمات فقط (نوع الصنف 2).
  // مصفوفة ثابتة المرجع — نافذة البحث تعيد ضبط فلترها عند تغيّر productTypes.
  const servicesOnly = Number(form.invoice_type) === 2
  const searchProductTypes = useMemo(() => (servicesOnly ? [2] : undefined), [servicesOnly])
  // عمود الرقم (إعدادات السندات): الباركود أو رقم المصنع/الأصلي — يُعرض ويُبحث به عن الصنف
  const barcodeMode = Util.getVoucherBarcodeMode(voucherType) as "barcode" | "factory" | "original"
  const numberTypeParam = barcodeMode === "barcode" ? "" : `&numberType=${barcodeMode}`

  const lookupProductByCode = async (
    row: number,
    code: string,
    sourceField: "product_code" | "barcode",
    autoAdvanceOnSuccess = false,
    previousRow?: SalesVoucherItemRow,
  ) => {
    try {
      // فواتير/إرساليات المشتريات: الوحدة الافتراضية = وحدة الشراء في تعريف الصنف
      const res = await fetch(`/api/inventory/products/search?query=${encodeURIComponent(code)}&priceCategoryId=1${isPurchaseDeliveryVoucher ? "&unitRole=purchase" : ""}${numberTypeParam}`)
      if (!isMountedRef.current) return
      let product = await res.json()
      if (!res.ok) throw new Error("not found")
      if (!isMountedRef.current) return
      if (!product || !product.id) throw new Error("not found")
      // نوع الفاتورة "خدمات": يُقبل رقم/باركود خدمة فقط (نفس قيد نافذة البحث)
      if (servicesOnly && Number(product.type || 1) !== 2) throw new Error(SERVICES_ONLY_ERROR)
      product = await requestProductVariant(product)
      if (!product || !isMountedRef.current) return
      const currentRow = itemsRef.current[row]
      // فاتورة/إرسالية/مرتجع مشتريات: السعر الافتراضي = آخر سعر شراء × معامل الوحدة (لا سعر البيع)
      const purchaseBase = Number(product.last_purchase_price ?? 0)
      const enteredPrice = isPurchaseDeliveryVoucher
        ? purchaseBase * (Number(product.to_main_unit_qty ?? product.to_main_qnty) || 1)
        : product.price != null ? Number(product.price) : 0
      // متغير مختار بعد إدخال الرقم/الباركود ⇐ فرق سعر قيمته (كنافذة البحث)
      const variantDelta = await voucherVariantDelta(product, enteredPrice)
      const unitPrice = entryPriceToNet(enteredPrice + variantDelta, await itemVatRateFor(product.id)) ?? 0
      const warehousePatch = resolveDefaultWarehouse(product)
      const { hasExpiry, hasBatch } = resolveBatchExpiryFlags(product)
      const itemAccount = showAccountsTab ? await resolveItemAccountDefault(product) : null
      if (!isMountedRef.current) return
      const patched: SalesVoucherItemRow = {
        ...currentRow,
        product_id: product.id,
        product_code: product.product_code,
        product_name: product.product_name,
        purchase_base_price: Number(product.last_purchase_price ?? 0),
        transaction_notes: product.transaction_notes || "",
        base_product_name: product.base_product_name || product.product_name,
        attributes: product.attributes,
        selected_attributes: product.selected_attributes,
        attribute_summary: product.attribute_summary,
        barcode: product.barcode || product.first_barcode || "",
        unit: product.unit_name || currentRow?.unit || "",
        unit_name: product.unit_name || currentRow?.unit_name || currentRow?.unit || "",
        unit_price: unitPrice,
        units: normalizeUnits(product.units),
        has_expiry: hasExpiry,
        has_batch: hasBatch,
        has_serial: Boolean(product.serial_tracking),
        serials: currentRow?.product_id === product.id ? currentRow?.serials || [] : [],
        // نوع القياس وأبعاد الصنف الافتراضية — نفس lookupProductByCode في unified-stock-voucher.tsx،
        // العدد يُصفَّر لـ1 دوماً عند اختيار صنف مطابقاً لِـfillItemInfo المرجعي.
        measurment_id: product.measurment_id != null ? Number(product.measurment_id) : 1,
        product_length: product.length != null ? Number(product.length) : null,
        product_width: product.width != null ? Number(product.width) : null,
        product_density: product.density != null ? Number(product.density) : null,
        count: 1,
        ...(warehousePatch ? { warehouse_id: warehousePatch.id, warehouse_name: warehousePatch.name } : {}),
        ...(itemAccount ? { account_id: itemAccount.id, account_code: itemAccount.code, account_name: itemAccount.name } : {}),
      }
      patchItemRow(row, { ...patched, ...recalcLineAmounts(patched) })
      void applyLineCostCenters(row)
      if (product.transaction_notes?.trim()) {
        messagesRef.current?.show?.([{ severity: "info", summary: tr("ملاحظات الصنف"), detail: product.transaction_notes, life: 5000 }])
      }
      if (autoAdvanceOnSuccess) {
        const grid = resolveFlexControl(itemsGridRef.current)
        const nextFieldIndex = findNextRelevantFieldIndex(grid, fieldOrder.indexOf("product_code") + 1)
        pendingFocusRef.current = { row, col: nextFieldIndex === -1 ? "quantity" : fieldOrder[nextFieldIndex] }
      }
    } catch (error) {
      if (!isMountedRef.current) return
      const message = error instanceof Error && error.message === SERVICES_ONLY_ERROR
        ? SERVICES_ONLY_ERROR
        : sourceField === "barcode" ? tr("رقم الباركود المدخل غير موجود") : tr("رقم الصنف المدخل غير موجود")
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail: message, life: 3000 }])
      if (previousRow?.product_id) {
        if (sourceField === "barcode") patchItemRow(row, { barcode: previousRow.barcode })
        else patchItemRow(row, { product_code: previousRow.product_code })
      } else if (sourceField === "barcode") {
        patchItemRow(row, { product_id: null, product_name: "", barcode: "" })
      } else {
        patchItemRow(row, { product_id: null, product_name: "", product_code: "" })
      }
      if (autoAdvanceOnSuccess) {
        pendingFocusRef.current = { row, col: sourceField }
      }
    }
  }

  // نفس handleCellEditEnded في unified-stock-voucher.tsx بالبنية (وهي المطلوب إعادة استخدامها حرفياً
  // حسب طلب المستخدم)، مع فرع إضافي لـbonus_quantity (غير موجود هناك أصلاً) — لا خصم/ضريبة بمستوى
  // السطر هنا (نُقِلا لمستوى السند كاملاً، انظر totals/form.discount_type أعلاه).
  const handleCellEditEnded = (grid: any, e: any) => {
    // Wijmo can finish an edit while disposing the source grid after a copy.
    // Only the active voucher's view may commit edits or replace the grid ref.
    if (grid?.disposed || grid?.itemsSource !== itemsCollectionViewRef.current || e.cancel) return
    itemsGridRef.current = grid
    commitItemField(e.row, grid?.columns?.[e.col]?.binding, grid.getCellData(e.row, e.col, false), grid)
  }

  // منطق إنهاء تحرير حقل سطر — تستدعيه الشبكة وبطاقات الجوال (VoucherItemCards) معاً
  const commitItemField = (row: number, colName: string, value: any, grid?: any) => {
    if (colName === "total_price") {
      const snapshot = amountEditSnapshotRef.current
      const currentRow = itemsRef.current[row]
      const oldAmount = grid && snapshot && snapshot.grid === grid && snapshot.row === row
        ? snapshot.value
        : currentRow?.total_price
      const safeOldAmount = oldAmount == null ? oldAmount : finiteItemNumber(oldAmount) ?? 0
      const parsedAmount = parseItemAmount(value)
      const quantity = finiteItemNumber(currentRow?.quantity)
      const discountPercent = finiteItemNumber(currentRow?.discount_percent) ?? 0
      const discountFactor = 1 - Math.min(Math.max(discountPercent, 0), 100) / 100
      if (!parsedAmount || quantity === null || quantity <= 0 || discountFactor <= 0) {
        patchItemRow(row, { total_price: safeOldAmount, line_amount: safeOldAmount })
        return
      }

      const currentForm = formRef.current
      const vatDisabled = Number(currentForm.vat_classification_id) === 2 || Number(currentForm.vat_classification_id) === 3
      const vatRate = vatDisabled
        ? 0
        : itemVatRef.current.enabled
          ? (itemVatRef.current.rateOf(currentRow?.product_id) ?? 0)
          : (finiteItemNumber(currentForm.vat_percent) ?? 0)
      const productId = Number(currentRow?.product_id) || null
      // مبلغ مكتوب يدوياً (بلا +/-) يبدأ دورة ضريبة جديدة للسطر
      if (!parsedAmount.vatAction) amountVatLevelRef.current.delete(row)
      const previousAdjustment = amountVatAdjustmentRef.current.get(row)
      const amountAction = applyItemAmountAction(parsedAmount.amount, parsedAmount.vatAction, vatRate, productId, previousAdjustment)
      const { netAmount, displayAmount } = amountAction
      if (amountAction.adjustment) amountVatAdjustmentRef.current.set(row, amountAction.adjustment)
      else amountVatAdjustmentRef.current.delete(row)
      const unitPrice = netAmount / (quantity * discountFactor)
      if (!Number.isFinite(unitPrice)) {
        patchItemRow(row, { total_price: safeOldAmount, line_amount: safeOldAmount })
        return
      }
      patchItemRow(row, { unit_price: unitPrice, total_price: displayAmount, line_amount: displayAmount })
      return
    }
    if (colName === "product_code") {
      const previousRow = itemsRef.current[row]
      const rawValue = String(value ?? "").trim()
      if (!rawValue) {
        patchItemRow(row, { product_code: "", product_id: null, product_name: "" })
        return
      }
      const adjusted = Util.adjustCode(rawValue, 10).toUpperCase()
      patchItemRow(row, { product_code: adjusted })
      if (skipAutoLookupRef.current) return
      // Let lookup advance focus when successful so navigation is consistent with unified-sales-order
      void lookupProductByCode(row, adjusted, "product_code", true, previousRow)
    } else if (colName === "barcode") {
      const previousRow = itemsRef.current[row]
      const rawValue = String(value ?? "").trim()
      if (!rawValue) {
        patchItemRow(row, { barcode: "", product_id: null, product_name: "" })
        return
      }
      patchItemRow(row, { barcode: rawValue })
      if (skipAutoLookupRef.current) return
      // Let lookup advance focus when successful so navigation is consistent with unified-sales-order
      void lookupProductByCode(row, rawValue, "barcode", true, previousRow)
    } else if (colName === "quantity") {
      let quantity = value === "" || value === null ? null : Number(value)
      const currentRow = itemsRef.current[row]
      // سطر ارسالية برسم البيع: الكمية + البونص لا تتجاوز المتبقي في الارسالية
      const consignmentRemaining = Number((currentRow as any)?.consignment_remaining)
      if (consignmentLinked && Number.isFinite(consignmentRemaining) && quantity != null && quantity + Number(currentRow?.bonus_quantity || 0) > consignmentRemaining + 1e-9) {
        quantity = Math.max(0, consignmentRemaining - Number(currentRow?.bonus_quantity || 0))
        toast({ title: tr("المتبقي في الارسالية لهذا الصنف {0}", consignmentRemaining), variant: "destructive" })
      }
      const patched = { ...currentRow, quantity }
      patchItemRow(row, { quantity, ...recalcLineAmounts(patched) })
      // إرسالية مبيعات تستهلك دائماً من مخزون قائم — تُفتَح نافذة اختيار الدفعة/تاريخ الصلاحية فور
      // إدخال كمية موجبة لصنف متتبَّع، بلا استثناء (بخلاف سند ادخال بضاعة في stock-voucher).
      if (!isIncomingLotVoucher && currentRow?.product_id && (currentRow.has_expiry || currentRow.has_batch) && Number(quantity || 0) > 0) {
        if (!openExpiryLotPickerForRow(row, "quantity")) {
          patchItemRow(row, { quantity: null, ...recalcLineAmounts({ ...currentRow, quantity: null }) })
        }
      } else if (currentRow?.has_serial && Number(quantity || 0) > 0 && (currentRow.serials?.length || 0) !== requiredSerials(patched)) {
        // صنف له رقم تسلسلي: نافذة الأرقام فور إدخال الكمية (كما في شامل)
        openSerialsDialog(row)
      }
    } else if (colName === "bonus_quantity") {
      const bonusQuantity = value === "" || value === null ? null : Number(value)
      const currentRow = itemsRef.current[row]
      const patched = { ...currentRow, bonus_quantity: bonusQuantity }
      patchItemRow(row, { bonus_quantity: bonusQuantity, ...recalcLineAmounts(patched) })
      // A bonus-only row also consumes tracked stock and needs a lot allocation.
      if (
        !isIncomingLotVoucher &&
        currentRow?.product_id &&
        (currentRow.has_expiry || currentRow.has_batch) &&
        Number(currentRow.quantity || 0) <= 0 &&
        Number(bonusQuantity || 0) > 0
      ) {
        if (!openExpiryLotPickerForRow(row, "bonus_quantity")) {
          patchItemRow(row, { bonus_quantity: null })
        }
      } else if (currentRow?.has_serial && Number(bonusQuantity || 0) > 0 && (currentRow.serials?.length || 0) !== requiredSerials(patched)) {
        openSerialsDialog(row)
      }
    } else if (colName === "unit_price") {
      const rawUnitPrice = value === "" || value === null ? null : Number(value)
      // "السعر عند الادخال يشمل الضريبة": ما كتبه المستخدم يُعامَل كسعر شامل ويُحوَّل لغير شامل (entryPriceToNet)
      const unitPrice = entryPriceToNet(rawUnitPrice, itemVatRef.current.rateOf(itemsRef.current[row]?.product_id))
      const currentRow = itemsRef.current[row]
      const patched = { ...currentRow, unit_price: unitPrice }
      patchItemRow(row, { unit_price: unitPrice, ...recalcLineAmounts(patched) })
    } else if (colName === "discount_percent") {
      const rawDiscount = value === "" || value === null ? null : Number(value)
      // يجب ألا تتجاوز نسبة الخصم 100% — أي قيمة أكبر تعني مبلغاً سالباً بالسطر، وهو خطأ إدخال دوماً.
      const discountPercent = rawDiscount === null ? null : Math.min(Math.max(rawDiscount, 0), 100)
      if (rawDiscount !== null && rawDiscount > 100) {
        messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("نسبة الخصم يجب ألا تتجاوز 100%"), life: 3000 }])
      }
      const currentRow = itemsRef.current[row]
      const patched = { ...currentRow, discount_percent: discountPercent }
      patchItemRow(row, { discount_percent: discountPercent, ...recalcLineAmounts(patched) })
    } else if (colName === "batch_number" && isIncomingLotVoucher) {
      patchItemRow(row, { batch_number: String(value ?? "").trim() })
    } else if (colName === "expiry_date" && isIncomingLotVoucher) {
      if (value === null || value === "") {
        patchItemRow(row, { expiry_date: "" })
        return
      }
      const nextExpiry = value instanceof Date
        ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
        : parseLotDate(String(value))
      if (!nextExpiry || nextExpiry < "2000-01-01") {
        messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("تاريخ الانتهاء غير صحيح"), life: 3000 }])
        patchItemRow(row, { expiry_date: itemsRef.current[row]?.expiry_date || "" })
        return
      }
      const today = new Date()
      const todayText = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
      if (nextExpiry < todayText && nextExpiry !== itemsRef.current[row]?.expiry_date) {
        toast({ title: tr("تنبيه"), description: tr("تاريخ انتهاء الصلاحية للصنف أقل من تاريخ اليوم"), variant: "destructive" })
      }
      patchItemRow(row, { expiry_date: nextExpiry })
    } else if (colName === "note") {
      patchItemRow(row, { note: String(value ?? "") })
    }
  }

  // يمنع بدء تحرير خلية "الكمية"/"البونص" لسطر نوع قياس صنفه غير عادي (تُحتسَب الكمية تلقائياً من
  // الأبعاد/العدد، والبونص تابع لها) ويفتح نافذة "بيانات القياس" بدلاً من ذلك عند أي محاولة تحرير
  // الكمية (كتابة حرف، F2، نقر مزدوج — كلها تُطلق beginningEdit في Wijmo) — نفس handleBeginningEdit
  // في unified-stock-voucher.tsx، مع فرع bonus_quantity الإضافي هنا (العمود غير موجود هناك أصلاً).
  const handleBeginningEdit = (grid: any, e: any) => {
    const colName = grid?.columns?.[e.col]?.binding
    const row = itemsRef.current[e.row]
    const pricingAction = pricingActionForColumn(colName)
    if (pricingAction && !canPricing(pricingAction)) {
      e.cancel = true
      denyPricing(pricingAction)
      return
    }
    if (colName === "total_price") {
      amountEditSnapshotRef.current = { grid, row: e.row, value: grid.getCellData(e.row, e.col, false) }
      guardItemAmountInput(grid, e.row, e.col, true, true)
    }
    if (isFromDelivery && colName !== "unit_price") {
      e.cancel = true
      return
    }
    // أسطر من ارسالية برسم البيع: الصنف/الوحدة/المستودع ثابتة، والكمية بحدود المتبقي؛ لا أسطر حرة.
    // المرتجع يُرجع كل المتبقي إجبارياً (مرتجع واحد يُغلق الارسالية) — الكمية والبونص ثابتة، الملاحظة فقط.
    if (consignmentLinked) {
      const allowed = isConsignmentReturn ? ["note"] : ["quantity", "bonus_quantity", "unit_price", "discount_percent", "total_price", "note"]
      if (!allowed.includes(colName) || !(Number(row?.delivery_item_id) > 0)) {
        e.cancel = true
        return
      }
    }
    if (colName === "quantity") {
      if (row && Number(row.measurment_id || 1) !== 1) {
        e.cancel = true
        if (row.product_id) {
          popupHasCalled()
          setMeasurementDialogRow(e.row)
          setMeasurementDialogOpen(true)
        }
      }
    } else if (colName === "bonus_quantity") {
      if (row && Number(row.measurment_id || 1) !== 1) {
        e.cancel = true
      }
    }
  }

  // ===== بطاقات الأصناف على الجوال (إرسالية مبيعات فقط حالياً — تجربة قبل تعميمها على باقي السندات) =====
  const useItemCards = isMobile && voucherType === DELIVERY_SELL_VCH_TYPE

  // نفس قيود isReadOnly في scheme وhandleBeginningEdit للشبكة
  const canEditItemCard = (index: number, field: ItemCardField) => {
    if (isLocked) return false
    const row = itemsRef.current[index]
    if (field === "product" || field === "warehouse" || field === "unit") return !isFromDelivery && !consignmentLinked
    if (field === "delete") return !isFromDelivery && !isConsignmentReturn
    const pricingAction = pricingActionForColumn(field)
    if (pricingAction && !canPricing(pricingAction)) return false
    if (isFromDelivery) return field === "unit_price"
    if (consignmentLinked) {
      const allowed = isConsignmentReturn ? ["note"] : ["quantity", "bonus_quantity", "unit_price", "discount_percent", "total_price", "note"]
      return allowed.includes(field) && Number(row?.delivery_item_id) > 0
    }
    return true
  }

  // صنف جديد: السطر الأخير الفارغ يُملأ، وإلا يُضاف سطر فارغ في النهاية
  const targetEmptyItemRow = () => {
    const rows = itemsRef.current
    if (rows.length > 0 && !rows[rows.length - 1].product_id) return rows.length - 1
    const next = [...rows, { ...emptyItemRow }]
    itemsRef.current = next
    onItemsChange(next)
    return next.length - 1
  }

  const openCardProductSearch = (index: number | null) => {
    pendingFocusRow.current = index ?? targetEmptyItemRow()
    popupHasCalled()
    setTimeout(() => setProductSearchOpen(true), 0)
  }

  const handleCardQuickCode = (code: string) => {
    const row = targetEmptyItemRow()
    // البحث يطابق رقم الصنف والباركود معاً؛ "barcode" يحفظ القيمة كما مُسحت (بلا تعبئة رقم الصنف)
    void lookupProductByCode(row, code, "barcode", false)
  }

  const handleWarehouseSelect = (store: WarehouseOption) => {
    setWarehouseSearchOpen(false)
    popupHasClosed()
    if (warehouseSearchRow === null) {
      restoreGridFocus(lastFocusedCellRef.current)
      return
    }
    patchItemRow(warehouseSearchRow, { warehouse_id: store.id, warehouse_name: store.warehouse_name })
    void applyLineCostCenters(warehouseSearchRow)
    pendingFocusRef.current = { row: warehouseSearchRow, col: "unit_name" }
  }

  const handleUnitSelect = ({ selected_unit }: { product: { name: string }; selected_unit: NonNullable<SalesVoucherItemRow["units"]>[number] }) => {
    setUnitsSearchOpen(false)
    popupHasClosed()
    if (unitsSearchRow === null) {
      restoreGridFocus(lastFocusedCellRef.current)
      return
    }
    const row = unitsSearchRow
    const currentRow = itemsRef.current[row]
    const unitEntryPrice = isPurchaseDeliveryVoucher && currentRow?.purchase_base_price != null
      ? Number(currentRow.purchase_base_price) * (Number(selected_unit.to_main_qnty) || 1)
      : selected_unit.price == null ? null : Number(selected_unit.price)
    const unitNetPrice = entryPriceToNet(unitEntryPrice, itemVatRef.current.rateOf(currentRow?.product_id))
    const patched = {
      ...currentRow,
      unit: selected_unit.unit_name,
      unit_id: selected_unit.unit_id,
      unit_name: selected_unit.unit_name,
      unit_price: unitNetPrice,
    }
    patchItemRow(row, {
      unit: selected_unit.unit_name,
      unit_id: selected_unit.unit_id,
      unit_name: selected_unit.unit_name,
      unit_price: unitNetPrice,
      ...recalcLineAmounts(patched),
    })
    pendingFocusRef.current = { row, col: "quantity" }
  }

  const handleProductSelect = async (products: any[]) => {
    const selectedProducts = Array.isArray(products) ? products.filter(Boolean) : []
    setProductSearchOpen(false)
    popupHasClosed()
    if (selectedProducts.length === 0) {
      restoreGridFocus(lastFocusedCellRef.current)
      return
    }
    const row = pendingFocusRow.current ?? itemsRef.current.length - 1
    const nextRows = [...itemsRef.current]
    const filledRows: number[] = []
    for (let index = 0; index < selectedProducts.length; index += 1) {
      const product = selectedProducts[index]
      if (product.transaction_notes?.trim()) {
        messagesRef.current?.show?.([{ severity: "info", summary: tr("ملاحظات الصنف"), detail: product.transaction_notes, life: 5000 }])
      }
      const targetRow = index === 0 ? row : nextRows.length
      const currentRow = index === 0 ? nextRows[targetRow] : { ...emptyItemRow }
      const unit = product.selected_unit || pickRoleUnit(product.units, isPurchaseDeliveryVoucher ? "purchase" : null)
      const warehousePatch = resolveDefaultWarehouse(product)
      const { hasExpiry, hasBatch } = resolveBatchExpiryFlags(product)
      const itemAccount = showAccountsTab ? await resolveItemAccountDefault(product) : null
      if (!isMountedRef.current) return
      // سعر الوحدة (أو سعر الصنف إن كانت 0) + فرق سعر قيمة المتغير المختارة من نافذة البحث (كل أنواع السندات)
      const basePrice = Number(unit?.price) || Number(product.first_price) || 0
      const entryPrice = basePrice + await voucherVariantDelta(product, basePrice)
      const unitPrice = entryPriceToNet(entryPrice, await itemVatRateFor(product.id)) ?? 0
      const patched: SalesVoucherItemRow = {
        ...currentRow,
        product_id: product.id,
        product_code: product.product_code,
        product_name: product.product_name,
        purchase_base_price: Number(product.last_purchase_price ?? 0),
        transaction_notes: product.transaction_notes || "",
        base_product_name: product.base_product_name || product.product_name,
        attributes: product.attributes,
        selected_attributes: product.selected_attributes,
        attribute_summary: product.attribute_summary,
        barcode: product.barcode || product.first_barcode || "",
        unit: unit?.unit_name || product.first_unit || "",
        unit_name: unit?.unit_name || product.first_unit || "",
        unit_price: unitPrice,
        quantity: 1,
        units: normalizeUnits(product.units),
        has_expiry: hasExpiry,
        has_batch: hasBatch,
        has_serial: Boolean(product.serial_tracking),
        serials: [],
        measurment_id: product.measurment_id != null ? Number(product.measurment_id) : 1,
        product_length: product.length != null ? Number(product.length) : null,
        product_width: product.width != null ? Number(product.width) : null,
        product_density: product.density != null ? Number(product.density) : null,
        count: 1,
        ...(warehousePatch ? { warehouse_id: warehousePatch.id, warehouse_name: warehousePatch.name } : {}),
        ...(itemAccount ? { account_id: itemAccount.id, account_code: itemAccount.code, account_name: itemAccount.name } : {}),
      }
      patched.serials_text = serialsSummary(patched)
      if (index === 0) nextRows[targetRow] = { ...patched, ...recalcLineAmounts(patched) }
      else nextRows.push({ ...patched, ...recalcLineAmounts(patched) })
      filledRows.push(index === 0 ? targetRow : nextRows.length - 1)
    }
    itemsRef.current = nextRows
    onItemsChange(nextRows)
    for (const filledRow of filledRows) void applyLineCostCenters(filledRow)
    requestAnimationFrame(refreshItemsGrid)
    const grid = resolveFlexControl(itemsGridRef.current)
    const nextFieldIndex = findNextRelevantFieldIndex(grid, fieldOrder.indexOf("product_code") + 1)
    pendingFocusRef.current = { row, col: nextFieldIndex === -1 ? "quantity" : fieldOrder[nextFieldIndex] }
  }

  // نماذج العملاء والأصناف المعلَّمة "إضافة الأصناف تلقائياً في الحركات عند اختيار العميل": عند اختيار العميل
  // في فاتورة/إرسالية مبيعات جديدة (إدخال مباشر، لا من طلبية/إرسالية) تُضاف أصناف نماذجه الفعّالة بتاريخ
  // السند كسطور — عبر handleProductSelect نفسها (سعر/وحدة/مستودع/حساب كالاختيار اليدوي)، دون تكرار صنف موجود.
  const handleProductSelectRef = useRef(handleProductSelect)
  handleProductSelectRef.current = handleProductSelect
  const autoAddedForRef = useRef<string>("")
  useEffect(() => {
    const accountId = Number(form.account_id) || 0
    const eligible = !form.id && accountId > 0 && !isLocked
      && ([SALES_INVOICE_VCH_TYPE, DELIVERY_SELL_VCH_TYPE, DELIVERY_CONSIGNMENT_SALE_VCH_TYPE] as number[]).includes(Number(voucherType))
      && Number(form.invoice_source_type || 1) === 1
    if (!eligible) {
      if (!accountId) autoAddedForRef.current = ""
      return
    }
    const key = `${accountId}:${String(form.vch_date || "").slice(0, 10)}`
    if (autoAddedForRef.current === key) return
    autoAddedForRef.current = key
    let cancelled = false
    let finished = false
    void (async () => {
      try {
        const query = new URLSearchParams({ account_id: String(accountId), auto: "1", ...(form.vch_date ? { date: String(form.vch_date).slice(0, 10) } : {}) })
        const templateData = await fetch(`/api/customer-product-templates/customer-products?${query}`, { cache: "no-store" }).then((response) => response.ok ? response.json() : null)
        const existing = new Set(itemsRef.current.map((row) => Number(row.product_id)).filter(Boolean))
        const ids: number[] = (Array.isArray(templateData?.product_ids) ? templateData.product_ids : []).map(Number).filter((id: number) => !existing.has(id))
        if (cancelled || !ids.length) return
        const products = await fetch(`/api/inventory/products?priceCategoryId=1&activeOnly=true&ids=${ids.join(",")}`, { cache: "no-store" }).then((response) => response.ok ? response.json() : [])
        if (cancelled || !Array.isArray(products) || !products.length) return
        // وحدات كل صنف (كما تفعل نافذة البحث قبل الاختيار) — وإلا يصل السطر بلا قائمة وحدات
        const ordered = await Promise.all(ids
          .map((id) => products.find((product: any) => Number(product.id) === id))
          .filter(Boolean)
          .map(async (product: any) => {
            const units = await fetch(`/api/products/${product.id}/units?price_category_id=1${numberTypeParam}`).then((response) => response.ok ? response.json() : []).catch(() => [])
            return { ...product, units: Array.isArray(units) ? units : [], selected_unit: Array.isArray(units) ? units[0] : undefined }
          }))
        if (cancelled || !ordered.length) return
        // السطر الأخير الفارغ (إن وُجد) يُملأ أولاً، وإلا تُضاف السطور في النهاية
        const rows = itemsRef.current
        const lastRow = rows[rows.length - 1]
        if (lastRow && !lastRow.product_id) pendingFocusRow.current = rows.length - 1
        else {
          const withEmpty = [...rows, { ...emptyItemRow }]
          itemsRef.current = withEmpty
          onItemsChange(withEmpty)
          pendingFocusRow.current = withEmpty.length - 1
        }
        popupHasCalled()
        await handleProductSelectRef.current(ordered)
        pendingFocusRow.current = null
        messagesRef.current?.show?.([{ severity: "info", summary: "", detail: tr("أُضيف {0} صنف من نماذج العميل{1}", ordered.length, templateData?.templates?.length ? `: ${templateData.templates.map((row: any) => row.name || row.code).join("، ")}` : ""), life: 4000 }])
      } catch (error) {
        console.error("Failed to auto-add customer template items", error)
      } finally {
        finished = true
      }
    })()
    return () => {
      cancelled = true
      // أُلغي قبل الاكتمال (تغيّر التاريخ/العميل) ⇐ يُسمح بإعادة المحاولة للمفتاح الجديد
      if (!finished && autoAddedForRef.current === key) autoAddedForRef.current = ""
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.account_id, form.id, form.vch_date, form.invoice_source_type, voucherType, isLocked])

  // فاتورة مقروءة من مرفق في المساعد الذكي (lib/ai-voucher-prefill): تُطبَّق مرة واحدة على السند الجديد بعد توليد
  // رقمه — الطرف والتاريخ والمرجع والملاحظة، ثم الأصناف عبر handleProductSelect (نفس السعر/الوحدة/المستودع/الحساب)
  // مع كمية وسعر وخصم المستند. لا تُحفظ تلقائياً: المستخدم يراجع ثم يحفظ.
  const prefillAppliedRef = useRef(false)
  useEffect(() => {
    if (!dialogOpen) { prefillAppliedRef.current = false; return }
    if (prefillAppliedRef.current || form.id || isLocked || !form.vch_code) return
    if (itemsRef.current.some((row) => row.product_id)) return
    const prefill = takeVoucherPrefill(Number(voucherType))
    if (!prefill) return
    prefillAppliedRef.current = true
    void (async () => {
      if (prefill.account_id) { onFormChange("account_id", prefill.account_id); onFormChange("customer_name", prefill.account_name || "") }
      if (prefill.vch_date) onFormChange("vch_date", prefill.vch_date)
      if (prefill.manual_voucher) onFormChange("manual_voucher", prefill.manual_voucher)
      if (prefill.note) onFormChange("note", prefill.note)
      const ids = [...new Set(prefill.lines.map((line) => Number(line.product_id)).filter((id) => id > 0))]
      if (!ids.length) return
      try {
        const products = await fetch(`/api/inventory/products?priceCategoryId=1&activeOnly=false&ids=${ids.join(",")}`, { cache: "no-store" }).then((response) => (response.ok ? response.json() : []))
        if (!isMountedRef.current || !Array.isArray(products)) return
        const ordered = (await Promise.all(prefill.lines.map(async (line) => {
          const product = products.find((item: any) => Number(item.id) === Number(line.product_id))
          if (!product) return null
          const units = await fetch(`/api/products/${product.id}/units?price_category_id=1${numberTypeParam}`).then((response) => (response.ok ? response.json() : [])).catch(() => [])
          const unitList = Array.isArray(units) ? units : []
          const unit = unitList.find((item: any) => Number(item.unit_id) === Number(line.unit_id)) || unitList[0]
          return { product: { ...product, units: unitList, selected_unit: unit }, line }
        }))).filter(Boolean) as { product: any; line: (typeof prefill.lines)[number] }[]
        if (!ordered.length || !isMountedRef.current) return
        // يبدأ من السطر الفارغ الأخير (إن وُجد) ثم يضيف البقية بعده — نفس ترتيب handleProductSelect
        const rows = itemsRef.current
        const lastRow = rows[rows.length - 1]
        let startRow: number
        if (lastRow && !lastRow.product_id) startRow = rows.length - 1
        else {
          const withEmpty = [...rows, { ...emptyItemRow }]
          itemsRef.current = withEmpty
          onItemsChange(withEmpty)
          startRow = withEmpty.length - 1
        }
        const appendFrom = itemsRef.current.length
        pendingFocusRow.current = startRow
        popupHasCalled()
        await handleProductSelectRef.current(ordered.map((entry) => entry.product))
        pendingFocusRow.current = null
        if (!isMountedRef.current) return
        // كمية/سعر/خصم المستند على السطور التي أُضيفت للتو
        const targets = [startRow, ...ordered.slice(1).map((_, index) => appendFrom + index)]
        const next = [...itemsRef.current]
        for (const [index, rowIndex] of targets.entries()) {
          const row = next[rowIndex]
          const line = ordered[index]?.line
          if (!row || !line || Number(row.product_id) !== Number(line.product_id)) continue
          const price = line.unit_price != null && Number(line.unit_price) >= 0 ? entryPriceToNet(Number(line.unit_price), await itemVatRateFor(Number(line.product_id))) : row.unit_price
          const patched = {
            ...row,
            quantity: Number(line.quantity) > 0 ? Number(line.quantity) : row.quantity,
            unit_price: price,
            base_unit_price: price != null ? Number(price) * Number(formRef.current.rate || 1) : row.base_unit_price,
            discount_percent: line.discount_percent != null && Number(line.discount_percent) >= 0 ? Number(line.discount_percent) : row.discount_percent,
          }
          next[rowIndex] = { ...patched, ...recalcLineAmounts(patched) }
        }
        itemsRef.current = next
        onItemsChange(next)
        requestAnimationFrame(refreshItemsGrid)
        if (!prefill.autoSave) {
          messagesRef.current?.show?.([{ severity: "info", summary: "", detail: tr("عُبّئت الفاتورة من المرفق ({0} صنف){1}. راجعها ثم احفظ.", ordered.length, prefill.unmatched?.length ? ` — أصناف لم تُطابَق: ${prefill.unmatched.join("، ")}` : ""), life: 8000 }])
          return
        }
        // حفظ مباشر غير مرحّل (زر "حفظ غير مرحّل" في المساعد الذكي): مهلة قصيرة لتستقر الحسابات المحسوبة
        // (العروض/الضريبة/حساب الصنف)، ثم نفس فحص وحفظ زر "حفظ" — ويبقى السند المحفوظ معروضاً برقمه الجديد.
        await new Promise((resolve) => setTimeout(resolve, 1200))
        if (!isMountedRef.current) return
        commitGridItemsBeforeSave()
        await new Promise((resolve) => setTimeout(resolve, 0))
        const validationError = await onValidateSave?.()
        if (validationError) {
          messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("عُبّئت الفاتورة من المرفق لكن تعذر حفظها تلقائياً: {0} — أكمل البيانات ثم احفظ.", validationError), sticky: true }])
          return
        }
        const saved = await onSave("save", true)
        if (saved && isMountedRef.current) {
          messagesRef.current?.show?.([{ severity: "success", summary: "", detail: tr("حُفظت الفاتورة من المرفق غير معتمدة ({0} صنف) — راجعها ثم رحّلها.", ordered.length), life: 8000 }])
        }
      } catch (error) {
        console.error("Failed to apply AI invoice prefill", error)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, form.vch_code, isLocked, voucherType])

  // العروض والأسعار الخاصة (شاشة "العروض والأسعار الخاصة" ⇐ /api/promotions/evaluate): تُقيَّم عند تغيّر العميل/
  // التاريخ/العملة/الأصناف/الكميات (مهلة قصيرة بعد آخر تغيير) وتُطبَّق على السطور:
  //  - سعر خاص ⇐ unit_price، خصم ⇐ discount_percent، اشترِ X احصل X ⇐ bonus_quantity
  //  - اشترِ X احصل Y ⇐ سطر Y بخصم 100% (promo_free) يُضاف/يُعدَّل/يُحذف تلقائياً
  // حقل عدّله المستخدم يدوياً بعد تطبيق العرض لا يُكتب فوقه. أسطر الطلبيات/الإرساليات المستوردة لا تتأثر.
  // سند جديد فقط: سند محفوظ يُفتح بأسعاره/خصوماته المحفوظة كما هي (حالة العروض لا تُخزَّن مع السند)
  const promotionsEligible = !form.id && !isLocked && ([SALES_INVOICE_VCH_TYPE, DELIVERY_SELL_VCH_TYPE, DELIVERY_CONSIGNMENT_SALE_VCH_TYPE] as number[]).includes(Number(voucherType))
  const promoLineUnitId = (row: SalesVoucherItemRow) =>
    row.unit_id ?? row.units?.find((unit) => unit.unit_name === (row.unit_name || row.unit))?.unit_id ?? null
  const promoSourceRow = (row: SalesVoucherItemRow) => Boolean(row.product_id) && !row.promo_free && !row.order_item_id && !row.delivery_item_id
  const promotionsSignature = promotionsEligible
    ? JSON.stringify([
        form.account_id, String(form.vch_date || "").slice(0, 10), form.currency_id, form.branch_id,
        items.filter(promoSourceRow).map((row) => [row.product_id, promoLineUnitId(row), Number(row.quantity) || 0]),
      ])
    : ""
  const promotionsRunRef = useRef(0)
  useEffect(() => {
    if (!promotionsSignature) return
    const run = ++promotionsRunRef.current
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const rows = itemsRef.current
          const sourceIndexes = rows.map((row, index) => (promoSourceRow(row) ? index : -1)).filter((index) => index >= 0)
          const hasFreeRows = rows.some((row) => row.promo_free)
          const hasPromoState = rows.some((row) => row.promo_price != null || row.promo_discount != null || row.promo_bonus != null)
          if (!sourceIndexes.length && !hasFreeRows && !hasPromoState) return
          const currentForm = formRef.current
          const response = await fetch("/api/promotions/evaluate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              account_id: currentForm.account_id, date: String(currentForm.vch_date || "").slice(0, 10), branch_id: currentForm.branch_id,
              vch_type: voucherType, currency_id: currentForm.currency_id,
              lines: sourceIndexes.map((index) => ({ key: String(index), product_id: rows[index].product_id, unit_id: promoLineUnitId(rows[index]), quantity: Number(rows[index].quantity) || 0 })),
            }),
          })
          if (!response.ok || run !== promotionsRunRef.current || !isMountedRef.current) return
          const data = await response.json()
          // تغيّرت السطور أثناء الطلب (تحرير/حذف) ⇐ يُترك للتقييم التالي
          if (run !== promotionsRunRef.current || itemsRef.current !== rows) return
          const results = new Map<string, any>((Array.isArray(data?.lines) ? data.lines : []).map((line: any) => [String(line.key), line]))
          const same = (a: unknown, b: unknown) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.0005
          const rate = Number(currentForm.rate || 1)
          const applied: string[] = []
          let changed = false
          let next: SalesVoucherItemRow[] = await Promise.all(rows.map(async (row, index) => {
            if (!promoSourceRow(row)) return row
            const result = results.get(String(index))
            let updated: SalesVoucherItemRow = row
            const patch = (fields: Partial<SalesVoucherItemRow>) => { updated = { ...updated, ...fields } }
            // السعر الخاص (يُحوَّل لغير شامل الضريبة كأي سعر مُدخل)
            const specialNet = result?.special_price != null ? entryPriceToNet(Number(result.special_price), await itemVatRateFor(Number(row.product_id))) : null
            const priceUntouched = row.promo_price == null || same(row.unit_price, row.promo_price)
            if (specialNet != null) {
              if (priceUntouched && !same(row.unit_price, specialNet)) {
                patch({ unit_price: specialNet, base_unit_price: specialNet * rate, promo_price: specialNet, promo_original_price: row.promo_price == null ? row.unit_price : row.promo_original_price })
              } else if (priceUntouched && row.promo_price == null) patch({ promo_price: specialNet, promo_original_price: row.unit_price })
            } else if (row.promo_price != null) {
              patch(priceUntouched && row.promo_original_price != null
                ? { unit_price: row.promo_original_price, base_unit_price: Number(row.promo_original_price) * rate, promo_price: null, promo_original_price: null }
                : { promo_price: null, promo_original_price: null })
            }
            // الخصم
            const discount = result?.discount_percent != null ? Number(result.discount_percent) : null
            const discountUntouched = row.promo_discount == null ? !(Number(row.discount_percent) > 0) : same(row.discount_percent, row.promo_discount)
            if (discount != null) {
              if (discountUntouched && (!same(row.discount_percent, discount) || row.promo_discount == null)) patch({ discount_percent: discount, promo_discount: discount })
            } else if (row.promo_discount != null) {
              patch(discountUntouched ? { discount_percent: 0, promo_discount: null } : { promo_discount: null })
            }
            // البونص (نفس الصنف)
            const bonus = result?.bonus_quantity != null ? Number(result.bonus_quantity) : null
            const bonusUntouched = row.promo_bonus == null ? !(Number(row.bonus_quantity) > 0) : same(row.bonus_quantity, row.promo_bonus)
            if (bonus != null) {
              if (bonusUntouched && (!same(row.bonus_quantity, bonus) || row.promo_bonus == null)) patch({ bonus_quantity: bonus, promo_bonus: bonus })
            } else if (row.promo_bonus != null) {
              patch(bonusUntouched ? { bonus_quantity: null, promo_bonus: null } : { promo_bonus: null })
            }
            const label = (result?.promotions || []).map((promotion: any) => promotion.name).join("، ")
            if (label) applied.push(...(result?.promotions || []).map((promotion: any) => promotion.name))
            if ((updated.promo_label || "") !== label) patch({ promo_label: label })
            if (updated === row) return row
            changed = true
            return { ...updated, ...recalcLineAmounts(updated) }
          }))
          if (run !== promotionsRunRef.current) return

          // الأصناف المجانية (صنف آخر): سطر بخصم 100% لكل (عرض، صنف)
          const wanted: any[] = Array.isArray(data?.free_lines) ? data.free_lines : []
          const wantedKeys = new Set(wanted.map((line) => `${line.promotion_id}:${line.product_id}`))
          const before = next.length
          next = next.filter((row) => !row.promo_free || wantedKeys.has(row.promo_free))
          if (next.length !== before) changed = true
          const missing = wanted.filter((line) => !next.some((row) => row.promo_free === `${line.promotion_id}:${line.product_id}`))
          for (const line of wanted) {
            const key = `${line.promotion_id}:${line.product_id}`
            const index = next.findIndex((row) => row.promo_free === key)
            if (index >= 0 && !same(next[index].quantity, line.quantity)) {
              const row = { ...next[index], quantity: Number(line.quantity) }
              next[index] = { ...row, ...recalcLineAmounts(row) }
              changed = true
            }
          }
          if (missing.length) {
            const ids = [...new Set(missing.map((line) => Number(line.product_id)))]
            const products: any[] = await fetch(`/api/inventory/products?priceCategoryId=1&activeOnly=true&ids=${ids.join(",")}`, { cache: "no-store" }).then((res) => (res.ok ? res.json() : [])).catch(() => [])
            if (run !== promotionsRunRef.current || !isMountedRef.current) return
            const freeRows: SalesVoucherItemRow[] = []
            for (const line of missing) {
              const product = products.find((item) => Number(item.id) === Number(line.product_id))
              if (!product) continue
              const units = await fetch(`/api/products/${product.id}/units?price_category_id=1${numberTypeParam}`).then((res) => (res.ok ? res.json() : [])).catch(() => [])
              const unitList = Array.isArray(units) ? units : []
              const unit = unitList.find((item: any) => Number(item.unit_id) === Number(line.unit_id)) || unitList[0]
              const warehousePatch = resolveDefaultWarehouse(product)
              const { hasExpiry, hasBatch } = resolveBatchExpiryFlags(product)
              const itemAccount = showAccountsTab ? await resolveItemAccountDefault(product) : null
              const unitPrice = entryPriceToNet(Number(unit?.price ?? product.first_price ?? 0), await itemVatRateFor(product.id)) ?? 0
              const row: SalesVoucherItemRow = {
                ...emptyItemRow,
                product_id: Number(product.id), product_code: product.product_code, product_name: product.product_name,
                base_product_name: product.base_product_name || product.product_name, barcode: product.barcode || product.first_barcode || "",
                unit: unit?.unit_name || product.first_unit || "", unit_name: unit?.unit_name || product.first_unit || "", unit_id: unit?.unit_id != null ? Number(unit.unit_id) : null,
                unit_price: unitPrice, base_unit_price: unitPrice * rate, quantity: Number(line.quantity), discount_percent: 100,
                units: normalizeUnits(unitList), has_expiry: hasExpiry, has_batch: hasBatch, has_serial: Boolean(product.serial_tracking), serials: [],
                measurment_id: product.measurment_id != null ? Number(product.measurment_id) : 1, count: 1,
                note: `مجاناً — ${line.promotion_name}`, promo_free: `${line.promotion_id}:${line.product_id}`, promo_label: line.promotion_name,
                ...(warehousePatch ? { warehouse_id: warehousePatch.id, warehouse_name: warehousePatch.name } : {}),
                ...(itemAccount ? { account_id: itemAccount.id, account_code: itemAccount.code, account_name: itemAccount.name } : {}),
              } as SalesVoucherItemRow
              freeRows.push({ ...row, serials_text: serialsSummary(row), ...recalcLineAmounts(row) })
              applied.push(line.promotion_name)
            }
            if (freeRows.length) {
              // قبل السطر الفارغ الأخير (سطر الإدخال الجديد) إن وُجد
              const insertAt = next.length && !next[next.length - 1].product_id ? next.length - 1 : next.length
              next = [...next.slice(0, insertAt), ...freeRows, ...next.slice(insertAt)]
              changed = true
            }
          }
          if (!changed || run !== promotionsRunRef.current || itemsRef.current !== rows) return
          itemsRef.current = next
          onItemsChange(next)
          requestAnimationFrame(refreshItemsGrid)
          next.forEach((row, index) => { if (row.promo_free && !rows.includes(row)) void applyLineCostCenters(index) })
          const names = [...new Set(applied)].filter(Boolean)
          if (names.length) messagesRef.current?.show?.([{ severity: "info", summary: "", detail: tr("طُبّقت العروض: {0}", names.join("، ")), life: 3500 }])
        } catch (error) {
          console.error("Failed to apply promotions", error)
        }
      })()
    }, 600)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promotionsSignature])

  const handleKeyDown = (grid: any, e: any) => {
    // يُستدعى مرتين لكل ضغطة مفتاح فعلياً: مرة بمعطيات Wijmo الصحيحة (grid/e سليمَين)، ومرة أخرى
    // بمعطيات غير مكتملة (onKeyDown ليس حدثاً مُوثَّقاً في FlexGridInputs، فيبدو أن React يلتقطها
    // كخاصية DOM أصلية على العنصر المُغلَّف ويستدعيها بوسيط واحد فقط) — بلا هذا الحارس، محاولة قراءة
    // e.keyCode على undefined بالاستدعاء الثاني تُطلِق استثناءً غير مُلتقَط يقطع معالجة الحدث كاملة،
    // فيمنع Wijmo من بدء تحرير الخلية إطلاقاً بعد أول ضغطة مفتاح (هذا هو سبب "الشبكة لا تقبل الكتابة").
    if (!grid || !e || typeof e.keyCode === "undefined") return
    let sel
    try {
      sel = grid.selection
    } catch {
      return
    }
    if (!sel) return
    itemsGridRef.current = grid
    if (doHotKeys.current === false) return
    const row = sel.row
    const col = sel.col
    if (row < 0 || col < 0) return
    const colName = grid.columns[col]?.binding
    const currentItem = itemsRef.current[row]
    const item_id = currentItem?.product_id

    // Block non-navigation keys when the row has no product selected (same UX as unified-sales-order)
    if (
      colName !== 'product_code' &&
      colName !== 'barcode' &&
      e.keyCode !== Util.keyboardKeys.Tab &&
      e.keyCode !== Util.keyboardKeys.Enter &&
      e.keyCode !== Util.keyboardKeys.DownArrow &&
      e.keyCode !== Util.keyboardKeys.UpArrow &&
      e.keyCode !== Util.keyboardKeys.LeftArrow &&
      e.keyCode !== Util.keyboardKeys.RightArrow &&
      e.keyCode !== Util.keyboardKeys.F3 &&
      e.keyCode !== Util.keyboardKeys.Ctrl &&
      e.keyCode !== Util.keyboardKeys.F5 &&
      e.keyCode !== Util.keyboardKeys.Esc
    ) {
      if (!item_id || (item_id + '') === '0') {
        messagesRef.current?.show?.([{ severity: 'error', summary: '', detail: tr("يجب ادخال رقم الصنف"), life: 1500 }])
        grid.focus()
        e.preventDefault()
        return
      }
    }

    if (handleItemAmountKeyDown(grid, e, true, applyAmountVatStep)) return

    // Restrict non-numeric chars in numeric columns (quantity/unit_price/discount)
    if (['quantity', 'bonus_quantity', 'unit_price', 'discount_percent'].includes(colName)) {
      if (e.key && e.key.length === 1 && !/[0-9.]/.test(e.key)) {
        e.preventDefault()
        return
      }
    }

    if (e.keyCode === Util.keyboardKeys.F7) {
      e.preventDefault()
      if (!isLocked) removeItemRow(row)
      return
    }
    if (e.keyCode === Util.keyboardKeys.F10 && colName === "product_code") {
      e.preventDefault()
      safeFinishEditing(grid)
      pendingFocusRow.current = row
      lastFocusedCellRef.current = { row, col: "product_code" }
      popupHasCalled()
      setTimeout(() => setProductSearchOpen(true), 0)
      return
    }
    if (e.keyCode === Util.keyboardKeys.F10 && colName === "warehouse_name") {
      e.preventDefault()
      safeFinishEditing(grid)
      setWarehouseSearchRow(row)
      lastFocusedCellRef.current = { row, col: "warehouse_name" }
      popupHasCalled()
      setTimeout(() => setWarehouseSearchOpen(true), 0)
      return
    }
    if (e.keyCode === Util.keyboardKeys.F10 && colName === "unit") {
      e.preventDefault()
      safeFinishEditing(grid)
      setUnitsSearchRow(row)
      lastFocusedCellRef.current = { row, col: "unit" }
      popupHasCalled()
      setTimeout(() => setUnitsSearchOpen(true), 0)
      return
    }

    if (e.keyCode === Util.keyboardKeys.Tab || e.keyCode === Util.keyboardKeys.Enter) {
      e.preventDefault()
      e.stopPropagation()
      // Compute the target cell before finishing the edit so pending focus is available
      // to the items synchronization effect if the row data changes during handleCellEditEnded.
      let target: { row: number; col: string } | null = null
      let requestNewRowAfterEdit = false
      const currentRow = itemsRef.current[row]
      if (colName !== "product_code" && colName !== "barcode") {
        const currentFieldIndex = fieldOrder.indexOf(colName)
        if (currentFieldIndex === -1) {
          const isSelectableColumn = (gc: any) => gc && gc.visible !== false && !String(gc.binding || "").startsWith("btn")
          let nextCol = -1
          for (let c = col + 1; c < grid.columns.length; c++) {
            if (isSelectableColumn(grid.columns[c])) {
              nextCol = c
              break
            }
          }
          if (nextCol >= 0) {
            target = { row, col: grid.columns[nextCol].binding }
          } else {
            const nextRow = row + 1 <= itemsRef.current.length - 1 ? row + 1 : row
            const firstCol = grid.columns.find(isSelectableColumn)
            if (firstCol) {
              target = { row: nextRow, col: firstCol.binding }
            }
          }
        } else {
          const nextFieldIndex = findNextRelevantFieldIndex(grid, currentFieldIndex + 1)
          if (nextFieldIndex === -1) {
            const isLastRow = row === itemsRef.current.length - 1
            if (isLastRow && currentRow?.product_id) {
              requestNewRowAfterEdit = true
            } else {
              const targetRow = row + 1 <= itemsRef.current.length - 1 ? row + 1 : row
              target = { row: targetRow, col: "product_code" }
            }
          } else {
            target = { row, col: fieldOrder[nextFieldIndex] }
          }
        }
        if (target) pendingFocusRef.current = target
      }

      if (colName === "product_code") {
        // أثناء التحرير القيمة المكتوبة ما زالت في المحرّر النشط — getCellData يعيد القيمة المحفوظة
        // (فارغة لسطر جديد)، فكان يُفتح البحث رغم كتابة رقم صنف ثم يُضاف الصنف أيضاً عند إنهاء التحرير.
        const rawValue = String(grid.activeEditor ? grid.activeEditor.value : grid.getCellData(row, col, false) ?? "").trim()
        if (!rawValue) {
          safeFinishEditing(grid)
          grid.focus()
          if (e.keyCode === Util.keyboardKeys.Tab) return
          pendingFocusRow.current = row
          lastFocusedCellRef.current = { row, col: "product_code" }
          popupHasCalled()
          setTimeout(() => setProductSearchOpen(true), 0)
          return
        }
        try {
          safeFinishEditing(grid)
        } catch {}
        grid.focus()
        return
      }

      if (colName === "barcode") {
        const rawBarcode = String(grid.activeEditor ? grid.activeEditor.value : grid.getCellData(row, col, false) ?? "").trim()
        if (!rawBarcode) {
          pendingFocusRef.current = { row, col: "product_code" }
          try {
            safeFinishEditing(grid)
          } catch {}
          setTimeout(() => {
            selectCell(grid, row, "product_code")
            grid.focus()
          }, 0)
          return
        }
        try {
          safeFinishEditing(grid)
        } catch {}
        grid.focus()
        return
      }

      try {
        safeFinishEditing(grid)
      } catch {}
      grid.focus()

      if (requestNewRowAfterEdit) {
        if (!validateRowBeforeAdd(row)) return
        pendingFocusRef.current = { row: row + 1, col: "product_code" }
        setTimeout(() => {
          addItemRow()
        }, 0)
        return
      }
      if (target) {
        setTimeout(() => {
          selectCell(grid, target.row, target.col)
          grid.focus()
        }, 0)
      }
    }
  }

  const scheme = useMemo(
    () => ({
      name: "SalesDeliveryItemsScheme",
      showFooter: false,
      columns: [
        { header: "#", name: "ser", width: 45, isReadOnly: true, dataType: "Number", visible: Util.getVoucherSettingScreenData(voucherType, "ser") },
        { header: Util.getVoucherBarcodeHeader(voucherType), name: "barcode", width: 140,maxLength: 30, visible: Util.getVoucherSettingScreenData(voucherType, "barcode"), isReadOnly: isLocked || isFromDelivery || consignmentLinked },
        { header: tr("رقم الصنف"), name: "product_code", width: 120,maxLength: 10, visible: Util.getVoucherSettingScreenData(voucherType, "code"), isReadOnly: isLocked || isFromDelivery || consignmentLinked },
        {
          header: " ",
          name: "btnSearchProduct",
          width: 55,
          buttonBody: "button",
          align: "center",
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked || isFromDelivery || consignmentLinked) return
            pendingFocusRow.current = ctx.row.index
            lastFocusedCellRef.current = { row: ctx.row.index, col: "product_code" }
            popupHasCalled()
            setTimeout(() => setProductSearchOpen(true), 0)
          },
          visible: Util.getVoucherSettingScreenData(voucherType, "code"),
          visibleInColumnChooser: true,
        },
        { header: tr("اسم الصنف"), name: "product_name", width: "*", minWidth: 160, isReadOnly: isLocked || isFromDelivery || consignmentLinked },
        {
          header: tr("المتغيرات والخصائص"),
          name: "btnAttributes",
          width: 75,
          buttonBody: "button",
          align: "center",
          title: tr("عرض وتعديل المتغيرات والخصائص"),
          iconType: "edit",
          isReadOnly: true,
          visible: true,
          visibleInColumnChooser: true,
          onClick: (e: any, ctx: any) => { void openAttributeEditor(ctx.row.index) },
        },
        {
          header: tr("المستودع"),
          name: "warehouse_name",
          width: 200,
          isReadOnly: true,
          visible: Util.getVoucherSettingScreenData(voucherType, "store"),
        },
        {
          header: " ",
          name: "btnSearchWarehouse",
          width: 55,
          buttonBody: "button",
          align: "center",
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked || isFromDelivery || consignmentLinked) return
            setWarehouseSearchRow(ctx.row.index)
            lastFocusedCellRef.current = { row: ctx.row.index, col: "warehouse_name" }
            popupHasCalled()
            setTimeout(() => setWarehouseSearchOpen(true), 0)
          },
          visible: Util.getVoucherSettingScreenData(voucherType, "store"),
          visibleInColumnChooser: true,
        },
        { header: tr("الوحدة"), name: "unit_name", width: 80, isReadOnly: true, visible: Util.getVoucherSettingScreenData(voucherType, "unit") },
        {
          header: " ",
          name: "btnSearchUnits",
          width: 55,
          buttonBody: "button",
          align: "center",
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked || isFromDelivery || consignmentLinked) return
            setUnitsSearchRow(ctx.row.index)
            lastFocusedCellRef.current = { row: ctx.row.index, col: "unit_name" }
            popupHasCalled()
            setTimeout(() => setUnitsSearchOpen(true), 0)
          },
          visible: Util.getVoucherSettingScreenData(voucherType, "unit"),
          visibleInColumnChooser: true,
        },
        {
          header: tr("الكمية"),
          name: "quantity",
          width: 90,
          dataType: wjcCore.DataType.Number,
          isReadOnly: isLocked || isFromDelivery || isConsignmentReturn,
          // للقراءة فقط لنوع قياس غير عادي — تُحتسَب تلقائياً من الأبعاد/العدد المُدخَلة عبر
          // MeasurementInputDialog؛ المنع الفعلي بمستوى الخلية عبر beginningEdit (isReadOnly هنا
          // خاصية عمود ثابتة لا تفرّق بين الأسطر).
        },
        { header: tr("البونص"), name: "bonus_quantity", width: 80, dataType: wjcCore.DataType.Number, visible: Util.getVoucherSettingScreenData(voucherType, "bonus"), isReadOnly: isLocked || isFromDelivery || isConsignmentReturn },
        { header: tr("السعر"), name: "unit_price", width: 90, dataType: wjcCore.DataType.Number, visible: Util.getVoucherSettingScreenData(voucherType, "price"), isReadOnly: isLocked },
        {
          header: tr("الخصم %"),
          name: "discount_percent",
          width: 90,
          isReadOnly: isLocked || isFromDelivery,
          visible: Util.getVoucherSettingScreenData(voucherType, "discount"),
        },
        {
          header: tr("السعر شامل"),
          name: "unit_price_incl_tax",
          width: 90,
          dataType: wjcCore.DataType.Number,
          isReadOnly: true,
          visible: Util.getVoucherSettingScreenData(voucherType, "price_excl_tax"),
        },
        { header: tr("المبلغ"), name: "total_price", width: 110, dataType: wjcCore.DataType.String, isReadOnly: isLocked || isFromDelivery },
        {
          header: tr("الرقم التشغيلي"),
          name: "batch_number",
          width: 110,
          // سندات الإدخال تكتب دفعة جديدة؛ الإخراج يختارها من نافذة الدفعات
          isReadOnly: !isIncomingLotVoucher || isLocked || isFromDelivery,
          visible: showBatchColumn,
        },
        {
          header: tr("تاريخ الانتهاء"),
          name: "expiry_date",
          width: 120,
          isReadOnly: !isIncomingLotVoucher || isLocked || isFromDelivery,
          // يظهر فقط إن كان مفعّلاً بإعدادات السند وكان يوجد صنف متتبَّع (صلاحية أو رقم تشغيلي) فعلياً
          // بالسند حالياً — انظر showExpiryColumn أعلاه.
          visible: showExpiryColumn,
        },

        // الأرقام التسلسلية (أصناف serial_tracking فقط) — الملخص "المُدخل/المطلوب" وزر فتح النافذة
        { header: tr("الأرقام التسلسلية"), name: "serials_text", width: 170, isReadOnly: true, visible: showSerialColumns },
        {
          header: " ",
          name: "btnSerials",
          width: 50,
          buttonBody: "button",
          align: "center",
          title: tr("الأرقام التسلسلية"),
          iconType: "barcode",
          isReadOnly: true,
          visible: showSerialColumns,
          visibleInColumnChooser: true,
          onClick: (e: any, ctx: any) => openSerialsDialog(ctx.row.index, true),
        },
        { header: tr("ملاحظة"), name: "note", width: 130, isReadOnly: isLocked || isFromDelivery },
        {
          header: " ",
          name: "btnDelete",
          width: 55,
          buttonBody: "button",
          align: "center",
          iconType: "delete",
          className: "danger",
          isReadOnly: true,
          visible: !isLocked && !isFromDelivery && !isConsignmentReturn,
          visibleInColumnChooser: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked || isFromDelivery || isConsignmentReturn) return
            removeItemRow(ctx.row.index)
          },
        },
      ],
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }),
    [isLocked, isFromDelivery, showExpiryColumn, showBatchColumn, showSerialColumns, form.id, form.status],
  )

  // شبكة تبويب "تفاصيل حسابات الاصناف" — تُبنى من نفس itemsCollectionView (نفس الأسطر بنفس
  // الترتيب/الفهرسة الفعلية بالضبط كشبكة الاصناف الرئيسية)، بحساب واحد قابل للتعديل يدوياً عبر
  // زر البحث بدل حسابَي مشتريات/مصروف معاً كسند الاستعمال في unified-stock-voucher.tsx.
  const accountsScheme = useMemo(
    () => ({
      name: "SalesVoucherAccountsScheme",
      showFooter: false,
      columns: [
        { header: "#", name: "ser", width: 45, isReadOnly: true, dataType: "Number" },
        { header: tr("رقم الصنف"), name: "product_code", width: 110, isReadOnly: true },
        { header: tr("اسم الصنف"), name: "product_name", width: "*", minWidth: 160, isReadOnly: true },
        { header: tr("رقم الحساب"), name: "account_code", width: 130, isReadOnly: true },
        {
          name: "btnSearchAccount",
          header: " ",
          width: 55,
          buttonBody: "button",
          align: "center",
          title: tr("بحث عن حساب"),
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked) return
            if (!itemsRef.current[ctx.row.index]?.product_id) return
            lastAccountsFocusedCellRef.current = { row: ctx.row.index, col: "btnSearchAccount" }
            popupHasCalled()
            setItemAccountsSearchRow(ctx.row.index)
            setItemAccountsSearchOpen(true)
          },
          visible: true,
        },
        { header: tr("الحساب"), name: "account_name", width: 200, isReadOnly: true },
        {
          name: "btnCostCenter",
          header: tr("مراكز التكلفة"),
          width: 100,
          buttonBody: "button",
          align: "center",
          title: tr("مراكز التكلفة"),
          iconType: "money",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => openItemCostCenter(ctx.row.index),
          visible: true,
        },
      ],
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }),
    [isLocked],
  )

  const commitGridItemsBeforeSave = () => {
    safeFinishEditing(itemsGridRef.current)
    const gridItems = itemsCollectionViewRef.current?.items
    if (!Array.isArray(gridItems)) return
    const nextItems = gridItems.map(({ ser, ...row }: any) => ({
      ...row,
      unit_price: row.unit_price == null ? null : Number(row.unit_price),
    }))
    itemsRef.current = nextItems
    onItemsChange(nextItems)
  }

  const completeSaveRequest = () => {
    if (isLocked || isSaving || isLoading || saveInFlightRef.current) return
    commitGridItemsBeforeSave()
    setTimeout(async () => {
      if (!isMountedRef.current || isLocked) return
      const error = await onValidateSave?.()
      if (error) {
        messagesRef.current?.clear?.()
        messagesRef.current?.show?.([{ severity: "error", summary: "", detail: error, sticky: false, life: 4000 }])
        return
      }
      setPostDialogOpen(true)
    }, 0)
  }

  const handleRequestSave = () => {
    if (isLocked) return
    if (activeTab !== "items") {
      setActiveTab("items")
      requestAnimationFrame(() => requestAnimationFrame(() => completeSaveRequest()))
      return
    }
    completeSaveRequest()
  }
  handleRequestSaveRef.current = handleRequestSave

  const handleFormEnterAsTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter") return
    const target = event.target as HTMLElement
    if (target.tagName === "TEXTAREA" || target.tagName === "BUTTON") return
    // The items grid owns its Enter navigation. Handling the same event here
    // moves focus to an unrelated (often off-screen) tabbable element and makes
    // the dialog appear to jump to a large blank area.
    if (target.closest(".wj-flexgrid")) return

    const focusable = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null && !el.closest(".wj-flexgrid"))

    const index = focusable.indexOf(target)
    if (index === -1) return
    event.preventDefault()
    if (index >= 0 && index < focusable.length - 1) focusable[index + 1]?.focus()
  }

  const closeInnerPopups = () => {
    setProductSearchOpen(false)
    setWarehouseSearchOpen(false)
    setUnitsSearchOpen(false)
    setExpiryLotPickerOpen(false)
    setMeasurementDialogOpen(false)
    setInvoiceFromDeliveryOpen(false)
    setInvoiceFromOrderOpen(false)
    setItemAccountsSearchOpen(false)
    setItemCostCenterOpen(false)
    popupHasClosed()
  }

  // Inline page mode is not managed by Radix Presence, so do not mount the
  // form until the user opens a record/new voucher.
  const requestClose = () => {
        // Prevent closing while saving or when any inner popup is open. If the form changed,
        // route the explicit X command through the existing confirmation dialog.
        if (isSaving) {
          // optionally notify user when trying to close during save
          messagesRef.current?.show?.([{ severity: "warn", summary: "", detail: tr("جاري الحفظ... الرجاء الانتظار"), life: 2000 }])
          return
        }
        if (productSearchOpen || warehouseSearchOpen || unitsSearchOpen || expiryLotPickerOpen || measurementDialogOpen ||
          invoiceFromDeliveryOpen || invoiceFromOrderOpen || itemAccountsSearchOpen || itemCostCenterOpen) {
          closeInnerPopups()
          return
        }
        if (showDeleteConfirm || showUnsavedConfirm || showVatRestoreConfirm) return
        if (postDialogOpen) {
          setPostDialogOpen(false)
        }
        guardedAction(() => onOpenChange(false))
  }
  requestCloseRef.current = requestClose

  if (openFullscreen && !dialogOpen) return null

  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={(open) => {
        if (open) {
          onOpenChange(true)
          return
        }
        requestClose()
      }}
    >
      <DialogContent
          inline={openFullscreen}
          className={`sales-delivery-form flex h-[calc(100dvh-1rem)] max-h-[92vh] w-[calc(100vw-1rem)] max-w-[1400px] flex-col overflow-hidden p-0 text-[13px] transition-shadow sm:h-[92vh] sm:w-[96vw] xl:w-[92vw] [&_label]:text-xs [&_input:not([type=checkbox])]:h-8 [&_input:not([type=checkbox])]:px-2.5 [&_.p-dropdown]:min-h-8 [&_.p-dropdown-label]:py-1.5 [&_.p-calendar]:h-8 [&_.p-calendar_input]:h-8 ${openFullscreen ? "!end-0 !top-0 !h-full !max-h-full !w-full !max-w-none !translate-x-0 !translate-y-0 !rounded-none" : ""}`}
          dir={appDir()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => { keepDialogOpenOnEscape(event, [showDeleteConfirm, showUnsavedConfirm, showVatRestoreConfirm]) }}
          style={dialogOpen ? {
            border: "1px solid rgba(16,185,129,0.22)",
            boxShadow: "0 20px 60px rgba(16,185,129,0.12)",
            ...(openFullscreen ? { width: "100%", maxWidth: "100%", height: "100%", maxHeight: "100%" } : {}),
          } : undefined}
        >
        {smsOpen && <SmsSendDialog open={smsOpen} onOpenChange={setSmsOpen} docKey={`vch_${voucherType}`} documentId={Number(form.id)} />}
        <UniversalToolbar
          currentRecord={currentIndex + 1}
          totalRecords={totalRecords}
          onNew={() => {
            setActiveTab("items")
            guardedAction(() => onNew?.())
          }}
          onSave={handleRequestSave}
          onDelete={() => {
            if (form.has_linked_invoice) {
              messagesRef.current?.clear?.()
              messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("لا يمكن حذف هذه الإرسالية لأنها مرتبطة بفاتورة"), life: 4000 }])
              return
            }
            setShowDeleteConfirm(true)
          }}
          onFirst={() => guardedAction(() => onNavigate?.("first"))}
          onPrevious={() => guardedAction(() => onNavigate?.("previous"))}
          onNext={() => guardedAction(() => onNavigate?.("next"))}
          onLast={() => guardedAction(() => onNavigate?.("last"))}
          onPrint={() => guardedAction(() => onPrint?.())}
          onWhatsApp={onPrint ? () => guardedAction(() => { armVoucherWhatsApp(form.account_id); onPrint?.() }) : undefined}
          onSms={form.id > 0 && form.status !== 3 ? () => setSmsOpen(true) : undefined}
          // مرتجع ارسالية برسم البيع يُنشأ من الارسالية فقط — لا نسخ (كما في شامل)
          onClone={isConsignmentReturn ? undefined : () => guardedAction(() => onClone?.())}
          showUtilityLabels
          isSaving={isSaving}
          isLoading={isLoading}
          canSave={!isLocked}
          canPrint={form.id > 0}
          canClone={form.id > 0}
          canDelete={form.id > 0 && form.status !== 3}
          isNewRecord={form.id <= 0}
          isFirstRecord={isFirstRecord}
          isLastRecord={isLastRecord}
        />

        <div
          className="relative min-h-0 flex-1 overflow-y-auto rounded-b-3xl bg-slate-50/60 px-3 py-2 sm:px-4 sm:py-3 [scrollbar-color:#94a3b8_transparent] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-400 [&::-webkit-scrollbar-track]:bg-transparent"
          style={{ scrollbarWidth: "thin" }}
          onKeyDown={handleFormEnterAsTab}
        >
          <ProgressSpinner loading={isSaving || isLoading} />
          <Messages innerRef={messagesRef} />

          <DialogHeader className="voucher-title-bar mb-2 overflow-hidden rounded-xl bg-gradient-to-l from-emerald-600 via-emerald-600 to-teal-600 px-3 py-1.5 shadow-lg">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-extrabold tracking-tight text-white sm:text-xl">
              <Package className="h-5 w-5" />
              {TITLE}
              {form.id > 0 ? (
                <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold ring-1 ring-white/30">{form.vch_code}</span>
              ) : (
                <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold ring-1 ring-white/30">{tr("مسودة")}</span>
              )}
              {statusBadge && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${
                    form.status === 3 ? "!px-4 !py-1 !text-base !font-extrabold bg-red-600 text-white ring-2 ring-white/70 shadow-lg" : "bg-amber-400/20 text-amber-50 ring-amber-200/40"
                  }`}
                >
                  {statusBadge}
                </span>
              )}
            </DialogTitle>
          </DialogHeader>

          <div className="voucher-summary-bar sticky top-0 z-40 mb-2 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50 shadow-md">
            <div className="flex flex-wrap items-center justify-between gap-3 p-2.5">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-emerald-700" />
                <span className="text-sm font-medium">{summaryLabel}</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <div className="flex flex-col items-end">
                  <span className="text-xs text-muted-foreground">{tr("المجموع الفرعي")}</span>
                  <span className="font-semibold">{Util.formatNumber(totals.subtotal, Util.getSystemSetting(17))}</span>
                </div>
                <div className="flex flex-col items-end">
                  <span className="text-xs text-muted-foreground">{tr("الخصم")}</span>
                  <span className="font-semibold text-red-600">-{Util.formatNumber(totals.discount, Util.getSystemSetting(17))}</span>
                </div>
                <div className="flex flex-col items-end">
                  <span className="text-xs text-muted-foreground">{tr("الضريبة")}</span>
                  <span className="font-semibold">{Util.formatNumber(totals.tax, Util.getSystemSetting(17))}</span>
                </div>
                <Separator orientation="vertical" className="hidden h-10 md:block" />
                <div className="flex flex-col items-end">
                  <span className="text-xs text-muted-foreground">{tr("الإجمالي")}</span>
                  <span className="text-lg font-bold text-emerald-700">{Util.formatNumber(totals.total, Util.getSystemSetting(17))}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="sales-delivery-details-grid grid min-w-0 items-start gap-2">
            <div className="min-w-0 space-y-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-sm sm:p-2.5">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-700">
              <FileText className="h-3.5 w-3.5" />
              {tr("تفاصيل السند")}
            </div>
              {/* سطر 1: الفرع · دفتر السندات · رقم السند — سطر 2: تاريخ السند · العملة · سعر الصرف (3 أعمدة حسب عرض البطاقة، globals.css) */}
              <div className="voucher-header-grid grid gap-2">
                  <TransactionBranchField
                    voucherType={voucherType}
                    action={form.id ? "update" : "create"}
                    value={form.branch_id}
                    onChange={(id) => onFormChange("branch_id", id)}
                    disabled={isLocked || deliveryPartyLocked}
                  />
                  <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                    <Label>{tr("دفتر السندات *")}</Label>
                    <PrimeDropdown
                      value={form.vch_book_id}
                      options={voucherBooks}
                      optionLabel="name"
                      optionValue="id"
                      placeholder={tr("اختر")}
                      filter
                      disabled={isLocked}
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      panelStyle={{ zIndex: 10000 }}
                      onChange={(e: any) => (onBookChange ? onBookChange(e.value ?? null) : onFormChange("vch_book_id", e.value ?? null))}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="vch-code">{tr("رقم السند *")}</Label>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Input
                        ref={vchCodeInputRef}
                        id="vch-code"
                        value={form.vch_code}
                        onChange={(e) => { codeEditedRef.current = true; onFormChange("vch_code", normalizeVoucherCode(e.target.value)) }}
                        onBlur={handleCodeBlur}
                        maxLength={10}
                      />
                      <VoucherSearchButton onClick={() => setVoucherSearchOpen(true)} />
                    </div>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="vch-date">{tr("تاريخ السند *")}</Label>
                    <DateTimeControl
                      id="vch-date"
                      ref={dateInputRef}
                      value={form.vch_date ? form.vch_date.slice(0, 10) : ""}
                      disabled={isLocked}
                      onChange={(value) => onFormChange("vch_date", value)}
                    />
                  </div>
                  <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                    <Label>{tr("العملة *")}</Label>
                    <NativeSelect
                      value={form.currency_id}
                      options={currencyOptions}
                      optionLabel="label"
                      optionValue="value"
                      placeholder={tr("اختر العملة")}
                      filter
                      disabled={isLocked}
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      panelStyle={{ zIndex: 10000 }}
                      onChange={async (e: any) => {
                        const newCurrencyId = e.value ?? null
                        await handleCurrencyChangeSelection(newCurrencyId)
                      }}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="vch-rate">{tr("سعر الصرف *")}</Label>
                    <Input
                      id="vch-rate"
                      type="number"
                      value={numberValue(form.rate)}
                      onChange={(e) => onFormChange("rate", e.target.value ? Number(e.target.value) : 1)}
                      disabled={isLocked || (form.currency_id != null && form.currency_id === baseCurrencyId)}
                    />
                  </div>
              </div>
            </div>

            <div className="min-w-0 space-y-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-sm sm:p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className={`flex items-center gap-2 text-sm font-bold ${isSalesmanVoucher ? "text-violet-700" : "text-emerald-700"}`}>
                  {isSalesmanVoucher ? <BadgeCheck className="h-3.5 w-3.5" /> : <UserRound className="h-3.5 w-3.5" />}
                  {isSalesmanVoucher ? tr("تفاصيل المندوب") : tr("تفاصيل العميل")}
                </div>
                {(supportsShipping || supportsBillsPayment) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {supportsShipping && (
                      <Button type="button" size="sm" variant="outline" className="h-7 max-w-[260px] gap-1 truncate px-2 text-xs" title={shippingText || tr("عنوان الشحن")} onClick={() => setShippingOpen(true)}>
                        <Truck className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                        <span className="truncate">{shippingText ? tr("عنوان الشحن: {0}", shippingText) : tr("عنوان الشحن")}</span>
                      </Button>
                    )}
                    {supportsBillsPayment && (
                      <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={!(form.id > 0)} title={form.id > 0 ? tr("تسديد الفواتير") : tr("احفظ السند أولاً")} onClick={() => setBillsPaymentOpen(true)}>
                        <Wallet className="h-3.5 w-3.5 text-emerald-600" />
                        {tr("تسديد الفواتير")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {supportsShipping && (
                <ShippingAddressDialog
                  open={shippingOpen}
                  onOpenChange={setShippingOpen}
                  value={form.shipping_info}
                  readOnly={isLocked}
                  defaults={{ destination_name: form.customer_name || "", phone: form.phone || "" }}
                  onSave={(info) => onFormChange("shipping_info", info)}
                />
              )}
              {supportsBillsPayment && <BillsPaymentDialog open={billsPaymentOpen} onOpenChange={setBillsPaymentOpen} voucherId={form.id > 0 ? form.id : null} />}
              {(isFromConsignment || isConsignmentReturn) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-violet-800">
                    <PackageSearch className="h-3.5 w-3.5" />
                    {consignmentCode ? tr("من ارسالية برسم البيع: {0}", consignmentCode) : tr("لم تُختر ارسالية برسم البيع بعد")}
                  </span>
                  {!isLocked && !(form.id > 0) && (
                    <Button type="button" size="sm" variant="outline" className="h-7 border-violet-300 bg-white px-2 text-xs text-violet-700 hover:bg-violet-100" onClick={() => setConsignmentPickerOpen(true)}>
                      {consignmentCode ? tr("تغيير الارسالية") : tr("اختيار الارسالية")}
                    </Button>
                  )}
                </div>
              )}
              {isSalesmanVoucher && (
                <div className="grid gap-2 grid-cols-1 sm:grid-cols-2">
                  <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                    <Label>{tr("المندوب *")}</Label>
                    <PrimeDropdown
                      value={form.salesman_id}
                      options={salesmen}
                      optionLabel="name"
                      optionValue="id"
                      placeholder={tr("اختر المندوب")}
                      filter
                      disabled={isLocked || isConsignmentReturn}
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      panelStyle={{ zIndex: 10000 }}
                      onChange={(e: any) => onFormChange("salesman_id", e.value ?? null)}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{tr("ملاحظة")}</Label>
                    <div className="flex h-9 items-center rounded-md border border-violet-100 bg-violet-50/60 px-2.5 text-xs text-violet-800">
                      {isConsignmentReturn ? tr("يُرجَع المتبقي من الارسالية إلى المستودع") : tr("البضاعة بعهدة المندوب حتى تُفوتر أو تُرجَع")}
                    </div>
                  </div>
                </div>
              )}
              {!isSalesmanVoucher && <div className="grid gap-2 grid-cols-1 sm:grid-cols-[2fr_1.2fr_1fr]">
                <div className="col-span-1">
                  <AutoCompleteAccount voucherCurrencyId={Number(form.currency_id) || null}
                    label={isPurchaseDeliveryVoucher ? tr("المورد *") : tr("العميل *")}
                    value={form.account_id != null ? String(form.account_id) : ""}
                    valueMode="id"
                    onValueChange={() => {}}
                    onAccountSelect={(account) => {
                      onFormChange("account_id", account?.id ?? null)
                      onFormChange("customer_name", account?.name ?? "")
                      // مندوب العميل من تعريفه (customers.salesman) يُعيَّن فوراً عند اختيار العميل
                      if (account?.id && !isLocked && !isFromConsignment) void fetchCustomerDefaultSalesman(account.id).then((salesmanId) => { if (salesmanId) onFormChange("salesman_id", salesmanId) })
                    }}
                    searchAllowedTypeValues={[2, 3, 5, 6]}
                    emptyActionLabel={isPurchaseDeliveryVoucher ? tr("إضافة مورد") : tr("إضافة عميل")}
                    emptyActionHref={isPurchaseDeliveryVoucher ? "/?section=suppliers" : "/?section=customers"}
                    showOrderOnlyFilter={hasOrderSourceItems}
                    lockOrderOnlyFilter={hasOrderSourceItems}
                    showDeliveryOnlyFilter={hasDeliverySourceItems && !isFromConsignment}
                    lockDeliveryOnlyFilter={hasDeliverySourceItems && !isFromConsignment}
                    deliveryVchTypes={isFromConsignment ? [14] : isFromDelivery ? (isPurchaseDeliveryVoucher ? [18] : [13, 14]) : []}
                    orderType={isFromOrder ? (isPurchaseDeliveryVoucher ? 2 : 1) : null}
                    branchId={isFromOrder || isFromDelivery ? form.branch_id : null}
                    disabled={isLocked || deliveryPartyLocked}
                  />
                </div>
                <div className="col-span-1 grid gap-1.5">
                  <Label htmlFor="payer-name">{tr("اسم الدافع")}</Label>
                  <Input
                    id="payer-name"
                    value={form.customer_name}
                    onChange={(e) => onFormChange("customer_name", e.target.value)}
                    disabled={isLocked}
                    className="text-start"
                  />
                </div>
                <AccountBalanceField accountId={form.account_id} refreshKey={`${form.id}-${form.status}`} className="col-span-1 grid gap-1.5" />
              </div>}

              {/* سطر 2: نوع الفاتورة بجانب المندوب والمنطقة */}
              <div className="sales-party-row2 grid gap-2">
                {(voucherType === SALES_INVOICE_VCH_TYPE || voucherType === PURCHASE_INVOICE_VCH_TYPE || voucherType === DELIVERY_SELL_VCH_TYPE || voucherType === DELIVERY_PAY_VCH_TYPE) && (
                  <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                    <Label>{tr("نوع الفاتورة")}</Label>
                    <NativeSelect
                      value={form.invoice_source_type || 1}
                      options={invoiceSourceOptions}
                      optionLabel="label"
                      optionValue="value"
                      placeholder={tr("اختر")}
                      disabled={isLocked || (voucherType === SALES_INVOICE_VCH_TYPE && Boolean(salesCar))}
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      panelStyle={{ zIndex: 10000 }}
                      onChange={(e: any) => {
                        const value = Number(e.value) || 1
                        guardedAction(() => { void handleInvoiceSourceTypeChange(value) })
                      }}
                    />
                  </div>
                )}
                {!isSalesmanVoucher && <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                  <Label>{tr("المندوب")}</Label>
                  <PrimeDropdown
                    value={form.salesman_id}
                    options={salesmen}
                    optionLabel="name"
                    optionValue="id"
                    placeholder={tr("اختر")}
                    filter
                    disabled={isLocked || isFromConsignment}
                    className="invoice-currency-dropdown w-full"
                    panelClassName="invoice-currency-dropdown-panel"
                    appendTo="self"
                    panelStyle={{ zIndex: 10000 }}
                    onChange={(e: any) => onFormChange("salesman_id", e.value ?? null)}
                  />
                </div>}
                <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                  <Label>{tr("المنطقة")}</Label>
                  <PrimeDropdown
                    value={form.city_id ?? 0}
                    options={[{ id: 0, name: "بلا" }, ...cities]}
                    optionLabel="name"
                    optionValue="id"
                    placeholder={tr("اختر")}
                    filter
                    disabled={isLocked}
                    className="invoice-currency-dropdown w-full"
                    panelClassName="invoice-currency-dropdown-panel"
                    appendTo="self"
                    panelStyle={{ zIndex: 10000 }}
                    onChange={(e: any) => onFormChange("city_id", e.value ? Number(e.value) : null)}
                  />
                </div>
              </div>
            </div>

            <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-2 shadow-sm col-span-full sm:p-2.5">
              {/* سطر واحد: سند يدوي · تاريخه · التصنيف الضريبي · النوع · مقاصة · كود المقاصة — يلتف على الشاشات الضيقة */}
              <div className="flex flex-wrap items-end gap-3 [&>div]:min-w-[150px] [&>div]:flex-1">
                <div className="grid gap-1.5">
                  <Label htmlFor="vch-manual-code">{tr("سند يدوي")}</Label>
                  <Input
                    id="vch-manual-code"
                    value={form.manual_voucher}
                    onChange={(e) => onFormChange("manual_voucher", e.target.value)}
                    disabled={isLocked}
                    maxLength={30}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="vch-manual-date">{tr("تاريخ السند اليدوي")}</Label>
                  <DateTimeControl
                    id="vch-manual-date"
                    value={form.manual_date ? form.manual_date.slice(0, 10) : ""}
                    disabled={isLocked}
                    onChange={(value) => onFormChange("manual_date", value)}
                  />
                </div>

              {/* ارسالية برسم البيع ومرتجعها: نقل بضاعة لا فاتورة ⇐ بلا تصنيف ضريبي/نوع/مقاصة */}
              {!isConsignmentDocument && <>
                <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                  <Label>{tr("التصنيف الضريبي")}</Label>
                  <NativeSelect
                    value={form.vat_classification_id || 1}
                    options={TAX_CLASSIFICATION_OPTIONS}
                    optionLabel="label"
                    optionValue="value"
                    disabled={isLocked}
                    className="invoice-currency-dropdown w-full"
                    panelClassName="invoice-currency-dropdown-panel"
                    appendTo="self"
                    panelStyle={{ zIndex: 10000 }}
                    onChange={(e: any) => {
                      const nextValue = Number(e.value) || 1
                      const previousValue = form.vat_classification_id || 1
                      onFormChange("vat_classification_id", nextValue)
                      if (nextValue === 2 || nextValue === 3) {
                        // معفاه/صفرية: لا نسبة ضريبة أصلاً — تُصفَّر تلقائياً (الحقل يُعطَّل، انظر
                        // Input نسبة الضريبة أدناه).
                        onFormChange("vat_percent", 0)
                      } else if (nextValue === 1 && (previousValue === 2 || previousValue === 3)) {
                        // عودة فعلية من معفاه/صفرية الى ضريبية — يُسأل المستخدم قبل إعادة النسبة
                        // الافتراضية بدل فرضها مباشرة (قد يكون له نسبة أخرى مقصودة).
                        setShowVatRestoreConfirm(true)
                      }
                    }}
                  />
                </div>
                <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                  <Label>{tr("النوع")}</Label>
                  <NativeSelect
                    value={form.invoice_type || 1}
                    options={Number(form.invoice_type) === 3 ? [...INVOICE_TYPE_OPTIONS, LEGACY_ASSETS_INVOICE_TYPE] : INVOICE_TYPE_OPTIONS}
                    optionLabel="label"
                    optionValue="value"
                    disabled={isLocked}
                    className="invoice-currency-dropdown w-full"
                    panelClassName="invoice-currency-dropdown-panel"
                    appendTo="self"
                    panelStyle={{ zIndex: 10000 }}
                    onChange={(e: any) => onFormChange("invoice_type", Number(e.value) || 1)}
                  />
                </div>
                <label className="flex shrink-0 items-center gap-2 self-end pb-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!!form.is_maqasa}
                    disabled={isLocked}
                    onChange={(e) => {
                      onFormChange("is_maqasa", e.target.checked)
                      onFormChange("maqasa_type", e.target.checked ? form.maqasa_type || 1 : null)
                    }}
                  />
                  {tr("مقاصة")}
                </label>
                {form.is_maqasa && (
                  <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                    <Label>{tr("كود المقاصة")}</Label>
                    <PrimeDropdown
                      value={form.maqasa_type}
                      options={MAQASA_CODE_OPTIONS}
                      optionLabel="label"
                      optionValue="value"
                      placeholder={tr("اختر")}
                      disabled={isLocked}
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      panelStyle={{ zIndex: 10000 }}
                      onChange={(e: any) => onFormChange("maqasa_type", Number(e.value) || null)}
                    />
                  </div>
                )}
              </>}
              </div>
            </div>
          </div>

          <Tabs dir={appDir()} value={activeTab} onValueChange={setActiveTab} className="mt-2">
            <TabsList dir={appDir()} className={voucherTabListClass}>
              <VoucherTabTrigger value="items" icon={Package} count={items.filter((r) => r.product_id).length}>{tr("الاصناف")}</VoucherTabTrigger>
              {showAccountsTab && <VoucherTabTrigger value="accounts" icon={Wallet}>{tr("تفاصيل حسابات الاصناف")}</VoucherTabTrigger>}
              <VoucherTabTrigger value="extra_data" icon={ClipboardList}>{tr("بيانات اضافية")}</VoucherTabTrigger>
              <VoucherTabTrigger value="quantities" icon={Layers}>{tr("تفاصيل كميات الصنف")}</VoucherTabTrigger>
              <VoucherTabTrigger value="notes" icon={MessageSquare} dot={!!String(form.note || "").trim()}>{tr("ملاحظات")}</VoucherTabTrigger>
              <VoucherTabTrigger value="attachments" icon={Paperclip}>{tr("المرفقات")}</VoucherTabTrigger>
            </TabsList>

            <fieldset className="contents">
              <TabsContent value="items" className="mt-2 min-h-[300px] space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
                {useItemCards ? (
                  <VoucherItemCards
                    items={items}
                    show={{
                      warehouse: Util.getVoucherSettingScreenData(voucherType, "store"),
                      unit: Util.getVoucherSettingScreenData(voucherType, "unit"),
                      bonus: Util.getVoucherSettingScreenData(voucherType, "bonus"),
                      price: Util.getVoucherSettingScreenData(voucherType, "price"),
                      discount: Util.getVoucherSettingScreenData(voucherType, "discount"),
                      batch: Util.getVoucherSettingScreenData(voucherType, "batch"),
                      expiry: showExpiryColumn,
                    }}
                    canEdit={canEditItemCard}
                    canAdd={!isLocked && !isFromDelivery && !consignmentLinked}
                    onCommit={(row, field, value) => commitItemField(row, field, value)}
                    onAdd={() => openCardProductSearch(null)}
                    onQuickCode={handleCardQuickCode}
                    onChangeProduct={(row) => openCardProductSearch(row)}
                    onPickWarehouse={(row) => {
                      setWarehouseSearchRow(row)
                      popupHasCalled()
                      setTimeout(() => setWarehouseSearchOpen(true), 0)
                    }}
                    onPickUnit={(row) => {
                      setUnitsSearchRow(row)
                      popupHasCalled()
                      setTimeout(() => setUnitsSearchOpen(true), 0)
                    }}
                    onMeasurement={(row) => {
                      popupHasCalled()
                      setMeasurementDialogRow(row)
                      setMeasurementDialogOpen(true)
                    }}
                    onAttributes={(row) => void openAttributeEditor(row)}
                    onSerials={(row) => openSerialsDialog(row, true)}
                    onDelete={(row) => void removeItemRow(row)}
                  />
                ) : (
                <div className="voucher-lines-grid w-full max-w-full overflow-x-auto">
                  <DataGridView
                    key={`sales-delivery-items-${gridResetToken}-${form.id}-${form.status}`}
                    allowSorting={false}
                    innerRef={itemsGridRef}
                    style={{ height: "300px" }}
                    scheme={scheme}
                    dataSource={itemsCollectionView}
                    idProperty="ser"
                    isReport={false}
                    isReadOnly={isLocked}
                    showContextMenu={false}
                    copyItemStoreDown={true}
                    cellEditEnded={(s: any, e: any) => handleCellEditEnded(s, e)}
                    beginningEdit={(s: any, e: any) => handleBeginningEdit(s, e)}
                    onKeyDownCapture={(s: any, e: any) => handleKeyDown(s, e)}
                    keyActionEnter={KeyAction.None}
                    keyActionTab={KeyAction.None}
                    dontConvertToCards={true}
                  />
                </div>
                )}
              </TabsContent>

              {showAccountsTab && (
                <TabsContent value="accounts" className="mt-4 min-h-[360px] space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                  <div className="voucher-lines-grid w-full max-w-full overflow-x-auto">
                    <DataGridView
                      key={`sales-delivery-accounts-${gridResetToken}-${form.id}-${form.status}`}
                      innerRef={accountsGridRef}
                      style={{ height: "300px" }}
                      scheme={accountsScheme}
                      dataSource={accountsCollectionView}
                      idProperty="ser"
                      isReport={false}
                      isReadOnly={isLocked}
                      showContextMenu={false}
                      copyItemStoreDown={true}
                      dontConvertToCards={true}
                    />
                  </div>
                </TabsContent>
              )}

              <TabsContent value="extra_data" className="mt-4 min-h-[360px] space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                {!isDeliveryVoucher && (
                  <div className="space-y-3 rounded-xl border border-slate-200 p-3">
                    <div className="text-sm font-bold text-slate-600">{tr("الحسابات")}</div>
                    {vanCar && <div className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">{tr("حساب الصندوق مقفل على صندوق السيارة «{0}»", vanCar.name)}</div>}
                    <div className="grid gap-3 md:grid-cols-2">
                      <AutoCompleteAccount voucherCurrencyId={Number(form.currency_id) || null}
                        label={tr("حساب الصندوق *")}
                        value={form.cash_account_id != null ? String(form.cash_account_id) : ""}
                        valueMode="id"
                        onValueChange={() => {}}
                        onAccountSelect={(account) => {
                          onFormChange("cash_account_id", account?.id ?? null)
                          onFormChange("cash_account_code", account?.code ?? "")
                          onFormChange("cash_account_name", account?.name ?? "")
                        }}
                        requiredTypeValues={[1]}
                        disabled={isLocked || Boolean(vanCar)}
                      />
                      <AutoCompleteAccount voucherCurrencyId={Number(form.currency_id) || null}
                        label={tr("حساب الضريبة *")}
                        value={form.tax_account_id != null ? String(form.tax_account_id) : ""}
                        valueMode="id"
                        onValueChange={() => {}}
                        onAccountSelect={(account) => {
                          onFormChange("tax_account_id", account?.id ?? null)
                          onFormChange("tax_account_code", account?.code ?? "")
                          onFormChange("tax_account_name", account?.name ?? "")
                        }}
                        requiredTypeValues={[1]}
                        disabled={isLocked}
                      />
                    </div>
                  </div>
                )}

                <div className="grid gap-3 md:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="customer-phone">{tr("هاتف العميل")}</Label>
                    <Input
                      id="customer-phone"
                      value={form.phone}
                      onChange={(e) => onFormChange("phone", e.target.value)}
                      disabled={isLocked}
                      dir="ltr"
                      className="text-start"
                    />
                  </div>
                  {!isConsignmentDocument && <div className="grid gap-1.5">
                    <Label htmlFor="due-date">{tr("اخر موعد للدفع")}</Label>
                    <DateTimeControl
                      id="due-date"
                      value={form.due_date ? form.due_date.slice(0, 10) : ""}
                      disabled={isLocked}
                      onChange={(value) => onFormChange("due_date", value)}
                    />
                  </div>}
                </div>

                {!isConsignmentDocument && <>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={!!form.is_exported_sales}
                      disabled={isLocked}
                      onChange={(e) => onFormChange("is_exported_sales", e.target.checked)}
                    />
                    {tr("مبيعات مصدرة")}
                  </label>

                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={!!form.vat_included}
                      disabled={isLocked}
                      onChange={(e) => onFormChange("vat_included", e.target.checked)}
                    />
                    {tr("السعر في الطباعة يشمل الضريبة")}
                  </label>
                </>}
              </TabsContent>

              <TabsContent value="quantities" className="mt-4 min-h-[360px] rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="bg-slate-50">
                        <th className="border border-slate-200 px-3 py-2 text-start">{tr("رقم الصنف")}</th>
                        <th className="border border-slate-200 px-3 py-2 text-start">{tr("اسم الصنف")}</th>
                        <th className="border border-slate-200 px-3 py-2 text-start">{tr("الكمية المطلوبة")}</th>
                        <th className="border border-slate-200 px-3 py-2 text-start">{tr("الرصيد الحالي بالمخزون")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.filter((r) => r.product_id).map((row, i) => (
                        <tr key={i}>
                          <td className="border border-slate-200 px-3 py-2">{row.product_code}</td>
                          <td className="border border-slate-200 px-3 py-2">{row.product_name}</td>
                          <td className="border border-slate-200 px-3 py-2">{row.quantity ?? 0}</td>
                          <td className="border border-slate-200 px-3 py-2">
                            {row.product_id != null && stockByProductId[row.product_id] !== undefined ? stockByProductId[row.product_id] : "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </TabsContent>

              <TabsContent value="notes" className="mt-4 min-h-[360px] rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="grid gap-1.5">
                  <Label className="flex items-center gap-2">
                    <MessageSquare className="h-3.5 w-3.5" />
                    {tr("ملاحظة")}
                  </Label>
                  <Textarea value={form.note} onChange={(e) => onFormChange("note", e.target.value)} rows={6} disabled={isLocked} />
                </div>
              </TabsContent>

              <TabsContent value="attachments" className="mt-4 min-h-[360px] rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <AttachmentManager modelName="voucher" recordId={form.id > 0 ? form.id : null} disabled={isLocked} />
              </TabsContent>

            </fieldset>
          </Tabs>

          <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <fieldset disabled={isLocked} className="contents">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="mb-4 flex items-center gap-2 text-sm font-bold text-emerald-700">
                  <Percent className="h-3.5 w-3.5" />
                  {tr("الخصومات والضرائب")}
                </div>
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                      <Label>{tr("نوع الخصم")}</Label>
                      <PrimeDropdown
                        value={form.discount_type || "percentage"}
                        options={[
                          { label: tr("نسبة مئوية"), value: "percentage" },
                          { label: tr("مبلغ ثابت"), value: "amount" },
                        ]}
                        optionLabel="label"
                        optionValue="value"
                        disabled={isLocked || !canPricing("general_discount")}
                        className="invoice-currency-dropdown w-full"
                        panelClassName="invoice-currency-dropdown-panel"
                        appendTo="self"
                        panelStyle={{ zIndex: 10000 }}
                        onChange={(e: any) => onFormChange("discount_type", (e.value as "percentage" | "amount") ?? "percentage")}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{tr("قيمة الخصم")}</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={form.discount_value || 0}
                        disabled={!canPricing("general_discount")}
                        title={canPricing("general_discount") ? undefined : tr("لا توجد لديك صلاحية {0}", voucherPricingPermissionLabel(voucherType, "general_discount"))}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          let value = Number.parseFloat(e.target.value) || 0
                          // يُسمَح بقيمة سالبة (كتقريب فاتورة كـ10.89 الى 11 يتطلّب "خصماً سالباً") —
                          // الحد الأعلى وحده يبقى مضبوطاً (100% أو المجموع الفرعي بحسب نوع الخصم).
                          value = form.discount_type === "amount" ? Math.min(value, totals.subtotal) : Math.min(value, 100)
                          onFormChange("discount_value", value)
                        }}
                        className="text-start"
                        dir={appDir()}
                      />
                    </div>
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{tr("نسبة الضريبة (%)")}</Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={form.vat_percent || 0}
                      // معفاه/صفرية: لا نسبة ضريبة أصلاً — تُصفَّر وتُعطَّل الكتابة المباشرة (انظر
                      // فرع vat_classification_id في PrimeDropdown أعلاه لسبب التصفير التلقائي).
                      // الضريبة على مستوى الصنف: النسبة من التصنيف الضريبي لكل صنف — الحقل للعرض فقط (النسبة الفعلية)
                      disabled={isLocked || itemVat.enabled || form.vat_classification_id === 2 || form.vat_classification_id === 3 || !canPricing("vat_rate")}
                      title={itemVat.enabled ? tr("الضريبة على مستوى الصنف مفعّلة: نسبة كل صنف من تصنيفه الضريبي، وهذه النسبة الفعلية للسند") : !canPricing("vat_rate") ? tr("لا توجد لديك صلاحية {0}", voucherPricingPermissionLabel(voucherType, "vat_rate")) : undefined}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => onFormChange("vat_percent", Number.parseFloat(e.target.value) || 0)}
                      className="text-start"
                      dir={appDir()}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{tr("الصافي للدفع")}</Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={netPayableDraft ?? totals.total.toFixed(amountDecimals())}
                      // يعيد حساب الخصم العام ⇐ نفس صلاحيته
                      disabled={!canPricing("general_discount")}
                      onFocus={(e) => {
                        setNetPayableDraft(totals.total.toFixed(amountDecimals()))
                        e.target.select()
                      }}
                      onChange={(e) => setNetPayableDraft(e.target.value)}
                      onBlur={() => {
                        if (netPayableDraft !== null) {
                          const desired = Number.parseFloat(netPayableDraft)
                          if (!Number.isNaN(desired)) applyDesiredNetPayable(desired)
                        }
                        setNetPayableDraft(null)
                      }}
                      className="text-start font-bold"
                      dir={appDir()}
                    />
                  </div>
                </div>
              </div>
            </fieldset>

            <div className="voucher-summary-bar rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50 p-4 shadow-sm sm:p-5">
              <div className="mb-4 flex items-center gap-2 text-sm font-bold text-emerald-700">
                <Calculator className="h-3.5 w-3.5" />
                {tr("ملخص المبالغ")}
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between py-1">
                  <span className="text-muted-foreground">{tr("مجموع الكميات:")}</span>
                  <span className="font-semibold">{Util.formatNumber(quantityTotal, Util.getSystemSetting(17))}</span>
                </div>
                {weightTotal > 0 && (
                  <div className="flex items-center justify-between py-1">
                    <span className="text-muted-foreground">{tr("الوزن الإجمالي:")}</span>
                    <span className="font-semibold" dir="ltr">{weightTotal.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg{weightTotal >= 1000 ? ` (${(weightTotal / 1000).toLocaleString("en-US", { maximumFractionDigits: 3 })} t)` : ""}</span>
                  </div>
                )}
                <div className="flex items-center justify-between py-1">
                  <span className="text-muted-foreground">{tr("المجموع الفرعي:")}</span>
                  <span className="font-semibold">{Util.formatNumber(totals.subtotal, Util.getSystemSetting(17))}</span>
                </div>
                <div className="flex items-center justify-between py-1">
                  <span className="text-muted-foreground">{tr("الخصم:")}</span>
                  <span className="font-semibold text-red-600">-{Util.formatNumber(totals.discount, Util.getSystemSetting(17))}</span>
                </div>
                <div className="flex items-center justify-between py-1">
                  <span className="text-muted-foreground">{tr("الضريبة:")}</span>
                  <span className="font-semibold">{Util.formatNumber(totals.tax, Util.getSystemSetting(17))}</span>
                </div>
                <Separator className="my-2" />
                <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-white/70 p-3">
                  <span className="text-base font-bold">{tr("المجموع الكلي:")}</span>
                  <span className="text-xl font-bold text-emerald-700">{Util.formatNumber(totals.total, Util.getSystemSetting(17))}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <ProductSearchPopup
          visible={productSearchOpen}
          onClose={() => {
            setProductSearchOpen(false)
            popupHasClosed()
            restoreGridFocus(lastFocusedCellRef.current)
          }}
          onSelect={handleProductSelect}
          priceCategoryId={1}
          ShowSelect={true}
          searchText=""
          customerAccountId={Number(form.account_id) || null}
          transactionDate={form.vch_date || null}
          priceSource={isPurchaseDeliveryVoucher ? "purchase" : "sale"}
          defaultUnitRole={isPurchaseDeliveryVoucher ? "purchase" : undefined}
          productTypes={searchProductTypes}
          voucherNumberType={barcodeMode}
        />
        {showAccountsTab && (
          <AccountSearchDialog
            open={itemAccountsSearchOpen}
            onOpenChange={(open) => {
              setItemAccountsSearchOpen(open)
              if (!open) {
                popupHasClosed()
                // إن أُغلِقت النافذة دون اختيار (Escape/زر الإغلاق) فلن يكون onSelect قد ضبط
                // pendingAccountsFocusRef أدناه — تُعاد الشبكة للتركيز على نفس زر البحث الذي فتحها.
                if (!pendingAccountsFocusRef.current) restoreAccountsGridFocus(lastAccountsFocusedCellRef.current)
              }
            }}
            accounts={accountsList}
            // "يجب عرض حساب محاسبي فقط" — نوع 1 في ACCOUNT_TYPE_OPTIONS (account-search-dialog.tsx)،
            // بخلاف AutoCompleteAccount الخاص بالعميل/المورد (searchAllowedTypeValues={[2, 3, 5]}).
            allowedTypeValues={[1]}
            onSelect={(account) => {
              if (itemAccountsSearchRow === null) return
              const row = itemAccountsSearchRow
              patchItemRow(row, {
                account_id: account.id,
                account_code: account.code,
                account_name: account.name,
                account_cost_centers: [],
              })
              void applyLineCostCenters(row)
              pendingAccountsFocusRef.current = { row, col: "btnCostCenter" }
            }}
          />
        )}
        {showAccountsTab && (
          <AccountCostCenters
            open={itemCostCenterOpen}
            onOpenChange={(open) => {
              setItemCostCenterOpen(open)
              if (!open) {
                popupHasClosed()
                restoreAccountsGridFocus(lastAccountsFocusedCellRef.current)
              }
            }}
            account={itemCostCenterAccount}
            value={itemCostCenterRow !== null ? items[itemCostCenterRow]?.account_cost_centers : undefined}
            onChange={(selection) => {
              if (itemCostCenterRow === null) return
              patchItemRow(itemCostCenterRow, { account_cost_centers: selection })
            }}
          />
        )}
        <StoresSearchPopup
          visible={warehouseSearchOpen}
          onClose={() => {
            setWarehouseSearchOpen(false)
            popupHasClosed()
            restoreGridFocus(lastFocusedCellRef.current)
          }}
          onSelect={handleWarehouseSelect}
          stores={warehouses as any}
        />
        <UnitsSearchPopup
          visible={unitsSearchOpen}
          product={{
            name: unitsSearchRow !== null ? itemsRef.current[unitsSearchRow]?.product_name || "" : "",
            id:
              unitsSearchRow !== null && itemsRef.current[unitsSearchRow]?.product_id != null
                ? Number(itemsRef.current[unitsSearchRow].product_id)
                : null,
          }}
          priceCategoryId={1}
          units={unitsSearchRow !== null ? itemsRef.current[unitsSearchRow]?.units || [] : []}
          onClose={() => {
            setUnitsSearchOpen(false)
            popupHasClosed()
            restoreGridFocus(lastFocusedCellRef.current)
          }}
          onSelect={handleUnitSelect}
        />

        <InvoiceFromDeliveryPopup
          open={invoiceFromDeliveryOpen}
          onOpenChange={(open) => {
            setInvoiceFromDeliveryOpen(open)
          }}
          voucherType={voucherType}
          branchId={form.branch_id}
          onCancel={() => {
            handleInvoiceSourceTypeChange(1)
          }}
          onSelect={(delivery, customer, items, selectedDeliveries) => {
            const invoiceRate = Number(form.rate || 1)
            const convertedItems = items.map((item) => {
              const unitPrice = Number(item.unit_price || 0)
              const itemSourceRate = Number(item.source_rate || 1)
              const convertedUnitPrice = itemSourceRate && invoiceRate ? roundAmount(unitPrice * itemSourceRate / invoiceRate) : unitPrice
              const sourceDelivery = selectedDeliveries?.find((entry) => entry.id === item.source_voucher_id) || delivery
              return {
                ...item,
                source_voucher_id: sourceDelivery?.id ?? null,
                source_voucher_type: sourceDelivery?.vch_type ?? null,
                source_currency_id: sourceDelivery?.currency_id ?? null,
                source_currency_code: sourceDelivery?.currency_code ?? "",
                source_rate: sourceDelivery?.rate ?? 1,
                unit_price: convertedUnitPrice,
                ...recalcLineAmounts({ ...item, unit_price: convertedUnitPrice }),
              }
            })

            const sourceSubtotal = (selectedDeliveries || []).reduce((sum, sourceDelivery) => {
              const deliveryItems = items.filter((item) => item.source_voucher_id === sourceDelivery.id)
              const deliverySubtotal = deliveryItems.reduce((deliverySum, item) => {
                const unitPrice = Number(item.unit_price || 0)
                const quantity = Number(item.quantity || 0)
                return deliverySum + unitPrice * quantity
              }, 0)
              return sum + deliverySubtotal
            }, 0)

            const computedDiscountPercent = sourceSubtotal > 0
              ? Math.min(100, Math.max(0, (selectedDeliveries || []).reduce((sum, sourceDelivery) => {
                  const discountValue = Number(sourceDelivery.discount_value || 0)
                  if (!discountValue) return sum
                  const deliveryItems = items.filter((item) => item.source_voucher_id === sourceDelivery.id)
                  const deliverySubtotal = deliveryItems.reduce((deliverySum, item) => {
                    const unitPrice = Number(item.unit_price || 0)
                    const quantity = Number(item.quantity || 0)
                    return deliverySum + unitPrice * quantity
                  }, 0)
                  if (!deliverySubtotal) return sum
                  const equivalentPercent = sourceDelivery.discount_type === "amount"
                    ? (discountValue / deliverySubtotal) * 100
                    : discountValue
                  return sum + (deliverySubtotal * equivalentPercent)
                }, 0) / sourceSubtotal))
              : 0

            onFormChange("account_id", customer.id)
            onFormChange("customer_name", customer.name || "")
            onFormChange("invoice_source_type", 2)
            onFormChange("source_voucher_id" as keyof SalesDeliveryRecord, selectedDeliveries?.[0]?.id ?? delivery.id)
            onFormChange("source_voucher_type" as keyof SalesDeliveryRecord, selectedDeliveries?.[0]?.vch_type ?? delivery.vch_type)
            onFormChange("discount_type", "percentage")
            onFormChange("discount_value", Number(computedDiscountPercent.toFixed(2)))
            onItemsChange(convertedItems)
          }}
        />

        {(isFromConsignment || isConsignmentReturn) && (
          <ConsignmentPickerDialog
            open={consignmentPickerOpen}
            forType={isConsignmentReturn ? 15 : 12}
            branchId={form.branch_id}
            salesmen={salesmen}
            defaultSalesmanId={form.salesman_id}
            onOpenChange={(open) => {
              setConsignmentPickerOpen(open)
              // فاتورة بلا أسطر من ارسالية: الرجوع لفاتورة عادية عند الإلغاء
              if (!open && isFromConsignment && !itemsRef.current.some((row) => Number(row.delivery_item_id) > 0)) handleInvoiceSourceTypeChange(1)
            }}
            onSelect={(header, lines) => { void applyConsignment(header, lines) }}
          />
        )}

        <InvoiceFromOrderPopup
          open={invoiceFromOrderOpen}
          onOpenChange={(open) => {
            setInvoiceFromOrderOpen(open)
          }}
          voucherType={voucherType}
          branchId={form.branch_id}
          onCancel={() => {
            handleInvoiceSourceTypeChange(1)
          }}
          onSelect={(order, customer, items, selectedOrders) => {
            const invoiceRate = Number(form.rate || 1)
            const convertedItems = items.map((item) => {
              const unitPrice = Number(item.unit_price || 0)
              const itemSourceRate = Number(item.source_rate || 1)
              const convertedUnitPrice = itemSourceRate && invoiceRate ? roundAmount(unitPrice * itemSourceRate / invoiceRate) : unitPrice
              return {
                ...item,
                source_voucher_id: item.source_voucher_id || order.id,
                source_voucher_type: item.source_voucher_type ?? 3,
                source_currency_id: item.source_currency_id ?? order.currency_id ?? null,
                source_currency_code: item.source_currency_code || order.currency_code || "",
                source_rate: item.source_rate ?? order.exchange_rate ?? 1,
                unit_price: convertedUnitPrice,
                ...recalcLineAmounts({ ...item, unit_price: convertedUnitPrice }),
              }
            })

            const sourceSubtotal = items.reduce((sum, item) => {
              const quantity = Number(item.quantity || 0)
              const price = Number(item.unit_price || 0)
              return sum + quantity * price
            }, 0)
            const computedDiscountPercent = sourceSubtotal > 0
              ? Math.min(100, Math.max(0, selectedOrders.reduce((sum, selectedOrder) => {
                  const discountValue = Number(selectedOrder.discount_amount || 0)
                  if (!discountValue) return sum
                  const equivalentPercent = selectedOrder.discount_type === "amount"
                    ? (discountValue / sourceSubtotal) * 100
                    : discountValue
                  return sum + equivalentPercent
                }, 0)))
              : 0

            onFormChange("account_id", customer.id)
            onFormChange("customer_name", customer.name || "")
            onFormChange("invoice_source_type", 3)
            onFormChange("source_voucher_id" as keyof SalesDeliveryRecord, order.id)
            onFormChange("source_voucher_type" as keyof SalesDeliveryRecord, 3)
            onFormChange("discount_type", "percentage")
            onFormChange("discount_value", Number(computedDiscountPercent.toFixed(2)))
            onItemsChange(convertedItems)
          }}
        />

        <ItemExpiryDatePicker
          open={expiryLotPickerOpen}
          productId={expiryLotPickerRow !== null ? itemsRef.current[expiryLotPickerRow]?.product_id ?? null : null}
          productCode={expiryLotPickerRow !== null ? itemsRef.current[expiryLotPickerRow]?.product_code || "" : ""}
          productName={expiryLotPickerRow !== null ? itemsRef.current[expiryLotPickerRow]?.product_name || "" : ""}
          requiredQuantity={expiryLotPickerQuantity}
          unitName={expiryLotPickerRow !== null ? itemsRef.current[expiryLotPickerRow]?.unit || "" : ""}
          toMainQty={
            expiryLotPickerRow !== null
              ? itemsRef.current[expiryLotPickerRow]?.units?.find((u) => u.unit_name === itemsRef.current[expiryLotPickerRow!]?.unit)?.to_main_qnty ?? 1
              : 1
          }
          warehouseName={expiryLotPickerRow !== null ? itemsRef.current[expiryLotPickerRow]?.warehouse_name || "" : ""}
          warehouseId={expiryLotPickerRow !== null ? itemsRef.current[expiryLotPickerRow]?.warehouse_id ?? null : null}
          hasBatch={expiryLotPickerRow !== null ? Boolean(itemsRef.current[expiryLotPickerRow]?.has_batch) : false}
          reservedByLot={expiryLotPickerReservedByLot}
          onConfirm={(allocations) => {
            if (expiryLotPickerRow !== null) applyExpiryAllocations(expiryLotPickerRow, allocations)
            popupHasClosed()
            setExpiryLotPickerOpen(false)
            setExpiryLotPickerRow(null)
            setExpiryLotPickerReservedByLot({})
          }}
          onCancel={() => {
            if (expiryLotPickerRow !== null) {
              const row = expiryLotPickerRow
              const currentRow = itemsRef.current[row]
              const quantityField = expiryLotPickerQuantityFieldRef.current
              const clearedQuantity =
                quantityField === "bonus_quantity" ? { bonus_quantity: null } : { quantity: null }
              patchItemRow(row, {
                ...clearedQuantity,
                ...recalcLineAmounts({ ...currentRow, ...clearedQuantity }),
              })
              pendingFocusRef.current = { row, col: quantityField }
            }
            popupHasClosed()
            setExpiryLotPickerOpen(false)
            setExpiryLotPickerRow(null)
            setExpiryLotPickerReservedByLot({})
          }}
        />

        <MeasurementInputDialog
          open={measurementDialogOpen}
          onOpenChange={(open) => {
            setMeasurementDialogOpen(open)
            if (!open) {
              popupHasClosed()
              // نفس نمط AccountSearchDialog أدناه: إن أُغلِقت النافذة بعد تأكيد فقد ضبط onConfirm
              // pendingFocusRef فعلاً (لعمود "unit_price") — استرجاع تركيز افتراضي هنا كان يتسابق
              // معه ويُعيد التركيز أحياناً لعمود "quantity" خطأً. يُطبَّق فقط إن أُغلِقت دون تأكيد.
              if (!pendingFocusRef.current) {
                restoreGridFocus(measurementDialogRow !== null ? { row: measurementDialogRow, col: "quantity" } : null)
              }
            }
          }}
          measurmentId={measurementDialogRow !== null ? Number(itemsRef.current[measurementDialogRow]?.measurment_id || 1) : 1}
          productName={measurementDialogRow !== null ? itemsRef.current[measurementDialogRow]?.product_name : undefined}
          initialValues={
            measurementDialogRow !== null
              ? {
                  length: itemsRef.current[measurementDialogRow]?.length ?? null,
                  width: itemsRef.current[measurementDialogRow]?.width ?? null,
                  height: itemsRef.current[measurementDialogRow]?.height ?? null,
                  count: itemsRef.current[measurementDialogRow]?.count ?? null,
                }
              : undefined
          }
          productLength={measurementDialogRow !== null ? itemsRef.current[measurementDialogRow]?.product_length : null}
          productWidth={measurementDialogRow !== null ? itemsRef.current[measurementDialogRow]?.product_width : null}
          productDensity={measurementDialogRow !== null ? itemsRef.current[measurementDialogRow]?.product_density : null}
          onConfirm={(values, quantity) => {
            if (measurementDialogRow === null) return
            const row = measurementDialogRow
            const patched = { ...itemsRef.current[row], ...values, quantity }
            patchItemRow(row, { ...values, quantity, ...recalcLineAmounts(patched) })
            pendingFocusRef.current = { row, col: "unit_price" }
          }}
        />

        <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
          <AlertDialogContent dir={appDir()} className="z-[10050] max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle>{tr("تأكيد الحذف")}</AlertDialogTitle>
              <AlertDialogDescription className="text-start">
                {form.status === 2 ? tr("السند مرحل، هل تريد إلغاءه منطقياً؟") : tr("هل تريد حذف هذا {0}؟", TITLE)}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2 sm:justify-start">
              <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={() => onDelete?.()}>{tr("تأكيد")}</AlertDialogAction>
              <AlertDialogCancel>{tr("إلغاء")}</AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <ConfirmDialogYesNo
          useAppDialog
          visible={showCurrencyRecalcConfirm}
          message={tr("تم تغيير عملة السند، هل تريد اعادة احتساب اسعار الاصناف؟")}
          onConfirm={async () => {
            setShowCurrencyRecalcConfirm(false)
            const newCurrencyId = pendingCurrencyIdRef.current
            pendingCurrencyIdRef.current = null
            const newRate = await applyCurrencyChange(newCurrencyId)
            rescaleItemPricesForRate(newRate)
          }}
          onCancel={async () => {
            setShowCurrencyRecalcConfirm(false)
            const newCurrencyId = pendingCurrencyIdRef.current
            pendingCurrencyIdRef.current = null
            await applyCurrencyChange(newCurrencyId)
          }}
        />

        <ConfirmDialogYesNo
          visible={showVatRestoreConfirm}
          message={tr("هل تريد اعادة نسبة الضريبة الى الافتراضية؟")}
          onConfirm={() => {
            setShowVatRestoreConfirm(false)
            onFormChange("vat_percent", resolveDefaultVatPercent?.(!!form.is_maqasa) ?? 0)
          }}
          onCancel={() => setShowVatRestoreConfirm(false)}
        />

        <VoucherSearchDialog
          open={voucherSearchOpen}
          onOpenChange={setVoucherSearchOpen}
          vchType={Number(voucherType)}
          title={TITLE}
          accountLabel={tr("العميل / المورد")}
          onSelect={(voucherId) => void openSearchedVoucher(voucherId)}
        />
        {/* نافذة التغييرات غير المحفوظة: نفس نافذة باقي الحركات (ConfirmDialogYesNo) */}
        <ConfirmDialogYesNo
          useAppDialog
          title={tr("حفظ التغييرات")}
          visible={showUnsavedConfirm}
          message={tr("تم تعديل البيانات، هل تريد الحفظ؟")}
          showBack
          onConfirm={() => {
            setShowUnsavedConfirm(false)
            void saveAndContinue("save")
          }}
          onCancel={() => {
            setShowUnsavedConfirm(false)
            const action = pendingActionRef.current
            pendingActionRef.current = null
            action?.()
          }}
          onBack={() => {
            setShowUnsavedConfirm(false)
            pendingActionRef.current = null
          }}
        />

        <PostVoucherDialog
          visible={postDialogOpen}
          isSaving={isSaving}
          onSelect={saveAndContinue}
          onCancel={() => {
            setPostDialogOpen(false)
          }}
        />

        {serialsRow !== null && itemsRef.current[serialsRow] && (
          <ItemSerialsDialog
            open
            onOpenChange={(open) => { if (!open) { setSerialsRow(null); popupHasClosed() } }}
            vchType={voucherType}
            voucherId={form.id > 0 ? form.id : null}
            productId={Number(itemsRef.current[serialsRow].product_id)}
            productName={itemsRef.current[serialsRow].product_name}
            storeId={Number((itemsRef.current[serialsRow] as any).warehouse_id ?? (itemsRef.current[serialsRow] as any).store_id) || null}
            storeName={(itemsRef.current[serialsRow] as any).warehouse_name || ""}
            required={requiredSerials(itemsRef.current[serialsRow])}
            value={itemsRef.current[serialsRow].serials || []}
            readOnly={isLocked}
            onSave={(serials) => patchItemRow(serialsRow, { serials })}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
