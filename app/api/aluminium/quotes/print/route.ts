import { NextResponse, type NextRequest } from "next/server"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { getSystemSettings } from "@/lib/system-settings"
import { getAluQuote } from "@/lib/aluminium-quotes"
import { renderAluQuoteHtml } from "@/lib/aluminium-quote-print"
import { aluFailure, aluModuleDenied } from "../../_shared"

// طباعة عرض سعر الألمنيوم ?id= [&cost=1 نسخة داخلية بالتكلفة والهامش — تتطلب صلاحية «تعديل» العروض]
export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_quote", "view")
    if (!auth.ok) return auth.response
    const params = request.nextUrl.searchParams
    const internal = params.get("cost") === "1"
    if (internal) {
      const canSeeCost = await authorizeTransaction(request, "alu_quote", "update")
      if (!canSeeCost.ok) return canSeeCost.response
    }
    const quote = await getAluQuote(Number(params.get("id")) || 0)
    if (!quote) return NextResponse.json({ error: "العرض غير موجود" }, { status: 404 })
    const html = renderAluQuoteHtml(quote, await getSystemSettings(), internal)
    return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } })
  } catch (error) {
    return aluFailure(error, "تعذر تجهيز الطباعة")
  }
}
