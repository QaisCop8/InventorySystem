import sql, { resolveCurrentDbName } from "@/lib/database"
import { ensureHrSchema } from "@/lib/hr-schema"
import { ensureAttendanceSchema, ATTENDANCE_TRANSACTION_TYPES } from "@/lib/attendance-engine"
import { employeePayrollState, recalcOpenEmployeePayroll } from "@/lib/payroll-calc"

// الإجازات والمغادرات والعمل الإضافي (نظام ادارة الموظفين، 2026-12-13). النموذج مأخوذ من برنامج الموارد البشرية للشامل:
//   • جدول حركات واحد (absents هناك ⇐ employee_leaves_tbl هنا): النوع، من/إلى تاريخ، من/إلى ساعة، الأيام/الساعات، نسبة الإضافي.
//   • رصيد سنوي لكل موظف ونوع (Balances هناك ⇐ employee_leave_balances_tbl): رصيد الاستحقاق + المدوّر، وللمرضية شرائح
//     (أيام + نسبة خصم) تُنسخ من الإعدادات وتُعدَّل للموظف.
// كل حركة تولّد حركات دوام معتمدة (attendance_transactions_tbl.leave_id) يسعّرها الراتب كباقي حركات الدوام:
//   سنوية/مرضية 0%/مغادرة رسمية ⇒ للعلم، بدون راتب/مرضية بنسبة/مغادرة خاصة ⇒ خصم، عمل إضافي ⇒ استحقاق بنسبته.
// شرط الحفظ والتعديل والحذف: راتب كل شهر تمسّه الحركة مفتوح للموظف وغير مغلق ولا مصروف — وبعدها يُعاد احتسابه فوراً.

export const LEAVE_TYPES = {
  annual: { label: "إجازة سنوية", unit: "days" },
  sick: { label: "إجازة مرضية", unit: "days" },
  unpaid: { label: "إجازة بدون راتب", unit: "days" },
  private_departure: { label: "مغادرة خاصة (مع خصم)", unit: "hours" },
  official_departure: { label: "مغادرة رسمية", unit: "hours" },
  overtime: { label: "عمل إضافي", unit: "hours" },
} as const
export type LeaveType = keyof typeof LEAVE_TYPES
export const isLeaveType = (value: unknown): value is LeaveType => typeof value === "string" && value in LEAVE_TYPES

export type AnnualTier = { from_years: number; days: number }
export type SickTier = { days: number; percent: number }
export type LeaveSettings = {
  annualTiers: AnnualTier[]
  sickTiers: SickTier[]
  sickBeyondPercent: number
  weekendDays: number[]
  excludeHolidays: boolean
  allowNegativeAnnual: boolean
  overtimeRates: number[]
}

export const LEAVE_SETTINGS = {
  annualTiers: { id: "hr_leave_annual_tiers", description: "شرائح رصيد الإجازة السنوية حسب سنوات الخدمة", fallback: JSON.stringify([{ from_years: 0, days: 14 }, { from_years: 5, days: 21 }]) },
  sickTiers: { id: "hr_leave_sick_tiers", description: "شرائح الإجازة المرضية (أيام ونسبة خصم)", fallback: JSON.stringify([{ days: 14, percent: 0 }, { days: 14, percent: 50 }, { days: 14, percent: 75 }]) },
  sickBeyondPercent: { id: "hr_leave_sick_beyond_percent", description: "نسبة خصم الإجازة المرضية بعد آخر شريحة", fallback: "100" },
  weekendDays: { id: "hr_leave_weekend_days", description: "أيام العطلة الأسبوعية التي لا تُحسب من الإجازة", fallback: "" },
  excludeHolidays: { id: "hr_leave_exclude_holidays", description: "عدم احتساب العطل الرسمية من أيام الإجازة", fallback: "false" },
  allowNegativeAnnual: { id: "hr_leave_allow_negative", description: "السماح بتجاوز رصيد الإجازة السنوية", fallback: "false" },
  overtimeRates: { id: "hr_leave_overtime_rates", description: "نسب العمل الإضافي المقترحة", fallback: "50,100,150,200" },
} as const

const ready = new Map<string, Promise<void>>()
export async function ensureLeaveSchema() {
  await ensureHrSchema()
  await ensureAttendanceSchema()
  const dbName = (await resolveCurrentDbName()) || "default"
  let pending = ready.get(dbName)
  if (!pending) {
    pending = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS employee_leaves_tbl (
        id SERIAL PRIMARY KEY,
        employee_id INTEGER NOT NULL REFERENCES employees_tbl(id),
        leave_type VARCHAR(30) NOT NULL,
        from_date DATE NOT NULL,
        to_date DATE NOT NULL,
        days NUMERIC(8,2) NOT NULL DEFAULT 0,
        from_time VARCHAR(5),
        to_time VARCHAR(5),
        hours NUMERIC(8,2) NOT NULL DEFAULT 0,
        rate NUMERIC(8,2),
        notes TEXT,
        created_by INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_by INTEGER,
        updated_at TIMESTAMP
      )`
      await sql`CREATE INDEX IF NOT EXISTS idx_employee_leaves_emp ON employee_leaves_tbl(employee_id, from_date)`
      await sql`CREATE TABLE IF NOT EXISTS employee_leave_balances_tbl (
        id SERIAL PRIMARY KEY,
        employee_id INTEGER NOT NULL REFERENCES employees_tbl(id) ON DELETE CASCADE,
        year INTEGER NOT NULL,
        balance_type VARCHAR(10) NOT NULL,
        entitled_days NUMERIC(8,2) NOT NULL DEFAULT 0,
        carried_days NUMERIC(8,2) NOT NULL DEFAULT 0,
        sick_tiers JSONB,
        sick_beyond_percent NUMERIC(8,2),
        notes TEXT,
        updated_by INTEGER,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(employee_id, year, balance_type)
      )`
    })().catch((error) => { ready.delete(dbName); throw error })
    ready.set(dbName, pending)
  }
  return pending
}

// ── الإعدادات ──
const num = (value: unknown, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback)
const parseJson = <T,>(text: string, fallback: T): T => { try { return JSON.parse(text) as T } catch { return fallback } }
export function normalizeAnnualTiers(input: unknown): AnnualTier[] {
  const rows = (Array.isArray(input) ? input : []).map((row: any) => ({ from_years: Math.max(0, num(row?.from_years)), days: Math.max(0, num(row?.days)) }))
  const unique = new Map<number, AnnualTier>()
  for (const row of rows) unique.set(row.from_years, row)
  const list = [...unique.values()].sort((a, b) => a.from_years - b.from_years)
  return list.length ? list : [{ from_years: 0, days: 0 }]
}
export function normalizeSickTiers(input: unknown): SickTier[] {
  return (Array.isArray(input) ? input : [])
    .map((row: any) => ({ days: Math.max(0, num(row?.days)), percent: Math.min(100, Math.max(0, num(row?.percent))) }))
    .filter((row) => row.days > 0)
    .slice(0, 10)
}

export async function leaveSettings(): Promise<LeaveSettings> {
  const ids = Object.values(LEAVE_SETTINGS).map((item) => item.id)
  const rows = (await sql`SELECT id, value FROM system_settings WHERE id = ANY(${ids}::text[])`) as any[]
  const value = (key: keyof typeof LEAVE_SETTINGS) => String(rows.find((row) => row.id === LEAVE_SETTINGS[key].id)?.value ?? LEAVE_SETTINGS[key].fallback)
  return {
    annualTiers: normalizeAnnualTiers(parseJson(value("annualTiers"), [])),
    sickTiers: normalizeSickTiers(parseJson(value("sickTiers"), [])),
    sickBeyondPercent: Math.min(100, Math.max(0, num(value("sickBeyondPercent"), 100))),
    weekendDays: value("weekendDays").split(",").filter((day) => day.trim() !== "").map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
    excludeHolidays: ["true", "1"].includes(value("excludeHolidays").toLowerCase()),
    allowNegativeAnnual: ["true", "1"].includes(value("allowNegativeAnnual").toLowerCase()),
    overtimeRates: value("overtimeRates").split(",").filter((rate) => rate.trim() !== "").map(Number).filter((rate) => rate > 0),
  }
}

export async function saveLeaveSettings(input: Partial<LeaveSettings>) {
  const values: Partial<Record<keyof typeof LEAVE_SETTINGS, string>> = {}
  if (input.annualTiers) values.annualTiers = JSON.stringify(normalizeAnnualTiers(input.annualTiers))
  if (input.sickTiers) values.sickTiers = JSON.stringify(normalizeSickTiers(input.sickTiers))
  if (input.sickBeyondPercent != null) values.sickBeyondPercent = String(Math.min(100, Math.max(0, num(input.sickBeyondPercent, 100))))
  if (input.weekendDays) values.weekendDays = [...new Set(input.weekendDays.map(Number).filter((day) => day >= 0 && day <= 6))].join(",")
  if (input.excludeHolidays != null) values.excludeHolidays = String(Boolean(input.excludeHolidays))
  if (input.allowNegativeAnnual != null) values.allowNegativeAnnual = String(Boolean(input.allowNegativeAnnual))
  if (input.overtimeRates) values.overtimeRates = [...new Set(input.overtimeRates.map(Number).filter((rate) => rate > 0 && rate <= 1000))].join(",")
  for (const [key, value] of Object.entries(values) as Array<[keyof typeof LEAVE_SETTINGS, string]>) {
    const meta = LEAVE_SETTINGS[key]
    await sql`INSERT INTO system_settings (id, description, value) VALUES (${meta.id}, ${meta.description}, ${value}) ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value`
  }
}

// ── التواريخ ──
export const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const addDays = (date: string, days: number) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + days)).toISOString().slice(0, 10)
const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100

/** سنوات الخدمة المكتملة في تاريخ معيّن. */
export function serviceYears(hireDate: string, onDate: string) {
  const hire = String(hireDate).slice(0, 10)
  if (!isoDate(hire)) return 0
  let years = +onDate.slice(0, 4) - +hire.slice(0, 4)
  if (onDate.slice(5) < hire.slice(5)) years--
  return Math.max(0, years)
}
/** رصيد الإجازة السنوية: الشريحة حسب سنوات الخدمة في بداية السنة (أو تاريخ التعيين إن كان خلالها). */
export function annualEntitlement(hireDate: string, year: number, tiers: AnnualTier[]) {
  const years = serviceYears(hireDate, `${year}-01-01`)
  return [...tiers].sort((a, b) => a.from_years - b.from_years).filter((tier) => years >= tier.from_years).at(-1)?.days ?? 0
}

/** أيام الإجازة الفعلية بين تاريخين (بعد استبعاد العطلة الأسبوعية والعطل الرسمية حسب الإعدادات). */
export async function leaveDates(employeeId: number, from: string, to: string, settings: LeaveSettings) {
  const holidays = new Set<string>()
  if (settings.excludeHolidays) {
    const rows = (await sql`
      SELECT h.holiday_date::text AS from_date, h.end_date::text AS to_date FROM official_holidays_tbl h
      WHERE h.holiday_date <= ${to}::date AND h.end_date >= ${from}::date
        AND NOT EXISTS (SELECT 1 FROM employee_holiday_exceptions_tbl x WHERE x.holiday_id = h.id AND x.employee_id = ${employeeId} AND x.is_day_off = false)
    `) as any[]
    for (const row of rows) for (let date = row.from_date; date <= row.to_date; date = addDays(date, 1)) holidays.add(date)
  }
  const list: string[] = []
  for (let date = from; date <= to && list.length < 400; date = addDays(date, 1)) {
    if (settings.weekendDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) continue
    if (holidays.has(date)) continue
    list.push(date)
  }
  return list
}

const timeMinutes = (value: unknown) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || ""))
  return match && +match[1] < 24 && +match[2] < 60 ? +match[1] * 60 + +match[2] : null
}
export const hoursBetween = (from: unknown, to: unknown) => {
  const start = timeMinutes(from), end = timeMinutes(to)
  if (start == null || end == null) return 0
  return round2(((end - start + 1440) % 1440) / 60)
}

// ── الأرصدة ──
export type BalanceRow = { employee_id: number; year: number; balance_type: "annual" | "sick"; entitled_days: number; carried_days: number; sick_tiers: SickTier[] | null; sick_beyond_percent: number | null; notes: string | null; stored: boolean }

/** رصيد الموظف للسنة: المخزن إن وُجد، وإلا المحسوب من الإعدادات (create = يُخزَّن ليثبت). */
export async function employeeBalance(employee: { id: number; hire_date: string }, year: number, type: "annual" | "sick", settings: LeaveSettings, create = false): Promise<BalanceRow> {
  const stored = ((await sql`
    SELECT employee_id, year, balance_type, entitled_days::float AS entitled_days, carried_days::float AS carried_days, sick_tiers, sick_beyond_percent::float AS sick_beyond_percent, notes
    FROM employee_leave_balances_tbl WHERE employee_id = ${employee.id} AND year = ${year} AND balance_type = ${type}
  `) as any[])[0]
  if (stored) return { ...stored, sick_tiers: stored.sick_tiers ? normalizeSickTiers(stored.sick_tiers) : null, stored: true }
  const row: BalanceRow = {
    employee_id: employee.id, year, balance_type: type,
    entitled_days: type === "annual" ? annualEntitlement(employee.hire_date, year, settings.annualTiers) : settings.sickTiers.reduce((sum, tier) => sum + tier.days, 0),
    carried_days: 0,
    sick_tiers: type === "sick" ? settings.sickTiers : null,
    sick_beyond_percent: type === "sick" ? settings.sickBeyondPercent : null,
    notes: null, stored: false,
  }
  if (create) {
    await sql`
      INSERT INTO employee_leave_balances_tbl (employee_id, year, balance_type, entitled_days, carried_days, sick_tiers, sick_beyond_percent)
      VALUES (${employee.id}, ${year}, ${type}, ${row.entitled_days}, 0, ${row.sick_tiers ? JSON.stringify(row.sick_tiers) : null}::jsonb, ${row.sick_beyond_percent})
      ON CONFLICT (employee_id, year, balance_type) DO NOTHING
    `
    row.stored = true
  }
  return row
}

/** الأيام المستخدمة لكل موظف ونوع في سنة (من حركات الإجازات). */
export async function usedLeaveDays(year: number, employeeIds: number[], excludeLeaveId = 0) {
  const rows = (await sql`
    SELECT employee_id, leave_type, SUM(days)::float AS days FROM employee_leaves_tbl
    WHERE EXTRACT(YEAR FROM from_date) = ${year} AND leave_type IN ('annual','sick','unpaid') AND id <> ${excludeLeaveId}
      AND (${employeeIds.length === 0} OR employee_id = ANY(${employeeIds}::int[]))
    GROUP BY employee_id, leave_type
  `) as any[]
  const result = new Map<string, number>()
  for (const row of rows) result.set(`${row.employee_id}|${row.leave_type}`, Number(row.days) || 0)
  return result
}


/** أرصدة الإجازات لكل موظف في سنة (المخزن أو المحسوب من الإعدادات) + المستخدم من كل نوع وساعات المغادرات والإضافي. */
export async function leaveBalancesFor(year: number, employeeIds: number[] = [], departmentId = 0, settingsInput?: LeaveSettings) {
  const settings = settingsInput || (await leaveSettings())
  const employees = (await sql`
    SELECT e.id, e.employee_code, e.full_name, e.hire_date::text AS hire_date, dep.department_name, j.name AS job_name
    FROM employees_tbl e LEFT JOIN departments dep ON dep.id = e.department_id LEFT JOIN employee_jobs_tbl j ON j.id = e.job_id
    WHERE e.hire_date <= ${`${year}-12-31`}::date AND (e.end_date IS NULL OR e.end_date >= ${`${year}-01-01`}::date)
      AND (e.status = 1 OR EXISTS (SELECT 1 FROM employee_leaves_tbl l WHERE l.employee_id = e.id AND EXTRACT(YEAR FROM l.from_date) = ${year}))
      AND (${employeeIds.length === 0} OR e.id = ANY(${employeeIds}::int[]))
      AND (${departmentId} = 0 OR e.department_id = ${departmentId})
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
  return employees.map((employee) => {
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
  })
}

// ── توليد حركات الدوام من حركة إجازة ──
export type LeaveRecord = { id: number; employee_id: number; leave_type: LeaveType; from_date: string; to_date: string; days: number; hours: number; rate: number | null; notes: string | null }
export type PlannedTransaction = { trans_date: string; trans_type: string; quantity: number; rate: number | null }

const monthOf = (date: string) => date.slice(0, 7)
/** حركات يوم بيوم تُجمَّع لكل شهر ونوع ونسبة (تاريخ الحركة = أول يوم منها في ذلك الشهر). */
function groupDaily(items: Array<{ date: string; trans_type: string; rate: number | null }>) {
  const groups = new Map<string, PlannedTransaction>()
  for (const item of items) {
    const key = `${monthOf(item.date)}|${item.trans_type}|${item.rate ?? ""}`
    const group = groups.get(key)
    if (group) group.quantity += 1
    else groups.set(key, { trans_date: item.date, trans_type: item.trans_type, quantity: 1, rate: item.rate })
  }
  return [...groups.values()]
}

/** نسبة خصم اليوم المرضي رقم n (من 1) في السنة حسب الشرائح. */
export function sickPercentForDay(ordinal: number, tiers: SickTier[], beyond: number) {
  let limit = 0
  for (const tier of tiers) {
    limit += tier.days
    if (ordinal <= limit) return tier.percent
  }
  return beyond
}

export function planLeaveTransactions(leave: LeaveRecord, dates: string[], sickContext?: { priorDays: number; tiers: SickTier[]; beyond: number }): PlannedTransaction[] {
  switch (leave.leave_type) {
    case "annual": return groupDaily(dates.map((date) => ({ date, trans_type: "annual_leave", rate: null })))
    case "unpaid": return groupDaily(dates.map((date) => ({ date, trans_type: "unpaid_leave", rate: null })))
    case "sick": {
      const context = sickContext || { priorDays: 0, tiers: [], beyond: 100 }
      return groupDaily(dates.map((date, index) => {
        const percent = sickPercentForDay(context.priorDays + index + 1, context.tiers, context.beyond)
        return percent > 0 ? { date, trans_type: "sick_leave_deduction", rate: percent } : { date, trans_type: "sick_leave", rate: null }
      }))
    }
    case "private_departure": return [{ trans_date: leave.from_date, trans_type: "private_departure", quantity: leave.hours, rate: null }]
    case "official_departure": return [{ trans_date: leave.from_date, trans_type: "official_departure", quantity: leave.hours, rate: null }]
    case "overtime": return [{ trans_date: leave.from_date, trans_type: "overtime", quantity: leave.hours, rate: leave.rate }]
  }
}

const signature = (rows: PlannedTransaction[]) => rows.map((row) => `${row.trans_date}|${row.trans_type}|${round2(row.quantity)}|${row.rate == null ? "" : round2(row.rate)}`).sort().join(";")

export async function existingLeaveTransactions(leaveId: number): Promise<PlannedTransaction[]> {
  return ((await sql`
    SELECT trans_date::text AS trans_date, trans_type, quantity::float AS quantity, rate::float AS rate
    FROM attendance_transactions_tbl WHERE leave_id = ${leaveId}
  `) as any[]).map((row) => ({ ...row, rate: row.rate == null ? null : Number(row.rate) }))
}

export async function replaceLeaveTransactions(leave: LeaveRecord, planned: PlannedTransaction[], userId: number | null) {
  await sql`DELETE FROM attendance_transactions_tbl WHERE leave_id = ${leave.id}`
  for (const row of planned) {
    if (!(row.quantity > 0)) continue
    await sql`
      INSERT INTO attendance_transactions_tbl (employee_id, trans_date, trans_type, quantity, unit, amount, rate, status, source, leave_id, notes, created_by, approved_by, approved_at)
      VALUES (${leave.employee_id}, ${row.trans_date}, ${row.trans_type}, ${round2(row.quantity)}, ${ATTENDANCE_TRANSACTION_TYPES[row.trans_type]?.unit || "days"}, 0, ${row.rate},
        'approved', 'leave', ${leave.id}, ${leave.notes}, ${userId}, ${userId}, CURRENT_TIMESTAMP)
    `
  }
}

// ── شرط الراتب المفتوح ──
export type MonthRef = { year: number; month: number }
export const monthsOf = (rows: Array<{ trans_date: string }>): MonthRef[] => {
  const keys = [...new Set(rows.map((row) => row.trans_date.slice(0, 7)))].sort()
  return keys.map((key) => ({ year: +key.slice(0, 4), month: +key.slice(5, 7) }))
}
const monthLabel = ({ year, month }: MonthRef) => `${String(month).padStart(2, "0")}/${year}`

/** خطأ إن كان راتب أحد الأشهر غير مفتوح أو مغلقاً/مصروفاً. */
export async function payrollMonthsError(employeeId: number, months: MonthRef[]) {
  for (const ref of months) {
    const status = await employeePayrollState(employeeId, ref.year, ref.month)
    if (status.state === "none") return `راتب شهر ${monthLabel(ref)} لم يُفتح لهذا الموظف — افتح الراتب أولاً من شاشة «فتح راتب شهر»`
    if (status.state === "closed") return `راتب شهر ${monthLabel(ref)} مغلق أو مصروف لهذا الموظف — لا يمكن الحفظ أو التعديل أو الحذف`
  }
  return ""
}

export async function recalcPayrollMonths(employeeId: number, months: MonthRef[]) {
  const seen = new Set<string>()
  for (const ref of months) {
    const key = `${ref.year}-${ref.month}`
    if (seen.has(key)) continue
    seen.add(key)
    await recalcOpenEmployeePayroll(employeeId, ref.year, ref.month)
  }
}

/**
 * إعادة توزيع شرائح المرضية لسنة الموظف: الإجازات مرتبة بالتاريخ، وكل يوم يأخذ نسبة شريحته حسب ترتيبه في السنة.
 * تُعاد كتابة حركات الإجازات التي تغيّر توزيعها فقط — وكلها يجب أن تقع في رواتب مفتوحة.
 * overrides: الإجازة الجديدة/المعدّلة قبل حفظها (id = 0 للجديدة)، skipId: إجازة تُحذف.
 */
export async function planSickYear(employee: { id: number; hire_date: string }, year: number, settings: LeaveSettings, override: LeaveRecord | null, skipId = 0) {
  const balance = await employeeBalance(employee, year, "sick", settings)
  const tiers = balance.sick_tiers || settings.sickTiers
  const beyond = balance.sick_beyond_percent ?? settings.sickBeyondPercent
  const rows = ((await sql`
    SELECT id, employee_id, leave_type, from_date::text AS from_date, to_date::text AS to_date, days::float AS days, hours::float AS hours, rate::float AS rate, notes
    FROM employee_leaves_tbl
    WHERE employee_id = ${employee.id} AND leave_type = 'sick' AND EXTRACT(YEAR FROM from_date) = ${year} AND id <> ${skipId} AND id <> ${override?.id || 0}
  `) as any[]) as LeaveRecord[]
  if (override && override.leave_type === "sick" && +override.from_date.slice(0, 4) === year) rows.push(override)
  rows.sort((a, b) => (a.from_date === b.from_date ? (a.id || Number.MAX_SAFE_INTEGER) - (b.id || Number.MAX_SAFE_INTEGER) : a.from_date < b.from_date ? -1 : 1))
  const plans: Array<{ leave: LeaveRecord; planned: PlannedTransaction[]; changed: boolean; previous: PlannedTransaction[] }> = []
  let prior = 0
  for (const leave of rows) {
    const dates = await leaveDates(employee.id, leave.from_date, leave.to_date, settings)
    const planned = planLeaveTransactions(leave, dates, { priorDays: prior, tiers, beyond })
    prior += dates.length
    const previous = leave.id ? await existingLeaveTransactions(leave.id) : []
    plans.push({ leave, planned, previous, changed: !leave.id || leave === override || signature(previous) !== signature(planned) })
  }
  return plans
}
