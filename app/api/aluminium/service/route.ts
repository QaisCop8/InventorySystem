import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { AluError } from "@/lib/aluminium-systems"
import { aluTicketMeta, deleteAluTicket, getAluTicket, listAluTickets, projectTicketContext, saveAluTicket, setAluTicketStatus, ticketInvoiceCandidates } from "@/lib/aluminium-installation"
import { aluFailure, aluModuleDenied, ensureInstallationStack } from "../_shared"

export const dynamic = "force-dynamic"

// بلاغات صيانة الألمنيوم: GET (القائمة | ?meta=1 | ?project_id= (الفتحات والضمان) | ?id= | ?id=&invoices=1)
// POST { action: save | start | resolve | close | reopen | cancel | link_invoice } ؛ DELETE ?id=
const PERMISSION: Record<string, "update" | "post"> = { start: "update", cancel: "update", link_invoice: "update", resolve: "post", close: "post", reopen: "post" }

export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_service", "access")
    if (!auth.ok) return auth.response
    await ensureInstallationStack()
    const params = request.nextUrl.searchParams
    if (params.get("meta")) return NextResponse.json(await aluTicketMeta())
    const projectId = Number(params.get("project_id")) || 0
    if (projectId) return NextResponse.json(await projectTicketContext(projectId))
    const id = Number(params.get("id")) || 0
    if (!id) return NextResponse.json({ tickets: await listAluTickets() })
    if (params.get("invoices")) return NextResponse.json({ invoices: await ticketInvoiceCandidates(id) })
    const ticket = await getAluTicket(id)
    return ticket ? NextResponse.json(ticket) : NextResponse.json({ error: "البلاغ غير موجود" }, { status: 404 })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل بلاغات الصيانة")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || "")
    const id = Number(body?.id) || 0
    const permission = action === "save" ? (id ? "update" : "create") : PERMISSION[action]
    if (!permission) throw new AluError("إجراء غير معروف")
    const auth = await authorizeTransaction(request, "alu_service", permission)
    if (!auth.ok) return auth.response
    await ensureInstallationStack()
    let resultId = id
    await withTenantTransaction(async () => {
      if (action === "save") resultId = await saveAluTicket(body, auth.userId)
      else await setAluTicketStatus(id, action, body, auth.userId)
    })
    return NextResponse.json({ ok: true, id: resultId, ticket: await getAluTicket(resultId) })
  } catch (error) {
    return aluFailure(error, "تعذر تنفيذ العملية")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_service", "delete")
    if (!auth.ok) return auth.response
    await ensureInstallationStack()
    await withTenantTransaction(() => deleteAluTicket(Number(request.nextUrl.searchParams.get("id")) || 0, auth.userId))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر حذف البلاغ")
  }
}
