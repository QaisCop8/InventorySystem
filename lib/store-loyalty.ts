import { withTenantTransaction } from "@/lib/database"
import { findMember, getLoyaltySettings, memberSummary } from "@/lib/loyalty"
import { GuestOrderError } from "@/lib/restaurant-guest-orders"

// «رصيد النقاط الذهبية» في صفحة المتجر العامة (/s/<token>): استعلام برقم البطاقة فقط (لا بالجوال)، ويُعاد الاسم الأول والرصيد
// والمستوى فقط — حدّ 20 محاولة لكل IP كل 10 دقائق لمنع تخمين أرقام البطاقات.
const tries = new Map<string, { count: number; resetAt: number }>()

function allow(ip: string) {
  const now = Date.now()
  if (tries.size > 5000) for (const [key, entry] of tries) if (entry.resetAt <= now) tries.delete(key)
  const entry = tries.get(ip)
  if (!entry || entry.resetAt <= now) { tries.set(ip, { count: 1, resetAt: now + 10 * 60_000 }); return true }
  entry.count += 1
  return entry.count <= 20
}

export async function storeLoyaltyEnabled() {
  try { return (await getLoyaltySettings()).enabled } catch { return false }
}

export async function storeLoyaltyBalance(cardRaw: unknown, ip: string) {
  const card = String(cardRaw ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).trim().slice(0, 30)
  if (card.length < 4) throw new GuestOrderError("أدخل رقم البطاقة")
  if (!allow(ip || "unknown")) throw new GuestOrderError("محاولات كثيرة — حاول بعد دقائق", 429)
  const settings = await getLoyaltySettings()
  if (!settings.enabled) throw new GuestOrderError("برنامج النقاط غير مفعّل")
  const member = await findMember({ query: card })
  // findMember يطابق الجوال أيضاً — هنا رقم البطاقة فقط
  if (!member || String((member as any).card_number) !== card) throw new GuestOrderError("رقم البطاقة غير موجود", 404)
  if ((member as any).status !== 1) throw new GuestOrderError("البطاقة موقوفة")
  const summary: any = await withTenantTransaction(() => memberSummary(member, settings))
  return {
    program_name: settings.program_name,
    first_name: String(summary.name || "").trim().split(/\s+/)[0] || "",
    points: Number(summary.points_balance) || 0,
    value: Number(summary.value) || 0,
    tier: summary.tier || null,
    next_tier: summary.next_tier || null,
    expiring_soon: summary.expiring_soon || null,
    min_redeem_points: settings.min_redeem_points,
  }
}
