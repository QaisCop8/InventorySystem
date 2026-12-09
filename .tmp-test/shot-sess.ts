import crypto from "node:crypto"
import sql, { withTenantDb } from "@/lib/database"
withTenantDb("co_0b6aaebb", async () => {
  await sql`DELETE FROM tenant_sessions WHERE user_agent = 'claude-alu-shot'`
  if (process.argv[2] === "del") { console.log("deleted"); return }
  const token = crypto.randomBytes(32).toString("hex")
  const [a] = await sql`SELECT user_id FROM user_settings WHERE is_active = true ORDER BY user_id LIMIT 1` as any[]
  await sql`INSERT INTO tenant_sessions (user_id, session_token, expires_at, user_agent) VALUES (${a.user_id}, ${token}, NOW() + INTERVAL '1 day', 'claude-alu-shot')`
  const [u] = await sql`SELECT id, username, full_name, role FROM users WHERE id::text = ${String(a.user_id)}` as any[]
  console.log(JSON.stringify({ token, user: { id: a.user_id, username: u?.username ?? "admin", fullName: u?.full_name ?? "", role: u?.role ?? "admin" } }))
}).then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1) })
