import { ensureVoucherPrefixDefaults } from "@/lib/voucher-prefix-defaults"
import { type NextRequest, NextResponse } from "next/server"
import sql, { memoInTransaction, resolveCurrentDbName } from "@/lib/database"
import { ensureWorkingPeriodGuard } from "@/lib/working-period"
import { runSchemaOnce } from "@/lib/schema-once"
import { validateLeafAccounts } from "@/lib/leaf-accounts"
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function serializeSettingValue(value: unknown): string | null {
  if (value === null || value === undefined) return null
  // PostgreSQL يرفض الحرف NUL (\u0000) في النصوص — يصل أحياناً من نص ملصوق ⇐ كان الحفظ يفشل بخطأ 500
  if (typeof value === "string") return value.replace(/\u0000/g, "")
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return JSON.stringify(value).replace(/\\u0000/g, "")
}

function deserializeSettingValue(value: unknown): unknown {
  if (value === null || value === undefined) return null

  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return ""

    if (trimmed === "true") return true
    if (trimmed === "false") return false

    if (/^-?\d+$/.test(trimmed)) {
      return Number.parseInt(trimmed, 10)
    }

    try {
      const parsed = JSON.parse(trimmed)
      return parsed
    } catch {
      return trimmed
    }
  }

  return value
}

function pickValue(data: Record<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    if (alias in data && data[alias] !== undefined) {
      return data[alias]
    }
  }
  return undefined
}

function normalizePayload(data: unknown): Record<string, unknown> {
  if (isObject(data) && isObject(data.settings)) {
    data = data.settings
  }

  if (!isObject(data)) {
    return {}
  }

  const payload = data as Record<string, unknown>
  const entries = Object.entries(payload)
  const normalized: Record<string, unknown> = {}

  const aliasMap: Record<string, string[]> = {
    company_name: ["company_name", "companyName"],
    company_name_en: ["company_name_en", "companyNameEn"],
    company_address: ["company_address", "companyAddress", "address"],
    company_phone: ["company_phone", "companyPhone", "phone"],
    company_email: ["company_email", "companyEmail", "email"],
    company_website: ["company_website", "companyWebsite", "website"],
    company_logo: ["company_logo", "companyLogo"],
    tax_number: ["tax_number", "taxNumber"],
    commercial_register: ["commercial_register", "commercialRegister"],
    default_currency: ["default_currency", "defaultCurrency"],
    invoice_prefix: ["invoice_prefix", "invoicePrefix"],
    order_prefix: ["order_prefix", "orderPrefix"],
    purchase_prefix: ["purchase_prefix", "purchasePrefix"],
    receipt_prefix: ["receipt_prefix", "receiptPrefix"],
    payment_prefix: ["payment_prefix", "paymentPrefix"],
    credit_note_prefix: ["credit_note_prefix", "creditNotePrefix"],
    debit_note_prefix: ["debit_note_prefix", "debitNotePrefix"],
    customer_prefix: ["customer_prefix", "customerPrefix"],
    salesman_prefix: ["salesman_prefix", "salesmanPrefix"],
    employee_prefix: ["employee_prefix", "employeePrefix"],
    supplier_prefix: ["supplier_prefix", "supplierPrefix"],
    item_group_prefix: ["item_group_prefix", "itemGroupPrefix"],
    invoice_start: ["invoice_start", "invoiceStart"],
    order_start: ["order_start", "orderStart"],
    purchase_start: ["purchase_start", "purchaseStart"],
    receipt_start: ["receipt_start", "receiptStart"],
    payment_start: ["payment_start", "paymentStart"],
    credit_note_start: ["credit_note_start", "creditNoteStart"],
    debit_note_start: ["debit_note_start", "debitNoteStart"],
    customer_start: ["customer_start", "customerStart"],
    salesman_start: ["salesman_start", "salesmanStart"],
    employee_start: ["employee_start", "employeeStart"],
    supplier_start: ["supplier_start", "supplierStart"],
    item_group_start: ["item_group_start", "itemGroupStart"],
    item_start: ["item_start", "itemStart"],
    fiscal_year_start: ["fiscal_year_start", "fiscalYearStart"],
    numbering_system: ["numbering_system", "numberingSystem"],
    language: ["language"],
    timezone: ["timezone"],
    date_format: ["date_format", "dateFormat"],
    time_format: ["time_format", "timeFormat"],
    working_days: ["working_days", "workingDays"],
    working_hours: ["working_hours", "workingHours"],
    session_timeout: ["session_timeout", "sessionTimeout"],
    password_policy: ["password_policy", "passwordPolicy"],
    two_factor_auth: ["two_factor_auth", "twoFactorAuth"],
    audit_log: ["audit_log", "auditLog"],
    default_printer: ["default_printer", "defaultPrinter"],
    paper_size: ["paper_size", "paperSize"],
    print_logo: ["print_logo", "printLogo"],
    print_footer: ["print_footer", "printFooter"],
    auto_numbering: ["auto_numbering", "autoNumbering"],
    default_customer_parent_account: ["default_customer_parent_account", "customerParentAccount"],
    default_customer_credit_account: ["default_customer_credit_account", "customerCreditAccount"],
    default_sales_tax_account: ["default_sales_tax_account", "salesTaxAccount"],
    default_currency_transfer_account: ["default_currency_transfer_account", "currencyTransferAccount"],
    default_earned_discount_account: ["default_earned_discount_account", "earnedDiscountAccount"],
    default_exchange_gain_loss_account: ["default_exchange_gain_loss_account", "exchangeGainLossAccount"],
    default_salesman_parent_account: ["default_salesman_parent_account", "salesmanParentAccount"],
    default_supplier_parent_account: ["default_supplier_parent_account", "supplierParentAccount"],
    default_customer_subscription_account: ["default_customer_subscription_account", "customerSubscriptionAccount"],
    default_purchase_tax_account: ["default_purchase_tax_account", "purchaseTaxAccount"],
    default_new_employee_account: ["default_new_employee_account", "newEmployeeAccount"],
    default_allowed_discount_account: ["default_allowed_discount_account", "allowedDiscountAccount"],
  }

  for (const [key, aliases] of Object.entries(aliasMap)) {
    const value = pickValue(payload, aliases)
    if (value !== undefined) {
      normalized[key] = value
    }
  }

  for (const [key, value] of entries) {
    if (!(key in aliasMap) && value !== undefined) {
      normalized[key] = value
    }
  }

  return normalized
}

async function ensureSettingsTable(): Promise<void> { return runSchemaOnce("app/api/settings/system/route.ts#ensureSettingsTable", async () => {
  if (!sql) return

  // Create a minimal key/value table if it doesn't exist. Many installations
  // previously used a simple integer id PK with description/value columns.
  // We avoid throwing on ALTER failures so older schemas remain usable.
  const execSafe = async (q: any) => {
    try {
      await q
    } catch (err) {
      console.warn("[v0] Non-fatal schema change failed:", err instanceof Error ? err.message : String(err))
    }
  }

  await execSafe(sql`
    CREATE TABLE IF NOT EXISTS system_settings (
      id VARCHAR(100) PRIMARY KEY,
      description TEXT,
      value TEXT
    )
  `)

  // Many databases contain id as integer; attempts to ALTER may fail with
  // insufficient privileges — ignore those errors and proceed.
  // PostgreSQL won't change an IDENTITY column to varchar. Remove its generation
  // metadata/default first, then perform the legacy key/value schema conversion.
  await execSafe(sql`ALTER TABLE system_settings ALTER COLUMN id DROP IDENTITY IF EXISTS`)
  await execSafe(sql`ALTER TABLE system_settings ALTER COLUMN id DROP DEFAULT`)
  await execSafe(sql`ALTER TABLE system_settings ALTER COLUMN id TYPE VARCHAR(100) USING id::TEXT`)
  await execSafe(sql`ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS description TEXT`)
  await execSafe(sql`ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS value TEXT`)

  const dropColumns = [
    "organization_id",
    "company_name",
    "company_name_en",
    "company_email",
    "company_phone",
    "company_address",
    "company_website",
    "tax_number",
    "commercial_register",
    "default_currency",
    "language",
    "timezone",
    "date_format",
    "time_format",
    "fiscal_year_start",
    "auto_numbering",
    "numbering_system",
    "invoice_prefix",
    "invoice_start",
    "order_prefix",
    "order_start",
    "purchase_prefix",
    "purchase_start",
    "customer_prefix",
    "salesman_prefix",
    "customer_start",
    "salesman_start",
    "employee_prefix",
    "employee_start",
    "supplier_prefix",
    "supplier_start",
    "item_prefix",
    "item_start",
    "item_group_prefix",
    "item_group_start",
    "default_customer_parent_account",
    "default_customer_credit_account",
    "default_sales_tax_account",
    "default_currency_transfer_account",
    "default_earned_discount_account",
    "default_exchange_gain_loss_account",
    "default_salesman_parent_account",
    "default_supplier_parent_account",
    "default_customer_subscription_account",
    "default_purchase_tax_account",
    "default_new_employee_account",
    "default_allowed_discount_account",
    "paper_size",
    "print_logo",
    "print_footer",
    "default_printer",
    "working_days",
    "working_hours",
    "session_timeout",
    "two_factor_auth",
    "password_policy",
    "audit_log",
    "account_prefix",
    "account_start",
    "created_at",
    "updated_at",
  ]

  // كل الأعمدة القديمة بأمر واحد بدل ~60 أمراً متتالياً (القائمة ثابتة أعلاه فبناء النص مباشرة آمن —
  // أسماء الأعمدة لا يمكن تمريرها كمعاملات)
  await execSafe(sql([`ALTER TABLE system_settings ${dropColumns.map((col) => `DROP COLUMN IF EXISTS "${col}"`).join(", ")}`] as any))
}) }

// داخل معاملة (حفظ فاتورة الكاشير مثلاً) تُقرأ الإعدادات مرة واحدة (memoInTransaction في lib/database.ts)؛
// نسخة منفصلة لكل مستدعٍ حتى لا يؤثر تعديل أحدهم على الآخر.
export async function loadStoredSettings(): Promise<Record<string, unknown>> {
  return { ...(await memoInTransaction("system-settings", loadStoredSettingsFromDb)) }
}

// نوع عمود id (جداول قديمة برقم صحيح) — يُفحص مرة لكل قاعدة شركة بدل استعلام information_schema مع كل قراءة وحفظ
const idTypeByDb = new Map<string, Promise<boolean>>()
async function settingsIdIsInteger(): Promise<boolean> {
  const dbName = await resolveCurrentDbName()
  let pending = idTypeByDb.get(dbName)
  if (!pending) {
    pending = (async () => {
      try {
        const info = await sql`
          SELECT data_type FROM information_schema.columns
          WHERE table_name = 'system_settings' AND column_name = 'id' LIMIT 1
        `
        const dt = info?.[0]?.data_type
        return typeof dt === "string" && /int/i.test(dt)
      } catch {
        return false
      }
    })()
    idTypeByDb.set(dbName, pending)
  }
  return pending
}

async function loadStoredSettingsFromDb(): Promise<Record<string, unknown>> {
  if (!sql) return {}

  await ensureSettingsTable()

  // نفس مفتاح lib/system-settings.ts#getSystemSettings: داخل معاملة الحفظ يُقرأ الجدول مرة واحدة للمسارين
  const rows = await memoInTransaction("system-settings-rows", () => sql`
    SELECT id, description, value
    FROM system_settings
    ORDER BY id ASC
  ` as Promise<any[]>)

  const settings: Record<string, unknown> = {}

  // Detect if the existing table uses an integer id PK (legacy). If so,
  // prefer the `description` column as the settings key.
  const idIsInteger = await settingsIdIsInteger()

  for (const row of rows) {
    const key = idIsInteger ? row.description ?? String(row.id) : row.id ?? row.description
    if (!key) continue
    settings[String(key)] = deserializeSettingValue(row.value)
  }

  return settings
}

export async function saveSettingsPayload(payload: Record<string, unknown>, stored?: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!sql) return {}

  await ensureSettingsTable()

  // If the table has an integer `id` PK (legacy), store settings by
  // `description`/`value`. Otherwise use `id` as the key.
  const idIsInteger = await settingsIdIsInteger()

  // فقط المفاتيح التي تغيّرت عن المحفوظ (مقارنة بالقيمة المخزنة نصاً)، ثم إدراج/تحديث جماعي باستعلام واحد —
  // كان كل مفتاح (مئات المفاتيح) يُحفظ باستعلام منفصل متتالٍ فيستغرق الحفظ ثوانٍ مع قاعدة بعيدة.
  const changed = Object.entries(payload).filter(([key, value]) => key.length <= 100 && (!stored || !(key in stored)
    || serializeSettingValue(value) !== serializeSettingValue(stored[key])))
  if (!changed.length) return stored ? { ...stored } : loadStoredSettings()

  if (!idIsInteger) {
    const keys = changed.map(([key]) => key)
    const values = changed.map(([, value]) => serializeSettingValue(value))
    try {
      await sql`
        INSERT INTO system_settings (id, description, value)
        SELECT k, k, v FROM unnest(${keys}::text[], ${values}::text[]) AS t(k, v)
        ON CONFLICT (id) DO UPDATE SET
          description = EXCLUDED.description,
          value = EXCLUDED.value
      `
    } catch (bulkError) {
      // فشل الحفظ الجماعي ⇐ مفتاحاً مفتاحاً: يُحفظ كل ما يمكن، ويُذكر الإعداد الذي فشل وسببه (بدل «خطأ 500» بلا تفاصيل)
      console.error("[settings/system] bulk save failed, retrying per key", bulkError)
      const failed: string[] = []
      for (let index = 0; index < keys.length; index += 1) {
        try {
          await sql`
            INSERT INTO system_settings (id, description, value) VALUES (${keys[index]}, ${keys[index]}, ${values[index]})
            ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description, value = EXCLUDED.value
          `
        } catch (keyError) {
          failed.push(`${keys[index]}: ${keyError instanceof Error ? keyError.message : String(keyError)}`)
        }
      }
      if (failed.length) throw new Error(`تعذر حفظ ${failed.length} إعداد: ${failed.slice(0, 5).join(" | ")}`)
    }
    return loadStoredSettings()
  }

  for (const [key, value] of changed) {
    const serializedValue = serializeSettingValue(value)
      const updated = await sql`
        UPDATE system_settings
        SET value = ${serializedValue}
        WHERE description = ${key}
        RETURNING id
      `
      if (updated.length === 0) {
        await sql`
          INSERT INTO system_settings (description, value)
          VALUES (${key}, ${serializedValue})
        `
      }
  }

  return loadStoredSettings()
}

export async function GET() {
  try {
    await ensureVoucherPrefixDefaults()
    const settings = await loadStoredSettings()
    // يُثبَّت فحص فترة العمل (سنة/أشهر العمل) على سندات هذه الشركة — مرة لكل قاعدة لكل تشغيل للخادم.
    // لا يُفشِل قراءة الإعدادات إن تعذّر (صلاحيات قاعدة محدودة مثلاً).
    await ensureWorkingPeriodGuard().catch((error) => console.error("Failed to install working period guard:", error))
    return NextResponse.json(settings)
  } catch (error) {
    console.error("Database query error:", error)
    return NextResponse.json({ error: "Failed to fetch system settings" }, { status: 500 })
  }
}

const PARENT_ACCOUNT_SETTING_KEYS = new Set([
  "default_customer_parent_account", "default_customer_credit_account", "default_salesman_parent_account",
  "default_supplier_parent_account", "default_customer_subscription_account", "default_new_employee_account",
])

export async function PUT(request: NextRequest) {
  try {
    const data = await request.json()
    const payload = normalizePayload(data)
    // الحسابات الافتراضية يجب أن تكون فرعية — عدا حقول "حساب الأب" (عملاء/موردين/مندوبين/مشتركين/موظفين/اعتمادات).
    // يُفحص فقط ما تغيّر عن المحفوظ: حساب محفوظ أصبح رئيسياً لاحقاً لا يمنع حفظ بقية الإعدادات.
    const storedSettings = await loadStoredSettings().catch(() => ({} as Record<string, unknown>))
    const leafAccountIds = Object.entries(payload)
      .filter(([key, value]) => /^default_\w*account(_id)?$/.test(key) && !PARENT_ACCOUNT_SETTING_KEYS.has(key)
        && (Number(value) || 0) !== (Number(storedSettings[key]) || 0))
      .map(([, value]) => value)
    const leafAccountsError = await validateLeafAccounts(leafAccountIds, "الحسابات الافتراضية")
    if (leafAccountsError) return NextResponse.json({ error: leafAccountsError }, { status: 400 })
    // ملاحظة السند الإجبارية: طول الملاحظة يجب أن يكون أكبر من صفر لكل نوع سند مفعّل
    if (Array.isArray(payload.voucher_note_rules)) {
      const invalid = (payload.voucher_note_rules as any[]).some((rule) => rule?.required && !(Number(rule?.min_length) > 0))
      if (invalid) return NextResponse.json({ error: "طول ملاحظة السند يجب أن يكون أكبر من صفر لكل نوع سند جُعلت ملاحظته اجبارية" }, { status: 400 })
    }
    const saved = await saveSettingsPayload(payload, storedSettings)
    await ensureWorkingPeriodGuard().catch((error) => console.error("Failed to install working period guard:", error))
    return NextResponse.json(saved)
  } catch (error) {
    console.error("Database update error:", error)
    return NextResponse.json(
      {
        error: "تعذر حفظ إعدادات النظام",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
