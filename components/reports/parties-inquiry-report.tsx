"use client"

import { appDir, tr } from "@/lib/i18n"
import { arabicWordsMatch } from "@/lib/arabic-search"
import { amountNumberFormat } from "@/lib/decimals"
import { readJsonResponse } from "@/lib/read-json-response"
import { openAccountStatement } from "@/lib/statement-prefill"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { useEffect, useMemo, useState } from "react"
import { Loader2, Printer, RefreshCcw, Search, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { listToday } from "@/components/common/voucher-list-table"
import { ReportMultiChoice, type ReportOption } from "@/components/reports/account-statement-report"
import { ReportCurrencyFilter } from "@/components/reports/report-currency-filter"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportGrid } from "@/components/reports/report-grid"
import { ReportHeader, ReportPage } from "@/components/reports/report-page"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { useInquiryColumns, type InquiryColumn } from "@/components/reports/inquiry-columns"

// استعلام الزبائن / استعلام الموردين — app/api/reports/parties-inquiry
type Kind = "customers" | "suppliers"
type Meta = { currencies: any[]; salesmen: ReportOption[]; price_categories: ReportOption[]; classifications: ReportOption[]; cities: string[]; branches: ReportOption[] }
type Data = { rows: any[]; currency_code: string; base_currency_code: string; to_date: string }
const NO_META: Meta = { currencies: [], salesmen: [], price_categories: [], classifications: [], cities: [], branches: [] }
const emptyFilters = (currency = 0) => ({
  search: "", from_code: "", to_code: "", region: "", city: "", status: "all", behavior: "all", to_date: listToday(), idle_since: "", report_currency_id: currency,
  salesman_ids: [] as number[], price_category_ids: [] as number[], classification_ids: [] as number[], branch_ids: [] as number[],
})
const money = amountNumberFormat("en-US")
const count = (value: number) => value.toLocaleString("en-US")

function PartiesInquiryReport({ kind }: { kind: Kind }) {
  const suppliers = kind === "suppliers"
  const title = suppliers ? tr("استعلام الموردين") : tr("استعلام الزبائن")
  const failed = suppliers ? tr("تعذر تحميل استعلام الموردين") : tr("تعذر تحميل استعلام الزبائن")
  const [meta, setMeta] = useState<Meta>(NO_META)
  const [filters, setFilters] = useState(emptyFilters())
  const [data, setData] = useState<Data | null>(null)
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [resultSearch, setResultSearch] = useState("")
  const set = (values: Partial<ReturnType<typeof emptyFilters>>) => setFilters((current) => ({ ...current, ...values }))

  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/reports/parties-inquiry?kind=${kind}&meta=1`, { signal: controller.signal }).then(async (response) => {
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل الفلاتر"))
      setMeta(body)
      setFilters(emptyFilters(Number(body.currencies?.[0]?.id || 0)))
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message) }).finally(() => { if (!controller.signal.aborted) setLoadingMeta(false) })
    return () => controller.abort()
  }, [kind])

  const load = async () => {
    setLoading(true); setError("")
    try {
      const params = new URLSearchParams({ kind })
      for (const [key, value] of Object.entries(filters)) if (Array.isArray(value) ? value.length : value) params.set(key, Array.isArray(value) ? value.join(",") : String(value))
      const response = await fetch(`/api/reports/parties-inquiry?${params}`)
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || failed)
      setData(body)
    } catch (cause) {
      setData(null); setError(cause instanceof Error ? cause.message : failed)
    } finally { setLoading(false) }
  }

  const base = data?.base_currency_code || meta.currencies[0]?.currency_code || ""
  const columns = useMemo<InquiryColumn[]>(() => {
    const basic = tr("البيانات الأساسية"), contact = tr("الاتصال والعنوان"), balance = tr("الرصيد"), moves = tr("الحركات"), account = tr("الحساب"), other = tr("أخرى")
    const later = { optional: true }
    const text = (group: string, key: string, label: string, width = 130, more: Partial<InquiryColumn> = {}): InquiryColumn => ({ group, key, label, width, ...more })
    const number = (group: string, key: string, label: string, more: Partial<InquiryColumn> = {}): InquiryColumn => ({ group, key, label, type: "number", width: 125, ...more })
    const link = { link: { kind: suppliers ? "supplier" as const : "customer" as const, id: (row: any) => row.customer_id } }
    const red = (key: string) => ({ render: (row: any) => row[key] == null ? "" : <span dir="ltr" className={row[key] < 0 ? "font-bold tabular-nums text-rose-700" : "tabular-nums"}>{money.format(row[key])}</span> })
    return [
      text(basic, "customer_code", suppliers ? tr("رقم المورد") : tr("رقم الزبون"), 130, link),
      text(basic, "customer_name", suppliers ? tr("اسم المورد") : tr("اسم الزبون"), 260, { ...link, minWidth: 200 }),
      text(basic, "name_en", tr("الاسم الآخر"), 200, later),
      text(basic, "status", tr("الحالة"), 90, { value: (row: any) => (row.active ? tr("نشط") : tr("غير نشط")) }),
      text(basic, "classification", tr("التصنيف"), 140, later),
      text(basic, "business_nature", tr("طبيعة العمل"), 140, later),
      text(basic, "job_title", tr("المسمى الوظيفي"), 130, later),
      text(basic, "salesman", tr("المندوب"), 130, suppliers ? later : {}),
      text(basic, "price_category", tr("فئة السعر"), 110, later),
      text(basic, "tax_number", tr("الرقم الضريبي"), 130, later),
      text(basic, "id_number", tr("رقم الهوية"), 120, later),
      text(basic, "registration_date", tr("تاريخ التسجيل"), 110, later),
      text(contact, "mobile1", tr("الهاتف"), 120),
      text(contact, "mobile2", tr("هاتف 2"), 120, later),
      text(contact, "whatsapp1", tr("واتساب"), 120, later),
      text(contact, "whatsapp2", tr("واتساب 2"), 120, later),
      text(contact, "email", tr("البريد الإلكتروني"), 180, later),
      text(contact, "city", tr("المدينة"), 110),
      text(contact, "region", tr("المنطقة"), 120, later),
      text(contact, "address", tr("العنوان"), 180, later),
      number(balance, "debit", tr("مدين"), { total: true }),
      number(balance, "credit", tr("دائن"), { total: true }),
      number(balance, "balance", tr("الرصيد"), { ...later, total: true, ...red("balance") }),
      number(balance, "cheques", tr("شيكات"), { ...later, total: true }),
      number(balance, "returned_cheques", tr("الشيكات الراجعة"), { ...later, total: true }),
      number(balance, "balance_with_cheques", tr("الرصيد مع الشيكات"), { ...later, total: true, width: 150 }),
      number(balance, "credit_limit", tr("سقف الدين ({0})", base), { ...(suppliers ? later : {}), width: 140 }),
      number(balance, "limit_remaining", tr("المتبقي من السقف ({0})", base), { ...later, width: 170, ...red("limit_remaining") }),
      text(moves, "last_movement", tr("آخر حركة"), 110),
      text(moves, "last_invoice", suppliers ? tr("آخر فاتورة مشتريات") : tr("آخر فاتورة مبيعات"), 140, later),
      text(moves, "last_payment", suppliers ? tr("آخر سند صرف") : tr("آخر سند قبض"), 120, later),
      text(account, "account_code", tr("رقم الحساب"), 130, later),
      text(account, "father_account", tr("الحساب الرئيسي"), 220, later),
      text(account, "account_currency", tr("عملة الحساب"), 100, later),
      number(other, "sales_commission", tr("عمولة البيع"), later),
      number(other, "collection_commission", tr("عمولة التحصيل"), later),
      text(other, "general_notes", tr("ملاحظات"), 200, later),
      text(other, "transaction_notes", tr("ملاحظات الحركات"), 200, later),
      text(other, "created_at", tr("تاريخ الإدخال"), 110, later),
      text(other, "updated_at", tr("تاريخ التعديل"), 110, later),
    ]
  }, [suppliers, base])
  const { visible, picker } = useInquiryColumns(kind, columns)

  const rows = useMemo(() => {
    const list = data?.rows || []
    return resultSearch.trim() ? list.filter((row) => arabicWordsMatch(visible.map((column) => row[column.key] ?? "").join(" "), resultSearch)) : list
  }, [data, resultSearch, visible])
  const sum = (key: "debit" | "credit") => rows.reduce((total, row) => total + Number(row[key] || 0), 0)
  const choice = (key: "status" | "behavior" | "city", label: string, list: [string, string][]) => <div className="space-y-2"><Label>{label}</Label><Select value={filters[key] || "all"} onValueChange={(value) => set({ [key]: value === "all" && key === "city" ? "" : value })} dir={appDir()}><SelectTrigger className="w-full rounded-xl" aria-label={label}><SelectValue /></SelectTrigger><SelectContent>{list.map(([value, name]) => <SelectItem key={value} value={value}>{name}</SelectItem>)}</SelectContent></Select></div>
  const field = (key: "search" | "from_code" | "to_code" | "region", label: string, ltr = false) => <div className="space-y-2"><Label>{label}</Label><Input dir={ltr ? "ltr" : undefined} value={filters[key]} onChange={(event) => set({ [key]: event.target.value })} data-report-apply-on-enter onKeyDown={(event) => { if (event.key === "Enter") void load() }} /></div>
  const date = (key: "to_date" | "idle_since", label: string) => <div data-no-period className="space-y-2"><Label>{label}</Label><Input type="date" lang="en" dir="ltr" value={filters[key]} onChange={(event) => set({ [key]: event.target.value })} /></div>

  return <ReportPage loading={loading || loadingMeta}>
    <ReportHeader icon={Users} category={tr("تقارير محاسبية")} title={title}
      description={suppliers ? tr("بيانات الموردين مع أرصدتهم وشيكاتهم وآخر حركاتهم في جدول واحد") : tr("بيانات الزبائن مع أرصدتهم وسقف الدين وشيكاتهم وآخر حركاتهم في جدول واحد")}
      actions={<Button className="bg-white text-slate-900 hover:bg-slate-100" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!rows.length}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>} />
    <ReportFilters>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {field("search", tr("الرقم/الاسم/الهاتف"))}
        {field("from_code", tr("من رقم"), true)}
        {field("to_code", tr("إلى رقم"), true)}
        {choice("behavior", tr("الرصيد"), [["all", tr("كل الأرصدة")], ["nonzero", tr("لها رصيد")], ["debit", tr("أرصدة مدينة")], ["credit", tr("أرصدة دائنة")], ["zero", tr("أرصدة صفرية")], ["over_limit", tr("تجاوزت سقف الدين")]])}
        {date("to_date", tr("الرصيد حتى تاريخ"))}
        <ReportCurrencyFilter currencies={meta.currencies} value={filters.report_currency_id} onChange={(report_currency_id) => set({ report_currency_id })} />
        {date("idle_since", tr("بلا حركة منذ"))}
        {choice("status", tr("الحالة"), [["all", tr("الكل")], ["active", tr("نشط")], ["inactive", tr("غير نشط")]])}
        <ReportMultiChoice label={tr("المندوب")} options={meta.salesmen} selected={filters.salesman_ids} onChange={(salesman_ids) => set({ salesman_ids })} placeholder={tr("جميع المندوبين")} />
        {meta.cities.length > 0 && choice("city", tr("المدينة"), [["all", tr("جميع المدن")], ...meta.cities.map((name): [string, string] => [name, name])])}
        {field("region", tr("المنطقة/العنوان"))}
        {meta.classifications.length > 0 && <ReportMultiChoice label={tr("التصنيف")} options={meta.classifications} selected={filters.classification_ids} onChange={(classification_ids) => set({ classification_ids })} placeholder={tr("جميع التصنيفات")} />}
        {!suppliers && <ReportMultiChoice label={tr("فئة السعر")} options={meta.price_categories} selected={filters.price_category_ids} onChange={(price_category_ids) => set({ price_category_ids })} placeholder={tr("جميع الفئات")} />}
        <ReportMultiChoice label={tr("الفرع")} options={meta.branches} selected={filters.branch_ids} onChange={(branch_ids) => set({ branch_ids })} placeholder={tr("جميع الفروع")} />
      </div>
      <div className="report-filter-actions">
        <Button variant="outline" onClick={() => { setFilters(emptyFilters(Number(meta.currencies[0]?.id || 0))); setData(null); setResultSearch(""); setError("") }}><RefreshCcw className="me-2 h-4 w-4" />{tr("مسح الفلاتر")}</Button>
        <Button data-report-apply onClick={() => void load()} disabled={loading || loadingMeta}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض التقرير")}</Button>
      </div>
    </ReportFilters>
    {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    <section className="grid shrink-0 grid-cols-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-4">
      <ReportSummaryCard label={suppliers ? tr("عدد الموردين") : tr("عدد الزبائن")}>{count(rows.length)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("إجمالي المدين")}>{money.format(sum("debit"))} {data?.currency_code}</ReportSummaryCard>
      <ReportSummaryCard label={tr("إجمالي الدائن")}>{money.format(sum("credit"))} {data?.currency_code}</ReportSummaryCard>
      <ReportSummaryCard label={tr("تجاوزوا سقف الدين")}>{count(rows.filter((row) => row.over_limit).length)}</ReportSummaryCard>
    </section>
    <section className="report-results">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div><h2 className="font-bold">{tr("الأرصدة حتى ")}{data?.to_date || filters.to_date}</h2><p className="text-xs text-muted-foreground">{count(rows.length)} {suppliers ? tr("مورد") : tr("زبون")}{rows.length > 0 && <> · {tr("نقر مزدوج لفتح كشف الحساب في تبويب جديد")}</>}</p></div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-48 flex-1 sm:w-72"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={resultSearch} onChange={(event) => setResultSearch(event.target.value)} placeholder={tr("ابحث داخل النتائج...")} className="rounded-xl bg-muted/40 ps-9" /></div>
          {picker}
        </div>
      </div>
      <ReportGrid fillWidth key={visible.map((column) => column.key).join()} rows={rows} columns={visible} exportFileName={title} emptyText={loading ? undefined : tr("لا توجد نتائج لعرضها")}
        onRowDoubleClick={(row: any) => openAccountStatement("receivables", Number(row.account_id), data?.to_date)} />
    </section>
  </ReportPage>
}

export const CustomersInquiryReport = () => <PartiesInquiryReport kind="customers" />
export const SuppliersInquiryReport = () => <PartiesInquiryReport kind="suppliers" />
