"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Building2, Gauge, History, Home, Loader2, Pencil, Plus, RefreshCw, Save, Search, Trash2, Users, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { formatAmount } from "@/lib/decimals"
import { useNavigationGuard } from "@/lib/navigation-guard"
import {
  errorText, EVENT_OPTIONS, MUN_DIALOG_CLASS, MUN_SMALL_DIALOG_CLASS, munDelete, munGet, munPost, MunStatusBadge, MunTabs, optionName, SELECT_CLASS,
  SUBSCRIPTION_STATUS_OPTIONS, useMunSetup, zoneLabel,
} from "@/components/municipalities/mun-shared"

// المواطنون والاشتراكات (lib/municipalities.ts): بطاقة مواطن واحدة تجمع عقاراته واشتراكاته في كل الخدمات والعدادات والأرصدة والحركات
// (بدل شاشات الشامل المنفصلة لكل خدمة). كل اشتراك جديد ينشئ مشتركاً بحساب ذمم خاص تُصدر عليه الفواتير.
type CitizenRow = { id: number; code: string; kind: string; national_id: string | null; name: string; phone: string | null; town: string | null; neighbourhood: string | null; services: string | null; subscription_count: number; balance: number; is_active: boolean }
type CitizenForm = { id: number | null; code: string; kind: "person" | "institution"; national_id: string; name: string; name_en: string; phone: string; phone2: string; email: string; zone_id: string; address: string; notes: string; is_active: boolean }
type Subscription = Record<string, any>
type Premise = Record<string, any>
type SubForm = { id: number | null; service_id: string; premise_id: string; category_id: string; zone_id: string; route_order: string; collector_id: string; legacy_ref: string; avg_consumption: string; start_date: string; code: string; notes: string }
type PremiseForm = { id: number | null; description: string; zone_id: string; basin_no: string; parcel_no: string; building_no: string; category_id: string; address: string }
type EventForm = { kind: string; event_date: string; reason: string; fee: string; meter_id: string; reading: string; old_reading: string; old_meter_damaged: boolean }

const today = () => new Date().toISOString().slice(0, 10)
const emptyCitizen = (): CitizenForm => ({ id: null, code: "", kind: "person", national_id: "", name: "", name_en: "", phone: "", phone2: "", email: "", zone_id: "", address: "", notes: "", is_active: true })
const emptyPremise = (): PremiseForm => ({ id: null, description: "", zone_id: "", basin_no: "", parcel_no: "", building_no: "", category_id: "", address: "" })
const str = (value: unknown) => (value == null ? "" : String(value))
const METER_EVENTS = new Set(["install_meter", "change_meter", "remove_meter", "prepaid"])

export default function MunCitizens() {
  const { setup, setupError } = useMunSetup()
  const [rows, setRows] = useState<CitizenRow[]>([])
  const [filters, setFilters] = useState({ search: "", service_id: "", zone_id: "", status: "" })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<CitizenForm>(emptyCitizen)
  const [detail, setDetail] = useState<{ premises: Premise[]; subscriptions: Subscription[]; events: any[]; balance: number }>({ premises: [], subscriptions: [], events: [], balance: 0 })
  const [tab, setTab] = useState<"subscriptions" | "premises" | "events">("subscriptions")
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState("")
  const [confirm, setConfirm] = useState<null | "delete" | "unsaved" | "delete-premise">(null)
  const pendingRef = useRef<(() => void) | null>(null)

  const [subForm, setSubForm] = useState<SubForm | null>(null)
  const [premiseForm, setPremiseForm] = useState<PremiseForm | null>(null)
  const [eventFor, setEventFor] = useState<Subscription | null>(null)
  const [eventForm, setEventForm] = useState<EventForm>({ kind: "", event_date: today(), reason: "", fee: "", meter_id: "", reading: "", old_reading: "", old_meter_damaged: false })
  const [stockMeters, setStockMeters] = useState<any[]>([])
  const [collectors, setCollectors] = useState<{ id: number; code: string; name: string }[]>([])
  const [subError, setSubError] = useState("")

  const loadList = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ view: "citizens", ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)) })
      setRows((await munGet<{ rows: CitizenRow[] }>(query.toString())).rows || [])
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل المواطنين"))) } finally { setLoading(false) }
  }, [filters])
  useEffect(() => { void loadList() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { munGet<{ rows: any[] }>("view=collectors").then((body) => setCollectors(body.rows || [])).catch(() => undefined) }, [])

  const openCitizen = useCallback(async (id: number) => {
    setFormError("")
    try {
      const citizen = (await munGet<{ citizen: any }>(`view=citizen&id=${id}`)).citizen
      setForm({
        id: Number(citizen.id), code: str(citizen.code), kind: citizen.kind === "institution" ? "institution" : "person", national_id: str(citizen.national_id),
        name: str(citizen.name), name_en: str(citizen.name_en), phone: str(citizen.phone), phone2: str(citizen.phone2), email: str(citizen.email),
        zone_id: str(citizen.zone_id), address: str(citizen.address), notes: str(citizen.notes), is_active: citizen.is_active !== false,
      })
      setDetail({ premises: citizen.premises || [], subscriptions: citizen.subscriptions || [], events: citizen.events || [], balance: Number(citizen.balance) || 0 })
      setDirty(false); setOpen(true)
    } catch (cause) { (open ? setFormError : setError)(errorText(cause, tr("تعذر فتح بطاقة المواطن"))) }
  }, [open])

  const startNew = () => {
    setForm(emptyCitizen()); setDetail({ premises: [], subscriptions: [], events: [], balance: 0 }); setTab("subscriptions"); setDirty(false); setFormError(""); setOpen(true)
  }
  const patch = (next: Partial<CitizenForm>) => { setForm((current) => ({ ...current, ...next })); setDirty(true) }

  const save = async () => {
    setSaving(true); setFormError(""); setNotice("")
    try {
      const body = await munPost<{ id: number; code: string }>({ action: "citizen", ...form, zone_id: Number(form.zone_id) || null })
      setNotice(tr("تم حفظ المواطن {0}", body.code))
      setDirty(false)
      await openCitizen(body.id)
      void loadList()
      return true
    } catch (cause) { setFormError(errorText(cause, tr("تعذر حفظ المواطن"))); return false } finally { setSaving(false) }
  }
  const remove = async () => {
    setConfirm(null)
    if (!form.id) return
    setSaving(true)
    try { await munDelete("citizen", form.id); setDirty(false); setOpen(false); setNotice(tr("تم حذف المواطن {0}", form.code)); void loadList() }
    catch (cause) { setFormError(errorText(cause, tr("تعذر حذف المواطن"))) } finally { setSaving(false) }
  }

  const currentIndex = form.id ? rows.findIndex((row) => row.id === form.id) : -1
  const guarded = (action: () => void) => {
    if (open && dirty) { pendingRef.current = action; setConfirm("unsaved"); return }
    action()
  }
  const navigate = (where: "first" | "previous" | "next" | "last") => {
    if (!rows.length) return
    let index = where === "first" ? 0 : where === "last" ? rows.length - 1 : currentIndex
    if (where === "previous") index = currentIndex < 0 ? rows.length - 1 : currentIndex - 1
    if (where === "next") { if (currentIndex < 0) return; index = currentIndex + 1 }
    const target = rows[index]
    if (target) guarded(() => void openCitizen(target.id))
  }
  useNavigationGuard(() => open && dirty && !saving, (continueNavigation) => { pendingRef.current = continueNavigation; setConfirm("unsaved") })

  // ---------- الاشتراك ----------
  const editSubscription = (sub: Subscription | null) => {
    setSubError("")
    setSubForm(sub ? {
      id: Number(sub.id), service_id: str(sub.service_id), premise_id: str(sub.premise_id), category_id: str(sub.category_id), zone_id: str(sub.zone_id),
      route_order: str(sub.route_order), collector_id: str(sub.collector_id), legacy_ref: str(sub.legacy_ref), avg_consumption: str(sub.avg_consumption),
      start_date: str(sub.start_date).slice(0, 10), code: str(sub.code), notes: str(sub.notes),
    } : {
      id: null, service_id: "", premise_id: detail.premises.length === 1 ? str(detail.premises[0].id) : "", category_id: str(setup.categories[0]?.id ?? ""),
      zone_id: form.zone_id, route_order: "", collector_id: "", legacy_ref: "", avg_consumption: "", start_date: today(), code: "", notes: "",
    })
  }
  const saveSubscription = async () => {
    if (!subForm || !form.id) return
    setSaving(true); setSubError("")
    try {
      const body = await munPost<{ id: number; code: string }>({ action: "subscription", citizen_id: form.id, ...subForm })
      setSubForm(null); setNotice(subForm.id ? tr("تم حفظ الاشتراك {0}", body.code) : tr("تم إنشاء الاشتراك {0} وحساب المشترك", body.code))
      await openCitizen(form.id); void loadList()
    } catch (cause) { setSubError(errorText(cause, tr("تعذر حفظ الاشتراك"))) } finally { setSaving(false) }
  }

  // ---------- العقار ----------
  const savePremise = async () => {
    if (!premiseForm || !form.id) return
    setSaving(true); setSubError("")
    try {
      await munPost({ action: "premise", citizen_id: form.id, ...premiseForm })
      setPremiseForm(null); await openCitizen(form.id)
    } catch (cause) { setSubError(errorText(cause, tr("تعذر حفظ العقار"))) } finally { setSaving(false) }
  }
  const deletePremise = async () => {
    setConfirm(null)
    if (!premiseForm?.id || !form.id) return
    setSaving(true)
    try { await munDelete("premise", premiseForm.id); setPremiseForm(null); await openCitizen(form.id) }
    catch (cause) { setSubError(errorText(cause, tr("تعذر حذف العقار"))) } finally { setSaving(false) }
  }

  // ---------- الحركات ----------
  const openEvent = (sub: Subscription, kind: string) => {
    setSubError(""); setEventFor(sub)
    setEventForm({ kind, event_date: today(), reason: "", fee: "", meter_id: "", reading: "", old_reading: sub.last_reading != null ? str(sub.last_reading) : "", old_meter_damaged: false })
    setStockMeters([])
    if (kind === "install_meter" || kind === "change_meter") {
      munGet<{ rows: any[] }>(`view=meters&status=stock&service_id=${sub.service_id}`).then((body) => setStockMeters(body.rows || [])).catch(() => undefined)
    }
  }
  const saveEvent = async () => {
    if (!eventFor || !form.id) return
    setSaving(true); setSubError("")
    try {
      await munPost({ action: "event", subscription_id: eventFor.id, ...eventForm })
      setNotice(tr("تم تسجيل «{0}» على الاشتراك {1}", optionName(EVENT_OPTIONS, eventForm.kind), eventFor.code))
      setEventFor(null); await openCitizen(form.id)
    } catch (cause) { setSubError(errorText(cause, tr("تعذر تسجيل الحركة"))) } finally { setSaving(false) }
  }
  const eventChoices = (sub: Subscription) => {
    const metered = sub.service_kind === "metered"
    const hasMeter = Boolean(sub.meter_id)
    return EVENT_OPTIONS.filter((option) => {
      if (option.id === "category" || sub.status === "closed") return false
      if (!metered && METER_EVENTS.has(option.id)) return false
      if (option.id === "install_meter") return !hasMeter
      if (option.id === "change_meter" || option.id === "remove_meter") return hasMeter
      if (option.id === "connect") return ["not_connected", "disconnected", "stopped"].includes(sub.status)
      if (option.id === "disconnect") return ["connected", "prepaid"].includes(sub.status)
      if (option.id === "stop") return ["connected", "disconnected", "prepaid"].includes(sub.status)
      if (option.id === "prepaid") return ["connected", "disconnected", "stopped"].includes(sub.status)
      return true
    })
  }

  const stats = useMemo(() => [
    { label: tr("عدد المواطنين"), value: String(rows.length) },
    { label: tr("عدد الاشتراكات"), value: String(rows.reduce((sum, row) => sum + row.subscription_count, 0)) },
    { label: tr("المستحق على المواطنين"), value: formatAmount(rows.reduce((sum, row) => sum + Math.max(0, row.balance), 0)) },
    { label: tr("مواطنون عليهم ذمم"), value: String(rows.filter((row) => row.balance > 0.005).length) },
  ], [rows])

  const field = (label: string, input: React.ReactNode, wide = false) => (
    <div className={`grid gap-1 ${wide ? "col-span-full min-[560px]:col-span-2" : ""}`}><Label>{label}</Label>{input}</div>
  )
  const zoneSelect = (value: string, onChange: (value: string) => void) => (
    <select value={value} onChange={(event) => onChange(event.target.value)} className={SELECT_CLASS}>
      <option value="">{tr("بدون")}</option>
      {setup.zones.filter((zone) => zone.is_active || String(zone.id) === value).map((zone) => <option key={zone.id} value={zone.id}>{zoneLabel(zone)}</option>)}
    </select>
  )
  const categorySelect = (value: string, onChange: (value: string) => void, allowEmpty = false) => (
    <select value={value} onChange={(event) => onChange(event.target.value)} className={SELECT_CLASS}>
      {allowEmpty ? <option value="">{tr("بدون")}</option> : !value && <option value="">{tr("اختر الفئة")}</option>}
      {setup.categories.filter((cat) => cat.is_active || String(cat.id) === value).map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
    </select>
  )
  const subService = subForm ? setup.services.find((service) => String(service.id) === subForm.service_id) : undefined
  const needsNewMeter = eventForm.kind === "install_meter" || eventForm.kind === "change_meter"
  const removesMeter = eventForm.kind === "change_meter" || eventForm.kind === "remove_meter"

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("المواطنون والاشتراكات")} icon={Users} category={tr("البلديات")}
        subtitle={tr("بطاقة واحدة لكل مواطن: عقاراته واشتراكاته في المياه والكهرباء والغاز والنفايات والرسوم، العدادات والأرصدة والحركات")}
        addLabel={tr("مواطن جديد")} onNew={() => guarded(startNew)}
        actions={<Button variant="outline" onClick={() => void loadList()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>} />
      <FormErrorMessages error={error || setupError} />
      {notice && !open && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <VoucherStats stats={stats} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] items-end gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
        <div className="col-span-full grid gap-1 min-[560px]:col-span-2"><Label>{tr("بحث")}</Label>
          <Input value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") void loadList() }}
            placeholder={tr("الاسم، رقم الهوية، الهاتف، رقم الاشتراك، رقم العداد")} className="h-9" /></div>
        <div className="grid gap-1"><Label>{tr("الخدمة")}</Label>
          <select value={filters.service_id} onChange={(event) => setFilters({ ...filters, service_id: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{setup.services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
          </select></div>
        <div className="grid gap-1"><Label>{tr("المنطقة")}</Label>
          <select value={filters.zone_id} onChange={(event) => setFilters({ ...filters, zone_id: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{setup.zones.map((zone) => <option key={zone.id} value={zone.id}>{zoneLabel(zone)}</option>)}
          </select></div>
        <div className="grid gap-1"><Label>{tr("حالة الاشتراك")}</Label>
          <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{SUBSCRIPTION_STATUS_OPTIONS.map((option) => <option key={option.id} value={option.id}>{tr(option.name)}</option>)}
          </select></div>
        <Button data-report-apply className="h-9" onClick={() => void loadList()} disabled={loading}><Search className="me-2 h-4 w-4" />{tr("بحث")}</Button>
      </div>
      <ReportGrid rows={rows} exportFileName={tr("المواطنون والاشتراكات")} emptyText={tr("لا يوجد مواطنون — اضغط «مواطن جديد» أو استورد المشتركين من Excel")}
        onRowDoubleClick={(row: CitizenRow) => void openCitizen(row.id)} onRowEnter={(row: CitizenRow) => void openCitizen(row.id)}
        rowClassName={(row: CitizenRow) => (row.is_active ? undefined : "opacity-60")}
        columns={[
          { key: "code", label: tr("رقم المواطن"), width: 100 },
          { key: "name", label: tr("الاسم"), width: "*", minWidth: 200 },
          { key: "national_id", label: tr("رقم الهوية"), width: 120 },
          { key: "phone", label: tr("الهاتف"), width: 120 },
          { key: "town", label: tr("المنطقة"), width: 170, value: (row: CitizenRow) => zoneLabel({ town: row.town || "", neighbourhood: row.neighbourhood }) },
          { key: "services", label: tr("الخدمات"), width: 200 },
          { key: "subscription_count", label: tr("الاشتراكات"), type: "number", decimals: 0, width: 90, total: true },
          { key: "balance", label: tr("الرصيد"), type: "number", width: 120, total: true },
        ]} />

      <Dialog open={open} onOpenChange={(value) => { if (!value) guarded(() => { setOpen(false); setDirty(false) }) }}>
        <DialogContent className={MUN_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <UniversalToolbar currentRecord={currentIndex >= 0 ? currentIndex + 1 : rows.length + 1} totalRecords={rows.length} isNewRecord={!form.id}
            onNew={() => guarded(startNew)} onSave={() => void save()} onDelete={() => setConfirm("delete")}
            onFirst={() => navigate("first")} onPrevious={() => navigate("previous")} onNext={() => navigate("next")} onLast={() => navigate("last")}
            isSaving={saving} canSave={!saving} canDelete={Boolean(form.id)} isFirstRecord={currentIndex === 0} isLastRecord={currentIndex < 0 || currentIndex === rows.length - 1} />
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 sm:p-4 *:shrink-0" data-enter-tab-root="true">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-bold"><Users className="h-5 w-5 text-emerald-600" />
              {form.id ? `${form.code} — ${form.name}` : tr("مواطن جديد")}
              {form.id ? <span className={`rounded-full px-2.5 py-0.5 text-sm ${detail.balance > 0.005 ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>{tr("الرصيد")}: {formatAmount(detail.balance)}</span> : null}
            </DialogTitle>
            <FormErrorMessages error={formError} />
            {notice && !formError && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
            <section className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))] gap-3 rounded-xl border bg-white p-3 dark:bg-slate-950 sm:p-4">
              {field(tr("رقم المواطن"), <Input value={form.code} onChange={(event) => patch({ code: event.target.value })} placeholder={tr("تلقائي")} className="h-9" />)}
              {field(tr("النوع"), <select value={form.kind} onChange={(event) => patch({ kind: event.target.value as CitizenForm["kind"] })} className={SELECT_CLASS}>
                <option value="person">{tr("فرد")}</option><option value="institution">{tr("مؤسسة")}</option></select>)}
              {field(`${form.kind === "person" ? tr("رقم الهوية") : tr("رقم المشتغل / التسجيل")}${form.kind === "person" ? " *" : ""}`,
                <Input dir="ltr" value={form.national_id} onChange={(event) => patch({ national_id: event.target.value })} className="h-9" />)}
              {field(`${tr("الاسم")} *`, <Input value={form.name} onChange={(event) => patch({ name: event.target.value })} className="h-9" />, true)}
              {field(tr("الاسم بالإنجليزية"), <Input dir="ltr" value={form.name_en} onChange={(event) => patch({ name_en: event.target.value })} className="h-9" />)}
              {field(tr("الهاتف"), <Input dir="ltr" value={form.phone} onChange={(event) => patch({ phone: event.target.value })} className="h-9" />)}
              {field(tr("هاتف آخر"), <Input dir="ltr" value={form.phone2} onChange={(event) => patch({ phone2: event.target.value })} className="h-9" />)}
              {field(tr("البريد الإلكتروني"), <Input dir="ltr" type="email" value={form.email} onChange={(event) => patch({ email: event.target.value })} className="h-9" />)}
              {field(tr("المنطقة"), zoneSelect(form.zone_id, (value) => patch({ zone_id: value })))}
              {field(tr("العنوان"), <Input value={form.address} onChange={(event) => patch({ address: event.target.value })} className="h-9" />, true)}
              {field(tr("ملاحظات"), <Input value={form.notes} onChange={(event) => patch({ notes: event.target.value })} className="h-9" />, true)}
              <label className="flex h-9 items-center gap-2 self-end text-sm font-semibold">
                <input type="checkbox" checked={form.is_active} onChange={(event) => patch({ is_active: event.target.checked })} className="h-4 w-4" />{tr("فعّال")}</label>
            </section>

            {!form.id ? <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:bg-slate-900 dark:text-slate-300">{tr("احفظ المواطن لإضافة العقارات والاشتراكات")}</p> : <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <MunTabs value={tab} onChange={setTab} tabs={[
                  { key: "subscriptions", label: tr("الاشتراكات"), count: detail.subscriptions.length },
                  { key: "premises", label: tr("العقارات"), count: detail.premises.length },
                  { key: "events", label: tr("سجل الحركات"), count: detail.events.length },
                ]} />
                {tab === "subscriptions" && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => editSubscription(null)}><Plus className="me-1 h-4 w-4" />{tr("اشتراك جديد")}</Button>}
                {tab === "premises" && <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => { setSubError(""); setPremiseForm({ ...emptyPremise(), zone_id: form.zone_id }) }}><Plus className="me-1 h-4 w-4" />{tr("عقار جديد")}</Button>}
              </div>

              {tab === "subscriptions" && <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {detail.subscriptions.map((sub) => (
                  <article key={sub.id} className={`grid gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950 ${sub.status === "closed" ? "opacity-60" : ""}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div><div className="flex items-center gap-2 font-bold">{sub.service_kind === "metered" ? <Gauge className="h-4 w-4 text-emerald-600" /> : <Zap className="h-4 w-4 text-emerald-600" />}{sub.service_name}</div>
                        <div className="text-xs text-muted-foreground">{tr("رقم الاشتراك")}: <span dir="ltr">{sub.code}</span>{sub.legacy_ref ? ` · ${sub.legacy_ref}` : ""}</div></div>
                      <MunStatusBadge kind="subscription" status={sub.status} />
                    </div>
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                      <dt className="text-muted-foreground">{tr("الفئة")}</dt><dd>{sub.category_name || "—"}</dd>
                      <dt className="text-muted-foreground">{tr("العقار")}</dt><dd>{sub.premise_description || "—"}</dd>
                      <dt className="text-muted-foreground">{tr("المنطقة")}</dt><dd>{zoneLabel({ town: sub.town || "", neighbourhood: sub.neighbourhood }) || "—"}</dd>
                      {sub.service_kind === "metered" && <><dt className="text-muted-foreground">{tr("العداد")}</dt><dd dir="ltr" className="text-start">{sub.meter_serial || tr("بلا عداد")}</dd>
                        <dt className="text-muted-foreground">{tr("آخر قراءة")}</dt><dd>{sub.meter_serial ? formatAmount(Number(sub.last_reading) || 0) : "—"}</dd></>}
                      <dt className="text-muted-foreground">{tr("حساب المشترك")}</dt><dd dir="ltr" className="text-start">{sub.account_code || "—"}</dd>
                      <dt className="text-muted-foreground">{tr("الرصيد")}</dt><dd className={`font-bold ${Number(sub.balance) > 0.005 ? "text-rose-700" : "text-emerald-700"}`}>{formatAmount(Number(sub.balance) || 0)}</dd>
                    </dl>
                    {sub.status !== "closed" && <div className="flex flex-wrap gap-1.5 border-t pt-2">
                      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => editSubscription(sub)}><Pencil className="me-1 h-3.5 w-3.5" />{tr("تعديل")}</Button>
                      {eventChoices(sub).map((option) => (
                        <Button key={option.id} size="sm" variant="outline" className={`h-7 px-2 text-xs ${option.id === "close" || option.id === "disconnect" ? "text-rose-600" : ""}`}
                          onClick={() => openEvent(sub, option.id)}>{tr(option.name)}</Button>
                      ))}
                    </div>}
                  </article>
                ))}
                {!detail.subscriptions.length && <p className="col-span-full rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{tr("لا اشتراكات — اضغط «اشتراك جديد»")}</p>}
              </div>}

              {tab === "premises" && <ReportGrid rows={detail.premises} exportFileName={tr("العقارات")} emptyText={tr("لا عقارات مسجلة")}
                onRowDoubleClick={(row: Premise) => { setSubError(""); setPremiseForm({ id: Number(row.id), description: str(row.description), zone_id: str(row.zone_id), basin_no: str(row.basin_no), parcel_no: str(row.parcel_no), building_no: str(row.building_no), category_id: str(row.category_id), address: str(row.address) }) }}
                columns={[
                  { key: "description", label: tr("الوصف"), width: "*", minWidth: 160 },
                  { key: "town", label: tr("المنطقة"), width: 170, value: (row: Premise) => zoneLabel({ town: row.town || "", neighbourhood: row.neighbourhood }) },
                  { key: "basin_no", label: tr("رقم الحوض"), width: 90 }, { key: "parcel_no", label: tr("رقم القطعة"), width: 90 },
                  { key: "building_no", label: tr("رقم المبنى"), width: 90 }, { key: "category_name", label: tr("الفئة"), width: 110 },
                  { key: "address", label: tr("العنوان"), width: 200 },
                ]} />}

              {tab === "events" && <ReportGrid rows={detail.events} exportFileName={tr("سجل حركات الاشتراكات")} emptyText={tr("لا حركات")}
                columns={[
                  { key: "event_date", label: tr("التاريخ"), width: 100, value: (row: any) => str(row.event_date).slice(0, 10) },
                  { key: "service_name", label: tr("الخدمة"), width: 90 }, { key: "subscription_code", label: tr("رقم الاشتراك"), width: 110 },
                  { key: "kind", label: tr("الحركة"), width: 130, value: (row: any) => optionName(EVENT_OPTIONS, row.kind) },
                  { key: "to_status", label: tr("الحالة بعدها"), width: 100, value: (row: any) => optionName(SUBSCRIPTION_STATUS_OPTIONS, row.to_status) },
                  { key: "meter_serial", label: tr("العداد"), width: 110 }, { key: "reading", label: tr("القراءة"), width: 90, type: "number" },
                  { key: "old_meter_serial", label: tr("العداد السابق"), width: 110 }, { key: "old_reading", label: tr("قراءته الأخيرة"), width: 100, type: "number" },
                  { key: "fee", label: tr("الرسوم"), width: 90, type: "number", total: true }, { key: "reason", label: tr("السبب"), width: "*", minWidth: 150 },
                ]} />}
            </>}
          </div>
        </DialogContent>
      </Dialog>

      {/* اشتراك */}
      <Dialog open={Boolean(subForm)} onOpenChange={(value) => { if (!value) setSubForm(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogTitle className="flex items-center gap-2 font-bold"><Building2 className="h-5 w-5 text-emerald-600" />{subForm?.id ? tr("تعديل الاشتراك {0}", subForm.code) : tr("اشتراك جديد")}</DialogTitle>
          <FormErrorMessages error={subError} />
          {subForm && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,190px),1fr))] gap-3">
            {field(`${tr("الخدمة")} *`, <select value={subForm.service_id} disabled={Boolean(subForm.id)} onChange={(event) => setSubForm({ ...subForm, service_id: event.target.value })} className={SELECT_CLASS}>
              <option value="">{tr("اختر الخدمة")}</option>
              {setup.services.filter((service) => service.is_active || String(service.id) === subForm.service_id).map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
            </select>)}
            {!subForm.id && field(tr("رقم الاشتراك"), <Input dir="ltr" value={subForm.code} onChange={(event) => setSubForm({ ...subForm, code: event.target.value.toUpperCase() })} placeholder={(() => { const prefix = setup.services.find((service) => String(service.id) === subForm.service_id)?.code_prefix; return prefix ? tr("تلقائي — يبدأ بـ {0}", prefix) : tr("تلقائي") })()} className="h-9" />)}
            {field(`${tr("الفئة")} *`, categorySelect(subForm.category_id, (value) => setSubForm({ ...subForm, category_id: value })))}
            {field(tr("العقار"), <select value={subForm.premise_id} onChange={(event) => setSubForm({ ...subForm, premise_id: event.target.value })} className={SELECT_CLASS}>
              <option value="">{tr("بدون")}</option>{detail.premises.map((premise) => <option key={premise.id} value={premise.id}>{premise.description || premise.address || premise.parcel_no}</option>)}
            </select>)}
            {field(tr("المنطقة"), zoneSelect(subForm.zone_id, (value) => setSubForm({ ...subForm, zone_id: value })))}
            {subService?.kind === "metered" && field(tr("ترتيب القراءة"), <Input type="number" dir="ltr" value={subForm.route_order} onChange={(event) => setSubForm({ ...subForm, route_order: event.target.value })} className="h-9" />)}
            {subService?.kind === "metered" && field(tr("معدل الاستهلاك الشهري"), <Input type="number" dir="ltr" value={subForm.avg_consumption} onChange={(event) => setSubForm({ ...subForm, avg_consumption: event.target.value })} className="h-9" />)}
            {field(tr("المحصّل"), <select value={subForm.collector_id} onChange={(event) => setSubForm({ ...subForm, collector_id: event.target.value })} className={SELECT_CLASS}>
              <option value="">{tr("بدون")}</option>{collectors.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>)}
            {field(tr("رقم الاشتراك حسب السجلات"), <Input value={subForm.legacy_ref} onChange={(event) => setSubForm({ ...subForm, legacy_ref: event.target.value })} className="h-9" />)}
            {!subForm.id && field(tr("تاريخ بداية الاشتراك"), <Input type="date" dir="ltr" value={subForm.start_date} onChange={(event) => setSubForm({ ...subForm, start_date: event.target.value })} className="h-9" />)}
            {field(tr("ملاحظات"), <Input value={subForm.notes} onChange={(event) => setSubForm({ ...subForm, notes: event.target.value })} className="h-9" />, true)}
            {!subForm.id && subService && <p className="col-span-full rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-800 dark:bg-slate-800/40 dark:text-slate-200">
              {subService.kind === "metered" ? tr("يبدأ الاشتراك «غير موصول»: ركّب العداد ثم سجّل «وصل الخدمة»") : tr("يبدأ الاشتراك موصولاً ويُفوتر من أول دورة")}</p>}
          </div>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setSubForm(null)}>{tr("إلغاء")}</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={saving} onClick={() => void saveSubscription()}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* عقار */}
      <Dialog open={Boolean(premiseForm)} onOpenChange={(value) => { if (!value) setPremiseForm(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogTitle className="flex items-center gap-2 font-bold"><Home className="h-5 w-5 text-emerald-600" />{premiseForm?.id ? tr("تعديل العقار") : tr("عقار جديد")}</DialogTitle>
          <FormErrorMessages error={subError} />
          {premiseForm && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,170px),1fr))] gap-3">
            {field(tr("الوصف"), <Input value={premiseForm.description} onChange={(event) => setPremiseForm({ ...premiseForm, description: event.target.value })} className="h-9" />, true)}
            {field(tr("المنطقة"), zoneSelect(premiseForm.zone_id, (value) => setPremiseForm({ ...premiseForm, zone_id: value })))}
            {field(tr("الفئة"), categorySelect(premiseForm.category_id, (value) => setPremiseForm({ ...premiseForm, category_id: value }), true))}
            {field(tr("رقم الحوض"), <Input value={premiseForm.basin_no} onChange={(event) => setPremiseForm({ ...premiseForm, basin_no: event.target.value })} className="h-9" />)}
            {field(tr("رقم القطعة"), <Input value={premiseForm.parcel_no} onChange={(event) => setPremiseForm({ ...premiseForm, parcel_no: event.target.value })} className="h-9" />)}
            {field(tr("رقم المبنى"), <Input value={premiseForm.building_no} onChange={(event) => setPremiseForm({ ...premiseForm, building_no: event.target.value })} className="h-9" />)}
            {field(tr("العنوان"), <Input value={premiseForm.address} onChange={(event) => setPremiseForm({ ...premiseForm, address: event.target.value })} className="h-9" />, true)}
          </div>}
          <div className="flex justify-end gap-2">
            {premiseForm?.id ? <Button variant="outline" className="me-auto text-rose-600" disabled={saving} onClick={() => setConfirm("delete-premise")}><Trash2 className="me-2 h-4 w-4" />{tr("حذف")}</Button> : null}
            <Button variant="outline" onClick={() => setPremiseForm(null)}>{tr("إلغاء")}</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={saving} onClick={() => void savePremise()}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* حركة اشتراك */}
      <Dialog open={Boolean(eventFor)} onOpenChange={(value) => { if (!value) setEventFor(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogTitle className="flex items-center gap-2 font-bold"><History className="h-5 w-5 text-emerald-600" />
            {optionName(EVENT_OPTIONS, eventForm.kind)} — {eventFor?.service_name} <span dir="ltr" className="text-sm text-muted-foreground">{eventFor?.code}</span></DialogTitle>
          <FormErrorMessages error={subError} />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,190px),1fr))] gap-3">
            {field(tr("التاريخ"), <Input type="date" dir="ltr" value={eventForm.event_date} onChange={(event) => setEventForm({ ...eventForm, event_date: event.target.value })} className="h-9" />)}
            {removesMeter && field(tr("القراءة الأخيرة للعداد {0}", eventFor?.meter_serial || ""), <Input type="number" dir="ltr" value={eventForm.old_reading} onChange={(event) => setEventForm({ ...eventForm, old_reading: event.target.value })} className="h-9" />)}
            {removesMeter && <label className="flex h-9 items-center gap-2 self-end text-sm font-semibold">
              <input type="checkbox" checked={eventForm.old_meter_damaged} onChange={(event) => setEventForm({ ...eventForm, old_meter_damaged: event.target.checked })} className="h-4 w-4" />{tr("العداد المفكوك تالف")}</label>}
            {needsNewMeter && field(`${tr("العداد الجديد")} *`, <select value={eventForm.meter_id} onChange={(event) => {
              const meter = stockMeters.find((row) => String(row.id) === event.target.value)
              setEventForm({ ...eventForm, meter_id: event.target.value, reading: meter ? str(meter.last_reading) : "" })
            }} className={SELECT_CLASS}>
              <option value="">{stockMeters.length ? tr("اختر العداد") : tr("لا عدادات متاحة في المستودع لهذه الخدمة")}</option>
              {stockMeters.map((meter) => <option key={meter.id} value={meter.id}>{meter.serial_no} — {meter.type_name}</option>)}
            </select>, true)}
            {needsNewMeter && field(tr("قراءة التركيب"), <Input type="number" dir="ltr" value={eventForm.reading} onChange={(event) => setEventForm({ ...eventForm, reading: event.target.value })} className="h-9" />)}
            {field(tr("رسوم الحركة"), <Input type="number" dir="ltr" value={eventForm.fee} onChange={(event) => setEventForm({ ...eventForm, fee: event.target.value })} className="h-9" />)}
            {field(tr("السبب / ملاحظات"), <Input value={eventForm.reason} onChange={(event) => setEventForm({ ...eventForm, reason: event.target.value })} className="h-9" />, true)}
            {Number(eventForm.fee) > 0 && <p className="col-span-full rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-800 dark:bg-slate-800/40 dark:text-slate-200">{tr("تُضاف رسوم الحركة إلى أول فاتورة تصدر للاشتراك")}</p>}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEventFor(null)}>{tr("إلغاء")}</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={saving} onClick={() => void saveEvent()}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("تسجيل")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialogYesNo useAppDialog visible={confirm === "delete"} message={tr("هل تريد حذف المواطن {0}؟", form.name)} busy={saving}
        onConfirm={() => void remove()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "delete-premise"} message={tr("هل تريد حذف العقار؟")} busy={saving}
        onConfirm={() => void deletePremise()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "unsaved"} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
        onConfirm={async () => { setConfirm(null); const saved = await save(); const action = pendingRef.current; pendingRef.current = null; if (saved) action?.() }}
        onCancel={() => { setConfirm(null); setDirty(false); const action = pendingRef.current; pendingRef.current = null; action?.() }}
        onBack={() => { setConfirm(null); pendingRef.current = null }} onDismiss={() => { setConfirm(null); pendingRef.current = null }} />
    </div>
  )
}
