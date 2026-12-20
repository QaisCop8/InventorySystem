"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Activity, AlertTriangle, Bell, Check, Pencil, Plus, RefreshCw, Search, ShieldPlus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import {
  errorText, Field, fmtDateTime, HOS_SMALL_DIALOG_CLASS, HosTabs, hosGet, hosPost, INPUT_CLASS, matches, MiniTable, Notice, ReasonDialog, type Row, SELECT_CLASS,
} from "@/components/hospitals/hos-shared"

// المرحلة E1 (lib/hospital-safety.ts): تنبيهات سلامة الوصفة قبل الحفظ، حساسية المريض المنظَّمة، قاعدة معرفة الأدوية، لوحة الإنذار المبكر NEWS2.
export const SEVERITY_LABEL: Record<string, string> = { contraindicated: "ممنوع", major: "خطير", moderate: "متوسط", minor: "بسيط" }
const SEVERITY_TONE: Record<string, string> = {
  contraindicated: "bg-rose-600 text-white", major: "bg-rose-100 text-rose-800", moderate: "bg-amber-100 text-amber-800", minor: "bg-slate-100 text-slate-700",
}
const KIND_LABEL: Record<string, string> = { allergy: "حساسية", interaction: "تداخل", duplicate: "تكرار" }
const ALLERGY_SEVERITY: Record<string, string> = { severe: "شديدة", moderate: "متوسطة", mild: "خفيفة" }
const ALLERGY_KIND: Record<string, string> = { drug: "دواء", food: "طعام", other: "أخرى" }
export const NEWS_RISK: Record<string, string> = { high: "خطر مرتفع", medium: "خطر متوسط", low_medium: "معيار أحمر", low: "منخفض" }
const NEWS_TONE: Record<string, string> = {
  high: "bg-rose-600 text-white", medium: "bg-orange-500 text-white", low_medium: "bg-amber-200 text-amber-900", low: "bg-emerald-100 text-emerald-800",
}
const NEWS_ACTION: Record<string, string> = {
  high: "تقييم طارئ فوري من الطبيب / فريق الاستجابة السريعة، ومراقبة مستمرة",
  medium: "إبلاغ الطبيب فوراً للتقييم العاجل، ومراقبة كل ساعة على الأقل",
  low_medium: "مراجعة الطبيب عاجلاً (معيار منفرد = 3)، ومراقبة كل ساعة",
  low: "مراقبة كل 4-6 ساعات",
}

export function NewsBadge({ score, risk }: { score: number | null | undefined; risk: string | null | undefined }) {
  if (score == null || !risk) return null
  return <span title={tr(NEWS_ACTION[risk] || "")} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${NEWS_TONE[risk] || ""}`}>NEWS2 {score}</span>
}

export function RxAlertList({ alerts }: { alerts: Row[] }) {
  return (
    <ul className="grid gap-1.5">
      {alerts.map((a, i) => (
        <li key={i} className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-sm ${a.blocking ? "border-rose-200 bg-rose-50 text-rose-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          <span className={`shrink-0 rounded px-1.5 text-[11px] font-bold ${SEVERITY_TONE[a.severity] || ""}`}>{tr(KIND_LABEL[a.kind] || a.kind)} · {tr(SEVERITY_LABEL[a.severity] || a.severity)}</span>
          <span>{a.message}</span>
        </li>
      ))}
    </ul>
  )
}

/** تنبيهات الوصفة قبل الحفظ: المانع يحتاج سبب تجاوز (يُحفظ مع الوصفة) */
export function RxAlertsDialog({ alerts, onCancel, onConfirm }: { alerts: Row[] | null; onCancel: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  useEffect(() => { setReason(""); setError("") }, [alerts])
  if (!alerts) return null
  const blocking = alerts.some((a) => a.blocking)
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onCancel() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><AlertTriangle className={`h-5 w-5 ${blocking ? "text-rose-600" : "text-amber-600"}`} />{tr("تنبيهات سلامة الوصفة")}</DialogTitle>
        <RxAlertList alerts={alerts} />
        <FormErrorMessages error={error} />
        {blocking && <Field label={tr("سبب التجاوز (يُحفظ مع الوصفة)")} required><textarea rows={2} className={cn(INPUT_CLASS, `h-auto py-1.5`)} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel}>{tr("رجوع لتعديل الوصفة")}</Button>
          <Button className={blocking ? "bg-rose-600 hover:bg-rose-700" : "bg-teal-600 hover:bg-teal-700"} onClick={() => {
            if (blocking && reason.trim().length < 5) { setError(tr("اكتب سبب التجاوز (5 أحرف على الأقل)")); return }
            onConfirm(reason.trim())
          }}>{blocking ? tr("تجاوز وحفظ") : tr("حفظ رغم التنبيه")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** حساسية المريض المنظَّمة — المادة بالإنجليزية تُطابق الاسم العلمي للدواء (penicillin, nsaid...) */
export function AllergiesDialog({ patientId, open, onClose, onChanged, canEdit = true }: { patientId: number; open: boolean; onClose: () => void; onChanged?: () => void; canEdit?: boolean }) {
  const [rows, setRows] = useState<Row[]>([])
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [form, setForm] = useState<Row>({ kind: "drug", severity: "moderate" })
  const [error, setError] = useState("")
  const [removing, setRemoving] = useState<Row | null>(null)
  const load = useCallback(async () => {
    try { const res = await hosGet<Row>(`view=allergies&id=${patientId}`); setRows(res.rows); setSuggestions(res.suggestions); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [patientId])
  useEffect(() => { if (open) { setForm({ kind: "drug", severity: "moderate" }); void load() } }, [open, load])
  if (!open) return null
  const save = async () => {
    setError("")
    try { await hosPost({ action: "allergy_save", patient_id: patientId, ...form }); setForm({ kind: "drug", severity: "moderate" }); await load(); onChanged?.() }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><ShieldPlus className="h-5 w-5 text-rose-600" />{tr("حساسية المريض")}</DialogTitle>
        <FormErrorMessages error={error} />
        {canEdit && <div className="grid items-end gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-[1.3fr_0.8fr_0.8fr_1.3fr_auto] dark:bg-slate-900">
          <Field label={tr("المادة")} required><input list="hos-allergens" dir="ltr" className={INPUT_CLASS} value={form.allergen || ""} onChange={(e) => setForm({ ...form, allergen: e.target.value })} />
            <datalist id="hos-allergens">{suggestions.map((s) => <option key={s} value={s} />)}</datalist></Field>
          <Field label={tr("النوع")}><select className={SELECT_CLASS} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{Object.entries(ALLERGY_KIND).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select></Field>
          <Field label={tr("الشدة")}><select className={SELECT_CLASS} value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>{Object.entries(ALLERGY_SEVERITY).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select></Field>
          <Field label={tr("رد الفعل")}><input className={INPUT_CLASS} value={form.reaction || ""} onChange={(e) => setForm({ ...form, reaction: e.target.value })} /></Field>
          <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void save()}><Plus className="h-4 w-4" /></Button>
        </div>}
        <p className="text-xs text-slate-500">{tr("حساسية الأدوية تُفحص عند كل وصفة؛ الفئة (penicillin, nsaid, sulfa...) تشمل كل مشتقاتها.")}</p>
        <MiniTable rows={rows} rowKey={(r) => r.id} empty={tr("لا حساسية مسجلة")}
          columns={[
            { label: tr("المادة"), className: "w-full", render: (r) => <b dir="ltr">{r.allergen}</b> },
            { label: tr("النوع"), render: (r) => tr(ALLERGY_KIND[r.kind] || r.kind) },
            { label: tr("الشدة"), render: (r) => <span className={r.severity === "severe" ? "font-bold text-rose-700" : ""}>{tr(ALLERGY_SEVERITY[r.severity] || r.severity)}</span> },
            { label: tr("رد الفعل"), render: (r) => r.reaction || "" },
            { label: tr("سُجلت"), render: (r) => <span className="text-xs">{fmtDateTime(r.recorded_at)} {r.recorded_by_name || ""}</span> },
            ...(canEdit ? [{ label: "", render: (r: Row) => <Button size="sm" variant="ghost" className="h-7 text-rose-600" onClick={() => setRemoving(r)}><Trash2 className="h-3.5 w-3.5" /></Button> }] : []),
          ]} />
        <div className="flex justify-end"><Button variant="outline" onClick={onClose}>{tr("إغلاق")}</Button></div>
        <ConfirmDialogYesNo useAppDialog visible={!!removing} message={`${tr("حذف الحساسية")} «${removing?.allergen || ""}»؟`} onDismiss={() => setRemoving(null)} onCancel={() => setRemoving(null)}
          onConfirm={async () => { const r = removing!; setRemoving(null); try { await hosPost({ action: "allergy_delete", id: r.id }); await load(); onChanged?.() } catch (cause) { setError(errorText(cause, tr("تعذر الحذف"))) } }} />
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------------ قاعدة معرفة الأدوية (الإعدادات)
export function HosDrugSafety() {
  const [tab, setTab] = useState<"drugs" | "interactions" | "classes">("drugs")
  const [data, setData] = useState<Row>({ classes: [], interactions: [], drugs: [] })
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState("")
  const [generics, setGenerics] = useState<Record<number, string>>({})
  const [editing, setEditing] = useState<Row | null>(null)
  const [classForm, setClassForm] = useState<Row>({})
  const [removing, setRemoving] = useState<{ kind: "class" | "interaction"; row: Row } | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async (q = "") => {
    try {
      const res = await hosGet<Row>(`view=drug-safety&q=${encodeURIComponent(q)}`)
      setData(res); setGenerics(Object.fromEntries(res.drugs.map((d: Row) => [d.id, d.generic_name || ""]))); setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [])
  useEffect(() => { void load() }, [load])
  const act = async (body: Row, message: string, after?: () => void) => {
    setError(""); setNotice("")
    try { await hosPost(body); setNotice(message); after?.(); await load(search) } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const interactions = (data.interactions as Row[]).filter((r) => matches(`${r.ingredient_a} ${r.ingredient_b} ${r.effect}`, filter))
  const classes = (data.classes as Row[]).filter((r) => matches(`${r.allergen} ${r.ingredient}`, filter))
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <ShieldPlus className="h-5 w-5 text-teal-600" /><b>{tr("سلامة الأدوية")}</b>
        <HosTabs value={tab} onChange={(k) => { setTab(k); setFilter("") }} tabs={[{ key: "drugs", label: tr("الأسماء العلمية") }, { key: "interactions", label: tr("التداخلات الدوائية"), count: data.interactions.length }, { key: "classes", label: tr("فئات الحساسية"), count: data.classes.length }]} />
        <span className="grow" />
        {tab === "drugs"
          ? <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); void load(search) }}><input className={cn(INPUT_CLASS, `w-56`)} placeholder={tr("بحث في الأصناف...")} value={search} onChange={(e) => setSearch(e.target.value)} /><Button type="submit" variant="outline" size="icon" data-report-apply><Search className="h-4 w-4" /></Button></form>
          : <input className={cn(INPUT_CLASS, `w-56`)} placeholder={tr("بحث...")} value={filter} onChange={(e) => setFilter(e.target.value)} />}
        {tab === "interactions" && <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setEditing({ severity: "major", is_active: true })}><Plus className="me-1.5 h-4 w-4" />{tr("تداخل جديد")}</Button>}
      </div>
      <FormErrorMessages error={error} /><Notice text={notice} />
      {tab === "drugs" && <>
        <p className="text-xs text-slate-500">{tr("الاسم العلمي بالإنجليزية (amoxicillin, ibuprofen...) يُطابَق مع فئات الحساسية والتداخلات. تظهر هنا الأصناف المستخدمة في الوصفات أو التي لها اسم علمي — ابحث لإضافة غيرها.")}</p>
        <MiniTable rows={data.drugs} rowKey={(d) => d.id} maxHeight="calc(100dvh - 13rem)" empty={tr("لا أصناف — ابحث عن الصنف")}
          columns={[
            { label: tr("الرمز"), render: (d) => d.product_code || "" },
            { label: tr("الصنف"), className: "w-full", render: (d) => <span>{d.product_name} <span className="text-xs text-slate-500" dir="ltr">{d.product_name_en || ""}</span></span> },
            { label: tr("الاسم العلمي"), render: (d) => <input dir="ltr" className={cn(INPUT_CLASS, `h-8 w-48`)} value={generics[d.id] ?? ""} onChange={(e) => setGenerics({ ...generics, [d.id]: e.target.value })} /> },
            { label: "", render: (d) => (generics[d.id] ?? "") !== (d.generic_name || "")
              ? <Button size="sm" className="h-7 bg-teal-600 px-2 hover:bg-teal-700" onClick={() => void act({ action: "drug_generic", id: d.id, generic_name: generics[d.id] }, tr("حُفظ الاسم العلمي"))}><Check className="h-3.5 w-3.5" /></Button> : null },
          ]} />
      </>}
      {tab === "interactions" && (
        <MiniTable rows={interactions} rowKey={(r) => r.id} maxHeight="calc(100dvh - 12rem)" empty={tr("لا تداخلات")} onOpen={(r) => setEditing({ ...r })}
          columns={[
            { label: tr("المادة أ"), render: (r) => <b dir="ltr">{r.ingredient_a}</b> },
            { label: tr("المادة ب"), render: (r) => <b dir="ltr">{r.ingredient_b}</b> },
            { label: tr("الخطورة"), render: (r) => <span className={`rounded px-1.5 text-xs font-bold ${SEVERITY_TONE[r.severity] || ""}`}>{tr(SEVERITY_LABEL[r.severity] || r.severity)}</span> },
            { label: tr("الأثر"), className: "w-full", render: (r) => <span className={r.is_active ? "" : "text-slate-400 line-through"}>{r.effect}{r.advice ? <span className="block text-xs text-slate-500">{r.advice}</span> : null}</span> },
            { label: "", render: (r) => <div className="flex gap-1">
              <Button size="sm" variant="ghost" className="h-7" onClick={() => setEditing({ ...r })}><Pencil className="h-3.5 w-3.5" /></Button>
              <Button size="sm" variant="ghost" className="h-7 text-rose-600" onClick={() => setRemoving({ kind: "interaction", row: r })}><Trash2 className="h-3.5 w-3.5" /></Button></div> },
          ]} />
      )}
      {tab === "classes" && <>
        <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
          <Field label={tr("الفئة (كما تُسجل حساسية المريض)")}><input dir="ltr" className={cn(INPUT_CLASS, `w-48`)} value={classForm.allergen || ""} onChange={(e) => setClassForm({ ...classForm, allergen: e.target.value })} /></Field>
          <Field label={tr("المادة المشمولة (جزء من الاسم العلمي)")}><input dir="ltr" className={cn(INPUT_CLASS, `w-48`)} value={classForm.ingredient || ""} onChange={(e) => setClassForm({ ...classForm, ingredient: e.target.value })} /></Field>
          <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void act({ action: "allergy_class", ...classForm }, tr("أُضيفت"), () => setClassForm({ allergen: classForm.allergen }))}><Plus className="me-1.5 h-4 w-4" />{tr("إضافة")}</Button>
        </div>
        <MiniTable rows={classes} rowKey={(r) => r.id} maxHeight="calc(100dvh - 16rem)" empty={tr("لا فئات")}
          columns={[
            { label: tr("الفئة"), render: (r) => <b dir="ltr">{r.allergen}</b> },
            { label: tr("المادة"), className: "w-full", render: (r) => <span dir="ltr">{r.ingredient}</span> },
            { label: "", render: (r) => <Button size="sm" variant="ghost" className="h-7 text-rose-600" onClick={() => setRemoving({ kind: "class", row: r })}><Trash2 className="h-3.5 w-3.5" /></Button> },
          ]} />
      </>}
      {editing && (
        <Dialog open onOpenChange={(v) => { if (!v) setEditing(null) }}>
          <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
            <DialogTitle className="font-bold">{editing.id ? tr("تعديل تداخل") : tr("تداخل جديد")}</DialogTitle>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={tr("المادة أ")} required><input dir="ltr" className={INPUT_CLASS} value={editing.ingredient_a || ""} onChange={(e) => setEditing({ ...editing, ingredient_a: e.target.value })} /></Field>
              <Field label={tr("المادة ب")} required><input dir="ltr" className={INPUT_CLASS} value={editing.ingredient_b || ""} onChange={(e) => setEditing({ ...editing, ingredient_b: e.target.value })} /></Field>
              <Field label={tr("الخطورة")}><select className={SELECT_CLASS} value={editing.severity} onChange={(e) => setEditing({ ...editing, severity: e.target.value })}>{Object.entries(SEVERITY_LABEL).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select></Field>
              <label className="flex items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" checked={editing.is_active !== false} onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })} />{tr("فعّال")}</label>
              <Field label={tr("الأثر")} required wide><input className={INPUT_CLASS} value={editing.effect || ""} onChange={(e) => setEditing({ ...editing, effect: e.target.value })} /></Field>
              <Field label={tr("التوصية")} wide><input className={INPUT_CLASS} value={editing.advice || ""} onChange={(e) => setEditing({ ...editing, advice: e.target.value })} /></Field>
            </div>
            <p className="text-xs text-slate-500">{tr("«خطير» و«ممنوع» يمنعان حفظ الوصفة إلا بسبب تجاوز.")}</p>
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setEditing(null)}>{tr("إلغاء")}</Button>
              <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void act({ action: "interaction", ...editing }, tr("حُفظ التداخل"), () => setEditing(null))}>{tr("حفظ")}</Button></div>
          </DialogContent>
        </Dialog>
      )}
      <ConfirmDialogYesNo useAppDialog visible={!!removing} message={tr("حذف السطر؟")} onCancel={() => setRemoving(null)} onDismiss={() => setRemoving(null)}
        onConfirm={() => { const r = removing!; setRemoving(null); void act({ action: r.kind === "class" ? "allergy_class_delete" : "interaction_delete", id: r.row.id }, tr("حُذف")) }} />
    </div>
  )
}

// ------------------------------------------------------------------ لوحة الإنذار المبكر
export function HosEarlyWarning() {
  const [rows, setRows] = useState<Row[]>([])
  const [showAcked, setShowAcked] = useState(false)
  const [acking, setAcking] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=ews&acked=${showAcked ? 1 : 0}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [showAcked])
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 60000); return () => window.clearInterval(timer) }, [load])
  const open = rows.filter((r) => !r.acked_at)
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Activity className="h-5 w-5 text-teal-600" /><b>{tr("الإنذار المبكر (NEWS2)")}</b>
        {open.length > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-bold text-white"><Bell className="h-3.5 w-3.5" />{open.length} {tr("بانتظار الاستلام")}</span>}
        <span className="grow" />
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={showAcked} onChange={(e) => setShowAcked(e.target.checked)} />{tr("إظهار المستلَمة")}</label>
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
      </div>
      <FormErrorMessages error={error} /><Notice text={notice} />
      <p className="text-xs text-slate-500">{tr("آخر قراءة لكل مريض خلال 24 ساعة بخطر غير منخفض. 0-4 منخفض · معيار منفرد = 3 · 5-6 متوسط · 7+ مرتفع. تتحدث كل دقيقة.")}</p>
      <MiniTable rows={rows} rowKey={(r) => r.id} maxHeight="calc(100dvh - 13rem)" empty={tr("لا إنذارات — كل القراءات الأخيرة منخفضة الخطورة")}
        rowClass={(r) => (r.acked_at ? "opacity-60" : r.news2_risk === "high" ? "bg-rose-50 dark:bg-rose-950/40" : "")}
        columns={[
          { label: "NEWS2", render: (r) => <NewsBadge score={r.news2} risk={r.news2_risk} /> },
          { label: tr("المريض"), className: "w-full", render: (r) => <span><b>{r.full_name}</b> <span className="text-xs text-slate-500">{r.mrn} · {r.visit_no}{r.ward_name ? ` · ${r.ward_name} / ${r.bed_code || ""}` : ""} · {r.doctor_name || ""}</span>
            <span className="block text-xs text-slate-600">{tr(NEWS_RISK[r.news2_risk] || "")} — {tr(NEWS_ACTION[r.news2_risk] || "")}</span></span> },
          { label: tr("القراءة"), render: (r) => <span dir="ltr" className="whitespace-nowrap text-xs">{[r.resp_rate != null && `RR ${r.resp_rate}`, r.spo2 != null && `SpO2 ${r.spo2}%${r.on_oxygen ? "+O2" : ""}`, r.bp_systolic != null && `BP ${r.bp_systolic}/${r.bp_diastolic ?? ""}`, r.pulse != null && `HR ${r.pulse}`, r.temperature != null && `T ${Number(r.temperature)}`, r.avpu && `AVPU ${r.avpu}`].filter(Boolean).join(" · ")}</span> },
          { label: tr("الوقت"), render: (r) => fmtDateTime(r.taken_at) },
          { label: tr("الاستلام"), render: (r) => (r.acked_at ? <span className="text-xs">✓ {r.acked_by_name || ""} {fmtDateTime(r.acked_at)}<span className="block text-slate-500">{r.ack_action}</span></span>
            : <Button size="sm" className="h-7 bg-rose-600 px-2 text-xs hover:bg-rose-700" onClick={() => setAcking(r)}>{tr("استلام")}</Button>) },
        ]} />
      <ReasonDialog open={!!acking} title={`${tr("استلام إنذار")} — ${acking?.full_name || ""}`} label={tr("الإجراء المتخذ")} multiline confirmLabel={tr("استلام")}
        onClose={() => setAcking(null)} onSubmit={async (action: string) => { await hosPost({ action: "ews_ack", id: acking!.id, action_taken: action }); setAcking(null); setNotice(tr("استُلم الإنذار")); await load() }} />
    </div>
  )
}
