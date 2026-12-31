import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { assetBranch, authorizeFixedAssets, handleFixedAssets, routeId } from "@/lib/fixed-assets/api"
import {
  activateAsset, addCapitalCost, addConstructionCost, adjustDepreciation, disposeAsset, lastOperation, resumeAsset, revalueAsset, suspendAsset, transferAsset,
  undoLastOperation,
} from "@/lib/fixed-assets/service"
import type { TransactionAction } from "@/lib/transaction-permissions"

type Context = { params: Promise<{ id: string }> }

// Posting actions create journal vouchers; the rest only change subledger data.
const ACTIONS: Record<string, { permission: TransactionAction; run: (id: number, body: any, userId: string) => Promise<unknown> }> = {
  activate: { permission: "post", run: (id, _body, userId) => activateAsset(id, userId) },
  addition: { permission: "post", run: addCapitalCost },
  revaluation: { permission: "post", run: (id, body, userId) => revalueAsset(id, { ...body, type: "REVALUATION" }, userId) },
  impairment: { permission: "post", run: (id, body, userId) => revalueAsset(id, { ...body, type: "IMPAIRMENT" }, userId) },
  impairment_reversal: { permission: "post", run: (id, body, userId) => revalueAsset(id, { ...body, type: "IMPAIRMENT_REVERSAL" }, userId) },
  construction: { permission: "post", run: addConstructionCost },
  undo: { permission: "post", run: undoLastOperation },
  dispose: { permission: "post", run: disposeAsset },
  adjust: { permission: "update", run: adjustDepreciation },
  transfer: { permission: "update", run: transferAsset },
  suspend: { permission: "update", run: suspendAsset },
  resume: { permission: "update", run: resumeAsset },
}

async function transferPostsJournal(id: number) {
  const row = (await sql`SELECT a.status, c.interbranch_account_id FROM fa_assets_tbl a JOIN fa_categories_tbl c ON c.id = a.category_id WHERE a.id = ${id}`)[0]
  return Boolean(row?.interbranch_account_id) && !["DRAFT", "UNDER_CONSTRUCTION"].includes(String(row.status))
}

export async function POST(request: NextRequest, { params }: Context) {
  const id = routeId((await params).id)
  const body = await request.json().catch(() => ({}))
  const action = ACTIONS[String(body?.action)]
  if (!action) return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })
  return handleFixedAssets(request, action.permission, async ({ userId }) => {
    if (body.action === "transfer" && Number(body.to_branch_id) > 0) {
      const destination = await authorizeFixedAssets(request, "create", Number(body.to_branch_id))
      if (!destination.ok) return destination.response
      // النقل بين فرعين قد يُنشئ قيدين معتمدين: صلاحية الاعتماد على الفرعين
      const current = await assetBranch(id)
      if (current !== Number(body.to_branch_id) && await transferPostsJournal(id)) {
        for (const branchId of [current, Number(body.to_branch_id)]) {
          const posting = await authorizeFixedAssets(request, "post", branchId)
          if (!posting.ok) return posting.response
        }
      }
    }
    if (body.action === "undo") {
      // التراجع عن نقل يعيد الأصل لفرعه السابق
      const previous = Number((await lastOperation(id))?.state_before?.asset?.branch_id || 0)
      if (previous > 0 && previous !== await assetBranch(id)) {
        const auth = await authorizeFixedAssets(request, "post", previous)
        if (!auth.ok) return auth.response
      }
    }
    const result = await action.run(id, body, userId)
    return { success: true, result }
  }, { branch: () => assetBranch(id), fallback: "تعذر تنفيذ العملية على الأصل" })
}
