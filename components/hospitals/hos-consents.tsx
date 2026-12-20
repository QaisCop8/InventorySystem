"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useRef, useState } from "react"
import { Eraser, Eye, FileSignature, Plus, Printer, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import {
  Badge, errorText, esc, Field, fmtDateTime, HOS_MID_DIALOG_CLASS, hosGet, hosPost, INPUT_CLASS, MiniTable, Notice, PatientPicker, printHtml, ReasonDialog, type Row,
  SELECT_CLASS, useHosSetup,
} from "@/components/hospitals/hos-shared"

// الموافقات المستنيرة (lib/hospital-quality.ts): نموذج ⇐ نص ثابت لحظة التوقيع ⇐ توقيع الموقّع (والشاهد إن لزم) بالرسم على الشاشة، طباعة، وسحب بسبب.
const RELATION: Record<string, string> = { self: "المريض نفسه", parent: "أحد الوالدين", spouse: "الزوج/الزوجة", child: "الابن/الابنة", sibling: "الأخ/الأخت", guardian: "الوصي القانوني", other: "أخرى" }
const STATUS: Record<string, string> = { signed: "موقّعة", revoked: "مسحوبة" }

/** لوح توقيع: رسم بالإصبع/القلم/الفأرة، يُصدَّر PNG */
function SignaturePad({ label, onChange }: { label: string; onChange: (dataUrl: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const dirty = useRef(false)
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    c.width = c.clientWidth * ratio; c.height = c.clientHeight * ratio
    const ctx = c.getContext("2d")!
    ctx.scale(ratio, ratio); ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#0f172a"
  }, [])
  const point = (e: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const }
  const down = (e: React.PointerEvent) => {
    e.preventDefault(); canvas.current!.setPointerCapture(e.pointerId); drawing.current = true
    const ctx = canvas.current!.getContext("2d")!, [x, y] = point(e)
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.1, y + 0.1); ctx.stroke()
  }
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return
    const ctx = canvas.current!.getContext("2d")!, [x, y] = point(e)
    ctx.lineTo(x, y); ctx.stroke(); dirty.current = true
  }
  const up = () => { if (!drawing.current) return; drawing.current = false; if (dirty.current) onChange(canvas.current!.toDataURL("image/png")) }
  const clear = () => { const c = canvas.current!; c.getContext("2d")!.clearRect(0, 0, c.width, c.height); dirty.current = false; onChange("") }
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between text-xs font-semibold text-slate-600"><span>{label}</span>
        <button type="button" onClick={clear} className="flex items-center gap-1 text-rose-600"><Eraser className="h-3 w-3" />{tr("مسح")}</button></div>
      <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
        className="h-36 w-full touch-none rounded-lg border-2 border-dashed border-slate-300 bg-white" />
    </div>
  )
}

export function printConsent(c: Row) {
  printHtml(`${tr("موافقة")} ${c.consent_no}`, `
    <h1>${esc(c.template_name)}</h1>
    <div class="meta"><span><b>${esc(tr("الرقم"))}:</b> ${esc(c.consent_no)}</span><span><b>${esc(tr("المريض"))}:</b> ${esc(c.patient_name)} (${esc(c.mrn)})</span>
      <span><b>${esc(tr("الهوية"))}:</b> ${esc(c.national_id || "")}</span><span><b>${esc(tr("التاريخ"))}:</b> ${esc(fmtDateTime(c.signed_at))}</span>
      ${c.hospital_name ? `<span><b>${esc(c.hospital_name)}</b></span>` : ""}</div>
    ${c.status === "revoked" ? `<p style="color:#b91c1c;font-weight:700">${esc(tr("مسحوبة"))} ${esc(fmtDateTime(c.revoked_at))} — ${esc(c.revoke_reason || "")}</p>` : ""}
    <p style="white-space:pre-wrap;line-height:2;font-size:14px">${esc(c.body)}</p>
    <table style="margin-top:24px"><tr>
      <td style="width:50%;vertical-align:top"><b>${esc(tr("الموقّع"))}:</b> ${esc(c.signer_name)} (${esc(tr(RELATION[c.signer_relation] || c.signer_relation))})<br/><img src="${c.signature}" style="height:90px"/></td>
      <td style="vertical-align:top">${c.witness_name ? `<b>${esc(tr("الشاهد"))}:</b> ${esc(c.witness_name)}<br/>${c.witness_signature ? `<img src="${c.witness_signature}" style="height:90px"/>` : ""}` : ""}</td>
    </tr></table>
    <p style="margin-top:16px;font-size:12px">${esc(tr("الطبيب"))}: ${esc(c.doctor_name || "")} · ${esc(tr("سجّلها"))}: ${esc(c.created_by_name || "")}</p>`)
}

function SignDialog({ open, presetPatient, onClose, onDone }: { open: boolean; presetPatient: Row | null; onClose: () => void; onDone: (id: number, message: string) => void }) {
  const { setup } = useHosSetup()
  const [patient, setPatient] = useState<Row | null>(null)
  const [form, setForm] = useState<Row>({})
  const [preview, setPreview] = useState("")
  const [signature, setSignature] = useState("")
  const [witnessSig, setWitnessSig] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setPatient(presetPatient); setForm({ template_id: "", doctor_id: "", procedure_text: "", signer_name: presetPatient?.full_name || "", signer_relation: "self", witness_name: "" })
    setPreview(""); setSignature(""); setWitnessSig(""); setError("")
  }, [open, presetPatient])
  const templates = (setup.consent_templates || []).filter((t) => t.is_active)
  const template = templates.find((t) => String(t.id) === String(form.template_id))
  const payload = () => ({ ...form, patient_id: patient?.id })
  const showPreview = async () => {
    setError("")
    try { setPreview((await hosPost<Row>({ action: "consent_preview", ...payload() })).body) } catch (cause) { setError(errorText(cause, tr("تعذر العرض"))) }
  }
  const sign = async () => {
    setError(""); setBusy(true)
    try {
      const res = await hosPost<Row>({ action: "consent_sign", ...payload(), signature, witness_signature: witnessSig })
      onDone(Number(res.id), `${tr("حُفظت الموافقة")} ${res.consent_no}`)
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 border-b px-4 py-3 font-bold"><FileSignature className="h-5 w-5 text-teal-600" />{tr("موافقة مستنيرة جديدة")}</DialogTitle>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <FormErrorMessages error={error} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("المريض")} required><PatientPicker value={patient} onChange={(p) => { setPatient(p); setPreview(""); if (form.signer_relation === "self") setForm({ ...form, signer_name: p?.full_name || "" }) }} /></Field>
            <Field label={tr("النموذج")} required>
              <select className={SELECT_CLASS} value={form.template_id} onChange={(e) => { setForm({ ...form, template_id: e.target.value }); setPreview("") }}>
                <option value="" />{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field label={tr("الطبيب")}>
              <select className={SELECT_CLASS} value={form.doctor_id} onChange={(e) => { setForm({ ...form, doctor_id: e.target.value }); setPreview("") }}>
                <option value="" />{setup.doctors.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
            {template && String(template.body).includes("{procedure}") && (
              <Field label={tr("الإجراء/العملية")} required><input className={INPUT_CLASS} value={form.procedure_text} onChange={(e) => { setForm({ ...form, procedure_text: e.target.value }); setPreview("") }} /></Field>
            )}
          </div>
          <div className="flex justify-end"><Button size="sm" variant="outline" onClick={() => void showPreview()}><Eye className="me-1 h-4 w-4" />{tr("عرض النص للمريض")}</Button></div>
          {preview && <p className="whitespace-pre-wrap rounded-xl border bg-amber-50/50 p-4 text-sm leading-7 dark:bg-amber-950/20">{preview}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("اسم الموقّع")} required><input className={INPUT_CLASS} value={form.signer_name} onChange={(e) => setForm({ ...form, signer_name: e.target.value })} /></Field>
            <Field label={tr("صفة الموقّع")}>
              <select className={SELECT_CLASS} value={form.signer_relation} onChange={(e) => setForm({ ...form, signer_relation: e.target.value })}>{Object.entries(RELATION).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
            </Field>
            <SignaturePad label={tr("توقيع الموقّع")} onChange={setSignature} />
            {template?.requires_witness ? (
              <div className="grid gap-2">
                <Field label={tr("اسم الشاهد")} required><input className={INPUT_CLASS} value={form.witness_name} onChange={(e) => setForm({ ...form, witness_name: e.target.value })} /></Field>
                <SignaturePad label={tr("توقيع الشاهد")} onChange={setWitnessSig} />
              </div>
            ) : <p className="self-center text-xs text-slate-500">{tr("هذا النموذج لا يحتاج شاهداً")}</p>}
          </div>
          <p className="text-xs text-slate-500">{tr("يُحفظ نص الموافقة كما وُقِّع عليه ولا يتغيّر بتعديل النموذج لاحقاً. يُربط تلقائياً بإدخال المريض الحالي إن كان منوَّماً.")}</p>
        </div>
        <div className="flex justify-end gap-2 border-t px-4 py-3"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => void sign()}>{tr("حفظ الموافقة الموقّعة")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

export function HosConsents() {
  const [patient, setPatient] = useState<Row | null>(null)
  const [range, setRange] = useState({ from: "", to: "" })
  const [rows, setRows] = useState<Row[]>([])
  const [signing, setSigning] = useState(false)
  const [revoking, setRevoking] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const load = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=consents&patient_id=${patient?.id || ""}&from=${range.from}&to=${range.to}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [patient, range])
  useEffect(() => { void load() }, [load])
  const print = async (id: number) => { try { printConsent(await hosGet<Row>(`view=consent&id=${id}`)) } catch (cause) { setError(errorText(cause, tr("تعذر الطباعة"))) } }

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <FileSignature className="h-5 w-5 text-teal-600" /><b>{tr("الموافقات المستنيرة")}</b>
        <div className="w-72"><PatientPicker value={patient} onChange={setPatient} /></div>
        <input type="date" dir="ltr" title={tr("من تاريخ")} className={cn(INPUT_CLASS, `w-36`)} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        <input type="date" dir="ltr" title={tr("إلى تاريخ")} className={cn(INPUT_CLASS, `w-36`)} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setSigning(true)}><Plus className="me-1.5 h-4 w-4" />{tr("موافقة جديدة")}</Button>
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />
      <MiniTable rows={rows} rowKey={(r) => r.id} maxHeight="calc(100dvh - 12rem)" empty={tr("لا موافقات")} onOpen={(r) => void print(Number(r.id))}
        rowClass={(r) => (r.status === "revoked" ? "text-slate-400" : "")}
        columns={[
          { label: tr("الرقم"), render: (r) => <b>{r.consent_no}</b> },
          { label: tr("التوقيع"), render: (r) => fmtDateTime(r.signed_at) },
          { label: tr("المريض"), render: (r) => <span>{r.patient_name} <span className="text-xs text-slate-500">{r.mrn}</span></span> },
          { label: tr("النموذج"), className: "w-full whitespace-normal", render: (r) => <span>{r.template_name}{r.procedure_text ? <span className="text-xs text-slate-500"> — {r.procedure_text}</span> : null}</span> },
          { label: tr("الموقّع"), render: (r) => `${r.signer_name} (${tr(RELATION[r.signer_relation] || r.signer_relation)})` },
          { label: tr("الطبيب"), render: (r) => r.doctor_name || "" },
          { label: tr("الحالة"), render: (r) => <span title={r.revoke_reason || ""}><Badge value={r.status} labels={STATUS} tone={r.status === "revoked" ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-800"} /></span> },
          { label: "", render: (r) => <div className="flex gap-1">
            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" title={tr("طباعة")} onClick={() => void print(Number(r.id))}><Printer className="h-3 w-3" /></Button>
            {r.status === "signed" && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-600" onClick={() => setRevoking(r)}>{tr("سحب")}</Button>}
          </div> },
        ]} />
      <SignDialog open={signing} presetPatient={patient} onClose={() => setSigning(false)} onDone={(id, m) => { setSigning(false); setNotice(m); void load(); void print(id) }} />
      <ReasonDialog open={!!revoking} title={`${tr("سحب الموافقة")} ${revoking?.consent_no || ""}`} label={tr("سبب السحب")} confirmLabel={tr("سحب")} onClose={() => setRevoking(null)}
        onSubmit={async (reason) => { await hosPost({ action: "consent_revoke", id: revoking!.id, reason }); setRevoking(null); setNotice(tr("سُحبت الموافقة")); await load() }} />
    </div>
  )
}
