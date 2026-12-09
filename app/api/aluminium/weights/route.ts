import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { ensureAluminiumColumns } from "@/lib/aluminium"

// وزن الوحدة الرئيسية (كغم) لأصناف محددة: ?ids=1,2,3 ⇐ { weights: { "1": 7.2 } } — مجموع الوزن في الفواتير والإرساليات
export async function GET(request: NextRequest) {
  try {
    const ids = [...new Set(String(request.nextUrl.searchParams.get("ids") || "").split(",").map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, 500)
    if (!ids.length) return NextResponse.json({ weights: {} })
    await ensureAluminiumColumns()
    const rows = await sql`SELECT id, weight FROM products WHERE id = ANY(${ids}::int[]) AND COALESCE(weight, 0) > 0` as any[]
    return NextResponse.json({ weights: Object.fromEntries(rows.map((row) => [String(row.id), Number(row.weight)])) })
  } catch (error) {
    console.error("aluminium weights", error)
    return NextResponse.json({ weights: {} })
  }
}
