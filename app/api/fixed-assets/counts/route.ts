import type { NextRequest } from "next/server"
import { handleFixedAssets } from "@/lib/fixed-assets/api"
import { createCount, listCounts } from "@/lib/fixed-assets/counts"

export async function GET(request: NextRequest) {
  return handleFixedAssets(request, "view", async ({ branchIds }) => ({ counts: await listCounts(branchIds) }), { fallback: "تعذر تحميل الجرد" })
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  return handleFixedAssets(request, "create", async ({ userId, branchId }) => createCount(body ?? {}, branchId, userId), {
    branch: () => body?.branch_id, fallback: "تعذر بدء الجرد",
  })
}
