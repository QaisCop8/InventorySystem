import type { NextRequest } from "next/server"
import type { TransactionFamily } from "@/lib/transaction-permissions"
import { authorizeFixedAssets, handleFixedAssets, routeId } from "@/lib/fixed-assets/api"
import { closeCount, countBranch, countLines, deleteCount, scanAsset, updateCountLine } from "@/lib/fixed-assets/counts"
import { FixedAssetError } from "@/lib/fixed-assets/service"

const families: TransactionFamily[] = ["fixed_asset_count"]

type Context = { params: Promise<{ id: string }> }
const fallback = "تعذر تنفيذ العملية على الجرد"

export async function GET(request: NextRequest, { params }: Context) {
  const { id } = await params
  return handleFixedAssets(request, "view", async ({ branchIds }) => {
    if (!branchIds.includes(await countBranch(routeId(id)))) throw new FixedAssetError("الجرد غير موجود")
    return { lines: await countLines(routeId(id)) }
  }, { families, fallback })
}

export async function POST(request: NextRequest, { params }: Context) {
  const { id } = await params
  const body = await request.json().catch(() => ({}))
  return handleFixedAssets(request, "update", async ({ userId, branchIds }) => {
    if (body?.action === "scan") return scanAsset(routeId(id), body, branchIds, userId)
    if (body?.action === "line") return updateCountLine(routeId(id), body, userId)
    if (body?.action === "close" && body.apply_locations === true) {
      // نقل الأصل إلى موقعه الجديد تعديل على سجله
      const register = await authorizeFixedAssets(request, "update", await countBranch(routeId(id)))
      if (!register.ok) return register.response
    }
    if (body?.action === "close") return closeCount(routeId(id), body, userId)
    throw new FixedAssetError("إجراء غير معروف")
  }, { branch: () => countBranch(routeId(id)), families, fallback })
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const { id } = await params
  return handleFixedAssets(request, "delete", async () => {
    await deleteCount(routeId(id))
    return { success: true }
  }, { branch: () => countBranch(routeId(id)), families, fallback })
}
