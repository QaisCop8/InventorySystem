// ثوابت مرفقات المدير المشتركة بين الواجهة والخادم (lib/manager-attachments.ts) — بلا قاعدة بيانات
export const MANAGER_ATTACHMENT_TYPES = {
  purchase_invoice: "فاتورة مشتريات",
  receipt_voucher: "سند صرف", // المفتاح القديم باقٍ للبيانات المحفوظة؛ يُعالَج كسند صرف (manager-inbox)
  // صورة عدادات المحطة/ورقة القراءات: الحساب اختياري، التاريخ والوقت والبائع إلزامية ⇐ المعالجة تفتح «قراءات العدادات» معبّأة (2026-12-10)
  fuel_reading: "قراءات العدادات",
} as const
export type ManagerAttachmentType = keyof typeof MANAGER_ATTACHMENT_TYPES

/** الحساب (مورد/عميل/مشترك) إلزامي لكل الأنواع عدا قراءات العدادات */
export const attachmentAccountRequired = (docType: string) => docType !== "fuel_reading"

export const MAX_MANAGER_ATTACHMENT_BYTES = 8 * 1024 * 1024
export const MAX_MANAGER_ATTACHMENT_FILES = 10
export const isAllowedAttachmentMime = (mime: string) => /^image\//i.test(mime) || mime === "application/pdf"
