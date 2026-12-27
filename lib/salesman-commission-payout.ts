import { NextRequest } from "next/server"
import sql from "@/lib/database"
import { POST as createReceipt } from "@/app/api/receipts/route"
import { PAYMENT_VCH_TYPE, buildVoucherCode, getVoucherNumberSettings, nextVoucherSequence, resolveVoucherBookName } from "@/app/api/receipts/_lib"
import { getRateByDate } from "@/lib/auto-journals"
import { validateLeafAccounts } from "@/lib/leaf-accounts"
import { CommissionError, paySalesman, validDate, type BranchCheck } from "@/lib/salesman-commission-service"

// صرف العمولة ينشئ سند صرف جديداً معتمداً: من حساب الصندوق/البنك (دائن) الى حساب المندوب (مدين)، ثم يُوزَّع مبلغه على
// أقدم العمولات. يُستدعى داخل معاملة: فشل السند أو التوزيع يلغي الاثنين معاً. صلاحية «سند صرف» تُفحص داخل حفظ السند نفسه.
// إلغاء السند من شاشته يعيد العمولة مستحقة تلقائياً (LIVE_PAYMENTS في salesman-commission-service.ts).

type Row = Record<string, any>
const id = (value: unknown) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0)

/** حساب المندوب: المحدد في بطاقته، وإلا حساب فعّال غير رئيسي بنفس اسمه (اقتراح يؤكده المستخدم) */
export async function payoutAccount(salesmanId: number) {
  const [row] = await sql`SELECT a.id, a.code, a.name, (a.id = s.account_id) AS saved FROM salesmen s
    JOIN account_tbl a ON COALESCE(a.status, 1) <> 3 AND (a.id = s.account_id OR (s.account_id IS NULL AND TRIM(a.name) = TRIM(s.name)))
    WHERE s.id = ${salesmanId} ORDER BY a.id LIMIT 1` as Row[]
  if (!row || (!row.saved && await validateLeafAccounts([row.id]))) return null
  return row
}

export async function payCommission(request: NextRequest, data: Row, userId: number, check: BranchCheck) {
  const salesmanId = id(data.salesman_id), branchId = id(data.branch_id), currencyId = id(data.currency_id)
  const cashAccountId = id(data.cash_account_id), accountId = id(data.account_id)
  const amount = Math.round((Number(data.amount) || 0) * 100) / 100, date = String(data.vch_date || "")
  if (!salesmanId || !branchId || !currencyId) throw new CommissionError("حدد المندوب والفرع والعملة")
  if (!cashAccountId) throw new CommissionError("اختر حساب الصندوق أو البنك")
  if (!accountId) throw new CommissionError("اختر حساب المندوب")
  if (accountId === cashAccountId) throw new CommissionError("حساب المندوب يجب أن يختلف عن حساب الصندوق")
  if (!(amount > 0)) throw new CommissionError("المبلغ يجب أن يكون أكبر من صفر")
  if (!validDate(date)) throw new CommissionError("تاريخ السند غير صالح")
  await check(branchId)
  const [salesman] = await sql`SELECT id, name, account_id FROM salesmen WHERE id = ${salesmanId}` as Row[]
  if (!salesman) throw new CommissionError("المندوب غير موجود", 404)
  const parentError = await validateLeafAccounts([cashAccountId, accountId])
  if (parentError) throw new CommissionError(parentError)
  const [book] = await sql`SELECT p.vch_book_id FROM voucher_book_user_permissions_tbl p JOIN user_settings u ON u.id = p.user_id
    WHERE u.user_id::text = ${String(userId)} AND p.voucher_type_id = ${PAYMENT_VCH_TYPE}
    ORDER BY CASE WHEN p.is_default = 1 THEN 0 ELSE 1 END, p.vch_book_id LIMIT 1` as Row[]
  const bookId = id(book?.vch_book_id)
  if (!bookId) throw new CommissionError("يجب تعيين دفتر سندات صرف للمستخدم")
  const rate = await getRateByDate(currencyId, date)
  if (!rate) throw new CommissionError("لا يوجد سعر صرف لعملة العمولة بتاريخ السند")

  const settings = await getVoucherNumberSettings(request.url, PAYMENT_VCH_TYPE)
  const bookName = await resolveVoucherBookName(bookId, branchId)
  const sequence = await nextVoucherSequence(PAYMENT_VCH_TYPE, `${settings.prefix}${bookName}`, settings.startNumber)
  // بلا salesman_id: وجوده لمندوب سيارة يحوّل النقدية إجبارياً لصندوق السيارة (enforceVanCash)
  const response = await createReceipt(new NextRequest(new URL("/api/receipts", request.url), {
    method: "POST", headers: request.headers,
    body: JSON.stringify({
      vch_type: PAYMENT_VCH_TYPE, vch_code: buildVoucherCode(settings.prefix, bookName, sequence), vch_book_id: bookId, vch_date: date, branch_id: branchId,
      currency_id: currencyId, rate, account_id: accountId, to_account_id: accountId, customer_name: salesman.name,
      amount, cash_amount: amount, cash_account_id: cashAccountId, status: 2, insert_user: userId || null,
      note: String(data.note || "").trim().slice(0, 480) || `صرف عمولة المندوب ${salesman.name}`,
    }),
  }))
  const voucher = await response.json().catch(() => ({}))
  if (!response.ok) throw new CommissionError(String(voucher?.error || "تعذر إنشاء سند الصرف"), response.status)
  const result = await paySalesman({ salesman_id: salesmanId, branch_id: branchId, currency_id: currencyId, amount, payment_voucher_id: voucher.id, payment_date: date }, userId, check)
  if (!salesman.account_id) await sql`UPDATE salesmen SET account_id = ${accountId}, updated_at = NOW() WHERE id = ${salesmanId}`
  return { ...result, voucher_id: Number(voucher.id), voucher_code: String(voucher.vch_code || "") }
}
