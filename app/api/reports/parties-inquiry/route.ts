import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { deniedAccountIds } from "@/lib/account-access"
import { ensureCustomerCompatibilityColumns } from "@/app/api/customers/_lib"
import { arabicWordsMatch, normalizeArabicSearch } from "@/lib/arabic-search"
import { reportDate, reportIds } from "@/lib/item-inventory-reports"
import { reportAmountSql } from "@/lib/report-currency"
import { reportAccessDenied } from "@/lib/report-permissions"
import { getSessionUser } from "@/lib/tenant-auth"
import { ensureVoucherIndexes } from "@/lib/voucher-indexes"

// ─────────────────────────────────────────────────────────────────────────────
// استعلام الزبائن / استعلام الموردين: بيانات البطاقة مع الرصيد والسقف والشيكات وآخر حركة في جدول واحد.
// الرصيد والشيكات بنفس قاعدة «تقرير أرصدة الذمم بتاريخ معين» (السندات غير المحذوفة، بعملة التقرير، على فروع المستخدم).
// سقف الدين يُفحص بعملة الأساس (lib/credit-limit.ts) ⇐ المتبقي منه والتجاوز يُحسبان بعملة الأساس دائماً.
// ─────────────────────────────────────────────────────────────────────────────

const round = (value: unknown) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100
const text = (value: unknown) => String(value ?? "").trim()
const day = (value: unknown) => {
  if (!value) return ""
  if (value instanceof Date) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
  return String(value).slice(0, 10)
}

export async function GET(request: NextRequest) {
  void ensureVoucherIndexes().catch(() => undefined)
  const params = request.nextUrl.searchParams
  const suppliers = params.get("kind") === "suppliers"
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const denied = await reportAccessDenied(request, [suppliers ? "suppliers-inquiry-report" : "customers-inquiry-report"])
    if (denied) return denied
    await ensureCustomerCompatibilityColumns()
    const type = suppliers ? 2 : 1

    const memberships = await sql`SELECT branch_id FROM user_branches WHERE user_id = ${user.user_id}` as any[]
    const permitted = memberships.map((row) => Number(row.branch_id)).filter(Number.isFinite)
    const requested = reportIds(params.get("branch_ids"))
    const branchIds = requested.length ? requested.filter((id) => !permitted.length || permitted.includes(id)) : permitted
    const [currencies, salesmen, priceCategories, classifications, cities] = await Promise.all([
      sql`SELECT id, currency_code, currency_name FROM currency WHERE COALESCE(is_active,true) ORDER BY id` as unknown as Promise<any[]>,
      sql`SELECT id, code, name FROM salesmen ORDER BY code` as unknown as Promise<any[]>,
      sql`SELECT id, name FROM pricecategory WHERE COALESCE(status,1)<>3 ORDER BY id` as unknown as Promise<any[]>,
      sql`SELECT DISTINCT c.id, c.name FROM account_classifications c JOIN account_classifications_tbl l ON l.classification_id=c.id ORDER BY c.name` as unknown as Promise<any[]>,
      sql`SELECT DISTINCT BTRIM(city) AS name FROM customers WHERE type=${type} AND COALESCE(isdeleted,false)=false AND BTRIM(COALESCE(city,''))<>'' ORDER BY 1` as unknown as Promise<any[]>,
    ])
    if (params.get("meta") === "1") {
      const branches = await sql`SELECT id,branch_code code,branch_name name FROM branches WHERE NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false) AND COALESCE(status,1)<>3
        AND (${permitted.length}=0 OR id=ANY(${permitted}::int[])) ORDER BY branch_code`
      return NextResponse.json({ currencies, salesmen, price_categories: priceCategories, classifications, cities: cities.map((row) => row.name), branches })
    }
    if (requested.length && !branchIds.length) return NextResponse.json({ error: "لا تملك صلاحية على الفروع المحددة" }, { status: 403 })

    const baseCurrency = Number(currencies[0]?.id || 0)
    const currencyId = Number(params.get("report_currency_id") || baseCurrency)
    const currency = currencies.find((row) => Number(row.id) === currencyId)
    if (!currency) return NextResponse.json({ error: "العملة المحددة غير موجودة" }, { status: 400 })
    const amount = sql.unsafe(reportAmountSql(currencyId, baseCurrency)), baseAmount = sql.unsafe(reportAmountSql(baseCurrency, baseCurrency))
    const toDate = `${reportDate(params.get("to_date"))}T23:59:59`

    const [parties, balances, documents, cheques, links, deniedAccounts] = await Promise.all([
      sql`SELECT c.*, a.code AS account_code, a.currency_id AS account_currency_id, COALESCE(a.max_balance_amount,0)::float8 AS credit_limit,
                 f.code AS father_code, f.name AS father_name
          FROM customers c LEFT JOIN account_tbl a ON a.id=c.account_id LEFT JOIN account_tbl f ON f.id=a.father_id
          WHERE COALESCE(c.isdeleted,false)=false AND c.type=${type} ORDER BY c.customer_code, c.id` as unknown as Promise<any[]>,
      sql`SELECT vjd.account_id,
            SUM(CASE WHEN vjd.credit_debit=1 THEN 1 ELSE -1 END * ${amount})::float8 AS balance,
            SUM(CASE WHEN vjd.credit_debit=1 THEN 1 ELSE -1 END * ${baseAmount})::float8 AS base_balance,
            MAX(vh.vch_date)::date::text AS last_movement
          FROM voucher_journal_detail_tbl vjd JOIN voucher_header_tbl vh ON vh.id=vjd.voucher_id AND vh.status<>3 AND vh.vch_date<=${toDate}::timestamp
          WHERE vjd.account_id IN (SELECT account_id FROM customers WHERE type=${type} AND account_id IS NOT NULL)
            AND (${branchIds.length}=0 OR vh.branch_id=ANY(${branchIds}::int[]))
          GROUP BY vjd.account_id` as unknown as Promise<any[]>,
      // آخر فاتورة وآخر دفعة: زبون (مبيعات/قبض) — مورد (مشتريات/صرف)
      sql`SELECT vh.account_id, vh.vch_type, MAX(vh.vch_date)::date::text AS last_date
          FROM voucher_header_tbl vh WHERE vh.vch_type IN (${suppliers ? 17 : 12}, ${suppliers ? 5 : 4}) AND vh.status<>3 AND vh.vch_date<=${toDate}::timestamp AND vh.account_id IS NOT NULL
            AND (${branchIds.length}=0 OR vh.branch_id=ANY(${branchIds}::int[]))
          GROUP BY vh.account_id, vh.vch_type` as unknown as Promise<any[]>,
      sql`SELECT vh.account_id,
            SUM(CASE WHEN vjd.status_id IN (1,2,3,8) THEN (CASE WHEN vjd.cheq_type=2 THEN -1 ELSE 1 END) * ${amount} END)::float8 AS cheques,
            SUM(CASE WHEN vjd.status_id=5 THEN (CASE WHEN vjd.cheq_type=2 THEN -1 ELSE 1 END) * ${amount} END)::float8 AS returned_cheques
          FROM cheques_tbl vjd JOIN voucher_header_tbl vh ON vh.id=vjd.voucher_id AND vh.status<>3 AND vh.vch_date<=${toDate}::timestamp
          WHERE vh.account_id IS NOT NULL AND (${branchIds.length}=0 OR vh.branch_id=ANY(${branchIds}::int[]))
          GROUP BY vh.account_id` as unknown as Promise<any[]>,
      sql`SELECT l.account_id, c.id, c.name FROM account_classifications_tbl l JOIN account_classifications c ON c.id=l.classification_id ORDER BY c.name` as unknown as Promise<any[]>,
      deniedAccountIds(request),
    ])

    const byAccount = (rows: any[]) => new Map(rows.map((row) => [Number(row.account_id), row]))
    const balanceOf = byAccount(balances), chequeOf = byAccount(cheques)
    const dates = new Map(documents.map((row) => [`${Number(row.account_id)}:${Number(row.vch_type)}`, String(row.last_date)]))
    const classesOf = new Map<number, any[]>()
    for (const row of links) classesOf.set(Number(row.account_id), [...(classesOf.get(Number(row.account_id)) || []), row])
    const currencyCode = new Map(currencies.map((row) => [Number(row.id), text(row.currency_code)]))
    const priceName = new Map(priceCategories.map((row) => [Number(row.id), text(row.name)]))
    // customers.salesman نص: اسم المندوب غالباً، أو رقمه/معرّفه في بيانات قديمة
    const salesmanOf = new Map<string, any>()
    for (const row of salesmen) for (const key of [row.name, row.code, row.id]) if (text(key) && !salesmanOf.has(text(key).toUpperCase())) salesmanOf.set(text(key).toUpperCase(), row)

    const search = text(params.get("search")), region = text(params.get("region")), city = text(params.get("city"))
    const fromCode = text(params.get("from_code")).toUpperCase(), toCode = text(params.get("to_code")).toUpperCase()
    const status = params.get("status") || "all", behavior = params.get("behavior") || "all"
    const idle = /^\d{4}-\d{2}-\d{2}$/.test(text(params.get("idle_since"))) ? text(params.get("idle_since")) : ""
    const salesmanIds = new Set(reportIds(params.get("salesman_ids"))), priceIds = new Set(reportIds(params.get("price_category_ids"))), classIds = new Set(reportIds(params.get("classification_ids")))

    const rows = parties.flatMap((party) => {
      const accountId = Number(party.account_id || 0)
      if (deniedAccounts.has(accountId)) return []
      const code = text(party.customer_code).toUpperCase(), active = !text(party.status) || ["نشط", "active", "1"].includes(text(party.status).toLowerCase())
      if (fromCode && code < fromCode || toCode && code > toCode) return []
      if (status === "active" && !active || status === "inactive" && active) return []
      if (city && normalizeArabicSearch(party.city).trim() !== normalizeArabicSearch(city).trim()) return []
      if (region && !arabicWordsMatch(`${text(party.region)} ${text(party.address)}`, region)) return []
      const salesman = salesmanOf.get(text(party.salesman).toUpperCase())
      if (salesmanIds.size && !salesmanIds.has(Number(salesman?.id))) return []
      if (priceIds.size && !priceIds.has(Number(party.pricecategory))) return []
      const classes = classesOf.get(accountId) || []
      if (classIds.size && !classes.some((row) => classIds.has(Number(row.id)))) return []
      if (search && !arabicWordsMatch([code, party.name, party.customer_name_en, party.mobile1, party.mobile2, party.whatsapp1, party.whatsapp2, party.tax_number, party.id_number, party.email].map(text).join(" "), search)) return []

      const totals = balanceOf.get(accountId), balance = round(totals?.balance), limit = round(party.credit_limit)
      const remaining = limit > 0 ? round(limit - Number(totals?.base_balance || 0)) : null
      const lastMovement = text(totals?.last_movement)
      if (behavior === "debit" && balance <= 0 || behavior === "credit" && balance >= 0 || behavior === "zero" && balance !== 0 || behavior === "nonzero" && balance === 0 || behavior === "over_limit" && !(remaining != null && remaining < 0)) return []
      if (idle && lastMovement >= idle) return []
      const cheque = chequeOf.get(accountId), held = round(cheque?.cheques)
      const values: Record<string, unknown> = {
        name_en: text(party.customer_name_en), mobile1: text(party.mobile1), mobile2: text(party.mobile2), whatsapp1: text(party.whatsapp1), whatsapp2: text(party.whatsapp2),
        email: text(party.email), city: text(party.city), region: text(party.region), address: text(party.address),
        salesman: text(salesman?.name || party.salesman), price_category: priceName.get(Number(party.pricecategory)),
        classification: classes.map((row) => text(row.name)).join("، ") || text(party.classification), business_nature: text(party.business_nature), job_title: text(party.job_title),
        tax_number: text(party.tax_number), id_number: text(party.id_number), registration_date: day(party.registration_date),
        account_code: party.account_code, father_account: [party.father_code, party.father_name].filter(Boolean).join(" — "), account_currency: currencyCode.get(Number(party.account_currency_id)),
        credit_limit: limit, cheques: held, returned_cheques: round(cheque?.returned_cheques), balance_with_cheques: round(balance + held),
        last_movement: lastMovement, last_invoice: dates.get(`${accountId}:${suppliers ? 17 : 12}`), last_payment: dates.get(`${accountId}:${suppliers ? 5 : 4}`),
        sales_commission: Number(party.sales_commission || 0), collection_commission: Number(party.collection_commission || 0),
        general_notes: text(party.general_notes), transaction_notes: text(party.transaction_notes), created_at: day(party.created_at), updated_at: day(party.updated_at),
      }
      const row: Record<string, unknown> = {
        id: Number(party.id), customer_id: Number(party.id), account_id: accountId, customer_code: party.customer_code, customer_name: party.name, active,
        balance, debit: balance > 0 ? balance : null, credit: balance < 0 ? -balance : null,
        ...(remaining != null ? { limit_remaining: remaining, over_limit: remaining < 0 } : {}),
      }
      for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== null && value !== "" && value !== 0) row[key] = value
      return [row]
    })
    return NextResponse.json({ rows, currency_code: text(currency.currency_code || currency.currency_name), base_currency_code: text(currencies[0]?.currency_code), to_date: toDate.slice(0, 10) }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    if ((error as { code?: string })?.code === "22012") return NextResponse.json({ error: "لا يوجد سعر صرف صالح لعملة التقرير بتاريخ إحدى الحركات. يرجى تعريف سعر الصرف وإعادة عرض التقرير." }, { status: 400 })
    console.error("Parties inquiry report error:", error)
    return NextResponse.json({ error: suppliers ? "تعذر تحميل استعلام الموردين" : "تعذر تحميل استعلام الزبائن" }, { status: 500 })
  }
}
