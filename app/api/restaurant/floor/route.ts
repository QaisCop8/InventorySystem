import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { authorizeRestaurant, errorStatus } from "@/lib/restaurant"
import { stuckTicketCount, waiterName } from "@/lib/restaurant-waiters"
import { paidWaitingOrders, pendingGuestRequests } from "@/lib/restaurant-guest-orders"
import { licenseBlockedMessage, licensedChecker } from "@/lib/company-license"
import { ensureRestaurantCustodyTables } from "@/lib/restaurant-custody"
import { locationAccessChecker } from "@/lib/restaurant-location-users"

// لوحة الطاولات للفرع النشط: المواقع النشطة وطاولاتها وحالة كل طاولة (الطلب المفتوح، المتبقي، الطاولات المدموجة)
// + صلاحيات المطعم الفعّالة للمستخدم على هذا الفرع (لإظهار/إخفاء الأزرار؛ الخادم يفرضها في api/restaurant/orders)
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeRestaurant(request, [])
    if (!auth.ok) return auth.response
    // مستخدمو المواقع: موقع مقيّد بمستخدمين لا يظهر (ولا طاولاته وطلباته) لغيرهم
    const canUse = await locationAccessChecker(auth.userId)
    const [allLocations, allTables, allTakeaways] = await Promise.all([
      sql`
        SELECT l.id, l.code, l.name, l.color, l.updated_at AS settings_at, l.takeaway_only, l.takeaway_skip_customer_info, l.takeaway_direct_pay,
               (l.warehouse_id IS NOT NULL AND l.currency_id IS NOT NULL AND l.price_category_id IS NOT NULL AND l.sales_book_id IS NOT NULL) AS configured
        FROM restaurant_locations_tbl l
        WHERE l.status = 1 AND l.branch_id = ${auth.branchId}
        ORDER BY l.sort_order, l.id
      `,
      sql`
        SELECT t.id, t.name, t.seats, t.shape, t.location_id,
               o.id AS order_id, o.order_no, o.guests, o.opened_at, o.revision, ot.is_primary,
               COALESCE(us.full_name, us.username, o.opened_by) AS opened_by_name,
               o.waiter_id, COALESCE(NULLIF(wu.full_name, ''), wu.username, o.waiter_id) AS waiter_name, o.bill_requested_at, o.kitchen_status, o.kitchen_changed_at, o.kitchen_reason,
               COALESCE(totals.remaining, 0) AS remaining, COALESCE(totals.items, 0) AS items_count,
               COALESCE(paid.amount, 0) AS paid_amount,
               mates.names AS merged_with
        FROM restaurant_tables_tbl t
        JOIN restaurant_locations_tbl l ON l.id = t.location_id AND l.status = 1 AND l.branch_id = ${auth.branchId}
        LEFT JOIN restaurant_order_tables_tbl ot ON ot.table_id = t.id AND ot.active
        LEFT JOIN restaurant_orders_tbl o ON o.id = ot.order_id AND o.status = 'open'
        LEFT JOIN user_settings us ON us.user_id::text = o.opened_by
        LEFT JOIN user_settings wu ON wu.user_id::text = o.waiter_id
        LEFT JOIN LATERAL (
          SELECT ROUND(SUM(GREATEST(i.quantity - i.paid_quantity, 0) * i.price * (1 - i.discount / 100)), 2) AS remaining,
                 COUNT(*) FILTER (WHERE i.quantity - i.paid_quantity > 0) AS items
          FROM restaurant_order_items_tbl i WHERE i.order_id = o.id
        ) totals ON o.id IS NOT NULL
        LEFT JOIN LATERAL (SELECT SUM(amount) AS amount FROM restaurant_order_payments_tbl WHERE order_id = o.id) paid ON o.id IS NOT NULL
        LEFT JOIN LATERAL (
          SELECT string_agg(t2.name, ' + ' ORDER BY t2.sort_order, t2.id) AS names
          FROM restaurant_order_tables_tbl ot2 JOIN restaurant_tables_tbl t2 ON t2.id = ot2.table_id
          WHERE ot2.order_id = o.id AND ot2.active AND ot2.table_id <> t.id
        ) mates ON o.id IS NOT NULL
        WHERE t.status = 1 AND (l.takeaway_only IS NOT TRUE OR o.id IS NOT NULL) -- «سفري فقط»: طاولاته مخفية (إلا طلب مفتوح قديم)
        ORDER BY l.sort_order, l.id, t.sort_order, t.id
      `,
      // الطلبات السفرية المفتوحة (بلا طاولات)
      sql`
        SELECT o.id AS order_id, o.order_no, o.takeaway_name, o.location_id, o.opened_at, o.revision,
               COALESCE(us.full_name, us.username, o.opened_by) AS opened_by_name,
               o.waiter_id, COALESCE(NULLIF(wu.full_name, ''), wu.username, o.waiter_id) AS waiter_name, o.bill_requested_at, o.kitchen_status, o.kitchen_changed_at, o.kitchen_reason,
               COALESCE(totals.remaining, 0) AS remaining, COALESCE(totals.items, 0) AS items_count,
               COALESCE(paid.amount, 0) AS paid_amount
        FROM restaurant_orders_tbl o
        LEFT JOIN user_settings us ON us.user_id::text = o.opened_by
        LEFT JOIN user_settings wu ON wu.user_id::text = o.waiter_id
        LEFT JOIN LATERAL (
          SELECT ROUND(SUM(GREATEST(i.quantity - i.paid_quantity, 0) * i.price * (1 - i.discount / 100)), 2) AS remaining,
                 COUNT(*) FILTER (WHERE i.quantity - i.paid_quantity > 0) AS items
          FROM restaurant_order_items_tbl i WHERE i.order_id = o.id
        ) totals ON TRUE
        LEFT JOIN LATERAL (SELECT SUM(amount) AS amount FROM restaurant_order_payments_tbl WHERE order_id = o.id) paid ON TRUE
        WHERE o.branch_id = ${auth.branchId} AND o.status = 'open' AND o.order_type = 'takeaway'
        ORDER BY o.opened_at
      `,
    ])
    // خارج الترخيص: الموقع يختفي، إلا ما عليه طلب مفتوح أو عهدة لهذا المستخدم حتى تُنهى؛ ومن طاولاته المشغولة فقط
    const licensed = await licensedChecker("restaurant_locations")
    const allowedLocations = allLocations.filter((row: any) => canUse(row.id))
    const blocked = allowedLocations.filter((row: any) => !licensed(row.id))
    const held = new Set<number>()
    if (blocked.length) {
      await ensureRestaurantCustodyTables()
      for (const row of await sql`
        SELECT location_id FROM restaurant_orders_tbl WHERE status = 'open' AND branch_id = ${auth.branchId}
        UNION SELECT location_id FROM restaurant_sessions_tbl
        WHERE (status = 'open' AND user_id = ${auth.userId}) OR (status = 'handover_pending' AND (handover_to_user_id IS NULL OR handover_to_user_id = ${auth.userId}))`) held.add(Number(row.location_id))
    }
    const locations = allowedLocations.filter((row: any) => licensed(row.id) || held.has(Number(row.id)))
    const tables = allTables.filter((row: any) => canUse(row.location_id) && (licensed(row.location_id) || row.order_id))
    const takeaways = allTakeaways.filter((row: any) => canUse(row.location_id))
    return NextResponse.json({
      branch_id: auth.branchId,
      permissions: auth.permissions,
      // المستخدم الفعلي (النادل المبدَّل إليه برمز PIN أو مستخدم الجهاز) — لتمييز طاولاته على اللوحة
      me: { id: auth.userId, name: await waiterName(auth.userId), switched: auth.userId !== auth.deviceUserId },
      kitchen_stuck: await stuckTicketCount(auth.branchId).catch(() => 0),
      // طلبات الزبائن من QR الطاولة بانتظار التأكيد (lib/restaurant-guest-orders.ts)
      guest_requests: (await pendingGuestRequests(auth.branchId).catch(() => [])).filter((row: any) => canUse(row.location_id)),
      paid_waiting: (await paidWaitingOrders(auth.branchId).catch(() => [])).filter((row: any) => canUse(row.location_id)),
      locations,
      ...(blocked.length && !locations.length ? { license_blocked: licenseBlockedMessage("restaurant_locations") } : {}),
      tables: tables.map((row: any) => ({
        ...row,
        remaining: Number(row.remaining) || 0,
        paid_amount: Number(row.paid_amount) || 0,
        items_count: Number(row.items_count) || 0,
      })),
      takeaways: takeaways.map((row: any) => ({
        ...row,
        remaining: Number(row.remaining) || 0,
        paid_amount: Number(row.paid_amount) || 0,
        items_count: Number(row.items_count) || 0,
      })),
      server_time: new Date().toISOString(),
    })
  } catch (error) {
    console.error("restaurant floor GET", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل الطاولات" }, { status: errorStatus(error) })
  }
}
