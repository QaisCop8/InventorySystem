import { type NextRequest, NextResponse } from "next/server"
import { resolveActingUserId, unauthenticated, requireTaskPermission } from "../../../_auth"
import { updateDoneQty } from "@/lib/task-orders"

// مركز العمل: تسجيل الكمية المنجزة لخطوة جارية
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const denied = await requireTaskPermission(request, "task_board", "access")
    if (denied) return denied
    const data = await request.json()
    const actingUserId = await resolveActingUserId(request)
    if (!actingUserId) return unauthenticated()
    const result = await updateDoneQty(Number(params.id), actingUserId, Number(data.done_qty))
    return NextResponse.json(result)
  } catch (error: any) {
    console.error("Error updating task progress:", error)
    return NextResponse.json({ error: error?.message || "فشل في تسجيل الكمية المنجزة" }, { status: 400 })
  }
}
