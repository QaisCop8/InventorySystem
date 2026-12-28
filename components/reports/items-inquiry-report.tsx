"use client"

import { appDir, tr } from "@/lib/i18n"
import { arabicWordsMatch } from "@/lib/arabic-search"
import { amountNumberFormat } from "@/lib/decimals"
import { openSectionInNewTab } from "@/lib/new-tab-handoff"
import { readJsonResponse } from "@/lib/read-json-response"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { useEffect, useMemo, useState } from "react"
import { Loader2, PackageSearch, Printer, RefreshCcw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ReportMultiChoice, type ReportOption } from "@/components/reports/account-statement-report"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportGrid } from "@/components/reports/report-grid"
import { ReportHeader, ReportPage } from "@/components/reports/report-page"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { useInquiryColumns, type InquiryColumn } from "@/components/reports/inquiry-columns"

// استعلام الأصناف — app/api/reports/items-inquiry
type Meta = { groups: ReportOption[]; brands: ReportOption[]; warehouses: ReportOption[]; branches: ReportOption[] }
type Data = { rows: any[]; show_purchase: boolean; show_cost: boolean; price_categories: { id: number; name: string }[]; brand_types: { id: number; name: string }[] }
const EMPTY = { search: "", from_code: "", to_code: "", shelf: "", type: "1", status: "all", quantity: "all", group_ids: [] as number[], brand_ids: [] as number[], warehouse_ids: [] as number[], branch_ids: [] as number[] }
const money = amountNumberFormat("en-US")
const count = (value: number) => value.toLocaleString("en-US")
const TYPE_NAMES: Record<number, string> = { 1: "صنف", 2: "خدمة", 3: "أصل" }

export function ItemsInquiryReport() {
  const [meta, setMeta] = useState<Meta>({ groups: [], brands: [], warehouses: [], branches: [] })
  const [filters, setFilters] = useState(EMPTY)
  const [data, setData] = useState<Data | null>(null)
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [resultSearch, setResultSearch] = useState("")
  const set = (values: Partial<typeof EMPTY>) => setFilters((current) => ({ ...current, ...values }))

  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/reports/items-inquiry?meta=1", { signal: controller.signal }).then(async (response) => {
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل الفلاتر"))
      setMeta(body)
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message) }).finally(() => { if (!controller.signal.aborted) setLoadingMeta(false) })
    return () => controller.abort()
  }, [])

  const load = async () => {
    setLoading(true); setError("")
    try {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(filters)) if (value.length) params.set(key, Array.isArray(value) ? value.join(",") : value)
      const response = await fetch(`/api/reports/items-inquiry?${params}`)
      const body = await readJsonResponse(response)
      if (!response.ok) throw new Error(body.error || tr("تعذر تحميل استعلام الأصناف"))
      setData(body)
    } catch (cause) {
      setData(null); setError(cause instanceof Error ? cause.message : tr("تعذر تحميل استعلام الأصناف"))
    } finally { setLoading(false) }
  }

  const columns = useMemo<InquiryColumn[]>(() => {
    const basic = tr("البيانات الأساسية"), stock = tr("المخزون"), prices = tr("الأسعار"), brands = tr("العلامات التجارية"), specs = tr("المواصفات"), accounts = tr("الحسابات"), other = tr("أخرى")
    const text = (group: string, key: string, label: string, width = 130, more: Partial<InquiryColumn> = {}): InquiryColumn => ({ group, key, label, width, ...more })
    const number = (group: string, key: string, label: string, more: Partial<InquiryColumn> = {}): InquiryColumn => ({ group, key, label, type: "number", width: 115, ...more })
    const flag = (group: string, key: string, label: string): InquiryColumn => ({ group, key, label, width: 110, optional: true, value: (row: any) => (row[key] ? tr("نعم") : "") })
    const later = { optional: true }
    return [
      text(basic, "product_code", tr("رقم الصنف"), 140),
      text(basic, "product_name", tr("اسم الصنف"), 280, { minWidth: 220 }),
      text(basic, "product_name_en", tr("الاسم الآخر"), 200, later),
      text(basic, "barcode", tr("الباركود"), 150),
      text(basic, "category", tr("المجموعة"), 140),
      text(basic, "category_code", tr("رقم المجموعة"), 120, later),
      text(basic, "main_group", tr("المجموعة الرئيسية"), 140, later),
      text(basic, "type", tr("نوع الصنف"), 90, { ...later, value: (row: any) => tr(TYPE_NAMES[row.type] || "") }),
      text(basic, "status", tr("الحالة"), 90, { value: (row: any) => (row.status === 1 ? tr("نشط") : tr("مجمد")) }),
      text(basic, "main_unit", tr("الوحدة الرئيسية"), 110),
      text(basic, "other_units", tr("الوحدات الأخرى"), 180, later),
      number(stock, "balance", tr("الكمية الحالية"), { total: true }),
      number(stock, "min_quantity", tr("الحد الأدنى"), later),
      number(stock, "max_quantity", tr("الحد الأعلى"), later),
      number(stock, "reorder_quantity", tr("كمية إعادة الطلب"), later),
      number(stock, "minimum_order_quantity", tr("أقل كمية للطلب"), later),
      text(stock, "shelf", tr("الرف"), 110, later),
      text(stock, "default_store", tr("المستودع الافتراضي"), 140, later),
      text(stock, "last_movement", tr("آخر حركة"), 110, later),
      ...(data?.price_categories || []).map((row, index) => number(prices, `price_${row.id}`, tr("سعر {0}", row.name), index ? later : {})),
      text(prices, "price_currency", tr("عملة البيع"), 90),
      ...(data?.show_purchase === false ? [] : [
        number(prices, "last_purchase_price", tr("آخر سعر شراء")),
        text(prices, "purchase_currency", tr("عملة الشراء"), 90, later),
      ]),
      text(prices, "last_purchase_date", tr("آخر شراء"), 110, later),
      text(prices, "last_sale", tr("آخر بيع"), 110, later),
      ...(data?.show_cost === false ? [] : [
        number(prices, "average_cost", tr("متوسط الكلفة"), later),
        number(prices, "stock_value", tr("قيمة المخزون"), later),
        text(prices, "cost_currency", tr("عملة الكلفة"), 90, later),
      ]),
      text(prices, "tax_name", tr("التصنيف الضريبي"), 130, later),
      number(prices, "tax_percent", tr("نسبة الضريبة"), later),
      ...(data?.brand_types || []).map((row) => text(brands, `brand_${row.id}`, row.name, 130, later)),
      text(brands, "brand", tr("العلامة التجارية"), 130, later),
      text(brands, "manufacturer", tr("الشركة المصنعة"), 140, later),
      text(specs, "original_number", tr("الرقم الأصلي"), 130, later),
      text(specs, "factory_number", tr("رقم المصنع"), 130, later),
      text(specs, "model", tr("الموديل"), 120, later),
      number(specs, "length", tr("الطول"), later),
      number(specs, "width", tr("العرض"), later),
      number(specs, "height", tr("الارتفاع"), later),
      number(specs, "density", tr("الكثافة"), later),
      number(specs, "weight", tr("الوزن"), later),
      flag(specs, "has_expiry_date", tr("تاريخ صلاحية")),
      flag(specs, "has_batch_number", tr("رقم تشغيلي")),
      flag(specs, "serial_tracking", tr("سيريال")),
      flag(specs, "has_colors", tr("ألوان")),
      flag(specs, "pos_sold_using_scale", tr("يباع بالميزان")),
      flag(specs, "has_image", tr("له صورة")),
      text(accounts, "selling_account", tr("حساب المبيعات"), 210, later),
      text(accounts, "purchase_account", tr("حساب المشتريات"), 210, later),
      text(accounts, "selling_returns_account", tr("حساب مرتجعات المبيعات"), 210, later),
      text(accounts, "purchase_returns_account", tr("حساب مرتجعات المشتريات"), 210, later),
      text(accounts, "stock_end_account", tr("حساب تقييم بضاعة آخر المدة"), 210, later),
      text(accounts, "stock_start_account", tr("حساب تقييم بضاعة أول المدة"), 210, later),
      text(accounts, "production_account", tr("حساب الإنتاج"), 210, later),
      text(accounts, "lsti3mal_account", tr("حساب المصروف في سند الاستعمال"), 210, later),
      text(accounts, "cost_center", tr("مركز التكلفة"), 150, later),
      text(other, "description", tr("الوصف"), 200, later),
      text(other, "notes", tr("ملاحظات"), 200, later),
      text(other, "transaction_notes", tr("ملاحظات الحركات"), 200, later),
      text(other, "entry_date", tr("تاريخ الإدخال"), 110, later),
      text(other, "updated_at", tr("تاريخ التعديل"), 110, later),
    ]
  }, [data])
  const { visible, picker } = useInquiryColumns("items", columns)

  const rows = useMemo(() => {
    const list = data?.rows || []
    return resultSearch.trim() ? list.filter((row) => arabicWordsMatch(visible.map((column) => row[column.key] ?? "").join(" "), resultSearch)) : list
  }, [data, resultSearch, visible])
  const withBalance = useMemo(() => rows.filter((row) => Math.abs(row.balance || 0) > 1e-6), [rows])
  // قيمة المخزون لكل عملة على حدة — لا تُجمع عملات مختلفة
  const values = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of rows) if (row.stock_value) map.set(row.cost_currency || "", (map.get(row.cost_currency || "") || 0) + row.stock_value)
    return [...map]
  }, [rows])
  const choice = (key: "type" | "status" | "quantity", label: string, list: [string, string][]) => <div className="space-y-2"><Label>{label}</Label><Select value={filters[key] || "all"} onValueChange={(value) => set({ [key]: value })} dir={appDir()}><SelectTrigger className="w-full rounded-xl" aria-label={label}><SelectValue /></SelectTrigger><SelectContent>{list.map(([value, name]) => <SelectItem key={value} value={value}>{name}</SelectItem>)}</SelectContent></Select></div>
  const field = (key: "search" | "from_code" | "to_code" | "shelf", label: string, ltr = false) => <div className="space-y-2"><Label>{label}</Label><Input dir={ltr ? "ltr" : undefined} value={filters[key]} onChange={(event) => set({ [key]: event.target.value })} data-report-apply-on-enter onKeyDown={(event) => { if (event.key === "Enter") void load() }} /></div>

  return <ReportPage loading={loading || loadingMeta}>
    <ReportHeader icon={PackageSearch} category={tr("تقارير الأصناف")} title={tr("استعلام الأصناف")}
      description={tr("كل بيانات الأصناف مع أرصدتها وأسعارها وحساباتها في جدول واحد")}
      actions={<Button className="bg-white text-slate-900 hover:bg-slate-100" onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!rows.length}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>} />
    <ReportFilters>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {field("search", tr("رقم/اسم/باركود الصنف"))}
        {field("from_code", tr("من رقم صنف"), true)}
        {field("to_code", tr("إلى رقم صنف"), true)}
        <ReportMultiChoice label={tr("المجموعة")} options={meta.groups} selected={filters.group_ids} onChange={(group_ids) => set({ group_ids })} placeholder={tr("جميع المجموعات")} />
        {choice("type", tr("النوع"), [["1", tr("أصناف")], ["2", tr("خدمات")], ["all", tr("الكل")]])}
        {choice("quantity", tr("الكمية"), [["all", tr("كل الأصناف")], ["with", tr("التي لها كمية فقط")], ["zero", tr("كميتها صفر")], ["negative", tr("كميتها سالبة")], ["below", tr("أقل من الحد الأدنى")], ["above", tr("أعلى من الحد الأعلى")]])}
        {choice("status", tr("الحالة"), [["all", tr("الكل")], ["1", tr("نشط")], ["2", tr("مجمد")]])}
        <ReportMultiChoice label={tr("المستودع")} options={meta.warehouses} selected={filters.warehouse_ids} onChange={(warehouse_ids) => set({ warehouse_ids })} placeholder={tr("جميع المستودعات")} />
        <ReportMultiChoice label={tr("الفرع")} options={meta.branches} selected={filters.branch_ids} onChange={(branch_ids) => set({ branch_ids })} placeholder={tr("جميع الفروع")} />
        {meta.brands.length > 0 && <ReportMultiChoice label={tr("العلامة التجارية")} options={meta.brands} selected={filters.brand_ids} onChange={(brand_ids) => set({ brand_ids })} placeholder={tr("جميع العلامات")} />}
        {field("shelf", tr("الرف"))}
      </div>
      <div className="report-filter-actions">
        <Button variant="outline" onClick={() => { setFilters(EMPTY); setData(null); setResultSearch(""); setError("") }}><RefreshCcw className="me-2 h-4 w-4" />{tr("مسح الفلاتر")}</Button>
        <Button data-report-apply onClick={() => void load()} disabled={loading || loadingMeta}>{loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض التقرير")}</Button>
      </div>
    </ReportFilters>
    {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
    <section className="grid shrink-0 grid-cols-1 gap-[10px] sm:grid-cols-2 lg:grid-cols-3">
      <ReportSummaryCard label={tr("عدد الأصناف")}>{count(rows.length)}</ReportSummaryCard>
      <ReportSummaryCard label={tr("أصناف لها كمية")}>{count(withBalance.length)}</ReportSummaryCard>
      {data?.show_cost !== false && <ReportSummaryCard label={tr("قيمة المخزون (بمتوسط الكلفة)")} highlight>{values.length ? values.map(([currency, value]) => `${money.format(value)} ${currency}`).join(" · ") : money.format(0)}</ReportSummaryCard>}
    </section>
    <section className="report-results">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div><h2 className="font-bold">{tr("الأصناف")}</h2><p className="text-xs text-muted-foreground">{count(rows.length)}{tr(" صنف")}{rows.length > 0 && <> · {tr("نقر مزدوج على الصنف لفتح بطاقته في تبويب جديد")}</>}</p></div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-48 flex-1 sm:w-72"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={resultSearch} onChange={(event) => setResultSearch(event.target.value)} placeholder={tr("ابحث داخل النتائج...")} className="rounded-xl bg-muted/40 ps-9" /></div>
          {picker}
        </div>
      </div>
      <ReportGrid fillWidth key={visible.map((column) => column.key).join()} rows={rows} columns={visible} exportFileName={tr("استعلام الأصناف")} emptyText={loading ? undefined : tr("لا توجد نتائج لعرضها")}
        onRowDoubleClick={(row: any) => { if (row.type === 1) openSectionInNewTab("item-card-report", { item_card_product_id: String(row.id) }) }} />
    </section>
  </ReportPage>
}
