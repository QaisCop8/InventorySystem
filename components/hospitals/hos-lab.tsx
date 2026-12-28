"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { Barcode, Cable, CheckCircle2, ExternalLink, FlaskConical, Printer, RefreshCw, Save, ScanLine, TestTube } from "lucide-react"
import JsBarcode from "jsbarcode"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { Badge, errorText, esc, Field, fmtDateTime, hosGet, hosPost, INPUT_CLASS, LAB_STATUS, matches, PRIORITY, printHtml, RAD_STATUS, type Row, SELECT_CLASS } from "@/components/hospitals/hos-shared"

// المختبر: قائمة العمل (مطلوب/سُحبت العينة/مكتمل)، سحب العينة، إدخال النتائج (العلامة مرتفع/منخفض من حدود الفحص)، طباعة التقرير.
// الباركود: رقم طلب المختبر (CODE128) — يقرؤه المحلل ويرسل النتائج إلى /api/hospital-devices (lib/hospital-devices.ts).
// الأشعة: قائمة العمل، كتابة الوصف والخلاصة، اعتماد التقرير.
function Shell({ title, icon, status, setStatus, statuses, date, setDate, onRefresh, search, setSearch, list, selected, onSelect, render, error }: {
  title: string; icon: React.ReactNode; status: string; setStatus: (v: string) => void; statuses: Record<string, string>; date: string; setDate: (v: string) => void
  onRefresh: () => void; search: string; setSearch: (v: string) => void; list: Row[]; selected: Row | null; onSelect: (row: Row) => void; render: React.ReactNode; error: string
}) {
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        {icon}<b>{title}</b><span className="grow" />
        <select className={cn(SELECT_CLASS, `w-40`)} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{tr("قيد العمل")}</option>{Object.entries(statuses).map(([k, v]) => <option key={k} value={k}>{tr(v)}</option>)}</select>
        <input type="date" className={cn(INPUT_CLASS, `w-40`)} value={date} onChange={(e) => setDate(e.target.value)} title={tr("تاريخ الطلب (فارغ = الكل)")} />
        <Button variant="outline" size="icon" title={tr("تحديث")} onClick={onRefresh}><RefreshCw className="h-4 w-4" /></Button>
      </div>
      <FormErrorMessages error={error} />
      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[330px_minmax(0,1fr)]">
        <aside className="flex min-h-[260px] flex-col overflow-hidden rounded-xl border max-lg:max-h-[45vh] bg-white dark:bg-slate-950">
          <div className="border-b p-2"><input className="h-8 w-full rounded-lg border px-2 text-sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث")} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {!list.length && <p className="p-4 text-center text-sm text-slate-400">{tr("لا طلبات")}</p>}
            {list.map((r) => (
              <button key={r.id} type="button" onClick={() => onSelect(r)}
                className={`mb-1 flex w-full items-start gap-2 rounded-lg border px-2 py-2 text-start ${selected?.id === r.id ? "border-teal-500 bg-teal-50 dark:bg-teal-950" : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-900"}`}>
                <span className="min-w-0 grow"><b className="block truncate text-sm">{r.patient_name}</b>
                  <span className="block truncate text-[11px] text-slate-500">{r.order_no} · {r.mrn} · {fmtDateTime(r.ordered_at)}</span>
                  <span className="block truncate text-[11px]">{r.exam_name || (r.items || []).map((i: Row) => i.test_name).join("، ")}</span></span>
                <span className="flex flex-col items-end gap-1"><Badge value={r.status} labels={statuses} />{r.priority !== "routine" && <Badge value={r.priority} labels={PRIORITY} />}</span>
              </button>
            ))}
          </div>
        </aside>
        {selected ? render : <div className="flex items-center justify-center rounded-xl border border-dashed bg-white p-10 text-slate-500 dark:bg-slate-950">{tr("اختر طلباً من القائمة")}</div>}
      </div>
    </div>
  )
}

function useWorklist(view: string) {
  const [status, setStatus] = useState("")
  const [date, setDate] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [search, setSearch] = useState("")
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=${view}&status=${status}&date=${date}`)).rows); setError("") } catch (cause) { setError(errorText(cause, tr("تعذر التحميل"))) }
  }, [view, status, date])
  useEffect(() => { void load(); const t = setInterval(() => void load(), 60000); return () => clearInterval(t) }, [load])
  const list = rows.filter((r) => matches(`${r.patient_name} ${r.mrn} ${r.order_no} ${r.exam_name ?? ""}`, search))
  return { status, setStatus, date, setDate, rows, list, search, setSearch, selected: rows.find((r) => r.id === selectedId) || null, setSelectedId, error, setError, load }
}

export function HosLab() {
  const w = useWorklist("lab-worklist")
  const [results, setResults] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  const sel = w.selected
  useEffect(() => { setResults((sel?.items || []).map((i: Row) => ({ id: i.id, result: i.result ?? "", result_note: i.result_note ?? "" }))); setNotice("") }, [sel?.id, (sel?.items || []).map((i: Row) => `${i.id}:${i.resulted_at ?? ""}`).join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true); w.setError("")
    try { await fn(); setNotice(message); await w.load() } catch (cause) { w.setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  const print = () => {
    if (!sel) return
    const rows = sel.items.map((i: Row) => `<tr><td>${esc(i.test_name)}</td><td><b>${esc(i.result ?? "")}</b> ${i.flag === "H" ? "↑" : i.flag === "L" ? "↓" : ""}</td><td>${esc(i.unit ?? "")}</td><td>${esc(i.normal_range ?? "")}</td><td>${esc(i.result_note ?? "")}</td></tr>`).join("")
    printHtml(tr("نتيجة مختبر"), `<h1>${esc(tr("تقرير المختبر"))} ${esc(sel.order_no)}</h1><div class="meta"><span>${esc(tr("المريض"))}: <b>${esc(sel.patient_name)}</b></span><span>${esc(tr("رقم الملف"))}: ${esc(sel.mrn)}</span><span>${esc(tr("الطبيب"))}: ${esc(sel.doctor_name || "")}</span><span>${esc(fmtDateTime(sel.ordered_at))}</span></div>
      <table><thead><tr><th>${esc(tr("الفحص"))}</th><th>${esc(tr("النتيجة"))}</th><th>${esc(tr("الوحدة"))}</th><th>${esc(tr("المدى الطبيعي"))}</th><th>${esc(tr("ملاحظة"))}</th></tr></thead><tbody>${rows}</tbody></table>`)
  }
  // ملصق العينة: الاسم ورقم الملف وباركود رقم الطلب — نسخة لكل نوع عينة
  const printLabel = () => {
    if (!sel) return
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    JsBarcode(svg, String(sel.order_no), { format: "CODE128", height: 42, width: 1.6, fontSize: 13, margin: 0 })
    const samples = Array.from(new Set(sel.items.map((i: Row) => i.sample_type || ""))) as string[]
    const labels = (samples.length ? samples : [""]).map((sample) => `<div style="width:50mm;height:25mm;padding:1.5mm;box-sizing:border-box;page-break-after:always;font-size:10px;line-height:1.25;text-align:center;overflow:hidden">
      <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(sel.patient_name)}</div><div>${esc(sel.mrn)}${sample ? " · " + esc(sample) : ""}</div>${svg.outerHTML}</div>`).join("")
    printHtml(tr("ملصق عينة"), `<style>@page{size:50mm 25mm;margin:0}body{margin:0;padding:0}svg{max-width:100%;height:auto}</style>${labels}`)
  }
  return (
    <Shell title={tr("المختبر")} icon={<FlaskConical className="h-5 w-5 text-teal-600" />} status={w.status} setStatus={w.setStatus} statuses={LAB_STATUS} date={w.date} setDate={w.setDate}
      onRefresh={() => void w.load()} search={w.search} setSearch={w.setSearch} list={w.list} selected={sel} onSelect={(r) => w.setSelectedId(r.id)} error={w.error}
      render={sel && (
        <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
          <div className="flex flex-wrap items-center gap-2"><b className="text-lg">{sel.patient_name}</b><Badge value={sel.status} labels={LAB_STATUS} /><Badge value={sel.priority} labels={PRIORITY} />
            <span className="text-xs text-slate-500">{sel.order_no} · {sel.mrn} · {sel.visit_no} · {sel.doctor_name}</span><span className="grow" />
            {sel.status === "ordered" && <Button variant="outline" disabled={busy} onClick={() => void act(() => hosPost({ action: "lab_collect", id: sel.id }), tr("سُحبت العينة"))}><TestTube className="me-1.5 h-4 w-4" />{tr("سحب العينة")}</Button>}
            {sel.status !== "cancelled" && <Button variant="outline" onClick={printLabel}><Barcode className="me-1.5 h-4 w-4" />{tr("ملصق العينة")}</Button>}
            <Button variant="outline" onClick={print}><Printer className="me-1.5 h-4 w-4" />{tr("طباعة")}</Button>
          </div>
          {sel.notes && <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-sm text-amber-800">{sel.notes}</p>}
          {notice && <p className="rounded-lg bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">{notice}</p>}
          <div className="grid gap-2">
            {sel.items.map((item: Row) => {
              const r = results.find((x) => x.id === item.id) || { result: "", result_note: "" }
              const set = (patch: Row) => setResults(results.map((x) => (x.id === item.id ? { ...x, ...patch } : x)))
              return (
                <div key={item.id} className={`grid grid-cols-[minmax(160px,1.4fr)_minmax(120px,1fr)_minmax(140px,1.2fr)] items-end gap-2 rounded-lg border p-2 ${item.flag === "H" || item.flag === "L" ? "border-rose-200 bg-rose-50/50" : ""}`}>
                  <div><b className="text-sm">{item.test_name}</b><span className="block text-[11px] text-slate-500">{[item.sample_type, item.unit, item.normal_range && `${tr("طبيعي")}: ${item.normal_range}`].filter(Boolean).join(" · ")}</span>
                    {item.flag && <span className={`text-xs font-bold ${item.flag === "N" ? "text-emerald-700" : "text-rose-700"}`}>{item.flag === "H" ? tr("مرتفع") : item.flag === "L" ? tr("منخفض") : item.flag === "A" ? tr("غير طبيعي") : tr("طبيعي")}</span>}
                    {item.device_code && <span className="ms-2 inline-flex items-center gap-0.5 rounded bg-slate-100 px-1.5 text-[11px] font-semibold text-slate-800" title={tr("النتيجة واردة من الجهاز — راجعها ثم احفظ")}><Cable className="h-3 w-3" />{item.device_code}</span>}</div>
                  <Field label={tr("النتيجة")}><input className={INPUT_CLASS} dir="ltr" disabled={sel.status === "cancelled"} value={r.result} onChange={(e) => set({ result: e.target.value })} /></Field>
                  <Field label={tr("ملاحظة")}><input className={INPUT_CLASS} disabled={sel.status === "cancelled"} value={r.result_note} onChange={(e) => set({ result_note: e.target.value })} /></Field>
                </div>
              )
            })}
          </div>
          {sel.status !== "cancelled" && <div className="flex justify-end"><Button className="bg-teal-600 hover:bg-teal-700" disabled={busy}
            onClick={() => void act(() => hosPost({ action: "lab_results", id: sel.id, items: results }), tr("تم حفظ النتائج"))}><Save className="me-1.5 h-4 w-4" />{tr("حفظ النتائج")}</Button></div>}
        </div>
      )} />
  )
}

export function HosRadiology() {
  const w = useWorklist("radiology-worklist")
  const [report, setReport] = useState({ findings: "", impression: "" })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  const sel = w.selected
  useEffect(() => { setReport({ findings: sel?.findings ?? "", impression: sel?.impression ?? "" }); setNotice("") }, [sel?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (finalize: boolean) => {
    if (!sel) return
    setBusy(true); w.setError("")
    try { await hosPost({ action: "radiology_report", id: sel.id, ...report, finalize }); setNotice(finalize ? tr("اعتُمد التقرير") : tr("حُفظت المسودة")); await w.load() }
    catch (cause) { w.setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  const print = () => {
    if (!sel) return
    printHtml(tr("تقرير أشعة"), `<h1>${esc(tr("تقرير الأشعة"))} — ${esc(sel.exam_name)}</h1><div class="meta"><span>${esc(tr("المريض"))}: <b>${esc(sel.patient_name)}</b></span><span>${esc(tr("رقم الملف"))}: ${esc(sel.mrn)}</span><span>${esc(sel.order_no)}</span><span>${esc(tr("الطبيب"))}: ${esc(sel.doctor_name || "")}</span></div>
      <h3>${esc(tr("الوصف"))}</h3><p style="white-space:pre-wrap">${esc(sel.findings || "")}</p><h3>${esc(tr("الخلاصة"))}</h3><p style="white-space:pre-wrap"><b>${esc(sel.impression || "")}</b></p>`)
  }
  return (
    <Shell title={tr("الأشعة")} icon={<ScanLine className="h-5 w-5 text-teal-600" />} status={w.status} setStatus={w.setStatus} statuses={RAD_STATUS} date={w.date} setDate={w.setDate}
      onRefresh={() => void w.load()} search={w.search} setSearch={w.setSearch} list={w.list} selected={sel} onSelect={(r) => w.setSelectedId(r.id)} error={w.error}
      render={sel && (
        <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
          <div className="flex flex-wrap items-center gap-2"><b className="text-lg">{sel.patient_name}</b><span>{sel.exam_name}</span><Badge value={sel.status} labels={RAD_STATUS} /><Badge value={sel.priority} labels={PRIORITY} />
            <span className="text-xs text-slate-500">{sel.order_no} · {sel.mrn} · {sel.doctor_name}</span><span className="grow" />
            {sel.status === "reported" && <Button variant="outline" onClick={print}><Printer className="me-1.5 h-4 w-4" />{tr("طباعة")}</Button>}
          </div>
          {(sel.pacs_url || sel.study_instance_uid) && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-sm text-slate-900 dark:bg-slate-800 dark:text-slate-100">
            <Cable className="h-4 w-4" /><span>{tr("الصور جاهزة على PACS")}{sel.performed_at ? ` · ${fmtDateTime(sel.performed_at)}` : ""}</span>
            {sel.study_instance_uid && <span dir="ltr" className="font-mono text-[11px] text-emerald-700">{sel.study_instance_uid}</span>}<span className="grow" />
            {/^https?:\/\//i.test(sel.pacs_url || "") && <a href={sel.pacs_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold underline"><ExternalLink className="h-4 w-4" />{tr("فتح الصور")}</a>}
          </div>}
          {sel.clinical_info && <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-sm text-amber-800"><b>{tr("معلومات سريرية")}:</b> {sel.clinical_info}</p>}
          {notice && <p className="rounded-lg bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">{notice}</p>}
          <Field label={tr("الوصف (Findings)")}><textarea rows={8} className={cn(INPUT_CLASS, `h-auto py-1.5`)} disabled={sel.status === "cancelled"} value={report.findings} onChange={(e) => setReport({ ...report, findings: e.target.value })} /></Field>
          <Field label={tr("الخلاصة (Impression)")}><textarea rows={3} className={cn(INPUT_CLASS, `h-auto py-1.5`)} disabled={sel.status === "cancelled"} value={report.impression} onChange={(e) => setReport({ ...report, impression: e.target.value })} /></Field>
          {sel.status !== "cancelled" && <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => void save(false)}><Save className="me-1.5 h-4 w-4" />{tr("حفظ مسودة")}</Button>
            <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => void save(true)}><CheckCircle2 className="me-1.5 h-4 w-4" />{tr("اعتماد التقرير")}</Button>
          </div>}
        </div>
      )} />
  )
}
