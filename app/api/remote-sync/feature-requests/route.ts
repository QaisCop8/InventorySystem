import { NextRequest, NextResponse } from "next/server"
import managementSql from "@/lib/management-db"
import { authenticateInstance, notifyFeatureRequestByEmail } from "@/lib/remote-sync"

// رسالة من «بريد الرسائل والتحسينات» على خادم محلي ⇐ feature_requests المركزي + بريد sabbahsoft (مرة واحدة لكل رسالة).
const VALID_TYPES = ["مشكلة", "تعديل", "تطوير جديد"]
const ATTACHMENT = /^data:(image\/(png|jpeg|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/

export async function POST(request: NextRequest) {
  try {
    const instance = await authenticateInstance(request)
    if (!instance) return NextResponse.json({ error: "مفتاح الربط غير صالح أو موقوف" }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    const row = body?.request || {}
    const localId = Number(row.local_id)
    if (!Number.isSafeInteger(localId) || localId <= 0) return NextResponse.json({ error: "رقم الرسالة غير صالح" }, { status: 400 })
    const requestType = VALID_TYPES.includes(String(row.request_type)) ? String(row.request_type) : "مشكلة"
    const attachments = (Array.isArray(row.attachments) ? row.attachments : [])
      .filter((file: any) => file && typeof file.name === "string" && ATTACHMENT.test(String(file.data || "")) && String(file.data).length <= 7_000_000)
      .slice(0, 8).map((file: any) => ({ name: String(file.name).slice(0, 200), data: String(file.data) }))
    const created = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(row.created_at || "")) ? String(row.created_at) : null
    const inserted = await managementSql`
      INSERT INTO feature_requests (company_id, db_name, company_name, submitted_by, submitted_by_name, request_type, screen_name, details, attachments,
        status, created_at, source_instance_id, remote_id)
      VALUES (NULL, ${String(row.db_name || "").slice(0, 120)}, ${String(row.company_name || instance.name).slice(0, 200)}, ${String(row.submitted_by || "").slice(0, 120)},
        ${String(row.submitted_by_name || "").slice(0, 200)}, ${requestType}, ${String(row.screen_name || "-").slice(0, 200)}, ${String(row.details || "").slice(0, 10000)},
        ${JSON.stringify(attachments)}::jsonb, 'جديد', COALESCE(${created}::timestamp, CURRENT_TIMESTAMP), ${instance.id}, ${localId})
      ON CONFLICT (source_instance_id, remote_id) WHERE source_instance_id IS NOT NULL DO NOTHING
      RETURNING id, company_name, db_name, submitted_by_name, request_type, screen_name, details`
    if (inserted[0]) {
      notifyFeatureRequestByEmail({ ...(inserted[0] as any), id: Number(inserted[0].id), attachments }, `خادم محلي: ${instance.name}`)
      return NextResponse.json({ id: Number(inserted[0].id) })
    }
    // مُرسلة سابقاً (انقطع الاتصال قبل وصول الرد): نعيد رقمها
    const existing = await managementSql`SELECT id FROM feature_requests WHERE source_instance_id = ${instance.id} AND remote_id = ${localId}`
    return NextResponse.json({ id: Number(existing[0]?.id) || null, duplicate: true })
  } catch (error) {
    console.error("[remote-sync feature-requests]", error)
    return NextResponse.json({ error: "تعذر حفظ الرسالة" }, { status: 500 })
  }
}
