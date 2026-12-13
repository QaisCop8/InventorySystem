import { type NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { shouldUseSecureCookies } from "@/lib/cookie-security"
import { withTenantDb } from "@/lib/database"
import { authenticateByUsername } from "@/lib/auth"
import { createTenantSession, findActiveSessionElsewhere, type ActiveSessionElsewhere } from "@/lib/tenant-auth"
import { recordManagementLogin } from "@/lib/management-login-audit"
import { companyLoginBlockReason, findCompanyByLoginCode, managementIdentityBlocked } from "@/lib/company-login"

// تسجيل الدخول برمز الشركة + اسم المستخدم + كلمة المرور: يدخل الشركة مباشرة بلا جلسة إدارة (بلا «شركاتي»).
// نفس خطوات app/api/management/select-company بعد التحقق: جهاز واحد، جلسة الشركة، كوكي tenant_db، سجل الدخول.
const BAD_CREDENTIALS = "رمز الشركة أو اسم المستخدم أو كلمة المرور غير صحيحة"

export async function POST(request: NextRequest) {
  try {
    const data = await request.json().catch(() => ({}))
    const companyCode = String(data.companyCode || "").trim()
    const username = String(data.username || "").trim()
    const password = String(data.password || "")
    const replaceOtherDevices = data.force === true
    if (!companyCode || !username || !password) {
      return NextResponse.json({ error: "رمز الشركة واسم المستخدم وكلمة المرور مطلوبة" }, { status: 400 })
    }

    const ip = request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "unknown"
    const userAgent = request.headers.get("user-agent") || "unknown"

    const company = await findCompanyByLoginCode(companyCode)
    // رمز غير موجود ⇐ نفس رسالة كلمة المرور الخاطئة (لا نكشف أي الرموز موجودة)
    if (!company) return NextResponse.json({ error: BAD_CREDENTIALS }, { status: 401 })

    // شركة بلا قاعدة بعد (طلب معلَّق) ⇐ لا مستخدمين فيها أصلاً
    if (!company.db_name) return NextResponse.json({ error: BAD_CREDENTIALS }, { status: 401 })

    let activeElsewhere: ActiveSessionElsewhere | null = null
    let blocked = false
    const authResult = await withTenantDb(company.db_name, async () => {
      // حالة الشركة تُفحص بعد كلمة المرور حتى لا يعرف من لا يملك حساباً أنها موقوفة/منتهية
      const result = await authenticateByUsername(username, password, { ip, userAgent })
      if (!result.success || !result.user?.id) return result
      if (companyLoginBlockReason(company)) return result
      if (await managementIdentityBlocked(result.managementUserId, company.id)) { blocked = true; return result }
      if (!replaceOtherDevices) {
        activeElsewhere = await findActiveSessionElsewhere(String(result.user.id))
        if (activeElsewhere) return result
      }
      try {
        await createTenantSession(String(result.user.id), { ip, userAgent, replaceOtherDevices })
      } catch (sessionError) {
        console.error("[auth/company-login] Failed to create tenant session:", sessionError)
      }
      return result
    })

    if (!authResult.success || !authResult.user || !authResult.token) {
      return NextResponse.json({ error: authResult.error || BAD_CREDENTIALS }, { status: 401 })
    }
    const blockReason = companyLoginBlockReason(company)
    if (blockReason) return NextResponse.json({ error: blockReason }, { status: 403 })
    if (blocked) return NextResponse.json({ error: "تم إيقاف هذا الحساب — يرجى التواصل مع مسؤول الشركة" }, { status: 403 })
    if (activeElsewhere) {
      return NextResponse.json({
        error: "حسابك مسجَّل الدخول الآن من جهاز آخر",
        code: "active_elsewhere",
        device: activeElsewhere,
        account: { name: authResult.user.fullName || null, email: authResult.user.email || null },
      }, { status: 409 })
    }

    try {
      await recordManagementLogin({
        managementUserId: authResult.managementUserId ?? undefined,
        tenantUserId: authResult.user.id,
        // مستخدم بلا بريد (كاشير مثلاً): اسم المستخدم مكانه — السجل يتطلب هوية نصية
        email: authResult.user.email || authResult.user.username,
        name: authResult.user.fullName,
        companyId: Number(company.id),
        dbName: company.db_name!,
        loginType: "username",
        ipAddress: ip.split(",")[0].trim(),
        userAgent,
      })
    } catch (auditError) {
      console.error("[auth/company-login] Failed to write central login audit:", auditError)
    }

    const cookieStore = await cookies()
    cookieStore.set("tenant_db", company.db_name!, {
      httpOnly: true,
      secure: await shouldUseSecureCookies(),
      sameSite: "lax",
      path: "/",
    })

    return NextResponse.json({
      success: true,
      dbName: company.db_name,
      companyId: company.id,
      user: authResult.user,
      token: authResult.token,
    })
  } catch (error) {
    console.error("[auth/company-login] error:", error)
    return NextResponse.json({ error: "حدث خطأ أثناء تسجيل الدخول" }, { status: 500 })
  }
}
