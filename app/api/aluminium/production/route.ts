import { NextResponse, type NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import {
  aluWorkOrderMeta, cancelAluWorkOrder, claimAluReceipt, closeAluWorkOrder, createAluWorkOrder, deleteAluWorkOrder, dropAluReceipt, ensureAluProductionTables,
  finishAluReceipt, getAluWorkOrder, listAluWorkOrders, reconcileAluWorkOrders, recordAluProgress, undoAluProgress, updateAluWorkOrder,
} from "@/lib/aluminium-production"
import { ProductionError, defaultProductionWarehouses, ensureProductionTables, postProduction, saveProduction } from "@/lib/production-vouchers"
import { AluError } from "@/lib/aluminium-systems"
import { aluFailure, aluModuleDenied } from "../_shared"

export const dynamic = "force-dynamic"

// أوامر تصنيع الألمنيوم: GET (القائمة | ?id= | ?meta=1)، DELETE ?id=
// POST { action: create | update | progress | undo | receive | close | cancel }
//   receive = سند انتاج بضاعة (صلاحيات «سند انتاج بضاعة» إضافة/ترحيل + سندي الإدخال والإخراج تُفحص داخله)
const PERMISSION: Record<string, "create" | "update" | "post"> = { create: "create", update: "update", progress: "update", undo: "update", cancel: "update", receive: "post", close: "post" }

export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_production", "access")
    if (!auth.ok) return auth.response
    await ensureProductionTables()
    await ensureAluProductionTables()
    const params = request.nextUrl.searchParams
    if (params.get("meta")) {
      const [meta, warehouses, defaults] = await Promise.all([
        aluWorkOrderMeta(),
        sql`SELECT id, warehouse_code AS code, warehouse_name AS name FROM warehouses WHERE COALESCE(status, 1) <> 3 AND COALESCE(is_active, true) = true ORDER BY id`,
        defaultProductionWarehouses(auth.userId, auth.branchId ?? null),
      ])
      return NextResponse.json({ ...meta, warehouses, defaults })
    }
    const id = Number(params.get("id"))
    // سند انتاج حُذف أو أُلغي من شاشته: يعيد الأمر المنتهي تلقائياً «قيد التصنيع» قبل العرض
    await withTenantTransaction(() => reconcileAluWorkOrders(auth.userId, id > 0 ? id : undefined))
    if (id > 0) {
      const order = await getAluWorkOrder(id)
      return order ? NextResponse.json(order) : NextResponse.json({ error: "أمر التصنيع غير موجود" }, { status: 404 })
    }
    return NextResponse.json({ orders: await listAluWorkOrders() })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل أوامر التصنيع")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || "")
    const permission = PERMISSION[action]
    if (!permission) throw new AluError("إجراء غير معروف")
    const auth = await authorizeTransaction(request, "alu_production", permission)
    if (!auth.ok) return auth.response
    await ensureProductionTables()
    await ensureAluProductionTables()
    const id = Number(body?.id) || 0

    if (action === "receive") return await receive(request, id, body, auth.userId)

    let resultId = id
    let written = 0
    await withTenantTransaction(async () => {
      if (action === "create") resultId = await createAluWorkOrder(body, auth.userId, auth.branchId ?? null)
      else if (action === "update") await updateAluWorkOrder(id, body)
      else if (action === "progress") written = await recordAluProgress(id, body?.entries, auth.userId)
      else if (action === "undo") await undoAluProgress(id, Number(body?.progress_id) || 0, auth.userId)
      else if (action === "close") await closeAluWorkOrder(id, String(body?.reason || ""), auth.userId)
      else if (action === "cancel") await cancelAluWorkOrder(id, String(body?.reason || ""), auth.userId)
    })
    return NextResponse.json({ ok: true, id: resultId, written, order: await getAluWorkOrder(resultId) })
  } catch (error) {
    return aluFailure(error, "تعذر تنفيذ العملية")
  }
}

/** استلام للمخزون: حجز الكميات (معاملة) ⇐ سند انتاج عبر lib/production-vouchers (خارج المعاملة) ⇐ ربط الإيصال، أو حذفه عند الفشل */
async function receive(request: NextRequest, id: number, body: any, userId: string) {
  const production = await authorizeTransaction(request, "production", "create")
  if (!production.ok) return production.response
  const post = body?.post === true
  if (post) {
    const posting = await authorizeTransaction(request, "production", "post", production.branchId)
    if (!posting.ok) return posting.response
  }
  const claim = await withTenantTransaction(() => claimAluReceipt(id, body, userId))
  let voucherId = 0
  try {
    voucherId = await saveProduction(request, { ...claim.payload, branch_id: production.branchId }, userId, Number(production.branchId), null)
  } catch (error) {
    await dropAluReceipt(claim.receiptId).catch((drop) => console.error("alu receipt drop", drop))
    throw error
  }
  await withTenantTransaction(() => finishAluReceipt(claim.receiptId, voucherId, userId))
  let postError: string | null = null
  if (post) {
    try { await postProduction(request, voucherId, userId) } catch (error) {
      if (!(error instanceof ProductionError)) throw error
      postError = error.message
    }
  }
  const [voucher] = await sql`SELECT code, status FROM production_vouchers_tbl WHERE id = ${voucherId}` as any[]
  return NextResponse.json({ ok: true, id, production: { id: voucherId, code: voucher?.code, status: Number(voucher?.status) }, post_error: postError, order: await getAluWorkOrder(id) })
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_production", "delete")
    if (!auth.ok) return auth.response
    await ensureAluProductionTables()
    await withTenantTransaction(() => deleteAluWorkOrder(Number(request.nextUrl.searchParams.get("id")) || 0))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر حذف أمر التصنيع")
  }
}
