"use client"

import { tr, appDir, translateText } from "@/lib/i18n"
import { useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Save, Trash2, Upload } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { cn } from "@/lib/utils"
import { AccountField, api, Field, money, n, FormSelect, today, toOptions, type Lookups, type Row } from "./shared"

type Check = { key: string; errors: string[]; warnings: { text: string; args: string[] }[]; accumulated: number | null; net: number | null; category_name: string }

const COLUMNS: { key: string; label: string; aliases?: string[]; required?: boolean; type?: "date" | "number"; width: number }[] = [
  { key: "asset_no", label: "رقم الأصل", aliases: ["asset no", "asset number"], width: 110 },
  { key: "name", label: "اسم الأصل", aliases: ["الأصل", "name", "asset name"], required: true, width: 210 },
  { key: "category", label: "التصنيف", aliases: ["category"], required: true, width: 150 },
  { key: "purchase_date", label: "تاريخ الشراء", aliases: ["تاريخ الاقتناء", "purchase date"], required: true, type: "date", width: 125 },
  { key: "cost", label: "التكلفة", aliases: ["cost", "سعر الشراء"], required: true, type: "number", width: 115 },
  { key: "accumulated", label: "الإهلاك المتراكم", aliases: ["المتراكم", "accumulated depreciation"], type: "number", width: 125 },
  { key: "residual", label: "القيمة المتبقية", aliases: ["residual value"], type: "number", width: 110 },
  { key: "life", label: "العمر بالأشهر", aliases: ["العمر الإنتاجي (أشهر)", "useful life (months)"], type: "number", width: 100 },
  { key: "method", label: "طريقة الإهلاك", aliases: ["method", "depreciation method"], width: 125 },
  { key: "location", label: "الموقع", aliases: ["location"], width: 130 },
  { key: "cost_center", label: "مركز التكلفة", aliases: ["cost center"], width: 130 },
  { key: "employee", label: "الموظف المسؤول", aliases: ["العهدة", "employee"], width: 140 },
  { key: "serial", label: "الرقم التسلسلي", aliases: ["serial", "serial number"], width: 130 },
  { key: "barcode", label: "الباركود", aliases: ["barcode"], width: 130 },
  { key: "model", label: "الموديل", aliases: ["model"], width: 110 },
  { key: "manufacturer", label: "الشركة المصنعة", aliases: ["manufacturer"], width: 130 },
  { key: "warranty", label: "نهاية الكفالة", aliases: ["warranty end"], type: "date", width: 125 },
  { key: "notes", label: "ملاحظات", aliases: ["notes"], width: 180 },
]
const BATCH = 40
const headerKey = (value: unknown) => String(value ?? "").toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/[*:]/g, "").replace(/\s+/g, " ").trim()

/** رقم Excel أو 31/12/2025 أو 2025-12-31 ⇐ ISO. غير المفهوم يبقى كما هو ليظهر خطأ السطر */
export function excelDate(value: unknown, date1904 = false): string {
  if (typeof value === "number" && value > 0 && value < 2958466) return new Date(Math.round((Math.floor(value) + (date1904 ? 1462 : 0) - 25569) * 86400000)).toISOString().slice(0, 10)
  const text = String(value ?? "").trim().replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/), local = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/)
  const parts = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[2], local[1]] : null
  if (!parts) return text
  const result = `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`
  const parsed = new Date(`${result}T00:00:00Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result ? text : result
}

export function ExcelImportDialog({ open, lookups, onClose, onDone }: { open: boolean; lookups: Lookups; onClose: () => void; onDone: (message: string) => void }) {
  const branches = lookups.branches.filter(row => row.current)
  const [options, setOptions] = useState<Row>({})
  const [lines, setLines] = useState<Row[]>([])
  const [checks, setChecks] = useState<Map<string, Check>>(new Map())
  const [saved, setSaved] = useState<Map<string, string>>(new Map())
  const [fileName, setFileName] = useState("")
  const [checking, setChecking] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const fileRef = useRef<HTMLInputElement>(null)
  const sequence = useRef(0)
  const saving = progress !== null
  const set = (patch: Row) => setOptions(current => ({ ...current, ...patch }))

  useEffect(() => {
    if (!open) return
    setLines([]); setChecks(new Map()); setSaved(new Map()); setFileName(""); setError(""); setNotice("")
    setOptions({ branch_id: branches[0] ? Number(branches[0].id) : null, opening_date: `${Number(today().slice(0, 4)) - 1}-12-31`, credit_account_id: null, post_journal: true, activate: true })
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const pending = useMemo(() => lines.filter(line => !saved.has(line.key)), [lines, saved])
  const check = async () => {
    const current = ++sequence.current
    if (!pending.length || !options.opening_date) { setChecks(new Map()); setChecking(false); return }
    setChecking(true)
    try {
      const data = await api<{ rows: Check[] }>("/api/fixed-assets/import", { method: "POST", json: { action: "check", ...options, rows: pending } })
      if (current === sequence.current) setChecks(new Map(data.rows.map(row => [row.key, row])))
    } catch (reason) {
      if (current === sequence.current) setError(reason instanceof Error ? reason.message : tr("تعذر فحص الأسطر"))
    } finally {
      if (current === sequence.current) setChecking(false)
    }
  }
  useEffect(() => {
    if (!open || saving) return
    const timer = setTimeout(() => void check(), 450)
    return () => clearTimeout(timer)
  }, [open, saving, pending, options.opening_date, options.branch_id]) // eslint-disable-line react-hooks/exhaustive-deps

  const downloadTemplate = async () => {
    const XLSX = await import("xlsx")
    const sheet = XLSX.utils.aoa_to_sheet([COLUMNS.map(column => tr(column.label) + (column.required ? " *" : ""))])
    sheet["!cols"] = COLUMNS.map(column => ({ wch: Math.round(column.width / 7) }))
    // القيم المعرّفة في الشركة، لتُنسخ كما هي
    const lists = [lookups.categories.filter(row => Number(row.status) === 1), lookups.locations, lookups.costCenters, lookups.employees].map(list => list.map(row => row.name))
    const help = XLSX.utils.aoa_to_sheet([
      [tr("التصنيف"), tr("الموقع"), tr("مركز التكلفة"), tr("الموظف المسؤول"), tr("طريقة الإهلاك")],
      ...Array.from({ length: Math.max(3, ...lists.map(list => list.length)) }, (_, index) => [...lists.map(list => list[index] ?? ""), [tr("قسط ثابت"), tr("قسط متناقص"), tr("بدون")][index] ?? ""]),
    ])
    help["!cols"] = Array.from({ length: 5 }, () => ({ wch: 24 }))
    const book = XLSX.utils.book_new()
    book.Workbook = { Views: [{ RTL: appDir() === "rtl" }] }
    XLSX.utils.book_append_sheet(book, sheet, tr("الأصول"))
    XLSX.utils.book_append_sheet(book, help, tr("القيم المعرفة"))
    XLSX.writeFile(book, `${tr("نموذج استيراد الأصول الثابتة")}.xlsx`)
  }

  const readFile = async (file: File) => {
    setError(""); setNotice("")
    try {
      const XLSX = await import("xlsx")
      const book = XLSX.read(await file.arrayBuffer(), { type: "array" })
      const matrix = XLSX.utils.sheet_to_json<any[]>(book.Sheets[book.SheetNames[0]], { header: 1, defval: "", raw: true, blankrows: false })
      const names = COLUMNS.map(column => [column.label, tr(column.label), ...(column.aliases ?? [])].map(headerKey))
      // العناوين قد يسبقها اسم الشركة أو عنوان التقرير
      const top = matrix.slice(0, 15).findIndex(row => row.filter(cell => names.some(list => list.includes(headerKey(cell)))).length >= 3)
      if (top < 0) throw new Error(tr("لم نجد عناوين الأعمدة في الملف. نزّل النموذج وانسخ بياناتك إليه."))
      const at = names.map(list => matrix[top].findIndex(cell => list.includes(headerKey(cell))))
      const missing = COLUMNS.filter((column, index) => column.required && at[index] < 0).map(column => tr(column.label))
      if (missing.length) throw new Error(tr("أعمدة ناقصة في الملف: {0}", missing.join("، ")))
      const ignored = matrix[top].filter((cell, index) => String(cell).trim() && !at.includes(index))
      const date1904 = Boolean(book.Workbook?.WBProps?.date1904)
      const read = matrix.slice(top + 1).map((row, index) => Object.assign({ key: `r${index}` }, Object.fromEntries(COLUMNS.map((column, position) => {
        const value = at[position] < 0 ? "" : row[at[position]]
        return [column.key, column.type === "date" ? excelDate(value, date1904) : String(value ?? "").trim()]
      })))).filter((row: Row) => COLUMNS.some(column => row[column.key]))
      if (!read.length) throw new Error(tr("لا توجد بيانات في الورقة الأولى من الملف"))
      if (read.length > 5000) throw new Error(tr("الملف أكبر من 5000 سطر — قسّمه إلى أكثر من ملف"))
      setSaved(new Map()); setChecks(new Map()); setLines(read); setFileName(file.name)
      if (ignored.length) setNotice(tr("أعمدة غير معروفة لم تُقرأ: {0}", ignored.join("، ")))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("تعذر قراءة الملف"))
    } finally {
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  const bad = pending.filter(line => checks.get(line.key)?.errors.length)
  const good = pending.filter(line => checks.get(line.key)?.errors.length === 0)
  const totals = good.reduce((sum, line) => { const row = checks.get(line.key)!; return { accumulated: sum.accumulated + n(row.accumulated), net: sum.net + n(row.net) } }, { accumulated: 0, net: 0 })

  const save = async () => {
    setError("")
    if (!options.branch_id) return setError(tr("اختر الفرع"))
    if (!options.opening_date) return setError(tr("تاريخ الأرصدة الافتتاحية مطلوب"))
    if (!pending.length) return setError(tr("ارفع ملف الأصول أولاً"))
    if (checking || checks.size < pending.length) return setError(tr("انتظر انتهاء فحص الأسطر ثم احفظ"))
    if (bad.length) return setError(tr("صحّح الأسطر التي بها أخطاء أو احذفها أولاً ({0})", bad.length))
    if (options.post_journal && !options.credit_account_id) return setError(tr("اختر حساب الأرصدة الافتتاحية (الطرف الدائن)"))
    const rows = [...good]
    const done = new Map(saved)
    setProgress(0)
    try {
      for (let index = 0; index < rows.length; index += BATCH) {
        const result = await api<{ created: { key: string; asset_no: string }[] }>("/api/fixed-assets/import", { method: "POST", json: { action: "save", ...options, rows: rows.slice(index, index + BATCH) } })
        result.created.forEach(row => done.set(row.key, row.asset_no))
        setProgress(Math.min(rows.length, index + BATCH))
      }
      setProgress(null)
      onDone(options.activate ? tr("تم استيراد {0} أصل وتفعيلها", rows.length) : tr("تم استيراد {0} أصل كمسودات", rows.length))
    } catch (reason) {
      setSaved(done)
      setProgress(null)
      setError((reason instanceof Error ? reason.message : tr("تعذر استيراد الأصول")) + (done.size ? ` — ${tr("حُفظ {0} أصل قبل التوقف؛ الباقي لم يُحفظ", done.size)}` : ""))
    }
  }

  const close = () => { if (saving) return; if (saved.size) onDone(tr("تم استيراد {0} أصل", saved.size)); else onClose() }

  return <Dialog open={open} onOpenChange={next => { if (!next) close() }}>
    <DialogContent dir={appDir()} className="flex h-[94dvh] w-[97vw] max-w-[1500px] flex-col overflow-hidden sm:max-w-[1500px]" onInteractOutside={event => event.preventDefault()}>
      <DialogHeader>
        <DialogTitle>{tr("استيراد الأصول من Excel")}</DialogTitle>
        <DialogDescription>{tr("للأصول الموجودة قبل بدء العمل على النظام: تدخل بتكلفتها وإهلاكها المتراكم، ويستمر الإهلاك من الشهر التالي لتاريخ الرصيد.")}</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label={tr("الفرع")} htmlFor="fa-imp-branch" required><FormSelect id="fa-imp-branch" value={options.branch_id} options={toOptions(branches, row => row.name)} onChange={value => set({ branch_id: value })} /></Field>
          <Field label={tr("تاريخ الأرصدة الافتتاحية")} htmlFor="fa-imp-date" required hint={tr("تاريخ القيد، والإهلاك المتراكم محسوب حتى نهايته")}><Input id="fa-imp-date" type="date" value={options.opening_date ?? ""} onChange={event => set({ opening_date: event.target.value })} /></Field>
          <Field label={tr("حساب الأرصدة الافتتاحية (الدائن)")} required={options.post_journal} className="sm:col-span-2">
            <AccountField value={options.credit_account_id} disabled={!options.post_journal} onChange={value => set({ credit_account_id: value })} />
          </Field>
          <label className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm font-semibold sm:col-span-2"><span>{tr("إنشاء قيود الأرصدة الافتتاحية")}<small className="block font-normal text-slate-500">{tr("أوقفه إذا كانت أرصدة الأصول والإهلاك مسجلة في الحسابات مسبقاً، حتى لا تتكرر")}</small></span><Switch checked={options.post_journal !== false} onCheckedChange={value => set({ post_journal: value })} /></label>
          <label className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm font-semibold sm:col-span-2"><span>{tr("تفعيل الأصول مباشرة")}<small className="block font-normal text-slate-500">{tr("بدون تفعيل تُحفظ مسودات للمراجعة، بلا قيد ولا إهلاك")}</small></span><Switch checked={options.activate !== false} onCheckedChange={value => set({ activate: value })} /></label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => void downloadTemplate()}><Download className="me-2 h-4 w-4" />{tr("تنزيل النموذج")}</Button>
          <Button type="button" disabled={saving} onClick={() => fileRef.current?.click()}><Upload className="me-2 h-4 w-4" />{tr("رفع ملف Excel")}</Button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) void readFile(file) }} />
          {fileName && <span className="truncate text-sm text-slate-500">{fileName}</span>}
          {checking && <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />}
          {lines.length > 0 && <div className="ms-auto flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span>{tr("الأسطر")}: <b>{lines.length}</b></span>
            {bad.length > 0 && <span className="text-red-600">{tr("بها أخطاء")}: <b>{bad.length}</b></span>}
            <span>{tr("التكلفة")}: <b dir="ltr">{money(totals.accumulated + totals.net)}</b></span>
            <span>{tr("المتراكم")}: <b dir="ltr">{money(totals.accumulated)}</b></span>
            <span>{tr("الصافي")}: <b dir="ltr">{money(totals.net)}</b></span>
          </div>}
        </div>
        {error && <Alert variant="destructive" className="border-rose-200 bg-rose-50 text-rose-700"><AlertDescription>{error}</AlertDescription></Alert>}
        {notice && <Alert className="border-amber-200 bg-amber-50 text-amber-800"><AlertDescription>{notice}</AlertDescription></Alert>}
        {!lines.length ? <div className="rounded-xl border border-dashed py-14 text-center text-sm text-slate-500">
          <FileSpreadsheet className="mx-auto mb-2 h-10 w-10 text-slate-300" />{tr("نزّل النموذج، عبّئ سطراً لكل أصل، ثم ارفعه. الأعمدة المعلّمة بنجمة إجبارية.")}
        </div> : <div className="max-h-[56dvh] overflow-auto rounded-xl border">
          <table className="w-max min-w-full text-sm">
            <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800"><tr>
              <th className="px-2 py-2 text-center text-xs">#</th><th className="min-w-[260px] px-2 py-2 text-start text-xs">{tr("النتيجة")}</th>
              {COLUMNS.map(column => <th key={column.key} className="whitespace-nowrap px-2 py-2 text-start text-xs font-bold" style={{ minWidth: column.width }}>{tr(column.label)}{column.required && <span className="text-rose-500"> *</span>}</th>)}<th />
            </tr></thead>
            <tbody>{lines.slice(0, 300).map((line, index) => {
              const result = checks.get(line.key), number = saved.get(line.key)
              return <tr key={line.key} className={cn("border-t align-top", number ? "opacity-60" : result?.errors.length ? "bg-rose-50/70 dark:bg-rose-950/20" : "")}>
                <td className="px-2 py-2 text-center text-xs text-slate-500">{index + 1}</td>
                <td className="max-w-[320px] px-2 py-2 text-xs leading-5">
                  {number ? <b>{tr("تم الحفظ")} {number}</b> : !result ? "…" : <>
                    {result.errors.map(message => <div key={message} className="flex gap-1 text-red-600"><AlertTriangle className="mt-1 h-3 w-3 shrink-0" />{translateText(message)}</div>)}
                    {!result.errors.length && <div className="flex gap-1 font-semibold text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="mt-1 h-3 w-3 shrink-0" />{tr("القيمة الدفترية {0}", money(result.net))}</div>}
                    {result.warnings.map(item => <div key={item.text} className="text-amber-700 dark:text-amber-400">{tr(item.text, ...item.args)}</div>)}
                  </>}
                </td>
                {COLUMNS.map(column => <td key={column.key} className="p-1"><Input className="h-8 text-xs" type={column.type === "date" && (!line[column.key] || /^\d{4}-\d{2}-\d{2}$/.test(line[column.key])) ? "date" : "text"} inputMode={column.type === "number" ? "decimal" : undefined} dir={column.type ? "ltr" : undefined}
                  aria-label={`${tr(column.label)} ${index + 1}`} disabled={Boolean(number) || saving} value={line[column.key] ?? ""} onChange={event => { const value = event.target.value; setLines(current => current.map(row => row.key === line.key ? { ...row, [column.key]: value } : row)) }} /></td>)}
                <td className="p-1">{!number && <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-red-600" aria-label={tr("حذف السطر")} disabled={saving} onClick={() => setLines(current => current.filter(row => row.key !== line.key))}><Trash2 className="h-4 w-4" /></Button>}</td>
              </tr>
            })}</tbody>
          </table>
          {lines.length > 300 && <p className="border-t p-3 text-center text-xs text-slate-500">{tr("يُعرض أول 300 سطر من {0}، وتُفحص وتُحفظ كلها.", lines.length)}</p>}
        </div>}
      </div>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={close} disabled={saving}>{tr("إغلاق")}</Button>
        <Button onClick={() => void save()} disabled={saving}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{saving ? tr("جاري الحفظ {0} من {1}", progress ?? 0, good.length) : tr("حفظ الأصول")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
