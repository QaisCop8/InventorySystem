"use client"

import { tr, appDir, translateText } from "@/lib/i18n"
import { useMemo, useState } from "react"
import { FileBarChart, Loader2, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { READING_STATUS_LABEL } from "@/lib/municipality-calc"
import { errorText, munGet, optionName, SELECT_CLASS, SUBSCRIPTION_STATUS_OPTIONS, useMunSetup } from "@/components/municipalities/mun-shared"
import { flagText } from "@/components/municipalities/mun-readings"

// تقارير البلديات (lib/municipality-reports.ts): تقرير واحد يُختار من القائمة بفلاتره، ويُعرض في ReportGrid (تصدير/طباعة).
type Row = Record<string, any>
const REPORTS = [
  { key: "subscribers", label: "تقرير المشتركين", filters: ["service", "zone", "category", "status", "to"] },
  { key: "statement", label: "كشف حساب مواطن", filters: ["citizen", "from", "to"] },
  { key: "readings", label: "تقرير القراءات والعدادات غير المقروءة", filters: ["service", "zone", "year", "month", "reading_status"] },
  { key: "consumption", label: "الاستهلاك حسب الفئة والمنطقة", filters: ["service", "zone", "category", "from", "to"] },
  { key: "tiers", label: "تحليل الشرائح", filters: ["service", "from", "to"] },
  { key: "aging", label: "أعمار الذمم حسب الخدمة", filters: ["service", "zone", "to"] },
  { key: "collections", label: "التحصيلات حسب المحصّل واليوم", filters: ["service", "from", "to"] },
  { key: "revenue", label: "الإيرادات حسب الخدمة والتعرفة", filters: ["service", "from", "to"] },
] as const
type ReportKey = (typeof REPORTS)[number]["key"]
const str = (value: unknown) => (value == null ? "" : String(value))
const zoneText = (row: Row) => [row.town, row.neighbourhood].filter(Boolean).join(" — ")

function columnsFor(key: ReportKey): any[] {
  switch (key) {
    case "subscribers": return [
      { key: "code", label: tr("الاشتراك"), width: 110 }, { key: "legacy_ref", label: tr("حسب السجلات"), width: 110 },
      { key: "citizen_name", label: tr("المواطن"), width: "*", minWidth: 170 }, { key: "national_id", label: tr("رقم الهوية"), width: 110 }, { key: "phone", label: tr("الهاتف"), width: 110 },
      { key: "service_name", label: tr("الخدمة"), width: 90 }, { key: "category_name", label: tr("الفئة"), width: 100 }, { key: "town", label: tr("المنطقة"), width: 130, value: zoneText },
      { key: "status", label: tr("الحالة"), width: 90, value: (row: Row) => optionName(SUBSCRIPTION_STATUS_OPTIONS, row.status) },
      { key: "meter_serial", label: tr("العداد"), width: 110 }, { key: "tariff_name", label: tr("تعرفة خاصة"), width: 110 }, { key: "balance", label: tr("الرصيد"), type: "number", width: 110 },
    ]
    case "statement": return [
      { key: "vch_date", label: tr("التاريخ"), width: 110 }, { key: "vch_code", label: tr("رقم السند"), width: 130 },
      { key: "subscription_code", label: tr("الاشتراك"), width: 110 }, { key: "service_name", label: tr("الخدمة"), width: 90 },
      { key: "note", label: tr("البيان"), width: "*", minWidth: 220, value: (row: Row) => translateText(str(row.note)) },
      { key: "debit", label: tr("مدين"), type: "number", width: 110 }, { key: "credit", label: tr("دائن"), type: "number", width: 110 }, { key: "balance", label: tr("الرصيد"), type: "number", width: 120, noSum: true },
    ]
    case "readings": return [
      { key: "period", label: tr("الفترة"), width: 80, value: (row: Row) => `${String(row.period_month).padStart(2, "0")}/${row.period_year}` },
      { key: "service_name", label: tr("الخدمة"), width: 90 }, { key: "subscription_code", label: tr("الاشتراك"), width: 110 },
      { key: "citizen_name", label: tr("المواطن"), width: "*", minWidth: 160 }, { key: "town", label: tr("المنطقة"), width: 120, value: zoneText }, { key: "meter_serial", label: tr("العداد"), width: 100 },
      { key: "prev_reading", label: tr("السابقة"), type: "number", width: 90, noSum: true }, { key: "current_reading", label: tr("الحالية"), type: "number", width: 90, noSum: true },
      { key: "consumption", label: tr("الاستهلاك"), type: "number", width: 90 }, { key: "average_consumption", label: tr("المعدل"), type: "number", width: 80, noSum: true },
      { key: "status", label: tr("الحالة"), width: 90, value: (row: Row) => tr((READING_STATUS_LABEL as Record<string, string>)[row.status] || row.status) },
      { key: "flags", label: tr("ملاحظات التدقيق"), width: 180, value: (row: Row) => flagText(row.flags) },
    ]
    case "consumption": return [
      { key: "service_name", label: tr("الخدمة"), width: 100 }, { key: "category_name", label: tr("الفئة"), width: 120 }, { key: "town", label: tr("المنطقة"), width: "*" },
      { key: "subscribers", label: tr("المشتركون"), type: "number", width: 100 }, { key: "bills", label: tr("الفواتير"), type: "number", width: 90 },
      { key: "consumption", label: tr("الاستهلاك"), type: "number", width: 110 }, { key: "avg_consumption", label: tr("متوسط الفاتورة"), type: "number", width: 110, noSum: true },
      { key: "estimated_bills", label: tr("تقديرية"), type: "number", width: 90 }, { key: "amount", label: tr("قيمة الخدمة"), type: "number", width: 120 },
    ]
    case "tiers": return [
      { key: "service_name", label: tr("الخدمة"), width: 100 }, { key: "label", label: tr("الشريحة"), width: "*", value: (row: Row) => translateText(str(row.label)) },
      { key: "bills", label: tr("الفواتير"), type: "number", width: 90 }, { key: "quantity", label: tr("الكمية"), type: "number", width: 110 },
      { key: "avg_price", label: tr("متوسط السعر"), type: "number", width: 100, noSum: true }, { key: "amount", label: tr("المبلغ"), type: "number", width: 120 },
    ]
    case "aging": return [
      { key: "service_name", label: tr("الخدمة"), width: "*" }, { key: "bills", label: tr("الفواتير"), type: "number", width: 90 },
      { key: "not_due", label: tr("غير مستحق"), type: "number", width: 110 }, { key: "d30", label: tr("1 - 30 يوم"), type: "number", width: 110 },
      { key: "d60", label: tr("31 - 60 يوم"), type: "number", width: 110 }, { key: "d90", label: tr("61 - 90 يوم"), type: "number", width: 110 },
      { key: "d90p", label: tr("أكثر من 90 يوم"), type: "number", width: 120 }, { key: "total", label: tr("الإجمالي"), type: "number", width: 120 },
    ]
    case "collections": return [
      { key: "day", label: tr("اليوم"), width: 110, value: (row: Row) => str(row.day).slice(0, 10) }, { key: "collector", label: tr("المحصّل"), width: "*" },
      { key: "service_name", label: tr("الخدمة"), width: 110 }, { key: "receipts", label: tr("سندات القبض"), type: "number", width: 110 },
      { key: "subscriptions", label: tr("الاشتراكات"), type: "number", width: 100 }, { key: "amount", label: tr("المبلغ"), type: "number", width: 120 }, { key: "discount", label: tr("خصم التسوية"), type: "number", width: 110 },
    ]
    case "revenue": return [
      { key: "service_name", label: tr("الخدمة"), width: 110 }, { key: "tariff_name", label: tr("التعرفة"), width: "*" }, { key: "bills", label: tr("الفواتير"), type: "number", width: 90 },
      { key: "consumption", label: tr("الاستهلاك"), type: "number", width: 110 }, { key: "service_amount", label: tr("قيمة الخدمة"), type: "number", width: 120 },
      { key: "fees_amount", label: tr("الرسوم"), type: "number", width: 100 }, { key: "amount", label: tr("الإجمالي"), type: "number", width: 120 },
      { key: "collected", label: tr("المحصّل منها"), type: "number", width: 120 }, { key: "discounted", label: tr("خصم التسوية"), type: "number", width: 110 },
    ]
  }
}

export default function MunReports() {
  const { setup, setupError } = useMunSetup()
  const year = new Date().getFullYear()
  const [report, setReport] = useState<ReportKey>("subscribers")
  const [filters, setFilters] = useState<Record<string, string>>({ service_id: "", zone_id: "", category_id: "", status: "", from: `${year}-01-01`, to: "", year: String(year), month: "" })
  const [citizen, setCitizen] = useState<{ id: number; name: string } | null>(null)
  const [citizenSearch, setCitizenSearch] = useState("")
  const [citizens, setCitizens] = useState<Row[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [ran, setRan] = useState<ReportKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const def = REPORTS.find((row) => row.key === report)!
  const has = (name: string) => (def.filters as readonly string[]).includes(name)
  const set = (key: string, value: string) => setFilters((current) => ({ ...current, [key]: value }))

  const run = async () => {
    setBusy(true); setError("")
    try {
      const query = new URLSearchParams({ view: "report", report })
      const map: Record<string, string> = { service: "service_id", zone: "zone_id", category: "category_id", status: "status", reading_status: "status", from: "from", to: "to", year: "year", month: "month" }
      for (const name of def.filters) {
        if (name === "citizen") { if (citizen) query.set("citizen_id", String(citizen.id)); continue }
        const key = map[name]
        const value = name === "reading_status" ? filters.reading_status : filters[key]
        if (value) query.set(key, value)
      }
      setRows((await munGet<{ rows: Row[] }>(query.toString())).rows || []); setRan(report)
    } catch (cause) { setError(errorText(cause, tr("تعذر تشغيل التقرير"))) } finally { setBusy(false) }
  }
  const findCitizen = async () => {
    if (!citizenSearch.trim()) return
    try {
      const list = (await munGet<{ rows: Row[] }>(`view=citizens&search=${encodeURIComponent(citizenSearch.trim())}`)).rows || []
      if (list.length === 1) { setCitizen({ id: Number(list[0].id), name: list[0].name }); setCitizens([]) } else setCitizens(list)
    } catch (cause) { setError(errorText(cause, tr("تعذر البحث"))) }
  }
  const columns = useMemo(() => (ran ? columnsFor(ran).map(({ noSum, ...column }) => (column.type === "number" && !noSum ? { ...column, total: true } : column)) : []), [ran])
  const label = tr(def.label)

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("تقارير البلديات")} icon={FileBarChart} category={tr("البلديات")} subtitle={tr("المشتركون، كشوف الحساب، القراءات، الاستهلاك، أعمار الذمم، التحصيلات والإيرادات")} />
      <FormErrorMessages error={error || setupError} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,170px),1fr))] items-end gap-2 rounded-2xl border bg-white p-3 dark:bg-slate-950">
        <div className="grid gap-1 min-[560px]:col-span-2"><Label>{tr("التقرير")}</Label>
          <select value={report} onChange={(event) => { setReport(event.target.value as ReportKey); setRows([]); setRan(null) }} className={SELECT_CLASS}>
            {REPORTS.map((row) => <option key={row.key} value={row.key}>{tr(row.label)}</option>)}
          </select></div>
        {has("citizen") && <div className="grid gap-1 min-[560px]:col-span-2"><Label>{tr("المواطن")}{citizen ? `: ${citizen.name}` : ""}</Label>
          <div className="flex gap-1"><Input value={citizenSearch} onChange={(event) => setCitizenSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void findCitizen() }} placeholder={tr("اسم المواطن، رقم الهوية، رقم الاشتراك، الهاتف")} className="h-9" />
            <Button variant="outline" className="h-9" onClick={() => void findCitizen()}><Search className="h-4 w-4" /></Button></div>
          {citizens.length > 1 && <select className={SELECT_CLASS} value="" onChange={(event) => { const row = citizens.find((c) => String(c.id) === event.target.value); if (row) { setCitizen({ id: Number(row.id), name: row.name }); setCitizens([]) } }}>
            <option value="">{tr("اختر من {0}", citizens.length)}</option>{citizens.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select>}
        </div>}
        {has("service") && <div className="grid gap-1"><Label>{tr("الخدمة")}</Label>
          <select value={filters.service_id} onChange={(event) => set("service_id", event.target.value)} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{setup.services.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>}
        {has("zone") && <div className="grid gap-1"><Label>{tr("المنطقة")}</Label>
          <select value={filters.zone_id} onChange={(event) => set("zone_id", event.target.value)} className={SELECT_CLASS}>
            <option value="">{tr("كل المناطق")}</option>{setup.zones.map((zone) => <option key={zone.id} value={zone.id}>{[zone.town, zone.neighbourhood].filter(Boolean).join(" — ")}</option>)}</select></div>}
        {has("category") && <div className="grid gap-1"><Label>{tr("الفئة")}</Label>
          <select value={filters.category_id} onChange={(event) => set("category_id", event.target.value)} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{setup.categories.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>}
        {has("status") && <div className="grid gap-1"><Label>{tr("الحالة")}</Label>
          <select value={filters.status} onChange={(event) => set("status", event.target.value)} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option>{SUBSCRIPTION_STATUS_OPTIONS.map((row) => <option key={row.id} value={row.id}>{tr(row.name)}</option>)}</select></div>}
        {has("reading_status") && <div className="grid gap-1"><Label>{tr("حالة القراءة")}</Label>
          <select value={filters.reading_status || ""} onChange={(event) => set("reading_status", event.target.value)} className={SELECT_CLASS}>
            <option value="">{tr("الكل")}</option><option value="pending">{tr("غير مقروء")}</option><option value="estimated">{tr("تقديري")}</option><option value="read">{tr("مقروء")}</option><option value="review">{tr("للمراجعة")}</option></select></div>}
        {has("year") && <div className="grid gap-1"><Label>{tr("السنة")}</Label><Input type="number" dir="ltr" value={filters.year} onChange={(event) => set("year", event.target.value)} className="h-9" /></div>}
        {has("month") && <div className="grid gap-1"><Label>{tr("الشهر")}</Label><Input type="number" dir="ltr" min={1} max={12} value={filters.month} onChange={(event) => set("month", event.target.value)} className="h-9" /></div>}
        {has("from") && <div className="grid gap-1"><Label>{tr("من تاريخ")}</Label><Input type="date" value={filters.from} onChange={(event) => set("from", event.target.value)} className="h-9" /></div>}
        {has("to") && <div className="grid gap-1"><Label>{tr("إلى تاريخ")}</Label><Input type="date" value={filters.to} onChange={(event) => set("to", event.target.value)} className="h-9" /></div>}
        <Button data-report-apply className="h-9" onClick={() => void run()} disabled={busy}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض التقرير")}</Button>
      </div>
      {ran && <ReportGrid rows={rows} columns={columns} exportFileName={label} emptyText={tr("لا بيانات بهذه الشروط")} />}
    </div>
  )
}
