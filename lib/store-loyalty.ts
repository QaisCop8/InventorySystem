import { createHash, randomInt } from "node:crypto"
import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { sendMail } from "@/lib/email"
import { getSystemSettings } from "@/lib/system-settings"
import { ensureLoyaltyTables, findMember, getLoyaltySettings, memberSummary, normalizePhone, saveMember } from "@/lib/loyalty"
import { GuestOrderError } from "@/lib/restaurant-guest-orders"
import { sendWhatsAppCode, whatsAppOtpReady } from "@/lib/whatsapp-gateway"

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
  if (card.length < 4) throw new GuestOrderError("أدخل رقم البطاقة أو رقم الجوال")
  if (!allow(ip || "unknown")) throw new GuestOrderError("محاولات كثيرة — حاول بعد دقائق", 429)
  const settings = await getLoyaltySettings()
  if (!settings.enabled) throw new GuestOrderError("برنامج النقاط غير مفعّل")
  const member = await findMember({ query: card })
  // رقم البطاقة أو رقم الجوال (2026-12-24) — الجوال بأي صيغة (05…/972…/00972…) عبر normalizePhone في الطرفين
  const phone = normalizePhone(card)
  const matches = member && (String((member as any).card_number) === card || (phone.length >= 9 && normalizePhone((member as any).phone) === phone))
  if (!member || !matches) throw new GuestOrderError("لا توجد بطاقة بهذا الرقم أو الجوال", 404)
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

// ───────── الانضمام للنقاط الذهبية من نافذة بيانات الزبون أونلاين (2026-12-23) ─────────
// خيار «تفعيل النقاط الذهبية» في نافذة بيانات الزبون (/s و /t): البريد ⇐ رمز تحقق من 6 أرقام (صالح 10 دقائق، 5 محاولات)
// ⇐ عند إنهاء النافذة يُنشأ عضو في loyalty_members_tbl بجوال الزبون (أو يُربط البريد بعضو موجود بنفس الجوال).
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/
const OTP_MINUTES = 10

function ensureSignupTables() {
  return runSchemaOnce("lib/store-loyalty.ts#ensureSignupTables", async () => {
    await ensureLoyaltyTables()
    await sql`ALTER TABLE loyalty_members_tbl ADD COLUMN IF NOT EXISTS email VARCHAR(190)`
    await sql`
      CREATE TABLE IF NOT EXISTS loyalty_signup_otps_tbl (
        id SERIAL PRIMARY KEY,
        email VARCHAR(190) NOT NULL,
        device_key VARCHAR(64) NOT NULL,
        code_hash VARCHAR(64) NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        used_at TIMESTAMPTZ,
        ip VARCHAR(64),
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS loyalty_signup_otps_lookup_idx ON loyalty_signup_otps_tbl (device_key, email, created_at DESC)`
    // رمز عبر واتساب لجوال الزبون (2026-12-24): phone بدل email
    await sql`ALTER TABLE loyalty_signup_otps_tbl ADD COLUMN IF NOT EXISTS phone VARCHAR(20)`
    await sql`ALTER TABLE loyalty_signup_otps_tbl ALTER COLUMN email DROP NOT NULL`
  })
}

const hashCode = (code: string) => createHash("sha256").update(`loyalty-otp:${code}`).digest("hex")
const cleanEmail = (raw: unknown) => String(raw ?? "").trim().toLowerCase().slice(0, 190)
const DEVICE_RE = /^[A-Za-z0-9_-]{8,64}$/

// ───────── «طلب عضوية جديد» (2026-12-24): جوال (رمز واتساب) أو بريد (رمز بريد) ⇐ تحقق ⇐ نموذج البيانات ⇐ إنشاء العضو ─────────
const EXISTS_MSG = "الرقم المدخل مرتبط مع عضوية موجودة مسبقا"

async function memberExists(phone: string | null, email: string | null) {
  await ensureSignupTables()
  if (phone) {
    const [row] = await sql`SELECT 1 FROM loyalty_members_tbl WHERE right(regexp_replace(phone, '\D', '', 'g'), 9) = ${phone.replace(/\D/g, "").slice(-9)} LIMIT 1` as any[]
    if (row) return true
  }
  if (email) {
    const [row] = await sql`SELECT 1 FROM loyalty_members_tbl WHERE lower(email) = ${email} LIMIT 1` as any[]
    if (row) return true
  }
  return false
}

/** الخطوة الأولى: الجوال أو البريد ⇐ القناة (واتساب للجوال، بريد للبريد) أو رفض إن كانت العضوية موجودة */
export async function loyaltyJoinStatus(input: any) {
  const settings = await getLoyaltySettings()
  if (!settings.enabled) throw new GuestOrderError("برنامج النقاط غير مفعّل")
  const text = String(input?.identifier ?? "").trim()
  if (text.includes("@")) {
    const email = cleanEmail(text)
    if (!EMAIL_RE.test(email)) throw new GuestOrderError("اكتب بريداً إلكترونياً صحيحاً")
    if (await memberExists(null, email)) throw new GuestOrderError(EXISTS_MSG, 409)
    return { channel: "email", email }
  }
  const phone = normalizePhone(text)
  if (phone.length < 9) throw new GuestOrderError("أدخل رقم جوال صحيح أو بريداً إلكترونياً")
  if (await memberExists(phone, null)) throw new GuestOrderError(EXISTS_MSG, 409)
  if (!(await whatsAppOtpReady())) throw new GuestOrderError("الإرسال عبر واتساب غير متاح الآن — أدخل بريدك الإلكتروني بدلاً من الجوال")
  return { channel: "whatsapp", phone }
}

/** يتحقق من الرمز دون استهلاكه (يُستهلك عند الحفظ في joinLoyaltyWithOtp) — الخطأ يُحسب ضمن المحاولات الخمس */
export async function checkLoyaltySignupOtp(input: any) {
  const device = String(input?.device || "")
  const viaWhatsApp = input?.channel === "whatsapp"
  const phone = viaWhatsApp ? normalizePhone(input?.phone) : ""
  const email = viaWhatsApp ? "" : cleanEmail(input?.email)
  const code = String(input?.code ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "")
  if (!DEVICE_RE.test(device)) throw new GuestOrderError("طلب غير صالح")
  if (code.length !== 6) throw new GuestOrderError("أدخل رمز التحقق (6 أرقام)")
  await ensureSignupTables()
  const [otp] = (viaWhatsApp
    ? await sql`SELECT id, code_hash, attempts FROM loyalty_signup_otps_tbl WHERE device_key = ${device} AND phone = ${phone} AND email IS NULL AND used_at IS NULL AND expires_at > NOW() ORDER BY id DESC LIMIT 1`
    : await sql`SELECT id, code_hash, attempts FROM loyalty_signup_otps_tbl WHERE device_key = ${device} AND email = ${email} AND used_at IS NULL AND expires_at > NOW() ORDER BY id DESC LIMIT 1`) as any[]
  if (!otp) throw new GuestOrderError("انتهت صلاحية الرمز — اطلب رمزاً جديداً")
  if (Number(otp.attempts) >= 5) throw new GuestOrderError("محاولات خاطئة كثيرة — اطلب رمزاً جديداً", 429)
  if (otp.code_hash !== hashCode(code)) {
    await sql`UPDATE loyalty_signup_otps_tbl SET attempts = attempts + 1 WHERE id = ${otp.id}`
    throw new GuestOrderError("رمز التحقق غير صحيح")
  }
  return { ok: true, phone: phone || null }
}

/** يرسل رمز التحقق لبريد الزبون — 3 رموز لكل جهاز أو بريد كل 15 دقيقة */
export async function sendLoyaltySignupOtp(input: any, ip: string) {
  const settings = await getLoyaltySettings()
  if (!settings.enabled) throw new GuestOrderError("برنامج النقاط غير مفعّل")
  if (input?.new_only === true) {
    const text = input?.channel === "whatsapp" ? normalizePhone(input?.phone) : cleanEmail(input?.email)
    if (await memberExists(input?.channel === "whatsapp" ? text : null, input?.channel === "whatsapp" ? null : text)) throw new GuestOrderError(EXISTS_MSG, 409)
  }
  if (input?.channel === "whatsapp") return sendLoyaltyWhatsAppOtp(input, ip, settings.program_name || "النقاط الذهبية")
  const email = cleanEmail(input?.email)
  const device = String(input?.device || "")
  if (!EMAIL_RE.test(email)) throw new GuestOrderError("اكتب بريداً إلكترونياً صحيحاً")
  if (!DEVICE_RE.test(device)) throw new GuestOrderError("طلب غير صالح")
  await ensureSignupTables()
  const [recent] = await sql`
    SELECT COUNT(*)::int AS n FROM loyalty_signup_otps_tbl
    WHERE (device_key = ${device} OR email = ${email}) AND created_at > NOW() - INTERVAL '15 minutes'` as any[]
  if (Number(recent?.n) >= 3) throw new GuestOrderError("أرسلنا رموزاً كثيرة — انتظر دقائق ثم حاول مرة أخرى", 429)
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0")
  await sql`
    INSERT INTO loyalty_signup_otps_tbl (email, device_key, code_hash, ip, expires_at)
    VALUES (${email}, ${device}, ${hashCode(code)}, ${ip.slice(0, 64)}, NOW() + make_interval(mins => ${OTP_MINUTES}))`
  const company = String((await getSystemSettings()).company_name ?? "").trim()
  const program = settings.program_name || "النقاط الذهبية"
  const sent = await sendMail({
    to: email,
    subject: `${code} رمز تفعيل ${program}${company ? ` — ${company}` : ""}`,
    html: `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;color:#1e2a4a;line-height:1.8">
      <p>مرحباً،</p>
      <p>رمز تفعيل عضويتك في <b>${escapeHtml(program)}</b>${company ? ` لدى <b>${escapeHtml(company)}</b>` : ""}:</p>
      <p style="font-size:30px;font-weight:bold;letter-spacing:8px;margin:14px 0">${code}</p>
      <p style="color:#6b7590">الرمز صالح ${OTP_MINUTES} دقائق. إن لم تطلبه تجاهل هذه الرسالة.</p></div>`,
  })
  if (!sent) throw new GuestOrderError("تعذر إرسال البريد الآن — حاول لاحقاً", 503)
  return { ok: true, minutes: OTP_MINUTES }
}

/** رمز التفعيل عبر واتساب لجوال الزبون نفسه — يثبت ملكية الرقم (أقوى من البريد)، والبريد يصبح اختيارياً. */
async function sendLoyaltyWhatsAppOtp(input: any, ip: string, program: string) {
  const device = String(input?.device || "")
  const phone = normalizePhone(input?.phone)
  if (!DEVICE_RE.test(device)) throw new GuestOrderError("طلب غير صالح")
  if (phone.length < 9) throw new GuestOrderError("اكتب رقم جوال صحيح")
  const wa = await whatsAppOtpReady()
  if (!wa) throw new GuestOrderError("الإرسال عبر واتساب غير متاح — استعمل البريد الإلكتروني")
  await ensureSignupTables()
  const [recent] = await sql`
    SELECT COUNT(*)::int AS n FROM loyalty_signup_otps_tbl
    WHERE (device_key = ${device} OR phone = ${phone}) AND created_at > NOW() - INTERVAL '15 minutes'` as any[]
  if (Number(recent?.n) >= 3) throw new GuestOrderError("أرسلنا رموزاً كثيرة — انتظر دقائق ثم حاول مرة أخرى", 429)
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0")
  const company = String((await getSystemSettings()).company_name ?? "").trim()
  // الرقم الدولي كما اختاره الزبون (970 أو 972…) — normalizePhone يحوّل 970/972 إلى 05… فيضيع مفتاح الدولة
  const international = String(input?.phone ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "").replace(/^00/, "")
  const result = await sendWhatsAppCode(international.length >= 11 ? international : phone, code, `${code} رمز تفعيل ${program}${company ? ` لدى ${company}` : ""}. صالح ${OTP_MINUTES} دقائق.`, { docKey: "loyalty_signup_otp", partyName: String(input?.name || "").trim().slice(0, 150) || null, settings: wa })
  if (!result.sent) throw new GuestOrderError("تعذر الإرسال عبر واتساب الآن — جرّب البريد الإلكتروني", 503)
  await sql`
    INSERT INTO loyalty_signup_otps_tbl (email, phone, device_key, code_hash, ip, expires_at)
    VALUES (NULL, ${phone}, ${device}, ${hashCode(code)}, ${ip.slice(0, 64)}, NOW() + make_interval(mins => ${OTP_MINUTES}))`
  return { ok: true, minutes: OTP_MINUTES, channel: "whatsapp" }
}

/** يتحقق من الرمز ثم ينشئ عضو النقاط الذهبية (أو يربط البريد بعضو موجود بنفس الجوال). يُستدعى عند إنهاء النافذة. */
export async function joinLoyaltyWithOtp(input: any, branchId: number | null) {
  const settings = await getLoyaltySettings()
  if (!settings.enabled) throw new GuestOrderError("برنامج النقاط غير مفعّل")
  const viaWhatsApp = input?.loyalty_channel === "whatsapp"
  const typedEmail = cleanEmail(input?.loyalty_email)
  // واتساب: البريد اختياري (null = لا يتغيّر البريد المحفوظ)
  const email = viaWhatsApp ? (EMAIL_RE.test(typedEmail) ? typedEmail : null) : typedEmail
  const device = String(input?.device || "")
  const code = String(input?.loyalty_code ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "")
  if (!DEVICE_RE.test(device)) throw new GuestOrderError("طلب غير صالح")
  if (!viaWhatsApp && !EMAIL_RE.test(typedEmail)) throw new GuestOrderError("اكتب بريداً إلكترونياً صحيحاً")
  if (code.length !== 6) throw new GuestOrderError(viaWhatsApp ? "أدخل رمز التحقق المرسل على واتساب (6 أرقام)" : "أدخل رمز التحقق المرسل لبريدك (6 أرقام)")
  const phone = normalizePhone(input?.phone)
  if (phone.length < 9) throw new GuestOrderError("اكتب رقم جوال صحيح")
  await ensureSignupTables()
  let wrongOtpId: number | null = null
  return withTenantTransaction(async () => {
    const [otp] = viaWhatsApp
      ? await sql`
        SELECT id, code_hash, attempts FROM loyalty_signup_otps_tbl
        WHERE device_key = ${device} AND phone = ${phone} AND email IS NULL AND used_at IS NULL AND expires_at > NOW()
        ORDER BY id DESC LIMIT 1 FOR UPDATE` as any[]
      : await sql`
        SELECT id, code_hash, attempts FROM loyalty_signup_otps_tbl
        WHERE device_key = ${device} AND email = ${email} AND used_at IS NULL AND expires_at > NOW()
        ORDER BY id DESC LIMIT 1 FOR UPDATE` as any[]
    if (!otp) throw new GuestOrderError("انتهت صلاحية الرمز — اطلب رمزاً جديداً")
    if (Number(otp.attempts) >= 5) throw new GuestOrderError("محاولات خاطئة كثيرة — اطلب رمزاً جديداً", 429)
    if (otp.code_hash !== hashCode(code)) {
      // العدّاد يُحفظ خارج المعاملة (كان يُلغى مع التراجع فلا يتوقف التخمين بعد 5 محاولات)
      wrongOtpId = Number(otp.id)
      throw new GuestOrderError("رمز التحقق غير صحيح")
    }
    await sql`UPDATE loyalty_signup_otps_tbl SET used_at = NOW() WHERE id = ${otp.id}`
    const birth = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.birth_date || "")) ? String(input.birth_date) : null
    const existing = (await sql`SELECT id, status FROM loyalty_members_tbl WHERE phone = ${phone}` as any[])[0]
    let memberId: number
    let created = false
    if (existing && input?.loyalty_new_only === true) throw new GuestOrderError(EXISTS_MSG, 409)
    if (existing) {
      if (Number(existing.status) === 3) throw new GuestOrderError("عضويتك موقوفة — راجع المتجر")
      memberId = Number(existing.id)
      await sql`
        UPDATE loyalty_members_tbl SET email = COALESCE(${email}, email), name = COALESCE(NULLIF(name, ''), ${String(input?.name || "").trim().slice(0, 150)}),
          birth_date = COALESCE(birth_date, ${birth}), updated_at = NOW()
        WHERE id = ${memberId}`
    } else {
      memberId = await saveMember({ phone, name: String(input?.name || "").trim(), birth_date: birth, branch_id: branchId, notes: "تسجيل أونلاين من صفحة الطلبات" }, null)
      if (email) await sql`UPDATE loyalty_members_tbl SET email = ${email} WHERE id = ${memberId}`
      created = true
    }
    const member = (await sql`SELECT card_number, points_balance::float8 AS points FROM loyalty_members_tbl WHERE id = ${memberId}` as any[])[0]
    return { member_id: memberId, card_number: String(member.card_number), points: Number(member.points) || 0, created, program_name: settings.program_name || "النقاط الذهبية" }
  }).catch(async (error) => {
    if (wrongOtpId) await sql`UPDATE loyalty_signup_otps_tbl SET attempts = attempts + 1 WHERE id = ${wrongOtpId}`.catch(() => null)
    throw error
  })
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string)
