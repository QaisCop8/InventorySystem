import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"
import { authorizeTransaction, type TransactionAction } from "@/lib/transaction-permissions"
import {
  LEAVE_TYPES,
  annualEntitlement,
  employeeBalance,
  ensureLeaveSchema,
  existingLeaveTransactions,
  hoursBetween,
  isLeaveType,
  isoDate,
  leaveDates,
  leaveSettings,
  monthsOf,
  normalizeSickTiers,
  payrollMonthsError,
  planLeaveTransactions,
  planSickYear,
  recalcPayrollMonths,
  replaceLeaveTransactions,
  saveLeaveSettings,
  serviceYears,
  sickPercentForDay,
  usedLeaveDays,
  type LeaveRecord,
  type LeaveSettings,
  type MonthRef,
  type PlannedTransaction,
} from "@/lib/employee-leaves"

// الإجازات والمغادرات والعمل الإضافي — lib/employee-leaves.ts
//   GET    ?from&to&employee_ids&type                         ⇒ الحركات
//   GET    ?settings=1                                         ⇒ الإعدادات
//   GET    ?view=balances&year&employee_ids                    ⇒ أرصدة الموظفين للسنة
//   POST   { employee_id, leave_type, from_date, to_date, from_time, to_time, hours, rate, notes }
//   POST   { action: "save-settings", settings }   ·   { action: "save-balance", employee_id, year, balance_type, entitled_days, carried_days, sick_tiers, sick_beyond_percent, notes }
//   POST   { action: "generate-balances", year, overwrite }  ·   { action: "carry-over", year, max_days }
//   PUT    { id, ...نفس الحقول }   ·   DELETE ?id

const ids = (value: string | null) => String(value || "").split(",").map(Number).filter((id) => Number.isInteger(id) && id > 0)
const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status })

async function authorize(request: NextRequest, action: TransactionAction) {
  const user = await getSessionUser(request)
  if (!user) return { ok: false as const, response: fail("يجب تسجيل الدخول", 401), userId: null }
  const result = await authorizeTransaction(request, "hr_employee_leaves", action)
  if (!result.ok) return { ok: false as const, response: result.response, userId: null }
  return { ok: true as const, userId: Number((user as any).user_id) || null }
}

const employeeOf = async (id: number) =>
  ((await sql`SELECT id, employee_code, full_name, hire_date::text AS hire_date, end_date::text AS end_date, status FROM employees_tbl WHERE id = ${id}`) as any[])[0] as
    { id: number; employee_code: string; full_name: string; hire_date: string; end_date: string | null; status: number } | undefined

export async function GET(request: NextRequest) {
  try {
    const auth = await authorize(request, "view")
    if (!auth.ok) return auth.response
    await ensureLeaveSchema()
    const p = request.nextUrl.searchParams
    const settings = await leaveSettings()
    if (p.get("settings") === "1") return NextResponse.json(settings)

    if (p.get("view") === "balances") {
      const year = Number(p.get("year")) || new Date().getFullYear()
      const employeeIds = ids(p.get("employee_ids"))
      const employees = (await sql`
        SELECT e.id, e.employee_code, e.full_name, e.hire_date::text AS hire_date, dep.department_name
        FROM employees_tbl e LEFT JOIN departments dep ON dep.id = e.department_id
        WHERE e.hire_date <= ${`${year}-12-31`}::date AND (e.end_date IS NULL OR e.end_date >= ${`${year}-01-01`}::date)
          AND (e.status = 1 OR EXISTS (SELECT 1 FROM employee_leaves_tbl l WHERE l.employee_id = e.id AND EXTRACT(YEAR FROM l.from_date) = ${year}))
          AND (${employeeIds.length === 0} OR e.id = ANY(${employeeIds}::int[]))
        ORDER BY e.employee_code
      `) as any[]
      const stored = (await sql`
        SELECT employee_id, balance_type, entitled_days::float AS entitled_days, carried_days::float AS carried_days, sick_tiers, sick_beyond_percent::float AS sick_beyond_percent, notes
        FROM employee_leave_balances_tbl WHERE year = ${year}
      `) as any[]
      const storedOf = (employeeId: number, type: string) => stored.find((row) => Number(row.employee_id) === employeeId && row.balance_type === type)
      const used = await usedLeaveDays(year, employees.map((row) => Number(row.id)))
      const hours = (await sql`
        SELECT employee_id, leave_type, SUM(hours)::float AS hours FROM employee_leaves_tbl
        WHERE EXTRACT(YEAR FROM from_date) = ${year} AND leave_type IN ('private_departure','official_departure','overtime')
        GROUP BY employee_id, leave_type
      `) as any[]
      const hoursOf = (employeeId: number, type: string) => Number(hours.find((row) => Number(row.employee_id) === employeeId && row.leave_type === type)?.hours) || 0
      return NextResponse.json(employees.map((employee) => {
        const id = Number(employee.id)
        const annual = storedOf(id, "annual")
        const sick = storedOf(id, "sick")
        const sickTiers = sick?.sick_tiers ? normalizeSickTiers(sick.sick_tiers) : settings.sickTiers
        const sickBeyond = sick?.sick_beyond_percent ?? settings.sickBeyondPercent
        const entitled = annual ? Number(annual.entitled_days) : annualEntitlement(employee.hire_date, year, settings.annualTiers)
        const carried = annual ? Number(annual.carried_days) : 0
        const annualUsed = used.get(`${id}|annual`) || 0
        const sickUsed = used.get(`${id}|sick`) || 0
        return {
          ...employee,
          service_years: serviceYears(employee.hire_date, `${year}-01-01`),
          annual_stored: Boolean(annual), annual_entitled: entitled, annual_carried: carried, annual_used: annualUsed, annual_remaining: round2(entitled + carried - annualUsed),
          annual_notes: annual?.notes || "",
          sick_stored: Boolean(sick), sick_tiers: sickTiers, sick_beyond_percent: sickBeyond, sick_used: sickUsed,
          sick_next_percent: sickPercentForDay(sickUsed + 1, sickTiers, sickBeyond),
          unpaid_used: used.get(`${id}|unpaid`) || 0,
          private_departure_hours: hoursOf(id, "private_departure"), official_departure_hours: hoursOf(id, "official_departure"), overtime_hours: hoursOf(id, "overtime"),
        }
      }))
    }

    const today = new Date().toISOString().slice(0, 10)
    const from = isoDate(p.get("from")) || `${today.slice(0, 4)}-01-01`
    const to = isoDate(p.get("to")) || `${today.slice(0, 4)}-12-31`
    const employeeIds = ids(p.get("employee_ids"))
    const type = String(p.get("type") || "")
    const rows = await sql`
      SELECT l.id, l.employee_id, e.employee_code, e.full_name AS employee_name, dep.department_name, l.leave_type,
        l.from_date::text AS from_date, l.to_date::text AS to_date, l.days::float AS days, l.from_time, l.to_time, l.hours::float AS hours,
        l.rate::float AS rate, l.notes, to_char(l.created_at, 'YYYY-MM-DD HH24:MI') AS created_at,
        COALESCE((SELECT json_agg(json_build_object('trans_date', t.trans_date::text, 'trans_type', t.trans_type, 'quantity', t.quantity::float, 'rate', t.rate::float) ORDER BY t.trans_date, t.rate)
          FROM attendance_transactions_tbl t WHERE t.leave_id = l.id), '[]') AS transactions,
        EXISTS (SELECT 1 FROM attendance_transactions_tbl t JOIN payroll_tbl pr ON pr.employee_id = t.employee_id
          JOIN salary_periods_tbl sp ON sp.id = pr.period_id AND sp.year = EXTRACT(YEAR FROM t.trans_date) AND sp.month = EXTRACT(MONTH FROM t.trans_date)
          WHERE t.leave_id = l.id AND (COALESCE(pr.is_closed, false) OR pr.journal_id IS NOT NULL)) AS locked
      FROM employee_leaves_tbl l
      JOIN employees_tbl e ON e.id = l.employee_id
      LEFT JOIN departments dep ON dep.id = e.department_id
      WHERE l.from_date <= ${to}::date AND l.to_date >= ${from}::date
        AND (${employeeIds.length === 0} OR l.employee_id = ANY(${employeeIds}::int[]))
        AND (${type} = '' OR l.leave_type = ${type})
      ORDER BY l.from_date DESC, l.id DESC
    `
    return NextResponse.json(rows)
  } catch (error) {
    console.error("Employee leaves GET error:", error)
    return fail("تعذر تحميل الإجازات والمغادرات", 500)
  }
}

type Valid = { record: LeaveRecord; fromTime: string | null; toTime: string | null; dates: string[] }

async function validate(body: any, settings: LeaveSettings, id = 0): Promise<{ error: string } | Valid> {
  const employeeId = Number(body.employee_id) || 0
  const type = body.leave_type
  if (!employeeId) return { error: "اختر الموظف" }
  if (!isLeaveType(type)) return { error: "اختر نوع الحركة" }
  const employee = await employeeOf(employeeId)
  if (!employee) return { error: "الموظف غير موجود" }
  const fromDate = isoDate(body.from_date)
  if (!fromDate) return { error: "أدخل التاريخ" }
  const notes = String(body.notes || "").trim() || null
  const hireDate = String(employee.hire_date || "").slice(0, 10)
  if (hireDate && fromDate < hireDate) return { error: `التاريخ قبل تاريخ تعيين الموظف (${hireDate})` }

  if (LEAVE_TYPES[type].unit === "days") {
    const toDate = isoDate(body.to_date) || fromDate
    if (toDate < fromDate) return { error: "تاريخ النهاية قبل تاريخ البداية" }
    if (toDate.slice(0, 4) !== fromDate.slice(0, 4)) return { error: "الإجازة يجب أن تكون ضمن سنة واحدة — قسّمها إلى حركتين عند نهاية السنة" }
    if (employee.end_date && toDate > String(employee.end_date).slice(0, 10)) return { error: "الإجازة بعد تاريخ انتهاء خدمة الموظف" }
    const dates = await leaveDates(employeeId, fromDate, toDate, settings)
    if (!dates.length) return { error: "لا توجد أيام إجازة فعلية في الفترة (كلها عطل)" }
    const overlap = ((await sql`
      SELECT leave_type, from_date::text AS from_date, to_date::text AS to_date FROM employee_leaves_tbl
      WHERE employee_id = ${employeeId} AND id <> ${id} AND leave_type IN ('annual','sick','unpaid')
        AND from_date <= ${toDate}::date AND to_date >= ${fromDate}::date LIMIT 1
    `) as any[])[0]
    if (overlap) return { error: `تتداخل مع ${LEAVE_TYPES[overlap.leave_type as keyof typeof LEAVE_TYPES]?.label || "إجازة"} من ${overlap.from_date} إلى ${overlap.to_date}` }
    return { record: { id, employee_id: employeeId, leave_type: type, from_date: fromDate, to_date: toDate, days: dates.length, hours: 0, rate: null, notes }, fromTime: null, toTime: null, dates }
  }

  const fromTime = /^\d{1,2}:\d{2}$/.test(String(body.from_time || "")) ? String(body.from_time) : null
  const toTime = /^\d{1,2}:\d{2}$/.test(String(body.to_time || "")) ? String(body.to_time) : null
  const hours = fromTime && toTime ? hoursBetween(fromTime, toTime) : round2(Number(body.hours) || 0)
  if (!(hours > 0)) return { error: "أدخل وقت البداية والنهاية أو عدد الساعات" }
  if (hours > 24) return { error: "عدد الساعات أكبر من يوم" }
  let rate: number | null = null
  if (type === "overtime") {
    rate = round2(Number(body.rate) || 0)
    if (!(rate > 0) || rate > 1000) return { error: "أدخل نسبة العمل الإضافي" }
  }
  return { record: { id, employee_id: employeeId, leave_type: type, from_date: fromDate, to_date: fromDate, days: 0, hours, rate, notes }, fromTime, toTime, dates: [fromDate] }
}

/** خطة الحفظ: الحركات الجديدة لكل إجازة متأثرة + الأشهر التي يجب أن يكون راتبها مفتوحاً. */
async function buildPlan(valid: Valid | null, previous: LeaveRecord | null, settings: LeaveSettings) {
  const employeeId = valid?.record.employee_id || previous!.employee_id
  const employee = (await employeeOf(employeeId))!
  const writes: Array<{ leave: LeaveRecord; planned: PlannedTransaction[] }> = []
  const touched: Array<{ trans_date: string }> = []
  // الحركة نفسها (غير المرضية) — المرضية تُخطَّط مع سنتها
  if (valid && valid.record.leave_type !== "sick") {
    const planned = planLeaveTransactions(valid.record, valid.dates)
    writes.push({ leave: valid.record, planned })
    touched.push(...planned)
  }
  if (previous) touched.push(...(await existingLeaveTransactions(previous.id)))
  // سنوات المرضية المتأثرة: سنة الحركة الجديدة إن كانت مرضية، وسنة القديمة إن كانت مرضية
  const sickYears = new Set<number>()
  if (valid?.record.leave_type === "sick") sickYears.add(+valid.record.from_date.slice(0, 4))
  if (previous?.leave_type === "sick") sickYears.add(+previous.from_date.slice(0, 4))
  for (const year of sickYears) {
    const plans = await planSickYear(employee, year, settings, valid?.record || null, valid ? 0 : previous?.id || 0)
    for (const plan of plans) {
      if (!plan.changed) continue
      writes.push({ leave: plan.leave, planned: plan.planned })
      touched.push(...plan.planned, ...plan.previous)
    }
  }
  return { employee, writes, months: monthsOf(touched) as MonthRef[] }
}

async function annualBalanceError(valid: Valid, settings: LeaveSettings) {
  if (valid.record.leave_type !== "annual" || settings.allowNegativeAnnual) return ""
  const employee = (await employeeOf(valid.record.employee_id))!
  const year = +valid.record.from_date.slice(0, 4)
  const balance = await employeeBalance(employee, year, "annual", settings)
  const used = (await usedLeaveDays(year, [employee.id], valid.record.id)).get(`${employee.id}|annual`) || 0
  const remaining = round2(balance.entitled_days + balance.carried_days - used)
  return valid.record.days > remaining ? `رصيد الإجازة السنوية لسنة ${year} غير كافٍ — المتبقي ${remaining} يوم والمطلوب ${valid.record.days}` : ""
}

async function persist(valid: Valid | null, previous: LeaveRecord | null, userId: number | null, settings: LeaveSettings) {
  const plan = await buildPlan(valid, previous, settings)
  const monthsError = await payrollMonthsError(plan.employee.id, plan.months)
  if (monthsError) return { error: monthsError }
  let id = previous?.id || 0
  if (valid) {
    const r = valid.record
    if (id) {
      await sql`
        UPDATE employee_leaves_tbl SET leave_type = ${r.leave_type}, from_date = ${r.from_date}, to_date = ${r.to_date}, days = ${r.days},
          from_time = ${valid.fromTime}, to_time = ${valid.toTime}, hours = ${r.hours}, rate = ${r.rate}, notes = ${r.notes},
          updated_by = ${userId}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${id}
      `
    } else {
      id = Number(((await sql`
        INSERT INTO employee_leaves_tbl (employee_id, leave_type, from_date, to_date, days, from_time, to_time, hours, rate, notes, created_by)
        VALUES (${r.employee_id}, ${r.leave_type}, ${r.from_date}, ${r.to_date}, ${r.days}, ${valid.fromTime}, ${valid.toTime}, ${r.hours}, ${r.rate}, ${r.notes}, ${userId})
        RETURNING id
      `) as any[])[0].id)
    }
    r.id = id
    // يُثبَّت رصيد السنة عند أول استخدام فلا يتغير بتعديل الإعدادات لاحقاً
    if (r.leave_type === "annual" || r.leave_type === "sick") await employeeBalance(plan.employee, +r.from_date.slice(0, 4), r.leave_type, settings, true)
  } else if (previous) {
    await sql`DELETE FROM attendance_transactions_tbl WHERE leave_id = ${previous.id}`
    await sql`DELETE FROM employee_leaves_tbl WHERE id = ${previous.id}`
  }
  for (const write of plan.writes) {
    if (!write.leave.id) write.leave.id = id
    await replaceLeaveTransactions(write.leave, write.planned, userId)
  }
  await recalcPayrollMonths(plan.employee.id, plan.months)
  return { id }
}

async function loadLeave(id: number) {
  return ((await sql`
    SELECT id, employee_id, leave_type, from_date::text AS from_date, to_date::text AS to_date, days::float AS days, hours::float AS hours, rate::float AS rate, notes
    FROM employee_leaves_tbl WHERE id = ${id}
  `) as any[])[0] as LeaveRecord | undefined
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    const action: TransactionAction = ["save-settings", "save-balance", "generate-balances", "carry-over"].includes(body.action) ? "update" : "create"
    const auth = await authorize(request, action)
    if (!auth.ok) return auth.response
    await ensureLeaveSchema()
    const settings = await leaveSettings()

    if (body.action === "save-settings") {
      await saveLeaveSettings(body.settings || {})
      return NextResponse.json(await leaveSettings())
    }

    if (body.action === "save-balance") {
      const employeeId = Number(body.employee_id) || 0
      const year = Number(body.year) || 0
      const type = body.balance_type === "sick" ? "sick" : body.balance_type === "annual" ? "annual" : null
      if (!employeeId || year < 2000 || !type) return fail("بيانات الرصيد غير مكتملة")
      const employee = await employeeOf(employeeId)
      if (!employee) return fail("الموظف غير موجود")
      const entitled = round2(Number(body.entitled_days) || 0)
      const carried = round2(Number(body.carried_days) || 0)
      if (entitled < 0) return fail("الرصيد لا يكون سالباً")
      const tiers = type === "sick" ? normalizeSickTiers(body.sick_tiers) : null
      const beyond = type === "sick" ? Math.min(100, Math.max(0, Number(body.sick_beyond_percent) || 0)) : null
      // تغيير شرائح المرضية يعيد توزيع خصوماتها — يجب أن تكون رواتب الأشهر المتأثرة مفتوحة
      let months: MonthRef[] = []
      let sickWrites: Array<{ leave: LeaveRecord; planned: PlannedTransaction[] }> = []
      const current = await employeeBalance(employee, year, type, settings, true)
      await sql`
        UPDATE employee_leave_balances_tbl SET entitled_days = ${type === "sick" ? (tiers || []).reduce((sum, tier) => sum + tier.days, 0) : entitled}, carried_days = ${type === "annual" ? carried : 0},
          sick_tiers = ${tiers ? JSON.stringify(tiers) : null}::jsonb, sick_beyond_percent = ${beyond}, notes = ${String(body.notes || "").trim() || null},
          updated_by = ${auth.userId}, updated_at = CURRENT_TIMESTAMP
        WHERE employee_id = ${employeeId} AND year = ${year} AND balance_type = ${type}
      `
      if (type === "sick") {
        const plans = (await planSickYear(employee, year, settings, null)).filter((plan) => plan.changed)
        sickWrites = plans.map((plan) => ({ leave: plan.leave, planned: plan.planned }))
        months = monthsOf(plans.flatMap((plan) => [...plan.planned, ...plan.previous]))
        const monthsError = await payrollMonthsError(employeeId, months)
        if (monthsError) {
          await sql`
            UPDATE employee_leave_balances_tbl SET sick_tiers = ${JSON.stringify(current.sick_tiers || settings.sickTiers)}::jsonb, sick_beyond_percent = ${current.sick_beyond_percent},
              entitled_days = ${current.entitled_days}
            WHERE employee_id = ${employeeId} AND year = ${year} AND balance_type = 'sick'
          `
          return fail(`تغيير الشرائح يعيد احتساب إجازات مرضية مسجلة: ${monthsError}`)
        }
        for (const write of sickWrites) await replaceLeaveTransactions(write.leave, write.planned, auth.userId)
        await recalcPayrollMonths(employeeId, months)
      }
      return NextResponse.json({ ok: true })
    }

    if (body.action === "generate-balances") {
      const year = Number(body.year) || 0
      if (year < 2000) return fail("اختر السنة")
      const employees = (await sql`
        SELECT id, hire_date::text AS hire_date FROM employees_tbl
        WHERE status = 1 AND hire_date <= ${`${year}-12-31`}::date AND (end_date IS NULL OR end_date >= ${`${year}-01-01`}::date)
      `) as any[]
      let created = 0
      for (const employee of employees) {
        const entitled = annualEntitlement(employee.hire_date, year, settings.annualTiers)
        const result = body.overwrite
          ? await sql`
              INSERT INTO employee_leave_balances_tbl (employee_id, year, balance_type, entitled_days) VALUES (${employee.id}, ${year}, 'annual', ${entitled})
              ON CONFLICT (employee_id, year, balance_type) DO UPDATE SET entitled_days = EXCLUDED.entitled_days, updated_by = ${auth.userId}, updated_at = CURRENT_TIMESTAMP RETURNING id`
          : await sql`
              INSERT INTO employee_leave_balances_tbl (employee_id, year, balance_type, entitled_days) VALUES (${employee.id}, ${year}, 'annual', ${entitled})
              ON CONFLICT (employee_id, year, balance_type) DO NOTHING RETURNING id`
        created += (result as any[]).length
        await employeeBalance(employee, year, "sick", settings, true)
      }
      return NextResponse.json({ count: created })
    }

    if (body.action === "carry-over") {
      // تدوير المتبقي من رصيد السنة السابقة (بحد أقصى اختياري) إلى السنة المختارة
      const year = Number(body.year) || 0
      const maxDays = body.max_days === "" || body.max_days == null ? null : Math.max(0, Number(body.max_days) || 0)
      if (year < 2000) return fail("اختر السنة")
      const employees = (await sql`
        SELECT id, hire_date::text AS hire_date FROM employees_tbl
        WHERE status = 1 AND hire_date <= ${`${year - 1}-12-31`}::date AND (end_date IS NULL OR end_date >= ${`${year}-01-01`}::date)
      `) as any[]
      const used = await usedLeaveDays(year - 1, employees.map((row) => Number(row.id)))
      let count = 0
      for (const employee of employees) {
        const previous = await employeeBalance(employee, year - 1, "annual", settings)
        const remaining = Math.max(0, round2(previous.entitled_days + previous.carried_days - (used.get(`${employee.id}|annual`) || 0)))
        const carried = maxDays == null ? remaining : Math.min(remaining, maxDays)
        await employeeBalance(employee, year, "annual", settings, true)
        await sql`UPDATE employee_leave_balances_tbl SET carried_days = ${carried}, updated_by = ${auth.userId}, updated_at = CURRENT_TIMESTAMP WHERE employee_id = ${employee.id} AND year = ${year} AND balance_type = 'annual'`
        count++
      }
      return NextResponse.json({ count })
    }

    const valid = await validate(body, settings)
    if ("error" in valid) return fail(valid.error)
    const balanceError = await annualBalanceError(valid, settings)
    if (balanceError) return fail(balanceError)
    const result = await persist(valid, null, auth.userId, settings)
    if ("error" in result) return fail(result.error as string)
    return NextResponse.json(result)
  } catch (error) {
    console.error("Employee leaves POST error:", error)
    return fail("تعذر حفظ الحركة", 500)
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await authorize(request, "update")
    if (!auth.ok) return auth.response
    await ensureLeaveSchema()
    const body = await request.json().catch(() => ({}))
    const previous = await loadLeave(Number(body.id) || 0)
    if (!previous) return fail("الحركة غير موجودة", 404)
    if (Number(body.employee_id) !== Number(previous.employee_id)) return fail("لا يمكن تغيير الموظف — احذف الحركة وأدخلها للموظف الصحيح")
    const settings = await leaveSettings()
    const valid = await validate(body, settings, previous.id)
    if ("error" in valid) return fail(valid.error)
    const balanceError = await annualBalanceError(valid, settings)
    if (balanceError) return fail(balanceError)
    const result = await persist(valid, previous, auth.userId, settings)
    if ("error" in result) return fail(result.error as string)
    return NextResponse.json(result)
  } catch (error) {
    console.error("Employee leaves PUT error:", error)
    return fail("تعذر تعديل الحركة", 500)
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await authorize(request, "delete")
    if (!auth.ok) return auth.response
    await ensureLeaveSchema()
    const previous = await loadLeave(Number(request.nextUrl.searchParams.get("id")) || 0)
    if (!previous) return fail("الحركة غير موجودة", 404)
    const result = await persist(null, previous, auth.userId, await leaveSettings())
    if ("error" in result) return fail(result.error as string)
    return NextResponse.json({ deleted: true })
  } catch (error) {
    console.error("Employee leaves DELETE error:", error)
    return fail("تعذر حذف الحركة", 500)
  }
}
