import managementSql, { ensureManagementTables } from "@/lib/management-db"

// تسجيل الدخول برمز الشركة + اسم المستخدم + كلمة المرور (app/api/auth/company-login): اسم المستخدم فريد داخل
// الشركة فقط، فرمز الشركة هو ما يحدد قاعدة البيانات. الرمز = companies.company_code، أو رقم الشركة إن لم يُضبط.

export type CompanyForLogin = { id: number; name: string; db_name: string | null; status: string; expiry_date: string | null }

export const COMPANY_CODE_PATTERN = /^[A-Za-z0-9_-]{2,30}$/

export async function findCompanyByLoginCode(code: string): Promise<CompanyForLogin | null> {
  const wanted = code.trim().toLowerCase()
  if (!wanted) return null
  await ensureManagementTables()
  // رمز مضبوط يسبق رقم الشركة: رمز «12» لشركة يغلب شركة رقمها 12 (منعناه أصلاً عند الحفظ — setCompanyLoginCode)
  const rows = await managementSql`
    SELECT id, name, db_name, status, expiry_date FROM companies
    WHERE LOWER(company_code) = ${wanted} OR (company_code IS NULL AND id::text = ${wanted})
    ORDER BY (company_code IS NOT NULL) DESC
    LIMIT 1
  `
  return (rows[0] as CompanyForLogin) ?? null
}

/** يمنع الدخول لشركة موقوفة/غير معتمدة/منتهي اشتراكها — نفس فحوص app/api/management/select-company */
export function companyLoginBlockReason(company: CompanyForLogin): string | null {
  if (company.status === "stopped") return "يجب الاتصال بالشركة المزودة للنظام لتمديد الاشتراك"
  if (company.status !== "approved" || !company.db_name) return "الشركة لم تُعتمَد بعد"
  if (company.expiry_date && new Date(company.expiry_date).getTime() < Date.now()) return "يجب الاتصال بالشركة المزودة للنظام لتمديد الاشتراك"
  return null
}

/** حساب إدارة مرتبط بمستخدم الشركة: موقوف عاماً أو عضويته بهذه الشركة موقوفة ⇐ لا دخول باسم المستخدم أيضاً */
export async function managementIdentityBlocked(managementUserId: number | null | undefined, companyId: number): Promise<boolean> {
  if (!managementUserId) return false
  const rows = await managementSql`
    SELECT u.is_active AS user_active, uc.is_active AS member_active
    FROM users u LEFT JOIN user_company uc ON uc.user_id = u.id AND uc.company_id = ${companyId}
    WHERE u.id = ${managementUserId}
  `
  if (!rows.length) return false
  return rows[0].user_active === false || rows[0].member_active === false
}

/** تغيير رمز الشركة (مالك الشركة فقط). فارغ ⇐ يعود رقم الشركة رمزاً. */
export async function setCompanyLoginCode(companyId: number, rawCode: string): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
  await ensureManagementTables()
  const code = rawCode.trim()
  if (!code) {
    await managementSql`UPDATE companies SET company_code = NULL WHERE id = ${companyId}`
    return { ok: true, code: String(companyId) }
  }
  if (!COMPANY_CODE_PATTERN.test(code)) return { ok: false, error: "رمز الشركة: من 2 إلى 30 حرفاً إنجليزياً أو رقماً أو - أو _" }
  // رمز رقمي يطابق رقم شركة أخرى بلا رمز يجعل الرمز ملتبساً
  if (/^\d+$/.test(code) && Number(code) !== companyId) {
    const clash = await managementSql`SELECT id FROM companies WHERE id = ${Number(code)} AND company_code IS NULL`
    if (clash.length) return { ok: false, error: "هذا الرمز مستخدَم لشركة أخرى" }
  }
  const taken = await managementSql`SELECT id FROM companies WHERE LOWER(company_code) = ${code.toLowerCase()} AND id <> ${companyId}`
  if (taken.length) return { ok: false, error: "هذا الرمز مستخدَم لشركة أخرى" }
  await managementSql`UPDATE companies SET company_code = ${code} WHERE id = ${companyId}`
  return { ok: true, code }
}
