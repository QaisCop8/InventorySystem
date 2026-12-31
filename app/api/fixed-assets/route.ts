import type { NextRequest } from "next/server"
import type { TransactionFamily } from "@/lib/transaction-permissions"
import { authorizeFixedAssets, handleFixedAssets } from "@/lib/fixed-assets/api"
import { listAssetNames, listAssets, loadLookups, lookupsFor } from "@/lib/fixed-assets/queries"
import { activateAsset, createAsset } from "@/lib/fixed-assets/service"

// كل صفحة تطلب بياناتها بصلاحيتها، ولا يصلها إلا ما تعرضه (page). قائمة الأصول بقيمها وبطاقة الأصل لصلاحية السجل فقط.
const PAGE_FAMILIES: Record<string, TransactionFamily> = {
  assets: "fixed_asset",
  dashboard: "fixed_asset_dashboard",
  transactions: "fixed_asset_transaction",
  depreciation: "fixed_asset_depreciation",
  counts: "fixed_asset_count",
  maintenance: "fixed_asset_maintenance",
  reports: "fixed_asset_report",
  categories: "fixed_asset_category",
  locations: "fixed_asset_location",
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const page = Object.hasOwn(PAGE_FAMILIES, params.get("page") ?? "") ? String(params.get("page")) : "assets"
  return handleFixedAssets(request, "view", async ({ branchIds }) => {
    let registerBranches: number[] | null = page === "assets" ? branchIds : null
    if (page === "dashboard" || page === "counts") {
      // بطاقة الأصل تُفتح من هاتين الصفحتين لمن يملك صلاحية السجل
      const register = await authorizeFixedAssets(request, "view")
      if (register.ok) registerBranches = register.branchIds
    }
    const [assets, lookups] = await Promise.all([
      registerBranches ? listAssets(registerBranches) : page === "maintenance" ? listAssetNames(branchIds) : Promise.resolve([]),
      params.get("lookups") === "1" ? loadLookups(branchIds) : Promise.resolve(null),
    ])
    return lookups ? { assets, lookups: registerBranches ? lookups : lookupsFor(page, lookups) } : { assets }
  }, { families: [PAGE_FAMILIES[page]], fallback: "تعذر تحميل الأصول الثابتة" })
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const action = body?.activate ? "post" : "create"
  return handleFixedAssets(request, action, async ({ userId, branchId }) => {
    const asset = await createAsset(body ?? {}, branchId, userId)
    if (body?.activate) await activateAsset(Number(asset.id), userId)
    return { id: Number(asset.id), asset_no: asset.asset_no }
  }, { branch: () => body?.branch_id, fallback: "تعذر حفظ الأصل" })
}
