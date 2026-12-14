"use client"
import { useEffect, useMemo, useState } from "react"

// شجرة مجموعات الأصناف لشاشات البيع (الكاشير): الآباء في صف، وفروع الأب المضغوط في قائمة منسدلة تحته.
// المجموعة = item_groups (parent_id). العدد يشمل كل الفروع، وتُخفى المجموعات التي لا أصناف فيها ولا في فروعها.
// أصناف بلا مجموعة ⇐ «غير مصنف» (id = "0").

export type ItemGroupRow = { id: number; name: string; parentId: number | null }
export type GroupNode = { id: string; name: string; count: number; parentId: string | null; hasChildren: boolean }
export type GroupMenuRow = { id: string; name: string; count: number; depth: number; node: GroupNode }

export function buildGroupTree(products: { groupId?: number | null; category?: string }[], itemGroups: ItemGroupRow[] | undefined) {
  // كتالوج قديم بلا item_groups ⇐ مجموعات مسطحة من مجموعة كل صنف
  const groups = itemGroups?.length ? itemGroups
    : [...new Map(products.filter((product) => product.groupId).map((product) => [product.groupId!, { id: product.groupId!, name: product.category || "", parentId: null }])).values()]
  const byId = new Map(groups.map((group) => [group.id, group]))
  const parentOf = (id: number) => { const parent = byId.get(id)?.parentId; return parent && byId.has(parent) && parent !== id ? parent : null }
  const groupOf = (product: { groupId?: number | null }) => product.groupId && byId.has(product.groupId) ? product.groupId : 0
  const direct = new Map<number, number>()
  for (const product of products) { const id = groupOf(product); direct.set(id, (direct.get(id) || 0) + 1) }
  const total = new Map<number, number>()
  const ancestorsOf = new Map<number, number[]>()
  const chain = (id: number) => {
    const cached = ancestorsOf.get(id); if (cached) return cached
    const list: number[] = []; const seen = new Set<number>()
    for (let cur: number | null = id; cur && !seen.has(cur); cur = parentOf(cur)) { seen.add(cur); list.push(cur) }
    ancestorsOf.set(id, list); return list
  }
  for (const [id, count] of direct) {
    if (!id) { total.set(0, count); continue }
    for (const cur of chain(id)) total.set(cur, (total.get(cur) || 0) + count)
  }
  const nodes: GroupNode[] = groups.filter((group) => total.has(group.id)).map((group) => ({ id: String(group.id), name: group.name, count: total.get(group.id) || 0, parentId: parentOf(group.id) ? String(parentOf(group.id)) : null, hasChildren: false }))
  const index = new Map(nodes.map((node) => [node.id, node]))
  for (const node of nodes) if (node.parentId && index.has(node.parentId)) index.get(node.parentId)!.hasChildren = true
  if (total.has(0)) nodes.push({ id: "0", name: "غير مصنف", count: total.get(0) || 0, parentId: null, hasChildren: false })
  /** هل الصنف داخل المجموعة selected (أو أحد فروعها)؟ */
  const inGroup = (product: { groupId?: number | null }, selected: string) => {
    const id = groupOf(product)
    return selected === "0" ? id === 0 : id !== 0 && chain(id).includes(Number(selected))
  }
  return { nodes, inGroup }
}

/** حالة القائمة: الأب المفتوح ومساره، صف الآباء، وأسطر القائمة المنسدلة (الفروع المفتوحة بإزاحة depth) */
export function useGroupMenu(nodes: GroupNode[], category: string, onCategory: (id: string) => void) {
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  useEffect(() => { if (category === "all") setOpenGroup(null) }, [category])
  const menu = useMemo(() => {
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const children = new Map<string | null, GroupNode[]>()
    for (const node of nodes) { const key = node.parentId && byId.has(node.parentId) ? node.parentId : null; children.set(key, [...(children.get(key) || []), node]) }
    const rootOf = (id: string | null) => { let cur = id, guard = 0; while (cur && byId.get(cur)?.parentId && byId.has(byId.get(cur)!.parentId!) && guard++ < 50) cur = byId.get(cur)!.parentId; return cur && byId.has(cur) ? cur : null }
    const openPath = new Set<string>()
    for (let cur = openGroup; cur && byId.has(cur) && !openPath.has(cur); cur = byId.get(cur)!.parentId) openPath.add(cur)
    const openRoot = rootOf(openGroup)
    const dropdown: GroupMenuRow[] = []
    const walk = (parent: string, depth: number) => {
      for (const node of children.get(parent) || []) {
        dropdown.push({ id: node.id, name: node.name, count: node.count, depth, node })
        if (openPath.has(node.id)) walk(node.id, depth + 1)
      }
    }
    if (openRoot) walk(openRoot, 0)
    return { roots: children.get(null) || [], openPath, openRoot, dropdown, selectedRoot: rootOf(category === "all" ? null : category) }
  }, [nodes, openGroup, category])
  const pick = (node: GroupNode | null) => {
    if (!node) { setOpenGroup(null); onCategory("all"); return }
    onCategory(node.id)
    // أب له فروع ⇐ يفتح/يغلق فروعه؛ مجموعة بلا فروع ⇐ تُختار وتُغلق القائمة
    if (node.hasChildren) setOpenGroup(menu.openPath.has(node.id) ? node.parentId : node.id)
    else setOpenGroup(null)
  }
  return { ...menu, pick, close: () => setOpenGroup(null) }
}
