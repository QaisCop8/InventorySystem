import { NextResponse, type NextRequest } from "next/server"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { calcSystemOpening } from "@/lib/aluminium-systems"
import { aluFailure, aluModuleDenied } from "../../_shared"

// حساب فتحة: { system_id | system(مسودة مع components), width_mm, height_mm, sashes, quantity } ⇐ قائمة المواد والتكلفة
export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_system", "access")
    if (!auth.ok) return auth.response
    const body = await request.json().catch(() => ({}))
    return NextResponse.json(await calcSystemOpening({
      system_id: body?.system_id, system: body?.system,
      opening: { width_mm: Number(body?.width_mm), height_mm: Number(body?.height_mm), sashes: Number(body?.sashes) || undefined, quantity: Number(body?.quantity) || 1 },
    }))
  } catch (error) {
    return aluFailure(error, "تعذر حساب الفتحة")
  }
}
