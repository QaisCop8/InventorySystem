import { accountLimitsResponse } from "@/lib/account-limits"
import { validateAccountStops } from "@/lib/account-stops"
import { enforceVanCash } from "@/lib/van-car"
import { type NextRequest, NextResponse } from "next/server"
import { withVoucherAudit } from "@/lib/voucher-audit"
import sql, { withTenantTransaction } from "@/lib/database"
import {
  ensureTables,
  buildJournalRows,
  saveJournalRows,
  saveChequeRows,
  saveCardRows,
  saveNoteRows,
  fetchDetails,
  validateJournalAccountCurrencies,
  validateJournalCostCenters,
  validateChequeDuplicates,
  validateManualChequeEntry,
  validateChequeBankAccounts,
  validateChequeBookLeaves,
  validateChequesTotal,
  validateCheckAccount,
  consumeChequeBookLeaves,
  releaseChequeBookLeaves,
  buildVoucherCode,
  getVoucherNumberSettings,
  nextVoucherSequence,
  resolveVoucherBookName,
  validateReceiptParty,
  validateTextLengths,
  validateNoChequeOperations,
  validateOperatedCheques,
  RECEIPT_VCH_TYPE,
  PAYMENT_VCH_TYPE,
} from "./_lib"
import { authorizeTransaction, transactionFamilyForVoucherType } from "@/lib/transaction-permissions"
import { workingPeriodErrorMessage } from "@/lib/working-period"
import { queueAutoSms, voucherDocKey } from "@/lib/sms"
import { autoSettleReceipt } from "@/lib/invoice-settlements"
import { ensureReceiptDiscountSchema, syncReceiptDiscountNote, validateReceiptDiscount } from "@/lib/receipt-discount"

export async function GET(request: NextRequest) {
  try {
    await ensureTables()

    const { searchParams } = new URL(request.url)
    const vchType = Number(searchParams.get("vch_type") || 1)
    const family = transactionFamilyForVoucherType(vchType)
    if (!family) return NextResponse.json({ error: "نوع الحركة غير صالح" }, { status: 400 })
    const authorization = await authorizeTransaction(request, family, "view", searchParams.get("branch_id"))
    if (!authorization.ok) return authorization.response

    const rows = await sql`
      SELECT * FROM voucher_header_tbl
      WHERE vch_type = ${vchType} AND status != 3 AND branch_id = ANY(${authorization.branchIds}::int[])
      ORDER BY id DESC
    `

    // القائمة تعرض حقول رأس السند فقط؛ التفاصيل (حسابات/شيكات/بطاقات/ملاحظات) تُجلب عند فتح السند
    // (/api/receipts/[id]). جلبها هنا لكل سند كان 6 استعلامات × عدد السندات — دقيقة كاملة مع قاعدة بعيدة.
    return NextResponse.json(rows)
  } catch (error) {
    console.error("Error fetching vouchers:", error)
    return NextResponse.json({ error: "Failed to fetch vouchers" }, { status: 500 })
  }
}

async function postHandler(request: NextRequest) {
  try {
    await ensureTables()
    await ensureReceiptDiscountSchema()
    // رأس السند وقيده وشيكاته وبطاقاته وملاحظاته معاملة واحدة: فشل أي جزء لا يترك سنداً ناقصاً (رأس بلا قيد)
    let afterSave: (() => Promise<unknown>) | null = null
    const response = await withTenantTransaction(async () => {
    const data = await request.json()
    const family = transactionFamilyForVoucherType(Number(data.vch_type))
    if (!family) return NextResponse.json({ error: "نوع الحركة غير صالح" }, { status: 400 })
    // صندوق السيارة المقفل: نقدية سند مندوب/مستودع سيارة تذهب لصندوق السيارة دائماً (lib/van-car.ts)
    await enforceVanCash(data)
    const authorization = await authorizeTransaction(request, family, "create", data.branch_id)
    if (!authorization.ok) return authorization.response
    if (Number(data.status || 1) === 2) {
      const posting = await authorizeTransaction(request, family, "post", authorization.branchId)
      if (!posting.ok) return posting.response
    }

    const vchType = Number(data.vch_type)
    if (![RECEIPT_VCH_TYPE, PAYMENT_VCH_TYPE].includes(vchType) || !data.vch_code || !data.vch_date) {
      return NextResponse.json({ error: "بيانات السند غير مكتملة" }, { status: 400 })
    }
    if (!(Number(data.rate) > 0)) {
      return NextResponse.json({ error: "سعر الصرف يجب أن يكون أكبر من صفر" }, { status: 400 })
    }
    const contentError = Number(data.status) === 3 ? null : validateTextLengths(data)
    if (contentError) return NextResponse.json({ error: contentError }, { status: 400 })

    const cashAmount = Number(data.cash_amount || 0)
    const checkAmount = Number(data.check_amount || 0)
    const creditCardAmount = Number(data.credit_card_amount || 0)
    const amount = Number(data.amount || cashAmount + checkAmount + creditCardAmount)

    const journalRows = buildJournalRows({ ...data, amount }, vchType)
    if (journalRows.length < 2) {
      return NextResponse.json({ error: "يجب أن يحتوي السند على قيدين محاسبيين على الأقل (طرف مدين وطرف دائن)" }, { status: 400 })
    }
    const totalDebit = journalRows.filter((r) => r.credit_debit === 1).reduce((s, r) => s + r.amount, 0)
    const totalCredit = journalRows.filter((r) => r.credit_debit === 2).reduce((s, r) => s + r.amount, 0)
    if (Math.round((totalDebit - totalCredit) * 100) / 100 !== 0) {
      const format = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      return NextResponse.json({ error: `القيد غير متوازن: إجمالي المدين ${format(totalDebit)}، وإجمالي الدائن ${format(totalCredit)}. يجب أن يتساوى الطرفان قبل الاعتماد.` }, { status: 400 })
    }
    const currencyError = await validateJournalAccountCurrencies(journalRows, data.currency_id ? Number(data.currency_id) : null)
    if (currencyError) return NextResponse.json({ error: currencyError }, { status: 400 })
    const costCenterError = await validateJournalCostCenters(journalRows)
    if (costCenterError) return NextResponse.json({ error: costCenterError }, { status: 400 })
    const partyError = validateReceiptParty(data, vchType)
    if (partyError) return NextResponse.json({ error: partyError }, { status: 400 })
    const stopError = await validateAccountStops(journalRows.map((row: any) => row.account_id), vchType, data.vch_date)
    if (stopError) return NextResponse.json({ error: stopError }, { status: 400 })
    const checkAccountError = validateCheckAccount(checkAmount, data.check_account_id || null)
    if (checkAccountError) return NextResponse.json({ error: checkAccountError }, { status: 400 })
    const chequesTotalError = validateChequesTotal(checkAmount, data.cheques)
    if (chequesTotalError) return NextResponse.json({ error: chequesTotalError }, { status: 400 })
    const chequeDuplicateError = await validateChequeDuplicates(null, data.cheques)
    if (chequeDuplicateError) return NextResponse.json({ error: chequeDuplicateError }, { status: 400 })
    const chequeBankAccountError = await validateChequeBankAccounts(vchType, data.cheques)
    if (chequeBankAccountError) return NextResponse.json({ error: chequeBankAccountError }, { status: 400 })
    const manualChequeError = await validateManualChequeEntry(vchType, data.cheques)
    if (manualChequeError) return NextResponse.json({ error: manualChequeError }, { status: 400 })
    const chequeLeavesError = await validateChequeBookLeaves(null, data.cheques)
    if (chequeLeavesError) return NextResponse.json({ error: chequeLeavesError }, { status: 400 })
    const limitResponse = await accountLimitsResponse({ request, rows: journalRows, userId: authorization.userId, branchId: authorization.branchId })
    if (limitResponse) return limitResponse

    // خصم سند القبض ⇐ إشعار دائن (lib/receipt-discount.ts)
    const discountError = await validateReceiptDiscount(request, data, authorization.branchId, amount)
    if (discountError) return NextResponse.json({ error: discountError.error }, { status: discountError.status })

    const status = Number(data.status || 1)
    const numberSettings = await getVoucherNumberSettings(request.url, vchType)
    const bookId = data.vch_book_id ? Number(data.vch_book_id) : null
    const bookName = await resolveVoucherBookName(bookId, authorization.branchId)
    const generateNextCode = async () => {
      const codePrefix = `${numberSettings.prefix}${bookName}`
      const sequence = await nextVoucherSequence(vchType, codePrefix, numberSettings.startNumber)
      return buildVoucherCode(numberSettings.prefix, bookName, sequence)
    }
    let voucherCode = String(data.vch_code).trim()
    let result: any[] = []
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const existing = await sql`
        SELECT id FROM voucher_header_tbl WHERE vch_type = ${vchType} AND vch_code = ${voucherCode}
      `
      if (existing.length > 0) voucherCode = await generateNextCode()
      // ON CONFLICT بدل التقاط الخطأ 23505: الخطأ داخل المعاملة يُفسدها كلها
      result = await sql`
          INSERT INTO voucher_header_tbl (
            vch_type, vch_code, vch_date, vch_book_id, branch_id, currency_id, rate,
            account_id, customer_name, to_account_id,
            amount, payment_classification_id, salesman_id, manual_voucher, manual_date, note, status, vch_status, is_printed,
            insert_user
          ) VALUES (
            ${vchType}, ${voucherCode}, ${data.vch_date}, ${bookId}, ${authorization.branchId}, ${data.currency_id || null}, ${Number(data.rate || 1)},
            ${data.account_id || null}, ${data.customer_name || ""}, ${data.to_account_id || null},
            ${amount}, ${data.payment_classification_id || null}, ${data.salesman_id || null}, ${data.manual_voucher || ""}, ${data.manual_date || null}, ${data.note || ""}, ${status}, ${status === 2 ? 2 : 1}, ${Number(data.is_printed || 0)},
            ${data.insert_user || null}
          )
          ON CONFLICT DO NOTHING
          RETURNING *
        `
      if (result.length) break
      voucherCode = await generateNextCode()
    }
    if (!result.length) return NextResponse.json({ error: "تعذر توليد رقم سند متاح من دفتر السندات" }, { status: 409 })

    const voucher = result[0]
    await saveJournalRows(voucher.id, journalRows)
    await saveChequeRows(voucher.id, data.cheques, {
      vchType,
      currencyId: data.currency_id || null,
      rate: Number(data.rate || 1),
      vchDate: data.vch_date,
      checkAccountId: data.check_account_id || null,
    })
    await saveCardRows(voucher.id, data.cards, data.currency_id || null)
    await saveNoteRows(voucher.id, data.notes)
    await consumeChequeBookLeaves(voucher.id, data.vch_date, data.cheques)

    const discountNoteCode = await syncReceiptDiscountNote(request, voucher, data, Number(authorization.userId) || null)
    // بعد اكتمال الحفظ: رسالة SMS تلقائية إن فُعّلت لنوعه (lib/sms.ts)، وتسديد الفواتير الآلي حسب الإعداد (سند قبض معتمد فقط)
    afterSave = async () => {
      await queueAutoSms(voucherDocKey(vchType), Number(voucher.id), String(authorization.userId))
      if (status === 2) await autoSettleReceipt(Number(voucher.id), Number(authorization.userId) || 0)
    }
    const details = await fetchDetails(voucher.id)
    return NextResponse.json({ ...voucher, ...details, receipt_discount: Number(data.receipt_discount || 0) || null, discount_note_code: discountNoteCode }, { status: 201 })
    })
    if (afterSave) await (afterSave as () => Promise<unknown>)()
    return response
  } catch (error) {
    console.error("Error creating voucher:", error)
    return NextResponse.json({ error: workingPeriodErrorMessage(error) || "Failed to create voucher" }, { status: workingPeriodErrorMessage(error) ? 400 : 500 })
  }
}

async function putHandler(request: NextRequest) {
  try {
    await ensureTables()
    await ensureReceiptDiscountSchema()
    let afterSave: (() => Promise<unknown>) | null = null
    const response = await withTenantTransaction(async () => {
    const data = await request.json()
    const family = transactionFamilyForVoucherType(Number(data.vch_type))
    if (!family) return NextResponse.json({ error: "نوع الحركة غير صالح" }, { status: 400 })
    // صندوق السيارة المقفل: نقدية سند مندوب/مستودع سيارة تذهب لصندوق السيارة دائماً (lib/van-car.ts)
    await enforceVanCash(data)
    const action = Number(data.status) === 3 ? "delete" : "update"
    const authorization = await authorizeTransaction(request, family, action, data.branch_id)
    if (!authorization.ok) return authorization.response
    if (Number(data.status) === 2) {
      const posting = await authorizeTransaction(request, family, "post", authorization.branchId)
      if (!posting.ok) return posting.response
    }

    if (!data.id) {
      return NextResponse.json({ error: "معرف السند مطلوب" }, { status: 400 })
    }

    const vchType = Number(data.vch_type)
    if (![RECEIPT_VCH_TYPE, PAYMENT_VCH_TYPE].includes(vchType) || !data.vch_code || !data.vch_date) {
      return NextResponse.json({ error: "بيانات السند غير مكتملة" }, { status: 400 })
    }
    if (!(Number(data.rate) > 0)) {
      return NextResponse.json({ error: "سعر الصرف يجب أن يكون أكبر من صفر" }, { status: 400 })
    }
    const contentError = Number(data.status) === 3 ? null : validateTextLengths(data)
    if (contentError) return NextResponse.json({ error: contentError }, { status: 400 })

    const duplicate = await sql`
      SELECT id FROM voucher_header_tbl WHERE vch_type = ${vchType} AND vch_code = ${data.vch_code} AND id != ${data.id}
    `
    if (duplicate.length > 0) {
      return NextResponse.json({ error: "رقم السند مستخدم مسبقاً" }, { status: 400 })
    }

    const cashAmount = Number(data.cash_amount || 0)
    const checkAmount = Number(data.check_amount || 0)
    const creditCardAmount = Number(data.credit_card_amount || 0)
    const amount = Number(data.amount || cashAmount + checkAmount + creditCardAmount)
    const status = Number(data.status ?? 1)
    if (status !== 3) {
      const discountError = await validateReceiptDiscount(request, data, authorization.branchId, amount)
      if (discountError) return NextResponse.json({ error: discountError.error }, { status: discountError.status })
    }

    // سند مُرحَّل (status=2) مقفل: التعديل العادي عليه ممنوع من الواجهة، ونمنعه هنا أيضاً كخط
    // دفاع ثانٍ — الاستثناء الوحيد هو إلغاؤه منطقياً (status=3) عبر تأكيد الحذف.
    const [current] = await sql`SELECT status, vch_type, branch_id FROM voucher_header_tbl WHERE id = ${data.id} FOR UPDATE`
    if (!current || Number(current.vch_type) !== vchType) return NextResponse.json({ error: "السند غير موجود" }, { status: 404 })
    if (Number(current.status) === 3) return NextResponse.json({ error: "السند ملغى ولا يمكن تعديله" }, { status: 400 })
    if (Number(current.status) === 2 && status !== 3) {
      return NextResponse.json({ error: "السند معتمد ولا يمكن تعديله" }, { status: 400 })
    }
    // نقل السند لفرع آخر يحتاج الصلاحية على فرعه الحالي أيضاً
    if (current.branch_id != null && Number(current.branch_id) !== authorization.branchId) {
      const stored = await authorizeTransaction(request, family, action, current.branch_id)
      if (!stored.ok) return stored.response
    }
    const operationsError = status === 3 ? await validateNoChequeOperations(Number(data.id)) : await validateOperatedCheques(Number(data.id), data)
    if (operationsError) return NextResponse.json({ error: operationsError }, { status: 409 })

    // Soft-deletes (status=3) skip the balance requirement — the record is being retired, not posted.
    let journalRows: any[] = []
    if (status !== 3) {
      journalRows = buildJournalRows({ ...data, amount }, vchType)
      if (journalRows.length < 2) {
        return NextResponse.json({ error: "يجب أن يحتوي السند على قيدين محاسبيين على الأقل (طرف مدين وطرف دائن)" }, { status: 400 })
      }
      const totalDebit = journalRows.filter((r) => r.credit_debit === 1).reduce((s, r) => s + r.amount, 0)
      const totalCredit = journalRows.filter((r) => r.credit_debit === 2).reduce((s, r) => s + r.amount, 0)
      if (Math.round((totalDebit - totalCredit) * 100) / 100 !== 0) {
        const format = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        return NextResponse.json({ error: `القيد غير متوازن: إجمالي المدين ${format(totalDebit)}، وإجمالي الدائن ${format(totalCredit)}. يجب أن يتساوى الطرفان قبل الاعتماد.` }, { status: 400 })
      }
      const currencyError = await validateJournalAccountCurrencies(journalRows, data.currency_id ? Number(data.currency_id) : null)
      if (currencyError) return NextResponse.json({ error: currencyError }, { status: 400 })
      const costCenterError = await validateJournalCostCenters(journalRows)
      if (costCenterError) return NextResponse.json({ error: costCenterError }, { status: 400 })
      const partyError = validateReceiptParty(data, vchType)
      if (partyError) return NextResponse.json({ error: partyError }, { status: 400 })
      const stopError = await validateAccountStops(journalRows.map((row: any) => row.account_id), vchType, data.vch_date)
      if (stopError) return NextResponse.json({ error: stopError }, { status: 400 })
      const checkAccountError = validateCheckAccount(checkAmount, data.check_account_id || null)
      if (checkAccountError) return NextResponse.json({ error: checkAccountError }, { status: 400 })
      const chequesTotalError = validateChequesTotal(checkAmount, data.cheques)
      if (chequesTotalError) return NextResponse.json({ error: chequesTotalError }, { status: 400 })
      const chequeDuplicateError = await validateChequeDuplicates(data.id, data.cheques)
      if (chequeDuplicateError) return NextResponse.json({ error: chequeDuplicateError }, { status: 400 })
      const chequeBankAccountError = await validateChequeBankAccounts(vchType, data.cheques)
      if (chequeBankAccountError) return NextResponse.json({ error: chequeBankAccountError }, { status: 400 })
      const manualChequeError = await validateManualChequeEntry(vchType, data.cheques)
      if (manualChequeError) return NextResponse.json({ error: manualChequeError }, { status: 400 })
      const chequeLeavesError = await validateChequeBookLeaves(data.id, data.cheques)
      if (chequeLeavesError) return NextResponse.json({ error: chequeLeavesError }, { status: 400 })
      const limitResponse = await accountLimitsResponse({ request, rows: journalRows, excludeVoucherId: Number(data.id), userId: authorization.userId, branchId: authorization.branchId })
      if (limitResponse) return limitResponse
    }

    const result = await sql`
      UPDATE voucher_header_tbl
      SET
        vch_code = ${data.vch_code},
        vch_date = ${data.vch_date},
        vch_book_id = ${data.vch_book_id || null},
        branch_id = ${authorization.branchId},
        currency_id = ${data.currency_id || null},
        rate = ${Number(data.rate || 1)},
        account_id = ${data.account_id || null},
        customer_name = ${data.customer_name || ""},
        to_account_id = ${data.to_account_id || null},
        amount = ${amount},
        payment_classification_id = ${data.payment_classification_id || null},
        salesman_id = ${data.salesman_id || null},
        manual_voucher = ${data.manual_voucher || ""},
        manual_date = ${data.manual_date || null},
        note = ${data.note || ""},
        status = ${status},
        vch_status = ${status === 2 ? 2 : 1},
        is_printed = ${Number(data.is_printed || 0)},
        last_update_date = CURRENT_TIMESTAMP
      WHERE id = ${data.id}
      RETURNING *
    `

    if (result.length === 0) {
      return NextResponse.json({ error: "السند غير موجود" }, { status: 404 })
    }

    const voucher = result[0]
    if (status !== 3) {
      await saveJournalRows(voucher.id, journalRows)
      await saveChequeRows(voucher.id, data.cheques, {
        vchType,
        currencyId: data.currency_id || null,
        rate: Number(data.rate || 1),
        vchDate: data.vch_date,
        checkAccountId: data.check_account_id || null,
      })
      await saveCardRows(voucher.id, data.cards, data.currency_id || null)
      await saveNoteRows(voucher.id, data.notes)
      await consumeChequeBookLeaves(voucher.id, data.vch_date, data.cheques)
    } else {
      // إلغاء منطقي — تحرير أي أوراق شيكات كانت محجوزة لهذا السند.
      await releaseChequeBookLeaves(voucher.id)
    }
    const discountNoteCode = await syncReceiptDiscountNote(request, voucher, data, Number(authorization.userId) || null)
    if (status === 2) afterSave = () => autoSettleReceipt(Number(voucher.id), Number(authorization.userId) || 0)

    const details = await fetchDetails(voucher.id)
    return NextResponse.json({ ...voucher, ...details, receipt_discount: status === 3 ? null : Number(data.receipt_discount || 0) || null, discount_note_code: discountNoteCode })
    })
    if (afterSave) await (afterSave as () => Promise<unknown>)()
    return response
  } catch (error) {
    console.error("Error updating voucher:", error)
    return NextResponse.json({ error: workingPeriodErrorMessage(error) || "Failed to update voucher" }, { status: workingPeriodErrorMessage(error) ? 400 : 500 })
  }
}

// أرشفة السندات (تقرير ارشفة السندات): نسخة قبل/بعد + نوع العملية والمستخدم
export const POST = withVoucherAudit(postHandler, { source: "voucher", kind: "save" })
export const PUT = withVoucherAudit(putHandler, { source: "voucher", kind: "save" })
