import { NextRequest } from "next/server"
import { randomBytes } from "node:crypto"
import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { POST as createReceipt } from "@/app/api/receipts/route"
import { RECEIPT_VCH_TYPE, buildVoucherCode, ensureTables as ensureReceiptTables, getVoucherNumberSettings, nextVoucherSequence, resolveVoucherBookName } from "@/app/api/receipts/_lib"
import { getBaseCurrencyId } from "@/lib/auto-journals"
import { authorizeTransaction, withSystemTransactionPermission } from "@/lib/transaction-permissions"
import { addEvent, MunicipalityError } from "@/lib/municipalities"
import { ensureBillingTables } from "@/lib/municipality-billing"
import { num, round3 } from "@/lib/municipality-calc"

// التحصيل (المرحلة D): صندوق البلدية حول المواطن — كل اشتراكاته وأرصدتها وفواتيرها غير المسددة في شاشة واحدة،
// والدفعة تصبح سند قبض حقيقياً لكل حساب اشتراك (الرصيد الحقيقي = قيود الحساب) وتُوزَّع على الفواتير الأقدم أولاً.
// توزيع الفواتير يُحسب فقط من سندات غير ملغاة، فإلغاء سند القبض من شاشته يعيد الفاتورة غير مسددة تلقائياً.
// المتابعة: الاشتراكات المتأخرة (إشعار / أمر فصل يُنفَّذ بحركة «فصل الخدمة»)، وبراءة الذمة/المطالبة المالية برمز تحقق.

export async function ensureCollectionTables() {
  await ensureBillingTables()
  await ensureReceiptTables()
  return runSchemaOnce("lib/municipality-collection.ts#ensureCollectionTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS mun_payments (
        id SERIAL PRIMARY KEY,
        receipt_id INTEGER NOT NULL,
        receipt_code VARCHAR(40),
        subscription_id INTEGER NOT NULL REFERENCES mun_subscriptions(id),
        bill_id INTEGER REFERENCES mun_bills(id),
        amount NUMERIC(14,3) NOT NULL,
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS mun_payments_bill_idx ON mun_payments (bill_id)`
    await sql`CREATE INDEX IF NOT EXISTS mun_payments_sub_idx ON mun_payments (subscription_id)`
    // خصم التسوية: جزء من التوزيع على الفواتير مصدره إشعار دائن مرتبط بسند القبض (ليس نقداً محصّلاً)
    await sql`ALTER TABLE mun_payments ADD COLUMN IF NOT EXISTS is_discount BOOLEAN NOT NULL DEFAULT false`
    await sql`ALTER TABLE mun_payments ALTER COLUMN created_at SET DEFAULT clock_timestamp()`
    await sql`
      CREATE TABLE IF NOT EXISTS mun_instalment_plans (
        id SERIAL PRIMARY KEY,
        subscription_id INTEGER NOT NULL REFERENCES mun_subscriptions(id),
        total NUMERIC(14,3) NOT NULL,
        instalments INTEGER NOT NULL,
        first_due DATE NOT NULL,
        interval_months INTEGER NOT NULL DEFAULT 1,
        status VARCHAR(10) NOT NULL DEFAULT 'active',
        notes VARCHAR(250),
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        closed_at TIMESTAMP,
        closed_by TEXT
      )
    `
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS mun_instalment_plans_active_uq ON mun_instalment_plans (subscription_id) WHERE status = 'active'`
    await sql`
      CREATE TABLE IF NOT EXISTS mun_instalments (
        id SERIAL PRIMARY KEY,
        plan_id INTEGER NOT NULL REFERENCES mun_instalment_plans(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        due_date DATE NOT NULL,
        amount NUMERIC(14,3) NOT NULL
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_dunning_actions (
        id SERIAL PRIMARY KEY,
        subscription_id INTEGER NOT NULL REFERENCES mun_subscriptions(id),
        kind VARCHAR(10) NOT NULL,
        amount NUMERIC(14,3) NOT NULL DEFAULT 0,
        overdue_days INTEGER,
        status VARCHAR(10) NOT NULL DEFAULT 'open',
        notes VARCHAR(250),
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        closed_at TIMESTAMP,
        closed_by TEXT
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_clearances (
        id SERIAL PRIMARY KEY,
        serial VARCHAR(20) NOT NULL UNIQUE,
        token VARCHAR(40) NOT NULL UNIQUE,
        citizen_id INTEGER NOT NULL REFERENCES mun_citizens(id),
        kind VARCHAR(10) NOT NULL,
        purpose VARCHAR(250),
        total_due NUMERIC(14,3) NOT NULL DEFAULT 0,
        snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
        valid_until DATE,
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `
  })
}

const today = () => new Date().toISOString().slice(0, 10)
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const isoOf = (value: unknown) => (value instanceof Date ? new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : String(value || "").slice(0, 10))

/** أرصدة حسابات اشتراكات (مدين − دائن بعملة الأساس، بلا السندات الملغاة). */
async function accountBalances(accountIds: number[]) {
  const map = new Map<number, number>()
  if (!accountIds.length) return map
  const rows = await sql`
    SELECT d.account_id, COALESCE(SUM(CASE WHEN d.credit_debit = 1 THEN 1 ELSE -1 END * ABS(d.amount * COALESCE(NULLIF(d.rate, 0), 1))), 0) AS balance
    FROM voucher_journal_detail_tbl d JOIN voucher_header_tbl h ON h.id = d.voucher_id
    WHERE d.account_id = ANY(${accountIds}::int[]) AND COALESCE(h.status, 2) <> 3
    GROUP BY d.account_id
  `
  for (const row of rows as any[]) map.set(Number(row.account_id), round3(num(row.balance)))
  return map
}

/** المسدد من كل فاتورة (سندات قبض غير ملغاة فقط). */
async function paidByBill(billIds: number[]) {
  const map = new Map<number, number>()
  if (!billIds.length) return map
  const rows = await sql`
    SELECT p.bill_id, SUM(p.amount) AS paid FROM mun_payments p JOIN voucher_header_tbl h ON h.id = p.receipt_id
    WHERE p.bill_id = ANY(${billIds}::int[]) AND COALESCE(h.status, 2) <> 3 GROUP BY p.bill_id
  `
  for (const row of rows as any[]) map.set(Number(row.bill_id), round3(num(row.paid)))
  return map
}

/** مستحقات مواطن: لكل اشتراك رصيده والفواتير غير المسددة (الأقدم أولاً). */
export async function citizenDues(citizenId: number) {
  await ensureCollectionTables()
  const citizen = (await sql`SELECT id, name, national_id, phone FROM mun_citizens WHERE id = ${citizenId}`)[0] as any
  if (!citizen) return null
  const subs = (await sql`
    SELECT s.id, s.code, s.status, s.account_id, s.legacy_ref, sv.name AS service_name, z.town, z.neighbourhood
    FROM mun_subscriptions s JOIN mun_services sv ON sv.id = s.service_id LEFT JOIN mun_zones z ON z.id = s.zone_id
    WHERE s.citizen_id = ${citizenId} ORDER BY sv.sort_order, s.code
  `) as any[]
  const balances = await accountBalances(subs.map((row) => Number(row.account_id)).filter(Boolean))
  const bills = subs.length ? (await sql`
    SELECT b.id, b.subscription_id, b.period_key, b.amount, b.vch_code, r.due_date FROM mun_bills b JOIN mun_billing_runs r ON r.id = b.run_id
    WHERE b.subscription_id = ANY(${subs.map((row) => Number(row.id))}::int[]) AND b.status = 'posted' ORDER BY b.period_key, b.id
  `) as any[] : []
  const paid = await paidByBill(bills.map((row) => Number(row.id)))
  const now = today()
  const subscriptions = subs.map((sub) => {
    const open = bills.filter((bill) => Number(bill.subscription_id) === Number(sub.id))
      .map((bill) => ({ id: Number(bill.id), period_key: Number(bill.period_key), vch_code: bill.vch_code, due_date: isoOf(bill.due_date), amount: num(bill.amount), paid: paid.get(Number(bill.id)) || 0 }))
      .map((bill) => ({ ...bill, remaining: round3(bill.amount - bill.paid) }))
      .filter((bill) => bill.remaining > 0.0005)
    const overdue = open.filter((bill) => bill.due_date < now)
    return {
      ...sub, balance: balances.get(Number(sub.account_id)) ?? 0, open_bills: open,
      overdue_amount: round3(overdue.reduce((sum, bill) => sum + bill.remaining, 0)),
      oldest_due: overdue[0]?.due_date || null,
    }
  })
  const plans = await activePlans(subscriptions.map((row) => Number(row.id)))
  for (const row of subscriptions as any[]) row.plan = plans.get(Number(row.id)) || null
  return { citizen, subscriptions, total_balance: round3(subscriptions.reduce((sum, row) => sum + Math.max(0, row.balance), 0)) }
}

/**
 * تحصيل دفعة مواطن: سند قبض لكل اشتراك مدفوع له (الصندوق/البنك مدين، حساب الاشتراك دائن)،
 * ثم توزيع مبلغه على فواتيره المفتوحة الأقدم أولاً. كل السندات في معاملة واحدة.
 */
export async function collectPayment(request: NextRequest, input: any, userId: string) {
  await ensureCollectionTables()
  const citizenId = Number(input.citizen_id) || 0
  const cashAccountId = Number(input.cash_account_id) || 0
  const branchId = Number(input.branch_id) || 0
  const vchDate = isoDate(input.vch_date) || today()
  if (!cashAccountId) throw new MunicipalityError("اختر حساب الصندوق / البنك")
  if (!branchId) throw new MunicipalityError("اختر الفرع")
  const lines = (Array.isArray(input.lines) ? input.lines : [])
    .map((line: any) => ({ subscription_id: Number(line.subscription_id) || 0, amount: round3(num(line.amount)), discount: round3(num(line.discount)) }))
    .filter((line: any) => line.subscription_id && (line.amount > 0 || line.discount > 0))
  if (!lines.length) throw new MunicipalityError("أدخل مبلغ الدفعة لاشتراك واحد على الأقل")
  const dues = await citizenDues(citizenId)
  if (!dues) throw new MunicipalityError("المواطن غير موجود")
  for (const line of lines) {
    const sub = dues.subscriptions.find((row: any) => Number(row.id) === line.subscription_id)
    if (line.discount < 0 || line.amount < 0) throw new MunicipalityError("المبالغ يجب أن تكون موجبة")
    if (!line.discount) continue
    // خصم التسوية = إشعار دائن مرتبط بسند القبض (lib/receipt-discount): لا يتجاوز المبلغ النقدي ولا ما تبقى من الرصيد
    if (line.amount <= 0) throw new MunicipalityError(`${sub?.code || ""}: خصم التسوية يحتاج مبلغاً مدفوعاً معه`)
    if (line.discount > line.amount + 0.0005) throw new MunicipalityError(`${sub?.code || ""}: خصم التسوية (${line.discount}) أكبر من المبلغ المدفوع (${line.amount})`)
    if (sub && line.amount + line.discount > Math.max(0, num(sub.balance)) + 0.0005) throw new MunicipalityError(`${sub.code}: المدفوع مع الخصم أكبر من رصيد الاشتراك (${sub.balance})`)
  }
  if (lines.some((line: any) => line.discount > 0)) {
    const permission = await authorizeTransaction(request, "credit_note", "create", branchId)
    if (!permission.ok) throw new MunicipalityError("لا تملك صلاحية إضافة إشعار دائن — لا يمكن منح خصم تسوية")
  }
  const [book] = await sql`
    SELECT p.vch_book_id FROM voucher_book_user_permissions_tbl p JOIN user_settings u ON u.id = p.user_id
    WHERE u.user_id::text = ${userId} AND p.voucher_type_id = ${RECEIPT_VCH_TYPE}
    ORDER BY CASE WHEN p.is_default = 1 THEN 0 ELSE 1 END, p.vch_book_id LIMIT 1
  ` as any[]
  const bookId = Number(book?.vch_book_id) || null
  if (!bookId) throw new MunicipalityError("يجب تعيين دفتر سندات قبض للمستخدم")
  const currencyId = Number(await getBaseCurrencyId()) || 1
  return withTenantTransaction(async () => {
    const receipts: { subscription_code: string; receipt_id: number; receipt_code: string; amount: number; discount: number; discount_note_code: string | null }[] = []
    for (const line of lines) {
      const sub = dues.subscriptions.find((row: any) => Number(row.id) === line.subscription_id)
      if (!sub) throw new MunicipalityError("الاشتراك ليس لهذا المواطن")
      if (!sub.account_id) throw new MunicipalityError(`الاشتراك ${sub.code} بلا حساب ذمم`)
      const settings = await getVoucherNumberSettings(request.url, RECEIPT_VCH_TYPE)
      const bookName = await resolveVoucherBookName(bookId, branchId)
      const sequence = await nextVoucherSequence(RECEIPT_VCH_TYPE, `${settings.prefix}${bookName}`, settings.startNumber)
      const response = await withSystemTransactionPermission(line.discount > 0 ? ["receipt", "credit_note"] : ["receipt"], () => createReceipt(new NextRequest(new URL("/api/receipts", request.url), {
        method: "POST", headers: request.headers,
        body: JSON.stringify({
          vch_type: RECEIPT_VCH_TYPE, vch_code: buildVoucherCode(settings.prefix, bookName, sequence), vch_book_id: bookId, vch_date: vchDate, branch_id: branchId,
          currency_id: currencyId, rate: 1, account_id: Number(sub.account_id), to_account_id: Number(sub.account_id), customer_name: dues.citizen.name,
          amount: line.amount, cash_amount: line.amount, cash_account_id: cashAccountId, status: 2, receipt_discount: line.discount || null,
          note: `${String(input.note || "").trim() || "تحصيل بلدية"} — ${sub.service_name} اشتراك ${sub.code}`.slice(0, 480),
        }),
      })))
      const receipt = await response.json().catch(() => ({}))
      if (!response.ok) throw new MunicipalityError(`${sub.code}: ${String(receipt?.error || "تعذر إنشاء سند القبض")}`)
      // النقد أولاً على الفواتير الأقدم، ثم خصم التسوية على ما تبقى منها
      const remaining = new Map<number, number>(sub.open_bills.map((bill: any) => [Number(bill.id), Number(bill.remaining)]))
      for (const [value, isDiscount] of [[line.amount, false], [line.discount, true]] as const) {
        let left = value
        for (const bill of sub.open_bills) {
          if (left <= 0.0005) break
          const open = remaining.get(Number(bill.id)) || 0
          if (open <= 0.0005) continue
          const part = round3(Math.min(left, open))
          await sql`INSERT INTO mun_payments (receipt_id, receipt_code, subscription_id, bill_id, amount, is_discount, insert_user) VALUES (${Number(receipt.id)}, ${String(receipt.vch_code || "")}, ${sub.id}, ${bill.id}, ${part}, ${isDiscount}, ${userId})`
          remaining.set(Number(bill.id), round3(open - part))
          left = round3(left - part)
        }
        // ما زاد عن الفواتير المفتوحة = رصيد سابق (مثل أرصدة الترحيل) أو دفعة مقدمة
        if (left > 0.0005) await sql`INSERT INTO mun_payments (receipt_id, receipt_code, subscription_id, bill_id, amount, is_discount, insert_user) VALUES (${Number(receipt.id)}, ${String(receipt.vch_code || "")}, ${sub.id}, NULL, ${left}, ${isDiscount}, ${userId})`
      }
      // دفع كامل المتأخر يغلق إشعارات/أوامر الفصل المفتوحة
      if (line.amount + line.discount + 0.0005 >= sub.balance) await sql`UPDATE mun_dunning_actions SET status = 'paid', closed_at = NOW(), closed_by = ${userId} WHERE subscription_id = ${sub.id} AND status = 'open'`
      receipts.push({ subscription_code: sub.code, receipt_id: Number(receipt.id), receipt_code: String(receipt.vch_code || ""), amount: line.amount, discount: line.discount, discount_note_code: receipt.discount_note_code || null })
    }
    return { receipts, total: round3(lines.reduce((sum: number, line: any) => sum + line.amount, 0)) }
  })
}

/** سجل دفعات اشتراك/مواطن. */
export async function paymentHistory(citizenId: number) {
  await ensureCollectionTables()
  return sql`
    SELECT p.receipt_id, p.receipt_code, h.vch_date, COALESCE(h.status, 2) AS receipt_status, s.code AS subscription_code, sv.name AS service_name,
      COALESCE(SUM(p.amount) FILTER (WHERE NOT p.is_discount), 0) AS amount, COALESCE(SUM(p.amount) FILTER (WHERE p.is_discount), 0) AS discount
    FROM mun_payments p JOIN mun_subscriptions s ON s.id = p.subscription_id JOIN mun_services sv ON sv.id = s.service_id
    LEFT JOIN voucher_header_tbl h ON h.id = p.receipt_id
    WHERE s.citizen_id = ${citizenId}
    GROUP BY p.receipt_id, p.receipt_code, h.vch_date, h.status, s.code, sv.name
    ORDER BY h.vch_date DESC NULLS LAST, p.receipt_id DESC LIMIT 200
  `
}

// ------------------------------------------------------------------
// المتابعة (المتأخرون)
// ------------------------------------------------------------------

export async function overdueList(filters: { days?: number; minAmount?: number; serviceId?: number | null; zoneId?: number | null }) {
  await ensureCollectionTables()
  const days = Math.max(0, Math.round(num(filters.days)))
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
  const bills = (await sql`
    SELECT b.id, b.subscription_id, b.amount, r.due_date FROM mun_bills b JOIN mun_billing_runs r ON r.id = b.run_id JOIN mun_subscriptions s ON s.id = b.subscription_id
    WHERE b.status = 'posted' AND r.due_date < ${cutoff}::date AND s.status IN ('connected', 'disconnected', 'stopped')
      AND (${filters.serviceId ?? null}::int IS NULL OR s.service_id = ${filters.serviceId ?? null})
      AND (${filters.zoneId ?? null}::int IS NULL OR s.zone_id = ${filters.zoneId ?? null})
  `) as any[]
  const paid = await paidByBill(bills.map((row) => Number(row.id)))
  const bySub = new Map<number, { amount: number; oldest: string; count: number }>()
  for (const bill of bills) {
    const remaining = round3(num(bill.amount) - (paid.get(Number(bill.id)) || 0))
    if (remaining <= 0.0005) continue
    const due = isoOf(bill.due_date)
    const current = bySub.get(Number(bill.subscription_id)) || { amount: 0, oldest: due, count: 0 }
    bySub.set(Number(bill.subscription_id), { amount: round3(current.amount + remaining), oldest: due < current.oldest ? due : current.oldest, count: current.count + 1 })
  }
  // اشتراك عليه تقسيط فعّال: المتأخر = الأقساط المستحقة غير المسددة فقط (لا الفواتير المجدولة)
  const plans = await activePlans(null)
  for (const [subId, plan] of plans) {
    const late = plan.schedule.filter((row) => row.remaining > 0.0005 && row.due_date < cutoff)
    if (!late.length) { bySub.delete(subId); continue }
    bySub.set(subId, { amount: round3(late.reduce((sum, row) => sum + row.remaining, 0)), oldest: late[0].due_date, count: late.length })
  }
  const ids = [...bySub.entries()].filter(([, row]) => row.amount >= num(filters.minAmount)).map(([id]) => id)
  if (!ids.length) return []
  const subs = (await sql`
    SELECT s.id, s.code, s.status, s.account_id, s.legacy_ref, cz.id AS citizen_id, cz.name AS citizen_name, cz.phone, sv.name AS service_name, z.town, z.neighbourhood,
      (SELECT d.kind FROM mun_dunning_actions d WHERE d.subscription_id = s.id AND d.status = 'open' ORDER BY d.id DESC LIMIT 1) AS open_action,
      (SELECT MAX(d.created_at) FROM mun_dunning_actions d WHERE d.subscription_id = s.id) AS last_action_at
    FROM mun_subscriptions s JOIN mun_citizens cz ON cz.id = s.citizen_id JOIN mun_services sv ON sv.id = s.service_id LEFT JOIN mun_zones z ON z.id = s.zone_id
    WHERE s.id = ANY(${ids}::int[]) AND s.status IN ('connected', 'disconnected', 'stopped')
      AND (${filters.serviceId ?? null}::int IS NULL OR s.service_id = ${filters.serviceId ?? null})
      AND (${filters.zoneId ?? null}::int IS NULL OR s.zone_id = ${filters.zoneId ?? null})
  `) as any[]
  const balances = await accountBalances(subs.map((row) => Number(row.account_id)).filter(Boolean))
  const now = Date.now()
  return subs.map((sub) => {
    const info = bySub.get(Number(sub.id))!
    return { ...sub, plan_id: plans.get(Number(sub.id))?.id ?? null, overdue_amount: info.amount, overdue_bills: info.count, oldest_due: info.oldest, overdue_days: Math.floor((now - Date.parse(`${info.oldest}T00:00:00Z`)) / 86_400_000), balance: balances.get(Number(sub.account_id)) ?? 0 }
  }).sort((a, b) => b.overdue_days - a.overdue_days || b.overdue_amount - a.overdue_amount)
}

/** إجراء متابعة: إشعار، أو أمر فصل (يُفتح ثم يُنفَّذ بحركة «فصل الخدمة»). */
export async function addDunningAction(input: any, userId: string) {
  await ensureCollectionTables()
  const kind = input.kind === "order" ? "order" : "notice"
  const ids: number[] = (Array.isArray(input.subscription_ids) ? input.subscription_ids : []).map(Number).filter(Boolean)
  if (!ids.length) throw new MunicipalityError("حدد الاشتراكات")
  const list = await overdueList({ days: 0 })
  const byId = new Map(list.map((row: any) => [Number(row.id), row]))
  let created = 0
  for (const id of ids) {
    const row = byId.get(id) as any
    if (!row) continue
    if (kind === "order" && row.status !== "connected") continue
    await sql`
      INSERT INTO mun_dunning_actions (subscription_id, kind, amount, overdue_days, notes, insert_user)
      VALUES (${id}, ${kind}, ${row.overdue_amount}, ${row.overdue_days}, ${String(input.notes || "").trim().slice(0, 250) || null}, ${userId})
    `
    created += 1
  }
  return { created }
}

/** تنفيذ أمر الفصل: حركة «فصل الخدمة» على الاشتراك وإغلاق الأمر. */
export async function executeDisconnectOrder(actionId: number, input: any, userId: string) {
  await ensureCollectionTables()
  return withTenantTransaction(async () => {
    const action = (await sql`SELECT * FROM mun_dunning_actions WHERE id = ${actionId} FOR UPDATE`)[0] as any
    if (!action || action.kind !== "order") throw new MunicipalityError("أمر الفصل غير موجود")
    if (action.status !== "open") throw new MunicipalityError("أمر الفصل مغلق")
    await addEvent({ subscription_id: Number(action.subscription_id), kind: "disconnect", event_date: isoDate(input.event_date) || today(), reason: "أمر فصل لعدم السداد", fee: num(input.fee) } as any, userId)
    await sql`UPDATE mun_dunning_actions SET status = 'done', closed_at = NOW(), closed_by = ${userId} WHERE id = ${actionId}`
  })
}

export async function listDunningActions(status: string | null) {
  await ensureCollectionTables()
  return sql`
    SELECT d.*, s.code AS subscription_code, s.status AS subscription_status, cz.name AS citizen_name, cz.phone, sv.name AS service_name, z.town, z.neighbourhood
    FROM mun_dunning_actions d JOIN mun_subscriptions s ON s.id = d.subscription_id JOIN mun_citizens cz ON cz.id = s.citizen_id
    JOIN mun_services sv ON sv.id = s.service_id LEFT JOIN mun_zones z ON z.id = s.zone_id
    WHERE (${status}::text IS NULL OR d.status = ${status})
    ORDER BY d.created_at DESC LIMIT 1000
  `
}

export async function cancelDunningAction(actionId: number, userId: string) {
  await ensureCollectionTables()
  await sql`UPDATE mun_dunning_actions SET status = 'cancelled', closed_at = NOW(), closed_by = ${userId} WHERE id = ${actionId} AND status = 'open'`
}

// ------------------------------------------------------------------
// براءة الذمة / المطالبة المالية
// ------------------------------------------------------------------

/** براءة ذمة (لا رصيد مستحق على أي اشتراك) أو مطالبة مالية (بالمستحق). كلاهما برقم تسلسلي ورمز تحقق. */
export async function issueClearance(input: any, userId: string) {
  await ensureCollectionTables()
  const kind = input.kind === "claim" ? "claim" : "clearance"
  const dues = await citizenDues(Number(input.citizen_id) || 0)
  if (!dues) throw new MunicipalityError("المواطن غير موجود")
  const owing = dues.subscriptions.filter((row: any) => row.balance > 0.0005)
  if (kind === "clearance" && owing.length) throw new MunicipalityError(`لا يمكن إصدار براءة ذمة — مستحق ${dues.total_balance} على ${owing.map((row: any) => row.code).join("، ")}`)
  if (kind === "claim" && !owing.length) throw new MunicipalityError("لا مستحقات على المواطن — أصدر براءة ذمة بدل المطالبة")
  const snapshot = dues.subscriptions.map((row: any) => ({ code: row.code, service: row.service_name, status: row.status, balance: row.balance }))
  const validDays = Math.max(1, Math.round(num(input.valid_days) || 30))
  const validUntil = new Date(Date.now() + validDays * 86_400_000).toISOString().slice(0, 10)
  return withTenantTransaction(async () => {
    const [{ n }] = await sql`SELECT COUNT(*)::int + 1 AS n FROM mun_clearances WHERE kind = ${kind}` as any[]
    const serial = `${kind === "claim" ? "MC" : "BZ"}-${new Date().getFullYear()}-${String(n).padStart(5, "0")}`
    const token = randomBytes(12).toString("hex")
    const row = (await sql`
      INSERT INTO mun_clearances (serial, token, citizen_id, kind, purpose, total_due, snapshot, valid_until, insert_user)
      VALUES (${serial}, ${token}, ${dues.citizen.id}, ${kind}, ${String(input.purpose || "").trim().slice(0, 250) || null}, ${dues.total_balance}, ${JSON.stringify(snapshot)}::jsonb, ${validUntil}, ${userId})
      RETURNING *
    `)[0] as any
    return { ...row, citizen: dues.citizen, valid_until: validUntil }
  })
}

/** التحقق من وثيقة برقمها أو رمزها (من داخل النظام). */
export async function verifyClearance(code: string) {
  await ensureCollectionTables()
  const key = String(code || "").trim()
  if (!key) return null
  const row = (await sql`
    SELECT c.*, cz.name AS citizen_name, cz.national_id FROM mun_clearances c JOIN mun_citizens cz ON cz.id = c.citizen_id
    WHERE c.serial = ${key.toUpperCase()} OR c.token = ${key.toLowerCase()} LIMIT 1
  `)[0] as any
  if (!row) return null
  return { ...row, valid_until: isoOf(row.valid_until), expired: isoOf(row.valid_until) < today() }
}

export async function listClearances(citizenId: number | null) {
  await ensureCollectionTables()
  return sql`
    SELECT c.id, c.serial, c.kind, c.purpose, c.total_due, c.valid_until, c.created_at, cz.name AS citizen_name
    FROM mun_clearances c JOIN mun_citizens cz ON cz.id = c.citizen_id
    WHERE (${citizenId}::int IS NULL OR c.citizen_id = ${citizenId}) ORDER BY c.id DESC LIMIT 500
  `
}

// ------------------------------------------------------------------
// التقسيط (ترتيب سداد): جدول أقساط شهرية لرصيد اشتراك. ما يُدفع على الاشتراك بعد إنشاء الترتيب
// (نقداً أو خصم تسوية، من سندات غير ملغاة) يسدد الأقساط بالترتيب. أثناء الترتيب الفعّال لا يظهر الاشتراك
// في المتأخرين إلا إذا تأخر قسط، وبسداد كل الأقساط يُغلق الترتيب «مكتمل».
// ------------------------------------------------------------------

type PlanSchedule = { seq: number; due_date: string; amount: number; paid: number; remaining: number }
type ActivePlan = { id: number; subscription_id: number; total: number; instalments: number; created_at: string; paid: number; schedule: PlanSchedule[]; next_due: string | null; overdue: number }

/** الترتيبات الفعّالة (لاشتراكات محددة أو للكل) مع جدول الأقساط ومسددها. */
async function activePlans(subscriptionIds: number[] | null) {
  const map = new Map<number, ActivePlan>()
  if (subscriptionIds && !subscriptionIds.length) return map
  const plans = (await sql`
    SELECT p.*, COALESCE((SELECT SUM(x.amount) FROM mun_payments x JOIN voucher_header_tbl h ON h.id = x.receipt_id
      WHERE x.subscription_id = p.subscription_id AND x.created_at >= p.created_at AND COALESCE(h.status, 2) <> 3), 0) AS paid
    FROM mun_instalment_plans p
    WHERE p.status = 'active' AND (${subscriptionIds}::int[] IS NULL OR p.subscription_id = ANY(${subscriptionIds}::int[]))
  `) as any[]
  if (!plans.length) return map
  const lines = (await sql`SELECT * FROM mun_instalments WHERE plan_id = ANY(${plans.map((row) => Number(row.id))}::int[]) ORDER BY plan_id, seq`) as any[]
  const now = today()
  for (const plan of plans) {
    let left = round3(num(plan.paid))
    const schedule = lines.filter((line) => Number(line.plan_id) === Number(plan.id)).map((line) => {
      const amount = round3(num(line.amount))
      const paid = round3(Math.min(amount, Math.max(0, left)))
      left = round3(left - paid)
      return { seq: Number(line.seq), due_date: isoOf(line.due_date), amount, paid, remaining: round3(amount - paid) }
    })
    const open = schedule.filter((row) => row.remaining > 0.0005)
    map.set(Number(plan.subscription_id), {
      id: Number(plan.id), subscription_id: Number(plan.subscription_id), total: round3(num(plan.total)), instalments: Number(plan.instalments),
      created_at: String(plan.created_at), paid: round3(num(plan.paid)), schedule, next_due: open[0]?.due_date || null,
      overdue: round3(open.filter((row) => row.due_date < now).reduce((sum, row) => sum + row.remaining, 0)),
    })
  }
  return map
}

const addMonths = (iso: string, months: number) => {
  const [y, m, d] = iso.split("-").map(Number)
  const base = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate()
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10)
}

/** إنشاء ترتيب تقسيط: المبلغ (افتراضياً رصيد الاشتراك) مقسوماً على عدد أقساط بفاصل أشهر؛ القسط الأخير يأخذ فرق التقريب. */
export async function createInstalmentPlan(input: any, userId: string) {
  await ensureCollectionTables()
  const subscriptionId = Number(input.subscription_id) || 0
  const count = Math.round(num(input.instalments))
  const interval = Math.max(1, Math.round(num(input.interval_months) || 1))
  const firstDue = isoDate(input.first_due)
  if (!subscriptionId) throw new MunicipalityError("اختر الاشتراك")
  if (count < 2 || count > 120) throw new MunicipalityError("عدد الأقساط بين 2 و 120")
  if (!firstDue) throw new MunicipalityError("أدخل تاريخ القسط الأول")
  const [sub] = (await sql`SELECT id, code, account_id FROM mun_subscriptions WHERE id = ${subscriptionId}`) as any[]
  if (!sub?.account_id) throw new MunicipalityError("الاشتراك غير موجود أو بلا حساب ذمم")
  const balance = (await accountBalances([Number(sub.account_id)])).get(Number(sub.account_id)) ?? 0
  const total = round3(num(input.total) || balance)
  if (total <= 0) throw new MunicipalityError(`لا رصيد مستحق على الاشتراك ${sub.code} لتقسيطه`)
  if (total > balance + 0.0005) throw new MunicipalityError(`مبلغ التقسيط (${total}) أكبر من رصيد الاشتراك (${balance})`)
  return withTenantTransaction(async () => {
    const [exists] = (await sql`SELECT id FROM mun_instalment_plans WHERE subscription_id = ${subscriptionId} AND status = 'active' FOR UPDATE`) as any[]
    if (exists) throw new MunicipalityError(`على الاشتراك ${sub.code} ترتيب تقسيط فعّال — ألغِه أولاً`)
    const [plan] = (await sql`
      INSERT INTO mun_instalment_plans (subscription_id, total, instalments, first_due, interval_months, notes, insert_user, created_at)
      VALUES (${subscriptionId}, ${total}, ${count}, ${firstDue}, ${interval}, ${String(input.notes || "").trim().slice(0, 250) || null}, ${userId}, clock_timestamp()) RETURNING id
    `) as any[]
    const each = Math.floor((total / count) * 1000) / 1000
    for (let i = 0; i < count; i++) {
      const amount = i === count - 1 ? round3(total - each * (count - 1)) : each
      await sql`INSERT INTO mun_instalments (plan_id, seq, due_date, amount) VALUES (${plan.id}, ${i + 1}, ${addMonths(firstDue, i * interval)}, ${amount})`
    }
    // الترتيب يحل محل المتابعة: الإشعارات وأوامر الفصل المفتوحة تُغلق
    await sql`UPDATE mun_dunning_actions SET status = 'cancelled', closed_at = NOW(), closed_by = ${userId}, notes = COALESCE(notes, 'ترتيب تقسيط') WHERE subscription_id = ${subscriptionId} AND status = 'open'`
    return { id: Number(plan.id) }
  })
}

export async function cancelInstalmentPlan(planId: number, userId: string) {
  await ensureCollectionTables()
  await sql`UPDATE mun_instalment_plans SET status = 'cancelled', closed_at = NOW(), closed_by = ${userId} WHERE id = ${planId} AND status = 'active'`
}

/** قائمة الترتيبات؛ الفعّالة المسددة بالكامل تُغلق «مكتمل» عند العرض. */
export async function listInstalmentPlans(status: string | null) {
  await ensureCollectionTables()
  const active = await activePlans(null)
  const done = [...active.values()].filter((plan) => plan.schedule.every((row) => row.remaining <= 0.0005))
  for (const plan of done) await sql`UPDATE mun_instalment_plans SET status = 'completed', closed_at = NOW() WHERE id = ${plan.id} AND status = 'active'`
  const rows = (await sql`
    SELECT p.*, s.code AS subscription_code, cz.id AS citizen_id, cz.name AS citizen_name, cz.phone, sv.name AS service_name
    FROM mun_instalment_plans p JOIN mun_subscriptions s ON s.id = p.subscription_id JOIN mun_citizens cz ON cz.id = s.citizen_id JOIN mun_services sv ON sv.id = s.service_id
    WHERE (${status}::text IS NULL OR p.status = ${status}) ORDER BY p.created_at DESC LIMIT 1000
  `) as any[]
  return rows.map((row) => {
    const plan = [...active.values()].find((item) => item.id === Number(row.id))
    return { ...row, first_due: isoOf(row.first_due), paid: plan?.paid ?? null, next_due: plan?.next_due ?? null, overdue: plan?.overdue ?? 0, schedule: plan?.schedule ?? [] }
  })
}

// ------------------------------------------------------------------
// بوابة المواطن: رابط بوابة العملاء على حساب الاشتراك يعرض فواتيره (بلا إنشاء جداول — صفحة عامة)
// ------------------------------------------------------------------

export async function portalMunicipalBills(accountId: number) {
  const [ready] = (await sql`SELECT to_regclass('public.mun_subscriptions') IS NOT NULL AND to_regclass('public.mun_bills') IS NOT NULL AND to_regclass('public.mun_payments') IS NOT NULL AS ok`) as any[]
  if (!ready?.ok) return null
  const [sub] = (await sql`
    SELECT s.id, s.code, s.status, sv.name AS service_name, sv.unit, cz.name AS citizen_name
    FROM mun_subscriptions s JOIN mun_services sv ON sv.id = s.service_id JOIN mun_citizens cz ON cz.id = s.citizen_id
    WHERE s.account_id = ${accountId} LIMIT 1
  `) as any[]
  if (!sub) return null
  const bills = (await sql`
    SELECT b.id, b.period_key, b.vch_code, b.consumption, b.amount, r.bill_date, r.due_date,
      COALESCE((SELECT SUM(p.amount) FROM mun_payments p JOIN voucher_header_tbl h ON h.id = p.receipt_id WHERE p.bill_id = b.id AND COALESCE(h.status, 2) <> 3), 0) AS paid
    FROM mun_bills b JOIN mun_billing_runs r ON r.id = b.run_id
    WHERE b.subscription_id = ${sub.id} AND b.status = 'posted' ORDER BY b.period_key DESC, b.id DESC LIMIT 24
  `) as any[]
  const [hasPlans] = (await sql`SELECT to_regclass('public.mun_instalment_plans') IS NOT NULL AS ok`) as any[]
  const plan = hasPlans?.ok ? (await activePlans([Number(sub.id)])).get(Number(sub.id)) || null : null
  return {
    subscription: { code: sub.code, status: sub.status, service_name: sub.service_name, unit: sub.unit, citizen_name: sub.citizen_name },
    bills: bills.map((bill) => {
      const amount = round3(num(bill.amount)); const paid = round3(num(bill.paid))
      return { period_key: Number(bill.period_key), vch_code: bill.vch_code, consumption: bill.consumption == null ? null : round3(num(bill.consumption)), amount, paid, remaining: round3(Math.max(0, amount - paid)), bill_date: isoOf(bill.bill_date), due_date: isoOf(bill.due_date) }
    }),
    plan: plan ? { total: plan.total, paid: plan.paid, next_due: plan.next_due, overdue: plan.overdue, schedule: plan.schedule } : null,
  }
}
