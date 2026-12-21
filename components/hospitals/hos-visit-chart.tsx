"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, CheckCircle2, FlaskConical, Loader2, PackageSearch, Pill, Plus, Save, ScanLine, ShieldPlus, Stethoscope, Trash2, X } from "lucide-react"
import { AllergiesDialog, NEWS_RISK, NewsBadge, RxAlertList, RxAlertsDialog } from "@/components/hospitals/hos-safety"
import { Button } from "@/components/ui/button"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { SearchableSelect } from "@/components/common/searchable-select"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import {
  Badge, errorText, Field, fmtDate, fmtDateTime, genderName, hosDelete, hosGet, hosPost, HosTabs, INPUT_CLASS, LAB_STATUS, matches, MiniTable, money, PRIORITY,
  RAD_STATUS, type Row, SELECT_CLASS, useHosSetup, VISIT_STATUS,
} from "@/components/hospitals/hos-shared"

// ملف الزيارة (صفحة الطبيب ومحطة التمريض): الملاحظات السريرية، العلامات الحيوية، التشخيص، طلبات المختبر والأشعة، الوصفات، الخدمات، السجل.
// mode=doctor: كل الأقسام قابلة للتعديل؛ mode=nurse: العلامات الحيوية وملاحظات التمريض فقط، والباقي للعرض.
type Tab = "notes" | "vitals" | "diagnoses" | "lab" | "radiology" | "rx" | "services" | "nursing" | "history"
type RxLine = { product_id: number | null; drug_name: string; dose: string; route: string; frequency: string; duration_days: string; quantity: string; instructions: string }
const blankRx = (): RxLine => ({ product_id: null, drug_name: "", dose: "", route: "", frequency: "", duration_days: "", quantity: "", instructions: "" })
const ROUTES = ["", "فموي", "وريدي", "عضلي", "تحت الجلد", "موضعي", "استنشاق", "شرجي", "قطرة"]
const VITALS: [string, string][] = [["temperature", "الحرارة °C"], ["pulse", "النبض"], ["bp_systolic", "الضغط الانقباضي"], ["bp_diastolic", "الضغط الانبساطي"], ["resp_rate", "التنفس"],
  ["spo2", "الأكسجين %"], ["weight", "الوزن كغ"], ["height", "الطول سم"], ["glucose", "السكر"], ["pain_score", "الألم 0-10"]]

export function VisitChart({ visitId, mode, onChanged }: { visitId: number; mode: "doctor" | "nurse"; onChanged?: () => void }) {
  const { setup } = useHosSetup()
  const [data, setData] = useState<Row | null>(null)
  const [tab, setTab] = useState<Tab>(mode === "doctor" ? "notes" : "nursing")
  const [notes, setNotes] = useState<Row>({})
  const [vitals, setVitals] = useState<Row>({})
  const [dx, setDx] = useState<Row[]>([])
  const [dxPick, setDxPick] = useState("")
  const [labPick, setLabPick] = useState<number[]>([])
  const [radPick, setRadPick] = useState<number[]>([])
  const [priority, setPriority] = useState("routine")
  const [qOrder, setQOrder] = useState("")
  const [clinical, setClinical] = useState("")
  const [rx, setRx] = useState<RxLine[]>([blankRx()])
  const [rxPicker, setRxPicker] = useState<number | null>(null)
  const [svcPick, setSvcPick] = useState("")
  const [svcQty, setSvcQty] = useState("1")
  const [nurseNote, setNurseNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<null | { message: string; run: () => void }>(null)
  const [allergiesOpen, setAllergiesOpen] = useState(false)
  const [rxAlerts, setRxAlerts] = useState<Row[] | null>(null)
  const doctor = mode === "doctor"
  // الوصفة: فحص السلامة أولاً (E1)؛ لا تنبيهات ⇐ حفظ مباشر، وإلا نافذة التنبيهات (المانع يحتاج سبب تجاوز)
  const saveRx = async (overrideReason?: string) => {
    setBusy(true); setError("")
    try {
      if (overrideReason === undefined) {
        const { alerts } = await hosPost<{ alerts: Row[] }>({ action: "rx_check", visit_id: visitId, items: rx })
        if (alerts.length) { setRxAlerts(alerts); return }
      }
      setRxAlerts(null)
      await hosPost({ action: "prescription", visit_id: visitId, items: rx, override_reason: overrideReason || "" })
      setRx([blankRx()]); setNotice(tr("تم حفظ الوصفة")); await load(); onChanged?.()
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }

  const load = async () => {
    try {
      const res = await hosGet<Row>(`view=visit&id=${visitId}`)
      setData(res)
      setNotes({ chief_complaint: res.visit.chief_complaint || "", history: res.visit.history || "", examination: res.visit.examination || "", plan: res.visit.plan || "", notes: res.visit.notes || "" })
      setDx(res.diagnoses.map((d: Row) => ({ diagnosis_id: d.diagnosis_id, code: d.code, name: d.name, is_primary: d.is_primary, note: d.note || "" })))
      setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل الزيارة"))) }
  }
  useEffect(() => { setData(null); setTab(doctor ? "notes" : "nursing"); setRx([blankRx()]); setLabPick([]); setRadPick([]); void load() }, [visitId]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<unknown>, message: string, after?: () => void) => {
    setBusy(true); setError(""); setNotice("")
    try { await fn(); setNotice(message); after?.(); await load(); onChanged?.() } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  const labTests = useMemo(() => setup.lab_tests.filter((t) => t.is_active && matches(`${t.name} ${t.code ?? ""}`, qOrder)), [setup.lab_tests, qOrder])
  const radExams = useMemo(() => setup.radiology_exams.filter((t) => t.is_active && matches(`${t.name} ${t.code ?? ""} ${t.modality ?? ""}`, qOrder)), [setup.radiology_exams, qOrder])
  if (!data) return <div className="flex flex-1 items-center justify-center p-10 text-slate-500">{error ? <FormErrorMessages error={error} /> : <Loader2 className="h-6 w-6 animate-spin" />}</div>
  const { visit, patient } = data
  const closed = visit.status === "done" || visit.status === "cancelled"
  const lastVitals = data.vitals[0]

  const area = (key: string, label: string, rows = 3) => (
    <Field label={tr(label)} wide><textarea rows={rows} disabled={!doctor} className={cn(INPUT_CLASS, `h-auto py-1.5`)} value={notes[key] ?? ""} onChange={(e) => setNotes({ ...notes, [key]: e.target.value })} /></Field>
  )
  const pickList = (items: Row[], picked: number[], setPicked: (v: number[]) => void) => (
    <div className="grid max-h-60 grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-1 overflow-y-auto rounded-lg border p-2">
      {items.map((t) => (
        <label key={t.id} className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm ${picked.includes(t.id) ? "bg-teal-50 text-teal-900" : "hover:bg-slate-50"}`}>
          <input type="checkbox" className="accent-teal-600" checked={picked.includes(t.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, t.id] : picked.filter((x) => x !== t.id))} />
          <span className="grow truncate">{t.name}</span><span className="text-xs text-slate-500">{money(t.price)}</span>
        </label>
      ))}
      {!items.length && <p className="col-span-full p-2 text-center text-xs text-slate-400">{tr("لا نتائج")}</p>}
    </div>
  )

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "notes", label: tr("الملاحظات السريرية") }, { key: "vitals", label: tr("العلامات الحيوية"), count: data.vitals.length },
    { key: "diagnoses", label: tr("التشخيص"), count: data.diagnoses.length }, { key: "lab", label: tr("المختبر"), count: data.lab_orders.length },
    { key: "radiology", label: tr("الأشعة"), count: data.radiology_orders.length }, { key: "rx", label: tr("الوصفات"), count: data.prescriptions.length },
    { key: "services", label: tr("الخدمات"), count: data.services.length }, { key: "nursing", label: tr("ملاحظات التمريض"), count: data.nurse_notes.length },
    { key: "history", label: tr("الزيارات السابقة"), count: data.history.length },
  ]

  return (
    <div dir={appDir()} className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-white p-3 dark:bg-slate-950">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-100 text-lg font-bold text-teal-700">{String(patient.full_name).slice(0, 1)}</div>
        <div className="min-w-0 grow">
          <div className="flex flex-wrap items-center gap-2"><b className="text-lg">{patient.full_name}</b><Badge value={visit.status} labels={VISIT_STATUS} />{visit.is_followup && <Badge value={tr("مراجعة")} tone="bg-violet-100 text-violet-700" />}</div>
          <div className="flex flex-wrap gap-x-4 text-xs text-slate-500">
            <span>{tr("ملف")} <b>{patient.mrn}</b></span><span>{tr("تسجيل")} <b>{visit.visit_no}</b></span><span>{genderName(patient.gender)} {patient.age ?? ""}</span>
            {patient.blood_type && <span>{tr("فصيلة")} {patient.blood_type}</span>}<span>{visit.doctor_name}</span>{patient.insurer_name && <span>{patient.insurer_name}</span>}
            {lastVitals && <span>{tr("آخر علامات")}: {[lastVitals.temperature && `${Number(lastVitals.temperature)}°`, lastVitals.bp_systolic && `${lastVitals.bp_systolic}/${lastVitals.bp_diastolic}`, lastVitals.pulse && `${tr("نبض")} ${lastVitals.pulse}`, lastVitals.spo2 && `SpO2 ${lastVitals.spo2}%`].filter(Boolean).join(" · ")}</span>}
          </div>
        </div>
        {doctor && !closed && <>
          {visit.status === "waiting" && <Button variant="outline" disabled={busy} onClick={() => void run(() => hosPost({ action: "visit_status", visit_id: visitId, status: "in_progress" }), tr("بدأ الكشف"))}><Stethoscope className="me-1.5 h-4 w-4" />{tr("بدء الكشف")}</Button>}
          <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => setConfirm({ message: tr("إنهاء الزيارة؟"), run: () => void run(() => hosPost({ action: "visit_status", visit_id: visitId, status: "done" }), tr("انتهت الزيارة")) })}><CheckCircle2 className="me-1.5 h-4 w-4" />{tr("إنهاء الزيارة")}</Button>
        </>}
      </div>
      <div className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-1.5 text-sm ${data.allergy_list.length || patient.allergies || patient.chronic_diseases ? "border-rose-200 bg-rose-50 text-rose-800" : "text-slate-500"}`}>
        <AlertTriangle className="h-4 w-4" /><b>{tr("حساسية")}:</b>
        {data.allergy_list.map((a: Row) => <span key={a.id} dir="ltr" className={`rounded-full px-2 py-0.5 text-xs font-semibold ${a.severity === "severe" ? "bg-rose-600 text-white" : "bg-rose-100 text-rose-800"}`} title={a.reaction || ""}>{a.allergen}</span>)}
        {patient.allergies && <span>{patient.allergies}</span>}
        {!data.allergy_list.length && !patient.allergies && <span>{tr("لا حساسية مسجلة")}</span>}
        {patient.chronic_diseases && <span className="ms-2"><b>{tr("أمراض مزمنة")}:</b> {patient.chronic_diseases}</span>}
        <span className="grow" />
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setAllergiesOpen(true)}><ShieldPlus className="me-1 h-3.5 w-3.5" />{tr("إدارة الحساسية")}</Button>
      </div>
      <HosTabs value={tab} onChange={(key) => { setTab(key); setQOrder(""); setError(""); setNotice("") }} tabs={tabs} />
      <FormErrorMessages error={error} />
      {notice && <p className="rounded-lg bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">{notice}</p>}

      <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border bg-white p-3 dark:bg-slate-950">
        {tab === "notes" && (
          <div className="grid gap-3">
            {area("chief_complaint", "الشكوى الرئيسية", 2)}{area("history", "القصة المرضية")}{area("examination", "الفحص السريري")}{area("plan", "الخطة العلاجية")}{area("notes", "ملاحظات")}
            {doctor && <div className="flex justify-end"><Button className="bg-teal-600 hover:bg-teal-700" disabled={busy || visit.status === "cancelled"} onClick={() => void run(() => hosPost({ action: "visit_notes", visit_id: visitId, ...notes }), tr("تم حفظ الملاحظات"))}><Save className="me-1.5 h-4 w-4" />{tr("حفظ")}</Button></div>}
          </div>
        )}

        {tab === "vitals" && (
          <div className="grid gap-3">
            {visit.status !== "cancelled" && <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] items-end gap-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
              {VITALS.map(([key, label]) => <Field key={key} label={tr(label)}><input className={INPUT_CLASS} type="number" dir="ltr" value={vitals[key] ?? ""} onChange={(e) => setVitals({ ...vitals, [key]: e.target.value })} /></Field>)}
              <Field label={tr("الوعي (AVPU)")}><select className={SELECT_CLASS} value={vitals.avpu ?? ""} onChange={(e) => setVitals({ ...vitals, avpu: e.target.value })}>
                <option value="" />{[["A", "واعٍ (A)"], ["C", "تشوش جديد (C)"], ["V", "يستجيب للصوت (V)"], ["P", "يستجيب للألم (P)"], ["U", "لا يستجيب (U)"]].map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select></Field>
              <label className="flex h-9 items-center gap-1.5 text-sm"><input type="checkbox" checked={!!vitals.on_oxygen} onChange={(e) => setVitals({ ...vitals, on_oxygen: e.target.checked })} />{tr("على أكسجين")}</label>
              <Field label={tr("ملاحظة")}><input className={INPUT_CLASS} value={vitals.note ?? ""} onChange={(e) => setVitals({ ...vitals, note: e.target.value })} /></Field>
              <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={async () => {
                setBusy(true); setError(""); setNotice("")
                try {
                  const res = await hosPost<Row>({ action: "vitals", visit_id: visitId, ...vitals })
                  setVitals({})
                  setNotice(res.news2 != null ? `${tr("تم تسجيل العلامات الحيوية")} — NEWS2 = ${res.news2} (${tr(NEWS_RISK[res.news2_risk] || "")})` : tr("تم تسجيل العلامات الحيوية"))
                  await load(); onChanged?.()
                } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
              }}><Plus className="me-1.5 h-4 w-4" />{tr("تسجيل")}</Button>
            </div>}
            <MiniTable rows={data.vitals} rowKey={(r) => r.id} empty={tr("لا قراءات")}
              columns={[{ label: tr("الوقت"), render: (r) => fmtDateTime(r.taken_at) }, { label: "NEWS2", render: (r) => <NewsBadge score={r.news2} risk={r.news2_risk} /> }, { label: "AVPU", render: (r) => `${r.avpu || ""}${r.on_oxygen ? " O2" : ""}` }, ...VITALS.map(([key, label]) => ({ label: tr(label), render: (r: Row) => (r[key] == null ? "" : Number(r[key])) })),
                { label: tr("ملاحظة"), render: (r) => r.note }, { label: tr("بواسطة"), render: (r) => r.user_name }]} />
          </div>
        )}

        {tab === "diagnoses" && (
          <div className="grid gap-3">
            {doctor && <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[min(280px,100%)] flex-1"><Field label={tr("إضافة تشخيص")}>
                <SearchableSelect value={dxPick} options={setup.diagnoses.filter((d) => d.is_active).map((d) => ({ id: String(d.id), name: `${d.code ? `${d.code} — ` : ""}${d.name}` }))} optionLabel="name" optionValue="id"
                  onChange={(v) => { setDxPick(""); const d = setup.diagnoses.find((x) => String(x.id) === String(v)); if (d && !dx.some((x) => x.diagnosis_id === d.id)) setDx([...dx, { diagnosis_id: d.id, code: d.code, name: d.name, is_primary: !dx.length, note: "" }]) }} />
              </Field></div>
              <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => void run(() => hosPost({ action: "diagnoses", visit_id: visitId, lines: dx }), tr("تم حفظ التشخيص"))}><Save className="me-1.5 h-4 w-4" />{tr("حفظ التشخيص")}</Button>
            </div>}
            <MiniTable rows={dx} rowKey={(r) => r.diagnosis_id} empty={tr("لا تشخيص")}
              columns={[
                { label: tr("رئيسي"), render: (r) => <input type="radio" disabled={!doctor} checked={Boolean(r.is_primary)} onChange={() => setDx(dx.map((x) => ({ ...x, is_primary: x.diagnosis_id === r.diagnosis_id })))} /> },
                { label: tr("الرمز"), render: (r) => r.code }, { label: tr("التشخيص"), className: "w-full whitespace-normal", render: (r) => r.name },
                { label: tr("ملاحظة"), render: (r) => <input className={cn(INPUT_CLASS, `h-8 w-48`)} disabled={!doctor} value={r.note} onChange={(e) => setDx(dx.map((x) => (x.diagnosis_id === r.diagnosis_id ? { ...x, note: e.target.value } : x)))} /> },
                ...(doctor ? [{ label: "", render: (r: Row) => <button type="button" className="text-rose-600" onClick={() => setDx(dx.filter((x) => x.diagnosis_id !== r.diagnosis_id))}><X className="h-4 w-4" /></button> }] : []),
              ]} />
          </div>
        )}

        {(tab === "lab" || tab === "radiology") && (
          <div className="grid gap-3">
            {doctor && visit.status !== "cancelled" && <div className="grid gap-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[min(220px,100%)] flex-1"><Field label={tab === "lab" ? tr("بحث في الفحوص") : tr("بحث في صور الأشعة")}><input className={INPUT_CLASS} value={qOrder} onChange={(e) => setQOrder(e.target.value)} /></Field></div>
                <Field label={tr("الأولوية")}><select className={cn(SELECT_CLASS, `w-36`)} value={priority} onChange={(e) => setPriority(e.target.value)}>{Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{tr(v)}</option>)}</select></Field>
              </div>
              {tab === "lab" ? pickList(labTests, labPick, setLabPick) : pickList(radExams, radPick, setRadPick)}
              {tab === "radiology" && <Field label={tr("معلومات سريرية لأخصائي الأشعة")}><input className={INPUT_CLASS} value={clinical} onChange={(e) => setClinical(e.target.value)} /></Field>}
              <div className="flex justify-end">
                <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy || !(tab === "lab" ? labPick : radPick).length}
                  onClick={() => void (tab === "lab"
                    ? run(() => hosPost({ action: "lab_order", visit_id: visitId, test_ids: labPick, priority }), tr("تم إرسال الطلب للمختبر"), () => setLabPick([]))
                    : run(() => hosPost({ action: "radiology_order", visit_id: visitId, exam_ids: radPick, priority, clinical_info: clinical }), tr("تم إرسال الطلب للأشعة"), () => { setRadPick([]); setClinical("") }))}>
                  {tab === "lab" ? <FlaskConical className="me-1.5 h-4 w-4" /> : <ScanLine className="me-1.5 h-4 w-4" />}{tr("إرسال الطلب")} ({(tab === "lab" ? labPick : radPick).length})
                </Button>
              </div>
            </div>}
            {tab === "lab" ? data.lab_orders.map((o: Row) => (
              <div key={o.id} className="rounded-lg border p-2">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-sm"><b>{o.order_no}</b><Badge value={o.status} labels={LAB_STATUS} /><Badge value={o.priority} labels={PRIORITY} />
                  <span className="text-xs text-slate-500">{fmtDateTime(o.ordered_at)} · {o.doctor_name}</span>
                  {o.nurse_seen_at && <span className="text-xs text-teal-700">✓ {tr("اطلع التمريض")} ({o.nurse_seen_by})</span>}<span className="grow" />
                  {doctor && o.status === "ordered" && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirm({ message: tr("إلغاء طلب المختبر؟"), run: () => void run(() => hosPost({ action: "order_cancel", kind: "lab", id: o.id }), tr("تم إلغاء الطلب")) })}><Trash2 className="h-4 w-4" /></Button>}
                </div>
                <MiniTable rows={o.items} rowKey={(r) => r.id} rowClass={(r) => (r.flag === "H" || r.flag === "L" ? "text-rose-700 font-bold" : "")}
                  columns={[{ label: tr("الفحص"), className: "w-full", render: (r) => r.test_name }, { label: tr("النتيجة"), render: (r) => r.result ?? "—" }, { label: tr("العلامة"), render: (r) => (r.flag === "H" ? tr("مرتفع") : r.flag === "L" ? tr("منخفض") : r.flag === "N" ? tr("طبيعي") : "") },
                    { label: tr("الوحدة"), render: (r) => r.unit }, { label: tr("المدى الطبيعي"), render: (r) => r.normal_range }]} />
              </div>
            )) : data.radiology_orders.map((o: Row) => (
              <div key={o.id} className="rounded-lg border p-2 text-sm">
                <div className="flex flex-wrap items-center gap-2"><b>{o.order_no}</b><span>{o.exam_name}</span><Badge value={o.status} labels={RAD_STATUS} /><Badge value={o.priority} labels={PRIORITY} />
                  <span className="text-xs text-slate-500">{fmtDateTime(o.ordered_at)}</span>{o.nurse_seen_at && <span className="text-xs text-teal-700">✓ {tr("اطلع التمريض")}</span>}<span className="grow" />
                  {doctor && o.status === "ordered" && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirm({ message: tr("إلغاء طلب الأشعة؟"), run: () => void run(() => hosPost({ action: "order_cancel", kind: "radiology", id: o.id }), tr("تم إلغاء الطلب")) })}><Trash2 className="h-4 w-4" /></Button>}
                </div>
                {(o.findings || o.impression) && <div className="mt-2 grid gap-1 rounded-md bg-slate-50 p-2 dark:bg-slate-900">{o.findings && <p className="whitespace-pre-wrap"><b>{tr("الوصف")}:</b> {o.findings}</p>}{o.impression && <p className="whitespace-pre-wrap"><b>{tr("الخلاصة")}:</b> {o.impression}</p>}</div>}
              </div>
            ))}
            {!(tab === "lab" ? data.lab_orders : data.radiology_orders).length && <p className="p-4 text-center text-sm text-slate-400">{tr("لا طلبات")}</p>}
          </div>
        )}

        {tab === "rx" && (
          <div className="grid gap-3">
            {doctor && visit.status !== "cancelled" && <div className="grid gap-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
              {rx.map((line, index) => (
                <div key={index} className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] items-end gap-2 rounded-md border bg-white p-2 dark:bg-slate-950">
                  <div className="col-span-2 flex items-end gap-1"><div className="grow"><Field label={tr("الدواء")}><input className={INPUT_CLASS} value={line.drug_name} onChange={(e) => setRx(rx.map((x, i) => (i === index ? { ...x, drug_name: e.target.value, product_id: null } : x)))} /></Field></div>
                    <Button size="icon" variant="outline" className="h-9 w-9" title={tr("اختيار صنف من الأصناف")} onClick={() => setRxPicker(index)}><PackageSearch className="h-4 w-4" /></Button></div>
                  <Field label={tr("الجرعة")}><input className={INPUT_CLASS} value={line.dose} onChange={(e) => setRx(rx.map((x, i) => (i === index ? { ...x, dose: e.target.value } : x)))} /></Field>
                  <Field label={tr("الطريقة")}><select className={SELECT_CLASS} value={line.route} onChange={(e) => setRx(rx.map((x, i) => (i === index ? { ...x, route: e.target.value } : x)))}>{ROUTES.map((r) => <option key={r} value={r}>{r ? tr(r) : "—"}</option>)}</select></Field>
                  <Field label={tr("التكرار")}><input className={INPUT_CLASS} value={line.frequency} onChange={(e) => setRx(rx.map((x, i) => (i === index ? { ...x, frequency: e.target.value } : x)))} /></Field>
                  <Field label={tr("المدة (يوم)")}><input className={INPUT_CLASS} type="number" dir="ltr" value={line.duration_days} onChange={(e) => setRx(rx.map((x, i) => (i === index ? { ...x, duration_days: e.target.value } : x)))} /></Field>
                  <Field label={tr("الكمية")}><input className={INPUT_CLASS} type="number" dir="ltr" value={line.quantity} onChange={(e) => setRx(rx.map((x, i) => (i === index ? { ...x, quantity: e.target.value } : x)))} /></Field>
                  <div className="col-span-2"><Field label={tr("تعليمات")}><input className={INPUT_CLASS} value={line.instructions} onChange={(e) => setRx(rx.map((x, i) => (i === index ? { ...x, instructions: e.target.value } : x)))} /></Field></div>
                  <Button size="icon" variant="ghost" className="h-9 w-9 text-rose-600" onClick={() => setRx(rx.length > 1 ? rx.filter((_, i) => i !== index) : [blankRx()])}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
              <div className="flex flex-wrap justify-between gap-2">
                <Button variant="outline" onClick={() => setRx([...rx, blankRx()])}><Plus className="me-1.5 h-4 w-4" />{tr("دواء آخر")}</Button>
                <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => void saveRx()}><Pill className="me-1.5 h-4 w-4" />{tr("حفظ الوصفة")}</Button>
              </div>
            </div>}
            {data.prescriptions.map((r: Row) => (
              <div key={r.id} className="rounded-lg border p-2 text-sm">
                <div className="mb-1 flex flex-wrap items-center gap-2"><b>{tr("وصفة")} #{r.id}</b><Badge value={r.status} labels={{ active: "فعّالة", dispensed: "مصروفة", cancelled: "ملغاة" }} />
                  <span className="text-xs text-slate-500">{fmtDateTime(r.created_at)} · {r.doctor_name}</span>{r.nurse_seen_at && <span className="text-xs text-teal-700">✓ {tr("اطلع التمريض")} ({r.nurse_seen_by})</span>}<span className="grow" />
                  {doctor && r.status === "active" && <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setConfirm({ message: tr("إلغاء الوصفة؟"), run: () => void run(() => hosPost({ action: "order_cancel", kind: "prescription", id: r.id }), tr("تم إلغاء الوصفة")) })}><Trash2 className="h-4 w-4" /></Button>}
                </div>
                {r.alerts?.length > 0 && <details className="mb-1"><summary className="cursor-pointer text-xs font-semibold text-amber-700">{tr("تنبيهات السلامة")} ({r.alerts.length}){r.override_reason ? ` — ${tr("سبب التجاوز")}: ${r.override_reason}` : ""}</summary><div className="mt-1"><RxAlertList alerts={r.alerts} /></div></details>}
                <MiniTable rows={r.items} rowKey={(x) => x.id} columns={[{ label: tr("الدواء"), className: "w-full", render: (x) => x.drug_name }, { label: tr("الجرعة"), render: (x) => x.dose },
                  { label: tr("الطريقة"), render: (x) => x.route }, { label: tr("التكرار"), render: (x) => x.frequency }, { label: tr("المدة"), render: (x) => x.duration_days }, { label: tr("الكمية"), render: (x) => (x.quantity == null ? "" : Number(x.quantity)) }, { label: tr("تعليمات"), render: (x) => x.instructions }]} />
              </div>
            ))}
            <ProductSearchPopup visible={rxPicker != null} onClose={() => setRxPicker(null)} priceCategoryId={1} ShowSelect={false} searchText="" productTypes={[1]} selectBaseProduct title={tr("اختيار الدواء")}
              onSelect={(products: Row[]) => { const picked = products[0]; const index = rxPicker; setRxPicker(null); if (picked?.id && index != null) setRx(rx.map((x, i) => (i === index ? { ...x, product_id: picked.id, drug_name: picked.product_name } : x))) }} />
          </div>
        )}

        {tab === "services" && (
          <div className="grid gap-3">
            {visit.status !== "cancelled" && <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[min(260px,100%)] flex-1"><Field label={tr("الخدمة")}><SearchableSelect value={svcPick} options={setup.services.filter((s) => s.is_active).map((s) => ({ id: String(s.id), name: `${s.name} — ${money(s.price)}` }))} optionLabel="name" optionValue="id" onChange={(v) => setSvcPick(String(v || ""))} /></Field></div>
              <Field label={tr("الكمية")}><input className={cn(INPUT_CLASS, `w-24`)} type="number" dir="ltr" value={svcQty} onChange={(e) => setSvcQty(e.target.value)} /></Field>
              <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy || !svcPick} onClick={() => void run(() => hosPost({ action: "clinical_service", visit_id: visitId, service_id: svcPick, quantity: Number(svcQty) || 1 }), tr("تمت إضافة الخدمة"), () => { setSvcPick(""); setSvcQty("1") })}><Plus className="me-1.5 h-4 w-4" />{tr("إضافة")}</Button>
            </div>}
            <MiniTable rows={data.services} rowKey={(r) => r.id} empty={tr("لا خدمات")}
              columns={[{ label: tr("الخدمة"), className: "w-full", render: (r) => r.service_name }, { label: tr("الكمية"), render: (r) => Number(r.quantity) }, { label: tr("السعر"), render: (r) => money(r.unit_price) },
                { label: tr("أضافها"), render: (r) => <span className="text-xs text-slate-500">{r.user_name || ""} {fmtDateTime(r.created_at)}</span> },
                { label: tr("الحالة"), render: (r) => (r.billed ? <Badge value={tr("مفوتر")} tone="bg-emerald-100 text-emerald-800" /> : <Badge value={tr("غير مفوتر")} />) },
                ...(visit.status !== "cancelled" ? [{ label: "", render: (r: Row) => !r.billed && <button type="button" className="text-rose-600" onClick={() => setConfirm({ message: tr("حذف الخدمة؟"), run: () => void run(() => hosDelete(`kind=visit_service&id=${r.id}`), tr("تم الحذف")) })}><Trash2 className="h-4 w-4" /></button> }] : [])]} />
          </div>
        )}

        {tab === "nursing" && (
          <div className="grid gap-3">
            {mode === "nurse" && visit.status !== "cancelled" && <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[min(260px,100%)] flex-1"><Field label={tr("ملاحظة تمريضية")}><textarea rows={2} className={cn(INPUT_CLASS, `h-auto py-1.5`)} value={nurseNote} onChange={(e) => setNurseNote(e.target.value)} /></Field></div>
              <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy || !nurseNote.trim()} onClick={() => void run(() => hosPost({ action: "nurse_note", visit_id: visitId, note: nurseNote }), tr("تم حفظ الملاحظة"), () => setNurseNote(""))}><Save className="me-1.5 h-4 w-4" />{tr("حفظ")}</Button>
            </div>}
            {data.nurse_notes.map((n: Row) => <div key={n.id} className="rounded-lg border p-2 text-sm"><div className="text-xs text-slate-500">{fmtDateTime(n.created_at)} · {n.user_name}</div><p className="whitespace-pre-wrap">{n.note}</p></div>)}
            {!data.nurse_notes.length && <p className="p-4 text-center text-sm text-slate-400">{tr("لا ملاحظات")}</p>}
          </div>
        )}

        {tab === "history" && (
          <MiniTable rows={data.history} rowKey={(r) => r.id} empty={tr("لا زيارات سابقة")}
            columns={[{ label: tr("التاريخ"), render: (r) => fmtDate(r.visit_date) }, { label: tr("التسجيل"), render: (r) => r.visit_no }, { label: tr("الطبيب"), render: (r) => r.doctor_name },
              { label: tr("التشخيص"), className: "w-full whitespace-normal", render: (r) => r.diagnoses }, { label: tr("الحالة"), render: (r) => <Badge value={r.status} labels={VISIT_STATUS} /> }]} />
        )}
      </div>
      <AllergiesDialog patientId={Number(patient.id)} open={allergiesOpen} onClose={() => setAllergiesOpen(false)} onChanged={() => void load()} />
      <RxAlertsDialog alerts={rxAlerts} onCancel={() => setRxAlerts(null)} onConfirm={(reason) => void saveRx(reason)} />
      <ConfirmDialogYesNo useAppDialog visible={Boolean(confirm)} message={confirm?.message || ""}
        onConfirm={() => { const go = confirm?.run; setConfirm(null); go?.() }} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
    </div>
  )
}
