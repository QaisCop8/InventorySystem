"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useState } from "react"
import { CalendarPlus, Handshake, Phone, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import {
  ActivityDialog, ActivityTimeline, CRM_DIALOG_CLASS, crmDelete, crmGet, crmPost, errorText, Field, OwnerSelect, SELECT_CLASS,
  type CrmActivity, type CrmSetup,
} from "@/components/crm/crm-shared"

type DealForm = {
  id: number | null; title: string; party: "account" | "lead"; account_id: string; lead_id: string; stage_id: string; amount: string
  expected_close: string; owner_id: string; source_id: string; lost_reason_id: string; notes: string
}

/** نافذة الفرصة البيعية: البيانات + سجل الأنشطة. preset يُعبّأ للفرصة الجديدة (من عميل محتمل أو عمود مرحلة) */
export function DealDialog({ open, dealId, preset, setup, onClose, onChanged }: {
  open: boolean
  dealId: number | null
  preset?: Partial<DealForm> & { lead_name?: string }
  setup: CrmSetup
  onClose: () => void
  onChanged: () => void
}) {
  const [form, setForm] = useState<DealForm | null>(null)
  const [deal, setDeal] = useState<Record<string, any> | null>(null)
  const [activities, setActivities] = useState<CrmActivity[]>([])
  const [leads, setLeads] = useState<{ id: number; name: string; company: string | null; status: string }[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [dirty, setDirty] = useState(false)
  const [confirm, setConfirm] = useState<"delete" | "unsaved" | "activity" | null>(null)
  const [activityOpen, setActivityOpen] = useState<CrmActivity | "new" | null>(null)
  const [activityToDelete, setActivityToDelete] = useState<CrmActivity | null>(null)

  const firstOpenStage = setup.stages.find((stage) => stage.is_active && stage.kind === "open")
  const blank = (): DealForm => ({
    id: null, title: "", party: "account", account_id: "", lead_id: "", stage_id: String(firstOpenStage?.id || ""), amount: "", expected_close: "",
    owner_id: String(setup.me || ""), source_id: "", lost_reason_id: "", notes: "",
  })

  const loadDeal = async (id: number) => {
    const body = await crmGet<{ deal: Record<string, any>; activities: CrmActivity[] }>(`view=deal&id=${id}`)
    const row = body.deal
    setDeal(row); setActivities(body.activities || [])
    setForm({
      id: Number(row.id), title: String(row.title || ""), party: row.account_id ? "account" : "lead", account_id: row.account_id ? String(row.account_id) : "",
      lead_id: row.lead_id ? String(row.lead_id) : "", stage_id: String(row.stage_id), amount: String(Number(row.amount) || ""), expected_close: String(row.expected_close || "").slice(0, 10),
      owner_id: String(row.owner_id || ""), source_id: row.source_id ? String(row.source_id) : "", lost_reason_id: row.lost_reason_id ? String(row.lost_reason_id) : "", notes: String(row.notes || ""),
    })
  }

  useEffect(() => {
    if (!open) return
    setError(""); setNotice(""); setDirty(false); setDeal(null); setActivities([])
    crmGet<{ rows: any[] }>("view=leads").then((body) => setLeads((body.rows || []).filter((row) => row.status !== "lost"))).catch(() => undefined)
    if (dealId) { loadDeal(dealId).catch((cause) => setError(errorText(cause, tr("تعذر تحميل الفرصة")))); return }
    const { lead_name: _ignored, ...values } = preset || {}
    setForm({ ...blank(), ...values, party: values.lead_id ? "lead" : values.party || "account" })
  }, [open, dealId]) // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (values: Partial<DealForm>) => { setForm((current) => (current ? { ...current, ...values } : current)); setDirty(true) }
  const stage = setup.stages.find((row) => String(row.id) === form?.stage_id)

  const save = async () => {
    if (!form) return false
    setSaving(true); setError("")
    try {
      const body = await crmPost<{ id: number }>({
        action: "deal", ...form, account_id: form.party === "account" ? form.account_id : null, lead_id: form.lead_id || (deal?.lead_id ?? null),
      })
      setDirty(false); setNotice(tr("تم حفظ الفرصة"))
      await loadDeal(Number(body.id))
      onChanged()
      return true
    } catch (cause) { setError(errorText(cause, tr("تعذر حفظ الفرصة"))); return false } finally { setSaving(false) }
  }
  const remove = async () => {
    setConfirm(null)
    if (!form?.id) return
    try { await crmDelete("deal", form.id); setDirty(false); onChanged(); onClose() } catch (cause) { setError(errorText(cause, tr("تعذر حذف الفرصة"))) }
  }
  const close = () => { if (dirty) { setConfirm("unsaved"); return } onClose() }
  const reloadActivities = async () => { if (form?.id) { await loadDeal(form.id).catch(() => undefined); onChanged() } }
  const toggle = async (row: CrmActivity) => {
    try { await crmPost({ action: "activity_done", id: row.id, done: !row.done_at }); await reloadActivities() } catch (cause) { setError(errorText(cause, tr("تعذر حفظ النشاط"))) }
  }
  const newActivity = async () => {
    if (!form?.id) { setConfirm("activity"); return }
    setActivityOpen("new")
  }
  const phone = deal?.contact_phone ? String(deal.contact_phone) : ""

  return <>
    <Dialog open={open} onOpenChange={(value) => { if (!value) close() }}>
      <DialogContent dir={appDir()} className={CRM_DIALOG_CLASS} onInteractOutside={(event) => event.preventDefault()}>
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><Handshake className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-base font-bold">{form?.id ? form.title || tr("فرصة بيعية") : tr("فرصة بيعية جديدة")}</DialogTitle>
            {deal && <p className="truncate text-xs text-slate-500">{deal.contact_name}{deal.owner_name ? ` · ${deal.owner_name}` : ""}</p>}
          </div>
          {stage && <span className="rounded-full px-2.5 py-1 text-xs font-bold text-white" style={{ background: stage.color }}>{stage.name}</span>}
        </div>
        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="grid content-start gap-3" data-enter-tab-root="true">
            <FormErrorMessages error={error} />
            {notice && !error && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
            {form && <>
              <Field label={`${tr("عنوان الفرصة")} *`}><Input autoFocus={!form.id} value={form.title} onChange={(event) => patch({ title: event.target.value })} className="h-9" /></Field>
              <div className="grid gap-1.5">
                <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm font-semibold dark:bg-slate-900">
                  {([["account", tr("عميل حالي")], ["lead", tr("عميل محتمل")]] as const).map(([key, label]) =>
                    <button key={key} type="button" onClick={() => patch({ party: key })} className={`flex-1 rounded-md py-1.5 ${form.party === key ? "bg-white text-emerald-700 shadow-sm dark:bg-slate-950" : "text-slate-500"}`}>{label}</button>)}
                </div>
                {form.party === "account"
                  ? <AutoCompleteAccount label="" value={form.account_id} valueMode="id" onValueChange={() => undefined}
                      onAccountSelect={(account) => patch({ account_id: account ? String(account.id) : "" })} requiredTypeValues={[2]} searchAllowedTypeValues={[2]}
                      showCostCenterButton={false} className="w-full" placeholder={tr("ابحث عن العميل")} />
                  : <select value={form.lead_id} onChange={(event) => patch({ lead_id: event.target.value })} className={SELECT_CLASS}>
                      <option value="">{tr("اختر العميل المحتمل")}</option>
                      {leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.name}{lead.company ? ` — ${lead.company}` : ""}</option>)}
                      {preset?.lead_id && !leads.some((lead) => String(lead.id) === preset.lead_id) && <option value={preset.lead_id}>{preset.lead_name || preset.lead_id}</option>}
                    </select>}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={tr("القيمة المتوقعة")}><Input type="number" min="0" dir="ltr" value={form.amount} onChange={(event) => patch({ amount: event.target.value })} className="h-9" /></Field>
                <Field label={tr("تاريخ الإغلاق المتوقع")}><Input type="date" value={form.expected_close} onChange={(event) => patch({ expected_close: event.target.value })} className="h-9" /></Field>
                <Field label={tr("المرحلة")}>
                  <select value={form.stage_id} onChange={(event) => patch({ stage_id: event.target.value })} className={SELECT_CLASS}>
                    {setup.stages.filter((row) => row.is_active || String(row.id) === form.stage_id).map((row) => <option key={row.id} value={row.id}>{row.name} ({row.probability}%)</option>)}
                  </select></Field>
                {stage?.kind === "lost" && <Field label={`${tr("سبب الخسارة")} *`}>
                  <select value={form.lost_reason_id} onChange={(event) => patch({ lost_reason_id: event.target.value })} className={SELECT_CLASS}>
                    <option value="">{tr("اختر السبب")}</option>{setup.lost_reasons.filter((row) => row.is_active).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                  </select></Field>}
                <Field label={tr("المسؤول")}><OwnerSelect users={setup.users} value={form.owner_id} onChange={(owner_id) => patch({ owner_id })} /></Field>
                <Field label={tr("المصدر")}>
                  <select value={form.source_id} onChange={(event) => patch({ source_id: event.target.value })} className={SELECT_CLASS}>
                    <option value="">{tr("غير محدد")}</option>{setup.sources.filter((row) => row.is_active || String(row.id) === form.source_id).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                  </select></Field>
              </div>
              <Field label={tr("ملاحظات")}><textarea value={form.notes} onChange={(event) => patch({ notes: event.target.value })} rows={3} className="w-full rounded-md border bg-white p-2 text-sm dark:bg-slate-950" /></Field>
            </>}
          </div>
          <div className="grid content-start gap-2">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm">{tr("سجل الأنشطة")}</strong>
              <div className="flex gap-1.5">
                {phone && <a href={`tel:${phone}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold hover:bg-slate-50"><Phone className="h-3.5 w-3.5" /><span dir="ltr">{phone}</span></a>}
                <Button size="sm" variant="outline" onClick={() => void newActivity()}><CalendarPlus className="me-1.5 h-4 w-4" />{tr("نشاط جديد")}</Button>
              </div>
            </div>
            <ActivityTimeline rows={activities} onEdit={(row) => setActivityOpen(row)} onToggle={(row) => void toggle(row)} onDelete={(row) => setActivityToDelete(row)} />
          </div>
        </div>
        <div className="flex items-center gap-2 border-t px-4 py-3">
          {form?.id ? <Button variant="ghost" className="text-rose-600 hover:bg-rose-50 hover:text-rose-700" onClick={() => setConfirm("delete")}><Trash2 className="me-1.5 h-4 w-4" />{tr("حذف")}</Button> : null}
          <div className="ms-auto flex gap-2">
            <Button variant="outline" onClick={close}>{tr("إغلاق")}</Button>
            <Button onClick={() => void save()} disabled={saving}>{saving ? tr("جاري الحفظ...") : tr("حفظ")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    <ActivityDialog open={activityOpen != null} activity={activityOpen === "new" ? null : activityOpen} target={form?.id ? { deal_id: form.id, label: form.title } : null}
      setup={setup} onClose={() => setActivityOpen(null)} onSaved={() => { setActivityOpen(null); void reloadActivities() }} />
    <ConfirmDialogYesNo useAppDialog visible={confirm === "delete"} message={tr("هل تريد حذف الفرصة «{0}» وكل أنشطتها؟", form?.title || "")}
      onConfirm={() => void remove()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
    <ConfirmDialogYesNo useAppDialog visible={confirm === "activity"} message={tr("احفظ الفرصة أولاً لإضافة الأنشطة — حفظ الآن؟")}
      onConfirm={async () => { setConfirm(null); if (await save()) setActivityOpen("new") }} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
    <ConfirmDialogYesNo useAppDialog visible={confirm === "unsaved"} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
      onConfirm={async () => { setConfirm(null); if (await save()) onClose() }} onCancel={() => { setConfirm(null); setDirty(false); onClose() }}
      onBack={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
    <ConfirmDialogYesNo useAppDialog visible={activityToDelete != null} message={tr("هل تريد حذف النشاط «{0}»؟", activityToDelete?.subject || "")}
      onConfirm={async () => { const row = activityToDelete; setActivityToDelete(null); if (!row) return; try { await crmDelete("activity", Number(row.id)); await reloadActivities() } catch (cause) { setError(errorText(cause, tr("تعذر الحذف"))) } }}
      onCancel={() => setActivityToDelete(null)} onDismiss={() => setActivityToDelete(null)} />
  </>
}
