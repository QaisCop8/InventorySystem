// محرك قص قطاعات الألمنيوم (أحادي البعد) — بلا قاعدة بيانات، مشترك ومختبَر.
// لكل صنف: قطع مطلوبة (طول × عدد) تُوزَّع على فضلات متاحة أولاً ثم بارات جديدة، مع سماكة شفرة المنشار (kerf)
// وتشذيب طرفي البار الجديد. خوارزميتان (Best-Fit Decreasing وFirst-Fit Decreasing) ويُختار الأفضل:
// أقل بارات جديدة ثم أقل هدر. الباقي ≥ الحد الأدنى للفضلة يُعاد للمخزون كفضلة، وأقل منه هدر.

export type CutPiece = { length_mm: number; label: string; ref?: string | null; angle?: string | null }
export type StockOffcut = { id: number; length_mm: number }
export type CutSettings = { kerf_mm: number; trim_mm: number; min_offcut_mm: number; use_offcuts: boolean }
export type CutBar = {
  source: "new" | "offcut"; offcut_id: number | null; stock_length_mm: number; usable_mm: number
  cuts: CutPiece[]; used_mm: number; kerf_loss_mm: number; remaining_mm: number; leftover_kind: "offcut" | "waste" | "none"
}
export type CutResult = {
  bars: CutBar[]; new_bars: number; offcuts_used: number; pieces: number; pieces_mm: number; stock_mm: number
  waste_mm: number; new_offcuts_mm: number; efficiency: number; errors: string[]; algorithm: string
}

type Bin = { bar: CutBar; remaining: number }

function pack(pieces: CutPiece[], barLength: number, offcuts: StockOffcut[], settings: CutSettings, mode: "best" | "first"): CutResult {
  const kerf = Math.max(0, settings.kerf_mm), trim = Math.max(0, settings.trim_mm)
  const newUsable = barLength - 2 * trim
  const errors: string[] = []
  // الفضلات مرتبة تصاعدياً: تُستهلك الأقصر المناسبة أولاً فتبقى الطويلة للقطع الطويلة
  const spare: Bin[] = (settings.use_offcuts ? [...offcuts] : [])
    .filter((offcut) => offcut.length_mm > 0)
    .sort((a, b) => a.length_mm - b.length_mm)
    .map((offcut) => ({ remaining: offcut.length_mm, bar: { source: "offcut", offcut_id: offcut.id, stock_length_mm: offcut.length_mm, usable_mm: offcut.length_mm, cuts: [], used_mm: 0, kerf_loss_mm: 0, remaining_mm: offcut.length_mm, leftover_kind: "none" } }))
  const open: Bin[] = []
  const place = (bin: Bin, piece: CutPiece) => {
    const loss = Math.min(kerf, bin.remaining - piece.length_mm) // آخر قطعة تنتهي عند الطرف ⇐ بلا شفرة
    bin.bar.cuts.push(piece)
    bin.remaining -= piece.length_mm + loss
    bin.bar.used_mm += piece.length_mm
    bin.bar.kerf_loss_mm += loss
  }
  const sorted = [...pieces].sort((a, b) => b.length_mm - a.length_mm)
  for (const piece of sorted) {
    if (!(piece.length_mm > 0)) continue
    if (piece.length_mm > newUsable && !spare.some((bin) => bin.remaining >= piece.length_mm) && !open.some((bin) => bin.remaining >= piece.length_mm)) {
      errors.push(`القطعة ${piece.label} بطول ${piece.length_mm} مم أطول من البار المتاح (${newUsable} مم بعد التشذيب)`)
      continue
    }
    const candidates = [...open, ...spare].filter((bin) => bin.remaining >= piece.length_mm)
    let target: Bin | undefined
    if (mode === "best") target = candidates.sort((a, b) => (a.remaining - piece.length_mm) - (b.remaining - piece.length_mm))[0]
    else target = open.find((bin) => bin.remaining >= piece.length_mm) || spare.find((bin) => bin.remaining >= piece.length_mm)
    if (target && spare.includes(target)) { spare.splice(spare.indexOf(target), 1); open.push(target) }
    if (!target) {
      target = { remaining: newUsable, bar: { source: "new", offcut_id: null, stock_length_mm: barLength, usable_mm: newUsable, cuts: [], used_mm: 0, kerf_loss_mm: 0, remaining_mm: newUsable, leftover_kind: "none" } }
      open.push(target)
    }
    place(target, piece)
  }
  for (const bin of open) {
    bin.bar.remaining_mm = Math.round(bin.remaining * 10) / 10
    bin.bar.leftover_kind = bin.remaining <= 0 ? "none" : bin.remaining >= settings.min_offcut_mm ? "offcut" : "waste"
  }
  // ترتيب العرض: الفضلات المستخدمة ثم البارات الجديدة، والأكثر امتلاءً أولاً
  const bars = open.map((bin) => bin.bar).sort((a, b) => (a.source === b.source ? b.used_mm - a.used_mm : a.source === "offcut" ? -1 : 1))
  const piecesMm = bars.reduce((sum, bar) => sum + bar.used_mm, 0)
  const stockMm = bars.reduce((sum, bar) => sum + bar.stock_length_mm, 0)
  const newOffcutsMm = bars.reduce((sum, bar) => sum + (bar.leftover_kind === "offcut" ? bar.remaining_mm : 0), 0)
  return {
    bars, new_bars: bars.filter((bar) => bar.source === "new").length, offcuts_used: bars.filter((bar) => bar.source === "offcut").length,
    pieces: bars.reduce((sum, bar) => sum + bar.cuts.length, 0), pieces_mm: piecesMm, stock_mm: stockMm,
    waste_mm: Math.round((stockMm - piecesMm - newOffcutsMm) * 10) / 10, new_offcuts_mm: Math.round(newOffcutsMm * 10) / 10,
    efficiency: stockMm ? Math.round(piecesMm / stockMm * 10000) / 100 : 0, errors, algorithm: mode === "best" ? "BFD" : "FFD",
  }
}

/** أفضل خطة قص لصنف واحد: أقل بارات جديدة، ثم أقل هدر، ثم أقل فضلات مستهلكة */
export function optimizeCuts(pieces: CutPiece[], barLengthMm: number, offcuts: StockOffcut[], settings: CutSettings): CutResult {
  if (!(barLengthMm > 0)) throw new Error("طول البار غير معروف")
  if (barLengthMm - 2 * settings.trim_mm <= 0) throw new Error("التشذيب أكبر من طول البار")
  const results = (["best", "first"] as const).map((mode) => pack(pieces, barLengthMm, offcuts, settings, mode))
  return results.sort((a, b) => a.new_bars - b.new_bars || a.waste_mm - b.waste_mm || a.offcuts_used - b.offcuts_used)[0]
}
