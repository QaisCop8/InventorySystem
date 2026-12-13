import { NextResponse } from "next/server"
import { getManagementSession } from "@/lib/management-auth"
import managementSql, { ensureManagementTables } from "@/lib/management-db"
import { setCompanyLoginCode } from "@/lib/company-login"

// تغيير «رمز الشركة» المستخدَم للدخول باسم المستخدم — لمالك الشركة أو مسؤول المنصة فقط.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await ensureManagementTables()
    const session = await getManagementSession()
    if (!session) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const companyId = Number((await params).id)
    if (!Number.isInteger(companyId) || companyId <= 0) return NextResponse.json({ error: "الشركة غير صالحة" }, { status: 400 })

    if (!session.is_platform_admin) {
      const owner = await managementSql`
        SELECT 1 FROM user_company
        WHERE user_id = ${session.id} AND company_id = ${companyId} AND role = 'owner' AND COALESCE(is_active, true) = true
      `
      if (!owner.length) return NextResponse.json({ error: "تغيير رمز الشركة متاح لمالك الشركة فقط" }, { status: 403 })
    }

    const body = await request.json().catch(() => ({}))
    const result = await setCompanyLoginCode(companyId, String(body.code ?? ""))
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
    return NextResponse.json({ success: true, code: result.code })
  } catch (error) {
    console.error("[management/companies/login-code] error:", error)
    return NextResponse.json({ error: "تعذّر حفظ رمز الشركة" }, { status: 500 })
  }
}
