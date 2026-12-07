import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { canUsePosCashierPermission, posPermissionDenied, ensurePosTables, getOpenPosSession, getPosPoint, requestUserId } from "../_lib"
import { ensureDraftOrderLink, linkOrderToDraft } from "@/lib/pos-online-orders"

const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback

export async function GET(request: NextRequest) {
  try {
    await ensurePosTables(); await ensureDraftOrderLink()
    const pointId = Number(request.nextUrl.searchParams.get("point_id") || 0)
    const userId = requestUserId(request)
    if (!pointId || !userId) return NextResponse.json({ error: "نقطة البيع والمستخدم مطلوبان" }, { status: 400 })
    const point = await getPosPoint(pointId, userId)
    if (!point) return NextResponse.json({ error: "نقطة البيع غير متاحة" }, { status: 403 })
    if (!await canUsePosCashierPermission(userId, Number(point.branch_id), "drafts"))return posPermissionDenied("drafts","لا توجد لديك صلاحية إدارة مسودات الكاشير على هذا الفرع")
    const rows = await sql`
      SELECT d.id,d.draft_code,d.customer_id,d.salesman_id,d.mode,d.note,d.discount_value,d.items,d.created_at,d.updated_at,d.online_order_id,
             COALESCE(a.name,'عميل نقدي') customer_name
      FROM pos_sale_drafts_tbl d
      LEFT JOIN account_tbl a ON a.id=d.customer_id
      WHERE d.pos_point_id=${pointId} AND d.user_id=${Number(userId)} AND d.status='draft'
      ORDER BY d.updated_at DESC,d.id DESC
    `
    return NextResponse.json({ rows })
  } catch (error) {
    return NextResponse.json({ error: errorText(error, "تعذر تحميل مسودات الكاشير") }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensurePosTables(); await ensureDraftOrderLink()
    const data = await request.json()
    const draftId = Number(data.id || 0)
    if (!Number.isSafeInteger(draftId) || draftId < 0 || (request.method === "PUT" && !draftId)) {
      return NextResponse.json({ error: "معرف المسودة غير صالح" }, { status: 400 })
    }
    const pointId = Number(data.pos_point_id || 0)
    const userId = requestUserId(request)
    if (!pointId || !userId || !Array.isArray(data.items) || !data.items.length) return NextResponse.json({ error: "بيانات المسودة غير مكتملة" }, { status: 400 })
    const point = await getPosPoint(pointId, userId)
    if (!point) return NextResponse.json({ error: "نقطة البيع غير متاحة" }, { status: 403 })
    if (!await canUsePosCashierPermission(userId, Number(point.branch_id), "drafts"))return posPermissionDenied("drafts","لا توجد لديك صلاحية إدارة مسودات الكاشير على هذا الفرع")
    const session = await getOpenPosSession(pointId, userId)
    const onlineOrderId = String(data.pos_mode || "sale") === "sale" && Number(data.online_order_id) > 0 ? Number(data.online_order_id) : null
    if (!session) return NextResponse.json({ error: "يجب فتح العهدة قبل حفظ المسودة" }, { status: 400 })
    if (draftId) {
      const rows = await sql`
        UPDATE pos_sale_drafts_tbl SET
          pos_session_id=${Number(session.id)},customer_id=${Number(data.pos_customer_id)||null},
          salesman_id=${Number(data.salesman_id)||null},mode=${String(data.pos_mode||"sale")},
          note=${String(data.note||"")},discount_value=${Number(data.discount_value||0)},
          items=${JSON.stringify(data.items)}::jsonb,online_order_id=COALESCE(${onlineOrderId},online_order_id),updated_at=NOW()
        WHERE id=${draftId} AND pos_point_id=${pointId} AND user_id=${Number(userId)} AND status='draft'
        RETURNING *
      `
      if (!rows.length) return NextResponse.json({ error: "المسودة غير موجودة أو لم تعد قابلة للتعديل" }, { status: 409 })
      if (onlineOrderId) await linkOrderToDraft(pointId, onlineOrderId, draftId, userId)
      return NextResponse.json(rows[0])
    }
    const code = `TMP-${Date.now().toString(36).toUpperCase()}`
    const rows = await sql`
      INSERT INTO pos_sale_drafts_tbl(draft_code,pos_point_id,pos_session_id,user_id,customer_id,salesman_id,mode,note,discount_value,items,online_order_id)
      VALUES(${code},${pointId},${Number(session.id)},${Number(userId)},${Number(data.pos_customer_id)||null},${Number(data.salesman_id)||null},${String(data.pos_mode||"sale")},${String(data.note||"")},${Number(data.discount_value||0)},${JSON.stringify(data.items)}::jsonb,${onlineOrderId})
      RETURNING *
    `
    // طلب أونلاين من المتجر محمّل في هذه المسودة ⇐ يخرج من «طلبات الزبائن» حتى تُحفظ الفاتورة أو تُحذف المسودة
    if (onlineOrderId) await linkOrderToDraft(pointId, onlineOrderId, Number(rows[0].id), userId)
    return NextResponse.json(rows[0], { status: 201 })
  } catch (error) {
    return NextResponse.json({ error: errorText(error, "تعذر حفظ مسودة الكاشير") }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  return POST(request)
}

export async function DELETE(request: NextRequest) {
  try {
    await ensurePosTables(); await ensureDraftOrderLink()
    const id = Number(request.nextUrl.searchParams.get("id") || 0)
    const userId = requestUserId(request)
    if (!id || !userId) return NextResponse.json({ error: "معرف المسودة غير صالح" }, { status: 400 })
    const draft = (await sql`SELECT pos_point_id FROM pos_sale_drafts_tbl WHERE id=${id} AND user_id=${Number(userId)} AND status='draft'`)[0]
    if (!draft) return NextResponse.json({ error: "المسودة غير موجودة" }, { status: 404 })
    const point = await getPosPoint(Number(draft.pos_point_id), userId)
    if (!point) return NextResponse.json({ error: "نقطة البيع غير متاحة" }, { status: 403 })
    if (!await canUsePosCashierPermission(userId, Number(point.branch_id), "drafts"))return posPermissionDenied("drafts","لا توجد لديك صلاحية إدارة مسودات الكاشير على هذا الفرع")
    const rows = await sql`UPDATE pos_sale_drafts_tbl SET status='cancelled',updated_at=NOW() WHERE id=${id} AND user_id=${Number(userId)} AND status='draft' RETURNING id`
    if (!rows.length) return NextResponse.json({ error: "المسودة غير موجودة" }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (error) {
    return NextResponse.json({ error: errorText(error, "تعذر حذف المسودة") }, { status: 500 })
  }
}
