import { type NextRequest, NextResponse } from "next/server"
import { getManagementSession } from "@/lib/management-auth"
import { ensureManagementTables } from "@/lib/management-db"
import managementSql from "@/lib/management-db"
import { sendMail } from "@/lib/email"
import { ensureLicenseTables } from "@/lib/company-license"
import { ensureBillingTables, paymentsEnabled } from "@/lib/company-billing"

const PLATFORM_ADMIN_EMAIL = "sabbahsoft2026@gmail.com"

export async function GET() {
  try {
    await ensureManagementTables()
    const session = await getManagementSession()
    if (!session) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })

    // Shared by the company page and header dropdown: show only explicit memberships.
    // Platform-wide listing stays isolated in /api/management/admin/companies.
    await ensureBillingTables()
    // provisioning_stale: إنشاء علق أكثر من 10 دقائق (إعادة تشغيل الخادم أثناءه) ⇒ يظهر "اعادة المحاولة"
    const rows = await managementSql`
      SELECT c.id, c.name, c.status, c.created_at, c.expiry_date, c.db_name, c.provisioning_error,
             COALESCE(c.is_trial, false) AS is_trial, c.demo_kind,
             (c.created_as_trial AND c.created_by = ${session.id}) AS my_trial,
             COALESCE(c.number_of_users, 1) AS number_of_users, COALESCE(c.number_of_branches, 1) AS number_of_branches, COALESCE(c.number_of_pos_points, 0) AS number_of_pos_points, COALESCE(c.number_of_restaurant_locations, 0) AS number_of_restaurant_locations,
             (c.status = 'approved' AND (c.expiry_date IS NULL OR c.expiry_date < CURRENT_TIMESTAMP + INTERVAL '30 days')) AS renewal_due,
             (c.status = 'provisioning' AND c.provisioning_started_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes') AS provisioning_stale,
             u.full_name AS requested_by_name, u.email AS requested_by_email,
             COALESCE(c.company_code, c.id::text) AS login_code, uc.role AS member_role
      FROM companies c
      JOIN user_company uc ON uc.company_id = c.id
      LEFT JOIN users u ON u.id = c.created_by
      WHERE uc.user_id = ${session.id} AND COALESCE(uc.is_active, true) = true
      ORDER BY c.created_at DESC
    `

    return NextResponse.json(rows)
  } catch (error) {
    console.error("[management/companies GET] error:", error)
    return NextResponse.json({ error: "حدث خطأ أثناء جلب الشركات" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensureManagementTables()
    const session = await getManagementSession()
    if (!session) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })

    const data = await request.json()
    const name = String(data.name || "").trim()
    if (!name) return NextResponse.json({ error: "اسم الشركة مطلوب" }, { status: 400 })
    // رقم الجوال إلزامي (نفس فحص الشركة التجريبية): أرقام فقط مع + اختيارية، 9-15 رقماً
    const mobile = String(data.mobile || "").replace(/[\s-]/g, "")
    if (!mobile) return NextResponse.json({ error: "رقم الجوال مطلوب" }, { status: 400 })
    if (!/^\+?\d{9,15}$/.test(mobile)) return NextResponse.json({ error: "رقم الجوال غير صحيح" }, { status: 400 })
    // الترخيص المطلوب (عدد المستخدمين والفروع) — يراه مسؤول المنصة عند الاعتماد ويمكنه تعديله.
    const numberOfUsers = Math.floor(Number(data.number_of_users ?? 1))
    const numberOfBranches = Math.floor(Number(data.number_of_branches ?? 1))
    if (!Number.isFinite(numberOfUsers) || numberOfUsers < 1 || numberOfUsers > 100000) return NextResponse.json({ error: "عدد المستخدمين يجب أن يكون 1 أو أكثر" }, { status: 400 })
    if (!Number.isFinite(numberOfBranches) || numberOfBranches < 1 || numberOfBranches > 100000) return NextResponse.json({ error: "عدد الفروع يجب أن يكون 1 أو أكثر" }, { status: 400 })
    const numberOfPosPoints = Math.floor(Number(data.number_of_pos_points ?? 0))
    if (!Number.isFinite(numberOfPosPoints) || numberOfPosPoints < 0 || numberOfPosPoints > 100000) return NextResponse.json({ error: "عدد نقاط البيع يجب أن يكون 0 أو أكثر" }, { status: 400 })
    const numberOfRestaurantLocations = Math.floor(Number(data.number_of_restaurant_locations ?? 0))
    if (!Number.isFinite(numberOfRestaurantLocations) || numberOfRestaurantLocations < 0 || numberOfRestaurantLocations > 100000) return NextResponse.json({ error: "عدد مواقع المطاعم يجب أن يكون 0 أو أكثر" }, { status: 400 })
    await ensureLicenseTables()

    // مطابقة بلا حساسية لحالة الأحرف/المسافات الطرفية — عبر كل الشركات (لا فقط شركات نفس المستخدم)
    // لتفادي التباس بشركتين بنفس الاسم بلوحة إدارة المنصة.
    const duplicate = await managementSql`
      SELECT id FROM companies WHERE LOWER(TRIM(name)) = LOWER(${name}) LIMIT 1
    `
    if (duplicate.length > 0) {
      return NextResponse.json({ error: "اسم الشركة مكرر يرجى اختيار اسم اخر" }, { status: 400 })
    }

    // الدفع الإلكتروني (لحظة) مفعّل ⇒ الشركة تنتظر الدفع ثم تُنشأ تلقائياً عند نجاحه، بدل انتظار موافقة مسؤول المنصة
    const payNow = data.pay === true && (await paymentsEnabled())
    await ensureBillingTables()
    const inserted = await managementSql`
      INSERT INTO companies (name, status, created_by, number_of_users, number_of_branches, number_of_pos_points, number_of_restaurant_locations, license_initialized, pos_license_initialized, restaurant_license_initialized, contact_mobile)
      VALUES (${name}, ${payNow ? "awaiting_payment" : "pending"}, ${session.id}, ${numberOfUsers}, ${numberOfBranches}, ${numberOfPosPoints}, ${numberOfRestaurantLocations}, true, true, true, ${mobile})
      RETURNING id, name, status, created_at
    `
    const company = inserted[0]
    // حساب بلا رقم جوال (مسجّل قبل أن يصبح إلزامياً) ⇐ يُحفظ رقم الشركة عليه
    await managementSql`UPDATE users SET mobile = ${mobile} WHERE id = ${session.id} AND COALESCE(mobile, '') = ''`.catch(() => undefined)

    await managementSql`
      INSERT INTO user_company (user_id, company_id, role)
      VALUES (${session.id}, ${company.id}, 'owner')
    `
    if (payNow) return NextResponse.json({ success: true, company, payment_required: true })

    // إشعار مسؤول المنصة لا يؤخّر الاستجابة (فشل/بطء البريد لا يعلّق إنشاء الشركة)
    void sendMail({
      to: PLATFORM_ADMIN_EMAIL,
      subject: "طلب إنشاء شركة جديدة بانتظار الموافقة",
      html: `<div dir="rtl"><p>طلب المستخدم ${session.full_name} (${session.email}) إنشاء شركة جديدة باسم "${name}".</p><p>الترخيص المطلوب: ${numberOfUsers} مستخدم، ${numberOfBranches} فرع، ${numberOfPosPoints} نقطة بيع، ${numberOfRestaurantLocations} موقع مطعم.</p><p>يرجى مراجعة الطلب من لوحة الإدارة.</p></div>`,
    })

    return NextResponse.json({ success: true, company })
  } catch (error) {
    console.error("[management/companies POST] error:", error)
    return NextResponse.json({ error: "حدث خطأ أثناء إنشاء الشركة" }, { status: 500 })
  }
}
