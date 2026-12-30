import type { PoolClient } from "pg"
import { getTenantPool, withTenantDb } from "@/lib/database"

/**
 * تحويل الشركة التجريبية إلى شركة فارغة للعمل الحقيقي، داخل قاعدتها نفسها وفي معاملة واحدة (كلها أو لا شيء).
 * تبقى الجداول المذكورة هنا فقط (الإعدادات والمستخدمون والتعريفات)؛ كل جدول آخر، حتى المضاف مستقبلاً، يُفرَّغ، فلا
 * تتسرب حركة تجريبية إلى حسابات حقيقية لأن أحداً نسي ذكر جدولها.
 */
const KEEP = new Set(`
  _prisma_migrations schema_migrations spatial_ref_sys app_schema_state permission_migrations permission_sync_state catalog_stamp_tbl demo_state
  access_category access_list voucher_types_tbl voucher_types voucher_status_tbl voucher_journal_type_tbl voucher_journal_type_caption_tbl
  cheque_status_tbl cheque_book_status_tbl cheques_type_tbl credit_card_main_types_tbl credit_card_commission_types_tbl
  balance_sheet_assets_items balance_sheet_liabilities_items income_statement_items payment_classifications_tbl payment_methods measurment_types_tbl
  aging_periods_tbl order_workflow_status system_settings onboarding_assistant_state virtual_cash_bank_accounts
  user_settings users user_access user_branches user_branch_permissions user_account_restrictions user_favorites user_theme_preferences user_role_assignments
  users_currencies_default_account_tbl warehouse_user_denials job_roles role_permissions role_branch_permissions custom_roles reminders_tbl
  branches departments warehouses warehouse_costcenters_tbl pricecategory currency currencies exchange_rates units cities cars drivers cost_centers tax_classifications
  account_tbl accounts account_branches account_classifications account_classifications_tbl account_costcenters_tbl account_stop_transactions_tbl
  customers suppliers customer_branches customer_users customer_categories supplier_categories salesmen salesman_targets
  banks bank_accounts credit_cards_types_tbl credit_card_type_holidays_tbl voucher_books_tbl voucher_book_user_permissions_tbl
  products product_alternatives product_atrributes_values_tbl product_branches product_brands_tbl product_categories product_costcenters_tbl
  product_manufacturing_components product_numbers product_prices product_related_items product_stock product_unit_barcodes product_units product_warehouses
  item_groups item_categories attributes_tbl attribute_values_tbl brands
  pos_points_tbl pos_point_users_tbl restaurant_locations_tbl restaurant_tables_tbl restaurant_location_users_tbl production_work_centers_tbl
  fa_categories_tbl fa_locations_tbl fa_books_tbl fuel_stations_tbl fuel_station_items_tbl fuel_counters_tbl fuel_customer_cars_tbl
  employees_tbl employee_jobs_tbl employee_salary_items_tbl employee_shift_assignments_tbl employee_tax_exemptions_tbl salary_items_tbl
  shift_definitions_tbl official_holidays_tbl tax_laws_tbl tax_law_brackets_tbl tax_exemptions_tbl attendance_devices_tbl attendance_device_symbols_tbl attendance_device_registry
  task_sections task_section_users task_branches task_workflows task_workflow_steps task_workflow_transitions
  order_checklist_fields crm_lookups crm_stages sms_doc_config_tbl whatsapp_gateway_tbl
`.trim().split(/\s+/))
const KEEP_PATTERN = /_(settings|templates|rules|types)(_tbl)?$/
/** تطابق النمط لكنها بيانات أصناف أو عملاء */
const NEVER_KEEP = new Set(["customer_product_templates_tbl"])
/** وضع «بلا أصناف»: تُفرَّغ أيضاً */
const isItemTable = (table: string) => /^product(s$|_)/.test(table) || ["item_groups", "item_categories", "attributes_tbl", "attribute_values_tbl", "brands", "brand_types", "fuel_station_items_tbl", "reorder_rules"].includes(table)
/** وحدات تُفعَّل من إدارة النظام ولها جداول أساس خاصة: لا تُفرَّغ تلقائياً */
const MODULE_TABLE = /^(hos|mun|alu|aid)_/

export class DemoConversionError extends Error {}
export type DemoConversion = { already: boolean; users: number; removedParties: number; keptParties: number }

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`

async function convert(client: PoolClient, keepItems: boolean): Promise<DemoConversion> {
  const rows = async (text: string, params: unknown[] = []) => (await client.query(text, params)).rows as any[]
  const run = async (text: string, params: unknown[] = []) => (await client.query(text, params)).rowCount || 0
  const activeUsers = async () => Number((await rows(`SELECT COUNT(*)::int AS n FROM user_settings WHERE COALESCE(is_active, true) = true`))[0].n)

  // الجداول تُقفل حصرياً: شاشة مفتوحة تحفظ الآن تنهي حفظها أولاً، وإلا تتوقف العملية بلا أي حذف
  await run(`SET LOCAL lock_timeout = '15s'`)
  const [table] = await rows(`SELECT to_regclass('public.demo_state') AS name`)
  if (!table?.name) throw new DemoConversionError("هذه الشركة ليست شركة ببيانات تجريبية")
  await run(`ALTER TABLE demo_state ADD COLUMN IF NOT EXISTS converted_at TIMESTAMPTZ`)
  const [state] = await rows(`SELECT company_name, converted_at, NOT completed AND running_at > NOW() - INTERVAL '3 minutes' AS filling FROM demo_state WHERE id = 1 FOR UPDATE`)
  if (!state) throw new DemoConversionError("هذه الشركة ليست شركة ببيانات تجريبية")
  // أُفرغت سابقاً ولم تُحدَّث لوحة الإدارة: ما أُدخل بعدها حقيقي ولا يُمس
  if (state.converted_at) return { already: true, users: await activeUsers(), removedParties: 0, keptParties: 0 }
  if (state.filling) throw new DemoConversionError("البيانات التجريبية تُضاف الآن، انتظر حتى تكتمل ثم أعد المحاولة")

  const tables = (await rows(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).map((row) => String(row.table_name))
  const kept = new Set(tables.filter((name) => (KEEP.has(name) || KEEP_PATTERN.test(name)) && !NEVER_KEEP.has(name) && (keepItems || !isItemTable(name))))
  const cleared = tables.filter((name) => !kept.has(name))
  for (const name of tables.filter((item) => MODULE_TABLE.test(item))) {
    if ((await rows(`SELECT 1 FROM ${quote(name)} LIMIT 1`)).length) throw new DemoConversionError("في هذه الشركة وحدة إضافية مفعّلة، تواصل مع إدارة النظام لتحويلها")
  }

  const foreignKeys = await rows(`
    SELECT c.conname AS name, child.relname AS child, parent.relname AS parent, a.attname AS column, pa.attname AS parent_column, a.attnotnull AS required, pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    JOIN pg_class child ON child.oid = c.conrelid JOIN pg_class parent ON parent.oid = c.confrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`)
  // TRUNCATE يرفض جدولاً يشير إليه جدول باقٍ: يُفك القيد ثم يُعاد، وإعادته تتحقق أن لا مرجع معلّقاً بقي
  const crossing = foreignKeys.filter((key) => kept.has(key.child) && !kept.has(key.parent))
  for (const key of crossing) {
    await run(`ALTER TABLE ${quote(key.child)} DROP CONSTRAINT ${quote(key.name)}`)
    await run(key.required ? `DELETE FROM ${quote(key.child)}` : `UPDATE ${quote(key.child)} SET ${quote(key.column)} = NULL WHERE ${quote(key.column)} IS NOT NULL`)
  }
  await run(`TRUNCATE TABLE ${cleared.map(quote).join(", ")} RESTART IDENTITY`)
  for (const key of crossing) await run(`ALTER TABLE ${quote(key.child)} ADD CONSTRAINT ${quote(key.name)} ${key.definition}`)

  const columns = (await rows(`SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public'`)).filter((column) => kept.has(column.table_name))
  const has = (name: string, column: string) => columns.some((item) => item.table_name === name && item.column_name === column)

  if (keepItems) {
    if (has("products", "last_purchase_voucher_id")) await run(`UPDATE products SET last_purchase_voucher_id = NULL, last_purchase_date = NULL WHERE last_purchase_voucher_id IS NOT NULL OR last_purchase_date IS NOT NULL`)
    if (kept.has("product_stock")) await run(`UPDATE product_stock SET current_stock = 0, available_stock = 0, reserved_stock = 0`)
  } else if (kept.has("restaurant_locations_tbl")) {
    for (const column of ["extras_service_id", "table_service_id"]) if (has("restaurant_locations_tbl", column)) await run(`UPDATE restaurant_locations_tbl SET ${column} = NULL`)
  }

  // العملاء والموردون التجريبيون وحساباتهم. ما أضافه المستخدم بنفسه يبقى، وكذلك حساب ربطه بإعداد (نقطة بيع مثلاً)
  const parties = await rows(`SELECT id, account_id FROM customers WHERE name LIKE '%(تجريبي)'`)
  const accounts = parties.map((party) => Number(party.account_id)).filter((id) => id > 0)
  const inUse = new Set<number>()
  const accountDetails = new Set(["customers", "account_tbl", "account_branches", "account_classifications_tbl", "account_costcenters_tbl", "account_stop_transactions_tbl", "user_account_restrictions"])
  for (const column of columns) {
    if (accountDetails.has(column.table_name) || !["integer", "bigint"].includes(column.data_type) || !/account_id$/.test(column.column_name)) continue
    for (const row of await rows(`SELECT DISTINCT ${quote(column.column_name)} AS id FROM ${quote(column.table_name)} WHERE ${quote(column.column_name)} = ANY($1::int[])`, [accounts])) inUse.add(Number(row.id))
  }
  for (const row of await rows(`SELECT father_id AS id FROM account_tbl WHERE father_id = ANY($1::int[]) AND NOT id = ANY($1::int[])
    UNION SELECT value::int FROM system_settings WHERE id LIKE '%account%' AND value ~ '^[0-9]{1,9}$' AND value::int = ANY($1::int[])`, [accounts])) inUse.add(Number(row.id))
  const removed = parties.filter((party) => !inUse.has(Number(party.account_id)))
  const removedIds = removed.map((party) => Number(party.id))
  const removedAccounts = removed.map((party) => Number(party.account_id)).filter((id) => id > 0)
  for (const name of ["customer_branches", "customer_users"]) if (has(name, "customer_id")) await run(`DELETE FROM ${quote(name)} WHERE customer_id = ANY($1::int[])`, [removedIds])
  await run(`DELETE FROM customers WHERE id = ANY($1::int[])`, [removedIds])
  for (const name of accountDetails) if (name !== "customers" && name !== "account_tbl" && has(name, "account_id")) await run(`DELETE FROM ${quote(name)} WHERE account_id = ANY($1::int[])`, [removedAccounts])
  await run(`DELETE FROM account_tbl WHERE id = ANY($1::int[])`, [removedAccounts])

  // البنك التجريبي ونوع بطاقته، إن لم يعدّلهما المستخدم
  const banks = (await rows(`SELECT id FROM banks WHERE bank_code = '9999' AND bank_name = 'بنك تجريبي'`)).map((row) => Number(row.id))
  if (banks.length) {
    if (kept.has("credit_cards_types_tbl")) {
      const cards = (await rows(`SELECT id FROM credit_cards_types_tbl WHERE bank_id = ANY($1::int[]) AND name = 'بطاقة ائتمان'`, [banks])).map((row) => Number(row.id))
      if (kept.has("credit_card_type_holidays_tbl")) await run(`DELETE FROM credit_card_type_holidays_tbl WHERE credit_card_type_id = ANY($1::int[])`, [cards])
      await run(`DELETE FROM credit_cards_types_tbl WHERE id = ANY($1::int[])`, [cards])
    }
    const used = kept.has("credit_cards_types_tbl") ? `AND NOT EXISTS (SELECT 1 FROM credit_cards_types_tbl c WHERE c.bank_id = banks.id)` : ""
    const usedByAccounts = has("bank_accounts", "bank_id") ? `AND NOT EXISTS (SELECT 1 FROM bank_accounts b WHERE b.bank_id = banks.id)` : ""
    await run(`DELETE FROM banks WHERE id = ANY($1::int[]) ${used} ${usedByAccounts}`, [banks])
  }

  // النادلان التجريبيان: رمزاهما معروفان لكل من جرّب النظام
  const waiters = await rows(`SELECT id, user_id FROM user_settings WHERE username IN ('demo-waiter-1', 'demo-waiter-2') AND full_name LIKE '%(رمز %)'`)
  for (const waiter of waiters) {
    for (const key of foreignKeys.filter((item) => item.parent === "user_settings" && kept.has(item.child))) {
      const value = key.parent_column === "id" ? waiter.id : waiter.user_id
      await run(key.required || key.column === "user_id" ? `DELETE FROM ${quote(key.child)} WHERE ${quote(key.column)} = $1` : `UPDATE ${quote(key.child)} SET ${quote(key.column)} = NULL WHERE ${quote(key.column)} = $1`, [value])
    }
    for (const name of ["restaurant_location_users_tbl", "pos_point_users_tbl"]) if (has(name, "user_id")) await run(`DELETE FROM ${quote(name)} WHERE user_id::text = $1`, [String(waiter.user_id)])
    await run(`DELETE FROM user_settings WHERE id = $1`, [waiter.id])
  }

  await run(`UPDATE system_settings SET value = $1 WHERE id = 'company_name' AND value = $2`, [state.company_name, `${state.company_name} - بيانات تجريبية`])
  await run(`UPDATE demo_state SET completed = TRUE, running_at = NULL, converted_at = NOW() WHERE id = 1`)
  return { already: false, users: await activeUsers(), removedParties: removed.length, keptParties: parties.length - removed.length }
}

export async function convertDemoCompany(dbName: string, options: { keepItems: boolean }): Promise<DemoConversion> {
  return withTenantDb(dbName, async () => {
    const client = await (await getTenantPool()).connect()
    try {
      await client.query("BEGIN")
      const result = await convert(client, options.keepItems)
      await client.query("COMMIT")
      return result
    } catch (error: any) {
      await client.query("ROLLBACK").catch(() => undefined)
      if (error?.code === "55P03") throw new DemoConversionError("أحد المستخدمين يعمل على الشركة الآن. أغلق شاشاتها ثم أعد المحاولة")
      throw error
    } finally {
      client.release()
    }
  })
}
