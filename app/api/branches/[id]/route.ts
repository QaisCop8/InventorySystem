import { type NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { ensureBranchSymbolColumn, validateBranchSymbol } from "@/lib/branch-symbol"
import { authorizeFile } from "@/lib/file-permissions"
import { withFileAudit } from "@/lib/file-audit"

type RouteContext = { params: Promise<{ id: string }> }

async function resolveBranchId(context: RouteContext) {
  const { id } = await context.params
  const branchId = Number(id)
  return Number.isInteger(branchId) && branchId > 0 ? branchId : null
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const authorization = await authorizeFile(request, "branches", "view")
    if (!authorization.ok) return authorization.response
    const branchId = await resolveBranchId(context)
    if (!branchId) return NextResponse.json({ error: "معرف الفرع غير صالح" }, { status: 400 })
    await ensureBranchSymbolColumn()
    const rows = await sql`
      SELECT id, branch_code, branch_name, branch_symbol, bank_id, address, manager, phone, status
      FROM branches WHERE id = ${branchId} AND status != 3 LIMIT 1
    `
    if (rows.length === 0) return NextResponse.json({ error: "الفرع غير موجود" }, { status: 404 })
    return NextResponse.json(rows[0])
  } catch (error) {
    console.error("Error fetching branch:", error)
    return NextResponse.json({ error: "فشل في جلب بيانات الفرع" }, { status: 500 })
  }
}

async function PUTUnaudited(request: NextRequest, context: RouteContext) {
  try {
    const data = await request.json()
    const authorization = await authorizeFile(request, "branches", Number(data.status) === 3 ? "delete" : "update")
    if (!authorization.ok) return authorization.response
    const branchId = await resolveBranchId(context)
    if (!branchId) return NextResponse.json({ error: "معرف الفرع غير صالح" }, { status: 400 })
    const branchCode = String(data.branch_code || "").trim()
    if (!/^\d{1,4}$/.test(branchCode)) {
      return NextResponse.json({ error: "رقم الفرع مطلوب ويجب أن يتكون من 1 إلى 4 أرقام فقط" }, { status: 400 })
    }
    if (!String(data.branch_name || "").trim()) {
      return NextResponse.json({ error: "اسم الفرع مطلوب" }, { status: 400 })
    }
    const bankId = Number(data.bank_id)
    const hasBank = Number.isInteger(bankId) && bankId > 0
    if (data.bank_branch === true && !hasBank) {
      return NextResponse.json({ error: "يجب اختيار البنك" }, { status: 400 })
    }
    await ensureBranchSymbolColumn()
    const existing = (await sql`SELECT COALESCE(is_bank_branch, false) AS is_bank_branch FROM branches WHERE id = ${branchId}`)[0]
    const bankBranch = data.bank_branch === true || Boolean(existing?.is_bank_branch)
    const symbolCheck = bankBranch ? { symbol: null, error: null } : await validateBranchSymbol(data.branch_symbol, branchId)
    if (symbolCheck.error) return NextResponse.json({ error: symbolCheck.error }, { status: 400 })
    const rows = await sql`
      UPDATE branches SET
        branch_code = ${branchCode.padStart(4, "0")},
        branch_name = ${String(data.branch_name).trim()},
        branch_symbol = ${symbolCheck.symbol},
        bank_id = CASE WHEN ${data.bank_id === undefined}::boolean THEN bank_id ELSE ${hasBank ? bankId : null}::int END,
        address = ${data.address || ""},
        manager = ${data.manager || ""},
        phone = ${data.phone || ""},
        status = ${Number(data.status ?? 1)},
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ${branchId}
      RETURNING id, branch_code, branch_name, branch_symbol, bank_id, address, manager, phone, status
    `
    if (rows.length === 0) return NextResponse.json({ error: "الفرع غير موجود" }, { status: 404 })
    return NextResponse.json(rows[0])
  } catch (error) {
    console.error("Error updating branch:", error)
    if ((error as { code?: string })?.code === "23505") {
      return NextResponse.json({ error: "رقم الفرع مستخدم بالفعل" }, { status: 409 })
    }
    return NextResponse.json({ error: "فشل في تعديل الفرع" }, { status: 500 })
  }
}

async function DELETEUnaudited(request: NextRequest, context: RouteContext) {
  try {
    const authorization = await authorizeFile(request, "branches", "delete")
    if (!authorization.ok) return authorization.response
    const branchId = await resolveBranchId(context)
    if (!branchId) return NextResponse.json({ error: "معرف الفرع غير صالح" }, { status: 400 })
    const rows = await sql`
      UPDATE branches SET status = 3, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${branchId} RETURNING id
    `
    if (rows.length === 0) return NextResponse.json({ error: "الفرع غير موجود" }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting branch:", error)
    return NextResponse.json({ error: "فشل في حذف الفرع" }, { status: 500 })
  }
}

// أرشفة الملفات (تقرير ارشفة الملفات): نسخة قبل التعديل/الحذف وبعده + المستخدم
export const PUT = withFileAudit(PUTUnaudited, "branches")
export const DELETE = withFileAudit(DELETEUnaudited, "branches")
