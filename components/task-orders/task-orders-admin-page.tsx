"use client"

import { tr, appDir } from "@/lib/i18n"
import { useAuth } from "@/components/auth/auth-context"
import { TaskAdmin } from "./task-admin"
import { VoucherListHero } from "@/components/common/voucher-list-shell"

export default function TaskOrdersAdminPage() {
  const { user } = useAuth()
  const isAdmin = user?.role === "مدير النظام"

  return (
    <div dir={appDir()} className="w-full space-y-5 p-1">
      <VoucherListHero title={tr("إدارة الأقسام وسير العمل")} category={tr("إدارة التنفيذ")}
        subtitle={tr("نظّم فرق العمل وعيّن مسؤولي الأقسام، ثم صمّم مسارات تنفيذ الطلبات ومراحل انتقالها بسهولة.")} />

      {isAdmin ? (
        <TaskAdmin />
      ) : (
        <div className="rounded-2xl border border-red-100 bg-red-50 p-10 text-center text-red-700">{tr("هذه الصفحة متاحة لمدير النظام فقط")}</div>
      )}
    </div>
  )
}
