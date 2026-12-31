"use client"

import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useRef, useState } from "react"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { ArrowRight, ClipboardCheck, Loader2, Lock, Plus, ScanBarcode, Trash2 } from "lucide-react"
import { ASSET_CONDITIONS, COUNT_RESULTS } from "@/lib/fixed-assets/constants"
import { api, CsvButton, DataTable, day, exportCsv, Field, n, recordOptions, SectionCard, FilterSelect, FormSelect, Stat, today, toOptions, type Column, type Lookups, type Row } from "./shared"

const errorText = (reason: unknown) => (reason instanceof Error ? reason.message : tr("تعذر تنفيذ العملية"))
const resultLabel = (value: string) => tr((COUNT_RESULTS as Row)[value] ?? value)
const isMoved = (row: Row) => row.result === "FOUND" && Number(row.found_location_id || 0) !== Number(row.expected_location_id || 0)

const TONES: Record<string, string> = { PENDING: "bg-slate-100 text-slate-600", FOUND: "bg-emerald-100 text-emerald-700", MISSING: "bg-rose-100 text-rose-700" }
const Badge = ({ value }: { value: string }) => <span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold", TONES[value])}>{resultLabel(value)}</span>

export function AssetCounts({ lookups, onOpenAsset, onChanged, refreshKey = 0 }: { refreshKey?: number; lookups: Lookups; onOpenAsset?: (id: number) => void; onChanged: (message: string) => void }) {
  const creates = useTransactionPermission()("fixed_asset_count", "create", true)
  const [counts, setCounts] = useState<Row[]>([])
  const [form, setForm] = useState<Row | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const load = async () => {
    try { setCounts((await api<{ counts: Row[] }>("/api/fixed-assets/counts")).counts) }
    catch (reason) { setError(errorText(reason)) }
  }
  useEffect(() => { void load() }, [refreshKey])

  const start = async () => {
    setBusy(true)
    setError("")
    try {
      const count = await api<Row>("/api/fixed-assets/counts", { method: "POST", json: form })
      setForm(null)
      await load()
      setOpenId(Number(count.id))
    } catch (reason) { setError(errorText(reason)) } finally { setBusy(false) }
  }

  const current = counts.find(row => Number(row.id) === openId)
  if (current) return <CountSheet count={current} lookups={lookups} onBack={() => { setOpenId(null); void load() }} onOpenAsset={onOpenAsset} onClosed={message => { void load(); onChanged(message) }} />

  return <SectionCard title={tr("جرد الأصول الثابتة")} icon={<ClipboardCheck className="h-4 w-4" />}
    actions={creates ? <Button size="sm" onClick={() => { setError(""); setForm({ count_date: today(), branch_id: lookups.branches.find(row => row.current)?.id ?? lookups.branches[0]?.id, location_id: null, category_id: null, notes: "" }) }}><Plus className="me-1 h-4 w-4" />{tr("جرد جديد")}</Button> : null}>
    <p className="mb-3 text-xs text-slate-500">{tr("امسح باركود كل أصل في موقعه، ثم أغلق الجرد ليظهر المفقود وما وُجد في غير موقعه.")}</p>
    {error && !form && <Alert variant="destructive" className="mb-3 border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
    <DataTable rows={counts} footer={false} onRowClick={row => setOpenId(Number(row.id))} empty={tr("لا يوجد جرد سابق")} columns={[
      { key: "count_no", label: tr("رقم الجرد") },
      { key: "count_date", label: tr("التاريخ"), render: row => day(row.count_date) },
      { key: "branch_name", label: tr("الفرع") },
      { key: "location_name", label: tr("الموقع"), render: row => row.location_name ?? tr("كل المواقع") },
      { key: "category_name", label: tr("التصنيف"), render: row => row.category_name ?? tr("كل التصنيفات") },
      { key: "total", label: tr("الأصول") },
      { key: "found", label: tr("موجود") },
      { key: "missing", label: tr("مفقود"), render: row => row.status === "CLOSED" && n(row.missing) ? <b className="text-rose-600">{row.missing}</b> : row.missing },
      { key: "moved", label: tr("في موقع آخر") },
      { key: "status", label: tr("الحالة"), render: row => row.status === "OPEN" ? <b className="text-amber-700">{tr("مفتوح")}</b> : tr("مغلق") },
    ]} />
    <Dialog open={form !== null} onOpenChange={next => { if (!next && !busy) setForm(null) }}>
      <DialogContent dir={appDir()} className="txn-labels w-[94vw] max-w-xl" onInteractOutside={event => event.preventDefault()}>
        <DialogHeader><DialogTitle>{tr("جرد جديد")}</DialogTitle><DialogDescription>{tr("حدد نطاق الجرد؛ الموقع يشمل ما يتبعه من مواقع")}</DialogDescription></DialogHeader>
        {error && <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
        {form && <div className="grid gap-4 sm:grid-cols-2" data-enter-tab-root="true">
          <Field label={tr("تاريخ الجرد")} htmlFor="fa-count-date" required><Input id="fa-count-date" type="date" value={form.count_date} onChange={event => setForm({ ...form, count_date: event.target.value })} /></Field>
          <Field label={tr("الفرع")} htmlFor="fa-count-branch" required><FormSelect id="fa-count-branch" value={form.branch_id} options={toOptions(lookups.branches)} onChange={value => setForm({ ...form, branch_id: value })} /></Field>
          <Field label={tr("الموقع")} htmlFor="fa-count-loc"><FormSelect id="fa-count-loc" value={form.location_id} clearable placeholder={tr("كل المواقع")} options={toOptions(lookups.locations)} onChange={value => setForm({ ...form, location_id: value })} /></Field>
          <Field label={tr("التصنيف")} htmlFor="fa-count-cat"><FormSelect id="fa-count-cat" value={form.category_id} clearable placeholder={tr("كل التصنيفات")} options={toOptions(lookups.categories)} onChange={value => setForm({ ...form, category_id: value })} /></Field>
          <Field label={tr("ملاحظات")} htmlFor="fa-count-notes" className="sm:col-span-2"><Input id="fa-count-notes" value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} /></Field>
        </div>}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={() => setForm(null)}>{tr("إلغاء")}</Button>
          <Button disabled={busy} onClick={() => void start()}>{busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{tr("بدء الجرد")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </SectionCard>
}

function CountSheet({ count, lookups, onBack, onOpenAsset, onClosed }: { count: Row; lookups: Lookups; onBack: () => void; onOpenAsset?: (id: number) => void; onClosed: (message: string) => void }) {
  const [lines, setLines] = useState<Row[] | null>(null)
  const [code, setCode] = useState("")
  const [location, setLocation] = useState<number | null>(count.location_id ? Number(count.location_id) : null)
  const [filter, setFilter] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null)
  const [confirm, setConfirm] = useState<"close" | "delete" | null>(null)
  const can = useTransactionPermission()
  const movesAssets = can("fixed_asset", "update", true)
  const [applyLocations, setApplyLocations] = useState(true)
  const input = useRef<HTMLInputElement | null>(null)
  const isOpen = count.status === "OPEN"
  const open = isOpen && can("fixed_asset_count", "update", true)
  const url = `/api/fixed-assets/counts/${count.id}`

  const load = async () => {
    try { setLines((await api<{ lines: Row[] }>(url)).lines) }
    catch (reason) { setMessage({ tone: "error", text: errorText(reason) }) }
  }
  useEffect(() => { void load() }, [count.id])
  useEffect(() => { if (open) input.current?.focus() }, [open])

  const scan = async () => {
    const value = code.trim()
    if (busy) return
    if (!value) { setMessage({ tone: "error", text: tr("امسح باركود الأصل أو اكتب رقمه") }); return }
    setBusy(true)
    try {
      const found = await api<Row>(url, { method: "POST", json: { action: "scan", code: value, location_id: location } })
      const name = `${found.asset_no} — ${found.name}`
      setMessage(found.again ? { tone: "warn", text: tr("{0}: سبق فحصه في هذا الجرد", name) }
        : found.extra ? { tone: "warn", text: tr("{0}: خارج نطاق الجرد، أُضيف كأصل زائد", name) }
        : found.moved ? { tone: "warn", text: tr("{0}: موجود، لكن موقعه المسجل مختلف", name) }
        : { tone: "ok", text: tr("{0}: موجود", name) })
      setCode("")
      await load()
    } catch (reason) {
      setMessage({ tone: "error", text: errorText(reason) })
      input.current?.select()
    } finally {
      setBusy(false)
      input.current?.focus()
    }
  }

  const patch = async (row: Row, change: Row) => {
    try { await api(url, { method: "POST", json: { action: "line", line_id: row.id, ...change } }); await load() }
    catch (reason) { setMessage({ tone: "error", text: errorText(reason) }) }
  }

  const finish = async () => {
    const kind = confirm
    setBusy(true)
    try {
      if (kind === "delete") { await api(url, { method: "DELETE" }); onBack(); return }
      const result = await api<Row>(url, { method: "POST", json: { action: "close", apply_locations: applyLocations && movesAssets } })
      const done = tr("أُغلق الجرد: {0} مفقود، {1} نُقل إلى موقعه الجديد", result.missing, result.moved)
      setMessage({ tone: result.missing ? "warn" : "ok", text: done })
      onClosed(done)
      await load()
    } catch (reason) { setMessage({ tone: "error", text: errorText(reason) }) } finally { setBusy(false); setConfirm(null) }
  }

  const all = lines ?? []
  const totals = useMemo(() => ({
    found: all.filter(row => row.result === "FOUND").length, pending: all.filter(row => row.result === "PENDING").length,
    missing: all.filter(row => row.result === "MISSING").length, moved: all.filter(isMoved).length,
    lost: all.filter(row => row.result === "MISSING").reduce((sum, row) => sum + n(row.net_book_value), 0),
  }), [lines])
  const shown = all.filter(row => !filter || (filter === "MOVED" ? isMoved(row) : filter === "EXTRA" ? row.is_extra : row.result === filter))
  const columns: Column[] = [
    { key: "asset_no", label: tr("رقم الأصل"), render: row => onOpenAsset ? <button type="button" className="font-mono font-bold text-emerald-800 hover:underline dark:text-emerald-300" onClick={() => onOpenAsset(Number(row.asset_id))}>{row.asset_no}</button> : <b className="font-mono">{row.asset_no}</b>, csv: row => row.asset_no },
    { key: "asset_name", label: tr("الأصل") }, { key: "category_name", label: tr("التصنيف") },
    { key: "expected_location", label: tr("الموقع المسجل") },
    { key: "found_location", label: tr("وُجد في"), render: row => <span className={isMoved(row) ? "font-bold text-amber-700" : ""}>{row.found_location ?? ""}</span>, csv: row => row.found_location },
    { key: "result", label: tr("النتيجة"), render: row => <Badge value={row.result} />, csv: row => resultLabel(row.result) },
    { key: "condition", label: tr("حالة الأصل"), csv: row => tr((ASSET_CONDITIONS as Row)[row.condition] ?? ""), render: row => open && row.result === "FOUND"
      ? <div className="fa-field w-32"><FormSelect id={`fa-cond-${row.id}`} value={row.condition} clearable options={recordOptions(ASSET_CONDITIONS)} onChange={value => void patch(row, { condition: value ?? "" })} /></div>
      : tr((ASSET_CONDITIONS as Row)[row.condition] ?? "") },
    { key: "net_book_value", label: tr("القيمة الدفترية"), numeric: true, total: true },
    ...(open ? [{ key: "actions", label: "", csv: () => "", render: (row: Row) => row.result === "PENDING"
      ? <Button size="sm" variant="outline" onClick={() => void patch(row, { result: "FOUND", ...(location ? { found_location_id: location } : {}) })}>{tr("موجود")}</Button>
      : <Button size="sm" variant="ghost" onClick={() => void patch(row, { result: "PENDING" })}>{tr("إلغاء الفحص")}</Button> }] : []),
  ]

  return <div className="space-y-4">
    <SectionCard title={`${count.count_no} · ${count.branch_name ?? ""}`} icon={<ClipboardCheck className="h-4 w-4" />} actions={<>
      <Button size="sm" variant="outline" onClick={onBack}><ArrowRight className={cn("me-1 h-4 w-4", appDir() === "ltr" && "rotate-180")} />{tr("رجوع")}</Button>
      <CsvButton disabled={!all.length} onClick={() => exportCsv(String(count.count_no), columns.filter(column => column.key !== "actions"), shown)} />
      {isOpen && can("fixed_asset_count", "delete", true) && <Button size="sm" variant="outline" className="text-rose-700" onClick={() => setConfirm("delete")}><Trash2 className="me-1 h-4 w-4" />{tr("حذف")}</Button>}
      {open && <Button size="sm" onClick={() => setConfirm("close")}><Lock className="me-1 h-4 w-4" />{tr("إغلاق الجرد")}</Button>}
    </>}>
      {open && <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Field label={tr("الموقع الذي تجرده الآن")} htmlFor="fa-scan-loc" hint={tr("فارغ = يُعتبر الأصل في موقعه المسجل")}><FormSelect id="fa-scan-loc" value={location} clearable options={toOptions(lookups.locations)} onChange={value => setLocation(value)} /></Field>
        <Field label={tr("الباركود أو رقم الأصل")} htmlFor="fa-scan" hint={tr("امسح الباركود، أو اكتب الرقم واضغط Enter")}><Input ref={input} id="fa-scan" dir="ltr" className="text-start" data-enter-action="true" autoComplete="off" value={code}
          onChange={event => setCode(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void scan() } }} /></Field>
        <Button className="mb-5" onClick={() => void scan()}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <ScanBarcode className="me-2 h-4 w-4" />}{tr("فحص")}</Button>
      </div>}
      {message && <p role="status" className={cn("mt-2 rounded-lg px-3 py-2 text-sm font-bold", message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : message.tone === "warn" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700")}>{message.text}</p>}
    </SectionCard>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label={tr("موجود")} value={`${totals.found} / ${all.length}`} />
      <Stat label={tr("لم يُفحص")} value={totals.pending} tone={totals.pending ? "amber" : "slate"} />
      <Stat label={tr("في موقع آخر")} value={totals.moved} tone={totals.moved ? "amber" : "slate"} />
      <Stat label={tr("مفقود")} value={totals.missing} tone={totals.missing ? "rose" : "slate"} hint={totals.missing ? tr("قيمتها الدفترية {0}", totals.lost.toLocaleString("en-US", { maximumFractionDigits: 2 })) : undefined} />
    </div>
    <SectionCard title={tr("أصول الجرد")} actions={<div className="fa-field w-52"><FilterSelect id="fa-count-filter" value={filter} placeholder={tr("الكل")} onChange={value => setFilter(value)}
      options={[...recordOptions(COUNT_RESULTS), { value: "MOVED", label: tr("في موقع آخر") }, { value: "EXTRA", label: tr("خارج النطاق") }]} /></div>}>
      <DataTable rows={shown} columns={columns} empty={lines ? tr("لا توجد أصول بهذه النتيجة") : tr("جاري التحميل…")} />
      {!isOpen && totals.missing > 0 && <p className="mt-3 text-xs text-slate-500">{tr("الأصل المفقود يبقى في الدفاتر حتى تستبعده من بطاقته بنوع «فقدان».")}</p>}
    </SectionCard>
    <Dialog open={confirm !== null} onOpenChange={next => { if (!next && !busy) setConfirm(null) }}>
      <DialogContent dir={appDir()} className="w-[94vw] max-w-lg">
        <DialogHeader><DialogTitle>{confirm === "delete" ? tr("حذف الجرد {0}؟", count.count_no) : tr("إغلاق الجرد {0}؟", count.count_no)}</DialogTitle>
          <DialogDescription>{confirm === "delete" ? tr("يُحذف الجرد وما فُحص فيه، ولا تتأثر الأصول.") : totals.pending ? tr("{0} أصل لم يُفحص وسيُسجَّل مفقوداً. لا يمكن فتح الجرد بعد إغلاقه.", totals.pending) : tr("لا يمكن فتح الجرد بعد إغلاقه.")}</DialogDescription></DialogHeader>
        {confirm === "close" && totals.moved > 0 && movesAssets && <label className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm"><b>{tr("تحديث موقع {0} أصل حسب الجرد", totals.moved)}</b><Switch checked={applyLocations} onCheckedChange={setApplyLocations} /></label>}
        <DialogFooter className="gap-2"><Button variant="outline" disabled={busy} onClick={() => setConfirm(null)}>{tr("إلغاء")}</Button>
          <Button className={confirm === "delete" ? "bg-rose-600 hover:bg-rose-700" : ""} disabled={busy} onClick={() => void finish()}>{busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}{confirm === "delete" ? tr("حذف") : tr("إغلاق الجرد")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}
