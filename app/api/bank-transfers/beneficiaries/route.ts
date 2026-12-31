import type { NextRequest } from "next/server"
import { deniedAccountIds } from "@/lib/account-access"
import { handleTransfers, readJson, requireAccountAccess } from "@/lib/bank-transfers/api"
import { BankTransferError, deleteBeneficiary, listBeneficiaries, saveBeneficiary } from "@/lib/bank-transfers/service"

export async function GET(request: NextRequest) {
  return handleTransfers(request, "bank_transfer_beneficiary", "view", async () => {
    const denied = await deniedAccountIds(request)
    return (await listBeneficiaries()).filter((row) => !denied.has(Number(row.account_id)))
  }, { fallback: "تعذر تحميل المستفيدين" })
}

const save = (action: "create" | "update") => (request: NextRequest) => handleTransfers(request, "bank_transfer_beneficiary", action, async () => {
  const body = await readJson(request)
  if (action === "update" && !(Number(body.id) > 0)) throw new BankTransferError("المستفيد غير موجود")
  await requireAccountAccess(request, [body.account_id])
  return saveBeneficiary(action === "create" ? { ...body, id: null } : body)
}, { fallback: "تعذر حفظ المستفيد" })
export const POST = save("create")
export const PUT = save("update")

export async function DELETE(request: NextRequest) {
  return handleTransfers(request, "bank_transfer_beneficiary", "delete", () => deleteBeneficiary(Number(request.nextUrl.searchParams.get("id")) || 0), { fallback: "تعذر حذف المستفيد" })
}
