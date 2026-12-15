import { type NextRequest, NextResponse } from "next/server"
import { requireTaskPermission } from "../_auth"
import { authorizeAnyTransaction } from "@/lib/transaction-permissions"
import { getOrderTracking, listTrackedOrders } from "@/lib/task-orders"

// متتبع الطلبيات: ?id= لطلبية واحدة، وإلا القائمة (status=open|done|all، search).
// تفاصيل طلبية واحدة تُفتح أيضاً من «خط سير الطلبيات» فيكفي الدخول لإحدى الشاشتين.
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const id = Number(searchParams.get("id") || 0)
    if (id > 0) {
      const allowed = await authorizeAnyTransaction(request, ["task_order_tracker", "task_order_pipeline"], "access")
      if (!allowed.ok) return allowed.response
      const order = await getOrderTracking(id)
      if (!order) return NextResponse.json({ error: "الطلبية غير موجودة" }, { status: 404 })
      return NextResponse.json(order)
    }
    const denied = await requireTaskPermission(request, "task_order_tracker", "access")
    if (denied) return denied
    const status = searchParams.get("status")
    const rows = await listTrackedOrders({
      search: searchParams.get("search") || undefined,
      status: status === "done" || status === "all" ? status : "open",
    })
    return NextResponse.json(rows)
  } catch (error) {
    console.error("Error fetching order tracking:", error)
    return NextResponse.json({ error: "فشل في جلب متابعة الطلبيات" }, { status: 500 })
  }
}
