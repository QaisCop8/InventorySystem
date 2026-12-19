import { NextRequest, NextResponse } from "next/server"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { GuestOrderError } from "@/lib/restaurant-guest-orders"
import { deleteGuestProfile, listGuestProfiles, profilesForMessaging, updateGuestProfile, type GuestProfileFilters } from "@/lib/guest-profiles"
import { getSmsSettings, logSms, normalizeMobile, sendSmsRaw } from "@/lib/sms"

// شاشة «بيانات زبائن QR» (من القائمة ومن الكاشير والمطعم): عرض/تعديل/حذف + إرسال SMS جماعي.
// واتساب يُفتح من المتصفح (wa.me) — الخادم يعيد مفتاح الدولة من إعدادات SMS فقط.
function failure(error: unknown) {
  if (error instanceof GuestOrderError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error("guest-profiles", error)
  return NextResponse.json({ error: "تعذر تنفيذ العملية" }, { status: 500 })
}

/** {اسم} {الاسم_الأول} في نص الرسالة */
function renderGuestMessage(template: string, name: string) {
  return template.split("{اسم}").join(name).split("{الاسم_الأول}").join(name.split(/\s+/)[0] || name)
}

export async function GET(request: NextRequest) {
  const auth = await authorizeTransaction(request, "guest_profiles", "view")
  if (!auth.ok) return auth.response
  try {
    const search = request.nextUrl.searchParams
    const filters: GuestProfileFilters = {
      search: search.get("q") || "", birthday: (search.get("birthday") || "") as GuestProfileFilters["birthday"],
      source: search.get("source") || "", consent: (search.get("consent") || "") as GuestProfileFilters["consent"],
    }
    const [rows, sms] = await Promise.all([listGuestProfiles(filters), getSmsSettings()])
    return NextResponse.json({ rows, country_code: sms.country_code, sms_ready: Boolean(sms.enabled && sms.send_link.trim()) })
  } catch (error) {
    return failure(error)
  }
}

export async function PUT(request: NextRequest) {
  const auth = await authorizeTransaction(request, "guest_profiles", "update")
  if (!auth.ok) return auth.response
  try {
    const body = await request.json().catch(() => ({}))
    const id = Number(body.id) || 0
    if (!id) throw new GuestOrderError("الزبون غير محدد")
    await updateGuestProfile(id, body)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return failure(error)
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await authorizeTransaction(request, "guest_profiles", "delete")
  if (!auth.ok) return auth.response
  try {
    const id = Number(request.nextUrl.searchParams.get("id")) || 0
    if (!id) throw new GuestOrderError("الزبون غير محدد")
    await deleteGuestProfile(id)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return failure(error)
  }
}

/** POST {ids, message} ⇐ SMS لكل زبون موافق على الرسائل؛ يُسجَّل في سجل الرسائل */
export async function POST(request: NextRequest) {
  const auth = await authorizeTransaction(request, "guest_profiles", "create")
  if (!auth.ok) return auth.response
  try {
    const body = await request.json().catch(() => ({}))
    const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter((id: number) => id > 0).slice(0, 2000)
    const message = String(body.message || "").trim()
    if (!ids.length) throw new GuestOrderError("اختر زبوناً واحداً على الأقل")
    if (!message) throw new GuestOrderError("اكتب نص الرسالة")
    const settings = await getSmsSettings()
    if (!settings.send_link.trim()) throw new GuestOrderError("لم يُعرَّف رابط إرسال الرسائل في إعدادات SMS")
    const rows = await profilesForMessaging(ids)
    let sent = 0, skipped = 0
    const failed: { name: string; error: string }[] = []
    for (const row of rows) {
      if (!row.consent_sms) { skipped++; continue }
      const text = renderGuestMessage(message, String(row.name))
      const result = await sendSmsRaw(String(row.phone), text, settings)
      await logSms({ docKey: "guest_profile", documentId: Number(row.id), partyName: String(row.name), mobile: normalizeMobile(String(row.phone), settings.country_code), message: text, result, userId: auth.userId }).catch(() => {})
      if (result.sent) sent++
      else failed.push({ name: String(row.name), error: result.error || "" })
    }
    return NextResponse.json({ ok: true, sent, skipped, failed })
  } catch (error) {
    return failure(error)
  }
}
