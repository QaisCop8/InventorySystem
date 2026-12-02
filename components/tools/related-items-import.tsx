"use client"

import { LinkImportScreen, type LinkImportConfig } from "@/components/tools/manufacturing-components-import"

// أدوات ⇐ استيراد الأصناف التابعة من Excel: رقم الصنف + رقم الصنف التابع + الوحدة + الكمية (لكل 1 من الصنف).
// نفس شاشة استيراد مكونات التصنيع؛ الحفظ في lib/related-items-bulk.ts.

const RELATED_IMPORT_CONFIG: LinkImportConfig = {
  api: "/api/tools/related-items-import",
  childField: "related_code",
  childNameField: "related_name",
  title: "استيراد الأصناف التابعة من Excel",
  subtitle: "ارفع ملفاً فيه رقم الصنف ورقم الصنف التابع والوحدة والكمية، راجع الأسطر وعدّلها، ثم احفظ المحدد منها",
  childCodeLabel: "رقم الصنف التابع",
  childNameLabel: "اسم الصنف التابع",
  childAliases: ["رقم الصنف التابع", "كود الصنف التابع", "الصنف التابع", "التابع", "related_code", "related"],
  quantityLabel: "الكمية",
  templateFileName: "نموذج-الأصناف-التابعة.xlsx",
  addHint: "إضافة فقط: يُضاف الصنف التابع للصنف، والتابع الموجود مسبقاً على نفس الصنف يظهر كخطأ ولا يُغيَّر.",
  updateHint: "تعديل: يُضاف التابع الجديد، وتُستبدل وحدة وكمية التابع الموجود مسبقاً على نفس الصنف.",
  unitHint: "الوحدة اختيارية — إن تُركت فارغة تُستخدم الوحدة الرئيسية للصنف التابع. الكمية لكل 1 من الصنف.",
  confirmUpdate: "سيتم حفظ {0} سطر: إضافة {1} صنف تابع جديد وتعديل {2} صنف تابع موجود. هل تريد المتابعة؟",
  confirmAdd: "سيتم إضافة {0} صنف تابع. هل تريد المتابعة؟",
  doneMessage: "تمت إضافة {0} وتعديل {1} صنف تابع",
  saveError: "تعذر حفظ الأصناف التابعة",
}

export default function RelatedItemsImport() {
  return <LinkImportScreen config={RELATED_IMPORT_CONFIG} />
}
