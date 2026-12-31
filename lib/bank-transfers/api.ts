import { NextResponse, type NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { AutoJournalError, round2, type AutoJournalLine } from "@/lib/auto-journals"
import { accountAccessError } from "@/lib/account-access"
import { accountLimitsResponse } from "@/lib/account-limits"
import { authorizeTransaction, type TransactionAction, type TransactionFamily } from "@/lib/transaction-permissions"
import { workingPeriodErrorMessage } from "@/lib/working-period"
import { ensureAutoJournalSchema } from "@/app/api/auto-journals/_lib"
import { BankTransferError, ensureBankTransferTables, type ActionContext } from "./service"

export type TransferAuth = { userId: string; branchId: number; branchIds: number[] }

/** رد جاهز (حد حساب أو صلاحية) يُلغي المعاملة ويُعاد كما هو */
class ResponseError extends Error { constructor(readonly response: NextResponse) { super("response") } }

export async function handleTransfers<T>(request: NextRequest, family: TransactionFamily, action: TransactionAction, run: (auth: TransferAuth) => Promise<T>, options: { branch?: () => Promise<unknown>; fallback?: string } = {}) {
  try {
    await ensureAutoJournalSchema()
    await ensureBankTransferTables()
    return await withTenantTransaction(async () => {
      const auth = await authorizeTransaction(request, family, action, options.branch ? await options.branch() : action === "view" || action === "access" ? null : undefined)
      if (!auth.ok) throw new ResponseError(auth.response)
      // الاعتماد والتأكيد والارتجاع تكتب قيوداً معتمدة: تلزم صلاحيتا إدخال واعتماد سند القيد
      if (action === "post") for (const step of ["create", "post"] as const) {
        const journal = await authorizeTransaction(request, "journal", step, auth.branchId)
        if (!journal.ok) throw new ResponseError(journal.response)
      }
      return NextResponse.json(await run({ userId: auth.userId, branchId: auth.branchId, branchIds: auth.branchIds }))
    })
  } catch (error) {
    if (error instanceof ResponseError) return error.response
    if (error instanceof BankTransferError || error instanceof AutoJournalError) return NextResponse.json({ error: error.message }, { status: 400 })
    const period = workingPeriodErrorMessage(error)
    if (period) return NextResponse.json({ error: period }, { status: 400 })
    console.error("bank transfers", error)
    return NextResponse.json({ error: options.fallback ?? "تعذر تنفيذ العملية" }, { status: 500 })
  }
}

export async function readJson(request: NextRequest): Promise<Record<string, any>> {
  try {
    const body = await request.json()
    if (body && typeof body === "object") return body
  } catch { /* تُعاد رسالة واحدة أدناه */ }
  throw new BankTransferError("بيانات الطلب غير صالحة")
}

export const requireAccountAccess = async (request: NextRequest, accountIds: unknown[], branchId?: number) => {
  const error = await accountAccessError(request, accountIds.map(Number), branchId)
  if (error) throw new BankTransferError(error)
}

export async function transferBranch(id: unknown) {
  const [row] = Number.isInteger(Number(id)) && Number(id) > 0 ? await sql`SELECT branch_id FROM bank_transfers_tbl WHERE id = ${Number(id)}` : []
  if (!row) throw new BankTransferError("الحوالة غير موجودة")
  return Number(row.branch_id)
}

export const actionContext = (request: NextRequest, auth: TransferAuth): ActionContext => ({
  userId: auth.userId,
  checkLimits: async (lines: AutoJournalLine[], branchId) => {
    const response = await accountLimitsResponse({
      request, userId: auth.userId, branchId,
      rows: lines.map((line) => ({ account_id: line.accountId, credit_debit: line.creditDebit, amount: line.amount, currency_id: line.currencyId, rate: line.rate, base_curr_amount: line.baseAmountOverride ?? round2(line.amount * line.rate) })),
    })
    if (response) throw new ResponseError(response)
  },
})
