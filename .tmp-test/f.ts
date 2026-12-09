import sql, { withTenantDb } from "@/lib/database"
withTenantDb("co_0b6aaebb", async () => {
  console.log(JSON.stringify(await sql`SELECT user_id, is_active FROM user_settings LIMIT 5`))
  console.log(JSON.stringify(await sql`SELECT user_id, count(*) FROM tenant_sessions GROUP BY 1 LIMIT 5`))
}).then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1) })
