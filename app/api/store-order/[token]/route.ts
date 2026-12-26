import { NextResponse, type NextRequest } from "next/server"
import { autoSendMemberCard } from "@/lib/loyalty-card"
import { appOrigin } from "@/lib/company-billing"
import { clientIp } from "@/lib/rate-limit"
import { GuestOrderError } from "@/lib/restaurant-guest-orders"
import { deviceHasProfile, deviceLoyaltyCard, deviceProfile, linkDeviceToVerifiedPhone, guestProfileStatus, saveGuestProfile, sendGuestProfileOtp, verifyGuestProfileOtp } from "@/lib/guest-profiles"
import { whatsAppOtpReady } from "@/lib/whatsapp-gateway"
import { checkLoyaltySignupOtp, joinLoyaltyWithOtp, loyaltyJoinStatus, sendLoyaltySignupOtp, storeLoyaltyBalance, storeLoyaltyEnabled } from "@/lib/store-loyalty"
import { storeCategories, storeCompany, storeItemsPage, storeMenu, storeOrdersForDevice, submitStoreOrder, withStorePoint } from "@/lib/pos-online-orders"

// الطلب أونلاين من المتجر (عام — بلا جلسة؛ الرمز السري لنقطة البيع هو الصلاحية). lib/pos-online-orders.ts
const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }

function failure(error: unknown, fallback: string) {
  if (error instanceof GuestOrderError) return NextResponse.json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, { status: error.status, headers })
  console.error("store-order", error)
  return NextResponse.json({ error: fallback }, { status: 500, headers })
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const device = request.nextUrl.searchParams.get("device") || ""
    // ?profile=1&device= ⇐ بيانات هذا الجهاز لزر «بياناتي»
    if (request.nextUrl.searchParams.get("profile")) {
      return await withStorePoint(token, async () => NextResponse.json({ profile: await deviceProfile(device) }, { headers }))
    }
    // ?loyalty_card=1&device= ⇐ رقم بطاقة النقاط الذهبية لجوال هذا الجهاز (مربوط بعد التحقق برمز فقط)
    if (request.nextUrl.searchParams.get("loyalty_card")) {
      return await withStorePoint(token, async () => NextResponse.json({ card: await deviceLoyaltyCard(device).catch(() => null) }, { headers }))
    }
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
      const [company, menu, requests, profile, loyalty, whatsappOtp] = await Promise.all([storeCompany(), storeMenu(store), storeOrdersForDevice(store, device), deviceHasProfile(device).catch(() => null), storeLoyaltyEnabled(), whatsAppOtpReady().then(Boolean)])
      const first = storeItemsPage(menu.items, {})
      return NextResponse.json({
        company, store: { name: store.name, delivery: store.online_delivery, note: store.note },
        currency: menu.currency, paged: true, categories: storeCategories(menu.items), items: first.items, items_total: first.total,
        catalog_count: menu.catalogCount, requests, profile_known: !!profile, loyalty_enabled: loyalty, whatsapp_otp: whatsappOtp,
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
    // «رصيد النقاط الذهبية» برقم البطاقة (lib/store-loyalty.ts)
    if (body?.action === "loyalty_balance") {
      return await withStorePoint(token, async () => NextResponse.json(await storeLoyaltyBalance(body.card, clientIp(request) || ""), { headers }))
    }
    // «تفعيل النقاط الذهبية» في نافذة البيانات: رمز تحقق للبريد، ثم الانضمام عند الحفظ (lib/store-loyalty.ts)
    // «طلب عضوية جديد»: الجوال/البريد ⇐ القناة أو «مرتبط مع عضوية موجودة» ⇐ التحقق من الرمز قبل نموذج البيانات
    if (body?.action === "loyalty_join_status") {
      return await withStorePoint(token, async () => NextResponse.json(await loyaltyJoinStatus(body), { headers }))
    }
    if (body?.action === "loyalty_otp_check") {
      return await withStorePoint(token, async () => NextResponse.json(await checkLoyaltySignupOtp(body), { headers }))
    }
    if (body?.action === "loyalty_otp") {
      return await withStorePoint(token, async () => NextResponse.json(await sendLoyaltySignupOtp(body, clientIp(request) || ""), { headers }))
    }
    // جوال مسجّل من جهاز غير مربوط: حالة الرقم ⇐ إرسال رمز (SMS/بريد) ⇐ التحقق وربط الجهاز (lib/guest-profiles.ts)
    if (body?.action === "profile_status") {
      return await withStorePoint(token, async () => NextResponse.json(await guestProfileStatus(String(body.device || ""), body.phone), { headers }))
    }
    if (body?.action === "profile_otp") {
      return await withStorePoint(token, async () => NextResponse.json(await sendGuestProfileOtp(String(body.device || ""), body.phone, body.channel, clientIp(request) || "", body.email), { headers }))
    }
    if (body?.action === "profile_verify") {
      return await withStorePoint(token, async () => NextResponse.json(await verifyGuestProfileOtp(String(body.device || ""), body.phone, body.code), { headers }))
    }
    if (body?.action === "profile") {
      return await withStorePoint(token, async (store) => {
        // عضوية بجوال تحقّق منه برمز واتساب ⇐ الجهاز يُربط بسجل بيانات نفس الجوال (لا تحقق ثانٍ)
        if (body?.loyalty_join === true && body?.loyalty_channel === "whatsapp") {
          await checkLoyaltySignupOtp({ device: body.device, channel: "whatsapp", phone: body.phone, code: body.loyalty_code })
          await linkDeviceToVerifiedPhone(String(body.device || ""), body.phone)
        }
        // البيانات أولاً: جوال مسجّل غير متحقق منه يُرفض قبل إنشاء عضوية النقاط
        const saved = await saveGuestProfile({ kind: "store", posPointId: store.id, name: store.name }, body, clientIp(request) || "")
        const loyalty = body?.loyalty_join === true ? await joinLoyaltyWithOtp(body, Number(store.branch_id) || null) : null
        // عضو جديد ⇐ بطاقته الرقمية لواتساب تلقائياً؛ معرّف العضو لا يُعاد للصفحة العامة
        let cardSent = false
        if (loyalty?.created) cardSent = (await autoSendMemberCard(loyalty.member_id, appOrigin(request))).sent === true
        const { member_id: _memberId, ...loyaltyPublic } = loyalty || ({} as any)
        return NextResponse.json({ ...(saved as object), loyalty: loyalty ? { ...loyaltyPublic, card_sent: cardSent } : null }, { headers })
      })
    }
    return await withStorePoint(token, async (store) => NextResponse.json(await submitStoreOrder(store, body, clientIp(request) || ""), { headers }))
  } catch (error) {
    return failure(error, "تعذر إرسال الطلب")
  }
}
