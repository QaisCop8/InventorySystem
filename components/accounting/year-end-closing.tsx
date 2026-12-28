"use client"
import { tr, appDir } from "@/lib/i18n"
import { amountFractionOptions } from "@/lib/decimals"

import { confirmYesNo } from "@/components/ui/confirm-host"
import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, ArrowLeft, ArrowRight, CalendarCheck2, CheckCircle2, History, Loader2, Lock, RefreshCw, Undo2, XCircle } from "lucide-react"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { useToast } from "@/hooks/use-toast"

// معالج إقفال السنة المالية: الإعداد ← الفحوصات ← معاينة قيد الإقفال ← التنفيذ.
// القيد يصفّر الإيرادات والمصروفات إلى حساب الأرباح المدورة (لكل فرع)، ثم تُقفل السنة في إقفال الفترات.

type Check = { key: string; level: "error" | "warning" | "ok"; title: string; detail?: string }
type BranchPreview = { branch_id: number; branch_name: string; net: number; revenue: number; expenses: number; net_result: number; lines: { key: string; account_id: number; code: string; name: string; balance: number; cost_center_ids: number[]; cost_center_names: string[] }[] }
type Preview = {
  year: number; from: string; to: string; checks: Check[]; can_close: boolean
  revenue: number; expenses: number; net_result: number; branches: BranchPreview[]
  balance_sheet: { accounts: number; debit: number; credit: number }
}
type Closing = {
  id: number; fiscal_year: number; net_result: number; status: number; note: string | null; created_by: string | null; created_at: string
  reversed_at: string | null; retained_code: string | null; retained_name: string | null; journal_codes: string | null
}

const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", amountFractionOptions())
const STEPS = ["الإعداد", "الفحوصات", "قيد الإقفال", "التنفيذ"]

async function api<T = any>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
  return data as T
}

export default function YearEndClosing() {
  const { toast } = useToast()
  const [step, setStep] = useState(0)
  const [closings, setClosings] = useState<Closing[]>([])
  const [years, setYears] = useState<number[]>([])
  const [year, setYear] = useState(new Date().getFullYear() - 1)
  const [retainedId, setRetainedId] = useState("")
  const [lockYear, setLockYear] = useState(true)
  const [advanceYear, setAdvanceYear] = useState(false)
  const [note, setNote] = useState("")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ journals: { code: string; branch_name: string }[]; net_result: number } | null>(null)

  const loadHistory = useCallback(async (initial = false) => {
    try {
      const data = await api<{ closings: Closing[]; years: number[]; suggested_year: number; default_retained_account_id: number | null }>("/api/year-end-closing")
      setClosings(data.closings || []); setYears(data.years || [])
      if (initial) {
        if (data.suggested_year) setYear(data.suggested_year)
        if (data.default_retained_account_id) setRetainedId(String(data.default_retained_account_id))
      }
    } catch (error) {
      toast({ title: tr("خطأ"), description: error instanceof Error ? error.message : "", variant: "destructive" })
    }
  }, [toast])
  useEffect(() => { void loadHistory(true) }, [loadHistory])

  const runPreview = async () => {
    setLoading(true)
    try {
      const data = await api<Preview>(`/api/year-end-closing?year=${year}&retained_account_id=${Number(retainedId) || ""}`)
      setPreview(data); setStep(1)
    } catch (error) {
      toast({ title: tr("تعذر الفحص"), description: error instanceof Error ? error.message : "", variant: "destructive" })
    } finally { setLoading(false) }
  }

  const execute = async () => {
    if (!preview) return
    if (!(await confirmYesNo(tr("إقفال السنة المالية {0}؟ سيُنشأ قيد الإقفال{1}.", year, lockYear ? " وتُقفل كل سندات السنة" : "")))) return
    setRunning(true)
    try {
      const data = await api<{ journals: { code: string; branch_name: string }[]; net_result: number }>("/api/year-end-closing", {
        method: "POST", body: JSON.stringify({ year, retained_account_id: Number(retainedId), lock_year: lockYear, advance_working_year: advanceYear, note }),
      })
      setResult(data); setStep(3)
      toast({ title: tr("تم إقفال السنة {0}", year) })
      void loadHistory()
    } catch (error) {
      toast({ title: tr("تعذر الإقفال"), description: error instanceof Error ? error.message : "", variant: "destructive" })
    } finally { setRunning(false) }
  }

  const reverse = async (row: Closing) => {
    if (!(await confirmYesNo(tr("التراجع عن إقفال السنة {0}؟ ستُلغى قيود الإقفال ({1}) ويُفتح قفل السنة.", row.fiscal_year, row.journal_codes || "")))) return
    try {
      await api("/api/year-end-closing", { method: "PATCH", body: JSON.stringify({ id: row.id, action: "reverse" }) })
      toast({ title: tr("تم التراجع عن إقفال {0}", row.fiscal_year) })
      void loadHistory()
    } catch (error) {
      toast({ title: tr("تعذر التراجع"), description: error instanceof Error ? error.message : "", variant: "destructive" })
    }
  }

  const restart = () => { setStep(0); setPreview(null); setResult(null) }
  const yearOptions = [...new Set([...years, new Date().getFullYear(), new Date().getFullYear() - 1])].sort((a, b) => b - a)
  const errors = preview?.checks.filter((check) => check.level === "error").length || 0
  const warnings = preview?.checks.filter((check) => check.level === "warning").length || 0

  return (
    <div dir={appDir()} className="space-y-5 p-3 md:p-6">
      <VoucherListHero
        icon={CalendarCheck2}
        category={tr("أدوات")}
        title={tr("إقفال السنة المالية")}
        subtitle={tr("يرحّل صافي الإيرادات والمصروفات إلى حساب الأرباح المدورة، ويقفل سندات السنة، وتنتقل أرصدة الميزانية للسنة الجديدة.")}
        actions={<Button variant="outline" onClick={() => void loadHistory()} className="border-white/30 bg-white/15 text-white hover:bg-white/25 hover:text-white"><RefreshCw className="me-2 h-4 w-4" />{tr("تحديث")}</Button>}
      />

      {/* شريط الخطوات */}
      <div className="grid grid-cols-4 gap-2">
        {STEPS.map((label, index) => (
          <div key={label} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${index === step ? "border-emerald-700 bg-emerald-100 font-bold text-emerald-900 ring-1 ring-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-100" : index < step ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "bg-white text-slate-400"}`}>
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${index < step ? "bg-emerald-500 text-white" : index === step ? "bg-emerald-600 text-white" : "bg-slate-200"}`}>{index < step ? "✓" : index + 1}</span>
            <span className="truncate">{label}</span>
          </div>
        ))}
      </div>

      {step === 0 && (
        <Card>
          <CardContent className="grid gap-4 pt-5 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{tr("السنة المالية")}</Label>
              <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={year} onChange={(event) => setYear(Number(event.target.value))}>
                {yearOptions.map((value) => <option key={value} value={value}>{value}{closings.some((row) => row.fiscal_year === value && Number(row.status) !== 3) ? tr(" (مقفلة)") : ""}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">{tr("الفترة: ")}{year}-01-01 ← {year}{tr("-12-31 — قيد الإقفال بتاريخ ")}{year}-12-31</p>
            </div>
            <div className="space-y-1.5">
              <AutoCompleteAccount label={tr("حساب الأرباح المدورة (حقوق الملكية)")} value={retainedId} valueMode="id" onValueChange={setRetainedId} showCostCenterButton={false} placeholder={tr("كود الحساب")} />
            </div>
            <label className="flex items-start gap-2 rounded-xl border p-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={lockYear} onChange={(event) => setLockYear(event.target.checked)} />
              <span><b>{tr("إقفال سندات السنة")}</b><span className="block text-xs text-muted-foreground">{tr("يمنع إضافة/تعديل/ترحيل/حذف أي سند بتاريخ داخل السنة لكل الفروع (يظهر في إقفال الفترات)")}</span></span>
            </label>
            <label className="flex items-start gap-2 rounded-xl border p-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={advanceYear} onChange={(event) => setAdvanceYear(event.target.checked)} />
              <span><b>{tr("فتح السنة الجديدة ")}{year + 1}</b><span className="block text-xs text-muted-foreground">{tr("تحويل سنة العمل في الإعدادات العامة إلى ")}{year + 1}{tr(" (كل الأشهر مفتوحة)")}</span></span>
            </label>
            <div className="space-y-1.5 md:col-span-2"><Label>{tr("ملاحظة")}</Label><Input value={note} onChange={(event) => setNote(event.target.value)} placeholder={tr("اختياري")} /></div>
            <div className="flex justify-end md:col-span-2">
              <Button onClick={() => void runPreview()} disabled={loading || !retainedId}>
                {loading ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}{tr("فحص السنة")}<ArrowLeft className="ms-2 h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 1 && preview && (
        <Card>
          <CardContent className="space-y-3 pt-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <Stat label={tr("الإيرادات")} value={money(preview.revenue)} tone="emerald" />
              <Stat label={tr("المصروفات")} value={money(preview.expenses)} tone="rose" />
              <Stat label={preview.net_result >= 0 ? tr("صافي الربح") : tr("صافي الخسارة")} value={money(Math.abs(preview.net_result))} tone={preview.net_result >= 0 ? "indigo" : "amber"} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {preview.branches.map((branch) => (
                <div key={branch.branch_id} className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-3">
                  <div className="mb-2 font-bold">{branch.branch_name}</div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div><span className="block text-muted-foreground">{tr("الإيرادات")}</span><b className="font-mono">{money(branch.revenue)}</b></div>
                    <div><span className="block text-muted-foreground">{tr("المصروفات")}</span><b className="font-mono">{money(branch.expenses)}</b></div>
                    <div><span className="block text-muted-foreground">{tr("الصافي")}</span><b className="font-mono">{money(Math.abs(branch.net_result))} {branch.net_result >= 0 ? tr("ربح") : tr("خسارة")}</b></div>
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              {preview.checks.map((check) => (
                <div key={check.key} className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm ${check.level === "error" ? "border-rose-200 bg-rose-50" : check.level === "warning" ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50/60"}`}>
                  {check.level === "error" ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" /> : check.level === "warning" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />}
                  <div><div className="font-semibold">{check.title}</div>{check.detail && <div className="text-xs text-slate-600">{check.detail}</div>}</div>
                </div>
              ))}
            </div>
            <div className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
              {tr("أرصدة الميزانية المنقولة للسنة الجديدة: ")}<b>{preview.balance_sheet.accounts}</b>{tr(" حساب — مدين ")}<b className="font-mono">{money(preview.balance_sheet.debit)}</b>{tr(" / دائن ")}<b className="font-mono">{money(preview.balance_sheet.credit)}</b>{tr(" (تنتقل تلقائياً؛ لا حاجة لقيد افتتاحي)")}
            </div>
            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(0)}><ArrowRight className="me-2 h-4 w-4" />{tr("رجوع")}</Button>
              <Button onClick={() => setStep(2)} disabled={!preview.can_close}>
                {errors ? tr("{0} مانع", errors) : warnings ? tr("متابعة رغم {0} تنبيه", warnings) : tr("متابعة")}<ArrowLeft className="ms-2 h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 2 && preview && (
        <Card>
          <CardContent className="space-y-4 pt-5">
            <p className="text-sm text-muted-foreground">{tr("قيد إقفال لكل فرع بتاريخ ")}<b className="font-mono">{preview.to}</b>{tr(" بعملة الأساس: الحسابات المدينة (مصروفات) تُقفل دائناً والدائنة (إيرادات) مديناً، والفرق لحساب الأرباح المدورة.")}</p>
            {preview.branches.map((bucket) => (
              <div key={bucket.branch_id} className="overflow-hidden rounded-xl border">
                <div className="flex items-center justify-between bg-slate-50 px-3 py-2 text-sm">
                  <b>{bucket.branch_name}</b>
                  <span>{bucket.net <= 0 ? tr("ربح") : tr("خسارة")}: <b className="font-mono">{money(Math.abs(bucket.net))}</b></span>
                </div>
                <div className="max-h-72 overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-white text-xs text-slate-500"><tr><th className="p-2 text-start">{tr("الحساب")}</th><th className="p-2 text-start">{tr("مراكز التكلفة")}</th><th className="p-2 text-end">{tr("مدين")}</th><th className="p-2 text-end">{tr("دائن")}</th></tr></thead>
                    <tbody>
                      {bucket.lines.map((line) => (
                        <tr key={line.key} className="border-t">
                          <td className="p-2"><span className="font-mono text-xs text-muted-foreground">{line.code}</span> {line.name}</td>
                          <td className="p-2 text-xs">{line.cost_center_names.length ? line.cost_center_names.map((name) => <span key={name} className="me-1 inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">{name}</span>) : <span className="text-muted-foreground">—</span>}</td>
                          <td className="p-2 text-end font-mono">{line.balance < 0 ? money(-line.balance) : ""}</td>
                          <td className="p-2 text-end font-mono">{line.balance > 0 ? money(line.balance) : ""}</td>
                        </tr>
                      ))}
                      <tr className="border-t bg-emerald-50/60 font-semibold">
                        <td className="p-2">{tr("الأرباح المدورة")}</td>
                        <td className="p-2 text-end font-mono">{bucket.net > 0 ? money(bucket.net) : ""}</td>
                        <td className="p-2 text-end font-mono">{bucket.net < 0 ? money(-bucket.net) : ""}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(1)}><ArrowRight className="me-2 h-4 w-4" />{tr("رجوع")}</Button>
              <Button onClick={() => void execute()} disabled={running}>
                {running ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Lock className="me-2 h-4 w-4" />}{tr("إقفال السنة ")}{year}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 3 && result && (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <CheckCircle2 className="h-12 w-12 text-emerald-500" />
            <div className="text-lg font-bold">{tr("تم إقفال السنة المالية ")}{year}</div>
            <div className="text-sm text-muted-foreground">
              {result.net_result >= 0 ? tr("صافي الربح") : tr("صافي الخسارة")} <b className="font-mono">{money(Math.abs(result.net_result))}</b>{tr(" رُحّل لحساب الأرباح المدورة — القيود: ")}{result.journals.map((journal) => `${journal.code} (${journal.branch_name})`).join("، ")}
            </div>
            <Button variant="outline" onClick={restart}>{tr("إقفال سنة أخرى")}</Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0">
          <div className="flex items-center gap-2 border-b px-4 py-2.5 font-bold"><History className="h-4 w-4" />{tr("سجل الإقفالات")}</div>
          {closings.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">{tr("لم تُقفل أي سنة بعد")}</div> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3 text-start">{tr("السنة")}</th><th className="p-3 text-end">{tr("النتيجة")}</th><th className="p-3 text-start">{tr("الأرباح المدورة")}</th><th className="p-3 text-start">{tr("القيود")}</th><th className="p-3 text-start">{tr("بواسطة")}</th><th className="p-3 text-center">{tr("الحالة")}</th><th className="p-3" /></tr></thead>
                <tbody>
                  {closings.map((row) => {
                    const active = Number(row.status) !== 3
                    return (
                      <tr key={row.id} className={`border-t ${active ? "" : "text-slate-400"}`}>
                        <td className="p-3 font-mono font-bold">{row.fiscal_year}</td>
                        <td className={`p-3 text-end font-mono ${Number(row.net_result) >= 0 ? "text-emerald-700" : "text-rose-700"}`}>{Number(row.net_result) >= 0 ? tr("ربح ") : tr("خسارة ")}{money(Math.abs(Number(row.net_result)))}</td>
                        <td className="p-3">{row.retained_code} - {row.retained_name}</td>
                        <td className="p-3 font-mono text-xs">{row.journal_codes || "—"}</td>
                        <td className="p-3 text-xs">{row.created_by || "—"}<div className="text-muted-foreground">{String(row.created_at || "").slice(0, 10)}</div></td>
                        <td className="p-3 text-center">{active
                          ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700">{tr("مقفلة")}</span>
                          : <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-600">{tr("تم التراجع")}</span>}</td>
                        <td className="p-3 text-end">{active && <Button size="sm" variant="outline" className="text-rose-600" onClick={() => void reverse(row)}><Undo2 className="me-1 h-3.5 w-3.5" />{tr("تراجع")}</Button>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone: "emerald" | "rose" | "indigo" | "amber" }) {
  const tones = { emerald: "bg-emerald-50 text-emerald-700", rose: "bg-rose-50 text-rose-700", indigo: "bg-emerald-50 text-emerald-700", amber: "bg-amber-50 text-amber-700" }
  return <div className={`rounded-xl px-4 py-3 ${tones[tone]}`}><div className="text-xs">{label}</div><div className="font-mono text-xl font-bold">{value}</div></div>
}
