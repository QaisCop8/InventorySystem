import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"

// مستخدمو مواقع المطاعم (كمستخدمي نقاط البيع pos_point_users_tbl):
//   موقع بلا مستخدمين محدّدين ⇐ متاح لكل مستخدمي الفرع؛ وإلا للمستخدمين المحدّدين فقط.
//   يُطبَّق في لوحة الطاولات (api/restaurant/floor) وفتح/نقل الطلبات (api/restaurant/orders) وشاشة المطبخ.

export async function ensureLocationUsersTable() {
  return runSchemaOnce("lib/restaurant-location-users.ts#ensureLocationUsersTable", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS restaurant_location_users_tbl (
        location_id INTEGER NOT NULL,
        user_id VARCHAR(64) NOT NULL,
        PRIMARY KEY (location_id, user_id)
      )
    `
  })
}

export function normalizeLocationUsers(value: unknown): string[] {
  const ids = new Set<string>()
  for (const row of Array.isArray(value) ? value : []) {
    const id = String((row as any)?.user_id ?? row ?? "").trim()
    if (/^\d+$/.test(id) && Number(id) > 0) ids.add(id)
  }
  return [...ids]
}

/** مستخدمو كل موقع: location_id ⇐ [user_id] (المواقع غير المقيّدة غير موجودة في الخريطة) */
export async function locationUsersMap(): Promise<Map<number, string[]>> {
  await ensureLocationUsersTable()
  const rows = await sql`SELECT location_id, user_id FROM restaurant_location_users_tbl ORDER BY location_id, user_id`
  const map = new Map<number, string[]>()
  for (const row of rows as any[]) {
    const list = map.get(Number(row.location_id)) || []
    list.push(String(row.user_id))
    map.set(Number(row.location_id), list)
  }
  return map
}

/** دالة فحص: هل يملك المستخدم الوصول إلى الموقع؟ */
export async function locationAccessChecker(userId: string): Promise<(locationId: unknown) => boolean> {
  const map = await locationUsersMap()
  const id = String(userId)
  return (locationId: unknown) => {
    const users = map.get(Number(locationId))
    return !users || users.includes(id)
  }
}

export async function assertLocationAccess(userId: string, locationId: unknown) {
  if (!(await locationAccessChecker(userId))(locationId)) {
    throw Object.assign(new Error("لا تملك صلاحية العمل على هذا الموقع"), { status: 403 })
  }
}

export async function saveLocationUsers(locationId: number, users: unknown) {
  await ensureLocationUsersTable()
  await sql`DELETE FROM restaurant_location_users_tbl WHERE location_id = ${locationId}`
  for (const userId of normalizeLocationUsers(users)) {
    await sql`INSERT INTO restaurant_location_users_tbl (location_id, user_id) VALUES (${locationId}, ${userId}) ON CONFLICT DO NOTHING`
  }
}
