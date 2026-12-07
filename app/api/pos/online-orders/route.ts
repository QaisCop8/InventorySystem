import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { canUsePosCashierPermission, ensurePosTables, getPosPoint, posPermissionDenied, requestUserId } from "../_lib"
import { GuestOrderError } from "@/lib/restaurant-guest-orders"
import { ensureStoreOrderTables, openStoreOrders, storeQrToken, updateStoreOrder } from "@/lib/pos-online-orders"

// «طلبات الزبائن» في الكاشير — الطلب أونلاين من المتجر (lib/pos-online-orders.ts):
//   GET ?point_id=  ⇐ الطلبات المفتوحة + إعداد المتجر (مفعّل/توصيل/ملاحظة) + رابط الصفحة /s/<token>
//   POST {point_id, action: accept|ready|done|reject, id, reason?, voucher_id?}  ⇐ معالجة طلب (صلاحية استخدام الكاشير)
//   POST {point_id, action: "settings", online_ordering, online_delivery, note} / {action: "regenerate"} ⇐ صلاحية تعديل نقطة البيع
async function loadPoint(request: NextRequest, pointId: number) {
  const userId = requestUserId(request)
  if (!pointId || !userId) return { response: NextResponse.json({ error: "نقطة البيع والمستخدم مطلوبان" }, { status: 400 }) }
  await ensurePosTables(); await ensureStoreOrderTables()
  const point = await getPosPoint(pointId, userId)
  if (!point) return { response: NextResponse.json({ error: "نقطة البيع غير متاحة لهذا المستخدم" }, { status: 403 }) }
  if (!await canUsePosCashierPermission(userId, Number(point.branch_id), "access")) return { response: posPermissionDenied("access", "لا توجد لديك صلاحية استخدام الكاشير على هذا الفرع") }
  return { point, userId }
}

async function storeInfo(pointId: number) {
  const [row] = await sql`SELECT online_ordering, online_delivery, online_store_note FROM pos_points_tbl WHERE id = ${pointId}` as any[]
  return { online_ordering: row?.online_ordering === true, online_delivery: row?.online_delivery === true, note: String(row?.online_store_note || ""), path: `/s/${await storeQrToken(pointId)}` }
}

function failure(error: unknown, fallback: string) {
  if (error instanceof GuestOrderError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error("pos online-orders", error)
  return NextResponse.json({ error: error instanceof Error ? error.message : fallback }, { status: 500 })
}

export async function GET(request: NextRequest) {
  try {
    const loaded = await loadPoint(request, Number(request.nextUrl.searchParams.get("point_id")) || 0)
    if (loaded.response) return loaded.response
    const pointId = Number(loaded.point.id)
    // ?count=1 ⇐ للاستطلاع الدوري الخفيف (عدد المعلّق فقط)
    if (request.nextUrl.searchParams.get("count")) {
      const [row] = await sql`SELECT COUNT(*) FILTER (WHERE o.status = 'pending')::int AS pending, COUNT(*)::int AS open, MAX(o.id) AS last_id FROM pos_online_orders_tbl o
        WHERE o.point_id = ${pointId} AND o.status IN ('pending','accepted','ready') AND o.created_at > NOW() - INTERVAL '3 days'
          AND (o.draft_id IS NULL OR NOT EXISTS (SELECT 1 FROM pos_sale_drafts_tbl d WHERE d.id = o.draft_id AND d.status = 'draft'))` as any[]
      return NextResponse.json({ pending: Number(row?.pending) || 0, open: Number(row?.open) || 0, last_id: Number(row?.last_id) || 0 })
    }
    return NextResponse.json({ orders: await openStoreOrders(pointId), store: await storeInfo(pointId) })
  } catch (error) {
    return failure(error, "تعذر تحميل طلبات الزبائن")
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    const loaded = await loadPoint(request, Number(body?.point_id) || 0)
    if (loaded.response) return loaded.response
    const { point, userId } = loaded
    const pointId = Number(point.id)
    const action = String(body?.action || "")
    if (action === "settings" || action === "regenerate") {
      if (!await canUsePosCashierPermission(userId, Number(point.branch_id), "editPoint")) return posPermissionDenied("editPoint", "لا توجد لديك صلاحية تعديل تعريف نقطة البيع لهذا الفرع")
      if (action === "regenerate") await storeQrToken(pointId, true)
      else await sql`
        UPDATE pos_points_tbl SET online_ordering = ${body.online_ordering === true}, online_delivery = ${body.online_delivery === true},
          online_store_note = ${String(body.note || "").trim().slice(0, 300) || null}, updated_at = NOW()
        WHERE id = ${pointId}`
      return NextResponse.json({ store: await storeInfo(pointId) })
    }
    const id = Number(body?.id) || 0
    if (!id) return NextResponse.json({ error: "الطلب غير محدد" }, { status: 400 })
    const saved = await updateStoreOrder(pointId, id, action, userId, { reason: body?.reason, voucherId: Number(body?.voucher_id) || null })
    return NextResponse.json({ ok: true, order: saved })
  } catch (error) {
    return failure(error, "تعذر تنفيذ العملية")
  }
}
