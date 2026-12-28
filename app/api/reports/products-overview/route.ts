import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { ensureVoucherIndexes } from "@/lib/voucher-indexes"
import { reportAccessDenied } from "@/lib/report-permissions"
import { getSessionUser } from "@/lib/tenant-auth"
import { applyReportUnits } from "@/lib/report-units"
import { lotBalances } from "@/lib/stock-lots"
import { getProductBalances, inventoryFilters, inventoryReportMeta, reportDate, reportIds, type InventoryReportFilters } from "@/lib/item-inventory-reports"

// ─────────────────────────────────────────────────────────────────────────────
// شاشة «تقارير الأصناف والمخزون»: أرصدة الأصناف مع الحد الأدنى/الأعلى، والدفعات (رقم تشغيلي/صلاحية).
// نفس محرّكات التقارير المستقلة (getProductBalances و lotBalances، المرحّل فقط) وبنفس صلاحياتها، فلا تختلف الأرقام
// عن «أرصدة المخزون بتاريخ معين» و«أرصدة الأصناف حسب تاريخ الصلاحية». حركة الصنف تُقرأ من /api/reports/item-card.
// الكلفة والقيمة تُرسلان فقط لمن يملك صلاحية تقييم المخزون.
// ─────────────────────────────────────────────────────────────────────────────

const EPSILON = 1e-6
const NEAR_DAYS = 30
const round = (value: number) => Math.round(value * 1e6) / 1e6

/** أصناف المجموعات المختارة (فرعية أو رئيسية) ضمن فلتر الأصناف؛ null = لا صنف مطابق. */
async function withGroups(filters: InventoryReportFilters, groupIds: number[]): Promise<InventoryReportFilters | null> {
  if (!groupIds.length) return filters
  const rows = await sql`SELECT id FROM products WHERE category_id=ANY(${groupIds}::int[]) OR main_stock_id=ANY(${groupIds}::int[])` as any[]
  const inGroups = new Set(rows.map((row) => Number(row.id)))
  const ids = filters.productIds?.length ? filters.productIds.filter((id) => inGroups.has(id)) : [...inGroups]
  return ids.length ? { ...filters, productIds: ids } : null
}

async function balanceRows(request: NextRequest, toDate: string, filters: InventoryReportFilters) {
  const warehouseIds = filters.warehouseIds || []
  const [balances, levels, currencies, valuationDenied] = await Promise.all([
    getProductBalances(0, toDate, 0, "", filters),
    // الحدود من تبويب المستودعات في تعريف الصنف (بالوحدة الرئيسية) — مجموع المستودعات المختارة
    sql`SELECT product_id, SUM(COALESCE(min_quantity,0)) AS min_quantity, SUM(COALESCE(max_quantity,0)) AS max_quantity
        FROM product_warehouses
        WHERE (${warehouseIds.length}=0 OR warehouse_id=ANY(${warehouseIds}::int[]))
        GROUP BY product_id`,
    sql`SELECT id, currency_code FROM currency`,
    reportAccessDenied(request, ["item-valuation-report"]),
  ])
  const levelOf = new Map((levels as any[]).map((row) => [Number(row.product_id), row]))
  const codeOf = new Map((currencies as any[]).map((row) => [Number(row.id), String(row.currency_code || "")]))
  // عملة الأساس = أصغر معرّف (نفس lib/auto-journals.ts)
  const baseCurrency = Math.min(...codeOf.keys())
  const rows = (balances as any[]).flatMap((row) => {
    const balance = round(Number(row.balance || 0))
    const level = levelOf.get(Number(row.id))
    const min = Number(level?.min_quantity || 0), max = Number(level?.max_quantity || 0)
    // صنف بلا أي حركة ولا حد أدنى ليس «نافداً» — لم يدخل المخزون أصلاً
    if (Math.abs(balance) <= EPSILON && !row.last_movement_at && min <= 0) return []
    const status = balance < -EPSILON ? "negative" : balance <= EPSILON ? "out" : min > 0 && balance <= min + EPSILON ? "low" : "ok"
    return [{
      id: Number(row.id), product_code: row.product_code, product_name: row.product_name, barcode: row.barcode || "",
      main_unit: row.main_unit || "", category: row.category || "", balance,
      received_quantity: Number(row.received_quantity || 0), issued_quantity: Number(row.issued_quantity || 0),
      min_quantity: min, max_quantity: max, status, last_movement: String(row.last_movement_at || "").slice(0, 10),
      ...(valuationDenied ? {} : {
        average_cost: Number(row.average_cost || 0), stock_value: balance * Number(row.average_cost || 0),
        currency_code: codeOf.get(Number(row.currency_id || baseCurrency)) || "",
      }),
    }]
  })
  return {
    show_cost: !valuationDenied,
    rows: await applyReportUnits(rows as Record<string, any>[], {
      quantityFields: ["balance", "received_quantity", "issued_quantity", "min_quantity", "max_quantity"], unitPriceFields: ["average_cost"],
    }),
  }
}

async function lotRows(toDate: string, filters: InventoryReportFilters) {
  const { productIds = [], excludeProductIds = [], warehouseIds = [], branchIds = [] } = filters
  const [products, warehouses] = await Promise.all([
    sql`SELECT p.id, p.product_code, p.product_name, u.unit_name AS main_unit, COALESCE(NULLIF(g.group_name,''),mg.group_name) AS category
        FROM products p
        LEFT JOIN units u ON u.id=p.measurment_unit
        LEFT JOIN item_groups g ON g.id=p.category_id
        LEFT JOIN item_groups mg ON mg.id=p.main_stock_id
        WHERE COALESCE(p.deleted,false)=false AND COALESCE(p.status,1)<>3 AND COALESCE(p.type,1)=1
          AND (COALESCE(p.has_expiry_date,false) OR COALESCE(p.has_batch_number,false))
          AND (${productIds.length}=0 OR p.id=ANY(${productIds}::int[]))
          AND (${excludeProductIds.length}=0 OR NOT (p.id=ANY(${excludeProductIds}::int[])))`,
    sql`SELECT id, warehouse_name name FROM warehouses WHERE COALESCE(status,1)<>3
          AND (${warehouseIds.length}=0 OR id=ANY(${warehouseIds}::int[])) ORDER BY warehouse_code`,
  ])
  const productById = new Map((products as any[]).map((row) => [Number(row.id), row]))
  if (!productById.size) return []
  const end = Date.parse(toDate)
  const merged = new Map<string, any>()
  for (const warehouse of warehouses as any[]) {
    for (const branchId of branchIds.length ? branchIds : [null]) {
      for (const lot of await lotBalances({ warehouseId: Number(warehouse.id), productIds: [...productById.keys()], branchId, toDate, mode: "posted" })) {
        const product = productById.get(lot.item_id)
        if (!product || (!lot.expiry_date && !lot.batch_no)) continue
        const key = `${lot.item_id}|${warehouse.id}|${lot.expiry_date || ""}|${lot.batch_no.toUpperCase()}`
        const current = merged.get(key)
        if (current) { current.quantity = round(current.quantity + lot.quantity); continue }
        const daysLeft = lot.expiry_date ? Math.round((Date.parse(lot.expiry_date) - end) / 86_400_000) : null
        merged.set(key, {
          product_id: lot.item_id, product_code: product.product_code, product_name: product.product_name,
          main_unit: product.main_unit || "", category: product.category || "", warehouse_name: warehouse.name,
          batch_no: lot.batch_no, expiry_date: lot.expiry_date, quantity: lot.quantity, days_left: daysLeft,
          status: daysLeft == null ? "none" : daysLeft < 0 ? "expired" : daysLeft <= NEAR_DAYS ? "near" : "valid",
        })
      }
    }
  }
  const rows = [...merged.values()].filter((row) => Math.abs(row.quantity) > EPSILON)
    .sort((a, b) => (a.expiry_date || "9999").localeCompare(b.expiry_date || "9999") || String(a.product_code).localeCompare(String(b.product_code)))
  return applyReportUnits(rows, { idField: "product_id", quantityFields: ["quantity"] })
}

export async function GET(request: NextRequest) {
  void ensureVoucherIndexes().catch(() => undefined)
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const params = request.nextUrl.searchParams
    const view = params.get("view") || "balance"
    if (view === "meta") {
      const denied = await reportAccessDenied(request, ["item-balances-report", "item-card-report", "expiry-balances-report"])
      if (denied) return denied
      const [meta, groups] = await Promise.all([
        inventoryReportMeta(Number((user as any).organization_id || 1)),
        sql`SELECT id, group_code code, group_name name FROM item_groups WHERE COALESCE(status,1)<>3 AND COALESCE(is_active,true) ORDER BY group_code`,
      ])
      // التقرير للأصناف المخزنية فقط (لا خدمات ولا أصول)
      return NextResponse.json({ ...meta, products: (meta.products as any[]).filter((row) => Number(row.type || 1) === 1), groups })
    }
    if (view !== "balance" && view !== "lots") return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 })
    const denied = await reportAccessDenied(request, [view === "lots" ? "expiry-balances-report" : "item-balances-report"])
    if (denied) return denied
    const toDate = reportDate(params.get("to_date"))
    const filters = await withGroups(inventoryFilters(params), reportIds(params.get("group_ids")))
    if (view === "lots") return NextResponse.json({ to_date: toDate, near_days: NEAR_DAYS, rows: filters ? await lotRows(toDate, filters) : [] })
    return NextResponse.json({ to_date: toDate, ...(filters ? await balanceRows(request, toDate, filters) : { show_cost: false, rows: [] }) })
  } catch (error) {
    console.error("Products overview report error:", error)
    return NextResponse.json({ error: "تعذر تحميل تقارير الأصناف" }, { status: 500 })
  }
}
