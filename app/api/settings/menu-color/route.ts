import { type NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"

// لون خلفية القائمة الجانبية لكل مستخدم (user_settings.menu_color) — المستخدم من الجلسة فقط.
// "" / NULL = الأبيض الافتراضي. اتجاه القائمة (2026-12-09): user_settings.menu_layout = vertical | horizontal.
// لون الخط يُحسب في الواجهة (contexts/menu-theme-context.tsx).
let columnEnsured: Promise<void> | null = null
const ensureColumn = () => {
  if (!columnEnsured) {
    columnEnsured = (async () => {
      await sql`ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS menu_color VARCHAR(7)`
      await sql`ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS menu_layout VARCHAR(12)`
    })().catch((error: unknown) => { columnEnsured = null; throw error })
  }
  return columnEnsured
}

const cleanColor = (value: unknown): string => {
  const v = String(value ?? "").trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(v) ? v : ""
}

const cleanLayout = (value: unknown): "vertical" | "horizontal" => (value === "horizontal" ? "horizontal" : "vertical")

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureColumn()
    const [row] = await sql`SELECT menu_color, menu_layout FROM user_settings WHERE user_id = ${user.user_id} LIMIT 1`
    return NextResponse.json({ color: cleanColor(row?.menu_color), layout: cleanLayout(row?.menu_layout), user_id: user.user_id })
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
    // كل حقل يُحدَّث فقط إن أُرسل: تغيير اللون لا يمسّ الاتجاه والعكس
    const hasColor = body && Object.prototype.hasOwnProperty.call(body, "color")
    const hasLayout = body && Object.prototype.hasOwnProperty.call(body, "layout")
    const color = cleanColor(body?.color)
    const layout = cleanLayout(body?.layout)
    const result = await sql`
      UPDATE user_settings SET
        menu_color = CASE WHEN ${!!hasColor} THEN ${color || null} ELSE menu_color END,
        menu_layout = CASE WHEN ${!!hasLayout} THEN ${layout} ELSE menu_layout END,
        updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ${user.user_id}
      RETURNING menu_color, menu_layout
    `
    if (!result.length) return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 })
    return NextResponse.json({ color: cleanColor(result[0].menu_color), layout: cleanLayout(result[0].menu_layout) })
  } catch (error) {
    console.error("[menu-color] PUT failed:", error)
    return NextResponse.json({ error: "تعذر حفظ لون القائمة" }, { status: 500 })
  }
}
