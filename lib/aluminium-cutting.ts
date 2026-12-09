import sql from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { AluError } from "@/lib/aluminium-systems"
import { costOpenings, ensureAluQuoteTables } from "@/lib/aluminium-quotes"
import { optimizeCuts, type CutPiece, type CutSettings } from "@/lib/alu-cutting-engine"

// خطط القص ومخزون الفضلات (المرحلة E — ~/.claude/plans/aluminium-profiles.md):
// خطة لمشروع (كل الفتحات أو بعضها) ⇐ قطع القطاعات من معادلات الأنظمة ⇐ تحسين لكل صنف (فضلات ثم بارات جديدة)
// ⇐ مسودة ⇐ اعتماد (حجز الفضلات المستخدمة) ⇐ تنفيذ القص (الفضلات المحجوزة «مستخدمة» والباقي ≥ الحد الأدنى فضلات جديدة).
// + قائمة ألواح الزجاج لكل صنف. صرف البارات من المخزون يتم في مرحلة التصنيع (F).

export function ensureAluCuttingTables() {
  return runSchemaOnce("lib/aluminium-cutting.ts#ensureAluCuttingTables", async () => {
    await ensureAluQuoteTables()
    await sql`
      CREATE TABLE IF NOT EXISTS alu_cut_plans_tbl (
        id SERIAL PRIMARY KEY,
        plan_no VARCHAR(40) NOT NULL,
        project_id INTEGER NOT NULL REFERENCES alu_projects_tbl(id) ON DELETE RESTRICT,
        opening_ids INTEGER[],
        status VARCHAR(20) NOT NULL DEFAULT 'draft',
        kerf_mm NUMERIC(6,2) NOT NULL DEFAULT 4,
        trim_mm NUMERIC(6,2) NOT NULL DEFAULT 10,
        min_offcut_mm NUMERIC(8,1) NOT NULL DEFAULT 500,
        use_offcuts BOOLEAN NOT NULL DEFAULT TRUE,
        summary JSONB NOT NULL DEFAULT '{}'::jsonb,
        notes TEXT,
        created_by TEXT, confirmed_by TEXT, cut_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        confirmed_at TIMESTAMPTZ, cut_at TIMESTAMPTZ
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS alu_cut_plans_no_uq ON alu_cut_plans_tbl (LOWER(plan_no))`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_offcuts_tbl (
        id SERIAL PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id),
        length_mm NUMERIC(8,1) NOT NULL CHECK (length_mm > 0),
        status VARCHAR(15) NOT NULL DEFAULT 'available',
        location VARCHAR(120),
        notes VARCHAR(300),
        source_plan_id INTEGER, reserved_plan_id INTEGER, used_plan_id INTEGER,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_offcuts_product_idx ON alu_offcuts_tbl (product_id, status)`
    await sql`
      CREATE TABLE IF NOT EXISTS alu_cut_plan_bars_tbl (
        id SERIAL PRIMARY KEY,
        plan_id INTEGER NOT NULL REFERENCES alu_cut_plans_tbl(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id),
        bar_no INTEGER NOT NULL,
        source VARCHAR(10) NOT NULL,
        offcut_id INTEGER REFERENCES alu_offcuts_tbl(id),
        stock_length_mm NUMERIC(8,1) NOT NULL,
        used_mm NUMERIC(10,1) NOT NULL DEFAULT 0,
        kerf_loss_mm NUMERIC(8,1) NOT NULL DEFAULT 0,
        remaining_mm NUMERIC(8,1) NOT NULL DEFAULT 0,
        leftover_kind VARCHAR(10) NOT NULL DEFAULT 'none',
        cuts JSONB NOT NULL DEFAULT '[]'::jsonb,
        produced_offcut_id INTEGER
      )`
    await sql`CREATE INDEX IF NOT EXISTS alu_cut_plan_bars_plan_idx ON alu_cut_plan_bars_tbl (plan_id, product_id, bar_no)`
  })
}

const num = (value: unknown, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? n : fallback }
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max) || null

function settingsOf(input: Record<string, any>): CutSettings {
  const kerf = num(input.kerf_mm, 4), trim = num(input.trim_mm, 10), minOffcut = num(input.min_offcut_mm, 500)
  if (kerf < 0 || kerf > 20) throw new AluError("سماكة الشفرة بين 0 و20 مم")
  if (trim < 0 || trim > 200) throw new AluError("التشذيب بين 0 و200 مم")
  if (minOffcut < 0 || minOffcut > 6000) throw new AluError("الحد الأدنى للفضلة بين 0 و6000 مم")
  return { kerf_mm: kerf, trim_mm: trim, min_offcut_mm: minOffcut, use_offcuts: input.use_offcuts !== false }
}

/** يحسب الخطة: القطع من معادلات الأنظمة ثم تحسين لكل صنف قطاع. لا يكتب شيئاً. */
async function computePlan(projectId: number, openingIds: number[] | null, settings: CutSettings) {
  const openings = (await sql`SELECT * FROM alu_openings_tbl WHERE project_id = ${projectId} ORDER BY sort_order, id` as any[])
    .filter((row) => !openingIds?.length || openingIds.includes(Number(row.id)))
  if (!openings.length) throw new AluError("لا توجد فتحات للقص — اختر فتحة واحدة على الأقل")
  const costed = await costOpenings(openings, new Date().toISOString().slice(0, 10))
  const errors: string[] = []
  const profiles = new Map<number, { product_code: string; product_name: string; pieces: CutPiece[] }>()
  const glass = new Map<string, { product_id: number; product_code: string; product_name: string; width_mm: number; height_mm: number; count: number; refs: Set<string> }>()
  for (const row of costed) {
    if (row.error || !row.result) { errors.push(`${row.opening.ref_code}: ${row.error || "خطأ في الحساب"}`); continue }
    for (const line of row.result.lines) {
      if (line.error) { errors.push(`${row.opening.ref_code} — ${line.label || line.product_name}: ${line.error}`); continue }
      const count = Math.ceil(line.pieces - 1e-9)
      if (line.role === "profile" && line.piece_length_mm) {
        const entry = profiles.get(line.product_id) || { product_code: line.product_code, product_name: line.product_name, pieces: [] }
        for (let i = 0; i < count; i++) entry.pieces.push({ length_mm: line.piece_length_mm, label: `${row.opening.ref_code}${line.label ? ` ${line.label}` : ""}`, ref: row.opening.ref_code, angle: line.cut_angle })
        profiles.set(line.product_id, entry)
      } else if ((line.role === "glass" || line.role === "mesh") && line.piece_width_mm && line.piece_height_mm) {
        const key = `${line.product_id}:${line.piece_width_mm}:${line.piece_height_mm}`
        const entry = glass.get(key) || { product_id: line.product_id, product_code: line.product_code, product_name: line.product_name, width_mm: line.piece_width_mm, height_mm: line.piece_height_mm, count: 0, refs: new Set<string>() }
        entry.count += count; entry.refs.add(row.opening.ref_code)
        glass.set(key, entry)
      }
    }
  }
  if (!profiles.size) throw new AluError("لا توجد قطع قطاعات في الفتحات المختارة — راجع مكوّنات الأنظمة (دور «قطاع» مع معادلة طول)")
  const ids = [...profiles.keys()]
  const products = new Map((await sql`SELECT id, alu_bar_length_m, alu_kg_per_m FROM products WHERE id = ANY(${ids}::int[])` as any[]).map((row) => [Number(row.id), row]))
  const offcuts = settings.use_offcuts ? await sql`SELECT id, product_id, length_mm FROM alu_offcuts_tbl WHERE product_id = ANY(${ids}::int[]) AND status = 'available'` as any[] : []
  const results = []
  for (const [productId, entry] of profiles) {
    const product = products.get(productId)
    const barMm = num(product?.alu_bar_length_m) * 1000
    if (!(barMm > 0)) { errors.push(`${entry.product_code} - ${entry.product_name}: طول البار غير محدد في بطاقة الصنف (تبويب «بروفيل ألمنيوم»)`); continue }
    let result: ReturnType<typeof optimizeCuts>
    try {
      result = optimizeCuts(entry.pieces, barMm, offcuts.filter((row) => Number(row.product_id) === productId).map((row) => ({ id: Number(row.id), length_mm: num(row.length_mm) })), settings)
    } catch (error) { throw new AluError(`${entry.product_code}: ${error instanceof Error ? error.message : "تعذر حساب القص"}`) }
    errors.push(...result.errors.map((error) => `${entry.product_code}: ${error}`))
    const kgPerM = num(product?.alu_kg_per_m)
    results.push({ product_id: productId, product_code: entry.product_code, product_name: entry.product_name, bar_length_mm: barMm, kg_per_m: kgPerM, ...result,
      new_bars_weight_kg: Math.round(result.new_bars * barMm / 1000 * kgPerM * 1000) / 1000 })
  }
  const glassList = [...glass.values()].map(({ refs, ...row }) => ({ ...row, refs: [...refs], area_m2: Math.round(row.width_mm * row.height_mm * row.count / 1e4) / 100 }))
    .sort((a, b) => a.product_code.localeCompare(b.product_code) || b.width_mm * b.height_mm - a.width_mm * a.height_mm)
  return { results, glass: glassList, errors, openings_count: openings.length }
}

async function writeBars(planId: number, computed: Awaited<ReturnType<typeof computePlan>>) {
  await sql`DELETE FROM alu_cut_plan_bars_tbl WHERE plan_id = ${planId}`
  for (const product of computed.results) {
    let index = 0
    for (const bar of product.bars) {
      await sql`
        INSERT INTO alu_cut_plan_bars_tbl (plan_id, product_id, bar_no, source, offcut_id, stock_length_mm, used_mm, kerf_loss_mm, remaining_mm, leftover_kind, cuts)
        VALUES (${planId}, ${product.product_id}, ${++index}, ${bar.source}, ${bar.offcut_id}, ${bar.stock_length_mm}, ${bar.used_mm}, ${bar.kerf_loss_mm}, ${bar.remaining_mm}, ${bar.leftover_kind}, ${JSON.stringify(bar.cuts)}::jsonb)`
    }
  }
  const summary = {
    openings_count: computed.openings_count, errors: computed.errors, glass: computed.glass,
    products: computed.results.map(({ bars: _bars, errors: _errors, ...row }) => row),
    totals: {
      new_bars: computed.results.reduce((sum, row) => sum + row.new_bars, 0), offcuts_used: computed.results.reduce((sum, row) => sum + row.offcuts_used, 0),
      pieces: computed.results.reduce((sum, row) => sum + row.pieces, 0), waste_mm: Math.round(computed.results.reduce((sum, row) => sum + row.waste_mm, 0) * 10) / 10,
      new_offcuts_mm: Math.round(computed.results.reduce((sum, row) => sum + row.new_offcuts_mm, 0) * 10) / 10, weight_kg: Math.round(computed.results.reduce((sum, row) => sum + row.new_bars_weight_kg, 0) * 1000) / 1000,
      efficiency: (() => { const stock = computed.results.reduce((sum, row) => sum + row.stock_mm, 0); return stock ? Math.round(computed.results.reduce((sum, row) => sum + row.pieces_mm, 0) / stock * 10000) / 100 : 0 })(),
    },
  }
  await sql`UPDATE alu_cut_plans_tbl SET summary = ${JSON.stringify(summary)}::jsonb, updated_at = NOW() WHERE id = ${planId}`
}

// ── الخطط ──
export async function listAluCutPlans() {
  await ensureAluCuttingTables()
  return sql`
    SELECT c.id, c.plan_no, c.project_id, c.status, c.created_at, c.cut_at, c.summary->'totals' AS totals, jsonb_array_length(COALESCE(c.summary->'errors', '[]'::jsonb)) AS errors_count,
      p.code AS project_code, p.name AS project_name
    FROM alu_cut_plans_tbl c JOIN alu_projects_tbl p ON p.id = c.project_id ORDER BY c.id DESC` as Promise<any[]>
}

export async function getAluCutPlan(id: number) {
  await ensureAluCuttingTables()
  const [plan] = await sql`
    SELECT c.*, p.code AS project_code, p.name AS project_name, a.name AS customer_name, uc.full_name AS created_by_name, ux.full_name AS cut_by_name
    FROM alu_cut_plans_tbl c JOIN alu_projects_tbl p ON p.id = c.project_id LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    LEFT JOIN user_settings uc ON uc.user_id::text = c.created_by LEFT JOIN user_settings ux ON ux.user_id::text = c.cut_by
    WHERE c.id = ${id}` as any[]
  if (!plan) return null
  const bars = await sql`SELECT b.*, o.location AS offcut_location FROM alu_cut_plan_bars_tbl b LEFT JOIN alu_offcuts_tbl o ON o.id = b.offcut_id WHERE b.plan_id = ${id} ORDER BY b.product_id, b.bar_no` as any[]
  return { ...plan, bars }
}

export async function createAluCutPlan(input: Record<string, any>, userId: string) {
  const projectId = Number(input.project_id) || 0
  const [project] = await sql`SELECT id, code, status FROM alu_projects_tbl WHERE id = ${projectId}` as any[]
  if (!project) throw new AluError("المشروع غير موجود", 404)
  if (project.status === "cancelled") throw new AluError("المشروع ملغى")
  const settings = settingsOf(input)
  const openingIds = Array.isArray(input.opening_ids) ? input.opening_ids.map(Number).filter((id: number) => id > 0) : null
  const computed = await computePlan(projectId, openingIds?.length ? openingIds : null, settings)
  const [seq] = await sql`SELECT COUNT(*)::int + 1 AS n FROM alu_cut_plans_tbl WHERE project_id = ${projectId}` as any[]
  let planNo = `${project.code}-C${seq.n}`
  for (let i = 1; (await sql`SELECT 1 FROM alu_cut_plans_tbl WHERE LOWER(plan_no) = LOWER(${planNo})` as any[]).length; i++) planNo = `${project.code}-C${seq.n + i}`
  const [plan] = await sql`
    INSERT INTO alu_cut_plans_tbl (plan_no, project_id, opening_ids, kerf_mm, trim_mm, min_offcut_mm, use_offcuts, notes, created_by)
    VALUES (${planNo}, ${projectId}, ${openingIds?.length ? openingIds : null}, ${settings.kerf_mm}, ${settings.trim_mm}, ${settings.min_offcut_mm}, ${settings.use_offcuts}, ${text(input.notes, 2000)}, ${userId})
    RETURNING id` as any[]
  await writeBars(plan.id, computed)
  return Number(plan.id)
}

async function lockPlan(id: number) {
  const [plan] = await sql`SELECT * FROM alu_cut_plans_tbl WHERE id = ${id} FOR UPDATE` as any[]
  if (!plan) throw new AluError("خطة القص غير موجودة", 404)
  return plan
}

/** إعادة الحساب (مسودة فقط) بالإعدادات الجديدة والفتحات والفضلات الحالية */
export async function recomputeAluCutPlan(id: number, input: Record<string, any>) {
  const plan = await lockPlan(id)
  if (plan.status !== "draft") throw new AluError("يُعاد حساب الخطة في حالة «مسودة» فقط")
  const settings = settingsOf({ kerf_mm: plan.kerf_mm, trim_mm: plan.trim_mm, min_offcut_mm: plan.min_offcut_mm, use_offcuts: plan.use_offcuts, ...input })
  await sql`UPDATE alu_cut_plans_tbl SET kerf_mm = ${settings.kerf_mm}, trim_mm = ${settings.trim_mm}, min_offcut_mm = ${settings.min_offcut_mm}, use_offcuts = ${settings.use_offcuts},
    notes = COALESCE(${input.notes === undefined ? null : text(input.notes, 2000)}, notes) WHERE id = ${id}`
  await writeBars(id, await computePlan(Number(plan.project_id), plan.opening_ids, settings))
}

/** اعتماد: حجز الفضلات المستخدمة (إن أُخذت فضلة منذ الحساب ⇐ يُطلب إعادة الحساب) */
export async function confirmAluCutPlan(id: number, userId: string) {
  const plan = await lockPlan(id)
  if (plan.status !== "draft") throw new AluError("تُعتمد الخطة من حالة «مسودة» فقط")
  if ((plan.summary?.errors || []).length) throw new AluError("في الخطة أخطاء (قطع أطول من البار أو أطوال بار ناقصة) — صحّحها وأعد الحساب")
  const offcutIds = (await sql`SELECT offcut_id FROM alu_cut_plan_bars_tbl WHERE plan_id = ${id} AND offcut_id IS NOT NULL` as any[]).map((row) => Number(row.offcut_id))
  if (offcutIds.length) {
    const reserved = await sql`UPDATE alu_offcuts_tbl SET status = 'reserved', reserved_plan_id = ${id}, updated_at = NOW() WHERE id = ANY(${offcutIds}::int[]) AND status = 'available' RETURNING id` as any[]
    if (reserved.length !== offcutIds.length) throw new AluError("بعض الفضلات المحسوبة لم تعد متاحة (استُخدمت في خطة أخرى) — أعد حساب الخطة")
  }
  await sql`UPDATE alu_cut_plans_tbl SET status = 'confirmed', confirmed_by = ${userId}, confirmed_at = NOW(), updated_at = NOW() WHERE id = ${id}`
}

/** تنفيذ القص: الفضلات المحجوزة ⇐ مستخدمة، والباقي ≥ الحد الأدنى ⇐ فضلة جديدة متاحة */
export async function executeAluCutPlan(id: number, location: string | null, userId: string) {
  const plan = await lockPlan(id)
  if (plan.status !== "confirmed") throw new AluError("تُنفَّذ الخطة المعتمدة فقط")
  await sql`UPDATE alu_offcuts_tbl SET status = 'used', used_plan_id = ${id}, updated_at = NOW() WHERE reserved_plan_id = ${id} AND status = 'reserved'`
  const leftovers = await sql`SELECT id, product_id, remaining_mm FROM alu_cut_plan_bars_tbl WHERE plan_id = ${id} AND leftover_kind = 'offcut' AND remaining_mm > 0` as any[]
  for (const bar of leftovers) {
    const [offcut] = await sql`INSERT INTO alu_offcuts_tbl (product_id, length_mm, status, location, notes, source_plan_id, created_by)
      VALUES (${bar.product_id}, ${bar.remaining_mm}, 'available', ${text(location, 120)}, ${`خطة قص ${plan.plan_no}`}, ${id}, ${userId}) RETURNING id` as any[]
    await sql`UPDATE alu_cut_plan_bars_tbl SET produced_offcut_id = ${offcut.id} WHERE id = ${bar.id}`
  }
  await sql`UPDATE alu_cut_plans_tbl SET status = 'cut', cut_by = ${userId}, cut_at = NOW(), updated_at = NOW() WHERE id = ${id}`
  return leftovers.length
}

/** إلغاء خطة مسودة/معتمدة (تحرير الفضلات المحجوزة) */
export async function cancelAluCutPlan(id: number) {
  const plan = await lockPlan(id)
  if (!["draft", "confirmed"].includes(plan.status)) throw new AluError("لا يمكن إلغاء خطة منفَّذة")
  await sql`UPDATE alu_offcuts_tbl SET status = 'available', reserved_plan_id = NULL, updated_at = NOW() WHERE reserved_plan_id = ${id} AND status = 'reserved'`
  await sql`UPDATE alu_cut_plans_tbl SET status = 'cancelled', updated_at = NOW() WHERE id = ${id}`
}
export async function deleteAluCutPlan(id: number) {
  const plan = await lockPlan(id)
  if (!["draft", "cancelled"].includes(plan.status)) throw new AluError("تُحذف الخطة في حالة «مسودة» أو «ملغاة» فقط")
  await sql`DELETE FROM alu_cut_plans_tbl WHERE id = ${id}`
}

// ── مخزون الفضلات ──
export async function listAluOffcuts(filter: { product_id?: number; status?: string }) {
  await ensureAluCuttingTables()
  const productId = Number(filter.product_id) || 0
  const status = filter.status || "available"
  return sql`
    SELECT o.*, p.product_code, p.product_name, p.alu_kg_per_m, sp.plan_no AS source_plan_no, rp.plan_no AS reserved_plan_no, up.plan_no AS used_plan_no
    FROM alu_offcuts_tbl o JOIN products p ON p.id = o.product_id
    LEFT JOIN alu_cut_plans_tbl sp ON sp.id = o.source_plan_id LEFT JOIN alu_cut_plans_tbl rp ON rp.id = o.reserved_plan_id LEFT JOIN alu_cut_plans_tbl up ON up.id = o.used_plan_id
    WHERE (${productId} = 0 OR o.product_id = ${productId}) AND (${status} = 'all' OR o.status = ${status})
    ORDER BY p.product_code, o.length_mm DESC LIMIT 2000` as Promise<any[]>
}
/** إدخال فضلات موجودة في الورشة يدوياً (صنف + طول + عدد) */
export async function addAluOffcuts(input: Record<string, any>, userId: string) {
  const productId = Number(input.product_id) || 0
  const length = num(input.length_mm), count = Math.trunc(num(input.count, 1))
  const [product] = await sql`SELECT id, alu_bar_length_m FROM products WHERE id = ${productId} AND COALESCE(deleted, false) = false` as any[]
  if (!product) throw new AluError("اختر صنف القطاع")
  if (!(length > 0)) throw new AluError("أدخل طول الفضلة بالمليمتر")
  if (num(product.alu_bar_length_m) > 0 && length > num(product.alu_bar_length_m) * 1000) throw new AluError("طول الفضلة أكبر من طول البار")
  if (count < 1 || count > 500) throw new AluError("العدد بين 1 و500")
  for (let i = 0; i < count; i++) {
    await sql`INSERT INTO alu_offcuts_tbl (product_id, length_mm, status, location, notes, created_by) VALUES (${productId}, ${length}, 'available', ${text(input.location, 120)}, ${text(input.notes, 300)}, ${userId})`
  }
  return count
}
/** إتلاف فضلة متاحة (تالفة/مفقودة) */
export async function scrapAluOffcut(id: number, reason: string | null) {
  const [row] = await sql`UPDATE alu_offcuts_tbl SET status = 'scrapped', notes = COALESCE(${text(reason, 300)}, notes), updated_at = NOW() WHERE id = ${id} AND status = 'available' RETURNING id` as any[]
  if (!row) throw new AluError("الفضلة غير متاحة (محجوزة أو مستخدمة)")
}
