"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Loader2, Medal, Plus, Save, Search, Star, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { normalizeArabicSearch } from "@/lib/arabic-search"

// تقييم الموردين: مؤشرات من الحركات الفعلية (مشتريات/مرتجعات/الالتزام بموعد الطلبيات/الفوز بالعروض) + تقييم يدوي 1–5.
// الحساب lib/supplier-evaluation.ts — الدرجة متوسط المكوّنات المتوفرة فقط.

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct = (value: unknown) => (value == null ? "—" : `${Number(value).toFixed(1)}%`)
const today = () => new Date().toISOString().slice(0, 10)
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
const CRITERIA: [string, string][] = [["quality", "الجودة"], ["delivery", "التوريد"], ["price", "السعر"], ["service", "الخدمة"]]
const GRADE_TONE: Record<string, string> = {
  A: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200", B: "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200",
  C: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200", D: "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200",
}
type RatingDraft = { supplier_account_id: string; rating_date: string; quality: string; delivery: string; price: string; service: string; notes: string }

function Stars({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" title={String(n)} onClick={() => onChange(value === String(n) ? "" : String(n))}>
          <Star className={`h-5 w-5 ${Number(value) >= n ? "fill-amber-400 text-amber-400" : "text-muted-foreground"}`} />
        </button>
      ))}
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
  const [selected, setSelected] = useState<any>(null)
  const [ratings, setRatings] = useState<any[]>([])
  const [draft, setDraft] = useState<RatingDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState("")

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const response = await fetch(`/api/purchasing/supplier-evaluation?from=${from}&to=${to}`, { cache: "no-store" })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر تحميل تقييم الموردين")))
      setRows((await response.json()).suppliers || [])
    } catch (err) { setError(err instanceof Error ? err.message : tr("تعذر تحميل تقييم الموردين")) } finally { setLoading(false) }
  }, [from, to])
  useEffect(() => { void load() }, [load])

  const loadRatings = async (supplierId: number) => {
    const response = await fetch(`/api/purchasing/supplier-evaluation?ratings=${supplierId}`, { cache: "no-store" })
    setRatings(response.ok ? (await response.json()).ratings || [] : [])
  }
  const select = (row: any) => { setSelected(row); setDraft(null); setFormError(""); void loadRatings(Number(row.supplier_id)) }
  const saveRating = async () => {
    if (!draft) return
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
    if (!response.ok) { setFormError(await errorText(response, tr("تعذر حذف التقييم"))); return }
    if (selected) void loadRatings(Number(selected.supplier_id))
    void load()
  }

  const filtered = useMemo(() => {
    const needle = normalizeArabicSearch(search)
    return rows.filter((row) => !needle || normalizeArabicSearch(`${row.supplier_code || ""} ${row.supplier_name || ""}`).includes(needle))
  }, [rows, search])

  return (
    <div dir={appDir()} className="flex h-full min-h-0 flex-col gap-3 p-2 sm:gap-4 sm:p-4">
      <VoucherListHero title={tr("تقييم الموردين")} category={tr("المشتريات")} icon={Medal} addLabel={tr("تقييم مورد")}
        subtitle={tr("الالتزام بموعد التوريد، نسبة المرتجعات، الفوز بالعروض، والتقييم اليدوي — درجة من 100")}
        onNew={canCreate ? () => setDraft({ supplier_account_id: selected ? str(selected.supplier_id) : "", rating_date: today(), quality: "", delivery: "", price: "", service: "", notes: "" }) : undefined} />
      {error && <FormErrorMessages error={error} />}

      {draft && (
        <div className="space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50/50 p-3 dark:border-amber-800 dark:bg-amber-950/20">
          {formError && <FormErrorMessages error={formError} />}
          <div className="grid gap-3 md:grid-cols-[2fr_1fr_repeat(4,auto)]">
            <AutoCompleteAccount label={tr("المورد *")} value={draft.supplier_account_id} valueMode="id" onValueChange={(value: string) => setDraft({ ...draft, supplier_account_id: str(value) })}
              leafOnly showCostCenterButton={false} showCostCenterDialog={false} requiredTypeValues={[2, 3, 5]} searchAllowedTypeValues={[2, 3, 5]} />
            <div className="grid gap-1"><Label className="text-xs">{tr("التاريخ")}</Label><Input type="date" value={draft.rating_date} onChange={(event) => setDraft({ ...draft, rating_date: event.target.value })} className="h-9" /></div>
            {CRITERIA.map(([key, label]) => (
              <div key={key} className="grid gap-1"><Label className="text-xs">{tr(label)}</Label><Stars value={(draft as any)[key]} onChange={(value) => setDraft({ ...draft, [key]: value })} /></div>
            ))}
          </div>
          <div className="flex gap-2"><Input value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder={tr("ملاحظات")} className="h-9" />
            <Button size="sm" onClick={() => void saveRating()} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ")}</Button>
            <Button size="sm" variant="outline" onClick={() => setDraft(null)}><X className="h-4 w-4" /></Button></div>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1"><Label className="text-xs">{tr("من تاريخ")}</Label><Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-9" /></div>
        <div className="grid gap-1"><Label className="text-xs">{tr("إلى تاريخ")}</Label><Input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-9" /></div>
        <Button size="sm" data-report-apply onClick={() => void load()}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{tr("عرض")}</Button>
        <div className="relative min-w-[200px] flex-1"><Search className="absolute start-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tr("بحث باسم المورد")} className="h-9 ps-8" /></div>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[1fr_360px]">
        <div className="min-h-0 overflow-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted/80 text-xs backdrop-blur"><tr>
              {["المورد", "المشتريات", "المرتجعات", "نسبة المرتجع", "الطلبيات", "في الموعد", "متوسط التأخير (يوم)", "العروض / الفائزة", "التقييم اليدوي", "الدرجة"].map((label) => <th key={label} className="px-2 py-2 text-start font-semibold">{tr(label)}</th>)}
            </tr></thead>
            <tbody>
              {!loading && !filtered.length && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">{tr("لا توجد حركات موردين في الفترة")}</td></tr>}
              {filtered.map((row) => (
                <tr key={row.supplier_id} onClick={() => select(row)} className={`cursor-pointer border-t hover:bg-muted/40 ${selected && Number(selected.supplier_id) === Number(row.supplier_id) ? "bg-primary/5" : ""}`}>
                  <td className="px-2 py-1.5"><b>{row.supplier_name}</b> <span className="font-mono text-xs text-muted-foreground">{row.supplier_code}</span></td>
                  <td className="px-2 py-1.5">{money(row.purchases)}</td><td className="px-2 py-1.5">{money(row.returns)}</td>
                  <td className={`px-2 py-1.5 ${Number(row.return_pct) > 5 ? "font-bold text-rose-600" : ""}`}>{pct(row.return_pct)}</td>
                  <td className="px-2 py-1.5">{row.delivered_orders}/{row.orders}</td>
                  <td className={`px-2 py-1.5 ${row.on_time_pct != null && Number(row.on_time_pct) < 70 ? "font-bold text-rose-600" : ""}`}>{pct(row.on_time_pct)}</td>
                  <td className="px-2 py-1.5">{row.avg_delay_days ?? "—"}</td>
                  <td className="px-2 py-1.5">{row.quotes ? `${row.quotes} / ${row.won} (${pct(row.win_pct)})` : "—"}</td>
                  <td className="px-2 py-1.5">{row.manual_avg == null ? "—" : `${row.manual_avg} ★ (${row.ratings})`}</td>
                  <td className="px-2 py-1.5">{row.score == null ? "—" : <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${GRADE_TONE[row.grade]}`}>{row.score} · {row.grade}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="min-h-0 overflow-auto rounded-xl border p-3 text-sm">
          {!selected ? <p className="text-muted-foreground">{tr("اختر مورداً لعرض تفاصيله وتقييماته")}</p> : (
            <div className="space-y-2">
              <div className="flex items-center gap-2"><b className="text-base">{selected.supplier_name}</b>
                {canCreate && <Button size="sm" variant="outline" className="ms-auto" onClick={() => setDraft({ supplier_account_id: str(selected.supplier_id), rating_date: today(), quality: "", delivery: "", price: "", service: "", notes: "" })}><Plus className="h-4 w-4" />{tr("تقييم")}</Button>}</div>
              <div className="grid grid-cols-2 gap-1 text-xs">
                <span>{tr("فواتير الشراء")}: {selected.invoices}</span><span>{tr("سندات المرتجع")}: {selected.return_vouchers}</span>
                <span>{tr("آخر شراء")}: {selected.last_purchase || "—"}</span><span>{tr("طلبيات قابلة للقياس")}: {selected.measurable}</span>
                {CRITERIA.map(([key, label]) => <span key={key}>{tr(label)}: {selected[key] ?? "—"}</span>)}
              </div>
              <p className="text-[11px] text-muted-foreground">{tr("الدرجة = متوسط: نسبة الالتزام بالموعد، (100 − نسبة المرتجع × 5)، والتقييم اليدوي ÷ 5 × 100 — لما توفر منها فقط.")}</p>
              <b className="block border-t pt-2">{tr("التقييمات اليدوية")}</b>
              {!ratings.length && <p className="text-xs text-muted-foreground">{tr("لا توجد")}</p>}
              {ratings.map((rating) => (
                <div key={rating.id} className="border-t py-1.5 text-xs">
                  <div className="flex items-center gap-2"><b>{rating.rating_date}</b><span className="text-muted-foreground">{rating.rated_by_name || ""}</span>
                    {canDelete && <button type="button" title={tr("حذف")} className="ms-auto text-rose-600" onClick={() => void removeRating(rating.id)}><Trash2 className="h-3.5 w-3.5" /></button>}</div>
                  <div className="flex flex-wrap gap-x-3">{CRITERIA.map(([key, label]) => rating[key] != null && <span key={key}>{tr(label)} {rating[key]}★</span>)}</div>
                  {rating.notes && <div className="text-muted-foreground">{rating.notes}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
