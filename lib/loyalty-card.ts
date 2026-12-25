import sql, { isPortalTenantDb, resolveCurrentDbName, withTenantDb, withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { ensureLoyaltyTables, findMember, getLoyaltySettings, LoyaltyError, memberSummary, normalizePhone } from "@/lib/loyalty"
import { newPortalSecret, parsePortalToken, portalCompany, portalToken } from "@/lib/customer-portal"
import { isMailConfigured, lastMailError, sendMail } from "@/lib/email"
import { getSmsSettings, sendSmsRaw } from "@/lib/sms"
import { sendWhatsAppImage, sendWhatsAppText, whatsAppDocsReady } from "@/lib/whatsapp-gateway"
import { renderLoyaltyCardPng } from "@/lib/loyalty-card-image"

// البطاقة الرقمية للنقاط الذهبية: رابط ثابت لكل عضو (/card/<db>.<secret>) يعرض باركود رقم البطاقة والرصيد.
// السر محفوظ كما هو (لا مُجزّأً) ليُعاد إرسال الرابط نفسه دون إبطال بطاقة حفظها العميل؛ «رابط جديد» يُبطل القديم.

export function ensureLoyaltyCardColumns() {
  return runSchemaOnce("lib/loyalty-card.ts#columns", async () => {
    await ensureLoyaltyTables()
    await sql`ALTER TABLE loyalty_members_tbl ADD COLUMN IF NOT EXISTS email VARCHAR(190)`
    await sql`ALTER TABLE loyalty_members_tbl ADD COLUMN IF NOT EXISTS card_secret VARCHAR(64)`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_members_card_secret ON loyalty_members_tbl (card_secret) WHERE card_secret IS NOT NULL`
  })
}

const cleanEmail = (value: unknown) => {
  const email = String(value ?? "").trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.slice(0, 190) : ""
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string)

/** رابط البطاقة (مسار نسبي) لعضو، مع توليد السر أول مرة أو عند renew. */
export async function memberCardLink(memberId: number, options: { renew?: boolean } = {}) {
  await ensureLoyaltyCardColumns()
  const member = await findMember({ id: memberId })
  if (!member) throw new LoyaltyError("العضو غير موجود", 404)
  const row = (await sql`SELECT card_secret, COALESCE(email, '') email FROM loyalty_members_tbl WHERE id = ${memberId}`)[0] as any
  let secret = String(row?.card_secret || "")
  if (!secret || options.renew) {
    secret = newPortalSecret()
    await sql`UPDATE loyalty_members_tbl SET card_secret = ${secret}, updated_at = NOW() WHERE id = ${memberId}`
  }
  const settings = await getLoyaltySettings()
  const company = await portalCompany()
  return {
    path: `/card/${portalToken(await resolveCurrentDbName(), secret)}`,
    member: { id: member.id, name: member.name, phone: member.phone, card_number: member.card_number, email: String(row?.email || "") },
    program_name: settings.program_name, company_name: company.name,
  }
}

/** صورة البطاقة (PNG) لعضو — للإرسال على واتساب/البريد */
export async function memberCardPng(memberId: number) {
  const member = await findMember({ id: memberId })
  if (!member) throw new LoyaltyError("العضو غير موجود", 404)
  const settings = await getLoyaltySettings()
  const summary = await withTenantTransaction(() => memberSummary(member, settings))
  const company = await portalCompany()
  return renderLoyaltyCardPng({ company_name: company.name, program_name: settings.program_name, holder: member.name || "", card_number: member.card_number, tier: summary.tier, logo: company.logo })
}

/** واتساب: صورة البطاقة والنص (مع الرابط) تعليقاً عليها؛ إن تعذّرت الصورة (Meta خارج نافذة 24 ساعة، localhost...) يُرسل النص وحده */
async function sendCardOnWhatsApp(link: Awaited<ReturnType<typeof memberCardLink>>, text: string, publicBase: string, userId?: string | null) {
  let png: Buffer | null = null
  try { png = await memberCardPng(link.member.id) } catch (error) { console.error("[loyalty] card image failed", error) }
  if (png) {
    const image = await sendWhatsAppImage({ phone: link.member.phone, png, filename: `card-${link.member.card_number}.png`, caption: text, publicBase, docKey: "loyalty_card", partyName: link.member.name, userId })
    if (image.sent) return { ...image, as: "image" as const }
  }
  const result = await sendWhatsAppText(link.member.phone, text, { docKey: "loyalty_card", partyName: link.member.name, userId: userId || undefined })
  return { ...result, as: "text" as const }
}

function cardMessage(input: { name: string; program: string; company: string; url: string; card: string }) {
  const hello = input.name ? `مرحباً ${input.name}،` : "مرحباً،"
  return `${hello}\nهذه بطاقتك في ${input.program}${input.company ? ` لدى ${input.company}` : ""}.\nرقم البطاقة: ${input.card}\nاعرض الباركود للكاشير عند الدفع لتكسب النقاط وتستخدمها:\n${input.url}`
}

/** نص رسالة واتساب/SMS للبطاقة — url مطلق يبنيه المتصفح من أصل الموقع. */
export async function memberCardMessage(memberId: number, url: string) {
  const link = await memberCardLink(memberId)
  return cardMessage({ name: link.member.name, program: link.program_name, company: link.company_name, url, card: link.member.card_number })
}

export async function sendMemberCard(memberId: number, input: { channel: string; url: string; email?: string; userId?: string | null }) {
  const url = String(input.url || "").trim()
  if (!/^https?:\/\/[^\s]+\/card\/[A-Za-z0-9_.-]+$/.test(url)) throw new LoyaltyError("رابط البطاقة غير صالح")
  const link = await memberCardLink(memberId)
  if (!url.endsWith(link.path)) throw new LoyaltyError("رابط البطاقة لا يخص هذا العضو")
  const text = cardMessage({ name: link.member.name, program: link.program_name, company: link.company_name, url, card: link.member.card_number })

  if (input.channel === "email") {
    const email = cleanEmail(input.email) || link.member.email
    if (!email) throw new LoyaltyError("أدخل بريداً إلكترونياً صحيحاً")
    if (!isMailConfigured()) throw new LoyaltyError("خدمة البريد غير مهيأة على الخادم", 503)
    if (cleanEmail(input.email) && cleanEmail(input.email) !== link.member.email) {
      await sql`UPDATE loyalty_members_tbl SET email = ${email}, updated_at = NOW() WHERE id = ${memberId}`
    }
    const title = `${link.program_name}${link.company_name ? ` — ${link.company_name}` : ""}`
    // صورة البطاقة: مرفقة دائماً، ومعروضة داخل الرسالة من رابطها العام (بريد Gmail يحجب صور data:)
    let png: Buffer | null = null
    try { png = await memberCardPng(memberId) } catch (error) { console.error("[loyalty] card image failed", error) }
    const imageUrl = url.replace("/card/", "/api/portal/card-image/")
    const localhost = /^https?:\/\/(localhost|127\.|0\.0\.0\.0)/i.test(url)
    const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#1f2937">
      <h2 style="color:#14532d;margin:0 0 12px">${escapeHtml(title)}</h2>
      <p>${escapeHtml(link.member.name ? `مرحباً ${link.member.name}،` : "مرحباً،")}</p>
      <p>هذه بطاقتك الرقمية. اعرض الباركود للكاشير عند الدفع لتكسب النقاط وتستخدمها.</p>
      ${png && !localhost ? `<p><img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(link.member.card_number)}" width="460" style="width:100%;max-width:460px;height:auto;border-radius:18px" /></p>` : ""}
      <p style="font-size:18px;letter-spacing:2px"><b dir="ltr">${escapeHtml(link.member.card_number)}</b></p>
      <p><a href="${escapeHtml(url)}" style="display:inline-block;background:#14532d;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:bold">افتح بطاقتي</a></p>
      <p style="font-size:12px;color:#6b7280">احفظ الرابط أو أضفه إلى الشاشة الرئيسية في جوالك.</p></div>`
    if (!(await sendMail({ to: email, subject: title, html, attachments: png ? [{ filename: `card-${link.member.card_number}.png`, content: png, contentType: "image/png" }] : [] }))) throw new LoyaltyError(`تعذر إرسال البريد${lastMailError() ? `: ${lastMailError()}` : ""}`, 502)
    return { sent: true, to: email }
  }

  if (input.channel === "sms") {
    const settings = await getSmsSettings()
    if (!settings.enabled || !settings.send_link.trim()) throw new LoyaltyError("خدمة الرسائل SMS غير مفعّلة", 503)
    const result = await sendSmsRaw(link.member.phone, text, settings)
    if (!result.sent) throw new LoyaltyError(result.error || "فشل إرسال الرسالة", 502)
    return { sent: true, to: link.member.phone }
  }

  if (input.channel === "whatsapp") {
    const result = await sendCardOnWhatsApp(link, text, url.slice(0, url.indexOf("/card/")), input.userId)
    if (!result.sent) throw new LoyaltyError(result.error || "فشل الإرسال عبر واتساب", 502)
    return { sent: true, to: link.member.phone, as: result.as }
  }

  throw new LoyaltyError("طريقة إرسال غير معروفة")
}

/** عضو جديد ⇐ البطاقة الرقمية لواتساب العضو تلقائياً عبر مزوّد واتساب (إعدادات الرسائل ⇐ واتساب) إن كان مفعّلاً.
 *  لا يرمي أبداً — فشل الإرسال لا يُفشل إنشاء العضو (يظهر في «سجل الرسائل»). publicBase = أصل الموقع العام. */
export async function autoSendMemberCard(memberId: number, publicBase: string) {
  try {
    if (!memberId || !(await whatsAppDocsReady())) return { sent: false, skipped: true }
    const link = await memberCardLink(memberId)
    if (!link.member.phone) return { sent: false, skipped: true }
    const url = `${publicBase.replace(/\/$/, "")}${link.path}`
    const text = cardMessage({ name: link.member.name, program: link.program_name, company: link.company_name, url, card: link.member.card_number })
    const result = await sendCardOnWhatsApp(link, text, publicBase)
    return { sent: result.sent, error: result.error, as: result.as }
  } catch (error) {
    console.error("[loyalty] auto card send failed", error)
    return { sent: false, error: error instanceof Error ? error.message : "" }
  }
}

export class LoyaltyCardAccessError extends Error {}

/** بيانات البطاقة العامة من الرمز — بلا جلسة. */
export async function publicLoyaltyCard(token: string) {
  const parsed = parsePortalToken(token)
  if (!parsed || !(await isPortalTenantDb(parsed.dbName))) throw new LoyaltyCardAccessError("الرابط غير صالح")
  return withTenantDb(parsed.dbName, async () => {
    await ensureLoyaltyCardColumns()
    const row = (await sql`SELECT id FROM loyalty_members_tbl WHERE card_secret = ${parsed.secret}`)[0] as any
    if (!row) throw new LoyaltyCardAccessError("هذه البطاقة لم تعد صالحة — اطلب رابطاً جديداً من المحل")
    const member = await findMember({ id: Number(row.id) })
    if (!member) throw new LoyaltyCardAccessError("البطاقة غير موجودة")
    const settings = await getLoyaltySettings()
    const summary = await withTenantTransaction(() => memberSummary(member, settings))
    const company = await portalCompany()
    return {
      program_name: settings.program_name, enabled: settings.enabled, active: member.status === 1,
      company: { name: company.name, phone: company.phone, logo: company.logo },
      name: member.name, phone_tail: normalizePhone(member.phone).slice(-3), card_number: member.card_number,
      points: summary.points_balance, value: summary.value, tier: summary.tier,
      next_tier: summary.next_tier, expiring_soon: summary.expiring_soon,
    }
  })
}
