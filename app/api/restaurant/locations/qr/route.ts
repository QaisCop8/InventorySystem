import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { authorizeFile, authorizeFileRead } from "@/lib/file-permissions"
import { errorStatus } from "@/lib/restaurant"
import { ensureGuestOrderTables, locationQrToken } from "@/lib/restaurant-guest-orders"

// رابط/QR الموقع للطلب السفري لأي زبون (بلا طاولة) — lib/restaurant-guest-orders.ts
// GET ?location_id= ⇐ {id, name, location_name, guest_ordering, path}؛ POST {location_id, regenerate:true} ⇐ رمز جديد (يبطل المنشور سابقاً)
async function linkOf(locationId: number, regenerate = false) {
  await ensureGuestOrderTables()
  const [row] = await sql`SELECT id, name, guest_ordering FROM restaurant_locations_tbl WHERE id = ${locationId} AND status <> 3` as any[]
  if (!row) return null
  return { id: Number(row.id), name: "طلب سفري", location_name: String(row.name), guest_ordering: row.guest_ordering === true, takeaway: true, path: `/t/${await locationQrToken(locationId, regenerate)}` }
}

export async function GET(request: NextRequest) {
  try {
    const permission = await authorizeFileRead(request, ["restaurant-locations"])
    if (!permission.ok) return permission.response
    const link = await linkOf(Number(request.nextUrl.searchParams.get("location_id")) || 0)
    if (!link) return NextResponse.json({ error: "الموقع غير موجود" }, { status: 404 })
    return NextResponse.json(link)
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل رابط الموقع" }, { status: errorStatus(error) })
  }
}

export async function POST(request: NextRequest) {
  try {
    const permission = await authorizeFile(request, "restaurant-locations", "update")
    if (!permission.ok) return permission.response
    const body = await request.json().catch(() => ({}))
    const link = await linkOf(Number(body?.location_id) || 0, body?.regenerate === true)
    if (!link) return NextResponse.json({ error: "الموقع غير موجود" }, { status: 404 })
    return NextResponse.json(link)
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر إنشاء رمز جديد" }, { status: errorStatus(error) })
  }
}
