import { NextRequest, NextResponse } from "next/server"
import { whatsAppDocsReady } from "@/lib/whatsapp-gateway"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { getSessionUser } from "@/lib/tenant-auth"
import { memberCardLink, memberCardMessage, sendMemberCard } from "@/lib/loyalty-card"
import { loyaltyFailure } from "../../../_shared"

// البطاقة الرقمية لعضو. العرض والإرسال لأي مستخدم مسجل (الكاشير يسجّل الأعضاء ويرسل لهم البطاقة، مثل /api/loyalty/lookup)؛
// «رابط جديد» يُبطل البطاقة القديمة ⇐ صلاحية تعديل النقاط الذهبية.
// GET ?url=<رابط مطلق> ⇐ الرابط + نص رسالة واتساب. POST {action:"send", channel: email|sms, url, email?} | {action:"renew"}
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await getSessionUser(request))) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const id = Number((await params).id)
    const link = await memberCardLink(id)
    const url = String(request.nextUrl.searchParams.get("url") || "")
    // whatsapp_api: إرسال مباشر عبر مزوّد واتساب (إعدادات الرسائل ⇐ واتساب) بدل فتح wa.me
    return NextResponse.json({ ...link, message: url ? await memberCardMessage(id, url) : "", whatsapp_api: await whatsAppDocsReady() })
  } catch (error) {
    return loyaltyFailure(error, "تعذر تجهيز البطاقة", "card GET")
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await request.json().catch(() => ({}))
    const id = Number((await params).id)
    if (body?.action === "renew") {
      const authorization = await authorizeTransaction(request, "loyalty", "update")
      if (!authorization.ok) return authorization.response
      return NextResponse.json(await memberCardLink(id, { renew: true }))
    }
    const user: any = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    return NextResponse.json(await sendMemberCard(id, { channel: String(body?.channel || ""), url: String(body?.url || ""), email: body?.email, userId: user?.id != null ? String(user.id) : null }))
  } catch (error) {
    return loyaltyFailure(error, "تعذر إرسال البطاقة", "card POST")
  }
}
