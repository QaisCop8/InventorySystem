"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import {
  Building2, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, IdCard, Info, ListChecks, Loader2, MinusCircle, Pencil, PlusCircle, Printer, Search, Tags,
  UserPlus, Users, Wallet, X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { UniversalToolbar } from "@/components/ui/universal-toolbar"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import { ReportGrid } from "@/components/reports/report-grid"
import { PatientDialog } from "@/components/hospitals/hos-patients"
import {
  Badge, errorText, esc, Field, fmtDate, fmtDateTime, fmtTime, genderName, HOS_MID_DIALOG_CLASS, hosGet, hosPost, hosDelete, INPUT_CLASS, matches, MiniTable, money,
  printHtml, type Row, SELECT_CLASS, shiftDay, todayIso, useHosSetup, VISIT_STATUS,
} from "@/components/hospitals/hos-shared"

// التسجيل والاستقبال (على نمط شاشة الاستقبال المكتبية): شريط إجراءات + ثلاثة أعمدة —
// الأقسام والخدمات وسجل اليوم | مرضى اليوم والأطباء | بنود المريض المختار. نموذج التسجيل والقبض وكشف المقبوضات في نوافذ.
const KIND_TAG: Record<string, string> = { consultation: "كشفية", service: "خدمة", lab: "مختبر", radiology: "أشعة" }

function Box({ title, icon, search, onSearch, extra, children }: { title: string; icon: ReactNode; search?: string; onSearch?: (v: string) => void; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-h-[140px] flex-1 flex-col overflow-hidden rounded-xl border bg-white shadow-sm dark:bg-slate-950">
      <div className="flex items-center gap-2 border-b bg-slate-50 px-3 py-2 text-[13px] font-bold text-slate-700 dark:bg-slate-900 dark:text-slate-200">
        <span className="text-teal-600">{icon}</span>{title}<span className="grow" />{extra}
      </div>
      {onSearch && (
        <div className="relative border-b p-1.5">
          <Search className="pointer-events-none absolute start-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input className="h-8 w-full rounded-lg border px-2 ps-7 text-[13px] outline-none focus:border-teal-500" value={search} onChange={(e) => onSearch(e.target.value)} placeholder={tr("بحث")} />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-1">{children}</div>
    </section>
  )
}
function Item({ on, onClick, onDoubleClick, title, children }: { on?: boolean; onClick?: () => void; onDoubleClick?: () => void; title?: string; children: ReactNode }) {
  return (
    <button type="button" title={title} onClick={onClick} onDoubleClick={onDoubleClick}
      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-[13px] ${on ? "bg-teal-600 text-white" : "hover:bg-slate-100 dark:hover:bg-slate-900"}`}>
      {children}
    </button>
  )
}
function Tile({ icon, label, onClick, tone }: { icon: ReactNode; label: string; onClick: () => void; tone?: "primary" | "danger" }) {
  return (
    <button type="button" onClick={onClick}
      className={`flex min-w-[84px] flex-col items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${tone === "primary" ? "bg-teal-500 text-white hover:bg-teal-600" : tone === "danger" ? "text-slate-200 hover:bg-rose-500/25 hover:text-rose-200" : "text-slate-200 hover:bg-white/10 hover:text-white"}`}>
      {icon}<span>{label}</span>
    </button>
  )
}

// ------------------------------------------------------------------
// نموذج التسجيل
// ------------------------------------------------------------------
type RegForm = {
  id: number; visit_no?: string; status?: string; invoiced?: boolean; patient: Row | null; doctor_id: string; insurer_id: string; insurance_card_no: string
  insurance_receipt_no: string; transfer: boolean; referred_to_doctor_id: string; created_at?: string; user_name?: string
}
const blankForm = (): RegForm => ({ id: 0, patient: null, doctor_id: "", insurer_id: "", insurance_card_no: "", insurance_receipt_no: "", transfer: false, referred_to_doctor_id: "" })
const snap = (f: RegForm) => JSON.stringify({ ...f, patient: f.patient?.patient_id ?? null })

function RegistrationForm({ open, visitId, patientId, doctorId, date, onClose, onSaved }: {
  open: boolean; visitId: number | null; patientId: number | null; doctorId: number | null; date: string; onClose: () => void; onSaved: (visitId: number, patientId: number) => void
}) {
  const { setup } = useHosSetup()
  const [f, setF] = useState<RegForm>(blankForm())
  const [orig, setOrig] = useState("")
  const [account, setAccount] = useState<Row | null>(null)
  const [list, setList] = useState<Row[]>([])
  const [history, setHistory] = useState<{ visits: Row[]; lines: Row[] }>({ visits: [], lines: [] })
  const [allServices, setAllServices] = useState(false)
  const [onlyDoctor, setOnlyDoctor] = useState(false)
  const [todayRegs, setTodayRegs] = useState<Row[]>([])
  const [findNo, setFindNo] = useState("")
  const [patientQuery, setPatientQuery] = useState("")
  const [patientHits, setPatientHits] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<null | { message: string; run: () => void }>(null)

  const dirty = open && snap(f) !== orig
  const set = (patch: Partial<RegForm>) => setF((x) => ({ ...x, ...patch }))
  const show = (x: RegForm) => { setF(x); setOrig(snap(x)); setFindNo(x.visit_no ?? "") }
  const guard = (go: () => void) => (dirty ? setConfirm({ message: tr("توجد تعديلات غير محفوظة. تجاهلها؟"), run: go }) : go())
  const loadList = useCallback(() => hosGet<{ rows: Row[] }>(`view=reg-form-list&date=${date}`).then((r) => setList(r.rows)).catch(() => setList([])), [date])
  const loadHistory = (pid: number | null, exclude: number) => {
    if (!pid) { setHistory({ visits: [], lines: [] }); return }
    hosGet<{ visits: Row[]; lines: Row[] }>(`view=history&id=${pid}&exclude=${exclude || 0}`).then(setHistory).catch(() => setHistory({ visits: [], lines: [] }))
  }
  const openVisit = async (id: number) => {
    setError(""); setNotice("")
    try {
      const { visit: v, account: acc } = await hosGet<{ visit: Row; account: Row | null }>(`view=reg-form&id=${id}`)
      setAccount(acc); setTodayRegs([])
      show({
        id: v.id, visit_no: v.visit_no, status: v.status, invoiced: v.invoiced, patient: v, doctor_id: String(v.doctor_id ?? ""),
        insurer_id: String((v.insurance_set ? v.insurer_id : v.patient_insurer_id) ?? ""), insurance_card_no: (v.insurance_set ? v.insurance_card_no : v.patient_card_no) ?? "",
        insurance_receipt_no: v.insurance_receipt_no ?? "", transfer: Boolean(v.referred_to_doctor_id), referred_to_doctor_id: String(v.referred_to_doctor_id ?? ""),
        created_at: v.created_at, user_name: v.user_name,
      })
      loadHistory(v.patient_id, v.id)
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل التسجيل"))) }
  }
  const pickPatient = async (pid: number, base: RegForm, clean = false) => {
    try {
      const res = await hosGet<{ patient: Row; today: Row[]; account: Row | null }>(`view=reg-defaults&id=${pid}`)
      const p = res.patient
      setAccount(res.account); setTodayRegs(res.today)
      const next: RegForm = { ...base, patient: p, insurer_id: p.insurance_expired ? "" : String(p.patient_insurer_id ?? ""), insurance_card_no: p.insurance_expired ? "" : (p.patient_card_no ?? ""), insurance_receipt_no: "" }
      setF(next)
      if (clean) setOrig(snap(next))
      setNotice(p.insurance_expired ? tr("تأمين المريض منتهي الصلاحية — سُجّل نقدياً، اختر الشركة يدوياً إن جدّدها") : "")
      setPatientQuery(""); setPatientHits([])
      loadHistory(pid, 0)
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل المريض"))) }
  }
  const startNew = (pid?: number | null, did?: number | null) => {
    const x = { ...blankForm(), doctor_id: did ? String(did) : "" }
    show(x); setTodayRegs([]); setHistory({ visits: [], lines: [] }); setError(""); setNotice("")
    if (pid) void pickPatient(pid, x, true)
  }
  useEffect(() => {
    if (!open) return
    void loadList(); setAllServices(false)
    if (visitId) void openVisit(visitId)
    else startNew(patientId, doctorId)
  }, [open, visitId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (patientQuery.trim().length < 2) { setPatientHits([]); return }
    const t = setTimeout(() => { hosGet<{ rows: Row[] }>(`view=patients&limit=15&search=${encodeURIComponent(patientQuery)}`).then((r) => setPatientHits(r.rows)).catch(() => setPatientHits([])) }, 250)
    return () => clearTimeout(t)
  }, [patientQuery])

  const pos = f.id ? list.findIndex((r) => r.id === f.id) + 1 : 0
  const goTo = (i: number) => { const r = list[i]; if (r) guard(() => void openVisit(r.id)) }
  const locked = f.status === "cancelled"
  const p = f.patient

  const save = async () => {
    setError(""); setNotice("")
    if (!p) { setError(tr("اختر المريض")); return }
    if (!f.doctor_id) { setError(tr("اختر الطبيب المسؤول")); return }
    if (f.transfer && !f.referred_to_doctor_id) { setError(tr("اختر الطبيب المحوَّل إليه أو ألغِ «يحوّل إلى»")); return }
    if (!f.id && date !== todayIso()) { setError(tr("التسجيل الجديد لتاريخ اليوم فقط")); return }
    if (locked) { setError(tr("التسجيل ملغى")); return }
    setBusy(true)
    try {
      const res = await hosPost<{ id: number; created: boolean }>({
        action: "reg_form", id: f.id || null, patient_id: p.patient_id, doctor_id: f.doctor_id, insurer_id: f.insurer_id || null,
        insurance_card_no: f.insurance_card_no, insurance_receipt_no: f.insurance_receipt_no, referred_to_doctor_id: f.transfer ? f.referred_to_doctor_id : null,
      })
      await openVisit(res.id); void loadList()
      setNotice(res.created ? tr("تم التسجيل عند الطبيب") : tr("تم حفظ التسجيل"))
      onSaved(res.id, Number(p.patient_id))
    } catch (cause) { setError(errorText(cause, tr("تعذر الحفظ"))) } finally { setBusy(false) }
  }
  const cancelReg = () => {
    if (!f.id) return
    setConfirm({
      message: tr("إلغاء التسجيل {0} مع خدماته غير المفوترة؟", f.visit_no || ""),
      run: async () => {
        try {
          await hosPost({ action: "reg_cancel", visit_id: f.id, reason: tr("إلغاء من نموذج التسجيل") })
          await openVisit(f.id); void loadList(); setNotice(tr("تم إلغاء التسجيل"))
          if (p) onSaved(f.id, Number(p.patient_id))
        } catch (cause) { setError(errorText(cause, tr("تعذر الإلغاء"))) }
      },
    })
  }
  const find = async () => {
    try { const res = await hosGet<{ id: number }>(`view=reg-find&no=${encodeURIComponent(findNo)}`); guard(() => void openVisit(res.id)) }
    catch (cause) { setError(errorText(cause, tr("لا يوجد تسجيل بهذا الرقم"))) }
  }
  const company = setup.insurers.find((c) => String(c.id) === f.insurer_id)
  const doctors = setup.doctors.filter((d) => d.is_active || String(d.id) === f.doctor_id || String(d.id) === f.referred_to_doctor_id)
  const label = "w-28 shrink-0 text-xs font-bold text-slate-600 dark:text-slate-300"
  const ro = "flex h-9 min-w-0 items-center truncate rounded-md border border-dashed bg-slate-50 px-2.5 text-sm dark:bg-slate-900"

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) guard(onClose) }}>
      <DialogContent className={HOS_MID_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
        <div className="flex items-center gap-2 border-b bg-slate-50 px-4 py-2.5 dark:bg-slate-900">
          <IdCard className="h-5 w-5 text-teal-600" /><DialogTitle className="text-base font-bold">{tr("نموذج التسجيل")}</DialogTitle>
          {f.id ? <Badge value={f.status || ""} labels={VISIT_STATUS} /> : <Badge value={tr("جديد")} tone="bg-slate-100 text-slate-600" />}
          {f.id > 0 && f.invoiced && <Badge value={tr("مفوتر")} tone="bg-emerald-100 text-emerald-800" />}
        </div>
        <UniversalToolbar currentRecord={pos || list.length + 1} totalRecords={list.length} isNewRecord={!f.id}
          onFirst={() => goTo(0)} onPrevious={() => goTo(pos > 1 ? pos - 2 : list.length - 1)} onNext={() => goTo(pos > 0 && pos < list.length ? pos : 0)} onLast={() => goTo(list.length - 1)}
          isFirstRecord={pos === 1} isLastRecord={pos === 0 || pos === list.length}
          onNew={() => guard(() => startNew(null, f.doctor_id ? Number(f.doctor_id) : null))} onSave={() => void save()} onDelete={cancelReg} onReport={() => void find()}
          isSaving={busy} canSave={!busy} canDelete={Boolean(f.id) && !locked}
          labels={{ new: tr("جديد"), save: tr("حفظ"), previous: tr("السابق"), next: tr("التالي"), first: tr("الأول"), last: tr("الأخير"), delete: tr("إلغاء التسجيل"), report: tr("استعلام"), exportExcel: tr("تصدير"), print: tr("طباعة"), clone: tr("نسخ") }} />
        <div className="flex-1 space-y-2.5 overflow-y-auto bg-slate-50/60 p-3 dark:bg-slate-950" data-enter-tab-root="true">
          <FormErrorMessages error={error} />
          {notice && <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-800">{notice}</p>}
          <section className="space-y-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
            <div className="flex items-center gap-2"><span className={label}>{tr("رقم التسجيل")}</span>
              <input className={cn(INPUT_CLASS, `w-36 text-center font-mono font-bold`)} dir="ltr" value={findNo} placeholder={f.id ? "" : tr("تلقائي")}
                onChange={(e) => setFindNo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void find() } }} />
              <Button size="icon" variant="outline" className="h-9 w-9" title={tr("استعلام برقم التسجيل")} onClick={() => void find()}><Search className="h-4 w-4" /></Button>
            </div>
            <div className="flex items-center gap-2"><span className={label}>{tr("المريض")}</span>
              <span className={`${ro} w-28 justify-center font-mono font-bold`} dir="ltr">{p?.mrn ?? ""}</span>
              {p ? (
                <span className={`${ro} flex-1 justify-between border-solid border-teal-200 bg-teal-50 dark:bg-teal-950`}><b>{p.patient_name}</b>
                  {!f.id && <button type="button" className="rounded p-1 text-slate-400 hover:text-rose-600" title={tr("تغيير المريض")} onClick={() => { set({ patient: null }); setTodayRegs([]); setHistory({ visits: [], lines: [] }) }}><X className="h-4 w-4" /></button>}
                </span>
              ) : (
                <div className="relative flex-1">
                  <input className={INPUT_CLASS} value={patientQuery} onChange={(e) => setPatientQuery(e.target.value)} placeholder={tr("ابحث عن مريض بالاسم أو رقم الملف أو الهاتف")} autoFocus />
                  {patientHits.length > 0 && (
                    <div className="absolute inset-x-0 top-10 z-20 max-h-64 overflow-y-auto rounded-lg border bg-white shadow-lg dark:bg-slate-950">
                      {patientHits.map((hit) => (
                        <button key={hit.id} type="button" className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-teal-50 dark:hover:bg-slate-900" onClick={() => void pickPatient(hit.id, f)}>
                          <b>{hit.full_name}</b><span className="text-xs text-slate-500">{hit.mrn}{hit.phone ? ` · ${hit.phone}` : ""}{hit.age != null ? ` · ${hit.age}` : ""}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            {todayRegs.length > 0 && !f.id && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800"><Info className="h-4 w-4" />{tr("مسجّل اليوم عند")}:
                {todayRegs.map((t) => <button key={t.id} type="button" className="font-bold underline" onClick={() => guard(() => void openVisit(t.id))}>{t.doctor_name} ({t.visit_no})</button>)}
              </div>
            )}
            <div className="flex items-center gap-2"><span className={label}>{tr("الطبيب المسؤول")}</span>
              <select className={SELECT_CLASS} value={f.doctor_id} onChange={(e) => set({ doctor_id: e.target.value })}>
                <option value="">{tr("اختر الطبيب")}</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}{d.specialty_name ? ` — ${d.specialty_name}` : ""}</option>)}
              </select>
            </div>
          </section>
          <div className="grid gap-2.5 md:grid-cols-2">
            <fieldset className="space-y-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
              <legend className="rounded-full border border-teal-100 bg-teal-50 px-3 text-xs font-bold text-teal-800">{tr("التأمين")}</legend>
              <div className="flex items-center gap-2"><span className={label}>{tr("شركة التأمين")}</span>
                <select className={SELECT_CLASS} value={f.insurer_id} onChange={(e) => set({ insurer_id: e.target.value, ...(e.target.value ? {} : { insurance_card_no: "", insurance_receipt_no: "" }) })}>
                  <option value="">{tr("بدون تأمين — نقدي")}</option>{setup.insurers.filter((c) => c.is_active || String(c.id) === f.insurer_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label={tr("رقم البطاقة")}><input className={INPUT_CLASS} dir="ltr" disabled={!f.insurer_id} value={f.insurance_card_no} onChange={(e) => set({ insurance_card_no: e.target.value })} /></Field>
                <Field label={tr("رقم الوصل")}><input className={INPUT_CLASS} dir="ltr" disabled={!f.insurer_id} value={f.insurance_receipt_no} onChange={(e) => set({ insurance_receipt_no: e.target.value })} /></Field>
              </div>
              {company && <p className="text-xs font-semibold text-teal-700">{tr("تغطية الشركة {0}% — تُطبَّق على فواتير هذا التسجيل", String(Number(p && String(p.patient_insurer_id) === f.insurer_id && p.coverage_percent != null ? p.coverage_percent : company.default_coverage)))}</p>}
            </fieldset>
            <section className="space-y-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
              <div className="flex items-center gap-2">
                <label className={`${label} flex items-center gap-1.5`}><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={f.transfer} onChange={(e) => set({ transfer: e.target.checked, ...(e.target.checked ? {} : { referred_to_doctor_id: "" }) })} />{tr("يحوّل إلى")}</label>
                <select className={SELECT_CLASS} disabled={!f.transfer} value={f.referred_to_doctor_id} onChange={(e) => set({ referred_to_doctor_id: e.target.value })}>
                  <option value="">{tr("الطبيب المحوَّل إليه")}</option>{doctors.filter((d) => String(d.id) !== f.doctor_id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <div className="flex items-center gap-2"><span className={label}>{tr("حساب المريض")}</span>
                <span className={`${ro} w-24 justify-center font-mono font-bold`} dir="ltr">{account?.code ?? ""}</span><span className={`${ro} flex-1`}>{account?.name ?? tr("لم يُحدَّد في الإعدادات")}</span>
              </div>
            </section>
          </div>
          <fieldset className="space-y-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
            <legend className="rounded-full border border-teal-100 bg-teal-50 px-3 text-xs font-bold text-teal-800">{tr("الزيارات السابقة")}</legend>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-500">{p ? tr("{0} زيارة", String(history.visits.length)) : tr("اختر المريض لعرض زياراته")}</span>
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="accent-teal-600" disabled={!f.doctor_id} checked={onlyDoctor} onChange={(e) => setOnlyDoctor(e.target.checked)} />{tr("عند الطبيب المختار فقط")}</label>
              <Button size="sm" variant="outline" onClick={() => setAllServices(!allServices)}><ListChecks className="me-1.5 h-4 w-4" />{allServices ? tr("عرض حسب الزيارة") : tr("عرض كافة الخدمات")}</Button>
            </div>
            {allServices ? (
              <MiniTable rows={history.lines.filter((r) => !onlyDoctor || String(r.doctor_id) === f.doctor_id).map((r, i): Row => ({ ...r, _i: i }))} rowKey={(r) => r._i} maxHeight={170} empty={tr("لا خدمات سابقة")}
                columns={[{ label: tr("التاريخ"), render: (r) => fmtDate(r.visit_date) }, { label: tr("رقم التسجيل"), render: (r) => r.visit_no }, { label: tr("اسم الطبيب"), render: (r) => r.doctor_name },
                  { label: tr("الخدمة"), render: (r) => r.service, className: "w-full" }, { label: tr("الكمية"), render: (r) => Number(r.quantity) }, { label: tr("السعر"), render: (r) => money(r.price) }]} />
            ) : (
              <MiniTable rows={history.visits.filter((r) => !onlyDoctor || String(r.doctor_id) === f.doctor_id)} rowKey={(r) => r.id} maxHeight={170} empty={tr("لا زيارات سابقة")} rowClass={(r) => (r.status === "cancelled" ? "text-slate-400 line-through" : "")} onOpen={(r) => guard(() => void openVisit(r.id))}
                columns={[{ label: tr("التاريخ"), render: (r) => fmtDate(r.visit_date) }, { label: tr("رقم التسجيل"), render: (r) => r.visit_no }, { label: tr("اسم الطبيب"), render: (r) => r.doctor_name },
                  { label: tr("خدمات العيادات الخارجية"), className: "w-full whitespace-normal", render: (r) => r.status === "cancelled" ? <span className="no-underline">{tr("ملغى")}{r.cancel_reason ? ` — ${r.cancel_reason}` : ""}</span> : r.services || <span className="text-slate-400">{tr("كشفية فقط")}</span> }]} />
            )}
          </fieldset>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 bg-slate-800 px-4 py-2 text-sm text-white">
          <span><span className="text-xs text-slate-400">{tr("تاريخ الدخول")} </span><b dir="ltr">{f.created_at ? fmtDate(fmtDateTime(f.created_at)) : todayIso()}</b></span>
          <span><span className="text-xs text-slate-400">{tr("وقت الدخول")} </span><b dir="ltr">{f.created_at ? fmtTime(f.created_at) : "—"}</b></span>
          <span><span className="text-xs text-slate-400">{tr("العمر")} </span><b>{p?.age ?? "—"}</b></span>
          <span><span className="text-xs text-slate-400">{tr("الجنس")} </span><b>{p ? genderName(p.gender) : "—"}</b></span>
          <span className="grow" /><span><span className="text-xs text-slate-400">{tr("المستخدم")} </span><b>{f.user_name ?? tr("أنت")}</b></span>
        </div>
        <ConfirmDialogYesNo useAppDialog visible={Boolean(confirm)} message={confirm?.message || ""}
          onConfirm={() => { const run = confirm?.run; setConfirm(null); run?.() }} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------------
// القبض
// ------------------------------------------------------------------
const CASH_KEY = "hos:cash_account"
export function CheckoutDialog({ open, patient, visits, onClose, onDone }: { open: boolean; patient: Row | null; visits: Row[]; onClose: () => void; onDone: (paymentId: number | null) => void }) {
  const [visitId, setVisitId] = useState<number | null>(null)
  const [state, setState] = useState<Row | null>(null)
  const [cashAccount, setCashAccount] = useState("")
  const [amount, setAmount] = useState("")
  const [reference, setReference] = useState("")
  const [discount, setDiscount] = useState("")
  const [pct, setPct] = useState(false)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!open) return
    setVisitId(visits.find((v) => Number(v.due) > 0 || v.unbilled > 0)?.id ?? visits[0]?.id ?? null)
    setAmount(""); setReference(""); setDiscount(""); setReason(""); setPct(false); setError("")
    setCashAccount(localStorage.getItem(CASH_KEY) || "")
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !visitId) { setState(null); return }
    hosGet(`view=billing-state&id=${visitId}`).then(setState).catch((cause) => setError(errorText(cause, tr("تعذر تحميل المستحق"))))
  }, [open, visitId])
  const unbilled = (state?.lines || []).reduce((sum: number, l: Row) => sum + Number(l.quantity) * Number(l.price), 0)
  const dv = Number(discount) || 0
  const dAmount = Math.round((pct ? unbilled * dv / 100 : dv) * 100) / 100
  // حصة التأمين لكل بند من الخادم (نوع تغطية الإدخال: نسبة/درجة/سقف يومي/سقف مبلغ)
  const cov = Number(state?.visit?.coverage || 0)
  const insurerGross = Number(state?.insurer_gross || 0)
  const insurerNet = unbilled > 0 ? insurerGross - (dAmount * insurerGross) / unbilled : 0
  const estimate = Math.round((unbilled - dAmount - insurerNet + Number(state?.due || 0)) * 100) / 100

  const pay = async () => {
    setError("")
    if (!visitId) { setError(tr("لا يوجد ما يُفوتر أو يُقبض")); return }
    if (dv > 0 && !reason.trim()) { setError(tr("اكتب سبب الخصم")); return }
    if (estimate > 0 && Number(amount || estimate) > 0 && !cashAccount) { setError(tr("اختر حساب الصندوق / البنك")); return }
    setBusy(true)
    try {
      const res = await hosPost<Row>({ action: "checkout", visit_id: visitId, cash_account_id: cashAccount || null, amount: amount.trim() === "" ? null : Number(amount),
        reference, discount: dv > 0 ? dv : null, discount_percent: pct, discount_reason: reason, method: "cash" })
      if (cashAccount) localStorage.setItem(CASH_KEY, cashAccount)
      onDone(res.payment_id ?? null)
    } catch (cause) { setError(errorText(cause, tr("تعذر الفوترة والقبض"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto rounded-2xl" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><Wallet className="h-5 w-5 text-teal-600" />{tr("القبض")} — {patient?.full_name}</DialogTitle>
        <FormErrorMessages error={error} />
        <div className="grid gap-3">
          <Field label={tr("التسجيل")}>
            <select className={SELECT_CLASS} value={visitId ?? ""} onChange={(e) => setVisitId(Number(e.target.value) || null)}>
              {visits.map((v) => <option key={v.id} value={v.id}>{v.visit_no} — {v.doctor_name}{Number(v.due) > 0 ? ` (${tr("مستحق")} ${money(v.due)})` : ""}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-900">
            <div><div className="text-xs text-slate-500">{tr("غير مفوتر")}</div><b>{money(unbilled)}</b></div>
            <div><div className="text-xs text-slate-500">{tr("التأمين")}</div><b>{cov}%</b></div>
            <div><div className="text-xs text-slate-500">{tr("مستحق سابق")}</div><b>{money(state?.due)}</b></div>
          </div>
          {state?.coverage_type && state.coverage_type !== "percent" && <p className="text-xs text-teal-700">{tr("تغطية الإدخال")}: {tr({ class: "حسب درجة الغرفة", daily: "سقف يومي حسب الدرجة", ceiling: "سقف مبلغ" }[String(state.coverage_type)] || "")} — {tr("حصة التأمين قبل الخصم")} {money(insurerGross)}</p>}
          {state?.coverage_warning && <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">{state.coverage_warning}</p>}
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <Field label={tr("الخصم")}><input className={INPUT_CLASS} type="number" dir="ltr" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
            <div className="flex h-9 overflow-hidden rounded-md border text-sm">
              <button type="button" className={`px-3 ${!pct ? "bg-teal-600 text-white" : ""}`} onClick={() => setPct(false)}>{tr("مبلغ")}</button>
              <button type="button" className={`px-3 ${pct ? "bg-teal-600 text-white" : ""}`} onClick={() => setPct(true)}>%</button>
            </div>
          </div>
          {dv > 0 && <Field label={tr("سبب الخصم")} required><input className={INPUT_CLASS} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
          <AutoCompleteAccount label={tr("حساب الصندوق / البنك")} value={cashAccount} valueMode="id" showClearButton showCostCenterButton={false} showCostCenterDialog={false} onValueChange={(v: string) => setCashAccount(v || "")} />
          <div className="grid grid-cols-2 gap-2">
            <Field label={tr("المبلغ المقبوض (فارغ = كامل المستحق)")}><input className={INPUT_CLASS} type="number" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
            <Field label={tr("المرجع")}><input className={INPUT_CLASS} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
          </div>
          <div className="flex items-center justify-between rounded-xl bg-teal-50 px-4 py-3 text-teal-900 dark:bg-teal-950 dark:text-teal-100">
            <span className="text-sm font-semibold">{tr("على المريض (تقديري)")}</span><b className="text-xl">{money(estimate)}</b>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tr("إغلاق")}</Button>
          <Button className="min-w-40 bg-teal-600 hover:bg-teal-700" disabled={busy} onClick={() => void pay()}>
            {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Wallet className="me-2 h-4 w-4" />}{tr("فوترة وقبض وطباعة")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export async function printHospitalReceipt(paymentId: number) {
  const { payment: p, lines } = await hosGet<{ payment: Row; lines: Row[] }>(`view=payment-print&id=${paymentId}`)
  const rows = lines.map((l) => `<tr><td>${esc(l.description)}</td><td>${Number(l.quantity)}</td><td>${money(l.unit_price)}</td><td>${money(l.total)}</td></tr>`).join("")
  printHtml(tr("سند قبض"), `
    <h1>${esc(tr("سند قبض"))} ${esc(p.receipt_code || "")}</h1>
    <div class="meta"><span>${esc(tr("المريض"))}: <b>${esc(p.patient_name)}</b></span><span>${esc(tr("رقم الملف"))}: ${esc(p.mrn)}</span>
      <span>${esc(tr("التسجيل"))}: ${esc(p.visit_no || "")}</span><span>${esc(tr("الطبيب"))}: ${esc(p.doctor_name || "")}</span><span>${esc(fmtDateTime(p.created_at))}</span></div>
    ${rows ? `<table><thead><tr><th>${esc(tr("البند"))}</th><th>${esc(tr("الكمية"))}</th><th>${esc(tr("السعر"))}</th><th>${esc(tr("المبلغ"))}</th></tr></thead><tbody>${rows}</tbody></table>` : ""}
    <div class="meta">${p.gross != null ? `<span>${esc(tr("الإجمالي"))}: ${money(p.gross)}</span>` : ""}${Number(p.discount) > 0 ? `<span>${esc(tr("الخصم"))}: ${money(p.discount)} (${esc(p.discount_reason || "")})</span>` : ""}
      ${Number(p.insurance_share) > 0 ? `<span>${esc(tr("حصة التأمين"))} ${esc(p.insurer_name || "")} ${Number(p.coverage_percent)}%: ${money(p.insurance_share)}</span>` : ""}</div>
    <p class="tot">${esc(tr("المبلغ المقبوض"))}: ${money(p.amount)}</p><p class="muted">${esc(tr("المستخدم"))}: ${esc(p.user_name || "")}</p>`)
}

function ReceiptsDialog({ open, date, onClose }: { open: boolean; date: string; onClose: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  useEffect(() => { if (open) hosGet<{ rows: Row[] }>(`view=payments&from=${date}&to=${date}`).then((r) => setRows(r.rows)).catch(() => setRows([])) }, [open, date])
  const active = rows.filter((r) => Number(r.receipt_status) !== 3)
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className={HOS_MID_DIALOG_CLASS} dir={appDir()}>
        <div className="flex items-center gap-2 border-b bg-slate-50 px-4 py-3 dark:bg-slate-900"><ClipboardList className="h-5 w-5 text-teal-600" />
          <DialogTitle className="font-bold">{tr("كشف المقبوضات")} — {date}</DialogTitle><span className="grow" />
          <b className="text-teal-700">{tr("المجموع")}: {money(active.reduce((s, r) => s + Number(r.amount), 0))}</b></div>
        <div className="min-h-0 flex-1 overflow-auto p-3">
          <ReportGrid rows={rows} exportFileName={tr("كشف المقبوضات")} height={460} onRowDoubleClick={(r) => void printHospitalReceipt(r.id)}
            columns={[{ key: "receipt_code", label: tr("رقم السند"), width: 120 }, { key: "created_at", label: tr("الوقت"), width: 70, value: (r) => fmtTime(r.created_at) },
              { key: "patient_name", label: tr("المريض"), width: "*", minWidth: 160 }, { key: "visit_no", label: tr("التسجيل"), width: 100 },
              { key: "amount", label: tr("المبلغ"), width: 100, type: "number", total: true }, { key: "user_name", label: tr("المستخدم"), width: 130 },
              { key: "receipt_status", label: tr("الحالة"), width: 80, value: (r) => (Number(r.receipt_status) === 3 ? tr("ملغى") : tr("فعّال")) }]} />
          <p className="mt-2 text-xs text-slate-500">{tr("نقرتان على السند لإعادة طباعته")}</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------------
// المكتب
// ------------------------------------------------------------------
export default function HosRegistration() {
  const { setup } = useHosSetup()
  const [date, setDate] = useState(todayIso())
  const isToday = date === todayIso()
  const [day, setDay] = useState<{ patients: Row[]; lines: Row[] }>({ patients: [], lines: [] })
  const [pd, setPd] = useState<{ patient: Row | null; visits: Row[]; lines: Row[] }>({ patient: null, visits: [], lines: [] })
  const [patientId, setPatientId] = useState<number | null>(null)
  const [doctor, setDoctor] = useState<number | null>(null)
  const [cat, setCat] = useState<number | null>(null)
  const [svc, setSvc] = useState<number | null>(null)
  const [qty, setQty] = useState("1")
  const [line, setLine] = useState<Row | null>(null)
  const [q, setQ] = useState({ cat: "", svc: "", pat: "", doc: "" })
  const [allServices, setAllServices] = useState(false)
  const [searchAll, setSearchAll] = useState(false)
  const [found, setFound] = useState<Row[]>([])
  const [dialog, setDialog] = useState<null | "new" | "edit" | "reg" | "pay" | "receipts">(null)
  const [regId, setRegId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<null | { message: string; run: () => void }>(null)

  const loadDay = useCallback(() => hosGet<{ patients: Row[]; lines: Row[] }>(`view=reg-day&date=${date}`).then(setDay).catch((cause) => setError(errorText(cause, tr("تعذر تحميل اليوم")))), [date])
  const loadPatient = useCallback(() => {
    if (!patientId) { setPd({ patient: null, visits: [], lines: [] }); return }
    hosGet<{ patient: Row; visits: Row[]; lines: Row[] }>(`view=patient-day&id=${patientId}&date=${date}`).then(setPd).catch((cause) => setError(errorText(cause, tr("تعذر تحميل المريض"))))
  }, [patientId, date])
  useEffect(() => { void loadDay() }, [loadDay])
  useEffect(() => { loadPatient(); setLine(null) }, [loadPatient])
  useEffect(() => { if (pd.visits.length && !doctor) setDoctor(pd.visits[pd.visits.length - 1].doctor_id) }, [pd.visits]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!searchAll || q.pat.trim().length < 2) { setFound([]); return }
    const t = setTimeout(() => { hosGet<{ rows: Row[] }>(`view=patients&limit=30&search=${encodeURIComponent(q.pat)}`).then((r) => setFound(r.rows)).catch(() => setFound([])) }, 300)
    return () => clearTimeout(t)
  }, [q.pat, searchAll])
  const refresh = () => { void loadDay(); loadPatient() }
  const ok = (text: string) => { setNotice(text); setError(""); setTimeout(() => setNotice(""), 3500) }

  const cats = setup.service_categories.filter((c) => c.is_active && matches(c.name, q.cat))
  const services = useMemo(() => setup.services.filter((s) => s.is_active && (allServices || q.svc.trim() || !cat || Number(s.category_id) === cat) && matches(`${s.name} ${s.code ?? ""}`, q.svc)), [setup.services, allServices, cat, q.svc])
  const patients = searchAll ? found : day.patients.filter((p) => matches(`${p.full_name} ${p.mrn} ${p.phone ?? ""}`, q.pat))
  const doctors = setup.doctors.filter((d) => d.is_active && matches(`${d.name} ${d.specialty_name ?? ""}`, q.doc))
  const patient = pd.patient
  const visitCov = (visitId: number) => Number(pd.visits.find((v) => v.id === visitId)?.coverage ?? patient?.coverage ?? 0)
  const anyCov = pd.visits.some((v) => Number(v.coverage) > 0)
  const share = (l: Row) => Number(l.quantity) * Number(l.price) * (1 - visitCov(l.visit_id) / 100)
  const total = pd.lines.reduce((s, l) => s + Number(l.quantity) * Number(l.price), 0)
  const totalShare = pd.lines.reduce((s, l) => s + share(l), 0)
  const visitsForPay = pd.visits.map((v) => ({ ...v, unbilled: pd.lines.filter((l) => l.visit_id === v.id && !l.billed).reduce((s, l) => s + Number(l.quantity) * Number(l.price), 0) }))

  const needToday = () => { if (!isToday) { setError(tr("الإضافة والقبض لتاريخ اليوم فقط — عُد إلى اليوم")); return false } return true }
  const addService = async (serviceId: number | null = svc) => {
    if (!patientId) { setError(tr("اختر المريض")); return }
    if (!doctor) { setError(tr("اختر الطبيب")); return }
    if (!serviceId) { setError(tr("اختر الخدمة")); return }
    if (!needToday()) return
    try {
      const res = await hosPost<Row>({ action: "reg_line", patient_id: patientId, doctor_id: doctor, service_id: serviceId, quantity: Number(qty) || 1 })
      ok(res.created ? tr("سُجّل المريض عند الطبيب وأُضيفت الكشفية والخدمة") : tr("تمت إضافة الخدمة")); setQty("1"); refresh()
    } catch (cause) { setError(errorText(cause, tr("تعذر الإضافة"))) }
  }
  const cancelLine = () => {
    if (!line) { setError(tr("اختر بنداً من جدول المريض")); return }
    if (line.billed) { setError(tr("البند مفوتر — ألغِ الفاتورة من شاشة فواتير المستشفى أولاً")); return }
    if (line.kind === "service") {
      setConfirm({ message: tr("حذف «{0}»؟", line.service), run: async () => { try { await hosDelete(`kind=visit_service&id=${line.line_id}`); setLine(null); ok(tr("تم حذف الخدمة")); refresh() } catch (cause) { setError(errorText(cause, tr("تعذر الحذف"))) } } })
    } else if (line.kind === "consultation") {
      setConfirm({ message: tr("إلغاء تسجيل المريض عند {0} مع كل خدماته غير المفوترة؟", line.doctor_name || ""), run: async () => {
        try { await hosPost({ action: "reg_cancel", visit_id: line.visit_id, reason: tr("إلغاء من مكتب التسجيل") }); setLine(null); setDoctor(null); ok(tr("تم إلغاء التسجيل")); refresh() }
        catch (cause) { setError(errorText(cause, tr("تعذر الإلغاء"))) }
      } })
    } else setError(tr("طلبات المختبر والأشعة تُلغى من صفحة الطبيب"))
  }
  const openReg = (id: number | null) => { if (!id && !needToday()) return; setRegId(id); setDialog("reg") }

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-2 p-2 md:p-3">
      <div className="flex flex-wrap items-stretch gap-1 rounded-xl bg-slate-800 p-1.5 shadow">
        <Tile icon={<UserPlus className="h-5 w-5" />} label={tr("ملف جديد")} onClick={() => setDialog("new")} />
        <Tile icon={<IdCard className="h-5 w-5" />} label={tr("تسجيل عند الطبيب")} onClick={() => openReg(null)} />
        <Tile icon={<PlusCircle className="h-5 w-5" />} label={tr("إضافة خدمة")} onClick={() => void addService()} />
        <Tile icon={<MinusCircle className="h-5 w-5" />} label={tr("إلغاء بند")} onClick={cancelLine} tone="danger" />
        <span className="mx-1 w-px bg-white/15" />
        <Tile icon={<Wallet className="h-5 w-5" />} label={tr("القبض")} tone="primary" onClick={() => { if (!patientId) { setError(tr("اختر المريض")); return } if (needToday()) setDialog("pay") }} />
        <Tile icon={<ClipboardList className="h-5 w-5" />} label={tr("كشف المقبوضات")} onClick={() => setDialog("receipts")} />
        <Tile icon={<Printer className="h-5 w-5" />} label={tr("طباعة")} onClick={() => window.print()} />
        <span className="grow" />
        <div className="flex items-center gap-1 self-center rounded-lg bg-white/10 p-1">
          <button type="button" className="rounded-md p-1.5 text-slate-200 hover:bg-white/15" title={tr("اليوم السابق")} onClick={() => setDate(shiftDay(date, -1))}><ChevronRight className="h-4 w-4 ltr:rotate-180" /></button>
          <span className="flex items-center gap-1 rounded-md bg-white px-2 py-1 text-sm font-bold text-slate-800"><CalendarDays className="h-4 w-4" />
            <input type="date" className="bg-transparent outline-none" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></span>
          <button type="button" className="rounded-md p-1.5 text-slate-200 hover:bg-white/15" title={tr("اليوم التالي")} onClick={() => setDate(shiftDay(date, 1))}><ChevronLeft className="h-4 w-4 ltr:rotate-180" /></button>
          {!isToday && <button type="button" className="rounded-md bg-amber-500 px-3 py-1 text-sm font-bold text-white" onClick={() => setDate(todayIso())}>{tr("اليوم")}</button>}
        </div>
      </div>
      <FormErrorMessages error={error} />
      {notice && <p className="rounded-lg bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">{notice}</p>}

      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[250px_270px_minmax(0,1fr)]">
        <div className="flex min-h-[520px] flex-col gap-2">
          <Box title={tr("الأقسام الرئيسية")} icon={<Building2 className="h-4 w-4" />} search={q.cat} onSearch={(v) => setQ({ ...q, cat: v })}>
            <Item on={!cat} onClick={() => setCat(null)}><b>{tr("كل الأقسام")}</b></Item>
            {cats.map((c) => <Item key={c.id} on={cat === c.id} onClick={() => { setCat(c.id); setSvc(null) }}><b>{c.name}</b></Item>)}
          </Box>
          <Box title={tr("الخدمات")} icon={<Tags className="h-4 w-4" />} search={q.svc} onSearch={(v) => setQ({ ...q, svc: v })}
            extra={<label className="flex items-center gap-1 text-[11px] font-semibold"><input type="checkbox" className="accent-teal-600" checked={allServices} onChange={(e) => setAllServices(e.target.checked)} />{tr("كافة الخدمات")}</label>}>
            {!services.length && <p className="p-3 text-center text-xs text-slate-400">{tr("لا خدمات")}</p>}
            {services.map((s) => <Item key={s.id} on={svc === s.id} title={tr("نقرتان للإضافة")} onClick={() => setSvc(s.id)} onDoubleClick={() => { setSvc(s.id); void addService(s.id) }}>
              <b className="grow font-semibold">{s.name}</b><span className="text-xs opacity-80">{money(s.price)}</span></Item>)}
          </Box>
          <div className="flex items-center gap-2 rounded-xl border bg-white p-2 dark:bg-slate-950">
            <span className="text-xs font-bold">{tr("الكمية")}</span>
            <input className={cn(INPUT_CLASS, `w-20`)} type="number" dir="ltr" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
            <Button className="grow bg-teal-600 hover:bg-teal-700" onClick={() => void addService()}><PlusCircle className="me-1.5 h-4 w-4" />{tr("إضافة")}</Button>
          </div>
          <Box title={tr("سجل اليوم")} icon={<ListChecks className="h-4 w-4" />}>
            {day.lines.slice(0, 200).map((l, i) => (
              <Item key={`${l.kind}-${l.line_id}-${i}`} onClick={() => setPatientId(l.patient_id)}>
                <span className="grow truncate"><b className="font-semibold">{l.patient_name}</b><span className="block truncate text-[11px] text-slate-500">{l.service}</span></span>
                <span className="text-xs">{money(Number(l.quantity) * Number(l.price))}</span>
              </Item>
            ))}
          </Box>
        </div>

        <div className="flex min-h-[520px] flex-col gap-2">
          <Box title={searchAll ? tr("كل الملفات") : tr("مرضى اليوم")} icon={<Users className="h-4 w-4" />} search={q.pat} onSearch={(v) => setQ({ ...q, pat: v })}
            extra={<label className="flex items-center gap-1 text-[11px] font-semibold"><input type="checkbox" className="accent-teal-600" checked={searchAll} onChange={(e) => setSearchAll(e.target.checked)} />{tr("كل الملفات")}</label>}>
            {searchAll && q.pat.trim().length < 2 && <p className="p-3 text-center text-xs text-slate-400">{tr("اكتب حرفين على الأقل للبحث في كل الملفات")}</p>}
            {patients.map((p) => (
              <Item key={p.id} on={patientId === p.id} onClick={() => { setPatientId(p.id); setDoctor(null) }}>
                <span className="grow truncate"><b className="font-semibold">{p.full_name}</b><span className="block text-[11px] opacity-75">{p.mrn}{p.phone ? ` · ${p.phone}` : ""}</span></span>
                {Number(p.due) > 0 && <span className="rounded-full bg-rose-100 px-1.5 text-[11px] font-bold text-rose-700">{money(p.due)}</span>}
              </Item>
            ))}
          </Box>
          <Box title={tr("الأطباء")} icon={<IdCard className="h-4 w-4" />} search={q.doc} onSearch={(v) => setQ({ ...q, doc: v })}>
            {doctors.map((d) => (
              <Item key={d.id} on={doctor === d.id} title={tr("نقرتان للتسجيل عند الطبيب")} onClick={() => setDoctor(d.id)} onDoubleClick={() => { setDoctor(d.id); openReg(null) }}>
                <span className="grow truncate"><b className="font-semibold">{d.name}</b><span className="block text-[11px] opacity-75">{d.specialty_name || ""}</span></span>
                <span className="text-xs">{money(d.consultation_fee)}</span>
              </Item>
            ))}
          </Box>
        </div>

        <div className="flex min-h-[520px] min-w-0 flex-col gap-2">
          {!patient ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-white text-slate-500 dark:bg-slate-950">
              <IdCard className="h-10 w-10 text-teal-500" /><b>{tr("اختر مريضاً من القائمة أو ابحث في كل الملفات")}</b><span className="text-sm">{tr("ثم اختر الطبيب والخدمة وأضفها")}</span>
            </div>
          ) : <>
            <div className="flex items-center gap-3 rounded-xl border bg-white p-3 dark:bg-slate-950">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-100 text-lg font-bold text-teal-700">{String(patient.full_name).slice(0, 1)}</div>
              <div className="min-w-0 grow">
                <div className="truncate text-lg font-bold">{patient.full_name}</div>
                <div className="flex flex-wrap gap-x-4 text-xs text-slate-500"><span>{tr("ملف")} <b>{patient.mrn}</b></span><span>{genderName(patient.gender)} {patient.age ?? ""}</span>
                  {patient.phone && <bdi dir="ltr">{patient.phone}</bdi>}<span>{patient.insurer_name ? `${patient.insurer_name} · ${Number(patient.coverage)}%` : tr("نقدي")}</span>
                  {patient.allergies && <span className="font-bold text-rose-600">{tr("حساسية")}: {patient.allergies}</span>}</div>
              </div>
              <Button size="icon" variant="ghost" title={tr("تعديل الملف")} onClick={() => setDialog("edit")}><Pencil className="h-4 w-4" /></Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {pd.visits.map((v) => (
                <button key={v.id} type="button" title={tr("نقرتان لفتح نموذج التسجيل")} onClick={() => setDoctor(v.doctor_id)} onDoubleClick={() => openReg(v.id)}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${doctor === v.doctor_id ? "border-teal-500 bg-teal-50 text-teal-800" : "bg-white dark:bg-slate-950"}`}>
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-800 px-1 text-[11px] text-white">{v.queue_no ?? "—"}</span>{v.doctor_name}
                  {v.is_followup && <Badge value={tr("مراجعة")} tone="bg-violet-100 text-violet-700" />}
                  {v.insurance_set && <Badge value={v.insurer_name || tr("نقدي")} tone="bg-sky-100 text-sky-800" />}
                  {Number(v.due) > 0 && <Badge value={money(v.due)} tone="bg-rose-100 text-rose-700" />}
                </button>
              ))}
              {!pd.visits.length && <span className="text-xs text-slate-500">{tr("لا تسجيلات للمريض في هذا اليوم — اختر الطبيب واضغط «تسجيل عند الطبيب» أو «إضافة خدمة»")}</span>}
            </div>
            <MiniTable rows={pd.lines} rowKey={(l) => `${l.kind}-${l.line_id}`} selectedKey={line ? `${line.kind}-${line.line_id}` : null} onSelect={setLine} empty={tr("لا بنود")}
              rowClass={(l) => (l.billed ? "text-slate-500" : "")}
              columns={[
                { label: tr("الخدمة"), className: "w-full", footer: tr("المجموع"), render: (l) => <span className="flex items-center gap-2">
                  <span className={`rounded px-1.5 text-[11px] font-bold ${l.billed ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{l.billed ? "✓ " : ""}{tr(KIND_TAG[l.kind])}</span>{l.service}</span> },
                { label: tr("الكمية"), render: (l) => Number(l.quantity) },
                { label: tr("السعر"), render: (l) => money(l.price) },
                ...(anyCov || Number(patient.coverage) > 0 ? [{ label: tr("التأمين"), render: (l: Row) => `${visitCov(l.visit_id)}%` }] : []),
                { label: anyCov || Number(patient.coverage) > 0 ? tr("على المريض") : tr("المبلغ"), render: (l) => <b>{money(share(l))}</b>, footer: money(anyCov || Number(patient.coverage) > 0 ? totalShare : total) },
                { label: tr("الطبيب"), render: (l) => l.doctor_name },
                { label: tr("المستخدم"), render: (l) => l.user_name },
              ]} />
          </>}
        </div>
      </div>

      <PatientDialog open={dialog === "new" || dialog === "edit"} patientId={dialog === "edit" ? patientId : null} onClose={() => setDialog(null)}
        onSaved={(id) => { setDialog(null); setPatientId(id); refresh() }} />
      <RegistrationForm open={dialog === "reg"} visitId={regId} patientId={patientId} doctorId={doctor} date={date} onClose={() => setDialog(null)}
        onSaved={(vid, pid) => { setRegId(vid); setPatientId(pid); refresh() }} />
      <CheckoutDialog open={dialog === "pay"} patient={patient} visits={visitsForPay} onClose={() => setDialog(null)}
        onDone={(paymentId) => { setDialog(null); ok(tr("تمت الفوترة والقبض")); refresh(); if (paymentId) void printHospitalReceipt(paymentId) }} />
      <ReceiptsDialog open={dialog === "receipts"} date={date} onClose={() => setDialog(null)} />
      <ConfirmDialogYesNo useAppDialog visible={Boolean(confirm)} message={confirm?.message || ""}
        onConfirm={() => { const run = confirm?.run; setConfirm(null); run?.() }} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
    </div>
  )
}
