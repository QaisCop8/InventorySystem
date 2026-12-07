import crypto from "node:crypto"
import managementSql, { ensureManagementTables } from "@/lib/management-db"
import { DEFAULT_PUBLIC_APP_URL } from "@/lib/app-url"

// ربط الخوادم المحلية (التثبيت على خادم العميل — standalone) بالإدارة المركزية (Render):
//
// الخادم المركزي (Render):
//   - remote_instances: خادم محلي مسجّل له «مفتاح ربط» (يُخزَّن hash فقط) — يُنشأ من لوحة الإدارة «الخوادم المحلية».
//   - /api/remote-sync/heartbeat: الخادم المحلي يرسل كل دقيقتين شركاته ومن هو متصل الآن ⇐ تظهر في لوحة الإدارة.
//   - /api/remote-sync/feature-requests: رسائل «بريد الرسائل والتحسينات» تُرفع إلى جدول feature_requests المركزي
//     (source_instance_id + remote_id فريدان ⇐ لا تكرار) ويُرسل بريد إلى sabbahsoft. وحالاتها تعود للخادم المحلي.
//
// الخادم المحلي (NOON_INSTANCE_KEY في .env.local، ويمكن تشفيره NOON_INSTANCE_KEY_ENC بـ scripts/encrypt-env.ps1):
//   - مهمة خلفية (instrumentation.ts ⇐ startRemoteSync) كل دقيقتين: نبضة + رفع الرسائل غير المرفوعة + تحديث حالاتها.
//   - كل شيء «أفضل جهد»: بلا إنترنت تفشل المحاولة بصمت (مهلة 10 ثوانٍ) وتُعاد لاحقاً. الدخول والعمل وحفظ الرسائل
//     محلياً لا تعتمد عليها أبداً.

export const SUPPORT_EMAIL = "sabbahsoft2026@gmail.com"
const SYNC_INTERVAL_MS = 120_000
const FETCH_TIMEOUT_MS = 10_000
/** متصل = نبضة خلال هذه المدة */
export const INSTANCE_ONLINE_MS = 5 * 60_000

export function remoteSyncConfig() {
  const key = String(process.env.NOON_INSTANCE_KEY || "").trim()
  const url = String(process.env.NOON_CENTRAL_URL || DEFAULT_PUBLIC_APP_URL).trim().replace(/\/$/, "")
  return key ? { key, url } : null
}

/** هذا الخادم محلي مرتبط بالإدارة المركزية (لا يرسل بريد الرسائل بنفسه — المركز يرسله عند الاستلام). */
export const isLinkedLocalServer = () => remoteSyncConfig() !== null

export const hashInstanceKey = (key: string) => crypto.createHash("sha256").update(key).digest("hex")
export const newInstanceKey = () => `noon_${crypto.randomBytes(24).toString("base64url")}`

let tablesReady: Promise<void> | null = null
/** الجداول في قاعدة الإدارة — على المركز (remote_instances) وعلى الخادم المحلي (أعمدة المزامنة في feature_requests). */
export function ensureRemoteSyncTables() {
  if (!tablesReady) {
    tablesReady = (async () => {
      await ensureManagementTables()
      await managementSql`CREATE TABLE IF NOT EXISTS feature_requests (
        id BIGSERIAL PRIMARY KEY, company_id INTEGER, db_name VARCHAR(120) NOT NULL,
        company_name VARCHAR(200) NOT NULL DEFAULT '', submitted_by VARCHAR(120) NOT NULL,
        submitted_by_name VARCHAR(200) NOT NULL DEFAULT '', request_type VARCHAR(40) NOT NULL,
        screen_name VARCHAR(200) NOT NULL, details TEXT NOT NULL,
        attachments JSONB NOT NULL DEFAULT '[]'::jsonb, status VARCHAR(40) NOT NULL DEFAULT 'جديد',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
      // المركز: مصدر الرسالة (خادم محلي) ورقمها هناك
      await managementSql`ALTER TABLE feature_requests ADD COLUMN IF NOT EXISTS source_instance_id INTEGER`
      await managementSql`ALTER TABLE feature_requests ADD COLUMN IF NOT EXISTS remote_id BIGINT`
      await managementSql`CREATE UNIQUE INDEX IF NOT EXISTS feature_requests_source_remote_idx ON feature_requests (source_instance_id, remote_id) WHERE source_instance_id IS NOT NULL`
      // الخادم المحلي: متى رُفعت ورقمها في المركز
      await managementSql`ALTER TABLE feature_requests ADD COLUMN IF NOT EXISTS synced_at TIMESTAMP`
      await managementSql`ALTER TABLE feature_requests ADD COLUMN IF NOT EXISTS central_id BIGINT`
      await managementSql`CREATE TABLE IF NOT EXISTS remote_instances (
        id SERIAL PRIMARY KEY,
        name VARCHAR(200) NOT NULL,
        notes TEXT,
        key_hash VARCHAR(64) NOT NULL UNIQUE,
        key_hint VARCHAR(20) NOT NULL DEFAULT '',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        revoked_at TIMESTAMP,
        last_seen_at TIMESTAMP,
        last_ip VARCHAR(80),
        app_version VARCHAR(80),
        hostname VARCHAR(200),
        payload JSONB NOT NULL DEFAULT '{}'::jsonb
      )`
    })().catch((error) => { tablesReady = null; throw error })
  }
  return tablesReady
}

/** المركز: الخادم المحلي صاحب مفتاح Authorization: Bearer <key>، أو null. */
export async function authenticateInstance(request: Request) {
  const header = request.headers.get("authorization") || ""
  const key = header.replace(/^Bearer\s+/i, "").trim()
  if (!key.startsWith("noon_") || key.length < 20) return null
  await ensureRemoteSyncTables()
  const rows = await managementSql`SELECT id, name FROM remote_instances WHERE key_hash = ${hashInstanceKey(key)} AND revoked_at IS NULL LIMIT 1`
  return rows[0] ? { id: Number(rows[0].id), name: String(rows[0].name) } : null
}

// ───────────────────────── البريد ─────────────────────────

const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string)

/** بريد لـ sabbahsoft عند رسالة جديدة (مشكلة/تعديل/تطوير) — في الخلفية، لا يرمي ولا يؤخر الحفظ. */
export function notifyFeatureRequestByEmail(row: { id: number; company_name: string; db_name: string; submitted_by_name: string; request_type: string; screen_name: string; details: string; attachments?: { name: string }[] }, source?: string) {
  void (async () => {
    try {
      const { sendMail } = await import("@/lib/email")
      const { publicAppUrl } = await import("@/lib/app-url")
      const to = String(process.env.FEATURE_REQUESTS_EMAIL || SUPPORT_EMAIL).trim()
      const files = (row.attachments || []).map((file) => escapeHtml(file.name)).join("، ")
      const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:14px;line-height:1.7;color:#1e293b">
        <h2 style="margin:0 0 8px;color:#6d28d9">${escapeHtml(row.request_type)} جديدة — ${escapeHtml(row.screen_name)}</h2>
        <p style="margin:0"><b>الشركة:</b> ${escapeHtml(row.company_name)} <span style="color:#94a3b8">(${escapeHtml(row.db_name)})</span></p>
        <p style="margin:0"><b>المرسل:</b> ${escapeHtml(row.submitted_by_name)}</p>
        ${source ? `<p style="margin:0"><b>المصدر:</b> ${escapeHtml(source)}</p>` : ""}
        <div style="margin:12px 0;padding:12px;background:#f8fafc;border-radius:8px;white-space:pre-wrap">${escapeHtml(row.details)}</div>
        ${files ? `<p style="margin:0"><b>المرفقات:</b> ${files}</p>` : ""}
        <p style="margin-top:16px"><a href="${publicAppUrl()}/management/admin" style="color:#6d28d9">فتح بريد الرسائل في لوحة الإدارة</a> · رقم الرسالة ${row.id}</p>
      </div>`
      await sendMail({ to, subject: `[Noon ERP] ${row.request_type}: ${row.screen_name} — ${row.company_name}`, html })
    } catch (error) {
      console.error("[feature-requests] email failed", error)
    }
  })()
}

// ───────────────────────── الخادم المحلي: المهمة الخلفية ─────────────────────────

type SyncState = { timer: ReturnType<typeof setInterval> | null; running: boolean; lastOk: string | null; lastError: string | null; soon: ReturnType<typeof setTimeout> | null }
const state: SyncState = ((globalThis as any).__noonRemoteSync ||= { timer: null, running: false, lastOk: null, lastError: null, soon: null })

export const remoteSyncStatus = () => ({ configured: isLinkedLocalServer(), lastOk: state.lastOk, lastError: state.lastError })

async function post(path: string, body: unknown) {
  const config = remoteSyncConfig()
  if (!config) throw new Error("not linked")
  const response = await fetch(`${config.url}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    cache: "no-store",
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(String(data?.error || `HTTP ${response.status}`))
  return data
}

/** الشركات المحلية ومن هو متصل الآن (جلسة نشطة خلال 15 دقيقة) في كل منها. */
async function collectPresence() {
  const { withTenantDb } = await import("@/lib/database")
  const companies = await managementSql`SELECT id, name, db_name, status FROM companies WHERE db_name IS NOT NULL ORDER BY id`.catch(() => [] as any[])
  const result: any[] = []
  for (const company of companies as any[]) {
    const entry: any = { id: Number(company.id), name: String(company.name || ""), db_name: String(company.db_name), status: company.status ?? null, users_total: 0, online: [], last_login: null }
    try {
      await withTenantDb(String(company.db_name), async () => {
        const { default: sql } = await import("@/lib/database")
        const [online, totals] = await Promise.all([
          sql`SELECT s.user_id, COALESCE(NULLIF(u.full_name, ''), u.username, s.user_id::text) name, u.username, to_char(MAX(s.last_seen_at), 'YYYY-MM-DD"T"HH24:MI:SS') last_seen
              FROM tenant_sessions s LEFT JOIN user_settings u ON u.user_id = s.user_id
              WHERE s.revoked_at IS NULL AND s.last_seen_at > NOW() - INTERVAL '15 minutes'
              GROUP BY s.user_id, u.full_name, u.username ORDER BY MAX(s.last_seen_at) DESC LIMIT 100`.catch(() => [] as any[]),
          sql`SELECT (SELECT COUNT(*)::int FROM user_settings WHERE COALESCE(is_active, TRUE)) users_total,
                     (SELECT to_char(MAX(created_at), 'YYYY-MM-DD"T"HH24:MI:SS') FROM tenant_sessions) last_login`.catch(() => [] as any[]),
        ])
        entry.online = (online as any[]).map((row) => ({ name: String(row.name || ""), username: String(row.username || ""), last_seen: row.last_seen }))
        entry.users_total = Number((totals as any[])[0]?.users_total || 0)
        entry.last_login = (totals as any[])[0]?.last_login || null
      })
    } catch { /* قاعدة شركة غير متاحة: تُرسل بلا مستخدمين */ }
    result.push(entry)
  }
  return result
}

async function pushFeatureRequests() {
  const pending = await managementSql`
    SELECT id, company_id, db_name, company_name, submitted_by, submitted_by_name, request_type, screen_name, details, attachments, status,
      to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') created_at
    FROM feature_requests WHERE synced_at IS NULL AND source_instance_id IS NULL ORDER BY id LIMIT 10`
  for (const row of pending as any[]) {
    const data = await post("/api/remote-sync/feature-requests", { request: { ...row, local_id: Number(row.id) } })
    await managementSql`UPDATE feature_requests SET synced_at = NOW(), central_id = ${Number(data.id) || null} WHERE id = ${Number(row.id)}`
  }
  // الحالات من المركز (قيد التطوير/تمت/مرفوض...) للرسائل غير المنتهية
  const open = await managementSql`
    SELECT id, central_id FROM feature_requests
    WHERE central_id IS NOT NULL AND status NOT IN ('تمت', 'تمت باصدار سابق', 'مرفوض') ORDER BY id DESC LIMIT 200`
  if ((open as any[]).length) {
    const data = await post("/api/remote-sync/feature-requests/status", { ids: (open as any[]).map((row) => Number(row.central_id)) })
    for (const item of Array.isArray(data?.rows) ? data.rows : []) {
      await managementSql`UPDATE feature_requests SET status = ${String(item.status)}, updated_at = NOW()
        WHERE central_id = ${Number(item.id)} AND status <> ${String(item.status)}`
    }
  }
}

async function tick() {
  if (state.running || !remoteSyncConfig()) return
  state.running = true
  try {
    await ensureRemoteSyncTables()
    const os = await import("node:os")
    await post("/api/remote-sync/heartbeat", {
      version: process.env.NEXT_PUBLIC_APP_VERSION || process.env.npm_package_version || "",
      hostname: os.hostname(),
      companies: await collectPresence(),
    })
    await pushFeatureRequests()
    state.lastOk = new Date().toISOString(); state.lastError = null
  } catch (error) {
    // بلا إنترنت أو المركز متوقف: لا شيء يتوقف هنا — المحاولة القادمة بعد دقيقتين
    state.lastError = error instanceof Error ? error.message : String(error)
  } finally {
    state.running = false
  }
}

/** يُستدعى مرة عند تشغيل الخادم (instrumentation.ts). لا يفعل شيئاً بلا NOON_INSTANCE_KEY (مثل Render). */
export function startRemoteSync() {
  if (state.timer || !remoteSyncConfig()) return
  state.timer = setInterval(() => void tick(), SYNC_INTERVAL_MS)
  setTimeout(() => void tick(), 20_000)
  console.log(`[remote-sync] linked to ${remoteSyncConfig()!.url}`)
}

/** بعد حفظ رسالة محلياً: رفع قريب (خلال ثوانٍ) بدل انتظار الدورة. */
export function triggerRemoteSync() {
  if (!remoteSyncConfig()) return
  if (state.soon) clearTimeout(state.soon)
  state.soon = setTimeout(() => { state.soon = null; void tick() }, 3_000)
}
