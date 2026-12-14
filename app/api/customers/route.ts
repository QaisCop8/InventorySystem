import { purgeLegacyDeletedParties } from "@/lib/party-delete"
import { type NextRequest, NextResponse } from "next/server"
import { generateCustomerNumber } from "@/lib/number-generator";
import sql from "@/lib/database"
import { projectFileLookup } from "@/lib/file-permissions"
import { authorizeCustomerType, authorizeStoredCustomer, customerFileFamily } from "./_permissions"
import {
  toNullableInt,
  toInt,
  toBool,
  ensureCustomerCompatibilityColumns,
  validateCustomerContactFields,
  normalizeCustomerIdNumber,
  resolveCustomerCity,
  resolveAccountType,
  ensureCustomerAccount,
  resolveRequiredParentAccount,
  MissingParentAccountError,
} from "./_lib"
import { runSchemaOnce } from "@/lib/schema-once"
import { withFileAudit } from "@/lib/file-audit"

// تقييد ظهور العميل بفروع معيّنة (اختياري) — بلا أي صف هنا لهذا العميل يبقى ظاهراً لكل الفروع.
// نفس نمط product_branches بـapp/api/inventory/products/route.ts، تُستدعى من GET/POST/PUT الثلاثة
// إذ لا وسيلة migration منفصلة بهذا المشروع (كل مسار API يضمن جداوله بنفسه عند أول استدعاء).
const ensureCustomerBranchesTable = async () => { return runSchemaOnce("app/api/customers/route.ts#ensureCustomerBranchesTable", async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS customer_branches (
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      PRIMARY KEY (customer_id, branch_id)
    )
  `
}) }

const persistCustomerClassifications = async (accountId: number, classifications: any[] | undefined) => {
  if (!Array.isArray(classifications)) return

  await sql`DELETE FROM account_classifications_tbl WHERE account_id = ${accountId}`

  for (const row of classifications) {
    const classificationId = Number(row?.classification_id ?? row?.id ?? 0)
    if (!classificationId) continue
    await sql`
      INSERT INTO account_classifications_tbl (account_id, classification_id)
      VALUES (${accountId}, ${classificationId})
    `
  }
}

const persistCustomerAccountCostCenters = async (accountId: number, rows: any[] | undefined) => {
  await sql`DELETE FROM account_costcenters_tbl WHERE account_id = ${accountId}`

  if (!Array.isArray(rows)) return

  for (const row of rows) {
    const costCenterTypeId = toNullableInt(row?.cost_center_type_id ?? row?.id)
    const requiredInTransactions = toNullableInt(row?.required_in_transactions ?? row?.status_id ?? 1) ?? 1
    const defaultCostCenterId = toNullableInt(row?.default_cost_center_id)

    if (!costCenterTypeId) continue

    await sql`
      INSERT INTO account_costcenters_tbl (account_id, cost_center_type_id, required_in_transactions, default_cost_center_id)
      VALUES (${accountId}, ${costCenterTypeId}, ${requiredInTransactions}, ${defaultCostCenterId})
    `
  }
}

const persistCustomerStopTransactions = async (accountId: number, rows: any[] | undefined) => {
  await sql`DELETE FROM account_stop_transactions_tbl WHERE account_id = ${accountId}`

  if (!Array.isArray(rows)) return

  for (const row of rows) {
    if (row?.is_stopped === false) continue
    const voucherTypeId = toNullableInt(row?.voucher_types_id)
    if (!voucherTypeId) continue

    const stopDateValue = row?.stop_date ? String(row.stop_date) : null
    await sql`
      INSERT INTO account_stop_transactions_tbl (account_id, voucher_types_id, stop_date)
      VALUES (${accountId}, ${voucherTypeId}, ${stopDateValue})
    `
  }
}



export async function GET(request: NextRequest) {
  // قواعد سابقة: عملاء/موردون/حسابات محذوفة منطقياً ⇐ تُحذف فعلياً أو يُحرَّر رقمها (مرة لكل قاعدة)
  await purgeLegacyDeletedParties().catch((error) => console.error("purge legacy deleted parties:", error))
  try {
    const requestedType = Number(request.nextUrl.searchParams.get("type")) || 1
    const permission = await authorizeCustomerType(request, requestedType, "lookup")
    if (!permission.ok) return permission.response
    await ensureCustomerCompatibilityColumns()
    await ensureCustomerBranchesTable()

    // تصفية حسب الفرع النشط (هيدر x-branch-id — انظر auth-context.tsx) — عميل بلا أي صف بـ
    // customer_branches يبقى ظاهراً للجميع، وعميل مقيَّد بفرع/فروع معيّنة لا يظهر إلا لمستخدم فرعه
    // أحدها. activeBranchId مُتحقَّق كعدد صحيح صراحة قبل تضمينه حرفياً بنص الاستعلام (سديد هنا بدل
    // معامل مربوط $n لأن sql.unsafe المُضمَّن كـfragment لا يُعيد ترقيم معاملاته الداخلية بالنسبة
    // لمعاملات الاستعلام الخارجي المحيط به — انظر buildTaggedQuery بـlib/database.ts).
    const activeBranchIdHeader = Number(request.headers.get("x-branch-id"))
    const activeBranchId = Number.isInteger(activeBranchIdHeader) && activeBranchIdHeader > 0 ? activeBranchIdHeader : null
    // الفروع لا تُستخدم في التعريفات (الحسابات/العملاء/الأصناف) — في الحركات فقط: لا تصفية حسب الفرع هنا.
    // صفوف *_branches القديمة تبقى في القاعدة دون أثر.
    void activeBranchId
    const branchFilterSql = ""

    const typeParam = request.nextUrl.searchParams.get("type");
    const typeFilter = typeParam === "1" || typeParam === "2" || typeParam === "3" || typeParam === "4" ? Number(typeParam) : 1;
    // account_id: يُستخدَم لجلب بيانات العميل (حد الائتمان/العنوان) بعد اختياره عبر AutoCompleteAccount
    // في شاشات السندات (كإرسالية مبيعات) التي تحمل account_id فقط لا customer_id — إضافي بحت، لا يمس
    // أي استعلام قائم عند غيابه.
    const accountIdParam = request.nextUrl.searchParams.get("account_id");
    const accountIdFilter = accountIdParam && Number.isFinite(Number(accountIdParam)) ? Number(accountIdParam) : null;
    if (accountIdFilter) {
      const rows = await sql`
        SELECT c.*, acc.currency_id AS currency_id, COALESCE(acc.max_balance_amount, 0) AS credit_limit
        FROM customers c
        LEFT JOIN account_tbl acc ON acc.id = c.account_id
        WHERE c.isDeleted = false AND c.account_id = ${accountIdFilter} AND c.type = ${typeFilter}
        LIMIT 1
      `
      return NextResponse.json(permission.lookupOnly ? projectFileLookup(customerFileFamily(typeFilter) || "customers", rows) : rows)
    }

    const customers = typeFilter
      ? await sql`
          SELECT 
            c.*,
            acc.father_id AS father_id,
            acc.finanical_list_id AS finanical_list_id,
            acc.finanical_list_assests_id AS finanical_list_assests_id,
            acc.finanical_list_liabilities_id AS finanical_list_liabilities_id,
            acc.finanical_list_income_id AS finanical_list_income_id,
            acc.currency_id AS currency_id,
            acc.allow_trans_with_diff_curr AS allow_trans_with_diff_curr,
            acc.iscalc_curr_diff_rates AS iscalc_curr_diff_rates,
            acc.level_no AS level_no,
            COALESCE(acc.max_balance_amount, 0) AS credit_limit,
            COUNT(cu.id) as user_count,
            CASE WHEN COUNT(cu.id) > 0 THEN true ELSE false END as portal_enabled
          FROM customers c
          LEFT JOIN account_tbl acc ON acc.id = c.account_id
          LEFT JOIN customer_users cu ON c.id = cu.customer_id AND cu.is_active = true
          WHERE c.isDeleted = false AND c.type = ${typeFilter}
          ${sql.unsafe(branchFilterSql)}
          GROUP BY c.id
                   , acc.father_id
                   , acc.finanical_list_id
                   , acc.finanical_list_assests_id
                   , acc.finanical_list_liabilities_id
                   , acc.finanical_list_income_id
                   , acc.currency_id
                   , acc.allow_trans_with_diff_curr
                   , acc.iscalc_curr_diff_rates
                   , acc.level_no
                   , acc.max_balance_amount
          ORDER BY c.customer_code ASC NULLS LAST, c.id ASC
        `
      : await sql`
          SELECT 
            c.*,
            acc.father_id AS father_id,
            acc.finanical_list_id AS finanical_list_id,
            acc.finanical_list_assests_id AS finanical_list_assests_id,
            acc.finanical_list_liabilities_id AS finanical_list_liabilities_id,
            acc.finanical_list_income_id AS finanical_list_income_id,
            acc.currency_id AS currency_id,
            acc.allow_trans_with_diff_curr AS allow_trans_with_diff_curr,
            acc.iscalc_curr_diff_rates AS iscalc_curr_diff_rates,
            acc.level_no AS level_no,
            COALESCE(acc.max_balance_amount, 0) AS credit_limit,
            COUNT(cu.id) as user_count,
            CASE WHEN COUNT(cu.id) > 0 THEN true ELSE false END as portal_enabled
          FROM customers c
          LEFT JOIN account_tbl acc ON acc.id = c.account_id
          LEFT JOIN customer_users cu ON c.id = cu.customer_id AND cu.is_active = true
          WHERE c.isDeleted = false
          ${sql.unsafe(branchFilterSql)}
          GROUP BY c.id
                   , acc.father_id
                   , acc.finanical_list_id
                   , acc.finanical_list_assests_id
                   , acc.finanical_list_liabilities_id
                   , acc.finanical_list_income_id
                   , acc.currency_id
                   , acc.allow_trans_with_diff_curr
                   , acc.iscalc_curr_diff_rates
                   , acc.level_no
                   , acc.max_balance_amount
          ORDER BY c.customer_code ASC NULLS LAST, c.id ASC
        `

    if (permission.lookupOnly) {
      return NextResponse.json({ customers: projectFileLookup(customerFileFamily(typeFilter) || "customers", customers) })
    }
    const customerIds = customers.map((c: { id: any; }) => c.id);
    type VoucherItem = {
      book_name: string;
      type_id: number;
    };
    const vouchersMap: Record<number, VoucherItem[]> = {};
    let costCenters: any[] = []
    let stopTransactions: any[] = []
    if (customerIds.length > 0) {
      const [vouchers, loadedCostCenters, loadedStopTransactions] = await Promise.all([sql`
        SELECT 
        cv.customer_id,
        cv.voucher_id as type_id ,
        vb.name AS book_name
        FROM customer_vouchers cv
        LEFT JOIN voucher_books_tbl vb ON cv.book_id = vb.id
         WHERE cv.customer_id = ANY(${customerIds}::int[])
        ORDER BY cv.customer_id, cv.id ASC
      `, sql`
        SELECT
          c.id AS customer_id,
          accct.cost_center_type_id,
          accct.required_in_transactions,
          accct.default_cost_center_id,
          cc.name AS cost_center_name
        FROM customers c
        LEFT JOIN account_costcenters_tbl accct ON accct.account_id = c.account_id
        LEFT JOIN cost_centers cc ON cc.id = accct.default_cost_center_id
        WHERE c.id = ANY(${customerIds}::int[])
        ORDER BY c.id, accct.id ASC
      `, sql`
        SELECT
          c.id AS customer_id,
          ast.voucher_types_id,
          ast.stop_date
        FROM customers c
        LEFT JOIN account_stop_transactions_tbl ast ON ast.account_id = c.account_id
        WHERE c.id = ANY(${customerIds}::int[])
        ORDER BY c.id, ast.id ASC
      `])
      costCenters = loadedCostCenters
      stopTransactions = loadedStopTransactions

      // Group vouchers by customer_id
      vouchers.forEach((v: any) => {
        const customerId = Number(v.customer_id); // ensure number
        if (!vouchersMap[customerId]) vouchersMap[customerId] = [];
        vouchersMap[customerId].push({
          book_name: v.book_name,
          type_id: v.type_id
        });
      });
    }

    //

    const costCenterMap: Record<number, any[]> = {}
    const stopTransactionMap: Record<number, any[]> = {}

    if (customerIds.length > 0) {
      costCenters.forEach((row: any) => {
        const customerId = Number(row.customer_id)
        if (!costCenterMap[customerId]) costCenterMap[customerId] = []
        costCenterMap[customerId].push({
          cost_center_type_id: row.cost_center_type_id,
          required_in_transactions: row.required_in_transactions,
          default_cost_center_id: row.default_cost_center_id,
          cost_center_name: row.cost_center_name || "",
        })
      })

      stopTransactions.forEach((row: any) => {
        const customerId = Number(row.customer_id)
        if (!stopTransactionMap[customerId]) stopTransactionMap[customerId] = []
        stopTransactionMap[customerId].push({
          voucher_types_id: row.voucher_types_id,
          stop_date: row.stop_date ? String(row.stop_date).slice(0, 10) : "",
          is_stopped: Boolean(row.voucher_types_id),
        })
      })
    }

    const result = customers.map((c: { id: string | number }) => {
      const customerId = Number(c.id); // ensure numeric key
      return {
        ...c,
        voucherType: vouchersMap[customerId] || [],
        cost_centers: costCenterMap[customerId] || [],
        stop_transactions: stopTransactionMap[customerId] || [],
      };
    });


    return NextResponse.json({ customers: result })
  } catch (error) {
    console.error("[v0] Error fetching customers:", error)
    return NextResponse.json({ error: "Failed to fetch customers" }, { status: 500 })
  }
}

const normalizeEntityCode = (rawValue: unknown, prefix = "C") => {
  const cleaned = String(rawValue ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "")
  if (!cleaned) return ""

  const prefixValue = String(prefix).trim().toUpperCase()
  const numericPart = cleaned.replace(/[^0-9]/g, "")
  const maxDigits = Math.max(0, 10 - prefixValue.length)
  const digits = numericPart.slice(0, maxDigits).padEnd(maxDigits, "0")
  return `${prefixValue}${digits}`.slice(0, 10)
}

async function POSTUnaudited(request: NextRequest) {
  // قواعد سابقة: عملاء/موردون/حسابات محذوفة منطقياً ⇐ تُحذف فعلياً أو يُحرَّر رقمها (مرة لكل قاعدة)
  await purgeLegacyDeletedParties().catch((error) => console.error("purge legacy deleted parties:", error))
  try {
    const data = await request.json()
    const permission = await authorizeCustomerType(request, data.type, "create")
    if (!permission.ok) return permission.response
    await ensureCustomerCompatibilityColumns()
    await ensureCustomerBranchesTable()
    console.log("[v0] Creating customer with data:", data)
    const contactError = await validateCustomerContactFields(data, data.type)
    if (contactError) return NextResponse.json({ error: contactError }, { status: 400 })
    const city = await resolveCustomerCity(data.city_id, data.city)

    const accountHierarchy = await resolveRequiredParentAccount(data.type, data.father_id)
    const accountCurrencyId = toNullableInt(data.currency_id) ?? 1
    const accountAllowTransWithDiffCurr = toInt(data.allow_trans_with_diff_curr, 0)
    const accountIsCalcCurrDiffRates = toBool(data.iscalc_curr_diff_rates, false)

    const accountType = resolveAccountType(data.type)

    const isNewCustomer = toInt(data.id, 0) === 0

    // Check if customer code already exists or needs generation
    if (isNewCustomer) {
      const providedCustomerCode = String(data.customer_code || "").trim()

      if (!providedCustomerCode) {
        data.customer_code = await generateCustomerNumber(data.type === 2, data.type === 3, data.type === 4)
      } else {
        const normalizedProvidedCode = normalizeEntityCode(providedCustomerCode, data.type === 2 ? "S" : "C")
        const existingCustomer = await sql`
          SELECT id FROM customers WHERE customer_code = ${normalizedProvidedCode}
        `

        if (existingCustomer.length > 0) {
          data.customer_code = await generateCustomerNumber(data.type === 2, data.type === 3, data.type === 4)
        } else {
          data.customer_code = normalizedProvidedCode
        }
      }

      const existingCust = await sql`
        SELECT id FROM customers WHERE customer_code = ${data.customer_code}
      `

      if (existingCust.length > 0) {
        return NextResponse.json({ error: "رقم العميل موجود مسبقاً، يرجى اختيار رقم آخر" }, { status: 400 })
      }

      const accountId = await ensureCustomerAccount({
        creditLimit: data.credit_limit === undefined ? null : Number(data.credit_limit) || 0,
        code: data.customer_code,
        name: data.customer_name || data.name,
        currencyId: accountCurrencyId,
        allowTransWithDiffCurr: accountAllowTransWithDiffCurr,
        isCalcCurrDiffRates: accountIsCalcCurrDiffRates,
        fatherId: accountHierarchy.fatherId,
        levelNo: accountHierarchy.levelNo,
        accountType,
      })

      const result = await sql`
  INSERT INTO customers (
    customer_code,
    name,
    customer_name_en,
    mobile1,
    mobile2,
    whatsapp1,
    whatsapp2,
    city,
    address,
    email,
    status,
    business_nature,
    job_title,
    region,
    sales_commission,
    collection_commission,
    salesman,
    classification,      -- fixed here
    registration_date,   -- matches table definition
    transaction_notes,   -- matches table definition
    general_notes,
    api_key,          -- matches table definition
    type,
    isDeleted,
    priceCategory,
    account_id,
    image_url,
    tax_number,
    id_number,
    city_id
  ) VALUES (
    ${data.customer_code},
    ${data.customer_name || data.name},
    ${data.customer_name_en || data.name_en || null},
    ${data.mobile1 || null},
    ${data.mobile2 || null},
    ${data.whatsapp1 || null},
    ${data.whatsapp2 || null},
    ${city.name},
    ${data.address || null},
    ${data.email || null},
    ${data.status || 'نشط'},
    ${data.business_nature || null},
    ${data.job_title || null},
    ${data.region || null},
    ${Number(data.sales_commission) || 0},
    ${Number(data.collection_commission) || 0},
    ${data.salesman || null},
    ${data.classification || null},
    ${data.registration_date || new Date().toISOString().split('T')[0]},
    ${data.transaction_notes || null},
    ${data.general_notes || null},
    ${data.api_key || null} ,
    ${data.type || 0} ,
    ${data.isDeleted || false}  ,
    ${Number(data.pricecategory) || Number(data.priceCategory) || 1},
    ${accountId},
    ${data.image_url || null},
    ${String(data.tax_number || "").trim().slice(0, 50) || null},
    ${normalizeCustomerIdNumber(data.id_number) || null},
    ${city.id}
  )
  RETURNING *;
`;

      const customer = result[0];

      console.log("[v0] Customer created successfully:", customer);

      await persistCustomerClassifications(Number(accountId), data.account_classifications)
      await persistCustomerAccountCostCenters(Number(accountId), data.cost_centers)
      await persistCustomerStopTransactions(Number(accountId), data.stop_transactions)

      // فروع تقييد ظهور العميل بالبحث (اختياري) — بلا أي فرع هنا يبقى العميل ظاهراً لكل الفروع.
      if (Array.isArray(data.branch_ids)) {
        for (const branchId of data.branch_ids) {
          const numericBranchId = Number(branchId)
          if (!Number.isInteger(numericBranchId) || numericBranchId <= 0) continue
          await sql`
            INSERT INTO customer_branches (customer_id, branch_id)
            VALUES (${customer.id}, ${numericBranchId})
            ON CONFLICT DO NOTHING
          `
        }
      }

      // 3️⃣ Save voucherType array (customer_vouchers)
      if (Array.isArray(data.voucher) && data.voucher.length > 0) {
        // Use a transaction if supported
        for (const v of data.voucher) {
          await sql`
          INSERT INTO customer_vouchers (customer_id, voucher_id, book_id)
          VALUES (${customer.id}, ${v.type_id}, ${v.book_id});
        `;
        }
        console.log("[v0] Customer vouchers saved:", data.voucher);
      }

      return NextResponse.json(customer, { status: 201 });

      console.log("[v0] Customer created successfully:", result[0])
      return NextResponse.json(result[0], { status: 201 })
    }
  } catch (error) {
    if (error instanceof MissingParentAccountError) return NextResponse.json({ error: error.message }, { status: 400 })
    console.error("Error creating customer:", error)
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: `فشل إنشاء العميل: ${message}` }, { status: 500 })
  }

}

async function PUTUnaudited(request: NextRequest) {
  try {
    const data = await request.json()
    const permission = await authorizeStoredCustomer(request, data.id, "update", data.type ?? 1)
    if (!permission.ok) return permission.response
    await ensureCustomerCompatibilityColumns()
    await ensureCustomerBranchesTable()
    const { id, voucher, ...updateData } = data

    if (!id) {
      return NextResponse.json({ error: "Customer ID is required" }, { status: 400 })
    }
    const contactError = await validateCustomerContactFields(updateData, updateData.type ?? 1, id)
    if (contactError) return NextResponse.json({ error: contactError }, { status: 400 })
    const city = await resolveCustomerCity(updateData.city_id, updateData.city)

    const accountType = resolveAccountType(updateData.type)
    const accountHierarchy = await resolveRequiredParentAccount(updateData.type, updateData.father_id)
    const accountCurrencyId = toNullableInt(updateData.currency_id) ?? 1
    const accountAllowTransWithDiffCurr = toInt(updateData.allow_trans_with_diff_curr, 0)
    const accountIsCalcCurrDiffRates = toBool(updateData.iscalc_curr_diff_rates, false)

    const existingCustomer = await sql`
      SELECT account_id
      FROM customers
      WHERE id = ${id}
      LIMIT 1
    `

    const accountId = await ensureCustomerAccount({
      creditLimit: updateData.credit_limit === undefined ? null : Number(updateData.credit_limit) || 0,
      accountId: existingCustomer[0]?.account_id ? Number(existingCustomer[0].account_id) : null,
      code: updateData.customer_code || updateData.code || "",
      name: updateData.customer_name || updateData.name || "",
      currencyId: accountCurrencyId,
      allowTransWithDiffCurr: accountAllowTransWithDiffCurr,
      isCalcCurrDiffRates: accountIsCalcCurrDiffRates,
      fatherId: accountHierarchy.fatherId,
      levelNo: accountHierarchy.levelNo,
      accountType,
    })

    const result = await sql`
      UPDATE customers
      SET
        customer_code = ${updateData.customer_code || updateData.code || ""},
        name = ${updateData.customer_name || updateData.name || ""},
        customer_name_en = ${updateData.customer_name_en || updateData.name_en || null},
        mobile1 = ${updateData.mobile1 || ""},
        mobile2 = ${updateData.mobile2 || ""},
        whatsapp1 = ${updateData.whatsapp1 || ""},
        whatsapp2 = ${updateData.whatsapp2 || ""},
        city = ${city.name || ""},
        city_id = ${city.id},
        address = ${updateData.address || ""},
        email = ${updateData.email || ""},
        status = ${updateData.status || "نشط"},
        business_nature = ${updateData.business_nature || ""},
        job_title = ${updateData.job_title || ""},
        region = ${updateData.region || ""},
        sales_commission = ${Number(updateData.sales_commission) || 0},
        collection_commission = ${Number(updateData.collection_commission) || 0},
        salesman = ${updateData.salesman || ""},
        classification = ${updateData.classifications || updateData.classification || ""},
        registration_date = ${updateData.account_opening_date || updateData.registration_date || new Date().toISOString().split("T")[0]},
        transaction_notes = ${updateData.movement_notes || updateData.transaction_notes || ""},
        general_notes = ${updateData.general_notes || ""},
        api_key = ${updateData.api_number || updateData.api_key || ""},
        type = ${Number(updateData.type) || 1},
        priceCategory = ${Number(updateData.pricecategory) || Number(updateData.priceCategory) || 0},
        account_id = ${accountId},
        image_url = ${updateData.image_url || null},
        tax_number = ${String(updateData.tax_number || "").trim().slice(0, 50) || null},
        id_number = ${normalizeCustomerIdNumber(updateData.id_number) || null},
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ${id}
      RETURNING *
    `

    await persistCustomerClassifications(Number(accountId), data.account_classifications)
    await persistCustomerAccountCostCenters(Number(accountId), data.cost_centers)
    await persistCustomerStopTransactions(Number(accountId), data.stop_transactions)

    // فروع تقييد ظهور العميل بالبحث (اختياري) — نفس منطق POST أعلاه: حذف ثم إعادة إدراج.
    await sql`DELETE FROM customer_branches WHERE customer_id = ${id}`
    if (Array.isArray(data.branch_ids)) {
      for (const branchId of data.branch_ids) {
        const numericBranchId = Number(branchId)
        if (!Number.isInteger(numericBranchId) || numericBranchId <= 0) continue
        await sql`
          INSERT INTO customer_branches (customer_id, branch_id)
          VALUES (${id}, ${numericBranchId})
          ON CONFLICT DO NOTHING
        `
      }
    }

    await sql`DELETE FROM customer_vouchers WHERE customer_id = ${id}`

    if (Array.isArray(voucher) && voucher.length > 0) {
      const uniqueVoucherRows = Array.from(
        new Map(
          voucher.map((item: any) => [
            `${Number(item?.type_id ?? 0)}:${Number(item?.book_id ?? 0)}`,
            {
              type_id: Number(item?.type_id ?? 0),
              book_id: Number(item?.book_id ?? 0),
            },
          ]),
        ).values(),
      )

      if (uniqueVoucherRows.length > 0) {
        await sql`
          INSERT INTO customer_vouchers (customer_id, voucher_id, book_id)
          SELECT ${id}, v.type_id, v.book_id
          FROM jsonb_to_recordset(${JSON.stringify(uniqueVoucherRows)}::jsonb) AS v(type_id int, book_id int)
        `
      }

      console.log(`[v0] Updated vouchers for customer ${id}`)
    }

    return NextResponse.json(result[0])
  } catch (error) {
    if (error instanceof MissingParentAccountError) return NextResponse.json({ error: error.message }, { status: 400 })
    console.error("Error updating customer:", error)
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: `فشل تحديث العميل: ${message}` }, { status: 500 })
  }
}

async function DELETEUnaudited(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get("id")

    if (!id) {
      return NextResponse.json({ error: "Customer ID is required" }, { status: 400 })
    }

    const permission = await authorizeStoredCustomer(request, id, "delete")
    if (!permission.ok) return permission.response
    await sql`DELETE FROM customers WHERE id = ${id}`

    return NextResponse.json({ message: "Customer deleted successfully" })
  } catch (error) {
    console.error("Error deleting customer:", error)
    return NextResponse.json({ error: "Failed to delete customer" }, { status: 500 })
  }
}

// أرشفة الملفات (تقرير ارشفة الملفات): نسخة قبل التعديل/الحذف وبعده + المستخدم
export const POST = withFileAudit(POSTUnaudited, "customers")
export const PUT = withFileAudit(PUTUnaudited, "customers")
export const DELETE = withFileAudit(DELETEUnaudited, "customers")
