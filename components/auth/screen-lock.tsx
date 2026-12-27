"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { usePathname } from "next/navigation"
import { Loader2 } from "lucide-react"
import { useAuth } from "@/components/auth/auth-context"
import { offlineLockActive, verifyOfflinePassword } from "@/lib/offline-unlock"
import {
  idleExpired, isScreenLocked, lastActivity, lockIdentity, lockScreen, onLockChange, readLockSignal, refreshLockState,
  releaseScreenLock, signalLockedLogout, tellServerLocked, touchActivity, unlockScreen,
} from "@/lib/screen-lock"

const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const
// أثناء القفل: لا تصل للشاشات تحته (Escape يغلق نافذة سند، النقر «خارج» نافذة يغلقها، اختصارات F...). العمل الافتراضي (الكتابة، Tab) باقٍ.
const BLOCKED_EVENTS = ["keydown", "keyup", "keypress", "pointerdown", "mousedown", "touchstart", "focusin", "focusout", "paste"] as const

/** إقفال الشاشة: مراقبة عدم الاستخدام ونافذة كلمة المرور — المنطق المشترك بين التبويبات في lib/screen-lock.ts */
export function ScreenLock() {
  const pathname = usePathname()
  const { user } = useAuth()
  const [locked, setLocked] = useState(false)

  useEffect(() => {
    // شاشة كلمة المرور عند تشغيل برنامج الكاشير/المطعم (components/app-mode-shell.tsx) تسبق هذا القفل
    const active = () => Boolean(lockIdentity()) && !offlineLockActive()
    const sync = () => setLocked(active() && isScreenLocked())
    const check = () => { if (active() && !isScreenLocked() && idleExpired()) lockScreen() }
    if (active()) {
      check() // متصفح أُغلق وفُتح بعد انتهاء المهلة
      if (!lastActivity()) touchActivity()
      void refreshLockState().then(check)
    }
    sync()

    let writtenAt = 0
    const onActivity = (event: Event) => {
      const now = Date.now()
      if (now - writtenAt < 3_000 || !active() || isScreenLocked()) return
      // أول حركة بعد نوم الجهاز: المهلة انتهت ⇐ قفل، لا تجديد
      if (idleExpired()) { event.stopImmediatePropagation(); lockScreen(); return }
      writtenAt = now
      touchActivity()
    }
    const onStorage = (event: StorageEvent) => {
      const signal = readLockSignal(event)
      if (signal?.type === "lock") lockScreen()
      else if (signal?.type === "logout" && signal.id === lockIdentity()) window.location.replace("/management/login")
    }
    const onOnline = () => { if (active() && isScreenLocked()) void tellServerLocked() }
    const onVisible = () => { if (document.visibilityState === "visible") { check(); sync() } }
    const onSettingChanged = () => { if (active()) void refreshLockState() }

    const stop = onLockChange(sync)
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { capture: true, passive: true })
    window.addEventListener("storage", onStorage)
    window.addEventListener("online", onOnline)
    window.addEventListener("auto-lock-changed", onSettingChanged)
    document.addEventListener("visibilitychange", onVisible)
    const timer = window.setInterval(() => { check(); sync() }, 5_000)
    // تغيير المدير للإعداد يصل للمستخدمين المتصلين
    const refresh = window.setInterval(onSettingChanged, 10 * 60_000)
    return () => {
      stop()
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity, { capture: true })
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("online", onOnline)
      window.removeEventListener("auto-lock-changed", onSettingChanged)
      document.removeEventListener("visibilitychange", onVisible)
      window.clearInterval(timer)
      window.clearInterval(refresh)
    }
  }, [pathname, user?.id])

  return locked && user ? createPortal(<LockDialog />, document.body) : null
}

function LockDialog() {
  const { user, logout } = useAuth()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  // <dialog> أصلية بـshowModal: فوق كل النوافذ المفتوحة وتعطّل ما تحتها فعلياً — نافذة Radix كانت ستخطف التركيز من حقل كلمة المرور
  useEffect(() => {
    const dialog = dialogRef.current
    const block = (event: Event) => {
      if ((event as KeyboardEvent).key === "Escape") event.preventDefault()
      event.stopImmediatePropagation()
    }
    for (const name of BLOCKED_EVENTS) window.addEventListener(name, block, { capture: true, passive: false })
    if (dialog && !dialog.open) dialog.showModal()
    inputRef.current?.focus()
    return () => {
      dialog?.close()
      for (const name of BLOCKED_EVENTS) window.removeEventListener(name, block, { capture: true })
    }
  }, [])

  const submit = async () => {
    if (busy) return
    if (!password) { setError(tr("أدخل كلمة المرور")); inputRef.current?.focus(); return }
    setBusy(true)
    setError("")
    let result = await unlockScreen(password)
    // الكاشير/المطعم دون اتصال: البصمة المحلية (lib/offline-unlock.ts)
    if (result === "offline" && (await verifyOfflinePassword([user?.email, user?.username], password))) { releaseScreenLock(); result = "ok" }
    setBusy(false)
    if (result === "ok") return
    setPassword("")
    setError(
      result === "wrong" ? tr("كلمة المرور غير صحيحة")
        : result === "wait" ? tr("محاولات كثيرة — حاول بعد دقيقة")
          : result === "expired" ? tr("انتهت الجلسة — سجّل الدخول من جديد")
            : tr("تعذّر الاتصال بالخادم — حاول مرة أخرى"),
    )
    inputRef.current?.focus()
  }

  return (
    <dialog
      ref={dialogRef}
      dir={appDir()}
      aria-labelledby="screen-lock-title"
      onCancel={(event) => event.preventDefault()}
      className="pointer-events-auto fixed inset-0 m-auto h-fit w-[calc(100vw-2rem)] max-w-sm rounded-xl border-t-[3px] border-primary bg-card p-6 text-foreground backdrop:bg-[var(--brand-bar)] print:hidden"
    >
      <form onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <h2 id="screen-lock-title" className="text-xl font-bold">{tr("الشاشة مقفلة")}</h2>
        <p className="mb-5 mt-1 break-words text-sm text-muted-foreground">{user?.fullName || user?.username || user?.email}</p>
        {/* لمدير كلمات المرور في المتصفح فقط */}
        <input type="text" name="username" autoComplete="username" value={user?.email || user?.username || ""} readOnly hidden />
        <label htmlFor="screen-lock-password" className="mb-1.5 block text-sm font-bold">{tr("كلمة المرور")}</label>
        <input
          ref={inputRef}
          id="screen-lock-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => { setPassword(event.target.value); setError("") }}
          aria-invalid={Boolean(error)}
          aria-describedby="screen-lock-error"
          style={{ direction: "ltr", textAlign: appDir() === "rtl" ? "right" : "left" }}
          className="h-11 w-full rounded-lg border bg-muted/40 px-3 outline-none focus:border-primary"
        />
        <p id="screen-lock-error" role="alert" className="mt-2 min-h-5 text-sm font-semibold text-[#b42318] dark:text-[#f08a7e]">{error}</p>
        <button type="submit" disabled={busy} className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary font-bold text-white disabled:opacity-60">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}{tr("فتح الشاشة")}
        </button>
        <button type="button" disabled={busy} onClick={() => { setBusy(true); const clear = signalLockedLogout(); void Promise.resolve(logout()).finally(clear) }} className="mx-auto mt-4 block text-sm font-semibold text-muted-foreground hover:text-foreground hover:underline">
          {tr("تسجيل الخروج")}
        </button>
      </form>
    </dialog>
  )
}
