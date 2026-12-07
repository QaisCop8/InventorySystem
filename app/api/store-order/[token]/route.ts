import { NextResponse, type NextRequest } from "next/server"
import { clientIp } from "@/lib/rate-limit"
import { GuestOrderError } from "@/lib/restaurant-guest-orders"
import { storeCompany, storeMenu, storeOrdersForDevice, submitStoreOrder, withStorePoint } from "@/lib/pos-online-orders"

// الطلب أونلاين من المتجر (عام — بلا جلسة؛ الرمز السري لنقطة البيع هو الصلاحية). lib/pos-online-orders.ts
const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }

function failure(error: unknown, fallback: string) {
  if (error instanceof GuestOrderError) return NextResponse.json({ error: error.message }, { status: error.status, headers })
  console.error("store-order", error)
  return NextResponse.json({ error: fallback }, { status: 500, headers })
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const device = request.nextUrl.searchParams.get("device") || ""
    if (request.nextUrl.searchParams.get("status")) {
      return await withStorePoint(token, async (store) => NextResponse.json({ requests: await storeOrdersForDevice(store, device) }, { headers }))
    }
    return await withStorePoint(token, async (store) => {
      const [company, menu, requests] = await Promise.all([storeCompany(), storeMenu(store), storeOrdersForDevice(store, device)])
      return NextResponse.json({
        company, store: { name: store.name, delivery: store.online_delivery, note: store.note },
        currency: menu.currency, items: menu.items, catalog_count: menu.catalogCount, requests,
      }, { headers })
    })
  } catch (error) {
    return failure(error, "تعذر تحميل المتجر")
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const body = await request.json().catch(() => ({}))
    return await withStorePoint(token, async (store) => NextResponse.json(await submitStoreOrder(store, body, clientIp(request) || ""), { headers }))
  } catch (error) {
    return failure(error, "تعذر إرسال الطلب")
  }
}
