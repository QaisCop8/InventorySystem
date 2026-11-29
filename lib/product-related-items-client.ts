export async function expandProductWithRelatedItems(product: any, cachedProducts: any[] = []): Promise<any[]> {
  const canonical = cachedProducts.find((item) => Number(item.id) === Number(product.id)) || product
  const productId = Number(canonical.id || product.id)
  if (!Number.isInteger(productId) || productId <= 0) return [product]

  // Always read the mode from the saved product record. Search results and
  // client caches can be stale and must not decide whether followers are added.
  const response = await fetch(`/api/inventory/products/${productId}/related-items?includeMode=1`, { cache: "no-store" })
  const payload = await response.json()
  if (!response.ok) throw new Error(payload?.error || `تعذر تحميل توابع الصنف ${canonical.product_name || canonical.name || ""}`)
  const mode = Math.min(4, Math.max(1, Number(payload?.related_items_mode || 1)))
  const relations = Array.isArray(payload?.related_items) ? payload.related_items : []
  // 4 = اختيار يدوي من التوابع (مطبّق في شاشة المطعم) — هنا يُضاف الصنف وحده
  if (mode === 1 || mode === 4) return [product]

  // التابع بكميته ووحدته المعرّفة في الصنف: related_quantity لكمية السطر، و selected_unit = وحدة التابع إن وُجدت ضمن وحداته
  const withRelation = (item: any, row: any) => {
    if (!item) return null
    const unitId = Number(row.unit_id) || 0
    const unit = unitId && Array.isArray(item.units) ? item.units.find((entry: any) => Number(entry?.unit_id) === unitId) : null
    return { ...item, related_quantity: Number(row.quantity) > 0 ? Number(row.quantity) : 1, ...(unit ? { selected_unit: unit, unit_id: unitId, unit_name: unit.unit_name ?? item.unit_name } : {}) }
  }
  const related = await Promise.all(relations.map(async (row: any) => {
    const cached = cachedProducts.find((item) => Number(item.id) === Number(row.related_id))
    if (cached) return withRelation(cached, row)
    const productResponse = await fetch(`/api/inventory/products?productId=${Number(row.related_id)}`, { cache: "no-store" })
    const productData = await productResponse.json()
    if (!productResponse.ok) return null
    const rows = Array.isArray(productData) ? productData : Array.isArray(productData?.products) ? productData.products : []
    return withRelation(rows[0], row)
  }))

  const validRelated = related.filter(Boolean)
  return mode === 2 ? validRelated : [product, ...validRelated]
}
