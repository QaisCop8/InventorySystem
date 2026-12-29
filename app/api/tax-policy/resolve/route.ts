import { NextResponse, type NextRequest } from "next/server"
import { getSessionUser } from "@/lib/tenant-auth"
import { ensureTables as ensureSalesTables } from "@/app/api/sales-vouchers/_lib"
import { resolveForVoucher } from "@/lib/tax-policy"

// السياسة المطبّقة على سند جديد — لأي مستخدم مسجّل (شاشات السندات تملأ بها القيم الافتراضية؛ الخادم يعيد حلّها عند الحفظ).
export async function GET(request: NextRequest) {
  try {
    if (!(await getSessionUser(request))) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureSalesTables()
    const params = request.nextUrl.searchParams
    const policy = await resolveForVoucher({
      date: params.get("date"), branchId: params.get("branch_id"), accountId: params.get("account_id"),
      vchType: Number(params.get("vch_type")) || 12, createdAt: params.get("created_at") || undefined,
    })
    return NextResponse.json({ policy })
  } catch (error) {
    console.error("[tax-policy/resolve]", error)
    return NextResponse.json({ error: "تعذر تحميل سياسة الضريبة" }, { status: 500 })
  }
}
