"use client"
import { tr, appDir } from "@/lib/i18n"
import { amountFractionOptions } from "@/lib/decimals"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeftRight, ExternalLink, Factory, Loader2, PackagePlus, Plus, Settings2, Trash2, Undo2, Users, Zap } from "lucide-react"
import { QuickProductionDialog, WorkCentersDialog } from "@/components/inventory/production-shop-floor"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useAuth } from "@/components/auth/auth-context"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { voucherHref } from "@/lib/voucher-links"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { VoucherListTable, VoucherSearchButton, searchOnEnter } from "@/components/common/voucher-list-table"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { ProductionGrid } from "@/components/inventory/production-grid"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import PostVoucherDialog, { type PostVoucherAction } from "@/components/common/post-voucher-dialog"
import TransactionBranchField from "@/components/common/transaction-branch-field"
import StockVoucherPrintLayout, { type StockVoucherPrintData } from "@/components/common/stock-voucher-print-layout"
import { VoucherSearchButton as CodeSearchButton } from "@/components/common/voucher-search-dialog"
import { useSectionIntent } from "@/lib/section-intents"

/** «تنفيذ» من شاشة أوامر الانتاج: سند جديد مرتبط بالأمر بالكميات المتبقية (components/inventory/production-orders.tsx) */
export type ProductionOpenIntent = { open_id: number }
export type ProductionOrderIntent = {
  order_id: number; order_code: string; branch_id: number | null
  finished_store_id: number | null; raw_store_id: number | null
  items: { item_id: number; quantity: number }[]
}

// سند انتاج بضاعة: جدول المواد المنتجة + جدول المواد الخام. اختيار صنف منتَج يضيف مكونات التصنيع المعرّفة عليه
// للمواد الخام (كمية المكوّن × كمية المنتَج، وتُعاد حسابها مع تغيّر الكمية ما لم يعدّلها المستخدم يدوياً).
// السعر في الجدولين = آخر سعر شراء. الترحيل يولّد سند اخراج للخام وسند ادخال للمنتَج (app/api/production-vouchers).

type Line = {
  key: string; id?: number; item_id: number; product_code: string; product_name: string; unit_name: string
  quantity: string; price: string; expiry_date: string; batch_no: string; note: string
  has_expiry?: boolean; has_batch?: boolean; transferred?: number
  /** المواد الخام: مفتاح سطر المنتَج الذي أضافها + كمية المكوّن لكل وحدة منتَجة */
  source?: string | null; per_unit?: number | null; edited?: boolean
  /** المنتَج: نسبة توزيع الكلفة (فارغ = حسب الكمية) */
  cost_share?: string
  /** الخام المضاف من الوصفة: الكمية المعيارية المحفوظة (سند أُعيد فتحه) */
  standard_quantity?: number | null
}
/** تكلفة إضافية (أجور/تشغيل/تغليف/أخرى) — source/per_unit: أُضيفت من وصفة منتَج وتتبع كميته ما لم تُعدَّل */
type CostLine = { key: string; cost_type: string; description: string; amount: string; source?: string | null; per_unit?: number | null; edited?: boolean }
const COST_TYPES: Record<string, string> = { labor: tr("أجور عمال"), overhead: tr("مصاريف تشغيل"), packaging: tr("تغليف وتعبئة"), other: tr("أخرى") }
type Production = Record<string, any> & { id?: number; code?: string; status?: number }
type Option = { id: number; name: string; code?: string }
type Form = { id: number | null; code: string; status: number; vch_date: string; branch_id: number | null; finished_store_id: string; raw_store_id: string; note: string; produced: Line[]; raw: Line[]; auto_cost: boolean; costs: CostLine[]; order_id: number | null; order_code: string
  work_center_id: string; machine_hours: string; workers: Worker[] }
/** عامل على السند: ساعات × أجر الساعة ⇐ سطر «عمال الانتاج» في التكاليف الإضافية */
type Worker = { key: string; employee_id: number | null; worker_name: string; hours: string; hourly_rate: string }
type WorkCenter = { id: number; name: string; hourly_rate: number; active: boolean }
type Employee = { id: number; code: string; name: string; hourly_rate: number }
// أسطر تكاليف تولّدها الشاشة من العمال/مركز العمل — تُعرف بعد إعادة الفتح من بيانها
const WORKERS_COST_LABEL = "عمال الانتاج"
const CENTER_COST_PREFIX = "مركز العمل: "

/** يعيد توليد سطري «عمال الانتاج» و«مركز العمل» (غير المعدّلين يدوياً) من العمال وساعات التشغيل */
function withAutoCosts(form: Form, centers: WorkCenter[]): Form {
  const kept = form.costs.filter((line) => !(line.source?.startsWith("@") && !line.edited))
  const labor = form.workers.reduce((sum, worker) => sum + num(worker.hours) * num(worker.hourly_rate), 0)
  const center = centers.find((row) => String(row.id) === form.work_center_id)
  const overhead = center ? num(form.machine_hours) * center.hourly_rate : 0
  const auto: CostLine[] = []
  const editedLabor = form.costs.some((line) => line.source === "@workers" && line.edited)
  const editedCenter = form.costs.some((line) => line.source === "@center" && line.edited)
  if (labor > 0 && !editedLabor) auto.push({ key: keyOf(), cost_type: "labor", description: WORKERS_COST_LABEL, amount: String(Math.round(labor * 1e4) / 1e4), source: "@workers", edited: false })
  if (overhead > 0 && center && !editedCenter) auto.push({ key: keyOf(), cost_type: "overhead", description: CENTER_COST_PREFIX + center.name, amount: String(Math.round(overhead * 1e4) / 1e4), source: "@center", edited: false })
  return { ...form, costs: [...kept, ...auto] }
}

const today = () => new Date().toISOString().slice(0, 10)
const money = (value: number) => Number(value || 0).toLocaleString("en-US", amountFractionOptions())
const qty = (value: number) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const keyOf = () => Math.random().toString(36).slice(2)
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0 }
const STATUS_LABEL: Record<number, string> = { 1: tr("غير معتمد"), 2: tr("معتمد"), 3: tr("ملغى"), 4: tr("قيد الإلغاء"), 5: tr("قيد الحفظ") }
const STATUS_TONE: Record<number, string> = { 1: "bg-amber-100 text-amber-800", 2: "bg-emerald-100 text-emerald-800", 3: "bg-rose-100 text-rose-700", 4: "bg-orange-100 text-orange-800" }

const emptyForm = (defaults?: { finished_store_id?: number | null; raw_store_id?: number | null }, branchId: number | null = null): Form => ({
  id: null, code: "", status: 1, vch_date: today(), branch_id: branchId,
  finished_store_id: defaults?.finished_store_id ? String(defaults.finished_store_id) : "",
  raw_store_id: defaults?.raw_store_id ? String(defaults.raw_store_id) : "",
  note: "", produced: [], raw: [], auto_cost: true, costs: [], order_id: null, order_code: "",
  work_center_id: "", machine_hours: "", workers: [],
})

const openVoucher = (id: number | null | undefined, type: number) => {
  if (id) window.open(voucherHref(id, type, sessionStorage.getItem("active_company_id")), "_blank", "noopener,noreferrer")
}

async function readError(response: Response, fallback: string) {
  const data = await response.json().catch(() => ({}))
  return data?.error || fallback
}

function fromServer(row: any): Form {
  const producedKeys = (row.produced || []).map(() => keyOf())
  return {
    id: Number(row.id), code: row.code, status: Number(row.status), vch_date: row.vch_date, branch_id: Number(row.branch_id) || null,
    finished_store_id: String(row.finished_store_id || ""), raw_store_id: String(row.raw_store_id || ""), note: row.note || "",
    produced: (row.produced || []).map((line: any, index: number) => ({
      key: producedKeys[index], id: line.id, item_id: line.item_id, product_code: line.product_code, product_name: line.product_name, unit_name: line.unit_name,
      quantity: String(line.quantity), price: String(line.price), expiry_date: line.expiry_date || "", batch_no: line.batch_no || "", note: line.note || "",
      has_expiry: Boolean(line.expiry_date), has_batch: Boolean(line.batch_no), transferred: Number(line.transferred || 0),
      cost_share: line.cost_share != null ? String(line.cost_share) : "",
    })),
    raw: (row.raw || []).map((line: any) => ({
      key: keyOf(), id: line.id, item_id: line.item_id, product_code: line.product_code, product_name: line.product_name, unit_name: line.unit_name,
      quantity: String(line.quantity), price: String(line.price), expiry_date: "", batch_no: "", note: line.note || "",
      // بعد إعادة الفتح تبقى كميات الخام كما حُفظت (لا إعادة حساب تلقائية)
      source: line.source_line != null ? producedKeys[line.source_line] ?? null : null, per_unit: null, edited: true,
      standard_quantity: line.standard_quantity != null ? Number(line.standard_quantity) : null,
    })),
    auto_cost: Boolean(row.auto_cost),
    order_id: row.order_id ? Number(row.order_id) : null, order_code: row.order_code || "",
    work_center_id: row.work_center_id ? String(row.work_center_id) : "", machine_hours: row.machine_hours ? String(row.machine_hours) : "",
    workers: (row.workers || []).map((worker: any) => ({ key: keyOf(), employee_id: worker.employee_id, worker_name: worker.worker_name || "", hours: String(worker.hours || ""), hourly_rate: String(worker.hourly_rate || "") })),
    costs: (row.costs || []).map((line: any) => {
      // سطرا العمال/مركز العمل المولَّدان يبقيان مرتبطين بمصدرهما (يُعاد حسابهما عند تعديل الساعات)
      const auto = line.source_line == null && line.cost_type === "labor" && line.description === WORKERS_COST_LABEL ? "@workers"
        : line.source_line == null && line.cost_type === "overhead" && String(line.description || "").startsWith(CENTER_COST_PREFIX) ? "@center" : null
      return {
        key: keyOf(), cost_type: line.cost_type || "other", description: line.description || "", amount: String(line.amount ?? ""),
        source: auto || (line.source_line != null ? producedKeys[line.source_line] ?? null : null), per_unit: null, edited: !auto,
      }
    }),
  }
}

export default function ProductionVouchers() {
  const { activeBranchId } = useAuth()
  const [rows, setRows] = useState<Production[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [filters, setFilters] = useState({ from: "", to: "", status: "0", q: "" })
  const [warehouses, setWarehouses] = useState<Option[]>([])
  const [defaults, setDefaults] = useState<{ finished_store_id: number | null; raw_store_id: number | null }>({ finished_store_id: null, raw_store_id: null })

  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<Form>(emptyForm())
  const [current, setCurrent] = useState<Production | null>(null)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState("")
  const [search, setSearch] = useState<null | "produced" | "raw">(null)
  const [searchRow, setSearchRow] = useState<number | undefined>(undefined)
  const [transferOpen, setTransferOpen] = useState(false)
  const [postOpen, setPostOpen] = useState(false)
  const [codeSearchOpen, setCodeSearchOpen] = useState(false)
  const [notice, setNotice] = useState("")
  const [nav, setNav] = useState({ index: 1, total: 0 })
  const [printData, setPrintData] = useState<StockVoucherPrintData | null>(null)
  const initialRef = useRef("")
  const [workCenters, setWorkCenters] = useState<WorkCenter[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [centersOpen, setCentersOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const loadCenters = useCallback(() => {
    fetch("/api/production-vouchers?work_centers=1&all=1", { cache: "no-store" }).then((response) => (response.ok ? response.json() : [])).then((rows) => setWorkCenters(Array.isArray(rows) ? rows : [])).catch(() => undefined)
  }, [])
  useEffect(() => {
    loadCenters()
    fetch("/api/production-vouchers?employees=1", { cache: "no-store" }).then((response) => (response.ok ? response.json() : [])).then((rows) => setEmployees(Array.isArray(rows) ? rows : [])).catch(() => undefined)
  }, [loadCenters])
  const patchShop = (patch: Partial<Form>) => setForm((value) => withAutoCosts({ ...value, ...patch }, workCenters))

  const locked = form.status !== 1
  const dirty = open && !locked && JSON.stringify(form) !== initialRef.current
  useNavigationGuard(() => dirty, (continueNavigation) => {
    void confirmYesNo(tr("توجد تغييرات غير محفوظة على سند الانتاج. هل تريد المتابعة دون حفظ؟")).then((ok) => { if (ok) { setOpen(false); continueNavigation() } })
  })

  const loadList = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const query = new URLSearchParams({ from_date: filters.from, to_date: filters.to, status: filters.status, q: filters.q })
      if (activeBranchId) query.set("branch_id", String(activeBranchId))
      const response = await fetch(`/api/production-vouchers?${query}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر تحميل سندات الانتاج")))
      setRows(await response.json())
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("تعذر تحميل سندات الانتاج"))
    } finally { setLoading(false) }
  }, [filters, activeBranchId])

  useEffect(() => { void loadList() }, [activeBranchId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const query = activeBranchId ? `&branch_id=${activeBranchId}` : ""
    fetch(`/api/production-vouchers?meta=1${query}`, { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((data) => {
      if (!data) return
      setWarehouses(data.warehouses || [])
      setDefaults(data.defaults || { finished_store_id: null, raw_store_id: null })
    }).catch(() => undefined)
  }, [activeBranchId])

  const begin = (value: Form, row: Production | null) => {
    setForm(value); setCurrent(row); initialRef.current = JSON.stringify(value); setFormError(""); setOpen(true)
  }
  const newForm = (branchId: number | null = form.branch_id ?? activeBranchId ?? null) => emptyForm(defaults, branchId)
  const openNew = () => { setNotice(""); begin(newForm(activeBranchId ?? null), null) }

  useEffect(() => {
    if (!open) return
    let cancelled = false
    fetch(`/api/production-vouchers?nav_info=1&current_id=${form.id || 0}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!cancelled && data) setNav({ index: Number(data.index) || 1, total: Number(data.total) || 0 }) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [open, form.id, rows])

  // تعبئة تلقائية (رقم السند/الفرع) لسند جديد لم يُعدَّل بعد لا تُعدّ تغييراً غير محفوظ
  const autoPatch = (patch: Partial<Form>) => setForm((value) => {
    const next = { ...value, ...patch }
    if (JSON.stringify(value) === initialRef.current) initialRef.current = JSON.stringify(next)
    return next
  })
  // رقم السند التالي لفرع السند (10 خانات: P + رمز الفرع + تسلسل) — عند فتح سند جديد وعند تغيير فرعه
  useEffect(() => {
    if (!open || form.id || !form.branch_id || form.code) return
    let cancelled = false
    fetch(`/api/production-vouchers?next_code=1&branch_id=${form.branch_id}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!cancelled && data?.code) autoPatch({ code: data.code }) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [open, form.id, form.branch_id, form.code]) // eslint-disable-line react-hooks/exhaustive-deps

  // كتابة رقم السند يدوياً: رقم موجود ⇒ يُفتح ذلك السند، رقم تسلسلي ⇒ يُكمَّل بصيغة الفرع
  const handleCodeBlur = async () => {
    const typed = form.code.trim()
    if (!typed || (current && typed === current.code)) return
    try {
      const query = new URLSearchParams({ resolve_code: typed, branch_id: String(form.branch_id || activeBranchId || "") })
      const response = await fetch(`/api/production-vouchers?${query}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر قراءة رقم السند")))
      const data = await response.json()
      if (data.id && data.id !== form.id) { await guarded(() => void openRow(Number(data.id))); return }
      if (!form.id) autoPatch({ code: data.code })
      else setForm((value) => ({ ...value, code: current?.code || value.code }))
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر قراءة رقم السند"))
    }
  }

  // نافذة الحفظ (مثل باقي السندات): حفظ / حفظ وطباعة / حفظ وترحيل / ترحيل وطباعة
  const handlePostAction = (action: PostVoucherAction) => {
    setPostOpen(false)
    void save(action === "post" || action === "post_print", action === "save_print" || action === "post_print")
  }
  const openRow = async (id: number) => {
    setBusy(true)
    try {
      const response = await fetch(`/api/production-vouchers?id=${id}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر فتح سند الانتاج")))
      const row = await response.json()
      begin(fromServer(row), row)
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر فتح سند الانتاج"))
      setError(e instanceof Error ? e.message : tr("تعذر فتح سند الانتاج"))
    } finally { setBusy(false) }
  }
  const refresh = (row: any) => { const value = fromServer(row); setForm(value); setCurrent(row); initialRef.current = JSON.stringify(value) }
  const close = async () => {
    if (dirty && !(await confirmYesNo(tr("توجد تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟")))) return
    setOpen(false); void loadList()
  }

  // ───── الجداول ─────
  const setProduced = (key: string, patch: Partial<Line>) => setForm((value) => {
    const produced = value.produced.map((line) => (line.key === key ? { ...line, ...patch } : line))
    let raw = value.raw
    let costs = value.costs
    if (patch.quantity !== undefined) {
      const quantity = num(patch.quantity)
      raw = raw.map((line) => (line.source === key && !line.edited && line.per_unit ? { ...line, quantity: String(Math.round(line.per_unit * quantity * 1e6) / 1e6) } : line))
      costs = costs.map((line) => (line.source === key && !line.edited && line.per_unit ? { ...line, amount: String(Math.round(line.per_unit * quantity * 1e4) / 1e4) } : line))
    }
    return { ...value, produced, raw, costs }
  })
  const setRaw = (key: string, patch: Partial<Line>) => setForm((value) => ({
    ...value, raw: value.raw.map((line) => (line.key === key ? { ...line, ...patch, edited: patch.quantity !== undefined ? true : line.edited } : line)),
  }))
  const removeProduced = async (line: Line) => {
    const linked = form.raw.filter((row) => row.source === line.key && !row.edited)
    const dropLinked = linked.length ? await confirmYesNo(tr("حذف \"{0}\" — هل تريد حذف مكونات التصنيع التي أُضيفت معه ({1}) من المواد الخام؟", line.product_name, linked.length)) : false
    setForm((value) => ({
      ...value,
      produced: value.produced.filter((row) => row.key !== line.key),
      raw: value.raw.filter((row) => !(dropLinked && row.source === line.key && !row.edited)).map((row) => (row.source === line.key ? { ...row, source: null } : row)),
      // تكاليف وصفة المنتَج المحذوف تُحذف معه (المعدّلة يدوياً تبقى بلا مصدر)
      costs: value.costs.filter((row) => !(row.source === line.key && !row.edited)).map((row) => (row.source === line.key ? { ...row, source: null } : row)),
    }))
  }

  // اختيار صنف من البحث أو بكتابة رقمه في سطر الجدول: atIndex = السطر المستهدف (يُستبدل صنفه، أو يُضاف إن كان السطر الفارغ الأخير).
  // كل الأصناف المختارة تُحمَّل بطلب واحد؛ وطلب مكرَّر لنفس الأصناف/السطر أثناء تنفيذ الأول يُتجاهل (كان يضيف الصنف مرتين).
  const addingRef = useRef(new Set<string>())
  const lastPickRef = useRef({ key: "", at: 0 })
  const formRef = useRef(form)
  formRef.current = form
  const applyProducts = (items: { product: any; components: any[]; recipe?: any }[], target: "produced" | "raw", atIndex?: number, quantities?: Map<number, number>) => {
    let added = false
    const messages: string[] = []
    const base = (p: any): Omit<Line, "key"> => ({
      item_id: p.id, product_code: p.product_code, product_name: p.product_name, unit_name: p.unit_name, quantity: "1", price: String(p.price || 0),
      expiry_date: "", batch_no: "", note: "", has_expiry: p.has_expiry, has_batch: p.has_batch,
    })
    items.forEach(({ product, components, recipe }, position) => {
      if (product.unsupported) { messages.push(`لا يمكن استخدام "${product.product_name}" في سند الانتاج: ${product.unsupported}`); return }
      const replaceAt = position === 0 && atIndex !== undefined && atIndex < formRef.current[target].length ? atIndex : null
      added = true
      if (target === "raw") {
        const line = { ...base(product), key: keyOf(), source: null, edited: true }
        setForm((value) => {
          const raw = [...value.raw]
          if (replaceAt !== null && raw[replaceAt]) raw[replaceAt] = { ...line, quantity: raw[replaceAt].quantity || "1" }
          else raw.push(line)
          return { ...value, raw }
        })
        return
      }
      const key = keyOf()
      const usable = components.filter((component: any) => !component.product.unsupported)
      const componentKeys = usable.map(() => keyOf())
      setForm((value) => {
        const produced = [...value.produced]
        const previous = replaceAt !== null ? produced[replaceAt] : null
        const quantity = previous ? num(previous.quantity) || 1 : quantities?.get(Number(product.id)) || 1
        // صلاحية/رقم تشغيلي تلقائي: تاريخ السند + مدة صلاحية الوصفة، ورقم تشغيلي من تاريخ السند وترتيب السطر
        const shelfLife = Number(recipe?.shelf_life_days) || 0
        const expiry = product.has_expiry && shelfLife > 0 && value.vch_date
          ? (() => { const date = new Date(`${value.vch_date}T12:00:00`); date.setDate(date.getDate() + shelfLife); return date.toISOString().slice(0, 10) })()
          : ""
        const batch = product.has_batch ? `B${value.vch_date.replace(/-/g, "").slice(2)}-${(replaceAt ?? produced.length) + 1}` : ""
        const line = { ...base(product), key, quantity: String(quantity), expiry_date: previous?.expiry_date || expiry, batch_no: previous?.batch_no || batch }
        if (previous) produced[replaceAt!] = line
        else produced.push(line)
        // تغيير الصنف المنتَج في سطر: تُستبدل مكوناته غير المعدّلة بمكونات الصنف الجديد
        const raw = value.raw
          .filter((row) => !(previous && row.source === previous.key && !row.edited))
          .map((row) => (previous && row.source === previous.key ? { ...row, source: null } : row))
        // تكاليف الوصفة المعيارية لكل وحدة (أجور/تشغيل/تغليف) × الكمية
        const recipeCosts: CostLine[] = (["labor", "overhead", "packaging"] as const)
          .map((type) => ({ type, perUnit: Number(recipe?.[`${type}_cost`]) || 0 }))
          .filter((row) => row.perUnit > 0)
          .map((row) => ({ key: keyOf(), cost_type: row.type, description: product.product_name, amount: String(Math.round(row.perUnit * quantity * 1e4) / 1e4), source: key, per_unit: row.perUnit, edited: false }))
        const costs = value.costs
          .filter((row) => !(previous && row.source === previous.key && !row.edited))
          .map((row) => (previous && row.source === previous.key ? { ...row, source: null } : row))
        return {
          ...value,
          produced,
          costs: [...costs, ...recipeCosts],
          raw: [
            ...raw,
            ...usable.map((component: any, index: number) => ({
              ...base(component.product), key: componentKeys[index], quantity: String(Math.round(Number(component.per_unit) * quantity * 1e6) / 1e6), source: key, per_unit: Number(component.per_unit), edited: false,
            })),
          ],
        }
      })
      const skipped = components.filter((component: any) => component.product.unsupported).map((component: any) => component.product.product_name)
      if (!components.length) messages.push(`لا توجد مكونات تصنيع معرّفة على "${product.product_name}" — أضف المواد الخام يدوياً`)
      else if (skipped.length) messages.push(`لم تُضف مكونات غير مدعومة في سند الانتاج: ${skipped.join("، ")}`)
    })
    setFormError(messages.join(" — "))
    return added
  }

  const addProducts = async (products: any[], target: "produced" | "raw", atIndex?: number, quantities?: Map<number, number>): Promise<boolean> => {
    const ids = [...new Set(products.map((picked) => Number(picked?.id || picked?.product_id)).filter((id) => id > 0))]
    if (!ids.length) return false
    const guardKey = `${target}:${atIndex ?? "end"}:${ids.join(",")}`
    if (addingRef.current.has(guardKey)) return false
    addingRef.current.add(guardKey)
    setFormError("")
    try {
      const response = await fetch(`/api/production-vouchers?product_ids=${ids.join(",")}&date=${formRef.current.vch_date}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر تحميل الأصناف")))
      const { items } = await response.json()
      return applyProducts(items || [], target, atIndex, quantities)
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر إضافة الصنف"))
      return false
    } finally {
      addingRef.current.delete(guardKey)
    }
  }

  // تنفيذ أمر انتاج: سند جديد بمستودعات الأمر ومنتجاته بكمياتها المتبقية (مكوناتها وتكاليف وصفتها تُضاف تلقائياً)
  useSectionIntent<ProductionOrderIntent | { open_id: number }>("production-vouchers", (raw) => {
    // فتح سند قائم (من أوامر تصنيع الألمنيوم — قائمة الاستلامات)
    if ("open_id" in raw) { if (Number(raw.open_id) > 0) void guarded(() => openRow(Number(raw.open_id))); return }
    const intent = raw
    void guarded(() => {
      const base = newForm(intent.branch_id ?? activeBranchId ?? null)
      begin({
        ...base,
        finished_store_id: intent.finished_store_id ? String(intent.finished_store_id) : base.finished_store_id,
        raw_store_id: intent.raw_store_id ? String(intent.raw_store_id) : base.raw_store_id,
        order_id: intent.order_id, order_code: intent.order_code, note: tr("تنفيذ أمر الانتاج {0}", intent.order_code),
      }, null)
      setNotice("")
      const quantities = new Map(intent.items.map((line) => [Number(line.item_id), Number(line.quantity)]))
      setTimeout(() => void addProducts(intent.items.map((line) => ({ id: line.item_id })), "produced", undefined, quantities), 0)
    })
  })

  // رقم/باركود صنف مكتوب في الجدول: طلب واحد يحلّ الرقم ويحمّل الصنف ومكوناته
  const lookupCode = async (target: "produced" | "raw", row: number, code: string) => {
    const guardKey = `${target}:${row}:code:${code}`
    if (addingRef.current.has(guardKey)) return false
    addingRef.current.add(guardKey)
    try {
      const response = await fetch(`/api/production-vouchers?product_code=${encodeURIComponent(code)}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("لا يوجد صنف برقم {0}", code)))
      const { items } = await response.json()
      return applyProducts(items || [], target, row)
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر البحث عن الصنف"))
      return false
    } finally {
      addingRef.current.delete(guardKey)
    }
  }

  // كلفة الانتاج: الخام + التكاليف الإضافية، موزعة على المنتجات بنسبة التوزيع (وإلا بالكمية) — نفس قاعدة الخادم
  // (lib/production-vouchers.ts#allocateProductionCost). الاحتساب التلقائي يجعل سعر المنتَج محسوباً لا يُدخل.
  const costing = useMemo(() => {
    const rawTotal = form.raw.reduce((sum, line) => sum + num(line.quantity) * num(line.price), 0)
    const extra = form.costs.reduce((sum, line) => sum + num(line.amount), 0)
    const total = rawTotal + extra
    const shares = form.produced.map((line) => Math.max(0, num(line.cost_share)))
    const shareTotal = shares.reduce((sum, value) => sum + value, 0)
    const quantityTotal = form.produced.reduce((sum, line) => sum + num(line.quantity), 0)
    const unit = new Map(form.produced.map((line, index) => {
      const portion = shareTotal > 0 ? shares[index] / shareTotal : quantityTotal > 0 ? num(line.quantity) / quantityTotal : 0
      return [line.key, num(line.quantity) > 0 ? Math.round(((total * portion) / num(line.quantity)) * 1e6) / 1e6 : 0]
    }))
    return { rawTotal, extra, total, unit }
  }, [form.produced, form.raw, form.costs])
  const producedView = useMemo(
    () => (form.auto_cost && !locked ? form.produced.map((line) => ({ ...line, price: String(costing.unit.get(line.key) ?? 0) })) : form.produced),
    [form.auto_cost, form.produced, costing, locked],
  )
  const totals = useMemo(() => {
    const value = (lines: Line[]) => lines.reduce((sum, line) => sum + num(line.quantity) * num(line.price), 0)
    return { produced: value(producedView), raw: value(form.raw) }
  }, [producedView, form.raw])

  // ───── الحفظ والإجراءات ─────
  const payload = () => {
    const producedIndex = new Map(form.produced.map((line, index) => [line.key, index]))
    const shape = (line: Line) => ({ item_id: line.item_id, quantity: num(line.quantity), price: num(line.price), expiry_date: line.expiry_date || null, batch_no: line.batch_no, note: line.note })
    const producedQty = new Map(form.produced.map((line) => [line.key, num(line.quantity)]))
    return {
      order_id: form.order_id || undefined,
      work_center_id: Number(form.work_center_id) || null, machine_hours: num(form.machine_hours) || null,
      workers: form.workers.filter((worker) => worker.employee_id || worker.worker_name.trim()).map((worker) => ({ employee_id: worker.employee_id, worker_name: worker.worker_name, hours: num(worker.hours), hourly_rate: num(worker.hourly_rate) })),
      auto_cost: form.auto_cost,
      costs: form.costs.filter((line) => num(line.amount) > 0).map((line) => ({ cost_type: line.cost_type, description: line.description, amount: num(line.amount), source_line: line.source ? producedIndex.get(line.source) ?? null : null })),
      id: form.id || undefined, branch_id: form.branch_id || activeBranchId || undefined, code: form.id ? undefined : form.code, vch_date: form.vch_date,
      finished_store_id: Number(form.finished_store_id) || null, raw_store_id: Number(form.raw_store_id) || null, note: form.note,
      produced: producedView.map((line) => ({ ...shape(line), cost_share: num(line.cost_share) || null })),
      // الكمية المعيارية (الوصفة مع الهدر × الكمية المنتجة) لتقارير انحراف الاستهلاك
      raw: form.raw.map((line) => ({
        ...shape(line), source_line: line.source ? producedIndex.get(line.source) ?? null : null,
        standard_quantity: line.source && line.per_unit ? Math.round(line.per_unit * (producedQty.get(line.source) || 0) * 1e6) / 1e6 : line.standard_quantity ?? null,
      })),
    }
  }

  const save = async (post: boolean, print = false) => {
    if (!form.branch_id) { setFormError(tr("اختر الفرع")); return }
    if (!form.finished_store_id || !form.raw_store_id) { setFormError(tr("اختر مستودع المواد الجاهزة ومستودع المواد الخام")); return }
    if (!form.produced.length) { setFormError(tr("أضف صنفاً واحداً على الأقل في المواد المنتجة")); return }
    if (!form.raw.length) { setFormError(tr("أضف صنفاً واحداً على الأقل في المواد الخام")); return }
    setBusy(true); setFormError("")
    try {
      const response = await fetch("/api/production-vouchers", { method: form.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload(), post }) })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر حفظ سند الانتاج")))
      const data = await response.json()
      if (data.post_error) {
        // حُفظ ولم يُرحَّل: يبقى السند مفتوحاً ليصحّح المستخدم السبب
        refresh(data)
        setFormError(tr("حُفظ السند {0} لكن تعذر ترحيله: {1}", data.code, data.post_error))
        return
      }
      // كباقي السندات: بعد الحفظ يُفتح سند جديد بنفس الفرع
      setNotice(tr("تم {0} سند الانتاج {1}{2}", post ? "حفظ وترحيل" : "حفظ", data.code, data.posted ? ` — سند الإخراج ${data.posted.out_voucher?.vch_code || ""} وسند الإدخال ${data.posted.in_voucher?.vch_code || ""}` : ""))
      if (print) handlePrint(fromServer(data))
      begin(newForm(form.branch_id), null)
      void loadList()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر حفظ سند الانتاج"))
    } finally { setBusy(false) }
  }

  const act = async (action: string, extra: Record<string, unknown> = {}, confirmText?: string) => {
    if (!form.id) return false
    if (confirmText && !(await confirmYesNo(confirmText))) return false
    setBusy(true); setFormError("")
    try {
      const response = await fetch("/api/production-vouchers", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: form.id, action, ...extra }) })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر تنفيذ الإجراء")))
      const data = await response.json()
      refresh(data.production)
      return true
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر تنفيذ الإجراء"))
      return false
    } finally { setBusy(false) }
  }

  // طباعة سند الانتاج (نموذج سندات المخزون): المواد المنتجة ثم المواد الخام — غير المعتمد "نسخة غير معتمدة"
  const handlePrint = (doc: Form = form) => {
    if (!doc.id || doc.status === 3) return
    const finished = warehouseName(doc.finished_store_id), raw = warehouseName(doc.raw_store_id)
    const value = (lines: Line[]) => lines.reduce((sum, line) => sum + num(line.quantity) * num(line.price), 0)
    const rowsOf = (lines: Line[], label: string, store: string) => lines.map((line) => ({
      product_code: line.product_code, product_name: `${label}: ${line.product_name}`, warehouse_name: store, unit: line.unit_name,
      quantity: num(line.quantity), unit_price: num(line.price), total_price: Math.round(num(line.quantity) * num(line.price) * 1000) / 1000,
    }))
    setPrintData({
      title: tr("سند انتاج بضاعة"),
      copyLabel: doc.status === 2 ? "" : tr("نسخة غير معتمدة"),
      vch_code: doc.code,
      vch_date: doc.vch_date,
      note: [doc.note, `قيمة المواد المنتجة ${money(value(doc.produced))} — قيمة المواد الخام ${money(value(doc.raw))}`, doc.costs.length ? `تكاليف إضافية: ${doc.costs.map((line) => `${COST_TYPES[line.cost_type] || line.cost_type}${line.description ? ` (${line.description})` : ""} ${money(num(line.amount))}`).join("، ")}` : ""].filter(Boolean).join(" — "),
      rows: [...rowsOf(doc.produced, "منتَج", finished), ...rowsOf(doc.raw, "خام", raw)],
    })
  }

  // ───── شريط الأدوات الموحّد: التنقل بين سندات القائمة، جديد، نسخ ─────
  const guarded = async (action: () => void) => {
    if (dirty && !(await confirmYesNo(tr("توجد تغييرات غير محفوظة على سند الانتاج. هل تريد المتابعة دون حفظ؟")))) return
    action()
  }
  // التنقل من الخادم بترتيب المعرّف (كباقي السندات) — لا يعتمد على القائمة المصفّاة في الشاشة
  const navigate = async (direction: "first" | "previous" | "next" | "last") => {
    try {
      const response = await fetch(`/api/production-vouchers?navigate=${direction}&current_id=${form.id || 0}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر التنقل")))
      const data = await response.json()
      if (!data.id || data.id === form.id) return
      await guarded(() => void openRow(Number(data.id)))
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر التنقل"))
    }
  }
  // نسخ: سند جديد غير معتمد بنفس المستودعات والأصناف والكميات والأسعار (بتاريخ اليوم)
  const cloneCurrent = () => {
    const keys = new Map(form.produced.map((line) => [line.key, keyOf()]))
    const strip = (line: Line): Line => ({ ...line, id: undefined, transferred: 0 })
    begin({
      ...form, id: null, code: "", status: 1, vch_date: today(), order_id: null, order_code: "",
      produced: form.produced.map((line) => ({ ...strip(line), key: keys.get(line.key)! })),
      raw: form.raw.map((line) => ({ ...strip(line), key: keyOf(), source: line.source ? keys.get(line.source) ?? null : null })),
      costs: form.costs.map((line) => ({ ...line, key: keyOf(), source: line.source ? keys.get(line.source) ?? null : null })),
    }, null)
  }

  const remove = async () => {
    if (!form.id || !(await confirmYesNo(tr("حذف سند الانتاج {0}؟", form.code)))) return
    setBusy(true)
    try {
      const response = await fetch(`/api/production-vouchers?id=${form.id}`, { method: "DELETE" })
      if (!response.ok) throw new Error(await readError(response, tr("تعذر حذف سند الانتاج")))
      initialRef.current = JSON.stringify(form)
      setOpen(false); void loadList()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر حذف سند الانتاج"))
    } finally { setBusy(false) }
  }

  const warehouseName = (id: string) => warehouses.find((w) => String(w.id) === id)?.name || ""
  const showExpiry = form.produced.some((line) => line.has_expiry || line.expiry_date)
  const showBatch = form.produced.some((line) => line.has_batch || line.batch_no)
  const listStats = [
    { label: tr("عدد السندات"), value: rows.length },
    { label: tr("المعتمدة"), value: rows.filter((row) => Number(row.status) === 2).length },
    { label: tr("قيمة المواد المنتجة"), value: money(rows.reduce((sum, row) => sum + num(row.produced_value), 0)) },
    { label: tr("قيمة المواد الخام"), value: money(rows.reduce((sum, row) => sum + num(row.raw_value), 0)) },
  ]

  const grid = (target: "produced" | "raw") => {
    const lines = target === "produced" ? producedView : form.raw
    const update = target === "produced" ? setProduced : setRaw
    return (
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className={`flex items-center justify-between gap-2 border-b px-4 py-3 ${target === "produced" ? "bg-emerald-50/70" : "bg-amber-50/70"}`}>
          <h3 className="flex items-center gap-2 font-bold text-slate-800">
            {target === "produced" ? <PackagePlus className="h-5 w-5 text-emerald-600" /> : <Factory className="h-5 w-5 text-amber-600" />}
            {target === "produced" ? tr("المواد المنتجة") : tr("المواد الخام")}
            <span className="rounded-full bg-white px-2 py-0.5 text-xs text-slate-500 ring-1 ring-slate-200">{lines.length}</span>
            <span className="text-xs font-normal text-slate-500">— {warehouseName(target === "produced" ? form.finished_store_id : form.raw_store_id) || tr("اختر المستودع")}</span>
          </h3>
          <div className="flex items-center gap-3">
            {target === "produced" && form.status === 2 && (
              <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={busy} onClick={() => setTransferOpen(true)}>
                <ArrowLeftRight className="h-3.5 w-3.5 text-sky-600" />{tr("نقل الى مستودع")}
              </Button>
            )}
            {target === "produced" && (form.status === 2 || form.status === 4) && (
              <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={busy} onClick={() => void act("unpost", {}, tr("إلغاء ترحيل سند الانتاج؟ سيُلغى سند الإدخال وسند الإخراج المرتبطان ويعود السند غير معتمد."))}>
                <Undo2 className="h-3.5 w-3.5 text-amber-600" />{tr("إلغاء الترحيل")}
              </Button>
            )}
            <span className="text-sm">{tr("الإجمالي: ")}<b dir="ltr" className="font-mono">{money(target === "produced" ? totals.produced : totals.raw)}</b></span>
            {!locked && <Button size="sm" variant="outline" className="gap-1" onClick={() => { setSearchRow(lines.length); setSearch(target) }}><Plus className="h-4 w-4" />{tr("إضافة صنف")}</Button>}
          </div>
        </div>
        <ProductionGrid
          gridKey={`${target}-${form.id ?? "new"}-${form.status}`}
          lines={lines}
          locked={locked}
          produced={target === "produced"}
          showExpiry={target === "produced" && showExpiry}
          showBatch={target === "produced" && showBatch}
          priceReadOnly={target === "produced" && form.auto_cost}
          onCode={(row, code) => lookupCode(target, row, code)}
          onSearch={(row) => { setSearchRow(row); setSearch(target) }}
          onPatch={(key, patch) => update(key, patch)}
          onRemove={(row) => { const line = lines[row]; if (!line) return; if (target === "produced") void removeProduced(line); else setForm((value) => ({ ...value, raw: value.raw.filter((item) => item.key !== line.key) })) }}
        />
        {!locked && <p className="border-t bg-slate-50 px-4 py-1.5 text-[11px] text-slate-500">{tr("اكتب رقم الصنف ثم Enter — F10 بحث الأصناف، F7 حذف السطر")}{target === "produced" ? tr("، مكونات التصنيع تُضاف للمواد الخام تلقائياً") : ""}</p>}
      </section>
    )
  }

  return (
    <div className="space-y-5 p-4" dir={appDir()}>
      <VoucherListHero icon={Factory} title={tr("سند انتاج بضاعة")} subtitle={tr("المواد المنتجة تدخل مستودع المواد الجاهزة والمواد الخام تُصرف من مستودع المواد الخام")} addLabel={tr("سند انتاج جديد")} onNew={openNew} addDisabled={busy}
        actions={<>
          <Button type="button" onClick={() => setQuickOpen(true)} className="gap-1.5 bg-amber-500 text-white hover:bg-amber-600"><Zap className="h-4 w-4" />{tr("انتاج سريع")}</Button>
          <Button type="button" variant="outline" onClick={() => setCentersOpen(true)} className="gap-1.5 bg-white/90 text-slate-700"><Settings2 className="h-4 w-4" />{tr("مراكز العمل")}</Button>
        </>} />
      <VoucherStats stats={listStats} />

      <section className="grid gap-3 rounded-2xl border bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
        <div className="space-y-1"><Label>{tr("من تاريخ")}</Label><Input type="date" dir="ltr" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} onKeyDown={searchOnEnter(() => void loadList())} /></div>
        <div className="space-y-1"><Label>{tr("إلى تاريخ")}</Label><Input type="date" dir="ltr" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} onKeyDown={searchOnEnter(() => void loadList())} /></div>
        <div className="space-y-1">
          <Label>{tr("حالة السند")}</Label>
          <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}>
            <option value="0">{tr("الكل")}</option><option value="1">{tr("غير معتمد")}</option><option value="2">{tr("معتمد")}</option>
          </select>
        </div>
        <div className="space-y-1"><Label>{tr("بحث")}</Label><Input placeholder={tr("رقم السند، الصنف، الملاحظات")} value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} onKeyDown={searchOnEnter(() => void loadList())} /></div>
        <div className="flex items-end"><VoucherSearchButton onClick={() => void loadList()} loading={loading} className="w-full" /></div>
      </section>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

      <VoucherListTable
        loading={loading}
        rows={rows.map((row) => ({ ...row, display_date: String(row.vch_date || "").slice(0, 10), display_amount: money(num(row.produced_value)), display_raw: money(num(row.raw_value)) }))}
        columns={[
          { header: tr("رقم السند"), name: "code", width: 130 },
          { header: tr("التاريخ"), name: "display_date", width: 110 },
          { header: tr("المواد المنتجة"), name: "produced_names", width: "*" },
          { header: tr("مستودع المواد الجاهزة"), name: "finished_store_name", width: 160 },
          { header: tr("مستودع المواد الخام"), name: "raw_store_name", width: 160 },
          { header: tr("قيمة المنتَج"), name: "display_amount", width: 120 },
          { header: tr("قيمة الخام"), name: "display_raw", width: 120 },
        ]}
        onOpen={(row: any) => void openRow(Number(row.id))}
      />

      <Dialog open={open} onOpenChange={(value) => { if (!value) void close() }}>
        <DialogContent
          dir={appDir()}
          className="txn-labels flex max-h-[calc(100%-1.5rem)] w-[calc(100vw-1.5rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0"
          // نافذة بحث الأصناف/النقل تُفتح خارج هذه النافذة: التركيز أو النقر فيها يُعدّ "خارجها" فكانت تُغلق السند
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => { if (search !== null || transferOpen || busy) event.preventDefault() }}
        >
          <UniversalToolbar
            currentRecord={nav.index}
            totalRecords={nav.total}
            onNew={() => void guarded(() => { setNotice(""); begin(newForm(), null) })}
            onSave={() => { if (form.status === 1 && !busy) setPostOpen(true) }}
            onDelete={() => void remove()}
            onClone={() => void guarded(() => cloneCurrent())}
            onFirst={() => void navigate("first")}
            onPrevious={() => void navigate("previous")}
            onNext={() => void navigate("next")}
            onLast={() => void navigate("last")}
            isSaving={busy}
            canSave={form.status === 1}
            canDelete={Boolean(form.id) && form.status === 1}
            canClone={form.produced.length > 0}
            canPrint={Boolean(form.id) && form.status !== 3}
            onPrint={() => handlePrint()}
            isFirstRecord={form.id ? nav.index <= 1 : nav.total === 0}
            isLastRecord={form.id ? nav.index >= nav.total : nav.total === 0}
            isNewRecord={!form.id}
          />
          <DialogHeader className="border-b bg-gradient-to-l from-emerald-700 to-teal-600 px-5 py-4 text-start text-white">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-lg">
              <Factory className="h-5 w-5" />{tr("سند انتاج بضاعة")}
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 font-mono text-sm">{form.code || tr("جديد")}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_TONE[form.status] || "bg-white/20"}`}>{STATUS_LABEL[form.status] || ""}</span>
              {form.order_code && <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs">{tr("أمر الانتاج")} <b className="font-mono">{form.order_code}</b></span>}
            </DialogTitle>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {formError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">{formError}</p>}
            {notice && !formError && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">{notice}</p>}
            <div className="voucher-header-fields grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="production-code">{tr("رقم السند *")}</Label>
                <div className="flex min-w-0 items-center gap-1.5">
                  <Input id="production-code" dir="ltr" maxLength={10} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) })} onBlur={() => void handleCodeBlur()} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void handleCodeBlur() } }} />
                  <CodeSearchButton onClick={() => setCodeSearchOpen(true)} />
                </div>
              </div>
              <div className="space-y-1"><Label>{tr("التاريخ")}</Label><Input type="date" dir="ltr" disabled={locked} value={form.vch_date} onChange={(event) => setForm({ ...form, vch_date: event.target.value })} /></div>
              <TransactionBranchField family="production" action={form.id ? "update" : "create"} value={form.branch_id} disabled={locked}
                onChange={(id) => {
                  if (id === form.branch_id) return
                  // سند جديد: تغيير الفرع يعيد توليد رقم السند برمز الفرع الجديد
                  if (form.branch_id == null) autoPatch({ branch_id: id, code: form.id ? form.code : "" })
                  else setForm((value) => ({ ...value, branch_id: id, code: value.id ? value.code : "" }))
                }} />
              <div className="space-y-1">
                <Label>{tr("مستودع المواد الجاهزة")}</Label>
                <select disabled={locked} className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.finished_store_id} onChange={(event) => setForm({ ...form, finished_store_id: event.target.value })}>
                  <option value="">{tr("— اختر —")}</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <Label>{tr("مستودع المواد الخام")}</Label>
                <select disabled={locked} className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.raw_store_id} onChange={(event) => setForm({ ...form, raw_store_id: event.target.value })}>
                  <option value="">{tr("— اختر —")}</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              <div className="space-y-1"><Label>{tr("ملاحظات")}</Label><Input disabled={locked} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></div>
            </div>

            {grid("produced")}
            {grid("raw")}

            <ShopFloorPanel
              form={form}
              locked={locked}
              centers={workCenters}
              employees={employees}
              onChange={patchShop}
            />

            <CostsPanel
              form={form}
              locked={locked}
              costing={costing}
              producedValue={totals.produced}
              onAutoCost={(value) => setForm((current) => ({ ...current, auto_cost: value }))}
              onCosts={(costs) => setForm((current) => ({ ...current, costs }))}
              onShare={(key, share) => setForm((current) => ({ ...current, produced: current.produced.map((line) => (line.key === key ? { ...line, cost_share: share } : line)) }))}
            />

            {current && (current.in_vch_code || current.out_vch_code || current.transfers?.length > 0) && (
              <div className="space-y-2 rounded-2xl border p-4 text-sm">
                <p className="font-bold text-slate-700">{tr("السندات المرتبطة")}</p>
                <div className="flex flex-wrap gap-2">
                  {current.out_vch_code && <Button size="sm" variant="outline" className="gap-1" onClick={() => openVoucher(current.out_voucher_id, 9)}><ExternalLink className="h-3.5 w-3.5" />{tr("سند اخراج الخام ")}{current.out_vch_code}</Button>}
                  {current.in_vch_code && <Button size="sm" variant="outline" className="gap-1" onClick={() => openVoucher(current.in_voucher_id, 8)}><ExternalLink className="h-3.5 w-3.5" />{tr("سند ادخال المنتَج ")}{current.in_vch_code}</Button>}
                </div>
                {current.transfers?.length > 0 && (
                  <table className="mt-2 w-full text-xs">
                    <thead className="text-slate-500"><tr><th className="p-1 text-start">{tr("الإرسالية")}</th><th className="p-1 text-start">{tr("إلى مستودع")}</th><th className="p-1 text-start">{tr("الكمية")}</th><th className="p-1 text-start">{tr("الحالة")}</th><th /></tr></thead>
                    <tbody>
                      {current.transfers.map((transfer: any) => (
                        <tr key={transfer.id} className="border-t">
                          <td className="p-1"><button type="button" className="font-mono text-emerald-700 underline" onClick={() => openVoucher(transfer.voucher_id, 10)}>{transfer.vch_code || "—"}</button></td>
                          <td className="p-1">{transfer.to_store_name}</td>
                          <td className="p-1 font-mono">{qty(transfer.quantity)}</td>
                          <td className="p-1">{transfer.status === 1 ? tr("فعّال") : transfer.status === 3 ? tr("ملغى") : tr("قيد الإلغاء")}</td>
                          <td className="p-1 text-end">{transfer.status !== 3 && <Button size="sm" variant="ghost" className="h-7 text-rose-600" disabled={busy} onClick={() => void act("cancel_transfer", { transfer_id: transfer.id }, tr("إلغاء النقل {0}؟ ستُلغى الإرسالية الداخلية.", transfer.vch_code || ""))}>{tr("إلغاء النقل")}</Button>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>

        </DialogContent>
      </Dialog>

      <ProductSearchPopup
        visible={search !== null}
        onClose={() => setSearch(null)}
        onSelect={(products) => {
          const target = search || "produced"
          setSearch(null)
          // نافذة البحث قد تُبلغ نفس الاختيار مرتين (Enter + نقر مزدوج) — يُتجاهل التكرار خلال ثانية ونصف
          const pickKey = `${target}:${searchRow ?? "end"}:${products.map((p: any) => p?.id || p?.product_id).join(",")}`
          if (lastPickRef.current.key === pickKey && Date.now() - lastPickRef.current.at < 1500) return
          lastPickRef.current = { key: pickKey, at: Date.now() }
          void addProducts(products, target, searchRow)
        }}
        priceCategoryId={1}
        ShowSelect
        searchText=""
        productTypes={[1]}
        selectBaseProduct
        title={search === "raw" ? tr("اختيار مادة خام") : tr("اختيار صنف منتَج")}
      />

      <StockVoucherPrintLayout data={printData} voucherTypeId={8} />

      {centersOpen && <WorkCentersDialog centers={workCenters} onClose={() => setCentersOpen(false)} onSaved={(rows) => { setWorkCenters(rows); setCentersOpen(false) }} />}
      {quickOpen && (
        <QuickProductionDialog
          branchId={activeBranchId ?? null}
          warehouses={warehouses}
          defaults={defaults}
          onClose={() => setQuickOpen(false)}
          onDone={() => void loadList()}
          onOpenVoucher={(id) => { setQuickOpen(false); void openRow(id) }}
        />
      )}

      <PostVoucherDialog visible={postOpen} isSaving={busy} onSelect={handlePostAction} onCancel={() => setPostOpen(false)} />

      {codeSearchOpen && (
        <ProductionCodeSearch
          branchId={form.branch_id || activeBranchId || null}
          onClose={() => setCodeSearchOpen(false)}
          onPick={(id) => { setCodeSearchOpen(false); if (id !== form.id) void guarded(() => void openRow(id)) }}
        />
      )}

      {transferOpen && current && (
        <TransferDialog
          production={current}
          warehouses={warehouses.filter((w) => w.id !== Number(current.finished_store_id))}
          busy={busy}
          onClose={() => setTransferOpen(false)}
          onSubmit={async (body) => { const ok = await act("transfer", body); if (ok) setTransferOpen(false) }}
        />
      )}
    </div>
  )
}

/**
 * التكاليف الإضافية وكلفة الانتاج (2026-11-24): أجور/تشغيل/تغليف/أخرى + ملخص (خام + إضافية = كلفة الانتاج) وكلفة وحدة
 * كل منتَج مع نسبة توزيع الكلفة عند أكثر من منتَج. «احتساب الكلفة تلقائياً» يجعل كلفة المنتَج محسوبة (الخام بمتوسط كلفته).
 */
/** العمال ومركز العمل: أجور العمال (ساعات × أجر الساعة) وكلفة تشغيل المركز (ساعات × كلفة الساعة) ⇐ تكاليف إضافية تلقائية */
function ShopFloorPanel({ form, locked, centers, employees, onChange }: {
  form: Form; locked: boolean; centers: WorkCenter[]; employees: Employee[]; onChange: (patch: Partial<Form>) => void
}) {
  const setWorker = (key: string, patch: Partial<Worker>) => onChange({ workers: form.workers.map((worker) => (worker.key === key ? { ...worker, ...patch } : worker)) })
  const activeCenters = centers.filter((center) => center.active || String(center.id) === form.work_center_id)
  const laborTotal = form.workers.reduce((sum, worker) => sum + num(worker.hours) * num(worker.hourly_rate), 0)
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-violet-50/70 px-4 py-3">
        <h3 className="flex items-center gap-2 font-bold text-slate-800"><Users className="h-5 w-5 text-violet-600" />{tr("العمال ومركز العمل")}</h3>
        {!locked && <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => onChange({ workers: [...form.workers, { key: keyOf(), employee_id: null, worker_name: "", hours: "", hourly_rate: "" }] })}><Plus className="h-3.5 w-3.5" />{tr("إضافة عامل")}</Button>}
      </div>
      <div className="grid gap-4 p-4 lg:grid-cols-[1fr_1.6fr]">
        <div className="grid grid-cols-2 gap-2">
          <div className="col-span-2 space-y-1 sm:col-span-1 lg:col-span-2">
            <Label className="text-xs">{tr("مركز العمل / خط الانتاج")}</Label>
            <select disabled={locked} className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={form.work_center_id} onChange={(event) => onChange({ work_center_id: event.target.value })}>
              <option value="">{tr("— بدون —")}</option>
              {activeCenters.map((center) => <option key={center.id} value={center.id}>{center.name}{center.hourly_rate ? ` (${money(center.hourly_rate)} / ${tr("ساعة")})` : ""}</option>)}
            </select>
          </div>
          <div className="col-span-2 space-y-1 sm:col-span-1 lg:col-span-2">
            <Label className="text-xs">{tr("ساعات التشغيل")}</Label>
            <Input disabled={locked || !form.work_center_id} type="number" min={0} step="any" dir="ltr" className="h-9 font-mono" value={form.machine_hours} onChange={(event) => onChange({ machine_hours: event.target.value })} />
          </div>
        </div>
        <div className="min-w-0 space-y-1.5">
          {form.workers.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-center text-xs text-slate-500">{tr("أضف العمال وساعات عملهم — تُحسب أجورهم تلقائياً ضمن كلفة الانتاج")}</p>
          ) : form.workers.map((worker) => (
            <div key={worker.key} className="grid grid-cols-[minmax(0,1fr)_80px_90px_auto] items-center gap-1.5">
              {!employees.length ? <Input disabled={locked} className="h-9 min-w-0" placeholder={tr("اسم العامل")} value={worker.worker_name} onChange={(event) => setWorker(worker.key, { worker_name: event.target.value })} /> :
              <select disabled={locked} className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm" value={worker.employee_id ?? ""}
                onChange={(event) => {
                  const employee = employees.find((row) => row.id === Number(event.target.value))
                  setWorker(worker.key, { employee_id: employee?.id ?? null, worker_name: employee?.name || "", hourly_rate: employee && !num(worker.hourly_rate) ? String(employee.hourly_rate || "") : worker.hourly_rate })
                }}>
                <option value="">{worker.worker_name && !worker.employee_id ? worker.worker_name : tr("— اختر الموظف —")}</option>
                {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
              </select>}
              <Input disabled={locked} type="number" min={0} step="any" dir="ltr" className="h-9 font-mono" placeholder={tr("ساعات")} value={worker.hours} onChange={(event) => setWorker(worker.key, { hours: event.target.value })} />
              <Input disabled={locked} type="number" min={0} step="any" dir="ltr" className="h-9 font-mono" placeholder={tr("أجر الساعة")} value={worker.hourly_rate} onChange={(event) => setWorker(worker.key, { hourly_rate: event.target.value })} />
              {!locked ? <Button type="button" size="sm" variant="ghost" className="h-9 px-2 text-rose-600" onClick={() => onChange({ workers: form.workers.filter((row) => row.key !== worker.key) })} aria-label={tr("حذف")}><Trash2 className="h-4 w-4" /></Button> : <span />}
            </div>
          ))}
          {laborTotal > 0 && <p className="text-end text-xs text-slate-500">{tr("أجور العمال")}: <b dir="ltr" className="font-mono">{money(laborTotal)}</b></p>}
          {!employees.length && form.workers.length > 0 && <p className="text-[11px] text-slate-400">{tr("لا يوجد موظفون معرّفون في الموارد البشرية — اكتب اسم العامل وأجر ساعته")}</p>}
        </div>
      </div>
    </section>
  )
}

function CostsPanel({ form, locked, costing, producedValue, onAutoCost, onCosts, onShare }: {
  form: Form; locked: boolean; costing: { rawTotal: number; extra: number; total: number; unit: Map<string, number> }; producedValue: number
  onAutoCost: (value: boolean) => void; onCosts: (costs: CostLine[]) => void; onShare: (key: string, share: string) => void
}) {
  const patch = (key: string, value: Partial<CostLine>) => onCosts(form.costs.map((line) => (line.key === key ? { ...line, ...value, edited: value.amount !== undefined ? true : line.edited } : line)))
  const difference = producedValue - costing.total
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-sky-50/70 px-4 py-3">
        <h3 className="font-bold text-slate-800">{tr("كلفة الانتاج")}</h3>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-emerald-600" disabled={locked} checked={form.auto_cost} onChange={(event) => onAutoCost(event.target.checked)} />
          {tr("احتساب كلفة المنتَج تلقائياً")}
        </label>
      </div>
      <div className="grid gap-4 p-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="min-w-0 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-700">{tr("التكاليف الإضافية")}</p>
            {!locked && <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => onCosts([...form.costs, { key: keyOf(), cost_type: "labor", description: "", amount: "", edited: true }])}><Plus className="h-3.5 w-3.5" />{tr("إضافة تكلفة")}</Button>}
          </div>
          {form.costs.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-center text-xs text-slate-500">{tr("لا توجد تكاليف إضافية — أضف أجور العمال ومصاريف التشغيل والتغليف لتدخل في كلفة المنتَج")}</p>
          ) : (
            <div className="space-y-1.5">
              {form.costs.map((line) => (
                <div key={line.key} className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)_100px_auto] items-center gap-1.5">
                  <select disabled={locked} className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm" value={line.cost_type} onChange={(event) => patch(line.key, { cost_type: event.target.value })}>
                    {Object.entries(COST_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <Input disabled={locked} className="h-9 min-w-0" placeholder={tr("البيان")} value={line.description} onChange={(event) => patch(line.key, { description: event.target.value })} />
                  <Input disabled={locked} className="h-9 font-mono" type="number" min={0} step="any" dir="ltr" value={line.amount} onChange={(event) => patch(line.key, { amount: event.target.value })} />
                  {!locked ? <Button type="button" size="sm" variant="ghost" className="h-9 px-2 text-rose-600" onClick={() => onCosts(form.costs.filter((row) => row.key !== line.key))} aria-label={tr("حذف")}>✕</Button> : <span />}
                </div>
              ))}
            </div>
          )}
          {form.produced.length > 1 && (
            <div className="mt-3 rounded-lg border">
              <p className="border-b bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-600">{tr("توزيع الكلفة على المواد المنتجة (فارغ = حسب الكمية)")}</p>
              {form.produced.map((line) => (
                <div key={line.key} className="flex items-center gap-2 border-t px-3 py-1.5 text-sm first:border-t-0">
                  <span className="min-w-0 flex-1 truncate">{line.product_name}</span>
                  <Input disabled={locked || !form.auto_cost} className="h-8 w-20 font-mono" type="number" min={0} step="any" dir="ltr" placeholder="%" value={line.cost_share || ""} onChange={(event) => onShare(line.key, event.target.value)} />
                  <span className="w-32 text-end font-mono text-xs text-slate-500" dir="ltr">{money(costing.unit.get(line.key) ?? 0)} / {line.unit_name || tr("وحدة")}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-sm">
          <div className="flex justify-between gap-2"><span>{tr("كلفة المواد الخام")}</span><b dir="ltr" className="font-mono">{money(costing.rawTotal)}</b></div>
          <div className="flex justify-between gap-2"><span>{tr("التكاليف الإضافية")}</span><b dir="ltr" className="font-mono">{money(costing.extra)}</b></div>
          <div className="flex justify-between gap-2 border-t pt-2 text-base"><span className="font-semibold">{tr("إجمالي كلفة الانتاج")}</span><b dir="ltr" className="font-mono text-emerald-700">{money(costing.total)}</b></div>
          {form.produced.length === 1 && <div className="flex justify-between gap-2 text-xs text-slate-500"><span>{tr("كلفة الوحدة المنتجة")}</span><b dir="ltr" className="font-mono">{money(costing.unit.get(form.produced[0].key) ?? 0)}</b></div>}
          {!form.auto_cost && Math.abs(difference) > 0.005 && (
            <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-800">{tr("قيمة المواد المنتجة المُدخلة تختلف عن كلفة الانتاج بمقدار")} <b dir="ltr">{money(difference)}</b></p>
          )}
          {form.auto_cost && <p className="text-[11px] text-slate-500">{tr("كلفة الخام = متوسط الكلفة بتاريخ السند، وتُعاد عند الحفظ")}</p>}
        </div>
      </div>
    </section>
  )
}

/** نقل الى مستودع: ارسالية داخلية من مستودع المواد الجاهزة لكميات (جزئية) من المواد المنتجة. */
function TransferDialog({ production, warehouses, busy, onClose, onSubmit }: {
  production: Production; warehouses: Option[]; busy: boolean; onClose: () => void
  onSubmit: (body: { to_store_id: number; vch_date: string; note: string; lines: { production_item_id: number; quantity: number }[] }) => Promise<void>
}) {
  const lines = (production.produced || []).map((line: any) => ({ ...line, remaining: Math.max(0, Math.round((Number(line.quantity) - Number(line.transferred || 0)) * 1e6) / 1e6) }))
  const [store, setStore] = useState("")
  const [date, setDate] = useState(today())
  const [note, setNote] = useState("")
  const [quantities, setQuantities] = useState<Record<number, string>>(() => Object.fromEntries(lines.map((line: any) => [line.id, String(line.remaining)])))
  const [error, setError] = useState("")
  const submit = () => {
    const chosen = lines.map((line: any) => ({ production_item_id: Number(line.id), quantity: num(quantities[line.id]), remaining: line.remaining, name: line.product_name })).filter((line: any) => line.quantity > 0)
    if (!store) { setError(tr("اختر المستودع المستلم")); return }
    if (!chosen.length) { setError(tr("أدخل كمية لصنف واحد على الأقل")); return }
    const over = chosen.find((line: any) => line.quantity > line.remaining + 0.000001)
    if (over) { setError(tr("{0}: الكمية أكبر من المتبقي ({1})", over.name, qty(over.remaining))); return }
    setError("")
    void onSubmit({ to_store_id: Number(store), vch_date: date, note, lines: chosen.map(({ production_item_id, quantity }: any) => ({ production_item_id, quantity })) })
  }
  return (
    <Dialog open onOpenChange={(value) => { if (!value && !busy) onClose() }}>
      <DialogContent dir={appDir()} className="txn-labels max-h-[calc(100%-1.5rem)] w-[calc(100vw-1.5rem)] max-w-2xl overflow-y-auto" onPointerDownOutside={(event) => event.preventDefault()}>
        <DialogHeader className="text-start"><DialogTitle className="flex items-center gap-2"><ArrowLeftRight className="h-5 w-5 text-sky-600" />{tr("نقل الى مستودع — ")}{production.code}</DialogTitle></DialogHeader>
        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-sm font-semibold text-rose-700">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1"><Label>{tr("من مستودع")}</Label><Input disabled value={production.finished_store_name || ""} /></div>
          <div className="space-y-1">
            <Label>{tr("إلى مستودع")}</Label>
            <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={store} onChange={(event) => setStore(event.target.value)} autoFocus>
              <option value="">{tr("— اختر —")}</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="space-y-1"><Label>{tr("تاريخ الإرسالية")}</Label><Input type="date" dir="ltr" value={date} onChange={(event) => setDate(event.target.value)} /></div>
        </div>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-2 text-start">{tr("الصنف")}</th><th className="p-2 text-start">{tr("المنتَج")}</th><th className="p-2 text-start">{tr("المنقول")}</th><th className="p-2 text-start">{tr("المتبقي")}</th><th className="w-32 p-2 text-start">{tr("كمية النقل")}</th></tr></thead>
            <tbody>
              {lines.map((line: any) => (
                <tr key={line.id} className="border-t">
                  <td className="p-2 font-medium">{line.product_name}</td>
                  <td className="p-2 font-mono">{qty(line.quantity)}</td>
                  <td className="p-2 font-mono">{qty(line.transferred || 0)}</td>
                  <td className="p-2 font-mono font-bold">{qty(line.remaining)}</td>
                  <td className="p-2"><Input type="number" min={0} max={line.remaining} step="any" dir="ltr" className="h-8" disabled={line.remaining <= 0} value={quantities[line.id] ?? ""} onChange={(event) => setQuantities({ ...quantities, [line.id]: event.target.value })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-1"><Label>{tr("ملاحظات")}</Label><Input value={note} onChange={(event) => setNote(event.target.value)} /></div>
        <DialogFooter className="gap-2">
          <Button disabled={busy} onClick={submit} className="gap-1 bg-sky-700 hover:bg-sky-800">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowLeftRight className="h-4 w-4" />}{tr("إنشاء ارسالية داخلية")}</Button>
          <Button variant="outline" disabled={busy} onClick={onClose}>{tr("إلغاء")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** بحث سندات الانتاج (زر البحث بجانب رقم السند): بالرقم أو الصنف أو الملاحظات — Enter/نقر مزدوج يفتح السند. */
function ProductionCodeSearch({ branchId, onClose, onPick }: { branchId: number | null; onClose: () => void; onPick: (id: number) => void }) {
  const [q, setQ] = useState("")
  const [rows, setRows] = useState<Production[]>([])
  const [loading, setLoading] = useState(false)
  const run = useCallback(async (text: string) => {
    setLoading(true)
    try {
      const query = new URLSearchParams({ q: text.trim() })
      if (branchId) query.set("branch_id", String(branchId))
      const response = await fetch(`/api/production-vouchers?${query}`, { cache: "no-store" })
      setRows(response.ok ? await response.json() : [])
    } finally { setLoading(false) }
  }, [branchId])
  useEffect(() => { void run("") }, [run])
  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent data-search-popup="" dir={appDir()} className="max-h-[calc(100%-1.5rem)] w-[calc(100vw-1.5rem)] max-w-3xl overflow-hidden" onPointerDownOutside={(event) => event.preventDefault()}>
        <DialogHeader className="text-start"><DialogTitle>{tr("بحث سندات الانتاج")}</DialogTitle></DialogHeader>
        <div className="flex gap-2">
          <Input autoFocus value={q} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void run(q) } }} placeholder={tr("رقم السند، الصنف، الملاحظات")} />
          <Button onClick={() => void run(q)} disabled={loading} className="gap-1">{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{tr("بحث")}</Button>
        </div>
        <div className="max-h-[55vh] overflow-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500"><tr><th className="p-2 text-start">{tr("رقم السند")}</th><th className="p-2 text-start">{tr("التاريخ")}</th><th className="p-2 text-start">{tr("المواد المنتجة")}</th><th className="p-2 text-start">{tr("الحالة")}</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} tabIndex={0} className="cursor-pointer border-t hover:bg-emerald-50 focus:bg-emerald-50 focus:outline-none"
                  onDoubleClick={() => onPick(Number(row.id))} onKeyDown={(event) => { if (event.key === "Enter") onPick(Number(row.id)) }}>
                  <td className="p-2 font-mono font-bold text-emerald-700">{row.code}</td>
                  <td className="p-2">{String(row.vch_date || "").slice(0, 10)}</td>
                  <td className="max-w-[320px] truncate p-2">{row.produced_names || "—"}</td>
                  <td className="p-2"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_TONE[Number(row.status)] || ""}`}>{STATUS_LABEL[Number(row.status)] || ""}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && !rows.length && <p className="p-6 text-center text-muted-foreground">{tr("لا توجد سندات")}</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
