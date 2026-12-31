"use client"

import { confirmYesNo } from "@/components/ui/confirm-host"
import { LIMIT_CHECK_HEADER } from "@/lib/account-limit-header"
import { tr, translateText } from "@/lib/i18n"

// تحذير تجاوز محددات الحساب (lib/account-limits.ts) عند حفظ فاتورة/قبض/صرف/قيد/إشعار أو عملية شيك من أي شاشة: يُسأل المستخدم ثم يُعاد
// الطلب نفسه إن وافق. الإلغاء يعيد الرد الأصلي فتعرض الشاشة رسالته ويبقى السند مفتوحاً بلا حفظ.
const LIMITED_URL = /\/api\/(sales-vouchers|receipts|journal-vouchers|credit-notes|cheques\/operations|bank-transfers\/\d+|cheques\/bulk-operations|cheque-payment-vouchers(\/\d+)?)\/?(\?|$)/

let installed = false
export function installAccountLimitFetch() {
  if (installed || typeof window === "undefined") return
  installed = true
  const original = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const method = String(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase()
    if (!["POST", "PUT", "PATCH"].includes(method) || input instanceof Request || !LIMITED_URL.test(url)) return original(input, init)
    const send = (mode: "ask" | "confirmed") => {
      const headers = new Headers(init?.headers)
      headers.set(LIMIT_CHECK_HEADER, mode)
      return original(input, { ...init, headers })
    }
    const response = await send("ask")
    if (response.status !== 409) return response
    const body = await response.clone().json().catch(() => null)
    if (!Array.isArray(body?.limit_warnings)) return response
    const proceed = await confirmYesNo([...body.limit_warnings.map((message: unknown) => translateText(String(message))), tr("هل تريد متابعة الحفظ؟")].join("\n"), { title: tr("تحذير") })
    return proceed ? send("confirmed") : response
  }
}
