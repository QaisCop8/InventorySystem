import { salesTaxRate } from "@/lib/tax-policy"
import { NextRequest } from "next/server"
import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { POST as createSalesVoucher, PUT as updateSalesVoucher } from "@/app/api/sales-vouchers/route"
import { ensureTables as ensureSalesTables, generateSalesVoucherCode, SALES_INVOICE_VCH_TYPE } from "@/app/api/sales-vouchers/_lib"
import { loadStoredSettings } from "@/app/api/settings/system/route"
import { getBaseCurrencyId } from "@/lib/auto-journals"
import { withSystemTransactionPermission } from "@/lib/transaction-permissions"

// ─────────────────────────────────────────────────────────────────────────────────────────────
// نظام ادارة محطات الوقود (محطات الوقود) — منقول من الشامل (CaseStation/CountList/Cars/FuelReadingCount/Cobons/PostInvois*):
//  الملفات: المحطات (فرع + مستودع + صندوق + دفتر فواتير)، أصناف المحروقات لكل محطة بسعرها، العدادات (مضخة/مسدس
//           لصنف ومستودع، حد أعلى لقلب العداد)، سيارات الزبائن (رقم/نوع/سائق لكل زبون ذمم).
//  الحركات: قراءة العدادات (وردية لمحطة: السابقة تلقائياً من آخر قراءة، الحالية، الكمية = الحالية − السابقة أو قلب العداد)،
//           المبيعات على القراءة: ذمم (زبون + سيارة + كوبون) / نقدي / فحص عداد (يعود للخزان، بلا فاتورة).
//  الترحيل: لكل زبون ذمم فاتورة مبيعات معتمدة، وفاتورة نقدية واحدة للمحطة = كمية العداد − الذمم − فحص العداد
//           (الكوبونات النقدية بسعرها والباقي بسعر القراءة). إلغاء الترحيل يلغي الفواتير. المبيعات بلا عداد = خارج العداد.
// ─────────────────────────────────────────────────────────────────────────────────────────────

export const FUEL_SALE_TYPES = { CREDIT: 1, CASH: 2, CHECK: 3 } as const
export const FUEL_SALE_TYPE_NAMES: Record<number, string> = { 1: "ذمم", 2: "نقدي", 3: "فحص عداد" }
export const FUEL_READING_STATUS = { OPEN: 1, POSTED: 2, CANCELLED: 3 } as const

export class FuelError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}
export const fuelErrorStatus = (error: unknown) => (error instanceof FuelError ? error.status : Number((error as any)?.status) || 500)

const round = (value: number, digits = 3) => { const f = 10 ** digits; return Math.round((Number(value) || 0) * f) / f }
const EPS = 0.0005

export async function ensureFuelTables() {
  return runSchemaOnce("lib/fuel.ts#ensureFuelTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS fuel_stations_tbl (
        id SERIAL PRIMARY KEY,
        code VARCHAR(20) NOT NULL UNIQUE,
        name VARCHAR(120) NOT NULL,
        name_en VARCHAR(120),
        branch_id INTEGER NOT NULL,
        warehouse_id INTEGER NOT NULL,
        cash_account_id INTEGER,
        tax_account_id INTEGER,
        cost_center_id INTEGER,
        sales_book_id INTEGER,
        prices_include_vat BOOLEAN NOT NULL DEFAULT TRUE,
        address VARCHAR(200),
        manager VARCHAR(120),
        phone VARCHAR(40),
        fax VARCHAR(40),
        note TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS fuel_station_items_tbl (
        id SERIAL PRIMARY KEY,
        station_id INTEGER NOT NULL REFERENCES fuel_stations_tbl(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL,
        price NUMERIC(18,4) NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (station_id, product_id)
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS fuel_counters_tbl (
        id SERIAL PRIMARY KEY,
        code VARCHAR(20) NOT NULL UNIQUE,
        name VARCHAR(120) NOT NULL,
        station_id INTEGER NOT NULL REFERENCES fuel_stations_tbl(id),
        product_id INTEGER NOT NULL,
        warehouse_id INTEGER,
        pump_no VARCHAR(20),
        nozzle_no VARCHAR(20),
        max_reading NUMERIC(18,3) NOT NULL DEFAULT 0,
        opening_reading NUMERIC(18,3) NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS fuel_customer_cars_tbl (
        id SERIAL PRIMARY KEY,
        account_id INTEGER NOT NULL,
        car_no VARCHAR(30) NOT NULL,
        car_type VARCHAR(60),
        driver VARCHAR(120),
        product_id INTEGER,
        note TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (account_id, car_no)
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS fuel_readings_tbl (
        id SERIAL PRIMARY KEY,
        code VARCHAR(30) NOT NULL UNIQUE,
        station_id INTEGER NOT NULL REFERENCES fuel_stations_tbl(id),
        branch_id INTEGER NOT NULL,
        reading_date DATE NOT NULL,
        period SMALLINT NOT NULL DEFAULT 1,
        from_time TIME,
        to_time TIME,
        note TEXT,
        status SMALLINT NOT NULL DEFAULT 1,
        created_by VARCHAR(50),
        posted_by VARCHAR(50),
        posted_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS fuel_reading_lines_tbl (
        id SERIAL PRIMARY KEY,
        reading_id INTEGER NOT NULL REFERENCES fuel_readings_tbl(id) ON DELETE CASCADE,
        counter_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        warehouse_id INTEGER NOT NULL,
        previous_reading NUMERIC(18,3) NOT NULL DEFAULT 0,
        current_reading NUMERIC(18,3),
        rolled_over BOOLEAN NOT NULL DEFAULT FALSE,
        quantity NUMERIC(18,3) NOT NULL DEFAULT 0,
        price NUMERIC(18,4) NOT NULL DEFAULT 0,
        amount NUMERIC(18,4) NOT NULL DEFAULT 0,
        salesman_id INTEGER,
        sort_order INTEGER NOT NULL DEFAULT 0,
        UNIQUE (reading_id, counter_id)
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS fuel_sales_tbl (
        id SERIAL PRIMARY KEY,
        reading_id INTEGER NOT NULL REFERENCES fuel_readings_tbl(id) ON DELETE CASCADE,
        sale_type SMALLINT NOT NULL CHECK (sale_type IN (1, 2, 3)),
        coupon_no VARCHAR(30),
        sale_date DATE NOT NULL,
        sale_time TIME,
        counter_id INTEGER,
        product_id INTEGER NOT NULL,
        warehouse_id INTEGER NOT NULL,
        account_id INTEGER,
        customer_name VARCHAR(150),
        car_id INTEGER,
        car_no VARCHAR(30),
        car_type VARCHAR(60),
        driver VARCHAR(120),
        quantity NUMERIC(18,3) NOT NULL CHECK (quantity > 0),
        list_price NUMERIC(18,4) NOT NULL DEFAULT 0,
        price NUMERIC(18,4) NOT NULL DEFAULT 0,
        amount NUMERIC(18,4) NOT NULL DEFAULT 0,
        salesman_id INTEGER,
        note TEXT,
        created_by VARCHAR(50),
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS fuel_reading_invoices_tbl (
        id SERIAL PRIMARY KEY,
        reading_id INTEGER NOT NULL REFERENCES fuel_readings_tbl(id) ON DELETE CASCADE,
        voucher_id INTEGER NOT NULL,
        vch_code VARCHAR(40),
        kind VARCHAR(10) NOT NULL,
        account_id INTEGER,
        amount NUMERIC(18,4) NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    await sql`CREATE INDEX IF NOT EXISTS idx_fuel_counters_station ON fuel_counters_tbl(station_id, sort_order)`
    await sql`CREATE INDEX IF NOT EXISTS idx_fuel_readings_station ON fuel_readings_tbl(station_id, reading_date, id)`
    await sql`CREATE INDEX IF NOT EXISTS idx_fuel_reading_lines_counter ON fuel_reading_lines_tbl(counter_id, reading_id)`
    await sql`CREATE INDEX IF NOT EXISTS idx_fuel_sales_reading ON fuel_sales_tbl(reading_id, sale_type)`
    await sql`CREATE INDEX IF NOT EXISTS idx_fuel_sales_account ON fuel_sales_tbl(account_id, sale_date)`
    await sql`CREATE INDEX IF NOT EXISTS idx_fuel_reading_invoices ON fuel_reading_invoices_tbl(reading_id)`
    // 2026-11-29: البائع/المندوب في رأس القراءة (لا لكل عداد) — المبيعات تأخذه منه
    await sql`ALTER TABLE fuel_readings_tbl ADD COLUMN IF NOT EXISTS salesman_id INTEGER`
    await sql`UPDATE fuel_readings_tbl r SET salesman_id = (SELECT l.salesman_id FROM fuel_reading_lines_tbl l WHERE l.reading_id = r.id AND l.salesman_id IS NOT NULL ORDER BY l.sort_order LIMIT 1) WHERE r.salesman_id IS NULL`
    // رقم الكوبون تلقائي (C + 9 أرقام) منفصل عن السند اليدوي (manual_no) — الأرقام اليدوية القديمة تنتقل للسند اليدوي
    await sql`ALTER TABLE fuel_sales_tbl ADD COLUMN IF NOT EXISTS manual_no VARCHAR(30)`
    await sql`UPDATE fuel_sales_tbl SET manual_no = COALESCE(manual_no, coupon_no), coupon_no = NULL WHERE coupon_no IS NOT NULL AND coupon_no !~ '^C[0-9]{9}$'`
    await sql`
      WITH base AS (SELECT COALESCE(MAX(SUBSTRING(coupon_no FROM 2)::bigint), 0) AS n FROM fuel_sales_tbl WHERE coupon_no ~ '^C[0-9]{9}$'),
      numbered AS (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS rn FROM fuel_sales_tbl WHERE coupon_no IS NULL)
      UPDATE fuel_sales_tbl f SET coupon_no = 'C' || LPAD((base.n + numbered.rn)::text, 9, '0') FROM numbered, base WHERE f.id = numbered.id`
    // 2026-11-29 ترحيل دفعات (كالشامل): فاتورة نقدية واحدة لكل محطة + فاتورة لكل زبون ذمم لكل القراءات المرحّلة معاً
    await sql`CREATE TABLE IF NOT EXISTS fuel_postings_tbl (id SERIAL PRIMARY KEY, station_id INTEGER NOT NULL, reading_codes TEXT, invoice_date DATE, created_by VARCHAR(50), created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)`
    await sql`CREATE TABLE IF NOT EXISTS fuel_posting_invoices_tbl (id SERIAL PRIMARY KEY, posting_id INTEGER NOT NULL REFERENCES fuel_postings_tbl(id) ON DELETE CASCADE, voucher_id INTEGER NOT NULL, vch_code VARCHAR(40), kind VARCHAR(10) NOT NULL, account_id INTEGER, amount NUMERIC(18,4) NOT NULL DEFAULT 0)`
    await sql`ALTER TABLE fuel_readings_tbl ADD COLUMN IF NOT EXISTS posting_id INTEGER`
    await sql`CREATE INDEX IF NOT EXISTS idx_fuel_readings_posting ON fuel_readings_tbl(posting_id)`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_fuel_sales_coupon ON fuel_sales_tbl(coupon_no) WHERE coupon_no IS NOT NULL`
    // 2026-11-30 الشفتات: القراءة تُفتح كشفت لبائع على عدادات مختارة (القراءة السابقة تثبت عند الفتح)،
    // كل كوبون ذمم/نقدي يُفوتر فوراً عند حفظه (voucher_id)، وإغلاق الشفت = إدخال القراءات الختامية + ترحيل الباقي النقدي.
    await sql`ALTER TABLE fuel_readings_tbl ADD COLUMN IF NOT EXISTS is_shift BOOLEAN NOT NULL DEFAULT FALSE`
    await sql`ALTER TABLE fuel_readings_tbl ADD COLUMN IF NOT EXISTS opened_at TIMESTAMP`
    await sql`ALTER TABLE fuel_readings_tbl ADD COLUMN IF NOT EXISTS closed_at TIMESTAMP`
    await sql`ALTER TABLE fuel_readings_tbl ADD COLUMN IF NOT EXISTS closed_by VARCHAR(50)`
    await sql`ALTER TABLE fuel_sales_tbl ADD COLUMN IF NOT EXISTS voucher_id INTEGER`
    await sql`ALTER TABLE fuel_sales_tbl ADD COLUMN IF NOT EXISTS vch_code VARCHAR(40)`
    // السعر الفعلي لصنف المحطة: سعر «أصناف المحروقات»، وإن كان صفراً فسعر الصنف الافتراضي (فئة السعر 1 بالوحدة الرئيسية)
    await sql`
      CREATE OR REPLACE VIEW fuel_item_prices_v AS
      SELECT i.station_id, i.product_id, i.is_active, COALESCE(NULLIF(i.price, 0), (
        SELECT pp.price FROM product_prices pp JOIN products p ON p.id = pp.product_id LEFT JOIN product_units pu ON pu.product_id = pp.product_id AND pu.unit_id = pp.unit_id
        WHERE pp.product_id = i.product_id AND pp.price > 0
        ORDER BY (pp.unit_id = p.measurment_unit) DESC, (COALESCE(pu.to_main_qnty, 1) = 1) DESC, (pp.price_category_id = 1) DESC, pp.price_category_id, pp.id LIMIT 1), 0) AS price
      FROM fuel_station_items_tbl i`
  })
}

// ───────────── أدوات عامة ─────────────

export async function nextFuelCode(table: "fuel_stations_tbl" | "fuel_counters_tbl" | "fuel_readings_tbl") {
  const rows = (await sql.unsafe(`SELECT COALESCE(MAX(NULLIF(regexp_replace(code, '\\D', '', 'g'), '')::bigint), 0) + 1 AS next FROM ${table} WHERE code ~ '^[0-9]+$'`)) as any[]
  return String(Number(rows[0]?.next) || 1)
}

export async function loadStation(id: number) {
  const row = ((await sql`
    SELECT s.*, b.branch_name, w.warehouse_name
    FROM fuel_stations_tbl s LEFT JOIN branches b ON b.id = s.branch_id LEFT JOIN warehouses w ON w.id = s.warehouse_id
    WHERE s.id = ${id}`) as any[])[0]
  return row || null
}

/** آخر قراءة حالية للعداد قبل هذه القراءة (تاريخاً ثم رقماً) — أو قراءة أول المدة للعداد */
export async function previousCounterReading(counterId: number, readingDate: string, excludeReadingId: number | null) {
  const row = ((await sql`
    SELECT l.current_reading, r.code
    FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id
    WHERE l.counter_id = ${counterId} AND r.status <> 3 AND l.current_reading IS NOT NULL
      AND r.id <> ${excludeReadingId || 0}
      AND (r.reading_date < ${readingDate}::date OR (r.reading_date = ${readingDate}::date AND r.id < ${excludeReadingId || 2147483647}))
    ORDER BY r.reading_date DESC, r.id DESC LIMIT 1`) as any[])[0]
  if (row) return { value: Number(row.current_reading), fromReading: String(row.code), locked: true }
  const counter = ((await sql`SELECT opening_reading FROM fuel_counters_tbl WHERE id = ${counterId}`) as any[])[0]
  return { value: Number(counter?.opening_reading || 0), fromReading: null as string | null, locked: false }
}

/** كمية العداد: الحالية − السابقة، أو عند قلب العداد (الحالية أقل) = (الحد الأعلى − السابقة) + الحالية */
export function counterQuantity(previous: number, current: number | null, maxReading: number, rolledOver: boolean) {
  if (current == null) return { quantity: 0, rolledOver: false }
  if (current + EPS >= previous && !rolledOver) return { quantity: round(current - previous), rolledOver: false }
  if (!(maxReading > 0)) throw new FuelError("القراءة الحالية أقل من السابقة ولا يوجد حد أعلى للعداد لقلبه — عرّف الحد الأعلى في تعريف العداد")
  if (!rolledOver) throw new FuelError("القراءة الحالية أقل من السابقة — فعّل «قلب العداد» إن كان العداد قد وصل حده الأعلى وبدأ من جديد")
  return { quantity: round(maxReading - previous + current), rolledOver: true }
}

// ───────────── القراءات ─────────────

/** رقم الكوبون التالي: C + 9 أرقام (C000000001) — يُستدعى داخل معاملة الحفظ مع قفل */
export async function nextCouponNo() {
  await sql`SELECT pg_advisory_xact_lock(hashtext('fuel-coupon-no'))`
  const row = ((await sql`SELECT COALESCE(MAX(SUBSTRING(coupon_no FROM 2)::bigint), 0) + 1 AS next FROM fuel_sales_tbl WHERE coupon_no ~ '^C[0-9]{9}$'`) as any[])[0]
  return 'C' + String(Number(row?.next) || 1).padStart(9, '0')
}

export async function loadReading(id: number) {
  const header = ((await sql`
    SELECT r.*, to_char(r.reading_date, 'YYYY-MM-DD') AS reading_date, to_char(r.from_time, 'HH24:MI') AS from_time, to_char(r.to_time, 'HH24:MI') AS to_time,
      s.name AS station_name, s.code AS station_code, b.branch_name, sm.name AS salesman_name
    FROM fuel_readings_tbl r JOIN fuel_stations_tbl s ON s.id = r.station_id LEFT JOIN branches b ON b.id = r.branch_id LEFT JOIN salesmen sm ON sm.id = r.salesman_id
    WHERE r.id = ${id}`) as any[])[0]
  if (!header) return null
  const [lines, sales, invoices] = await Promise.all([
    sql`
      SELECT l.*, c.code AS counter_code, c.name AS counter_name, c.max_reading, c.pump_no, c.nozzle_no,
        p.product_code, p.product_name, w.warehouse_name, sm.name AS salesman_name
      FROM fuel_reading_lines_tbl l
      JOIN fuel_counters_tbl c ON c.id = l.counter_id
      LEFT JOIN products p ON p.id = l.product_id
      LEFT JOIN warehouses w ON w.id = l.warehouse_id
      LEFT JOIN salesmen sm ON sm.id = l.salesman_id
      WHERE l.reading_id = ${id} ORDER BY l.sort_order, l.id`,
    sql`
      SELECT f.*, to_char(f.sale_date, 'YYYY-MM-DD') AS sale_date, to_char(f.sale_time, 'HH24:MI') AS sale_time,
        c.code AS counter_code, c.name AS counter_name, p.product_code, p.product_name, a.code AS account_code, a.name AS account_name, sm.name AS salesman_name
      FROM fuel_sales_tbl f
      LEFT JOIN fuel_counters_tbl c ON c.id = f.counter_id
      LEFT JOIN products p ON p.id = f.product_id
      LEFT JOIN account_tbl a ON a.id = f.account_id
      LEFT JOIN salesmen sm ON sm.id = f.salesman_id
      WHERE f.reading_id = ${id} ORDER BY f.id`,
    sql`
      SELECT i.id, i.voucher_id, i.vch_code, i.kind, i.account_id, i.amount, v.status AS voucher_status FROM fuel_reading_invoices_tbl i LEFT JOIN voucher_header_tbl v ON v.id = i.voucher_id WHERE i.reading_id = ${id}
      UNION ALL
      SELECT pi.id, pi.voucher_id, pi.vch_code, pi.kind, pi.account_id, pi.amount, v.status FROM fuel_posting_invoices_tbl pi JOIN fuel_readings_tbl r ON r.posting_id = pi.posting_id LEFT JOIN voucher_header_tbl v ON v.id = pi.voucher_id WHERE r.id = ${id}
      UNION ALL
      SELECT -f.id, f.voucher_id, f.vch_code, CASE WHEN f.sale_type = 1 THEN 'credit' ELSE 'cash' END, f.account_id, f.amount, v.status FROM fuel_sales_tbl f LEFT JOIN voucher_header_tbl v ON v.id = f.voucher_id WHERE f.reading_id = ${id} AND f.voucher_id IS NOT NULL
      ORDER BY 1`,
  ])
  const num = (value: unknown) => (value == null ? null : Number(value))
  return {
    ...header,
    lines: (lines as any[]).map((line) => ({
      ...line, previous_reading: Number(line.previous_reading), current_reading: num(line.current_reading), quantity: Number(line.quantity),
      price: Number(line.price), amount: Number(line.amount), max_reading: Number(line.max_reading || 0),
    })),
    sales: (sales as any[]).map((sale) => ({ ...sale, quantity: Number(sale.quantity), list_price: Number(sale.list_price), price: Number(sale.price), amount: Number(sale.amount) })),
    invoices: (invoices as any[]).map((invoice) => ({ ...invoice, amount: Number(invoice.amount) })),
    summary: readingSummary(lines as any[], sales as any[]),
  }
}

/** ملخص القراءة لكل عداد: كمية العداد، الذمم، النقدي (كوبونات)، فحص العداد، والصافي النقدي الباقي */
export function readingSummary(lines: any[], sales: any[]): { counters: any[]; totals: Record<string, number> } {
  const rows = lines.map((line) => {
    const own = sales.filter((sale) => Number(sale.counter_id) === Number(line.counter_id))
    const sum = (type: number, key: "quantity" | "amount") => round(own.filter((sale) => Number(sale.sale_type) === type).reduce((total, sale) => total + Number(sale[key] || 0), 0), key === "amount" ? 4 : 3)
    const counterQty = Number(line.quantity || 0)
    const credit = sum(1, "quantity"), cash = sum(2, "quantity"), check = sum(3, "quantity")
    const remaining = round(counterQty - credit - cash - check)
    return {
      counter_id: Number(line.counter_id), counter_code: line.counter_code, counter_name: line.counter_name, product_name: line.product_name,
      counter_quantity: counterQty, counter_amount: round(Number(line.amount || 0), 4), price: Number(line.price || 0),
      credit_quantity: credit, credit_amount: sum(1, "amount"), cash_quantity: cash, cash_amount: sum(2, "amount"),
      check_quantity: check, check_amount: sum(3, "amount"),
      remaining_quantity: remaining, remaining_amount: round(remaining * Number(line.price || 0), 4),
      net_cash: round(sum(2, "amount") + remaining * Number(line.price || 0), 4),
    }
  })
  const outside = sales.filter((sale) => !sale.counter_id)
  const total = (key: string) => round(rows.reduce((sum, row: any) => sum + Number(row[key] || 0), 0), 4)
  const outsideSum = (type: number) => round(outside.filter((sale) => Number(sale.sale_type) === type).reduce((sum, sale) => sum + Number(sale.amount || 0), 0), 4)
  return {
    counters: rows,
    totals: {
      counter_quantity: total("counter_quantity"), counter_amount: total("counter_amount"),
      credit_amount: round(total("credit_amount") + outsideSum(1), 4), cash_coupons_amount: round(total("cash_amount") + outsideSum(2), 4),
      check_amount: total("check_amount"), net_cash: round(total("net_cash") + outsideSum(2), 4),
      outside_count: outside.length,
    },
  }
}

// ───────────── الترحيل وإصدار الفواتير ─────────────

type InvoiceLine = { product_id: number; warehouse_id: number; quantity: number; price: number }

function mergeLines(lines: InvoiceLine[]) {
  const map = new Map<string, InvoiceLine>()
  for (const line of lines) {
    if (!(line.quantity > EPS)) continue
    const key = `${line.product_id}|${line.warehouse_id}|${round(line.price, 4)}`
    const current = map.get(key)
    if (current) current.quantity = round(current.quantity + line.quantity)
    else map.set(key, { ...line, quantity: round(line.quantity), price: round(line.price, 4) })
  }
  return [...map.values()]
}

function forwardRequest(request: NextRequest, path: string, method: "POST" | "PUT", body: unknown, branchId: number) {
  const headers = new Headers(request.headers)
  headers.delete("content-length")
  headers.set("content-type", "application/json")
  headers.set("x-branch-id", String(branchId))
  return new NextRequest(new URL(path, request.url), { method, headers, body: JSON.stringify(body) })
}

async function createInvoice(request: NextRequest, ctx: { station: any; reading: any; userId: string; currencyId: number; taxRate: number; productInfo: Map<number, any> }, invoice: { accountId: number | null; customerName: string; note: string; lines: InvoiceLine[] }) {
  const { station, reading } = ctx
  const bookId = Number(station.sales_book_id)
  const vchCode = await generateSalesVoucherCode(request.url, SALES_INVOICE_VCH_TYPE, bookId, Number(station.branch_id))
  if (!vchCode) throw new FuelError("تعذر توليد رقم فاتورة المبيعات — تأكد من دفتر الفواتير في تعريف المحطة")
  const items = invoice.lines.map((line) => {
    const product = ctx.productInfo.get(line.product_id)
    const total = round(line.quantity * line.price, 4)
    return {
      product_id: line.product_id, item_id: line.product_id, product_code: product?.product_code, product_name: product?.product_name, item_name: product?.product_name,
      unit_id: product?.unit_id || null, unit_name: product?.unit_name || "", quantity: line.quantity, qnty: line.quantity,
      unit_price: line.price, price: line.price, discount_percent: 0, discount: 0, total_price: total, line_amount: total,
      account_id: Number(product?.selling_account_id) || ctx.productInfo.get(-1)?.default_selling_account_id || null,
      warehouse_id: line.warehouse_id, store_id: line.warehouse_id,
    }
  })
  const body = {
    vch_type: SALES_INVOICE_VCH_TYPE, vch_code: vchCode, vch_book_id: bookId, branch_id: Number(station.branch_id),
    vch_date: reading.reading_date, manual_date: reading.reading_date, due_date: reading.reading_date,
    currency_id: ctx.currencyId, rate: 1,
    account_id: invoice.accountId, cash_account_id: invoice.accountId ? null : Number(station.cash_account_id),
    customer_name: invoice.customerName, to_store_id: Number(station.warehouse_id),
    discount_type: "percentage", discount_value: 0,
    vat_percent: ctx.taxRate, tax_account_id: ctx.taxRate > 0 ? Number(station.tax_account_id) || null : null,
    vat_classification_id: 1, invoice_type: 1, vat_included: station.prices_include_vat !== false, is_maqasa: false,
    status: 2, note: invoice.note, insert_user: Number(ctx.userId) || null, items, tax_policy_mode: "auto",
  }
  const response = await createSalesVoucher(forwardRequest(request, "/api/sales-vouchers", "POST", body, Number(station.branch_id)))
  const saved = await response.json().catch(() => ({}))
  if (!response.ok) throw new FuelError(`${invoice.customerName}: ${String(saved?.error || "تعذر حفظ فاتورة المبيعات")}`, response.status === 403 ? 403 : 400)
  return { id: Number(saved.id), vch_code: String(saved.vch_code || vchCode), amount: Number(saved.amount || 0) }
}

async function invoiceSettings(date: string, stationId: number) {
  const settings = await loadStoredSettings()
  // نسبة سياسة الضريبة لفرع المحطة بتاريخ الفاتورة وإلا النسبة العامة
  const { rate } = await salesTaxRate(settings, { date, branchId: (await loadStation(stationId))?.branch_id })
  return { settings, taxRate: rate, currencyId: Number(await getBaseCurrencyId()) || 1 }
}

async function loadInvoiceStation(stationId: number, taxRate: number) {
  const station = await loadStation(stationId)
  if (!station) throw new FuelError("المحطة غير موجودة")
  if (!(Number(station.sales_book_id) > 0)) throw new FuelError(`الرجاء تحديد دفتر فواتير المبيعات في تعريف المحطة ${station.name}`)
  if (!(Number(station.cash_account_id) > 0)) throw new FuelError(`الرجاء تحديد حساب الصندوق في تعريف المحطة ${station.name}`)
  if (taxRate > 0 && !(Number(station.tax_account_id) > 0)) throw new FuelError(`الرجاء تحديد حساب الضريبة في تعريف المحطة ${station.name} (توجد نسبة ضريبة في الإعدادات)`)
  return station
}

async function loadProductInfo(productIds: number[], settings: any) {
  const productRows = productIds.length ? (await sql`
    SELECT p.id, p.product_code, p.product_name, p.measurment_unit AS unit_id, u.unit_name, p.selling_account_id
    FROM products p LEFT JOIN units u ON u.id = p.measurment_unit WHERE p.id = ANY(${productIds}::int[])`) as any[] : []
  const productInfo = new Map<number, any>(productRows.map((row) => [Number(row.id), row]))
  productInfo.set(-1, { default_selling_account_id: Number(settings.default_selling_account_id) || null })
  return productInfo
}

/**
 * ترحيل دفعة قراءات (كالشامل: ترحيل حسب الفترة والمحطة) — لكل محطة في الدفعة:
 *  • فاتورة ذمم واحدة لكل زبون تجمع مبيعاته في كل القراءات والعدادات المختارة
 *  • فاتورة نقدية واحدة للمحطة = الكوبونات النقدية + باقي كل عداد (كمية العداد − الذمم − النقدي − فحص العداد) بسعر قراءته
 * العداد بلا قراءة حالية (لم يعمل عليه أحد) = كميته صفر: تُثبَّت الحالية = السابقة. داخل معاملة المستدعي.
 */
export async function postFuelReadings(request: NextRequest, readingIds: number[], userId: string) {
  await ensureSalesTables()
  const ids = [...new Set(readingIds.filter((value) => Number.isInteger(value) && value > 0))]
  if (!ids.length) throw new FuelError("لا توجد قراءات مفتوحة للاعتماد ضمن الفلاتر المحددة")
  const locked = (await sql`SELECT id, status, station_id, code FROM fuel_readings_tbl WHERE id = ANY(${ids}::int[]) ORDER BY reading_date, id FOR UPDATE`) as any[]
  if (locked.length !== ids.length) throw new FuelError("بعض القراءات غير موجودة — حدّث الشاشة", 404)
  const notOpen = locked.filter((row) => Number(row.status) !== FUEL_READING_STATUS.OPEN)
  if (notOpen.length) throw new FuelError(`قراءات معتمدة مسبقاً: ${notOpen.map((row) => row.code).join("، ")} — حدّث الشاشة`)

  // عداد لم يُقرأ = لم يعمل ⇐ الحالية = السابقة (كمية صفر)
  await sql`
    UPDATE fuel_reading_lines_tbl SET current_reading = previous_reading, rolled_over = FALSE, quantity = 0, amount = 0
    WHERE reading_id = ANY(${ids}::int[]) AND current_reading IS NULL`

  const byStation = new Map<number, number[]>()
  for (const row of locked) byStation.set(Number(row.station_id), [...(byStation.get(Number(row.station_id)) || []), Number(row.id)])

  const result: { id: number; vch_code: string; kind: string; amount: number }[] = []
  for (const [stationId, stationReadingIds] of byStation) {
    const readings = [] as any[]
    for (const readingId of stationReadingIds) readings.push((await loadReading(readingId))!)
    // تاريخ الفواتير = آخر تاريخ قراءة في الدفعة
    const date = readings.map((reading) => String(reading.reading_date)).sort().at(-1)!
    const { settings, taxRate, currencyId } = await invoiceSettings(date, stationId)
    const station = await loadInvoiceStation(stationId, taxRate)
    // كميات المبيعات لا تتجاوز قراءة أي عداد (الشامل: «كميات الذمم اكبر من قراءة العدادات»)
    const negatives = readings.flatMap((reading) => reading.summary.counters.filter((row: any) => row.remaining_quantity < -EPS).map((row: any) => `${reading.code}: ${row.counter_name}`))
    if (negatives.length) throw new FuelError(`لا تستطيع إصدار الفواتير بسبب كميات سالبة — مبيعات العداد أكبر من قراءته: ${negatives.join("، ")}`)

    // كوبونات الشفت المفوترة عند حفظها لا تُفوتر مرة أخرى (لكنها تُطرح من باقي العداد النقدي)
    const allSales = readings.flatMap((reading) => reading.sales).filter((sale: any) => !(Number(sale.voucher_id) > 0))
    const productIds = [...new Set([...readings.flatMap((reading) => reading.lines.map((line: any) => Number(line.product_id))), ...allSales.map((sale: any) => Number(sale.product_id))])]
    const productInfo = await loadProductInfo(productIds, settings)
    const codes = readings.map((reading) => reading.code)
    const ctx = { station, reading: { reading_date: date }, userId, currencyId, taxRate, productInfo }
    const label = `محروقات ${station.name} — ${codes.length > 1 ? `القراءات ${codes.join("، ")}` : `قراءة ${codes[0]}`}`

    const created: { voucher: { id: number; vch_code: string; amount: number }; kind: "credit" | "cash"; accountId: number | null }[] = []
    await withSystemTransactionPermission(["sales_invoice"], async () => {
      const byCustomer = new Map<number, any[]>()
      for (const sale of allSales.filter((sale: any) => Number(sale.sale_type) === FUEL_SALE_TYPES.CREDIT)) {
        const accountId = Number(sale.account_id)
        if (!(accountId > 0)) throw new FuelError(`مبيعات الذمم تحتاج زبوناً (كوبون ${sale.coupon_no || sale.id})`)
        byCustomer.set(accountId, [...(byCustomer.get(accountId) || []), sale])
      }
      for (const [accountId, sales] of byCustomer) {
        const cars = [...new Set(sales.map((sale) => String(sale.car_no || "").trim()).filter(Boolean))]
        const coupons = [...new Set(sales.map((sale) => String(sale.coupon_no || "").trim()).filter(Boolean))]
        const voucher = await createInvoice(request, ctx, {
          accountId, customerName: String(sales[0].account_name || sales[0].customer_name || ""),
          note: `${label}${cars.length ? ` — سيارات: ${cars.join("، ")}` : ""}${coupons.length ? ` — كوبونات: ${coupons.join("، ")}` : ""}`.slice(0, 480),
          lines: mergeLines(sales.map((sale) => ({ product_id: Number(sale.product_id), warehouse_id: Number(sale.warehouse_id), quantity: Number(sale.quantity), price: Number(sale.price) }))),
        })
        created.push({ voucher, kind: "credit", accountId })
      }
      const cashLines: InvoiceLine[] = allSales
        .filter((sale: any) => Number(sale.sale_type) === FUEL_SALE_TYPES.CASH)
        .map((sale: any) => ({ product_id: Number(sale.product_id), warehouse_id: Number(sale.warehouse_id), quantity: Number(sale.quantity), price: Number(sale.price) }))
      for (const reading of readings) {
        for (const line of reading.lines) {
          const row = reading.summary.counters.find((entry: any) => entry.counter_id === Number(line.counter_id))
          if (row && row.remaining_quantity > EPS) cashLines.push({ product_id: Number(line.product_id), warehouse_id: Number(line.warehouse_id), quantity: row.remaining_quantity, price: Number(line.price) })
        }
      }
      const merged = mergeLines(cashLines)
      if (merged.length) {
        const voucher = await createInvoice(request, ctx, { accountId: null, customerName: `مبيعات نقدية — ${station.name}`, note: label.slice(0, 480), lines: merged })
        created.push({ voucher, kind: "cash", accountId: null })
      }
    })

    const posting = ((await sql`
      INSERT INTO fuel_postings_tbl (station_id, reading_codes, invoice_date, created_by) VALUES (${stationId}, ${codes.join("، ")}, ${date}::date, ${userId}) RETURNING id`) as any[])[0]
    for (const row of created) {
      await sql`
        INSERT INTO fuel_posting_invoices_tbl (posting_id, voucher_id, vch_code, kind, account_id, amount)
        VALUES (${Number(posting.id)}, ${row.voucher.id}, ${row.voucher.vch_code}, ${row.kind}, ${row.accountId}, ${row.voucher.amount})`
      result.push({ id: row.voucher.id, vch_code: row.voucher.vch_code, kind: row.kind, amount: row.voucher.amount })
    }
    await sql`
      UPDATE fuel_readings_tbl SET status = ${FUEL_READING_STATUS.POSTED}, posting_id = ${Number(posting.id)}, posted_by = ${userId}, posted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ANY(${stationReadingIds}::int[])`
  }
  return result
}

/** ترحيل قراءة واحدة (توافق) */
export const postFuelReading = (request: NextRequest, readingId: number, userId: string) => postFuelReadings(request, [readingId], userId)

async function cancelInvoices(request: NextRequest, voucherIds: number[]) {
  if (!voucherIds.length) return
  const invoices = (await sql`SELECT id, vch_type, branch_id, status FROM voucher_header_tbl WHERE id = ANY(${voucherIds}::int[])`) as any[]
  await withSystemTransactionPermission(["sales_invoice"], async () => {
    for (const invoice of invoices) {
      if (Number(invoice.status) === 3) continue
      const response = await updateSalesVoucher(forwardRequest(request, "/api/sales-vouchers", "PUT", { id: Number(invoice.id), vch_type: Number(invoice.vch_type), branch_id: Number(invoice.branch_id), status: 3 }, Number(invoice.branch_id)))
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new FuelError(`تعذر إلغاء الفاتورة: ${String(body?.error || "خطأ غير معروف")}`)
      }
    }
  })
}

/**
 * كوبون شفت (ذمم/نقدي): فاتورة مبيعات فورية للكوبون وحده — الذمم على الزبون، النقدي على صندوق المحطة.
 * فحص العداد لا يُفوتر (يعود للخزان). أي فاتورة سابقة للكوبون تُلغى أولاً (تعديل). داخل معاملة المستدعي.
 */
/**
 * إعدادات النظام (اعدادات النظام ← إعدادات النظام) لترحيل المحروقات — الافتراضي مفعّل (السلوك الأصلي):
 * - fuel_auto_post_on_shift_close: إغلاق الشفت يرحّله فوراً؛ وإلا يُغلق «بانتظار الترحيل» ويُرحَّل من «ترحيل الفواتير».
 * - fuel_auto_invoice_on_coupon: كوبون الشفت يُفوتر عند حفظه؛ وإلا يُفوتر عند ترحيل الشفت.
 */
export async function fuelAutoSettings() {
  const stored = await loadStoredSettings()
  const on = (value: unknown) => !(value === false || value === "false" || value === 0 || value === "0")
  return { postOnShiftClose: on(stored.fuel_auto_post_on_shift_close), invoiceOnCoupon: on(stored.fuel_auto_invoice_on_coupon) }
}

export async function invoiceFuelSale(request: NextRequest, saleId: number, userId: string) {
  await ensureSalesTables()
  const sale = ((await sql`
    SELECT f.*, to_char(f.sale_date, 'YYYY-MM-DD') AS sale_day, r.station_id, r.code AS reading_code, a.name AS account_name
    FROM fuel_sales_tbl f JOIN fuel_readings_tbl r ON r.id = f.reading_id LEFT JOIN account_tbl a ON a.id = f.account_id
    WHERE f.id = ${saleId}`) as any[])[0]
  if (!sale) throw new FuelError("السند غير موجود", 404)
  await cancelFuelSaleInvoice(request, saleId)
  const saleType = Number(sale.sale_type)
  if (saleType !== FUEL_SALE_TYPES.CREDIT && saleType !== FUEL_SALE_TYPES.CASH) return null
  const { settings, taxRate, currencyId } = await invoiceSettings(sale.sale_day, Number(sale.station_id))
  const station = await loadInvoiceStation(Number(sale.station_id), taxRate)
  const productInfo = await loadProductInfo([Number(sale.product_id)], settings)
  const ctx = { station, reading: { reading_date: sale.sale_day }, userId, currencyId, taxRate, productInfo }
  const car = [sale.car_no, sale.driver].filter(Boolean).join(" — ")
  let voucher: { id: number; vch_code: string; amount: number } | null = null
  await withSystemTransactionPermission(["sales_invoice"], async () => {
    voucher = await createInvoice(request, ctx, {
      accountId: saleType === FUEL_SALE_TYPES.CREDIT ? Number(sale.account_id) : null,
      customerName: String(sale.account_name || sale.customer_name || (saleType === FUEL_SALE_TYPES.CASH ? `مبيعات نقدية — ${station.name}` : "")),
      note: `محروقات ${station.name} — شفت ${sale.reading_code} — كوبون ${sale.coupon_no || sale.id}${sale.manual_no ? ` (يدوي ${sale.manual_no})` : ""}${car ? ` — ${car}` : ""}`.slice(0, 480),
      lines: [{ product_id: Number(sale.product_id), warehouse_id: Number(sale.warehouse_id), quantity: Number(sale.quantity), price: Number(sale.price) }],
    })
  })
  const saved = voucher as { id: number; vch_code: string; amount: number } | null
  if (saved) await sql`UPDATE fuel_sales_tbl SET voucher_id = ${saved.id}, vch_code = ${saved.vch_code} WHERE id = ${saleId}`
  return saved
}

/** إلغاء فاتورة الكوبون (تعديل/حذف كوبون شفت) */
export async function cancelFuelSaleInvoice(request: NextRequest, saleId: number) {
  const row = ((await sql`SELECT voucher_id FROM fuel_sales_tbl WHERE id = ${saleId}`) as any[])[0]
  if (!(Number(row?.voucher_id) > 0)) return
  await cancelInvoices(request, [Number(row.voucher_id)])
  await sql`UPDATE fuel_sales_tbl SET voucher_id = NULL, vch_code = NULL WHERE id = ${saleId}`
}

/**
 * إلغاء الترحيل: فواتير الدفعة مشتركة بين قراءاتها ⇐ تُلغى الدفعة كاملة (كل فواتيرها) وتعود كل قراءاتها مفتوحة.
 * يُرجع رموز القراءات التي أُعيد فتحها.
 */
export async function unpostFuelReading(request: NextRequest, readingId: number) {
  const locked = ((await sql`SELECT id, status, posting_id FROM fuel_readings_tbl WHERE id = ${readingId} FOR UPDATE`) as any[])[0]
  if (!locked) throw new FuelError("القراءة غير موجودة", 404)
  if (Number(locked.status) !== FUEL_READING_STATUS.POSTED) throw new FuelError("القراءة غير معتمدة")
  const postingId = Number(locked.posting_id) || null
  const batch = postingId ? ((await sql`SELECT id, code FROM fuel_readings_tbl WHERE posting_id = ${postingId} FOR UPDATE`) as any[]) : [{ id: readingId }]
  const batchIds = batch.map((row) => Number(row.id))
  const later = ((await sql`
    SELECT r.code FROM fuel_reading_lines_tbl l JOIN fuel_readings_tbl r ON r.id = l.reading_id
    WHERE r.status = 2 AND NOT (r.id = ANY(${batchIds}::int[])) AND l.counter_id IN (SELECT counter_id FROM fuel_reading_lines_tbl WHERE reading_id = ANY(${batchIds}::int[]))
      AND (r.reading_date, r.id) > (SELECT MAX(reading_date), MAX(id) FROM fuel_readings_tbl WHERE id = ANY(${batchIds}::int[]))
    LIMIT 1`) as any[])[0]
  if (later) throw new FuelError(`توجد قراءة معتمدة لاحقة لنفس العدادات (${later.code}) — ألغِ اعتمادها أولاً`)
  if (postingId) {
    const invoices = (await sql`SELECT voucher_id FROM fuel_posting_invoices_tbl WHERE posting_id = ${postingId}`) as any[]
    await cancelInvoices(request, invoices.map((row) => Number(row.voucher_id)))
    await sql`UPDATE fuel_readings_tbl SET status = ${FUEL_READING_STATUS.OPEN}, posting_id = NULL, posted_by = NULL, posted_at = NULL, closed_at = NULL, closed_by = NULL, updated_at = CURRENT_TIMESTAMP WHERE posting_id = ${postingId}`
    await sql`DELETE FROM fuel_posting_invoices_tbl WHERE posting_id = ${postingId}`
    await sql`DELETE FROM fuel_postings_tbl WHERE id = ${postingId}`
  } else {
    // ترحيل قديم (قراءة واحدة)
    const invoices = (await sql`SELECT voucher_id FROM fuel_reading_invoices_tbl WHERE reading_id = ${readingId}`) as any[]
    await cancelInvoices(request, invoices.map((row) => Number(row.voucher_id)))
    await sql`DELETE FROM fuel_reading_invoices_tbl WHERE reading_id = ${readingId}`
    await sql`UPDATE fuel_readings_tbl SET status = ${FUEL_READING_STATUS.OPEN}, posted_by = NULL, posted_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ${readingId}`
  }
  return batch.map((row: any) => String(row.code || ""))
}
