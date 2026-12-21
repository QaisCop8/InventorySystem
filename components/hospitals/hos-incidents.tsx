"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, Plus, RefreshCw, Save, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { localInputToIso, Badge, errorText, Field, fmtDate, fmtDateTime, HOS_MID_DIALOG_CLASS, HOS_SMALL_DIALOG_CLASS, hosGet, hosPost, INPUT_CLASS, MiniTable, Notice, PatientPicker, type Row,
  SELECT_CLASS, useHosSetup,
} from "@/components/hospitals/hos-shared"

// بلاغات السلامة والشكاوى (lib/hospital-quality.ts): إبلاغ دون لوم (مجهول اختياري)، مصفوفة المخاطر (الشدة × الاحتمال)،
// التحقيق والسبب الجذري والإجراءات التصحيحية. مسؤول الجودة (hos_quality تعديل) يرى كل البلاغات، وغيره يرى بلاغاته أو ما كُلّف بالتحقيق فيه.
export const INCIDENT_KIND: Record<string, string> = { incident: "حادث", near_miss: "كاد أن يقع", complaint: "شكوى", suggestion: "اقتراح", compliment: "إشادة" }
const CATEGORY: Record<string, string> = {
  medication: "أدوية", fall: "سقوط", infection: "عدوى", procedure: "إجراء طبي", equipment: "أجهزة ومعدات", behavior: "سلوك وتعامل",
  documentation: "توثيق", service: "خدمة", billing: "فوترة", other: "أخرى",
}
const STATUS: Record<string, string> = { reported: "مُبلَّغ", investigating: "قيد التحقيق", action: "إجراءات تصحيحية", closed: "مغلق" }
const STATUS_TONE: Record<string, string> = { reported: "bg-amber-100 text-amber-800", investigating: "bg-sky-100 text-sky-800", action: "bg-violet-100 text-violet-800", closed: "bg-slate-200 text-slate-600" }
const SEVERITY = ["", "لا ضرر", "ضرر بسيط", "ضرر متوسط", "ضرر كبير", "كارثي"]
const LIKELIHOOD = ["", "نادر", "غير مرجح", "ممكن", "مرجح", "شبه مؤكد"]
// مستويات الخطر (الشدة × الاحتمال): منخفض ≤ 4، متوسط ≤ 9، مرتفع ≤ 14، حرج ≥ 15 — بلون + نص دائماً
const riskLevel = (score: number) => (score >= 15 ? ["حرج", "bg-rose-600 text-white"] : score >= 10 ? ["مرتفع", "bg-orange-400 text-orange-950"] : score >= 5 ? ["متوسط", "bg-amber-200 text-amber-900"] : ["منخفض", "bg-emerald-100 text-emerald-800"])

function RiskBadge({ score }: { score: number }) {
  const [label, tone] = riskLevel(score)
  return <span className={`rounded-md px-1.5 py-0.5 text-xs font-bold ${tone}`}>{score} · {tr(label)}</span>
}

function ReportDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [form, setForm] = useState<Row>({})
  const [patient, setPatient] = useState<Row | null>(null)
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setForm({ kind: "incident", category: "other", severity: 1, likelihood: 1, occurred_at: "", anonymous: false }); setPatient(null); setError("") } }, [open])
  const save = async () => {
    setError("")
    try {
      const res = await hosPost<Row>({ action: "incident", ...form, occurred_at: localInputToIso(form.occurred_at), patient_id: patient?.id || null })
      onDone(`${tr("سُجّل البلاغ")} ${res.inc_no}`)
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const safety = ["incident", "near_miss"].includes(form.kind)
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><ShieldAlert className="h-5 w-5 text-rose-600" />{tr("بلاغ جديد")}</DialogTitle>
        <p className="text-xs text-slate-500">{tr("الإبلاغ لتحسين السلامة لا للّوم — يمكنك الإبلاغ دون ذكر اسمك.")}</p>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("نوع البلاغ")} required>
            <select className={SELECT_CLASS} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{Object.entries(INCIDENT_KIND).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          <Field label={tr("التصنيف")}>
            <select className={SELECT_CLASS} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          {safety && <>
            <Field label={tr("الشدة")}><select className={SELECT_CLASS} value={form.severity} onChange={(e) => setForm({ ...form, severity: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} — {tr(SEVERITY[n])}</option>)}</select></Field>
            <Field label={tr("احتمال التكرار")}><select className={SELECT_CLASS} value={form.likelihood} onChange={(e) => setForm({ ...form, likelihood: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} — {tr(LIKELIHOOD[n])}</option>)}</select></Field>
          </>}
          <Field label={tr("وقت الحدث (فارغ = الآن)")}><input type="datetime-local" dir="ltr" className={INPUT_CLASS} value={form.occurred_at} onChange={(e) => setForm({ ...form, occurred_at: e.target.value })} /></Field>
          <Field label={tr("القسم")}>
            <select className={SELECT_CLASS} value={form.department_id || ""} onChange={(e) => setForm({ ...form, department_id: e.target.value })}>
              <option value="" />{setup.departments.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label={tr("المكان")}><input className={INPUT_CLASS} value={form.location || ""} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Field>
          <Field label={tr("المريض (إن وُجد)")}><PatientPicker value={patient} onChange={setPatient} /></Field>
          <Field label={tr("ماذا حدث؟")} required wide>
            <textarea rows={4} className="w-full rounded-md border bg-white p-2 text-sm dark:bg-slate-950" value={form.description || ""} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Field label={tr("الإجراء الفوري المتخذ")} wide><input className={INPUT_CLASS} value={form.immediate_action || ""} onChange={(e) => setForm({ ...form, immediate_action: e.target.value })} /></Field>
          {form.kind === "complaint" && <>
            <Field label={tr("اسم صاحب الشكوى")}><input className={INPUT_CLASS} value={form.contact_name || ""} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} /></Field>
            <Field label={tr("هاتفه")}><input dir="ltr" className={INPUT_CLASS} value={form.contact_phone || ""} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} /></Field>
          </>}
          <label className="col-span-full flex items-center gap-2 text-sm"><input type="checkbox" checked={!!form.anonymous} onChange={(e) => setForm({ ...form, anonymous: e.target.checked })} />{tr("إبلاغ مجهول (لا يُحفظ اسمي — ولن أتمكن من متابعة البلاغ)")}</label>
        </div>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-rose-600 hover:bg-rose-700" onClick={() => void save()}>{tr("إرسال البلاغ")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function IncidentView({ id, users, onClose, onChanged }: { id: number; users: Row[]; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [action, setAction] = useState<Row>({ action: "", owner: "", due_date: "" })
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try {
      const res = await hosGet<Row>(`view=incident&id=${id}`)
      setData(res)
      const i = res.incident
      setForm({ status: i.status, category: i.category, severity: i.severity, likelihood: i.likelihood, investigator_user: i.investigator_user || "", root_cause: i.root_cause || "", outcome: i.outcome || "" })
    } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [id])
  useEffect(() => { void load() }, [load])
  const run = async (payload: Row, message: string, after?: () => void) => {
    setError(""); setNotice("")
    try { await hosPost(payload); setNotice(message); after?.(); await load(); onChanged() } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const i = data?.incident
  const manager = !!data?.manager
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="sr-only">{tr("البلاغ")}</DialogTitle>
        {!i ? <div className="p-6"><FormErrorMessages error={error} /></div> : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b bg-slate-50 px-4 py-3 dark:bg-slate-900">
              <ShieldAlert className="h-6 w-6 text-rose-600" />
              <div>
                <div className="flex flex-wrap items-center gap-2"><b className="text-lg">{i.inc_no}</b><span>{tr(INCIDENT_KIND[i.kind])} · {tr(CATEGORY[i.category] || i.category)}</span>
                  <Badge value={i.status} labels={STATUS} tone={STATUS_TONE[i.status]} />{["incident", "near_miss"].includes(i.kind) && <RiskBadge score={Number(i.risk_score)} />}</div>
                <div className="text-xs text-slate-600">{fmtDateTime(i.occurred_at)}{i.department_name ? ` · ${i.department_name}` : ""}{i.location ? ` · ${i.location}` : ""}
                  {i.patient_name ? ` · ${i.patient_name} (${i.mrn})` : ""} · {i.anonymous ? tr("مُبلِّغ مجهول") : i.reported_by_name || ""}</div>
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              <FormErrorMessages error={error} /><Notice text={notice} />
              <div className="rounded-xl border p-3 text-sm">
                <p className="whitespace-pre-wrap">{i.description}</p>
                {i.immediate_action && <p className="mt-2 text-slate-600"><b>{tr("الإجراء الفوري")}:</b> {i.immediate_action}</p>}
                {(i.contact_name || i.contact_phone) && <p className="mt-1 text-slate-600"><b>{tr("صاحب الشكوى")}:</b> {i.contact_name} {i.contact_phone}</p>}
              </div>
              {manager && (
                <div className="grid gap-3 rounded-xl border p-3 sm:grid-cols-4">
                  <Field label={tr("الحالة")}><select className={SELECT_CLASS} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select></Field>
                  <Field label={tr("التصنيف")}><select className={SELECT_CLASS} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select></Field>
                  <Field label={tr("الشدة")}><select className={SELECT_CLASS} value={form.severity} onChange={(e) => setForm({ ...form, severity: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} — {tr(SEVERITY[n])}</option>)}</select></Field>
                  <Field label={tr("الاحتمال")}><select className={SELECT_CLASS} value={form.likelihood} onChange={(e) => setForm({ ...form, likelihood: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} — {tr(LIKELIHOOD[n])}</option>)}</select></Field>
                  <div className="sm:col-span-2"><Field label={tr("المحقق")}><select className={SELECT_CLASS} value={form.investigator_user} onChange={(e) => setForm({ ...form, investigator_user: e.target.value })}><option value="" />{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field></div>
                  <div className="sm:col-span-2"><Field label={tr("النتيجة")}><input className={INPUT_CLASS} value={form.outcome} onChange={(e) => setForm({ ...form, outcome: e.target.value })} /></Field></div>
                  <div className="sm:col-span-4"><Field label={tr("السبب الجذري (مطلوب لإغلاق حادث بشدة 3 فما فوق)")}><textarea rows={3} className="w-full rounded-md border bg-white p-2 text-sm dark:bg-slate-950" value={form.root_cause} onChange={(e) => setForm({ ...form, root_cause: e.target.value })} /></Field></div>
                  <div className="flex justify-end sm:col-span-4"><Button size="sm" className="bg-teal-600 hover:bg-teal-700" onClick={() => void run({ action: "incident_update", id, ...form }, tr("حُفظ البلاغ"))}><Save className="me-1 h-4 w-4" />{tr("حفظ")}</Button></div>
                </div>
              )}
              <div className="rounded-xl border p-3">
                <b className="mb-2 block text-sm">{tr("الإجراءات التصحيحية")}</b>
                <MiniTable rows={data.actions} rowKey={(a) => a.id} empty={tr("لا إجراءات")}
                  rowClass={(a) => (a.overdue ? "bg-rose-50/70 dark:bg-rose-950/30" : "")}
                  columns={[
                    { label: tr("الإجراء"), className: "w-full whitespace-normal", render: (a) => a.action },
                    { label: tr("المسؤول"), render: (a) => a.owner || "" },
                    { label: tr("الاستحقاق"), render: (a) => <span className={a.overdue ? "font-bold text-rose-600" : ""}>{fmtDate(a.due_date)}{a.overdue ? ` · ${tr("متأخر")}` : ""}</span> },
                    { label: tr("الحالة"), render: (a) => (a.status === "done" ? <span className="text-emerald-700">✓ {fmtDate(a.done_at)}</span> : manager
                      ? <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void run({ action: "incident_action_done", id: a.id }, tr("أُنجز الإجراء"))}><CheckCircle2 className="me-1 h-3 w-3" />{tr("إنجاز")}</Button> : tr("مفتوح")) },
                  ]} />
                {manager && i.status !== "closed" && (
                  <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_10rem_9rem_auto] sm:items-end">
                    <Field label={tr("إجراء جديد")}><input className={INPUT_CLASS} value={action.action} onChange={(e) => setAction({ ...action, action: e.target.value })} /></Field>
                    <Field label={tr("المسؤول")}><input className={INPUT_CLASS} value={action.owner} onChange={(e) => setAction({ ...action, owner: e.target.value })} /></Field>
                    <Field label={tr("الاستحقاق")}><input type="date" dir="ltr" className={INPUT_CLASS} value={action.due_date} onChange={(e) => setAction({ ...action, due_date: e.target.value })} /></Field>
                    <Button size="sm" variant="outline" onClick={() => void run({ action: "incident_action", id, ...action }, tr("أُضيف الإجراء"), () => setAction({ action: "", owner: "", due_date: "" }))}><Plus className="me-1 h-4 w-4" />{tr("إضافة")}</Button>
                  </div>
                )}
              </div>
              <div className="rounded-xl border p-3">
                <b className="mb-2 block text-sm">{tr("الملاحظات والمتابعة")}</b>
                <div className="space-y-1.5">
                  {(data.notes as Row[]).map((n) => <div key={n.id} className="rounded-lg bg-slate-50 px-3 py-1.5 text-sm dark:bg-slate-900"><span className="text-xs text-slate-500">{fmtDateTime(n.created_at)} · {n.user_name || ""}</span><p className="whitespace-pre-wrap">{n.note}</p></div>)}
                  {!(data.notes as Row[]).length && <p className="text-sm text-slate-500">{tr("لا ملاحظات")}</p>}
                </div>
                <div className="mt-2 flex gap-2"><input className={INPUT_CLASS} value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr("ملاحظة")} />
                  <Button size="sm" variant="outline" onClick={() => void run({ action: "incident_note", id, note }, tr("أُضيفت الملاحظة"), () => setNote(""))}>{tr("إضافة")}</Button></div>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function HosIncidents() {
  const [data, setData] = useState<Row>({ rows: [], stats: null, users: [], manager: false })
  const [filters, setFilters] = useState({ status: "", kind: "", category: "", from: "", to: "" })
  const [reporting, setReporting] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try { setData(await hosGet<Row>(`view=incidents&${new URLSearchParams(filters).toString()}`)); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [filters])
  useEffect(() => { void load() }, [load])
  const stats = data.stats as Row | null
  const cell = (sev: number, lik: number) => Number((stats?.matrix as Row[] | undefined)?.find((m) => Number(m.severity) === sev && Number(m.likelihood) === lik)?.n || 0)

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <ShieldAlert className="h-5 w-5 text-rose-600" /><b>{tr("بلاغات السلامة والشكاوى")}</b>
        {!data.manager && <span className="text-xs text-slate-500">({tr("بلاغاتك وما كُلّفت بالتحقيق فيه")})</span>}
        <select className={cn(SELECT_CLASS, `w-32`)} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="">{tr("المفتوحة")}</option><option value="all">{tr("الكل")}</option>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
        </select>
        <select className={cn(SELECT_CLASS, `w-28`)} value={filters.kind} onChange={(e) => setFilters({ ...filters, kind: e.target.value })}>
          <option value="">{tr("كل الأنواع")}</option>{Object.entries(INCIDENT_KIND).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
        </select>
        <select className={cn(SELECT_CLASS, `w-32`)} value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
          <option value="">{tr("كل التصنيفات")}</option>{Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
        </select>
        <input type="date" dir="ltr" title={tr("من تاريخ")} className={cn(INPUT_CLASS, `w-36`)} value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        <input type="date" dir="ltr" title={tr("إلى تاريخ")} className={cn(INPUT_CLASS, `w-36`)} value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-rose-600 hover:bg-rose-700" onClick={() => setReporting(true)}><Plus className="me-1.5 h-4 w-4" />{tr("بلاغ جديد")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />
      {stats && (
        <div className="grid gap-2 lg:grid-cols-[auto_1fr]">
          <div className="rounded-xl border bg-white p-3 dark:bg-slate-950">
            <b className="mb-1 block text-sm">{tr("مصفوفة المخاطر — الحوادث المفتوحة")}</b>
            <table className="border-separate border-spacing-0.5 text-center text-xs" dir="ltr">
              <tbody>
                {[5, 4, 3, 2, 1].map((sev) => (
                  <tr key={sev}>
                    <th className="pe-1 text-end font-normal text-slate-500" dir={appDir()}>{tr(SEVERITY[sev])}</th>
                    {[1, 2, 3, 4, 5].map((lik) => {
                      const n = cell(sev, lik), [label, tone] = riskLevel(sev * lik)
                      return <td key={lik} title={`${tr("الشدة")} ${sev} × ${tr("الاحتمال")} ${lik} = ${sev * lik} (${tr(label)})`} className={`h-8 w-10 rounded font-bold ${tone} ${n ? "" : "opacity-40"}`}>{n || ""}</td>
                    })}
                  </tr>
                ))}
                <tr><th />{[1, 2, 3, 4, 5].map((lik) => <th key={lik} className="pt-1 font-normal text-slate-500">{lik}</th>)}</tr>
              </tbody>
            </table>
            <div className="mt-1 text-center text-[11px] text-slate-500">{tr("الاحتمال")} →</div>
          </div>
          <div className="flex flex-wrap content-start gap-2">
            <div className="rounded-xl border bg-white px-4 py-2 dark:bg-slate-950"><div className="text-xs text-slate-500">{tr("بلاغات مفتوحة")}</div><div className="text-2xl font-black">{stats.open}</div></div>
            <div className={`rounded-xl border bg-white px-4 py-2 dark:bg-slate-950 ${Number(stats.overdue_actions) ? "border-rose-300" : ""}`}><div className="text-xs text-slate-500">{tr("إجراءات متأخرة")}</div><div className="text-2xl font-black">{stats.overdue_actions}</div></div>
            {(stats.by_kind as Row[]).map((k) => <div key={k.kind} className="rounded-xl border bg-white px-4 py-2 dark:bg-slate-950"><div className="text-xs text-slate-500">{tr(INCIDENT_KIND[k.kind] || k.kind)} · {tr("90 يوماً")}</div><div className="text-2xl font-black">{k.n}</div></div>)}
            <div className="w-full text-xs text-slate-500">{tr("أكثر التصنيفات (حوادث وكادت أن تقع، 90 يوماً)")}: {(stats.by_category as Row[]).map((c) => `${tr(CATEGORY[c.category] || c.category)} ${c.n}`).join(" · ") || "—"}</div>
          </div>
        </div>
      )}
      <MiniTable rows={data.rows} rowKey={(r) => r.id} maxHeight="calc(100dvh - 14rem)" empty={tr("لا بلاغات")} onOpen={(r) => setOpenId(Number(r.id))}
        columns={[
          { label: tr("الرقم"), render: (r) => <b>{r.inc_no}</b> },
          { label: tr("الوقت"), render: (r) => fmtDateTime(r.occurred_at) },
          { label: tr("النوع"), render: (r) => tr(INCIDENT_KIND[r.kind] || r.kind) },
          { label: tr("التصنيف"), render: (r) => tr(CATEGORY[r.category] || r.category) },
          { label: tr("الخطر"), render: (r) => (["incident", "near_miss"].includes(r.kind) ? <RiskBadge score={Number(r.risk_score)} /> : "") },
          { label: tr("الوصف"), className: "w-full", render: (r) => <span className="line-clamp-1">{r.description}</span> },
          { label: tr("القسم"), render: (r) => r.department_name || "" },
          { label: tr("الحالة"), render: (r) => <Badge value={r.status} labels={STATUS} tone={STATUS_TONE[r.status]} /> },
          { label: tr("إجراءات مفتوحة"), render: (r) => r.open_actions || "" },
          { label: "", render: (r) => <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setOpenId(Number(r.id))}>{tr("فتح")}</Button> },
        ]} />
      <ReportDialog open={reporting} onClose={() => setReporting(false)} onDone={(m) => { setReporting(false); setNotice(m); void load() }} />
      {openId && <IncidentView id={openId} users={data.users || []} onClose={() => setOpenId(null)} onChanged={() => void load()} />}
    </div>
  )
}
