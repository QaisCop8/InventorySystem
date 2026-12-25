import type { NextRequest } from "next/server"
import sql from "@/lib/database"
import { LEAVE_TYPES, ensureLeaveSchema, leaveBalancesFor } from "@/lib/employee-leaves"
import { essRoute } from "@/lib/ess-route"

// تقرير الإجازات الشخصي: حركات الإجازات والمغادرات المعتمدة للسنة + الرصيد
export async function GET(request: NextRequest) {
  const year = Number(request.nextUrl.searchParams.get("year")) || new Date().getFullYear()
  return essRoute(request, "leaves", async (employee) => {
    await ensureLeaveSchema()
    const rows = (await sql`
      SELECT id, leave_type, from_date::text AS from_date, to_date::text AS to_date, days::float AS days, from_time, to_time, hours::float AS hours, notes
      FROM employee_leaves_tbl WHERE employee_id = ${employee.id} AND EXTRACT(YEAR FROM from_date) = ${year}
      ORDER BY from_date DESC, id DESC
    `) as any[]
    const [balance] = await leaveBalancesFor(year, [employee.id])
    return {
      year,
      rows: rows.map((row) => ({ ...row, label: LEAVE_TYPES[row.leave_type as keyof typeof LEAVE_TYPES]?.label || row.leave_type })).filter((row) => row.leave_type !== "overtime"),
      overtime: rows.filter((row) => row.leave_type === "overtime").map((row) => ({ ...row, label: LEAVE_TYPES.overtime.label })),
      balance: balance || null,
    }
  })
}
