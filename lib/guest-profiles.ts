import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { GuestOrderError } from "@/lib/restaurant-guest-orders"

// بيانات زبائن صفحات QR (المتجر /s والطاولة /t): نافذة أول زيارة تجمع الاسم وتاريخ الميلاد والجوال والموقع والأصناف المفضلة
// وموافقة التسويق — لاستخدامها لاحقاً في الحملات ورسائل أعياد الميلاد (SMS/واتساب). سجل واحد لكل رقم جوال.

export type GuestProfileSource = { kind: "store"; posPointId: number; name: string } | { kind: "table"; locationId: number; tableId: number; name: string }

export async function ensureGuestProfileTables() {
  return runSchemaOnce("lib/guest-profiles.ts#ensureGuestProfileTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS guest_profiles_tbl (
        id SERIAL PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        phone VARCHAR(20) NOT NULL UNIQUE,
        birth_date DATE,
        gender CHAR(1),
        city VARCHAR(80),
        address VARCHAR(250),
        latitude NUMERIC(10,7),
        longitude NUMERIC(10,7),
        favourite_product_ids INTEGER[] NOT NULL DEFAULT '{}',
        favourite_names TEXT[] NOT NULL DEFAULT '{}',
        favourite_note VARCHAR(300),
        consent_sms BOOLEAN NOT NULL DEFAULT true,
        consent_whatsapp BOOLEAN NOT NULL DEFAULT true,
        source VARCHAR(10) NOT NULL,
        pos_point_id INTEGER,
        restaurant_location_id INTEGER,
        source_name VARCHAR(150),
        device_key VARCHAR(64),
        ip VARCHAR(64),
        visits INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `
    await sql`CREATE INDEX IF NOT EXISTS guest_profiles_device_idx ON guest_profiles_tbl (device_key)`
    await sql`CREATE INDEX IF NOT EXISTS guest_profiles_birthday_idx ON guest_profiles_tbl ((EXTRACT(MONTH FROM birth_date)), (EXTRACT(DAY FROM birth_date)))`
  })
}

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max)
/** أرقام الجوال فقط (يُقبل + في البداية) — 7 إلى 15 رقماً */
export function cleanPhone(value: unknown) {
  const digits = String(value ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d]/g, "")
  return digits.length >= 7 && digits.length <= 15 ? digits : ""
}

/** هل لهذا الجهاز بيانات محفوظة؟ (لعدم إظهار النافذة مرة أخرى بعد مسح ذاكرة المتصفح) */
export async function deviceHasProfile(device: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) return null
  await ensureGuestProfileTables()
  const [row] = (await sql`SELECT name, phone FROM guest_profiles_tbl WHERE device_key = ${device} ORDER BY updated_at DESC LIMIT 1`) as any[]
  return row ? { name: String(row.name), phone: String(row.phone) } : null
}

/** «بياناتي» في صفحة QR: البيانات المحفوظة لهذا الجهاز لتعديلها */
export async function deviceProfile(device: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) return null
  await ensureGuestProfileTables()
  const [row] = (await sql`
    SELECT name, phone, to_char(birth_date, 'YYYY-MM-DD') AS birth_date, gender, city, address, latitude::float8 AS latitude, longitude::float8 AS longitude,
           favourite_product_ids, favourite_names, consent_sms
    FROM guest_profiles_tbl WHERE device_key = ${device} ORDER BY updated_at DESC LIMIT 1`) as any[]
  if (!row) return null
  const ids: number[] = row.favourite_product_ids || [], names: string[] = row.favourite_names || []
  return { ...row, favourites: ids.map((id, index) => ({ id: Number(id), name: String(names[index] || ""), category: "" })) }
}

export async function saveGuestProfile(source: GuestProfileSource, input: any, ip: string) {
  await ensureGuestProfileTables()
  const name = text(input.name, 120)
  const phone = cleanPhone(input.phone)
  if (name.length < 2) throw new GuestOrderError("أدخل الاسم")
  if (!phone) throw new GuestOrderError("أدخل رقم جوال صحيح")
  let birth: string | null = null
  if (input.birth_date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.birth_date))) throw new GuestOrderError("تاريخ الميلاد غير صحيح")
    const date = new Date(`${input.birth_date}T12:00:00Z`)
    const age = (Date.now() - date.getTime()) / (365.25 * 86_400_000)
    if (Number.isNaN(date.getTime()) || age < 0) throw new GuestOrderError("تاريخ الميلاد بعد اليوم")
    if (age > 120) throw new GuestOrderError("تاريخ الميلاد غير صحيح")
    birth = String(input.birth_date)
  }
  const lat = Number(input.latitude), lng = Number(input.longitude)
  const hasLocation = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0)
  const favouriteIds = [...new Set((Array.isArray(input.favourite_product_ids) ? input.favourite_product_ids : []).map(Number).filter((id: number) => id > 0))].slice(0, 30) as number[]
  const favouriteNames = (Array.isArray(input.favourite_names) ? input.favourite_names : []).map((value: unknown) => text(value, 120)).filter(Boolean).slice(0, 30)
  const device = /^[A-Za-z0-9_-]{8,64}$/.test(String(input.device || "")) ? String(input.device) : null
  const gender = input.gender === "F" || input.gender === "M" ? input.gender : null
  // حماية بسيطة من الإغراق: 10 حفظ لكل عنوان IP في الساعة
  if (ip) {
    const [recent] = (await sql`SELECT COUNT(*)::int AS n FROM guest_profiles_tbl WHERE ip = ${ip} AND updated_at > now() - interval '1 hour'`) as any[]
    if (Number(recent?.n) >= 10) throw new GuestOrderError("محاولات كثيرة — حاول لاحقاً", 429)
  }
  // تعديل من «بياناتي»: يُستبدل سجل هذا الجهاز كما أدخله الزبون (ويُسمح بتغيير الجوال إن لم يكن لزبون آخر)
  if (input.edit === true && device) {
    const [own] = (await sql`SELECT id FROM guest_profiles_tbl WHERE device_key = ${device} ORDER BY updated_at DESC LIMIT 1`) as any[]
    if (own) {
      const [taken] = (await sql`SELECT id FROM guest_profiles_tbl WHERE phone = ${phone} AND id <> ${own.id}`) as any[]
      if (taken) throw new GuestOrderError("رقم الجوال مسجّل لزبون آخر")
      await sql`
        UPDATE guest_profiles_tbl SET name = ${name}, phone = ${phone}, birth_date = ${birth}, gender = ${gender}, city = ${text(input.city, 80) || null},
          address = ${text(input.address, 250) || null}, latitude = ${hasLocation ? lat : null}, longitude = ${hasLocation ? lng : null},
          favourite_product_ids = ${favouriteIds}::int[], favourite_names = ${favouriteNames}::text[],
          consent_sms = ${input.consent_sms !== false}, consent_whatsapp = ${input.consent_whatsapp !== false}, ip = ${ip || null}, updated_at = now()
        WHERE id = ${own.id}`
      return { ok: true, id: Number(own.id) }
    }
  }
  const pointId = source.kind === "store" ? source.posPointId : null
  const locationId = source.kind === "table" ? source.locationId : null
  const [row] = (await sql`
    INSERT INTO guest_profiles_tbl (name, phone, birth_date, gender, city, address, latitude, longitude, favourite_product_ids, favourite_names, favourite_note,
      consent_sms, consent_whatsapp, source, pos_point_id, restaurant_location_id, source_name, device_key, ip)
    VALUES (${name}, ${phone}, ${birth}, ${gender}, ${text(input.city, 80) || null}, ${text(input.address, 250) || null},
      ${hasLocation ? lat : null}, ${hasLocation ? lng : null}, ${favouriteIds}::int[], ${favouriteNames}::text[], ${text(input.favourite_note, 300) || null},
      ${input.consent_sms !== false}, ${input.consent_whatsapp !== false}, ${source.kind}, ${pointId}, ${locationId}, ${text(source.name, 150) || null}, ${device}, ${ip || null})
    ON CONFLICT (phone) DO UPDATE SET
      name = EXCLUDED.name, birth_date = COALESCE(EXCLUDED.birth_date, guest_profiles_tbl.birth_date), gender = COALESCE(EXCLUDED.gender, guest_profiles_tbl.gender),
      city = COALESCE(EXCLUDED.city, guest_profiles_tbl.city), address = COALESCE(EXCLUDED.address, guest_profiles_tbl.address),
      latitude = COALESCE(EXCLUDED.latitude, guest_profiles_tbl.latitude), longitude = COALESCE(EXCLUDED.longitude, guest_profiles_tbl.longitude),
      favourite_product_ids = CASE WHEN cardinality(EXCLUDED.favourite_product_ids) > 0 THEN EXCLUDED.favourite_product_ids ELSE guest_profiles_tbl.favourite_product_ids END,
      favourite_names = CASE WHEN cardinality(EXCLUDED.favourite_names) > 0 THEN EXCLUDED.favourite_names ELSE guest_profiles_tbl.favourite_names END,
      favourite_note = COALESCE(EXCLUDED.favourite_note, guest_profiles_tbl.favourite_note),
      consent_sms = EXCLUDED.consent_sms, consent_whatsapp = EXCLUDED.consent_whatsapp,
      device_key = COALESCE(EXCLUDED.device_key, guest_profiles_tbl.device_key), ip = EXCLUDED.ip,
      visits = guest_profiles_tbl.visits + 1, updated_at = now()
    RETURNING id
  `) as any[]
  return { ok: true, id: Number(row.id) }
}

// ------------------------------------------------------------------
// شاشة الموظفين
// ------------------------------------------------------------------
export type GuestProfileFilters = { search?: string; birthday?: "today" | "week" | "month" | ""; source?: string; consent?: "sms" | "whatsapp" | "" }

export async function listGuestProfiles(filters: GuestProfileFilters) {
  await ensureGuestProfileTables()
  const pattern = filters.search?.trim() ? `%${filters.search.trim()}%` : null
  const birthday = filters.birthday || null
  const source = filters.source === "store" || filters.source === "table" ? filters.source : null
  const consent = filters.consent || null
  return sql`
    SELECT g.*, date_part('year', age(g.birth_date))::int AS age,
      CASE WHEN g.birth_date IS NULL THEN NULL ELSE
        (make_date(EXTRACT(YEAR FROM CURRENT_DATE)::int, EXTRACT(MONTH FROM g.birth_date)::int, LEAST(EXTRACT(DAY FROM g.birth_date)::int, 28))
          + (EXTRACT(DAY FROM g.birth_date)::int - LEAST(EXTRACT(DAY FROM g.birth_date)::int, 28)) * interval '1 day')::date END AS birthday_this_year,
      g.source_name
    FROM guest_profiles_tbl g
    WHERE (${pattern}::text IS NULL OR g.name ILIKE ${pattern} OR g.phone ILIKE ${pattern} OR COALESCE(g.city, '') ILIKE ${pattern}
           OR array_to_string(g.favourite_names, ' ') ILIKE ${pattern})
      AND (${source}::text IS NULL OR g.source = ${source})
      AND (${consent}::text IS NULL OR (${consent} = 'sms' AND g.consent_sms) OR (${consent} = 'whatsapp' AND g.consent_whatsapp))
      AND (${birthday}::text IS NULL OR (g.birth_date IS NOT NULL AND (
        (${birthday} = 'today' AND EXTRACT(MONTH FROM g.birth_date) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(DAY FROM g.birth_date) = EXTRACT(DAY FROM CURRENT_DATE))
        OR (${birthday} = 'month' AND EXTRACT(MONTH FROM g.birth_date) = EXTRACT(MONTH FROM CURRENT_DATE))
        OR (${birthday} = 'week' AND (
          SELECT bool_or(EXTRACT(MONTH FROM d) = EXTRACT(MONTH FROM g.birth_date) AND EXTRACT(DAY FROM d) = EXTRACT(DAY FROM g.birth_date))
          FROM generate_series(CURRENT_DATE, CURRENT_DATE + 6, interval '1 day') d)))))
    ORDER BY g.updated_at DESC LIMIT 5000
  `
}

export async function updateGuestProfile(id: number, input: any) {
  await ensureGuestProfileTables()
  const name = text(input.name, 120)
  if (name.length < 2) throw new GuestOrderError("أدخل الاسم")
  await sql`UPDATE guest_profiles_tbl SET name = ${name}, consent_sms = ${input.consent_sms !== false}, consent_whatsapp = ${input.consent_whatsapp !== false},
    notes = ${text(input.notes, 2000) || null}, updated_at = now() WHERE id = ${id}`
}

export async function deleteGuestProfile(id: number) {
  await ensureGuestProfileTables()
  await sql`DELETE FROM guest_profiles_tbl WHERE id = ${id}`
}

export async function profilesForMessaging(ids: number[]) {
  await ensureGuestProfileTables()
  return (await sql`SELECT id, name, phone, birth_date, consent_sms FROM guest_profiles_tbl WHERE id = ANY(${ids}::int[])`) as any[]
}
