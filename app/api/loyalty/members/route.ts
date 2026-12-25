import { NextRequest, NextResponse } from "next/server"
import { autoSendMemberCard } from "@/lib/loyalty-card"
import { appOrigin } from "@/lib/company-billing"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { ensureLoyaltyTables, normalizePhone, saveMember } from "@/lib/loyalty"
import { loyaltyFailure } from "../_shared"

// أعضاء النقاط الذهبية: GET بحث (اسم/جوال/بطاقة) مع الرصيد، POST إضافة/تعديل عضو
export async function GET(request: NextRequest) {
  try {
    const authorization = await authorizeTransaction(request, "loyalty", "view")
    if (!authorization.ok) return authorization.response
    await ensureLoyaltyTables()
    const params = request.nextUrl.searchParams
    const q = String(params.get("q") || "").trim()
    const phone = normalizePhone(q)
    const limit = Math.min(500, Math.max(1, Number(params.get("limit")) || 200))
    const like = `%${q}%`
    const rows = await sql`
      SELECT m.id, m.phone, m.card_number, m.name, m.account_id, a.name account_name, to_char(m.birth_date, 'YYYY-MM-DD') birth_date,
        m.points_balance::float8 points_balance, m.status, COALESCE(m.notes, '') notes, to_char(m.created_at, 'YYYY-MM-DD') created_at,
        (SELECT to_char(MAX(l.created_at), 'YYYY-MM-DD') FROM loyalty_ledger_tbl l WHERE l.member_id = m.id) last_activity
      FROM loyalty_members_tbl m LEFT JOIN account_tbl a ON a.id = m.account_id
      WHERE ${q === ""} OR m.name ILIKE ${like} OR m.card_number ILIKE ${like} OR (${phone.length >= 3} AND m.phone LIKE ${`%${phone}%`})
      ORDER BY m.id DESC LIMIT ${limit}`
    const totals = (await sql`SELECT COUNT(*)::int members, COALESCE(SUM(points_balance), 0)::float8 points FROM loyalty_members_tbl WHERE status = 1`)[0]
    return NextResponse.json({ rows, totals })
  } catch (error) {
    return loyaltyFailure(error, "تعذر تحميل الأعضاء", "members GET")
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    const authorization = await authorizeTransaction(request, "loyalty", Number(body?.id) ? "update" : "create")
    if (!authorization.ok) return authorization.response
    await ensureLoyaltyTables()
    const id = await withTenantTransaction(() => saveMember({ ...body, branch_id: authorization.branchId }, Number(authorization.userId) || null))
    // عضو جديد ⇐ بطاقته الرقمية لواتساب تلقائياً (إن كان واتساب مفعّلاً في إعدادات الرسائل)
    const card = Number(body?.id) ? null : await autoSendMemberCard(id, appOrigin(request))
    return NextResponse.json({ id, card_sent: card?.sent === true, card_error: card && !card.sent && !(card as any).skipped ? card.error || null : null })
  } catch (error) {
    return loyaltyFailure(error, "تعذر حفظ العضو", "members POST")
  }
}
