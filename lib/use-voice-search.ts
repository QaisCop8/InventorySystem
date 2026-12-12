"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { isEnglish } from "@/lib/i18n"

// بحث صوتي (Web Speech API — كروم/إيدج/سفاري؛ يحتاج HTTPS أو localhost وإذن الميكروفون).
// جملة واحدة: النص يصل مباشرةً أثناء الكلام (onText) ثم يتوقف تلقائياً عند الصمت.
type RecognitionResultList = { length: number; [index: number]: { isFinal: boolean; [index: number]: { transcript: string } } }
type RecognitionLike = {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number
  onresult: ((event: Event & { resultIndex: number; results: RecognitionResultList }) => void) | null
  onend: (() => void) | null
  onerror: ((event: Event & { error?: string }) => void) | null
  start: () => void; stop: () => void; abort: () => void
}
type RecognitionConstructor = new () => RecognitionLike

function recognitionClass(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null
  const w = window as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

/** نص مُملى ⇐ صالح للبحث: بلا نقطة/علامات في آخره */
const clean = (text: string) => text.replace(/[.,،؟?!]+$/g, "").replace(/\s+/g, " ").trim()

export function useVoiceSearch(onText: (text: string) => void, onError?: (message: string) => void) {
  const [supported, setSupported] = useState(false)
  const [listening, setListening] = useState(false)
  const recognitionRef = useRef<RecognitionLike | null>(null)
  const onTextRef = useRef(onText)
  const onErrorRef = useRef(onError)
  onTextRef.current = onText
  onErrorRef.current = onError

  useEffect(() => { setSupported(Boolean(recognitionClass())) }, [])
  useEffect(() => () => { recognitionRef.current?.abort() }, [])

  const stop = useCallback(() => { recognitionRef.current?.stop() }, [])
  const start = useCallback(() => {
    const Recognition = recognitionClass()
    if (!Recognition) { onErrorRef.current?.("البحث الصوتي غير مدعوم في هذا المتصفح"); return }
    recognitionRef.current?.abort()
    const recognition = new Recognition()
    recognition.lang = isEnglish() ? "en-US" : "ar-SA"
    recognition.continuous = false
    recognition.interimResults = true
    recognition.maxAlternatives = 1
    recognition.onresult = (event) => {
      let text = ""
      for (let index = 0; index < event.results.length; index += 1) text += event.results[index][0]?.transcript || ""
      const value = clean(text)
      if (value) onTextRef.current(value)
    }
    recognition.onerror = (event) => {
      const code = String(event.error || "")
      if (code === "aborted" || code === "no-speech") return
      onErrorRef.current?.(code === "not-allowed" || code === "service-not-allowed" ? "اسمح للمتصفح باستخدام الميكروفون" : "تعذر التعرف على الصوت، حاول مرة أخرى")
    }
    recognition.onend = () => { if (recognitionRef.current === recognition) { recognitionRef.current = null; setListening(false) } }
    recognitionRef.current = recognition
    try { recognition.start(); setListening(true) } catch { recognitionRef.current = null; setListening(false) }
  }, [])
  const toggle = useCallback(() => { if (recognitionRef.current) stop(); else start() }, [start, stop])

  return { supported, listening, start, stop, toggle }
}
