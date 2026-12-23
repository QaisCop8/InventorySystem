"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { CalendarCheck, CheckCircle2, Circle, ClipboardList, RefreshCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { DealDialog } from "@/components/crm/crm-deal-dialog"
import { ActivityDialog, activityKind, crmDelete, crmGet, crmPost, dateTime, errorText, isOverdue, OwnerSelect, useCrmSetup, type CrmActivity } from "@/components/crm/crm-shared"

const SCOPES = [
  { key: "today", label: "اليوم" }, { key: "overdue", label: "متأخرة" }, { key: "upcoming", label: "القادمة" },
  { key: "open", label: "كل غير المنجزة" }, { key: "done", label: "المنجزة" },
] as const

// المهام والمتابعات: قائمة عمل يومية لكل موظف — اتصالات واجتماعات ومهام بموعدها، المتأخر بالأحمر، وإنجاز بضغطة.
export default function CrmActivities() {
  const { setup, setupError } = useCrmSetup()
  const [scope, setScope] = useState<(typeof SCOPES)[number]["key"]>("today")
  const [owner, setOwner] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [rows, setRows] = useState<CrmActivity[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [editing, setEditing] = useState<CrmActivity | "new" | null>(null)
  const [toDelete, setToDelete] = useState<CrmActivity | null>(null)
  const [deal, setDeal] = useState<number | null>(null)

  // افتراضياً «مهامي» — المستخدم الحالي
  useEffect(() => { if (owner == null && setup.me) setOwner(String(setup.me)) }, [setup.me, owner])

  const load = useCallback(async () => {
    if (owner == null) return
    setLoading(true); setError("")
    try {
      const base = { ...(owner ? { owner_id: owner } : {}), ...(search ? { search } : {}) }
      const results = await Promise.all(SCOPES.map((item) => crmGet<{ rows: CrmActivity[] }>(new URLSearchParams({ view: "activities", scope: item.key, ...base }).toString())))
      const next: Record<string, number> = {}
      SCOPES.forEach((item, index) => { next[item.key] = results[index].rows?.length || 0 })
      setCounts(next)
      setRows(results[SCOPES.findIndex((item) => item.key === scope)].rows || [])
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل المهام"))) } finally { setLoading(false) }
  }, [owner, search, scope])
  useEffect(() => { void load() }, [owner, scope]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = async (row: CrmActivity) => {
    try { await crmPost({ action: "activity_done", id: row.id, done: !row.done_at }); void load() } catch (cause) { setError(errorText(cause, tr("تعذر حفظ النشاط"))) }
  }

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("المهام والمتابعات")} icon={CalendarCheck} category={tr("إدارة علاقات العملاء CRM")}
        subtitle={tr("اتصالاتك واجتماعاتك ومهامك مع العملاء بمواعيدها — لا تفوّت متابعة")}
        addLabel={tr("نشاط جديد")} onNew={() => setEditing("new")}
        actions={<Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>} />
      <FormErrorMessages error={error || setupError} />
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-white p-3 dark:bg-slate-950">
        <div role="tablist" className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
          {SCOPES.map((item) => <button key={item.key} type="button" role="tab" aria-selected={scope === item.key} onClick={() => setScope(item.key)}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${scope === item.key ? "bg-white text-emerald-700 shadow-sm dark:bg-slate-950" : "text-slate-600 hover:text-slate-900"}`}>
            {tr(item.label)}{counts[item.key] != null && <span className={`ms-1.5 rounded-full px-1.5 text-xs ${item.key === "overdue" && counts[item.key] ? "bg-rose-100 text-rose-700" : "bg-slate-200 text-slate-600"}`}>{counts[item.key]}</span>}
          </button>)}
        </div>
        <div className="w-44"><OwnerSelect users={setup.users} value={owner ?? ""} onChange={setOwner} all={tr("كل المسؤولين")} /></div>
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void load() }} placeholder={tr("العنوان، الفرصة أو اسم العميل")} className="h-9 ps-8" />
        </div>
        <Button data-report-apply className="h-9" onClick={() => void load()} disabled={loading}><Search className="me-2 h-4 w-4" />{tr("بحث")}</Button>
      </div>

      {rows.length ? <ul className="grid gap-2">
        {rows.map((row) => {
          const kind = activityKind(row.kind)
          const Icon = kind?.icon || ClipboardList
          const late = !row.done_at && isOverdue(row.due_at)
          return <li key={row.id} className={`flex items-center gap-3 rounded-2xl border bg-white p-3 dark:bg-slate-950 ${late ? "border-rose-200" : ""}`}>
            {row.kind !== "note" ? <button type="button" title={row.done_at ? tr("إعادة فتح") : tr("تم الإنجاز")} onClick={() => void toggle(row)} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-emerald-700 hover:bg-emerald-50">
              {row.done_at ? <CheckCircle2 className="h-6 w-6" /> : <Circle className="h-6 w-6" />}</button> : <span className="w-9" />}
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${late ? "bg-rose-50 text-rose-600" : "bg-emerald-50 text-emerald-700"}`}><Icon className="h-4 w-4" /></span>
            <button type="button" onClick={() => setEditing(row)} className="min-w-0 flex-1 text-start">
              <b className={`block truncate text-sm ${row.done_at ? "text-slate-500 line-through decoration-slate-300" : ""}`}>{row.subject}</b>
              <span className="flex flex-wrap gap-x-3 text-xs text-slate-500">
                <span>{tr(kind?.name || "")}</span>
                {row.contact_name && <span>{row.contact_name}</span>}
                {row.contact_phone && <span dir="ltr">{row.contact_phone}</span>}
                {row.owner_name && <span>{row.owner_name}</span>}
                {row.result && <span className="text-emerald-700">{row.result}</span>}
              </span>
            </button>
            {row.deal_id && <button type="button" onClick={() => setDeal(Number(row.deal_id))} className="hidden max-w-[220px] truncate rounded-lg border px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 sm:block">{row.deal_title}</button>}
            <span className={`shrink-0 text-xs font-semibold ${late ? "text-rose-600" : "text-slate-500"}`} dir="ltr">{dateTime(row.done_at || row.due_at)}</span>
          </li>
        })}
      </ul> : <div className="rounded-2xl border border-dashed bg-white p-10 text-center text-sm text-slate-500 dark:bg-slate-950">{loading ? tr("جاري التحميل...") : tr("لا مهام هنا")}</div>}

      <ActivityDialog open={editing != null} activity={editing === "new" ? null : editing} target={null} setup={setup}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load() }} />
      <DealDialog open={deal != null} dealId={deal} setup={setup} onClose={() => setDeal(null)} onChanged={() => void load()} />
      <ConfirmDialogYesNo useAppDialog visible={toDelete != null} message={tr("هل تريد حذف النشاط «{0}»؟", toDelete?.subject || "")}
        onConfirm={async () => { const row = toDelete; setToDelete(null); if (!row) return; try { await crmDelete("activity", Number(row.id)); void load() } catch (cause) { setError(errorText(cause, tr("تعذر الحذف"))) } }}
        onCancel={() => setToDelete(null)} onDismiss={() => setToDelete(null)} />
    </div>
  )
}
