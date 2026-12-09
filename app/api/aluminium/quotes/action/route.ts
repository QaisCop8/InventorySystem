import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { warehouseAccessError } from "@/lib/warehouse-access"
import { validateAccountStops } from "@/lib/account-stops"
import { createOrder } from "@/lib/orders"
import { createOrderWorkflowStatus } from "@/lib/workflow"
import { claimConversion, ensureAluQuoteTables, finishConversion, getAluQuote, recalcAluQuote, releaseConversion, reviseAluQuote, setAluQuoteStatus } from "@/lib/aluminium-quotes"
import { aluFailure, aluModuleDenied } from "../../_shared"

// إجراءات العرض: recalc (إعادة الحساب من الفتحات) / revise (مراجعة جديدة) — تعديل؛
// approve / reject / draft / convert (طلبية مبيعات) — صلاحية «اعتماد» (post)، والتحويل يتطلب أيضاً «إضافة طلبية مبيعات»
export async function POST(request: NextRequest) {
  let claimed = 0
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const body = await request.json().catch(() => ({}))
    const id = Number(body?.id) || 0
    const action = String(body?.action || "")
    const reason = body?.reason ? String(body.reason) : null
    await ensureAluQuoteTables()
    if (action === "recalc" || action === "revise") {
      const auth = await authorizeTransaction(request, "alu_quote", action === "revise" ? "create" : "update")
      if (!auth.ok) return auth.response
      const resultId = await withTenantTransaction(() => (action === "revise" ? reviseAluQuote(id, auth.userId) : recalcAluQuote(id, auth.userId)))
      return NextResponse.json({ ok: true, id: resultId, quote: await getAluQuote(resultId) })
    }
    if (action === "approve" || action === "reject" || action === "draft") {
      const auth = await authorizeTransaction(request, "alu_quote", "post")
      if (!auth.ok) return auth.response
      await withTenantTransaction(() => setAluQuoteStatus(id, action === "approve" ? "approved" : action === "reject" ? "rejected" : "draft", reason, auth.userId))
      return NextResponse.json({ ok: true, id, quote: await getAluQuote(id) })
    }
    if (action === "convert") {
      const auth = await authorizeTransaction(request, "alu_quote", "post")
      if (!auth.ok) return auth.response
      const orderAuth = await authorizeTransaction(request, "sales_order", "create", body?.branch_id)
      if (!orderAuth.ok) return orderAuth.response
      const warehouseId = Number(body?.warehouse_id) || 0
      const warehouseError = await warehouseAccessError(request, [warehouseId])
      if (warehouseError) return NextResponse.json({ error: warehouseError }, { status: 403 })
      const { quote, items } = await claimConversion(id, warehouseId)
      claimed = id
      const stopError = await validateAccountStops([quote.customer_account_id], 1, new Date().toISOString().slice(0, 10))
      if (stopError) return NextResponse.json({ error: stopError }, { status: 400 })
      const order: any = await createOrder({
        id: 0, order_date: new Date().toISOString(), customer_id: quote.customer_account_id, customer_name: quote.customer_name, customer_phone: quote.contact_phone || "",
        currency_id: quote.currency_id, exchange_rate: 1, discount_amount: Number(quote.discount_total) || 0, vat_percent: Number(quote.vat_percent) || 0,
        vat_amount: Number(quote.vat_amount) || 0, total_amount: Number(quote.grand_total) || 0, shipping_cost: Number(quote.transport_amount) || 0,
        other_charges: Number(quote.other_amount) || 0, order_type: 1, order_status: 1, order_status2: 1, order_decision: 1,
        delivery_address: quote.site_address || "", reference_number: "", customer_order_no: `${quote.quote_no}${Number(quote.revision) > 1 ? ` R${quote.revision}` : ""}`,
        general_notes: `عرض سعر ألمنيوم ${quote.quote_no} — مشروع ${quote.project_code} ${quote.project_name}`, user_id: auth.userId, branch_id: orderAuth.branchId,
      } as any, items as any)
      try { await createOrderWorkflowStatus(order.id, "sales", order.order_number) } catch (error) { console.error("alu quote workflow", error) }
      await finishConversion(id, { id: Number(order.id), order_number: String(order.order_number) }, auth.userId)
      claimed = 0
      return NextResponse.json({ ok: true, id, order: { id: order.id, order_number: order.order_number }, quote: await getAluQuote(id) })
    }
    return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })
  } catch (error) {
    return aluFailure(error, "تعذر تنفيذ الإجراء")
  } finally {
    if (claimed) await releaseConversion(claimed).catch(() => undefined)
  }
}
