import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { GuestOrderError, guestMenu, withGuestTable } from "@/lib/restaurant-guest-orders"

// صورة صنف لقائمة الطلب الذاتي — فقط لأصناف قائمة موقع الطاولة
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const id = Number(request.nextUrl.searchParams.get("id")) || 0
  try {
    return await withGuestTable(token, async (table) => {
      const menu = await guestMenu(table)
      if (!menu.items.some((item) => item.id === id)) return new NextResponse(null, { status: 404 })
      const [row] = await sql`SELECT product_image FROM products WHERE id = ${id}` as any[]
      const value = String(row?.product_image || "").trim()
      if (!value) return new NextResponse(null, { status: 404 })
      if (/^(https?:|\/)/i.test(value)) return NextResponse.redirect(new URL(value, request.url))
      const match = /^data:([^;,]+);base64,([\s\S]*)$/.exec(value)
      const mime = match ? match[1] : "image/bmp"
      if (!/^image\//.test(mime)) return new NextResponse(null, { status: 404 })
      return new NextResponse(Buffer.from(match ? match[2] : value, "base64"), { headers: { "Content-Type": mime, "Cache-Control": "public, max-age=600" } })
    })
  } catch (error) {
    if (!(error instanceof GuestOrderError)) console.error("table-order image", error)
    return new NextResponse(null, { status: error instanceof GuestOrderError ? error.status : 500 })
  }
}
