import type { NextRequest } from "next/server"
import type { TransactionFamily } from "@/lib/transaction-permissions"
import { handleFixedAssets } from "@/lib/fixed-assets/api"
import { createCount, listCounts } from "@/lib/fixed-assets/counts"

const families: TransactionFamily[] = ["fixed_asset_count"]

export async function GET(request: NextRequest) {
  return handleFixedAssets(request, "view", async ({ branchIds }) => ({ counts: await listCounts(branchIds) }), { families, fallback: "تعذر تحميل الجرد" })
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  return handleFixedAssets(request, "create", async ({ userId, branchId }) => createCount(body ?? {}, branchId, userId), {
    branch: () => body?.branch_id, families, fallback: "تعذر بدء الجرد",
  })
}
