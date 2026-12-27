import { NextResponse, type NextRequest } from "next/server"
import { getSessionUser } from "@/lib/tenant-auth"
import { loadOverview } from "@/lib/dashboard-overview"
import { dashboardBranches, prepareDashboardTables } from "@/lib/dashboard-access"

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await prepareDashboardTables()

    const { allowed, branchIds, scopeAll } = await dashboardBranches(request, user.user_id)
    if (!branchIds.length) return NextResponse.json({ error: "لا توجد فروع متاحة" }, { status: 403 })

    return NextResponse.json(await loadOverview(branchIds, branchIds.length > 1 || scopeAll, allowed.length > 1))
  } catch (error) {
    console.error("[dashboard/overview]", error)
    return NextResponse.json({ error: "تعذر تحميل بيانات لوحة المعلومات" }, { status: 500 })
  }
}
