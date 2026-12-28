"use client"

import { tr, appDir, translateText } from "@/lib/i18n"
import { useCallback, useEffect, useRef, useState } from "react"
import { Banknote, Download, FileSpreadsheet, Loader2, RefreshCw, Send, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { errorText, MUN_DIALOG_CLASS, MUN_SMALL_DIALOG_CLASS, munDelete, munGet, munPost, SELECT_CLASS, useMunSetup } from "@/components/municipalities/mun-shared"

// الدفع المسبق (lib/municipality-prepaid.ts): استيراد مبيعات شحن العدادات من ملف نظام البيع، ثم ترحيل الدفعة بقيد.
type Row = Record<string, any>
const money = (value: unknown) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const str = (value: unknown) => (value == null ? "" : String(value))
const day = (value: unknown) => str(value).slice(0, 10)
const COLUMNS = { key: ["رقم العداد", "رقم الاشتراك"], date: ["التاريخ", "تاريخ الشحن"], amount: ["المبلغ"], units: ["الوحدات", "الكمية"], token: ["رقم الرمز", "رقم الإيصال"], ref: ["المرجع"] }
const STATUS: Record<string, string> = { draft: "مسودة", posted: "معتمدة" }

export default function MunPrepaid() {
  const { setup } = useMunSetup()
  const [rows, setRows] = useState<Row[]>([])
  const [branches, setBranches] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [importing, setImporting] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const load = useCallback(async () => {
    setBusy(true); setError("")
    try { const body = await munGet<{ rows: Row[]; branches: Row[] }>("view=prepaid-batches"); setRows(body.rows || []); setBranches(body.branches || []) }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل دفعات الدفع المسبق"))) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("الدفع المسبق")} icon={Banknote} category={tr("البلديات")}
        subtitle={tr("استيراد مبيعات شحن العدادات مسبقة الدفع من نظام البيع واعتمادها بقيد")}
        actions={<>
          <Button variant="outline" onClick={() => void load()} disabled={busy}><RefreshCw className={`me-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>
          <Button onClick={() => setImporting(true)}><Upload className="me-2 h-4 w-4" />{tr("استيراد ملف مبيعات")}</Button>
        </>} />
      <FormErrorMessages error={error} />
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <ReportGrid rows={rows} exportFileName={tr("دفعات الدفع المسبق")} emptyText={tr("لا دفعات — استورد ملف مبيعات")} onRowDoubleClick={(row: Row) => setOpenId(Number(row.id))} onRowEnter={(row: Row) => setOpenId(Number(row.id))} columns={[
        { key: "id", label: tr("الدفعة"), width: 70 },
        { key: "created_at", label: tr("تاريخ الاستيراد"), width: 110, value: (row: Row) => day(row.created_at) },
        { key: "service_name", label: tr("الخدمة"), width: 90 },
        { key: "vendor_name", label: tr("الوكيل"), width: "*", minWidth: 140 },
        { key: "period", label: tr("الفترة"), width: 190, value: (row: Row) => (row.from_date ? `${day(row.from_date)} — ${day(row.to_date)}` : "") },
        { key: "lines", label: tr("الأسطر"), type: "number", width: 80, total: true },
        { key: "units", label: tr("الوحدات"), type: "number", width: 100, total: true },
        { key: "total", label: tr("المبلغ"), type: "number", width: 120, total: true },
        { key: "status", label: tr("الحالة"), width: 80, value: (row: Row) => tr(STATUS[row.status] || row.status) },
        { key: "journal_code", label: tr("القيد"), width: 120 },
      ]} />
      {importing && <ImportDialog services={setup.services.filter((service) => service.kind === "metered")} onClose={() => setImporting(false)}
        onDone={(id, message) => { setImporting(false); setNotice(message); void load(); if (id) setOpenId(id) }} />}
      {openId && <BatchDialog id={openId} branches={branches} onClose={() => setOpenId(null)} onChanged={(message) => { setNotice(message); void load() }} onDeleted={() => { setOpenId(null); setNotice(tr("تم حذف الدفعة")); void load() }} />}
    </div>
  )
}

function ImportDialog({ services, onClose, onDone }: { services: Row[]; onClose: () => void; onDone: (id: number | null, message: string) => void }) {
  const [form, setForm] = useState({ service_id: String(services[0]?.id ?? ""), vendor_name: "", notes: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState<null | { saved: number; failed: number; results: { line: number; ok: boolean; message: string }[] }>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!form.service_id && services[0]) setForm((current) => ({ ...current, service_id: String(services[0].id) })) }, [services]) // eslint-disable-line react-hooks/exhaustive-deps

  const template = async () => {
    const XLSX = await import("xlsx")
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[tr("رقم العداد"), tr("التاريخ"), tr("المبلغ"), tr("الوحدات"), tr("رقم الرمز"), tr("المرجع")]]), tr("المبيعات"))
    XLSX.writeFile(book, `${tr("قالب مبيعات الدفع المسبق")}.xlsx`)
  }
  const importFile = async (file: File) => {
    setBusy(true); setError(""); setResult(null)
    try {
      const XLSX = await import("xlsx")
      const book = XLSX.read(await file.arrayBuffer(), { cellDates: true })
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1, defval: "", raw: true })
      const header = (matrix[0] || []).map((cell) => String(cell).trim())
      const col = (names: string[]) => header.findIndex((cell) => names.some((name) => cell === name || cell === tr(name)))
      const index = Object.fromEntries(Object.entries(COLUMNS).map(([key, names]) => [key, col(names)])) as Record<keyof typeof COLUMNS, number>
      if (index.key < 0 || index.amount < 0 || index.date < 0) throw new Error(tr("الملف يحتاج أعمدة «رقم العداد» أو «رقم الاشتراك» و«التاريخ» و«المبلغ»"))
      const lines = matrix.slice(1).map((line, i) => ({
        line: i + 2, key: line[index.key], date: line[index.date], amount: line[index.amount],
        units: index.units >= 0 ? line[index.units] : 0, token: index.token >= 0 ? line[index.token] : "", ref: index.ref >= 0 ? line[index.ref] : "",
      })).filter((line) => String(line.key ?? "").trim() !== "" || String(line.amount ?? "").trim() !== "")
      if (!lines.length) throw new Error(tr("لا أسطر في الملف"))
      const body = await munPost<{ batch_id: number | null; saved: number; failed: number; results: { line: number; ok: boolean; message: string }[] }>({ action: "prepaid_import", ...form, file_name: file.name, lines })
      setResult(body)
      if (body.batch_id && !body.failed) onDone(body.batch_id, tr("تم استيراد {0} سطر في الدفعة {1}", body.saved, body.batch_id))
    } catch (cause) { setError(errorText(cause, tr("تعذر استيراد الملف"))) } finally { setBusy(false) }
  }
  const notes = (result?.results || []).filter((row) => !row.ok || row.message)
  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className={MUN_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><FileSpreadsheet className="h-5 w-5 text-emerald-600" />{tr("استيراد ملف مبيعات الدفع المسبق")}</DialogTitle>
        <p className="text-sm text-slate-500">{tr("الأعمدة: رقم العداد (أو رقم الاشتراك)، التاريخ، المبلغ، الوحدات، رقم الرمز، المرجع. الرموز المستوردة سابقاً تُتخطّى.")}</p>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1"><Label>{tr("الخدمة")} *</Label>
            <select value={form.service_id} onChange={(event) => setForm({ ...form, service_id: event.target.value })} className={SELECT_CLASS}>
              <option value="">{tr("اختر الخدمة")}</option>{services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}</select></div>
          <div className="grid gap-1"><Label>{tr("الوكيل / نظام البيع")}</Label><Input value={form.vendor_name} onChange={(event) => setForm({ ...form, vendor_name: event.target.value })} className="h-9" /></div>
          <div className="grid gap-1 sm:col-span-2"><Label>{tr("ملاحظات")}</Label><Input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className="h-9" /></div>
        </div>
        {result && <div className="grid gap-1 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-900">
          <p className="font-semibold">{tr("تم استيراد {0} سطر، وتعذر {1}", result.saved, result.failed)}</p>
          {notes.length > 0 && <div className="max-h-48 overflow-y-auto text-xs">{notes.map((row) => <div key={row.line} className={row.ok ? "text-amber-700" : "text-rose-700"}>{tr("سطر {0}", row.line)}: {translateText(row.message)}</div>)}</div>}
        </div>}
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importFile(file) }} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => void template()}><Download className="me-2 h-4 w-4" />{tr("تنزيل القالب")}</Button>
          {result?.saved ? <Button variant="outline" onClick={() => onDone(null, tr("تم استيراد {0} سطر", result.saved))}>{tr("إغلاق")}</Button> : <Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>}
          <Button onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Upload className="me-2 h-4 w-4" />}{tr("اختيار الملف")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function BatchDialog({ id, branches, onClose, onChanged, onDeleted }: { id: number; branches: Row[]; onClose: () => void; onChanged: (message: string) => void; onDeleted: () => void }) {
  const [batch, setBatch] = useState<Row | null>(null)
  const [post, setPost] = useState({ debit_account_id: "", revenue_account_id: "", branch_id: String(branches[0]?.id ?? "") })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [confirm, setConfirm] = useState<null | "post" | "delete">(null)
  const load = useCallback(async () => {
    try { setBatch((await munGet<{ batch: Row }>(`view=prepaid-batch&id=${id}`)).batch) } catch (cause) { setError(errorText(cause, tr("تعذر تحميل الدفعة"))) }
  }, [id])
  useEffect(() => { void load() }, [load])
  const run = async () => {
    const kind = confirm
    setConfirm(null); setBusy(true); setError("")
    try {
      if (kind === "post") { const body = await munPost<{ journal_code: string }>({ action: "prepaid_post", id, ...post }); onChanged(tr("تم اعتماد الدفعة بالقيد {0}", body.journal_code)); await load() }
      else if (kind === "delete") { await munDelete("prepaid_batch", id); onDeleted() }
    } catch (cause) { setError(errorText(cause, tr("تعذر تنفيذ العملية"))) } finally { setBusy(false) }
  }
  const draft = batch?.status === "draft"
  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className={MUN_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
        <div className="flex flex-wrap items-center gap-3 border-b px-5 py-3">
          <DialogTitle className="flex items-center gap-2 font-bold"><Banknote className="h-5 w-5 text-emerald-600" />{tr("دفعة الدفع المسبق {0}", id)}</DialogTitle>
          {batch && <span className="text-sm text-slate-500">{batch.service_name}{batch.vendor_name ? ` · ${batch.vendor_name}` : ""} · {tr("{0} سطر", batch.lines)} · <span dir="ltr">{money(batch.total)}</span></span>}
          {batch && <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${draft ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>{tr(STATUS[batch.status] || batch.status)}{batch.journal_code ? ` · ${batch.journal_code}` : ""}</span>}
        </div>
        <FormErrorMessages error={error} />
        <div className="min-h-0 flex-1 overflow-auto p-3">
          <ReportGrid rows={batch?.sales || []} exportFileName={tr("دفعة الدفع المسبق {0}", id)} columns={[
            { key: "sale_date", label: tr("التاريخ"), width: 110, value: (row: Row) => day(row.sale_date) },
            { key: "subscription_code", label: tr("الاشتراك"), width: 120 },
            { key: "citizen_name", label: tr("المواطن"), width: "*", minWidth: 160 },
            { key: "meter_serial", label: tr("العداد"), width: 110 },
            { key: "token_no", label: tr("رقم الرمز"), width: 160 },
            { key: "vendor_ref", label: tr("المرجع"), width: 110 },
            { key: "units", label: tr("الوحدات"), type: "number", width: 100, total: true },
            { key: "amount", label: tr("المبلغ"), type: "number", width: 110, total: true },
          ]} />
        </div>
        {draft && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] items-end gap-3 border-t px-5 py-3">
          <div className="min-[560px]:col-span-2"><AutoCompleteAccount label={tr("حساب الوكيل / الصندوق *")} value={post.debit_account_id} valueMode="id" showCostCenterButton={false}
            onValueChange={(value) => setPost((current) => ({ ...current, debit_account_id: value }))} onAccountSelect={(account) => setPost((current) => ({ ...current, debit_account_id: account ? String(account.id) : "" }))} placeholder={tr("ابحث عن الحساب")} /></div>
          <div className="min-[560px]:col-span-2"><AutoCompleteAccount label={tr("حساب الإيراد (افتراضياً حساب بيع صنف الخدمة)")} value={post.revenue_account_id} valueMode="id" showCostCenterButton={false}
            onValueChange={(value) => setPost((current) => ({ ...current, revenue_account_id: value }))} onAccountSelect={(account) => setPost((current) => ({ ...current, revenue_account_id: account ? String(account.id) : "" }))} placeholder={tr("ابحث عن الحساب")} /></div>
          <div className="grid gap-1"><Label>{tr("الفرع")} *</Label>
            <select value={post.branch_id} onChange={(event) => setPost({ ...post, branch_id: event.target.value })} className={SELECT_CLASS}>
              <option value="">{tr("اختر الفرع")}</option>{branches.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>
        </div>}
        <div className="flex flex-wrap justify-end gap-2 border-t px-5 py-3">
          {draft && <Button variant="outline" className="text-rose-600" disabled={busy} onClick={() => setConfirm("delete")}><Trash2 className="me-2 h-4 w-4" />{tr("حذف الدفعة")}</Button>}
          <span className="me-auto" />
          {draft && <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={() => setConfirm("post")}>{busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Send className="me-2 h-4 w-4" />}{tr("اعتماد الدفعة")}</Button>}
          <Button variant="outline" onClick={onClose}>{tr("إغلاق")}</Button>
        </div>
      </DialogContent>
      <ConfirmDialogYesNo useAppDialog visible={confirm === "post"} message={tr("اعتماد الدفعة {0} بقيد بمبلغ {1}؟", id, money(batch?.total))} busy={busy}
        onConfirm={() => void run()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      <ConfirmDialogYesNo useAppDialog visible={confirm === "delete"} message={tr("حذف الدفعة {0} وكل أسطرها؟", id)} busy={busy}
        onConfirm={() => void run()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
    </Dialog>
  )
}
