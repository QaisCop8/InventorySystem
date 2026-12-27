import sql from "@/lib/database"
import { reportAmountSql } from "@/lib/report-currency"

// «عمل اليوم» في الشاشة الرئيسية: شيكات مستحقة، سندات بانتظار الاعتماد، عملاء تأخروا عن الدفع، وأرصدة الصناديق.
// الأرقام بعملة الأساس وبنفس قواعد التقارير: الشيكات كتنبيهات العمل (lib/work-alerts.ts)، التأخر كتقرير تعمير الذمم
// (الرصيد على أحدث الحركات المدينة أولاً)، والصناديق كلوحة التدفق النقدي. الصلاحيات تُفحص في المسار لا هنا.

export type DueCheque = { id: number; incoming: boolean; number: string | null; party: string | null; amount: number; days_late: number }
export type PendingVoucher = { id: number; vch_type: number; type_name: string | null; code: string | null; party: string | null; amount: number }
export type LateCustomer = { account_id: number; customer_id: number | null; name: string; amount: number; days: number }
export type CashBox = { id: number; name: string; balance: number }
export type DashboardToday = {
  cheques: { rows: DueCheque[]; today: number; late: number } | null
  pending: PendingVoucher[]
  late: { rows: LateCustomer[]; count: number; total: number; after_days: number } | null
  cash: { rows: CashBox[]; others: number; others_total: number; total: number } | null
}

const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

/** جدول/عمود لم يُنشأ بعد في شركة لا تستخدم الميزة ⇐ قسم فارغ. أي خطأ آخر يُرفع حتى لا تظهر أصفار كأنها أرقام صحيحة. */
async function optional<T>(load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load()
  } catch (error) {
    if (["42P01", "42703"].includes(String((error as { code?: string })?.code))) return fallback
    throw error
  }
}

export async function loadDueCheques(branchIds: number[], denied: number[]): Promise<NonNullable<DashboardToday["cheques"]>> {
  const rows = await optional(() => sql`
    SELECT c.id, c.cheq_type, c.cheq_num, COALESCE(a.name, NULLIF(BTRIM(c.cheq_owner_name), '')) AS party,
      ABS(c.amount * COALESCE(NULLIF(c.rate, 0), 1))::float AS amount, (CURRENT_DATE - c.due_date::date) AS days_late,
      COUNT(*) FILTER (WHERE c.due_date::date = CURRENT_DATE) OVER () AS today_count, COUNT(*) OVER () AS all_count
    FROM cheques_tbl c
    JOIN voucher_header_tbl vh ON vh.id = c.voucher_id
    LEFT JOIN account_tbl a ON a.id = c.customer_id
    WHERE c.cheq_type IN (1, 2) AND c.status_id IN (1, 2, 3) AND c.due_date::date <= CURRENT_DATE
      AND COALESCE(vh.status, 1) <> 3 AND vh.branch_id = ANY(${branchIds}::int[])
      AND (c.customer_id IS NULL OR c.customer_id <> ALL(${denied}::int[]))
    ORDER BY c.due_date::date DESC, amount DESC, c.id DESC LIMIT 6` as Promise<any[]>, [] as any[])
  const today = num(rows[0]?.today_count)
  return {
    today, late: num(rows[0]?.all_count) - today,
    rows: rows.map((row) => ({ id: Number(row.id), incoming: Number(row.cheq_type) === 1, number: row.cheq_num ?? null, party: row.party ?? null, amount: round(num(row.amount)), days_late: num(row.days_late) })),
  }
}

export async function loadPendingVouchers(branchIds: number[], denied: number[]): Promise<PendingVoucher[]> {
  const rows = await sql`
    SELECT vh.id, vh.vch_type, vt.name AS type_name, vh.vch_code AS code, COALESCE(a.name, NULLIF(BTRIM(vh.customer_name), '')) AS party,
      (vh.amount * COALESCE(NULLIF(vh.rate, 0), 1))::float AS amount
    FROM voucher_header_tbl vh
    LEFT JOIN voucher_types_tbl vt ON vt.id = vh.vch_type
    LEFT JOIN account_tbl a ON a.id = vh.account_id
    WHERE vh.status = 1 AND vh.branch_id = ANY(${branchIds}::int[]) AND (vh.account_id IS NULL OR vh.account_id <> ALL(${denied}::int[]))
    ORDER BY vh.vch_date DESC, vh.id DESC LIMIT 5` as any[]
  return rows.map((row) => ({ id: Number(row.id), vch_type: Number(row.vch_type), type_name: row.type_name ?? null, code: row.code ?? null, party: row.party ?? null, amount: round(num(row.amount)) }))
}

/** المتأخر = ما بقي من الرصيد بعد طرح الحركات المدينة الأحدث من أول فترة في تعمير الذمم (30 يوماً افتراضياً). */
export async function loadLateCustomers(branchIds: number[], denied: number[]): Promise<NonNullable<DashboardToday["late"]>> {
  const [periods, currency] = await Promise.all([
    optional(() => sql`SELECT days FROM aging_periods_tbl WHERE days > 0 ORDER BY order_no, days LIMIT 1` as Promise<any[]>, [] as any[]),
    sql`SELECT id FROM currency WHERE COALESCE(is_active, true) ORDER BY id LIMIT 1` as Promise<any[]>,
  ])
  const afterDays = num(periods[0]?.days) || 30
  const baseId = Number(currency[0]?.id)
  if (!(baseId > 0)) return { rows: [], count: 0, total: 0, after_days: afterDays }
  const amount = reportAmountSql(baseId, baseId)
  const rows = await sql`
    WITH mv AS MATERIALIZED (
      SELECT vjd.account_id, vh.vch_date::date AS d,
        SUM(CASE WHEN vjd.credit_debit = 1 THEN ${sql.unsafe(amount)} ELSE 0 END) AS debit,
        SUM(CASE WHEN vjd.credit_debit = 2 THEN ${sql.unsafe(amount)} ELSE 0 END) AS credit
      FROM voucher_journal_detail_tbl vjd
      JOIN voucher_header_tbl vh ON vh.id = vjd.voucher_id
      JOIN account_tbl a ON a.id = vjd.account_id AND a.type IN (2, 5) AND COALESCE(a.status, 1) <> 3
      WHERE vh.status <> 3 AND vh.vch_date < CURRENT_DATE + 1 AND vh.branch_id = ANY(${branchIds}::int[]) AND a.id <> ALL(${denied}::int[])
      GROUP BY 1, 2
    ), late AS (
      SELECT account_id, SUM(debit - credit) AS balance,
        SUM(debit - credit) - COALESCE(SUM(debit) FILTER (WHERE d > CURRENT_DATE - ${afterDays}::int), 0) AS overdue
      FROM mv GROUP BY account_id
      HAVING SUM(debit - credit) - COALESCE(SUM(debit) FILTER (WHERE d > CURRENT_DATE - ${afterDays}::int), 0) >= 0.01
    ), top AS (
      SELECT *, COUNT(*) OVER () AS all_count, SUM(overdue) OVER () AS all_total FROM late ORDER BY overdue DESC, account_id LIMIT 6
    ), newer AS (
      SELECT mv.account_id, mv.d, SUM(mv.debit) OVER (PARTITION BY mv.account_id ORDER BY mv.d DESC) - mv.debit AS newer_debit
      FROM mv JOIN top ON top.account_id = mv.account_id WHERE mv.debit > 0
    )
    SELECT t.account_id, a.name, t.overdue::float AS overdue, t.all_count, t.all_total::float AS all_total,
      (SELECT c.id FROM customers c WHERE c.account_id = t.account_id ORDER BY c.id LIMIT 1) AS customer_id,
      (SELECT CURRENT_DATE - MIN(n.d) + 1 FROM newer n WHERE n.account_id = t.account_id AND n.newer_debit < t.balance - 0.005) AS days
    FROM top t JOIN account_tbl a ON a.id = t.account_id
    ORDER BY t.overdue DESC, t.account_id` as any[]
  return {
    after_days: afterDays, count: num(rows[0]?.all_count), total: round(num(rows[0]?.all_total)),
    rows: rows.map((row) => ({ account_id: Number(row.account_id), customer_id: row.customer_id == null ? null : Number(row.customer_id), name: String(row.name || ""), amount: round(num(row.overdue)), days: num(row.days) })),
  }
}

/** الصناديق المستخدمة بالقبض/الصرف النقدي في الفروع المعروضة، برصيد الصندوق الكامل (الصندوق الواحد قد يخدم أكثر من فرع). */
export async function loadCashBoxes(branchIds: number[], denied: number[]): Promise<NonNullable<DashboardToday["cash"]>> {
  const rows = await sql`
    WITH boxes AS MATERIALIZED (
      SELECT DISTINCT j.account_id FROM voucher_journal_detail_tbl j JOIN voucher_header_tbl vh ON vh.id = j.voucher_id
      WHERE vh.vch_type IN (4, 5) AND j.journal_type_id = 2 AND j.account_id IS NOT NULL AND COALESCE(vh.status, 1) <> 3
        AND vh.branch_id = ANY(${branchIds}::int[]) AND j.account_id <> ALL(${denied}::int[])
    )
    SELECT a.id, a.name,
      SUM(CASE WHEN j.credit_debit = 1 THEN 1 ELSE -1 END * ABS(COALESCE(j.base_curr_amount, j.amount * COALESCE(NULLIF(j.rate, 0), 1))))::float AS balance
    FROM boxes b JOIN account_tbl a ON a.id = b.account_id
    JOIN voucher_journal_detail_tbl j ON j.account_id = b.account_id
    JOIN voucher_header_tbl vh ON vh.id = j.voucher_id AND COALESCE(vh.status, 1) <> 3 AND vh.vch_date < CURRENT_DATE + 1
    GROUP BY a.id, a.name ORDER BY balance DESC, a.id` as any[]
  const boxes = rows.map((row) => ({ id: Number(row.id), name: String(row.name || ""), balance: round(num(row.balance)) })).filter((row) => Math.abs(row.balance) >= 0.01)
  const shown = boxes.length > 8 ? boxes.slice(0, 7) : boxes
  const sum = (list: CashBox[]) => round(list.reduce((total, row) => total + row.balance, 0))
  return { rows: shown, others: boxes.length - shown.length, others_total: sum(boxes.slice(shown.length)), total: sum(boxes) }
}
