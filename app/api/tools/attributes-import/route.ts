import { type NextRequest, NextResponse } from "next/server"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { authorizeFile } from "@/lib/file-permissions"
import { AttributesImportError, saveAttributesImport, validateAttributesImport, type AttributesImportMode } from "@/lib/attributes-import"
import { withFileBatchAudit, productIdsByCodes } from "@/lib/file-audit"

// أدوات ⇐ استيراد المتغيرات والخصائص من اكسل. POST {action: "validate"|"save", mode: "merge"|"replace", rows}
async function POSTUnaudited(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    const mode: AttributesImportMode = body.mode === "replace" ? "replace" : "merge"
    const rows = Array.isArray(body.rows) ? body.rows : []
    if (body.action === "save") {
      const auth = await authorizeTransaction(request, "attributes_import", "update")
      if (!auth.ok) return auth.response
      // تعديل متغيرات الأصناف يتطلب أيضاً صلاحية "تعديل الأصناف" في صلاحيات الملفات
      const items = await authorizeFile(request, "items", "update")
      if (!items.ok) return items.response
      if (!rows.length) return NextResponse.json({ error: "لا توجد أسطر محددة للحفظ" }, { status: 400 })
      return NextResponse.json(await saveAttributesImport(rows, mode))
    }
    const auth = await authorizeTransaction(request, "attributes_import", "access", "")
    if (!auth.ok) return auth.response
    return NextResponse.json({ rows: await validateAttributesImport(rows, mode) })
  } catch (error: any) {
    const known = error instanceof AttributesImportError
    if (!known) console.error("[tools/attributes-import] POST", error)
    return NextResponse.json({ error: error?.message || "تعذر استيراد المتغيرات والخصائص" }, { status: known ? 400 : 500 })
  }
}

// أرشفة الملفات (تقرير ارشفة الملفات): نسخة كل سجل قبل وبعد العملية الجماعية
export const POST = withFileBatchAudit(POSTUnaudited, "items", { source: "استيراد المتغيرات والخصائص", when: (body) => body?.action === "save", ids: (body) => productIdsByCodes((Array.isArray(body?.rows) ? body.rows : []).map((row: any) => row?.product_code)) })
