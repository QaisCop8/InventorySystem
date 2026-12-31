import { assertLicensed } from "@/lib/company-license"
import { NextRequest, NextResponse } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { ensureTables as ensureSalesTables, fetchSalesVoucherItems, SALES_INVOICE_VCH_TYPE } from "@/app/api/sales-vouchers/_lib"
import { fetchVoucherItems as fetchStockVoucherItems } from "@/app/api/stock-vouchers/_lib"
import { PUT as updateSalesVoucher } from "@/app/api/sales-vouchers/route"
import { PUT as updateStockVoucher } from "@/app/api/stock-vouchers/route"
import { itemLevelVatEnabled, itemVatRates } from "@/lib/item-vat-server"
import { canUsePosCashierPermission, posPermissionDenied, ensurePosTables, getOpenPosSession, getPosPoint, requestUserId } from "../_lib"

export async function GET(request: NextRequest) {
  try {
    await ensureSalesTables()
    await ensurePosTables()
    const pointId = Number(request.nextUrl.searchParams.get("point_id") || 0)
    const userId = requestUserId(request)
    if (!pointId || !userId) return NextResponse.json({ error: "بيانات نقطة البيع غير مكتملة" }, { status: 400 })
    const point = await getPosPoint(pointId, userId)
    if (!point) return NextResponse.json({ error: "نقطة البيع غير متاحة" }, { status: 403 })
    if (!await canUsePosCashierPermission(userId, Number(point.branch_id), "history"))
      return posPermissionDenied("history", "لا توجد لديك صلاحية استعلام فواتير الكاشير على هذا الفرع")
    const q = String(request.nextUrl.searchParams.get("q") || "").trim()
    const sourceInvoicesOnly = request.nextUrl.searchParams.get("source_invoices") === "1"
    const sessionId = Number(request.nextUrl.searchParams.get("session_id") || 0)
    const id = Number(request.nextUrl.searchParams.get("id") || 0)
    if (request.nextUrl.searchParams.has("session_id") && (!Number.isSafeInteger(sessionId) || sessionId <= 0))
      return NextResponse.json({ error: "معرف الوردية غير صالح" }, { status: 400 })
    if (request.nextUrl.searchParams.has("id") && (!Number.isSafeInteger(id) || id <= 0))
      return NextResponse.json({ error: "معرف الفاتورة غير صالح" }, { status: 400 })

    const rows = await sql`
      SELECT vh.id, vh.vch_code, vh.vch_date, vh.vch_type, vh.customer_name, vh.account_id, vh.salesman_id, vh.note, vh.amount, vh.status, vh.vat_percent,
        vh.pos_receipt_voucher_id,
        (SELECT receipt.vch_code FROM voucher_header_tbl receipt WHERE receipt.id=vh.pos_receipt_voucher_id) receipt_vch_code,
        (SELECT payment.id FROM voucher_header_tbl payment WHERE payment.pos_invoice_voucher_id=vh.id AND payment.vch_type=5 AND payment.status<>3 ORDER BY payment.id DESC LIMIT 1) pos_payment_voucher_id,
        (SELECT payment.vch_code FROM voucher_header_tbl payment WHERE payment.pos_invoice_voucher_id=vh.id AND payment.vch_type=5 AND payment.status<>3 ORDER BY payment.id DESC LIMIT 1) payment_vch_code,
        COALESCE((SELECT json_agg(json_build_object('id', payment.id, 'vch_code', payment.vch_code, 'currency_id', payment.currency_id, 'rate', payment.rate, 'amount', payment.amount) ORDER BY payment.id)
          FROM voucher_header_tbl payment WHERE payment.pos_invoice_voucher_id=vh.id AND payment.vch_type=5 AND payment.status<>3), '[]') pos_payment_vouchers,
        COALESCE((SELECT json_agg(json_build_object('id', r.id, 'vch_code', r.vch_code, 'currency_id', r.currency_id, 'rate', r.rate, 'amount', r.amount) ORDER BY r.id)
          FROM voucher_header_tbl r WHERE (r.pos_invoice_voucher_id=vh.id OR r.id=vh.pos_receipt_voucher_id) AND r.vch_type=4 AND r.status<>3), '[]') pos_receipts,
        COALESCE((SELECT json_agg(json_build_object('method', p.payment_method, 'amount', p.amount, 'currency_id', p.currency_id, 'currency_amount', p.currency_amount, 'reference', p.reference, 'due_date', p.due_date, 'bank_id', p.bank_id, 'branch_id', p.branch_id, 'cheque_account', p.cheque_account, 'card_type_id', p.card_type_id, 'card_expiry', p.card_expiry) ORDER BY p.id) FROM pos_sale_payments_tbl p WHERE p.voucher_id = vh.id), '[]') payments
      FROM voucher_header_tbl vh
      WHERE (EXISTS (SELECT 1 FROM pos_sale_payments_tbl p WHERE p.voucher_id = vh.id AND p.pos_point_id = ${pointId}) OR (vh.pos_point_id = ${pointId} AND vh.vch_type = 9))
        AND (${sessionId} = 0 OR vh.pos_session_id = ${sessionId} OR EXISTS (SELECT 1 FROM pos_sale_payments_tbl p WHERE p.voucher_id = vh.id AND p.session_id = ${sessionId} AND p.pos_point_id = ${pointId}))
        AND (${!sourceInvoicesOnly} OR vh.vch_type = ${SALES_INVOICE_VCH_TYPE})
        AND vh.status <> 3
        AND (${id} = 0 OR vh.id = ${id})
        AND (${q} = '' OR CONCAT_WS(' ', vh.vch_code, vh.customer_name, vh.amount::text) ILIKE ${`%${q}%`})
      ORDER BY vh.id DESC LIMIT 100
    `
    if (!id) return NextResponse.json({ rows })
    if (!rows.length) return NextResponse.json({ error: "الفاتورة غير موجودة في نقطة البيع" }, { status: 404 })
    const voucher = rows[0]
    const items = Number(voucher.vch_type) === 9 ? await fetchStockVoucherItems(id) : await fetchSalesVoucherItems(id)
    const campaignTaxFactor = 1 + Math.max(0, Number(voucher.vat_percent || 0)) / 100
    const itemsWithDisplayDiscount = Number(voucher.vch_type) === 12
      ? items.map((item: any) => ({
          ...item,
          campaign_discount_display: Math.round((Number(item.campaign_discount || 0) * campaignTaxFactor + Number.EPSILON) * 100) / 100,
        }))
      : items
    // السعر الشامل كما ظهر في الكاشير (عكس فكّ الضريبة في _sale-core): «تعديل وحفظ» يعيد تحميل السعر المحفوظ
    // (مثل سعر فئة العميل) بدل سعر كتالوج النقطة
    const vatPercent = Math.max(0, Number(voucher.vat_percent || 0))
    const itemRates = Number(voucher.vch_type) !== 9 && await itemLevelVatEnabled()
      ? await itemVatRates(items.map((item: any) => Number(item.product_id || item.item_id)))
      : null
    const withDisplayPrice = itemsWithDisplayDiscount.map((item: any) => {
      const rate = itemRates ? Math.max(0, Number(itemRates.get(Number(item.product_id || item.item_id)) ?? 0)) : vatPercent
      const net = Number(item.unit_price ?? item.price ?? 0)
      return { ...item, display_price: Math.round((net * (1 + rate / 100) + Number.EPSILON) * 100) / 100 }
    })
    return NextResponse.json({ ...voucher, items: withDisplayPrice })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل فواتير النقطة" }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const pointId = Number(request.nextUrl.searchParams.get("point_id") || 0)
    const id = Number(request.nextUrl.searchParams.get("id") || 0)
    const userId = requestUserId(request)
    if (!Number.isSafeInteger(id) || id <= 0 || !pointId || !userId)
      return NextResponse.json({ error: "معرف الفاتورة أو نقطة البيع غير صالح" }, { status: 400 })
    return await withTenantTransaction(async () => {
      await ensureSalesTables()
      await ensurePosTables()
      const point = await getPosPoint(pointId, userId)
      if (!point) return NextResponse.json({ error: "نقطة البيع غير متاحة" }, { status: 403 })
      // تعديل الفاتورة = حذفها ثم حفظ البديلة: خارج الترخيص يُرفض الحفظ، فيُرفض الحذف أيضاً حتى لا تضيع الفاتورة
      await assertLicensed("pos_points", pointId)
      const editRequest = request.nextUrl.searchParams.get("action") === "edit"
      const requiredPermission = editRequest ? "editInvoice" : "deleteInvoice"
      if (!await canUsePosCashierPermission(userId, Number(point.branch_id), requiredPermission))
        return posPermissionDenied(requiredPermission, editRequest ? "لا توجد لديك صلاحية تعديل فاتورة كاشير على هذا الفرع" : "لا توجد لديك صلاحية حذف فاتورة كاشير على هذا الفرع")
      const session = await getOpenPosSession(pointId, userId)
      if (!session) return NextResponse.json({ error: "يجب فتح الوردية لحذف فاتورة" }, { status: 400 })
      const rows = await sql`SELECT * FROM voucher_header_tbl WHERE id = ${id} AND (pos_point_id = ${pointId} OR EXISTS (SELECT 1 FROM pos_sale_payments_tbl p WHERE p.voucher_id = ${id} AND p.pos_point_id = ${pointId})) FOR UPDATE`
      if (!rows.length) return NextResponse.json({ error: "الفاتورة غير موجودة في نقطة البيع" }, { status: 404 })
      const voucher = rows[0]
      const belongsToShift = Number(voucher.pos_session_id) === Number(session.id) ||
        Boolean((await sql`SELECT 1 FROM pos_sale_payments_tbl WHERE voucher_id = ${id} AND session_id = ${Number(session.id)} LIMIT 1`)[0])
      if (!belongsToShift)
        return NextResponse.json({ error: "يمكن حذف فواتير الوردية الحالية فقط" }, { status: 400 })
      if (Number(voucher.status) === 3)
        return NextResponse.json({ error: "الفاتورة محذوفة بالفعل" }, { status: 400 })
      const forwarded = new NextRequest(new URL(Number(voucher.vch_type) === 9 ? "/api/stock-vouchers" : "/api/sales-vouchers", request.url), {
        method: "PUT", headers: request.headers, body: JSON.stringify({ ...voucher, id, status: 3, items: [] }),
      })
      const result = Number(voucher.vch_type) === 9 ? await updateStockVoucher(forwarded) : await updateSalesVoucher(forwarded)
      if (!result.ok) {
        const failure = await result.json()
        throw Object.assign(new Error(String(failure?.error || "تعذر حذف الفاتورة")), { status: result.status })
      }
      await sql`INSERT INTO pos_cashier_log_tbl(pos_point_id,session_id,user_id,movement_type,transaction_no,notes) VALUES(${pointId},${Number(session.id)},${Number(userId)},'حذف فاتورة',${String(voucher.vch_code || "")},${String(voucher.note || "")})`
      return NextResponse.json({ success: true })
    })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر حذف الفاتورة" }, { status: Number((error as { status?: number })?.status) || 500 })
  }
}
