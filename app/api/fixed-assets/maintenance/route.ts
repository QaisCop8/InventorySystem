import type { NextRequest } from "next/server"
import type { TransactionFamily } from "@/lib/transaction-permissions"
import { assetBranch, handleFixedAssets, routeId } from "@/lib/fixed-assets/api"
import { completeMaintenance, deleteMaintenance, listMaintenance, saveMaintenance } from "@/lib/fixed-assets/maintenance"

const families: TransactionFamily[] = ["fixed_asset_maintenance"]
const fallback = "تعذر تنفيذ عملية الصيانة"

export async function GET(request: NextRequest) {
  const assetId = Number(request.nextUrl.searchParams.get("asset_id"))
  return handleFixedAssets(request, "view", async ({ branchIds }) => listMaintenance(branchIds, assetId > 0 ? assetId : null), { families, fallback })
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  // موعد أو تسجيل جديد = إنشاء؛ تعديل موعد قائم أو تنفيذه = تعديل
  const existing = body?.action === "complete" ? body?.maintenance_id : body?.id
  return handleFixedAssets(request, Number(existing) > 0 ? "update" : "create", async ({ userId }) => {
    const assetId = routeId(String(body?.asset_id))
    return body?.action === "complete" ? completeMaintenance(body, assetId, userId) : saveMaintenance(body, assetId, userId)
  }, { branch: () => assetBranch(routeId(String(body?.asset_id))), families, fallback })
}

export async function DELETE(request: NextRequest) {
  const params = request.nextUrl.searchParams
  return handleFixedAssets(request, "delete", async () => {
    await deleteMaintenance(routeId(String(params.get("id"))), routeId(String(params.get("asset_id"))))
    return { success: true }
  }, { branch: () => assetBranch(routeId(String(params.get("asset_id")))), families, fallback })
}
