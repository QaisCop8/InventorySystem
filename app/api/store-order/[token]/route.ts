import { NextResponse, type NextRequest } from "next/server"
import { clientIp } from "@/lib/rate-limit"
import { GuestOrderError } from "@/lib/restaurant-guest-orders"
import { deviceHasProfile, saveGuestProfile } from "@/lib/guest-profiles"
import { storeCategories, storeCompany, storeItemsPage, storeMenu, storeOrdersForDevice, submitStoreOrder, withStorePoint } from "@/lib/pos-online-orders"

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
    const search = request.nextUrl.searchParams
    // ?items=1&category=&q=&offset=  ⇐ صفحة أصناف (أو ?items=1&ids=1,2 لأصناف السلة)
    if (search.get("items")) {
      return await withStorePoint(token, async (store) => {
        const menu = await storeMenu(store)
        const ids = String(search.get("ids") || "").split(",").map(Number).filter((id) => id > 0)
        const page = storeItemsPage(menu.items, { category: search.get("category"), q: search.get("q"), offset: Number(search.get("offset")) || 0, ids })
        return NextResponse.json(page, { headers })
      })
    }
    return await withStorePoint(token, async (store) => {
      const [company, menu, requests, profile] = await Promise.all([storeCompany(), storeMenu(store), storeOrdersForDevice(store, device), deviceHasProfile(device).catch(() => null)])
      const first = storeItemsPage(menu.items, {})
      return NextResponse.json({
        company, store: { name: store.name, delivery: store.online_delivery, note: store.note },
        currency: menu.currency, paged: true, categories: storeCategories(menu.items), items: first.items, items_total: first.total,
        catalog_count: menu.catalogCount, requests, profile_known: !!profile,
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
    // نافذة أول زيارة: بيانات الزبون للتسويق (lib/guest-profiles.ts)
    if (body?.action === "profile") {
      return await withStorePoint(token, async (store) => NextResponse.json(await saveGuestProfile({ kind: "store", posPointId: store.id, name: store.name }, body, clientIp(request) || ""), { headers }))
    }
    return await withStorePoint(token, async (store) => NextResponse.json(await submitStoreOrder(store, body, clientIp(request) || ""), { headers }))
  } catch (error) {
    return failure(error, "تعذر إرسال الطلب")
  }
}
