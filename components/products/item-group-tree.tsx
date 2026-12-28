"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Edit, FileText, Folder, FolderOpen, FolderPlus, FolderTree, Minus, Plus, Search, Snowflake, X } from "lucide-react"
import { Input } from "@/components/ui/input"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu"

export interface TreeItemGroup {
  id: number
  group_code: string
  group_name: string
  parent_id?: number | null
  product_count?: number | null
  status?: string | null
}

interface GroupTreeNode<T extends TreeItemGroup> {
  group: T
  children: GroupTreeNode<T>[]
  totalProducts: number
}

/**
 * شجرة مجموعات الأصناف (بأسلوب شجرة الحسابات) — تُستخدم في شاشة المجموعات وفي نافذة الإضافة/التعديل.
 * نقرة = اختيار، نقر مزدوج = فتح المجموعة، زر الفأرة الأيمن = إضافة مجموعة فرعية / تعديل / تجميد.
 */
export function ItemGroupTree<T extends TreeItemGroup>({
  groups, selectedId, currentId, onSelect, onOpen, onAddChild, onSetParent, onToggleFreeze, selectedLabel, hint, className = "",
}: {
  groups: T[]
  /** المجموعة المحددة (تظهر مظللة بالأخضر) */
  selectedId: number | null
  /** المجموعة المفتوحة حالياً في النموذج (إطار أزرق) */
  currentId?: number | null
  onSelect: (id: number | null) => void
  onOpen?: (group: T) => void
  onAddChild?: (group: T) => void
  /** خيار في قائمة الزر الأيمن لتعيين المجموعة كمجموعة أب */
  onSetParent?: (group: T) => void
  onToggleFreeze?: (group: T) => void
  /** نص شريط الاختيار — الافتراضي «المجموعة المحددة:» */
  selectedLabel?: string
  hint?: ReactNode
  className?: string
}) {
  const [search, setSearch] = useState("")
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set())

  const tree = useMemo(() => {
    const nodes = new Map<number, GroupTreeNode<T>>()
    for (const group of groups) nodes.set(Number(group.id), { group, children: [], totalProducts: 0 })
    const roots: GroupTreeNode<T>[] = []
    for (const node of nodes.values()) {
      const parent = node.group.parent_id ? nodes.get(Number(node.group.parent_id)) : undefined
      if (parent && parent !== node) parent.children.push(node)
      else roots.push(node)
    }
    const finish = (list: GroupTreeNode<T>[], seen: Set<number>): number => {
      list.sort((a, b) => String(a.group.group_code).localeCompare(String(b.group.group_code), "en", { numeric: true }))
      let total = 0
      for (const node of list) {
        if (seen.has(Number(node.group.id))) continue
        seen.add(Number(node.group.id))
        node.totalProducts = (Number(node.group.product_count) || 0) + finish(node.children, seen)
        total += node.totalProducts
      }
      return total
    }
    finish(roots, new Set())
    return roots
  }, [groups])

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    if (!query) return tree
    const filterNodes = (nodes: GroupTreeNode<T>[]): GroupTreeNode<T>[] => nodes.flatMap((node) => {
      const children = filterNodes(node.children)
      const matches = `${node.group.group_code} ${node.group.group_name}`.toLocaleLowerCase().includes(query)
      return matches || children.length ? [{ ...node, children }] : []
    })
    return filterNodes(tree)
  }, [tree, search])

  // افتح فروع المجموعة المحددة/الحالية تلقائياً حتى تظهر في الشجرة
  const ancestorIds = useMemo(() => {
    const ids = new Set<number>()
    const byId = new Map(groups.map((group) => [Number(group.id), group]))
    for (const start of [selectedId, currentId]) {
      let cursor = start != null ? byId.get(Number(start)) : undefined
      const guard = new Set<number>()
      while (cursor?.parent_id && !guard.has(Number(cursor.id))) {
        guard.add(Number(cursor.id))
        ids.add(Number(cursor.parent_id))
        cursor = byId.get(Number(cursor.parent_id))
      }
    }
    return ids
  }, [groups, selectedId, currentId])

  // الفروع التي فُتحت تلقائياً تبقى مفتوحة — لو طُويت عند تغيّر التحديد لانزاحت الصفوف بين نقرتي النقر المزدوج ففُتحت مجموعة أخرى
  useEffect(() => {
    if (!ancestorIds.size) return
    setExpanded((previous) => {
      let next: Set<number> | null = null
      for (const id of ancestorIds) if (!previous.has(id) && !previous.has(-id)) (next ??= new Set(previous)).add(id)
      return next ?? previous
    })
  }, [ancestorIds])

  const parentIds = useMemo(() => groups.filter((group) => groups.some((child) => Number(child.parent_id) === Number(group.id))).map((group) => Number(group.id)), [groups])
  const selected = useMemo(() => groups.find((group) => Number(group.id) === selectedId) ?? null, [groups, selectedId])
  const toggle = (id: number) => setExpanded((previous) => {
    const next = new Set(previous)
    if (next.has(id) || (ancestorIds.has(id) && !previous.has(-id))) { next.delete(id); next.add(-id) }
    else { next.add(id); next.delete(-id) }
    return next
  })
  // -id = طُويت يدوياً رغم أنها من آباء المحددة
  const isExpanded = (id: number) => Boolean(search.trim()) || expanded.has(id) || (ancestorIds.has(id) && !expanded.has(-id))

  const renderNode = (node: GroupTreeNode<T>, depth: number, path: Set<number>): ReactNode => {
    const group = node.group
    const id = Number(group.id)
    if (path.has(id)) return null
    const nextPath = new Set(path).add(id)
    const open = isExpanded(id)
    const isSelected = selectedId === id
    const isCurrent = currentId === id
    const hasChildren = node.children.length > 0
    const frozen = group.status != null && group.status !== "نشط"
    return (
      <div key={id}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div className={`flex min-h-7 min-w-0 items-center gap-1 rounded-sm px-1 ${isSelected ? "bg-emerald-100 text-emerald-900 ring-1 ring-emerald-300" : isCurrent ? "bg-slate-50 ring-1 ring-slate-200" : "hover:bg-slate-100"}`} style={{ paddingInlineEnd: `${depth * 13}px` }}>
              <button
                type="button"
                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[2px] border border-slate-400 bg-white text-slate-700 ${hasChildren ? "visible" : "invisible"}`}
                aria-label={open ? tr("طي") : tr("توسيع")}
                onClick={() => toggle(id)}
              >
                {open ? <Minus className="h-2.5 w-2.5" strokeWidth={2.5} /> : <Plus className="h-2.5 w-2.5" strokeWidth={2.5} />}
              </button>
              {hasChildren ? (open ? <FolderOpen className="h-4 w-4 shrink-0 text-emerald-600" /> : <Folder className="h-4 w-4 shrink-0 text-emerald-600" />) : <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />}
              <button
                type="button"
                onClick={(event) => { if (event.detail > 1) return; onSelect(isSelected ? null : id) }}
                onDoubleClick={() => onOpen?.(group)}
                className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-start text-xs"
                title={`${group.group_code} - ${group.group_name}`}
                dir={appDir()}
              >
                <span className={`min-w-0 flex-1 truncate text-start ${hasChildren ? "font-bold text-emerald-700" : "font-medium"} ${frozen ? "text-slate-400 line-through" : ""}`}>{group.group_name}</span>
                <span className="shrink-0 rounded bg-slate-100 px-1 text-[10px] font-semibold text-slate-600" title={tr("عدد الأصناف مع المجموعات الفرعية")}>{node.totalProducts}</span>
                <span className="shrink-0 font-mono text-[12px] font-bold text-slate-700" dir="ltr">{group.group_code}</span>
              </button>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-[14rem]">
            {onAddChild && <ContextMenuItem onSelect={() => { setExpanded((previous) => new Set(previous).add(id)); onAddChild(group) }}><FolderPlus className="h-4 w-4" />{tr("إضافة مجموعة فرعية تحت «{0}»", group.group_name)}</ContextMenuItem>}
            {onSetParent && currentId !== id && <ContextMenuItem onSelect={() => onSetParent(group)}><FolderTree className="h-4 w-4" />{tr("تعيين كمجموعة أب")}</ContextMenuItem>}
            {onOpen && <ContextMenuItem onSelect={() => onOpen(group)}><Edit className="h-4 w-4" />{tr("تعديل المجموعة")}</ContextMenuItem>}
            {hasChildren && <ContextMenuItem onSelect={() => toggle(id)}>{open ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}{open ? tr("طي الفروع") : tr("توسيع الفروع")}</ContextMenuItem>}
            {onToggleFreeze && <><ContextMenuSeparator /><ContextMenuItem onSelect={() => onToggleFreeze(group)}><Snowflake className="h-4 w-4" />{frozen ? tr("الغاء التجميد") : tr("تجميد")}</ContextMenuItem></>}
          </ContextMenuContent>
        </ContextMenu>
        {open && hasChildren && (
          <div className="me-[7px] border-e border-emerald-300 pe-0.5">
            {node.children.map((child) => renderNode(child, depth + 1, nextPath))}
          </div>
        )}
      </div>
    )
  }

  return (
    <aside className={`flex min-w-0 shrink-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
      <div className="border-b border-slate-200 bg-white p-2">
        <div className="mb-2 flex items-center gap-2 font-bold text-slate-800">
          <FolderTree className="h-4 w-4 text-emerald-700" />
          <span>{tr("شجرة المجموعات")}</span>
          <span className="text-xs font-normal text-slate-500">{groups.length.toLocaleString("en-US")}</span>
          <div className="ms-auto flex overflow-hidden rounded-md border border-slate-200 text-[11px] font-medium">
            <button type="button" className="bg-white px-2 py-1 text-slate-600 hover:bg-slate-50" onClick={() => setExpanded(new Set(parentIds))}>{tr("توسيع الكل")}</button>
            <button type="button" className="border-s border-slate-200 bg-white px-2 py-1 text-slate-600 hover:bg-slate-50" onClick={() => setExpanded(new Set(parentIds.map((id) => -id)))}>{tr("طي الكل")}</button>
          </div>
        </div>
        <div className="relative">
          <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث برقم أو اسم المجموعة")} className="h-9 ps-9 text-sm" />
        </div>
        {selected && (
          <div className="mt-2 flex min-w-0 items-center gap-2 rounded-lg bg-emerald-50 px-2.5 py-2 text-xs text-emerald-900">
            <span className="shrink-0">{selectedLabel || tr("المجموعة المحددة:")}</span>
            <span className="min-w-0 flex-1 truncate font-semibold">{selected.group_code} - {selected.group_name}</span>
            <button type="button" onClick={() => onSelect(null)} className="shrink-0 rounded p-0.5 hover:bg-emerald-100" aria-label={tr("مسح اختيار المجموعة")}><X className="h-3.5 w-3.5" /></button>
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-1 font-sans text-[11px]" dir="ltr">
        {filtered.length ? filtered.map((node) => renderNode(node, 0, new Set())) : (
          <p className="px-2 py-6 text-center text-xs text-slate-500">{tr("لا توجد مجموعات مطابقة")}</p>
        )}
      </div>
      {hint && <div className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-500">{hint}</div>}
    </aside>
  )
}
