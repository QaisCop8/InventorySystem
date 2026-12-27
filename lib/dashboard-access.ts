import type { NextRequest } from "next/server"
import sql, { resolveCurrentDbName } from "@/lib/database"
import { ensureTables as ensureSalesTables } from "@/app/api/sales-vouchers/_lib"

// مشترك بين مساري الشاشة الرئيسية (overview وtoday): تجهيز الجداول ونطاق الفروع.

// لوحة المعلومات أول ما تفتحه شركة جديدة — قبل أي شاشة سندات تُنشئ أعمدة voucher_header_tbl الإضافية
// (branch_id، الخصم...). تُجهَّز الجداول مرة واحدة لكل قاعدة شركة لكل عملية خادم.
const preparedDatabases = new Map<string, Promise<void>>()
export async function prepareDashboardTables() {
  const dbName = await resolveCurrentDbName()
  let pending = preparedDatabases.get(dbName)
  if (!pending) {
    pending = ensureSalesTables().catch((error) => { preparedDatabases.delete(dbName); throw error })
    preparedDatabases.set(dbName, pending)
  }
  return pending
}

async function allowedBranches(userId: string): Promise<number[]> {
  const memberships = await sql`SELECT branch_id FROM user_branches WHERE user_id = ${userId}`
  if (memberships.length) return memberships.map((row: any) => Number(row.branch_id))
  return (await sql`SELECT id FROM branches WHERE NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false)`).map((row: any) => Number(row.id))
}

/** الفروع المسموحة، والمعروضة منها: الفرع النشط، أو كلها مع ‎?scope=all. */
export async function dashboardBranches(request: NextRequest, userId: string) {
  const allowed = await allowedBranches(userId)
  const current = Number(request.headers.get("x-branch-id"))
  const scopeAll = request.nextUrl.searchParams.get("scope") === "all"
  return { allowed, scopeAll, branchIds: scopeAll || !allowed.includes(current) ? allowed : [current] }
}
