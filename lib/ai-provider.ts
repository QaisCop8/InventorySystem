import { google } from "@ai-sdk/google"
import { createOpenAICompatible } from "@ai-sdk/openai-compatible"
import { aiProvider, geminiModel } from "@/lib/ai-model"

const GROQ_URL = "https://api.groq.com/openai/v1"

/** نموذج الخدمة المفعّلة (Groq إن وُجد مفتاحها، وإلا Google) لكل ميزات المساعد الذكي. */
export function aiLanguageModel(modelName: string) {
  if (aiProvider() !== "groq") return google(modelName)
  return createOpenAICompatible({ name: "groq", baseURL: GROQ_URL, apiKey: process.env.GROQ_API_KEY!.trim(), supportsStructuredOutputs: true })(modelName)
}

const GROQ_MAX_IMAGES = 3

/** سبب رفض الملفات قبل إرسالها إن كانت الخدمة المفعّلة لا تقرؤها (Groq: صور فقط، 3 كحد أقصى)، وإلا null. */
export function aiFilesProblem(files: { type: string }[]): string | null {
  if (aiProvider() !== "groq") return null
  if (files.some((file) => !/^image\/(png|jpe?g|webp)$/i.test(file.type))) return "خدمة الذكاء الاصطناعي الحالية تقرأ الصور فقط (JPG/PNG/WEBP) — صوّر المستند أو أرفق صورته بدل PDF"
  if (files.length > GROQ_MAX_IMAGES) return `خدمة الذكاء الاصطناعي الحالية تقرأ ${GROQ_MAX_IMAGES} صفحات كحد أقصى في المرة الواحدة`
  return null
}

const transcriptionPrompt = "حوّل التسجيل الصوتي إلى نص عربي كما نطقه المستخدم، بدون شرح أو علامات اقتباس."

/** تسجيل صوتي ⇐ نص. يرمي خطأً برسالة الخدمة عند الفشل، ويعيد نصاً فارغاً إن لم يُتعرَّف على كلام. */
export async function transcribeAudio(audio: File): Promise<string> {
  const signal = AbortSignal.timeout(45_000)
  if (aiProvider() === "groq") {
    const type = audio.type || "audio/webm"
    const extension = /mp4|m4a/.test(type) ? "m4a" : /ogg/.test(type) ? "ogg" : /wav/.test(type) ? "wav" : /mpeg|mp3/.test(type) ? "mp3" : "webm"
    const body = new FormData()
    body.append("file", new Blob([await audio.arrayBuffer()], { type }), `audio.${extension}`)
    body.append("model", (process.env.GROQ_TRANSCRIBE_MODEL || "whisper-large-v3").trim())
    body.append("language", "ar")
    body.append("temperature", "0")
    const response = await fetch(`${GROQ_URL}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY!.trim()}` }, body, signal })
    const data = await response.json().catch(() => null)
    if (!response.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${response.status}`), { statusCode: response.status })
    return String(data?.text || "").trim()
  }
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel())}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GOOGLE_GENERATIVE_AI_API_KEY || "" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: transcriptionPrompt }, { inline_data: { mime_type: audio.type || "audio/webm", data: Buffer.from(await audio.arrayBuffer()).toString("base64") } }] }],
    }),
    signal,
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${response.status}`), { statusCode: response.status })
  return String(data?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("") || "").trim()
}
