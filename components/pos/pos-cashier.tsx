"use client"

import { addonsPriceDelta } from "@/lib/attribute-prices"
import { effectiveDiscountPercent, roundedPercentDiscount } from "@/lib/discount-rounding"
import { tr, appDir } from "@/lib/i18n"
import { smartWordsMatch, vocabularyOf } from "@/lib/arabic-search"
import { CameraBarcodeScanner, useNoAutoKeyboard } from "./camera-barcode-scanner"
import { confirmYesNo, showAlert } from "@/components/ui/confirm-host"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { useFileAccess } from "@/components/auth/use-file-access"
import { repricePosCart } from "@/lib/pos-customer-prices"
import { applyPosCampaigns, type PosCampaign, type PosCampaignLine, type PosCampaignUsage } from "@/lib/pos-campaigns"

import "./pos-workspace.css"
import PrimeDropdown from "@/components/common/FocusDropdown"
import { posCartLineKey } from "@/lib/pos-cart"
import { addonsKey, groupPrintLines } from "@/lib/print-grouping"
import { validatePosAccounts } from "@/lib/pos-account-validation"
import { isScaleProduct, resolvePosBarcode } from "@/lib/scale-barcode"
import {PosDiscountDialog,PosItemDiscountDialog} from "./pos-discount-dialog"
import {PosPartyPicker,PosPartyButton,type PosParty} from "./pos-party-picker"
import {PosStartSessionDialog} from "./pos-start-session-dialog"
import {PosHandoverDialog} from "./pos-handover-dialog"
import {PosPaymentDetailsDialog,type PaymentDetail} from "./pos-payment-details-dialog"
import {PosOnlineOrdersButton,onlineOrderNote,type OnlineOrder} from "@/components/pos/pos-online-orders"
import {LoyaltyMemberDialog,loyaltyRedeemCap,useLoyaltyConfig,type LoyaltyMemberInfo} from "@/components/loyalty/loyalty-member-dialog"
import {PosInvoiceHistoryDialog,type PosInvoice} from "./pos-invoice-history-dialog"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import {loadVoucherPrintSettings,printVoucherWithSettings} from "@/lib/voucher-print/print"
import type {PrintDocument} from "@/lib/voucher-print/document"
import { playPosBeep } from "@/lib/pos-beeps"
import {PosReturnFromInvoiceDialog,type ReturnSourceInvoice,type SelectedReturnItem} from "./pos-return-from-invoice-dialog"

import {useCallback,useEffect,useMemo,useRef,useState} from "react"
import {PackagePlus,Crown,Camera,Sparkles,ArrowDownToLine,ArrowUpFromLine,ArrowLeft,Banknote,Barcode,Bookmark,ChevronLeft,ChevronRight,ChevronsLeft,ChevronsRight,Clock3,CreditCard,FolderOpen,Gift,HandCoins,HeartHandshake,History,Minus,PackageOpen,Pencil,Percent,BadgePercent,Plus,Printer,RefreshCw,RotateCcw,Save,Search,ShoppingBag,ShoppingCart,StickyNote,Trash2,UserRound,WalletCards,Warehouse,Wifi,WifiOff,X,Tags} from "lucide-react"
import {useAuth} from "@/components/auth/auth-context"
import {Button} from "@/components/ui/button"
import {Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle} from "@/components/ui/dialog"
import {Input} from "@/components/ui/input"
import {Label} from "@/components/ui/label"
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from "@/components/ui/select"
import {cn} from "@/lib/utils"
import {useToast} from "@/hooks/use-toast"
import {POS_RESUME_KEY,markPosResume,currentPosTenantKey,custodyOfflineMessage,listPosSales,loadPosCatalog,markPosSaleFailed,queuePosSale,removePosSale,savePosCatalog,type PosQueuedSale} from "@/lib/pos-offline"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { logVoucherAudit } from "@/lib/audit-client"
import { isMobilePrintDevice, printPosReceipt, receiptHtml, receiptLoyaltyFrom, type PosReceiptLoyalty } from "@/lib/pos-receipt-print"
import { PosPrintPreview } from "./pos-print-preview"
import { AddonsDialog, addonsText, ExtrasWizard, EXTRAS_GROUP, isExtraAddon, type Addon, type AddonGroup, type ExtraChoice, type RestaurantExtra } from "@/components/restaurant/restaurant-dialogs"
import { PosTobaccoDialog } from "@/components/pos/pos-tobacco-dialog"
import { PosThemeDialog } from "@/components/pos/pos-theme-dialog"
import { groupLetter, initials, solidTone, toneFor } from "@/lib/group-tones"
import { buildGroupTree, useGroupMenu, type ItemGroupRow } from "@/lib/group-tree"
import { DEFAULT_POS_THEME, applyPosThemeVars, cachePosTheme, readCachedPosTheme, sanitizePosTheme, type PosTheme } from "@/lib/pos-theme"
import { Palette, Mic, MicOff } from "lucide-react"
import { useVoiceSearch } from "@/lib/use-voice-search"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { printCustodyHandover } from "@/lib/pos-custody-print"
import { ensurePermissionBefore, setApprovalScopeProvider, storedPermissionGranted } from "@/lib/permission-approval-client"
import { POS_CASHIER_PERMISSIONS, type PosCashierPermission } from "@/lib/transaction-permission-definitions"

type BarcodeOption={barcode:string;price:number;unitId:number|null;unitName:string}
type Product={/** مادة خام أو مجموعته «اظهار في نقاط البيع» = لا: لا يُعرض للبيع، ويبقى متاحاً كصنف تابع وفي الفواتير المحفوظة */saleHidden?:boolean;addonGroups?:AddonGroup[];/** اضافات المطعم (تعريف الصنف) — نفس معالج المطعم في الكاشير */extras?:RestaurantExtra[];relatedMode?:number;relatedIds?:number[];/** كمية ووحدة كل تابع لكل 1 من الصنف */relatedItems?:{id:number;quantity:number;unitId:number|null}[];unitPrices?:{unitId:number|null;price:number;unitName?:string}[];soldUsingScale:boolean;id:number;code:string;name:string;barcode:string;price:number;unitId:number|null;unitName:string;accountId:number|null;returnAccountId:number|null;category:string;groupId?:number|null;groupPrinter?:string;itemPrinter?:string;image?:string;available:number;barcodeOptions:BarcodeOption[]}
type CartLine=Product&{addons?:Addon[];note?:string;quantity:number;discount:number;gift:boolean;lineId?:string;campaign_discount?:number;campaign_id?:number|null;returnSalesInvoiceId?:number;quantityAdjusted?:boolean}
type Customer={pricecategory?:number;id:number;name:string;code?:string;mobile1?:string;address?:string;accountId:number|null}
type Point=Record<string,any>&{id:number;name:string;code:string;warehouse_name:string;currency_name:string;currency_code:string}
type Session=Record<string,any>&{id:number;expected_cash:number;opening_cash:number;payments?:any[];movements?:any[]}
type Currency={currency_id:number;currency_code:string;currency_name:string;rate_to_point:number;exchange_rate:number}
// تفضيل عرض الكاشير على الجهاز: إخفاء الأصناف كاملة / شريط التصنيفات
const POS_CATALOG_HIDDEN_KEY="pos:catalog-hidden",POS_CATEGORIES_HIDDEN_KEY="pos:categories-hidden"
type Catalog={/** شجرة مجموعات الأصناف */itemGroups?:ItemGroupRow[];point:Point|null;taxRate:number;allowNegativeStock?:boolean;receiptSettings:Record<string,string>;products:Product[];customers:Customer[];salesmen?:PosParty[];currencies:Currency[];banks:PosParty[];bankBranches:(PosParty&{bank_id?:number})[];cardTypes:(PosParty&{currency_id:number;pinpadMachineId?:number|null})[];campaigns?:PosCampaign[];campaignUsage?:PosCampaignUsage;session:Session|null}
type PaymentKey="cash"|"card"|"cheque"|"account"|"gift_card"|"aid_voucher"|"loyalty_points"
type Payment=PaymentDetail
type Receipt={code:string;total:number;pending:boolean;lines:CartLine[];mode:"sale"|"return"|"gift";date:string;customerName:string;customerPhone?:string;customerAddress?:string;note:string;subtotal:number;itemDiscount:number;invoiceDiscount:number;tax:number;payments:Payment[];refundAmount:number;currencyCode:string;pointName:string;loyalty?:PosReceiptLoyalty}|null
const EMPTY:Catalog={point:null,taxRate:0,receiptSettings:{},products:[],customers:[],currencies:[],banks:[],bankBranches:[],cardTypes:[],campaigns:[],campaignUsage:{},session:null}
const round=(n:number)=>Math.round(n*100)/100
const localDate=(date=new Date())=>{const pad=(value:number)=>String(value).padStart(2,"0");return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`}
const localDateTime=(date=new Date())=>{const pad=(value:number)=>String(value).padStart(2,"0");return `${localDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`}
const today=()=>localDate()
const makeId=()=>globalThis.crypto?.randomUUID?.()||`pos-${Date.now()}-${Math.random().toString(16).slice(2)}`
const paymentLabels:Record<PaymentKey,string>={cash:tr("نقدي"),card:tr("بطاقة"),cheque:tr("شيك"),account:tr("على الحساب"),gift_card:tr("بطاقة هدية"),aid_voucher:tr("قسيمة مساعدة"),loyalty_points:tr("النقاط الذهبية")}
const paymentIcons:Record<PaymentKey,any>={cash:Banknote,card:CreditCard,cheque:WalletCards,account:UserRound,gift_card:Gift,aid_voucher:HeartHandshake,loyalty_points:Crown}
const errorText=(d:any,f:string)=>String(d?.error||d?.message||f)
/** خصائص وإضافات سطر فاتورة محفوظة: الجزء الأول من ملاحظة السطر — لصنف له خصائص مختارة أو إضافات فقط (وإلا فالملاحظة ملاحظة عادية) */
function savedLineAddons(item:any,product?:Product):Addon[]{const chosen=Object.keys(item?.selected_attributes||{}).length>0||Boolean((product as any)?.extras?.length),text=chosen?String(item?.note||"").split(" — ")[0].trim():"";return text?[{group:"",value:text}]:[]}
function posLineAttributes(line:{addons?:Addon[];note?:string}){const selected:Record<string,string>={};for(const addon of line.addons||[])if(addon.group&&!selected[addon.group])selected[addon.group]=addon.value;const note=[addonsText(line.addons),String(line.note||"").trim()].filter(Boolean).join(" — ");return {...(Object.keys(selected).length?{selected_attributes:selected}:{}),...(note?{note:note.slice(0,500)}:{})}}

export default function PosCashier(){
  const workspaceTabActive = useWorkspaceTabActive()
  // زر «صنف جديد»: لمن يملك صلاحية إضافة الأصناف — يفتح شاشة الأصناف على سجل جديد في تبويب مستقل (الكاشير يبقى كما هو)
  const canCreateItem = useFileAccess("items")("create")
  const openNewItem = () => window.open("/?section=products&new=1", "_blank", "noopener,noreferrer")
 const {user,activeBranchId}=useAuth(),{toast}=useToast(),baseKey=useMemo(()=>currentPosTenantKey(user?.id),[user?.id]),searchRef=useRef<HTMLInputElement>(null),categoriesRef=useRef<HTMLDivElement>(null),syncingRef=useRef(false),focusBarcodeAfterSaveRef=useRef(false)
 const [restoredWorkspace,setRestoredWorkspace]=useState<string|null>(null)
 // معاينة طباعة الفاتورة على الجوال (نفس التبويب) + لوحة الجوال المعروضة (الأصناف/السلة)
 const [printPreview,setPrintPreview]=useState<{title:string;html:string}|null>(null)
 const [addonsLineKey,setAddonsLineKey]=useState<string|null>(null)
 // صنف له «المتغيرات والخصائص» ينتظر اختيار قيمه قبل إضافته
 const [attrPick,setAttrPick]=useState<{p:Product;quantity:number}|null>(null)
 // «اضافات المطعم» بعد الخصائص (أو مباشرة): السطر بسعره + أسعار الاختيارات، والاختيارات تُطبع تحت الصنف
 const [extrasPick,setExtrasPick]=useState<{p:Product;quantity:number;addons:Addon[];note:string;price:number}|null>(null)
 // عهدة الدخان (components/pos/pos-tobacco-dialog.tsx): استلام بعد فتح العهدة، وتسليم قبل تسليم النقد
 // أسطر عهدة الدخان المسلَّمة في هذه الوردية — تُطبع في إيصال تسليم العهدة
 const tobaccoHandoverRef=useRef<any[]>([])
 const [tobacco,setTobacco]=useState<{mode:"open"|"handover";resume?:()=>void;cancel?:()=>void}|null>(null)
 const tobaccoStatus=async(id:number)=>{try{const r=await fetch(`/api/pos/tobacco?point_id=${id}`,{cache:"no-store"});return r.ok?await r.json():null}catch{return null}}
 // قبل فتح نافذة إجراء أو تنفيذه: صلاحية غير ممنوحة ⇐ نافذة "لا يوجد لديك صلاحية" ورمز التفعيل أولاً (lib/permission-approval-client.ts)
 const ensurePosPermission=(key:PosCashierPermission,context?:{max_percent:number})=>ensurePermissionBefore({scope:"pos",key,name:POS_CASHIER_PERMISSIONS[key],context},storedPermissionGranted(user?.id,activeBranchId||(user as any)?.branchId,POS_CASHIER_PERMISSIONS[key]))
 const openCustodyDialog=async()=>{if(await ensurePosPermission(catalog.session?"handover":"receiveHandover"))setCustodyOpen(true)}
 // تبويب "إغلاق الوردية": إن كانت عهدة الدخان مفتوحة تظهر نافذة تسليمها أولاً (نافذة العهدة تُخفى مؤقتاً)؛
 // بعد التسليم يعود تبويب الإغلاق، والإلغاء يعيد تبويب تسليم العهدة — لا إغلاق للوردية قبل تسليم الدخان (والخادم يرفضه أيضاً)
 const changeCustodyAction=async(action:string)=>{setCustodyAction(action);setCustodyAmount(0);setMovementAmounts({});if(action!=="close"||!session||!point?.tobacco_custody||!pointId)return;const status=await tobaccoStatus(pointId);if(status?.enabled&&status.opened&&!status.handed_over){setCustodyOpen(false);setTobacco({mode:"handover",resume:()=>{setCustodyAction("close");setCustodyOpen(true)},cancel:()=>{setCustodyAction("handover");setCustodyOpen(true)}})}}
 const [mobilePane,setMobilePane]=useState<"catalog"|"cart">("cart")
 // إخفاء/إظهار الأصناف وتصنيفاتها — يُحفظ على الجهاز ويُستعاد عند فتح الكاشير مجدداً (تتسع الفاتورة الحالية عند الإخفاء)
 // زر واحد يخفي/يظهر الأصناف والتصنيفات معاً (شريط التصنيفات داخل لوحة الأصناف) ويُحفظ الاختيار على الجهاز
 const [catalogHidden,setCatalogHidden]=useState(false)
 useEffect(()=>{try{setCatalogHidden(localStorage.getItem(POS_CATALOG_HIDDEN_KEY)==="1");localStorage.removeItem(POS_CATEGORIES_HIDDEN_KEY)}catch{}},[])
 const toggleCatalog=()=>setCatalogHidden(value=>{const next=!value;try{localStorage.setItem(POS_CATALOG_HIDDEN_KEY,next?"1":"0")}catch{};return next})
 const selectedPointRef=useRef<number|null>(null),initialPointResolutionRef=useRef(false)
 const [points,setPoints]=useState<Point[]>([]),[pointId,setPointId]=useState<number|null>(null),[catalog,setCatalog]=useState<Catalog>(EMPTY),[cart,setCart]=useState<CartLine[]>([]),[query,setQuery]=useState(""),[barcodeQuery,setBarcodeQuery]=useState(""),[category,setCategory]=useState("all"),[customerId,setCustomerId]=useState<number|null>(null),[mode,setMode]=useState<"sale"|"return"|"gift">("sale"),[note,setNote]=useState("")
 // بحث صوتي باسم الصنف (lib/use-voice-search.ts — نفس زر المطعم): النص المنطوق يملأ حقل البحث كالكتابة
 const voice=useVoiceSearch(text=>setQuery(text),message=>toast({title:tr(message),variant:"destructive"}),()=>vocabularyOf(catalog.products,(p:any)=>String(p.name||"")))
 const [online,setOnline]=useState(true),[loading,setLoading]=useState(true),[syncing,setSyncing]=useState(false),[pendingCount,setPendingCount]=useState(0),[message,setMessage]=useState<{type:"success"|"error"|"info";text:string}|null>(null),[receipt,setReceipt]=useState<Receipt>(null)
 const [checkoutOpen,setCheckoutOpen]=useState(false),[payments,setPayments]=useState<Payment[]>([]),[cashTendered,setCashTendered]=useState(0),[saving,setSaving]=useState(false),[custodyOpen,setCustodyOpen]=useState(false),[custodyAction,setCustodyAction]=useState("open"),[custodyAmount,setCustodyAmount]=useState(0),[custodyNote,setCustodyNote]=useState(""),[pendingHandovers,setPendingHandovers]=useState<any[]>([]),[discountOpen,setDiscountOpen]=useState(false),[discountValue,setDiscountValue]=useState(0),[noteOpen,setNoteOpen]=useState(false),[historyOpen,setHistoryOpen]=useState(false),[historyRows,setHistoryRows]=useState<any[]>([]),[historyQuery,setHistoryQuery]=useState(""),[draftNoteOpen,setDraftNoteOpen]=useState(false),[draftNote,setDraftNote]=useState(""),[draftNoteError,setDraftNoteError]=useState(""),[draftQuery,setDraftQuery]=useState("")
  // بطاقة الخصم المطبّقة (تُجلب تلقائياً عند اختيار العميل أو برقم البطاقة) — الخادم يُعيد فحص شروطها عند الحفظ
  const [discountCard,setDiscountCard]=useState<any>(null),[cardOpen,setCardOpen]=useState(false),[cardNumberInput,setCardNumberInput]=useState(""),[cardBusy,setCardBusy]=useState(false),[cardError,setCardError]=useState("")
 const custodyAmountsEditedRef=useRef(false)
 const [custodyAmounts,setCustodyAmounts]=useState<Record<number,number>>({})
 const [historyScope,setHistoryScope]=useState<"shift"|"all">("shift"),[historySelected,setHistorySelected]=useState<PosInvoice|null>(null),[historyLoading,setHistoryLoading]=useState(false),[historyDeleting,setHistoryDeleting]=useState(false),[historyError,setHistoryError]=useState(""),[editingInvoiceId,setEditingInvoiceId]=useState<number|null>(null)
 const [editingDraftId,setEditingDraftId]=useState<number|null>(null)
 const [returnChoiceOpen,setReturnChoiceOpen]=useState(false),[returnSourceOpen,setReturnSourceOpen]=useState(false),[returnSourceInvoices,setReturnSourceInvoices]=useState<ReturnSourceInvoice[]>([]),[returnSourceQuery,setReturnSourceQuery]=useState(""),[returnSourceLoading,setReturnSourceLoading]=useState(false),[returnSourceLoadingItems,setReturnSourceLoadingItems]=useState(false),[returnSourceError,setReturnSourceError]=useState(""),[returnSourceInvoice,setReturnSourceInvoice]=useState<ReturnSourceInvoice|null>(null)
 const [draftOpen,setDraftOpen]=useState(false),[draftRows,setDraftRows]=useState<any[]>([]),[draftLoading,setDraftLoading]=useState(false),[draftError,setDraftError]=useState(""),[draftSaving,setDraftSaving]=useState(false)
 const [custodyCurrencyId,setCustodyCurrencyId]=useState<number|null>(null)
 const [movementAmounts,setMovementAmounts]=useState<Record<number,number>>({})
 const [activePointShift,setActivePointShift]=useState<{id:number;shift_guid?:string;user_name?:string}|null>(null)
 const [cashCurrencyAmounts,setCashCurrencyAmounts]=useState<Record<number,number>>({})
 const [posCampaigns,setPosCampaigns]=useState<PosCampaign[]>([])
 const [checkoutError,setCheckoutError]=useState("")
 const [custodyError,setCustodyError]=useState("")
 const [selectedLineId,setSelectedLineId]=useState<string|null>(null),[quantityEntry,setQuantityEntry]=useState("")
 // الكاشير يرى دائماً آخر صنف أضافه: السطر المحدد (الجديد أو الذي زادت كميته) يُمرَّر إليه داخل السلة
 const cartRef=useRef<HTMLDivElement>(null)
  // رسالة الحالة (تم حفظ الفاتورة…) تختفي وحدها: النجاح/المعلومات بعد 4 ث والخطأ بعد 8 ث
  // مظهر الكاشير للمستخدم (lib/pos-theme.ts): نسخة الجهاز فوراً ثم المحفوظ على الخادم؛ الألوان على :root وتُزال عند الخروج
  const [posTheme,setPosTheme]=useState<PosTheme>(DEFAULT_POS_THEME),[themeOpen,setThemeOpen]=useState(false)
  useEffect(()=>{setPosTheme(readCachedPosTheme());let alive=true;void fetch("/api/settings/pos-theme",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(body=>{if(!alive||!body?.theme)return;const theme=sanitizePosTheme(body.theme);cachePosTheme(theme);setPosTheme(theme)}).catch(()=>{});return()=>{alive=false}},[])
  useEffect(()=>{applyPosThemeVars(posTheme)},[posTheme])
  useEffect(()=>()=>applyPosThemeVars(null),[])
  useEffect(()=>{if(!message)return;const timer=window.setTimeout(()=>setMessage(null),message.type==="error"?8000:4000);return()=>window.clearTimeout(timer)},[message])
 useEffect(()=>{if(!selectedLineId)return;const frame=requestAnimationFrame(()=>{const row=[...(cartRef.current?.querySelectorAll<HTMLElement>("[data-line-key]")||[])].find(element=>element.dataset.lineKey===selectedLineId);row?.scrollIntoView({block:"nearest",behavior:"smooth"})});return()=>cancelAnimationFrame(frame)},[selectedLineId,cart])
 const [itemDiscountId,setItemDiscountId]=useState<string|null>(null)
 const [visibleLimit,setVisibleLimit]=useState(180)
 const applyQuantity=()=>{const quantity=Number(quantityEntry);if(!Number.isFinite(quantity)||quantity<=0)return;setCart(lines=>lines.map(line=>posCartLineKey(line)===selectedLineId?{...line,quantity,quantityAdjusted:true}:line))}
 const [noPoints,setNoPoints]=useState(false),[licenseBlocked,setLicenseBlocked]=useState("")
 const [pointChooserOpen,setPointChooserOpen]=useState(false),[pointChooserBusy,setPointChooserBusy]=useState(false),[pointChooserError,setPointChooserError]=useState("")
 const [partyPicker,setPartyPicker]=useState<"customer"|"salesman"|null>(null),[salesmanId,setSalesmanId]=useState<number|null>(null)
 const [customerProducts,setCustomerProducts]=useState<Product[]|null>(null)
 const [pendingCustomer,setPendingCustomer]=useState<Customer|null>(null)
 const [pricingBusy,setPricingBusy]=useState(false)
 const [customerPriceError,setCustomerPriceError]=useState("")
 const pricingRequestRef=useRef(0)
 const productsForSale=useMemo(()=>(customerProducts??catalog.products).filter(product=>!product.saleHidden),[customerProducts,catalog.products])
 const hiddenProductIds=useMemo(()=>new Set(catalog.products.filter(product=>product.saleHidden).map(product=>product.id)),[catalog.products])
 const point=catalog.point,session=catalog.session
 // رمز تفعيل الصلاحية (lib/permission-approval-client.ts) يُرسل لايميلي مدير النظام والمسؤول على نقطة البيع الحالية
 useEffect(()=>setApprovalScopeProvider("pos",()=>Number(point?.id||pointId)||null),[point?.id,pointId])
 // الكاشير يستمر بعد إغلاق التبويب/المتصفح أو إعادة تشغيل الجهاز (أي نقطة بوردية مفتوحة، لا فقط "العمل دون اتصال"):
 //  • بيانات الدخول تُنسخ إلى localStorage (تبقى بعد الإغلاق) — تسجيل الخروج العادي يمسحها كالمعتاد
 //  • مهلة الـ24 ساعة لجلسة الواجهة تتجدّد أثناء العمل متصلاً (الخادم أكّد صلاحية الجلسة) بدل أن تُحسب من وقت الدخول
 //  • POS_RESUME_KEY: فتح الكاشير تلقائياً عند بدء النظام إن أُغلق المتصفح وهو مفتوح (تُمسح عند مغادرة الكاشير بإرادة المستخدم)
 useEffect(()=>{
  if(!session?.id)return
  const persist=()=>{
   if(navigator.onLine){
    try{const current=JSON.parse(sessionStorage.getItem("erp_session")||localStorage.getItem("erp_session")||"{}");const fresh=JSON.stringify({...current,timestamp:Date.now()});sessionStorage.setItem("erp_session",fresh)}catch{}
   }
   for(const key of ["erp_user","erp_token","erp_session","erp_active_branch","erp_active_department","active_tenant_db","active_company_id"]){
    const value=sessionStorage.getItem(key);if(value)localStorage.setItem(key,value)
   }
   markPosResume()
  }
  persist()
  const timer=window.setInterval(persist,30*60*1000)
  if(navigator.storage?.persist)void navigator.storage.persist().catch(()=>false)
  if(point?.allow_offline&&"serviceWorker" in navigator)void navigator.serviceWorker.ready.then(registration=>{
   registration.active?.postMessage({type:"CACHE_ASSETS",urls:performance.getEntriesByType("resource").map(entry=>entry.name)})
   // كل ملفات الواجهة (لا فقط المحمَّلة الآن) — حتى لا يفشل فتح نافذة/شاشة دون اتصال بعد إعادة التشغيل
   if(navigator.onLine)registration.active?.postMessage({type:"PRECACHE_APP"})
  })
  return()=>window.clearInterval(timer)
 },[point?.allow_offline,session?.id])
 // مغادرة الكاشير داخل النظام (قائمة/تبويب آخر) ⇐ لا يُعاد فتحه تلقائياً عند البدء التالي. إغلاق التبويب/المتصفح لا
 // يُشغّل هذا التنظيف (الصفحة تُغلق كاملة) فيبقى العلَم ويُفتح الكاشير عند العودة.
 useEffect(()=>()=>{try{localStorage.removeItem(POS_RESUME_KEY)}catch{}},[])
 const logCashierAction=useCallback((movementType:string,transactionNo="",notes="",keepalive=false)=>{if(!pointId)return;void fetch("/api/pos/cashier-log",{method:"POST",keepalive,headers:{"Content-Type":"application/json"},body:JSON.stringify({pos_point_id:pointId,session_id:session?.id,movement_type:movementType,transaction_no:transactionNo,notes})}).catch(()=>{})},[pointId,session?.id])
 const campaignResult=useMemo(()=>{const selectedCustomer=catalog.customers.find(customer=>customer.id===customerId);const campaignPriceClassId=Number(selectedCustomer?.pricecategory)||Number(point?.price_category_id||0);const calculated=mode==="sale"?applyPosCampaigns(cart.map(line=>({...line,unit_id:line.unitId})) as PosCampaignLine[],posCampaigns,{branchId:Number(point?.branch_id||0),warehouseId:Number(point?.main_warehouse_id||0),priceClassId:campaignPriceClassId},undefined,catalog.campaignUsage||{}):{items:cart,invoiceDiscount:0,campaignId:0};if(!editingInvoiceId||mode!=="sale")return calculated;return {...calculated,items:cart.map(line=>({...line,campaign_discount:Number(line.campaign_discount||0),campaign_id:line.campaign_id||null}))}},[cart,posCampaigns,point?.branch_id,point?.main_warehouse_id,point?.price_category_id,customerId,catalog.customers,catalog.campaignUsage,mode,editingInvoiceId])
 const campaignItems=campaignResult.items as unknown as CartLine[]
 // قسيمة المساعدة: تظهر في تفاصيل الدفع فقط إن وُجد نشاط فعّال لهذه النقطة اليوم
 const [aidEnabled,setAidEnabled]=useState(false)
 // نظام النقاط الذهبية (lib/loyalty.ts): عضو الفاتورة يكسب نقاطاً، ويُتيح الدفع بالنقاط
 const loyaltyConfig=useLoyaltyConfig()
 const [loyaltyMember,setLoyaltyMember]=useState<LoyaltyMemberInfo|null>(null),[loyaltyOpen,setLoyaltyOpen]=useState(false)
 useEffect(()=>{if(!pointId||!online){setAidEnabled(false);return}let active=true;void fetch(`/api/aid/verify?point_id=${pointId}`,{cache:"no-store"}).then(r=>r.ok?r.json():{enabled:false}).then(d=>{if(active)setAidEnabled(Boolean(d?.enabled))}).catch(()=>{if(active)setAidEnabled(false)});return()=>{active=false}},[pointId,online])
 const subtotal=useMemo(()=>round(campaignResult.items.reduce((sum,line)=>sum+line.price*line.quantity*(1-line.discount/100)-Number(line.campaign_discount||0),0)),[campaignResult.items]),rawInvoiceDiscount=mode==="gift"?0:round(subtotal*discountValue/100),cardBase=mode==="sale"?Math.max(0,subtotal-rawInvoiceDiscount-campaignResult.invoiceDiscount):0,cardBelowMinimum=Boolean(discountCard&&Number(discountCard.min_invoice_amount)>0&&round(cardBase)<Number(discountCard.min_invoice_amount)),cardDiscount=!discountCard||mode!=="sale"||cardBelowMinimum?0:round(Number(discountCard.max_discount_amount)>0?Math.min(cardBase*Number(discountCard.discount_percent)/100,Number(discountCard.max_discount_amount)):cardBase*Number(discountCard.discount_percent)/100),invoiceDiscount=mode==="gift"?0:round(roundedPercentDiscount(subtotal,discountValue,campaignResult.invoiceDiscount+cardDiscount)),total=mode==="gift"?0:round(subtotal-invoiceDiscount-campaignResult.invoiceDiscount-cardDiscount),tax=mode==="gift"?0:round(total*catalog.taxRate/(100+catalog.taxRate))
  // أعلى نسبة خصم في إعدادات نقطة البيع تُطبَّق على مجموع الخصم اليدوي: خصومات الأصناف + خصم الفاتورة، كنسبة من قيمة
  // الفاتورة قبل أي خصم (خصومات الحملات وبطاقات الخصم آلية فلا تدخل). نفس الفحص في الخادم (api/pos/sales).
  const maxDiscountPercent=Math.min(100,Math.max(0,Number(point?.max_discount_percent??100))),grossBeforeDiscounts=cart.reduce((sum,line)=>sum+line.price*line.quantity,0),itemDiscountAmount=cart.reduce((sum,line)=>sum+line.price*line.quantity*line.discount/100,0),manualDiscountPercent=mode==="gift"||grossBeforeDiscounts<=0?0:(itemDiscountAmount+invoiceDiscount)/grossBeforeDiscounts*100,discountLimitExceeded=manualDiscountPercent>maxDiscountPercent+0.001,invoiceDiscountMaximum=subtotal>0?Math.max(0,Math.min(100,Math.floor((grossBeforeDiscounts-itemDiscountAmount)/subtotal*10000)/100)):100
  // عند تغيّر العميل: تبقى البطاقة إن كانت لنفس العميل، وإلا يُبحث عن بطاقته الصالحة اليوم لهذا الفرع
  useEffect(()=>{if(mode!=="sale"||!customerId||!pointId){setDiscountCard(null);return}let cancelled=false;setDiscountCard((current:any)=>current&&Number(current.account_id)===Number(customerId)?current:null);void fetch(`/api/pos/discount-cards/lookup?customer_id=${customerId}&branch_id=${Number(point?.branch_id)||""}`,{cache:"no-store"}).then(response=>response.ok?response.json():null).then(data=>{if(cancelled)return;setDiscountCard((current:any)=>current&&Number(current.account_id)===Number(customerId)?current:(data?.card??null))}).catch(()=>{});return()=>{cancelled=true}},[customerId,mode,pointId,point?.branch_id])
  const applyCardNumber=async()=>{const number=cardNumberInput.trim();if(!number)return;setCardBusy(true);setCardError("");try{const response=await fetch(`/api/pos/discount-cards/lookup?card_number=${encodeURIComponent(number)}&branch_id=${Number(point?.branch_id)||""}`,{cache:"no-store"}),data=await response.json().catch(()=>({}));if(!response.ok||!data?.card)throw new Error(data?.error||tr("بطاقة الخصم غير صالحة"));setDiscountCard(data.card);setCustomerId(Number(data.card.account_id));setCardOpen(false);setCardNumberInput("");setMessage({type:"success",text:tr("تم تطبيق بطاقة الخصم {0} ({1}%) للعميل {2}", data.card.card_number, Number(data.card.discount_percent), data.card.customer_name)});logCashierAction("بطاقة خصم",String(data.card.card_number),`${Number(data.card.discount_percent)}%`)}catch(e){setCardError(e instanceof Error?e.message:tr("بطاقة الخصم غير صالحة"))}finally{setCardBusy(false)}}
 const allocated=round(payments.reduce((s,p)=>s+p.amount,0))
 const cashPayment=round(payments.find(p=>p.method==="cash")?.amount||0)
 const nonCashPaid=round(allocated-cashPayment)
 const change=mode==="sale"?round(Math.max(0,allocated-total)):0
 const cashChangeAllowed=change>0&&cashPayment>=change-.009&&nonCashPaid<=total+.009
 // شجرة المجموعات (كالمطعم): الآباء في الشريط، وفروع الأب المضغوط في قائمة منسدلة تحته
 const groupTree=useMemo(()=>buildGroupTree(productsForSale,catalog.itemGroups),[productsForSale,catalog.itemGroups])
 const groupMenu=useGroupMenu(groupTree.nodes,category,setCategory)
 const rootButtons=useRef(new Map<string,HTMLButtonElement>()),categoriesBarRef=useRef<HTMLDivElement>(null)
 const [groupDropAt,setGroupDropAt]=useState<{top:number;start:number}|null>(null)
 useEffect(()=>{
  if(!groupMenu.openRoot||!groupMenu.dropdown.length){setGroupDropAt(null);return}
  const place=()=>{const bar=categoriesBarRef.current,button=rootButtons.current.get(groupMenu.openRoot!);if(!bar||!button)return;const b=button.getBoundingClientRect(),n=bar.getBoundingClientRect(),rtl=getComputedStyle(bar).direction==="rtl";setGroupDropAt({top:b.bottom-n.top+6,start:Math.max(0,rtl?n.right-b.right:b.left-n.left)})}
  place()
  const row=categoriesRef.current;row?.addEventListener("scroll",place);window.addEventListener("resize",place)
  const outside=(event:PointerEvent)=>{if(categoriesBarRef.current&&!categoriesBarRef.current.contains(event.target as Node))groupMenu.close()}
  document.addEventListener("pointerdown",outside)
  return()=>{row?.removeEventListener("scroll",place);window.removeEventListener("resize",place);document.removeEventListener("pointerdown",outside)}
 },[groupMenu.openRoot,groupMenu.dropdown.length])// eslint-disable-line react-hooks/exhaustive-deps
 // البحث بكل الكلمات بأي ترتيب ("هوجي جبنه") مع توحيد أ/ا و ة/ه و ى/ي (lib/arabic-search)
 const shown=useMemo(()=>{const t=query.trim();return productsForSale.filter(p=>(category==="all"||groupTree.inGroup(p,category))&&(!t||smartWordsMatch(`${p.name} ${p.code||""}`,t)))},[productsForSale,category,query,groupTree])
 useEffect(()=>setVisibleLimit(180),[category,query,pointId])
 const updateQueue=useCallback(async()=>{try{setPendingCount((await listPosSales(baseKey)).length)}catch{setPendingCount(0)}},[baseKey])
 const normalize=(d:any):Catalog=>({itemGroups:(Array.isArray(d.item_groups)?d.item_groups:[]).map((r:any)=>({id:Number(r.id),name:String(r.name||""),parentId:Number(r.parent_id)||null})),point:d.point||null,taxRate:Math.max(0,Number(d.tax_rate||0)),allowNegativeStock:d.allow_negative_item_balances!==false,receiptSettings:d.receiptSettings||{},session:d.session?{...d.session,expected_cash:Number(d.session.expected_cash||0),opening_cash:Number(d.session.opening_cash||0)}:null,products:(d.products||[]).map((r:any)=>({id:Number(r.id),code:String(r.product_code||""),name:String(r.product_name||"صنف"),soldUsingScale:isScaleProduct(r.pos_sold_using_scale),saleHidden:r.sale_hidden===true,barcode:String(r.first_barcode||r.barcode||""),price:Number(r.first_price||0),unitId:Number(r.unit_id)||null,unitName:String(r.unit_name||""),accountId:Number(r.selling_account_id)||Number(d.default_selling_account_id)||null,returnAccountId:Number(r.selling_returns_account_id)||null,category:String(r.category_name||"غير مصنف"),groupId:Number(r.group_id)||null,groupPrinter:String(r.group_printer||"").trim(),itemPrinter:String(r.item_printer||"").trim(),image:r.product_image?( /^(https?:|data:|\/)/i.test(String(r.product_image))?String(r.product_image):`data:image/bmp;base64,${r.product_image}`):undefined,available:Number(r.available_stock||0),unitPrices:(Array.isArray(r.unit_prices)?r.unit_prices:[]).map((option:any)=>({unitId:Number(option.unit_id)||null,price:Number(option.price||0),unitName:String(option.unit_name||"")})),barcodeOptions:(Array.isArray(r.barcode_options)?r.barcode_options:[]).map((option:any)=>({barcode:String(option.barcode||""),price:Number(option.price||0),unitId:Number(option.unit_id)||null,unitName:String(option.unit_name||"")})),addonGroups:(Array.isArray(r.addon_groups)?r.addon_groups:[]).map((group:any)=>({name:String(group.name||""),values:(group.values||[]).map(String),prices:group.prices&&typeof group.prices==="object"?group.prices:{}})),relatedMode:Number(r.related_items_mode||1),relatedIds:(Array.isArray(r.related_ids)?r.related_ids:[]).map(Number),relatedItems:(Array.isArray(r.related_items)?r.related_items:[]).map((option:any)=>({id:Number(option.related_id),quantity:Number(option.quantity)>0?Number(option.quantity):1,unitId:Number(option.unit_id)||null})),/* 2026-11-22: اضافات المطعم للمطعم فقط — لا تظهر في الكاشير */extras:([] as any[]).map((extra:any)=>({name:String(extra?.name||""),price:Math.max(0,Number(extra?.price)||0),mode:extra?.mode==="multi"?"multi" as const:"toggle" as const,options:(Array.isArray(extra?.options)?extra.options:[]).map((option:any)=>({name:String(option?.name||""),price:Math.max(0,Number(option?.price)||0)})).filter((option:any)=>option.name)})).filter((extra:any)=>extra.name)})),currencies:(d.currencies||[]).map((r:any)=>({currency_id:Number(r.currency_id),currency_code:String(r.currency_code||""),currency_name:String(r.currency_name||""),rate_to_point:Number(r.rate_to_point||1),exchange_rate:Number(r.exchange_rate||1)})),banks:(d.banks||[]).map((r:any)=>({id:Number(r.id),code:String(r.code||""),name:String(r.name||"")})),bankBranches:(d.bankBranches||[]).map((r:any)=>({id:Number(r.id),bank_id:Number(r.bank_id)||undefined,code:String(r.code||""),name:String(r.name||"")})),cardTypes:(d.cardTypes||[]).filter((r:any)=>Number(r.currency_id)===Number(d.point?.currency_id)).map((r:any)=>({id:Number(r.id),name:String(r.name||""),currency_id:Number(r.currency_id),pinpadMachineId:r.link_bank_machine?Number(r.pinpad_machine_id)||null:null})),salesmen:(d.salesmen||[]).map((r:any)=>({id:Number(r.id),code:String(r.code||""),name:String(r.name||"")})),customers:(d.customers||[]).map((r:any)=>({id:Number(r.id),name:String(r.name||""),code:String(r.code||""),accountId:Number(r.account_id)||null,pricecategory:Number(r.pricecategory)||undefined}))})
 const validatePointShift=useCallback(async(selectedPoint:Point)=>{
  if(!navigator.onLine)throw new Error(tr("يجب الاتصال بالإنترنت للتحقق من الوردية المفتوحة على نقطة البيع"))
  const response=await fetch(`/api/pos/sessions?point_id=${selectedPoint.id}`,{cache:"no-store"})
  const data=await response.json()
  if(!response.ok)throw new Error(errorText(data,tr("تعذر التحقق من عهدة نقطة البيع")))
  if(data.session)return data
  const activeShift=data.active_shift
  if(activeShift&&Number(activeShift.user_id)!==Number(user?.id)){
    const owner=String(activeShift.user_name||"مستخدم آخر")
    throw new Error(tr("توجد وردية مفتوحة بالفعل على نقطة البيع باسم {0}. يجب إغلاقها أو تسليم عهدتها قبل فتح وردية جديدة.", owner))
  }
  return data
 },[user?.id])
 const choosePoint=useCallback(async(selectedPoint:Point)=>{
  setPointChooserBusy(true);setPointChooserError("")
  try{
   const data=await validatePointShift(selectedPoint)
   selectedPointRef.current=selectedPoint.id
   setPointId(selectedPoint.id)
   setPointChooserOpen(false)
   if(data.session){setCatalog(current=>({...current,session:data.session}));setPendingHandovers(data.pending||[])}
  }catch(error){
   const text=error instanceof Error?error.message:tr("تعذر التحقق من نقطة البيع")
   if(pointChooserOpen)setPointChooserError(text)
   else setMessage({type:"error",text})
  }finally{setPointChooserBusy(false)}
 },[pointChooserOpen,validatePointShift])
 const loadPoints=useCallback(async()=>{
  const restoreCachedPoint=async()=>{
   const last=Number(localStorage.getItem(baseKey+":last-point"))
   const cached=last?await loadPosCatalog<Catalog>(baseKey+":point:"+last).catch(()=>null):null
   if(cached?.catalog.point?.allow_offline&&cached.catalog.session){
    setPoints([cached.catalog.point]);selectedPointRef.current=last;initialPointResolutionRef.current=true;setPointId(last);setCatalog(cached.catalog);setLoading(false)
    return true
   }
   return false
  }
  if(!navigator.onLine){
   if(!await restoreCachedPoint()){setLoading(false);setMessage({type:"error",text:tr("يجب فتح وردية وتحميل نقطة البيع أولاً أثناء الاتصال")})}
   return
  }
  try{
   const response=await fetch("/api/pos/points",{cache:"no-store"}),data=await response.json()
   if(!response.ok)throw new Error(errorText(data,tr("تعذر تحميل نقاط البيع")))
   const availablePoints:Point[]=data.points||[]
   setPoints(availablePoints);setNoPoints(!availablePoints.length);setLicenseBlocked(String(data.license_blocked||""))
  if(selectedPointRef.current&&!availablePoints.some(point=>point.id===selectedPointRef.current)){
   selectedPointRef.current=null;initialPointResolutionRef.current=false;setPointId(null);setCatalog(EMPTY)
  }
  if(!availablePoints.length){selectedPointRef.current=null;initialPointResolutionRef.current=false;setPointId(null);setCatalog(EMPTY);setLoading(false);setCustodyOpen(false);return}
   if(initialPointResolutionRef.current||selectedPointRef.current)return
   initialPointResolutionRef.current=true
   const sessions=await Promise.all(availablePoints.map(async(point)=>{
    try{const result=await fetch(`/api/pos/sessions?point_id=${point.id}`,{cache:"no-store"}),payload=await result.json();return result.ok?{point,payload}:null}catch{return null}
   }))
  if(sessions.every(entry=>entry===null)&&await restoreCachedPoint()){
   setMessage({type:"info",text:tr("تعذر الاتصال بالخادم؛ تم استعادة نقطة البيع والوردية المحفوظتين")})
   return
  }
   const ownSession=sessions.find(entry=>entry?.payload.session)
   if(ownSession){selectedPointRef.current=ownSession.point.id;setPointId(ownSession.point.id);setCatalog(current=>({...current,session:ownSession.payload.session}));setPendingHandovers(ownSession.payload.pending||[]);return}
   if(availablePoints.length>1){setPointChooserError("");setPointChooserOpen(true);return}
   await choosePoint(availablePoints[0])
  }catch(error){
   if(await restoreCachedPoint()){setMessage({type:"info",text:tr("الخادم غير متاح؛ تعمل نقطة البيع من البيانات المحفوظة وسيتم رفع الفواتير عند عودة الاتصال")});return}
   setLoading(false);setMessage({type:"error",text:error instanceof Error?error.message:tr("تعذر تحميل نقاط البيع")})
  }
 },[baseKey,choosePoint,user?.id])
 const refreshCampaignUsage=useCallback(async()=>{if(!pointId||!navigator.onLine)return;try{const response=await fetch(`/api/pos/campaign-usage?point_id=${pointId}`,{cache:"no-store"}),data=await response.json();if(response.ok)setCatalog(current=>({...current,campaignUsage:data.campaignUsage||{}}))}catch{}},[pointId])
 const loadCatalogData=useCallback(async()=>{if(!pointId)return;setLoading(true);const key=`${baseKey}:point:${pointId}`,cached=await loadPosCatalog<Catalog>(key).catch(()=>null);if(cached?.catalog){setCatalog(cached.catalog);setPosCampaigns(cached.catalog.campaigns||[])}if(!navigator.onLine){if(!cached)setMessage({type:"error",text:tr("افتح نقطة البيع مرة أثناء الاتصال لتنزيل أصناف المخزن الرئيسي")});setLoading(false);return}try{const r=await fetch(`/api/pos/catalog?point_id=${pointId}`,{cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(d.error);catalogStampRef.current=String(d.catalog_stamp||"");const next={...normalize(d),campaigns:d.campaigns||[],campaignUsage:d.campaignUsage||{}};setCatalog(next);setPosCampaigns(next.campaigns||[]);await savePosCatalog(key,next);localStorage.setItem(`${baseKey}:last-point`,String(pointId));setMessage(null)}catch(e){
  // مع وجود نسخة محفوظة كان الفشل يُخفى فتعمل الشاشة ببيانات قديمة (أصناف/عملاء قبل آخر تعديل) دون علم المستخدم
  setMessage({type:"error",text:cached?tr("تعذر تحديث بيانات نقطة البيع — تُعرض آخر نسخة محفوظة: {0}", e instanceof Error?e.message:"خطأ غير معروف"):(e instanceof Error?e.message:tr("تعذر تحميل الكاشير"))})
 }finally{setLoading(false)}},[baseKey,pointId])
 // تحديث الأصناف تلقائياً (lib/catalog-stamp.ts): ختم الكتالوج يُفحص كل 20 ثانية ويُعاد تحميل الأصناف بالخلفية عند تغيّره
 // — كان تعديل صنف/سعر لا يظهر في الكاشير إلا بإعادة فتح الصفحة
 const catalogStampRef=useRef("")
 const refreshingCatalogRef=useRef(false)
 useEffect(()=>{if(!pointId)return;const check=async()=>{if(refreshingCatalogRef.current||!navigator.onLine||document.visibilityState!=="visible"||!catalogStampRef.current)return;try{const s=await fetch("/api/pos/catalog-stamp",{cache:"no-store"}).then(r=>r.ok?r.json():null);if(!s?.stamp||s.stamp===catalogStampRef.current)return;refreshingCatalogRef.current=true;const r=await fetch(`/api/pos/catalog?point_id=${pointId}`,{cache:"no-store"}),d=await r.json();if(!r.ok)return;catalogStampRef.current=String(d.catalog_stamp||s.stamp);const next={...normalize(d),campaigns:d.campaigns||[],campaignUsage:d.campaignUsage||{}};setCatalog(current=>({...next,session:current.session??next.session}));setPosCampaigns(next.campaigns||[]);await savePosCatalog(`${baseKey}:point:${pointId}`,next).catch(()=>undefined)}catch{/* الدورة التالية */}finally{refreshingCatalogRef.current=false}};const timer=window.setInterval(()=>void check(),20000);return()=>window.clearInterval(timer)},[pointId,baseKey])
 const loadSession=useCallback(async()=>{if(!pointId||!navigator.onLine)return;try{const r=await fetch(`/api/pos/sessions?point_id=${pointId}`,{cache:"no-store"}),d=await r.json();if(r.ok){setCatalog(c=>({...c,session:d.session||null}));setPendingHandovers(d.pending||[]);setActivePointShift(d.active_shift||null);return d}}catch{}},[pointId])
 const syncPending=useCallback(async()=>{if(!navigator.onLine||syncingRef.current)return;syncingRef.current=true;setSyncing(true);try{for(const sale of await listPosSales(baseKey)){try{const r=await fetch("/api/pos/sales",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(sale.payload)}),d=await r.json();if(!r.ok){await markPosSaleFailed(sale,errorText(d,tr("فشلت المزامنة")));continue}await removePosSale(sale.id)}catch(e){await markPosSaleFailed(sale,e instanceof Error?e.message:"انقطع الاتصال");break}}await updateQueue();await loadSession()}finally{syncingRef.current=false;setSyncing(false)}},[baseKey,loadSession,updateQueue])
 // مزامنة تلقائية: كل 30 ثانية أثناء الاتصال تُرفع الفواتير المحفوظة دون اتصال (بالإضافة لعودة الاتصال وفتح الكاشير) — بلا ضغط زر
 useEffect(()=>{const timer=window.setInterval(()=>{if(navigator.onLine)void syncPending()},30000);return()=>window.clearInterval(timer)},[syncPending])
 useEffect(()=>{setOnline(navigator.onLine);void loadPoints();void updateQueue();void syncPending();const on=()=>{setOnline(true);void syncPending();void loadPoints()},off=()=>setOnline(false);addEventListener("online",on);addEventListener("offline",off);return()=>{removeEventListener("online",on);removeEventListener("offline",off)}},[loadPoints,syncPending,updateQueue])
 useEffect(()=>{
  if(!pointId)return
  const key=baseKey+":workspace:"+pointId
  let saved:any=null
  try{saved=JSON.parse(localStorage.getItem(key)||"null")}catch{}
  pricingRequestRef.current++;setPendingCustomer(null);setPricingBusy(false)
  // أسعار العميل لا تُحفظ على الجهاز (كل الأصناف ⇐ تتجاوز سعة localStorage فيبقى حفظ قديم بأسعار صفر يُستعاد كل مرة):
  // تُعاد من الخادم للعميل المحفوظ بعد تحميل الكتالوج. customerProducts في الحفظ القديم يُتجاهل.
  setCart(saved?.cart||[]);setCustomerProducts(null);setCustomerId(saved?.customerId??null);setSalesmanId(saved?.salesmanId??null)
  setDiscountValue(saved?.discountValue||0);setNote(saved?.note||"");setMode(saved?.mode||"sale");setPayments(saved?.payments||[]);setCashCurrencyAmounts(saved?.cashCurrencyAmounts||{});setCashTendered(saved?.cashTendered||0)
  setEditingInvoiceId(saved?.editingInvoiceId??null);setEditingDraftId(saved?.editingDraftId??null)
  setRestoredWorkspace(key)
  const savedCustomerId=Number(saved?.customerId)||0,requestId=pricingRequestRef.current
  void loadCatalogData().then(async()=>{
   if(!savedCustomerId||!navigator.onLine||requestId!==pricingRequestRef.current)return
   try{const response=await fetch(`/api/pos/catalog?point_id=${pointId}&customer_id=${savedCustomerId}`,{cache:"no-store"}),data=await response.json();if(response.ok&&requestId===pricingRequestRef.current)setCustomerProducts(normalize(data).products)}catch{/* تبقى أسعار النقطة */}
  })
 },[baseKey,pointId,loadCatalogData])
 // بيع محفوظ (على الخادم أو بطابور العمل دون اتصال): تُمسح السلة المحفوظة على الجهاز فوراً — قبل أي انتظار — حتى لو
 // غادر الكاشير الشاشة (قائمة أخرى) قبل اكتمال التصفير؛ وإلا تُستعاد أصناف فاتورة محفوظة كأنها لم تُحفظ (وقد تُحفظ مرتين).
 const saleCommittedRef=useRef(false)
 const commitSaleWorkspace=()=>{saleCommittedRef.current=true;if(!pointId)return;try{localStorage.removeItem(baseKey+":workspace:"+pointId)}catch{}}
 useEffect(()=>{
  const key=baseKey+":workspace:"+pointId
  if(!pointId||restoredWorkspace!==key||saleCommittedRef.current)return
  try{localStorage.setItem(key,JSON.stringify({cart,customerId,salesmanId,discountValue,note,mode,payments,cashCurrencyAmounts,cashTendered,editingInvoiceId,editingDraftId}))}
  catch{try{localStorage.removeItem(key)}catch{}/* لا يبقى حفظ قديم يُستعاد بدل السلة الحالية */setMessage({type:"error",text:tr("تعذر حفظ السلة على الجهاز")})}
 },[baseKey,pointId,restoredWorkspace,cart,customerId,salesmanId,discountValue,note,mode,payments,cashCurrencyAmounts,cashTendered,editingInvoiceId,editingDraftId])
 useEffect(()=>{if(pointId&&catalog.point?.id===pointId)void savePosCatalog(`${baseKey}:point:${pointId}`,catalog)},[baseKey,catalog,pointId])
 useEffect(()=>{if(custodyOpen)void loadSession()},[custodyOpen,loadSession])
 useEffect(()=>{const refresh=()=>{void loadSession()};window.addEventListener("pos-session-changed",refresh);return()=>window.removeEventListener("pos-session-changed",refresh)},[loadSession])
 useEffect(()=>{if(custodyOpen){setCustodyError("");setMessage(null)}},[custodyOpen])
 useEffect(()=>{if(!custodyOpen)custodyAmountsEditedRef.current=false;if(!session?.id||custodyAmountsEditedRef.current)return;const next:Record<number,number>={};for(const row of session.currencies||[])next[Number(row.currency_id)]=Number(row.expected_amount||0);if(!Object.keys(next).length&&point?.currency_id)next[Number(point.currency_id)]=Number(session.expected_cash||0);setCustodyAmounts(next)},[custodyOpen,session?.id,session?.expected_cash,session?.currencies,point?.currency_id])
 useEffect(()=>{if(!custodyOpen)return;if(session){if(!["cash_in","cash_out","close"].includes(custodyAction)){setCustodyAction("cash_in");setCustodyAmount(0)}if(!custodyAmountsEditedRef.current)setCustodyAmounts(Object.fromEntries((session.currencies||[]).map((row:any)=>[Number(row.currency_id),Number(row.expected_amount||0)])))}else if(pendingHandovers.length){setCustodyAction("receive")}},[custodyOpen,session?.id,pendingHandovers.length])
 useEffect(()=>{if(!pointId||!catalog.point||!online)return;let active=true;void loadSession().then(data=>{if(active&&data&&!data.session){setCustodyAmount(0);setCustodyAction(data.pending?.length?"receive":"open");void ensurePosPermission("receiveHandover").then(ok=>{if(ok)setCustodyOpen(true)})}});return()=>{active=false}},[pointId,catalog.point?.id,online,loadSession])
 useEffect(()=>{const h=(e:KeyboardEvent)=>{ if (!workspaceTabActive.current) return;if(document.querySelector('[role="dialog"]'))return;if(e.key==="F2"){e.preventDefault();requestTransactionAction(()=>void openCustodyDialog())}else if(e.key==="F3"&&cart.length){e.preventDefault();openCheckout()}else if(e.key==="F4"){e.preventDefault();requestTransactionAction(()=>void ensurePosPermission("history").then(ok=>{if(ok)void loadHistory()}))}else if(e.key==="F5"){e.preventDefault();if(historySelected)void deleteHistoryInvoice(historySelected);else if(cart.length&&mode!=="gift")void ensurePosPermission("invoiceDiscount").then(ok=>{if(ok)setDiscountOpen(true)})}else if(e.key==="F7"&&selectedLineId){e.preventDefault();removeSelectedLine()}else if(e.key==="F8"){e.preventDefault();requestTransactionAction(()=>setPartyPicker("customer"))}else if(e.key==="F9"){e.preventDefault();requestTransactionAction(()=>setPartyPicker("salesman"))}else if(e.key==="F11"){e.preventDefault();setNoteOpen(true)}else if(e.key==="F12"){e.preventDefault();void loadCatalogData()}};addEventListener("keydown",h);return()=>removeEventListener("keydown",h)})
 // أصوات التنبيه (lib/pos-beeps.ts): نجاح الإضافة، باركود غير موجود (طويل)، صنف بلا سعر (نغمتان)
 const playPriceErrorBeep=()=>playPosBeep("noPrice")
 const addSingle=(p:Product,quantity=1)=>{if(pricingBusy)return;/* صنف له «متغيرات وخصائص»: السعر يتحدد بالقيمة المختارة — يُفحص بعد الاختيار */if(!p.addonGroups?.length&&(!Number.isFinite(p.price)||p.price<=0)){toast({title:tr("خطأ"),description:tr("لم يتم تحديد سعر الصنف المختار لا يمكن اضافته الى الفاتورة"),variant:"destructive"});playPriceErrorBeep();setBarcodeQuery("");requestAnimationFrame(()=>searchRef.current?.focus());return}
  // «المتغيرات والخصائص»: الصنف لا يُضاف للفاتورة حتى تُختار قيمه (الإلغاء لا يضيف شيئاً) — addPickedAttributes
  if(p.addonGroups?.length){setAttrPick({p,quantity});setBarcodeQuery("");return}
  // اضافات المطعم: معالج «مع / بدون» / «اختيار واحد من متعدد» قبل الإضافة (الإلغاء لا يضيف شيئاً)
  if(p.extras?.length){setExtrasPick({p,quantity,addons:[],note:"",price:p.price});setBarcodeQuery("");return}
  const shouldGroup=point?.item_grouping_mode==="on_entry",existing=shouldGroup?cart.find(l=>posCartLineKey(l)===posCartLineKey(p)):undefined,lineId=existing?.lineId||(!shouldGroup?makeId():undefined),lineKey=lineId||posCartLineKey(p),nextQuantity=Number(((existing?.quantity||0)+quantity).toFixed(4));setHistorySelected(null);setSelectedLineId(lineKey);setQuantityEntry(String(nextQuantity));setCart(c=>{const current=shouldGroup?c.find(x=>posCartLineKey(x)===posCartLineKey(p)):undefined;return current?c.map(x=>posCartLineKey(x)===posCartLineKey(p)?{...x,quantity:Number((x.quantity+quantity).toFixed(4))}:x):[...c,{...p,lineId,quantity,discount:0,gift:false}]});playPosBeep("success");setBarcodeQuery("");requestAnimationFrame(()=>searchRef.current?.focus())}
 // التوابع حسب "إضافة الأصناف التابعة" في تعريف الصنف (كطلبية المبيعات وشاشة المطعم): 1 الصنف فقط، 2 التوابع فقط، 3 الصنف والتوابع
 // بعد اختيار «المتغيرات والخصائص»: سطر مستقل (لا يُجمع مع سطر بقيم أخرى) بسعر الصنف + فرق أسعار القيم المختارة
 const addPickedAttributes=(addons:Addon[],lineNote:string)=>{if(!attrPick)return;const {p,quantity}=attrPick;setAttrPick(null);const lineId=makeId(),price=Math.max(0,Math.round((p.price+addonsPriceDelta(p.addonGroups,addons))*10000)/10000);if(!(price>0)){toast({title:tr("خطأ"),description:tr("لم يتم تحديد سعر الصنف المختار لا يمكن اضافته الى الفاتورة"),variant:"destructive"});playPriceErrorBeep();requestAnimationFrame(()=>searchRef.current?.focus());return}if(p.extras?.length){setExtrasPick({p,quantity,addons,note:lineNote,price});return}commitPickedLine(p,quantity,addons,lineNote,price,lineId)}
 // سطر مستقل بعد الخصائص/الإضافات (لا يُجمع مع سطر بقيم أخرى)
 // طلب أونلاين من المتجر (components/pos/pos-online-orders.tsx): أسطره بأسعار الطلب في سلة فارغة، وملاحظة الفاتورة = بيانات الزبون؛
 // حفظ الفاتورة يغلق الطلب «تم التسليم» (online_order_id في _sale-core)
 const [onlineOrderId,setOnlineOrderId]=useState<number|null>(null)
 const loadOnlineOrder=(order:OnlineOrder)=>{if(cart.length||editingInvoiceId!==null){setMessage({type:"error",text:tr("احفظ الفاتورة الحالية أو ألغها قبل تحميل طلب الزبون")});return false}if(mode!=="sale")setMode("sale");const byId=new Map(catalog.products.map(p=>[Number(p.id),p]));const missing:string[]=[];const lines:CartLine[]=[];for(const line of order.lines){const p=byId.get(Number(line.product_id));if(!p){missing.push(line.name);continue}lines.push({...p,price:Number(line.price)||p.price,addons:line.addons?.length?line.addons:undefined,note:line.note||undefined,lineId:makeId(),quantity:Number(line.quantity)||1,discount:0,gift:false})}if(!lines.length){setMessage({type:"error",text:tr("أصناف الطلب غير موجودة في أصناف هذه النقطة")});return false}setCart(lines);setNote(onlineOrderNote(order));setOnlineOrderId(order.id);setSelectedLineId(lines[lines.length-1].lineId||null);setMessage(missing.length?{type:"error",text:tr("لم تُحمّل أصناف غير متاحة: {0}",missing.join("، "))}:{type:"success",text:tr("تم تحميل طلب {0} — راجع ثم احفظ الفاتورة",order.customer_name)});return true}
 const commitPickedLine=(p:Product,quantity:number,addons:Addon[],lineNote:string,price:number,lineId=makeId())=>{setHistorySelected(null);setSelectedLineId(lineId);setQuantityEntry(String(quantity));setCart(c=>[...c,{...p,price,addons,note:lineNote,lineId,quantity,discount:0,gift:false}]);playPosBeep("success");requestAnimationFrame(()=>searchRef.current?.focus())}
 const addPickedExtras=(chosen:ExtraChoice[])=>{if(!extrasPick)return;const {p,quantity,addons,note,price}=extrasPick;setExtrasPick(null);const extrasTotal=chosen.reduce((sum,row)=>sum+row.price,0);commitPickedLine(p,quantity,[...addons,...chosen.map(row=>({group:EXTRAS_GROUP,value:row.label}))],note,Math.round((price+extrasTotal)*10000)/10000)}
 const add=(p:Product,quantity=1)=>{const relatedMode=Number(p.relatedMode||1);if(relatedMode<=1||relatedMode===4||!p.relatedIds?.length){addSingle(p,quantity);return}const related=p.relatedIds.map(id=>catalog.products.find(product=>product.id===id)).filter((product):product is Product=>Boolean(product));const missing=p.relatedIds.length-related.length;if(relatedMode===3||!related.length)addSingle(p,quantity);/* التابع بكميته ووحدته المعرّفة في الصنف (مثلاً 150 غرام) وسعر تلك الوحدة */for(const product of related){const option=p.relatedItems?.find(row=>row.id===product.id);const unit=option?.unitId&&option.unitId!==product.unitId?product.unitPrices?.find(row=>row.unitId===option.unitId):undefined;addSingle(unit?{...product,unitId:unit.unitId,unitName:unit.unitName||product.unitName,price:unit.price}:product,Number((quantity*(option?.quantity||1)).toFixed(4)))}if(missing>0)setMessage({type:"error",text:tr("{0} من توابع {1} غير متاحة في هذه النقطة وتم تخطيها", missing, p.name)})}
 const changeQty=(id:string,n:number)=>setCart(c=>c.map(x=>posCartLineKey(x)===id?{...x,quantity:Math.max(0,x.quantity+n),quantityAdjusted:true}:x).filter(x=>x.quantity>0))
 const removeSelectedLine=()=>{if(!selectedLineId)return;const line=cart.find(item=>posCartLineKey(item)===selectedLineId);setCart(lines=>lines.filter(item=>posCartLineKey(item)!==selectedLineId));setSelectedLineId(null);setQuantityEntry("");logCashierAction("حذف صنف من فاتورة","",line?.name||"")}
 // F10 من حقل الباركود أو حقل البحث بالاسم: نافذة بحث الأصناف — اختيار الصنف ثم وحدته (بسعرها وباركودها)
 const [itemSearchOpen,setItemSearchOpen]=useState(false),[itemSearchSeed,setItemSearchSeed]=useState("")
 // الجوال: حقل الباركود يأخذ التركيز دون فتح لوحة المفاتيح + قراءة الباركود بالكاميرا
 const barcodeKeyboard=useNoAutoKeyboard("text"),[cameraOpen,setCameraOpen]=useState(false)
 const openItemSearch=(seed:string)=>{if(pricingBusy||historySelected)return;setItemSearchSeed(seed.trim());setItemSearchOpen(true)}
 const searchEnter=(value?:string)=>{
  const term=(value??barcodeQuery).trim()
  if(!term)return
  // A scanner usually sends the complete barcode followed by Enter. Prefer a
  // unique exact identifier over the currently selected category or text filter.
  const resolved=resolvePosBarcode(productsForSale,term)
  const product=resolved?.product
  const option=product?.barcodeOptions.find(row=>row.barcode===resolved?.barcode)
  const match=product&&option?{...product,barcode:option.barcode,price:option.price,unitId:option.unitId,unitName:option.unitName}:product
  if(match&&resolved)add(match,resolved.quantity)
  else{playPosBeep("notFound");void showAlert(tr("الباركود المدخل غير صحيح"),{title:tr("خطأ")}).then(()=>window.setTimeout(()=>{searchRef.current?.focus();searchRef.current?.select()},0))}
 }
 const setPay=(method:PaymentKey,value:number,reference?:string,dueDate?:string)=>setPayments(rows=>{const exists=rows.find(p=>p.method===method),next={...exists,method,amount:Math.max(0,round(value)),reference:reference??exists?.reference??"",due_date:dueDate??exists?.due_date};return exists?rows.map(p=>p.method===method?next:p):[...rows,next]})
 const applyCustomerPrices=async(customer:Customer)=>{
  const requestId=++pricingRequestRef.current
  setPricingBusy(true);setCustomerPriceError("")
  try{
   const response=await fetch(`/api/pos/catalog?point_id=${pointId}&customer_id=${customer.id}`,{cache:"no-store"})
   const data=await response.json()
   if(!response.ok)throw new Error(data.error||tr("تعذر تحميل أسعار العميل"))
   const nextProducts=normalize(data).products
   setPosCampaigns(data.campaigns || [])
   const nextCart=repricePosCart(cart,nextProducts)
   if(requestId!==pricingRequestRef.current)return
   setCart(nextCart);setCustomerProducts(nextProducts);setCustomerId(customer.id);setPendingCustomer(null)
   setPayments([]);setCashCurrencyAmounts({});setCashTendered(0)
  }catch(reason){
   if(requestId===pricingRequestRef.current){setPendingCustomer(null);setCustomerPriceError(reason instanceof Error?reason.message:tr("تعذر تحميل أسعار العميل"))}
  }finally{if(requestId===pricingRequestRef.current)setPricingBusy(false)}
 }
 // فتح فاتورة محفوظة/مسودة: الأسطر تبقى بأسعارها المحفوظة، وتُحمّل قائمة أسعار العميل للأصناف التي تُضاف بعد ذلك (بلا إعادة تسعير السلة)
 const loadCustomerPriceList=(id:number|null)=>{
  const requestId=++pricingRequestRef.current
  setCustomerProducts(null)
  if(!id||!navigator.onLine)return
  const customer=catalog.customers.find(row=>row.id===id)
  if(customer&&(Number(customer.pricecategory)||Number(point?.price_category_id))===Number(point?.price_category_id))return
  void fetch(`/api/pos/catalog?point_id=${pointId}&customer_id=${id}`,{cache:"no-store"}).then(async response=>{
   const data=await response.json()
   if(!response.ok||requestId!==pricingRequestRef.current)return
   setCustomerProducts(normalize(data).products);setPosCampaigns(data.campaigns||[])
  }).catch(()=>{/* تبقى أسعار النقطة */})
 }
 // عميل من دليل الحسابات غير موجود في كتالوج النقطة (كتالوج محفوظ قبل تعريفه/فشل تحديثه): يُضاف للقائمة ثم يُختار
 const addCustomerRow=(row:{id:number;code?:string;name:string}):Customer=>{
  const existing=catalog.customers.find(customer=>customer.id===row.id)
  if(existing)return existing
  const customer:Customer={id:row.id,name:row.name,code:row.code||"",accountId:row.id}
  setCatalog(current=>current.customers.some(item=>item.id===row.id)?current:{...current,customers:[...current.customers,customer]})
  return customer
 }
 const searchCustomerAccounts=async():Promise<PosParty[]>=>{
  const response=await fetch("/api/accounts",{cache:"no-store"});if(!response.ok)return[]
  const rows=await response.json();const list=Array.isArray(rows)?rows:Array.isArray(rows?.data)?rows.data:[]
  return list.filter((row:any)=>[2,3,5].includes(Number(row.type))&&Number(row.status??1)!==3).map((row:any)=>({id:Number(row.id),code:String(row.code||""),name:String(row.name||"")}))
 }
 const selectCustomer=(id:number|null,known?:Customer)=>{
  if(pricingBusy||saving||id===customerId)return
  if(id===null){
   try{
    const nextCart=cart.length?repricePosCart(cart,catalog.products):cart
    setCart(nextCart);setCustomerId(null);setCustomerProducts(null)
    setPayments([]);setCashCurrencyAmounts({});setCashTendered(0)
   }catch(error){setCustomerPriceError(error instanceof Error?error.message:tr("تعذر إعادة تسعير الأصناف حسب نقطة البيع"))}
   return
  }
  const customer=known||catalog.customers.find(row=>row.id===id)
  if(!customer)return
  const priceClass=Number(customer.pricecategory)||Number(point?.price_category_id)
  if(priceClass!==Number(point?.price_category_id)){
   if(cart.length){setPendingCustomer(customer);return}
   void applyCustomerPrices(customer)
  }else{setCustomerId(id);setCustomerProducts(null)}
 }
 const keepCustomerPrices=()=>{if(pendingCustomer)setCustomerId(pendingCustomer.id);setPendingCustomer(null)}
 const cancelCustomerSelection=()=>setPendingCustomer(null)
 const [unsavedActionOpen,setUnsavedActionOpen]=useState(false)
 const pendingActionRef=useRef<null|(()=>void)>(null)
 const hasUnsavedChanges=cart.length>0||Boolean(note.trim())||customerId!==null||salesmanId!==null||discountValue!==0||editingInvoiceId!==null||editingDraftId!==null||mode!=="sale"||payments.some(payment=>payment.amount>0)||Object.values(cashCurrencyAmounts).some(value=>Number(value)>0)
 const resetTransaction=()=>{setOnlineOrderId(null);pricingRequestRef.current++;setCustomerProducts(null);setPendingCustomer(null);setPricingBusy(false);setCart([]);setNote("");setCustomerId(null);setSalesmanId(null);setDiscountValue(0);setDiscountCard(null);setLoyaltyMember(null);setPayments([]);setCashCurrencyAmounts({});setCashTendered(0);setEditingInvoiceId(null);setEditingDraftId(null);setSelectedLineId(null);setQuantityEntry("");setCheckoutError("")}
 const requestTransactionAction=(action:()=>void)=>{
  if(saving||draftSaving||pricingBusy)return
  if(!hasUnsavedChanges){action();return}
  pendingActionRef.current=action
  setUnsavedActionOpen(true)
 }
 const cancelTransactionAction=()=>{pendingActionRef.current=null;discardReasonRef.current="جديد";setUnsavedActionOpen(false)}
 const resumeTransactionAction=()=>{const action=pendingActionRef.current;pendingActionRef.current=null;action?.()}
 // مراقبة الكاشير (2026-12-14): «جديد بدون تخزين» — فاتورة فيها أصناف أُهملت (جديد / انتقال لشاشة / تحديث أو إغلاق التبويب) مع إجماليها.
 // تحديث المتصفح أو إغلاقه لا يُسجَّل: السلة محفوظة على الجهاز وتعود عند الفتح التالي (لم تُهمل)
 const discardReasonRef=useRef("جديد")
 const discardNotes=(reason:string)=>{const items=cart.map(line=>`${line.name} × ${line.quantity}`).join("، ");return `${reason} · الإجمالي ${round(total).toFixed(2)} ${point?.currency_code||""} · ${cart.length} صنف: ${items}`.slice(0,900)}
 const logDiscard=(reason:string,keepalive=false)=>{if(!cart.length||saleCommittedRef.current)return;logCashierAction("جديد بدون تخزين","",discardNotes(reason),keepalive)}
 // تبويب الكاشير: زر التحديث/الإغلاق ⇐ نفس نافذة «حفظ / تجاهل» (lib/navigation-guard.ts)
 useNavigationGuard(()=>hasUnsavedChanges&&!saving&&!draftSaving&&!pricingBusy,continueNavigation=>{pendingActionRef.current=continueNavigation;discardReasonRef.current="تحديث أو إغلاق التبويب";setUnsavedActionOpen(true)})
 // التجاهل يمسح السلة المحفوظة على الجهاز أيضاً — وإلا أعادها تحديث التبويب فوراً
 const discardAndContinue=()=>{logDiscard(discardReasonRef.current);discardReasonRef.current="جديد";if(pointId){try{localStorage.removeItem(baseKey+":workspace:"+pointId)}catch{}}resetTransaction();setUnsavedActionOpen(false);resumeTransactionAction()}
 const saveAndContinue=()=>{setUnsavedActionOpen(false);openCheckout()}
 useEffect(()=>{
  const onNavigationRequest=(event:Event)=>{
   if(!hasUnsavedChanges||saving||draftSaving||pricingBusy)return
   const navigationEvent=event as CustomEvent<{continueNavigation:()=>void}>
   if(typeof navigationEvent.detail?.continueNavigation!=="function")return
   event.preventDefault()
   pendingActionRef.current=navigationEvent.detail.continueNavigation
   discardReasonRef.current="انتقال لشاشة أخرى"
   setUnsavedActionOpen(true)
  }
  const onBeforeUnload=(event:BeforeUnloadEvent)=>{
   if(!hasUnsavedChanges)return
   event.preventDefault()
   event.returnValue=""
  }
  // مشغّل ويندوز (launchers/windows): زر X يسأل هنا قبل "هل تريد الخروج من البرنامج؟"
  const closeState=()=>saving||draftSaving||pricingBusy?"busy":hasUnsavedChanges?"unsaved":""
  ;(window as any).__noonAppCloseState=closeState
  window.addEventListener("pos-cashier:navigate-request",onNavigationRequest)
  window.addEventListener("beforeunload",onBeforeUnload)
  return()=>{
   if((window as any).__noonAppCloseState===closeState)delete (window as any).__noonAppCloseState
   window.removeEventListener("pos-cashier:navigate-request",onNavigationRequest)
   window.removeEventListener("beforeunload",onBeforeUnload)
  }
 },[hasUnsavedChanges,saving,draftSaving,pricingBusy])
 // وردية مفتوحة لم تُستلم عهدة دخانها بعد (تحديث الصفحة/إعادة فتح التطبيق) ⇐ نافذة الاستلام
 useEffect(()=>{if(!session?.id||!point?.tobacco_custody||!pointId||!online||custodyOpen)return;let active=true;void tobaccoStatus(pointId).then(status=>{if(active&&status?.enabled&&!status.opened&&!status.handed_over)setTobacco(current=>current||{mode:"open"})});return()=>{active=false}},[session?.id,point?.tobacco_custody,pointId,online,custodyOpen]) // eslint-disable-line react-hooks/exhaustive-deps
 // كل صنف له "المتغيرات والخصائص": قيمة واحدة على الأقل من كل مجموعة قبل الدفع — تُفتح نافذة الإضافات لأول سطر ناقص
 const missingAddonGroups=(line:CartLine)=>(line.addonGroups||[]).filter(group=>!(line.addons||[]).some(addon=>addon.group===group.name&&group.values.includes(addon.value))).map(group=>group.name)
 // نقر "الصافي للدفع": تقريب للأسفل لأقرب نصف (58.78 ⇐ 58.50)، ثم لعدد صحيح (58.00)، ثم لا شيء — والفرق يُضاف لخصم الفاتورة
 // (نسبة خصم الفاتورة تُحسب بحيث يصبح الصافي هو الرقم المقرّب بالضبط، مع مراعاة بطاقة الخصم المحسوبة بعد خصم الفاتورة)
 const roundTotalDown=async()=>{const current=round(total);if(mode!=="sale"||!cart.length||current<=0||subtotal<=0)return;const half=Math.floor(current*2)/2,target=half<current?half:Math.floor(current);if(target>=current||target<0)return;if(!(await ensurePosPermission("invoiceDiscount")))return;const cardPct=discountCard&&cardDiscount>0?Number(discountCard.discount_percent)/100:0,cardCap=Number(discountCard?.max_discount_amount||0),capped=cardPct>0&&cardCap>0&&cardDiscount>=cardCap-0.001,factor=1-(capped?0:cardPct);const totalFor=(amount:number)=>{const base=Math.max(0,subtotal-amount-campaignResult.invoiceDiscount),card=cardPct>0?round(cardCap>0?Math.min(base*cardPct,cardCap):base*cardPct):0;return round(subtotal-amount-campaignResult.invoiceDiscount-card)};let amount=round(invoiceDiscount+(current-target)/factor);for(let i=0;i<3;i++){const diff=round(totalFor(amount)-target);if(Math.abs(diff)<0.005)break;amount=round(amount+diff/factor)}if(amount<=0||amount>subtotal)return;setDiscountValue(amount/subtotal*100);logCashierAction("تقريب الصافي","",`${current.toFixed(2)} ⇐ ${target.toFixed(2)}`)}
 const openCheckout=async()=>{const incomplete=mode!=="return"?cart.find(line=>missingAddonGroups(line).length):undefined;if(incomplete){setMessage({type:"error",text:tr("اختر إضافات \"{0}\": {1}", incomplete.name, missingAddonGroups(incomplete).join("، "))});setAddonsLineKey(posCartLineKey(incomplete));return}if(!session){setCustodyAction(pendingHandovers.length?"receive":"open");void ensurePosPermission("receiveHandover").then(ok=>{if(ok)setCustodyOpen(true)});return}if(mode!=="gift"&&(discountLimitExceeded||cart.some(line=>line.discount>maxDiscountPercent+0.001))&&!(await ensurePosPermission("overrideDiscount",{max_percent:Math.ceil(Math.max(manualDiscountPercent,...cart.map(line=>Number(line.discount)||0))*100-0.0001)/100})))return;setPayments([]);setCashCurrencyAmounts({});setCashTendered(0);setCheckoutError("");setCheckoutOpen(true);setMessage(null)}
 const updateCashCurrency=(currencyId:number,value:number)=>{const next={...cashCurrencyAmounts,[currencyId]:Math.max(0,round(value))};setCashCurrencyAmounts(next);const evaluated=round(catalog.currencies.reduce((sum,row)=>sum+round((next[row.currency_id]||0)*row.rate_to_point),0));setPay("cash",evaluated);setCashTendered(evaluated);setCheckoutError("")}
 const updatePayment=(method:PaymentKey,value:number,reference?:string,currencyId?:number)=>{setPayments(rows=>{const exists=rows.find(p=>p.method===method),chosen=currencyId||exists?.currency_id||Number(point?.currency_id),currency=catalog.currencies.find(row=>row.currency_id===chosen),original=Math.max(0,round(value)),next:Payment={...exists,method,amount:round(original*(currency?.rate_to_point||1)),currency_id:chosen,currency_amount:original,reference:reference??exists?.reference??"",due_date:exists?.due_date};return exists?rows.map(p=>p.method===method?next:p):[...rows,next]})}
 const updatePaymentField=(method:PaymentKey,field:keyof Payment,value:Payment[keyof Payment])=>{setPayments(rows=>{const existing=rows.find(row=>row.method===method),next={method,amount:0,reference:"",...existing,[field]:value} as Payment;return existing?rows.map(row=>row.method===method?next:row):[...rows,next]});setCheckoutError("")}
 // طباعة حسب مجموعة الصنف (إعداد نقطة البيع): لكل مجموعة لها طابعة ورقة بأسماء أصنافها وكمياتها فقط — بلا أسعار —
 // تُرسل إلى طابعة المجموعة عبر خدمة الطباعة المحلية. أصناف المجموعات بلا طابعة لا تُطبع لها ورقة.
 const printItemGroupSlips=async(code:string,lines:CartLine[])=>{
  const byId=new Map(catalog.products.map(product=>[product.id,product]))
  const groups=new Map<string,{name:string;printer:string;lines:CartLine[]}>()
  for(const line of lines){
   if(!(line.quantity>0))continue
   // الأولوية لطابعة الصنف (ملف الصنف): أصنافها على ورقة واحدة لكل طابعة؛ وإلا حسب مجموعة الصنف وطابعتها
   const product=byId.get(line.id),itemPrinter=String(product?.itemPrinter||"").trim(),printer=itemPrinter||String(line.groupPrinter||product?.groupPrinter||"").trim()
   if(!printer)continue
   const name=itemPrinter||String(line.category||product?.category||""),key=itemPrinter?`printer|${itemPrinter}`:`${line.groupId??product?.groupId??name}|${printer}`
   const group=groups.get(key)||{name,printer,lines:[]}
   group.lines.push(line);groups.set(key,group)
  }
  if(!groups.size)return
  const quantityText=(value:number)=>Number.isInteger(value)?String(value):String(Math.round(value*1000)/1000)
  try{
   const {settings,company}=await loadVoucherPrintSettings(12)
   const slipSettings={...settings,paper_size:"Receipt80" as const,orientation:"portrait" as const,print_method:"service" as const,copies:1,copy_labels:"",show_logo:false,show_company_info:false,header_text:"",show_fields:true,show_row_numbers:true,hidden_columns:[],show_totals:false,show_amount_in_words:false,show_notes:Boolean(note.trim()),show_barcode:false,show_signatures:false,show_footer:false,show_page_numbers:false}
   const failures:string[]=[]
   for(const group of groups.values()){
    // نفس الصنف بنفس الوحدة يظهر سطراً واحداً بمجموع كمياته
    const merged=new Map<string,{name:string;unit:string;options:string;note:string;quantity:number}>()
    for(const line of group.lines){const options=addonsText(line.addons),lineNote=String(line.note||"").trim(),extras=[options,lineNote].filter(Boolean).join(" — "),key=`${line.id}|${line.unitId??""}|${extras}`,row=merged.get(key)||{name:line.name,unit:line.unitName||"",options,note:lineNote,quantity:0};row.quantity+=line.quantity;merged.set(key,row)}
    const printedAt=localDateTime()
    const document:PrintDocument={noAudit:true,voucherTypeId:12,title:group.name||tr("مجموعة أصناف"),code,date:printedAt,
     fields:[{label:tr("نقطة البيع"),value:point?.name||""},{label:tr("الوقت"),value:printedAt.slice(11,16)}],
     columns:[{key:"name",label:tr("الصنف"),weight:3.2},{key:"quantity",label:tr("الكمية"),align:"center",weight:1}],
     rows:[...merged.values()].map(row=>({name:`${row.unit?`${row.name} (${row.unit})`:row.name}${[row.options,row.note].filter(Boolean).length?` + ${[row.options,row.note].filter(Boolean).join(" — ")}`:""}`,quantity:quantityText(row.quantity)})),
     notes:note.trim(),
     // تخطيط قسيمة المطبخ (lib/voucher-print/win-service.ts layoutKitchen) — الأعمدة أعلاه احتياط فقط
     kitchen:{station:group.name||tr("مجموعة أصناف"),place:tr("فاتورة {0}",code),location:point?.name||"",time:printedAt.slice(0,16),
      items:[...merged.values()].map(row=>({name:row.unit?`${row.name} (${row.unit})`:row.name,quantity:quantityText(row.quantity),options:row.options||undefined,note:row.note||undefined})),
      note:note.trim()||undefined}}
    try{await printVoucherWithSettings(document,{...slipSettings,printer_name:group.printer,printer_scope:group.printer?"fixed":"pos"},company)}
    catch(error){failures.push(`${group.name} (${group.printer}): ${error instanceof Error?error.message:"تعذرت الطباعة"}`)}
   }
   if(failures.length)setMessage({type:"error",text:tr("تعذرت طباعة مجموعات الأصناف: {0}", failures.join(" — "))})
  }catch(error){setMessage({type:"error",text:error instanceof Error?error.message:tr("تعذرت طباعة مجموعات الأصناف")})}
 }
 const buildPayload=(id:string)=>{const customer=catalog.customers.find(c=>c.id===customerId);return {online_order_id:mode==="sale"?onlineOrderId:null,pos_client_sale_id:id,pos_point_id:pointId,pos_session_id:session?.id,pos_customer_id:customerId,pos_mode:mode,cashier_action:editingInvoiceId?"تعديل فاتورة":"حفظ فاتورة",salesman_id:salesmanId,vch_date:localDateTime(),manual_date:today(),due_date:today(),account_id:customer?.accountId||null,customer_name:customer?.name||"عميل نقدي",rate:Number(point?.exchange_rate||1),discount_type:"percentage",discount_value:effectiveDiscountPercent(subtotal,roundedPercentDiscount(subtotal,discountValue,campaignResult.invoiceDiscount+cardDiscount),discountValue),discount_card_id:cardDiscount>0?Number(discountCard?.id):null,loyalty_member_id:loyaltyMember?.id||null,discount_card_amount:cardDiscount,vat_percent:catalog.taxRate,vat_classification_id:1,invoice_type:1,vat_included:false,is_maqasa:false,status:2,note:note||`${mode==="return"?"مردود":mode==="gift"?"هدية":"فاتورة"} من نقطة البيع ${point?.name||""}`,insert_user:Number(user?.id)||null,pos_payments:payments.filter(p=>p.amount>0).map(p=>p.method==="cash"&&cashChangeAllowed?{...p,amount:round(p.amount-change),currency_amount:round(p.amount-change)}:p).filter(p=>p.amount>0),cash_change_amount:cashChangeAllowed?change:0,cash_currency_amounts:catalog.currencies.filter(row=>(cashCurrencyAmounts[row.currency_id]||0)>0).map(row=>({currency_id:row.currency_id,amount:cashCurrencyAmounts[row.currency_id]})),items:campaignItems.map(l=>({product_id:l.id,item_id:l.id,product_code:l.code,product_name:l.name,item_name:l.name,barcode:l.barcode,unit_id:l.unitId,unit_name:l.unitName,unit:l.unitName,quantity:l.quantity,qnty:l.quantity,unit_price:l.price,price:l.price,discount_percent:l.discount,discount:l.discount,campaign_discount:Number(l.campaign_discount||0),campaign_id:l.campaign_id,total_price:round(l.price*l.quantity*(1-l.discount/100)-Number(l.campaign_discount||0)),line_amount:round(l.price*l.quantity*(1-l.discount/100)-Number(l.campaign_discount||0)),account_id:mode==="return"?(l.returnAccountId||point?.return_account_id):l.accountId,available_stock:l.available,return_sales_invoice_id:l.returnSalesInvoiceId||null,quantity_adjusted:Boolean(l.quantityAdjusted),...posLineAttributes(l)}))}}
 const paymentIssue=()=>{
  if(payments.some(row=>row.amount>0&&(row.method==="cheque"||row.method==="account"))&&!customerId)return tr("اختر العميل عند الدفع بشيك أو على الحساب")
  const accountIssue=point&&validatePosAccounts(point,payments,{mode,taxAmount:catalog.taxRate,returnAccountIds:cart.map(line=>line.returnAccountId),customerAccountId:customerId})
  if(accountIssue)return accountIssue
  if(catalog.currencies.some(row=>{const value=cashCurrencyAmounts[row.currency_id];return value!==undefined&&(!Number.isFinite(value)||value<0||Math.abs(value*100-Math.round(value*100))>0.000001)}))return tr("مبلغ النقد يجب أن يكون موجباً وبدقتين عشريتين")
  for(const payment of payments.filter(row=>row.amount>0)){
   const value=Number(payment.currency_amount??payment.amount)
   if(!Number.isFinite(value)||value<=0||Math.abs(value*100-Math.round(value*100))>0.000001)return tr("مبلغ الدفع غير صالح")
   if(!catalog.currencies.some(row=>row.currency_id===Number(payment.currency_id||point?.currency_id)))return tr("اختر عملة دفع صالحة")
   if(payment.method==="cheque"){
    if(!payment.cheque_account?.trim())return tr("رقم حساب الشيك مطلوب")
    if(!payment.reference.trim())return tr("رقم الشيك مطلوب")
    if(!payment.due_date||payment.due_date<today())return tr("تاريخ استحقاق الشيك غير صالح")
    if(!payment.bank_id||!payment.branch_id)return tr("اختر البنك والفرع للشيك")
   }
   if(payment.method==="card"){
    if(!payment.card_type_id)return tr("اختر نوع البطاقة")
    if(!payment.pinpad&&!/^\d+$/.test(payment.reference.replace(/[\s-]/g,"")))return tr("أدخل رقم البطاقة")
   }
   if(payment.method==="account"&&!customerId)return tr("اختر العميل للدفع على الحساب")
   if(payment.method==="gift_card"&&!payment.reference.trim())return tr("رقم بطاقة الهدية مطلوب")
   if(payment.method==="loyalty_points"&&(mode!=="sale"||!loyaltyMember))return tr("اختر عضو النقاط الذهبية للدفع بالنقاط")
   if(payment.method==="aid_voucher"&&(mode!=="sale"||!/^\d{10}$/.test(payment.reference)||!/^\d{4}$/.test(String(payment.aid_pin||""))))return tr("تحقق من رمز قسيمة المساعدة ورقمها السري")
  }
  return null
 }
 const validate=()=>{if(mode==="return"&&payments.some(p=>p.amount>0&&p.method!=="cash"&&p.method!=="account"))return tr("المردودات متاحة نقداً أو على الذمة فقط");if(!point)return tr("اختر نقطة بيع");if(!session)return tr("يجب فتح عهدة");if(!cart.length)return tr("السلة فارغة");if(cart.some(line=>!Number.isFinite(line.discount)||line.discount<0||line.discount>100||line.price*line.quantity*line.discount/100>line.price*line.quantity+0.009))return tr("خصم الصنف يجب ألا يتجاوز قيمته أو 100%");if(mode==="gift"){if(!point.allow_gifts)return tr("الهدايا غير مفعلة لهذه النقطة");if(!catalog.allowNegativeStock&&cart.some(l=>l.quantity>l.available))return tr("كمية الهدية أكبر من الرصيد المتاح");return null}if(total<=0)return tr("لا يمكن حفظ فاتورة بإجمالي صفر");if(cashTendered<(payments.find(p=>p.method==="cash")?.amount||0))return tr("المبلغ النقدي المستلم أقل من الدفعة النقدية");const issue=paymentIssue();if(issue)return issue;if(allocated<total-.009)return tr("مجموع تفاصيل الدفع أقل من إجمالي الفاتورة");if(allocated>total+.009&&!cashChangeAllowed)return tr("الزيادة على إجمالي الفاتورة مسموحة للدفع النقدي فقط (الباقي يُرَدّ بعملة نقطة البيع)");if(payments.some(p=>p.amount>0&&p.method==="cheque"&&!p.reference.trim()))return tr("رقم الشيك مطلوب");if(payments.some(p=>p.amount>0&&p.method==="gift_card"&&!p.reference.trim()))return tr("رقم بطاقة الهدية مطلوب");if(payments.some(p=>p.amount>0&&p.method==="account")&&!customerId)return tr("اختر العميل للدفع على الحساب");if(cart.some(l=>!(mode==="return"?(l.returnAccountId||point.return_account_id):l.accountId)))return mode==="return"?tr("يوجد صنف بلا حساب مردود مبيعات"):tr("يوجد صنف بلا حساب مبيعات");return null}
 const makeReceiptSnapshot=(code:string,pending:boolean,lines:CartLine[]):NonNullable<Receipt>=>{const customer=catalog.customers.find(row=>row.id===customerId);return {code,total,pending,lines,mode,date:localDateTime(),customerName:customer?.name||"عميل نقدي",customerPhone:customer?.mobile1,customerAddress:customer?.address,note,subtotal:lines.reduce((sum,line)=>sum+line.price*line.quantity,0),itemDiscount:lines.reduce((sum,line)=>sum+line.price*line.quantity*line.discount/100,0),invoiceDiscount:invoiceDiscount+campaignResult.invoiceDiscount+cardDiscount,tax,payments:payments.filter(payment=>payment.amount>0),refundAmount:change,currencyCode:point?.currency_code||"",pointName:point?.name||"نقطة البيع"}}
 // «تجميع عند الطباعة»: نفس الصنف والوحدة والسعر والخصم والخصائص (كبير ≠ صغير) سطر واحد على الفاتورة المطبوعة
 // كبير/صغير والإضافات بجانب اسم الصنف على الفاتورة المطبوعة (كفاتورة المطعم)
 const receiptPrintLines=(lines:CartLine[])=>groupReceiptLines(lines).map(line=>line.addons?.length?{...line,name:`${line.name} + ${addonsText(line.addons)}`}:line)
 const groupReceiptLines=(lines:CartLine[])=>point?.item_grouping_mode!=="on_print"?lines:groupPrintLines(lines,line=>[line.id,line.name,line.unitName,line.price,line.discount,Boolean(line.gift),addonsKey(line.addons)],(first,next)=>({...first,quantity:Math.round((first.quantity+next.quantity)*10000)/10000,campaign_discount:round(Number(first.campaign_discount||0)+Number(next.campaign_discount||0))}))
 const printReceiptDirect=(receiptData:NonNullable<Receipt>,_browserPrintWindow:Window|null=null)=>printPosReceipt({...receiptData,lines:receiptPrintLines(receiptData.lines)},{point,receiptSettings:catalog.receiptSettings,taxRate:catalog.taxRate,cashierName:user?.fullName||user?.username||"",onPreview:setPrintPreview,onMessage:setMessage})
 const finish=async()=>{if(pricingBusy)return;const v=validate();if(v){setCheckoutError(v);return}if(editingInvoiceId&&!navigator.onLine){setCheckoutError(tr(" تعديل الفاتورة يحتاج اتصالاً بالخادم"));return}const browserPrintWindow=null as Window|null;setSaving(true);
 const id=makeId(),payload=buildPayload(id),snapshot=campaignItems.map(x=>({...x})),queued:PosQueuedSale={id,tenantKey:baseKey,createdAt:new Date().toISOString(),payload,attempts:0};let completed=false;try{
  if(!navigator.onLine)throw new TypeError("offline");if(editingInvoiceId){const remove=await fetch(`/api/pos/history?point_id=${pointId}&id=${editingInvoiceId}`,{method:"DELETE"}),removed=await remove.json();if(!remove.ok)throw new Error(errorText(removed,tr("تعذر إلغاء الفاتورة القديمة")))}const r=await fetch("/api/pos/sales",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}),d=await r.json();if(!r.ok){setCheckoutError(errorText(d,tr("فشل الحفظ")));browserPrintWindow?.close();return}const receiptData={...makeReceiptSnapshot(String(d.vch_code||""),false,snapshot),loyalty:receiptLoyaltyFrom(d.loyalty,loyaltyConfig?.program_name)};if(d.loyalty&&(Number(d.loyalty.earned)>0||Number(d.loyalty.redeemed)>0))setMessage({type:"success",text:tr("النقاط الذهبية: +{0} نقطة · رصيد العضو {1} نقطة",Number(d.loyalty.earned)||0,Number(d.loyalty.balance)||0)});const receiptPrinting=point?.print_invoices?printReceiptDirect(receiptData,browserPrintWindow):(setReceipt(null),Promise.resolve());if(point?.print_by_item_group&&mode==="sale")void Promise.resolve(receiptPrinting).catch(()=>undefined).then(()=>printItemGroupSlips(receiptData.code,snapshot));setMessage({type:"success",text:tr("تم {0} {1} {2}", editingInvoiceId?"تعديل":"حفظ", mode==="return"?"المردود":mode==="gift"?"الهدية":"الفاتورة", d.vch_code||"")});commitSaleWorkspace();completed=true;/* الطباعة ورسالة النجاح فوراً، ثم تحديث استخدام الحملات والجلسة معاً (لا واحداً بعد الآخر) قبل البيع التالي */await Promise.all([refreshCampaignUsage(),loadSession()])}catch(e){if(!(e instanceof TypeError)&&navigator.onLine){setCheckoutError(e instanceof Error?e.message:tr("فشل الحفظ"));browserPrintWindow?.close();return}if(!point?.allow_offline){setCheckoutError(tr("العمل دون اتصال غير مسموح لهذه النقطة"));browserPrintWindow?.close();return}if(payments.some(p=>p.method==="aid_voucher"&&p.amount>0)){setCheckoutError(tr("قسيمة المساعدة تتطلب اتصالاً بالإنترنت — أعد المحاولة عند عودة الاتصال أو ادفع بطريقة أخرى"));browserPrintWindow?.close();return}if(payments.some(p=>p.method==="loyalty_points"&&p.amount>0)){setCheckoutError(tr("الدفع بالنقاط الذهبية يتطلب اتصالاً بالإنترنت — ادفع بطريقة أخرى"));browserPrintWindow?.close();return}await queuePosSale(queued);await updateQueue();const localCode=`OFF-${id.slice(0,8).toUpperCase()}`,receiptData=makeReceiptSnapshot(localCode,true,snapshot);const receiptPrinting=point?.print_invoices?printReceiptDirect(receiptData,browserPrintWindow):(setReceipt(null),Promise.resolve());if(point?.print_by_item_group&&mode==="sale")void Promise.resolve(receiptPrinting).catch(()=>undefined).then(()=>printItemGroupSlips(receiptData.code,snapshot));commitSaleWorkspace();setMessage({type:"info",text:tr("حُفظت العملية على الجهاز وستُزامن تلقائيًا")});completed=true}finally{setSaving(false)}if(completed){
  setCart([]);setEditingInvoiceId(null);setEditingDraftId(null);focusBarcodeAfterSaveRef.current=true;setCheckoutOpen(false);setMode("sale");resetTransaction();saleCommittedRef.current=false;if(pendingActionRef.current){setReceipt(null);resumeTransactionAction()}}}
 const custody=async(sourceId?:number,shiftGuid?:string)=>{if(saving)return;setCustodyError("");if(!navigator.onLine){setCustodyError(tr("عمليات العهدة تحتاج اتصالاً بالخادم"));return}if(session&&(custodyAction==="handover"||custodyAction==="close")){await syncPending();const remaining=(await listPosSales(baseKey).catch(()=>[])).length;if(remaining>0){setCustodyError(tr("لا يمكن {0}: توجد {1} فاتورة لم تُرفع إلى الخادم بعد. تأكد من الاتصال وانتظر اكتمال المزامنة ثم أعد المحاولة.", custodyAction==="close"?"إغلاق الوردية":"تسليم العهدة", remaining));return}
  if(point?.tobacco_custody&&!tobacco){const status=pointId?await tobaccoStatus(pointId):null;if(status?.enabled&&status.opened&&!status.handed_over){setCustodyOpen(false);setTobacco({mode:"handover",resume:()=>{setCustodyOpen(true);void custody(sourceId,shiftGuid)},cancel:()=>setCustodyOpen(true)});return}}}setSaving(true);try{const closeAmounts=catalog.currencies.map(row=>({currency_id:row.currency_id,amount:Number(custodyAmounts[row.currency_id]??0)}));const closeTotal=closeAmounts.reduce((sum,row)=>sum+row.amount*Number(session?.currencies?.find((currency:any)=>Number(currency.currency_id)===row.currency_id)?.rate_to_point||catalog.currencies.find(currency=>currency.currency_id===row.currency_id)?.rate_to_point||1),0);const wasOpen=!!session;const r=await fetch("/api/pos/sessions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:!session?(sourceId?"receive":"open"):custodyAction,point_id:pointId,shift_guid:shiftGuid,amount:custodyAction==="close"?Math.round(closeTotal*100)/100:custodyAmount,currency_id:custodyCurrencyId||point?.currency_id,currency_amounts:(custodyAction==="cash_in"||custodyAction==="cash_out")?catalog.currencies.filter(row=>Number(movementAmounts[row.currency_id]||0)>0).map(row=>({currency_id:row.currency_id,amount:movementAmounts[row.currency_id]})):custodyAction==="close"?closeAmounts:(custodyAction==="open"||custodyAction==="handover")?catalog.currencies.map(row=>({currency_id:row.currency_id,amount:custodyAmounts[row.currency_id]||0})):undefined,note:custodyNote,source_session_id:sourceId})}).catch(()=>{throw new Error(tr(custodyOfflineMessage(!session?(sourceId?"receive":"open"):custodyAction)))}),d=await r.json();if(!r.ok)throw new Error(d.error);if(!wasOpen)setCustodyOpen(false);setCatalog(c=>({...c,session:d.session||null}));setMessage({type:"success",text:tr("تم تنفيذ عملية العهدة بنجاح")});const endedShift=!!session&&(custodyAction==="handover"||custodyAction==="close");/* إيصال تسليم/إغلاق العهدة: CashService إن وُجدت وإلا المتصفح */if(endedShift&&session){const tobaccoLines=tobaccoHandoverRef.current;tobaccoHandoverRef.current=[];void printCustodyHandover({kind:custodyAction==="close"?"close":"handover",pointName:point?.name||"",userName:user?.fullName||user?.username||"",currencyCode:point?.currency_code||"",session,currencies:catalog.currencies,amounts:{...custodyAmounts},note:custodyNote,tobacco:tobaccoLines}).catch(error=>setMessage({type:"error",text:tr("تم تسليم العهدة لكن تعذرت الطباعة: {0}", error instanceof Error?error.message:"")}))}if(!session&&point?.tobacco_custody&&pointId){const status=await tobaccoStatus(pointId);if(status?.enabled&&!status.opened)setTobacco({mode:"open"})}setCustodyOpen(false);setCustodyAmount(0);setCustodyAmounts({});setMovementAmounts({});setCustodyNote("");const after=await loadSession();/* بعد تسليم العهدة بنجاح تظهر نافذة استلام العهدة النقدية مباشرة */if(endedShift&&after&&!after.session){setCustodyAction(after.pending?.length?"receive":"open");void ensurePosPermission("receiveHandover").then(ok=>{if(ok)setCustodyOpen(true)})}}catch(e){setCustodyError(e instanceof Error?e.message:tr("فشلت عملية العهدة"))}finally{setSaving(false)}}
 const loadHistory=async(q=historyQuery,scope: "shift"|"all"=historyScope)=>{if(!pointId||!navigator.onLine){setHistoryError(tr("سجل الفواتير يحتاج اتصالاً بالخادم"));setHistoryOpen(true);return}const effectiveScope=scope==="shift"&&!session?.id?"all":scope;setHistoryScope(effectiveScope);setHistoryLoading(true);setHistoryError("");setHistoryOpen(true);try{const sessionFilter=effectiveScope==="shift"?`&session_id=${session?.id}`:"",r=await fetch(`/api/pos/history?point_id=${pointId}&q=${encodeURIComponent(q)}${sessionFilter}`,{cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(errorText(d,tr("تعذر تحميل الفواتير")));setHistoryRows(d.rows||[])}catch(e){setHistoryError(e instanceof Error?e.message:tr("تعذر تحميل الفواتير"))}finally{setHistoryLoading(false)}}
 const loadReturnSourceInvoices=async(query=returnSourceQuery)=>{if(!pointId||!navigator.onLine){setReturnSourceError(tr("اختيار فاتورة مصدر يحتاج اتصالاً بالخادم"));return}setReturnSourceLoading(true);setReturnSourceError("");try{const response=await fetch(`/api/pos/history?point_id=${pointId}&source_invoices=1&q=${encodeURIComponent(query)}`,{cache:"no-store"}),data=await response.json();if(!response.ok)throw new Error(errorText(data,tr("تعذر تحميل فواتير المبيعات")));setReturnSourceInvoices((data.rows||[]).filter((row:ReturnSourceInvoice)=>Number(row.vch_type)===12))}catch(error){setReturnSourceError(error instanceof Error?error.message:tr("تعذر تحميل فواتير المبيعات"))}finally{setReturnSourceLoading(false)}}
 const selectReturnSourceInvoice=async(invoice:ReturnSourceInvoice)=>{if(!pointId)return;setReturnSourceLoadingItems(true);setReturnSourceError("");setReturnSourceInvoice(invoice);try{const response=await fetch(`/api/pos/history?point_id=${pointId}&id=${invoice.id}`,{cache:"no-store"}),data=await response.json();if(!response.ok)throw new Error(errorText(data,tr("تعذر تحميل أصناف الفاتورة")));setReturnSourceInvoice(data)}catch(error){setReturnSourceInvoice(null);setReturnSourceError(error instanceof Error?error.message:tr("تعذر تحميل أصناف الفاتورة"))}finally{setReturnSourceLoadingItems(false)}}
 const startManualReturn=()=>{setReturnChoiceOpen(false);resetTransaction();setMode("return");requestAnimationFrame(()=>searchRef.current?.focus())}
 const startInvoiceReturn=()=>{setReturnChoiceOpen(false);resetTransaction();setMode("return");setReturnSourceQuery("");setReturnSourceInvoice(null);setReturnSourceError("");setReturnSourceOpen(true);void loadReturnSourceInvoices("")}
 const addSelectedReturnItems=(selectedItems:SelectedReturnItem[])=>{const invoice=returnSourceInvoice;if(!invoice)return;const lines=selectedItems.map(({item,quantity})=>{const product=catalog.products.find(row=>row.id===Number(item.product_id));if(!product)return null;return {...product,lineId:makeId(),unitId:Number(item.unit_id)||product.unitId,unitName:String(item.unit_name||product.unitName||""),barcode:String(item.barcode||product.barcode||""),price:round(Number(item.price??item.unit_price??0)*(1+catalog.taxRate/100)),quantity,discount:Number(item.discount_percent??item.discount??0),gift:false,returnSalesInvoiceId:Number(invoice.id)}});if(lines.some(line=>!line)){setReturnSourceError(tr("تعذر مطابقة أحد أصناف الفاتورة مع كتالوج نقطة البيع"));return}resetTransaction();setMode("return");setCart(lines as CartLine[]);setCustomerId(Number(invoice.account_id)||null);setNote(`مرتجع من الفاتورة ${invoice.vch_code}`);setReturnSourceOpen(false);setReturnSourceInvoice(null);requestAnimationFrame(()=>searchRef.current?.focus())}
 const saveDraft=async()=>{if(saving||draftSaving)return;if(editingInvoiceId!==null){setMessage({type:"error",text:tr("لا يمكن حفظ فاتورة محفوظة كمسودة — أكمل تعديل الفاتورة وحفظها")});return}if(!pointId||!cart.length){setMessage({type:"error",text:tr("أضف صنفاً واحداً على الأقل قبل حفظ المسودة")});return}if(!session){setMessage({type:"error",text:tr("يجب فتح العهدة قبل حفظ المسودة")});return}setDraftNote(note);setDraftNoteError("");setDraftNoteOpen(true)}
 const confirmDraftSave=async()=>{const requiredNote=draftNote.trim();if(!requiredNote){setDraftNoteError(tr("ملاحظة المسودة مطلوبة"));return}setDraftSaving(true);setDraftError("");try{const r=await fetch("/api/pos/drafts",{method:editingDraftId?"PUT":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:editingDraftId,online_order_id:mode==="sale"?onlineOrderId:null,pos_point_id:pointId,pos_session_id:session?.id,pos_customer_id:customerId,salesman_id:salesmanId,pos_mode:mode,note:requiredNote,discount_value:discountValue,items:cart.map(line=>({product_id:line.id,product_code:line.code,product_name:line.name,barcode:line.barcode,unit_id:line.unitId,unit_name:line.unitName,price:line.price,quantity:line.quantity,discount:line.discount,account_id:line.accountId,return_account_id:line.returnAccountId,available:line.available}))})}),d=await r.json();if(!r.ok)throw new Error(errorText(d,tr("تعذر حفظ مسودة الكاشير")));setMessage({type:"success",text:tr("تم حفظ المسودة {0}", d.draft_code||"")});setDraftNoteOpen(false);resetTransaction();setDraftNote("");setMode("sale")}catch(e){setDraftError(e instanceof Error?e.message:tr("تعذر حفظ المسودة"));setMessage({type:"error",text:e instanceof Error?e.message:tr("تعذر حفظ المسودة")})}finally{setDraftSaving(false)}}
 const loadDrafts=async()=>{if(!pointId||!navigator.onLine){setDraftError(tr("بحث المسودات يحتاج اتصالاً بالخادم"));setDraftOpen(true);return}setDraftLoading(true);setDraftError("");setDraftQuery("");setDraftOpen(true);try{const r=await fetch(`/api/pos/drafts?point_id=${pointId}`,{cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(errorText(d,tr("تعذر تحميل المسودات")));setDraftRows(d.rows||[])}catch(e){setDraftError(e instanceof Error?e.message:tr("تعذر تحميل المسودات"))}finally{setDraftLoading(false)}}
 const openDraft=(draft:any)=>{const lines=(Array.isArray(draft.items)?draft.items:[]).map((item:any)=>{const product=catalog.products.find(row=>row.id===Number(item.product_id));if(!product)return null;return {...product,lineId:makeId(),barcode:String(item.barcode||product.barcode||""),unitId:Number(item.unit_id)||product.unitId,unitName:String(item.unit_name||product.unitName||""),price:Number(item.price||0),quantity:Number(item.quantity||0),discount:Number(item.discount_percent??item.discount??0),gift:false}}).filter((line:any)=>line&&line.quantity>0);if(!lines.length||lines.length!==(draft.items||[]).length){setDraftError(tr("تعذر مطابقة أصناف المسودة مع كتالوج نقطة البيع"));return}setEditingInvoiceId(null);setEditingDraftId(Number(draft.id));setOnlineOrderId(Number(draft.online_order_id)||null);setCart(lines);setCustomerId(Number(draft.customer_id)||null);loadCustomerPriceList(Number(draft.customer_id)||null);setSalesmanId(Number(draft.salesman_id)||null);setMode(["sale","return","gift"].includes(draft.mode)?draft.mode:"sale");setNote(String(draft.note||""));setDiscountValue(Number(draft.discount_value||0));setPayments([]);setCashCurrencyAmounts({});setCashTendered(0);setDraftOpen(false);setMessage({type:"info",text:tr("تم فتح المسودة {0}", draft.draft_code)});requestAnimationFrame(()=>searchRef.current?.focus())}
 const selectHistoryInvoice=async(row:PosInvoice)=>{setHistorySelected(row);setHistoryError("");setHistoryOpen(false);if(!pointId||row.items)return;try{const r=await fetch(`/api/pos/history?point_id=${pointId}&id=${row.id}`,{cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(errorText(d,tr("تعذر تحميل الفاتورة")));setHistorySelected(current=>Number(current?.id)===Number(row.id)?d:current)}catch(e){setMessage({type:"error",text:e instanceof Error?e.message:tr("تعذر تحميل الفاتورة")})}}
 const editHistoryInvoice=async()=>{const invoice=historySelected;if(!invoice?.items?.length)return;if(Number(invoice.vch_type)===9){setMessage({type:"error",text:tr("تعديل سند الهدية غير متاح من الكاشير")});return}const lines:CartLine[]=invoice.items.flatMap(item=>{const product=catalog.products.find(row=>row.id===Number(item.product_id));if(!product)return [];/* السعر والوحدة المحفوظان في الفاتورة (سعر فئة العميل مثلاً) لا سعر كتالوج النقطة */const saved=item as any;const savedPrice=Number(saved.display_price);return [{...product,...(Number(saved.unit_id)?{unitId:Number(saved.unit_id),unitName:String(saved.unit_name||product.unitName||"")}:{}),...(saved.barcode?{barcode:String(saved.barcode)}:{}),...(Number.isFinite(savedPrice)&&saved.display_price!=null?{price:savedPrice}:{}),lineId:makeId(),quantity:Number(item.qnty??item.quantity??0),discount:Number((item as any).regular_discount_percent??item.discount_percent??item.discount??0),campaign_discount:Number((item as any).campaign_discount_display??(item as any).campaign_discount??0),campaign_id:Number((item as any).campaign_id)||null,gift:false}]});if(!lines.length||lines.length!==invoice.items.length){setMessage({type:"error",text:tr("تعذر مطابقة أصناف الفاتورة الحالية مع كتالوج نقطة البيع")});return}setCart(lines);setCustomerId(Number(invoice.account_id)||null);loadCustomerPriceList(Number(invoice.account_id)||null);setSalesmanId(Number(invoice.salesman_id)||null);setNote(String(invoice.note||""));setMode(Number(invoice.vch_type)===16?"return":"sale");setDiscountValue(0);setPayments([]);setCashCurrencyAmounts({});setCashTendered(0);setEditingDraftId(null);setEditingInvoiceId(Number(invoice.id));setHistorySelected(null);setMessage({type:"info",text:tr("جاري تعديل الفاتورة {0}", invoice.vch_code)});requestAnimationFrame(()=>searchRef.current?.focus())}
 // طباعة فاتورة محفوظة من شاشة عرض الفاتورة (نفس نموذج الطباعة بعد البيع)
 const printHistoryInvoice=()=>{const invoice=historySelected;if(!invoice?.items?.length)return;const lines=invoice.items.map(item=>{const product=catalog.products.find(row=>row.id===Number(item.product_id));return {...(product||{}),lineId:makeId(),name:item.product_name||item.item_name||product?.name||"—",code:item.product_code||product?.code||"",unitName:item.unit_name||(product as any)?.unitName,price:Number(item.price||0),quantity:Number(item.qnty??item.quantity??0),discount:Number((item as any).regular_discount_percent??item.discount_percent??0),campaign_discount:Number((item as any).campaign_discount_display??(item as any).campaign_discount??0),gift:false,/* الخصائص والإضافات محفوظة أول ملاحظة السطر «كبير — ملاحظة» (posLineAttributes) */addons:savedLineAddons(item,product)} as unknown as CartLine});const subtotal=lines.reduce((sum,line)=>sum+line.price*line.quantity,0),itemDiscount=lines.reduce((sum,line)=>sum+line.price*line.quantity*line.discount/100,0),campaignDiscount=lines.reduce((sum,line)=>sum+Number((line as any).campaign_discount||0),0),total=Number(invoice.amount||0),rate=Number(catalog.taxRate||0),payments=(invoice.payments||[]).filter(payment=>Number(payment.amount)>0).map(payment=>({method:payment.method,amount:Number(payment.amount),reference:payment.reference||""}) as Payment),refund=(invoice.payments||[]).filter(payment=>payment.method==="cash"&&Number(payment.amount)<0).reduce((sum,payment)=>sum+Math.abs(Number(payment.amount)),0),customer=catalog.customers.find(row=>row.id===Number(invoice.account_id));/* طباعة يدوية: تُطبع حتى لو كان إعداد «طباعة الفواتير» للنقطة = عدم الطباعة (QR يبقى QR) */const reprintPoint={...(point||{}),invoice_print_mode:Number(point?.invoice_print_mode)===2?2:1};setMessage({type:"info",text:tr("جاري طباعة الفاتورة {0}", invoice.vch_code)});void printPosReceipt({code:invoice.vch_code,total,pending:false,lines:receiptPrintLines(lines),mode:Number(invoice.vch_type)===16?"return":Number(invoice.vch_type)===9?"gift":"sale",date:String(invoice.vch_date||"").replace("T"," ").slice(0,16),customerName:invoice.customer_name||customer?.name||"عميل نقدي",customerPhone:customer?.mobile1,customerAddress:customer?.address,note:String(invoice.note||""),subtotal,itemDiscount,invoiceDiscount:Math.max(0,round(subtotal-itemDiscount-campaignDiscount-total)),tax:rate>0?round(total*rate/(100+rate)):0,payments,refundAmount:refund,currencyCode:point?.currency_code||"",pointName:point?.name||"نقطة البيع"},{point:reprintPoint,receiptSettings:catalog.receiptSettings,taxRate:catalog.taxRate,cashierName:user?.fullName||user?.username||"",onPreview:setPrintPreview,onMessage:setMessage}).catch(error=>setMessage({type:"error",text:error instanceof Error?error.message:tr("تعذرت طباعة الفاتورة")}))}
 const historyIndex=historySelected?historyRows.findIndex(row=>Number(row.id)===Number(historySelected.id)):-1
 const moveHistory=(index:number)=>{const row=historyRows[index];if(row)void selectHistoryInvoice(row)}
 const deleteHistoryInvoice=async(row:PosInvoice)=>{if(!pointId||Number(row.id)<=0||!(await confirmYesNo(tr("تأكيد حذف الفاتورة {0}{1}{2}؟", row.vch_code, row.receipt_vch_code?` وسند القبض المرتبط ${row.pos_receipts?.length ? row.pos_receipts.map(receipt=>receipt.vch_code).join(" / ") : row.receipt_vch_code}`:"", row.pos_payment_vouchers?.length?` وسند/سندات الصرف المرتبطة ${row.pos_payment_vouchers.map(payment=>payment.vch_code).join(" / ")}`:""))))return;setHistoryDeleting(true);setHistoryError("");try{const r=await fetch(`/api/pos/history?point_id=${pointId}&id=${row.id}`,{method:"DELETE"}),d=await r.json();if(!r.ok)throw new Error(errorText(d,tr("تعذر حذف الفاتورة")));const index=historyRows.findIndex(item=>Number(item.id)===Number(row.id)),remaining=historyRows.filter(item=>Number(item.id)!==Number(row.id));setHistoryRows(remaining);setHistorySelected(null);if(remaining.length)void selectHistoryInvoice(remaining[Math.min(index,remaining.length-1)]);await loadSession();await loadCatalogData();setMessage({type:"success",text:tr("تم حذف الفاتورة {0}", row.vch_code)})}catch(e){setMessage({type:"error",text:e instanceof Error?e.message:tr("تعذر حذف الفاتورة")})}finally{setHistoryDeleting(false)}}
 const print=()=>{if(!receipt)return;if(isMobilePrintDevice()){void printReceiptDirect(receipt);return}const rows=receipt.lines.map(l=>`<tr><td>${l.name}</td><td>${l.quantity}</td><td>${l.price.toFixed(2)}</td><td>${round(l.price*l.quantity*(1-l.discount/100)).toFixed(2)}</td></tr>`).join("");const w=window.open("","_blank","width=420,height=680");if(!w)return;w.document.write(`<html dir=rtl><style>body{font-family:Arial;padding:20px}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px dashed #aaa}</style><h2>${receipt.mode==="return"?"مردود مبيعات":mode==="gift"?"سند إخراج هدية":"فاتورة بيع"}</h2><p>${receipt.code}</p><table><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>${rows}</table><h2>الإجمالي ${receipt.total.toFixed(2)} ${point?.currency_code||""}</h2></html>`);w.document.close();w.print()}
 const actions=[{label:mode==="gift"?tr("تأكيد الهدية"):tr("تفاصيل الدفع"),shortcut:"F3",icon:CreditCard,onClick:openCheckout},{label:tr("خصم"),shortcut:"F5",icon:Percent,onClick:()=>void ensurePosPermission("invoiceDiscount").then(ok=>{if(ok)setDiscountOpen(true)})},{label:discountCard?tr("بطاقة {0}", discountCard.card_number):tr("بطاقة خصم"),icon:BadgePercent,onClick:()=>{if(mode!=="sale")return setMessage({type:"error",text:tr("بطاقة الخصم متاحة لفواتير البيع فقط")});setCardError("");setCardNumberInput("");setCardOpen(true)}},...(loyaltyConfig?[{label:loyaltyMember?`${loyaltyMember.name||loyaltyMember.phone} · ${loyaltyMember.points_balance}`:tr("عضو النقاط الذهبية"),icon:Crown,onClick:()=>{if(mode==="gift")return setMessage({type:"error",text:tr("النقاط الذهبية غير متاحة للهدايا")});setLoyaltyOpen(true)}}]:[]),{label:mode==="return"?tr("إلغاء المردود"):tr("مردودات"),icon:RotateCcw,onClick:()=>{if(!point?.allow_returns)return setMessage({type:"error",text:tr("المردودات غير مفعلة لهذه النقطة")});if(mode==="return"){requestTransactionAction(()=>{resetTransaction();setMode("sale")});return}requestTransactionAction(()=>void ensurePosPermission("return").then(ok=>{if(ok)setReturnChoiceOpen(true)}))}},{label:mode==="gift"?tr("إلغاء الهدية"):tr("هدية"),icon:Gift,onClick:()=>{if(!point?.allow_gifts)return setMessage({type:"error",text:tr("الهدايا غير مفعلة لهذه النقطة")});const nextMode=mode==="gift"?"sale":"gift";requestTransactionAction(()=>void (nextMode==="gift"?ensurePosPermission("gift"):Promise.resolve(true)).then(ok=>{if(ok){resetTransaction();setMode(nextMode)}}))}},{label:tr("ملاحظة"),shortcut:"F11",icon:StickyNote,onClick:()=>setNoteOpen(true)},{label:tr("الفواتير"),shortcut:"F4",icon:History,onClick:()=>requestTransactionAction(()=>void ensurePosPermission("history").then(ok=>{if(ok)void loadHistory()}))},{label:tr("العهدة"),shortcut:"F2",icon:HandCoins,onClick:()=>requestTransactionAction(()=>void openCustodyDialog())},{label:tr("تحديث"),shortcut:"F12",icon:RefreshCw,onClick:()=>void loadCatalogData()}]
 const visibleDraftRows=draftRows.filter(draft=>`${draft.draft_code||""} ${draft.customer_name||""} ${draft.note||""}`.toLowerCase().includes(draftQuery.trim().toLowerCase()))
 const discountLine=cart.find(line=>posCartLineKey(line)===itemDiscountId)
 const discountCampaignAmount=discountLine?Number(campaignItems.find(line=>posCartLineKey(line)===posCartLineKey(discountLine))?.campaign_discount||0):0
 const discountLineGross=discountLine?discountLine.price*discountLine.quantity:0
 const discountLineRemaining=Math.max(0,discountLineGross-discountCampaignAmount)
 const discountLineInitialPercent=discountLine&&discountLineRemaining>0?Math.min(100,Math.round(discountLineGross*Number(discountLine.discount||0)/discountLineRemaining*100)/100):0
 return <div dir={appDir()} className="pos-workspace pos-cashier" data-mode={mode} data-bg={posTheme.background} data-corners={posTheme.corners} data-cards={posTheme.cards}>
  {printPreview&&<PosPrintPreview title={printPreview.title} html={printPreview.html} onClose={()=>{setPrintPreview(null);requestAnimationFrame(()=>searchRef.current?.focus())}}/>}
  {pricingBusy && <div role="status" className="fixed inset-x-0 top-0 z-[1300] bg-teal-700 p-2 text-center text-sm text-white">{tr("جاري تحميل أسعار فئة العميل…")}</div>}
  <ConfirmDialogYesNo visible={Boolean(pendingCustomer)} title={tr("فئة سعر العميل")} message={tr("فئة السعر للعميل المختار تختلف عن فئة السعر لنقطة البيع هل تريد احتساب اسعار الاصناف ؟")} showBack useAppDialog busy={pricingBusy} confirmLabel={tr("نعم")} cancelLabel={tr("لا")} backLabel={tr("إلغاء")} onConfirm={()=>{if(pendingCustomer)void applyCustomerPrices(pendingCustomer)}} onCancel={keepCustomerPrices} onBack={cancelCustomerSelection} onDismiss={cancelCustomerSelection}/>
  <Dialog open={Boolean(customerPriceError)} onOpenChange={open=>{if(!open)setCustomerPriceError("")}}><DialogContent dir={appDir()} className="z-[1200] max-w-md"><DialogHeader><DialogTitle>{tr("تعذر اختيار العميل")}</DialogTitle><DialogDescription>{customerPriceError}</DialogDescription></DialogHeader><DialogFooter><Button onClick={()=>setCustomerPriceError("")}>{tr("حسناً")}</Button></DialogFooter></DialogContent></Dialog>
  <Dialog open={unsavedActionOpen} onOpenChange={open=>{if(!open)cancelTransactionAction()}}>
   <DialogContent dir={appDir()} className="pos-unsaved-dialog">
    <div className="pos-unsaved-heading"><span className="pos-unsaved-icon"><Save size={24}/></span><DialogHeader><DialogTitle>{tr("حفظ التغييرات؟")}</DialogTitle><DialogDescription>{tr("توجد تغييرات غير محفوظة في الحركة الحالية. هل تريد حفظها قبل المتابعة؟")}</DialogDescription></DialogHeader></div>
    <DialogFooter className="pos-unsaved-actions">
     <Button className="pos-save-continue" onClick={saveAndContinue} disabled={!cart.length||saving||!session}><Save/>{tr("حفظ ومتابعة")}</Button>
     <Button className="pos-discard-continue" variant="outline" onClick={discardAndContinue}><ArrowLeft/>{tr("تجاهل ومتابعة")}</Button>
     <Button variant="outline" onClick={cancelTransactionAction}><X/>{tr("إلغاء")}</Button>
    </DialogFooter>
   </DialogContent>
  </Dialog>
  <Dialog open={pointChooserOpen} onOpenChange={open=>{if(open)setPointChooserOpen(true)}}>
   <DialogContent dir={appDir()} className="max-w-lg" onPointerDownOutside={event=>event.preventDefault()} onEscapeKeyDown={event=>event.preventDefault()}>
    <DialogHeader><DialogTitle>{tr("اختر نقطة البيع")}</DialogTitle><DialogDescription>{tr("لا توجد لديك عهدة مفتوحة. اختر نقطة البيع للمتابعة.")}</DialogDescription></DialogHeader>
    {pointChooserError&&<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm leading-6 text-rose-700">{pointChooserError}</p>}
    <div className="grid max-h-[50vh] gap-2 overflow-y-auto">
     {points.map(posPoint=><Button key={posPoint.id} type="button" variant="outline" className="h-auto min-h-14 justify-between whitespace-normal rounded-xl px-4 py-3 text-start" disabled={pointChooserBusy} onClick={()=>void choosePoint(posPoint)}>
      <span><strong className="block">{posPoint.name}</strong><small className="mt-1 block text-slate-500">{posPoint.code}{posPoint.warehouse_name?` · ${posPoint.warehouse_name}`:""}</small></span>
      {pointChooserBusy&&<RefreshCw className="size-4 shrink-0 animate-spin"/>}
     </Button>)}
    </div>
   </DialogContent>
  </Dialog>
  {noPoints&&<div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-center text-lg font-bold text-amber-800">{licenseBlocked?tr(licenseBlocked):tr("يجب تعريف نقطة بيع اولا")}</div>}
  <div className="pos-topbar">
  <header className="pos-toolbar">
   <div className="pos-identity"><span className="pos-brand"><ShoppingBag size={25}/></span><div><h1>{tr("الكاشير")}</h1></div><button type="button" className="pos-theme-button" title={tr("مظهر الكاشير")} aria-label={tr("مظهر الكاشير")} onClick={()=>setThemeOpen(true)}><Palette size={15}/><span>{tr("المظهر")}</span></button></div>
   <nav className="pos-toolbar-actions" aria-label={tr("إجراءات نقطة البيع")}>
    <button type="button" title={tr("جديد")} onClick={()=>requestTransactionAction(()=>{resetTransaction();setMode("sale");setHistorySelected(null);requestAnimationFrame(()=>searchRef.current?.focus())})} disabled={saving||draftSaving||pricingBusy}><Plus size={16}/>{tr("جديد")}</button>
    <button type="button" className="pos-primary-tool" onClick={openCheckout} disabled={!cart.length||saving}><CreditCard size={16}/>{tr("الدفع والحفظ ")}<kbd>F3</kbd></button>
    <button type="button" title={tr("الفواتير")} onClick={()=>requestTransactionAction(()=>void ensurePosPermission("history").then(ok=>{if(ok)void loadHistory()}))}><History size={16}/>{tr("الفواتير ")}<kbd>F4</kbd></button>
    <button type="button" onClick={()=>void saveDraft()} disabled={!cart.length||saving||draftSaving||editingInvoiceId!==null} title={editingInvoiceId!==null?tr("لا يمكن حفظ فاتورة محفوظة كمسودة"):tr("حفظ كمسودة")}><Bookmark size={16}/>{tr("حفظ كمسودة")}</button>
    <button type="button" title={tr("بحث المسودات")} onClick={()=>requestTransactionAction(()=>void loadDrafts())} disabled={draftLoading}><FolderOpen size={16}/>{tr("بحث المسودات")}</button>
    <button type="button" title={tr("العهدة")} onClick={()=>requestTransactionAction(()=>void openCustodyDialog())}><HandCoins size={16}/>{tr("العهدة ")}<kbd>F2</kbd></button>
    <PosOnlineOrdersButton variant="nav" pointId={pointId} activeOrderId={onlineOrderId} onLoad={loadOnlineOrder}/>
    <button type="button" title={tr("مزامنة")} onClick={()=>void syncPending()} disabled={syncing||!online}><RefreshCw size={16} className={cn(syncing&&"animate-spin")}/>{tr("مزامنة")}{pendingCount>0&&<span className="pos-badge">{pendingCount}</span>}</button>
   </nav>
   <span className={cn("pos-connection",!online&&"is-offline")} role="status" title={online?tr("متصل"):tr("غير متصل")} aria-label={online?tr("متصل"):tr("غير متصل")}>{online?<Wifi size={15}/>:<WifiOff size={15}/>} {online?tr("متصل"):tr("غير متصل")}</span>
  </header>
  <section className="pos-overview">
   <div className="pos-context" title={cart.length?tr("احفظ الفاتورة الحالية أو ألغها قبل تغيير نقطة البيع"):undefined}>
    <label htmlFor="pos-point">{tr("نقطة البيع الحالية")}</label>
    <PrimeDropdown inputId="pos-point" value={pointId||null} options={points.map(p=>({label:`${p.code} — ${p.name}`,value:p.id}))} optionLabel="label" optionValue="value" placeholder={tr("اختر نقطة البيع")} filter={points.length>6} disabled={cart.length>0||saving||pointChooserBusy} className="pos-point-dropdown w-full" panelClassName="invoice-currency-dropdown-panel pos-point-panel" appendTo={typeof document!=="undefined"?document.body:undefined} onChange={(event:any)=>{const selected=points.find(posPoint=>posPoint.id===Number(event.value));if(selected&&selected.id!==pointId)void choosePoint(selected)}}/>
   </div>
   <div className="pos-shift"><div><UserRound size={15}/><b>{user?.fullName||user?.username||tr("الكاشير")}</b><time dateTime={today()}>{today()}</time></div><div><Warehouse size={15}/><span>{point?.warehouse_name||tr("المخزن")}</span><span className={cn("pos-shift-state",!session&&"is-closed")}><span/>{session?tr("العهدة مفتوحة"):tr("العهدة مغلقة")}</span></div></div>
   <div className={`pos-net${mode==="sale"&&cart.length&&total>0&&Math.floor(total)<round(total)?" cursor-pointer select-none":""}`} role="button" tabIndex={-1} title={mode==="sale"?tr("انقر لتقريب الصافي للأسفل (نصف ثم عدد صحيح) — الفرق يُضاف لخصم الفاتورة"):undefined} onClick={()=>void roundTotalDown()}><span className="pos-net-icon"><WalletCards size={25}/></span><div><span>{mode==="return"?tr("الصافي للاسترجاع"):mode==="gift"?tr("إجمالي الهدية"):tr("الصافي للدفع")}</span><strong><bdi>{total.toFixed(2)}</bdi> <small>{point?.currency_code}</small></strong></div></div>
  </section>
  </div>
  <PosThemeDialog open={themeOpen} theme={posTheme} onPreview={setPosTheme} onClose={()=>setThemeOpen(false)} notify={(text,type="success")=>setMessage({type,text})}/>
  {message&&<div role="status" className={cn("pos-message",message.type==="error"&&"is-error")}><span>{message.text}</span><button aria-label={tr("إغلاق الرسالة")} onClick={()=>setMessage(null)}><X size={16}/></button></div>}
  <main className="pos-layout" data-mobile-pane={mobilePane} data-catalog={catalogHidden?"hidden":"shown"}>
   <button type="button" className="pos-catalog-handle" aria-pressed={!catalogHidden} onClick={toggleCatalog} aria-label={catalogHidden?tr("إظهار الأصناف والتصنيفات"):tr("إخفاء الأصناف والتصنيفات (توسيع الفاتورة)")} title={catalogHidden?tr("إظهار الأصناف والتصنيفات"):tr("إخفاء الأصناف والتصنيفات (توسيع الفاتورة)")}>{catalogHidden?<ChevronLeft size={18}/>:<ChevronRight size={18}/>}</button>
   <section className="pos-catalog">
    <div className="pos-catalog-head">
     <div className="pos-search-field"><Search size={19}/><Input aria-label={tr("البحث باسم الصنف")} value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==="F10"){e.preventDefault();e.stopPropagation();openItemSearch(e.currentTarget.value)}}} placeholder={tr("ابحث باسم الصنف… (F10 بحث)")}/>{query&&<button type="button" aria-label={tr("مسح البحث")} onClick={()=>setQuery("")}><X size={16}/></button>}{voice.supported&&<button type="button" className={`pos-item-search-btn pos-mic-btn${voice.listening?" is-listening":""}`} aria-pressed={voice.listening} aria-label={voice.listening?tr("إيقاف البحث الصوتي"):tr("بحث صوتي")} title={voice.listening?tr("تحدّث الآن… قل اسم الصنف"):tr("بحث صوتي")} onClick={voice.toggle}>{voice.listening?<MicOff size={16}/>:<Mic size={16}/>}</button>}<button type="button" className="pos-item-search-btn" aria-label={tr("بحث الأصناف (F10)")} title={tr("بحث الأصناف (F10)")} onClick={()=>openItemSearch(query)} disabled={pricingBusy||Boolean(historySelected)}><Search size={16}/><span>{tr("بحث")}</span></button></div>
     <span className="pos-count">{shown.length}{tr(" صنف")}</span>
    </div>
    {<div className="pos-categories-bar" ref={categoriesBarRef}><button type="button" className="pos-categories-arrow" aria-label={tr("التصنيفات السابقة")} onClick={()=>categoriesRef.current?.scrollBy({left:260,behavior:"smooth"})}><ChevronRight size={18}/></button><div ref={categoriesRef} className="pos-categories" aria-label={tr("تصنيفات الأصناف")} onWheel={event=>{if(Math.abs(event.deltaY)>Math.abs(event.deltaX))event.currentTarget.scrollLeft-=event.deltaY}}><button type="button" aria-pressed={category==="all"} onClick={()=>setCategory("all")} title={tr("كل الأصناف")}><ShoppingBag size={16} aria-hidden="true"/><span>{tr("الكل")}</span><small>{productsForSale.length}</small></button>{groupMenu.roots.map(group=>{const label=group.id==="0"?tr(group.name):group.name,open=groupMenu.openPath.has(group.id);return <button type="button" key={group.id} ref={element=>{if(element)rootButtons.current.set(group.id,element);else rootButtons.current.delete(group.id)}} className={cn("is-toned",groupMenu.selectedRoot===group.id&&category!==group.id&&"has-selected")} style={{["--cat-tone" as string]:solidTone(label)}} aria-pressed={category===group.id} aria-expanded={group.hasChildren?open:undefined} onClick={()=>groupMenu.pick(group)} title={label}><i aria-hidden="true">{groupLetter(label)}</i><span>{label}</span><small>{group.count}</small>{group.hasChildren&&<b className="pos-cat-toggle" aria-hidden="true">{open?<Minus size={13}/>:<Plus size={13}/>}</b>}</button>})}</div><button type="button" className="pos-categories-arrow" aria-label={tr("التصنيفات التالية")} onClick={()=>categoriesRef.current?.scrollBy({left:-260,behavior:"smooth"})}><ChevronLeft size={18}/></button>{groupDropAt&&groupMenu.dropdown.length>0&&<div className="pos-cat-drop" role="menu" style={{top:groupDropAt.top,insetInlineStart:groupDropAt.start}}>{groupMenu.dropdown.map(row=>{const open=groupMenu.openPath.has(row.id);return <button type="button" key={row.id} className="is-toned" style={{["--cat-tone" as string]:solidTone(row.name),marginInlineStart:row.depth?`${Math.min(row.depth,3)*14}px`:undefined}} aria-pressed={category===row.id} aria-expanded={row.node.hasChildren?open:undefined} onClick={()=>groupMenu.pick(row.node)} title={row.name}><i aria-hidden="true">{groupLetter(row.name)}</i><span>{row.name}</span><small>{row.count}</small>{row.node.hasChildren&&<b className="pos-cat-toggle" aria-hidden="true">{open?<Minus size={13}/>:<Plus size={13}/>}</b>}</button>})}</div>}</div>}
    <div className="pos-products" aria-busy={loading}>{loading?<div className="pos-empty"><RefreshCw className="animate-spin"/>{tr("جاري تحميل الأصناف…")}</div>:shown.length?shown.slice(0,visibleLimit).map(p=><button key={p.id} onClick={()=>add(p)} className="pos-product" aria-label={tr("إضافة {0}", p.name)} disabled={pricingBusy}>
     <div className={cn("pos-product-visual",!p.image&&"is-toned")} style={p.image?undefined:{background:toneFor(p.category)}}><span className={cn("pos-product-icon",p.image&&"has-image")}>{p.image?<img src={p.image} alt="" loading="lazy" decoding="async"/>:<span className="pos-product-initials">{initials(p.name)}</span>}</span><small className={cn("pos-stock",p.available<=0&&"is-unavailable")}><span/>{p.available<=0?tr("نفد"):`${p.available} ${p.unitName||""}`}</small><span className="pos-product-add" aria-hidden="true"><Plus size={16}/></span></div>
     <div className="pos-product-details"><b>{p.name}</b><small className="pos-product-code" dir="ltr">{p.code}</small>{/* صنف له «متغيرات وخصائص»: السعر في نافذة الاختيار لا على البطاقة */}{p.addonGroups?.length?<strong><small>{tr("حسب الاختيار")}</small></strong>:<strong><bdi>{p.price.toFixed(2)}</bdi><small>{point?.currency_code}</small></strong>}</div>
    </button>):<div className="pos-empty"><span className="pos-empty-icon"><Search size={30}/></span><h3>{tr("لا توجد أصناف مطابقة")}</h3><button className="pos-tool" onClick={()=>{setQuery("");setCategory("all")}}>{tr("مسح البحث والتصنيف")}</button></div>}</div>
    {shown.length>visibleLimit&&<button className="pos-tool pos-more" onClick={()=>setVisibleLimit(limit=>limit+180)}>{tr("عرض المزيد (")}{shown.length-visibleLimit})</button>}
   </section>
   <section className="pos-sale">
    <div className="pos-panel-heading"><div className="pos-panel-title"><span className="pos-heading-icon"><ShoppingCart size={18}/></span><div><h2>{historySelected?tr("عرض الفاتورة {0}", historySelected.vch_code):mode==="return"?tr("مردود مبيعات"):mode==="gift"?tr("هدية"):tr("الفاتورة الحالية")}</h2><p>{historySelected?tr("{0} أصناف", historySelected.items?.length||0):tr("{0} أصناف · {1} وحدات", cart.length, cart.reduce((s,l)=>s+l.quantity,0))}</p></div></div><span className={cn("pos-mode-badge",`is-${mode}`)}>{historySelected?tr("عرض"):editingInvoiceId?tr("تعديل"):mode==="return"?tr("مردود"):mode==="gift"?tr("هدية"):tr("بيع جديد")}</span></div>
    {!historySelected&&<div className="pos-parties">{(["customer","salesman"] as const).map(kind=><PosPartyButton key={kind} kind={kind} selected={kind==="customer"?catalog.customers.find(c=>c.id===customerId):(catalog.salesmen||[]).find(c=>c.id===salesmanId)} onOpen={()=>setPartyPicker(kind)} onClear={()=>kind==="customer"?selectCustomer(null):setSalesmanId(null)}/>)}</div>}
    <div className="pos-search-field pos-barcode-field"><Barcode size={21}/><Input ref={searchRef} autoFocus {...barcodeKeyboard.props} aria-label={tr("إدخال باركود الصنف")} value={barcodeQuery} onChange={e=>setBarcodeQuery(e.target.value)} onKeyDown={e=>{if(e.key==="F10"){e.preventDefault();e.stopPropagation();openItemSearch(e.currentTarget.value)}else if(e.key==="Enter"){e.preventDefault();if(!e.nativeEvent.isComposing)searchEnter()}}} placeholder={tr("امسح أو أدخل الباركود ثم Enter… (F10 بحث)")}/><button type="button" className="pos-item-search-btn" aria-label={tr("بحث الأصناف (F10)")} title={tr("بحث الأصناف (F10)")} onClick={()=>openItemSearch(barcodeQuery)} disabled={pricingBusy||Boolean(historySelected)}><Search size={16}/><span>{tr("بحث")}</span></button>{barcodeKeyboard.touch&&<button type="button" className="pos-item-search-btn" aria-label={tr("قراءة الباركود بالكاميرا")} title={tr("قراءة الباركود بالكاميرا")} onClick={()=>setCameraOpen(true)} disabled={pricingBusy||Boolean(historySelected)}><Camera size={16}/></button>}{canCreateItem&&<button type="button" className="pos-item-search-btn" aria-label={tr("تعريف صنف جديد")} title={tr("تعريف صنف جديد")} onClick={openNewItem}><PackagePlus size={16}/><span>{tr("صنف جديد")}</span></button>}</div>{cameraOpen&&<CameraBarcodeScanner open onClose={()=>setCameraOpen(false)} onDetected={code=>{setCameraOpen(false);setBarcodeQuery(code);searchEnter(code)}}/>}
    <div className="pos-cart" ref={cartRef} aria-label={tr("أصناف الفاتورة")}>
     {historySelected?<div className="pos-history-view">
      <div className="pos-history-nav">
       <Button size="icon" variant="outline" disabled={historyIndex<=0} onClick={()=>moveHistory(0)} aria-label={tr("أول فاتورة")}><ChevronsRight size={16}/></Button>
       <Button size="icon" variant="outline" disabled={historyIndex<=0} onClick={()=>moveHistory(historyIndex-1)} aria-label={tr("الفاتورة السابقة")}><ChevronRight size={16}/></Button>
       <span>{historyIndex>=0?`${historyIndex+1} / ${historyRows.length}`:"—"}</span>
       <Button size="icon" variant="outline" disabled={historyIndex<0||historyIndex>=historyRows.length-1} onClick={()=>moveHistory(historyIndex+1)} aria-label={tr("الفاتورة التالية")}><ChevronLeft size={16}/></Button>
       <Button size="icon" variant="outline" disabled={historyIndex<0||historyIndex>=historyRows.length-1} onClick={()=>moveHistory(historyRows.length-1)} aria-label={tr("آخر فاتورة")}><ChevronsLeft size={16}/></Button>
      </div>
      <div className="pos-history-actions">
       <Button size="sm" variant="outline" disabled={!historySelected.items?.length||historyDeleting} onClick={editHistoryInvoice}><Pencil size={15}/>{tr(" تعديل وحفظ")}</Button>
       <Button size="sm" variant="outline" disabled={!historySelected.items?.length} onClick={printHistoryInvoice}><Printer size={15}/>{tr("طباعة")}</Button>
       <Button size="sm" variant="outline" className="text-rose-700" disabled={Number(historySelected.id)<=0||historyDeleting} onClick={()=>void deleteHistoryInvoice(historySelected)}><Trash2 size={15}/>{tr("حذف ")}<kbd>F5</kbd></Button>
       <Button size="sm" variant="outline" onClick={()=>{setHistorySelected(null);setEditingInvoiceId(null);setEditingDraftId(null);requestAnimationFrame(()=>searchRef.current?.focus())}}><Plus size={15}/>{tr("فاتورة جديدة")}</Button>
      </div>
      <div className="pos-history-summary"><div><small>{tr("العميل")}</small><b>{historySelected.customer_name||tr("عميل نقدي")}</b></div><div><small>{tr("التاريخ")}</small><b>{String(historySelected.vch_date).slice(0,10)}</b></div><div><small>{tr("الإجمالي")}</small><b dir="ltr">{Number(historySelected.amount||0).toFixed(2)} {point?.currency_code}</b></div></div>
      {!!historySelected.payments?.length&&<div className="pos-history-payments">{historySelected.payments.map((payment,index)=><span key={index}>{payment.method==="cash"&&Number(payment.amount)<0?tr("الباقي للعميل"):paymentLabels[payment.method as PaymentKey]||payment.method}: {Math.abs(Number(payment.amount||0)).toFixed(2)}{payment.reference?` · ${payment.reference}`:""}</span>)}</div>}
      {(historySelected.items||[]).map((item,index)=><article key={item.id||index} className="pos-cart-line is-history"><div className="pos-line-name"><span className="pos-line-index">{index+1}</span><span className="pos-line-info"><b>{item.product_name||item.item_name||"—"}</b><small>{Number(item.qnty??item.quantity??0)} × {Number(item.price||0).toFixed(2)}</small></span><strong className="pos-line-total">{Number(item.total_price??item.line_amount??0).toFixed(2)}</strong></div></article>)}
      {!historySelected.items&&<p className="pos-history-loading">{tr("جاري تحميل تفاصيل الفاتورة...")}</p>}
     </div>:cart.length?cart.map((l,index)=>{const key=posCartLineKey(l),campaign=Number(campaignItems[index]?.campaign_discount||0),selected=selectedLineId===key;return <article key={key} data-line-key={key} className={cn("pos-cart-line",selected&&"is-selected",l.gift&&"is-gift")}>
      <button className="pos-line-name" aria-pressed={selected} onClick={()=>{setSelectedLineId(key);setQuantityEntry(String(l.quantity))}}>
       <span className="pos-line-index">{index+1}</span>
       <span className="pos-line-info"><b>{l.name}</b><small>{l.code}{l.barcode?` · ${l.barcode}`:""} · {l.price.toFixed(2)} / {l.unitName||tr("وحدة")}</small>{(l.gift||l.discount>0||campaign>0||!!l.addons?.length||!!l.note)&&<span className="pos-line-tags">{l.gift&&<i className="is-gift">{tr("هدية")}</i>}{l.discount>0&&<i>{tr("خصم ")}{Number(l.discount.toFixed(2))}%</i>}{campaign>0&&<i className="is-campaign">{tr("حملة −")}{campaign.toFixed(2)}</i>}{l.addons?.map(addon=><i key={`${addon.group}|${addon.value}`} className="is-addon">+ {addon.value}</i>)}{l.note&&<i>{l.note}</i>}</span>}</span>
       <strong className="pos-line-total">{round(l.price*l.quantity*(1-l.discount/100)-campaign).toFixed(2)}</strong>
      </button>
      <div className="pos-line-controls">
       <div className="pos-quantity"><button aria-label={tr("تقليل كمية {0}", l.name)} onClick={()=>changeQty(key,-1)}><Minus size={15}/></button><strong>{l.quantity}</strong><button aria-label={tr("زيادة كمية {0}", l.name)} onClick={()=>changeQty(key,1)}><Plus size={15}/></button></div>
       {(l.addonGroups?.length||l.addons?.length)?<button type="button" className="pos-item-discount" disabled={saving} onClick={()=>setAddonsLineKey(key)} aria-label={tr("إضافات {0}", l.name)}><Sparkles size={14}/><span>{tr("إضافات")}</span></button>:null}
       <button type="button" className="pos-item-discount" disabled={mode==="gift"||saving} onClick={()=>void ensurePosPermission("itemDiscount").then(ok=>{if(ok)setItemDiscountId(key)})} aria-label={tr("خصم الصنف {0}", l.name)}><Percent size={14}/><span>{l.discount?`${Number(l.discount.toFixed(2))}%`:tr("خصم")}</span></button>
       <button className="pos-remove" aria-label={tr("حذف {0}", l.name)} onClick={()=>{setCart(c=>c.filter(x=>posCartLineKey(x)!==key));if(selected){setSelectedLineId(null);setQuantityEntry("")}logCashierAction("حذف صنف من فاتورة","",l.name)}}><Trash2 size={16}/></button>
      </div>
     </article>}):<div className="pos-empty"><span className="pos-empty-icon"><ShoppingCart size={34}/><span className="pos-empty-plus"><Plus size={14}/></span></span><h3>{tr("فاتورتك جاهزة للبدء")}</h3><p>{tr("اختر صنفاً من الكتالوج أو امسح الباركود")}</p></div>}
    </div>
    {!historySelected&&<footer className="pos-ticket-footer">
     <div className="pos-totals">
      <div><span>{tr("مجموع الأصناف")}</span><b>{cart.reduce((s,l)=>s+l.price*l.quantity,0).toFixed(2)}</b></div>
      {cart.some(l=>l.discount>0)&&<div><span>{tr("خصم الأصناف")}</span><b>−{cart.reduce((s,l)=>s+l.price*l.quantity*l.discount/100,0).toFixed(2)}</b></div>}
      {(campaignItems.some(line=>Number(line.campaign_discount||0)>0)||campaignResult.invoiceDiscount>0)&&<div><span>{tr("خصم الحملات")}</span><b>−{(campaignItems.reduce((sum,line)=>sum+Number(line.campaign_discount||0),0)+campaignResult.invoiceDiscount).toFixed(2)}</b></div>}
      {invoiceDiscount>0&&<div><span>{tr("خصم الفاتورة")}</span><b>−{invoiceDiscount.toFixed(2)}</b></div>}{discountLimitExceeded&&<div className="text-rose-600"><span>{tr("الخصم اليدوي ")}{manualDiscountPercent.toFixed(2)}{tr("% يتجاوز الحد ")}{maxDiscountPercent}%</span><b>!</b></div>}{cardDiscount>0&&<div><span>{tr("خصم البطاقة ")}{discountCard?.card_number} ({Number(discountCard?.discount_percent)}%)</span><b>−{cardDiscount.toFixed(2)}</b></div>}{discountCard&&cardBelowMinimum&&mode==="sale"&&<div className="text-amber-600"><span>{tr("بطاقة ")}{discountCard.card_number}{tr(": الفاتورة أقل من ")}{Number(discountCard.min_invoice_amount).toFixed(2)}</span><b>—</b></div>}
      <div><span>{tr("الضريبة (ضمن السعر)")}</span><b>{tax.toFixed(2)}</b></div>
      <div className="pos-totals-due"><span>{mode==="return"?tr("إجمالي المبلغ للاسترجاع"):mode==="gift"?tr("إجمالي الهدية"):tr("إجمالي المبلغ للدفع")}</span><b><bdi>{total.toFixed(2)}</bdi> <small>{point?.currency_code}</small></b></div>
     </div>
     <div className="pos-control-row">
      {/* Floating dock: شريط الإجراءات دائماً، ولوحة الأرقام تظهر فقط أثناء تحديد سطر في السلة */}
      {cart.some(l=>posCartLineKey(l)===selectedLineId)&&<div className="pos-keypad"><div className="pos-keypad-entry"><Input id="pos-quantity-entry" aria-label={tr("كمية الصنف المحدد")} placeholder={tr("الكمية")} inputMode="decimal" value={quantityEntry} disabled={!cart.some(l=>posCartLineKey(l)===selectedLineId)} onChange={e=>setQuantityEntry(e.target.value)} onKeyDown={e=>e.key==="Enter"&&applyQuantity()}/><Button variant="outline" onClick={applyQuantity} disabled={!cart.some(l=>posCartLineKey(l)===selectedLineId)}>{tr("تطبيق")}</Button></div><div className="pos-keypad-keys" dir="ltr">{["1","2","3","4","5","6","7","8","9","⌫","0","."].map(key=><button key={key} disabled={!cart.some(l=>posCartLineKey(l)===selectedLineId)} aria-label={key==="⌫"?tr("مسح رقم"):key} onClick={()=>setQuantityEntry(v=>key==="⌫"?v.slice(0,-1):key==="."&&v.includes(".")?v:v+key)}>{key}</button>)}</div></div>}
      <nav className="pos-actions" aria-label={tr("إجراءات الفاتورة")}>{actions.slice(1).map(a=><button key={a.label} onClick={a.onClick} disabled={mode==="gift"&&a.label===tr("خصم")}><a.icon size={18}/><span>{a.label}</span>{a.shortcut&&<kbd>{a.shortcut}</kbd>}</button>)}</nav>
     </div>
     <button type="button" className="pos-pay-button" onClick={openCheckout} disabled={!cart.length||saving}>
      <span className="pos-pay-label"><CreditCard size={20}/>{mode==="return"?tr("استرجاع"):mode==="gift"?tr("تأكيد الهدية"):tr("الدفع")}<kbd>F3</kbd></span>
      <span className="pos-pay-amount"><strong><bdi>{total.toFixed(2)}</bdi> <small>{point?.currency_code}</small></strong><span className="pos-pay-arrow" aria-hidden="true"><ArrowLeft size={22}/></span></span>
     </button>
     {note&&<p className="pos-ticket-note"><StickyNote size={13}/>{note}</p>}
    </footer>}
   </section>
  </main>
  {/* الجوال: تبديل الأصناف/السلة + الإجمالي والدفع (يظهر فقط بعرض صغير — pos-workspace.css) */}
  <nav className="pos-mobile-bar" aria-label={tr("تنقل الكاشير على الجوال")}>
   <button type="button" className={cn(mobilePane==="catalog"&&"is-active")} onClick={()=>setMobilePane("catalog")}><PackageOpen size={18}/>{tr("الأصناف")}</button>
   <button type="button" className={cn(mobilePane==="cart"&&"is-active")} onClick={()=>setMobilePane("cart")}><ShoppingCart size={18}/>{tr("السلة")}{cart.length>0&&<span className="pos-badge">{cart.length}</span>}</button>
   <button type="button" className="pos-mobile-pay" onClick={openCheckout} disabled={!cart.length||saving}><CreditCard size={18}/><span><bdi>{total.toFixed(2)}</bdi> <small>{point?.currency_code}</small></span></button>
  </nav>

 {partyPicker&&<PosPartyPicker title={partyPicker==="customer"?tr("بحث الحساب"):tr("بحث المندوب")} rows={partyPicker==="customer"?catalog.customers:catalog.salesmen||[]} onClose={()=>setPartyPicker(null)} remoteRows={partyPicker==="customer"?searchCustomerAccounts:undefined} onSelect={(id,party)=>{if(partyPicker==="customer")selectCustomer(id,catalog.customers.find(row=>row.id===id)||(party?addCustomerRow(party):undefined));else setSalesmanId(id);setPartyPicker(null)}}/>}
 <PosPaymentDetailsDialog open={checkoutOpen} onOpenChange={open=>{setCheckoutOpen(open);if(!open)pendingActionRef.current=null}} mode={mode} total={total} currencyCode={point?.currency_code||""} pointCurrencyId={Number(point?.currency_id||0)} currencies={catalog.currencies} customers={catalog.customers} customerId={customerId} onCustomerChange={id=>selectCustomer(id)} onCustomerAccount={account=>{const customer=addCustomerRow(account);selectCustomer(customer.id,customer)}} banks={catalog.banks} branches={catalog.bankBranches} cardTypes={catalog.cardTypes.filter(card=>Number(card.currency_id)===Number(point?.currency_id))} payments={payments} cashAmounts={cashCurrencyAmounts} onCashChange={updateCashCurrency} onPaymentAmount={(method,value,currencyId)=>{updatePayment(method,value,undefined,currencyId);setCheckoutError("")}} onPaymentField={updatePaymentField} pinpadBatch={session?.id??""} aidPointId={aidEnabled&&mode==="sale"?pointId:null} onLoyaltyPick={loyaltyConfig?()=>setLoyaltyOpen(true):undefined} loyaltyLabel={loyaltyMember?`${loyaltyMember.name||loyaltyMember.phone} · ${loyaltyMember.points_balance} ${tr("نقطة")}`:undefined} loyalty={loyaltyMember&&loyaltyConfig&&mode==="sale"?{member:loyaltyMember,config:loyaltyConfig,cap:loyaltyRedeemCap(loyaltyMember,loyaltyConfig,total)}:null} aidLines={(()=>{const lines=campaignItems.map(l=>({product_id:l.id,amount:Math.max(0,l.price*l.quantity*(1-l.discount/100)-Number(l.campaign_discount||0))})),sum=lines.reduce((s,l)=>s+l.amount,0),factor=sum>0?Math.min(1,total/sum):0;return lines.map(l=>({...l,amount:round(l.amount*factor)}))})()} onConfirm={()=>void finish()} onSavedClose={()=>{if(!focusBarcodeAfterSaveRef.current)return false;focusBarcodeAfterSaveRef.current=false;searchRef.current?.focus();return true}} busy={saving} error={checkoutError}/>
 <PosStartSessionDialog open={custodyOpen&&!session&&!!point&&!noPoints} onOpenChange={setCustodyOpen} userName={user?.fullName||user?.username||""} currency={point?.currency_name||""} amount={custodyAmount} onAmountChange={setCustodyAmount} currencies={catalog.currencies} amounts={custodyAmounts} onCurrencyAmountChange={(currencyId,amount)=>setCustodyAmounts(current=>({...current,[currencyId]:amount}))} busy={saving} online={online} error={custodyError} pending={pendingHandovers} activeShift={activePointShift} onConfirm={(sourceId,shiftGuid)=>void custody(sourceId,shiftGuid)}/>
 {tobacco&&pointId&&<PosTobaccoDialog mode={tobacco.mode} pointId={pointId} onCancel={()=>{const cancel=tobacco.cancel;setTobacco(null);cancel?.()}} onDone={lines=>{if(tobacco.mode==="handover")tobaccoHandoverRef.current=lines;const resume=tobacco.resume;setTobacco(null);if(tobacco.mode==="open")setMessage({type:"success",text:tr("تم استلام عهدة الدخان")});else{setMessage({type:"success",text:tr("تم تسليم عهدة الدخان")});resume?.()}}}/>}
 <PosHandoverDialog open={custodyOpen&&!!session} onOpenChange={setCustodyOpen} session={session} userName={user?.fullName||user?.username||""} currencyCode={point?.currency_code||""} currencies={catalog.currencies} action={custodyAction} onActionChange={action=>void changeCustodyAction(action)} amount={custodyAmount} onAmountChange={setCustodyAmount} currencyId={custodyCurrencyId||Number(point?.currency_id||catalog.currencies[0]?.currency_id)} onCurrencyIdChange={setCustodyCurrencyId} amounts={custodyAmounts} onCurrencyAmountChange={(id,amount)=>{custodyAmountsEditedRef.current=true;setCustodyAmounts(current=>({...current,[id]:amount}))}} movementAmounts={movementAmounts} onMovementAmountChange={(id,amount)=>setMovementAmounts(current=>({...current,[id]:amount}))} note={custodyNote} onNoteChange={setCustodyNote} onConfirm={()=>void custody()} busy={saving} error={custodyError}/>
 <LoyaltyMemberDialog open={loyaltyOpen} onOpenChange={setLoyaltyOpen} member={loyaltyMember} config={loyaltyConfig} onSelect={member=>{setLoyaltyMember(member);if(!member||member.id!==loyaltyMember?.id)updatePayment("loyalty_points",0)}}/>
 {cardOpen&&<div className="fixed inset-0 z-[95] grid place-items-center bg-slate-950/40 p-4" dir={appDir()} onMouseDown={e=>{if(e.target===e.currentTarget)setCardOpen(false)}}><div className="w-full max-w-sm rounded-2xl bg-white p-4 shadow-2xl dark:bg-slate-900"><div className="mb-3 flex items-center gap-2 text-base font-bold"><BadgePercent className="h-5 w-5 text-teal-600"/>{tr("بطاقة خصم")}</div>{discountCard&&<div className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-800 dark:bg-teal-400/10 dark:text-teal-200"><span>{tr("المطبّقة: ")}{discountCard.card_number} — {Number(discountCard.discount_percent)}% — {discountCard.customer_name}</span><button type="button" className="text-xs font-semibold text-rose-600 hover:underline" onClick={()=>{setDiscountCard(null);setCardOpen(false)}}>{tr("إزالة")}</button></div>}<label className="mb-1 block text-xs text-slate-500">{tr("امسح أو اكتب رقم البطاقة")}</label><input autoFocus dir="ltr" className="h-10 w-full rounded-lg border px-3 text-start font-mono" value={cardNumberInput} onChange={e=>setCardNumberInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();void applyCardNumber()}else if(e.key==="Escape"){e.preventDefault();setCardOpen(false)}}}/>{cardError&&<p className="mt-2 rounded-md bg-rose-50 px-2 py-1 text-xs text-rose-700">{cardError}</p>}<div className="mt-3 flex justify-end gap-2"><button type="button" className="h-9 rounded-lg border px-3 text-sm" onClick={()=>setCardOpen(false)}>{tr("إغلاق")}</button><button type="button" disabled={cardBusy||!cardNumberInput.trim()} className="h-9 rounded-lg bg-teal-600 px-4 text-sm font-semibold text-white disabled:opacity-50" onClick={()=>void applyCardNumber()}>{cardBusy?tr("جاري التحقق..."):tr("تطبيق")}</button></div></div></div>}{discountOpen&&<PosDiscountDialog subtotal={subtotal} itemDiscount={cart.reduce((sum,line)=>sum+line.price*line.quantity*line.discount/100,0)} customer={catalog.customers.find(c=>c.id===customerId)?.name||tr("عميل نقدي")} maximum={invoiceDiscountMaximum} initialPercent={discountValue} onApply={percent=>{setDiscountValue(percent);setDiscountOpen(false);logCashierAction("اضافة خصم","",`${percent}%`)}} onClose={()=>setDiscountOpen(false)}/>}
 {extrasPick&&<ExtrasWizard open title={extrasPick.p.name} price={extrasPick.price} currency={point?.currency_code||""} extras={extrasPick.p.extras||[]} onCancel={()=>{setExtrasPick(null);requestAnimationFrame(()=>searchRef.current?.focus())}} onDone={addPickedExtras}/>}
 {attrPick&&<AddonsDialog basePrice={attrPick.p.price} open onOpenChange={open=>{if(!open){setAttrPick(null);requestAnimationFrame(()=>searchRef.current?.focus())}}} title={attrPick.p.name} groups={attrPick.p.addonGroups||[]} selected={[]} note="" onSave={addPickedAttributes}/>}
 {addonsLineKey&&(()=>{const line=cart.find(row=>posCartLineKey(row)===addonsLineKey);if(!line)return null;return <AddonsDialog basePrice={Math.round((Number(line.price)-addonsPriceDelta(line.addonGroups,line.addons))*10000)/10000} open onOpenChange={open=>{if(!open)setAddonsLineKey(null)}} title={line.name} groups={line.addonGroups||[]} selected={(line.addons||[]).filter(addon=>!isExtraAddon(addon))} note={line.note||""} onSave={(picked,lineNote)=>{const lineId=line.lineId||makeId();const addons=[...picked,...(line.addons||[]).filter(addon=>isExtraAddon(addon))];setCart(rows=>rows.map(row=>posCartLineKey(row)===addonsLineKey?{...row,addons,note:lineNote,lineId,price:Math.max(0,Math.round((Number(row.price)-addonsPriceDelta(row.addonGroups,row.addons)+addonsPriceDelta(row.addonGroups,addons))*10000)/10000)}:row));if(selectedLineId===addonsLineKey)setSelectedLineId(lineId);setAddonsLineKey(null)}}/>})()}
 {discountLine&&<PosItemDiscountDialog key={itemDiscountId} itemName={discountLine.name} gross={discountLineRemaining} maximum={discountLineRemaining>0?Math.max(0,Math.min(100,Math.floor((grossBeforeDiscounts-(itemDiscountAmount-discountLineGross*Number(discountLine?.discount||0)/100)-invoiceDiscount)/discountLineRemaining*10000)/100)):100} initialPercent={discountLineInitialPercent} onApply={percent=>{const regularDiscountAmount=discountLineRemaining*percent/100;const regularDiscountPercent=discountLineGross>0?regularDiscountAmount/discountLineGross*100:0;setCart(lines=>lines.map(line=>posCartLineKey(line)===itemDiscountId?{...line,discount:regularDiscountPercent}:line));setItemDiscountId(null);logCashierAction("اضافة خصم صنف","",`${discountLine.name} ${regularDiscountAmount.toFixed(2)}`)}} onClose={()=>setItemDiscountId(null)}/>}
 <Dialog open={noteOpen} onOpenChange={setNoteOpen}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{tr("ملاحظة الفاتورة")}</DialogTitle></DialogHeader><textarea value={note} onChange={e=>setNote(e.target.value)} rows={5} className="w-full rounded-xl border p-3"/><DialogFooter><Button onClick={()=>setNoteOpen(false)}>{tr("حفظ الملاحظة")}</Button></DialogFooter></DialogContent></Dialog>
 {/* نافذة "بحث الأصناف" الموحّدة (نفس شاشات الحركات)؛ المختار يُضاف من كتالوج النقطة بسعرها وعملتها ووحدتها */}
 <ProductSearchPopup hiddenProductIds={hiddenProductIds} visible={itemSearchOpen} searchText={itemSearchSeed} priceCategoryId={Number(point?.price_category_id)||0} productTypes={[1]} ShowSelect onClose={()=>{setItemSearchOpen(false);requestAnimationFrame(()=>searchRef.current?.focus())}} onSelect={(selected:any[])=>{
  const missing:string[]=[]
  for(const row of selected){
   const product=productsForSale.find(item=>item.id===Number(row.id))
   if(!product){missing.push(String(row.product_name||row.product_code||row.id));continue}
   const unitId=Number(row.selected_unit?.unit_id)||null
   const unit=unitId?product.unitPrices?.find(option=>option.unitId===unitId):undefined
   add(unit?{...product,unitId:unit.unitId,unitName:unit.unitName||product.unitName,price:unit.price}:product)
  }
  if(missing.length)toast({title:tr("أصناف غير متاحة في هذه النقطة"),description:missing.join("، "),variant:"destructive"})
 }}/>
 <Dialog open={draftNoteOpen} onOpenChange={open=>{if(!open&&!draftSaving)setDraftNoteOpen(false)}}><DialogContent dir={appDir()} className="max-w-md" onKeyDown={event=>{if(event.key==="F3"){event.preventDefault();void confirmDraftSave()}}}><DialogHeader><DialogTitle>{tr("ملاحظة المسودة")}</DialogTitle><DialogDescription>{tr("أدخل ملاحظة للمسودة قبل الحفظ. الملاحظة مطلوبة.")}</DialogDescription></DialogHeader><textarea autoFocus value={draftNote} onChange={event=>{setDraftNote(event.target.value);setDraftNoteError("")}} rows={5} placeholder={tr("اكتب ملاحظة المسودة...")} className="w-full rounded-xl border p-3"/>{draftNoteError&&<p className="text-sm text-rose-600">{draftNoteError}</p>}<DialogFooter><Button variant="outline" onClick={()=>setDraftNoteOpen(false)} disabled={draftSaving}><X className="me-2 h-4 w-4"/>{tr("خروج")}</Button><Button onClick={()=>void confirmDraftSave()} disabled={draftSaving}>{draftSaving?tr("جاري الحفظ..."):tr("موافق")}<kbd className="ms-2 rounded bg-white/20 px-1.5 text-xs">F3</kbd></Button></DialogFooter></DialogContent></Dialog>
 <Dialog open={returnChoiceOpen} onOpenChange={setReturnChoiceOpen}><DialogContent dir={appDir()} className="max-w-md"><DialogHeader><DialogTitle>{tr("هل تريد عمل مردود من فاتورة؟")}</DialogTitle><DialogDescription>{tr("اختر نعم لربط المردود بفاتورة مبيعات سابقة، أو لا لإضافة الأصناف يدوياً.")}</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={startManualReturn}>{tr("لا")}</Button><Button onClick={startInvoiceReturn}>{tr("نعم")}</Button></DialogFooter></DialogContent></Dialog>
 <PosReturnFromInvoiceDialog open={returnSourceOpen} onOpenChange={open=>{setReturnSourceOpen(open);if(!open){setReturnSourceInvoice(null);setReturnSourceError("")}}} invoices={returnSourceInvoices} query={returnSourceQuery} onQueryChange={setReturnSourceQuery} onSearch={()=>void loadReturnSourceInvoices()} loadingInvoices={returnSourceLoading} error={returnSourceError} selectedInvoice={returnSourceInvoice} loadingItems={returnSourceLoadingItems} onSelectInvoice={invoice=>void selectReturnSourceInvoice(invoice)} onBack={()=>{setReturnSourceInvoice(null);setReturnSourceError("")}} onAddItems={addSelectedReturnItems} currencyCode={point?.currency_code||""}/>
 <PosInvoiceHistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} rows={historyRows} query={historyQuery} onQueryChange={setHistoryQuery} scope={historyScope} onScopeChange={scope=>{setHistoryScope(scope);void loadHistory(historyQuery,scope)}} onSearch={()=>void loadHistory(historyQuery,historyScope)} onSelect={row=>void selectHistoryInvoice(row)} loading={historyLoading} error={historyError} currencyCode={point?.currency_code||""} hasShift={!!session?.id}/>
 <Dialog open={draftOpen} onOpenChange={setDraftOpen}><DialogContent dir={appDir()} className="flex max-h-[88dvh] w-[min(94vw,680px)] max-w-none flex-col overflow-hidden p-0"><DialogHeader className="shrink-0 border-b bg-amber-50 px-5 py-4 text-start"><DialogTitle className="flex items-center gap-2 text-base"><FolderOpen className="h-5 w-5 text-amber-700"/>{tr("بحث المسودات")}</DialogTitle><DialogDescription>{tr("اختر مسودة لاستكمالها في الكاشير. المسودة لا تنشئ فاتورة حتى تضغط الدفع والحفظ.")}</DialogDescription></DialogHeader><div className="shrink-0 border-b bg-white p-3"><Input value={draftQuery} onChange={event=>setDraftQuery(event.target.value)} placeholder={tr("ابحث برقم المسودة أو العميل أو الملاحظة...")} /></div>{draftError&&<p className="mx-4 mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{draftError}</p>}<div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-3">{draftLoading?<p className="py-12 text-center text-sm text-slate-500">{tr("جاري تحميل المسودات...")}</p>:visibleDraftRows.length?visibleDraftRows.map(draft=><button key={draft.id} type="button" onClick={()=>openDraft(draft)} className="mb-2 flex w-full items-center justify-between gap-3 rounded-xl border bg-white p-3 text-start transition hover:border-amber-400 hover:bg-amber-50"><div className="min-w-0"><strong>{draft.draft_code}</strong><p className="mt-1 text-xs text-slate-500">{draft.customer_name||tr("عميل نقدي")} · {Array.isArray(draft.items)?draft.items.length:0}{tr(" أصناف")}</p><p className="mt-1 truncate text-sm text-slate-700">{draft.note||tr("بدون ملاحظة")}</p></div><span className="shrink-0 text-xs text-slate-500">{String(draft.updated_at||draft.created_at||"").slice(0,16).replace("T"," ")}</span></button>):<p className="py-12 text-center text-sm text-slate-500">{tr("لا توجد مسودات مطابقة")}</p>}</div></DialogContent></Dialog>
 <Dialog open={Boolean(receipt)} onOpenChange={o=>!o&&setReceipt(null)}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{receipt?.mode==="return"?tr("تم حفظ المردود"):receipt?.mode==="gift"?tr("تم إصدار سند الهدية"):tr("تمت عملية البيع")}</DialogTitle><DialogDescription>{receipt?.pending?tr("نسخة محلية بانتظار المزامنة"):receipt?.mode==="gift"?tr("تم إخراج الهدية من المخزون"):tr("تم اعتماد الحركة والمخزون والمدفوعات")}</DialogDescription></DialogHeader><div className="rounded-2xl bg-slate-950 p-5 text-center text-white"><small className="text-slate-400">{tr("رقم الحركة")}</small><p className="text-xl font-black text-emerald-300">{receipt?.code}</p><p className="mt-4 text-3xl font-black">{receipt?.total.toFixed(2)} {point?.currency_code}</p></div><DialogFooter><Button variant="outline" onClick={()=>setReceipt(null)}>{tr("عملية جديدة")}</Button><Button onClick={print}><Printer className="me-2 h-4 w-4"/>{tr("طباعة")}</Button></DialogFooter></DialogContent></Dialog>
 </div>
}

// معاينة طباعة فاتورة الكاشير على الجوال داخل نفس الصفحة: إطار بمحتوى الفاتورة + طباعة / إغلاق.
// تُطلب الطباعة تلقائياً مرة عند اكتمال التحميل؛ زر "طباعة" يعيدها، و"إغلاق" يعود للكاشير.
function Field({label,children}:any){return <div className="space-y-1.5"><Label>{label}</Label>{children}</div>}
