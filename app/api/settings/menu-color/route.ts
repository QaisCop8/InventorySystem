import { type NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"

// لون خلفية القائمة الجانبية لكل مستخدم (user_settings.menu_color) — المستخدم من الجلسة فقط.
// "" / NULL = الأبيض الافتراضي. لون الخط يُحسب في الواجهة (contexts/menu-theme-context.tsx).
let columnEnsured: Promise<void> | null = null
const ensureColumn = () => {
  if (!columnEnsured) {
    columnEnsured = (async () => {
      await sql`ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS menu_color VARCHAR(7)`
    })().catch((error: unknown) => { columnEnsured = null; throw error })
  }
  return columnEnsured
}

const cleanColor = (value: unknown): string => {
  const v = String(value ?? "").trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(v) ? v : ""
}

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureColumn()
    const [row] = await sql`SELECT menu_color FROM user_settings WHERE user_id = ${user.user_id} LIMIT 1`
    return NextResponse.json({ color: cleanColor(row?.menu_color), user_id: user.user_id })
  } catch (error) {
    console.error("[menu-color] GET failed:", error)
    return NextResponse.json({ error: "تعذر تحميل لون القائمة" }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureColumn()
    const body = await request.json().catch(() => null)
    const color = cleanColor(body?.color)
    const result = await sql`
      UPDATE user_settings SET menu_color = ${color || null}, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ${user.user_id}
      RETURNING menu_color
    `
    if (!result.length) return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 })
    return NextResponse.json({ color: cleanColor(result[0].menu_color) })
  } catch (error) {
    console.error("[menu-color] PUT failed:", error)
    return NextResponse.json({ error: "تعذر حفظ لون القائمة" }, { status: 500 })
  }
}
