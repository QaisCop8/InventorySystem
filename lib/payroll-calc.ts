import sql, { resolveCurrentDbName } from "@/lib/database"
import { attendancePayrollTotals } from "@/lib/attendance-payroll"
import { salaryDeductionTotals } from "@/lib/salary-deductions"
import { ensureAttendanceSchema } from "@/lib/attendance-engine"

const workColumnsReady = new Map<string, Promise<void>>()
/** أعمدة الراتب اليومي/بالساعة في payroll_tbl: الأجر وأيام/ساعات العمل التي احتُسب منها الأساسي. */
export async function ensurePayrollWorkColumns() {
  const dbName = (await resolveCurrentDbName()) || "default"
  let pending = workColumnsReady.get(dbName)
  if (!pending) {
    pending = (async () => {
      await sql`ALTER TABLE payroll_tbl ADD COLUMN IF NOT EXISTS salary_type VARCHAR(20)`
      await sql`ALTER TABLE payroll_tbl ADD COLUMN IF NOT EXISTS pay_rate NUMERIC(18,3)`
      await sql`ALTER TABLE payroll_tbl ADD COLUMN IF NOT EXISTS worked_days NUMERIC(8,2)`
      await sql`ALTER TABLE payroll_tbl ADD COLUMN IF NOT EXISTS worked_hours NUMERIC(10,2)`
    })().catch((error) => { workColumnsReady.delete(dbName); throw error })
    workColumnsReady.set(dbName, pending)
  }
  return pending
}

// احتساب الراتب الشهري (شاشة فتح راتب شهر): بنود الموظف + حركات الدوام المعتمدة + أقساط السلف والقروض والخصم النقدي + الضريبة.
// نُقل من app/api/hr/[resource]/route.ts ليُستعمل أيضاً من شاشات تعيد احتساب راتب مفتوح (الإجازات والمغادرات والإضافي).

export async function getSalaryOpeningRows(year: number, month: number, excludeExisting = true, employeeIds: number[] = []) {
  await ensureAttendanceSchema()
  await ensurePayrollWorkColumns()
  const daysInMonth = new Date(year, month, 0).getDate()
  const monthStart = `${year}-${String(month).padStart(2, "0")}-01`
  const monthEnd = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`
  const rows = await sql`
    SELECT e.id, e.employee_code, e.full_name, e.other_name, e.department_id, e.job_id,
      e.salary_type, e.contract_type, e.salary_currency, e.tax_law_id, e.is_taxed,
      d.department_name, j.name AS job_name,
      COALESCE(c.currency_name, e.salary_currency, '') AS currency_name,
      first_item.calculated_amount AS basic_salary, first_item.pay_rate, work.worked_days, work.worked_hours,
      COALESCE(SUM(CASE WHEN esi.id<>first_item.id AND si.item_type='earning' AND COALESCE(si.add_to_total_salary,true) THEN CASE WHEN COALESCE(si.calculation_method,si.calculation_type)='percentage' THEN first_item.calculated_amount*LEAST(esi.amount,100)/100 ELSE esi.amount*CASE WHEN COALESCE(si.amount_period,si.calculation_type)='daily' THEN work.day_factor ELSE 1 END END ELSE 0 END), 0) AS earnings,
      COALESCE(SUM(CASE WHEN esi.id<>first_item.id AND si.item_type='deduction' THEN CASE WHEN COALESCE(si.calculation_method,si.calculation_type)='percentage' THEN first_item.calculated_amount*LEAST(esi.amount,100)/100 ELSE esi.amount*CASE WHEN COALESCE(si.amount_period,si.calculation_type)='daily' THEN work.day_factor ELSE 1 END END ELSE 0 END), 0) AS deductions,
      COALESCE(SUM(CASE WHEN si.taxable THEN (CASE WHEN si.item_type='deduction' THEN -1 ELSE 1 END)*(CASE WHEN esi.id=first_item.id THEN first_item.calculated_amount WHEN COALESCE(si.calculation_method,si.calculation_type)='percentage' THEN first_item.calculated_amount*LEAST(esi.amount,100)/100 ELSE esi.amount*CASE WHEN COALESCE(si.amount_period,si.calculation_type)='daily' THEN work.day_factor ELSE 1 END END) ELSE 0 END), 0) AS taxable_items,
      COALESCE((SELECT SUM(ete.amount) FROM employee_tax_exemptions_tbl ete WHERE ete.employee_id=e.id), 0) AS annual_exemptions,
      COALESCE((SELECT json_agg(json_build_object('from_amount',b.from_amount,'to_amount',b.to_amount,'tax_percent',b.tax_percent) ORDER BY b.from_amount) FROM tax_law_brackets_tbl b WHERE b.tax_law_id=e.tax_law_id), '[]') AS brackets
    FROM employees_tbl e
    JOIN departments d ON d.id=e.department_id AND COALESCE(d.is_active,true)
    JOIN employee_jobs_tbl j ON j.id=e.job_id AND j.is_active
    JOIN tax_laws_tbl tl ON tl.id=e.tax_law_id AND tl.is_active
    -- نوع الراتب (employees_tbl.salary_type): شهري ⇐ مبلغ البند الأول، يومي ⇐ أجر اليوم × أيام العمل، بالساعة ⇐ أجر الساعة × ساعات العمل
    -- (من سجلات الدوام المعالَجة attendance_days_tbl؛ ساعات الإضافي خارجها — تُسعَّر بحركات الإضافي)
    JOIN LATERAL (
      SELECT wd.worked_days, wd.worked_hours, CASE WHEN COALESCE(e.salary_type,'monthly') IN ('daily','hourly') THEN wd.worked_days ELSE ${daysInMonth} END AS day_factor
      FROM (
        SELECT COUNT(*) FILTER (WHERE ad.worked_minutes > 0 OR ad.status IN ('present','late','incomplete','unscheduled','holiday_work','mission'))::int AS worked_days,
          ROUND(COALESCE(SUM(GREATEST(ad.worked_minutes - ad.overtime_minutes, 0)), 0) / 60.0, 2) AS worked_hours
        FROM attendance_days_tbl ad WHERE ad.employee_id=e.id AND ad.work_date BETWEEN ${monthStart}::date AND ${monthEnd}::date
      ) wd
    ) work ON true
    JOIN LATERAL (
      SELECT first_esi.id, first_esi.amount AS pay_rate,
        CASE COALESCE(e.salary_type,'monthly')
          WHEN 'daily' THEN first_esi.amount * work.worked_days
          WHEN 'hourly' THEN first_esi.amount * work.worked_hours
          ELSE first_esi.amount * CASE WHEN COALESCE(first_si.amount_period,first_si.calculation_type)='daily' THEN ${daysInMonth} ELSE 1 END
        END AS calculated_amount
      FROM employee_salary_items_tbl first_esi
      JOIN salary_items_tbl first_si ON first_si.id=first_esi.salary_item_id AND first_si.is_active
      WHERE first_esi.employee_id=e.id
      ORDER BY first_esi.id
      LIMIT 1
    ) first_item ON true
    LEFT JOIN currency c ON c.id::text=e.salary_currency OR c.currency_code=e.salary_currency
    JOIN employee_salary_items_tbl esi ON esi.employee_id=e.id
    JOIN salary_items_tbl si ON si.id=esi.salary_item_id AND si.is_active
    WHERE e.status=1
      AND (${employeeIds.length === 0} OR e.id = ANY(${employeeIds}::int[]))
      AND e.salary_currency IS NOT NULL AND e.salary_currency<>''
      AND e.hire_date<=${monthEnd}::date
      AND (e.end_date IS NULL OR e.end_date>=${monthStart}::date)
      AND (${excludeExisting} = false OR NOT EXISTS (
        SELECT 1 FROM payroll_tbl p JOIN salary_periods_tbl sp ON sp.id=p.period_id
        WHERE p.employee_id=e.id AND sp.year=${year} AND sp.month=${month}
      ))
    GROUP BY e.id,d.department_name,j.name,c.currency_name,first_item.id,first_item.calculated_amount,first_item.pay_rate,work.worked_days,work.worked_hours,work.day_factor
    ORDER BY e.employee_code
  `
  // حركات الدوام المعتمدة للشهر (إضافي/خصومات/مكافآت...) — تُضاف للاستحقاقات والخصومات وتدخل وعاء الضريبة
  const { totals: attendance } = await attendancePayrollTotals(year, month, (rows as any[]).map((row) => ({ id: Number(row.id), basic_salary: Number(row.basic_salary) || 0, salary_type: String(row.salary_type || "monthly"), pay_rate: Number(row.pay_rate) || 0 })))
  // أقساط السلف والقروض والخصم النقدي للشهر (lib/salary-deductions.ts) — تُخصم من الصافي ولا تمس وعاء الضريبة
  const salaryDeductions = await salaryDeductionTotals(year, month, (rows as any[]).map((row) => Number(row.id)))
  return rows.map((row: any) => {
    const basicSalary = Number(row.basic_salary) || 0
    const att = attendance.get(Number(row.id))
    const attendanceEarnings = att?.earnings || 0
    const attendanceDeductions = att?.deductions || 0
    const earnings = (Number(row.earnings) || 0) + attendanceEarnings
    const deductions = (Number(row.deductions) || 0) + attendanceDeductions
    const taxableAmount = Math.max(0, (Number(row.taxable_items) || basicSalary) + attendanceEarnings - attendanceDeductions - (Number(row.annual_exemptions) || 0) / 12)
    const bracket = (Array.isArray(row.brackets) ? row.brackets : []).filter((item: any) => taxableAmount >= Number(item.from_amount) && (item.to_amount == null || taxableAmount <= Number(item.to_amount))).at(-1)
    const incomeTax = row.is_taxed ? taxableAmount * (Number(bracket?.tax_percent) || 0) / 100 : 0
    const ded = salaryDeductions.get(Number(row.id))
    const salaryDeductionsTotal = ded?.total || 0
    return { ...row, selected: true, basic_salary: basicSalary, pay_rate: Number(row.pay_rate) || 0, worked_days: Number(row.worked_days) || 0, worked_hours: Number(row.worked_hours) || 0, earnings, deductions, attendance_earnings: attendanceEarnings, attendance_deductions: attendanceDeductions, attendance_details: att?.lines || [], income_tax: incomeTax, advance_deductions: ded?.advance || 0, loan_deductions: ded?.loan || 0, cash_deductions: ded?.cash || 0, salary_deductions_total: salaryDeductionsTotal, salary_deduction_details: ded?.lines || [], total_salary: basicSalary + earnings - deductions, net_salary: basicSalary + earnings - deductions - incomeTax - salaryDeductionsTotal }
  })
}
export async function savePayrollRow(periodId: number, row: any, overwriteOpen: boolean) {
  const details = JSON.stringify(row.attendance_details || [])
  const deductionDetails = JSON.stringify(row.salary_deduction_details || [])
  await ensurePayrollWorkColumns()
  const work = { type: String(row.salary_type || "monthly"), rate: Number(row.pay_rate) || 0, days: Number(row.worked_days) || 0, hours: Number(row.worked_hours) || 0 }
  if (overwriteOpen) {
    return sql`INSERT INTO payroll_tbl(period_id,employee_id,basic_salary,earnings,deductions,income_tax,net_salary,attendance_earnings,attendance_deductions,attendance_details,advance_deductions,loan_deductions,cash_deductions,salary_deduction_details,salary_type,pay_rate,worked_days,worked_hours)
      VALUES(${periodId},${row.id},${row.basic_salary},${row.earnings},${row.deductions},${row.income_tax},${row.net_salary},${row.attendance_earnings || 0},${row.attendance_deductions || 0},${details}::jsonb,${row.advance_deductions || 0},${row.loan_deductions || 0},${row.cash_deductions || 0},${deductionDetails}::jsonb,${work.type},${work.rate},${work.days},${work.hours})
      ON CONFLICT(period_id,employee_id) DO UPDATE SET basic_salary=EXCLUDED.basic_salary,salary_type=EXCLUDED.salary_type,pay_rate=EXCLUDED.pay_rate,worked_days=EXCLUDED.worked_days,worked_hours=EXCLUDED.worked_hours,earnings=EXCLUDED.earnings,deductions=EXCLUDED.deductions,income_tax=EXCLUDED.income_tax,net_salary=EXCLUDED.net_salary,
        attendance_earnings=EXCLUDED.attendance_earnings,attendance_deductions=EXCLUDED.attendance_deductions,attendance_details=EXCLUDED.attendance_details,
        advance_deductions=EXCLUDED.advance_deductions,loan_deductions=EXCLUDED.loan_deductions,cash_deductions=EXCLUDED.cash_deductions,salary_deduction_details=EXCLUDED.salary_deduction_details
      WHERE COALESCE(payroll_tbl.is_closed,false)=false AND payroll_tbl.journal_id IS NULL`
  }
  return sql`INSERT INTO payroll_tbl(period_id,employee_id,basic_salary,earnings,deductions,income_tax,net_salary,attendance_earnings,attendance_deductions,attendance_details,advance_deductions,loan_deductions,cash_deductions,salary_deduction_details,salary_type,pay_rate,worked_days,worked_hours)
    VALUES(${periodId},${row.id},${row.basic_salary},${row.earnings},${row.deductions},${row.income_tax},${row.net_salary},${row.attendance_earnings || 0},${row.attendance_deductions || 0},${details}::jsonb,${row.advance_deductions || 0},${row.loan_deductions || 0},${row.cash_deductions || 0},${deductionDetails}::jsonb,${work.type},${work.rate},${work.days},${work.hours})
    ON CONFLICT(period_id,employee_id) DO NOTHING`
}

/** حالة راتب موظف في شهر: none = لم يُفتح، open = مفتوح وغير مصروف، closed = مغلق أو منفّذ قيده (مدفوع). */
export async function employeePayrollState(employeeId: number, year: number, month: number) {
  const row = ((await sql`
    SELECT p.id, p.period_id, COALESCE(p.is_closed,false) AS is_closed, p.journal_id
    FROM payroll_tbl p JOIN salary_periods_tbl sp ON sp.id=p.period_id
    WHERE p.employee_id=${employeeId} AND sp.year=${year} AND sp.month=${month}
    LIMIT 1
  `) as any[])[0]
  if (!row) return { state: "none" as const }
  if (row.is_closed || row.journal_id) return { state: "closed" as const, periodId: Number(row.period_id) }
  return { state: "open" as const, periodId: Number(row.period_id) }
}

/** إعادة احتساب راتب موظف مفتوح لشهر (لا يمس المغلق/المدفوع). */
export async function recalcOpenEmployeePayroll(employeeId: number, year: number, month: number) {
  const status = await employeePayrollState(employeeId, year, month)
  if (status.state !== "open") return false
  const rows = await getSalaryOpeningRows(year, month, false, [employeeId])
  const row = rows.find((item: any) => Number(item.id) === employeeId)
  if (!row) return false
  await savePayrollRow(status.periodId, row, true)
  return true
}
