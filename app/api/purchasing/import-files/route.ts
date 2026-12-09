import { NextResponse, type NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { PurchasingError } from "@/lib/purchase-requests"
import {
  addImportAttachment, deleteImportAttachment, deleteImportFile, ensureImportFileTables, getImportAttachment, getImportFile,
  importLinkCandidates, linkImportFile, listImportFiles, saveImportFile, setImportFileStatus, unlinkImportFile,
} from "@/lib/import-files"
import { ensureLandedCostSchema } from "@/lib/landed-costs"
import { assertRecordBranch, purchasingFailure } from "../_shared"

export const dynamic = "force-dynamic"

// ملفات الاستيراد: GET (القائمة | ?id= | ?id=&candidates=نص | ?id=&attachment=) ، DELETE ?id=
// POST JSON { action: save | status | link | unlink | attachment_delete } ؛ POST multipart (file, id, doc_type) = رفع مرفق
const PERMISSION: Record<string, "update" | "post"> = { status: "post", link: "update", unlink: "update", attachment_delete: "update" }

async function ensureTables() {
  await ensureLandedCostSchema().catch(() => undefined)
  await ensureImportFileTables()
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeTransaction(request, "import_file", "access")
    if (!auth.ok) return auth.response
    await ensureTables()
    const params = request.nextUrl.searchParams
    const id = Number(params.get("id")) || 0
    if (params.get("meta")) {
      const currencies = await sql`SELECT id, currency_code AS code, currency_name AS name FROM currency ORDER BY id`
      return NextResponse.json({ currencies })
    }
    if (!id) return NextResponse.json({ files: await listImportFiles(auth.branchIds) })
    await assertRecordBranch("import_files_tbl", id, auth.branchIds)
    const attachmentId = Number(params.get("attachment")) || 0
    if (attachmentId) {
      const row = await getImportAttachment(id, attachmentId)
      if (!row) return NextResponse.json({ error: "المرفق غير موجود" }, { status: 404 })
      return new NextResponse(new Uint8Array(row.data), {
        headers: { "Content-Type": row.mime_type || "application/octet-stream", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.file_name)}` },
      })
    }
    if (params.has("candidates")) return NextResponse.json(await importLinkCandidates(id, String(params.get("candidates") || "")))
    return NextResponse.json(await getImportFile(id))
  } catch (error) {
    return purchasingFailure(error, "تعذر تحميل ملفات الاستيراد")
  }
}

export async function POST(request: NextRequest) {
  try {
    if ((request.headers.get("content-type") || "").includes("multipart/form-data")) return await upload(request)
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || "")
    const id = Number(body?.id) || 0
    const permission = action === "save" ? (id ? "update" : "create") : PERMISSION[action]
    if (!permission) throw new PurchasingError("إجراء غير معروف")
    const auth = await authorizeTransaction(request, "import_file", permission)
    if (!auth.ok) return auth.response
    await ensureTables()
    await assertRecordBranch("import_files_tbl", id, auth.branchIds)
    let resultId = id
    await withTenantTransaction(async () => {
      if (action === "save") resultId = await saveImportFile(body, auth.userId, auth.branchId ?? null)
      else if (action === "status") await setImportFileStatus(id, String(body?.status || ""))
      else if (action === "link") await linkImportFile(id, String(body?.link_type || ""), Number(body?.ref_id) || 0)
      else if (action === "unlink") await unlinkImportFile(id, Number(body?.link_id) || 0)
      else if (action === "attachment_delete") await deleteImportAttachment(id, Number(body?.attachment_id) || 0)
    })
    return NextResponse.json({ ok: true, id: resultId, file: await getImportFile(resultId) })
  } catch (error) {
    return purchasingFailure(error, "تعذر تنفيذ العملية")
  }
}

async function upload(request: NextRequest) {
  const auth = await authorizeTransaction(request, "import_file", "update")
  if (!auth.ok) return auth.response
  await ensureTables()
  const form = await request.formData()
  const id = Number(form.get("id")) || 0
  const file = form.get("file")
  if (!(file instanceof File)) throw new PurchasingError("اختر ملفاً")
  await assertRecordBranch("import_files_tbl", id, auth.branchIds)
  const bytes = Buffer.from(await file.arrayBuffer())
  await withTenantTransaction(() => addImportAttachment(id, { name: file.name, type: file.type, bytes }, String(form.get("doc_type") || "") || null, auth.userId))
  return NextResponse.json({ ok: true, file: await getImportFile(id) })
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await authorizeTransaction(request, "import_file", "delete")
    if (!auth.ok) return auth.response
    await ensureTables()
    const id = Number(request.nextUrl.searchParams.get("id")) || 0
    await assertRecordBranch("import_files_tbl", id, auth.branchIds)
    await withTenantTransaction(() => deleteImportFile(id))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return purchasingFailure(error, "تعذر حذف ملف الاستيراد")
  }
}
