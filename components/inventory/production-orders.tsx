"use client"
import { tr, appDir } from "@/lib/i18n"
import { amountFractionOptions } from "@/lib/decimals"

import { useCallback, useEffect, useMemo, useState } from "react"
import { CheckCircle2, ClipboardList, Download, Eye, Loader2, Lock, Play, Plus, RotateCcw, Save, ShoppingCart, Trash2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/components/ui/dialog"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useAuth } from "@/components/auth/auth-context"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { openSectionWith } from "@/lib/section-intents"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { VoucherPaperHead } from "@/components/common/voucher-paper"
import { SearchDialogHeader, searchInputClassName } from "@/components/common/search-dialog-kit"
import { VoucherSearchButton, searchOnEnter } from "@/components/common/voucher-list-table"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import TransactionBranchField from "@/components/common/transaction-branch-field"
import type { ProductionOrderIntent } from "@/components/inventory/production-vouchers"

// أوامر الانتاج (lib/production-orders.ts): تخطيط الكميات المطلوب انتاجها وتواريخ تسليمها، فحص توفر المواد الخام
// (احتياج الوصفة مع الهدر مقابل رصيد مستودع الخام ⇐ النواقص)، ثم «تنفيذ» يفتح سند انتاج مرتبطاً بالأمر بالمتبقي.

type Item = {
  key: string; item_id: number; product_code: string; product_name: string; unit_name: string; quantity: string
  produced: number; pending: number; remaining: number; sales_order_id: number | null; sales_order_number: string; note: string
}
type Form = {
  id: number | null; code: string; status: number; order_date: string; due_date: string; branch_id: number | null
  finished_store_id: string; raw_store_id: string; priority: number; note: string; items: Item[]
  vouchers: { id: number; code: string; vch_date: string; status: number; value: number }[]
}
type Requirement = {
  rows: { item_id: number; product_code: string; product_name: string; unit_name: string; required: number; available: number; shortage: number; unit_cost: number; shortage_value: number; used_by: string[] }[]
  no_recipe: string[]; store_checked: boolean; total_cost: number; shortage_count: number; shortage_value: number
}

const today = () => new Date().toISOString().slice(0, 10)
const keyOf = () => Math.random().toString(36).slice(2)
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }
const money = (value: number) => Number(value || 0).toLocaleString("en-US", amountFractionOptions())
const qty = (value: number) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const STATUS_LABEL: Record<number, string> = { 1: tr("مخطط"), 2: tr("قيد التنفيذ"), 3: tr("منتهي"), 4: tr("ملغى") }
const STATUS_TONE: Record<number, string> = {
  1: "is-muted", 2: "is-wait", 3: "", 4: "is-late",
}
const VOUCHER_STATUS: Record<number, string> = { 1: tr("غير معتمد"), 2: tr("معتمد"), 4: tr("قيد الإلغاء"), 5: tr("قيد الحفظ") }

const emptyForm = (branchId: number | null, defaults?: { finished_store_id: number | null; raw_store_id: number | null }): Form => ({
  id: null, code: "", status: 1, order_date: today(), due_date: "", branch_id: branchId,
  finished_store_id: defaults?.finished_store_id ? String(defaults.finished_store_id) : "",
  raw_store_id: defaults?.raw_store_id ? String(defaults.raw_store_id) : "",
  priority: 1, note: "", items: [], vouchers: [],
})

function fromServer(row: any): Form {
  return {
    id: Number(row.id), code: row.code, status: Number(row.status), order_date: row.order_date, due_date: row.due_date || "",
    branch_id: Number(row.branch_id) || null, finished_store_id: row.finished_store_id ? String(row.finished_store_id) : "",
    raw_store_id: row.raw_store_id ? String(row.raw_store_id) : "", priority: Number(row.priority) || 1, note: row.note || "",
    items: (row.items || []).map((line: any) => ({
      key: keyOf(), item_id: line.item_id, product_code: line.product_code, product_name: line.product_name, unit_name: line.unit_name,
      quantity: String(line.quantity), produced: Number(line.produced) || 0, pending: Number(line.pending) || 0, remaining: Number(line.remaining) || 0,
      sales_order_id: line.sales_order_id, sales_order_number: line.sales_order_number || "", note: line.note || "",
    })),
    vouchers: row.vouchers || [],
  }
}

async function readError(response: Response, fallback: string) {
  const data = await response.json().catch(() => ({}))
  return data?.error || fallback
}

export default function ProductionOrders() {
  const { activeBranchId } = useAuth()
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [filters, setFilters] = useState({ status: "open", q: "" })
  const [warehouses, setWarehouses] = useState<{ id: number; name: string }[]>([])
  const [defaults, setDefaults] = useState<{ finished_store_id: number | null; raw_store_id: number | null }>({ finished_store_id: null, raw_store_id: null })

  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<Form>(emptyForm(null))
  const [initial, setInitial] = useState("")
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState("")
  const [searchOpen, setSearchOpen] = useState(false)
  const [salesOpen, setSalesOpen] = useState(false)
  const [requirements, setRequirements] = useState<Requirement | null>(null)
  const [requirementsLoading, setRequirementsLoading] = useState(false)

  const editable = form.status === 1 || form.status === 2
  const dirty = open && editable && JSON.stringify(form) !== initial
  useNavigationGuard(() => dirty, (continueNavigation) => {
    void confirmYesNo(tr("توجد تغييرات غير محفوظة على أمر الانتاج. هل تريد المتابعة دون حفظ؟")).then((ok) => { if (ok) { setOpen(false); continueNavigation() } })
  })

  const loadList = useCallback(async () => {
    setLoading(true); setError("")
    try {
      // كل الحالات من الخادم — التبويبات (وأعدادها) تُصفّى في الشاشة
      const query = new URLSearchParams({ q: filters.q, status: "0" })
      if (activeBranchId) query.set("branch_id", String(activeBranchId))
      const response = await fetch(`/api/production-orders?${query}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر تحميل أوامر الانتاج")))
      setRows(await response.json())
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("تعذر تحميل أوامر الانتاج"))
    } finally { setLoading(false) }
  }, [filters.q, activeBranchId])

  useEffect(() => { void loadList() }, [activeBranchId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const query = activeBranchId ? `&branch_id=${activeBranchId}` : ""
    fetch(`/api/production-orders?meta=1${query}`, { cache: "no-store" }).then((response) => (response.ok ? response.json() : null)).then((data) => {
      if (!data) return
      setWarehouses(data.warehouses || [])
      setDefaults(data.defaults || { finished_store_id: null, raw_store_id: null })
    }).catch(() => undefined)
  }, [activeBranchId])

  const begin = (value: Form) => { setForm(value); setInitial(JSON.stringify(value)); setFormError(""); setRequirements(null); setOpen(true) }
  const openNew = () => begin(emptyForm(activeBranchId ?? null, defaults))
  const openRow = async (id: number) => {
    setBusy(true)
    try {
      const response = await fetch(`/api/production-orders?id=${id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر فتح أمر الانتاج")))
      begin(fromServer(await response.json()))
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("تعذر فتح أمر الانتاج"))
    } finally { setBusy(false) }
  }
  const close = async () => {
    if (dirty && !(await confirmYesNo(tr("توجد تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟")))) return
    setOpen(false); void loadList()
  }

  // رقم الأمر التالي لعرضه لأمر جديد
  useEffect(() => {
    if (!open || form.id || !form.branch_id) return
    let cancelled = false
    fetch(`/api/production-orders?next_code=1&branch_id=${form.branch_id}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (cancelled || !data?.code) return
        setForm((value) => {
          const next = { ...value, code: data.code }
          setInitial((current) => (current === JSON.stringify(value) ? JSON.stringify(next) : current))
          return next
        })
      }).catch(() => undefined)
    return () => { cancelled = true }
  }, [open, form.id, form.branch_id])

  const addItems = (products: any[], salesLink?: { sales_order_id: number; sales_order_number: string; quantity: number }[]) => {
    setForm((value) => ({
      ...value,
      items: [
        ...value.items,
        ...products.map((product, index) => ({
          key: keyOf(), item_id: Number(product.id || product.item_id), product_code: product.product_code || "", product_name: String(product.product_name || "").replace(/\s*\([^)]*\)\s*$/, ""),
          unit_name: product.unit_name || product.first_unit || product.main_unit || "", quantity: String(salesLink?.[index]?.quantity || 1),
          produced: 0, pending: 0, remaining: 0,
          sales_order_id: salesLink?.[index]?.sales_order_id ?? null, sales_order_number: salesLink?.[index]?.sales_order_number || "", note: "",
        })).filter((line) => line.item_id > 0),
      ],
    }))
    setRequirements(null)
  }
  const patchItem = (key: string, patch: Partial<Item>) => { setForm((value) => ({ ...value, items: value.items.map((line) => (line.key === key ? { ...line, ...patch } : line)) })); setRequirements(null) }

  const payload = () => ({
    id: form.id || undefined, branch_id: form.branch_id || activeBranchId || undefined, order_date: form.order_date, due_date: form.due_date || null,
    finished_store_id: Number(form.finished_store_id) || null, raw_store_id: Number(form.raw_store_id) || null, priority: form.priority, note: form.note,
    items: form.items.map((line) => ({ item_id: line.item_id, quantity: num(line.quantity), sales_order_id: line.sales_order_id, sales_order_number: line.sales_order_number, note: line.note })),
  })

  const save = async (): Promise<Form | null> => {
    if (!form.items.length) { setFormError(tr("أضف صنفاً منتَجاً واحداً على الأقل")); return null }
    setBusy(true); setFormError("")
    try {
      const response = await fetch("/api/production-orders", { method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload()) })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر حفظ أمر الانتاج")))
      const value = fromServer(await response.json())
      setForm(value); setInitial(JSON.stringify(value))
      void loadList()
      return value
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر حفظ أمر الانتاج"))
      return null
    } finally { setBusy(false) }
  }

  const act = async (action: "cancel" | "close" | "reopen", question: string) => {
    if (!form.id || !(await confirmYesNo(question))) return
    setBusy(true); setFormError("")
    try {
      const response = await fetch("/api/production-orders", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: form.id, action }) })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر تنفيذ الإجراء")))
      const value = fromServer(await response.json())
      setForm(value); setInitial(JSON.stringify(value)); void loadList()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر تنفيذ الإجراء"))
    } finally { setBusy(false) }
  }

  const remove = async () => {
    if (!form.id || !(await confirmYesNo(tr("حذف أمر الانتاج {0}؟", form.code)))) return
    setBusy(true)
    try {
      const response = await fetch(`/api/production-orders?id=${form.id}`, { method: "DELETE" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر حذف أمر الانتاج")))
      setInitial(JSON.stringify(form)); setOpen(false); void loadList()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر حذف أمر الانتاج"))
    } finally { setBusy(false) }
  }

  // فحص توفر المواد: للأمر المحفوظ بلا تغييرات ⇐ المتبقي من الخادم؛ وإلا الكميات المكتوبة في الشاشة
  const checkMaterials = async () => {
    if (!form.items.length) { setFormError(tr("أضف صنفاً منتَجاً واحداً على الأقل")); return }
    setRequirementsLoading(true); setFormError("")
    try {
      const store = form.raw_store_id ? `&raw_store_id=${form.raw_store_id}` : ""
      const url = form.id && !dirty
        ? `/api/production-orders?requirements=${form.id}${store}`
        : `/api/production-orders?plan_lines=${encodeURIComponent(JSON.stringify(form.items.map((line) => ({ item_id: line.item_id, quantity: Math.max(0, num(line.quantity) - line.produced - line.pending) }))))}${store}&date=${today()}`
      const response = await fetch(url, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر فحص توفر المواد")))
      setRequirements(await response.json())
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر فحص توفر المواد"))
    } finally { setRequirementsLoading(false) }
  }

  // تنفيذ: يحفظ التغييرات أولاً ثم يفتح سند انتاج جديداً بالمتبقي من كل صنف
  const execute = async (fromList?: Form) => {
    let current: Form | null = fromList || form
    if (!fromList && (!form.id || dirty)) current = await save()
    if (!current?.id) return
    const items = current.items.filter((line) => line.remaining > 0).map((line) => ({ item_id: line.item_id, quantity: line.remaining }))
    if (!items.length) { if (fromList) setError(tr("لا توجد كميات متبقية للانتاج في الأمر {0}", current.code)); else setFormError(tr("لا توجد كميات متبقية للانتاج في هذا الأمر")); return }
    const intent: ProductionOrderIntent = {
      order_id: current.id, order_code: current.code, branch_id: current.branch_id,
      finished_store_id: Number(current.finished_store_id) || null, raw_store_id: Number(current.raw_store_id) || null, items,
    }
    setOpen(false)
    openSectionWith("production-vouchers", intent)
  }

  const executeRow = async (id: number) => {
    setBusy(true); setError("")
    try {
      const response = await fetch(`/api/production-orders?id=${id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر فتح أمر الانتاج")))
      await execute(fromServer(await response.json()))
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("تعذر فتح أمر الانتاج"))
    } finally { setBusy(false) }
  }

  const exportShortages = async () => {
    if (!requirements) return
    const XLSX = await import("xlsx")
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(requirements.rows.map((row) => ({
      [tr("رقم الصنف")]: row.product_code, [tr("المادة الخام")]: row.product_name, [tr("الوحدة")]: row.unit_name,
      [tr("المطلوب")]: row.required, [tr("المتوفر")]: row.available, [tr("النقص")]: row.shortage,
      [tr("الكلفة")]: row.unit_cost, [tr("قيمة النقص")]: row.shortage_value, [tr("يدخل في")]: row.used_by.join("، "),
    }))), tr("احتياج المواد"))
    XLSX.writeFile(book, `احتياج-المواد-${form.code || "أمر-جديد"}.xlsx`)
  }

  const counts = {
    open: rows.filter((row) => row.status === 1 || row.status === 2).length,
    1: rows.filter((row) => row.status === 1).length,
    2: rows.filter((row) => row.status === 2).length,
    late: rows.filter((row) => row.late).length,
    3: rows.filter((row) => row.status === 3).length,
    4: rows.filter((row) => row.status === 4).length,
    0: rows.length,
  } as Record<string, number>
  const visibleRows = useMemo(() => rows.filter((row) =>
    filters.status === "open" ? row.status === 1 || row.status === 2
      : filters.status === "late" ? row.late
        : filters.status === "0" ? true : row.status === Number(filters.status)), [rows, filters.status])
  const TABS: { key: string; label: string }[] = [
    { key: "open", label: tr("المفتوحة") }, { key: "1", label: tr("مخطط") }, { key: "2", label: tr("قيد التنفيذ") },
    { key: "late", label: tr("متأخرة") }, { key: "3", label: tr("منتهية") }, { key: "4", label: tr("ملغاة") }, { key: "0", label: tr("الكل") },
  ]
  const isLate = editable && form.due_date && form.due_date < today()
  const plannedTotal = form.items.reduce((sum, line) => sum + num(line.quantity), 0)
  const producedTotal = form.items.reduce((sum, line) => sum + line.produced, 0)
  const progress = plannedTotal > 0 ? Math.min(100, Math.round((producedTotal / plannedTotal) * 100)) : 0
  const daysLeft = form.due_date ? Math.round((new Date(`${form.due_date}T12:00:00`).getTime() - new Date(`${today()}T12:00:00`).getTime()) / 86400000) : null
  const fieldClass = "h-10 w-full rounded-lg border bg-background px-3 text-sm"

  return (
    <div className="space-y-5 p-4" dir={appDir()}>
      <VoucherListHero icon={ClipboardList} title={tr("أوامر الانتاج")} subtitle={tr("خطط ما ستنتجه، افحص توفر المواد الخام، ثم نفّذ الأمر بسند انتاج")} addLabel={tr("أمر انتاج جديد")} onNew={openNew} addDisabled={busy} />

      {/* شريط الحالات + البحث */}
      <section className="rounded-2xl border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          {TABS.map((tab) => {
            const active = filters.status === tab.key
            return (
              <button key={tab.key} type="button" onClick={() => setFilters({ ...filters, status: tab.key })}
                className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition ${active ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:border-primary hover:text-primary"}`}>
                {tab.label}
                <span className={`text-xs tabular-nums ${!active && tab.key === "late" && counts.late ? "text-[#b42318] dark:text-[#f08a7e]" : "opacity-75"}`}>{counts[tab.key] ?? 0}</span>
              </button>
            )
          })}
          <div className="ms-auto flex min-w-[240px] flex-1 items-center gap-2 sm:max-w-md">
            <Input placeholder={tr("ابحث برقم الأمر، الصنف، رقم الطلبية")} value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} onKeyDown={searchOnEnter(() => void loadList())} />
            <VoucherSearchButton onClick={() => void loadList()} loading={loading} className="px-4" />
          </div>
        </div>
      </section>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

      {/* بطاقات الأوامر */}
      {loading && !rows.length ? (
        <div className="grid h-48 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : !visibleRows.length ? (
        <div className="grid place-items-center gap-3 rounded-2xl border border-dashed bg-card py-14 text-center">
          <p className="font-semibold">{tr("لا توجد أوامر انتاج هنا")}</p>
          <p className="text-sm text-muted-foreground">{tr("أنشئ أمراً جديداً أو غيّر الحالة المختارة في الأعلى")}</p>
          <Button onClick={openNew} className="gap-1.5"><Plus className="h-4 w-4" />{tr("أمر انتاج جديد")}</Button>
        </div>
      ) : (
        <div className={`grid gap-3 sm:grid-cols-2 xl:grid-cols-3 ${loading ? "opacity-60" : ""}`}>
          {visibleRows.map((row) => {
            const open = row.status === 1 || row.status === 2
            return (
              <article key={row.id} onDoubleClick={() => void openRow(row.id)}
                className="flex cursor-pointer flex-col overflow-hidden rounded-2xl border bg-card transition-colors hover:border-primary/50">
                <div className="flex items-start justify-between gap-2 px-4 pt-3.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold tabular-nums text-primary">{row.code}</span>
                      {row.priority === 2 && <span className="text-xs font-bold text-[#b42318] dark:text-[#f08a7e]">{tr("عاجل")}</span>}
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm font-semibold">{row.product_names || "—"}</p>
                  </div>
                  <span className={`file-state shrink-0 ${STATUS_TONE[row.status] || ""}`}>{STATUS_LABEL[row.status]}</span>
                </div>
                <div className="space-y-1.5 px-4 pt-3">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{tr("الإنجاز")}</span>
                    <span className="font-mono tabular-nums" dir="ltr">{qty(row.produced)} / {qty(row.planned)}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${row.progress}%` }} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-3 pt-2.5 text-xs text-muted-foreground">
                  <span>{tr("التاريخ")} <b dir="ltr" className="inline-block font-medium tabular-nums text-foreground">{row.order_date}</b></span>
                  <span className={row.late ? "font-bold text-[#b42318] dark:text-[#f08a7e]" : ""}>{tr("التسليم")} <b dir="ltr" className="inline-block font-medium tabular-nums">{row.due_date || "—"}</b>{row.late ? ` · ${tr("متأخر")}` : ""}</span>
                  {row.sales_orders && <span className="flex items-center gap-1"><ShoppingCart className="h-3 w-3" /><b className="font-mono font-medium">{row.sales_orders}</b></span>}
                </div>
                <div className="mt-auto flex items-center gap-2 border-t px-3 py-2">
                  <Button size="sm" variant="ghost" className="h-8 flex-1 gap-1.5 rounded-lg" onClick={() => void openRow(row.id)}><Eye className="h-4 w-4" />{tr("فتح وتعديل")}</Button>
                  {open && <Button size="sm" disabled={busy} className="h-8 flex-1 gap-1.5 rounded-lg" onClick={(event) => { event.stopPropagation(); void executeRow(row.id) }}><Play className="h-4 w-4" />{tr("تنفيذ")}</Button>}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <Dialog open={open} onOpenChange={(value) => { if (!value) void close() }}>
        <DialogContent
          dir={appDir()}
          className="voucher-paper txn-labels flex max-h-[calc(100%-1.5rem)] w-[calc(100vw-1.5rem)] max-w-6xl flex-col gap-0 overflow-hidden rounded-2xl p-0"
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => { if (searchOpen || salesOpen || busy) event.preventDefault() }}
        >
          {/* رأس: الرقم والحالة والإنجاز */}
          <div className="shrink-0 px-3 pe-14 pt-1 sm:px-6 sm:pe-16">
            <VoucherPaperHead
              title={form.id ? tr("أمر انتاج") : tr("أمر انتاج جديد")}
              id={form.id ?? 0}
              code={form.code}
              badges={[
                { text: STATUS_LABEL[form.status], tone: form.status === 4 ? "void" : form.status === 3 ? "done" : "wait" },
                ...(form.priority === 2 ? [{ text: tr("عاجل"), tone: "wait" as const }] : []),
                ...(daysLeft !== null && !isLate && editable ? [{ text: daysLeft === 0 ? tr("التسليم اليوم") : tr("باقي {0} يوم للتسليم", daysLeft), tone: "done" as const }] : []),
              ]}
              totals={[
                ...(isLate ? [{ label: tr("التسليم"), value: tr("متأخر"), over: true }] : []),
                { label: tr("الكمية المخططة"), value: qty(plannedTotal) },
                { label: tr("الإنجاز"), value: `${progress}%` },
              ]}
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 sm:px-6">
            {formError && <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">{formError}</p>}
            <div className="grid gap-x-9 gap-y-5 lg:grid-cols-[270px_minmax(0,1fr)]">
              {/* تفاصيل الأمر */}
              <aside className="space-y-3 self-start lg:sticky lg:top-0">
                <h3 className="vp-heading">{tr("تفاصيل الأمر")}</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                  <div className="space-y-1"><Label>{tr("تاريخ الأمر")}</Label><Input type="date" dir="ltr" disabled={!editable} value={form.order_date} onChange={(event) => setForm({ ...form, order_date: event.target.value })} /></div>
                  <div className="space-y-1"><Label>{tr("تاريخ التسليم المطلوب")}</Label><Input type="date" dir="ltr" disabled={!editable} value={form.due_date} onChange={(event) => setForm({ ...form, due_date: event.target.value })} /></div>
                </div>
                <div className="space-y-1">
                  <Label>{tr("الأولوية")}</Label>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                    {[{ value: 1, label: tr("عادي") }, { value: 2, label: tr("عاجل") }].map((option) => (
                      <button key={option.value} type="button" disabled={!editable} onClick={() => setForm({ ...form, priority: option.value })}
                        className={`rounded-md py-1 text-sm font-semibold transition disabled:cursor-not-allowed ${form.priority === option.value ? option.value === 2 ? "bg-[#b42318] text-white" : "bg-card text-primary" : "text-muted-foreground"}`}>
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
                <TransactionBranchField family="production" action={form.id ? "update" : "create"} value={form.branch_id} disabled={!editable || Boolean(form.vouchers.length)}
                  onChange={(id) => setForm((value) => ({ ...value, branch_id: id, code: value.id ? value.code : "" }))} />
                <div className="space-y-1">
                  <Label>{tr("مستودع المواد الجاهزة")}</Label>
                  <select disabled={!editable} className={fieldClass} value={form.finished_store_id} onChange={(event) => setForm({ ...form, finished_store_id: event.target.value })}>
                    <option value="">{tr("— اختر —")}</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>{tr("مستودع المواد الخام")}</Label>
                  <select disabled={!editable} className={fieldClass} value={form.raw_store_id} onChange={(event) => { setForm({ ...form, raw_store_id: event.target.value }); setRequirements(null) }}>
                    <option value="">{tr("— اختر —")}</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1"><Label>{tr("ملاحظات")}</Label><textarea disabled={!editable} rows={2} className={`${fieldClass} h-auto py-2`} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></div>
              </aside>

              <div className="min-w-0 space-y-5">
                {/* الأصناف */}
                <section>
                  <div className="vp-heading flex flex-wrap items-center justify-between gap-2">
                    <h3>{tr("المطلوب انتاجه")} <span className="text-sm tabular-nums text-primary">{form.items.length}</span></h3>
                    {editable && (
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" className="gap-1.5 rounded-lg" onClick={() => setSalesOpen(true)}><ShoppingCart className="h-4 w-4" />{tr("من طلبيات المبيعات")}</Button>
                        <Button size="sm" className="gap-1.5 rounded-lg" onClick={() => setSearchOpen(true)}><Plus className="h-4 w-4" />{tr("إضافة صنف")}</Button>
                      </div>
                    )}
                  </div>
                  {!form.items.length ? (
                    <button type="button" disabled={!editable} onClick={() => setSearchOpen(true)} className="mt-3 grid w-full place-items-center gap-2 rounded-xl border border-dashed px-3 py-10 text-sm text-muted-foreground transition-colors hover:border-primary hover:text-primary">
                      <Plus className="h-6 w-6" />{tr("أضف الأصناف المطلوب انتاجها أو اسحبها من طلبيات المبيعات المفتوحة")}
                    </button>
                  ) : (
                    <ul className="divide-y">
                      {form.items.map((line) => {
                        const planned = num(line.quantity)
                        const done = line.produced + line.pending
                        const remaining = Math.max(0, planned - done)
                        const percent = planned > 0 ? Math.min(100, (line.produced / planned) * 100) : 0
                        const pendingPercent = planned > 0 ? Math.min(100 - percent, (line.pending / planned) * 100) : 0
                        return (
                          <li key={line.key} className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_130px_auto] sm:items-center">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="truncate font-semibold">{line.product_name}</span>
                                {line.sales_order_number && <span className="flex items-center gap-1 text-xs font-semibold tabular-nums text-primary"><ShoppingCart className="h-3 w-3" />{line.sales_order_number}</span>}
                              </div>
                              <div className="text-xs tabular-nums text-muted-foreground">{line.product_code}{line.unit_name ? ` · ${line.unit_name}` : ""}</div>
                              <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-muted">
                                <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
                                <div className="h-full bg-[#8a5a00] dark:bg-[#e3b04b]" style={{ width: `${pendingPercent}%` }} />
                              </div>
                              <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
                                <span><span className="me-1 inline-block h-2 w-2 rounded-full bg-primary" />{tr("منتَج")} <b className="font-mono">{qty(line.produced)}</b></span>
                                {line.pending > 0 && <span><span className="me-1 inline-block h-2 w-2 rounded-full bg-[#8a5a00] dark:bg-[#e3b04b]" />{tr("بسندات غير معتمدة")} <b className="font-mono">{qty(line.pending)}</b></span>}
                                <span>{tr("المتبقي")} <b className="font-mono text-foreground">{qty(remaining)}</b></span>
                              </div>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[11px] text-muted-foreground">{tr("الكمية المخططة")}</Label>
                              <Input type="number" min={0} step="any" dir="ltr" className="text-center text-base tabular-nums font-semibold" disabled={!editable} value={line.quantity} onChange={(event) => patchItem(line.key, { quantity: event.target.value })} />
                            </div>
                            <div className="flex justify-end">
                              {editable && done <= 0 && <Button size="sm" variant="ghost" className="h-9 w-9 rounded-lg p-0 text-[#b42318] dark:text-[#f08a7e]" onClick={() => setForm((value) => ({ ...value, items: value.items.filter((row) => row.key !== line.key) }))} aria-label={tr("حذف")}><Trash2 className="h-4 w-4" /></Button>}
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </section>

                {/* توفر المواد */}
                <section>
                  <div className="vp-heading flex flex-wrap items-center justify-between gap-2">
                    <h3>{tr("توفر المواد الخام")}</h3>
                    <div className="flex gap-2">
                      {requirements && requirements.rows.length > 0 && <Button size="sm" variant="outline" className="gap-1.5 rounded-lg" onClick={() => void exportShortages()}><Download className="h-4 w-4" />{tr("Excel")}</Button>}
                      <Button size="sm" variant="outline" className="gap-1.5 rounded-lg" disabled={requirementsLoading || !form.items.length} onClick={() => void checkMaterials()}>
                        {requirementsLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}{requirements ? tr("إعادة الفحص") : tr("فحص توفر المواد")}
                      </Button>
                    </div>
                  </div>
                  {requirements ? <RequirementsTable data={requirements} /> : <p className="py-6 text-center text-sm text-muted-foreground">{tr("يحسب المواد الخام اللازمة للكميات المتبقية (مع نسبة الهدر) ويقارنها برصيد مستودع المواد الخام")}</p>}
                </section>

                {form.vouchers.length > 0 && (
                  <section>
                    <h3 className="vp-heading mb-3">{tr("سندات الانتاج المنفذة")}</h3>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {form.vouchers.map((voucher) => (
                        <div key={voucher.id} className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs">
                          <div><b className="text-sm tabular-nums text-primary">{voucher.code}</b><div className="text-muted-foreground">{voucher.vch_date}</div></div>
                          <div className="text-end">
                            <span className={`file-state ${voucher.status === 2 ? "" : "is-wait"}`}>{VOUCHER_STATUS[voucher.status] || ""}</span>
                            <div className="mt-0.5 tabular-nums" dir="ltr">{money(voucher.value)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="flex flex-wrap items-center gap-2 border-t bg-card px-3 py-3 sm:justify-between sm:px-6">
            <div className="flex flex-wrap gap-2">
              {editable && <Button disabled={busy || !form.items.length} onClick={() => void execute()} className="h-10 gap-1.5 rounded-lg px-5"><Play className="h-4 w-4" />{tr("تنفيذ (سند انتاج)")}</Button>}
              {editable && <Button variant="outline" disabled={busy} onClick={() => void save()} className="h-9 gap-1.5 rounded-lg">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ")}{dirty && <span className="h-2 w-2 rounded-full bg-[#8a5a00] dark:bg-[#e3b04b]" />}</Button>}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {form.id && editable && <Button variant="ghost" disabled={busy} className="h-9 gap-1.5 rounded-lg" onClick={() => void act("close", tr("إغلاق أمر الانتاج {0} كمنتهٍ؟ لن تُضاف له سندات جديدة.", form.code))}><Lock className="h-4 w-4" />{tr("إغلاق الأمر")}</Button>}
              {form.id && editable && !form.vouchers.length && <Button variant="ghost" disabled={busy} className="h-9 gap-1.5 rounded-lg text-[#b42318] dark:text-[#f08a7e]" onClick={() => void act("cancel", tr("إلغاء أمر الانتاج {0}؟", form.code))}><XCircle className="h-4 w-4" />{tr("إلغاء الأمر")}</Button>}
              {form.id && !editable && <Button variant="outline" disabled={busy} className="h-9 gap-1.5 rounded-lg" onClick={() => void act("reopen", tr("إعادة فتح أمر الانتاج {0}؟", form.code))}><RotateCcw className="h-4 w-4" />{tr("إعادة فتح")}</Button>}
              {form.id && !form.vouchers.length && <Button variant="ghost" disabled={busy} className="h-9 gap-1.5 rounded-lg text-[#b42318] dark:text-[#f08a7e]" onClick={() => void remove()}><Trash2 className="h-4 w-4" />{tr("حذف")}</Button>}
              <Button variant="outline" disabled={busy} className="h-9 rounded-lg" onClick={() => void close()}>{tr("إغلاق")}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ProductSearchPopup
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelect={(products) => { setSearchOpen(false); addItems(products || []) }}
        priceCategoryId={1}
        ShowSelect
        searchText=""
        productTypes={[1]}
        selectBaseProduct
        title={tr("اختيار صنف منتَج")}
      />

      {salesOpen && (
        <SalesOrderLinesDialog
          onClose={() => setSalesOpen(false)}
          onPick={(lines) => {
            setSalesOpen(false)
            addItems(
              lines.map((line) => ({ id: line.item_id, product_code: line.product_code, product_name: line.product_name })),
              lines.map((line) => ({ sales_order_id: line.sales_order_id, sales_order_number: line.order_number, quantity: line.to_plan || line.remaining })),
            )
          }}
        />
      )}
    </div>
  )
}

function RequirementsTable({ data }: { data: Requirement }) {
  return (
    <div className="space-y-2 pt-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span>{tr("كلفة المواد المطلوبة")}: <b dir="ltr">{money(data.total_cost)}</b></span>
        {data.shortage_count > 0
          ? <span className="font-semibold text-[#b42318] dark:text-[#f08a7e]">{tr("نواقص")}: {data.shortage_count} · {tr("قيمتها")} <b dir="ltr">{money(data.shortage_value)}</b></span>
          : data.store_checked && data.rows.length > 0 && <span className="font-semibold text-primary">{tr("كل المواد متوفرة")}</span>}
        {!data.store_checked && <span className="text-[#8a5a00] dark:text-[#e3b04b]">{tr("اختر مستودع المواد الخام لمقارنة الرصيد")}</span>}
      </div>
      {data.no_recipe.length > 0 && <p className="border-s-2 border-current ps-2 text-xs text-[#8a5a00] dark:text-[#e3b04b]">{tr("أصناف بلا مكونات تصنيع (لا يمكن حساب احتياجها)")}: {data.no_recipe.join("، ")}</p>}
      {data.rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="vp-table w-full min-w-[500px] text-sm">
            <thead>
              <tr><th>{tr("المادة الخام")}</th><th>{tr("المطلوب")}</th><th>{tr("المتوفر")}</th><th>{tr("النقص")}</th><th>{tr("قيمة النقص")}</th><th>{tr("يدخل في")}</th></tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.item_id} className={row.shortage > 0 ? "bg-[#b42318]/5" : ""}>
                  <td><div className="font-medium">{row.product_name}</div><div className="text-xs tabular-nums text-muted-foreground">{row.product_code} · {row.unit_name}</div></td>
                  <td className="tabular-nums">{qty(row.required)}</td>
                  <td className="tabular-nums">{data.store_checked ? qty(row.available) : "—"}</td>
                  <td><span className={`font-bold tabular-nums ${row.shortage > 0 ? "text-[#b42318] dark:text-[#f08a7e]" : "text-primary"}`}>{row.shortage > 0 ? qty(row.shortage) : "✓"}</span></td>
                  <td className="tabular-nums">{row.shortage > 0 ? money(row.shortage_value) : "—"}</td>
                  <td className="max-w-[200px] truncate text-xs text-muted-foreground">{row.used_by.join("، ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

type SalesLine = { sales_order_id: number; order_number: string; order_date: string; delivery_date: string; customer_name: string; item_id: number; product_code: string; product_name: string; remaining: number; planned: number; to_plan: number }

/** أسطر طلبيات المبيعات المفتوحة لأصناف لها وصفة تصنيع — يُختار منها ما يُضاف لأمر الانتاج (الكمية = غير المخطط بعد). */
function SalesOrderLinesDialog({ onClose, onPick }: { onClose: () => void; onPick: (lines: SalesLine[]) => void }) {
  const [q, setQ] = useState("")
  const [rows, setRows] = useState<SalesLine[]>([])
  const [loading, setLoading] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const keyFor = (row: SalesLine) => `${row.sales_order_id}:${row.item_id}`
  const run = useCallback(async (text: string) => {
    setLoading(true)
    try {
      const response = await fetch(`/api/production-orders?sales_lines=1&q=${encodeURIComponent(text.trim())}`, { cache: "no-store" })
      const data: SalesLine[] = response.ok ? await response.json() : []
      setRows(data)
      setPicked(new Set(data.filter((row) => row.to_plan > 0).map(keyFor)))
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { void run("") }, [run])
  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent data-search-popup="" hideCloseButton dir={appDir()} className="flex h-[min(640px,calc(100%-1.5rem))] w-[calc(100vw-1.5rem)] max-w-4xl flex-col gap-0 overflow-hidden rounded-2xl border border-border bg-card p-0" onPointerDownOutside={(event) => event.preventDefault()}>
        <DialogTitle className="sr-only">{tr("طلبيات المبيعات المفتوحة")}</DialogTitle>
        <SearchDialogHeader title={tr("طلبيات المبيعات المفتوحة")} count={rows.length} onClose={onClose} />
        <div className="flex shrink-0 gap-2 border-b px-4 py-3">
          <Input autoFocus className={searchInputClassName} value={q} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void run(q) } }} placeholder={tr("رقم الطلبية، العميل، الصنف")} />
          <Button className="h-9 shrink-0" onClick={() => void run(q)} disabled={loading}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : tr("بحث")}</Button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="file-table w-full min-w-[600px] text-sm">
            <thead>
              <tr><th className="w-8" /><th>{tr("الطلبية")}</th><th>{tr("العميل")}</th><th>{tr("الصنف")}</th><th>{tr("المتبقي")}</th><th>{tr("مخطط سابقاً")}</th><th>{tr("التسليم")}</th></tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const key = keyFor(row)
                return (
                  <tr key={key} className={`cursor-pointer ${row.to_plan <= 0 ? "opacity-50" : ""}`} onClick={() => setPicked((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })}>
                    <td><input type="checkbox" readOnly checked={picked.has(key)} className="h-4 w-4 accent-primary" /></td>
                    <td className="font-bold text-primary">{row.order_number}<div className="text-xs font-normal text-muted-foreground">{row.order_date}</div></td>
                    <td className="max-w-[160px] truncate">{row.customer_name || "—"}</td>
                    <td>{row.product_name}</td>
                    <td className="tabular-nums">{qty(row.remaining)}</td>
                    <td className="tabular-nums text-muted-foreground">{row.planned ? qty(row.planned) : "—"}</td>
                    <td>{row.delivery_date || "—"}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!loading && !rows.length && <p className="p-6 text-center text-muted-foreground">{tr("لا توجد طلبيات مفتوحة لأصناف لها مكونات تصنيع")}</p>}
        </div>
        <DialogFooter className="shrink-0 gap-2 border-t px-4 py-3">
          <Button disabled={!picked.size} onClick={() => onPick(rows.filter((row) => picked.has(keyFor(row))))} className="gap-1"><Plus className="h-4 w-4" />{tr("إضافة المختار ({0})", picked.size)}</Button>
          <Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
