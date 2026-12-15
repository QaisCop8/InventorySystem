import { type NextRequest, NextResponse } from "next/server"
import { requireTaskPermission } from "../_auth"
import { getTaskAnalytics } from "@/lib/task-orders"

// تحليل الاختناقات وزمن الدورة والانتظار: ?from=YYYY-MM-DD&to=YYYY-MM-DD&workflow=اسم سير العمل
export async function GET(request: NextRequest) {
  try {
    const denied = await requireTaskPermission(request, "task_order_analytics", "access")
    if (denied) return denied
    const { searchParams } = new URL(request.url)
    const data = await getTaskAnalytics({
      from: searchParams.get("from"),
      to: searchParams.get("to"),
      workflow: searchParams.get("workflow"),
    })
    return NextResponse.json(data)
  } catch (error: any) {
    console.error("Error fetching task analytics:", error)
    const message = error?.message === "تاريخ البداية بعد تاريخ النهاية" ? error.message : "فشل في جلب تحليل الاختناقات"
    return NextResponse.json({ error: message }, { status: message === error?.message ? 400 : 500 })
  }
}
