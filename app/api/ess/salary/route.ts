import type { NextRequest } from "next/server"
import { EssError } from "@/lib/employee-self-service"
import { buildSalarySlips } from "@/lib/salary-slips"
import { essRoute } from "@/lib/ess-route"

// قسيمة راتب الموظف نفسه لشهر — نفس بناء «طباعة كشف الراتب» (lib/salary-slips.ts)
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams
  return essRoute(request, "salary", async (employee) => {
    const year = Number(p.get("year")) || 0
    const month = Number(p.get("month")) || 0
    if (year < 2000 || month < 1 || month > 12) throw new EssError("اختر الشهر")
    const [slip] = await buildSalarySlips(year, month, [employee.id])
    return { year, month, slip: slip || null }
  })
}
