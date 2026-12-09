import { NextResponse, type NextRequest } from "next/server"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { addAluProjectFile, deleteAluProjectFile, ensureAluProjectTables, getAluProjectFile } from "@/lib/aluminium-projects"
import { aluFailure, aluModuleDenied } from "../../_shared"

// مرفقات المشروع (مخططات/صور القياس): GET ?project_id=&id= تنزيل، POST multipart (project_id, note, files[])، DELETE ?project_id=&id=
export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_project", "view")
    if (!auth.ok) return auth.response
    await ensureAluProjectTables()
    const params = request.nextUrl.searchParams
    const file = await getAluProjectFile(Number(params.get("project_id")) || 0, Number(params.get("id")) || 0)
    if (!file) return NextResponse.json({ error: "الملف غير موجود" }, { status: 404 })
    const inline = /^image\//.test(file.mime_type) || file.mime_type === "application/pdf"
    return new NextResponse(new Uint8Array(file.file_data), {
      headers: {
        "Content-Type": file.mime_type,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.file_name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    return aluFailure(error, "تعذر تنزيل الملف")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_project", "update")
    if (!auth.ok) return auth.response
    await ensureAluProjectTables()
    const form = await request.formData()
    const projectId = Number(form.get("project_id")) || 0
    const note = String(form.get("note") || "") || null
    const files = form.getAll("files").filter((value): value is File => typeof value === "object" && value !== null && "arrayBuffer" in value)
    if (!files.length) return NextResponse.json({ error: "اختر ملفاً" }, { status: 400 })
    if (files.length > 10) return NextResponse.json({ error: "10 ملفات كحد أقصى في المرة الواحدة" }, { status: 400 })
    const ids: number[] = []
    for (const file of files) ids.push(await addAluProjectFile(projectId, { name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) }, note, auth.userId))
    return NextResponse.json({ ok: true, ids })
  } catch (error) {
    return aluFailure(error, "تعذر رفع الملف")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_project", "update")
    if (!auth.ok) return auth.response
    await ensureAluProjectTables()
    const params = request.nextUrl.searchParams
    await deleteAluProjectFile(Number(params.get("project_id")) || 0, Number(params.get("id")) || 0, auth.userId)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر حذف الملف")
  }
}
