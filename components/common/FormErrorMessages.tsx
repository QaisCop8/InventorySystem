"use client"

// رسائل التحقق عند الحفظ عبر مكوّن Messages الموحّد: زر الحفظ يبقى مفعّلاً، وعند الضغط مع حقل ناقص
// يضع النموذج نص الخطأ هنا فيظهر كرسالة ثابتة حتى يُمسح الخطأ (نجاح الحفظ أو بدء محاولة جديدة).
import { useEffect, useRef } from "react"
import Messages from "@/components/common/Messages"

export default function FormErrorMessages({ error }: { error?: string | string[] | null }) {
  const messagesRef = useRef<any>(null)
  const list = (Array.isArray(error) ? error : [error]).filter((item): item is string => Boolean(item && item.trim()))
  const key = list.join("\n")

  useEffect(() => {
    messagesRef.current?.clear?.()
    if (key) messagesRef.current?.show?.(key.split("\n").map((detail) => ({ severity: "error", summary: "", detail, sticky: true, closable: true })))
  }, [key])

  return <Messages innerRef={messagesRef} />
}
