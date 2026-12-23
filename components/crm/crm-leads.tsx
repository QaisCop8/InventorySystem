"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CalendarPlus, Handshake, Phone, RefreshCw, Search, Trash2, UserCheck, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { DealDialog } from "@/components/crm/crm-deal-dialog"
import {
  ActivityDialog, ActivityTimeline, CRM_DIALOG_CLASS, crmDelete, crmGet, crmPost, dateTime, errorText, Field, LEAD_STATUS_OPTIONS, LeadStatusBadge, money,
  OwnerSelect, SELECT_CLASS, useCrmSetup, type CrmActivity,
} from "@/components/crm/crm-shared"

type Lead = Record<string, any>
type LeadForm = { id: number | null; name: string; company: string; phone: string; email: string; address: string; source_id: string; owner_id: string; status: string; lost_reason_id: string; notes: string }
const str = (value: unknown) => (value == null ? "" : String(value))

// العملاء المحتملون: كل شخص أبدى اهتماماً (اتصال، فيسبوك، زيارة…) قبل أن يصبح عميلاً — تواصل وسجّل المتابعات، افتح له فرصة بيعية،
// ثم «تحويل إلى عميل» ينشئ بطاقة عميل حقيقية بحساب ذمم.
export default function CrmLeads() {
  const { setup, setupError } = useCrmSetup()
  const [rows, setRows] = useState<Lead[]>([])
  const [filters, setFilters] = useState({ search: "", status: "", owner_id: "", source_id: "" })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [form, setForm] = useState<LeadForm | null>(null)
  const [detail, setDetail] = useState<{ lead: Lead; activities: CrmActivity[]; deals: Lead[] } | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState("")
  const [dirty, setDirty] = useState(false)
  const [confirm, setConfirm] = useState<"delete" | "unsaved" | "convert" | null>(null)
  const [activityOpen, setActivityOpen] = useState<CrmActivity | "new" | null>(null)
  const [activityToDelete, setActivityToDelete] = useState<CrmActivity | null>(null)
  const [deal, setDeal] = useState<{ id: number | null } | null>(null)
  const pendingRef = useRef<(() => void) | null>(null)
  const patch = (values: Partial<LeadForm>) => { setForm((current) => (current ? { ...current, ...values } : current)); setDirty(true) }

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ view: "leads", ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)) })
      setRows((await crmGet<{ rows: Lead[] }>(query.toString())).rows || [])
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل العملاء المحتملين"))) } finally { setLoading(false) }
  }, [filters])
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const loadDetail = async (id: number) => {
    const body = await crmGet<{ lead: Lead; activities: CrmActivity[]; deals: Lead[] }>(`view=lead&id=${id}`)
    setDetail(body)
    const lead = body.lead
    setForm({ id: Number(lead.id), name: str(lead.name), company: str(lead.company), phone: str(lead.phone), email: str(lead.email), address: str(lead.address),
      source_id: str(lead.source_id), owner_id: str(lead.owner_id), status: str(lead.status), lost_reason_id: str(lead.lost_reason_id), notes: str(lead.notes) })
  }
  const open = (lead: Lead | null) => {
    setFormError(""); setNotice(""); setDirty(false); setDetail(null)
    if (!lead) { setForm({ id: null, name: "", company: "", phone: "", email: "", address: "", source_id: "", owner_id: String(setup.me || ""), status: "new", lost_reason_id: "", notes: "" }); return }
    loadDetail(Number(lead.id)).catch((cause) => setFormError(errorText(cause, tr("تعذر تحميل العميل المحتمل"))))
  }
  const save = async () => {
    if (!form) return false
    setSaving(true); setFormError("")
    try {
      const body = await crmPost<{ id: number }>({ action: "lead", ...form })
      setDirty(false); setNotice(tr("تم حفظ العميل المحتمل {0}", form.name))
      await loadDetail(Number(body.id)); void load()
      return true
    } catch (cause) { setFormError(errorText(cause, tr("تعذر حفظ العميل المحتمل"))); return false } finally { setSaving(false) }
  }
  const remove = async () => {
    setConfirm(null)
    if (!form?.id) return
    try { await crmDelete("lead", form.id); setDirty(false); setForm(null); setNotice(tr("تم الحذف")); void load() }
    catch (cause) { setFormError(errorText(cause, tr("تعذر الحذف"))) }
  }
  const convert = async () => {
    setConfirm(null)
    if (!form?.id) return
    setSaving(true); setFormError("")
    try {
      const body = await crmPost<{ code: string; name: string }>({ action: "lead_convert", id: form.id })
      setNotice(tr("تم إنشاء العميل {0} — {1}", body.code, body.name))
      await loadDetail(form.id); void load()
    } catch (cause) { setFormError(errorText(cause, tr("تعذر التحويل إلى عميل"))) } finally { setSaving(false) }
  }
  const guarded = (action: () => void) => {
    if (form && dirty) { pendingRef.current = action; setConfirm("unsaved"); return }
    action()
  }
  useNavigationGuard(() => Boolean(form) && dirty && !saving, (continueNavigation) => { pendingRef.current = continueNavigation; setConfirm("unsaved") })
  const reloadDetail = async () => { if (form?.id) { await loadDetail(form.id).catch(() => undefined); void load() } }
  const toggle = async (row: CrmActivity) => {
    try { await crmPost({ action: "activity_done", id: row.id, done: !row.done_at }); await reloadDetail() } catch (cause) { setFormError(errorText(cause, tr("تعذر حفظ النشاط"))) }
  }

  const stats = useMemo(() => [
    { label: tr("الكل"), value: String(rows.length) },
    { label: tr("جديد"), value: String(rows.filter((row) => row.status === "new").length) },
    { label: tr("قيد المتابعة"), value: String(rows.filter((row) => row.status === "contacted" || row.status === "qualified").length) },
    { label: tr("أصبحوا عملاء"), value: String(rows.filter((row) => row.status === "converted").length) },
  ], [rows])
  const converted = form?.status === "converted"
  const statusOptions = LEAD_STATUS_OPTIONS.filter((option) => option.id !== "converted" || converted)

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("العملاء المحتملون")} icon={UserPlus} category={tr("إدارة علاقات العملاء CRM")}
        subtitle={tr("كل من أبدى اهتماماً قبل أن يشتري — تابعه، افتح له فرصة بيعية، ثم حوّله إلى عميل بضغطة")}
        addLabel={tr("عميل محتمل جديد")} onNew={() => guarded(() => open(null))}
        actions={<Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>} />
      <FormErrorMessages error={error || setupError} />
      {notice && !form && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <VoucherStats stats={stats} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] items-end gap-2 rounded-2xl border bg-white p-3 dark:bg-slate-950">
        <div className="col-span-full grid gap-1 min-[560px]:col-span-2"><Label>{tr("بحث")}</Label>
          <Input value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") void load() }}
            placeholder={tr("الاسم، الشركة، الهاتف أو البريد")} className="h-9" /></div>
        <div className="grid gap-1"><Label>{tr("الحالة")}</Label>
          <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{LEAD_STATUS_OPTIONS.map((option) => <option key={option.id} value={option.id}>{tr(option.name)}</option>)}
          </select></div>
        <div className="grid gap-1"><Label>{tr("المصدر")}</Label>
          <select value={filters.source_id} onChange={(event) => setFilters({ ...filters, source_id: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{setup.sources.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></div>
        <div className="grid gap-1"><Label>{tr("المسؤول")}</Label><OwnerSelect users={setup.users} value={filters.owner_id} onChange={(owner_id) => setFilters({ ...filters, owner_id })} all={tr("الكل")} /></div>
        <Button data-report-apply className="h-9" onClick={() => void load()} disabled={loading}><Search className="me-2 h-4 w-4" />{tr("بحث")}</Button>
      </div>
      <ReportGrid rows={rows} exportFileName={tr("العملاء المحتملون")} emptyText={tr("لا عملاء محتملين — اضغط «عميل محتمل جديد»")}
        onRowDoubleClick={(row: Lead) => guarded(() => open(row))} onRowEnter={(row: Lead) => guarded(() => open(row))}
        columns={[
          { key: "name", label: tr("الاسم"), width: "*", minWidth: 170 },
          { key: "company", label: tr("الشركة"), width: 150 },
          { key: "phone", label: tr("الهاتف"), width: 120 },
          { key: "status", label: tr("الحالة"), width: 110, value: (row: Lead) => tr(LEAD_STATUS_OPTIONS.find((option) => option.id === row.status)?.name || ""), render: (row: Lead) => <LeadStatusBadge status={row.status} /> },
          { key: "source_name", label: tr("المصدر"), width: 120 },
          { key: "owner_name", label: tr("المسؤول"), width: 120 },
          { key: "next_activity_at", label: tr("المتابعة القادمة"), width: 140, value: (row: Lead) => dateTime(row.next_activity_at) },
          { key: "deals_count", label: tr("الفرص"), type: "number", width: 70 },
          { key: "created_at", label: tr("تاريخ الإضافة"), width: 105, value: (row: Lead) => str(row.created_at).slice(0, 10) },
        ]} />

      <Dialog open={Boolean(form)} onOpenChange={(value) => { if (!value) guarded(() => { setForm(null); setDirty(false) }) }}>
        <DialogContent className={`${CRM_DIALOG_CLASS} max-w-5xl`} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <div className="flex items-center gap-3 border-b px-4 py-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><UserPlus className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-base font-bold">{form?.id ? form.name : tr("عميل محتمل جديد")}</DialogTitle>
              {detail?.lead.account_code && <p className="text-xs text-emerald-700">{tr("العميل: ")}{detail.lead.account_code} — {detail.lead.account_name}</p>}
            </div>
            {form?.id ? <LeadStatusBadge status={form.status} /> : null}
          </div>
          <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="grid content-start gap-3" data-enter-tab-root="true">
              <FormErrorMessages error={formError} />
              {notice && !formError && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
              {form && <div className="grid gap-3 sm:grid-cols-2">
                <Field label={`${tr("الاسم")} *`}><Input autoFocus={!form.id} value={form.name} onChange={(event) => patch({ name: event.target.value })} className="h-9" /></Field>
                <Field label={tr("الشركة")}><Input value={form.company} onChange={(event) => patch({ company: event.target.value })} className="h-9" /></Field>
                <Field label={tr("الهاتف")}><Input dir="ltr" inputMode="tel" value={form.phone} onChange={(event) => patch({ phone: event.target.value })} className="h-9" /></Field>
                <Field label={tr("البريد الإلكتروني")}><Input dir="ltr" type="email" value={form.email} onChange={(event) => patch({ email: event.target.value })} className="h-9" /></Field>
                <Field label={tr("العنوان")} wide><Input value={form.address} onChange={(event) => patch({ address: event.target.value })} className="h-9" /></Field>
                <Field label={tr("المصدر")}>
                  <select value={form.source_id} onChange={(event) => patch({ source_id: event.target.value })} className={SELECT_CLASS}>
                    <option value="">{tr("غير محدد")}</option>{setup.sources.filter((row) => row.is_active || String(row.id) === form.source_id).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                  </select></Field>
                <Field label={tr("المسؤول")}><OwnerSelect users={setup.users} value={form.owner_id} onChange={(owner_id) => patch({ owner_id })} /></Field>
                <Field label={tr("الحالة")}>
                  <select value={form.status} disabled={converted} onChange={(event) => patch({ status: event.target.value })} className={SELECT_CLASS}>
                    {statusOptions.map((option) => <option key={option.id} value={option.id}>{tr(option.name)}</option>)}
                  </select></Field>
                {form.status === "lost" && <Field label={`${tr("سبب الخسارة")} *`}>
                  <select value={form.lost_reason_id} onChange={(event) => patch({ lost_reason_id: event.target.value })} className={SELECT_CLASS}>
                    <option value="">{tr("اختر السبب")}</option>{setup.lost_reasons.filter((row) => row.is_active).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                  </select></Field>}
                <Field label={tr("ملاحظات")} wide><textarea value={form.notes} onChange={(event) => patch({ notes: event.target.value })} rows={3} className="w-full rounded-md border bg-white p-2 text-sm dark:bg-slate-950" /></Field>
              </div>}
              {form?.id && detail && <div className="grid gap-2">
                <div className="flex items-center justify-between"><strong className="text-sm">{tr("الفرص البيعية")}</strong>
                  <Button size="sm" variant="outline" onClick={() => setDeal({ id: null })}><Handshake className="me-1.5 h-4 w-4" />{tr("فرصة جديدة")}</Button></div>
                {detail.deals.length ? <ul className="grid gap-1.5">{detail.deals.map((row) => <li key={row.id}>
                  <button type="button" onClick={() => setDeal({ id: Number(row.id) })} className="flex w-full items-center gap-2 rounded-xl border bg-white px-3 py-2 text-start text-sm hover:bg-slate-50 dark:bg-slate-950">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: row.stage_color }} />
                    <span className="min-w-0 flex-1 truncate font-semibold">{row.title}</span>
                    <span className="text-xs text-slate-500">{row.stage_name}</span>
                    <b className="text-emerald-700" dir="ltr">{money(row.amount)}</b>
                  </button></li>)}</ul>
                  : <p className="text-xs text-slate-500">{tr("لا فرص بعد")}</p>}
              </div>}
            </div>
            <div className="grid content-start gap-2">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-sm">{tr("سجل الأنشطة")}</strong>
                <div className="flex gap-1.5">
                  {form?.phone && <a href={`tel:${form.phone}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold hover:bg-slate-50"><Phone className="h-3.5 w-3.5" /><span dir="ltr">{form.phone}</span></a>}
                  <Button size="sm" variant="outline" disabled={!form?.id} onClick={() => setActivityOpen("new")}><CalendarPlus className="me-1.5 h-4 w-4" />{tr("نشاط جديد")}</Button>
                </div>
              </div>
              {form?.id ? <ActivityTimeline rows={detail?.activities || []} onEdit={(row) => setActivityOpen(row)} onToggle={(row) => void toggle(row)} onDelete={(row) => setActivityToDelete(row)} />
                : <p className="rounded-xl border border-dashed p-4 text-center text-sm text-slate-500">{tr("احفظ العميل المحتمل أولاً ثم سجّل الاتصالات والمتابعات")}</p>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
            {form?.id && !converted ? <Button variant="ghost" className="text-rose-600 hover:bg-rose-50 hover:text-rose-700" onClick={() => setConfirm("delete")}><Trash2 className="me-1.5 h-4 w-4" />{tr("حذف")}</Button> : null}
            {form?.id && !converted ? <Button variant="outline" className="border-emerald-300 text-emerald-700" disabled={saving} onClick={() => guarded(() => setConfirm("convert"))}><UserCheck className="me-1.5 h-4 w-4" />{tr("تحويل إلى عميل")}</Button> : null}
            <div className="ms-auto flex gap-2">
              <Button variant="outline" onClick={() => guarded(() => { setForm(null); setDirty(false) })}>{tr("إغلاق")}</Button>
              <Button onClick={() => void save()} disabled={saving}>{saving ? tr("جاري الحفظ...") : tr("حفظ")}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <DealDialog open={deal != null} dealId={deal?.id ?? null} setup={setup}
        preset={form?.id ? (detail?.lead.account_id ? { party: "account", account_id: String(detail.lead.account_id), lead_id: String(form.id), source_id: form.source_id, title: form.company || form.name }
          : { lead_id: String(form.id), lead_name: form.name, source_id: form.source_id, title: form.company || form.name }) : undefined}
        onClose={() => setDeal(null)} onChanged={() => void reloadDetail()} />
      <ActivityDialog open={activityOpen != null} activity={activityOpen === "new" ? null : activityOpen} target={form?.id ? { lead_id: form.id, label: form.name } : null}
        setup={setup} onClose={() => setActivityOpen(null)} onSaved={() => { setActivityOpen(null); void reloadDetail() }} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "delete"} message={tr("هل تريد حذف العميل المحتمل {0}؟", form?.name || "")} busy={saving}
        onConfirm={() => void remove()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "convert"} message={tr("سيُنشأ عميل جديد «{0}» بحساب ذمم — متابعة؟", form?.company ? `${form.name} - ${form.company}` : form?.name || "")} busy={saving}
        onConfirm={() => void convert()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={activityToDelete != null} message={tr("هل تريد حذف النشاط «{0}»؟", activityToDelete?.subject || "")}
        onConfirm={async () => { const row = activityToDelete; setActivityToDelete(null); if (!row) return; try { await crmDelete("activity", Number(row.id)); await reloadDetail() } catch (cause) { setFormError(errorText(cause, tr("تعذر الحذف"))) } }}
        onCancel={() => setActivityToDelete(null)} onDismiss={() => setActivityToDelete(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "unsaved"} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
        onConfirm={async () => { setConfirm(null); const saved = await save(); const action = pendingRef.current; pendingRef.current = null; if (saved) action?.() }}
        onCancel={() => { setConfirm(null); setDirty(false); const action = pendingRef.current; pendingRef.current = null; action?.() }}
        onBack={() => { setConfirm(null); pendingRef.current = null }} onDismiss={() => { setConfirm(null); pendingRef.current = null }} />
    </div>
  )
}
