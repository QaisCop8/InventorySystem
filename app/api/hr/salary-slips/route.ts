import { NextResponse, type NextRequest } from "next/server"
import { reportAccessDenied } from "@/lib/report-permissions"
import { buildSalarySlips } from "@/lib/salary-slips"

// طباعة كشف الراتب (قسيمة راتب لكل موظف) — GET ?year&month&employee_ids&department_id — البناء في lib/salary-slips.ts

const ids = (value: string | null) => String(value || "").split(",").map(Number).filter((id) => Number.isInteger(id) && id > 0)

export async function GET(request: NextRequest) {
  try {
    const denied = await reportAccessDenied(request, ["salary-slips-report"])
    if (denied) return denied
    const p = request.nextUrl.searchParams
    const year = Number(p.get("year")) || 0
    const month = Number(p.get("month")) || 0
    if (year < 2000 || month < 1 || month > 12) return NextResponse.json({ error: "اختر شهر الراتب" }, { status: 400 })
    const slips = await buildSalarySlips(year, month, ids(p.get("employee_ids")), Number(p.get("department_id")) || 0)
    return NextResponse.json({ year, month, slips })
  } catch (error) {
    console.error("Salary slips GET error:", error)
    return NextResponse.json({ error: "تعذر تحميل كشوف الرواتب" }, { status: 500 })
  }
}
