import { type NextRequest, NextResponse } from "next/server"
import { cancelReceiptDiscountNote, ensureReceiptDiscountSchema, receiptDiscountNoteCode } from "@/lib/receipt-discount"
import { withVoucherAudit } from "@/lib/voucher-audit"
import sql, { withTenantTransaction } from "@/lib/database"
import { ensureTables, fetchDetails, archiveAndDeleteVoucher, markVoucherPrinted, validateNoChequeOperations } from "../_lib"
import { authorizeStoredVoucher } from "@/lib/transaction-permissions"

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await ensureTables()
    const id = Number((await params).id)
    if (!id) {
      return NextResponse.json({ error: "معرف السند غير صالح" }, { status: 400 })
    }
    const authorization = await authorizeStoredVoucher(request, id, "view")
    if (!authorization.ok) return authorization.response

    const rows = await sql`SELECT * FROM voucher_header_tbl WHERE id = ${id}`
    if (rows.length === 0) {
      return NextResponse.json({ error: "السند غير موجود" }, { status: 404 })
    }

    const details = await fetchDetails(id)
    const discountNoteCode = Number(rows[0]?.vch_type) === 4 ? await receiptDiscountNoteCode(id).catch(() => null) : null
    return NextResponse.json({ ...rows[0], ...details, discount_note_code: discountNoteCode })
  } catch (error) {
    console.error("Error fetching voucher:", error)
    return NextResponse.json({ error: "Failed to fetch voucher" }, { status: 500 })
  }
}

// حذف فعلي (مع أرشفة إلى جداول log) — متاح فقط لسند بحالة "فعال" (status=1). سند مُرحَّل
// يُلغى منطقياً عبر PUT بـ status=3 بدل هذا المسار (انظر archiveAndDeleteVoucher في _lib.ts).
async function deleteHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = Number((await params).id)
    if (!id) {
      return NextResponse.json({ error: "معرف السند غير صالح" }, { status: 400 })
    }
    const authorization = await authorizeStoredVoucher(request, id, "delete")
    if (!authorization.ok) return authorization.response

    await ensureReceiptDiscountSchema()
    return await withTenantTransaction(async () => {
      // الفحوص قبل أي كتابة: رفض الحذف لا يجوز أن يترك إشعار الخصم ملغى والسند باقياً
      const [voucher] = await sql`SELECT status FROM voucher_header_tbl WHERE id = ${id} FOR UPDATE`
      if (Number(voucher?.status) !== 1) return NextResponse.json({ error: "لا يمكن الحذف الفعلي إلا لسند بحالة فعال (غير معتمد)" }, { status: 400 })
      const chequeError = await validateNoChequeOperations(id)
      if (chequeError) return NextResponse.json({ error: chequeError }, { status: 409 })
      // إشعار الدائن الناتج عن خصم السند يُلغى قبل حذف السند (الربط يُحذف مع السند)
      await cancelReceiptDiscountNote(id)
      const result = await archiveAndDeleteVoucher(id)
      if (result.error) throw new Error(result.error)
      return NextResponse.json({ success: true })
    })
  } catch (error) {
    console.error("Error deleting voucher:", error)
    return NextResponse.json({ error: "Failed to delete voucher" }, { status: 500 })
  }
}

// يُستدعى عند ضغط زر الطباعة على سند مُرحَّل بالفعل — يسجّل printed=1 دون المرور بمسار PUT
// الرئيسي الذي يرفض أي تعديل على سند مُرحَّل (انظر markVoucherPrinted في _lib.ts).
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = Number((await params).id)
    if (!id) {
      return NextResponse.json({ error: "معرف السند غير صالح" }, { status: 400 })
    }
    const authorization = await authorizeStoredVoucher(request, id, "view")
    if (!authorization.ok) return authorization.response

    const result = await markVoucherPrinted(id)
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error marking voucher as printed:", error)
    return NextResponse.json({ error: "Failed to mark voucher as printed" }, { status: 500 })
  }
}

// أرشفة السندات (تقرير ارشفة السندات): نسخة قبل/بعد + نوع العملية والمستخدم
export const DELETE = withVoucherAudit(deleteHandler, { source: "voucher", kind: "delete" })
