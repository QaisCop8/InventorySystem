import { POST as createProduct } from "@/app/api/inventory/products/route"
import { POST as createPosPoint } from "@/app/api/pos/points/route"
import { POST as createPromotion } from "@/app/api/promotions/route"
import { POST as saveLoyalty } from "@/app/api/loyalty/settings/route"
import sql from "@/lib/database"
import { accountIds, baseCurrencyId, baseSteps, bookId, call, complete, groupIdsByName, itemAccounts, priceCategoryId, productIdsByCode, saveCardType, saveParties, saveUnitsAndGroups, saveVouchers, templateCode, unitIdsByName, VAT_PERCENT, walkInAccountId, warehouseId, type Context, type Step } from "./common"
import { DEMO_CUSTOMERS, DEMO_GROUPS, DEMO_PRODUCTS, DEMO_SUPPLIERS } from "./supermarket-data"
import { addDays, buildSupermarketPlan, DEMO_DAYS } from "./supermarket-plan"

// السوبرماركت التجريبي: الأصناف والكاشير والعروض وخطة 30 يوماً — الباقي مشترك (common.ts)
const PRODUCT_CHUNK = 15

async function partiesAndGroups(context: Context) {
  await saveUnitsAndGroups(context, ["حبة", "كرتونة"], DEMO_GROUPS)
  await saveParties(context, DEMO_CUSTOMERS, DEMO_SUPPLIERS.map(({ name }) => name))
}

async function unitIds() {
  const units = await unitIdsByName()
  return { piece: units["حبة"], carton: units["كرتونة"] }
}

async function products(context: Context, chunk: number) {
  const [currencyId, storeId, units] = [await baseCurrencyId(), await warehouseId(), await unitIds()]
  const priceCategory = await priceCategoryId()
  const groups = await groupIdsByName()
  const itemAccountIds = await itemAccounts()
  const existing = new Set((await sql`SELECT product_code FROM products`).map((row: any) => String(row.product_code).trim()))
  for (const product of DEMO_PRODUCTS.slice(chunk * PRODUCT_CHUNK, (chunk + 1) * PRODUCT_CHUNK)) {
    if (existing.has(product.code)) continue
    await call(context, createProduct, {
      id: 0, product_code: product.code, product_name: product.name, category_id: groups[product.group], main_stock_id: storeId, default_store: storeId,
      currency_id: currencyId, last_purchase_price: product.cost, status: 1, type: 1, product_type: 1, tax_rate: VAT_PERCENT, expiry_tracking: product.expiryDays > 0, batch_tracking: false, serial_tracking: false,
      ...itemAccountIds,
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
  await saveCardType(context)
  const { points } = await posPointsCount()
  if (!points) {
    await call(context, createPosPoint, {
      name: "كاشير 1", branch_id: context.branchId, main_warehouse_id: await warehouseId(), currency_id: currencyId, sales_book_id: await bookId(), return_book_id: await bookId(),
      price_category_id: await priceCategoryId(),
      walk_in_account_id: await walkInAccountId(context), cash_account_id: ids[templateCode("حساب الصندوق")], card_account_id: ids[templateCode("حساب البطاقات")], tax_account_id: ids[templateCode("حساب ضريبة المبيعات")],
      users: [{ user_id: context.userId, is_default: true }],
    })
  }
  const productIds = await productIdsByCode()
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

export const supermarketSteps: Step[] = [
  ...baseSteps,
  { title: "العملاء والموردون", run: partiesAndGroups },
  ...Array.from({ length: Math.ceil(DEMO_PRODUCTS.length / PRODUCT_CHUNK) }, (_, chunk) => ({ title: "الأصناف", run: (context: Context) => products(context, chunk) })),
  { title: "الكاشير والعروض", run: cashierAndOffers },
  ...Array.from({ length: DEMO_DAYS }, (_, day) => ({
    title: "المشتريات والمبيعات",
    run: (context: Context) => saveVouchers(context, buildSupermarketPlan(context.state.end_date)[day], { customers: DEMO_CUSTOMERS, suppliers: DEMO_SUPPLIERS.map(({ name }) => name), owner: "صاحب المحل" }),
  })),
  { title: "اللمسات الأخيرة", run: complete },
]
