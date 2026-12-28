"use client";

import { tr, appDir } from "@/lib/i18n"
import { Dialog } from "primereact/dialog";
import { Button } from "@/components/ui/button";
import { ShieldAlert, SaveAll } from "lucide-react";
import React, { useEffect, useRef } from "react";
import { Dialog as AppDialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"

interface ConfirmDialogProps {
  visible: boolean;
  title?: string;
  message?: string;
  onConfirm: () => void;
  onCancel: () => void;
  onBack?: () => void; // handler for "إلغاء"
  showBack?: boolean;  // true = show third button (unsaved changes mode)
  isCompact?: boolean; // true = smaller fonts and icons for compact mode
  useAppDialog?: boolean;
  busy?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  backLabel?: string;
  onDismiss?: () => void;
  /** وضع التنبيه (بديل alert): زر واحد فقط (confirmLabel، افتراضياً "حسناً") بلا زر إلغاء */
  hideCancel?: boolean;
}

const ConfirmDialogYesNo: React.FC<ConfirmDialogProps> = ({
  visible,
  title: titleProp,
  message = "هل أنت متأكد من الحذف؟",
  onConfirm,
  onCancel,
  onBack,
  showBack = false,
  isCompact = false,
  useAppDialog = false,
  busy = false,
  confirmLabel,
  cancelLabel,
  backLabel,
  onDismiss,
  hideCancel = false,
}) => {
  const workspaceTabActive = useWorkspaceTabActive()
  // العنوان الافتراضي حسب الوضع: «حفظ/لا/رجوع» = تغييرات غير محفوظة، زر واحد = تنبيه، وإلا تأكيد
  // (كان «تأكيد حذف سند القيد» لكل الشاشات حتى في سؤال حفظ التعديلات)
  const title = titleProp ?? (showBack ? "تغييرات غير محفوظة" : hideCancel ? "تنبيه" : "تأكيد")

  // أول Escape لا يُغلق النافذة — فقط "يُسلّحها"، ويُغلقها الضغط الثاني المتتالي. هذا يمنع
  // إغلاقها فوراً وبشكل غير مقصود بنفس ضغطة الـ Escape التي فتحتها (مثلاً عند تعليق حفظ التغييرات).
  const escapeArmedRef = useRef(false);

  useEffect(() => {
    escapeArmedRef.current = false;
  }, [visible]);

  useEffect(() => {
    if (!visible || busy) return;

    const handleKeyDown = (e: KeyboardEvent) => { if (!workspaceTabActive.current) return;
      if (e.key === "F3") {
        e.preventDefault();
        e.stopPropagation();
        onConfirm();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!escapeArmedRef.current) {
          escapeArmedRef.current = true;
          return;
        }
        escapeArmedRef.current = false;
        if (showBack && onBack) {
          onBack();
        } else {
          onCancel();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [visible, busy, onConfirm, onCancel, onBack, showBack]);

  const footer = (
    <div className={`flex justify-center gap-3 ${isCompact ? "mt-3" : "mt-5"} ${useAppDialog ? "" : "px-4 pb-5"}`}>
      <Button
        type="button"
        disabled={busy}
        onClick={() => {
          onConfirm();
        }}
        className={`${isCompact ? "px-5 py-2 text-sm" : "px-7 py-3 text-base"} rounded-lg text-white shadow-none ${showBack || hideCancel ? "" : "!bg-[#b42318] hover:!bg-[#962014]"}`}
      >
        {confirmLabel ?? (hideCancel ? tr("حسناً") : showBack ? tr("نعم") : tr("تأكيد"))}
      </Button>

      {!hideCancel && <Button
        type="button"
        disabled={busy}
        onClick={onCancel}
        variant="outline"
        className={`${isCompact ? "px-5 py-2 text-sm" : "px-7 py-3 text-base"} rounded-lg !text-foreground shadow-none dark:border-white/25`}
      >
        {cancelLabel ?? (showBack ? tr("لا") : tr("إلغاء"))}
      </Button>}

      {showBack && onBack && (
        <Button
          onClick={onBack}
          className={`${isCompact ? "px-3 py-2 text-xs" : "px-4 py-2 text-sm"} rounded-lg border bg-muted text-foreground shadow-none hover:bg-muted/70`}
        >
          {backLabel ?? tr("رجوع")}
        </Button>
      )}
    </div>
  );

  if (useAppDialog) return (
    <AppDialog modal open={visible} onOpenChange={open => { if (!open && !busy) (onDismiss ?? onCancel)() }}>
      {/* داخل مساحة الشاشة يضع DialogContent maxWidth كـ style فيُلغي max-w-md وتمتد النافذة بعرض الشاشة كلها أعلى الصفحة؛ نحدّها ونوسّطها هنا */}
      <DialogContent dir={appDir()} hideCloseButton className="top-1/2 z-[1100] max-w-md -translate-y-1/2 rounded-2xl p-6 text-center" style={{ maxWidth: "min(28rem, calc(100% - 1.5rem))" }} onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => event.preventDefault()}>
        <ShieldAlert className="mx-auto h-10 w-10 text-rose-600" aria-hidden="true" />
        <DialogTitle>{tr(title)}</DialogTitle>
        <DialogDescription className="whitespace-pre-line text-center leading-7">{message}</DialogDescription>
        {footer}
      </DialogContent>
    </AppDialog>
  );

  return (
    <Dialog
      visible={visible}
      onHide={onDismiss ?? onCancel}
      footer={footer}
      modal
      closable={false}
      closeOnEscape={false}
      maskStyle={{ backgroundColor: "rgb(0 0 0 / 45%)" }}
      className="overflow-hidden rounded-2xl border shadow-xl"
      style={{
        width: isCompact ? "420px" : "520px",
        maxWidth: "calc(100vw - 2rem)",
        direction: appDir(),
        textAlign: "center",
        background: "var(--card)",
      }}
    >
      <div className={`flex flex-col items-center ${isCompact ? "px-2 py-3" : "px-3 py-5"}`}>
        {showBack ? <SaveAll className="mb-3 text-primary" size={isCompact ? 28 : 36} /> : <ShieldAlert className="mb-3 text-[#b42318] dark:text-[#f08a7e]" size={isCompact ? 28 : 36} />}

        <div className={`px-4 ${isCompact ? "max-w-[340px]" : "max-w-[420px]"}`}>
          <p className={`${isCompact ? "text-sm" : "text-base"} whitespace-pre-line leading-7 text-foreground`}>{message}</p>
        </div>
      </div>
    </Dialog>
  );
};

export default ConfirmDialogYesNo;
