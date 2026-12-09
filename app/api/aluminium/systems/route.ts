import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { deleteAluSystem, ensureAluSystemTables, getAluSystem, listAluSystems, saveAluSystem } from "@/lib/aluminium-systems"
import { aluFailure, aluModuleDenied } from "../_shared"

// أنظمة الألمنيوم: GET (القائمة أو ?id=)، POST حفظ (إضافة/تعديل)، DELETE ?id= — صلاحيات «أنظمة الألمنيوم»
export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_system", "access")
    if (!auth.ok) return auth.response
    const id = Number(request.nextUrl.searchParams.get("id"))
    if (id > 0) {
      const system = await getAluSystem(id)
      return system ? NextResponse.json(system) : NextResponse.json({ error: "النظام غير موجود" }, { status: 404 })
    }
    return NextResponse.json({ systems: await listAluSystems() })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل أنظمة الألمنيوم")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const body = await request.json().catch(() => ({}))
    const auth = await authorizeTransaction(request, "alu_system", Number(body?.id) > 0 ? "update" : "create")
    if (!auth.ok) return auth.response
    await ensureAluSystemTables() // DDL قبل المعاملة
    const id = await withTenantTransaction(() => saveAluSystem(body, auth.userId))
    return NextResponse.json({ ok: true, id, system: await getAluSystem(id) })
  } catch (error) {
    return aluFailure(error, "تعذر حفظ النظام")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_system", "delete")
    if (!auth.ok) return auth.response
    await deleteAluSystem(Number(request.nextUrl.searchParams.get("id")) || 0)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر حذف النظام")
  }
}
