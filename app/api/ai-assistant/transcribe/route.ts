import { NextResponse } from "next/server"
import { AI_KEY_MISSING, aiFailureMessage, aiProvider } from "@/lib/ai-model"
import { transcribeAudio } from "@/lib/ai-provider"

export async function POST(request: Request) {
  try {
    if (!aiProvider()) return NextResponse.json({ error: AI_KEY_MISSING }, { status: 503 })

    const formData = await request.formData()
    const audio = formData.get("audio")
    if (!(audio instanceof File)) return NextResponse.json({ error: "ملف الصوت مطلوب" }, { status: 400 })
    if (audio.size > 10 * 1024 * 1024) return NextResponse.json({ error: "التسجيل الصوتي طويل جداً" }, { status: 413 })

    let text: string
    try {
      text = await transcribeAudio(audio)
    } catch (error) {
      console.error("AI transcription failed", error)
      return NextResponse.json({ error: aiFailureMessage(error, "تعذر تحويل الصوت إلى نص") }, { status: 502 })
    }
    if (!text) return NextResponse.json({ error: "لم يتم التعرف على كلام في التسجيل" }, { status: 422 })
    return NextResponse.json({ text })
  } catch (error) {
    console.error("AI transcription error", error)
    return NextResponse.json({ error: "تعذر قراءة التسجيل الصوتي" }, { status: 500 })
  }
}
