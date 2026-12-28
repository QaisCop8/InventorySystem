"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Ban, CheckCircle2, Droplets, HeartHandshake, PackagePlus, Plus, RefreshCw, Send, Trash2, UserPlus, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { ReportGrid } from "@/components/reports/report-grid"
import {
  Badge, errorText, Field, fmtDate, fmtDateTime, HOS_SMALL_DIALOG_CLASS, HosTabs, hosGet, hosPost, INPUT_CLASS, MiniTable, Notice, PatientPicker, PRIORITY, ReasonDialog,
  type Row, SELECT_CLASS, useHosSetup,
} from "@/components/hospitals/hos-shared"

// بنك الدم (lib/hospital-care.ts): المخزون المتاح حسب المكوّن والفصيلة، طلبات الدم المفتوحة والصرف بفحص التوافق،
// الوحدات (حجر ← فحص ← متاحة، إتلاف، وحدة واردة)، المتبرعون والتبرع.
const UNIT_STATUS: Record<string, string> = { quarantine: "في الحجر", available: "متاحة", issued: "مصروفة", discarded: "متلفة" }
const UNIT_TONE: Record<string, string> = { quarantine: "bg-amber-100 text-amber-800", available: "bg-emerald-100 text-emerald-800", issued: "bg-slate-100 text-slate-800", discarded: "bg-slate-200 text-slate-500" }
const GROUPS = ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"]
const REQ_STATUS: Record<string, string> = { open: "مفتوح", partial: "صُرف جزئياً", fulfilled: "مكتمل", cancelled: "ملغى" }

function BloodGroupSelect({ abo, rh, onChange }: { abo: string; rh: string; onChange: (abo: string, rh: string) => void }) {
  return (
    <select className={SELECT_CLASS} value={abo && rh ? `${abo}${rh}` : ""} onChange={(e) => { const v = e.target.value; onChange(v.slice(0, -1), v.slice(-1)) }}>
      <option value="" />{GROUPS.map((g) => <option key={g} value={g} dir="ltr">{g}</option>)}
    </select>
  )
}

function RequestDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setPatient(null); setForm({ component_id: "", units: 1, priority: "routine", indication: "" }); setError("") } }, [open])
  const save = async () => {
    setError("")
    if (!patient) { setError(tr("اختر المريض")); return }
    try { const res = await hosPost<Row>({ action: "blood_request", patient_id: patient.id, ...form }); onDone(`${tr("سُجّل طلب الدم")} ${res.request_no}`) }
    catch (cause) { setError(errorText(cause, tr("تعذر حفظ الطلب"))) }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><Droplets className="h-5 w-5 text-rose-600" />{tr("طلب دم")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("المريض")} wide required><PatientPicker value={patient} onChange={setPatient} /></Field>
          <Field label={tr("المكوّن")} required>
            <select className={SELECT_CLASS} value={form.component_id} onChange={(e) => setForm({ ...form, component_id: e.target.value })}>
              <option value="" />{(setup.blood_components || []).filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label={tr("عدد الوحدات")}><input type="number" dir="ltr" min={1} className={INPUT_CLASS} value={form.units} onChange={(e) => setForm({ ...form, units: e.target.value })} /></Field>
          <Field label={tr("الأولوية")}>
            <select className={SELECT_CLASS} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              <option value="routine">{tr("عادي")}</option><option value="urgent">{tr("مستعجل")}</option><option value="emergency">{tr("طارئ")}</option>
            </select>
          </Field>
          <Field label={tr("سبب الطلب")} wide required><input className={INPUT_CLASS} value={form.indication} onChange={(e) => setForm({ ...form, indication: e.target.value })} /></Field>
        </div>
        <p className="text-xs text-slate-500">{tr("يُفوتر الدم على إدخال المريض الحالي أو تسجيله المفتوح")}</p>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button>
          <Button className="bg-rose-600 hover:bg-rose-700" onClick={() => void save()}><Send className="me-1.5 h-4 w-4" />{tr("إرسال الطلب")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function IssueDialog({ request, onClose, onDone }: { request: Row | null; onClose: () => void; onDone: (message: string) => void }) {
  const [data, setData] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const load = useCallback(() => {
    if (!request) return
    hosGet<Row>(`view=blood-compatible&id=${request.id}`).then(setData).catch((cause) => setError(errorText(cause, tr("تعذر التحميل"))))
  }, [request])
  useEffect(() => { setData(null); setError(""); load() }, [load])
  const issue = async (unit: Row, uncrossmatched: boolean) => {
    setError("")
    try {
      const res = await hosPost<Row>({ action: "blood_issue", id: request!.id, unit_id: unit.id, uncrossmatched })
      if (res.issued >= res.units) onDone(tr("اكتمل صرف الطلب")); else load()
    } catch (cause) { setError(errorText(cause, tr("تعذر الصرف"))) }
  }
  if (!request) return null
  const known = !!data?.patient_blood_type
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{tr("صرف دم")} — {request.request_no}</DialogTitle>
        <div className="text-sm">{request.full_name} · {request.component_name} · {tr("الفصيلة")}: <b dir="ltr">{data?.patient_blood_type || tr("غير مسجلة")}</b> · {request.issued}/{request.units}</div>
        {!known && <Notice tone="warn" text={request.priority === "emergency" ? tr("فصيلة المريض غير مسجلة — يُسمح بالصرف الطارئ بوحدة معطٍ عام فقط") : tr("فصيلة المريض غير مسجلة في ملفه — سجّلها قبل الصرف")} />}
        <FormErrorMessages error={error} />
        <MiniTable rows={data?.units || []} rowKey={(u) => u.id} maxHeight={360} empty={tr("لا وحدات متاحة من هذا المكوّن")}
          rowClass={(u) => (known && !u.compatible ? "opacity-40" : "")}
          columns={[
            { label: tr("الوحدة"), render: (u) => <b>{u.unit_no}</b> },
            { label: tr("الفصيلة"), render: (u) => <span dir="ltr">{u.abo}{u.rh}</span> },
            { label: tr("تنتهي"), render: (u) => `${fmtDate(u.expires_on)} (${u.days_left} ${tr("يوم")})` },
            { label: tr("التوافق"), render: (u) => (known ? (u.compatible ? <span className="font-bold text-emerald-700">{tr("متوافقة")}</span> : <span className="text-rose-600">{tr("غير متوافقة")}</span>) : u.universal ? tr("معطٍ عام") : "") },
            {
              label: "", render: (u) => known
                ? (u.compatible ? <Button size="sm" className="h-7 bg-teal-600 px-2 text-xs hover:bg-teal-700" onClick={() => void issue(u, false)}>{tr("صرف")}</Button> : null)
                : (u.universal && request.priority === "emergency" ? <Button size="sm" className="h-7 bg-rose-600 px-2 text-xs hover:bg-rose-700" onClick={() => void issue(u, true)}>{tr("صرف طارئ")}</Button> : null),
            },
          ]} />
        <div className="flex justify-end"><Button variant="outline" onClick={onClose}>{tr("إغلاق")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function DonorDialog({ donor, onClose, onDone }: { donor: Row | null; onClose: () => void; onDone: (message: string) => void }) {
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => { if (donor) { setForm({ gender: "M", ...donor, birth_date: fmtDate(donor.birth_date), deferred_until: fmtDate(donor.deferred_until) }); setError("") } }, [donor])
  if (!donor) return null
  const save = async () => {
    setError("")
    try { await hosPost({ action: "donor", ...form }); onDone(tr("تم حفظ المتبرع")) } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{donor.id ? tr("تعديل متبرع") : tr("متبرع جديد")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("الاسم")} wide required><input className={INPUT_CLASS} value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label={tr("الفصيلة")} required><BloodGroupSelect abo={form.abo || ""} rh={form.rh || ""} onChange={(abo, rh) => setForm({ ...form, abo, rh })} /></Field>
          <Field label={tr("الجنس")}>
            <select className={SELECT_CLASS} value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}><option value="M">{tr("ذكر")}</option><option value="F">{tr("أنثى")}</option></select>
          </Field>
          <Field label={tr("تاريخ الميلاد")}><input type="date" dir="ltr" className={INPUT_CLASS} value={form.birth_date || ""} onChange={(e) => setForm({ ...form, birth_date: e.target.value })} /></Field>
          <Field label={tr("الهاتف")}><input dir="ltr" className={INPUT_CLASS} value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label={tr("رقم الهوية")}><input dir="ltr" className={INPUT_CLASS} value={form.national_id || ""} onChange={(e) => setForm({ ...form, national_id: e.target.value })} /></Field>
          <Field label={tr("مؤجَّل حتى")}><input type="date" dir="ltr" className={INPUT_CLASS} value={form.deferred_until || ""} onChange={(e) => setForm({ ...form, deferred_until: e.target.value })} /></Field>
          <Field label={tr("ملاحظات")} wide><input className={INPUT_CLASS} value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void save()}>{tr("حفظ")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function DonationDialog({ donor, onClose, onDone }: { donor: Row | null; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [components, setComponents] = useState<number[]>([])
  const [volume, setVolume] = useState("450")
  const [error, setError] = useState("")
  useEffect(() => { if (donor) { setComponents([]); setVolume("450"); setError("") } }, [donor])
  if (!donor) return null
  const save = async () => {
    setError("")
    if (!components.length) { setError(tr("اختر مكوّناً واحداً على الأقل")); return }
    try { const res = await hosPost<Row>({ action: "donation", donor_id: donor.id, component_ids: components, volume_ml: volume }); onDone(`${tr("سُجّل التبرع — وحدات في الحجر")}: ${res.units.join("، ")}`) }
    catch (cause) { setError(errorText(cause, tr("تعذر تسجيل التبرع"))) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><HeartHandshake className="h-5 w-5 text-rose-600" />{tr("تسجيل تبرع")} — {donor.name} <span dir="ltr">({donor.abo}{donor.rh})</span></DialogTitle>
        <FormErrorMessages error={error} />
        <Field label={tr("المكوّنات المفصولة")} required>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {(setup.blood_components || []).filter((c) => c.is_active).map((c) => (
              <label key={c.id} className="flex items-center gap-2 rounded-lg border px-2 py-1.5 text-sm">
                <input type="checkbox" checked={components.includes(Number(c.id))} onChange={(e) => setComponents(e.target.checked ? [...components, Number(c.id)] : components.filter((x) => x !== Number(c.id)))} />
                {c.name} <span className="text-xs text-slate-500">({c.shelf_days} {tr("يوم")})</span>
              </label>
            ))}
          </div>
        </Field>
        <Field label={tr("الحجم (مل)")}><input type="number" dir="ltr" className={INPUT_CLASS} value={volume} onChange={(e) => setVolume(e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-rose-600 hover:bg-rose-700" onClick={() => void save()}>{tr("تسجيل التبرع")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function ReceiveDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setForm({}); setError("") } }, [open])
  const save = async () => {
    setError("")
    try { await hosPost({ action: "blood_receive", ...form }); onDone(tr("أُضيفت الوحدة الواردة")) } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{tr("وحدة واردة من بنك دم آخر")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("رقم الوحدة")} required><input dir="ltr" className={INPUT_CLASS} value={form.unit_no || ""} onChange={(e) => setForm({ ...form, unit_no: e.target.value })} /></Field>
          <Field label={tr("المكوّن")} required>
            <select className={SELECT_CLASS} value={form.component_id || ""} onChange={(e) => setForm({ ...form, component_id: e.target.value })}>
              <option value="" />{(setup.blood_components || []).filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label={tr("الفصيلة")} required><BloodGroupSelect abo={form.abo || ""} rh={form.rh || ""} onChange={(abo, rh) => setForm({ ...form, abo, rh })} /></Field>
          <Field label={tr("الحجم (مل)")}><input type="number" dir="ltr" className={INPUT_CLASS} value={form.volume_ml || ""} onChange={(e) => setForm({ ...form, volume_ml: e.target.value })} /></Field>
          <Field label={tr("تاريخ الجمع")}><input type="date" dir="ltr" className={INPUT_CLASS} value={form.collected_on || ""} onChange={(e) => setForm({ ...form, collected_on: e.target.value })} /></Field>
          <Field label={tr("تاريخ الانتهاء")} required><input type="date" dir="ltr" className={INPUT_CLASS} value={form.expires_on || ""} onChange={(e) => setForm({ ...form, expires_on: e.target.value })} /></Field>
        </div>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void save()}>{tr("إضافة")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

export function HosBloodBank() {
  const { setup } = useHosSetup()
  const [tab, setTab] = useState<"board" | "units" | "donors">("board")
  const [board, setBoard] = useState<Row>({ stock: [], requests: [], expiring_soon: 0 })
  const [units, setUnits] = useState<Row[]>([])
  const [donors, setDonors] = useState<Row[]>([])
  const [unitStatus, setUnitStatus] = useState("quarantine")
  const [search, setSearch] = useState("")
  const [requestOpen, setRequestOpen] = useState(false)
  const [issueFor, setIssueFor] = useState<Row | null>(null)
  const [cancelReq, setCancelReq] = useState<Row | null>(null)
  const [donorEdit, setDonorEdit] = useState<Row | null>(null)
  const [donateFor, setDonateFor] = useState<Row | null>(null)
  const [receiveOpen, setReceiveOpen] = useState(false)
  const [reasonFor, setReasonFor] = useState<{ unit: Row; mode: "fail" | "discard" } | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const load = useCallback(async () => {
    try {
      if (tab === "board") setBoard(await hosGet<Row>("view=blood-board"))
      if (tab === "units") setUnits((await hosGet<{ rows: Row[] }>(`view=blood-units&status=${unitStatus}&search=${encodeURIComponent(search)}`)).rows)
      if (tab === "donors") setDonors((await hosGet<{ rows: Row[] }>(`view=donors&search=${encodeURIComponent(search)}`)).rows)
      setError("")
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل بنك الدم"))) }
  }, [tab, unitStatus, search])
  useEffect(() => { void load() }, [load])
  const done = (message: string) => { setNotice(message); void load() }
  const act = async (payload: Row, message: string) => { setError(""); try { await hosPost(payload); done(message) } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } }

  const components = (setup.blood_components || []).filter((c) => c.is_active)
  const stockOf = (componentId: number, group: string) => (board.stock as Row[]).find((s) => Number(s.component_id) === componentId && `${s.abo}${s.rh}` === group)?.units || 0

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Droplets className="h-5 w-5 text-rose-600" /><b>{tr("بنك الدم")}</b>
        <HosTabs value={tab} onChange={setTab} tabs={[{ key: "board", label: tr("المخزون والطلبات") }, { key: "units", label: tr("الوحدات") }, { key: "donors", label: tr("المتبرعون") }]} />
        {tab === "units" && (
          <select className={cn(SELECT_CLASS, `w-32`)} value={unitStatus} onChange={(e) => setUnitStatus(e.target.value)}>
            <option value="">{tr("كل الحالات")}</option>{Object.entries(UNIT_STATUS).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
          </select>
        )}
        {tab !== "board" && <input className={cn(INPUT_CLASS, `w-48`)} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث")} />}
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        {tab === "board" && <Button className="bg-rose-600 hover:bg-rose-700" onClick={() => setRequestOpen(true)}><Plus className="me-1.5 h-4 w-4" />{tr("طلب دم")}</Button>}
        {tab === "units" && <Button variant="outline" onClick={() => setReceiveOpen(true)}><PackagePlus className="me-1.5 h-4 w-4" />{tr("وحدة واردة")}</Button>}
        {tab === "donors" && <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setDonorEdit({})}><UserPlus className="me-1.5 h-4 w-4" />{tr("متبرع جديد")}</Button>}
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />

      {tab === "board" && (
        <>
          {Number(board.expiring_soon) > 0 && <Notice tone="warn" text={`${tr("وحدات متاحة تنتهي خلال 3 أيام")}: ${board.expiring_soon}`} />}
          <div className="overflow-x-auto rounded-xl border bg-white dark:bg-slate-950">
            <table className="w-full text-center text-sm">
              <thead className="bg-slate-50 dark:bg-slate-900"><tr><th className="px-2 py-2 text-start">{tr("المكوّن")}</th>{GROUPS.map((g) => <th key={g} className="px-2 py-2" dir="ltr">{g}</th>)}<th className="px-2 py-2">{tr("المجموع")}</th></tr></thead>
              <tbody>
                {components.map((c) => {
                  const total = GROUPS.reduce((sum, g) => sum + Number(stockOf(Number(c.id), g)), 0)
                  return (
                    <tr key={c.id} className="border-t">
                      <td className="px-2 py-2 text-start font-semibold">{c.name}</td>
                      {GROUPS.map((g) => { const n = Number(stockOf(Number(c.id), g)); return <td key={g} className={`px-2 py-2 font-bold ${n === 0 ? "text-rose-400" : n < 3 ? "text-amber-600" : "text-emerald-700"}`}>{n}</td> })}
                      <td className="px-2 py-2 font-black">{total}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <b className="mt-1 text-sm">{tr("طلبات الدم المفتوحة")}</b>
          <MiniTable rows={board.requests} rowKey={(r) => r.id} empty={tr("لا طلبات مفتوحة")}
            columns={[
              { label: tr("الطلب"), render: (r) => <b>{r.request_no}</b> },
              { label: tr("الأولوية"), render: (r) => <Badge value={r.priority === "emergency" ? "stat" : r.priority} labels={{ ...PRIORITY, stat: "طارئ" }} /> },
              { label: tr("المريض"), className: "w-full whitespace-normal", render: (r) => <span><b>{r.full_name}</b> <span className="text-xs text-slate-500">{r.mrn} · {r.visit_no}</span><span className="block text-xs text-slate-500">{r.indication}</span></span> },
              { label: tr("الفصيلة"), render: (r) => <span dir="ltr" className={r.blood_type ? "font-bold" : "text-rose-600"}>{r.blood_type || tr("غير مسجلة")}</span> },
              { label: tr("المكوّن"), render: (r) => r.component_name },
              { label: tr("المصروف"), render: (r) => `${r.issued}/${r.units}` },
              { label: tr("الحالة"), render: (r) => tr(REQ_STATUS[r.status] || r.status) },
              { label: tr("منذ"), render: (r) => fmtDateTime(r.created_at) },
              { label: "", render: (r) => <div className="flex gap-1">
                <Button size="sm" className="h-7 bg-teal-600 px-2 text-xs hover:bg-teal-700" onClick={() => setIssueFor(r)}>{tr("صرف")}</Button>
                {Number(r.issued) === 0 && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-600" onClick={() => setCancelReq(r)}><Ban className="h-3 w-3" /></Button>}
              </div> },
            ]} />
        </>
      )}

      {tab === "units" && (
        <MiniTable rows={units} rowKey={(u) => u.id} maxHeight="calc(100dvh - 13rem)" empty={tr("لا وحدات")}
          columns={[
            { label: tr("الوحدة"), render: (u) => <b>{u.unit_no}</b> },
            { label: tr("المكوّن"), render: (u) => u.component_name },
            { label: tr("الفصيلة"), render: (u) => <span dir="ltr">{u.abo}{u.rh}</span> },
            { label: tr("المتبرع"), className: "w-full", render: (u) => u.donor_name || tr("وارد") },
            { label: tr("الجمع"), render: (u) => fmtDate(u.collected_on) },
            { label: tr("الانتهاء"), render: (u) => <span className={Number(u.days_left) <= 3 && ["available", "quarantine"].includes(u.status) ? "font-bold text-rose-600" : ""}>{fmtDate(u.expires_on)}</span> },
            { label: tr("الحالة"), render: (u) => <span title={u.discard_reason || ""}><Badge value={u.status} labels={UNIT_STATUS} tone={UNIT_TONE[u.status]} /></span> },
            { label: tr("المريض"), render: (u) => u.patient_name || "" },
            { label: "", render: (u) => <div className="flex gap-1">
              {u.status === "quarantine" && <>
                <Button size="sm" className="h-7 bg-emerald-600 px-2 text-xs hover:bg-emerald-700" onClick={() => void act({ action: "blood_screen", id: u.id, pass: true }, tr("الوحدة سليمة وأصبحت متاحة"))}><CheckCircle2 className="me-1 h-3 w-3" />{tr("سليمة")}</Button>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs text-rose-600" onClick={() => setReasonFor({ unit: u, mode: "fail" })}><XCircle className="me-1 h-3 w-3" />{tr("غير سليمة")}</Button>
              </>}
              {u.status === "available" && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-600" title={tr("إتلاف")} onClick={() => setReasonFor({ unit: u, mode: "discard" })}><Trash2 className="h-3 w-3" /></Button>}
            </div> },
          ]} />
      )}

      {tab === "donors" && (
        <ReportGrid rows={donors} height="calc(100dvh - 12rem)" onRowDoubleClick={(r: Row) => setDonorEdit(r)}
          columns={[
            { key: "donor_no", label: tr("الرقم"), width: 90 },
            { key: "name", label: tr("المتبرع"), width: 200 },
            { key: "group", label: tr("الفصيلة"), width: 80, value: (r: Row) => `${r.abo}${r.rh}` },
            { key: "phone", label: tr("الهاتف"), width: 120 },
            { key: "donations", label: tr("التبرعات"), width: 80, type: "number", decimals: 0 },
            { key: "last_donation", label: tr("آخر تبرع"), width: 110, value: (r: Row) => fmtDate(r.last_donation) },
            { key: "deferred_until", label: tr("مؤجَّل حتى"), width: 110, value: (r: Row) => fmtDate(r.deferred_until) },
            { key: "act", label: "", width: 120, render: (r: Row) => <Button size="sm" className="h-7 bg-rose-600 px-2 text-xs hover:bg-rose-700" onClick={() => setDonateFor(r)}><HeartHandshake className="me-1 h-3 w-3" />{tr("تبرع")}</Button> },
          ]} />
      )}

      <RequestDialog open={requestOpen} onClose={() => setRequestOpen(false)} onDone={(m) => { setRequestOpen(false); done(m) }} />
      <IssueDialog request={issueFor} onClose={() => { setIssueFor(null); void load() }} onDone={(m) => { setIssueFor(null); done(m) }} />
      <DonorDialog donor={donorEdit} onClose={() => setDonorEdit(null)} onDone={(m) => { setDonorEdit(null); done(m) }} />
      <DonationDialog donor={donateFor} onClose={() => setDonateFor(null)} onDone={(m) => { setDonateFor(null); done(m) }} />
      <ReceiveDialog open={receiveOpen} onClose={() => setReceiveOpen(false)} onDone={(m) => { setReceiveOpen(false); done(m) }} />
      <ReasonDialog open={!!cancelReq} title={`${tr("إلغاء طلب الدم")} ${cancelReq?.request_no || ""}`} label={tr("سبب الإلغاء")} onClose={() => setCancelReq(null)}
        onSubmit={async (reason) => { await hosPost({ action: "blood_request_cancel", id: cancelReq!.id, reason }); setCancelReq(null); done(tr("أُلغي الطلب")) }} />
      <ReasonDialog open={!!reasonFor} title={`${reasonFor?.mode === "fail" ? tr("نتيجة فحص غير سليمة") : tr("إتلاف وحدة")} — ${reasonFor?.unit.unit_no || ""}`}
        label={reasonFor?.mode === "fail" ? tr("نتيجة الفحص") : tr("سبب الإتلاف")} confirmLabel={tr("إتلاف الوحدة")} onClose={() => setReasonFor(null)}
        onSubmit={async (reason) => {
          if (reasonFor!.mode === "fail") await hosPost({ action: "blood_screen", id: reasonFor!.unit.id, pass: false, reason })
          else await hosPost({ action: "blood_discard", id: reasonFor!.unit.id, reason })
          setReasonFor(null); done(tr("أُتلفت الوحدة"))
        }} />
    </div>
  )
}
