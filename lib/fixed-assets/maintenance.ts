import sql from "@/lib/database"
import { localIsoDate } from "@/lib/local-date"
import { MAINTENANCE_TYPES } from "./constants"
import { dateOnly, FixedAssetError } from "./service"

// صيانة الأصول: خطط دورية (أو موعد واحد) وسجل ما نُفّذ. التكلفة هنا للمتابعة فقط ولا تُنشئ قيداً: الصيانة العادية مصروف
// بسندها المعتاد، والتحسين الذي يزيد عمر الأصل أو قدرته يُسجَّل "إضافة رأسمالية".

const text = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max) || null

export const addMonthsToDate = (date: string, months: number) => {
  const [year, month, day] = date.split("-").map(Number)
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0))
  return `${last.toISOString().slice(0, 8)}${String(Math.min(day, last.getUTCDate())).padStart(2, "0")}`
}

export async function listMaintenance(branchIds: number[], assetId: number | null = null) {
  const [plans, logs] = await Promise.all([
    sql`
      SELECT m.*, a.asset_no, a.name AS asset_name, l.name AS location_name,
        (SELECT MAX(done_date) FROM fa_maintenance_logs_tbl g WHERE g.maintenance_id = m.id) AS last_done_date
      FROM fa_maintenance_tbl m JOIN fa_assets_tbl a ON a.id = m.asset_id LEFT JOIN fa_locations_tbl l ON l.id = a.location_id
      WHERE a.branch_id = ANY(${branchIds}::int[]) AND (${assetId}::int IS NULL OR a.id = ${assetId}) AND a.status <> 'DISPOSED'
      ORDER BY m.is_active DESC, m.next_due_date NULLS LAST, m.id
    `,
    sql`
      SELECT g.*, a.asset_no, a.name AS asset_name FROM fa_maintenance_logs_tbl g JOIN fa_assets_tbl a ON a.id = g.asset_id
      WHERE a.branch_id = ANY(${branchIds}::int[]) AND (${assetId}::int IS NULL OR a.id = ${assetId})
      ORDER BY g.done_date DESC, g.id DESC LIMIT 500
    `,
  ])
  return { plans, logs }
}

export async function saveMaintenance(input: Record<string, unknown>, assetId: number, userId: string) {
  const title = text(input.title, 200)
  if (!title) throw new FixedAssetError("اكتب عمل الصيانة المطلوب")
  const every = input.every_months === "" || input.every_months == null ? null : Math.round(Number(input.every_months))
  if (every !== null && !(every > 0 && every <= 600)) throw new FixedAssetError("عدد أشهر التكرار غير صالح")
  const due = dateOnly(input.next_due_date)
  const active = input.is_active !== false
  if (active && !due) throw new FixedAssetError("حدد تاريخ الموعد القادم")
  const type = String(input.maintenance_type) in MAINTENANCE_TYPES ? String(input.maintenance_type) : "PREVENTIVE"
  const id = Number(input.id)
  if (id > 0) {
    const rows = await sql`
      UPDATE fa_maintenance_tbl SET title = ${title}, maintenance_type = ${type}, every_months = ${every}, next_due_date = ${due},
        vendor = ${text(input.vendor, 200)}, notes = ${text(input.notes, 1000)}, is_active = ${active}
      WHERE id = ${id} AND asset_id = ${assetId} RETURNING id
    `
    if (!rows.length) throw new FixedAssetError("موعد الصيانة غير موجود")
    return { id }
  }
  if ((await sql`SELECT status FROM fa_assets_tbl WHERE id = ${assetId}`)[0]?.status === "DISPOSED") throw new FixedAssetError("الأصل مستبعد")
  const row = (await sql`
    INSERT INTO fa_maintenance_tbl (asset_id, title, maintenance_type, every_months, next_due_date, vendor, notes, is_active, created_by)
    VALUES (${assetId}, ${title}, ${type}, ${every}, ${due}, ${text(input.vendor, 200)}, ${text(input.notes, 1000)}, ${active}, ${userId}) RETURNING id
  `)[0]
  return { id: Number(row.id) }
}

/** تسجيل تنفيذ: الخطة المتكررة ينتقل موعدها، وغير المتكررة تُغلق. بلا خطة ⇐ عمل غير مخطط (عطل) */
export async function completeMaintenance(input: Record<string, unknown>, assetId: number, userId: string) {
  const done = dateOnly(input.done_date) ?? localIsoDate()
  const cost = Number(input.cost || 0)
  if (!Number.isFinite(cost) || cost < 0) throw new FixedAssetError("تكلفة الصيانة غير صالحة")
  const planId = Number(input.maintenance_id)
  const plan = planId > 0 ? (await sql`SELECT * FROM fa_maintenance_tbl WHERE id = ${planId} AND asset_id = ${assetId} FOR UPDATE`)[0] : null
  if (planId > 0 && !plan) throw new FixedAssetError("موعد الصيانة غير موجود")
  const title = text(input.title, 200) ?? plan?.title
  if (!title) throw new FixedAssetError("اكتب عمل الصيانة المنفذ")
  await sql`
    INSERT INTO fa_maintenance_logs_tbl (maintenance_id, asset_id, title, done_date, cost, vendor, description, created_by)
    VALUES (${plan ? planId : null}, ${assetId}, ${title}, ${done}, ${cost}, ${text(input.vendor, 200) ?? plan?.vendor ?? null}, ${text(input.description, 1000)}, ${userId})
  `
  const next = plan?.every_months ? addMonthsToDate(done, Number(plan.every_months)) : null
  if (plan) await sql`UPDATE fa_maintenance_tbl SET next_due_date = ${next}, is_active = ${Boolean(next)} WHERE id = ${planId}`
  return { next_due_date: next }
}

export async function deleteMaintenance(id: number, assetId: number) {
  await sql`DELETE FROM fa_maintenance_tbl WHERE id = ${id} AND asset_id = ${assetId}`
}

/** ما يحتاج متابعة خلال 30 يوماً (أو فات موعده) */
export async function assetAlerts(branchIds: number[]) {
  const today = localIsoDate()
  return sql`
    SELECT * FROM (
      SELECT 'MAINTENANCE' AS kind, m.next_due_date AS due_date, m.title AS detail, a.id AS asset_id, a.asset_no, a.name AS asset_name
      FROM fa_maintenance_tbl m JOIN fa_assets_tbl a ON a.id = m.asset_id
      WHERE m.is_active AND m.next_due_date <= ${today}::date + 30 AND a.status <> 'DISPOSED' AND a.branch_id = ANY(${branchIds}::int[])
      UNION ALL
      SELECT 'WARRANTY', a.warranty_end_date, NULL, a.id, a.asset_no, a.name FROM fa_assets_tbl a
      WHERE a.warranty_end_date BETWEEN ${today}::date AND ${today}::date + 30 AND a.status <> 'DISPOSED' AND a.branch_id = ANY(${branchIds}::int[])
      UNION ALL
      SELECT 'DOCUMENT', d.expiry_date, COALESCE(NULLIF(d.description, ''), d.file_name), a.id, a.asset_no, a.name
      FROM fa_documents_tbl d JOIN fa_assets_tbl a ON a.id = d.asset_id
      WHERE d.expiry_date <= ${today}::date + 30 AND a.status <> 'DISPOSED' AND a.branch_id = ANY(${branchIds}::int[])
      UNION ALL
      -- عمر إنتاجي يوشك على الانتهاء: تُراجع تقديرات العمر والقيمة المتبقية قبل أن يُهلك كاملاً وهو مستخدم
      SELECT 'LIFE_END', bk.depreciation_end_date, NULL, a.id, a.asset_no, a.name
      FROM fa_books_tbl bk JOIN fa_assets_tbl a ON a.id = bk.asset_id
      WHERE bk.book_type = 'ACCOUNTING' AND a.status = 'ACTIVE' AND bk.depreciation_method <> 'NONE' AND bk.depreciation_end_date BETWEEN ${today}::date AND ${today}::date + 90
        AND a.branch_id = ANY(${branchIds}::int[])
    ) alerts ORDER BY due_date, asset_no LIMIT 200
  `
}
