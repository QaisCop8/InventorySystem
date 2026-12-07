import { NextRequest, NextResponse } from "next/server"
import { getManagementSession } from "@/lib/management-auth"
import managementSql from "@/lib/management-db"
import { ensureRemoteSyncTables, hashInstanceKey, INSTANCE_ONLINE_MS, newInstanceKey } from "@/lib/remote-sync"

// الخوادم المحلية (lib/remote-sync.ts) — لمسؤول المنصة: القائمة بحالة الاتصال ومن هو متصل، إنشاء مفتاح ربط (يظهر مرة واحدة)،
// تجديد المفتاح، إيقاف/تفعيل، تعديل الاسم، حذف.
async function admin() {
  const session = await getManagementSession()
  return session?.is_platform_admin ? session : null
}

export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: "لا تملك صلاحية الوصول" }, { status: 403 })
  try {
    await ensureRemoteSyncTables()
    const rows = await managementSql`
      SELECT i.id, i.name, i.notes, i.key_hint, i.created_at, i.revoked_at, i.last_seen_at, i.last_ip, i.app_version, i.hostname, i.payload,
        EXTRACT(EPOCH FROM (NOW() - i.last_seen_at)) * 1000 AS since_ms,
        (SELECT COUNT(*)::int FROM feature_requests f WHERE f.source_instance_id = i.id) requests,
        (SELECT COUNT(*)::int FROM feature_requests f WHERE f.source_instance_id = i.id AND f.status = 'جديد') new_requests
      FROM remote_instances i ORDER BY i.revoked_at NULLS FIRST, i.last_seen_at DESC NULLS LAST, i.id DESC`
    return NextResponse.json({
      rows: (rows as any[]).map((row) => ({ ...row, online: !row.revoked_at && row.since_ms !== null && Number(row.since_ms) < INSTANCE_ONLINE_MS })),
    })
  } catch (error) {
    console.error("[remote-instances GET]", error)
    return NextResponse.json({ error: "تعذر تحميل الخوادم المحلية" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: "لا تملك صلاحية الوصول" }, { status: 403 })
  try {
    await ensureRemoteSyncTables()
    const body = await request.json().catch(() => ({}))
    const name = String(body?.name || "").trim().slice(0, 200)
    if (!name) return NextResponse.json({ error: "اكتب اسم الخادم أو العميل" }, { status: 400 })
    const key = newInstanceKey()
    const rows = await managementSql`
      INSERT INTO remote_instances (name, notes, key_hash, key_hint) VALUES (${name}, ${String(body?.notes || "").slice(0, 1000) || null}, ${hashInstanceKey(key)}, ${key.slice(-6)})
      RETURNING id`
    return NextResponse.json({ id: Number(rows[0].id), key })
  } catch (error) {
    console.error("[remote-instances POST]", error)
    return NextResponse.json({ error: "تعذر إنشاء الخادم" }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: "لا تملك صلاحية الوصول" }, { status: 403 })
  try {
    await ensureRemoteSyncTables()
    const body = await request.json().catch(() => ({}))
    const id = Number(body?.id)
    if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "الخادم غير صالح" }, { status: 400 })
    const action = String(body?.action || "")
    if (action === "regenerate") {
      const key = newInstanceKey()
      const rows = await managementSql`UPDATE remote_instances SET key_hash = ${hashInstanceKey(key)}, key_hint = ${key.slice(-6)}, revoked_at = NULL WHERE id = ${id} RETURNING id`
      if (!rows.length) return NextResponse.json({ error: "الخادم غير موجود" }, { status: 404 })
      return NextResponse.json({ id, key })
    }
    if (action === "revoke") await managementSql`UPDATE remote_instances SET revoked_at = NOW() WHERE id = ${id}`
    else if (action === "restore") await managementSql`UPDATE remote_instances SET revoked_at = NULL WHERE id = ${id}`
    else if (action === "rename") {
      const name = String(body?.name || "").trim().slice(0, 200)
      if (!name) return NextResponse.json({ error: "اكتب الاسم" }, { status: 400 })
      await managementSql`UPDATE remote_instances SET name = ${name}, notes = ${String(body?.notes || "").slice(0, 1000) || null} WHERE id = ${id}`
    } else return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("[remote-instances PATCH]", error)
    return NextResponse.json({ error: "تعذر تحديث الخادم" }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: "لا تملك صلاحية الوصول" }, { status: 403 })
  try {
    await ensureRemoteSyncTables()
    const id = Number(request.nextUrl.searchParams.get("id"))
    await managementSql`DELETE FROM remote_instances WHERE id = ${id}`
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("[remote-instances DELETE]", error)
    return NextResponse.json({ error: "تعذر حذف الخادم" }, { status: 500 })
  }
}
