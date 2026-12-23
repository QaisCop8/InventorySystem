"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { AlarmClock, CalendarDays, KanbanSquare, Plus, RefreshCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { DealDialog } from "@/components/crm/crm-deal-dialog"
import { crmGet, crmPost, errorText, isOverdue, money, OwnerSelect, SELECT_CLASS, shortDate, useCrmSetup, type CrmStage } from "@/components/crm/crm-shared"

type Deal = Record<string, any>
const CLOSED_DAYS = 30

// الفرص البيعية — لوحة كانبان بمراحل الفرص (إعدادات CRM): سحب البطاقة لعمود آخر ينقل المرحلة ويُسجَّل في سجل الفرصة.
// أعمدة «ربح/خسارة» تعرض ما أُغلق خلال آخر 30 يوماً فقط حتى تبقى اللوحة خفيفة.
export default function CrmPipeline() {
  const { setup, setupError } = useCrmSetup()
  const [rows, setRows] = useState<Deal[]>([])
  const [search, setSearch] = useState("")
  const [owner, setOwner] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [dialog, setDialog] = useState<{ id: number | null; stage_id?: string } | null>(null)
  const [dragId, setDragId] = useState<number | null>(null)
  const [overStage, setOverStage] = useState<number | null>(null)
  const [lostMove, setLostMove] = useState<{ deal: Deal; stage: CrmStage; reason: string } | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ view: "deals", status: "all", search, ...(owner ? { owner_id: owner } : {}) })
      setRows((await crmGet<{ rows: Deal[] }>(query.toString())).rows || [])
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل الفرص"))) } finally { setLoading(false) }
  }, [search, owner])
  useEffect(() => { void load() }, [owner]) // eslint-disable-line react-hooks/exhaustive-deps

  const stages = setup.stages.filter((stage) => stage.is_active)
  const cutoff = Date.now() - CLOSED_DAYS * 86400000
  const byStage = useMemo(() => {
    const map = new Map<number, Deal[]>()
    for (const deal of rows) {
      if (deal.status !== "open" && deal.closed_at && new Date(deal.closed_at).getTime() < cutoff) continue
      const list = map.get(Number(deal.stage_id)) || []
      list.push(deal); map.set(Number(deal.stage_id), list)
    }
    return map
  }, [rows, cutoff])

  const openDeals = rows.filter((row) => row.status === "open")
  const stats = [
    { label: tr("فرص مفتوحة"), value: String(openDeals.length) },
    { label: tr("قيمة الفرص المفتوحة"), value: money(openDeals.reduce((sum, row) => sum + Number(row.amount || 0), 0)) },
    { label: tr("القيمة المرجّحة"), value: money(openDeals.reduce((sum, row) => sum + Number(row.amount || 0) * Number(row.probability || 0) / 100, 0)) },
    { label: tr("ربح آخر 30 يوماً"), value: money(rows.filter((row) => row.status === "won" && new Date(row.closed_at).getTime() >= cutoff).reduce((sum, row) => sum + Number(row.amount || 0), 0)) },
  ]

  const move = async (deal: Deal, stage: CrmStage, lostReasonId?: string) => {
    if (Number(deal.stage_id) === stage.id) return
    if (stage.kind === "lost" && !lostReasonId) { setLostMove({ deal, stage, reason: "" }); return }
    const previous = rows
    setRows((current) => current.map((row) => Number(row.id) === Number(deal.id)
      ? { ...row, stage_id: stage.id, stage_name: stage.name, probability: stage.probability, status: stage.kind, closed_at: stage.kind === "open" ? null : new Date().toISOString() } : row))
    try { await crmPost({ action: "deal_move", id: deal.id, stage_id: stage.id, lost_reason_id: lostReasonId || null }) }
    catch (cause) { setRows(previous); setError(errorText(cause, tr("تعذر نقل الفرصة"))) }
  }
  const onDrop = (stage: CrmStage) => {
    const deal = rows.find((row) => Number(row.id) === dragId)
    setDragId(null); setOverStage(null)
    if (deal) void move(deal, stage)
  }

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("الفرص البيعية")} icon={KanbanSquare} category={tr("إدارة علاقات العملاء CRM")}
        subtitle={tr("كل صفقة محتملة في مرحلتها — اسحب البطاقة لنقلها، واضغطها لفتح التفاصيل والأنشطة")}
        addLabel={tr("فرصة جديدة")} onNew={() => setDialog({ id: null })}
        actions={<Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>} />
      <FormErrorMessages error={error || setupError} />
      <VoucherStats stats={stats} />
      <div className="flex flex-wrap items-end gap-2 rounded-2xl border bg-white p-3 dark:bg-slate-950">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void load() }}
            placeholder={tr("عنوان الفرصة، اسم العميل أو الهاتف")} className="h-9 ps-8" />
        </div>
        <div className="w-48"><OwnerSelect users={setup.users} value={owner} onChange={setOwner} all={tr("كل المسؤولين")} /></div>
        <Button data-report-apply className="h-9" onClick={() => void load()} disabled={loading}><Search className="me-2 h-4 w-4" />{tr("بحث")}</Button>
      </div>

      <div className="flex gap-3 overflow-x-auto pb-3" style={{ minHeight: 420 }}>
        {stages.map((stage) => {
          const deals = byStage.get(stage.id) || []
          const total = deals.reduce((sum, row) => sum + Number(row.amount || 0), 0)
          return <section key={stage.id} onDragOver={(event) => { if (dragId) { event.preventDefault(); setOverStage(stage.id) } }} onDragLeave={() => setOverStage((current) => (current === stage.id ? null : current))}
            onDrop={(event) => { event.preventDefault(); onDrop(stage) }}
            className={`flex w-[272px] shrink-0 flex-col rounded-2xl border bg-slate-50/80 transition dark:bg-slate-900/50 ${overStage === stage.id ? "border-emerald-400 bg-emerald-50/70 ring-2 ring-emerald-200" : ""}`}>
            <header className="border-b px-3 py-2.5" style={{ borderTop: `3px solid ${stage.color}`, borderTopLeftRadius: 16, borderTopRightRadius: 16 }}>
              <div className="flex items-center justify-between gap-2">
                <b className="truncate text-sm">{stage.name}</b>
                <span className="rounded-full bg-white px-2 text-xs font-bold text-slate-600 shadow-sm dark:bg-slate-950">{deals.length}</span>
              </div>
              <div className="mt-0.5 flex items-center justify-between text-xs text-slate-500">
                <span dir="ltr">{money(total)}</span>
                <span>{stage.kind === "open" ? `${stage.probability}%` : tr("آخر {0} يوماً", CLOSED_DAYS)}</span>
              </div>
            </header>
            <div className="flex flex-1 flex-col gap-2 p-2">
              {deals.map((deal) => {
                const late = deal.status === "open" && deal.expected_close && new Date(deal.expected_close).getTime() < Date.now() - 86400000
                return <button key={deal.id} type="button" draggable onDragStart={(event) => { setDragId(Number(deal.id)); event.dataTransfer.effectAllowed = "move" }} onDragEnd={() => { setDragId(null); setOverStage(null) }}
                  onClick={() => setDialog({ id: Number(deal.id) })}
                  className={`group grid gap-1.5 rounded-xl border bg-white p-3 text-start shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:bg-slate-950 ${dragId === Number(deal.id) ? "opacity-40" : ""}`}>
                  <b className="line-clamp-2 text-sm leading-5">{deal.title}</b>
                  <span className="truncate text-xs text-slate-500">{deal.contact_name || tr("بلا عميل")}</span>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-extrabold text-emerald-700" dir="ltr">{money(deal.amount)}</span>
                    {deal.owner_name && <span title={deal.owner_name} className="grid h-6 w-6 place-items-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">{String(deal.owner_name).trim().charAt(0)}</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    {deal.expected_close && <span className={`inline-flex items-center gap-1 ${late ? "font-bold text-rose-600" : ""}`}><CalendarDays className="h-3 w-3" /><span dir="ltr">{shortDate(deal.expected_close)}</span></span>}
                    {deal.status === "open" && (Number(deal.overdue_count) > 0
                      ? <span className="inline-flex items-center gap-1 font-bold text-rose-600"><AlarmClock className="h-3 w-3" />{tr("متابعة متأخرة")}</span>
                      : deal.next_activity_at ? <span className={`inline-flex items-center gap-1 ${isOverdue(deal.next_activity_at) ? "text-rose-600" : ""}`}><AlarmClock className="h-3 w-3" /><span dir="ltr">{shortDate(deal.next_activity_at)}</span></span>
                      : <span className="inline-flex items-center gap-1 text-amber-600"><AlarmClock className="h-3 w-3" />{tr("بلا متابعة")}</span>)}
                    {deal.status === "lost" && deal.lost_reason_name && <span className="text-rose-600">{deal.lost_reason_name}</span>}
                  </div>
                </button>
              })}
              {stage.kind === "open" && <button type="button" onClick={() => setDialog({ id: null, stage_id: String(stage.id) })}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-dashed py-2 text-xs font-semibold text-slate-500 hover:border-emerald-400 hover:text-emerald-700">
                <Plus className="h-3.5 w-3.5" />{tr("فرصة جديدة")}</button>}
            </div>
          </section>
        })}
        {!stages.length && !setupError && <p className="p-6 text-sm text-slate-500">{tr("عرّف مراحل الفرص في إعدادات CRM")}</p>}
      </div>

      <DealDialog open={dialog != null} dealId={dialog?.id ?? null} preset={dialog?.stage_id ? { stage_id: dialog.stage_id } : undefined} setup={setup}
        onClose={() => setDialog(null)} onChanged={() => void load()} />

      <Dialog open={lostMove != null} onOpenChange={(value) => { if (!value) setLostMove(null) }}>
        <DialogContent dir={appDir()} className="w-[calc(100%-1.5rem)] max-w-md rounded-2xl">
          <DialogTitle>{tr("سبب الخسارة")}</DialogTitle>
          <p className="text-sm text-slate-500">{lostMove?.deal.title}</p>
          <select autoFocus value={lostMove?.reason || ""} onChange={(event) => setLostMove((current) => (current ? { ...current, reason: event.target.value } : current))} className={SELECT_CLASS}>
            <option value="">{tr("اختر السبب")}</option>{setup.lost_reasons.filter((row) => row.is_active).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
          {lostMove && !lostMove.reason && <p className="text-xs text-slate-500">{tr("اختر سبب الخسارة")}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setLostMove(null)}>{tr("إلغاء")}</Button>
            <Button onClick={() => { if (!lostMove?.reason) { setError(tr("اختر سبب الخسارة")); return } const value = lostMove; setLostMove(null); void move(value.deal, value.stage, value.reason) }}>{tr("نقل إلى خسارة")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
