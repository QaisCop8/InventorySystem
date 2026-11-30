import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { reportAccessDenied } from "@/lib/report-permissions"
import { ensureFuelTables } from "@/lib/fuel"
import { getProductBalances } from "@/lib/item-inventory-reports"

// تقارير نظام ادارة محطات الوقود (view) — مقابل تقارير الشامل: العدادات إجمالي، تسليم عهدة مندوب، أرصدة المخزون، أرصدة/مبيعات
// الزبائن، أصناف حسب المحطة، عمولة البيع (حسب البائع)، مبيعات خارج العداد، سيارات الزبائن، إجمالي الخصم،
// إجمالي المبيعات حسب فترة، المحروقات تفصيلي. القراءات الملغاة مستبعدة دائماً؛ posted=1 ⇐ المرحّلة فقط.
const VIEWS = {
  counters: "fuel-counters-report",
  custody: "fuel-custody-report",
  stock: "fuel-stock-report",
  customers: "fuel-customers-report",
  items: "fuel-items-report",
  salesmen: "fuel-salesmen-report",
  outside: "fuel-outside-report",
  cars: "fuel-cars-report",
  discount: "fuel-discount-report",
  period: "fuel-period-report",
  detailed: "fuel-detailed-report",
} as const
type View = keyof typeof VIEWS

const ids = (value: string | null) => [...new Set(String(value || "").split(",").map(Number).filter((id) => Number.isInteger(id) && id > 0))]
const isoDate = (value: string | null, fallback: string) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback)

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams
    const view = (params.get("view") || "counters") as View
    if (!(view in VIEWS)) return NextResponse.json({ error: "نوع التقرير غير صالح" }, { status: 400 })
    const denied = await reportAccessDenied(request, [VIEWS[view]])
    if (denied) return denied
    await ensureFuelTables()

    if (params.get("meta") === "1") {
      const [stations, products, salesmen] = await Promise.all([
        sql`SELECT id, name, code FROM fuel_stations_tbl ORDER BY code`,
        sql`SELECT DISTINCT p.id, p.product_name AS name FROM products p WHERE p.id IN (SELECT product_id FROM fuel_counters_tbl UNION SELECT product_id FROM fuel_station_items_tbl) ORDER BY 2`,
        sql`SELECT id, name FROM salesmen WHERE COALESCE(is_active, true) ORDER BY name`,
      ])
      return NextResponse.json({ stations, products, salesmen })
    }

    const today = new Date().toISOString().slice(0, 10)
    const from = isoDate(params.get("from_date"), `${today.slice(0, 7)}-01`)
    const to = isoDate(params.get("to_date"), today)
    const stationIds = ids(params.get("station_ids"))
    const productIds = ids(params.get("product_ids"))
    const salesmanIds = ids(params.get("salesman_ids"))
    const postedOnly = params.get("posted") === "1"

    if (view === "stock") {
      const stations = (await sql`SELECT id, code, name, warehouse_id FROM fuel_stations_tbl WHERE (${stationIds.length} = 0 OR id = ANY(${stationIds}::int[])) ORDER BY code`) as any[]
      const rows: any[] = []
      for (const station of stations) {
        const fuelProducts = ((await sql`
          SELECT product_id FROM fuel_counters_tbl WHERE station_id = ${Number(station.id)} UNION SELECT product_id FROM fuel_station_items_tbl WHERE station_id = ${Number(station.id)}`) as any[])
          .map((row) => Number(row.product_id)).filter((id) => !productIds.length || productIds.includes(id))
        const warehouses = ((await sql`SELECT DISTINCT COALESCE(c.warehouse_id, ${Number(station.warehouse_id)}) AS id FROM fuel_counters_tbl c WHERE c.station_id = ${Number(station.id)}`) as any[]).map((row) => Number(row.id))
        if (!warehouses.includes(Number(station.warehouse_id))) warehouses.push(Number(station.warehouse_id))
        if (!fuelProducts.length) continue
        const balances = await getProductBalances(0, to, 0, "", { productIds: fuelProducts, warehouseIds: warehouses })
        for (const balance of balances as any[]) {
          rows.push({
            station_name: station.name, product_code: balance.product_code, product_name: balance.product_name, unit_name: balance.main_unit,
            received_quantity: Number(balance.received_quantity || 0), issued_quantity: Number(balance.issued_quantity || 0), balance: Number(balance.balance || 0),
          })
        }
      }
      return NextResponse.json({ rows })
    }

    // نص واحد بمعاملات مرقّمة (لا تداخل أجزاء sql`` — انظر ملاحظة إعادة الترقيم في lib/database.ts)
    const values: unknown[] = []
    const bind = (value: unknown) => { values.push(value); return `$${values.length}` }
    const readingWhere = [
      `r.status ${postedOnly ? "= 2" : "<> 3"}`,
      `r.reading_date BETWEEN ${bind(from)}::date AND ${bind(to)}::date`,
      ...(stationIds.length ? [`r.station_id = ANY(${bind(stationIds)}::int[])`] : []),
    ].join(" AND ")
    const productFilter = (alias: string) => (productIds.length ? ` AND ${alias}.product_id = ANY(${bind(productIds)}::int[])` : "")
    const salesmanFilter = (expression: string) => (salesmanIds.length ? ` AND ${expression} = ANY(${bind(salesmanIds)}::int[])` : "")
    const rd = `rd AS (SELECT r.* FROM fuel_readings_tbl r WHERE ${readingWhere})`
    const saleBase = `FROM fuel_sales_tbl f JOIN rd ON rd.id = f.reading_id JOIN fuel_stations_tbl s ON s.id = rd.station_id
      LEFT JOIN products p ON p.id = f.product_id LEFT JOIN account_tbl a ON a.id = f.account_id LEFT JOIN salesmen sm ON sm.id = f.salesman_id
      LEFT JOIN fuel_counters_tbl c ON c.id = f.counter_id`

    let text = ""
    switch (view) {
      case "counters":
        text = `WITH ${rd},
          sales AS (SELECT f.reading_id, f.counter_id,
              SUM(f.quantity) FILTER (WHERE f.sale_type = 1) AS credit_quantity, SUM(f.quantity) FILTER (WHERE f.sale_type = 2) AS cash_quantity,
              SUM(f.quantity) FILTER (WHERE f.sale_type = 3) AS check_quantity
            FROM fuel_sales_tbl f JOIN rd ON rd.id = f.reading_id WHERE f.counter_id IS NOT NULL GROUP BY f.reading_id, f.counter_id)
          SELECT c.code AS counter_code, c.name AS counter_name, s.name AS station_name, p.product_name,
            (array_agg(l.previous_reading ORDER BY rd.reading_date, rd.id))[1]::float AS first_reading,
            (array_agg(l.current_reading ORDER BY rd.reading_date DESC, rd.id DESC))[1]::float AS last_reading,
            COUNT(*)::int AS readings, SUM(l.quantity)::float AS quantity,
            COALESCE(SUM(sa.credit_quantity), 0)::float AS credit_quantity, COALESCE(SUM(sa.cash_quantity), 0)::float AS cash_quantity,
            COALESCE(SUM(sa.check_quantity), 0)::float AS check_quantity,
            (SUM(l.quantity) - COALESCE(SUM(sa.credit_quantity), 0) - COALESCE(SUM(sa.check_quantity), 0))::float AS net_cash_quantity,
            SUM(l.amount)::float AS amount
          FROM fuel_reading_lines_tbl l JOIN rd ON rd.id = l.reading_id JOIN fuel_counters_tbl c ON c.id = l.counter_id JOIN fuel_stations_tbl s ON s.id = rd.station_id
          LEFT JOIN products p ON p.id = l.product_id LEFT JOIN sales sa ON sa.reading_id = l.reading_id AND sa.counter_id = l.counter_id
          WHERE TRUE${productFilter("l")}
          GROUP BY c.id, c.code, c.name, s.name, p.product_name ORDER BY s.name, c.code`
        break
      case "custody":
        text = `WITH ${rd},
          counter AS (SELECT l.reading_id, l.salesman_id, SUM(l.quantity) AS quantity, SUM(l.amount) AS amount FROM fuel_reading_lines_tbl l JOIN rd ON rd.id = l.reading_id
            WHERE TRUE${productFilter("l")} GROUP BY l.reading_id, l.salesman_id),
          sales AS (SELECT f.reading_id, COALESCE(f.salesman_id, l.salesman_id) AS salesman_id,
              SUM(f.amount) FILTER (WHERE f.sale_type = 1) AS credit_amount, SUM(f.amount) FILTER (WHERE f.sale_type = 2) AS cash_amount,
              SUM(f.amount) FILTER (WHERE f.sale_type = 3) AS check_amount, SUM(f.amount) FILTER (WHERE f.sale_type = 2 AND f.counter_id IS NULL) AS outside_cash
            FROM fuel_sales_tbl f JOIN rd ON rd.id = f.reading_id LEFT JOIN fuel_reading_lines_tbl l ON l.reading_id = f.reading_id AND l.counter_id = f.counter_id
            WHERE TRUE${productFilter("f")} GROUP BY f.reading_id, COALESCE(f.salesman_id, l.salesman_id)),
          keys AS (SELECT reading_id, salesman_id FROM counter UNION SELECT reading_id, salesman_id FROM sales)
          SELECT rd.code AS reading_code, to_char(rd.reading_date, 'YYYY-MM-DD') AS reading_date, rd.period, s.name AS station_name,
            COALESCE(sm.name, 'بلا بائع') AS salesman_name, COALESCE(co.quantity, 0)::float AS counter_quantity, COALESCE(co.amount, 0)::float AS counter_amount,
            COALESCE(sa.credit_amount, 0)::float AS credit_amount, COALESCE(sa.check_amount, 0)::float AS check_amount, COALESCE(sa.cash_amount, 0)::float AS cash_coupons_amount,
            (COALESCE(co.amount, 0) - COALESCE(sa.credit_amount, 0) - COALESCE(sa.check_amount, 0) + COALESCE(sa.outside_cash, 0))::float AS net_cash,
            CASE WHEN rd.status = 2 THEN 'مرحّلة' ELSE 'مفتوحة' END AS status_name
          FROM keys k JOIN rd ON rd.id = k.reading_id JOIN fuel_stations_tbl s ON s.id = rd.station_id
          LEFT JOIN counter co ON co.reading_id = k.reading_id AND co.salesman_id IS NOT DISTINCT FROM k.salesman_id
          LEFT JOIN sales sa ON sa.reading_id = k.reading_id AND sa.salesman_id IS NOT DISTINCT FROM k.salesman_id
          LEFT JOIN salesmen sm ON sm.id = k.salesman_id
          WHERE TRUE${salesmanFilter("k.salesman_id")}
          ORDER BY rd.reading_date, rd.id, salesman_name`
        break
      case "customers":
        text = `WITH ${rd}
          SELECT a.code AS account_code, COALESCE(a.name, f.customer_name) AS account_name, COUNT(*)::int AS sales_count, COUNT(DISTINCT NULLIF(f.car_no, ''))::int AS cars_count,
            SUM(f.quantity)::float AS quantity, SUM(f.amount)::float AS amount, to_char(MAX(f.sale_date), 'YYYY-MM-DD') AS last_date
          ${saleBase} WHERE f.sale_type = 1${productFilter("f")}${salesmanFilter("f.salesman_id")}
          GROUP BY a.code, COALESCE(a.name, f.customer_name) ORDER BY amount DESC`
        break
      case "items":
        text = `WITH ${rd},
          counter AS (SELECT rd.station_id, l.product_id, SUM(l.quantity) AS quantity, SUM(l.amount) AS amount FROM fuel_reading_lines_tbl l JOIN rd ON rd.id = l.reading_id GROUP BY rd.station_id, l.product_id),
          sales AS (SELECT rd.station_id, f.product_id,
              SUM(f.quantity) FILTER (WHERE f.sale_type = 1) AS credit_quantity, SUM(f.amount) FILTER (WHERE f.sale_type = 1) AS credit_amount,
              SUM(f.quantity) FILTER (WHERE f.sale_type = 2) AS cash_quantity, SUM(f.quantity) FILTER (WHERE f.sale_type = 3) AS check_quantity,
              SUM(f.quantity) FILTER (WHERE f.counter_id IS NULL AND f.sale_type <> 3) AS outside_quantity, SUM(f.amount) FILTER (WHERE f.counter_id IS NULL AND f.sale_type <> 3) AS outside_amount
            FROM fuel_sales_tbl f JOIN rd ON rd.id = f.reading_id GROUP BY rd.station_id, f.product_id),
          keys AS (SELECT station_id, product_id FROM counter UNION SELECT station_id, product_id FROM sales)
          SELECT s.name AS station_name, p.product_code, p.product_name, COALESCE(co.quantity, 0)::float AS counter_quantity,
            COALESCE(sa.credit_quantity, 0)::float AS credit_quantity, COALESCE(sa.cash_quantity, 0)::float AS cash_quantity, COALESCE(sa.check_quantity, 0)::float AS check_quantity,
            COALESCE(sa.outside_quantity, 0)::float AS outside_quantity,
            (COALESCE(co.quantity, 0) - COALESCE(sa.check_quantity, 0) + COALESCE(sa.outside_quantity, 0))::float AS sold_quantity,
            (COALESCE(co.amount, 0) + COALESCE(sa.outside_amount, 0))::float AS amount
          FROM keys k JOIN fuel_stations_tbl s ON s.id = k.station_id LEFT JOIN products p ON p.id = k.product_id
          LEFT JOIN counter co ON co.station_id = k.station_id AND co.product_id = k.product_id LEFT JOIN sales sa ON sa.station_id = k.station_id AND sa.product_id = k.product_id
          WHERE TRUE${productFilter("k")} ORDER BY s.name, p.product_name`
        break
      case "salesmen":
        text = `WITH ${rd},
          counter AS (SELECT l.salesman_id, COUNT(DISTINCT l.reading_id) AS readings, SUM(l.quantity) AS quantity, SUM(l.amount) AS amount FROM fuel_reading_lines_tbl l JOIN rd ON rd.id = l.reading_id
            WHERE TRUE${productFilter("l")} GROUP BY l.salesman_id),
          sales AS (SELECT f.salesman_id, COUNT(*) AS coupons, SUM(f.quantity) FILTER (WHERE f.sale_type = 1) AS credit_quantity, SUM(f.amount) FILTER (WHERE f.sale_type = 1) AS credit_amount
            FROM fuel_sales_tbl f JOIN rd ON rd.id = f.reading_id WHERE TRUE${productFilter("f")} GROUP BY f.salesman_id),
          keys AS (SELECT salesman_id FROM counter UNION SELECT salesman_id FROM sales)
          SELECT COALESCE(sm.name, 'بلا بائع') AS salesman_name, COALESCE(co.readings, 0)::int AS readings, COALESCE(co.quantity, 0)::float AS counter_quantity,
            COALESCE(co.amount, 0)::float AS counter_amount, COALESCE(sa.coupons, 0)::int AS coupons, COALESCE(sa.credit_quantity, 0)::float AS credit_quantity,
            COALESCE(sa.credit_amount, 0)::float AS credit_amount
          FROM keys k LEFT JOIN salesmen sm ON sm.id = k.salesman_id LEFT JOIN counter co ON co.salesman_id IS NOT DISTINCT FROM k.salesman_id
          LEFT JOIN sales sa ON sa.salesman_id IS NOT DISTINCT FROM k.salesman_id
          WHERE TRUE${salesmanFilter("k.salesman_id")} ORDER BY counter_amount DESC`
        break
      case "cars":
        text = `WITH ${rd}
          SELECT a.code AS account_code, COALESCE(a.name, f.customer_name) AS account_name, COALESCE(NULLIF(f.car_no, ''), '—') AS car_no, MAX(f.car_type) AS car_type, MAX(f.driver) AS driver,
            COUNT(*)::int AS sales_count, SUM(f.quantity)::float AS quantity, SUM(f.amount)::float AS amount, to_char(MAX(f.sale_date), 'YYYY-MM-DD') AS last_date
          ${saleBase} WHERE f.sale_type = 1${productFilter("f")}${salesmanFilter("f.salesman_id")}
          GROUP BY a.code, COALESCE(a.name, f.customer_name), COALESCE(NULLIF(f.car_no, ''), '—') ORDER BY account_name, car_no`
        break
      case "discount":
        text = `WITH ${rd}
          SELECT a.code AS account_code, COALESCE(a.name, f.customer_name) AS account_name, p.product_name, COUNT(*)::int AS sales_count, SUM(f.quantity)::float AS quantity,
            SUM(f.quantity * f.list_price)::float AS list_amount, SUM(f.amount)::float AS amount, SUM(f.quantity * f.list_price - f.amount)::float AS discount
          ${saleBase} WHERE f.sale_type <> 3 AND f.list_price > f.price${productFilter("f")}${salesmanFilter("f.salesman_id")}
          GROUP BY a.code, COALESCE(a.name, f.customer_name), p.product_name ORDER BY discount DESC`
        break
      case "period":
        text = `WITH ${rd},
          counter AS (SELECT rd.reading_date, l.product_id, SUM(l.quantity) AS quantity, SUM(l.amount) AS amount FROM fuel_reading_lines_tbl l JOIN rd ON rd.id = l.reading_id GROUP BY 1, 2),
          sales AS (SELECT rd.reading_date, f.product_id, SUM(f.quantity) FILTER (WHERE f.sale_type = 1) AS credit_quantity, SUM(f.amount) FILTER (WHERE f.sale_type = 1) AS credit_amount,
              SUM(f.quantity) FILTER (WHERE f.sale_type = 3) AS check_quantity, SUM(f.amount) FILTER (WHERE f.sale_type = 3) AS check_amount,
              SUM(f.amount) FILTER (WHERE f.counter_id IS NULL AND f.sale_type <> 3) AS outside_amount
            FROM fuel_sales_tbl f JOIN rd ON rd.id = f.reading_id GROUP BY 1, 2),
          keys AS (SELECT reading_date, product_id FROM counter UNION SELECT reading_date, product_id FROM sales)
          SELECT to_char(k.reading_date, 'YYYY-MM-DD') AS reading_date, p.product_name, COALESCE(co.quantity, 0)::float AS counter_quantity,
            COALESCE(sa.credit_quantity, 0)::float AS credit_quantity, COALESCE(sa.check_quantity, 0)::float AS check_quantity,
            (COALESCE(co.amount, 0) + COALESCE(sa.outside_amount, 0))::float AS amount, COALESCE(sa.credit_amount, 0)::float AS credit_amount,
            (COALESCE(co.amount, 0) + COALESCE(sa.outside_amount, 0) - COALESCE(sa.credit_amount, 0) - COALESCE(sa.check_amount, 0))::float AS net_cash
          FROM keys k LEFT JOIN products p ON p.id = k.product_id
          LEFT JOIN counter co ON co.reading_date = k.reading_date AND co.product_id = k.product_id LEFT JOIN sales sa ON sa.reading_date = k.reading_date AND sa.product_id = k.product_id
          WHERE TRUE${productFilter("k")} ORDER BY k.reading_date, p.product_name`
        break
      case "outside":
      case "detailed":
        text = `WITH ${rd}
          SELECT rd.code AS reading_code, to_char(f.sale_date, 'YYYY-MM-DD') AS sale_date, to_char(f.sale_time, 'HH24:MI') AS sale_time, s.name AS station_name,
            CASE f.sale_type WHEN 1 THEN 'ذمم' WHEN 2 THEN 'نقدي' ELSE 'فحص عداد' END AS sale_type_name, f.coupon_no, f.manual_no, COALESCE(c.name, 'خارج العداد') AS counter_name,
            p.product_name, a.code AS account_code, COALESCE(a.name, f.customer_name) AS account_name, f.car_no, f.car_type, f.driver,
            f.quantity::float AS quantity, f.list_price::float AS list_price, f.price::float AS price, f.amount::float AS amount, sm.name AS salesman_name,
            CASE WHEN rd.status = 2 THEN 'مرحّلة' ELSE 'مفتوحة' END AS status_name
          ${saleBase} WHERE TRUE${view === "outside" ? " AND f.counter_id IS NULL" : ""}${productFilter("f")}${salesmanFilter("f.salesman_id")}
          ORDER BY f.sale_date, rd.id, f.id`
        break
    }
    const rows = await sql.unsafe(text, values)
    return NextResponse.json({ rows })
  } catch (error) {
    console.error("fuel report", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل التقرير" }, { status: 500 })
  }
}
