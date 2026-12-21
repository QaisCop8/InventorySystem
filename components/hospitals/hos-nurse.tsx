"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { CalendarDays, CheckCheck, HeartPulse, Inbox, PackagePlus, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VisitChart } from "@/components/hospitals/hos-visit-chart"
import { NewRequestDialog, PharmacyRequestsDialog } from "@/components/hospitals/hos-ward-stock"
import { Badge, errorText, fmtDateTime, fmtTime, genderName, hosGet, hosPost, LAB_STATUS, matches, MiniTable, RAD_STATUS, type Row, SELECT_CLASS, todayIso, useHosSetup, VISIT_STATUS } from "@/components/hospitals/hos-shared"

// محطة التمريض: مرضى اليوم مع عدد الطلبات التي لم يطّلع عليها التمريض، والاطلاع على طلبات الطبيب (مختبر/أشعة/أدوية)،
// العلامات الحيوية وملاحظات التمريض.
function PendingOrders({ visitId, onChanged }: { visitId: number; onChanged: () => void }) {
  const [data, setData] = useState<Row | null>(null)
  const [error, setError] = useState("")
  const load = useCallback(() => hosGet<Row>(`view=visit&id=${visitId}`).then(setData).catch((cause) => setError(errorText(cause, tr("تعذر التحميل")))), [visitId])
  useEffect(() => { void load() }, [load])
  if (!data) return null
  const orders: Row[] = [
    ...data.prescriptions.filter((r: Row) => r.status !== "cancelled").map((r: Row) => ({ kind: "prescription", id: r.id, title: r.items.map((i: Row) => [i.drug_name, i.dose, i.frequency].filter(Boolean).join(" ")).join("، "), at: r.created_at, seen: r.nurse_seen_at, by: r.nurse_seen_by, status: "" })),
    ...data.lab_orders.filter((r: Row) => r.status !== "cancelled").map((r: Row) => ({ kind: "lab", id: r.id, title: r.items.map((i: Row) => i.test_name).join("، "), at: r.ordered_at, seen: r.nurse_seen_at, by: r.nurse_seen_by, status: tr(LAB_STATUS[r.status]) })),
    ...data.radiology_orders.filter((r: Row) => r.status !== "cancelled").map((r: Row) => ({ kind: "radiology", id: r.id, title: r.exam_name, at: r.ordered_at, seen: r.nurse_seen_at, by: r.nurse_seen_by, status: tr(RAD_STATUS[r.status]) })),
  ]
  const pending = orders.filter((o) => !o.seen)
  const ack = async (list: Row[]) => {
    try { await hosPost({ action: "ack", orders: list.map((o) => ({ kind: o.kind, id: o.id })) }); await load(); onChanged() } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) }
  }
  const KIND: Record<string, string> = { prescription: "أدوية", lab: "مختبر", radiology: "أشعة" }
  return (
    <div className="grid gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
      <div className="flex items-center gap-2"><b className="text-sm">{tr("طلبات الطبيب")}</b>{pending.length > 0 && <Badge value={tr("{0} جديد", String(pending.length))} tone="bg-rose-100 text-rose-700" />}<span className="grow" />
        {pending.length > 0 && <Button size="sm" className="bg-teal-600 hover:bg-teal-700" onClick={() => void ack(pending)}><CheckCheck className="me-1.5 h-4 w-4" />{tr("اطلعت على الكل")}</Button>}</div>
      <FormErrorMessages error={error} />
      <MiniTable rows={orders} rowKey={(o) => `${o.kind}-${o.id}`} empty={tr("لا طلبات")} rowClass={(o) => (!o.seen ? "bg-rose-50/60" : "")}
        columns={[{ label: tr("النوع"), render: (o) => tr(KIND[o.kind]) }, { label: tr("الطلب"), className: "w-full whitespace-normal", render: (o) => o.title }, { label: tr("الحالة"), render: (o) => o.status },
          { label: tr("الوقت"), render: (o) => fmtDateTime(o.at) },
          { label: tr("التمريض"), render: (o) => (o.seen ? <span className="text-xs text-teal-700">✓ {o.by} {fmtTime(o.seen)}</span> : <Button size="sm" variant="outline" onClick={() => void ack([o])}>{tr("تم الاطلاع")}</Button>) }]} />
    </div>
  )
}

export default function HosNurse() {
  const { setup } = useHosSetup()
  const [date, setDate] = useState(todayIso())
  const [department, setDepartment] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [search, setSearch] = useState("")
  const [error, setError] = useState("")
  const [me, setMe] = useState<Row | null>(null)
  const [requesting, setRequesting] = useState(false)
  const [requestNotice, setRequestNotice] = useState("")
  const [incoming, setIncoming] = useState(false)
  const [incomingCount, setIncomingCount] = useState(0)
  // طلبات الأقسام الأخرى الموجهة لقسم الممرض (القسم المختار أو قسم الممرض المرتبط)
  const supplierDept = department || (me?.department_id ? String(me.department_id) : "")
  const loadIncoming = useCallback(() => {
    if (!supplierDept) { setIncomingCount(0); return }
    hosGet<{ rows: Row[] }>(`view=stock-requests&status=requested&supplier=${supplierDept}`).then((r) => setIncomingCount(r.rows.length)).catch(() => setIncomingCount(0))
  }, [supplierDept])
  useEffect(() => { loadIncoming(); const t = setInterval(loadIncoming, 120000); return () => clearInterval(t) }, [loadIncoming])
  useEffect(() => { hosGet<{ nurse: Row | null }>("view=me").then((r) => { setMe(r.nurse); if (r.nurse?.department_id) setDepartment(String(r.nurse.department_id)) }).catch(() => setMe(null)) }, [])
  const load = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=nurse-station&date=${date}&department_id=${department}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل المرضى"))) }
  }, [date, department])
  useEffect(() => { void load(); const t = setInterval(() => void load(), 60000); return () => clearInterval(t) }, [load])
  const list = rows.filter((r) => matches(`${r.full_name} ${r.mrn} ${r.visit_no}`, search))
  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <HeartPulse className="h-5 w-5 text-teal-600" /><b>{tr("محطة التمريض")}</b>{me && <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-800 dark:bg-teal-950 dark:text-teal-200">{tr("الممرض")}: {me.name}</span>}
        <span className="text-xs text-slate-500">{tr("{0} مريض — {1} طلب لم يُطّلع عليه", String(rows.length), String(rows.reduce((s, r) => s + Number(r.pending), 0)))}</span><span className="grow" />
        <select className={cn(SELECT_CLASS, `w-48`)} value={department} onChange={(e) => setDepartment(e.target.value)}><option value="">{tr("كل الأقسام")}</option>{setup.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <span className="flex items-center gap-1 rounded-md border px-2"><CalendarDays className="h-4 w-4 text-slate-500" /><input type="date" className="h-9 bg-transparent text-sm outline-none" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></span>
        <Button variant="outline" size="icon" title={tr("تحديث")} onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="bg-teal-600 hover:bg-teal-700" onClick={() => { setRequestNotice(""); setRequesting(true) }}><PackagePlus className="me-1.5 h-4 w-4" />{tr("طلب أدوية")}</Button>
        <Button variant="outline" title={supplierDept ? "" : tr("اختر القسم أولاً")} onClick={() => { if (!supplierDept) { setRequestNotice(tr("اختر القسم أولاً لعرض الطلبات الموجهة إليه")); return } setIncoming(true) }}>
          <Inbox className="me-1.5 h-4 w-4" />{tr("طلبات الأقسام الأخرى")}
          {incomingCount > 0 && <span className="ms-1.5 rounded-full bg-rose-600 px-1.5 text-[11px] font-bold text-white">{incomingCount}</span>}</Button>
      </div>
      <FormErrorMessages error={error} />
      {requestNotice && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{requestNotice}</p>}
      {incoming && supplierDept && <PharmacyRequestsDialog supplier={supplierDept} title={`${tr("طلبات الأقسام الأخرى")} — ${setup.departments.find((d) => String(d.id) === supplierDept)?.name || ""}`}
        onClose={() => { setIncoming(false); loadIncoming() }} onChanged={loadIncoming} />}
      {requesting && <NewRequestDialog defaultDepartment={department || (me?.department_id ? String(me.department_id) : "")} onClose={() => setRequesting(false)}
        onDone={(no) => { setRequesting(false); setRequestNotice(tr("أُرسل الطلب {0}", no)) }} />}
      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="flex min-h-[260px] flex-col overflow-hidden rounded-xl border max-lg:max-h-[45vh] bg-white dark:bg-slate-950">
          <div className="border-b p-2"><input className="h-8 w-full rounded-lg border px-2 text-sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث")} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {!list.length && <p className="p-4 text-center text-sm text-slate-400">{tr("لا مرضى")}</p>}
            {list.map((r) => (
              <button key={r.id} type="button" onClick={() => setSelected(r.id)}
                className={`mb-1 flex w-full items-center gap-2 rounded-lg border px-2 py-2 text-start ${selected === r.id ? "border-teal-500 bg-teal-50 dark:bg-teal-950" : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-900"}`}>
                <span className="min-w-0 grow"><b className="block truncate text-sm">{r.full_name}</b>
                  <span className="block text-[11px] text-slate-500">{r.mrn} · {genderName(r.gender)} {r.age ?? ""} · {r.doctor_name}</span>
                  {r.allergies && <span className="block truncate text-[11px] font-bold text-rose-600">{tr("حساسية")}: {r.allergies}</span>}{r.admission_id && <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-indigo-50 px-1.5 text-[10px] font-bold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">{tr("منوَّم")} {r.admission_no}{r.ward_name ? ` · ${r.ward_name}` : ""}{r.bed_code ? ` / ${r.bed_code}` : ""}</span>}</span>
                <span className="flex flex-col items-end gap-1"><Badge value={r.status} labels={VISIT_STATUS} />
                  {Number(r.pending) > 0 && <span className="rounded-full bg-rose-600 px-1.5 text-[11px] font-bold text-white">{r.pending}</span>}</span>
              </button>
            ))}
          </div>
        </aside>
        {selected ? <div className="flex min-w-0 flex-col gap-2"><PendingOrders visitId={selected} onChanged={() => void load()} /><VisitChart visitId={selected} mode="nurse" onChanged={() => void load()} /></div>
          : <div className="flex items-center justify-center rounded-xl border border-dashed bg-white p-10 text-slate-500 dark:bg-slate-950">{tr("اختر مريضاً من القائمة")}</div>}
      </div>
    </div>
  )
}
