"use client"

import { tr, appDir } from "@/lib/i18n"
import NativeSelect from "@/components/common/native-select"
import { Button } from "@/components/ui/button"
import Messages from "../common/Messages"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import AttachmentManager from "@/components/common/AttachmentManager"
import { ImageUploadField } from "@/components/common/ImageUploadField"
import SearchAccountClassificationDialog from "@/components/customer/search-account-classification-dialog"
import CustomerSearchPopup from "./CustomerSearchPopup"
import SearchCostCenterDialog, { type CostCenterItem } from "@/components/customer/search-cost-center-dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import DataGridView from "../common/DataGridView"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Plus, AlertCircle, Search, UserRound } from "lucide-react"
import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react"
import PrimeDropdown from "@/components/common/FocusDropdown"
import { LOOKUP_TARGETS } from "@/lib/lookup-add"
import { ReportMultiChoice, type ReportOption } from "@/components/reports/account-statement-report"
import ProgressSpinner from "../ProgressSpinner/ProgressSpinner"
import { attachEnterAsTab } from "@/components/common/enterAsTab"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
interface Classification {
  id: number
  name?: string
  group_name?: string
}

interface PriceCategory {
  id: number
  name: string
}

interface Salesman {
  id: number
  name: string
  department?: string
  is_active: boolean
}

interface VoucherItem {
  ser: number
  type_id: number
  type_name: string
  book_id: number
  book_name: string
  [key: string]: any
}

interface CostCenterTypeRow {
  id: number
  name: string
  state_status: string
  required_in_transactions: number
  cost_center_name?: string
  default_cost_center_id?: number | null
}

export interface UnifiedCustomerFormData {
  id: number
  customer_code: string
  name: string
  name_en: string
  mobile1: string
  mobile2: string
  whatsapp1: string
  whatsapp2: string
  city: string
  // رقم المدينة من تعريف المدن (city يبقى اسمها للعرض)
  city_id?: string
  address: string
  email: string
  status: string
  business_nature: string
  salesman: string
  classification: string
  registration_date: string
  web_username: string
  web_password: string
  transaction_notes: string
  general_notes: string
  tax_number: string
  id_number?: string
  commercial_registration: string
  credit_limit: string
  payment_terms: string
  discount_percentage: string
  job_title: string
  region: string
  sales_commission: string
  collection_commission: string
  pricecategory: number
  account_id?: number | null
  father_id?: string
  finanical_list_id?: string
  currency_id?: string
  allow_trans_with_diff_curr?: string
  iscalc_curr_diff_rates?: boolean
  voucherType?: VoucherItem[]
  image_url?: string | null
  // فروع تقييد ظهور العميل بالبحث (اختياري) — مصفوفة فارغة/غير محدَّدة = يظهر لكل الفروع.
  branch_ids?: number[]
}

interface UnifiedCustomersProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  isSupplier?: boolean
  isSalesman?: boolean
  isSubscriber?: boolean
  showCustomerSearch?: boolean
  setShowCustomerSearch?: (open: boolean) => void
  formData?: UnifiedCustomerFormData
  updateField?: <K extends keyof UnifiedCustomerFormData>(field: K, value: UnifiedCustomerFormData[K]) => void
  validationErrors?: Record<string, string>
  // اعدادات النظام ← العملاء: حقول إجبارية (تُعلَّم بـ * فقط؛ التحقق في customers.tsx والخادم)
  requiredContactFields?: { idNumber: boolean; phone: boolean; email: boolean }
  classifications?: Classification[]
  pricecategory?: PriceCategory[]
  salesmen?: Salesman[]
  // خيارات حقل "الفروع" (تقييد ظهور العميل بالبحث) — انظر branch_ids بـUnifiedCustomerFormData أعلاه.
  branches?: Array<{ id: number; branch_name: string }>
  currentCustomerId?: number
  currentIndex?: number
  totalRecords?: number
  isSaving?: boolean
  onFirst?: () => void
  onPrevious?: () => void
  onNext?: () => void
  onLast?: () => void
  /** زر «+» بجانب فئة السعر/المندوب/التصنيف: إعادة قراءة القائمة من الشاشة الأم عند العودة من تبويب الإضافة */
  onReloadLookups?: (kind: "pricecategory" | "salesmen" | "classifications") => unknown
  isNewRecord?: boolean
  onNew?: () => void
  onSave?: () => void
  onDelete?: () => void
  onClone?: () => void
  onReport?: () => void
  onPrint?: () => void
  // تعطيل F3/F4/F5 بينما نافذة تأكيد مفتوحة لدى المستدعي (لها مفاتيحها الخاصة — F3 = تأكيد).
  hotkeysDisabled?: boolean
  // قيم افتراضية تضعها النافذة (لا يعدّها المستدعي تعديلاً من المستخدم) — بلا تمريرها تُطبَّق عبر updateField.
  applyFormDefaults?: (patch: Partial<UnifiedCustomerFormData>) => void
  popupMessage?: { severity: "success" | "info" | "warn" | "error"; detail: string } | null
  onCustomerSelect?: (customer: any) => void
  onCustomerCodeBlur?: (value: string) => Promise<void>
  onClassificationRowsChange?: (rows: Array<{ id: number; name: string; classification_id: number | null; classification_name: string }>) => void
  onCostCenterRowsChange?: (rows: Array<{ id: number; name: string; state_status: string; required_in_transactions: number; cost_center_name?: string; default_cost_center_id?: number | null }>) => void
  onStopTransactionRowsChange?: (rows: Array<{ voucher_types_id: number; voucher_type_name: string; is_stopped: boolean; stop_date: string }>) => void
  customerNameRef?: RefObject<HTMLInputElement>
  // طلب الانتقال لتبويب (مثلاً تبويب الحقل الذي فشل التحقق منه عند الحفظ) — nonce لتكرار نفس الطلب
  requestedTab?: { tab: string; nonce: number } | null
}

const defaultFormData: UnifiedCustomerFormData = {
  id: 0,
  customer_code: "",
  name: "",
  name_en: "",
  mobile1: "",
  mobile2: "",
  whatsapp1: "",
  whatsapp2: "",
  city: "",
  address: "",
  email: "",
  status: "نشط",
  business_nature: "",
  salesman: "",
  classification: "",
  registration_date: "",
  web_username: "",
  web_password: "",
  transaction_notes: "",
  general_notes: "",
  tax_number: "",
  commercial_registration: "",
  credit_limit: "",
  payment_terms: "",
  discount_percentage: "",
  job_title: "",
  region: "",
  sales_commission: "0",
  collection_commission: "0",
  pricecategory: 0,
  father_id: "",
  finanical_list_id: "1",
  currency_id: "",
  allow_trans_with_diff_curr: "0",
  iscalc_curr_diff_rates: false,
  voucherType: [],
  image_url: null,
  branch_ids: [],
}

// قوائم الاختيار تُفتَح داخل النافذة نفسها تحت حقلها مباشرة (appendTo="self") بدل document.body:
// النافذة Dialog مشروطة (modal) من Radix — ما يُلحَق بـbody يظهر خلفها (z-index اللوحة 40 مقابل 50
// للنافذة)، ويرث pointer-events:none من body، ويسحب منه حابس التركيز صندوق البحث داخل القائمة.
const popupDropdownProps = {
  appendTo: "self" as const,
  panelClassName: "invoice-currency-dropdown-panel customer-popup-dropdown-panel",
}

interface ClassificationTypeRow {
  id: number
  name: string
  classification_id: number | null
  classification_name: string
}

export default function UnifiedCustomers({
  open = false,
  onOpenChange = () => undefined,
  isSupplier = false,
  isSalesman = false,
  isSubscriber = false,
  showCustomerSearch = false,
  setShowCustomerSearch = () => undefined,
  formData = defaultFormData,
  updateField = () => undefined,
  validationErrors = {},
  requiredContactFields,
  classifications = [],
  pricecategory = [],
  salesmen = [],
  branches = [],
  currentCustomerId = 0,
  currentIndex = 0,
  totalRecords = 0,
  isSaving = false,
  onFirst = () => undefined,
  onPrevious = () => undefined,
  onNext = () => undefined,
  onLast = () => undefined,
  onReloadLookups,
  isNewRecord = false,
  onNew = () => undefined,
  onSave = () => undefined,
  onDelete,
  onClone,
  onReport,
  onPrint,
  hotkeysDisabled = false,
  applyFormDefaults,
  popupMessage,
  requestedTab,
  onCustomerSelect,
  onCustomerCodeBlur,
  onClassificationRowsChange,
  onCostCenterRowsChange,
  onStopTransactionRowsChange,
  customerNameRef,
}: UnifiedCustomersProps) {
  // نوع الجهة ونصوصها — نفس النموذج يخدم العملاء/الموردين/المشتركين/المندوبين.
  const entityTypeCode = isSupplier ? 2 : isSubscriber ? 4 : isSalesman ? 3 : 1
  const entityLabel = isSupplier ? tr("المورد") : isSubscriber ? tr("المشترك") : isSalesman ? tr("المندوب") : tr("العميل")
  const entityIndef = isSupplier ? "مورد" : isSubscriber ? "مشترك" : isSalesman ? "مندوب" : "عميل"
  const workspaceTabActive = useWorkspaceTabActive()
  const [activeTab, setActiveTab] = useState("address-location")
  // جذر النافذة — حاوية قائمة "الفروع" كي تُفتَح داخل النافذة نفسها (انظر popupDropdownProps).
  const [popupRoot, setPopupRoot] = useState<HTMLDivElement | null>(null)
  const [costCenterTypes, setCostCenterTypes] = useState<CostCenterTypeRow[]>([])
  const [costCenters, setCostCenters] = useState<CostCenterItem[]>([])
  const [currencies, setCurrencies] = useState<any[]>([])
  const [cities, setCities] = useState<any[]>([])
  const [voucherTypes, setVoucherTypes] = useState<any[]>([])
  const [voucherBooks, setVoucherBooks] = useState<any[]>([])
  const [stopTransactionRows, setStopTransactionRows] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [classificationTypes, setClassificationTypes] = useState<any[]>([])
  const [allClassifications, setAllClassifications] = useState<any[]>([])
  const [classificationRows, setClassificationRows] = useState<ClassificationTypeRow[]>([])
  const [showClassificationTypeForm, setShowClassificationTypeForm] = useState(false)
  const [showClassificationForm, setShowClassificationForm] = useState(false)
  const [newClassificationTypeName, setNewClassificationTypeName] = useState("")
  const [newClassificationTypeId, setNewClassificationTypeId] = useState<string | null>(null)
  const [newClassificationName, setNewClassificationName] = useState("")
  const [classificationTypeError, setClassificationTypeError] = useState("")
  const [classificationTypeMessage, setClassificationTypeMessage] = useState("")

  const rowsMatch = (left: any[], right: any[]) => JSON.stringify(left) === JSON.stringify(right)
  const [classificationError, setClassificationError] = useState("")
  const [selectedClassificationType, setSelectedClassificationType] = useState<{ id: number; name: string } | null>(null)
  const [selectedClassificationTypeIndex, setSelectedClassificationTypeIndex] = useState(-1)
  const [searchAccountClassificationOpen, setSearchAccountClassificationOpen] = useState(false)
  const [showDeleteClassificationConfirm, setShowDeleteClassificationConfirm] = useState(false)
  const [deleteClassificationConfirmIndex, setDeleteClassificationConfirmIndex] = useState(-1)
  const [fatherAccountCode, setFatherAccountCode] = useState(String(formData.father_id ?? ""))
  const [fatherAccountName, setFatherAccountName] = useState("")
  const [allowTransWithDiffCurr, setAllowTransWithDiffCurr] = useState(String(formData.allow_trans_with_diff_curr ?? "0"))
  const [iscalcCurrDiffRates, setIscalcCurrDiffRates] = useState(Boolean(formData.iscalc_curr_diff_rates))
  const classificationGridRef = useRef<any>(null)
  const [costCenterTypeError, setCostCenterTypeError] = useState("")
  const [costCenterTypeMessage, setCostCenterTypeMessage] = useState("")
  const [searchCostCenterOpen, setSearchCostCenterOpen] = useState(false)
  const [selectedCostCenterType, setSelectedCostCenterType] = useState<CostCenterTypeRow | null>(null)
  const [selectedCostCenterTypeIndex, setSelectedCostCenterTypeIndex] = useState(-1)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleteConfirmIndex, setDeleteConfirmIndex] = useState(-1)
  const costCenterTypeGridRef = useRef<any>(null)
  const dialogWasOpenRef = useRef(false)
  const lastClassificationRowsSentRef = useRef("[]")
  const lastCostCenterRowsSentRef = useRef("[]")
  const lastStopTransactionRowsSentRef = useRef("[]")
  const onClassificationRowsChangeRef = useRef(onClassificationRowsChange)
  const onCostCenterRowsChangeRef = useRef(onCostCenterRowsChange)
  const onStopTransactionRowsChangeRef = useRef(onStopTransactionRowsChange)
  const messagesRef = useRef<any>(null)

  useEffect(() => {
    if (!popupMessage) return
    messagesRef.current?.clear?.()
    messagesRef.current?.show?.([{ severity: popupMessage.severity, summary: "", detail: popupMessage.detail, life: 4000 }])
    // الرسالة أعلى منطقة التمرير — كانت تبقى خارج النظر عند الحفظ من أسفل تبويب آخر فيبدو الحفظ "لا يعمل"
    if (popupMessage.severity === "error" || popupMessage.severity === "warn") formRootRef.current?.scrollTo?.({ top: 0, behavior: "smooth" })
  }, [popupMessage])

  useEffect(() => {
    if (requestedTab?.tab) setActiveTab(requestedTab.tab)
  }, [requestedTab])

  const focusCustomerName = useCallback(() => {
    globalThis.setTimeout(() => {
      customerNameRef?.current?.focus()
    }, 0)
  }, [customerNameRef])

  const buildStopTransactionRows = useCallback((voucherTypesList: any[], stopRows: any[] = []) => {
    const stopByVoucherType = new Map<number, any>()

    stopRows.forEach((row) => {
      const voucherTypeId = Number(row?.voucher_types_id)
      if (!Number.isNaN(voucherTypeId) && voucherTypeId > 0) {
        stopByVoucherType.set(voucherTypeId, row)
      }
    })

    return voucherTypesList.map((voucherType) => {
      const voucherTypeId = Number(voucherType.id)
      const stopRow = stopByVoucherType.get(voucherTypeId)
      return {
        voucher_types_id: voucherTypeId,
        voucher_type_name: voucherType.name || "",
        // Local form state contains a row for every voucher type, including
        // unchecked ones. Presence alone must not turn an unchecked row on.
        // Older API rows omit is_stopped and represent a stopped movement by
        // their presence, so retain that compatibility explicitly.
        is_stopped: stopRow
          ? stopRow.is_stopped == null
            ? true
            : Boolean(stopRow.is_stopped)
          : false,
        stop_date: stopRow?.stop_date ? String(stopRow.stop_date).slice(0, 10) : "",
      }
    })
  }, [])

  const buildCostCenterRows = useCallback((definitions: any[], assignments: any[] = [], centers: any[] = []) => {
    const assignmentByType = new Map<number, any>()

    assignments.forEach((row) => {
      const typeId = Number(row?.cost_center_type_id)
      if (!Number.isNaN(typeId) && typeId > 0) {
        assignmentByType.set(typeId, row)
      }
    })

    return definitions.map((type) => {
      const typeId = Number(type.id)
      const assignedRow = assignmentByType.get(typeId)
      const defaultCostCenterId = assignedRow?.default_cost_center_id != null ? Number(assignedRow.default_cost_center_id) : null
      const costCenterName =
        defaultCostCenterId != null
          ? centers.find((center) => Number(center.id) === defaultCostCenterId)?.name || assignedRow?.cost_center_name || ""
          : assignedRow?.cost_center_name || ""

      return {
        ...type,
        id: typeId,
        name: type.name ?? "",
        state_status: type.state_status ?? "اختياري",
        required_in_transactions: Number(assignedRow?.required_in_transactions ?? type.required_in_transactions ?? 1),
        cost_center_name: costCenterName,
        default_cost_center_id: defaultCostCenterId,
      }
    })
  }, [])

  const reloadCities = async () => {
    try { const response = await fetch("/api/cities", { cache: "no-store" }); if (response.ok) { const list = await response.json(); if (Array.isArray(list)) setCities(list) } } catch { /* تبقى القائمة */ }
  }

  const loadData = useCallback(async () => {
    setLoading(true)
    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => controller.abort(), 15000)
    const requestOptions = { signal: controller.signal }
    try {
      const [voucherTypesResponse, voucherBooksResponse, currenciesResponse, citiesResponse, costCenterTypesResponse, costCentersResponse, classTypesResponse, classificationsResponse] = await Promise.all([
        fetch("/api/vouchers/voucher-types", requestOptions),
        fetch("/api/vouchers/voucher-books", requestOptions),
        fetch("/api/exchange-rates", requestOptions),
        fetch("/api/cities", requestOptions),
        fetch("/api/cost-center-types", requestOptions),
        fetch("/api/cost-centers", requestOptions),
        fetch("/api/account-classification-types", requestOptions),
        fetch("/api/account-classifications", requestOptions),
      ])

      const nextVoucherTypes = voucherTypesResponse.ok ? await voucherTypesResponse.json() : []
      const nextVoucherBooks = voucherBooksResponse.ok ? await voucherBooksResponse.json() : []
      const nextCurrencies = currenciesResponse.ok ? await currenciesResponse.json() : []
      const nextCities = citiesResponse.ok ? await citiesResponse.json() : []
      const nextCostCenterTypes = costCenterTypesResponse.ok ? await costCenterTypesResponse.json() : []
      const nextCostCenters = costCentersResponse.ok ? await costCentersResponse.json() : []
      const nextClassificationTypes = classTypesResponse.ok ? await classTypesResponse.json() : []
      const nextClassifications = classificationsResponse.ok ? await classificationsResponse.json() : []

      setVoucherTypes(Array.isArray(nextVoucherTypes) ? nextVoucherTypes : [])
      setVoucherBooks(Array.isArray(nextVoucherBooks) ? nextVoucherBooks : [])
      setCurrencies(Array.isArray(nextCurrencies?.rates) ? nextCurrencies.rates : [])
      setCities(Array.isArray(nextCities) ? nextCities : [])
      setCostCenters(Array.isArray(nextCostCenters) ? nextCostCenters : [])

      const statusMap: Record<string, number> = { "اختياري": 1, "اجباري": 2, "ممنوع": 3 }
      const mappedCostCenterTypes = Array.isArray(nextCostCenterTypes)
        ? nextCostCenterTypes.map((item: any) => ({
            ...item,
            state_status: item.state_status || (item.status === 2 ? "اجباري" : item.status === 3 ? "ممنوع" : "اختياري"),
            required_in_transactions: statusMap[item.state_status || "اختياري"] || (item.status === 2 ? 2 : item.status === 3 ? 3 : 1),
            cost_center_name: item.cost_center_name || "",
            default_cost_center_id: item.default_cost_center_id ?? null,
          }))
        : []
      mappedCostCenterTypes.sort((a: CostCenterTypeRow, b: CostCenterTypeRow) => (a.id || 0) - (b.id || 0))
      setCostCenterTypes(mappedCostCenterTypes)

      const sortedClassificationTypes = Array.isArray(nextClassificationTypes)
        ? [...nextClassificationTypes].sort((a, b) => (Number(a?.id) || 0) - (Number(b?.id) || 0))
        : []
      setClassificationTypes(sortedClassificationTypes)
      setAllClassifications(Array.isArray(nextClassifications) ? nextClassifications : [])

      return {
        voucherTypes: Array.isArray(nextVoucherTypes) ? nextVoucherTypes : [],
        sortedClassificationTypes,
        costCenterTypes: mappedCostCenterTypes,
        costCenters: Array.isArray(nextCostCenters) ? nextCostCenters : [],
      }
    } catch (error) {
      console.error("Error loading unified customer definitions:", error)
      setVoucherTypes([])
      setVoucherBooks([])
      setCurrencies([])
      setCities([])
      setCostCenterTypes([])
      setCostCenters([])
      setClassificationTypes([])
      setAllClassifications([])
      return {
        voucherTypes: [],
        sortedClassificationTypes: [],
        costCenterTypes: [],
        costCenters: [],
      }
    } finally {
      window.clearTimeout(timeoutId)
      setLoading(false)
    }
  }, [])

  const reset_fields = useCallback(
    async (definitions?: { voucherTypes: any[]; sortedClassificationTypes: any[]; costCenterTypes?: any[]; costCenters?: any[] }) => {
      const voucherTypesSource = definitions?.voucherTypes ?? voucherTypes
      const classificationTypesSource = definitions?.sortedClassificationTypes ?? classificationTypes
      const costCenterTypesSource = definitions?.costCenterTypes ?? costCenterTypes
      const costCentersSource = definitions?.costCenters ?? costCenters
      const nextCostCenterRows = buildCostCenterRows(costCenterTypesSource, (formData as any).cost_centers || [], costCentersSource)

      // حقول النموذج نفسها يُفرِّغها المستدعي (reset_fields في customers.tsx — مع رقم مُولَّد وحساب
      // أب افتراضي من إعدادات النظام). كانت تُكتَب هنا مرة ثانية بعد تحميل التعريفات فتمحو الحساب
      // الأب الافتراضي وتجعل النموذج الفارغ يبدو "مُعدَّلاً" مباشرة بعد فتحه. هنا الحالة المحلية فقط.
      setActiveTab("address-location")
      setAllowTransWithDiffCurr(String(formData.allow_trans_with_diff_curr ?? "0"))
      setIscalcCurrDiffRates(Boolean(formData.iscalc_curr_diff_rates))
      setStopTransactionRows(buildStopTransactionRows(voucherTypesSource, []))
      setClassificationRows(
        classificationTypesSource.map((type: any) => ({
          id: Number(type.id),
          name: type.name ?? "",
          classification_id: null,
          classification_name: "",
        })),
      )
      setCostCenterTypes(nextCostCenterRows)
      setNewClassificationTypeName("")
      setNewClassificationTypeId(null)
      setNewClassificationName("")
      setClassificationTypeError("")
      setClassificationTypeMessage("")
      setClassificationError("")
      setCostCenterTypeError("")
      setCostCenterTypeMessage("")
      setSelectedClassificationType(null)
      setSelectedClassificationTypeIndex(-1)
      setSearchAccountClassificationOpen(false)
      setShowDeleteClassificationConfirm(false)
      setDeleteClassificationConfirmIndex(-1)
      setSelectedCostCenterType(null)
      setSelectedCostCenterTypeIndex(-1)
      setSearchCostCenterOpen(false)
      setShowDeleteConfirm(false)
      setDeleteConfirmIndex(-1)
      setShowClassificationTypeForm(false)
      setShowClassificationForm(false)
      setShowCustomerSearch(false)
      focusCustomerName()
      onClassificationRowsChange?.(
        classificationTypesSource.map((type: any) => ({
          id: Number(type.id),
          name: type.name ?? "",
          classification_id: null,
          classification_name: "",
        })),
      )
    },
    [buildCostCenterRows, buildStopTransactionRows, classificationTypes, costCenterTypes, costCenters, focusCustomerName, formData, onClassificationRowsChange, voucherTypes],
  )

  useEffect(() => {
    const syncFatherAccount = async () => {
      const fatherId = String(formData.father_id ?? "").trim()

      setAllowTransWithDiffCurr(String(formData.allow_trans_with_diff_curr ?? "0"))
      setIscalcCurrDiffRates(Boolean(formData.iscalc_curr_diff_rates))

      if (!fatherId) {
        setFatherAccountCode("")
        setFatherAccountName("")
        return
      }

      try {
        const response = await fetch(`/api/accounts/${Number(fatherId)}`)
        if (!response.ok) return

        const account = await response.json()
        setFatherAccountCode(account?.code ? String(account.code) : fatherId)
        setFatherAccountName(account?.code && account?.name ? `${account.code} - ${account.name}` : "")
      } catch (error) {
        console.error("Error loading father account for unified customers:", error)
      }
    }

    void syncFatherAccount()
  }, [formData.father_id, formData.allow_trans_with_diff_curr, formData.iscalc_curr_diff_rates])

  useEffect(() => {
    if (!open) {
      dialogWasOpenRef.current = false
      return
    }

    if (dialogWasOpenRef.current) return
    dialogWasOpenRef.current = true

    const init = async () => {
      try {
        setLoading(true)
        const definitions = await loadData()
        // The parent has already populated formData when an existing customer is
        // opened. Resetting here changed an edit popup back into a new record.
        if (currentCustomerId <= 0 && Number(formData.id || 0) <= 0) {
          await reset_fields(definitions)
        }
      } catch (error) {
        console.error("Failed to initialize unified customers popup:", error)
      } finally {
        setLoading(false)
      }
    }

    void init()
  }, [currentCustomerId, formData.id, loadData, open, reset_fields])

  useEffect(() => {
    if (!formData.id && !formData.currency_id && currencies.length > 0) {
      const firstCurrencyId = String(currencies[0].currency_id ?? currencies[0].id ?? "")
      if (firstCurrencyId) {
        // عملة افتراضية لسجل جديد — ليست تعديلاً من المستخدم.
        if (applyFormDefaults) applyFormDefaults({ currency_id: firstCurrencyId })
        else updateField("currency_id" as keyof UnifiedCustomerFormData, firstCurrencyId as any)
      }
    }
  }, [currencies, formData.currency_id, formData.id, updateField, applyFormDefaults])

  // Rebuild the stop-transaction rows only when the parent's data really changes (a record is
  // loaded / reset). It must not react to local row edits: the edit is sent up, comes back as
  // formData.stop_transactions, and rebuilding against the not-yet-updated value ping-ponged the
  // rows between old and new forever ("Maximum update depth exceeded", popup frozen).
  const stopTransactionsFromParent = (formData as any).stop_transactions
  useEffect(() => {
    if (!voucherTypes.length) return
    const incoming = Array.isArray(stopTransactionsFromParent) ? stopTransactionsFromParent : []
    if (JSON.stringify(incoming) === lastStopTransactionRowsSentRef.current) return
    const nextRows = buildStopTransactionRows(voucherTypes, incoming)
    setStopTransactionRows(current => (rowsMatch(nextRows, current) ? current : nextRows))
  }, [voucherTypes, stopTransactionsFromParent, buildStopTransactionRows])

  useEffect(() => {
    onClassificationRowsChangeRef.current = onClassificationRowsChange
  }, [onClassificationRowsChange])

  useEffect(() => {
    onCostCenterRowsChangeRef.current = onCostCenterRowsChange
  }, [onCostCenterRowsChange])

  useEffect(() => {
    onStopTransactionRowsChangeRef.current = onStopTransactionRowsChange
  }, [onStopTransactionRowsChange])

  useEffect(() => {
    const serializedRows = JSON.stringify(classificationRows)
    if (serializedRows === lastClassificationRowsSentRef.current) return
    lastClassificationRowsSentRef.current = serializedRows
    onClassificationRowsChangeRef.current?.(classificationRows)
  }, [classificationRows])

  useEffect(() => {
    const serializedRows = JSON.stringify(costCenterTypes)
    if (serializedRows === lastCostCenterRowsSentRef.current) return
    lastCostCenterRowsSentRef.current = serializedRows
    onCostCenterRowsChangeRef.current?.(costCenterTypes)
  }, [costCenterTypes])

  useEffect(() => {
    const serializedRows = JSON.stringify(stopTransactionRows)
    if (serializedRows === lastStopTransactionRowsSentRef.current) return
    lastStopTransactionRowsSentRef.current = serializedRows
    onStopTransactionRowsChangeRef.current?.(stopTransactionRows)
  }, [stopTransactionRows])

  const visibleStopTransactionRows = useMemo(() => {
    const hiddenNames = [tr("طلبية مبيعات"), tr("طلبية مشتريات"), tr("إرسالية مبيعات"), tr("إرسالية مشتريات")]

    return stopTransactionRows.filter((row) => {
      const voucherTypeName = String(row?.voucher_type_name || "")
      return !hiddenNames.some((hiddenName) => voucherTypeName.includes(hiddenName))
    })
  }, [stopTransactionRows])

  const voucherTypeRows = useMemo(() => {
    return Array.isArray(formData.voucherType) ? formData.voucherType : []
  }, [formData.voucherType])

  const updateVoucherTypeRows = useCallback((rows: VoucherItem[]) => {
    updateField("voucherType" as keyof UnifiedCustomerFormData, rows as any)
  }, [updateField])

  const handleAddVoucherTypeRow = useCallback(() => {
    const nextRows = [...voucherTypeRows]
    const maxSer = nextRows.reduce((max, row) => (Number(row.ser) > max ? Number(row.ser) : max), 0)
    const firstType = voucherTypes[0] || { id: 0, name: "" }
    const firstBook = voucherBooks[0] || { id: 0, name: "" }

    nextRows.push({
      ser: maxSer + 1,
      type_id: Number(firstType.id) || 0,
      type_name: String(firstType.name || ""),
      book_id: Number(firstBook.id) || 0,
      book_name: String(firstBook.name || ""),
    } as VoucherItem)

    updateVoucherTypeRows(nextRows)
  }, [voucherTypeRows, voucherTypes, voucherBooks, updateVoucherTypeRows])

  const handleDeleteVoucherTypeRow = useCallback((index: number) => {
    const nextRows = [...voucherTypeRows]
    if (index >= 0 && index < nextRows.length) {
      nextRows.splice(index, 1)
    }
    updateVoucherTypeRows(nextRows)
  }, [voucherTypeRows, updateVoucherTypeRows])

  const handleUpdateVoucherTypeRow = useCallback((index: number, updates: Partial<VoucherItem>) => {
    const nextRows = [...voucherTypeRows]
    nextRows[index] = { ...nextRows[index], ...updates } as VoucherItem
    updateVoucherTypeRows(nextRows)
  }, [voucherTypeRows, updateVoucherTypeRows])

  const stopTransactionScheme = useMemo(
    () => ({
      name: "StopTransactionScheme",
      columns: [
        {
          header: tr("إيقاف الحركات"),
          name: "is_stopped",
          width: 120,
          align: "center",
          isReadOnly: true,
          body: (cell: any) => (
            <div className="flex h-full items-center justify-center">
              <Checkbox
                checked={Boolean(cell.row.dataItem.is_stopped)}
                className="size-3.5 rounded-sm border-slate-400 data-[state=checked]:border-blue-600 data-[state=checked]:bg-blue-600"
                onCheckedChange={(checked) => {
                  const nextValue = Boolean(checked)
                  setStopTransactionRows((prev) =>
                    prev.map((row) =>
                      row.voucher_types_id === cell.row.dataItem.voucher_types_id
                        ? {
                            ...row,
                            is_stopped: nextValue,
                            stop_date: nextValue ? row.stop_date || new Date().toISOString().slice(0, 10) : "",
                          }
                        : row,
                    ),
                  )
                }}
              />
            </div>
          ),
        },
        { header: tr("نوع الحركة"), name: "voucher_type_name", width: "*", minWidth: 260, isReadOnly: true },
        {
          header: tr("تاريخ إيقاف الحركة"),
          name: "stop_date",
          width: 140,
          align: "center",
          isReadOnly: true,
          body: (cell: any) => (
            <Input
              type="date"
              value={cell.row.dataItem.stop_date || ""}
              disabled={true}
              onChange={(e) => {
                const value = e.target.value
                setStopTransactionRows((prev) =>
                  prev.map((row) =>
                    row.voucher_types_id === cell.row.dataItem.voucher_types_id
                      ? { ...row, stop_date: value }
                      : row,
                  ),
                )
              }}
              className="h-9 text-start"
            />
          ),
        },
      ],
    }),
    [],
  )

  const classificationTypeScheme = useMemo(
    () => ({
      name: "ClassificationTypeScheme",
      columns: [
        { header: tr("معرف نوع التصنيف"), name: "id", width: 120, isReadOnly: true, visible: false },
        { header: tr("نوع التصنيف"), name: "name", width: 200, isReadOnly: true, visible: true },
        { header: tr("معرف التصنيف"), name: "classification_id", width: 120, isReadOnly: true, visible: false },
        { header: tr("التصنيف"), name: "classification_name", width: "*", minWidth: 200, isReadOnly: true, visible: true },
        {
          name: "btnSearchClassification",
          header: " ",
          width: 65,
          buttonBody: "button",
          align: "center",
          title: tr("بحث"),
          iconType: "search",
          className: "btn-search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            e.stopPropagation()
            const row = classificationRows[ctx.row.index]
            if (!row) return
            setSelectedClassificationType({ id: row.id, name: row.name })
            setSelectedClassificationTypeIndex(ctx.row.index)
            setSearchAccountClassificationOpen(true)
          },
          visible: true,
          visibleInColumnChooser: true,
        },
        {
          name: "btnDelete",
          header: " ",
          width: 65,
          buttonBody: "button",
          align: "center",
          title: tr("حذف"),
          iconType: "delete",
          className: "btn-delete",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            e.stopPropagation()
            setDeleteClassificationConfirmIndex(ctx.row.index)
            setShowDeleteClassificationConfirm(true)
          },
          visible: true,
          visibleInColumnChooser: true,
        },
      ],
    }),
    [classificationRows],
  )

  const classificationRowsWithIndex = useMemo(
    () => classificationRows.map((item, index) => ({ ...item, __index__: index + 1 })),
    [classificationRows],
  )

  const handleAddClassificationType = useCallback(() => {
    setNewClassificationTypeName("")
    setClassificationTypeError("")
    setShowClassificationTypeForm(true)
  }, [])

  const handleSaveClassificationType = useCallback(async () => {
    const name = newClassificationTypeName.trim()
    if (!name) {
      setClassificationTypeError(tr("اسم نوع التصنيف مطلوب"))
      return
    }

    try {
      const response = await fetch("/api/account-classification-types", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      })

      if (!response.ok) throw new Error("failed to save classification type")
      const saved = await response.json()
      const nextRow = {
        id: Number(saved.id ?? Date.now()),
        name: saved.name ?? name,
        classification_id: null,
        classification_name: "",
      }
      setClassificationRows((prev) => [...prev, nextRow])
      setClassificationTypeMessage(tr("تمت إضافة نوع التصنيف بنجاح"))
      setShowClassificationTypeForm(false)
      setNewClassificationTypeName("")
    } catch (error) {
      console.error(error)
      setClassificationTypeError(tr("فشل في حفظ نوع التصنيف"))
    }
  }, [newClassificationTypeName])

  // "اضافة نوع مركز تكلفة جديد": يُنشأ النوع في /api/cost-center-types ويُضاف للجدول فوراً
  const [showCostCenterTypeForm, setShowCostCenterTypeForm] = useState(false)
  const [newCostCenterTypeName, setNewCostCenterTypeName] = useState("")
  const [newCostCenterTypeError, setNewCostCenterTypeError] = useState("")
  const [savingCostCenterType, setSavingCostCenterType] = useState(false)
  const handleSaveCostCenterType = useCallback(async () => {
    const name = newCostCenterTypeName.trim()
    if (!name) { setNewCostCenterTypeError(tr("اسم النوع مطلوب")); return }
    setSavingCostCenterType(true)
    setNewCostCenterTypeError("")
    try {
      const response = await fetch("/api/cost-center-types", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, status: 1 }) })
      const saved = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(saved?.error || tr("فشل في حفظ نوع مركز التكلفة"))
      setCostCenterTypes((prev) => [...prev, { ...saved, id: Number(saved.id), name: saved.name ?? name, state_status: "اختياري", required_in_transactions: 1, cost_center_name: "", default_cost_center_id: null }])
      setCostCenterTypeMessage(tr("تمت إضافة نوع مركز التكلفة بنجاح"))
      setShowCostCenterTypeForm(false)
      setNewCostCenterTypeName("")
    } catch (error: any) {
      setNewCostCenterTypeError(error?.message || tr("فشل في حفظ نوع مركز التكلفة"))
    } finally {
      setSavingCostCenterType(false)
    }
  }, [newCostCenterTypeName])

  const handleAddClassificationRow = useCallback(() => {
    setNewClassificationTypeId(null)
    setNewClassificationName("")
    setClassificationError("")
    setShowClassificationForm(true)
  }, [])

  const handleNew = useCallback(() => {
    onNew()
  }, [onNew])

  // F3 حفظ / F4 حذف / F5 جديد — بلا أثر بينما نافذة فرعية مفتوحة (تصنيف/مركز تكلفة/تأكيد حذف)
  // فتمنح مفاتيحها الخاصة أولوية بلا تعارض، بنفس أسلوب compact-product-form.tsx.
  const nestedPopupOpen =
    showClassificationTypeForm ||
    showClassificationForm ||
    searchAccountClassificationOpen ||
    showDeleteClassificationConfirm ||
    searchCostCenterOpen ||
    showCostCenterTypeForm ||
    showDeleteConfirm
  // F3 حفظ / F9 حذف / F4 نسخ / F5 جديد: UniversalToolbar (lib/hotkeys.ts) — تعطَّل عبر disableHotkeys

  // نسخ الاسم العربي للإنجليزي عند الخروج من الحقل فقط إن كتب المستخدم الاسم فعلاً لهذا السجل —
  // مجرد مرور التركيز على حقل الاسم (كالتركيز التلقائي بعد تحميل سجل ثم ضغط "جديد") كان يملأ
  // الاسم الإنجليزي الفارغ فيبدو السجل "مُعدَّلاً" ويظهر تنبيه الحفظ دون أي تعديل حقيقي.
  const nameEditedRef = useRef(false)
  useEffect(() => {
    nameEditedRef.current = false
  }, [formData.id, formData.customer_code])
  const copyNameToEnglishIfEdited = () => {
    if (!nameEditedRef.current) return
    if (!formData.name_en.trim() && formData.name.trim()) updateField("name_en", formData.name.trim())
  }

  const formRootRef = useRef<HTMLDivElement>(null)
  const enterAsTabEnabledRef = useRef(true)
  enterAsTabEnabledRef.current = !nestedPopupOpen
  useEffect(() => {
    if (!open || !formRootRef.current) return
    return attachEnterAsTab(formRootRef.current, enterAsTabEnabledRef)
  }, [open])

  const handleSaveClassification = useCallback(async () => {
    if (!newClassificationTypeId) {
      setClassificationError(tr("يجب اختيار نوع التصنيف"))
      return
    }
    if (!newClassificationName.trim()) {
      setClassificationError(tr("اسم التصنيف مطلوب"))
      return
    }

    const selectedType = classificationTypes.find((item: any) => String(item.id) === String(newClassificationTypeId))
    if (!selectedType) {
      setClassificationError(tr("نوع التصنيف غير صحيح"))
      return
    }

    try {
      const response = await fetch("/api/account-classifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classification_type_id: Number(selectedType.id),
          name: newClassificationName.trim(),
        }),
      })

      if (!response.ok) throw new Error("failed to save classification")
      const saved = await response.json()
      setAllClassifications((prev) => [
        ...prev,
        {
          id: Number(saved.id ?? Date.now()),
          name: saved.name ?? newClassificationName.trim(),
          classification_type_id: Number(selectedType.id),
          classification_type_name: selectedType.name,
        },
      ])
      setClassificationRows((prev) =>
        prev.map((row) =>
          Number(row.id) === Number(selectedType.id)
            ? {
                ...row,
                classification_id: saved.id != null ? Number(saved.id) : row.classification_id,
                classification_name: saved.name ?? newClassificationName.trim(),
              }
            : row,
        ),
      )
      onClassificationRowsChange?.(
        classificationRows.map((row) =>
          Number(row.id) === Number(selectedType.id)
            ? {
                ...row,
                classification_id: saved.id != null ? Number(saved.id) : row.classification_id,
                classification_name: saved.name ?? newClassificationName.trim(),
              }
            : row,
        ),
      )
      setShowClassificationForm(false)
      setNewClassificationTypeId(null)
      setNewClassificationName("")
      setClassificationError("")
    } catch (error) {
      console.error(error)
      setClassificationError(tr("فشل في حفظ التصنيف"))
    }
  }, [classificationTypes, newClassificationName, newClassificationTypeId])

  const handleSelectAccountClassification = useCallback(
    (classification: any) => {
      if (selectedClassificationTypeIndex < 0) return
      setClassificationRows((prev) =>
        prev.map((row, index) =>
          index === selectedClassificationTypeIndex
            ? {
                ...row,
                classification_id: Number(classification.id),
                classification_name: classification.name || row.classification_name,
              }
            : row,
        ),
      )
      setSearchAccountClassificationOpen(false)
      setSelectedClassificationType(null)
      setSelectedClassificationTypeIndex(-1)
    },
    [selectedClassificationTypeIndex],
  )

  const handleConfirmDeleteClassification = useCallback(() => {
    if (deleteClassificationConfirmIndex >= 0) {
      setClassificationRows((prev) =>
        prev.map((row, index) =>
          index === deleteClassificationConfirmIndex
            ? { ...row, classification_id: null, classification_name: "" }
            : row,
        ),
      )
    }
    setShowDeleteClassificationConfirm(false)
    setDeleteClassificationConfirmIndex(-1)
  }, [deleteClassificationConfirmIndex])

  const handleCostCenterTypeSearchClick = useCallback((rowIndex: number) => {
    setSelectedCostCenterTypeIndex(rowIndex)
    setSelectedCostCenterType(costCenterTypes[rowIndex] || null)
    setSearchCostCenterOpen(true)
  }, [costCenterTypes])

  const handleCostCenterTypeDeleteClick = useCallback((rowIndex: number) => {
    setDeleteConfirmIndex(rowIndex)
    setShowDeleteConfirm(true)
  }, [])

  const handleConfirmDelete = useCallback(() => {
    if (deleteConfirmIndex >= 0 && deleteConfirmIndex < costCenterTypes.length) {
      const nextTypes = costCenterTypes.map((item, index) =>
        index === deleteConfirmIndex
          ? { ...item, default_cost_center_id: null, cost_center_name: "" }
          : item,
      )
      setCostCenterTypes(nextTypes)
      setCostCenterTypeMessage(tr("تم حذف مركز التكلفة بنجاح"))
    }
    setShowDeleteConfirm(false)
    setDeleteConfirmIndex(-1)
  }, [costCenterTypes, deleteConfirmIndex])

  const handleCostCenterTypeStatusChange = useCallback((rowIndex: number) => {
    setCostCenterTypes((prev) =>
      prev.map((item, index) => {
        if (index !== rowIndex) return item
        const nextStatus = item.state_status === "اختياري" ? "اجباري" : item.state_status === "اجباري" ? "ممنوع" : "اختياري"
        const requiredMap: Record<string, number> = { اختياري: 1, اجباري: 2, ممنوع: 3 }
        return {
          ...item,
          state_status: nextStatus,
          required_in_transactions: requiredMap[nextStatus],
        }
      }),
    )
  }, [])

  const handleSelectCostCenter = useCallback((center: CostCenterItem) => {
    if (selectedCostCenterTypeIndex < 0) return
    setCostCenterTypes((prev) =>
      prev.map((item, index) =>
        index === selectedCostCenterTypeIndex
          ? { ...item, cost_center_name: center.name, default_cost_center_id: center.id }
          : item,
      ),
    )
    setCostCenterTypeMessage(tr("تم ربط مركز التكلفة {0}", center.name))
  }, [selectedCostCenterTypeIndex])

  const costCenterTypeScheme = useMemo(
    () => ({
      name: "CostCenterTypeScheme",
      columns: [
        { header: tr("اسم نوع مركز الكلفة"), name: "name", width: "*", minWidth: 250, isReadOnly: true },
        { header: tr("الحالة"), name: "state_status", width: 150, isReadOnly: true },
        { header: "Required in Transactions", name: "required_in_transactions", width: 0, isReadOnly: true, visible: true },
        {
          name: "btnStatusChange",
          header: " ",
          width: 80,
          buttonBody: "button",
          align: "center",
          title: tr("تغيير الحالة"),
          iconType: "edit",
          className: "btn-status",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            e.stopPropagation()
            handleCostCenterTypeStatusChange(ctx.row.index)
          },
          visible: true,
          visibleInColumnChooser: true,
        },
        { header: tr("مركز التكلفة"), name: "cost_center_name", width: 200, isReadOnly: true },
        {
          name: "btnSearch",
          header: " ",
          width: 65,
          buttonBody: "button",
          align: "center",
          title: tr("بحث"),
          iconType: "search",
          className: "btn-search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            e.stopPropagation()
            handleCostCenterTypeSearchClick(ctx.row.index)
          },
          visible: true,
          visibleInColumnChooser: true,
        },
        {
          name: "btnDelete",
          header: " ",
          width: 65,
          buttonBody: "button",
          align: "center",
          title: tr("حذف"),
          iconType: "delete",
          className: "btn-delete",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            e.stopPropagation()
            handleCostCenterTypeDeleteClick(ctx.row.index)
          },
          visible: true,
          visibleInColumnChooser: true,
        },
      ],
    }),
    [handleCostCenterTypeDeleteClick, handleCostCenterTypeSearchClick, handleCostCenterTypeStatusChange],
  )

  return (
    <div ref={setPopupRoot} className="unified-customers-compact relative flex h-full min-w-0 flex-col">
      <ProgressSpinner loading={loading} />
      <CustomerSearchPopup
        visible={showCustomerSearch}
        type={entityTypeCode}
        vch_type={0}
        onClose={() => setShowCustomerSearch(false)}
        onSelect={onCustomerSelect || (() => undefined)}
      />

      {/* شريط الأدوات ثابت أعلى النافذة دوماً (لا يتحرَّك مع تمرير المحتوى) — بنفس أسلوب
          components/customer/unified-accounts-refactored.tsx (flex-shrink-0 لرأس + flex-1
          overflow-y-auto لجسم قابل للتمرير)، بدل sticky/هوامش سالبة أقل ثباتاً. */}
      <div className="flex-shrink-0" dir={appDir()}>
        <div className="w-full">
          {/* كل الأزرار مربوطة بمعالجات المستدعي، ومعطَّلة أثناء التحميل/الحفظ/الحذف (isLoading/isSaving)
              حتى لا يُنفَّذ إجراءان متداخلان على نفس السجل. أزرار الأدوات تظهر فقط إن مُرِّر معالجها. */}
          <UniversalToolbar
            disableHotkeys={hotkeysDisabled}
            onFirst={onFirst}
            onPrevious={onPrevious}
            onNext={onNext}
            onLast={onLast}
            onNew={handleNew}
            onSave={onSave}
            // زر "حذف" (أيقونة + نص) يظهر فقط لسجل محفوظ — مخفي تماماً للسجل الجديد (المعرّف 0)
            onDelete={!isNewRecord && currentCustomerId > 0 ? onDelete : undefined}
            showUtilityLabels
            // زر "نسخ" مخفي في شاشة العملاء/الموردين (onClone غير مُمرَّر للشريط)
            onPrint={onPrint}
            onReport={onReport}
            // السجل الجديد يُعرَض بعد آخر سجل (N+1 / N) بدل رقم آخر سجل كان مفتوحاً قبله.
            currentRecord={isNewRecord ? totalRecords + 1 : currentIndex + 1}
            totalRecords={totalRecords}
            isFirstRecord={!isNewRecord && currentIndex <= 0}
            isLastRecord={!isNewRecord && currentIndex >= totalRecords - 1}
            isLoading={loading}
            isSaving={isSaving}
            canSave={!loading}
            canDelete={!isNewRecord && currentCustomerId > 0}
            canClone={!isNewRecord && currentCustomerId > 0}
            canPrint={!isNewRecord && currentCustomerId > 0}
            isNewRecord={isNewRecord}
          />
        </div>
      </div>

      <div ref={formRootRef} className="customer-definition-form flex-1 space-y-4 overflow-y-auto px-3 pb-5 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-4 lg:px-5">
      <Messages innerRef={messagesRef} />
      {isSalesman && (
        <Card className="border-emerald-200 shadow-sm">
          <CardHeader className="border-b border-emerald-100 bg-emerald-50/60 pb-3 pt-3">
            <CardTitle className="text-base">{tr("بيانات المندوب")}</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 p-4 md:grid-cols-3">
            <div className="space-y-1"><Label>{tr("رقم المندوب *")}</Label><Input value={formData.customer_code} readOnly className="bg-slate-100" /></div>
            <div className="space-y-1"><Label>{tr("اسم المندوب *")}</Label><Input ref={customerNameRef} value={formData.name} onChange={(e) => updateField("name", e.target.value)} /></div>
            <div className="space-y-1"><Label>{tr("الاسم بالإنجليزي")}</Label><Input dir="ltr" value={formData.name_en} onChange={(e) => updateField("name_en", e.target.value)} /></div>
            <div className="space-y-1"><Label>{tr("الوظيفة")}</Label><Input value={formData.job_title} onChange={(e) => updateField("job_title", e.target.value)} /></div>
            <div className="space-y-1"><Label>{tr("التصنيف")}</Label><Input value={formData.classification} onChange={(e) => updateField("classification", e.target.value)} /></div>
            <div className="space-y-1"><Label>{tr("المنطقة")}</Label><Input value={formData.region} onChange={(e) => updateField("region", e.target.value)} /></div>
            <div className="space-y-1"><Label>{tr("الجوال")}</Label><Input value={formData.mobile1} onChange={(e) => updateField("mobile1", e.target.value)} /></div>
            <div className="space-y-1"><Label>{tr("البريد الإلكتروني")}</Label><Input type="email" value={formData.email} onChange={(e) => updateField("email", e.target.value)} /></div>
            <div className="space-y-1"><Label>{tr("حساب الأب (الحساب الرئيسي)")}</Label><AutoCompleteAccount label="" leafOnly={false} value={fatherAccountCode} placeholder={tr("اختر حساب المندوبين")} showCostCenterButton={false} requiredTypeValues={[4]} onValueChange={(value) => { setFatherAccountCode(value); if (!value) updateField("father_id", "") }} onAccountSelect={(account) => { setFatherAccountCode(account?.code || ""); updateField("father_id", account ? String(account.id) : "") }} /></div>
            <div className="space-y-1"><Label>{tr("عمولة المبيعات %")}</Label><Input type="number" min="0" max="100" step="0.001" value={formData.sales_commission} onChange={(e) => updateField("sales_commission", e.target.value)} /></div>
            <div className="space-y-1"><Label>{tr("عمولة التحصيل %")}</Label><Input type="number" min="0" max="100" step="0.001" value={formData.collection_commission} onChange={(e) => updateField("collection_commission", e.target.value)} /></div>
            <div className="space-y-1 md:col-span-2"><Label>{tr("العنوان")}</Label><Input value={formData.address} onChange={(e) => updateField("address", e.target.value)} /></div>
            <div className="space-y-1 md:col-span-3"><Label>{tr("ملاحظات")}</Label><Textarea rows={2} value={formData.general_notes} onChange={(e) => updateField("general_notes", e.target.value)} /></div>
          </CardContent>
        </Card>
      )}
      <div className={isSalesman ? "hidden" : ""}>
      <Card className="customer-hero-card">
        <CardHeader>
          <CardTitle>
            <span className="customer-hero-icon"><UserRound className="h-[18px] w-[18px]" /></span>
            <span className="flex flex-col gap-0.5">
              <span>{tr("المعلومات الأساسية والتعريف")}</span>
              <span className="text-xs font-semibold text-[color:var(--cf-muted)]">{tr("بيانات {0} الأساسية — الحقول المعلَّمة * إلزامية", entityLabel)}</span>
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 pb-3">
          <div className="flex flex-col items-stretch gap-3 md:flex-row">
            <div className="flex-1 space-y-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <Label htmlFor="customer_code" className="text-sm font-medium">
                    {tr("رقم {0} *", entityLabel)}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="customer_code"
                      value={formData.customer_code}
                      onChange={(e) => updateField("customer_code", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                      onBlur={async (e) => {
                        await onCustomerCodeBlur?.(e.target.value)
                      }}
                      className="text-start"
                      placeholder={tr("رقم {0}", entityLabel)}
                      maxLength={8}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      title={tr("بحث عن {0}", entityIndef)}
                      aria-label={tr("بحث عن {0}", entityIndef)}
                      onClick={() => setShowCustomerSearch(true)}
                      className="h-9 w-10 shrink-0 rounded-lg border-indigo-200 bg-indigo-50 p-0 text-indigo-700 shadow-sm transition hover:border-indigo-300 hover:bg-indigo-100 hover:text-indigo-800"
                    >
                      <Search className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="customer_name" className="text-xs font-medium text-slate-600">
                    {tr("اسم {0} *", entityLabel)}
                  </Label>
                  <Input
                    id="customer_name"
                    ref={customerNameRef}
                    value={formData.name}
                    onChange={(e) => {
                      nameEditedRef.current = true
                      updateField("name", e.target.value.slice(0, 100))
                    }}
                    onBlur={copyNameToEnglishIfEdited}
                    className={`h-9 border-slate-200 bg-slate-50/60 text-start shadow-none focus-visible:border-slate-400 focus-visible:ring-1 focus-visible:ring-slate-200 ${validationErrors.name ? "border-red-500" : ""}`}
                    placeholder=""
                    maxLength={100}
                    required
                  />
                  {validationErrors.name && <p className="text-red-500 text-xs mt-1">{validationErrors.name}</p>}
                </div>

                <div className="space-y-1">
                  <Label htmlFor="customer_name_en" className="text-xs font-medium text-slate-600">
                    {tr("اسم {0} بالانجليزي", entityLabel)}
                  </Label>
                  <Input
                    id="customer_name_en"
                    value={formData.name_en}
                    onChange={(e) => updateField("name_en", e.target.value.slice(0, 100))}
                    onBlur={copyNameToEnglishIfEdited}
                    className="h-9 border-slate-200 bg-slate-50/60 text-end shadow-none focus-visible:border-slate-400 focus-visible:ring-1 focus-visible:ring-slate-200"
                    placeholder=""
                    maxLength={100}
                    dir="ltr"
                  />
                </div>
              </div>
            </div>

            <ImageUploadField
              value={formData.image_url}
              onChange={(value) => updateField("image_url", value)}
              label={tr("صورة {0}", entityLabel)}
              size={160}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <div>
              <Label htmlFor="pricecategory" className="text-sm font-medium">{tr("فئة السعر")}</Label>
              <PrimeDropdown
                inputId="pricecategory" addTarget={LOOKUP_TARGETS.price_category} onAddRefresh={() => onReloadLookups?.("pricecategory")}
                value={formData.pricecategory || null}
                options={pricecategory.map((item) => ({ label: item.name, value: item.id }))}
                optionLabel="label"
                optionValue="value"
                placeholder={tr("اختر فئة السعر")}
                filter={true}
                className="invoice-currency-dropdown w-full"
                {...popupDropdownProps}
                filterInputAutoFocus={true}
                onChange={(e: any) => updateField("pricecategory", e.value ?? 0)}
              />
            </div>
            <div>
              <Label htmlFor="salesman" className="text-sm font-medium">{tr("المندوب")}</Label>
              <PrimeDropdown
                inputId="salesman" addTarget={isSalesman ? undefined : LOOKUP_TARGETS.salesman} onAddRefresh={() => onReloadLookups?.("salesmen")}
                value={formData.salesman || null}
                options={salesmen.map((item) => ({ label: item.name, value: item.name }))}
                optionLabel="label"
                optionValue="value"
                placeholder={tr("اختر المندوب")}
                filter={true}
                className="invoice-currency-dropdown w-full"
                {...popupDropdownProps}
                filterInputAutoFocus={true}
                onChange={(e: any) => updateField("salesman", e.value || "")}
              />
            </div>
            <div>
                  <Label htmlFor="classification" className="text-sm font-medium">{tr("تصنيف ")}{entityLabel}</Label>
                  <PrimeDropdown
                    inputId="classification" addTarget={isSupplier ? LOOKUP_TARGETS.supplier_category : LOOKUP_TARGETS.customer_category} onAddRefresh={() => onReloadLookups?.("classifications")}
                    value={formData.classification || null}
                    options={classifications.map((item) => ({ label: item.group_name || item.name || "", value: item.group_name || item.name || "" }))}
                    optionLabel="label"
                    optionValue="value"
                    placeholder={tr("اختر تصنيف {0}", entityLabel)}
                    filter={true}
                    className="invoice-currency-dropdown w-full"
                    {...popupDropdownProps}
                    filterInputAutoFocus={true}
                    onChange={(e: any) => updateField("classification", e.value || "")}
                  />
                </div>


          </div>
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4" dir={appDir()}>
        <TabsList className="customer-tabs">
          <TabsTrigger value="address-location" className="customer-tab">{tr("العنوان والموقع")}</TabsTrigger>
          <TabsTrigger value="financial-tax" className="customer-tab">{tr("المعلومات المالية والضريبية")}</TabsTrigger>
          <TabsTrigger value="default-voucher-books" className="customer-tab">{tr("دفاتر السندات الافتراضية")}</TabsTrigger>
          <TabsTrigger value="cost-centers" className="customer-tab">{tr("مراكز التكلفة")}</TabsTrigger>
          <TabsTrigger value="stop-transactions" className="customer-tab">{tr("إيقاف الحركات")}</TabsTrigger>
          <TabsTrigger value="attachments" className="customer-tab">{tr("المرفقات")}</TabsTrigger>
        </TabsList>

        <TabsContent value="address-location" className="space-y-4" dir={appDir()}>
          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="text-lg">{tr("العنوان والموقع")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="city" className="text-sm font-medium">{tr("المدينة")}</Label>
                  <PrimeDropdown
                    inputId="city" addTarget={LOOKUP_TARGETS.city} onAddRefresh={() => void reloadCities()}
                    value={formData.city_id || null}
                    options={cities.map((city: any) => ({ label: city.name || city.city_name || city.name_ar || city.name_en || "", value: String(city.id) }))}
                    optionLabel="label"
                    optionValue="value"
                    placeholder={tr("اختر المدينة")}
                    filter={true}
                    className="invoice-currency-dropdown w-full"
                    {...popupDropdownProps}
                    filterInputAutoFocus={true}
                    onChange={(e: any) => {
                      const selected = cities.find((city: any) => String(city.id) === String(e.value ?? ""))
                      updateField("city_id" as keyof UnifiedCustomerFormData, (e.value ? String(e.value) : "") as any)
                      updateField("city", selected ? String(selected.name || "") : "")
                    }}
                  />
                </div>
                
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="mobile1" className="text-sm font-medium">{tr("الجوال الأول")}{requiredContactFields?.phone ? " *" : ""}</Label>
                  <Input id="mobile1" value={formData.mobile1} onChange={(e) => updateField("mobile1", e.target.value)} className={`text-start ${validationErrors.mobile1 ? "border-red-500" : ""}`} />
                  {validationErrors.mobile1 && <p className="text-red-500 text-xs mt-1">{validationErrors.mobile1}</p>}
                </div>
                <div>
                  <Label htmlFor="mobile2" className="text-sm font-medium">{tr("الجوال الثاني")}</Label>
                  <Input id="mobile2" value={formData.mobile2} onChange={(e) => updateField("mobile2", e.target.value)} className="text-start" />
                </div>
                <div>
                  <Label htmlFor="whatsapp1" className="text-sm font-medium">{tr("واتساب الأول")}</Label>
                  <Input id="whatsapp1" value={formData.whatsapp1} onChange={(e) => updateField("whatsapp1", e.target.value)} className="text-start" />
                </div>
                <div>
                  <Label htmlFor="whatsapp2" className="text-sm font-medium">{tr("واتساب الثاني")}</Label>
                  <Input id="whatsapp2" value={formData.whatsapp2} onChange={(e) => updateField("whatsapp2", e.target.value)} className="text-start" />
                </div>
                <div>
                  <Label htmlFor="email" className="text-sm font-medium">{tr("البريد الإلكتروني")}{requiredContactFields?.email ? " *" : ""}</Label>
                  <Input id="email" type="email" value={formData.email} onChange={(e) => updateField("email", e.target.value)} className={`text-start ${validationErrors.email ? "border-red-500" : ""}`} />
                  {validationErrors.email && <p className="text-red-500 text-xs mt-1">{validationErrors.email}</p>}
                </div>
                <div>
                  <Label htmlFor="id_number" className="text-sm font-medium">{tr("رقم الهوية")}{requiredContactFields?.idNumber ? " *" : ""}</Label>
                  <Input
                    id="id_number"
                    inputMode="numeric"
                    maxLength={20}
                    value={formData.id_number || ""}
                    onChange={(e) => updateField("id_number", e.target.value.replace(/\D/g, ""))}
                    className={`text-start ${validationErrors.id_number ? "border-red-500" : ""}`}
                  />
                  {validationErrors.id_number && <p className="text-red-500 text-xs mt-1">{validationErrors.id_number}</p>}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="financial-tax" className="space-y-4" dir={appDir()}>
          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="text-lg">{tr("المعلومات المالية والضريبية")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <AutoCompleteAccount
                    label={tr("الحساب الرئيسي (تابع ل)")}
                    leafOnly={false}
                    value={fatherAccountCode}
                    placeholder={tr("اختر الحساب الرئيسي")}
                    showCostCenterButton={false}
                    onValueChange={(nextCode) => {
                      setFatherAccountCode(nextCode)
                      if (!nextCode) {
                        updateField("father_id" as keyof UnifiedCustomerFormData, "" as any)
                        setFatherAccountName("")
                      }
                    }}
                    onAccountSelect={(account) => {
                      setFatherAccountName(account ? `${account.code} - ${account.name}` : "")
                      setFatherAccountCode(account ? account.code : "")
                      updateField("father_id" as keyof UnifiedCustomerFormData, account ? String(account.id) : "" as any)
                    }}
                  />
                </div>
                <div>
                  <Label className="mb-2 block text-sm font-medium">{tr("العملة")}</Label>
                  <NativeSelect
                    inputId="currency_id"
                    value={formData.currency_id ? Number(formData.currency_id) : null}
                    options={currencies.map((currency: any) => ({
                      label: currency.currency_name || currency.name || currency.currency_code || tr("غير محدد"),
                      value: Number(currency.currency_id ?? currency.id ?? 0),
                    }))}
                    optionLabel="label"
                    optionValue="value"
                    placeholder={tr("اختر العملة")}
                    filter={true}
                    className="invoice-currency-dropdown w-full"
                    {...popupDropdownProps}
                    filterInputAutoFocus={true}
                    onChange={(e: any) => updateField("currency_id" as keyof UnifiedCustomerFormData, e.value ? String(e.value) : "" as any)}
                  />
                </div>
                <div>
                  <Label className="mb-2 block text-sm font-medium">{tr("السماح بعمل حركة على الحساب بغير عملته")}</Label>
                  <PrimeDropdown
                    inputId="allow_trans_with_diff_curr"
                    value={allowTransWithDiffCurr}
                    options={[
                      { label: tr("مسموح بدون تنبيه"), value: "0" },
                      { label: tr("مسموح مع تنبيه"), value: "1" },
                      { label: tr("ممنوع"), value: "2" },
                    ]}
                    optionLabel="label"
                    optionValue="value"
                    placeholder={tr("اختر الخيار")}
                    filter={false}
                    className="invoice-currency-dropdown w-full"
                    {...popupDropdownProps}
                    onChange={(e: any) => {
                      const nextValue = String(e.value ?? "0")
                      setAllowTransWithDiffCurr(nextValue)
                      updateField("allow_trans_with_diff_curr" as keyof UnifiedCustomerFormData, nextValue as any)
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="tax_number" className="text-sm font-medium">{tr("الرقم الضريبي")}</Label>
                  <Input id="tax_number" value={formData.tax_number} onChange={(e) => updateField("tax_number", e.target.value)} className="text-start" />
                </div>
                <div>
                  <Label htmlFor="commercial_registration" className="text-sm font-medium">{tr("السجل التجاري")}</Label>
                  <Input id="commercial_registration" value={formData.commercial_registration} onChange={(e) => updateField("commercial_registration", e.target.value)} className="text-start" />
                </div>
                <div>
                  <Label htmlFor="credit_limit" className="text-sm font-medium">{tr("حد الائتمان")}</Label>
                  <Input id="credit_limit" type="number" value={formData.credit_limit} onChange={(e) => updateField("credit_limit", e.target.value)} className="text-start" />
                </div>
                <div>
                  <Label htmlFor="payment_terms" className="text-sm font-medium">{tr("شروط الدفع")}</Label>
                  <PrimeDropdown
                    inputId="payment_terms"
                    value={formData.payment_terms || "نقدي"}
                    options={[
                      { label: tr("نقدي"), value: "نقدي" },
                      { label: tr("آجل 7 أيام"), value: "آجل 7 أيام" },
                      { label: tr("آجل 15 يوم"), value: "آجل 15 يوم" },
                      { label: tr("آجل 30 يوم"), value: "آجل 30 يوم" },
                      { label: tr("آجل 60 يوم"), value: "آجل 60 يوم" },
                      { label: tr("آجل 90 يوم"), value: "آجل 90 يوم" },
                    ]}
                    optionLabel="label"
                    optionValue="value"
                    placeholder={tr("اختر شروط الدفع")}
                    filter={false}
                    className="invoice-currency-dropdown w-full"
                    {...popupDropdownProps}
                    onChange={(e: any) => updateField("payment_terms", e.value || "نقدي")}
                  />
                </div>
                <div>
                  <Label htmlFor="discount_percentage" className="text-sm font-medium">{tr("نسبة الخصم %")}</Label>
                  <Input id="discount_percentage" type="number" step="0.01" min="0" max="100" value={formData.discount_percentage} onChange={(e) => updateField("discount_percentage", e.target.value)} className="text-start" />
                </div>
              </div>
              <div className="pt-1">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={iscalcCurrDiffRates}
                    onCheckedChange={(checked) => {
                      const nextValue = Boolean(checked)
                      setIscalcCurrDiffRates(nextValue)
                      updateField("iscalc_curr_diff_rates" as keyof UnifiedCustomerFormData, nextValue as any)
                    }}
                  />
                  <span className="text-base font-medium">{tr("الحساب يخضع لفرق العملة")}</span>
                </label>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="default-voucher-books" className="space-y-4" dir={appDir()}>
                      <Card>
                        <CardHeader className="pb-4">
                          <div className="flex items-center justify-between gap-4">
                            <CardTitle className="text-lg">{tr("دفاتر السندات الافتراضية")}</CardTitle>
                            <Button
                              type="button"
                              variant="default"
                              size="sm"
                              onClick={handleAddVoucherTypeRow}
                              className="flex items-center gap-2 whitespace-nowrap bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white transition-all duration-200 shadow-md hover:shadow-lg"
                            >
                              <Plus className="w-4 h-4" />
                              {tr("اضافة سطر جديد")}
                            </Button>
                          </div>
                        </CardHeader>
                        <CardContent>
                          <div className="space-y-3">
                            {voucherTypeRows.length > 0 ? (
                              voucherTypeRows.map((row, index) => (
                                <div key={row.ser ?? index} className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                                  <div>
                                    <Label className="mb-2 block text-sm font-medium">{tr("نوع السند")}</Label>
                                    <PrimeDropdown
                                      value={row.type_id ? Number(row.type_id) : null}
                                      options={voucherTypes.map((item: any) => ({ label: item.name || "", value: Number(item.id) }))}
                                      optionLabel="label"
                                      optionValue="value"
                                      placeholder={tr("اختر نوع السند")}
                                      filter={true}
                                      className="invoice-currency-dropdown w-full"
                                      {...popupDropdownProps}
                                      filterInputAutoFocus={true}
                                      onChange={(e: any) => {
                                        const selected = voucherTypes.find((item: any) => Number(item.id) === Number(e.value))
                                        handleUpdateVoucherTypeRow(index, {
                                          type_id: Number(e.value) || 0,
                                          type_name: selected?.name || "",
                                        })
                                      }}
                                    />
                                  </div>
                                  <div>
                                    <Label className="mb-2 block text-sm font-medium">{tr("دفتر السند")}</Label>
                                    <PrimeDropdown
                                      value={row.book_id ? Number(row.book_id) : null}
                                      options={voucherBooks.map((item: any) => ({ label: item.name || "", value: Number(item.id) }))}
                                      optionLabel="label"
                                      optionValue="value"
                                      placeholder={tr("اختر دفتر السند")}
                                      filter={true}
                                      className="invoice-currency-dropdown w-full"
                                      {...popupDropdownProps}
                                      filterInputAutoFocus={true}
                                      onChange={(e: any) => {
                                        const selected = voucherBooks.find((item: any) => Number(item.id) === Number(e.value))
                                        handleUpdateVoucherTypeRow(index, {
                                          book_id: Number(e.value) || 0,
                                          book_name: selected?.name || "",
                                        })
                                      }}
                                    />
                                  </div>
                                  <div className="flex items-end">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      onClick={() => handleDeleteVoucherTypeRow(index)}
                                      className="w-full md:w-auto"
                                    >
                                      {tr("حذف")}
                                    </Button>
                                  </div>
                                </div>
                              ))
                            ) : (
                              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
                                {tr("لا توجد دفاتر سندات افتراضية. أضف سطراً جديداً للبدء.")}
                              </div>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    </TabsContent>


        <TabsContent value="cost-centers" className="space-y-4" dir={appDir()}>
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 bg-gradient-to-r from-blue-50 to-slate-50 p-4 rounded-md border border-slate-200">
              <div className="flex-1">
                <h4 className="font-semibold text-base">{tr("مراكز التكلفة")}</h4>
              </div>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => { setNewCostCenterTypeName(""); setNewCostCenterTypeError(""); setShowCostCenterTypeForm(true) }}
                className="flex items-center gap-2 whitespace-nowrap bg-gradient-to-r from-green-600 to-green-700 hover:from-green-700 hover:to-green-800 text-white transition-all duration-200 shadow-md hover:shadow-lg"
              >
                <Plus className="w-4 h-4" />
                {tr("اضافة نوع مركز تكلفة جديد")}
              </Button>
            </div>

            {costCenterTypeError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{costCenterTypeError}</AlertDescription>
              </Alert>
            )}
            {costCenterTypeMessage && (
              <Alert className="bg-green-50 border-green-200">
                <AlertDescription className="text-green-800">{costCenterTypeMessage}</AlertDescription>
              </Alert>
            )}

            <div className="rounded-md border border-slate-300 overflow-hidden" dir={appDir()}>
              {costCenterTypes.length > 0 ? (
                <div className="h-[500px] min-h-[300px] overflow-y-auto [&::-webkit-scrollbar]:w-0 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-transparent scrollbar-hide">
                  <DataGridView
                    scheme={costCenterTypeScheme}
                    dataSource={costCenterTypes}
                    innerRef={costCenterTypeGridRef}
                  />
                </div>
              ) : (
                <div className="h-[500px] flex items-center justify-center bg-slate-50">
                  <p className="text-slate-500 text-sm">{tr("لا توجد بيانات - قم بإضافة نوع مركز تكلفة جديد")}</p>
                </div>
              )}
            </div>
          </div>
        </TabsContent>



        <TabsContent value="stop-transactions" className="space-y-4" dir={appDir()}>
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-gradient-to-r from-red-50 to-white px-4 py-3">
              <Checkbox
                checked={visibleStopTransactionRows.length > 0 && visibleStopTransactionRows.every((row) => row.is_stopped)}
                className="size-3 rounded-[3px] border-slate-300 bg-white shadow-sm transition-all duration-150 hover:scale-105 hover:border-blue-500 data-[state=checked]:border-blue-600 data-[state=checked]:bg-blue-600 data-[state=checked]:shadow-blue-200 [&_svg]:size-2.5"
                onCheckedChange={(checked) => {
                  const nextValue = Boolean(checked)
                  setStopTransactionRows((prev) =>
                    prev.map((row) => ({
                      ...row,
                      is_stopped: nextValue,
                      stop_date: nextValue ? row.stop_date || new Date().toISOString().slice(0, 10) : "",
                    })),
                  )
                }}
              />
              <Label className="cursor-pointer text-sm font-medium">{tr("إيقاف كافة الحركات على الحساب")}</Label>
            </div>

            <div className="rounded-md border border-slate-300 overflow-hidden bg-white" dir={appDir()}>
              {visibleStopTransactionRows.length > 0 ? (
                <div className="max-h-[360px] overflow-y-auto">
                  <table className="w-full border-collapse text-sm">
                    <thead className="sticky top-0 z-10 bg-slate-100">
                      <tr>
                        <th className="w-28 border-b border-slate-200 px-3 py-2 text-center">{tr("إيقاف")}</th>
                        <th className="border-b border-slate-200 px-3 py-2 text-start">{tr("نوع الحركة")}</th>
                        <th className="w-40 border-b border-slate-200 px-3 py-2 text-center">{tr("تاريخ الإيقاف")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleStopTransactionRows.map((row) => (
                        <tr key={row.voucher_types_id} className="border-b border-slate-100 hover:bg-slate-50">
                          <td className="px-3 py-2 text-center">
                            <Checkbox
                              checked={Boolean(row.is_stopped)}
                              onCheckedChange={(checked) => {
                                const nextValue = Boolean(checked)
                                setStopTransactionRows((prev) => prev.map((item) => item.voucher_types_id === row.voucher_types_id
                                  ? { ...item, is_stopped: nextValue, stop_date: nextValue ? item.stop_date || new Date().toISOString().slice(0, 10) : "" }
                                  : item))
                              }}
                            />
                          </td>
                          <td className="px-3 py-2 text-start">{row.voucher_type_name}</td>
                          <td className="px-3 py-2 text-center"><Input type="date" value={row.stop_date || ""} disabled={!row.is_stopped} onChange={(event) => setStopTransactionRows((prev) => prev.map((item) => item.voucher_types_id === row.voucher_types_id ? { ...item, stop_date: event.target.value } : item))} className="h-8" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="h-[360px] flex items-center justify-center bg-slate-50">
                  <p className="text-slate-500 text-sm">{tr("لا توجد أنواع حركات")}</p>
                </div>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="attachments" className="space-y-4" dir={appDir()}>
          <AttachmentManager modelName="customer" recordId={formData.id > 0 ? formData.id : null} />
        </TabsContent>
      </Tabs>
      </div>

      <SearchCostCenterDialog
        open={searchCostCenterOpen}
        onOpenChange={setSearchCostCenterOpen}
        type={selectedCostCenterType ? { id: selectedCostCenterType.id, name: selectedCostCenterType.name } : undefined}
        costCenters={costCenters}
        onSelect={handleSelectCostCenter}
      />

      <SearchAccountClassificationDialog
        open={searchAccountClassificationOpen}
        onOpenChange={setSearchAccountClassificationOpen}
        type={selectedClassificationType || undefined}
        classifications={allClassifications}
        onSelect={handleSelectAccountClassification}
      />

      <ConfirmDialogYesNo
        visible={showDeleteConfirm}
        message={tr("هل تريد حذف مركز التكلفة؟")}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          setShowDeleteConfirm(false)
          setDeleteConfirmIndex(-1)
        }}
        isCompact={true}
      />

      <ConfirmDialogYesNo
        visible={showDeleteClassificationConfirm}
        message={tr("هل تريد حذف التصنيف؟")}
        onConfirm={handleConfirmDeleteClassification}
        onCancel={() => {
          setShowDeleteClassificationConfirm(false)
          setDeleteClassificationConfirmIndex(-1)
        }}
        isCompact={true}
      />

      <Dialog open={showCostCenterTypeForm} onOpenChange={(value) => { if (!savingCostCenterType) setShowCostCenterTypeForm(value) }}>
        <DialogContent className="max-w-md" dir={appDir()}>
          <DialogHeader>
            <DialogTitle>{tr("إضافة نوع مركز تكلفة جديد")}</DialogTitle>
            <DialogDescription>{tr("أدخل اسم نوع مركز التكلفة الجديد")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {newCostCenterTypeError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{newCostCenterTypeError}</AlertDescription>
              </Alert>
            )}
            <div>
              <Label htmlFor="costCenterTypeName" className="mb-2 block text-sm font-medium">{tr("اسم النوع *")}</Label>
              <Input
                id="costCenterTypeName"
                value={newCostCenterTypeName}
                onChange={(e) => setNewCostCenterTypeName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void handleSaveCostCenterType() } }}
                placeholder={tr("أدخل اسم النوع")}
                className="text-start"
                autoFocus
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={savingCostCenterType} onClick={() => setShowCostCenterTypeForm(false)}>{tr("إلغاء")}</Button>
            <Button disabled={savingCostCenterType} onClick={() => void handleSaveCostCenterType()}>{tr("حفظ")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showClassificationTypeForm} onOpenChange={setShowClassificationTypeForm}>
        <DialogContent className="max-w-md" dir={appDir()}>
          <DialogHeader>
            <DialogTitle>{tr("إضافة نوع تصنيف جديد")}</DialogTitle>
            <DialogDescription>{tr("أدخل اسم نوع التصنيف الجديد")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {classificationTypeError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{classificationTypeError}</AlertDescription>
              </Alert>
            )}
            <div>
              <Label htmlFor="classificationTypeName" className="mb-2 block text-sm font-medium">
                {tr("اسم النوع *")}
              </Label>
              <Input
                id="classificationTypeName"
                value={newClassificationTypeName}
                onChange={(e) => setNewClassificationTypeName(e.target.value)}
                placeholder={tr("أدخل اسم النوع")}
                className="text-start"
                autoFocus
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowClassificationTypeForm(false)
                setNewClassificationTypeName("")
                setClassificationTypeError("")
              }}
            >
              {tr("إلغاء")}
            </Button>
            <Button onClick={handleSaveClassificationType}>{tr("حفظ")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showClassificationForm} onOpenChange={setShowClassificationForm}>
        <DialogContent className="max-w-md" dir={appDir()}>
          <DialogHeader>
            <DialogTitle>{tr("إضافة تصنيف جديد")}</DialogTitle>
            <DialogDescription>{tr("حدد نوع التصنيف واسم التصنيف")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {classificationError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{classificationError}</AlertDescription>
              </Alert>
            )}
            <div>
              <Label htmlFor="classificationTypeSelect" className="mb-2 block text-sm font-medium">
                {tr("نوع التصنيف *")}
              </Label>
              <PrimeDropdown
                inputId="classificationTypeSelect"
                value={newClassificationTypeId}
                options={classificationTypes.map((type: any) => ({ label: type.name, value: String(type.id) }))}
                optionLabel="label"
                optionValue="value"
                placeholder={tr("اختر نوع التصنيف")}
                filter={true}
                className="invoice-currency-dropdown w-full"
                {...popupDropdownProps}
                filterInputAutoFocus={true}
                onChange={(e: any) => setNewClassificationTypeId(e.value)}
              />
            </div>
            <div>
              <Label htmlFor="classificationNameInput" className="mb-2 block text-sm font-medium">
                {tr("اسم التصنيف *")}
              </Label>
              <Input
                id="classificationNameInput"
                value={newClassificationName}
                onChange={(e) => setNewClassificationName(e.target.value)}
                placeholder={tr("أدخل اسم التصنيف")}
                className="text-start"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowClassificationForm(false)
                setNewClassificationTypeId(null)
                setNewClassificationName("")
                setClassificationError("")
              }}
            >
              {tr("إلغاء")}
            </Button>
            <Button onClick={handleSaveClassification}>{tr("حفظ")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  )
}
