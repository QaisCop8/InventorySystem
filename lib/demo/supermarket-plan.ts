import { DEMO_CUSTOMERS, DEMO_PRODUCTS, DEMO_SUPPLIERS, VAT_PERCENT, type DemoProduct } from "./supermarket-data"

// خطة 30 يوماً من الحركات: حساب صرف بلا قاعدة بيانات، ونفس النتيجة دائماً لنفس تاريخ البداية، فإعادة أي دفعة
// بعد انقطاع تعطي السندات نفسها (المفتاح key يُحفظ في «رقم السند اليدوي» فلا يتكرر السند).
export const DEMO_DAYS = 30

export type PlannedLine = { product: DemoProduct; quantity: number; price: number; expiry: string | null }
export type PlannedVoucher =
  | { kind: "purchase"; key: string; date: string; supplier: number; lines: PlannedLine[] }
  | { kind: "sale"; key: string; date: string; customer: number | null; lines: PlannedLine[] }
  | { kind: "return"; key: string; date: string; lines: PlannedLine[] }
  | { kind: "receipt"; key: string; date: string; customer: number; amount: number }
  | { kind: "supplier_payment"; key: string; date: string; supplier: number; amount: number }
  | { kind: "capital"; key: string; date: string; amount: number }
  | { kind: "expense"; key: string; date: string; account: string; title: string; amount: number }

export function randomFrom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
export const netPrice = (price: number) => Math.round((price / (1 + VAT_PERCENT / 100)) * 10000) / 10000
const totalWithVat = (lines: PlannedLine[]) => money(lines.reduce((sum, line) => sum + line.quantity * line.price, 0) * (1 + VAT_PERCENT / 100))

/** كل سندات الفترة المنتهية بيوم الإنشاء (endDate)، مرتبة باليوم. */
export function buildSupermarketPlan(endDate: string): PlannedVoucher[][] {
  const random = randomFrom(20261230)
  const pick = (max: number) => Math.floor(random() * max)
  const start = addDays(endDate, -(DEMO_DAYS - 1))
  // دفعات كل صنف: تُباع الأقرب انتهاءً أولاً، والمنتهية لا تُباع — فلا تطلب الخطة كمية غير موجودة
  const lots = new Map<number, { quantity: number; expiry: string | null }[]>()
  const available = (product: DemoProduct, date: string) => (lots.get(product.index) || []).filter((lot) => !lot.expiry || lot.expiry > date).reduce((sum, lot) => sum + lot.quantity, 0)
  /** يخصم الكمية ويعيد سطراً لكل دفعة، بتاريخ صلاحيتها */
  const take = (product: DemoProduct, quantity: number, date: string): PlannedLine[] => {
    let left = quantity
    const lines: PlannedLine[] = []
    for (const lot of [...(lots.get(product.index) || [])].sort((a, b) => String(a.expiry || "9").localeCompare(String(b.expiry || "9")))) {
      if (lot.expiry && lot.expiry <= date) continue
      const used = Math.min(lot.quantity, left)
      if (!used) continue
      lot.quantity -= used
      left -= used
      const sameLot = lines.find((line) => line.expiry === lot.expiry)
      if (sameLot) sameLot.quantity += used
      else lines.push({ product, quantity: used, price: netPrice(product.price), expiry: lot.expiry })
      if (!left) break
    }
    return lines
  }
  const receivable = new Map<number, number>()
  const payable = new Map<number, number>()
  // الأصناف الرخيصة أكثر حركة
  const weights = DEMO_PRODUCTS.map((product) => (product.price <= 6 ? 5 : product.price <= 12 ? 3 : product.price <= 25 ? 2 : 1))
  const weightTotal = weights.reduce((sum, value) => sum + value, 0)
  const pickProduct = () => {
    let target = random() * weightTotal
    for (let index = 0; index < weights.length; index += 1) { target -= weights[index]; if (target <= 0) return DEMO_PRODUCTS[index] }
    return DEMO_PRODUCTS[DEMO_PRODUCTS.length - 1]
  }

  const expenses: Record<number, [string, string, number]> = {
    2: ["5105000000", "إيجار المحل", 2200], 9: ["5104020100", "فاتورة كهرباء", 780], 11: ["5104020200", "فاتورة مياه", 260],
    14: ["5104030300", "اشتراك إنترنت", 120], 17: ["5110000000", "صيانة ثلاجة العرض", 450], 21: ["5116000000", "ضيافة", 95], 27: ["5101010000", "رواتب الموظفين", 3800],
  }

  const days: PlannedVoucher[][] = []
  for (let day = 0; day < DEMO_DAYS; day += 1) {
    const date = addDays(start, day)
    const vouchers: PlannedVoucher[] = []
    if (day === 0) vouchers.push({ kind: "capital", key: "DEMO-K1", date, amount: 30000 })

    DEMO_SUPPLIERS.forEach((supplier, supplierIndex) => {
      const products = DEMO_PRODUCTS.filter((product) => supplier.groups.includes(product.group))
      const fresh = products.some((product) => product.expiryDays > 0 && product.expiryDays <= 10)
      // أول يوم بضاعة افتتاحية، ثم توريد كل 3 أيام للطازج وكل 10 أيام لغيره
      if (day !== 0 && (day + supplierIndex) % (fresh ? 3 : 10) !== 0) return
      const lines: PlannedLine[] = []
      for (const product of products) {
        const shortLife = product.expiryDays > 0 && product.expiryDays <= 10
        const target = shortLife ? Math.max(product.pack, 12) : Math.max(product.pack * 2, 30)
        const have = available(product, addDays(date, shortLife ? 2 : 0))
        if (day !== 0 && have > target / 2) continue
        const quantity = Math.max(1, Math.ceil((target - have) / product.pack)) * product.pack
        const expiry = product.expiryDays ? addDays(date, product.expiryDays) : null
        lines.push({ product, quantity, price: product.cost, expiry })
        lots.set(product.index, [...(lots.get(product.index) || []), { quantity, expiry }])
      }
      if (!lines.length) return
      vouchers.push({ kind: "purchase", key: `DEMO-P${day + 1}-${supplierIndex + 1}`, date, supplier: supplierIndex, lines })
      payable.set(supplierIndex, money((payable.get(supplierIndex) || 0) + totalWithVat(lines)))
    })

    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
    const salesCount = 6 + pick(3) + (weekday === 4 || weekday === 5 ? 3 : 0)
    let firstSale: PlannedLine[] | null = null
    for (let sale = 0; sale < salesCount; sale += 1) {
      const used = new Set<number>()
      const lines: PlannedLine[] = []
      const customer = random() < 0.25 ? pick(DEMO_CUSTOMERS.length) : null
      // آخر ستة عملاء محلات ومؤسسات: كميات أكبر
      const business = customer !== null && customer >= DEMO_CUSTOMERS.length - 6
      const wanted = (business ? 8 : 4) + pick(9)
      for (let attempt = 0; attempt < wanted * 2 && lines.length < wanted; attempt += 1) {
        const product = pickProduct()
        if (used.has(product.index)) continue
        used.add(product.index)
        const quantity = Math.min((1 + pick(product.price <= 6 ? 5 : product.price <= 12 ? 3 : 2)) * (business ? 4 : 1), available(product, date))
        if (quantity <= 0) continue
        lines.push(...take(product, quantity, date))
      }
      if (!lines.length) continue
      if (customer !== null) receivable.set(customer, money((receivable.get(customer) || 0) + totalWithVat(lines)))
      else if (!firstSale) firstSale = lines
      vouchers.push({ kind: "sale", key: `DEMO-S${day + 1}-${sale + 1}`, date, customer, lines })
    }

    // مرتجع صغير كل 6 أيام من صنف بلا صلاحية بيع في اليوم نفسه
    if (day % 6 === 5 && firstSale) {
      const line = firstSale.find((item) => !item.product.expiryDays)
      if (line) {
        vouchers.push({ kind: "return", key: `DEMO-R${day + 1}`, date, lines: [{ ...line, quantity: 1 }] })
        lots.set(line.product.index, [...(lots.get(line.product.index) || []), { quantity: 1, expiry: null }])
      }
    }
    if (day >= 6 && day % 2 === 0) {
      const debtor = [...receivable.entries()].filter(([, balance]) => balance > 40).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
      if (debtor) {
        const amount = money(random() < 0.5 ? debtor[1] : Math.floor(debtor[1] / 2))
        receivable.set(debtor[0], money(debtor[1] - amount))
        vouchers.push({ kind: "receipt", key: `DEMO-C${day + 1}`, date, customer: debtor[0], amount })
      }
    }
    if (day >= 5 && day % 5 === 0) {
      const creditor = [...payable.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
      if (creditor && creditor[1] > 0) {
        const amount = Math.floor(creditor[1] * 0.3)
        payable.set(creditor[0], money(creditor[1] - amount))
        vouchers.push({ kind: "supplier_payment", key: `DEMO-V${day + 1}`, date, supplier: creditor[0], amount })
      }
    }
    const expense = expenses[day]
    if (expense) vouchers.push({ kind: "expense", key: `DEMO-E${day + 1}`, date, account: expense[0], title: expense[1], amount: expense[2] })
    days.push(vouchers)
  }
  return days
}
