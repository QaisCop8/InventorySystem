import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { AluError } from "@/lib/aluminium-systems"
import { costOpenings, ensureAluQuoteTables } from "@/lib/aluminium-quotes"
import { ensureAluCuttingTables } from "@/lib/aluminium-cutting"
import { getAvailableMainUnitQuantity } from "@/lib/inventory-availability"
import { ALU_WO_STAGES, aluWoStageIndex, flowProblems, itemFlow } from "@/lib/alu-production-flow"

// أوامر تصنيع الألمنيوم (المرحلة F — ~/.claude/plans/aluminium-profiles.md):
// أمر من المشروع (فتحات عرض السعر المعتمد) ⇐ حجز المواد (احتياج الفتحات − ما صُرف) ⇐ خطة القص (مرحلة E)
// ⇐ مراحل (قص، تخريم، تجميع، زجاج، جودة، تغليف) بسجل إنجاز/رفض وإعادة تصنيع ⇐ استلام جزئي للمخزون
// بسند انتاج بضاعة الموجود (lib/production-vouchers: صرف الخام + إدخال المنتج بكلفة آلية) ⇐ التسليم بإرسالية من طلبية المبيعات.
// لا جداول سندات جديدة: الكميات المستلمة تُقرأ من سندات الانتاج المرتبطة (المحذوف/الملغى لا يُحتسب).

export function ensureAluProductionTables() {
  return runSchemaOnce("lib/aluminium-production.ts#ensureAluProductionTables", async () => {
    await ensureAluQuoteTables()
    await ensureAluCuttingTables()
    await sql`
      CREATE TABLE IF NOT EXISTS alu_work_orders_tbl (
        id SERIAL PRIMARY KEY,
        wo_no VARCHAR(40) NOT NULL,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE RESTRICT,
        quote_id INTEGER REFERENCES alu_quotes_tbl(id) ON DELETE SET NULL,
        sales_order_id INTEGER, sales_order_number VARCHAR(60),
        cut_plan_id INTEGER REFERENCES alu_cut_plans_tbl(id) ON DELETE SET NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'planned',
        branch_id INTEGER,
        raw_store_id INTEGER NOT NULL, finished_store_id INTEGER NOT NULL,
        start_date DATE, due_date DATE,
        notes TEXT, close_reason VARCHAR(500),
        created_by TEXT, closed_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), closed_at TIMESTAMPTZ
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_work_orders_no_uq ON alu_work_orders_tbl (LOWER(wo_no))`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_work_order_items_tbl (
        id SERIAL PRIMARY KEY,
        work_order_id INTEGER NOT NULL REFERENCES alu_work_orders_tbl(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        opening_id INTEGER REFERENCES alu_openings_tbl(id) ON DELETE SET NULL,
        quote_line_id INTEGER,
        ref_code VARCHAR(30), description VARCHAR(300),
        sale_product_id INTEGER NOT NULL REFERENCES products(id),
        quantity NUMERIC(12,4) NOT NULL CHECK (quantity > 0),
        width_mm NUMERIC(10,1), height_mm NUMERIC(10,1),
        materials JSONB NOT NULL DEFAULT '[]'::jsonb,
        costs JSONB NOT NULL DEFAULT '{}'::jsonb
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_work_order_items_wo_idx ON alu_work_order_items_tbl (work_order_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_work_order_progress_tbl (
        id SERIAL PRIMARY KEY,
        work_order_id INTEGER NOT NULL REFERENCES alu_work_orders_tbl(id) ON DELETE CASCADE,
        item_id INTEGER NOT NULL REFERENCES alu_work_order_items_tbl(id) ON DELETE CASCADE,
        stage VARCHAR(20) NOT NULL,
        qty_done NUMERIC(12,4) NOT NULL DEFAULT 0,
        qty_rejected NUMERIC(12,4) NOT NULL DEFAULT 0,
        reason VARCHAR(500),
        user_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_work_order_progress_item_idx ON alu_work_order_progress_tbl (work_order_id, item_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_work_order_receipts_tbl (
        id SERIAL PRIMARY KEY,
        work_order_id INTEGER NOT NULL REFERENCES alu_work_orders_tbl(id) ON DELETE CASCADE,
        status VARCHAR(10) NOT NULL DEFAULT 'pending',
        production_voucher_id INTEGER,
        lines JSONB NOT NULL DEFAULT '[]'::jsonb,
        vch_date DATE NOT NULL,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_work_order_receipts_wo_idx ON alu_work_order_receipts_tbl (work_order_id)`
  })
}

const num = (value: unknown, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? n : fallback }
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null
const round = (value: number) => Math.round(value * 1e6) / 1e6
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const ACTIVE = ["planned", "in_progress"]

/** المستلَم لكل سطر: إيصالات قيد التنفيذ + المرتبطة بسند انتاج موجود غير ملغى (حذف السند من شاشته يعيد الكمية) */
export async function receivedByItem(workOrderIds: number[]) {
  const rows = await sql`
    SELECT (l->>'item_id')::int AS item_id, SUM((l->>'quantity')::numeric) AS quantity
    FROM alu_work_order_receipts_tbl r
    CROSS JOIN LATERAL jsonb_array_elements(r.lines) l
    LEFT JOIN production_vouchers_tbl pv ON pv.id = r.production_voucher_id
    WHERE r.work_order_id = ANY(${workOrderIds}::int[]) AND (r.status = 'pending' OR (pv.id IS NOT NULL AND pv.status <> 3))
    GROUP BY 1` as any[]
  return new Map(rows.map((row) => [Number(row.item_id), num(row.quantity)]))
}
async function progressByItem(workOrderId: number) {
  const rows = await sql`SELECT item_id, stage, qty_done, qty_rejected FROM alu_work_order_progress_tbl WHERE work_order_id = ${workOrderId}` as any[]
  const map = new Map<number, any[]>()
  for (const row of rows) map.set(Number(row.item_id), [...(map.get(Number(row.item_id)) || []), row])
  return map
}
async function lockWorkOrder(id: number) {
  const [order] = await sql`SELECT * FROM alu_work_orders_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!order) throw new AluError("أمر التصنيع غير موجود", 404)
  return order
}
async function logProject(projectId: number, action: string, ref: string, changes: Record<string, unknown>, reason: string | null, userId: string) {
  await sql`INSERT INTO alu_project_revisions_tbl (project_id, entity, action, ref, changes, reason, user_id)
    VALUES (${projectId}, 'work_order', ${action}, ${ref}, ${JSON.stringify(changes)}::jsonb, ${reason}, ${userId})`
}
export async function moveProject(projectId: number, to: "production" | "installation" | "completed", from: string[], userId: string, reason = "أمر التصنيع") {
  const [row] = await sql`UPDATE alu_projects_tbl p SET status = ${to}, updated_at = NOW() FROM (SELECT status AS old FROM alu_projects_tbl WHERE id = ${projectId}) o
    WHERE p.id = ${projectId} AND p.status = ANY(${from}::text[]) RETURNING o.old` as any[]
  if (row) await sql`INSERT INTO alu_project_revisions_tbl (project_id, entity, action, changes, reason, user_id)
    VALUES (${projectId}, 'project', 'status', ${JSON.stringify({ status: [row.old, to] })}::jsonb, ${reason}, ${userId})`
}

// منتهٍ تلقائياً (باستلام كل الكميات، بلا سبب إغلاق يدوي): يعود «قيد التصنيع» إن نقص المستلَم لاحقاً
const autoCompleted = (order: any) => order?.status === "completed" && !order.close_reason

/** حالة الأمر من التقدم والاستلام: منتهي عند استلام كل الكميات، قيد التصنيع عند أول حركة */
async function refreshStatus(id: number, userId: string) {
  const [order] = await sql`SELECT * FROM alu_work_orders_tbl WHERE id = ${id}` as any[]
  if (!order || !(ACTIVE.includes(order.status) || autoCompleted(order))) return
  const items = await sql`SELECT id, quantity FROM alu_work_order_items_tbl WHERE work_order_id = ${id}` as any[]
  const received = await receivedByItem([id])
  const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM alu_work_order_progress_tbl WHERE work_order_id = ${id}` as any[]
  const allReceived = items.length > 0 && items.every((item) => (received.get(Number(item.id)) || 0) >= num(item.quantity) - 1e-9)
  const next = allReceived ? "completed" : count > 0 || received.size ? "in_progress" : "planned"
  if (next === order.status) return
  await sql`UPDATE alu_work_orders_tbl SET status = ${next}, closed_at = ${next === "completed" ? new Date() : null}, closed_by = ${next === "completed" ? userId : null}, updated_at = NOW() WHERE id = ${id}`
  if (next === "completed") await finishProjectIfDone(Number(order.project_id), userId)
  else if (order.status === "completed") await moveProject(Number(order.project_id), "production", ["installation"], userId, "حذف/إلغاء سند انتاج من أمر التصنيع")
}

/**
 * حذف سند الانتاج أو إلغاؤه من شاشته يُنقص المستلَم (receivedByItem) دون المرور بهذا الملف: الأوامر المنتهية تلقائياً
 * وقد نقص مستلَمها تعود «قيد التصنيع» (فيُستلم الباقي من جديد). يُستدعى قبل القراءة والاستلام.
 */
export async function reconcileAluWorkOrders(userId: string, id?: number) {
  const orders = await sql`SELECT w.id FROM alu_work_orders_tbl w WHERE w.status = 'completed' AND w.close_reason IS NULL
    AND (${id ?? null}::int IS NULL OR w.id = ${id ?? null}::int)
    AND EXISTS (SELECT 1 FROM alu_work_order_receipts_tbl r LEFT JOIN production_vouchers_tbl pv ON pv.id = r.production_voucher_id
      WHERE r.work_order_id = w.id AND r.status = 'linked' AND (pv.id IS NULL OR pv.status = 3))` as any[]
  for (const order of orders) await refreshStatus(Number(order.id), userId)
  return orders.length
}
async function finishProjectIfDone(projectId: number, userId: string) {
  const [open] = await sql`SELECT COUNT(*)::int AS count FROM alu_work_orders_tbl WHERE project_id = ${projectId} AND status = ANY(${ACTIVE}::text[])` as any[]
  if (open.count) return
  // فتحات العرض المعتمد التي لم يصدر لها أمر تصنيع بعد ⇐ المشروع ما زال قيد التصنيع
  const [pending] = await sql`
    SELECT COUNT(*)::int AS count FROM alu_quote_lines_tbl l JOIN alu_quotes_tbl q ON q.id = l.quote_id
    WHERE q.project_id = ${projectId} AND q.status IN ('approved', 'converting', 'converted') AND l.line_type = 'opening'
      AND NOT EXISTS (SELECT 1 FROM alu_work_order_items_tbl i JOIN alu_work_orders_tbl w ON w.id = i.work_order_id WHERE i.opening_id = l.opening_id AND w.status <> 'cancelled')` as any[]
  if (!pending.count) await moveProject(projectId, "installation", ["production"], userId)
}

// ── القراءة ──
export async function listAluWorkOrders() {
  await ensureAluProductionTables()
  const orders = await sql`
    SELECT w.id, w.wo_no, w.project_id, w.status, w.start_date::text AS start_date, w.due_date::text AS due_date, w.sales_order_number, w.created_at,
      p.code AS project_code, p.name AS project_name, a.name AS customer_name, c.plan_no AS cut_plan_no, c.status AS cut_plan_status,
      (SELECT COUNT(*)::int FROM alu_work_order_items_tbl i WHERE i.work_order_id = w.id) AS items_count,
      (SELECT COALESCE(SUM(i.quantity), 0) FROM alu_work_order_items_tbl i WHERE i.work_order_id = w.id) AS total_qty
    FROM alu_work_orders_tbl w JOIN alu_projects_tbl p ON p.id = w.project_id LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN alu_cut_plans_tbl c ON c.id = w.cut_plan_id
    ORDER BY w.id DESC` as any[]
  if (!orders.length) return []
  const ids = orders.map((row) => Number(row.id))
  const received = await receivedByItem(ids)
  const items = await sql`SELECT id, work_order_id, quantity FROM alu_work_order_items_tbl WHERE work_order_id = ANY(${ids}::int[])` as any[]
  const progress = await sql`SELECT work_order_id, item_id, stage, qty_done, qty_rejected FROM alu_work_order_progress_tbl WHERE work_order_id = ANY(${ids}::int[])` as any[]
  return orders.map((order) => {
    let ready = 0, got = 0
    for (const item of items.filter((row) => Number(row.work_order_id) === Number(order.id))) {
      ready += itemFlow(num(item.quantity), progress.filter((row) => Number(row.item_id) === Number(item.id))).ready
      got += received.get(Number(item.id)) || 0
    }
    return { ...order, ready_qty: round(ready), received_qty: round(got) }
  })
}

export async function getAluWorkOrder(id: number) {
  await ensureAluProductionTables()
  const [order] = await sql`
    SELECT w.*, w.start_date::text AS start_date, w.due_date::text AS due_date, p.code AS project_code, p.name AS project_name, p.status AS project_status,
      a.name AS customer_name, q.quote_no, q.revision AS quote_revision, c.plan_no AS cut_plan_no, c.status AS cut_plan_status,
      wr.warehouse_name AS raw_store_name, wf.warehouse_name AS finished_store_name, uc.full_name AS created_by_name, ux.full_name AS closed_by_name
    FROM alu_work_orders_tbl w JOIN alu_projects_tbl p ON p.id = w.project_id LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN alu_quotes_tbl q ON q.id = w.quote_id LEFT JOIN alu_cut_plans_tbl c ON c.id = w.cut_plan_id
    LEFT JOIN warehouses wr ON wr.id = w.raw_store_id LEFT JOIN warehouses wf ON wf.id = w.finished_store_id
    LEFT JOIN user_settings uc ON uc.user_id::text = w.created_by LEFT JOIN user_settings ux ON ux.user_id::text = w.closed_by
    WHERE w.id = ${id}` as any[]
  if (!order) return null
  const rawItems = await sql`
    SELECT i.*, pr.product_code AS sale_product_code, pr.product_name AS sale_product_name
    FROM alu_work_order_items_tbl i JOIN products pr ON pr.id = i.sale_product_id WHERE i.work_order_id = ${id} ORDER BY i.sort_order, i.id` as any[]
  const progress = await progressByItem(id)
  const received = await receivedByItem([id])
  const items = rawItems.map((item) => {
    const flow = itemFlow(num(item.quantity), progress.get(Number(item.id)) || [])
    return { ...item, flow, received: received.get(Number(item.id)) || 0 }
  })
  const log = await sql`
    SELECT g.id, g.item_id, g.stage, g.qty_done, g.qty_rejected, g.reason, g.created_at, i.ref_code, u.full_name AS user_name
    FROM alu_work_order_progress_tbl g JOIN alu_work_order_items_tbl i ON i.id = g.item_id LEFT JOIN user_settings u ON u.user_id::text = g.user_id
    WHERE g.work_order_id = ${id} ORDER BY g.id DESC LIMIT 500` as any[]
  const receipts = await sql`
    SELECT r.id, r.status, r.lines, r.vch_date::text AS vch_date, r.created_at, r.production_voucher_id, pv.code AS production_code, pv.status AS production_status,
      u.full_name AS user_name
    FROM alu_work_order_receipts_tbl r LEFT JOIN production_vouchers_tbl pv ON pv.id = r.production_voucher_id LEFT JOIN user_settings u ON u.user_id::text = r.created_by
    WHERE r.work_order_id = ${id} ORDER BY r.id DESC` as any[]
  // التسليم: من طلبية المبيعات المحوّلة من العرض (إرساليات من شاشة المبيعات تُحدّث delivered_quantity)
  const delivery = order.sales_order_id ? await sql`
    SELECT oi.product_id, SUM(oi.quantity) AS quantity, SUM(COALESCE(oi.delivered_quantity, 0)) AS delivered
    FROM order_items oi WHERE oi.order_id = ${order.sales_order_id} GROUP BY oi.product_id`.catch(() => []) as any[] : []
  return { ...order, items, log, receipts, delivery, materials: await materialRequirements(order, items) }
}

/** احتياج المواد: لكل صنف = Σ (لكل وحدة × الكمية المتبقية للاستلام) مقابل رصيد مستودع الخام والمحجوز لأوامر أخرى نشطة */
async function materialRequirements(order: any, items: any[]) {
  const map = new Map<number, { product_id: number; product_code: string; product_name: string; unit_name: string; role: string; required: number; remaining: number }>()
  for (const item of items) {
    const remaining = Math.max(0, num(item.quantity) - num(item.received))
    for (const material of item.materials || []) {
      const key = Number(material.product_id)
      const entry = map.get(key) || { product_id: key, product_code: material.product_code, product_name: material.product_name, unit_name: material.unit_name || "", role: material.role, required: 0, remaining: 0 }
      entry.required += num(material.per_unit) * num(item.quantity)
      entry.remaining += num(material.per_unit) * remaining
      map.set(key, entry)
    }
  }
  if (!map.size) return []
  const productIds = [...map.keys()]
  const others = await reservedByOthers(productIds, Number(order.raw_store_id), Number(order.id))
  const today = new Date().toISOString().slice(0, 10)
  const active = ACTIVE.includes(order.status)
  const rows = []
  for (const entry of map.values()) {
    const available = await getAvailableMainUnitQuantity({ item_id: entry.product_id, unit_id: null, store_id: Number(order.raw_store_id), voucher_date: today }).catch(() => 0)
    const reservedOthers = others.get(entry.product_id) || 0
    const remaining = active ? entry.remaining : 0
    rows.push({ ...entry, required: round(entry.required), remaining: round(remaining), available: round(available), reserved_others: round(reservedOthers),
      shortage: round(Math.max(0, remaining + reservedOthers - available)) })
  }
  return rows.sort((a, b) => (a.role === b.role ? String(a.product_code).localeCompare(String(b.product_code)) : String(a.role).localeCompare(String(b.role))))
}
/** المحجوز لأوامر التصنيع النشطة الأخرى على نفس مستودع الخام (المتبقي غير المستلَم) */
export async function reservedByOthers(productIds: number[], storeId: number, exceptOrderId = 0) {
  const orders = await sql`SELECT id FROM alu_work_orders_tbl WHERE status = ANY(${ACTIVE}::text[]) AND raw_store_id = ${storeId} AND id <> ${exceptOrderId}` as any[]
  const result = new Map<number, number>()
  if (!orders.length) return result
  const ids = orders.map((row) => Number(row.id))
  const received = await receivedByItem(ids)
  const items = await sql`SELECT id, quantity, materials FROM alu_work_order_items_tbl WHERE work_order_id = ANY(${ids}::int[])` as any[]
  for (const item of items) {
    const remaining = Math.max(0, num(item.quantity) - (received.get(Number(item.id)) || 0))
    for (const material of item.materials || []) {
      const key = Number(material.product_id)
      if (productIds.includes(key)) result.set(key, (result.get(key) || 0) + num(material.per_unit) * remaining)
    }
  }
  return result
}

/** بيانات أمر جديد: المشاريع التي لها عرض معتمد/محوّل وفتحاته غير الموجودة في أمر نشط + خطط القص */
export async function aluWorkOrderMeta() {
  await ensureAluProductionTables()
  const quotes = await sql`
    SELECT DISTINCT ON (q.project_id) q.id, q.project_id, q.quote_no, q.revision, q.status, q.sales_order_id, q.sales_order_number, p.code AS project_code, p.name AS project_name
    FROM alu_quotes_tbl q JOIN alu_projects_tbl p ON p.id = q.project_id
    WHERE q.status IN ('approved', 'converting', 'converted') AND p.status NOT IN ('cancelled', 'completed')
    ORDER BY q.project_id, q.revision DESC, q.id DESC` as any[]
  if (!quotes.length) return { projects: [] }
  const lines = await sql`
    SELECT l.id, l.quote_id, l.opening_id, l.ref_code, l.description, l.quantity, l.width_mm, l.height_mm, l.sale_product_id, l.calc_errors, pr.product_name AS sale_product_name,
      EXISTS (SELECT 1 FROM alu_work_order_items_tbl i JOIN alu_work_orders_tbl w ON w.id = i.work_order_id
              WHERE i.opening_id = l.opening_id AND w.status <> 'cancelled') AS in_order
    FROM alu_quote_lines_tbl l LEFT JOIN products pr ON pr.id = l.sale_product_id
    WHERE l.quote_id = ANY(${quotes.map((row) => Number(row.id))}::int[]) AND l.line_type = 'opening' ORDER BY l.quote_id, l.sort_order` as any[]
  const plans = await sql`SELECT id, project_id, plan_no, status FROM alu_cut_plans_tbl WHERE status <> 'cancelled' AND project_id = ANY(${quotes.map((row) => Number(row.project_id))}::int[]) ORDER BY id DESC` as any[]
  return {
    projects: quotes.map((quote) => ({
      ...quote,
      lines: lines.filter((line) => Number(line.quote_id) === Number(quote.id)),
      cut_plans: plans.filter((plan) => Number(plan.project_id) === Number(quote.project_id)),
    })),
  }
}

// ── الكتابة (داخل withTenantTransaction) ──
export async function createAluWorkOrder(input: Record<string, any>, userId: string, branchId: number | null) {
  const projectId = Number(input.project_id) || 0
  const [project] = await sql`SELECT id, code, status FROM alu_projects_tbl WHERE id = ${projectId} FOR UPDATE` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  if (["cancelled", "completed"].includes(project.status)) throw new AluError("المشروع ملغى أو منجز")
  const [quote] = await sql`SELECT * FROM alu_quotes_tbl WHERE project_id = ${projectId} AND status IN ('approved', 'converting', 'converted') ORDER BY revision DESC, id DESC LIMIT 1` as any[]
  if (!quote) throw new AluError("لا يوجد عرض سعر معتمد للمشروع — اعتمد العرض أولاً")
  const rawStore = Number(input.raw_store_id) || 0, finishedStore = Number(input.finished_store_id) || 0
  if (!rawStore || !finishedStore) throw new AluError("اختر مستودع المواد الخام ومستودع المنتجات الجاهزة")
  const stores = await sql`SELECT id FROM warehouses WHERE id = ANY(${[rawStore, finishedStore]}::int[]) AND COALESCE(status, 1) <> 3` as any[]
  if (stores.length !== new Set([rawStore, finishedStore]).size) throw new AluError("المستودع غير موجود أو موقوف")
  const wanted = Array.isArray(input.line_ids) ? input.line_ids.map(Number).filter((value: number) => value > 0) : []
  const lines = (await sql`SELECT * FROM alu_quote_lines_tbl WHERE quote_id = ${quote.id} AND line_type = 'opening' ORDER BY sort_order` as any[])
    .filter((line) => !wanted.length || wanted.includes(Number(line.id)))
  if (!lines.length) throw new AluError("اختر فتحة واحدة على الأقل")
  const busy = await sql`SELECT i.ref_code, w.wo_no FROM alu_work_order_items_tbl i JOIN alu_work_orders_tbl w ON w.id = i.work_order_id
    WHERE w.status <> 'cancelled' AND i.opening_id = ANY(${lines.map((line) => Number(line.opening_id))}::int[])` as any[]
  if (busy.length) throw new AluError(`فتحات موجودة في أمر تصنيع آخر: ${busy.map((row) => `${row.ref_code} (${row.wo_no})`).join("، ")}`)
  const missingProduct = lines.filter((line) => !line.sale_product_id).map((line) => line.ref_code)
  if (missingProduct.length) throw new AluError(`حدد صنف البيع (المنتَج) في عرض السعر للفتحات: ${missingProduct.join("، ")}`)
  const openings = await sql`SELECT * FROM alu_openings_tbl WHERE id = ANY(${lines.map((line) => Number(line.opening_id))}::int[])` as any[]
  if (openings.length !== lines.length) throw new AluError("بعض فتحات العرض حُذفت من المشروع — راجع عرض السعر")
  const date = new Date().toISOString().slice(0, 10)
  const costed = new Map((await costOpenings(openings, date)).map((row) => [Number(row.opening.id), row]))
  const problems: string[] = []
  const items = lines.map((line) => {
    const row = costed.get(Number(line.opening_id))!
    if (row.error || !row.result) { problems.push(`${line.ref_code}: ${row.error || "خطأ في الحساب"}`); return null }
    const quantity = num(row.result.opening.quantity) || 1
    const materials = new Map<number, any>()
    for (const calc of row.result.lines) {
      if (calc.error) { problems.push(`${line.ref_code} — ${calc.label || calc.product_name}: ${calc.error}`); continue }
      const perUnit = num(calc.main_qty) * (1 + num(calc.waste_percent) / 100) / quantity
      if (!(perUnit > 0)) continue
      const entry = materials.get(calc.product_id) || { product_id: calc.product_id, product_code: calc.product_code, product_name: calc.product_name, unit_name: calc.main_unit_name || "", role: calc.role, per_unit: 0 }
      entry.per_unit = round(entry.per_unit + perUnit)
      materials.set(calc.product_id, entry)
    }
    const totals = row.result.totals
    return { line, quantity: num(line.quantity) || quantity, materials: [...materials.values()],
      costs: { overhead: round(num(totals?.manufacturing) / quantity), labor: round(num(totals?.labor) / quantity) } }
  })
  if (problems.length) throw new AluError(`أخطاء في حساب المواد — صحّح النظام أو الفتحة:\n${problems.join("\n")}`)
  const cutPlanId = Number(input.cut_plan_id) || null
  if (cutPlanId) {
    const [plan] = await sql`SELECT project_id, status FROM alu_cut_plans_tbl WHERE id = ${cutPlanId}` as any[]
    if (!plan || Number(plan.project_id) !== projectId || plan.status === "cancelled") throw new AluError("خطة القص غير صالحة لهذا المشروع")
  }
  const [seq] = await sql`SELECT COUNT(*)::int + 1 AS n FROM alu_work_orders_tbl WHERE project_id = ${projectId}` as any[]
  let woNo = `${project.code}-W${seq.n}`
  for (let i = 1; (await sql`SELECT 1 FROM alu_work_orders_tbl WHERE LOWER(wo_no) = LOWER(${woNo})` as any[]).length; i++) woNo = `${project.code}-W${seq.n + i}`
  const [order] = await sql`
    INSERT INTO alu_work_orders_tbl (wo_no, project_id, quote_id, sales_order_id, sales_order_number, cut_plan_id, branch_id, raw_store_id, finished_store_id, start_date, due_date, notes, created_by)
    VALUES (${woNo}, ${projectId}, ${quote.id}, ${quote.sales_order_id ?? null}, ${quote.sales_order_number ?? null}, ${cutPlanId}, ${branchId}, ${rawStore}, ${finishedStore},
      ${isoDate(input.start_date) || date}, ${isoDate(input.due_date)}, ${text(input.notes, 2000)}, ${userId})
    RETURNING id` as any[]
  let sort = 0
  for (const item of items as any[]) {
    await sql`INSERT INTO alu_work_order_items_tbl (work_order_id, sort_order, opening_id, quote_line_id, ref_code, description, sale_product_id, quantity, width_mm, height_mm, materials, costs)
      VALUES (${order.id}, ${++sort}, ${item.line.opening_id}, ${item.line.id}, ${item.line.ref_code}, ${text(item.line.description, 300)}, ${item.line.sale_product_id}, ${item.quantity},
        ${item.line.width_mm}, ${item.line.height_mm}, ${JSON.stringify(item.materials)}::jsonb, ${JSON.stringify(item.costs)}::jsonb)`
  }
  await logProject(projectId, "create", woNo, { openings: lines.map((line) => line.ref_code) }, null, userId)
  await moveProject(projectId, "production", ["lead", "measuring", "quoted", "approved"], userId)
  return Number(order.id)
}

export async function updateAluWorkOrder(id: number, input: Record<string, any>) {
  const order = await lockWorkOrder(id)
  if (!ACTIVE.includes(order.status)) throw new AluError("لا يمكن تعديل أمر منتهٍ أو ملغى")
  const cutPlanId = input.cut_plan_id === undefined ? order.cut_plan_id : Number(input.cut_plan_id) || null
  if (cutPlanId && cutPlanId !== order.cut_plan_id) {
    const [plan] = await sql`SELECT project_id, status FROM alu_cut_plans_tbl WHERE id = ${cutPlanId}` as any[]
    if (!plan || Number(plan.project_id) !== Number(order.project_id) || plan.status === "cancelled") throw new AluError("خطة القص غير صالحة لهذا المشروع")
  }
  let rawStore = Number(order.raw_store_id), finishedStore = Number(order.finished_store_id)
  if (input.raw_store_id !== undefined || input.finished_store_id !== undefined) {
    rawStore = Number(input.raw_store_id ?? rawStore) || 0; finishedStore = Number(input.finished_store_id ?? finishedStore) || 0
    if (!rawStore || !finishedStore) throw new AluError("اختر مستودع المواد الخام ومستودع المنتجات الجاهزة")
  }
  await sql`UPDATE alu_work_orders_tbl SET cut_plan_id = ${cutPlanId}, raw_store_id = ${rawStore}, finished_store_id = ${finishedStore},
    start_date = ${input.start_date === undefined ? order.start_date : isoDate(input.start_date)}, due_date = ${input.due_date === undefined ? order.due_date : isoDate(input.due_date)},
    notes = ${input.notes === undefined ? order.notes : text(input.notes, 2000)}, updated_at = NOW() WHERE id = ${id}`
}

/** تسجيل إنجاز/رفض: [{ item_id, stage, qty_done, qty_rejected, reason }] — الرفض يحتاج سبباً ويعيد القطعة للتصنيع من أول مرحلة */
export async function recordAluProgress(id: number, entries: any[], userId: string) {
  const order = await lockWorkOrder(id)
  if (!ACTIVE.includes(order.status)) throw new AluError("الأمر منتهٍ أو ملغى")
  if (!Array.isArray(entries) || !entries.length) throw new AluError("لا توجد كميات للتسجيل")
  const items = new Map((await sql`SELECT * FROM alu_work_order_items_tbl WHERE work_order_id = ${id} FOR UPDATE` as any[]).map((row) => [Number(row.id), row]))
  const progress = await progressByItem(id)
  const received = await receivedByItem([id])
  let written = 0
  for (const raw of entries) {
    const item = items.get(Number(raw?.item_id))
    if (!item) throw new AluError("سطر الأمر غير موجود")
    const stageIndex = aluWoStageIndex(raw?.stage)
    if (stageIndex < 0) throw new AluError("مرحلة غير معروفة")
    const done = round(num(raw.qty_done)), rejected = round(num(raw.qty_rejected))
    if (done < 0 || rejected < 0) throw new AluError("الكمية لا تكون سالبة")
    if (!done && !rejected) continue
    const reason = text(raw.reason, 500)
    if (rejected > 0 && !reason) throw new AluError(`${item.ref_code}: سبب الرفض مطلوب`)
    const stage = ALU_WO_STAGES[stageIndex]
    const before = itemFlow(num(item.quantity), progress.get(Number(item.id)) || [])
    if (done + rejected > before.waiting[stageIndex] + 1e-9) throw new AluError(`${item.ref_code} — ${stage.label}: المتاح للمرحلة ${before.waiting[stageIndex]} فقط`)
    const entry = { item_id: item.id, stage: stage.value, qty_done: done, qty_rejected: rejected }
    const after = itemFlow(num(item.quantity), [...(progress.get(Number(item.id)) || []), entry])
    const problems = flowProblems(after, received.get(Number(item.id)) || 0)
    if (problems.length) throw new AluError(`${item.ref_code}: ${problems[0]}`)
    await sql`INSERT INTO alu_work_order_progress_tbl (work_order_id, item_id, stage, qty_done, qty_rejected, reason, user_id)
      VALUES (${id}, ${item.id}, ${stage.value}, ${done}, ${rejected}, ${reason}, ${userId})`
    progress.set(Number(item.id), [...(progress.get(Number(item.id)) || []), entry])
    written++
  }
  if (!written) throw new AluError("لا توجد كميات للتسجيل")
  await refreshStatus(id, userId)
  return written
}

/** التراجع عن حركة مرحلة (خطأ إدخال) — يُرفض إن صارت أي مرحلة سالبة أو قلّ الجاهز عن المستلَم */
export async function undoAluProgress(id: number, progressId: number, userId: string) {
  const order = await lockWorkOrder(id)
  if (!ACTIVE.includes(order.status)) throw new AluError("الأمر منتهٍ أو ملغى")
  const [row] = await sql`SELECT g.*, i.quantity, i.ref_code FROM alu_work_order_progress_tbl g JOIN alu_work_order_items_tbl i ON i.id = g.item_id WHERE g.id = ${progressId} AND g.work_order_id = ${id}` as any[]
  if (!row) throw new AluError("الحركة غير موجودة", 404)
  const rest = (await sql`SELECT stage, qty_done, qty_rejected FROM alu_work_order_progress_tbl WHERE item_id = ${row.item_id} AND id <> ${progressId}` as any[])
  const received = await receivedByItem([id])
  const problems = flowProblems(itemFlow(num(row.quantity), rest), received.get(Number(row.item_id)) || 0)
  if (problems.length) throw new AluError(`${row.ref_code}: لا يمكن التراجع — ${problems[0]}. تراجع عن الحركات اللاحقة أولاً`)
  await sql`DELETE FROM alu_work_order_progress_tbl WHERE id = ${progressId}`
  await refreshStatus(id, userId)
}

/**
 * حجز استلام للمخزون (داخل معاملة): يتحقق من الجاهز − المستلَم لكل سطر ويكتب إيصالاً «pending» يُحتسب فوراً
 * (يمنع الاستلام المزدوج)، ويُرجع بيانات سند الانتاج. السند يُحفظ خارج المعاملة (معالجات سندات المخزون) ثم finish/drop.
 */
export async function claimAluReceipt(id: number, input: Record<string, any>, userId: string) {
  let order = await lockWorkOrder(id)
  if (autoCompleted(order) && await reconcileAluWorkOrders(userId, id)) order = await lockWorkOrder(id)
  if (!ACTIVE.includes(order.status)) throw new AluError("الأمر منتهٍ أو ملغى")
  const date = isoDate(input.vch_date)
  if (!date) throw new AluError("التاريخ غير صالح")
  const items = new Map((await sql`SELECT * FROM alu_work_order_items_tbl WHERE work_order_id = ${id}` as any[]).map((row) => [Number(row.id), row]))
  const progress = await progressByItem(id)
  const received = await receivedByItem([id])
  const lines: { item_id: number; quantity: number }[] = []
  for (const raw of Array.isArray(input.lines) ? input.lines : []) {
    const item = items.get(Number(raw?.item_id))
    const quantity = round(num(raw?.quantity))
    if (!item || !(quantity > 0)) continue
    const ready = itemFlow(num(item.quantity), progress.get(Number(item.id)) || []).ready - (received.get(Number(item.id)) || 0)
    if (quantity > ready + 1e-9) throw new AluError(`${item.ref_code}: الجاهز للاستلام ${round(ready)} فقط (أنهِ كل المراحل أولاً)`)
    lines.push({ item_id: Number(item.id), quantity })
  }
  if (!lines.length) throw new AluError("أدخل كمية مستلمة لسطر واحد على الأقل")
  const [receipt] = await sql`INSERT INTO alu_work_order_receipts_tbl (work_order_id, status, lines, vch_date, created_by)
    VALUES (${id}, 'pending', ${JSON.stringify(lines)}::jsonb, ${date}, ${userId}) RETURNING id` as any[]
  // سند الانتاج: المنتَج = صنف البيع لكل فتحة، الخام = المواد لكل وحدة × الكمية، والتكاليف = تصنيع وعمالة النظام
  const produced = new Map<number, number>(), rawQty = new Map<number, number>()
  let overhead = 0, labor = 0
  for (const line of lines) {
    const item = items.get(line.item_id)
    produced.set(Number(item.sale_product_id), round((produced.get(Number(item.sale_product_id)) || 0) + line.quantity))
    for (const material of item.materials || []) rawQty.set(Number(material.product_id), round((rawQty.get(Number(material.product_id)) || 0) + num(material.per_unit) * line.quantity))
    overhead += num(item.costs?.overhead) * line.quantity
    labor += num(item.costs?.labor) * line.quantity
  }
  const refs = lines.map((line) => `${items.get(line.item_id).ref_code}×${line.quantity}`).join("، ")
  return {
    receiptId: Number(receipt.id),
    payload: {
      vch_date: date, finished_store_id: Number(order.finished_store_id), raw_store_id: Number(order.raw_store_id), auto_cost: true,
      note: `أمر تصنيع ألمنيوم ${order.wo_no}: ${refs}`.slice(0, 1000),
      produced: [...produced].map(([itemId, quantity]) => ({ item_id: itemId, quantity, price: 0, expiry_date: null, batch_no: "", note: order.wo_no })),
      raw: [...rawQty].map(([itemId, quantity]) => ({ item_id: itemId, quantity, price: 0, expiry_date: null, batch_no: "", note: "", source_line: 0, standard_quantity: quantity })),
      costs: [
        ...(overhead > 0 ? [{ cost_type: "overhead", description: `تكلفة تصنيع ${order.wo_no}`, amount: round(overhead), source_line: null }] : []),
        ...(labor > 0 ? [{ cost_type: "labor", description: `عمالة ${order.wo_no}`, amount: round(labor), source_line: null }] : []),
      ],
    },
  }
}
export async function finishAluReceipt(receiptId: number, productionId: number, userId: string) {
  const [receipt] = await sql`UPDATE alu_work_order_receipts_tbl SET status = 'linked', production_voucher_id = ${productionId} WHERE id = ${receiptId} RETURNING work_order_id` as any[]
  if (receipt) await refreshStatus(Number(receipt.work_order_id), userId)
}
export async function dropAluReceipt(receiptId: number) {
  await sql`DELETE FROM alu_work_order_receipts_tbl WHERE id = ${receiptId} AND status = 'pending'`
}

/** إغلاق يدوي (إنتاج جزئي نهائي): يحرر حجز المواد المتبقي */
export async function closeAluWorkOrder(id: number, reason: string, userId: string) {
  const order = await lockWorkOrder(id)
  if (!ACTIVE.includes(order.status)) throw new AluError("الأمر منتهٍ أو ملغى")
  if (!text(reason, 500)) throw new AluError("سبب الإغلاق مطلوب")
  const [pending] = await sql`SELECT COUNT(*)::int AS count FROM alu_work_order_receipts_tbl WHERE work_order_id = ${id} AND status = 'pending'` as any[]
  if (pending.count) throw new AluError("يوجد استلام قيد التنفيذ — انتظر انتهاءه")
  await sql`UPDATE alu_work_orders_tbl SET status = 'completed', close_reason = ${text(reason, 500)}, closed_by = ${userId}, closed_at = NOW(), updated_at = NOW() WHERE id = ${id}`
  await logProject(Number(order.project_id), "close", order.wo_no, {}, text(reason, 500), userId)
  await finishProjectIfDone(Number(order.project_id), userId)
}
/** إلغاء: فقط إن لم يُستلم شيء للمخزون (سندات انتاج قائمة) */
export async function cancelAluWorkOrder(id: number, reason: string, userId: string) {
  const order = await lockWorkOrder(id)
  if (!ACTIVE.includes(order.status)) throw new AluError("الأمر منتهٍ أو ملغى")
  if (!text(reason, 500)) throw new AluError("سبب الإلغاء مطلوب")
  if ((await receivedByItem([id])).size) throw new AluError("استُلمت كميات للمخزون بسندات انتاج — احذف/ألغِ السندات أو أغلق الأمر بدلاً من إلغائه")
  await sql`UPDATE alu_work_orders_tbl SET status = 'cancelled', close_reason = ${text(reason, 500)}, closed_by = ${userId}, closed_at = NOW(), updated_at = NOW() WHERE id = ${id}`
  await logProject(Number(order.project_id), "cancel", order.wo_no, {}, text(reason, 500), userId)
}
/** حذف: أمر بلا حركات مراحل ولا استلام، أو ملغى */
export async function deleteAluWorkOrder(id: number) {
  const order = await lockWorkOrder(id)
  const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM alu_work_order_progress_tbl WHERE work_order_id = ${id}` as any[]
  if (order.status !== "cancelled" && (count > 0 || (await receivedByItem([id])).size)) throw new AluError("لا يُحذف أمر عليه حركات — ألغِه أو أغلقه")
  await sql`DELETE FROM alu_work_orders_tbl WHERE id = ${id}`
}
