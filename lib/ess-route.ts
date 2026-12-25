import { NextResponse, type NextRequest } from "next/server"
import { ESS_COOKIE, EssError, withEssSession, type EssEmployee } from "@/lib/employee-self-service"

// غلاف مسارات /api/ess/* (عامة في middleware): يفتح جلسة الموظف من كوكي ess_token ويحوّل الأخطاء إلى JSON.
export async function essRoute(request: NextRequest, label: string, fn: (employee: EssEmployee) => Promise<unknown>) {
  try {
    const result = await withEssSession(request.cookies.get(ESS_COOKIE)?.value, fn)
    return result instanceof Response ? result : NextResponse.json(result, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    if (error instanceof EssError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error(`[ess/${label}]`, error)
    return NextResponse.json({ error: "تعذر تنفيذ الطلب" }, { status: 500 })
  }
}
