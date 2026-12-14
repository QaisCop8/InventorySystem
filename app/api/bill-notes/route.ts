import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { moduleDeniedResponse } from "@/lib/company-modules"
import { authorizeTransaction } from "@/lib/transaction-permissions"
import { filterAccessibleAccounts } from "@/lib/account-access"
import {
  addMove, billsForPayment, BillNoteError, cancelMove, deleteSet, ensureBillNoteTables, getBillSettings, listSets, loadSet, nextSetCode,
  saveBillSettings, saveSet, type BillDirection, type BillMoveKind,
} from "@/lib/bill-notes"
import { AutoJournalError } from "@/lib/auto-journals"

export const dynamic = "force-dynamic"

// الكمبيالات (lib/bill-notes.ts)
// GET  ?direction=1|2                         قائمة الإصدارات (search=)
//      ?direction&id=                         إصدار واحد بكمبيالاته
//      ?direction&view=payment&account_id&bill_no&open=1   كمبيالات للتسديد مع حركاتها
//      ?view=settings | ?direction&view=next-code
// POST { action: "save", ...set } | { action: "move", bill_id, kind, ... } | { action: "cancel-move", move_id } | { action: "settings", settings }
// DELETE ?id=  حذف إصدار بلا حركات
type Family = "bill_note_in" | "bill_note_out" | "bill_note_in_payment" | "bill_note_out_payment"
const direction = (value: unknown): BillDirection => (Number(value) === 2 ? 2 : 1)
const issueFamily = (dir: BillDirection): Family => (dir === 1 ? "bill_note_in" : "bill_note_out")
const paymentFamily = (dir: BillDirection): Family => (dir === 1 ? "bill_note_in_payment" : "bill_note_out_payment")

function failure(error: unknown, fallback: string) {
  const known = error instanceof BillNoteError || error instanceof AutoJournalError
  if (!known) console.error("bill notes", error)
  const message = error instanceof Error ? error.message : fallback
  // رسائل قاعدة البيانات من مشغّل الفترة/إقفال الفترات تصل كنص مفهوم
  return NextResponse.json({ error: message || fallback }, { status: known ? 400 : 500 })
}

export async function GET(request: NextRequest) {
  try {
    const moduleDenied = await moduleDeniedResponse("bill_notes")
    if (moduleDenied) return moduleDenied
    const params = request.nextUrl.searchParams
    const view = params.get("view") || ""
    if (view === "settings") {
      const auth = await authorizeTransaction(request, "bill_note_settings", "access")
      if (!auth.ok) return auth.response
      return NextResponse.json({ settings: await getBillSettings() })
    }
    const dir = direction(params.get("direction"))
    if (view === "meta") {
      // العملات + عملة الأساس + الإعدادات لشاشتي الإصدار والتسديد
      const auth = await authorizeTransaction(request, issueFamily(dir), "access")
      const payAuth = auth.ok ? auth : await authorizeTransaction(request, paymentFamily(dir), "access")
      if (!payAuth.ok) return payAuth.response
      const currencies = await sql`SELECT id, currency_code, currency_name FROM currency WHERE COALESCE(is_active, true) ORDER BY id`
      return NextResponse.json({ currencies, base_currency_id: Number((currencies as any[])[0]?.id) || 1, settings: await getBillSettings() })
    }
    if (view === "payment") {
      const auth = await authorizeTransaction(request, paymentFamily(dir), "view")
      if (!auth.ok) return auth.response
      const bills = await billsForPayment(dir, { accountId: Number(params.get("account_id")) || null, billNo: params.get("bill_no") || "", onlyOpen: params.get("open") === "1" })
      const visible = await filterAccessibleAccounts(request, bills, "account_id")
      return NextResponse.json({ bills: visible, settings: await getBillSettings() }, { headers: { "Cache-Control": "no-store" } })
    }
    const auth = await authorizeTransaction(request, issueFamily(dir), "view")
    if (!auth.ok) return auth.response
    if (view === "next-code") return NextResponse.json({ code: await nextSetCode(dir) })
    const id = Number(params.get("id")) || 0
    if (id) {
      const set = await loadSet(id)
      if (!set || Number(set.direction) !== dir) return NextResponse.json({ error: "الإصدار غير موجود" }, { status: 404 })
      const [allowed] = await filterAccessibleAccounts(request, [set], "account_id")
      if (!allowed) return NextResponse.json({ error: "لا تملك صلاحية على حساب هذا الإصدار" }, { status: 403 })
      return NextResponse.json({ set })
    }
    const rows = await listSets(dir, params.get("search") || "")
    return NextResponse.json({ rows: await filterAccessibleAccounts(request, rows as any[], "account_id") }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return failure(error, "تعذر تحميل الكمبيالات")
  }
}

export async function POST(request: NextRequest) {
  try {
    const moduleDenied = await moduleDeniedResponse("bill_notes")
    if (moduleDenied) return moduleDenied
    const body = await request.json().catch(() => ({}))
    const action = String(body.action || "")
    if (action === "settings") {
      const auth = await authorizeTransaction(request, "bill_note_settings", "update")
      if (!auth.ok) return auth.response
      return NextResponse.json({ settings: await saveBillSettings(body.settings) })
    }
    if (action === "save") {
      const dir = direction(body.direction)
      const auth = await authorizeTransaction(request, issueFamily(dir), Number(body.id) ? "update" : "create")
      if (!auth.ok) return auth.response
      const [allowed] = await filterAccessibleAccounts(request, [{ id: Number(body.account_id) || 0 }], "id", auth.branchId)
      if (!allowed) return NextResponse.json({ error: "لا تملك صلاحية على هذا الحساب" }, { status: 403 })
      return NextResponse.json(await saveSet({ ...body, direction: dir }, { userId: String(auth.userId), branchId: auth.branchId }))
    }
    if (action === "move" || action === "cancel-move") {
      await ensureBillNoteTables()
      const billId = action === "move"
        ? Number(body.bill_id) || 0
        : Number(((await sql`SELECT bill_id FROM bill_note_moves_tbl WHERE id = ${Number(body.move_id) || 0}`) as any[])[0]?.bill_id) || 0
      const [bill] = (await sql`SELECT direction FROM bill_notes_tbl WHERE id = ${billId}`) as any[]
      if (!bill) return NextResponse.json({ error: action === "move" ? "الكمبيالة غير موجودة" : "الحركة غير موجودة" }, { status: 404 })
      const auth = await authorizeTransaction(request, paymentFamily(direction(bill.direction)), action === "move" ? "create" : "delete")
      if (!auth.ok) return auth.response
      if (action === "cancel-move") return NextResponse.json(await cancelMove(Number(body.move_id), String(auth.userId)))
      if (body.account_id) {
        const [allowed] = await filterAccessibleAccounts(request, [{ id: Number(body.account_id) }], "id", auth.branchId)
        if (!allowed) return NextResponse.json({ error: "لا تملك صلاحية على الحساب المختار" }, { status: 403 })
      }
      return NextResponse.json(await addMove({
        bill_id: billId, kind: String(body.kind) as BillMoveKind, move_date: String(body.move_date || ""), amount: Number(body.amount) || 0,
        rate: Number(body.rate) || 0, account_id: Number(body.account_id) || null, note: String(body.note || ""),
      }, { userId: String(auth.userId), branchId: auth.branchId }))
    }
    return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })
  } catch (error) {
    return failure(error, "تعذر حفظ الكمبيالات")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const moduleDenied = await moduleDeniedResponse("bill_notes")
    if (moduleDenied) return moduleDenied
    await ensureBillNoteTables()
    const id = Number(request.nextUrl.searchParams.get("id")) || 0
    const [set] = (await sql`SELECT direction FROM bill_note_sets_tbl WHERE id = ${id} AND status <> 3`) as any[]
    if (!set) return NextResponse.json({ error: "الإصدار غير موجود" }, { status: 404 })
    const auth = await authorizeTransaction(request, issueFamily(direction(set.direction)), "delete")
    if (!auth.ok) return auth.response
    return NextResponse.json(await deleteSet(id))
  } catch (error) {
    return failure(error, "تعذر حذف الإصدار")
  }
}
