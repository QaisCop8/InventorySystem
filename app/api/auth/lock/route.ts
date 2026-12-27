import { type NextRequest, NextResponse } from "next/server"
import { lockSession, sessionLockState, setSessionLocked } from "@/lib/session-lock"

const unauthorized = () => NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })

// إعداد «اقفال البرنامج بعد دقيقة» لمستخدم الجلسة، وهل جلسته مقفلة
export async function GET(request: NextRequest) {
  try {
    const session = await lockSession(request)
    return session ? NextResponse.json(await sessionLockState(session)) : unauthorized()
  } catch (error) {
    console.error("[auth/lock] state failed:", error)
    return NextResponse.json({ error: "تعذّر التحقق من الجلسة حالياً، حاول مرة أخرى" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await lockSession(request)
    if (!session) return unauthorized()
    await setSessionLocked(session, true)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[auth/lock] lock failed:", error)
    return NextResponse.json({ error: "تعذر إقفال الشاشة" }, { status: 500 })
  }
}
