import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { addAluOffcuts, ensureAluCuttingTables, listAluOffcuts, scrapAluOffcut } from "@/lib/aluminium-cutting"
import { aluFailure, aluModuleDenied } from "../../_shared"

// مخزون فضلات القطاعات: GET ?product_id=&status=(available|reserved|used|scrapped|all)، POST إدخال يدوي، DELETE ?id=&reason= إتلاف
export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_cutting", "access")
    if (!auth.ok) return auth.response
    const params = request.nextUrl.searchParams
    return NextResponse.json({ offcuts: await listAluOffcuts({ product_id: Number(params.get("product_id")) || 0, status: params.get("status") || "available" }) })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل الفضلات")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_cutting", "update")
    if (!auth.ok) return auth.response
    await ensureAluCuttingTables()
    const body = await request.json().catch(() => ({}))
    const count = await withTenantTransaction(() => addAluOffcuts(body, auth.userId))
    return NextResponse.json({ ok: true, count })
  } catch (error) {
    return aluFailure(error, "تعذر إدخال الفضلات")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_cutting", "update")
    if (!auth.ok) return auth.response
    await ensureAluCuttingTables()
    const params = request.nextUrl.searchParams
    await scrapAluOffcut(Number(params.get("id")) || 0, params.get("reason"))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر إتلاف الفضلة")
  }
}
