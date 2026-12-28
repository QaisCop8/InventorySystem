"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useRef, type ReactNode } from "react"
import DataGridView from "@/components/common/DataGridView"
import { detectRecordLink, RecordLink, type RecordKind } from "@/components/common/record-link"

// شبكة التقارير الموحّدة: كل جداول التقارير تُعرض عبر DataGridView (Wijmo) — تمرير افتراضي سريع لآلاف الأسطر، وقائمة
// الزر الأيمن (ترتيب، تثبيت، ملاءمة العرض، اختيار الأعمدة، تجميع، تصدير) وصف مجاميع بالأسفل.

export type ReportGridColumn<T = any> = {
  key: string
  label: string
  width?: number | string
  minWidth?: number
  /** number: محاذاة ومجموع رقمي؛ text افتراضي */
  type?: "number" | "text"
  /** قيمة محسوبة للعرض/التصدير/الترتيب بدل row[key] */
  value?: (row: T) => unknown
  /** محتوى خاص للخلية (شارة، رابط سند...) — القيمة value/row[key] تبقى للترتيب والتصدير */
  render?: (row: T) => ReactNode
  /** true = مجموع العمود بالأسفل؛ قيمة = نص/رقم ثابت بخلية المجموع */
  total?: boolean | number | string
  /** عدد الخانات العشرية للأرقام (افتراضي إعدادات النظام) */
  decimals?: number
  visible?: boolean
  /** فتح الحساب/العميل/الصنف في تبويب جديد بالنقر — يُكتشف تلقائياً من اسم العمود (account_name، customer_name،
   *  product_code...) إن كان معرّفه في الصف (account_id/customer_id/product_id)؛ false يعطّله، أو حدّد النوع والمعرّف */
  link?: false | { kind: RecordKind; id: (row: T) => unknown }
}

type Props<T> = {
  rows: T[]
  columns: ReportGridColumn<T>[]
  /** ارتفاع الشبكة (افتراضي: ما تبقى من الشاشة) */
  height?: number | string
  onRowDoubleClick?: (row: T) => void
  /** Enter على الصف المحدد (فتح السند من قوائم السندات) */
  onRowEnter?: (row: T) => void
  exportFileName?: string
  /** صنف CSS لكل صف (رصيد سابق، مجموع فرعي...) */
  rowClassName?: (row: T) => string | undefined
  /** نص خلية المجموع بالعمود الأول */
  totalLabel?: string
  showSerial?: boolean
  /** توزيع الأعمدة على كامل عرض الشبكة بنسبة عروضها (والعرض المحدد يبقى حداً أدنى فيظهر تمرير أفقي على الشاشات الضيقة) */
  fillWidth?: boolean
  emptyText?: string
  className?: string
}

const ROW_CLASS = "__reportRowClass"
const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string)
const BOLD_ROW = /report-row-(opening|subtotal|total)/

/**
 * جدول HTML كامل للطباعة من الشبكة الحيّة: كل الأسطر (لا الظاهرة فقط — Wijmo يرسم الظاهر فقط)، بترتيب/فلترة/تجميع
 * المستخدم وأعمدته الظاهرة بترتيبها الحالي، والقيم منسّقة كما تظهر، وصف المجاميع.
 * يُعلَّق على عنصر .report-grid ويستدعيه lib/voucher-print/report-print.ts (captureTables).
 */
function gridPrintTable(grid: any, footers: Record<string, unknown>, totalLabel: string): { html: string; width: number } | null {
  if (!grid?.columns || !grid?.rows) return null
  const columns: any[] = []
  for (let c = 0; c < grid.columns.length; c++) if (grid.columns[c].visible) columns.push({ index: c, column: grid.columns[c] })
  if (!columns.length) return null
  const isNumber = (column: any) => column.dataType === 2 // wijmo DataType.Number
  const head = columns.map(({ column }) => `<th${isNumber(column) ? ' class="n"' : ""}>${escapeHtml(column.binding === "__ser" ? "#" : String(column.header ?? "").trim())}</th>`).join("")
  const body: string[] = []
  for (let r = 0; r < grid.rows.length; r++) {
    const row = grid.rows[r]
    if (!row.visible) continue
    const item = row.dataItem
    if (row.hasChildren !== undefined && item && item.groupDescription) {
      // صف مجموعة (تجميع من قائمة الزر الأيمن)
      body.push(`<tr><td colspan="${columns.length}" style="font-weight:700;background:#e2e8f0">${escapeHtml(item.name ?? "")} (${item.items?.length ?? 0})</td></tr>`)
      continue
    }
    const bold = BOLD_ROW.test(String(item?.[ROW_CLASS] || ""))
    const style = bold ? ' style="font-weight:700;background:#f1f5f9"' : ""
    body.push(`<tr>${columns.map(({ index, column }) => {
      const label = item?.__cellText?.[column.binding]
      const text = label !== undefined ? label : grid.getCellData(r, index, true)
      return `<td${isNumber(column) ? ' class="n"' : ""}${style}>${escapeHtml(text)}</td>`
    }).join("")}</tr>`)
  }
  const hasFooter = Object.keys(footers).length > 0
  const format = (value: unknown, column: any) => typeof value === "number" ? value.toLocaleString("en-US", { minimumFractionDigits: Number(String(column.format || "n2").slice(1)) || 0, maximumFractionDigits: Number(String(column.format || "n2").slice(1)) || 0 }) : String(value ?? "")
  const foot = hasFooter ? `<tfoot><tr>${columns.map(({ column }) => {
    const value = column.binding === "__ser" ? totalLabel : footers[column.binding]
    return `<td${isNumber(column) ? ' class="n"' : ""}>${escapeHtml(value === undefined ? "" : format(value, column))}</td>`
  }).join("")}</tr></tfoot>` : ""
  const width = columns.reduce((sum, { column }) => sum + (Number(column.renderWidth) || 100), 0)
  return { html: `<table><thead><tr>${head}</tr></thead><tbody>${body.join("")}</tbody>${foot}</table>`, width }
}

export function ReportGrid<T extends Record<string, any>>({
  rows, columns, height, onRowDoubleClick, onRowEnter, exportFileName, rowClassName,
  totalLabel = tr("الإجمالي"), showSerial = true, fillWidth = false, emptyText, className,
}: Props<T>) {
  const gridRef = useRef<any>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const visibleColumns = columns.filter((column) => column.visible !== false)
  const hasTotals = visibleColumns.some((column) => column.total !== undefined && column.total !== false)

  const dataSource = useMemo(() => rows.map((row, index) => {
    const next: Record<string, any> = { ...row, __ser: row.__serialText !== undefined ? String(row.__serialText) : String(index + 1) } // __serialText: ترقيم خاص (أسطر تفصيلية بلا رقم) // نص: الشبكة تنسّق الأرقام بخانات عشرية
    for (const column of visibleColumns) {
      const name = column.value ? `__${column.key}` : column.key
      const raw = column.value ? column.value(row) : row[column.key]
      // أرقام الخادم تصل نصوصاً ("198.000") — تُحوَّل لأرقام للترتيب والتصدير والمجاميع
      next[name] = column.type === "number" ? (raw == null || raw === "" ? null : Number(raw)) : raw
    }
    if (rowClassName) next[ROW_CLASS] = rowClassName(row) || ""
    return next
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [rows, columns, rowClassName])

  // مجموع الأعمدة (total: true) يُحسب هنا — مجموع Wijmo يتجاهل القيم القادمة نصوصاً فيظهر صفراً
  const sums = useMemo(() => {
    const result: Record<string, number> = {}
    for (const column of visibleColumns) {
      if (column.total !== true || column.type !== "number") continue
      const name = column.value ? `__${column.key}` : column.key
      result[column.key] = dataSource.reduce((sum, row) => sum + (Number(row[name]) || 0), 0)
    }
    return result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, columns])

  // روابط السجلات: فقط إن كان المعرّف موجوداً في أسطر هذا التقرير
  const links = useMemo(() => {
    const result: Record<string, { kind: RecordKind; id: (row: any) => unknown }> = {}
    for (const column of visibleColumns) {
      if (column.render || column.link === false || column.type === "number") continue
      const link = column.link || detectRecordLink(column.key)
      if (link && rows.some((row) => Number(link.id(row)) > 0)) result[column.key] = link
    }
    return result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, columns])

  const scheme = useMemo(() => {
    // عمود الترقيم يبقى مع وجود مجاميع (يحمل نص «الإجمالي»)
    const serial = showSerial || hasTotals ? [{
      // رأس فارغ: DataGridView ينسّق قيمة المجموع كرقم إن كان للعمود رأس (فيظهر NaN لنص «الإجمالي»)
      header: " ", name: "__ser", width: 64, isReadOnly: true, align: "center",
      ...(hasTotals ? { isFooterCustomValue: true, footerCustomValue: totalLabel } : {}),
    }] : []
    return {
      // العرض المحفوظ (localStorage باسم المخطط) مشترك بين كل التقارير — شبكة fillWidth لها اسمها فلا يثبّت عرضُ تقرير آخر أعمدتَها
      name: fillWidth ? `ReportGrid:${exportFileName || "fill"}` : "ReportGrid",
      showFooter: hasTotals,
      columns: [...serial, ...visibleColumns.map((column) => {
        const name = column.value ? `__${column.key}` : column.key
        const isNumber = column.type === "number"
        const customTotal = column.total !== undefined && column.total !== false
        const footerValue = column.total === true ? sums[column.key] ?? 0 : column.total
        return {
          header: column.label, name, isReadOnly: true,
          width: fillWidth && typeof column.width === "number" ? `${column.width}*` : column.width ?? (fillWidth ? "120*" : "*"),
          minWidth: column.minWidth ?? (fillWidth && typeof column.width === "number" ? column.width : isNumber ? 110 : 120),
          dataType: isNumber ? "Number" : undefined,
          format: isNumber ? `n${column.decimals ?? 2}` : undefined,
          withoutFractions: isNumber && column.decimals === 0, // أعداد (فواتير، عملاء): بلا «4.00»
          ...(customTotal ? { isFooterCustomValue: true, footerCustomValue: footerValue } : {}),
          body: column.render ? (cell: any) => column.render!(cell.item ?? cell.row?.dataItem)
            : links[column.key] ? (cell: any) => {
              const item = cell.item ?? cell.row?.dataItem
              const text = item?.[name]
              const id = item ? links[column.key].id(item) : null
              return Number(id) > 0 && text != null && text !== "" ? <RecordLink kind={links[column.key].kind} id={id as number}>{String(text)}</RecordLink> : text == null ? "" : String(text)
            } : undefined,
        }
      })],
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, showSerial, hasTotals, totalLabel, sums, links, fillWidth, exportFileName])

  // الطباعة: report-print يستدعي هذه الدالة من عنصر الشبكة (الجدول الكامل بدل المرسوم على الشاشة فقط)
  useEffect(() => {
    const element = wrapperRef.current as any
    if (!element) return
    const footers: Record<string, unknown> = {}
    for (const column of visibleColumns) {
      if (column.total === undefined || column.total === false) continue
      footers[column.value ? `__${column.key}` : column.key] = column.total === true ? sums[column.key] ?? 0 : column.total
    }
    element.__reportPrintTable = () => gridPrintTable(gridRef.current?.control, footers, totalLabel)
    return () => { delete element.__reportPrintTable }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, sums, totalLabel])

  // تلوين الصفوف الخاصة (رصيد سابق/مجموع فرعي) بصنف CSS من rowClassName
  useEffect(() => {
    if (!rowClassName) return
    let grid: any = null
    let handler: any = null
    const attach = () => {
      grid = gridRef.current?.control
      if (!grid) return false
      handler = (sender: any, event: any) => {
        if (event.panel !== sender.cells) return
        const item = sender.rows[event.row]?.dataItem
        const css = item?.[ROW_CLASS]
        for (const name of [...event.cell.classList]) if (name.startsWith("report-row-")) event.cell.classList.remove(name)
        if (css) for (const name of String(css).split(/\s+/).filter(Boolean)) event.cell.classList.add(name)
        // __cellText: نص عرض لخلية بعينها (عناوين صف تفصيلي في عمود رقمي) — القيمة نفسها تبقى فارغة للمجاميع والترتيب
        const label = item?.__cellText?.[sender.columns[event.col]?.binding]
        if (label !== undefined) event.cell.textContent = String(label)
      }
      grid.formatItem.addHandler(handler)
      grid.invalidate()
      return true
    }
    if (attach()) return () => grid?.formatItem.removeHandler(handler)
    const timer = window.setInterval(() => { if (attach()) window.clearInterval(timer) }, 50)
    return () => { window.clearInterval(timer); if (grid && handler) grid.formatItem.removeHandler(handler) }
  }, [rowClassName])

  return (
    // بلا ارتفاع صريح: الشبكة تملأ المساحة المتبقية في حاويتها (flex) — الارتفاع المحسوب من الشاشة كان أطول من المساحة
    // فيُقصّ أسفلها مع شريط التمرير العمودي (يختفي مقبضه)
    <div ref={wrapperRef} className={`report-grid relative min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white ${className || ""}`}
      style={height !== undefined ? { height } : { flex: "1 1 0", minHeight: 360, height: "100%" }} dir={appDir()}>
      <DataGridView
        // DataGridView يضيف صف التذييل مرة واحدة عند التهيئة (initialized) — تقرير يبدأ بلا مجاميع (قبل جلب البيانات)
        // ثم تظهر مجاميعه كان يبقى بلا تذييل؛ تغيّر وجود المجاميع يعيد إنشاء الشبكة (2026-11-16)
        key={hasTotals ? "with-footer" : "no-footer"}
        innerRef={gridRef}
        scheme={scheme}
        dataSource={dataSource}
        idProperty="__ser"
        isReport
        defaultRowHeight={30}
        dontConvertToCards
        exportFileName={exportFileName}
        allowExcelExport
        onRowDoubleClick={onRowDoubleClick ? (item: any) => onRowDoubleClick(item as T) : undefined}
        onKeyDown={onRowEnter ? (flex: any, event: KeyboardEvent) => {
          if (event.key !== "Enter" || event.ctrlKey || event.altKey) return
          const item = flex?.rows?.[flex.selection?.row]?.dataItem
          if (!item || item.groupDescription) return
          event.preventDefault()
          onRowEnter(item as T)
        } : undefined}
        containerStyle={{ height: "100%", minHeight: 0 }}
        style={{ height: "100%", minHeight: 0 }}
      />
      {!rows.length && emptyText && (
        <div className="pointer-events-none absolute inset-x-0 top-32 px-4 text-center text-sm text-muted-foreground">{emptyText}</div>
      )}
    </div>
  )
}
