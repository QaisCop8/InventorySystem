"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Cable, Copy, KeyRound, ListChecks, Pencil, Plus, RefreshCw, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import {
  Badge, errorText, Field, fmtDateTime, HOS_SMALL_DIALOG_CLASS, HosTabs, hosGet, hosPost, INPUT_CLASS, MiniTable, Notice, type Row, SELECT_CLASS, useHosSetup,
} from "@/components/hospitals/hos-shared"

// ربط الأجهزة (lib/hospital-devices.ts): تعريف أجهزة المختبر والأشعة، مفتاح الجسر (يُعرض مرة واحدة)، ربط رموز الفحوص لكل محلل،
// سجل الرسائل الواردة، ودليل الربط لمن يبرمج الجسر المحلي (ASTM/HL7/DICOM ⇄ JSON).
const KIND: Record<string, string> = { lab: "مختبر (محلل)", radiology: "أشعة" }
const MSG_STATUS: Record<string, string> = { processed: "مُعالجة", partial: "جزئية", error: "خطأ" }
const MSG_TONE: Record<string, string> = { processed: "bg-emerald-100 text-emerald-800", partial: "bg-amber-100 text-amber-800", error: "bg-rose-100 text-rose-700" }
const online = (d: Row) => d.last_seen_at && Date.now() - Date.parse(d.last_seen_at) < 10 * 60000

function DeviceDialog({ device, onClose, onDone }: { device: Row | null; onClose: () => void; onDone: (message: string) => void }) {
  const { setup } = useHosSetup()
  const [form, setForm] = useState<Row>({})
  const [error, setError] = useState("")
  useEffect(() => { if (device) { setForm(device.id ? { ...device } : { kind: "lab", protocol: "ASTM", is_active: true }); setError("") } }, [device])
  if (!device) return null
  const save = async () => {
    setError("")
    try { await hosPost({ action: "lookup", ...form, lookup_kind: "device" }); onDone(device.id ? tr("حُفظ الجهاز") : tr("أُضيف الجهاز — ولّد له مفتاحاً لربط الجسر")) }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><Cable className="h-5 w-5 text-teal-600" />{device.id ? tr("تعديل جهاز") : tr("جهاز جديد")}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("الرمز (لاتيني)")} required><input dir="ltr" className={INPUT_CLASS} value={form.code || ""} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
          <Field label={tr("الاسم")} required><input className={INPUT_CLASS} value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label={tr("النوع")}>
            <select className={SELECT_CLASS} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, protocol: e.target.value === "radiology" ? "DICOM" : "ASTM" })}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</select>
          </Field>
          <Field label={tr("البروتوكول")}>
            <select className={SELECT_CLASS} value={form.protocol} onChange={(e) => setForm({ ...form, protocol: e.target.value })}>{["ASTM", "HL7", "DICOM", "FILE"].map((p) => <option key={p} value={p}>{p}</option>)}</select>
          </Field>
          {form.kind === "radiology" && <Field label={tr("نوع الجهاز (Modality) — يطابق «الجهاز» في صور الأشعة")}><input dir="ltr" className={INPUT_CLASS} value={form.modality || ""} onChange={(e) => setForm({ ...form, modality: e.target.value })} /></Field>}
          <Field label={tr("إعدادات الاتصال للجسر (COM/سرعة، IP:Port، AE Title)")}><input dir="ltr" className={INPUT_CLASS} value={form.connection || ""} onChange={(e) => setForm({ ...form, connection: e.target.value })} /></Field>
          <Field label={tr("القسم")}>
            <select className={SELECT_CLASS} value={form.department_id || ""} onChange={(e) => setForm({ ...form, department_id: e.target.value })}>
              <option value="" />{setup.departments.filter((d) => d.is_active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-2 self-end text-sm font-semibold"><input type="checkbox" checked={!!form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />{tr("فعّال")}</label>
        </div>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إلغاء")}</Button><Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void save()}>{tr("حفظ")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function CodesDialog({ device, onClose }: { device: Row | null; onClose: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  useEffect(() => {
    if (!device) return
    setError(""); setNotice("")
    hosGet<{ rows: Row[] }>(`view=device-codes&id=${device.id}`).then((r) => setRows(r.rows)).catch((cause) => setError(errorText(cause, tr("تعذر التحميل"))))
  }, [device])
  if (!device) return null
  const save = async () => {
    setError("")
    try { const res = await hosPost<Row>({ action: "device_codes", id: device.id, lines: rows }); setNotice(`${tr("حُفظ الربط")}: ${res.saved}`) }
    catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle className="font-bold">{tr("رموز الفحوص في الجهاز")} — {device.name}</DialogTitle>
        <p className="text-xs text-slate-500">{tr("الرمز الذي يرسله المحلل لكل فحص. الفارغ = يُطابق رمز الفحص في النظام.")}</p>
        <FormErrorMessages error={error} /><Notice text={notice} />
        <MiniTable rows={rows} rowKey={(r) => r.test_id} maxHeight={400} empty={tr("لا فحوص")}
          columns={[
            { label: tr("رمز النظام"), render: (r) => r.code || "" },
            { label: tr("الفحص"), className: "w-full", render: (r) => r.name },
            { label: tr("رمز الجهاز"), render: (r) => <input dir="ltr" className={cn(INPUT_CLASS, `h-8 w-32`)} value={r.device_code || ""} placeholder={r.code || ""}
              onChange={(e) => setRows(rows.map((x) => (x.test_id === r.test_id ? { ...x, device_code: e.target.value } : x)))} /> },
          ]} />
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>{tr("إغلاق")}</Button><Button className="bg-teal-600 hover:bg-teal-700" onClick={() => void save()}><Save className="me-1 h-4 w-4" />{tr("حفظ")}</Button></div>
      </DialogContent>
    </Dialog>
  )
}

function Guide() {
  const base = typeof window === "undefined" ? "" : `${window.location.origin}/api/hospital-devices`
  const block = (title: string, body: string) => (
    <div className="grid gap-1"><b className="text-sm">{title}</b><pre dir="ltr" className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-start text-xs leading-5 text-slate-100">{body}</pre></div>
  )
  return (
    <div className="grid gap-3 rounded-xl border bg-white p-4 text-sm dark:bg-slate-950">
      <p>{tr("الجسر برنامج صغير يعمل على حاسوب بجانب الجهاز: يقرأ رسائل الجهاز (ASTM/HL7 عبر منفذ تسلسلي أو TCP، أو DICOM) ويحوّلها إلى JSON ويرسلها هنا. كل طلب يحمل الترويسة X-Device-Key بالمفتاح المولَّد للجهاز.")}</p>
      <p className="text-slate-600">{tr("المختبر: باركود العينة = رقم طلب المختبر (يُطبع من شاشة المختبر). النتائج تُكتب في الطلب ولا يكتمل آلياً — يراجعها الفني ويحفظ. الأشعة: رقم الطلب = Accession Number.")}</p>
      {block(tr("نتائج المحلل"), `POST ${base}/lab-results\nX-Device-Key: <key>\n\n{ "sample_barcode": "L0000123",\n  "results": [ { "code": "GLU", "value": "145", "unit": "mg/dL", "flag": "H" },\n               { "code": "HB",  "value": "13.2" } ] }\n\n→ { "order_id": 123, "matched": 2, "unmatched": [] }`)}
      {block(tr("استعلام المحلل عن العينة (ثنائي الاتجاه)"), `GET ${base}/lab-host?barcode=L0000123\n→ { "order": { "order_no", "patient_name", "mrn", "gender", "birth_date", "priority" },\n    "tests": [ { "code": "GLU", "name": "...", "has_result": false } ] }`)}
      {block(tr("قائمة عمل جهاز الأشعة (Modality Worklist)"), `GET ${base}/worklist\n→ { "rows": [ { "accession": "R0000045", "exam_code", "exam_name", "modality",\n               "patient_id", "patient_name", "gender", "birth_date", "referring_doctor", "priority" } ] }`)}
      {block(tr("انتهاء التصوير / رابط العارض"), `POST ${base}/radiology-study\n{ "accession": "R0000045", "study_instance_uid": "1.2.840.113619.2.55.3...",\n  "pacs_url": "https://pacs.local/viewer?study=..." }\n\n→ { "order_id": 45, "status": "performed" }`)}
      <p className="text-xs text-slate-500">{tr("الأخطاء: 401 مفتاح غير صحيح، 403 جهاز موقوف أو نوع خاطئ، 404 باركود/رقم طلب غير معروف، 409 طلب ملغى أو مكتمل. كل رسالة تُحفظ في «سجل الرسائل».")}</p>
    </div>
  )
}

export function HosDevices() {
  const { setup, reloadSetup } = useHosSetup()
  const [tab, setTab] = useState<"devices" | "messages" | "guide">("devices")
  const [editing, setEditing] = useState<Row | null>(null)
  const [codesFor, setCodesFor] = useState<Row | null>(null)
  const [keyFor, setKeyFor] = useState<Row | null>(null)
  const [revokeFor, setRevokeFor] = useState<Row | null>(null)
  const [shownKey, setShownKey] = useState<{ device: Row; key: string } | null>(null)
  const [messages, setMessages] = useState<Row[]>([])
  const [msgFilter, setMsgFilter] = useState({ device: "", status: "" })
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const devices = setup.devices || []
  const refresh = useCallback(async () => { await reloadSetup() }, [reloadSetup])
  const loadMessages = useCallback(async () => {
    try { setMessages((await hosGet<{ rows: Row[] }>(`view=device-messages&id=${msgFilter.device}&status=${msgFilter.status}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [msgFilter])
  useEffect(() => { if (tab === "messages") void loadMessages() }, [tab, loadMessages])

  const generate = async (device: Row) => {
    setError("")
    try { const res = await hosPost<Row>({ action: "device_key", id: device.id }); setShownKey({ device, key: res.key }); await refresh() }
    catch (cause) { setError(errorText(cause, tr("تعذر توليد المفتاح"))) }
  }

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Cable className="h-5 w-5 text-teal-600" /><b>{tr("ربط الأجهزة")}</b>
        <HosTabs value={tab} onChange={setTab} tabs={[{ key: "devices", label: tr("الأجهزة"), count: devices.length }, { key: "messages", label: tr("سجل الرسائل") }, { key: "guide", label: tr("دليل الربط") }]} />
        {tab === "messages" && <>
          <select className={cn(SELECT_CLASS, `w-44`)} value={msgFilter.device} onChange={(e) => setMsgFilter({ ...msgFilter, device: e.target.value })}>
            <option value="">{tr("كل الأجهزة")}</option>{devices.map((d) => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}
          </select>
          <select className={cn(SELECT_CLASS, `w-28`)} value={msgFilter.status} onChange={(e) => setMsgFilter({ ...msgFilter, status: e.target.value })}>
            <option value="">{tr("الكل")}</option>{Object.entries(MSG_STATUS).map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}
          </select>
        </>}
        <span className="grow" />
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => void (tab === "messages" ? loadMessages() : refresh())}><RefreshCw className="h-4 w-4" /></Button>
        {tab === "devices" && <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => setEditing({})}><Plus className="me-1.5 h-4 w-4" />{tr("جهاز جديد")}</Button>}
      </div>
      <FormErrorMessages error={error} />
      <Notice text={notice} />
      {tab === "devices" && (
        <MiniTable rows={devices} rowKey={(d) => d.id} maxHeight="calc(100dvh - 12rem)" empty={tr("لا أجهزة — أضف المحلل أو جهاز الأشعة ثم ولّد له مفتاحاً")} onOpen={(d) => setEditing(d)}
          columns={[
            { label: tr("الرمز"), render: (d) => <b dir="ltr">{d.code}</b> },
            { label: tr("الجهاز"), className: "w-full", render: (d) => <span>{d.name} <span className="text-xs text-slate-500">{d.connection || ""}</span></span> },
            { label: tr("النوع"), render: (d) => `${tr(KIND[d.kind] || d.kind)}${d.modality ? ` · ${d.modality}` : ""}` },
            { label: tr("البروتوكول"), render: (d) => d.protocol },
            { label: tr("الاتصال"), render: (d) => (!d.is_active ? <span className="text-slate-400">{tr("موقوف")}</span> : online(d)
              ? <span className="font-semibold text-emerald-700">● {tr("متصل")}</span> : <span className="text-slate-500">○ {d.last_seen_at ? `${tr("آخر اتصال")} ${fmtDateTime(d.last_seen_at)}` : tr("لم يتصل بعد")}</span>) },
            { label: tr("المفتاح"), render: (d) => (d.has_key ? <span className="text-xs">✓ {fmtDateTime(d.key_created_at)}</span> : <span className="text-xs text-amber-700">{tr("بلا مفتاح")}</span>) },
            { label: "", render: (d) => <div className="flex gap-1">
              <Button size="sm" variant="outline" className="h-7 px-2 text-xs" title={tr("تعديل")} onClick={() => setEditing(d)}><Pencil className="h-3 w-3" /></Button>
              <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => (d.has_key ? setKeyFor(d) : void generate(d))}><KeyRound className="me-1 h-3 w-3" />{d.has_key ? tr("مفتاح جديد") : tr("توليد مفتاح")}</Button>
              {d.has_key && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-rose-600" onClick={() => setRevokeFor(d)}>{tr("إلغاء المفتاح")}</Button>}
              {d.kind === "lab" && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setCodesFor(d)}><ListChecks className="me-1 h-3 w-3" />{tr("رموز الفحوص")}</Button>}
            </div> },
          ]} />
      )}
      {tab === "messages" && (
        <MiniTable rows={messages} rowKey={(m) => m.id} maxHeight="calc(100dvh - 12rem)" empty={tr("لا رسائل")}
          columns={[
            { label: tr("الوقت"), render: (m) => fmtDateTime(m.received_at) },
            { label: tr("الجهاز"), render: (m) => m.device_code || "" },
            { label: tr("النقطة"), render: (m) => <span dir="ltr">{m.endpoint}</span> },
            { label: tr("الحالة"), render: (m) => <Badge value={m.status} labels={MSG_STATUS} tone={MSG_TONE[m.status]} /> },
            { label: tr("الخطأ"), render: (m) => <span className="text-xs text-rose-700">{m.error || ""}</span> },
            { label: tr("المحتوى"), className: "w-full", render: (m) => <details><summary className="cursor-pointer text-xs text-slate-500">{tr("عرض")}</summary>
              <pre dir="ltr" className="max-h-60 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-start text-[11px] dark:bg-slate-900">{(() => { try { return JSON.stringify(JSON.parse(m.payload), null, 2) } catch { return m.payload } })()}</pre></details> },
          ]} />
      )}
      {tab === "guide" && <Guide />}
      <DeviceDialog device={editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); setNotice(m); void refresh() }} />
      <CodesDialog device={codesFor} onClose={() => setCodesFor(null)} />
      <ConfirmDialogYesNo useAppDialog visible={!!keyFor} title={tr("مفتاح جديد")} message={tr("توليد مفتاح جديد يوقف المفتاح الحالي فوراً — يجب تحديثه في الجسر. متابعة؟")}
        confirmLabel={tr("توليد")} cancelLabel={tr("إلغاء")} onConfirm={() => { const d = keyFor!; setKeyFor(null); void generate(d) }} onCancel={() => setKeyFor(null)} />
      <ConfirmDialogYesNo useAppDialog visible={!!revokeFor} title={tr("إلغاء المفتاح")} message={tr("سيتوقف الجسر عن الاتصال بهذا الجهاز حتى توليد مفتاح جديد. متابعة؟")}
        confirmLabel={tr("إلغاء المفتاح")} cancelLabel={tr("رجوع")}
        onConfirm={async () => { const d = revokeFor!; setRevokeFor(null); try { await hosPost({ action: "device_key_revoke", id: d.id }); setNotice(tr("أُلغي المفتاح")); await refresh() } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } }}
        onCancel={() => setRevokeFor(null)} />
      {shownKey && (
        <Dialog open onOpenChange={(v) => { if (!v) setShownKey(null) }}>
          <DialogContent className={HOS_SMALL_DIALOG_CLASS} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
            <DialogTitle className="flex items-center gap-2 font-bold"><KeyRound className="h-5 w-5 text-amber-600" />{tr("مفتاح الجهاز")} — {shownKey.device.name}</DialogTitle>
            <p className="text-sm text-amber-800">{tr("انسخ المفتاح الآن وضعه في إعدادات الجسر — لن يظهر مرة أخرى.")}</p>
            <div className="flex gap-2"><input readOnly dir="ltr" className={cn(INPUT_CLASS, `font-mono text-xs`)} value={shownKey.key} onFocus={(e) => e.target.select()} />
              <Button variant="outline" onClick={() => { void navigator.clipboard?.writeText(shownKey.key); setNotice(tr("نُسخ المفتاح")) }}><Copy className="h-4 w-4" /></Button></div>
            <div className="flex justify-end"><Button onClick={() => setShownKey(null)}>{tr("تم")}</Button></div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
