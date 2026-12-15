import { type NextRequest, NextResponse } from "next/server"
import { requireTaskPermission } from "../../_auth"
import { listConditionAttributes } from "@/lib/task-orders"

// مصمم سير العمل: السمات المتاحة لشروط الانتقال وقيمها المعروفة
export async function GET(request: NextRequest) {
  try {
    const denied = await requireTaskPermission(request, "task_orders_admin", "access")
    if (denied) return denied
    return NextResponse.json(await listConditionAttributes())
  } catch (error) {
    console.error("Error listing workflow condition attributes:", error)
    return NextResponse.json({ error: "فشل في جلب سمات الأصناف" }, { status: 500 })
  }
}
