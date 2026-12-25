import { NextResponse, type NextRequest } from "next/server"
import { withTenantDb } from "@/lib/database"
import { shouldUseSecureCookies } from "@/lib/cookie-security"
import { companyLoginBlockReason, findCompanyByLoginCode } from "@/lib/company-login"
import { ESS_COOKIE, ESS_SESSION_DAYS, EssError, essLogin } from "@/lib/employee-self-service"
import { clientIp } from "@/lib/rate-limit"

// دخول الخدمة الذاتية للموظف: رمز الشركة + اسم المستخدم + كلمة المرور (من تعريف الموظف) ⇒ كوكي ess_token
const BAD = "رمز الشركة أو اسم المستخدم أو كلمة المرور غير صحيحة"

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    const companyCode = String(body.companyCode || "").trim()
    const username = String(body.username || "").trim()
    const password = String(body.password || "")
    if (!companyCode || !username || !password) return NextResponse.json({ error: "رمز الشركة واسم المستخدم وكلمة المرور مطلوبة" }, { status: 400 })
    const company = await findCompanyByLoginCode(companyCode)
    if (!company?.db_name) return NextResponse.json({ error: BAD }, { status: 401 })
    const session = await withTenantDb(company.db_name, () =>
      essLogin(company.db_name!, username, password, { ip: clientIp(request), userAgent: request.headers.get("user-agent") || "" }))
    const blocked = companyLoginBlockReason(company)
    if (blocked) return NextResponse.json({ error: blocked }, { status: 403 })
    const response = NextResponse.json({ ok: true })
    response.cookies.set(ESS_COOKIE, session.token, {
      httpOnly: true, sameSite: "lax", path: "/", secure: await shouldUseSecureCookies(), maxAge: ESS_SESSION_DAYS * 24 * 3600,
    })
    return response
  } catch (error) {
    if (error instanceof EssError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("[ess/login]", error)
    return NextResponse.json({ error: "تعذر تسجيل الدخول" }, { status: 500 })
  }
}
