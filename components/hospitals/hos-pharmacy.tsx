"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, CalendarDays, PackagePlus, Pill, RefreshCw, Truck, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { PharmacyRequestsDialog } from "@/components/hospitals/hos-ward-stock"
import { errorText, fmtDateTime, hosGet, hosPost, INPUT_CLASS, matches, MiniTable, money, Notice, type Row, todayIso } from "@/components/hospitals/hos-shared"

// صيدلية المستشفى: وصفات اليوم (العيادات) وكل المنوَّمين، صرف كامل أو جزئي من أصناف المخزون (السعر من فئة السعر في الإعدادات)،
// وصرف صنف بلا وصفة على نفس التسجيل، وإرجاع ما لم يُفوتر. المصروف يُفوتر مع التسجيل/الإدخال ويخرج من المستودع بفاتورة المبيعات.
type Line = { key: string; prescription_item_id: number | null; product_id: number | null; name: string; prescribed: string; remaining: number | null; quantity: string; unit_price: string }

export function HosPharmacy() {
  const [date, setDate] = useState(todayIso())
  const [pending, setPending] = useState(true)
  const [search, setSearch] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [selected, setSelected] = useState<Row | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [dispenses, setDispenses] = useState<Row[]>([])
  const [picker, setPicker] = useState<string | "new" | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  // تنبيه الصباح: نواقص مستودعات الأقسام تحت الحد الأدنى + طلبات الأقسام المعلّقة
  const [wardAlerts, setWardAlerts] = useState<{ departments: number; items: number; pending: number; pending_pharmacy: number } | null>(null)
  const [preparing, setPreparing] = useState(false)
  const loadWardAlerts = useCallback(() => { hosGet<{ departments: number; items: number; pending: number; pending_pharmacy: number }>("view=ward-alerts").then(setWardAlerts).catch(() => setWardAlerts(null)) }, [])
  useEffect(() => { loadWardAlerts(); const t = setInterval(loadWardAlerts, 120000); return () => clearInterval(t) }, [loadWardAlerts])

  const load = useCallback(async () => {
    try { setRows((await hosGet<{ rows: Row[] }>(`view=pharmacy-queue&date=${date}&pending=${pending ? 1 : 0}`)).rows); setError("") }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل الوصفات"))) }
  }, [date, pending])
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 60000); return () => clearInterval(timer) }, [load])

  const priceOf = async (productId: number) => {
    try { return String((await hosGet<{ price: number }>(`view=drug-price&id=${productId}`)).price || 0) } catch { return "0" }
  }
  const loadDispenses = useCallback(async (visitId: number) => {
    try { setDispenses((await hosGet<{ rows: Row[] }>(`view=dispenses&id=${visitId}`)).rows) } catch { setDispenses([]) }
  }, [])

  const open = async (group: Row) => {
    setSelected(group); setNotice(""); setError("")
    const next: Line[] = await Promise.all(group.items.map(async (item: Row) => ({
      key: `rx-${item.id}`, prescription_item_id: Number(item.id), product_id: item.product_id ? Number(item.product_id) : null, name: item.drug_name,
      prescribed: [item.dose, item.frequency, item.duration_days ? `${item.duration_days} ${tr("يوم")}` : ""].filter(Boolean).join(" · "),
      remaining: item.remaining, quantity: item.remaining != null && item.remaining > 0 ? String(item.remaining) : "",
      unit_price: item.product_id ? await priceOf(Number(item.product_id)) : "",
    })))
    setLines(next)
    void loadDispenses(Number(group.visit_id))
  }

  const pick = async (products: Row[]) => {
    const product = products[0]
    const target = picker
    setPicker(null)
    if (!product?.id) return
    const price = await priceOf(Number(product.id))
    if (target === "new") {
      setLines((current) => [...current, { key: `x-${Date.now()}`, prescription_item_id: null, product_id: Number(product.id), name: product.product_name, prescribed: tr("بلا وصفة"), remaining: null, quantity: "1", unit_price: price }])
    } else {
      setLines((current) => current.map((line) => (line.key === target ? { ...line, product_id: Number(product.id), name: line.name || product.product_name, unit_price: price } : line)))
    }
  }

  const dispense = async () => {
    if (!selected) return
    const items = lines.filter((line) => Number(line.quantity) > 0)
    if (!items.length) { setError(tr("أدخل كمية صنف واحد على الأقل")); return }
    const missing = items.find((line) => !line.product_id)
    if (missing) { setError(tr("اختر صنف المخزون للدواء «{0}»", missing.name)); return }
    setBusy(true); setError("")
    try {
      await hosPost({ action: "dispense", visit_id: selected.visit_id, items: items.map((line) => ({ prescription_item_id: line.prescription_item_id, product_id: line.product_id, quantity: Number(line.quantity), unit_price: line.unit_price === "" ? null : Number(line.unit_price) })) })
      setNotice(tr("تم الصرف — يُفوتر مع حساب المريض"))
      await load()
      const fresh = (await hosGet<{ rows: Row[] }>(`view=pharmacy-queue&date=${date}&pending=0`)).rows.find((row) => row.prescription_id === selected.prescription_id)
      if (fresh) await open(fresh); else { setLines([]); void loadDispenses(Number(selected.visit_id)) }
      setNotice(tr("تم الصرف — يُفوتر مع حساب المريض"))
    } catch (cause) { setError(errorText(cause, tr("تعذر الصرف"))) } finally { setBusy(false) }
  }

  const giveBack = async (row: Row) => {
    const left = Number(row.quantity) - Number(row.returned_qty)
    try {
      await hosPost({ action: "dispense_return", id: row.id, quantity: left })
      setNotice(tr("تم الإرجاع")); if (selected) { void loadDispenses(Number(selected.visit_id)); void load() }
    } catch (cause) { setError(errorText(cause, tr("تعذر الإرجاع"))) }
  }

  const list = rows.filter((row) => matches(`${row.patient_name} ${row.mrn} ${row.visit_no} ${row.admission_no || ""} ${row.items.map((i: Row) => i.drug_name).join(" ")}`, search))
  const total = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unit_price) || 0), 0)

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
        <Pill className="h-5 w-5 text-teal-600" /><b>{tr("صيدلية المستشفى")}</b>
        <span className="text-xs text-slate-500">{tr("{0} وصفة", String(rows.length))}</span><span className="grow" />
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} />{tr("غير المصروفة فقط")}</label>
        <span className="flex items-center gap-1 rounded-md border px-2"><CalendarDays className="h-4 w-4 text-slate-500" /><input type="date" className="h-9 bg-transparent text-sm outline-none" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></span>
        <Button variant="outline" size="icon" title={tr("تحديث")} data-report-apply onClick={() => { void load(); loadWardAlerts() }}><RefreshCw className="h-4 w-4" /></Button>
        <Button className="relative bg-teal-600 hover:bg-teal-700" onClick={() => setPreparing(true)}><Truck className="me-1.5 h-4 w-4" />{tr("تجهيز طلبات الأقسام")}
          {!!wardAlerts?.pending_pharmacy && <span className="ms-1.5 rounded-full bg-rose-600 px-1.5 text-[11px] font-bold text-white">{wardAlerts.pending_pharmacy}</span>}</Button>
      </div>
      <FormErrorMessages error={error} />
      {preparing && <PharmacyRequestsDialog onClose={() => setPreparing(false)} onChanged={loadWardAlerts} />}
      {wardAlerts && (wardAlerts.items > 0 || wardAlerts.pending_pharmacy > 0) && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {wardAlerts.items > 0 && <span>{tr("{0} صنف تحت الحد الأدنى في {1} قسم", String(wardAlerts.items), String(wardAlerts.departments))}</span>}
          {wardAlerts.pending_pharmacy > 0 && <span>· {tr("{0} طلب من الأقسام بانتظار الإرسال", String(wardAlerts.pending_pharmacy))}</span>}
          <span className="grow" />
          {wardAlerts.pending_pharmacy > 0 && <Button size="sm" variant="outline" className="border-amber-400 bg-white text-amber-900" onClick={() => setPreparing(true)}>{tr("طلبات الأقسام")}</Button>}
          <Button size="sm" className="bg-amber-600 hover:bg-amber-700" onClick={() => window.dispatchEvent(new CustomEvent("OPEN_SECTION", { detail: { section: "hos-ward-stock" } }))}><Truck className="me-1.5 h-4 w-4" />{tr("مستودعات الأقسام")}</Button>
        </div>
      )}
      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="flex min-h-[260px] flex-col overflow-hidden rounded-xl border max-lg:max-h-[45vh] bg-white dark:bg-slate-950">
          <div className="border-b p-2"><input className="h-8 w-full rounded-lg border px-2 text-sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("بحث")} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {!list.length && <p className="p-4 text-center text-sm text-slate-400">{tr("لا وصفات")}</p>}
            {list.map((row) => (
              <button key={row.prescription_id} type="button" onClick={() => void open(row)}
                className={`mb-1 flex w-full flex-col rounded-lg border px-2 py-2 text-start ${selected?.prescription_id === row.prescription_id ? "border-teal-500 bg-teal-50 dark:bg-teal-950" : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-900"}`}>
                <span className="flex items-center gap-2"><b className="truncate text-sm">{row.patient_name}</b><span className="grow" />
                  <span className={`rounded px-1.5 text-[11px] ${row.kind === "inpatient" ? "bg-slate-100 text-slate-800" : "bg-slate-100 text-slate-700"}`}>{row.kind === "inpatient" ? `${row.ward_name || ""} / ${row.bed_code || ""}` : tr("عيادة")}</span></span>
                <span className="text-[11px] text-slate-500">{row.mrn} · {row.admission_no || row.visit_no} · {row.doctor_name} · {fmtDateTime(row.created_at)}</span>
                <span className="truncate text-[11px] text-slate-700">{row.items.map((i: Row) => i.drug_name).join("، ")}</span>
              </button>
            ))}
          </div>
        </aside>
        {!selected ? <div className="flex items-center justify-center rounded-xl border border-dashed bg-white p-10 text-slate-500 dark:bg-slate-950">{tr("اختر وصفة من القائمة")}</div> : (
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
              <b>{selected.patient_name}</b><span className="text-xs text-slate-500">{selected.mrn} · {selected.admission_no || selected.visit_no} · {selected.doctor_name}</span>
              {selected.allergies && <span className="text-xs font-bold text-rose-600">{tr("حساسية")}: {selected.allergies}</span>}
              <span className="grow" />
              <Button size="sm" variant="outline" onClick={() => setPicker("new")}><PackagePlus className="me-1.5 h-4 w-4" />{tr("صرف صنف بلا وصفة")}</Button>
            </div>
            {notice && <Notice text={notice} />}
            <MiniTable rows={lines} rowKey={(line) => line.key}
              columns={[
                { label: tr("الدواء"), className: "w-full whitespace-normal", render: (line) => <span><b>{line.name}</b> <span className="text-xs text-slate-500">{line.prescribed}</span></span> },
                { label: tr("المتبقي"), render: (line) => (line.remaining == null ? "" : line.remaining) },
                { label: tr("صنف المخزون"), render: (line) => <Button size="sm" variant={line.product_id ? "ghost" : "outline"} className={line.product_id ? "text-teal-700" : "text-rose-600"} onClick={() => setPicker(line.key)}>{line.product_id ? "✓" : tr("اختيار")}</Button> },
                { label: tr("الكمية"), render: (line) => <input className={cn(INPUT_CLASS, `w-20`)} type="number" dir="ltr" value={line.quantity} onChange={(e) => setLines(lines.map((x) => (x.key === line.key ? { ...x, quantity: e.target.value } : x)))} /> },
                { label: tr("السعر"), render: (line) => <input className={cn(INPUT_CLASS, `w-24`)} type="number" dir="ltr" value={line.unit_price} onChange={(e) => setLines(lines.map((x) => (x.key === line.key ? { ...x, unit_price: e.target.value } : x)))} /> },
                { label: tr("المجموع"), render: (line) => money((Number(line.quantity) || 0) * (Number(line.unit_price) || 0)), footer: <b>{money(total)}</b> },
              ]} />
            <div className="flex justify-end"><Button className="min-w-40 bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => void dispense()}><Pill className="me-1.5 h-4 w-4" />{tr("صرف")}</Button></div>
            <b className="text-sm">{tr("ما صُرف لهذا التسجيل")}</b>
            <MiniTable rows={dispenses} rowKey={(row) => row.id} empty={tr("لم يُصرف شيء بعد")} maxHeight={300}
              columns={[
                { label: tr("الوقت"), render: (row) => fmtDateTime(row.created_at) }, { label: tr("الصنف"), className: "w-full", render: (row) => row.item_name },
                { label: tr("الكمية"), render: (row) => Number(row.quantity) - Number(row.returned_qty) }, { label: tr("السعر"), render: (row) => money(row.unit_price) },
                { label: tr("الصيدلي"), render: (row) => row.user_name || "" },
                { label: "", render: (row) => (row.billed ? <span className="text-xs text-slate-500">{tr("مفوتر")}</span> : Number(row.quantity) > Number(row.returned_qty)
                  ? <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => void giveBack(row)}><Undo2 className="me-1 h-4 w-4" />{tr("إرجاع")}</Button> : <span className="text-xs text-slate-500">{tr("مُرجع")}</span>) },
              ]} />
          </div>
        )}
      </div>
      <ProductSearchPopup visible={picker != null} onClose={() => setPicker(null)} priceCategoryId={1} ShowSelect={false} searchText="" productTypes={[1]} selectBaseProduct title={tr("اختيار صنف المخزون")}
        onSelect={(products: Row[]) => void pick(products)} />
    </div>
  )
}
