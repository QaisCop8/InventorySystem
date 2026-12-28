"use client"
import { tr } from "@/lib/i18n"
import { printReportFrom } from "@/lib/voucher-print/report-print"
import { exportToExcel } from "@/lib/export-excel"
import { openSectionInNewTab } from "@/lib/new-tab-handoff"

import { useEffect, useMemo, useRef, useState } from "react"
import { ClipboardList, Download, Loader2, Package, Printer, RotateCcw, Search } from "lucide-react"
import { useReportAccess } from "@/components/auth/use-report-access"
import { ReportMultiChoice, type ReportOption } from "@/components/reports/account-statement-report"
import { ReportFilters } from "@/components/reports/report-filters"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import { ReportHeader, ReportPage } from "@/components/reports/report-page"
import { ReportSummaryCard } from "@/components/reports/report-summary-card"
import { VoucherLink } from "@/components/reports/voucher-link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

// تقارير الأصناف والمخزون: شاشة واحدة بنفس الفلاتر لأرصدة الأصناف وحركة صنف والدفعات والصلاحيات.
// الأرصدة والدفعات من /api/reports/products-overview، والحركة من /api/reports/item-card (نفس بطاقة الصنف).

type Tab = "balance" | "movement" | "batch" | "expiry"
type Row = Record<string, any>
type Result = { key: string; rows: Row[]; info?: Row }

// التقرير المستقل المقابل لكل تبويب — صلاحياته (تصدير/طباعة) تسري هنا
const SECTIONS: Record<Tab, string> = {
  balance: "item-balances-report", movement: "item-card-report", batch: "expiry-balances-report", expiry: "expiry-balances-report",
}
const TITLES: Record<Tab, string> = {
  balance: tr("أرصدة الأصناف"), movement: tr("حركة الصنف"), batch: tr("الكميات حسب الباتش"), expiry: tr("تواريخ الصلاحية"),
}
const STOCK_STATUS: Record<string, { label: string; tone: string }> = {
  ok: { label: tr("متوفر"), tone: "" },
  low: { label: tr("تحت الحد الأدنى"), tone: "is-wait" },
  out: { label: tr("نافد"), tone: "is-late" },
  negative: { label: tr("رصيد سالب"), tone: "is-late" },
}
const EXPIRY_STATUS: Record<string, { label: string; tone: string }> = {
  valid: { label: tr("ساري"), tone: "" },
  near: { label: tr("قريب الانتهاء"), tone: "is-wait" },
  expired: { label: tr("منتهي"), tone: "is-late" },
  none: { label: tr("بلا صلاحية"), tone: "is-muted" },
}

const today = () => new Date().toISOString().slice(0, 10)
const yearStart = () => `${new Date().getFullYear()}-01-01`
const amount = (value: unknown, digits = 3) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: digits })
const badge = (status: { label: string; tone: string } | undefined) => status ? <span className={`file-state ${status.tone}`}>{status.label}</span> : null

const openingRowClass = (row: Row) => row.__opening ? "report-row-opening" : undefined

async function getJson(url: string, signal?: AbortSignal) {
  const response = await fetch(url, { cache: "no-store", signal })
  const data = await response.json().catch(() => ({ error: tr("تعذر قراءة استجابة الخادم ({0})", response.status) }))
  if (!response.ok) throw new Error(data.error || tr("تعذر تحميل التقرير"))
  return data
}

export function ProductReports() {
  const canUse = useReportAccess()
  const requestRef = useRef(0)
  const [tab, setTab] = useState<Tab>("balance")
  const [meta, setMeta] = useState<{ products: Row[]; warehouses: ReportOption[]; groups: ReportOption[] }>({ products: [], warehouses: [], groups: [] })
  const [productIds, setProductIds] = useState<number[]>([])
  const [groupIds, setGroupIds] = useState<number[]>([])
  const [warehouseIds, setWarehouseIds] = useState<number[]>([])
  const [fromDate, setFromDate] = useState(yearStart())
  const [toDate, setToDate] = useState(today())
  const [results, setResults] = useState<Partial<Record<"balance" | "movement" | "lots", Result>>>({})
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [loading, setLoading] = useState(false)
  const [metaError, setMetaError] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    getJson("/api/reports/products-overview?view=meta", controller.signal)
      .then((data) => setMeta({
        products: data.products || [],
        warehouses: (data.warehouses || []).map((row: Row) => ({ ...row, id: Number(row.id) })),
        groups: (data.groups || []).map((row: Row) => ({ ...row, id: Number(row.id) })),
      }))
      .catch((cause) => { if (!controller.signal.aborted) setMetaError(cause instanceof Error ? cause.message : tr("تعذر تحميل الفلاتر")) })
      .finally(() => { if (!controller.signal.aborted) setLoadingMeta(false) })
    return () => { controller.abort(); requestRef.current += 1 }
  }, [])

  const productOptions = useMemo<ReportOption[]>(() => {
    const groups = new Set(groupIds)
    return meta.products
      .filter((row) => !groups.size || groups.has(Number(row.category_id)) || groups.has(Number(row.main_stock_id)))
      .map((row) => ({ id: Number(row.id), code: row.product_code, name: row.product_name }))
  }, [meta.products, groupIds])

  const changeGroups = (ids: number[]) => {
    setGroupIds(ids)
    if (!ids.length) return
    const groups = new Set(ids)
    const allowed = new Set(meta.products.filter((row) => groups.has(Number(row.category_id)) || groups.has(Number(row.main_stock_id))).map((row) => Number(row.id)))
    setProductIds((current) => current.filter((id) => allowed.has(id)))
  }

  // «الكل» يُرسل بلا فلتر، وأكثر من النصف يُرسل غير المختار فقط — آلاف المعرّفات تتجاوز طول الرابط (مثل inventory-filters)
  const stockQuery = () => {
    const params = new URLSearchParams({ to_date: toDate })
    if (productIds.length && productIds.length < productOptions.length) {
      if (productIds.length > productOptions.length / 2) {
        const chosen = new Set(productIds)
        params.set("product_ids_exclude", productOptions.filter((row) => !chosen.has(Number(row.id))).map((row) => row.id).join(","))
      } else params.set("product_ids", productIds.join(","))
    }
    if (groupIds.length) params.set("group_ids", groupIds.join(","))
    if (warehouseIds.length && warehouseIds.length < meta.warehouses.length) params.set("warehouse_ids", warehouseIds.join(","))
    return params
  }

  const source = (target: Tab) => target === "batch" || target === "expiry" ? "lots" as const : target

  const load = async (target: Tab, onlyIfChanged = false, movementProduct?: number) => {
    const slot = source(target)
    let url: string
    if (slot === "movement") {
      const productId = movementProduct ?? (productIds.length === 1 ? productIds[0] : 0)
      if (!productId) {
        requestRef.current += 1
        setLoading(false)
        setResults((current) => ({ ...current, movement: undefined }))
        setError(onlyIfChanged ? "" : tr("اختر صنفاً واحداً لعرض حركته"))
        return
      }
      const params = new URLSearchParams({ product_id: String(productId), from_date: fromDate, to_date: toDate })
      if (warehouseIds.length && warehouseIds.length < meta.warehouses.length) params.set("warehouse_ids", warehouseIds.join(","))
      url = `/api/reports/item-card?${params}`
    } else {
      const params = stockQuery()
      params.set("view", slot)
      url = `/api/reports/products-overview?${params}`
    }
    setError("")
    const request = ++requestRef.current
    if (onlyIfChanged && results[slot]?.key === url) { setLoading(false); return }
    setLoading(true)
    try {
      const data = await getJson(url)
      if (request !== requestRef.current) return
      setResults((current) => ({ ...current, [slot]: { key: url, rows: slot === "movement" ? movementRows(data) : data.rows || [], info: data } }))
    } catch (cause) {
      if (request !== requestRef.current) return
      setResults((current) => ({ ...current, [slot]: undefined }))
      setError(cause instanceof Error ? cause.message : tr("تعذر تحميل التقرير"))
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }

  const hasRun = Boolean(results.balance || results.movement || results.lots)
  const changeTab = (next: Tab) => {
    setTab(next)
    setError("")
    // بعد أول عرض: التبويب الجديد يُحمَّل بنفس الفلاتر دون ضغط الزر مرة أخرى
    if (hasRun) void load(next, true)
  }

  const openMovement = (row: Row) => {
    const id = Number(row.id || row.product_id)
    setProductIds([id])
    setTab("movement")
    void load("movement", false, id)
  }

  const reset = () => {
    requestRef.current += 1
    setProductIds([]); setGroupIds([]); setWarehouseIds([]); setFromDate(yearStart()); setToDate(today())
    setResults({}); setError(""); setLoading(false)
  }

  const result = results[source(tab)]
  const rows = useMemo(() => {
    const all = result?.rows || []
    return tab === "batch" ? all.filter((row) => row.batch_no) : tab === "expiry" ? all.filter((row) => row.expiry_date) : all
  }, [result, tab])
  const showCost = tab === "balance" && Boolean(result?.info?.show_cost)

  const daysText = (row: Row) => row.days_left == null ? "" : row.days_left < 0 ? tr("منتهي منذ {0} يوم", Math.abs(row.days_left)) : row.days_left === 0 ? tr("ينتهي اليوم") : tr("{0} يوم", row.days_left)

  const columns = useMemo<ReportGridColumn[]>(() => {
    if (tab === "movement") return [
      { key: "movement_date", label: tr("التاريخ"), width: 110 },
      { key: "voucher_type_name", label: tr("نوع الحركة"), width: 150, value: (row) => tr(row.voucher_type_name) },
      { key: "vch_code", label: tr("رقم السند"), width: 140, render: (row) => row.voucher_id ? <VoucherLink id={row.voucher_id} type={row.vch_type} code={row.vch_code} /> : null },
      { key: "store_name", label: tr("المستودع"), width: 140 },
      { key: "in", label: tr("الكمية الداخلة"), type: "number", decimals: 3, width: 120, total: true },
      { key: "out", label: tr("الكمية الخارجة"), type: "number", decimals: 3, width: 120, total: true },
      { key: "balance", label: tr("الرصيد"), type: "number", decimals: 3, width: 120 },
      { key: "unit_price", label: tr("السعر"), type: "number", width: 110 },
      { key: "amount", label: tr("الإجمالي"), type: "number", width: 120 },
      { key: "currency_code", label: tr("العملة"), width: 80 },
      { key: "customer_name", label: tr("الحساب"), width: 180 },
      { key: "notes", label: tr("الملاحظات"), width: "*", minWidth: 160 },
    ]
    if (tab === "balance") return [
      { key: "product_code", label: tr("رقم الصنف"), width: 140, link: { kind: "item", id: (row) => row.id } },
      { key: "product_name", label: tr("اسم الصنف"), width: "*", minWidth: 200 },
      { key: "barcode", label: tr("الباركود"), width: 130 },
      { key: "category", label: tr("المجموعة"), width: 130 },
      { key: "balance", label: tr("الرصيد"), type: "number", decimals: 3, width: 110, total: true },
      { key: "main_unit", label: tr("الوحدة"), width: 80 },
      { key: "status", label: tr("الحالة"), width: 130, value: (row) => STOCK_STATUS[row.status]?.label, render: (row) => badge(STOCK_STATUS[row.status]) },
      { key: "min_quantity", label: tr("الحد الأدنى"), type: "number", decimals: 3, width: 100 },
      { key: "max_quantity", label: tr("الحد الأقصى"), type: "number", decimals: 3, width: 100 },
      ...(showCost ? [
        { key: "average_cost", label: tr("متوسط التكلفة"), type: "number", width: 115 },
        { key: "stock_value", label: tr("القيمة"), type: "number", width: 125 },
        { key: "currency_code", label: tr("العملة"), width: 75 },
      ] as ReportGridColumn[] : []),
      { key: "last_movement", label: tr("آخر حركة"), width: 110 },
    ]
    const lot: ReportGridColumn[] = [
      { key: "batch_no", label: tr("الرقم التشغيلي"), width: 140 },
      { key: "expiry_date", label: tr("تاريخ الصلاحية"), width: 120 },
    ]
    return [
      { key: "product_code", label: tr("رقم الصنف"), width: 140 },
      { key: "product_name", label: tr("اسم الصنف"), width: "*", minWidth: 200 },
      { key: "warehouse_name", label: tr("المستودع"), width: 140 },
      ...(tab === "batch" ? lot : [...lot].reverse()),
      { key: "quantity", label: tr("الرصيد"), type: "number", decimals: 3, width: 120, total: true },
      { key: "main_unit", label: tr("الوحدة"), width: 80 },
      { key: "days_left", label: tr("المتبقي"), width: 130, value: daysText },
      { key: "status", label: tr("الحالة"), width: 120, value: (row) => EXPIRY_STATUS[row.status]?.label, render: (row) => badge(EXPIRY_STATUS[row.status]) },
      { key: "category", label: tr("المجموعة"), width: 130 },
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, showCost])

  const cards = useMemo<{ label: string; value: React.ReactNode }[]>(() => {
    const count = (test: (row: Row) => boolean) => rows.filter(test).length.toLocaleString("en-US")
    if (tab === "movement") {
      const info = result?.info || {}
      return [
        { label: tr("الرصيد الافتتاحي"), value: amount(info.opening_balance) },
        { label: tr("إجمالي الوارد"), value: amount(info.received_quantity) },
        { label: tr("إجمالي الصادر"), value: amount(info.issued_quantity) },
        { label: tr("الرصيد الختامي"), value: amount(info.closing_balance) },
      ]
    }
    if (tab === "balance") {
      // لا تُجمع قيم عملات مختلفة معاً
      const values = new Map<string, number>()
      for (const row of rows) if (row.stock_value) values.set(row.currency_code, (values.get(row.currency_code) || 0) + Number(row.stock_value))
      return [
        { label: tr("إجمالي الأصناف"), value: rows.length.toLocaleString("en-US") },
        ...(showCost ? [{ label: tr("قيمة المخزون"), value: values.size ? [...values].map(([code, value]) => <span key={code} className="block">{amount(value, 2)} {code}</span>) : "0" }] : []),
        { label: tr("أصناف تحت الحد الأدنى"), value: count((row) => row.status === "low") },
        { label: tr("أصناف نفدت"), value: count((row) => row.status === "out") },
        { label: tr("أصناف رصيدها سالب"), value: count((row) => row.status === "negative") },
      ]
    }
    return [
      { label: tr("عدد الدفعات"), value: rows.length.toLocaleString("en-US") },
      { label: tr("منتهي"), value: count((row) => row.status === "expired") },
      { label: tr("قريب الانتهاء"), value: count((row) => row.status === "near") },
      { label: tr("ساري"), value: count((row) => row.status === "valid") },
    ]
  }, [rows, tab, result, showCost])

  const movementProduct = tab === "movement" ? result?.info?.product : null
  const fileName = `${TITLES[tab]}${movementProduct ? ` ${movementProduct.product_code}` : ""} ${toDate}`
  const exportRows = () => exportToExcel(fileName, columns.map((column) => ({
    label: column.label,
    width: column.key === "product_name" || column.key === "notes" ? 34 : 16,
    value: (row: Row) => {
      const value = column.value ? column.value(row) : row[column.key]
      return column.type === "number" && value != null && value !== "" ? Number(value) : value
    },
  })), rows)

  const emptyText = loading ? undefined
    : !result ? tab === "movement" ? tr("اختر صنفاً واحداً ثم اضغط عرض النتائج") : tr("اختر الفلاتر ثم اضغط عرض النتائج")
    : tr("لا توجد نتائج لعرضها")

  return (
    <ReportPage loading={loading || loadingMeta}>
      <ReportHeader
        icon={Package}
        category={tr("تقارير الأصناف")}
        title={tr("تقارير الأصناف والمخزون")}
        description={tr("الأرصدة والحركة والدفعات والصلاحيات من السندات المرحّلة")}
        actions={<>
          <Button variant="outline" onClick={() => openSectionInNewTab("stock-counts")}><ClipboardList className="me-2 h-4 w-4" />{tr("جرد المخزون")}</Button>
          {canUse(SECTIONS[tab], "export") && <Button variant="outline" onClick={() => void exportRows()} disabled={!rows.length || loading}><Download className="me-2 h-4 w-4" />{tr("تصدير Excel")}</Button>}
          {canUse(SECTIONS[tab], "print") && <Button onClick={(event) => void printReportFrom(event.currentTarget)} disabled={!rows.length || loading}><Printer className="me-2 h-4 w-4" />{tr("طباعة")}</Button>}
        </>}
      />

      <ReportFilters>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <ReportMultiChoice label={tr("الصنف")} options={productOptions} selected={productIds} onChange={setProductIds} placeholder={tr("جميع الأصناف")} />
          <ReportMultiChoice label={tr("المجموعة")} options={meta.groups} selected={groupIds} onChange={changeGroups} placeholder={tr("جميع المجموعات")} />
          <ReportMultiChoice label={tr("المستودع")} options={meta.warehouses} selected={warehouseIds} onChange={setWarehouseIds} placeholder={tr("جميع المستودعات")} />
          <div title={tr("يُستخدم في حركة الصنف فقط")}><Label>{tr("من تاريخ")}</Label><Input type="date" lang="en" dir="ltr" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></div>
          <div><Label>{tr("إلى تاريخ")}</Label><Input type="date" lang="en" dir="ltr" value={toDate} onChange={(event) => setToDate(event.target.value)} /></div>
        </div>
        <div className="report-filter-actions flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={reset}><RotateCcw className="me-2 h-4 w-4" />{tr("مسح الفلاتر")}</Button>
          <Button data-report-apply onClick={() => void load(tab)} disabled={loading || loadingMeta || !!metaError}>
            {loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Search className="me-2 h-4 w-4" />}{tr("عرض النتائج")}
          </Button>
        </div>
      </ReportFilters>

      {(error || metaError) && <p role="alert" className="rounded-xl border border-[#b42318]/30 bg-[#b42318]/5 px-4 py-3 text-sm font-semibold text-[#b42318] dark:text-[#f08a7e]">{error || metaError}</p>}

      <Tabs value={tab} onValueChange={(value) => changeTab(value as Tab)} className="shrink-0 print:hidden">
        <TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-4">
          {(Object.keys(TITLES) as Tab[]).map((key) => <TabsTrigger key={key} value={key}>{TITLES[key]}</TabsTrigger>)}
        </TabsList>
      </Tabs>

      <section className={`grid shrink-0 grid-cols-2 gap-[10px] ${cards.length === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
        {cards.map((card) => <ReportSummaryCard key={card.label} label={card.label}>{result ? card.value : "—"}</ReportSummaryCard>)}
      </section>

      <section className="report-results">
        <div className="border-b p-4">
          <h2 className="font-bold">{movementProduct ? <><bdi>{movementProduct.product_code}</bdi> - {movementProduct.product_name}</> : TITLES[tab]}</h2>
          <p className="text-xs text-muted-foreground">
            {tab === "movement"
              ? movementProduct ? `${tr("الوحدة الرئيسية: ")}${movementProduct.main_unit || "—"}` : tr("حركة صنف واحد خلال الفترة")
              : tab === "balance" ? tr("انقر الصنف مرتين لعرض حركته") : tr("الأصناف التي لها رقم تشغيلي أو تاريخ صلاحية")}
          </p>
        </div>
        <ReportGrid key={tab} rows={rows} columns={columns} exportFileName={fileName} emptyText={emptyText}
          rowClassName={openingRowClass}
          onRowDoubleClick={tab === "movement" ? undefined : openMovement} />
      </section>
    </ReportPage>
  )
}

/** أسطر بطاقة الصنف بالوحدة الرئيسية، يسبقها سطر الرصيد الافتتاحي. */
function movementRows(data: Row): Row[] {
  const rows = (data.rows || []).map((row: Row) => {
    const factor = Number(row.unit_factor) || 1
    return { ...row, in: Number(row.quantity_in || 0) * factor, out: Number(row.quantity_out || 0) * factor, unit_price: Number(row.price || 0) / factor }
  })
  return Number(data.opening_balance) ? [{ __opening: true, movement_date: data.from_date, voucher_type_name: "رصيد افتتاحي", balance: Number(data.opening_balance) }, ...rows] : rows
}
