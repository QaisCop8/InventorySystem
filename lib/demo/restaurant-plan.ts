import type { DemoVoucher, VoucherLine } from "./common"
import { DISHES, RAW_ITEMS, RESTAURANT_CUSTOMERS, RESTAURANT_SUPPLIERS, VAT_PERCENT, type Dish } from "./restaurant-data"
import { addDays, DEMO_DAYS, money, netPrice, randomFrom } from "./supermarket-plan"

// خطة 30 يوماً للمطعم: المبيعات أولاً، ثم التحضير اليومي حسب ما بيع، ثم مشتريات تكفي التحضير — فلا يوم بلا مواد.
// حساب صرف بنتيجة ثابتة لنفس تاريخ البداية (مثل خطة السوبرماركت).
export const TABLE_COUNT = 12
export type PreparedDish = { dish: Dish; size: string | null; factor: number; quantity: number }
export type RestaurantDay = {
  date: string
  /** مشتريات ورأس المال قبل التحضير */
  before: DemoVoucher[]
  /** أطباق لها وصفة على بطاقة الصنف: سند انتاج واحد لليوم */
  produced: PreparedDish[]
  /** أطباق بأحجام (سند الانتاج لا يدعم صنفاً له خصائص): سند اخراج مواد + سند ادخال أطباق */
  sized: PreparedDish[]
  after: DemoVoucher[]
}

const DRINKS = ["عصائر ومشروبات ساخنة", "مشروبات باردة"]
const STARTERS = ["مقبلات وسلطات", "شوربات"]
const SPARE = 15 // أطباق جاهزة بأحجام تبقى لتجربة البيع بعد الإنشاء
const round3 = (value: number) => Math.round(value * 1000) / 1000

export function buildRestaurantPlan(endDate: string): RestaurantDay[] {
  const random = randomFrom(20261231)
  const pick = (max: number) => Math.floor(random() * max)
  const start = addDays(endDate, -(DEMO_DAYS - 1))
  const chooser = (dishes: Dish[]) => {
    const total = dishes.reduce((sum, dish) => sum + dish.popularity, 0)
    return () => {
      let target = random() * total
      return dishes.find((dish) => (target -= dish.popularity) <= 0) || dishes[dishes.length - 1]
    }
  }
  const starter = chooser(DISHES.filter((dish) => STARTERS.includes(dish.group)))
  const drink = chooser(DISHES.filter((dish) => DRINKS.includes(dish.group)))
  const dessert = chooser(DISHES.filter((dish) => dish.group === "حلويات"))
  const main = chooser(DISHES.filter((dish) => ![...DRINKS, ...STARTERS, "حلويات"].includes(dish.group)))

  const receivable = new Map<number, number>()
  const payable = new Map<number, number>()
  const expenses: Record<number, [string, string, number]> = {
    2: ["5105000000", "إيجار المطعم", 3200], 8: ["5104020100", "فاتورة كهرباء", 1150], 10: ["5104020200", "فاتورة مياه", 340], 13: ["5104030300", "اشتراك إنترنت", 120],
    16: ["5110000000", "صيانة الشواية", 380], 20: ["5108000000", "إعلان على مواقع التواصل", 300], 27: ["5101010000", "رواتب الموظفين", 7800],
  }

  const days: RestaurantDay[] = []
  for (let day = 0; day < DEMO_DAYS; day += 1) {
    const date = addDays(start, day)
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
    const after: DemoVoucher[] = []
    const cooked = new Map<string, PreparedDish>()
    const salesCount = 7 + pick(3) + (weekday === 4 || weekday === 5 ? 4 : 0)
    for (let sale = 0; sale < salesCount; sale += 1) {
      const guests = 1 + pick(5)
      const wanted: Dish[] = []
      for (let guest = 0; guest < guests; guest += 1) {
        wanted.push(main())
        if (random() < 0.75) wanted.push(drink())
        if (random() < 0.45) wanted.push(starter())
        if (random() < 0.2) wanted.push(dessert())
      }
      const lines = new Map<string, VoucherLine>()
      for (const dish of wanted) {
        const size = dish.sizes.length ? dish.sizes[pick(dish.sizes.length)] : null
        const key = `${dish.code}:${size?.name || ""}`
        const line = lines.get(key)
        if (line) line.quantity += 1
        else lines.set(key, { product: dish, quantity: 1, price: netPrice(size?.price ?? dish.price), expiry: null, ...(size ? { attributes: { الحجم: size.name } } : {}) })
        const made = cooked.get(key)
        if (made) made.quantity += 1
        else cooked.set(key, { dish, size: size?.name || null, factor: size?.factor ?? 1, quantity: 1 })
      }
      const customer = random() < 0.12 ? pick(RESTAURANT_CUSTOMERS.length) : null
      const saleLines = [...lines.values()]
      if (customer !== null) receivable.set(customer, money((receivable.get(customer) || 0) + money(saleLines.reduce((sum, line) => sum + line.quantity * line.price, 0) * (1 + VAT_PERCENT / 100))))
      after.push({ kind: "sale", key: `DEMO-S${day + 1}-${sale + 1}`, date, customer, lines: saleLines, note: random() < 0.3 ? "سفري" : `طاولة ${1 + pick(TABLE_COUNT)}` })
    }
    if (day >= 5 && day % 3 === 0) {
      const debtor = [...receivable.entries()].filter(([, balance]) => balance > 40).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
      if (debtor) {
        const amount = money(random() < 0.6 ? debtor[1] : Math.floor(debtor[1] / 2))
        receivable.set(debtor[0], money(debtor[1] - amount))
        after.push({ kind: "receipt", key: `DEMO-C${day + 1}`, date, customer: debtor[0], amount })
      }
    }
    if (day === DEMO_DAYS - 1) for (const dish of DISHES) if (dish.sizes.length) {
      const size = dish.sizes.find((entry) => entry.price === dish.price)!
      const key = `${dish.code}:${size.name}`
      cooked.set(key, { dish, size: size.name, factor: size.factor, quantity: (cooked.get(key)?.quantity || 0) + SPARE })
    }
    const made = [...cooked.values()].filter(({ dish }) => dish.recipe.length)
    days.push({ date, before: [], after, produced: made.filter(({ size }) => !size), sized: made.filter(({ size }) => size) })
    const expense = expenses[day]
    if (expense) after.push({ kind: "expense", key: `DEMO-E${day + 1}`, date, account: expense[0], title: expense[1], amount: expense[2] })
  }

  // ما يحتاجه كل يوم من كل مادة وكل مشروب جاهز
  const goods = [
    ...RAW_ITEMS.map((item) => ({ ...item, uses: days.map((day) => [...day.produced, ...day.sized].reduce((sum, { dish, factor, quantity }) => sum + quantity * factor * (dish.recipe.find((line) => line.item.code === item.code)?.quantity || 0), 0)) })),
    ...DISHES.filter((dish) => dish.supplier !== null).map((dish) => ({
      code: dish.code, name: dish.name, unit: "حبة", cost: dish.cost, supplier: dish.supplier!, pack: 24,
      uses: days.map((day) => day.after.reduce((sum, voucher) => sum + (voucher.kind === "sale" ? voucher.lines.filter((line) => line.product.code === dish.code).reduce((total, line) => total + line.quantity, 0) : 0), 0)),
    })),
  ]
  const stock = new Map<string, number>()
  // اللحوم والخضار والألبان كل يومين، والمؤونة والمشروبات كل 5 أيام
  const every = [2, 2, 5, 2, 5]
  for (let day = 0; day < DEMO_DAYS; day += 1) {
    const { date, before, after } = days[day]
    if (day === 0) before.push({ kind: "capital", key: "DEMO-K1", date, amount: 40000 })
    RESTAURANT_SUPPLIERS.forEach((_, supplier) => {
      if (day % every[supplier] !== 0 && day !== DEMO_DAYS - 1) return
      const lines: VoucherLine[] = []
      for (const item of goods.filter((entry) => entry.supplier === supplier)) {
        const average = item.uses.reduce((sum, value) => sum + value, 0) / DEMO_DAYS
        const need = item.uses.slice(day, day + every[supplier]).reduce((sum, value) => sum + value, 0) + average * (day === DEMO_DAYS - 1 ? 4 : 1)
        const missing = need - (stock.get(item.code) || 0)
        if (missing <= 0) continue
        const quantity = Math.ceil(missing / item.pack) * item.pack
        stock.set(item.code, (stock.get(item.code) || 0) + quantity)
        lines.push({ product: item, quantity, price: item.cost, expiry: null })
      }
      if (!lines.length) return
      before.push({ kind: "purchase", key: `DEMO-P${day + 1}-${supplier + 1}`, date, supplier, lines })
      payable.set(supplier, money((payable.get(supplier) || 0) + money(lines.reduce((sum, line) => sum + line.quantity * line.price, 0) * (1 + VAT_PERCENT / 100))))
    })
    for (const item of goods) stock.set(item.code, (stock.get(item.code) || 0) - item.uses[day])
    if (day >= 4 && day % 4 === 0) {
      const creditor = [...payable.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
      const amount = Math.floor((creditor?.[1] || 0) * 0.6)
      if (amount > 0) {
        payable.set(creditor[0], money(creditor[1] - amount))
        after.push({ kind: "supplier_payment", key: `DEMO-V${day + 1}`, date, supplier: creditor[0], amount })
      }
    }
  }
  return days
}

/** مجموع المواد المستهلكة في تحضير أطباق */
export function ingredientsOf(prepared: PreparedDish[]) {
  const totals = new Map<string, { item: Dish["recipe"][number]["item"]; quantity: number }>()
  for (const { dish, factor, quantity } of prepared) for (const line of dish.recipe) {
    const total = totals.get(line.item.code) || { item: line.item, quantity: 0 }
    total.quantity += line.quantity * factor * quantity
    totals.set(line.item.code, total)
  }
  return [...totals.values()].map(({ item, quantity }) => ({ item, quantity: round3(quantity) })).filter(({ quantity }) => quantity > 0)
}
