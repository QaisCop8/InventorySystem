import { type NextRequest } from "next/server"
import { findUsages, usageMessage } from "@/lib/delete-guard"
import { NextResponse } from "next/server"
import sql from "@/lib/database"
import { saveWarehouseCostCenters } from "@/lib/cost-center-defaults"
import { runSchemaOnce } from "@/lib/schema-once"
import { withFileAudit } from "@/lib/file-audit"
async function ensureWarehousesTable() { return runSchemaOnce("app/api/warehouses/[id]/route.ts#ensureWarehousesTable", async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS warehouses (
      id SERIAL PRIMARY KEY,
      warehouse_code VARCHAR(10) UNIQUE NOT NULL,
      warehouse_name VARCHAR(100) NOT NULL,
      warehouse_name_en VARCHAR(100),
      description TEXT,
      location VARCHAR(200),
      is_active BOOLEAN DEFAULT true,
      status INTEGER DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `
  await sql`ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS status INTEGER DEFAULT 1`
  await sql`ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS default_printer VARCHAR(150)`
}) }

async function PUTUnaudited(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    await ensureWarehousesTable()

    const id = Number(params.id)
    const data = await request.json()
    const status = Number(data.status ?? 1)
    const isActive = status === 1

    const result = await sql`
      UPDATE warehouses
      SET
        warehouse_name = ${data.warehouse_name},
        warehouse_name_en = ${data.warehouse_name_en || ""},
        description = ${data.description || ""},
        location = ${data.location || ""},
        is_active = ${isActive},
        status = ${status},
        default_printer = ${String(data.default_printer || "").trim() || null},
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ${id}
      RETURNING *
    `

    if (result.length === 0) {
      return NextResponse.json({ error: "المستودع غير موجود" }, { status: 404 })
    }

    await saveWarehouseCostCenters(id, data.cost_centers)
    return NextResponse.json(result[0])
  } catch (error) {
    console.error("Error updating warehouse:", error)
    return NextResponse.json({ error: "Failed to update warehouse" }, { status: 500 })
  }
}

// حذف المستودعات أُلغي (2026-11-18 بطلب المستخدم): المستودع يُوقف بحالة «متوقف» بدل الحذف
async function DELETEUnaudited() {
  return NextResponse.json({ error: "حذف المستودعات غير متاح — غيّر حالة المستودع إلى «متوقف» بدلاً من حذفه" }, { status: 405 })
}

// أرشفة الملفات (تقرير ارشفة الملفات): نسخة قبل التعديل/الحذف وبعده + المستخدم
export const PUT = withFileAudit(PUTUnaudited, "warehouses")
export const DELETE = withFileAudit(DELETEUnaudited, "warehouses")
