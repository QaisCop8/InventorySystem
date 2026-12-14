import { authorizeFile, authorizeFileRead, projectFileLookup } from "@/lib/file-permissions"
import { type NextRequest, NextResponse } from "next/server"
import sql, {
  ensureCarsTable,
  normalizeCarCode,
  isDuplicateCarName,
  toCar,
  toDbStatus,
  type CarDB,
  CAR_SELECT_COLUMNS,
  carExtraFields,
} from "../_lib"
import { withFileAudit } from "@/lib/file-audit"

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const permission = await authorizeFile(request, "cars", "view")
    if (!permission.ok) return permission.response
    await ensureCarsTable()
    const id = Number(params.id)
    if (!Number.isFinite(id)) {
      return NextResponse.json({ error: "معرف السيارة غير صالح" }, { status: 400 })
    }

    const rows: CarDB[] = await sql`
      SELECT ${sql.unsafe(CAR_SELECT_COLUMNS)}
      FROM cars
      WHERE id = ${id} AND COALESCE(status, 1) <> 3
      LIMIT 1
    `

    if (rows.length === 0) {
      return NextResponse.json({ error: "السيارة غير موجودة" }, { status: 404 })
    }

    return NextResponse.json(toCar(rows[0]))
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("Error fetching car:", message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

async function PUTUnaudited(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const permission = await authorizeFile(request, "cars", "update")
    if (!permission.ok) return permission.response
    await ensureCarsTable()
    const id = Number(params.id)
    const data = await request.json()

    if (!Number.isFinite(id)) {
      return NextResponse.json({ error: "معرف السيارة غير صالح" }, { status: 400 })
    }

    const name = String(data.name || "").trim().slice(0, 30)
    if (!name) {
      return NextResponse.json({ error: "اسم السيارة مطلوب" }, { status: 400 })
    }

    if (await isDuplicateCarName(name, id)) {
      return NextResponse.json({ error: "اسم السيارة مكرر لا يمكن الاستمرار" }, { status: 409 })
    }

    const carCode = normalizeCarCode(data.car_code)
    const statusValue = toDbStatus(data.status)
    const extra = carExtraFields(data)

    const rows: CarDB[] = await sql`
      UPDATE cars
      SET car_code = ${carCode}, name = ${name}, plate_number = ${data.plate_number || ""}, model = ${data.model || ""}, licence_expiry = ${data.licence_expiry || null}, status = ${statusValue},
        salesman_id = ${extra.salesman_id}, warehouse_id = ${extra.warehouse_id}, cash_account_id = ${extra.cash_account_id},
        insurance_account_id = ${extra.insurance_account_id}, driver_id = ${extra.driver_id}, license_account_id = ${extra.license_account_id}, fuel_account_id = ${extra.fuel_account_id}, maintenance_account_id = ${extra.maintenance_account_id},
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ${id}
      RETURNING ${sql.unsafe(CAR_SELECT_COLUMNS)}
    `

    if (rows.length === 0) {
      return NextResponse.json({ error: "السيارة غير موجودة" }, { status: 404 })
    }

    return NextResponse.json(toCar(rows[0]))
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("Error updating car:", message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

async function DELETEUnaudited(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const permission = await authorizeFile(request, "cars", "delete")
    if (!permission.ok) return permission.response
    await ensureCarsTable()
    const id = Number(params.id)
    if (!Number.isFinite(id)) {
      return NextResponse.json({ error: "معرف السيارة غير صالح" }, { status: 400 })
    }

    const existing = await sql`SELECT id FROM cars WHERE id = ${id} LIMIT 1`
    if (existing.length === 0) {
      return NextResponse.json({ error: "السيارة غير موجودة" }, { status: 404 })
    }

    await sql`UPDATE cars SET status = 3, updated_at = CURRENT_TIMESTAMP WHERE id = ${id}`
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("Error deleting car:", message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

// أرشفة الملفات (تقرير ارشفة الملفات): نسخة قبل التعديل/الحذف وبعده + المستخدم
export const PUT = withFileAudit(PUTUnaudited, "cars")
export const DELETE = withFileAudit(DELETEUnaudited, "cars")
