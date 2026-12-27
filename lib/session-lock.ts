import type { NextRequest } from "next/server"
import sql, { resolveCurrentDbName } from "@/lib/database"
import { verifyPassword } from "@/lib/auth"
import managementSql from "@/lib/management-db"
import { sessionTokenCandidates } from "@/lib/session-cookies"
import { getSessionUser } from "@/lib/tenant-auth"

// قفل جلسة الشركة (lib/screen-lock.ts في المتصفح): tenant_sessions.locked_at — البوابة (lib/api-session-gate.ts) ترفض طلباتها حتى الفتح.
// المساران /api/auth/lock و/api/auth/unlock خارج البوابة (يعملان والجلسة مقفلة) ويتحققان من الجلسة هنا.

export type LockSession = { userId: number; tokens: string[] }

export async function lockSession(request: NextRequest): Promise<LockSession | null> {
  const user = await getSessionUser(request)
  if (!user) return null
  const dbName = await resolveCurrentDbName()
  const tokens = sessionTokenCandidates((name) => request.cookies.get(name)?.value, dbName, request.headers.get("x-user-id"))
  return { userId: Number(user.user_id), tokens }
}

export async function setSessionLocked(session: LockSession, locked: boolean) {
  if (locked) await sql`UPDATE tenant_sessions SET locked_at = CURRENT_TIMESTAMP WHERE user_id = ${session.userId} AND session_token = ANY(${session.tokens}::text[])`
  else await sql`UPDATE tenant_sessions SET locked_at = NULL WHERE user_id = ${session.userId} AND session_token = ANY(${session.tokens}::text[])`
}

export async function sessionLockState(session: LockSession) {
  const row = (await sql`
    SELECT COALESCE(u.auto_lock_minutes, 0) AS minutes,
      EXISTS (SELECT 1 FROM tenant_sessions s WHERE s.user_id::text = u.user_id::text AND s.session_token = ANY(${session.tokens}::text[]) AND s.locked_at IS NOT NULL) AS locked
    FROM user_settings u WHERE u.user_id = ${session.userId}
  `)[0] as any
  return { minutes: Number(row?.minutes) || 0, locked: Boolean(row?.locked) }
}

/** كلمة مرور المستخدم في هذه الشركة، أو كلمة مرور حساب الإدارة نفسه (الدخول بالبريد يتحقق منها) */
export async function verifySessionPassword(userId: number, password: string): Promise<boolean> {
  const user = (await sql`SELECT password_hash, email FROM user_settings WHERE user_id = ${userId} AND is_active = true`)[0] as any
  if (!user) return false
  if (await verifyPassword(password, user.password_hash)) return true
  const email = String(user.email || "").trim().toLowerCase()
  if (!email) return false
  const identity = (await managementSql`SELECT password_hash FROM users WHERE LOWER(email) = ${email} LIMIT 1`.catch(() => []))[0] as any
  return Boolean(identity) && verifyPassword(password, identity.password_hash)
}
