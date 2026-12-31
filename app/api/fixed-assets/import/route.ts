import type { NextRequest } from "next/server"
import { handleFixedAssets } from "@/lib/fixed-assets/api"
import { checkImport, MAX_IMPORT_ROWS, saveImport, type ImportRow } from "@/lib/fixed-assets/import"
import { FixedAssetError } from "@/lib/fixed-assets/service"

// الفحص يستقبل الملف كله (لكشف المكرر)، والحفظ على دفعات؛ التفعيل ينشئ قيوداً فيلزمه إذن الاعتماد
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const save = body?.action === "save"
  return handleFixedAssets(request, save && body.activate !== false ? "post" : "create", async ({ branchId, userId }) => {
    const rows: ImportRow[] = Array.isArray(body?.rows) ? body.rows : []
    if (!rows.length) throw new FixedAssetError("لا توجد أسطر")
    if (rows.length > (save ? MAX_IMPORT_ROWS : 5000)) throw new FixedAssetError("عدد الأسطر أكبر من الحد المسموح")
    if (save) return { created: await saveImport(rows, body, branchId, userId) }
    return { rows: (await checkImport(rows, body)).map((row) => row.check) }
  }, { branch: () => body?.branch_id, fallback: "تعذر استيراد الأصول" })
}
