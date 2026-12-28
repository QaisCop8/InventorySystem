import { accountLimitsResponse } from "@/lib/account-limits"
import { validateAccountStops } from "@/lib/account-stops"
import { unlinkPayrollJournal } from "./_lib"
import { withVoucherAudit } from "@/lib/voucher-audit"
import { releaseAutoJournal } from "@/lib/auto-journals"
import { FIXED_ASSET_INTERNAL_VOUCHER } from "@/lib/fixed-assets/schema"
import { type NextRequest, NextResponse } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import {
  ensureTables,
  JOURNAL_VCH_TYPE,
  JOURNAL_TYPE_COUNTER_ACCOUNT,
  buildJournalRows,
  saveJournalRows,
  saveNoteRows,
  fetchDetails,
  validateJournalAccountCurrencies,
  validateJournalCostCenters,
  validateJournalLines,
  validateTextLengths,
  type JournalRow,
  getVoucherNumberSettings,
  buildVoucherCode,
  nextVoucherSequence,
  resolveVoucherBookName,
} from "./_lib"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { rollbackChequeOperationsForVoucher } from "@/app/api/cheques/_lib"
import { workingPeriodErrorMessage } from "@/lib/working-period"

export async function GET(request: NextRequest) {
  try {
    await ensureTables()
    const searchParams = new URL(request.url).searchParams
    const authorization = await authorizeTransaction(request, "journal", "view", searchParams.get("branch_id"))
    if (!authorization.ok) return authorization.response

    const rows = await sql`
      SELECT vh.*,
        COALESCE((
          SELECT json_agg(json_build_object(
            'id',vjd.id,'account_id',vjd.account_id,'account_code',acc.code,'account_name',acc.name,
            'credit_debit',vjd.credit_debit,'amount',vjd.amount,'note',vjd.note,
            'cost_centers',COALESCE((
              SELECT json_agg(json_build_object(
                'cost_center_id',vc.cost_center_id,'cost_center_type_id',cc.cost_type_id,'cost_center_name',cc.name
              ) ORDER BY vc.id)
              FROM voucher_costcenter_tbl vc
              LEFT JOIN cost_centers cc ON cc.id=vc.cost_center_id
              WHERE vc.voucher_journal_id=vjd.id
            ),'[]'::json)
          ) ORDER BY vjd.order_no,vjd.id)
          FROM voucher_journal_detail_tbl vjd
          LEFT JOIN account_tbl acc ON acc.id=vjd.account_id
          WHERE vjd.voucher_id=vh.id AND vjd.journal_type_id=${JOURNAL_TYPE_COUNTER_ACCOUNT}
        ),'[]'::json) journal
      FROM voucher_header_tbl vh
      WHERE vh.vch_type = ${JOURNAL_VCH_TYPE} AND vh.status != 3 AND vh.branch_id = ANY(${authorization.branchIds}::int[])
      ORDER BY vh.id DESC
    `

    return NextResponse.json(rows)
  } catch (error) {
    console.error("Error fetching journal vouchers:", error)
    return NextResponse.json({ error: "Failed to fetch journal vouchers" }, { status: 500 })
  }
}

const validateBalance = (journalRows: JournalRow[]): string | null => {
  if (journalRows.length < 2) return "يجب أن يحتوي السند على قيدين محاسبيين على الأقل (طرف مدين وطرف دائن)"
  const totalDebit = journalRows.filter((r) => r.credit_debit === 1).reduce((s, r) => s + r.amount, 0)
  const totalCredit = journalRows.filter((r) => r.credit_debit === 2).reduce((s, r) => s + r.amount, 0)
  if (Math.round((totalDebit - totalCredit) * 100) / 100 !== 0) {
    const format = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    return `القيد غير متوازن: إجمالي المدين ${format(totalDebit)}، وإجمالي الدائن ${format(totalCredit)}. يجب أن يتساوى الطرفان قبل الاعتماد.`
  }
  return null
}

async function postHandler(request: NextRequest) {
  try {
    await ensureTables()
    // الرأس والأسطر والملاحظات معاملة واحدة: فشل أي جزء لا يترك قيداً بلا أسطر
    return await withTenantTransaction(async () => {
    const data = await request.json()
    const authorization = await authorizeTransaction(request, "journal", "create", data.branch_id)
    if (!authorization.ok) return authorization.response
    if (Number(data.status || 1) === 2) {
      const posting = await authorizeTransaction(request, "journal", "post", authorization.branchId)
      if (!posting.ok) return posting.response
    }

    if (!data.vch_code || !data.vch_date) {
      return NextResponse.json({ error: "بيانات السند غير مكتملة" }, { status: 400 })
    }
    if (!(Number(data.rate) > 0)) {
      return NextResponse.json({ error: "سعر الصرف يجب أن يكون أكبر من صفر" }, { status: 400 })
    }

    const contentError = validateJournalLines(data.journal) || validateTextLengths(data)
    if (contentError) return NextResponse.json({ error: contentError }, { status: 400 })
    const journalRows = buildJournalRows(data)
    const balanceError = validateBalance(journalRows)
    if (balanceError) return NextResponse.json({ error: balanceError }, { status: 400 })
    const currencyError = await validateJournalAccountCurrencies(journalRows, data.currency_id ? Number(data.currency_id) : null)
    if (currencyError) return NextResponse.json({ error: currencyError }, { status: 400 })
    const costCenterError = await validateJournalCostCenters(journalRows)
    if (costCenterError) return NextResponse.json({ error: costCenterError }, { status: 400 })
    const stopError = await validateAccountStops(journalRows.map((row: any) => row.account_id), JOURNAL_VCH_TYPE, data.vch_date)
    if (stopError) return NextResponse.json({ error: stopError }, { status: 400 })
    const limitResponse = await accountLimitsResponse({ request, rows: journalRows, userId: authorization.userId, branchId: authorization.branchId })
    if (limitResponse) return limitResponse
    const amount = journalRows.filter((r) => r.credit_debit === 1).reduce((s, r) => s + r.amount, 0)

    const insertStatus = Number(data.status || 1)
    const settings = await getVoucherNumberSettings(request.url)
    const bookName = await resolveVoucherBookName(Number(data.vch_book_id) || null, authorization.branchId)
    const generateNextCode = async () => buildVoucherCode(settings.prefix, bookName, await nextVoucherSequence(`${settings.prefix}${bookName}`, settings.startNumber))
    let voucherCode = String(data.vch_code).trim()
    let result: any[] = []
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const existing = await sql`SELECT id FROM voucher_header_tbl WHERE vch_type = ${JOURNAL_VCH_TYPE} AND vch_code = ${voucherCode}`
      if (existing.length > 0) voucherCode = await generateNextCode()
      // ON CONFLICT بدل التقاط الخطأ 23505: الخطأ داخل المعاملة يُفسدها كلها
      result = await sql`
      INSERT INTO voucher_header_tbl (
        vch_type, vch_code, vch_date, vch_book_id, branch_id, currency_id, rate,
        amount, payment_classification_id, salesman_id, manual_voucher, manual_date, note, status, vch_status, is_printed,
        insert_user
      ) VALUES (
        ${JOURNAL_VCH_TYPE}, ${voucherCode}, ${data.vch_date}, ${data.vch_book_id || null}, ${authorization.branchId}, ${data.currency_id || null}, ${Number(data.rate || 1)},
        ${amount}, ${data.payment_classification_id || null}, ${data.salesman_id || null}, ${data.manual_voucher || ""}, ${data.manual_date || null}, ${data.note || ""}, ${insertStatus}, ${insertStatus === 2 ? 2 : 1}, ${Number(data.is_printed || 0)},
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
    await saveNoteRows(voucher.id, data.notes)

    const details = await fetchDetails(voucher.id)
    return NextResponse.json({ ...voucher, ...details }, { status: 201 })
    })
  } catch (error) {
    console.error("Error creating journal voucher:", error)
    return NextResponse.json({ error: workingPeriodErrorMessage(error) || "Failed to create journal voucher" }, { status: workingPeriodErrorMessage(error) ? 400 : 500 })
  }
}

async function putHandler(request: NextRequest) {
  try {
    await ensureTables()
    return await withTenantTransaction(async () => {
    const data = await request.json()
    const action = Number(data.status) === 3 ? "delete" : "update"
    const authorization = await authorizeTransaction(request, "journal", action, data.branch_id)
    if (!authorization.ok) return authorization.response
    if (Number(data.status) === 2) {
      const posting = await authorizeTransaction(request, "journal", "post", authorization.branchId)
      if (!posting.ok) return posting.response
    }

    if (!data.id) return NextResponse.json({ error: "معرف السند مطلوب" }, { status: 400 })
    if (!data.vch_code || !data.vch_date) {
      return NextResponse.json({ error: "بيانات السند غير مكتملة" }, { status: 400 })
    }
    if (!(Number(data.rate) > 0)) {
      return NextResponse.json({ error: "سعر الصرف يجب أن يكون أكبر من صفر" }, { status: 400 })
    }

    const duplicate = await sql`
      SELECT id FROM voucher_header_tbl WHERE vch_type = ${JOURNAL_VCH_TYPE} AND vch_code = ${data.vch_code} AND id != ${data.id}
    `
    if (duplicate.length > 0) {
      return NextResponse.json({ error: "رقم السند مستخدم مسبقاً" }, { status: 400 })
    }

    const status = Number(data.status ?? 1)

    // سند مُرحَّل (status=2) مقفل: التعديل العادي عليه ممنوع من الواجهة، ونمنعه هنا أيضاً كخط
    // دفاع ثانٍ — الاستثناء الوحيد هو إلغاؤه منطقياً (status=3) عبر تأكيد الحذف.
    const currentRows = await sql`SELECT status, vch_type, branch_id, internal_voucher_id FROM voucher_header_tbl WHERE id = ${data.id} FOR UPDATE`
    if (!currentRows.length || Number(currentRows[0].vch_type) !== JOURNAL_VCH_TYPE) return NextResponse.json({ error: "السند غير موجود" }, { status: 404 })
    if (Number(currentRows[0].status) === 3) return NextResponse.json({ error: "السند ملغى ولا يمكن تعديله" }, { status: 400 })
    // نقل السند لفرع آخر يحتاج الصلاحية على فرعه الحالي أيضاً
    if (currentRows[0].branch_id != null && Number(currentRows[0].branch_id) !== authorization.branchId) {
      const stored = await authorizeTransaction(request, "journal", action, currentRows[0].branch_id)
      if (!stored.ok) return stored.response
    }
    if (currentRows.length > 0 && Number(currentRows[0].status) === 2 && status !== 3) {
      return NextResponse.json({ error: "السند معتمد ولا يمكن تعديله" }, { status: 400 })
    }
    if (currentRows.length > 0 && Number(currentRows[0].internal_voucher_id) === FIXED_ASSET_INTERNAL_VOUCHER) {
      return NextResponse.json({ error: "هذا القيد صادر من نظام الأصول الثابتة — يُعكس من شاشة الأصول (عكس الإهلاك أو العملية) وليس من سند القيد" }, { status: 409 })
    }

    // A cheque-operation journal may only be cancelled while it is still the latest operation
    // on every related cheque. Once validated, restore each cheque to the status held before it.
    if (status === 3 && currentRows.length > 0 && Number(currentRows[0].status) !== 3) {
      const chequeRollback = await rollbackChequeOperationsForVoucher(Number(data.id))
      if (chequeRollback.error) return NextResponse.json({ error:chequeRollback.error },{status:409})
    }

    // الحذف الناعم (status=3) يتخطى شرط توازن القيد — السند يُلغى وليس يُرحَّل.
    let journalRows: JournalRow[] = []
    let amount = Number(data.amount || 0)
    if (status !== 3) {
      const contentError = validateJournalLines(data.journal) || validateTextLengths(data)
      if (contentError) return NextResponse.json({ error: contentError }, { status: 400 })
      journalRows = buildJournalRows(data)
      const balanceError = validateBalance(journalRows)
      if (balanceError) return NextResponse.json({ error: balanceError }, { status: 400 })
      const currencyError = await validateJournalAccountCurrencies(journalRows, data.currency_id ? Number(data.currency_id) : null)
      if (currencyError) return NextResponse.json({ error: currencyError }, { status: 400 })
      const costCenterError = await validateJournalCostCenters(journalRows)
      if (costCenterError) return NextResponse.json({ error: costCenterError }, { status: 400 })
      const stopError = await validateAccountStops(journalRows.map((row: any) => row.account_id), JOURNAL_VCH_TYPE, data.vch_date)
      if (stopError) return NextResponse.json({ error: stopError }, { status: 400 })
      const limitResponse = await accountLimitsResponse({ request, rows: journalRows, excludeVoucherId: Number(data.id), userId: authorization.userId, branchId: authorization.branchId })
      if (limitResponse) return limitResponse
      amount = journalRows.filter((r) => r.credit_debit === 1).reduce((s, r) => s + r.amount, 0)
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

    if (result.length === 0) return NextResponse.json({ error: "السند غير موجود" }, { status: 404 })

    const voucher = result[0]
    if (status !== 3) {
      await saveJournalRows(voucher.id, journalRows)
      await saveNoteRows(voucher.id, data.notes)
    } else {
      await unlinkPayrollJournal(voucher.id)
      await releaseAutoJournal(Number(voucher.id))
    }

    const details = await fetchDetails(voucher.id)
    return NextResponse.json({ ...voucher, ...details })
    })
  } catch (error) {
    console.error("Error updating journal voucher:", error)
    return NextResponse.json({ error: workingPeriodErrorMessage(error) || "Failed to update journal voucher" }, { status: workingPeriodErrorMessage(error) ? 400 : 500 })
  }
}

// أرشفة السندات (تقرير ارشفة السندات): نسخة قبل/بعد + نوع العملية والمستخدم
export const POST = withVoucherAudit(postHandler, { source: "voucher", kind: "save" })
export const PUT = withVoucherAudit(putHandler, { source: "voucher", kind: "save" })
