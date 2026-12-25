import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { logSms } from "@/lib/sms"

// ───────── واتساب لرموز التحقق (2026-12-24) ─────────
// مزوّد واحد يُختار من «إعدادات الرسائل SMS ⇐ واتساب»:
//  • meta      — WhatsApp Cloud API الرسمي: قالب مصادقة (authentication) معتمد في Meta، الرمز يُمرَّر للقالب (نص + زر نسخ).
//  • ultramsg  — بوابة UltraMsg (رقم واتساب عادي مربوط بـ QR): نص حر.
//  • wasender  — بوابة WasenderAPI (رقم مربوط بـ QR، مفتاح API واحد Bearer): نص حر. التجربة المجانية: طلب واحد في الدقيقة ⇐ لا فحوص إضافية قبل الإرسال.
//  • greenapi  — بوابة Green-API: نص حر.
// use_for_otp ⇐ رموز التحقق في صفحات الطلب أونلاين (/s و /t): «النقاط الذهبية» واسترجاع بيانات الزبون (lib/store-loyalty.ts، lib/guest-profiles.ts).
// الرموز السرية لا تُعاد للواجهة أبداً (has_* فقط)؛ تُحفظ كما هي إن تُركت فارغة.

export type WhatsAppProvider = "meta" | "ultramsg" | "greenapi" | "wasender"
export type WhatsAppSettings = {
  enabled: boolean
  provider: WhatsAppProvider
  use_for_otp: boolean
  country_code: string
  meta_phone_number_id: string
  meta_waba_id: string
  meta_doc_template_name: string
  meta_doc_template_lang: string
  meta_text_template_name: string
  meta_text_template_lang: string
  meta_access_token: string
  meta_template_name: string
  meta_template_lang: string
  meta_api_version: string
  ultramsg_instance_id: string
  ultramsg_token: string
  wasender_token: string
  greenapi_url: string
  greenapi_instance_id: string
  greenapi_token: string
}
export type WhatsAppSendResult = { sent: boolean; response: string; error?: string; note?: string }

const SECRETS = ["meta_access_token", "ultramsg_token", "greenapi_token", "wasender_token"] as const
const DEFAULTS: WhatsAppSettings = {
  enabled: false, provider: "meta", use_for_otp: true, country_code: "970",
  meta_phone_number_id: "", meta_waba_id: "", meta_doc_template_name: "", meta_doc_template_lang: "ar", meta_text_template_name: "", meta_text_template_lang: "ar", meta_access_token: "", meta_template_name: "", meta_template_lang: "ar", meta_api_version: "v21.0",
  ultramsg_instance_id: "", ultramsg_token: "", wasender_token: "",
  greenapi_url: "https://api.green-api.com", greenapi_instance_id: "", greenapi_token: "",
}

function ensureSchema() {
  return runSchemaOnce("lib/whatsapp-gateway.ts#ensureSchema", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS whatsapp_gateway_tbl (
        id INTEGER PRIMARY KEY DEFAULT 1,
        settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_by VARCHAR(64),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
  })
}

const str = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max)

export async function getWhatsAppSettings(): Promise<WhatsAppSettings> {
  await ensureSchema()
  const [row] = (await sql`SELECT settings FROM whatsapp_gateway_tbl WHERE id = 1`) as any[]
  const saved = (row?.settings && typeof row.settings === "object" ? row.settings : {}) as Partial<WhatsAppSettings>
  const merged = { ...DEFAULTS, ...saved }
  return { ...merged, provider: (["meta", "ultramsg", "greenapi", "wasender"] as const).includes(merged.provider) ? merged.provider : "meta", enabled: merged.enabled === true, use_for_otp: merged.use_for_otp !== false }
}

/** للواجهة: بلا الرموز السرية */
export async function publicWhatsAppSettings() {
  const settings = await getWhatsAppSettings()
  const out: Record<string, unknown> = { ...settings }
  for (const key of SECRETS) { out[`has_${key}`] = Boolean(settings[key]); out[key] = "" }
  return out
}

export async function saveWhatsAppSettings(input: any, userId: string | null) {
  const current = await getWhatsAppSettings()
  const next: WhatsAppSettings = {
    enabled: input?.enabled === true,
    provider: (["meta", "ultramsg", "greenapi", "wasender"] as const).includes(input?.provider) ? input.provider : "meta",
    use_for_otp: input?.use_for_otp !== false,
    country_code: str(input?.country_code, 4).replace(/\D/g, "") || "970",
    meta_phone_number_id: str(input?.meta_phone_number_id, 40).replace(/\D/g, ""),
    meta_waba_id: str(input?.meta_waba_id, 40).replace(/\D/g, ""),
    meta_doc_template_name: str(input?.meta_doc_template_name, 120),
    meta_doc_template_lang: str(input?.meta_doc_template_lang, 10) || "ar",
    meta_text_template_name: str(input?.meta_text_template_name, 120),
    meta_text_template_lang: str(input?.meta_text_template_lang, 10) || "ar",
    meta_access_token: current.meta_access_token,
    meta_template_name: str(input?.meta_template_name, 120),
    meta_template_lang: str(input?.meta_template_lang, 10) || "ar",
    meta_api_version: /^v\d+\.\d+$/.test(str(input?.meta_api_version, 10)) ? str(input.meta_api_version, 10) : "v21.0",
    ultramsg_instance_id: str(input?.ultramsg_instance_id, 60),
    ultramsg_token: current.ultramsg_token,
    wasender_token: current.wasender_token,
    greenapi_url: str(input?.greenapi_url, 200).replace(/\/+$/, "") || DEFAULTS.greenapi_url,
    greenapi_instance_id: str(input?.greenapi_instance_id, 40).replace(/\D/g, ""),
    greenapi_token: current.greenapi_token,
  }
  for (const key of SECRETS) { const value = str(input?.[key], 2000); if (value) next[key] = value }
  if (next.greenapi_url && !/^https:\/\//i.test(next.greenapi_url)) throw new Error("رابط Green-API يجب أن يبدأ بـ https://")
  await ensureSchema()
  await sql`
    INSERT INTO whatsapp_gateway_tbl (id, settings, updated_by, updated_at) VALUES (1, ${JSON.stringify(next)}::jsonb, ${userId}, NOW())
    ON CONFLICT (id) DO UPDATE SET settings = EXCLUDED.settings, updated_by = EXCLUDED.updated_by, updated_at = NOW()`
}

/** هل الإعدادات مكتملة للمزوّد المختار؟ (null = جاهز، وإلا سبب النقص) */
export function whatsAppMissing(settings: WhatsAppSettings) {
  if (!settings.enabled) return "خدمة واتساب غير مفعّلة"
  if (settings.provider === "meta") {
    if (!settings.meta_phone_number_id || !settings.meta_access_token) return "أدخل Phone number ID و Access token"
    if (!settings.meta_template_name) return "أدخل اسم قالب المصادقة المعتمد في Meta"
  } else if (settings.provider === "wasender") {
    if (!settings.wasender_token) return "أدخل API Access Token من WasenderAPI"
  } else if (settings.provider === "ultramsg") {
    if (!settings.ultramsg_instance_id || !settings.ultramsg_token) return "أدخل Instance ID و Token من UltraMsg"
  } else if (!settings.greenapi_instance_id || !settings.greenapi_token) return "أدخل idInstance و apiTokenInstance من Green-API"
  return null
}

/** جاهز لرموز التحقق في صفحات الطلب أونلاين؟ */
export async function whatsAppOtpReady() {
  try { const settings = await getWhatsAppSettings(); return settings.use_for_otp && !whatsAppMissing(settings) ? settings : null } catch { return null }
}

/** رقم دولي بلا + : 00970… ⇐ 970…؛ 05… ⇐ مفتاح الدولة (059/056 ⇐ 970 دائماً، وبقية 05 ⇐ 972 إن كان المفتاح فلسطين/إسرائيل) */
export function whatsAppNumber(phone: string, countryCode: string) {
  let digits = String(phone ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "")
  if (digits.startsWith("00")) return digits.slice(2)
  if (digits.startsWith("0")) {
    digits = digits.slice(1)
    const cc = countryCode.replace(/\D/g, "") || "970"
    if ((cc === "970" || cc === "972") && /^5\d{8}$/.test(digits)) return `${/^5[69]/.test(digits) ? "970" : "972"}${digits}`
    return `${cc}${digits}`
  }
  return digits
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
  const text = await response.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* نص */ }
  return { ok: response.ok, status: response.status, text: text.slice(0, 500), json }
}

/** باقة Green-API المجانية: 3 أرقام مراسلة في الشهر — رسالة واضحة بدل JSON الخام */
function greenQuotaError(json: any, text: string) {
  const blob = `${JSON.stringify(json ?? "")} ${text}`
  if (!/QUOTE_EXCEEDED|quota has been exceeded/i.test(blob)) return null
  const allowed = [...new Set((blob.match(/\d{6,15}@c\.us/g) || []).map((chat) => chat.replace("@c.us", "")))]
  return `انتهت حصة باقة Green-API: الباقة المجانية تسمح بمراسلة 3 أرقام فقط في الشهر${allowed.length ? ` (المسموح الآن: ${allowed.map((n) => "+" + n).join("، ")})` : ""} — رقِّ الباقة من console.green-api.com أو راسل أحد هذه الأرقام`
}

const greenUrl = (settings: WhatsAppSettings, method: string) => `${settings.greenapi_url}/waInstance${settings.greenapi_instance_id}/${method}/${encodeURIComponent(settings.greenapi_token)}`

/** 970↔972 لأرقام 5xxxxxxxx — واتساب يسجّل جوال فلسطين أحياناً على 972 */
const alternatePrefix = (to: string) => (/^97[02]5\d{8}$/.test(to) ? `${to.startsWith("970") ? "972" : "970"}${to.slice(3)}` : null)

async function greenHasWhatsApp(settings: WhatsAppSettings, number: string): Promise<boolean | null> {
  try {
    const result = await postJson(greenUrl(settings, "checkWhatsapp"), { phoneNumber: Number(number) })
    if (greenQuotaError(result.json, result.text)) return null
    return result.ok && typeof result.json?.existsWhatsapp === "boolean" ? result.json.existsWhatsapp : null
  } catch { return null }
}

/** الرقم الذي عليه واتساب فعلاً (أو الأصلي إن تعذّر الفحص) */
async function greenResolveNumber(settings: WhatsAppSettings, to: string): Promise<{ number: string; error?: string }> {
  const exists = await greenHasWhatsApp(settings, to)
  if (exists !== false) return { number: to }
  const other = alternatePrefix(to)
  if (other && (await greenHasWhatsApp(settings, other)) === true) return { number: other }
  return { number: to, error: `الرقم +${to} غير مسجّل على واتساب${other ? ` (ولا +${other})` : ""}` }
}

const GREEN_STATES: Record<string, string> = {
  notAuthorized: "الحساب غير مربوط — امسح رمز QR من لوحة Green-API بهاتف واتساب",
  blocked: "رقم واتساب المربوط محظور من واتساب",
  sleepMode: "الهاتف المربوط غير متصل بالإنترنت أو واتساب مغلق عليه",
  starting: "الحساب قيد التشغيل — انتظر دقيقة وأعد المحاولة",
  yellowCard: "واتساب أوقف الإرسال مؤقتاً من هذا الرقم (yellowCard) — خفّف الإرسال",
}

/** تشخيص Green-API للاختبار: حالة الربط ⇐ الرقم ⇐ الإرسال ⇐ حالة الرسالة بعد ثوانٍ */
async function greenTest(settings: WhatsAppSettings, to: string, message: string): Promise<WhatsAppSendResult> {
  const state = await fetch(greenUrl(settings, "getStateInstance"), { signal: AbortSignal.timeout(15_000) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }))
  if (state.status === 401 || state.status === 403) return { sent: false, response: "", error: "Green-API رفض الطلب — تحقق من idInstance و apiTokenInstance و apiUrl" }
  const current = String(state.json?.stateInstance || "")
  if (current && current !== "authorized") return { sent: false, response: JSON.stringify(state.json), error: GREEN_STATES[current] || `حالة الحساب في Green-API: ${current}` }
  const result = await sendText(settings, to, message)
  if (!result.sent) return result
  let idMessage = ""
  try { idMessage = String(JSON.parse(result.response)?.idMessage || "") } catch { /* */ }
  const chat = await greenResolveNumber(settings, to)
  if (!idMessage) return result
  await new Promise((resolve) => setTimeout(resolve, 5000))
  try {
    const status = await postJson(greenUrl(settings, "getMessage"), { chatId: `${chat.number}@c.us`, idMessage })
    const value = String(status.json?.statusMessage || status.json?.status || "")
    if (value === "failed" || value === "noAccount" || value === "notInGroup") return { sent: false, response: status.text, error: `لم تُسلَّم الرسالة (${value})` }
    const label: Record<string, string> = { pending: "في الانتظار — الهاتف المربوط لم يرسلها بعد", sent: "أُرسلت (علامة صح واحدة)", delivered: "وصلت للهاتف", read: "قُرئت" }
    return { ...result, note: `إلى +${chat.number} — الحالة: ${label[value] || value || "غير معروفة"}` }
  } catch {
    return { ...result, note: `إلى +${chat.number}` }
  }
}

/** نص حر (UltraMsg / Green-API). Meta لا تقبل نصاً حراً لزبون لم يراسلك خلال 24 ساعة ⇐ استعمل sendWhatsAppCode. */
async function sendText(settings: WhatsAppSettings, to: string, message: string): Promise<WhatsAppSendResult> {
  if (settings.provider === "wasender") {
    const result = await postJson("https://www.wasenderapi.com/api/send-message", { to: `+${to}`, text: message }, { Authorization: `Bearer ${settings.wasender_token}` })
    const sent = result.ok && result.json?.success === true
    let error: string | undefined
    if (!sent) {
      const raw = String(result.json?.message || result.text || `WasenderAPI ${result.status}`)
      error = result.status === 401 || /unauthori[sz]ed|invalid.*(token|key)/i.test(raw) ? "WasenderAPI رفض المفتاح — انسخ API Access Token من صفحة الجلسة (Credentials)"
        : result.status === 429 || /rate limit|per minute/i.test(raw) ? "التجربة المجانية في WasenderAPI تسمح بطلب واحد في الدقيقة — انتظر دقيقة ثم أعد المحاولة"
        : /not connected|need_scan|logged_out/i.test(raw) ? "جلسة واتساب في WasenderAPI غير متصلة — أعد ربطها بمسح رمز QR"
        : /subscription/i.test(raw) ? "لا يوجد اشتراك فعّال في WasenderAPI"
        : raw
    }
    return { sent, response: result.text, error, note: sent ? `إلى +${to}` : undefined }
  }
  if (settings.provider === "ultramsg") {
    const url = `https://api.ultramsg.com/${encodeURIComponent(settings.ultramsg_instance_id)}/messages/chat`
    const form = new URLSearchParams({ token: settings.ultramsg_token, to: `+${to}`, body: message })
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form, signal: AbortSignal.timeout(20_000) })
    const text = (await response.text()).slice(0, 500)
    let json: any = null
    try { json = JSON.parse(text) } catch { /* */ }
    const sent = response.ok && (json?.sent === "true" || json?.sent === true)
    return { sent, response: text, error: sent ? undefined : String(json?.error?.[0]?.message || json?.error || json?.message || `UltraMsg ${response.status}`) }
  }
  if (settings.provider === "greenapi") {
    // Green-API يقبل الرسالة (idMessage) حتى لرقم بلا واتساب ⇐ نتحقق من الرقم أولاً، وأرقام فلسطين قد تكون مسجّلة على 970 أو 972
    const chat = await greenResolveNumber(settings, to)
    if (chat.error) return { sent: false, response: "", error: chat.error }
    const url = greenUrl(settings, "sendMessage")
    const result = await postJson(url, { chatId: `${chat.number}@c.us`, message })
    const sent = result.ok && Boolean(result.json?.idMessage)
    const denied = result.status === 401 || result.status === 403 ? "Green-API رفض الطلب — تحقق من idInstance و apiTokenInstance وأن الرقم مربوط (Authorized)" : ""
    return { sent, response: result.text, error: sent ? undefined : String(greenQuotaError(result.json, result.text) || result.json?.message || denied || result.text || `Green-API ${result.status}`) }
  }
  return { sent: false, response: "", error: "Meta Cloud API ترسل القوالب المعتمدة فقط — استعمل «إرسال رمز تجريبي»" }
}

/** ينشئ قالب Authentication في Meta بالصيغة الصحيحة (لا نص في BODY — Meta تكتبه بنفسها) مع زر «نسخ الرمز»،
 *  أو يعيد حالة القالب إن كان موجوداً. يحفظ الاسم واللغة في الإعدادات. */
export async function createMetaAuthTemplate(nameRaw: unknown, langRaw: unknown, userId: string | null) {
  const settings = await getWhatsAppSettings()
  if (!settings.meta_waba_id) throw new Error("أدخل WhatsApp Business Account ID ثم احفظ")
  if (!settings.meta_access_token) throw new Error("أدخل Access token ثم احفظ")
  const name = str(nameRaw, 120).toLowerCase() || "noon_otp"
  if (!/^[a-z0-9_]{1,120}$/.test(name)) throw new Error("اسم القالب: أحرف إنجليزية صغيرة وأرقام و _ فقط")
  const language = str(langRaw, 10) || settings.meta_template_lang || "ar"
  const base = `https://graph.facebook.com/${settings.meta_api_version}/${settings.meta_waba_id}/message_templates`
  const auth = { Authorization: `Bearer ${settings.meta_access_token}` }
  const readStatus = async () => {
    const response = await fetch(`${base}?name=${encodeURIComponent(name)}&fields=name,status,language,category`, { headers: auth, signal: AbortSignal.timeout(20_000) })
    const json: any = await response.json().catch(() => null)
    if (!response.ok) throw new Error(String(json?.error?.error_user_msg || json?.error?.message || `Meta ${response.status}`))
    return (Array.isArray(json?.data) ? json.data : []).find((row: any) => row.name === name && row.language === language) || null
  }
  const save = async () => saveWhatsAppSettings({ ...settings, meta_template_name: name, meta_template_lang: language, meta_access_token: "", ultramsg_token: "", greenapi_token: "", wasender_token: "" }, userId)
  const existing = await readStatus()
  if (existing) { await save(); return { created: false, name, language, status: String(existing.status || ""), category: String(existing.category || "") } }
  const result = await postJson(base, {
    name, language, category: "AUTHENTICATION",
    components: [
      { type: "BODY", add_security_recommendation: true },
      { type: "FOOTER", code_expiration_minutes: 10 },
      { type: "BUTTONS", buttons: [{ type: "OTP", otp_type: "COPY_CODE" }] },
    ],
  }, auth)
  if (!result.ok) throw new Error(String(result.json?.error?.error_user_msg || result.json?.error?.message || `Meta ${result.status}`))
  await save()
  return { created: true, name, language, status: String(result.json?.status || "PENDING"), category: String(result.json?.category || "AUTHENTICATION") }
}

async function sendMetaTemplate(settings: WhatsAppSettings, to: string, code: string): Promise<WhatsAppSendResult> {
  const url = `https://graph.facebook.com/${settings.meta_api_version}/${settings.meta_phone_number_id}/messages`
  // قالب المصادقة في Meta: متغيّر النص {{1}} = الرمز، وزر «نسخ الرمز» (url/copy_code) يأخذ الرمز أيضاً
  const body = {
    messaging_product: "whatsapp", to, type: "template",
    template: {
      name: settings.meta_template_name, language: { code: settings.meta_template_lang },
      components: [
        { type: "body", parameters: [{ type: "text", text: code }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
      ],
    },
  }
  let result = await postJson(url, body, { Authorization: `Bearer ${settings.meta_access_token}` })
  // قالب Utility عادي (نص {{1}} بلا زر «نسخ الرمز») ⇐ عدم تطابق المتغيرات ⇐ نعيد بدون مكوّن الزر
  const mismatch = [132000, 132012].includes(Number(result.json?.error?.code))
  if (!result.ok && mismatch) {
    body.template.components = body.template.components.filter((component) => component.type === "body")
    result = await postJson(url, body, { Authorization: `Bearer ${settings.meta_access_token}` })
  }
  const sent = result.ok && Array.isArray(result.json?.messages) && result.json.messages.length > 0
  const metaError = result.json?.error
  // أشهر أخطاء Meta برسالة عربية واضحة (الأصل في «سجل الرسائل» ⇐ response)
  const META_ERRORS: Record<number, string> = {
    190: "انتهت صلاحية Access token أو غير صحيح — انسخ رمزاً دائماً من جديد",
    100: "بيانات غير صحيحة — تحقق من Phone number ID",
    10: "الرمز لا يملك صلاحية whatsapp_business_messaging",
    132001: "القالب غير موجود أو غير معتمد بعد بهذا الاسم واللغة — طابق الاسم واللغة كما في Meta",
    132000: "عدد متغيرات القالب لا يطابق — يجب أن يكون قالب Authentication مع زر «نسخ الرمز»",
    132012: "صيغة متغيرات القالب غير صحيحة — استعمل قالب Authentication مع زر «نسخ الرمز»",
    131030: "رقم المستلم غير مضاف لقائمة الأرقام المسموحة (رقم Meta التجريبي)",
    131026: "تعذر التسليم — الرقم غير مسجّل على واتساب أو لم يقبل الشروط",
    131047: "مرّ أكثر من 24 ساعة على آخر رسالة من الزبون — يجب الإرسال بقالب",
    131048: "Meta أوقف الإرسال مؤقتاً من هذا الرقم (حد الجودة/البريد المزعج)",
    131056: "رسائل كثيرة لنفس الرقم — انتظر قليلاً",
    133010: "رقم واتساب غير مسجّل في Cloud API",
    368: "الحساب مقيّد مؤقتاً من Meta بسبب مخالفة السياسات",
    80007: "تجاوزت حد الطلبات في Meta — حاول بعد قليل",
  }
  const errorCode = Number(metaError?.code)
  const known = META_ERRORS[errorCode] || (metaError?.error_subcode ? META_ERRORS[Number(metaError.error_subcode)] : "")
  return { sent, response: result.text, error: sent ? undefined : String(known ? `${known} (${errorCode})` : metaError?.error_user_msg || metaError?.message || `Meta ${result.status}`), note: sent ? `إلى +${to}` : undefined }
}

/** يرسل رمز تحقق من 6 أرقام عبر المزوّد المختار، ويُسجَّل في «سجل الرسائل» بلا الرمز. */
export async function sendWhatsAppCode(phone: string, code: string, text: string, meta: { partyName?: string | null; docKey?: string; userId?: string | null; settings?: WhatsAppSettings } = {}) {
  const settings = meta.settings || (await getWhatsAppSettings())
  const missing = whatsAppMissing(settings)
  if (missing) return { sent: false, response: "", error: missing } as WhatsAppSendResult
  const to = whatsAppNumber(phone, settings.country_code)
  if (to.length < 9) return { sent: false, response: "", error: "رقم جوال غير صحيح" } as WhatsAppSendResult
  let result: WhatsAppSendResult
  try {
    result = settings.provider === "meta" ? await sendMetaTemplate(settings, to, code) : await sendText(settings, to, text)
  } catch (error) {
    result = { sent: false, response: "", error: error instanceof Error ? error.message : "تعذر الاتصال بمزوّد واتساب" }
  }
  await logSms({ docKey: meta.docKey || "whatsapp_otp", mobile: `wa:${to}`, partyName: meta.partyName, message: `[واتساب] ${text.split(code).join("••••••")}`, result, auto: !meta.userId, userId: meta.userId }).catch(() => null)
  return result
}

/** «رسالة تجريبية» من شاشة الإعدادات: نص حر للبوابات، أو رمز تجريبي عبر قالب Meta. */
export async function sendWhatsAppTest(phone: string, message: string, userId: string | null) {
  const settings = await getWhatsAppSettings()
  const testSettings = { ...settings, enabled: true }
  const missing = whatsAppMissing(testSettings)
  if (missing) return { sent: false, response: "", error: missing } as WhatsAppSendResult
  const to = whatsAppNumber(phone, settings.country_code)
  if (to.length < 9) return { sent: false, response: "", error: "رقم جوال غير صحيح" } as WhatsAppSendResult
  if (settings.provider === "meta") return sendWhatsAppCode(phone, "123456", "123456 رمز تجريبي", { docKey: "whatsapp_test", partyName: "رسالة تجريبية", userId, settings: testSettings })
  let result: WhatsAppSendResult
  try { result = settings.provider === "greenapi" ? await greenTest(testSettings, to, message) : await sendText(testSettings, to, message) }
  catch (error) { result = { sent: false, response: "", error: error instanceof Error ? error.message : "تعذر الاتصال بمزوّد واتساب" } }
  await logSms({ docKey: "whatsapp_test", mobile: `wa:${to}`, partyName: "رسالة تجريبية", message: `[واتساب] ${message}`, result, userId }).catch(() => null)
  return result
}

// ───────── إرسال مستند (PDF سند/فاتورة) مباشرة — زر «إرسال مباشر» في نافذة واتساب السندات (2026-12-24) ─────────
// Meta: يُرفع الملف لوسائط واتساب ثم يُرسل بقالب Utility بترويسة Document (meta_doc_template_name) — النص الحر مسموح فقط
//       إن راسلك الزبون خلال 24 ساعة. البوابات (WasenderAPI/UltraMsg/Green-API) تجلب الملف من رابط مؤقت عام
//       /api/portal/wa-file/<db.secret> (ساعتان، يُحذف بعدها) — لذا تعمل على الخادم الحي فقط لا على localhost.

/** إرسال المستندات يكفيه تفعيل واتساب وبيانات الاتصال (لا يحتاج قالب الرموز) */
export function whatsAppDocMissing(settings: WhatsAppSettings) {
  if (!settings.enabled) return "خدمة واتساب غير مفعّلة"
  if (settings.provider === "meta") return !settings.meta_phone_number_id || !settings.meta_access_token ? "أدخل Phone number ID و Access token" : null
  return whatsAppMissing({ ...settings, enabled: true })
}

export async function whatsAppDocsReady() {
  try { return !whatsAppDocMissing(await getWhatsAppSettings()) } catch { return false }
}

const FILE_HOURS = 2
function ensureFilesTable() {
  return runSchemaOnce("lib/whatsapp-gateway.ts#ensureFilesTable", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS whatsapp_files_tbl (
        secret_hash VARCHAR(64) PRIMARY KEY,
        filename VARCHAR(160) NOT NULL,
        mime VARCHAR(80) NOT NULL,
        content BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
  })
}
const sha256 = async (value: string) => (await import("node:crypto")).createHash("sha256").update(value).digest("hex")

async function storeTempFile(blob: Blob, filename: string, publicBase: string) {
  await ensureFilesTable()
  const { randomBytes } = await import("node:crypto")
  const { resolveCurrentDbName } = await import("@/lib/database")
  const { portalToken } = await import("@/lib/customer-portal")
  const secret = randomBytes(32).toString("hex")
  await sql`DELETE FROM whatsapp_files_tbl WHERE created_at < NOW() - make_interval(hours => ${FILE_HOURS})`
  await sql`
    INSERT INTO whatsapp_files_tbl (secret_hash, filename, mime, content)
    VALUES (${await sha256(secret)}, ${filename}, ${blob.type || "application/pdf"}, ${Buffer.from(await blob.arrayBuffer())})`
  const token = portalToken(await resolveCurrentDbName(), secret)
  return `${publicBase.replace(/\/$/, "")}/api/portal/wa-file/${token}/${encodeURIComponent(filename)}`
}

/** للرابط العام: الملف إن لم تنتهِ مدته (يُستدعى داخل withTenantDb لقاعدة الرابط) */
export async function readTempFile(secret: string) {
  await ensureFilesTable()
  const [row] = (await sql`
    SELECT filename, mime, content FROM whatsapp_files_tbl
    WHERE secret_hash = ${await sha256(secret)} AND created_at > NOW() - make_interval(hours => ${FILE_HOURS})`) as any[]
  return row ? { filename: String(row.filename), mime: String(row.mime), content: Buffer.from(row.content) } : null
}

/** نص متغيّر قالب Meta: سطر واحد بلا مسافات متتالية كثيرة */
const templateText = (value: string) => value.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim().slice(0, 900) || "-"

async function sendMetaDocument(settings: WhatsAppSettings, to: string, blob: Blob, filename: string, caption: string): Promise<WhatsAppSendResult> {
  const base = `https://graph.facebook.com/${settings.meta_api_version}/${settings.meta_phone_number_id}`
  const auth = { Authorization: `Bearer ${settings.meta_access_token}` }
  const upload = new FormData()
  upload.append("messaging_product", "whatsapp")
  upload.append("type", blob.type || "application/pdf")
  upload.append("file", blob, filename)
  const uploadResponse = await fetch(`${base}/media`, { method: "POST", headers: auth, body: upload, signal: AbortSignal.timeout(60_000) })
  const uploaded: any = await uploadResponse.json().catch(() => null)
  if (!uploadResponse.ok || !uploaded?.id) return { sent: false, response: JSON.stringify(uploaded ?? ""), error: String(uploaded?.error?.message || "تعذر رفع الملف إلى واتساب") }
  const document = { id: uploaded.id, filename }
  const payload = settings.meta_doc_template_name
    ? {
        messaging_product: "whatsapp", to, type: "template",
        template: {
          name: settings.meta_doc_template_name, language: { code: settings.meta_doc_template_lang || settings.meta_template_lang || "ar" },
          components: [
            { type: "header", parameters: [{ type: "document", document }] },
            { type: "body", parameters: [{ type: "text", text: templateText(caption) }] },
          ],
        },
      }
    : { messaging_product: "whatsapp", to, type: "document", document: { ...document, caption } }
  const result = await postJson(`${base}/messages`, payload, auth)
  const sent = result.ok && Array.isArray(result.json?.messages) && result.json.messages.length > 0
  if (sent) return { sent, response: result.text, note: `إلى +${to}` }
  const code = Number(result.json?.error?.code)
  const error = code === 131047 || code === 131051
    ? "الزبون لم يراسلك خلال 24 ساعة — Meta تسمح عندها بالقوالب فقط: أنشئ قالب Utility بترويسة Document ونص فيه متغيّر واحد {{1}} واكتب اسمه في «قالب إرسال المستندات»"
    : code === 132001 ? "قالب إرسال المستندات غير موجود أو غير معتمد بهذا الاسم واللغة (132001)"
    : code === 132000 || code === 132012 ? "قالب المستندات يجب أن يكون: ترويسة Document + نص فيه متغيّر واحد {{1}} فقط"
    : String(result.json?.error?.error_user_msg || result.json?.error?.message || `Meta ${result.status}`)
  return { sent: false, response: result.text, error }
}

async function sendGatewayDocument(settings: WhatsAppSettings, to: string, url: string, filename: string, caption: string): Promise<WhatsAppSendResult> {
  if (settings.provider === "wasender") {
    const result = await postJson("https://www.wasenderapi.com/api/send-message", { to: `+${to}`, text: caption || filename, documentUrl: url, fileName: filename }, { Authorization: `Bearer ${settings.wasender_token}` })
    const sent = result.ok && result.json?.success === true
    return { sent, response: result.text, error: sent ? undefined : String(result.json?.message || `WasenderAPI ${result.status}`), note: sent ? `إلى +${to}` : undefined }
  }
  if (settings.provider === "ultramsg") {
    const form = new URLSearchParams({ token: settings.ultramsg_token, to: `+${to}`, filename, document: url, caption })
    const response = await fetch(`https://api.ultramsg.com/${encodeURIComponent(settings.ultramsg_instance_id)}/messages/document`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form, signal: AbortSignal.timeout(30_000) })
    const text = (await response.text()).slice(0, 500)
    let json: any = null
    try { json = JSON.parse(text) } catch { /* */ }
    const sent = response.ok && (json?.sent === "true" || json?.sent === true)
    return { sent, response: text, error: sent ? undefined : String(json?.error?.[0]?.message || json?.error || `UltraMsg ${response.status}`), note: sent ? `إلى +${to}` : undefined }
  }
  const chat = await greenResolveNumber(settings, to)
  if (chat.error) return { sent: false, response: "", error: chat.error }
  const result = await postJson(greenUrl(settings, "sendFileByUrl"), { chatId: `${chat.number}@c.us`, urlFile: url, fileName: filename, caption })
  const sent = result.ok && Boolean(result.json?.idMessage)
  return { sent, response: result.text, error: sent ? undefined : String(greenQuotaError(result.json, result.text) || result.json?.message || `Green-API ${result.status}`), note: sent ? `إلى +${chat.number}` : undefined }
}

/** «إرسال مباشر» لملف السند عبر مزوّد واتساب المختار — يُسجَّل في «سجل الرسائل» */
export async function sendWhatsAppDocument(input: { phone: string; blob: Blob; filename: string; caption: string; recipient?: string | null; publicBase: string; userId?: string | null }) {
  const settings = await getWhatsAppSettings()
  const missing = whatsAppDocMissing(settings)
  if (missing) return { sent: false, response: "", error: missing } as WhatsAppSendResult
  const to = whatsAppNumber(input.phone, settings.country_code)
  if (to.length < 9) return { sent: false, response: "", error: "رقم جوال غير صحيح" } as WhatsAppSendResult
  let result: WhatsAppSendResult
  try {
    if (settings.provider === "meta") result = await sendMetaDocument(settings, to, input.blob, input.filename, input.caption)
    else {
      if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0)/i.test(input.publicBase)) return { sent: false, response: "", error: "البوابات تجلب الملف من رابط عام — الإرسال المباشر يعمل من النظام الحي لا من localhost" }
      result = await sendGatewayDocument(settings, to, await storeTempFile(input.blob, input.filename, input.publicBase), input.filename, input.caption)
    }
  } catch (error) {
    result = { sent: false, response: "", error: error instanceof Error ? error.message : "تعذر الاتصال بمزوّد واتساب" }
  }
  await logSms({ docKey: "whatsapp_document", mobile: `wa:${to}`, partyName: input.recipient || null, message: `[واتساب] ${input.caption || input.filename} (${input.filename})`, result, userId: input.userId }).catch(() => null)
  return result
}

// ───────── رسالة نصية عبر واتساب (البطاقة الرقمية للعضو الجديد...) — 2026-12-25 ─────────
// البوابات: نص حر. Meta: قالب Utility نصّه متغيّر واحد {{1}} (meta_text_template_name) لأن النص الحر لا يصل إلا لمن راسلك
// خلال 24 ساعة؛ بلا قالب يُجرَّب النص الحر.
export async function sendWhatsAppText(phone: string, text: string, meta: { docKey?: string; partyName?: string | null; userId?: string | null } = {}) {
  const settings = await getWhatsAppSettings()
  const missing = whatsAppDocMissing(settings)
  if (missing) return { sent: false, response: "", error: missing } as WhatsAppSendResult
  const to = whatsAppNumber(phone, settings.country_code)
  if (to.length < 9) return { sent: false, response: "", error: "رقم جوال غير صحيح" } as WhatsAppSendResult
  let result: WhatsAppSendResult
  try {
    if (settings.provider === "meta") {
      const url = `https://graph.facebook.com/${settings.meta_api_version}/${settings.meta_phone_number_id}/messages`
      const payload = settings.meta_text_template_name
        ? { messaging_product: "whatsapp", to, type: "template", template: { name: settings.meta_text_template_name, language: { code: settings.meta_text_template_lang || "ar" }, components: [{ type: "body", parameters: [{ type: "text", text: templateText(text) }] }] } }
        : { messaging_product: "whatsapp", to, type: "text", text: { body: text, preview_url: true } }
      const response = await postJson(url, payload, { Authorization: `Bearer ${settings.meta_access_token}` })
      const sent = response.ok && Array.isArray(response.json?.messages) && response.json.messages.length > 0
      const code = Number(response.json?.error?.code)
      result = { sent, response: response.text, note: sent ? `إلى +${to}` : undefined, error: sent ? undefined
        : code === 131047 || code === 131051 ? "الزبون لم يراسلك خلال 24 ساعة — أنشئ قالب Utility نصّه متغيّر واحد {{1}} واكتب اسمه في «قالب الرسائل النصية»"
        : String(response.json?.error?.error_user_msg || response.json?.error?.message || `Meta ${response.status}`) }
    } else {
      result = await sendText(settings, to, text)
    }
  } catch (error) {
    result = { sent: false, response: "", error: error instanceof Error ? error.message : "تعذر الاتصال بمزوّد واتساب" }
  }
  await logSms({ docKey: meta.docKey || "whatsapp_text", mobile: `wa:${to}`, partyName: meta.partyName || null, message: `[واتساب] ${text}`, result, auto: !meta.userId, userId: meta.userId }).catch(() => null)
  return result
}

// ───────── صورة عبر واتساب (صورة البطاقة الرقمية...) — 2026-12-25 ─────────
// Meta: رفع الصورة ثم رسالة image (تصل لمن راسلك خلال 24 ساعة؛ غير ذلك يعود خطأ 131047 والمستدعي يرسل النص بالقالب).
// البوابات تجلب الصورة من رابط عام مؤقت (whatsapp_files_tbl) ⇐ لا تعمل من localhost.
export async function sendWhatsAppImage(input: { phone: string; png: Buffer; filename: string; caption: string; publicBase: string; docKey?: string; partyName?: string | null; userId?: string | null }) {
  const settings = await getWhatsAppSettings()
  const missing = whatsAppDocMissing(settings)
  if (missing) return { sent: false, response: "", error: missing } as WhatsAppSendResult
  const to = whatsAppNumber(input.phone, settings.country_code)
  if (to.length < 9) return { sent: false, response: "", error: "رقم جوال غير صحيح" } as WhatsAppSendResult
  const blob = new Blob([new Uint8Array(input.png)], { type: "image/png" })
  let result: WhatsAppSendResult
  try {
    if (settings.provider === "meta") {
      const base = `https://graph.facebook.com/${settings.meta_api_version}/${settings.meta_phone_number_id}`
      const auth = { Authorization: `Bearer ${settings.meta_access_token}` }
      const upload = new FormData()
      upload.append("messaging_product", "whatsapp")
      upload.append("type", "image/png")
      upload.append("file", blob, input.filename)
      const uploadResponse = await fetch(`${base}/media`, { method: "POST", headers: auth, body: upload, signal: AbortSignal.timeout(60_000) })
      const uploaded: any = await uploadResponse.json().catch(() => null)
      if (!uploadResponse.ok || !uploaded?.id) result = { sent: false, response: JSON.stringify(uploaded ?? ""), error: String(uploaded?.error?.message || "تعذر رفع الصورة إلى واتساب") }
      else {
        const response = await postJson(`${base}/messages`, { messaging_product: "whatsapp", to, type: "image", image: { id: uploaded.id, caption: input.caption.slice(0, 1024) } }, auth)
        const sent = response.ok && Array.isArray(response.json?.messages) && response.json.messages.length > 0
        const code = Number(response.json?.error?.code)
        result = { sent, response: response.text, note: sent ? `إلى +${to}` : undefined, error: sent ? undefined
          : code === 131047 || code === 131051 ? "الزبون لم يراسلك خلال 24 ساعة — Meta لا تسمح بإرسال صورة حرة"
          : String(response.json?.error?.error_user_msg || response.json?.error?.message || `Meta ${response.status}`) }
      }
    } else if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0)/i.test(input.publicBase)) {
      result = { sent: false, response: "", error: "البوابات تجلب الصورة من رابط عام — إرسال الصورة يعمل من النظام الحي لا من localhost" }
    } else {
      const url = await storeTempFile(blob, input.filename, input.publicBase)
      if (settings.provider === "wasender") {
        const response = await postJson("https://www.wasenderapi.com/api/send-message", { to: `+${to}`, text: input.caption, imageUrl: url }, { Authorization: `Bearer ${settings.wasender_token}` })
        const sent = response.ok && response.json?.success === true
        result = { sent, response: response.text, error: sent ? undefined : String(response.json?.message || `WasenderAPI ${response.status}`), note: sent ? `إلى +${to}` : undefined }
      } else if (settings.provider === "ultramsg") {
        const form = new URLSearchParams({ token: settings.ultramsg_token, to: `+${to}`, image: url, caption: input.caption })
        const response = await fetch(`https://api.ultramsg.com/${encodeURIComponent(settings.ultramsg_instance_id)}/messages/image`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form, signal: AbortSignal.timeout(30_000) })
        const text = (await response.text()).slice(0, 500)
        let json: any = null
        try { json = JSON.parse(text) } catch { /* */ }
        const sent = response.ok && (json?.sent === "true" || json?.sent === true)
        result = { sent, response: text, error: sent ? undefined : String(json?.error?.[0]?.message || json?.error || `UltraMsg ${response.status}`), note: sent ? `إلى +${to}` : undefined }
      } else {
        result = await sendGatewayDocument(settings, to, url, input.filename, input.caption)
      }
    }
  } catch (error) {
    result = { sent: false, response: "", error: error instanceof Error ? error.message : "تعذر الاتصال بمزوّد واتساب" }
  }
  await logSms({ docKey: input.docKey || "whatsapp_image", mobile: `wa:${to}`, partyName: input.partyName || null, message: `[واتساب صورة] ${input.caption}`, result, auto: !input.userId, userId: input.userId }).catch(() => null)
  return result
}
