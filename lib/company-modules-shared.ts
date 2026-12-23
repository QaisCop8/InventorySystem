// وحدات إضافية تُفعَّل لكل شركة من لوحة إدارة المنصة (companies.enabled_modules بقاعدة الإدارة) — لا يراها مستخدمو
// الشركة ولا يفعّلونها. شاشات الوحدة تظهر بالقائمة فقط إن كانت مفعّلة للشركة، والخادم يفرضها (lib/company-modules.ts).
// مشترك بين الواجهة والخادم (بلا قاعدة بيانات).

export const COMPANY_MODULES = {
  data_migration: { label: "ترحيل البيانات من البرامج الأخرى", sections: ["data-migration"] },
  // نظام الألمنيوم (~/.claude/plans/aluminium-profiles.md) — تبويب «بروفيل ألمنيوم» في الصنف متاح دائماً
  aluminium: { label: "الألمنيوم (أنظمة، مشاريع، تسعير، قص، تصنيع، عقود، تركيب وصيانة، تقارير)", sections: ["alu-systems", "alu-projects", "alu-quotes", "alu-cutting", "alu-production", "alu-contracts", "alu-installations", "alu-service", "alu-dashboard", "alu-reports"] },
  // الكمبيالات (lib/bill-notes.ts) — إصدار وتسديد الواردة والصادرة وإعداداتها و8 تقارير
  bill_notes: { label: "الكمبيالات (إصدار وتسديد الكمبيالات الواردة والصادرة، تجيير وارتداد، تقارير)", sections: ["bill-notes-in", "bill-notes-out", "bill-notes-in-payment", "bill-notes-out-payment", "bill-notes-settings",
    "bill-notes-in-report", "bill-notes-in-periods-report", "bill-notes-in-payments-report", "bill-notes-in-total-report",
    "bill-notes-out-report", "bill-notes-out-periods-report", "bill-notes-out-payments-report", "bill-notes-out-total-report"] },
  // البلديات (~/.claude/plans/municipalities.md) — فوترة الخدمات البلدية: مياه، كهرباء، غاز، نفايات ورسوم
  municipalities: { label: "البلديات (المواطنون والاشتراكات، العدادات والقراءات، فوترة المياه والكهرباء والغاز والنفايات والرسوم، التحصيل)", sections: ["mun-settings", "mun-citizens", "mun-meters", "mun-import", "mun-tariffs", "mun-readings", "mun-mobile-reading", "mun-billing", "mun-collection", "mun-reports", "mun-dashboard", "mun-water-loss", "mun-prepaid"] },
  // المستشفيات (~/.claude/plans/hospitals-noon.md) — العيادات الخارجية، الطبيب، التمريض، المختبر والأشعة، الفوترة
  hospitals: { label: "المستشفيات (ملفات المرضى، التسجيل والاستقبال، صفحة الطبيب، التمريض، المختبر والأشعة، التنويم والأسرّة، الصيدلية، الفوترة والقبض، المواعيد، الطوارئ، العمليات، بنك الدم، الأمومة، غسيل الكلى، التأهيل، قوائم الانتظار، التعقيم، الوفيات، استبيانات الرضا، اللوحة والتقارير، مؤشرات الجودة، بلاغات السلامة، الموافقات المستنيرة، ربط أجهزة المختبر والأشعة، سلامة الأدوية، الإنذار المبكر، مكتب الدخول، مستودعات الأقسام)", sections: ["hos-dashboard", "hos-reports", "hos-quality", "hos-incidents", "hos-consents", "hos-waiting-list", "hos-cssd", "hos-deaths", "hos-surveys", "hos-blood-bank", "hos-maternity", "hos-dialysis", "hos-rehab", "hos-settings", "hos-definitions", "hos-def-doctor", "hos-def-nurse", "hos-def-department", "hos-def-specialty", "hos-def-service-category", "hos-def-service", "hos-def-lab-test", "hos-def-radiology-exam", "hos-def-insurer", "hos-def-diagnosis", "hos-def-ward", "hos-def-bed", "hos-def-room-class", "hos-def-admission-category", "hos-def-or-room", "hos-def-blood-component", "hos-def-dialysis-station", "hos-def-cssd-set", "hos-def-mortuary-drawer", "hos-def-survey-question", "hos-def-consent-template", "hos-prices", "hos-doctor-fees", "hos-doctor-fees-report", "hos-devices", "hos-drug-safety", "hos-ews", "hos-admissions-office", "hos-patients", "hos-registration", "hos-appointments", "hos-emergency", "hos-surgery", "hos-doctor", "hos-nurse", "hos-lab", "hos-radiology", "hos-inpatient", "hos-pharmacy", "hos-ward-stock", "hos-billing"] },
  // إدارة علاقات العملاء (lib/crm.ts) — عملاء محتملون، فرص بيعية بمراحل (كانبان)، أنشطة ومتابعات، لوحة
  crm: { label: "إدارة علاقات العملاء CRM (العملاء المحتملون، الفرص البيعية ومراحلها، المهام والمتابعات، لوحة المبيعات)", sections: ["crm-dashboard", "crm-leads", "crm-pipeline", "crm-activities", "crm-settings"] },
} as const

export type CompanyModule = keyof typeof COMPANY_MODULES

export const isCompanyModule = (value: unknown): value is CompanyModule =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(COMPANY_MODULES, value)

/** الوحدة التي تتطلبها الشاشة، أو null لشاشة متاحة دائماً */
export function moduleForSection(section: string | null | undefined): CompanyModule | null {
  if (!section) return null
  for (const [module, definition] of Object.entries(COMPANY_MODULES)) {
    if ((definition.sections as readonly string[]).includes(section)) return module as CompanyModule
  }
  return null
}
