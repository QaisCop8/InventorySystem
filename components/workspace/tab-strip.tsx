"use client"

import { tr, appDir, isEnglish } from "@/lib/i18n"
import { SECTION_TITLES } from "@/components/sidebar"
import { RotateCw, X, XCircle, CopyX } from "lucide-react"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu"
import { cn } from "@/lib/utils"
import type { WorkspaceTab } from "@/contexts/workspace-context"

interface TabStripProps {
  tabs: WorkspaceTab[]
  activeTabId: string | null
  onActivate: (tabId: string) => void
  onClose: (tabId: string) => void
  /** تحديث صفحة هذا التبويب وحده (إعادة تحميلها من جديد) */
  onRefresh?: (tabId: string) => void
  /** النقر الأيمن: إغلاق كل التبويبات عدا هذا */
  onCloseOthers?: (tabId: string) => void
  /** النقر الأيمن: إغلاق جميع التبويبات */
  onCloseAll?: () => void
}

// حاوية الأزرار نفسها (خلفية/حدود) مملوكة للأب (WorkspacePane) لا هذا المكوّن — يُعرَض هذا الشريط
// دوماً بنفس صف PaneMenu حتى لو كان تبويبات هذا الجزء فارغة حالياً (جزء شاشة مقسمة حديث لم يُفتح
// به شيء بعد)، فلا يصح أن يُخفي نفسه بالكامل (return null) وقتها كما كان سابقاً — كان هذا يُخفي زر
// "فتح صفحة" معه أيضاً بالضبط باللحظة التي يحتاجها المستخدم لفتح أول صفحة بذلك الجزء.
//
// التصميم (2026-11-20): بطاقات بزوايا علوية مستديرة، النشط أبيض مرتفع بخط علوي أخضر ونقطة، وأزرار التحديث/الإغلاق
// تظهر للنشط دائماً وللبقية عند التمرير فقط. النقر الأوسط يغلق التبويب.
// ألوان لكل تبويب (2026-12-12؛ أوضح 2026-12-25: غير النشط 22%، النشط تدرّج 18%⇠6% بلون صفحته): ثابتة لكل صفحة (من اسم القسم) فتبقى الصفحة بنفس لونها في كل مرة
const TAB_COLORS = [
  { rgb: "16 185 129", text: "#047857" },  // أخضر
  { rgb: "59 130 246", text: "#1d4ed8" },  // أزرق
  { rgb: "245 158 11", text: "#b45309" },  // كهرماني
  { rgb: "139 92 246", text: "#6d28d9" },  // بنفسجي
  { rgb: "236 72 153", text: "#be185d" },  // وردي
  { rgb: "20 184 166", text: "#0f766e" },  // فيروزي
  { rgb: "249 115 22", text: "#c2410c" },  // برتقالي
  { rgb: "14 165 233", text: "#0369a1" },  // سماوي
]
// عنوان التبويب يُحفظ نصاً عند فتحه (sessionStorage) — بعد تبديل اللغة يبقى بالقديمة؛ إن كان بلغة أخرى نعرض عنوان القائمة الحالي
const ARABIC = /[\u0600-\u06FF]/
const displayTitle = (tab: WorkspaceTab) => {
  const menuTitle = tab.section ? SECTION_TITLES[tab.section] : undefined
  if (!menuTitle || !tab.title) return tab.title || menuTitle || ""
  const otherLanguage = isEnglish() ? ARABIC.test(tab.title) : !ARABIC.test(tab.title)
  return otherLanguage ? menuTitle : tab.title
}

const colorIndex = (key: string) => {
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0
  return Math.abs(hash) % TAB_COLORS.length
}
/** لون كل تبويب مفتوح: لون صفحته المعتاد، وإن كان مأخوذاً من تبويب قبله يُعطى أقرب لون غير مستعمل (2026-12-25) —
 *  كانت عدة صفحات تقع على نفس اللون فتبدو التبويبات كلها زرقاء */
const assignTabColors = (keys: string[]) => {
  const used = new Set<number>()
  return keys.map((key) => {
    let index = colorIndex(key)
    if (used.size < TAB_COLORS.length) while (used.has(index)) index = (index + 1) % TAB_COLORS.length
    used.add(index)
    return TAB_COLORS[index]
  })
}

export function TabStrip({ tabs, activeTabId, onActivate, onClose, onRefresh, onCloseOthers, onCloseAll }: TabStripProps) {
  const tabColors = assignTabColors(tabs.map((tab) => tab.section || tab.title || tab.id))
  return (
    <div
      className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300"
      dir={appDir()}
      role="tablist"
    >
      {tabs.map((tab, tabIndex) => {
        const active = activeTabId === tab.id
        const color = tabColors[tabIndex]
        return (
          <ContextMenu key={tab.id}>
          <ContextMenuTrigger asChild>
          <div
            role="tab"
            aria-selected={active}
            title={displayTitle(tab)}
            onClick={() => onActivate(tab.id)}
            onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); onClose(tab.id) } }}
            className={cn(
              "group relative flex h-9 min-w-[7.5rem] max-w-[13rem] shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-t-xl border border-b-0 px-3 text-[13px] transition-all duration-150",
              active
                ? "z-10 border-slate-200 bg-white font-bold text-slate-800 shadow-[0_-4px_12px_-6px_rgba(15,23,42,.18)] dark:border-slate-700 dark:bg-slate-900 dark:!text-slate-100"
                : "border-transparent font-medium hover:brightness-[0.97] dark:!text-slate-300",
            )}
            style={active
              ? { backgroundImage: `linear-gradient(rgb(${color.rgb} / .18), rgb(${color.rgb} / .06))`, color: color.text }
              : { backgroundColor: `rgb(${color.rgb} / .22)`, color: color.text }}
          >
            {/* خط علوي أخضر للتبويب النشط */}
            <span aria-hidden className={cn("absolute inset-x-2 top-0 h-[3px] rounded-b-full transition-opacity", active ? "opacity-100" : "opacity-0")} style={{ backgroundColor: `rgb(${color.rgb})` }} />
            <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", active && "ring-2")} style={{ backgroundColor: `rgb(${color.rgb})`, ["--tw-ring-color" as string]: `rgb(${color.rgb} / .25)` }} />
            <span className="min-w-0 flex-1 truncate">{displayTitle(tab)}</span>
            <span className={cn("flex shrink-0 items-center gap-0.5 transition-opacity", active ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100")}>
              {onRefresh && (
                <button
                  type="button"
                  title={tr("تحديث هذا التبويب")}
                  aria-label={tr("تحديث هذا التبويب")}
                  className="grid h-5 w-5 place-items-center rounded-md text-slate-400 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-900/40 dark:hover:text-emerald-300"
                  onClick={(event) => { event.stopPropagation(); onRefresh(tab.id) }}
                >
                  <RotateCw className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                title={tr("إغلاق")}
                aria-label={tr("إغلاق")}
                className="grid h-5 w-5 place-items-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/40 dark:hover:text-red-300"
                onClick={(event) => { event.stopPropagation(); onClose(tab.id) }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-[13rem]">
            {onRefresh && <ContextMenuItem onSelect={() => onRefresh(tab.id)}><RotateCw className="h-4 w-4" />{tr("تحديث هذا التبويب")}</ContextMenuItem>}
            <ContextMenuItem onSelect={() => onClose(tab.id)}><X className="h-4 w-4" />{tr("إغلاق")}</ContextMenuItem>
            <ContextMenuSeparator />
            {onCloseOthers && <ContextMenuItem disabled={tabs.length < 2} onSelect={() => onCloseOthers(tab.id)}><CopyX className="h-4 w-4" />{tr("إغلاق الكل عدا هذا")}</ContextMenuItem>}
            {onCloseAll && <ContextMenuItem variant="destructive" onSelect={() => onCloseAll()}><XCircle className="h-4 w-4" />{tr("إغلاق جميع التبويبات")}</ContextMenuItem>}
          </ContextMenuContent>
          </ContextMenu>
        )
      })}
    </div>
  )
}
