import sql from "@/lib/database"
import { localIsoDate } from "@/lib/local-date"
import { ASSET_CONDITIONS } from "./constants"
import { dateOnly, FixedAssetError, transferAsset } from "./service"

// جرد الأصول: لقطة بالأصول المتوقعة في النطاق، ثم فحص كل أصل بالباركود، ثم إغلاق يُظهر المفقود وما وُجد في غير موقعه.
// الجرد نفسه لا يغيّر القيم؛ المفقود يُستبعد من بطاقته بنوع "فقدان" بعد قرار الإدارة.

const optionalId = (value: unknown) => (Number(value) > 0 ? Number(value) : null)
const text = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max) || null

export async function listCounts(branchIds: number[]) {
  return sql`
    SELECT c.*, b.branch_name, l.name AS location_name, g.name AS category_name,
      COUNT(n.id)::int AS total, COUNT(n.id) FILTER (WHERE n.result = 'FOUND')::int AS found, COUNT(n.id) FILTER (WHERE n.result = 'MISSING')::int AS missing,
      COUNT(n.id) FILTER (WHERE n.result = 'PENDING')::int AS pending,
      COUNT(n.id) FILTER (WHERE n.result = 'FOUND' AND n.found_location_id IS DISTINCT FROM n.expected_location_id)::int AS moved
    FROM fa_counts_tbl c
    LEFT JOIN fa_count_lines_tbl n ON n.count_id = c.id
    LEFT JOIN branches b ON b.id = c.branch_id
    LEFT JOIN fa_locations_tbl l ON l.id = c.location_id
    LEFT JOIN fa_categories_tbl g ON g.id = c.category_id
    WHERE c.branch_id = ANY(${branchIds}::int[])
    GROUP BY c.id, b.branch_name, l.name, g.name ORDER BY c.id DESC LIMIT 200
  `
}

export async function countBranch(id: number) {
  const row = (await sql`SELECT branch_id FROM fa_counts_tbl WHERE id = ${id}`)[0]
  if (!row) throw new FixedAssetError("الجرد غير موجود")
  return Number(row.branch_id)
}

export async function countLines(id: number) {
  return sql`
    SELECT n.*, a.asset_no, a.name AS asset_name, a.barcode, a.serial_number, a.status AS asset_status, c.name AS category_name,
      el.name AS expected_location, fl.name AS found_location, COALESCE(bk.net_book_value, 0) AS net_book_value
    FROM fa_count_lines_tbl n
    JOIN fa_assets_tbl a ON a.id = n.asset_id
    JOIN fa_categories_tbl c ON c.id = a.category_id
    LEFT JOIN fa_books_tbl bk ON bk.asset_id = a.id AND bk.book_type = 'ACCOUNTING'
    LEFT JOIN fa_locations_tbl el ON el.id = n.expected_location_id
    LEFT JOIN fa_locations_tbl fl ON fl.id = n.found_location_id
    WHERE n.count_id = ${id} ORDER BY n.scanned_at DESC NULLS LAST, a.asset_no
  `
}

export async function createCount(input: Record<string, unknown>, branchId: number, userId: string) {
  const date = dateOnly(input.count_date) ?? localIsoDate()
  const locationId = optionalId(input.location_id), categoryId = optionalId(input.category_id)
  await sql`SELECT pg_advisory_xact_lock(hashtext('fixed-assets-number:fa_counts_tbl'))`
  const next = Number((await sql`SELECT COALESCE(MAX(id), 0) + 1 AS next FROM fa_counts_tbl`)[0].next)
  const count = (await sql`
    INSERT INTO fa_counts_tbl (count_no, count_date, branch_id, location_id, category_id, notes, created_by)
    VALUES (${`FAC-${String(next).padStart(5, "0")}`}, ${date}, ${branchId}, ${locationId}, ${categoryId}, ${text(input.notes)}, ${userId}) RETURNING id, count_no
  `)[0]
  const rows = await sql`
    WITH RECURSIVE scope AS (
      SELECT id FROM fa_locations_tbl WHERE id = ${locationId}
      UNION SELECT l.id FROM fa_locations_tbl l JOIN scope s ON l.parent_id = s.id
    )
    INSERT INTO fa_count_lines_tbl (count_id, asset_id, expected_location_id)
    SELECT ${Number(count.id)}, a.id, a.location_id FROM fa_assets_tbl a
    WHERE a.branch_id = ${branchId} AND a.status IN ('ACTIVE', 'FULLY_DEPRECIATED', 'SUSPENDED')
      AND (${locationId}::int IS NULL OR a.location_id IN (SELECT id FROM scope)) AND (${categoryId}::int IS NULL OR a.category_id = ${categoryId})
    RETURNING id
  `
  if (!rows.length) throw new FixedAssetError("لا توجد أصول مفعّلة ضمن هذا النطاق")
  return { id: Number(count.id), count_no: String(count.count_no), total: rows.length }
}

async function openCount(id: number) {
  const count = (await sql`SELECT * FROM fa_counts_tbl WHERE id = ${id} FOR UPDATE`)[0]
  if (!count) throw new FixedAssetError("الجرد غير موجود")
  if (count.status !== "OPEN") throw new FixedAssetError("الجرد مغلق")
  return count
}

/** فحص رمز: باركود الأصل أو رقمه أو رقمه التسلسلي. أصل خارج النطاق يُضاف كأصل زائد (نُقل بلا تسجيل) */
export async function scanAsset(id: number, input: Record<string, unknown>, branchIds: number[], userId: string) {
  const count = await openCount(id)
  const code = text(input.code, 100)
  if (!code) throw new FixedAssetError("امسح باركود الأصل أو اكتب رقمه")
  const found = await sql`
    SELECT id, asset_no, name, status, branch_id, location_id FROM fa_assets_tbl
    WHERE branch_id = ANY(${branchIds}::int[]) AND (UPPER(asset_no) = UPPER(${code}) OR UPPER(barcode) = UPPER(${code}) OR UPPER(serial_number) = UPPER(${code}))
    ORDER BY (UPPER(asset_no) = UPPER(${code})) DESC, (UPPER(barcode) = UPPER(${code})) DESC NULLS LAST, id LIMIT 5
  ` as any[]
  if (!found.length) throw new FixedAssetError(`لا يوجد أصل بالرمز ${code}`)
  const exact = found.filter((row) => String(row.asset_no).toUpperCase() === code.toUpperCase())
  if (!exact.length && found.length > 1) throw new FixedAssetError(`الرمز ${code} مشترك بين ${found.map((row) => row.asset_no).join("، ")} — اكتب رقم الأصل`)
  const asset = found[0]
  if (asset.status === "DISPOSED") throw new FixedAssetError(`الأصل ${asset.asset_no} مستبعد من الدفاتر ومع ذلك موجود — راجع استبعاده`)
  if (["DRAFT", "UNDER_CONSTRUCTION"].includes(asset.status)) throw new FixedAssetError(`الأصل ${asset.asset_no} غير مفعّل بعد`)
  const line = (await sql`SELECT * FROM fa_count_lines_tbl WHERE count_id = ${id} AND asset_id = ${asset.id}`)[0]
  // الموقع الذي يُجرد الآن إن حُدد، وإلا يُعتبر في موقعه المسجل
  const location = optionalId(input.location_id) ?? optionalId(asset.location_id)
  const condition = String(input.condition) in ASSET_CONDITIONS ? String(input.condition) : null
  await sql`
    INSERT INTO fa_count_lines_tbl (count_id, asset_id, expected_location_id, found_location_id, result, is_extra, condition, scanned_by, scanned_at)
    VALUES (${id}, ${asset.id}, ${asset.location_id}, ${location}, 'FOUND', TRUE, ${condition}, ${userId}, NOW())
    ON CONFLICT (count_id, asset_id) DO UPDATE SET result = 'FOUND', found_location_id = EXCLUDED.found_location_id,
      condition = COALESCE(EXCLUDED.condition, fa_count_lines_tbl.condition), scanned_by = EXCLUDED.scanned_by, scanned_at = NOW()
  `
  return {
    asset_no: String(asset.asset_no), name: String(asset.name), again: line?.result === "FOUND", extra: !line, count_no: count.count_no,
    moved: Number(location || 0) !== Number((line ? line.expected_location_id : asset.location_id) || 0),
  }
}

export async function updateCountLine(id: number, input: Record<string, unknown>, userId: string) {
  await openCount(id)
  const line = (await sql`SELECT * FROM fa_count_lines_tbl WHERE id = ${Number(input.line_id)} AND count_id = ${id}`)[0]
  if (!line) throw new FixedAssetError("سطر الجرد غير موجود")
  const result = ["PENDING", "FOUND", "MISSING"].includes(String(input.result)) ? String(input.result) : String(line.result)
  const condition = input.condition === undefined ? line.condition : String(input.condition) in ASSET_CONDITIONS ? String(input.condition) : null
  const location = result !== "FOUND" ? null : input.found_location_id === undefined ? line.found_location_id ?? line.expected_location_id : optionalId(input.found_location_id)
  await sql`
    UPDATE fa_count_lines_tbl SET result = ${result}, condition = ${condition}, found_location_id = ${location},
      note = ${input.note === undefined ? line.note : text(input.note)}, scanned_by = ${userId}, scanned_at = CASE WHEN ${result} = 'PENDING' THEN NULL ELSE NOW() END
    WHERE id = ${Number(line.id)}
  `
  return { success: true }
}

/** إغلاق: ما لم يُفحص يصبح مفقوداً؛ وعند الطلب تُسجَّل حركة نقل لكل أصل وُجد في موقع آخر */
export async function closeCount(id: number, input: Record<string, unknown>, userId: string) {
  const count = await openCount(id)
  await sql`UPDATE fa_count_lines_tbl SET result = 'MISSING' WHERE count_id = ${id} AND result = 'PENDING'`
  let moved = 0
  if (input.apply_locations === true) {
    const rows = await sql`
      SELECT n.asset_id, n.found_location_id FROM fa_count_lines_tbl n JOIN fa_assets_tbl a ON a.id = n.asset_id
      WHERE n.count_id = ${id} AND n.result = 'FOUND' AND n.found_location_id IS NOT NULL AND n.found_location_id IS DISTINCT FROM a.location_id AND a.status <> 'DISPOSED'
    `
    for (const row of rows as any[]) {
      await transferAsset(Number(row.asset_id), { date: dateOnly(count.count_date), to_location_id: row.found_location_id, reason: `جرد ${count.count_no}` }, userId)
      moved++
    }
  }
  await sql`UPDATE fa_counts_tbl SET status = 'CLOSED', closed_by = ${userId}, closed_at = NOW() WHERE id = ${id}`
  const missing = Number((await sql`SELECT COUNT(*)::int AS count FROM fa_count_lines_tbl WHERE count_id = ${id} AND result = 'MISSING'`)[0].count)
  return { moved, missing }
}

export async function deleteCount(id: number) {
  await openCount(id)
  await sql`DELETE FROM fa_counts_tbl WHERE id = ${id}`
}
