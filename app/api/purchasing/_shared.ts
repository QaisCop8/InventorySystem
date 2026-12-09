import { NextResponse } from "next/server"
import sql from "@/lib/database"
import { PurchasingError } from "@/lib/purchase-requests"

// مشترك لمسارات المشتريات المتقدمة (طلبات الشراء، عروض الموردين، ملفات الاستيراد، تقييم الموردين)
export function purchasingFailure(error: unknown, fallback: string) {
  if (error instanceof PurchasingError) return NextResponse.json({ error: error.message }, { status: error.status })
  const message = error instanceof Error ? error.message : ""
  if (/فترة|سنة|مقفل/.test(message)) return NextResponse.json({ error: message }, { status: 400 })
  console.error("purchasing", error)
  return NextResponse.json({ error: fallback }, { status: 500 })
}

/** السجل يتبع فرعاً غير مسموح للمستخدم ⇐ 403 (السجلات بلا فرع متاحة للجميع) */
export async function assertRecordBranch(table: "purchase_requests_tbl" | "import_files_tbl", id: number, branchIds: number[]) {
  if (!id) return
  const rows = table === "purchase_requests_tbl"
    ? await sql`SELECT branch_id FROM purchase_requests_tbl WHERE id = ${id}` as any[]
    : await sql`SELECT branch_id FROM import_files_tbl WHERE id = ${id}` as any[]
  if (!rows.length) throw new PurchasingError("السجل غير موجود", 404)
  const branchId = rows[0].branch_id == null ? null : Number(rows[0].branch_id)
  if (branchId != null && !branchIds.includes(branchId)) throw new PurchasingError("لا تملك صلاحية على فرع هذا السجل", 403)
}
