import { NextRequest, NextResponse } from "next/server"
import managementSql from "@/lib/management-db"
import { authenticateInstance } from "@/lib/remote-sync"
import { clientIp } from "@/lib/rate-limit"

// نبضة خادم محلي (lib/remote-sync.ts): شركاته ومن هو متصل الآن — تظهر في لوحة الإدارة «الخوادم المحلية».
export async function POST(request: NextRequest) {
  try {
    const instance = await authenticateInstance(request)
    if (!instance) return NextResponse.json({ error: "مفتاح الربط غير صالح أو موقوف" }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    const companies = (Array.isArray(body?.companies) ? body.companies : []).slice(0, 200).map((company: any) => ({
      id: Number(company?.id) || null, name: String(company?.name || "").slice(0, 200), db_name: String(company?.db_name || "").slice(0, 120),
      status: company?.status ?? null, users_total: Number(company?.users_total) || 0, last_login: company?.last_login || null,
      online: (Array.isArray(company?.online) ? company.online : []).slice(0, 100).map((user: any) => ({
        name: String(user?.name || "").slice(0, 200), username: String(user?.username || "").slice(0, 120), last_seen: user?.last_seen || null,
      })),
    }))
    await managementSql`
      UPDATE remote_instances SET last_seen_at = NOW(), last_ip = ${clientIp(request).slice(0, 80)},
        app_version = ${String(body?.version || "").slice(0, 80)}, hostname = ${String(body?.hostname || "").slice(0, 200)},
        payload = ${JSON.stringify({ companies, received_at: new Date().toISOString() })}::jsonb
      WHERE id = ${instance.id}`
    return NextResponse.json({ ok: true, server_time: new Date().toISOString() })
  } catch (error) {
    console.error("[remote-sync heartbeat]", error)
    return NextResponse.json({ error: "تعذر حفظ النبضة" }, { status: 500 })
  }
}
