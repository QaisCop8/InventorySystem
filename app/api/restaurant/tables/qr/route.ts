import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { authorizeFile, authorizeFileRead } from "@/lib/file-permissions"
import { errorStatus } from "@/lib/restaurant"
import { ensureGuestOrderTables, tableQrToken } from "@/lib/restaurant-guest-orders"

// روابط QR للطاولات (الطلب الذاتي): GET ?location_id= أو ?table_id= ⇐ [{id, name, location_name, path}]؛
// POST {table_id, regenerate:true} ⇐ رمز جديد (يبطل البطاقة المطبوعة سابقاً)
export async function GET(request: NextRequest) {
  try {
    const permission = await authorizeFileRead(request, ["restaurant-tables"])
    if (!permission.ok) return permission.response
    await ensureGuestOrderTables()
    const locationId = Number(request.nextUrl.searchParams.get("location_id")) || 0
    const tableId = Number(request.nextUrl.searchParams.get("table_id")) || 0
    const rows = await sql`
      SELECT t.id, t.name, l.name AS location_name, l.guest_ordering
      FROM restaurant_tables_tbl t JOIN restaurant_locations_tbl l ON l.id = t.location_id
      WHERE t.status = 1 AND l.status <> 3
        AND (${tableId} = 0 OR t.id = ${tableId}) AND (${locationId} = 0 OR t.location_id = ${locationId})
      ORDER BY l.sort_order, l.name, t.sort_order, t.name` as any[]
    const tables = []
    for (const row of rows) tables.push({ id: Number(row.id), name: row.name, location_name: row.location_name, guest_ordering: row.guest_ordering === true, path: `/t/${await tableQrToken(Number(row.id))}` })
    return NextResponse.json({ tables })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل رموز الطاولات" }, { status: errorStatus(error) })
  }
}

export async function POST(request: NextRequest) {
  try {
    const permission = await authorizeFile(request, "restaurant-tables", "update")
    if (!permission.ok) return permission.response
    const body = await request.json().catch(() => ({}))
    const tableId = Number(body?.table_id) || 0
    if (!tableId) return NextResponse.json({ error: "الطاولة غير محددة" }, { status: 400 })
    return NextResponse.json({ path: `/t/${await tableQrToken(tableId, true)}` })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر إنشاء رمز جديد" }, { status: errorStatus(error) })
  }
}
