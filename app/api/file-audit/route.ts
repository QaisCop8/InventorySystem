import { type NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { ensureFileAuditTables, FILE_AUDIT_ACTION_LABELS, FILE_AUDIT_ENTITY_LABELS } from "@/lib/file-audit"
import { reportAccessDenied } from "@/lib/report-permissions"

const REPORT_SECTION = "file-audit-report"

// GET: قائمة تقرير ارشفة الملفات (بدون النسخ الكاملة) — أو ?id= لسطر واحد مع النسخة قبل/بعد
export async function GET(request: NextRequest) {
  try {
    const denied = await reportAccessDenied(request, [REPORT_SECTION])
    if (denied) return denied
    await ensureFileAuditTables()
    const params = request.nextUrl.searchParams

    const id = Number(params.get("id") || 0)
    if (id > 0) {
      const row = (await sql`SELECT * FROM file_audit_log_tbl WHERE id = ${id}`)[0]
      if (!row) return NextResponse.json({ error: "السجل غير موجود" }, { status: 404 })
      return NextResponse.json(row)
    }

    const from = params.get("from") || null
    const to = params.get("to") || null
    const action = params.get("action") || ""
    const entity = params.get("entity") || ""
    const userId = params.get("user_id") || ""
    const recordId = Number(params.get("record_id") || 0) || null
    const search = (params.get("q") || "").trim()
    const like = `%${search}%`
    const limit = Math.min(Math.max(Number(params.get("limit") || 1000), 1), 5000)

    const rows = await sql`
      SELECT id, entity, record_id, record_code, record_name, action, user_id, user_name, changed_fields, details, created_at,
             (before_data IS NOT NULL) AS has_before, (after_data IS NOT NULL) AS has_after
      FROM file_audit_log_tbl
      WHERE (${from}::date IS NULL OR created_at >= ${from}::date)
        AND (${to}::date IS NULL OR created_at < ${to}::date + 1)
        AND (${action} = '' OR action = ${action})
        AND (${entity} = '' OR entity = ${entity})
        AND (${userId} = '' OR user_id = ${userId})
        AND (${recordId}::int IS NULL OR record_id = ${recordId})
        AND (${search} = '' OR record_code ILIKE ${like} OR record_name ILIKE ${like} OR user_name ILIKE ${like})
      ORDER BY created_at DESC, id DESC
      LIMIT ${limit}
    `
    const users = await sql`SELECT DISTINCT user_id, user_name FROM file_audit_log_tbl WHERE user_id IS NOT NULL ORDER BY user_name NULLS LAST LIMIT 500`
    return NextResponse.json({ rows, users, actions: FILE_AUDIT_ACTION_LABELS, entities: FILE_AUDIT_ENTITY_LABELS })
  } catch (error) {
    console.error("[file-audit] GET failed", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل أرشيف الملفات" }, { status: 500 })
  }
}
