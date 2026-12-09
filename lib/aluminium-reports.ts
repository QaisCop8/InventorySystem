import sql from "@/lib/database"

// تقارير ولوحة الألمنيوم (المرحلة J): كل تقرير استعلام واحد مجمّع (بلا استعلام لكل صف) من الجداول الفعلية —
// المشاريع/العروض/العقود/أوامر التصنيع/القص/التركيب/الصيانة + السندات. المبالغ بالعملة الأساسية.

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits
const pct = (part: number, whole: number) => (whole > 0 ? round((part / whole) * 100, 1) : null)

export const ALU_REPORT_VIEWS = ["projects", "collections", "production", "cutting", "installations", "service"] as const
export type AluReportView = (typeof ALU_REPORT_VIEWS)[number]

/** ربحية المشاريع: قيمة العقد، المفوتر، المقبوض، التكلفة التقديرية والفعلية، الهامش */
export async function aluProjectsReport(from: string | null, to: string | null) {
  const rows = await sql`
    WITH RECURSIVE income_accounts AS (
      SELECT a.id FROM account_tbl a WHERE a.finanical_list_id = 2
      UNION SELECT c.id FROM account_tbl c JOIN income_accounts p ON c.father_id = p.id
    ),
    projects AS (
      SELECT p.id, p.code, p.name, p.status, p.cost_center_id, p.customer_account_id, p.created_at FROM alu_projects_tbl p
      WHERE p.status <> 'cancelled' AND (${from}::date IS NULL OR p.created_at::date >= ${from}::date) AND (${to}::date IS NULL OR p.created_at::date <= ${to}::date)
    ),
    quotes AS (
      SELECT DISTINCT ON (q.project_id) q.project_id, q.grand_total, q.cost_total FROM alu_quotes_tbl q
      WHERE q.status IN ('approved', 'converting', 'converted') ORDER BY q.project_id, q.id DESC
    ),
    contracts AS (SELECT project_id, value FROM alu_contracts_tbl WHERE status <> 'cancelled'),
    orders AS (SELECT DISTINCT project_id, sales_order_id FROM alu_quotes_tbl WHERE sales_order_id IS NOT NULL),
    invoice_ids AS (
      SELECT o.project_id, vh.id FROM orders o JOIN voucher_header_tbl vh ON vh.linked_order_id = o.sales_order_id AND vh.vch_type = 12 AND COALESCE(vh.status, 1) <> 3
      UNION SELECT pv.project_id, vh.id FROM alu_project_vouchers_tbl pv JOIN voucher_header_tbl vh ON vh.id = pv.voucher_id AND vh.vch_type = 12 AND COALESCE(vh.status, 1) <> 3
    ),
    invoiced AS (
      SELECT i.project_id, SUM(vh.amount * COALESCE(NULLIF(vh.rate, 0), 1))
        - COALESCE((SELECT SUM(r.amount * COALESCE(NULLIF(r.rate, 0), 1)) FROM voucher_header_tbl r
            WHERE r.vch_type = 16 AND COALESCE(r.status, 1) <> 3 AND r.returnedable_voucher_id IN (SELECT id FROM invoice_ids x WHERE x.project_id = i.project_id)), 0) AS amount
      FROM invoice_ids i JOIN voucher_header_tbl vh ON vh.id = i.id GROUP BY i.project_id
    ),
    received AS (
      SELECT pv.project_id, SUM(pv.amount * COALESCE(NULLIF(vh.rate, 0), 1)) AS amount FROM alu_project_vouchers_tbl pv
      JOIN voucher_header_tbl vh ON vh.id = pv.voucher_id WHERE vh.vch_type = 4 AND COALESCE(vh.status, 1) <> 3 GROUP BY pv.project_id
    ),
    production AS (
      SELECT w.project_id, SUM(i.quantity * i.price) AS amount
      FROM alu_work_order_receipts_tbl r JOIN alu_work_orders_tbl w ON w.id = r.work_order_id
      JOIN production_vouchers_tbl pv ON pv.id = r.production_voucher_id AND pv.status = 2
      JOIN production_voucher_items_tbl i ON i.production_id = pv.id AND i.role = 1 GROUP BY w.project_id
    ),
    expenses AS (
      SELECT vcc.cost_center_id, SUM(CASE WHEN vjd.credit_debit = 1 THEN 1 ELSE -1 END * ABS(vjd.amount * COALESCE(NULLIF(vjd.rate, 0), 1))) AS amount
      FROM voucher_journal_detail_tbl vjd
      JOIN voucher_costcenter_tbl vcc ON vcc.voucher_journal_id = vjd.id AND vcc.cost_center_id IN (SELECT cost_center_id FROM projects WHERE cost_center_id IS NOT NULL)
      JOIN voucher_header_tbl vh ON vh.id = vjd.voucher_id
      WHERE vjd.account_id IN (SELECT id FROM income_accounts) AND COALESCE(vh.status, 1) <> 3 AND vh.vch_type NOT IN (12, 13, 16)
      GROUP BY vcc.cost_center_id
    )
    SELECT p.id AS project_id, p.code, p.name, p.status, a.name AS customer_name,
      COALESCE(c.value, q.grand_total, 0) AS contract_value, COALESCE(q.cost_total, 0) AS estimated_cost,
      COALESCE(inv.amount, 0) AS invoiced, COALESCE(rec.amount, 0) AS received,
      COALESCE(pr.amount, 0) AS production_cost, GREATEST(COALESCE(ex.amount, 0), 0) AS expense_cost
    FROM projects p LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN quotes q ON q.project_id = p.id LEFT JOIN contracts c ON c.project_id = p.id
    LEFT JOIN invoiced inv ON inv.project_id = p.id LEFT JOIN received rec ON rec.project_id = p.id
    LEFT JOIN production pr ON pr.project_id = p.id LEFT JOIN expenses ex ON ex.cost_center_id = p.cost_center_id
    ORDER BY p.id DESC` as any[]
  return rows.map((row) => {
    const value = num(row.contract_value), estimated = num(row.estimated_cost)
    const actual = num(row.production_cost) + num(row.expense_cost)
    const revenue = num(row.invoiced) > 0 ? num(row.invoiced) : value
    return {
      ...row, contract_value: round(value), estimated_cost: round(estimated), invoiced: round(num(row.invoiced)), received: round(num(row.received)),
      production_cost: round(num(row.production_cost)), expense_cost: round(num(row.expense_cost)), actual_cost: round(actual),
      balance: round(Math.max(0, value - num(row.received))),
      estimated_margin_pct: pct(value - estimated, value),
      actual_margin_pct: actual > 0 ? pct(revenue - actual, revenue) : null,
      cost_variance_pct: actual > 0 && estimated > 0 ? round(((actual - estimated) / estimated) * 100, 1) : null,
    }
  })
}

/** الدفعات المستحقة وأعمار التأخير */
export async function aluCollectionsReport() {
  const rows = await sql`
    SELECT m.id, p.code AS project_code, p.name AS project_name, a.name AS customer_name, c.contract_no, c.status AS contract_status,
      m.title, m.kind, m.amount, m.due_date::text AS due_date,
      COALESCE((SELECT SUM(pv.amount) FROM alu_project_vouchers_tbl pv JOIN voucher_header_tbl vh ON vh.id = pv.voucher_id
        WHERE pv.milestone_id = m.id AND COALESCE(vh.status, 1) <> 3), 0) AS paid
    FROM alu_contract_milestones_tbl m JOIN alu_contracts_tbl c ON c.id = m.contract_id AND c.status IN ('signed', 'completed')
    JOIN alu_projects_tbl p ON p.id = c.project_id LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    ORDER BY m.due_date NULLS LAST, m.id` as any[]
  const today = new Date().toISOString().slice(0, 10)
  return rows.map((row) => {
    const remaining = round(Math.max(0, num(row.amount) - num(row.paid)))
    const days = row.due_date && remaining > 0 ? Math.floor((Date.parse(today) - Date.parse(row.due_date)) / 86400000) : null
    const bucket = remaining <= 0 ? "paid" : days == null || days < 0 ? "not_due" : days <= 30 ? "0_30" : days <= 60 ? "31_60" : days <= 90 ? "61_90" : "90_plus"
    return { ...row, amount: round(num(row.amount)), paid: round(num(row.paid)), remaining, days_overdue: days != null && days > 0 ? days : 0, bucket }
  })
}

/** أوامر التصنيع: التقدم، التأخير، المرفوض */
export async function aluProductionReport(from: string | null, to: string | null) {
  const rows = await sql`
    WITH items AS (SELECT work_order_id, SUM(quantity) AS quantity, COUNT(*)::int AS lines FROM alu_work_order_items_tbl GROUP BY work_order_id),
    received AS (
      SELECT r.work_order_id, SUM((l->>'quantity')::numeric) AS quantity FROM alu_work_order_receipts_tbl r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l
      LEFT JOIN production_vouchers_tbl pv ON pv.id = r.production_voucher_id
      WHERE r.status = 'pending' OR (pv.id IS NOT NULL AND pv.status <> 3) GROUP BY r.work_order_id
    ),
    rejected AS (SELECT work_order_id, SUM(qty_rejected) AS quantity FROM alu_work_order_progress_tbl GROUP BY work_order_id)
    SELECT w.id, w.wo_no, w.status, w.start_date::text AS start_date, w.due_date::text AS due_date, w.closed_at::date::text AS closed_date,
      p.code AS project_code, p.name AS project_name, COALESCE(i.quantity, 0) AS quantity, COALESCE(i.lines, 0) AS lines,
      COALESCE(r.quantity, 0) AS received, COALESCE(rj.quantity, 0) AS rejected
    FROM alu_work_orders_tbl w JOIN alu_projects_tbl p ON p.id = w.project_id
    LEFT JOIN items i ON i.work_order_id = w.id LEFT JOIN received r ON r.work_order_id = w.id LEFT JOIN rejected rj ON rj.work_order_id = w.id
    WHERE (${from}::date IS NULL OR w.created_at::date >= ${from}::date) AND (${to}::date IS NULL OR w.created_at::date <= ${to}::date)
    ORDER BY w.id DESC` as any[]
  const today = new Date().toISOString().slice(0, 10)
  return rows.map((row) => {
    const open = ["planned", "in_progress"].includes(row.status)
    const lateDays = open && row.due_date && row.due_date < today ? Math.floor((Date.parse(today) - Date.parse(row.due_date)) / 86400000) : 0
    return { ...row, quantity: num(row.quantity), received: num(row.received), rejected: num(row.rejected), progress_pct: pct(num(row.received), num(row.quantity)) ?? 0,
      reject_pct: pct(num(row.rejected), num(row.quantity) + num(row.rejected)), late_days: lateDays }
  })
}

/** القص: الهدر لكل قطاع في الخطط المنفذة + مخزون الفضلات */
export async function aluCuttingReport(from: string | null, to: string | null) {
  const rows = await sql`
    WITH bars AS (
      SELECT b.product_id, COUNT(*) FILTER (WHERE b.source = 'new')::int AS new_bars, COUNT(*) FILTER (WHERE b.source = 'offcut')::int AS offcuts_used,
        SUM(b.stock_length_mm) AS stock_mm, SUM(b.used_mm) AS used_mm, SUM(b.kerf_loss_mm) AS kerf_mm,
        SUM(CASE WHEN b.leftover_kind = 'waste' THEN b.remaining_mm ELSE 0 END) AS waste_mm,
        SUM(CASE WHEN b.leftover_kind = 'offcut' THEN b.remaining_mm ELSE 0 END) AS offcut_mm
      FROM alu_cut_plan_bars_tbl b JOIN alu_cut_plans_tbl cp ON cp.id = b.plan_id AND cp.status = 'cut'
      WHERE (${from}::date IS NULL OR cp.cut_at::date >= ${from}::date) AND (${to}::date IS NULL OR cp.cut_at::date <= ${to}::date)
      GROUP BY b.product_id
    ),
    stock AS (SELECT product_id, COUNT(*)::int AS pieces, SUM(length_mm) AS length_mm FROM alu_offcuts_tbl WHERE status = 'available' GROUP BY product_id),
    ids AS (SELECT product_id FROM bars UNION SELECT product_id FROM stock)
    SELECT ids.product_id, pr.product_code, pr.product_name, COALESCE(b.new_bars, 0) AS new_bars, COALESCE(b.offcuts_used, 0) AS offcuts_used,
      COALESCE(b.stock_mm, 0) AS stock_mm, COALESCE(b.used_mm, 0) AS used_mm, COALESCE(b.kerf_mm, 0) AS kerf_mm, COALESCE(b.waste_mm, 0) AS waste_mm,
      COALESCE(b.offcut_mm, 0) AS offcut_mm, COALESCE(s.pieces, 0) AS stock_pieces, COALESCE(s.length_mm, 0) AS stock_length_mm, pr.alu_kg_per_m
    FROM ids JOIN products pr ON pr.id = ids.product_id LEFT JOIN bars b ON b.product_id = ids.product_id LEFT JOIN stock s ON s.product_id = ids.product_id
    ORDER BY COALESCE(b.waste_mm, 0) DESC` as any[]
  return rows.map((row) => {
    const stock = num(row.stock_mm)
    return { ...row, stock_m: round(stock / 1000), used_m: round(num(row.used_mm) / 1000), waste_m: round(num(row.waste_mm) / 1000), offcut_m: round(num(row.offcut_mm) / 1000),
      waste_pct: pct(num(row.waste_mm) + num(row.kerf_mm), stock), yield_pct: pct(num(row.used_mm), stock),
      waste_kg: row.alu_kg_per_m ? round(((num(row.waste_mm) + num(row.kerf_mm)) / 1000) * num(row.alu_kg_per_m)) : null,
      stock_pieces: num(row.stock_pieces), stock_length_m: round(num(row.stock_length_mm) / 1000) }
  })
}

/** المتبقي للتركيب لكل مشروع (مستلم للمخزون − مركّب) */
export async function aluInstallationsReport() {
  const rows = await sql`
    WITH items AS (
      SELECT w.project_id, SUM(i.quantity) AS ordered FROM alu_work_order_items_tbl i JOIN alu_work_orders_tbl w ON w.id = i.work_order_id AND w.status <> 'cancelled' GROUP BY w.project_id
    ),
    received AS (
      SELECT w.project_id, SUM((l->>'quantity')::numeric) AS quantity FROM alu_work_order_receipts_tbl r JOIN alu_work_orders_tbl w ON w.id = r.work_order_id AND w.status <> 'cancelled'
      CROSS JOIN LATERAL jsonb_array_elements(r.lines) l LEFT JOIN production_vouchers_tbl pv ON pv.id = r.production_voucher_id
      WHERE r.status = 'pending' OR (pv.id IS NOT NULL AND pv.status <> 3) GROUP BY w.project_id
    ),
    installed AS (
      SELECT n.project_id, SUM(ii.quantity) FILTER (WHERE n.status = 'completed') AS done, SUM(ii.quantity) FILTER (WHERE n.status IN ('scheduled', 'in_progress')) AS scheduled,
        MAX(n.completed_date) AS last_done, MIN(n.scheduled_date) FILTER (WHERE n.status IN ('scheduled', 'in_progress')) AS next_visit
      FROM alu_installations_tbl n JOIN alu_installation_items_tbl ii ON ii.installation_id = n.id GROUP BY n.project_id
    )
    SELECT p.id AS project_id, p.code, p.name, p.status, a.name AS customer_name, COALESCE(it.ordered, 0) AS ordered, COALESCE(r.quantity, 0) AS received,
      COALESCE(ins.done, 0) AS installed, COALESCE(ins.scheduled, 0) AS scheduled, ins.last_done::text AS last_done, ins.next_visit::text AS next_visit
    FROM alu_projects_tbl p JOIN items it ON it.project_id = p.id LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN received r ON r.project_id = p.id LEFT JOIN installed ins ON ins.project_id = p.id
    WHERE p.status <> 'cancelled' ORDER BY p.id DESC` as any[]
  return rows.map((row) => ({ ...row, ordered: num(row.ordered), received: num(row.received), installed: num(row.installed), scheduled: num(row.scheduled),
    awaiting: round(Math.max(0, num(row.received) - num(row.installed) - num(row.scheduled)), 3), installed_pct: pct(num(row.installed), num(row.ordered)) ?? 0 }))
}

/** بلاغات الصيانة: حسب النوع، نسبة الضمان، متوسط أيام الحل */
export async function aluServiceReport(from: string | null, to: string | null) {
  const rows = await sql`
    SELECT t.issue_type, COUNT(*)::int AS tickets,
      COUNT(*) FILTER (WHERE t.status NOT IN ('resolved', 'closed', 'cancelled'))::int AS open,
      COUNT(*) FILTER (WHERE t.under_warranty)::int AS under_warranty,
      COUNT(*) FILTER (WHERE t.chargeable)::int AS chargeable,
      COALESCE(SUM(t.charge_amount) FILTER (WHERE t.chargeable AND t.status <> 'cancelled'), 0) AS charges,
      AVG(EXTRACT(EPOCH FROM (t.resolved_at - t.created_at)) / 86400) FILTER (WHERE t.resolved_at IS NOT NULL) AS avg_days
    FROM alu_service_tickets_tbl t
    WHERE (${from}::date IS NULL OR t.reported_date >= ${from}::date) AND (${to}::date IS NULL OR t.reported_date <= ${to}::date)
    GROUP BY t.issue_type ORDER BY 2 DESC` as any[]
  return rows.map((row) => ({ ...row, charges: round(num(row.charges)), avg_days: row.avg_days == null ? null : round(num(row.avg_days), 1), warranty_pct: pct(num(row.under_warranty), num(row.tickets)) }))
}

export async function aluReport(view: AluReportView, from: string | null, to: string | null) {
  if (view === "projects") return aluProjectsReport(from, to)
  if (view === "collections") return aluCollectionsReport()
  if (view === "production") return aluProductionReport(from, to)
  if (view === "cutting") return aluCuttingReport(from, to)
  if (view === "installations") return aluInstallationsReport()
  return aluServiceReport(from, to)
}

/** لوحة الألمنيوم: مؤشرات + سلاسل شهرية (آخر 12 شهراً) */
export async function aluDashboard() {
  const [counts] = await sql`
    SELECT
      (SELECT COUNT(*)::int FROM alu_projects_tbl WHERE status NOT IN ('completed', 'cancelled')) AS active_projects,
      (SELECT COALESCE(SUM(grand_total), 0) FROM alu_quotes_tbl WHERE status IN ('draft', 'sent')) AS pipeline_value,
      (SELECT COUNT(*)::int FROM alu_quotes_tbl WHERE status IN ('draft', 'sent')) AS open_quotes,
      (SELECT COUNT(*)::int FROM alu_quotes_tbl WHERE status IN ('approved', 'converting', 'converted') AND COALESCE(approved_at, updated_at) >= NOW() - INTERVAL '90 days') AS won_90,
      (SELECT COUNT(*)::int FROM alu_quotes_tbl WHERE status = 'rejected' AND updated_at >= NOW() - INTERVAL '90 days') AS lost_90,
      (SELECT COUNT(*)::int FROM alu_work_orders_tbl WHERE status IN ('planned', 'in_progress')) AS active_work_orders,
      (SELECT COUNT(*)::int FROM alu_work_orders_tbl WHERE status IN ('planned', 'in_progress') AND due_date < CURRENT_DATE) AS late_work_orders,
      (SELECT COUNT(*)::int FROM alu_installations_tbl WHERE status IN ('scheduled', 'in_progress')) AS open_installations,
      (SELECT COUNT(*)::int FROM alu_service_tickets_tbl WHERE status NOT IN ('resolved', 'closed', 'cancelled')) AS open_tickets,
      (SELECT COUNT(*)::int FROM alu_service_tickets_tbl WHERE status NOT IN ('resolved', 'closed', 'cancelled') AND priority = 'urgent') AS urgent_tickets,
      (SELECT COUNT(*)::int FROM alu_offcuts_tbl WHERE status = 'available') AS offcut_pieces,
      (SELECT COALESCE(SUM(length_mm), 0) / 1000.0 FROM alu_offcuts_tbl WHERE status = 'available') AS offcut_m` as any[]
  const statuses = await sql`SELECT status, COUNT(*)::int AS count FROM alu_projects_tbl GROUP BY status` as any[]
  const months = await sql`
    WITH m AS (SELECT to_char(d, 'YYYY-MM') AS month FROM generate_series(date_trunc('month', CURRENT_DATE) - INTERVAL '11 months', date_trunc('month', CURRENT_DATE), INTERVAL '1 month') d)
    SELECT m.month,
      COALESCE((SELECT SUM(grand_total) FROM alu_quotes_tbl q WHERE q.status IN ('approved', 'converting', 'converted') AND to_char(COALESCE(q.approved_at, q.updated_at), 'YYYY-MM') = m.month), 0) AS won_value,
      COALESCE((SELECT SUM((l->>'quantity')::numeric) FROM alu_work_order_receipts_tbl r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l
        LEFT JOIN production_vouchers_tbl pv ON pv.id = r.production_voucher_id WHERE to_char(r.vch_date, 'YYYY-MM') = m.month AND (r.status = 'pending' OR (pv.id IS NOT NULL AND pv.status <> 3))), 0) AS produced,
      COALESCE((SELECT SUM(pv.amount * COALESCE(NULLIF(vh.rate, 0), 1)) FROM alu_project_vouchers_tbl pv JOIN voucher_header_tbl vh ON vh.id = pv.voucher_id
        WHERE vh.vch_type = 4 AND COALESCE(vh.status, 1) <> 3 AND to_char(vh.vch_date, 'YYYY-MM') = m.month), 0) AS collected
    FROM m ORDER BY m.month` as any[]
  const collections = await aluCollectionsReport()
  const overdue = collections.filter((row) => row.bucket !== "paid" && row.bucket !== "not_due")
  const [cut] = await sql`
    SELECT COALESCE(SUM(b.stock_length_mm), 0) AS stock_mm, COALESCE(SUM(b.kerf_loss_mm + CASE WHEN b.leftover_kind = 'waste' THEN b.remaining_mm ELSE 0 END), 0) AS loss_mm
    FROM alu_cut_plan_bars_tbl b JOIN alu_cut_plans_tbl cp ON cp.id = b.plan_id AND cp.status = 'cut' AND cp.cut_at >= NOW() - INTERVAL '90 days'` as any[]
  const won = num(counts.won_90), lost = num(counts.lost_90)
  return {
    kpis: {
      ...counts, pipeline_value: round(num(counts.pipeline_value)), offcut_m: round(num(counts.offcut_m)),
      win_rate_90: pct(won, won + lost), waste_pct_90: pct(num(cut.loss_mm), num(cut.stock_mm)),
      overdue_amount: round(overdue.reduce((sum, row) => sum + row.remaining, 0)), overdue_count: overdue.length,
    },
    statuses,
    months: months.map((row) => ({ month: row.month, won_value: round(num(row.won_value)), produced: round(num(row.produced), 1), collected: round(num(row.collected)) })),
    aging: ["0_30", "31_60", "61_90", "90_plus"].map((bucket) => ({ bucket, amount: round(overdue.filter((row) => row.bucket === bucket).reduce((sum, row) => sum + row.remaining, 0)) })),
  }
}
