import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { deleteAluOpening, ensureAluProjectTables, getAluProject, saveAluOpening } from "@/lib/aluminium-projects"
import { aluFailure, aluModuleDenied } from "../../_shared"

// فتحات المشروع: POST حفظ فتحة (إضافة/تعديل)، DELETE ?project_id=&id=&reason= — تعديل المشروع = صلاحية «تعديل» مشاريع الألمنيوم
export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_project", "update")
    if (!auth.ok) return auth.response
    const body = await request.json().catch(() => ({}))
    await ensureAluProjectTables()
    const id = await withTenantTransaction(() => saveAluOpening(body, auth.userId))
    return NextResponse.json({ ok: true, id, project: await getAluProject(Number(body?.project_id)) })
  } catch (error) {
    return aluFailure(error, "تعذر حفظ الفتحة")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_project", "update")
    if (!auth.ok) return auth.response
    const params = request.nextUrl.searchParams
    const projectId = Number(params.get("project_id")) || 0
    await ensureAluProjectTables()
    await withTenantTransaction(() => deleteAluOpening(projectId, Number(params.get("id")) || 0, params.get("reason"), auth.userId))
    return NextResponse.json({ ok: true, project: await getAluProject(projectId) })
  } catch (error) {
    return aluFailure(error, "تعذر حذف الفتحة")
  }
}
