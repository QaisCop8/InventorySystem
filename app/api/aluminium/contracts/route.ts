import { NextResponse, type NextRequest } from "next/server"
import { withTenantTransaction } from "@/lib/database"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { AluError } from "@/lib/aluminium-systems"
import { ensureAluProjectTables } from "@/lib/aluminium-projects"
import { ensureAluQuoteTables } from "@/lib/aluminium-quotes"
import { ensureAluProductionTables } from "@/lib/aluminium-production"
import { ensureProductionTables } from "@/lib/production-vouchers"
import {
  aluVoucherCandidates, deleteAluContract, ensureAluContractTables, getAluProjectFinance, linkAluVoucher, listAluProjectFinance,
  saveAluContract, setAluContractStatus, suggestedMilestones, unlinkAluVoucher,
} from "@/lib/aluminium-contracts"
import { aluFailure, aluModuleDenied } from "../_shared"

export const dynamic = "force-dynamic"

// عقود ومالية مشاريع الألمنيوم: GET (القائمة | ?project_id= | ?project_id=&candidates=receipt|invoice&q= | ?suggest=value&retention=)
// POST { action: save | sign | complete | reopen | cancel | link | unlink } ، DELETE ?id=
const PERMISSION: Record<string, "update" | "post"> = { sign: "post", complete: "post", reopen: "post", cancel: "post", link: "update", unlink: "update" }

async function ensureTables() {
  await ensureAluProjectTables()
  await ensureAluQuoteTables()
  await ensureProductionTables()
  await ensureAluProductionTables()
  await ensureAluContractTables()
}

export async function GET(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_contract", "access")
    if (!auth.ok) return auth.response
    await ensureTables()
    const params = request.nextUrl.searchParams
    if (params.has("suggest")) return NextResponse.json({ milestones: suggestedMilestones(Number(params.get("suggest")) || 0, Number(params.get("retention")) || 0) })
    const projectId = Number(params.get("project_id")) || 0
    if (!projectId) return NextResponse.json({ projects: await listAluProjectFinance() })
    if (params.has("candidates")) return NextResponse.json({ vouchers: await aluVoucherCandidates(projectId, String(params.get("candidates")), String(params.get("q") || "")) })
    const finance = await getAluProjectFinance(projectId)
    return finance ? NextResponse.json(finance) : NextResponse.json({ error: "المشروع غير موجود" }, { status: 404 })
  } catch (error) {
    return aluFailure(error, "تعذر تحميل مالية المشروع")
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
    const auth = await authorizeTransaction(request, "alu_contract", permission)
    if (!auth.ok) return auth.response
    await ensureTables()
    const projectId = Number(body?.project_id) || 0
    await withTenantTransaction(async () => {
      if (action === "save") await saveAluContract(body, auth.userId)
      else if (action === "link") await linkAluVoucher(projectId, body, auth.userId)
      else if (action === "unlink") await unlinkAluVoucher(projectId, Number(body?.link_id) || 0, auth.userId)
      else await setAluContractStatus(id, action, body?.reason ?? null, auth.userId)
    })
    return NextResponse.json({ ok: true, finance: projectId ? await getAluProjectFinance(projectId) : null })
  } catch (error) {
    return aluFailure(error, "تعذر تنفيذ العملية")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await aluModuleDenied(); if (denied) return denied
    const auth = await authorizeTransaction(request, "alu_contract", "delete")
    if (!auth.ok) return auth.response
    await ensureTables()
    await withTenantTransaction(() => deleteAluContract(Number(request.nextUrl.searchParams.get("id")) || 0, auth.userId))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return aluFailure(error, "تعذر حذف العقد")
  }
}
