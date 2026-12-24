import { NextResponse } from "next/server"
import { isPortalTenantDb, withTenantDb } from "@/lib/database"
import { parsePortalToken } from "@/lib/customer-portal"
import { readTempFile } from "@/lib/whatsapp-gateway"

// رابط عام مؤقت (ساعتان) لملف سند تُرسله بوابة واتساب (WasenderAPI/UltraMsg/Green-API) — lib/whatsapp-gateway.ts
export async function GET(_request: Request, { params }: { params: Promise<{ token: string; name: string }> }) {
  const { token } = await params
  const parsed = parsePortalToken(token)
  if (!parsed || !(await isPortalTenantDb(parsed.dbName))) return NextResponse.json({ error: "الرابط غير صالح" }, { status: 404 })
  const file = await withTenantDb(parsed.dbName, () => readTempFile(parsed.secret)).catch(() => null)
  if (!file) return NextResponse.json({ error: "انتهت صلاحية الرابط" }, { status: 404 })
  return new NextResponse(new Uint8Array(file.content), {
    headers: {
      "Content-Type": file.mime,
      "Content-Disposition": `inline; filename="${file.filename.replace(/[^\w.-]+/g, "-")}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  })
}
