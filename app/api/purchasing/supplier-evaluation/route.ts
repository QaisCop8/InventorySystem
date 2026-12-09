import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { ensurePurchaseRequestTables } from "@/lib/purchase-requests"
import { addSupplierRating, deleteSupplierRating, ensureSupplierEvaluationTables, listSupplierRatings, supplierEvaluation } from "@/lib/supplier-evaluation"
import { purchasingFailure } from "../_shared"

export const dynamic = "force-dynamic"

// تقييم الموردين: GET ?from=&to=[&supplier_id=] (المؤشرات) | ?ratings=<supplier_id> ؛ POST (تقييم يدوي) ؛ DELETE ?id=
const isoDate = (value: string | null) => (/^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value! : null)

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeTransaction(request, "supplier_evaluation", "view")
    if (!auth.ok) return auth.response
    await ensurePurchaseRequestTables()
    await ensureSupplierEvaluationTables()
    const params = request.nextUrl.searchParams
    const ratingsFor = Number(params.get("ratings")) || 0
    if (ratingsFor) return NextResponse.json({ ratings: await listSupplierRatings(ratingsFor) })
    const today = new Date().toISOString().slice(0, 10)
    const from = isoDate(params.get("from")) || `${today.slice(0, 4)}-01-01`
    const to = isoDate(params.get("to")) || today
    return NextResponse.json({ from, to, suppliers: await supplierEvaluation(from, to, auth.branchIds, Number(params.get("supplier_id")) || null) })
  } catch (error) {
    return purchasingFailure(error, "تعذر تحميل تقييم الموردين")
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeTransaction(request, "supplier_evaluation", "create")
    if (!auth.ok) return auth.response
    await ensureSupplierEvaluationTables()
    const body = await request.json().catch(() => ({}))
    const id = await withTenantTransaction(() => addSupplierRating(body, auth.userId))
    return NextResponse.json({ ok: true, id })
  } catch (error) {
    return purchasingFailure(error, "تعذر حفظ التقييم")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await authorizeTransaction(request, "supplier_evaluation", "delete")
    if (!auth.ok) return auth.response
    await ensureSupplierEvaluationTables()
    await withTenantTransaction(() => deleteSupplierRating(Number(request.nextUrl.searchParams.get("id")) || 0))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return purchasingFailure(error, "تعذر حذف التقييم")
  }
}
