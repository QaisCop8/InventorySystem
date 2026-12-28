import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { arabicWordsMatch } from "@/lib/arabic-search"
import { getProductBalances, inventoryFilters, reportIds } from "@/lib/item-inventory-reports"
import { hasNamedPermission } from "@/lib/permissions"
import { reportAccessDenied } from "@/lib/report-permissions"
import { existingColumns, tableColumns } from "@/lib/table-columns"
import { getSessionUser } from "@/lib/tenant-auth"
import { PURCHASE_PRICE_PERMISSION_CATEGORY, PURCHASE_PRICE_VIEW_PERMISSION } from "@/lib/transaction-permission-definitions"
import { ensureVoucherIndexes } from "@/lib/voucher-indexes"

// ─────────────────────────────────────────────────────────────────────────────
// استعلام الأصناف: كل بيانات تعريف الصنف مع رصيده وأسعاره وحساباته في جدول واحد (كشاشة الاستعلام في الشامل).
// الرصيد من نفس محرك «أرصدة المخزون بتاريخ معين» (السندات المرحّلة). سعر الشراء لمن يملك «السماح بمشاهدة أسعار الشراء»،
// ومتوسط الكلفة وقيمة المخزون لمن يملك تقرير تقييم المخزون. الحقول الفارغة لا تُرسل (آلاف الأصناف × عشرات الأعمدة).
// ─────────────────────────────────────────────────────────────────────────────

const PRODUCT_FIELDS = [
  "id", "product_code", "product_name", "product_name_en", "description", "category_id", "main_stock_id", "brand", "model",
  "factory_number", "original_number", "measurment_unit", "last_purchase_price", "last_purchase_date", "last_purchase_currency_id",
  "currency_id", "location", "has_expiry_date", "has_batch_number", "serial_tracking", "has_colors", "pos_sold_using_scale", "status",
  "length", "width", "height", "density", "weight", "notes", "transaction_notes", "manufacturer_company", "default_store", "type",
  "tax_classification_id", "barcode", "entry_date", "created_at", "updated_at", "minimum_order_quantity",
  "selling_account_id", "purchase_account_id", "selling_returns_account_id", "purchase_returns_account_id",
  "stock_end_account_id", "stock_start_account_id", "production_account_id", "lsti3mal_account_id",
] as const
const ACCOUNT_FIELDS = PRODUCT_FIELDS.filter((name) => name.endsWith("_account_id"))
const FLAG_FIELDS = ["has_expiry_date", "has_batch_number", "serial_tracking", "has_colors", "pos_sold_using_scale"] as const
const DATE_FIELDS = ["last_purchase_date", "entry_date", "created_at", "updated_at"] as const
const EPSILON = 1e-6

/** جدول فرعي قد لا يكون أُنشئ بعد في قاعدة الشركة ⇐ بلا أسطر بدل فشل التقرير. */
const optional = async (query: Promise<unknown>): Promise<any[]> => {
  try { return (await query) as any[] } catch (error) {
    if (["42P01", "42703"].includes(String((error as { code?: string })?.code))) return []
    throw error
  }
}
const day = (value: unknown) => {
  if (!value) return ""
  if (value instanceof Date) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
  return String(value).slice(0, 10)
}
const groupBy = (rows: any[], key: string) => {
  const map = new Map<number, any[]>()
  for (const row of rows) { const id = Number(row[key]); const list = map.get(id); if (list) list.push(row); else map.set(id, [row]) }
  return map
}
/** المجموعات المختارة مع كل فروعها. */
function withChildGroups(ids: number[], groups: any[]) {
  const all = new Set(ids)
  for (let grew = true; grew;) {
    grew = false
    for (const group of groups) if (!all.has(Number(group.id)) && all.has(Number(group.parent_id || group.parent_group_id))) { all.add(Number(group.id)); grew = true }
  }
  return all
}

export async function GET(request: NextRequest) {
  void ensureVoucherIndexes().catch(() => undefined)
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const denied = await reportAccessDenied(request, ["items-inquiry-report"])
    if (denied) return denied
    const params = request.nextUrl.searchParams

    const [groups, brandTypes, brands, warehouses, priceCategories] = await Promise.all([
      sql`SELECT * FROM item_groups WHERE COALESCE(status,1)<>3 ORDER BY group_code` as unknown as Promise<any[]>,
      optional(sql`SELECT id, name FROM brand_types WHERE COALESCE(status,1)<>3 ORDER BY id` as any),
      optional(sql`SELECT id, name, brand_type_id FROM brands WHERE COALESCE(status,1)<>3 ORDER BY name` as any),
      sql`SELECT id, warehouse_code code, warehouse_name name FROM warehouses WHERE COALESCE(status,1)<>3 ORDER BY warehouse_code` as unknown as Promise<any[]>,
      sql`SELECT id, name FROM pricecategory WHERE COALESCE(status,1)<>3 ORDER BY id` as unknown as Promise<any[]>,
    ])
    if (params.get("meta") === "1") {
      const branches = await sql`SELECT id,branch_code code,branch_name name FROM branches WHERE NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false) AND COALESCE(status,1)<>3 ORDER BY branch_code`
      return NextResponse.json({
        groups: groups.map((row) => ({ id: row.id, code: row.group_code, name: row.group_name })), brands, warehouses, branches,
      })
    }

    const type = params.get("type") || "1"
    const status = params.get("status") || "all"
    const quantity = params.get("quantity") || "all"
    const fromCode = (params.get("from_code") || "").trim().toUpperCase(), toCode = (params.get("to_code") || "").trim().toUpperCase()
    const search = (params.get("search") || "").trim(), shelf = (params.get("shelf") || "").trim()
    const groupIds = withChildGroups(reportIds(params.get("group_ids")), groups)
    const brandIds = new Set(reportIds(params.get("brand_ids")))
    const stockFilters = { warehouseIds: inventoryFilters(params).warehouseIds, branchIds: inventoryFilters(params).branchIds }
    const warehouseIds = stockFilters.warehouseIds || []
    const today = day(new Date())
    const branchHeader = Number(request.headers.get("x-branch-id") || 0) || null

    const columns = await tableColumns("products")
    const [products, units, prices, barcodes, numbers, productBrands, levels, costCenters, taxes, currencies, accounts, balances, lastSales, valuationDenied, showPurchase] = await Promise.all([
      sql`SELECT ${sql.unsafe(existingColumns(columns, PRODUCT_FIELDS, "p"))}, (COALESCE(p.product_image,'')<>'') AS has_image
          FROM products p WHERE COALESCE(p.deleted,false)=false AND COALESCE(p.status,1)<>3
            AND (${type}='all' OR COALESCE(p.type,1)=${Number(type) || 1})
          ORDER BY p.product_code, p.id` as unknown as Promise<any[]>,
      sql`SELECT pu.id, pu.product_id, pu.unit_id, pu.to_main_qnty::float8 AS factor, u.unit_name FROM product_units pu LEFT JOIN units u ON u.id=pu.unit_id ORDER BY pu.product_id, pu.id` as unknown as Promise<any[]>,
      sql`SELECT product_id, price_category_id, unit_id, price::float8 AS price, currency_id FROM product_prices ORDER BY product_id, id` as unknown as Promise<any[]>,
      optional(sql`SELECT product_id, barcode FROM product_unit_barcodes ORDER BY product_id, id` as any),
      optional(sql`SELECT product_id, type, number FROM product_numbers ORDER BY product_id, id` as any),
      optional(sql`SELECT product_id, brand_type_id, brand_id FROM product_brands_tbl WHERE brand_id IS NOT NULL` as any),
      sql`SELECT product_id, warehouse_id, shelf, COALESCE(min_quantity,0)::float8 AS min_quantity, COALESCE(max_quantity,0)::float8 AS max_quantity, COALESCE(reorder_quantity,0)::float8 AS reorder_quantity
          FROM product_warehouses WHERE (${warehouseIds.length}=0 OR warehouse_id=ANY(${warehouseIds}::int[])) ORDER BY product_id, id` as unknown as Promise<any[]>,
      optional(sql`SELECT pc.product_id, cc.name FROM product_costcenters_tbl pc JOIN cost_centers cc ON cc.id=pc.default_cost_center_id` as any),
      optional(sql`SELECT id, name, tax_percent::float8 AS tax_percent FROM tax_classifications` as any),
      sql`SELECT id, currency_code FROM currency` as unknown as Promise<any[]>,
      sql`SELECT id, code, name FROM account_tbl` as unknown as Promise<any[]>,
      type === "2" ? Promise.resolve([]) : getProductBalances(0, today, 0, "", stockFilters) as Promise<any[]>,
      sql`SELECT vi.item_id AS product_id, MAX(vh.vch_date)::date::text AS last_sale
          FROM voucher_items_tbl vi JOIN voucher_header_tbl vh ON vh.id=vi.voucher_id
          WHERE vh.vch_type IN (12,13) AND vh.vch_status=2 AND COALESCE(vh.status,1)<>3
            AND (${stockFilters.branchIds?.length || 0}=0 OR vh.branch_id=ANY(${stockFilters.branchIds || []}::int[]))
            AND (${warehouseIds.length}=0 OR vi.store_id=ANY(${warehouseIds}::int[]))
          GROUP BY vi.item_id` as unknown as Promise<any[]>,
      reportAccessDenied(request, ["item-valuation-report"]),
      hasNamedPermission(String(user.user_id), PURCHASE_PRICE_VIEW_PERMISSION, PURCHASE_PRICE_PERMISSION_CATEGORY, branchHeader),
    ])

    const nameOf = (rows: any[], field = "name") => new Map(rows.map((row) => [Number(row.id), String(row[field] ?? "")]))
    const groupOf = new Map(groups.map((row) => [Number(row.id), row]))
    const brandName = nameOf(brands), currencyCode = nameOf(currencies, "currency_code"), warehouseName = nameOf(warehouses)
    const taxOf = new Map(taxes.map((row) => [Number(row.id), row]))
    const accountName = new Map(accounts.map((row) => [Number(row.id), [row.code, row.name].filter(Boolean).join(" — ")]))
    // عملة الأساس = أصغر معرّف (نفس lib/auto-journals.ts)
    const baseCurrency = Math.min(...currencyCode.keys())
    const unitsOf = groupBy(units, "product_id"), pricesOf = groupBy(prices, "product_id"), barcodesOf = groupBy(barcodes, "product_id")
    const numbersOf = groupBy(numbers, "product_id"), brandsOf = groupBy(productBrands, "product_id"), levelsOf = groupBy(levels, "product_id"), centersOf = groupBy(costCenters, "product_id")
    const balanceOf = new Map(balances.map((row) => [Number(row.id), row])), lastSaleOf = new Map(lastSales.map((row) => [Number(row.product_id), row.last_sale]))
    const unique = (values: unknown[]) => [...new Set(values.map((value) => String(value ?? "").trim()).filter(Boolean))].join("، ")

    const rows = products.flatMap((product) => {
      const id = Number(product.id), code = String(product.product_code || "").trim().toUpperCase()
      if (fromCode && code < fromCode || toCode && code > toCode) return []
      if (status !== "all" && Number(product.status || 1) !== Number(status)) return []
      if (groupIds.size && !groupIds.has(Number(product.category_id)) && !groupIds.has(Number(product.main_stock_id))) return []
      const itemBrands = brandsOf.get(id) || []
      if (brandIds.size && !itemBrands.some((row) => brandIds.has(Number(row.brand_id)))) return []
      const itemLevels = levelsOf.get(id) || []
      const shelves = unique([...itemLevels.map((row) => row.shelf), product.location])
      if (shelf && !arabicWordsMatch(shelves, shelf)) return []
      const itemNumbers = numbersOf.get(id) || []
      const barcode = unique([product.barcode, ...(barcodesOf.get(id) || []).map((row) => row.barcode)])
      // الرقم الأصلي = 1، رقم المصنع = 2 (persistProductNumbers)
      const original = unique([product.original_number, ...itemNumbers.filter((row) => Number(row.type) === 1).map((row) => row.number)])
      const factory = unique([product.factory_number, ...itemNumbers.filter((row) => Number(row.type) === 2).map((row) => row.number)])
      if (search && !arabicWordsMatch([code, product.product_name, product.product_name_en, barcode, original, factory, product.model].join(" "), search)) return []

      const isStock = Number(product.type || 1) === 1
      const stock = isStock ? balanceOf.get(id) : undefined
      const balance = Math.round(Number(stock?.balance || 0) * 1e6) / 1e6
      const total = (field: string) => itemLevels.reduce((sum, row) => sum + Number(row[field] || 0), 0)
      const min = total("min_quantity"), max = total("max_quantity")
      if (quantity !== "all" && (!isStock
        || quantity === "with" && Math.abs(balance) <= EPSILON || quantity === "zero" && Math.abs(balance) > EPSILON || quantity === "negative" && balance >= -EPSILON
        || quantity === "below" && !(min > 0 && balance < min - EPSILON) || quantity === "above" && !(max > 0 && balance > max + EPSILON))) return []

      // الوحدة الرئيسية = أول وحدة للصنف (كقائمة الأصناف)، والأسعار لها
      const itemUnits = unitsOf.get(id) || []
      const main = itemUnits.find((row) => Number(row.factor) === 1) || itemUnits[0]
      const itemPrices = pricesOf.get(id) || []
      const group = groupOf.get(Number(product.category_id)), mainGroup = groupOf.get(Number(product.main_stock_id))
      const tax = taxOf.get(Number(product.tax_classification_id))
      const averageCost = Number(stock?.average_cost || 0)
      const values: Record<string, unknown> = {
        product_name_en: product.product_name_en, description: product.description, barcode, original_number: original, factory_number: factory,
        category: group?.group_name || mainGroup?.group_name, category_code: group?.group_code || mainGroup?.group_code,
        main_group: mainGroup?.group_name, brand: product.brand, model: product.model, manufacturer: product.manufacturer_company,
        main_unit: main?.unit_name || stock?.main_unit,
        other_units: unique(itemUnits.filter((row) => row !== main).map((row) => `${row.unit_name || ""} = ${Number(row.factor || 0)}`)),
        min_quantity: min, max_quantity: max, reorder_quantity: total("reorder_quantity"), minimum_order_quantity: Number(product.minimum_order_quantity || 0),
        shelf: shelves, default_store: warehouseName.get(Number(product.default_store)),
        tax_name: tax?.name, tax_percent: tax?.tax_percent, cost_center: unique((centersOf.get(id) || []).map((row) => row.name)),
        length: Number(product.length || 0), width: Number(product.width || 0), height: Number(product.height || 0), density: Number(product.density || 0), weight: Number(product.weight || 0),
        notes: product.notes, transaction_notes: product.transaction_notes, has_image: product.has_image,
        last_movement: day(stock?.last_movement_at), last_sale: lastSaleOf.get(id),
      }
      for (const field of FLAG_FIELDS) values[field] = product[field] === true
      for (const field of DATE_FIELDS) values[field] = day(product[field])
      for (const field of ACCOUNT_FIELDS) values[field.replace(/_id$/, "")] = accountName.get(Number(product[field]))
      for (const row of itemBrands) values[`brand_${row.brand_type_id}`] = brandName.get(Number(row.brand_id))
      // سعر كل فئة للوحدة الرئيسية
      const priceCurrencies = new Set<number>()
      for (const category of priceCategories) {
        const price = itemPrices.find((row) => Number(row.price_category_id) === Number(category.id) && Number(row.unit_id) === Number(main?.unit_id))
        if (!price) continue
        values[`price_${category.id}`] = price.price
        priceCurrencies.add(Number(price.currency_id || product.currency_id))
      }
      values.price_currency = [...priceCurrencies].map((currency) => currencyCode.get(currency) || "").filter(Boolean).join("، ")
      if (showPurchase) {
        values.last_purchase_price = Number(product.last_purchase_price || 0)
        if (values.last_purchase_price) values.purchase_currency = currencyCode.get(Number(product.last_purchase_currency_id || product.currency_id || baseCurrency))
      }
      if (!valuationDenied && isStock) {
        values.average_cost = averageCost
        values.stock_value = balance * averageCost
        values.cost_currency = currencyCode.get(Number(product.currency_id || baseCurrency))
      }
      const row: Record<string, unknown> = {
        id, product_id: id, product_code: product.product_code, product_name: product.product_name,
        type: Number(product.type || 1), status: Number(product.status || 1), ...(isStock ? { balance } : {}),
      }
      for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== null && value !== "" && value !== 0 && value !== false) row[key] = value
      return [row]
    })
    return NextResponse.json({
      rows, show_purchase: showPurchase, show_cost: !valuationDenied,
      price_categories: priceCategories.map((row) => ({ id: Number(row.id), name: row.name })),
      brand_types: brandTypes.map((row) => ({ id: Number(row.id), name: row.name })),
    }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Items inquiry report error:", error)
    return NextResponse.json({ error: "تعذر تحميل استعلام الأصناف" }, { status: 500 })
  }
}
