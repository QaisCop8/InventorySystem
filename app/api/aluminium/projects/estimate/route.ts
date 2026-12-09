import { NextResponse, type NextRequest } from "next/server"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { ensureAluProjectTables, estimateAluProject } from "@/lib/aluminium-projects"
import { aluFailure, aluModuleDenied } from "../../_shared"

// تقدير المشروع: ?id= ⇐ حساب كل فتحة بمعادلات نظامها + قائمة مواد مجمّعة لكل صنف (للمشتريات والتسعير)
export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_project", "view")
    if (!auth.ok) return auth.response
    await ensureAluProjectTables()
    const params = request.nextUrl.searchParams
    return NextResponse.json(await estimateAluProject(Number(params.get("id")) || 0, params.get("date") || undefined))
  } catch (error) {
    return aluFailure(error, "تعذر حساب تقدير المشروع")
  }
}
