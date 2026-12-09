import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { AluError } from "@/lib/aluminium-systems"
import {
  addAluInstallationFile, aluInstallationMeta, deleteAluInstallation, deleteAluInstallationFile, getAluInstallation,
  getAluInstallationFile, listAluInstallations, projectInstallables, saveAluInstallation, setAluInstallationStatus,
} from "@/lib/aluminium-installation"
import { aluFailure, aluModuleDenied, ensureInstallationStack } from "../_shared"

export const dynamic = "force-dynamic"

// زيارات تركيب الألمنيوم: GET (القائمة | ?meta=1 | ?project_id= (الأسطر القابلة للتركيب) | ?id= | ?id=&file=)
// POST JSON { action: save | start | complete | cancel | reopen | file_delete } ؛ POST multipart (id, phase, file) ؛ DELETE ?id=
const PERMISSION: Record<string, "update" | "post"> = { start: "update", cancel: "update", file_delete: "update", complete: "post", reopen: "post" }

export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_installation", "access")
    if (!auth.ok) return auth.response
    await ensureInstallationStack()
    const params = request.nextUrl.searchParams
    if (params.get("meta")) return NextResponse.json(await aluInstallationMeta())
    const projectId = Number(params.get("project_id")) || 0
    if (projectId) return NextResponse.json({ items: await projectInstallables(projectId) })
    const id = Number(params.get("id")) || 0
    if (!id) return NextResponse.json({ installations: await listAluInstallations() })
    const fileId = Number(params.get("file")) || 0
    if (fileId) {
      const file = await getAluInstallationFile(id, fileId)
      if (!file) return NextResponse.json({ error: "الملف غير موجود" }, { status: 404 })
      return new NextResponse(new Uint8Array(file.file_data), { headers: { "Content-Type": file.mime_type, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.file_name)}` } })
    }
    const installation = await getAluInstallation(id)
    return installation ? NextResponse.json(installation) : NextResponse.json({ error: "زيارة التركيب غير موجودة" }, { status: 404 })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل زيارات التركيب")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
      const auth = await authorizeTransaction(request, "alu_installation", "update")
      if (!auth.ok) return auth.response
      await ensureInstallationStack()
      const form = await request.formData()
      const id = Number(form.get("id")) || 0
      const file = form.get("file")
      if (!(file instanceof File)) throw new AluError("اختر ملفاً")
      const bytes = Buffer.from(await file.arrayBuffer())
      await withTenantTransaction(() => addAluInstallationFile(id, String(form.get("phase") || "after"), { name: file.name, type: file.type, bytes }, auth.userId))
      return NextResponse.json({ ok: true, installation: await getAluInstallation(id) })
    }
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || "")
    const id = Number(body?.id) || 0
    const permission = action === "save" ? (id ? "update" : "create") : PERMISSION[action]
    if (!permission) throw new AluError("إجراء غير معروف")
    const auth = await authorizeTransaction(request, "alu_installation", permission)
    if (!auth.ok) return auth.response
    await ensureInstallationStack()
    let resultId = id
    await withTenantTransaction(async () => {
      if (action === "save") resultId = await saveAluInstallation(body, auth.userId)
      else if (action === "file_delete") await deleteAluInstallationFile(id, Number(body?.file_id) || 0)
      else await setAluInstallationStatus(id, action, body, auth.userId)
    })
    return NextResponse.json({ ok: true, id: resultId, installation: await getAluInstallation(resultId) })
  } catch (error) {
    return aluFailure(error, "تعذر تنفيذ العملية")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_installation", "delete")
    if (!auth.ok) return auth.response
    await ensureInstallationStack()
    await withTenantTransaction(() => deleteAluInstallation(Number(request.nextUrl.searchParams.get("id")) || 0, auth.userId))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر حذف زيارة التركيب")
  }
}
