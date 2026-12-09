import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { getBaseCurrencyId } from "@/lib/auto-journals"
import { AluError, calcOpening, getAluSystem, loadProductInfo } from "@/lib/aluminium-systems"
import { ensureAluProjectTables } from "@/lib/aluminium-projects"
import { priceLine, quoteTotals } from "@/lib/alu-quote-calc"
export { priceLine, quoteTotals }

// عروض أسعار الألمنيوم (المرحلة D — ~/.claude/plans/aluminium-profiles.md):
// عرض من فتحات المشروع ⇐ لكل فتحة تكلفة من معادلات نظامها (لقطة محفوظة) + تسعير بهامش أو بسعر للمتر/القطعة/الكغم
// + نقل ومصاريف أخرى وخصم وضريبة ⇐ اعتماد (صلاحية «اعتماد») ⇐ تحويل لطلبية مبيعات بالمسار القائم (lib/orders createOrder).
// مراجعة العرض = نسخة جديدة برقم مراجعة +1 والقديمة «مستبدلة». العرض المعتمد/المحوَّل مقفل.

export const ALU_QUOTE_STATUSES = ["draft", "sent", "approved", "rejected", "converting", "converted", "superseded"] as const
const EDITABLE = ["draft", "sent"]

export function ensureAluQuoteTables() {
  return runSchemaOnce("lib/aluminium-quotes.ts#ensureAluQuoteTables", async () => {
    await ensureAluProjectTables()
    // صنف البيع الافتراضي للنظام (مثل «شباك سحاب 4500») — يُستخدم لسطور الطلبية عند التحويل
    await sql`ALTER TABLE alu_systems_tbl ADD COLUMN IF NOT EXISTS sale_product_id INTEGER REFERENCES products(id)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_quotes_tbl (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE RESTRICT,
        quote_no VARCHAR(40) NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        status VARCHAR(20) NOT NULL DEFAULT 'draft',
        quote_date DATE NOT NULL DEFAULT CURRENT_DATE,
        valid_until DATE,
        currency_id INTEGER,
        transport_amount NUMERIC(18,4) NOT NULL DEFAULT 0,
        other_amount NUMERIC(18,4) NOT NULL DEFAULT 0,
        other_label VARCHAR(120),
        discount_percent NUMERIC(7,3) NOT NULL DEFAULT 0,
        discount_amount NUMERIC(18,4) NOT NULL DEFAULT 0,
        vat_percent NUMERIC(7,3) NOT NULL DEFAULT 0,
        lines_total NUMERIC(18,4) NOT NULL DEFAULT 0,
        cost_total NUMERIC(18,4) NOT NULL DEFAULT 0,
        discount_total NUMERIC(18,4) NOT NULL DEFAULT 0,
        taxable_total NUMERIC(18,4) NOT NULL DEFAULT 0,
        vat_amount NUMERIC(18,4) NOT NULL DEFAULT 0,
        grand_total NUMERIC(18,4) NOT NULL DEFAULT 0,
        terms TEXT,
        notes TEXT,
        status_reason VARCHAR(500),
        approved_by TEXT, approved_at TIMESTAMPTZ,
        sales_order_id INTEGER, sales_order_number VARCHAR(60),
        created_by TEXT, updated_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_quotes_no_rev_uq ON alu_quotes_tbl (LOWER(quote_no), revision)`
    await sql`CREATE INDEX IF NOT EXISTS alu_quotes_project_idx ON alu_quotes_tbl (project_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_quote_lines_tbl (
        id SERIAL PRIMARY KEY,
        quote_id INTEGER NOT NULL REFERENCES alu_quotes_tbl(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        line_type VARCHAR(10) NOT NULL DEFAULT 'opening',
        opening_id INTEGER,
        opening_revision INTEGER,
        ref_code VARCHAR(30),
        location VARCHAR(120),
        description VARCHAR(300),
        system_id INTEGER,
        sale_product_id INTEGER REFERENCES products(id),
        width_mm NUMERIC(10,1), height_mm NUMERIC(10,1), sashes INTEGER, color VARCHAR(60), glass_product_id INTEGER,
        quantity NUMERIC(14,3) NOT NULL DEFAULT 1,
        area_m2 NUMERIC(14,4) NOT NULL DEFAULT 0,
        perimeter_lm NUMERIC(14,4) NOT NULL DEFAULT 0,
        weight_kg NUMERIC(14,3) NOT NULL DEFAULT 0,
        cost_total NUMERIC(18,4) NOT NULL DEFAULT 0,
        pricing_basis VARCHAR(10) NOT NULL DEFAULT 'm2',
        margin_percent NUMERIC(8,3) NOT NULL DEFAULT 0,
        rate NUMERIC(18,4),
        unit_price NUMERIC(18,4) NOT NULL DEFAULT 0,
        line_total NUMERIC(18,4) NOT NULL DEFAULT 0,
        calc_errors INTEGER NOT NULL DEFAULT 0,
        breakdown JSONB NOT NULL DEFAULT '{}'::jsonb
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_quote_lines_quote_idx ON alu_quote_lines_tbl (quote_id, sort_order)`
  })
}

const round = (value: number, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits
const num = (value: unknown, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? n : fallback }
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) ? String(value) : null)

/** تكلفة الفتحات من معادلات أنظمتها الآن (لقطة تُحفظ في سطر العرض) */
export async function costOpenings(openings: any[], date: string) {
  const systems = new Map<number, any>()
  for (const id of new Set(openings.map((row) => Number(row.system_id)))) systems.set(id, await getAluSystem(id))
  const productIds = new Set<number>()
  for (const system of systems.values()) for (const component of system?.components || []) productIds.add(Number(component.product_id))
  for (const row of openings) if (row.glass_product_id) productIds.add(Number(row.glass_product_id))
  const products = await loadProductInfo([...productIds], date)
  return openings.map((opening) => {
    const system = systems.get(Number(opening.system_id))
    if (!system) return { opening, system: null, result: null, error: "النظام غير موجود" }
    const components = system.components.map((component: any) => (opening.glass_product_id && component.role === "glass" ? { ...component, product_id: opening.glass_product_id, unit_id: null } : component))
    try {
      return { opening, system, result: calcOpening(system, components, products, { width_mm: num(opening.width_mm), height_mm: num(opening.height_mm), sashes: num(opening.sashes), quantity: num(opening.quantity) }), error: null }
    } catch (error) {
      return { opening, system, result: null, error: error instanceof Error ? error.message : "خطأ في الحساب" }
    }
  })
}
function openingLine(costed: Awaited<ReturnType<typeof costOpenings>>[number], previous?: any) {
  const { opening, system, result } = costed
  const totals = result?.totals
  return {
    line_type: "opening", opening_id: Number(opening.id), opening_revision: Number(opening.revision) || 1, ref_code: opening.ref_code, location: opening.location,
    description: previous?.description ?? (system ? `${system.name}${opening.color ? ` — ${opening.color}` : ""}` : opening.ref_code),
    system_id: Number(opening.system_id), sale_product_id: previous?.sale_product_id ?? system?.sale_product_id ?? null,
    width_mm: num(opening.width_mm), height_mm: num(opening.height_mm), sashes: num(opening.sashes), color: opening.color, glass_product_id: opening.glass_product_id,
    quantity: num(opening.quantity), area_m2: num(totals?.area_m2), perimeter_lm: num(totals?.perimeter_lm), weight_kg: num(totals?.weight_kg), cost_total: num(totals?.total_cost),
    pricing_basis: previous?.pricing_basis ?? system?.pricing_basis ?? "m2", margin_percent: previous?.margin_percent ?? num(system?.margin_percent),
    rate: previous?.rate ?? null,
    calc_errors: costed.error ? 1 : num(result?.errors),
    breakdown: {
      materials: num(totals?.materials), by_role: totals?.by_role || {}, manufacturing: num(totals?.manufacturing), labor: num(totals?.labor), installation: num(totals?.installation),
      errors: costed.error ? [costed.error] : (result?.lines || []).filter((line) => line.error).map((line) => `${line.label || line.product_name}: ${line.error}`),
      warnings: [...(result?.warnings || []), ...(result?.lines || []).filter((line) => line.warning).map((line) => `${line.label || line.product_name}: ${line.warning}`)],
    },
  }
}

async function writeLines(quoteId: number, lines: any[]) {
  await sql`DELETE FROM alu_quote_lines_tbl WHERE quote_id = ${quoteId}`
  let order = 0
  for (const raw of lines) {
    const line = priceLine(raw)
    await sql`
      INSERT INTO alu_quote_lines_tbl (quote_id, sort_order, line_type, opening_id, opening_revision, ref_code, location, description, system_id, sale_product_id,
        width_mm, height_mm, sashes, color, glass_product_id, quantity, area_m2, perimeter_lm, weight_kg, cost_total, pricing_basis, margin_percent, rate, unit_price, line_total, calc_errors, breakdown)
      VALUES (${quoteId}, ${++order}, ${line.line_type === "extra" ? "extra" : "opening"}, ${line.opening_id ?? null}, ${line.opening_revision ?? null}, ${text(line.ref_code, 30)},
        ${text(line.location, 120)}, ${text(line.description, 300)}, ${line.system_id ?? null}, ${Number(line.sale_product_id) || null},
        ${line.width_mm ?? null}, ${line.height_mm ?? null}, ${line.sashes ?? null}, ${text(line.color, 60)}, ${line.glass_product_id ?? null},
        ${line.quantity}, ${num(line.area_m2)}, ${num(line.perimeter_lm)}, ${num(line.weight_kg)}, ${num(line.cost_total)}, ${line.pricing_basis}, ${line.margin_percent}, ${line.rate},
        ${line.unit_price}, ${line.line_total}, ${num(line.calc_errors)}, ${JSON.stringify(line.breakdown || {})}::jsonb)`
  }
}
async function writeTotals(quoteId: number) {
  const [header] = await sql`SELECT * FROM alu_quotes_tbl WHERE id = ${quoteId}` as any[]
  const lines = await sql`SELECT line_total, cost_total FROM alu_quote_lines_tbl WHERE quote_id = ${quoteId}` as any[]
  const totals = quoteTotals(header, lines)
  await sql`UPDATE alu_quotes_tbl SET lines_total = ${totals.lines_total}, cost_total = ${totals.cost_total}, discount_total = ${totals.discount_total},
    taxable_total = ${totals.taxable_total}, vat_amount = ${totals.vat_amount}, grand_total = ${totals.grand_total}, updated_at = NOW() WHERE id = ${quoteId}`
}
async function logProject(projectId: number, action: string, ref: string, changes: Record<string, unknown>, reason: string | null, userId: string) {
  await sql`INSERT INTO alu_project_revisions_tbl (project_id, entity, action, ref, changes, reason, user_id)
    VALUES (${projectId}, 'quote', ${action}, ${ref}, ${JSON.stringify(changes)}::jsonb, ${reason}, ${userId})`
}
const quoteRef = (quote: any) => `${quote.quote_no}${Number(quote.revision) > 1 ? ` R${quote.revision}` : ""}`
/** ترقية حالة المشروع للأمام فقط (لا تعيد مشروعاً متقدماً للخلف) */
async function advanceProject(projectId: number, to: "quoted" | "approved", userId: string) {
  const from = to === "quoted" ? ["lead", "measuring"] : ["lead", "measuring", "quoted"]
  const [row] = await sql`UPDATE alu_projects_tbl p SET status = ${to}, updated_at = NOW() FROM (SELECT status AS old FROM alu_projects_tbl WHERE id = ${projectId}) o
    WHERE p.id = ${projectId} AND p.status = ANY(${from}::text[]) RETURNING o.old` as any[]
  if (row) await sql`INSERT INTO alu_project_revisions_tbl (project_id, entity, action, changes, reason, user_id)
    VALUES (${projectId}, 'project', 'status', ${JSON.stringify({ status: [row.old, to] })}::jsonb, 'عرض السعر', ${userId})`
}

// ── قراءة ──
export async function listAluQuotes(projectId?: number) {
  await ensureAluQuoteTables()
  const pid = Number(projectId) || 0
  return sql`
    SELECT q.id, q.project_id, q.quote_no, q.revision, q.status, q.quote_date, q.valid_until, q.grand_total, q.cost_total, q.taxable_total, q.sales_order_id, q.sales_order_number,
      p.code AS project_code, p.name AS project_name, a.name AS customer_name, c.currency_code,
      (SELECT COUNT(*) FROM alu_quote_lines_tbl l WHERE l.quote_id = q.id)::int AS lines_count
    FROM alu_quotes_tbl q
    JOIN alu_projects_tbl p ON p.id = q.project_id
    LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN currency c ON c.id = q.currency_id
    WHERE (${pid} = 0 OR q.project_id = ${pid})
    ORDER BY q.id DESC` as Promise<any[]>
}

export async function getAluQuote(id: number) {
  await ensureAluQuoteTables()
  const [quote] = await sql`
    SELECT q.*, p.code AS project_code, p.name AS project_name, p.site_address, p.contact_name, p.contact_phone, p.customer_account_id, p.status AS project_status,
      a.code AS customer_code, a.name AS customer_name, c.currency_code, c.currency_name,
      ua.full_name AS approved_by_name
    FROM alu_quotes_tbl q
    JOIN alu_projects_tbl p ON p.id = q.project_id
    LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN currency c ON c.id = q.currency_id
    LEFT JOIN user_settings ua ON ua.user_id::text = q.approved_by
    WHERE q.id = ${id}` as any[]
  if (!quote) return null
  const lines = await sql`
    SELECT l.*, s.code AS system_code, s.name AS system_name, s.kind AS system_kind, sp.product_code AS sale_product_code, sp.product_name AS sale_product_name,
      g.product_name AS glass_name, o.revision AS current_opening_revision, (o.id IS NULL AND l.opening_id IS NOT NULL) AS opening_deleted
    FROM alu_quote_lines_tbl l
    LEFT JOIN alu_systems_tbl s ON s.id = l.system_id
    LEFT JOIN products sp ON sp.id = l.sale_product_id
    LEFT JOIN products g ON g.id = l.glass_product_id
    LEFT JOIN alu_openings_tbl o ON o.id = l.opening_id
    WHERE l.quote_id = ${id} ORDER BY l.sort_order, l.id` as any[]
  const priced = lines.map((line) => ({ ...priceLine(line), ...line, effective_rate: priceLine(line).effective_rate, effective_margin: priceLine(line).effective_margin,
    opening_changed: line.opening_id != null && (line.opening_deleted || Number(line.current_opening_revision) !== Number(line.opening_revision)) }))
  const totals = quoteTotals(quote, lines)
  return { ...quote, lines: priced, totals, editable: EDITABLE.includes(quote.status) }
}

// ── إنشاء / تعديل ──
/** عرض جديد من كل فتحات المشروع (بعد حسابها الآن) */
export async function createAluQuote(input: Record<string, any>, userId: string) {
  const projectId = Number(input.project_id) || 0
  const [project] = await sql`SELECT id, code, status FROM alu_projects_tbl WHERE id = ${projectId} FOR UPDATE` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  if (project.status === "cancelled") throw new AluError("المشروع ملغى")
  const openings = await sql`SELECT * FROM alu_openings_tbl WHERE project_id = ${projectId} ORDER BY sort_order, id` as any[]
  if (!openings.length) throw new AluError("لا توجد فتحات في المشروع — أضف الفتحات أولاً")
  const date = isoDate(input.quote_date) || new Date().toISOString().slice(0, 10)
  const [seq] = await sql`SELECT COUNT(DISTINCT LOWER(quote_no))::int + 1 AS n FROM alu_quotes_tbl WHERE project_id = ${projectId}` as any[]
  let quoteNo = `${project.code}-Q${seq.n}`
  for (let i = 1; (await sql`SELECT 1 FROM alu_quotes_tbl WHERE LOWER(quote_no) = LOWER(${quoteNo})` as any[]).length; i++) quoteNo = `${project.code}-Q${seq.n + i}`
  const valid = new Date(`${date}T00:00:00Z`); valid.setUTCDate(valid.getUTCDate() + (Number(input.valid_days) || 15))
  const [quote] = await sql`
    INSERT INTO alu_quotes_tbl (project_id, quote_no, revision, status, quote_date, valid_until, currency_id, vat_percent, terms, created_by, updated_by)
    VALUES (${projectId}, ${quoteNo}, 1, 'draft', ${date}, ${valid.toISOString().slice(0, 10)}, ${await getBaseCurrencyId()}, ${num(input.vat_percent)},
      ${text(input.terms, 4000) || "الأسعار تشمل التوريد والتصنيع والتركيب حسب المواصفات أعلاه. دفعة مقدمة 50% عند التوقيع والباقي عند التسليم. العرض ساري حتى التاريخ المذكور."},
      ${userId}, ${userId}) RETURNING id` as any[]
  await writeLines(quote.id, (await costOpenings(openings, date)).map((costed) => openingLine(costed)))
  await writeTotals(quote.id)
  await logProject(projectId, "create", quoteNo, {}, null, userId)
  await advanceProject(projectId, "quoted", userId)
  return Number(quote.id)
}

async function lockQuote(id: number) {
  const [quote] = await sql`SELECT * FROM alu_quotes_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!quote) throw new AluError("العرض غير موجود", 404)
  return quote
}
const ensureEditable = (quote: any) => {
  if (!EDITABLE.includes(quote.status)) throw new AluError("العرض مقفل (معتمد/مرفوض/محوَّل/مستبدل) — أنشئ مراجعة جديدة للتعديل")
}

/** حفظ الرأس والأسطر (التسعير فقط — المقاسات والتكلفة من الفتحات، تُحدَّث بـ«إعادة الحساب») */
export async function saveAluQuote(input: Record<string, any>, userId: string) {
  const quote = await lockQuote(Number(input.id) || 0)
  ensureEditable(quote)
  for (const [value, label] of [[input.transport_amount, "النقل"], [input.other_amount, "مصاريف أخرى"], [input.discount_amount, "الخصم"]] as const) if (num(value) < 0) throw new AluError(`${label} لا يكون سالباً`)
  if (num(input.discount_percent) < 0 || num(input.discount_percent) > 100) throw new AluError("نسبة الخصم بين 0 و100")
  if (num(input.vat_percent) < 0 || num(input.vat_percent) > 100) throw new AluError("نسبة الضريبة بين 0 و100")
  const quoteDate = isoDate(input.quote_date) || String(quote.quote_date).slice(0, 10)
  const validUntil = input.valid_until === undefined ? (quote.valid_until ? new Date(quote.valid_until).toISOString().slice(0, 10) : null) : isoDate(input.valid_until)
  if (validUntil && validUntil < quoteDate) throw new AluError("تاريخ الصلاحية قبل تاريخ العرض")
  await sql`
    UPDATE alu_quotes_tbl SET quote_date = ${quoteDate}, valid_until = ${validUntil}, transport_amount = ${num(input.transport_amount)}, other_amount = ${num(input.other_amount)},
      other_label = ${text(input.other_label, 120)}, discount_percent = ${num(input.discount_percent)}, discount_amount = ${num(input.discount_amount)}, vat_percent = ${num(input.vat_percent)},
      terms = ${text(input.terms, 4000)}, notes = ${text(input.notes, 4000)}, updated_by = ${userId}, updated_at = NOW()
    WHERE id = ${quote.id}`
  if (Array.isArray(input.lines)) {
    const stored = new Map((await sql`SELECT * FROM alu_quote_lines_tbl WHERE quote_id = ${quote.id}` as any[]).map((line) => [Number(line.id), line]))
    const productIds = input.lines.map((line: any) => Number(line.sale_product_id)).filter((id: number) => id > 0)
    if (productIds.length) {
      const found = new Set((await sql`SELECT id FROM products WHERE id = ANY(${productIds}::int[]) AND COALESCE(deleted, false) = false` as any[]).map((row) => Number(row.id)))
      const missing = productIds.find((id: number) => !found.has(id))
      if (missing) throw new AluError("صنف البيع لبعض الأسطر غير موجود")
    }
    const lines = input.lines.map((line: any, index: number) => {
      const base = line.id ? stored.get(Number(line.id)) : null
      if (line.id && !base) throw new AluError(`السطر ${index + 1} غير موجود في العرض`)
      const pricing = {
        sale_product_id: Number(line.sale_product_id) || null, description: line.description, pricing_basis: line.pricing_basis,
        margin_percent: num(line.margin_percent), rate: line.rate === "" || line.rate === null || line.rate === undefined ? null : num(line.rate),
      }
      if (pricing.margin_percent < -100 || pricing.margin_percent > 1000) throw new AluError(`السطر ${index + 1}: نسبة الربح غير منطقية`)
      if (base) return { ...base, ...pricing, breakdown: base.breakdown }
      // سطر إضافي (تركيب خاص، نقل للطوابق، فك قديم…) — وصف + كمية + سعر القطعة
      if (!text(line.description, 300)) throw new AluError(`السطر الإضافي ${index + 1}: اكتب الوصف`)
      const quantity = num(line.quantity)
      if (!(quantity > 0)) throw new AluError(`السطر الإضافي ${index + 1}: الكمية أكبر من صفر`)
      return { line_type: "extra", ...pricing, pricing_basis: "unit", quantity, cost_total: Math.max(0, num(line.cost_total)), ref_code: text(line.ref_code, 30), breakdown: {} }
    })
    await writeLines(quote.id, lines)
  }
  await writeTotals(quote.id)
  if (input.status === "sent" && quote.status === "draft") {
    await sql`UPDATE alu_quotes_tbl SET status = 'sent' WHERE id = ${quote.id}`
    await logProject(quote.project_id, "status", quoteRef(quote), { status: ["draft", "sent"] }, null, userId)
  }
  return Number(quote.id)
}

/** إعادة حساب تكلفة الأسطر من الفتحات الحالية (تُحفظ تعديلات التسعير: الهامش/السعر/صنف البيع/الوصف) */
export async function recalcAluQuote(id: number, userId: string) {
  const quote = await lockQuote(id)
  ensureEditable(quote)
  const existing = await sql`SELECT * FROM alu_quote_lines_tbl WHERE quote_id = ${id} ORDER BY sort_order` as any[]
  const openings = await sql`SELECT * FROM alu_openings_tbl WHERE project_id = ${quote.project_id} ORDER BY sort_order, id` as any[]
  const previous = new Map(existing.filter((line) => line.opening_id).map((line) => [Number(line.opening_id), line]))
  const costed = await costOpenings(openings, new Date().toISOString().slice(0, 10))
  const lines = [...costed.map((row) => openingLine(row, previous.get(Number(row.opening.id)))), ...existing.filter((line) => line.line_type === "extra")]
  await writeLines(id, lines)
  await writeTotals(id)
  await sql`UPDATE alu_quotes_tbl SET updated_by = ${userId} WHERE id = ${id}`
  await logProject(quote.project_id, "update", quoteRef(quote), { recalculated: [null, openings.length] }, null, userId)
  return id
}

/** مراجعة جديدة: نسخة كاملة برقم مراجعة +1 (مسودة) والأصل «مستبدل» */
export async function reviseAluQuote(id: number, userId: string) {
  const quote = await lockQuote(id)
  if (["converted", "converting"].includes(quote.status)) throw new AluError("العرض محوَّل لطلبية — لا يمكن مراجعته")
  const [latest] = await sql`SELECT MAX(revision)::int AS r FROM alu_quotes_tbl WHERE LOWER(quote_no) = LOWER(${quote.quote_no})` as any[]
  if (Number(latest.r) !== Number(quote.revision)) throw new AluError("توجد مراجعة أحدث لهذا العرض — افتحها")
  const [copy] = await sql`
    INSERT INTO alu_quotes_tbl (project_id, quote_no, revision, status, quote_date, valid_until, currency_id, transport_amount, other_amount, other_label, discount_percent, discount_amount,
      vat_percent, lines_total, cost_total, discount_total, taxable_total, vat_amount, grand_total, terms, notes, created_by, updated_by)
    SELECT project_id, quote_no, revision + 1, 'draft', CURRENT_DATE, valid_until, currency_id, transport_amount, other_amount, other_label, discount_percent, discount_amount,
      vat_percent, lines_total, cost_total, discount_total, taxable_total, vat_amount, grand_total, terms, notes, ${userId}, ${userId}
    FROM alu_quotes_tbl WHERE id = ${id} RETURNING id` as any[]
  await sql`
    INSERT INTO alu_quote_lines_tbl (quote_id, sort_order, line_type, opening_id, opening_revision, ref_code, location, description, system_id, sale_product_id, width_mm, height_mm, sashes,
      color, glass_product_id, quantity, area_m2, perimeter_lm, weight_kg, cost_total, pricing_basis, margin_percent, rate, unit_price, line_total, calc_errors, breakdown)
    SELECT ${copy.id}, sort_order, line_type, opening_id, opening_revision, ref_code, location, description, system_id, sale_product_id, width_mm, height_mm, sashes,
      color, glass_product_id, quantity, area_m2, perimeter_lm, weight_kg, cost_total, pricing_basis, margin_percent, rate, unit_price, line_total, calc_errors, breakdown
    FROM alu_quote_lines_tbl WHERE quote_id = ${id}`
  const wasApproved = quote.status === "approved"
  await sql`UPDATE alu_quotes_tbl SET status = 'superseded', updated_at = NOW() WHERE id = ${id}`
  await logProject(quote.project_id, "create", `${quote.quote_no} R${Number(quote.revision) + 1}`, { status: [quote.status, "superseded"] }, wasApproved ? "مراجعة عرض معتمد" : null, userId)
  return Number(copy.id)
}

/** اعتماد / رفض / إعادة لمسودة */
export async function setAluQuoteStatus(id: number, to: "approved" | "rejected" | "draft", reason: string | null, userId: string) {
  const quote = await lockQuote(id)
  if (to === "approved") {
    if (!EDITABLE.includes(quote.status)) throw new AluError("يُعتمد العرض من حالة «مسودة» أو «مُرسل» فقط")
    const [errors] = await sql`SELECT COUNT(*)::int AS n FROM alu_quote_lines_tbl WHERE quote_id = ${id} AND calc_errors > 0` as any[]
    if (Number(errors.n)) throw new AluError("في العرض أسطر بأخطاء حساب — صحّح معادلات النظام أو الفتحات ثم أعد الحساب")
    const [lines] = await sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(line_total), 0) AS total FROM alu_quote_lines_tbl WHERE quote_id = ${id}` as any[]
    if (!Number(lines.n) || !(Number(lines.total) > 0)) throw new AluError("العرض بلا أسطر مسعّرة")
    const [other] = await sql`SELECT quote_no, revision FROM alu_quotes_tbl WHERE project_id = ${quote.project_id} AND id <> ${id} AND status IN ('approved', 'converting', 'converted') LIMIT 1` as any[]
    if (other) throw new AluError(`يوجد عرض معتمد آخر للمشروع (${quoteRef(other)}) — ارفضه أو راجعه أولاً`)
    await sql`UPDATE alu_quotes_tbl SET status = 'approved', approved_by = ${userId}, approved_at = NOW(), status_reason = ${text(reason, 500)}, updated_at = NOW() WHERE id = ${id}`
    await advanceProject(quote.project_id, "approved", userId)
  } else if (to === "rejected") {
    if (!["draft", "sent", "approved"].includes(quote.status)) throw new AluError("لا يمكن رفض العرض بحالته الحالية")
    if (!text(reason, 500)) throw new AluError("اكتب سبب الرفض")
    await sql`UPDATE alu_quotes_tbl SET status = 'rejected', status_reason = ${text(reason, 500)}, updated_at = NOW() WHERE id = ${id}`
  } else {
    if (!["approved", "rejected", "sent"].includes(quote.status)) throw new AluError("لا يمكن إعادة العرض لمسودة بحالته الحالية")
    await sql`UPDATE alu_quotes_tbl SET status = 'draft', approved_by = NULL, approved_at = NULL, status_reason = ${text(reason, 500)}, updated_at = NOW() WHERE id = ${id}`
  }
  await logProject(quote.project_id, "status", quoteRef(quote), { status: [quote.status, to] }, text(reason, 500), userId)
}

export async function deleteAluQuote(id: number, userId: string) {
  const quote = await lockQuote(id)
  if (!["draft", "rejected"].includes(quote.status)) throw new AluError("يُحذف العرض في حالة «مسودة» أو «مرفوض» فقط")
  await sql`DELETE FROM alu_quotes_tbl WHERE id = ${id}`
  // حذف آخر مراجعة ⇐ السابقة (المستبدلة) تعود مسودة
  await sql`UPDATE alu_quotes_tbl SET status = 'draft' WHERE id = (SELECT id FROM alu_quotes_tbl WHERE LOWER(quote_no) = LOWER(${quote.quote_no}) ORDER BY revision DESC LIMIT 1) AND status = 'superseded'`
  await logProject(quote.project_id, "delete", quoteRef(quote), {}, null, userId)
}

// ── التحويل لطلبية مبيعات ──
/** يحجز العرض (approved ⇐ converting) ويعيد بيانات الطلبية — المستدعي ينشئها بـcreateOrder ثم finishConversion أو releaseConversion */
export async function claimConversion(id: number, warehouseId: number) {
  await ensureAluQuoteTables()
  const [quote] = await sql`UPDATE alu_quotes_tbl SET status = 'converting', updated_at = NOW() WHERE id = ${id} AND status = 'approved' RETURNING *` as any[]
  if (!quote) {
    const [current] = await sql`SELECT status FROM alu_quotes_tbl WHERE id = ${id}` as any[]
    if (!current) throw new AluError("العرض غير موجود", 404)
    throw new AluError(current.status === "converted" ? "العرض محوَّل لطلبية مسبقاً" : "يُحوَّل العرض المعتمد فقط")
  }
  try {
    const full = await getAluQuote(id)
    if (!full) throw new AluError("العرض غير موجود", 404)
    const missing = full.lines.find((line: any) => !line.sale_product_id)
    if (missing) throw new AluError(`حدد «صنف البيع» للسطر ${missing.ref_code || missing.description || ""} (من شاشة العرض أو صنف البيع الافتراضي للنظام)`)
    const [warehouse] = await sql`SELECT id FROM warehouses WHERE id = ${warehouseId} AND COALESCE(status, 1) <> 3` as any[]
    if (!warehouse) throw new AluError("اختر المستودع")
    const productIds = [...new Set(full.lines.map((line: any) => Number(line.sale_product_id)))]
    const units = new Map((await sql`
      SELECT DISTINCT ON (pu.product_id) pu.product_id, pu.unit_id, p.product_name
      FROM product_units pu JOIN products p ON p.id = pu.product_id
      WHERE pu.product_id = ANY(${productIds}::int[]) ORDER BY pu.product_id, (pu.to_main_qnty = 1) DESC, pu.id` as any[]).map((row) => [Number(row.product_id), row]))
    const items = full.lines.map((line: any) => {
      const unit = units.get(Number(line.sale_product_id))
      const size = line.width_mm ? ` ${Number(line.width_mm)}×${Number(line.height_mm)}` : ""
      return {
        product_id: Number(line.sale_product_id), product_name: `${line.ref_code ? `${line.ref_code} — ` : ""}${line.description || unit?.product_name || ""}${size}`.slice(0, 250),
        quantity: Number(line.quantity), price: Number(line.unit_price), discount: 0, bonus: 0, barcode: null, unit_id: unit?.unit_id || null, store_id: warehouseId,
        delivered_quantity: 0, item_status: 1,
        specifications: { alu_quote_id: id, ref_code: line.ref_code, width_mm: line.width_mm, height_mm: line.height_mm, sashes: line.sashes, color: line.color, system: line.system_name, glass: line.glass_name },
      }
    })
    return { quote: full, items }
  } catch (error) {
    await releaseConversion(id)
    throw error
  }
}
export async function releaseConversion(id: number) {
  await sql`UPDATE alu_quotes_tbl SET status = 'approved' WHERE id = ${id} AND status = 'converting'`
}
export async function finishConversion(id: number, order: { id: number; order_number: string }, userId: string) {
  const [quote] = await sql`UPDATE alu_quotes_tbl SET status = 'converted', sales_order_id = ${order.id}, sales_order_number = ${order.order_number}, updated_at = NOW()
    WHERE id = ${id} RETURNING project_id, quote_no, revision` as any[]
  await logProject(quote.project_id, "status", quoteRef(quote), { status: ["approved", "converted"], sales_order: [null, order.order_number] }, null, userId)
}
