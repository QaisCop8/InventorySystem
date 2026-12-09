import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { deleteAluProject, ensureAluProjectTables, getAluProject, listAluProjects, nextAluProjectCode, saveAluProject } from "@/lib/aluminium-projects"
import sql from "@/lib/database"
import { aluFailure, aluModuleDenied } from "../_shared"

// مشاريع الألمنيوم: GET (القائمة | ?id= التفاصيل مع الفتحات والمرفقات والسجل | ?next-code=1)، POST حفظ الرأس، DELETE ?id=
export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_project", "access")
    if (!auth.ok) return auth.response
    const params = request.nextUrl.searchParams
    // أنظمة الفتحات (نشطة + المستخدمة) لمستخدم المشاريع دون صلاحية شاشة الأنظمة
    if (params.get("meta")) {
      await ensureAluProjectTables()
      return NextResponse.json({ systems: await sql`SELECT id, code, name, kind, default_sashes, is_active FROM alu_systems_tbl ORDER BY is_active DESC, code` })
    }
    if (params.get("next-code")) return NextResponse.json({ code: await nextAluProjectCode() })
    const id = Number(params.get("id"))
    if (id > 0) {
      const project = await getAluProject(id)
      return project ? NextResponse.json(project) : NextResponse.json({ error: "المشروع غير موجود" }, { status: 404 })
    }
    return NextResponse.json({ projects: await listAluProjects() })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل المشاريع")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const body = await request.json().catch(() => ({}))
    const auth = await authorizeTransaction(request, "alu_project", Number(body?.id) > 0 ? "update" : "create")
    if (!auth.ok) return auth.response
    await ensureAluProjectTables() // DDL قبل المعاملة
    const id = await withTenantTransaction(() => saveAluProject(body, auth.userId))
    return NextResponse.json({ ok: true, id, project: await getAluProject(id) })
  } catch (error) {
    return aluFailure(error, "تعذر حفظ المشروع")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_project", "delete")
    if (!auth.ok) return auth.response
    await ensureAluProjectTables()
    await withTenantTransaction(() => deleteAluProject(Number(request.nextUrl.searchParams.get("id")) || 0))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر حذف المشروع")
  }
}
