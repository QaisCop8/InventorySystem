"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Gauge, RefreshCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { errorText, METER_STATUS_OPTIONS, MUN_DIALOG_CLASS, munDelete, munGet, munPost, MunStatusBadge, optionName, SELECT_CLASS, useMunSetup } from "@/components/municipalities/mun-shared"

// سجل العدادات: العداد كأصل مستقل عن المشترك (رقم، شصي، نوع، معامل، حالة) مع تاريخ تركيبه على الاشتراكات.
// التركيب والفك والتبديل تتم من بطاقة المواطن فيبقى تاريخ العداد والاشتراك متسقين.
type Meter = Record<string, any>
type MeterForm = { id: number | null; serial_no: string; chassis_no: string; type_id: string; multiplier: string; last_reading: string; notes: string; status: string }
const emptyMeter = (): MeterForm => ({ id: null, serial_no: "", chassis_no: "", type_id: "", multiplier: "", last_reading: "0", notes: "", status: "stock" })
const str = (value: unknown) => (value == null ? "" : String(value))

export default function MunMeters() {
  const { setup, setupError } = useMunSetup()
  const [rows, setRows] = useState<Meter[]>([])
  const [filters, setFilters] = useState({ search: "", status: "", service_id: "" })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [form, setForm] = useState<MeterForm | null>(null)
  const [history, setHistory] = useState<any[]>([])
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState("")
  const [confirm, setConfirm] = useState<"delete" | "unsaved" | null>(null)
  const [dirty, setDirty] = useState(false)
  const pendingRef = useRef<(() => void) | null>(null)
  const patch = (values: Partial<MeterForm>) => { setForm((current) => (current ? { ...current, ...values } : current)); setDirty(true) }

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ view: "meters", ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)) })
      setRows((await munGet<{ rows: Meter[] }>(query.toString())).rows || [])
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل العدادات"))) } finally { setLoading(false) }
  }, [filters])
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const open = (meter: Meter | null) => {
    setFormError(""); setNotice(""); setHistory([]); setDirty(false)
    if (!meter) { setForm({ ...emptyMeter(), type_id: str(setup.meter_types[0]?.id ?? "") }); return }
    setForm({ id: Number(meter.id), serial_no: str(meter.serial_no), chassis_no: str(meter.chassis_no), type_id: str(meter.type_id), multiplier: str(meter.multiplier), last_reading: str(meter.last_reading), notes: str(meter.notes), status: str(meter.status) })
    munGet<{ rows: any[] }>(`view=meter-history&id=${meter.id}`).then((body) => setHistory(body.rows || [])).catch(() => undefined)
  }
  const save = async () => {
    if (!form) return
    setSaving(true); setFormError("")
    try {
      const body = await munPost<{ id: number }>({ action: "meter", ...form })
      const original = rows.find((row) => Number(row.id) === form.id)
      if (form.id && original && original.status !== form.status) await munPost({ action: "meter_status", id: form.id, status: form.status })
      setNotice(tr("تم حفظ العداد {0}", form.serial_no)); setDirty(false)
      setForm((current) => (current ? { ...current, id: Number(body.id) || current.id } : current))
      void load()
      return true
    } catch (cause) { setFormError(errorText(cause, tr("تعذر حفظ العداد"))); return false } finally { setSaving(false) }
  }
  const remove = async () => {
    setConfirm(null)
    if (!form?.id) return
    setSaving(true)
    try { await munDelete("meter", form.id); setDirty(false); setForm(null); setNotice(tr("تم حذف العداد")); void load() }
    catch (cause) { setFormError(errorText(cause, tr("تعذر حذف العداد"))) } finally { setSaving(false) }
  }

  const currentIndex = form?.id ? rows.findIndex((row) => Number(row.id) === form.id) : -1
  const guarded = (action: () => void) => {
    if (form && dirty) { pendingRef.current = action; setConfirm("unsaved"); return }
    action()
  }
  const navigate = (where: "first" | "previous" | "next" | "last") => {
    if (!rows.length) return
    let index = where === "first" ? 0 : where === "last" ? rows.length - 1 : currentIndex
    if (where === "previous") index = currentIndex < 0 ? rows.length - 1 : currentIndex - 1
    if (where === "next") { if (currentIndex < 0) return; index = currentIndex + 1 }
    const target = rows[index]
    if (target) guarded(() => open(target))
  }
  useNavigationGuard(() => Boolean(form) && dirty && !saving, (continueNavigation) => { pendingRef.current = continueNavigation; setConfirm("unsaved") })

  const stats = useMemo(() => METER_STATUS_OPTIONS.map((option) => ({ label: tr(option.name), value: String(rows.filter((row) => row.status === option.id).length) })), [rows])
  const installed = form?.status === "installed"
  const type = setup.meter_types.find((row) => String(row.id) === form?.type_id)

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("سجل العدادات")} icon={Gauge} category={tr("البلديات")}
        subtitle={tr("كل عداد برقمه وشصيه ونوعه وحالته، وأين رُكّب ومتى — التركيب والتبديل من بطاقة المواطن")}
        addLabel={tr("عداد جديد")} onNew={() => guarded(() => open(null))}
        actions={<Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>} />
      <FormErrorMessages error={error || setupError} />
      {notice && !form && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <VoucherStats stats={stats} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] items-end gap-2 rounded-2xl border bg-white p-3 dark:bg-slate-950">
        <div className="col-span-full grid gap-1 min-[560px]:col-span-2"><Label>{tr("بحث")}</Label>
          <Input value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") void load() }}
            placeholder={tr("رقم العداد، الشصي، رقم الاشتراك، اسم المواطن")} className="h-9" /></div>
        <div className="grid gap-1"><Label>{tr("الخدمة")}</Label>
          <select value={filters.service_id} onChange={(event) => setFilters({ ...filters, service_id: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{setup.services.filter((service) => service.kind === "metered").map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
          </select></div>
        <div className="grid gap-1"><Label>{tr("الحالة")}</Label>
          <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{METER_STATUS_OPTIONS.map((option) => <option key={option.id} value={option.id}>{tr(option.name)}</option>)}
          </select></div>
        <Button data-report-apply className="h-9" onClick={() => void load()} disabled={loading}><Search className="me-2 h-4 w-4" />{tr("بحث")}</Button>
      </div>
      <ReportGrid rows={rows} exportFileName={tr("سجل العدادات")} emptyText={tr("لا عدادات — اضغط «عداد جديد» أو استوردها من Excel")}
        onRowDoubleClick={(row: Meter) => open(row)} onRowEnter={(row: Meter) => open(row)}
        columns={[
          { key: "serial_no", label: tr("رقم العداد"), width: 130 },
          { key: "service_name", label: tr("الخدمة"), width: 90 },
          { key: "type_name", label: tr("النوع"), width: 150 },
          { key: "status", label: tr("الحالة"), width: 110, value: (row: Meter) => optionName(METER_STATUS_OPTIONS, row.status), render: (row: Meter) => <MunStatusBadge kind="meter" status={row.status} /> },
          { key: "last_reading", label: tr("آخر قراءة"), type: "number", width: 110 },
          { key: "subscription_code", label: tr("رقم الاشتراك"), width: 120 },
          { key: "citizen_name", label: tr("المواطن"), width: "*", minWidth: 180 },
          { key: "installed_at", label: tr("تاريخ التركيب"), width: 110, value: (row: Meter) => str(row.installed_at).slice(0, 10) },
          { key: "chassis_no", label: tr("رقم الشصي"), width: 120 },
        ]} />

      <Dialog open={Boolean(form)} onOpenChange={(value) => { if (!value) guarded(() => { setForm(null); setDirty(false) }) }}>
        <DialogContent className={`${MUN_DIALOG_CLASS} h-auto max-w-4xl`} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <UniversalToolbar currentRecord={currentIndex >= 0 ? currentIndex + 1 : rows.length + 1} totalRecords={rows.length} isNewRecord={!form?.id}
            onNew={() => guarded(() => open(null))} onSave={() => void save()} onDelete={() => setConfirm("delete")}
            onFirst={() => navigate("first")} onPrevious={() => navigate("previous")} onNext={() => navigate("next")} onLast={() => navigate("last")}
            isSaving={saving} canSave={!saving} canDelete={Boolean(form?.id) && !history.length} isFirstRecord={currentIndex === 0} isLastRecord={currentIndex < 0 || currentIndex === rows.length - 1} />
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 sm:p-4 *:shrink-0" data-enter-tab-root="true">
          <DialogTitle className="flex items-center gap-2 font-bold"><Gauge className="h-5 w-5 text-emerald-600" />{form?.id ? tr("العداد {0}", form.serial_no) : tr("عداد جديد")}</DialogTitle>
          <FormErrorMessages error={formError} />
          {notice && !formError && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
          {form && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] gap-3">
            <div className="grid gap-1"><Label>{tr("رقم العداد")} *</Label><Input dir="ltr" value={form.serial_no} onChange={(event) => patch({ serial_no: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("رقم الشصي")}</Label><Input dir="ltr" value={form.chassis_no} onChange={(event) => patch({ chassis_no: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("نوع العداد")} *</Label>
              <select value={form.type_id} onChange={(event) => patch({ type_id: event.target.value })} className={SELECT_CLASS}>
                {!form.type_id && <option value="">{setup.meter_types.length ? tr("اختر النوع") : tr("عرّف أنواع العدادات في إعدادات البلديات")}</option>}
                {setup.meter_types.map((row) => <option key={row.id} value={row.id}>{row.service_name} — {row.name}</option>)}
              </select></div>
            <div className="grid gap-1"><Label>{tr("معامل التكبير")}</Label><Input type="number" dir="ltr" value={form.multiplier} placeholder={type ? String(type.multiplier) : ""} onChange={(event) => patch({ multiplier: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("القراءة الحالية")}</Label><Input type="number" dir="ltr" value={form.last_reading} disabled={history.length > 0} onChange={(event) => patch({ last_reading: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("الحالة")}</Label>
              <select value={form.status} disabled={!form.id || installed} onChange={(event) => patch({ status: event.target.value })} className={SELECT_CLASS}>
                {METER_STATUS_OPTIONS.filter((option) => option.id !== "installed" || installed).map((option) => <option key={option.id} value={option.id}>{tr(option.name)}</option>)}
              </select></div>
            <div className="col-span-full grid gap-1"><Label>{tr("ملاحظات")}</Label><Input value={form.notes} onChange={(event) => patch({ notes: event.target.value })} className="h-9" /></div>
          </div>}
          {history.length > 0 && <div className="grid gap-2"><strong className="text-sm">{tr("تاريخ التركيب")}</strong>
            <ReportGrid rows={history} height={180} exportFileName={tr("تاريخ تركيب العداد")} columns={[
              { key: "subscription_code", label: tr("رقم الاشتراك"), width: 110 }, { key: "citizen_name", label: tr("المواطن"), width: "*" },
              { key: "installed_at", label: tr("رُكّب"), width: 100, value: (row: any) => str(row.installed_at).slice(0, 10) }, { key: "install_reading", label: tr("قراءة التركيب"), type: "number", width: 100 },
              { key: "removed_at", label: tr("فُكّ"), width: 100, value: (row: any) => str(row.removed_at).slice(0, 10) }, { key: "remove_reading", label: tr("قراءة الفك"), type: "number", width: 100 },
            ]} /></div>}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialogYesNo useAppDialog visible={confirm === "delete"} message={tr("هل تريد حذف العداد {0}؟", form?.serial_no || "")} busy={saving}
        onConfirm={() => void remove()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "unsaved"} message={tr("تم تعديل البيانات، هل تريد الحفظ؟")} showBack
        onConfirm={async () => { setConfirm(null); const saved = await save(); const action = pendingRef.current; pendingRef.current = null; if (saved) action?.() }}
        onCancel={() => { setConfirm(null); setDirty(false); const action = pendingRef.current; pendingRef.current = null; action?.() }}
        onBack={() => { setConfirm(null); pendingRef.current = null }} onDismiss={() => { setConfirm(null); pendingRef.current = null }} />
    </div>
  )
}
