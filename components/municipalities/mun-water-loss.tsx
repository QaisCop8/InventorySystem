"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Droplets, Loader2, Pencil, Plus, RefreshCw, Save, Trash2 } from "lucide-react"
import { KeyAction } from "@grapecity/wijmo.grid"
import * as wjcCore from "@grapecity/wijmo"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import DataGridView from "@/components/common/DataGridView"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { errorText, MUN_SMALL_DIALOG_CLASS, munDelete, munGet, munPost, MunTabs, SELECT_CLASS, useMunSetup, zoneLabel } from "@/components/municipalities/mun-shared"

// العدادات الرئيسية والفاقد (lib/municipality-network.ts): عداد مصدر/خزان لكل منطقة (أو للشبكة كلها) يُقرأ شهرياً،
// والفاقد = المزوّد − (الاستهلاك المفوتر + وحدات الدفع المسبق) لاشتراكات المنطقة في الشهر نفسه.
type Row = Record<string, any>
type Tab = "period" | "meters"
const fmt = (value: unknown, digits = 0) => (value == null || value === "" ? "" : Number(value).toLocaleString(undefined, { maximumFractionDigits: digits }))

export default function MunWaterLoss() {
  const [tab, setTab] = useState<Tab>("period")
  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("العدادات الرئيسية والفاقد")} icon={Droplets} category={tr("البلديات")}
        subtitle={tr("قراءة العدادات الرئيسية لكل منطقة شهرياً ومقارنة المزوّد بالمفوتر لحساب الفاقد")} />
      <MunTabs value={tab} onChange={setTab} tabs={[{ key: "period", label: tr("القراءات والفاقد") }, { key: "meters", label: tr("العدادات الرئيسية") }]} />
      {tab === "period" ? <PeriodSheet /> : <ZoneMeters />}
    </div>
  )
}

const flexOf = (grid: any): any => (grid && "control" in grid ? grid.control : grid)

function PeriodSheet() {
  const now = new Date()
  const [year, setYear] = useState(String(now.getFullYear()))
  const [month, setMonth] = useState(String(now.getMonth() + 1))
  const [rows, setRows] = useState<Row[]>([])
  const [loadedKey, setLoadedKey] = useState("")
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const gridRef = useRef<any>(null)
  const view = useMemo(() => { const v = new wjcCore.CollectionView<any>([]); try { v.refreshOnEdit = false } catch { /* */ } return v }, [])

  const load = useCallback(async () => {
    setBusy(true); setError(""); setNotice("")
    try {
      const body = await munGet<{ rows: Row[] }>(`view=network&year=${year}&month=${month}`)
      const items = (body.rows || []).map((row) => ({ ...row, manual_supplied: false }))
      setRows(items); view.sourceCollection = items; setLoadedKey(`${month}/${year}`); setDirty(false)
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل قراءات الفترة"))) } finally { setBusy(false) }
  }, [year, month, view])
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // إعادة حساب المزوّد والفاقد للسطر بعد التحرير (في مكانه — بلا إعادة بناء المصدر)
  const recalc = (item: Row) => {
    if (!item.manual_supplied) item.supplied = item.reading == null ? null : Math.round((Number(item.reading) - Number(item.prev_reading)) * (Number(item.multiplier) || 1) * 1000) / 1000
    item.loss = item.supplied == null ? null : Math.round((Number(item.supplied) - Number(item.billed)) * 1000) / 1000
    item.loss_percent = item.supplied && item.supplied > 0 && item.loss != null ? Math.round((item.loss / item.supplied) * 1000) / 10 : null
  }
  const cellEditEnded = (grid: any, e: any) => {
    if (grid?.disposed || e?.cancel) return
    const binding = grid.columns[e.col]?.binding
    const item = grid.rows[e.row]?.dataItem
    if (!item) return
    if (binding === "supplied") item.manual_supplied = item.supplied != null && item.supplied !== ""
    if (binding === "reading" && (item.reading === "" || item.reading === undefined)) item.reading = null
    recalc(item)
    setDirty(true)
    try { grid.invalidate() } catch { /* */ }
  }
  const keyDownCapture = (grid: any, e: any) => {
    if (e.key !== "Enter") return
    const sel = grid?.selection
    if (!sel || sel.row < 0) return
    e.preventDefault(); e.stopPropagation()
    try { grid.finishEditing() } catch { /* */ }
    setTimeout(() => { try { grid.select(Math.min(sel.row + 1, grid.rows.length - 1), grid.columns.getColumn("reading")?.index ?? sel.col); grid.focus() } catch { /* */ } }, 20)
  }
  const save = async () => {
    setBusy(true); setError(""); setNotice("")
    try {
      const items = view.sourceCollection as Row[]
      const body = await munPost<{ saved: number }>({
        action: "network_readings", year: Number(year), month: Number(month),
        lines: items.map((item) => ({ zone_meter_id: item.zone_meter_id, reading: item.reading, supplied: item.supplied, manual_supplied: item.manual_supplied, notes: item.notes })),
      })
      setNotice(tr("تم حفظ {0} قراءة", body.saved)); await load()
    } catch (cause) { setError(errorText(cause, tr("تعذر حفظ القراءات"))) } finally { setBusy(false) }
  }

  const scheme = useMemo(() => ({
    name: "MunNetworkPeriod", showFooter: false, sortable: false, filter: false,
    columns: [
      { header: tr("العداد الرئيسي"), name: "name", width: "*", minWidth: 160, isReadOnly: true },
      { header: tr("رقم العداد"), name: "serial_no", width: 110, isReadOnly: true },
      { header: tr("الخدمة"), name: "service_name", width: 80, isReadOnly: true },
      { header: tr("المنطقة"), name: "zone", width: 140, isReadOnly: true },
      { header: tr("السابقة"), name: "prev_reading", width: 110, dataType: wjcCore.DataType.Number, format: "n0", isReadOnly: true },
      { header: tr("الحالية"), name: "reading", width: 120, dataType: wjcCore.DataType.Number, format: "n0" },
      { header: tr("المزوّد"), name: "supplied", width: 110, dataType: wjcCore.DataType.Number, format: "n0" },
      { header: tr("المفوتر"), name: "billed", width: 110, dataType: wjcCore.DataType.Number, format: "n0", isReadOnly: true },
      { header: tr("منها دفع مسبق"), name: "prepaid_units", width: 100, dataType: wjcCore.DataType.Number, format: "n0", isReadOnly: true },
      { header: tr("تقديرية"), name: "estimated", width: 70, dataType: wjcCore.DataType.Number, isReadOnly: true },
      { header: tr("الفاقد"), name: "loss", width: 110, dataType: wjcCore.DataType.Number, format: "n0", isReadOnly: true },
      { header: tr("نسبة الفاقد %"), name: "loss_percent", width: 100, dataType: wjcCore.DataType.Number, format: "n1", isReadOnly: true },
      { header: tr("ملاحظات"), name: "notes", width: 180 },
    ],
  }), [])

  const totals = useMemo(() => {
    const supplied = rows.reduce((sum, row) => sum + (Number(row.supplied) || 0), 0)
    const billed = rows.filter((row) => row.supplied != null).reduce((sum, row) => sum + (Number(row.billed) || 0), 0)
    return { supplied, billed, loss: supplied - billed, percent: supplied > 0 ? Math.round(((supplied - billed) / supplied) * 1000) / 10 : null }
  }, [rows, dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
        <div className="grid gap-1"><Label>{tr("السنة")}</Label><Input type="number" dir="ltr" value={year} onChange={(event) => setYear(event.target.value)} className="h-9 w-28" /></div>
        <div className="grid gap-1"><Label>{tr("الشهر")}</Label>
          <select value={month} onChange={(event) => setMonth(event.target.value)} className={`${SELECT_CLASS} w-24`}>{Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></div>
        <Button data-report-apply variant="outline" className="h-9" onClick={() => void load()} disabled={busy}><RefreshCw className={`me-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} />{tr("عرض")}</Button>
        <span className="text-sm text-slate-500">{loadedKey && tr("الفترة {0}", loadedKey)}</span>
        <Button className="ms-auto h-9" onClick={() => void save()} disabled={busy}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ القراءات")}</Button>
      </div>
      <FormErrorMessages error={error} />
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <VoucherStats stats={[
        { label: tr("المزوّد"), value: fmt(totals.supplied) },
        { label: tr("المفوتر"), value: fmt(totals.billed) },
        { label: tr("الفاقد"), value: fmt(totals.loss) },
        { label: tr("نسبة الفاقد"), value: totals.percent == null ? "—" : `${totals.percent}%` },
      ]} />
      <p className="text-xs text-slate-500">{tr("المزوّد = (الحالية − السابقة) × المعامل. عند دوران العداد أو استبداله اكتب الكمية المزوّدة يدوياً. المفوتر من الفواتير المرحّلة للشهر ووحدات الدفع المسبق المشحونة فيه.")}</p>
      <div className="h-[min(60dvh,560px)] min-h-[240px] overflow-hidden rounded-lg border">
        {rows.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">{tr("لا عدادات رئيسية — عرّفها من تبويب «العدادات الرئيسية»")}</p> : (
          <DataGridView innerRef={gridRef} containerStyle={{ height: "100%", minHeight: 0 }} style={{ height: "100%", minHeight: 0 }} scheme={scheme} dataSource={view}
            idProperty="zone_meter_id" isReport={false} allowSorting={false} showContextMenu={false} dontConvertToCards
            cellEditEnded={cellEditEnded} onKeyDownCapture={keyDownCapture} keyActionEnter={KeyAction.None} />
        )}
      </div>
    </div>
  )
}

const EMPTY_METER = { id: 0, service_id: "", zone_id: "", serial_no: "", name: "", multiplier: "1", initial_reading: "0", is_active: true, notes: "" }

function ZoneMeters() {
  const { setup } = useMunSetup()
  const [rows, setRows] = useState<Row[]>([])
  const [form, setForm] = useState<Row | null>(null)
  const [remove, setRemove] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [dialogError, setDialogError] = useState("")
  const load = useCallback(async () => {
    setBusy(true); setError("")
    try { setRows((await munGet<{ rows: Row[] }>("view=zone-meters")).rows || []) } catch (cause) { setError(errorText(cause, tr("تعذر تحميل العدادات الرئيسية"))) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const save = async () => {
    setBusy(true); setDialogError("")
    try { await munPost({ action: "zone_meter", ...form }); setForm(null); await load() } catch (cause) { setDialogError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  const doRemove = async () => {
    const target = remove
    setRemove(null); if (!target) return
    setBusy(true); setError("")
    try { await munDelete("zone_meter", Number(target.id)); await load() } catch (cause) { setError(errorText(cause, tr("تعذر الحذف"))) } finally { setBusy(false) }
  }
  const metered = setup.services.filter((service) => service.kind === "metered")
  return (
    <div className="grid gap-3">
      <div className="flex gap-2">
        <Button onClick={() => { setDialogError(""); setForm({ ...EMPTY_METER, service_id: String(metered[0]?.id ?? "") }) }}><Plus className="me-2 h-4 w-4" />{tr("عداد رئيسي جديد")}</Button>
        <Button variant="outline" onClick={() => void load()} disabled={busy}><RefreshCw className={`me-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <ReportGrid rows={rows} exportFileName={tr("العدادات الرئيسية")} emptyText={tr("لا عدادات رئيسية")} onRowDoubleClick={(row: Row) => { setDialogError(""); setForm({ ...row, zone_id: str(row.zone_id), service_id: str(row.service_id) }) }} columns={[
        { key: "name", label: tr("الاسم"), width: "*", minWidth: 160 },
        { key: "serial_no", label: tr("رقم العداد"), width: 120 },
        { key: "service_name", label: tr("الخدمة"), width: 90 },
        { key: "zone", label: tr("المنطقة"), width: 160, value: (row: Row) => (row.zone_id ? zoneLabel(row as any) : tr("كل الشبكة")) },
        { key: "multiplier", label: tr("المعامل"), type: "number", width: 80 },
        { key: "last_reading", label: tr("آخر قراءة"), type: "number", width: 110 },
        { key: "last_period", label: tr("آخر فترة"), width: 90, value: (row: Row) => (row.last_period ? `${String(row.last_period).slice(4)}/${String(row.last_period).slice(0, 4)}` : "") },
        { key: "is_active", label: tr("الحالة"), width: 80, value: (row: Row) => (row.is_active ? tr("فعّال") : tr("موقوف")) },
        { key: "act", label: "", width: 90, value: () => "", render: (row: Row) => <div className="flex gap-1">
          <Button size="sm" variant="ghost" className="h-7" aria-label={tr("تعديل")} onClick={() => { setDialogError(""); setForm({ ...row, zone_id: str(row.zone_id), service_id: str(row.service_id) }) }}><Pencil className="h-3.5 w-3.5" /></Button>
          <Button size="sm" variant="ghost" className="h-7 text-rose-600" aria-label={tr("حذف")} onClick={() => setRemove(row)}><Trash2 className="h-3.5 w-3.5" /></Button></div> },
      ]} />
      <Dialog open={Boolean(form)} onOpenChange={(value) => { if (!value) setForm(null) }}>
        <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <DialogTitle className="flex items-center gap-2 font-bold"><Droplets className="h-5 w-5 text-emerald-700" />{form?.id ? tr("تعديل عداد رئيسي") : tr("عداد رئيسي جديد")}</DialogTitle>
          <FormErrorMessages error={dialogError} />
          {form && <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1"><Label>{tr("الاسم")} *</Label><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("رقم العداد")} *</Label><Input dir="ltr" value={form.serial_no} onChange={(event) => setForm({ ...form, serial_no: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("الخدمة")} *</Label>
              <select value={form.service_id} onChange={(event) => setForm({ ...form, service_id: event.target.value })} className={SELECT_CLASS}>
                <option value="">{tr("اختر الخدمة")}</option>{metered.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></div>
            <div className="grid gap-1"><Label>{tr("المنطقة")}</Label>
              <select value={form.zone_id} onChange={(event) => setForm({ ...form, zone_id: event.target.value })} className={SELECT_CLASS}>
                <option value="">{tr("كل الشبكة")}</option>{setup.zones.map((zone) => <option key={zone.id} value={zone.id}>{zoneLabel(zone)}</option>)}</select></div>
            <div className="grid gap-1"><Label>{tr("المعامل")}</Label><Input type="number" dir="ltr" value={form.multiplier} onChange={(event) => setForm({ ...form, multiplier: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1"><Label>{tr("القراءة الأولية")}</Label><Input type="number" dir="ltr" value={form.initial_reading} onChange={(event) => setForm({ ...form, initial_reading: event.target.value })} className="h-9" /></div>
            <div className="grid gap-1 sm:col-span-2"><Label>{tr("ملاحظات")}</Label><Input value={form.notes || ""} onChange={(event) => setForm({ ...form, notes: event.target.value })} className="h-9" /></div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active !== false} onChange={(event) => setForm({ ...form, is_active: event.target.checked })} />{tr("فعّال")}</label>
          </div>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setForm(null)}>{tr("إلغاء")}</Button>
            <Button onClick={() => void save()} disabled={busy}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialogYesNo visible={Boolean(remove)} message={tr("حذف العداد الرئيسي {0}؟", remove?.name || "")} busy={busy}
        onConfirm={() => void doRemove()} onCancel={() => setRemove(null)} onDismiss={() => setRemove(null)} />
    </div>
  )
}

const str = (value: unknown) => (value == null ? "" : String(value))
