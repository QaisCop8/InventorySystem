import { NextRequest, NextResponse } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { ESS_REQUEST_TYPES, EssError, ensureEssSchema, essRequestColumns, isEssRequestType } from "@/lib/employee-self-service"
import { POST as createLeave } from "@/app/api/hr/employee-leaves/route"
import { POST as createSalaryDeduction } from "@/app/api/hr/salary-deductions/route"

// طلبات الموظفين من الخدمة الذاتية (شاشة «طلبات الموظفين»، صلاحية hr_ess_requests):
//   GET  ?status=pending|approved|rejected|cancelled|all&from&to   ·   GET ?attachment=<id> ⇒ ملف المرفق
//   POST { id, action: "reject", note }
//   POST { id, action: "approve", note, from_date?, to_date?, from_time?, to_time?, amount?, installments?, start_year, start_month, doc_date? }
//     ⇒ الإجازة/المغادرة عبر /api/hr/employee-leaves، والسلفة/القرض عبر /api/hr/salary-deductions (بصلاحيات المعتمِد وشروطها:
//       الرصيد، راتب الشهر مفتوح...) داخل معاملة واحدة مع تعليم الطلب «معتمد».
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeTransaction(request, "hr_ess_requests", "view")
    if (!auth.ok) return auth.response
    await ensureEssSchema()
    const p = request.nextUrl.searchParams
    const attachmentId = Number(p.get("attachment")) || 0
    if (attachmentId) {
      const row = ((await sql`SELECT attachment, attachment_name, attachment_type FROM employee_ess_requests_tbl WHERE id = ${attachmentId}`) as any[])[0]
      if (!row?.attachment) return NextResponse.json({ error: "لا يوجد مرفق" }, { status: 404 })
      return new NextResponse(new Uint8Array(row.attachment), { headers: {
        "Content-Type": String(row.attachment_type || "application/octet-stream"),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(String(row.attachment_name || "attachment"))}`,
        "Cache-Control": "private, no-store",
      } })
    }
    const status = String(p.get("status") || "pending")
    const from = isoDate(p.get("from"))
    const to = isoDate(p.get("to"))
    const rows = await sql`
      SELECT ${essRequestColumns()}, e.employee_code, e.full_name AS employee_name, dep.department_name
      FROM employee_ess_requests_tbl r
      JOIN employees_tbl e ON e.id = r.employee_id
      LEFT JOIN departments dep ON dep.id = e.department_id
      WHERE (${status} = 'all' OR r.status = ${status})
        AND (${from}::date IS NULL OR r.created_at >= ${from}::date)
        AND (${to}::date IS NULL OR r.created_at < ${to}::date + INTERVAL '1 day')
      ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC, r.id DESC
      LIMIT 1000
    `
    return NextResponse.json(rows)
  } catch (error) {
    console.error("[hr/ess-requests] GET", error)
    return NextResponse.json({ error: "تعذر تحميل الطلبات" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const auth = await authorizeTransaction(request, "hr_ess_requests", "post")
    if (!auth.ok) return auth.response
    await ensureEssSchema()
    const body = await request.json().catch(() => ({}))
    const id = Number(body.id) || 0
    const action = String(body.action || "")
    const note = String(body.note || "").trim().slice(0, 500) || null
    const reviewer = Number((user as any).user_id) || null

    const result = await withTenantTransaction(async () => {
      const row = ((await sql`SELECT * FROM employee_ess_requests_tbl WHERE id = ${id} FOR UPDATE`) as any[])[0]
      if (!row) throw new EssError("الطلب غير موجود", 404)
      if (row.status !== "pending") throw new EssError("تمت مراجعة هذا الطلب مسبقاً", 409)
      if (action === "reject") {
        if (!note) throw new EssError("اكتب سبب الرفض — يظهر للموظف")
        await sql`UPDATE employee_ess_requests_tbl SET status = 'rejected', review_note = ${note}, reviewed_by = ${reviewer}, reviewed_at = CURRENT_TIMESTAMP WHERE id = ${id}`
        return { status: "rejected" }
      }
      if (action !== "approve") throw new EssError("إجراء غير معروف")
      const type = row.request_type
      if (!isEssRequestType(type)) throw new EssError("نوع الطلب غير معروف")
      const meta = ESS_REQUEST_TYPES[type]
      const dateText = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value || "").slice(0, 10))
      const call = async (handler: (req: NextRequest) => Promise<Response>, path: string, payload: unknown) => {
        const response = await handler(new NextRequest(new URL(path, request.url), { method: "POST", headers: request.headers, body: JSON.stringify(payload) }))
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new EssError(String(data?.error || "تعذر تنفيذ الاعتماد"), response.status)
        return data
      }
      const notes = [`طلب خدمة ذاتية #${id}`, row.reason, note].filter(Boolean).join(" — ")
      if (meta.kind === "leave") {
        const leave = await call(createLeave, "/api/hr/employee-leaves", {
          employee_id: row.employee_id, leave_type: type,
          from_date: isoDate(body.from_date) || dateText(row.from_date), to_date: isoDate(body.to_date) || dateText(row.to_date),
          from_time: body.from_time || row.from_time, to_time: body.to_time || row.to_time, notes,
        })
        await sql`UPDATE employee_ess_requests_tbl SET status = 'approved', review_note = ${note}, reviewed_by = ${reviewer}, reviewed_at = CURRENT_TIMESTAMP, leave_id = ${Number(leave.id) || null} WHERE id = ${id}`
        return { status: "approved", leave_id: leave.id }
      }
      const now = new Date()
      const deduction = await call(createSalaryDeduction, "/api/hr/salary-deductions", {
        type, employee_id: row.employee_id, doc_date: isoDate(body.doc_date) || now.toISOString().slice(0, 10),
        amount: Number(body.amount) > 0 ? Number(body.amount) : Number(row.amount),
        installments: Number(body.installments) > 0 ? Number(body.installments) : Number(row.installments) || 1,
        start_year: Number(body.start_year) || now.getFullYear(), start_month: Number(body.start_month) || now.getMonth() + 1, notes,
      })
      await sql`UPDATE employee_ess_requests_tbl SET status = 'approved', review_note = ${note}, reviewed_by = ${reviewer}, reviewed_at = CURRENT_TIMESTAMP, deduction_id = ${Number(deduction.id) || null} WHERE id = ${id}`
      return { status: "approved", deduction_id: deduction.id }
    })
    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof EssError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("[hr/ess-requests] POST", error)
    return NextResponse.json({ error: "تعذر حفظ المراجعة" }, { status: 500 })
  }
}
