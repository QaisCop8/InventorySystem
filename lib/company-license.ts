import sql, { resolveCurrentDbName, withTenantDb } from "@/lib/database"
import managementSql, { ensureManagementTables } from "@/lib/management-db"

// ترخيص الشركة: عدد المستخدمين والفروع ونقاط البيع المسموح بها (companies.number_of_users/
// number_of_branches/number_of_pos_points بقاعدة الإدارة). إضافة مستخدم/فرع/نقطة بيع (أو إعادة تفعيل مستخدم) تُرفض عند بلوغ الحد، ويمكن للشركة إرسال
// طلب زيادة يوافق عليه مسؤول المنصة (فيُرفع الحد) أو يرفضه.

export type LicenseResource = "users" | "branches" | "pos_points" | "restaurant_locations"
export const LICENSE_RESOURCE_LABELS: Record<LicenseResource, { plural: string; single: string }> = {
  users: { plural: "المستخدمين", single: "مستخدم" },
  branches: { plural: "الفروع", single: "فرع" },
  pos_points: { plural: "نقاط البيع", single: "نقطة بيع" },
  restaurant_locations: { plural: "مواقع المطاعم", single: "موقع مطعم" },
}

export type LicenseUsage = { users: number; branches: number; pos_points: number; restaurant_locations: number }
export type CompanyLicense = {
  companyId: number
  companyName: string
  limits: LicenseUsage
  usage: LicenseUsage
  pending: Array<{ id: number; resource: LicenseResource; quantity: number; created_at: string }>
}

export class LicenseLimitError extends Error {
  constructor(public resource: LicenseResource, public limit: number, public used: number, public pendingRequestId: number | null) {
    super(`تم الوصول للحد المرخّص من ${LICENSE_RESOURCE_LABELS[resource].plural} (${used} من ${limit}). يمكنك إرسال طلب زيادة الترخيص لاعتماده من إدارة النظام.`)
  }
  toJSON() {
    return { error: this.message, code: "LICENSE_LIMIT", resource: this.resource, limit: this.limit, used: this.used, pending_request_id: this.pendingRequestId }
  }
}

let licenseTablesEnsured: Promise<void> | null = null
export function ensureLicenseTables() {
  if (!licenseTablesEnsured) {
    licenseTablesEnsured = (async () => {
      await ensureManagementTables()
      await managementSql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS number_of_users INTEGER DEFAULT 1`
      await managementSql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS number_of_branches INTEGER DEFAULT 1`
      // false حتى أول فحص: يُرفع الحد حينها إلى الاستخدام الفعلي القائم (الشركات الحالية لا تُحجب فجأة).
      await managementSql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS license_initialized BOOLEAN DEFAULT false`
      // نقاط البيع: الشركات الجديدة 0 افتراضياً؛ الشركات القائمة يُرفع حدها لعدد نقاطها الفعلي عند أول فحص
      // (pos_license_initialized مستقل عن license_initialized لأنه أُضيف لاحقاً لشركات مُهيّأة أصلاً).
      await managementSql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS number_of_pos_points INTEGER DEFAULT 0`
      await managementSql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS pos_license_initialized BOOLEAN DEFAULT false`
      // مواقع المطاعم: مثل نقاط البيع — 0 للشركات الجديدة، والقائمة يُرفع حدها لعدد مواقعها الفعلي عند أول فحص
      await managementSql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS number_of_restaurant_locations INTEGER DEFAULT 0`
      await managementSql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS restaurant_license_initialized BOOLEAN DEFAULT false`
      // الوحدات الإضافية المفعّلة من إدارة المنصة (lib/company-modules-shared.ts)
      await managementSql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS enabled_modules TEXT[] NOT NULL DEFAULT '{}'`
      await managementSql`
        CREATE TABLE IF NOT EXISTS company_license_requests (
          id SERIAL PRIMARY KEY,
          company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
          resource VARCHAR(20) NOT NULL,
          quantity INTEGER NOT NULL,
          approved_quantity INTEGER,
          limit_before INTEGER,
          used_at_request INTEGER,
          reason TEXT,
          status VARCHAR(20) NOT NULL DEFAULT 'pending',
          requested_by_name VARCHAR(150),
          requested_by_email VARCHAR(150),
          tenant_user_id INTEGER,
          decided_by INTEGER REFERENCES users(id),
          decided_at TIMESTAMP,
          decision_note TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`
      await managementSql`CREATE INDEX IF NOT EXISTS idx_company_license_requests_status ON company_license_requests(status, company_id)`
    })().catch((error) => { licenseTablesEnsured = null; throw error })
  }
  return licenseTablesEnsured
}

/** الاستخدام الفعلي داخل قاعدة الشركة: المستخدمون النشطون والفروع ونقاط البيع غير المحذوفة. */
export async function countTenantUsage(dbName?: string, includeStorage = false): Promise<LicenseUsage & { storage_bytes?: number | null }> {
  const query = async () => {
    const [users, storage] = await Promise.all([
      sql`SELECT COUNT(*)::int AS n FROM user_settings WHERE COALESCE(is_active, true) = true`,
      includeStorage ? sql`SELECT pg_database_size(current_database())::bigint AS bytes` : Promise.resolve([]),
    ])
    const branchTable = await sql`SELECT to_regclass('branches') IS NOT NULL AS ok`
    const branches = branchTable[0]?.ok ? (await sql`SELECT COUNT(*)::int AS n FROM branches b WHERE COALESCE(b.status, 1) <> 3 AND COALESCE((to_jsonb(b)->>'is_bank_branch')::boolean, false) = false`)[0] : { n: 0 }
    const posTable = await sql`SELECT to_regclass('pos_points_tbl') IS NOT NULL AS ok`
    const posPoints = posTable[0]?.ok ? (await sql`SELECT COUNT(*)::int AS n FROM pos_points_tbl WHERE COALESCE(status, 1) <> 3`)[0] : { n: 0 }
    const restaurantTable = await sql`SELECT to_regclass('restaurant_locations_tbl') IS NOT NULL AS ok`
    const restaurantLocations = restaurantTable[0]?.ok ? (await sql`SELECT COUNT(*)::int AS n FROM restaurant_locations_tbl WHERE COALESCE(status, 1) <> 3`)[0] : { n: 0 }
    return {
      users: Number(users[0]?.n || 0),
      branches: Number(branches?.n || 0),
      pos_points: Number(posPoints?.n || 0),
      restaurant_locations: Number(restaurantLocations?.n || 0),
      ...(includeStorage ? { storage_bytes: Number(storage[0]?.bytes || 0) } : {}),
    }
  }
  return dbName ? withTenantDb(dbName, query) : query()
}

async function companyForDb(dbName: string) {
  return (await managementSql`
    SELECT id, name, COALESCE(number_of_users, 1) AS number_of_users, COALESCE(number_of_branches, 1) AS number_of_branches,
           COALESCE(number_of_pos_points, 0) AS number_of_pos_points, COALESCE(number_of_restaurant_locations, 0) AS number_of_restaurant_locations,
           COALESCE(restaurant_license_initialized, false) AS restaurant_license_initialized,
           COALESCE(license_initialized, false) AS license_initialized, COALESCE(pos_license_initialized, false) AS pos_license_initialized
    FROM companies WHERE db_name = ${dbName} LIMIT 1`)[0]
}

/** ترخيص شركة الجلسة الحالية؛ null في بيئة بلا صف شركة بقاعدة الإدارة (بلا قيود). */
export async function getCurrentCompanyLicense(): Promise<CompanyLicense | null> {
  await ensureLicenseTables()
  const dbName = await resolveCurrentDbName()
  const company = await companyForDb(dbName)
  if (!company) return null
  const usage = await countTenantUsage()
  let limits: LicenseUsage = { users: Number(company.number_of_users), branches: Number(company.number_of_branches), pos_points: Number(company.number_of_pos_points), restaurant_locations: Number(company.number_of_restaurant_locations) }
  if (!company.license_initialized) {
    limits = { ...limits, users: Math.max(limits.users, usage.users, 1), branches: Math.max(limits.branches, usage.branches, 1) }
    await managementSql`UPDATE companies SET number_of_users = ${limits.users}, number_of_branches = ${limits.branches}, license_initialized = true WHERE id = ${company.id}`
  }
  if (!company.pos_license_initialized) {
    limits = { ...limits, pos_points: Math.max(limits.pos_points, usage.pos_points) }
    await managementSql`UPDATE companies SET number_of_pos_points = ${limits.pos_points}, pos_license_initialized = true WHERE id = ${company.id}`
  }
  if (!company.restaurant_license_initialized) {
    limits = { ...limits, restaurant_locations: Math.max(limits.restaurant_locations, usage.restaurant_locations) }
    await managementSql`UPDATE companies SET number_of_restaurant_locations = ${limits.restaurant_locations}, restaurant_license_initialized = true WHERE id = ${company.id}`
  }
  const pending = await managementSql`
    SELECT id, resource, quantity, created_at FROM company_license_requests
    WHERE company_id = ${company.id} AND status = 'pending' ORDER BY created_at DESC`
  return { companyId: Number(company.id), companyName: company.name, limits, usage, pending: pending.map((row: any) => ({ ...row, id: Number(row.id), quantity: Number(row.quantity) })) }
}

/** يرمي LicenseLimitError إن كانت إضافة `adding` من المورد ستتجاوز الحد المرخّص. */
export async function assertLicenseAllows(resource: LicenseResource, adding = 1) {
  const license = await getCurrentCompanyLicense()
  if (!license) return
  if (license.usage[resource] + adding <= license.limits[resource]) return
  const pending = license.pending.find((request) => request.resource === resource)
  throw new LicenseLimitError(resource, license.limits[resource], license.usage[resource], pending?.id ?? null)
}

// ───────── العمل على نقاط البيع ومواقع المطاعم ضمن الحد المرخّص ─────────
// تخفيض الترخيص عن الموجود (مثلاً إلى 0) لا يحذف شيئاً: الأقدم تعريفاً من الفعّالة يعمل حتى الحد، والزائد يتوقف عليه البيع
// وفتح الورديات والطلبات. إغلاق الوردية وقبض الطلبات المفتوحة يبقيان متاحين حتى لا يُحتجز نقد أو طلب.

export type OperatedResource = "pos_points" | "restaurant_locations"
const BLOCKED_MESSAGES: Record<OperatedResource, string> = {
  pos_points: "نقطة البيع هذه غير مشمولة في ترخيص الشركة الحالي، فلا يمكن البيع عليها. بياناتها محفوظة، ولتشغيلها اطلب زيادة الترخيص من إدارة النظام",
  restaurant_locations: "موقع المطعم هذا غير مشمول في ترخيص الشركة الحالي، فلا يمكن فتح طلبات جديدة عليه. بياناته محفوظة، ولتشغيله اطلب زيادة الترخيص من إدارة النظام",
}
export const licenseBlockedMessage = (resource: OperatedResource) => BLOCKED_MESSAGES[resource]

type OperatedLimits = Record<OperatedResource, number | null>
const OPERATED_LIMITS_TTL_MS = 30_000
const operatedLimits = new Map<string, { at: number; limits: OperatedLimits }>()

/** بعد تعديل الترخيص من الإدارة: يُطبَّق فوراً على هذا الخادم (وخلال نصف دقيقة على غيره) */
export function forgetOperatedLimits(dbName?: string) {
  if (dbName) operatedLimits.delete(dbName)
  else operatedLimits.clear()
}

/** null = بلا حد: لا صف للشركة بقاعدة الإدارة، أو لم يُحسب حدها بعد (الشركات القائمة لا تُحجب فجأة) */
async function currentOperatedLimits(): Promise<OperatedLimits> {
  const dbName = await resolveCurrentDbName()
  const cached = operatedLimits.get(dbName)
  if (cached && Date.now() - cached.at < OPERATED_LIMITS_TTL_MS) return cached.limits
  try {
    await ensureLicenseTables()
    const company = await companyForDb(dbName)
    const limits: OperatedLimits = {
      pos_points: company?.pos_license_initialized ? Number(company.number_of_pos_points) : null,
      restaurant_locations: company?.restaurant_license_initialized ? Number(company.number_of_restaurant_locations) : null,
    }
    operatedLimits.set(dbName, { at: Date.now(), limits })
    return limits
  } catch (error) {
    // تعطّل قاعدة الإدارة لا يوقف البيع
    console.error("[company-license] operated limits:", error)
    return cached?.limits ?? { pos_points: null, restaurant_locations: null }
  }
}

/** دالة فحص: هل يشمل الترخيص هذه النقطة/الموقع؟ */
export async function licensedChecker(resource: OperatedResource): Promise<(id: unknown) => boolean> {
  const limit = (await currentOperatedLimits())[resource]
  if (limit == null) return () => true
  const rows = resource === "pos_points"
    ? await sql`SELECT id FROM pos_points_tbl WHERE status = 1 ORDER BY id LIMIT ${limit + 1}`
    : await sql`SELECT id FROM restaurant_locations_tbl WHERE status = 1 ORDER BY id LIMIT ${limit + 1}`
  if (rows.length <= limit) return () => true
  const allowed = new Set(rows.slice(0, limit).map((row: any) => Number(row.id)))
  return (id) => allowed.has(Number(id))
}

export async function assertLicensed(resource: OperatedResource, id: unknown) {
  if (!(await licensedChecker(resource))(id)) throw Object.assign(new Error(BLOCKED_MESSAGES[resource]), { status: 403, code: "LICENSE_BLOCKED" })
}

export async function createLicenseRequest(input: { resource: LicenseResource; quantity: number; reason?: string; tenantUserId?: number; requestedByName?: string; requestedByEmail?: string }) {
  const license = await getCurrentCompanyLicense()
  if (!license) throw new Error("لا يوجد ترخيص مرتبط بهذه الشركة")
  const quantity = Math.floor(Number(input.quantity))
  if (!Number.isFinite(quantity) || quantity < 1 || quantity > 1000) throw new Error("العدد المطلوب يجب أن يكون بين 1 و1000")
  if (license.pending.some((request) => request.resource === input.resource)) throw new Error(`يوجد طلب زيادة ${LICENSE_RESOURCE_LABELS[input.resource].plural} بانتظار الاعتماد`)
  const [row] = await managementSql`
    INSERT INTO company_license_requests (company_id, resource, quantity, limit_before, used_at_request, reason, requested_by_name, requested_by_email, tenant_user_id)
    VALUES (${license.companyId}, ${input.resource}, ${quantity}, ${license.limits[input.resource]}, ${license.usage[input.resource]},
            ${String(input.reason || "").trim() || null}, ${input.requestedByName || null}, ${input.requestedByEmail || null}, ${input.tenantUserId || null})
    RETURNING id, resource, quantity, status, created_at`
  return { ...row, companyName: license.companyName }
}

export function licenseErrorResponseBody(error: unknown) {
  return error instanceof LicenseLimitError ? error.toJSON() : null
}
