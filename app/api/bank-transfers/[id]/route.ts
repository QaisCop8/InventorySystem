import type { NextRequest } from "next/server"
import { actionContext, handleTransfers, readJson, requireAccountAccess, transferBranch } from "@/lib/bank-transfers/api"
import { approveTransfer, BankTransferError, confirmTransfer, deleteTransfer, getTransfer, returnTransfer, undoTransfer } from "@/lib/bank-transfers/service"

type Context = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: Context) {
  const id = Number((await params).id)
  return handleTransfers(request, "bank_transfer", "view", async () => {
    const transfer = await getTransfer(id)
    await requireAccountAccess(request, [transfer.own_account_id, transfer.party_account_id])
    return transfer
  }, { branch: () => transferBranch(id), fallback: "تعذر تحميل الحوالة" })
}

// action: approve = اعتماد بالقيد، confirm = وصل المبلغ، return = ارتجاع، undo = التراجع عن آخر خطوة
export async function POST(request: NextRequest, { params }: Context) {
  const id = Number((await params).id)
  return handleTransfers(request, "bank_transfer", "post", async (auth) => {
    const body = await readJson(request)
    const current = await getTransfer(id)
    await requireAccountAccess(request, [current.own_account_id, current.party_account_id], auth.branchId)
    const ctx = actionContext(request, auth)
    if (body.action === "approve") await approveTransfer(id, ctx)
    else if (body.action === "confirm") await confirmTransfer(id, body, ctx)
    else if (body.action === "return") await returnTransfer(id, body, ctx)
    else if (body.action === "undo") await undoTransfer(id)
    else throw new BankTransferError("إجراء غير معروف")
    return getTransfer(id)
  }, { branch: () => transferBranch(id) })
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const id = Number((await params).id)
  return handleTransfers(request, "bank_transfer", "delete", async (auth) => {
    const current = await getTransfer(id)
    await requireAccountAccess(request, [current.own_account_id, current.party_account_id], auth.branchId)
    return deleteTransfer(id)
  }, { branch: () => transferBranch(id), fallback: "تعذر حذف الحوالة" })
}
