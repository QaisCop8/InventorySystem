import { NextResponse, type NextRequest } from "next/server"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { ALU_REPORT_VIEWS, aluDashboard, aluReport, type AluReportView } from "@/lib/aluminium-reports"
import { AluError } from "@/lib/aluminium-systems"
import { aluFailure, aluModuleDenied, ensureInstallationStack } from "../_shared"

export const dynamic = "force-dynamic"

// تقارير الألمنيوم: GET ?dashboard=1 | ?view=projects|collections|production|cutting|installations|service[&from=&to=]
const isoDate = (value: string | null) => (/^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : null)

export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_reports", "view")
    if (!auth.ok) return auth.response
    await ensureInstallationStack()
    const params = request.nextUrl.searchParams
    if (params.get("dashboard")) return NextResponse.json(await aluDashboard())
    const view = String(params.get("view") || "projects") as AluReportView
    if (!ALU_REPORT_VIEWS.includes(view)) throw new AluError("تقرير غير معروف")
    return NextResponse.json({ view, rows: await aluReport(view, isoDate(params.get("from")), isoDate(params.get("to"))) })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل التقرير")
  }
}
