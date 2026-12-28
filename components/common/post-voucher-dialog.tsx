"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useRef, type ComponentType } from "react"
import { FileCheck2, Loader2, Printer, Save, Send, X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { WorkspaceDialogProvider } from "@/contexts/workspace-dialog-context"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"

export type PostVoucherAction = "save" | "save_print" | "post" | "post_print"

interface PostVoucherDialogProps {
  visible: boolean
  isSaving?: boolean
  onSelect: (action: PostVoucherAction) => void
  onCancel: () => void
}

type Option = { action: PostVoucherAction; key: string; title: string; hint: string; icon: ComponentType<{ className?: string }>; tile: string; iconTone: string; keyTone: string }

// 2026-12-10: إعادة تصميم — بطاقات 2×2 مجمّعة (مسودة / ترحيل)، ترويسة فاتحة، والأسهم تتنقّل بين البطاقات
const OPTIONS: Option[] = [
  { action: "save", key: "1", title: tr("حفظ"), hint: tr("يبقى السند مسودة قابلة للتعديل"), icon: Save,
    tile: "hover:border-primary/40 hover:bg-primary/5 focus-visible:border-primary focus-visible:ring-primary/15", iconTone: "bg-muted text-muted-foreground group-hover:bg-primary group-hover:text-primary-foreground group-focus-visible:bg-primary group-focus-visible:text-primary-foreground", keyTone: "text-muted-foreground" },
  { action: "save_print", key: "2", title: tr("حفظ وطباعة"), hint: tr("طباعة نسخة غير معتمدة دون ترحيل"), icon: Printer,
    tile: "hover:border-primary/40 hover:bg-primary/5 focus-visible:border-primary focus-visible:ring-primary/15", iconTone: "bg-muted text-muted-foreground group-hover:bg-primary group-hover:text-primary-foreground group-focus-visible:bg-primary group-focus-visible:text-primary-foreground", keyTone: "text-muted-foreground" },
  { action: "post", key: "3", title: tr("حفظ وترحيل"), hint: tr("اعتماد السند نهائياً"), icon: Send,
    tile: "hover:border-primary/40 hover:bg-primary/5 focus-visible:border-primary focus-visible:ring-primary/15", iconTone: "bg-muted text-muted-foreground group-hover:bg-primary group-hover:text-primary-foreground group-focus-visible:bg-primary group-focus-visible:text-primary-foreground", keyTone: "text-muted-foreground" },
  { action: "post_print", key: "4", title: tr("ترحيل وطباعة"), hint: tr("اعتماد السند وطباعة النسخة الأصلية"), icon: FileCheck2,
    tile: "hover:border-primary/40 hover:bg-primary/5 focus-visible:border-primary focus-visible:ring-primary/15", iconTone: "bg-muted text-muted-foreground group-hover:bg-primary group-hover:text-primary-foreground group-focus-visible:bg-primary group-focus-visible:text-primary-foreground", keyTone: "text-muted-foreground" },
]
const GROUPS: { title: string; hint: string; options: Option[] }[] = [
  { title: tr("مسودة"), hint: tr("قابل للتعديل"), options: OPTIONS.slice(0, 2) },
  { title: tr("ترحيل"), hint: tr("اعتماد نهائي"), options: OPTIONS.slice(2) },
]

// يظهر عند الضغط على "حفظ" (F3) قبل تنفيذ الحفظ فعلياً — حفظ عادي، حفظ وطباعة نسخة غير معتمدة، ترحيل،
// أو ترحيل وطباعة النسخة الأصلية. الأرقام 1-4 تختار مباشرة، و5 أو Esc للإلغاء (ممنوع أثناء الحفظ).
// تُعرض خارج حدود تبويب مساحة العمل لتظهر في منتصف الشاشة دائماً مع خلفية معتمة.
const PostVoucherDialog: React.FC<PostVoucherDialogProps> = ({ visible, isSaving = false, onSelect, onCancel }) => {
  const tabActive = useWorkspaceTabActive()
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    if (!visible || isSaving) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!tabActive.current) return
      const option = OPTIONS.find((candidate) => candidate.key === event.key)
      if (option) { event.preventDefault(); onSelect(option.action); return }
      if (event.key === "5") { event.preventDefault(); onCancel(); return }
      // الأسهم: عمودان (مسودة 1،2 / ترحيل 3،4) — أعلى/أسفل داخل العمود، يمين/يسار بين العمودين
      const rtl = appDir() === "rtl"
      const arrows: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, ArrowLeft: rtl ? 2 : -2, ArrowRight: rtl ? -2 : 2 }
      if (event.key in arrows) {
        const current = optionRefs.current.findIndex((element) => element === document.activeElement)
        const next = Math.min(OPTIONS.length - 1, Math.max(0, (current < 0 ? 0 : current) + arrows[event.key]))
        event.preventDefault(); optionRefs.current[next]?.focus()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [visible, isSaving, onSelect, onCancel, tabActive])

  return (
    <WorkspaceDialogProvider container={null} confined={false}>
      <Dialog open={visible} onOpenChange={(open) => { if (!open && !isSaving) onCancel() }}>
        <DialogContent
          hideCloseButton
          className="z-[3001] w-[min(600px,calc(100vw-2rem))] max-w-none gap-0 overflow-hidden rounded-2xl border bg-card p-0 shadow-xl"
          dir={appDir()}
          onOpenAutoFocus={(event) => { event.preventDefault(); optionRefs.current[0]?.focus() }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => { if (isSaving) event.preventDefault() }}
        >
          {/* الترويسة */}
          <div className="relative overflow-hidden px-6 pb-4 pt-6">
            <button type="button" onClick={onCancel} disabled={isSaving} aria-label={tr("إغلاق")} className="absolute end-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white/80 text-slate-500 shadow-sm transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900">
              <X className="h-4 w-4" />
            </button>
            <div className="relative flex flex-col items-center text-center">
              <DialogTitle className="text-xl font-bold">{tr("حفظ السند")}</DialogTitle>
              <DialogDescription className="mt-1 text-[13px] text-slate-500">{tr("اختر طريقة الحفظ — أو اضغط رقم الخيار مباشرة")}</DialogDescription>
            </div>
          </div>

          {/* الخيارات */}
          <div className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
            {GROUPS.map((group) => (
              <div key={group.title} className="rounded-xl bg-muted/40 p-2">
                <div className="flex items-center justify-between px-2 pb-2 pt-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                  <span>{group.title}</span><span className="font-medium normal-case">{group.hint}</span>
                </div>
                <div className="flex flex-col gap-2">
                  {group.options.map((option) => {
                    const index = OPTIONS.indexOf(option)
                    return (
                      <button
                        key={option.action}
                        ref={(element) => { optionRefs.current[index] = element }}
                        type="button"
                        disabled={isSaving}
                        onClick={() => onSelect(option.action)}
                        className={`group relative flex items-center gap-3 rounded-xl border bg-card p-3 text-start outline-none ring-0 transition-all duration-150 focus-visible:ring-4 disabled:pointer-events-none disabled:opacity-60 ${option.tile}`}
                      >
                        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors ${option.iconTone}`}><option.icon className="h-5 w-5" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-bold text-slate-800 dark:text-slate-100">{option.title}</span>
                          <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">{option.hint}</span>
                        </span>
                        <kbd className={`flex h-7 min-w-7 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-1.5 font-mono text-xs font-black shadow-[inset_0_-2px_0_rgba(15,23,42,0.08)] dark:border-slate-700 dark:bg-slate-900 ${option.keyTone}`}>{option.key}</kbd>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* التذييل */}
          <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
            <span className="flex items-center gap-2 text-xs text-slate-500">
              {isSaving
                ? <><Loader2 className="h-4 w-4 animate-spin text-emerald-600" />{tr("جارٍ حفظ السند...")}</>
                : <><kbd className="rounded-md border border-slate-200 bg-white px-1.5 font-mono text-[11px] font-bold text-slate-600 dark:border-slate-700 dark:bg-slate-900">Enter</kbd>{tr("للتنفيذ")}<span className="text-slate-300">·</span><kbd className="rounded-md border border-slate-200 bg-white px-1.5 font-mono text-[11px] font-bold text-slate-600 dark:border-slate-700 dark:bg-slate-900">↑↓←→</kbd>{tr("للتنقّل")}</>}
            </span>
            <button type="button" onClick={onCancel} disabled={isSaving} className="flex h-9 items-center gap-2 rounded-xl px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-200/70 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800">
              {tr("إلغاء")}
              <kbd className="rounded-md border border-slate-200 bg-white px-1.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900">5</kbd>
              <kbd className="rounded-md border border-slate-200 bg-white px-1.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900">Esc</kbd>
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </WorkspaceDialogProvider>
  )
}

export default PostVoucherDialog
