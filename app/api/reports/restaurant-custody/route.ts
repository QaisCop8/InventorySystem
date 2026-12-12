import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { reportAccessDenied } from "@/lib/report-permissions"
import { ensureRestaurantTables } from "@/lib/restaurant"
import { ensureRestaurantCustodyTables, restaurantSessionDetailsById } from "@/lib/restaurant-custody"
import { ensureVoucherIndexes } from "@/lib/voucher-indexes"

// تقرير عهد المطعم (2026-12-12) — نظير «تقرير عهد البيع بالتجزئة» لورديات المطعم (restaurant_sessions_tbl):
// كل وردية في الفترة: الموقع والمستخدم والأوقات والحالة، النقد (افتتاحي/متوقع/مسلَّم/فرق)، الاستلام من/التسليم إلى،
// الفواتير وصافيها والإيداع/السحب. ?session_id= ⇐ كل تفاصيل الوردية (كشاشة تسليم العهدة) مع فواتيرها.
const SECTION = "restaurant-custody-report"
const ids = (value: string | null) => [...new Set(String(value || "").split(",").map(Number).filter((id) => Number.isInteger(id) && id > 0))]
const isoDate = (value: string | null, fallback: string) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback)
const STATUSES = ["open", "handover_pending", "handed_over", "closed"]
const userName = (column: string) => `COALESCE((SELECT COALESCE(NULLIF(us.full_name, ''), NULLIF(us.username, '')) FROM user_settings us WHERE us.user_id::text = ${column} LIMIT 1), ${column})`

export async function GET(request: NextRequest) {
  void ensureVoucherIndexes().catch(() => undefined)
  try {
    const denied = await reportAccessDenied(request, [SECTION])
    if (denied) return denied
    await ensureRestaurantTables(); await ensureRestaurantCustodyTables()
    const params = request.nextUrl.searchParams

    if (params.get("meta") === "1") {
      const [locations, users] = await Promise.all([
        sql`SELECT id, name FROM restaurant_locations_tbl WHERE status <> 3 ORDER BY name`,
        sql.unsafe(`SELECT DISTINCT s.user_id AS code, ${userName("s.user_id")} AS name FROM restaurant_sessions_tbl s ORDER BY 2`),
      ])
      // خيارات ReportMultiChoice تحتاج معرّفاً رقمياً — المستخدم معرّفه نص، فيُرقَّم هنا ويُرسل رمزه
      return NextResponse.json({ locations, users: (users as any[]).map((row, index) => ({ id: index + 1, code: String(row.code), name: String(row.name) })) })
    }

    const sessionId = Number(params.get("session_id")) || 0
    if (sessionId) {
      const details: any = await restaurantSessionDetailsById(sessionId)
      if (!details) return NextResponse.json({ error: "الوردية غير موجودة" }, { status: 404 })
      const [info, invoices] = await Promise.all([
        sql.unsafe(`
          SELECT l.name AS location_name, b.branch_name, c.currency_code, c.currency_name,
            ${userName("s.user_id")} AS user_name, ${userName("s.handover_to_user_id")} AS handover_to_user,
            (SELECT ${userName("src.user_id")} FROM restaurant_sessions_tbl src WHERE src.id = s.received_from_session_id) AS received_from_user
          FROM restaurant_sessions_tbl s
          LEFT JOIN restaurant_locations_tbl l ON l.id = s.location_id
          LEFT JOIN branches b ON b.id = l.branch_id
          LEFT JOIN currency c ON c.id = l.currency_id
          WHERE s.id = $1`, [sessionId]),
        sql`
          SELECT rp.id, rp.vch_code, rp.amount, rp.created_at, o.order_no, o.order_type, o.takeaway_name,
            (SELECT string_agg(DISTINCT t.name, ' + ') FROM restaurant_order_tables_tbl ot JOIN restaurant_tables_tbl t ON t.id = ot.table_id WHERE ot.order_id = o.id) AS tables,
            COALESCE((SELECT json_agg(json_build_object('method', p.payment_method, 'amount', p.amount)) FROM pos_sale_payments_tbl p WHERE p.voucher_id = rp.voucher_id), '[]'::json) AS payments,
            COALESCE(v.status, 1) = 3 AS cancelled
          FROM restaurant_order_payments_tbl rp
          JOIN restaurant_orders_tbl o ON o.id = rp.order_id
          LEFT JOIN voucher_header_tbl v ON v.id = rp.voucher_id
          WHERE rp.session_id = ${sessionId}
          ORDER BY rp.created_at, rp.id
          LIMIT 2000`,
      ])
      return NextResponse.json({ session: { ...details, ...(info as any[])[0] }, invoices })
    }

    const today = new Date().toISOString().slice(0, 10)
    const from = isoDate(params.get("from_date"), `${today.slice(0, 7)}-01`)
    const to = isoDate(params.get("to_date"), today)
    const locationIds = ids(params.get("location_ids"))
    const userIds = String(params.get("user_ids") || "").split(",").map((value) => value.trim()).filter(Boolean).slice(0, 200)
    const statuses = String(params.get("statuses") || "").split(",").filter((status) => STATUSES.includes(status))

    const rows = await sql.unsafe(`
      SELECT s.id, s.shift_guid::text AS shift_guid, s.status, s.opened_at, s.closed_at,
        l.name AS location_name, b.branch_name, c.currency_code,
        ${userName("s.user_id")} AS user_name, ${userName("s.handover_to_user_id")} AS handover_to_user,
        (SELECT ${userName("src.user_id")} FROM restaurant_sessions_tbl src WHERE src.id = s.received_from_session_id) AS received_from_user,
        COALESCE(s.opening_cash, 0) AS opening_cash, COALESCE(s.expected_cash, 0) AS expected_cash,
        s.counted_cash, s.handover_amount,
        CASE WHEN s.counted_cash IS NOT NULL THEN s.counted_cash - COALESCE(s.expected_cash, 0) END AS cash_difference,
        sales.invoices, sales.net_sales, mov.cash_in, mov.cash_out
      FROM restaurant_sessions_tbl s
      LEFT JOIN restaurant_locations_tbl l ON l.id = s.location_id
      LEFT JOIN branches b ON b.id = l.branch_id
      LEFT JOIN currency c ON c.id = l.currency_id
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS invoices, COALESCE(SUM(rp.amount), 0) AS net_sales
        FROM restaurant_order_payments_tbl rp LEFT JOIN voucher_header_tbl v ON v.id = rp.voucher_id
        WHERE rp.session_id = s.id AND COALESCE(v.status, 1) <> 3
      ) sales ON TRUE
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(amount) FILTER (WHERE movement_type = 'cash_in'), 0) AS cash_in,
          COALESCE(SUM(amount) FILTER (WHERE movement_type = 'cash_out'), 0) AS cash_out
        FROM restaurant_cash_movements_tbl WHERE session_id = s.id
      ) mov ON TRUE
      WHERE s.opened_at::date BETWEEN $1::date AND $2::date
        AND (cardinality($3::int[]) = 0 OR s.location_id = ANY($3::int[]))
        AND (cardinality($4::text[]) = 0 OR s.user_id = ANY($4::text[]))
        AND (cardinality($5::text[]) = 0 OR s.status = ANY($5::text[]))
      ORDER BY s.opened_at DESC, s.id DESC
      LIMIT 2000`, [from, to, locationIds, userIds, statuses])
    return NextResponse.json({ rows, from, to })
  } catch (error) {
    console.error("[reports/restaurant-custody] failed", error)
    return NextResponse.json({ error: "تعذر تحميل تقرير عهد المطعم" }, { status: 500 })
  }
}
