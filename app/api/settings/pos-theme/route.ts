import { type NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"
import { sanitizePosTheme } from "@/lib/pos-theme"

// مظهر الكاشير للمستخدم الحالي (lib/pos-theme.ts) — المستخدم من الجلسة فقط.
let columnEnsured: Promise<void> | null = null
const ensureColumn = () => {
  if (!columnEnsured) {
    columnEnsured = (async () => {
      await sql`ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS pos_theme JSONB`
    })().catch((error: unknown) => { columnEnsured = null; throw error })
  }
  return columnEnsured
}

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureColumn()
    const [row] = await sql`SELECT pos_theme FROM user_settings WHERE user_id = ${user.user_id} LIMIT 1`
    return NextResponse.json({ theme: row?.pos_theme ? sanitizePosTheme(row.pos_theme) : null })
  } catch (error) {
    console.error("[pos-theme] GET failed:", error)
    return NextResponse.json({ error: "تعذر تحميل مظهر الكاشير" }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureColumn()
    const body = await request.json().catch(() => null)
    const theme = sanitizePosTheme(body?.theme)
    const result = await sql`
      UPDATE user_settings SET pos_theme = ${JSON.stringify(theme)}::jsonb, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ${user.user_id}
      RETURNING pos_theme
    `
    if (!result.length) return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 })
    return NextResponse.json({ theme: sanitizePosTheme(result[0].pos_theme) })
  } catch (error) {
    console.error("[pos-theme] PUT failed:", error)
    return NextResponse.json({ error: "تعذر حفظ مظهر الكاشير" }, { status: 500 })
  }
}
