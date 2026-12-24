// إعدادات طباعة فاتورة الكاشير والمطعم (2026-12-06) — إعداد واحد للشركة في system_settings (pos_receipt_print، JSON)،
// يصل للكاشير والمطعم مع الكتالوج (receiptSettings.receipt_options) وتطبّقه lib/pos-receipt-print.ts في طرق الطباعة الثلاث
// (معاينة المتصفح، الجوال 80mm، الطباعة المباشرة). نصوص الترويسة/التذييل ووسائل التواصل يكتبها المستخدم بحرّية.

export const POS_RECEIPT_SETTING_KEY = "pos_receipt_print"

export type PosReceiptOptions = {
  show_logo: boolean
  // الشعار كترويسة بعرض الورقة كاملاً (مثل سندات النظام logo_banner) — 2026-12-17
  logo_banner: boolean
  show_company_name: boolean
  show_company_address: boolean
  show_company_phone: boolean
  show_company_email: boolean
  show_tax_number: boolean
  show_invoice_number: boolean
  show_invoice_date: boolean
  show_invoice_time: boolean
  show_cashier: boolean
  show_customer: boolean
  show_point_name: boolean
  show_item_code: boolean
  show_discount_columns: boolean
  show_payments: boolean
  show_notes: boolean
  show_tax_note: boolean
  // سطر مبلغ الضريبة في المجاميع (وعمود «السعر شامل الضريبة» يصبح «السعر») — 2026-12-10
  show_tax_amount: boolean
  show_barcode: boolean
  // رصيد النقاط الذهبية (المكتسبة/المصروفة/الرصيد) إن كان للفاتورة عضو — 2026-12-24
  show_loyalty: boolean
  header_text_1: string
  header_text_2: string
  footer_text_1: string
  footer_text_2: string
  whatsapp: string
  facebook: string
  instagram: string
  website: string
}

export const DEFAULT_POS_RECEIPT_OPTIONS: PosReceiptOptions = {
  show_logo: true,
  logo_banner: true,
  show_company_name: true,
  show_company_address: true,
  show_company_phone: true,
  show_company_email: true,
  show_tax_number: true,
  show_invoice_number: true,
  show_invoice_date: true,
  show_invoice_time: true,
  show_cashier: true,
  show_customer: true,
  show_point_name: true,
  show_item_code: true,
  show_discount_columns: true,
  show_payments: true,
  show_notes: true,
  show_tax_note: true,
  show_tax_amount: true,
  show_barcode: true,
  show_loyalty: true,
  header_text_1: "",
  header_text_2: "",
  footer_text_1: "شكراً لتسوقكم معنا",
  footer_text_2: "",
  whatsapp: "",
  facebook: "",
  instagram: "",
  website: "",
}

const TEXT_LIMIT = 300

export function normalizePosReceiptOptions(input: unknown): PosReceiptOptions {
  let source: any = input
  if (typeof source === "string") {
    try { source = JSON.parse(source) } catch { source = {} }
  }
  if (!source || typeof source !== "object") source = {}
  const result: any = { ...DEFAULT_POS_RECEIPT_OPTIONS }
  for (const [key, fallback] of Object.entries(DEFAULT_POS_RECEIPT_OPTIONS)) {
    if (!(key in source)) continue
    const value = source[key]
    result[key] = typeof fallback === "boolean"
      ? value === true || value === "true" || value === 1
      : String(value ?? "").slice(0, TEXT_LIMIT)
  }
  return result as PosReceiptOptions
}

/** سطر وسائل التواصل المطبوع: «واتساب 0599… · فيسبوك …» (الفارغ لا يُطبع) */
export function posReceiptContacts(options: PosReceiptOptions): string[] {
  return ([
    ["واتساب", options.whatsapp],
    ["فيسبوك", options.facebook],
    ["انستغرام", options.instagram],
    ["الموقع", options.website],
  ] as const).filter(([, value]) => value.trim()).map(([label, value]) => `${label}: ${value.trim()}`)
}

/** يفصل التاريخ والوقت من نص «yyyy-mm-dd hh:mm» حسب الخيارين */
export function posReceiptDateText(date: string, options: PosReceiptOptions): string {
  const value = String(date || "").trim()
  const match = value.match(/^(\S+)\s+(.+)$/)
  if (!match) return options.show_invoice_date ? value : ""
  const [, day, time] = match
  if (options.show_invoice_date && options.show_invoice_time) return value
  if (options.show_invoice_date) return day
  if (options.show_invoice_time) return time
  return ""
}
