"use client"

import { addMonthsIso, localIsoDate } from "@/lib/local-date"
import { tr, appDir } from "@/lib/i18n"
import NativeSelect from "@/components/common/native-select"
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react"
import { armVoucherWhatsApp } from "@/lib/voucher-print/whatsapp-share"
import { useCustomerDefaultSalesman } from "@/lib/use-customer-default-salesman"
import { useMyVan, useVanCar } from "@/lib/use-van-car"
import { BillsPaymentDialog } from "@/components/sales/bills-payment-dialog"
import { Plus, Trash2, ListPlus, Wallet, MessageSquare, Landmark, CreditCard, BookOpen, X, ScanLine, Loader2, Info, Paperclip } from "lucide-react"
import { VoucherTabTrigger, voucherTabListClass } from "@/components/common/voucher-tabs"
import { cancelChequeReader, readReceivedCheques, sameCode, type ChequeReaderPhase } from "@/lib/cheque-reader"
import { PinpadPayButton } from "@/components/pinpad/pinpad-pay-button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useWorkspace } from "@/contexts/workspace-context"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import Messages from "@/components/common/Messages"
import ProgressSpinner from "@/components/ProgressSpinner/ProgressSpinner"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import AccountBalanceField, { type BalanceResult } from "@/components/common/account-balance-field"
import { VoucherAccountStanding, VoucherPaperHead, paperMoney as money } from "@/components/common/voucher-paper"
import AccountSearchDialog, { type AccountItem, isParentAccount, PARENT_ACCOUNT_MESSAGE } from "@/components/customer/account-search-dialog"
import AccountCostCenters, { type JournalCostCenterSelection } from "@/components/customer/account-cost-centers"
import BanksSearch, { type BankSearchRecord } from "@/components/admin/banks-search"
import BranchesSearch, { type BranchSearchRecord } from "@/components/admin/branches-search"
import BankAccountsSearch from "@/components/admin/bank-accounts-search"
import type { BankAccountRecord } from "@/components/admin/unified-bank-accounts"
import ChequeBookLeafSearch, { type ChequeBookLeafRecord } from "@/components/admin/cheque-book-leaf-search"
import DatePickerDialog from "@/components/common/date-picker-dialog"
import DateTimeControl from "@/components/common/date-time-control"
import PostVoucherDialog, { type PostVoucherAction } from "@/components/common/post-voucher-dialog"
import DataGridView from "@/components/common/DataGridView"
import AttachmentManager from "@/components/common/AttachmentManager"
import { CellRange, KeyAction } from "@grapecity/wijmo.grid"
import * as wjcCore from "@grapecity/wijmo"
import Util from "@/components/common/Util"
import { useToast } from "@/hooks/use-toast"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import PrimeDropdown from "@/components/common/FocusDropdown"
import { useAuth } from "@/components/auth/auth-context"
import TransactionBranchField from "@/components/common/transaction-branch-field"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { keepDialogOpenOnEscape } from "@/lib/dialog-escape"
import { VoucherSearchButton, VoucherSearchDialog } from "@/components/common/voucher-search-dialog"
import { useTransactionSuccessMessages } from "@/lib/transaction-success"
import { SmsSendDialog } from "@/components/sms/sms-send-dialog"

export interface VoucherJournalRow {
  account_id: number | null
  account_code: string
  account_name: string
  amount: number | null
  note: string
  cost_centers: JournalCostCenterSelection[]
}

export interface VoucherChequeRow {
  bank_account: string
  bank_account_id: number | null
  // حساب الجاري (bank_accounts.jary_account_id) للحساب البنكي المختار — يُستخدم بدل حساب صندوق
  // الشيكات اليدوي (المعطَّل في سند الصرف) كحساب مقابل فعلي لسطر قيد "شيكات".
  jary_account_id: number | null
  cheq_num: string
  cheque_book_cheque_id: number | null
  bank_no: string
  bank_id: number | null
  bank_name: string
  branch_no: string
  branch_id: number | null
  branch_name: string
  due_date: string
  amount: number | null
  cheq_owner_name: string
  /** صور قارئ الشيكات (base64) لشيك مقروء لم يُحفظ بعد — تُحفظ في cheque_images_tbl */
  front_image?: string
  back_image?: string
  /** للشيك المحفوظ: توجد صورة له في cheque_images_tbl */
  has_image?: boolean
}

export interface VoucherCardRow {
  card_type_id: number | null
  card_type_name: string
  card_no: string
  expire_date: string
  account_id: number | null
  account_code: string
  account_name: string
  amount: number | null
  bank_amount: number | null
  currency_id: number | null
  // تحصيل عبر جهاز الدفع (PinPad) — lib/pinpad.ts
  card_entry?: "pinpad" | "manual" | null
  pinpad_machine_id?: number | null
  card_auth_code?: string | null
  card_trans_id?: string | null
  card_terminal_id?: string | null
  card_merchant?: string | null
}

export interface VoucherNoteRow {
  note: string
}

export interface VoucherRecord {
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
  to_account_id: number | null
  // خصم سند القبض ⇐ إشعار دائن على العميل عند الحفظ (lib/receipt-discount.ts)
  receipt_discount?: number | null
  discount_note_code?: string | null
  cash_amount: number | null
  cash_account_id: number | null
  cash_account_cost_centers?: JournalCostCenterSelection[]
  check_amount: number | null
  check_account_id: number | null
  check_account_cost_centers?: JournalCostCenterSelection[]
  credit_card_amount: number | null
  credit_card_account_id: number | null
  credit_card_account_cost_centers?: JournalCostCenterSelection[]
  amount: number
  payment_classification_id: number | null
  salesman_id: number | null
  manual_voucher: string
  manual_date: string
  note: string
  status: number
  is_printed?: number
  journal: VoucherJournalRow[]
  cheques: VoucherChequeRow[]
  cards: VoucherCardRow[]
  notes: VoucherNoteRow[]
}

interface CurrencyOption {
  currency_id?: number
  id?: number
  currency_name?: string
  currency_code?: string
}

interface LookupOption {
  id: number
  name: string
}

interface CardTypeOption {
  id: number
  name: string
  currency_id: number | null
  financial_account_id: number | null
  link_bank_machine?: boolean
  pinpad_machine_id?: number | null
}

interface BankOption {
  id: number
  bank_code?: string
  bank_name: string
}

interface BranchOption {
  id: number
  branch_code?: string
  branch_name: string
  bank_id: number | null
}

interface UnifiedReceiptVoucherProps {
  title: string
  dialogOpen: boolean
  currentIndex: number
  totalRecords: number
  currencies?: CurrencyOption[]
  voucherBooks?: LookupOption[]
  banks?: BankOption[]
  branches?: BranchOption[]
  bankAccounts?: BankAccountRecord[]
  disallowManualChequeEntryInPayment?: boolean
  salesmen?: LookupOption[]
  paymentClassifications?: LookupOption[]
  cardTypes?: CardTypeOption[]
  form: VoucherRecord
  isSaving: boolean
  showDeleteConfirm?: boolean
  onOpenChange: (open: boolean) => void
  onNew?: () => void
  onSave: (action?: PostVoucherAction) => void
  onValidateSave?: (data?: VoucherRecord) => string | null
  onDelete?: () => void
  onClone?: () => void
  onPrint?: () => void
  onNavigateRecord?: (record: VoucherRecord) => void
  onFormChange: (field: string, value: string | number | null | JournalCostCenterSelection[]) => void
  onFormPatch?: (patch: Partial<VoucherRecord>) => void
  onBookChange?: (bookId: number | null) => void
  onCodeResolved?: (id: number) => void
  onCodeNotFound?: (code: string) => void
  onJournalChange: (journal: VoucherJournalRow[]) => void
  onChequesChange: (cheques: VoucherChequeRow[]) => void
  onCardsChange: (cards: VoucherCardRow[]) => void
  onNotesChange: (notes: VoucherNoteRow[]) => void
  onConfirmDelete?: () => void
  onCancelDelete?: () => void
  canSave?: boolean
  isFirstRecord?: boolean
  isLastRecord?: boolean
  isNewMode?: boolean
  // يتغيّر مع كل سند جديد (receipts.tsx) — جديد على جديد يُعامل كسجل جديد
  newRecordKey?: number
  errorMessages?: string[]
}

// شكل التبويبات الحديث المشترك مع سند البضاعة وفاتورة المبيعات — components/common/voucher-tabs.tsx

const normalizeVoucherCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 10)
const numberValue = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value))

// FlexGrid.select(rng, show) expects a CellRange (or a row-only number) — NOT (row, columnName).
// Resolve the column's numeric index first, matching the pattern used in unified-sales-order.tsx.
// مرجع innerRef المُمرَّر لـ DataGridView (ref={this.props.innerRef} على <FlexGrid> نفسها) يخزّن
// أحياناً كائن غلاف React (@grapecity/wijmo.react.grid) بدل عنصر التحكم wjGrid.FlexGrid الفعلي —
// خصوصاً قبل أول onKeyDown/cellEditEnded يحدث على الشبكة منذ آخر mount/remount لها (مثلاً بعد
// فتح نافذة بحث بنقرة زر وليس بلوحة المفاتيح). غلاف React هذا يملك خاصية .control (عنصر التحكم
// الحقيقي بكل توابعه: select/focus...) لكنه لا يُعيد توجيهها بنفسه، فاستدعاء .focus() مباشرة
// عليه يفشل بـ "grid.focus is not a function". حلّها هنا مركزياً بدل تكرار الفحص بكل موقع استخدام.
const resolveFlexControl = (grid: any): any => {
  if (!grid) return null
  // "control" في المفتاح (لا truthiness فقط) يُميّز غلاف React (wjcGrid.FlexGrid) عن عنصر التحكم
  // الأصلي — truthiness عمود grid.columns وحدها غير كافية: الغلاف نفسه قد يُظهر columns بشكل
  // عابر قبل اكتمال تركيب Control الأصلي بداخله (grid.control لا يزال null)، فيُعاد الغلاف ذاته
  // بدل null، وأي قراءة لاحقة لـ.selection عليه تتحطّم (getter الغلاف يمرّرها لـcontrol الفارغ) —
  // نفس عطل "Cannot read properties of null (reading 'selection')" الذي وُوجِه في
  // unified-stock-voucher.tsx.
  if ("control" in grid) {
    const control = grid.control
    return control && control.columns ? control : null
  }
  return grid.columns ? grid : null
}

// getter .selection في Wijmo قد يرمي داخلياً "Cannot read properties of null (reading
// 'selection')" حتى بعد فحوصات resolveFlexControl أعلاه — حالة حدّية سباقية عابرة (تفكيك جزئي
// للشبكة الداخلية أثناء إعادة تركيب التبويب) لم تُغطِّها الفحوصات الثابتة هناك. تُقرأ هنا دفاعياً
// بدل تكرار try/catch بكل موقع استخدام.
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
  if (!grid || !grid.columns) return
  const colIndex = grid.columns.findIndex((c: any) => c.binding === colName)
  if (colIndex >= 0) {
    grid.select(new CellRange(row, colIndex))
    try {
      grid.scrollIntoView(row, colIndex)
    } catch {
      // Selection still works if the grid implementation does not expose scrollIntoView.
    }
  }
}

const commitActiveGridEdits = (...grids: any[]) => {
  for (const grid of grids) {
    const control = resolveFlexControl(grid)
    if (!control || typeof control.finishEditing !== "function") continue
    try {
      control.finishEditing()
    } catch (error) {
      console.warn("[UnifiedReceiptVoucher] finishEditing guard failed", error)
    }
  }
}

// بعد التبديل إلى تبويب "الحسابات" قد يُعاد إنشاء الشبكة (Radix يُلغي تركيب التبويبات غير
// النشطة)، فيتأخر جاهزية الـ ref قليلاً — نعيد المحاولة بدل الاعتماد على مهلة ثابتة قد تسبق
// اكتمال إعادة التركيب فتترك grid كائناً قديماً بلا columns. minRows: عند استهداف سطر جديد أُضيف
// للتو (مثلاً بعد addChequeRow/addJournalRow)، تحديد الصف قبل أن يستقبل الـ grid فعلياً الصف
// الجديد ضمن itemsSource المُعاد ربطه يفشل بصمت (index خارج الحدود) — فننتظر حتى يتوفر العدد
// الفعلي من الصفوف بدل الاكتفاء بفحص وجود columns فقط (وهو يصبح جاهزاً فوراً بغض النظر عن الصفوف).
const waitForGridReady = (getGrid: () => any, onReady: (grid: any) => void, attempts = 10, minRows = 0) => {
  const grid = resolveFlexControl(getGrid())
  if (grid && grid.columns && (!minRows || (grid.rows && grid.rows.length >= minRows))) {
    onReady(grid)
    return
  }
  if (attempts <= 0) return
  setTimeout(() => waitForGridReady(getGrid, onReady, attempts - 1, minRows), 50)
}

// أرقام فقط (وفاصلة عشرية)، بنفس أسلوب التحقق من الأعمدة الرقمية في QabdVoucher.js.
const blockNonNumericKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
  const controlKeys = ["Backspace", "Delete", "Tab", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]
  if (e.ctrlKey || e.metaKey || e.altKey || controlKeys.includes(e.key)) return
  if (e.key.length === 1 && !/[0-9.]/.test(e.key)) {
    e.preventDefault()
  }
}
// تحديد كامل القيمة عند التركيز (بالماوس أو Tab/Enter): select() المباشر يلغيه mouseup الذي يلي النقرة،
// لذا يُحدَّد بعد استقرار التركيز ويُمنع mouseup الأول من إلغاء التحديد.
const selectAllProps = {
  onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
    const input = e.currentTarget
    input.dataset.justFocused = "1"
    requestAnimationFrame(() => { if (document.activeElement === input) input.select() })
  },
  onMouseUp: (e: React.MouseEvent<HTMLInputElement>) => {
    if (e.currentTarget.dataset.justFocused) { e.preventDefault(); delete e.currentTarget.dataset.justFocused }
  },
  onMouseDown: (e: React.MouseEvent<HTMLInputElement>) => {
    // نقرة ثانية على حقل مركَّز أصلاً تتصرف طبيعياً (وضع المؤشر)
    if (document.activeElement === e.currentTarget) delete e.currentTarget.dataset.justFocused
  },
}
const emptyJournalRow: VoucherJournalRow = { account_id: null, account_code: "", account_name: "", amount: null, note: "", cost_centers: [] }
// نوع الصورة من بداية base64 (القارئ يحفظ JPG عادةً)
const chequeImageSrc = (base64: string) => {
  if (base64.startsWith("data:")) return base64
  const mime = base64.startsWith("iVBOR") ? "image/png" : base64.startsWith("Qk") ? "image/bmp" : base64.startsWith("R0lG") ? "image/gif" : "image/jpeg"
  return `data:${mime};base64,${base64}`
}

const emptyChequeRow: VoucherChequeRow = {
  bank_account: "",
  bank_account_id: null,
  jary_account_id: null,
  cheq_num: "",
  cheque_book_cheque_id: null,
  bank_no: "",
  bank_id: null,
  bank_name: "",
  branch_no: "",
  branch_id: null,
  branch_name: "",
  due_date: "",
  amount: null,
  cheq_owner_name: "",
}
const emptyCardRow: VoucherCardRow = {
  card_type_id: null,
  card_type_name: "",
  card_no: "",
  expire_date: "",
  account_id: null,
  account_code: "",
  account_name: "",
  amount: null,
  bank_amount: null,
  currency_id: null,
}

const CHEQUE_FIELD_ORDER = ["bank_account", "cheq_num", "bank_no", "branch_no", "due_date", "amount", "cheq_owner_name"]

// مطابق لـ validateCheck في QabdVoucher.js: لا يسمح بإضافة سطر جديد إلا إذا كان السطر الحالي مكتملاً.
const validateChequeRow = (row: VoucherChequeRow | undefined): string | null => {
  if (!row) return tr("بيانات الشيك غير مكتملة")
  if (!row.bank_account?.trim() && !row.bank_no?.trim()) return tr("يجب إدخال رقم الحساب أو البنك")
  if (!row.cheq_num?.trim()) return tr("يجب إدخال رقم الشيك")
  if (!row.amount || Number(row.amount) <= 0) return tr("يجب إدخال مبلغ الشيك")
  return null
}

// سطر لم يُدخل فيه شيء — تاريخ الاستحقاق لا يُحسب لأنه يُعبّأ بتاريخ اليوم آلياً
const isBlankChequeRow = (row: VoucherChequeRow) =>
  !row.bank_account?.trim() && !row.cheq_num?.trim() && !row.bank_no?.trim() && !row.bank_id
  && !row.branch_no?.trim() && !row.branch_id && !Number(row.amount) && !row.cheq_owner_name?.trim()

const mapAccount = (item: any): AccountItem => ({
  id: Number(item.id),
  has_children: item.has_children == null ? undefined : Boolean(item.has_children),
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
})

export default function UnifiedReceiptVoucher({
  title,
  dialogOpen,
  currentIndex,
  totalRecords,
  currencies = [],
  voucherBooks = [],
  banks = [],
  branches = [],
  bankAccounts = [],
  disallowManualChequeEntryInPayment = false,
  salesmen = [],
  paymentClassifications = [],
  cardTypes = [],
  form,
  isSaving,
  showDeleteConfirm = false,
  onOpenChange,
  onNew,
  onSave,
  onValidateSave,
  onDelete,
  onClone,
  onPrint,
  onNavigateRecord,
  onFormChange,
  onFormPatch,
  onBookChange,
  onCodeResolved,
  onCodeNotFound,
  onJournalChange,
  onChequesChange,
  onCardsChange,
  onNotesChange,
  onConfirmDelete = () => undefined,
  onCancelDelete = () => undefined,
  canSave,
  isFirstRecord,
  isLastRecord,
  isNewMode,
  newRecordKey,
  errorMessages = [],
}: UnifiedReceiptVoucherProps) {
  const workspaceTabActive = useWorkspaceTabActive()
  const { fullscreenEnabled } = useWorkspace()
  const { user } = useAuth()
  const dateInputRef = useRef<HTMLInputElement | null>(null)
  const messagesRef = useRef<any>(null)
  // "تمت العملية بنجاح" بعد حفظ السند (lib/transaction-success.ts)
  useTransactionSuccessMessages(messagesRef)
  // رسالة SMS للعميل (lib/sms.ts)
  const [smsOpen, setSmsOpen] = useState(false)
  const { toast } = useToast()
  const [activeTab, setActiveTab] = useState("cheques")
  const [renderChequeGrid, setRenderChequeGrid] = useState(false)
  const [navLoading, setNavLoading] = useState(false)
  const [accountsList, setAccountsList] = useState<AccountItem[]>([])
  const [journalSearchOpen, setJournalSearchOpen] = useState(false)
  const [journalSearchRow, setJournalSearchRow] = useState<number | null>(null)
  const [costCenterOpen, setCostCenterOpen] = useState(false)
  const [costCenterAccount, setCostCenterAccount] = useState<AccountItem | null>(null)
  const [bankSearchOpen, setBankSearchOpen] = useState(false)
  const [branchSearchOpen, setBranchSearchOpen] = useState(false)
  const [bankAccountSearchOpen, setBankAccountSearchOpen] = useState(false)
  const [chequeLeafSearchOpen, setChequeLeafSearchOpen] = useState(false)
  // قارئ الشيكات (سند القبض) + عرض صورة الشيك
  const [chequeReading, setChequeReading] = useState(false)
  const [chequeReaderPhase, setChequeReaderPhase] = useState<ChequeReaderPhase>("connecting")
  const [chequeImage, setChequeImage] = useState<null | { title: string; front: string; back: string; loading?: boolean }>(null)
  const [chequeSearchRow, setChequeSearchRow] = useState<number | null>(null)
  const [dueDatePickerOpen, setDueDatePickerOpen] = useState(false)
  const [dueDateRow, setDueDateRow] = useState<number | null>(null)
  const chequeGridRef = useRef<any>(null)
  const journalGridRef = useRef<any>(null)

  const detachGridItemsSource = (gridRef: MutableRefObject<any>) => {
    const grid = resolveFlexControl(gridRef.current)
    if (!grid) return
    try {
      grid.finishEditing?.()
    } catch {}
    try {
      grid.itemsSource = null
    } catch {}
    gridRef.current = null
  }

  const handleTabChange = (nextTab: string) => {
    // Radix unmounts inactive TabsContent during the same state update. Detach first so the
    // CollectionView cannot notify a disposed FlexGrid on the next form update.
    if (activeTab === "cheques" && nextTab !== "cheques") detachGridItemsSource(chequeGridRef)
    if (activeTab === "journal" && nextTab !== "journal") detachGridItemsSource(journalGridRef)
    setActiveTab(nextTab)
  }

  useEffect(() => {
    return () => {
      detachGridItemsSource(chequeGridRef)
      detachGridItemsSource(journalGridRef)
    }
    // Grid refs are stable for this component lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Wijmo measures and focuses the grid while it mounts. Mounting it in the
  // same event that changes a Radix tab can leave the tab/dialog focus layer
  // in an intermediate state (the visible symptom is a dim, blocked dialog).
  // Let the tab become visible and complete layout before creating the grid.
  useEffect(() => {
    if (activeTab !== "cheques") {
      setRenderChequeGrid(false)
      return
    }

    let secondFrame = 0
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => setRenderChequeGrid(true))
    })
    return () => {
      cancelAnimationFrame(firstFrame)
      if (secondFrame) cancelAnimationFrame(secondFrame)
    }
  }, [activeTab])
  const [postDialogOpen, setPostDialogOpen] = useState(false)
  const doHotKeys = useRef(true)
  const isReceipt = form.vch_type === 4 // per voucher_types_tbl: 4 = سند قبض, 5 = سند صرف
  // خصم سند القبض متاح فقط لمن يملك صلاحية إضافة إشعار دائن على فرع السند
  const [discountBranches, setDiscountBranches] = useState<number[] | null>(null)
  useEffect(() => {
    if (!isReceipt || discountBranches) return
    fetch("/api/transaction-permissions/branches?family=credit_note&action=create", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : { branches: [] })
      .then((data) => setDiscountBranches((data.branches || []).map((branch: any) => Number(branch.id))))
      .catch(() => setDiscountBranches([]))
  }, [isReceipt, discountBranches])
  const canDiscount = Boolean(discountBranches && (form.branch_id ? discountBranches.includes(Number(form.branch_id)) : discountBranches.length > 0))
  // «جلب الرصيد المتبقي»: رصيد العميل بعد هذا السند — موجب ⇐ يُوضع في الخصم (حتى مبلغ السند)، وإلا 0.
  // السند المحفوظ (معتمداً أو لا) داخل الرصيد مع إشعار خصمه، فيُستثنى الاثنان في الخادم ثم يُطرح المبلغ الحالي في الشاشة.
  const [loadingRemaining, setLoadingRemaining] = useState(false)
  const fillRemainingBalance = async () => {
    const partyId = Number(form.to_account_id || form.account_id) || 0
    if (!partyId) { toast({ variant: "destructive", title: tr("اختر العميل أولاً") }); return }
    setLoadingRemaining(true)
    try {
      const response = await fetch(`/api/accounts/${partyId}/balance${form.id > 0 ? `?exclude_receipt=${form.id}` : ""}`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok || data?.allowed === false) throw new Error(data?.error || tr("لا تملك صلاحية «السماح بمشاهدة رصيد الحساب في الحركات»"))
      const amount = Number(form.amount || 0)
      const remaining = Number(data.balance || 0) - amount
      const rounded = Math.round(remaining * 1000) / 1000
      if (rounded <= 0) { onFormChange("receipt_discount" as any, 0); return }
      if (rounded > amount) toast({ title: tr("المتبقي ({0}) أكبر من مبلغ السند — الخصم يُحدَّد بمبلغ السند", rounded) })
      onFormChange("receipt_discount" as any, Math.min(rounded, amount))
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : tr("تعذر جلب الرصيد") })
    } finally { setLoadingRemaining(false) }
  }
  // تسديد الفواتير: توزيع سند القبض المحفوظ على فواتير العميل المفتوحة.
  const [billsPaymentOpen, setBillsPaymentOpen] = useState(false)
  const isPayment = form.vch_type === 5
  // إعداد "عدم السماح بادخال شيكات يدويا في سند الصرف" (vouchers-general-settings.tsx) — عند
  // تفعيله يُصبح رقم الشيك للقراءة فقط ولا يُختار إلا من دفتر شيكات الحساب البنكي المحدد.
  const forceChequeBookLeaf = isPayment && disallowManualChequeEntryInPayment
  const customerLabel = isReceipt ? tr("المقبوض منه") : tr("المدفوع له")
  const customerNameLabel = isReceipt ? tr("اسم المقبوض منه") : tr("اسم المدفوع له")
  // آخر اسم عبّأه اختيار الحساب تلقائياً (لا يُستبدل اسم كتبه المستخدم)
  const autoNameRef = useRef("")
  // سند محفوظ: اسمه الحالي يُعامل كاسم معبّأ من حسابه (يتحدّث إن تغيّر الحساب)
  useEffect(() => { autoNameRef.current = form.account_id ? String(form.customer_name || "").trim() : "" }, [form.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // سند مُرحَّل (status=2): مقفل بالكامل، لا يُعدَّل إلا عبر إلغائه منطقياً (زر حذف).
  const isPosted = form.status === 2
  // مقفل بالكامل (نموذج + شبكة الحسابات للقراءة فقط) لكلا الحالتين: مُرحَّل (2) أو ملغي منطقياً
  // (3) — لا فرق بينهما من ناحية إمكانية التعديل، الفرق فقط في نص رسالة تأكيد الحذف أدناه.
  const isLocked = form.status === 2 || form.status === 3
  // ───── البيع المتجول (2026-11-18): سند قبض/صرف جديد لمستخدم مرتبط بمندوب ⇐ مندوبه؛ سند قبض/صرف لمندوب سيارة ⇐ حساب
  // الصندوق مقفل على صندوق السيارة (الخادم يفرضه أيضاً — lib/van-car.ts)
  const myVan = useMyVan(dialogOpen && (isReceipt || isPayment))
  const vanCar = useVanCar(form.salesman_id, [], dialogOpen && (isReceipt || isPayment))
  const vanDefaultAppliedRef = useRef("")
  useEffect(() => {
    if (!dialogOpen || !(isReceipt || isPayment) || form.id || isLocked || !myVan) return
    const key = String(form.vch_code || "new")
    if (vanDefaultAppliedRef.current === key) return
    vanDefaultAppliedRef.current = key
    if (!form.salesman_id) onFormChange("salesman_id", myVan.salesman_id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, isReceipt, isPayment, form.id, form.vch_code, myVan, isLocked])
  useEffect(() => {
    if (!vanCar || isLocked || Number(form.cash_account_id) === vanCar.cash_account_id) return
    onFormChange("cash_account_id", vanCar.cash_account_id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vanCar, isLocked, form.cash_account_id])
  // مندوب الحساب (العميل) المقبوض منه/المدفوع له يُعبّأ تلقائياً عند اختياره (إن كان له مندوب)
  useCustomerDefaultSalesman({ recordId: form.id, accountId: form.to_account_id, locked: isLocked, onSalesman: (salesmanId) => onFormChange("salesman_id", salesmanId) })
  const [partyBalance, setPartyBalance] = useState<BalanceResult | null>(null)

  useEffect(() => {
    if (!dialogOpen || accountsList.length > 0) return
    fetch("/api/accounts")
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => setAccountsList(Array.isArray(data) ? data.map(mapAccount) : []))
      .catch(() => setAccountsList([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen])

  // سند الصرف: حساب صندوق الشيكات لا يُختار يدوياً (معطَّل في الواجهة) بل يُعبَّأ آلياً بـ
  // jary_account_id الخاص بالحساب البنكي المختار في شبكة الشيكات — يُزامَن هنا مع كل تغيير في
  // الشبكة (اختيار/تغيير/حذف السطر) بدل نقطة اختيار واحدة، حتى يبقى صحيحاً في كل الحالات.
  useEffect(() => {
    if (!isPayment) return
    // جدول cheques_tbl لا يخزّن jary_account_id (خاصية الحساب البنكي، لا خاصية سطر الشيك) — عند
    // تحميل سند محفوظ سابقاً تصل الأسطر بلا هذا الحقل رغم امتلاكها bank_account_id، فيُشتق هنا
    // احتياطاً من قائمة bankAccounts (بدل قراءته من السطر فقط، وهو متاح فقط لحظة الاختيار الحيّ).
    const chequeRow = (form.cheques || []).find((row) => row.bank_account_id)
    const jaryAccountId =
      chequeRow?.jary_account_id ?? bankAccounts.find((a) => a.id === chequeRow?.bank_account_id)?.jary_account_id ?? null
    if (form.check_account_id !== jaryAccountId) {
      onFormChange("check_account_id", jaryAccountId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPayment, form.cheques, bankAccounts])

  // البطاقات (المبلغ + الحساب + تبويب تفاصيلها) غير متاحة إطلاقاً في سند الصرف — أي قيمة قديمة
  // (سند مُحمَّل كان محفوظاً قبل هذا التغيير) تُفرَّغ فعلياً حتى لا تدخل في حساب الإجمالي رغم
  // إخفاء حقولها.
  useEffect(() => {
    if (!isPayment) return
    if (form.credit_card_amount != null) onFormChange("credit_card_amount", null)
    if (form.credit_card_account_id != null) onFormChange("credit_card_account_id", null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPayment, form.credit_card_amount, form.credit_card_account_id])

  useEffect(() => {
    if (errorMessages.length > 0) {
      messagesRef.current?.clear?.()
      messagesRef.current?.show(
        errorMessages.map((detail) => ({ severity: "error", summary: "", detail, sticky: false, life: 5000 })),
      )
    }
  }, [errorMessages])

  const hashForm = (value: VoucherRecord) => {
    const serialized = JSON.stringify(value)
    let hash = 0
    for (let index = 0; index < serialized.length; index += 1) {
      hash = (hash << 5) - hash + serialized.charCodeAt(index)
      hash |= 0
    }
    return hash
  }

  const initialFormHashRef = useRef<number>(hashForm(form))
  const latestFormRef = useRef(form)
  latestFormRef.current = form
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false)
  const pendingActionRef = useRef<(() => void) | null>(null)
  const codeAtFocusRef = useRef(form.vch_code)
  const codeRequestRef = useRef(0)

  useEffect(() => {
    codeRequestRef.current += 1
    codeAtFocusRef.current = form.vch_code
  }, [dialogOpen, form.id])

  useEffect(() => {
    // Child controls populate defaults immediately after a record opens. Capture the
    // settled form so those initialization changes do not block close/navigation.
    const snapshotTimer = window.setTimeout(() => {
      initialFormHashRef.current = hashForm(latestFormRef.current)
    }, 350)
    // سند القبض وسند الصرف يفتحان على تبويب الشيكات (طلب المستخدم)
    detachGridItemsSource(journalGridRef)
    setActiveTab("cheques")
    return () => window.clearTimeout(snapshotTimer)
    // لا تعتمد على form.vch_code هنا: كل حرف يكتبه المستخدم كان يعيد ضبط لقطة التغييرات غير
    // المحفوظة ويعيد التبويب إلى الرئيسية، فيُعامَل تعديل رقم السند كأنه لم يحدث.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, isNewMode, newRecordKey])

  useEffect(() => {
    // حفظ مرفوض: التغييرات ما زالت غير محفوظة — كانت تُعدّ محفوظة فيُغلق السند بعدها بلا سؤال
    if (isSaving || errorMessages.length > 0) return
    const snapshotTimer = window.setTimeout(() => {
      initialFormHashRef.current = hashForm(latestFormRef.current)
    }, 350)
    return () => window.clearTimeout(snapshotTimer)
  }, [isSaving])

  // مهلة 350ms أعلاه لا تكفي دائماً: الفرع الافتراضي ثم الحسابات الافتراضية ورقم السند المُعاد توليده تصل من
  // الخادم بعدها أحياناً (خاصة مع قاعدة بعيدة) فتُعدّ "تعديلاً" بمجرد فتح السند وإغلاقه. لذلك: قبل أول تفاعل
  // فعلي من المستخدم داخل السند (نقرة/مفتاح) يُعدّ كل تغيير تلقائياً ويُضمّ للّقطة.
  const userTouchedRef = useRef(false)
  useEffect(() => {
    userTouchedRef.current = false
  }, [dialogOpen, form.id, isNewMode, newRecordKey])
  useEffect(() => {
    if (!dialogOpen || userTouchedRef.current) return
    initialFormHashRef.current = hashForm(form)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, dialogOpen])
  const markUserTouched = () => {
    userTouchedRef.current = true
  }

  const guardedAction = (action: () => void) => {
    if ([2, 3].includes(Number(form.status))) { action(); return }
    codeRequestRef.current += 1
    if (showUnsavedConfirm) return
    if (hashForm(form) !== initialFormHashRef.current) {
      pendingActionRef.current = action
      setShowUnsavedConfirm(true)
    } else {
      action()
    }
  }
  // تبديل الشاشة من القائمة/إغلاق التبويب/رجوع المتصفح/تحديث الصفحة مع تغييرات غير محفوظة ⇐ نفس نافذة
  // التحقق من التغييرات (حفظ/عدم حفظ/إلغاء) — كما في كاشير نقطة البيع (lib/navigation-guard.ts)
  useNavigationGuard(
    () => dialogOpen && ![2, 3].includes(Number(form.status)) && hashForm(form) !== initialFormHashRef.current,
    (continueNavigation) => guardedAction(continueNavigation),
  )

  // بحث السندات (زر بجانب رقم السند): اختيار سند يمرّ بنافذة التحقق من التغييرات ثم يعرضه
  const [voucherSearchOpen, setVoucherSearchOpen] = useState(false)
  const openSearchedVoucher = (voucherId: number) => guardedAction(async () => {
    const response = await fetch(`/api/receipts/${voucherId}`, { cache: "no-store" })
    const record = await response.json().catch(() => null)
    if (!response.ok || !record?.id) {
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail: record?.error || tr("تعذر عرض السند"), life: 3000 }])
      return
    }
    onNavigateRecord?.(record)
  })


  // كتابة يدوية في رقم السند (مثال R1 أو 1 فقط) تُعاد صياغتها دائماً كـ {بادئة}{رمز الدفتر}
  // {تسلسل مبطّن} عبر /resolve-code، ثم يُعرض السند إن كان موجوداً بهذا الرقم (بعد التأكد من عدم
  // وجود تعديلات غير محفوظة في السند الحالي)، أو تُصفَّر كل الحقول والشبكات لسند جديد بهذا الرقم.
  const handleCodeBlur = async () => {
    const raw = form.vch_code.trim()
    if (!raw || raw === codeAtFocusRef.current.trim()) return
    const requestId = ++codeRequestRef.current
    try {
      const query = new URLSearchParams({ vch_type: String(form.vch_type), raw })
      if (form.vch_book_id) query.set("vch_book_id", String(form.vch_book_id))
      if ((form as any).branch_id) query.set("branch_id", String((form as any).branch_id))
      const response = await fetch(`/api/receipts/resolve-code?${query.toString()}`)
      const data = await response.json()
      if (requestId !== codeRequestRef.current) return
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

  // يتحقق من صحة السند قبل عرض نافذة "كيف تريد الحفظ؟" — لا فائدة من تخيير المستخدم بين حفظ/ترحيل/طباعة
  // لسند غير صالح أصلاً (رقم ناقص، مبالغ غير متطابقة...)؛ رسالة الخطأ تظهر مباشرة بدل فتح النافذة.
  const requestSaveRef = useRef<() => void>(() => {})
  const handleRequestSave = () => {
    if (isLocked) return
    commitActiveGridEdits(journalGridRef.current, chequeGridRef.current)
    // الحفظ من تبويب آخر يفتح التبويب الرئيسي أولاً ثم يتابع الحفظ.
    if (activeTab !== "main") {
      handleTabChange("main")
      requestAnimationFrame(() => requestAnimationFrame(() => requestSaveRef.current()))
      return
    }
    const validationData: VoucherRecord = {
      ...latestFormRef.current,
      journal: [...journalRef.current],
      cheques: [...chequesRef.current],
    }
    const error = onValidateSave?.(validationData)
    if (error) {
      messagesRef.current?.clear?.()
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail: error, sticky: false, life: 4000 }])
      return
    }
    setPostDialogOpen(true)
  }
  requestSaveRef.current = handleRequestSave

  // F3 حفظ / F9 حذف / F4 نسخ / F5 جديد / Ctrl+P طباعة: يتولاها UniversalToolbar (lib/hotkeys.ts)

  const currencyOptions = useMemo(
    () =>
      currencies.map((c) => ({
        label: c.currency_name || c.currency_code || tr("غير محدد"),
        value: Number(c.currency_id ?? c.id),
      })),
    [currencies],
  )

  // عملة الأساس في النظام = أصغر معرّف عملة، وسعر صرفها دائماً 1 (نفس قاعدة إنشاء العملات).
  const baseCurrencyId = useMemo(
    () =>
      currencies.reduce<number | null>((min, c) => {
        const id = Number(c.currency_id ?? c.id)
        if (!Number.isFinite(id)) return min
        return min === null || id < min ? id : min
      }, null),
    [currencies],
  )

  const navigationPending = useRef(false)
  const handleNavigate = async (direction: "first" | "previous" | "next" | "last") => {
    if (navigationPending.current || isSaving) return
    navigationPending.current = true
    codeRequestRef.current += 1
    setNavLoading(true)
    try {
      const currentId = form.id > 0 ? form.id : 0
      const isNewRecord = form.id <= 0
      const effectiveDirection =
        direction === "previous" && isNewRecord ? "last" : direction === "next" && isNewRecord ? "first" : direction

      const query = new URLSearchParams()
      query.set("currentId", String(currentId))
      query.set("vch_type", String(form.vch_type))

      const response = await fetch(`/api/receipts/navigation/${effectiveDirection}?${query.toString()}`, { cache: "no-store" })
      const record = await response.json()
      if (!response.ok) {
        messagesRef.current?.show?.([{ severity: "error", summary: "", detail: record.error || tr("تعذر التنقل بين السندات"), life: 3000 }])
        return
      }
      if (record?.id) onNavigateRecord?.(record)
    } catch (error) {
      console.error("Failed to navigate voucher", error)
    } finally {
      navigationPending.current = false
      setNavLoading(false)
    }
  }

  // Cursor lands on تاريخ السند whenever the dialog opens or a different record is shown
  // (new record, navigated-to record, or a freshly opened popup) — matches QabdVoucher.js.
  useEffect(() => {
    if (typeof window === "undefined" || !dialogOpen) return
    const t = setTimeout(() => dateInputRef.current?.focus(), 120)
    return () => clearTimeout(t)
    // لا تضع form.vch_code ضمن الاعتماديات: تغيّره مع كل ضغطة مفتاح كان ينقل التركيز تلقائياً
    // من رقم السند إلى التاريخ قبل أن يضغط المستخدم Enter أو Tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, isNewMode, newRecordKey])

  const totalAmount = Number(form.amount || 0)

  // ---- الحسابات (journal / counter-account) grid ----
  const journal = form.journal || []
  const journalTotal = journal.reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const journalDiff = Math.round((totalAmount - journalTotal) * 100) / 100

  // ---- توزيع المبلغ على طرق الدفع + وضع الحساب (رأس السند وذيله) ----
  const payParts = [
    { label: tr("نقدي"), value: Number(form.cash_amount || 0) },
    { label: tr("شيكات"), value: Number(form.check_amount || 0) },
    ...(isPayment ? [] : [{ label: tr("بطاقات"), value: Number(form.credit_card_amount || 0) }]),
  ]
  const undistributed = Math.round((totalAmount - payParts.reduce((sum, part) => sum + part.value, 0)) * 1000) / 1000
  // حصة «على حساب» من شبكة الحسابات حين يُوزَّع المبلغ على أكثر من حساب
  const toAccountId = Number(form.to_account_id)
  const isSplit = journal.some((row) => row.account_id && Number(row.account_id) !== toAccountId && Number(row.amount || 0) !== 0)
  const toAccountShare = isSplit ? journal.reduce((sum, row) => sum + (Number(row.account_id) === toAccountId ? Number(row.amount || 0) : 0), 0) : totalAmount

  // Wijmo commits a cell edit and our onKeyDown-driven navigation can both fire in the same
  // tick, before React re-renders — patching off the `journal` prop directly would let a
  // second rapid edit compute from the same pre-first-edit array and silently drop it. This
  // ref is updated synchronously on every patch so back-to-back edits always compose.
  const journalRef = useRef(journal)
  journalRef.current = journal

  // كائن CollectionView ثابت لا يُستبدَل أبداً (يُنشأ مرة واحدة فقط) — يُزامَن محتواه عبر إعادة
  // تعيين sourceCollection + refresh() أدناه بدل تمرير مصفوفة جديدة كل مرة كـ itemsSource، وهو ما
  // كان يجعل Wijmo يُعيد ربط itemsSource من الصفر ويُصفّر التحديد عند كل تعديل حرف واحد. مطابق
  // لنمط unified-sales-order.tsx المُثبَت (انظر تعليق مشابه عند chequesCollectionView أدناه).
  const [journalCollectionView] = useState(() => new wjcCore.CollectionView<any>([]))

  const patchJournalRow = (index: number, patch: Partial<VoucherJournalRow>) => {
    if (isLocked) return
    const next = journalRef.current.map((row, i) => (i === index ? { ...row, ...patch } : row))
    journalRef.current = next
    onJournalChange(next)
  }
  const addJournalRow = () => {
    if (isLocked) return
    const next = [...journalRef.current, { ...emptyJournalRow }]
    journalRef.current = next
    onJournalChange(next)
  }
  // يعيد تركيز الشبكة (وتحديد خلية بعينها) بعد إغلاق نافذة منبثقة فُتحت من سطر في الشبكة (بحث
  // حساب، مراكز تكلفة) أو بعد حذف/اختيار سطر — دون هذا يبقى التركيز عالقاً على الزر الذي فتح
  // النافذة. هناك سباقان منفصلان يجب تجاوزهما معاً، وليس أحدهما فقط:
  // (١) مصيدة تركيز Radix (FocusScope) الخاصة بالنافذة المُغلقة قد لا تكون أُزيلت من الـ DOM بعد
  //     لحظة استدعاء onOpenChange(false)، فتسحب grid.focus() الفوري إلى داخلها بدل الشبكة.
  // (٢) تغيّر مصفوفة journal (بعد اختيار حساب مثلاً) يُعيد ربط itemsSource في Wijmo بمصفوفة
  //     جديدة، وWijmo يُصفّر التحديد إلى الخلية (0,0) عند إعادة الربط — وقد يحدث هذا التصفير في
  //     دورة رسم لاحقة وليس بالضرورة بشكل متزامن مع تحديث React، فيتغلب على أي selectCell سابق.
  // لذا: انتظار دورتي رسم (لتجاوز الأول)، ثم إعادة فرض التحديد مرة أخرى بعد مهلة أطول قليلاً
  // (لتجاوز الثاني إن حدث متأخراً) بدل الاكتفاء بمحاولة واحدة قد يسبقها كلا السباقين.
  const focusGridCell = (row: number, colName: string) => {
    const applyFocus = () => {
      waitForGridReady(
        () => journalGridRef.current,
        (grid) => {
          selectCell(grid, row, colName)
          grid.focus()
        },
        10,
        row + 1,
      )
    }
    requestAnimationFrame(() => requestAnimationFrame(applyFocus))
    setTimeout(applyFocus, 120)
  }

  const removeJournalRow = (index: number) => {
    if (isLocked) return
    const filtered = journalRef.current.filter((_, i) => i !== index)
    const next = filtered.length > 0 ? filtered : [{ ...emptyJournalRow }]
    journalRef.current = next
    onJournalChange(next)
    focusGridCell(Math.min(index, next.length - 1), "account_code")
  }

  // يوازن مبلغ السطر الأول ليكمّل الفرق بين المبلغ الإجمالي ومجموع بقية أسطر تبويب الحسابات
  // (نفس فكرة doCalculation لكن لتبويب الحسابات بدل نقدي/شيكات/بطاقات) — يُستدعى عند تغيير
  // المبلغ الإجمالي أو عند تحديد/تغيير حساب السطر الأول.
  const applyRemainingToFirstRow = () => {
    const rows = journalRef.current
    if (rows.length === 0) return
    const othersSum = rows.slice(1).reduce((sum, r) => sum + Number(r.amount || 0), 0)
    const remaining = Math.round((totalAmount - othersSum) * 100) / 100
    patchJournalRow(0, { amount: remaining })
  }

  // فحص توافق عملة الحساب مع عملة السند عند اختيار حساب في شبكة "الحسابات" — لا علاقة له بحسابات
  // أخرى في السند (كحساب النقدي/الشيك مثلاً). allow_trans_with_diff_curr (إعداد الحساب "السماح
  // بعمل حركة على الحساب بغير عملته"): 0 = مسموح بدون تنبيه، 1 = مسموح مع تنبيه (Toast تحذيري لكن
  // يُقبل الاختيار)، 2 = ممنوع (يُرفض الاختيار تماماً).
  const checkAccountCurrencyCompatibility = (account: AccountItem): boolean => {
    if (account.currency_id == null || form.currency_id == null || account.currency_id === form.currency_id) {
      return true
    }
    const diffCurrMode = Number(account.allow_trans_with_diff_curr)
    if (diffCurrMode === 2) {
      toast({
        title: tr("تعذر اختيار الحساب"),
        description: tr("عملة السند تختلف عن عملة الحساب لا يمكن اختياره"),
        variant: "destructive",
      })
      return false
    }
    if (diffCurrMode === 1) {
      toast({ title: tr("تنبيه"), description: tr("عملة السند تختلف عن عملة الحساب") })
    }
    return true
  }

  const resolveJournalAccountByCode = (index: number, rawCode: string) => {
    const code = rawCode.trim().toUpperCase()
    if (!code) {
      patchJournalRow(index, { account_id: null, account_code: "", account_name: "" })
      if (index === 0) onFormChange("to_account_id", null)
      return
    }
    const match = accountsList.find((a) => a.code.toUpperCase() === code)
    if (match && isParentAccount(match)) {
      patchJournalRow(index, { account_id: null, account_code: "", account_name: "" })
      if (index === 0) onFormChange("to_account_id", null)
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail: `${PARENT_ACCOUNT_MESSAGE}: ${match.code} - ${match.name}`, life: 3500 }])
      return
    }
    if (match) {
      if (!checkAccountCurrencyCompatibility(match)) {
        patchJournalRow(index, { account_id: null, account_code: "", account_name: "" })
        return
      }
      patchJournalRow(index, { account_id: match.id, account_code: match.code, account_name: match.name })
      if (index === 0) {
        onFormChange("to_account_id", match.id)
        applyRemainingToFirstRow()
      }
    } else {
      patchJournalRow(index, { account_id: null, account_code: code, account_name: "" })
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("لا يوجد حساب بهذا الرقم: {0}", code), life: 3000 }])
    }
  }

  // "المقبوض منه"/"على حساب" وأول سطر في تبويب الحسابات مرتبطة ببعضها، تماماً كما في QabdVoucher.js
  // (customer_account -> to_account -> dataAccounts[0])
  const setJournalFirstRowAccount = (account: { id: number; code: string; name: string }) => {
    const next = journalRef.current.length > 0 ? [...journalRef.current] : [{ ...emptyJournalRow }]
    next[0] = { ...next[0], account_id: account.id, account_code: account.code, account_name: account.name }
    journalRef.current = next
    onJournalChange(next)
    applyRemainingToFirstRow()
  }

  const openJournalCostCenter = (index: number) => {
    if (isLocked) return
    const row = journal[index]
    if (!row?.account_id) return
    const account = accountsList.find((a) => a.id === row.account_id) || null
    setCostCenterAccount(account)
    setCostCenterOpen(true)
    setJournalSearchRow(index)
  }

  const journalScheme = useMemo(
    () => ({
      name: "VoucherJournalScheme",
      filter: false,
      showFooter: false,
      sortable: false,
      columns: [
        { header: "#", name: "ser", width: 50, isReadOnly: true },
        { header: tr("رقم الحساب"), name: "account_code", width: 130, minWidth: 110 },
        {
          name: "btnSearch",
          header: " ",
          width: 50,
          buttonBody: "button",
          align: "center",
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked) return
            setJournalSearchRow(ctx.row.index)
            setJournalSearchOpen(true)
          },
          visible: true,
        },
        { header: tr("اسم الحساب"), name: "account_name", width: "*", minWidth: 180, isReadOnly: true },
        { header: tr("المبلغ"), name: "amount", width: 110, dataType: "Number" },
        { header: tr("ملاحظات"), name: "note", width: 260, minWidth: 200, maxLength: 70 },
        {
          name: "btnCostCenter",
          header: tr("مراكز التكلفة"),
          width: 90,
          buttonBody: "button",
          align: "center",
          iconType: "money",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => openJournalCostCenter(ctx.row.index),
          visible: true,
        },
        {
          name: "btnDelete",
          header: " ",
          width: 50,
          buttonBody: "button",
          align: "center",
          title: tr("حذف السطر (F7)"),
          iconType: "delete",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => removeJournalRow(ctx.row.index),
          visible: true,
        },
      ],
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [journal, accountsList, isLocked],
  )

  // إعادة تعيين sourceCollection وrefresh() على نفس كائن journalCollectionView (لا إنشاء جديد ولا
  // تمرير مصفوفة كـ dataSource مباشرة) — لكن إعادة التعيين نفسها تُصفّر currentPosition لأول عنصر
  // رغم ثبات كائن CollectionView، فيُحفَظ التحديد الحالي هنا ويُعاد فرضه فوراً بعد المزامنة.
  useEffect(() => {
    const prevSelection = readGridSelection(resolveFlexControl(journalGridRef.current))

    journalCollectionView.sourceCollection = journal.map((row, i) => ({ ...row, ser: i + 1 }))
    journalCollectionView.refresh()

    if (prevSelection) {
      try {
        const grid = resolveFlexControl(journalGridRef.current)
        if (grid && grid.rows && grid.rows.length > prevSelection.row) {
          grid.select(new CellRange(prevSelection.row, prevSelection.col))
        }
      } catch {
        // استعادة التحديد ليست حرجة — تجاهل فشلها العابر (انظر readGridSelection أعلاه).
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journal])

  const handleJournalCellEditEnded = (grid: any, e: any) => {
    journalGridRef.current = grid
    const row = e.row
    const colName = grid?.columns?.[e.col]?.binding
    if (colName === "account_code") {
      const value = String(grid.getCellData(row, e.col, false) ?? "")
      if (Util.isSpaceOrSymbols(value) || Util.isArabic(value) || !Util.isCodeFormat(value)) {
        messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("رقم الحساب يجب أن يكون أحرف/أرقام إنجليزية فقط بدون مسافات"), life: 3000 }])
        return
      }
      resolveJournalAccountByCode(row, value)
    } else if (colName === "amount") {
      const value = grid.getCellData(row, e.col, false)
      patchJournalRow(row, { amount: value === "" || value === null ? null : Number(value) })
    } else if (colName === "note") {
      const value = grid.getCellData(row, e.col, false)
      patchJournalRow(row, { note: String(value ?? "") })
    }
  }

  // مطابق لـ onKeyDownGridAccounts في QabdVoucher.js: أرقام فقط في المبلغ، وTab/Enter تنقل
  // إلى العمود المنطقي التالي (account_code -> amount أو بحث، amount -> note).
  const handleJournalKeyDown = (grid: any, e: any) => {
    journalGridRef.current = grid
    if (!grid || !grid.selection) return
    const row = grid.selection.row
    const col = grid.selection.col
    if (row < 0 || col < 0) return
    const colName = grid.columns[col]?.binding

    if (colName === "amount") {
      if (e.key && e.key.length === 1 && !/[0-9.]/.test(e.key)) {
        e.preventDefault()
        return
      }
    }

    if (e.keyCode === Util.keyboardKeys.F10 && colName === "account_code") {
      e.preventDefault()
      setJournalSearchRow(row)
      setJournalSearchOpen(true)
      return
    }

    // F7 يحذف السطر الحالي — يُتاح فقط لسند فعال غير مرحّل (status=1) أو مسودة جديدة لم تُحفظ
    // بعد (id=0)؛ removeJournalRow نفسها تمنع الحذف أصلاً إن كان السند مقفلاً (isLocked).
    if (e.keyCode === Util.keyboardKeys.F7) {
      e.preventDefault()
      if (form.status === 1 || form.id === 0) removeJournalRow(row)
      return
    }

    if (e.keyCode === Util.keyboardKeys.Tab || e.keyCode === Util.keyboardKeys.Enter) {
      e.preventDefault()
      // Force the in-progress cell edit to commit (fires cellEditEnded synchronously) before we
      // read row data or move the selection — otherwise a fast Tab/Enter can move focus away
      // before the typed value round-trips into state, and it appears to "clear" on navigation.
      const control = resolveFlexControl(grid)
      control?.finishEditing?.()
      control?.focus?.()
      if (colName === "account_code") {
        // لا يوجد تعديل معلَّق هنا (الحساب مُحلَّل مسبقاً)، فلا سباق مع Wijmo — التنقّل المتزامن آمن.
        const currentRow = journal[row]
        if (currentRow?.account_id) {
          selectCell(grid, row, "amount")
        } else {
          setJournalSearchRow(row)
          setJournalSearchOpen(true)
        }
      } else if (colName === "amount" || (colName === "note" && row < journal.length - 1)) {
        // مغادرة amount/note عبر Tab/Enter تُنهي تحرير الخلية (finishEditing أعلاه) فتُشغّل
        // cellEditEnded -> patchJournalRow -> مصفوفة journal جديدة -> إعادة ربط itemsSource في
        // Wijmo -> تصفير تحديده إلى (0,0)، وقد يحدث هذا بعد selectCell المتزامن فيُبطله. لذا
        // focusGridCell (بتكرارها المُقاوم للتوقيت) بدل selectCell المباشر هنا.
        if (colName === "amount") focusGridCell(row, "note")
        else focusGridCell(row + 1, "account_code")
      }
    }
  }

  // زر «إضافة سطر»: إن كان آخر سطر فارغاً ينتقل المؤشر إليه بدل إضافة سطر فارغ آخر
  const handleAddJournalClick = () => {
    if (isLocked) return
    const row = journalRef.current[journalRef.current.length - 1]
    if (!row || row.account_id || Number(row.amount) || String(row.note || "").trim()) addJournalRow()
    focusGridCell(journalRef.current.length - 1, "account_code")
  }

  // ---- الشيكات grid ----
  const cheques = form.cheques || []
  const chequesTotal = cheques.reduce((sum, row) => sum + Number(row.amount || 0), 0)

  // See journalRef above: keeps back-to-back cell commits from clobbering each other.
  const chequesRef = useRef(cheques)
  chequesRef.current = cheques

  // كائن CollectionView ثابت لا يُستبدَل أبداً — انظر شرح journalCollectionView أعلاه. هذا هو ما
  // يحلّ فعلياً سباقات فقدان/قفز التركيز بعد كل تعديل أو إضافة سطر، بدل الاعتماد فقط على تخمين
  // التوقيت عبر RAF/setTimeout (كانت تلك مسكّنات لعرض المشكلة الحقيقية: تبديل مرجع itemsSource).
  const [chequesCollectionView] = useState(() => new wjcCore.CollectionView<any>([]))

  // خاص بحالة "أُضيف سطر جديد لتوّه" (Insert أو Enter من آخر عمود): يُخزَّن الهدف هنا، ويُطبَّق داخل
  // نفس useEffect الذي يُزامن chequesCollectionView أدناه — بعد sourceCollection/refresh() مباشرة،
  // بما يضمن وجود السطر الجديد فعلاً في الشبكة قبل محاولة تحديده (بخلاف تطبيقه في تأثير منفصل قد
  // يسبق أو يعقب المزامنة بلا ترتيب مضمون).
  const pendingChequeFocusRef = useRef<{ row: number; col: string } | null>(null)

  // مطابق تماماً لـ focusGridCell أعلاه (نفس السباقين: مصيدة تركيز Radix للنافذة المغلقة، وتصفير
  // Wijmo لتحديده عند إعادة ربط itemsSource بعد تغيّر cheques) — وaitForGridReady تُطبَّع أيضاً
  // غلاف React المخزَّن أحياناً في chequeGridRef (عندما لم يحدث onKeyDown/cellEditEnded على هذه
  // الشبكة بعد منذ آخر mount، كحال فتح نافذة بحث بنقرة زر لا بلوحة مفاتيح) إلى عنصر التحكم الفعلي.
  const focusChequeGridCell = (row: number, colName: string) => {
    const applyFocus = () => {
      waitForGridReady(
        () => chequeGridRef.current,
        (grid) => {
          selectCell(grid, row, colName)
          grid.focus()
        },
        10,
        row + 1,
      )
    }
    requestAnimationFrame(() => requestAnimationFrame(applyFocus))
    setTimeout(applyFocus, 120)
  }

  const patchChequeRow = (index: number, patch: Partial<VoucherChequeRow>) => {
    if (isLocked) return
    const next = chequesRef.current.map((row, i) => (i === index ? { ...row, ...patch } : row))
    chequesRef.current = next
    onChequesChange(next)
  }
  const addChequeRow = () => {
    if (isLocked) return
    // تاريخ الاستحقاق يبدأ بتاريخ اليوم دائماً بدل فارغ — المستخدم يعدّله يدوياً إن أراد.
    const next = [...chequesRef.current, { ...emptyChequeRow, due_date: localIsoDate() }]
    if (!pendingChequeFocusRef.current) pendingChequeFocusRef.current = { row: next.length - 1, col: "bank_account" }
    chequesRef.current = next
    onChequesChange(next)
  }
  // زر «إضافة شيك»: إن كان آخر سطر فارغاً ينتقل المؤشر إليه بدل إضافة سطر فارغ آخر
  const handleAddChequeClick = () => {
    if (isLocked) return
    const last = chequesRef.current.length - 1
    if (last >= 0 && isBlankChequeRow(chequesRef.current[last])) {
      focusChequeGridCell(last, "bank_account")
      return
    }
    addChequeRow()
  }
  const removeChequeRow = (index: number) => {
    if (isLocked) return
    const filtered = chequesRef.current.filter((_, i) => i !== index)
    const next = filtered.length > 0 ? filtered : [{ ...emptyChequeRow }]
    chequesRef.current = next
    onChequesChange(next)
  }

  const showChequeMessage = (detail: string, severity: "error" | "warn" | "success" = "error") =>
    messagesRef.current?.show?.([{ severity, summary: "", detail, life: 5000 }])

  // قراءة الشيكات من قارئ الشيكات: كل شيك مقروء يُضاف سطراً (أو يحدّث سطراً بنفس رقم الشيك والبنك)
  // مع البنك/الفرع المطابقين لتعريفات النظام وتاريخ الاستحقاق والمبلغ وصورتي الوجه والظهر.
  const readChequesFromReader = async () => {
    if (isLocked) return
    if (chequeReading) { cancelChequeReader(); return }
    setChequeReading(true)
    try {
      setChequeReaderPhase("connecting")
      const scanned = await readReceivedCheques(banks, branches, setChequeReaderPhase)
      if (!scanned.length) { showChequeMessage("لم يُقرأ أي شيك", "warn"); return }
      const isBlank = (row: VoucherChequeRow) => !row.cheq_num?.trim() && !row.bank_account?.trim() && !row.amount
      let next = chequesRef.current.filter((row) => !isBlank(row))
      const problems: string[] = []
      for (const cheque of scanned) {
        const bank = banks.find((b) => sameCode(b.bank_code, cheque.bank_no))
        if (!bank) problems.push(`البنك ${cheque.bank_no} غير معرّف (شيك ${cheque.cheq_num})`)
        const branch = bank ? branches.find((b) => b.bank_id === bank.id && sameCode(b.branch_code, cheque.branch_no)) : undefined
        if (bank && !branch && cheque.branch_no) problems.push(`الفرع ${cheque.branch_no} للبنك ${bank.bank_code} غير معرّف (شيك ${cheque.cheq_num})`)
        const patch: Partial<VoucherChequeRow> = {
          cheq_num: cheque.cheq_num,
          bank_account: cheque.bank_account,
          bank_id: bank?.id ?? null,
          bank_no: bank?.bank_code || cheque.bank_no,
          bank_name: bank?.bank_name || "",
          branch_id: branch?.id ?? null,
          branch_no: branch?.branch_code || cheque.branch_no,
          branch_name: branch?.branch_name || "",
          ...(cheque.due_date ? { due_date: cheque.due_date } : {}),
          ...(cheque.amount != null ? { amount: cheque.amount } : {}),
          ...(cheque.front_image || cheque.back_image ? { front_image: cheque.front_image, back_image: cheque.back_image, has_image: true } : {}),
        }
        const index = next.findIndex((row) => row.cheq_num?.trim() === cheque.cheq_num && sameCode(row.bank_no, patch.bank_no))
        if (index >= 0) next = next.map((row, i) => (i === index ? { ...row, ...patch } : row))
        else next = [...next, { ...emptyChequeRow, due_date: localIsoDate(), ...patch }]
      }
      if (!next.length) next = [{ ...emptyChequeRow }]
      chequesRef.current = next
      onChequesChange(next)
      showChequeMessage(`تمت قراءة ${scanned.length} شيك`, "success")
      if (problems.length) showChequeMessage(problems.slice(0, 4).join(" — "), "warn")
    } catch (error: any) {
      showChequeMessage(error?.message || "تعذرت قراءة الشيكات")
    } finally {
      setChequeReading(false)
    }
  }
  useEffect(() => () => cancelChequeReader(), [])

  const openChequeImage = async (index: number) => {
    const row = chequesRef.current[index]
    if (!row) return
    const title = tr("الشيك رقم {0}{1}", row.cheq_num || "", row.bank_name ? ` — ${row.bank_name}` : "")
    if (row.front_image || row.back_image) { setChequeImage({ title, front: row.front_image || "", back: row.back_image || "" }); return }
    if (!row.has_image || !form.id) { showChequeMessage("لا توجد صورة لهذا الشيك — تُحفظ الصور عند قراءة الشيك بقارئ الشيكات", "warn"); return }
    setChequeImage({ title, front: "", back: "", loading: true })
    try {
      const response = await fetch(`/api/receipts/${form.id}/cheque-image?cheq_num=${encodeURIComponent(row.cheq_num || "")}&bank_id=${Number(row.bank_id) || 0}`, { cache: "no-store" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error || tr("تعذر تحميل صورة الشيك"))
      setChequeImage({ title, front: data.front_image || "", back: data.back_image || "" })
    } catch (error: any) {
      setChequeImage(null)
      showChequeMessage(error?.message || "تعذر تحميل صورة الشيك")
    }
  }

  const chequeScheme = useMemo(
    () => ({
      name: "VoucherChequesScheme",
      filter: false,
      showFooter: false,
      sortable: false,
      columns: [
        { header: "#", name: "ser", width: 50, isReadOnly: true },
        { header: tr("رقم الحساب"), name: "bank_account", width: 160, isReadOnly: isPayment },
        {
          name: "btnSearchBankAccount",
          header: " ",
          width: 40,
          buttonBody: "button",
          align: "center",
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked) return
            setChequeSearchRow(ctx.row.index)
            setBankAccountSearchOpen(true)
          },
          // بحث الحساب البنكي/دفتر الشيكات خاص بسند الصرف فقط (شيكات صادرة من حساباتنا)؛ سند
          // القبض يستقبل شيكات من بنوك/فروع عملاء خارجية فيبقى على بحث البنك/الفرع اليدوي أدناه.
          visible: isPayment,
        },
        { header: tr("رقم الشيك"), name: "cheq_num", width: 160, isReadOnly: forceChequeBookLeaf },
        {
          name: "btnSearchChequeLeaf",
          header: " ",
          width: 40,
          buttonBody: "button",
          align: "center",
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked) return
            if (!cheques[ctx.row.index]?.bank_account_id) {
              messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("يجب تحديد رقم الحساب اولا"), life: 3000 }])
              return
            }
            setChequeSearchRow(ctx.row.index)
            setChequeLeafSearchOpen(true)
          },
          visible: isPayment,
        },
        { header: tr("البنك"), name: "bank_no", width: 80, maxLength: 4, isReadOnly: isPayment },
        {
          name: "btnSearchBank",
          header: " ",
          width: 45,
          buttonBody: "button",
          align: "center",
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked) return
            setChequeSearchRow(ctx.row.index)
            setBankSearchOpen(true)
          },
          // بحث البنك/الفرع اليدوي خاص بسند القبض فقط — سند الصرف يعبّئهما آلياً من الحساب
          // البنكي المختار (resolveBankBranchFromAccount).
          visible: isReceipt,
        },
        { header: tr("اسم البنك"), name: "bank_name", width: 120, isReadOnly: true },
        { header: tr("الفرع"), name: "branch_no", width: 80, maxLength: 4, isReadOnly: isPayment },
        {
          name: "btnSearchBranch",
          header: " ",
          width: 45,
          buttonBody: "button",
          align: "center",
          iconType: "search",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked) return
            setChequeSearchRow(ctx.row.index)
            setBranchSearchOpen(true)
          },
          visible: isReceipt,
        },
        { header: tr("اسم الفرع"), name: "branch_name", width: 110, isReadOnly: true },
        { header: tr("يستحق في"), name: "due_date", width: 130, dataType: "Date", format: "dd/MM/yyyy" },
        {
          name: "btnDueDate",
          header: " ",
          width: 45,
          buttonBody: "button",
          align: "center",
          iconType: "calendar",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => {
            if (isLocked) return
            setDueDateRow(ctx.row.index)
            setDueDatePickerOpen(true)
          },
          visible: true,
        },
        { header: tr("المبلغ"), name: "amount", width: 90, dataType: "Number" },
        { header: tr("اسم صاحب الشيك"), name: "cheq_owner_name", width: "*", minWidth: 110 },
        {
          name: "btnChequeImage",
          header: tr("صورة"),
          width: 55,
          buttonBody: "button",
          align: "center",
          iconType: "view",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => void openChequeImage(ctx.row.index),
          visible: isReceipt,
        },
        {
          name: "btnDelete",
          header: " ",
          width: 50,
          buttonBody: "button",
          align: "center",
          iconType: "delete",
          isReadOnly: true,
          onClick: (e: any, ctx: any) => removeChequeRow(ctx.row.index),
          visible: true,
        },
      ],
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cheques, banks, branches, bankAccounts, isLocked, forceChequeBookLeaf],
  )

  useEffect(() => {
    // إعادة تعيين sourceCollection تُصفّر currentPosition الخاص بـ CollectionView إلى أول عنصر حتى
    // مع بقاء كائن CollectionView نفسه ثابتاً (الأمر مختلف عن تحرير عنصر موجود مكانه أو addNew/
    // commitNew — reassignment كامل لـ sourceCollection يُعامَل داخلياً كبيانات جديدة تماماً). لذا
    // يُحفَظ تحديد الشبكة الحالي هنا صراحة قبل المزامنة، ويُعاد فرضه فوراً بعدها (ما لم يوجد هدف
    // تركيز مُعلَّق لسطر أُضيف لتوّه، فيُطبَّق ذلك بدلاً منه).
    const prevSelection = readGridSelection(resolveFlexControl(chequeGridRef.current))

    chequesCollectionView.sourceCollection = cheques.map((row, i) => ({
      ...row,
      ser: i + 1,
      due_date: row.due_date ? new Date(row.due_date) : null,
    }))
    chequesCollectionView.refresh()

    // يُطبَّق بعد المزامنة مباشرة (لا قبلها) — السطر المستهدف بات موجوداً فعلاً في الشبكة الآن.
    const pending = pendingChequeFocusRef.current
    if (pending) {
      pendingChequeFocusRef.current = null
      waitForGridReady(
        () => chequeGridRef.current,
        (grid) => {
          selectCell(grid, pending.row, pending.col)
          grid.focus()
        },
        20,
        pending.row + 1,
      )
    } else if (prevSelection) {
      try {
        const grid = resolveFlexControl(chequeGridRef.current)
        if (grid && grid.rows && grid.rows.length > prevSelection.row) {
          grid.select(new CellRange(prevSelection.row, prevSelection.col))
        }
      } catch {
        // استعادة التحديد ليست حرجة — تجاهل فشلها العابر (انظر readGridSelection أعلاه).
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cheques])

  // بنك/فرع الحساب البنكي المختار (سند الصرف) يُعبَّآن آلياً من ربط bank_accounts.branch_id
  // بجدول الفروع ثم بنكها، بدل اختيارهما يدوياً كما في سند القبض (شيك وارد من بنك عميل خارجي).
  // jary_account_id يُلتقط أيضاً ليكون الحساب المقابل الفعلي لسطر قيد "شيكات" بدل حساب صندوق
  // الشيكات اليدوي (المعطَّل والفارغ في سند الصرف).
  const resolveBankBranchFromAccount = (account: BankAccountRecord) => {
    const branch = branches.find((b) => b.id === account.branch_id)
    const bank = branch ? banks.find((b) => b.id === branch.bank_id) : undefined
    if (!branch) {
      messagesRef.current?.show?.([
        {
          severity: "warn",
          summary: "",
          detail: tr("الحساب البنكي المختار لا يملك فرعاً معرَّفاً في تعريف الحسابات البنكية — يرجى تحديد الفرع هناك أولاً"),
          life: 4000,
        },
      ])
    } else if (!bank) {
      messagesRef.current?.show?.([
        {
          severity: "warn",
          summary: "",
          detail: tr("تعذّر تحديد بنك الفرع المرتبط بهذا الحساب البنكي"),
          life: 4000,
        },
      ])
    }
    return {
      bank_id: bank?.id ?? null,
      bank_no: bank?.bank_code || "",
      bank_name: bank?.bank_name || "",
      branch_id: branch?.id ?? null,
      branch_no: branch?.branch_code || "",
      branch_name: branch?.branch_name || "",
      jary_account_id: account.jary_account_id ?? null,
    }
  }

  const handleChequeCellEditEnded = (grid: any, e: any) => {
    chequeGridRef.current = grid
    const row = e.row
    const colName = grid?.columns?.[e.col]?.binding
    const value = grid.getCellData(row, e.col, false)

    if (colName === "bank_account" || colName === "cheq_num") {
      const text = String(value ?? "")
      if (text && (Util.isSpaceOrSymbols(text) || Util.isArabic(text) || !Util.isCodeFormat(text))) {
        messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("الحقل يجب أن يحتوي أحرف/أرقام إنجليزية فقط بدون مسافات"), life: 3000 }])
        return
      }
    }

    if (colName === "bank_account") {
      const raw = String(value ?? "").trim()
      // سند القبض: رقم الحساب هنا نص حر (رقم حساب العميل البنكي لدى بنكه الخاص) — لا علاقة له
      // بجدول bank_accounts (حساباتنا نحن)، فلا يُبحث عنه أو يُرفض. ذلك مخصص لسند الصرف فقط
      // (حيث الشيك صادر فعلاً من أحد حساباتنا البنكية المعرَّفة).
      if (!isPayment) {
        patchChequeRow(row, { bank_account: raw } as any)
        return
      }
      if (!raw) {
        patchChequeRow(row, { bank_account: "", bank_account_id: null, cheq_num: "", cheque_book_cheque_id: null } as any)
        return
      }
      const account = bankAccounts.find((a) => String(a.code || "").trim() === raw)
      if (account) {
        const currentRow = chequesRef.current[row]
        // تغيير الحساب البنكي يُبطل ورقة الشيك المحجوزة سابقاً (كانت تابعة لحساب مختلف).
        const changedAccount = currentRow?.bank_account_id !== account.id
        patchChequeRow(row, {
          bank_account: account.code,
          bank_account_id: account.id,
          ...resolveBankBranchFromAccount(account),
          ...(changedAccount ? { cheq_num: "", cheque_book_cheque_id: null } : {}),
        } as any)
      } else {
        // مطابق لطلب المستخدم: إبقاء التركيز على الخلية دون فتح نافذة البحث تلقائياً، مع مسح
        // القيمة المدخلة وعرض رسالة الخطأ (بخلاف نمط البنك/الفرع اللذين يفتحان البحث تلقائياً).
        patchChequeRow(row, { bank_account: "", bank_account_id: null } as any)
        messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("الحساب البنكي المدخل غير موجود"), life: 3000 }])
      }
      return
    }

    if (colName === "cheq_num" && !forceChequeBookLeaf) {
      patchChequeRow(row, { cheq_num: value, cheque_book_cheque_id: null } as any)
      return
    }

    if (colName === "bank_no") {
      const raw = String(value ?? "").trim()
      if (!raw) {
        patchChequeRow(row, { bank_no: "", bank_id: null, bank_name: "", branch_id: null, branch_no: "", branch_name: "" } as any)
        return
      }
      // رقم البنك 4 خانات دائماً (1 -> 0001)، بنفس الأسلوب الذي ينتج عن اختياره من نافذة البحث.
      const code = /^\d+$/.test(raw) ? raw.padStart(4, "0") : raw
      const bank = banks.find((b) => String(b.bank_code || "").trim() === code)
      if (bank) {
        patchChequeRow(row, { bank_no: code, bank_id: bank.id, bank_name: bank.bank_name || "", branch_id: null, branch_no: "", branch_name: "" } as any)
      } else {
        patchChequeRow(row, { bank_no: "", bank_id: null, bank_name: "", branch_id: null, branch_no: "", branch_name: "" } as any)
        setChequeSearchRow(row)
        setBankSearchOpen(true)
      }
    } else if (colName === "branch_no") {
      const raw = String(value ?? "").trim()
      if (!raw) {
        patchChequeRow(row, { branch_no: "", branch_id: null, branch_name: "" } as any)
        return
      }
      const code = /^\d+$/.test(raw) ? raw.padStart(4, "0") : raw
      const currentRow = chequesRef.current[row]
      const branch = branches.find((b) => String(b.branch_code || "").trim() === code && (!currentRow?.bank_id || b.bank_id === (currentRow as any).bank_id))
      if (branch) {
        patchChequeRow(row, { branch_no: code, branch_id: branch.id, branch_name: branch.branch_name || "" } as any)
      } else {
        patchChequeRow(row, { branch_no: "", branch_id: null, branch_name: "" } as any)
        setChequeSearchRow(row)
        setBranchSearchOpen(true)
      }
    } else if (colName === "amount") {
      patchChequeRow(row, { amount: value === "" || value === null ? null : Number(value) })
    } else if (colName === "cheq_owner_name") {
      patchChequeRow(row, { cheq_owner_name: value } as any)
    } else if (colName === "due_date") {
      // العمود أصبح قابلاً للتحرير المباشر (وليس عبر زر التقويم فقط) — يُتحقَّق من صحة التاريخ
      // المُدخَل يدوياً هنا، وأي قيمة غير صالحة تُرفض ويُعاد الحقل لقيمته السابقة.
      if (value === null || value === "") {
        patchChequeRow(row, { due_date: "" } as any)
        return
      }
      const parsed = value instanceof Date ? value : new Date(value)
      if (Number.isNaN(parsed.getTime())) {
        messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("تاريخ الاستحقاق غير صحيح"), life: 3000 }])
        patchChequeRow(row, { due_date: chequesRef.current[row]?.due_date || "" } as any)
        return
      }
      patchChequeRow(row, { due_date: localIsoDate(parsed) } as any)
    }
  }

  // مطابق لـ onKeyDownGridChecks في QabdVoucher.js: أرقام فقط في المبلغ، منع الأحرف العربية
  // في حقول الأكواد، وTab/Enter تنقل حسب الترتيب المنطقي وتضيف سطراً جديداً من آخر حقل.
  const handleChequeKeyDown = (grid: any, e: any) => {
    chequeGridRef.current = grid
    if (!grid || !grid.selection) return
    if (doHotKeys.current === false) return;
    if (e.keyCode === 113) {
      e.preventDefault(); // Prevent FlexGrid from opening the editor
      return;
    }
    const row = grid.selection.row
    const col = grid.selection.col
    if (row < 0 || col < 0) return
    const colName = grid.columns[col]?.binding

    if (colName === "amount") {
      if (e.key && e.key.length === 1 && !/[0-9.]/.test(e.key)) {
        e.preventDefault()
        return
      }
    }

    // لا يمكن تحديد الفرع قبل تحديد البنك — أي مفتاح (كتابة، F10، Tab/Enter...) يُمنع ويُنبَّه المستخدم.
    if (colName === "branch_no" && !chequesRef.current[row]?.bank_id) {
      e.preventDefault()
      messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("يجب تحديد البنك اولا"), life: 3000 }])
      return
    }

    if (colName === "bank_no" || colName === "branch_no") {
      if (e.key && e.key.length === 1 && !/[0-9]/.test(e.key)) {
        e.preventDefault()
        return
      }
    } else if (colName === "bank_account" || colName === "cheq_num") {
      if (e.key && e.key.length === 1 && Util.isArabic(e.key)) {
        e.preventDefault()
        return
      }
    }

    if (e.keyCode === Util.keyboardKeys.F10) {
      if (colName === "bank_no") {
        e.preventDefault()
        setChequeSearchRow(row)
        setBankSearchOpen(true)
        return
      }
      if (colName === "branch_no") {
        e.preventDefault()
        setChequeSearchRow(row)
        setBranchSearchOpen(true)
        return
      }
      if (colName === "due_date") {
        e.preventDefault()
        setDueDateRow(row)
        setDueDatePickerOpen(true)
        return
      }
    }

    // F7 يحذف السطر الحالي — يُتاح فقط لسند فعال غير مرحّل (status=1) أو مسودة جديدة لم تُحفظ
    // بعد (id=0)؛ removeChequeRow نفسها تمنع الحذف أصلاً إن كان السند مقفلاً (isLocked).
    if (e.keyCode === Util.keyboardKeys.F7) {
      e.preventDefault()
      if (form.status === 1 || form.id === 0) removeChequeRow(row)
      return
    }

    // مطابق لـ Util.keyboardKeys.Insert -> onAddCheckClick في QabdVoucher.js: يضيف سطراً جديداً
    // دائماً وبلا أي تحقق (رسائل validateChequeRow مخصصة لمسار الإضافة عبر Tab/Enter من آخر حقل
    // فقط)، وينسخ حساب/بنك/فرع السطر الحالي كما هي (حتى لو فارغة) تماماً كما يفعل lastRow هناك،
    // مع اقتراح رقم الشيك التالي وتاريخ استحقاق = تاريخ السطر الحالي + شهر، ومبلغ = الفرق المتبقي
    // بين مبلغ الشيكات الإجمالي وما أُدخل فعلاً في الشبكة (مطابق لـ amountDiff المرجعي).
    // مطابق لـ onAddCheckClick في QabdVoucher.js: Insert يعتمد دائماً على آخر سطر في الشبكة
    // (lastRow/lastRowIndex هناك) لا على سطر التأشير الحالي — فيضيف دائماً بعد آخر سطر فعلي، بغضّ
    // النظر عن مكان المؤشر وقت الضغط (تجنّباً لالتباس الإضافة "في المنتصف" حين يوجد سطر فارغ بينهما).
    if (e.key === "Insert" || e.keyCode === Util.keyboardKeys.Insert) {
      e.preventDefault()
      const control = resolveFlexControl(grid)
      control?.finishEditing?.()
      const lastIndex = chequesRef.current.length - 1
      const lastRow = chequesRef.current[lastIndex]

      const isLastRowEmpty =
        !lastRow?.bank_account?.trim() &&
        !lastRow?.bank_no?.trim() &&
        !lastRow?.cheq_num?.trim() &&
        !lastRow?.amount &&
        !lastRow?.cheq_owner_name?.trim()
        
      if (isLastRowEmpty) {
        const previousRow = chequesRef.current[lastIndex - 1]
        if (!previousRow?.cheq_num && !previousRow?.bank_account && !previousRow?.amount) {
          setTimeout(() => {
            selectCell(grid, lastIndex, "bank_account")
            grid.focus()
          }, 0)
          return
        }
        const enteredWithoutEmptyRow = chequesRef.current
          .slice(0, lastIndex)
          .reduce((sum, row) => sum + Number(row.amount || 0), 0)
        const remaining = Math.round((Number(form.check_amount || 0) - enteredWithoutEmptyRow) * 100) / 100
        if (remaining <= 0) {
          messagesRef.current?.show?.([{ severity: "info", summary: "", detail: tr("تم إدخال كامل مبلغ الشيكات، لا حاجة لسطر إضافي"), life: 3000 }])
          return
        }
        const nextChequeNum = previousRow.cheq_num && /^\d+$/.test(previousRow.cheq_num)
          ? String(Number(previousRow.cheq_num) + 1).padStart(previousRow.cheq_num.length, "0")
          : ""
        const nextRow: VoucherChequeRow = {
          ...emptyChequeRow,
          bank_account: previousRow.bank_account || "",
          bank_account_id: previousRow.bank_account_id ?? null,
          jary_account_id: previousRow.jary_account_id ?? null,
          bank_no: previousRow.bank_no || "",
          bank_id: previousRow.bank_id ?? null,
          bank_name: previousRow.bank_name || "",
          branch_no: previousRow.branch_no || "",
          branch_id: previousRow.branch_id ?? null,
          branch_name: previousRow.branch_name || "",
          cheq_num: nextChequeNum,
          due_date: addMonthsIso(previousRow.due_date, 1),
          amount: Math.min(Number(previousRow.amount || 0), remaining) || remaining,
        }
        const next = [...chequesRef.current.slice(0, lastIndex), nextRow]
        chequesRef.current = next
        pendingChequeFocusRef.current = { row: next.length - 1, col: "amount" }
        onChequesChange(next)
        return
      }

      // مجموع الشيكات المُدخلة يساوي أو يتجاوز مبلغ الشيكات الإجمالي فعلاً — لا يوجد مبلغ متبقٍ
      // يستحق سطراً جديداً (مطابق لـ amountDiff === 0 -> openAccordion فقط بلا إضافة في المرجع).
      const enteredTotalSoFar = chequesRef.current.reduce((sum, r) => sum + Number(r.amount || 0), 0)
      const remainingSoFar = Math.round((Number(form.check_amount || 0) - enteredTotalSoFar) * 100) / 100
      if (remainingSoFar <= 0) {
        messagesRef.current?.show?.([
          { severity: "info", summary: "", detail: tr("تم إدخال كامل مبلغ الشيكات، لا حاجة لسطر إضافي"), life: 3000 },
        ])
        return
      }

      void (async () => {
        let nextChequeNum = ""
        let nextLeafId: number | null = null
        if (lastRow?.bank_account_id) {
          if (isPayment && forceChequeBookLeaf) {
            try {
              const res = await fetch(`/api/cheques-books/leaves?bank_account_id=${lastRow.bank_account_id}`)
              const leaves = res.ok ? await res.json() : []
              // الأداة تُعيد كل الحالات الآن (متوفر/تالف/غير متوفر) — الاقتراح التلقائي هنا يقتصر
              // على المتوفر (status=1) فقط، ولا يقترح ورقة مستخدمة أصلاً في سطر آخر بنفس السند.
              const usedCodes = new Set(chequesRef.current.map((r) => r.cheq_num).filter(Boolean))
              const currentLeafIndex = leaves.findIndex((l: any) => l.cheque_code === lastRow.cheq_num)
              const candidates = currentLeafIndex >= 0 ? leaves.slice(currentLeafIndex + 1) : leaves
              const nextLeaf = candidates.find((l: any) => Number(l.status) === 1 && !usedCodes.has(l.cheque_code))
              if (nextLeaf) {
                nextChequeNum = nextLeaf.cheque_code
                nextLeafId = nextLeaf.id
              }
            } catch (error) {
              console.error("Failed to fetch next cheque leaf", error)
            }
          } else if (lastRow.cheq_num && /^\d+$/.test(lastRow.cheq_num)) {
            nextChequeNum = String(Number(lastRow.cheq_num) + 1).padStart(lastRow.cheq_num.length, "0")
          }
        }

        const enteredTotal = chequesRef.current.reduce((sum, r) => sum + Number(r.amount || 0), 0)
        const remaining = Math.round((Number(form.check_amount || 0) - enteredTotal) * 100) / 100
        const nextAmount = remaining > 0 ? Math.min(Number(lastRow?.amount || remaining), remaining) : null

        const newRow: VoucherChequeRow = {
          ...emptyChequeRow,
          bank_account: lastRow?.bank_account || "",
          bank_account_id: lastRow?.bank_account_id ?? null,
          jary_account_id: lastRow?.jary_account_id ?? null,
          bank_no: lastRow?.bank_no || "",
          bank_id: lastRow?.bank_id ?? null,
          bank_name: lastRow?.bank_name || "",
          branch_no: lastRow?.branch_no || "",
          branch_id: lastRow?.branch_id ?? null,
          branch_name: lastRow?.branch_name || "",
          cheq_num: nextChequeNum,
          cheque_book_cheque_id: nextLeafId,
          due_date: addMonthsIso(lastRow?.due_date, 1),
          amount: nextAmount,
        }
        const next = [...chequesRef.current, newRow]
        chequesRef.current = next
        pendingChequeFocusRef.current = { row: next.length - 1, col: lastRow?.bank_account_id ? "amount" : "bank_account" }
        onChequesChange(next)
      })()
      return
    }

    if (e.keyCode === Util.keyboardKeys.Tab || e.keyCode === Util.keyboardKeys.Enter) {
      e.preventDefault()
      // Force the in-progress cell edit to commit (fires cellEditEnded synchronously) before we
      // read row data or move the selection — otherwise a fast Tab/Enter can move focus away
      // before the typed value round-trips into state, and it appears to "clear" on navigation.
      const control = resolveFlexControl(grid)
      control?.finishEditing?.()
      control?.focus?.()
      // chequesRef.current لا cheques (state) — finishEditing أعلاه يُشغِّل cellEditEnded بشكل
      // متزامن، الذي يُحدّث chequesRef.current فوراً عبر patchChequeRow، لكن state React نفسها
      // (ومنها cheques هنا) لا تتحدّث إلا في الـ render التالي — فقراءة cheques[row] هنا كانت
      // تعطي القيمة القديمة قبل هذا التعديل مباشرة، مسبّبة قرارات خاطئة (فتح بحث غير لازم، حلقة
      // على نفس العمود...) بالذات عند الانتقال فوراً بعد كتابة القيمة دون blur سابق.
      const currentRow = chequesRef.current[row]
      // رقم الحساب فارغ -> افتح نافذة بحث الحسابات البنكية بدلاً من الانتقال (سند الصرف فقط —
      // بحث الحسابات البنكية يخص حساباتنا نحن، وسند القبض يستخدم رقم حساب حر لبنك العميل).
      if (colName === "bank_account") {
        if (isPayment && !currentRow?.bank_account?.trim()) {
          setChequeSearchRow(row)
          setBankAccountSearchOpen(true)
          return
        }
        selectCell(grid, row, "cheq_num")
        return
      }
      // رقم الشيك فارغ وإعداد "عدم السماح بادخال شيكات يدويا" مفعّل -> افتح نافذة بحث دفتر
      // الشيكات (بعد التأكد من اختيار رقم الحساب أولاً) بدلاً من السماح بالكتابة اليدوية.
      if (colName === "cheq_num" && forceChequeBookLeaf) {
        if (!currentRow?.cheq_num?.trim()) {
          if (!currentRow?.bank_account_id) {
            messagesRef.current?.show?.([{ severity: "error", summary: "", detail: tr("يجب تحديد رقم الحساب اولا"), life: 3000 }])
            return
          }
          setChequeSearchRow(row)
          setChequeLeafSearchOpen(true)
          return
        }
        selectCell(grid, row, "bank_no")
        return
      }

      // البنك/الفرع فارغين -> افتح نافذة البحث بدلاً من الانتقال، تماماً كما في onKeyDownGridChecks
      if (colName === "bank_no") {
        if (!currentRow?.bank_no?.trim()) {
          setChequeSearchRow(row)
          setBankSearchOpen(true)
          return
        }
        selectCell(grid, row, "branch_no")
        return
      }
      if (colName === "branch_no") {
        if (!currentRow?.branch_no?.trim()) {
          setChequeSearchRow(row)
          setBranchSearchOpen(true)
          return
        }
        selectCell(grid, row, "due_date")
        return
      }
      // تاريخ الاستحقاق للقراءة فقط ويُضبط عبر زر التقويم فقط
      if (colName === "due_date") {
        if (!currentRow?.due_date) {
          setDueDateRow(row)
          setDueDatePickerOpen(true)
          return
        }
        selectCell(grid, row, "amount")
        return
      }

      // لا تضف سطراً جديداً إلا إذا كان السطر الحالي صالحاً (بحساب/بنك ورقم شيك ومبلغ)
      if (colName === "cheq_owner_name") {
        const validationError = validateChequeRow(currentRow)
        if (validationError) {
          messagesRef.current?.show?.([{ severity: "error", summary: "", detail: validationError, life: 3000 }])
          return
        }
        // اكتمل مبلغ الشيكات (مجموع الشبكة = مبلغ الشيكات) -> الانتقال مباشرة إلى الملاحظة بدل سطر جديد
        const enteredTotal = chequesRef.current.reduce((sum, cheque) => sum + Number(cheque.amount || 0), 0)
        const targetTotal = Number(form.check_amount || 0)
        if (targetTotal > 0 && Math.abs(enteredTotal - targetTotal) < 0.0005) {
          control?.finishEditing?.()
          const noteInput = document.getElementById("vch-note") as HTMLInputElement | null
          noteInput?.focus()
          noteInput?.select()
          return
        }
        // يوجد أصلاً سطر تحت هذا السطر (فارغ أو معبّأ) — الانتقال إليه بدل إضافة سطر فارغ جديد.
        const nextRow = chequesRef.current[row + 1]
        if (nextRow) {
          selectCell(grid, row + 1, "bank_account")
          return
        }
        pendingChequeFocusRef.current = { row: row + 1, col: "bank_account" }
        addChequeRow()
        return
      }

      const idx = CHEQUE_FIELD_ORDER.indexOf(colName)
      if (idx >= 0 && idx < CHEQUE_FIELD_ORDER.length - 1) {
        selectCell(grid, row, CHEQUE_FIELD_ORDER[idx + 1])
      }
    }
  }

  // ---- تفاصيل البطاقة (بطاقة واحدة فقط لكل سند، بمبلغها = بطاقات في الرئيسية) ----
  const card = form.cards?.[0] || emptyCardRow

  const CLEAR_PINPAD: Partial<VoucherCardRow> = { card_entry: null, pinpad_machine_id: null, card_auth_code: null, card_trans_id: null, card_terminal_id: null, card_merchant: null }
  const [pinpadError, setPinpadError] = useState("")
  const patchCard = (patch: Partial<VoucherCardRow>) => {
    onCardsChange([{ ...card, ...patch }])
  }

  // نوع البطاقة يُحمّل فقط من الأنواع التي تطابق عملة السند (form.currency_id)، وليس عملة
  // البطاقة نفسها — عملة البطاقة تابعة (disabled) لنوع البطاقة المختار، وليست مصدر التصفية.
  const cardTypeOptions = useMemo(
    () => cardTypes.filter((t) => form.currency_id == null || Number(t.currency_id) === Number(form.currency_id)),
    [cardTypes, form.currency_id],
  )

  const handleCardTypeChange = (value: number | null) => {
    if (!value) {
      patchCard({ card_type_id: null, card_type_name: "", account_id: null, account_code: "", account_name: "", currency_id: null, ...CLEAR_PINPAD })
      return
    }
    const match = cardTypes.find((t) => t.id === value)
    if (!match) return
    patchCard({
      card_type_id: match.id,
      card_type_name: match.name,
      account_id: match.financial_account_id ?? null,
      currency_id: match.currency_id ?? null,
      ...CLEAR_PINPAD,
    })
  }

  // جهاز الدفع المربوط بنوع البطاقة (credit_cards_types_tbl.pinpad_machine_id) — زر "إرسال للجهاز"
  const cardPinpadType = cardTypes.find((t) => t.id === card.card_type_id)
  const cardPinpadMachine = cardPinpadType?.link_bank_machine ? Number(cardPinpadType.pinpad_machine_id) || 0 : 0
  const cardCurrencyCode = String(currencies.find((c) => Number(c.currency_id ?? c.id) === Number(card.currency_id ?? form.currency_id))?.currency_code || "")

  // عند تغيير عملة السند: تفريغ نوع البطاقة إن لم يعد يطابق العملة الجديدة (القائمة تُصفّى
  // بـ credit_cards_types_tbl.currency_id)، ضبط سعر الصرف (1 لعملة الأساس، وإلا آخر سعر بتاريخ
  // <= تاريخ السند من exchange_rates)، وتحميل الحسابات الافتراضية للمستخدم الحالي لهذه العملة
  // من users_currencies_default_account_tbl.
  const defaultAccountsRequest = useRef(0)
  useEffect(() => () => { defaultAccountsRequest.current += 1 }, [dialogOpen, form.id, user?.id])
  const applyDefaultAccounts = async (currencyId: number | null, branchId: number | null) => {
    const requestId = ++defaultAccountsRequest.current
    const voucherId = latestFormRef.current.id
    let row: any = null
    if (user?.id && currencyId && branchId) {
      try {
        const response = await fetch(`/api/settings/users-currencies-default?user_id=${encodeURIComponent(user.id)}&branch_id=${branchId}`, { cache: "no-store" })
        if (!response.ok) throw new Error(tr("تعذر تحميل الحسابات الافتراضية"))
        const data = await response.json()
        row = Array.isArray(data?.rows) ? data.rows.find((r: any) => Number(r.currency_id) === currencyId) : null
      } catch (error) {
        console.error("Failed to fetch branch account defaults", error)
        if (requestId === defaultAccountsRequest.current) messagesRef.current?.show?.([{ severity: "error", detail: tr("تعذر تحميل الحسابات الافتراضية"), life: 5000 }])
      }
    }
    if (requestId !== defaultAccountsRequest.current || latestFormRef.current.id !== voucherId) return
    const accountId = (value: unknown) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null
    const patch = {
      cash_account_id: accountId(row?.cash_account_id),
      check_account_id: accountId(row?.incoming_checks_account_id),
      credit_card_account_id: accountId(row?.card_account_id),
    }
    if (onFormPatch) onFormPatch(patch)
    else {
      onFormChange("cash_account_id", patch.cash_account_id)
      onFormChange("check_account_id", patch.check_account_id)
      onFormChange("credit_card_account_id", patch.credit_card_account_id)
    }
  }

  const handleBranchChange = (branchId: number) => {
    onFormChange("branch_id", branchId)
    void applyDefaultAccounts(latestFormRef.current.currency_id ?? null, branchId)
  }

  const handleCurrencyChange = async (newCurrencyId: number | null) => {
    const currencyId = newCurrencyId == null ? null : Number(newCurrencyId)
    onFormChange("currency_id", currencyId)

    if (card.card_type_id && !cardTypes.some((t) => t.id === card.card_type_id && Number(t.currency_id) === currencyId)) {
      patchCard({ card_type_id: null, card_type_name: "", account_id: null, account_code: "", account_name: "", currency_id: null })
    }

    if (!currencyId) { await applyDefaultAccounts(null, latestFormRef.current.branch_id ?? null); return }

    await applyDefaultAccounts(currencyId, latestFormRef.current.branch_id ?? null)
    if (latestFormRef.current.currency_id !== currencyId) return

    if (currencyId === baseCurrencyId) {
      onFormChange("rate", 1)
    } else {
      try {
        const query = new URLSearchParams({
          currency_id: String(currencyId),
          date: form.vch_date ? form.vch_date.slice(0, 10) : "",
        })
        const response = await fetch(`/api/exchange-rates/lookup?${query.toString()}`)
        const data = response.ok ? await response.json() : null
        if (latestFormRef.current.currency_id !== currencyId) return
        onFormChange("rate", data?.rate ?? 1)
      } catch (error) {
        console.error("Failed to fetch exchange rate", error)
        onFormChange("rate", 1)
      }
    }

  }

  // ---- ملاحظات ----
  const notes = form.notes || []
  const updateNoteRow = (index: number, value: string) => onNotesChange(notes.map((row, i) => (i === index ? { note: value } : row)))
  const addNoteRow = () => onNotesChange([...notes, { note: "" }])
  const removeNoteRow = (index: number) => onNotesChange(notes.filter((_, i) => i !== index))

  // Ported from QabdVoucher.js's doCalclation: reconciles المبلغ (total) against
  // نقدي/شيكات/بطاقات whenever one of the four is blurred, instead of just leaving them
  // to disagree until save-time validation catches it.
  const doCalculation = (type: "amount" | "cash" | "check" | "credit_card") => {
    // طرح الكسور يترك بقايا (100.3 - 50.1 = 50.199999999999996) فتظهر وتُحفظ
    const round = (value: number) => Math.round(value * 1000) / 1000
    const amount = Number(form.amount || 0)
    const amountCash = Number(form.cash_amount || 0)
    const amountCheck = Number(form.check_amount || 0)
    const amountCreditCard = Number(form.credit_card_amount || 0)

    switch (type) {
      case "amount": {
        const sum = round(amountCash + amountCheck + amountCreditCard)
        if (amount > sum) {
          // Total grew beyond the split — the difference defaults to نقدي.
          const nextCash = round(amount - amountCheck - amountCreditCard)
          onFormChange("cash_amount", nextCash === 0 ? null : nextCash)
        } else if (amount < sum) {
          // Total shrank below the split — absorb the shortfall from نقدي first, then
          // شيكات, then بطاقات (same priority order as the reference implementation).
          let minus = round(amount - sum + amountCash)
          let nextCash = round(amount - amountCheck - amountCreditCard)
          let nextCheck = amountCheck
          let nextCard = amountCreditCard
          if (minus < 0 && nextCash < 0) nextCash = 0
          if (minus < 0) {
            const before = minus
            minus += amountCheck
            nextCheck = round(amountCheck + before)
            if (nextCheck < 0) nextCheck = 0
          }
          if (minus < 0) {
            nextCard = round(amountCreditCard + minus)
            if (nextCard < 0) nextCard = 0
          }
          onFormChange("cash_amount", nextCash === 0 ? null : nextCash)
          onFormChange("check_amount", nextCheck === 0 ? null : nextCheck)
          onFormChange("credit_card_amount", nextCard === 0 ? null : nextCard)
        }
        break
      }
      case "cash": {
        if (amountCash < amount) {
          // نقدي covers only part of the total — the remainder defaults to شيكات.
          const cheqs = Math.max(0, round(amount - amountCash - amountCreditCard))
          onFormChange("check_amount", cheqs === 0 ? null : cheqs)
        } else if (round(amountCash + amountCheck + amountCreditCard) !== amount) {
          onFormChange("amount", round(amountCash + amountCheck + amountCreditCard))
        }
        break
      }
      case "check": {
        const sum = round(amountCash + amountCheck + amountCreditCard)
        if (sum !== amount) {
          if (sum <= amount) {
            // المتبقي يذهب إلى بطاقات؛ سند الصرف لا بطاقات فيه (حقل مخفي يُفرَّغ) فيذهب إلى نقدي
            if (isPayment) onFormChange("cash_amount", round(amount - amountCheck))
            else onFormChange("credit_card_amount", round(amount - amountCash - amountCheck))
          } else {
            // شيكات pushed the split over the total — grow the total to match.
            onFormChange("amount", sum)
          }
        }
        break
      }
      case "credit_card": {
        const sum = round(amountCash + amountCheck + amountCreditCard)
        if (sum !== amount) onFormChange("amount", sum)
        break
      }
    }
  }

  // Enter behaves like Tab across the plain form fields (not the grids or tab buttons,
  // which handle their own Enter logic — see handleJournalKeyDown/handleChequeKeyDown,
  // and AutoCompleteAccount's own Enter-resolves-then-bubbles handling).
  const handleFormEnterAsTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter") return
    const target = event.target as HTMLElement
    if (target.tagName === "TEXTAREA" || target.tagName === "BUTTON") return
    if (target.closest(".wj-flexgrid")) return

    const focusable = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null && !el.closest(".wj-flexgrid"))

    const currentIndex = focusable.indexOf(target)
    if (currentIndex === -1) return
    event.preventDefault()
    focusable[currentIndex + 1]?.focus()
  }

  return (
    <>
      <Dialog
        open={dialogOpen}
        modal={showUnsavedConfirm || showDeleteConfirm || postDialogOpen ? false : undefined}
        // الإغلاق (ESC أو زر X) يمر بالتحقق من التغييرات
        onOpenChange={(open) => (open ? onOpenChange(true) : guardedAction(() => { codeRequestRef.current += 1; onOpenChange(false) }))}
      >
        <DialogContent
          inline={fullscreenEnabled && dialogOpen}
          className="voucher-form voucher-paper flex h-[90dvh] min-h-0 w-full max-w-[1850px] flex-col overflow-hidden p-0"
          hideCloseButton
          dir={appDir()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            keepDialogOpenOnEscape(event, [showUnsavedConfirm, showDeleteConfirm, journalSearchOpen, costCenterOpen, postDialogOpen])
          }}
          onPointerDownCapture={markUserTouched}
          onKeyDownCapture={markUserTouched}
        >
          <button
            type="button"
            aria-label={tr("إغلاق")}
            onClick={() => guardedAction(() => {
              codeRequestRef.current += 1
              onOpenChange(false)
            })}
            className="universal-dialog-close absolute end-[14px] top-[10px] z-[100] inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-slate-900 shadow-lg ring-1 ring-slate-200 transition-opacity hover:opacity-80 focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:ring-offset-2"
          >
            <X className="h-4 w-4" />
          </button>
          {smsOpen && <SmsSendDialog open={smsOpen} onOpenChange={setSmsOpen} docKey={`vch_${form.vch_type}`} documentId={Number(form.id)} />}
          <UniversalToolbar
            currentRecord={currentIndex + 1}
            totalRecords={totalRecords}
            onNew={() => guardedAction(() => onNew?.())}
            onSave={handleRequestSave}
            onDelete={onDelete}
            onClone={onClone}
            onPrint={onPrint}
            onWhatsApp={onPrint ? () => { armVoucherWhatsApp(form.to_account_id); onPrint() } : undefined}
            onSms={form.id > 0 && form.status !== 3 ? () => setSmsOpen(true) : undefined}
            onFirst={() => guardedAction(() => void handleNavigate("first"))}
            onPrevious={() => guardedAction(() => void handleNavigate("previous"))}
            onNext={() => guardedAction(() => void handleNavigate("next"))}
            onLast={() => guardedAction(() => void handleNavigate("last"))}
            isSaving={isSaving}
            isLoading={navLoading}
            isNewRecord={form.id <= 0}
            canSave={canSave && form.status !== 2 && form.status !== 3}
            canDelete={form.id > 0 && form.status !== 3}
            canClone={form.id > 0}
            canPrint={form.id > 0 && form.status !== 3}
            isFirstRecord={isFirstRecord}
            isLastRecord={isLastRecord}
          />

          <div
            className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pb-6 sm:px-6"
            onKeyDown={handleFormEnterAsTab}
          >
            <ProgressSpinner loading={isSaving || navLoading} />

            {/* رأس الورقة: العنوان والرقم والحالة وتوزيع المبلغ في سطر واحد يبقى ظاهراً أثناء الإدخال */}
            <VoucherPaperHead title={title} id={form.id} code={form.vch_code} status={form.status} printed={form.is_printed === 1}
              totals={[...payParts, { label: tr("المبلغ"), value: totalAmount }].map((row) => ({ ...row, value: money(row.value) }))} />
            {isReceipt && <BillsPaymentDialog open={billsPaymentOpen} onOpenChange={setBillsPaymentOpen} voucherId={form.id > 0 ? form.id : null} />}

            <Messages innerRef={messagesRef} />

            <fieldset disabled={isLocked} className="contents">
            {/* تفاصيل السند + تفاصيل العميل */}
            <div className="grid items-start gap-x-9 gap-y-5 @min-[1040px]:grid-cols-2 @min-[1040px]:grid-rows-[auto_1fr]">
              <div className="min-w-0 space-y-3">
                <h3 className="vp-heading">{tr("تفاصيل السند")}</h3>
                <div className="grid gap-3">
                  {/* سطر 1: الفرع · دفتر السندات · رقم السند — سطر 2: تاريخ السند · العملة · سعر الصرف (نفس إرسالية المبيعات).
                      الأعمدة حسب عرض النافذة نفسها (@min = حاوية voucher-paper) لا الشاشة: التقسيم إلى نصفين يجعلها أضيق. */}
                  <div className="grid grid-cols-1 gap-3 @min-[380px]:grid-cols-2 @min-[520px]:grid-cols-3 [&>*]:min-w-0 [&>*]:grid-cols-1">
                    <TransactionBranchField voucherType={form.vch_type} action={form.id ? "update" : "create"} value={form.branch_id} onChange={handleBranchChange} disabled={isLocked} />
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
                          id="vch-code"
                          value={form.vch_code}
                          onFocus={() => { codeAtFocusRef.current = form.vch_code }}
                          onChange={(e) => onFormChange("vch_code", normalizeVoucherCode(e.target.value))}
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
                        onChange={(value) => {
                          onFormChange("vch_date", value)
                          if (!form.manual_date) onFormChange("manual_date", value)
                        }}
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
                        onChange={(e: any) => void handleCurrencyChange(e.value ?? null)}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="vch-rate">{tr("سعر الصرف *")}</Label>
                      <Input
                        id="vch-rate"
                        type="number"
                        value={numberValue(form.rate)}
                        onChange={(e) => onFormChange("rate", e.target.value ? Number(e.target.value) : 1)}
                        disabled={form.currency_id != null && form.currency_id === baseCurrencyId}
                      />
                    </div>
                  </div>
                  <div className="grid gap-3 @min-[480px]:grid-cols-2 [&>*]:min-w-0">
                    <div className="grid gap-1.5">
                      <Label htmlFor="vch-manual-code">{tr("سند يدوي")}</Label>
                      <Input
                        id="vch-manual-code"
                        value={form.manual_voucher}
                        onChange={(e) => onFormChange("manual_voucher", e.target.value)}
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
                  </div>
                </div>
              </div>

              <div className="min-w-0 space-y-3 @min-[1040px]:row-span-2">
                <div className="vp-heading flex flex-wrap items-center justify-between gap-2">
                  <h3>{tr("تفاصيل العميل")}</h3>
                  {isReceipt && (
                    // نفس زر "تسديد الفواتير" في فاتورة المبيعات (unified-sales-delivery.tsx). span بدور زر لا <button>:
                    // البطاقة داخل <fieldset disabled> الذي يُعطّل أزرار السند المرحّل، والتسديد مطلوب للسند المرحّل تحديداً.
                    <Button asChild size="sm" variant="outline" className="!h-6 cursor-pointer gap-1 px-2 text-xs shadow-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50">
                      <span
                        role="button"
                        tabIndex={form.id > 0 ? 0 : -1}
                        aria-disabled={!(form.id > 0)}
                        title={form.id > 0 ? tr("تسديد الفواتير") : tr("احفظ السند أولاً")}
                        onClick={() => { if (form.id > 0) setBillsPaymentOpen(true) }}
                        onKeyDown={(event) => {
                          if ((event.key === "Enter" || event.key === " ") && form.id > 0) {
                            event.preventDefault()
                            event.stopPropagation()
                            setBillsPaymentOpen(true)
                          }
                        }}
                      >
                        <Wallet className="h-3.5 w-3.5 text-emerald-600" />
                        {tr("تسديد الفواتير")}
                      </span>
                    </Button>
                  )}
                </div>
                <div className="grid gap-3">
                  <div className="grid gap-3 @min-[480px]:grid-cols-2 [&>*]:min-w-0">
                    <AutoCompleteAccount voucherCurrencyId={Number(form.currency_id) || null}
                      label={customerLabel}
                      valueMode="id"
                      value={numberValue(form.account_id)}
                      onValueChange={(v) => onFormChange("account_id", v ? Number(v) : null)}
                      onAccountSelect={(account) => {
                        if (!account) return
                        // الاسم يُعبّأ من الحساب فقط إن كان فارغاً أو ما زال الاسم المعبّأ آلياً من حساب سابق — ما كتبه المستخدم يبقى كما هو
                        const currentName = String(form.customer_name || "").trim()
                        if (!currentName || currentName === autoNameRef.current) {
                          onFormChange("customer_name", account.name)
                          autoNameRef.current = account.name
                        }
                        // مطابق لـ setAccount('customer_account') في QabdVoucher.js: يعبّئ to_account
                        // والسطر الأول في شبكة الحسابات بنفس الحساب المختار.
                        onFormChange("to_account_id", account.id)
                        setJournalFirstRowAccount({ id: account.id, code: account.code, name: account.name })
                      }}
                      searchAllowedTypeValues={[2, 3, 4, 5, 6]}
                      showCostCenterButton={false}
                      disabled={isLocked}
                    />
                    <div className="grid gap-1.5">
                      {/* إجباري فقط عند عدم اختيار الحساب */}
                      <Label>{customerNameLabel}{form.account_id ? "" : " *"}</Label>
                      <Input
                        value={form.customer_name}
                        onChange={(e) => onFormChange("customer_name", e.target.value)}
                        maxLength={150}
                      />
                    </div>
                  </div>
                  <div className="grid gap-3 @min-[480px]:grid-cols-2 [&>*]:min-w-0">
                    <AutoCompleteAccount voucherCurrencyId={Number(form.currency_id) || null}
                      label={tr("على حساب *")}
                      valueMode="id"
                      value={numberValue(form.to_account_id)}
                      onValueChange={(v) => onFormChange("to_account_id", v ? Number(v) : null)}
                      onAccountSelect={(account) => account && setJournalFirstRowAccount({ id: account.id, code: account.code, name: account.name })}
                      costCenters={journal[0]?.cost_centers}
                      onCostCentersChange={(selection) => patchJournalRow(0, { cost_centers: selection })}
                      disabled={isLocked}
                    />
                    <AccountBalanceField accountId={form.to_account_id} refreshKey={`${form.id}-${form.status}`} onResult={setPartyBalance} />
                  </div>
                  <div className={isPayment ? "grid gap-2 @min-[480px]:grid-cols-3" : "grid gap-2 @min-[480px]:grid-cols-4"}>
                    <div className="grid gap-1.5">
                      <Label>{tr("المبلغ *")}</Label>
                      <Input
                        type="number"
                        value={numberValue(form.amount)}
                        onKeyDown={blockNonNumericKey}
                        onChange={(e) => onFormChange("amount", e.target.value ? Number(e.target.value) : 0)}
                        {...selectAllProps}
                        onBlur={() => {
                          doCalculation("amount")
                          applyRemainingToFirstRow()
                        }}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{tr("نقدي")}</Label>
                      <Input
                        type="number"
                        value={numberValue(form.cash_amount)}
                        onKeyDown={blockNonNumericKey}
                        onChange={(e) => onFormChange("cash_amount", e.target.value ? Number(e.target.value) : null)}
                        {...selectAllProps}
                        onBlur={() => doCalculation("cash")}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{tr("شيكات")}</Label>
                      <Input
                        type="number"
                        value={numberValue(form.check_amount)}
                        onKeyDown={blockNonNumericKey}
                        onChange={(e) => onFormChange("check_amount", e.target.value ? Number(e.target.value) : null)}
                        {...selectAllProps}
                        onBlur={() => {
                          doCalculation("check")
                          if (Number(form.check_amount || 0) > 0) {
                            setActiveTab("cheques")
                            focusChequeGridCell(0, "bank_account")
                          }
                        }}
                      />
                    </div>
                    {/* بطاقات آخر الحقول — يأخذ ما تبقى بعد النقدي والشيكات */}
                    {!isPayment && (
                      <div className="grid gap-1.5">
                        <Label>{tr("بطاقات")}</Label>
                        <Input
                          type="number"
                          value={numberValue(form.credit_card_amount)}
                          onKeyDown={blockNonNumericKey}
                          onChange={(e) => onFormChange("credit_card_amount", e.target.value ? Number(e.target.value) : null)}
                          {...selectAllProps}
                          onBlur={() => doCalculation("credit_card")}
                        />
                      </div>
                    )}
                    {/* الخصم آخر الحقول (بعد البطاقات) — يُنشئ إشعار دائن على العميل عند الحفظ */}
                    {isReceipt && (
                      <div className="grid gap-1.5 @min-[480px]:col-span-2">
                        <TooltipProvider delayDuration={150}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Label className="flex w-fit cursor-help items-center gap-1">
                                {tr("خصم")}<Info className="h-3.5 w-3.5 text-slate-400" />
                                {form.discount_note_code ? <span className="text-[11px] font-normal text-emerald-700">({tr("إشعار دائن")} {form.discount_note_code})</span> : null}
                              </Label>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="max-w-xs text-start leading-6" dir={appDir()}>
                              {canDiscount
                                ? tr("خصم يُمنح للعميل على هذا السند: عند الحفظ يُنشأ تلقائياً إشعار دائن على العميل بمبلغ الخصم (مدين حساب الخصم المسموح به، دائن العميل). لا يتجاوز مبلغ السند، ويُلغى الإشعار عند حذف الخصم أو إلغاء السند.")
                                : tr("يلزم صلاحية إضافة إشعار دائن لإدخال خصم في سند القبض")}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                        <div className="flex gap-1.5">
                        <Input
                          type="number"
                          min={0}
                          value={numberValue(form.receipt_discount ?? null)}
                          disabled={isLocked || !canDiscount}
                          onKeyDown={blockNonNumericKey}
                          onChange={(e) => onFormChange("receipt_discount" as any, e.target.value ? Number(e.target.value) : null)}
                          {...selectAllProps}
                          onBlur={() => {
                            const discount = Number(form.receipt_discount || 0)
                            const total = Number(form.amount || 0)
                            if (discount < 0 || discount > total) {
                              onFormChange("receipt_discount" as any, null)
                              toast({ variant: "destructive", title: tr("الخصم يجب ألا يتجاوز مبلغ السند") })
                            }
                          }}
                        />
                        <Button type="button" variant="outline" size="sm" className="!h-[34px] shrink-0 whitespace-nowrap px-2 text-xs"
                          disabled={isLocked || !canDiscount || loadingRemaining} onClick={() => void fillRemainingBalance()}
                          title={tr("رصيد العميل المتبقي بعد هذا السند — إن كان موجباً يوضع في الخصم وإلا 0")}>
                          {loadingRemaining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : tr("جلب الرصيد المتبقي")}
                        </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* الملاحظة تحت تفاصيل السند مباشرة على الشاشات العريضة، وتبقى بعد تفاصيل العميل في ترتيب Tab (ومنها ينتقل إلى الشبكة) */}
              <div className="grid min-w-0 gap-1.5 @min-[1040px]:col-start-1 @min-[1040px]:row-start-2 @min-[1040px]:-mt-2">
                <Label htmlFor="vch-note">{tr("الملاحظة")}</Label>
                <Input
                  id="vch-note"
                  className="!max-w-none"
                  value={form.note}
                  onChange={(e) => onFormChange("note", e.target.value)}
                  maxLength={200}
                  onKeyDown={(e) => {
                    if (e.key !== "Tab" && e.key !== "Enter") return
                    e.preventDefault()
                    setActiveTab("journal")
                    waitForGridReady(
                      () => journalGridRef.current,
                      (grid) => {
                        selectCell(grid, 0, "account_code")
                        grid.focus()
                      },
                    )
                  }}
                />
              </div>
            </div>

            {/* Tabs: الشيكات, الرئيسية, تفاصيل البطاقة, الحسابات, ملاحظات, المرفقات */}
            </fieldset>
            <Tabs dir={appDir()} value={activeTab} onValueChange={handleTabChange} className="pt-4">
              <TabsList className={voucherTabListClass}>
                <VoucherTabTrigger value="cheques" icon={Landmark} count={cheques.filter((row: any) => Number(row.amount) > 0).length}>{tr("الشيكات")}</VoucherTabTrigger>
                <VoucherTabTrigger value="main" icon={Wallet}>{tr("افتراضية")}</VoucherTabTrigger>
                {!isPayment && (
                  <VoucherTabTrigger value="card" icon={CreditCard}>{tr("تفاصيل البطاقة")}</VoucherTabTrigger>
                )}
                <VoucherTabTrigger value="journal" icon={BookOpen}>{tr("الحسابات")}</VoucherTabTrigger>
                <VoucherTabTrigger value="notes" icon={MessageSquare} dot={!!String(form.note || "").trim()}>{tr("ملاحظات")}</VoucherTabTrigger>
                <VoucherTabTrigger value="attachments" icon={Paperclip}>{tr("المرفقات")}</VoucherTabTrigger>
              </TabsList>

              {/* الرئيسية */}
              <TabsContent value="main" className="mt-4 min-h-[260px] space-y-4">
                <fieldset disabled={isLocked} className="contents">
                <div className="space-y-4">
                  <h3 className="vp-heading">{tr("الحسابات الافتراضية")}</h3>
                {vanCar && <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">{tr("حساب الصندوق مقفل على صندوق السيارة «{0}»", vanCar.name)}</p>}
                <div className={isPayment ? "grid gap-4 @min-[720px]:grid-cols-2" : "grid gap-4 @min-[720px]:grid-cols-3"}>
                  <AutoCompleteAccount voucherCurrencyId={Number(form.currency_id) || null}
                    label={tr("حساب الصندوق")}
                    valueMode="id"
                    value={numberValue(form.cash_account_id)}
                    onValueChange={(v) => onFormChange("cash_account_id", v ? Number(v) : null)}
                    costCenters={form.cash_account_cost_centers}
                    onCostCentersChange={(selection) => onFormChange("cash_account_cost_centers", selection)}
                    disabled={isLocked || Boolean(vanCar)}
                    requiredTypeValues={[1]}
                  />
                  <AutoCompleteAccount voucherCurrencyId={Number(form.currency_id) || null}
                    label={tr("حساب صندوق الشيكات")}
                    valueMode="id"
                    // سند الصرف: يُعطَّل أمام الإدخال اليدوي لكن يبقى معروضاً — قيمته تُعبَّأ آلياً
                    // (jary_account_id الخاص بالحساب البنكي المختار في شبكة الشيكات) عبر المزامنة أعلاه.
                    value={numberValue(form.check_account_id)}
                    onValueChange={(v) => onFormChange("check_account_id", v ? Number(v) : null)}
                    costCenters={form.check_account_cost_centers}
                    onCostCentersChange={(selection) => onFormChange("check_account_cost_centers", selection)}
                    disabled={isLocked || isPayment}
                    requiredTypeValues={[1]}
                  />
                  {!isPayment && (
                    <AutoCompleteAccount voucherCurrencyId={Number(form.currency_id) || null}
                      label={tr("حساب البطاقات")}
                      valueMode="id"
                      value={numberValue(form.credit_card_account_id)}
                      onValueChange={(v) => onFormChange("credit_card_account_id", v ? Number(v) : null)}
                      costCenters={form.credit_card_account_cost_centers}
                      onCostCentersChange={(selection) => onFormChange("credit_card_account_cost_centers", selection)}
                      disabled={isLocked}
                      requiredTypeValues={[1]}
                    />
                  )}
                </div>
                <div className="grid gap-4 @min-[720px]:grid-cols-2">
                  <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                    <Label>{tr("تصنيف الدفعة")}</Label>
                    <PrimeDropdown
                      value={form.payment_classification_id}
                      options={paymentClassifications}
                      optionLabel="name"
                      optionValue="id"
                      placeholder={tr("اختر")}
                      filter
                      disabled={isLocked}
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      panelStyle={{ zIndex: 10000 }}
                      onChange={(e: any) => onFormChange("payment_classification_id", e.value ?? null)}
                    />
                  </div>
                  <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                    <Label>{tr("مندوب المبيعات")}</Label>
                    <PrimeDropdown
                      value={form.salesman_id}
                      options={salesmen}
                      optionLabel="name"
                      optionValue="id"
                      placeholder={tr("اختر")}
                      filter
                      disabled={isLocked}
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      panelStyle={{ zIndex: 10000 }}
                      onChange={(e: any) => onFormChange("salesman_id", e.value ?? null)}
                    />
                  </div>
                </div>
                </div>
              </fieldset>
              </TabsContent>

              {/* الشيكات */}
              <TabsContent value="cheques" className="mt-4 min-h-[260px]">
                <fieldset disabled={isLocked} className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {isReceipt && (
                    <Button type="button" variant="outline" size="sm" onClick={() => void readChequesFromReader()}
                      title={tr("قراءة الشيكات بجهاز قارئ الشيكات عبر خدمة الكاشير (CashService)")}
                      className={chequeReading ? "border-amber-300 bg-amber-50 text-amber-800" : "border-emerald-300 text-emerald-700 hover:bg-emerald-50"}>
                      {chequeReading ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <ScanLine className="me-1 h-4 w-4" />}
                      {chequeReading
                        ? tr("{0} (إلغاء)", chequeReaderPhase === "connecting" ? "الاتصال بخدمة الكاشير…" : chequeReaderPhase === "launching" ? "تشغيل خدمة الكاشير…" : "بانتظار قارئ الشيكات…")
                        : tr("قراءة الشيكات")}
                    </Button>
                  )}
                  <Button type="button" variant="outline" size="sm" onClick={handleAddChequeClick}>
                    <Plus className="me-1 h-4 w-4" />
                    {tr("إضافة شيك")}
                  </Button>
                </div>
                <div className="voucher-lines-grid receipt-grid-scroll w-full max-w-full">
                  {renderChequeGrid ? (
                    <DataGridView
                      innerRef={chequeGridRef}
                      style={{ height: "240px" }}
                      scheme={chequeScheme}
                      dataSource={chequesCollectionView}
                      idProperty="ser"
                      isReport={isLocked}
                      showContextMenu={false}
                      cellEditEnded={(s: any, e: any) => handleChequeCellEditEnded(s, e)}
                      onKeyDown={(s: any, e: any) => handleChequeKeyDown(s, e)}
                      keyActionEnter="None"
                      dontConvertToCards={true}
                    />
                  ) : (
                    <div className="h-[240px] border border-border" aria-hidden="true" />
                  )}
                </div>
                <div className={`text-sm font-semibold tabular-nums ${chequesTotal === Number(form.check_amount || 0) ? "" : "text-rose-600 dark:text-rose-400"}`}>
                  {tr("إجمالي الشيكات: ")}{chequesTotal.toLocaleString("en-US")}
                </div>
              </fieldset>
              </TabsContent>

              {/* تفاصيل البطاقة — غير متاحة إطلاقاً في سند الصرف */}
              {!isPayment && (
              <TabsContent value="card" className="mt-4 min-h-[260px]">
                <fieldset disabled={isLocked} className="min-w-0 space-y-4">
                <div className="grid gap-3 @min-[720px]:grid-cols-3">
                  <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                    <Label>{tr("نوع البطاقة")}</Label>
                    <PrimeDropdown
                      value={card.card_type_id}
                      options={cardTypeOptions}
                      optionLabel="name"
                      optionValue="id"
                      placeholder={tr("اختر")}
                      filter
                      disabled={isLocked}
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                      panelStyle={{ zIndex: 10000 }}
                      onChange={(e: any) => handleCardTypeChange(e.value ?? null)}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{tr("رقم البطاقة")}</Label>
                    <Input value={card.card_no} readOnly={card.card_entry === "pinpad"} onChange={(e) => patchCard({ card_no: e.target.value })} maxLength={50} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{tr("تاريخ انتهاء البطاقة")}</Label>
                    <Input
                      type="date"
                      value={card.expire_date ? card.expire_date.slice(0, 10) : ""}
                      onChange={(e) => patchCard({ expire_date: e.target.value })}
                    />
                  </div>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label>{tr("المبلغ")}</Label>
                    <Input value={numberValue(form.credit_card_amount)} readOnly disabled />
                  </div>
                  <div className="grid gap-1.5 invoice-currency-dropdown-wrap">
                    <Label>{tr("العملة")}</Label>
                    <NativeSelect
                      value={card.currency_id}
                      options={currencyOptions}
                      optionLabel="label"
                      optionValue="value"
                      placeholder={tr("اختر")}
                      disabled
                      className="invoice-currency-dropdown w-full"
                      panelClassName="invoice-currency-dropdown-panel"
                      appendTo="self"
                    />
                  </div>
                </div>
                {cardPinpadMachine > 0 && (
                  <div className="space-y-2 border-t border-border pt-3">
                    {card.card_entry === "pinpad" ? (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                        <span className="font-bold text-emerald-700">{tr("✓ تمت العملية على جهاز الدفع")}</span>
                        <span>{tr("رقم الموافقة: ")}<b dir="ltr">{card.card_auth_code || "-"}</b></span>
                        {card.card_trans_id && <span>{tr("رقم الحركة: ")}<b dir="ltr">{card.card_trans_id}</b></span>}
                        {card.card_terminal_id && <span>{tr("الجهاز: ")}<b dir="ltr">{card.card_terminal_id}</b></span>}
                        {!isLocked && <button type="button" className="ms-auto text-rose-600 underline" onClick={() => patchCard({ card_no: "", ...CLEAR_PINPAD })}>{tr("إلغاء الربط والإدخال يدوياً")}</button>}
                      </div>
                    ) : (
                      <>
                        <p className="text-xs text-slate-600">{tr("هذه البطاقة مربوطة بجهاز الدفع — اضغط «إرسال للجهاز» ليُرسل مبلغ البطاقات ويمرّر العميل بطاقته، أو أدخل الرقم يدوياً.")}</p>
                        <PinpadPayButton
                          machineId={cardPinpadMachine}
                          amount={Number(form.credit_card_amount || 0)}
                          currency={cardCurrencyCode}
                          batch={form.vch_code || ""}
                          disabled={isLocked}
                          className="max-w-md"
                          onError={(message) => setPinpadError(message)}
                          onSuccess={(result) => {
                            setPinpadError("")
                            patchCard({
                              card_no: result.card_number || result.auth_code, card_entry: "pinpad", pinpad_machine_id: result.machine_id,
                              card_auth_code: result.auth_code, card_trans_id: result.trans_id, card_terminal_id: result.terminal_id, card_merchant: result.merchant,
                            })
                          }}
                        />
                      </>
                    )}
                    {pinpadError && <p role="alert" className="rounded bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700">{pinpadError}</p>}
                  </div>
                )}
              </fieldset>
              </TabsContent>
              )}

              {/* الحسابات */}
              <TabsContent value="journal" className="mt-4 min-h-[260px]">
                <fieldset disabled={isLocked} className="min-w-0 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-500">
                    {tr("تُستخدم عند توزيع مبلغ السند على أكثر من حساب مقابل بدلاً من حقل \"على حساب\" وحده. اختيار حساب يفعّل زر مراكز التكلفة الخاص به.")}
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={handleAddJournalClick}>
                    <Plus className="me-1 h-4 w-4" />
                    {tr("إضافة سطر")}
                  </Button>
                </div>
                <div className="voucher-lines-grid receipt-grid-scroll w-full max-w-full">
                  <DataGridView
                    innerRef={journalGridRef}
                    style={{ height: "240px" }}
                    scheme={journalScheme}
                    dataSource={journalCollectionView}
                    idProperty="ser"
                    isReport={isLocked}
                    showContextMenu={false}
                    cellEditEnded={(s: any, e: any) => handleJournalCellEditEnded(s, e)}
                    onKeyDown={(s: any, e: any) => handleJournalKeyDown(s, e)}
                    keyActionEnter={KeyAction.None}
                    keyActionTab={KeyAction.None}
                    dontConvertToCards={true}
                  />
                </div>
                <div className={`text-sm font-semibold tabular-nums ${journalDiff === 0 ? "" : "text-rose-600 dark:text-rose-400"}`}>
                  {tr("إجمالي الحسابات: ")}{journalTotal.toLocaleString("en-US")}
                  {journalDiff !== 0 && journalTotal > 0 && tr(" — الفرق عن المبلغ الإجمالي: {0}", journalDiff.toLocaleString("en-US"))}
                </div>
              </fieldset>
              </TabsContent>

              {/* ملاحظات */}
              <TabsContent value="notes" className="mt-4 min-h-[260px]">
                <fieldset disabled={isLocked} className="min-w-0 space-y-4">
                <div className="flex items-center justify-end">
                  <Button type="button" variant="outline" size="sm" onClick={addNoteRow}>
                    <ListPlus className="me-1 h-4 w-4" />
                    {tr("إضافة ملاحظة")}
                  </Button>
                </div>
                <div className="space-y-2">
                  {notes.map((row, index) => (
                    <div key={index} className="flex items-start gap-2">
                      <span className="mt-2 w-5 shrink-0 text-center text-xs text-slate-400">{index + 1}</span>
                      <Textarea
                        value={row.note}
                        onChange={(e) => updateNoteRow(index, e.target.value)}
                        maxLength={150}
                        rows={2}
                        className="flex-1"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 w-9 shrink-0 p-0 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                        onClick={() => removeNoteRow(index)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                  {notes.length === 0 && <p className="py-4 text-center text-sm text-slate-400">{tr("لا توجد ملاحظات")}</p>}
                </div>
              </fieldset>
              </TabsContent>

              {/* المرفقات */}
              <TabsContent value="attachments" className="mt-4 min-h-[260px]">
                <fieldset disabled={isLocked} className="min-w-0">
                <AttachmentManager modelName="voucher" recordId={form.id > 0 ? form.id : null} disabled={isLocked} />
              </fieldset>
              </TabsContent>

            </Tabs>

            {/* ذيل الورقة: وضع الحساب ثم توزيع المبلغ حتى المجموع بخط مزدوج */}
            <div className="vp-foot">
              {form.to_account_id && form.status !== 3 && (
                <VoucherAccountStanding balance={partyBalance} isNew={!(form.id > 0)} delta={isPayment ? toAccountShare : -toAccountShare} discount={isReceipt ? Number(form.receipt_discount || 0) : 0}
                  currencyId={form.currency_id} baseCurrencyId={baseCurrencyId} rate={form.rate} />
              )}
              <div>
                <h3 className="vp-heading">{tr("توزيع المبلغ")}</h3>
                {payParts.map((part) => <div key={part.label} className="vp-line"><span>{part.label}</span><span dir="ltr">{money(part.value)}</span></div>)}
                {undistributed !== 0 && <div className="vp-line is-strong is-over"><span>{tr("فرق غير موزّع")}</span><span dir="ltr">{money(undistributed)}</span></div>}
                <div className="vp-total"><span>{tr("المبلغ")}</span><span dir="ltr">{money(totalAmount)}</span></div>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AccountSearchDialog
        open={journalSearchOpen}
        onOpenChange={(open) => {
          setJournalSearchOpen(open)
          if (!open && journalSearchRow !== null) focusGridCell(journalSearchRow, "account_code")
        }}
        accounts={accountsList}
        onSelect={(account) => {
          if (journalSearchRow !== null && checkAccountCurrencyCompatibility(account)) {
            patchJournalRow(journalSearchRow, { account_id: account.id, account_code: account.code, account_name: account.name })
            if (journalSearchRow === 0) onFormChange("to_account_id", account.id)
          }
        }}
      />

      <AccountCostCenters
        open={costCenterOpen}
        onOpenChange={(open) => {
          setCostCenterOpen(open)
          if (!open && journalSearchRow !== null) focusGridCell(journalSearchRow, "account_code")
        }}
        account={costCenterAccount}
        value={journalSearchRow !== null ? journal[journalSearchRow]?.cost_centers : undefined}
        onChange={(selection) => {
          if (journalSearchRow !== null) patchJournalRow(journalSearchRow, { cost_centers: selection })
        }}
      />

      <Dialog open={!!chequeImage} onOpenChange={(open) => { if (!open) setChequeImage(null) }}>
        <DialogContent dir={appDir()} className="max-w-4xl">
          <DialogHeader><DialogTitle>{chequeImage?.title}</DialogTitle></DialogHeader>
          {chequeImage?.loading ? (
            <div className="flex h-48 items-center justify-center text-sm text-muted-foreground"><Loader2 className="me-2 h-5 w-5 animate-spin" />{tr("جاري تحميل الصورة…")}</div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {([["وجه الشيك", chequeImage?.front], ["ظهر الشيك", chequeImage?.back]] as const).map(([label, image]) => (
                <div key={label} className="space-y-1.5">
                  <p className="text-sm font-semibold text-slate-600">{label}</p>
                  {image
                    ? <img src={chequeImageSrc(image)} alt={label} className="w-full rounded-lg border bg-white object-contain" />
                    : <div className="flex h-40 items-center justify-center rounded-lg border border-dashed text-xs text-slate-400">{tr("لا توجد صورة")}</div>}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <BanksSearch
        open={bankSearchOpen}
        onOpenChange={setBankSearchOpen}
        banks={banks as BankSearchRecord[]}
        onSelect={(bank) => {
          if (chequeSearchRow !== null) {
            const row = chequeSearchRow
            patchChequeRow(row, {
              bank_id: bank.id,
              bank_no: bank.bank_code || "",
              bank_name: bank.bank_name,
              branch_id: null,
              branch_no: "",
              branch_name: "",
            } as any)
            pendingChequeFocusRef.current = { row, col: "branch_no" }
          }
          setBankSearchOpen(false)
        }}
      />

      <BranchesSearch
        open={branchSearchOpen}
        onOpenChange={setBranchSearchOpen}
        branches={branches as BranchSearchRecord[]}
        bankId={chequeSearchRow !== null ? cheques[chequeSearchRow]?.bank_id : null}
        onSelect={(branch) => {
          if (chequeSearchRow !== null) {
            const row = chequeSearchRow
            patchChequeRow(row, {
              branch_id: branch.id,
              branch_no: branch.branch_code || "",
              branch_name: branch.branch_name,
            } as any)
            pendingChequeFocusRef.current = { row, col: "due_date" }
          }
          setBranchSearchOpen(false)
        }}
      />

      <BankAccountsSearch
        open={bankAccountSearchOpen}
        onOpenChange={setBankAccountSearchOpen}
        bankAccounts={bankAccounts}
        currencyId={form.currency_id}
        onSelect={(account) => {
          if (chequeSearchRow !== null) {
            const row = chequeSearchRow
            const currentRow = chequesRef.current[row]
            const changedAccount = currentRow?.bank_account_id !== account.id
            patchChequeRow(row, {
              bank_account: account.code,
              bank_account_id: account.id,
              ...resolveBankBranchFromAccount(account),
              ...(changedAccount ? { cheq_num: "", cheque_book_cheque_id: null } : {}),
            } as any)
            pendingChequeFocusRef.current = { row, col: "cheq_num" }
          }
          setBankAccountSearchOpen(false)
        }}
      />

      <ChequeBookLeafSearch
        open={chequeLeafSearchOpen}
        onOpenChange={setChequeLeafSearchOpen}
        bankAccountId={chequeSearchRow !== null ? cheques[chequeSearchRow]?.bank_account_id ?? null : null}
        excludeCodes={cheques
          .filter((_, i) => i !== chequeSearchRow)
          .map((r) => r.cheq_num)
          .filter(Boolean)}
        onSelect={(leaf) => {
          if (chequeSearchRow !== null) {
            const row = chequeSearchRow
            patchChequeRow(row, { cheq_num: leaf.cheque_code, cheque_book_cheque_id: leaf.id } as any)
            pendingChequeFocusRef.current = { row, col: "bank_no" }
          }
          setChequeLeafSearchOpen(false)
        }}
      />

      <DatePickerDialog
        open={dueDatePickerOpen}
        onOpenChange={setDueDatePickerOpen}
        value={dueDateRow !== null ? cheques[dueDateRow]?.due_date : null}
        title={tr("تاريخ استحقاق الشيك")}
        onSelect={(isoDate) => {
          if (dueDateRow !== null) {
            const row = dueDateRow
            patchChequeRow(row, { due_date: isoDate })
            pendingChequeFocusRef.current = { row, col: "amount" }
          }
        }}
      />

      <ConfirmDialogYesNo
        useAppDialog
        title={tr("تأكيد حذف {0}", title)}
        visible={showDeleteConfirm}
        message={isPosted ? tr("السند معتمد هل تريد الغاؤه منطقياً؟") : tr("هل تريد حذف هذا {0}؟", title)}
        onConfirm={onConfirmDelete}
        onCancel={onCancelDelete}
      />

      <VoucherSearchDialog
        open={voucherSearchOpen}
        onOpenChange={setVoucherSearchOpen}
        vchType={Number(form.vch_type)}
        title={isReceipt ? tr("سندات القبض") : tr("سندات الصرف")}
        accountLabel={customerLabel}
        onSelect={(voucherId) => void openSearchedVoucher(voucherId)}
      />
      <ConfirmDialogYesNo
        useAppDialog
        title={tr("حفظ التغييرات")}
        visible={showUnsavedConfirm}
        message={tr("تم تعديل البيانات، هل تريد الحفظ؟")}
        showBack
        onConfirm={() => {
          setShowUnsavedConfirm(false)
          pendingActionRef.current = null
          onSave("save")
        }}
        onCancel={() => {
          setShowUnsavedConfirm(false)
          const action = pendingActionRef.current
          pendingActionRef.current = null
          action?.()
        }}
        onBack={() => setShowUnsavedConfirm(false)}
      />

      <PostVoucherDialog
        visible={postDialogOpen}
        isSaving={isSaving}
        onSelect={(action) => {
          setPostDialogOpen(false)
          onSave(action)
        }}
        onCancel={() => setPostDialogOpen(false)}
      />
    </>
  )
}
