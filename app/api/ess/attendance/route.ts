import type { NextRequest } from "next/server"
import sql from "@/lib/database"
import { ATTENDANCE_STATUS_LABELS, ensureAttendanceSchema } from "@/lib/attendance-engine"
import { EssError } from "@/lib/employee-self-service"
import { essRoute } from "@/lib/ess-route"

// تقرير الدخول والخروج الشخصي: أيام الدوام المعالجة (attendance_days_tbl) + البصمات الخام للفترة
const isoDate = (value: string | null) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const WEEKDAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams
  return essRoute(request, "attendance", async (employee) => {
    await ensureAttendanceSchema()
    const from = isoDate(p.get("from"))
    const to = isoDate(p.get("to"))
    if (!from || !to || to < from) throw new EssError("اختر الفترة")
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 366) throw new EssError("الفترة سنة واحدة على الأكثر")
    const days = (await sql`
      SELECT work_date::text AS work_date, check_in::text AS check_in, check_out::text AS check_out, worked_minutes, late_minutes, early_leave_minutes, overtime_minutes, status
      FROM attendance_days_tbl WHERE employee_id = ${employee.id} AND work_date BETWEEN ${from}::date AND ${to}::date ORDER BY work_date
    `) as any[]
    const punches = (await sql`
      SELECT punch_time::date::text AS day, to_char(punch_time, 'HH24:MI') AS time
      FROM attendance_logs_tbl WHERE employee_id = ${employee.id} AND punch_time >= ${from}::date AND punch_time < (${to}::date + INTERVAL '1 day')
      ORDER BY punch_time
    `) as any[]
    const punchesOf = new Map<string, string[]>()
    for (const row of punches) punchesOf.set(row.day, [...(punchesOf.get(row.day) || []), row.time])
    const rows = days.map((day) => ({
      date: day.work_date,
      weekday: WEEKDAYS[new Date(`${day.work_date}T00:00:00Z`).getUTCDay()],
      check_in: String(day.check_in || "").slice(11, 16),
      check_out: String(day.check_out || "").slice(11, 16),
      worked_hours: Math.round((Number(day.worked_minutes) || 0) / 6) / 10,
      late_minutes: Number(day.late_minutes) || 0,
      early_minutes: Number(day.early_leave_minutes) || 0,
      overtime_hours: Math.round((Number(day.overtime_minutes) || 0) / 6) / 10,
      status: ATTENDANCE_STATUS_LABELS[day.status] || day.status || "",
      punches: punchesOf.get(day.work_date) || [],
    }))
    // أيام فيها بصمات ولم تُعالَج بعد
    for (const [date, times] of punchesOf) {
      if (rows.some((row) => row.date === date)) continue
      rows.push({ date, weekday: WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()], check_in: times[0] || "", check_out: times.length > 1 ? times[times.length - 1] : "", worked_hours: 0, late_minutes: 0, early_minutes: 0, overtime_hours: 0, status: "لم تُعالَج", punches: times })
    }
    rows.sort((a, b) => a.date.localeCompare(b.date))
    const totals = rows.reduce((acc, row) => ({ days: acc.days + (row.check_in ? 1 : 0), hours: acc.hours + row.worked_hours, late: acc.late + row.late_minutes, overtime: acc.overtime + row.overtime_hours }), { days: 0, hours: 0, late: 0, overtime: 0 })
    return { from, to, rows, totals: { ...totals, hours: Math.round(totals.hours * 10) / 10, overtime: Math.round(totals.overtime * 10) / 10 } }
  })
}
