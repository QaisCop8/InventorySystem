import { NextResponse, type NextRequest } from "next/server"
import { autoSendMemberCard } from "@/lib/loyalty-card"
import { appOrigin } from "@/lib/company-billing"
import { clientIp } from "@/lib/rate-limit"
import { deviceHasProfile, deviceLoyaltyCard, deviceProfile, linkDeviceToVerifiedPhone, guestProfileStatus, saveGuestProfile, sendGuestProfileOtp, verifyGuestProfileOtp } from "@/lib/guest-profiles"
import { whatsAppOtpReady } from "@/lib/whatsapp-gateway"
import { checkLoyaltySignupOtp, joinLoyaltyWithOtp, loyaltyJoinStatus, sendLoyaltySignupOtp, storeLoyaltyBalance, storeLoyaltyEnabled } from "@/lib/store-loyalty"
import { GuestOrderError, guestCompany, guestMenu, guestRequestsForDevice, submitGuestRequest, withGuestTable } from "@/lib/restaurant-guest-orders"

// الطلب الذاتي عبر QR (عام — بلا جلسة؛ الرمز السري للطاولة هو الصلاحية). lib/restaurant-guest-orders.ts
const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }

function failure(error: unknown, fallback: string) {
  if (error instanceof GuestOrderError) return NextResponse.json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, { status: error.status, headers })
  console.error("table-order", error)
  return NextResponse.json({ error: fallback }, { status: 500, headers })
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const device = request.nextUrl.searchParams.get("device") || ""
    // ?status=1 ⇐ حالة طلبات هذا الجهاز فقط (تحديث دوري خفيف)
    // ?profile=1&device= ⇐ بيانات هذا الجهاز لزر «بياناتي»
    if (request.nextUrl.searchParams.get("profile")) {
      return await withGuestTable(token, async () => NextResponse.json({ profile: await deviceProfile(device) }, { headers }))
    }
    // ?loyalty_card=1&device= ⇐ رقم بطاقة النقاط الذهبية لجوال هذا الجهاز (مربوط بعد التحقق برمز فقط)
    if (request.nextUrl.searchParams.get("loyalty_card")) {
      return await withGuestTable(token, async () => NextResponse.json({ card: await deviceLoyaltyCard(device).catch(() => null) }, { headers }))
    }
    if (request.nextUrl.searchParams.get("status")) {
      return await withGuestTable(token, async (table) => NextResponse.json({ requests: await guestRequestsForDevice(table, device) }, { headers }))
    }
    return await withGuestTable(token, async (table) => {
      const [company, menu, requests, profile, loyalty, whatsappOtp] = await Promise.all([guestCompany(), guestMenu(table), guestRequestsForDevice(table, device), deviceHasProfile(device).catch(() => null), storeLoyaltyEnabled(), whatsAppOtpReady().then(Boolean)])
      return NextResponse.json({
        company, table: { name: table.name, location: table.location_name, takeaway: table.takeaway }, currency: menu.currency, items: menu.items, catalog_count: menu.catalogCount, menu_diag: menu.diag || null, requests, profile_known: !!profile, loyalty_enabled: loyalty, whatsapp_otp: whatsappOtp,
      }, { headers })
    })
  } catch (error) {
    return failure(error, "تعذر تحميل القائمة")
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const body = await request.json().catch(() => ({}))
    // نافذة أول زيارة: بيانات الزبون للتسويق (lib/guest-profiles.ts)
    // «رصيد النقاط الذهبية» برقم البطاقة (lib/store-loyalty.ts)
    if (body?.action === "loyalty_balance") {
      return await withGuestTable(token, async () => NextResponse.json(await storeLoyaltyBalance(body.card, clientIp(request) || ""), { headers }))
    }
    // «تفعيل النقاط الذهبية» في نافذة البيانات: رمز تحقق للبريد، ثم الانضمام عند الحفظ (lib/store-loyalty.ts)
    // «طلب عضوية جديد»: الجوال/البريد ⇐ القناة أو «مرتبط مع عضوية موجودة» ⇐ التحقق من الرمز قبل نموذج البيانات
    if (body?.action === "loyalty_join_status") {
      return await withGuestTable(token, async () => NextResponse.json(await loyaltyJoinStatus(body), { headers }))
    }
    if (body?.action === "loyalty_otp_check") {
      return await withGuestTable(token, async () => NextResponse.json(await checkLoyaltySignupOtp(body), { headers }))
    }
    if (body?.action === "loyalty_otp") {
      return await withGuestTable(token, async () => NextResponse.json(await sendLoyaltySignupOtp(body, clientIp(request) || ""), { headers }))
    }
    // جوال مسجّل من جهاز غير مربوط: حالة الرقم ⇐ إرسال رمز (SMS/بريد) ⇐ التحقق وربط الجهاز (lib/guest-profiles.ts)
    if (body?.action === "profile_status") {
      return await withGuestTable(token, async () => NextResponse.json(await guestProfileStatus(String(body.device || ""), body.phone), { headers }))
    }
    if (body?.action === "profile_otp") {
      return await withGuestTable(token, async () => NextResponse.json(await sendGuestProfileOtp(String(body.device || ""), body.phone, body.channel, clientIp(request) || "", body.email), { headers }))
    }
    if (body?.action === "profile_verify") {
      return await withGuestTable(token, async () => NextResponse.json(await verifyGuestProfileOtp(String(body.device || ""), body.phone, body.code), { headers }))
    }
    if (body?.action === "profile") {
      return await withGuestTable(token, async (table) => {
        // عضوية بجوال تحقّق منه برمز واتساب ⇐ الجهاز يُربط بسجل بيانات نفس الجوال (لا تحقق ثانٍ)
        if (body?.loyalty_join === true && body?.loyalty_channel === "whatsapp") {
          await checkLoyaltySignupOtp({ device: body.device, channel: "whatsapp", phone: body.phone, code: body.loyalty_code })
          await linkDeviceToVerifiedPhone(String(body.device || ""), body.phone)
        }
        // البيانات أولاً: جوال مسجّل غير متحقق منه يُرفض قبل إنشاء عضوية النقاط
        const saved = await saveGuestProfile({ kind: "table", locationId: table.location_id, tableId: table.id, name: table.location_name }, body, clientIp(request) || "")
        const loyalty = body?.loyalty_join === true ? await joinLoyaltyWithOtp(body, table.branch_id) : null
        // عضو جديد ⇐ بطاقته الرقمية لواتساب تلقائياً؛ معرّف العضو لا يُعاد للصفحة العامة
        let cardSent = false
        if (loyalty?.created) cardSent = (await autoSendMemberCard(loyalty.member_id, appOrigin(request))).sent === true
        const { member_id: _memberId, ...loyaltyPublic } = loyalty || ({} as any)
        return NextResponse.json({ ...(saved as object), loyalty: loyalty ? { ...loyaltyPublic, card_sent: cardSent } : null }, { headers })
      })
    }
    return await withGuestTable(token, async (table) => NextResponse.json(await submitGuestRequest(table, body, clientIp(request) || ""), { headers }))
  } catch (error) {
    return failure(error, "تعذر إرسال الطلب")
  }
}
