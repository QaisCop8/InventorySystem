"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, Boxes, Check, Plus, RefreshCw, Save, Send, Trash2, Truck, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import {
  Badge, errorText, Field, fmtDateTime, HOS_MID_DIALOG_CLASS, hosDelete, hosGet, hosPost, HosTabs, INPUT_CLASS, matches, MiniTable, Notice, ReasonDialog, type Row,
  SELECT_CLASS, useHosSetup,
} from "@/components/hospitals/hos-shared"

// مستودعات الأقسام: النواقص تحت الحد الأدنى (الصيدلية صباحاً ← ارسالية داخلية)، الطلبات بين الأقسام، قوالب الحد الأدنى والأعلى.
// المنطق: lib/hospital-ward-stock.ts

const REQUEST_STATUS: Record<string, string> = { requested: "بانتظار الإرسال", sent: "أُرسل", rejected: "مرفوض", cancelled: "ملغى" }
const STATUS_TONE: Record<string, string> = { requested: "bg-amber-100 text-amber-800", sent: "bg-emerald-100 text-emerald-800", rejected: "bg-rose-100 text-rose-800", cancelled: "bg-slate-200 text-slate-700" }
const qty = (v: unknown) => { const n = Number(v) || 0; return Number.isInteger(n) ? String(n) : n.toFixed(2) }
const NUM_INPUT = cn(INPUT_CLASS, "h-8 w-24 text-center")

type Tab = "shortages" | "requests" | "templates"

export function HosWardStock() {
  const [tab, setTab] = useState<Tab>("shortages")
  const [counts, setCounts] = useState<{ items: number; pending: number }>({ items: 0, pending: 0 })
  const refreshCounts = useCallback(() => { hosGet<Row>("view=ward-alerts").then((r) => setCounts({ items: Number(r.items) || 0, pending: Number(r.pending) || 0 })).catch(() => undefined) }, [])
  useEffect(() => { refreshCounts() }, [refreshCounts])
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Boxes className="h-5 w-5 text-teal-600" /><b>{tr("مستودعات الأقسام")}</b>
        <HosTabs value={tab} onChange={setTab} tabs={[
          { key: "shortages", label: tr("النواقص تحت الحد الأدنى"), count: counts.items },
          { key: "requests", label: tr("الطلبات بين الأقسام"), count: counts.pending },
          { key: "templates", label: tr("قوالب الحد الأدنى والأعلى") },
        ]} />
      </div>
      {tab === "shortages" && <Shortages onChanged={refreshCounts} />}
      {tab === "requests" && <Requests onChanged={refreshCounts} />}
      {tab === "templates" && <Templates />}
    </div>
  )
}

// ------------------------------------------------------------------ النواقص
function Shortages({ onChanged }: { onChanged: () => void }) {
  const [data, setData] = useState<{ pharmacy_warehouse_id: number | null; departments: Row[] } | null>(null)
  const { setup } = useHosSetup()
  const [picked, setPicked] = useState<Record<string, { on: boolean; qty: string }>>({})
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [section, setSection] = useState("")
  // الكمية المقترحة: تكمل الرصيد إلى الحد الأدنى أو إلى الحد الأعلى (يُحفظ اختيار المستخدم)
  const [mode, setMode] = useState<"min" | "max">(() => (typeof window !== "undefined" && window.localStorage.getItem("hos_refill_mode") === "min" ? "min" : "max"))
  const suggest = (i: Row, m: "min" | "max") => Math.max(0, (m === "min" ? Number(i.min_qty) : Number(i.max_qty)) - Number(i.balance))
  const fill = (res: { departments: Row[] }, m: "min" | "max") => {
    const next: Record<string, { on: boolean; qty: string }> = {}
    for (const d of res.departments) for (const i of d.items) next[`${d.id}:${i.product_id}`] = { on: true, qty: qty(suggest(i, m)) }
    setPicked(next)
  }
  const load = useCallback(async () => {
    try {
      const res = await hosGet<{ pharmacy_warehouse_id: number | null; departments: Row[] }>("view=ward-shortages")
      setData(res); setError(""); fill(res, mode)
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل النواقص"))) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [load])
  const changeMode = (m: "min" | "max") => { setMode(m); window.localStorage.setItem("hos_refill_mode", m); if (data) fill(data, m) }
  const shownDepartments = (data?.departments || []).filter((d) => !section || String(d.id) === section)
  const send = async (d: Row) => {
    const lines = d.items.map((i: Row) => ({ product_id: i.product_id, quantity: Number(picked[`${d.id}:${i.product_id}`]?.qty) || 0, on: picked[`${d.id}:${i.product_id}`]?.on }))
      .filter((l: Row) => l.on && l.quantity > 0)
    if (!lines.length) { setError(tr("اختر صنفاً واحداً على الأقل بكمية")); return }
    setBusy(Number(d.id)); setError(""); setNotice("")
    try {
      const res = await hosPost<Row>({ action: "ward_refill", department_id: d.id, lines })
      setNotice(tr("أُرسلت نواقص {0} — الارسالية {1}", d.name, res.voucher_code)); await load(); onChanged()
    } catch (cause) { setError(errorText(cause, tr("تعذر الإرسال"))) } finally { setBusy(null) }
  }
  const total = shownDepartments.reduce((s, d) => s + d.items.length, 0)
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white px-3 py-2 text-sm dark:bg-slate-950">
        <select className={cn(SELECT_CLASS, "w-52")} value={section} onChange={(e) => setSection(e.target.value)} aria-label={tr("القسم")}>
          <option value="">{tr("كل الأقسام")}</option>{setup.departments.filter((d: Row) => d.warehouse_id).map((d: Row) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <div role="radiogroup" className="flex rounded-lg border bg-slate-50 p-0.5 dark:bg-slate-900">
          {([["min", "صرف الكمية لتصل إلى الحد الأدنى"], ["max", "صرف الكمية لتصل إلى الحد الأعلى"]] as const).map(([key, label]) => (
            <button key={key} type="button" role="radio" aria-checked={mode === key} onClick={() => changeMode(key)}
              className={cn("rounded-md px-3 py-1.5 text-xs font-semibold", mode === key ? "bg-teal-600 text-white shadow-sm" : "text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800")}>{tr(label)}</button>
          ))}
        </div>
        <span className="grow" />
        <b>{tr("{0} صنف في {1} قسم", String(total), String(shownDepartments.length))}</b>
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
      </div>
      <FormErrorMessages error={error} /><Notice text={notice} />
      {data && !data.pharmacy_warehouse_id && <Notice tone="warn" text={tr("حدّد مستودع الصيدلية في إعدادات المستشفى")} />}
      {data && !shownDepartments.length && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-white p-10 text-center text-slate-500 dark:bg-slate-950">
          <Check className="h-8 w-8 text-emerald-500" />{tr("لا نواقص — كل الأقسام فوق الحد الأدنى")}
          <span className="text-xs">{tr("الأقسام التي لها مستودع وقالب فعّال فقط (ملفات المستشفى ← الأقسام).")}</span>
        </div>
      )}
      <div className="grid content-start gap-2 overflow-y-auto">
        {shownDepartments.map((d) => (
          <section key={d.id} className="rounded-xl border bg-white dark:bg-slate-950">
            <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" /><b>{d.name}</b>
              <span className="text-xs text-slate-500">{d.warehouse_name} · {d.template_name}</span>
              <span className="rounded-full bg-amber-100 px-2 text-xs font-bold text-amber-800">{d.items.length}</span>
              <span className="grow" />
              <Button size="sm" className="bg-teal-600 hover:bg-teal-700" disabled={busy != null} onClick={() => void send(d)}><Truck className="me-1.5 h-4 w-4" />{busy === Number(d.id) ? tr("جارٍ الإرسال...") : tr("إرسال بارسالية داخلية")}</Button>
            </header>
            <MiniTable rows={d.items} rowKey={(r) => r.product_id} columns={[
              { label: "", render: (r) => { const k = `${d.id}:${r.product_id}`; return <input type="checkbox" className="accent-teal-600" checked={!!picked[k]?.on} onChange={(e) => setPicked({ ...picked, [k]: { ...picked[k], on: e.target.checked } })} /> } },
              { label: tr("الصنف"), className: "w-full", render: (r) => <span><span className="text-xs text-slate-400" dir="ltr">{r.product_code}</span> {r.product_name}</span> },
              { label: tr("الوحدة"), render: (r) => r.unit_name || "" },
              { label: tr("الرصيد"), render: (r) => <b className={cn(Number(r.balance) <= 0 ? "text-rose-600" : "text-amber-700")}>{qty(r.balance)}</b> },
              { label: tr("الحد الأدنى"), render: (r) => qty(r.min_qty) },
              { label: tr("الحد الأعلى"), render: (r) => qty(r.max_qty) },
              { label: tr("رصيد الصيدلية"), render: (r) => <span className={cn(Number(r.pharmacy_balance) < Number(picked[`${d.id}:${r.product_id}`]?.qty || 0) && "font-bold text-rose-600")}>{qty(r.pharmacy_balance)}</span> },
              { label: tr("الكمية المرسلة"), render: (r) => { const k = `${d.id}:${r.product_id}`; return <input className={NUM_INPUT} type="number" dir="ltr" min={0} value={picked[k]?.qty ?? ""} onChange={(e) => setPicked({ ...picked, [k]: { on: true, qty: e.target.value } })} /> } },
            ]} />
          </section>
        ))}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ الطلبات بين الأقسام
function Requests({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState("requested")
  const [rows, setRows] = useState<Row[]>([])
  const [search, setSearch] = useState("")
  const [openId, setOpenId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=stock-requests&status=${status}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل الطلبات"))) }
  }, [status])
  useEffect(() => { void load() }, [load])
  const shown = rows.filter((r) => matches(`${r.request_no} ${r.department_name} ${r.supplier_name} ${r.voucher_code || ""}`, search))
  const done = (message: string) => { setNotice(message); void load(); onChanged() }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Field label={tr("الحالة")}>
          <select className={cn(SELECT_CLASS, "w-44")} value={status} onChange={(e) => setStatus(e.target.value)}>
            {Object.entries(REQUEST_STATUS).map(([k, v]) => <option key={k} value={k}>{tr(v)}</option>)}<option value="all">{tr("الكل (آخر 30 يوماً)")}</option>
          </select>
        </Field>
        <Field label={tr("بحث")}><input className={cn(INPUT_CLASS, "w-56")} value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        <Button variant="outline" size="icon" title={tr("تحديث")} onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <span className="grow" />
        <span className="text-xs text-slate-500">{tr("تُنشأ الطلبات من محطة التمريض، وتُجهَّز طلبات الصيدلية من صيدلية المستشفى.")}</span>
      </div>
      <FormErrorMessages error={error} /><Notice text={notice} />
      <MiniTable rows={shown} rowKey={(r) => r.id} onOpen={(r) => setOpenId(Number(r.id))} onSelect={(r) => setOpenId(Number(r.id))} maxHeight="calc(100dvh - 15rem)" empty={tr("لا طلبات")}
        columns={[
          { label: tr("رقم الطلب"), render: (r) => <b dir="ltr">{r.request_no}</b> },
          { label: tr("التاريخ"), render: (r) => <span dir="ltr">{fmtDateTime(r.created_at)}</span> },
          { label: tr("القسم الطالب"), render: (r) => r.department_name },
          { label: tr("الجهة المورِّدة"), render: (r) => tr(r.supplier_name) },
          { label: tr("النوع"), render: (r) => (r.kind === "refill" ? tr("نواقص الحد الأدنى") : tr("طلب")) },
          { label: tr("الأصناف"), render: (r) => r.items },
          { label: tr("الحالة"), render: (r) => <Badge value={r.status} labels={REQUEST_STATUS} tone={STATUS_TONE[r.status]} /> },
          { label: tr("الارسالية"), render: (r) => <span dir="ltr">{r.voucher_code || ""}</span> },
          { label: tr("طلبه"), className: "w-full", render: (r) => <span className="text-xs text-slate-500">{r.insert_user_name || ""}{r.sent_user_name ? ` → ${r.sent_user_name}` : ""}</span> },
        ]} />
      {openId && <RequestDialog id={openId} onClose={() => setOpenId(null)} onDone={(message) => { setOpenId(null); done(message) }} />}
    </div>
  )
}

type ReqLine = { product_id: number; product_name: string; quantity: string }

/** طلب أدوية من الصيدلية أو من قسم آخر — يُفتح من محطة التمريض */
export function NewRequestDialog({ defaultDepartment, onClose, onDone }: { defaultDepartment?: string; onClose: () => void; onDone: (no: string) => void }) {
  const { setup } = useHosSetup()
  const stores = setup.departments.filter((d: Row) => d.is_active && d.warehouse_id)
  const [department, setDepartment] = useState(defaultDepartment || "")
  const [supplier, setSupplier] = useState("pharmacy")
  const [note, setNote] = useState("")
  const [lines, setLines] = useState<ReqLine[]>([])
  const [picker, setPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const fillShortages = async () => {
    if (!department) { setError(tr("اختر القسم الطالب")); return }
    try {
      const res = await hosGet<{ departments: Row[] }>(`view=ward-shortages&department_id=${department}`)
      const items = res.departments[0]?.items || []
      if (!items.length) { setError(tr("لا نواقص لهذا القسم")); return }
      setError(""); setLines(items.map((i: Row) => ({ product_id: Number(i.product_id), product_name: i.product_name, quantity: qty(i.suggested) })))
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل النواقص"))) }
  }
  const save = async () => {
    setError("")
    if (!department) { setError(tr("اختر القسم الطالب")); return }
    setBusy(true)
    try {
      const res = await hosPost<Row>({ action: "stock_request", department_id: department, supplier, note, lines: lines.map((l) => ({ product_id: l.product_id, quantity: Number(l.quantity) || 0 })) })
      onDone(String(res.request_no))
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent blockParent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 border-b bg-slate-50 px-4 py-2.5 font-bold dark:bg-slate-900"><Send className="h-5 w-5 text-teal-600" />{tr("طلب أدوية جديد")}</DialogTitle>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <FormErrorMessages error={error} />
          {!stores.length && <Notice tone="warn" text={tr("لا أقسام لها مستودع — حدّد مستودع القسم في ملفات المستشفى ← الأقسام")} />}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={tr("القسم الطالب")} required>
              <select className={SELECT_CLASS} value={department} onChange={(e) => setDepartment(e.target.value)}><option value="" />{stores.map((d: Row) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            </Field>
            <Field label={tr("يُطلب من")} required>
              <select className={SELECT_CLASS} value={supplier} onChange={(e) => setSupplier(e.target.value)}>
                <option value="pharmacy">{tr("الصيدلية")}</option>{stores.filter((d: Row) => String(d.id) !== department).map((d: Row) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
            <Field label={tr("ملاحظة")}><input className={INPUT_CLASS} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setPicker(true)}><Plus className="me-1.5 h-4 w-4" />{tr("إضافة أصناف")}</Button>
            <Button variant="outline" onClick={() => void fillShortages()}><AlertTriangle className="me-1.5 h-4 w-4 text-amber-500" />{tr("تعبئة من نواقص القسم")}</Button>
          </div>
          <MiniTable rows={lines} rowKey={(r) => r.product_id} empty={tr("لا أصناف")} columns={[
            { label: tr("الصنف"), className: "w-full", render: (r) => r.product_name },
            { label: tr("الكمية"), render: (r) => <input className={NUM_INPUT} type="number" dir="ltr" min={0} value={r.quantity} onChange={(e) => setLines(lines.map((l) => (l.product_id === r.product_id ? { ...l, quantity: e.target.value } : l)))} /> },
            { label: "", render: (r) => <button type="button" className="text-rose-600" title={tr("حذف")} onClick={() => setLines(lines.filter((l) => l.product_id !== r.product_id))}><Trash2 className="h-4 w-4" /></button> },
          ]} />
        </div>
        <div className="flex justify-end gap-2 border-t p-3">
          <Button variant="outline" onClick={onClose}>{tr("رجوع")}</Button>
          <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => { if (!busy) void save() }}><Send className="me-1.5 h-4 w-4" />{tr("إرسال الطلب")}</Button>
        </div>
        <ProductSearchPopup visible={picker} onClose={() => setPicker(false)} priceCategoryId={1} searchText="" productTypes={[1]} selectBaseProduct title={tr("اختيار الأصناف")}
          onSelect={(products: Row[]) => {
            setPicker(false)
            const add = products.filter((p) => p?.id && !lines.some((l) => l.product_id === Number(p.id))).map((p) => ({ product_id: Number(p.id), product_name: String(p.product_name || ""), quantity: "1" }))
            setLines([...lines, ...add])
          }} />
      </DialogContent>
    </Dialog>
  )
}

/** عرض طلب وتجهيزه (إرسال/رفض/إلغاء) — من مستودعات الأقسام أو من صيدلية المستشفى */
export function RequestDialog({ id, onClose, onDone }: { id: number; onClose: () => void; onDone: (message: string) => void }) {
  const [data, setData] = useState<{ request: Row; lines: Row[] } | null>(null)
  const [sent, setSent] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [closing, setClosing] = useState<"reject" | "cancel" | null>(null)
  const [confirmSend, setConfirmSend] = useState(false)
  useEffect(() => {
    hosGet<{ request: Row; lines: Row[] }>(`view=stock-request&id=${id}`).then((res) => {
      setData(res); setSent(Object.fromEntries(res.lines.map((l) => [Number(l.id), qty(l.sent_qty ?? l.requested_qty)])))
    }).catch((cause) => setError(errorText(cause, tr("تعذر تحميل الطلب"))))
  }, [id])
  const r = data?.request
  const open = r?.status === "requested"
  const send = async () => {
    setConfirmSend(false); setBusy(true); setError("")
    try {
      const res = await hosPost<Row>({ action: "stock_request_send", id, lines: Object.entries(sent).map(([lineId, value]) => ({ id: Number(lineId), sent_qty: Number(value) || 0 })) })
      onDone(tr("أُرسل الطلب — الارسالية {0}", res.voucher_code))
    } catch (cause) { setError(errorText(cause, tr("تعذر الإرسال"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent blockParent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex flex-wrap items-center gap-2 border-b bg-slate-50 px-4 py-2.5 font-bold dark:bg-slate-900">
          <Truck className="h-5 w-5 text-teal-600" />{tr("طلب")} <span dir="ltr">{r?.request_no}</span>
          {r && <Badge value={r.status} labels={REQUEST_STATUS} tone={STATUS_TONE[r.status]} />}
        </DialogTitle>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <FormErrorMessages error={error} />
          {r && <div className="grid gap-2 text-sm sm:grid-cols-3">
            <div><span className="text-slate-500">{tr("القسم الطالب")}: </span><b>{r.department_name}</b></div>
            <div><span className="text-slate-500">{tr("الجهة المورِّدة")}: </span><b>{tr(r.supplier_name)}</b></div>
            <div><span className="text-slate-500">{tr("التاريخ")}: </span><span dir="ltr">{fmtDateTime(r.created_at)}</span></div>
            {r.note && <div className="sm:col-span-3"><span className="text-slate-500">{tr("ملاحظة")}: </span>{r.note}</div>}
            {r.reject_reason && <div className="sm:col-span-3 text-rose-700"><span>{tr("السبب")}: </span>{r.reject_reason}</div>}
            {r.voucher_code && <div className="sm:col-span-3"><span className="text-slate-500">{tr("الارسالية الداخلية")}: </span><b dir="ltr">{r.voucher_code}</b></div>}
          </div>}
          <MiniTable rows={data?.lines || []} rowKey={(l) => l.id} empty={tr("لا أصناف")} columns={[
            { label: tr("الصنف"), className: "w-full", render: (l) => l.product_name },
            { label: tr("المطلوب"), render: (l) => qty(l.requested_qty) },
            { label: tr("رصيد المورِّد"), render: (l) => <span className={cn(Number(l.supplier_balance) < Number(sent[Number(l.id)] || 0) && "font-bold text-rose-600")}>{qty(l.supplier_balance)}</span> },
            { label: tr("رصيد القسم"), render: (l) => qty(l.department_balance) },
            { label: tr("المرسل"), render: (l) => open
              ? <input className={NUM_INPUT} type="number" dir="ltr" min={0} value={sent[Number(l.id)] ?? ""} onChange={(e) => setSent({ ...sent, [Number(l.id)]: e.target.value })} />
              : qty(l.sent_qty) },
          ]} />
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t p-3">
          {open && <>
            <Button variant="outline" className="text-slate-700" onClick={() => setClosing("cancel")}><X className="me-1.5 h-4 w-4" />{tr("إلغاء الطلب")}</Button>
            <Button variant="outline" className="text-rose-700" onClick={() => setClosing("reject")}><X className="me-1.5 h-4 w-4" />{tr("رفض")}</Button>
            <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => setConfirmSend(true)}><Truck className="me-1.5 h-4 w-4" />{tr("إرسال بارسالية داخلية")}</Button>
          </>}
          <Button variant="outline" onClick={onClose}>{tr("رجوع")}</Button>
        </div>
        <ConfirmDialogYesNo useAppDialog visible={confirmSend} message={tr("إرسال الكميات وإنشاء ارسالية داخلية؟")} onConfirm={() => void send()} onCancel={() => setConfirmSend(false)} onDismiss={() => setConfirmSend(false)} />
        <ReasonDialog open={!!closing} title={closing === "reject" ? tr("رفض الطلب") : tr("إلغاء الطلب")} label={tr("السبب")} confirmLabel={closing === "reject" ? tr("رفض") : tr("إلغاء الطلب")}
          onClose={() => setClosing(null)} onSubmit={async (reason: string) => {
            await hosPost({ action: closing === "reject" ? "stock_request_reject" : "stock_request_cancel", id, reason })
            setClosing(null); onDone(closing === "reject" ? tr("رُفض الطلب") : tr("أُلغي الطلب"))
          }} />
      </DialogContent>
    </Dialog>
  )
}

/** الطلبات الموجهة لجهة مورِّدة بانتظار الإرسال: الصيدلية («تجهيز طلبات الأقسام») أو قسم («طلبات الأقسام الأخرى» في محطة التمريض) */
export function PharmacyRequestsDialog({ supplier = "pharmacy", title, onClose, onChanged }: { supplier?: string; title?: string; onClose: () => void; onChanged: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [openId, setOpenId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=stock-requests&status=requested&supplier=${encodeURIComponent(supplier)}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل الطلبات"))) }
  }, [supplier])
  useEffect(() => { void load() }, [load])
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent blockParent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 border-b bg-slate-50 px-4 py-2.5 font-bold dark:bg-slate-900"><Truck className="h-5 w-5 text-teal-600" />{title || tr("تجهيز طلبات الأقسام")}
          <span className="rounded-full bg-amber-100 px-2 text-xs text-amber-800">{rows.length}</span></DialogTitle>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          <FormErrorMessages error={error} /><Notice text={notice} />
          <MiniTable rows={rows} rowKey={(r) => r.id} onOpen={(r) => setOpenId(Number(r.id))} onSelect={(r) => setOpenId(Number(r.id))} empty={tr("لا طلبات من الأقسام بانتظار التجهيز")}
            columns={[
              { label: tr("رقم الطلب"), render: (r) => <b dir="ltr">{r.request_no}</b> },
              { label: tr("التاريخ"), render: (r) => <span dir="ltr">{fmtDateTime(r.created_at)}</span> },
              { label: tr("القسم الطالب"), className: "w-full", render: (r) => <span><b>{r.department_name}</b>{r.note ? <span className="text-xs text-slate-500"> — {r.note}</span> : null}</span> },
              { label: tr("الأصناف"), render: (r) => r.items },
              { label: tr("طلبه"), render: (r) => <span className="text-xs text-slate-500">{r.insert_user_name || ""}</span> },
              { label: "", render: (r) => <Button size="sm" className="h-7 bg-teal-600 px-2 text-xs hover:bg-teal-700" onClick={() => setOpenId(Number(r.id))}><Truck className="me-1 h-3.5 w-3.5" />{tr("تجهيز")}</Button> },
            ]} />
        </div>
        <div className="flex justify-end border-t p-3"><Button variant="outline" onClick={onClose}>{tr("رجوع")}</Button></div>
        {openId && <RequestDialog id={openId} onClose={() => setOpenId(null)} onDone={(message) => { setOpenId(null); setNotice(message); void load(); onChanged() }} />}
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------------ القوالب
type TplLine = { product_id: number; product_name: string; product_code?: string; min_qty: string; max_qty: string }

function Templates() {
  const [rows, setRows] = useState<Row[]>([])
  const [form, setForm] = useState<{ id: number | null; name: string; note: string; is_active: boolean; lines: TplLine[] } | null>(null)
  const [picker, setPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const load = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>("view=stock-templates")).rows) } catch (cause) { setError(errorText(cause, tr("تعذر تحميل القوالب"))) }
  }, [])
  useEffect(() => { void load() }, [load])
  const open = async (id: number) => {
    setError(""); setNotice("")
    try {
      const { template, lines } = await hosGet<{ template: Row; lines: Row[] }>(`view=stock-template&id=${id}`)
      setForm({ id, name: template.name, note: template.note || "", is_active: template.is_active !== false, lines: lines.map((l) => ({ product_id: Number(l.product_id), product_name: l.product_name, product_code: l.product_code, min_qty: qty(l.min_qty), max_qty: qty(l.max_qty) })) })
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل القالب"))) }
  }
  const save = async () => {
    if (!form) return
    setBusy(true); setError(""); setNotice("")
    try {
      const res = await hosPost<{ id: number }>({ action: "stock_template_save", ...form, lines: form.lines.map((l) => ({ product_id: l.product_id, product_name: l.product_name, min_qty: Number(l.min_qty) || 0, max_qty: Number(l.max_qty) || 0 })) })
      setForm({ ...form, id: Number(res.id) }); setNotice(tr("حُفظ القالب")); await load()
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  const remove = async () => {
    setConfirmDelete(false)
    if (!form?.id) return
    try { await hosDelete(`kind=stock_template&id=${form.id}`); setForm(null); setNotice(tr("حُذف القالب")); await load() } catch (cause) { setError(errorText(cause, tr("تعذر الحذف"))) }
  }
  const setLine = (productId: number, patch: Partial<TplLine>) => form && setForm({ ...form, lines: form.lines.map((l) => (l.product_id === productId ? { ...l, ...patch } : l)) })
  return (
    <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[300px_minmax(0,1fr)]">
      <aside className="flex min-h-[220px] flex-col overflow-hidden rounded-xl border bg-white max-lg:max-h-[40vh] dark:bg-slate-950">
        <div className="flex items-center gap-2 border-b p-2"><b className="grow text-sm">{tr("القوالب")}</b>
          <Button size="sm" className="bg-teal-600 hover:bg-teal-700" onClick={() => { setError(""); setNotice(""); setForm({ id: null, name: "", note: "", is_active: true, lines: [] }) }}><Plus className="me-1 h-4 w-4" />{tr("جديد")}</Button></div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {!rows.length && <p className="p-4 text-center text-sm text-slate-400">{tr("لا قوالب")}</p>}
          {rows.map((t) => (
            <button key={t.id} type="button" onClick={() => void open(Number(t.id))}
              className={cn("mb-1 w-full rounded-lg border px-2 py-2 text-start", form?.id === Number(t.id) ? "border-teal-500 bg-teal-50 dark:bg-teal-950" : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-900")}>
              <b className={cn("block truncate text-sm", !t.is_active && "text-slate-400 line-through")}>{t.name}</b>
              <span className="block truncate text-[11px] text-slate-500">{tr("{0} صنف", String(t.items))}{t.departments ? ` · ${t.departments}` : ` · ${tr("غير مرتبط بقسم")}`}</span>
            </button>
          ))}
        </div>
      </aside>
      <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
        <FormErrorMessages error={error} /><Notice text={notice} />
        {!form ? <div className="flex flex-1 items-center justify-center p-10 text-center text-slate-500">{tr("اختر قالباً أو أنشئ قالباً جديداً، ثم اربطه بالقسم في ملفات المستشفى ← الأقسام.")}</div> : <>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <Field label={tr("اسم القالب")} required><input className={INPUT_CLASS} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label={tr("ملاحظة")}><input className={INPUT_CLASS} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm font-semibold"><input type="checkbox" className="accent-teal-600" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />{tr("فعّال")}</label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setPicker(true)}><Plus className="me-1.5 h-4 w-4" />{tr("إضافة أصناف")}</Button>
            <span className="text-xs text-slate-500">{tr("الكميات بالوحدة الرئيسية للصنف. يظهر الصنف في النواقص عندما يقل رصيده عن الحد الأدنى، ويُقترح إرسال ما يكمله إلى الحد الأعلى.")}</span>
            <span className="grow" />
            {form.id && <Button variant="outline" className="text-rose-700" onClick={() => setConfirmDelete(true)}><Trash2 className="me-1.5 h-4 w-4" />{tr("حذف")}</Button>}
            <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => { if (!busy) void save() }}><Save className="me-1.5 h-4 w-4" />{tr("حفظ")}</Button>
          </div>
          <MiniTable rows={form.lines} rowKey={(r) => r.product_id} empty={tr("لا أصناف — أضف أصنافاً")} maxHeight="calc(100dvh - 22rem)" columns={[
            { label: tr("الصنف"), className: "w-full", render: (r) => <span>{r.product_code && <span className="text-xs text-slate-400" dir="ltr">{r.product_code} </span>}{r.product_name}</span> },
            { label: tr("الحد الأدنى"), render: (r) => <input className={NUM_INPUT} type="number" dir="ltr" min={0} value={r.min_qty} onChange={(e) => setLine(r.product_id, { min_qty: e.target.value })} /> },
            { label: tr("الحد الأعلى"), render: (r) => <input className={NUM_INPUT} type="number" dir="ltr" min={0} value={r.max_qty} onChange={(e) => setLine(r.product_id, { max_qty: e.target.value })} /> },
            { label: "", render: (r) => <button type="button" className="text-rose-600" title={tr("حذف")} onClick={() => setForm({ ...form, lines: form.lines.filter((l) => l.product_id !== r.product_id) })}><Trash2 className="h-4 w-4" /></button> },
          ]} />
        </>}
      </div>
      <ProductSearchPopup visible={picker} onClose={() => setPicker(false)} priceCategoryId={1} searchText="" productTypes={[1]} selectBaseProduct title={tr("اختيار الأصناف")}
        onSelect={(products: Row[]) => {
          setPicker(false)
          if (!form) return
          const add = products.filter((p) => p?.id && !form.lines.some((l) => l.product_id === Number(p.id)))
            .map((p) => ({ product_id: Number(p.id), product_name: String(p.product_name || ""), product_code: p.product_code, min_qty: "", max_qty: "" }))
          setForm({ ...form, lines: [...form.lines, ...add] })
        }} />
      <ConfirmDialogYesNo useAppDialog visible={confirmDelete} message={tr("حذف القالب؟")} onConfirm={() => void remove()} onCancel={() => setConfirmDelete(false)} onDismiss={() => setConfirmDelete(false)} />
    </div>
  )
}
