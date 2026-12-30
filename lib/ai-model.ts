/** الخدمة المفعّلة: GROQ_API_KEY ⇐ Groq (مجانية، صور وصوت)، وإلا GOOGLE_GENERATIVE_AI_API_KEY ⇐ Google. لا خلط بينهما: مع مفتاح Groq لا يُرسل شيء إلى Google. */
export function aiProvider(): "groq" | "google" | null {
  if (process.env.GROQ_API_KEY?.trim()) return "groq"
  return process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ? "google" : null
}

export const AI_KEY_MISSING = "خدمة الذكاء الاصطناعي غير مفعّلة على الخادم"

// نموذج Gemini لكل ميزات المساعد الذكي (المحادثة، مسودات السندات والطلبيات، تحويل الصوت لنص) — مكان واحد بدل
// تكرار الاسم في كل مسار. gemini-2.5-flash لم يعد متاحاً للمستخدمين الجدد (HTTP 404: "no longer available to new
// users") وتوصي Google بـ gemini-3.8-flash. يمكن تغييره دون تعديل الكود بمتغير البيئة GEMINI_MODEL.
export function geminiModel(): string {
  return (process.env.GEMINI_MODEL || "gemini-3.8-flash").trim()
}

// النموذج الأساسي ثم نماذج احتياطية اختيارية (GEMINI_FALLBACK_MODELS مفصولة بفواصل) تُجرَّب عند انشغال الأساسي
// ("high demand"/503) أو عدم توفره. بلا قيمة لهذا المتغير يُستخدم الأساسي وحده.
export function aiModels(): string[] {
  // نموذج Groq المجاني الذي يقرأ الصور ويستدعي الأدوات (GROQ_MODEL لتغييره، بفواصل لأكثر من نموذج)
  if (aiProvider() === "groq") return String(process.env.GROQ_MODEL || "qwen/qwen3.8-27b").split(",").map((name) => name.trim()).filter(Boolean)
  // بلا GEMINI_FALLBACK_MODELS: الاسم المستعار الدائم لأحدث Flash احتياطياً (النموذج المحدد قد يُسحب أو يرفض الطلب)
  const fallbacks = String(process.env.GEMINI_FALLBACK_MODELS || "gemini-flash-latest").split(",").map((name) => name.trim()).filter(Boolean)
  return [...new Set([geminiModel(), ...fallbacks])]
}

/** خطأ مؤقت من الخدمة (انشغال/تجاوز حصة/عدم توفر) — يستحق تجربة نموذج آخر أو التحليل المحلي */
export function isTemporaryAiError(error: unknown): boolean {
  if (isTooLarge(error)) return false
  const status = statusOf(error)
  const message = messageOf(error)
  return [404, 429, 500, 502, 503, 504].includes(status) || /high demand|overloaded|unavailable|quota|rate limit|resource exhausted|try again later|failed after \d+ attempts|timeout|timed out|aborted|fetch failed|ECONNRESET|socket hang up/i.test(message)
}

const statusOf = (error: unknown) => Number((error as { statusCode?: number })?.statusCode
  ?? (error as { lastError?: { statusCode?: number } })?.lastError?.statusCode) || 0
const messageOf = (error: unknown) => {
  const own = error instanceof Error ? error.message : String(error ?? "")
  const last = (error as { lastError?: unknown })?.lastError
  return last instanceof Error ? `${own} ${last.message}` : own
}

/** النموذج غير موجود/غير متاح لهذا المفتاح — إعادة المحاولة عليه لا تفيد (يُجرَّب النموذج الاحتياطي فقط). */
const isModelUnavailable = (error: unknown) => statusOf(error) === 404 || /not found|no longer available|is not supported/i.test(messageOf(error))
/** الطلب نفسه أكبر من الحد المسموح (Groq: 413 "Request too large") — إعادة المحاولة لا تفيد */
const isTooLarge = (error: unknown) => statusOf(error) === 413 || /request too large/i.test(messageOf(error))
/** تجاوز حصة الاستخدام (يومية/دقيقة) */
const isQuotaError = (error: unknown) => statusOf(error) === 429 || /quota|resource exhausted|rate limit/i.test(messageOf(error))

/** مهلة إعادة المحاولة التي يقترحها Gemini نفسه ("retry in 23s" / retryDelay: "23s")، بالمللي ثانية. */
function suggestedRetryMs(error: unknown): number | null {
  // Groq: "try again in 7.66s" أو "try again in 2m59.56s"
  const groq = /try again in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i.exec(messageOf(error))
  if (groq) return Math.ceil(((Number(groq[1]) || 0) * 3600 + (Number(groq[2]) || 0) * 60 + Number(groq[3])) * 1000)
  const match = /retry (?:in|after) ([\d.]+)\s*s|retryDelay"?\s*:\s*"?([\d.]+)s/i.exec(messageOf(error))
  const seconds = Number(match?.[1] ?? match?.[2])
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : null
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * يستدعي الذكاء الاصطناعي بالنموذج الأساسي ثم الاحتياطية، ثم يعيد الدورة بعد انتظار متزايد (2ث، 5ث...) عند
 * الانشغال المؤقت — بدل الفشل من أول "high demand". لا يتجاوز deadlineMs إجمالاً (المستخدم ينتظر الرد).
 * run يستقبل اسم النموذج والزمن المتبقي (لمهلة الاستدعاء نفسه).
 */
export async function runWithAiRetry<T>(run: (modelName: string, remainingMs: number) => Promise<T>, options: { deadlineMs?: number; rounds?: number } = {}): Promise<T> {
  const deadline = Date.now() + (options.deadlineMs ?? 90_000)
  const rounds = Math.max(1, options.rounds ?? 3)
  const unavailable = new Set<string>()
  let lastError: unknown = new Error("لا يوجد نموذج ذكاء اصطناعي متاح")
  for (let round = 0; round < rounds; round += 1) {
    for (const modelName of aiModels()) {
      if (unavailable.has(modelName)) continue
      const remaining = deadline - Date.now()
      if (remaining < 5_000) throw lastError
      try {
        return await run(modelName, remaining)
      } catch (error) {
        lastError = error
        if (!isTemporaryAiError(error)) throw error
        if (isModelUnavailable(error)) unavailable.add(modelName)
      }
    }
    if (unavailable.size === aiModels().length || round === rounds - 1) break
    const wait = Math.min(suggestedRetryMs(lastError) ?? [2_000, 5_000, 10_000][round] ?? 10_000, 20_000)
    if (Date.now() + wait + 5_000 > deadline) break
    await sleep(wait + Math.round(Math.random() * 500))
  }
  throw lastError
}

/** رسالة عربية واضحة لسبب فشل الذكاء الاصطناعي (بدل "مشغولة" لكل الحالات). */
export function aiFailureMessage(error: unknown, fallback: string): string {
  if (isTooLarge(error)) return "الطلب أكبر من حد خدمة الذكاء الاصطناعي — أرسل صفحة واحدة في كل مرة أو صورة أصغر"
  if ([401, 403].includes(statusOf(error))) return "مفتاح خدمة الذكاء الاصطناعي على الخادم غير صالح"
  if (isModelUnavailable(error)) return "نموذج الذكاء الاصطناعي المحدد غير متاح لهذا الحساب — راجع إعداد النموذج على الخادم"
  if (isQuotaError(error)) {
    const retry = suggestedRetryMs(error)
    return retry && retry <= 120_000
      ? `تم تجاوز حد الاستخدام المسموح لخدمة الذكاء الاصطناعي مؤقتاً — أعد المحاولة بعد ${Math.ceil(retry / 1000)} ثانية`
      : "تم تجاوز حصة الاستخدام لخدمة الذكاء الاصطناعي — أعد المحاولة لاحقاً أو راجع حصة المفتاح"
  }
  if (/timeout|timed out|aborted/i.test(messageOf(error))) return "تأخرت خدمة الذكاء الاصطناعي في الرد — أعد المحاولة، أو استخدم ملفاً أصغر/صورة أوضح"
  if (isTemporaryAiError(error)) return "خدمة الذكاء الاصطناعي عليها ضغط عالٍ الآن، وأُعيدت المحاولة تلقائياً دون نجاح — أعد المحاولة بعد دقيقة"
  return fallback
}

type AiCallOptions = { maxRetries: number; abortSignal: AbortSignal; providerOptions?: Record<string, Record<string, any>> }

/**
 * إعدادات الاستدعاءات السريعة (تحليل أمر قصير إلى JSON): بلا "تفكير" مطوّل، محاولة إعادة واحدة فقط، ومهلة
 * قصوى — كان كل طلب للمساعد ينتظر تفكير النموذج الكامل وإعادات متكررة عند الانشغال فيبقى "جاري المعالجة".
 * Gemini 3+ يستخدم thinkingLevel، و2.5 Flash يستخدم thinkingBudget = 0 (Pro لا يدعم إيقاف التفكير).
 */
export function aiCallOptions(modelName: string, options: { timeoutMs?: number; thinking?: "minimal" | "low" } = {}): AiCallOptions {
  const name = modelName.toLowerCase()
  // Groq: qwen بلا تفكير أسرع وأقل استهلاكاً للحصة المجانية؛ وعند "low" يبقى تفكيره مخفياً عن الجواب
  if (aiProvider() === "groq") {
    const reasoning: Record<string, string> | null = !/qwen/.test(name) ? null : options.thinking === "low" ? { reasoningEffort: "low", reasoning_format: "hidden" } : { reasoningEffort: "none" }
    return { maxRetries: 1, abortSignal: AbortSignal.timeout(options.timeoutMs ?? 15_000), ...(reasoning ? { providerOptions: { groq: reasoning } } : {}) }
  }
  const thinkingConfig = /gemini-([3-9]|\d{2})/.test(name)
    ? { thinkingLevel: options.thinking || "minimal" }
    : /gemini-2\.5-flash/.test(name)
      ? { thinkingBudget: options.thinking === "low" ? 512 : 0 }
      : null
  return {
    maxRetries: 1,
    abortSignal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    ...(thinkingConfig ? { providerOptions: { google: { thinkingConfig } } } : {}),
  }
}
