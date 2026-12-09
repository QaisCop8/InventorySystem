import { NextResponse, type NextRequest } from "next/server"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { getSystemSettings } from "@/lib/system-settings"
import { getAluCutPlan } from "@/lib/aluminium-cutting"
import { renderCutSheetHtml } from "@/lib/aluminium-cut-print"
import { aluFailure, aluModuleDenied } from "../../_shared"

// ورقة القص للورشة ?id=
export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_cutting", "view")
    if (!auth.ok) return auth.response
    const plan = await getAluCutPlan(Number(request.nextUrl.searchParams.get("id")) || 0)
    if (!plan) return NextResponse.json({ error: "خطة القص غير موجودة" }, { status: 404 })
    return new NextResponse(renderCutSheetHtml(plan, await getSystemSettings()), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } })
  } catch (error) {
    return aluFailure(error, "تعذر تجهيز ورقة القص")
  }
}
