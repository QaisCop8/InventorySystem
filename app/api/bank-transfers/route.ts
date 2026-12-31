import type { NextRequest } from "next/server"
import { deniedAccountIds } from "@/lib/account-access"
import { handleTransfers, readJson, requireAccountAccess, transferBranch } from "@/lib/bank-transfers/api"
import { getTransfer, listTransfers, saveTransfer, transferLookups } from "@/lib/bank-transfers/service"

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  return handleTransfers(request, "bank_transfer", "view", async (auth) => {
    const denied = await deniedAccountIds(request)
    const list = await listTransfers({
      from: params.get("from"), to: params.get("to"), kind: params.get("kind"), status: params.get("status"), ownAccountId: params.get("own_account_id"),
      partyAccountId: params.get("party_account_id"), currencyId: params.get("currency_id"), search: params.get("search"),
    }, auth.branchIds, denied)
    if (params.get("lookups") !== "1") return list
    const lookups = await transferLookups()
    return { ...list, lookups: { ...lookups, bankAccounts: lookups.bankAccounts.filter((row) => !denied.has(Number(row.account_id))), beneficiaries: lookups.beneficiaries.filter((row) => !denied.has(Number(row.account_id))) } }
  }, { fallback: "تعذر تحميل الحوالات" })
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null)
  const id = Number(body?.id) || 0
  return handleTransfers(request, "bank_transfer", id ? "update" : "create", async (auth) => {
    if (!body) await readJson(request)
    const { id: savedId } = await saveTransfer(body, auth)
    const saved = await getTransfer(savedId)
    await requireAccountAccess(request, [saved.own_account_id, saved.party_account_id, saved.fee_account_id], auth.branchId)
    return saved
  }, { branch: id ? () => transferBranch(id) : undefined, fallback: "تعذر حفظ الحوالة" })
}
