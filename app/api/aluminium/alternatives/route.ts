import { NextResponse, type NextRequest } from "next/server"
import { authorizeStoredProduct } from "@/app/api/inventory/products/_permissions"
import { withTenantTransaction } from "@/lib/database"
import { ensureAluminiumColumns, listAlternatives, saveAlternatives } from "@/lib/aluminium"

// بدائل الصنف: GET ?product_id= ، PUT { product_id, alternative_ids } — تُحفظ فوراً من تبويب «بروفيل ألمنيوم»
export async function GET(request: NextRequest) {
  const productId = Number(request.nextUrl.searchParams.get("product_id"))
  const permission = await authorizeStoredProduct(request, productId, "lookup")
  if (!permission.ok) return permission.response
  try {
    return NextResponse.json({ alternatives: await listAlternatives(productId) })
  } catch (error) {
    console.error("product alternatives", error)
    return NextResponse.json({ error: "تعذر تحميل البدائل" }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const productId = Number(body?.product_id)
  const permission = await authorizeStoredProduct(request, productId, "update")
  if (!permission.ok) return permission.response
  try {
    const ids = Array.isArray(body?.alternative_ids) ? body.alternative_ids : []
    await ensureAluminiumColumns() // قبل المعاملة (ALTER TABLE)
    return NextResponse.json({ alternatives: await withTenantTransaction(() => saveAlternatives(productId, ids)) })
  } catch (error) {
    console.error("product alternatives", error)
    return NextResponse.json({ error: "تعذر حفظ البدائل" }, { status: 500 })
  }
}
