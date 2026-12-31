"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useRef, useState } from "react"
import { useReportAccess } from "@/components/auth/use-report-access"
import { useFileSectionAccess } from "@/components/auth/use-file-access"
import { NoonMark } from "@/components/brand/noon-logo"
import { useTransactionSectionAccess } from "@/components/auth/transaction-access-gate"
import { useCompanyModuleAccess } from "@/components/auth/use-company-modules"
import { cn } from "@/lib/utils"
import { LayoutDashboard, Users, ShoppingCart, FileText, Settings, ChevronDown, Package, Truck, BarChart3, DollarSign, UserCheck, Printer, Shield, Palette, Building, MapPin, Archive, TrendingUp, Unlock, Sparkles, Lightbulb, MailOpen, ListChecks, DatabaseZap, SendHorizontal, Landmark, Hospital, Stethoscope, HeartPulse, FlaskConical, ScanLine, ClipboardPlus, Car, IdCard, Wallet, Receipt, ArrowDownCircle, ArrowUpCircle, CreditCard, BookOpen, FilePlus2, FileMinus2, ArrowLeftRight, WalletCards, KanbanSquare, PackageCheck, GitMerge, Activity, Grid3x3, Megaphone, Wrench, ClipboardCheck, CheckCircle2, Clock3, CalendarDays, Settings2, BriefcaseBusiness, Store, UtensilsCrossed, LayoutGrid, Search, X, PanelRightClose, PanelRightOpen, PanelTop, PanelRight, LucideIcon, FileSpreadsheet, BadgePercent, Sunrise, Globe, Lock, Keyboard, Ship, CalendarCheck2, MessageSquareText, ClipboardList, Layers, PackageSearch, Timer, UserRound, Eye, Factory, KeyRound, HeartHandshake, HandCoins, MinusCircle, PieChart, Banknote, ChefHat, Fuel, Droplets, Gauge, ReceiptText, FileCheck2, FolderOpen, Crown, FolderKanban, FileSignature, Scissors, Check, Container, Medal, Hammer, Route, Smartphone, Gift, UsersRound, BedDouble, Pill, Siren, CalendarClock, Baby, Waves, Accessibility, ListOrdered, ShieldCheck, ShieldAlert, FileHeart, SmilePlus, Cable, ShieldPlus, Building2, GraduationCap, Tags, BedSingle, Award, HelpCircle, Boxes, Handshake, UserPlus, CalendarCheck, Calculator, FileBarChart, FolderTree } from "lucide-react"
import { useMenuTheme, isDarkColor } from "@/contexts/menu-theme-context"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useSavingLock } from "@/lib/saving-lock"
import { PoweredBy } from "@/components/brand/powered-by"

interface SidebarProps {
  isOpen: boolean
  onToggle: () => void
  activeSection: string
  onSectionChange: (section: string) => void
  isMobile?: boolean
}

export interface MenuItem {
  id?: string
  title: string
  icon: LucideIcon
  section?: string
  submenu?: MenuItem[]
}

interface Accent {
  /** مربع أيقونة القسم الرئيسي (لون هادئ بدل التدرج المشبع) */
  tile: string
  /** شريط العنصر النشط ونقطة المستوى الثالث */
  bar: string
  /** خلفية العنصر النشط/المجموعة المفتوحة */
  soft: string
}

// لون هادئ مميز لكل قسم رئيسي — يُسهّل تمييز الأقسام دون ازدحام بصري.
const ACCENTS: Record<string, Accent> = {
  "home-dashboard": { tile: "bg-sky-50 text-sky-600 ring-sky-100 dark:bg-sky-400/10 dark:text-sky-300 dark:ring-sky-400/20", bar: "bg-sky-500", soft: "bg-sky-50 text-sky-900 dark:bg-sky-400/10 dark:text-sky-50" },
  "morning-briefing": { tile: "bg-orange-50 text-orange-600 ring-orange-100 dark:bg-orange-400/10 dark:text-orange-300 dark:ring-orange-400/20", bar: "bg-orange-500", soft: "bg-orange-50 text-orange-900 dark:bg-orange-400/10 dark:text-orange-50" },
  "ai-assistant": { tile: "bg-violet-50 text-violet-600 ring-violet-100 dark:bg-violet-400/10 dark:text-violet-300 dark:ring-violet-400/20", bar: "bg-violet-500", soft: "bg-violet-50 text-violet-900 dark:bg-violet-400/10 dark:text-violet-50" },
  "smart-analytics": { tile: "bg-violet-50 text-violet-600 ring-violet-100 dark:bg-violet-400/10 dark:text-violet-300 dark:ring-violet-400/20", bar: "bg-violet-500", soft: "bg-violet-50 text-violet-900 dark:bg-violet-400/10 dark:text-violet-50" },
  "task-orders": { tile: "bg-fuchsia-50 text-fuchsia-600 ring-fuchsia-100 dark:bg-fuchsia-400/10 dark:text-fuchsia-300 dark:ring-fuchsia-400/20", bar: "bg-fuchsia-500", soft: "bg-fuchsia-50 text-fuchsia-900 dark:bg-fuchsia-400/10 dark:text-fuchsia-50" },
  definitions: { tile: "bg-emerald-50 text-emerald-600 ring-emerald-100 dark:bg-emerald-400/10 dark:text-emerald-300 dark:ring-emerald-400/20", bar: "bg-emerald-500", soft: "bg-emerald-50 text-emerald-900 dark:bg-emerald-400/10 dark:text-emerald-50" },
  "general-accounting": { tile: "bg-amber-50 text-amber-600 ring-amber-100 dark:bg-amber-400/10 dark:text-amber-300 dark:ring-amber-400/20", bar: "bg-amber-500", soft: "bg-amber-50 text-amber-900 dark:bg-amber-400/10 dark:text-amber-50" },
  "item-management": { tile: "bg-lime-50 text-lime-700 ring-lime-100 dark:bg-lime-400/10 dark:text-lime-300 dark:ring-lime-400/20", bar: "bg-lime-500", soft: "bg-lime-50 text-lime-900 dark:bg-lime-400/10 dark:text-lime-50" },
  purchases: { tile: "bg-rose-50 text-rose-600 ring-rose-100 dark:bg-rose-400/10 dark:text-rose-300 dark:ring-rose-400/20", bar: "bg-rose-500", soft: "bg-rose-50 text-rose-900 dark:bg-rose-400/10 dark:text-rose-50" },
  sales: { tile: "bg-sky-50 text-sky-600 ring-sky-100 dark:bg-sky-400/10 dark:text-sky-300 dark:ring-sky-400/20", bar: "bg-sky-500", soft: "bg-sky-50 text-sky-900 dark:bg-sky-400/10 dark:text-sky-50" },
  "retail-pos": { tile: "bg-teal-50 text-teal-600 ring-teal-100 dark:bg-teal-400/10 dark:text-teal-300 dark:ring-teal-400/20", bar: "bg-teal-500", soft: "bg-teal-50 text-teal-900 dark:bg-teal-400/10 dark:text-teal-50" },
  "accounting-reports": { tile: "bg-indigo-50 text-indigo-600 ring-indigo-100 dark:bg-indigo-400/10 dark:text-indigo-300 dark:ring-indigo-400/20", bar: "bg-indigo-500", soft: "bg-indigo-50 text-indigo-900 dark:bg-indigo-400/10 dark:text-indigo-50" },
  "cost-center-reports": { tile: "bg-purple-50 text-purple-600 ring-purple-100 dark:bg-purple-400/10 dark:text-purple-300 dark:ring-purple-400/20", bar: "bg-purple-500", soft: "bg-purple-50 text-purple-900 dark:bg-purple-400/10 dark:text-purple-50" },
  reports: { tile: "bg-cyan-50 text-cyan-600 ring-cyan-100 dark:bg-cyan-400/10 dark:text-cyan-300 dark:ring-cyan-400/20", bar: "bg-cyan-500", soft: "bg-cyan-50 text-cyan-900 dark:bg-cyan-400/10 dark:text-cyan-50" },
  "tax-reports": { tile: "bg-orange-50 text-orange-600 ring-orange-100 dark:bg-orange-400/10 dark:text-orange-300 dark:ring-orange-400/20", bar: "bg-orange-500", soft: "bg-orange-50 text-orange-900 dark:bg-orange-400/10 dark:text-orange-50" },
  "orders-reports": { tile: "bg-violet-50 text-violet-600 ring-violet-100 dark:bg-violet-400/10 dark:text-violet-300 dark:ring-violet-400/20", bar: "bg-violet-500", soft: "bg-violet-50 text-violet-900 dark:bg-violet-400/10 dark:text-violet-50" },
  "deliveries-reports": { tile: "bg-cyan-50 text-cyan-600 ring-cyan-100 dark:bg-cyan-400/10 dark:text-cyan-300 dark:ring-cyan-400/20", bar: "bg-cyan-500", soft: "bg-cyan-50 text-cyan-900 dark:bg-cyan-400/10 dark:text-cyan-50" },
  "item-reports": { tile: "bg-cyan-50 text-cyan-600 ring-cyan-100 dark:bg-cyan-400/10 dark:text-cyan-300 dark:ring-cyan-400/20", bar: "bg-cyan-500", soft: "bg-cyan-50 text-cyan-900 dark:bg-cyan-400/10 dark:text-cyan-50" },
  settings: { tile: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-white/5 dark:text-slate-300 dark:ring-white/10", bar: "bg-slate-500", soft: "bg-slate-100 text-slate-900 dark:bg-white/[0.07] dark:text-white" },
  tools: { tile: "bg-blue-50 text-blue-600 ring-blue-100 dark:bg-blue-400/10 dark:text-blue-300 dark:ring-blue-400/20", bar: "bg-blue-500", soft: "bg-blue-50 text-blue-900 dark:bg-blue-400/10 dark:text-blue-50" },
}

const DEFAULT_ACCENT: Accent = ACCENTS.definitions

const getAccent = (id?: string): Accent => (id && ACCENTS[id]) || DEFAULT_ACCENT

/** عرض القائمة الجانبية (مفتوحة / شريط أيقونات) — يستخدمه ERPLayout لإزاحة المحتوى. */
export const SIDEBAR_WIDTH = 352
export const SIDEBAR_COLLAPSED_WIDTH = 76

// ألوان جاهزة لخلفية القائمة ("" = الأبيض الافتراضي)؛ "لون مخصص" يسمح بأي لون آخر
const MENU_SWATCHES = [
  "", "#f1f5f9", "#fdf6e3", "#e0f2fe", "#dcfce7", "#fce7f3",
  "#102131", "#0f172a", "#1e3a8a", "#14532d", "#3b0764", "#7f1d1d",
]

// مُصعَّد لمستوى الوحدة (بدل داخل Sidebar) ليُصدَّر ويُعاد استخدامه بمكان آخر (شريط تبويبات
// مساحة العمل) دون تكرار نفس القائمة الضخمة — البيانات ثابتة أصلاً، لا تعتمد على أي prop/hook.
export const menuItems: MenuItem[] = [
  { id: "home-dashboard", title: tr("الرئيسية"), icon: LayoutDashboard, section: "home-dashboard" },
  { id: "morning-briefing", title: tr("الملخص الصباحي"), icon: Sunrise, section: "morning-briefing" },
  { id: "ai-assistant", title: tr("المساعد الذكي"), icon: Sparkles, section: "ai-assistant" },
  {
    id: "definitions",
    title: tr("الملفات والتعريفات"),
    icon: Users,
    submenu: [
      { title: tr("التعريفات الاساسية"), section: "definitions", icon: Settings },
      {
        title: tr("ملفات محاسبية"),
        section: "general-accounting-files",
        icon: Users,
        submenu: [
          { title: tr("الحسابات المحاسبية"), section: "accounts", icon: Settings },
          { title: tr("العملات"), section: "exchange-rates", icon: DollarSign },
          { title: tr("البنوك"), section: "banks", icon: Building },
          { title: tr("فروع البنوك"), section: "branches", icon: MapPin },
          { title: tr("حسابات البنوك"), section: "bank-accounts", icon: Landmark },
          { title: tr("بطاقات الائتمان"), section: "credit-cards", icon: CreditCard },
        ],
      },
      {
        title: tr("ملفات العملاء والموردين"),
        section: "customer-supplier-files",
        icon: Users,
        submenu: [
          { title: tr("العملاء"), section: "customers", icon: Users },
          { title: tr("الموردين"), section: "suppliers", icon: Truck },
          { title: tr("المشتركين"), section: "subscribers", icon: UserCheck },
          { title: tr("بوابة العملاء"), section: "customer-portal", icon: Globe },
          { title: tr("المندوبين"), section: "salesmen", icon: UserCheck },
          { title: tr("نماذج العملاء والأصناف"), section: "customer-product-templates", icon: Grid3x3 },
          { title: tr("العروض والأسعار الخاصة"), section: "promotions", icon: Megaphone },
          { title: tr("السيارات"), section: "cars", icon: Car },
          { title: tr("السائقين"), section: "drivers", icon: IdCard },
        ],
      },
      {
        title: tr("ملفات الاصناف"),
        section: "item-management-files",
        icon: Users,
        submenu: [
          { title: tr("المستودعات"), section: "warehouses", icon: Building },
          { title: tr("مجموعات الأصناف"), section: "product-groups", icon: Package },
          { title: tr("أنواع العلامات التجارية"), section: "brand-types", icon: Package },
          { title: tr("العلامات التجارية"), section: "brands", icon: Package },
          { title: tr("الأصناف"), section: "products", icon: Package },
          { title: tr("الخدمات"), section: "services", icon: Package },
        ],
      },
    ],
  },
  {
    id: "general-accounting",
    title: tr("المحاسبة العامة"),
    icon: Wallet,
    submenu: [
      { title: tr("سند قبض"), section: "receipt-vouchers", icon: ArrowDownCircle },
      { title: tr("سند صرف"), section: "payment-vouchers", icon: ArrowUpCircle },
      {
        title: tr("قيود محاسبية"),
        section: "accounting-journals",
        icon: BookOpen,
        submenu: [
          { title: tr("سند قيد"), section: "journal-vouchers", icon: BookOpen },
          { title: tr("قيود عمولة الفيزا"), section: "visa-commission-journals", icon: CreditCard },
          { title: tr("قيد تحويل عملة"), section: "currency-transfer-journal", icon: ArrowLeftRight },
          { title: tr("قيود تحويل عملة حساب"), section: "account-currency-transfer-journals", icon: ArrowLeftRight },
          { title: tr("قيود فرق عملة"), section: "currency-difference-journals", icon: DollarSign },
        ],
      },
      {
        title: tr("الحوالات البنكية"),
        section: "bank-transfers-menu",
        icon: ArrowLeftRight,
        submenu: [
          { title: tr("الحوالات البنكية"), section: "bank-transfers", icon: ArrowLeftRight },
          { title: tr("مستفيدو الحوالات"), section: "bank-transfer-beneficiaries", icon: Users },
          { title: tr("إعدادات الحوالات"), section: "bank-transfer-settings", icon: Settings },
        ],
      },
      { title: tr("التسوية البنكية"), section: "bank-reconciliation", icon: Landmark },
      { title: tr("اشعار دائن"), section: "credit-notes", icon: FilePlus2 },
      { title: tr("اشعار مدين"), section: "debit-notes", icon: FileMinus2 },
    ],
  },
  {
    id: "cheques-menu",
    title: tr("الشيكات"),
    icon: WalletCards,
    submenu: [
      { title: tr("دفاتر الشيكات"), section: "cheques-books", icon: BookOpen },
      { title: tr("سند صرف شيكات"), section: "cheque-payment-vouchers", icon: WalletCards },
      { title: tr("الشيكات"), section: "cheques", icon: WalletCards },
      { title: tr("عمليات الشيكات"), section: "cheque-operations", icon: ArrowLeftRight },
      { title: tr("إيداع الشيكات"), section: "cheque-deposit-bulk", icon: ArrowDownCircle },
      { title: tr("تجيير الشيكات"), section: "cheque-endorse-bulk", icon: ArrowLeftRight },
      { title: tr("إخراج الشيكات الصادرة"), section: "outgoing-cheque-clear-bulk", icon: ArrowUpCircle },
    ],
  },
  {
    // الكمبيالات — وحدة الشركة bill_notes (lib/bill-notes.ts)، تظهر فقط إن فُعّلت للشركة من إدارة المنصة
    id: "bill-notes-menu",
    title: tr("الكمبيالات"),
    icon: FileText,
    submenu: [
      { title: tr("إصدار الكمبيالات الواردة"), section: "bill-notes-in", icon: ArrowDownCircle },
      { title: tr("تسديد الكمبيالات الواردة"), section: "bill-notes-in-payment", icon: WalletCards },
      { title: tr("إصدار الكمبيالات الصادرة"), section: "bill-notes-out", icon: ArrowUpCircle },
      { title: tr("تسديد الكمبيالات الصادرة"), section: "bill-notes-out-payment", icon: WalletCards },
      {
        id: "bill-notes-reports",
        title: tr("تقارير الكمبيالات"),
        icon: BarChart3,
        submenu: [
          { title: tr("تقرير الكمبيالات الواردة"), section: "bill-notes-in-report", icon: ClipboardList },
          { title: tr("تقرير الكمبيالات الواردة تفصيلي فترات"), section: "bill-notes-in-periods-report", icon: BarChart3 },
          { title: tr("تقرير الكمبيالات الواردة تفصيلي حسب التسديد"), section: "bill-notes-in-payments-report", icon: ClipboardList },
          { title: tr("تقرير إجمالي الكمبيالات الواردة"), section: "bill-notes-in-total-report", icon: Layers },
          { title: tr("تقرير الكمبيالات الصادرة"), section: "bill-notes-out-report", icon: ClipboardList },
          { title: tr("تقرير الكمبيالات الصادرة تفصيلي فترات"), section: "bill-notes-out-periods-report", icon: BarChart3 },
          { title: tr("تقرير الكمبيالات الصادرة تفصيلي حسب التسديد"), section: "bill-notes-out-payments-report", icon: ClipboardList },
          { title: tr("تقرير إجمالي الكمبيالات الصادرة"), section: "bill-notes-out-total-report", icon: Layers },
        ],
      },
      { title: tr("إعدادات الكمبيالات"), section: "bill-notes-settings", icon: Settings },
    ],
  },
  {
    // إدارة علاقات العملاء CRM — وحدة الشركة crm (lib/crm.ts)، تظهر فقط إن فُعّلت للشركة من إدارة المنصة
    id: "crm-menu",
    title: tr("إدارة علاقات العملاء CRM"),
    icon: Handshake,
    submenu: [
      { title: tr("لوحة CRM"), section: "crm-dashboard", icon: LayoutDashboard },
      { title: tr("العملاء المحتملون"), section: "crm-leads", icon: UserPlus },
      { title: tr("الفرص البيعية"), section: "crm-pipeline", icon: KanbanSquare },
      { title: tr("المهام والمتابعات"), section: "crm-activities", icon: CalendarCheck },
      { title: tr("إعدادات CRM"), section: "crm-settings", icon: Settings },
    ],
  },
  {
    // البلديات — وحدة الشركة municipalities (lib/municipalities.ts)، تظهر فقط إن فُعّلت للشركة من إدارة المنصة
    id: "municipalities-menu",
    title: tr("البلديات"),
    icon: Landmark,
    submenu: [
      { title: tr("إعدادات البلديات"), section: "mun-settings", icon: Settings },
      { title: tr("تعرفة الخدمات"), section: "mun-tariffs", icon: ReceiptText },
      { title: tr("سجل العدادات"), section: "mun-meters", icon: Gauge },
      { title: tr("المواطنون والاشتراكات"), section: "mun-citizens", icon: Users },
      { title: tr("استيراد المشتركين والعدادات"), section: "mun-import", icon: FileSpreadsheet },
      { title: tr("قراءات العدادات"), section: "mun-readings", icon: Gauge },
      { title: tr("قراءة العدادات من الجوال"), section: "mun-mobile-reading", icon: Smartphone },
      { title: tr("فوترة البلديات"), section: "mun-billing", icon: Receipt },
      { title: tr("تحصيل البلديات"), section: "mun-collection", icon: HandCoins },
      { title: tr("الدفع المسبق"), section: "mun-prepaid", icon: Banknote },
      { title: tr("العدادات الرئيسية والفاقد"), section: "mun-water-loss", icon: Droplets },
      { title: tr("تقارير البلديات"), section: "mun-reports", icon: PieChart },
      { title: tr("لوحة مؤشرات البلديات"), section: "mun-dashboard", icon: LayoutDashboard },
    ],
  },
  {
    // المستشفيات — وحدة الشركة hospitals (lib/hospitals.ts)، تظهر فقط إن فُعّلت للشركة من إدارة المنصة
    id: "hospitals-menu",
    title: tr("المستشفيات"),
    icon: Hospital,
    submenu: [
      { title: tr("لوحة المستشفى"), section: "hos-dashboard", icon: LayoutDashboard },
      { title: tr("تقارير المستشفى"), section: "hos-reports", icon: BarChart3 },
      { title: tr("تقرير أجور الأطباء"), section: "hos-doctor-fees-report", icon: HandCoins },
      { title: tr("مؤشرات الجودة"), section: "hos-quality", icon: Gauge },
      { title: tr("بلاغات السلامة والشكاوى"), section: "hos-incidents", icon: ShieldAlert },
      { title: tr("الموافقات المستنيرة"), section: "hos-consents", icon: FileSignature },
      { title: tr("التسجيل والاستقبال"), section: "hos-registration", icon: ClipboardPlus },
      { title: tr("مواعيد العيادات"), section: "hos-appointments", icon: CalendarClock },
      { title: tr("الطوارئ والفرز"), section: "hos-emergency", icon: Siren },
      { title: tr("ملفات المرضى"), section: "hos-patients", icon: Users },
      { title: tr("صفحة الطبيب"), section: "hos-doctor", icon: Stethoscope },
      { title: tr("محطة التمريض"), section: "hos-nurse", icon: HeartPulse },
      { title: tr("الإنذار المبكر (NEWS2)"), section: "hos-ews", icon: Activity },
      { title: tr("المختبر"), section: "hos-lab", icon: FlaskConical },
      { title: tr("الأشعة"), section: "hos-radiology", icon: ScanLine },
      { title: tr("مكتب الدخول"), section: "hos-admissions-office", icon: ClipboardList },
      { title: tr("التنويم والأسرّة"), section: "hos-inpatient", icon: BedDouble },
      { title: tr("العمليات الجراحية"), section: "hos-surgery", icon: Scissors },
      { title: tr("بنك الدم"), section: "hos-blood-bank", icon: Droplets },
      { title: tr("الأمومة والولادة"), section: "hos-maternity", icon: Baby },
      { title: tr("غسيل الكلى"), section: "hos-dialysis", icon: Waves },
      { title: tr("التأهيل والعلاج الطبيعي"), section: "hos-rehab", icon: Accessibility },
      { title: tr("قوائم الانتظار"), section: "hos-waiting-list", icon: ListOrdered },
      { title: tr("التعقيم المركزي"), section: "hos-cssd", icon: ShieldCheck },
      { title: tr("الوفيات والمشرحة"), section: "hos-deaths", icon: FileHeart },
      { title: tr("استبيانات رضا المرضى"), section: "hos-surveys", icon: SmilePlus },
      { title: tr("صيدلية المستشفى"), section: "hos-pharmacy", icon: Pill },
      { title: tr("مستودعات الأقسام"), section: "hos-ward-stock", icon: Boxes },
      { title: tr("فواتير ومقبوضات المستشفى"), section: "hos-billing", icon: Receipt },
      { title: tr("الأسعار الخاصة (التأمين والأطباء)"), section: "hos-prices", icon: BadgePercent },
      { title: tr("أجور الأطباء (نسبة الكشفية والخدمات)"), section: "hos-doctor-fees", icon: HandCoins },
      { title: tr("ربط الأجهزة (المختبر والأشعة)"), section: "hos-devices", icon: Cable },
      { title: tr("سلامة الأدوية (التداخلات والحساسية)"), section: "hos-drug-safety", icon: ShieldPlus },
      {
        title: tr("ملفات المستشفى"),
        section: "hos-definitions",
        icon: FolderOpen,
        submenu: [
          { title: tr("الأطباء"), section: "hos-def-doctor", icon: Stethoscope },
          { title: tr("الممرضون"), section: "hos-def-nurse", icon: HeartPulse },
          { title: tr("الأقسام"), section: "hos-def-department", icon: Building2 },
          { title: tr("التخصصات"), section: "hos-def-specialty", icon: GraduationCap },
          { title: tr("مجموعات الخدمات"), section: "hos-def-service-category", icon: Layers },
          { title: tr("الخدمات"), section: "hos-def-service", icon: Tags },
          { title: tr("فحوص المختبر"), section: "hos-def-lab-test", icon: FlaskConical },
          { title: tr("صور الأشعة"), section: "hos-def-radiology-exam", icon: ScanLine },
          { title: tr("شركات التأمين"), section: "hos-def-insurer", icon: Shield },
          { title: tr("التشخيصات"), section: "hos-def-diagnosis", icon: FileText },
          { title: tr("الأجنحة"), section: "hos-def-ward", icon: BedDouble },
          { title: tr("الأسرّة"), section: "hos-def-bed", icon: BedSingle },
          { title: tr("درجات الغرف"), section: "hos-def-room-class", icon: Award },
          { title: tr("تصنيفات الإدخال"), section: "hos-def-admission-category", icon: ListChecks },
          { title: tr("غرف العمليات"), section: "hos-def-or-room", icon: Scissors },
          { title: tr("مكوّنات الدم"), section: "hos-def-blood-component", icon: Droplets },
          { title: tr("أجهزة الغسيل"), section: "hos-def-dialysis-station", icon: Waves },
          { title: tr("أطقم التعقيم"), section: "hos-def-cssd-set", icon: ShieldCheck },
          { title: tr("أدراج المشرحة"), section: "hos-def-mortuary-drawer", icon: Archive },
          { title: tr("أسئلة الاستبيان"), section: "hos-def-survey-question", icon: HelpCircle },
          { title: tr("نماذج الموافقة"), section: "hos-def-consent-template", icon: FileSignature },
        ],
      },
      { title: tr("إعدادات المستشفى (الربط مع نون)"), section: "hos-settings", icon: Settings },
    ],
  },
  {
    id: "item-management",
    title: tr("ادارة الاصناف"),
    icon: Package,
    submenu: [
      {
        title: tr("الحركات"),
        section: "item-management-transactions",
        icon: Receipt,
        submenu: [
          { title: tr("سند ادخال بضاعة"), section: "stock-in-vouchers", icon: ArrowDownCircle },
          { title: tr("سند اخراج بضاعة"), section: "stock-out-vouchers", icon: ArrowUpCircle },
          { title: tr("ارسالية داخلية"), section: "internal-delivery-vouchers", icon: Truck },
          { title: tr("سند استعمال"), section: "use-vouchers", icon: FileMinus2 },
          { title: tr("أوامر الانتاج"), section: "production-orders", icon: ClipboardList },
          { title: tr("سند انتاج بضاعة"), section: "production-vouchers", icon: Factory },
        ],
      },
      {
        title: tr("جرد المخازن"),
        section: "stock-counts-menu",
        icon: ClipboardCheck,
        submenu: [
          { title: tr("تعريف الجلسات وادخال الجرد"), section: "stock-counts", icon: ClipboardList },
          { title: tr("مطابقة الجرد"), section: "stock-count-approval", icon: CheckCircle2 },
        ],
      },
      {
        title: tr("طلبات بضاعة داخلي"),
        section: "internal-manufacturing-orders",
        icon: ClipboardCheck,
        submenu: [
          { title: tr("لوحة متابعة الطلبات"), section: "internal-manufacturing-dashboard", icon: LayoutDashboard },
          { title: tr("إعدادات طلب بضاعة داخلي"), section: "internal-manufacturing-settings", icon: Settings },
          { title: tr("طلب بضاعة داخلي"), section: "internal-manufacturing-request", icon: FilePlus2 },
          { title: tr("تدقيق طلب البضاعة"), section: "internal-manufacturing-request-audit", icon: Shield },
          { title: tr("تجهيز الطلبات"), section: "internal-manufacturing-preparation", icon: PackageCheck },
          { title: tr("تدقيق الطلبات الجاهزة"), section: "internal-manufacturing-ready-audit", icon: Shield },
          { title: tr("إرسال الطلبات"), section: "internal-manufacturing-send", icon: ArrowUpCircle },
          { title: tr("استلام الطلبات"), section: "internal-manufacturing-receive", icon: ArrowDownCircle },
          { title: tr("تدقيق البضاعة المستلمة"), section: "internal-manufacturing-received-audit", icon: Shield },
          { title: tr("تقرير أرشفة الطلبات الداخلية"), section: "internal-manufacturing-archive-report", icon: Archive },
        ],
      },
      {
        // كل شاشة صفحة مستقلة (PAGES في components/fixed-assets/fixed-assets-module.tsx)
        id: "fixed-assets-menu",
        title: tr("الأصول الثابتة"),
        icon: Landmark,
        submenu: [
          { title: tr("لوحة معلومات الأصول"), section: "fixed-assets", icon: LayoutDashboard },
          { title: tr("سجل الأصول الثابتة"), section: "fixed-assets-register", icon: Boxes },
          { title: tr("حركات الأصول"), section: "fixed-assets-transactions", icon: ArrowLeftRight },
          { title: tr("إهلاك الأصول"), section: "fixed-assets-depreciation", icon: Calculator },
          { title: tr("جرد الأصول"), section: "fixed-assets-counts", icon: ClipboardCheck },
          { title: tr("صيانة الأصول"), section: "fixed-assets-maintenance", icon: Wrench },
          { title: tr("تقارير الأصول الثابتة"), section: "fixed-assets-reports", icon: FileBarChart },
          { title: tr("تصنيفات الأصول وحساباتها"), section: "fixed-assets-categories", icon: FolderTree },
          { title: tr("مواقع الأصول"), section: "fixed-assets-locations", icon: MapPin },
        ],
      },
    ],
  },
  {
    id: "purchases",
    title: tr("المشتريات"),
    icon: ShoppingCart,
    submenu: [
      { title: tr("طلبات الشراء وعروض الموردين"), section: "purchase-requests", icon: ClipboardCheck },
      { title: tr("طلبية مشتريات"), section: "purchase-orders", icon: ClipboardList },
      { title: tr("إرسالية مشتريات"), section: "delivery-pay", icon: ArrowDownCircle },
      { title: tr("فاتورة مشتريات"), section: "purchase-invoices", icon: ShoppingCart },
      { title: tr("مرتجع مشتريات"), section: "return-purchase", icon: FileMinus2 },
      { title: tr("تخطيط المشتريات الذكي"), section: "purchase-planning", icon: TrendingUp },
      { title: tr("تحميل تكاليف الشحن والجمارك"), section: "landed-costs", icon: Ship },
      { title: tr("ملفات الاستيراد"), section: "import-files", icon: Container },
      { title: tr("تقييم الموردين"), section: "supplier-evaluation", icon: Medal },
    ],
  },
  {
    id: "sales",
    title: tr("المبيعات"),
    icon: Truck,
    submenu: [
      { title: tr("طلبية مبيعات"), section: "sales-orders", icon: ClipboardList },
      { title: tr("طلبية سريعة"), section: "quick-sales-order", icon: ShoppingCart },
      { title: tr("إرسالية مبيعات"), section: "sales-delivery", icon: Truck },
      { title: tr("فاتورة مبيعات"), section: "sales-invoices", icon: FileText },
      { title: tr("إرسالية برسم البيع"), section: "delivery-consignment-sale", icon: ArrowUpCircle },
      { title: tr("مرتجع إرسالية برسم البيع"), section: "return-delivery-consignment-sale", icon: ArrowDownCircle },
      { title: tr("مرتجع مبيعات"), section: "return-sell", icon: FileMinus2 },
      { title: tr("البيع المتجول"), section: "cash-van", icon: Truck },
    ],
  },
  {
    // شاشات العمولات مرتبة حسب خطوات العمل (COMMISSION_STEPS في components/salesmen/commissions/commission-shared.tsx)
    title: tr("عمولات وأداء المندوبين"),
    id: "salesman-commissions-menu",
    icon: WalletCards,
    submenu: [
      { title: tr("لوحة أداء المندوبين"), section: "salesman-commissions", icon: LayoutDashboard },
      { title: tr("قواعد العمولات"), section: "commission-rules", icon: DollarSign },
      { title: tr("أهداف المندوبين"), section: "salesman-targets", icon: TrendingUp },
      { title: tr("ربط المقبوضات بالفواتير"), section: "commission-collections", icon: ListChecks },
      { title: tr("احتساب واعتماد العمولات"), section: "commission-approval", icon: ClipboardCheck },
      { title: tr("كشوف وصرف العمولات"), section: "commission-payouts", icon: WalletCards },
    ],
  },
  {
    id: "task-orders",
    title: tr("تتبع أوامر العمل"),
    icon: KanbanSquare,
    submenu: [
      { title: tr("إدارة الأقسام وسير العمل"), section: "task-orders-admin", icon: Settings },
      { title: tr("قوائم تحقق الطلبيات"), section: "order-checklists", icon: FileText },
      { title: tr("مسودات طلبيات المبيعات"), section: "draft-sales-order", icon: FilePlus2 },
      { title: tr("مركز العمل"), section: "task-orders-board", icon: KanbanSquare },
      { title: tr("خط سير الطلبيات"), section: "task-orders-pipeline", icon: GitMerge },
      { title: tr("متتبع الطلبيات"), section: "task-orders-tracker", icon: Route },
      {
        title: tr("التقارير"),
        section: "task-orders-reports",
        icon: BarChart3,
        submenu: [
          { title: tr("تقارير أوامر العمل"), section: "task-orders-report", icon: BarChart3 },
          { title: tr("تحليل الاختناقات وزمن الدورة"), section: "task-orders-analytics", icon: Activity },
          { title: tr("تقرير ارشفة مسودات طلبيات المبيعات"), section: "sales-drafts-archive-report", icon: Archive },
        ],
      },
    ],
  },
  {
    id: "employees-payroll",
    title: tr("نظام ادارة الموظفين"),
    icon: BriefcaseBusiness,
    submenu: [
      {
        title: tr("الثوابت"),
        section: "employees-payroll-lookups",
        icon: Settings2,
        submenu: [
          { title: tr("الوظائف"), section: "employee-jobs", icon: BriefcaseBusiness },
          { title: tr("بنود الراتب"), section: "salary-items", icon: DollarSign },
          { title: tr("قوانين ضريبة الدخل"), section: "tax-rules", icon: FileText },
          { title: tr("الإعفاءات الضريبية"), section: "tax-exemptions", icon: FileText },
          { title: tr("الورديات وجدول المناوبات"), section: "shifts", icon: Clock3 },
          { title: tr("العطل الرسمية"), section: "official-holidays", icon: CalendarDays },
          { title: tr("إعداد أجهزة الحضور"), section: "attendance-devices", icon: Settings2 },
        ],
      },
      {
        title: tr("التعريفات"),
        section: "employees-payroll-definitions",
        icon: Users,
        submenu: [
          { title: tr("الموظفين"), section: "employees", icon: Users },
          { title: tr("بنود رواتب الموظفين"), section: "employee-salary-items", icon: Wallet },
        ],
      },
      {
        title: tr("الحركات"),
        section: "employees-payroll-transactions",
        icon: Receipt,
        submenu: [
          { title: tr("فتح راتب شهر"), section: "salary-periods", icon: Unlock },
          { title: tr("حركات البصمة (الحضور والدوام)"), section: "attendance-records", icon: Clock3 },
          { title: tr("معالجة حركات الدخول والخروج"), section: "attendance-processing", icon: Clock3 },
          { title: tr("تعديل سجلات الدوام"), section: "attendance-editor", icon: CalendarDays },
          { title: tr("حركات الدوام (إضافي وخصومات)"), section: "attendance-transactions", icon: Receipt },
          { title: tr("السلف"), section: "salary-advances", icon: HandCoins },
          { title: tr("القروض"), section: "salary-loans", icon: Landmark },
          { title: tr("خصم نقدي"), section: "cash-deductions", icon: MinusCircle },
          { title: tr("الإجازات والمغادرات والعمل الإضافي"), section: "employee-leaves", icon: CalendarCheck2 },
          { title: tr("طلبات الموظفين (الخدمة الذاتية)"), section: "employee-requests", icon: CalendarCheck2 },
          { title: tr("إغلاق وتنفيذ قيد الراتب"), section: "salary-journal", icon: Receipt },
        ],
      },
      {
        title: tr("التقارير"),
        section: "employees-payroll-reports",
        icon: BarChart3,
        submenu: [
          { title: tr("كشف الرواتب"), section: "payroll", icon: Receipt },
          { title: tr("طباعة كشف الراتب"), section: "salary-slips-report", icon: FileText },
          { title: tr("تقرير بنود الرواتب"), section: "salary-items-report", icon: BarChart3 },
          { title: tr("ضريبة دخل الموظفين"), section: "income-tax-report", icon: BarChart3 },
          { title: tr("دخول الموظفين تفصيلي"), section: "attendance-detailed-report", icon: BarChart3 },
          { title: tr("دخول الموظفين إجمالي"), section: "attendance-summary-report", icon: BarChart3 },
          { title: tr("أرصدة إجازات الموظفين"), section: "employee-leave-balances-report", icon: CalendarCheck2 },
        ],
      },
    ],
  },
  {
    id: "retail-pos",
    title: tr("نظام البيع بالتجزئة"),
    icon: Store,
    submenu: [
      { title: tr("إعداد نقاط البيع"), section: "pos-points-settings", icon: Settings },
      { title: tr("الحملات"), section: "campaigns", icon: Megaphone },
      { title: tr("بطاقات الخصم"), section: "pos-discount-cards", icon: BadgePercent },
      { title: tr("برامج المساعدات"), section: "aid-program", icon: HeartHandshake },
      { title: tr("نظام النقاط الذهبية"), section: "loyalty-program", icon: Crown },
      { title: tr("بيانات زبائن QR"), section: "guest-profiles", icon: UsersRound },
      { title: tr("كاشير نقطة البيع"), section: "pos-cashier", icon: ShoppingCart },
      {
        title: tr("التقارير"),
        section: "retail-pos-reports",
        icon: BarChart3,
        submenu: [
          { title: tr("تقرير متابعة الكاشير"), section: "cashier-log-report", icon: FileText },
          { title: tr("تقرير حركات الكاشير إجمالي"), section: "cashier-log-total-report", icon: TrendingUp },
          { title: tr("تقرير حركات الكاشير تفصيلي"), section: "cashier-log-detailed-report", icon: BarChart3 },
          { title: tr("تقرير عهد البيع بالتجزئة"), section: "pos-custody-report", icon: Wallet },
        ],
      },
    ],
  },
  {
    id: "restaurants",
    title: tr("نظام ادارة المطاعم"),
    icon: UtensilsCrossed,
    submenu: [
      { title: tr("المواقع"), section: "restaurant-locations", icon: MapPin },
      { title: tr("الطاولات"), section: "restaurant-tables", icon: LayoutGrid },
      { title: tr("شاشة المطعم"), section: "restaurant-pos", icon: UtensilsCrossed },
      { title: tr("شاشة المطبخ"), section: "restaurant-kitchen", icon: ChefHat },
      { title: tr("نظام النقاط الذهبية"), section: "loyalty-program", icon: Crown },
      { title: tr("بيانات زبائن QR"), section: "guest-profiles", icon: UsersRound },
      {
        title: tr("التقارير"),
        section: "restaurant-reports",
        icon: BarChart3,
        submenu: [
          { title: tr("مراقبة المطعم"), section: "restaurant-monitor-report", icon: Eye },
          { title: tr("تقرير عهد المطعم"), section: "restaurant-custody-report", icon: Wallet },
          { title: tr("تقرير الطاولات"), section: "restaurant-tables-report", icon: LayoutGrid },
          { title: tr("طلبات المطعم تفصيلي"), section: "restaurant-orders-report", icon: ClipboardList },
          { title: tr("الأصناف المباعة في المطعم"), section: "restaurant-items-report", icon: PackageSearch },
          { title: tr("المطعم حسب النادل"), section: "restaurant-waiters-report", icon: UserRound },
          { title: tr("المطعم حسب الموقع"), section: "restaurant-locations-report", icon: MapPin },
          { title: tr("أوقات الذروة في المطعم"), section: "restaurant-hours-report", icon: Timer },
        ],
      },
    ],
  },
  {
    // نظام ادارة محطات الوقود (محطات الوقود) — منقول من الشامل (lib/fuel.ts)
    id: "fuel",
    title: tr("نظام ادارة محطات الوقود"),
    icon: Fuel,
    submenu: [
      {
        title: tr("الملفات"),
        section: "fuel-files",
        icon: FolderOpen,
        submenu: [
          { title: tr("المحطات"), section: "fuel-stations", icon: Fuel },
          { title: tr("أصناف المحروقات"), section: "fuel-items", icon: Droplets },
          { title: tr("العدادات"), section: "fuel-counters", icon: Gauge },
          { title: tr("سيارات الزبائن"), section: "fuel-customer-cars", icon: Car },
        ],
      },
      {
        title: tr("الحركات"),
        section: "fuel-transactions",
        icon: Receipt,
        submenu: [
          { title: tr("الشفتات (فتح / إغلاق)"), section: "fuel-shifts", icon: Timer },
          { title: tr("قراءات العدادات"), section: "fuel-readings", icon: Gauge },
          { title: tr("المبيعات النقدية / الذمم / فحص عداد"), section: "fuel-sales", icon: ReceiptText },
          { title: tr("الاعتماد وإصدار الفواتير"), section: "fuel-posting", icon: FileCheck2 },
        ],
      },
      {
        title: tr("التقارير"),
        section: "fuel-reports",
        icon: BarChart3,
        submenu: [
          { title: tr("العدادات إجمالي"), section: "fuel-counters-report", icon: BarChart3 },
          { title: tr("تسليم عهدة مندوب - محروقات"), section: "fuel-custody-report", icon: BarChart3 },
          { title: tr("أرصدة مخزون المحروقات"), section: "fuel-stock-report", icon: BarChart3 },
          { title: tr("أرصدة ومبيعات زبائن المحروقات"), section: "fuel-customers-report", icon: BarChart3 },
          { title: tr("تقرير أصناف حسب المحطة"), section: "fuel-items-report", icon: BarChart3 },
          { title: tr("تقرير عمولة البيع - محروقات"), section: "fuel-salesmen-report", icon: BarChart3 },
          { title: tr("تقرير مبيعات خارج العداد"), section: "fuel-outside-report", icon: BarChart3 },
          { title: tr("تقرير سيارات الزبائن - محروقات"), section: "fuel-cars-report", icon: BarChart3 },
          { title: tr("تقرير إجمالي الخصم - محروقات"), section: "fuel-discount-report", icon: BarChart3 },
          { title: tr("إجمالي مبيعات المحروقات حسب فترة"), section: "fuel-period-report", icon: BarChart3 },
          { title: tr("تقرير المحروقات تفصيلي"), section: "fuel-detailed-report", icon: BarChart3 },
        ],
      },
    ],
  },
  {
    // الألمنيوم (أنظمة، مشاريع، تسعير، قص، تصنيع) — وحدة الشركة aluminium (lib/aluminium*.ts)
    id: "aluminium",
    title: tr("الألمنيوم"),
    icon: Layers,
    submenu: [
      { title: tr("مشاريع الألمنيوم"), section: "alu-projects", icon: FolderKanban },
      { title: tr("عروض أسعار الألمنيوم"), section: "alu-quotes", icon: FileSignature },
      { title: tr("خطط القص والفضلات"), section: "alu-cutting", icon: Scissors },
      { title: tr("أوامر تصنيع الألمنيوم"), section: "alu-production", icon: Factory },
      { title: tr("عقود ومالية المشاريع"), section: "alu-contracts", icon: FileSignature },
      { title: tr("تركيب الألمنيوم"), section: "alu-installations", icon: Hammer },
      { title: tr("صيانة وضمان الألمنيوم"), section: "alu-service", icon: Wrench },
      { title: tr("لوحة الألمنيوم"), section: "alu-dashboard", icon: TrendingUp },
      { title: tr("تقارير الألمنيوم"), section: "alu-reports", icon: BarChart3 },
      { title: tr("أنظمة الألمنيوم"), section: "alu-systems", icon: Layers },
    ],
  },
  {
    // كل مجموعات التقارير تحت قائمة واحدة "التقارير"
    id: "reports",
    title: tr("التقارير"),
    icon: BarChart3,
    submenu: [
      {
        id: "accounting-reports",
        title: tr("تقارير محاسبية"),
        icon: BookOpen,
        submenu: [
          { title: tr("استعلام الزبائن"), section: "customers-inquiry-report", icon: Users },
          { title: tr("استعلام الموردين"), section: "suppliers-inquiry-report", icon: Truck },
          { title: tr("كشف حساب ذمم"), section: "receivables-statement-report", icon: Users },
          { title: tr("كشف حساب محاسبي"), section: "accounting-statement-report", icon: BookOpen },
          { title: tr("تقرير أرصدة الذمم بتاريخ معين"), section: "receivables-balances-report", icon: BarChart3 },
          { title: tr("تقرير أرصدة الحسابات بتاريخ معين"), section: "accounting-balances-report", icon: BarChart3 },
          { title: tr("تقرير اسعار الصرف"), section: "exchange-rates-report", icon: DollarSign },
          { title: tr("تقرير تعمير الذمم"), section: "receivables-aging-report", icon: Clock3 },
          { title: tr("كشف المقبوضات"), section: "receipts-report", icon: HandCoins },
          { title: tr("كشف المصروفات"), section: "expenses-report", icon: MinusCircle },
          { title: tr("تقرير السندات"), section: "vouchers-report", icon: FileText },
          { title: tr("تقرير الحركات"), section: "transactions-report", icon: TrendingUp },
          { title: tr("تقرير ارشفة السندات"), section: "voucher-audit-report", icon: Archive },
          { title: tr("تقرير ارشفة الملفات"), section: "file-audit-report", icon: Archive },
          { title: tr("تقرير ارشفة التقارير"), section: "report-audit-report", icon: Archive },
          { title: tr("ميزان المراجعة"), section: "trial-balance-report", icon: BarChart3 },
          { title: tr("ميزانية عمومية"), section: "balance-sheet-report", icon: Landmark },
          { title: tr("قائمة الدخل"), section: "income-statement-report", icon: DollarSign },
        ],
      },
      {
        id: "cost-center-reports",
        title: tr("تقارير مراكز التكلفة"),
        icon: Grid3x3,
        submenu: [
          { title: tr("كشف حساب مع اظهار مركز تكلفة"), section: "cc-statement-with-report", icon: FileText },
          { title: tr("كشف حساب حسب مركز تكلفة"), section: "cc-statement-by-report", icon: FileText },
          { title: tr("حركة الحسابات لمراكز التكلفة"), section: "cc-accounts-movement-report", icon: TrendingUp },
          { title: tr("تقرير الحركات مع اظهار مركز تكلفة"), section: "cc-transactions-report", icon: ArrowLeftRight },
          { title: tr("ميزان مراجعة بمراكز التكلفة"), section: "cc-trial-balance-report", icon: BarChart3 },
          { title: tr("ميزان مراجعة بالحسابات"), section: "cc-trial-balance-accounts-report", icon: BarChart3 },
          { title: tr("قائمة الدخل بمراكز التكلفة"), section: "cc-income-statement-report", icon: DollarSign },
          { title: tr("ميزانية عمومية بمراكز التكلفة"), section: "cc-balance-sheet-report", icon: Landmark },
          { title: tr("قائمة الدخل حسب مركز التكلفة"), section: "cc-income-statement-by-report", icon: DollarSign },
          { title: tr("ميزانية عمومية حسب مركز التكلفة"), section: "cc-balance-sheet-by-report", icon: Landmark },
        ],
      },
      {
        id: "tax-reports",
        title: tr("تقارير ضريبية"),
        icon: Receipt,
        submenu: [
            { title: tr("تقرير الضريبة تحليلي"), section: "tax-analysis-report", icon: ClipboardCheck },
            { title: tr("تقرير كشف احتساب الضريبة"), section: "tax-calculation-report", icon: Receipt },
            { title: tr("كشف المبيعات الضريبية"), section: "tax-sales-statement-report", icon: FileText },
            { title: tr("كشف المشتريات الضريبية"), section: "tax-purchases-statement-report", icon: FileText },
            { title: tr("تقرير المبيعات والمشتريات الضريبية"), section: "tax-sales-purchases-report", icon: ArrowLeftRight },
            { title: tr("تقرير مبيعات المقاصة"), section: "tax-maqasa-sales-report", icon: FileText },
            { title: tr("تقرير مشتريات المقاصة"), section: "tax-maqasa-purchases-report", icon: FileText },
          ],
      },
      {
        id: "item-reports",
        title: tr("تقارير الأصناف"),
        icon: BarChart3,
        submenu: [
          { title: tr("استعلام الأصناف"), section: "items-inquiry-report", icon: PackageSearch },
          { title: tr("بطاقة صنف"), section: "item-card-report", icon: Package },
          { title: tr("أرصدة المخزون بتاريخ معين"), section: "item-balances-report", icon: BarChart3 },
          { title: tr("تقييم المخزون بتاريخ معين"), section: "item-valuation-report", icon: DollarSign },
          { title: tr("أرصدة الأصناف حسب تاريخ الصلاحية"), section: "expiry-balances-report", icon: CalendarDays },
          { title: tr("الأصناف الأكثر مبيعاً"), section: "best-selling-items-report", icon: TrendingUp },
          { title: tr("أصناف لم تتحرك منذ"), section: "stagnant-items-report", icon: CalendarDays },
          { title: tr("الخصم تفصيلي"), section: "discount-detailed-report", icon: BadgePercent },
          { title: tr("الخصم اجمالي"), section: "discount-total-report", icon: BadgePercent },
          { title: tr("البونص تفصيلي"), section: "bonus-detailed-report", icon: Gift },
          { title: tr("البونص اجمالي"), section: "bonus-total-report", icon: Gift },
          { title: tr("أرشفة الرقم التشغيلي"), section: "batch-log-report", icon: Package },
          { title: tr("تقرير حركات السيريال"), section: "serial-movements-report", icon: Package },
          {
            title: tr("تقارير الانتاج"),
            section: "production-reports",
            icon: Factory,
            submenu: [
              { title: tr("تقرير الانتاج تفصيلي"), section: "production-detailed-report", icon: ClipboardList },
              { title: tr("المواد المنتجة حسب الصنف"), section: "production-produced-report", icon: PackageSearch },
              { title: tr("استهلاك المواد الخام حسب الصنف"), section: "production-raw-report", icon: Layers },
              { title: tr("تكلفة سندات الانتاج"), section: "production-vouchers-report", icon: Factory },
              { title: tr("لوحة الانتاج"), section: "production-dashboard", icon: PieChart },
              { title: tr("انحراف استهلاك المواد الخام"), section: "production-variance-report", icon: Layers },
              { title: tr("ربحية المنتجات المصنعة"), section: "production-profitability-report", icon: PackageSearch },
              { title: tr("إنتاجية العمال"), section: "production-workers-report", icon: UserRound },
              { title: tr("إنتاجية مراكز العمل"), section: "production-centers-report", icon: Factory },
            ],
          },
        ],
      },
      {
        id: "profit-reports",
        title: tr("تقارير ارباح الاصناف"),
        icon: TrendingUp,
        submenu: [
          { title: tr("تقرير نسبة أرباح المخزون"), section: "items-profit-report", icon: TrendingUp },
          { title: tr("تقرير ارباح فترة معينة"), section: "period-profit-report", icon: BarChart3 },
          { title: tr("تكلفة مبيعات صنف"), section: "item-sales-cost-report", icon: Package },
          { title: tr("أرباح فاتورة معينة"), section: "invoice-profit-report", icon: FileText },
          { title: tr("تسعير الإخراجات"), section: "pricing-inventory", icon: DollarSign },
        ],
      },
      {
        id: "cheques-reports",
        title: tr("تقارير الشيكات"),
        icon: WalletCards,
        submenu: [
          { title: tr("تقرير الشيكات إجمالي"), section: "cheques-total-report", icon: Layers },
          { title: tr("تقرير الشيكات تفصيلي"), section: "cheques-detailed-report", icon: ClipboardList },
        ],
      },
      {
        id: "orders-reports",
        title: tr("تقارير الطلبيات"),
        icon: BarChart3,
        submenu: [
          { title: tr("ملخص الطلبيات"), section: "order-reports", icon: BarChart3 },
          { title: tr("تقرير الطلبيات تفصيلي"), section: "orders-detailed-report", icon: ClipboardList },
          { title: tr("تقرير الطلبيات إجمالي"), section: "orders-total-report", icon: Layers },
          { title: tr("الطلبيات حسب الصنف"), section: "orders-by-item-report", icon: PackageSearch },
          { title: tr("الطلبيات حسب العميل/المورد"), section: "orders-by-party-report", icon: Users },
          { title: tr("الطلبيات غير المسلّمة"), section: "orders-backlog-report", icon: Timer },
          { title: tr("الطلبيات حسب المندوب"), section: "orders-by-salesman-report", icon: UserRound },
        ],
      },
      {
        id: "deliveries-reports",
        title: tr("تقارير الارساليات"),
        icon: Truck,
        submenu: [
            { title: tr("تقرير الارساليات"), section: "deliveries-report", icon: Truck },
            { title: tr("تقرير الارساليات الداخلية"), section: "internal-deliveries-report", icon: ArrowLeftRight },
            { title: tr("الفواتير الصادرة من إرسالية برسم البيع"), section: "consignment-invoices-report", icon: FileText },
          ],
      },
      {
        // لوحات تحليلية برسوم بيانية (components/reports/statistical-dashboards.tsx) — صلاحية مستقلة لكل لوحة
        id: "statistical-reports",
        title: tr("تقارير احصائية"),
        icon: PieChart,
        submenu: [
          { title: tr("لوحة التدفق النقدي والسيولة"), section: "cash-flow-dashboard", icon: Banknote },
          { title: tr("لوحة تحليل المبيعات والربحية"), section: "sales-dashboard", icon: TrendingUp },
          { title: tr("لوحة الذمم والتحصيل"), section: "receivables-dashboard", icon: Users },
        ],
      },
    ],
  },
  {
    id: "settings",
    title: tr("الإعدادات"),
    icon: Settings,
    submenu: [
      {
        id: "user-management",
        title: tr("اعدادات المستخدمين"),
        icon: UserCheck,
        submenu: [
          { title: tr("المستخدمين"), section: "user-settings", icon: UserCheck },
          { title: tr("الصلاحيات"), section: "permissions", icon: Shield },
          { title: tr("الأدوار الوظيفية"), section: "job-roles", icon: UserCheck },
          { title: tr("صلاحيات الأدوار الوظيفية"), section: "role-permissions", icon: Shield },
          // صلاحيات المستخدمين على الفروع: أُزيلت من القائمة مؤقتاً بطلب المستخدم (لم يُقرَّر بعد كيف
          // ستُستخدَم) — الشاشة والمسارات وجدول user_branches ما زالت موجودة، فقط غير مرتبطة بالقائمة.
          // انظر "user-branch-access-matrix" بـapp/page.tsx لإعادتها لاحقاً بسطر واحد هنا.
          { title: tr("اعدادات"), section: "user-default-accounts", icon: Settings },
          { title: tr("صلاحيات دفاتر السندات"), section: "voucher-book-permissions", icon: CreditCard },
        ],
      },
      { title: tr("إعدادات الخطوط"), section: "font-settings", icon: Settings },
      { title: tr("إعدادات النظام"), section: "system-settings", icon: Settings },
      { title: tr("إعدادات الطباعة"), section: "print-settings", icon: Printer },
      { title: tr("إعدادات الرسائل SMS"), section: "sms-settings", icon: MessageSquareText },
      { title: tr("إعدادات السندات وطباعتها"), section: "voucher-settings", icon: Printer },
      // "اعدادات عامة" أصبحت تبويباً داخل "إعدادات النظام" (المسار vouchers-general-settings باقٍ للمفضلة القديمة)
    ],
  },
  {
    id: "tools",
    title: tr("أدوات"),
    icon: Wrench,
    submenu: [
      { title: tr("البداية السريعة"), section: "personal-assistant", icon: Sparkles },
      { title: tr("اختصارات الصفحات"), section: "page-shortcuts", icon: Keyboard },
      { title: tr("إقفال الفترات"), section: "period-locks", icon: Lock },
      { title: tr("إقفال السنة المالية"), section: "year-end-closing", icon: CalendarCheck2 },
      { title: tr("اعتماد السندات"), section: "voucher-posting-tools", icon: ClipboardList },
      { title: tr("صلاحيات المستخدمين على الحسابات"), section: "account-access", icon: KeyRound },
      { title: tr("تعديل الأصناف"), section: "bulk-items", icon: ListChecks },
      { title: tr("ترحيل من انظمة اخرى"), section: "data-migration", icon: DatabaseZap },
      { title: tr("استيراد مكونات التصنيع من اكسل"), section: "manufacturing-components-import", icon: FileSpreadsheet },
      { title: tr("استيراد الأصناف التابعة من اكسل"), section: "related-items-import", icon: FileSpreadsheet },
      { title: tr("استيراد المتغيرات والخصائص من اكسل"), section: "attributes-import", icon: FileSpreadsheet },
      { title: tr("التواصل مع الإدارة"), section: "manager-attachments", icon: SendHorizontal },
      { title: tr("بريد رسائل الموظفين"), section: "manager-inbox", icon: MailOpen },
      { title: tr("بريد الرسائل والتحسينات"), section: "feature-requests", icon: Lightbulb },
    ],
  },
  //{ id: "lot-opener", title: "فتح الدفعات", icon: Unlock, section: "lot-opener" },
]

// يُسطِّح menuItems (بمن فيهم submenu المتداخل حتى مستويين) إلى خريطة section -> title واحدة —
// مصدر عناوين موحّد يُستخدم بشريط تبويبات مساحة العمل (WorkspacePane) بدل تكرار عناوين يدوياً.
function flattenSectionTitles(items: MenuItem[], acc: Record<string, string> = {}): Record<string, string> {
  for (const item of items) {
    if (item.section) acc[item.section] = item.title
    if (item.submenu) flattenSectionTitles(item.submenu, acc)
  }
  return acc
}

export const SECTION_TITLES: Record<string, string> = flattenSectionTitles(menuItems)

// يُخفي التقارير التي لا يملك المستخدم صلاحية استعلامها في الفرع النشط، والمجموعات التي تفرغ بسببها.
function filterReportItems(items: MenuItem[], canOpenReport: (section?: string | null) => boolean): MenuItem[] {
  return items.flatMap((item) => {
    if (item.submenu) {
      const submenu = filterReportItems(item.submenu, canOpenReport)
      return submenu.length ? [{ ...item, submenu }] : []
    }
    return canOpenReport(item.section) ? [item] : []
  })
}

const itemKey = (item: MenuItem) => item.id ?? item.section ?? item.title

const normalizeMenuText = (value: string) =>
  value
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()

// فلترة القائمة بنص البحث: عنصر يطابق عنوانه يظهر بكامل فروعه، وإلا تظهر فروعه المطابقة فقط.
function filterMenuByQuery(items: MenuItem[], terms: string[]): MenuItem[] {
  if (!terms.length) return items
  return items.flatMap((item) => {
    const title = normalizeMenuText(item.title)
    if (terms.every((term) => title.includes(term))) return [item]
    if (!item.submenu) return []
    const submenu = filterMenuByQuery(item.submenu, terms)
    return submenu.length ? [{ ...item, submenu }] : []
  })
}

// مفاتيح المجموعات التي تحوي القسم النشط (لفتحها تلقائياً وإبراز القسم الرئيسي الحاوي).
function findAncestorKeys(items: MenuItem[], section: string, trail: string[] = []): string[] | null {
  for (const item of items) {
    if (item.section === section && !item.submenu) return trail
    if (item.submenu) {
      if (item.section === section) return [...trail, itemKey(item)]
      const found = findAncestorKeys(item.submenu, section, [...trail, itemKey(item)])
      if (found) return found
    }
  }
  return null
}

const countLeaves = (items: MenuItem[]): number =>
  items.reduce((total, item) => total + (item.submenu ? countLeaves(item.submenu) : 1), 0)

/** لون القائمة: أي لون يختاره المستخدم — لون الخط يتبع سطوع الخلفية (contexts/menu-theme-context.tsx). مشترك بين القائمة الجانبية والأفقية. */
function MenuColorPicker() {
  const { menuColor, setMenuColor } = useMenuTheme()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={tr("لون القائمة")}
          aria-label={tr("لون القائمة")}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <Palette className="h-[18px] w-[18px]" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-3" dir={appDir()}>
        <p className="mb-2 text-sm font-bold">{tr("لون القائمة")}</p>
        <div className="grid grid-cols-6 gap-2">
          {MENU_SWATCHES.map((color) => {
            const selected = menuColor === color
            return (
              <button
                key={color || "default"}
                type="button"
                onClick={() => setMenuColor(color)}
                title={color || tr("الافتراضي (أبيض)")}
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 shadow-sm transition-transform hover:scale-110",
                  selected && "ring-2 ring-emerald-500 ring-offset-1",
                )}
                style={{ backgroundColor: color || "#ffffff" }}
              >
                {selected && <Check className={cn("h-4 w-4", isDarkColor(color) ? "text-white" : "text-slate-800")} />}
              </button>
            )
          })}
        </div>
        <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-2 py-1.5 text-sm hover:bg-slate-50 dark:border-white/10 dark:hover:bg-white/5">
          <input
            type="color"
            value={menuColor || "#ffffff"}
            onChange={(event) => setMenuColor(event.target.value)}
            className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
          />
          <span className="flex-1">{tr("لون مخصص")}</span>
          <span className="font-mono text-xs text-slate-500" dir="ltr">{menuColor || "#ffffff"}</span>
        </label>
        <button
          type="button"
          onClick={() => setMenuColor("")}
          className="mt-2 w-full rounded-lg px-2 py-1.5 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
        >
          {tr("استعادة اللون الافتراضي")}
        </button>
      </PopoverContent>
    </Popover>
  )
}

/** شعار الشركة واسمها من إعدادات النظام — يتحدّث عند حفظ الإعدادات */
function useCompanyBrand() {
  const [companyLogo, setCompanyLogo] = useState("")
  const [companyName, setCompanyName] = useState("Noon ERP")
  useEffect(() => {
    const loadCompanyBrand = async () => {
      try {
        const response = await fetch("/api/settings/system")
        if (!response.ok) return
        const data = await response.json()
        const settings = data?.settings ?? data
        setCompanyLogo(typeof settings?.company_logo === "string" ? settings.company_logo : "")
        setCompanyName(String(settings?.company_name || "Noon ERP"))
      } catch (error) {
        console.error("Failed to load company branding", error)
      }
    }
    void loadCompanyBrand()
    window.addEventListener("system-settings-updated", loadCompanyBrand)
    return () => window.removeEventListener("system-settings-updated", loadCompanyBrand)
  }, [])
  return { companyLogo, companyName }
}

/** عناصر القائمة المسموحة لهذا المستخدم/الشركة (التقارير، الملفات، الحركات، الوحدات الإضافية) */
function useVisibleMenuItems() {
  const canOpenReport = useReportAccess()
  const canOpenFile = useFileSectionAccess()
  const canOpenTransaction = useTransactionSectionAccess()
  // شاشات الوحدات الإضافية (ترحيل البيانات...) تظهر فقط إن فعّلتها إدارة المنصة للشركة
  const canOpenModule = useCompanyModuleAccess()
  return useMemo(() => filterReportItems(menuItems, section => canOpenModule(section) && canOpenReport(section) && canOpenFile(section) && canOpenTransaction(section)), [canOpenModule, canOpenReport, canOpenFile, canOpenTransaction])
}

export function Sidebar({
  isOpen,
  onToggle,
  activeSection,
  onSectionChange,
  isMobile = false,
}: SidebarProps) {
  const visibleMenuItems = useVisibleMenuItems()
  const [expandedMenus, setExpandedMenus] = useState<string[]>([])
  const [query, setQuery] = useState("")
  const { companyLogo, companyName } = useCompanyBrand()
  const { menuDarkMode, menuColor, setMenuLayout } = useMenuTheme()
  // أثناء حفظ أي سند لا يُسمح بفتح صفحة أخرى
  const savingLocked = useSavingLock()
  const searchInputRef = useRef<HTMLInputElement>(null)

  const searchTerms = useMemo(() => normalizeMenuText(query).split(" ").filter(Boolean), [query])
  const filteredItems = useMemo(() => filterMenuByQuery(visibleMenuItems, searchTerms), [visibleMenuItems, searchTerms])
  const isSearching = searchTerms.length > 0
  const activeTrail = useMemo(() => findAncestorKeys(visibleMenuItems, activeSection) ?? [], [visibleMenuItems, activeSection])

  // فتح المجموعات الحاوية للقسم النشط تلقائياً (عند التنقل من الهيدر/البحث/الروابط أيضاً)
  useEffect(() => {
    if (!activeTrail.length) return
    setExpandedMenus((current) => {
      const topLevel = activeTrail[0]
      // قسم رئيسي واحد مفتوح في كل مرة: إغلاق بقية الأقسام الرئيسية عند الانتقال لقسم آخر
      const topKeys = new Set(visibleMenuItems.map(itemKey))
      const kept = current.filter((key) => !topKeys.has(key) || key === topLevel)
      return Array.from(new Set([...kept, ...activeTrail]))
    })
  }, [activeTrail, visibleMenuItems])

  const isTopLevel = (key: string) => visibleMenuItems.some((item) => itemKey(item) === key)

  const toggleMenu = (menuId: string) => {
    setExpandedMenus((prev) => {
      if (prev.includes(menuId)) return prev.filter((id) => id !== menuId)
      // فتح قسم رئيسي يُغلق الأقسام الرئيسية الأخرى (أكورديون) — الفروع الداخلية تبقى كما هي
      if (isTopLevel(menuId)) return [...prev.filter((id) => !isTopLevel(id)), menuId]
      return [...prev, menuId]
    })
  }

  // يُعيد رابطاً حقيقياً لنفس صفحة SPA (app/page.tsx) بمعامل section — تقرأه الصفحة عند
  // التحميل لعرض نفس القسم مباشرة، فيعمل "فتح في تبويب جديد" (كليك أوسط/يمين) بشكل طبيعي دون
  // الحاجة لصفحات Next.js منفصلة لكل قسم (لا تحتوي أصلاً على القائمة الجانبية/الهيدر).
  const getSectionUrl = (section: string): string => {
    if (section === "dashboard" || section === "home-dashboard") return "/"
    return `/?section=${section}`
  }

  const handleItemClick = (item: MenuItem) => {
    if (item.submenu) {
      // شريط الأيقونات (قائمة مطوية): الضغط على قسم يفتح القائمة ويعرض فروعه
      if (!isOpen) {
        onToggle()
        setExpandedMenus((prev) => [...prev.filter((id) => !isTopLevel(id)), itemKey(item)])
      } else {
        toggleMenu(itemKey(item))
      }
      if (item.section === "internal-manufacturing-request" && !savingLocked) onSectionChange(item.section)
      return
    }
    if (savingLocked) return
    if (item.section) onSectionChange(item.section)
  }

  // عناصر القائمة بدون قائمة فرعية تُعرض كروابط <a> حقيقية (انظر getSectionUrl) — هذا يجعل
  // الزر الأوسط (فتح بتبويب جديد) وقائمة سياق المتصفح اليمنى تعملان بشكل طبيعي. الكليك العادي
  // فقط يُمنع ليُستبدل بالانتقال داخل الصفحة (SPA)، أما Ctrl/Cmd/Shift+كليك فتُترك للمتصفح.
  const handleItemLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, item: MenuItem) => {
    if (savingLocked) {
      e.preventDefault()
      return
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    handleItemClick(item)
  }

  const isExpanded = (item: MenuItem) => isSearching || expandedMenus.includes(itemKey(item))

  // ── المستوى الثاني فأعمق ──
  const renderSubItems = (items: MenuItem[], accent: Accent, depth: number) => (
    <div
      className={
        depth === 1
          ? "relative ms-[1.4rem] mt-1 space-y-0.5 border-s border-slate-200 pb-1 ps-2.5 dark:border-white/10"
          : "relative ms-3 mt-0.5 space-y-0.5 border-s border-dashed border-slate-200 ps-2.5 dark:border-white/10"
      }
    >
      {items.map((item) => {
        const key = itemKey(item)
        const Icon = item.icon
        const hasChildren = Boolean(item.submenu?.length)
        const active = activeSection === item.section
        const inTrail = activeTrail.includes(key)
        const expanded = hasChildren && isExpanded(item)
        const rowClass = cn(
          "group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 text-start transition-colors duration-150",
          depth === 1 ? "min-h-9 py-1.5 text-[0.84rem]" : "min-h-8 py-1 text-[0.8rem]",
          active
            ? cn(accent.soft, "font-bold")
            : inTrail
              ? "font-semibold text-slate-900 dark:text-white"
              : depth >= 2
                // عناصر القوائم الفرعية الداخلية بنفسجي غامق عريض (طلب المستخدم 2026-12-01؛ كان أخضر)
                ? "font-bold text-purple-700 hover:bg-purple-50 hover:text-purple-900 dark:text-purple-300 dark:hover:bg-purple-950/40 dark:hover:text-purple-100"
                : "font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white",
        )
        const content = (
          <>
            {active && <span className={cn("absolute -start-[11px] top-1.5 bottom-1.5 w-[3px] rounded-full", accent.bar)} />}
            {depth === 1 ? (
              <Icon className={cn("h-4 w-4 shrink-0", active ? "" : "text-slate-400 group-hover:text-slate-600 dark:text-slate-500 dark:group-hover:text-slate-300")} />
            ) : (
              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", active ? accent.bar : "bg-purple-400 dark:bg-purple-600")} />
            )}
            <span className="min-w-0 flex-1 truncate">{item.title}</span>
            {hasChildren && (
              <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-200", expanded && "rotate-180")} />
            )}
          </>
        )
        return (
          <div key={key}>
            {hasChildren ? (
              <button type="button" onClick={() => handleItemClick(item)} className={rowClass} aria-expanded={expanded}>
                {content}
              </button>
            ) : (
              <a href={getSectionUrl(item.section || "")} onClick={(e) => handleItemLinkClick(e, item)} className={rowClass} aria-current={active ? "page" : undefined}>
                {content}
              </a>
            )}
            {expanded && item.submenu && renderSubItems(item.submenu, accent, depth + 1)}
          </div>
        )
      })}
    </div>
  )

  const width = isMobile ? undefined : isOpen ? SIDEBAR_WIDTH : SIDEBAR_COLLAPSED_WIDTH

  return (
    // اللف بعنصر خارجي حامل لصنف "dark" (بدل وضعه على نفس عنصر الجذر) — أصناف dark: في العنصر
    // الداخلي تحتاج سلفاً حاملاً لـ.dark فعلياً (محدِّد نسل)، لا العنصر نفسه، حتى تتفعّل بصرياً.
    <div className={`user-typography ${menuDarkMode ? "dark" : ""}`}>
      <aside
        className={cn(
          "fixed start-0 top-0 z-40 flex h-[100dvh] flex-col border-e border-slate-200/80 bg-white text-slate-800 shadow-[0_0_40px_-20px_rgba(15,23,42,0.25)] transition-[width,transform] duration-300 dark:border-white/10 dark:bg-[#102131] dark:text-slate-100",
          isMobile && "z-50 w-[min(22rem,calc(100vw-1rem))]",
          isMobile && !isOpen ? "rtl:translate-x-full ltr:-translate-x-full" : "translate-x-0",
        )}
        style={{ ...(width ? { width } : {}), ...(menuColor ? { backgroundColor: menuColor } : {}) }}
        dir={appDir()}
        aria-label={tr("القائمة الرئيسية")}
      >
        {/* الهوية */}
        <div className={cn("flex shrink-0 items-center gap-3 border-b border-slate-100 dark:border-white/10", isOpen ? "px-4 py-4" : "flex-col px-2 py-4")}>
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-emerald-600">
            {companyLogo ? (
              <img src={companyLogo} alt={companyName} className="h-full w-full bg-white object-contain p-1" />
            ) : (
              <NoonMark className="h-full w-full" />
            )}
          </div>
          {isOpen && (
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[15px] font-extrabold leading-6 text-slate-900 dark:text-white" title={companyName}>{companyName}</h2>
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {tr("نظام إدارة الموارد")}
              </p>
            </div>
          )}
          <MenuColorPicker />
          {!isMobile && (
            <button
              type="button"
              onClick={() => setMenuLayout("horizontal")}
              title={tr("قائمة أفقية")}
              aria-label={tr("قائمة أفقية")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <PanelTop className="h-[18px] w-[18px]" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggle}
            title={isOpen ? tr("طي القائمة") : tr("توسيع القائمة")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
          >
            {isOpen ? <PanelRightClose className="h-[18px] w-[18px]" /> : <PanelRightOpen className="h-[18px] w-[18px]" />}
          </button>
        </div>

        {/* بحث سريع داخل القائمة */}
        {isOpen && (
          <div className="shrink-0 px-3 pb-2 pt-3">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setQuery("")
                  if (event.key === "Enter") {
                    // Enter يفتح أول شاشة مطابقة
                    const firstLeaf = (function find(items: MenuItem[]): MenuItem | null {
                      for (const item of items) {
                        if (!item.submenu && item.section) return item
                        const nested = item.submenu ? find(item.submenu) : null
                        if (nested) return nested
                      }
                      return null
                    })(filteredItems)
                    if (firstLeaf) {
                      onSectionChange(firstLeaf.section!)
                      setQuery("")
                    }
                  }
                }}
                placeholder={tr("ابحث في القائمة...")}
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 ps-9 pe-8 text-sm text-slate-800 outline-none transition-colors placeholder:text-slate-400 focus:border-emerald-400 focus:bg-white focus:ring-2 focus:ring-emerald-500/15 dark:border-white/10 dark:bg-white/5 dark:text-slate-100 dark:focus:bg-white/10"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => { setQuery(""); searchInputRef.current?.focus() }}
                  className="absolute end-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10"
                  title={tr("مسح")}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* القائمة */}
        <nav aria-busy={savingLocked} title={savingLocked ? tr("جارٍ حفظ السند، يرجى الانتظار") : undefined} className={cn(savingLocked && "pointer-events-none opacity-50", "min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-4 scrollbar-thin scrollbar-thumb-slate-300 scrollbar-track-transparent dark:scrollbar-thumb-white/10", isOpen ? "px-3 pt-1" : "px-2 pt-3")}>
          {isOpen && (
            <p className="px-2 pb-1.5 pt-1 text-[10.5px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              {isSearching ? tr("نتائج البحث ({0})", countLeaves(filteredItems)) : tr("القائمة")}
            </p>
          )}
          {isOpen && isSearching && !filteredItems.length && (
            <div className="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-sm text-slate-500 dark:border-white/10">
              {tr("لا توجد شاشة بهذا الاسم")}
            </div>
          )}
          <div className={isOpen ? "space-y-1" : "space-y-1.5"}>
            {(isOpen ? filteredItems : visibleMenuItems).map((item) => {
              const key = itemKey(item)
              const Icon = item.icon
              const accent = getAccent(item.id)
              const hasChildren = Boolean(item.submenu?.length)
              const active = activeSection === item.section
              const containsActive = activeTrail[0] === key
              const expanded = isOpen && hasChildren && isExpanded(item)

              const rowClass = cn(
                "group relative flex w-full items-center rounded-xl text-start transition-colors duration-150",
                isOpen ? "min-h-11 gap-3 px-2 py-1.5" : "h-12 justify-center",
                active || (containsActive && !expanded)
                  ? accent.soft
                  : expanded
                    ? "bg-slate-50 dark:bg-white/[0.04]"
                    : "hover:bg-slate-100 dark:hover:bg-white/[0.06]",
              )
              const content = (
                <>
                  {(active || containsActive) && (
                    <span className={cn("absolute start-0 top-2 bottom-2 w-[3px] rounded-e-full", accent.bar, !isOpen && "top-3 bottom-3")} />
                  )}
                  <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 transition-transform duration-150 group-hover:scale-[1.04]", accent.tile)}>
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                  {isOpen && (
                    <>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-[0.92rem]",
                          active || containsActive ? "font-extrabold text-slate-900 dark:text-white" : "font-semibold text-slate-700 dark:text-slate-200",
                        )}
                      >
                        {item.title}
                      </span>
                      {hasChildren && (
                        <>
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-500 dark:bg-white/10 dark:text-slate-400">
                            {countLeaves(item.submenu!)}
                          </span>
                          <ChevronDown className={cn("h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200", expanded && "rotate-180 text-slate-700 dark:text-slate-200")} />
                        </>
                      )}
                    </>
                  )}
                </>
              )

              return (
                <div key={key}>
                  {hasChildren ? (
                    <button type="button" title={!isOpen ? item.title : undefined} onClick={() => handleItemClick(item)} className={rowClass} aria-expanded={expanded}>
                      {content}
                    </button>
                  ) : (
                    <a
                      href={getSectionUrl(item.section || "")}
                      title={!isOpen ? item.title : undefined}
                      onClick={(e) => handleItemLinkClick(e, item)}
                      className={rowClass}
                      aria-current={active ? "page" : undefined}
                    >
                      {content}
                    </a>
                  )}
                  {expanded && item.submenu && renderSubItems(item.submenu, accent, 1)}
                </div>
              )
            })}
          </div>
        </nav>

        {/* التذييل */}
        <div className={cn("shrink-0 border-t border-slate-100 dark:border-white/10", isOpen ? "px-4 py-3" : "px-2 py-3")}>
          <div className={cn("flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400", !isOpen && "justify-center")}>
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
            </span>
            {isOpen && (
              <>
                <span className="text-emerald-700 dark:text-emerald-300">{tr("متصل")}</span>
                <span className="ms-auto font-mono text-[10.5px] text-slate-400">Noon ERP</span>
              </>
            )}
          </div>
          <div className={cn("mt-1.5 flex", isOpen ? "justify-start" : "justify-center")}><PoweredBy compact={!isOpen} /></div>
        </div>
      </aside>
    </div>
  )
}

// ── القائمة الأفقية (2026-12-09) ──
// شريط أعلى الشاشة بدل القائمة الجانبية، يختاره كل مستخدم (useMenuTheme().menuLayout، محفوظ في user_settings.menu_layout).
// سطح المكتب فقط — الجوال يبقى درجاً جانبياً (ERPLayout). نفس العناصر والصلاحيات واللون والروابط الحقيقية (فتح بتبويب جديد).
interface HorizontalMenuProps {
  activeSection: string
  onSectionChange: (section: string) => void
}

export function HorizontalMenu({ activeSection, onSectionChange }: HorizontalMenuProps) {
  const visibleMenuItems = useVisibleMenuItems()
  const { companyLogo, companyName } = useCompanyBrand()
  const { menuDarkMode, menuColor, setMenuLayout } = useMenuTheme()
  const savingLocked = useSavingLock()
  const activeTrail = useMemo(() => findAncestorKeys(visibleMenuItems, activeSection) ?? [], [visibleMenuItems, activeSection])
  // قسم واحد مفتوح في كل مرة؛ يُغلق عند اختيار شاشة
  const [openKey, setOpenKey] = useState<string | null>(null)

  const sectionUrl = (section: string) => (section === "dashboard" || section === "home-dashboard" ? "/" : `/?section=${section}`)
  const openLink = (event: React.MouseEvent<HTMLAnchorElement>, section?: string) => {
    if (savingLocked) { event.preventDefault(); return }
    if (event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    setOpenKey(null)
    if (section) onSectionChange(section)
  }

  // رابط شاشة داخل اللوحة؛ depth للمستويات الأعمق (مسافة بادئة)
  const renderLink = (item: MenuItem, accent: Accent, depth = 0) => {
    const active = activeSection === item.section
    return (
      <a
        key={`l-${itemKey(item)}`}
        href={sectionUrl(item.section || "")}
        onClick={(event) => openLink(event, item.section)}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2 rounded-md px-2 py-1.5 text-[0.84rem] transition-colors",
          depth > 0 && "ms-3",
          active ? cn(accent.soft, "font-bold") : "text-slate-700 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-200 dark:hover:bg-white/10",
        )}
      >
        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", active ? accent.bar : "bg-slate-300 dark:bg-slate-600")} />
        <span className="min-w-0 flex-1">{item.title}</span>
      </a>
    )
  }
  // عنوان عمود/مجموعة: إن كان للمجموعة شاشة خاصة يصبح العنوان نفسه رابطها (بدل تكرار الاسم كرابط تحته)
  const renderHeading = (item: MenuItem, accent: Accent, className: string, icon?: React.ReactNode) => {
    if (!item.section) return <p className={className}>{icon}{item.title}</p>
    const active = activeSection === item.section
    return (
      <a
        href={sectionUrl(item.section)}
        onClick={(event) => openLink(event, item.section)}
        aria-current={active ? "page" : undefined}
        className={cn(className, "rounded-t-md transition-colors hover:text-primary", active && accent.soft)}
      >
        {icon}{item.title}
      </a>
    )
  }

  // مجموعة فرعية بعمق أكبر: عنوان صغير ثم روابطها (تُسطَّح بلا قوائم منبثقة متداخلة)
  const renderNested = (items: MenuItem[], accent: Accent, depth: number): React.ReactNode =>
    items.map((item) =>
      item.submenu?.length ? (
        <div key={`g-${itemKey(item)}`} className={cn("mt-1", depth > 0 && "ms-3")}>
          {renderHeading(item, accent, "block px-2 pb-0.5 pt-1 text-[11px] font-bold text-slate-400")}
          {renderNested(item.submenu, accent, depth + 1)}
        </div>
      ) : renderLink(item, accent, depth),
    )

  // لوحة القسم: الشاشات المباشرة عموداً أول، وكل مجموعة فرعية عموداً بعنوان وأيقونة
  const renderPanel = (item: MenuItem, accent: Accent) => {
    const children = item.submenu || []
    const leaves = children.filter((child) => !child.submenu?.length)
    const groups = children.filter((child) => child.submenu?.length)
    const columns = (leaves.length ? 1 : 0) + groups.length
    return (
      <div className={cn("grid gap-x-4 gap-y-3", columns >= 4 ? "grid-cols-4" : columns === 3 ? "grid-cols-3" : columns === 2 ? "grid-cols-2" : "grid-cols-1")}>
        {(leaves.length > 0 || item.section) && (
          <div className="min-w-[13rem]">
            {renderHeading(item, accent, "mb-1 flex items-center gap-2 border-b border-slate-100 px-2 pb-1.5 text-[13px] font-extrabold text-slate-900 dark:border-white/10 dark:text-white")}
            {leaves.map((leaf) => renderLink(leaf, accent))}
          </div>
        )}
        {groups.map((group) => {
          const GroupIcon = group.icon
          return (
            <div key={itemKey(group)} className="min-w-[13rem]">
              {renderHeading(group, accent, "mb-1 flex items-center gap-2 border-b border-slate-100 px-2 pb-1.5 text-[13px] font-extrabold text-slate-900 dark:border-white/10 dark:text-white", <GroupIcon className="h-4 w-4 text-slate-400" />)}
              {renderNested(group.submenu!, accent, 0)}
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className={`user-typography shrink-0 ${menuDarkMode ? "dark" : ""}`}>
      <nav
        className={cn(
          "flex shrink-0 items-center gap-2 border-b border-slate-200/80 bg-white px-3 py-1.5 text-slate-800 dark:border-white/10 dark:bg-[#102131] dark:text-slate-100",
          savingLocked && "pointer-events-none opacity-60",
        )}
        style={menuColor ? { backgroundColor: menuColor } : undefined}
        dir={appDir()}
        aria-label={tr("القائمة الرئيسية")}
        aria-busy={savingLocked}
        title={savingLocked ? tr("جارٍ حفظ السند، يرجى الانتظار") : undefined}
      >
        <div className="flex shrink-0 items-center gap-2 pe-2" title={companyName}>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-emerald-600">
            {companyLogo ? <img src={companyLogo} alt={companyName} className="h-full w-full bg-white object-contain p-0.5" /> : <NoonMark className="h-full w-full" />}
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          {visibleMenuItems.map((item) => {
            const key = itemKey(item)
            const Icon = item.icon
            const accent = getAccent(item.id)
            const active = activeSection === item.section || activeTrail[0] === key
            const open = openKey === key
            const buttonClass = cn(
              "group flex h-9 items-center gap-1.5 rounded-lg px-2 text-[0.84rem] font-semibold transition-colors",
              active || open ? cn(accent.soft, "font-extrabold") : "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/[0.08]",
            )
            const iconTile = <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-md ring-1", accent.tile)}><Icon className="h-3.5 w-3.5" /></span>
            if (!item.submenu?.length) {
              return (
                <a key={key} href={sectionUrl(item.section || "")} onClick={(event) => openLink(event, item.section)} className={buttonClass} aria-current={activeSection === item.section ? "page" : undefined}>
                  {iconTile}<span className="whitespace-nowrap">{item.title}</span>
                </a>
              )
            }
            return (
              <Popover key={key} open={open} onOpenChange={(next) => setOpenKey(next ? key : null)}>
                <PopoverTrigger asChild>
                  <button type="button" className={buttonClass} aria-expanded={open}>
                    {iconTile}<span className="whitespace-nowrap">{item.title}</span>
                    <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform", open && "rotate-180")} />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  dir={appDir()}
                  collisionPadding={12}
                  className="w-auto max-w-[min(94vw,72rem)] max-h-[min(75vh,var(--radix-popover-content-available-height))] overflow-y-auto rounded-xl p-3 shadow-xl"
                >
                  {renderPanel(item, accent)}
                </PopoverContent>
              </Popover>
            )
          })}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <MenuColorPicker />
          <button
            type="button"
            onClick={() => setMenuLayout("vertical")}
            title={tr("قائمة جانبية")}
            aria-label={tr("قائمة جانبية")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <PanelRight className="h-[18px] w-[18px]" />
          </button>
        </div>
      </nav>
    </div>
  )
}
