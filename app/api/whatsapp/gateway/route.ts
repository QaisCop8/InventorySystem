import { NextRequest, NextResponse } from "next/server"
import { getSessionUser } from "@/lib/tenant-auth"
import { createMetaAuthTemplate, publicWhatsAppSettings, saveWhatsAppSettings, sendWhatsAppTest } from "@/lib/whatsapp-gateway"

// واتساب لرموز التحقق (lib/whatsapp-gateway.ts) — GET: الإعدادات بلا الرموز السرية | POST {action}: save | test
const userIdOf = (user: any) => String(user?.user_id ?? user?.id ?? "")

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    return NextResponse.json({ settings: await publicWhatsAppSettings() })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل الإعدادات" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    if (body?.action === "save") {
      await saveWhatsAppSettings(body.settings || {}, userIdOf(user) || null)
      return NextResponse.json({ success: true })
    }
    if (body?.action === "meta_template") {
      return NextResponse.json(await createMetaAuthTemplate(body.name, body.language, userIdOf(user) || null))
    }
    if (body?.action === "test") {
      const mobile = String(body.mobile || "").trim()
      if (!mobile) return NextResponse.json({ error: "أدخل رقم جوال للتجربة" }, { status: 400 })
      const message = String(body.message || "").trim() || "رسالة تجريبية من NoonERP System"
      const result = await sendWhatsAppTest(mobile, message, userIdOf(user) || null)
      return NextResponse.json(result, { status: result.sent ? 200 : 400 })
    }
    return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر التنفيذ" }, { status: 400 })
  }
}
