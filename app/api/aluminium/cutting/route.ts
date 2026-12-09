import { NextResponse, type NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import {
  cancelAluCutPlan, confirmAluCutPlan, createAluCutPlan, deleteAluCutPlan, ensureAluCuttingTables, executeAluCutPlan, getAluCutPlan, listAluCutPlans, recomputeAluCutPlan,
} from "@/lib/aluminium-cutting"
import { AluError } from "@/lib/aluminium-systems"
import { aluFailure, aluModuleDenied } from "../_shared"

// خطط القص: GET (القائمة | ?id= | ?meta=1 المشاريع وفتحاتها)، POST { action: create | recompute | confirm | execute | cancel }، DELETE ?id=
export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_cutting", "access")
    if (!auth.ok) return auth.response
    await ensureAluCuttingTables()
    const params = request.nextUrl.searchParams
    if (params.get("meta")) {
      const projects = await sql`
        SELECT p.id, p.code, p.name, p.status,
          COALESCE((SELECT json_agg(json_build_object('id', o.id, 'ref_code', o.ref_code, 'location', o.location, 'width_mm', o.width_mm, 'height_mm', o.height_mm, 'quantity', o.quantity, 'system_name', s.name) ORDER BY o.sort_order, o.id)
            FROM alu_openings_tbl o LEFT JOIN alu_systems_tbl s ON s.id = o.system_id WHERE o.project_id = p.id), '[]') AS openings
        FROM alu_projects_tbl p WHERE p.status <> 'cancelled' ORDER BY p.id DESC`
      return NextResponse.json({ projects })
    }
    const id = Number(params.get("id"))
    if (id > 0) {
      const plan = await getAluCutPlan(id)
      return plan ? NextResponse.json(plan) : NextResponse.json({ error: "خطة القص غير موجودة" }, { status: 404 })
    }
    return NextResponse.json({ plans: await listAluCutPlans() })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل خطط القص")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || "create")
    const permission = action === "create" ? "create" : action === "recompute" ? "update" : action === "cancel" ? "update" : "post"
    const auth = await authorizeTransaction(request, "alu_cutting", permission)
    if (!auth.ok) return auth.response
    await ensureAluCuttingTables()
    const id = Number(body?.id) || 0
    let resultId = id
    let produced = 0
    await withTenantTransaction(async () => {
      if (action === "create") resultId = await createAluCutPlan(body, auth.userId)
      else if (action === "recompute") await recomputeAluCutPlan(id, body)
      else if (action === "confirm") await confirmAluCutPlan(id, auth.userId)
      else if (action === "execute") produced = await executeAluCutPlan(id, body?.location ? String(body.location) : null, auth.userId)
      else if (action === "cancel") await cancelAluCutPlan(id)
      else throw new AluError("إجراء غير معروف")
    })
    return NextResponse.json({ ok: true, id: resultId, produced_offcuts: produced, plan: await getAluCutPlan(resultId) })
  } catch (error) {
    return aluFailure(error, "تعذر تنفيذ العملية")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_cutting", "delete")
    if (!auth.ok) return auth.response
    await ensureAluCuttingTables()
    await withTenantTransaction(() => deleteAluCutPlan(Number(request.nextUrl.searchParams.get("id")) || 0))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر حذف خطة القص")
  }
}
