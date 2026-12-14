import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { moduleDeniedResponse } from "@/lib/company-modules"
import { reportAccessDenied } from "@/lib/report-permissions"
import { filterAccessibleAccounts } from "@/lib/account-access"
import { BILL_MOVE_LABEL, BILL_STATUS_LABEL, ensureBillNoteTables } from "@/lib/bill-notes"

export const dynamic = "force-dynamic"

// تقارير الكمبيالات (على غرار الشامل): لكل اتجاه (واردة/صادرة) أربعة تقارير
//   list     تقرير الكمبيالات: كل كمبيالة بمبلغها والمسدد والمتبقي والتأخير
//   periods  تفصيلي فترات: المتبقي لكل طرف موزعاً على أشهر الاستحقاق (متأخرة + 12 شهراً + ما بعدها)
//   payments تفصيلي حسب التسديد: كل كمبيالة وتحتها حركاتها (تسديد/تجيير/ارتداد/إغلاق)
//   total    إجمالي: لكل طرف العدد والمبلغ والمسدد والمتبقي والمتأخر وأقرب استحقاق
const VIEWS = ["list", "periods", "payments", "total"] as const
type View = (typeof VIEWS)[number]
const sectionFor = (view: View, direction: 1 | 2) =>
  `bill-notes-${direction === 1 ? "in" : "out"}${view === "list" ? "" : `-${view}`}-report`

const ids = (value: string | null) => [...new Set(String(value || "").split(",").map(Number).filter((id) => Number.isInteger(id) && id > 0))]
const isoDate = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null)
const num = (value: unknown) => Number(value) || 0
const round = (value: number) => Math.round(value * 1000) / 1000

export async function GET(request: NextRequest) {
  try {
    const moduleDenied = await moduleDeniedResponse("bill_notes")
    if (moduleDenied) return moduleDenied
    const params = request.nextUrl.searchParams
    const view = (VIEWS as readonly string[]).includes(params.get("view") || "") ? (params.get("view") as View) : "list"
    const direction: 1 | 2 = Number(params.get("direction")) === 2 ? 2 : 1
    const denied = await reportAccessDenied(request, [sectionFor(view, direction)])
    if (denied) return denied
    await ensureBillNoteTables()

    if (params.get("meta") === "1") {
      const accounts = await sql`
        SELECT DISTINCT a.id, a.code, COALESCE(NULLIF(a.name, ''), a.code) AS name
        FROM bill_note_sets_tbl s JOIN account_tbl a ON a.id = s.account_id
        WHERE s.direction = ${direction} AND s.status <> 3 ORDER BY 2`
      const currencies = await sql`SELECT id, currency_code AS code, currency_name AS name FROM currency WHERE COALESCE(is_active, true) ORDER BY id`
      const branches = await sql`SELECT id, branch_name AS name FROM branches WHERE COALESCE(status, 1) <> 3 ORDER BY id`
      return NextResponse.json({ accounts: await filterAccessibleAccounts(request, accounts as any[], "id"), currencies, branches })
    }

    const accountIds = ids(params.get("account_ids"))
    const currencyIds = ids(params.get("currency_ids"))
    const branchIds = ids(params.get("branch_ids"))
    const statuses = ids(params.get("statuses"))
    const issueFrom = isoDate(params.get("from_date"))
    const issueTo = isoDate(params.get("to_date"))
    const dueFrom = isoDate(params.get("due_from"))
    const dueTo = isoDate(params.get("due_to"))
    const asOf = isoDate(params.get("as_of")) || new Date().toISOString().slice(0, 10)
    const billNo = String(params.get("bill_no") || "").trim()

    let bills = (await sql`
      SELECT b.id, b.bill_no, s.id set_id, s.ref_code, TO_CHAR(s.set_date, 'YYYY-MM-DD') set_date,
        TO_CHAR(b.issue_date, 'YYYY-MM-DD') issue_date, TO_CHAR(b.due_date, 'YYYY-MM-DD') due_date,
        b.amount::float amount, b.paid_amount::float paid_amount, b.status, b.note,
        s.account_id, a.code account_code, COALESCE(NULLIF(a.name, ''), a.code) account_name,
        s.currency_id, c.currency_code, s.bondsman, s.bondsman2, s.payment_for, br.branch_name,
        (${asOf}::date - b.due_date)::int days_late
      FROM bill_notes_tbl b
      JOIN bill_note_sets_tbl s ON s.id = b.set_id AND s.status <> 3
      JOIN account_tbl a ON a.id = s.account_id
      LEFT JOIN currency c ON c.id = s.currency_id
      LEFT JOIN branches br ON br.id = s.branch_id
      WHERE b.direction = ${direction}
        AND (${accountIds.length === 0} OR s.account_id = ANY(${accountIds}::int[]))
        AND (${currencyIds.length === 0} OR s.currency_id = ANY(${currencyIds}::int[]))
        AND (${branchIds.length === 0} OR s.branch_id = ANY(${branchIds}::int[]))
        AND (${statuses.length === 0} OR b.status = ANY(${statuses}::int[]))
        AND (${issueFrom}::date IS NULL OR b.issue_date >= ${issueFrom}::date)
        AND (${issueTo}::date IS NULL OR b.issue_date <= ${issueTo}::date)
        AND (${dueFrom}::date IS NULL OR b.due_date >= ${dueFrom}::date)
        AND (${dueTo}::date IS NULL OR b.due_date <= ${dueTo}::date)
        AND (${billNo} = '' OR b.bill_no = ${billNo} OR s.ref_code = ${billNo})
      ORDER BY b.due_date, a.code, b.id
      LIMIT 50000`) as any[]
    bills = await filterAccessibleAccounts(request, bills, "account_id")

    const open = (row: any) => row.status === 1 || row.status === 2
    const remainingOf = (row: any) => (open(row) ? round(num(row.amount) - num(row.paid_amount)) : 0)
    const decorate = (row: any) => ({
      ...row, remaining: remainingOf(row), status_name: BILL_STATUS_LABEL[row.status] || String(row.status),
      days_late: open(row) && row.days_late > 0 ? row.days_late : 0,
    })

    if (view === "list") return NextResponse.json({ rows: bills.map(decorate) })

    if (view === "payments") {
      const moves = bills.length ? (await sql`
        SELECT m.id, m.bill_id, m.kind, TO_CHAR(m.move_date, 'YYYY-MM-DD') move_date, m.amount::float amount, m.note,
          m.account_id, COALESCE(NULLIF(ac.name, ''), ac.code) move_account_name, jh.vch_code journal_code, m.journal_voucher_id
        FROM bill_note_moves_tbl m
        LEFT JOIN account_tbl ac ON ac.id = m.account_id
        LEFT JOIN voucher_header_tbl jh ON jh.id = m.journal_voucher_id
        WHERE m.bill_id = ANY(${bills.map((row) => Number(row.id))}::int[]) AND m.status = 1
        ORDER BY m.move_date, m.id`) as any[] : []
      const byBill = new Map<number, any[]>()
      for (const move of moves) byBill.set(Number(move.bill_id), [...(byBill.get(Number(move.bill_id)) || []), move])
      // صف للكمبيالة ثم صف لكل حركة (الحقول المكررة فارغة في صفوف الحركات)
      const rows: any[] = []
      for (const bill of bills.map(decorate)) {
        const list = byBill.get(Number(bill.id)) || []
        rows.push({ ...bill, row_id: `b${bill.id}`, __bill: true, move_kind: "", move_date: "", move_amount: null, move_account_name: "", journal_code: "", moves_count: list.length })
        for (const move of list) {
          rows.push({
            row_id: `m${move.id}`, __bill: false, id: bill.id, bill_no: "", account_name: "", due_date: "", amount: null, paid_amount: null, remaining: null, status_name: "",
            move_kind: BILL_MOVE_LABEL[move.kind as keyof typeof BILL_MOVE_LABEL] || move.kind, move_date: move.move_date, move_amount: move.amount,
            move_account_name: move.move_account_name || "", journal_code: move.journal_code || "", journal_voucher_id: move.journal_voucher_id, note: move.note || "",
          })
        }
      }
      return NextResponse.json({ rows })
    }

    // تجميع لكل طرف وعملة
    const key = (row: any) => `${row.account_id}:${row.currency_id || 0}`
    if (view === "total") {
      const groups = new Map<string, any>()
      for (const row of bills.map(decorate)) {
        const group = groups.get(key(row)) || {
          row_id: key(row), account_id: row.account_id, account_code: row.account_code, account_name: row.account_name, currency_code: row.currency_code,
          count: 0, open_count: 0, amount: 0, paid_amount: 0, remaining: 0, overdue: 0, overdue_count: 0, closed_amount: 0, next_due: null as string | null,
        }
        group.count += 1
        group.amount = round(group.amount + num(row.amount))
        group.paid_amount = round(group.paid_amount + num(row.paid_amount))
        if (open(row)) {
          group.open_count += 1
          group.remaining = round(group.remaining + row.remaining)
          if (row.days_late > 0) { group.overdue = round(group.overdue + row.remaining); group.overdue_count += 1 }
          else if (!group.next_due || row.due_date < group.next_due) group.next_due = row.due_date
        } else if (row.status !== 3) {
          group.closed_amount = round(group.closed_amount + num(row.amount) - num(row.paid_amount))
        }
        groups.set(key(row), group)
      }
      return NextResponse.json({ rows: [...groups.values()].sort((a, b) => String(a.account_code).localeCompare(String(b.account_code))) })
    }

    // periods: المتبقي على أشهر الاستحقاق ابتداءً من شهر «as_of»
    const start = new Date(`${asOf.slice(0, 7)}-01T00:00:00Z`)
    const months = Array.from({ length: 12 }, (_, index) => {
      const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index, 1))
      return date.toISOString().slice(0, 7)
    })
    const groups = new Map<string, any>()
    for (const row of bills.map(decorate)) {
      if (!open(row) || !(row.remaining > 0)) continue
      const group = groups.get(key(row)) || {
        row_id: key(row), account_id: row.account_id, account_code: row.account_code, account_name: row.account_name, currency_code: row.currency_code,
        overdue: 0, later: 0, total: 0, ...Object.fromEntries(months.map((_, index) => [`m${index}`, 0])),
      }
      const month = String(row.due_date).slice(0, 7)
      const index = months.indexOf(month)
      if (month < months[0]) group.overdue = round(group.overdue + row.remaining)
      else if (index >= 0) group[`m${index}`] = round(group[`m${index}`] + row.remaining)
      else group.later = round(group.later + row.remaining)
      group.total = round(group.total + row.remaining)
      groups.set(key(row), group)
    }
    return NextResponse.json({ months, rows: [...groups.values()].sort((a, b) => String(a.account_code).localeCompare(String(b.account_code))) })
  } catch (error) {
    console.error("bill notes report", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل التقرير" }, { status: 500 })
  }
}
