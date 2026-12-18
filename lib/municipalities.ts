import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { generateCustomerNumber } from "@/lib/number-generator"
import {
  ensureCustomerAccount, ensureCustomerCompatibilityColumns, normalizeCustomerIdNumber, resolveAccountType, resolveRequiredParentAccount,
  MissingParentAccountError,
} from "@/app/api/customers/_lib"

// البلديات — فوترة الخدمات البلدية (خطة: ~/.claude/plans/municipalities.md). المرحلة A: الأساس.
// مواطن ← عقارات ← اشتراكات (لكل خدمة) ← عداد مركّب على الاشتراك. كل اشتراك = مشترك (customers.type 4) بحساب ذمم خاص
// تحت الحساب الأب للخدمة (كحسابات المشتركين في الشامل)، فتصدر فواتيره لاحقاً كفواتير مبيعات حقيقية على هذا الحساب.

export class MunicipalityError extends Error {}

export type ServiceKind = "metered" | "flat" | "periodic"
export const SERVICE_KIND_LABEL: Record<ServiceKind, string> = { metered: "بعداد (حسب الاستهلاك)", flat: "مبلغ ثابت شهري", periodic: "رسوم دورية (سنوية)" }

export type SubscriptionStatus = "not_connected" | "connected" | "disconnected" | "stopped" | "prepaid" | "closed"
export const SUBSCRIPTION_STATUS_LABEL: Record<SubscriptionStatus, string> = {
  not_connected: "غير موصولة",
  connected: "موصولة",
  disconnected: "مفصولة",
  stopped: "موقوفة",
  prepaid: "دفع مسبق",
  closed: "مغلقة",
}

export type MeterStatus = "stock" | "installed" | "damaged" | "retired"
export const METER_STATUS_LABEL: Record<MeterStatus, string> = { stock: "في المستودع", installed: "مركّب", damaged: "تالف", retired: "خارج الخدمة" }

// حركات الاشتراك (counterTrans في الشامل + ما تحتاجه دورة التحصيل لاحقاً)
export type EventKind = "connect" | "disconnect" | "stop" | "prepaid" | "change_meter" | "install_meter" | "remove_meter" | "category" | "close"
export const EVENT_LABEL: Record<EventKind, string> = {
  connect: "وصل الخدمة",
  disconnect: "فصل الخدمة",
  stop: "إيقاف الاشتراك",
  prepaid: "تحويل لدفع مسبق",
  change_meter: "تبديل عداد",
  install_meter: "تركيب عداد",
  remove_meter: "فك عداد",
  category: "تغيير الفئة",
  close: "إغلاق الاشتراك",
}
// الحالات التي يُسمح منها بكل حركة
const EVENT_FROM: Partial<Record<EventKind, SubscriptionStatus[]>> = {
  connect: ["not_connected", "disconnected", "stopped"],
  disconnect: ["connected", "prepaid"],
  stop: ["connected", "disconnected", "prepaid"],
  prepaid: ["connected", "disconnected", "stopped"],
  close: ["not_connected", "connected", "disconnected", "stopped", "prepaid"],
}
const EVENT_TO: Partial<Record<EventKind, SubscriptionStatus>> = { connect: "connected", disconnect: "disconnected", stop: "stopped", prepaid: "prepaid", close: "closed" }

// الخدمات الافتراضية كما في الشامل: كهرباء/مياه/غاز بعداد، نفايات شهرية، ورسوم المعارف/الهندسة/الحرف والصناعات/اللافتات سنوية
const DEFAULT_SERVICES: { code: string; name: string; name_en: string; kind: ServiceKind; unit: string }[] = [
  { code: "WAT", name: "مياه", name_en: "Water", kind: "metered", unit: "م³" },
  { code: "ELE", name: "كهرباء", name_en: "Electricity", kind: "metered", unit: "ك.و.س" },
  { code: "GAS", name: "غاز", name_en: "Gas", kind: "metered", unit: "كغم" },
  { code: "GRB", name: "نفايات", name_en: "Garbage", kind: "flat", unit: "" },
  { code: "EDU", name: "معارف", name_en: "Education fee", kind: "periodic", unit: "" },
  { code: "ENG", name: "هندسة", name_en: "Engineering fee", kind: "periodic", unit: "" },
  { code: "IND", name: "حرف وصناعات", name_en: "Crafts and industry licence", kind: "periodic", unit: "" },
  { code: "SGN", name: "لافتات", name_en: "Signboards", kind: "periodic", unit: "" },
]
const DEFAULT_CATEGORIES = [
  ["سكني", "Residential"], ["تجاري", "Commercial"], ["صناعي", "Industrial"], ["مؤسسات حكومية", "Government"], ["زراعي", "Agricultural"],
]

const text = (value: unknown, max = 250) => String(value ?? "").trim().slice(0, max)
const idOrNull = (value: unknown) => (Number(value) > 0 ? Number(value) : null)
const numOrNull = (value: unknown) => (value === "" || value == null || !Number.isFinite(Number(value)) ? null : Number(value))
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const today = () => new Date().toISOString().slice(0, 10)

export async function ensureMunicipalityTables() {
  return runSchemaOnce("lib/municipalities.ts#ensureMunicipalityTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS mun_services (
        id SERIAL PRIMARY KEY,
        code VARCHAR(20) NOT NULL UNIQUE,
        name VARCHAR(100) NOT NULL,
        name_en VARCHAR(100),
        kind VARCHAR(12) NOT NULL DEFAULT 'metered',
        unit VARCHAR(20),
        parent_account_id INTEGER,
        billing_months SMALLINT NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT true
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_categories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL UNIQUE,
        name_en VARCHAR(100),
        is_active BOOLEAN NOT NULL DEFAULT true
      )
    `
    // المناطق: البلدة/القرية ← الحي، مع خط القراءة والخزان (للفاقد لاحقاً)
    await sql`
      CREATE TABLE IF NOT EXISTS mun_zones (
        id SERIAL PRIMARY KEY,
        town VARCHAR(100) NOT NULL,
        neighbourhood VARCHAR(100),
        route_code VARCHAR(30),
        reservoir VARCHAR(100),
        notes TEXT,
        is_active BOOLEAN NOT NULL DEFAULT true
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_citizens (
        id SERIAL PRIMARY KEY,
        code VARCHAR(30) NOT NULL UNIQUE,
        kind VARCHAR(12) NOT NULL DEFAULT 'person',
        national_id VARCHAR(30),
        name VARCHAR(150) NOT NULL,
        name_en VARCHAR(150),
        phone VARCHAR(30),
        phone2 VARCHAR(30),
        email VARCHAR(120),
        zone_id INTEGER REFERENCES mun_zones(id),
        address VARCHAR(250),
        notes TEXT,
        is_active BOOLEAN NOT NULL DEFAULT true,
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS mun_citizens_national_id_uq ON mun_citizens (national_id) WHERE national_id IS NOT NULL AND national_id <> ''`
    // العقار (premise): ما تُقدَّم له الخدمة — الحوض/القطعة/رقم البناء كما في سجلات الأراضي
    await sql`
      CREATE TABLE IF NOT EXISTS mun_premises (
        id SERIAL PRIMARY KEY,
        citizen_id INTEGER NOT NULL REFERENCES mun_citizens(id),
        description VARCHAR(150),
        zone_id INTEGER REFERENCES mun_zones(id),
        basin_no VARCHAR(30),
        parcel_no VARCHAR(30),
        building_no VARCHAR(30),
        category_id INTEGER REFERENCES mun_categories(id),
        address VARCHAR(250),
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_meter_types (
        id SERIAL PRIMARY KEY,
        service_id INTEGER NOT NULL REFERENCES mun_services(id),
        name VARCHAR(100) NOT NULL,
        digits SMALLINT NOT NULL DEFAULT 6,
        multiplier NUMERIC(12,4) NOT NULL DEFAULT 1,
        max_monthly_consumption NUMERIC(14,3),
        is_prepaid BOOLEAN NOT NULL DEFAULT false,
        is_active BOOLEAN NOT NULL DEFAULT true
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_subscriptions (
        id SERIAL PRIMARY KEY,
        code VARCHAR(30) NOT NULL UNIQUE,
        citizen_id INTEGER NOT NULL REFERENCES mun_citizens(id),
        premise_id INTEGER REFERENCES mun_premises(id),
        service_id INTEGER NOT NULL REFERENCES mun_services(id),
        category_id INTEGER REFERENCES mun_categories(id),
        customer_id INTEGER,
        account_id INTEGER,
        status VARCHAR(16) NOT NULL DEFAULT 'not_connected',
        zone_id INTEGER REFERENCES mun_zones(id),
        route_order INTEGER,
        collector_id INTEGER,
        legacy_ref VARCHAR(50),
        avg_consumption NUMERIC(14,3),
        start_date DATE NOT NULL DEFAULT CURRENT_DATE,
        end_date DATE,
        notes TEXT,
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS mun_subscriptions_citizen_idx ON mun_subscriptions (citizen_id)`
    await sql`CREATE INDEX IF NOT EXISTS mun_subscriptions_route_idx ON mun_subscriptions (service_id, zone_id, route_order)`
    await sql`
      CREATE TABLE IF NOT EXISTS mun_meters (
        id SERIAL PRIMARY KEY,
        serial_no VARCHAR(50) NOT NULL UNIQUE,
        chassis_no VARCHAR(50),
        type_id INTEGER NOT NULL REFERENCES mun_meter_types(id),
        status VARCHAR(12) NOT NULL DEFAULT 'stock',
        multiplier NUMERIC(12,4) NOT NULL DEFAULT 1,
        last_reading NUMERIC(16,3) NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `
    // تاريخ تركيب العدادات على الاشتراكات (كـ CC&B: كل تركيب/فك محفوظ للتدقيق والفوترة)
    await sql`
      CREATE TABLE IF NOT EXISTS mun_meter_installs (
        id SERIAL PRIMARY KEY,
        meter_id INTEGER NOT NULL REFERENCES mun_meters(id),
        subscription_id INTEGER NOT NULL REFERENCES mun_subscriptions(id),
        installed_at DATE NOT NULL,
        install_reading NUMERIC(16,3) NOT NULL DEFAULT 0,
        removed_at DATE,
        remove_reading NUMERIC(16,3),
        remove_reason VARCHAR(250)
      )
    `
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS mun_meter_installs_open_meter_uq ON mun_meter_installs (meter_id) WHERE removed_at IS NULL`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS mun_meter_installs_open_sub_uq ON mun_meter_installs (subscription_id) WHERE removed_at IS NULL`
    await sql`
      CREATE TABLE IF NOT EXISTS mun_events (
        id SERIAL PRIMARY KEY,
        subscription_id INTEGER NOT NULL REFERENCES mun_subscriptions(id),
        kind VARCHAR(20) NOT NULL,
        event_date DATE NOT NULL DEFAULT CURRENT_DATE,
        from_status VARCHAR(16),
        to_status VARCHAR(16),
        meter_id INTEGER,
        old_meter_id INTEGER,
        reading NUMERIC(16,3),
        old_reading NUMERIC(16,3),
        fee NUMERIC(14,3) NOT NULL DEFAULT 0,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        reason VARCHAR(250),
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS mun_events_subscription_idx ON mun_events (subscription_id, created_at)`

    for (const [index, service] of DEFAULT_SERVICES.entries()) {
      await sql`
        INSERT INTO mun_services (code, name, name_en, kind, unit, billing_months, sort_order)
        VALUES (${service.code}, ${service.name}, ${service.name_en}, ${service.kind}, ${service.unit || null}, ${service.kind === "periodic" ? 12 : 1}, ${index + 1})
        ON CONFLICT (code) DO NOTHING
      `
    }
    // حرف بداية رقم الاشتراك لكل خدمة (كهرباء E، مياه W…) — 2026-12-18
    await sql`ALTER TABLE mun_services ADD COLUMN IF NOT EXISTS code_prefix VARCHAR(5)`
    await sql`
      UPDATE mun_services SET code_prefix = CASE code WHEN 'WAT' THEN 'W' WHEN 'ELE' THEN 'E' WHEN 'GAS' THEN 'G' WHEN 'GRB' THEN 'R'
        WHEN 'EDU' THEN 'D' WHEN 'ENG' THEN 'H' WHEN 'IND' THEN 'I' WHEN 'SGN' THEN 'S' END
      WHERE code_prefix IS NULL AND code IN ('WAT','ELE','GAS','GRB','EDU','ENG','IND','SGN')
    `
    for (const [name, nameEn] of DEFAULT_CATEGORIES) {
      await sql`INSERT INTO mun_categories (name, name_en) VALUES (${name}, ${nameEn}) ON CONFLICT (name) DO NOTHING`
    }
  })
}

// ------------------------------------------------------------------
// الإعدادات: الخدمات، الفئات، المناطق، أنواع العدادات
// ------------------------------------------------------------------

export async function loadSetup() {
  await ensureMunicipalityTables()
  const [services, categories, zones, meterTypes] = await Promise.all([
    sql`SELECT s.*, a.code AS parent_account_code, a.name AS parent_account_name FROM mun_services s LEFT JOIN account_tbl a ON a.id = s.parent_account_id ORDER BY s.sort_order, s.id`,
    sql`SELECT * FROM mun_categories ORDER BY id`,
    sql`SELECT * FROM mun_zones ORDER BY town, neighbourhood NULLS FIRST, id`,
    sql`SELECT t.*, s.name AS service_name FROM mun_meter_types t JOIN mun_services s ON s.id = t.service_id ORDER BY s.sort_order, t.name`,
  ])
  return { services, categories, zones, meter_types: meterTypes }
}

export async function saveService(input: any) {
  await ensureMunicipalityTables()
  const id = idOrNull(input.id)
  const code = text(input.code, 20).toUpperCase()
  const name = text(input.name, 100)
  const kind = (["metered", "flat", "periodic"] as const).includes(input.kind) ? (input.kind as ServiceKind) : null
  if (!code) throw new MunicipalityError("أدخل رمز الخدمة")
  if (!name) throw new MunicipalityError("أدخل اسم الخدمة")
  if (!kind) throw new MunicipalityError("اختر نوع الخدمة")
  const months = Math.round(Number(input.billing_months) || 1)
  if (months < 1 || months > 12) throw new MunicipalityError("دورة الفوترة يجب أن تكون من 1 إلى 12 شهراً")
  const parentId = idOrNull(input.parent_account_id)
  if (parentId) {
    const parent = (await sql`SELECT id FROM account_tbl WHERE id = ${parentId} AND COALESCE(status, 1) <> 3`)[0]
    if (!parent) throw new MunicipalityError("الحساب الأب للخدمة غير موجود")
  }
  const duplicate = (await sql`SELECT id FROM mun_services WHERE code = ${code} AND id <> ${id || 0}`)[0]
  if (duplicate) throw new MunicipalityError(`رمز الخدمة ${code} مستخدم لخدمة أخرى`)
  const prefix = text(input.code_prefix, 5).toUpperCase() || null
  if (prefix && !/^[A-Z]{1,5}$/.test(prefix)) throw new MunicipalityError("بداية رقم الاشتراك أحرف إنجليزية فقط (حتى 5)")
  if (prefix) {
    const usedPrefix = (await sql`SELECT name FROM mun_services WHERE code_prefix = ${prefix} AND id <> ${id || 0} LIMIT 1`)[0] as any
    if (usedPrefix) throw new MunicipalityError(`بداية رقم الاشتراك ${prefix} مستخدمة لخدمة «${usedPrefix.name}»`)
  }
  if (id) {
    if (kind !== "metered") {
      const metered = (await sql`SELECT 1 FROM mun_meter_types WHERE service_id = ${id} LIMIT 1`)[0]
      if (metered) throw new MunicipalityError("لهذه الخدمة أنواع عدادات — لا يمكن تحويلها لخدمة بلا عداد")
    }
    await sql`
      UPDATE mun_services SET code = ${code}, name = ${name}, name_en = ${text(input.name_en, 100) || null}, kind = ${kind}, unit = ${text(input.unit, 20) || null},
        parent_account_id = ${parentId}, billing_months = ${months}, is_active = ${input.is_active !== false}, code_prefix = ${prefix}
      WHERE id = ${id}
    `
    return id
  }
  const row = (await sql`
    INSERT INTO mun_services (code, name, name_en, kind, unit, parent_account_id, billing_months, sort_order, is_active, code_prefix)
    VALUES (${code}, ${name}, ${text(input.name_en, 100) || null}, ${kind}, ${text(input.unit, 20) || null}, ${parentId}, ${months},
      (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM mun_services), ${input.is_active !== false}, ${prefix})
    RETURNING id
  `)[0] as any
  return Number(row.id)
}

export async function saveCategory(input: any) {
  await ensureMunicipalityTables()
  const id = idOrNull(input.id)
  const name = text(input.name, 100)
  if (!name) throw new MunicipalityError("أدخل اسم الفئة")
  const duplicate = (await sql`SELECT id FROM mun_categories WHERE name = ${name} AND id <> ${id || 0}`)[0]
  if (duplicate) throw new MunicipalityError(`الفئة «${name}» موجودة`)
  if (id) {
    await sql`UPDATE mun_categories SET name = ${name}, name_en = ${text(input.name_en, 100) || null}, is_active = ${input.is_active !== false} WHERE id = ${id}`
    return id
  }
  return Number(((await sql`INSERT INTO mun_categories (name, name_en) VALUES (${name}, ${text(input.name_en, 100) || null}) RETURNING id`)[0] as any).id)
}

export async function saveZone(input: any) {
  await ensureMunicipalityTables()
  const id = idOrNull(input.id)
  const town = text(input.town, 100)
  if (!town) throw new MunicipalityError("أدخل اسم البلدة أو القرية")
  const values = { neighbourhood: text(input.neighbourhood, 100) || null, route: text(input.route_code, 30) || null, reservoir: text(input.reservoir, 100) || null, notes: text(input.notes, 500) || null }
  if (id) {
    await sql`UPDATE mun_zones SET town = ${town}, neighbourhood = ${values.neighbourhood}, route_code = ${values.route}, reservoir = ${values.reservoir}, notes = ${values.notes}, is_active = ${input.is_active !== false} WHERE id = ${id}`
    return id
  }
  return Number(((await sql`INSERT INTO mun_zones (town, neighbourhood, route_code, reservoir, notes) VALUES (${town}, ${values.neighbourhood}, ${values.route}, ${values.reservoir}, ${values.notes}) RETURNING id`)[0] as any).id)
}

export async function saveMeterType(input: any) {
  await ensureMunicipalityTables()
  const id = idOrNull(input.id)
  const serviceId = idOrNull(input.service_id)
  const name = text(input.name, 100)
  if (!serviceId) throw new MunicipalityError("اختر الخدمة لنوع العداد")
  if (!name) throw new MunicipalityError("أدخل اسم نوع العداد")
  const service = (await sql`SELECT kind FROM mun_services WHERE id = ${serviceId}`)[0] as any
  if (!service) throw new MunicipalityError("الخدمة غير موجودة")
  if (service.kind !== "metered") throw new MunicipalityError("أنواع العدادات للخدمات التي تُحسب بعداد فقط")
  const digits = Math.round(Number(input.digits) || 6)
  if (digits < 3 || digits > 12) throw new MunicipalityError("عدد خانات العداد يجب أن يكون من 3 إلى 12")
  const multiplier = Number(input.multiplier) || 1
  if (multiplier <= 0) throw new MunicipalityError("معامل التكبير يجب أن يكون أكبر من صفر")
  const maxMonthly = numOrNull(input.max_monthly_consumption)
  if (maxMonthly != null && maxMonthly <= 0) throw new MunicipalityError("الحد الأعلى للاستهلاك الشهري يجب أن يكون أكبر من صفر")
  if (id) {
    await sql`
      UPDATE mun_meter_types SET service_id = ${serviceId}, name = ${name}, digits = ${digits}, multiplier = ${multiplier},
        max_monthly_consumption = ${maxMonthly}, is_prepaid = ${Boolean(input.is_prepaid)}, is_active = ${input.is_active !== false}
      WHERE id = ${id}
    `
    return id
  }
  return Number(((await sql`
    INSERT INTO mun_meter_types (service_id, name, digits, multiplier, max_monthly_consumption, is_prepaid)
    VALUES (${serviceId}, ${name}, ${digits}, ${multiplier}, ${maxMonthly}, ${Boolean(input.is_prepaid)}) RETURNING id
  `)[0] as any).id)
}

export async function deleteSetupRow(kind: "category" | "zone" | "meter_type", id: number) {
  await ensureMunicipalityTables()
  const usage = kind === "category"
    ? await sql`SELECT (SELECT COUNT(*) FROM mun_subscriptions WHERE category_id = ${id}) + (SELECT COUNT(*) FROM mun_premises WHERE category_id = ${id}) AS n`
    : kind === "zone"
      ? await sql`SELECT (SELECT COUNT(*) FROM mun_subscriptions WHERE zone_id = ${id}) + (SELECT COUNT(*) FROM mun_citizens WHERE zone_id = ${id}) + (SELECT COUNT(*) FROM mun_premises WHERE zone_id = ${id}) AS n`
      : await sql`SELECT COUNT(*) AS n FROM mun_meters WHERE type_id = ${id}`
  if (Number((usage[0] as any).n) > 0) throw new MunicipalityError("مستخدم في اشتراكات أو عدادات — عطّله بدل حذفه")
  if (kind === "category") await sql`DELETE FROM mun_categories WHERE id = ${id}`
  else if (kind === "zone") await sql`DELETE FROM mun_zones WHERE id = ${id}`
  else await sql`DELETE FROM mun_meter_types WHERE id = ${id}`
}

// ------------------------------------------------------------------
// المواطنون والعقارات
// ------------------------------------------------------------------

async function nextCitizenCode() {
  const row = (await sql`SELECT code FROM mun_citizens WHERE code ~ '^[0-9]+$' ORDER BY LENGTH(code) DESC, code DESC LIMIT 1`)[0] as any
  const next = row ? Number(row.code) + 1 : 1
  return String(next).padStart(6, "0")
}

// رصيد حسابات الاشتراكات (مدين موجب) — بعملة الحساب، كل الفروع، السندات غير الملغاة
async function accountBalances(accountIds: number[]) {
  if (!accountIds.length) return new Map<number, number>()
  const rows = await sql`
    SELECT vjd.account_id,
      COALESCE(SUM(CASE WHEN vjd.credit_debit = 1 THEN 1 ELSE -1 END *
        CASE WHEN a.currency_id IS NULL OR vjd.currency_id = a.currency_id THEN ABS(vjd.amount)
          ELSE ABS(COALESCE(vjd.account_amount, vjd.amount * COALESCE(vjd.rate, 1))) END), 0) AS balance
    FROM voucher_journal_detail_tbl vjd
    JOIN voucher_header_tbl vh ON vh.id = vjd.voucher_id
    JOIN account_tbl a ON a.id = vjd.account_id
    WHERE vjd.account_id = ANY(${accountIds}::int[]) AND vh.status <> 3
    GROUP BY vjd.account_id
  `
  return new Map((rows as any[]).map((row) => [Number(row.account_id), Math.round(Number(row.balance) * 1000) / 1000]))
}

export async function listCitizens(filters: { search?: string; serviceId?: number | null; zoneId?: number | null; status?: string | null; limit?: number }) {
  await ensureMunicipalityTables()
  const pattern = filters.search?.trim() ? `%${filters.search.trim()}%` : null
  const rows = await sql`
    SELECT c.id, c.code, c.kind, c.national_id, c.name, c.phone, c.is_active, z.town, z.neighbourhood,
      (SELECT COUNT(*) FROM mun_subscriptions s WHERE s.citizen_id = c.id AND s.status <> 'closed') AS subscription_count,
      (SELECT STRING_AGG(sv.name, '، ' ORDER BY sv.sort_order) FROM mun_subscriptions s JOIN mun_services sv ON sv.id = s.service_id
        WHERE s.citizen_id = c.id AND s.status <> 'closed') AS services,
      (SELECT ARRAY_AGG(s.account_id) FROM mun_subscriptions s WHERE s.citizen_id = c.id AND s.account_id IS NOT NULL) AS account_ids
    FROM mun_citizens c
    LEFT JOIN mun_zones z ON z.id = c.zone_id
    WHERE (${pattern}::text IS NULL OR c.name ILIKE ${pattern} OR c.code ILIKE ${pattern} OR c.national_id ILIKE ${pattern} OR c.phone ILIKE ${pattern}
        OR EXISTS (SELECT 1 FROM mun_subscriptions s WHERE s.citizen_id = c.id AND (s.code ILIKE ${pattern} OR s.legacy_ref ILIKE ${pattern}))
        OR EXISTS (SELECT 1 FROM mun_subscriptions s JOIN mun_meter_installs mi ON mi.subscription_id = s.id AND mi.removed_at IS NULL
          JOIN mun_meters m ON m.id = mi.meter_id WHERE s.citizen_id = c.id AND m.serial_no ILIKE ${pattern}))
      AND (${filters.serviceId ?? null}::int IS NULL OR EXISTS (SELECT 1 FROM mun_subscriptions s WHERE s.citizen_id = c.id AND s.service_id = ${filters.serviceId ?? null}))
      AND (${filters.zoneId ?? null}::int IS NULL OR c.zone_id = ${filters.zoneId ?? null}
        OR EXISTS (SELECT 1 FROM mun_subscriptions s WHERE s.citizen_id = c.id AND s.zone_id = ${filters.zoneId ?? null}))
      AND (${filters.status ?? null}::text IS NULL OR EXISTS (SELECT 1 FROM mun_subscriptions s WHERE s.citizen_id = c.id AND s.status = ${filters.status ?? null}))
    ORDER BY c.name
    LIMIT ${Math.min(5000, filters.limit || 1000)}
  `
  const allAccounts = [...new Set((rows as any[]).flatMap((row) => (row.account_ids || []).map(Number)))]
  const balances = await accountBalances(allAccounts)
  return (rows as any[]).map(({ account_ids, ...row }) => ({
    ...row,
    subscription_count: Number(row.subscription_count),
    balance: Math.round((account_ids || []).reduce((sum: number, id: number) => sum + (balances.get(Number(id)) || 0), 0) * 1000) / 1000,
  }))
}

export async function loadCitizen(id: number) {
  await ensureMunicipalityTables()
  const citizen = (await sql`SELECT c.*, z.town, z.neighbourhood FROM mun_citizens c LEFT JOIN mun_zones z ON z.id = c.zone_id WHERE c.id = ${id}`)[0] as any
  if (!citizen) return null
  const premises = await sql`
    SELECT p.*, z.town, z.neighbourhood, cat.name AS category_name FROM mun_premises p
    LEFT JOIN mun_zones z ON z.id = p.zone_id LEFT JOIN mun_categories cat ON cat.id = p.category_id
    WHERE p.citizen_id = ${id} ORDER BY p.id
  `
  const subscriptions = await sql`
    SELECT s.*, sv.name AS service_name, sv.kind AS service_kind, sv.unit, cat.name AS category_name, z.town, z.neighbourhood,
      p.description AS premise_description, a.code AS account_code, col.name AS collector_name,
      m.id AS meter_id, m.serial_no AS meter_serial, mt.name AS meter_type_name, m.last_reading, mi.installed_at
    FROM mun_subscriptions s
    JOIN mun_services sv ON sv.id = s.service_id
    LEFT JOIN mun_categories cat ON cat.id = s.category_id
    LEFT JOIN mun_zones z ON z.id = s.zone_id
    LEFT JOIN mun_premises p ON p.id = s.premise_id
    LEFT JOIN account_tbl a ON a.id = s.account_id
    LEFT JOIN customers col ON col.id = s.collector_id
    LEFT JOIN mun_meter_installs mi ON mi.subscription_id = s.id AND mi.removed_at IS NULL
    LEFT JOIN mun_meters m ON m.id = mi.meter_id
    LEFT JOIN mun_meter_types mt ON mt.id = m.type_id
    WHERE s.citizen_id = ${id}
    ORDER BY (s.status = 'closed'), sv.sort_order, s.id
  `
  const balances = await accountBalances((subscriptions as any[]).map((s) => Number(s.account_id)).filter(Boolean))
  const events = await sql`
    SELECT e.*, s.code AS subscription_code, sv.name AS service_name, m.serial_no AS meter_serial, om.serial_no AS old_meter_serial
    FROM mun_events e JOIN mun_subscriptions s ON s.id = e.subscription_id JOIN mun_services sv ON sv.id = s.service_id
    LEFT JOIN mun_meters m ON m.id = e.meter_id LEFT JOIN mun_meters om ON om.id = e.old_meter_id
    WHERE s.citizen_id = ${id} ORDER BY e.created_at DESC, e.id DESC LIMIT 200
  `
  const subs = (subscriptions as any[]).map((s) => ({ ...s, balance: balances.get(Number(s.account_id)) || 0 }))
  return { ...citizen, premises, subscriptions: subs, events, balance: Math.round(subs.reduce((sum, s) => sum + s.balance, 0) * 1000) / 1000 }
}

export async function saveCitizen(input: any, userId: string) {
  await ensureMunicipalityTables()
  const id = idOrNull(input.id)
  const kind = input.kind === "institution" ? "institution" : "person"
  const name = text(input.name, 150)
  const nationalId = normalizeCustomerIdNumber(input.national_id).slice(0, 30)
  if (!name) throw new MunicipalityError("أدخل اسم المواطن")
  // رقم الهوية إجباري للأفراد كما في الشامل؛ المؤسسات تُسجَّل برقم المشتغل المرخّص أو بدونه
  if (kind === "person" && !nationalId) throw new MunicipalityError("رقم الهوية إجباري")
  if (nationalId) {
    const used = (await sql`SELECT code, name FROM mun_citizens WHERE national_id = ${nationalId} AND id <> ${id || 0} LIMIT 1`)[0] as any
    if (used) throw new MunicipalityError(`رقم الهوية مستخدم للمواطن ${used.code} - ${used.name}`)
  }
  let code = text(input.code, 30)
  if (!code) code = await nextCitizenCode()
  const usedCode = (await sql`SELECT id FROM mun_citizens WHERE code = ${code} AND id <> ${id || 0}`)[0]
  if (usedCode) throw new MunicipalityError(`رقم المواطن ${code} مستخدم`)
  const values = {
    name_en: text(input.name_en, 150) || null, phone: text(input.phone, 30) || null, phone2: text(input.phone2, 30) || null,
    email: text(input.email, 120) || null, zone_id: idOrNull(input.zone_id), address: text(input.address, 250) || null, notes: text(input.notes, 2000) || null,
  }
  if (id) {
    await sql`
      UPDATE mun_citizens SET code = ${code}, kind = ${kind}, national_id = ${nationalId || null}, name = ${name}, name_en = ${values.name_en}, phone = ${values.phone},
        phone2 = ${values.phone2}, email = ${values.email}, zone_id = ${values.zone_id}, address = ${values.address}, notes = ${values.notes},
        is_active = ${input.is_active !== false}, updated_at = NOW()
      WHERE id = ${id}
    `
    // اسم الحسابات يتبع اسم المواطن (المشترك = المواطن + الخدمة)
    await sql`
      UPDATE customers c SET name = LEFT(${name} || ' - ' || sv.name, 255), mobile1 = ${values.phone}, id_number = ${nationalId || null}
      FROM mun_subscriptions s JOIN mun_services sv ON sv.id = s.service_id
      WHERE s.citizen_id = ${id} AND c.id = s.customer_id
    `
    await sql`
      UPDATE account_tbl a SET name = LEFT(${name} || ' - ' || sv.name, 100), last_update_date = NOW()
      FROM mun_subscriptions s JOIN mun_services sv ON sv.id = s.service_id
      WHERE s.citizen_id = ${id} AND a.id = s.account_id
    `
    return { id, code }
  }
  const row = (await sql`
    INSERT INTO mun_citizens (code, kind, national_id, name, name_en, phone, phone2, email, zone_id, address, notes, insert_user)
    VALUES (${code}, ${kind}, ${nationalId || null}, ${name}, ${values.name_en}, ${values.phone}, ${values.phone2}, ${values.email}, ${values.zone_id},
      ${values.address}, ${values.notes}, ${userId}) RETURNING id
  `)[0] as any
  return { id: Number(row.id), code }
}

export async function deleteCitizen(id: number) {
  await ensureMunicipalityTables()
  const subs = (await sql`SELECT COUNT(*) AS n FROM mun_subscriptions WHERE citizen_id = ${id}`)[0] as any
  if (Number(subs.n) > 0) throw new MunicipalityError("للمواطن اشتراكات — أغلق الاشتراكات بدل حذف المواطن")
  await sql`DELETE FROM mun_premises WHERE citizen_id = ${id}`
  await sql`DELETE FROM mun_citizens WHERE id = ${id}`
}

export async function savePremise(input: any) {
  await ensureMunicipalityTables()
  const id = idOrNull(input.id)
  const citizenId = idOrNull(input.citizen_id)
  if (!citizenId) throw new MunicipalityError("احفظ المواطن أولاً")
  const values = {
    description: text(input.description, 150) || null, zone_id: idOrNull(input.zone_id), basin: text(input.basin_no, 30) || null, parcel: text(input.parcel_no, 30) || null,
    building: text(input.building_no, 30) || null, category_id: idOrNull(input.category_id), address: text(input.address, 250) || null,
  }
  if (!values.description && !values.parcel && !values.building && !values.address) throw new MunicipalityError("أدخل وصف العقار أو رقم القطعة أو العنوان")
  if (id) {
    await sql`
      UPDATE mun_premises SET description = ${values.description}, zone_id = ${values.zone_id}, basin_no = ${values.basin}, parcel_no = ${values.parcel},
        building_no = ${values.building}, category_id = ${values.category_id}, address = ${values.address}, is_active = ${input.is_active !== false}
      WHERE id = ${id} AND citizen_id = ${citizenId}
    `
    return id
  }
  return Number(((await sql`
    INSERT INTO mun_premises (citizen_id, description, zone_id, basin_no, parcel_no, building_no, category_id, address)
    VALUES (${citizenId}, ${values.description}, ${values.zone_id}, ${values.basin}, ${values.parcel}, ${values.building}, ${values.category_id}, ${values.address})
    RETURNING id
  `)[0] as any).id)
}

export async function deletePremise(id: number) {
  const used = (await sql`SELECT 1 FROM mun_subscriptions WHERE premise_id = ${id} LIMIT 1`)[0]
  if (used) throw new MunicipalityError("على هذا العقار اشتراكات — لا يمكن حذفه")
  await sql`DELETE FROM mun_premises WHERE id = ${id}`
}

// ------------------------------------------------------------------
// الاشتراكات: مشترك (customers.type 4) + حساب ذمم تحت الحساب الأب للخدمة
// ------------------------------------------------------------------

/** أول رقم اشتراك متاح بعد أعلى رقم «حرف الخدمة + أرقام»: E0000001، E0000002… (8 خانات كرموز الشامل) */
async function nextPrefixedSubscriberCode(prefix: string) {
  const pattern = `^${prefix}[0-9]+$`
  const row = (await sql`
    SELECT MAX(SUBSTRING(customer_code FROM ${prefix.length + 1})::bigint) AS last FROM customers WHERE customer_code ~ ${pattern}
  `)[0] as any
  const width = Math.max(1, 8 - prefix.length)
  let next = Number(row?.last || 0) + 1
  for (;;) {
    const candidate = `${prefix}${String(next).padStart(width, "0")}`
    const used = (await sql`SELECT 1 FROM customers WHERE customer_code = ${candidate} UNION ALL SELECT 1 FROM account_tbl WHERE code = ${candidate} LIMIT 1`)[0]
    if (!used) return candidate
    next += 1
  }
}

async function createSubscriberCustomer(citizen: any, service: any, code?: string, options: { legacy?: boolean } = {}) {
  await ensureCustomerCompatibilityColumns()
  let hierarchy
  try {
    hierarchy = await resolveRequiredParentAccount(4, service.parent_account_id || null)
  } catch (error) {
    if (error instanceof MissingParentAccountError) {
      throw new MunicipalityError(`حدد الحساب الأب لخدمة «${service.name}» في إعدادات البلديات، أو الحساب الأب للمشتركين في الحسابات الافتراضية`)
    }
    throw error
  }
  let customerCode = text(code, 30).toUpperCase()
  // رقم الاشتراك يبدأ بحرف الخدمة (كهرباء E، مياه W…) — الاستيراد من الشامل يُبقي أرقامه القديمة كما هي
  const prefix = String(service.code_prefix || "").trim().toUpperCase()
  if (customerCode) {
    if (prefix && !options.legacy && !customerCode.startsWith(prefix)) throw new MunicipalityError(`رقم اشتراك ${service.name} يجب أن يبدأ بـ ${prefix}`)
    const used = (await sql`SELECT 1 FROM customers WHERE customer_code = ${customerCode} LIMIT 1`)[0]
    if (used) throw new MunicipalityError(`رقم الاشتراك ${customerCode} مستخدم لعميل أو مشترك آخر`)
  } else {
    customerCode = prefix ? await nextPrefixedSubscriberCode(prefix) : await generateCustomerNumber(4)
  }
  const name = `${citizen.name} - ${service.name}`.slice(0, 100)
  const accountId = await ensureCustomerAccount({
    code: customerCode, name, fatherId: hierarchy.fatherId, levelNo: hierarchy.levelNo, accountType: resolveAccountType(4),
  })
  const customer = (await sql`
    INSERT INTO customers (customer_code, name, mobile1, address, status, type, isDeleted, priceCategory, account_id, id_number, registration_date, general_notes)
    VALUES (${customerCode}, ${name}, ${citizen.phone || null}, ${citizen.address || null}, 'نشط', 4, false, 1, ${accountId}, ${citizen.national_id || null},
      CURRENT_DATE, ${"اشتراك بلدية — أُنشئ آلياً من وحدة البلديات"})
    RETURNING id
  `)[0] as any
  return { customerId: Number(customer.id), accountId: Number(accountId), code: customerCode }
}

export async function saveSubscription(input: any, userId: string) {
  await ensureMunicipalityTables()
  const id = idOrNull(input.id)
  const values = {
    premise_id: idOrNull(input.premise_id), category_id: idOrNull(input.category_id), zone_id: idOrNull(input.zone_id),
    route_order: input.route_order === "" || input.route_order == null ? null : Math.round(Number(input.route_order)),
    collector_id: idOrNull(input.collector_id), legacy_ref: text(input.legacy_ref, 50) || null, notes: text(input.notes, 2000) || null,
    avg_consumption: numOrNull(input.avg_consumption),
  }
  if (values.route_order != null && !Number.isFinite(values.route_order)) throw new MunicipalityError("ترتيب القراءة يجب أن يكون رقماً")
  if (!values.category_id) throw new MunicipalityError("اختر فئة المشترك")
  return withTenantTransaction(async () => {
    if (id) {
      const current = (await sql`SELECT * FROM mun_subscriptions WHERE id = ${id} FOR UPDATE`)[0] as any
      if (!current) throw new MunicipalityError("الاشتراك غير موجود")
      if (current.status === "closed") throw new MunicipalityError("الاشتراك مغلق — لا يمكن تعديله")
      if (values.premise_id) {
        const premise = (await sql`SELECT 1 FROM mun_premises WHERE id = ${values.premise_id} AND citizen_id = ${current.citizen_id}`)[0]
        if (!premise) throw new MunicipalityError("العقار لا يخص هذا المواطن")
      }
      if (Number(current.category_id) !== values.category_id) {
        await sql`
          INSERT INTO mun_events (subscription_id, kind, from_status, to_status, details, insert_user)
          VALUES (${id}, 'category', ${current.status}, ${current.status}, ${JSON.stringify({ from_category_id: current.category_id, to_category_id: values.category_id })}::jsonb, ${userId})
        `
      }
      await sql`
        UPDATE mun_subscriptions SET premise_id = ${values.premise_id}, category_id = ${values.category_id}, zone_id = ${values.zone_id},
          route_order = ${values.route_order}, collector_id = ${values.collector_id}, legacy_ref = ${values.legacy_ref}, notes = ${values.notes},
          avg_consumption = ${values.avg_consumption}, updated_at = NOW()
        WHERE id = ${id}
      `
      return { id, code: String(current.code) }
    }
    const citizenId = idOrNull(input.citizen_id)
    const serviceId = idOrNull(input.service_id)
    if (!citizenId) throw new MunicipalityError("احفظ المواطن أولاً")
    if (!serviceId) throw new MunicipalityError("اختر الخدمة")
    const citizen = (await sql`SELECT * FROM mun_citizens WHERE id = ${citizenId}`)[0] as any
    if (!citizen) throw new MunicipalityError("المواطن غير موجود")
    const service = (await sql`SELECT * FROM mun_services WHERE id = ${serviceId}`)[0] as any
    if (!service || !service.is_active) throw new MunicipalityError("الخدمة غير موجودة أو معطلة")
    if (values.premise_id) {
      const premise = (await sql`SELECT 1 FROM mun_premises WHERE id = ${values.premise_id} AND citizen_id = ${citizenId}`)[0]
      if (!premise) throw new MunicipalityError("العقار لا يخص هذا المواطن")
      // اشتراك واحد فعّال لكل خدمة على نفس العقار (الشامل: «يوجد عداد لهذا المشترك من نفس النوع»)
      const same = (await sql`SELECT code FROM mun_subscriptions WHERE premise_id = ${values.premise_id} AND service_id = ${serviceId} AND status <> 'closed' LIMIT 1`)[0] as any
      if (same) throw new MunicipalityError(`لهذا العقار اشتراك ${service.name} فعّال برقم ${same.code}`)
    }
    const customer = await createSubscriberCustomer(citizen, service, input.code)
    // الخدمات بلا عداد تبدأ موصولة (تُفوتر من أول دورة)، والخدمات بعداد تنتظر تركيب العداد ووصل الخدمة
    const status: SubscriptionStatus = service.kind === "metered" ? "not_connected" : "connected"
    const row = (await sql`
      INSERT INTO mun_subscriptions (code, citizen_id, premise_id, service_id, category_id, customer_id, account_id, status, zone_id, route_order,
        collector_id, legacy_ref, avg_consumption, start_date, notes, insert_user)
      VALUES (${customer.code}, ${citizenId}, ${values.premise_id}, ${serviceId}, ${values.category_id}, ${customer.customerId}, ${customer.accountId}, ${status},
        ${values.zone_id ?? citizen.zone_id ?? null}, ${values.route_order}, ${values.collector_id}, ${values.legacy_ref}, ${values.avg_consumption},
        ${isoDate(input.start_date) || today()}, ${values.notes}, ${userId})
      RETURNING id
    `)[0] as any
    if (status === "connected") {
      await sql`INSERT INTO mun_events (subscription_id, kind, from_status, to_status, reason, insert_user) VALUES (${row.id}, 'connect', 'not_connected', 'connected', ${"اشتراك جديد"}, ${userId})`
    }
    return { id: Number(row.id), code: customer.code }
  })
}

// ------------------------------------------------------------------
// العدادات
// ------------------------------------------------------------------

export async function listMeters(filters: { search?: string; status?: string | null; serviceId?: number | null }) {
  await ensureMunicipalityTables()
  const pattern = filters.search?.trim() ? `%${filters.search.trim()}%` : null
  return sql`
    SELECT m.*, t.name AS type_name, t.digits, sv.id AS service_id, sv.name AS service_name,
      s.id AS subscription_id, s.code AS subscription_code, c.id AS citizen_id, c.name AS citizen_name, mi.installed_at
    FROM mun_meters m
    JOIN mun_meter_types t ON t.id = m.type_id
    JOIN mun_services sv ON sv.id = t.service_id
    LEFT JOIN mun_meter_installs mi ON mi.meter_id = m.id AND mi.removed_at IS NULL
    LEFT JOIN mun_subscriptions s ON s.id = mi.subscription_id
    LEFT JOIN mun_citizens c ON c.id = s.citizen_id
    WHERE (${pattern}::text IS NULL OR m.serial_no ILIKE ${pattern} OR m.chassis_no ILIKE ${pattern} OR s.code ILIKE ${pattern} OR c.name ILIKE ${pattern})
      AND (${filters.status ?? null}::text IS NULL OR m.status = ${filters.status ?? null})
      AND (${filters.serviceId ?? null}::int IS NULL OR sv.id = ${filters.serviceId ?? null})
    ORDER BY m.serial_no
    LIMIT 3000
  `
}

export async function loadMeterHistory(meterId: number) {
  return sql`
    SELECT mi.*, s.code AS subscription_code, c.name AS citizen_name
    FROM mun_meter_installs mi JOIN mun_subscriptions s ON s.id = mi.subscription_id JOIN mun_citizens c ON c.id = s.citizen_id
    WHERE mi.meter_id = ${meterId} ORDER BY mi.installed_at DESC, mi.id DESC
  `
}

export async function saveMeter(input: any) {
  await ensureMunicipalityTables()
  const id = idOrNull(input.id)
  const serial = text(input.serial_no, 50)
  const typeId = idOrNull(input.type_id)
  if (!serial) throw new MunicipalityError("أدخل رقم العداد")
  if (!typeId) throw new MunicipalityError("اختر نوع العداد")
  const type = (await sql`SELECT * FROM mun_meter_types WHERE id = ${typeId}`)[0] as any
  if (!type) throw new MunicipalityError("نوع العداد غير موجود")
  const used = (await sql`SELECT id FROM mun_meters WHERE serial_no = ${serial} AND id <> ${id || 0}`)[0]
  if (used) throw new MunicipalityError(`رقم العداد ${serial} مستخدم لعداد آخر`)
  const multiplier = Number(input.multiplier) || Number(type.multiplier) || 1
  if (multiplier <= 0) throw new MunicipalityError("معامل التكبير يجب أن يكون أكبر من صفر")
  const lastReading = Number(input.last_reading) || 0
  if (lastReading < 0) throw new MunicipalityError("القراءة لا يمكن أن تكون سالبة")
  if (String(Math.floor(lastReading)).length > Number(type.digits)) throw new MunicipalityError(`القراءة أكبر من عدد خانات العداد (${type.digits})`)
  if (id) {
    const current = (await sql`SELECT m.*, t.service_id FROM mun_meters m JOIN mun_meter_types t ON t.id = m.type_id WHERE m.id = ${id}`)[0] as any
    if (!current) throw new MunicipalityError("العداد غير موجود")
    if (current.status === "installed" && Number(current.service_id) !== Number(type.service_id)) throw new MunicipalityError("العداد مركّب — لا يمكن تغيير نوعه لخدمة أخرى")
    const hasHistory = (await sql`SELECT 1 FROM mun_meter_installs WHERE meter_id = ${id} LIMIT 1`)[0]
    await sql`
      UPDATE mun_meters SET serial_no = ${serial}, chassis_no = ${text(input.chassis_no, 50) || null}, type_id = ${typeId}, multiplier = ${multiplier},
        notes = ${text(input.notes, 1000) || null}
      WHERE id = ${id}
    `
    // القراءة الافتتاحية تُعدَّل فقط لعداد لم يُركَّب بعد — بعد التركيب تتبع القراءات والحركات
    if (!hasHistory) await sql`UPDATE mun_meters SET last_reading = ${lastReading} WHERE id = ${id}`
    return id
  }
  return Number(((await sql`
    INSERT INTO mun_meters (serial_no, chassis_no, type_id, multiplier, last_reading, notes)
    VALUES (${serial}, ${text(input.chassis_no, 50) || null}, ${typeId}, ${multiplier}, ${lastReading}, ${text(input.notes, 1000) || null}) RETURNING id
  `)[0] as any).id)
}

export async function setMeterStatus(meterId: number, status: MeterStatus) {
  const meter = (await sql`SELECT status FROM mun_meters WHERE id = ${meterId}`)[0] as any
  if (!meter) throw new MunicipalityError("العداد غير موجود")
  if (meter.status === "installed") throw new MunicipalityError("العداد مركّب على اشتراك — فكّه أولاً من شاشة المواطن")
  if (status === "installed") throw new MunicipalityError("يُركَّب العداد من حركات الاشتراك")
  await sql`UPDATE mun_meters SET status = ${status} WHERE id = ${meterId}`
}

export async function deleteMeter(meterId: number) {
  const history = (await sql`SELECT 1 FROM mun_meter_installs WHERE meter_id = ${meterId} LIMIT 1`)[0]
  if (history) throw new MunicipalityError("لهذا العداد تاريخ تركيب — اجعله «خارج الخدمة» بدل حذفه")
  await sql`DELETE FROM mun_meters WHERE id = ${meterId}`
}

// ------------------------------------------------------------------
// حركات الاشتراك: وصل، فصل، إيقاف، دفع مسبق، تركيب/فك/تبديل عداد، إغلاق
// ------------------------------------------------------------------

export type EventInput = {
  subscription_id: number
  kind: EventKind
  event_date?: string
  reason?: string
  fee?: number
  meter_id?: number | null // العداد الجديد (تركيب/تبديل)
  reading?: number | null // قراءة العداد الجديد عند التركيب
  old_reading?: number | null // القراءة الأخيرة للعداد المفكوك
  old_meter_damaged?: boolean
}

export async function addEvent(input: EventInput, userId: string) {
  await ensureMunicipalityTables()
  if (!EVENT_LABEL[input.kind]) throw new MunicipalityError("حركة غير معروفة")
  const fee = Number(input.fee) || 0
  if (fee < 0) throw new MunicipalityError("رسوم الحركة لا يمكن أن تكون سالبة")
  const eventDate = isoDate(input.event_date) || today()
  return withTenantTransaction(async () => {
    const sub = (await sql`
      SELECT s.*, sv.kind AS service_kind, sv.name AS service_name FROM mun_subscriptions s JOIN mun_services sv ON sv.id = s.service_id
      WHERE s.id = ${input.subscription_id} FOR UPDATE OF s
    `)[0] as any
    if (!sub) throw new MunicipalityError("الاشتراك غير موجود")
    if (sub.status === "closed") throw new MunicipalityError("الاشتراك مغلق")
    const reason = text(input.reason, 250) || null
    const current = (await sql`
      SELECT mi.*, m.serial_no, m.last_reading, t.digits FROM mun_meter_installs mi JOIN mun_meters m ON m.id = mi.meter_id JOIN mun_meter_types t ON t.id = m.type_id
      WHERE mi.subscription_id = ${sub.id} AND mi.removed_at IS NULL FOR UPDATE OF mi
    `)[0] as any
    const metered = sub.service_kind === "metered"
    let toStatus: SubscriptionStatus = sub.status
    let meterId: number | null = null
    let oldMeterId: number | null = null
    let reading: number | null = null
    let oldReading: number | null = null

    const removeCurrent = async () => {
      if (!current) throw new MunicipalityError("لا يوجد عداد مركّب على هذا الاشتراك")
      oldMeterId = Number(current.meter_id)
      oldReading = input.old_reading == null || (input.old_reading as any) === "" ? Number(current.last_reading) : Number(input.old_reading)
      if (!Number.isFinite(oldReading) || oldReading < 0) throw new MunicipalityError("أدخل القراءة الأخيرة للعداد المفكوك")
      if (oldReading < Number(current.last_reading)) throw new MunicipalityError(`القراءة الأخيرة (${oldReading}) أقل من آخر قراءة مسجلة للعداد (${Number(current.last_reading)})`)
      if (eventDate < String(current.installed_at).slice(0, 10)) throw new MunicipalityError("تاريخ الفك قبل تاريخ تركيب العداد")
      await sql`UPDATE mun_meter_installs SET removed_at = ${eventDate}, remove_reading = ${oldReading}, remove_reason = ${reason} WHERE id = ${current.id}`
      await sql`UPDATE mun_meters SET status = ${input.old_meter_damaged ? "damaged" : "stock"}, last_reading = ${oldReading} WHERE id = ${oldMeterId}`
    }
    const installNew = async () => {
      const newId = idOrNull(input.meter_id)
      if (!newId) throw new MunicipalityError("اختر العداد الجديد")
      const meter = (await sql`
        SELECT m.*, t.service_id, t.digits, t.is_prepaid FROM mun_meters m JOIN mun_meter_types t ON t.id = m.type_id WHERE m.id = ${newId} FOR UPDATE OF m
      `)[0] as any
      if (!meter) throw new MunicipalityError("العداد غير موجود")
      if (Number(meter.service_id) !== Number(sub.service_id)) throw new MunicipalityError(`العداد ${meter.serial_no} ليس لخدمة ${sub.service_name}`)
      // الشامل: «لا يمكن إعطاء مشترك جديد عداد تالف»
      if (meter.status === "damaged") throw new MunicipalityError(`العداد ${meter.serial_no} تالف — لا يمكن تركيبه`)
      if (meter.status !== "stock") throw new MunicipalityError(`العداد ${meter.serial_no} غير متاح (${METER_STATUS_LABEL[meter.status as MeterStatus] || meter.status})`)
      reading = input.reading == null || (input.reading as any) === "" ? Number(meter.last_reading) : Number(input.reading)
      if (!Number.isFinite(reading) || reading < 0) throw new MunicipalityError("أدخل قراءة تركيب العداد الجديد")
      if (String(Math.floor(reading)).length > Number(meter.digits)) throw new MunicipalityError(`قراءة التركيب أكبر من عدد خانات العداد (${meter.digits})`)
      await sql`INSERT INTO mun_meter_installs (meter_id, subscription_id, installed_at, install_reading) VALUES (${newId}, ${sub.id}, ${eventDate}, ${reading})`
      await sql`UPDATE mun_meters SET status = 'installed', last_reading = ${reading} WHERE id = ${newId}`
      meterId = newId
      if (meter.is_prepaid && sub.status === "connected") toStatus = "prepaid"
    }

    switch (input.kind) {
      case "install_meter":
        if (!metered) throw new MunicipalityError("هذه الخدمة بلا عداد")
        if (current) throw new MunicipalityError(`على الاشتراك عداد مركّب (${current.serial_no}) — استخدم «تبديل عداد»`)
        await installNew()
        break
      case "remove_meter":
        if (!["disconnected", "stopped", "not_connected"].includes(sub.status)) throw new MunicipalityError("افصل الخدمة أو أوقف الاشتراك قبل فك العداد")
        await removeCurrent()
        break
      case "change_meter":
        if (!metered) throw new MunicipalityError("هذه الخدمة بلا عداد")
        await removeCurrent()
        await installNew()
        break
      case "connect":
        if (metered && !current) throw new MunicipalityError("ركّب عداداً على الاشتراك قبل وصل الخدمة")
        break
      case "close":
        if (current) throw new MunicipalityError("فك العداد قبل إغلاق الاشتراك")
        break
      case "prepaid":
        if (!metered) throw new MunicipalityError("الدفع المسبق للخدمات بعداد فقط")
        break
    }
    const allowed = EVENT_FROM[input.kind]
    if (allowed && !allowed.includes(sub.status)) {
      throw new MunicipalityError(`لا يمكن «${EVENT_LABEL[input.kind]}» والاشتراك ${SUBSCRIPTION_STATUS_LABEL[sub.status as SubscriptionStatus] || sub.status}`)
    }
    if (EVENT_TO[input.kind]) toStatus = EVENT_TO[input.kind]!
    await sql`UPDATE mun_subscriptions SET status = ${toStatus}, updated_at = NOW() WHERE id = ${sub.id}`
    if (toStatus === "closed") await sql`UPDATE mun_subscriptions SET end_date = ${eventDate} WHERE id = ${sub.id}`
    const event = (await sql`
      INSERT INTO mun_events (subscription_id, kind, event_date, from_status, to_status, meter_id, old_meter_id, reading, old_reading, fee, reason, insert_user)
      VALUES (${sub.id}, ${input.kind}, ${eventDate}, ${sub.status}, ${toStatus}, ${meterId}, ${oldMeterId}, ${reading}, ${oldReading}, ${fee}, ${reason}, ${userId})
      RETURNING id
    `)[0] as any
    return { id: Number(event.id), status: toStatus }
  })
}

// ------------------------------------------------------------------
// استيراد المشتركين والعدادات من Excel (أعمدة الشامل CountersFomExcel + بيانات المواطن)
// ------------------------------------------------------------------

export type ImportRow = Record<string, unknown>
export const IMPORT_COLUMNS = [
  { key: "national_id", label: "رقم الهوية" },
  { key: "citizen_name", label: "اسم المواطن" },
  { key: "phone", label: "الهاتف" },
  { key: "service_code", label: "رمز الخدمة" },
  { key: "category", label: "الفئة" },
  { key: "town", label: "البلدة" },
  { key: "neighbourhood", label: "الحي" },
  { key: "route_order", label: "ترتيب القراءة" },
  { key: "subscription_code", label: "رقم الاشتراك" },
  { key: "legacy_ref", label: "رقم الاشتراك حسب السجلات" },
  { key: "meter_serial", label: "رقم العداد" },
  { key: "meter_type", label: "نوع العداد" },
  { key: "chassis_no", label: "رقم الشصي" },
  { key: "reading", label: "القراءة الحالية" },
  { key: "installed_at", label: "تاريخ التركيب" },
  { key: "avg_consumption", label: "معدل الاستهلاك" },
] as const

export async function importSubscriptions(rows: ImportRow[], userId: string) {
  await ensureMunicipalityTables()
  if (!rows.length) throw new MunicipalityError("الملف لا يحتوي أسطراً")
  if (rows.length > 5000) throw new MunicipalityError("الحد الأقصى 5000 سطر في الملف الواحد")
  const setup = await loadSetup()
  const services = new Map((setup.services as any[]).map((s) => [String(s.code).toUpperCase(), s]))
  const servicesByName = new Map((setup.services as any[]).map((s) => [String(s.name).trim(), s]))
  const categories = new Map((setup.categories as any[]).map((c) => [String(c.name).trim(), c]))
  const results: { row: number; ok: boolean; message: string }[] = []
  let created = 0
  for (const [index, raw] of rows.entries()) {
    const rowNo = index + 2
    const get = (key: string) => text((raw as any)[key], 150)
    try {
      await withTenantTransaction(async () => {
        const serviceKey = get("service_code")
        const service = services.get(serviceKey.toUpperCase()) || servicesByName.get(serviceKey)
        if (!service) throw new MunicipalityError(`الخدمة «${serviceKey}» غير معرّفة`)
        const category = categories.get(get("category"))
        if (!category) throw new MunicipalityError(`الفئة «${get("category")}» غير معرّفة`)
        const nationalId = normalizeCustomerIdNumber(get("national_id"))
        const citizenName = get("citizen_name")
        if (!citizenName) throw new MunicipalityError("اسم المواطن فارغ")
        let zoneId: number | null = null
        if (get("town")) {
          const zone = (await sql`SELECT id FROM mun_zones WHERE town = ${get("town")} AND COALESCE(neighbourhood, '') = ${get("neighbourhood")} LIMIT 1`)[0] as any
          zoneId = zone ? Number(zone.id) : await saveZone({ town: get("town"), neighbourhood: get("neighbourhood") })
        }
        let citizen = nationalId ? ((await sql`SELECT * FROM mun_citizens WHERE national_id = ${nationalId}`)[0] as any) : null
        if (!citizen) citizen = (await sql`SELECT * FROM mun_citizens WHERE national_id IS NULL AND name = ${citizenName} LIMIT 1`)[0] as any
        if (!citizen) {
          const saved = await saveCitizen({ kind: nationalId ? "person" : "institution", national_id: nationalId, name: citizenName, phone: get("phone"), zone_id: zoneId }, userId)
          citizen = (await sql`SELECT * FROM mun_citizens WHERE id = ${saved.id}`)[0]
        }
        const legacy = get("legacy_ref")
        if (legacy) {
          const dup = (await sql`SELECT code FROM mun_subscriptions WHERE legacy_ref = ${legacy} AND service_id = ${service.id} LIMIT 1`)[0] as any
          if (dup) throw new MunicipalityError(`الاشتراك حسب السجلات ${legacy} مستورد مسبقاً برقم ${dup.code}`)
        }
        const customer = await createSubscriberCustomer(citizen, service, get("subscription_code") || undefined, { legacy: true })
        const routeOrder = get("route_order") ? Math.round(Number(get("route_order"))) : null
        const sub = (await sql`
          INSERT INTO mun_subscriptions (code, citizen_id, service_id, category_id, customer_id, account_id, status, zone_id, route_order, legacy_ref, avg_consumption, insert_user)
          VALUES (${customer.code}, ${citizen.id}, ${service.id}, ${category.id}, ${customer.customerId}, ${customer.accountId},
            ${service.kind === "metered" ? "not_connected" : "connected"}, ${zoneId ?? citizen.zone_id ?? null}, ${Number.isFinite(routeOrder as number) ? routeOrder : null},
            ${legacy || null}, ${numOrNull(get("avg_consumption"))}, ${userId})
          RETURNING id
        `)[0] as any
        const serial = get("meter_serial")
        if (serial && service.kind === "metered") {
          let meter = (await sql`SELECT * FROM mun_meters WHERE serial_no = ${serial}`)[0] as any
          if (!meter) {
            const typeName = get("meter_type")
            const type = (typeName
              ? (await sql`SELECT * FROM mun_meter_types WHERE service_id = ${service.id} AND name = ${typeName} LIMIT 1`)[0]
              : (await sql`SELECT * FROM mun_meter_types WHERE service_id = ${service.id} AND is_active ORDER BY id LIMIT 1`)[0]) as any
            if (!type) throw new MunicipalityError(`لا يوجد نوع عداد «${typeName || service.name}» — عرّفه في الإعدادات`)
            const meterId = await saveMeter({ serial_no: serial, type_id: type.id, chassis_no: get("chassis_no"), last_reading: Number(get("reading")) || 0 })
            meter = { id: meterId }
          }
          await addEvent({ subscription_id: Number(sub.id), kind: "install_meter", meter_id: Number(meter.id), reading: numOrNull(get("reading")), event_date: isoDate(get("installed_at")) || today(), reason: "استيراد من Excel" }, userId)
          await addEvent({ subscription_id: Number(sub.id), kind: "connect", event_date: isoDate(get("installed_at")) || today(), reason: "استيراد من Excel" }, userId)
        } else if (service.kind !== "metered") {
          await sql`INSERT INTO mun_events (subscription_id, kind, from_status, to_status, reason, insert_user) VALUES (${sub.id}, 'connect', 'not_connected', 'connected', ${"استيراد من Excel"}, ${userId})`
        }
        created += 1
        results.push({ row: rowNo, ok: true, message: `${citizen.name} — ${service.name} ${customer.code}` })
      })
    } catch (error) {
      results.push({ row: rowNo, ok: false, message: error instanceof Error ? error.message : String(error) })
    }
  }
  return { created, failed: results.filter((r) => !r.ok).length, results }
}
