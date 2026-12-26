import { createHash, randomInt } from "node:crypto"
import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { GuestOrderError } from "@/lib/restaurant-guest-orders"
import { getSmsSettings, logSms, sendSmsRaw } from "@/lib/sms"
import { sendWhatsAppCode, whatsAppOtpReady } from "@/lib/whatsapp-gateway"
import { sendMail } from "@/lib/email"
import { getSystemSettings } from "@/lib/system-settings"

// بيانات زبائن صفحات QR (المتجر /s والطاولة /t): نافذة أول زيارة تجمع الاسم وتاريخ الميلاد والجوال والموقع والأصناف المفضلة
// وموافقة التسويق — لاستخدامها لاحقاً في الحملات ورسائل أعياد الميلاد (SMS/واتساب). سجل واحد لكل رقم جوال.

export type GuestProfileSource = { kind: "store"; posPointId: number; name: string } | { kind: "table"; locationId: number; tableId: number; name: string }

export async function ensureGuestProfileTables() {
  return runSchemaOnce("lib/guest-profiles.ts#ensureGuestProfileTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS guest_profiles_tbl (
        id SERIAL PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        phone VARCHAR(20) NOT NULL UNIQUE,
        birth_date DATE,
        gender CHAR(1),
        city VARCHAR(80),
        address VARCHAR(250),
        latitude NUMERIC(10,7),
        longitude NUMERIC(10,7),
        favourite_product_ids INTEGER[] NOT NULL DEFAULT '{}',
        favourite_names TEXT[] NOT NULL DEFAULT '{}',
        favourite_note VARCHAR(300),
        consent_sms BOOLEAN NOT NULL DEFAULT true,
        consent_whatsapp BOOLEAN NOT NULL DEFAULT true,
        source VARCHAR(10) NOT NULL,
        pos_point_id INTEGER,
        restaurant_location_id INTEGER,
        source_name VARCHAR(150),
        device_key VARCHAR(64),
        ip VARCHAR(64),
        visits INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS guest_profiles_device_idx ON guest_profiles_tbl (device_key)`
    await sql`CREATE INDEX IF NOT EXISTS guest_profiles_birthday_idx ON guest_profiles_tbl ((EXTRACT(MONTH FROM birth_date)), (EXTRACT(DAY FROM birth_date)))`
    // 2026-12-24: أجهزة الزبون — سجل واحد لكل رقم جوال، وأكثر من جهاز/متصفح مربوط به بعد التحقق من الجوال
    await sql`
      CREATE TABLE IF NOT EXISTS guest_profile_devices_tbl (
        profile_id INTEGER NOT NULL REFERENCES guest_profiles_tbl(id) ON DELETE CASCADE,
        device_key VARCHAR(64) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (profile_id, device_key)
      )`
    await sql`CREATE INDEX IF NOT EXISTS guest_profile_devices_key_idx ON guest_profile_devices_tbl (device_key)`
    await sql`INSERT INTO guest_profile_devices_tbl (profile_id, device_key) SELECT id, device_key FROM guest_profiles_tbl WHERE device_key IS NOT NULL ON CONFLICT DO NOTHING`
    await sql`
      CREATE TABLE IF NOT EXISTS guest_profile_otps_tbl (
        id SERIAL PRIMARY KEY,
        profile_id INTEGER NOT NULL REFERENCES guest_profiles_tbl(id) ON DELETE CASCADE,
        device_key VARCHAR(64) NOT NULL,
        channel VARCHAR(10) NOT NULL,
        code_hash VARCHAR(64) NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        ip VARCHAR(64),
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS guest_profile_otps_lookup_idx ON guest_profile_otps_tbl (profile_id, device_key, created_at DESC)`
  })
}

// ───────── الجهاز ⇐ السجل، والتحقق من الجوال (2026-12-24) ─────────
// الجهاز = مفتاح عشوائي في المتصفح (localStorage + كوكي). جهاز جديد/متصفح آخر/مسح الذاكرة ⇐ لا يُعرف الزبون؛ إن أدخل جوالاً
// مسجّلاً لا تُستبدل بياناته (كان أي شخص يكتب جوال غيره يغيّر اسمه وعنوانه ثم يراها في «بياناتي») — بل يُرسل رمز تحقق
// برسالة SMS (إن كانت إعدادات الرسائل مفعّلة) أو للبريد المسجّل في النقاط الذهبية لنفس الجوال، وبعد التحقق يُربط الجهاز
// بالسجل وتُعاد بياناته للنافذة بدل كتابتها من جديد.
const DEVICE_OK = /^[A-Za-z0-9_-]{8,64}$/
const OTP_MINUTES = 10
const otpHash = (code: string) => createHash("sha256").update(`guest-profile-otp:${code}`).digest("hex")
/** آخر 9 أرقام — 0562666771 و972562666771 و00970562666771 نفس الرقم */
const phoneTail = (value: unknown) => String(value ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "").slice(-9)

async function profileIdForDevice(device: string | null) {
  if (!device || !DEVICE_OK.test(device)) return null
  const [row] = (await sql`
    SELECT d.profile_id FROM guest_profile_devices_tbl d JOIN guest_profiles_tbl g ON g.id = d.profile_id
    WHERE d.device_key = ${device} ORDER BY d.created_at DESC LIMIT 1`) as any[]
  return row ? Number(row.profile_id) : null
}

async function profileByPhone(phone: string) {
  const tail = phoneTail(phone)
  if (tail.length < 7) return null
  const [row] = (await sql`
    SELECT id, name, phone FROM guest_profiles_tbl WHERE right(regexp_replace(phone, '\D', '', 'g'), 9) = ${tail}
    ORDER BY updated_at DESC LIMIT 1`) as any[]
  return row ? { id: Number(row.id), name: String(row.name), phone: String(row.phone) } : null
}

async function linkDevice(profileId: number, device: string) {
  await sql`INSERT INTO guest_profile_devices_tbl (profile_id, device_key) VALUES (${profileId}, ${device}) ON CONFLICT DO NOTHING`
  await sql`UPDATE guest_profiles_tbl SET device_key = ${device}, updated_at = now() WHERE id = ${profileId}`
}

async function emailForPhone(phone: string) {
  const ok = ((await sql`SELECT to_regclass('loyalty_members_tbl') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'loyalty_members_tbl' AND column_name = 'email') AS ok`) as any[])[0]?.ok
  if (!ok) return null
  const [row] = (await sql`
    SELECT email FROM loyalty_members_tbl WHERE right(regexp_replace(phone, '\D', '', 'g'), 9) = ${phoneTail(phone)} AND COALESCE(email, '') <> ''
    ORDER BY id DESC LIMIT 1`) as any[]
  return row ? String(row.email) : null
}

async function smsReady() {
  try { const settings = await getSmsSettings(); return settings.enabled && Boolean(settings.send_link.trim()) ? settings : null } catch { return null }
}

const maskPhone = (phone: string) => { const digits = phone.replace(/\D/g, ""); return `${"•".repeat(Math.max(3, digits.length - 3))}${digits.slice(-3)}` }
const maskEmail = (email: string) => { const [user, domain] = email.split("@"); return `${user.slice(0, 1)}•••${user.length > 1 ? user.slice(-1) : ""}@${domain}` }

async function channelsFor(phone: string, knownEmail?: string | null) {
  const channels: { kind: "whatsapp" | "sms" | "email"; to: string }[] = []
  if (await whatsAppOtpReady()) channels.push({ kind: "whatsapp", to: maskPhone(phone) })
  if (await smsReady()) channels.push({ kind: "sms", to: maskPhone(phone) })
  const email = knownEmail || (await emailForPhone(phone))
  if (email) channels.push({ kind: "email", to: maskEmail(email) })
  return channels
}

// ───────── «بياناتي» بالجوال أو البريد (2026-12-24) ─────────
// المُعرِّف = رقم جوال أو بريد. السجل = بيانات الزبون (guest_profiles_tbl)، أو عضو النقاط الذهبية بنفس الجوال/البريد
// (عضو سُجّل في الكاشير ولم يملأ «بياناتي» بعد ⇐ يُنشأ له سجل بيانات باسمه وجواله عند إرسال الرمز).
const EMAIL_OK = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/

async function loyaltyMemberBy(kind: "phone" | "email", value: string) {
  const ok = ((await sql`SELECT to_regclass('loyalty_members_tbl') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'loyalty_members_tbl' AND column_name = 'email') AS ok`) as any[])[0]?.ok
  if (!ok) return null
  const [row] = (kind === "email"
    ? await sql`SELECT id, name, phone, email FROM loyalty_members_tbl WHERE lower(email) = ${value.toLowerCase()} ORDER BY id DESC LIMIT 1`
    : await sql`SELECT id, name, phone, email FROM loyalty_members_tbl WHERE right(regexp_replace(phone, '\D', '', 'g'), 9) = ${phoneTail(value)} ORDER BY id DESC LIMIT 1`) as any[]
  return row ? { id: Number(row.id), name: String(row.name || ""), phone: String(row.phone || ""), email: row.email ? String(row.email) : null } : null
}

type IdentifierTarget = { profile: { id: number; name: string; phone: string } | null; phone: string; email: string | null; name: string }

/** جوال أو بريد ⇐ السجل المطابق (أو null إن لم يوجد شيء) */
async function resolveIdentifier(raw: unknown): Promise<IdentifierTarget | null> {
  const text = String(raw ?? "").trim()
  if (text.includes("@")) {
    const email = text.toLowerCase()
    if (!EMAIL_OK.test(email)) throw new GuestOrderError("اكتب بريداً إلكترونياً صحيحاً")
    const member = await loyaltyMemberBy("email", email)
    if (!member || cleanPhone(member.phone).length < 7) return null
    const profile = await profileByPhone(member.phone)
    return { profile, phone: profile?.phone || cleanPhone(member.phone), email, name: profile?.name || member.name }
  }
  const phone = cleanPhone(text)
  if (!phone) throw new GuestOrderError("أدخل رقم جوال صحيح أو بريداً إلكترونياً")
  const profile = await profileByPhone(phone)
  const member = await loyaltyMemberBy("phone", phone)
  if (!profile && !member) return null
  return { profile, phone: profile?.phone || cleanPhone(member!.phone) || phone, email: member?.email || null, name: profile?.name || member?.name || "" }
}

/** عضو نقاط بلا سجل بيانات ⇐ سجل بيانات باسمه وجواله (ليُربط الجهاز به بعد التحقق) */
async function ensureProfileFor(target: IdentifierTarget) {
  if (target.profile) return target.profile
  const [row] = (await sql`
    INSERT INTO guest_profiles_tbl (name, phone, source, source_name)
    VALUES (${(target.name || "زبون").slice(0, 120)}, ${target.phone.slice(0, 20)}, 'loyalty', 'النقاط الذهبية')
    ON CONFLICT (phone) DO UPDATE SET updated_at = now()
    RETURNING id, name, phone`) as any[]
  return { id: Number(row.id), name: String(row.name), phone: String(row.phone) }
}

/** نافذة «بياناتي»/البيانات بعد إدخال الجوال أو البريد: هل يوجد سجل؟ وهل هذا الجهاز مربوط به؟ وطرق إرسال الرمز (مقنّعة). */
export async function guestProfileStatus(device: string, identifierRaw: unknown) {
  await ensureGuestProfileTables()
  const target = await resolveIdentifier(identifierRaw)
  if (!target) return { exists: false, linked: false, channels: [] }
  const linked = target.profile
    ? Boolean(((await sql`SELECT 1 FROM guest_profile_devices_tbl WHERE profile_id = ${target.profile.id} AND device_key = ${device}`) as any[]).length)
    : false
  // طرق الإرسال دائماً — «بياناتي» تطلب الرمز حتى لجهاز مربوط
  return { exists: true, linked, channels: await channelsFor(target.phone, target.email) }
}

/** يرسل رمز تحقق (واتساب/SMS/بريد) لصاحب الجوال أو البريد المسجّل — 3 رموز لكل سجل و5 لكل جهاز كل 15 دقيقة. */
export async function sendGuestProfileOtp(device: string, identifierRaw: unknown, channel: unknown, ip: string, confirmEmailRaw?: unknown) {
  await ensureGuestProfileTables()
  if (!DEVICE_OK.test(device)) throw new GuestOrderError("طلب غير صالح")
  const target = await resolveIdentifier(identifierRaw)
  if (!target) throw new GuestOrderError("لا يوجد بيانات للرقم المدخل")
  const existing = await ensureProfileFor(target)
  const [recent] = (await sql`
    SELECT COUNT(*) FILTER (WHERE profile_id = ${existing.id})::int AS by_phone, COUNT(*) FILTER (WHERE device_key = ${device})::int AS by_device
    FROM guest_profile_otps_tbl WHERE created_at > now() - interval '15 minutes' AND (profile_id = ${existing.id} OR device_key = ${device})`) as any[]
  if (Number(recent?.by_phone) >= 3 || Number(recent?.by_device) >= 5) throw new GuestOrderError("أرسلنا رموزاً كثيرة — انتظر دقائق ثم حاول مرة أخرى", 429)
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0")
  const company = String((await getSystemSettings()).company_name ?? "").trim()
  if (channel === "whatsapp") {
    const settings = await whatsAppOtpReady()
    if (!settings) throw new GuestOrderError("الإرسال عبر واتساب غير متاح")
    const message = `${code} رمز التحقق لبياناتك${company ? ` لدى ${company}` : ""}. صالح ${OTP_MINUTES} دقائق.`
    const result = await sendWhatsAppCode(existing.phone, code, message, { docKey: "guest_profile_otp", partyName: existing.name, settings })
    if (!result.sent) throw new GuestOrderError("تعذر الإرسال عبر واتساب الآن — جرّب طريقة أخرى", 503)
  } else if (channel === "sms") {
    const settings = await smsReady()
    if (!settings) throw new GuestOrderError("الإرسال برسالة نصية غير متاح")
    const message = `${code} رمز التحقق لبياناتك${company ? ` لدى ${company}` : ""}. صالح ${OTP_MINUTES} دقائق.`
    const result = await sendSmsRaw(existing.phone, message, settings)
    // السجل بلا الرمز — موظف يرى سجل الرسائل لا يستطيع استعماله
    await logSms({ docKey: "guest_profile_otp", mobile: existing.phone, partyName: existing.name, message: message.replace(code, "••••••"), result, auto: true }).catch(() => null)
    if (!result.sent) throw new GuestOrderError("تعذر إرسال الرسالة الآن — حاول لاحقاً", 503)
  } else if (channel === "email") {
    const email = target.email || (await emailForPhone(existing.phone))
    if (!email) throw new GuestOrderError("لا يوجد بريد مسجّل لهذا الرقم")
    // دخل بالجوال (لم يكتب بريده) ⇐ يكتب البريد كاملاً ليُرسل إليه — من يعرف الرقم فقط لا يكفي
    if (!String(identifierRaw ?? "").includes("@")) {
      const confirm = String(confirmEmailRaw ?? "").trim().toLowerCase()
      if (!confirm) throw new GuestOrderError("اكتب بريدك الإلكتروني المسجّل كاملاً")
      if (confirm !== String(email).trim().toLowerCase()) throw new GuestOrderError("البريد الإلكتروني لا يطابق البريد المسجّل لهذا الرقم")
    }
    const sent = await sendMail({
      to: email,
      subject: `${code} رمز التحقق${company ? ` — ${company}` : ""}`,
      html: `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;color:#1e2a4a;line-height:1.8">
        <p>رمز التحقق لاستعادة بياناتك${company ? ` لدى <b>${company.replace(/[<>&"]/g, "")}</b>` : ""}:</p>
        <p style="font-size:30px;font-weight:bold;letter-spacing:8px;margin:14px 0">${code}</p>
        <p style="color:#6b7590">الرمز صالح ${OTP_MINUTES} دقائق. إن لم تطلبه تجاهل هذه الرسالة.</p></div>`,
    })
    if (!sent) throw new GuestOrderError("تعذر إرسال البريد الآن — حاول لاحقاً", 503)
  } else throw new GuestOrderError("طريقة الإرسال غير صحيحة")
  await sql`
    INSERT INTO guest_profile_otps_tbl (profile_id, device_key, channel, code_hash, ip, expires_at)
    VALUES (${existing.id}, ${device}, ${channel}, ${otpHash(code)}, ${ip.slice(0, 64) || null}, now() + make_interval(mins => ${OTP_MINUTES}))`
  return { ok: true, minutes: OTP_MINUTES }
}

/** يتحقق من الرمز ⇐ يربط هذا الجهاز بسجل الجوال ويعيد بياناته المحفوظة (5 محاولات لكل رمز). */
export async function verifyGuestProfileOtp(device: string, identifierRaw: unknown, codeRaw: unknown) {
  await ensureGuestProfileTables()
  if (!DEVICE_OK.test(device)) throw new GuestOrderError("طلب غير صالح")
  const code = String(codeRaw ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "")
  if (code.length !== 6) throw new GuestOrderError("أدخل رمز التحقق (6 أرقام)")
  const existing = (await resolveIdentifier(identifierRaw))?.profile
  if (!existing) throw new GuestOrderError("انتهت صلاحية الرمز — أرسل رمزاً جديداً")
  await withTenantTransaction(async () => {
    const [otp] = (await sql`
      SELECT id, code_hash, attempts FROM guest_profile_otps_tbl
      WHERE profile_id = ${existing.id} AND device_key = ${device} AND used_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE`) as any[]
    if (!otp) throw new GuestOrderError("انتهت صلاحية الرمز — أرسل رمزاً جديداً")
    if (Number(otp.attempts) >= 5) throw new GuestOrderError("محاولات خاطئة كثيرة — أرسل رمزاً جديداً", 429)
    if (otp.code_hash !== otpHash(code)) {
      throw Object.assign(new GuestOrderError("رمز التحقق غير صحيح"), { commit: true })
    }
    await sql`UPDATE guest_profile_otps_tbl SET used_at = now() WHERE id = ${otp.id}`
    await linkDevice(existing.id, device)
  }).catch(async (error) => {
    // محاولة خاطئة: العدّاد يجب أن يُحفظ رغم التراجع — يُعاد تسجيله خارج المعاملة
    if ((error as any)?.commit) await sql`UPDATE guest_profile_otps_tbl SET attempts = attempts + 1 WHERE id = (SELECT id FROM guest_profile_otps_tbl WHERE profile_id = ${existing.id} AND device_key = ${device} AND used_at IS NULL ORDER BY created_at DESC LIMIT 1)`
    throw error
  })
  return { ok: true, profile: await deviceProfile(device), loyalty_card: await deviceLoyaltyCard(device).catch(() => null) }
}

/** جوال تحقّق منه الزبون برمز واتساب (طلب عضوية) ⇐ يُربط هذا الجهاز بسجل بياناته إن وُجد، فلا يُطلب تحقق ثانٍ عند الحفظ */
export async function linkDeviceToVerifiedPhone(device: string, phoneRaw: unknown) {
  if (!DEVICE_OK.test(device)) return
  await ensureGuestProfileTables()
  const profile = await profileByPhone(cleanPhone(phoneRaw))
  if (profile) await linkDevice(profile.id, device)
}

/** رقم بطاقة النقاط الذهبية لجوال السجل المربوط بهذا الجهاز — الربط لا يتم إلا بعد التحقق برمز، فلا يُكشف رقم بطاقة لجهاز غريب.
 *  يملأ «رصيد النقاط الذهبية» تلقائياً على جهاز جديد/بعد مسح الذاكرة (2026-12-24). */
export async function deviceLoyaltyCard(device: string) {
  if (!DEVICE_OK.test(device)) return null
  await ensureGuestProfileTables()
  const id = await profileIdForDevice(device)
  if (!id) return null
  const [profile] = (await sql`SELECT phone FROM guest_profiles_tbl WHERE id = ${id}`) as any[]
  const tail = phoneTail(profile?.phone)
  if (tail.length < 9) return null
  const ok = ((await sql`SELECT to_regclass('loyalty_members_tbl') IS NOT NULL AS ok`) as any[])[0]?.ok
  if (!ok) return null
  const [row] = (await sql`
    SELECT card_number FROM loyalty_members_tbl
    WHERE right(regexp_replace(phone, '\D', '', 'g'), 9) = ${tail} AND status = 1 AND COALESCE(card_number, '') <> ''
    ORDER BY id DESC LIMIT 1`) as any[]
  return row ? String(row.card_number) : null
}

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max)
/** أرقام الجوال فقط (يُقبل + في البداية) — 7 إلى 15 رقماً */
export function cleanPhone(value: unknown) {
  const digits = String(value ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d]/g, "")
  return digits.length >= 7 && digits.length <= 15 ? digits : ""
}

/** هل لهذا الجهاز بيانات محفوظة؟ (لعدم إظهار النافذة مرة أخرى بعد مسح ذاكرة المتصفح) */
export async function deviceHasProfile(device: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) return null
  await ensureGuestProfileTables()
  const id = await profileIdForDevice(device)
  const [row] = id ? ((await sql`SELECT name, phone FROM guest_profiles_tbl WHERE id = ${id}`) as any[]) : []
  return row ? { name: String(row.name), phone: String(row.phone) } : null
}

/** «بياناتي» في صفحة QR: البيانات المحفوظة لهذا الجهاز لتعديلها */
export async function deviceProfile(device: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) return null
  await ensureGuestProfileTables()
  const id = await profileIdForDevice(device)
  if (!id) return null
  const [row] = (await sql`
    SELECT name, phone, to_char(birth_date, 'YYYY-MM-DD') AS birth_date, gender, city, address, latitude::float8 AS latitude, longitude::float8 AS longitude,
           favourite_product_ids, favourite_names, consent_sms
    FROM guest_profiles_tbl WHERE id = ${id}`) as any[]
  if (!row) return null
  const ids: number[] = row.favourite_product_ids || [], names: string[] = row.favourite_names || []
  return { ...row, favourites: ids.map((id, index) => ({ id: Number(id), name: String(names[index] || ""), category: "" })) }
}

export async function saveGuestProfile(source: GuestProfileSource, input: any, ip: string) {
  await ensureGuestProfileTables()
  const name = text(input.name, 120)
  const phone = cleanPhone(input.phone)
  if (name.length < 2) throw new GuestOrderError("أدخل الاسم")
  if (!phone) throw new GuestOrderError("أدخل رقم جوال صحيح")
  let birth: string | null = null
  if (input.birth_date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.birth_date))) throw new GuestOrderError("تاريخ الميلاد غير صحيح")
    const date = new Date(`${input.birth_date}T12:00:00Z`)
    const age = (Date.now() - date.getTime()) / (365.25 * 86_400_000)
    if (Number.isNaN(date.getTime()) || age < 0) throw new GuestOrderError("تاريخ الميلاد بعد اليوم")
    if (age > 120) throw new GuestOrderError("تاريخ الميلاد غير صحيح")
    birth = String(input.birth_date)
  }
  const lat = Number(input.latitude), lng = Number(input.longitude)
  const hasLocation = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0)
  const favouriteIds = [...new Set((Array.isArray(input.favourite_product_ids) ? input.favourite_product_ids : []).map(Number).filter((id: number) => id > 0))].slice(0, 30) as number[]
  const favouriteNames = (Array.isArray(input.favourite_names) ? input.favourite_names : []).map((value: unknown) => text(value, 120)).filter(Boolean).slice(0, 30)
  const device = /^[A-Za-z0-9_-]{8,64}$/.test(String(input.device || "")) ? String(input.device) : null
  const gender = input.gender === "F" || input.gender === "M" ? input.gender : null
  // حماية بسيطة من الإغراق: 10 حفظ لكل عنوان IP في الساعة
  if (ip) {
    const [recent] = (await sql`SELECT COUNT(*)::int AS n FROM guest_profiles_tbl WHERE ip = ${ip} AND updated_at > now() - interval '1 hour'`) as any[]
    if (Number(recent?.n) >= 10) throw new GuestOrderError("محاولات كثيرة — حاول لاحقاً", 429)
  }
  // تعديل من «بياناتي»: يُستبدل سجل هذا الجهاز كما أدخله الزبون — عدا الجوال: هو هوية السجل (تحقّق منه الزبون برمز)
  // فلا يتغيّر من هنا أبداً (2026-12-24)، والواجهة تعرضه للقراءة فقط
  const ownId = await profileIdForDevice(device)
  if (input.edit === true && device && ownId) {
    const own = { id: ownId }
    {
      await sql`
        UPDATE guest_profiles_tbl SET name = ${name}, birth_date = ${birth}, gender = ${gender}, city = ${text(input.city, 80) || null},
          address = ${text(input.address, 250) || null}, latitude = ${hasLocation ? lat : null}, longitude = ${hasLocation ? lng : null},
          favourite_product_ids = ${favouriteIds}::int[], favourite_names = ${favouriteNames}::text[],
          consent_sms = ${input.consent_sms !== false}, consent_whatsapp = ${input.consent_whatsapp !== false}, ip = ${ip || null}, updated_at = now()
        WHERE id = ${own.id}`
      return { ok: true, id: Number(own.id) }
    }
  }
  // جوال مسجّل وهذا الجهاز غير مربوط به ⇐ لا تُستبدل بيانات صاحبه: يلزم التحقق أولاً (verifyGuestProfileOtp)
  const holder = await profileByPhone(phone)
  if (holder && holder.id !== ownId) {
    const linked = device ? ((await sql`SELECT 1 FROM guest_profile_devices_tbl WHERE profile_id = ${holder.id} AND device_key = ${device}`) as any[]).length > 0 : false
    if (!linked) throw new GuestOrderError("هذا الرقم مسجّل مسبقاً — تحقّق من رقمك لاستعادة بياناتك", 409, "verify_required")
  }
  const pointId = source.kind === "store" ? source.posPointId : null
  const locationId = source.kind === "table" ? source.locationId : null
  const [row] = (await sql`
    INSERT INTO guest_profiles_tbl (name, phone, birth_date, gender, city, address, latitude, longitude, favourite_product_ids, favourite_names, favourite_note,
      consent_sms, consent_whatsapp, source, pos_point_id, restaurant_location_id, source_name, device_key, ip)
    VALUES (${name}, ${holder ? holder.phone : phone}, ${birth}, ${gender}, ${text(input.city, 80) || null}, ${text(input.address, 250) || null},
      ${hasLocation ? lat : null}, ${hasLocation ? lng : null}, ${favouriteIds}::int[], ${favouriteNames}::text[], ${text(input.favourite_note, 300) || null},
      ${input.consent_sms !== false}, ${input.consent_whatsapp !== false}, ${source.kind}, ${pointId}, ${locationId}, ${text(source.name, 150) || null}, ${device}, ${ip || null})
    ON CONFLICT (phone) DO UPDATE SET
      name = EXCLUDED.name, birth_date = COALESCE(EXCLUDED.birth_date, guest_profiles_tbl.birth_date), gender = COALESCE(EXCLUDED.gender, guest_profiles_tbl.gender),
      city = COALESCE(EXCLUDED.city, guest_profiles_tbl.city), address = COALESCE(EXCLUDED.address, guest_profiles_tbl.address),
      latitude = COALESCE(EXCLUDED.latitude, guest_profiles_tbl.latitude), longitude = COALESCE(EXCLUDED.longitude, guest_profiles_tbl.longitude),
      favourite_product_ids = CASE WHEN cardinality(EXCLUDED.favourite_product_ids) > 0 THEN EXCLUDED.favourite_product_ids ELSE guest_profiles_tbl.favourite_product_ids END,
      favourite_names = CASE WHEN cardinality(EXCLUDED.favourite_names) > 0 THEN EXCLUDED.favourite_names ELSE guest_profiles_tbl.favourite_names END,
      favourite_note = COALESCE(EXCLUDED.favourite_note, guest_profiles_tbl.favourite_note),
      consent_sms = EXCLUDED.consent_sms, consent_whatsapp = EXCLUDED.consent_whatsapp,
      device_key = COALESCE(EXCLUDED.device_key, guest_profiles_tbl.device_key), ip = EXCLUDED.ip,
      visits = guest_profiles_tbl.visits + 1, updated_at = now()
    RETURNING id
  `) as any[]
  if (device) await linkDevice(Number(row.id), device)
  return { ok: true, id: Number(row.id) }
}

// ------------------------------------------------------------------
// شاشة الموظفين
// ------------------------------------------------------------------
export type GuestProfileFilters = { search?: string; birthday?: "today" | "week" | "month" | ""; source?: string; consent?: "sms" | "whatsapp" | "" }

export async function listGuestProfiles(filters: GuestProfileFilters) {
  await ensureGuestProfileTables()
  const pattern = filters.search?.trim() ? `%${filters.search.trim()}%` : null
  const birthday = filters.birthday || null
  const source = filters.source === "store" || filters.source === "table" ? filters.source : null
  const consent = filters.consent || null
  return sql`
    SELECT g.*, date_part('year', age(g.birth_date))::int AS age,
      CASE WHEN g.birth_date IS NULL THEN NULL ELSE
        (make_date(EXTRACT(YEAR FROM CURRENT_DATE)::int, EXTRACT(MONTH FROM g.birth_date)::int, LEAST(EXTRACT(DAY FROM g.birth_date)::int, 28))
          + (EXTRACT(DAY FROM g.birth_date)::int - LEAST(EXTRACT(DAY FROM g.birth_date)::int, 28)) * interval '1 day')::date END AS birthday_this_year,
      g.source_name
    FROM guest_profiles_tbl g
    WHERE (${pattern}::text IS NULL OR g.name ILIKE ${pattern} OR g.phone ILIKE ${pattern} OR COALESCE(g.city, '') ILIKE ${pattern}
           OR array_to_string(g.favourite_names, ' ') ILIKE ${pattern})
      AND (${source}::text IS NULL OR g.source = ${source})
      AND (${consent}::text IS NULL OR (${consent} = 'sms' AND g.consent_sms) OR (${consent} = 'whatsapp' AND g.consent_whatsapp))
      AND (${birthday}::text IS NULL OR (g.birth_date IS NOT NULL AND (
        (${birthday} = 'today' AND EXTRACT(MONTH FROM g.birth_date) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM g.birth_date) = EXTRACT(DAY FROM CURRENT_DATE))
        OR (${birthday} = 'month' AND EXTRACT(MONTH FROM g.birth_date) = EXTRACT(MONTH FROM CURRENT_DATE))
        OR (${birthday} = 'week' AND (
          SELECT bool_or(EXTRACT(MONTH FROM d) = EXTRACT(MONTH FROM g.birth_date) AND EXTRACT(DAY FROM d) = EXTRACT(DAY FROM g.birth_date))
          FROM generate_series(CURRENT_DATE, CURRENT_DATE + 6, interval '1 day') d)))))
    ORDER BY g.updated_at DESC LIMIT 5000
  `
}

export async function updateGuestProfile(id: number, input: any) {
  await ensureGuestProfileTables()
  const name = text(input.name, 120)
  if (name.length < 2) throw new GuestOrderError("أدخل الاسم")
  await sql`UPDATE guest_profiles_tbl SET name = ${name}, consent_sms = ${input.consent_sms !== false}, consent_whatsapp = ${input.consent_whatsapp !== false},
    notes = ${text(input.notes, 2000) || null}, updated_at = now() WHERE id = ${id}`
}

export async function deleteGuestProfile(id: number) {
  await ensureGuestProfileTables()
  await sql`DELETE FROM guest_profiles_tbl WHERE id = ${id}`
}

export async function profilesForMessaging(ids: number[]) {
  await ensureGuestProfileTables()
  return (await sql`SELECT id, name, phone, birth_date, consent_sms FROM guest_profiles_tbl WHERE id = ANY(${ids}::int[])`) as any[]
}
