import { NextRequest, NextResponse } from "next/server"
import managementSql from "@/lib/management-db"
import { authenticateInstance } from "@/lib/remote-sync"

// حالات رسائل الخادم المحلي في المركز (قيد التطوير/تمت/مرفوض...) ليراها العميل عنده.
export async function POST(request: NextRequest) {
  try {
    const instance = await authenticateInstance(request)
    if (!instance) return NextResponse.json({ error: "مفتاح الربط غير صالح أو موقوف" }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    const ids = (Array.isArray(body?.ids) ? body.ids : []).map(Number).filter((id: number) => Number.isSafeInteger(id) && id > 0).slice(0, 500)
    if (!ids.length) return NextResponse.json({ rows: [] })
    const rows = await managementSql`SELECT id, status FROM feature_requests WHERE source_instance_id = ${instance.id} AND id = ANY(${ids}::bigint[])`
    return NextResponse.json({ rows: (rows as any[]).map((row) => ({ id: Number(row.id), status: String(row.status) })) })
  } catch (error) {
    console.error("[remote-sync status]", error)
    return NextResponse.json({ error: "تعذر تحميل الحالات" }, { status: 500 })
  }
}
