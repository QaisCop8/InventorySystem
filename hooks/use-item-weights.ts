"use client"

import { useEffect, useRef, useState } from "react"

/** أوزان الوحدة الرئيسية (كغم) لأصناف السند — تُجلب للأصناف الجديدة فقط (app/api/aluminium/weights) */
export function useItemWeights(productIds: Array<number | null | undefined>) {
  const [weights, setWeights] = useState<Record<string, number>>({})
  const asked = useRef(new Set<number>())
  const key = [...new Set(productIds.map(Number).filter((id) => id > 0))].sort((a, b) => a - b).join(",")
  useEffect(() => {
    const missing = key ? key.split(",").map(Number).filter((id) => !asked.current.has(id)) : []
    if (!missing.length) return
    missing.forEach((id) => asked.current.add(id))
    fetch(`/api/aluminium/weights?ids=${missing.join(",")}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (body?.weights) setWeights((current) => ({ ...current, ...body.weights })) })
      // دمج النتائج حتى لو تغيّرت الأصناف أثناء الطلب (لا إلغاء: الصنف المطلوب لا يُطلب ثانية)
      .catch(() => { missing.forEach((id) => asked.current.delete(id)) })
  }, [key])
  return weights
}

/** مجموع الوزن: (الكمية + البونص) × علاقة الوحدة بالرئيسية × وزن الرئيسية */
export function totalWeightKg(rows: Array<{ product_id?: number | null; quantity?: unknown; bonus_quantity?: unknown; toMain?: number }>, weights: Record<string, number>) {
  return rows.reduce((sum, row) => {
    const weight = weights[String(row.product_id)] || 0
    if (!weight) return sum
    return sum + (Number(row.quantity || 0) + Number(row.bonus_quantity || 0)) * (Number(row.toMain) || 1) * weight
  }, 0)
}
