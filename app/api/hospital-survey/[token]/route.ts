import { NextResponse, type NextRequest } from "next/server"
import { isPortalTenantDb, withTenantDb } from "@/lib/database"
import { HospitalError } from "@/lib/hospitals"
import { publicSurvey, submitSurvey } from "@/lib/hospital-support"
import { parseGuestToken } from "@/lib/restaurant-guest-orders"

// استبيان رضا المرضى (عام — بلا جلسة): الرمز = قاعدة الشركة + سر عشوائي، والسر مخزَّن مُجزّأً (lib/hospital-support.ts)
const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }

async function withSurvey<T>(token: string, fn: (secret: string) => Promise<T>) {
  const parsed = parseGuestToken(token)
  if (!parsed || !(await isPortalTenantDb(parsed.dbName))) throw new HospitalError("رابط الاستبيان غير صالح")
  return withTenantDb(parsed.dbName, () => fn(parsed.secret))
}

function failure(error: unknown, fallback: string) {
  if (error instanceof HospitalError) return NextResponse.json({ error: error.message }, { status: 400, headers })
  console.error("hospital-survey", error)
  return NextResponse.json({ error: fallback }, { status: 500, headers })
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try { return NextResponse.json(await withSurvey(token, publicSurvey), { headers }) } catch (error) { return failure(error, "تعذر تحميل الاستبيان") }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const body = await request.json().catch(() => ({}))
    return NextResponse.json(await withSurvey(token, (secret) => submitSurvey(secret, body?.answers || {})), { headers })
  } catch (error) { return failure(error, "تعذر حفظ الإجابات") }
}
