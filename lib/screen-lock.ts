// إقفال الشاشة (2026-12-27): يدوي من قائمة المستخدم، أو تلقائي بعد user_settings.auto_lock_minutes دقيقة بلا استخدام (0 = بلا إقفال).
//
// عدة تبويبات: آخر نشاط وعلامة القفل في localStorage المشتركة بين تبويبات المتصفح — العمل في أي تبويب يُبقي الكل مفتوحاً،
// وقفل/فتح تبويب يقفل/يفتح كل تبويبات المستخدم نفسه (حدث storage). العلامة لكل مستخدم وشركة لأن كل تبويب قد يعمل بمستخدم/شركة أخرى.
// القفل اليدوي يقفل كل تبويبات المتصفح (كل تبويب بكلمة مرور مستخدمه).
//
// الخادم يعرف القفل أيضاً (tenant_sessions.locked_at): أي طلب API لجلسة مقفلة يُرفض بـ423 + x-session-locked، فلا يفيد تحديث الصفحة
// أو مسح بيانات المتصفح. طلبات الصفحة وهي مقفلة تنتظر الفتح (guardedFetch) بدل أن تفشل — لا تضيع مزامنة ولا يظهر خطأ.
import { isPublicPagePath } from "@/lib/public-pages"

const ACTIVITY_KEY = "noon-last-activity"
const SIGNAL_KEY = "noon-lock-signal"
const flagKey = (id: string) => `noon-lock:${id}`
const minutesKey = (id: string) => `noon-lock-min:${id}`
const CHANGE_EVENT = "noon-lock-change"
export const LOCKED_HEADER = "x-session-locked"

const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string | null) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) } catch { /* بلا تخزين: الخادم يبقى الحكم */ } }

// مستخدم هذا التبويب وشركته، أو null في صفحات الدخول/الإدارة/الزبائن
export function lockIdentity(): string | null {
  if (typeof window === "undefined") return null
  const path = window.location.pathname
  if (path.startsWith("/management") || isPublicPagePath(path)) return null
  try {
    const user = JSON.parse(sessionStorage.getItem("erp_user") || localStorage.getItem("erp_user") || "null")
    const userId = user?.id ?? user?.user_id
    const db = sessionStorage.getItem("active_tenant_db") || localStorage.getItem("active_tenant_db") || ""
    return userId ? `${db}:${userId}` : null
  } catch { return null }
}

export function isScreenLocked() {
  const id = lockIdentity()
  return Boolean(id && read(flagKey(id)))
}

function setFlag(id: string, locked: boolean) {
  write(flagKey(id), locked ? String(Date.now()) : null)
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function onLockChange(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener)
  window.addEventListener("storage", listener)
  return () => { window.removeEventListener(CHANGE_EVENT, listener); window.removeEventListener("storage", listener) }
}

export const touchActivity = () => write(ACTIVITY_KEY, String(Date.now()))
export const lastActivity = () => Number(read(ACTIVITY_KEY)) || 0
export const autoLockMinutes = () => { const id = lockIdentity(); return id ? Number(read(minutesKey(id))) || 0 : 0 }

/** انتهت مهلة عدم الاستخدام؟ بالساعة الفعلية لا بعدّاد: المتصفح يبطّئ مؤقتات التبويب الخلفي والجهاز قد ينام */
export function idleExpired() {
  const minutes = autoLockMinutes()
  const last = lastActivity()
  return minutes > 0 && last > 0 && Date.now() - last >= minutes * 60_000
}

export const tellServerLocked = () => fetch("/api/auth/lock", { method: "POST", keepalive: true }).then(() => undefined, () => undefined)

/** يقفل تبويبات هذا المستخدم؛ allTabs (القفل اليدوي) يقفل بقية تبويبات المتصفح أيضاً */
export function lockScreen(allTabs = false) {
  const id = lockIdentity()
  if (!id || read(flagKey(id))) return
  setFlag(id, true)
  if (allTabs) write(SIGNAL_KEY, JSON.stringify({ type: "lock", at: Date.now() }))
  void tellServerLocked()
}

export type UnlockResult = "ok" | "wrong" | "wait" | "expired" | "offline"
export async function unlockScreen(password: string): Promise<UnlockResult> {
  const id = lockIdentity()
  if (!id) return "expired"
  try {
    const response = await fetch("/api/auth/unlock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) })
    if (response.status === 429) return "wait"
    if (response.status === 401) return "expired"
    if (response.status === 403) return "wrong"
    if (!response.ok) return "offline"
  } catch { return "offline" }
  releaseScreenLock()
  return "ok"
}

/** كلمة المرور تأكدت للتو (فتح القفل أو تسجيل دخول): يُعتبر المستخدم نشطاً وتُفتح تبويباته */
export function releaseScreenLock() {
  touchActivity()
  const id = lockIdentity()
  if (id) setFlag(id, false)
}

/** خروج من شاشة القفل: التبويبات الأخرى تذهب لصفحة الدخول بدل أن تُفتح. يُرجع دالة تمسح العلامة بعد اكتمال الخروج */
export function signalLockedLogout() {
  const id = lockIdentity()
  if (id) write(SIGNAL_KEY, JSON.stringify({ type: "logout", id, at: Date.now() }))
  return () => { if (id) write(flagKey(id), null) }
}

export function readLockSignal(event: StorageEvent): { type: "lock" | "logout"; id?: string } | null {
  if (event.key !== SIGNAL_KEY || !event.newValue) return null
  try { return JSON.parse(event.newValue) } catch { return null }
}

/** إعداد المستخدم وحالة قفل الجلسة من الخادم */
export async function refreshLockState() {
  const id = lockIdentity()
  if (!id) return
  const response = await fetch("/api/auth/lock", { cache: "no-store" }).catch(() => null)
  if (!response?.ok) return
  const data = await response.json().catch(() => null)
  if (!data || lockIdentity() !== id) return
  write(minutesKey(id), String(Number(data.minutes) || 0))
  const locked = Boolean(read(flagKey(id)))
  if (data.locked && !locked) setFlag(id, true)
  // أُقفلت دون اتصال ⇐ الخادم يُبلَّغ الآن
  else if (!data.locked && locked) void tellServerLocked()
}

// ── طلبات الصفحة وهي مقفلة ──
const UNGUARDED = /^\/api\/(auth|management|ess|portal|store-order|table-order)\//

function guardedPath(input: RequestInfo | URL) {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  try {
    const url = new URL(raw, window.location.origin)
    return url.origin === window.location.origin && url.pathname.startsWith("/api/") && !UNGUARDED.test(url.pathname) ? url.pathname + url.search : null
  } catch { return null }
}

function waitForUnlock(signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const finish = (done: () => void) => { stop(); signal?.removeEventListener("abort", abort); done() }
    const abort = () => finish(() => reject(signal?.reason))
    const stop = onLockChange(() => { if (!isScreenLocked()) finish(resolve) })
    signal?.addEventListener("abort", abort)
  })
}

const held = new Map<string, Promise<Response>>()

export async function guardedFetch(input: RequestInfo | URL, init: RequestInit | undefined, send: () => Promise<Response>): Promise<Response> {
  const path = guardedPath(input)
  if (!path || !lockIdentity()) return send()
  // Request بجسم لا يُعاد إرساله (يُستهلك)، وكذلك الجسم المتدفق
  const repeatable = (typeof input === "string" || input instanceof URL) && !(init?.body instanceof ReadableStream)
  const run = async (): Promise<Response> => {
    for (;;) {
      if (isScreenLocked()) await waitForUnlock(init?.signal)
      const response = await send()
      const id = lockIdentity()
      if (response.status !== 423 || !response.headers.get(LOCKED_HEADER) || !id) return response
      if (!read(flagKey(id))) setFlag(id, true)
      if (!repeatable) return response
    }
  }
  const method = String(init?.method || (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase()
  // طلبات دورية (إشعارات، دردشة...) متكررة أثناء القفل: طلب واحد لكل عنوان بدل مئات تنطلق معاً عند الفتح
  if (method !== "GET" || !isScreenLocked() || init?.signal) return run()
  let shared = held.get(path)
  if (!shared) {
    shared = run().finally(() => { held.delete(path) })
    held.set(path, shared)
  }
  return shared.then((response) => response.clone())
}
