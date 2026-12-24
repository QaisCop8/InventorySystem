import sql from "@/lib/database"
import { INCOMING_VCH_TYPES, OUTGOING_VCH_TYPES, TRANSFER_VCH_TYPE, compareExpiryForOutput, expiryNewestFirst, lotAvailable, lotBalances, normalizeExpiry } from "@/lib/stock-lots"

// ─────────────────────────────────────────────────────────────────────────────────────────────
// حماية دفعات الأصناف ذات الصلاحية/الرقم التشغيلي في كل الحركات (lib/stock-lots.ts هو الدفتر):
//   • allocateOutgoingLots: سطر خارج (مبيعات/نقطة بيع/مطعم/إرسالية/مرتجع مشتريات/إخراج/استعمال/
//     إرسالية داخلية) لصنف متتبَّع بلا دفعة → يُوزَّع تلقائياً على الدفعات الأقرب انتهاءً أولاً (FEFO)
//     بدل حفظه بلا صلاحية (كان يُنشئ دفعة "بلا صلاحية" سالبة ويُبقي الدفعات الحقيقية ظاهرة بتقرير
//     الصلاحيات رغم بيعها).
//   • fillReturnLots: مرتجع مبيعات من فاتورة / مرتجع إرسالية برسم البيع → نفس دفعات السطر الأصلي.
//   • validateIncomingLots: فاتورة/إرسالية مشتريات تُدخل دفعة جديدة → الصلاحية/الرقم التشغيلي إجباريان.
//   • validateLotAvailability: الدفعة المختارة لسطر خارج لا تتجاوز متاحها.
//   • validateLotRemoval: تعديل/إلغاء/حذف سند أدخل دفعة (أو إرسالية داخلية أدخلتها للمستودع المستلم)
//     استُهلكت لاحقاً → يُرفض بدل ترك الدفعة سالبة.
// ─────────────────────────────────────────────────────────────────────────────────────────────

type Tracked = { hasExpiry: boolean; hasBatch: boolean; name: string }
type UnitRow = { product_id: number; unit_id: number; unit_name: string; to_main_qnty: number }

const EPS = 1e-9
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

const productOf = (item: any) => Number(item?.product_id ?? item?.item_id) || 0
const qntyOf = (item: any) => Number(item?.qnty ?? item?.quantity ?? 0) || 0
const bonusOf = (item: any) => Number(item?.bonus ?? item?.bonus_quantity ?? 0) || 0
const batchOf = (item: any) => String(item?.batch_number ?? item?.batch_no ?? "").trim()
const expiryOf = (item: any) => normalizeExpiry(item?.expiry_date)
const hasLot = (item: any) => Boolean(expiryOf(item) || batchOf(item))
const fromDelivery = (vchType: number, item: any) => (vchType === 12 || vchType === 17) && Number(item?.delivery_item_id) > 0
const storeOf = (item: any, fallback?: number | null) => Number(item?.warehouse_id ?? item?.store_id ?? fallback) || 0
const labelOf = (item: any, tracked?: Tracked) => String(item?.product_name || item?.item_name || tracked?.name || item?.product_code || "")
const lotText = (expiry: string | null, batch: string) => `${batch ? ` - دفعة ${batch}` : ""}${expiry ? ` - صلاحية ${expiry}` : ""}`

/** الأصناف المخزنية المتتبَّعة بصلاحية أو رقم تشغيلي من بين أسطر السند. */
async function trackedProducts(items: any[]) {
  const ids = [...new Set(items.map(productOf).filter((id) => id > 0))]
  const map = new Map<number, Tracked>()
  if (!ids.length) return map
  const rows = (await sql`
    SELECT id, product_name, COALESCE(has_expiry_date, false) AS has_expiry, COALESCE(has_batch_number, false) AS has_batch
    FROM products WHERE id = ANY(${ids}::int[]) AND COALESCE(type, 1) = 1
      AND (COALESCE(has_expiry_date, false) OR COALESCE(has_batch_number, false))
  `) as any[]
  for (const row of rows) map.set(Number(row.id), { hasExpiry: Boolean(row.has_expiry), hasBatch: Boolean(row.has_batch), name: String(row.product_name || "") })
  return map
}

async function unitFactors(productIds: number[]) {
  const rows = productIds.length
    ? ((await sql`
        SELECT pu.product_id, pu.unit_id, u.unit_name, pu.to_main_qnty
        FROM product_units pu LEFT JOIN units u ON u.id = pu.unit_id
        WHERE pu.product_id = ANY(${productIds}::int[])
      `) as UnitRow[])
    : []
  return (item: any) => {
    const productId = productOf(item)
    const unitId = Number(item?.unit_id ?? item?.unitId) || 0
    const unitName = String(item?.unit || item?.unit_name || "").trim()
    const unit = rows.find((row) => Number(row.product_id) === productId && (unitId ? Number(row.unit_id) === unitId : String(row.unit_name || "").trim() === unitName))
    return Number(unit?.to_main_qnty) || 1
  }
}

type Allocation = { mainQty: number; expiry: string | null; batch: string }

const QTY_KEYS = ["qnty", "quantity", "count", "received_quantity"]
const MONEY_KEYS = ["campaign_discount", "campaign_discount_amount", "vat_amount", "total_price", "line_amount", "total", "amount", "net_amount"]

/** يقسم سطراً على دفعات: الكمية أولاً ثم البونص، والمبالغ بنسبة الكمية. الباقي بلا دفعة يبقى سطراً واحداً. */
function splitLine(item: any, allocations: Allocation[], factor: number): any[] {
  const qnty = qntyOf(item)
  const bonus = bonusOf(item)
  const total = qnty + bonus
  const pieces: { qnty: number; bonus: number; expiry: string | null; batch: string; lot: boolean }[] = []
  let qntyLeft = qnty
  let bonusLeft = bonus
  for (const allocation of allocations) {
    let take = round(allocation.mainQty / factor, 6)
    if (take <= EPS) continue
    const fromQnty = Math.min(take, qntyLeft)
    qntyLeft = round(qntyLeft - fromQnty, 6)
    take = round(take - fromQnty, 6)
    const fromBonus = Math.min(take, bonusLeft)
    bonusLeft = round(bonusLeft - fromBonus, 6)
    if (fromQnty + fromBonus > EPS) pieces.push({ qnty: fromQnty, bonus: fromBonus, expiry: allocation.expiry, batch: allocation.batch, lot: true })
  }
  if (qntyLeft + bonusLeft > EPS) pieces.push({ qnty: qntyLeft, bonus: bonusLeft, expiry: expiryOf(item), batch: batchOf(item), lot: false })
  if (!pieces.length || total <= EPS) return [item]
  if (pieces.length === 1 && !pieces[0].lot) return [item]

  const lines = pieces.map((piece) => {
    const line: any = { ...item }
    const qtyShare = qnty > EPS ? piece.qnty / qnty : 0
    for (const key of QTY_KEYS) {
      if (line[key] == null || line[key] === "" || !Number.isFinite(Number(line[key]))) continue
      line[key] = key === "qnty" || key === "quantity" ? piece.qnty : round(Number(item[key]) * ((piece.qnty + piece.bonus) / total), 6)
    }
    if (item.bonus != null) line.bonus = piece.bonus
    if (item.bonus_quantity != null) line.bonus_quantity = piece.bonus
    for (const key of MONEY_KEYS) {
      if (line[key] == null || line[key] === "" || !Number.isFinite(Number(line[key]))) continue
      line[key] = round(Number(item[key]) * qtyShare, 2)
    }
    if (piece.lot) {
      line.expiry_date = piece.expiry
      line.batch_no = piece.batch || null
      line.batch_number = piece.batch || ""
    }
    return line
  })
  // فرق التقريب في المبالغ على آخر سطر له كمية
  const last = [...lines].reverse().find((line) => qntyOf(line) > EPS) || lines[lines.length - 1]
  for (const key of MONEY_KEYS) {
    if (item[key] == null || item[key] === "" || !Number.isFinite(Number(item[key]))) continue
    const sum = lines.reduce((acc, line) => acc + Number(line[key] || 0), 0)
    last[key] = round(Number(last[key] || 0) + Number(item[key]) - sum, 2)
  }
  return lines
}

const isOutgoing = (vchType: number) => OUTGOING_VCH_TYPES.includes(vchType) || vchType === TRANSFER_VCH_TYPE

/**
 * سطور خارجة لأصناف متتبَّعة بلا دفعة → توزيع تلقائي على الدفعات الأقرب انتهاءً (FEFO) من رصيد المستودع
 * (المحفوظ والمرحّل، باستثناء السند نفسه عند التعديل). ما يزيد عن الدفعات المتوفرة يبقى بلا دفعة.
 * fallbackStoreId: مستودع السطر إن لم يحمله (الإرسالية الداخلية: "من مستودع").
 */
export async function allocateOutgoingLots<T = any>(vchType: number, items: T[], options: { voucherId?: number | null; fallbackStoreId?: number | null } = {}): Promise<T[]> {
  const type = Number(vchType)
  if (!isOutgoing(type) || !Array.isArray(items) || !items.length) return items
  const tracked = await trackedProducts(items)
  if (!tracked.size) return items
  // keep_without_lot: تسوية جرد لرصيد "بلا دفعة" (app/api/stock-counts) — تبقى بلا دفعة عمداً
  const needs = (item: any) => tracked.has(productOf(item)) && qntyOf(item) + bonusOf(item) > EPS && !fromDelivery(type, item) && !hasLot(item) && !item?.keep_without_lot
  // الإرسالية الداخلية تُصرف دوماً من "من مستودع"
  const storeFor = (item: any) => (type === TRANSFER_VCH_TYPE ? Number(options.fallbackStoreId) || storeOf(item) : storeOf(item, options.fallbackStoreId))
  const pending = items.filter((item) => needs(item) && storeFor(item) > 0)
  if (!pending.length) return items

  const factorOf = await unitFactors([...tracked.keys()])
  // رصيد الدفعات لكل مستودع، ناقص ما حجزته أسطر أخرى بدفعة صريحة في نفس السند
  const remaining = new Map<string, Allocation[]>()
  const stores = [...new Set(pending.map(storeFor))]
  for (const storeId of stores) {
    const productIds = [...new Set(pending.filter((item) => storeFor(item) === storeId).map(productOf))]
    const lots = await lotBalances({ warehouseId: storeId, productIds, excludeVoucherId: Number(options.voucherId) || null, mode: "active" })
    const merged = new Map<string, Allocation & { productId: number }>()
    for (const lot of lots) {
      if (!lot.expiry_date && !String(lot.batch_no || "").trim()) continue
      const key = `${lot.item_id}|${lot.expiry_date || ""}|${String(lot.batch_no || "").trim().toUpperCase()}`
      const current = merged.get(key)
      if (current) current.mainQty += lot.quantity
      else merged.set(key, { productId: lot.item_id, mainQty: lot.quantity, expiry: lot.expiry_date, batch: String(lot.batch_no || "").trim() })
    }
    for (const lot of merged.values()) {
      for (const item of items as any[]) {
        if (productOf(item) !== lot.productId || storeFor(item) !== storeId || !hasLot(item) || fromDelivery(type, item)) continue
        if (expiryOf(item) === lot.expiry && batchOf(item).toUpperCase() === lot.batch.toUpperCase()) lot.mainQty -= (qntyOf(item) + bonusOf(item)) * factorOf(item)
      }
      if (lot.mainQty <= EPS) continue
      const key = `${lot.productId}|${storeId}`
      remaining.set(key, [...(remaining.get(key) || []), { mainQty: lot.mainQty, expiry: lot.expiry, batch: lot.batch }])
    }
  }
  const byExpiry = compareExpiryForOutput(await expiryNewestFirst())
  for (const list of remaining.values()) list.sort((a, b) => byExpiry(a.expiry, b.expiry) || a.batch.localeCompare(b.batch))

  const result: T[] = []
  for (const item of items as any[]) {
    if (!pending.includes(item)) {
      result.push(item)
      continue
    }
    const lots = remaining.get(`${productOf(item)}|${storeFor(item)}`) || []
    const factor = factorOf(item)
    let need = (qntyOf(item) + bonusOf(item)) * factor
    const allocations: Allocation[] = []
    // سطر له أرقام تسلسلية لا يُقسم (الأرقام مربوطة بالسطر) — يأخذ دفعة واحدة تكفيه فقط
    const hasSerials = (Array.isArray(item.serials) && item.serials.length > 0) || (Array.isArray(item.serial_numbers) && item.serial_numbers.length > 0)
    if (hasSerials) {
      const lot = lots.find((candidate) => candidate.mainQty + EPS >= need)
      if (lot) {
        lot.mainQty -= need
        allocations.push({ mainQty: need, expiry: lot.expiry, batch: lot.batch })
      }
    } else {
      for (const lot of lots) {
        if (need <= EPS) break
        const take = Math.min(lot.mainQty, need)
        if (take <= EPS) continue
        lot.mainQty -= take
        need -= take
        allocations.push({ mainQty: take, expiry: lot.expiry, batch: lot.batch })
      }
    }
    result.push(...(allocations.length ? splitLine(item, allocations, factor) : [item]))
  }
  return result
}

/**
 * مرتجع مبيعات من فاتورة (return_sales_invoice_id) أو مرتجع إرسالية برسم البيع (delivery_item_id) لصنف متتبَّع
 * بلا دفعة → يعود بنفس دفعات السطر الأصلي (بترتيبها وبحدود كمياتها).
 */
export async function fillReturnLots<T = any>(vchType: number, items: T[]): Promise<T[]> {
  const type = Number(vchType)
  if (![15, 16].includes(type) || !Array.isArray(items) || !items.length) return items
  const tracked = await trackedProducts(items)
  if (!tracked.size) return items
  const pending = (items as any[]).filter((item) => tracked.has(productOf(item)) && !hasLot(item) && qntyOf(item) + bonusOf(item) > EPS
    && (Number(item.return_sales_invoice_id) > 0 || (type === 15 && Number(item.delivery_item_id) > 0)))
  if (!pending.length) return items
  const factorOf = await unitFactors([...tracked.keys()])
  const invoiceIds = [...new Set(pending.map((item) => Number(item.return_sales_invoice_id) || 0).filter((id) => id > 0))]
  const deliveryLineIds = [...new Set(pending.map((item) => Number(item.delivery_item_id) || 0).filter((id) => id > 0))]
  const sourceLines = (await sql`
    SELECT vi.id, vi.voucher_id, vi.item_id, vi.unit_id, vi.qnty, vi.bonus, vi.expiry_date::text AS expiry_date, vi.batch_no
    FROM voucher_items_tbl vi
    WHERE vi.voucher_id = ANY(${invoiceIds}::int[]) OR vi.id = ANY(${deliveryLineIds}::int[])
    ORDER BY vi.id
  `) as any[]
  const result: T[] = []
  for (const item of items as any[]) {
    if (!pending.includes(item)) {
      result.push(item)
      continue
    }
    const deliveryLineId = Number(item.delivery_item_id) || 0
    const invoiceId = Number(item.return_sales_invoice_id) || 0
    const candidates = sourceLines.filter((line) => Number(line.item_id) === productOf(item) && hasLot(line)
      && (type === 15 && deliveryLineId ? Number(line.id) === deliveryLineId : Number(line.voucher_id) === invoiceId))
    let need = (qntyOf(item) + bonusOf(item)) * factorOf(item)
    const allocations: Allocation[] = []
    for (const line of candidates) {
      if (need <= EPS) break
      const lineMain = (Number(line.qnty || 0) + Number(line.bonus || 0)) * factorOf(line)
      const take = Math.min(lineMain, need)
      if (take <= EPS) continue
      need -= take
      allocations.push({ mainQty: take, expiry: expiryOf(line), batch: batchOf(line) })
    }
    result.push(...(allocations.length ? splitLine(item, allocations, factorOf(item)) : [item]))
  }
  return result
}

/** فاتورة/إرسالية مشتريات: الصلاحية والرقم التشغيلي إجباريان لصنف متتبَّع (سطر من إرسالية مستثنى). */
export async function validateIncomingLots(vchType: number, items: any[]): Promise<string | null> {
  const type = Number(vchType)
  if (![17, 18].includes(type)) return null
  const tracked = await trackedProducts(items)
  for (const item of items) {
    const flags = tracked.get(productOf(item))
    if (!flags || fromDelivery(type, item) || qntyOf(item) + bonusOf(item) <= EPS) continue
    const label = labelOf(item, flags)
    const expiry = expiryOf(item)
    if (flags.hasExpiry && !expiry) return `يجب إدخال تاريخ الصلاحية للصنف: ${label}`
    if (flags.hasBatch && !batchOf(item)) return `يجب إدخال الرقم التشغيلي للصنف: ${label}`
    if (flags.hasExpiry && expiry && expiry < "2020-01-01") return `يرجى التأكد من تاريخ الصلاحية للصنف - ${label}`
  }
  return null
}

/**
 * سطر خارج بدفعة صريحة: الكمية لا تتجاوز متاح الدفعة (المحفوظ والمرحّل، دون السند نفسه). تعديل سند قديم
 * لا يُرفض إن لم يطلب من الدفعة أكثر مما كان يأخذه أصلاً (دفعات سالبة من قبل).
 */
export async function validateLotAvailability(vchType: number, items: any[], options: { voucherId?: number | null; fallbackStoreId?: number | null } = {}): Promise<string | null> {
  const type = Number(vchType)
  if (!isOutgoing(type)) return null
  const tracked = await trackedProducts(items)
  if (!tracked.size) return null
  const storeFor = (item: any) => (type === TRANSFER_VCH_TYPE ? Number(options.fallbackStoreId) || storeOf(item) : storeOf(item, options.fallbackStoreId))
  const lines = items.filter((item) => tracked.has(productOf(item)) && hasLot(item) && !fromDelivery(type, item) && storeFor(item) > 0)
  if (!lines.length) return null
  const factorOf = await unitFactors([...tracked.keys()])
  const keyOf = (productId: number, storeId: number, expiry: string | null, batch: string) => `${productId}|${storeId}|${expiry || ""}|${batch.toUpperCase()}`
  const groups = new Map<string, { productId: number; storeId: number; expiry: string | null; batch: string; need: number; label: string }>()
  for (const item of lines) {
    const key = keyOf(productOf(item), storeFor(item), expiryOf(item), batchOf(item))
    const need = (qntyOf(item) + bonusOf(item)) * factorOf(item)
    const current = groups.get(key)
    if (current) current.need += need
    else groups.set(key, { productId: productOf(item), storeId: storeFor(item), expiry: expiryOf(item), batch: batchOf(item), need, label: labelOf(item, tracked.get(productOf(item))) })
  }
  const old = new Map<string, number>()
  const voucherId = Number(options.voucherId) || 0
  if (voucherId) {
    const header = ((await sql`SELECT vch_type, status, from_store_id FROM voucher_header_tbl WHERE id = ${voucherId}`) as any[])[0]
    if (header && Number(header.status) !== 3 && isOutgoing(Number(header.vch_type))) {
      const savedLines = (await sql`SELECT * FROM voucher_items_tbl WHERE voucher_id = ${voucherId}`) as any[]
      const savedFactor = await unitFactors([...new Set(savedLines.map(productOf))])
      for (const line of savedLines) {
        const storeId = Number(header.vch_type) === TRANSFER_VCH_TYPE ? Number(header.from_store_id) || storeOf(line) : storeOf(line, header.from_store_id)
        const key = keyOf(productOf(line), storeId, expiryOf(line), batchOf(line))
        old.set(key, (old.get(key) || 0) + (qntyOf(line) + bonusOf(line)) * savedFactor(line))
      }
    }
  }
  for (const [key, group] of groups) {
    const available = await lotAvailable({ productId: group.productId, warehouseId: group.storeId, batchNo: group.batch, expiryDate: group.expiry, excludeVoucherId: voucherId || null })
    if (group.need > available + 1e-6 && group.need > (old.get(key) || 0) + 1e-6) {
      return `الكمية المطلوبة أكبر من الكمية المتاحة للصنف ${group.label}${lotText(group.expiry, group.batch)} (المتاح ${round(Math.max(available, 0), 3)})`
    }
  }
  return null
}

/**
 * إزالة/تعديل أثر سند أدخل دفعات (فاتورة/إرسالية مشتريات، مرتجع مبيعات/إرسالية، سند إدخال، والمستودع
 * المستلم في الإرسالية الداخلية): يُرفض إن صارت دفعة مستهلكة لاحقاً سالبة وكان التغيير يُنقص منها.
 * newItems = الأسطر بعد التعديل ([] للحذف/الإلغاء)؛ newToStoreId للإرسالية الداخلية بعد التعديل.
 */
export async function validateLotRemoval(voucherId: number, newItems: any[] = [], newToStoreId?: number | null): Promise<string | null> {
  const header = ((await sql`SELECT vch_type, status, to_store_id FROM voucher_header_tbl WHERE id = ${voucherId}`) as any[])[0]
  if (!header || Number(header.status) === 3) return null
  const type = Number(header.vch_type)
  const transfer = type === TRANSFER_VCH_TYPE
  if (!transfer && !INCOMING_VCH_TYPES.includes(type)) return null
  const savedLines = ((await sql`SELECT * FROM voucher_items_tbl WHERE voucher_id = ${voucherId}`) as any[]).filter((line) => !fromDelivery(type, line))
  const tracked = await trackedProducts([...savedLines, ...newItems])
  const relevant = savedLines.filter((line) => tracked.has(productOf(line)) && hasLot(line))
  if (!relevant.length) return null
  const factorOf = await unitFactors([...tracked.keys()])
  const keyOf = (productId: number, storeId: number, expiry: string | null, batch: string) => `${productId}|${storeId}|${expiry || ""}|${batch.toUpperCase()}`
  const oldStore = (line: any) => (transfer ? Number(header.to_store_id) || 0 : storeOf(line, header.to_store_id))
  const newStore = (item: any) => (transfer ? Number(newToStoreId ?? header.to_store_id) || 0 : storeOf(item, header.to_store_id))
  const oldQty = new Map<string, { qty: number; productId: number; storeId: number; expiry: string | null; batch: string; label: string }>()
  for (const line of relevant) {
    const storeId = oldStore(line)
    if (!storeId) continue
    const key = keyOf(productOf(line), storeId, expiryOf(line), batchOf(line))
    const current = oldQty.get(key)
    const qty = (qntyOf(line) + bonusOf(line)) * factorOf(line)
    if (current) current.qty += qty
    else oldQty.set(key, { qty, productId: productOf(line), storeId, expiry: expiryOf(line), batch: batchOf(line), label: labelOf(line, tracked.get(productOf(line))) })
  }
  const newQty = new Map<string, number>()
  for (const item of newItems) {
    if (!tracked.has(productOf(item)) || fromDelivery(type, item)) continue
    const key = keyOf(productOf(item), newStore(item), expiryOf(item), batchOf(item))
    newQty.set(key, (newQty.get(key) || 0) + (qntyOf(item) + bonusOf(item)) * factorOf(item))
  }
  for (const [key, group] of oldQty) {
    const next = newQty.get(key) || 0
    if (next + 1e-6 >= group.qty) continue
    const available = await lotAvailable({ productId: group.productId, warehouseId: group.storeId, batchNo: group.batch, expiryDate: group.expiry, excludeVoucherId: voucherId })
    if (available + next < -1e-6) {
      return newItems.length
        ? `تعديل السند تسبب بوجود كميات سالبة للصنف ${group.label}${lotText(group.expiry, group.batch)}`
        : `لا يمكن حذف/إلغاء السند: كمية الصنف ${group.label}${lotText(group.expiry, group.batch)} مُستهلَكة بالفعل في سند آخر`
    }
  }
  return null
}
