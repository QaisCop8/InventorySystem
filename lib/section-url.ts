// روابط الأقسام النظيفة: /pos-cashier بدل /?section=pos-cashier (app/[section]/page.tsx يعرض نفس الصفحة الرئيسية).
// الروابط القديمة ?section= ما زالت تعمل وتتحوّل للشكل النظيف تلقائياً.
// قسم اسمه مطابق لصفحة مستقلة في app/ (مثل fixed-assets) يبقى بالشكل القديم وإلا فُتحت الصفحة المستقلة بدل النظام.
// أضف هنا أي مجلد جديد على مستوى app/ له page.tsx.

const RESERVED = new Set([
  "admin", "ai-assistant", "api", "debug-grid-repro", "fixed-assets", "iclock", "management", "messages-dashboard", "mobile",
  "order-checklists", "order-confirmation", "order-drafts", "portal", "product-categories", "qa-dashboard", "reports", "s", "search",
  "settings", "smart-analytics", "smart-inventory", "t", "whatsapp", "_next",
])

/** القسم من الرابط: أول جزء من المسار، وإلا ?section= */
export function sectionFromLocation(pathname: string | null | undefined, params: URLSearchParams | { get(name: string): string | null } | null | undefined): string | null {
  const segment = decodeURIComponent(String(pathname || "/").split("/").filter(Boolean)[0] || "")
  if (segment && !RESERVED.has(segment)) return segment
  return params?.get("section") || null
}

/** رابط القسم مع بقية المعاملات (بلا section) — الرئيسية = "/" */
export function sectionHref(section: string | null | undefined, extra?: URLSearchParams | string): string {
  const params = new URLSearchParams(typeof extra === "string" ? extra : extra?.toString() || "")
  params.delete("section")
  if (!section || section === "home-dashboard" || section === "dashboard") {
    const query = params.toString()
    return query ? `/?${query}` : "/"
  }
  if (RESERVED.has(section)) params.set("section", section)
  const query = params.toString()
  const base = RESERVED.has(section) ? "/" : `/${encodeURIComponent(section)}`
  return query ? `${base}?${query}` : base
}

/**
 * يغيّر رابط شريط العنوان دون تنقّل Next (لا إعادة تركيب للصفحة الرئيسية ولا فقد للتبويبات المفتوحة).
 * Next 14.1+ يزامن usePathname/useSearchParams مع pushState/replaceState الأصلية.
 */
export function setSectionUrl(href: string, mode: "push" | "replace") {
  if (typeof window === "undefined") return
  const current = `${window.location.pathname}${window.location.search}`
  if (current === href) return
  if (mode === "push") window.history.pushState(null, "", href)
  else window.history.replaceState(null, "", href)
}
