// v5 (2026-11-18): نسخة قديمة محفوظة من صفحة الدخول (قبل الدخول دون اتصال) كانت تُعرض دون اتصال فتظهر "Failed to fetch"
// v6 (2026-11-21): الصور وملفات public (غير المرقّمة) كانت تُخدم من الحفظ أولاً مع تجاهل ?v= فيبقى الشعار القديم بعد تغييره
//   (يظهر الجديد فقط مع Ctrl+F5) ⇐ الشبكة أولاً لها، والحفظ للعمل دون اتصال فقط. تغيير الاسم يمسح الحفظ القديم.
// v7 (2026-12-25): صفحات الزبائن العامة (/s /t /card /portal /survey) كانت تسقط عند فشل الشبكة (إعادة تشغيل الخادم بعد نشر)
//   على "/" المحفوظة ⇐ ProtectedRoute ⇐ صفحة الدخول. الآن: نفس الصفحة المحفوظة أو صفحة «تعذر الاتصال» — لا "/" أبداً.
const CACHE_NAME = "shamel-app-v7"
const PUBLIC_PAGE = /^\/(?:(?:s|t|card|portal|survey)\/|ess(?:\/|$))/
const OFFLINE_PUBLIC_HTML = '<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تعذر الاتصال</title></head>'
  + '<body style="font-family:Tahoma,Arial,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f4f6fa;color:#1e2a4a;text-align:center">'
  + '<div style="padding:24px"><h2 style="margin:0 0 8px">تعذر الاتصال بالخادم</h2><p style="color:#6b7590;margin:0 0 18px">تحقق من الإنترنت ثم أعد المحاولة</p>'
  + '<button onclick="location.reload()" style="font:inherit;font-weight:bold;border:0;border-radius:14px;padding:12px 28px;background:#065f46;color:#fff">إعادة المحاولة</button></div>'
  + '<script>setTimeout(function(){location.reload()},8000)</script></body></html>'
const APP_SHELL = ["/", "/management/login", "/mobile", "/manifest.json", "/icon-192.jpg"]
// صفحات يجب أن تُفتح دون اتصال بأحدث نسخة (تطبيق الكاشير/المطعم بعد تسجيل الخروج أو إعادة التشغيل) — تُحدَّث مع كل حفظ للملفات
const OFFLINE_PAGES = ["/", "/management/login"]

// حفظ كل ملفات الواجهة المبنية مسبقاً (قائمتها من /api/offline/assets) — بدونها لا يعمل دون اتصال إلا ما فُتح
// سابقاً متصلاً، فيفشل تحميل شاشة/نافذة لم تُفتح منذ آخر نشر ("Failed to load chunk"). يتخطّى المحفوظ، 6 طلبات معاً.
let precaching = null
async function precacheAppAssets() {
  if (precaching) return precaching
  precaching = (async () => {
    try {
      const response = await fetch("/api/offline/assets", { cache: "no-store" })
      if (!response.ok) return
      const { urls = [] } = await response.json()
      const cache = await caches.open(CACHE_NAME)
      await Promise.allSettled(OFFLINE_PAGES.map(async (page) => {
        const html = await fetch(page, { cache: "no-store" })
        if (html.ok && !html.redirected) await cache.put(page, html)
      }))
      const queue = urls.filter((url) => typeof url === "string" && url.startsWith("/_next/static/"))
      const worker = async () => {
        while (queue.length) {
          const url = queue.shift()
          if (await cache.match(url)) continue
          try {
            const asset = await fetch(url)
            if (asset.ok) await cache.put(url, asset)
          } catch { /* دون اتصال أثناء الحفظ: يُكمَل في المرة القادمة */ }
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker))
    } catch { /* دون اتصال */ } finally {
      precaching = null
    }
  })()
  return precaching
}

// API responses depend on the signed-in user and must never be pre-cached.
// Cache shell resources independently so one unavailable URL cannot reject
// the entire service-worker installation (as cache.addAll would do).
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME)

      await Promise.allSettled(
        APP_SHELL.map(async (url) => {
          const response = await fetch(url, { cache: "reload" })
          if (response.ok) await cache.put(url, response)
        }),
      )

      await self.skipWaiting()
    })(),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys()
      await Promise.all(cacheNames.filter((name) => name.startsWith("shamel-app-") && name !== CACHE_NAME).map((name) => caches.delete(name)))
      await self.clients.claim()
      // في الخلفية — لا يؤخر تفعيل العامل
      void precacheAppAssets()
    })(),
  )
})

self.addEventListener("fetch", (event) => {
  const request = event.request
  const url = new URL(request.url)

  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response.ok) {
            const cache = await caches.open(CACHE_NAME)
            await cache.put(request, response.clone())
          }
          return response
        })
        .catch(async () => {
          const cached = (await caches.match(request)) || (await caches.match(request, { ignoreSearch: true }))
          if (cached) return cached
          if (PUBLIC_PAGE.test(url.pathname)) return new Response(OFFLINE_PUBLIC_HTML, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } })
          return (await caches.match(url.pathname.startsWith("/mobile") ? "/mobile" : url.pathname.startsWith("/management/login") ? "/management/login" : "/")) || Response.error()
        }),
    )
    return
  }

  // Persist lazy-loaded cashier chunks as well as the initial application assets.
  if (!["script", "style", "font", "image", "audio"].includes(request.destination)) return
  // ملفات /_next/static مرقّمة بالمحتوى (لا تتغير أبداً) ⇐ الحفظ أولاً. غيرها (الشعار، الأيقونات، /brand...) قد يتغير
  // بنفس الاسم ⇐ الشبكة أولاً ثم المحفوظ دون اتصال
  const immutable = url.pathname.startsWith("/_next/static/")
  event.respondWith((async () => {
    if (!immutable) {
      try {
        const response = await fetch(request)
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME)
          await cache.put(request, response.clone())
        }
        return response
      } catch {
        return (await caches.match(request)) || (await caches.match(request, { ignoreSearch: true })) || new Response("", { status: 504, statusText: "Offline" })
      }
    }
    const cached = (await caches.match(request)) || (await caches.match(request, { ignoreSearch: true }))
    if (cached) return cached
    try {
      const response = await fetch(request)
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME)
        await cache.put(request, response.clone())
      }
      return response
    } catch {
      // دون اتصال وغير محفوظ: فشل هادئ بدل خطأ "Uncaught (in promise) Failed to fetch" في sw.js
      return new Response("", { status: 504, statusText: "Offline" })
    }
  })())
})

// The first page can load before the worker takes control. Cache its already
// downloaded bundles too, so its first offline reload can boot.
self.addEventListener("message", (event) => {
  // الكاشير (نقطة تعمل دون اتصال) يطلب حفظ كل ملفات الواجهة — يلتقط ملفات أي نشر جديد
  if (event.data?.type === "PRECACHE_APP") { event.waitUntil(precacheAppAssets()); return }
  if (event.data?.type !== "CACHE_ASSETS") return
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME)
    await Promise.allSettled((event.data.urls || []).map(async (value) => {
      const url = new URL(value, self.location.origin)
      if (url.origin !== self.location.origin || !url.pathname.startsWith("/_next/static/")) return
      const response = await fetch(url.href)
      if (response.ok) await cache.put(url.href, response)
    }))
  })())
})

// إشعار حالة طلب الزبون (صفحة QR الطاولة /t/...): النقر يعيد فتح/تركيز الصفحة
self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || "/"
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
    const same = windows.find((client) => client.url === url) || windows.find((client) => new URL(client.url).pathname.startsWith("/t/"))
    if (same) return same.focus()
    return self.clients.openWindow(url)
  })())
})
