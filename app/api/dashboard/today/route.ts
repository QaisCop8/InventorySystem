import { NextResponse, type NextRequest } from "next/server"
import { getSessionUser, requirePermissionByName } from "@/lib/tenant-auth"
import { deniedAccountIds } from "@/lib/account-access"
import { reportAccessDenied } from "@/lib/report-permissions"
import { transactionPermissionName } from "@/lib/transaction-permission-definitions"
import { dashboardBranches, prepareDashboardTables } from "@/lib/dashboard-access"
import { resolveCurrentDbName } from "@/lib/database"
import { loadCashBoxes, loadDueCheques, loadLateCustomers, loadPendingVouchers, type DashboardToday } from "@/lib/dashboard-today"

// التأخر يتغيّر بالأيام وحسابه يمر على كل حركات العملاء: يُخزَّن 5 دقائق لكل (شركة، فروع، حسابات ممنوعة)، وزر التحديث يتجاوزه.
const LATE_CACHE_MS = 5 * 60_000
const lateCache = new Map<string, { at: number; value: ReturnType<typeof loadLateCustomers> }>()
async function cachedLateCustomers(branchIds: number[], denied: number[], fresh: boolean) {
  const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b).join(",")
  const key = `${await resolveCurrentDbName()}|${sorted(branchIds)}|${sorted(denied)}`
  const entry = lateCache.get(key)
  if (entry && !fresh && Date.now() - entry.at < LATE_CACHE_MS) return entry.value
  const value = loadLateCustomers(branchIds, denied)
  lateCache.set(key, { at: Date.now(), value })
  value.catch(() => { if (lateCache.get(key)?.value === value) lateCache.delete(key) })
  if (lateCache.size > 200) lateCache.delete(lateCache.keys().next().value as string)
  return value
}

// «عمل اليوم» في الشاشة الرئيسية — منفصل عن overview كي لا ينتظر أحدهما الآخر.
// كل قسم حسّاس يتبع صلاحية شاشته/تقريره: بلا صلاحية يعود null فلا يظهر القسم أصلاً.
export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await prepareDashboardTables()
    const { allowed, branchIds } = await dashboardBranches(request, user.user_id)
    if (!branchIds.length) return NextResponse.json({ error: "لا توجد فروع متاحة" }, { status: 403 })

    // بالتتابع: كلاهما قد يزامن تعريفات الصلاحيات أول مرة
    const denied = [...(await deniedAccountIds(request))]
    const canCheques = (await requirePermissionByName(request, transactionPermissionName("cheque_register", "view"))).ok
    const canLate = !(await reportAccessDenied(request, ["receivables-aging-report"]))
    const canCash = !(await reportAccessDenied(request, ["cash-flow-dashboard"]))

    const [cheques, pending, late, cash] = await Promise.all([
      canCheques ? loadDueCheques(branchIds, denied) : null,
      loadPendingVouchers(branchIds, denied),
      // العميل قد يشتري من فرع ويدفع في آخر: التأخر يُحسب دائماً على كل فروع المستخدم
      canLate ? cachedLateCustomers(allowed, denied, request.nextUrl.searchParams.get("fresh") === "1") : null,
      canCash ? loadCashBoxes(branchIds, denied) : null,
    ])
    return NextResponse.json({ cheques, pending, late, cash } satisfies DashboardToday, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[dashboard/today]", error)
    return NextResponse.json({ error: "تعذر تحميل عمل اليوم" }, { status: 500 })
  }
}
