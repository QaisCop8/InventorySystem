import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { AluError } from "@/lib/aluminium-systems"
import { ensureAluInstallationTables, projectWarranty } from "@/lib/aluminium-installation"

// عقود ومالية مشاريع الألمنيوم (المرحلة H — ~/.claude/plans/aluminium-profiles.md):
// عقد لكل مشروع (قيمة من العرض المعتمد افتراضياً، محتجز ضمان %، مدة الضمان) + جدول دفعات (دفعة مقدمة/مرحلية/عند
// التوريد/التركيب/المحتجز) + ربط سندات القبض بالمشروع/الدفعة. الفواتير تُقرأ تلقائياً من طلبية المبيعات الناتجة عن
// العرض المعتمد (linked_order_id) + ربط يدوي لفواتير أخرى.
// التكلفة الفعلية = تكلفة سندات الإنتاج المرحّلة لأوامر التصنيع + مصاريف القيود على مركز تكلفة المشروع (حسابات قائمة الدخل،
// مدين)، مقابل التقديرية = cost_total للعرض المعتمد. لا تُخزَّن أرقام مالية مكررة: كلها تُحسب من السندات.

export const ALU_CONTRACT_STATUSES = ["draft", "signed", "completed", "cancelled"] as const
export const ALU_MILESTONE_KINDS = ["advance", "progress", "delivery", "installation", "retention", "other"] as const
const RECEIPT = 4, SALES_INVOICE = 12, SALES_RETURN = 16
const INVOICE_LINK_TYPES = [SALES_INVOICE]

export function ensureAluContractTables() {
  return runSchemaOnce("lib/aluminium-contracts.ts#ensureAluContractTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS alu_contracts_tbl (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE CASCADE,
        contract_no VARCHAR(40) NOT NULL,
        quote_id INTEGER,
        contract_date DATE NOT NULL,
        value NUMERIC(18,4) NOT NULL CHECK (value >= 0),
        retention_percent NUMERIC(6,3) NOT NULL DEFAULT 0 CHECK (retention_percent >= 0 AND retention_percent <= 50),
        warranty_months INTEGER NOT NULL DEFAULT 0 CHECK (warranty_months >= 0 AND warranty_months <= 240),
        start_date DATE, end_date DATE,
        terms TEXT,
        status VARCHAR(12) NOT NULL DEFAULT 'draft',
        status_reason VARCHAR(500),
        signed_by TEXT, signed_at TIMESTAMPTZ,
        created_by TEXT, updated_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_contracts_no_uq ON alu_contracts_tbl (LOWER(contract_no))`
    // عقد واحد غير ملغى لكل مشروع
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_contracts_project_active_uq ON alu_contracts_tbl (project_id) WHERE status <> 'cancelled'`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_contract_milestones_tbl (
        id SERIAL PRIMARY KEY,
        contract_id INTEGER NOT NULL REFERENCES alu_contracts_tbl(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        title VARCHAR(150) NOT NULL,
        kind VARCHAR(15) NOT NULL DEFAULT 'progress',
        percent NUMERIC(7,3),
        amount NUMERIC(18,4) NOT NULL CHECK (amount >= 0),
        due_date DATE,
        notes VARCHAR(300)
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_contract_milestones_contract_idx ON alu_contract_milestones_tbl (contract_id, sort_order)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_project_vouchers_tbl (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE CASCADE,
        voucher_id INTEGER NOT NULL,
        milestone_id INTEGER REFERENCES alu_contract_milestones_tbl(id) ON DELETE SET NULL,
        amount NUMERIC(18,4) NOT NULL CHECK (amount > 0),
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_project_vouchers_project_idx ON alu_project_vouchers_tbl (project_id)`
    await sql`CREATE INDEX IF NOT EXISTS alu_project_vouchers_voucher_idx ON alu_project_vouchers_tbl (voucher_id)`
  })
}

const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

async function logContract(projectId: number, action: string, ref: string | null, changes: Record<string, unknown>, reason: string | null, userId: string) {
  await sql`INSERT INTO alu_project_revisions_tbl (project_id, entity, action, ref, changes, reason, user_id)
    VALUES (${projectId}, 'contract', ${action}, ${ref}, ${JSON.stringify(changes)}::jsonb, ${reason}, ${userId})`
}
async function lockContract(id: number) {
  const [row] = await sql`SELECT * FROM alu_contracts_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!row) throw new AluError("العقد غير موجود", 404)
  return row
}

/** قائمة المشاريع مع ملخص العقد والتحصيل (للشاشة الرئيسية) */
export async function listAluProjectFinance() {
  await ensureAluContractTables()
  const rows = await sql`
    SELECT p.id AS project_id, p.code AS project_code, p.name AS project_name, p.status AS project_status, a.name AS customer_name,
      c.id AS contract_id, c.contract_no, c.status AS contract_status, c.value AS contract_value, c.contract_date::text AS contract_date,
      (SELECT COALESCE(SUM(pv.amount), 0) FROM alu_project_vouchers_tbl pv JOIN voucher_header_tbl vh ON vh.id = pv.voucher_id
        WHERE pv.project_id = p.id AND vh.vch_type = ${RECEIPT} AND COALESCE(vh.status, 1) <> 3) AS received,
      (SELECT COUNT(*)::int FROM alu_contract_milestones_tbl m WHERE m.contract_id = c.id AND m.due_date < CURRENT_DATE
        AND m.amount > (SELECT COALESCE(SUM(pv.amount), 0) FROM alu_project_vouchers_tbl pv JOIN voucher_header_tbl vh ON vh.id = pv.voucher_id
          WHERE pv.milestone_id = m.id AND COALESCE(vh.status, 1) <> 3) + 0.005) AS overdue_milestones
    FROM alu_projects_tbl p LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN alu_contracts_tbl c ON c.project_id = p.id AND c.status <> 'cancelled'
    WHERE p.status <> 'cancelled' OR c.id IS NOT NULL
    ORDER BY p.id DESC LIMIT 2000` as any[]
  return rows.map((row) => ({ ...row, contract_value: row.contract_value == null ? null : num(row.contract_value), received: round(num(row.received)),
    balance: row.contract_value == null ? null : round(num(row.contract_value) - num(row.received)) }))
}

/** ملف المشروع المالي الكامل */
export async function getAluProjectFinance(projectId: number) {
  await ensureAluContractTables()
  const [project] = await sql`
    SELECT p.id, p.code, p.name, p.status, p.customer_account_id, p.cost_center_id, a.code AS customer_code, a.name AS customer_name,
      cc.name AS cost_center_name
    FROM alu_projects_tbl p LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN cost_centers cc ON cc.id = p.cost_center_id
    WHERE p.id = ${projectId}`.catch(() => sql`
    SELECT p.id, p.code, p.name, p.status, p.customer_account_id, p.cost_center_id, a.code AS customer_code, a.name AS customer_name, NULL AS cost_center_name
    FROM alu_projects_tbl p LEFT JOIN account_tbl a ON a.id = p.customer_account_id WHERE p.id = ${projectId}`) as any[]
  if (!project) return null
  const [quote] = await sql`
    SELECT id, quote_no, revision, status, grand_total, taxable_total, vat_amount, cost_total, lines_total, sales_order_id, sales_order_number, quote_date::text AS quote_date
    FROM alu_quotes_tbl WHERE project_id = ${projectId} AND status IN ('approved', 'converted') ORDER BY id DESC LIMIT 1` as any[]
  const contracts = await sql`
    SELECT c.*, c.contract_date::text AS contract_date, c.start_date::text AS start_date, c.end_date::text AS end_date, u.full_name AS signed_by_name
    FROM alu_contracts_tbl c LEFT JOIN user_settings u ON u.user_id::text = c.signed_by
    WHERE c.project_id = ${projectId} ORDER BY (c.status = 'cancelled'), c.id DESC` as any[]
  const contract = contracts.find((row) => row.status !== "cancelled") || null
  const milestones = contract ? await sql`
    SELECT m.*, m.due_date::text AS due_date FROM alu_contract_milestones_tbl m WHERE m.contract_id = ${contract.id} ORDER BY m.sort_order, m.id` as any[] : []

  // السندات المربوطة يدوياً (قبض + فواتير إضافية)
  const links = await sql`
    SELECT pv.id AS link_id, pv.milestone_id, pv.amount AS allocated, vh.id AS voucher_id, vh.vch_code, vh.vch_type, vh.vch_date::date::text AS vch_date,
      vh.amount, COALESCE(NULLIF(vh.rate, 0), 1) AS rate, vh.status, vh.note
    FROM alu_project_vouchers_tbl pv JOIN voucher_header_tbl vh ON vh.id = pv.voucher_id
    WHERE pv.project_id = ${projectId} ORDER BY vh.vch_date, vh.id` as any[]
  // الفواتير التلقائية: من طلبيات المبيعات الناتجة عن عروض المشروع المعتمدة/المحوّلة
  const orderIds = (await sql`SELECT DISTINCT sales_order_id FROM alu_quotes_tbl WHERE project_id = ${projectId} AND sales_order_id IS NOT NULL` as any[]).map((row) => Number(row.sales_order_id))
  const manualInvoiceIds = links.filter((row) => Number(row.vch_type) === SALES_INVOICE).map((row) => Number(row.voucher_id))
  const invoices = await sql`
    SELECT vh.id, vh.vch_code, vh.vch_type, vh.vch_date::date::text AS vch_date, vh.amount, COALESCE(NULLIF(vh.rate, 0), 1) AS rate, vh.status,
      (vh.id = ANY(${manualInvoiceIds}::int[])) AS manual
    FROM voucher_header_tbl vh
    WHERE vh.vch_type = ${SALES_INVOICE} AND COALESCE(vh.status, 1) <> 3
      AND (vh.linked_order_id = ANY(${orderIds}::int[]) OR vh.id = ANY(${manualInvoiceIds}::int[]))
    ORDER BY vh.vch_date, vh.id` as any[]
  const invoiceIds = invoices.map((row) => Number(row.id))
  const returns = invoiceIds.length ? await sql`
    SELECT vh.id, vh.vch_code, vh.vch_date::date::text AS vch_date, vh.amount, COALESCE(NULLIF(vh.rate, 0), 1) AS rate
    FROM voucher_header_tbl vh WHERE vh.vch_type = ${SALES_RETURN} AND COALESCE(vh.status, 1) <> 3 AND vh.returnedable_voucher_id = ANY(${invoiceIds}::int[])` as any[] : []

  // التكلفة الفعلية: سندات الإنتاج المرحّلة لأوامر تصنيع المشروع (المواد المنتجة × سعر التكلفة)
  const production = await sql`
    SELECT pv.id, pv.code, pv.vch_date::date::text AS vch_date, w.wo_no,
      (SELECT COALESCE(SUM(i.quantity * i.price), 0) FROM production_voucher_items_tbl i WHERE i.production_id = pv.id AND i.role = 1) AS cost
    FROM alu_work_order_receipts_tbl r JOIN alu_work_orders_tbl w ON w.id = r.work_order_id
    JOIN production_vouchers_tbl pv ON pv.id = r.production_voucher_id
    WHERE w.project_id = ${projectId} AND pv.status = 2 ORDER BY pv.vch_date, pv.id`.catch(() => []) as any[]
  // مصاريف مباشرة: قيود مدينة على حسابات قائمة الدخل بمركز تكلفة المشروع (عدا المبيعات/مرتجعاتها التي تحمل تكلفة البضاعة)
  const expenses = project.cost_center_id ? await sql`
    WITH RECURSIVE income_accounts AS (
      SELECT a.id FROM account_tbl a WHERE a.finanical_list_id = 2
      UNION SELECT c.id FROM account_tbl c JOIN income_accounts p ON c.father_id = p.id
    )
    SELECT a.id AS account_id, a.code AS account_code, a.name AS account_name,
      SUM(CASE WHEN vjd.credit_debit = 1 THEN 1 ELSE -1 END * ABS(vjd.amount * COALESCE(NULLIF(vjd.rate, 0), 1))) AS amount
    FROM voucher_journal_detail_tbl vjd
    JOIN voucher_costcenter_tbl vcc ON vcc.voucher_journal_id = vjd.id AND vcc.cost_center_id = ${Number(project.cost_center_id)}
    JOIN voucher_header_tbl vh ON vh.id = vjd.voucher_id
    JOIN account_tbl a ON a.id = vjd.account_id
    WHERE vjd.account_id IN (SELECT id FROM income_accounts) AND COALESCE(vh.status, 1) <> 3
      AND vh.vch_type NOT IN (${SALES_INVOICE}, 13, ${SALES_RETURN})
    GROUP BY a.id, a.code, a.name HAVING SUM(CASE WHEN vjd.credit_debit = 1 THEN 1 ELSE -1 END * ABS(vjd.amount * COALESCE(NULLIF(vjd.rate, 0), 1))) > 0.005
    ORDER BY 4 DESC`.catch(() => []) as any[] : []

  const receipts = links.filter((row) => Number(row.vch_type) === RECEIPT)
  const paidByMilestone = new Map<number, number>()
  for (const row of receipts) if (row.milestone_id && Number(row.status) !== 3) paidByMilestone.set(Number(row.milestone_id), (paidByMilestone.get(Number(row.milestone_id)) || 0) + num(row.allocated))
  const today = new Date().toISOString().slice(0, 10)
  const schedule = milestones.map((row) => {
    const paid = round(paidByMilestone.get(Number(row.id)) || 0)
    const remaining = round(Math.max(0, num(row.amount) - paid))
    return { ...row, amount: num(row.amount), percent: row.percent == null ? null : num(row.percent), paid, remaining,
      state: remaining <= 0.005 ? "paid" : paid > 0 ? (row.due_date && row.due_date < today ? "overdue" : "partial") : row.due_date && row.due_date < today ? "overdue" : "pending" }
  })
  const base = (row: any) => num(row.amount) * num(row.rate || 1)
  const invoiced = invoices.reduce((sum, row) => sum + base(row), 0) - returns.reduce((sum, row) => sum + base(row), 0)
  const received = receipts.filter((row) => Number(row.status) !== 3).reduce((sum, row) => sum + num(row.allocated) * num(row.rate || 1), 0)
  const productionCost = production.reduce((sum, row) => sum + num(row.cost), 0)
  const expenseCost = expenses.reduce((sum, row) => sum + num(row.amount), 0)
  const actualCost = productionCost + expenseCost
  const contractValue = contract ? num(contract.value) : quote ? num(quote.grand_total) : 0
  const estimatedCost = quote ? num(quote.cost_total) : 0
  const revenueBase = invoiced > 0 ? invoiced : contractValue
  const summary = {
    contract_value: round(contractValue), estimated_cost: round(estimatedCost), estimated_margin: round(contractValue - estimatedCost),
    estimated_margin_pct: contractValue > 0 ? round(((contractValue - estimatedCost) / contractValue) * 100) : null,
    invoiced: round(invoiced), received: round(received), receivable: round(Math.max(0, invoiced - received)),
    uninvoiced: round(Math.max(0, contractValue - invoiced)), unpaid_contract: round(Math.max(0, contractValue - received)),
    production_cost: round(productionCost), expense_cost: round(expenseCost), actual_cost: round(actualCost),
    // قبل تسجيل أي تكلفة فعلية لا معنى للانحراف/الهامش الفعلي (يظهر «—» لا −100%)
    cost_variance: actualCost > 0 ? round(actualCost - estimatedCost) : null,
    cost_variance_pct: actualCost > 0 && estimatedCost > 0 ? round(((actualCost - estimatedCost) / estimatedCost) * 100) : null,
    actual_margin: actualCost > 0 ? round(revenueBase - actualCost) : null, actual_margin_pct: actualCost > 0 && revenueBase > 0 ? round(((revenueBase - actualCost) / revenueBase) * 100) : null,
    retention: contract ? round(contractValue * num(contract.retention_percent) / 100) : 0,
    scheduled: round(schedule.reduce((sum, row) => sum + row.amount, 0)),
    overdue: round(schedule.filter((row) => row.state === "overdue").reduce((sum, row) => sum + row.remaining, 0)),
    warranty_until: null as string | null, warranty_start: null as string | null,
  }
  // الضمان: من آخر تركيب منجز (أو انتهاء العقد) — نفس حساب بلاغات الصيانة
  await ensureAluInstallationTables()
  const warranty = await projectWarranty(projectId)
  summary.warranty_until = warranty.until
  summary.warranty_start = warranty.start
  const invoiceLinks = links.filter((row) => Number(row.vch_type) === SALES_INVOICE)
  return { project, quote: quote || null, contract, contracts, milestones: schedule, receipts, invoice_links: invoiceLinks, invoices, returns, production, expenses, summary }
}

async function nextContractNo(projectCode: string) {
  const [row] = await sql`SELECT COUNT(*)::int AS n FROM alu_contracts_tbl c JOIN alu_projects_tbl p ON p.id = c.project_id WHERE p.code = ${projectCode}` as any[]
  return `${projectCode}-C${Number(row.n) + 1}`
}

async function writeMilestones(contractId: number, value: number, raw: unknown) {
  const rows = (Array.isArray(raw) ? raw : []).filter((row: any) => String(row?.title || "").trim() || num(row?.amount) || num(row?.percent))
  const keep: number[] = []
  let order = 0, total = 0
  for (const row of rows as any[]) {
    order++
    const title = text(row.title, 150)
    if (!title) throw new AluError(`الدفعة ${order}: أدخل الوصف`)
    const kind = ALU_MILESTONE_KINDS.includes(row.kind) ? row.kind : "progress"
    const percent = row.percent === "" || row.percent == null ? null : num(row.percent)
    if (percent != null && (percent < 0 || percent > 100)) throw new AluError(`الدفعة ${order}: النسبة بين 0 و100`)
    // المبلغ من النسبة عند تحديدها (يُعاد حسابه إن تغيرت قيمة العقد)
    const amount = round(percent != null ? (value * percent) / 100 : num(row.amount))
    if (amount < 0) throw new AluError(`الدفعة ${order}: مبلغ سالب`)
    total += amount
    const values = { title, kind, percent, amount, due_date: isoDate(row.due_date), notes: text(row.notes, 300) }
    const id = Number(row.id) || 0
    if (id) {
      const [updated] = await sql`UPDATE alu_contract_milestones_tbl SET sort_order = ${order}, title = ${values.title}, kind = ${values.kind}, percent = ${values.percent},
        amount = ${values.amount}, due_date = ${values.due_date}, notes = ${values.notes} WHERE id = ${id} AND contract_id = ${contractId} RETURNING id` as any[]
      if (updated) { keep.push(id); continue }
    }
    const [inserted] = await sql`INSERT INTO alu_contract_milestones_tbl (contract_id, sort_order, title, kind, percent, amount, due_date, notes)
      VALUES (${contractId}, ${order}, ${values.title}, ${values.kind}, ${values.percent}, ${values.amount}, ${values.due_date}, ${values.notes}) RETURNING id` as any[]
    keep.push(Number(inserted.id))
  }
  if (round(total) > round(value) + 0.01) throw new AluError(`مجموع الدفعات (${round(total)}) أكبر من قيمة العقد (${round(value)})`)
  // دفعة عليها سندات قبض لا تُحذف
  const [paid] = await sql`SELECT m.title FROM alu_contract_milestones_tbl m WHERE m.contract_id = ${contractId} AND NOT (m.id = ANY(${keep}::int[]))
    AND EXISTS (SELECT 1 FROM alu_project_vouchers_tbl pv WHERE pv.milestone_id = m.id) LIMIT 1` as any[]
  if (paid) throw new AluError(`الدفعة «${paid.title}» عليها سندات قبض — فك ربطها قبل حذف الدفعة`)
  await sql`DELETE FROM alu_contract_milestones_tbl WHERE contract_id = ${contractId} AND NOT (id = ANY(${keep}::int[]))`
}

export async function saveAluContract(input: Record<string, any>, userId: string) {
  const projectId = Number(input.project_id) || 0
  const [project] = await sql`SELECT id, code, status FROM alu_projects_tbl WHERE id = ${projectId} FOR UPDATE` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  const value = num(input.value)
  if (!(value > 0)) throw new AluError("قيمة العقد يجب أن تكون أكبر من صفر")
  const retention = num(input.retention_percent)
  if (retention < 0 || retention > 50) throw new AluError("نسبة المحتجز بين 0 و50")
  const warranty = Math.trunc(num(input.warranty_months))
  if (warranty < 0 || warranty > 240) throw new AluError("مدة الضمان بين 0 و240 شهراً")
  const start = isoDate(input.start_date), end = isoDate(input.end_date)
  if (start && end && end < start) throw new AluError("تاريخ الانتهاء قبل تاريخ البدء")
  const contractDate = isoDate(input.contract_date) || new Date().toISOString().slice(0, 10)
  const quoteId = Number(input.quote_id) || null
  if (quoteId && !((await sql`SELECT 1 FROM alu_quotes_tbl WHERE id = ${quoteId} AND project_id = ${projectId}`) as any[]).length) throw new AluError("عرض السعر لا يخص المشروع")
  let id = Number(input.id) || 0
  if (id) {
    const contract = await lockContract(id)
    if (Number(contract.project_id) !== projectId) throw new AluError("العقد لا يخص المشروع")
    if (contract.status !== "draft") throw new AluError("يُعدَّل العقد في حالة «مسودة» فقط — أعد فتحه أولاً")
    await sql`UPDATE alu_contracts_tbl SET quote_id = ${quoteId}, contract_date = ${contractDate}, value = ${round(value, 4)}, retention_percent = ${retention},
      warranty_months = ${warranty}, start_date = ${start}, end_date = ${end}, terms = ${text(input.terms, 8000)}, updated_by = ${userId}, updated_at = NOW() WHERE id = ${id}`
    await logContract(projectId, "update", contract.contract_no, { value: [num(contract.value), value] }, null, userId)
  } else {
    const [active] = await sql`SELECT contract_no FROM alu_contracts_tbl WHERE project_id = ${projectId} AND status <> 'cancelled'` as any[]
    if (active) throw new AluError(`للمشروع عقد قائم ${active.contract_no}`)
    const contractNo = await nextContractNo(project.code)
    const [row] = await sql`INSERT INTO alu_contracts_tbl (project_id, contract_no, quote_id, contract_date, value, retention_percent, warranty_months, start_date, end_date, terms, created_by, updated_by)
      VALUES (${projectId}, ${contractNo}, ${quoteId}, ${contractDate}, ${round(value, 4)}, ${retention}, ${warranty}, ${start}, ${end}, ${text(input.terms, 8000)}, ${userId}, ${userId}) RETURNING id` as any[]
    id = Number(row.id)
    await logContract(projectId, "create", contractNo, { value }, null, userId)
  }
  await writeMilestones(id, value, input.milestones)
  return id
}

/** sign | complete | reopen | cancel */
export async function setAluContractStatus(id: number, action: string, reason: string | null, userId: string) {
  const contract = await lockContract(id)
  const why = text(reason, 500)
  let status = contract.status
  if (action === "sign") {
    if (contract.status !== "draft") throw new AluError("يُوقَّع العقد من حالة «مسودة» فقط")
    const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM alu_contract_milestones_tbl WHERE contract_id = ${id}` as any[]
    if (!count) throw new AluError("أضف جدول الدفعات قبل توقيع العقد")
    status = "signed"
    await sql`UPDATE alu_contracts_tbl SET status = 'signed', signed_by = ${userId}, signed_at = NOW(), status_reason = NULL, updated_at = NOW() WHERE id = ${id}`
  } else if (action === "complete") {
    if (contract.status !== "signed") throw new AluError("يُنجز العقد الموقّع فقط")
    status = "completed"
    await sql`UPDATE alu_contracts_tbl SET status = 'completed', end_date = COALESCE(end_date, CURRENT_DATE), updated_at = NOW() WHERE id = ${id}`
  } else if (action === "reopen") {
    if (!["signed", "completed"].includes(contract.status)) throw new AluError("يُعاد فتح العقد الموقّع أو المنجز فقط")
    if (!why) throw new AluError("سبب إعادة الفتح مطلوب")
    status = "draft"
    await sql`UPDATE alu_contracts_tbl SET status = 'draft', status_reason = ${why}, updated_at = NOW() WHERE id = ${id}`
  } else if (action === "cancel") {
    if (contract.status === "cancelled") throw new AluError("العقد ملغى أصلاً")
    if (!why) throw new AluError("سبب الإلغاء مطلوب")
    const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM alu_project_vouchers_tbl pv JOIN alu_contract_milestones_tbl m ON m.id = pv.milestone_id WHERE m.contract_id = ${id}` as any[]
    if (count) throw new AluError("على دفعات العقد سندات قبض — فك ربطها أو انقلها قبل الإلغاء")
    status = "cancelled"
    await sql`UPDATE alu_contracts_tbl SET status = 'cancelled', status_reason = ${why}, updated_at = NOW() WHERE id = ${id}`
  } else throw new AluError("إجراء غير معروف")
  await logContract(Number(contract.project_id), "status", contract.contract_no, { status: [contract.status, status] }, why, userId)
}

export async function deleteAluContract(id: number, userId: string) {
  const contract = await lockContract(id)
  if (!["draft", "cancelled"].includes(contract.status)) throw new AluError("يُحذف العقد في حالة «مسودة» أو «ملغى» فقط")
  const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM alu_project_vouchers_tbl pv JOIN alu_contract_milestones_tbl m ON m.id = pv.milestone_id WHERE m.contract_id = ${id}` as any[]
  if (count) throw new AluError("على دفعات العقد سندات قبض — فك ربطها أولاً")
  await sql`DELETE FROM alu_contracts_tbl WHERE id = ${id}`
  await logContract(Number(contract.project_id), "delete", contract.contract_no, {}, null, userId)
}

/** سندات مرشحة للربط: قبض/فواتير مبيعات لعميل المشروع غير مستنفدة */
export async function aluVoucherCandidates(projectId: number, kind: string, search: string) {
  const [project] = await sql`SELECT customer_account_id FROM alu_projects_tbl WHERE id = ${projectId}` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  const type = kind === "invoice" ? SALES_INVOICE : RECEIPT
  const like = `%${search.trim()}%`
  return sql`
    SELECT vh.id, vh.vch_code, vh.vch_type, vh.vch_date::date::text AS vch_date, vh.amount, vh.note,
      vh.amount - COALESCE((SELECT SUM(pv.amount) FROM alu_project_vouchers_tbl pv WHERE pv.voucher_id = vh.id), 0) AS free_amount
    FROM voucher_header_tbl vh
    WHERE vh.vch_type = ${type} AND COALESCE(vh.status, 1) <> 3 AND vh.account_id = ${Number(project.customer_account_id) || 0}
      AND vh.amount - COALESCE((SELECT SUM(pv.amount) FROM alu_project_vouchers_tbl pv WHERE pv.voucher_id = vh.id), 0) > 0.005
      AND (${search.trim()} = '' OR vh.vch_code ILIKE ${like} OR COALESCE(vh.note, '') ILIKE ${like})
    ORDER BY vh.vch_date DESC, vh.id DESC LIMIT 50` as Promise<any[]>
}

/** ربط سند: قبض (بمبلغ ≤ غير المستنفد، اختيارياً لدفعة) أو فاتورة مبيعات (بكامل مبلغها) */
export async function linkAluVoucher(projectId: number, input: Record<string, any>, userId: string) {
  const [project] = await sql`SELECT id, customer_account_id FROM alu_projects_tbl WHERE id = ${projectId} FOR UPDATE` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  const voucherId = Number(input.voucher_id) || 0
  const [voucher] = await sql`SELECT id, vch_code, vch_type, amount, status, account_id FROM voucher_header_tbl WHERE id = ${voucherId} FOR UPDATE` as any[]
  if (!voucher || ![RECEIPT, ...INVOICE_LINK_TYPES].includes(Number(voucher.vch_type))) throw new AluError("يُربط سند قبض أو فاتورة مبيعات فقط")
  if (Number(voucher.status) === 3) throw new AluError("السند ملغى")
  if (Number(voucher.account_id) !== Number(project.customer_account_id)) throw new AluError("السند ليس لعميل المشروع")
  const [{ used }] = await sql`SELECT COALESCE(SUM(amount), 0) AS used FROM alu_project_vouchers_tbl WHERE voucher_id = ${voucherId}` as any[]
  const free = round(num(voucher.amount) - num(used), 4)
  let amount = Number(voucher.vch_type) === RECEIPT && input.amount !== "" && input.amount != null ? round(num(input.amount), 4) : free
  if (Number(voucher.vch_type) !== RECEIPT && num(used) > 0) throw new AluError("الفاتورة مربوطة مسبقاً")
  if (!(amount > 0)) throw new AluError("لا يوجد مبلغ متاح في السند")
  if (amount > free + 0.0001) throw new AluError(`المبلغ أكبر من المتاح في السند (${free})`)
  let milestoneId: number | null = Number(input.milestone_id) || null
  if (milestoneId) {
    if (Number(voucher.vch_type) !== RECEIPT) throw new AluError("تُربط الدفعات بسندات القبض فقط")
    const [milestone] = await sql`SELECT m.id FROM alu_contract_milestones_tbl m JOIN alu_contracts_tbl c ON c.id = m.contract_id
      WHERE m.id = ${milestoneId} AND c.project_id = ${projectId} AND c.status <> 'cancelled'` as any[]
    if (!milestone) throw new AluError("الدفعة لا تخص عقد المشروع")
  } else milestoneId = null
  await sql`INSERT INTO alu_project_vouchers_tbl (project_id, voucher_id, milestone_id, amount, created_by) VALUES (${projectId}, ${voucherId}, ${milestoneId}, ${amount}, ${userId})`
  await logContract(projectId, "create", voucher.vch_code, { amount, milestone_id: milestoneId }, null, userId)
}

export async function unlinkAluVoucher(projectId: number, linkId: number, userId: string) {
  const [row] = await sql`DELETE FROM alu_project_vouchers_tbl pv USING voucher_header_tbl vh WHERE pv.id = ${linkId} AND pv.project_id = ${projectId} AND vh.id = pv.voucher_id RETURNING vh.vch_code, pv.amount` as any[]
  if (!row) throw new AluError("الربط غير موجود", 404)
  await logContract(projectId, "delete", row.vch_code, { amount: num(row.amount) }, null, userId)
}

/** جدول دفعات مقترح من قيمة العقد: مقدمة/تصنيع/توريد/تركيب/محتجز */
export function suggestedMilestones(value: number, retentionPercent: number) {
  const retention = Math.max(0, Math.min(50, retentionPercent))
  const rest = 100 - retention
  const parts: [string, string, number][] = [["دفعة مقدمة عند التوقيع", "advance", 30], ["عند بدء التصنيع", "progress", 30], ["عند التوريد للموقع", "delivery", 25], ["عند إنجاز التركيب", "installation", 15]]
  const scale = rest / 100
  const rows = parts.map(([title, kind, pct]) => ({ title, kind, percent: round(pct * scale, 3), amount: round((value * pct * scale) / 100) }))
  if (retention > 0) rows.push({ title: "المحتجز (يُصرف بعد فترة الضمان)", kind: "retention", percent: retention, amount: round((value * retention) / 100) })
  return rows
}
