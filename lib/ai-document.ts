import { generateText, Output, type ModelMessage } from "ai"
import { z } from "zod"
import { aiCallOptions, isTemporaryAiError } from "@/lib/ai-model"
import { aiLanguageModel } from "@/lib/ai-provider"

// قراءة مستند تجاري (فاتورة/سند) من صورة أو PDF إلى بيانات منظّمة — تستخدمها /api/ai-assistant/document-extract.
// القوائم (lines...) مطلوبة في المخطط عمداً: القائمة الاختيارية قد يُسقطها النموذج فتصل الفاتورة «بلا أصناف».

export const documentSchema = z.object({
  document_type: z.enum(["sales_invoice", "purchase_invoice", "receipt", "payment", "journal_voucher", "unknown"]),
  party_name: z.string().nullish(),
  party_tax_number: z.string().nullish(),
  document_number: z.string().nullish(),
  date: z.string().nullish(),
  currency: z.string().nullish(),
  total: z.coerce.number().nullish(),
  note: z.string().nullish(),
  lines: z.array(z.object({
    code: z.string().nullish(),
    barcode: z.string().nullish(),
    name: z.string().nullish(),
    unit: z.string().nullish(),
    quantity: z.coerce.number().nullish(),
    unit_price: z.coerce.number().nullish(),
    discount_percent: z.coerce.number().nullish(),
    line_total: z.coerce.number().nullish(),
    expiry_date: z.string().nullish(),
  })),
  prices_include_tax: z.boolean().nullish(),
  tax_total: z.coerce.number().nullish(),
  discount_total: z.coerce.number().nullish(),
  journal_lines: z.array(z.object({
    account_code: z.string().nullish(),
    account_name: z.string().nullish(),
    debit: z.coerce.number().nullish(),
    credit: z.coerce.number().nullish(),
    note: z.string().nullish(),
  })),
  payment: z.object({
    cash_amount: z.coerce.number().nullish(),
    card_amount: z.coerce.number().nullish(),
    cheques: z.array(z.object({
      number: z.string().nullish(),
      bank: z.string().nullish(),
      due_date: z.string().nullish(),
      amount: z.coerce.number().nullish(),
    })),
  }).nullish(),
})

export type ExtractedDocument = z.infer<typeof documentSchema>

const instructions = `أنت تقرأ مستنداً تجارياً (صورة أو PDF) لشركة تستخدم نظام ERP عربياً، وتستخرج بياناته فقط دون اختراع.
- document_type: sales_invoice (فاتورة صادرة منّا لعميل)، purchase_invoice (فاتورة من مورد لنا)، receipt (سند قبض: استلمنا مبلغاً)، payment (سند صرف: دفعنا مبلغاً)، journal_voucher (سند قيد / قيد يومية: جدول حسابات بأعمدة مدين ودائن)، أو unknown.
  ملاحظة نوع الفاتورة: إن ذكر المستخدم النوع في الملاحظة فاعتمده. فاتورة باسم مورد/شركة أخرى كبائع ⇒ purchase_invoice.
- party_name: اسم العميل أو المورد أو الجهة المقبوض منها/المدفوع لها (كما هو مكتوب).
- date بصيغة YYYY-MM-DD. currency: رمز أو اسم العملة كما يظهر (ILS, USD, شيكل...).
- lines: لكل سطر صنف: الرمز/الباركود إن وُجد، الاسم، الوحدة، الكمية، سعر الوحدة، نسبة الخصم، إجمالي السطر. الأرقام كأرقام لا نص.
  expiry_date: تاريخ صلاحية الصنف بصيغة YYYY-MM-DD إن كُتب في سطره (شهر وسنة فقط ⇒ آخر يوم في الشهر).
- للفواتير: total الإجمالي النهائي المطلوب دفعه، tax_total مبلغ الضريبة، discount_total الخصم على الفاتورة كلها (لا خصومات الأسطر)، prices_include_tax هل أسعار الأسطر شاملة الضريبة (true إن كان مجموع الأسطر يساوي الإجمالي النهائي مع وجود ضريبة، false إن أضيفت الضريبة إلى مجموع الأسطر).
- payment للسندات: المبلغ النقدي، البطاقة، والشيكات (رقم، بنك، تاريخ استحقاق، مبلغ).
- journal_lines لسند القيد: لكل سطر رقم الحساب واسمه كما يظهران، المدين، الدائن، والبيان. لا تضع الصنف في lines لسند القيد.
- أي حقل غير واضح اتركه فارغاً (null).`


/** أسماء الحقول كاملة (مع حقول كل سطر) لمن يردّ بنص JSON بدل المخطط؛ بدونها يخترع النموذج أسماء لا نعرفها */
const jsonShape = `أعد JSON فقط (بلا أي نص آخر) بهذه الأسماء حرفياً، والقائمة الفارغة []:
{"document_type":"","party_name":null,"party_tax_number":null,"document_number":null,"date":null,"currency":null,"total":null,"tax_total":null,"discount_total":null,"prices_include_tax":null,"note":null,
"lines":[{"code":null,"barcode":null,"name":"","unit":null,"quantity":0,"unit_price":0,"discount_percent":null,"line_total":0,"expiry_date":null}],
"journal_lines":[{"account_code":null,"account_name":null,"debit":null,"credit":null,"note":null}],
"payment":{"cash_amount":null,"card_amount":null,"cheques":[{"number":null,"bank":null,"due_date":null,"amount":null}]}}`

const LINES_KEYS = ["lines", "items", "line_items", "products", "invoice_lines", "invoice_items", "الأصناف", "الاصناف"]
const LINE_KEYS: Record<string, string[]> = {
  code: ["code", "item_code", "item_number", "item_no", "product_code", "product_number", "sku", "رقم الصنف"],
  barcode: ["barcode", "item_barcode", "الباركود"],
  name: ["name", "item_name", "product_name", "item", "product", "description", "اسم الصنف", "الصنف"],
  unit: ["unit", "unit_name", "uom", "الوحدة"],
  quantity: ["quantity", "qty", "الكمية"],
  unit_price: ["unit_price", "price", "السعر"],
  discount_percent: ["discount_percent", "discount_percentage"],
  line_total: ["line_total", "total", "total_price", "amount", "الإجمالي", "الاجمالي"],
  expiry_date: ["expiry_date", "expiry"],
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)
const pick = (source: Record<string, unknown>, keys: string[]) => keys.map((key) => source[key]).find((value) => value !== undefined && value !== null && value !== "")
const asText = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() || null : null)
/** "1,234.50" و"٣١٫٢٠" و"31.20 $" ⇐ رقم؛ وما لا يُفهم رقماً ⇐ null */
const asNumber = (value: unknown) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value !== "string") return null
  const plain = value.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace(/٫/g, ".").replace(/[,٬\s]/g, "")
  const found = plain.match(/-?\d+(?:\.\d+)?/g)
  return found?.length === 1 ? Number(found[0]) : null
}
const asList = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : [])

/** رد JSON نصي ⇐ نفس المخطط، مع قبول أسماء الحقول الشائعة وأرقام مكتوبة كنص */
export function tidyDocument(raw: unknown): ExtractedDocument {
  const source = isRecord(raw) ? raw : {}
  const type = documentSchema.shape.document_type.safeParse(source.document_type)
  const payment = isRecord(source.payment) ? source.payment : null
  return {
    document_type: type.success ? type.data : "unknown",
    party_name: asText(source.party_name),
    party_tax_number: asText(source.party_tax_number),
    document_number: asText(source.document_number),
    date: asText(source.date),
    currency: asText(source.currency),
    total: asNumber(source.total),
    note: asText(source.note),
    lines: asList(pick(source, LINES_KEYS)).map((line) => {
      const of = (key: string) => pick(line, LINE_KEYS[key])
      return {
        code: asText(of("code")), barcode: asText(of("barcode")), name: asText(of("name")), unit: asText(of("unit")), quantity: asNumber(of("quantity")),
        unit_price: asNumber(of("unit_price")), discount_percent: asNumber(of("discount_percent")), line_total: asNumber(of("line_total")), expiry_date: asText(of("expiry_date")),
      }
    }),
    prices_include_tax: typeof source.prices_include_tax === "boolean" ? source.prices_include_tax : null,
    tax_total: asNumber(source.tax_total),
    discount_total: asNumber(source.discount_total),
    journal_lines: asList(source.journal_lines).map((line) => ({
      account_code: asText(line.account_code), account_name: asText(line.account_name), debit: asNumber(line.debit), credit: asNumber(line.credit), note: asText(line.note),
    })),
    payment: payment && {
      cash_amount: asNumber(payment.cash_amount), card_amount: asNumber(payment.card_amount),
      cheques: asList(payment.cheques).map((cheque) => ({ number: asText(cheque.number), bank: asText(cheque.bank), due_date: asText(cheque.due_date), amount: asNumber(cheque.amount) })),
    },
  }
}

export const readableLines = (document: ExtractedDocument) => document.lines.filter((line) => line.name || line.code || line.barcode)

/**
 * قراءة واحدة بنموذج محدد: مخرجات منظّمة، ثم JSON نصي إن رُفضت أو إن عادت الفاتورة بلا أصناف.
 * expectLines: المستند فاتورة حتماً (شاشة فاتورة المشتريات) مهما كان النوع الذي قرأه النموذج.
 */
export async function readDocument(modelName: string, messages: ModelMessage[], options: { remainingMs: number; thinking: "low" | "minimal"; expectLines: boolean }): Promise<ExtractedDocument> {
  const deadline = Date.now() + options.remainingMs
  const call = () => ({
    ...aiCallOptions(modelName, { timeoutMs: Math.max(1_000, Math.min(options.thinking === "low" ? 75_000 : 50_000, deadline - Date.now())), thinking: options.thinking }),
    model: aiLanguageModel(modelName),
    messages,
  })
  let first: ExtractedDocument | null = null
  try {
    const { output } = await generateText({ ...call(), output: Output.object({ schema: documentSchema }), system: instructions })
    first = output
    const isInvoice = options.expectLines || first.document_type === "purchase_invoice" || first.document_type === "sales_invoice"
    if (!isInvoice || readableLines(first).length) return first
    console.warn("[ai-assistant] document-extract: invoice came back without items, reading again as JSON")
  } catch (structuredError) {
    if (isTemporaryAiError(structuredError)) throw structuredError
    // بعض المستندات/النماذج ترفض المخرجات المنظّمة ⇐ JSON نصي
    console.warn("[ai-assistant] document-extract structured output failed, retrying as JSON", structuredError)
  }
  const { text } = await generateText({ ...call(), system: `${instructions}\n${jsonShape}` })
  const clean = text.replace(/```(?:json)?/gi, "").trim()
  const raw = JSON.parse(clean.slice(clean.indexOf("{"), clean.lastIndexOf("}") + 1))
  const second = tidyDocument(raw)
  // أسماء الحقول فقط (لا محتوى المستند) لتشخيص رد بصيغة غير متوقعة
  if (options.expectLines && !readableLines(second).length) console.warn("[ai-assistant] document-extract: no items in JSON reply, fields:", Object.keys(raw).join(", "))
  return second
}
