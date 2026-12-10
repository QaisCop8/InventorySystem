"use client"

import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react"
import { CalendarRange, ChevronLeft, FileCheck2, Hash, Loader2, Search, Sigma, Sparkles, TrendingUp, X } from "lucide-react"
import { tr, appDir } from "@/lib/i18n"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import "./sales-voucher-board.css"

/**
 * لوحة قائمة سندات المبيعات (فواتير/إرساليات/مردوداتها) — تصميم 2026-11-21: «دفتر يومي» بدل الجدول التقليدي.
 * لوحة مؤشرات بمخطط آخر 14 يوماً، شريط بحث بفترات جاهزة، والسندات مجمّعة حسب اليوم مع مجموع كل يوم.
 * البيانات والبحث كما هي في sales-delivery.tsx (فلترة محلية) — هنا العرض فقط.
 */

export type BoardVoucher = {
  id: number; vch_code: string; vch_date?: string; amount?: number | string; voucher_status?: string
  customer_name?: string; party?: string; has_linked_invoice?: boolean
  /** عملة السند (تظهر بجانب المبلغ) */
  currency?: string
  /** سطر ثانوي تحت الاسم (الملاحظة مثلاً) — بدل وصف الطرف */
  note?: string
  /** لون الحالة صراحة (غير ذلك يُستنتج من نصها) */
  tone?: "approved" | "cancelled" | "draft" | "linked"
  /** عناصر إضافية بجانب الحالة (زر «فتح المسودة»...) — النقر عليها لا يفتح السند */
  extra?: ReactNode
}
type Draft = { code: string; dateFrom: string; dateTo: string }

/** فلتر نصي إضافي بنفس شكل شريط البحث (اسم العميل...) */
export function BoardTextFilter({ value, onChange, placeholder, label }: { value: string; onChange: (value: string) => void; placeholder: string; label: string }) {
  return <label className="svb-search svb-filter"><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={label} /></label>
}
/** قائمة اختيار إضافية بنفس الشكل (العملة...) */
export function BoardSelectFilter({ value, onChange, options, label }: { value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; label: string }) {
  return <label className="svb-search svb-filter svb-select-wrap"><select value={value} onChange={(event) => onChange(event.target.value)} aria-label={label}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
}

const PAGE = 80
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
const statusTone = (status = "") => /ملغ|cancel/i.test(status) ? "is-cancelled" : /معتمد|approved|مرحل/i.test(status) ? "is-approved" : "is-draft"

/** عمود «الحالة» في قوائم السندات: 2 مرحّل ⇐ «معتمدة»، غير ذلك ⇐ «مسودة» (الملغاة 3 لا تظهر في القوائم) */
export const voucherStatusTag = (status: unknown) => (Number(status) === 2
  ? { voucher_status: tr("معتمدة"), tone: "approved" as const }
  : Number(status) === 3 ? { voucher_status: tr("ملغاة"), tone: "cancelled" as const } : { voucher_status: tr("مسودة"), tone: "draft" as const })

export function SalesVoucherBoard<D extends Draft>({
  title, rows, totalCount, partyLabel, loading, draft, setDraft, onSearch, onOpen, extraFilters, amountLabel, searchPlaceholder,
}: {
  title: string
  rows: BoardVoucher[]
  /** كل السندات المحمّلة (قبل البحث) */
  totalCount: number
  partyLabel: string
  loading: boolean
  draft: D
  setDraft: (update: (prev: D) => D) => void
  onSearch: (draft?: D) => void
  onOpen: (voucher: BoardVoucher) => void
  /** نص مربع البحث (افتراضي: رقم السند) */
  searchPlaceholder?: string
  /** فلاتر إضافية في شريط البحث (BoardTextFilter / BoardSelectFilter) */
  extraFilters?: ReactNode
  /** عنوان بطاقة المجموع (افتراضي: صافي المبالغ للفترة) */
  amountLabel?: string
}) {
  const [limit, setLimit] = useState(PAGE)

  const stats = useMemo(() => {
    const amounts = rows.map((row) => Number(row.amount || 0))
    const total = amounts.reduce((sum, value) => sum + value, 0)
    // آخر 14 يوماً حتى آخر يوم في النتائج (أو اليوم)
    const lastDay = rows.reduce((max, row) => { const day = String(row.vch_date || "").slice(0, 10); return day > max ? day : max }, "") || iso(new Date())
    const end = new Date(`${lastDay}T00:00:00`)
    const days = Array.from({ length: 14 }, (_, index) => iso(new Date(end.getTime() - (13 - index) * 86_400_000)))
    const byDay = new Map<string, number>()
    for (const row of rows) { const day = String(row.vch_date || "").slice(0, 10); byDay.set(day, (byDay.get(day) || 0) + Number(row.amount || 0)) }
    const series = days.map((day) => ({ day, value: byDay.get(day) || 0 }))
    const peak = Math.max(1, ...series.map((point) => point.value))
    return { count: rows.length, total, average: rows.length ? total / rows.length : 0, largest: amounts.length ? Math.max(...amounts) : 0, series, peak }
  }, [rows])

  // جدول السندات (DataGridView عبر ReportGrid، 2026-12-08 بدل «الدفتر اليومي»): فتح السند بالنقر المزدوج أو Enter
  const columns = useMemo((): ReportGridColumn<BoardVoucher>[] => [
    { key: "vch_date", label: tr("التاريخ"), width: 110, value: (row) => String(row.vch_date || "").slice(0, 10) },
    { key: "vch_code", label: tr("رقم السند"), width: 140, render: (row) => <span className="svb-grid-code">{row.vch_code}</span> },
    { key: "party", label: partyLabel, width: "*", minWidth: 200, value: (row) => row.party || row.customer_name || "" },
    { key: "note", label: tr("البيان"), width: "*", minWidth: 200, value: (row) => row.note || "" },
    { key: "voucher_status", label: tr("الحالة"), width: 150, render: (row) => <span className="svb-tags">
      {row.voucher_status && <span className={`svb-status ${row.tone ? `is-${row.tone}` : statusTone(row.voucher_status)}`}>{row.voucher_status}</span>}
      {row.has_linked_invoice && <span className="svb-status is-linked">{tr("تم إصدار فاتورة")}</span>}
      {row.extra && <span onDoubleClick={(event) => event.stopPropagation()}>{row.extra}</span>}
    </span> },
    { key: "currency", label: tr("العملة"), width: 110 },
    { key: "amount", label: tr("المبلغ"), type: "number", width: 140, total: true },
  ], [partyLabel])
  const openRow = (row: BoardVoucher) => { const original = rows.find((item) => item.id === row.id); if (original) onOpen(original) }

  const preset = (key: "today" | "week" | "month" | "year") => {
    const now = new Date()
    const from = key === "today" ? now : key === "week" ? new Date(now.getTime() - 6 * 86_400_000) : key === "month" ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getFullYear(), 0, 1)
    const next = { ...draft, dateFrom: iso(from), dateTo: iso(now) }
    setDraft(() => next)
    setLimit(PAGE)
    onSearch(next)
  }
  const activePreset = (() => {
    const now = new Date(), today = iso(now)
    if (draft.dateTo !== today) return ""
    if (draft.dateFrom === today) return "today"
    if (draft.dateFrom === iso(new Date(now.getTime() - 6 * 86_400_000))) return "week"
    if (draft.dateFrom === iso(new Date(now.getFullYear(), now.getMonth(), 1))) return "month"
    if (draft.dateFrom === iso(new Date(now.getFullYear(), 0, 1))) return "year"
    return ""
  })()
  const submitOnEnter = (event: KeyboardEvent<HTMLElement>) => { if (event.key === "Enter") { event.preventDefault(); setLimit(PAGE); onSearch() } }

  return (
    <div className="svb" dir={appDir()}>
      {/* ===== لوحة المؤشرات ===== */}
      <section className="svb-insight">
        <div className="svb-kpis">
          <div className="svb-kpi svb-kpi-hero">
            <span className="svb-kpi-label"><Sigma size={14} />{amountLabel || tr("صافي المبالغ للفترة")}</span>
            <strong className="svb-kpi-value" dir="ltr">{money(stats.total)}</strong>
            <span className="svb-kpi-sub">{tr("{0} سند من أصل {1}", stats.count.toLocaleString("en-US"), totalCount.toLocaleString("en-US"))}</span>
          </div>
          <div className="svb-kpi"><span className="svb-kpi-label"><Hash size={14} />{tr("عدد السندات")}</span><strong className="svb-kpi-value" dir="ltr">{stats.count.toLocaleString("en-US")}</strong></div>
          <div className="svb-kpi"><span className="svb-kpi-label"><TrendingUp size={14} />{tr("متوسط السند")}</span><strong className="svb-kpi-value" dir="ltr">{money(Math.round(stats.average * 100) / 100)}</strong></div>
          <div className="svb-kpi"><span className="svb-kpi-label"><Sparkles size={14} />{tr("أكبر سند")}</span><strong className="svb-kpi-value" dir="ltr">{money(stats.largest)}</strong></div>
        </div>
        <div className="svb-chart" aria-label={tr("المبالغ في آخر 14 يوماً")}>
          <div className="svb-chart-head"><span>{tr("آخر 14 يوماً")}</span><span dir="ltr">{money(stats.series.reduce((sum, point) => sum + point.value, 0))}</span></div>
          <div className="svb-bars">
            {stats.series.map((point) => (
              <span key={point.day} className={`svb-bar${point.value ? "" : " is-empty"}`} style={{ height: `${Math.max(6, (point.value / stats.peak) * 100)}%` }}
                title={`${point.day} — ${money(point.value)}`} />
            ))}
          </div>
        </div>
      </section>

      {/* ===== شريط البحث ===== */}
      <section className="svb-command" onKeyDown={submitOnEnter}>
        <label className="svb-search">
          <Search size={17} />
          <input value={draft.code} onChange={(event) => setDraft((prev) => ({ ...prev, code: event.target.value }))} placeholder={searchPlaceholder || tr("ابحث برقم السند...")} aria-label={searchPlaceholder || tr("رقم السند")} />
          {draft.code && <button type="button" aria-label={tr("مسح")} onClick={() => { const next = { ...draft, code: "" }; setDraft(() => next); onSearch(next) }}><X size={14} /></button>}
        </label>
        {extraFilters}
        <div className="svb-range">
          <CalendarRange size={16} />
          <input type="date" value={draft.dateFrom} onChange={(event) => setDraft((prev) => ({ ...prev, dateFrom: event.target.value }))} aria-label={tr("من تاريخ")} />
          <ChevronLeft size={14} className="svb-range-sep" />
          <input type="date" value={draft.dateTo} onChange={(event) => setDraft((prev) => ({ ...prev, dateTo: event.target.value }))} aria-label={tr("إلى تاريخ")} />
        </div>
        <div className="svb-presets" role="group" aria-label={tr("فترات جاهزة")}>
          {([["today", "اليوم"], ["week", "7 أيام"], ["month", "هذا الشهر"], ["year", "هذه السنة"]] as const).map(([key, label]) => (
            <button key={key} type="button" className={activePreset === key ? "is-active" : ""} onClick={() => preset(key)}>{tr(label)}</button>
          ))}
        </div>
        <button type="button" className="svb-go" onClick={() => { setLimit(PAGE); onSearch() }} disabled={loading}>
          {loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}{tr("بحث")}
        </button>
      </section>

      {/* ===== الدفتر اليومي ===== */}
      <section className="svb-ledger">
        <header className="svb-ledger-head">
          <h2>{title}</h2>
          <span className="svb-count" dir="ltr">{rows.length.toLocaleString("en-US")}</span>
          <span className="svb-grid-hint">{tr("Enter أو نقر مزدوج لفتح السند")}</span>
        </header>
        {loading && !rows.length ? (
          <div className="svb-empty"><Loader2 className="animate-spin" size={28} /></div>
        ) : !rows.length ? (
          <div className="svb-empty"><FileCheck2 size={34} /><p>{tr("لا توجد سندات في هذه الفترة")}</p></div>
        ) : (
          <div className="svb-grid">
            <ReportGrid
              rows={rows}
              columns={columns}
              height="max(360px, calc(100dvh - 380px))"
              onRowDoubleClick={openRow}
              onRowEnter={openRow}
              exportFileName={title}
              totalLabel={tr("الإجمالي")}
            />
          </div>
        )}
      </section>
    </div>
  )
}
