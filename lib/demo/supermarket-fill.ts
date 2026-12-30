import { NextRequest } from "next/server"
import fs from "fs"
import path from "path"
import sql, { withTenantTransaction } from "@/lib/database"
import { POST as createCurrency } from "@/app/api/exchange-rates/route"
import { PUT as saveSettings } from "@/app/api/settings/system/route"
import { POST as createAccount } from "@/app/api/accounts/route"
import { POST as createAssetItem } from "@/app/api/balance-sheet-assets-items/route"
import { POST as createLiabilityItem } from "@/app/api/balance-sheet-liabilities-items/route"
import { POST as createIncomeItem } from "@/app/api/income-statement-items/route"
import { POST as saveUserAccounts } from "@/app/api/settings/users-currencies-default/route"
import { POST as createUnit } from "@/app/api/units/route"
import { POST as createGroup } from "@/app/api/item-groups/route"
import { POST as createCustomer } from "@/app/api/customers/route"
import { POST as createProduct } from "@/app/api/inventory/products/route"
import { POST as createPosPoint } from "@/app/api/pos/points/route"
import { POST as createPromotion } from "@/app/api/promotions/route"
import { POST as saveLoyalty } from "@/app/api/loyalty/settings/route"
import { POST as saveOnboarding } from "@/app/api/onboarding-assistant/route"
import { POST as createSalesVoucher } from "@/app/api/sales-vouchers/route"
import { POST as createReceipt } from "@/app/api/receipts/route"
import { ensureTables as ensureSalesTables, generateSalesVoucherCode, PURCHASE_INVOICE_VCH_TYPE, RETURN_SELL_VCH_TYPE, SALES_INVOICE_VCH_TYPE } from "@/app/api/sales-vouchers/_lib"
import { buildVoucherCode, ensureTables as ensureReceiptTables, getVoucherNumberSettings, nextVoucherSequence, PAYMENT_VCH_TYPE, RECEIPT_VCH_TYPE, resolveVoucherBookName } from "@/app/api/receipts/_lib"
import { DEMO_CUSTOMERS, DEMO_GROUPS, DEMO_PRODUCTS, DEMO_SUPPLIERS, VAT_PERCENT } from "./supermarket-data"
import { addDays, buildSupermarketPlan, DEMO_DAYS, type PlannedLine, type PlannedVoucher } from "./supermarket-plan"
import type { DemoState } from "./state"

// تعبئة السوبرماركت التجريبي على دفعات صغيرة: كل سجل يمر من مسار الحفظ نفسه الذي تستخدمه الشاشات وبجلسة المستخدم
// وصلاحياته، فالقيود والمخزون والضريبة هي نفسها كما لو أُدخلت يدوياً. كل دفعة تتخطى ما حُفظ سابقاً.
const ACCOUNT_CHUNK = 45
const PRODUCT_CHUNK = 15

type Handler = (request: NextRequest) => Promise<Response>
type Context = { request: NextRequest; userId: string; branchId: number; state: DemoState }
type Step = { title: string; run: (context: Context) => Promise<void> }

async function call(context: Context, handler: unknown, body: unknown, method = "POST"): Promise<any> {
  const headers = new Headers()
  for (const name of ["cookie", "x-tenant-db", "x-user-id"]) {
    const value = context.request.headers.get(name)
    if (value) headers.set(name, value)
  }
  headers.set("content-type", "application/json")
  headers.set("x-branch-id", String(context.branchId))
  const response = await (handler as Handler)(new NextRequest(context.request.url, { method, headers, body: JSON.stringify(body) }))
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data?.success === false) throw new Error(String(data?.error || data?.message || "تعذر الحفظ"))
  return data
}

const accountCode = (code: unknown) => String(code ?? "").trim().toUpperCase().padEnd(10, "0")

function accountTemplate(): any[] {
  const file = fs.readFileSync(path.join(process.cwd(), "data", "accounts.json"), "utf8").replace(/^\uFEFF/, "")
  const rows = (JSON.parse(file).Sheet1 as any[]).filter((row) => String(row.type) === "1")
  const codes = new Set(rows.map((row) => accountCode(row.code)))
  const ordered: any[] = []
  const done = new Set<string>()
  // الأب قبل أبنائه
  while (ordered.length < rows.length) {
    const next = rows.filter((row) => !done.has(accountCode(row.code)) && (!row.father || !codes.has(accountCode(row.father)) || done.has(accountCode(row.father))))
    if (!next.length) throw new Error("هيكل الحسابات الجاهز غير صالح")
    for (const row of next) { ordered.push(row); done.add(accountCode(row.code)) }
  }
  return ordered
}

const templateCode = (defaultType: string) => accountCode(accountTemplate().find((row) => String(row.default_type || "").trim() === defaultType)?.code)

async function accountIds(codes: string[]): Promise<Record<string, number>> {
  const rows = await sql`SELECT id, TRIM(code) AS code FROM account_tbl WHERE TRIM(code) = ANY(${codes}::text[]) AND COALESCE(status, 1) <> 3`
  const found = Object.fromEntries((rows as any[]).map((row) => [String(row.code), Number(row.id)]))
  const missing = codes.filter((code) => !found[code])
  if (missing.length) throw new Error(`حسابات غير موجودة: ${missing.join("، ")}`)
  return found
}

async function itemResolver(context: Context, table: "balance_sheet_assets_items" | "balance_sheet_liabilities_items" | "income_statement_items", handler: unknown) {
  const cache = new Map<string, number>()
  return async (raw: unknown): Promise<number | null> => {
    const name = String(raw ?? "").trim()
    if (!name || ["0", "none", "عدم الاظهار", "عدم الإظهار"].includes(name)) return null
    if (!cache.has(name)) {
      const read = async () => (await sql.unsafe(`SELECT id FROM ${table} WHERE LOWER(name) = LOWER($1) LIMIT 1`, [name]).catch(() => []))[0]
      const existing = (await read()) || (await call(context, handler, { name, status: 1 }))
      cache.set(name, Number(existing.id))
    }
    return cache.get(name)!
  }
}

const one = async (rows: Promise<any[]> | any, message: string): Promise<number> => {
  const id = Number((await rows)[0]?.id)
  if (!(id > 0)) throw new Error(message)
  return id
}
const baseCurrencyId = () => one(sql`SELECT id FROM currency ORDER BY id LIMIT 1`, "العملة غير موجودة")
const warehouseId = () => one(sql`SELECT id FROM warehouses WHERE COALESCE(status, 1) <> 3 ORDER BY id LIMIT 1`, "المستودع غير موجود")
const bookId = () => one(sql`SELECT id FROM voucher_books_tbl ORDER BY id LIMIT 1`, "دفتر السندات غير موجود")

async function basics(context: Context) {
  // جداول السندات قبل حفظ الإعدادات: حفظها يركّب حارس فترة العمل على جدول السندات
  await ensureSalesTables()
  await ensureReceiptTables()
  if (!(await sql`SELECT id FROM currency LIMIT 1`).length) {
    await call(context, createCurrency, { currency_code: "ILS", currency_name: "شيكل", buy_rate: 1, sell_rate: 1, exchange_rate: 1, is_active: true, currency_symbol: "₪", sub_currency_name: "أغورة", fraction_digits: 2 })
  }
  // اسم الشركة يظهر في القائمة وكل المطبوعات، فعلامة «بيانات تجريبية» فيه تظهر في كل مكان
  await call(context, saveSettings, { company_name: `${context.state.company_name} - بيانات تجريبية`, tax_rate: VAT_PERCENT }, "PUT")
}

async function accounts(context: Context, chunk: number) {
  const currencyId = await baseCurrencyId()
  const asset = await itemResolver(context, "balance_sheet_assets_items", createAssetItem)
  const liability = await itemResolver(context, "balance_sheet_liabilities_items", createLiabilityItem)
  const income = await itemResolver(context, "income_statement_items", createIncomeItem)
  const existing = new Set((await sql`SELECT TRIM(code) AS code FROM account_tbl`).map((row: any) => String(row.code)))
  for (const row of accountTemplate().slice(chunk * ACCOUNT_CHUNK, (chunk + 1) * ACCOUNT_CHUNK)) {
    const code = accountCode(row.code)
    if (existing.has(code)) continue
    const father = row.father ? accountCode(row.father) : null
    await call(context, createAccount, {
      code, name: String(row.name).trim(), name_lang2: String(row.name_lang2 || row.name).trim(), type: 1, parent_code: father, father_id: null, level_no: father ? 2 : 1,
      finanical_list_id: Number(row.financial_list) || 1,
      finanical_list_assests_id: await asset(row.financial_list_assests),
      finanical_list_liabilities_id: await liability(row.financial_list_liabilities),
      finanical_list_income_id: await income(row.financial_list_income),
      currency_id: currencyId, allow_trans_with_diff_curr: 0, iscalc_curr_diff_rates: false, transaction_type: 0, transaction_type_action: 0,
      max_transaction_amount: 0, max_transaction_amount_action: 0, max_balance_amount: 0, status: "نشط",
    })
  }
}

async function defaultAccounts(context: Context) {
  const types: Record<string, string> = {
    default_customer_parent_account: "حساب الذمم المدينة", default_supplier_parent_account: "حساب الذمم الدائنة",
    default_sales_tax_account: "حساب ضريبة المبيعات", default_purchase_tax_account: "حساب ضريبة المشتريات",
    default_currency_transfer_account: "حساب تحويلات عملة", default_earned_discount_account: "حساب الخصم المكتسب",
    default_exchange_gain_loss_account: "حساب فرق العملة", default_salesman_parent_account: "حساب اب المندوبين",
    default_customer_subscription_account: "حساب المشتركين", default_new_employee_account: "حساب الموظفين",
    default_allowed_discount_account: "حساب الخصم المسموح به", default_selling_account_id: "حساب المبيعات", default_purchase_account_id: "حساب المشتريات",
    default_selling_returns_account_id: "حساب مردود المبيعات", default_purchase_returns_account_id: "حساب مردود المشتريات",
    default_stock_end_account_id: "حساب بضاعة اخر المدة", default_stock_start_account_id: "حساب بضاعة أول المدة",
  }
  const cash = { cash: templateCode("حساب الصندوق"), incoming: templateCode("حساب الشيكات الواردة"), returned: templateCode("حساب الشيكات الراجعة"), card: templateCode("حساب البطاقات") }
  const codes = Object.fromEntries(Object.entries(types).map(([key, type]) => [key, templateCode(type)]))
  const ids = await accountIds([...new Set([...Object.values(codes), ...Object.values(cash)])])
  await call(context, saveSettings, Object.fromEntries(Object.entries(codes).map(([key, code]) => [key, ids[code]])), "PUT")
  await call(context, saveUserAccounts, {
    user_id: context.userId, branch_id: context.branchId,
    rows: [{ currency_id: await baseCurrencyId(), cash_account_id: ids[cash.cash], incoming_checks_account_id: ids[cash.incoming], returned_checks_account_id: ids[cash.returned], card_account_id: ids[cash.card] }],
  })
}

async function partiesAndGroups(context: Context) {
  for (const unit of ["حبة", "كرتونة"]) await call(context, createUnit, { unit_name: unit, reuse_existing: true })
  for (const group of DEMO_GROUPS) await call(context, createGroup, { group_name: group, reuse_existing: true })
  const parties = [...DEMO_CUSTOMERS.map((name) => ({ name, type: 1 })), ...DEMO_SUPPLIERS.map(({ name }) => ({ name, type: 2 }))]
  const existing = new Set((await sql`SELECT name FROM customers`.catch(() => [])).map((row: any) => String(row.name)))
  for (const party of parties) {
    if (!existing.has(party.name)) await call(context, createCustomer, { customer_name: party.name, type: party.type, status: "نشط", registration_date: addDays(context.state.end_date, -DEMO_DAYS) })
  }
}

async function unitIds() {
  const rows = await sql`SELECT id, TRIM(unit_name) AS name FROM units WHERE TRIM(unit_name) = ANY(${["حبة", "كرتونة"]}::text[])`
  const byName = Object.fromEntries((rows as any[]).map((row) => [row.name, Number(row.id)]))
  return { piece: byName["حبة"], carton: byName["كرتونة"] }
}

async function products(context: Context, chunk: number) {
  const [currencyId, storeId, units] = [await baseCurrencyId(), await warehouseId(), await unitIds()]
  const priceCategory = await one(sql`SELECT id FROM pricecategory WHERE COALESCE(status, 1) <> 3 ORDER BY id LIMIT 1`, "فئة السعر غير موجودة")
  const groups = Object.fromEntries((await sql`SELECT id, group_name FROM item_groups`).map((row: any) => [String(row.group_name), Number(row.id)]))
  const settingCodes = { selling: templateCode("حساب المبيعات"), purchase: templateCode("حساب المشتريات"), sellingReturn: templateCode("حساب مردود المبيعات"), purchaseReturn: templateCode("حساب مردود المشتريات"), end: templateCode("حساب بضاعة اخر المدة"), start: templateCode("حساب بضاعة أول المدة") }
  const ids = await accountIds(Object.values(settingCodes))
  const existing = new Set((await sql`SELECT product_code FROM products`).map((row: any) => String(row.product_code).trim()))
  for (const product of DEMO_PRODUCTS.slice(chunk * PRODUCT_CHUNK, (chunk + 1) * PRODUCT_CHUNK)) {
    if (existing.has(product.code)) continue
    await call(context, createProduct, {
      id: 0, product_code: product.code, product_name: product.name, category_id: groups[product.group], main_stock_id: storeId, default_store: storeId,
      currency_id: currencyId, last_purchase_price: product.cost, status: 1, type: 1, product_type: 1, tax_rate: VAT_PERCENT, expiry_tracking: product.expiryDays > 0, batch_tracking: false, serial_tracking: false,
      selling_account_id: ids[settingCodes.selling], purchase_account_id: ids[settingCodes.purchase], selling_returns_account_id: ids[settingCodes.sellingReturn],
      purchase_returns_account_id: ids[settingCodes.purchaseReturn], stock_end_account_id: ids[settingCodes.end], stock_start_account_id: ids[settingCodes.start],
      units: [
        { unit_id: units.piece, to_main_qnty: 1, barcode_list: [product.barcode], is_stock_count_unit: true, is_purchase_unit: false, is_report_unit: true },
        { unit_id: units.carton, to_main_qnty: product.pack, barcode_list: [], is_stock_count_unit: false, is_purchase_unit: true, is_report_unit: false },
      ],
      prices: [
        { price_category_id: priceCategory, unit_id: units.piece, price: product.price, currency_id: currencyId },
        { price_category_id: priceCategory, unit_id: units.carton, price: Math.round(product.price * product.pack * 0.95), currency_id: currencyId },
      ],
      stores: [{ store_id: storeId, min_quantity: product.pack, reorder_quantity: product.pack * 2, max_quantity: product.pack * 6 }],
    })
  }
}

async function cashierAndOffers(context: Context) {
  const currencyId = await baseCurrencyId()
  const ids = await accountIds([templateCode("حساب الصندوق"), templateCode("حساب البطاقات"), templateCode("حساب ضريبة المبيعات")])
  const { points } = await posPointsCount()
  if (!points) {
    await call(context, createPosPoint, {
      name: "كاشير 1", branch_id: context.branchId, main_warehouse_id: await warehouseId(), currency_id: currencyId, sales_book_id: await bookId(), return_book_id: await bookId(),
      price_category_id: await one(sql`SELECT id FROM pricecategory WHERE COALESCE(status, 1) <> 3 ORDER BY id LIMIT 1`, "فئة السعر غير موجودة"),
      cash_account_id: ids[templateCode("حساب الصندوق")], card_account_id: ids[templateCode("حساب البطاقات")], tax_account_id: ids[templateCode("حساب ضريبة المبيعات")],
      users: [{ user_id: context.userId, is_default: true }],
    })
  }
  const productIds = await demoProductIds()
  const byName = (name: string) => productIds.get(DEMO_PRODUCTS.find((product) => product.name === name)!.code)!
  const { piece } = await unitIds()
  const dates = { start_date: context.state.end_date, end_date: addDays(context.state.end_date, 30) }
  const offers = [
    { code: "DEMO1", name: "اشتر 2 واحصل على 1 مجاناً: كولا علبة", promo_type: 3, items: [{ product_id: byName("كولا علبة 330 مل"), unit_id: piece, buy_quantity: 2, get_quantity: 1, get_unit_id: piece }] },
    { code: "DEMO2", name: "خصم 10% على مستلزمات القهوة", promo_type: 2, items: ["قهوة مطحونة 250 غم", "قهوة مطحونة بالهيل 250 غم", "مبيض قهوة 400 غم"].map((name) => ({ product_id: byName(name), unit_id: piece, discount_percent: 10 })) },
  ]
  for (const offer of offers) {
    const saved = await sql`SELECT id FROM promotions_tbl WHERE code = ${offer.code}`.catch(() => [])
    if (!saved.length) await call(context, createPromotion, { ...offer, ...dates, status: 1, all_customers: true })
  }
  await call(context, saveLoyalty, { settings: { enabled: true, program_name: "النقاط الذهبية", earn_amount: 10, earn_points: 1, point_value: 0.1, min_redeem_points: 50 } })
}

async function posPointsCount() {
  const rows = await sql`SELECT COUNT(*)::int AS points FROM pos_points_tbl`.catch(() => [])
  return { points: Number(rows[0]?.points || 0) }
}

async function demoProductIds() {
  const rows = await sql`SELECT id, TRIM(product_code) AS code FROM products WHERE product_code LIKE 'SM%'`
  return new Map<string, number>((rows as any[]).map((row) => [String(row.code), Number(row.id)]))
}

async function transactions(context: Context, day: number) {
  await ensureSalesTables()
  await ensureReceiptTables()
  const planned = buildSupermarketPlan(context.state.end_date)[day]
  const saved = new Set((await sql`SELECT manual_voucher FROM voucher_header_tbl WHERE manual_voucher = ANY(${planned.map((voucher) => voucher.key)}::text[])`).map((row: any) => String(row.manual_voucher)))
  const [currencyId, storeId, book, units, productIds] = [await baseCurrencyId(), await warehouseId(), await bookId(), await unitIds(), await demoProductIds()]
  const codes = {
    cash: templateCode("حساب الصندوق"), selling: templateCode("حساب المبيعات"), purchase: templateCode("حساب المشتريات"), sellingReturn: templateCode("حساب مردود المبيعات"),
    salesTax: templateCode("حساب ضريبة المبيعات"), purchaseTax: templateCode("حساب ضريبة المشتريات"), capital: "2201000000",
  }
  const ids = await accountIds([...new Set([...Object.values(codes), ...planned.flatMap((voucher) => (voucher.kind === "expense" ? [voucher.account] : []))])])
  const parties = new Map<string, number>((await sql`SELECT name, account_id FROM customers`).map((row: any) => [String(row.name), Number(row.account_id)]))
  const partyAccount = (name: string) => {
    const id = parties.get(name)
    if (!id) throw new Error(`الحساب غير موجود: ${name}`)
    return id
  }
  const url = context.request.url
  const items = (lines: PlannedLine[], accountId: number) => lines.map((line) => ({
    product_id: productIds.get(line.product.code), product_name: line.product.name, unit_id: units.piece, quantity: line.quantity, unit_price: line.price,
    store_id: storeId, account_id: accountId, barcode: line.product.barcode, expiry_date: line.expiry, discount_percent: 0,
  }))
  const invoice = async (voucher: PlannedVoucher & { lines: PlannedLine[] }, vchType: number, itemAccount: number, taxAccount: number, party: { account_id: number | null; customer_name: string }) =>
    call(context, createSalesVoucher, {
      vch_type: vchType, vch_code: await generateSalesVoucherCode(url, vchType, book, context.branchId), vch_date: voucher.date, vch_book_id: book, branch_id: context.branchId,
      currency_id: currencyId, rate: 1, ...party, cash_account_id: party.account_id ? null : ids[codes.cash], to_store_id: storeId, tax_account_id: taxAccount, vat_percent: VAT_PERCENT,
      discount_type: "amount", discount_value: 0, manual_voucher: voucher.key, status: 2, insert_user: Number(context.userId), items: items(voucher.lines, itemAccount),
    })
  const cashVoucher = async (vchType: number, voucher: { key: string; date: string; amount: number }, accountId: number, party: { account_id: number | null; customer_name: string }, note: string) => {
    const { prefix, startNumber } = await getVoucherNumberSettings(url, vchType)
    const bookName = await resolveVoucherBookName(book, context.branchId)
    return call(context, createReceipt, {
      vch_type: vchType, vch_code: buildVoucherCode(prefix, bookName, await nextVoucherSequence(vchType, `${prefix}${bookName}`, startNumber)), vch_date: voucher.date, vch_book_id: book,
      branch_id: context.branchId, currency_id: currencyId, rate: 1, ...party, to_account_id: accountId, amount: voucher.amount, cash_amount: voucher.amount, cash_account_id: ids[codes.cash],
      journal: [{ account_id: accountId, amount: voucher.amount, note }], manual_voucher: voucher.key, note, status: 2, insert_user: Number(context.userId),
    })
  }

  for (const voucher of planned) {
    if (saved.has(voucher.key)) continue
    // السند كاملاً أو لا شيء: انقطاع أثناء حفظه لا يترك رأساً بلا أصناف أو قيد
    await withTenantTransaction(async () => {
      switch (voucher.kind) {
        case "purchase": {
          const { name } = DEMO_SUPPLIERS[voucher.supplier]
          return invoice(voucher, PURCHASE_INVOICE_VCH_TYPE, ids[codes.purchase], ids[codes.purchaseTax], { account_id: partyAccount(name), customer_name: name })
        }
        case "sale": {
          const name = voucher.customer === null ? null : DEMO_CUSTOMERS[voucher.customer]
          return invoice(voucher, SALES_INVOICE_VCH_TYPE, ids[codes.selling], ids[codes.salesTax], { account_id: name ? partyAccount(name) : null, customer_name: name || "زبون نقدي" })
        }
        case "return":
          return invoice(voucher, RETURN_SELL_VCH_TYPE, ids[codes.sellingReturn], ids[codes.salesTax], { account_id: null, customer_name: "زبون نقدي" })
        case "receipt": {
          const name = DEMO_CUSTOMERS[voucher.customer]
          return cashVoucher(RECEIPT_VCH_TYPE, voucher, partyAccount(name), { account_id: partyAccount(name), customer_name: name }, "دفعة على الحساب")
        }
        case "supplier_payment": {
          const { name } = DEMO_SUPPLIERS[voucher.supplier]
          return cashVoucher(PAYMENT_VCH_TYPE, voucher, partyAccount(name), { account_id: partyAccount(name), customer_name: name }, "دفعة للمورد")
        }
        case "capital":
          return cashVoucher(RECEIPT_VCH_TYPE, voucher, ids[codes.capital], { account_id: null, customer_name: "صاحب المحل" }, "رأس المال الافتتاحي")
        case "expense":
          return cashVoucher(PAYMENT_VCH_TYPE, voucher, ids[voucher.account], { account_id: null, customer_name: voucher.title }, voucher.title)
      }
    })
  }
}

async function complete(context: Context) {
  // البداية السريعة لا تُعرض لشركة جاهزة البيانات
  await call(context, saveOnboarding, { current_step: 8, wizard_version: 2, completed: true })
}

export const supermarketSteps: Step[] = [
  { title: "العملة وبيانات الشركة", run: basics },
  ...Array.from({ length: Math.ceil(accountTemplateSize() / ACCOUNT_CHUNK) }, (_, chunk) => ({ title: "دليل الحسابات", run: (context: Context) => accounts(context, chunk) })),
  { title: "الحسابات الافتراضية", run: defaultAccounts },
  { title: "العملاء والموردون", run: partiesAndGroups },
  ...Array.from({ length: Math.ceil(DEMO_PRODUCTS.length / PRODUCT_CHUNK) }, (_, chunk) => ({ title: "الأصناف", run: (context: Context) => products(context, chunk) })),
  { title: "الكاشير والعروض", run: cashierAndOffers },
  ...Array.from({ length: DEMO_DAYS }, (_, day) => ({ title: "المشتريات والمبيعات", run: (context: Context) => transactions(context, day) })),
  { title: "اللمسات الأخيرة", run: complete },
]

function accountTemplateSize() {
  return accountTemplate().length
}
