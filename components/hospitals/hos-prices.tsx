"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { BadgePercent, Eraser, Percent, RefreshCw, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { errorText, HosTabs, hosGet, hosPost, INPUT_CLASS, matches, MiniTable, money, Notice, type Row, SELECT_CLASS, useHosSetup } from "@/components/hospitals/hos-shared"

// الأسعار الخاصة (lib/hospitals.ts specialPriceList/saveSpecialPrices): لكل شركة تأمين (سعر التعاقد) أو طبيب (سعره الخاص)
// سعر للمراجعين وسعر للمنوَّمين لكل خدمة/فحص/صورة. الفارغ = سعر القائمة. أولوية التسعير: الشركة ⇐ الطبيب ⇐ القائمة.
type OwnerKind = "insurer" | "doctor"
type ItemKind = "service" | "lab" | "radiology"
type Edit = { price: string; inpatient_price: string }

const toText = (value: unknown) => (value == null || value === "" ? "" : String(Number(value)))

export function HosPrices() {
  const { setup } = useHosSetup()
  const [ownerKind, setOwnerKind] = useState<OwnerKind>("insurer")
  const [ownerId, setOwnerId] = useState("")
  const [kind, setKind] = useState<ItemKind>("service")
  const [rows, setRows] = useState<Row[]>([])
  const [edits, setEdits] = useState<Record<number, Edit>>({})
  const [search, setSearch] = useState("")
  const [onlySpecial, setOnlySpecial] = useState(false)
  const [percent, setPercent] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<(() => void) | null>(null)
  const loadSeq = useRef(0)

  const owners = (ownerKind === "insurer" ? setup.insurers : setup.doctors).filter((o) => o.is_active || String(o.id) === ownerId)
  const dirty = Object.keys(edits).length > 0

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    setEdits({})
    if (!ownerId) { setRows([]); return }
    try {
      const res = await hosGet<{ rows: Row[] }>(`view=special-prices&owner_kind=${ownerKind}&owner_id=${ownerId}&kind=${kind}`)
      if (seq === loadSeq.current) { setRows(res.rows); setError("") }
    } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [ownerKind, ownerId, kind])
  useEffect(() => { void load() }, [load])

  // تغيير الشركة/الطبيب/النوع مع تعديلات غير محفوظة ⇐ تأكيد
  const guarded = (action: () => void) => { if (dirty) setPending(() => action); else action() }
  useNavigationGuard(() => dirty, (continueNavigation) => setPending(() => continueNavigation))

  const value = (r: Row): Edit => edits[r.item_id] ?? { price: toText(r.price), inpatient_price: toText(r.inpatient_price) }
  const setValue = (r: Row, patch: Partial<Edit>) => {
    const next = { ...value(r), ...patch }
    setEdits((all) => {
      const copy = { ...all }
      if (next.price === toText(r.price) && next.inpatient_price === toText(r.inpatient_price)) delete copy[r.item_id]
      else copy[r.item_id] = next
      return copy
    })
  }
  const visible = useMemo(() => rows.filter((r) => {
    if (onlySpecial && !value(r).price) return false
    return !search || matches(`${r.code || ""} ${r.name} ${r.group_name || ""}`, search)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [rows, search, onlySpecial, edits])

  const applyPercent = () => {
    const pct = Number(percent)
    if (!percent.trim() || !Number.isFinite(pct) || pct <= -100) { setError(tr("أدخل نسبة صحيحة (موجبة للزيادة، سالبة للخصم)")); return }
    setError("")
    const round = (n: number) => String(Math.round(n * 100) / 100)
    const next: Record<number, Edit> = { ...edits }
    for (const r of visible) {
      const e = { price: round(Number(r.list_price) * (1 + pct / 100)), inpatient_price: round(Number(r.list_inpatient_price) * (1 + pct / 100)) }
      if (e.price === toText(r.price) && e.inpatient_price === toText(r.inpatient_price)) delete next[r.item_id]
      else next[r.item_id] = e
    }
    setEdits(next)
  }
  const clearVisible = () => {
    const next: Record<number, Edit> = { ...edits }
    for (const r of visible) {
      if (!toText(r.price) && !toText(r.inpatient_price)) delete next[r.item_id]
      else next[r.item_id] = { price: "", inpatient_price: "" }
    }
    setEdits(next)
  }

  const save = async (): Promise<boolean> => {
    setError(""); setNotice("")
    if (!ownerId) { setError(ownerKind === "insurer" ? tr("اختر شركة التأمين") : tr("اختر الطبيب")); return false }
    if (!dirty) { setNotice(tr("لا تغييرات للحفظ")); return true }
    setBusy(true)
    try {
      const res = await hosPost<Row>({ action: "special_prices", owner_kind: ownerKind, owner_id: ownerId, kind, rows: Object.entries(edits).map(([item_id, e]) => ({ item_id, ...e })) })
      setNotice(`${tr("حُفظت الأسعار")}: ${res.saved} — ${tr("أُعيد لسعر القائمة")}: ${res.removed}`)
      await load()
      return true
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))); return false } finally { setBusy(false) }
  }

  const specialCount = rows.filter((r) => r.price != null).length
  const cell = (r: Row, key: keyof Edit, placeholder: string) => {
    const changed = edits[r.item_id] && edits[r.item_id][key] !== toText(r[key])
    return (
      <input type="number" min={0} step="0.01" dir="ltr" placeholder={placeholder} value={value(r)[key]}
        onChange={(e) => setValue(r, { [key]: e.target.value })}
        className={cn(INPUT_CLASS, `h-8 w-28 text-end ${changed ? "border-amber-400 bg-amber-50 dark:bg-amber-950/40" : ""}`)} />
    )
  }

  const head = (a: string, b: string) => <span className="block leading-tight">{tr(a)}<span className="block text-[11px] font-semibold text-slate-400">{tr(b)}</span></span>

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <BadgePercent className="h-5 w-5 text-teal-600" /><b>{tr("الأسعار الخاصة")}</b>
        <HosTabs value={ownerKind} onChange={(k) => guarded(() => { setOwnerKind(k); setOwnerId("") })}
          tabs={[{ key: "insurer", label: tr("شركات التأمين") }, { key: "doctor", label: tr("الأطباء") }]} />
        <select className={cn(SELECT_CLASS, `w-56`)} value={ownerId} onChange={(e) => { const v = e.target.value; guarded(() => setOwnerId(v)) }}>
          <option value="">{ownerKind === "insurer" ? tr("اختر شركة التأمين") : tr("اختر الطبيب")}</option>
          {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <HosTabs value={kind} onChange={(k) => guarded(() => setKind(k))}
          tabs={[{ key: "service", label: tr("الخدمات") }, { key: "lab", label: tr("فحوص المختبر") }, { key: "radiology", label: tr("صور الأشعة") }]} />
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => guarded(() => void load())}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => void save()}><Save className="me-1.5 h-4 w-4" />{tr("حفظ")}{dirty ? ` (${Object.keys(edits).length})` : ""}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />
      {!ownerId ? (
        <div className="rounded-xl border border-dashed bg-white p-10 text-center text-slate-500 dark:bg-slate-950">
          {ownerKind === "insurer" ? tr("اختر شركة التأمين لتحديد أسعار التعاقد معها") : tr("اختر الطبيب لتحديد أسعاره الخاصة")}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 text-sm dark:bg-slate-950">
            <input className={cn(INPUT_CLASS, `w-56`)} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث")} />
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={onlySpecial} onChange={(e) => setOnlySpecial(e.target.checked)} />{tr("ذات السعر الخاص فقط")} ({specialCount})</label>
            <span className="grow" />
            <span className="text-slate-500">{tr("على البنود الظاهرة")}:</span>
            <input type="number" dir="ltr" step="0.5" className={cn(INPUT_CLASS, `w-20 text-end`)} value={percent} onChange={(e) => setPercent(e.target.value)} title={tr("نسبة من سعر القائمة: موجبة للزيادة، سالبة للخصم")} />
            <Button size="sm" variant="outline" onClick={applyPercent}><Percent className="me-1 h-4 w-4" />{tr("تطبيق نسبة من سعر القائمة")}</Button>
            <Button size="sm" variant="ghost" className="text-rose-600" onClick={clearVisible}><Eraser className="me-1 h-4 w-4" />{tr("إعادة لسعر القائمة")}</Button>
          </div>
          <MiniTable rows={visible} rowKey={(r) => r.item_id} maxHeight="calc(100dvh - 16rem)" empty={tr("لا بنود")}
            columns={[
              { label: tr("الرمز"), className: "w-20", render: (r) => r.code || "" },
              { label: kind === "service" ? tr("الخدمة") : kind === "lab" ? tr("الفحص") : tr("الصورة"), className: "w-full whitespace-normal", render: (r) => <span><b>{r.name}</b> <span className="text-xs text-slate-500">{r.group_name || ""}</span></span> },
              { label: tr("سعر القائمة — مراجعين"), header: head("سعر القائمة", "مراجعين"), className: "w-28 text-end tabular-nums", render: (r) => money(r.list_price) },
              { label: tr("سعر القائمة — منوَّمين"), header: head("سعر القائمة", "منوَّمين"), className: "w-28 text-end tabular-nums", render: (r) => money(r.list_inpatient_price) },
              { label: tr("السعر الخاص — مراجعين"), header: head("السعر الخاص", "مراجعين"), className: "w-32", render: (r) => cell(r, "price", money(r.list_price)) },
              { label: tr("السعر الخاص — منوَّمين"), header: head("السعر الخاص", "منوَّمين"), className: "w-32", render: (r) => cell(r, "inpatient_price", value(r).price ? value(r).price : money(r.list_inpatient_price)) },
            ]} />
          <p className="text-xs text-slate-500">
            {tr("الفارغ = سعر القائمة. سعر المنوَّمين الخاص الفارغ = السعر الخاص للمراجعين. عند الطلب يُعتمد سعر شركة التأمين أولاً ثم سعر الطبيب ثم سعر القائمة.")}
          </p>
        </>
      )}
      <ConfirmDialogYesNo
        useAppDialog
        visible={!!pending}
        busy={busy}
        title={tr("التحقق من التغييرات")}
        message={tr("تم تعديل البيانات، هل تريد الحفظ؟")}
        showBack
        confirmLabel={tr("حفظ")}
        cancelLabel={tr("عدم الحفظ")}
        backLabel={tr("رجوع")}
        onConfirm={async () => { const next = pending; if (await save()) { setPending(null); next?.() } }}
        onCancel={() => { const next = pending; setPending(null); setEdits({}); next?.() }}
        onBack={() => setPending(null)}
        onDismiss={() => setPending(null)}
      />
    </div>
  )
}
