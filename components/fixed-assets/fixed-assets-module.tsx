"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useWorkspaceTabActive } from "@/contexts/workspace-tab-context"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import {
  ArrowLeftRight, Barcode, Boxes, Calculator, ClipboardCheck, FileBarChart, FileInput, FileSpreadsheet, FolderTree, LayoutDashboard, Loader2, MapPin, Plus, RefreshCw, Search, Wrench,
} from "lucide-react"
import { ASSET_STATUSES, TRANSACTION_TYPES } from "@/lib/fixed-assets/constants"
import { AssetDialog } from "./asset-dialog"
import { AssetCounts } from "./counts"
import { MaintenancePanel } from "./maintenance"
import { printAssetLabels } from "./print-labels"
import { DepreciationRuns } from "./depreciation-runs"
import { ExcelImportDialog } from "./excel-import"
import { InvoiceCapitalizeDialog } from "./invoice-capitalize"
import { FixedAssetReports } from "./reports"
import { CategoriesSetup, LocationsSetup } from "./setup"
import {
  api, CsvButton, DataTable, day, emptyLookups, enterAsTabKeyDown, exportCsv, Field, money, n, recordOptions, SectionCard, Select, Stat, StatusBadge, thisPeriod, today,
  toOptions, transactionLabel, type Column, type Lookups, type Row,
} from "./shared"

type View = "dashboard" | "assets" | "transactions" | "depreciation" | "counts" | "maintenance" | "reports" | "categories" | "locations"

// كل شاشة صفحة مستقلة في القائمة (components/sidebar.tsx وapp/page.tsx) ولكل صفحة صلاحيتها (TRANSACTION_SECTIONS)
const PAGES: Record<View, { section: string; title: string; hint: string; icon: JSX.Element }> = {
  dashboard: { section: "fixed-assets", title: tr("لوحة معلومات الأصول"), hint: tr("التكلفة والإهلاك والقيمة الدفترية وما يحتاج متابعة"), icon: <LayoutDashboard className="h-6 w-6" /> },
  assets: { section: "fixed-assets-register", title: tr("سجل الأصول الثابتة"), hint: tr("كل الأصول وبطاقاتها: الإضافة والبيع والنقل وإعادة التقييم"), icon: <Boxes className="h-6 w-6" /> },
  transactions: { section: "fixed-assets-transactions", title: tr("حركات الأصول"), hint: tr("كل العمليات المسجلة على الأصول"), icon: <ArrowLeftRight className="h-6 w-6" /> },
  depreciation: { section: "fixed-assets-depreciation", title: tr("إهلاك الأصول"), hint: tr("مراجعة الإهلاك الشهري واعتماده"), icon: <Calculator className="h-6 w-6" /> },
  counts: { section: "fixed-assets-counts", title: tr("جرد الأصول"), hint: tr("فحص الأصول الموجودة ومقارنتها بالسجل"), icon: <ClipboardCheck className="h-6 w-6" /> },
  maintenance: { section: "fixed-assets-maintenance", title: tr("صيانة الأصول"), hint: tr("مواعيد الصيانة وما نُفّذ منها"), icon: <Wrench className="h-6 w-6" /> },
  reports: { section: "fixed-assets-reports", title: tr("تقارير الأصول الثابتة"), hint: tr("السجل والحركة والإهلاك والمطابقة مع الحسابات"), icon: <FileBarChart className="h-6 w-6" /> },
  categories: { section: "fixed-assets-categories", title: tr("تصنيفات الأصول وحساباتها"), hint: tr("العمر والطريقة والحسابات لكل نوع من الأصول"), icon: <FolderTree className="h-6 w-6" /> },
  locations: { section: "fixed-assets-locations", title: tr("مواقع الأصول"), hint: tr("الأماكن التي توجد فيها الأصول"), icon: <MapPin className="h-6 w-6" /> },
}
const openView = (view: View) => window.dispatchEvent(new CustomEvent("OPEN_SECTION", { detail: { section: PAGES[view].section } }))

export default function FixedAssetsModule({ view = "dashboard" }: { view?: View }) {
  const { toast } = useToast()
  const can = useTransactionPermission()
  const seesRegister = can("fixed_asset", "view", true)
  const addsAssets = can("fixed_asset", "create", true)
  const [assets, setAssets] = useState<Row[]>([])
  const [lookups, setLookups] = useState<Lookups>(emptyLookups)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [dialog, setDialog] = useState<{ open: boolean; id: number | null }>({ open: false, id: null })
  const [invoiceOpen, setInvoiceOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

  const [refreshKey, setRefreshKey] = useState(0)
  const busy = useRef(false)
  const tabActive = useWorkspaceTabActive()

  const load = useCallback(async () => {
    busy.current = true
    setError("")
    try {
      const data = await api<{ assets: Row[]; lookups: Lookups }>(`/api/fixed-assets?lookups=1&page=${view}`)
      setAssets(data.assets)
      setLookups(data.lookups)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر تحميل الأصول الثابتة"))
    } finally {
      busy.current = false
      setLoading(false)
    }
  }, [view])

  useEffect(() => { void load() }, [load])

  // الرجوع إلى التبويب: ربما تغيّرت الأصول أو التصنيفات من صفحة أخرى. لا تحديث أثناء إدخال مفتوح
  const editing = dialog.open || invoiceOpen || importOpen
  useEffect(() => {
    const refresh = () => {
      if (!tabActive.current || busy.current || editing) return
      setRefreshKey(value => value + 1)
      void load()
    }
    window.addEventListener("workspace-tab-activated", refresh)
    return () => window.removeEventListener("workspace-tab-activated", refresh)
  }, [load, editing, tabActive])

  const changed = (message?: string) => {
    if (message) toast({ title: message })
    void load()
  }

  const openAsset = (id: number | null) => setDialog({ open: true, id })
  const page = PAGES[view]
  const setupMissing = !loading && lookups.categories.length === 0

  return <div dir={appDir()} className="flex min-h-full flex-col gap-4 p-3 sm:p-5" onKeyDown={enterAsTabKeyDown}>
    <header className="page-hero flex flex-wrap items-center justify-between gap-3 rounded-xl px-5 py-4">
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/15">{page.icon}</span>
        <div><h1 className="text-xl font-black">{page.title}</h1><p className="text-xs text-emerald-50/85">{page.hint}</p></div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="border-white/25 bg-white/10 text-white hover:bg-white/20" onClick={() => { setLoading(true); setRefreshKey(value => value + 1); void load() }}><RefreshCw className="me-2 h-4 w-4" />{tr("تحديث")}</Button>
        {view === "assets" && addsAssets && <>
          <Button variant="outline" className="border-white/25 bg-white/10 text-white hover:bg-white/20" disabled={setupMissing} onClick={() => setInvoiceOpen(true)}><FileInput className="me-2 h-4 w-4" />{tr("من فاتورة مشتريات")}</Button>
          <Button variant="outline" className="border-white/25 bg-white/10 text-white hover:bg-white/20" disabled={setupMissing} onClick={() => setImportOpen(true)}><FileSpreadsheet className="me-2 h-4 w-4" />{tr("استيراد من Excel")}</Button>
        </>}
        {(view === "assets" || (view === "dashboard" && seesRegister)) && addsAssets && <Button className="bg-white font-bold text-emerald-700 hover:bg-emerald-50" disabled={setupMissing} onClick={() => openAsset(null)}><Plus className="me-2 h-4 w-4" />{tr("أصل جديد")}</Button>}
      </div>
    </header>

    {error && <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
    {setupMissing && view !== "categories" && <Alert className="border-amber-200 bg-amber-50 text-amber-800"><AlertDescription className="flex flex-wrap items-center justify-between gap-2">
      {tr("ابدأ بتعريف تصنيفات الأصول وربطها بالحسابات (حساب الأصل، الإهلاك المتراكم، مصروف الإهلاك).")}
      {can("fixed_asset_category", "access", true) && <Button size="sm" onClick={() => openView("categories")}>{tr("تعريف التصنيفات")}</Button>}
    </AlertDescription></Alert>}

    {loading ? <div className="grid h-64 place-items-center"><Loader2 className="h-8 w-8 animate-spin text-teal-600" /></div> : <>
      {view === "dashboard" && <Dashboard refreshKey={refreshKey} onOpenAsset={seesRegister ? openAsset : undefined} onNavigate={can("fixed_asset_depreciation", "access", true) ? openView : undefined} />}
      {view === "assets" && <AssetList assets={assets} lookups={lookups} onOpen={openAsset} />}
      {view === "transactions" && <TransactionLog lookups={lookups} refreshKey={refreshKey} />}
      {view === "depreciation" && <DepreciationRuns refreshKey={refreshKey} lookups={lookups} onChanged={message => changed(message)} />}
      {view === "counts" && <AssetCounts refreshKey={refreshKey} lookups={lookups} onOpenAsset={seesRegister ? openAsset : undefined} onChanged={message => changed(message)} />}
      {view === "maintenance" && <MaintenancePanel refreshKey={refreshKey} assets={assets} />}
      {view === "reports" && <FixedAssetReports lookups={lookups} />}
      {view === "categories" && <CategoriesSetup lookups={lookups} onChanged={message => changed(message)} />}
      {view === "locations" && <LocationsSetup lookups={lookups} onChanged={message => changed(message)} />}
    </>}

    <AssetDialog open={dialog.open} assetId={dialog.id} assets={assets} lookups={lookups}
      onClose={() => setDialog({ open: false, id: null })} onChanged={message => changed(message)} onNavigate={id => setDialog({ open: true, id })} />
    <ExcelImportDialog open={importOpen} lookups={lookups} onClose={() => setImportOpen(false)}
      onDone={message => { setImportOpen(false); changed(message) }} />
    <InvoiceCapitalizeDialog open={invoiceOpen} lookups={lookups} onClose={() => setInvoiceOpen(false)}
      onDone={message => { setInvoiceOpen(false); changed(message) }} />
  </div>
}

const ALERT_LABELS: Record<string, string> = {
  MAINTENANCE: tr("موعد صيانة"),
  WARRANTY: tr("انتهاء الكفالة"),
  DOCUMENT: tr("انتهاء مستند"),
  LIFE_END: tr("قرب انتهاء العمر الإنتاجي"),
}

function Dashboard({ refreshKey, onOpenAsset, onNavigate }: { refreshKey: number; onOpenAsset?: (id: number) => void; onNavigate?: (view: View) => void }) {
  const [data, setData] = useState<Row | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    api<Row>(`/api/fixed-assets/reports?type=dashboard&period=${thisPeriod()}`).then(setData).catch(reason => setError(reason instanceof Error ? reason.message : tr("تعذر التحميل")))
  }, [refreshKey])
  if (error) return <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>
  if (!data) return <div className="grid h-48 place-items-center"><Loader2 className="h-7 w-7 animate-spin text-teal-600" /></div>
  const totals = data.totals ?? {}
  const pending = data.pending ?? {}
  const maxCost = Math.max(1, ...(data.byCategory ?? []).map((row: Row) => n(row.cost)))
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Stat label={tr("إجمالي التكلفة")} value={money(totals.cost)} tone="slate" hint={tr("{0} فعّال · {1} مهلك بالكامل", totals.active ?? 0, totals.fully_depreciated ?? 0)} />
      <Stat label={tr("الإهلاك المتراكم")} value={money(totals.accumulated)} tone="amber" hint={n(totals.cost) ? tr("{0}% من التكلفة", ((n(totals.accumulated) / n(totals.cost)) * 100).toFixed(1)) : undefined} />
      <Stat label={tr("صافي القيمة الدفترية")} value={money(totals.net_book_value)} tone="teal" />
      <Stat label={tr("إهلاك غير معتمد حتى هذا الشهر")} value={money(pending.amount)} tone={n(pending.amount) ? "rose" : "sky"}
        hint={n(pending.lines) ? onNavigate ? <button type="button" className="font-bold text-rose-700 underline" onClick={() => onNavigate("depreciation")}>{pending.assets}{tr(" أصل منذ ")}{pending.first_period}{tr(" — تشغيل الإهلاك")}</button> : <>{pending.assets}{tr(" أصل منذ ")}{pending.first_period}</> : tr("لا يوجد إهلاك متأخر")} />
    </div>
    <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {(["total", "active", "draft", "suspended", "fully_depreciated", "disposed"] as const).map(key => <div key={key} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-[11px] text-slate-500">{key === "total" ? tr("كل الأصول") : key === "draft" ? tr("مسودات") : (ASSET_STATUSES as Row)[key.toUpperCase()]}</p>
        <b className="text-lg">{totals[key] ?? 0}</b>
      </div>)}
    </div>
    {(data.alerts ?? []).length > 0 && <SectionCard title={tr("يحتاج متابعة ({0})", data.alerts.length)} icon={<Wrench className="h-4 w-4" />}>
      <DataTable rows={data.alerts.map((row: Row, index: number) => ({ ...row, id: index }))} footer={false} maxHeight="260px" onRowClick={onOpenAsset ? row => onOpenAsset(Number(row.asset_id)) : undefined} columns={[
        { key: "due_date", label: tr("التاريخ"), render: row => <span className={day(row.due_date) < today() ? "font-bold text-rose-600" : ""}>{day(row.due_date)}</span> },
        { key: "kind", label: tr("التنبيه"), render: row => ALERT_LABELS[row.kind] ?? row.kind },
        { key: "asset_no", label: tr("الأصل"), render: row => <span>{row.asset_no} <small className="text-slate-500">{row.asset_name}</small></span> },
        { key: "detail", label: tr("التفاصيل") },
      ]} />
    </SectionCard>}
    <div className="grid gap-4 xl:grid-cols-2">
      <SectionCard title={tr("القيمة حسب التصنيف")}>
        <div className="space-y-3">
          {(data.byCategory ?? []).map((row: Row) => <div key={row.name}>
            <div className="mb-1 flex justify-between text-xs"><b>{row.name} <span className="font-normal text-slate-400">({row.count})</span></b><span dir="ltr">{money(row.net_book_value)} / {money(row.cost)}</span></div>
            <div className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div className="h-full rounded-full bg-slate-300 dark:bg-slate-600" style={{ width: `${(n(row.cost) / maxCost) * 100}%` }}>
                <div className="h-full rounded-full bg-teal-500" style={{ width: `${n(row.cost) ? (n(row.net_book_value) / n(row.cost)) * 100 : 0}%` }} />
              </div>
            </div>
          </div>)}
          {!(data.byCategory ?? []).length && <p className="py-8 text-center text-sm text-slate-400">{tr("لا توجد أصول مفعّلة بعد")}</p>}
        </div>
      </SectionCard>
      <SectionCard title={tr("آخر الحركات")}>
        <DataTable rows={data.recent ?? []} footer={false} maxHeight="320px" columns={[
          { key: "transaction_date", label: tr("التاريخ"), render: row => day(row.transaction_date) },
          { key: "asset_no", label: tr("الأصل"), render: row => <span>{row.asset_no} <small className="text-slate-400">{row.asset_name}</small></span> },
          { key: "transaction_type", label: tr("النوع"), render: row => transactionLabel(row.transaction_type) },
          { key: "amount", label: tr("المبلغ"), numeric: true },
        ]} empty={tr("لا توجد حركات")} />
      </SectionCard>
    </div>
  </div>
}

function AssetList({ assets, lookups, onOpen }: { assets: Row[]; lookups: Lookups; onOpen: (id: number) => void }) {
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState<number | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [location, setLocation] = useState<number | null>(null)
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return assets.filter(row => (!term || `${row.asset_no} ${row.name} ${row.serial_number ?? ""} ${row.barcode ?? ""}`.toLowerCase().includes(term))
      && (!category || Number(row.category_id) === category) && (!status || row.status === status) && (!location || Number(row.location_id) === location))
  }, [assets, search, category, status, location])
  const columns: Column[] = [
    { key: "asset_no", label: tr("رقم الأصل"), render: row => <b className="font-mono">{row.asset_no}</b>, csv: row => row.asset_no },
    { key: "name", label: tr("الأصل"), render: row => <span>{row.parent_asset_no && <small className="me-1 rounded bg-slate-100 px-1.5 text-slate-700">{tr("مكوّن ")}{row.parent_asset_no}</small>}{row.name}</span>, csv: row => row.name },
    { key: "category_name", label: tr("التصنيف") },
    { key: "acquisition_date", label: tr("الاقتناء"), render: row => day(row.acquisition_date), csv: row => day(row.acquisition_date) },
    { key: "location_name", label: tr("الموقع") },
    { key: "cost_center_name", label: tr("مركز التكلفة") },
    { key: "status", label: tr("الحالة"), render: row => <StatusBadge status={row.status} />, csv: row => (ASSET_STATUSES as Row)[row.status] },
    { key: "book_cost", label: tr("التكلفة"), numeric: true, total: true },
    { key: "accumulated_depreciation", label: tr("المتراكم"), numeric: true, total: true },
    { key: "net_book_value", label: tr("القيمة الدفترية"), numeric: true, total: true },
  ]
  return <SectionCard title={tr("سجل الأصول ({0})", filtered.length)} actions={<>
    <Button size="sm" variant="outline" disabled={!filtered.length} onClick={() => printAssetLabels(filtered)}><Barcode className="me-1 h-4 w-4" />{tr("طباعة ملصقات الباركود")}</Button>
    <CsvButton onClick={() => exportCsv("fixed-assets", columns, filtered)} disabled={!filtered.length} />
  </>}>
    <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="relative"><Search className="absolute start-3 top-2.5 h-4 w-4 text-slate-400" /><Input className="ps-9" value={search} onChange={event => setSearch(event.target.value)} placeholder={tr("رقم، اسم، رقم تسلسلي، باركود…")} /></div>
      <Select id="fa-list-cat" value={category} clearable placeholder={tr("كل التصنيفات")} options={toOptions(lookups.categories)} onChange={value => setCategory(value)} />
      <Select id="fa-list-status" value={status} clearable placeholder={tr("كل الحالات")} options={recordOptions(ASSET_STATUSES)} onChange={value => setStatus(value)} />
      <Select id="fa-list-loc" value={location} clearable placeholder={tr("كل المواقع")} options={toOptions(lookups.locations)} onChange={value => setLocation(value)} />
    </div>
    <DataTable rows={filtered} columns={columns} onRowClick={row => onOpen(Number(row.id))} empty={tr("لا توجد أصول — أضف أصلاً جديداً أو رسمل من فاتورة مشتريات")} />
  </SectionCard>
}

function TransactionLog({ lookups, refreshKey }: { lookups: Lookups; refreshKey: number }) {
  const [filters, setFilters] = useState<Row>({ from: `${today().slice(0, 4)}-01-01`, to: today(), types: null, category_id: null })
  const [rows, setRows] = useState<Row[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const run = async () => {
    setLoading(true)
    setError("")
    try {
      const params = new URLSearchParams({ type: "transactions", from: filters.from, to: filters.to })
      if (filters.types) params.set("types", filters.types)
      if (filters.category_id) params.set("category_id", String(filters.category_id))
      setRows((await api<{ rows: Row[] }>(`/api/fixed-assets/reports?${params}`)).rows)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر التحميل"))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { void run() }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const columns: Column[] = [
    { key: "transaction_no", label: tr("رقم الحركة") },
    { key: "transaction_date", label: tr("التاريخ"), render: row => day(row.transaction_date), csv: row => day(row.transaction_date) },
    { key: "transaction_type", label: tr("النوع"), render: row => transactionLabel(row.transaction_type), csv: row => transactionLabel(row.transaction_type) },
    { key: "asset_no", label: tr("رقم الأصل") }, { key: "asset_name", label: tr("الأصل") }, { key: "category_name", label: tr("التصنيف") },
    { key: "amount", label: tr("المبلغ"), numeric: true, total: true },
    { key: "cost_delta", label: tr("أثر التكلفة"), numeric: true, total: true },
    { key: "accumulated_delta", label: tr("أثر المتراكم"), numeric: true, total: true },
    { key: "journal_code", label: tr("القيد") }, { key: "notes", label: tr("ملاحظات") },
  ]
  return <SectionCard title={tr("سجل حركات الأصول")} actions={rows ? <CsvButton onClick={() => exportCsv("fixed-asset-transactions", columns, rows)} disabled={!rows.length} /> : null}>
    <div className="mb-3 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Field label={tr("من")} htmlFor="fa-tx-from"><Input id="fa-tx-from" type="date" value={filters.from} onChange={event => setFilters({ ...filters, from: event.target.value })} /></Field>
      <Field label={tr("إلى")} htmlFor="fa-tx-to"><Input id="fa-tx-to" type="date" value={filters.to} onChange={event => setFilters({ ...filters, to: event.target.value })} /></Field>
      <Field label={tr("نوع الحركة")} htmlFor="fa-tx-type"><Select id="fa-tx-type" value={filters.types} clearable placeholder={tr("كل الأنواع")} options={recordOptions(TRANSACTION_TYPES)} onChange={value => setFilters({ ...filters, types: value })} /></Field>
      <Field label={tr("التصنيف")} htmlFor="fa-tx-cat"><Select id="fa-tx-cat" value={filters.category_id} clearable placeholder={tr("كل التصنيفات")} options={toOptions(lookups.categories)} onChange={value => setFilters({ ...filters, category_id: value })} /></Field>
      <Button onClick={() => void run()} disabled={loading}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض")}</Button>
    </div>
    {error && <Alert variant="destructive" className="mb-3 border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
    <DataTable rows={rows ?? []} columns={columns} empty={loading ? tr("جاري التحميل…") : tr("لا توجد حركات")} />
  </SectionCard>
}
