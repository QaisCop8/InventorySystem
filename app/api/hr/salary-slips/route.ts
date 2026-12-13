import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { reportAccessDenied } from "@/lib/report-permissions"
import { ensureHrSchema } from "@/lib/hr-schema"
import { ATTENDANCE_STATUS_LABELS, ATTENDANCE_TRANSACTION_TYPES, ensureAttendanceSchema } from "@/lib/attendance-engine"
import { ensurePayrollWorkColumns, getSalaryOpeningRows } from "@/lib/payroll-calc"
import { LEAVE_TYPES, ensureLeaveSchema, leaveBalancesFor } from "@/lib/employee-leaves"
import { SALARY_DEDUCTION_TYPES, ensureSalaryDeductionsSchema } from "@/lib/salary-deductions"

// طباعة كشف الراتب (قسيمة راتب لكل موظف) — GET ?year&month&employee_ids&department_id
// لكل موظف: الراتب (المفتوح/المغلق، أو احتساب تقديري إن لم يُفتح)، بنود الراتب، يوميات الشهر (دخول/خروج/ساعات/الحالة
// والإجازات والحركات في اليوم)، أرصدة الإجازات للسنة، وأرصدة السلف والقروض والخصم النقدي.

const ids = (value: string | null) => String(value || "").split(",").map(Number).filter((id) => Number.isInteger(id) && id > 0)
const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100
const round3 = (value: number) => Math.round((Number(value) || 0) * 1000) / 1000
const WEEKDAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
const addDays = (date: string, days: number) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + days)).toISOString().slice(0, 10)
const timeOf = (value: unknown) => (value ? String(value).slice(11, 16) : "")

export async function GET(request: NextRequest) {
  try {
    const denied = await reportAccessDenied(request, ["salary-slips-report"])
    if (denied) return denied
    await ensureHrSchema()
    await ensureAttendanceSchema()
    await ensureLeaveSchema()
    await ensureSalaryDeductionsSchema()
    await ensurePayrollWorkColumns()
    const p = request.nextUrl.searchParams
    const year = Number(p.get("year")) || 0
    const month = Number(p.get("month")) || 0
    if (year < 2000 || month < 1 || month > 12) return NextResponse.json({ error: "اختر شهر الراتب" }, { status: 400 })
    const employeeIds = ids(p.get("employee_ids"))
    const departmentId = Number(p.get("department_id")) || 0
    const daysInMonth = new Date(year, month, 0).getDate()
    const monthStart = `${year}-${String(month).padStart(2, "0")}-01`
    const monthEnd = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`

    const employees = (await sql`
      SELECT e.id, e.employee_code, e.full_name, e.hire_date::text AS hire_date, COALESCE(e.salary_type,'monthly') AS salary_type,
        e.national_id, NULLIF(BTRIM(COALESCE(e.phone, '')), '') AS phone, dep.department_name, j.name AS job_name, COALESCE(c.currency_name, e.salary_currency, '') AS currency_name
      FROM employees_tbl e
      LEFT JOIN departments dep ON dep.id = e.department_id
      LEFT JOIN employee_jobs_tbl j ON j.id = e.job_id
      LEFT JOIN currency c ON c.id::text = e.salary_currency OR c.currency_code = e.salary_currency
      WHERE e.hire_date <= ${monthEnd}::date AND (e.end_date IS NULL OR e.end_date >= ${monthStart}::date)
        AND (e.status = 1 OR EXISTS (SELECT 1 FROM payroll_tbl pr JOIN salary_periods_tbl sp ON sp.id = pr.period_id WHERE pr.employee_id = e.id AND sp.year = ${year} AND sp.month = ${month}))
        AND (${employeeIds.length === 0} OR e.id = ANY(${employeeIds}::int[]))
        AND (${departmentId} = 0 OR e.department_id = ${departmentId})
      ORDER BY e.employee_code
    `) as any[]
    if (!employees.length) return NextResponse.json({ year, month, slips: [] })
    const idList = employees.map((row) => Number(row.id))

    const [payrolls, items, days, transactions, leaves, holidays, deductions] = await Promise.all([
      sql`SELECT pr.*, COALESCE(pr.is_closed,false) AS is_closed FROM payroll_tbl pr JOIN salary_periods_tbl sp ON sp.id = pr.period_id WHERE sp.year = ${year} AND sp.month = ${month} AND pr.employee_id = ANY(${idList}::int[])`,
      sql`SELECT esi.employee_id, si.name, si.item_type, COALESCE(si.calculation_method, si.calculation_type) AS method, COALESCE(si.amount_period, si.calculation_type) AS period, COALESCE(si.add_to_total_salary, true) AS add_to_total, esi.amount::float AS amount
          FROM employee_salary_items_tbl esi JOIN salary_items_tbl si ON si.id = esi.salary_item_id AND si.is_active WHERE esi.employee_id = ANY(${idList}::int[]) ORDER BY esi.employee_id, esi.id`,
      sql`SELECT employee_id, work_date::text AS work_date, check_in::text AS check_in, check_out::text AS check_out, worked_minutes, late_minutes, early_leave_minutes, overtime_minutes, status, notes
          FROM attendance_days_tbl WHERE employee_id = ANY(${idList}::int[]) AND work_date BETWEEN ${monthStart}::date AND ${monthEnd}::date`,
      sql`SELECT employee_id, trans_date::text AS trans_date, trans_type, quantity::float AS quantity, rate::float AS rate, amount::float AS amount, status
          FROM attendance_transactions_tbl WHERE employee_id = ANY(${idList}::int[]) AND trans_date BETWEEN ${monthStart}::date AND ${monthEnd}::date AND leave_id IS NULL AND status <> 'rejected'`,
      sql`SELECT employee_id, leave_type, from_date::text AS from_date, to_date::text AS to_date, from_time, to_time, hours::float AS hours, rate::float AS rate
          FROM employee_leaves_tbl WHERE employee_id = ANY(${idList}::int[]) AND from_date <= ${monthEnd}::date AND to_date >= ${monthStart}::date`,
      sql`SELECT name, holiday_date::text AS from_date, end_date::text AS to_date FROM official_holidays_tbl WHERE holiday_date <= ${monthEnd}::date AND end_date >= ${monthStart}::date`,
      sql`SELECT d.employee_id, d.deduction_type, d.amount::float AS amount,
            COALESCE(SUM(s.amount) FILTER (WHERE EXISTS (SELECT 1 FROM payroll_tbl pr JOIN salary_periods_tbl sp ON sp.id = pr.period_id
              WHERE pr.employee_id = s.employee_id AND sp.year = s.year AND sp.month = s.month AND (COALESCE(pr.is_closed,false) OR pr.journal_id IS NOT NULL))), 0)::float AS paid,
            COALESCE(SUM(s.amount) FILTER (WHERE s.year = ${year} AND s.month = ${month}), 0)::float AS this_month
          FROM employee_salary_deductions_tbl d LEFT JOIN employee_salary_deduction_schedule_tbl s ON s.deduction_id = d.id
          WHERE d.employee_id = ANY(${idList}::int[])
          GROUP BY d.id, d.employee_id, d.deduction_type, d.amount`,
    ])

    // المغلق/المصروف يُعرض كما حُفظ؛ المفتوح ولم يُفتح يُحتسب الآن بنفس محرك فتح الراتب (أحدث الحركات والإجازات)
    const payrollOf = new Map((payrolls as any[]).map((row) => [Number(row.employee_id), row]))
    const isLocked = (row: any) => Boolean(row && (row.is_closed || row.journal_id))
    const live = idList.filter((id) => !isLocked(payrollOf.get(id)))
    const estimates = live.length ? new Map(((await getSalaryOpeningRows(year, month, false, live)) as any[]).map((row) => [Number(row.id), row])) : new Map()
    // سبب عدم احتساب الراتب (شروط محرك فتح الراتب) لمن لم يُحتسب
    const notCalculated = live.filter((id) => !estimates.has(id))
    const reasons = new Map<number, string>()
    if (notCalculated.length) {
      const checks = (await sql`
        SELECT e.id,
          (SELECT COUNT(*) FROM employee_salary_items_tbl esi JOIN salary_items_tbl si ON si.id = esi.salary_item_id AND si.is_active WHERE esi.employee_id = e.id)::int AS items,
          COALESCE(e.salary_currency, '') <> '' AS has_currency,
          EXISTS (SELECT 1 FROM departments d WHERE d.id = e.department_id AND COALESCE(d.is_active, true)) AS has_department,
          EXISTS (SELECT 1 FROM employee_jobs_tbl j WHERE j.id = e.job_id AND j.is_active) AS has_job,
          EXISTS (SELECT 1 FROM tax_laws_tbl t WHERE t.id = e.tax_law_id AND t.is_active) AS has_tax_law,
          COALESCE(e.status, 1) = 1 AS active
        FROM employees_tbl e WHERE e.id = ANY(${notCalculated}::int[])
      `) as any[]
      for (const row of checks) {
        const missingParts = [
          !row.items && "بنود الراتب", !row.has_currency && "عملة الراتب", !row.has_department && "القسم",
          !row.has_job && "الوظيفة", !row.has_tax_law && "قانون الضريبة", !row.active && "الحالة (على رأس العمل)",
        ].filter(Boolean)
        reasons.set(Number(row.id), missingParts.length
          ? `لا يمكن احتساب راتب هذا الموظف — أكمل في بطاقة الموظف: ${missingParts.join("، ")}`
          : "لا يمكن احتساب راتب هذا الموظف — تحقق من بيانات الراتب في بطاقة الموظف")
      }
    }
    const balances = new Map(((await leaveBalancesFor(year, idList)) as any[]).map((row) => [Number(row.id), row]))

    const dates: string[] = []
    for (let date = monthStart; date <= monthEnd; date = addDays(date, 1)) dates.push(date)
    const holidayOn = (date: string) => (holidays as any[]).find((row) => row.from_date <= date && row.to_date >= date)?.name || ""

    const slips = employees.map((employee) => {
      const id = Number(employee.id)
      const stored = payrollOf.get(id)
      const estimate = estimates.get(id)
      const pay = isLocked(stored) ? stored : estimate || stored || null
      const state = isLocked(stored) ? (stored.journal_id ? "paid" : "closed") : stored ? "open" : estimate ? "estimate" : "none"
      const salaryType = String(pay?.salary_type || employee.salary_type || "monthly")
      const byWork = ["daily", "hourly"].includes(salaryType)
      const basic = Number(pay?.basic_salary) || 0
      const dayFactor = byWork ? Number(pay?.worked_days) || 0 : daysInMonth

      // بنود الراتب (البند الأول = الأساسي كما احتُسب)
      const employeeItems = (items as any[]).filter((row) => Number(row.employee_id) === id)
      const itemLines = employeeItems.map((item, index) => {
        const amount = index === 0 ? basic : item.method === "percentage" ? basic * Math.min(100, Number(item.amount) || 0) / 100 : (Number(item.amount) || 0) * (item.period === "daily" ? dayFactor : 1)
        return { name: item.name, kind: index === 0 ? "basic" : item.item_type, amount: round3(amount), counted: index === 0 || item.item_type === "deduction" || item.add_to_total !== false }
      })

      // يوميات الشهر
      const employeeDays = new Map((days as any[]).filter((row) => Number(row.employee_id) === id).map((row) => [row.work_date, row]))
      const employeeTrans = (transactions as any[]).filter((row) => Number(row.employee_id) === id)
      const employeeLeaves = (leaves as any[]).filter((row) => Number(row.employee_id) === id)
      const daily = dates.map((date) => {
        const day = employeeDays.get(date)
        const notes: string[] = []
        for (const leave of employeeLeaves) {
          if (leave.from_date > date || leave.to_date < date) continue
          const label = LEAVE_TYPES[leave.leave_type as keyof typeof LEAVE_TYPES]?.label || leave.leave_type
          if (LEAVE_TYPES[leave.leave_type as keyof typeof LEAVE_TYPES]?.unit === "hours") {
            notes.push(`${label} ${round2(leave.hours)} س${leave.from_time ? ` (${leave.from_time}-${leave.to_time || ""})` : ""}${leave.leave_type === "overtime" && leave.rate ? ` ${round2(leave.rate)}%` : ""}`)
          } else notes.push(label)
        }
        for (const trans of employeeTrans) {
          if (trans.trans_date !== date) continue
          const meta = ATTENDANCE_TRANSACTION_TYPES[trans.trans_type]
          const quantity = meta?.unit === "amount" ? round3(trans.amount) : `${round2(trans.quantity)} ${meta?.unit === "days" ? "يوم" : "س"}`
          notes.push(`${meta?.label || trans.trans_type} ${quantity}${trans.status === "pending" ? " (غير معتمد)" : ""}`)
        }
        const holiday = holidayOn(date)
        const status = day ? ATTENDANCE_STATUS_LABELS[day.status] || day.status : holiday ? "عطلة رسمية" : ""
        return {
          date, weekday: WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()],
          check_in: timeOf(day?.check_in), check_out: timeOf(day?.check_out),
          worked_hours: day ? round2(Number(day.worked_minutes) / 60) : 0,
          overtime_hours: day ? round2(Number(day.overtime_minutes) / 60) : 0,
          late_minutes: day ? Number(day.late_minutes) || 0 : 0,
          status, holiday, notes,
        }
      })
      const totals = daily.reduce((acc, row) => ({ worked: acc.worked + row.worked_hours, overtime: acc.overtime + row.overtime_hours, late: acc.late + row.late_minutes, present: acc.present + (row.check_in ? 1 : 0) }), { worked: 0, overtime: 0, late: 0, present: 0 })

      // السلف والقروض والخصم النقدي
      const loans = (Object.keys(SALARY_DEDUCTION_TYPES) as Array<keyof typeof SALARY_DEDUCTION_TYPES>).map((type) => {
        const rows = (deductions as any[]).filter((row) => Number(row.employee_id) === id && row.deduction_type === type)
        const total = rows.reduce((sum, row) => sum + Number(row.amount), 0)
        const paid = rows.reduce((sum, row) => sum + Number(row.paid), 0)
        return { type, label: SALARY_DEDUCTION_TYPES[type].label, total: round3(total), paid: round3(paid), this_month: round3(rows.reduce((sum, row) => sum + Number(row.this_month), 0)), remaining: round3(total - paid) }
      }).filter((row) => row.total)

      const earnings = Number(pay?.earnings) || 0
      const deductionsTotal = Number(pay?.deductions) || 0
      return {
        employee: { ...employee, salary_type: salaryType },
        state,
        warning: reasons.get(id) || null,
        pay: pay ? {
          pay_rate: Number(pay.pay_rate) || 0, worked_days: Number(pay.worked_days) || 0, worked_hours: Number(pay.worked_hours) || 0,
          basic_salary: basic, earnings, deductions: deductionsTotal, income_tax: Number(pay.income_tax) || 0,
          attendance_earnings: Number(pay.attendance_earnings) || 0, attendance_deductions: Number(pay.attendance_deductions) || 0,
          attendance_details: Array.isArray(pay.attendance_details) ? pay.attendance_details : [],
          advance_deductions: Number(pay.advance_deductions) || 0, loan_deductions: Number(pay.loan_deductions) || 0, cash_deductions: Number(pay.cash_deductions) || 0,
          total_salary: round3(basic + earnings - deductionsTotal), net_salary: Number(pay.net_salary) || 0,
        } : null,
        items: itemLines,
        daily,
        day_totals: { worked_hours: round2(totals.worked), overtime_hours: round2(totals.overtime), late_minutes: totals.late, present_days: totals.present },
        leave_balance: balances.get(id) || null,
        loans,
      }
    })
    return NextResponse.json({ year, month, slips })
  } catch (error) {
    console.error("Salary slips GET error:", error)
    return NextResponse.json({ error: "تعذر تحميل كشوف الرواتب" }, { status: 500 })
  }
}
