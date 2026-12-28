"use client"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"
import { useWorkspaceDialog } from "@/contexts/workspace-dialog-context"

const PreventDialogOutsideCloseContext = React.createContext(false)

function PreventDialogOutsideClose({ children }: { children: React.ReactNode }) {
  return <PreventDialogOutsideCloseContext.Provider value>{children}</PreventDialogOutsideCloseContext.Provider>
}

function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const { confined, active = true } = useWorkspaceDialog()
  React.useEffect(() => {
    if (props.open) return

    const cleanupTimer = window.setTimeout(() => {
      const hasOpenDialog = document.querySelector('[role="dialog"][data-state="open"]')
      const hasOpenOverlay = document.querySelector('[data-radix-dialog-overlay][data-state="open"]')
      if (!hasOpenDialog && !hasOpenOverlay && document.body.style.pointerEvents === "none") {
        document.body.style.pointerEvents = ""
      }
    }, 250)

    return () => window.clearTimeout(cleanupTimer)
  }, [props.open])

  // تبويب مخفي: لا modal حتى لو طُلب (تأكيد «تم تعديل البيانات» يُفتح عند الانتقال لتبويب آخر فيقفل كل النظام وهو غير مرئي)
  return <DialogPrimitive.Root {...props} modal={confined && !active ? false : props.modal ?? !confined} />
}

const DialogTrigger = DialogPrimitive.Trigger

function DialogPortal(props: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  const { container } = useWorkspaceDialog()
  return <DialogPrimitive.Portal {...props} container={container ?? props.container} />
}

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => {
  const { confined } = useWorkspaceDialog()
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      data-radix-dialog-overlay="true"
      className={cn(
        confined ? "absolute" : "fixed",
        confined ? "pointer-events-none" : "pointer-events-auto",
        "inset-0 z-40 bg-white/70 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:pointer-events-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
        className,
      )}
      {...props}
    />
  )
})
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

// عرض النافذة المحدد بصنف max-w-* (sm..7xl أو [..]) — داخل مساحة الشاشة يجب أن يبقى حدّاً أعلى لا أن يُستبدل بعرض المساحة كله
const NAMED_MAX_WIDTHS: Record<string, string> = { xs: "20rem", sm: "24rem", md: "28rem", lg: "32rem", xl: "36rem", "2xl": "42rem", "3xl": "48rem", "4xl": "56rem", "5xl": "64rem", "6xl": "72rem", "7xl": "80rem" }
const classMaxWidth = (className: unknown) => {
  if (typeof className !== "string") return null
  const widthOf = (value: string) =>
    NAMED_MAX_WIDTHS[value] || (/^\[[0-9.]+(px|rem|vw|%)\]$/.test(value) ? value.slice(1, -1) : null)
  let found: string | null = null
  // «max-w-full sm:max-w-6xl» (ملء شاشة الجوال، حدّ على الحاسوب): مساحة الشاشة على الحاسوب دائماً فالحد sm/md/lg هو المقصود
  let responsive: string | null = null
  for (const token of className.split(/\s+/)) {
    const prefixed = /^(?:sm|md|lg):!?max-w-(.+)$/.exec(token)
    if (prefixed) { responsive = widthOf(prefixed[1]); continue }
    if (token.includes(":")) continue
    const match = /^!?max-w-(.+)$/.exec(token)
    if (!match) continue
    found = widthOf(match[1]) // max-w-none / max-w-full / غيرها: عرض المساحة كما كان
  }
  return found || responsive
}

// الارتفاع كذلك: max-h-[92vh] من ارتفاع المتصفح كله أطول من مساحة التبويب (رأس النظام + شريط التبويبات) فكان أسفل النافذة
// (زر الحفظ على الجوال) يُقصّ — يبقى حدّ الشاشة لكن لا يتجاوز المساحة
const confinedMaxHeight = (className: unknown) => {
  const text = typeof className === "string" ? className : ""
  const area = /(?:^|\s)!?top-0(?:\s|$)/.test(text) ? "100%" : "calc(100% - 1.5rem)"
  const match = /(?:^|\s)!?max-h-\[([0-9.]+(?:px|rem|vh|dvh|svh|%))\](?=\s|$)/.exec(text)
  return match ? `min(${match[1]}, ${area})` : area
}

interface DialogContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  hideCloseButton?: boolean
  inline?: boolean
  /** داخل تبويب مساحة العمل: الخلفية تمنع العمل على الصفحة الأم حتى تُغلق النافذة (القائمة والتبويبات الأخرى تبقى متاحة) */
  blockParent?: boolean
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(({ className, children, hideCloseButton, inline, blockParent, style, ...props }, ref) => {
  const { confined, container } = useWorkspaceDialog()
  const preventOutsideClose = React.useContext(PreventDialogOutsideCloseContext)
  const isLargeTransactionDialog = typeof className === "string" && /(?:sales-delivery|sales-order|stock-voucher|voucher)-form/.test(className)
  const isChequeSearchDialog = typeof className === "string" && className.includes("max-w-5xl") && className.includes("overflow-hidden") && className.includes("p-0")
  if (inline) {
    const { onPointerDownOutside: _onPointerDownOutside, onInteractOutside: _onInteractOutside, onEscapeKeyDown: _onEscapeKeyDown, ...inlineProps } = props
    return (
      <div
        ref={ref as React.Ref<HTMLDivElement>}
        // universal-dialog-inline: النسخة المضمَّنة (ملء الشاشة) بلا role="dialog"، فتحتاج قواعد globals.css
        // الخاصة بزر الإغلاق فوق شريط الأدوات محدِّداً خاصاً بها (وإلا غطّى زر الإغلاق زر "حذف").
        className={cn("universal-dialog-inline !absolute !inset-0 z-30 grid !min-w-0 grid-cols-[minmax(0,1fr)] !h-full !max-h-full !w-full !max-w-none gap-4 overflow-hidden border-4 border-emerald-600 bg-background shadow-none", className)}
        style={style}
        {...inlineProps}
      >
        {children}
        {!hideCloseButton && (
          <DialogPrimitive.Close
            type="button"
            aria-label="Close"
            className="universal-dialog-close absolute end-4 top-4 z-50 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-slate-900 shadow-lg ring-1 ring-slate-200 transition-opacity duration-200 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-2 disabled:pointer-events-none"
          >
            <X className="h-4 w-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </div>
    )
  }
  return <DialogPortal>
    <DialogOverlay className={blockParent ? "!pointer-events-auto bg-slate-900/25" : undefined} />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        confined
          ? "absolute left-1/2 top-3 max-h-[calc(100%-1.5rem)] -translate-x-1/2 overflow-y-auto"
          : "fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2",
        "pointer-events-auto z-50 grid w-full max-w-lg gap-4 border-4 border-emerald-600 bg-background p-6 shadow-lg ring-2 ring-emerald-600/20 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 sm:rounded-lg",
        className,
      )}
      style={{
        // داخل مساحة الشاشة (confined): لا تتجاوز النافذة عرض المساحة أبداً — w-[96vw] من عرض المتصفح كله (نموذج العملاء)
        // كان أعرض من المساحة بجانب القائمة فيُقصّ طرفاه ويختفي يمينه تحت القائمة الجانبية
        ...(confined ? { maxWidth: classMaxWidth(className) ? `min(${classMaxWidth(className)}, calc(100% - 1.5rem))` : "calc(100% - 1.5rem)", maxHeight: confinedMaxHeight(className) } : {}),
        ...(confined && isLargeTransactionDialog
          ? {
              width: "calc(100% - 1.5rem)",
              maxWidth: "calc(100% - 1.5rem)",
              height: "calc(100% - 1.5rem)",
              maxHeight: "calc(100% - 1.5rem)",
            }
          : {}),
        ...style,
      }}
      {...props}
      {...(preventOutsideClose || isChequeSearchDialog ? {
        onPointerDownOutside: (event: Parameters<NonNullable<DialogContentProps["onPointerDownOutside"]>>[0]) => { props.onPointerDownOutside?.(event); event.preventDefault() },
        onInteractOutside: (event: Parameters<NonNullable<DialogContentProps["onInteractOutside"]>>[0]) => { props.onInteractOutside?.(event); event.preventDefault() },
      } : confined ? {
        // نافذة داخل تبويب مساحة العمل: النقر خارج تبويبها (شريط التبويبات/القائمة/تبويب آخر) لا يغلقها — كان يطلق سؤال
        // «تم تعديل البيانات» في التبويب الذي غادره المستخدم للتو فيبقى غير مرئي ويقفل النظام
        onInteractOutside: (event: Parameters<NonNullable<DialogContentProps["onInteractOutside"]>>[0]) => {
          props.onInteractOutside?.(event)
          const target = ((event as any).detail?.originalEvent?.target ?? event.target) as Node | null
          const tabRoot = container?.parentElement
          if (tabRoot && target && !tabRoot.contains(target)) event.preventDefault()
        },
      } : {})}
    >
      {children}
      {!hideCloseButton && (
        <DialogPrimitive.Close
          type="button"
          aria-label="Close"
          className="universal-dialog-close absolute end-4 top-4 z-50 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-slate-900 shadow-lg ring-1 ring-slate-200 transition-opacity duration-200 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-2 disabled:pointer-events-none"
        >
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DialogPortal>
})
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-1.5 text-center sm:text-start", className)} {...props} />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)} {...props} />
)
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-lg font-semibold leading-none tracking-tight", className)}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-muted-foreground", className)} {...props} />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  PreventDialogOutsideClose,
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
