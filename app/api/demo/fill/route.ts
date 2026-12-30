import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"
import { authorizeUserAdmin } from "@/lib/user-admin-access"
import { claimDemoStep, finishDemoStep, getDemoState, releaseDemoStep } from "@/lib/demo/state"

export const dynamic = "force-dynamic"
export const maxDuration = 300

// تعبئة الشركة التجريبية: كل POST ينفّذ دفعة واحدة، والواجهة تكرر الطلب حتى الاكتمال (components/demo/demo-fill-screen.tsx).
// يعمل فقط في شركة أُنشئت تجريبية ببيانات (صف demo_state).
export async function GET(request: NextRequest) {
  try {
    if (!(await getSessionUser(request))) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const state = await getDemoState()
    if (!state || state.completed) return NextResponse.json({ pending: false })
    const { supermarketSteps } = await import("@/lib/demo/supermarket-fill")
    return NextResponse.json({ pending: true, step: state.step, total: supermarketSteps.length, title: supermarketSteps[state.step]?.title || "" })
  } catch (error) {
    console.error("[demo/fill] GET", error)
    return NextResponse.json({ error: "تعذر تحميل حالة البيانات التجريبية" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const authorization = await authorizeUserAdmin(request)
  if (!authorization.ok) return authorization.response
  const state = await getDemoState()
  if (!state) return NextResponse.json({ error: "هذه الشركة ليست شركة ببيانات تجريبية" }, { status: 400 })
  if (state.completed) return NextResponse.json({ done: true })
  const { supermarketSteps } = await import("@/lib/demo/supermarket-fill")
  const step = supermarketSteps[state.step]
  if (!step) return NextResponse.json({ done: true })
  if (!(await claimDemoStep(state.step))) return NextResponse.json({ busy: true, step: state.step, total: supermarketSteps.length, title: step.title })
  try {
    const [user] = await sql`SELECT branch_id FROM user_settings WHERE user_id = ${authorization.userId} LIMIT 1`
    await step.run({ request, userId: String(authorization.userId), branchId: Number(user?.branch_id) || 1, state })
    const next = state.step + 1
    const done = next >= supermarketSteps.length
    await finishDemoStep(state.step, done)
    return NextResponse.json({ done, step: next, total: supermarketSteps.length, title: supermarketSteps[next]?.title || "" })
  } catch (error) {
    console.error(`[demo/fill] step ${state.step} (${step.title})`, error)
    await releaseDemoStep().catch(() => undefined)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر إضافة البيانات التجريبية", title: step.title }, { status: 500 })
  }
}
