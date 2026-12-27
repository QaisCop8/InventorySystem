import { type NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { withFileAudit } from "@/lib/file-audit"
// --- Database setup ---

async function ensureSalesmenSchema() { return runSchemaOnce("app/api/salesmen/route.ts#ensureSalesmenSchema", async () => {
  await sql`CREATE TABLE IF NOT EXISTS salesmen (id SERIAL PRIMARY KEY, code VARCHAR(50) UNIQUE NOT NULL, name VARCHAR(200) NOT NULL, is_active BOOLEAN DEFAULT true, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`
  await sql`ALTER TABLE salesmen ALTER COLUMN code TYPE VARCHAR(10)`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS other_name VARCHAR(200)`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS job_title VARCHAR(150)`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS classification VARCHAR(100)`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS region VARCHAR(150)`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS address TEXT`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS mobile VARCHAR(50)`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS email VARCHAR(150)`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS parent_account_id INTEGER`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS is_supervisor BOOLEAN DEFAULT false`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS supervisor_id INTEGER`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS sales_commission_percent NUMERIC(9,4) DEFAULT 0`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS collection_commission_percent NUMERIC(9,4) DEFAULT 0`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS portal_active BOOLEAN DEFAULT false`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS login_code VARCHAR(100)`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS portal_password VARCHAR(255)`
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS notes TEXT`
  // حساب المندوب نفسه (غير الأب): «الى حساب» في سند صرف العمولة
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS account_id INTEGER`
  // الموظف المرتبط بالمندوب (2026-11-18): راتبه يدخل في تقرير ربح/خسارة سيارة البيع المتجول
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS employee_id INTEGER`
  // المستخدم المرتبط بالمندوب (البيع المتجول: تعبئة مندوبه ومستودع وصندوق سيارته عند دخوله — lib/van-car.ts)
  await sql`ALTER TABLE salesmen ADD COLUMN IF NOT EXISTS user_id VARCHAR(64)`
}) }


// =========================
// GET - List all salesmen
// =========================
export async function GET(request: NextRequest) {
  try {
    await ensureSalesmenSchema()
    const { searchParams } = new URL(request.url)
    const requestedCode = searchParams.get("code")?.trim().toUpperCase()
    if (requestedCode) {
      const found = await sql`SELECT s.*, supervisor.name AS supervisor_name, account.code AS parent_account_code, account.name AS parent_account_name, own.code AS account_code, own.name AS account_name FROM salesmen s LEFT JOIN salesmen supervisor ON supervisor.id=s.supervisor_id LEFT JOIN account_tbl account ON account.id=s.parent_account_id LEFT JOIN account_tbl own ON own.id=s.account_id WHERE UPPER(s.code)=${requestedCode} LIMIT 1`
      return NextResponse.json({ success: true, data: found[0] || null })
    }
    if (searchParams.get("users") === "1") {
      const users = await sql`SELECT user_id::text AS id, COALESCE(NULLIF(full_name, ''), username, user_id::text) AS name, username FROM user_settings WHERE COALESCE(is_deleted, false) = false ORDER BY 2`.catch(() => [])
      return NextResponse.json({ success: true, data: users })
    }
    if (searchParams.get("employees") === "1") {
      const employees = await sql`SELECT id, employee_code AS code, full_name AS name FROM employees_tbl WHERE COALESCE(status, 1) = 1 ORDER BY employee_code`.catch(() => [])
      return NextResponse.json({ success: true, data: employees })
    }
    if (searchParams.get("generate") === "1") {
      const settings = await sql`SELECT id,value FROM system_settings WHERE id IN ('salesman_prefix','salesman_start')`
      const values = Object.fromEntries(settings.map((row: any) => [row.id, row.value]))
      const prefix = String(values.salesman_prefix || "M").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 9)
      const start = Math.max(1, Number(values.salesman_start) || 1)
      const existing = await sql`SELECT code FROM salesmen WHERE code LIKE ${prefix + "%"}`
      const highest = existing.reduce((max: number, row: any) => { const suffix = String(row.code || "").slice(prefix.length); return /^\d+$/.test(suffix) ? Math.max(max, Number(suffix)) : max }, start - 1)
      const code = `${prefix}${String(Math.max(start, highest + 1)).padStart(Math.max(1, 10 - prefix.length), "0")}`.slice(0, 10)
      return NextResponse.json({ success: true, code })
    }
    const rows = await sql`
      SELECT s.*, supervisor.name AS supervisor_name, account.code AS parent_account_code, account.name AS parent_account_name, own.code AS account_code, own.name AS account_name
      FROM salesmen s LEFT JOIN salesmen supervisor ON supervisor.id = s.supervisor_id LEFT JOIN account_tbl account ON account.id=s.parent_account_id LEFT JOIN account_tbl own ON own.id=s.account_id
      ORDER BY s.code ASC NULLS LAST, s.id ASC
    `;

    return NextResponse.json({ success: true, data: rows });
  } catch (error) {
    console.error("GET /salesmen error:", error);
    return NextResponse.json({ success: false, error: "Failed to fetch salesmen", data: [] }, { status: 500 });
  }
}

// =========================
// POST - Create new salesman
// =========================
async function POSTUnaudited(request: NextRequest) {
  try {
    await ensureSalesmenSchema()
    const data = await request.json();
    const defaultParent = await sql`SELECT value FROM system_settings WHERE id = 'default_salesman_parent_account' LIMIT 1`
    const parentAccountId = Number(data.parent_account_id || defaultParent[0]?.value || 0) || null
    const { code, name, is_active } = data;

    if (!code || !name) {
      return NextResponse.json(
        { success: false, error: "يجب ادخال رقم واسم المندوب" },
        { status: 400 }
      );
    }

    // 🔍 1) تحقق من وجود كود أو اسم مكرر
    const exists = await sql`
      SELECT id FROM salesmen 
      WHERE code = ${code} OR name = ${name}
      LIMIT 1
    `;

    if (exists.length > 0) {
      return NextResponse.json(
        { success: false, error: "رقم أو اسم المندوب موجود مسبقاً" },
        { status: 409 }
      );
    }

    const inserted = await sql`
      INSERT INTO salesmen (code, name, other_name, job_title, classification, region, address, mobile, email, parent_account_id, is_supervisor, supervisor_id, sales_commission_percent, collection_commission_percent, portal_active, login_code, portal_password, notes, is_active)
        VALUES (${code}, ${name}, ${data.other_name || null}, ${data.job_title || null}, ${data.classification || null}, ${data.region || null}, ${data.address || null}, ${data.mobile || null}, ${data.email || null}, ${parentAccountId}, ${!!data.is_supervisor}, ${data.supervisor_id || null}, ${Number(data.sales_commission_percent) || 0}, ${Number(data.collection_commission_percent) || 0}, ${!!data.portal_active}, ${data.login_code || null}, ${data.portal_password || null}, ${data.notes || null}, ${is_active ?? true})
      RETURNING *
    `;

    if (inserted[0]?.id) await sql`UPDATE salesmen SET account_id = ${Number(data.account_id) || null}, employee_id = ${Number(data.employee_id) || null}, user_id = ${String(data.user_id || "").trim() || null} WHERE id = ${inserted[0].id}`
    return NextResponse.json({ success: true, data: { ...inserted[0], employee_id: Number(data.employee_id) || null } });
  } catch (error: any) {
    console.error("POST /salesmen error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// =========================
// PUT - Update salesman
// =========================
async function PUTUnaudited(request: NextRequest) {
  try {
    await ensureSalesmenSchema()
    const data = await request.json();
    const { id, code, name, is_active } = data;

    if (!id) {
      return NextResponse.json({ success: false, error: "ID is required" }, { status: 400 });
    }

    const updated = await sql`
      UPDATE salesmen
      SET 
        code = COALESCE(${code}, code),
        name = COALESCE(${name}, name),
        other_name = ${data.other_name || null}, job_title = ${data.job_title || null}, classification = ${data.classification || null},
        region = ${data.region || null}, address = ${data.address || null}, mobile = ${data.mobile || null}, email = ${data.email || null},
        parent_account_id = ${data.parent_account_id || null},
        account_id = CASE WHEN ${"account_id" in data}::boolean THEN ${Number(data.account_id) || null}::int ELSE account_id END,
        is_supervisor = ${!!data.is_supervisor}, supervisor_id = ${data.supervisor_id || null},
        sales_commission_percent = ${Number(data.sales_commission_percent) || 0}, collection_commission_percent = ${Number(data.collection_commission_percent) || 0},
        portal_active = ${!!data.portal_active}, login_code = ${data.login_code || null}, portal_password = ${data.portal_password || null}, notes = ${data.notes || null},
        employee_id = ${Number(data.employee_id) || null},
        user_id = ${String(data.user_id || "").trim() || null},
        is_active = COALESCE(${is_active}, is_active),
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `;

    return NextResponse.json({ success: true, data: updated[0] });
  } catch (error) {
    console.error("PUT /salesmen error:", error);
    return NextResponse.json({ success: false, error: "Failed to update salesman" }, { status: 500 });
  }
}

// =========================
// DELETE - Soft delete
// =========================
async function DELETEUnaudited(request: NextRequest) {
  try {
    await ensureSalesmenSchema()
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ success: false, error: "ID is required" }, { status: 400 });
    }

    const deleted = await sql`
      UPDATE salesmen
      SET is_active = false, updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `;

    return NextResponse.json({ success: true, data: deleted[0] });
  } catch (error) {
    console.error("DELETE /salesmen error:", error);
    return NextResponse.json({ success: false, error: "Failed to delete salesman" }, { status: 500 });
  }
}

// أرشفة الملفات (تقرير ارشفة الملفات): نسخة قبل التعديل/الحذف وبعده + المستخدم
export const POST = withFileAudit(POSTUnaudited, "salesmen")
export const PUT = withFileAudit(PUTUnaudited, "salesmen")
export const DELETE = withFileAudit(DELETEUnaudited, "salesmen")
