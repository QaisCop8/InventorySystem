import { type NextRequest, NextResponse } from "next/server"
import { isWhatsAppConfigured, sendDocumentFile } from "@/lib/whatsapp-service"
import { sendWhatsAppDocument, whatsAppDocsReady } from "@/lib/whatsapp-gateway"
import { appOrigin } from "@/lib/company-billing"
import { getSessionUser } from "@/lib/tenant-auth"
import sql from "@/lib/database"
import { hasEffectivePermission } from "@/lib/permissions"
import { reportDefinitionFor, reportPermissionNameForTitle } from "@/lib/report-permission-definitions"

const MAX_BYTES = 15 * 1024 * 1024

// GET: هل الإرسال المباشر عبر WhatsApp Business متاح؟ (وإلا تستخدم الواجهة المشاركة/التنزيل + wa.me)
export async function GET(request: NextRequest) {
  const user = await getSessionUser(request)
  if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
  // إعدادات واتساب الجديدة (إعدادات الرسائل ⇐ واتساب) أولاً، ثم ربط WhatsApp Business القديم
  if (await whatsAppDocsReady()) return NextResponse.json({ configured: true, provider: "gateway" })
  return NextResponse.json({ configured: await isWhatsAppConfigured().catch(() => false) })
}

// POST (multipart): phone, file (PDF), filename, caption, recipient
export async function POST(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const form = await request.formData()
    const reportKey = String(form.get("report_key") || "").trim()
    if (reportKey) {
      const definition = reportDefinitionFor(reportKey)
      if (!definition) return NextResponse.json({ error: "التقرير غير معروف" }, { status: 400 })
      const names = [reportPermissionNameForTitle(definition.title, "access"), reportPermissionNameForTitle(definition.title, "whatsapp")]
      const permissions = await sql`SELECT id, name FROM access_list WHERE name = ANY(${names}::text[])`
      if (permissions.length !== names.length) return NextResponse.json({ error: "صلاحيات التقرير غير معرفة" }, { status: 403 })
      for (const permission of permissions) {
        if (!(await hasEffectivePermission(user.user_id, Number(permission.id), Number(request.headers.get("x-branch-id") || 0) || null))) {
          return NextResponse.json({ error: "لا توجد لديك صلاحية إرسال هذا التقرير عبر واتساب" }, { status: 403 })
        }
      }
    }
    const phone = String(form.get("phone") || "").trim()
    const file = form.get("file")
    if (!phone) return NextResponse.json({ error: "رقم الهاتف مطلوب" }, { status: 400 })
    if (!(file instanceof Blob) || !file.size) return NextResponse.json({ error: "الملف مطلوب" }, { status: 400 })
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "حجم الملف أكبر من المسموح (15MB)" }, { status: 400 })
    const filename = String(form.get("filename") || "report.pdf").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 120)
    const caption = String(form.get("caption") || "").slice(0, 1000)
    const recipient = String(form.get("recipient") || "").slice(0, 150) || undefined
    if (await whatsAppDocsReady()) {
      const result = await sendWhatsAppDocument({ phone, blob: file, filename, caption, recipient, publicBase: appOrigin(request), userId: String((user as any).user_id ?? (user as any).id ?? "") || null })
      if (!result.sent) return NextResponse.json({ error: result.error || "تعذر الإرسال عبر واتساب" }, { status: 400 })
      return NextResponse.json({ ok: true, note: result.note })
    }
    const message = await sendDocumentFile(phone, file, filename, caption, recipient)
    return NextResponse.json({ ok: true, id: message.id })
  } catch (error) {
    console.error("[whatsapp] send-document failed", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر إرسال الملف" }, { status: 500 })
  }
}
