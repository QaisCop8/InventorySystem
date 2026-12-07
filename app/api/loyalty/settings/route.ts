import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { ensureLoyaltyTables, getLoyaltySettings, saveLoyaltySettings } from "@/lib/loyalty"
import { loyaltyFailure } from "../_shared"

// إعدادات نظام النقاط الذهبية (lib/loyalty.ts) + أسماء الحساب والأصناف والمجموعات المستثناة للعرض
export async function GET(request: NextRequest) {
  try {
    const authorization = await authorizeTransaction(request, "loyalty", "view")
    if (!authorization.ok) return authorization.response
    await ensureLoyaltyTables()
    const settings = await getLoyaltySettings()
    const [account, products, groups] = await Promise.all([
      settings.expense_account_id ? sql`SELECT id, code, name FROM account_tbl WHERE id = ${settings.expense_account_id}` : Promise.resolve([]),
      settings.excluded_product_ids.length ? sql`SELECT id, name FROM products WHERE id = ANY(${settings.excluded_product_ids}::int[])` : Promise.resolve([]),
      sql`SELECT id, group_name name FROM item_groups ORDER BY group_name`.catch(() => []),
    ])
    return NextResponse.json({ settings, expense_account: account[0] || null, excluded_products: products, groups })
  } catch (error) {
    return loyaltyFailure(error, "تعذر تحميل إعدادات النقاط الذهبية", "settings GET")
  }
}

export async function POST(request: NextRequest) {
  try {
    const authorization = await authorizeTransaction(request, "loyalty", "update")
    if (!authorization.ok) return authorization.response
    const body = await request.json().catch(() => ({}))
    const settings = await saveLoyaltySettings(body?.settings)
    return NextResponse.json({ settings })
  } catch (error) {
    return loyaltyFailure(error, "تعذر حفظ إعدادات النقاط الذهبية", "settings POST")
  }
}
