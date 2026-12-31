"use client"

import { tr, appDir } from "@/lib/i18n"
import type React from "react"
import { ReportAccessGate } from "@/components/auth/report-access-gate"
import { FileAccessGate } from "@/components/auth/file-access-gate"
import { fileFamilyForSection } from "@/lib/file-permission-definitions"
import { TransactionAccessGate } from "@/components/auth/transaction-access-gate"
import { isUserAdminSection, transactionFamilyForSection } from "@/lib/transaction-permission-definitions"
import { isReportSection } from "@/lib/report-permission-definitions"
import { Suspense, useState, useEffect, useRef } from "react"
import { useSearchParams, useRouter, usePathname } from "next/navigation"
import { sectionFromLocation, sectionHref, setSectionUrl } from "@/lib/section-url"
import { requestGuardedNavigation } from "@/lib/navigation-guard"
import { ProtectedRoute } from "@/components/auth/protected-route"
import { ERPLayout } from "@/components/erp-layout"
import { activateCompany } from "@/lib/tenant-client"
import { SECTION_TITLES } from "@/components/sidebar"
// تبويب فُتح من المساعد الذكي (?handoff=): ينقل بياناته إلى sessionStorage قبل تركيب أي شاشة
import "@/lib/new-tab-handoff"
import { shouldResumePos } from "@/lib/pos-offline"
import { appModeSection } from "@/lib/app-mode"
import { AppModeShell } from "@/components/app-mode-shell"
import { DemoFillGate } from "@/components/demo/demo-fill-gate"
import { DemoTour } from "@/components/demo/demo-tour"
import { useWorkspace } from "@/contexts/workspace-context"
import { WorkspacePane } from "@/components/workspace/workspace-pane"
import { useBranchReloadKey } from "@/components/auth/use-branch-reload-key"
import { useClassicGreen } from "@/hooks/use-classic-green"


// Import all components
const Dashboard = dynamic(() => import("@/components/dashboard").then((mod) => mod.Dashboard), { ssr: false })
import dynamic from "next/dynamic"

// Dynamically import heavy client-only components to avoid pulling browser-only
// libraries (e.g. @grapecity/wijmo) into the server prerender bundle.
const SalesOrders = dynamic(() => import("@/components/orders/sales-orders").then(mod => mod.SalesOrders), { ssr: false })
const SaleInvoices = dynamic(() => import("@/components/orders/sale-invoices").then(mod => mod.SaleInvoices), { ssr: false })
const Products = dynamic(() => import("@/components/products/products").then(mod => mod.Products), { ssr: false })
const Services = dynamic(() => import("@/components/products/services").then(mod => mod.Services), { ssr: false })
const lazyNamed = (loader: () => Promise<any>, name: string) => dynamic(() => loader().then((mod) => mod[name]), { ssr: false })
const lazyDefault = (loader: () => Promise<any>): React.ComponentType<any> => dynamic(loader, { ssr: false })
const FeatureRequests = lazyDefault(() => import("@/components/tools/feature-requests"))
const FixedAssetsPage = lazyDefault(() => import("@/components/fixed-assets/fixed-assets-module"))
const OrderReports = lazyNamed(() => import("@/components/reports/order-reports"), "OrderReports")
const ProductReports = lazyNamed(() => import("@/components/reports/product-reports"), "ProductReports")
const ItemBalancesReport = lazyNamed(() => import("@/components/reports/item-balances-report"), "ItemBalancesReport")
const ExpiryBalancesReport = lazyNamed(() => import("@/components/reports/expiry-balances-report"), "ExpiryBalancesReport")
const ItemsProfitReport = lazyNamed(() => import("@/components/reports/sales-profit-report"), "ItemsProfitReport")
const PeriodProfitReport = lazyNamed(() => import("@/components/reports/sales-profit-report"), "PeriodProfitReport")
const InvoiceProfitReport = lazyNamed(() => import("@/components/reports/sales-profit-report"), "InvoiceProfitReport")
const ItemSalesCostReport = lazyNamed(() => import("@/components/reports/sales-profit-report"), "ItemSalesCostReport")
const PricingInventoryPage = lazyNamed(() => import("@/components/reports/sales-profit-report"), "PricingInventoryPage")
const ItemValuationReport = lazyNamed(() => import("@/components/reports/item-valuation-report"), "ItemValuationReport")
const ItemCardReport = lazyNamed(() => import("@/components/reports/item-card-report"), "ItemCardReport")
const Customers = lazyDefault(() => import("@/components/products/customers"))
const ProductGroups = lazyDefault(() => import("@/components/products/product-groups"))
const BrandTypes = lazyDefault(() => import("@/components/products/brand-types"))
const Brands = lazyDefault(() => import("@/components/products/brands"))
const Cars = lazyDefault(() => import("@/components/products/cars"))
const CashVan = lazyDefault(() => import("@/components/sales/cash-van"))
const QuickSalesOrderPage = lazyDefault(() => import("@/components/sales/quick-sales-order-page"))
const Drivers = lazyDefault(() => import("@/components/products/drivers"))
const SalesmenPage = lazyDefault(() => import("@/components/salesmen/salesmen-pages"))
const ExchangeRates = lazyNamed(() => import("@/components/data/exchange-rates"), "ExchangeRates")
const ExchangeRatesReport = lazyNamed(() => import("@/components/reports/exchange-rates-report"), "ExchangeRatesReport")
const BatchMovements = lazyNamed(() => import("@/components/inventory/batch-movements"), "BatchMovements")
const BatchReports = lazyNamed(() => import("@/components/reports/batch-reports"), "BatchReports")
const BatchLogReport = lazyNamed(() => import("@/components/reports/batch-log-report"), "BatchLogReport")
const SerialMovementsReport = lazyNamed(() => import("@/components/reports/serial-movements-report"), "SerialMovementsReport")
const StockCounts = lazyDefault(() => import("@/components/inventory/stock-counts"))
const StockCountApproval = lazyDefault(() => import("@/components/inventory/stock-count-approval"))
const ProductionVouchers = lazyDefault(() => import("@/components/inventory/production-vouchers"))
const ProductionOrders = lazyDefault(() => import("@/components/inventory/production-orders"))
const AccountAccess = lazyDefault(() => import("@/components/tools/account-access"))
const ManagerAttachments = lazyDefault(() => import("@/components/tools/manager-attachments"))
const ManagerInbox = lazyDefault(() => import("@/components/tools/manager-inbox"))
const BulkItems = lazyDefault(() => import("@/components/tools/bulk-items"))
const DataMigration = lazyDefault(() => import("@/components/tools/data-migration"))
const ManufacturingComponentsImport = lazyDefault(() => import("@/components/tools/manufacturing-components-import"))
const RelatedItemsImport = lazyDefault(() => import("@/components/tools/related-items-import"))
const AttributesImport = lazyDefault(() => import("@/components/tools/attributes-import"))
const ReceivablesStatementReport = lazyNamed(() => import("@/components/reports/account-statement-report"), "ReceivablesStatementReport")
const AccountingStatementReport = lazyNamed(() => import("@/components/reports/account-statement-report"), "AccountingStatementReport")
const ReceivablesBalancesReport = lazyNamed(() => import("@/components/reports/account-balances-report"), "ReceivablesBalancesReport")
const CashFlowDashboard = lazyNamed(() => import("@/components/reports/statistical-dashboards"), "CashFlowDashboard")
const SalesDashboard = lazyNamed(() => import("@/components/reports/statistical-dashboards"), "SalesDashboard")
const ReceivablesDashboard = lazyNamed(() => import("@/components/reports/statistical-dashboards"), "ReceivablesDashboard")
const ReceiptsReport = lazyNamed(() => import("@/components/reports/receipts-expenses-report"), "ReceiptsReport")
const ExpensesReport = lazyNamed(() => import("@/components/reports/receipts-expenses-report"), "ExpensesReport")
const ReceivablesAgingReport = lazyNamed(() => import("@/components/reports/receivables-aging-report"), "ReceivablesAgingReport")
const AccountingBalancesReport = lazyNamed(() => import("@/components/reports/account-balances-report"), "AccountingBalancesReport")
const VouchersReport = lazyNamed(() => import("@/components/reports/financial-report"), "VouchersReport")
const TransactionsReport = lazyNamed(() => import("@/components/reports/financial-report"), "TransactionsReport")
const TrialBalanceReport = lazyNamed(() => import("@/components/reports/financial-report"), "TrialBalanceReport")
const BalanceSheetReport = lazyNamed(() => import("@/components/reports/financial-report"), "BalanceSheetReport")
const IncomeStatementReport = lazyNamed(() => import("@/components/reports/financial-report"), "IncomeStatementReport")
const DeliveriesListReport = lazyNamed(() => import("@/components/reports/deliveries-reports"), "DeliveriesListReport")
const InternalDeliveriesReport = lazyNamed(() => import("@/components/reports/deliveries-reports"), "InternalDeliveriesReport")
const ConsignmentInvoicesReport = lazyNamed(() => import("@/components/reports/deliveries-reports"), "ConsignmentInvoicesReport")
const TaxCalculationReport = lazyNamed(() => import("@/components/reports/tax-reports"), "TaxCalculationReport")
const TaxSalesStatementReport = lazyNamed(() => import("@/components/reports/tax-reports"), "TaxSalesStatementReport")
const TaxPurchasesStatementReport = lazyNamed(() => import("@/components/reports/tax-reports"), "TaxPurchasesStatementReport")
const TaxSalesPurchasesReport = lazyNamed(() => import("@/components/reports/tax-reports"), "TaxSalesPurchasesReport")
const TaxMaqasaSalesReport = lazyNamed(() => import("@/components/reports/tax-reports"), "TaxMaqasaSalesReport")
const TaxMaqasaPurchasesReport = lazyNamed(() => import("@/components/reports/tax-reports"), "TaxMaqasaPurchasesReport")
const CostCenterStatementWithReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterStatementWithReport")
const CostCenterStatementByReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterStatementByReport")
const CostCenterAccountsMovementReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterAccountsMovementReport")
const CostCenterTransactionsReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterTransactionsReport")
const CostCenterTrialBalanceReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterTrialBalanceReport")
const CostCenterTrialBalanceAccountsReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterTrialBalanceAccountsReport")
const CostCenterIncomeStatementReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterIncomeStatementReport")
const CostCenterBalanceSheetReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterBalanceSheetReport")
const CostCenterIncomeStatementByReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterIncomeStatementByReport")
const CostCenterBalanceSheetByReport = lazyNamed(() => import("@/components/reports/cost-center-reports"), "CostCenterBalanceSheetByReport")
const ChequesPage = lazyNamed(() => import("@/components/accounting/cheques-management"), "ChequesPage")
const ChequeOperationsPage = lazyNamed(() => import("@/components/accounting/cheques-management"), "ChequeOperationsPage")
const ChequeDepositBulkPage = lazyNamed(() => import("@/components/accounting/bulk-cheque-operations"), "ChequeDepositBulkPage")
const VisaCommissionJournalsPage = lazyNamed(() => import("@/components/accounting/auto-journals"), "VisaCommissionJournalsPage")
const CurrencyTransferJournalPage = lazyNamed(() => import("@/components/accounting/auto-journals"), "CurrencyTransferJournalPage")
const AccountCurrencyTransferJournalsPage = lazyNamed(() => import("@/components/accounting/auto-journals"), "AccountCurrencyTransferJournalsPage")
const CurrencyDifferenceJournalsPage = lazyNamed(() => import("@/components/accounting/auto-journals"), "CurrencyDifferenceJournalsPage")
const ChequeEndorseBulkPage = lazyNamed(() => import("@/components/accounting/bulk-cheque-operations"), "ChequeEndorseBulkPage")
const OutgoingChequeClearBulkPage = lazyNamed(() => import("@/components/accounting/bulk-cheque-operations"), "OutgoingChequeClearBulkPage")
const ChequePaymentVouchers = lazyDefault(() => import("@/components/accounting/unified-cheque-payment-voucher"))
const InventoryAnalytics = lazyNamed(() => import("@/components/inventory/inventory-analytics"), "InventoryAnalytics")
const AutomatedReorderSystem = lazyNamed(() => import("@/components/inventory/automated-reorder-system"), "AutomatedReorderSystem")
const PurchasePlanning = lazyNamed(() => import("@/components/inventory/purchase-planning"), "PurchasePlanning")
const BarcodeManagement = lazyNamed(() => import("@/components/barcode/barcode-management"), "BarcodeManagement")
const OrderTrackingDashboard = lazyNamed(() => import("@/components/workflow/order-tracking-dashboard"), "OrderTrackingDashboard")
const LotOpener = lazyNamed(() => import("@/components/inventory/lot-opener"), "LotOpener")
const LotStatusManager = lazyNamed(() => import("@/components/inventory/lot-status-manager"), "LotStatusManager")
const CustomerPortalAdmin = lazyNamed(() => import("@/components/customer-portal/customer-portal-admin"), "CustomerPortalAdmin")
const WhatsAppNotificationSettings = lazyNamed(() => import("@/components/inventory/whatsapp-notification-settings"), "WhatsAppNotificationSettings")
const Accounts = lazyDefault(() => import("@/components/accounts"))
const UnifiedAccounts = lazyDefault(() => import("@/components/customer/unified-accounts-refactored"))
const Banks = lazyDefault(() => import("@/components/admin/banks"))
const Branches = lazyDefault(() => import("@/components/admin/branches"))
const BankAccounts = lazyDefault(() => import("@/components/admin/bank-accounts"))
const Receipts = lazyDefault(() => import("@/components/accounting/receipts"))
const Journal = lazyDefault(() => import("@/components/accounting/journal"))
const CreditNote = lazyDefault(() => import("@/components/accounting/credit-note"))
const CreditCards = lazyDefault(() => import("@/components/admin/credit-cards"))
const ChequesBooks = lazyDefault(() => import("@/components/admin/cheques-books"))
const VoucherBookPermissions = lazyDefault(() => import("@/components/settings/voucher-book-permissions"))
const Warehouses = lazyDefault(() => import("@/components/admin/warehouses"))
const StockVouchers = dynamic(() => import("@/components/inventory/stock-vouchers"), { ssr: false })
const SalesDelivery = dynamic(() => import("@/components/sales/sales-delivery"), { ssr: false })
const PosCashier = dynamic(() => import("@/components/pos/pos-cashier"), { ssr: false })
const PosPointsSettings = dynamic(() => import("@/components/pos/pos-points-settings"), { ssr: false })
const Campaigns = dynamic(() => import("@/components/pos/campaigns"), { ssr: false })
const DiscountCards = dynamic(() => import("@/components/pos/discount-cards"), { ssr: false })
const RestaurantLocations = dynamic(() => import("@/components/restaurant/restaurant-locations"), { ssr: false })
const RestaurantTables = dynamic(() => import("@/components/restaurant/restaurant-tables"), { ssr: false })
const RestaurantPos = dynamic(() => import("@/components/restaurant/restaurant-pos"), { ssr: false })
const MorningBriefing = dynamic(() => import("@/components/briefing/morning-briefing"), { ssr: false })
const UnifiedCampaigns = dynamic(() => import("@/components/pos/unified-campaigns"), { ssr: false })

const AIChat = lazyNamed(() => import("@/components/ai-assistant/ai-chat"), "AIChat")
const SmartAnalyticsDashboard = lazyNamed(() => import("@/components/ai-analytics/smart-analytics-dashboard"), "SmartAnalyticsDashboard")
const SmartInventoryRecommendations = lazyNamed(() => import("@/components/ai-recommendations/smart-inventory-recommendations"), "SmartInventoryRecommendations")
const PrintSettings = lazyDefault(() => import("@/components/settings/print-settings"))
const VoucherSettings = lazyDefault(() => import("@/components/settings/voucher-settings"))
const DocumentSettings = lazyDefault(() => import("@/components/settings/document-settings"))
const Permissions = lazyDefault(() => import("@/components/settings/permissions"))
const JobRoles = lazyDefault(() => import("@/components/settings/job-roles"))
const RolePermissions = lazyDefault(() => import("@/components/settings/role-permissions"))
const UserBranchAccessMatrix = lazyDefault(() => import("@/components/settings/user-branch-access-matrix"))
const GeneralSettings = lazyDefault(() => import("@/components/settings/general-settings"))
const APISettings = lazyDefault(() => import("@/components/settings/api-settings"))
const SystemSettings = lazyNamed(() => import("@/components/settings/system-settings"), "SystemSettings")
const UserSettings = lazyNamed(() => import("@/components/settings/user-settings"), "UserSettings")
const ThemeCustomization = lazyNamed(() => import("@/components/settings/theme-customization"), "ThemeCustomization")
const Definitions = lazyNamed(() => import("@/components/settings/definitions"), "Definitions")
const FontSettings = lazyDefault(() => import("@/components/settings/font-settings"))
const PageShortcutsSettings = lazyDefault(() => import("@/components/settings/page-shortcuts"))
const VirtualAccounts = lazyDefault(() => import("@/components/settings/virtual-accounts"))
const QADashboard = lazyDefault(() => import("@/components/qa-dashboard"))
const WelcomeDashboard = lazyDefault(() => import("@/components/dashboard/welcome-dashboard"))
const PersonalAssistantWizard = lazyDefault(() => import("@/components/onboarding/personal-assistant-wizard"))
const PervasiveSettings = lazyDefault(() => import("@/app/settings/pervasive/page"))
const OrderMigrate = lazyNamed(() => import("@/components/Migration/orders-migration"), "OrderMigrate")
const OrderManagement = lazyNamed(() => import("@/components/orders/order-management"), "OrderManagement")
const TaskOrdersAdminPage = lazyDefault(() => import("@/components/task-orders/task-orders-admin-page"))
const TaskOrdersBoardPage = lazyDefault(() => import("@/components/task-orders/task-orders-board-page"))
const OrderTrackerPage = lazyNamed(() => import("@/components/task-orders/order-tracker"), "OrderTracker")
const OrderPipelinePage = lazyNamed(() => import("@/components/task-orders/order-pipeline"), "OrderPipeline")
const TaskAnalyticsPage = lazyNamed(() => import("@/components/task-orders/task-analytics"), "TaskAnalytics")
const TaskOrdersReportPage = lazyDefault(() => import("@/components/task-orders/task-orders-report-page"))
const TaskOrdersApprovalPage = lazyDefault(() => import("@/components/task-orders/order-approval-page"))
const DraftOrdersPage = lazyNamed(() => import("@/components/order-drafts/draft-orders-page"), "DraftOrdersPage")
const OrderConfirmationBoard = lazyNamed(() => import("@/components/order-drafts/order-confirmation-board"), "OrderConfirmationBoard")
const ChecklistDesigner = lazyNamed(() => import("@/components/order-drafts/checklist-designer"), "ChecklistDesigner")
const CustomerProductTemplates = lazyDefault(() => import("@/components/products/customer-product-templates"))
const BankTransfers = lazyDefault(() => import("@/components/bank-transfers/bank-transfers"))
const BankTransferBeneficiaries = lazyDefault(() => import("@/components/bank-transfers/beneficiaries"))
const BankTransferSettings = lazyDefault(() => import("@/components/bank-transfers/settings"))
const BankReconciliation = lazyDefault(() => import("@/components/accounting/bank-reconciliation"))
const Promotions = lazyDefault(() => import("@/components/sales/promotions"))
const AidProgram = lazyDefault(() => import("@/components/aid/aid-program"))
const LoyaltyProgram = lazyDefault(() => import("@/components/loyalty/loyalty-program"))
const GuestProfilesScreen = lazyDefault(() => import("@/components/guest-profiles/guest-profiles-screen"))
const PeriodLocks = lazyDefault(() => import("@/components/accounting/period-locks"))
const LandedCosts = lazyDefault(() => import("@/components/accounting/landed-costs"))
const YearEndClosing = lazyDefault(() => import("@/components/accounting/year-end-closing"))
const VoucherPostingTools = lazyDefault(() => import("@/components/accounting/voucher-posting-tools"))
const SmsSettings = lazyDefault(() => import("@/components/settings/sms-settings"))
const VoucherWhatsAppHost = dynamic(() => import("@/components/common/voucher-whatsapp-host"), { ssr: false })
const PageShortcutsListener = dynamic(() => import("@/components/page-shortcuts-listener").then((mod) => mod.PageShortcutsListener), { ssr: false })
const InternalManufacturingDashboardPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingDashboardPage")
const InternalManufacturingSettingsPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingSettingsPage")
const InternalManufacturingRequestPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingRequestPage")
const InternalManufacturingRequestAuditPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingRequestAuditPage")
const InternalManufacturingReceiveRequestPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingReceiveRequestPage")
const InternalManufacturingAuditPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingAuditPage")
const InternalManufacturingSendPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingSendPage")
const InternalManufacturingReceivePage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingReceivePage")
const InternalManufacturingPreparationPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingPreparationPage")
const InternalManufacturingReadyAuditPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingReadyAuditPage")
const InternalManufacturingReceivedAuditPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingReceivedAuditPage")
const InternalManufacturingDraftPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingDraftPage")
const InternalManufacturingConfirmationPage = lazyNamed(() => import("@/components/manufacturing/internal-manufacturing-pages"), "InternalManufacturingConfirmationPage")
const InternalRequestsArchiveReport = lazyDefault(() => import("@/components/manufacturing/internal-requests-archive-report"))
const SalesDraftsArchiveReport = lazyDefault(() => import("@/components/order-drafts/sales-drafts-archive-report"))
const VoucherAuditReport = lazyDefault(() => import("@/components/reports/voucher-audit-report"))
const FileAuditReport = lazyDefault(() => import("@/components/reports/file-audit-report"))
const ReportAuditReport = lazyDefault(() => import("@/components/reports/report-audit-report"))
const EmployeeJobsPage = lazyNamed(() => import("@/components/hr/employee-jobs-page"), "EmployeeJobsPage")
const DepartmentsPage = lazyNamed(() => import("@/components/hr/departments-page"), "DepartmentsPage")
const SalaryItemsPage = lazyNamed(() => import("@/components/hr/salary-items-page"), "SalaryItemsPage")
const TaxRulesPage = lazyNamed(() => import("@/components/hr/tax-rules-page"), "TaxRulesPage")
const TaxExemptionsPage = lazyNamed(() => import("@/components/hr/tax-exemptions-page"), "TaxExemptionsPage")
const EmployeesPage = lazyNamed(() => import("@/components/hr/employees-page"), "EmployeesPage")
const EmployeeSalaryItemsPage = lazyNamed(() => import("@/components/hr/employee-salary-items-page"), "EmployeeSalaryItemsPage")
const SalaryPeriodsPage = lazyNamed(() => import("@/components/hr/salary-periods-page"), "SalaryPeriodsPage")
const SalaryJournalPage = lazyNamed(() => import("@/components/hr/salary-journal-page"), "SalaryJournalPage")
const PayrollPage = lazyNamed(() => import("@/components/hr/payroll-page"), "PayrollPage")
const AttendanceDevicesPage = lazyNamed(() => import("@/components/hr/attendance-pages"), "AttendanceDevicesPage")
const AttendanceRecordsPage = lazyNamed(() => import("@/components/hr/attendance-pages"), "AttendanceRecordsPage")
const AttendanceDetailedReportPage = lazyNamed(() => import("@/components/hr/attendance-reports"), "AttendanceDetailedReportPage")
const AttendanceSummaryReportPage = lazyNamed(() => import("@/components/hr/attendance-reports"), "AttendanceSummaryReportPage")
const ShiftRosterPage = lazyNamed(() => import("@/components/hr/shift-roster-page"), "ShiftRosterPage")
const AttendanceProcessingPage = lazyNamed(() => import("@/components/hr/attendance-workbench"), "AttendanceProcessingPage")
const AttendanceTransactionsPage = lazyNamed(() => import("@/components/hr/attendance-workbench"), "AttendanceTransactionsPage")
const SalaryAdvancesPage = lazyNamed(() => import("@/components/hr/salary-deductions-page"), "SalaryAdvancesPage")
const SalaryLoansPage = lazyNamed(() => import("@/components/hr/salary-deductions-page"), "SalaryLoansPage")
const CashDeductionsPage = lazyNamed(() => import("@/components/hr/salary-deductions-page"), "CashDeductionsPage")
const EmployeeLeavesPage = lazyNamed(() => import("@/components/hr/employee-leaves-page"), "EmployeeLeavesPage")
const EmployeeRequestsPage = lazyNamed(() => import("@/components/hr/employee-requests-page"), "EmployeeRequestsPage")
const SalarySlipsReport = lazyNamed(() => import("@/components/hr/salary-slips-report"), "SalarySlipsReport")
const EmployeeLeaveBalancesReport = lazyNamed(() => import("@/components/hr/employee-leave-balances-report"), "EmployeeLeaveBalancesReport")
const AttendanceEditorPage = lazyNamed(() => import("@/components/hr/attendance-workbench"), "AttendanceEditorPage")
const OfficialHolidaysPage = lazyNamed(() => import("@/components/hr/official-holidays-page"), "OfficialHolidaysPage")
const componentMap: Record<string, React.ComponentType<any>> = {
  dashboard: Dashboard,
  "inventory-analytics": InventoryAnalytics,
  "automated-reorder": AutomatedReorderSystem,
  "purchase-planning": PurchasePlanning,
  "whatsapp-notifications": WhatsAppNotificationSettings,
  "barcode-management": BarcodeManagement,
  "order-tracking": OrderTrackingDashboard,
  "lot-opener": LotOpener,
  "lot-status-manager": LotStatusManager,
  "theme-customization": ThemeCustomization,
  "order-reports": OrderReports,
  "orders-detailed-report": lazyNamed(() => import("@/components/reports/orders-report"), "OrdersDetailedReport"),
  "orders-total-report": lazyNamed(() => import("@/components/reports/orders-report"), "OrdersTotalReport"),
  "orders-by-item-report": lazyNamed(() => import("@/components/reports/orders-report"), "OrdersByItemReport"),
  "orders-by-party-report": lazyNamed(() => import("@/components/reports/orders-report"), "OrdersByPartyReport"),
  "orders-backlog-report": lazyNamed(() => import("@/components/reports/orders-report"), "OrdersBacklogReport"),
  "cheques-total-report": lazyNamed(() => import("@/components/reports/cheques-report"), "ChequesTotalReport"),
  "cheques-detailed-report": lazyNamed(() => import("@/components/reports/cheques-report"), "ChequesDetailedReport"),
  "orders-by-salesman-report": lazyNamed(() => import("@/components/reports/orders-report"), "OrdersBySalesmanReport"),
  "restaurant-kitchen": lazyNamed(() => import("@/components/restaurant/kitchen-display"), "default"),
  "alu-quotes": lazyNamed(() => import("@/components/aluminium/alu-quotes"), "default"),
  "alu-cutting": lazyNamed(() => import("@/components/aluminium/alu-cutting"), "default"),
  "alu-production": lazyNamed(() => import("@/components/aluminium/alu-production"), "default"),
  "alu-contracts": lazyNamed(() => import("@/components/aluminium/alu-contracts"), "default"),
  "alu-installations": lazyNamed(() => import("@/components/aluminium/alu-installations"), "default"),
  "alu-service": lazyNamed(() => import("@/components/aluminium/alu-service"), "default"),
  "alu-dashboard": lazyNamed(() => import("@/components/aluminium/alu-dashboard"), "default"),
  "alu-reports": lazyNamed(() => import("@/components/aluminium/alu-reports"), "default"),
  "purchase-requests": lazyNamed(() => import("@/components/purchasing/purchase-requests"), "default"),
  "import-files": lazyNamed(() => import("@/components/purchasing/import-files"), "default"),
  "supplier-evaluation": lazyNamed(() => import("@/components/purchasing/supplier-evaluation"), "default"),
  "alu-projects": lazyNamed(() => import("@/components/aluminium/alu-projects"), "default"),
  "alu-systems": lazyNamed(() => import("@/components/aluminium/alu-systems"), "default"),
  // نظام ادارة محطات الوقود (components/fuel)
  "fuel-stations": lazyNamed(() => import("@/components/fuel/fuel-definitions"), "FuelStations"),
  "fuel-items": lazyNamed(() => import("@/components/fuel/fuel-definitions"), "FuelItems"),
  "fuel-counters": lazyNamed(() => import("@/components/fuel/fuel-definitions"), "FuelCounters"),
  "fuel-customer-cars": lazyNamed(() => import("@/components/fuel/fuel-definitions"), "FuelCustomerCars"),
  "fuel-shifts": lazyNamed(() => import("@/components/fuel/fuel-shifts"), "default"),
  "fuel-readings": lazyNamed(() => import("@/components/fuel/fuel-readings"), "default"),
  "fuel-sales": lazyNamed(() => import("@/components/fuel/fuel-sales"), "default"),
  "fuel-posting": lazyNamed(() => import("@/components/fuel/fuel-posting"), "default"),
  "fuel-counters-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelCountersReport"),
  "fuel-custody-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelCustodyReport"),
  "fuel-stock-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelStockReport"),
  "fuel-customers-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelCustomersReport"),
  "fuel-items-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelItemsReport"),
  "fuel-salesmen-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelSalesmenReport"),
  "fuel-outside-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelOutsideReport"),
  "fuel-cars-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelCarsReport"),
  "fuel-discount-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelDiscountReport"),
  "fuel-period-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelPeriodReport"),
  "fuel-detailed-report": lazyNamed(() => import("@/components/reports/fuel-report"), "FuelDetailedReport"),
  "restaurant-monitor-report": lazyNamed(() => import("@/components/reports/restaurant-monitor-report"), "default"),
  "restaurant-custody-report": lazyNamed(() => import("@/components/reports/restaurant-custody-report"), "default"),
  "restaurant-tables-report": lazyNamed(() => import("@/components/reports/restaurant-report"), "RestaurantTablesReport"),
  "restaurant-orders-report": lazyNamed(() => import("@/components/reports/restaurant-report"), "RestaurantOrdersReport"),
  "restaurant-items-report": lazyNamed(() => import("@/components/reports/restaurant-report"), "RestaurantItemsReport"),
  "restaurant-waiters-report": lazyNamed(() => import("@/components/reports/restaurant-report"), "RestaurantWaitersReport"),
  "restaurant-locations-report": lazyNamed(() => import("@/components/reports/restaurant-report"), "RestaurantLocationsReport"),
  "restaurant-hours-report": lazyNamed(() => import("@/components/reports/restaurant-report"), "RestaurantHoursReport"),
  "product-reports": ProductReports,
  "item-balances-report": ItemBalancesReport,
  "best-selling-items-report": lazyNamed(() => import("@/components/reports/best-selling-items-report"), "BestSellingItemsReport"),
  "discount-detailed-report": lazyNamed(() => import("@/components/reports/discount-bonus-report"), "DiscountDetailedReport"),
  "discount-total-report": lazyNamed(() => import("@/components/reports/discount-bonus-report"), "DiscountTotalReport"),
  "bonus-detailed-report": lazyNamed(() => import("@/components/reports/discount-bonus-report"), "BonusDetailedReport"),
  "bonus-total-report": lazyNamed(() => import("@/components/reports/discount-bonus-report"), "BonusTotalReport"),
  "items-inquiry-report": lazyNamed(() => import("@/components/reports/items-inquiry-report"), "ItemsInquiryReport"),
  "customers-inquiry-report": lazyNamed(() => import("@/components/reports/parties-inquiry-report"), "CustomersInquiryReport"),
  "suppliers-inquiry-report": lazyNamed(() => import("@/components/reports/parties-inquiry-report"), "SuppliersInquiryReport"),
  "stagnant-items-report": lazyNamed(() => import("@/components/reports/stagnant-items-report"), "StagnantItemsReport"),
  "expiry-balances-report": ExpiryBalancesReport,
  "item-valuation-report": ItemValuationReport,
  "items-profit-report": ItemsProfitReport,
  "period-profit-report": PeriodProfitReport,
  "invoice-profit-report": InvoiceProfitReport,
  "item-sales-cost-report": ItemSalesCostReport,
  "pricing-inventory": PricingInventoryPage,
  "item-card-report": ItemCardReport,
  "batch-log-report": BatchLogReport,
  "serial-movements-report": SerialMovementsReport,
  "cashier-log-report": lazyNamed(() => import("@/components/reports/cashier-followup-report"), "default"),
  "pos-custody-report": lazyNamed(() => import("@/components/reports/pos-custody-report"), "default"),
  "cashier-log-total-report": lazyNamed(() => import("@/components/reports/cashier-total-report"), "default"),
  "cashier-log-detailed-report": lazyNamed(() => import("@/components/reports/cashier-detailed-report"), "default"),
  "receivables-statement-report": ReceivablesStatementReport,
  "accounting-statement-report": AccountingStatementReport,
  "receivables-balances-report": ReceivablesBalancesReport,
  "accounting-balances-report": AccountingBalancesReport,
  "receivables-aging-report": ReceivablesAgingReport,
  "receipts-report": ReceiptsReport,
  "cash-flow-dashboard": CashFlowDashboard,
  "sales-dashboard": SalesDashboard,
  "receivables-dashboard": ReceivablesDashboard,
  "expenses-report": ExpensesReport,
  "vouchers-report": VouchersReport,
  "transactions-report": TransactionsReport,
  "trial-balance-report": TrialBalanceReport,
  "balance-sheet-report": BalanceSheetReport,
  "income-statement-report": IncomeStatementReport,
  "deliveries-report": DeliveriesListReport,
  "internal-deliveries-report": InternalDeliveriesReport,
  "consignment-invoices-report": ConsignmentInvoicesReport,
  "tax-analysis-report": lazyNamed(() => import("@/components/reports/tax-analysis-report"), "TaxAnalysisReport"),
  "tax-calculation-report": TaxCalculationReport,
  "tax-sales-statement-report": TaxSalesStatementReport,
  "tax-purchases-statement-report": TaxPurchasesStatementReport,
  "tax-sales-purchases-report": TaxSalesPurchasesReport,
  "tax-maqasa-sales-report": TaxMaqasaSalesReport,
  "tax-maqasa-purchases-report": TaxMaqasaPurchasesReport,
  "cc-statement-with-report": CostCenterStatementWithReport,
  "cc-statement-by-report": CostCenterStatementByReport,
  "cc-accounts-movement-report": CostCenterAccountsMovementReport,
  "cc-transactions-report": CostCenterTransactionsReport,
  "cc-trial-balance-report": CostCenterTrialBalanceReport,
  "cc-trial-balance-accounts-report": CostCenterTrialBalanceAccountsReport,
  "cc-income-statement-report": CostCenterIncomeStatementReport,
  "cc-balance-sheet-report": CostCenterBalanceSheetReport,
  "cc-income-statement-by-report": CostCenterIncomeStatementByReport,
  "cc-balance-sheet-by-report": CostCenterBalanceSheetByReport,
  "batch-reports": BatchReports,
  "sales-orders": SalesOrders,
  "sale-invoices": SaleInvoices,
  "purchase-orders": (props: any) => <SalesOrders {...props} isPurchase={true} />,
  "batch-movements": BatchMovements,
  products: Products,
  services: Services,
  customers: Customers,
  suppliers: (props: any) => <Customers {...props} isSupplier={true} />,
  subscribers: (props: any) => <Customers {...props} isSubscriber={true} />,
  salesmen: SalesmenPage,
  "salesman-commissions": lazyDefault(() => import("@/components/salesmen/commissions/commission-dashboard")),
  "commission-rules": lazyDefault(() => import("@/components/salesmen/commissions/commission-rules")),
  "salesman-targets": lazyDefault(() => import("@/components/salesmen/commissions/salesman-targets")),
  "commission-collections": lazyDefault(() => import("@/components/salesmen/commissions/commission-collections")),
  "commission-approval": lazyDefault(() => import("@/components/salesmen/commissions/commission-approval")),
  "commission-payouts": lazyDefault(() => import("@/components/salesmen/commissions/commission-payouts")),
  cars: Cars,
  "cash-van": CashVan,
  "bill-notes-in": lazyNamed(() => import("@/components/bill-notes/bill-notes-issue"), "BillNotesInIssue"),
  "bill-notes-out": lazyNamed(() => import("@/components/bill-notes/bill-notes-issue"), "BillNotesOutIssue"),
  "bill-notes-in-payment": lazyNamed(() => import("@/components/bill-notes/bill-notes-payment"), "BillNotesInPayment"),
  "bill-notes-out-payment": lazyNamed(() => import("@/components/bill-notes/bill-notes-payment"), "BillNotesOutPayment"),
  "bill-notes-settings": lazyNamed(() => import("@/components/bill-notes/bill-notes-settings"), "default"),
  "mun-citizens": lazyNamed(() => import("@/components/municipalities/mun-citizens"), "default"),
  "mun-meters": lazyNamed(() => import("@/components/municipalities/mun-meters"), "default"),
  "crm-dashboard": lazyNamed(() => import("@/components/crm/crm-dashboard"), "default"),
  "crm-leads": lazyNamed(() => import("@/components/crm/crm-leads"), "default"),
  "crm-pipeline": lazyNamed(() => import("@/components/crm/crm-pipeline"), "default"),
  "crm-activities": lazyNamed(() => import("@/components/crm/crm-activities"), "default"),
  "crm-settings": lazyNamed(() => import("@/components/crm/crm-settings"), "default"),
  "mun-readings": lazyNamed(() => import("@/components/municipalities/mun-readings"), "default"),
  "mun-mobile-reading": lazyNamed(() => import("@/components/municipalities/mun-mobile-reading"), "default"),
  "mun-collection": lazyNamed(() => import("@/components/municipalities/mun-collection"), "default"),
  "mun-water-loss": lazyNamed(() => import("@/components/municipalities/mun-water-loss"), "default"),
  "mun-prepaid": lazyNamed(() => import("@/components/municipalities/mun-prepaid"), "default"),
  "mun-reports": lazyNamed(() => import("@/components/municipalities/mun-reports"), "default"),
  "mun-dashboard": lazyNamed(() => import("@/components/municipalities/mun-dashboard"), "default"),
  "mun-billing": lazyNamed(() => import("@/components/municipalities/mun-billing"), "default"),
  "mun-tariffs": lazyNamed(() => import("@/components/municipalities/mun-tariffs"), "default"),
  "mun-import": lazyNamed(() => import("@/components/municipalities/mun-import"), "default"),
  "mun-settings": lazyNamed(() => import("@/components/municipalities/mun-settings"), "default"),
  "hos-settings": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.general), { ssr: false }),
  "hos-def-doctor": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.doctor), { ssr: false }),
  "hos-def-nurse": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.nurse), { ssr: false }),
  "hos-def-department": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.department), { ssr: false }),
  "hos-def-specialty": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.specialty), { ssr: false }),
  "hos-def-service-category": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.service_category), { ssr: false }),
  "hos-def-service": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.service), { ssr: false }),
  "hos-def-lab-test": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.lab_test), { ssr: false }),
  "hos-def-radiology-exam": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.radiology_exam), { ssr: false }),
  "hos-def-insurer": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.insurer), { ssr: false }),
  "hos-def-diagnosis": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.diagnosis), { ssr: false }),
  "hos-def-ward": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.ward), { ssr: false }),
  "hos-def-bed": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.bed), { ssr: false }),
  "hos-def-room-class": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.room_class), { ssr: false }),
  "hos-def-admission-category": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.admission_category), { ssr: false }),
  "hos-def-or-room": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.or_room), { ssr: false }),
  "hos-def-blood-component": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.blood_component), { ssr: false }),
  "hos-def-dialysis-station": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.dialysis_station), { ssr: false }),
  "hos-def-cssd-set": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.cssd_set), { ssr: false }),
  "hos-def-mortuary-drawer": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.mortuary_drawer), { ssr: false }),
  "hos-def-survey-question": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.survey_question), { ssr: false }),
  "hos-def-consent-template": dynamic(() => import("@/components/hospitals/hos-settings").then((m) => m.HOS_DEFINITION_PAGES.consent_template), { ssr: false }),
  "hos-patients": lazyNamed(() => import("@/components/hospitals/hos-patients"), "default"),
  "hos-registration": lazyNamed(() => import("@/components/hospitals/hos-registration"), "default"),
  "hos-doctor": lazyNamed(() => import("@/components/hospitals/hos-doctor"), "default"),
  "hos-nurse": lazyNamed(() => import("@/components/hospitals/hos-nurse"), "default"),
  "hos-lab": lazyNamed(() => import("@/components/hospitals/hos-lab"), "HosLab"),
  "hos-radiology": lazyNamed(() => import("@/components/hospitals/hos-lab"), "HosRadiology"),
  "hos-inpatient": lazyNamed(() => import("@/components/hospitals/hos-inpatient"), "HosInpatient"),
  "hos-pharmacy": lazyNamed(() => import("@/components/hospitals/hos-pharmacy"), "HosPharmacy"),
  "hos-appointments": lazyNamed(() => import("@/components/hospitals/hos-appointments"), "HosAppointments"),
  "hos-emergency": lazyNamed(() => import("@/components/hospitals/hos-emergency"), "HosEmergency"),
  "hos-surgery": lazyNamed(() => import("@/components/hospitals/hos-surgery"), "HosSurgery"),
  "hos-blood-bank": lazyNamed(() => import("@/components/hospitals/hos-blood-bank"), "HosBloodBank"),
  "hos-maternity": lazyNamed(() => import("@/components/hospitals/hos-maternity"), "HosMaternity"),
  "hos-dialysis": lazyNamed(() => import("@/components/hospitals/hos-dialysis"), "HosDialysis"),
  "hos-rehab": lazyNamed(() => import("@/components/hospitals/hos-rehab"), "HosRehab"),
  "hos-waiting-list": lazyNamed(() => import("@/components/hospitals/hos-waiting-list"), "HosWaitingList"),
  "hos-cssd": lazyNamed(() => import("@/components/hospitals/hos-cssd"), "HosCssd"),
  "hos-deaths": lazyNamed(() => import("@/components/hospitals/hos-deaths"), "HosDeaths"),
  "hos-surveys": lazyNamed(() => import("@/components/hospitals/hos-surveys"), "HosSurveys"),
  "hos-dashboard": lazyNamed(() => import("@/components/hospitals/hos-dashboard"), "HosDashboard"),
  "hos-reports": lazyNamed(() => import("@/components/hospitals/hos-reports"), "HosReports"),
  "hos-quality": lazyNamed(() => import("@/components/hospitals/hos-quality"), "HosQuality"),
  "hos-incidents": lazyNamed(() => import("@/components/hospitals/hos-incidents"), "HosIncidents"),
  "hos-consents": lazyNamed(() => import("@/components/hospitals/hos-consents"), "HosConsents"),
  "hos-ward-stock": lazyNamed(() => import("@/components/hospitals/hos-ward-stock"), "HosWardStock"),
  "hos-prices": lazyNamed(() => import("@/components/hospitals/hos-prices"), "HosPrices"),
  "hos-doctor-fees": lazyNamed(() => import("@/components/hospitals/hos-doctor-fees"), "HosDoctorFees"),
  "hos-doctor-fees-report": lazyNamed(() => import("@/components/hospitals/hos-doctor-fees-report"), "HosDoctorFeesReport"),
  "hos-devices": lazyNamed(() => import("@/components/hospitals/hos-devices"), "HosDevices"),
  "hos-drug-safety": lazyNamed(() => import("@/components/hospitals/hos-safety"), "HosDrugSafety"),
  "hos-admissions-office": lazyNamed(() => import("@/components/hospitals/hos-admissions"), "HosAdmissionsOffice"),
  "hos-ews": lazyNamed(() => import("@/components/hospitals/hos-safety"), "HosEarlyWarning"),
  "hos-billing": lazyNamed(() => import("@/components/hospitals/hos-billing"), "default"),
  "bill-notes-in-report": lazyNamed(() => import("@/components/reports/bill-notes-report"), "BillNotesInReport"),
  "bill-notes-in-periods-report": lazyNamed(() => import("@/components/reports/bill-notes-report"), "BillNotesInPeriodsReport"),
  "bill-notes-in-payments-report": lazyNamed(() => import("@/components/reports/bill-notes-report"), "BillNotesInPaymentsReport"),
  "bill-notes-in-total-report": lazyNamed(() => import("@/components/reports/bill-notes-report"), "BillNotesInTotalReport"),
  "bill-notes-out-report": lazyNamed(() => import("@/components/reports/bill-notes-report"), "BillNotesOutReport"),
  "bill-notes-out-periods-report": lazyNamed(() => import("@/components/reports/bill-notes-report"), "BillNotesOutPeriodsReport"),
  "bill-notes-out-payments-report": lazyNamed(() => import("@/components/reports/bill-notes-report"), "BillNotesOutPaymentsReport"),
  "bill-notes-out-total-report": lazyNamed(() => import("@/components/reports/bill-notes-report"), "BillNotesOutTotalReport"),
  "quick-sales-order": QuickSalesOrderPage,
  drivers: Drivers,
  banks: Banks,
  branches: Branches,
  "bank-accounts": BankAccounts,
  "fixed-assets": () => <FixedAssetsPage view="dashboard" />,
  "fixed-assets-register": () => <FixedAssetsPage view="assets" />,
  "fixed-assets-transactions": () => <FixedAssetsPage view="transactions" />,
  "fixed-assets-depreciation": () => <FixedAssetsPage view="depreciation" />,
  "fixed-assets-counts": () => <FixedAssetsPage view="counts" />,
  "fixed-assets-maintenance": () => <FixedAssetsPage view="maintenance" />,
  "fixed-assets-reports": () => <FixedAssetsPage view="reports" />,
  "fixed-assets-categories": () => <FixedAssetsPage view="categories" />,
  "fixed-assets-locations": () => <FixedAssetsPage view="locations" />,
  // أرقام أنواع السندات هنا مطابقة لـvoucher_types_tbl بعد إعادة ترقيمها (حذف المكرَّرات 3-6 في
  // 2026-07-30) — لا يمكن استيراد الثوابت الفعلية من app/api/**/_lib.ts مباشرة هنا (هذا ملف "use
  // client"، وتلك الملفات تستورد sql من lib/database.ts وهو خادمي فقط)، فتُبقى كأرقام حرفية لكن
  // مطابقة تماماً لما بعد إعادة الترقيم.
  "receipt-vouchers": (props: any) => <Receipts {...props} voucherType={4} />,
  "payment-vouchers": (props: any) => <Receipts {...props} voucherType={5} />,
  "cheque-payment-vouchers": ChequePaymentVouchers,
  "journal-vouchers": Journal,
  "credit-notes": (props: any) => <CreditNote {...props} voucherType={6} />,
  "debit-notes": (props: any) => <CreditNote {...props} voucherType={7} />,
  "credit-cards": CreditCards,
  "cheques-books": ChequesBooks,
  cheques: ChequesPage,
  "cheque-operations": ChequeOperationsPage,
  "cheque-deposit-bulk": ChequeDepositBulkPage,
  "visa-commission-journals": VisaCommissionJournalsPage,
  "currency-transfer-journal": CurrencyTransferJournalPage,
  "account-currency-transfer-journals": AccountCurrencyTransferJournalsPage,
  "currency-difference-journals": CurrencyDifferenceJournalsPage,
  "cheque-endorse-bulk": ChequeEndorseBulkPage,
  "outgoing-cheque-clear-bulk": OutgoingChequeClearBulkPage,
  "voucher-book-permissions": VoucherBookPermissions,
  warehouses: Warehouses,
  "stock-in-vouchers": (props: any) => <StockVouchers {...props} voucherType={8} />,
  "stock-out-vouchers": (props: any) => <StockVouchers {...props} voucherType={9} />,
  "internal-delivery-vouchers": (props: any) => <StockVouchers {...props} voucherType={10} />,
  "use-vouchers": (props: any) => <StockVouchers {...props} voucherType={11} />,
  "stock-counts": StockCounts,
  "stock-count-approval": StockCountApproval,
  "production-vouchers": ProductionVouchers,
  "production-orders": ProductionOrders,
  "account-access": AccountAccess,
  "manager-attachments": ManagerAttachments,
  "manager-inbox": ManagerInbox,
  "bulk-items": BulkItems,
  "data-migration": DataMigration,
  "manufacturing-components-import": ManufacturingComponentsImport,
  "related-items-import": RelatedItemsImport,
  "attributes-import": AttributesImport,
  "production-detailed-report": lazyNamed(() => import("@/components/reports/production-report"), "ProductionDetailedReport"),
  "production-produced-report": lazyNamed(() => import("@/components/reports/production-report"), "ProductionProducedReport"),
  "production-raw-report": lazyNamed(() => import("@/components/reports/production-report"), "ProductionRawReport"),
  "production-vouchers-report": lazyNamed(() => import("@/components/reports/production-report"), "ProductionVouchersReport"),
  "production-variance-report": lazyNamed(() => import("@/components/reports/production-report"), "ProductionVarianceReport"),
  "production-profitability-report": lazyNamed(() => import("@/components/reports/production-report"), "ProductionProfitabilityReport"),
  "production-workers-report": lazyNamed(() => import("@/components/reports/production-report"), "ProductionWorkersReport"),
  "production-centers-report": lazyNamed(() => import("@/components/reports/production-report"), "ProductionCentersReport"),
  "production-dashboard": lazyNamed(() => import("@/components/reports/production-dashboard"), "ProductionDashboard"),
  "sales-invoices": (props: any) => <SalesDelivery {...props} voucherType={12} />,
  "pos-cashier": PosCashier,
  "pos-points-settings": PosPointsSettings,
  campaigns: Campaigns,
  "pos-discount-cards": DiscountCards,
  "restaurant-locations": RestaurantLocations,
  "restaurant-tables": RestaurantTables,
  "restaurant-pos": RestaurantPos,
  "morning-briefing": MorningBriefing,
  "customer-portal": CustomerPortalAdmin,
  "unified-campaigns": UnifiedCampaigns,
  "sales-delivery": (props: any) => <SalesDelivery {...props} voucherType={13} />,
  "delivery-consignment-sale": (props: any) => <SalesDelivery {...props} voucherType={14} />,
  "return-delivery-consignment-sale": (props: any) => <SalesDelivery {...props} voucherType={15} />,
  "return-sell": (props: any) => <SalesDelivery {...props} voucherType={16} />,
  "purchase-invoices": (props: any) => <SalesDelivery {...props} voucherType={17} />,
  "delivery-pay": (props: any) => <SalesDelivery {...props} voucherType={18} />,
  "return-purchase": (props: any) => <SalesDelivery {...props} voucherType={19} />,
  "product-groups": ProductGroups,
  "brand-types": BrandTypes,
  brands: Brands,
  definitions: Definitions,
  accounts: Accounts,
  "unified-accounts": UnifiedAccounts,
  "print-settings": PrintSettings,
  "sms-settings": SmsSettings,
  "voucher-settings": VoucherSettings,
  "document-settings": DocumentSettings,
  permissions: Permissions,
  "job-roles": JobRoles,
  "role-permissions": RolePermissions,
  "user-branch-access-matrix": UserBranchAccessMatrix,
  "general-settings": GeneralSettings,
  // "اعدادات عامة" صارت تبويباً داخل إعدادات النظام — الرابط القديم يفتح الصفحة على هذا التبويب
  "vouchers-general-settings": (props: any) => <SystemSettings {...props} initialSection="general" />,
  "api-settings": APISettings,
  "exchange-rates": ExchangeRates,
  "system-settings": SystemSettings,
  "user-settings": UserSettings,
  "user-default-accounts": VirtualAccounts,
  "font-settings": FontSettings,
  "qa-dashboard": QADashboard,
  "home-dashboard": WelcomeDashboard,
  "personal-assistant": PersonalAssistantWizard,
  "feature-requests": FeatureRequests,
  "page-shortcuts": PageShortcutsSettings,
  "pervasive-settings": PervasiveSettings,
  "customer-portal-admin": CustomerPortalAdmin,
  "ai-assistant": AIChat,
  "smart-analytics": SmartAnalyticsDashboard,
  "smart-inventory": SmartInventoryRecommendations,
  "orders-migration": OrderMigrate,
  "order-management": OrderManagement,
  "task-orders-admin": TaskOrdersAdminPage,
  "task-orders-board": TaskOrdersBoardPage,
  "task-orders-tracker": OrderTrackerPage,
  "task-orders-pipeline": OrderPipelinePage,
  "task-orders-analytics": TaskAnalyticsPage,
  "task-orders-report": TaskOrdersReportPage,
  "task-orders-approval": TaskOrdersApprovalPage,
  "draft-sales-order": DraftOrdersPage,
  "order-confirmation": OrderConfirmationBoard,
  "order-checklists": ChecklistDesigner,
  "customer-product-templates": CustomerProductTemplates,
  "bank-reconciliation": BankReconciliation,
  "bank-transfers": BankTransfers,
  "bank-transfer-beneficiaries": BankTransferBeneficiaries,
  "bank-transfer-settings": BankTransferSettings,
  promotions: Promotions,
  "aid-program": AidProgram,
  "loyalty-program": LoyaltyProgram,
  "guest-profiles": GuestProfilesScreen,
  "period-locks": PeriodLocks,
  "landed-costs": LandedCosts,
  "year-end-closing": YearEndClosing,
  "voucher-posting-tools": VoucherPostingTools,
  "internal-manufacturing-dashboard": InternalManufacturingDashboardPage,
  "internal-manufacturing-settings": InternalManufacturingSettingsPage,
  "internal-manufacturing-request": InternalManufacturingRequestPage,
  "internal-manufacturing-request-audit": InternalManufacturingRequestAuditPage,
  "internal-manufacturing-receive-request": InternalManufacturingReceiveRequestPage,
  "internal-manufacturing-audit": InternalManufacturingAuditPage,
  "internal-manufacturing-send": InternalManufacturingSendPage,
  "internal-manufacturing-receive": InternalManufacturingReceivePage,
  "internal-manufacturing-preparation": InternalManufacturingPreparationPage,
  "internal-manufacturing-ready-audit": InternalManufacturingReadyAuditPage,
  "internal-manufacturing-received-audit": InternalManufacturingReceivedAuditPage,
  "internal-manufacturing-draft": InternalManufacturingDraftPage,
  "internal-manufacturing-confirmation": InternalManufacturingConfirmationPage,
  "internal-manufacturing-archive-report": InternalRequestsArchiveReport,
  "sales-drafts-archive-report": SalesDraftsArchiveReport,
  "voucher-audit-report": VoucherAuditReport,
  "file-audit-report": FileAuditReport,
  "report-audit-report": ReportAuditReport,
  "employee-jobs": EmployeeJobsPage,
  "hr-departments": DepartmentsPage,
  "salary-items": SalaryItemsPage,
  "tax-rules": TaxRulesPage,
  "tax-exemptions": TaxExemptionsPage,
  employees: EmployeesPage,
  "employee-salary-items": EmployeeSalaryItemsPage,
  "salary-periods": SalaryPeriodsPage,
  "salary-journal": SalaryJournalPage,
  payroll: PayrollPage,
  "attendance-devices": AttendanceDevicesPage,
  "attendance-records": AttendanceRecordsPage,
  "attendance-processing": AttendanceProcessingPage,
  "attendance-transactions": AttendanceTransactionsPage,
  "salary-advances": SalaryAdvancesPage,
  "salary-loans": SalaryLoansPage,
  "cash-deductions": CashDeductionsPage,
  "employee-leaves": EmployeeLeavesPage,
  "employee-requests": EmployeeRequestsPage,
  "employee-leave-balances-report": EmployeeLeaveBalancesReport,
  "salary-slips-report": SalarySlipsReport,
  "attendance-editor": AttendanceEditorPage,
  "attendance-detailed-report": AttendanceDetailedReportPage,
  "attendance-summary-report": AttendanceSummaryReportPage,
  shifts: ShiftRosterPage,
  "official-holidays": OfficialHolidaysPage,
  "salary-items-report": (props: any) => <PayrollPage {...props} report="items" />,
  "exchange-rates-report": ExchangeRatesReport,
  "income-tax-report": (props: any) => <PayrollPage {...props} report="tax" />,
}

const titleFor = (section: string) => SECTION_TITLES[section] || section

// مُستخرَج من renderContent السابقة بلا تغيير بالمنطق — الفرق الوحيد أنها تأخذ section كمعامل
// بدل قراءته من حالة activeSection المُغلَقة عليها، لتُستخدم بكل جزء (pane) من مساحة العمل على
// حدة (انظر WorkspacePane)، بما فيها احتمال وجود قسمين مختلفين مفتوحين بآن واحد بالشاشة المقسمة.
function resolveSectionNode(section: string | null, onOpenSection: (section: string) => void): React.ReactNode {
  if (!section || section === "home-dashboard") {
    return <WelcomeDashboard onOpenSection={onOpenSection} />
  }

  const Component = componentMap[section]
  if (Component) {
    if (typeof Component !== "function") {
      console.error("[v0] Invalid component type detected for section", section, Component)
    }
    if (isReportSection(section)) return <ReportAccessGate section={section}><Component /></ReportAccessGate>
    if (fileFamilyForSection(section) && transactionFamilyForSection(section)) {
      return <TransactionAccessGate section={section}><FileAccessGate section={section}><Component /></FileAccessGate></TransactionAccessGate>
    }
    if (fileFamilyForSection(section)) return <FileAccessGate section={section}><Component /></FileAccessGate>
    if (transactionFamilyForSection(section)) return <TransactionAccessGate section={section}><Component /></TransactionAccessGate>
    // إعدادات المستخدمين والصلاحيات: للمسؤول أو لمن يملك صلاحية إدارة المستخدمين والصلاحيات
    if (isUserAdminSection(section)) return <TransactionAccessGate section={section}><Component /></TransactionAccessGate>
    return <Component />
  }

  if (section === "user-profile") {
    return (
      <div className="space-y-6" dir={appDir()}>
        <div>
          <h1 className="text-2xl font-bold mb-2">{tr("الملف الشخصي")}</h1>
          <p className="text-sm text-muted-foreground">{tr("إدارة معلوماتك الشخصية وإعدادات الحساب")}</p>
        </div>
        <UserSettings />
      </div>
    )
  }

  return <WelcomeDashboard onOpenSection={onOpenSection} />
}

const CLASSIC_GREEN_SECTIONS = new Set(["pos-cashier", "restaurant-pos", "restaurant-kitchen"])

export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <HomePageContent />
    </Suspense>
  )
}

function HomePageContent() {
  const searchParams = useSearchParams()
  // القسم من الرابط النظيف /pos-cashier أو القديم /?section=pos-cashier (lib/section-url.ts)
  const pathname = usePathname()
  const urlSection = sectionFromLocation(pathname, searchParams)
  const router = useRouter()
  const { openSection, currentSection, focusedPaneId, tabsEnabled, splitEnabled, panes, isTabsOn } = useWorkspace()
  // التبويبات التي سيُتلفها فتح قسم بالجزء المركّز: بلا تبويبات تُستبدل الشاشة الحالية؛ مع التبويبات
  // يُفتح تبويب جديد (أو يُنشَّط تبويب القسم الموجود) فلا تُفقد أي شاشة.
  const tabsReplacedByOpen = () => {
    if (tabsEnabled || isTabsOn()) return []
    const pane = panes.find((p) => p.id === focusedPaneId)
    return pane?.activeTabId ? [pane.activeTabId] : []
  }
  const branchReloadKey = useBranchReloadKey()
  const activeSection = currentSection(focusedPaneId)
  // وضع التطبيق يُقرأ بعد التركيب فقط (localStorage غير متاح في عرض الخادم)
  const [appSection, setAppSection] = useState<string | null>(null)
  // رابط صريح لقسم آخر (مثل زر «صنف جديد» في الكاشير: ?section=products&new=1) يفتح النظام العادي لا شاشة المشغّل
  useEffect(() => { setAppSection(sectionFromLocation(window.location.pathname, new URLSearchParams(window.location.search)) ? null : appModeSection()) }, [])

  // يُعمِّر تبويب البداية بالجزء "a" حسب رابط العنوان — استبدال لما كان سابقاً initializer لـ
  // useState (نفّذ مرة واحدة عند أول عرض فقط)، الآن عبر workspace بدل حالة activeSection مباشرة.
  useEffect(() => {
    // الكاشير كان مفتوحاً عند إغلاق المتصفح/الجهاز (lib/pos-offline.ts POS_RESUME_KEY) ⇐ يُفتح مباشرة عند البدء بلا قسم في الرابط
    let resumeCashier = false
    try { resumeCashier = !urlSection && shouldResumePos() } catch { /* ignore */ }
    // مشغّل الكاشير/المطعم (lib/app-mode.ts): بلا قسم في الرابط تُفتح شاشته مباشرة
    const fromUrl = resumeCashier ? "pos-cashier" : urlSection || appModeSection()
    const resolved =
      !fromUrl || fromUrl === "home-dashboard" || fromUrl === "dashboard"
        ? "home-dashboard"
        : componentMap[fromUrl]
          ? fromUrl
          : "home-dashboard"
    openSection(resolved, titleFor(resolved), "a")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // مزامنة القسم المعروض مع رابط العنوان عند تنقّل "رجوع"/"تقدّم" بالمتصفح — handleSectionChange
  // تستخدم router.push الآن (لا replace) فيتراكم سجلّ حقيقي بتاريخ المتصفح لكل قسم، لكن تنقّل history
  // API (رجوع/تقدّم) يُغيّر searchParams وحده دون إعادة تركيب هذا المكوّن أو إعادة تشغيل الأثر أعلاه
  // (ذو الاعتماديات []) — فيبقى القسم المعروض كما هو ولا يتبع رابط العنوان الجديد بلا هذا الأثر.
  // الحارس (resolved === activeSection) يمنع استدعاءً مكرَّراً زائداً بلا داعٍ عند تنقّل بدأناه نحن
  // أصلاً عبر handleSectionChange (التي تُحدِّث activeSection مباشرة أولاً قبل router.push) — openSection
  // تصنع تبويباً جديداً في كل استدعاء بوضع "بلا تبويبات" (tabsEnabled=false)، فإعادة تنفيذها لنفس
  // القسم فعلياً تُعيد تركيب الشاشة وتفقد أي حالة غير محفوظة بلا داعٍ.
  const didInitialUrlSync = useRef(false)
  useEffect(() => {
    // التشغيل الأول عند التركيب مُتكفَّل به بالفعل بالأثر أعلاه (بادئ الجزء "a")؛ هذا الأثر يتعامل
    // فقط مع تغييرات searchParams اللاحقة (رجوع/تقدّم، أو push ذاتي من handleSectionChange).
    if (!didInitialUrlSync.current) {
      didInitialUrlSync.current = true
      return
    }
    const fromUrl = urlSection
    const resolved =
      !fromUrl || fromUrl === "home-dashboard" || fromUrl === "dashboard"
        ? "home-dashboard"
        : componentMap[fromUrl]
          ? fromUrl
          : "home-dashboard"
    if (resolved === activeSection) return
    // رجوع/تقدّم المتصفح مع تغييرات غير محفوظة: يُعاد الرابط فوراً للشاشة الحالية، ولا يُفتح القسم
    // الجديد إلا بعد قرار نافذة التحقق (حفظ/عدم حفظ).
    const replaced = tabsReplacedByOpen()
    if (replaced.length && !requestGuardedNavigation(() => {
      openSection(resolved, titleFor(resolved))
      setSectionUrl(sectionHref(resolved, window.location.search), "push")
    }, replaced)) {
      setSectionUrl(sectionHref(activeSection, window.location.search), "replace")
      return
    }
    openSection(resolved, titleFor(resolved))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, pathname])

  // الرابط يتبع التبويب النشط: التنقّل بين التبويبات أو إغلاق التبويب النشط لا يمرّ بـ handleSectionChange فكان
  // شريط العنوان يبقى على القسم القديم. replace (لا push) فلا تتراكم خطوات «رجوع» لكل نقرة تبويب؛ أثر searchParams
  // أعلاه يتخطّاه لأن resolved === activeSection.
  useEffect(() => {
    if (!activeSection) return
    // يحوّل الرابط القديم ?section= للشكل النظيف أيضاً
    const href = sectionHref(activeSection, window.location.search)
    if (`${window.location.pathname}${window.location.search}` === href) return
    setSectionUrl(href, "replace")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection])

  useEffect(() => {
    // تبويب جديد فُتح برابط يحمل ?company=<id> (لصق الرابط يدوياً، أو فتحه من مكان لا يُورث
    // sessionStorage للتبويب الأصلي) — يعيد تنفيذ اختيار الشركة لتعمير sessionStorage لهذا
    // التبويب تحديداً (كوكي tenant_db وحدها لا تكفي لأنها مشتركة بين كل التبويبات). التبويب الذي
    // نفّذ الاختيار أصلاً من شركاتي يصل هنا وقد عمّر sessionStorage مسبقاً فيتخطى هذا مباشرة.
    const companyIdParam = searchParams.get("company")
    if (!companyIdParam) return
    if (sessionStorage.getItem("active_company_id") === companyIdParam) {
      // الشركة مختارة لهذا التبويب ⇐ يُزال ?company= من شريط العنوان (مع إبقاء باقي المعاملات كـ section)
      const params = new URLSearchParams(window.location.search)
      params.delete("company")
      const query = params.toString()
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`)
      return
    }

    activateCompany(Number(companyIdParam))
      .then((result) => {
        if (result.success) window.location.reload()
      })
      .catch(() => {
        // تجاهل — ستتولى ProtectedRoute التحويل لتسجيل دخول الإدارة كالمعتاد إن تعذّر هذا
      })
  }, [searchParams])

  // عند كل دخول للنظام (تحميل هذا المكوّن مرة واحدة عقب تسجيل الدخول)، إن لم تكن أي عملة معرَّفة
  // بعد لهذه الشركة (شركة حديثة التزويد مثلاً)، نوجّه المستخدم مباشرة لشاشة تعريف العملات بدل ترك
  // الشاشات الأخرى (تسعير، فواتير...) تفشل بصمت لغياب عملة أساس.
  // شركة جديدة (لا أصناف ولا سندات) لم تُكمل البداية السريعة ولم تتجاهلها: تُفتح البداية السريعة مباشرة
  // بعد الدخول — مرة واحدة لكل جلسة متصفح لكل شركة. وإلا يبقى الفحص القديم: بلا عملات ← شاشة العملات.
  useEffect(() => {
    let cancelled = false
    const run = async () => {
      // مشغّل الكاشير/المطعم يبقى على شاشته — لا تحويل للبداية السريعة أو العملات
      if (appModeSection()) return
      try {
        const company = sessionStorage.getItem("active_company_id") || localStorage.getItem("active_company_id") || ""
        const onboardingKey = company ? `onboarding-redirected:${company}` : ""
        // البداية السريعة تشمل تعريف العملة — شركة جديدة لم تُكملها لا تُحوَّل لشاشة العملات أبداً
        // (محاولة ثانية عند فشل الطلب الأول، مثلاً أثناء تهيئة جداول الشركة الجديدة)
        const loadOnboarding = () => fetch("/api/onboarding-assistant").then((res) => (res.ok ? res.json() : null)).catch(() => null)
        const onboarding = (await loadOnboarding()) || (await loadOnboarding())
        if (cancelled) return
        if (onboarding?.shouldShow && onboarding?.isNewCompany) {
          if (!onboardingKey || !sessionStorage.getItem(onboardingKey)) {
            if (onboardingKey) sessionStorage.setItem(onboardingKey, "1")
            handleSectionChange("personal-assistant")
          }
          return
        }
        const data = await fetch("/api/exchange-rates").then((res) => (res.ok ? res.json() : null))
        if (cancelled || !data) return
        const list = Array.isArray(data?.rates) ? data.rates : []
        if (list.length === 0) handleSectionChange("exchange-rates")
      } catch {
        // تجاهل — ليست فحصاً حرجاً يمنع استخدام النظام
      }
    }
    void run()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let frameId: number | null = null
    let pendingRoots: HTMLElement[] = []

    const removeLicenseNodes = (root: ParentNode) => {
      // مسار سريع: كل عنصر يُضاف للصفحة (قائمة منسدلة، أسطر تقرير...) كان يُمسح عنصراً عنصراً مع نصوص أبنائه
      // (تربيعي) فتتأخر فتحة القوائم والتقارير الكبيرة — نص الترخيص يحوي "Wijmo" دائماً
      if (!(root as Node).textContent?.includes("Wijmo")) return
      if (root instanceof HTMLElement && root.parentElement === document.body) {
        const rootText = root.textContent || ""
        if (rootText.includes("Wijmo License") || rootText.includes("The Wijmo license")) {
          root.remove()
          return
        }
      }

      const elements = root instanceof HTMLElement
        ? [root, ...root.querySelectorAll<HTMLElement>("*")]
        : Array.from(root.querySelectorAll<HTMLElement>("*"))
      elements.forEach((element) => {
        const text = element.textContent
        const isLicenseText = text?.includes("Wijmo Evaluation") || text?.includes("Wijmo License")
        const hasMatchingChild = Array.from(element.children).some((child) => {
          const childText = child.textContent
          return childText?.includes("Wijmo Evaluation") || childText?.includes("Wijmo License")
        })
        if (isLicenseText && !hasMatchingChild) element.remove()
      })
    }

    const observer = new MutationObserver((records) => {
      records.forEach((record) => record.addedNodes.forEach((node) => {
        if (node instanceof HTMLElement) pendingRoots.push(node)
      }))

      if (frameId !== null || pendingRoots.length === 0) return
      frameId = window.requestAnimationFrame(() => {
        const roots = pendingRoots
        pendingRoots = []
        frameId = null
        observer.disconnect()
        // التبويب بالخلفية لا يشغّل requestAnimationFrame فتتراكم آلاف العُقد (تحديثات الإشعارات/المحادثة) ثم تُعالَج
        // دفعة واحدة عند العودة فتتجمد الصفحة — العقد المفصولة أو المكررة أو الداخلة ضمن عقدة أخرى بالقائمة تُتجاوز
        const unique = [...new Set(roots)].filter((root) => root.isConnected)
        unique.filter((root) => !unique.some((other) => other !== root && other.contains(root))).forEach(removeLicenseNodes)
        observer.observe(document.body, { childList: true, subtree: true })
      })
    })
    observer.observe(document.body, { childList: true, subtree: true })

    return () => {
      observer.disconnect()
      pendingRoots = []
      if (frameId !== null) window.cancelAnimationFrame(frameId)
    }
  }, [])

  const [user, setUser] = useState<any>(null)

  useEffect(() => {
    const storedUser =
      sessionStorage.getItem("erp_user") ||
      localStorage.getItem("erp_user")

    if (storedUser) {
      setUser(JSON.parse(storedUser))
    }
  }, [])

  // الشاشة الافتراضية عند الدخول (اعدادات المستخدم ← dashboard_layout.default_screen): تُفتح مرة واحدة لكل جلسة دخول.
  // كان الفتح فقط عبر حدث OPEN_DEFAULT_SCREEN بعد 100ms من الدخول فيضيع إن لم تكن الصفحة مركّبة بعد، ولا يُطلق أصلاً عند
  // الدخول من "شركاتي" — فتُفتح الآن عند أول تركيب للصفحة أيضاً. default_screen_opened تُمسح عند تسجيل الخروج (auth-context).
  useEffect(() => {
    const openDefaultScreen = (fromLogin: boolean) => {
      try {
        if (!fromLogin && sessionStorage.getItem("default_screen_opened")) return
        const storedUser = sessionStorage.getItem("erp_user") || localStorage.getItem("erp_user")
        if (!storedUser) return
        sessionStorage.setItem("default_screen_opened", "1")
        // رابط بقسم محدد (?section=) أو استئناف الكاشير لهما الأولوية على الشاشة الافتراضية
        if (!fromLogin && (sectionFromLocation(window.location.pathname, new URLSearchParams(window.location.search)) || shouldResumePos())) return
        const defaultScreen = JSON.parse(storedUser)?.dashboard_layout?.default_screen
        if (!defaultScreen || defaultScreen === "dashboard" || defaultScreen === "home-dashboard" || !componentMap[defaultScreen]) return
        openSection(defaultScreen, titleFor(defaultScreen))
      } catch {
        // تخزين غير متاح — تبقى الشاشة الرئيسية
      }
    }
    openDefaultScreen(false)
    const handler = () => openDefaultScreen(true)
    window.addEventListener("OPEN_DEFAULT_SCREEN", handler)

    return () => window.removeEventListener("OPEN_DEFAULT_SCREEN", handler)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, openSection])

  // جسر تنقّل عام بين مكوّنات الأقسام الشقيقة (لا قناة props مباشرة بينها — كل قسم يُصيَّر بلا أي
  // props عبر componentMap، انظر `<Component />` أدناه) — نفس فكرة OPEN_DEFAULT_SCREEN أعلاه، لكن
  // بغرض عام. مثال الاستخدام الحالي: زر "تعديل الصلاحيات" بـcomponents/settings/user-settings.tsx
  // يفتح شاشة الصلاحيات مباشرة بدل تنبيه بديل (alert) كان يعرضه فقط.
  useEffect(() => {
    const handler = (e: Event) => {
      const section = (e as CustomEvent<{ section: string }>).detail?.section
      if (section && componentMap[section]) {
        openSection(section, titleFor(section))
      }
    }
    window.addEventListener("OPEN_SECTION", handler)
    return () => window.removeEventListener("OPEN_SECTION", handler)
  }, [openSection])

  const handleSectionChange = (section: string) => {
    console.log("[v0] Section change requested:", section)

    const resolved =
      section === "home-dashboard" || section === "dashboard"
        ? "home-dashboard"
        : componentMap[section]
          ? section
          : "home-dashboard"

    const navigate = () => {
      openSection(resolved, titleFor(resolved))
      // الرابط يتبع القسم (/pos-cashier) مع خطوة في سجل المتصفح — pushState لا تنقّل Next فلا تُعاد تركيب الصفحة
      setSectionUrl(sectionHref(resolved, window.location.search), "push")
    }
    // «فتح الصفحات كتبويبات»: الشاشة الجديدة تُفتح بتبويب جديد والحالية تبقى كما هي ⇐ لا سؤال عن الحفظ (ولا للكاشير)
    const replaced = tabsReplacedByOpen()
    if (!replaced.length) { navigate(); return }
    const navigationRequest = new CustomEvent("pos-cashier:navigate-request", {
      cancelable: true,
      detail: { continueNavigation: navigate },
    })
    if (!window.dispatchEvent(navigationRequest)) return
    // بقية الشاشات (سندات/تعريفات): نافذة التحقق من التغييرات للشاشة التي ستُستبدل (lib/navigation-guard.ts)
    if (!requestGuardedNavigation(navigate, replaced)) return
    navigate()
  }

  // الكاشير والمطعم يبقيان بالأخضر السابق (app/brand-colors.css)
  useClassicGreen(CLASSIC_GREEN_SECTIONS.has(appSection || activeSection || ""))

  // مشغّل الكاشير/المطعم: شاشته وحدها بلا القائمة والشريط العلوي والتبويبات (components/app-mode-shell.tsx)
  if (appSection) {
    return (
      <ProtectedRoute>
        <AppModeShell>{resolveSectionNode(appSection, () => undefined)}</AppModeShell>
        <DemoFillGate />
      </ProtectedRoute>
    )
  }

  return (
    <ProtectedRoute>
      <ERPLayout activeSection={activeSection || ""} onSectionChange={handleSectionChange}>
        {/* Keyed by the active branch: changing الفرع remounts every open page/tab so each one
            reloads its data (lists, defaults, permissions) for the new branch. */}
        <div key={`branch-${branchReloadKey}`} className="flex min-h-0 flex-1 flex-row gap-2 overflow-hidden">
          <WorkspacePane
            paneId="a"
            showTabStrip={tabsEnabled}
            showFocusRing={splitEnabled}
            renderSection={(section) => resolveSectionNode(section, handleSectionChange)}
          />
          {splitEnabled && <div className="w-px bg-border shrink-0" />}
          {splitEnabled && (
            <WorkspacePane
              paneId="b"
              showTabStrip={tabsEnabled}
              showFocusRing={splitEnabled}
              renderSection={(section) => resolveSectionNode(section, handleSectionChange)}
            />
          )}
        </div>
        {/* زر واتساب في شريط أدوات الحركات ⇐ نافذة إرسال السند PDF */}
        <VoucherWhatsAppHost />
        {/* اختصارات فتح الصفحات المخصّصة (شاشة "اختصارات الصفحات") — تمرّ بنفس حارس التغييرات غير المحفوظة */}
        <PageShortcutsListener onOpen={handleSectionChange} />
      </ERPLayout>
      <DemoTour onOpen={handleSectionChange} />
      <DemoFillGate />
    </ProtectedRoute>
  )
}
