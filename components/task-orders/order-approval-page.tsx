"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useState } from "react"
import { useAuth } from "@/components/auth/auth-context"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Loader2, PackageCheck, RefreshCw, Search } from "lucide-react"
import type { ApprovableCustomerOrder } from "./types"
import { formatDuration } from "./utils"
import { PriorityTag } from "./task-parts"
import { formatDateTimeToBritish } from "@/lib/utils"
import { cn } from "@/lib/utils"

// شاشة الاعتماد النهائي: تظهر الطلبيات التي اكتملت كل أصنافها عبر سير عمل "تتبع أوامر العمل" ولها
// طلب فعلي مرتبط (source_order_id) — اعتمادها يُحدِّث orders.order_status2 = 2 (جاهز) عبر
// lib/orders.ts approveTaskCustomerOrder (يعيد استخدام UpdateOrderStatus الموجودة مسبقاً).
export default function OrderApprovalPage() {
  const { user } = useAuth()
  const { toast } = useToast()
  const userId = user?.id ?? null

  const [orders, setOrders] = useState<ApprovableCustomerOrder[]>([])
  const [loading, setLoading] = useState(false)
  const [approvingId, setApprovingId] = useState<number | null>(null)
  const [confirmOrder, setConfirmOrder] = useState<ApprovableCustomerOrder | null>(null)
  const [search, setSearch] = useState("")

  const fetchOrders = async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/task-orders/customer-orders/approvable")
      const data = await res.json()
      setOrders(Array.isArray(data) ? data : [])
    } catch {
      toast({ title: tr("خطأ"), description: tr("فشل في جلب الطلبيات القابلة للاعتماد"), variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchOrders()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const visibleOrders = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return orders
    return orders.filter((o) =>
      [o.order_code, o.source_order_number, o.customer_name].some((value) => (value || "").toLowerCase().includes(q)),
    )
  }, [orders, search])

  const totals = useMemo(
    () => ({
      orders: orders.length,
      items: orders.reduce((sum, o) => sum + Number(o.item_count || 0), 0),
      urgent: orders.filter((o) => o.priority === "urgent" || o.priority === "high").length,
    }),
    [orders],
  )

  const approve = async (order: ApprovableCustomerOrder) => {
    if (!userId) return
    setApprovingId(order.id)
    try {
      const res = await fetch(`/api/task-orders/customer-orders/${order.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, receivedBy: user?.fullName || null }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || tr("فشل اعتماد الطلبية"))
      setOrders((prev) => prev.filter((o) => o.id !== order.id))
      toast({ title: tr("تم"), description: tr("تم اعتماد الطلبية {0} وأصبحت جاهزة", order.source_order_number || order.order_code) })
    } catch (error: any) {
      toast({ title: tr("تعذّر الاعتماد"), description: error?.message || tr("خطأ غير متوقع"), variant: "destructive" })
    } finally {
      setApprovingId(null)
      setConfirmOrder(null)
    }
  }

  return (
    <div dir={appDir()} className="tko flex flex-col gap-4 p-1">
      <VoucherListHero
        title={tr("اعتماد الطلبيات الجاهزة")}
        subtitle={tr("طلبيات اكتملت كل أصنافها بسير العمل وتنتظر الاعتماد النهائي لتصبح جاهزة")}
        category={tr("تتبع أوامر العمل")}
        actions={
          <Button variant="outline" onClick={fetchOrders} disabled={loading}>
            <RefreshCw className={cn("me-2 h-4 w-4", loading && "animate-spin")} />
            {tr("تحديث")}
          </Button>
        }
      />

      <VoucherStats
        stats={[
          { label: tr("بانتظار الاعتماد"), value: totals.orders },
          { label: tr("إجمالي الأصناف"), value: totals.items },
          { label: tr("عاجلة / عالية الأولوية"), value: totals.urgent, danger: totals.urgent > 0 },
        ]}
      />

      <div className="tko-panel tko-bar">
        <label className="tko-field w-full sm:w-96">
          <span className="tko-label">{tr("بحث")}</span>
          <span className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث برقم الطلبية أو اسم العميل")} className="h-9 ps-8" />
          </span>
        </label>
      </div>

      {loading && orders.length === 0 ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : visibleOrders.length === 0 ? (
        <div className="tko-empty py-14">{orders.length === 0 ? tr("لا توجد طلبيات جاهزة للاعتماد حالياً") : tr("لا توجد طلبيات مطابقة للبحث")}</div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-3">
          {visibleOrders.map((order) => (
            <section key={order.id} className="tko-step">
              <div className="tko-rule flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="tko-heading">{order.source_order_number || order.order_code}</h2>
                  <div className="truncate text-sm font-normal">{order.customer_name || tr("بدون عميل")}</div>
                </div>
                <PriorityTag priority={order.priority} />
              </div>
              <dl className="tko-facts !grid-cols-2">
                <div>
                  <dt>{tr("عدد الأصناف")}</dt>
                  <dd>{order.item_count}</dd>
                </div>
                <div>
                  <dt>{tr("وقت التنفيذ الفعلي")}</dt>
                  <dd><bdi>{formatDuration(Number(order.total_work_seconds || 0))}</bdi></dd>
                </div>
                {order.completed_at && (
                  <div className="col-span-2">
                    <dt>{tr("اكتملت في")}</dt>
                    <dd>{formatDateTimeToBritish(order.completed_at)}</dd>
                  </div>
                )}
              </dl>
              <Button className="mt-auto w-full gap-1.5" disabled={approvingId === order.id} onClick={() => setConfirmOrder(order)}>
                {approvingId === order.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}
                {tr("اعتماد الطلبية")}
              </Button>
            </section>
          ))}
        </div>
      )}

      <ConfirmDialogYesNo
        visible={confirmOrder !== null}
        useAppDialog
        title={tr("اعتماد الطلبية")}
        message={confirmOrder ? tr("سيتم اعتماد الطلبية {0} وتحويل حالة الطلب الفعلي إلى \"جاهز\". هل تريد المتابعة؟", confirmOrder.source_order_number || confirmOrder.order_code) : ""}
        busy={approvingId !== null}
        onConfirm={() => confirmOrder && approve(confirmOrder)}
        onCancel={() => setConfirmOrder(null)}
      />
    </div>
  )
}
