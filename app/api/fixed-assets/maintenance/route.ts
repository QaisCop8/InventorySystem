import type { NextRequest } from "next/server"
import { assetBranch, handleFixedAssets, routeId } from "@/lib/fixed-assets/api"
import { completeMaintenance, deleteMaintenance, listMaintenance, saveMaintenance } from "@/lib/fixed-assets/maintenance"

const fallback = "تعذر تنفيذ عملية الصيانة"

export async function GET(request: NextRequest) {
  const assetId = Number(request.nextUrl.searchParams.get("asset_id"))
  return handleFixedAssets(request, "view", async ({ branchIds }) => listMaintenance(branchIds, assetId > 0 ? assetId : null), { fallback })
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  return handleFixedAssets(request, "update", async ({ userId }) => {
    const assetId = routeId(String(body?.asset_id))
    return body?.action === "complete" ? completeMaintenance(body, assetId, userId) : saveMaintenance(body, assetId, userId)
  }, { branch: () => assetBranch(routeId(String(body?.asset_id))), fallback })
}

export async function DELETE(request: NextRequest) {
  const params = request.nextUrl.searchParams
  return handleFixedAssets(request, "update", async () => {
    await deleteMaintenance(routeId(String(params.get("id"))), routeId(String(params.get("asset_id"))))
    return { success: true }
  }, { branch: () => assetBranch(routeId(String(params.get("asset_id")))), fallback })
}
