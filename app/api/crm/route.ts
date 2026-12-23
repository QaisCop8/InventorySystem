import { NextResponse, type NextRequest } from "next/server"
import { moduleDeniedResponse } from "@/lib/company-modules"
import { authorizeAnyTransaction, authorizeTransaction } from "@/lib/transaction-permissions"
import {
  convertLead, crmDashboard, CrmError, deleteActivity, deleteDeal, deleteLead, deleteLookup, deleteStage, listActivities, listDeals, listLeads,
  loadCrmSetup, loadDeal, loadLead, moveDeal, saveActivity, saveDeal, saveLead, saveLookup, saveStage, setActivityDone,
} from "@/lib/crm"

export const dynamic = "force-dynamic"

// إدارة علاقات العملاء CRM (lib/crm.ts) — وحدة الشركة crm
// GET  ?view=setup | leads&search&status&owner_id&source_id | lead&id | deals&search&status&owner_id | deal&id
//      | activities&scope&owner_id&search | dashboard&owner_id
// POST { action: lead|lead_convert|deal|deal_move|activity|activity_done|stage|lookup, ... }
// DELETE ?kind=lead|deal|activity|stage|lookup&id=
const NO_STORE = { headers: { "Cache-Control": "no-store" } }

function failure(error: unknown, fallback: string) {
  const known = error instanceof CrmError
  if (!known) console.error("crm", error)
  const message = error instanceof Error ? error.message : fallback
  return NextResponse.json({ error: message || fallback }, { status: known ? 400 : 500 })
}

const ALL = ["crm_leads", "crm_deals", "crm_activities", "crm_settings", "crm_reports"] as const

export async function GET(request: NextRequest) {
  try {
    const denied = await moduleDeniedResponse("crm")
    if (denied) return denied
    const params = request.nextUrl.searchParams
    const view = params.get("view") || ""
    const id = (key = "id") => Number(params.get(key)) || null
    if (view === "setup") {
      const auth = await authorizeAnyTransaction(request, [...ALL], "access")
      if (!auth.ok) return auth.response
      return NextResponse.json({ ...(await loadCrmSetup()), me: Number(auth.userId) }, NO_STORE)
    }
    if (view === "leads" || view === "lead") {
      const auth = await authorizeTransaction(request, "crm_leads", "view")
      if (!auth.ok) return auth.response
      if (view === "lead") return NextResponse.json(await loadLead(id() || 0), NO_STORE)
      return NextResponse.json({ rows: await listLeads({ search: params.get("search") || "", status: params.get("status") || "", owner_id: id("owner_id"), source_id: id("source_id") }) }, NO_STORE)
    }
    if (view === "deals" || view === "deal") {
      const auth = await authorizeTransaction(request, "crm_deals", "view")
      if (!auth.ok) return auth.response
      if (view === "deal") return NextResponse.json(await loadDeal(id() || 0), NO_STORE)
      return NextResponse.json({ rows: await listDeals({ search: params.get("search") || "", status: params.get("status") || "open", owner_id: id("owner_id"), account_id: id("account_id") }) }, NO_STORE)
    }
    if (view === "activities") {
      const auth = await authorizeTransaction(request, "crm_activities", "view")
      if (!auth.ok) return auth.response
      return NextResponse.json({ rows: await listActivities({ scope: params.get("scope") || "open", owner_id: id("owner_id"), search: params.get("search") || "" }) }, NO_STORE)
    }
    if (view === "dashboard") {
      const auth = await authorizeTransaction(request, "crm_reports", "view")
      if (!auth.ok) return auth.response
      return NextResponse.json(await crmDashboard(id("owner_id")), NO_STORE)
    }
    return NextResponse.json({ error: "طلب غير معروف" }, { status: 400 })
  } catch (error) {
    return failure(error, "تعذر تحميل بيانات CRM")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await moduleDeniedResponse("crm")
    if (denied) return denied
    const body = await request.json().catch(() => ({}))
    const action = String(body.action || "")
    const isNew = !(Number(body.id) > 0)
    if (action === "lead" || action === "lead_convert") {
      const auth = await authorizeTransaction(request, "crm_leads", action === "lead" && isNew ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "lead_convert") return NextResponse.json(await convertLead(Number(body.id)))
      return NextResponse.json(await saveLead(body, Number(auth.userId)))
    }
    if (action === "deal" || action === "deal_move") {
      const auth = await authorizeTransaction(request, "crm_deals", action === "deal" && isNew ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "deal_move") return NextResponse.json(await moveDeal(Number(body.id), Number(body.stage_id), Number(body.lost_reason_id) || null, Number(auth.userId)))
      return NextResponse.json(await saveDeal(body, Number(auth.userId)))
    }
    if (action === "activity" || action === "activity_done") {
      const auth = await authorizeTransaction(request, "crm_activities", action === "activity" && isNew ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "activity_done") { await setActivityDone(Number(body.id), body.done !== false, body.result ? String(body.result).slice(0, 2000) : null); return NextResponse.json({ ok: true }) }
      return NextResponse.json(await saveActivity(body, Number(auth.userId)))
    }
    if (action === "stage" || action === "lookup") {
      const auth = await authorizeTransaction(request, "crm_settings", "update")
      if (!auth.ok) return auth.response
      return NextResponse.json(action === "stage" ? await saveStage(body) : await saveLookup(body))
    }
    return NextResponse.json({ error: "طلب غير معروف" }, { status: 400 })
  } catch (error) {
    return failure(error, "تعذر حفظ بيانات CRM")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await moduleDeniedResponse("crm")
    if (denied) return denied
    const params = request.nextUrl.searchParams
    const kind = params.get("kind") || ""
    const id = Number(params.get("id")) || 0
    const families: Record<string, "crm_leads" | "crm_deals" | "crm_activities" | "crm_settings"> = { lead: "crm_leads", deal: "crm_deals", activity: "crm_activities", stage: "crm_settings", lookup: "crm_settings" }
    const family = families[kind]
    if (!family || !id) return NextResponse.json({ error: "طلب غير معروف" }, { status: 400 })
    const auth = await authorizeTransaction(request, family, family === "crm_settings" ? "update" : "delete")
    if (!auth.ok) return auth.response
    if (kind === "lead") await deleteLead(id)
    else if (kind === "deal") await deleteDeal(id)
    else if (kind === "activity") await deleteActivity(id)
    else if (kind === "stage") await deleteStage(id)
    else await deleteLookup(id)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return failure(error, "تعذر الحذف")
  }
}
