import { type NextRequest, NextResponse } from "next/server"
import { logFailedLoginAttempt } from "@/lib/auth"
import { resolveCurrentDbName } from "@/lib/database"
import { lockSession, setSessionLocked, verifySessionPassword } from "@/lib/session-lock"

// 5 محاولات خاطئة لنفس المستخدم ⇐ انتظار دقيقة (الحد بعنوان IP في lib/rate-limit.ts واسع: مكتب كامل خلف عنوان واحد يفتح شاشاته معاً)
const MAX_FAILURES = 5
const WAIT_MS = 60_000
const failures = new Map<string, { count: number; until: number }>()

export async function POST(request: NextRequest) {
  try {
    const session = await lockSession(request)
    if (!session) return NextResponse.json({ error: "انتهت الجلسة — سجّل الدخول من جديد" }, { status: 401 })
    const key = `${await resolveCurrentDbName()}:${session.userId}`
    const now = Date.now()
    if (failures.size > 5_000) for (const [name, item] of failures) if (item.until <= now) failures.delete(name)
    const previous = failures.get(key)
    const recent = previous && previous.until > now ? previous : { count: 0, until: 0 }
    if (recent.count >= MAX_FAILURES) return NextResponse.json({ error: "محاولات كثيرة — حاول بعد دقيقة" }, { status: 429 })

    // تُحسب قبل التحقق حتى لا تتجاوز محاولات متزامنة الحد
    failures.set(key, { count: recent.count + 1, until: now + WAIT_MS })
    const body = await request.json().catch(() => ({}))
    if (!(await verifySessionPassword(session.userId, String(body?.password || "")))) {
      await logFailedLoginAttempt({
        username: String(session.userId), failureReason: "unlock_invalid_password",
        ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown", userAgent: request.headers.get("user-agent") || undefined,
      }).catch(() => undefined)
      return NextResponse.json({ error: "كلمة المرور غير صحيحة" }, { status: 403 })
    }
    failures.delete(key)
    await setSessionLocked(session, false)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[auth/unlock] failed:", error)
    return NextResponse.json({ error: "تعذّر التحقق من كلمة المرور حالياً، حاول مرة أخرى" }, { status: 500 })
  }
}
