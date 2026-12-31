// الحوالات البنكية — ثوابت مشتركة بين الخادم والشاشات
export const TRANSFER_KINDS = { OUT: "حوالة صادرة", IN: "حوالة واردة", INTERNAL: "تحويل بين حساباتنا" } as const
export type TransferKind = keyof typeof TRANSFER_KINDS

export const TRANSFER_STATUSES = { DRAFT: "مسودة", SENT: "بانتظار التأكيد", DONE: "مكتملة", RETURNED: "مرتجعة" } as const
export type TransferStatus = keyof typeof TRANSFER_STATUSES

// من يتحمل عمولات الحوالة (OUR / SHA / BEN في نماذج البنوك)
export const CHARGE_BEARERS = { SHA: "مناصفة: كل طرف يدفع عمولة بنكه", OUR: "نحن ندفع كل العمولات", BEN: "المستفيد يدفع كل العمولات" } as const
export type ChargeBearer = keyof typeof CHARGE_BEARERS
