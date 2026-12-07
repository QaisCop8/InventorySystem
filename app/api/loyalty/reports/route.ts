import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { ensureLoyaltyTables, getLoyaltySettings, LOYALTY_KIND_LABELS, round2 } from "@/lib/loyalty"
import { loyaltyFailure } from "../_shared"

// تقارير النقاط الذهبية: ?view=summary|balances|movements|expiring &from&to&days
const isDate = (value: string | null) => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value))

export async function GET(request: NextRequest) {
  try {
    const authorization = await authorizeTransaction(request, "loyalty", "view")
    if (!authorization.ok) return authorization.response
    await ensureLoyaltyTables()
    const params = request.nextUrl.searchParams
    const view = params.get("view") || "summary"
    const now = new Date()
    const from = isDate(params.get("from")) ? String(params.get("from")) : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`
    const to = isDate(params.get("to")) ? String(params.get("to")) : now.toISOString().slice(0, 10)
    const settings = await getLoyaltySettings()

    if (view === "summary") {
      const [members, period, byMonth, top] = await Promise.all([
        sql`SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE status = 1)::int active, COALESCE(SUM(points_balance) FILTER (WHERE status = 1), 0)::float8 points,
              COUNT(*) FILTER (WHERE created_at::date BETWEEN ${from} AND ${to})::int joined FROM loyalty_members_tbl`,
        sql`SELECT kind, COALESCE(SUM(points), 0)::float8 points, COALESCE(SUM(amount), 0)::float8 amount, COUNT(*)::int count
            FROM loyalty_ledger_tbl WHERE created_at::date BETWEEN ${from} AND ${to} GROUP BY kind`,
        sql`SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
              COALESCE(SUM(points) FILTER (WHERE kind IN ('earn', 'signup', 'reverse_earn')), 0)::float8 earned,
              COALESCE(-SUM(points) FILTER (WHERE kind IN ('redeem', 'reverse_redeem')), 0)::float8 redeemed,
              COALESCE(-SUM(points) FILTER (WHERE kind = 'expire'), 0)::float8 expired
            FROM loyalty_ledger_tbl WHERE created_at >= date_trunc('month', NOW()) - INTERVAL '11 months' GROUP BY 1 ORDER BY 1`,
        sql`SELECT m.id, m.name, m.phone, COALESCE(SUM(l.amount) FILTER (WHERE l.kind = 'earn'), 0)::float8 - COALESCE(SUM(l.amount) FILTER (WHERE l.kind = 'reverse_earn'), 0)::float8 spend,
              COUNT(DISTINCT l.voucher_id) FILTER (WHERE l.kind = 'earn')::int visits
            FROM loyalty_ledger_tbl l JOIN loyalty_members_tbl m ON m.id = l.member_id
            WHERE l.created_at::date BETWEEN ${from} AND ${to} GROUP BY m.id ORDER BY spend DESC LIMIT 10`,
      ])
      const kinds = Object.fromEntries((period as any[]).map((row) => [row.kind, row]))
      const pts = (kind: string) => Number(kinds[kind]?.points || 0)
      const amt = (kind: string) => Number(kinds[kind]?.amount || 0)
      const earned = pts("earn") + pts("reverse_earn") + pts("signup")
      const redeemed = -(pts("redeem") + pts("reverse_redeem"))
      const redeemedValue = amt("redeem") - amt("reverse_redeem")
      const salesBase = amt("earn") - amt("reverse_earn")
      return NextResponse.json({
        from, to, point_value: settings.point_value,
        members: members[0],
        liability: round2(Number(members[0].points) * settings.point_value),
        earned: round2(earned), redeemed: round2(redeemed), redeemed_value: round2(redeemedValue), expired: round2(-pts("expire")), adjusted: round2(pts("adjust")),
        sales_base: round2(salesBase), cost_percent: salesBase > 0 ? round2(redeemedValue / salesBase * 100) : 0,
        by_month: byMonth, top,
      })
    }

    if (view === "balances") {
      const rows = await sql`
        SELECT m.id, m.name, m.phone, m.card_number, m.status, m.points_balance::float8 points_balance, a.name account_name,
          COALESCE(s.spend, 0)::float8 spend_12m, to_char(s.last_at, 'YYYY-MM-DD') last_activity
        FROM loyalty_members_tbl m
        LEFT JOIN account_tbl a ON a.id = m.account_id
        LEFT JOIN (
          SELECT member_id, SUM(CASE kind WHEN 'earn' THEN amount WHEN 'reverse_earn' THEN -amount ELSE 0 END) FILTER (WHERE created_at >= NOW() - INTERVAL '12 months') spend,
            MAX(created_at) last_at
          FROM loyalty_ledger_tbl GROUP BY member_id
        ) s ON s.member_id = m.id
        ORDER BY m.points_balance DESC, m.id`
      const tiers = settings.tiers.length ? settings.tiers : [{ name: "", min_spend: 0, multiplier: 1 }]
      return NextResponse.json({
        rows: (rows as any[]).map((row) => {
          let tier = tiers[0]
          for (const candidate of tiers) if (Number(row.spend_12m) >= candidate.min_spend) tier = candidate
          return { ...row, tier: tier.name, value: round2(Number(row.points_balance) * settings.point_value) }
        }),
      })
    }

    if (view === "movements") {
      const rows = await sql`
        SELECT l.id, to_char(l.created_at, 'YYYY-MM-DD HH24:MI') created_at, m.name, m.phone, l.kind, l.points::float8 points, l.amount::float8 amount,
          l.balance_after::float8 balance_after, v.vch_code, COALESCE(l.note, '') note, b.branch_name
        FROM loyalty_ledger_tbl l
        JOIN loyalty_members_tbl m ON m.id = l.member_id
        LEFT JOIN voucher_header_tbl v ON v.id = l.voucher_id
        LEFT JOIN branches b ON b.id = l.branch_id
        WHERE l.created_at::date BETWEEN ${from} AND ${to}
        ORDER BY l.id DESC LIMIT 5000`.catch(() => sql`
        SELECT l.id, to_char(l.created_at, 'YYYY-MM-DD HH24:MI') created_at, m.name, m.phone, l.kind, l.points::float8 points, l.amount::float8 amount,
          l.balance_after::float8 balance_after, v.vch_code, COALESCE(l.note, '') note, NULL branch_name
        FROM loyalty_ledger_tbl l JOIN loyalty_members_tbl m ON m.id = l.member_id LEFT JOIN voucher_header_tbl v ON v.id = l.voucher_id
        WHERE l.created_at::date BETWEEN ${from} AND ${to} ORDER BY l.id DESC LIMIT 5000`)
      return NextResponse.json({ rows: (rows as any[]).map((row) => ({ ...row, kind_label: LOYALTY_KIND_LABELS[row.kind] || row.kind })) })
    }

    if (view === "expiring") {
      const days = Math.min(365, Math.max(1, Number(params.get("days")) || 30))
      const rows = await sql`
        SELECT m.id, m.name, m.phone, m.points_balance::float8 points_balance,
          LEAST(m.points_balance, SUM(l.points))::float8 expiring, to_char(MIN(l.expires_at), 'YYYY-MM-DD') first_date
        FROM loyalty_ledger_tbl l JOIN loyalty_members_tbl m ON m.id = l.member_id
        WHERE l.points > 0 AND l.expires_at > CURRENT_DATE AND l.expires_at <= CURRENT_DATE + ${days}::int AND m.status = 1 AND m.points_balance > 0
        GROUP BY m.id ORDER BY MIN(l.expires_at), m.id`
      return NextResponse.json({ rows: (rows as any[]).map((row) => ({ ...row, value: round2(Number(row.expiring) * settings.point_value) })) })
    }
    return NextResponse.json({ error: "تقرير غير معروف" }, { status: 400 })
  } catch (error) {
    return loyaltyFailure(error, "تعذر تحميل التقرير", "reports")
  }
}
