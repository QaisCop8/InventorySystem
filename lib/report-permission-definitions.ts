// صلاحيات التقارير — صلاحية "استعلام" مستقلة لكل تقرير، تُدار من شاشة الصلاحيات (للدور/المستخدم/الفرع).
// مشتركة بين الخادم (التعريف والفحص) والواجهة (إخفاء التقارير غير المسموح بها من القائمة ومنع فتحها).

export const REPORT_PERMISSION_CATEGORY = "صلاحيات التقارير"

/** managersOnly: عند إنشائها تُمنح لدور «مدير» فقط لا لكل الأدوار */
export type ReportDefinition = { section: string; title: string; managersOnly?: boolean }

export const REPORT_DEFINITIONS: ReportDefinition[] = [
  // «تقرير …»: الاسم «استعلام الأصناف/الموردين» وحده هو صلاحية شاشات التعريف نفسها — لا يجوز أن يتطابقا
  { section: "items-inquiry-report", title: "تقرير استعلام الأصناف" },
  { section: "customers-inquiry-report", title: "تقرير استعلام الزبائن" },
  { section: "suppliers-inquiry-report", title: "تقرير استعلام الموردين" },
  { section: "item-card-report", title: "بطاقة صنف" },
  { section: "item-balances-report", title: "أرصدة المخزون بتاريخ معين" },
  { section: "item-valuation-report", title: "تقييم المخزون بتاريخ معين" },
  { section: "best-selling-items-report", title: "الأصناف الأكثر مبيعاً" },
  { section: "stagnant-items-report", title: "أصناف لم تتحرك منذ" },
  { section: "discount-detailed-report", title: "الخصم تفصيلي" },
  { section: "discount-total-report", title: "الخصم اجمالي" },
  { section: "bonus-detailed-report", title: "البونص تفصيلي" },
  { section: "bonus-total-report", title: "البونص اجمالي" },
  { section: "expiry-balances-report", title: "أرصدة الأصناف حسب تاريخ الصلاحية" },
  { section: "items-profit-report", title: "تقرير نسبة أرباح المخزون" },
  { section: "period-profit-report", title: "تقرير ارباح فترة معينة" },
  { section: "item-sales-cost-report", title: "تكلفة مبيعات صنف" },
  { section: "invoice-profit-report", title: "أرباح فاتورة معينة" },
  { section: "pricing-inventory", title: "تسعير الإخراجات" },
  { section: "receivables-statement-report", title: "كشف حساب ذمم" },
  { section: "accounting-statement-report", title: "كشف حساب محاسبي" },
  { section: "receivables-balances-report", title: "تقرير أرصدة الذمم بتاريخ معين" },
  { section: "accounting-balances-report", title: "تقرير أرصدة الحسابات بتاريخ معين" },
  { section: "exchange-rates-report", title: "تقرير اسعار الصرف" },
  { section: "receivables-aging-report", title: "تقرير تعمير الذمم" },
  { section: "receipts-report", title: "كشف المقبوضات" },
  { section: "cash-flow-dashboard", title: "لوحة التدفق النقدي والسيولة" },
  { section: "sales-dashboard", title: "لوحة تحليل المبيعات والربحية" },
  { section: "receivables-dashboard", title: "لوحة الذمم والتحصيل" },
  { section: "expenses-report", title: "كشف المصروفات" },
  { section: "vouchers-report", title: "تقرير السندات" },
  { section: "transactions-report", title: "تقرير الحركات" },
  { section: "trial-balance-report", title: "ميزان المراجعة" },
  { section: "balance-sheet-report", title: "الميزانية العمومية" },
  { section: "income-statement-report", title: "قائمة الدخل" },
  { section: "deliveries-report", title: "تقرير الارساليات" },
  { section: "internal-deliveries-report", title: "تقرير الارساليات الداخلية" },
  { section: "consignment-invoices-report", title: "الفواتير الصادرة من إرسالية برسم البيع" },
  { section: "tax-policy-report", title: "سياسة التعامل مع الضريبة", managersOnly: true },
  { section: "tax-calculation-report", title: "تقرير كشف احتساب الضريبة" },
  { section: "tax-sales-statement-report", title: "كشف المبيعات الضريبية" },
  { section: "tax-purchases-statement-report", title: "كشف المشتريات الضريبية" },
  { section: "tax-sales-purchases-report", title: "تقرير المبيعات والمشتريات الضريبية" },
  { section: "tax-maqasa-sales-report", title: "تقرير مبيعات المقاصة" },
  { section: "tax-maqasa-purchases-report", title: "تقرير مشتريات المقاصة" },
  { section: "cc-statement-with-report", title: "كشف حساب مع اظهار مركز تكلفة" },
  { section: "cc-statement-by-report", title: "كشف حساب حسب مركز تكلفة" },
  { section: "cc-accounts-movement-report", title: "حركة الحسابات لمراكز التكلفة" },
  { section: "cc-transactions-report", title: "تقرير الحركات مع اظهار مركز تكلفة" },
  { section: "cc-trial-balance-report", title: "ميزان مراجعة بمراكز التكلفة" },
  { section: "cc-trial-balance-accounts-report", title: "ميزان مراجعة بالحسابات" },
  { section: "cc-income-statement-report", title: "قائمة الدخل بمراكز التكلفة" },
  { section: "cc-balance-sheet-report", title: "ميزانية عمومية بمراكز التكلفة" },
  { section: "cc-income-statement-by-report", title: "قائمة الدخل حسب مركز التكلفة" },
  { section: "cc-balance-sheet-by-report", title: "ميزانية عمومية حسب مركز التكلفة" },
  { section: "order-reports", title: "ملخص الطلبيات" },
  { section: "orders-detailed-report", title: "تقرير الطلبيات تفصيلي" },
  { section: "orders-total-report", title: "تقرير الطلبيات إجمالي" },
  { section: "orders-by-item-report", title: "الطلبيات حسب الصنف" },
  { section: "orders-by-party-report", title: "الطلبيات حسب العميل/المورد" },
  { section: "orders-backlog-report", title: "الطلبيات غير المسلّمة" },
  { section: "cheques-total-report", title: "تقرير الشيكات إجمالي" },
  { section: "cheques-detailed-report", title: "تقرير الشيكات تفصيلي" },
  { section: "bill-notes-in-report", title: "تقرير الكمبيالات الواردة" },
  { section: "bill-notes-in-periods-report", title: "تقرير الكمبيالات الواردة تفصيلي فترات" },
  { section: "bill-notes-in-payments-report", title: "تقرير الكمبيالات الواردة تفصيلي حسب التسديد" },
  { section: "bill-notes-in-total-report", title: "تقرير إجمالي الكمبيالات الواردة" },
  { section: "bill-notes-out-report", title: "تقرير الكمبيالات الصادرة" },
  { section: "bill-notes-out-periods-report", title: "تقرير الكمبيالات الصادرة تفصيلي فترات" },
  { section: "bill-notes-out-payments-report", title: "تقرير الكمبيالات الصادرة تفصيلي حسب التسديد" },
  { section: "bill-notes-out-total-report", title: "تقرير إجمالي الكمبيالات الصادرة" },
  { section: "orders-by-salesman-report", title: "الطلبيات حسب المندوب" },
  { section: "batch-log-report", title: "أرشفة الرقم التشغيلي" },
  { section: "serial-movements-report", title: "تقرير حركات السيريال" },
  { section: "production-detailed-report", title: "تقرير الانتاج تفصيلي" },
  { section: "production-produced-report", title: "المواد المنتجة حسب الصنف" },
  { section: "production-raw-report", title: "استهلاك المواد الخام حسب الصنف" },
  { section: "production-vouchers-report", title: "تكلفة سندات الانتاج" },
  { section: "production-dashboard", title: "لوحة الانتاج" },
  { section: "production-variance-report", title: "انحراف استهلاك المواد الخام" },
  { section: "production-profitability-report", title: "ربحية المنتجات المصنعة" },
  { section: "production-workers-report", title: "إنتاجية العمال" },
  { section: "production-centers-report", title: "إنتاجية مراكز العمل" },
  { section: "cashier-log-report", title: "تقرير متابعة الكاشير" },
  { section: "pos-custody-report", title: "تقرير عهد البيع بالتجزئة" },
  { section: "cashier-log-total-report", title: "تقرير حركات الكاشير إجمالي" },
  { section: "cashier-log-detailed-report", title: "تقرير حركات الكاشير تفصيلي" },
  { section: "task-orders-report", title: "تقارير أوامر العمل" },
  { section: "restaurant-monitor-report", title: "مراقبة المطعم" },
  { section: "restaurant-custody-report", title: "تقرير عهد المطعم" },
  { section: "restaurant-tables-report", title: "تقرير الطاولات" },
  { section: "restaurant-orders-report", title: "طلبات المطعم تفصيلي" },
  { section: "restaurant-items-report", title: "الأصناف المباعة في المطعم" },
  { section: "restaurant-waiters-report", title: "المطعم حسب النادل" },
  { section: "restaurant-locations-report", title: "المطعم حسب الموقع" },
  { section: "restaurant-hours-report", title: "أوقات الذروة في المطعم" },
  { section: "voucher-audit-report", title: "تقرير ارشفة السندات" },
  { section: "file-audit-report", title: "تقرير ارشفة الملفات" },
  { section: "report-audit-report", title: "تقرير ارشفة التقارير" },
  { section: "sales-drafts-archive-report", title: "تقرير ارشفة مسودات طلبيات المبيعات" },
  { section: "payroll", title: "كشف الرواتب" },
  { section: "salary-items-report", title: "تقرير بنود الرواتب" },
  { section: "income-tax-report", title: "ضريبة دخل الموظفين" },
  { section: "attendance-detailed-report", title: "دخول الموظفين تفصيلي" },
  { section: "attendance-summary-report", title: "دخول الموظفين إجمالي" },
  { section: "employee-leave-balances-report", title: "أرصدة إجازات الموظفين" },
  { section: "salary-slips-report", title: "طباعة كشف الراتب" },
  { section: "fuel-counters-report", title: "العدادات إجمالي" },
  { section: "fuel-custody-report", title: "تسليم عهدة مندوب - محروقات" },
  { section: "fuel-stock-report", title: "أرصدة مخزون المحروقات" },
  { section: "fuel-customers-report", title: "أرصدة ومبيعات زبائن المحروقات" },
  { section: "fuel-items-report", title: "تقرير أصناف حسب المحطة" },
  { section: "fuel-salesmen-report", title: "تقرير عمولة البيع - محروقات" },
  { section: "fuel-outside-report", title: "تقرير مبيعات خارج العداد" },
  { section: "fuel-cars-report", title: "تقرير سيارات الزبائن - محروقات" },
  { section: "fuel-discount-report", title: "تقرير إجمالي الخصم - محروقات" },
  { section: "fuel-period-report", title: "إجمالي مبيعات المحروقات حسب فترة" },
  { section: "fuel-detailed-report", title: "تقرير المحروقات تفصيلي" },
]

/** اسم الصلاحية كما يظهر في شاشة الصلاحيات. */
export const reportPermissionName = (title: string) => `استعلام ${title}`
export const reportPrintPermissionName = (title: string) => `طباعة التقرير ${title}`
export const reportWhatsAppPermissionName = (title: string) => `إرسال التقرير عبر واتساب ${title}`

export const reportExportPermissionName = (title: string) => `تصدير التقرير ${title}`

export type ReportPermissionAction = "access" | "print" | "whatsapp" | "export"
export const reportPermissionNameForTitle = (title: string, action: ReportPermissionAction) => {
  if (action === "print") return reportPrintPermissionName(title)
  if (action === "whatsapp") return reportWhatsAppPermissionName(title)
  if (action === "export") return reportExportPermissionName(title)
  return reportPermissionName(title)
}

const BY_SECTION = new Map(REPORT_DEFINITIONS.map((definition) => [definition.section, definition]))
export const reportDefinitionFor = (section: string | null | undefined) => (section ? BY_SECTION.get(section) : undefined)
export const isReportSection = (section: string | null | undefined) => Boolean(reportDefinitionFor(section))
export const reportPermissionNameFor = (section: string, action: ReportPermissionAction = "access") => {
  const definition = reportDefinitionFor(section)
  return definition ? reportPermissionNameForTitle(definition.title, action) : null
}
