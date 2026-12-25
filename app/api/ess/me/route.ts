import type { NextRequest } from "next/server"
import sql from "@/lib/database"
import { essCompany } from "@/lib/employee-self-service"
import { ensureLeaveSchema, leaveBalancesFor } from "@/lib/employee-leaves"
import { SALARY_DEDUCTION_TYPES, ensureSalaryDeductionsSchema } from "@/lib/salary-deductions"
import { essRoute } from "@/lib/ess-route"

// الصفحة الرئيسية للخدمة الذاتية: بيانات الموظف، رصيد الإجازات للسنة، السلف والقروض المتبقية، عدد الطلبات المعلّقة
export async function GET(request: NextRequest) {
  return essRoute(request, "me", async (employee) => {
    await ensureLeaveSchema()
    await ensureSalaryDeductionsSchema()
    const year = new Date().getFullYear()
    const [balance] = await leaveBalancesFor(year, [employee.id])
    const loans = (await sql`
      SELECT d.deduction_type, SUM(d.amount)::float AS total,
        COALESCE(SUM((SELECT SUM(s.amount) FROM employee_salary_deduction_schedule_tbl s
          WHERE s.deduction_id = d.id AND EXISTS (SELECT 1 FROM payroll_tbl pr JOIN salary_periods_tbl sp ON sp.id = pr.period_id
            WHERE pr.employee_id = s.employee_id AND sp.year = s.year AND sp.month = s.month AND (COALESCE(pr.is_closed,false) OR pr.journal_id IS NOT NULL)))), 0)::float AS paid
      FROM employee_salary_deductions_tbl d WHERE d.employee_id = ${employee.id} AND d.deduction_type IN ('advance','loan')
      GROUP BY d.deduction_type
    `) as any[]
    const pending = ((await sql`SELECT COUNT(*)::int AS n FROM employee_ess_requests_tbl WHERE employee_id = ${employee.id} AND status = 'pending'`) as any[])[0]?.n || 0
    const today = new Date().toISOString().slice(0, 10)
    const todayRow = ((await sql`SELECT check_in::text AS check_in, check_out::text AS check_out, status FROM attendance_days_tbl WHERE employee_id = ${employee.id} AND work_date = ${today}::date LIMIT 1`) as any[])[0] || null
    return {
      company: await essCompany(),
      employee,
      year,
      balance: balance ? {
        annual_entitled: balance.annual_entitled, annual_carried: balance.annual_carried, annual_used: balance.annual_used, annual_remaining: balance.annual_remaining,
        sick_used: balance.sick_used, unpaid_used: balance.unpaid_used, private_departure_hours: balance.private_departure_hours, official_departure_hours: balance.official_departure_hours,
      } : null,
      loans: loans.map((row) => ({ type: row.deduction_type, label: SALARY_DEDUCTION_TYPES[row.deduction_type as keyof typeof SALARY_DEDUCTION_TYPES]?.label || row.deduction_type, total: Number(row.total), paid: Number(row.paid), remaining: Math.round((Number(row.total) - Number(row.paid)) * 1000) / 1000 })),
      pending,
      today: todayRow ? { check_in: String(todayRow.check_in || "").slice(11, 16), check_out: String(todayRow.check_out || "").slice(11, 16), status: todayRow.status } : null,
    }
  })
}
