"use client"

import { tr, appDir } from "@/lib/i18n"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useEffect, useState } from "react"
import { CheckCircle2 } from "lucide-react"
import { PriorityTag } from "@/components/task-orders/task-parts"
import { cn } from "@/lib/utils"
import { DraftConfirmDialog } from "./draft-confirm-dialog"

// الشاشة القديمة ما زالت متاحة بالروابط المباشرة؛ القائمة تفتح «خط سير الطلبيات» الذي يجمع المراحل كلها.
export function OrderConfirmationBoard() {
  const [drafts, setDrafts] = useState<any[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [dropping, setDropping] = useState(false)

  const load = () => fetch("/api/order-drafts").then((r) => r.json()).then((d) => setDrafts(Array.isArray(d) ? d : []))
  useEffect(() => { void load() }, [])

  const pending = drafts.filter((d) => d.status === "draft")
  return (
    <div dir={appDir()} className="tko space-y-4 p-1">
      <VoucherListHero title={tr("تأكيد الطلبيات")} subtitle={tr("اسحب بطاقة المسودة إلى منطقة التأكيد، أكمل قائمة التحقق، ثم أنشئ الطلبية.")} icon={CheckCircle2} category={tr("الطلبيات")} />
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
        <section className="tko-panel px-4 py-3">
          <h2 className="tko-rule">{tr("المسودات بانتظار المراجعة (")}{pending.length})</h2>
          {pending.length === 0 && <p className="tko-note py-3">{tr("لا توجد مسودات بانتظار المراجعة")}</p>}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-2 pt-2.5">
            {pending.map((draft) => (
              <button
                type="button"
                key={draft.id}
                draggable
                onClick={() => setSelectedId(draft.id)}
                onDragStart={(event) => event.dataTransfer.setData("draft", String(draft.id))}
                className="tko-card cursor-pointer"
              >
                <span className="flex w-full items-start justify-between gap-2">
                  <b className="text-[15px]">{draft.draft_number}</b>
                  <PriorityTag priority={draft.priority} />
                </span>
                <span className="text-sm">{draft.customer_name}</span>
                <span className="tko-note">{tr("التسليم: ")}<b className="text-foreground"><bdi dir="ltr">{String(draft.requested_delivery_date || "").slice(0, 10) || "—"}</bdi></b></span>
                <span className="tko-note">
                  {draft.items?.length || 0}{tr(" أصناف · عربون ")}{Number(draft.deposit_amount || 0).toFixed(2)}
                  {draft.attachments?.length > 0 && <> · {draft.attachments.length}{tr(" مرفقات")}</>}
                </span>
              </button>
            ))}
          </div>
        </section>
        <section
          onDragOver={(event) => { event.preventDefault(); setDropping(true) }}
          onDragLeave={() => setDropping(false)}
          onDrop={(event) => { event.preventDefault(); setDropping(false); const id = Number(event.dataTransfer.getData("draft")); if (id) setSelectedId(id) }}
          className={cn("tko-empty hidden min-h-[260px] flex-col items-center justify-center gap-1 lg:sticky lg:top-4 lg:flex", dropping && "!border-primary")}
          style={{ background: dropping ? "var(--tko-soft)" : "var(--card)" }}
        >
          <h2 className="tko-heading">{tr("اسحب الطلبية هنا للتأكيد")}</h2>
          <p>{tr("سيتم فحص الكميات وجميع الحقول الإلزامية قبل إنشاء الطلبية.")}</p>
        </section>
      </div>
      <DraftConfirmDialog draftId={selectedId} onClose={() => setSelectedId(null)} onConfirmed={() => { setSelectedId(null); void load() }} />
    </div>
  )
}
