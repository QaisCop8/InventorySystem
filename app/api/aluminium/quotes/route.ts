import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { createAluQuote, deleteAluQuote, ensureAluQuoteTables, getAluQuote, listAluQuotes, saveAluQuote } from "@/lib/aluminium-quotes"
import sql from "@/lib/database"
import { aluFailure, aluModuleDenied } from "../_shared"

// عروض أسعار الألمنيوم: GET (القائمة ?project_id= | ?id=)، POST (بلا id: إنشاء من فتحات project_id؛ مع id: حفظ التسعير)، DELETE ?id=
export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_quote", "access")
    if (!auth.ok) return auth.response
    const params = request.nextUrl.searchParams
    // قوائم الشاشة: المشاريع (غير الملغاة) لإنشاء عرض، والمستودعات للتحويل لطلبية
    if (params.get("meta")) {
      await ensureAluQuoteTables()
      const [projects, warehouses] = await Promise.all([
        sql`SELECT p.id, p.code, p.name, p.status, a.name AS customer_name, (SELECT COUNT(*) FROM alu_openings_tbl o WHERE o.project_id = p.id)::int AS openings_count
          FROM alu_projects_tbl p LEFT JOIN account_tbl a ON a.id = p.customer_account_id WHERE p.status <> 'cancelled' ORDER BY p.id DESC`,
        sql`SELECT id, warehouse_code AS code, warehouse_name AS name FROM warehouses WHERE COALESCE(status, 1) <> 3 ORDER BY warehouse_name`,
      ])
      return NextResponse.json({ projects, warehouses })
    }
    const id = Number(params.get("id"))
    if (id > 0) {
      const quote = await getAluQuote(id)
      return quote ? NextResponse.json(quote) : NextResponse.json({ error: "العرض غير موجود" }, { status: 404 })
    }
    return NextResponse.json({ quotes: await listAluQuotes(Number(params.get("project_id")) || 0) })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل عروض الأسعار")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const body = await request.json().catch(() => ({}))
    const isNew = !(Number(body?.id) > 0)
    const auth = await authorizeTransaction(request, "alu_quote", isNew ? "create" : "update")
    if (!auth.ok) return auth.response
    await ensureAluQuoteTables()
    const id = await withTenantTransaction(() => (isNew ? createAluQuote(body, auth.userId) : saveAluQuote(body, auth.userId)))
    return NextResponse.json({ ok: true, id, quote: await getAluQuote(id) })
  } catch (error) {
    return aluFailure(error, "تعذر حفظ عرض السعر")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_quote", "delete")
    if (!auth.ok) return auth.response
    await ensureAluQuoteTables()
    await withTenantTransaction(() => deleteAluQuote(Number(request.nextUrl.searchParams.get("id")) || 0, auth.userId))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر حذف عرض السعر")
  }
}
