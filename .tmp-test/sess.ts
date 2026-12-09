import crypto from "node:crypto"
import sql, { withTenantDb } from "@/lib/database"
withTenantDb("co_0b6aaebb", async () => {
  if (process.argv[2] === "del") { await sql`DELETE FROM tenant_sessions WHERE user_agent = 'claude-ipad-check'`; console.log("deleted"); return }
  const token = crypto.randomBytes(32).toString("hex")
  await sql`INSERT INTO tenant_sessions (user_id, session_token, expires_at, user_agent) VALUES (1, ${token}, NOW() + INTERVAL '1 day', 'claude-ipad-check')`
  console.log(token)
}).then(() => process.exit(0))
