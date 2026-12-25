import crypto from "node:crypto"
import sql, { isPortalTenantDb, resolveCurrentDbName, withTenantDb } from "@/lib/database"
import { ensureHrSchema } from "@/lib/hr-schema"
import { hashPassword, verifyPassword } from "@/lib/auth"
import { getSystemSettings } from "@/lib/system-settings"

// الخدمة الذاتية للموظف (2026-12-25) — صفحة عامة /ess بلا مستخدم نظام:
//   • الدخول: رمز الشركة + اسم مستخدم الموظف + كلمة المرور (تُحدَّد في «تعريف الموظف» ← تبويب الخدمة الذاتية).
//     الحساب في employee_ess_accounts_tbl لا في employees_tbl، فلا تظهر التجزئة في GET الموظفين (e.*).
//   • الجلسة: كوكي ess_token = base64url(قاعدة الشركة) + "." + سر 64 hex؛ يُخزَّن SHA-256 السر فقط (كبوابة العملاء).
//   • الطلبات (إجازة سنوية/مرضية/بدون راتب، مغادرة، سلفة، قرض) تُحفظ «بانتظار الموافقة» في employee_ess_requests_tbl،
//     واعتمادها من شاشة «طلبات الموظفين» ينشئ الحركة الحقيقية عبر نفس مسارات الإجازات/السلف/القروض (بصلاحيات المعتمِد).

export const ESS_COOKIE = "ess_token"
export const ESS_SESSION_DAYS = 30
const MAX_FAILED = 5
const LOCK_MINUTES = 15

export const ESS_REQUEST_TYPES = {
  annual: { label: "إجازة سنوية", kind: "leave", unit: "days" },
  sick: { label: "إجازة مرضية", kind: "leave", unit: "days" },
  unpaid: { label: "إجازة بدون راتب", kind: "leave", unit: "days" },
  private_departure: { label: "مغادرة خاصة", kind: "leave", unit: "hours" },
  official_departure: { label: "مغادرة رسمية", kind: "leave", unit: "hours" },
  advance: { label: "سلفة", kind: "deduction", unit: "amount" },
  loan: { label: "قرض", kind: "deduction", unit: "amount" },
} as const
export type EssRequestType = keyof typeof ESS_REQUEST_TYPES
export const isEssRequestType = (value: unknown): value is EssRequestType =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(ESS_REQUEST_TYPES, value)

export class EssError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const ready = new Map<string, Promise<void>>()
export async function ensureEssSchema() {
  await ensureHrSchema()
  const key = (await resolveCurrentDbName()) || "default"
  let pending = ready.get(key)
  if (!pending) {
    pending = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS employee_ess_accounts_tbl (
        employee_id INTEGER PRIMARY KEY REFERENCES employees_tbl(id) ON DELETE CASCADE,
        username VARCHAR(60) NOT NULL,
        password_hash TEXT,
        is_active BOOLEAN NOT NULL DEFAULT true,
        failed_count INTEGER NOT NULL DEFAULT 0,
        locked_until TIMESTAMP,
        last_login_at TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
      await sql`CREATE UNIQUE INDEX IF NOT EXISTS employee_ess_accounts_username_uq ON employee_ess_accounts_tbl (LOWER(username))`
      await sql`CREATE TABLE IF NOT EXISTS employee_ess_sessions_tbl (
        id SERIAL PRIMARY KEY,
        employee_id INTEGER NOT NULL REFERENCES employees_tbl(id) ON DELETE CASCADE,
        token_hash CHAR(64) NOT NULL UNIQUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMP NOT NULL,
        last_seen_at TIMESTAMP,
        ip VARCHAR(100),
        user_agent TEXT
      )`
      await sql`CREATE TABLE IF NOT EXISTS employee_ess_requests_tbl (
        id SERIAL PRIMARY KEY,
        employee_id INTEGER NOT NULL REFERENCES employees_tbl(id) ON DELETE CASCADE,
        request_type VARCHAR(30) NOT NULL,
        from_date DATE,
        to_date DATE,
        from_time VARCHAR(5),
        to_time VARCHAR(5),
        hours NUMERIC(8,2),
        amount NUMERIC(18,3),
        installments INTEGER,
        reason TEXT,
        attachment BYTEA,
        attachment_name VARCHAR(200),
        attachment_type VARCHAR(100),
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        reviewed_by INTEGER,
        reviewed_at TIMESTAMP,
        review_note TEXT,
        leave_id INTEGER,
        deduction_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
      await sql`CREATE INDEX IF NOT EXISTS employee_ess_requests_emp_idx ON employee_ess_requests_tbl (employee_id, created_at DESC)`
      await sql`CREATE INDEX IF NOT EXISTS employee_ess_requests_status_idx ON employee_ess_requests_tbl (status, created_at DESC)`
    })().catch((error) => { ready.delete(key); throw error })
    ready.set(key, pending)
  }
  return pending
}

// ── حساب الدخول (من تعريف الموظف) ──

export const ESS_USERNAME_PATTERN = /^[A-Za-z0-9._@-]{3,60}$/

export async function essAccountOf(employeeId: number) {
  await ensureEssSchema()
  return ((await sql`SELECT username, is_active, password_hash IS NOT NULL AS has_password, last_login_at FROM employee_ess_accounts_tbl WHERE employee_id = ${employeeId}`) as any[])[0] as
    { username: string; is_active: boolean; has_password: boolean; last_login_at: string | null } | undefined
}

type EssCredentialsInput = { ess_username?: unknown; ess_password?: unknown; ess_active?: unknown }
const credentialsOf = (input: EssCredentialsInput) => ({
  username: String(input.ess_username ?? "").trim(),
  password: String(input.ess_password ?? ""),
  active: input.ess_active === undefined ? true : input.ess_active === true || ["1", "true"].includes(String(input.ess_active)),
})

/** فحص اسم المستخدم/كلمة المرور قبل حفظ الموظف (employeeId = 0 لموظف جديد). يُرجع رسالة خطأ أو "". */
export async function essCredentialsError(employeeId: number, input: EssCredentialsInput): Promise<string> {
  if (input.ess_username === undefined && input.ess_password === undefined) return ""
  await ensureEssSchema()
  const { username, password } = credentialsOf(input)
  if (!username) return password ? "أدخل اسم مستخدم الخدمة الذاتية مع كلمة المرور" : ""
  if (!ESS_USERNAME_PATTERN.test(username)) return "اسم مستخدم الخدمة الذاتية: من 3 إلى 60 حرفاً إنجليزياً أو رقماً أو . _ - @ بلا مسافات"
  const taken = ((await sql`SELECT e.full_name FROM employee_ess_accounts_tbl a JOIN employees_tbl e ON e.id = a.employee_id WHERE LOWER(a.username) = ${username.toLowerCase()} AND a.employee_id <> ${employeeId} LIMIT 1`) as any[])[0]
  if (taken) return `اسم مستخدم الخدمة الذاتية «${username}» مستخدم للموظف ${taken.full_name}`
  if (password && password.length < 6) return "كلمة مرور الخدمة الذاتية 6 أحرف على الأقل"
  const existing = employeeId ? ((await sql`SELECT password_hash FROM employee_ess_accounts_tbl WHERE employee_id = ${employeeId}`) as any[])[0] : null
  if (!password && !existing?.password_hash) return "أدخل كلمة مرور الخدمة الذاتية للموظف"
  return ""
}

/**
 * حفظ اسم المستخدم/كلمة المرور من نموذج الموظف (بعد essCredentialsError). اسم فارغ ⇐ حذف الحساب.
 * كلمة مرور فارغة ⇐ تبقى القديمة. تغيير كلمة المرور أو الإيقاف ⇐ خروج الموظف من كل أجهزته.
 */
export async function saveEssCredentials(employeeId: number, input: EssCredentialsInput) {
  if (input.ess_username === undefined && input.ess_password === undefined) return
  await ensureEssSchema()
  const { username, password, active } = credentialsOf(input)
  if (!username) {
    await sql`DELETE FROM employee_ess_sessions_tbl WHERE employee_id = ${employeeId}`
    await sql`DELETE FROM employee_ess_accounts_tbl WHERE employee_id = ${employeeId}`
    return
  }
  const hash = password ? await hashPassword(password) : null
  await sql`
    INSERT INTO employee_ess_accounts_tbl (employee_id, username, password_hash, is_active, updated_at)
    VALUES (${employeeId}, ${username}, ${hash}, ${active}, CURRENT_TIMESTAMP)
    ON CONFLICT (employee_id) DO UPDATE SET username = EXCLUDED.username,
      password_hash = COALESCE(EXCLUDED.password_hash, employee_ess_accounts_tbl.password_hash),
      is_active = EXCLUDED.is_active, failed_count = 0, locked_until = NULL, updated_at = CURRENT_TIMESTAMP
  `
  if (password || !active) await sql`DELETE FROM employee_ess_sessions_tbl WHERE employee_id = ${employeeId}`
}

// ── الجلسة ──

const sha256 = (text: string) => crypto.createHash("sha256").update(text).digest("hex")
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url")
const unb64 = (text: string) => { try { return Buffer.from(text, "base64url").toString("utf8") } catch { return "" } }

export function parseEssToken(token: string | null | undefined): { dbName: string; secret: string } | null {
  const [dbPart, secret] = String(token || "").split(".")
  const dbName = unb64(dbPart || "")
  if (!dbName || !/^[a-zA-Z0-9_]+$/.test(dbName) || !/^[0-9a-f]{64}$/.test(secret || "")) return null
  return { dbName, secret }
}

/** يتحقق من اسم المستخدم وكلمة المرور داخل قاعدة الشركة الحالية وينشئ جلسة. */
export async function essLogin(dbName: string, username: string, password: string, meta: { ip: string; userAgent: string }) {
  await ensureEssSchema()
  const account = ((await sql`
    SELECT a.employee_id, a.password_hash, a.is_active, a.failed_count, a.locked_until, e.status, e.end_date::text AS end_date
    FROM employee_ess_accounts_tbl a JOIN employees_tbl e ON e.id = a.employee_id
    WHERE LOWER(a.username) = ${username.trim().toLowerCase()} LIMIT 1
  `) as any[])[0]
  const bad = new EssError("رمز الشركة أو اسم المستخدم أو كلمة المرور غير صحيحة", 401)
  if (!account) throw bad
  if (account.locked_until && new Date(account.locked_until).getTime() > Date.now()) throw new EssError(`محاولات خاطئة كثيرة — حاول بعد ${LOCK_MINUTES} دقيقة`, 429)
  if (!(await verifyPassword(password, account.password_hash))) {
    const failed = Number(account.failed_count || 0) + 1
    await sql`UPDATE employee_ess_accounts_tbl SET failed_count = ${failed >= MAX_FAILED ? 0 : failed},
      locked_until = ${failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null} WHERE employee_id = ${account.employee_id}`
    throw bad
  }
  if (!account.is_active) throw new EssError("حساب الخدمة الذاتية موقوف — راجع قسم شؤون الموظفين", 403)
  if (Number(account.status ?? 1) !== 1 || (account.end_date && account.end_date < new Date().toISOString().slice(0, 10))) throw new EssError("انتهت خدمة الموظف", 403)
  const secret = crypto.randomBytes(32).toString("hex")
  await sql`UPDATE employee_ess_accounts_tbl SET failed_count = 0, locked_until = NULL, last_login_at = CURRENT_TIMESTAMP WHERE employee_id = ${account.employee_id}`
  await sql`DELETE FROM employee_ess_sessions_tbl WHERE expires_at < CURRENT_TIMESTAMP`
  await sql`
    INSERT INTO employee_ess_sessions_tbl (employee_id, token_hash, expires_at, ip, user_agent)
    VALUES (${account.employee_id}, ${sha256(secret)}, CURRENT_TIMESTAMP + (${ESS_SESSION_DAYS} || ' days')::interval, ${meta.ip.slice(0, 100)}, ${meta.userAgent.slice(0, 500)})
  `
  return { token: `${b64(dbName)}.${secret}`, employeeId: Number(account.employee_id) }
}

export type EssEmployee = { id: number; employee_code: string; full_name: string; hire_date: string; department_name: string | null; job_name: string | null; branch_name: string | null; image_url: string | null; phone: string | null; email: string | null; username: string }

/** يفتح قاعدة الشركة من رمز الجلسة ويشغّل fn بالموظف المسجَّل. */
export async function withEssSession<T>(token: string | null | undefined, fn: (employee: EssEmployee) => Promise<T>): Promise<T> {
  const parsed = parseEssToken(token)
  if (!parsed || !(await isPortalTenantDb(parsed.dbName))) throw new EssError("انتهت الجلسة — سجّل الدخول من جديد", 401)
  return withTenantDb(parsed.dbName, async () => {
    await ensureEssSchema()
    const employee = ((await sql`
      UPDATE employee_ess_sessions_tbl s SET last_seen_at = CURRENT_TIMESTAMP
      FROM employee_ess_accounts_tbl a, employees_tbl e
      WHERE s.token_hash = ${sha256(parsed.secret)} AND s.expires_at > CURRENT_TIMESTAMP
        AND a.employee_id = s.employee_id AND a.is_active AND e.id = s.employee_id AND COALESCE(e.status, 1) = 1
      RETURNING e.id, e.employee_code, e.full_name, e.hire_date::text AS hire_date, e.image_url, e.phone, e.email, a.username,
        (SELECT department_name FROM departments WHERE id = e.department_id) AS department_name,
        (SELECT name FROM employee_jobs_tbl WHERE id = e.job_id) AS job_name,
        (SELECT branch_name FROM branches WHERE id = e.branch_id) AS branch_name
    `) as any[])[0]
    if (!employee) throw new EssError("انتهت الجلسة — سجّل الدخول من جديد", 401)
    return fn({ ...employee, id: Number(employee.id) })
  })
}

export async function essLogout(token: string | null | undefined) {
  const parsed = parseEssToken(token)
  if (!parsed || !(await isPortalTenantDb(parsed.dbName))) return
  await withTenantDb(parsed.dbName, async () => {
    await ensureEssSchema()
    await sql`DELETE FROM employee_ess_sessions_tbl WHERE token_hash = ${sha256(parsed.secret)}`
  })
}

export async function essChangePassword(employeeId: number, current: string, next: string) {
  const row = ((await sql`SELECT password_hash FROM employee_ess_accounts_tbl WHERE employee_id = ${employeeId}`) as any[])[0]
  if (!row || !(await verifyPassword(current, row.password_hash))) throw new EssError("كلمة المرور الحالية غير صحيحة")
  if (next.length < 6) throw new EssError("كلمة المرور الجديدة 6 أحرف على الأقل")
  await sql`UPDATE employee_ess_accounts_tbl SET password_hash = ${await hashPassword(next)}, updated_at = CURRENT_TIMESTAMP WHERE employee_id = ${employeeId}`
}

export async function essCompany() {
  const settings = await getSystemSettings()
  const text = (key: string) => String((settings as any)[key] ?? "")
  return { name: text("company_name"), logo: text("company_logo") }
}

// ── الطلبات ──

const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const timeText = (value: unknown) => (/^\d{1,2}:\d{2}$/.test(String(value || "")) ? String(value).padStart(5, "0") : null)
const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100
const round3 = (value: number) => Math.round((Number(value) || 0) * 1000) / 1000
const MAX_ATTACHMENT = 4 * 1024 * 1024

export type EssRequestInput = {
  request_type: unknown; from_date?: unknown; to_date?: unknown; from_time?: unknown; to_time?: unknown
  amount?: unknown; installments?: unknown; reason?: unknown
  attachment?: { name: string; type: string; data: Buffer } | null
}

export async function createEssRequest(employeeId: number, input: EssRequestInput) {
  await ensureEssSchema()
  const type = input.request_type
  if (!isEssRequestType(type)) throw new EssError("اختر نوع الطلب")
  const meta = ESS_REQUEST_TYPES[type]
  const reason = String(input.reason ?? "").trim().slice(0, 1000) || null
  let fromDate: string | null = null, toDate: string | null = null, fromTime: string | null = null, toTime: string | null = null
  let hours: number | null = null, amount: number | null = null, installments: number | null = null
  if (meta.kind === "leave") {
    fromDate = isoDate(input.from_date)
    if (!fromDate) throw new EssError("أدخل تاريخ البداية")
    if (meta.unit === "days") {
      toDate = isoDate(input.to_date) || fromDate
      if (toDate < fromDate) throw new EssError("تاريخ النهاية قبل تاريخ البداية")
      if (toDate.slice(0, 4) !== fromDate.slice(0, 4)) throw new EssError("الإجازة يجب أن تكون ضمن سنة واحدة — قدّم طلبين عند نهاية السنة")
    } else {
      toDate = fromDate
      fromTime = timeText(input.from_time)
      toTime = timeText(input.to_time)
      if (!fromTime || !toTime) throw new EssError("أدخل وقت البداية والنهاية")
      const minutes = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5))
      hours = round2(((minutes(toTime) - minutes(fromTime) + 1440) % 1440) / 60)
      if (!(hours > 0) || hours > 24) throw new EssError("وقت المغادرة غير صحيح")
    }
    const overlap = ((await sql`
      SELECT request_type, from_date::text AS from_date FROM employee_ess_requests_tbl
      WHERE employee_id = ${employeeId} AND status = 'pending' AND request_type = ${type}
        AND from_date <= ${toDate}::date AND to_date >= ${fromDate}::date LIMIT 1
    `) as any[])[0]
    if (overlap) throw new EssError("لديك طلب مماثل بانتظار الموافقة في نفس الفترة")
  } else {
    amount = round3(Number(input.amount))
    if (!(amount > 0)) throw new EssError("أدخل المبلغ")
    installments = type === "loan" ? Math.floor(Number(input.installments) || 0) : 1
    if (installments < 1 || installments > 120) throw new EssError("عدد الأقساط بين 1 و 120")
  }
  const file = input.attachment || null
  if (file && file.data.length > MAX_ATTACHMENT) throw new EssError("حجم المرفق أكبر من 4 ميغابايت")
  if (file && !/^(image\/|application\/pdf$)/.test(file.type)) throw new EssError("المرفق صورة أو PDF فقط")
  const row = ((await sql`
    INSERT INTO employee_ess_requests_tbl (employee_id, request_type, from_date, to_date, from_time, to_time, hours, amount, installments, reason, attachment, attachment_name, attachment_type)
    VALUES (${employeeId}, ${type}, ${fromDate}, ${toDate}, ${fromTime}, ${toTime}, ${hours}, ${amount}, ${installments}, ${reason},
      ${file ? file.data : null}, ${file ? file.name.slice(0, 200) : null}, ${file ? file.type.slice(0, 100) : null})
    RETURNING id
  `) as any[])[0]
  return { id: Number(row.id) }
}

export async function cancelEssRequest(employeeId: number, id: number) {
  const row = ((await sql`UPDATE employee_ess_requests_tbl SET status = 'cancelled', reviewed_at = CURRENT_TIMESTAMP
    WHERE id = ${id} AND employee_id = ${employeeId} AND status = 'pending' RETURNING id`) as any[])[0]
  if (!row) throw new EssError("لا يمكن إلغاء هذا الطلب — ربما تمت مراجعته", 409)
}

export const essRequestColumns = () => sql`
  r.id, r.employee_id, r.request_type, r.from_date::text AS from_date, r.to_date::text AS to_date, r.from_time, r.to_time,
  r.hours::float AS hours, r.amount::float AS amount, r.installments, r.reason, r.status, r.review_note,
  r.attachment_name, (r.attachment IS NOT NULL) AS has_attachment,
  to_char(r.created_at, 'YYYY-MM-DD HH24:MI') AS created_at, to_char(r.reviewed_at, 'YYYY-MM-DD HH24:MI') AS reviewed_at
`

export async function essRequestsOf(employeeId: number) {
  await ensureEssSchema()
  return (await sql`SELECT ${essRequestColumns()} FROM employee_ess_requests_tbl r WHERE r.employee_id = ${employeeId} ORDER BY r.created_at DESC, r.id DESC LIMIT 200`) as any[]
}
