import { type NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
export async function GET(request: NextRequest, { params }: { params: { navigationType: string } }) {
  try {
    if (!sql) {
      return NextResponse.json({ error: "Database not configured" }, { status: 500 })
    }
    await sql`ALTER TABLE item_groups ADD COLUMN IF NOT EXISTS parent_id INTEGER`
    await sql`ALTER TABLE item_groups ADD COLUMN IF NOT EXISTS default_printer VARCHAR(150)`
    await sql`ALTER TABLE item_groups ADD COLUMN IF NOT EXISTS hide_public BOOLEAN NOT NULL DEFAULT FALSE`
    await sql`ALTER TABLE item_groups ADD COLUMN IF NOT EXISTS show_pos BOOLEAN NOT NULL DEFAULT TRUE`
    await sql`ALTER TABLE item_groups ADD COLUMN IF NOT EXISTS show_restaurant BOOLEAN NOT NULL DEFAULT TRUE`

    const { navigationType } = params
    const currentId = Number(request.nextUrl.searchParams.get("currentId") || 0)
    let rows: any[] = []

    switch (navigationType) {
      case "first":
        rows = await sql`
          SELECT id, group_code, group_name, description, parent_id, default_printer, hide_public, show_pos, show_restaurant, status
          FROM item_groups
          WHERE status <> 3
          ORDER BY id ASC
          LIMIT 1
        `
        break
      case "last":
        rows = await sql`
          SELECT id, group_code, group_name, description, parent_id, default_printer, hide_public, show_pos, show_restaurant, status
          FROM item_groups
          WHERE status <> 3
          ORDER BY id DESC
          LIMIT 1
        `
        break
      case "previous":
        rows = await sql`
          SELECT id, group_code, group_name, description, parent_id, default_printer, hide_public, show_pos, show_restaurant, status
          FROM item_groups
          WHERE id < ${currentId || 0} AND status <> 3
          ORDER BY id DESC
          LIMIT 1
        `
        break
      case "next":
        rows = await sql`
          SELECT id, group_code, group_name, description, parent_id, default_printer, hide_public, show_pos, show_restaurant, status
          FROM item_groups
          WHERE id > ${currentId || 0} AND status <> 3
          ORDER BY id ASC
          LIMIT 1
        `
        break
      default:
        return NextResponse.json({ error: "Invalid navigation type" }, { status: 400 })
    }

    if (!rows.length) {
      return NextResponse.json({ error: "No item group found" }, { status: 404 })
    }

    return NextResponse.json(rows[0])
  } catch (error) {
    console.error("Error navigating item groups:", error)
    return NextResponse.json({ error: "Failed to navigate item groups" }, { status: 500 })
  }
}
