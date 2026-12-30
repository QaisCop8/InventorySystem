import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { authorizeUserAdmin } from "@/lib/user-admin-access"
import { ensureDemoColumns, getDemoState } from "@/lib/demo/state"
import { tourSteps, type TourStatus } from "@/lib/demo/tour"
import { PURCHASE_INVOICE_VCH_TYPE, SALES_INVOICE_VCH_TYPE } from "@/app/api/sales-vouchers/_lib"
import { RECEIPT_VCH_TYPE } from "@/app/api/receipts/_lib"

export const dynamic = "force-dynamic"

type Tour = { dismissed?: boolean; seen?: string[] }

/** حركات المستخدم نفسه بعد اكتمال البيانات الجاهزة (سنداتها تحمل رقماً يدوياً يبدأ بـ DEMO-) */
async function actionsDone(kind: string, since: string): Promise<string[]> {
  if (kind === "restaurant") {
    const [row] = await sql`
      SELECT EXISTS (SELECT 1 FROM restaurant_orders_tbl WHERE kitchen_sent_at > ${since}::timestamptz) AS kitchen,
        EXISTS (SELECT 1 FROM restaurant_orders_tbl WHERE kitchen_done_at > ${since}::timestamptz) AS ready,
        EXISTS (SELECT 1 FROM restaurant_order_payments_tbl WHERE created_at > ${since}::timestamptz) AS pay`
    return Object.entries(row).filter(([, done]) => done).map(([id]) => id)
  }
  const types: Record<string, number> = { sale: SALES_INVOICE_VCH_TYPE, purchase: PURCHASE_INVOICE_VCH_TYPE, receipt: RECEIPT_VCH_TYPE }
  const rows = await sql`SELECT DISTINCT vch_type FROM voucher_header_tbl
    WHERE vch_type = ANY(${Object.values(types)}::int[]) AND COALESCE(status, 1) <> 3 AND COALESCE(manual_voucher, '') NOT LIKE 'DEMO-%'`
  const found = new Set(rows.map((row: any) => Number(row.vch_type)))
  return Object.entries(types).filter(([, type]) => found.has(type)).map(([id]) => id)
}

async function tourStatus(): Promise<TourStatus> {
  const state = await getDemoState()
  if (!state || state.converted) return { active: false }
  if (!state.completed) return { active: false, pending: true }
  // شركات أُنشئت قبل عمود completed_at: آخر دفعة في التعبئة تكتب onboarding_assistant_state
  const [row] = await sql`SELECT to_jsonb(d)->'tour' AS tour,
      COALESCE(to_jsonb(d)->>'completed_at', (SELECT MAX(updated_at)::text FROM onboarding_assistant_state), d.created_at::text) AS since
    FROM demo_state d WHERE id = 1`
  const tour: Tour = row?.tour || {}
  if (tour.dismissed) return { active: false }
  const done = new Set([...(await actionsDone(state.kind, String(row.since))), ...(tour.seen || [])])
  return { active: true, kind: state.kind, done: tourSteps(state.kind).filter((step) => done.has(step.id)).map((step) => step.id) }
}

// الجولة لمدير الشركة الذي أنشأ التجربة؛ غيره (والشركات العادية) لا يرى شيئاً
export async function GET(request: NextRequest) {
  try {
    if (!(await authorizeUserAdmin(request)).ok) return NextResponse.json({ active: false })
    return NextResponse.json(await tourStatus())
  } catch (error) {
    console.error("[demo/tour] GET", error)
    return NextResponse.json({ error: "تعذر تحميل خطوات التجربة" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const authorization = await authorizeUserAdmin(request)
  if (!authorization.ok) return authorization.response
  try {
    const body = await request.json().catch(() => ({}))
    const state = await getDemoState()
    if (!state?.completed || state.converted) return NextResponse.json({ active: false })
    await ensureDemoColumns()
    if (body.action === "dismiss") {
      await sql`UPDATE demo_state SET tour = COALESCE(tour, '{}'::jsonb) || '{"dismissed": true}'::jsonb WHERE id = 1`
    } else if (body.action === "seen" && tourSteps(state.kind).some((step) => step.view && step.id === body.step)) {
      await sql`UPDATE demo_state SET tour = jsonb_set(COALESCE(tour, '{}'::jsonb), '{seen}', COALESCE(tour->'seen', '[]'::jsonb) || ${JSON.stringify([body.step])}::jsonb)
        WHERE id = 1 AND NOT COALESCE(tour->'seen', '[]'::jsonb) @> ${JSON.stringify([body.step])}::jsonb`
    } else return NextResponse.json({ error: "الخطوة غير صالحة" }, { status: 400 })
    return NextResponse.json(await tourStatus())
  } catch (error) {
    console.error("[demo/tour] POST", error)
    return NextResponse.json({ error: "تعذر حفظ خطوات التجربة" }, { status: 500 })
  }
}
