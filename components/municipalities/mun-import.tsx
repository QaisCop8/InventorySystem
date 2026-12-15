"use client"

import { tr, appDir } from "@/lib/i18n"
import { useRef, useState } from "react"
import { Download, FileSpreadsheet, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { errorText, munPost, useMunSetup } from "@/components/municipalities/mun-shared"

// استيراد المشتركين والعدادات من Excel (أعمدة شاشة الشامل CountersFomExcel + بيانات المواطن):
// لكل سطر: المواطن (بالهوية) ← اشتراك بالخدمة ← عداد يُركَّب ويُوصل. كل سطر في معاملة مستقلة فلا يوقف سطرٌ خاطئ البقية.
type Result = { row: number; ok: boolean; message: string }
const normalize = (value: unknown) => String(value ?? "").replace(/[\s_*:]/g, "").toLowerCase()
const isoFromCell = (value: unknown) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const local = new Date(value.getTime() - value.getTimezoneOffset() * 60_000)
    return local.toISOString().slice(0, 10)
  }
  return String(value ?? "").trim()
}

export default function MunImport() {
  const { setup, setupError } = useMunSetup()
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [fileName, setFileName] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<Result[] | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const columns = setup.import_columns

  const downloadTemplate = async () => {
    const XLSX = await import("xlsx")
    const book = XLSX.utils.book_new()
    const sheet = XLSX.utils.aoa_to_sheet([columns.map((column) => tr(column.label))])
    XLSX.utils.book_append_sheet(book, sheet, tr("المشتركون"))
    const services = XLSX.utils.aoa_to_sheet([[tr("رمز الخدمة"), tr("الخدمة")], ...setup.services.map((service) => [service.code, service.name])])
    XLSX.utils.book_append_sheet(book, services, tr("الخدمات"))
    const categories = XLSX.utils.aoa_to_sheet([[tr("الفئة")], ...setup.categories.map((cat) => [cat.name])])
    XLSX.utils.book_append_sheet(book, categories, tr("الفئات"))
    XLSX.writeFile(book, `${tr("نموذج استيراد المشتركين")}.xlsx`)
  }

  const readFile = async (file: File) => {
    setError(""); setResults(null); setRows([]); setFileName(file.name)
    try {
      const XLSX = await import("xlsx")
      const book = XLSX.read(await file.arrayBuffer(), { cellDates: true })
      const sheet = book.Sheets[book.SheetNames[0]]
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: true })
      if (matrix.length < 2) throw new Error(tr("الملف لا يحتوي أسطراً"))
      // الأعمدة تُطابق بالعنوان العربي أو المترجم أو بالمفتاح
      const header = (matrix[0] || []).map(normalize)
      const indexOf = new Map<string, number>()
      for (const column of columns) {
        const index = header.findIndex((cell) => cell === normalize(column.label) || cell === normalize(tr(column.label)) || cell === normalize(column.key))
        if (index >= 0) indexOf.set(column.key, index)
      }
      const missing = ["citizen_name", "service_code", "category"].filter((key) => !indexOf.has(key))
      if (missing.length) throw new Error(tr("أعمدة إجبارية غير موجودة: {0}", missing.map((key) => tr(columns.find((column) => column.key === key)?.label || key)).join("، ")))
      const parsed = matrix.slice(1)
        .filter((line) => line.some((cell) => String(cell ?? "").trim() !== ""))
        .map((line) => Object.fromEntries([...indexOf.entries()].map(([key, index]) => [key, key === "installed_at" ? isoFromCell(line[index]) : line[index] instanceof Date ? isoFromCell(line[index]) : line[index]])))
      setRows(parsed)
    } catch (cause) { setError(errorText(cause, tr("تعذر قراءة الملف"))) }
  }

  const runImport = async () => {
    setBusy(true); setError("")
    try {
      const body = await munPost<{ created: number; failed: number; results: Result[] }>({ action: "import", rows })
      setResults(body.results)
    } catch (cause) { setError(errorText(cause, tr("تعذر الاستيراد"))) } finally { setBusy(false) }
  }

  const okCount = results?.filter((row) => row.ok).length || 0
  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("استيراد المشتركين والعدادات")} icon={FileSpreadsheet} category={tr("البلديات")}
        subtitle={tr("من ملف Excel: المواطن، الاشتراك بالخدمة، العداد وقراءته — يُنشأ حساب المشترك ويُركَّب العداد ويُوصل آلياً")} />
      <FormErrorMessages error={error || setupError} />
      <section className="grid gap-3 rounded-2xl border bg-white p-4 dark:bg-slate-950">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void downloadTemplate()} disabled={!columns.length}><Download className="me-2 h-4 w-4" />{tr("تنزيل النموذج")}</Button>
          <Button variant="outline" onClick={() => inputRef.current?.click()}><Upload className="me-2 h-4 w-4" />{tr("اختيار ملف Excel")}</Button>
          <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void readFile(file) }} />
          <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={!rows.length || busy} onClick={() => void runImport()}>
            {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="me-2 h-4 w-4" />}{tr("استيراد {0} سطر", rows.length)}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{tr("الأعمدة الإجبارية: اسم المواطن، رمز الخدمة، الفئة. رقم الهوية يربط الأسطر بنفس المواطن. رقم الاشتراك فارغ = تلقائي. العداد يُنشأ إن لم يكن موجوداً بنوع العداد المذكور أو أول نوع للخدمة.")}</p>
        {fileName && <p className="text-sm font-semibold">{fileName} — {tr("{0} سطر جاهز للاستيراد", rows.length)}</p>}
      </section>
      {results && <VoucherStats stats={[
        { label: tr("تم استيرادها"), value: String(okCount) },
        { label: tr("فشلت"), value: String(results.length - okCount) },
      ]} />}
      {results
        ? <ReportGrid rows={results} exportFileName={tr("نتيجة استيراد المشتركين")} rowClassName={(row: Result) => (row.ok ? undefined : "text-rose-700")}
            columns={[
              { key: "row", label: tr("السطر"), width: 70, type: "number", decimals: 0 },
              { key: "ok", label: tr("النتيجة"), width: 90, value: (row: Result) => (row.ok ? tr("تم") : tr("خطأ")) },
              { key: "message", label: tr("التفاصيل"), width: "*" },
            ]} />
        : rows.length > 0 && <ReportGrid rows={rows} exportFileName={tr("معاينة الاستيراد")} showSerial
            columns={columns.map((column) => ({ key: column.key, label: tr(column.label), width: 130 }))} />}
    </div>
  )
}
