import sql, { getPoolForDb } from "@/lib/database"

// حالة تعبئة الشركة التجريبية داخل قاعدتها. الصف يُنشأ فقط عند إنشاء الشركة (مسار trial)؛ بلا هذا الصف يرفض
// مسار التعبئة العمل، فلا يمكن إضافة بيانات تجريبية لشركة حقيقية.
export const DEMO_KINDS = ["supermarket", "restaurant"] as const
export type DemoKind = (typeof DEMO_KINDS)[number]
export const isDemoKind = (value: unknown): value is DemoKind => DEMO_KINDS.includes(value as DemoKind)

export type DemoState = { kind: DemoKind; company_name: string; end_date: string; step: number; completed: boolean; converted: boolean }

export async function seedDemoState(dbName: string, kind: DemoKind, companyName: string) {
  const client = getPoolForDb(dbName)
  await client.query(`
    CREATE TABLE IF NOT EXISTS demo_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      kind VARCHAR(20) NOT NULL,
      company_name TEXT NOT NULL,
      end_date DATE NOT NULL,
      step INTEGER NOT NULL DEFAULT 0,
      completed BOOLEAN NOT NULL DEFAULT FALSE,
      running_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`, [])
  await client.query(`INSERT INTO demo_state (id, kind, company_name, end_date) VALUES (1, $1, $2, CURRENT_DATE) ON CONFLICT (id) DO NOTHING`, [kind, companyName])
}

/** أعمدة أضيفت بعد أول إصدار من الشركات التجريبية (تُستدعى عند الكتابة فقط) */
export async function ensureDemoColumns() {
  await sql`ALTER TABLE demo_state ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS converted_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS tour JSONB`
}

export async function getDemoState(): Promise<DemoState | null> {
  const [table] = await sql`SELECT to_regclass('public.demo_state') AS name`
  if (!table?.name) return null
  const [row] = await sql`SELECT kind, company_name, end_date::text AS end_date, step, completed, to_jsonb(demo_state)->>'converted_at' IS NOT NULL AS converted FROM demo_state WHERE id = 1`
  if (!row || !isDemoKind(row.kind)) return null
  return { kind: row.kind, company_name: String(row.company_name), end_date: String(row.end_date), step: Number(row.step), completed: Boolean(row.completed), converted: Boolean(row.converted) }
}

/** حجز الدفعة لطلب واحد (تبويبان مفتوحان معاً) — الحجز المتروك يُفك بعد 3 دقائق */
export async function claimDemoStep(step: number): Promise<boolean> {
  const rows = await sql`UPDATE demo_state SET running_at = NOW() WHERE id = 1 AND step = ${step} AND NOT completed
    AND (running_at IS NULL OR running_at < NOW() - INTERVAL '3 minutes') RETURNING id`
  return rows.length > 0
}

export async function finishDemoStep(step: number, completed: boolean) {
  if (completed) await ensureDemoColumns()
  await sql`UPDATE demo_state SET step = ${step + 1}, completed = ${completed}, running_at = NULL WHERE id = 1 AND step = ${step}`
  if (completed) await sql`UPDATE demo_state SET completed_at = NOW() WHERE id = 1 AND completed`
}

export async function releaseDemoStep() {
  await sql`UPDATE demo_state SET running_at = NULL WHERE id = 1`
}
