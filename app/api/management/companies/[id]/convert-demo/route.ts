import { NextResponse } from "next/server"
import { getManagementSession } from "@/lib/management-auth"
import managementSql, { ensureManagementTables } from "@/lib/management-db"
import { ensureBillingTables } from "@/lib/company-billing"
import { backupDatabase, backupStorageConfigured, ensureBackupTables } from "@/lib/backups"
import { convertDemoCompany, DemoConversionError } from "@/lib/demo/convert"

export const maxDuration = 300

// تحويل شركة ببيانات تجريبية إلى شركة فارغة للعمل الحقيقي (lib/demo/convert.ts) — لمالك الشركة أو مسؤول المنصة فقط.
// بعدها تصبح نسخة تجريبية عادية يمكن دفع اشتراكها.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await ensureManagementTables()
    const session = await getManagementSession()
    if (!session) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const companyId = Number((await params).id)
    if (!Number.isInteger(companyId) || companyId <= 0) return NextResponse.json({ error: "الشركة غير صالحة" }, { status: 400 })
    if (!session.is_platform_admin) {
      const owner = await managementSql`
        SELECT 1 FROM user_company
        WHERE user_id = ${session.id} AND company_id = ${companyId} AND role = 'owner' AND COALESCE(is_active, true) = true`
      if (!owner.length) return NextResponse.json({ error: "تحويل الشركة متاح لمالك الشركة فقط" }, { status: 403 })
    }

    await ensureBillingTables()
    const [company] = await managementSql`SELECT id, name, status, db_name, demo_kind FROM companies WHERE id = ${companyId}`
    if (!company) return NextResponse.json({ error: "الشركة غير موجودة" }, { status: 404 })
    if (!company.demo_kind) return NextResponse.json({ error: "هذه الشركة ليست شركة ببيانات تجريبية" }, { status: 400 })
    if (company.status !== "approved" || !company.db_name) return NextResponse.json({ error: "الشركة غير جاهزة" }, { status: 400 })

    const body = await request.json().catch(() => ({}))
    // الحذف نهائي: يكتب المالك اسم الشركة ليؤكده
    if (String(body.confirm_name ?? "").trim() !== String(company.name).trim()) return NextResponse.json({ error: "اسم الشركة غير مطابق" }, { status: 400 })

    const dbName = String(company.db_name)
    if (backupStorageConfigured()) {
      try {
        await ensureBackupTables()
        await backupDatabase({ dbName, companyId, companyName: String(company.name) }, "manual", session.email)
      } catch (error) {
        console.error("[management/companies/convert-demo] backup failed:", error)
        return NextResponse.json({ error: "تعذّر حفظ نسخة احتياطية قبل التحويل، ولم يُحذف شيء. أعد المحاولة" }, { status: 503 })
      }
    }
    const result = await convertDemoCompany(dbName, { keepItems: body.keep_items !== false })
    await managementSql`UPDATE companies SET demo_kind = NULL, number_of_users = GREATEST(1, ${result.users}::int) WHERE id = ${companyId}`
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    if (error instanceof DemoConversionError) return NextResponse.json({ error: error.message }, { status: 409 })
    console.error("[management/companies/convert-demo] error:", error)
    return NextResponse.json({ error: "تعذّر تحويل الشركة، ولم يُحذف شيء" }, { status: 500 })
  }
}
