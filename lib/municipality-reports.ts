import sql from "@/lib/database"
import { MunicipalityError } from "@/lib/municipalities"
import { ensureCollectionTables } from "@/lib/municipality-collection"
import { num, round3 } from "@/lib/municipality-calc"

// تقارير البلديات ولوحة المؤشرات (المرحلة E). الأرصدة من قيود حسابات الاشتراكات (الحقيقة المحاسبية)،
// والتحليلات من الفواتير المرحّلة (mun_bills) ودفعاتها من سندات القبض غير الملغاة (mun_payments).

export const MUN_REPORTS = [
  { key: "subscribers", label: "تقرير المشتركين" },
  { key: "statement", label: "كشف حساب مواطن" },
  { key: "readings", label: "تقرير القراءات والعدادات غير المقروءة" },
  { key: "consumption", label: "الاستهلاك حسب الفئة والمنطقة" },
  { key: "tiers", label: "تحليل الشرائح" },
  { key: "aging", label: "أعمار الذمم حسب الخدمة" },
  { key: "collections", label: "التحصيلات حسب المحصّل واليوم" },
  { key: "revenue", label: "الإيرادات حسب الخدمة والتعرفة" },
] as const
export type MunReportKey = (typeof MUN_REPORTS)[number]["key"]

type Filters = { serviceId: number | null; zoneId: number | null; categoryId: number | null; status: string | null; citizenId: number | null; from: string | null; to: string | null; year: number | null; month: number | null }
const periodKeyOf = (date: string | null, fallback: number) => (date ? Number(date.slice(0, 4)) * 100 + Number(date.slice(5, 7)) : fallback)
const isoOf = (value: unknown) => (value instanceof Date ? new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : String(value || "").slice(0, 10))

async function balancesOf(accountIds: number[], to: string | null) {
  const map = new Map<number, number>()
  if (!accountIds.length) return map
  const rows = await sql`
    SELECT d.account_id, COALESCE(SUM(CASE WHEN d.credit_debit = 1 THEN 1 ELSE -1 END * ABS(d.amount * COALESCE(NULLIF(d.rate, 0), 1))), 0) AS balance
    FROM voucher_journal_detail_tbl d JOIN voucher_header_tbl h ON h.id = d.voucher_id
    WHERE d.account_id = ANY(${accountIds}::int[]) AND COALESCE(h.status, 2) <> 3 AND (${to}::date IS NULL OR h.vch_date::date <= ${to}::date)
    GROUP BY d.account_id
  `
  for (const row of rows as any[]) map.set(Number(row.account_id), round3(num(row.balance)))
  return map
}

export async function runMunReport(key: string, f: Filters) {
  await ensureCollectionTables()
  const fromKey = periodKeyOf(f.from, 190001)
  const toKey = periodKeyOf(f.to, 299912)
  switch (key) {
    case "subscribers": {
      const rows = (await sql`
        SELECT s.id, s.code, s.legacy_ref, s.status, s.account_id, cz.name AS citizen_name, cz.national_id, cz.phone, sv.name AS service_name, cat.name AS category_name,
          z.town, z.neighbourhood, s.route_order, s.avg_consumption, t.name AS tariff_name,
          (SELECT m.serial_no FROM mun_meter_installs mi JOIN mun_meters m ON m.id = mi.meter_id WHERE mi.subscription_id = s.id AND mi.removed_at IS NULL LIMIT 1) AS meter_serial
        FROM mun_subscriptions s JOIN mun_citizens cz ON cz.id = s.citizen_id JOIN mun_services sv ON sv.id = s.service_id
        LEFT JOIN mun_categories cat ON cat.id = s.category_id LEFT JOIN mun_zones z ON z.id = s.zone_id LEFT JOIN mun_tariffs t ON t.id = s.tariff_id
        WHERE (${f.serviceId}::int IS NULL OR s.service_id = ${f.serviceId}) AND (${f.zoneId}::int IS NULL OR s.zone_id = ${f.zoneId})
          AND (${f.categoryId}::int IS NULL OR s.category_id = ${f.categoryId}) AND (${f.status}::text IS NULL OR s.status = ${f.status})
        ORDER BY z.town NULLS LAST, s.route_order NULLS LAST, s.code
        LIMIT 20000
      `) as any[]
      const balances = await balancesOf(rows.map((row) => Number(row.account_id)).filter(Boolean), f.to)
      return rows.map((row) => ({ ...row, balance: balances.get(Number(row.account_id)) ?? 0 }))
    }
    case "statement": {
      if (!f.citizenId) throw new MunicipalityError("اختر المواطن")
      const subs = (await sql`SELECT s.account_id, s.code, sv.name AS service_name FROM mun_subscriptions s JOIN mun_services sv ON sv.id = s.service_id WHERE s.citizen_id = ${f.citizenId} AND s.account_id IS NOT NULL`) as any[]
      const accountIds = subs.map((row) => Number(row.account_id))
      if (!accountIds.length) return []
      const byAccount = new Map(subs.map((row) => [Number(row.account_id), row]))
      const opening = f.from ? (await sql`
        SELECT COALESCE(SUM(CASE WHEN d.credit_debit = 1 THEN 1 ELSE -1 END * ABS(d.amount * COALESCE(NULLIF(d.rate, 0), 1))), 0) AS balance
        FROM voucher_journal_detail_tbl d JOIN voucher_header_tbl h ON h.id = d.voucher_id
        WHERE d.account_id = ANY(${accountIds}::int[]) AND COALESCE(h.status, 2) <> 3 AND h.vch_date::date < ${f.from}::date
      `)[0] as any : { balance: 0 }
      const lines = (await sql`
        SELECT h.id, h.vch_date, h.vch_code, h.vch_type, COALESCE(h.note, '') AS note, d.account_id,
          CASE WHEN d.credit_debit = 1 THEN ABS(d.amount * COALESCE(NULLIF(d.rate, 0), 1)) ELSE 0 END AS debit,
          CASE WHEN d.credit_debit = 1 THEN 0 ELSE ABS(d.amount * COALESCE(NULLIF(d.rate, 0), 1)) END AS credit
        FROM voucher_journal_detail_tbl d JOIN voucher_header_tbl h ON h.id = d.voucher_id
        WHERE d.account_id = ANY(${accountIds}::int[]) AND COALESCE(h.status, 2) <> 3
          AND (${f.from}::date IS NULL OR h.vch_date::date >= ${f.from}::date) AND (${f.to}::date IS NULL OR h.vch_date::date <= ${f.to}::date)
        ORDER BY h.vch_date, h.id, d.id
      `) as any[]
      let running = round3(num(opening.balance))
      const result: any[] = [{ vch_date: f.from || "", vch_code: "", subscription_code: "", service_name: "", note: "رصيد سابق", debit: null, credit: null, balance: running }]
      for (const line of lines) {
        running = round3(running + num(line.debit) - num(line.credit))
        const sub = byAccount.get(Number(line.account_id))
        result.push({ vch_date: isoOf(line.vch_date), vch_code: line.vch_code, subscription_code: sub?.code, service_name: sub?.service_name, note: line.note, debit: round3(num(line.debit)), credit: round3(num(line.credit)), balance: running })
      }
      return result
    }
    case "readings": {
      return sql`
        SELECT c.period_year, c.period_month, sv.name AS service_name, s.code AS subscription_code, cz.name AS citizen_name, z.town, z.neighbourhood,
          m.serial_no AS meter_serial, r.prev_reading, r.current_reading, r.consumption, r.average_consumption, r.status, r.flags, r.review_required, r.estimate_reason, c.status AS cycle_status
        FROM mun_readings r JOIN mun_reading_cycles c ON c.id = r.cycle_id JOIN mun_services sv ON sv.id = c.service_id
        JOIN mun_subscriptions s ON s.id = r.subscription_id JOIN mun_citizens cz ON cz.id = s.citizen_id JOIN mun_meters m ON m.id = r.meter_id LEFT JOIN mun_zones z ON z.id = s.zone_id
        WHERE (${f.serviceId}::int IS NULL OR c.service_id = ${f.serviceId}) AND (${f.zoneId}::int IS NULL OR s.zone_id = ${f.zoneId})
          AND (${f.year}::int IS NULL OR c.period_year = ${f.year}) AND (${f.month}::int IS NULL OR c.period_month = ${f.month})
          AND (${f.status}::text IS NULL OR (${f.status} = 'review' AND r.review_required) OR r.status = ${f.status})
        ORDER BY c.period_year DESC, c.period_month DESC, z.town NULLS LAST, s.route_order NULLS LAST, s.code
        LIMIT 20000
      `
    }
    case "consumption": {
      return sql`
        SELECT sv.name AS service_name, COALESCE(cat.name, '—') AS category_name, COALESCE(z.town, '—') AS town,
          COUNT(DISTINCT b.subscription_id)::int AS subscribers, COUNT(*)::int AS bills, COALESCE(SUM(b.consumption), 0) AS consumption,
          COALESCE(SUM(b.service_amount), 0) AS amount, ROUND(COALESCE(AVG(b.consumption), 0), 3) AS avg_consumption,
          COUNT(*) FILTER (WHERE b.estimated)::int AS estimated_bills
        FROM mun_bills b JOIN mun_billing_runs r ON r.id = b.run_id JOIN mun_services sv ON sv.id = r.service_id
        JOIN mun_subscriptions s ON s.id = b.subscription_id LEFT JOIN mun_categories cat ON cat.id = s.category_id LEFT JOIN mun_zones z ON z.id = s.zone_id
        WHERE b.status = 'posted' AND b.period_key BETWEEN ${fromKey} AND ${toKey}
          AND (${f.serviceId}::int IS NULL OR r.service_id = ${f.serviceId}) AND (${f.zoneId}::int IS NULL OR s.zone_id = ${f.zoneId}) AND (${f.categoryId}::int IS NULL OR s.category_id = ${f.categoryId})
        GROUP BY sv.name, sv.sort_order, cat.name, z.town
        ORDER BY sv.sort_order, cat.name NULLS LAST, z.town NULLS LAST
      `
    }
    case "tiers": {
      return sql`
        SELECT sv.name AS service_name, l.label, COUNT(DISTINCT b.id)::int AS bills, COALESCE(SUM(l.qty), 0) AS quantity, COALESCE(SUM(l.amount), 0) AS amount,
          ROUND(COALESCE(SUM(l.amount) / NULLIF(SUM(l.qty), 0), 0), 4) AS avg_price
        FROM mun_bill_lines l JOIN mun_bills b ON b.id = l.bill_id JOIN mun_billing_runs r ON r.id = b.run_id JOIN mun_services sv ON sv.id = r.service_id
        WHERE l.kind = 'tier' AND b.status = 'posted' AND b.period_key BETWEEN ${fromKey} AND ${toKey} AND (${f.serviceId}::int IS NULL OR r.service_id = ${f.serviceId})
        GROUP BY sv.name, sv.sort_order, l.label ORDER BY sv.sort_order, MIN(l.sort_order), l.label
      `
    }
    case "aging": {
      const asOf = f.to || new Date().toISOString().slice(0, 10)
      const bills = (await sql`
        SELECT b.id, b.amount, r.due_date, sv.name AS service_name, sv.sort_order,
          COALESCE((SELECT SUM(p.amount) FROM mun_payments p JOIN voucher_header_tbl h ON h.id = p.receipt_id WHERE p.bill_id = b.id AND COALESCE(h.status, 2) <> 3), 0) AS paid
        FROM mun_bills b JOIN mun_billing_runs r ON r.id = b.run_id JOIN mun_services sv ON sv.id = r.service_id JOIN mun_subscriptions s ON s.id = b.subscription_id
        WHERE b.status = 'posted' AND r.bill_date <= ${asOf}::date AND (${f.serviceId}::int IS NULL OR r.service_id = ${f.serviceId}) AND (${f.zoneId}::int IS NULL OR s.zone_id = ${f.zoneId})
      `) as any[]
      const groups = new Map<string, any>()
      const asOfTime = Date.parse(`${asOf}T00:00:00Z`)
      for (const bill of bills) {
        const remaining = round3(num(bill.amount) - num(bill.paid))
        if (remaining <= 0.0005) continue
        const days = Math.floor((asOfTime - Date.parse(`${isoOf(bill.due_date)}T00:00:00Z`)) / 86_400_000)
        const bucket = days <= 0 ? "not_due" : days <= 30 ? "d30" : days <= 60 ? "d60" : days <= 90 ? "d90" : "d90p"
        const row = groups.get(bill.service_name) || { service_name: bill.service_name, sort: Number(bill.sort_order), not_due: 0, d30: 0, d60: 0, d90: 0, d90p: 0, total: 0, bills: 0 }
        row[bucket] = round3(row[bucket] + remaining); row.total = round3(row.total + remaining); row.bills += 1
        groups.set(bill.service_name, row)
      }
      return [...groups.values()].sort((a, b) => a.sort - b.sort)
    }
    case "collections": {
      return sql`
        SELECT h.vch_date::date AS day, COALESCE(u.full_name, u.username, p.insert_user) AS collector, sv.name AS service_name,
          COUNT(DISTINCT p.receipt_id)::int AS receipts, COUNT(DISTINCT p.subscription_id)::int AS subscriptions, COALESCE(SUM(p.amount) FILTER (WHERE NOT p.is_discount), 0) AS amount, COALESCE(SUM(p.amount) FILTER (WHERE p.is_discount), 0) AS discount
        FROM mun_payments p JOIN voucher_header_tbl h ON h.id = p.receipt_id JOIN mun_subscriptions s ON s.id = p.subscription_id JOIN mun_services sv ON sv.id = s.service_id
        LEFT JOIN user_settings u ON u.user_id::text = p.insert_user
        WHERE COALESCE(h.status, 2) <> 3 AND (${f.from}::date IS NULL OR h.vch_date::date >= ${f.from}::date) AND (${f.to}::date IS NULL OR h.vch_date::date <= ${f.to}::date)
          AND (${f.serviceId}::int IS NULL OR s.service_id = ${f.serviceId})
        GROUP BY h.vch_date::date, COALESCE(u.full_name, u.username, p.insert_user), sv.name
        ORDER BY day DESC, collector, sv.name
      `
    }
    case "revenue": {
      return sql`
        SELECT sv.name AS service_name, COALESCE(t.name, '—') AS tariff_name, COUNT(*)::int AS bills, COALESCE(SUM(b.consumption), 0) AS consumption,
          COALESCE(SUM(b.service_amount), 0) AS service_amount, COALESCE(SUM(b.fees_amount), 0) AS fees_amount, COALESCE(SUM(b.amount), 0) AS amount,
          COALESCE(SUM((SELECT SUM(p.amount) FROM mun_payments p JOIN voucher_header_tbl h ON h.id = p.receipt_id WHERE p.bill_id = b.id AND NOT p.is_discount AND COALESCE(h.status, 2) <> 3)), 0) AS collected,
          COALESCE(SUM((SELECT SUM(p.amount) FROM mun_payments p JOIN voucher_header_tbl h ON h.id = p.receipt_id WHERE p.bill_id = b.id AND p.is_discount AND COALESCE(h.status, 2) <> 3)), 0) AS discounted
        FROM mun_bills b JOIN mun_billing_runs r ON r.id = b.run_id JOIN mun_services sv ON sv.id = r.service_id LEFT JOIN mun_tariffs t ON t.id = b.tariff_id
        WHERE b.status = 'posted' AND b.period_key BETWEEN ${fromKey} AND ${toKey} AND (${f.serviceId}::int IS NULL OR r.service_id = ${f.serviceId})
        GROUP BY sv.name, sv.sort_order, t.name ORDER BY sv.sort_order, t.name NULLS LAST
      `
    }
    default:
      throw new MunicipalityError("تقرير غير معروف")
  }
}

/** لوحة مؤشرات البلدية. */
export async function munDashboard() {
  await ensureCollectionTables()
  const now = new Date()
  const thisKey = now.getFullYear() * 100 + now.getMonth() + 1
  const startKey = (() => { const d = new Date(now.getFullYear(), now.getMonth() - 11, 1); return d.getFullYear() * 100 + d.getMonth() + 1 })()
  const [statuses, monthly, collected, open, unread, orders] = await Promise.all([
    sql`SELECT status, COUNT(*)::int AS n FROM mun_subscriptions GROUP BY status`,
    sql`SELECT b.period_key, COALESCE(SUM(b.amount), 0) AS billed, COALESCE(SUM(b.consumption), 0) AS consumption FROM mun_bills b WHERE b.status = 'posted' AND b.period_key BETWEEN ${startKey} AND ${thisKey} GROUP BY b.period_key ORDER BY b.period_key`,
    sql`
      SELECT (EXTRACT(YEAR FROM h.vch_date)::int * 100 + EXTRACT(MONTH FROM h.vch_date)::int) AS period_key, SUM(p.amount) AS collected
      FROM mun_payments p JOIN voucher_header_tbl h ON h.id = p.receipt_id WHERE COALESCE(h.status, 2) <> 3 AND NOT p.is_discount
        AND (EXTRACT(YEAR FROM h.vch_date)::int * 100 + EXTRACT(MONTH FROM h.vch_date)::int) BETWEEN ${startKey} AND ${thisKey}
      GROUP BY 1 ORDER BY 1
    `,
    sql`
      SELECT sv.name AS service_name, COUNT(*)::int AS bills, COALESCE(SUM(x.remaining), 0) AS outstanding, COUNT(*) FILTER (WHERE x.due_date < CURRENT_DATE)::int AS overdue_bills,
        COALESCE(SUM(x.remaining) FILTER (WHERE x.due_date < CURRENT_DATE), 0) AS overdue
      FROM (
        SELECT b.id, r.service_id, r.due_date, b.amount - COALESCE((SELECT SUM(p.amount) FROM mun_payments p JOIN voucher_header_tbl h ON h.id = p.receipt_id WHERE p.bill_id = b.id AND COALESCE(h.status, 2) <> 3), 0) AS remaining
        FROM mun_bills b JOIN mun_billing_runs r ON r.id = b.run_id WHERE b.status = 'posted'
      ) x JOIN mun_services sv ON sv.id = x.service_id
      WHERE x.remaining > 0.0005 GROUP BY sv.name, sv.sort_order ORDER BY sv.sort_order
    `,
    sql`SELECT COUNT(*) FILTER (WHERE r.status = 'pending')::int AS unread, COUNT(*) FILTER (WHERE r.review_required)::int AS review FROM mun_readings r JOIN mun_reading_cycles c ON c.id = r.cycle_id WHERE c.status = 'open'`,
    sql`SELECT COUNT(*)::int AS n FROM mun_dunning_actions WHERE status = 'open' AND kind = 'order'`,
  ])
  const collectedMap = new Map((collected as any[]).map((row) => [Number(row.period_key), round3(num(row.collected))]))
  const billedMap = new Map((monthly as any[]).map((row) => [Number(row.period_key), row]))
  const months: { period_key: number; label: string; billed: number; collected: number; consumption: number }[] = []
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const key = d.getFullYear() * 100 + d.getMonth() + 1
    const row = billedMap.get(key) as any
    months.push({ period_key: key, label: `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(2)}`, billed: round3(num(row?.billed)), collected: collectedMap.get(key) || 0, consumption: round3(num(row?.consumption)) })
  }
  const billed12 = months.reduce((sum, row) => sum + row.billed, 0)
  const collected12 = months.reduce((sum, row) => sum + row.collected, 0)
  const outstanding = (open as any[]).reduce((sum, row) => sum + num(row.outstanding), 0)
  const overdue = (open as any[]).reduce((sum, row) => sum + num(row.overdue), 0)
  return {
    statuses, months, by_service: open,
    kpis: {
      subscribers: (statuses as any[]).reduce((sum, row) => sum + Number(row.n), 0),
      connected: Number((statuses as any[]).find((row) => row.status === "connected")?.n || 0),
      billed_12: round3(billed12), collected_12: round3(collected12), collection_rate: billed12 > 0 ? Math.round((collected12 / billed12) * 1000) / 10 : null,
      outstanding: round3(outstanding), overdue: round3(overdue),
      unread_meters: Number((unread as any[])[0]?.unread || 0), review_readings: Number((unread as any[])[0]?.review || 0),
      open_disconnect_orders: Number((orders as any[])[0]?.n || 0),
    },
  }
}
