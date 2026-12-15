// احتساب التعرفة وتسميات القراءات — دوال صافية بلا قاعدة بيانات تُستعمل في الخادم وفي المتصفح (معاينة الفاتورة).

export type TierMode = "block" | "slab"
export const TIER_MODE_LABEL: Record<TierMode, string> = {
  block: "تصاعدي: كل شريحة على كميتها",
  slab: "شريحة واحدة: كامل الاستهلاك بسعر الشريحة التي وصلها",
}
export type ChargeKind = "fixed" | "per_unit" | "percent"
export const CHARGE_KIND_LABEL: Record<ChargeKind, string> = { fixed: "مبلغ ثابت", per_unit: "لكل وحدة استهلاك", percent: "نسبة من قيمة الاستهلاك" }

export type TariffTier = { from_qty: number; to_qty: number | null; price: number }
export type TariffCharge = { name: string; kind: ChargeKind; amount: number }
export type TariffVersion = {
  id?: number; tariff_id?: number; effective_from: string; tier_mode: TierMode; fixed_charge: number; min_charge: number; flat_amount: number
  notes?: string | null; tiers: TariffTier[]; charges: TariffCharge[]
}
export type ChargeLine = { kind: "tier" | "fixed" | "minimum" | "flat" | "charge"; label: string; qty: number; price: number; amount: number; from?: number; to?: number | null }

export const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000
export const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)

/**
 * احتساب قيمة الاستهلاك حسب إصدار التعرفة. حدود الشرائح شهرية وتُضرب في عدد أشهر الدورة
 * (قراءة كل شهرين = ضعف حدود كل شريحة). الحد الأدنى يكمّل الإجمالي إلى قيمته إن كان أقل.
 */
export function calculateCharge(version: TariffVersion, consumption: number, options: { months?: number; metered?: boolean } = {}) {
  const months = Math.max(1, Math.round(options.months || 1))
  const metered = options.metered !== false
  const qty = Math.max(0, num(consumption))
  const lines: ChargeLine[] = []
  let consumptionValue = 0
  if (metered) {
    const tiers = [...version.tiers].sort((a, b) => num(a.from_qty) - num(b.from_qty))
    if (version.tier_mode === "slab") {
      const tier = [...tiers].reverse().find((row) => qty >= num(row.from_qty) * months) || tiers[0]
      if (tier && qty > 0) {
        const amount = round3(qty * num(tier.price))
        lines.push({ kind: "tier", label: tierLabel(tier, months), from: round3(num(tier.from_qty) * months), to: tier.to_qty == null ? null : round3(num(tier.to_qty) * months), qty: round3(qty), price: num(tier.price), amount })
        consumptionValue += amount
      }
    } else {
      for (const tier of tiers) {
        const from = num(tier.from_qty) * months
        const to = tier.to_qty == null ? Infinity : num(tier.to_qty) * months
        const portion = Math.max(0, Math.min(qty, to) - from)
        if (portion <= 0) continue
        const amount = round3(portion * num(tier.price))
        lines.push({ kind: "tier", label: tierLabel(tier, months), from: round3(num(tier.from_qty) * months), to: tier.to_qty == null ? null : round3(num(tier.to_qty) * months), qty: round3(portion), price: num(tier.price), amount })
        consumptionValue += amount
      }
    }
  } else if (num(version.flat_amount)) {
    lines.push({ kind: "flat", label: months > 1 ? `مبلغ الخدمة (${months} شهر)` : "مبلغ الخدمة", qty: months, price: num(version.flat_amount), amount: round3(months * num(version.flat_amount)) })
  }
  if (num(version.fixed_charge)) {
    lines.push({ kind: "fixed", label: "رسوم ثابتة", qty: months, price: num(version.fixed_charge), amount: round3(months * num(version.fixed_charge)) })
  }
  for (const charge of version.charges || []) {
    const amount = charge.kind === "per_unit" ? round3(qty * num(charge.amount))
      : charge.kind === "percent" ? round3((consumptionValue * num(charge.amount)) / 100)
        : round3(months * num(charge.amount))
    if (!amount) continue
    const chargeQty = charge.kind === "per_unit" ? round3(qty) : charge.kind === "percent" ? 1 : months
    lines.push({ kind: "charge", label: charge.name, qty: chargeQty, price: charge.kind === "fixed" ? num(charge.amount) : charge.kind === "percent" ? amount : num(charge.amount), amount })
  }
  let total = round3(lines.reduce((sum, line) => sum + line.amount, 0))
  const minimum = round3(num(version.min_charge) * months)
  if (minimum > total) {
    lines.push({ kind: "minimum", label: "استكمال الحد الأدنى", qty: 1, price: round3(minimum - total), amount: round3(minimum - total) })
    total = minimum
  }
  return { lines, total, consumption_value: round3(consumptionValue) }
}

export function tierLabel(tier: TariffTier, months: number) {
  const from = round3(num(tier.from_qty) * months)
  return tier.to_qty == null ? `شريحة ${from} فأكثر` : `شريحة ${from} - ${round3(num(tier.to_qty) * months)}`
}


export type ReadingStatus = "pending" | "read" | "estimated"
export const READING_STATUS_LABEL: Record<ReadingStatus, string> = { pending: "غير مقروء", read: "مقروء", estimated: "تقديري" }
export type ReadingFlag = "high" | "low" | "zero" | "max" | "rollover" | "disconnected_usage"
export const READING_FLAG_LABEL: Record<ReadingFlag, string> = {
  high: "أعلى من المعدل", low: "أقل من المعدل", zero: "استهلاك صفر", max: "فوق الحد الأعلى لنوع العداد",
  rollover: "دوران العداد", disconnected_usage: "استهلاك على اشتراك مفصول",
}
export type ReadingSettings = { high_pct: number; low_pct: number; average_readings: number }
