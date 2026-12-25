import { NextRequest, NextResponse } from "next/server"
import { autoSendMemberCard } from "@/lib/loyalty-card"
import { appOrigin } from "@/lib/company-billing"
import { withTenantTransaction } from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"
import { ensureLoyaltyTables, findMember, getLoyaltySettings, LoyaltyError, memberSummary, saveMember } from "@/lib/loyalty"
import { loyaltyFailure } from "../_shared"

// للكاشير والمطعم (أي مستخدم مسجل): GET ?q=جوال/بطاقة ⇐ العضو ورصيده وقيمته ومستواه + قواعد الصرف.
// POST {name, phone} تسجيل سريع من شاشة البيع. ?config=1 ⇐ هل البرنامج مفعل فقط (لإظهار الزر).
const publicConfig = (settings: Awaited<ReturnType<typeof getLoyaltySettings>>) => ({
  enabled: settings.enabled, program_name: settings.program_name, point_value: settings.point_value, min_redeem_points: settings.min_redeem_points,
  max_redeem_percent: settings.max_redeem_percent, earn_amount: settings.earn_amount, earn_points: settings.earn_points,
  can_redeem: Boolean(settings.expense_account_id && settings.point_value > 0),
})

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const settings = await getLoyaltySettings()
    if (request.nextUrl.searchParams.get("config")) return NextResponse.json({ config: publicConfig(settings) })
    if (!settings.enabled) return NextResponse.json({ error: "برنامج النقاط الذهبية غير مفعل" }, { status: 400 })
    await ensureLoyaltyTables()
    const id = Number(request.nextUrl.searchParams.get("id")) || 0
    const q = String(request.nextUrl.searchParams.get("q") || "").trim()
    if (!id && q.length < 4) return NextResponse.json({ error: "أدخل رقم الجوال أو رقم البطاقة" }, { status: 400 })
    const member = await findMember(id ? { id } : { query: q })
    if (!member) return NextResponse.json({ member: null, config: publicConfig(settings) })
    if (member.status !== 1) return NextResponse.json({ error: "عضوية النقاط الذهبية موقوفة" }, { status: 400 })
    const summary = await withTenantTransaction(() => memberSummary(member, settings))
    return NextResponse.json({ member: summary, config: publicConfig(settings) })
  } catch (error) {
    return loyaltyFailure(error, "تعذر البحث عن العضو", "lookup GET")
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const settings = await getLoyaltySettings()
    if (!settings.enabled) throw new LoyaltyError("برنامج النقاط الذهبية غير مفعل")
    await ensureLoyaltyTables()
    const body = await request.json().catch(() => ({}))
    const id = await withTenantTransaction(() => saveMember({ name: body?.name, phone: body?.phone, birth_date: body?.birth_date }, Number(user.user_id) || null))
    const member = await findMember({ id })
    const summary = member ? await withTenantTransaction(() => memberSummary(member, settings)) : null
    // عضو جديد من الكاشير ⇐ بطاقته الرقمية لواتساب تلقائياً
    const card = await autoSendMemberCard(id, appOrigin(request))
    return NextResponse.json({ member: summary, config: publicConfig(settings), card_sent: card.sent === true })
  } catch (error) {
    return loyaltyFailure(error, "تعذر تسجيل العضو", "lookup POST")
  }
}
