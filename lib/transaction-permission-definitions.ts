export type TransactionAction = "access" | "view" | "create" | "update" | "delete" | "post"

export const TRANSACTION_FAMILIES = {
  salesman_commission: "عمولات المندوبين",
  cash_van: "البيع المتجول",
  // الكمبيالات (الأسماء = عناوين القائمة الجانبية)
  bill_note_in: "إصدار الكمبيالات الواردة",
  bill_note_out: "إصدار الكمبيالات الصادرة",
  bill_note_in_payment: "تسديد الكمبيالات الواردة",
  bill_note_out_payment: "تسديد الكمبيالات الصادرة",
  bill_note_settings: "إعدادات الكمبيالات",
  mun_settings: "إعدادات البلديات",
  mun_citizens: "المواطنون والاشتراكات",
  mun_events: "حركات الاشتراك (وصل، فصل، تركيب وتبديل العدادات)",
  mun_meters: "عدادات البلديات",
  mun_import: "استيراد المشتركين والعدادات",
  mun_tariffs: "تعرفة الخدمات البلدية",
  mun_readings: "قراءات العدادات (الاعتماد والإغلاق = ترحيل)",
  mun_billing: "فوترة البلديات (الترحيل = إصدار فواتير المبيعات)",
  mun_collection: "تحصيل البلديات (صندوق المواطن، المتأخرون، براءة الذمة)",
  mun_reports: "تقارير البلديات ولوحة المؤشرات",
  mun_prepaid: "الدفع المسبق للبلديات (استيراد مبيعات الشحن، الترحيل = قيد)",
  // المستشفيات (lib/hospitals.ts)
  hos_settings: "إعدادات وتعريفات المستشفى",
  hos_patients: "ملفات المرضى",
  hos_registration: "التسجيل والاستقبال (التسجيل عند الطبيب والخدمات)",
  hos_billing: "فوترة المستشفى والقبض (الإضافة = فاتورة وسند قبض، الحذف = إلغاء الفاتورة)",
  hos_clinical: "صفحة الطبيب (الملاحظات، التشخيص، طلبات المختبر والأشعة، الوصفات)",
  hos_nursing: "محطة التمريض (الاطلاع على الطلبات، الملاحظات، العلامات الحيوية، الخدمات التمريضية)",
  hos_lab: "المختبر (سحب العينات وإدخال النتائج)",
  hos_radiology: "الأشعة (التقارير)",
  hos_inpatient: "التنويم (الإدخال والأسرّة والخروج)",
  hos_pharmacy: "صيدلية المستشفى (صرف الأدوية)",
  hos_appointments: "مواعيد العيادات",
  hos_emergency: "الطوارئ والفرز",
  hos_surgery: "العمليات الجراحية",
  hos_blood_bank: "بنك الدم",
  hos_maternity: "الأمومة والولادة",
  hos_dialysis: "غسيل الكلى",
  hos_rehab: "التأهيل والعلاج الطبيعي",
  hos_cssd: "التعقيم المركزي",
  hos_deaths: "الوفيات والمشرحة (الحذف = اعتماد أي شهادة وفاة)",
  hos_waiting_list: "قوائم الانتظار",
  hos_surveys: "استبيانات رضا المرضى",
  hos_reports: "لوحة وتقارير المستشفى",
  hos_quality: "مؤشرات الجودة وبلاغات السلامة (التعديل = مسؤول الجودة: يرى كل البلاغات ويديرها)",
  hos_consents: "الموافقات المستنيرة (التعديل = سحب موافقة)",
  hos_ward_stock: "مستودعات الأقسام (الإضافة = طلب أدوية من قسم/الصيدلية، التعديل = إرسال النواقص والطلبات بارسالية داخلية، الحذف = رفض/إلغاء طلب). قوالب الحد الأدنى والأعلى تحتاج تعديل إعدادات المستشفى",
  hos_admissions_office: "مكتب الدخول (الإضافة = إدخال، التعديل = إعادة إدخال منوَّم وتعديل تاريخ الدخول، الحذف = إخراج إجباري، التعديل أيضاً = إرجاع المريض من المحاسبة إلى القسم)",
  sales_invoice: "فاتورة مبيعات",
  sales_delivery: "إرسالية مبيعات",
  consignment_delivery: "إرسالية برسم البيع",
  consignment_return: "مرتجع إرسالية برسم البيع",
  sales_return: "مرتجع مبيعات",
  purchase_invoice: "فاتورة مشتريات",
  purchase_delivery: "إرسالية مشتريات",
  purchase_return: "مرتجع مشتريات",
  stock_in: "سند إدخال بضاعة",
  stock_out: "سند إخراج بضاعة",
  internal_delivery: "إرسالية داخلية",
  stock_use: "سند استعمال",
  production: "سند انتاج بضاعة",
  receipt: "سند قبض",
  payment: "سند صرف",
  cheque_payment: "سند صرف شيكات",
  // شاشات الشيكات (الأسماء = عناوين القائمة الجانبية) — كل عملية على الشيك صلاحية مستقلة في CHEQUE_OPERATION_PERMISSIONS
  cheque_book: "دفاتر الشيكات",
  cheque_register: "الشيكات",
  cheque_operation: "عمليات الشيكات",
  cheque_deposit_bulk: "إيداع الشيكات",
  cheque_endorse_bulk: "تجيير الشيكات",
  outgoing_cheque_clear: "إخراج الشيكات الصادرة",
  // تتبع أوامر العمل (الأسماء = عناوين القائمة الجانبية)
  task_orders_admin: "إدارة الأقسام وسير العمل",
  order_checklist: "قوائم تحقق الطلبيات",
  sales_order_draft: "مسودات طلبيات المبيعات",
  task_board: "مركز العمل",
  task_order_tracker: "متتبع الطلبيات",
  task_order_pipeline: "خط سير الطلبيات",
  task_order_analytics: "تحليل الاختناقات وزمن الدورة",
  order_confirmation: "تأكيد الطلبيات",
  task_order_approval: "اعتماد الطلبيات الجاهزة",
  journal: "سند قيد",
  credit_note: "إشعار دائن",
  debit_note: "إشعار مدين",
  sales_order: "طلبية مبيعات",
  purchase_order: "طلبية مشتريات",
  purchase_planning: "تخطيط المشتريات الذكي",
  // fixed_asset = سجل الأصول وبطاقاتها وعملياتها؛ ولكل صفحة أخرى صلاحيتها (2026-12-31)
  fixed_asset: "الأصول الثابتة",
  fixed_asset_dashboard: "لوحة معلومات الأصول",
  fixed_asset_transaction: "حركات الأصول",
  fixed_asset_depreciation: "إهلاك الأصول",
  fixed_asset_count: "جرد الأصول",
  fixed_asset_maintenance: "صيانة الأصول",
  fixed_asset_report: "تقارير الأصول الثابتة",
  fixed_asset_category: "تصنيفات الأصول وحساباتها",
  fixed_asset_location: "مواقع الأصول",
  bank_reconciliation: "التسوية البنكية",
  bank_transfer: "الحوالات البنكية",
  bank_transfer_beneficiary: "مستفيدي الحوالات",
  bank_transfer_settings: "إعدادات الحوالات البنكية",
  promotion: "العروض والأسعار الخاصة",
  // برامج المساعدات (قسائم بلا بطاقة، lib/aid-program.ts) — الصرف نفسه من الكاشير بصلاحية "ادخال فاتورة كاشير"
  aid_program: "برامج المساعدات",
  // نظام النقاط الذهبية (نقاط، lib/loyalty.ts) — الكسب والصرف من الكاشير/المطعم بصلاحياتهما؛ update = تعديل نقاط يدوي
  loyalty: "نظام النقاط الذهبية",
  // بيانات زبائن صفحات QR (المتجر/الطاولة) للتسويق — lib/guest-profiles.ts؛ create = إرسال SMS/واتساب
  guest_profiles: "بيانات زبائن QR",
  period_lock: "إقفال الفترات",
  landed_cost: "تحميل تكاليف الشحن والجمارك",
  year_end_closing: "إقفال السنة المالية",
  voucher_posting_tools: "ترحيل السندات",
  account_access: "صلاحيات المستخدمين على الحسابات",
  // أدوات: إرسال مرفقات (فاتورة مشتريات / سند قبض) للمدير، وبريد رسائل الموظفين لاستلامها ومعالجتها
  manager_attachment: "التواصل مع الإدارة",
  manager_inbox: "بريد رسائل الموظفين",
  bulk_items: "تعديل الأصناف",
  manufacturing_components_import: "استيراد مكونات التصنيع من اكسل",
  attributes_import: "استيراد المتغيرات والخصائص من اكسل",
  related_items_import: "استيراد الأصناف التابعة من اكسل",
  // نظام ادارة الموظفين — الأسماء مطابقة لعناوين القائمة الجانبية (تُجمَّع بها في شاشة الصلاحيات). شاشة الموظفين نفسها
  // صلاحيات ملفات (lib/file-permission-definitions.ts) وتقاريره صلاحيات تقارير.
  hr_jobs: "الوظائف",
  hr_salary_items: "بنود الراتب",
  hr_tax_rules: "قوانين ضريبة الدخل",
  hr_tax_exemptions: "الإعفاءات الضريبية",
  hr_shifts: "الورديات وجدول المناوبات",
  hr_official_holidays: "العطل الرسمية",
  hr_attendance_devices: "إعداد أجهزة الحضور",
  hr_employee_salary_items: "بنود رواتب الموظفين",
  hr_salary_periods: "فتح راتب شهر",
  hr_attendance_records: "حركات البصمة (الحضور والدوام)",
  hr_attendance_processing: "معالجة حركات الدخول والخروج",
  hr_attendance_editor: "تعديل سجلات الدوام",
  hr_attendance_transactions: "حركات الدوام (إضافي وخصومات)",
  hr_salary_advances: "السلف",
  hr_salary_loans: "القروض",
  hr_cash_deductions: "خصم نقدي",
  hr_employee_leaves: "الإجازات والمغادرات والعمل الإضافي",
  hr_ess_requests: "طلبات الموظفين (الخدمة الذاتية)",
  hr_salary_journal: "إغلاق وتنفيذ قيد الراتب",
  // نظام ادارة محطات الوقود (محطات الوقود، lib/fuel.ts) — الأسماء مطابقة لعناوين القائمة الجانبية
  fuel_station: "محطات المحروقات",
  fuel_item: "أصناف المحروقات",
  fuel_counter: "عدادات المحروقات",
  fuel_customer_car: "سيارات زبائن المحروقات",
  fuel_reading: "قراءات عدادات المحروقات",
  fuel_sale: "مبيعات المحروقات (ذمم / نقدي / فحص عداد)",
  fuel_posting: "ترحيل قراءات المحروقات وإصدار الفواتير",
  fuel_shift: "شفتات المحروقات (فتح / إغلاق)",
  // الألمنيوم (lib/aluminium-systems.ts)
  alu_system: "أنظمة الألمنيوم",
  alu_project: "مشاريع الألمنيوم",
  alu_quote: "عروض أسعار الألمنيوم",
  alu_cutting: "خطط قص الألمنيوم والفضلات",
  alu_production: "أوامر تصنيع الألمنيوم",
  alu_contract: "عقود ومالية مشاريع الألمنيوم",
  alu_installation: "تركيب الألمنيوم",
  alu_service: "صيانة وضمان الألمنيوم",
  alu_reports: "تقارير ولوحة الألمنيوم",
  purchase_request: "طلبات الشراء",
  supplier_quote: "عروض أسعار الموردين",
  supplier_evaluation: "تقييم الموردين",
  import_file: "ملفات الاستيراد",
  // إدارة علاقات العملاء CRM (lib/crm.ts)
  crm_leads: "العملاء المحتملون (CRM)",
  crm_deals: "الفرص البيعية (CRM)",
  crm_activities: "المهام والمتابعات (CRM)",
  crm_settings: "إعدادات CRM",
  crm_reports: "لوحة CRM",
} as const

export const HR_TRANSACTION_FAMILIES = (Object.keys(TRANSACTION_FAMILIES) as (keyof typeof TRANSACTION_FAMILIES)[])
  .filter((family) => family.startsWith("hr_"))

export type TransactionFamily = keyof typeof TRANSACTION_FAMILIES

export const TRANSACTION_ACTION_LABELS: Record<TransactionAction, string> = {
  // الدخول لشاشة الحركة (ظهورها في القائمة وفتحها) — مثل "الدخول لشاشة فاتورة مبيعات"
  access: "الدخول لشاشة",
  view: "استعلام",
  create: "إدخال",
  update: "تعديل",
  delete: "حذف",
  post: "ترحيل وإلغاء ترحيل",
}

export const TRANSACTION_PERMISSION_CATEGORY = "صلاحيات الحركات"

export const POS_CASHIER_PERMISSION_CATEGORY = "كاشير نقطة البيع"
export const POS_CASHIER_PERMISSIONS = {
  access: "استعلام الفواتير - كاشير",
  history: "استعلام الفواتير - كاشير",
  sale: "ادخال فاتورة كاشير",
  return: "ادخال مردود - كاشير",
  gift: "ادخال هدية - كاشير",
  editInvoice: "تعديل فاتورة كاشير",
  deleteInvoice: "حذف فاتورة كاشير",
  drafts: "ادخال مسودة فاتورة - كاشير",
  receiveHandover: "استلام عهدة",
  handover: "تسليم عهدة",
  // بدونها: إيداع/سحب/إغلاق الوردية فقط بلا المبيعات والرصيد المتوقع والفرق وسجل الحركات (lib/custody-details.ts)
  viewCustodyDetails: "السماح بمشاهدة تفاصيل العهدة",
  editQuantity: "تعديل الكمية - كاشير",
  invoiceDiscount: "ادخال خصم فاتورة - كاشير",
  itemDiscount: "ادخال خصم صنف - كاشير",
  createPoint: "اضافة تعريف نقطة بيع",
  editPoint: "تعديل تعريف نقطة بيع",
  // مجموع خصم الأصناف + خصم الفاتورة فوق "أعلى نسبة خصم" في إعدادات النقطة (بلا بطاقات الخصم والحملات)
  overrideDiscount: "السماح بتجاوز نسبة الخصم في الاعدادات - كاشير",
  // حملات نقاط البيع وبطاقات الخصم (تُفحص في api/campaigns و api/pos/discount-cards)
  createCampaign: "اضافة حملة",
  editCampaign: "تعديل حملة",
  deleteCampaign: "حذف حملة",
  stopCampaign: "ايقاف حملة",
  createDiscountCard: "ادخال بطاقة خصم",
  editDiscountCard: "تعديل بطاقة خصم",
  deleteDiscountCard: "حذف بطاقة خصم",
} as const

export type PosCashierPermission = keyof typeof POS_CASHIER_PERMISSIONS

// عمليات الشيكات (app/api/cheques/_lib.ts#CHEQUE_OPERATIONS): صلاحية لكل عملية تُفحص على فرع سند الشيك، في شاشة
// "عمليات الشيكات" وفي الشاشات الجماعية (إيداع/تجيير/إخراج). المفاتيح = رمز العملية.
export const CHEQUE_OPERATION_PERMISSION_CATEGORY = "عمليات الشيكات"
export const CHEQUE_OPERATION_PERMISSIONS = {
  deposit: "إيداع شيك وارد في البنك",
  postpone: "تغيير تاريخ استحقاق شيك وارد",
  return_source: "إرجاع شيك وارد للمصدر",
  return_bank: "إرجاع شيك وارد من البنك",
  endorse: "تحويل أو تجيير شيك وارد",
  undo_endorse: "إرجاع شيك محول أو مجير",
  retrieve_customer: "استرجاع شيك من الزبون",
  collection: "تحويل شيك وارد إلى حساب التحصيل",
  cash: "سحب شيك الزبون نقداً",
  transfer_account: "تحويل شيك وارد إلى حساب آخر",
  clear_outgoing: "إخراج شيك صادر مستحق من البنك",
  bank_return_supplier: "إرجاع البنك شيكاً صادراً إلى المورد",
  retrieve_supplier: "استرجاع شيك صادر من المورد",
  repay: "إعادة صرف شيك صادر مرتجع",
  postpone_outgoing: "تغيير تاريخ استحقاق شيك صادر",
} as const
export type ChequeOperationCode = keyof typeof CHEQUE_OPERATION_PERMISSIONS
export const chequeOperationPermissionName = (code: string) =>
  (CHEQUE_OPERATION_PERMISSIONS as Record<string, string>)[code] ?? null

// شاشة المطعم (الطاولات): كل إجراء صلاحية مستقلة تُفحص على فرع الموقع (lib/restaurant.ts#authorizeRestaurant)
export const RESTAURANT_PERMISSION_CATEGORY = "المطاعم"
export const RESTAURANT_PERMISSIONS = {
  access: "الدخول لشاشة المطعم",
  openTable: "فتح طاولة - مطاعم",
  takeaway: "طلب سفري - مطاعم",
  addItems: "إضافة أصناف للطاولة - مطاعم",
  editItems: "تعديل أصناف الطاولة - مطاعم",
  deleteItems: "حذف أصناف من الطاولة - مطاعم",
  removeTableService: "حذف خدمة الطاولة - مطاعم",
  discount: "إدخال خصم - مطاعم",
  transfer: "نقل طاولة - مطاعم",
  merge: "دمج الطاولات - مطاعم",
  split: "فصل وتقسيم الطاولات - مطاعم",
  printBill: "طباعة حساب الطاولة - مطاعم",
  pay: "دفع حساب الطاولة - مطاعم",
  cancelOrder: "إلغاء طلب الطاولة - مطاعم",
  // 2026-11-18: إلغاء طلب أعلن المطبخ أنه «جاهز» (طُبخ فعلاً) — مستقلة عن الإلغاء العادي، وتُطلب فوقه
  cancelReadyOrder: "إلغاء طلب جاهز من المطبخ - مطاعم",
  receiveCustody: "استلام عهدة - مطاعم",
  handoverCustody: "تسليم عهدة - مطاعم",
  viewCustodyDetails: "السماح بمشاهدة تفاصيل العهدة - مطاعم",
  overrideDiscount: "السماح بتجاوز نسبة الخصم في الاعدادات - مطاعم",
  // ملكية الطاولات (2026-11-16): الطاولة تخص من فتحها (النادل). بدون هذه الصلاحية يعمل المستخدم على طاولاته فقط
  // (يرى الكل). منحها لمرة لكل من لديه الدخول لشاشة المطعم وقت إضافتها (ترحيل في lib/restaurant-waiters.ts)
  manageAllTables: "العمل على طاولات النوادل الآخرين - مطاعم",
  assignWaiter: "تحويل الطاولة لنادل آخر - مطاعم",
  // شاشة المطبخ (2026-11-18): مستقلة عن «الدخول لشاشة المطعم» — موظف المطبخ لا يحتاج شاشة الطاولات
  kitchenScreen: "شاشة المطبخ - مطاعم",
  // 2026-12-28: زر «تحويل إلى جاهز» في شاشة الطلب — لمطاعم بلا شاشة مطبخ
  markReady: "تحويل الطلب إلى جاهز - مطاعم",
} as const

/** دور «نادل» الافتراضي: يفتح الطاولات ويرسل الطلبات للمطبخ ويطلب الحساب — بلا دفع ولا عهدة ولا خصم ولا حذف بعد الإرسال */
export const RESTAURANT_WAITER_PERMISSIONS = ["access", "openTable", "takeaway", "addItems", "printBill"] as const

export type RestaurantPermission = keyof typeof RESTAURANT_PERMISSIONS
export const RESTAURANT_SCREEN_SECTION = "restaurant-pos"

export const RESTAURANT_KITCHEN_SECTION = "restaurant-kitchen"
export function canAccessKitchenScreen(entries: TransactionAccessEntry[] | null): boolean {
  if (!entries) return true
  const matches = entries.filter((entry) => String(entry.access_name || "").trim() === RESTAURANT_PERMISSIONS.kitchenScreen)
  if (!matches.length) return true
  return matches.every((entry) => entry.is_granted === true || entry.is_granted === 1 || entry.is_granted === "true")
}

/** الدخول لشاشة المطعم من قائمة صلاحيات المستخدم المخزّنة — قبل وصول الصلاحية للقائمة (لم تُحدَّث بعد) تبقى الشاشة متاحة والخادم يفرضها. */
export function canAccessRestaurantScreen(entries: TransactionAccessEntry[] | null): boolean {
  if (!entries) return true
  const matches = entries.filter((entry) => String(entry.access_name || "").trim() === RESTAURANT_PERMISSIONS.access)
  if (!matches.length) return true
  return matches.every((entry) => entry.is_granted === true || entry.is_granted === 1 || entry.is_granted === "true")
}

// تجاوز حد الائتمان (حد الدين) المعرّف على العميل عند حفظ فاتورة مبيعات آجلة
export const CREDIT_LIMIT_PERMISSION_CATEGORY = "العملاء والذمم"
export const CREDIT_LIMIT_OVERRIDE_PERMISSION = "السماح بتجاوز حد الدين"
// رؤية حقل "الرصيد" للعميل/المورد/الحساب داخل شاشات الحركات (نفس فئة حد الائتمان)
export const ACCOUNT_BALANCE_VIEW_PERMISSION = "السماح بمشاهدة رصيد الحساب في الحركات"
// رؤية آخر سعر شراء للأصناف (قائمة الأصناف) — بلاها يظهر **** بدل السعر
export const PURCHASE_PRICE_PERMISSION_CATEGORY = "الأصناف"
export const PURCHASE_PRICE_VIEW_PERMISSION = "السماح بمشاهدة أسعار الشراء"

// أسعار الصرف (نافذة أسعار الصرف اليومية وشاشة العملات — app/api/exchange-rates، lib/exchange-rate-access.ts):
// إضافة = أول إدخال لسعر اليوم أو عملة جديدة؛ تعديل = تغيير سعر اليوم بعد إدخاله؛ يوم سابق = أي حفظ بتاريخ قبل اليوم
// تسعير أسطر السندات (شاشة SalesDelivery: فواتير/إرساليات/مرتجعات المبيعات والمشتريات، وشاشة الطلبيات) — صلاحية لكل سند:
// "تعديل السعر في فاتورة مبيعات"... تظهر كعمليات إضافية في صف السند بشاشة الصلاحيات. تُفحص في الشاشة عند التعديل اليدوي.
export const VOUCHER_PRICING_ACTIONS = {
  price: "تعديل السعر في",
  item_discount: "إدخال خصم صنف في",
  general_discount: "إدخال خصم عام في",
  vat_rate: "تعديل نسبة الضريبة في",
} as const
export type VoucherPricingAction = keyof typeof VOUCHER_PRICING_ACTIONS
export const VOUCHER_PRICING_FAMILIES = [
  "sales_order", "sales_invoice", "sales_delivery", "consignment_delivery", "consignment_return", "sales_return",
  "purchase_order", "purchase_invoice", "purchase_delivery", "purchase_return",
] as const satisfies readonly TransactionFamily[]
export const voucherPricingPermissionName = (family: TransactionFamily, action: VoucherPricingAction) =>
  `${VOUCHER_PRICING_ACTIONS[action]} ${TRANSACTION_FAMILIES[family]}`
// ارسالية برسم البيع ومرتجعها: نقل بضاعة بلا تصنيف ضريبي ⇐ بلا صلاحية "تعديل نسبة الضريبة"
const NO_VAT_RATE_PRICING_FAMILIES: readonly TransactionFamily[] = ["consignment_delivery", "consignment_return"]
export const voucherPricingActionsFor = (family: TransactionFamily): VoucherPricingAction[] =>
  (Object.keys(VOUCHER_PRICING_ACTIONS) as VoucherPricingAction[]).filter((action) => action !== "vat_rate" || !NO_VAT_RATE_PRICING_FAMILIES.includes(family))
export const ALL_VOUCHER_PRICING_PERMISSION_NAMES = VOUCHER_PRICING_FAMILIES.flatMap((family) =>
  voucherPricingActionsFor(family).map((action) => voucherPricingPermissionName(family, action)))
/** أُنشئت ثم أُلغيت (2026-11-07) — تُحذف مع منحها */
export const REMOVED_VOUCHER_PRICING_PERMISSION_NAMES = NO_VAT_RATE_PRICING_FAMILIES.map((family) => voucherPricingPermissionName(family, "vat_rate"))

// طباعة/نسخ/إرسال SMS/إرسال واتساب لكل سند — تُفحص في شريط الأدوات الموحّد (UniversalToolbar) حسب شاشة التبويب،
// وتظهر عمليات إضافية في صف السند بشاشة الصلاحيات ("طباعة فاتورة مبيعات"...). "طباعة/نسخ طلبية مشتريات" كانتا
// موجودتين من تأسيس الشركات بلا فحص — نفس الاسم يُعاد استخدامه.
export const VOUCHER_OUTPUT_ACTIONS = {
  print: "طباعة",
  clone: "نسخ",
  sms: "إرسال SMS",
  whatsapp: "إرسال واتساب",
} as const
export type VoucherOutputAction = keyof typeof VOUCHER_OUTPUT_ACTIONS
export const VOUCHER_OUTPUT_FAMILIES = [
  "sales_order", "sales_invoice", "sales_delivery", "consignment_delivery", "consignment_return", "sales_return",
  "purchase_order", "purchase_invoice", "purchase_delivery", "purchase_return",
  "stock_in", "stock_out", "internal_delivery", "stock_use", "production",
  "receipt", "payment", "cheque_payment", "journal", "credit_note", "debit_note",
] as const satisfies readonly TransactionFamily[]
export const voucherOutputPermissionName = (family: TransactionFamily, action: VoucherOutputAction) =>
  `${VOUCHER_OUTPUT_ACTIONS[action]} ${TRANSACTION_FAMILIES[family]}`
export const isVoucherOutputFamily = (family: TransactionFamily | null | undefined): family is (typeof VOUCHER_OUTPUT_FAMILIES)[number] =>
  Boolean(family && (VOUCHER_OUTPUT_FAMILIES as readonly string[]).includes(family))
export const ALL_VOUCHER_OUTPUT_PERMISSION_NAMES = VOUCHER_OUTPUT_FAMILIES.flatMap((family) =>
  (Object.keys(VOUCHER_OUTPUT_ACTIONS) as VoucherOutputAction[]).map((action) => voucherOutputPermissionName(family, action)))

export const EXCHANGE_RATE_PERMISSION_CATEGORY = "أسعار الصرف"
export const EXCHANGE_RATE_PERMISSIONS = {
  add: "اضافة سعر الصرف",
  edit: "تعديل سعر صرف",
  editPast: "تعديل سعر صرف ليوم سابق",
} as const

// «تقرير الضريبة تحليلي» (lib/tax-analysis.ts): الدخول والطباعة والتصدير ضمن صلاحيات التقارير
export const TAX_ANALYSIS_PERMISSION_CATEGORY = "تقرير الضريبة تحليلي"
export const TAX_ANALYSIS_PERMISSIONS = {
  editTargets: "تعديل المبالغ المستهدفة للمبيعات",
  viewLog: "استعلام سجل المبالغ المستهدفة للمبيعات",
} as const

// إعدادات المستخدمين والصلاحيات (الإعدادات ← اعدادات المستخدمين): تُفتح فقط لمسؤول (دور "مدير"/admin أو "جميع
// الصلاحيات") أو لمن مُنح صراحةً هذه الصلاحية — خلافاً لباقي الشاشات، غياب الصلاحية من القائمة يعني المنع.
export const USER_ADMIN_PERMISSION_CATEGORY = "الإعدادات"
export const USER_ADMIN_PERMISSION = "إدارة المستخدمين والصلاحيات"
export const USER_ADMIN_SECTIONS = [
  "user-settings", "permissions", "job-roles", "role-permissions", "user-default-accounts", "voucher-book-permissions", "user-branch-access-matrix",
  "data-migration", // ترحيل من الشامل (lib/shamel-migration) — مسؤول النظام فقط مثل /api/shamel-migration
] as const
const ADMIN_ROLE_NAMES = new Set(["admin", "administrator", "مدير", "مدير النظام", "مسؤول النظام"])
export const isAdminRoleName = (name: unknown) => ADMIN_ROLE_NAMES.has(String(name ?? "").trim().toLowerCase())
export const isUserAdminSection = (section: string | null | undefined) => Boolean(section && (USER_ADMIN_SECTIONS as readonly string[]).includes(section))

/** الدخول لشاشات المستخدمين والصلاحيات من جهة الواجهة (الخادم يفرضها أيضاً على عمليات الحفظ). */
export function canAccessUserAdminScreen(entries: TransactionAccessEntry[] | null, user: { role?: string | null; permissions?: Record<string, unknown> | null } | null): boolean {
  if (!user) return false
  // المسؤول (isSystemAdmin على الخادم) تصله كل الصلاحيات ممنوحة ضمن entries
  if (!entries) return false
  return entries.some((entry) => String(entry.access_name || "").trim() === USER_ADMIN_PERMISSION && (entry.is_granted === true || entry.is_granted === 1 || entry.is_granted === "true"))
}

/**
 * الإجراءات الفعلية لكل حركة — الافتراضي كل الإجراءات الستة؛ شاشات الأدوات تحتاج بعضها فقط
 * (لا معنى لـ"ترحيل تعديل الأصناف" أو "إدخال بريد رسائل الموظفين"). ما يُحذف من هنا يُزال من شاشة الصلاحيات ومن قاعدة البيانات.
 */
export const TRANSACTION_FAMILY_ACTIONS: Partial<Record<TransactionFamily, TransactionAction[]>> = {
  fixed_asset_dashboard: ["access", "view"],
  fixed_asset_transaction: ["access", "view"],
  fixed_asset_depreciation: ["access", "view", "post"],
  fixed_asset_count: ["access", "view", "create", "update", "delete"],
  fixed_asset_maintenance: ["access", "view", "create", "update", "delete"],
  fixed_asset_report: ["access", "view"],
  fixed_asset_category: ["access", "view", "create", "update", "delete"],
  fixed_asset_location: ["access", "view", "create", "update", "delete"],
  bulk_items: ["access", "update"],
  manufacturing_components_import: ["access", "update"],
  attributes_import: ["access", "update"],
  related_items_import: ["access", "update"],
  aid_program: ["access", "view", "create", "update", "delete"],
  loyalty: ["access", "view", "create", "update", "delete"],
  hr_ess_requests: ["access", "view", "post"],
  guest_profiles: ["access", "view", "create", "update", "delete"],
  cheque_book: ["access", "view", "create", "update"],
  cheque_register: ["access", "view"],
  cheque_operation: ["access"],
  cheque_deposit_bulk: ["access"],
  cheque_endorse_bulk: ["access"],
  outgoing_cheque_clear: ["access"],
  task_orders_admin: ["access", "view", "create", "update", "delete"],
  order_checklist: ["access", "view", "create", "update", "delete"],
  sales_order_draft: ["access", "view", "create", "update", "delete"],
  // متابعة طلباتي: العمل على المهمة يحدده تكليفها (القسم/المستخدم)؛ هنا ما يتجاوزه: رؤية كل المهام والتحويل والإجراء الإجباري
  task_board: ["access", "view", "update", "delete"],
  task_order_tracker: ["access"],
  task_order_pipeline: ["access"],
  task_order_analytics: ["access"],
  order_confirmation: ["access", "post"],
  task_order_approval: ["access", "post"],
  // أدوات: إقفال فترة/إلغاؤه، تنفيذ إقفال السنة/التراجع عنه. ترحيل السندات يفحص "ترحيل" كل سند على حدة فيكفيه الدخول.
  period_lock: ["access", "create", "update"],
  year_end_closing: ["access", "create", "delete"],
  voucher_posting_tools: ["access"],
  account_access: ["access", "update"],
  manager_attachment: ["access", "create"],
  manager_inbox: ["access", "view", "delete"],
  hr_jobs: ["access", "view", "create", "update", "delete"],
  hr_salary_items: ["access", "view", "create", "update", "delete"],
  hr_tax_rules: ["access", "view", "create", "update", "delete"],
  hr_tax_exemptions: ["access", "view", "create", "update", "delete"],
  hr_shifts: ["access", "view", "create", "update", "delete"],
  hr_official_holidays: ["access", "view", "create", "update", "delete"],
  hr_attendance_devices: ["access", "view", "create", "update", "delete"],
  hr_employee_salary_items: ["access", "view", "create", "update"],
  hr_salary_periods: ["access", "view", "create"],
  hr_attendance_records: ["access", "view", "create"],
  hr_attendance_processing: ["access", "view", "create"],
  hr_attendance_editor: ["access", "view", "update", "delete"],
  hr_salary_journal: ["access", "view", "post", "delete"],
  bill_note_in: ["access", "view", "create", "update", "delete"],
  bill_note_out: ["access", "view", "create", "update", "delete"],
  // التسديد: create = تسديد/تجيير/ارتداد/إغلاق، delete = التراجع عن حركة
  bill_note_in_payment: ["access", "view", "create", "delete"],
  bill_note_out_payment: ["access", "view", "create", "delete"],
  bill_note_settings: ["access", "update"],
  bank_transfer_beneficiary: ["access", "view", "create", "update", "delete"],
  bank_transfer_settings: ["access", "update"],
  mun_settings: ["access", "update"],
  mun_citizens: ["access", "view", "create", "update", "delete"],
  mun_events: ["access", "create"],
  mun_meters: ["access", "view", "create", "update", "delete"],
  mun_import: ["access"],
  mun_tariffs: ["access", "update"],
  mun_readings: ["access", "view", "create", "update", "delete", "post"],
  mun_billing: ["access", "view", "create", "delete", "post", "update"],
  mun_collection: ["access", "view", "create", "update", "post"],
  mun_reports: ["access", "view"],
  mun_prepaid: ["access", "view", "create", "delete", "post"],
  hos_settings: ["access", "update"],
  hos_patients: ["access", "view", "create", "update"],
  hos_registration: ["access", "view", "create", "update", "delete", "post"],
  hos_billing: ["access", "view", "create", "delete"],
  hos_clinical: ["access", "view", "create", "delete"],
  hos_nursing: ["access", "view", "create", "delete"],
  hos_lab: ["access", "view", "update"],
  hos_radiology: ["access", "view", "update"],
  hos_inpatient: ["access", "view", "create", "update", "delete"],
  hos_pharmacy: ["access", "view", "create", "update"],
  hos_appointments: ["access", "view", "create", "update"],
  hos_emergency: ["access", "view", "create", "update"],
  hos_surgery: ["access", "view", "create", "update", "delete"],
  hos_blood_bank: ["access", "view", "create", "update", "delete"],
  hos_maternity: ["access", "view", "create", "update"],
  hos_dialysis: ["access", "view", "create", "update"],
  hos_rehab: ["access", "view", "create", "update"],
  hos_cssd: ["access", "view", "create", "update"],
  hos_deaths: ["access", "view", "create", "update", "delete"],
  hos_waiting_list: ["access", "view", "create", "update"],
  hos_surveys: ["access", "view", "create", "update"],
  hos_reports: ["access", "view"],
  hos_quality: ["access", "view", "create", "update"],
  hos_consents: ["access", "view", "create", "update"],
  hos_ward_stock: ["access", "view", "create", "update", "delete"],
  hos_admissions_office: ["access", "view", "create", "update", "delete"],
  fuel_station: ["access", "view", "create", "update", "delete"],
  fuel_item: ["access", "view", "create", "update", "delete"],
  fuel_counter: ["access", "view", "create", "update", "delete"],
  fuel_customer_car: ["access", "view", "create", "update", "delete"],
  fuel_reading: ["access", "view", "create", "update", "delete"],
  fuel_sale: ["access", "view", "create", "update", "delete"],
  fuel_posting: ["access", "view", "post"],
  fuel_shift: ["access", "view", "create", "post", "delete"],
  alu_system: ["access", "view", "create", "update", "delete"],
  alu_project: ["access", "view", "create", "update", "delete"],
  alu_quote: ["access", "view", "create", "update", "delete", "post"],
  alu_cutting: ["access", "view", "create", "update", "delete", "post"],
  alu_production: ["access", "view", "create", "update", "delete", "post"],
  alu_contract: ["access", "view", "create", "update", "delete", "post"],
  alu_installation: ["access", "view", "create", "update", "delete", "post"],
  alu_service: ["access", "view", "create", "update", "delete", "post"],
  alu_reports: ["access", "view"],
  purchase_request: ["access", "view", "create", "update", "delete", "post"],
  supplier_quote: ["access", "view", "create", "update", "delete", "post"],
  supplier_evaluation: ["access", "view", "create", "delete"],
  import_file: ["access", "view", "create", "update", "delete", "post"],
  crm_leads: ["access", "view", "create", "update", "delete"],
  crm_deals: ["access", "view", "create", "update", "delete"],
  crm_activities: ["access", "view", "create", "update", "delete"],
  crm_settings: ["access", "update"],
  crm_reports: ["access", "view"],
}

/** أسماء أوضح لبعض الصلاحيات بدل "{الإجراء} {الحركة}" (مثل "تعديل تعديل الأصناف"). يجب أن تبقى فريدة في access_list. */
export const TRANSACTION_PERMISSION_NAME_OVERRIDES: Partial<Record<TransactionFamily, Partial<Record<TransactionAction, string>>>> = {
  fixed_asset_depreciation: { post: "اعتماد إهلاك الأصول وعكسه" },
  fixed_asset_count: { update: "فحص الأصول في الجرد وإغلاقه" },
  fixed_asset_maintenance: { update: "تعديل مواعيد صيانة الأصول وتنفيذها" },
  bulk_items: { update: "تنفيذ تعديل الأصناف الجماعي" },
  manufacturing_components_import: { update: "حفظ مكونات التصنيع المستوردة" },
  attributes_import: { update: "حفظ المتغيرات والخصائص المستوردة" },
  related_items_import: { update: "حفظ الأصناف التابعة المستوردة" },
  aid_program: { view: "استعلام برامج المساعدات والمستفيدين", create: "إضافة نشاط مساعدة واستيراد مستفيدين", update: "تعديل نشاط مساعدة وتعبئة وإلغاء رموز المستفيدين", delete: "حذف نشاط مساعدة" },
  loyalty: { view: "استعلام أعضاء النقاط الذهبية والتقارير", create: "تسجيل عضو نقاط ذهبية", update: "تعديل إعدادات النقاط الذهبية والأعضاء وتعديل النقاط يدوياً", delete: "حذف عضو نقاط ذهبية" },
  guest_profiles: { view: "استعلام بيانات زبائن QR", create: "إرسال رسائل SMS/واتساب لزبائن QR", update: "تعديل بيانات زبائن QR", delete: "حذف زبون QR" },
  cheque_book: { view: "استعلام دفاتر الشيكات", create: "إضافة دفتر شيكات", update: "تعديل دفتر شيكات" },
  cheque_register: { view: "استعلام الشيكات وسجل عملياتها" },
  task_orders_admin: { view: "استعلام الأقسام وسير العمل", create: "إضافة قسم أو سير عمل", update: "تعديل الأقسام وسير العمل", delete: "حذف قسم أو سير عمل" },
  order_checklist: { view: "استعلام قوائم تحقق الطلبيات", create: "إضافة قائمة تحقق", update: "تعديل قائمة تحقق", delete: "حذف قائمة تحقق" },
  // نفس أسماء صلاحيات المسودات القائمة — فتبقى المنح كما هي
  sales_order_draft: { view: "استعلام مسودة طلبية مبيعات", create: "إضافة مسودة طلبية مبيعات", update: "تعديل مسودة طلبية مبيعات", delete: "إلغاء مسودة طلبية مبيعات" },
  task_board: { view: "استعلام كل مهام الأقسام", update: "تحويل مهمة لمستخدم آخر", delete: "الإنهاء والرفض الإجباري للمهام" },
  order_confirmation: { post: "تأكيد مسودة الطلبية وتحويلها لطلبية مبيعات" },
  task_order_approval: { post: "اعتماد الطلبية الجاهزة" },
  period_lock: { create: "إقفال فترة", update: "إلغاء إقفال فترة وتعديلها" },
  year_end_closing: { create: "تنفيذ إقفال السنة المالية", delete: "التراجع عن إقفال السنة المالية" },
  manager_attachment: { create: "التواصل مع الإدارة" },
  manager_inbox: { view: "استعلام ومعالجة بريد رسائل الموظفين", delete: "حذف مرفقات بريد رسائل الموظفين" },
  hr_salary_periods: { create: "تنفيذ فتح راتب شهر" },
  hr_attendance_records: { create: "إدخال وقراءة حركات البصمة (الحضور والدوام)" },
  hr_attendance_processing: { create: "تنفيذ معالجة حركات الدخول والخروج" },
  hr_attendance_editor: { view: "استعلام سجلات الدوام", update: "تعديل سجلات الدوام يدوياً", delete: "حذف سجلات الدوام" },
  hr_attendance_transactions: { post: "اعتماد حركات الدوام (إضافي وخصومات)" },
  hr_salary_journal: { post: "تنفيذ إغلاق الرواتب وقيد الراتب", delete: "إلغاء إغلاق الرواتب" },
  hr_ess_requests: { view: "استعلام طلبات الموظفين (الخدمة الذاتية)", post: "اعتماد ورفض طلبات الموظفين (الخدمة الذاتية)" },
  alu_cutting: { post: "اعتماد خطط قص الألمنيوم وتنفيذها", update: "إعادة حساب خطط القص وإدارة الفضلات" },
  alu_production: { post: "استلام إنتاج الألمنيوم للمخزون وإغلاق أوامر التصنيع", update: "تسجيل مراحل تصنيع الألمنيوم وإلغاء الأوامر" },
  alu_contract: { post: "توقيع وإنجاز وإلغاء عقود الألمنيوم", update: "تعديل عقود الألمنيوم وربط سندات القبض والفواتير بالمشاريع" },
  alu_installation: { post: "إنجاز زيارات التركيب وتوقيع العميل وإعادة فتحها", update: "تعديل زيارات التركيب وبدؤها وإلغاؤها ورفع الصور" },
  alu_service: { post: "حل وإغلاق بلاغات الصيانة وإعادة فتحها", update: "تعديل بلاغات الصيانة وجدولتها وربط فواتيرها" },
  alu_quote: { post: "اعتماد ورفض عروض أسعار الألمنيوم وتحويلها لطلبية مبيعات" },
  purchase_request: { post: "اعتماد ورفض طلبات الشراء" },
  supplier_quote: { post: "ترسية عروض الموردين وإنشاء طلبيات المشتريات منها" },
  supplier_evaluation: { view: "استعلام تقييم الموردين", create: "إضافة تقييم مورد", delete: "حذف تقييم مورد" },
  import_file: { post: "تغيير حالة ملفات الاستيراد (شحن/وصول/تخليص/إغلاق)" },
  fuel_posting: { post: "ترحيل وإلغاء ترحيل قراءات المحروقات" },
  // التسجيل عند الطبيب والخدمات والقبض لتاريخ غير اليوم (hos-registration + api/hospitals reg_line/reg_form)
  hos_registration: { post: "التسجيل والإضافة في يوم سابق أو لاحق - المستشفى" },
  fuel_shift: { create: "فتح شفت محروقات", post: "إغلاق شفت المحروقات وترحيله / إعادة فتحه", delete: "حذف شفت محروقات مفتوح" },
}

/** اسم الصلاحية كما يُعرض: «ترحيل» صارت «اعتماد» في كل النظام (2026-12-28). الاسم المخزَّن في access_list يبقى كما هو لأن
 *  المنح يُطابَق بالاسم — لا تُغيِّر الأسماء أعلاه، بل اعرضها عبر هذه الدالة. */
export const permissionDisplayName = (name: string) => name
  .replace("(الاعتماد والإغلاق = ترحيل)", "(الاعتماد والإغلاق)")
  .replace(/(?<![\u0621-\u0652])للترحيل/g, "للاعتماد")
  .replace(/ترحيل/g, "اعتماد")
  // صلاحية سجل الأصول تُعرض باسم صفحتها بعد فصل صفحات الأصول
  .replace(/^((?:الدخول لشاشة|استعلام|إدخال|تعديل|حذف|اعتماد وإلغاء اعتماد) )?الأصول الثابتة$/, "$1سجل الأصول الثابتة")

export const transactionActionsFor = (family: TransactionFamily): TransactionAction[] =>
  TRANSACTION_FAMILY_ACTIONS[family] ?? (Object.keys(TRANSACTION_ACTION_LABELS) as TransactionAction[])

const defaultTransactionPermissionName = (family: TransactionFamily, action: TransactionAction) =>
  `${TRANSACTION_ACTION_LABELS[action]} ${TRANSACTION_FAMILIES[family]}`

export function transactionPermissionName(family: TransactionFamily, action: TransactionAction) {
  return TRANSACTION_PERMISSION_NAME_OVERRIDES[family]?.[action] ?? defaultTransactionPermissionName(family, action)
}

/** صلاحيات تُعاد تسميتها (الاسم الافتراضي القديم ← الاسم الجديد) مع الإبقاء على المنح */
export const RENAMED_TRANSACTION_PERMISSIONS: { from: string; to: string }[] = (Object.keys(TRANSACTION_PERMISSION_NAME_OVERRIDES) as TransactionFamily[])
  .flatMap((family) => (Object.keys(TRANSACTION_PERMISSION_NAME_OVERRIDES[family] || {}) as TransactionAction[])
    .map((action) => ({ from: defaultTransactionPermissionName(family, action), to: transactionPermissionName(family, action) })))
  // شاشات أُعيدت تسميتها (2026-10-29): الأسماء الكاملة القديمة ← الجديدة — الصلاحيات تُطابَق بالاسم، فبدون هذا يفقد المستخدمون منحهم
  .concat([
    { from: "الدخول لشاشة إرسال مرفقات للمدير", to: transactionPermissionName("manager_attachment", "access") },
    { from: "إرسال مرفقات للمدير", to: transactionPermissionName("manager_attachment", "create") },
    { from: "الدخول لشاشة بريد الرسائل", to: transactionPermissionName("manager_inbox", "access") },
    { from: "استعلام ومعالجة بريد الرسائل", to: transactionPermissionName("manager_inbox", "view") },
    { from: "حذف مرفقات بريد الرسائل", to: transactionPermissionName("manager_inbox", "delete") },
    // 2026-11-07: «من Excel» ⇐ «من اكسل» ليطابق عنوان القائمة (تجميع شاشة الصلاحيات بالعنوان)
    { from: "الدخول لشاشة استيراد مكونات التصنيع من Excel", to: transactionPermissionName("manufacturing_components_import", "access") },
  ])
  // تسمية مخصّصة تساوي الاسم الافتراضي (مثل «استعلام دفاتر الشيكات») ليست إعادة تسمية: كانت تُعدّ اسماً متروكاً فتُحذف
  // الصلاحية ومنحها في كل مزامنة (2026-12-23) — تعود غير مفعّلة بعد الحفظ
  .filter((rename) => rename.from !== rename.to)

const CURRENT_TRANSACTION_PERMISSION_NAMES = new Set((Object.keys(TRANSACTION_FAMILIES) as TransactionFamily[])
  .flatMap((family) => transactionActionsFor(family).map((action) => transactionPermissionName(family, action))))

/** صلاحيات حركات لم تعد مستخدمة (إجراءات خارج TRANSACTION_FAMILY_ACTIONS) — تُحذف مع منحها */
export const REMOVED_TRANSACTION_PERMISSION_NAMES: string[] = (Object.keys(TRANSACTION_FAMILY_ACTIONS) as TransactionFamily[])
  .flatMap((family) => (Object.keys(TRANSACTION_ACTION_LABELS) as TransactionAction[])
    .filter((action) => !transactionActionsFor(family).includes(action))
    .map((action) => defaultTransactionPermissionName(family, action)))
  // اسم ما زال مستخدماً لإجراء قائم (في هذه الحركة أو غيرها) لا يُحذف أبداً
  .filter((name) => !CURRENT_TRANSACTION_PERMISSION_NAMES.has(name))

/** صلاحيات قديمة من تأسيس الشركة لا يفحصها شيء وتكرّر صلاحية حركة ("الدخول لشاشة طلبيات المشتريات" ⇐ "الدخول لشاشة طلبية مشتريات") — تُحذف مع منحها */
export const LEGACY_DUPLICATE_PERMISSION_NAMES: string[] = [
  "الدخول لشاشة طلبيات المشتريات",
  // التقرير صار اسمه «تقرير الضريبة تحليلي» وصفحة الإعدادات بالاسم القديم أُزيلت (2026-12-29)
  "استعلام سياسة التعامل مع الضريبة", "إضافة وتعديل سياسة التعامل مع الضريبة", "تفعيل وإيقاف سياسة التعامل مع الضريبة", "استعلام سجل تغييرات سياسة الضريبة",
  "طباعة التقرير سياسة التعامل مع الضريبة", "إرسال التقرير عبر واتساب سياسة التعامل مع الضريبة", "تصدير التقرير سياسة التعامل مع الضريبة",
]

export function legacyTransactionPermissionName(family: TransactionFamily, action: TransactionAction) {
  return action === "view" ? `عرض ${TRANSACTION_FAMILIES[family]}` : null
}

/** صلاحيات صفحات الأصول الثابتة المستقلة ← الإجراء الذي كان يحكمها في fixed_asset (نقل المنح مرة واحدة، lib/permissions.ts) */
export const FIXED_ASSET_PAGE_GRANTS: { from: string; to: string }[] = (Object.keys(TRANSACTION_FAMILIES) as TransactionFamily[])
  .filter((family) => family.startsWith("fixed_asset_"))
  .flatMap((family) => transactionActionsFor(family).map((action) => {
    const former: TransactionAction = action === "access" || action === "view" || action === "post" ? action : family === "fixed_asset_count" && action === "create" ? "create" : "update"
    return { from: transactionPermissionName("fixed_asset", former), to: transactionPermissionName(family, action) }
  }))

// شاشات القائمة (section بـapp/page.tsx) لكل نوع حركة — لصلاحية "الدخول لشاشة"
export const TRANSACTION_SECTIONS: Record<string, TransactionFamily> = {
  "sales-orders": "sales_order",
  "purchase-orders": "purchase_order",
  "purchase-planning": "purchase_planning",
  "sale-invoices": "sales_invoice",
  "sales-invoices": "sales_invoice",
  "sales-delivery": "sales_delivery",
  "delivery-consignment-sale": "consignment_delivery",
  "return-delivery-consignment-sale": "consignment_return",
  "return-sell": "sales_return",
  "purchase-invoices": "purchase_invoice",
  "delivery-pay": "purchase_delivery",
  "return-purchase": "purchase_return",
  "stock-in-vouchers": "stock_in",
  "stock-out-vouchers": "stock_out",
  "internal-delivery-vouchers": "internal_delivery",
  "use-vouchers": "stock_use",
  "production-vouchers": "production",
  "production-orders": "production",
  "receipt-vouchers": "receipt",
  "payment-vouchers": "payment",
  "cheque-payment-vouchers": "cheque_payment",
  "cheques-books": "cheque_book",
  cheques: "cheque_register",
  "cheque-operations": "cheque_operation",
  "cheque-deposit-bulk": "cheque_deposit_bulk",
  "cheque-endorse-bulk": "cheque_endorse_bulk",
  "outgoing-cheque-clear-bulk": "outgoing_cheque_clear",
  "task-orders-admin": "task_orders_admin",
  "order-checklists": "order_checklist",
  "draft-sales-order": "sales_order_draft",
  "task-orders-board": "task_board",
  "task-orders-tracker": "task_order_tracker",
  "task-orders-pipeline": "task_order_pipeline",
  "task-orders-analytics": "task_order_analytics",
  "order-confirmation": "order_confirmation",
  "task-orders-approval": "task_order_approval",
  "journal-vouchers": "journal",
  "credit-notes": "credit_note",
  "debit-notes": "debit_note",
  "fixed-assets": "fixed_asset_dashboard",
  "fixed-assets-register": "fixed_asset",
  "fixed-assets-transactions": "fixed_asset_transaction",
  "fixed-assets-depreciation": "fixed_asset_depreciation",
  "fixed-assets-counts": "fixed_asset_count",
  "fixed-assets-maintenance": "fixed_asset_maintenance",
  "fixed-assets-reports": "fixed_asset_report",
  "fixed-assets-categories": "fixed_asset_category",
  "fixed-assets-locations": "fixed_asset_location",
  "bank-reconciliation": "bank_reconciliation",
  "bank-transfers": "bank_transfer",
  "bank-transfer-beneficiaries": "bank_transfer_beneficiary",
  "bank-transfer-settings": "bank_transfer_settings",
  promotions: "promotion",
  "aid-program": "aid_program",
  "loyalty-program": "loyalty",
  "guest-profiles": "guest_profiles",
  "period-locks": "period_lock",
  "landed-costs": "landed_cost",
  "year-end-closing": "year_end_closing",
  "voucher-posting-tools": "voucher_posting_tools",
  "account-access": "account_access",
  "manager-attachments": "manager_attachment",
  "manager-inbox": "manager_inbox",
  "bulk-items": "bulk_items",
  "manufacturing-components-import": "manufacturing_components_import",
  "attributes-import": "attributes_import",
  "related-items-import": "related_items_import",
  "salesman-commissions": "salesman_commission",
  "commission-rules": "salesman_commission",
  "salesman-targets": "salesman_commission",
  "commission-collections": "salesman_commission",
  "commission-approval": "salesman_commission",
  "commission-payouts": "salesman_commission",
  "cash-van": "cash_van",
  "bill-notes-in": "bill_note_in",
  "bill-notes-out": "bill_note_out",
  "bill-notes-in-payment": "bill_note_in_payment",
  "bill-notes-out-payment": "bill_note_out_payment",
  "bill-notes-settings": "bill_note_settings",
  "mun-settings": "mun_settings",
  "mun-citizens": "mun_citizens",
  "mun-meters": "mun_meters",
  "mun-import": "mun_import",
  "mun-tariffs": "mun_tariffs",
  "mun-readings": "mun_readings",
  "mun-mobile-reading": "mun_readings",
  "mun-billing": "mun_billing",
  "mun-collection": "mun_collection",
  "mun-reports": "mun_reports",
  "mun-dashboard": "mun_reports",
  "mun-water-loss": "mun_readings",
  "mun-prepaid": "mun_prepaid",
  "hos-settings": "hos_settings",
  "hos-def-doctor": "hos_settings",
  "hos-def-nurse": "hos_settings",
  "hos-def-department": "hos_settings",
  "hos-def-specialty": "hos_settings",
  "hos-def-service-category": "hos_settings",
  "hos-def-service": "hos_settings",
  "hos-def-lab-test": "hos_settings",
  "hos-def-radiology-exam": "hos_settings",
  "hos-def-insurer": "hos_settings",
  "hos-def-diagnosis": "hos_settings",
  "hos-def-ward": "hos_settings",
  "hos-def-bed": "hos_settings",
  "hos-def-room-class": "hos_settings",
  "hos-def-admission-category": "hos_settings",
  "hos-def-or-room": "hos_settings",
  "hos-def-blood-component": "hos_settings",
  "hos-def-dialysis-station": "hos_settings",
  "hos-def-cssd-set": "hos_settings",
  "hos-def-mortuary-drawer": "hos_settings",
  "hos-def-survey-question": "hos_settings",
  "hos-def-consent-template": "hos_settings",
  "hos-prices": "hos_settings",
  "hos-doctor-fees": "hos_settings",
  "hos-doctor-fees-report": "hos_reports",
  "hos-devices": "hos_settings",
  "hos-drug-safety": "hos_settings",
  "hos-ews": "hos_nursing",
  "hos-admissions-office": "hos_admissions_office",
  "hos-patients": "hos_patients",
  "hos-registration": "hos_registration",
  "hos-billing": "hos_billing",
  "hos-doctor": "hos_clinical",
  "hos-nurse": "hos_nursing",
  "hos-lab": "hos_lab",
  "hos-radiology": "hos_radiology",
  "hos-inpatient": "hos_inpatient",
  "hos-pharmacy": "hos_pharmacy",
  "hos-appointments": "hos_appointments",
  "hos-emergency": "hos_emergency",
  "hos-surgery": "hos_surgery",
  "hos-blood-bank": "hos_blood_bank",
  "hos-maternity": "hos_maternity",
  "hos-dialysis": "hos_dialysis",
  "hos-rehab": "hos_rehab",
  "hos-cssd": "hos_cssd",
  "hos-deaths": "hos_deaths",
  "hos-waiting-list": "hos_waiting_list",
  "hos-surveys": "hos_surveys",
  "hos-dashboard": "hos_reports",
  "hos-reports": "hos_reports",
  "hos-quality": "hos_quality",
  "hos-incidents": "hos_quality",
  "hos-consents": "hos_consents",
  "hos-ward-stock": "hos_ward_stock",
  "quick-sales-order": "sales_order",
  "employee-jobs": "hr_jobs",
  "salary-items": "hr_salary_items",
  "tax-rules": "hr_tax_rules",
  "tax-exemptions": "hr_tax_exemptions",
  shifts: "hr_shifts",
  "official-holidays": "hr_official_holidays",
  "attendance-devices": "hr_attendance_devices",
  "employee-salary-items": "hr_employee_salary_items",
  "salary-periods": "hr_salary_periods",
  "attendance-records": "hr_attendance_records",
  "attendance-processing": "hr_attendance_processing",
  "attendance-editor": "hr_attendance_editor",
  "attendance-transactions": "hr_attendance_transactions",
  "salary-advances": "hr_salary_advances",
  "salary-loans": "hr_salary_loans",
  "cash-deductions": "hr_cash_deductions",
  "employee-leaves": "hr_employee_leaves",
  "employee-requests": "hr_ess_requests",
  "salary-journal": "hr_salary_journal",
  "fuel-stations": "fuel_station",
  "fuel-items": "fuel_item",
  "fuel-counters": "fuel_counter",
  "fuel-customer-cars": "fuel_customer_car",
  "fuel-readings": "fuel_reading",
  "fuel-sales": "fuel_sale",
  "fuel-posting": "fuel_posting",
  "fuel-shifts": "fuel_shift",
  "alu-systems": "alu_system",
  "alu-projects": "alu_project",
  "alu-quotes": "alu_quote",
  "alu-cutting": "alu_cutting",
  "alu-production": "alu_production",
  "alu-contracts": "alu_contract",
  "alu-installations": "alu_installation",
  "alu-service": "alu_service",
  "alu-dashboard": "alu_reports",
  "alu-reports": "alu_reports",
  "purchase-requests": "purchase_request",
  "supplier-evaluation": "supplier_evaluation",
  "import-files": "import_file",
  "crm-dashboard": "crm_reports",
  "crm-leads": "crm_leads",
  "crm-pipeline": "crm_deals",
  "crm-activities": "crm_activities",
  "crm-settings": "crm_settings",
}

export function transactionFamilyForSection(section: string | null | undefined): TransactionFamily | null {
  return section && Object.prototype.hasOwnProperty.call(TRANSACTION_SECTIONS, section) ? TRANSACTION_SECTIONS[section] : null
}

export type TransactionAccessEntry = { access_name?: string | null; is_granted?: unknown }
/** الدخول لشاشة الحركة في الفرع النشط. قبل أن تصل الصلاحية الجديدة لقائمة المستخدم المخزّنة (لم تُحدَّث بعد) تبقى الشاشة متاحة. */
export function canAccessTransactionScreen(entries: TransactionAccessEntry[] | null, family: TransactionFamily): boolean {
  if (!entries) return true
  const name = transactionPermissionName(family, "access")
  const matches = entries.filter((entry) => String(entry.access_name || "").trim() === name)
  if (!matches.length) return true
  return matches.every((entry) => entry.is_granted === true || entry.is_granted === 1 || entry.is_granted === "true")
}

export const ALL_TRANSACTION_PERMISSION_NAMES = (
  Object.keys(TRANSACTION_FAMILIES) as TransactionFamily[]
).flatMap((family) =>
  transactionActionsFor(family).map((action) =>
    transactionPermissionName(family, action),
  ),
)
