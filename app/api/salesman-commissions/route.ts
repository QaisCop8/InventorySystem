import { NextRequest, NextResponse } from "next/server"
import { ensureTables as ensureSalesVoucherTables } from "@/app/api/sales-vouchers/_lib"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction, type TransactionAction } from "@/lib/transaction-permissions"
import {
  allocateCollections, calculatePeriod, CommissionError, commissionAudit, commissionCollections, commissionDashboard, commissionMeta, commissionPayables, commissionRules,
  commissionStatement, commissionTargets, commissionTodo, commissionTransactions, decideCommissions, deleteCollection, deleteTarget, ensureCommissionTables, importSettlements,
  openInvoices, openReceipts, saveRule, saveTarget, setRuleActive, validDate, type CommissionFilters,
} from "@/lib/salesman-commission-service"
import { payCommission, payoutAccount } from "@/lib/salesman-commission-payout"

// عمولات المندوبين — GET ?view=... (كل شاشة تطلب ما تعرضه فقط) و POST { action } داخل معاملة. المنطق في lib/salesman-commission-service.ts.

const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
/** رفض الصلاحية يُنقل كما هو للمستخدم (مع إلغاء المعاملة) */
class Denied extends Error { constructor(public response: NextResponse) { super("denied") } }

function failure(error: unknown, fallback: string) {
  if (error instanceof Denied) return error.response
  if (error instanceof CommissionError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error("[salesman-commissions]", error)
  return NextResponse.json({ error: fallback }, { status: Number((error as any)?.status) || 500 })
}

/** الفروع المسموح للمستخدم رؤية العمولات فيها ("" = كلها لا الفرع النشط فقط)، مضيَّقة بفلتر الفرع إن حُدد */
async function viewBranches(request: NextRequest, branchId: number) {
  const access = await authorizeTransaction(request, "salesman_commission", "view", "")
  if (!access.ok) throw new Denied(access.response)
  const branchIds = access.branchIds.map(Number).filter((id) => !branchId || id === branchId)
  if (!branchIds.length) throw new CommissionError("لا توجد لديك صلاحية على هذا الفرع", 403)
  return { userId: num(access.userId), branchIds }
}

export async function GET(request: NextRequest) {
  try {
    await ensureSalesVoucherTables()
    await ensureCommissionTables()
    const params = request.nextUrl.searchParams
    const { branchIds } = await viewBranches(request, num(params.get("branch_id")))
    const today = new Date().toISOString().slice(0, 10)
    const filters: CommissionFilters = {
      from: params.get("from") || `${today.slice(0, 7)}-01`, to: params.get("to") || today,
      salesmanId: num(params.get("salesman_id")), branchId: num(params.get("branch_id")), currencyId: num(params.get("currency_id")), customerId: num(params.get("customer_id")),
    }
    if (!validDate(filters.from) || !validDate(filters.to) || filters.from > filters.to) throw new CommissionError("الفترة غير صالحة: تاريخ البداية يجب ألا يتجاوز تاريخ النهاية")
    switch (params.get("view")) {
      case "meta": return NextResponse.json(await commissionMeta(branchIds, params.get("full") === "1"))
      case "dashboard": return NextResponse.json(await commissionDashboard(filters, branchIds))
      case "todo": return NextResponse.json(await commissionTodo(branchIds))
      case "transactions": return NextResponse.json({ rows: await commissionTransactions(filters, branchIds) })
      case "payables": return NextResponse.json({ rows: await commissionPayables(branchIds, filters.salesmanId) })
      case "statement": return NextResponse.json({ statement: await commissionStatement(filters, branchIds) })
      case "payout_account": return NextResponse.json({ account: await payoutAccount(filters.salesmanId) })
      case "audit": return NextResponse.json({ rows: await commissionAudit(filters, branchIds) })
      case "rules": return NextResponse.json({ rows: await commissionRules(branchIds) })
      case "targets": return NextResponse.json({ rows: await commissionTargets(filters, branchIds) })
      case "collections": {
        const [rows, receipts, todo] = await Promise.all([commissionCollections(filters, branchIds), openReceipts(branchIds, filters.salesmanId), commissionTodo(branchIds)])
        return NextResponse.json({ rows, receipts, settlements: todo.settlements })
      }
      case "invoices": return NextResponse.json({ rows: await openInvoices(num(params.get("receipt_id")), branchIds) })
      default: throw new CommissionError("العرض المطلوب غير معروف")
    }
  } catch (error) { return failure(error, "تعذر تحميل عمولات المندوبين") }
}

export async function POST(request: NextRequest) {
  try {
    await ensureSalesVoucherTables()
    await ensureCommissionTables()
    const data = await request.json()
    const result = await withTenantTransaction(async () => {
      // الصلاحية تُفحص على فرع كل سجل تلمسه العملية
      const checker = (action: TransactionAction) => async (branchId: number) => {
        const access = await authorizeTransaction(request, "salesman_commission", action, branchId)
        if (!access.ok) throw new Denied(access.response)
      }
      /** عمليات بلا فرع محدد (قاعدة لكل الفروع): الصلاحية على الفرع النشط */
      const allow = async (action: TransactionAction) => {
        const access = await authorizeTransaction(request, "salesman_commission", action)
        if (!access.ok) throw new Denied(access.response)
      }
      const { userId, branchIds } = await viewBranches(request, num(data.scope_branch_id))
      const permittedBranches = async (action: TransactionAction) => {
        const allowed: number[] = []
        let denied: NextResponse | null = null
        for (const branchId of branchIds) {
          const access = await authorizeTransaction(request, "salesman_commission", action, branchId)
          if (access.ok) allowed.push(branchId)
          else denied ??= access.response
        }
        if (!allowed.length) throw new Denied(denied!)
        return allowed
      }
      const id = num(data.id)
      switch (data.action) {
        case "save_rule": await allow(id ? "update" : "create"); return saveRule(data, checker(id ? "update" : "create"))
        case "set_rule_active": await allow("update"); return setRuleActive(id, data.is_active === true, checker("update"))
        case "save_target": return saveTarget(data, checker(id ? "update" : "create"))
        case "delete_target": return deleteTarget(id, checker("delete"))
        case "allocate": return allocateCollections(num(data.receipt_id), data.lines, userId, checker("create"))
        case "import_settlements": return importSettlements(await permittedBranches("create"), userId, checker("create"))
        case "delete_collection": return deleteCollection(id, checker("delete"))
        case "calculate": return calculatePeriod(data, userId, await permittedBranches("create"))
        case "approve": case "cancel": return decideCommissions(data.action, data.ids, userId, checker("post"))
        case "pay": return payCommission(request, data, userId, checker("post"))
        default: throw new CommissionError("الإجراء غير معروف")
      }
    })
    return NextResponse.json(result)
  } catch (error) { return failure(error, "تعذر تنفيذ عملية العمولة") }
}
