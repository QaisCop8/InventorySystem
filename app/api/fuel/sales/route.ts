import { NextResponse, type NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { filterAccessibleAccounts } from "@/lib/account-access"
import { activeRules, computePromotions, ensurePromotionTables } from "@/lib/promotions"
import { SALES_INVOICE_VCH_TYPE } from "@/app/api/sales-vouchers/_lib"
import { cancelFuelSaleInvoice, ensureFuelTables, FUEL_READING_STATUS, FUEL_SALE_TYPES, FuelError, fuelAutoSettings, fuelErrorStatus, invoiceFuelSale, loadReading } from "@/lib/fuel"

// مبيعات المحروقات على قراءة مفتوحة (الشامل Cobons: «المبيعات النقديه / الذمم / فحص عداد»):
//  ذمم: زبون إجباري + رقم كوبون يدوي اختياري + سيارة الزبون/السائق، نقدي: اسم اختياري، فحص عداد: كمية تعود للخزان.
//  العداد اختياري — بلا عداد = «مبيعات خارج العداد» (تُفوتر كاملة، لا تُطرح من قراءة عداد).
// GET ?cars=1&account_id=   سيارات الزبون

const COUPON_PATTERN = /^C[A-Z0-9]{9}$/
const id = (value: unknown) => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null }
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max)
const fail = (error: unknown, fallback: string) => {
  if (!(error instanceof FuelError)) console.error("fuel sales", error)
  return NextResponse.json({ error: error instanceof Error ? error.message : fallback }, { status: fuelErrorStatus(error) })
}

export async function GET(request: NextRequest) {
  try {
    await ensureFuelTables()
    const auth = await authorizeTransaction(request, "fuel_sale", "view")
    if (!auth.ok) return auth.response
    const params = request.nextUrl.searchParams
    // اقتراح رقم الكوبون التالي (C + 9 أرقام) لنموذج سند جديد — يبقى قابلاً للتعديل ويُتحقق منه عند الحفظ
    if (params.get("next-coupon") === "1") {
      const row = ((await sql`SELECT COALESCE(MAX(SUBSTRING(coupon_no FROM 2)::bigint), 0) + 1 AS next FROM fuel_sales_tbl WHERE coupon_no ~ '^C[0-9]{9}$'`) as any[])[0]
      return NextResponse.json({ coupon_no: "C" + String(Number(row?.next) || 1).padStart(9, "0") })
    }
    // سعر الصنف حسب فئة سعر الزبون (customers.pricecategory للحساب، كالكاشير ⇐ product_prices بالوحدة الرئيسية) — null إن لم يُعرَّف
    if (params.get("customer-price") === "1") {
      const accountId = id(params.get("account_id")), productId = id(params.get("product_id"))
      if (!accountId || !productId) return NextResponse.json({ price: null })
      // الأولوية: 1) عرض «سعر خاص/خصم» فعّال للزبون والصنف (العروض والأسعار الخاصة، كفاتورة المبيعات)
      //           2) سعر فئة سعر الزبون  3) لا شيء ⇐ الشاشة تبقي سعر الصنف (المحطة أو فئته الأولى)
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(params.get("date") || "")) ? String(params.get("date")) : new Date().toISOString().slice(0, 10)
      const product = ((await sql`SELECT measurment_unit FROM products WHERE id = ${productId}`) as any[])[0]
      const row = ((await sql`
        WITH cat AS (SELECT c.pricecategory::int AS id FROM customers c WHERE c.account_id = ${accountId} AND COALESCE(c.isdeleted, false) = false AND c.pricecategory IS NOT NULL ORDER BY c.id DESC LIMIT 1)
        SELECT pp.price::float AS price, pc.name AS category_name
        FROM cat JOIN product_prices pp ON pp.price_category_id = cat.id AND pp.product_id = ${productId}
        JOIN products p ON p.id = pp.product_id LEFT JOIN pricecategory pc ON pc.id = cat.id
        LEFT JOIN product_units pu ON pu.product_id = pp.product_id AND pu.unit_id = pp.unit_id
        ORDER BY (pp.unit_id = p.measurment_unit) DESC, (COALESCE(pu.to_main_qnty, 1) = 1) DESC, pp.id LIMIT 1`) as any[])[0]
      const categoryPrice = row && Number(row.price) > 0 ? Number(row.price) : null
      await ensurePromotionTables()
      const rules = await activeRules({ accountId, date, branchId: id(params.get("branch_id")), vchType: SALES_INVOICE_VCH_TYPE, productIds: [productId] })
      if (rules.length) {
        // الكمية 0: عروض «حد أدنى للكمية» لا تُطبَّق هنا (الكمية تُدخل بعد اختيار الزبون)
        // وحدة البيع: وحدة الصنف الأساسية من وحداته (product_units بعلاقة 1) — measurment_unit قد لا تكون من وحداته
        // بعد ترحيل الشامل فلا يطابق عرضاً مُعرَّفاً على الوحدة (ربطة). صنف بوحدة واحدة ⇐ أي وحدة في العرض تطابق.
        const units = (await sql`
          SELECT pu.unit_id FROM product_units pu JOIN products p ON p.id = pu.product_id WHERE pu.product_id = ${productId}
          ORDER BY (COALESCE(pu.to_main_qnty, 1) = 1) DESC, (pu.unit_id = p.measurment_unit) DESC, pu.id`) as any[]
        const unitId = units.length > 1 ? Number(units[0].unit_id) || Number(product?.measurment_unit) || null : null
        const promo = computePromotions([{ key: "x", product_id: productId, unit_id: unitId, quantity: Math.max(0, Number(params.get("quantity")) || 0) }], rules, { voucherCurrencyId: null, baseCurrencyId: null }).lines[0]
        const name = promo?.promotions?.[0]?.name || ""
        if (promo?.special_price != null && promo.special_price > 0) return NextResponse.json({ price: promo.special_price, source: "promotion", label: name })
        // خصم لفترة: نسبة من سعر فئة الزبون، وإلا من سعر الصنف المعروض (base_price)
        const base = categoryPrice || Number(params.get("base_price")) || 0
        if (promo?.discount_percent && base > 0) return NextResponse.json({ price: Math.round(base * (1 - promo.discount_percent / 100) * 10000) / 10000, source: "promotion", label: `${name} (${promo.discount_percent}%)` })
      }
      return NextResponse.json(categoryPrice ? { price: categoryPrice, source: "category", label: row.category_name || null } : { price: null })
    }
    if (params.get("cars") === "1") {
      const accountId = id(params.get("account_id"))
      const rows = await sql`
        SELECT car.id, car.car_no, car.car_type, car.driver, car.product_id, car.account_id, a.name AS account_name
        FROM fuel_customer_cars_tbl car JOIN account_tbl a ON a.id = car.account_id
        WHERE car.is_active AND (${accountId || 0} = 0 OR car.account_id = ${accountId || 0})
        ORDER BY car.car_no LIMIT 2000`
      return NextResponse.json(await filterAccessibleAccounts(request, rows as any[], "account_id"))
    }
    const readingId = id(params.get("reading_id"))
    if (!readingId) throw new FuelError("القراءة مطلوبة")
    const reading = await loadReading(readingId)
    if (!reading) throw new FuelError("القراءة غير موجودة", 404)
    return NextResponse.json(reading)
  } catch (error) { return fail(error, "تعذر تحميل المبيعات") }
}

async function save(request: NextRequest, update: boolean) {
  const data = await request.json().catch(() => ({}))
  const readingId = id(data.reading_id)
  if (!readingId) throw new FuelError("اختر القراءة")
  return withTenantTransaction(async () => {
    const reading = ((await sql`SELECT r.*, to_char(r.reading_date, 'YYYY-MM-DD') AS reading_day, s.warehouse_id AS station_warehouse_id FROM fuel_readings_tbl r JOIN fuel_stations_tbl s ON s.id = r.station_id WHERE r.id = ${readingId} FOR UPDATE OF r`) as any[])[0]
    if (!reading) throw new FuelError("القراءة غير موجودة", 404)
    const auth = await authorizeTransaction(request, "fuel_sale", update ? "update" : "create", Number(reading.branch_id))
    if (!auth.ok) return auth.response
    const isShift = reading.is_shift === true
    if (Number(reading.status) !== FUEL_READING_STATUS.OPEN || (isShift && reading.closed_at)) throw new FuelError(isShift ? "الشفت مغلق — لا يمكن إضافة أو تعديل كوبوناته (افتح شفتاً جديداً)" : "القراءة معتمدة — لا يمكن تعديل مبيعاتها (ألغِ الاعتماد أولاً)")
    const saleType = Number(data.sale_type)
    if (![FUEL_SALE_TYPES.CREDIT, FUEL_SALE_TYPES.CASH, FUEL_SALE_TYPES.CHECK].includes(saleType as any)) throw new FuelError("نوع السند غير صالح")

    const counterId = id(data.counter_id)
    let counterLimit: number | null = null
    let productId = id(data.product_id)
    let warehouseId = Number(reading.station_warehouse_id)
    if (counterId) {
      const line = ((await sql`SELECT product_id, warehouse_id, quantity, current_reading FROM fuel_reading_lines_tbl WHERE reading_id = ${readingId} AND counter_id = ${counterId}`) as any[])[0]
      if (!line) throw new FuelError("العداد غير موجود في هذه القراءة")
      productId = Number(line.product_id); warehouseId = Number(line.warehouse_id)
      // الشفت المفتوح: القراءة الختامية تُدخل عند الإغلاق (يُتحقق هناك أن الكوبونات لا تتجاوز كمية العداد)
      if (!isShift) {
        if (line.current_reading === null || line.current_reading === undefined) throw new FuelError("أدخل القراءة الحالية لهذا العداد في «قراءات العدادات» أولاً — المبيعات لا تتجاوز كمية القراءة")
        counterLimit = Number(line.quantity || 0)
      }
    } else if (saleType === FUEL_SALE_TYPES.CHECK) {
      throw new FuelError("فحص العداد يحتاج عداداً")
    } else if (!update) {
      // «خارج العداد» أُلغي للكوبونات الجديدة — القديمة المحفوظة بلا عداد تبقى قابلة للتعديل
      throw new FuelError("اختر العداد")
    }
    if (!productId) throw new FuelError("الصنف مطلوب (أو اختر العداد)")

    const accountId = id(data.account_id)
    if (saleType === FUEL_SALE_TYPES.CREDIT) {
      if (!accountId) throw new FuelError("مبيعات الذمم تحتاج زبوناً")
      const account = ((await sql`SELECT id, name FROM account_tbl WHERE id = ${accountId} AND COALESCE(status, 1) <> 3`) as any[])[0]
      if (!account) throw new FuelError("الزبون غير صالح")
      if (!(await filterAccessibleAccounts(request, [account], "id", reading.branch_id)).length) throw new FuelError("لا توجد لديك صلاحية على حساب هذا الزبون", 403)
    }
    const quantity = Number(data.quantity)
    if (!(quantity > 0)) throw new FuelError("الكمية يجب أن تكون أكبر من صفر")
    // مجموع مبيعات العداد في القراءة (ذمم + نقدي + فحص عداد) لا يتجاوز كمية قراءته
    if (counterId && counterLimit !== null) {
      const used = Number(((await sql`SELECT COALESCE(SUM(quantity), 0) AS used FROM fuel_sales_tbl WHERE reading_id = ${readingId} AND counter_id = ${counterId} AND id <> ${update ? id(data.id) || 0 : 0}`) as any[])[0]?.used || 0)
      const available = Math.round((counterLimit - used) * 1000) / 1000
      if (quantity > available + 0.0005) throw new FuelError(`الكمية تتجاوز قراءة العداد — كمية العداد ${counterLimit}، المسجّل عليه ${used}، المتاح ${Math.max(0, available)}`)
    }
    // السعر = سعر صنف العداد الحالي في المحطة («أصناف المحروقات») — النقدي وفحص العداد به حتماً؛
    // الذمم قد يختلف (فئة سعر الزبون أو تعديل يدوي) ويبقى سعر المحطة «السعر النقدي» للمقارنة
    // سعر المحطة، وإن كان صفراً فسعر الصنف الافتراضي (فئة السعر 1 بالوحدة الرئيسية)
    const stationItem = ((await sql`SELECT price FROM fuel_item_prices_v WHERE station_id = ${Number(reading.station_id)} AND product_id = ${productId} AND is_active LIMIT 1`) as any[])[0]
    const counterLine = counterId ? ((await sql`SELECT price FROM fuel_reading_lines_tbl WHERE reading_id = ${readingId} AND counter_id = ${counterId}`) as any[])[0] : null
    const listPrice = Math.max(0, Number(stationItem?.price) || Number(counterLine?.price) || Number(data.list_price) || 0)
    if (!(listPrice > 0) && saleType !== FUEL_SALE_TYPES.CREDIT) throw new FuelError("لا يوجد سعر لصنف العداد في هذه المحطة — عرّفه من «أصناف المحروقات»")
    const price = saleType === FUEL_SALE_TYPES.CREDIT ? Math.max(0, Number(data.price ?? listPrice) || 0) : listPrice
    if (!(price > 0)) throw new FuelError("السعر مطلوب")
    const amount = Math.round(quantity * price * 10000) / 10000
    const carId = id(data.car_id)
    let car: any = null
    if (carId) {
      car = ((await sql`SELECT * FROM fuel_customer_cars_tbl WHERE id = ${carId}`) as any[])[0]
      if (!car || (accountId && Number(car.account_id) !== accountId)) throw new FuelError("السيارة لا تتبع هذا الزبون")
    }
    // رقم الكوبون تلقائي (C + 9 أرقام) عند الإضافة ولا يتغير؛ السند اليدوي منفصل ولا يتكرر لسندات الذمم
    const manualNo = text(data.manual_no, 30) || null
    if (!manualNo && saleType === FUEL_SALE_TYPES.CASH) throw new FuelError("السند اليدوي مطلوب للمبيعات النقدية")
    if (manualNo && saleType === FUEL_SALE_TYPES.CREDIT) {
      const duplicate = ((await sql`SELECT r.code FROM fuel_sales_tbl f JOIN fuel_readings_tbl r ON r.id = f.reading_id WHERE f.manual_no = ${manualNo} AND f.sale_type = 1 AND r.status <> 3 AND f.id <> ${id(data.id) || 0} LIMIT 1`) as any[])[0]
      if (duplicate) throw new FuelError(`السند اليدوي ${manualNo} مستخدم مسبقاً (قراءة ${duplicate.code})`)
    }
    // رقم الكوبون إجباري يُدخله المستخدم: 10 خانات تبدأ بـC (C + 9 أرقام/حروف) ولا يتكرر في أي قراءة
    const couponNo = text(data.coupon_no, 30).toUpperCase()
    if (!couponNo) throw new FuelError("رقم الكوبون مطلوب")
    if (!COUPON_PATTERN.test(couponNo)) throw new FuelError("رقم الكوبون يجب أن يكون 10 خانات ويبدأ بالحرف C (مثل C000000001)")
    const couponDuplicate = ((await sql`SELECT r.code FROM fuel_sales_tbl f JOIN fuel_readings_tbl r ON r.id = f.reading_id WHERE UPPER(f.coupon_no) = ${couponNo} AND f.id <> ${update ? id(data.id) || 0 : 0} LIMIT 1`) as any[])[0]
    if (couponDuplicate) throw new FuelError(`رقم الكوبون ${couponNo} مستخدم مسبقاً (قراءة ${couponDuplicate.code})`)
    const v = {
      saleType, couponNo, manualNo, date: /^\d{4}-\d{2}-\d{2}$/.test(String(data.sale_date || "")) ? String(data.sale_date) : String(reading.reading_day),
      time: /^\d{2}:\d{2}/.test(String(data.sale_time || "")) ? String(data.sale_time).slice(0, 5) : null,
      counterId, productId, warehouseId, accountId: saleType === FUEL_SALE_TYPES.CREDIT ? accountId : null,
      customerName: text(data.customer_name, 150) || (saleType === FUEL_SALE_TYPES.CASH ? "مبيعات نقدية" : saleType === FUEL_SALE_TYPES.CHECK ? "فحص عداد" : null),
      carId, carNo: text(data.car_no ?? car?.car_no, 30) || null, carType: text(data.car_type ?? car?.car_type, 60) || null, driver: text(data.driver ?? car?.driver, 120) || null,
      quantity, listPrice, price, amount, salesmanId: id(reading.salesman_id), note: text(data.note, 500) || null,
    }
    const saleId = update ? id(data.id) : null
    const rows = saleId
      ? await sql`UPDATE fuel_sales_tbl SET sale_type = ${v.saleType}, coupon_no = ${v.couponNo}, manual_no = ${v.manualNo}, sale_date = ${v.date}::date, sale_time = ${v.time}, counter_id = ${v.counterId},
          product_id = ${v.productId}, warehouse_id = ${v.warehouseId}, account_id = ${v.accountId}, customer_name = ${v.customerName}, car_id = ${v.carId}, car_no = ${v.carNo},
          car_type = ${v.carType}, driver = ${v.driver}, quantity = ${v.quantity}, list_price = ${v.listPrice}, price = ${v.price}, amount = ${v.amount},
          salesman_id = ${v.salesmanId}, note = ${v.note}, updated_at = CURRENT_TIMESTAMP
          WHERE id = ${saleId} AND reading_id = ${readingId} RETURNING id`
      : await sql`INSERT INTO fuel_sales_tbl (reading_id, sale_type, coupon_no, manual_no, sale_date, sale_time, counter_id, product_id, warehouse_id, account_id, customer_name, car_id, car_no, car_type, driver,
          quantity, list_price, price, amount, salesman_id, note, created_by)
          VALUES (${readingId}, ${v.saleType}, ${v.couponNo}, ${v.manualNo}, ${v.date}::date, ${v.time}, ${v.counterId}, ${v.productId}, ${v.warehouseId}, ${v.accountId}, ${v.customerName}, ${v.carId}, ${v.carNo},
          ${v.carType}, ${v.driver}, ${v.quantity}, ${v.listPrice}, ${v.price}, ${v.amount}, ${v.salesmanId}, ${v.note}, ${auth.userId}) RETURNING id`
    if (!(rows as any[]).length) throw new FuelError("السند غير موجود", 404)
    // سيارة جديدة للزبون تُحفظ في ملف سيارات الزبائن (كالشامل: السيارة تُعرَّف من شاشة المبيعات)
    if (v.accountId && v.carNo && !v.carId && data.save_car === true) {
      await sql`INSERT INTO fuel_customer_cars_tbl (account_id, car_no, car_type, driver, product_id) VALUES (${v.accountId}, ${v.carNo}, ${v.carType}, ${v.driver}, ${v.productId}) ON CONFLICT (account_id, car_no) DO NOTHING`
    }
    // كوبون الشفت يُفوتر فوراً (ذمم/نقدي) — التعديل يلغي فاتورته السابقة ويصدر غيرها؛ أي خطأ يلغي حفظ الكوبون
    let invoice: { id: number; vch_code: string } | null = null
    // إعداد «ترحيل الفواتير تلقائياً عند ادخال كوبون» موقوف: لا فاتورة الآن (تُلغى فاتورة سابقة إن عُدّل كوبون مفوتر)
    // ويُفوتر الكوبون عند ترحيل الشفت (postFuelReadings يفوتر غير المفوتر فقط)
    if (isShift) {
      const savedId = Number((rows as any[])[0].id)
      if ((await fuelAutoSettings()).invoiceOnCoupon) invoice = await invoiceFuelSale(request, savedId, auth.userId)
      else if (update) {
        const previous = ((await sql`SELECT voucher_id FROM fuel_sales_tbl WHERE id = ${savedId}`) as any[])[0]
        if (Number(previous?.voucher_id) > 0) await cancelFuelSaleInvoice(request, savedId)
      }
    }
    // saved_id: الكوبون المحفوظ — النافذة تبقى مفتوحة عليه
    return NextResponse.json({ ...(await loadReading(readingId)), saved_invoice: invoice, saved_id: Number((rows as any[])[0].id) })
  })
}

export async function POST(request: NextRequest) {
  try { await ensureFuelTables(); return await save(request, false) } catch (error) { return fail(error, "تعذر حفظ المبيعات") }
}
export async function PUT(request: NextRequest) {
  try { await ensureFuelTables(); return await save(request, true) } catch (error) { return fail(error, "تعذر حفظ المبيعات") }
}
export async function DELETE(request: NextRequest) {
  try {
    await ensureFuelTables()
    const saleId = id(request.nextUrl.searchParams.get("id"))
    const row = ((await sql`SELECT f.reading_id, f.voucher_id, r.status, r.branch_id, r.is_shift, r.closed_at FROM fuel_sales_tbl f JOIN fuel_readings_tbl r ON r.id = f.reading_id WHERE f.id = ${saleId || 0}`) as any[])[0]
    if (!row) throw new FuelError("السند غير موجود", 404)
    const auth = await authorizeTransaction(request, "fuel_sale", "delete", Number(row.branch_id))
    if (!auth.ok) return auth.response
    if (Number(row.status) !== FUEL_READING_STATUS.OPEN || (row.is_shift && row.closed_at)) throw new FuelError(row.is_shift ? "الشفت مغلق — لا يمكن حذف كوبوناته" : "القراءة معتمدة — لا يمكن حذف مبيعاتها")
    // كوبون الشفت المفوتر: تُلغى فاتورته مع الحذف (معاً أو لا شيء)
    return await withTenantTransaction(async () => {
      if (Number(row.voucher_id) > 0) await cancelFuelSaleInvoice(request, saleId!)
      await sql`DELETE FROM fuel_sales_tbl WHERE id = ${saleId}`
      return NextResponse.json(await loadReading(Number(row.reading_id)))
    })
  } catch (error) { return fail(error, "تعذر الحذف") }
}
