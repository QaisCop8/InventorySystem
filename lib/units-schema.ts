import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"

// جدول الوحدات وأعمدته (القواعد القديمة بلا unit_code/unit_name_en) — app/api/units و lib/aluminium.ts
export async function ensureUnitsTable() { return runSchemaOnce("lib/units-schema.ts#ensureUnitsTable", async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS units (
      id SERIAL PRIMARY KEY,
      unit_code VARCHAR(10) UNIQUE NOT NULL,
      unit_name VARCHAR(50) NOT NULL,
      unit_name_en VARCHAR(50),
      description TEXT,
      is_active BOOLEAN DEFAULT true,
      status INTEGER DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `

  // Older company bootstrap databases do not have unit_code even though the
  // current API contract returns it. Set up both reads and direct POST imports.
  await sql`ALTER TABLE units ADD COLUMN IF NOT EXISTS unit_code VARCHAR(10)`
  await sql`ALTER TABLE units ADD COLUMN IF NOT EXISTS unit_name_en VARCHAR(50)`
  await sql`ALTER TABLE units ADD COLUMN IF NOT EXISTS description TEXT`
  await sql`ALTER TABLE units ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true`
  await sql`ALTER TABLE units ADD COLUMN IF NOT EXISTS status INTEGER DEFAULT 1`
  await sql`ALTER TABLE units ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
  await sql`ALTER TABLE units ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
  await sql`
    UPDATE units
    SET unit_code = 'U' || LPAD(id::text, 9, '0')
    WHERE unit_code IS NULL OR TRIM(unit_code) = ''
  `
}) }

