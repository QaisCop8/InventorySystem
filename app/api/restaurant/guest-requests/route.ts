import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { authorizeRestaurant, errorStatus, logRestaurant } from "@/lib/restaurant"
import { ensureGuestOrderTables, pendingGuestRequests } from "@/lib/restaurant-guest-orders"
import { assertLocationAccess, locationAccessChecker } from "@/lib/restaurant-location-users"

// طلبات الزبائن من QR الطاولة (lib/restaurant-guest-orders.ts) — جانب الموظفين في شاشة المطعم:
//   claim   ⇐ يحجز الطلب لهذا المستخدم (مرة واحدة — موظفان لا يقبلان نفس الطلب) ويعيد أسطره؛ الشاشة تفتح الطاولة وترسلها للمطبخ
//   link    ⇐ بعد الإرسال: يربط الطلب بطلب الطاولة (حالة الزبون «قيد التحضير» ثم «جاهز» من حالة المطبخ)
//   release ⇐ فشل الإرسال: يعود «بانتظار التأكيد»
//   reject  ⇐ رفض بسبب يظهر للزبون؛ done ⇐ نداء نادل/طلب حساب تمت تلبيته
export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeRestaurant(request, [])
    if (!auth.ok) return auth.response
    const canUse = await locationAccessChecker(auth.userId)
    return NextResponse.json({ requests: (await pendingGuestRequests(auth.branchId)).filter((row: any) => canUse(row.location_id)) })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل طلبات الزبائن" }, { status: errorStatus(error) })
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || "")
    const id = Number(body?.id) || 0
    if (!id) return NextResponse.json({ error: "الطلب غير محدد" }, { status: 400 })
    await ensureGuestOrderTables()
    const [row] = await sql`SELECT * FROM restaurant_guest_requests_tbl WHERE id = ${id}` as any[]
    if (!row) return NextResponse.json({ error: "الطلب غير موجود" }, { status: 404 })
    // طلب رابط الموقع (table_id = 0) يُقبل بفتح طلب سفري ⇐ صلاحية السفري بدل فتح الطاولة
    const auth = await authorizeRestaurant(request, action === "claim" ? [Number(row.table_id) ? "openTable" : "takeaway", "addItems"] : [], row.branch_id)
    if (!auth.ok) return auth.response
    await assertLocationAccess(auth.userId, row.location_id)

    if (action === "claim") {
      const [claimed] = await sql`
        UPDATE restaurant_guest_requests_tbl SET status = 'accepted', handled_by = ${auth.userId}, handled_at = NOW()
        WHERE id = ${id} AND status = 'pending' AND kind = 'order' RETURNING id` as any[]
      if (!claimed) return NextResponse.json({ error: "تمت معالجة هذا الطلب من مستخدم آخر" }, { status: 409 })
      return NextResponse.json({ id, table_id: Number(row.table_id), location_id: Number(row.location_id), lines: row.lines, note: row.note })
    }
    if (action === "link") {
      const orderId = Number(body?.order_id) || 0
      await sql`UPDATE restaurant_guest_requests_tbl SET order_id = ${orderId || null} WHERE id = ${id} AND status = 'accepted' AND handled_by = ${auth.userId}`
      if (orderId) await logRestaurant(orderId, "guest_order_accepted", { request_id: id, table_id: Number(row.table_id), count: Array.isArray(row.lines) ? row.lines.length : 0, total: Number(row.total) || 0 }, auth.userId)
      return NextResponse.json({ ok: true })
    }
    if (action === "release") {
      await sql`UPDATE restaurant_guest_requests_tbl SET status = 'pending', handled_by = NULL, handled_at = NULL WHERE id = ${id} AND status = 'accepted' AND order_id IS NULL AND handled_by = ${auth.userId}`
      return NextResponse.json({ ok: true })
    }
    if (action === "reject" || action === "done") {
      const reason = action === "reject" ? String(body?.reason || "").trim().slice(0, 200) || null : null
      const [updated] = await sql`
        UPDATE restaurant_guest_requests_tbl SET status = ${action === "reject" ? "rejected" : "done"}, reject_reason = ${reason}, handled_by = ${auth.userId}, handled_at = NOW()
        WHERE id = ${id} AND status = 'pending' RETURNING id` as any[]
      if (!updated) return NextResponse.json({ error: "تمت معالجة هذا الطلب من مستخدم آخر" }, { status: 409 })
      await logRestaurant(null, action === "reject" ? "guest_order_rejected" : "guest_call_done", { request_id: id, kind: row.kind, table_id: Number(row.table_id), reason }, auth.userId)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })
  } catch (error) {
    console.error("restaurant guest-requests POST", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تنفيذ العملية" }, { status: errorStatus(error) })
  }
}
