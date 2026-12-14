import { purgeLegacyDeletedParties } from "@/lib/party-delete"
import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { filterAccessibleAccounts } from "@/lib/account-access"
import { authorizeFile, authorizeFileRead, projectFileLookup } from "@/lib/file-permissions"
import { runSchemaOnce } from "@/lib/schema-once"
import {
  statusLabelToCode,
  toBool,
  toNullableInt,
  toNullableFloat,
  ensureAccountsTable,
  ensureAccountRelatedTables,
  mapAccountRow,
  accountFileFamilyForType,
  validateAccountParentForChild,
} from "./_lib"
import { withFileAudit } from "@/lib/file-audit"

const ensureAccountLookupTables = () => runSchemaOnce("app/api/accounts/route.ts#ensureAccountLookupTables", async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS branches (
      id SERIAL PRIMARY KEY,
      branch_code VARCHAR(20) UNIQUE NOT NULL,
      branch_name VARCHAR(100) NOT NULL,
      bank_id INTEGER,
      address TEXT,
      manager VARCHAR(100),
      phone VARCHAR(20),
      status INTEGER DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS account_classification_types (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL UNIQUE,
      status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (1, 2, 3)),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `
  await sql`
    CREATE TABLE IF NOT EXISTS account_branches (
      account_id INTEGER NOT NULL REFERENCES account_tbl(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      PRIMARY KEY (account_id, branch_id)
    )
  `
})

export async function GET(request: NextRequest) {
  try {
    const requestedType = new URL(request.url).searchParams.get("type")
    const primaryFamily = accountFileFamilyForType(requestedType || 1)
    const authorization = await authorizeFileRead(request, [primaryFamily, "accounts", "customers", "suppliers", "subscribers", "employees", "items", "services", "bank-accounts", "credit-cards"])
    if (!authorization.ok) return authorization.response
    await ensureAccountsTable()
    await ensureAccountRelatedTables()
    await ensureAccountLookupTables()

    // تصفية حسب الفرع النشط (هيدر x-branch-id) — حساب بلا أي صف بـaccount_branches يبقى ظاهراً
    // للجميع، وحساب مقيَّد بفرع/فروع معيّنة لا يظهر إلا لمستخدم فرعه أحدها. activeBranchId مُتحقَّق
    // كعدد صحيح صراحة قبل تضمينه حرفياً بنص الاستعلام (نفس سبب app/api/customers/route.ts: fragment
    // sql.unsafe المُضمَّن لا يُعيد ترقيم معاملاته الداخلية بالنسبة لمعاملات الاستعلام المحيط).
    const requestedBranchId = Number(new URL(request.url).searchParams.get('branch_id'))
    const activeBranchIdHeader = Number(request.headers.get('x-branch-id'))
    const activeBranchId = Number.isInteger(requestedBranchId) && requestedBranchId > 0
      ? requestedBranchId
      : Number.isInteger(activeBranchIdHeader) && activeBranchIdHeader > 0 ? activeBranchIdHeader : null
    // الفروع لا تُستخدم في التعريفات (الحسابات/العملاء/الأصناف) — في الحركات فقط: لا تصفية حسب الفرع هنا.
    // صفوف *_branches القديمة تبقى في القاعدة دون أثر.
    void activeBranchId
    const branchFilterSql = ""

    // Get query parameters
    const { searchParams } = new URL(request.url)
    const typeParam = searchParams.get('type')
    const typeFilter = typeParam ? parseInt(typeParam, 10) : null
    const deliveryVchTypesParam = searchParams.get('delivery_vch_types') || ""
    const deliveryVchTypes = deliveryVchTypesParam
      .split(",")
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0)

    const orderTypeParam = searchParams.get('order_type')
    const orderType = orderTypeParam ? Number(orderTypeParam) : null
    const ORDER_SOURCE_VOUCHER_TYPE = 3
    const sourceInvoiceType = orderType === 2 ? 17 : 12

    const hasDeliveriesCondition = deliveryVchTypes.length > 0
      ? sql`
          EXISTS (
            SELECT 1
            FROM voucher_header_tbl vch
            INNER JOIN voucher_items_tbl ivch ON ivch.voucher_id = vch.id
            WHERE vch.account_id = a.id
              AND vch.vch_type = ANY(${deliveryVchTypes}::int[])
              AND vch.status = 2
              AND (${activeBranchId ?? 0} = 0 OR vch.branch_id = ${activeBranchId ?? 0})
              AND (
                (
                  ivch.qnty - (
                    SELECT COALESCE(SUM(qnty), 0) FROM voucher_items_tbl WHERE delivery_item_id = ivch.id
                  )
                )
                +
                (
                  ivch.bonus - (
                    SELECT COALESCE(SUM(bonus), 0) FROM voucher_items_tbl WHERE delivery_item_id = ivch.id
                  )
                )
              ) > 0
          )`
      : sql`FALSE`

    const hasOrdersCondition = [1, 2].includes(Number(orderType))
      ? sql`
          EXISTS (
            SELECT 1
            FROM orders oh
            INNER JOIN order_items oi ON oi.order_id = oh.id
            LEFT JOIN LATERAL (
              SELECT COALESCE(SUM(vi.qnty), 0) AS sent_quantity,
                     COALESCE(SUM(vi.bonus), 0) AS sent_bonus
              FROM voucher_items_tbl vi
              INNER JOIN voucher_header_tbl vh ON vh.id=vi.voucher_id
              WHERE vi.order_item_id=oi.id
                AND vh.vch_type=${sourceInvoiceType}
                AND vh.status<>3
                AND vi.delivery_item_id IS NULL
            ) sent ON TRUE
            WHERE oh.customer_id=a.id AND oh.order_type=${orderType} AND oi.item_status IN(2,3,4)
              AND (${activeBranchId ?? 0} = 0 OR oh.branch_id = ${activeBranchId ?? 0})
              AND COALESCE(oh.deleted,FALSE)=FALSE
              AND oh.order_status IN (2,3,4)
              AND (
                COALESCE(oi.quantity,0)>COALESCE(sent.sent_quantity,0)
                OR COALESCE(oi.bonus,0)>COALESCE(sent.sent_bonus,0)
              )
          )`
      : sql`FALSE`

    let rows
    if (typeFilter !== null) {
      rows = await sql`
        SELECT
          a.id,
          a.company_id,
          a.code AS account_code,
          a.type AS classification_type_id,
          t.name AS classification_type_name,
          a.name AS account_name,
          a.name_lang2,
          a.father_id AS parent_account_id,
          EXISTS (SELECT 1 FROM account_tbl ch WHERE ch.father_id = a.id AND COALESCE(ch.status, 1) <> 3) AS has_children,
          pa.code AS parent_account_code,
          pa.name AS parent_account_name,
          a.level_no,
          a.finanical_list_id,
          a.finanical_list_assests_id,
          a.finanical_list_liabilities_id,
          a.finanical_list_income_id,
          a.currency_id,
          a.allow_trans_with_diff_curr,
          a.iscalc_curr_diff_rates,
          a.transaction_type,
          a.transaction_type_action,
          a.max_transaction_amount,
          a.max_transaction_amount_action,
          a.max_balance_amount,
          a.max_balance_action,
          a.budget_exceeding_perc,
          a.budget_exceeding_action,
          a.unified_report_account_no,
          a.unified_report_group_code,
          a.notes AS description,
          ${hasDeliveriesCondition} AS has_deliveries,
          ${hasOrdersCondition} AS has_orders,
          a.show_notes_in_transactions_soa,
          a.status,
          a.insert_date AS created_at,
          a.last_update_date AS updated_at,
          0::NUMERIC AS opening_balance,
          0::NUMERIC AS debit_amount,
          0::NUMERIC AS credit_amount,
          0::NUMERIC AS balance
        FROM account_tbl a
        LEFT JOIN account_classification_types t ON t.id = a.type
        LEFT JOIN account_tbl pa ON pa.id = a.father_id
        WHERE COALESCE(a.status, 1) IN (1, 2) AND a.type = ${typeFilter}
        ${sql.unsafe(branchFilterSql)}
        ORDER BY a.code ASC
      `
    } else {
      rows = await sql`
        SELECT
          a.id,
          a.company_id,
          a.code AS account_code,
          a.type AS classification_type_id,
          t.name AS classification_type_name,
          a.name AS account_name,
          a.name_lang2,
          a.father_id AS parent_account_id,
          EXISTS (SELECT 1 FROM account_tbl ch WHERE ch.father_id = a.id AND COALESCE(ch.status, 1) <> 3) AS has_children,
          pa.code AS parent_account_code,
          pa.name AS parent_account_name,
          a.level_no,
          a.finanical_list_id,
          a.finanical_list_assests_id,
          a.finanical_list_liabilities_id,
          a.finanical_list_income_id,
          a.currency_id,
          a.allow_trans_with_diff_curr,
          a.iscalc_curr_diff_rates,
          a.transaction_type,
          a.transaction_type_action,
          a.max_transaction_amount,
          a.max_transaction_amount_action,
          a.max_balance_amount,
          a.max_balance_action,
          a.budget_exceeding_perc,
          a.budget_exceeding_action,
          a.unified_report_account_no,
          a.unified_report_group_code,
          a.notes AS description,
          ${hasDeliveriesCondition} AS has_deliveries,
          ${hasOrdersCondition} AS has_orders,
          a.show_notes_in_transactions_soa,
          a.status,
          a.insert_date AS created_at,
          a.last_update_date AS updated_at,
          0::NUMERIC AS opening_balance,
          0::NUMERIC AS debit_amount,
          0::NUMERIC AS credit_amount,
          0::NUMERIC AS balance
        FROM account_tbl a
        LEFT JOIN account_classification_types t ON t.id = a.type
        LEFT JOIN account_tbl pa ON pa.id = a.father_id
        WHERE COALESCE(a.status, 1) IN (1, 2)
        ${sql.unsafe(branchFilterSql)}
        ORDER BY a.code ASC
      `
    }
    // صلاحيات المستخدمين على الحسابات: الحسابات الممنوعة عن المستخدم (بالفرع النشط) لا تظهر في البحث والاختيار
    rows = await filterAccessibleAccounts(request, rows as any[], "id", activeBranchId)

    const accountIds = [...new Set((rows as any[]).map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0))]
    const [stopRows, costCenterRows, classificationRows, branchRows] = accountIds.length
      ? await Promise.all([
          sql`SELECT id, account_id, voucher_types_id, stop_date FROM account_stop_transactions_tbl WHERE account_id = ANY(${accountIds}::int[]) ORDER BY account_id, id`,
          sql`SELECT id, account_id, cost_center_type_id, required_in_transactions, default_cost_center_id FROM account_costcenters_tbl WHERE account_id = ANY(${accountIds}::int[]) ORDER BY account_id, id`,
          sql`SELECT id, account_id, classification_id FROM account_classifications_tbl WHERE account_id = ANY(${accountIds}::int[]) ORDER BY account_id, id`,
          sql`SELECT account_id, branch_id FROM account_branches WHERE account_id = ANY(${accountIds}::int[]) ORDER BY account_id`,
        ])
      : [[], [], [], []]

    const stopByAccount = new Map<number, any[]>()
    for (const row of stopRows) {
      const accountId = Number(row.account_id)
      const list = stopByAccount.get(accountId) ?? []
      list.push(row)
      stopByAccount.set(accountId, list)
    }

    const costByAccount = new Map<number, any[]>()
    for (const row of costCenterRows) {
      const accountId = Number(row.account_id)
      const list = costByAccount.get(accountId) ?? []
      list.push(row)
      costByAccount.set(accountId, list)
    }

    const classByAccount = new Map<number, any[]>()
    for (const row of classificationRows) {
      const accountId = Number(row.account_id)
      const list = classByAccount.get(accountId) ?? []
      list.push(row)
      classByAccount.set(accountId, list)
    }

    const branchesByAccount = new Map<number, number[]>()
    for (const row of branchRows) {
      const accountId = Number(row.account_id)
      const list = branchesByAccount.get(accountId) ?? []
      list.push(Number(row.branch_id))
      branchesByAccount.set(accountId, list)
    }

    const items = rows.map((row: any) =>
      mapAccountRow({
        ...row,
        stop_transactions: stopByAccount.get(Number(row.id)) ?? [],
        cost_centers: costByAccount.get(Number(row.id)) ?? [],
        account_classifications: classByAccount.get(Number(row.id)) ?? [],
        branch_ids: branchesByAccount.get(Number(row.id)) ?? [],
      }),
    )

    const visibleItems = items.map((item: any) => {
      const family = accountFileFamilyForType(item.classification_type_id ?? item.type)
      return authorization.lookupOnly || family !== primaryFamily ? projectFileLookup("accounts", [item])[0] : item
    })
    return NextResponse.json(visibleItems)
  } catch (error) {
    console.error("Error fetching accounts:", error)
    return NextResponse.json({ error: "Failed to fetch accounts" }, { status: 500 })
  }
}

const normalizeAccountCode = (rawValue: unknown) => {
  const cleaned = String(rawValue ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()

  if (!cleaned) return ""
  return cleaned.length >= 10 ? cleaned.slice(0, 10) : cleaned.padEnd(10, "0")
}

async function POSTUnaudited(request: NextRequest) {
  // قواعد سابقة: عملاء/موردون/حسابات محذوفة منطقياً ⇐ تُحذف فعلياً أو يُحرَّر رقمها (مرة لكل قاعدة)
  await purgeLegacyDeletedParties().catch((error) => console.error("purge legacy deleted parties:", error))
  try {
    const authorization = await authorizeFile(request, "accounts", "create")
    if (!authorization.ok) return authorization.response
    await ensureAccountsTable()
    await ensureAccountRelatedTables()
    await ensureAccountLookupTables()
    await sql`
      CREATE TABLE IF NOT EXISTS account_branches (
        account_id INTEGER NOT NULL REFERENCES account_tbl(id) ON DELETE CASCADE,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        PRIMARY KEY (account_id, branch_id)
      )
    `

    const data = await request.json()
    // Support both naming conventions: account_code/account_name (API) and code/name (frontend)
    const accountCode = normalizeAccountCode(data.account_code ?? data.code ?? "")
    const accountName = String(data.account_name ?? data.name ?? "").trim()
    const TypeId = 1 // Default to 1 if not provided, since it's required
    const parentCode = String(data.parent_code ?? data.father_code ?? "").trim()
    let parentAccountId = toNullableInt(data.parent_account_id ?? data.father_id)
    const companyId = Number(data.company_id ?? 1)
    const nameLang2 = String(data.name_lang2 ?? "").trim() || null
    const financialListId = Number(data.finanical_list_id ?? 1)
    const financialAssetsId = toNullableInt(data.finanical_list_assests_id)
    const financialLiabilitiesId = toNullableInt(data.finanical_list_liabilities_id)
    const financialIncomeId = toNullableInt(data.finanical_list_income_id)
    const currencyId = toNullableInt(data.currency_id)
    let allowTransWithDiffCurr = Number(data.allow_trans_with_diff_curr ?? 0)
    if (!Number.isFinite(allowTransWithDiffCurr) || ![0, 1, 2].includes(allowTransWithDiffCurr)) {
      allowTransWithDiffCurr = 0
    }
    const isCalcCurrDiffRates = toBool(data.iscalc_curr_diff_rates, false)
    const transactionType = Number(data.transaction_type ?? 0)
    const transactionTypeAction = Number(data.transaction_type_action ?? 0)
    const maxTransactionAmount = Number(data.max_transaction_amount ?? 0)
    const maxTransactionAmountAction = Number(data.max_transaction_amount_action ?? 0)
    const maxBalanceAmount = Number(data.max_balance_amount ?? 0)
    const maxBalanceAction = toNullableInt(data.max_balance_action)
    const budgetExceedingPerc = toNullableFloat(data.budget_exceeding_perc)
    const budgetExceedingAction = toNullableInt(data.budget_exceeding_action)
    const unifiedReportAccountNo = String(data.unified_report_account_no ?? "").trim() || null
    const unifiedReportGroupCode = String(data.unified_report_group_code ?? "").trim() || null
    const description = String(data.description ?? "").trim() || null
    const showNotesInTransactionsSoa = toBool(data.show_notes_in_transactions_soa, false)
    const statusLabel = String(data.status ?? "نشط").trim()
    const statusCode = statusLabelToCode(statusLabel)

    const stopTransactions = Array.isArray(data.stop_transactions) ? data.stop_transactions : []
    const costCenters = Array.isArray(data.cost_centers) ? data.cost_centers : []
    const accountClassifications = Array.isArray(data.account_classifications) ? data.account_classifications : []

    if (!accountCode) {
      return NextResponse.json({ error: "رقم الحساب مطلوب" }, { status: 400 })
    }

    if (!accountName) {
      return NextResponse.json({ error: "اسم الحساب مطلوب" }, { status: 400 })
    }
    if (accountName.length > 100) {
      return NextResponse.json({ error: "اسم الحساب يجب ألا يتجاوز 100 حرف" }, { status: 400 })
    }
    if (![1, 2, 3].includes(financialListId)) {
      return NextResponse.json({ error: "القائمة المالية غير صحيحة" }, { status: 400 })
    }

    if (parentAccountId === null && parentCode) {
      const parentByCode = await sql`
        SELECT id, level_no
        FROM account_tbl
        WHERE LOWER(code) = LOWER(${parentCode})
        LIMIT 1
      `

      if (parentByCode.length === 0) {
        return NextResponse.json({ error: "الحساب الرئيسي غير موجود" }, { status: 400 })
      }

      parentAccountId = Number(parentByCode[0].id)
    }

    const levelNo = Number(data.level_no ?? (parentAccountId ? 2 : 1))

    /*if (!classificationTypeId) {
      return NextResponse.json({ error: "نوع الحساب مطلوب" }, { status: 400 })
    }*/

    let finalAccountCode = accountCode
    const existingCode = await sql`SELECT id FROM account_tbl WHERE LOWER(code) = LOWER(${accountCode}) AND STATUS IN (1, 2) LIMIT 1`
    if (existingCode.length > 0) {
      // Auto-generate the next available sequential code
      const match = accountCode.match(/^(.*?)(\d+)$/)
      if (match) {
        const prefix = match[1]
        let nextNumber = parseInt(match[2], 10)
        const numberLength = match[2].length
        while (true) {
          nextNumber += 1
          const candidateCode = prefix + String(nextNumber).padStart(numberLength, '0')
          const checkCode = await sql`SELECT id FROM account_tbl WHERE LOWER(code) = LOWER(${candidateCode}) AND STATUS IN (1, 2) LIMIT 1`
          if (checkCode.length === 0) {
            finalAccountCode = candidateCode
            break
          }
        }
      } else {
        // If code doesn't have numeric pattern, append _1
        let counter = 1
        let newCode = `${accountCode}_${counter}`
        while (true) {
          const checkCode = await sql`SELECT id FROM account_tbl WHERE LOWER(code) = LOWER(${newCode}) AND STATUS IN (1, 2) LIMIT 1`
          if (checkCode.length === 0) {
            finalAccountCode = newCode
            break
          }
          counter++
          newCode = `${accountCode}_${counter}`
        }
      }
    }

    /*const typeExists = await sql`SELECT id FROM account_classification_types WHERE id = ${classificationTypeId}`
    if (typeExists.length === 0) {
      return NextResponse.json({ error: "نوع الحساب غير موجود" }, { status: 400 })
    }*/

    if (parentAccountId !== null) {
      const parentError = await validateAccountParentForChild(parentAccountId)
      if (parentError) return NextResponse.json({ error: parentError }, { status: 400 })
    }

    const inserted = await sql`
      INSERT INTO account_tbl (
        company_id,
        code,
        type,
        name,
        name_lang2,
        father_id,
        level_no,
        finanical_list_id,
        finanical_list_assests_id,
        finanical_list_liabilities_id,
        finanical_list_income_id,
        currency_id,
        allow_trans_with_diff_curr,
        iscalc_curr_diff_rates,
        transaction_type,
        transaction_type_action,
        max_transaction_amount,
        max_transaction_amount_action,
        max_balance_amount,
        max_balance_action,
        budget_exceeding_perc,
        budget_exceeding_action,
        unified_report_account_no,
        unified_report_group_code,
        notes,
        show_notes_in_transactions_soa,
        status,
        insert_date,
        last_update_date
      ) VALUES (
        ${companyId},
        ${finalAccountCode},
        ${TypeId},
        ${accountName},
        ${nameLang2},
        ${parentAccountId},
        ${levelNo},
        ${financialListId},
        ${financialAssetsId},
        ${financialLiabilitiesId},
        ${financialIncomeId},
        ${currencyId},
        ${allowTransWithDiffCurr},
        ${isCalcCurrDiffRates},
        ${transactionType},
        ${transactionTypeAction},
        ${maxTransactionAmount},
        ${maxTransactionAmountAction},
        ${maxBalanceAmount},
        ${maxBalanceAction},
        ${budgetExceedingPerc},
        ${budgetExceedingAction},
        ${unifiedReportAccountNo},
        ${unifiedReportGroupCode},
        ${description},
        ${showNotesInTransactionsSoa},
        ${statusCode},
        CURRENT_DATE,
        CURRENT_TIMESTAMP
      )
      RETURNING id
    `

    const accountId = Number(inserted[0].id)

    for (const row of stopTransactions) {
      const voucherTypeId = toNullableInt(row?.voucher_types_id)
      if (!voucherTypeId) continue
      const stopDateValue = row?.stop_date ? String(row.stop_date) : null
      await sql`
        INSERT INTO account_stop_transactions_tbl (account_id, voucher_types_id, stop_date)
        VALUES (${accountId}, ${voucherTypeId}, ${stopDateValue})
      `
    }

    for (const row of costCenters) {
      const costCenterTypeId = toNullableInt(row?.cost_center_type_id)
      const costCenterId = toNullableInt(row?.cost_center_id)
      const requiredInTransactions = toNullableInt(row?.required_in_transactions || row?.status_id)
      const defaultCostCenterId = toNullableInt(row?.default_cost_center_id)
      if (!costCenterTypeId || !defaultCostCenterId) continue
      await sql`
        INSERT INTO account_costcenters_tbl (account_id, cost_center_type_id, required_in_transactions, default_cost_center_id)
        VALUES (${accountId}, ${costCenterTypeId}, ${requiredInTransactions}, ${defaultCostCenterId})
      `
    }

    for (const row of accountClassifications) {
      const classificationId = toNullableInt(row?.classification_id)
      if (!classificationId) continue
      await sql`
        INSERT INTO account_classifications_tbl (account_id, classification_id)
        VALUES (${accountId}, ${classificationId})
      `
    }

    // فروع تقييد ظهور الحساب بالبحث (اختياري) — بلا أي فرع هنا يبقى الحساب ظاهراً لكل الفروع.
    const branchIds = Array.isArray(data.branch_ids) ? data.branch_ids : []
    for (const branchId of branchIds) {
      const numericBranchId = toNullableInt(branchId)
      if (!numericBranchId) continue
      await sql`
        INSERT INTO account_branches (account_id, branch_id)
        VALUES (${accountId}, ${numericBranchId})
        ON CONFLICT DO NOTHING
      `
    }

    const createdRows = await sql`
      SELECT
        a.id,
        a.company_id,
        a.code AS account_code,
        a.type AS classification_type_id,
        t.name AS classification_type_name,
        a.name AS account_name,
        a.name_lang2,
        a.father_id AS parent_account_id,
        pa.name AS parent_account_name,
        a.level_no,
        a.finanical_list_id,
        a.finanical_list_assests_id,
        a.finanical_list_liabilities_id,
        a.finanical_list_income_id,
        a.currency_id,
        a.allow_trans_with_diff_curr,
        a.iscalc_curr_diff_rates,
        a.transaction_type,
        a.transaction_type_action,
        a.max_transaction_amount,
        a.max_transaction_amount_action,
        a.max_balance_amount,
        a.max_balance_action,
        a.budget_exceeding_perc,
        a.budget_exceeding_action,
        a.unified_report_account_no,
        a.unified_report_group_code,
        a.notes AS description,
        a.show_notes_in_transactions_soa,
        a.status,
        a.insert_date AS created_at,
        a.last_update_date AS updated_at,
        0::NUMERIC AS opening_balance,
        0::NUMERIC AS debit_amount,
        0::NUMERIC AS credit_amount,
        0::NUMERIC AS balance
      FROM account_tbl a
      LEFT JOIN account_classification_types t ON t.id = a.type
      LEFT JOIN account_tbl pa ON pa.id = a.father_id
      WHERE a.id = ${accountId}
    `

    const stopRows = await sql`
      SELECT id, account_id, voucher_types_id, stop_date
      FROM account_stop_transactions_tbl
      WHERE account_id = ${accountId}
      ORDER BY id ASC
    `

    const costRows = await sql`
      SELECT id, account_id, cost_center_type_id, required_in_transactions, default_cost_center_id
      FROM account_costcenters_tbl
      WHERE account_id = ${accountId}
      ORDER BY id ASC
    `

    const classRows = await sql`
      SELECT id, account_id, classification_id
      FROM account_classifications_tbl
      WHERE account_id = ${accountId}
      ORDER BY id ASC
    `

    const item = mapAccountRow({
      ...createdRows[0],
      stop_transactions: stopRows,
      cost_centers: costRows,
      account_classifications: classRows,
    })

    return NextResponse.json(item, { status: 201 })
  } catch (error) {
    console.error("Error creating account:", error)
    return NextResponse.json({ error: "Failed to create account" }, { status: 500 })
  }
}

// أرشفة الملفات (تقرير ارشفة الملفات): نسخة قبل التعديل/الحذف وبعده + المستخدم
export const POST = withFileAudit(POSTUnaudited, "accounts")
