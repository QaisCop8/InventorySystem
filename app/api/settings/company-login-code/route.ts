import { type NextRequest, NextResponse } from "next/server"
import { resolveCurrentDbName } from "@/lib/database"
import managementSql, { ensureManagementTables } from "@/lib/management-db"
import { authorizeUserAdmin } from "@/lib/user-admin-access"

// «رمز الشركة» للدخول باسم المستخدم (lib/company-login.ts) — يُعرض في شاشة المستخدمين لمسؤول المستخدمين
// حتى بلا جلسة إدارة (من دخل باسم المستخدم لا يرى «شركاتي»). التغيير يبقى لمالك الشركة من «شركاتي».
export async function GET(request: NextRequest) {
  const userAdmin = await authorizeUserAdmin(request as any)
  if (!userAdmin.ok) return userAdmin.response
  try {
    await ensureManagementTables()
    const dbName = await resolveCurrentDbName()
    const rows = await managementSql`
      SELECT COALESCE(company_code, id::text) AS code, name FROM companies WHERE db_name = ${dbName} LIMIT 1
    `
    return NextResponse.json({ code: rows[0]?.code ?? null, companyName: rows[0]?.name ?? null })
  } catch (error) {
    console.error("[settings/company-login-code] error:", error)
    return NextResponse.json({ code: null, companyName: null })
  }
}
