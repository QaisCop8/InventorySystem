import { NextRequest, NextResponse } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { adjustMemberPoints, deleteMember, ensureLoyaltyTables, findMember, LOYALTY_KIND_LABELS, memberSummary } from "@/lib/loyalty"
import { loyaltyFailure } from "../../_shared"

// كشف حركات عضو + ملخصه (GET)، وتعديل نقاط يدوي بسبب (POST {points, note})
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authorization = await authorizeTransaction(request, "loyalty", "view")
    if (!authorization.ok) return authorization.response
    await ensureLoyaltyTables()
    const member = await findMember({ id: Number((await params).id) })
    if (!member) return NextResponse.json({ error: "العضو غير موجود" }, { status: 404 })
    const summary = await withTenantTransaction(() => memberSummary(member))
    const ledger = await sql`
      SELECT l.id, l.kind, l.points::float8 points, l.amount::float8 amount, l.balance_after::float8 balance_after, l.voucher_id, v.vch_code,
        to_char(l.expires_at, 'YYYY-MM-DD') expires_at, COALESCE(l.note, '') note, to_char(l.created_at, 'YYYY-MM-DD HH24:MI') created_at,
        COALESCE(NULLIF(us.full_name, ''), us.username) created_by_name
      FROM loyalty_ledger_tbl l
      LEFT JOIN voucher_header_tbl v ON v.id = l.voucher_id
      LEFT JOIN user_settings us ON us.user_id = l.created_by
      WHERE l.member_id = ${member.id} ORDER BY l.id DESC LIMIT 500`
    return NextResponse.json({ member: summary, ledger: ledger.map((row: any) => ({ ...row, kind_label: LOYALTY_KIND_LABELS[row.kind] || row.kind })) })
  } catch (error) {
    return loyaltyFailure(error, "تعذر تحميل العضو", "member GET")
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authorization = await authorizeTransaction(request, "loyalty", "delete")
    if (!authorization.ok) return authorization.response
    const id = Number((await params).id)
    await withTenantTransaction(() => deleteMember(id))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return loyaltyFailure(error, "تعذر حذف العضو", "member DELETE")
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authorization = await authorizeTransaction(request, "loyalty", "update")
    if (!authorization.ok) return authorization.response
    await ensureLoyaltyTables()
    const id = Number((await params).id)
    const body = await request.json().catch(() => ({}))
    const balance = await withTenantTransaction(() => adjustMemberPoints(id, Number(body?.points), String(body?.note || ""), Number(authorization.userId) || null))
    return NextResponse.json({ balance })
  } catch (error) {
    return loyaltyFailure(error, "تعذر تعديل النقاط", "member adjust")
  }
}
