import { NextResponse, type NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import {
  PurchasingError, awardPurchaseRequest, deletePurchaseRequest, deleteSupplierQuote, ensurePurchaseRequestTables, getPurchaseRequest,
  listPurchaseRequests, purchaseOrderDraftFor, refreshOrderedStatus, savePurchaseRequest, saveSupplierQuote, setPurchaseRequestStatus,
} from "@/lib/purchase-requests"
import { assertRecordBranch, purchasingFailure } from "../_shared"

export const dynamic = "force-dynamic"

// طلبات الشراء + عروض الموردين: GET (القائمة | ?id=)، DELETE ?id=
// POST { action }: save | submit | approve | reject | reopen | close | cancel  (طلبات الشراء)
//                  quote_save | quote_delete | award | po_draft                (عروض الموردين؛ الترسية = ترحيل)
type Rule = { family: "purchase_request" | "supplier_quote"; action: "create" | "update" | "delete" | "post" }
const RULES: Record<string, Rule> = {
  submit: { family: "purchase_request", action: "update" }, cancel: { family: "purchase_request", action: "update" },
  close: { family: "purchase_request", action: "update" },
  approve: { family: "purchase_request", action: "post" }, reject: { family: "purchase_request", action: "post" }, reopen: { family: "purchase_request", action: "post" },
  quote_delete: { family: "supplier_quote", action: "delete" },
  award: { family: "supplier_quote", action: "post" }, po_draft: { family: "supplier_quote", action: "post" },
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authorizeTransaction(request, "purchase_request", "access")
    if (!auth.ok) return auth.response
    await ensurePurchaseRequestTables()
    const params = request.nextUrl.searchParams
    const id = Number(params.get("id"))
    if (id > 0) {
      await assertRecordBranch("purchase_requests_tbl", id, auth.branchIds)
      // طلبيات المشتريات تُنشأ من الشاشة الموجودة: تُقرأ الحالة «مُطلَب» عند الفتح
      await withTenantTransaction(() => refreshOrderedStatus(id))
      return NextResponse.json(await getPurchaseRequest(id))
    }
    if (params.get("meta")) {
      const warehouses = await sql`SELECT id, warehouse_code AS code, warehouse_name AS name FROM warehouses WHERE COALESCE(status, 1) <> 3 AND COALESCE(is_active, true) = true ORDER BY id`
      return NextResponse.json({ warehouses })
    }
    return NextResponse.json({ requests: await listPurchaseRequests(auth.branchIds) })
  } catch (error) {
    return purchasingFailure(error, "تعذر تحميل طلبات الشراء")
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || "")
    const id = Number(body?.id) || 0
    let rule: Rule | undefined = RULES[action]
    if (action === "save") rule = { family: "purchase_request", action: id ? "update" : "create" }
    if (action === "quote_save") rule = { family: "supplier_quote", action: Number(body?.quote?.id) ? "update" : "create" }
    if (!rule) throw new PurchasingError("إجراء غير معروف")
    const auth = await authorizeTransaction(request, rule.family, rule.action)
    if (!auth.ok) return auth.response
    await ensurePurchaseRequestTables()

    const requestId = action === "quote_delete"
      ? Number((await sql`SELECT request_id FROM supplier_quotes_tbl WHERE id = ${Number(body?.quote_id) || 0}` as any[])[0]?.request_id) || 0
      : action === "quote_save" ? Number(body?.quote?.request_id) || 0 : id
    await assertRecordBranch("purchase_requests_tbl", requestId, auth.branchIds)

    if (action === "po_draft") {
      const draft = await purchaseOrderDraftFor(id, Number(body?.supplier_account_id) || 0)
      // فتح طلبية المشتريات يتطلب صلاحية إضافتها أيضاً
      const order = await authorizeTransaction(request, "purchase_order", "create")
      if (!order.ok) return order.response
      return NextResponse.json({ ok: true, draft })
    }

    let resultId = requestId
    let changed = 0
    await withTenantTransaction(async () => {
      if (action === "save") resultId = await savePurchaseRequest(body, auth.userId, auth.branchId ?? null)
      else if (action === "quote_save") await saveSupplierQuote(body.quote || {}, auth.userId)
      else if (action === "quote_delete") await deleteSupplierQuote(Number(body?.quote_id) || 0)
      else if (action === "award") changed = await awardPurchaseRequest(id, body)
      else await setPurchaseRequestStatus(id, action, body?.reason ?? null, auth.userId)
    })
    return NextResponse.json({ ok: true, id: resultId, changed, request: await getPurchaseRequest(resultId) })
  } catch (error) {
    return purchasingFailure(error, "تعذر تنفيذ العملية")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await authorizeTransaction(request, "purchase_request", "delete")
    if (!auth.ok) return auth.response
    await ensurePurchaseRequestTables()
    const id = Number(request.nextUrl.searchParams.get("id")) || 0
    await assertRecordBranch("purchase_requests_tbl", id, auth.branchIds)
    await withTenantTransaction(() => deletePurchaseRequest(id))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return purchasingFailure(error, "تعذر حذف طلب الشراء")
  }
}
