import { type NextRequest, NextResponse } from "next/server"
import { requireTaskPermission } from "../_auth"
import { requirePermissionByName } from "@/lib/tenant-auth"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { getOrderPipeline } from "@/lib/task-orders"

// خط سير الطلبيات: كل المراحل في شاشة واحدة. الدخول بصلاحية الشاشة، وكل مرحلة/إجراء يبقى بصلاحيته الأصلية
// (المسودات، التأكيد، الاعتماد) — can يخبر الواجهة بما تُظهره، والمسارات الأصلية تتحقق من جديد عند التنفيذ.
export async function GET(request: NextRequest) {
  try {
    const denied = await requireTaskPermission(request, "task_order_pipeline", "access")
    if (denied) return denied
    const byName = async (name: string) => (await requirePermissionByName(request, name)).ok
    const byFamily = async (family: Parameters<typeof authorizeTransaction>[1], action: Parameters<typeof authorizeTransaction>[2]) =>
      (await authorizeTransaction(request, family, action)).ok
    const [viewDrafts, createDraft, editDraft, confirm, approve] = await Promise.all([
      byName("استعلام مسودة طلبية مبيعات"),
      byName("إضافة مسودة طلبية مبيعات"),
      byName("تعديل مسودة طلبية مبيعات"),
      byName("تأكيد مسودة الطلبية وتحويلها لطلبية مبيعات"),
      byFamily("task_order_approval", "post"),
    ])
    const { searchParams } = new URL(request.url)
    const data = await getOrderPipeline({ search: searchParams.get("search") || undefined, includeDrafts: viewDrafts })
    return NextResponse.json({ ...data, can: { view_drafts: viewDrafts, create_draft: createDraft, edit_draft: editDraft, confirm, approve } })
  } catch (error) {
    console.error("Error fetching order pipeline:", error)
    return NextResponse.json({ error: "فشل في جلب خط سير الطلبيات" }, { status: 500 })
  }
}
