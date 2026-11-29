import type { NextRequest } from "next/server"
import sql from "@/lib/database"
import { cancelProduction, postProduction, productionProductsInfo, saveProduction } from "@/lib/production-vouchers"
import { STOCK_IN_VCH_TYPE, STOCK_OUT_VCH_TYPE } from "@/app/api/stock-vouchers/_lib"
import { transactionFamilyForVoucherType, withSystemTransactionPermission } from "@/lib/transaction-permissions"

// سند انتاج تلقائي عند دفع فاتورة المطعم (2026-11-29، خيار الموقع «عمل سند انتاج تلقائيا عند حفظ الفاتورة»):
// كل صنف مباع له «مكونات تصنيع» يُنتَج بكميته المباعة (بالوحدة الرئيسية) في مستودع الموقع: المواد الخام = كمية الوصفة × الكمية
// (مع نسبة الهدر)، والتكاليف المعيارية للوصفة (أجور/تشغيل/تغليف) تُضاف. السند يُحفظ ويُعتمد فوراً (سند اخراج الخام + سند ادخال
// المنتَج)، وكلفة المنتَج تُحتسب تلقائياً من متوسط كلفة الخام. يُستدعى داخل معاملة الدفع قبل إنشاء الفاتورة.
// الأصناف غير المدعومة في سند الانتاج (متغيرات/أرقام تسلسلية/صلاحية أو دفعة على المنتَج) تُتخطّى.

type SaleLine = { productId: number; unitId: number | null; quantity: number }

const round6 = (value: number) => Math.round(value * 1e6) / 1e6

export async function autoProduceForSale(request: NextRequest, input: { userId: string; branchId: number; warehouseId: number; date: string; lines: SaleLine[]; note: string }) {
  const lines = input.lines.filter((line) => line.productId > 0 && line.quantity > 0)
  if (!lines.length || !(input.warehouseId > 0)) return null
  const infos = await productionProductsInfo(lines.map((line) => line.productId), input.date)
  const eligible = new Map(infos
    .filter((info) => info.components.length > 0 && !info.product.unsupported && !info.product.has_expiry && !info.product.has_batch && info.components.every((component) => !component.product.unsupported))
    .map((info) => [info.product.id, info]))
  if (!eligible.size) return null

  // الكمية المباعة بوحدة السطر ⇐ الوحدة الرئيسية (الوصفة معرّفة لكل وحدة رئيسية منتَجة)
  const factorRows = (await sql`
    SELECT product_id, unit_id, to_main_qnty FROM product_units WHERE product_id = ANY(${[...eligible.keys()]}::int[])`) as any[]
  const factorOf = (productId: number, unitId: number | null) => {
    const main = eligible.get(productId)?.product.unit_id ?? null
    if (!unitId || unitId === main) return 1
    const row = factorRows.find((entry) => Number(entry.product_id) === productId && Number(entry.unit_id) === unitId)
    return Number(row?.to_main_qnty) > 0 ? Number(row.to_main_qnty) : 1
  }
  const quantities = new Map<number, number>()
  for (const line of lines) {
    if (!eligible.has(line.productId)) continue
    quantities.set(line.productId, round6((quantities.get(line.productId) || 0) + line.quantity * factorOf(line.productId, line.unitId)))
  }

  const produced: any[] = []
  const raw: any[] = []
  const costs: any[] = []
  for (const [productId, quantity] of quantities) {
    const info = eligible.get(productId)!
    const index = produced.length
    produced.push({ item_id: productId, quantity, price: 0 })
    for (const component of info.components) {
      raw.push({ item_id: component.product.id, quantity: round6(component.per_unit * quantity), price: component.product.price, source_line: index, standard_quantity: round6(component.base_per_unit * quantity) })
    }
    const recipe = info.recipe
    if (recipe) {
      for (const [type, perUnit] of [["labor", recipe.labor_cost], ["overhead", recipe.overhead_cost], ["packaging", recipe.packaging_cost]] as const) {
        const amount = round6(Number(perUnit || 0) * quantity)
        if (amount > 0) costs.push({ cost_type: type, description: info.product.product_name, amount, source_line: index })
      }
    }
  }
  if (!produced.length) return null

  // المستخدم (كاشير المطعم) قد لا يملك صلاحية سندات الادخال/الاخراج — السندان يولّدهما الخادم نيابةً عن الفاتورة
  return withSystemTransactionPermission([transactionFamilyForVoucherType(STOCK_IN_VCH_TYPE), transactionFamilyForVoucherType(STOCK_OUT_VCH_TYPE)], async () => {
    const id = await saveProduction(request, {
      vch_date: input.date, finished_store_id: input.warehouseId, raw_store_id: input.warehouseId, note: input.note,
      produced, raw, costs, auto_cost: true,
    }, input.userId, input.branchId, null, { anyBook: true })
    await postProduction(request, id, input.userId)
    const row = ((await sql`SELECT code FROM production_vouchers_tbl WHERE id = ${id}`) as any[])[0]
    return { id, code: String(row?.code || "") }
  })
}

/** يربط سند الانتاج التلقائي بفاتورة المطعم التي ولّدته (لإلغائه مع الفاتورة) */
export async function linkAutoProductionToSale(productionId: number, saleVoucherId: number) {
  if (productionId > 0 && saleVoucherId > 0) await sql`UPDATE production_vouchers_tbl SET sale_voucher_id = ${saleVoucherId} WHERE id = ${productionId}`
}

/** إلغاء فاتورة مبيعات: سندات الانتاج التلقائي المرتبطة بها تُلغى معها (داخل نفس المعاملة — فشلها يمنع إلغاء الفاتورة).
 *  يُستدعى بعد عكس حركة مخزون الفاتورة، فيعود المنتَج للمستودع قبل إلغاء سند ادخاله. */
export async function cancelAutoProductionForSale(request: NextRequest, saleVoucherId: number) {
  const column = (await sql`
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'production_vouchers_tbl' AND column_name = 'sale_voucher_id' AND table_schema = ANY(current_schemas(false))
    LIMIT 1`) as any[]
  if (!column.length) return [] as string[]
  const rows = (await sql`SELECT id, code FROM production_vouchers_tbl WHERE sale_voucher_id = ${saleVoucherId} AND status <> 3 ORDER BY id FOR UPDATE`) as any[]
  if (!rows.length) return [] as string[]
  return withSystemTransactionPermission([transactionFamilyForVoucherType(STOCK_IN_VCH_TYPE), transactionFamilyForVoucherType(STOCK_OUT_VCH_TYPE)], async () => {
    for (const row of rows) {
      try {
        await cancelProduction(request, Number(row.id))
      } catch (error) {
        throw new Error(`تعذر إلغاء سند الانتاج التلقائي ${row.code}: ${error instanceof Error ? error.message : "خطأ غير معروف"}`)
      }
    }
    return rows.map((row) => String(row.code))
  })
}
