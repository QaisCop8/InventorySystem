import { type NextRequest, NextResponse } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import {
  INTERNAL_VOUCHER,
  createAutoJournal,
  dateOnly,
  getBaseCurrencyId,
  getRateByDate,
  resolveJournalContext,
  round2,
} from "@/lib/auto-journals"
import { authorizeAutoJournal, autoJournalErrorResponse, ensureAutoJournalSchema, positiveIds } from "../_lib"
import { accountAccessError, deniedAccountIds } from "@/lib/account-access"
import { currencyDifferences, postCurrencyDifference } from "@/lib/currency-difference"

// قيود فرق عملة — الاحتساب في lib/currency-difference.ts (currencyDifferences)

async function resolveCurrency(currencyId: number) {
  const currency = (await sql`SELECT id, currency_code FROM currency WHERE id = ${currencyId}`)[0]
  return currency ? { id: Number(currency.id), code: String(currency.currency_code) } : null
}

export async function GET(request: NextRequest) {
  try {
    await ensureAutoJournalSchema()
    const authorization = await authorizeTransaction(request, "journal", "view")
    if (!authorization.ok) return authorization.response
    const params = new URL(request.url).searchParams
    const date = dateOnly(params.get("date"))
    const currency = await resolveCurrency(Number(params.get("currency_id") || 0))
    if (!currency) return NextResponse.json({ error: "اختر العملة" }, { status: 400 })
    if (currency.id === Number(await getBaseCurrencyId())) return NextResponse.json({ error: "لا يُحتسب فرق عملة لعملة الأساس" }, { status: 400 })
    const rate = Number(params.get("rate")) > 0 ? Number(params.get("rate")) : await getRateByDate(currency.id, date)
    if (!rate) return NextResponse.json({ error: "أدخل سعر الصرف — لا يوجد سعر مسجّل لهذه العملة بالتاريخ" }, { status: 400 })
    const baseCurrencyId = Number(await getBaseCurrencyId())
    const rows = await currencyDifferences(date, currency.id, currency.code, rate, baseCurrencyId, positiveIds(params.get("account_ids")), await deniedAccountIds(request))
    return NextResponse.json({ rate, rows })
  } catch (error) {
    return autoJournalErrorResponse(error, "تعذر احتساب فرق العملة")
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensureAutoJournalSchema()
    const body = await request.json()
    const date = dateOnly(body.vch_date)
    const rate = Number(body.rate)
    const differenceAccountId = Number(body.difference_account_id) || 0
    const accountIds = positiveIds(body.account_ids)
    const currency = await resolveCurrency(Number(body.currency_id) || 0)
    if (!currency) return NextResponse.json({ error: "اختر العملة" }, { status: 400 })
    const baseCurrencyId = Number(await getBaseCurrencyId()) || 0
    if (!baseCurrencyId || currency.id === baseCurrencyId) return NextResponse.json({ error: "لا يُحتسب فرق عملة لعملة الأساس" }, { status: 400 })
    if (!(rate > 0)) return NextResponse.json({ error: "سعر الصرف يجب أن يكون أكبر من صفر" }, { status: 400 })
    if (!differenceAccountId) return NextResponse.json({ error: "اختر حساب فرق العملة أولا" }, { status: 400 })
    if (!accountIds.length) return NextResponse.json({ error: "اختر حساباً واحداً على الأقل" }, { status: 400 })
    if (accountIds.includes(differenceAccountId)) return NextResponse.json({ error: "حساب فرق العملة لا يمكن أن يكون أحد الحسابات المُقيَّمة" }, { status: 400 })

    const authorization = await authorizeAutoJournal(request, body.branch_id)
    if (!authorization.ok) return authorization.response
    const note = String(body.note || "").trim() || "فرق عملة حساب"

    const accessError = await accountAccessError(request, [differenceAccountId, ...accountIds], authorization.branchId)
    if (accessError) return NextResponse.json({ error: accessError }, { status: 403 })

    const result = await postCurrencyDifference({ date, currency, rate, baseCurrencyId, differenceAccountId, accountIds, userId: authorization.userId, branchId: authorization.branchId, note })
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: 409 })
    return NextResponse.json(result)
  } catch (error) {
    return autoJournalErrorResponse(error, "تعذر إنشاء قيود فرق العملة")
  }
}
