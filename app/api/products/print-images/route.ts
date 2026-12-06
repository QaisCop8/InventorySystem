import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"

// صور الأصناف لطباعة السندات («طباعة صورة الصنف» في إعدادات الطباعة): أسطر السندات لا تحمل الصور،
// فتُجلب عند الطباعة فقط لأصناف السند (حتى 200 صنف)
export async function POST(request: NextRequest) {
  try {
    if (!(await getSessionUser(request))) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    const ids = [...new Set((Array.isArray(body?.ids) ? body.ids : []).map(Number).filter((id: number) => Number.isInteger(id) && id > 0))].slice(0, 200) as number[]
    if (!ids.length) return NextResponse.json({ images: {} })
    const rows = await sql`SELECT id, product_image FROM products WHERE id = ANY(${ids}::int[]) AND product_image IS NOT NULL AND product_image <> ''`
    const images: Record<number, string> = {}
    for (const row of rows as any[]) {
      const value = String(row.product_image).trim()
      // صور الشامل القديمة مخزنة base64 بلا بادئة
      images[Number(row.id)] = /^(https?:|data:|\/)/i.test(value) ? value : `data:image/bmp;base64,${value}`
    }
    return NextResponse.json({ images })
  } catch (error) {
    console.error("product print images", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل الصور" }, { status: 500 })
  }
}
