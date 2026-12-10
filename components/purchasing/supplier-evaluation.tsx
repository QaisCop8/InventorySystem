"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { Award, CalendarDays, Clock3, FileText, Loader2, Medal, Plus, RotateCcw, Save, Search, ShoppingCart, Star, Trash2, TrendingUp, Trophy, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { normalizeArabicSearch } from "@/lib/arabic-search"

// تقييم الموردين: مؤشرات من الحركات الفعلية (مشتريات/مرتجعات/الالتزام بموعد الطلبيات/الفوز بالعروض) + تقييم يدوي 1–5.
// الحساب lib/supplier-evaluation.ts — الدرجة متوسط المكوّنات المتوفرة فقط.
// 2026-12-10: إعادة تصميم — بطاقات ملخص، شريط فلترة، شريط الدرجة في الجدول، لوحة تفاصيل بحلقة الدرجة، ونافذة التقييم.

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct = (value: unknown) => (value == null ? "—" : `${Number(value).toFixed(1)}%`)
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const CRITERIA: [string, string, string][] = [["quality", "الجودة", "مطابقة المواصفات وسلامة البضاعة"], ["delivery", "التوريد", "الالتزام بالمواعيد والكميات"], ["price", "السعر", "تنافسية الأسعار وشروط الدفع"], ["service", "الخدمة", "التواصل وخدمة ما بعد البيع"]]
const GRADE: Record<string, { badge: string; bar: string; ring: string; label: string }> = {
  A: { badge: "bg-emerald-100 text-emerald-800 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:ring-emerald-900", bar: "bg-emerald-500", ring: "#10b981", label: "ممتاز" },
  B: { badge: "bg-sky-100 text-sky-800 ring-sky-200 dark:bg-sky-950/50 dark:text-sky-200 dark:ring-sky-900", bar: "bg-sky-500", ring: "#0ea5e9", label: "جيد" },
  C: { badge: "bg-amber-100 text-amber-800 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:ring-amber-900", bar: "bg-amber-500", ring: "#f59e0b", label: "مقبول" },
  D: { badge: "bg-rose-100 text-rose-800 ring-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:ring-rose-900", bar: "bg-rose-500", ring: "#f43f5e", label: "ضعيف" },
}
type RatingDraft = { supplier_account_id: string; rating_date: string; quality: string; delivery: string; price: string; service: string; notes: string }
const emptyDraft = (supplierId = ""): RatingDraft => ({ supplier_account_id: supplierId, rating_date: today(), quality: "", delivery: "", price: "", service: "", notes: "" })

function Stars({ value, onChange, size = "md" }: { value: string | number | null; onChange?: (value: string) => void; size?: "sm" | "md" | "lg" }) {
  const cls = size === "lg" ? "h-7 w-7" : size === "sm" ? "h-3.5 w-3.5" : "h-5 w-5"
  return (
    <div className="flex items-center gap-0.5" dir="ltr">
      {[1, 2, 3, 4, 5].map((n) => {
        const icon = <Star className={`${cls} transition ${Number(value) >= n ? "fill-amber-400 text-amber-400" : "text-slate-300 dark:text-slate-600"}`} />
        return onChange
          ? <button key={n} type="button" title={String(n)} className="rounded p-0.5 hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400" onClick={() => onChange(String(value) === String(n) ? "" : String(n))}>{icon}</button>
          : <span key={n}>{icon}</span>
      })}
    </div>
  )
}

function ScoreRing({ score, grade }: { score: number | null; grade?: string }) {
  const tone = GRADE[grade || ""]
  const value = score == null ? 0 : Math.max(0, Math.min(100, Number(score)))
  return (
    <div className="relative grid h-24 w-24 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(${tone?.ring || "#cbd5e1"} ${value * 3.6}deg, rgb(226 232 240 / .7) 0deg)` }}>
      <div className="grid h-[76px] w-[76px] place-items-center rounded-full bg-card text-center">
        <div>
          <div className="text-2xl font-black leading-none">{score == null ? "—" : score}</div>
          <div className="mt-0.5 text-[11px] font-bold text-muted-foreground">{grade ? `${grade} · ${tr(tone?.label || "")}` : tr("لا درجة")}</div>
        </div>
      </div>
    </div>
  )
}

function Kpi({ icon, label, value, hint, tone }: { icon: ReactNode; label: string; value: ReactNode; hint?: string; tone: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border bg-card p-3 shadow-sm">
      <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${tone}`}>{icon}</span>
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-xl font-black leading-tight">{value}</div>
        {hint && <div className="truncate text-[11px] text-muted-foreground">{hint}</div>}
      </div>
    </div>
  )
}

function Metric({ icon, label, value, warn }: { icon: ReactNode; label: string; value: ReactNode; warn?: boolean }) {
  return (
    <div className={`rounded-xl border p-2.5 ${warn ? "border-rose-200 bg-rose-50/60 dark:border-rose-900 dark:bg-rose-950/20" : "bg-muted/30"}`}>
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{icon}{label}</div>
      <div className={`mt-0.5 font-bold ${warn ? "text-rose-600" : ""}`}>{value}</div>
    </div>
  )
}

export default function SupplierEvaluation() {
  const can = useTransactionPermission()
  const canCreate = can("supplier_evaluation", "create", true), canDelete = can("supplier_evaluation", "delete", true)
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`)
  const [to, setTo] = useState(today())
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [gradeFilter, setGradeFilter] = useState("")
  const [selected, setSelected] = useState<any>(null)
  const [ratings, setRatings] = useState<any[]>([])
  const [draft, setDraft] = useState<RatingDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState("")
  const [pendingDelete, setPendingDelete] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch(`/api/purchasing/supplier-evaluation?from=${from}&to=${to}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تحميل تقييم الموردين")))
      const suppliers = (await response.json()).suppliers || []
      setRows(suppliers)
      // تحديث بيانات المورد المحدد بأرقام الفترة الجديدة
      setSelected((current: any) => current ? suppliers.find((row: any) => Number(row.supplier_id) === Number(current.supplier_id)) || current : current)
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر تحميل تقييم الموردين")) } finally { setLoading(false) }
  }, [from, to])
  useEffect(() => { void load() }, [load])

  const loadRatings = async (supplierId: number) => {
    const response = await fetch(`/api/purchasing/supplier-evaluation?ratings=${supplierId}`, { cache: "no-store" })
    setRatings(response.ok ? (await response.json()).ratings || [] : [])
  }
  const select = (row: any) => { setSelected(row); void loadRatings(Number(row.supplier_id)) }
  const openDraft = (supplierId = "") => { setFormError(""); setDraft(emptyDraft(supplierId)) }
  const saveRating = async () => {
    if (!draft) return
    const missing = [!draft.supplier_account_id && tr("المورد"), !CRITERIA.some(([key]) => (draft as any)[key]) && tr("تقييم معيار واحد على الأقل")].filter(Boolean)
    if (missing.length) { setFormError(tr("الحقول المطلوبة: {0}", missing.join("، "))); return }
    setBusy(true); setFormError("")
    try {
      const response = await fetch("/api/purchasing/supplier-evaluation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ التقييم")))
      const supplierId = Number(draft.supplier_account_id)
      setDraft(null); await load()
      if (selected && Number(selected.supplier_id) === supplierId) void loadRatings(supplierId)
    } catch (err) { setFormError(err instanceof Error ? err.message : tr("تعذر حفظ التقييم")) } finally { setBusy(false) }
  }
  const removeRating = async (id: number) => {
    const response = await fetch(`/api/purchasing/supplier-evaluation?id=${id}`, { method: "DELETE" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر حذف التقييم"))); return }
    if (selected) void loadRatings(Number(selected.supplier_id))
    void load()
  }

  const searched = useMemo(() => {
    const needle = normalizeArabicSearch(search)
    return rows.filter((row) => !needle || normalizeArabicSearch(`${row.supplier_code || ""} ${row.supplier_name || ""}`).includes(needle))
  }, [rows, search])
  const filtered = useMemo(() => searched.filter((row) => !gradeFilter || row.grade === gradeFilter), [searched, gradeFilter])
  const stats = useMemo(() => {
    const scored = rows.filter((row) => row.score != null)
    const grades: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 }
    for (const row of scored) if (row.grade in grades) grades[row.grade] += 1
    const purchases = rows.reduce((sum, row) => sum + Number(row.purchases || 0), 0)
    const best = [...scored].sort((a, b) => Number(b.score) - Number(a.score))[0]
    return { count: rows.length, avg: scored.length ? Math.round(scored.reduce((sum, row) => sum + Number(row.score), 0) / scored.length) : null, grades, purchases, best }
  }, [rows])

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      <VoucherListHero title={tr("تقييم الموردين")} category={tr("المشتريات")} icon={Medal} addLabel={tr("تقييم مورد")}
        subtitle={tr("الالتزام بموعد التوريد، نسبة المرتجعات، الفوز بالعروض، والتقييم اليدوي — درجة من 100")}
        onNew={canCreate ? () => openDraft(selected ? str(selected.supplier_id) : "") : undefined} />
      {error && <FormErrorMessages error={error} />}

      {/* بطاقات الملخص */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={<Users className="h-5 w-5" />} tone="bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300" label={tr("موردون في الفترة")} value={stats.count} hint={`${tr("المشتريات")}: ${money(stats.purchases)}`} />
        <Kpi icon={<TrendingUp className="h-5 w-5" />} tone="bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" label={tr("متوسط الدرجة")} value={stats.avg == null ? "—" : `${stats.avg} / 100`} />
        <Kpi icon={<Trophy className="h-5 w-5" />} tone="bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" label={tr("الأفضل أداءً")} value={stats.best ? stats.best.score : "—"} hint={stats.best?.supplier_name} />
        <div className="rounded-2xl border bg-card p-3 shadow-sm">
          <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Award className="h-4 w-4" />{tr("توزيع التصنيف")}</div>
          <div className="grid grid-cols-4 gap-1.5">
            {(["A", "B", "C", "D"] as const).map((grade) => (
              <button key={grade} type="button" onClick={() => setGradeFilter(gradeFilter === grade ? "" : grade)} title={tr(GRADE[grade].label)}
                className={`rounded-lg px-1 py-1.5 text-center ring-1 transition ${GRADE[grade].badge} ${gradeFilter === grade ? "ring-2 ring-offset-1 ring-offset-card" : "opacity-90 hover:opacity-100"}`}>
                <div className="text-lg font-black leading-none">{stats.grades[grade]}</div>
                <div className="text-[10px] font-bold">{grade}</div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* شريط الفلترة */}
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-3 shadow-sm">
        <div className="grid gap-1"><Label className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" />{tr("من تاريخ")}</Label><Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-9 w-40" /></div>
        <div className="grid gap-1"><Label className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" />{tr("إلى تاريخ")}</Label><Input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-9 w-40" /></div>
        <Button size="sm" className="h-9" data-report-apply onClick={() => void load()}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{tr("عرض")}</Button>
        <div className="relative min-w-[220px] flex-1"><Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث باسم المورد أو رقمه")} className="h-9 ps-8" /></div>
        {gradeFilter && <Button size="sm" variant="outline" className="h-9" onClick={() => setGradeFilter("")}><RotateCcw className="h-4 w-4" />{tr("كل التصنيفات")}</Button>}
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[1fr_380px]">
        {/* جدول الموردين */}
        <div className="min-h-0 overflow-auto rounded-2xl border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted/90 text-xs text-muted-foreground backdrop-blur"><tr>
              {["المورد", "المشتريات", "المرتجعات", "نسبة المرتجع", "الطلبيات", "في الموعد", "متوسط التأخير (يوم)", "العروض / الفائزة", "التقييم اليدوي", "الدرجة"].map((label) => <th key={label} className="whitespace-nowrap px-3 py-2.5 text-start font-semibold">{tr(label)}</th>)}
            </tr></thead>
            <tbody>
              {loading && !rows.length && <tr><td colSpan={10} className="p-10 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /></td></tr>}
              {!loading && !filtered.length && (
                <tr><td colSpan={10} className="p-10 text-center text-muted-foreground">
                  <Medal className="mx-auto mb-2 h-10 w-10 opacity-30" />{tr("لا توجد حركات موردين في الفترة")}
                </td></tr>
              )}
              {filtered.map((row) => {
                const active = selected && Number(selected.supplier_id) === Number(row.supplier_id)
                const tone = GRADE[row.grade]
                return (
                  <tr key={row.supplier_id} onClick={() => select(row)} className={`cursor-pointer border-t transition hover:bg-muted/40 ${active ? "bg-primary/5 shadow-[inset_3px_0_0_hsl(var(--primary))]" : ""}`}>
                    <td className="px-3 py-2"><div className="font-bold">{row.supplier_name}</div><div className="font-mono text-[11px] text-muted-foreground">{row.supplier_code}</div></td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{money(row.purchases)}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{money(row.returns)}</td>
                    <td className={`px-3 py-2 tabular-nums ${Number(row.return_pct) > 5 ? "font-bold text-rose-600" : ""}`}>{pct(row.return_pct)}</td>
                    <td className="px-3 py-2 tabular-nums">{row.delivered_orders}/{row.orders}</td>
                    <td className={`px-3 py-2 tabular-nums ${row.on_time_pct != null && Number(row.on_time_pct) < 70 ? "font-bold text-rose-600" : ""}`}>{pct(row.on_time_pct)}</td>
                    <td className="px-3 py-2 tabular-nums">{row.avg_delay_days ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2">{row.quotes ? `${row.quotes} / ${row.won} (${pct(row.win_pct)})` : "—"}</td>
                    <td className="px-3 py-2">{row.manual_avg == null ? "—" : <div className="flex items-center gap-1"><Stars value={Math.round(Number(row.manual_avg))} size="sm" /><span className="text-[11px] text-muted-foreground">({row.ratings})</span></div>}</td>
                    <td className="min-w-[130px] px-3 py-2">
                      {row.score == null ? "—" : (
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full ${tone?.bar || "bg-slate-400"}`} style={{ width: `${Math.min(100, Number(row.score))}%` }} /></div>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ring-1 ${tone?.badge || ""}`}>{row.score} · {row.grade}</span>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* لوحة المورد المحدد */}
        <div className="min-h-0 overflow-auto rounded-2xl border bg-card text-sm shadow-sm">
          {!selected ? (
            <div className="grid h-full min-h-[240px] place-items-center p-6 text-center text-muted-foreground">
              <div><Users className="mx-auto mb-2 h-10 w-10 opacity-30" />{tr("اختر مورداً لعرض تفاصيله وتقييماته")}</div>
            </div>
          ) : (
            <div className="space-y-3 p-4">
              <div className="flex items-center gap-3">
                <ScoreRing score={selected.score} grade={selected.grade} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-base font-black">{selected.supplier_name}</div>
                  <div className="font-mono text-xs text-muted-foreground">{selected.supplier_code}</div>
                  {canCreate && <Button size="sm" className="mt-2 h-8" onClick={() => openDraft(str(selected.supplier_id))}><Plus className="h-4 w-4" />{tr("إضافة تقييم")}</Button>}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Metric icon={<FileText className="h-3.5 w-3.5" />} label={tr("فواتير الشراء")} value={selected.invoices ?? 0} />
                <Metric icon={<RotateCcw className="h-3.5 w-3.5" />} label={tr("سندات المرتجع")} value={selected.return_vouchers ?? 0} warn={Number(selected.return_pct) > 5} />
                <Metric icon={<ShoppingCart className="h-3.5 w-3.5" />} label={tr("آخر شراء")} value={selected.last_purchase || "—"} />
                <Metric icon={<Clock3 className="h-3.5 w-3.5" />} label={tr("في الموعد")} value={pct(selected.on_time_pct)} warn={selected.on_time_pct != null && Number(selected.on_time_pct) < 70} />
              </div>
              <div className="rounded-xl border p-3">
                <div className="mb-2 text-xs font-bold text-muted-foreground">{tr("متوسط التقييم اليدوي")}</div>
                <div className="space-y-1.5">
                  {CRITERIA.map(([key, label]) => (
                    <div key={key} className="flex items-center justify-between gap-2">
                      <span>{tr(label)}</span>
                      <span className="flex items-center gap-1.5"><Stars value={Math.round(Number(selected[key] || 0))} size="sm" /><span className="w-7 text-end text-xs tabular-nums text-muted-foreground">{selected[key] ?? "—"}</span></span>
                    </div>
                  ))}
                </div>
              </div>
              <p className="rounded-lg bg-muted/40 p-2 text-[11px] leading-relaxed text-muted-foreground">{tr("الدرجة = متوسط: نسبة الالتزام بالموعد، (100 − نسبة المرتجع × 5)، والتقييم اليدوي ÷ 5 × 100 — لما توفر منها فقط.")}</p>
              <div>
                <div className="mb-2 flex items-center gap-1.5 font-bold"><Star className="h-4 w-4 text-amber-500" />{tr("التقييمات اليدوية")}<span className="rounded-full bg-muted px-2 text-xs">{ratings.length}</span></div>
                {!ratings.length && <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">{tr("لا توجد تقييمات بعد")}</p>}
                <div className="space-y-2">
                  {ratings.map((rating) => (
                    <div key={rating.id} className="rounded-xl border p-2.5 text-xs">
                      <div className="flex items-center gap-2">
                        <b className="tabular-nums">{rating.rating_date}</b><span className="truncate text-muted-foreground">{rating.rated_by_name || ""}</span>
                        {canDelete && <button type="button" title={tr("حذف")} className="ms-auto rounded-md p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setPendingDelete(Number(rating.id))}><Trash2 className="h-3.5 w-3.5" /></button>}
                      </div>
                      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1">
                        {CRITERIA.map(([key, label]) => rating[key] != null && (
                          <span key={key} className="flex items-center justify-between gap-1"><span className="text-muted-foreground">{tr(label)}</span><Stars value={rating[key]} size="sm" /></span>
                        ))}
                      </div>
                      {rating.notes && <div className="mt-1.5 rounded-md bg-muted/40 p-1.5 text-muted-foreground">{rating.notes}</div>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* نافذة التقييم */}
      <Dialog open={draft !== null} onOpenChange={(value) => { if (!value && !busy) setDraft(null) }}>
        <DialogContent className="max-w-xl gap-0 overflow-hidden rounded-2xl p-0" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          {draft && (
            <>
              <div className="flex items-center gap-3 border-b bg-gradient-to-l from-amber-50 to-transparent px-5 py-4 pe-14 dark:from-amber-950/30">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"><Star className="h-5 w-5" /></span>
                <div>
                  <DialogTitle className="text-base font-black">{tr("تقييم مورد")}</DialogTitle>
                  <DialogDescription className="text-xs">{tr("قيّم المورد من 1 إلى 5 نجوم لكل معيار — يمكن ترك معيار دون تقييم")}</DialogDescription>
                </div>
              </div>
              <div className="space-y-4 p-5">
                {formError && <FormErrorMessages error={formError} />}
                <div className="grid gap-3 sm:grid-cols-[1fr_170px]">
                  <AutoCompleteAccount label={tr("المورد *")} value={draft.supplier_account_id} valueMode="id" onValueChange={(value: string) => setDraft({ ...draft, supplier_account_id: str(value) })}
                    leafOnly showCostCenterButton={false} showCostCenterDialog={false} requiredTypeValues={[2, 3, 5]} searchAllowedTypeValues={[2, 3, 5]} />
                  <div className="grid gap-1.5"><Label>{tr("التاريخ")}</Label><Input type="date" value={draft.rating_date} onChange={(event) => setDraft({ ...draft, rating_date: event.target.value })} /></div>
                </div>
                <div className="divide-y rounded-xl border">
                  {CRITERIA.map(([key, label, hint]) => (
                    <div key={key} className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <div><div className="font-bold">{tr(label)}</div><div className="text-[11px] text-muted-foreground">{tr(hint)}</div></div>
                      <Stars value={(draft as any)[key]} size="lg" onChange={(value) => setDraft({ ...draft, [key]: value })} />
                    </div>
                  ))}
                </div>
                <div className="grid gap-1.5"><Label>{tr("ملاحظات")}</Label><Input value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder={tr("ملاحظات اختيارية")} /></div>
              </div>
              <div className="flex items-center justify-end gap-2 border-t bg-muted/30 px-5 py-3">
                <Button variant="outline" onClick={() => setDraft(null)} disabled={busy}>{tr("إلغاء")}</Button>
                <Button onClick={() => void saveRating()} disabled={busy} className="gap-1.5">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ التقييم")}</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialogYesNo
        title={tr("تأكيد الحذف")}
        visible={pendingDelete !== null}
        message={tr("هل تريد حذف هذا التقييم؟")}
        onConfirm={() => { const id = pendingDelete; setPendingDelete(null); if (id) void removeRating(id) }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  )
}
