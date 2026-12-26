"use client"

import { tr, appDir } from "@/lib/i18n"
import NativeSelect from "@/components/common/native-select"
import { roundAmount } from "@/lib/decimals"
import { showAlert as showAlertDialog } from "@/components/ui/confirm-host"
import { useState, useEffect, useMemo, useRef } from "react"
import { useCustomerDefaultSalesman } from "@/lib/use-customer-default-salesman"
import { computeVoucherTax } from "@/lib/item-vat"
import { useItemVatRates } from "@/lib/use-item-vat-rates"
import {
  applyItemAmountAction,
  finiteItemNumber,
  guardItemAmountInput,
  handleItemAmountKeyDown,
  parseItemAmount,
  type AppliedItemAmountAction,
} from "@/lib/item-amount"
import { Button } from "@/components/ui/button"
import AccountBalanceField from "@/components/common/account-balance-field"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Separator } from "@/components/ui/separator"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import { ReportGenerator } from "@/components/ui/report-generator"
import { useRecordNavigation } from "@/hooks/use-record-navigation"
import TransactionBranchField from "@/components/common/transaction-branch-field"
import { useWorkspace } from "@/contexts/workspace-context"
import * as wjcCore from '@grapecity/wijmo';
import { Toast } from 'primereact/toast';
import { VoucherLinesImportDialog } from "@/components/import/voucher-lines-import";
import { FlexGrid } from '@grapecity/wijmo.react.grid';
import {
  Plus,
  Trash2,
  Search,
  Calculator,
  User,
  Package,
  FileText,
  Percent,
  MessageSquare,
  TrendingUp,
  Currency,
  Printer,
  CheckCircle2,
} from "lucide-react"
import { loadVoucherPrintSettings, printVoucher, printVoucherWithSettings } from "@/lib/voucher-print/print"
import { armVoucherWhatsApp } from "@/lib/voucher-print/whatsapp-share"
import type { PrintDocument } from "@/lib/voucher-print/document"
import { settingEnabled } from "@/lib/item-vat"
import { useDocumentSettings } from "@/hooks/use-document-settings"
import { requestProductVariant } from "@/components/products/product-variant-service"
import { useAuth } from "@/components/auth/auth-context"
import { LotSelector } from "@/components/inventory/lot-selector"
import ProductSearchPopup from "../products/ProductSearchPopup"
import * as wjGrid from "@grapecity/wijmo.grid";
import DataGridView from "../common/DataGridView"
import Messages from "../common/Messages"
import { useVoucherPricingPermission, voucherPricingPermissionLabel } from "@/components/auth/transaction-access-gate"
import type { VoucherPricingAction } from "@/lib/transaction-permission-definitions"
import Util from "../common/Util"
import UnitsSearchPopup from "../products/UnitsSearchPopup"
import StoresSearchPopup from "../products/StoresSearchPopup"
import { adjustStock } from "@/lib/inventory"
import { maxLength } from "zod/v4"
import Dropdown from "../common/Dropdown"
import AccountSearchDialog, { type AccountItem } from "@/components/customer/account-search-dialog"
import { baseVariantName, normalizeVariantSelection, variantAddDelta, variantPriceChange } from "@/lib/variant-pricing"
import ProgressSpinner from "../ProgressSpinner/ProgressSpinner"
import OrderSearchPopup from "./OrderSearchPopup"
import ConfirmDialogYesNo from "../ui/ConfirmDialogYesNo"
import MeasurementInputDialog from "@/components/common/MeasurementInputDialog"
import { stat } from "fs"
import { set } from "date-fns"
import React from "react"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { screenHotkeysAllowed } from "@/lib/hotkeys"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { keepDialogOpenOnEscape } from "@/lib/dialog-escape"
import { logVoucherAudit } from "@/lib/audit-client"
import { SmsSendDialog } from "@/components/sms/sms-send-dialog"

const ORDER_ITEM_STATUS_OPTIONS = [
  { value: 1, label: tr("غير جاهز") },
  { value: 2, label: tr("جاهز") },
  { value: 3, label: tr("أرسلت جزئياً"), disabled: true },
  { value: 4, label: tr("أرسلت كلياً"), disabled: true },
  { value: 6, label: tr("مغلق") },
]
// "ملغي" (5) أُزيل من الحالات — يُعرض فقط لطلبية/سطر محفوظ سابقاً بهذه الحالة، ولا يمكن اختياره
const LEGACY_CANCELLED_STATUS = { value: 5, label: tr("ملغي"), disabled: true }
const ORDER_ITEM_STATUS_DISPLAY = [...ORDER_ITEM_STATUS_OPTIONS, LEGACY_CANCELLED_STATUS]
const InlineProductSearch = ({ onSelect, onClose, products }: any) => {
  const [searchTerm, setSearchTerm] = useState("")

  const safeProducts = Array.isArray(products) ? products : []

  const filteredProducts = safeProducts.filter(
    (product: any) =>
      product.product_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      product.product_code?.toLowerCase().includes(searchTerm.toLowerCase()),
  )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
      <div className="bg-white p-4 rounded-lg shadow-lg max-w-md w-full">
        <h3 className="text-lg font-semibold mb-4">{tr("بحث المنتجات")}</h3>
        <input
          type="text"
          placeholder={tr("ابحث عن منتج...")}
          className="mb-4 p-2 border rounded w-full text-start"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          dir={appDir()}
        />
        <div className="space-y-2 max-h-60 overflow-y-auto">
          {filteredProducts.map((product: any) => (
            <button
              key={product.id}
              onClick={() => onSelect(product)}
              className="block w-full text-start p-2 hover:bg-gray-100 rounded"
            >
              <div className="font-medium">{product.product_name}</div>
              <div className="text-sm text-gray-500">
                {product.product_code} - {product.main_unit} - {product.selling_price || product.last_purchase_price}
                {tr("ر.س")}
              </div>
            </button>
          ))}
          {filteredProducts.length === 0 && <div className="text-center text-gray-500 py-4">{tr("لا توجد نتائج")}</div>}
        </div>
        <div className="flex justify-end mt-4">
          <Button variant="outline" onClick={onClose}>
            {tr("إغلاق")}
          </Button>
        </div>
      </div>
    </div>
  )
}

interface SalesOrder {
  id: number
  order_number: string
  order_date: string
  customer_name: string
  customer_id: number
  order_status: number
  order_status2: number
  financial_status: string
  total_amount: number
  salesman: string
  delivery_date: string
  workflow_sequence_id: number
  currency_id: number
  exchange_rate: number
  notes: string
  created_at: string
  updated_at: string
  printed: number
  is_exported: number
  items?: OrderItem[] // Assuming order items are nested
}

interface UnifiedSalesOrderProps {
  order?: any // Assuming 'order' is the data for an existing order
  allOrders?: SalesOrder[] // إضافة prop جديد لجميع الطلبيات
  onOrderSaved?: (data: any) => void
  onCancel?: () => void
  setEditingOrder?: (order: any | null) => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  vch_type?: number
  fromSearch?: boolean
}

interface Customer {
  id: number
  customer_code: string
  customer_name: string
  email?: string
  mobile1?: string
  address?: string
  tax_number?: string
  credit_limit?: number
  payment_terms?: string
}
interface Unit {
  unit_id: string;
  unit_name: string;
  price: number;
  barcode: string;
  to_main_qnty: number;
}
interface Product {
  id: number
  product_code: string
  product_name?: string
  barcode?: string
  name: string
  transaction_notes?: string
  main_unit: string
  last_purchase_price: number
  selling_price?: number
  current_stock: number
  first_barcode?: string
  units?: []
}

interface OrderItem {
  ser: number,
  id: string
  product_id: number | null
  product_code: string
  product_name: string
  barcode: string
  warehouse: string
  quantity: number
  bonus_quantity: number
  unit: string
  unit_price: number
  discount_percentage: number
  discount_amount: number
  vat_percent: number
  vat_amount: number
  total_price: number
  expiry_date: string
  batch_number: string
  notes: string
  attributes?: Array<{ name: string; values: string[]; value_images?: Record<string, string | null> }>
  selected_attributes?: Record<string, string>
  attribute_summary?: string
  // New fields for lot selection
  lot_id?: number | null
  lotAllocations?: any[] // To store detailed lot allocations
}

interface OrderFormData {
  id?: number
  branch_id?: number | null
  order_number: string | null
  order_date: string | null
  invoice_number: string | null
  reference_number: string | null
  customer_id: number | null
  customer_name: string | null
  customer_code: string | null
  customer_address: string | null
  customer_tax_number: string | null
  salesman: string | null
  sales_representative: string | null
  currency_id: number
  currency_name: string
  exchange_rate: number
  payment_terms: string | null
  delivery_date: string | null
  delivery_address: string | null
  delivery_notes: string | null
  order_status: number
  financial_status: string
  order_decision: number,
  order_status2: number
  source: string
  general_notes: string | null
  internal_notes: string | null
  discount_type: string
  discount_amount: number
  vat_percent: number
  vat_amount: number
  shipping_cost: number
  other_charges: number
  total_before_discount: number
  total_after_discount: number
  total_tax: number
  grand_total: number
  // New fields from updates
  customer_number?: string | null
  customer_phone?: string | null
  order_source: string,
  vch_book: string
  received_by?: string | null,
  customer_order_no?: string | null,
  printed: number | null,
  is_exported: number | null,

}

const initialFormData: OrderFormData = {
  id: 0,
  branch_id: null,
  order_number: "",
  order_date: new Date().toISOString().split("T")[0],
  invoice_number: "",
  reference_number: "",
  customer_id: 0,
  customer_name: "",
  customer_code: "",
  customer_address: "",
  customer_tax_number: "",
  salesman: "-1",
  sales_representative: "",
  currency_id: 1,
  currency_name: "",
  exchange_rate: 1.0,
  payment_terms: "نقدي",
  delivery_date: new Date().toISOString().split("T")[0],
  delivery_address: "",
  delivery_notes: "",
  order_status: 1,
  order_status2: 1,
  financial_status: "unpaid",
  order_decision: 1,
  source: "مباشر",
  general_notes: "",
  internal_notes: "",
  discount_type: "percentage",
  discount_amount: 0,
  vat_percent: 0,
  vat_amount: 0,
  shipping_cost: 0,
  other_charges: 0,
  total_before_discount: 0,
  total_after_discount: 0,
  total_tax: 0,
  grand_total: 0,
  // New fields from updates
  customer_number: "",
  customer_phone: "",
  order_source: "manual",
  vch_book: "",
  received_by: "",
  customer_order_no: "",
  printed: 0,
  is_exported: 0,
}


function UnifiedSalesOrder({
  order,
  allOrders = [],
  onOrderSaved,
  onCancel,
  setEditingOrder,
  open = true,
  onOpenChange,
  vch_type,
  fromSearch = false,
}: UnifiedSalesOrderProps) {
  const workspaceTabActive = useWorkspaceTabActive()
  const { activeBranchId, user } = useAuth()
  const { fullscreenEnabled } = useWorkspace()
  const {
    settings,
    loading: settingsLoading,
    isFieldVisible,
    getFieldDisplayName,
    getVisibleFields,
  } = useDocumentSettings("sales-order")

  const [state, setState] = useState({
    isSubmitting: false,
    customers: [] as Customer[],
    products: [] as Product[],
    formData: order ? { ...initialFormData, ...order } : initialFormData,
    FormDataBackup: null as OrderFormData | null,
    customerSearch: "",
    productSearch: "",
    showCustomerDropdown: false,
    showProductDropdown: false,
    activeTab: "items", // Changed default tab to items for faster data entry
    // New state from updates
    showCustomerSearch: false,
    showProductSearch: false,
    activeItemId: null as string | null,
    showLotSelector: false,
    selectedProductForLots: null as any,
    selectedItemIdForLots: null as string | null,
    // new state for navigation
    currentRecordId: order?.id || null,
    totalRecords: allOrders?.length || 0,
    isSaving: false,
    isDeleting: false,
    // أسطر النموذج القديم (قبل جدول DataGridView) — ما زالت تقرؤها دوال الدفعات/الأصناف القديمة
    orderItems: [] as any[],
  })
  const isSaving = useRef(false)
  const isHandlingSave = useRef(false)
  const isDeleting = useRef(false)
  const lastVchBook = useRef<string | null>(null)
  const [defaultItemWarehouseId, setDefaultItemWarehouseId] = useState<number | null>(null)
  const defaultItemWarehouseIdRef = useRef<number | null>(null)
  defaultItemWarehouseIdRef.current = defaultItemWarehouseId
  const defaultVatPercentRef = useRef<number>(0)
  const doHotKeys = useRef(true)
  const amountEditSnapshotRef = useRef<{ grid: any; row: number; value: any } | null>(null)
  const amountVatAdjustmentRef = useRef(new Map<number, AppliedItemAmountAction>())
  useEffect(() => {
    amountVatAdjustmentRef.current.clear()
  }, [state.formData.id, state.formData.vch_code])
  const toast = useRef<Toast | null>(null);
  const message = useRef<any>(null);
  // صلاحيات تسعير الطلبية (VOUCHER_PRICING_ACTIONS): تعديل السعر/المبلغ، خصم الصنف، الخصم العام، نسبة الضريبة
  const canPricing = useVoucherPricingPermission(Number(vch_type) || 1)
  const denyPricing = (action: VoucherPricingAction) => Util.showErrorMessage(message, tr("لا توجد لديك صلاحية {0}", voucherPricingPermissionLabel(Number(vch_type) || 1, action)))
  // رسالة SMS للعميل (lib/sms.ts)
  const [smsOpen, setSmsOpen] = useState(false)
  const [loading, setLoading] = useState(false);
  const setFromExcelRef = useRef(false);
  const appendItemsRef = useRef(false);
  const priceCategoryIdRef = useRef(1)
  const [definitions, setDefinitions] = useState({
    categories: [] as Array<{ id: number; group_name: string }>,
    suppliers: [] as Array<{ id: number; name: string; code?: string }>,
    warehouses: [] as Array<{ id: number; warehouse_name: string }>,
    units: [] as Array<{ id: number; unit_name: string }>,
    currencies: [] as Array<{ id: number; currency_name: string }>,
    price_category: [] as Array<{ id: number; name: string }>,
    product_category: [] as Array<{ id: number; name: string }>,
  })
  const definitionsRef = useRef({
    categories: [] as Array<{ id: number; group_name: string }>,
    suppliers: [] as Array<{ id: number; name: string; code?: string }>,
    warehouses: [] as Array<{ id: number; code: string, warehouse_name: string }>,
    units: [] as Array<{ id: number; unit_name: string }>,
    currencies: [] as Array<{ currency_id: number; currency_name: string }>,
    price_category: [] as Array<{ id: number; name: string }>,
    product_category: [] as Array<{ id: number; name: string }>,
  });
  const [showReport, setShowReport] = useState(false)
  interface Salesman {
    id: number
    name: string
    department?: string
    is_active: boolean
  }
  type OrderStatus = {
    id: number;
    name: string;
  };
  const [salesmen, setSalesmen] = useState<Salesman[]>([])
  const [showItemSearch, setItemSearch] = useState(false)
  const searchTextRef = useRef("")
  const [showUnitsSearch, setUnitsSearch] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [orderStatusList, setOrderStatusList] = useState<OrderStatus[]>([]);
  const [orderStatus, setOrderStatus] = useState<OrderStatus | null>(null);
  const [voucherBooks, setVoucherBooks] = useState<{ id: number; name: string }[]>([]);
  const [selectedProductForUnits, setSelectedProductForUnits] = useState<Product | null>(null);
  const [showStoresSearch, setStoresSearch] = useState(false)
  const [showCustomerSearch, setShowCustomerSearch] = useState(false);
  const [showOrderSearch, setShowOrderSearch] = useState(false);
  // مرجع DataGridView (يكشف .flex = FlexGrid)
  const gridRef = useRef<any>(null);
  const fromBlurRef = useRef(false);
  const orderdateRef = useRef<HTMLInputElement>(null);
  const orderNumberRef = useRef<HTMLInputElement>(null);
  const customerNameRef = useRef<HTMLInputElement>(null);
  const referenceNumberRef = useRef<HTMLInputElement>(null);
  const [lastFilledRow, setLastFilledRow] = useState(null);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showAlert, setShowAlert] = useState(false);
  const [alertMessage, setAlertMessage] = useState("");
  const [nextFunction, setNextFunction] = useState<(() => void) | null>(null);
  const [showPrintRefConfirm, setShowPrintRefConfirm] = useState(false);
  // طباعة حسب المستودع (إعداد عام): زر يوزّع الأصناف على مستودعاتها ويطبع كل مجموعة على طابعة مستودعها
  const [printByWarehouseEnabled, setPrintByWarehouseEnabled] = useState(false)
  const [warehousesPrinted, setWarehousesPrinted] = useState(false)
  const [warehousePrinting, setWarehousePrinting] = useState(false)
  const [showWarehouseReprintConfirm, setShowWarehouseReprintConfirm] = useState(false)
  const [showDuplicateRefConfirm, setShowDuplicateRefConfirm] = useState(false);
  // تغيير العملة وفي الشبكة أصناف: يُسأل أولاً إن كان يجب إعادة احتساب الأسعار بسعر الصرف الجديد (كفاتورة المبيعات وسندات المخزون)
  const [pendingCurrencyChange, setPendingCurrencyChange] = useState<{ currency_id: number; currency_name: string; rate: number; oldRate: number } | null>(null);
  const applyOrderCurrencyChange = (change: { currency_id: number; currency_name: string; rate: number; oldRate: number }, recalcPrices: boolean) => {
    if (recalcPrices && change.rate && change.rate !== change.oldRate) {
      CollectionView.sourceCollection.forEach((row: any) => {
        if (!row?.product_id && !row?.id) return
        const price = Math.round(((Number(row.price) || 0) * change.oldRate / change.rate) * 1e6) / 1e6
        row.price = price
        row.price_incl_tax = calculateInclusivePrice(price, state.formData.vat_percent ?? 0)
        row.amount = price * Number(row.qnty || 0)
      })
      CollectionView.refresh()
    }
    setState((prev) => ({
      ...prev,
      formData: { ...prev.formData, currency_id: change.currency_id, currency_name: change.currency_name, exchange_rate: change.rate },
    }))
  };
  const [measurementDialogOpen, setMeasurementDialogOpen] = useState(false)
  const [measurementDialogRow, setMeasurementDialogRow] = useState<number | null>(null)
  const measurementConfirmedRef = useRef(false)
  const [isDuplicateRefConfirmed, setIsDuplicateRefConfirmed] = useState(false);
  const duplicateRefDismissedValueRef = useRef<string>("");
  const skipNextEnterRef = useRef(false)
  const suppressEnterUntilRef = useRef(0)
  const [data, setData] = useState<any[]>([{
    ser: 1,
    unit_id: 0,
    unit_name: '',
    units: [],
    name: '',
    discount: 0,
    batch: '',
    expiry_date: '1900-01-01',
    item_status: 1,
    barcode: '',
    id: 0,
    code: '',
    price: 0,
    price_incl_tax: 0,
    qnty: 0,
    bonus: 0,
    amount: 0,
    to_main_unit_qty: 0,
    store_id: 0,
    store_name: '',
    measurment_id: 1,
    product_length: null,
    product_width: null,
    product_density: null,
    length: null,
    width: null,
    height: null,
    count: null,
  }]);
  const [CollectionView] = useState(() => {
    const view = new wjcCore.CollectionView<any>(data)
    try {
      view.refreshOnEdit = false
    } catch {
      // Ignore older Wijmo builds that do not expose refreshOnEdit.
    }
    return view
  })
  const CollectionViewBackupRef = useRef(null as any);
  const createNewOrder = (): SalesOrder => ({
    id: 0,

    order_number: "",

    // keep ISO format for filtering/sorting
    order_date: new Date().toISOString(),

    customer_id: 0,
    customer_name: "",

    order_status: 1, // default: غير جاهزة
    order_status2: 1,
    financial_status: "pending",

    total_amount: 0,

    salesman: "",

    delivery_date: "",

    workflow_sequence_id: 0,

    currency_id: 1, // default currency id
    exchange_rate: 1,

    notes: "",

    printed: 0,
    is_exported: 0,

    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),

    items: [],
  });


  const {
    currentRecord,
    currentIndex,
    isNew,
    isLoading: navLoading,
    totalRecords: navTotalRecords,
    goToFirst,
    goToPrevious,
    goToNext,
    goToLast,
    createNew,
    saveRecord,
    deleteRecord,
    updateRecord,
    canSave,
    canDelete,
    isFirstRecord,
    isLastRecord,
  } = useRecordNavigation({
    data: allOrders,
    onSave: handleSaveOrder,
    onDelete: handleDeleteOrder,
    createNewRecord: createNewOrder,
  })

  // موضع الطلبية المفتوحة فعلاً: التنقل يتم من الخادم (/api/orders/navigation — ترتيب id تصاعدي) لا من مؤشر
  // useRecordNavigation، فكان العدّاد ثابتاً على «1/N» وأزرار الأول/السابق معطلة دائماً (وفي الطلبية الجديدة أيضاً).
  const orderIds = useMemo(() => (allOrders || []).map((order: any) => Number(order.id)).filter((id) => id > 0), [allOrders])
  const openOrderId = Number(state.formData?.id) || 0
  const isNewOrder = openOrderId <= 0
  // طلبية حُفظت للتو ولم تدخل قائمة الأب بعد تُحسب ضمن العدد
  const orderPosition = isNewOrder ? 0 : orderIds.filter((id) => id < openOrderId).length + 1
  const navTotal = Math.max(orderIds.length + (isNewOrder || orderIds.includes(openOrderId) ? 0 : 1), orderPosition)
  const atFirstOrder = !isNewOrder && !orderIds.some((id) => id < openOrderId)
  const atLastOrder = !isNewOrder && !orderIds.some((id) => id > openOrderId)

  /*useEffect(() => {
    setState((prev) => ({
      ...prev,
      totalRecords: allOrders?.length || 0,
      currentRecordId: currentRecord?.id || null,
    }))
  }, [currentRecord, allOrders])

  useEffect(() => {
    console.log("currentRecord ",currentRecord)
    if (currentRecord && currentRecord.id !== state.formData.id) {
      setState((prev) => ({
        ...prev,
        formData: { ...initialFormData, ...currentRecord },
        orderItems: currentRecord.items
          ? currentRecord.items.map((item: any) => ({
            ...initialOrderItem,
            ...item,
            id: item.id || Date.now().toString(),
          }))
          : [{ ...initialOrderItem, id: "1" }],
      }))
    }
  }, [currentRecord, state.formData.id])*/



  useEffect(() => {
    const { vch_book, id: formId } = state.formData;

    // Optional: only generate if vch_book has a value
    console.log("vch_book changed:", vch_book, "fromBlurRef:", fromBlurRef.current, "fromSearch:", fromSearch, "formId:", formId);
    
    // Check if voucher book changed on NEW order (id = 0)
    if (formId === 0 && vch_book != null && lastVchBook.current !== null && lastVchBook.current !== vch_book) {
      console.log("Voucher book changed from", lastVchBook.current, "to", vch_book, "for new order");
      
      // Reset order number to force regeneration with new voucher book
      setState((prev) => ({
        ...prev,
        formData: {
          ...prev.formData,
          order_number: "", // Reset order number
        }
      }));
      
      // Generate new order number with new voucher book
      fromBlurRef.current = false;
      generateOrderNumber(vch_book);
      
      // Set focus on date field
      setTimeout(() => {
        orderdateRef.current?.focus();
      }, 50);
    } else if (formId === 0 && vch_book != null && !fromBlurRef.current && !fromSearch) {
      // طلبية جديدة فقط: طلبية محفوظة تحتفظ برقمها (سابقاً كان تحميلها يستبدل رقمها بالرقم التالي فيُحفظ فوقها/يُنسخ خطأً)
      generateOrderNumber();
    }
    
    // Store current vch_book as last for future change detection
    if (vch_book != null) {
      lastVchBook.current = vch_book;
    }
    
    fromSearch = false
  }, [state.formData.vch_book, state.formData.id]);
  // تغيير الفرع لطلبية جديدة يعيد توليد رقمها (بادئة الطلبية + رمز الفرع + رمز الدفتر + التسلسل)
  const lastBranchRef = useRef(state.formData.branch_id)
  useEffect(() => {
    const { id: formId, branch_id: branchId, vch_book } = state.formData
    if (lastBranchRef.current === branchId) return
    lastBranchRef.current = branchId
    if (formId !== 0 || !branchId || vch_book == null) return
    void generateOrderNumber(vch_book)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.formData.branch_id])
  const currencies = [
    { code: "SAR", name: "ريال سعودي" },
    { code: "USD", name: "دولار أمريكي" },
    { code: "EUR", name: "يورو" },
    { code: "ILS", name: "شيكل إسرائيلي" },
  ]

  const paymentTerms = ["نقدي", "آجل 30 يوم", "آجل 60 يوم", "آجل 90 يوم", "تقسيط"]
  const priorities = ["عادي", "عاجل", "مستعجل جداً"]
  const sources = ["مباشر", "هاتف", "إيميل", "موقع إلكتروني", "تطبيق جوال"]
  const warehouses = ["المستودع الرئيسي", "مستودع فرعي 1", "مستودع فرعي 2"]

  useEffect(() => {
    if (order) {

    }
  }, [order])

  useEffect(() => {
    if (!open) return;
    const init = async () => {
      try {
        setLoading(true);

        // Wait for definitions to load (includes default voucher book)
        const definitions = await fetchDefinitions();
        const defaultBookName = definitions?.defaultVoucherBook ?? null;
        
        // Set order statuses
        setOrderStatusList([
          { id: 1, name: 'غير جاهز' },
          { id: 2, name: 'جاهز' },
          { id: 3, name: 'مرسلة جزئيا' },
          { id: 4, name: 'مرسلة كليا' },
          { id: 6, name: 'مغلق' }
        ]);

        // Initialize new record
        if (order?.id) {
          // طلبية موجودة: دفتر السندات يأتي من الطلبية نفسها (loadOrderData) — لا يُستبدَل بالافتراضي.
          loadOrderData("Byid", order.id)
          //fromSearch = false
        }
        else {
          // طلبية جديدة: يُضبَط دفتر السندات على الافتراضي الفعلي لصلاحيات المستخدم أولاً (يُمرَّر
          // صراحة لـreset_order بدل الاعتماد على "R" الثابتة القديمة أو قراءة state بعد setState
          // غير متزامن)، ثم يُولَّد رقم الطلبية بناءً عليه مباشرة بنفس اللفة — لا توليد أول بدفتر
          // خاطئ يليه توليد ثانٍ مصحَّح.
          reset_order(defaultBookName ?? undefined);
          if (Array.isArray(order?.items) && order.items.length) {
            const prefilledItems = order.items.map((item: any, index: number) => ({ ser: index + 1, id: Number(item.product_id), product_id: Number(item.product_id), code: item.product_code || "", name: item.product_name || "", product_name: item.product_name || "", barcode: item.barcode || "", qnty: Number(item.qnty ?? item.quantity ?? 0), bonus: 0, price: Number(item.unit_price || 0), price_incl_tax: Number(item.unit_price || 0), amount: Number(item.qnty ?? item.quantity ?? 0) * Number(item.unit_price || 0), unit_id: item.unit_id || 0, unit_name: item.unit_name || item.unit || "", units: [], store_id: Number(item.store_id || 0), store_name: item.store_name || "", item_status: 1, measurment_id: Number(item.measurment_id || 1), length: item.length == null ? null : Number(item.length), width: item.width == null ? null : Number(item.width), height: item.height == null ? null : Number(item.height), count: item.count == null ? null : Number(item.count), selected_attributes: item.selected_attributes || item.features || {}, attribute_summary: Object.values(item.selected_attributes || item.features || {}).join("، "), specifications: item.specifications || { product: item.features || {}, reviewed: true } }))
            CollectionView.sourceCollection.splice(0, CollectionView.sourceCollection.length, ...prefilledItems)
            CollectionView.refresh()
            setState((prev) => ({ ...prev, formData: { ...prev.formData, customer_id: Number(order.customer_id) || prev.formData.customer_id, customer_name: order.customer_name || prev.formData.customer_name, general_notes: order.general_notes || prev.formData.general_notes, reference_number: order.reference_number || prev.formData.reference_number }, activeTab: "items" }))
          }
        }
      } catch (error) {
        console.error("Failed to fetch definitions:", error);
      } finally {
        // Stop loading regardless of success/failure
        setLoading(false);
      }
    };

    init();

  }, [open]);

  const fetchDefinitions = async () => {
    const definitionsObj: any = {}
    const warehousesResponse = await fetch("/api/warehouses")
    if (warehousesResponse.ok) {
      const warehousesData = await warehousesResponse.json()
      definitionsObj.warehousesData = warehousesData
      definitionsRef.current.warehouses = warehousesData
      setDefinitions((prev) => ({ ...prev, warehouses: warehousesData }))
    }
    const currenciesResponse = await fetch("/api/exchange-rates")
    if (currenciesResponse.ok) {
      const currenciesData = await currenciesResponse.json()
      definitionsObj.currenciesData = currenciesData.rates
      definitionsRef.current.currencies = currenciesData.rates
      setDefinitions((prev) => ({ ...prev, currencies: currenciesData.rates }))
    }

    // Load default system settings for tax rate
    const systemResponse = await fetch("/api/settings/system")
    if (systemResponse.ok) {
      const systemData = await systemResponse.json()
      defaultVatPercentRef.current = Number(systemData?.tax_rate) || 0
      setPrintByWarehouseEnabled(settingEnabled(systemData?.print_order_by_warehouse ?? systemData?.settings?.print_order_by_warehouse))
    }

    if (user?.id) {
      try {
        const warehouseDefaultsUrl = `/api/settings/user-warehouse-defaults?user_id=${encodeURIComponent(user.id)}`
        const defaultsResponse = await fetch(warehouseDefaultsUrl)
        if (defaultsResponse.ok) {
          const defaultsData = await defaultsResponse.json()
          setDefaultItemWarehouseId(defaultsData?.default_item_warehouse_id ?? null)
        } else {
          setDefaultItemWarehouseId(null)
        }
      } catch (error) {
        console.error("Failed to load user default warehouse:", error)
        setDefaultItemWarehouseId(null)
      }
    }

    // Price categories
    const pricesResponse = await fetch("/api/pricecategory")
    if (pricesResponse.ok) {
      const pricesData = await pricesResponse.json()
      definitionsObj.pricesData = pricesData
      definitionsRef.current.price_category = pricesData
      setDefinitions((prev) => ({ ...prev, price_category: pricesData }))
    }
    const salesmanResponse = await fetch("/api/salesmen");
    if (salesmanResponse.ok) {
      const json = await salesmanResponse.json();
      setSalesmen(Array.isArray(json.data) ? json.data : []);
    }

    // Fetch default voucher book
    // دفتر السندات: يُجلَب فعلياً من voucher_book_user_permissions_tbl،
    // مقيّداً بنوع السند (1=طلبية مبيعات، 2=طلبية مشتريات — voucher_types_tbl).
    let defaultBookName: string | null = null;
    try {
      const booksRes = await fetch(
        `/api/receipts/voucher-books?vch_type=${vch_type ?? 1}${user?.id ? `&user_id=${encodeURIComponent(user.id)}` : ""}`,
      );
      if (booksRes.ok) {
        const booksData = await booksRes.json();
        const books = Array.isArray(booksData?.books) ? booksData.books : [];
        setVoucherBooks(books);
        definitionsObj.defaultVoucherBook = books.find((b: any) => b.id === booksData?.default_book_id)?.name ?? books[0]?.name ?? null;
        defaultBookName = definitionsObj.defaultVoucherBook;
      }
    } catch (error) {
      console.error("Failed to fetch voucher books:", error);
    }

    return { ...definitionsObj, defaultVoucherBook: defaultBookName }
  }
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => { if (!workspaceTabActive.current) return;
      // F2 for customer search
      if (e.key === "F2" && !e.ctrlKey && !e.altKey && screenHotkeysAllowed()) {
        e.preventDefault()
        setState((prev) => ({ ...prev, showCustomerSearch: true }))
      }
      // F3/Ctrl+S حفظ، F9 حذف، F4 نسخ، F5 جديد، Ctrl+P طباعة: UniversalToolbar (lib/hotkeys.ts)
      // Escape to close search
      if (e.key === "Escape") {
        setState((prev) => ({
          ...prev,
          showCustomerSearch: false,
          showProductSearch: false,
          activeItemId: null,
          showLotSelector: false,
        }))
      }
    }

    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [state.showCustomerSearch, state.showProductSearch, state.activeItemId, state.showLotSelector])

  const fetchCustomers = async () => {
    try {
      console.log("[v0] Calling customers API...")
      const response = await fetch("/api/orders/customers")
      console.log("[v0] Customers API response status:", response.status)

      if (response.ok) {
        const data = await response.json()
        console.log("[v0] Customers data received:", data.length, "records")
        console.log("[v0] First customer:", data[0])
        setState((prev) => ({ ...prev, customers: Array.isArray(data) ? data : [] }))
      } else {
        console.error("[v0] Customers API failed with status:", response.status)
      }
    } catch (error) {
      console.error("[v0] Error fetching customers:", error)
    }
  }

  const fetchProducts = async () => {
    try {
      console.log("[v0] Calling products API...")
      const response = await fetch("/api/inventory/products")
      console.log("[v0] Products API response status:", response.status)

      if (response.ok) {
        const data = await response.json()
        console.log("[v0] Products data received:", data.length, "records")
        setState((prev) => ({ ...prev, products: Array.isArray(data) ? data : [] }))
      } else {
        console.error("[v0] Products API failed with status:", response.status)
      }
    } catch (error) {
      console.error("[v0] Error fetching products:", error)
    }
  }

  // vchBookOverride: يُستخدَم عندما يُستدعى التوليد مباشرة بعد ضبط دفتر السندات ببرمجية (setState)
  // بنفس اللفة التزامنية — state.formData.vch_book بالذاكرة المحلية لا يعكس تحديث setState الأخير
  // بعد (تحديثات React غير متزامنة)، فتُمرَّر القيمة الفعلية صراحة بدل قراءتها من state القديم.
  const generateOrderNumber = async (vchBookOverride?: string) => {
    try {
      const vchBook = vchBookOverride ?? state.formData.vch_book ?? "0";
      const response = await fetch(
        `/api/orders/generate-number?vch_book=${encodeURIComponent(vchBook)}&vch_type=${encodeURIComponent(vch_type ?? 1)}${state.formData.branch_id ? `&branch_id=${state.formData.branch_id}` : ""}`
      );

      if (!response.ok) {
        throw new Error("Failed to generate order number");
      }

      const data = await response.json();

      console.log("[Order number generation]:", data);

      // Manual numbering
      if (data.autoNumbering === false) {
        setState((prev) => ({
          ...prev,
          formData: { ...prev.formData, order_number: "" },
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        formData: { ...prev.formData, order_number: data.orderNumber },
      }));
      return data.orderNumber
    } catch (error) {
      console.error("Error generating order number:", error);

      // Fallback
      const now = new Date();
      const lastSeven = now.getTime().toString().slice(-7).padStart(7, "0");

      setState((prev) => ({
        ...prev,
        formData: { ...prev.formData, order_number: `O${lastSeven}` },
      }));
    }
  };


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
  const handleReferenceNumberBlur = async () => {
    const refNum = state.formData.reference_number?.trim();

    // Skip check if reference number is empty
    if (!refNum) return;

    try {
      // Build query params based on whether it's purchase or sale order
      const params = new URLSearchParams({
        reference_number: refNum,
        order_id: state.formData.id?.toString() || "0", // Exclude current order
        is_purchase: vch_type === 2 ? "true" : "false",
      });

      // Add customer filter if it's a purchase order
      if (vch_type === 2 && state.formData.customer_id) {
        params.append("customer_id", state.formData.customer_id.toString());
      }

      const response = await fetch(`/api/orders/check-reference-duplicate?${params.toString()}`);
      const data = await response.json();

      if (
        data.exists &&
        !isDuplicateRefConfirmed &&
        duplicateRefDismissedValueRef.current !== refNum
      ) {
        // Show confirmation dialog for duplicate
        popupHasCalled();
        setShowDuplicateRefConfirm(true);
      }
    } catch (error) {
      console.error("Error checking reference number:", error);
    }
  };

  const handleOrderCodeBlur = async () => {
    const raw = (state.formData.order_number || "").trim();
    if (!raw) return;

    try {
      await loadOrderData('ByCode', undefined, raw, false);
    } catch (error) {
      console.error("Error resolving order code:", error);
      Util.showErrorMessage(message, tr("حدث خطأ أثناء التحقق من رقم الطلبية"));
    }
  };


  const getCurrencyRate = async (
    currencyId: number,
    rateDate?: string
  ): Promise<number> => {
    // ✅ Base currency
    if (currencyId === 1) return 1;

    try {
      const params = new URLSearchParams({
        currency_id: String(currencyId),
      });

      if (rateDate) {
        params.append("rate_date", rateDate);
      }

      const res = await fetch(`/api/exchangeRateByCurrency?${params.toString()}`);

      if (!res.ok) {
        console.error("Failed to fetch currency rate");
        return 1;
      }

      const data = await res.json();
      return Number(data.rate ?? 1);
    } catch (error) {
      console.error("Currency rate error:", error);
      return 1;
    }
  };


  const deleteCurrentRow = async () => {

    const grid = gridRef.current?.flex;
    const selectedIndex = grid?.selection?.row;
    const selectedItem = CollectionView.sourceCollection[selectedIndex] as any;

    // بند مرتبط بمخطط سير عمل تتبع طلبيات (workflow_id يُضبط تلقائياً عند حفظ الطلبية) لا يجوز
    // حذفه من السطر — حذفه يترك مهمة/مراحل "لوحة تتبع الطلبيات" يتيمة بلا بند طلبية أصلي تتبعه.
    if (selectedItem?.workflow_id) {
      toast.current?.show({
        severity: 'error',
        summary: tr("تعذر الحذف"),
        detail: tr("الصنف - {0} مرتبط بمخطط سير عمل - {1} لا يمكن حذف الصنف", selectedItem.name || selectedItem.product_name || '', selectedItem.workflow_name || ''),
        life: 4000
      });
      return;
    }

    CollectionView.sourceCollection.splice(selectedIndex, 1);
    CollectionView.refresh();

    if (CollectionView.items.length === 0) {
      CollectionView.sourceCollection.push({ ser: 1 });
      CollectionView.refresh();
    }
    CollectionView.sourceCollection.forEach((item, index) => {
      item.ser = index + 1;
    });
    try {
      grid?.refresh?.();
    } catch {
      // Ignore stale grid refreshes after the app resumes or the control is recreated.
    }

    setTimeout(async () => {
      const lastRowIndex = CollectionView.items.length - 1;
      const itemNoColIndex = grid.columns.findIndex((col: wjGrid.Column) => col.binding === 'code');
      if (lastRowIndex >= 0 && itemNoColIndex >= 0) {
        grid.select(new wjGrid.CellRange(lastRowIndex, itemNoColIndex));
      }
    }, 10);
  }




  const FillItem = async (items: any[]) => {
    // Prevent edits if batch is frozen
    const grid = gridRef.current?.flex;
    if (!grid) return;

    const selectedItems = Array.isArray(items) ? items.filter(Boolean) : items ? [items] : [];
    if (selectedItems.length === 0) return;

    try {
      await FillItemInner(selectedItems, grid);
    } catch (error: any) {
      // استثناء غير معالَج هنا سابقاً (كخطأ شبكة عند جلب وحدات الصنف) كان يهرب كـ unhandled promise
      // rejection بعد إغلاق نافذة البحث أصلاً — يظهر للمستخدم كأن التطبيق "تعطّل" رغم أن الإضافة قد
      // تكون جزئية. الآن يُلتَقط ويُعرَض كتنبيه بدل ذلك.
      console.error("Error adding product to order:", error);
      toast.current?.show({
        severity: "error",
        summary: tr("تعذّرت إضافة الصنف"),
        detail: error?.message || tr("حدث خطأ غير متوقع أثناء إضافة الصنف"),
        life: 4000,
      });
    }
  };

  const FillItemInner = async (items: any[], grid: wjGrid.FlexGrid) => {
    const resolveProductStore = (product: any) => {
      const productStoreId = product?.default_store ? Number(product.default_store) : product?.store_id ? Number(product.store_id) : 0;
      const userWarehouseId = Number(defaultItemWarehouseIdRef.current ?? 0) || 0;
      const resolvedStoreId = productStoreId > 0 ? productStoreId : userWarehouseId > 0 ? userWarehouseId : definitionsRef.current?.warehouses?.[0]?.id ?? 0;
      const resolvedStoreName =
        (productStoreId > 0
          ? product.default_store_name || product.store_name
          : userWarehouseId > 0
          ? definitionsRef.current?.warehouses?.find((warehouse: any) => warehouse.id === userWarehouseId)?.warehouse_name
          : undefined) ||
        product.store_name ||
        product.default_store_name ||
        definitionsRef.current?.warehouses?.find((warehouse: any) => warehouse.id === resolvedStoreId)?.warehouse_name ||
        definitionsRef.current?.warehouses?.[0]?.warehouse_name ||
        "";

      return {
        store_id: resolvedStoreId,
        store_name: resolvedStoreName,
      };
    };

    let selectedIndexL = grid?.selection?.row;
    const lastRowIndex = CollectionView.items.length - 1;
    if (setFromExcelRef.current) {
      selectedIndexL = lastRowIndex;
    }
    // إضافة تلقائية (أصناف نموذج العميل): تبدأ من أول سطر فارغ في النهاية — لا تستبدل أي سطر قائم
    if (appendItemsRef.current) {
      let firstEmpty = CollectionView.items.length;
      for (let k = CollectionView.items.length - 1; k >= 0 && !CollectionView.items[k]?.id; k--) firstEmpty = k;
      selectedIndexL = firstEmpty;
    }
    for (let i = 0; i < items.length; i++) {
      let ii = items[i];
      if (ii.transaction_notes?.trim()) {
        toast.current?.show({ severity: "info", summary: tr("ملاحظات الصنف"), detail: ii.transaction_notes, life: 5000 });
      }
      console.log("ii ", ii)
      const index = selectedIndexL + i; // new row index
      let item: any = CollectionView.items[index];

      const response = await fetch(`/api/products/${ii.id}/units`);
      if (!response.ok) throw new Error("Failed to fetch units");
      const units: Unit[] = await response.json();
      // طلبية المشتريات: الوحدة المختارة في نافذة البحث (افتراضياً وحدة الشراء في تعريف الصنف) بدل الوحدة الأولى
      if (vch_type === 2 && !setFromExcelRef.current && ii.selected_unit?.unit_id) {
        const unit = ii.selected_unit;
        ii = { ...ii, unit_id: unit.unit_id, unit_name: unit.unit_name, first_unit: unit.unit_name, main_unit: unit.unit_name, to_main_unit_qty: Number(unit.to_main_qnty) || 1, price: Number(unit.price) > 0 ? Number(unit.price) : ii.price };
      }

      // Validate price
      const resolvedStore = resolveProductStore(ii);
      // 2026-11-24: قيمة متغير مختارة من نافذة البحث (المتغيرات والخصائص) ⇐ يُضاف فرق سعرها بفئة سعر الطلبية
      const variantAttributes = (ii.selected_attributes || {}) as Record<string, string>;
      const variantDelta = setFromExcelRef.current ? 0 : (vch_type === 2 ? (ii.selected_attributes && Object.keys(ii.selected_attributes).length ? await variantPriceChange(Number(ii.product_id || ii.id), {}, ii.selected_attributes, 1) : 0) : await variantAddDelta(ii, Number(ii.price) || Number(ii.first_price) || 0, Number(priceCategoryIdRef.current) || 1)) / (Number(state.formData.exchange_rate) || 1);
      const initialPrice = (() => {
        const p = ii.price ? ii.price / state.formData.exchange_rate : NaN;
        const fallback = ii.first_price ? ii.first_price / state.formData.exchange_rate : NaN;
        return (isNaN(p) ? (isNaN(fallback) ? 0 : fallback) : p) + variantDelta;
      })();
      const initialPriceInclTax = calculateInclusivePrice(initialPrice, state.formData.vat_percent ?? 0)

      if (!item) {
        // Add new item
        item = {
          ser: index + 1,
          id: ii.id,
          code: ii.product_code,
          name: ii.product_name,
          barcode: ii.barcode || ii.first_barcode,
          price: initialPrice,
          price_incl_tax: initialPriceInclTax,
          unit_id: ii.unit_id,
          unit_name: ii.first_unit || ii.unit_name || ii.main_unit,
          store_id: resolvedStore.store_id,
          store_name: resolvedStore.store_name,
          to_main_unit_qty: ii.to_main_unit_qty ?? 1,
          units: units,
          has_batch_number: ii.has_batch_number,
          batch: '',
          qnty: 1,
          bonus: '',
          amount: initialPrice,
          item_status: state.formData.order_status || 1,
          measurment_id: ii.measurment_id != null ? Number(ii.measurment_id) : 1,
          product_length: ii.length != null ? Number(ii.length) : null,
          product_width: ii.width != null ? Number(ii.width) : null,
          product_density: ii.density != null ? Number(ii.density) : null,
          length: null,
          width: null,
          height: null,
          count: 1,
          ...(Object.keys(variantAttributes).length ? { selected_attributes: variantAttributes, attribute_summary: ii.attribute_summary || Object.values(variantAttributes).join("، ") } : {}),
        };
        if (setFromExcelRef.current) {
          item.qnty = ii.qnty;
          item.bonus = ii.bonus;
          item.batch = ii.batch + '';
          item.price = ii.price;
          item.price_incl_tax = calculateInclusivePrice(ii.price, state.formData.vat_percent ?? 0);
          item.amount = ii.price * ii.qnty;
        }
        CollectionView.sourceCollection.push(item);
      } else {
        // Update existing item
        CollectionView.editItem(item);
        item.code = ii.product_code;
        item.ser = index + 1;
        item.id = ii.id;
        item.name = ii.product_name;
        item.unit_id = ii.unit_id;
        item.unit_name = ii.first_unit || ii.unit_name || ii.main_unit;
        const updatedPrice = setFromExcelRef.current ? ii.price : (() => {
          const p = ii.price ? ii.price / state.formData.exchange_rate : NaN;
          const fallback = ii.first_price ? ii.first_price / state.formData.exchange_rate : NaN;
          return (isNaN(p) ? (isNaN(fallback) ? 0 : fallback) : p) + variantDelta;
        })();
        item.price = updatedPrice;
        item.selected_attributes = Object.keys(variantAttributes).length ? variantAttributes : undefined;
        item.attribute_summary = Object.keys(variantAttributes).length ? (ii.attribute_summary || Object.values(variantAttributes).join("، ")) : undefined;
        item.price_incl_tax = calculateInclusivePrice(updatedPrice, state.formData.vat_percent ?? 0);
        item.store_id = resolvedStore.store_id;
        item.store_name = resolvedStore.store_name;
        item.barcode = ii.barcode || ii.first_barcode;
        item.to_main_unit_qty = ii.to_main_unit_qty ?? 1;
        item.units = units;
        item.has_batch_number = ii.has_batch_number;
        item.batch = setFromExcelRef.current ? ii.batch + '' : '';
        item.qnty = setFromExcelRef.current ? ii.qnty : 1;
        item.amount = setFromExcelRef.current ? ii.qnty * ii.price : updatedPrice;
        item.measurment_id = ii.measurment_id != null ? Number(ii.measurment_id) : 1;
        item.product_length = ii.length != null ? Number(ii.length) : null;
        item.product_width = ii.width != null ? Number(ii.width) : null;
        item.product_density = ii.density != null ? Number(ii.density) : null;
        item.length = null;
        item.width = null;
        item.height = null;
        item.count = 1;
        // Ensure item_status is set to order status
        if (!item.item_status) {
          item.item_status = state.formData.order_status || 1;
        }
        CollectionView.commitEdit();
      }
    }


    // Ensure last row is empty for new entry

    CollectionView.refresh();
    grid.refresh();
    if (setFromExcelRef.current) {
      setFromExcelRef.current = false;
    }
    // Focus last row
    setTimeout(async () => {
      //await recalculate_invoice(false);
      let lastRowIndex = selectedIndexL
      if (items.length > 1) lastRowIndex = CollectionView.items.length - 1;
      let itemNoColIndex = grid.columns.findIndex((col: wjGrid.Column) => col.binding === 'name');
      if (itemNoColIndex < 0) {
        itemNoColIndex = grid.columns.findIndex((col: wjGrid.Column) => col.binding === 'store_name');
      }
      if (itemNoColIndex < 0) {
        itemNoColIndex = grid.columns.findIndex((col: wjGrid.Column) => col.binding === 'qnty');
      }
      if (lastRowIndex >= 0 && itemNoColIndex >= 0) {
        grid.focus()
        grid.select(new wjGrid.CellRange(lastRowIndex, itemNoColIndex));
      }
    }, 0);
  };

  const cellEditEnded = (s: wjGrid.FlexGrid, e: wjGrid.CellRangeEventArgs) => {
    const editedItem = s.rows[e.row]?.dataItem;
    const colName = s.columns[e.col]?.name;
    if (!editedItem || !colName) return;


  };



  const validateAddNewRow = (currentRow: number, grid: any) => {
    console.log("currentRow ", currentRow)
    if (currentRow >= 0) {
      const item = CollectionView.items[currentRow];
      const itemValid = item?.id;
      console.log("itemValid itemValid ", itemValid)
      if (!itemValid || (itemValid + '').trim() === '' || (itemValid + '').trim() === '0') {
        Util.showErrorToast(toast.current, tr("يجب ادخال رقم الصنف"));
        grid.focus();
        grid.select(currentRow, 'code');
        return false;
      }

      let quantityValid = item?.qnty;
      let bonusValid = item?.bonus;
      if (quantityValid === undefined || quantityValid === null || (quantityValid + '').trim() === '' || (quantityValid + '').trim() === '0') {
        if (bonusValid === undefined || bonusValid === null || (bonusValid + '').trim() === '' || (bonusValid + '').trim() === '0') {
          let msg = 'يجب ادخال الكمية او البونص' + ' ' + item.name;
          Util.showErrorToast(toast.current, msg);
          grid.focus();
          grid.select(currentRow, 'quantity');
          return false;
        }
      }
      let has_batch_number = item?.has_batch_number;
      if (has_batch_number === true && item?.batch + '' === '' && vch_type === 2) {
        let msg = 'يجب ادخال الرقم التشغيلي' + ' ' + data[currentRow].name;
        Util.showErrorToast(toast.current, msg);
        gridRef.current?.focus();
        gridRef.current?.select(currentRow, 'batch');
        return false;
      }
    }
    return true;
  };
  const fetchProductByCodeOrBarcode = async (value: string): Promise<Product | null> => {
    if (!value) return null;
    try {
      console.log("priceCategoryId priceCategoryId ", priceCategoryIdRef.current)
      const res = await fetch(
        `/api/inventory/products/search?query=${encodeURIComponent(value)}&priceCategoryId=${priceCategoryIdRef.current}${vch_type === 2 ? "&unitRole=purchase" : ""}${Util.getVoucherBarcodeMode(vch_type) === "barcode" ? "" : `&numberType=${Util.getVoucherBarcodeMode(vch_type)}`}`
      );
      console.log("res res res res res ", res)
      if (!res.ok) throw new Error('Failed to fetch product');
      const product: Product | null = await res.json();
      return product ? await requestProductVariant(product as any) as Product | null : null;
    } catch (err) {
      console.error('Error fetching product:', err);
      return null;
    }
  };
  const onCellEditEnded = async (grid: any, e: { row: any; col: any; data: any }) => {
    if (!grid || !grid.selection) return;
    const row = e.row;
    const col = e.col;
    const colName = grid.columns[col].binding;
    const editedValue = grid.getCellData(row, col, false);
    const oldValue = e.data;
    if (colName === "item_status" && [3, 4].includes(Number(oldValue))) {
      grid.setCellData(row, col, Number(oldValue), false)
      grid.refresh(true)
      Util.showErrorMessage(message, tr("لا يمكن تغيير حالة صنف مرسل جزئياً أو مرسل كلياً"))
      return
    }
    // "أرسلت جزئياً/كلياً" تتحدد من فواتير المبيعات فقط (قائمة الشبكة لا تحترم disabled في الخيارات)
    if (colName === "item_status" && [3, 4, 5].includes(Number(editedValue)) && Number(editedValue) !== Number(oldValue)) {
      grid.setCellData(row, col, Number(oldValue) || 1, false)
      grid.refresh(true)
      Util.showErrorMessage(message, Number(editedValue) === 5
        ? tr("حالة \"ملغي\" لم تعد مستخدمة — استخدم \"مغلق\"")
        : tr("حالة \"أرسلت جزئياً/كلياً\" تتحدد تلقائياً من فواتير المبيعات فقط"))
      return
    }
    const price = finiteItemNumber(grid.getCellData(row, 'price', false)) ?? 0;
    const discount = finiteItemNumber(grid.getCellData(row, 'discount', false)) ?? 0;
    const qnty = finiteItemNumber(grid.getCellData(row, 'qnty', false)) ?? 0;
    const amount = finiteItemNumber(grid.getCellData(row, 'amount', false)) ?? 0;
    const taxPercentage = finiteItemNumber(state.formData.vat_percent) ?? 0;
    console.log(" row  row ", row)
    setSelectedIndex(row)
    if (colName === "item_status") {
      const statuses = CollectionView.items
        .filter((item: any) => item?.id || item?.product_id)
        .map((item: any) => Number(item.item_status || 1))
      const nextOrderStatus = statuses.length > 0 && statuses.every((status: number) => status === 4)
        ? 4
        : statuses.some((status: number) => status === 3 || status === 4)
          ? 3
          : statuses.length > 0 && statuses.every((status: number) => status === 2) ? 2 : 1
      setState((prev) => ({ ...prev, formData: { ...prev.formData, order_status: nextOrderStatus } }))
      return
    }
    if (colName === 'code' || colName === 'barcode') {
      console.log("value value ", editedValue)
      let code = editedValue;

      if (colName === "code") {
        code = String(editedValue);
        code = Util.adjustCode(code, 10).toUpperCase();
      }
      const product = await fetchProductByCodeOrBarcode(code);

      if (product) {
        FillItem([product])
      } else {
        Util.showErrorToast(toast.current, tr("لا يوجد صنف بهذا الرقم أو الباركود: {0}", editedValue));
        if (grid.activeEditor) grid.activeEditor.value = '';
        const ColIndex = grid.columns.findIndex((coll: { binding: string }) => coll.binding === 'code');
        grid.setCellData(row, ColIndex, oldValue, false);
        grid.focus()
        grid.select(row, 'code');
        return;
      }
    }
    if (colName === 'qnty' || colName === 'bonus') {
      if (isNaN(editedValue)) {
        Util.showErrorToast(toast.current, tr("يجب ادخال ارقام فقط "));
        if (grid.activeEditor) grid.activeEditor.value = '';
        return;
      }
      if (parseFloat(editedValue) <= 0.0001) {
        Util.showErrorToast(toast.current, tr("يجب ادخال ارقام فقط "));
        if (grid.activeEditor) grid.activeEditor.value = '';
        return;
      }

      /*const amount = parseFloat(editedValue) * parseFloat(price) - parseFloat(discount) - parseFloat(campaign_discount);
      const old_amount = parseFloat(oldValue) * parseFloat(price) - parseFloat(discount) - parseFloat(campaign_discount);
      if (batchNetRef.current + amount - old_amount < 0) {
        Util.showErrorToast(toastRef.current, $.strings.cashier.delete_row_error_qnty);
        s.setCellData(row, col, oldValue);
        s.refresh(true);
        return;
      }*/
      //await recalculate_invoice(false/*, discountAmountRef.current*/);
      const amount = Number(editedValue) * price - discount
      const ColIndex = grid.columns.findIndex((coll: { binding: string }) => coll.binding === 'amount');
      grid.setCellData(row, ColIndex, Number.isFinite(amount) ? amount : 0);
      grid.refresh(true);
    }
    if (colName === 'price') {
      if (isNaN(editedValue)) {
        Util.showErrorToast(toast.current, tr("يجب ادخال ارقام فقط "));
        if (grid.activeEditor) grid.activeEditor.value = '';
        return;
      }
      const amount = Number(editedValue) * qnty - discount
      const currentItem = grid.rows?.[row]?.dataItem ?? CollectionView.items[row]
      const productId = Number(currentItem?.product_id ?? currentItem?.id) || null
      const rowTaxPercentage = itemVat.enabled ? (itemVat.rateOf(productId) ?? 0) : taxPercentage
      const priceInclTax = calculateInclusivePrice(Number(editedValue), rowTaxPercentage)
      const amountIndex = grid.columns.findIndex((coll: { binding: string }) => coll.binding === 'amount');
      const priceInclIndex = grid.columns.findIndex((coll: { binding: string }) => coll.binding === 'price_incl_tax');
      grid.setCellData(row, amountIndex, Number.isFinite(amount) ? amount : 0);
      if (priceInclIndex >= 0) {
        grid.setCellData(row, priceInclIndex, priceInclTax);
      }
      grid.refresh(true);
    }
    if (colName === 'discount') {
      if (isNaN(editedValue)) {
        Util.showErrorToast(toast.current, tr("يجب ادخال ارقام فقط "));
        if (grid.activeEditor) grid.activeEditor.value = '';
        return;
      }
      if (Number(editedValue) > amount) {
        Util.showErrorToast(toast.current, tr("لا يمكن ادخال خصم اكبر من المبلغ "));
        if (grid.activeEditor) grid.activeEditor.value = '';
        const ColIndex = grid.columns.findIndex((coll: { binding: string }) => coll.binding === 'discount');
        grid.setCellData(row, ColIndex, oldValue, false);
        return;
      }
      const amountVal = price * qnty - Number(editedValue)
      const ColIndex = grid.columns.findIndex((coll: { binding: string }) => coll.binding === 'amount');
      grid.setCellData(row, ColIndex, Number.isFinite(amountVal) ? amountVal : amount, false);
      //grid.refresh(true);
    }
    if (colName === 'amount') {
      const parsedAmount = parseItemAmount(editedValue)
      const snapshot = amountEditSnapshotRef.current
      const oldAmount = snapshot && snapshot.grid === grid && snapshot.row === row
        ? snapshot.value
        : grid.rows?.[row]?.dataItem?.amount ?? grid.getCellData(row, col, false)
      const amountIndex = grid.columns.findIndex((column: { binding: string }) => column.binding === 'amount')
      const restoreAmount = () => {
        const safeOldAmount = oldAmount == null ? oldAmount : finiteItemNumber(oldAmount) ?? 0
        if (amountIndex >= 0) grid.setCellData(row, amountIndex, safeOldAmount, false)
        grid.refresh(true)
      }
      const quantity = finiteItemNumber(grid.getCellData(row, 'qnty', false))
      const lineDiscount = finiteItemNumber(grid.getCellData(row, 'discount', false)) ?? 0
      if (!parsedAmount) {
        Util.showErrorToast(toast.current, tr("ظٹط¬ط¨ ط§ط¯ط®ط§ظ„ ط§ط±ظ‚ط§ظ… ظپظ‚ط· "))
        restoreAmount()
        return
      }
      if (quantity === null || quantity <= 0) {
        restoreAmount()
        return
      }
      const item = grid.rows?.[row]?.dataItem ?? CollectionView.items[row]
      const productId = Number(item?.product_id ?? item?.id) || null
      const vatRate = itemVat.enabled
        ? (itemVat.rateOf(productId) ?? 0)
        : (finiteItemNumber(state.formData.vat_percent) ?? 0)
      const previousAdjustment = amountVatAdjustmentRef.current.get(row)
      const amountAction = applyItemAmountAction(parsedAmount.amount, parsedAmount.vatAction, vatRate, productId, previousAdjustment)
      const { netAmount, displayAmount } = amountAction
      if (amountAction.adjustment) amountVatAdjustmentRef.current.set(row, amountAction.adjustment)
      else amountVatAdjustmentRef.current.delete(row)
      const nextPrice = (netAmount + lineDiscount) / quantity
      if (!Number.isFinite(nextPrice)) {
        restoreAmount()
        return
      }
      const priceIndex = grid.columns.findIndex((column: { binding: string }) => column.binding === 'price')
      const priceInclIndex = grid.columns.findIndex((column: { binding: string }) => column.binding === 'price_incl_tax')
      if (priceIndex >= 0) grid.setCellData(row, priceIndex, nextPrice, false)
      if (priceInclIndex >= 0) grid.setCellData(row, priceInclIndex, calculateInclusivePrice(nextPrice, vatRate), false)
      if (amountIndex >= 0) grid.setCellData(row, amountIndex, displayAmount, false)
      grid.refresh(true)
      return
    }

    if (colName === 'amount') {
      if (isNaN(editedValue)) {
        Util.showErrorToast(toast.current, tr("يجب ادخال ارقام فقط "));
        if (grid.activeEditor) grid.activeEditor.value = '';
        return;
      }
      if (qnty > 0) {
        const price = Number(editedValue) / qnty - discount
        const ColIndex = grid.columns.findIndex((coll: { binding: string }) => coll.binding === 'price');
        grid.setCellData(row, ColIndex, price);
        grid.refresh(true);
      }
    }

  }

  const onBeginningEdit = (grid: any, e: any) => {
    const colName = grid?.columns?.[e.col]?.binding
    // صلاحيات التسعير: السعر/المبلغ ⇐ تعديل السعر، الخصم ⇐ خصم صنف
    const pricingAction: VoucherPricingAction | null = colName === "discount" ? "item_discount" : colName === "price" || colName === "amount" ? "price" : null
    if (pricingAction && !canPricing(pricingAction)) {
      e.cancel = true
      denyPricing(pricingAction)
      return
    }
    if (colName === "amount") {
      amountEditSnapshotRef.current = { grid, row: e.row, value: grid.getCellData(e.row, e.col, false) }
      guardItemAmountInput(grid, e.row, e.col, true)
    }
    const item = grid?.rows?.[e.row]?.dataItem ?? CollectionView.items[e.row]
    if (colName === "item_status" && ([3, 4].includes(Number(item?.item_status)) || [4, 6].includes(Number(state.formData.order_status)))) {
      e.cancel = true
      Util.showErrorMessage(message, tr("لا يمكن تغيير حالة صنف مرسل جزئياً أو مرسل كلياً"))
      return
    }
    if (!item || Number(item.measurment_id || 1) === 1) return

    if (colName === "qnty") {
      e.cancel = true
      if (item.id) {
        measurementConfirmedRef.current = false
        setMeasurementDialogRow(e.row)
        setMeasurementDialogOpen(true)
        popupHasCalled()
      }
    } else if (colName === "bonus") {
      e.cancel = true
    }
  }

  const onKeyDownGrid = (grid: any, e: KeyboardEvent) => {
    // Make sure grid and selection exist
    // يُستدعى مرتين لكل ضغطة مفتاح فعلياً: مرة بمعطيات Wijmo الصحيحة، ومرة أخرى بمعطيات غير مكتملة
    // (onKeyDown ليس حدثاً مُوثَّقاً بـFlexGridInputs) — بلا هذا الحارس، قراءة e.keyCode على undefined
    // بالاستدعاء الثاني تُطلِق استثناءً غير مُلتقَط يمنع Wijmo من بدء تحرير الخلية بعد أول ضغطة مفتاح.
    if (!grid || !grid.selection || !e || typeof e.keyCode === "undefined") return;
    if (doHotKeys.current === false) return;
    if (e.keyCode === 113) {
      e.preventDefault(); // Prevent FlexGrid from opening the editor
      return;
    }
    const sel = grid.selection;
    const row = sel.row;
    const col = sel.col;
    // Make sure row and col are valid
    if (row < 0 || col < 0) return;

    if (e.keyCode === Util.keyboardKeys.F7) {
      e.preventDefault();
      deleteCurrentRow();
      return;
    }

    const colName = grid.columns[col]?.binding;
    const activeEditor = grid.activeEditor;
    const value = activeEditor ? activeEditor.value : '';

    if (handleItemAmountKeyDown(grid, e, true)) return

    const item = grid.collectionView?.items?.[row];
    const item_id = item?.id;

    if (
      colName !== 'code' &&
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

      if (!item_id || item_id + '' === '0') {
        toast.current?.show({
          severity: 'error',
          summary: tr("خطأ"),
          detail: tr("يجب ادخال رقم الصنف"),
          life: 1500
        });
        grid.focus();
        e.preventDefault();
      }
    }
    if (['qnty', 'bonus', 'price', 'discount'].includes(colName)) {
      if (e.key.length === 1 && !/[0-9.]/.test(e.key)) {
        e.preventDefault();
        return;
      }
    }
    switch (e.keyCode) {
      case 121: // F10
        setSelectedIndex(row)
        if (colName === 'barcode' || colName === 'code') {
          e.preventDefault();
          popupHasCalled()
          setItemSearch(true);

        }
        if (colName === 'store_name' || colName === 'btnSearchStores') {
          e.preventDefault();
          popupHasCalled()
          setStoresSearch(true);

        }
        if (colName === 'units_name') {
          e.preventDefault();
          popupHasCalled()
          setUnitsSearch(true);

        }
        break;

      case Util.keyboardKeys.Enter:
      case Util.keyboardKeys.Tab: {
        if (row === grid.rows.length - 1 && (colName === 'amount')) {
          if (validateAddNewRow(row, grid)/* && this.state.dataObject.vch_status_id + '' !== '2' && this.state.dataObject.status !== 3*/) {
            grid.collectionView.addNew({});
            grid.collectionView.commitNew();
            grid?.finishEditing?.(true);
            CollectionView.items[grid.rows.length - 1].ser = grid.rows.length;
            //setData(newData);

            if (grid) grid.focus();
            if (Util.getVoucherSettingScreenData(vch_type, 'barcode')) grid.select(grid.rows.length - 1, 'barcode');
            else if (Util.getVoucherSettingScreenData(vch_type, 'code')) grid.select(grid.rows.length - 1, 'code');

            e.preventDefault();
            return;
          }
          else {
            if (grid) grid.focus();
            grid.select(row, 'amount');
            e.preventDefault();
            return;
          }
        } else {
          if (grid) grid.focus();
          if (colName === 'amount') {
            if (validateAddNewRow(row, grid)) {
              grid.select(row + 1, 'barcode');
            }
            else {
              if (grid) grid.focus();
              grid.select(row, 'amount');
              e.preventDefault();
              return;
            }

          } else if (colName === 'code') {
            if (!item_id || item_id + '' === '0') {
              e.preventDefault();
              popupHasCalled()
              searchTextRef.current = value
              setItemSearch(true);
              if (grid) grid.focus();
            }
            else grid.select(row, 'qnty');
          } else if (colName === 'store_name' || colName === 'btnSearchStores') {
            grid.select(row, 'qnty');
          }
          else {
            const colIndex = grid.columns.indexOf(grid.columns.getColumn(colName));
            moveToNextVisibleColumn(grid, row, colIndex);
          }
          e.preventDefault();
          break;
        }
      }
    }
  };

  const moveToNextVisibleColumn = (grid: { columns: any; select: (arg0: any, arg1: number) => void; focus: () => void }, row: number, colIndex: number) => {
    const cols = grid.columns;

    for (let i = colIndex + 1; i < cols.length; i++) {
      if (cols[i].visible && !cols[i].isReadOnly) {
        grid.select(row, i);
        grid.focus();
        return;
      }
    }

    // Optional: move to first visible column in next row
    for (let i = 0; i < cols.length; i++) {
      if (cols[i].visible && !cols[i].isReadOnly) {
        grid.select(row + 1, i);
        grid.focus();
        return;
      }
    }
  };

  const openAttributeEditor = async (item: OrderItem) => {
    const productId = Number((item as any)?.product_id || (item as any)?.id) || 0
    if (!productId) return
    let product: any = item
    if (!Array.isArray(product.attributes) || product.attributes.length === 0) {
      try {
        const response = await fetch(`/api/inventory/products?productId=${productId}&priceCategoryId=${Number(priceCategoryIdRef.current) || 1}`)
        const products = response.ok ? await response.json() : []
        const fetchedProduct = Array.isArray(products) ? products[0] : null
        if (fetchedProduct) product = { ...fetchedProduct, ...item, attributes: fetchedProduct.attributes }
      } catch (error) {
        console.error("Failed to load product attributes", error)
      }
    }
    if (!Array.isArray(product.attributes) || product.attributes.length === 0) return
    // الاسم بلا لاحقة «(الحجم: كبير)» (كانت تتكرر عند كل تغيير) والاختيار الحالي بصيغة { المتغير: القيمة }
    const lineName = String(item.product_name || (item as any).name || "")
    const previousSelection = normalizeVariantSelection(product.attributes, item.selected_attributes || product.selected_attributes, lineName)
    const selected = await requestProductVariant({
      ...product,
      id: productId,
      product_name: baseVariantName(lineName),
      base_product_name: baseVariantName(lineName),
      selected_attributes: previousSelection,
    }, true)
    if (!selected) return
    // 2026-11-24: السطر في شبكة Wijmo (CollectionView) — updateOrderItem يعدّل state.orderItems غير الموجود فكان يعطل
    // الصفحة (Cannot read properties of undefined (reading 'map')). يُعدَّل السطر نفسه ويُستبدل فرق سعر القيمة القديمة بالجديدة.
    const row: any = item
    const attributes = Array.isArray(selected.attributes) && selected.attributes.length ? selected.attributes : product.attributes
    // أسعار القيم من تعريف الصنف الحالي (lib/variant-pricing.ts) — السطر المحفوظ قد لا يحملها
    const priceChange = (await variantPriceChange(productId, previousSelection, selected.selected_attributes, Number(priceCategoryIdRef.current) || 1, lineName))
      / (Number(state.formData.exchange_rate) || 1)
    CollectionView.editItem(row)
    row.product_name = selected.product_name || row.product_name || row.name
    row.name = selected.product_name || row.name
    row.attributes = attributes
    row.selected_attributes = selected.selected_attributes
    row.attribute_summary = selected.attribute_summary
    if (priceChange) {
      row.price = Math.round((Number(row.price || 0) + priceChange) * 10000) / 10000
      row.price_incl_tax = calculateInclusivePrice(row.price, state.formData.vat_percent ?? 0)
      row.amount = Number(row.price) * Number(row.qnty || 0)
    }
    CollectionView.commitEdit()
    CollectionView.refresh()
  }

  const getScheme = () => {
    let scheme = {
      name: 'UnitsScheme_Table',
      filter: false,
      showFooter: false,
      sortable: true,
      allowGrouping: false,
      responsiveColumnIndex: 2,
      columns: [
        {
          header: "##", name: "ser", width: 65, visible: Util.getVoucherSettingScreenData(vch_type, 'ser')
        },

        {
          header: tr("حالة الصنف"),
          name: "item_status",
          width: 145,
          visible: true,
          dataType: wjcCore.DataType.Number,
          dataMap: new wjGrid.DataMap(ORDER_ITEM_STATUS_DISPLAY, "value", "label"),
        },
        {
          header: Util.getVoucherBarcodeHeader(vch_type), name: "barcode", width: 120, visible: Util.getVoucherSettingScreenData(vch_type, 'barcode')
        },
        {
          header: tr("رقم الصنف"), name: "code", width: 120, maxLength: 8, visible: Util.getVoucherSettingScreenData(vch_type, 'code')
        },

        { header: "id", name: "id", width: 150, visible: false },
        {
          name: 'btnSearch',
          header: ' ',
          width: 65,
          buttonBody: 'button',
          align: 'center',
          title: '',
          iconType: 'search',
          className: '',
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            setSelectedIndex(ctx.row.index)
            popupHasCalled()
            setItemSearch(true)
          },
          visible: true,
          visibleInColumnChooser: true
        },

        {
          header: tr("اسم الصنف"), name: "name", width: "*", minWidth: 150, maxLength: 100
        },
        {
          header: tr("المتغيرات والخصائص"), name: "btnAttributes", width: 75,
          buttonBody: 'button', align: 'center', title: tr("عرض وتعديل المتغيرات والخصائص"),
          iconType: 'edit', isReadOnly: true, visible: true, visibleInColumnChooser: true,
          onClick: (e: any, ctx: any) => { void openAttributeEditor(ctx.item as OrderItem) },
        },
        { header: tr("رقم المستودع"), name: "store_id", width: 150, visible: false },
        { header: tr("المستودع"), name: "store_name", width: 100, visible: Util.getVoucherSettingScreenData(vch_type, 'store') },
        {
          name: 'btnSearchStores',
          header: ' ',
          width: 65,
          buttonBody: 'button',
          align: 'center',
          title: '',
          iconType: 'search',
          className: '',
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            setSelectedIndex(ctx.row.index)
            const rowData = ctx.item as Product;  // get the row object
            if (!rowData) return;
            popupHasCalled()
            setStoresSearch(true);                // show popup
          },
          visible: Util.getVoucherSettingScreenData(vch_type, 'store'),
          visibleInColumnChooser: true
        },
        { header: tr("الكمية"), name: "qnty", width: 80, visible: true, maxLength: 10 },
        { header: tr("البونص"), name: "bonus", width: 80, maxLength: 10, visible: Util.getVoucherSettingScreenData(vch_type, 'bonus') },
        { header: tr("الرقم التشغيلي"), name: "batch", width: 150, maxLength: 30, visible: Util.getVoucherSettingScreenData(vch_type, 'batch') },
        { header: tr("رقم الوحدة"), name: "unit_id", width: 150, visible: false },
        { header: tr("الوحدة"), name: "unit_name", width: 80, visible: Util.getVoucherSettingScreenData(vch_type, 'unit') },
        { header: tr("وحدات الصنف"), name: "units", width: 150, visible: false },
        { header: tr("العلاقة"), name: "to_main_unit_qty", width: 150, visible: false },

        {
          name: 'btnSearchUnits',
          header: ' ',
          width: 65,
          buttonBody: 'button',
          align: 'center',
          title: '',
          iconType: 'search',
          className: '',
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            console.log("ctx ", ctx.row.index)
            setSelectedIndex(ctx.row.index)
            const rowData = ctx.item as Product;  // get the row object
            if (!rowData) return;
            setSelectedProductForUnits(rowData)
            popupHasCalled()
            setUnitsSearch(true);                // show popup
          },
          visible: true,
          visibleInColumnChooser: true
        },
        { header: tr("السعر"), name: "price", width: 80, maxLength: 10, visible: Util.getVoucherSettingScreenData(vch_type, 'price') },
        {
          header: tr("السعر شامل"),
          name: "price_incl_tax",
          width: 100,
          visible: Util.getVoucherSettingScreenData(vch_type, 'price_excl_tax'),
          isReadOnly: true,
        },
        { header: tr("الخصم"), name: "discount", width: 80, maxLength: 10, visible: Util.getVoucherSettingScreenData(vch_type, 'discount') },
        { header: tr("المبلغ"), name: "amount", width: 80, dataType: wjcCore.DataType.String, visible: true, maxLength: 15 },
        { header: tr("تاريخ الصلاحية"), name: "expiry_date", width: 120, visible: false },
        { header: "has_batch_number", name: "has_batch_number", width: 150, visible: false },
        {
          name: 'btnDelete',
          header: ' ',
          width: 65,
          buttonBody: 'button',
          align: 'center',
          title: '',
          iconType: 'delete',
          className: '',
          isReadOnly: true,
          onClick: (e: any, ctx: any) => { deleteCurrentRow() },
          visible: true,
          visibleInColumnChooser: true
        },
      ],
    }
    return scheme;
  }

  const updateOrderItem = (id: string, field: string, value: any) => {
    setState((prev) => ({
      ...prev,
      orderItems: prev.orderItems.map((item: any) => {
        if (item.id === id) {
          const updatedItem = { ...item, [field]: value }

          // Auto-calculate amounts when quantity or price changes
          if (
            field === "quantity" ||
            field === "unit_price" ||
            field === "discount_percentage" ||
            field === "tax_percentage"
          ) {
            const subtotal = updatedItem.quantity * updatedItem.unit_price
            updatedItem.discount_amount = (subtotal * updatedItem.discount_percentage) / 100
            const afterDiscount = subtotal - updatedItem.discount_amount
            updatedItem.vat_amount = (afterDiscount * updatedItem.tax_percentage) / 100
            updatedItem.total_price = afterDiscount + updatedItem.tax_amount
          }

          return updatedItem
        }
        return item
      }),
    }))
  }

  const handleCustomerSelect = (customer: any) => {
    const allowedVoucherBooks = ["L", "P", "M", "R"]
    const customerVoucherBook = customer.vch_book?.toString().trim().toUpperCase()
    const book = allowedVoucherBooks.includes(customerVoucherBook)
      ? customerVoucherBook
      : state.formData.vch_book

    setState((prev) => ({
      ...prev,
      formData: {
        ...prev.formData,
        customer_id: Number(customer.account_id ?? customer.id),
        customer_name: customer.customer_name || customer.name,
        customer_code: customer.customer_code,
        customer_address: customer.address || "",
        customer_tax_number: customer.tax_number || "",
        payment_terms: customer.payment_terms || "نقدي",
        customer_phone: customer.mobile1 || "",
        vch_book: book,
      },
      customerSearch: customer.customer_name || customer.name,
      showCustomerDropdown: false,
    }))
  }

  const handleProductSelect = async (product: any, itemId: string) => {
    product = await requestProductVariant(product)
    if (!product) return
    updateOrderItem(itemId, "product_id", product.id)
    updateOrderItem(itemId, "product_code", product.product_code)
    updateOrderItem(itemId, "product_name", product.product_name)
    updateOrderItem(itemId, "barcode", product.barcode || "")
    updateOrderItem(itemId, "unit", product.main_unit)
    updateOrderItem(itemId, "unit_price", product.selling_price || product.last_purchase_price)
    setState((prev) => ({ ...prev, showProductSearch: false, activeItemId: null }))
  }

  // مندوب العميل يُعبّأ تلقائياً عند اختيار العميل (إن كان له مندوب، وإلا يبقى كما هو)
  useCustomerDefaultSalesman({
    recordId: state.formData.id,
    accountId: state.formData.customer_id,
    onSalesman: (salesmanId) => setState((prev) => ({ ...prev, formData: { ...prev.formData, salesman: String(salesmanId) } })),
  })

  const selectCustomer = (customer: Customer) => {
    const allowedVoucherBooks = ["L", "P", "M", "R"]
    const customerVoucherBook = (customer as any).vch_book?.toString().trim().toUpperCase()
    const book = allowedVoucherBooks.includes(customerVoucherBook)
      ? customerVoucherBook
      : undefined

    setState((prev) => ({
      ...prev,
      formData: {
        ...prev.formData,
        customer_id: Number((customer as any).account_id ?? customer.id),
        customer_name: customer.customer_name,
        customer_code: customer.customer_code,
        customer_address: customer.address || "",
        customer_tax_number: customer.tax_number || "",
        payment_terms: customer.payment_terms || "نقدي",
        customer_phone: customer.mobile1 || "",
        ...(book ? { vch_book: book } : {}),
      },
      customerSearch: customer.customer_name,
      showCustomerDropdown: false,
    }))
  }

  const selectProduct = (product: Product, itemId: string) => {
    updateOrderItem(itemId, "product_id", product.id)
    updateOrderItem(itemId, "product_code", product.product_code)
    updateOrderItem(itemId, "product_name", product.product_name)
    updateOrderItem(itemId, "barcode", product.barcode || "")
    updateOrderItem(itemId, "unit", product.main_unit)
    updateOrderItem(itemId, "unit_price", product.selling_price || product.last_purchase_price)

    setState((prev) => ({ ...prev, showProductDropdown: false }))
  }

  const [cvVersion, setCvVersion] = useState(0);
  useEffect(() => {
    if (!CollectionView) return;

    const onChanged = () => {
      setCvVersion(v => v + 1); // 🔥 force React re-render
    };

    CollectionView.collectionChanged.addHandler(onChanged);

    return () => {
      CollectionView.collectionChanged.removeHandler(onChanged);
    };
  }, [CollectionView]);

  const calculateItemTotal = (item: OrderItem) => {
    const subtotal = item.quantity * item.unit_price
    const discountAmount = (subtotal * item.discount_percentage) / 100
    const afterDiscount = subtotal - discountAmount
    const taxAmount = (afterDiscount * item.vat_percent) / 100
    return afterDiscount + taxAmount
  }

  const calculateInclusivePrice = (price: number, vatPercent: number) => {
    const numericPrice = Number(price ?? 0)
    const numericVat = Number(vatPercent ?? 0)
    if (!Number.isFinite(numericPrice)) return 0
    return roundAmount(numericPrice * (1 + numericVat / 100))
  }
  type OrderItemType = {
    qnty: number;
    price: number;
    discount: number;
    [key: string]: any; // allow other props
  };
  // الضريبة على مستوى الصنف (الإعدادات العامة): نسبة كل سطر من الصنف — نفس معادلة الإرساليات/الفواتير
  const productIdOf = (item: any) => Number(item?.product_id ?? item?.id) || null
  const itemVat = useItemVatRates(((CollectionView?.items as OrderItemType[]) ?? []).map(productIdOf))
  // على مستوى الصنف: نسبة التصنيف الضريبي للصنف (بلا تصنيف ⇐ 0)؛ وإلا نسبة الطلبية
  const lineVatRate = (item: any) => itemVat.enabled ? (itemVat.rateOf(productIdOf(item)) ?? 0) : Number(state.formData.vat_percent ?? 0)
  const totals = useMemo(() => {
    // Safely get items from CollectionView
    const items: OrderItemType[] = (CollectionView?.items as OrderItemType[]) ?? [];

    // Update inclusive price column values for all rows when totals calculation runs
    items.forEach((item) => {
      item.price_incl_tax = calculateInclusivePrice(Number(item.price ?? 0), lineVatRate(item))
    })

    if (!state.formData.discount_amount) state.formData.discount_amount = 0.0;
    // المجموع، خصم الطلبية، والضريبة (نسبة الطلبية أو نسبة كل صنف) — lib/item-vat.ts
    const result = computeVoucherTax(
      items.map((item) => ({
        quantity: Number(item.qnty ?? 0),
        unitPrice: Number(item.price ?? 0),
        discountAmount: Number(item.discount ?? 0),
        vatRate: itemVat.rateOf(productIdOf(item)) ?? null,
      })),
      { discountType: state.formData.discount_type === "percentage" ? "percentage" : "amount", discountValue: parseFloat(state.formData.discount_amount ?? 0), vatPercent: parseFloat(state.formData.vat_percent ?? 0), itemLevel: itemVat.enabled },
    )
    const subtotal = result.subtotal
    const discount = result.discount
    const tax = result.tax;
    // Shipping and other charges
    const shippingCost = parseFloat(state.formData.shipping_cost ?? 0);
    const otherCharges = parseFloat(state.formData.other_charges ?? 0);
    // Calculate total
    const total = subtotal - discount + tax + shippingCost + otherCharges;

    return {
      subtotal,
      discount,
      tax,
      total,
    };
  }, [
    cvVersion,
    state.formData.discount_type,
    state.formData.discount_amount,
    state.formData.vat_percent,
    state.formData.shipping_cost,
    state.formData.other_charges,
    CollectionView?.items,
    itemVat.enabled,
    itemVat.version,
  ]);

  // الضريبة على مستوى الصنف: حقل "نسبة الضريبة" يعرض النسبة الفعلية للطلبية (ضريبة الأسطر ÷ الصافي)
  useEffect(() => {
    if (!itemVat.enabled) return
    const netBase = totals.subtotal - totals.discount
    const effective = netBase > 0 ? Math.round((totals.tax / netBase) * 10000) / 100 : 0
    if (Math.abs(effective - Number(state.formData.vat_percent ?? 0)) > 0.001) {
      setState((prev) => ({ ...prev, formData: { ...prev.formData, vat_percent: effective } }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemVat.enabled, totals.subtotal, totals.discount, totals.tax])

  useEffect(() => {
    if (!CollectionView) return
    const items: any[] = CollectionView.items ?? []
    items.forEach((item) => {
      item.price_incl_tax = calculateInclusivePrice(Number(item.price ?? 0), lineVatRate(item))
    })
    CollectionView.refresh()
    gridRef.current?.refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.formData.vat_percent, CollectionView, itemVat.enabled, itemVat.version])


  const validateOrder = () => {
    message.current?.clear()
    console.log("state.formData ", state.formData)
    if (!state.formData.order_number) {
      Util.showErrorMessage(message, tr("رقم الطلبية فارغ لا يمكن الاستمرار"))
      return false
    }
    if (!String(state.formData.vch_book || "").trim() || !voucherBooks.some(book => String(book.name).trim() === String(state.formData.vch_book).trim())) {
      Util.showErrorMessage(message, tr("يجب تحديد دفتر السندات"))
      return false
    }
    if (state.formData.currency_id === 0) {
      Util.showErrorMessage(message, tr("يجب تحديد العملة"))
      return false
    }
    if (state.formData.exchange_rate <= 0) {
      Util.showErrorMessage(message, tr("يجب ادخال سعر الصرف"))
      return false
    }

    if (state.formData.customer_id === 0) {
      Util.showErrorMessage(message, tr("يجب ادخال العميل"))
      return false
    }
    if (!state.formData.customer_name.trim()) {
      Util.showErrorMessage(message, tr("يجب ادخال اسم العميل"))
      return false
    }
    if (CollectionView.items.length === 0 || !CollectionView?.items[0]?.id) {
      Util.showErrorMessage(message, tr("يجب ادخال صنف واحد على الأقل"))
      return false
    }
    if (Number(totals.total) < 0) {
      Util.showErrorMessage(message, tr("مجموع الطلبية غير منطقي يرجى التأكد من المدخلات"))
      return false
    }
    // Assuming collectionView is your CollectionView instance
    const items = CollectionView.items;
    const usedBatches = new Set<string>();
    let isValid = true;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];

      // Skip items with id <= 0
      if (!item.id || item.id && item.id <= 0) continue;
      // Check quantity or bonus
      const qty = Number(item.qnty) || 0;
      const bonus = Number(item.bonus) || 0;
      if (qty <= 0 && bonus <= 0) {
        Util.showErrorMessage(message, tr("يوجد اصناف لم يتم ادخال الكمية او البونص لها"))
        return false
      }

      // Check discount not greater than amount
      const amount = Number(item.amount) || 0;
      const discount = Number(item.discount) || 0;
      if (discount > amount) {
        Util.showErrorMessage(message, tr("مبلغ الخصم اكبر من مبلغ الصنف ") + item.name)
        return false
      }
      if (item.has_batch_number && (!item.batch || item.batch === '') && vch_type === 2) {
        Util.showErrorMessage(message, tr("يجب ادخال الرقم التشغيلي للصنف ") + item.name)
        return false
      }

      if (item.has_batch_number && item.batch) {
        const batchNo = item.batch.toString().trim();

        if (usedBatches.has(batchNo)) {
          Util.showErrorMessage(
            message,
            tr("يوجد رقم تشغيلي مكرر مع اكثر من صنف : ") + batchNo
          );
          return false;
        }

        usedBatches.add(batchNo);
      }
    }

    return true;
  }
  interface PrintSettings {
    pageType?: "custom" | "A4";
    width?: string;   // e.g., '210mm'
    height?: string;  // e.g., '297mm'
  }

  const printOrder = async (order: any, items: any[], settings: PrintSettings = {}, showMsg = false) => {

    if (showMsg) {

      // Build query params based on whether it's purchase or sale order
      const params = new URLSearchParams({

        order_id: state.formData.id?.toString() || "0",
      });


      const response = await fetch(`/api/orders/check-printed-order?${params.toString()}`);
      const data = await response.json();

      if (data.exists) {
        // Show confirmation dialog for duplicate
        setShowPrintRefConfirm(true)
        return;
      }



    }

    // الطباعة عبر المحرك الموحّد (lib/voucher-print): إعدادات طباعة "طلبية مبيعات" (نوع 1)، نسخة أصلية/نسخة
    // (النسخة تطابق الأصلية — لقطة الإعدادات)، أرشفة الطباعة، وزر واتساب في شريط الأدوات.
    setLoading(true)
    try {
      const alreadyPrinted = Number(order?.printed) === 1
      const lines = (items || []).filter((item: any) => (Number(item?.product_id ?? item?.id) || 0) > 0 || String(item?.name || item?.product_name || "").trim())
      const document: PrintDocument = {
        voucherTypeId: 1,
        title: tr("طلبية مبيعات"),
        code: String(order?.order_number || ""),
        date: String(order?.order_date || "").slice(0, 10),
        copyLabel: alreadyPrinted ? tr("نسخة") : tr("نسخة اصلية"),
        auditSource: "order",
        auditVoucherId: Number(order?.id) || null,
        fields: [
          { label: tr("العميل"), value: order?.customer_name || "" },
          { label: tr("المرجع"), value: order?.reference_number || "" },
          { label: tr("رقم طلبية العميل"), value: order?.customer_order_no || "" },
          { label: tr("استلمت بواسطة"), value: order?.received_by || "" },
          { label: tr("هاتف العميل"), value: order?.customer_phone || "" },
          { label: tr("المندوب"), value: order?.salesman_name || (salesmen as any[]).find((salesman) => String(salesman.id) === String(order?.salesman ?? order?.salesman_id ?? ""))?.name || "" },
        ],
        columns: [
          { key: "ser", label: "#", align: "center", weight: 0.5 },
          { key: "code", label: tr("رقم الصنف"), weight: 1.3 },
          { key: "name", label: tr("اسم الصنف"), weight: 3 },
          { key: "unit", label: tr("الوحدة"), weight: 1 },
          { key: "qnty", label: tr("الكمية"), align: "end", weight: 1, numeric: true },
          { key: "bonus", label: tr("البونص"), align: "end", weight: 0.9, numeric: true },
        ],
        rows: lines.map((line: any, index: number) => ({
          ser: index + 1,
          code: line.code || line.product_code || "",
          product_id: line.product_id ?? null,
          item_image: line.image_url || line.product_image || "",
          name: [line.name || line.product_name || "", line.attribute_summary ? `(${line.attribute_summary})` : ""].filter(Boolean).join(" "),
          unit: line.unit_name || line.unit || "",
          qnty: Number(line.qnty ?? line.quantity ?? 0),
          bonus: Number(line.bonus || 0) || null,
        })),
        totals: [{ label: tr("إجمالي الكمية"), value: lines.reduce((sum: number, line: any) => sum + Number(line.qnty ?? line.quantity ?? 0) + Number(line.bonus || 0), 0), strong: true }],
        notes: String(order?.general_notes || order?.notes || ""),
      }
      const result = await printVoucher(document)
      // إرسال واتساب ليس طباعة: لا تُعلَّم الطلبية "مطبوعة"
      if (result.method !== "whatsapp" && Number(order?.id) > 0) {
        const savedUser = sessionStorage.getItem("erp_user") || localStorage.getItem("erp_user")
        const user = savedUser ? JSON.parse(savedUser) : null
        await fetch(`/api/orders/sales/${order.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...(user?.id ? { "x-user-id": String(user.id) } : {}) },
          body: JSON.stringify({ printed: 1 }),
        })
        setState((prev) => ({ ...prev, formData: { ...prev.formData, printed: 1 } }))
      }
      if (result.method === "service") Util.showSuccessMessage(message, "تم إرسال الطلبية إلى الطابعة")
      else if (result.warning) Util.showErrorMessage(message, tr("تمت الطباعة عبر المتصفح — خدمة الطباعة غير متاحة: {0}", result.warning))
    } catch (error) {
      Util.showErrorMessage(message, error instanceof Error ? error.message : tr("تعذرت الطباعة"))
    } finally {
      setLoading(false)
      setTimeout(() => {
        referenceNumberRef.current?.focus();
      }, 1000)
    }
  };

  async function handleSaveOrder(orderToSave: any, isNewRecord: boolean, showPrintPrompt = true): Promise<boolean> {

    // ✅ HARD LOCK FIRST
    if (isSaving.current) return false;
    isSaving.current = true;

    try {
      console.log("[v0] Starting save process...");

      if (!validateOrder()) return false;

      const savedUser =
        sessionStorage.getItem("erp_user") ||
        localStorage.getItem("erp_user");

      if (!savedUser) {
        Util.showErrorMessage(message, tr("المستخدم غير معرف يرجى تسجيل الدخول من جديد"));
        return false;
      }

      const user = JSON.parse(savedUser);

      if (!user?.id) {
        Util.showErrorMessage(message, tr("المستخدم غير معرف يرجى تسجيل الدخول من جديد"));
        return false;
      }

      const orderData = {
        id: state.formData.id,
        order_number: state.formData.order_number,
        order_date: state.formData.order_date,
        customer_id: state.formData.customer_id,
        customer_name: state.formData.customer_name,
        customer_phone: state.formData.customer_phone,
        salesman_id: state.formData.salesman || null,
        currency_id: state.formData.currency_id || 0,
        exchange_rate: state.formData.exchange_rate || 1.0,
        delivery_date: state.formData.delivery_date
          ? new Date(state.formData.delivery_date).toISOString()
          : null,
        discount_amount: totals.discount,
        discount_type: state.formData.discount_type === "percentage" ? 1 : 2,
        vat_amount: totals.tax,
        vat_percent: state.formData.vat_percent,
        total_amount: totals.total,
        order_type: vch_type,
        reference_number: state.formData.reference_number,
        order_status: state.formData.order_status || 1,
        order_status2: state.formData.order_status2 || 1,
        order_decision: state.formData.order_decision || 1,
        delivery_address: state.formData.delivery_address || "",
        shipping_cost: state.formData.shipping_cost || 0,
        other_charges: state.formData.other_charges || 0,
        general_notes: state.formData.general_notes || "",
        internal_notes: state.formData.internal_notes || "",
        delivery_notes: state.formData.delivery_notes || "",
        received_by: state.formData.received_by || "",
        customer_order_no: state.formData.customer_order_no || "",
        user_id: user.id,
        branch_id: state.formData.branch_id ?? activeBranchId ?? null,
      };

      const items = CollectionView.items.map((item) => ({
        product_id: item.id,
        product_name: item.name,
        quantity: Number(item.qnty) || 0,
        price: Number(item.price) || 0,
        bonus: Number(item.bonus) || 0,
        discount: Number(item.discount) || 0,
        barcode: item.barcode || null,
        unit_id: item.unit_id,
        store_id: item.store_id,
        delivered_quantity: 0,
        expiry_date: item.expiry_date || null,
        batch_number: item.batch || null,
        item_status: item.item_status,
        order_item_id: item.order_item_id ?? null,
        name: item.name,
        selected_attributes: item.selected_attributes || {},
        specifications: { ...(item.specifications || {}), product: item.specifications?.product || item.selected_attributes || {}, reviewed: true, measurement: { measurment_id: Number(item.measurment_id || 1), length: item.length ?? null, width: item.width ?? null, height: item.height ?? null, count: item.count ?? null } },
      }));

      const response = await fetch("/api/orders/sales", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ orderData, items }),
      });

      if (!response.ok) {
        const responseText = await response.text();

        let errorData;
        try {
          errorData = JSON.parse(responseText);
        } catch {
          errorData = { error: `HTTP ${response.status}: ${responseText}` };
        }

        Util.showErrorMessage(
          message,
          errorData.error || tr("فشل في حفظ طلبية المبيعات")
        );
        return false;
      }

      const result = await response.json();

      // Keep the parent list and toolbar navigation in sync immediately after a
      // successful save instead of waiting for the order dialog to close.
      await onOrderSaved?.(result);

      const id = result.id;

      const orderDataBackup = {
        ...state.formData,
        id,
      };

      const itemsBackup = items.map((item) => ({ ...item }));

      Util.showSuccessMessage(message);
      lastVchBook.current = state.formData.vch_book;

      if (showPrintPrompt) {
        popupHasCalled();
        setAlertMessage(tr("هل تريد طباعة الطلبية؟"));
        setState((prev) => ({ ...prev, FormDataBackup: orderDataBackup }));
        CollectionViewBackupRef.current = itemsBackup;
        setShowAlert(true);
      }

      reset_order();
      return true;

    } finally {
      // ✅ ALWAYS RELEASE LOCK
      isSaving.current = false;
    }
  }

  const handleDeleteClick = (checkUnsaved: any) => {
    let newFormData = {
      form: getFormChangeSnapshot(state.formData),
      order_date: state.formData.order_date,
      customer_id: state.formData.customer_id,
      customer_name: state.formData.customer_name,

      currency_id: state.formData.currency_id,
      exchange_rate: state.formData.exchange_rate,
      items: getItemsChangeSnapshot(CollectionView.items),
      //total: totals.total,
    };
    const currentHash = getFormDataHash(newFormData);
    if (checkUnsaved === true && currentHash !== initialHash.current) {
      setShowUnsaved(true)
      return
    }

    if (!state.formData.id) {
      toast.current?.show({
        severity: 'warn',
        summary: tr("تنبيه"),
        detail: tr("لا يوجد طلبية لحذفها"),
        life: 3000
      });
      return;
    }
    if (![1, 2].includes(Number(state.formData.order_status))) {
      Util.showErrorMessage(message, tr("لا يمكن حذف الطلبية إلا عندما تكون حالتها غير جاهز أو جاهز"))
      return
    }
    message.current?.clear();
    if (state.formData.is_exported) {
      Util.showErrorMessage(message, tr("الطلبية معتمدة الى النظام المحاسبي لن تتم عملية الحذف"));

      //Util.showInfoToast(toast.current, "الطلبية مرحلة الى النظام المحاسبي لن تتم عملية الحفظ");
      return;
    }
    if (state.formData.id > 0 && state.formData.order_decision >= 4) {
      Util.showErrorMessage(message, tr("الطلبية معتمدة/مدققة لن تتم عملية الحذف"));

      return;
    }

    setShowConfirm(true);
    popupHasCalled()
  };

  const confirmDelete = React.useCallback(async () => {
    console.log("CONFIRM CLICKED");

    setShowConfirm(false);
    popupHasClosed();

    if (isDeleting.current) return;
    isDeleting.current = true;

    try {
      await handleDeleteOrder(state.formData);
    } finally {
      isDeleting.current = false;
    }
  }, [state.formData]);
  async function handleDeleteOrder(orderToDelete: SalesOrder): Promise<void> {
    if (!state.formData || !state.formData.id) {
      throw new Error(tr("لا توجد طلبية محددة للحذف"))
    }
    const savedUser = sessionStorage.getItem("erp_user") || localStorage.getItem("erp_user")
    if (!savedUser) {
      Util.showErrorMessage(message, tr("المستخدم غير معرف يرجى تسجيل الدخول من جديد"))
      return
    }
    const user = JSON.parse(savedUser)
    if (!user || !user.id) {
      Util.showErrorMessage(message, tr("المستخدم غير معرف يرجى تسجيل الدخول من جديد"))
      return
    }
    setLoading(true)

    const response = await fetch(`/api/orders/sales/${state.formData.id}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        "x-user-id": user.id, // <-- هنا تمرر user_id
      },
    });
    if (!response.ok) {
      setLoading(false)
      const payload = await response.json().catch(() => null)
      const detail = payload?.error || "فشل في حذف الطلبية"
      Util.showErrorMessage(message, detail)
      return
    }
    Util.showSuccessMessage(message, 'تم حذف الطلبية بنجاح ✅')
    reset_order()
    setLoading(false)


  }

  // Handle navigation for UniversalToolbar
  const handleNavigate = (direction: "first" | "previous" | "next" | "last") => {
    loadOrderData(direction, undefined, undefined, true)
  }


  const handleSave = async (showPrintPrompt = true): Promise<boolean> => {
    if (isHandlingSave.current) return false;
    isHandlingSave.current = true;
    message.current?.clear();

    if (state.formData.is_exported) {
      Util.showErrorMessage(message, tr("الطلبية معتمدة الى النظام المحاسبي لن تتم عملية الحفظ"));

      //Util.showInfoToast(toast.current, "الطلبية مرحلة الى النظام المحاسبي لن تتم عملية الحفظ");
      return false;
    }
    if (state.formData.id > 0 && state.formData.order_decision >= 4) {
      Util.showErrorMessage(message, tr("الطلبية معتمدة/مدققة لن تتم عملية التعديل"));

      return false;
    }
    setState((prev) => ({ ...prev, isSaving: true }))
    try {
      // Check if it's an existing order or a new one
      const isNewRecord = !state.formData.id

      // Call the saveRecord from useRecordNavigation hook
      // We need to construct a minimal SalesOrder object for saveRecord
      const currentOrderForNavigation = {
        ...createNewOrder(), // Start with a fresh object
        id: state.formData.id || 0, // Use current ID if exists, otherwise 0
        order_number: state.formData.order_number,
        order_date: state.formData.order_date,
        customer_name: state.formData.customer_name,
        customer_id: state.formData.customer_id || 0,
        total_amount: totals.total,
        order_status: state.formData.order_status,
        order_status2: state.formData.order_status2,
        financial_status: state.formData.financial_status,
        delivery_date: state.formData.delivery_date ? new Date(state.formData.delivery_date) : new Date(),
        salesman: state.formData.salesman,
        currency_id: state.formData.currency_id,
        exchange_rate: state.formData.exchange_rate,
        notes: state.formData.notes,
        // Add other relevant fields if needed by useRecordNavigation for its save logic
      }

      return await handleSaveOrder(currentOrderForNavigation, isNewRecord, showPrintPrompt)
      //alert("تم حفظ الطلبية بنجاح")

      // After successful save, update the state with the latest data if it was a new record
      /*if (isNewRecord) {
        // If the save operation returns the saved data, update formData accordingly
        // For now, we assume saveRecord implicitly updates the navigation state and potentially returns the saved data.
        // If not, we might need to re-fetch or update state based on API response.
        // A common pattern is that saveRecord might return the saved item, which then needs to be used to update state.
        // For simplicity here, we'll rely on the onOrderSaved callback.
        if (onOpenChange) {
          onOpenChange(false)
        } else {
          onCancel?.()
        }
      } else {
        // If it was an existing record, we might want to keep the dialog open or refresh data.
        // For now, we assume the onOrderSaved callback handles further actions.
      }*/
    } catch (err: any) {
      console.error("Error saving sales order:", err)
      showAlertDialog(err.message || tr("حدث خطأ أثناء حفظ البيانات"))
      return false
    } finally {
      setState((prev) => ({ ...prev, isSaving: false }))
      isHandlingSave.current = false;
    } 
  }
  

  const handleDelete = async () => {
    message.current?.clear();
    if (state.formData.is_exported) {
      Util.showErrorMessage(message, tr("الطلبية معتمدة الى النظام المحاسبي لن تتم عملية الحذف"));

      //Util.showInfoToast(toast.current, "الطلبية مرحلة الى النظام المحاسبي لن تتم عملية الحفظ");
      return;
    }
    if (state.formData.id > 0 && state.formData.order_decision >= 4) {
      Util.showErrorMessage(message, tr("الطلبية معتمدة/مدققة لن تتم عملية الحذف"));

      return;
    }
    setState((prev) => ({ ...prev, isDeleting: true }))
    try {
      // The deleteRecord from useRecordNavigation hook handles the deletion logic
      // It expects the currentRecord to be passed or it uses the internally tracked current record.
      await deleteRecord()
      showAlertDialog(tr("تم حذف الطلبية بنجاح"))

      // Close the dialog after deletion
      if (onOpenChange) {
        onOpenChange(false)
      } else {
        onCancel?.()
      }
    } catch (err: any) {
      console.error("Error deleting sales order:", err)
      showAlertDialog(err.message || tr("حدث خطأ أثناء حذف البيانات"))
    } finally {
      setState((prev) => ({ ...prev, isDeleting: false }))
    }
  }

  const handleClone = async () => {
    if (!state.formData) return;
    if (Number(state.formData.id) > 0) logVoucherAudit({ action: "clone", source: "order", voucher_id: Number(state.formData.id) })

    setLoading(true);
    const order_num = await generateOrderNumber()
    try {
      // 1️⃣ Clone the form data
      const clonedFormData = {
        ...state.formData,
        id: 0, // reset ID to insert as new order
        order_number: order_num, // generate new number
        order_date: new Date().toISOString().split("T")[0], // today
        delivery_date: new Date().toISOString().split("T")[0], // today
        order_status: 1,
        order_status2: 1,
        printed: 0,
        is_exported: 0
      };

      // 2️⃣ Reset any collection views/items if needed
      // For example: clonedFormData.items = [];

      // 3️⃣ Update state
      setState((prev) => ({
        ...prev,
        formData: clonedFormData,
      }));

      CollectionView.items.forEach((item: any) => {
        item.item_status = 1
        // أسطر الطلبية الجديدة لا ترتبط بأسطر الطلبية الأصلية (حالة الإرسال/الكميات المُرسَلة)
        item.order_item_id = null
      })
      CollectionView.refresh()

      // 4️⃣ Focus on first input (order date)
      setTimeout(() => orderdateRef.current?.focus(), 50)
    } catch (err) {
      console.error("Failed to clone order:", err);
    } finally {
      setLoading(false);
    }
  };

  const popupHasCalled = () => {
    doHotKeys.current = false
  };
  const popupHasClosed = () => {
    doHotKeys.current = true

  };

  const focusReferenceThenNext = () => {
    setTimeout(() => {
      const current = referenceNumberRef.current
      if (!current) return

      current.focus()
      current.select?.()

      const focusable = Array.from(
        document.querySelectorAll<HTMLElement>(
          'input:not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null)

      const index = focusable.indexOf(current)
      if (index !== -1) {
        const next = focusable[index + 1] || focusable[0]
        next.focus()
        if (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement) {
          next.select()
        }
      }
    }, 50)
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (!workspaceTabActive.current) return;
      if (!doHotKeys.current) return;

      if (e.key === "Enter" && skipNextEnterRef.current) {
        e.preventDefault();
        e.stopPropagation();
        skipNextEnterRef.current = false;
        return;
      }

      if (e.key === "Enter" && Date.now() < suppressEnterUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      const target = e.target as HTMLElement;
      const tag = target?.tagName;
      if (e.key === "Enter") {
        // Allow Enter in textarea
        if (tag === "TEXTAREA") return;

        e.preventDefault();

        const focusable = Array.from(
          document.querySelectorAll<HTMLElement>(
            'input:not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter(el => el.offsetParent !== null); // visible only

        const index = focusable.indexOf(document.activeElement as HTMLElement);

        if (index !== -1) {
          const next = focusable[index + 1] || focusable[0]; // 🔁 loop
          next.focus();
          (next as HTMLInputElement).select?.(); // auto-select text if input
        }
        return;
      }
      // F3 حفظ / F9 حذف / F4 نسخ: UniversalToolbar (lib/hotkeys.ts)
      if (e.key === "ESC") {
        e.preventDefault();
        onCancel?.();
      }
      if (e.key === "F12" && e.ctrlKey) {


        e.preventDefault();
        importOrderFromExcel(true);
        // Create a hidden input element to open file picker

      }
    };

    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [doHotKeys, handleSave, handleDelete, close]);

  const importOrderFromExcel = (checkUnsaved = true) => {

    let newFormData = {
      form: getFormChangeSnapshot(state.formData),
      order_date: state.formData.order_date,
      customer_id: state.formData.customer_id,
      customer_name: state.formData.customer_name,
      delivery_date: state.formData.delivery_date,
      currency_id: state.formData.currency_id,
      exchange_rate: state.formData.exchange_rate,
      items: getItemsChangeSnapshot(CollectionView.items),
      //total: totals.total,
    };
    const currentHash = getFormDataHash(newFormData);
    if (checkUnsaved && currentHash !== initialHash.current && initialHash.current != 0) {
      setShowUnsaved(true);
      setNextFunction(() =>
        () => importOrderFromExcel(false)
      );
      return;
    }
    reset_order();
    setExcelLinesOpen(true);
  }
  // استيراد الأسطر من Excel بالمحرك الموحّد: مطابقة الأعمدة ومراجعة الأصناف غير الموجودة قبل إضافتها للشبكة
  const [excelLinesOpen, setExcelLinesOpen] = useState(false);
  const importExcelLines = async (products: Product[]) => {
    setFromExcelRef.current = true
    await FillItem(products);
  };

  // نماذج العملاء والأصناف المعلَّمة "إضافة الأصناف تلقائياً في الحركات عند اختيار العميل": عند اختيار العميل في
  // طلبية جديدة تُضاف أصناف نماذجه الفعّالة بتاريخ الطلبية — عبر FillItem نفسها، دون تكرار صنف موجود.
  const fillItemRef = useRef(FillItem);
  fillItemRef.current = FillItem;
  const autoAddedForRef = useRef("");
  useEffect(() => {
    const accountId = Number(state.formData?.customer_id) || 0;
    if (Number(state.formData?.id) > 0 || !accountId) {
      if (!accountId) autoAddedForRef.current = "";
      return;
    }
    const orderDate = String(state.formData?.order_date || "").slice(0, 10);
    const key = `${accountId}:${orderDate}`;
    if (autoAddedForRef.current === key) return;
    autoAddedForRef.current = key;
    let cancelled = false;
    let finished = false;
    void (async () => {
      try {
        const query = new URLSearchParams({ account_id: String(accountId), auto: "1", ...(orderDate ? { date: orderDate } : {}) });
        const templateData = await fetch(`/api/customer-product-templates/customer-products?${query}`, { cache: "no-store" }).then((response) => response.ok ? response.json() : null);
        const existing = new Set((CollectionView.items || []).map((row: any) => Number(row?.id)).filter(Boolean));
        const ids: number[] = (Array.isArray(templateData?.product_ids) ? templateData.product_ids : []).map(Number).filter((id: number) => !existing.has(id));
        if (cancelled || !ids.length) return;
        const products = await fetch(`/api/inventory/products?priceCategoryId=${priceCategoryIdRef.current || 1}&activeOnly=true&ids=${ids.join(",")}`, { cache: "no-store" }).then((response) => response.ok ? response.json() : []);
        if (cancelled || !Array.isArray(products) || !products.length) return;
        const ordered = ids.map((id) => products.find((product: any) => Number(product.id) === id)).filter(Boolean);
        appendItemsRef.current = true;
        try { await fillItemRef.current(ordered); } finally { appendItemsRef.current = false; }
        toast.current?.show({ severity: "info", summary: tr("أصناف نموذج العميل"), detail: tr("أُضيف {0} صنف{1}", ordered.length, templateData?.templates?.length ? ` من: ${templateData.templates.map((row: any) => row.name || row.code).join("، ")}` : ""), life: 4000 });
      } catch (error) {
        console.error("Failed to auto-add customer template items", error);
      } finally {
        finished = true;
      }
    })();
    return () => {
      cancelled = true;
      if (!finished && autoAddedForRef.current === key) autoAddedForRef.current = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.formData?.customer_id, state.formData?.id, state.formData?.order_date]);
  const filteredCustomers = state.customers.filter(
    (customer) =>
      customer.customer_name.toLowerCase().includes(state.customerSearch.toLowerCase()) ||
      customer.customer_code.toLowerCase().includes(state.customerSearch.toLowerCase()),
  )
  const initialHash = useRef(0);
  const initialFullHash = useRef(0);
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
  const getFormChangeSnapshot = (form: OrderFormData) => {
    const editableKeys: Array<keyof OrderFormData> = [
      "branch_id", "order_number", "order_date", "invoice_number", "reference_number",
      "customer_id", "customer_name", "customer_code", "customer_address", "customer_tax_number",
      "customer_number", "customer_phone", "salesman", "sales_representative", "currency_id",
      "currency_name", "exchange_rate", "payment_terms", "delivery_date", "delivery_address",
      "delivery_notes", "order_status", "order_status2", "financial_status", "order_decision",
      "source", "order_source", "general_notes", "internal_notes", "discount_type",
      "discount_amount", "vat_percent", "shipping_cost", "other_charges", "vch_book",
      "received_by", "customer_order_no",
    ]
    return Object.fromEntries(editableKeys.map((key) => [key, form[key] ?? null]))
  };
  const getItemsChangeSnapshot = (items: any[] = []) => items.map((item: any) => ({
    id: Number(item.id || item.product_id || 0),
    code: String(item.code || item.product_code || ""),
    qnty: Number(item.qnty ?? item.quantity ?? 0),
    bonus: Number(item.bonus ?? item.bonus_quantity ?? 0),
    price: Number(item.price ?? item.unit_price ?? 0),
    discount: Number(item.discount ?? item.discount_percent ?? 0),
    unit_id: Number(item.unit_id || 0),
    store_id: Number(item.store_id || 0),
    item_status: Number(item.item_status || 1),
  }));

  // لقطة "بلا تعديلات" كانت تُؤخذ فور فتح الطلبية، قبل أن يصل رقم الطلبية المُولَّد (طلب للخادم) والفرع الافتراضي
  // والعملة وسعر الصرف — فتظهر نافذة "تم تعديل السجل" بمجرد فتح الطلبية وإغلاقها. قبل أول تفاعل فعلي من
  // المستخدم (نقرة/مفتاح داخل الطلبية) يُعدّ كل تغيير تلقائياً وتُحدَّث اللقطتان (نفس صيغتي المقارنة أدناه).
  const userTouchedRef = useRef(false)
  const rebaselineChangeHashes = (formData: typeof state.formData) => {
    const form = getFormChangeSnapshot(formData)
    const items = getItemsChangeSnapshot(CollectionView.items)
    initialHash.current = getFormDataHash({
      form,
      order_date: formData.order_date,
      customer_id: formData.customer_id,
      customer_name: formData.customer_name,
      delivery_date: formData.delivery_date,
      currency_id: formData.currency_id,
      exchange_rate: formData.exchange_rate,
      items,
    })
    initialFullHash.current = getFormDataHash({ form, items })
  }
  useEffect(() => {
    if (!open || userTouchedRef.current || initialFullHash.current === 0) return
    rebaselineChangeHashes(state.formData)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.formData, open])

  const [currentOrderId, setCurrentOrderId] = useState<number>(0);
  const loadOrderData = async (
    navigationType: "first" | "previous" | "next" | "last" | "Byid" | "ByCode",
    orderId?: number,
    orderCode?: string,
    checkUnsaved: boolean = true
  ) => {
    let newFormData = {
      form: getFormChangeSnapshot(state.formData),
      order_date: state.formData.order_date,
      customer_id: state.formData.customer_id,
      customer_name: state.formData.customer_name,
      delivery_date: state.formData.delivery_date,
      currency_id: state.formData.currency_id,
      exchange_rate: state.formData.exchange_rate,
      items: getItemsChangeSnapshot(CollectionView.items),
      //total: totals.total,
    };
    const currentFullHash = getFormDataHash({
      form: newFormData.form,
      items: newFormData.items,
    })
    if (checkUnsaved && initialFullHash.current !== 0 && currentFullHash !== initialFullHash.current) {
      setShowUnsaved(true);
      setNextFunction(() =>
        () => loadOrderData(navigationType, orderId, orderCode, false)
      );
      return;
    }

    setLoading(true)
    try {
      /*if (!hasPermission("orders-view")) {
        toast.current?.show({
          severity: "error",
          detail: "لا يوجد لديك صلاحية عرض الطلبيات",
          life: 3000,
        });
        return;
      }*/

      const url = new URL(
        `/api/orders/navigation/${navigationType}`,
        location.origin
      );
      url.searchParams.set("currentId", String(state.formData.id || 0));
      url.searchParams.set("vch_book", state.formData.vch_book?.toString() ?? "");
      url.searchParams.set("order_type", vch_type?.toString() ?? "1");
      // ---- navigation params ----
      if (navigationType === "Byid" && orderId) {
        url.searchParams.set("id", String(orderId));
      }

      if (navigationType === "ByCode" && orderCode) {
        url.searchParams.set("order_number", orderCode);
      }

      console.log("Fetching order data from URL:", url.toString());
      console.log("Current Order ID:", state.formData.id);
      const res = await fetch(url.toString());
      const order = await res.json();
      console.log("Fetched order data:", order);
      if (!order?.id) {
        Util.showErrorToast(toast.current, navigationType === "previous" || navigationType === "first"
          ? tr("بداية السجلات")
          : navigationType === "ByCode" ? tr("لم يتم العثور على الطلبية") : tr("نهاية السجلات"));

        setLoading(false)
        return;
      }
      if (order.id === currentOrderId && navigationType !== "ByCode") {
        setLoading(false)
        return;
      }

      // ---- map items, payments, etc if needed ----
      const mappedOrder = {
        ...order,
        items: order.items ?? [],
        payments: order.payments ?? [],
      };
      console.log("order ", order)
      function toLocalDateString(dateStr: string) {
        const date = new Date(dateStr);
        const offset = date.getTimezoneOffset() * 60000; // convert offset to ms
        const localDate = new Date(date.getTime());
        return localDate.toISOString().split("T")[0]; // "YYYY-MM-DD"
      }

      // Usage
      const onlyOrderDate = toLocalDateString(order.order_date);
      const onlyDeliveryDate = toLocalDateString(order.delivery_date);

      setState((prev) => ({
        ...prev,
        formData: {
          ...prev.formData,
          ...order,
          order_date: onlyOrderDate, // only date part
          delivery_date: onlyDeliveryDate,
          vch_book: mappedOrder.vch_book || mappedOrder.order_number?.[1] || lastVchBook.current || initialFormData.vch_book,
          salesman: mappedOrder.salesman_id ? mappedOrder.salesman_id : "-1",
          discount_type: mappedOrder.discount_type === 1 ? "percentage" : "amount",
          discount_amount: mappedOrder.discount_type === 1 ? Number(mappedOrder.discount_amount) * 100 / (Number(mappedOrder.total_amount) + Number(mappedOrder.discount_amount) - Number(mappedOrder.vat_amount)) : mappedOrder.discount_amount
        },

      }));
      priceCategoryIdRef.current = mappedOrder.pricecategory

      if (mappedOrder.items?.length) {
        let ser = 1;
        const updatedItems = mappedOrder.items.map((item: any, index: number) => {
          const quantity = Number(item.qnty ?? item.quantity ?? 0) || 0
          const unitPrice = Number(item.price || 0)
          return {
            ...item,
            ser: index + 1,
            id: item.product_id,
            item_id: item.product_id,
            code: item.product_code,
            name: item.product_name,
            price: unitPrice,
            price_incl_tax: calculateInclusivePrice(unitPrice, Number(mappedOrder.vat_percent ?? state.formData.vat_percent ?? 0)),
            unit_id: item.unit_id,
            store_id: item.store_id,
            store_name: item.store_name,
            units: item.units,
            qnty: quantity,
            bonus: Number(item.bonus_quantity ?? item.bonus ?? 0),
            amount: item.amount ?? quantity * unitPrice,
            batch: item.batch ?? "",
            expiry_date: item.expiry_date ?? "",
            discount: Number(item.discount ?? item.discount_percentage ?? 0),
            // السجل المحفوظ يحتفظ بحالته من قاعدة البيانات؛ السجلات القديمة التي لا تحمل
            // item_status ترث حالة الطلبية الحالية.
            item_status: Number(item.item_status ?? mappedOrder.order_status ?? 1),
            order_item_id: Number(item.id || 0) || null,
          }
        });
        // Replace the CollectionView contents with the loaded items
        try {
          CollectionView.sourceCollection.splice(0, CollectionView.sourceCollection.length);
          updatedItems.forEach((it: any) => CollectionView.sourceCollection.push(it));
        } catch (e) {
          // Fallback: assign directly if splice is not available
          // @ts-ignore
          CollectionView.sourceCollection = updatedItems;
        }
        CollectionView.refresh();
      } else {
        // Ensure grid has at least one empty row when no items
        CollectionView.sourceCollection.splice(0, CollectionView.sourceCollection.length);
        const newRow = { ser: 1 };
        CollectionView.sourceCollection.push(newRow);
        CollectionView.refresh();
      }


      let newFormData = {
        form: getFormChangeSnapshot({
          ...state.formData,
          ...order,
          order_date: onlyOrderDate,
          delivery_date: onlyDeliveryDate,
          vch_book: mappedOrder.vch_book || mappedOrder.order_number?.[1] || lastVchBook.current || initialFormData.vch_book,
          salesman: mappedOrder.salesman_id ? mappedOrder.salesman_id : "-1",
          discount_type: mappedOrder.discount_type === 1 ? "percentage" : "amount",
          discount_amount: mappedOrder.discount_type === 1 ? Number(mappedOrder.discount_amount) * 100 / (Number(mappedOrder.total_amount) + Number(mappedOrder.discount_amount) - Number(mappedOrder.vat_amount)) : mappedOrder.discount_amount,
        }),
        order_date: onlyOrderDate,
        customer_id: mappedOrder.customer_id,
        customer_name: mappedOrder.customer_name,
        delivery_date: onlyDeliveryDate,
        currency_id: mappedOrder.currency_id,
        exchange_rate: mappedOrder.exchange_rate,
        items: getItemsChangeSnapshot(CollectionView.items),
        //total: Number(mappedOrder.total_amount),
      };
      const newHash = getFormDataHash(newFormData);
      console.log("newFormData ", newFormData)
      userTouchedRef.current = false
      initialHash.current = newHash;
      initialFullHash.current = getFormDataHash({
        form: newFormData.form,
        items: newFormData.items,
      });

      setCurrentOrderId(order.id);
    } catch (err) {
      console.error("loadOrderData error:", err);
    }
    finally {
      setLoading(false)
      setTimeout(() => {
        orderdateRef.current?.focus();
      }, 50)

    }
  };

  // Redefine handleNew to match the expected signature for UniversalToolbar
  const handleNewRecord = (checkUnsaved: any) => {

    let newFormData = {
      form: getFormChangeSnapshot(state.formData),
      order_date: state.formData.order_date,
      customer_id: state.formData.customer_id,
      customer_name: state.formData.customer_name,
      delivery_date: state.formData.delivery_date,
      currency_id: state.formData.currency_id,
      exchange_rate: state.formData.exchange_rate,
      items: getItemsChangeSnapshot(CollectionView.items),
      //total: totals.total,
    };
    const currentHash = getFormDataHash(newFormData);
    if (checkUnsaved === true && currentHash !== initialHash.current) {
      setShowUnsaved(true)
      setNextFunction(() => () => reset_order());
      return
    }
    setEditingOrder?.(null)
    // Reset form state to initial values for a new order
    reset_order()
  }

  const reset_order = (vchBookOverride?: string) => {
    setLoading(true)
    const resolvedVchBook = vchBookOverride || lastVchBook.current || initialFormData.vch_book;
    console.log("reset_order resolvedVchBook ", resolvedVchBook, " lastVchBook.current ", lastVchBook.current, " initialFormData.vch_book ", initialFormData.vch_book)
    setState((prev) => ({
      ...prev, // Keep existing states like customers, products etc.
      formData: { ...initialFormData, vat_percent: defaultVatPercentRef.current, vch_book: resolvedVchBook },
      customerSearch: "",
      activeTab: "basic", // Reset to basic tab
      showCustomerSearch: false,
      showProductSearch: false,
      activeItemId: null,
      showLotSelector: false,
      selectedProductForLots: null,
      selectedItemIdForLots: null,
    }))
    try {
      CollectionView.sourceCollection.splice(0);
      CollectionView.refresh();
    } catch {
      // Ignore stale-grid refreshes when the grid has been recreated after returning from inactivity.
    }
    const newRow = { ser: 1 };
    try {
      CollectionView.sourceCollection.push(newRow);
      CollectionView.refresh();
    } catch {
      // Ignore stale-grid refreshes when the grid has been recreated after returning from inactivity.
    }
    setTimeout(() => {
      focusGrid()
    }, 10)
    console.log("initialFormData before reset ", initialFormData)
    generateOrderNumber(resolvedVchBook)
    setLoading(false)
    const orderDate = new Date(initialFormData.order_date ?? new Date());

    console.log("initialFormData ", initialFormData)
    let newFormData = {
      form: getFormChangeSnapshot({ ...initialFormData, vat_percent: defaultVatPercentRef.current, vch_book: resolvedVchBook }),
      order_date: initialFormData.order_date,
      customer_id: initialFormData.customer_id,
      customer_name: initialFormData.customer_name,
      delivery_date: initialFormData.delivery_date,
      currency_id: initialFormData.currency_id,
      exchange_rate: initialFormData.exchange_rate,
      items: getItemsChangeSnapshot([{ ser: 1 }]),
      //total: 0
    };
    const currentHash = getFormDataHash(newFormData);
    userTouchedRef.current = false
    initialHash.current = currentHash;
    initialFullHash.current = getFormDataHash({
      form: newFormData.form,
      items: newFormData.items,
    });

    setTimeout(() => {
      orderdateRef.current?.focus();
    }, 50)
    setCurrentOrderId(0)
    priceCategoryIdRef.current = 1
  }
  const focusGrid = () => {
    const grid = gridRef.current?.flex;
    if (!grid) return;
    setTimeout(() => {
      const lastRowIndex = CollectionView.items.length - 1;
      const itemNoColIndex = grid.columns.findIndex((col: wjGrid.Column) => col.binding === 'code');
      if (lastRowIndex >= 0 && itemNoColIndex >= 0) {
        grid.select(new wjGrid.CellRange(lastRowIndex, itemNoColIndex));
      }
    }, 100);
  }
  const handleCancel = () => {
    // Reset form state
    setState((prev) => ({
      ...prev, // Keep existing states like customers, products etc.
      formData: initialFormData,
      customerSearch: "",
      activeTab: "basic", // Reset to basic tab
    }))

    if (onOpenChange) {
      onOpenChange(false)
    } else {
      onCancel?.()
    }
  }

  const handleLotSelection = (itemId: string, productId: number, productName: string, quantity: number) => {
    const product = state.products.find((p) => p.id === productId)
    if (!product) return

    setState((prev) => ({
      ...prev,
      showLotSelector: true,
      selectedProductForLots: product,
      selectedItemIdForLots: itemId,
    }))
  }

  const handleLotsSelected = (selectedLots: any[]) => {
    if (!state.selectedItemIdForLots) return

    const itemId = state.selectedItemIdForLots

    // Update the item with lot information
    if (selectedLots.length > 0) {
      const firstLot = selectedLots[0]
      updateOrderItem(itemId, "lot_id", firstLot.lot_id)
      updateOrderItem(itemId, "expiry_date", firstLot.expiry_date || "")
      updateOrderItem(itemId, "batch_number", firstLot.lot_number || "")
      updateOrderItem(itemId, "unit_price", firstLot.unit_cost || 0)

      // If multiple lots, store the allocation info
      if (selectedLots.length > 1) {
        updateOrderItem(itemId, "notes", `متعدد الدفعات: ${selectedLots.map((l) => l.lot_number).join(", ")}`)
      }

      // Store lot allocation data for later use
      setState((prev) => ({
        ...prev,
        orderItems: prev.orderItems.map((item: any) =>
          item.id === itemId ? { ...item, lotAllocations: selectedLots } : item,
        ),
      }))
    }

    setState((prev) => ({
      ...prev,
      showLotSelector: false,
      selectedProductForLots: null,
      selectedItemIdForLots: null,
    }))
  }

  const handleReport = () => {
    setShowReport(true)
  }

  const handleExportExcel = async () => {
    setShowReport(true)
  }

  const handlePrint = (showMsg = true) => {
    printOrder(state.formData, CollectionView.items, {}, showMsg)
  }

  // حالة "تم طباعتها مستودعات" للطلبية المعروضة
  useEffect(() => {
    const orderId = Number(state.formData.id) || 0
    if (!printByWarehouseEnabled || !orderId) { setWarehousesPrinted(false); return }
    let cancelled = false
    fetch(`/api/orders/warehouse-print?order_id=${orderId}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => { if (!cancelled) setWarehousesPrinted(Boolean(data?.printed)) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [printByWarehouseEnabled, state.formData.id])

  // توزيع أصناف الطلبية على مستودعاتها وطباعة كل مجموعة على الطابعة الافتراضية لمستودعها
  const printByWarehouses = async (confirmed = false) => {
    const orderId = Number(state.formData.id) || 0
    if (!orderId) { Util.showErrorMessage(message, tr("يجب حفظ الطلبية أولاً")); return }
    if (warehousesPrinted && !confirmed) { setShowWarehouseReprintConfirm(true); return }
    const lines = ((CollectionView?.items as any[]) ?? []).filter((item) => (Number(item?.product_id ?? item?.id) || 0) > 0 && Number(item?.qnty || 0) > 0)
    if (!lines.length) { Util.showErrorMessage(message, tr("لا توجد أصناف للطباعة")); return }
    setWarehousePrinting(true)
    try {
      const response = await fetch(`/api/orders/warehouse-print?order_id=${orderId}`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error || tr("تعذر تحميل بيانات المستودعات"))
      const warehouseById = new Map<number, any>((data.warehouses || []).map((row: any) => [Number(row.id), row]))
      const groups = new Map<number, any[]>()
      for (const line of lines) {
        const storeId = Number(line.store_id) || 0
        groups.set(storeId, [...(groups.get(storeId) || []), line])
      }
      const { settings, company } = await loadVoucherPrintSettings(1)
      const failures: string[] = []
      for (const [storeId, groupLines] of groups) {
        const warehouse = warehouseById.get(storeId)
        const warehouseName = warehouse?.name || groupLines[0]?.store_name || (storeId ? `مستودع ${storeId}` : "بدون مستودع")
        const document: PrintDocument = {
          voucherTypeId: 1,
          title: tr("طلبية مبيعات — {0}", warehouseName),
          code: String(state.formData.order_number || ""),
          date: String(state.formData.order_date || "").slice(0, 10),
          fields: [
            { label: tr("العميل"), value: state.formData.customer_name || "" },
            { label: tr("المستودع"), value: warehouseName },
            { label: tr("المندوب"), value: (state.formData as any).salesman || "" },
          ],
          columns: [
            { key: "ser", label: "#", align: "center", weight: 0.5 },
            { key: "code", label: tr("رقم الصنف"), weight: 1.3 },
            { key: "name", label: tr("اسم الصنف"), weight: 3 },
            { key: "unit", label: tr("الوحدة"), weight: 1 },
            { key: "qnty", label: tr("الكمية"), align: "end", weight: 1, numeric: true },
            { key: "bonus", label: tr("البونص"), align: "end", weight: 0.9, numeric: true },
          ],
          rows: groupLines.map((line, index) => ({
            ser: index + 1,
            code: line.code || line.product_code || "",
            product_id: line.product_id ?? null,
            item_image: line.image_url || line.product_image || "",
            name: [line.name || line.product_name || "", line.attribute_summary ? `(${line.attribute_summary})` : ""].filter(Boolean).join(" "),
            unit: line.unit_name || "",
            qnty: Number(line.qnty || 0),
            bonus: Number(line.bonus || 0) || null,
          })),
          totals: [{ label: tr("إجمالي الكمية"), value: groupLines.reduce((sum, line) => sum + Number(line.qnty || 0) + Number(line.bonus || 0), 0), strong: true }],
          notes: String((state.formData as any).notes || (state.formData as any).note || ""),
        }
        try {
          await printVoucherWithSettings(document, { ...settings, printer_name: String(warehouse?.default_printer || "").trim() || settings.printer_name }, company)
        } catch (error) {
          failures.push(`${warehouseName}: ${error instanceof Error ? error.message : "تعذر الطباعة"}`)
        }
      }
      if (failures.length === groups.size) throw new Error(failures.join(" — "))
      await fetch("/api/orders/warehouse-print", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order_id: orderId }) })
      setWarehousesPrinted(true)
      if (failures.length) Util.showErrorMessage(message, tr("طُبعت بقية المستودعات، وتعذرت: {0}", failures.join(" — ")))
      else Util.showSuccessMessage(message, `تمت طباعة الطلبية على ${groups.size} مستودع`)
    } catch (error) {
      Util.showErrorMessage(message, error instanceof Error ? error.message : tr("تعذرت الطباعة حسب المستودع"))
    } finally {
      setWarehousePrinting(false)
    }
  }

  const guardToolbarAction = (action: () => void | Promise<void>) => {
    const currentFullHash = getFormDataHash({
      form: getFormChangeSnapshot(state.formData),
      items: getItemsChangeSnapshot(CollectionView.items),
    })
    if (initialFullHash.current !== 0 && currentFullHash !== initialFullHash.current) {
      setNextFunction(() => () => { void action() })
      setShowUnsaved(true)
      return
    }
    void action()
  }
  // تبديل الشاشة من القائمة/إغلاق التبويب/رجوع المتصفح/تحديث الصفحة مع تغييرات غير محفوظة ⇐ نفس نافذة
  // التحقق من التغييرات — كما في كاشير نقطة البيع (lib/navigation-guard.ts)
  useNavigationGuard(
    () => Boolean(open && initialFullHash.current !== 0 && getFormDataHash({ form: getFormChangeSnapshot(state.formData), items: getItemsChangeSnapshot(CollectionView.items) }) !== initialFullHash.current),
    (continueNavigation) => guardToolbarAction(continueNavigation),
  )


  const reportColumns = [
    { key: "order_number", label: tr("رقم الطلبية"), width: "120px" },
    { key: "order_date", label: tr("التاريخ"), width: "100px" },
    { key: "customer_name", label: tr("اسم العميل"), width: "200px" },

    { key: "total_amount", label: tr("المبلغ"), width: "100px" },
    { key: "salesman", label: tr("المندوب"), width: "120px" },
    { key: "delivery_date", label: tr("تاريخ التسليم"), width: "120px" },
  ]



  return (
    // الإغلاق (ESC أو زر X) يمر بالتحقق من التغييرات
    <Dialog open={open} onOpenChange={(next) => { if (next) return; guardToolbarAction(() => (onOpenChange ? onOpenChange(false) : handleCancel())) }}>
      <DialogContent
        inline={fullscreenEnabled && open}
        className={`sales-order-form
          h-[calc(100dvh-1rem)]
          max-h-[92vh]
          w-[calc(100vw-1rem)]
          max-w-[1400px]
          sm:h-[92vh]
          sm:w-[96vw]
          xl:w-[92vw]
          p-0
          gap-0
          flex
          flex-col
          overflow-hidden
          text-[13px]
          [&_label]:text-xs
          [&_input:not([type=checkbox])]:h-8
          [&_input:not([type=checkbox])]:px-2.5
          [&_.p-dropdown]:min-h-8
          [&_.p-dropdown-label]:py-1.5
          ${fullscreenEnabled && open ? "!end-0 !top-0 !h-full !max-h-full !w-full !max-w-none !translate-x-0 !translate-y-0 !rounded-none" : ""}
        `}
        dir={appDir()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => { if (!doHotKeys.current || showUnsaved) event.preventDefault(); else keepDialogOpenOnEscape(event) }}
        onPointerDownCapture={() => { userTouchedRef.current = true }}
        onKeyDownCapture={() => { userTouchedRef.current = true }}

      >

        {smsOpen && <SmsSendDialog open={smsOpen} onOpenChange={setSmsOpen} docKey={`order_${Number(vch_type) === 2 ? 2 : 1}`} documentId={Number(state.formData?.id)} />}
        <div className="flex-shrink-0">
          <UniversalToolbar
            currentRecord={orderPosition}
            totalRecords={navTotal}
            isNewRecord={isNewOrder}
            onFirst={() => guardToolbarAction(() => handleNavigate('first'))}
            onPrevious={() => guardToolbarAction(() => handleNavigate('previous'))}
            onNext={() => guardToolbarAction(() => handleNavigate('next'))}
            onLast={() => guardToolbarAction(() => handleNavigate('last'))}
            onNew={() => guardToolbarAction(() => handleNewRecord(false))}
            onSave={handleSave}
            onDelete={() => guardToolbarAction(() => handleDeleteClick(false))}
            onPrint={() => guardToolbarAction(() => handlePrint())}
            onWhatsApp={() => guardToolbarAction(() => { armVoucherWhatsApp(state.formData?.customer_id); handlePrint() })}
            onSms={Number(state.formData?.id) > 0 ? () => setSmsOpen(true) : undefined}
            isLoading={navLoading}
            isSaving={state.isSaving}
            canSave={canSave}
            canPrint={state.formData.id > 0 ? true : false}
            canDelete={state.formData.id > 0 && [1, 2].includes(Number(state.formData.order_status))}
            canClone={state.formData.id > 0 ? true : false}
            isFirstRecord={atFirstOrder}
            isLastRecord={atLastOrder}
            onClone={() => guardToolbarAction(handleClone)}
          />
          {printByWarehouseEnabled && Number(state.formData.id) > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-3 pt-2" dir={appDir()}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={warehousePrinting}
                onClick={() => guardToolbarAction(() => printByWarehouses(false))}
                className="h-8 gap-1.5 rounded-lg border-teal-200 bg-teal-50 font-bold text-teal-800 hover:bg-teal-100"
                title={tr("توزيع أصناف الطلبية على مستودعاتها وطباعة كل مجموعة على الطابعة الافتراضية لمستودعها")}
              >
                <Printer className="h-4 w-4" />
                {warehousePrinting ? tr("جاري الطباعة...") : tr("طباعة حسب المستودعات")}
              </Button>
              {warehousesPrinted && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {tr("تم طباعتها مستودعات")}
                </span>
              )}
            </div>
          )}
          <Messages innerRef={message} />
        </div>

        <div className="sales-order-form-body min-h-0 min-w-0 flex-1 overflow-y-auto">

          <div className="min-w-0 space-y-3 rounded-b-3xl bg-slate-50/60 px-3 py-2 sm:px-4 sm:py-3">
            <Toast ref={toast} position={'top-left'} className="erp-toast-host" style={{ top: 100, whiteSpace: 'pre-line' }} />
            <VoucherLinesImportDialog<Product> open={excelLinesOpen} onOpenChange={setExcelLinesOpen} priceCategoryId={priceCategoryIdRef.current} resolveProduct={fetchProductByCodeOrBarcode} onLines={importExcelLines} />
            <ProgressSpinner loading={loading} />

            <ProductSearchPopup
              visible={showItemSearch}
              onClose={() => { setItemSearch(false); searchTextRef.current = ""; popupHasClosed() }}
              onSelect={(obj) => { setItemSearch(false); searchTextRef.current = ""; popupHasClosed(); FillItem(obj) }}
              priceCategoryId={priceCategoryIdRef.current}
              ShowSelect={true}
              searchText={searchTextRef.current}
              voucherNumberType={Util.getVoucherBarcodeMode(vch_type) as "barcode" | "factory" | "original"}
              customerAccountId={Number(state.formData?.customer_id) || null}
              transactionDate={state.formData?.order_date || null}
              defaultUnitRole={vch_type === 2 ? "purchase" : undefined}
            />
            <UnitsSearchPopup
              visible={showUnitsSearch}
              product={selectedProductForUnits!}      // selected row from your main grid
              priceCategoryId={priceCategoryIdRef.current}
              units={selectedProductForUnits?.units ?? []} // units from that row
              onClose={() => {
                setUnitsSearch(false)
                popupHasClosed()
                gridRef.current?.focus()
                gridRef.current?.select(selectedIndex, 'price');
              }}
              onSelect={(obj) => {

                console.log("selectedIndex ", selectedIndex)
                if (!CollectionView || selectedIndex < 0) return;

                const item = CollectionView.items[selectedIndex];
                console.log("item ", item)
                if (!item) return;

                // ✅ Now it's safe to mutate
                item.unit_id = obj.selected_unit.unit_id;
                item.unit_name = obj.selected_unit.unit_name;
                item.price = obj.selected_unit.price;
                item.to_main_unit_qty = obj.selected_unit.to_main_qnty;

                // Refresh grid
                CollectionView.refresh();
                popupHasClosed()
                setUnitsSearch(false);
                gridRef.current?.focus()
                gridRef.current?.select(selectedIndex, 'price');
                //FillItem([obj]);
              }}
            />
            <AccountSearchDialog
              open={showCustomerSearch}
              onOpenChange={(open) => {
                setShowCustomerSearch(open)
                if (!open) {
                  popupHasClosed()
                  customerNameRef.current?.focus()
                }
              }}
              accounts={[]}
              allowedTypeValues={[2, 3, 5, 6]}
              onSelect={(account: AccountItem) => {
                const book = state.formData.vch_book
                setState((prev) => ({
                  ...prev,
                  formData: {
                    ...prev.formData,
                    customer_id: account.id,
                    customer_code: account.code,
                    customer_name: account.name,
                    customer_phone: (account as any).mobile1 || account.notes || "",
                    vch_book: book,
                  },
                }))
                // price category not available on AccountItem; keep existing
                customerNameRef.current?.focus()
                popupHasClosed()
                setShowCustomerSearch(false)
              }}
            />
            <ConfirmDialogYesNo
              visible={showUnsaved}
              useAppDialog
              title={tr("حفظ تعديلات الطلبية")}
              onDismiss={() => { setShowUnsaved(false); popupHasClosed(); setLoading(false) }}
              onConfirm={async () => {
                setShowUnsaved(false)
                popupHasClosed()
                const pendingAction = nextFunction
                const saved = await handleSave(false)
                if (saved && pendingAction) {
                  setNextFunction(null)
                  pendingAction()
                }
              }}
              onCancel={async () => {
                setShowUnsaved(false); popupHasClosed();
                if (nextFunction) {
                  nextFunction();
                  setNextFunction(null);

                }
              }}
              message={tr("تم تعديل السجل هل تريد الحفظ؟")}
              onBack={() => { setShowUnsaved(false); popupHasClosed(); setLoading(false) }}
              showBack={true}
            />
            <ConfirmDialogYesNo
              visible={showConfirm}
              useAppDialog
              title={tr("تأكيد حذف الطلبية")}
              onConfirm={confirmDelete}
              onCancel={() => { setShowConfirm(false); popupHasClosed() }}
              message={tr("هل أنت متأكد من حذف السجل؟")}
            />
            <ConfirmDialogYesNo
              visible={showAlert}
              useAppDialog
              title={tr("تأكيد الطباعة")}
              onConfirm={async () => {
                await printOrder(state.FormDataBackup, CollectionViewBackupRef.current, {}, true); setShowAlert(false); popupHasClosed();
                setTimeout(() => referenceNumberRef.current?.focus(), 50)
              }}
              onCancel={() => { setShowAlert(false); popupHasClosed(); setTimeout(() => referenceNumberRef.current?.focus(), 50) }}
              message={alertMessage}
            />
            <ConfirmDialogYesNo
              visible={showWarehouseReprintConfirm}
              useAppDialog
              title={tr("طباعة حسب المستودعات")}
              confirmLabel={tr("نعم")}
              cancelLabel={tr("لا")}
              onConfirm={() => { setShowWarehouseReprintConfirm(false); popupHasClosed(); void printByWarehouses(true) }}
              onCancel={() => { setShowWarehouseReprintConfirm(false); popupHasClosed() }}
              message={tr("تم طباعة الطلبية مستودعات مسبقا هل تريد طباعتها مرة أخرى؟")}
            />
            <ConfirmDialogYesNo
              visible={showPrintRefConfirm}
              useAppDialog
              title={tr("إعادة الطباعة")}
              onConfirm={() => { setShowPrintRefConfirm(false); popupHasClosed(); handlePrint(false); setTimeout(() => referenceNumberRef.current?.focus(), 50) }}
              onCancel={() => { setShowPrintRefConfirm(false); popupHasClosed(); setTimeout(() => referenceNumberRef.current?.focus(), 50) }}
              message={tr("تمت طباعة السند مسبقا هل تريد الطباعة مرة أخرى؟")}
            />
            <ConfirmDialogYesNo
              visible={pendingCurrencyChange !== null}
              useAppDialog
              title={tr("تأكيد تغيير العملة")}
              message={tr("تم تغيير عملة السند، هل تريد اعادة احتساب اسعار الاصناف؟")}
              onConfirm={() => { const change = pendingCurrencyChange; setPendingCurrencyChange(null); popupHasClosed(); if (change) applyOrderCurrencyChange(change, true) }}
              onCancel={() => { const change = pendingCurrencyChange; setPendingCurrencyChange(null); popupHasClosed(); if (change) applyOrderCurrencyChange(change, false) }}
            />
            <ConfirmDialogYesNo
              visible={showDuplicateRefConfirm}
              useAppDialog
              title={tr("رقم سند يدوي مكرر")}
              onConfirm={() => {
                setIsDuplicateRefConfirmed(true)
                duplicateRefDismissedValueRef.current = ""
                setShowDuplicateRefConfirm(false)
                popupHasClosed()
                focusReferenceThenNext()
              }}
              onCancel={() => {
                setIsDuplicateRefConfirmed(false)
                duplicateRefDismissedValueRef.current = ""
                skipNextEnterRef.current = true
                suppressEnterUntilRef.current = Date.now() + 700
                setState((prev) => ({
                  ...prev,
                  formData: { ...prev.formData, reference_number: "" },
                }))
                setShowDuplicateRefConfirm(false)
                popupHasCalled()
                setTimeout(() => {
                  referenceNumberRef.current?.focus()
                  referenceNumberRef.current?.select?.()
                }, 80)
                setTimeout(() => {
                  referenceNumberRef.current?.focus()
                  referenceNumberRef.current?.select?.()
                  popupHasClosed()
                }, 220)
              }}
              message={tr("رقم السند اليدوي مستخدم مسبقا، هل تريد المتابعة؟")}
            />
            <OrderSearchPopup
              visible={showOrderSearch}
              type={vch_type ?? 1}

              onClose={() => { popupHasCalled(); setShowOrderSearch(false); setTimeout(() => referenceNumberRef.current?.focus(), 50) }}
              onSelect={(order) => {
                setState((prev) => ({
                  ...prev,
                  formData: {
                    ...prev.formData,
                    id: order.id,
                  },
                }));
                popupHasClosed()
                setTimeout(() => referenceNumberRef.current?.focus(), 50)
                fromBlurRef.current = true
                loadOrderData('Byid', order.id);
              }}

            />
            <StoresSearchPopup
              visible={showStoresSearch}
              stores={(definitionsRef.current.warehouses ?? [])}// your array of stores
              onClose={() => {
                setStoresSearch(false)
                popupHasClosed()
                gridRef.current?.focus()
                gridRef.current?.select(selectedIndex, 'qnty');
              }
              }
              onSelect={(store) => {

                if (!CollectionView || selectedIndex < 0) return;

                const item = CollectionView.items[selectedIndex];
                if (!item) return;

                // Update the item with selected store
                item.store_id = store.id;
                item.store_name = store.warehouse_name;

                // Refresh grid
                CollectionView.refresh();
                popupHasClosed()
                setStoresSearch(false);
                gridRef.current?.focus()
                gridRef.current?.select(selectedIndex, 'qnty');
              }}
            />
            <Card className="voucher-summary-bar sales-order-summary sticky top-0 z-40 gap-0 py-0 border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50 shadow-md">
              <CardContent className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5 text-emerald-700" />
                    <span className="text-sm font-medium">{tr("ملخص الطلبية")}</span>
                  </div>
                  <div className="sales-order-summary-values flex flex-wrap items-center gap-6 text-sm">
                    <div className="flex flex-col items-end">
                      <span className="text-xs text-muted-foreground">{tr("المجموع الفرعي")}</span>
                      <span className="font-semibold">{Util.formatNumber(totals.subtotal, Util.getSystemSetting(17))} </span>
                    </div>
                    <div className="flex flex-col items-end">
                      <span className="text-xs text-muted-foreground">{tr("الخصم")}</span>
                      <span className="font-semibold text-red-600">-{Util.formatNumber(totals.discount, Util.getSystemSetting(17))} </span>
                    </div>
                    <div className="flex flex-col items-end">
                      <span className="text-xs text-muted-foreground">{tr("الضريبة")}</span>
                      <span className="font-semibold">{Util.formatNumber(totals.tax, Util.getSystemSetting(17))} </span>
                    </div>
                    <Separator orientation="vertical" className="h-10 hidden md:block" />
                    <div className="flex flex-col items-end">
                      <span className="text-xs text-muted-foreground">{tr("الإجمالي")}</span>
                      <span className="text-lg font-bold text-emerald-700">{Util.formatNumber(totals.total, Util.getSystemSetting(17))}</span>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
            <div className="sales-delivery-details-grid grid min-w-0 items-start gap-2" dir={appDir()}>

              {/* ===================== */}
              {/* معلومات الطلبية (يمين) */}
              {/* ===================== */}
              <Card className="sales-order-details-panel min-w-0 gap-3 py-3 rounded-xl border-slate-200 shadow-sm">
                <CardHeader className="px-3 pb-0 pt-0">
                  <CardTitle className="flex items-center gap-2 text-sm font-bold text-emerald-700">
                    <FileText className="h-4 w-4" />
                    {tr("معلومات الطلبية الأساسية")}
                  </CardTitle>
                </CardHeader>

                <CardContent className="space-y-3 px-3 py-0">

                  {/* سطر 1: الفرع · دفتر السندات · رقم الطلبية — سطر 2: تاريخ الطلبية · العملة · سعر الصرف (3 أعمدة حسب عرض البطاقة، globals.css) */}
                  <div className="voucher-header-grid grid gap-3">
                    <div className="min-w-0">
                      <TransactionBranchField
                        family="sales_order"
                        action={state.formData.id ? "update" : "create"}
                        value={state.formData.branch_id}
                        onChange={(branchId) => setState((prev) => ({
                          ...prev,
                          formData: { ...prev.formData, branch_id: branchId },
                        }))}
                      />
                    </div>
                    {/* دفتر السندات */}
                    <div className="grid content-start gap-1.5 invoice-currency-dropdown-wrap">
                      <Label>{tr("دفتر السندات")}</Label>
                      <Dropdown
                        value={state.formData.vch_book ?? null}
                        options={voucherBooks}
                        optionLabel="name"
                        optionValue="name"
                        placeholder={tr("اختر")}
                        filter
                        className="invoice-currency-dropdown w-full"
                        panelClassName="invoice-currency-dropdown-panel"
                        appendTo="self"
                        panelStyle={{ zIndex: 10000 }}
                        onChange={(e: any) =>
                          setState(prev => ({
                            ...prev,
                            formData: { ...prev.formData, vch_book: e.value ?? null }
                          }))
                        }
                      />
                    </div>

                    {/* رقم الطلبية */}
                    <div className="grid content-start gap-1.5">
                      <Label className="text-sm font-medium">
                        {tr("رقم الطلبية")} <span className="text-red-500 ms-1">*</span>
                      </Label>

                      <div className="flex min-w-0 gap-1.5 items-center">
                        <Input
                          ref={orderNumberRef}
                          value={state.formData.order_number ?? ""}
                          onKeyDown={(e) => {
                            // Allow Enter
                            if (e.key === "F10") {
                              popupHasCalled();
                              setShowOrderSearch(true)
                              return;
                            }
                          }
                          }
                          onChange={(e) =>
                            setState((prev) => ({
                              ...prev,
                              formData: { ...prev.formData, order_number: e.target.value },
                            }))
                          }
                          className="min-w-0 text-start font-medium h-11 flex-1"
                          dir={appDir()}
                          placeholder={""}
                          onBlur={handleOrderCodeBlur}
                          maxLength={10}
                        />
                        {/* بعد رقم الطلبية وبنفس شكل زر بحث السندات في بقية السندات (VoucherSearchButton) */}
                        <button
                          type="button"
                          title={tr("بحث عن طلبية")}
                          aria-label={tr("بحث عن طلبية")}
                          onClick={() => { popupHasCalled(); setShowOrderSearch(true) }}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
                        >
                          <Search className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* تاريخ الطلبية */}
                    <div className="grid content-start gap-1.5">
                      <Label>{tr("تاريخ الطلبية")}</Label>
                      <Input
                        ref={orderdateRef}
                        type="date"
                        value={state.formData.order_date ?? ""}
                        onChange={async (e) => {
                          const newDate = e.target.value; // capture value immediately
                          let rate = state.formData.exchange_rate;

                          if (state.formData.currency_id !== 1) {
                            rate = await getCurrencyRate(state.formData.currency_id, newDate);
                          }

                          setState((prev) => ({
                            ...prev,
                            formData: { ...prev.formData, order_date: newDate, exchange_rate: rate },
                          }));
                        }}


                        className="h-11"
                      />
                    </div>

                    {/* العملة */}
                    <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                      <Label>{tr("العملة")}</Label>
                      <NativeSelect
                        value={state.formData.currency_id ?? null}
                        options={definitionsRef.current.currencies}
                        optionLabel="currency_name"
                        optionValue="currency_id"
                        placeholder={tr("اختر العملة")}
                        className="invoice-currency-dropdown w-full"
                        panelClassName="invoice-currency-dropdown-panel"
                        appendTo="self"
                        panelStyle={{ zIndex: 10000 }}
                        onChange={async (e: any) => {
                          const selected = definitionsRef.current.currencies.find(
                            (c) => c.currency_id === e.value
                          );

                          if (!selected) return;

                          let rate = 1; // default for base currency

                          if (selected.currency_id !== 1) {
                            rate = await getCurrencyRate(selected.currency_id, state.formData.order_date);
                          }

                          const change = { currency_id: selected.currency_id, currency_name: selected.currency_name, rate, oldRate: Number(state.formData.exchange_rate) || 1 };
                          const hasItems = CollectionView.sourceCollection.some((row: any) => row?.product_id || row?.id);
                          if (hasItems && selected.currency_id !== state.formData.currency_id) {
                            setPendingCurrencyChange(change);
                            return;
                          }
                          applyOrderCurrencyChange(change, false);
                        }}
                      />
                    </div>

                    {/* سعر الصرف */}
                    <div className="grid content-start gap-1.5">
                      <Label>{tr("سعر الصرف")}</Label>
                      <Input
                        value={state.formData.exchange_rate ?? 1}
                        disabled={state.formData.currency_id === 1}
                      />
                    </div>

                  </div>

                  {/* الحالات والقرار والسند اليدوي — 3 في السطر */}
                  <div className="sales-order-status-grid grid gap-3">
                    {/* حالة الطلبية */}
                    <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                      <Label>{tr("حالة الطلبية")}</Label>
                      <Dropdown
                        value={state.formData.order_status ?? 1}
                        options={Number(state.formData.order_status) === 5 ? ORDER_ITEM_STATUS_DISPLAY : ORDER_ITEM_STATUS_OPTIONS}
                        optionLabel="label"
                        optionValue="value"
                        optionDisabled="disabled"
                        placeholder={tr("اختر حالة الطلبية")}
                        className="invoice-currency-dropdown w-full"
                        panelClassName="invoice-currency-dropdown-panel"
                        appendTo="self"
                        panelStyle={{ zIndex: 10000 }}
                        disabled={[3, 4].includes(Number(state.formData.order_status))}
                        onChange={(e: any) => {
                          const nextStatus = Number(e.value)
                          CollectionView.sourceCollection.forEach((item: any) => {
                            if (!item?.id && !item?.product_id) return
                            const currentStatus = Number(item.item_status || 1)
                            // Keep sent item statuses unchanged when changing the order status.
                            if ([3, 4].includes(currentStatus)) return
                            if (nextStatus === 6) {
                              if ([1, 2].includes(currentStatus)) item.item_status = 6
                            } else if ([1, 2].includes(nextStatus)) {
                              item.item_status = nextStatus
                            }
                          })
                          CollectionView.refresh()
                          setState(prev => ({
                            ...prev,
                            formData: { ...prev.formData, order_status: nextStatus }
                          }))
                        }}
                      />
                    </div>

                    {/*2 حالة الطلبية */}
                    <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                      <Label>{tr("حالة التسليم")}</Label>
                      <Dropdown
                        value={state.formData.order_status2 ?? 1}
                        options={[
                          { value: 1, label: tr("غير مسلم") },
                          { value: 2, label: tr("مسلم") },
                          { value: 3, label: tr("ملغي") },
                        ]}
                        optionLabel="label"
                        optionValue="value"
                        placeholder={tr("اختر حالة التسليم")}
                        className="invoice-currency-dropdown w-full"
                        panelClassName="invoice-currency-dropdown-panel"
                        appendTo="self"
                        panelStyle={{ zIndex: 10000 }}
                        onChange={(e: any) =>
                          setState(prev => ({
                            ...prev,
                            formData: { ...prev.formData, order_status2: e.value }
                          }))
                        }
                      />
                    </div>

                    <div>
                      <Label className="text-sm font-medium">
                        {tr("السند اليدوي")}
                      </Label>
                      <Input
                        ref={referenceNumberRef}
                        value={state.formData.reference_number ?? ""}
                        onChange={(e) => {
                          setIsDuplicateRefConfirmed(false)
                          duplicateRefDismissedValueRef.current = ""
                          setState((prev) => ({
                            ...prev,
                            formData: { ...prev.formData, reference_number: e.target.value },
                          }))
                        }}
                        onBlur={handleReferenceNumberBlur}
                        className="text-start h-11"
                        dir={appDir()}
                        maxLength={7}
                      />
                    </div>
                    <div>
                      <Label className="text-sm font-medium">
                        {tr("تاريخ التسليم")}
                      </Label>
                      <Input
                        type="date"
                        value={state.formData.delivery_date ?? ""}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            formData: { ...prev.formData, delivery_date: e.target.value },
                          }))
                        }
                        className="text-start h-11"
                        dir={appDir()}
                      />
                    </div>
                    <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                      <Label className="text-sm font-medium">
                        {tr("قرار الإدارة")}
                      </Label>
                      <Dropdown
                        value={state.formData.order_decision ?? 1}
                        options={[
                          { value: 1, label: tr("مقبول") },
                          { value: 2, label: tr("مرفوض") },
                          { value: 3, label: tr("مؤجل") },
                          { value: 4, label: tr("معتمدة") },
                          { value: 5, label: tr("مدققة") },
                        ]}
                        optionLabel="label"
                        optionValue="value"
                        placeholder={tr("اختر قرار الإدارة")}
                        disabled={state.formData.order_decision > 3}
                        className="invoice-currency-dropdown w-full"
                        panelClassName="invoice-currency-dropdown-panel"
                        appendTo="self"
                        panelStyle={{ zIndex: 10000 }}
                        onChange={(e: any) =>
                          setState((prev) => ({
                            ...prev,
                            formData: { ...prev.formData, order_decision: e.value },
                          }))
                        }
                      />
                    </div>
                  </div>

                </CardContent>
              </Card>

              {/* ===================== */}
              {/* معلومات العميل (يسار) */}
              {/* ===================== */}
              <Card className="sales-order-details-panel min-w-0 gap-3 py-3 rounded-xl border-slate-200 shadow-sm">
                <CardHeader className="px-3 pb-0 pt-0">
                  <CardTitle className="flex items-center gap-2 text-sm font-bold text-emerald-700">
                    <User className="h-4 w-4" />
                    {tr("معلومات العميل")}
                  </CardTitle>
                </CardHeader>

                <CardContent className="space-y-3 px-3 py-0">

                  <div className="sales-order-customer-fields grid grid-cols-12 gap-3">

                    {/* رقم العميل */}
                    <div className="col-span-12 md:col-span-5">
                      <Label htmlFor="customer_code" className="text-sm font-medium">
                        {tr("رقم العميل *")}
                      </Label>
                      <div className="flex gap-2">
                        <Input

                          id="customer_code"
                          value={state.formData.customer_code}
                          onChange={(e) =>
                            setState((prev) => ({
                              ...prev,
                              formData: { ...prev.formData, customer_code: e.target.value },
                            }))
                          }
                          onKeyDown={(e) => {
                            // Allow Enter
                            if (e.key === "F10") {
                              e.preventDefault();
                              setShowCustomerSearch(true)
                              return;
                            }
                          }
                          }
                          className="min-w-0 flex-1 text-start"
                          placeholder={tr("رقم العميل ")}

                        />
                        <button
                          type="button"
                          title={tr("بحث عن عميل")}
                          aria-label={tr("بحث عن عميل")}
                          onClick={() => setShowCustomerSearch(true)}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
                        >
                          <Search className="h-4 w-4" />
                        </button>
                      </div>
                    </div>


                    {/* اسم العميل */}
                    <div className="col-span-12 md:col-span-4">
                      <Label>{tr("اسم العميل *")}</Label>
                      <Input
                        ref={customerNameRef}
                        value={state.formData.customer_name ?? ""}
                        onChange={(e) =>
                          setState(prev => ({
                            ...prev,
                            formData: { ...prev.formData, customer_name: e.target.value }
                          }))
                        }
                      />
                    </div>

                    {/* رصيد العميل — حسب صلاحية "السماح بمشاهدة رصيد الحساب في الحركات" */}
                    <AccountBalanceField accountId={state.formData.customer_id} refreshKey={`${state.formData.id}-${state.formData.order_status}`} className="col-span-12 md:col-span-3" />

                    {/* هاتف */}
                    <div className="col-span-4">
                      <Label>{tr("هاتف العميل")}</Label>
                      <Input
                        value={state.formData.customer_phone ?? ""}
                        maxLength={15}
                        onChange={(e) =>
                          setState(prev => ({
                            ...prev,
                            formData: { ...prev.formData, customer_phone: e.target.value }
                          }))
                        }
                      />
                    </div>
                    {/* استلمت بواسطة */}
                    <div className="col-span-4">
                      <Label>{tr("استلمت بواسطة")}</Label>
                      <Input
                        value={state.formData.received_by ?? ""}
                        maxLength={30}
                        onChange={(e) =>
                          setState(prev => ({
                            ...prev,
                            formData: { ...prev.formData, received_by: e.target.value }
                          }))
                        }
                      />
                    </div>
                    {/* رقم طلبية العميل */}
                    <div className="col-span-4">
                      <Label>{tr("رقم طلبية العميل")}</Label>
                      <Input
                        value={state.formData.customer_order_no ?? ""}
                        maxLength={15}
                        onChange={(e) =>
                          setState(prev => ({
                            ...prev,
                            formData: { ...prev.formData, customer_order_no: e.target.value }
                          }))
                        }
                      />
                    </div>
                    {/* عنوان التسليم */}
                    <div className="col-span-12">
                      <Label>{tr("عنوان التسليم")}</Label>
                      <Input
                        value={state.formData.delivery_address ?? ""}
                        className="resize-none"
                        maxLength={150}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            formData: {
                              ...prev.formData,
                              delivery_address: e.target.value,
                            },
                          }))
                        }
                      />
                    </div>
                    {/* ملاحظة عامة */}
                    <div className="col-span-12">
                      <Label>{tr("ملاحظة عامة")}</Label>
                      <Input
                        value={state.formData.general_notes ?? ""}
                        className="resize-none"
                        maxLength={150}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            formData: {
                              ...prev.formData,
                              general_notes: e.target.value,
                            },
                          }))
                        }
                      />
                    </div>
                  </div>

                </CardContent>
              </Card>

            </div>
            {state.formData?.id > 0 && state.formData?.printed === 1 && (
              <div className="px-6 py-2 bg-green-100 text-green-800 font-semibold rounded-b-lg text-center text-xl">
                {tr("تمت الطباعة")}
              </div>

            )}
            {state.formData?.is_exported === 1 && (
              <div className="px-6 py-2 bg-green-100 text-blue-800 font-semibold rounded-b-lg text-center text-xl">
                {tr("معتمدة")}
              </div>

            )}
            <Card>
              <CardHeader className="pb-4">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Package className="h-5 w-5 text-primary" />
                    {tr("أصناف الطلبية")}
                  </CardTitle>

                </div>
              </CardHeader>
              <CardContent className="min-w-0 px-3 pb-3 sm:px-4 sm:pb-4">
                <div className="voucher-lines-grid w-full max-w-full overflow-x-auto">
                <DataGridView
                  style={{ height: '300px' }}
                  ref={gridRef}
                  idProperty="ser"
                  scheme={getScheme()}
                  dataSource={CollectionView}
                  onKeyDown={(s: any, e: any) => onKeyDownGrid(s, e)}
                  cellEditEnded={(s: any, e: any) => onCellEditEnded(s, e)}
                  beginningEdit={(s: any, e: any) => onBeginningEdit(s, e)}
                  showContextMenu={false}
                  copyItemStoreDown={true}
                  dontConvertToCards={true}
                  isReport={false}
                  hideSearch={true}
                  allowSorting={false}
                  keyActionEnter="None"
                />
                </div>

              </CardContent>
            </Card>

            <Accordion type="single" collapsible className="w-full">
              <AccordionItem value="notes" className="border rounded-lg">
                <Card className="border-0">
                  <AccordionTrigger className="px-6 py-4 hover:no-underline">
                    <CardTitle className="text-lg flex items-center gap-2">
                      <MessageSquare className="h-5 w-5 text-primary" />
                      {tr("الملاحظات")}
                    </CardTitle>
                  </AccordionTrigger>
                  <AccordionContent>
                    <CardContent className="space-y-6 pt-0">

                      <div className="space-y-2">
                        <Label className="text-sm font-medium">{tr("ملاحظات داخلية")}</Label>
                        <Textarea
                          value={state.formData.internal_notes ?? ""}
                          onChange={(e) =>
                            setState((prev) => ({
                              ...prev,
                              formData: { ...prev.formData, internal_notes: e.target.value },
                            }))
                          }
                          className="text-start min-h-[100px] resize-none"
                          rows={4}
                          placeholder={tr("ملاحظات للاستخدام الداخلي فقط")}
                          dir={appDir()}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label className="text-sm font-medium">{tr("ملاحظات التسليم")}</Label>
                        <Textarea
                          value={state.formData.delivery_notes ?? ""}
                          onChange={(e) =>
                            setState((prev) => ({
                              ...prev,
                              formData: { ...prev.formData, delivery_notes: e.target.value },
                            }))
                          }
                          className="text-start min-h-[100px] resize-none"
                          rows={4}
                          placeholder={tr("ملاحظات خاصة بالتسليم")}
                          dir={appDir()}
                        />
                      </div>
                    </CardContent>
                  </AccordionContent>
                </Card>
              </AccordionItem>
            </Accordion>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader className="pb-4">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Percent className="h-5 w-5 text-primary" />
                    {tr("الخصومات والضرائب")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-sm font-medium">{tr("نوع الخصم")}</Label>
                      <Dropdown
                        value={state.formData.discount_type || "percentage"}
                        options={[
                          { value: "percentage", label: tr("نسبة مئوية") },
                          { value: "amount", label: tr("مبلغ ثابت") },
                        ]}
                        optionLabel="label"
                        optionValue="value"
                        placeholder={tr("اختر نوع الخصم")}
                        disabled={!canPricing("general_discount")}
                        className="invoice-currency-dropdown w-full"
                        panelClassName="invoice-currency-dropdown-panel"
                        appendTo="self"
                        panelStyle={{ zIndex: 10000 }}
                        onChange={(e: any) =>
                          setState((prev) => ({
                            ...prev,
                            formData: { ...prev.formData, discount_type: String(e.value) },
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm font-medium">{tr("قيمة الخصم")}</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={state.formData.discount_amount || 0}
                        disabled={!canPricing("general_discount")}
                        title={canPricing("general_discount") ? undefined : tr("لا توجد لديك صلاحية {0}", voucherPricingPermissionLabel(Number(vch_type) || 1, "general_discount"))}
                        onChange={(e) => {
                          let value = Number.parseFloat(e.target.value) || 0;

                          if (state.formData.discount_type === "percentage") {
                            // percentage → max 100
                            value = Math.min(Math.max(value, 0), 100);
                          } else {
                            // amount → max subtotal
                            value = Math.min(Math.max(value, 0), totals.subtotal);
                          }

                          setState((prev) => ({
                            ...prev,
                            formData: {
                              ...prev.formData,
                              discount_amount: value,
                            },
                          }));
                        }}
                        className="text-start h-11"
                        dir={appDir()}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label className="text-sm font-medium">{tr("نسبة الضريبة (%)")}</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      value={state.formData.vat_percent ?? 0}
                      // الضريبة على مستوى الصنف: النسبة من التصنيف الضريبي لكل صنف — الحقل للعرض فقط (النسبة الفعلية)
                      disabled={itemVat.enabled || !canPricing("vat_rate")}
                      title={itemVat.enabled ? tr("الضريبة على مستوى الصنف مفعّلة: نسبة كل صنف من تصنيفه الضريبي، وهذه النسبة الفعلية للطلبية") : !canPricing("vat_rate") ? tr("لا توجد لديك صلاحية {0}", voucherPricingPermissionLabel(Number(vch_type) || 1, "vat_rate")) : undefined}
                      onChange={(e) => {
                        const entered = Number.parseFloat(e.target.value)
                        const value = Number.isNaN(entered) ? 0 : Math.min(Math.max(entered, 0), 100)
                        setState((prev) => ({
                          ...prev,
                          formData: { ...prev.formData, vat_percent: value },
                        }))
                      }}
                      className="text-start h-11"
                      dir={appDir()}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="text-sm font-medium">{tr("تكلفة الشحن")}</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={state.formData.shipping_cost || 0}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            formData: { ...prev.formData, shipping_cost: Number.parseFloat(e.target.value) || 0 },
                          }))
                        }
                        className="text-start h-11"
                        dir={appDir()}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm font-medium">{tr("رسوم أخرى")}</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={state.formData.other_charges || 0}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            formData: { ...prev.formData, other_charges: Number.parseFloat(e.target.value) || 0 },
                          }))
                        }
                        className="text-start h-11"
                        dir={appDir()}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="voucher-summary-bar bg-gradient-to-br from-primary/5 to-primary/10 border-primary/20">
                <CardHeader className="pb-4">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Calculator className="h-5 w-5 text-primary" />
                    {tr("ملخص المبالغ")}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <div className="flex justify-between items-center text-base py-2">
                      <span className="text-muted-foreground">{tr("المجموع الفرعي:")}</span>
                      <span className="font-semibold text-lg">{Util.formatNumber(totals.subtotal, Util.getSystemSetting(17))} </span>
                    </div>
                    <div className="flex justify-between items-center text-base py-2">
                      <span className="text-muted-foreground">{tr("الخصم:")}</span>
                      <span className="font-semibold text-lg text-red-600">-{Util.formatNumber(totals.discount, Util.getSystemSetting(17))} </span>
                    </div>
                    <div className="flex justify-between items-center text-base py-2">
                      <span className="text-muted-foreground">{tr("الضريبة:")}</span>
                      <span className="font-semibold text-lg">{Util.formatNumber(totals.tax, Util.getSystemSetting(17))} </span>
                    </div>
                    <div className="flex justify-between items-center text-base py-2">
                      <span className="text-muted-foreground">{tr("الشحن:")}</span>
                      <span className="font-semibold text-lg">{Util.formatNumber(Number(state.formData.shipping_cost) || 0, Util.getSystemSetting(17))} </span>
                    </div>
                    <div className="flex justify-between items-center text-base py-2">
                      <span className="text-muted-foreground">{tr("رسوم أخرى:")}</span>
                      <span className="font-semibold text-lg">{Util.formatNumber(Number(state.formData.other_charges) || 0, Util.getSystemSetting(17))} </span>
                    </div>
                    <Separator className="my-4" />
                    <div className="flex justify-between items-center bg-primary/10 p-4 rounded-lg border border-primary/20">
                      <span className="text-lg font-bold">{tr("المجموع الكلي:")}</span>
                      <span className="text-2xl font-bold text-primary">{Util.formatNumber(Number(totals.total) || 0, Util.getSystemSetting(17))} </span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>


          </div>
        </div>



        {/* Search dialogs and other modals remain the same */}
        {state.showProductSearch && (
          <InlineProductSearch
            products={state.products}
            onSelect={(product: any) => handleProductSelect(product, state.activeItemId!)}
            onClose={() => setState((prev) => ({ ...prev, showProductSearch: false, activeItemId: null }))}
          />
        )}

        {state.showLotSelector && state.selectedProductForLots && (
          <LotSelector
            open={state.showLotSelector}
            onOpenChange={(open) => setState((prev) => ({ ...prev, showLotSelector: open }))}
            productId={state.selectedProductForLots.id}
            productName={state.selectedProductForLots.product_name}
            requestedQuantity={state.orderItems.find((item: { id: string | null }) => item.id === state.selectedItemIdForLots)?.quantity || 0}
            onLotsSelected={handleLotsSelected}
          />
        )}

        <MeasurementInputDialog
          open={measurementDialogOpen}
          onOpenChange={(open) => {
            setMeasurementDialogOpen(open)
            if (!open) {
              popupHasClosed()
              const row = measurementDialogRow
              setTimeout(() => {
                gridRef.current?.focus()
                if (row !== null) gridRef.current?.select(row, measurementConfirmedRef.current ? "price" : "qnty")
              }, 0)
            }
          }}
          measurmentId={measurementDialogRow !== null ? Number(CollectionView.items[measurementDialogRow]?.measurment_id || 1) : 1}
          productName={measurementDialogRow !== null ? CollectionView.items[measurementDialogRow]?.name : undefined}
          initialValues={measurementDialogRow !== null ? {
            length: CollectionView.items[measurementDialogRow]?.length ?? null,
            width: CollectionView.items[measurementDialogRow]?.width ?? null,
            height: CollectionView.items[measurementDialogRow]?.height ?? null,
            count: CollectionView.items[measurementDialogRow]?.count ?? null,
          } : undefined}
          productLength={measurementDialogRow !== null ? CollectionView.items[measurementDialogRow]?.product_length : null}
          productWidth={measurementDialogRow !== null ? CollectionView.items[measurementDialogRow]?.product_width : null}
          productDensity={measurementDialogRow !== null ? CollectionView.items[measurementDialogRow]?.product_density : null}
          onConfirm={(values, quantity) => {
            if (measurementDialogRow === null) return
            const item = CollectionView.items[measurementDialogRow]
            if (!item) return
            Object.assign(item, values, {
              qnty: quantity,
              amount: quantity * (Number(item.price) || 0) - (Number(item.discount) || 0),
            })
            measurementConfirmedRef.current = true
            CollectionView.refresh()
          }}
        />

        <ReportGenerator
          title={vch_type === 1 ? tr("تقرير طلبيات المبيعات") : tr("تقرير طلبيات المشتريات")}
          data={allOrders}
          columns={reportColumns}
          isOpen={showReport}
          onClose={() => setShowReport(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

export { UnifiedSalesOrder }
export default UnifiedSalesOrder
