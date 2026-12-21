"use client"

import { cn } from "@/lib/utils"
import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  AlertTriangle, Building2, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, IdCard, Info, ListChecks, Loader2, MinusCircle, Pencil, PlusCircle, Printer, Search, Tags,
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
  Badge, DoctorCombo, errorText, esc, Field, PatientSearchDialog, fmtDate, fmtDateTime, fmtTime, genderName, HOS_MID_DIALOG_CLASS, hosGet, hosPost, hosDelete, INPUT_CLASS, matches, MiniTable, money,
  printHtml, type Row, SELECT_CLASS, shiftDay, todayIso, useHosSetup, VISIT_STATUS,
} from "@/components/hospitals/hos-shared"

// التسجيل والاستقبال (على نمط شاشة الاستقبال المكتبية): شريط إجراءات + ثلاثة أعمدة —
// الأقسام والخدمات وسجل اليوم | مرضى اليوم والأطباء | بنود المريض المختار. نموذج التسجيل والقبض وكشف المقبوضات في نوافذ.
const KIND_TAG: Record<string, string> = { consultation: "كشفية", service: "خدمة", lab: "مختبر", radiology: "أشعة" }

const KIND_TONE: Record<string, string> = { consultation: "bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-200", service: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200", lab: "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-200", radiology: "bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-200" }

function Item({ on, onClick, onDoubleClick, title, children }: { on?: boolean; onClick?: () => void; onDoubleClick?: () => void; title?: string; children: ReactNode }) {
  return (
    <button type="button" title={title} onClick={onClick} onDoubleClick={onDoubleClick}
      className={cn("flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-[13px] transition", on ? "bg-teal-50 text-teal-950 ring-1 ring-inset ring-teal-500 dark:bg-teal-950/60 dark:text-teal-50" : "hover:bg-slate-50 dark:hover:bg-slate-900")}>
      {children}
    </button>
  )
}
const AVATAR_TONES = ["from-teal-500 to-emerald-600", "from-sky-500 to-indigo-600", "from-violet-500 to-fuchsia-600", "from-amber-500 to-orange-600", "from-rose-500 to-pink-600"]
function Avatar({ name, size }: { name: unknown; size: "sm" | "lg" }) {
  const text = String(name || "?").trim()
  const tone = AVATAR_TONES[[...text].reduce((s, c) => s + c.charCodeAt(0), 0) % AVATAR_TONES.length]
  return <span className={cn("flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br font-bold text-white shadow-sm", tone, size === "lg" ? "h-12 w-12 text-lg" : "h-8 w-8 text-sm")}>{text.charAt(0)}</span>
}
function Chip({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "sky" }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5", tone === "sky" ? "bg-sky-50 text-sky-800 ring-1 ring-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:ring-sky-900" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300")}>{children}</span>
}
function Empty({ icon, text }: { icon: ReactNode; text: string }) {
  return <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-xs text-slate-400"><span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-900">{icon}</span>{text}</div>
}

// ------------------------------------------------------------------
// نموذج التسجيل
// ------------------------------------------------------------------
type RegForm = {
  id: number; visit_no?: string; status?: string; invoiced?: boolean; has_services?: boolean; patient: Row | null; doctor_id: string; insurer_id: string; insurance_card_no: string
  insurance_receipt_no: string; transfer: boolean; referred_to_doctor_id: string; created_at?: string; user_name?: string
}
const blankForm = (): RegForm => ({ id: 0, patient: null, doctor_id: "", insurer_id: "", insurance_card_no: "", insurance_receipt_no: "", transfer: false, referred_to_doctor_id: "" })
const snap = (f: RegForm) => JSON.stringify({ ...f, patient: f.patient?.patient_id ?? null })

function RegistrationForm({ open, visitId, patientId, doctorId, date, otherDay = false, onClose, onSaved }: {
  open: boolean; visitId: number | null; patientId: number | null; doctorId: number | null; date: string; otherDay?: boolean; onClose: () => void; onSaved: (visitId: number, patientId: number) => void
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
  const [mrnInput, setMrnInput] = useState("")
  const patientInputRef = useRef<HTMLInputElement>(null)
  const focusPatient = () => setTimeout(() => patientInputRef.current?.focus(), 60)
  const [searchOpen, setSearchOpen] = useState<string | null>(null)
  const [newPatient, setNewPatient] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<null | { message: string; run: () => void }>(null)

  const dirty = open && snap(f) !== orig
  const set = (patch: Partial<RegForm>) => setF((x) => ({ ...x, ...patch }))
  const show = (x: RegForm) => { setF(x); setOrig(snap(x)); setFindNo(x.visit_no ?? ""); setMrnInput(x.patient?.mrn ?? "") }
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
        id: v.id, visit_no: v.visit_no, status: v.status, invoiced: v.invoiced, has_services: Boolean(v.has_services), patient: v, doctor_id: String(v.doctor_id ?? ""),
        insurer_id: String((v.insurance_set ? v.insurer_id : v.patient_insurer_id) ?? ""), insurance_card_no: (v.insurance_set ? v.insurance_card_no : v.patient_card_no) ?? "",
        insurance_receipt_no: v.insurance_receipt_no ?? "", transfer: Boolean(v.referred_to_doctor_id), referred_to_doctor_id: String(v.referred_to_doctor_id ?? ""),
        created_at: v.created_at, user_name: v.user_name,
      })
      loadHistory(v.patient_id, v.id)
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل التسجيل"))) }
  }
  const pickPatient = async (pid: number, base: RegForm, clean = false) => {
    try {
      const res = await hosGet<{ patient: Row; today: Row[]; account: Row | null }>(`view=reg-defaults&id=${pid}&date=${date}`)
      const p = res.patient
      setAccount(res.account); setTodayRegs(res.today)
      const next: RegForm = { ...base, patient: p, insurer_id: p.insurance_expired ? "" : String(p.patient_insurer_id ?? ""), insurance_card_no: p.insurance_expired ? "" : (p.patient_card_no ?? ""), insurance_receipt_no: "" }
      setF(next)
      if (clean) setOrig(snap(next))
      setNotice(p.insurance_expired ? tr("تأمين المريض منتهي الصلاحية — سُجّل نقدياً، اختر الشركة يدوياً إن جدّدها") : "")
      setPatientQuery(""); setPatientHits([]); setMrnInput(p.mrn ?? "")
      loadHistory(pid, 0)
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل المريض"))) }
  }
  const startNew = (pid?: number | null, did?: number | null) => {
    const x = { ...blankForm(), doctor_id: did ? String(did) : "" }
    show(x); setTodayRegs([]); setHistory({ visits: [], lines: [] }); setError(""); setNotice(""); setPatientQuery("")
    if (pid) void pickPatient(pid, x, true)
    else focusPatient()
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
    if (!f.id && date !== todayIso() && !otherDay) { setError(tr("التسجيل الجديد لتاريخ اليوم فقط")); return }
    if (locked) { setError(tr("التسجيل ملغى")); return }
    setBusy(true)
    try {
      const res = await hosPost<{ id: number; created: boolean }>({
        action: "reg_form", id: f.id || null, date, patient_id: p.patient_id, doctor_id: f.doctor_id, insurer_id: f.insurer_id || null,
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
  // رقم الملف + Enter: تطابق تام يختار المريض مباشرة، وإلا تُفتح نافذة البحث بالنص المكتوب
  const findByMrn = async () => {
    const value = mrnInput.trim()
    if (!value) { setSearchOpen(""); return }
    try {
      const res = await hosGet<{ rows: Row[] }>(`view=patients&limit=20&search=${encodeURIComponent(value)}`)
      const exact = res.rows.find((r) => String(r.mrn) === value || String(r.mrn).replace(/^0+/, "") === value.replace(/^0+/, ""))
      if (exact) void pickPatient(exact.id, f)
      else if (res.rows.length === 1) void pickPatient(res.rows[0].id, f)
      else setSearchOpen(value)
    } catch (cause) { setError(errorText(cause, tr("تعذر البحث"))) }
  }
  const clearPatient = () => { set({ patient: null }); setMrnInput(""); setTodayRegs([]); setHistory({ visits: [], lines: [] }); focusPatient() }
  const company = setup.insurers.find((c) => String(c.id) === f.insurer_id)
  const doctors = setup.doctors.filter((d) => d.is_active || String(d.id) === f.doctor_id || String(d.id) === f.referred_to_doctor_id)
  const label = "w-28 shrink-0 max-sm:w-full text-xs font-bold text-slate-600 dark:text-slate-300"
  const ro = "flex h-9 min-w-0 items-center truncate rounded-md border border-dashed bg-slate-50 px-2.5 text-sm dark:bg-slate-900"

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) guard(onClose) }}>
      <DialogContent blockParent className={cn(HOS_MID_DIALOG_CLASS, "w-[min(1180px,calc(100%-1.5rem))] max-w-none")} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => { event.preventDefault(); if (!visitId) focusPatient() }}
        onKeyDown={(e) => {
          // F3 / Ctrl+S = حفظ التسجيل — احتياط حين لا يلتقطه الاختصار العام؛ ملف المريض/البحث فوقه يعالجان مفاتيحهما
          const isSave = (e.key === "F3" && !e.ctrlKey && !e.altKey) || (e.ctrlKey && ["s", "S", "س"].includes(e.key))
          if (isSave) {
            e.preventDefault(); e.stopPropagation()
            if (!e.repeat && !busy && searchOpen === null && !newPatient) { (document.activeElement as HTMLElement | null)?.blur?.(); setTimeout(() => void save(), 0) }
            return
          }
          // F10 = البحث عن ملف مريض (للتسجيل الجديد فقط — مريض التسجيل المحفوظ لا يتغير)
          if (e.key !== "F10" || searchOpen !== null || newPatient) return
          e.preventDefault(); e.stopPropagation()
          if (!f.id) setSearchOpen(patientQuery)
        }}>
        <UniversalToolbar currentRecord={pos || list.length + 1} totalRecords={list.length} isNewRecord={!f.id}
          onFirst={() => goTo(0)} onPrevious={() => goTo(pos > 1 ? pos - 2 : list.length - 1)} onNext={() => goTo(pos > 0 && pos < list.length ? pos : 0)} onLast={() => goTo(list.length - 1)}
          isFirstRecord={pos === 1} isLastRecord={pos === 0 || pos === list.length}
          onNew={() => guard(() => startNew(null, f.doctor_id ? Number(f.doctor_id) : null))} onSave={() => void save()} onDelete={cancelReg} onReport={() => void find()}
          isSaving={busy} canSave={!busy} canDelete={Boolean(f.id) && !locked}
          labels={{ new: tr("جديد"), save: tr("حفظ"), previous: tr("السابق"), next: tr("التالي"), first: tr("الأول"), last: tr("الأخير"), delete: tr("إلغاء التسجيل"), report: tr("استعلام"), exportExcel: tr("تصدير"), print: tr("طباعة"), clone: tr("نسخ") }} />
        <div className="flex items-center gap-2 border-b bg-slate-50 px-4 py-2.5 dark:bg-slate-900">
          <IdCard className="h-5 w-5 text-teal-600" /><DialogTitle className="text-base font-bold">{tr("نموذج التسجيل")}</DialogTitle>
          {f.id ? <Badge value={f.status || ""} labels={VISIT_STATUS} /> : <Badge value={tr("جديد")} tone="bg-slate-100 text-slate-600" />}
          {f.id > 0 && f.invoiced && <Badge value={tr("مفوتر")} tone="bg-emerald-100 text-emerald-800" />}
        </div>
       <div className="flex-1 space-y-2.5 overflow-y-auto bg-slate-50/60 p-3 dark:bg-slate-950" data-enter-tab-root="true">
          <FormErrorMessages error={error} />
          {notice && <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-800">{notice}</p>}
          <section className="space-y-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap"><span className={label}>{tr("رقم التسجيل")}</span>
              <input className={cn(INPUT_CLASS, `w-36 min-w-0 flex-1 text-center font-mono font-bold sm:flex-none`)} dir="ltr" value={findNo} placeholder={f.id ? "" : tr("تلقائي")}
                onChange={(e) => setFindNo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void find() } }} />
              <Button size="icon" variant="outline" className="h-9 w-9" title={tr("استعلام برقم التسجيل")} onClick={() => void find()}><Search className="h-4 w-4" /></Button>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap"><span className={label}>{tr("المريض")}</span>
              <input className={cn(INPUT_CLASS, "w-24 text-center font-mono font-bold sm:w-28")} dir="ltr" disabled={Boolean(f.id)} value={mrnInput} placeholder={tr("رقم الملف")}
                title={tr("اكتب رقم الملف واضغط Enter")} onChange={(e) => setMrnInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); void findByMrn() } }} />
              {p ? (
                <span className={`${ro} flex-1 justify-between border-solid border-teal-200 bg-teal-50 dark:bg-teal-950`}><b>{p.patient_name}</b>
                  {!f.id && <button type="button" className="rounded p-1 text-slate-400 hover:text-rose-600" title={tr("تغيير المريض")} onClick={clearPatient}><X className="h-4 w-4" /></button>}
                </span>
              ) : (
                <div className="relative flex-1">
                  <input ref={patientInputRef} className={INPUT_CLASS} value={patientQuery} onChange={(e) => setPatientQuery(e.target.value)} placeholder={tr("ابحث عن مريض بالاسم أو رقم الملف أو الهاتف")} autoFocus />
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
              <Button size="icon" variant="outline" className="h-9 w-9 shrink-0" disabled={Boolean(f.id)} title={`${tr("البحث عن ملف مريض")} (F10)`} onClick={() => setSearchOpen(patientQuery)}><Search className="h-4 w-4" /></Button>
            </div>
            {todayRegs.length > 0 && !f.id && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800"><Info className="h-4 w-4" />{tr("مسجّل اليوم عند")}:
                {todayRegs.map((t) => <button key={t.id} type="button" className="font-bold underline" onClick={() => guard(() => void openVisit(t.id))}>{t.doctor_name} ({t.visit_no})</button>)}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap"><span className={label}>{tr("الطبيب المسؤول")}</span>
              <DoctorCombo doctors={doctors} value={f.doctor_id} onChange={(id) => set({ doctor_id: id })} />
            </div>
          </section>
          <div className="grid gap-2.5 md:grid-cols-2">
            <fieldset className="min-w-0 space-y-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
              <legend className="rounded-full border border-teal-100 bg-teal-50 px-3 text-xs font-bold text-teal-800">{tr("التأمين")}</legend>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap"><span className={label}>{tr("شركة التأمين")}</span>
                <select className={SELECT_CLASS} value={f.insurer_id} disabled={f.id > 0 && f.has_services}
                  title={f.id > 0 && f.has_services ? tr("لا يمكن تغيير شركة التأمين — على التسجيل خدمات") : undefined} onChange={(e) => set({ insurer_id: e.target.value, ...(e.target.value ? {} : { insurance_card_no: "", insurance_receipt_no: "" }) })}>
                  <option value="">{tr("بدون تأمين — نقدي")}</option>{setup.insurers.filter((c) => c.is_active || String(c.id) === f.insurer_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label={tr("رقم البطاقة")}><input className={INPUT_CLASS} dir="ltr" disabled={!f.insurer_id} value={f.insurance_card_no} onChange={(e) => set({ insurance_card_no: e.target.value })} /></Field>
                <Field label={tr("رقم الوصل")}><input className={INPUT_CLASS} dir="ltr" disabled={!f.insurer_id} value={f.insurance_receipt_no} onChange={(e) => set({ insurance_receipt_no: e.target.value })} /></Field>
              </div>
              {f.id > 0 && f.has_services && <p className="text-xs font-semibold text-amber-700">{tr("لا يمكن تغيير شركة التأمين — على التسجيل خدمات")}</p>}
              {company && <p className="text-xs font-semibold text-teal-700">{tr("تغطية الشركة {0}% — تُطبَّق على فواتير هذا التسجيل", String(Number(p && String(p.patient_insurer_id) === f.insurer_id && p.coverage_percent != null ? p.coverage_percent : company.default_coverage)))}</p>}
            </fieldset>
            <section className="space-y-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap">
                <label className={`${label} flex items-center gap-1.5`}><input type="checkbox" className="h-4 w-4 accent-teal-600" checked={f.transfer} onChange={(e) => set({ transfer: e.target.checked, ...(e.target.checked ? {} : { referred_to_doctor_id: "" }) })} />{tr("يحوّل إلى")}</label>
                <DoctorCombo doctors={doctors.filter((d) => String(d.id) !== f.doctor_id)} disabled={!f.transfer} value={f.referred_to_doctor_id}
                  onChange={(id) => set({ referred_to_doctor_id: id })} placeholder={tr("الطبيب المحوَّل إليه")} />
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap"><span className={label}>{tr("حساب المريض")}</span>
                <span className={`${ro} w-24 justify-center font-mono font-bold`} dir="ltr">{account?.code ?? ""}</span><span className={`${ro} flex-1`}>{account?.name ?? tr("لم يُحدَّد في الإعدادات")}</span>
              </div>
            </section>
          </div>
          <fieldset className="min-w-0 space-y-2 rounded-xl border bg-white p-3 dark:bg-slate-950">
            <legend className="rounded-full border border-teal-100 bg-teal-50 px-3 text-xs font-bold text-teal-800">{tr("الزيارات السابقة")}</legend>
            <div className="flex flex-wrap items-center justify-between gap-2">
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
        <PatientSearchDialog open={searchOpen !== null} initial={searchOpen ?? ""} onClose={() => setSearchOpen(null)}
          onPick={(hit) => { setSearchOpen(null); void pickPatient(hit.id, f) }} onNew={() => setNewPatient(true)} />
        {/* إضافة ملف جديد من نافذة البحث: بعد الحفظ يُختار المريض الجديد في النموذج */}
        <PatientDialog open={newPatient} patientId={null} onClose={() => setNewPatient(false)}
          onSaved={(id) => { setNewPatient(false); setSearchOpen(null); void pickPatient(id, f) }} />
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
export function CheckoutDialog({ open, patient, visits, onlyMine = false, onClose, onDone }: { open: boolean; patient: Row | null; visits: Row[]; onlyMine?: boolean; onClose: () => void; onDone: (paymentId: number | null) => void }) {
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
    hosGet(`view=billing-state&id=${visitId}${onlyMine ? "&mine=1" : ""}`).then(setState).catch((cause) => setError(errorText(cause, tr("تعذر تحميل المستحق"))))
  }, [open, visitId, onlyMine])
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
        reference, discount: dv > 0 ? dv : null, discount_percent: pct, discount_reason: reason, method: "cash", only_mine: onlyMine })
      if (cashAccount) localStorage.setItem(CASH_KEY, cashAccount)
      onDone(res.payment_id ?? null)
    } catch (cause) { setError(errorText(cause, tr("تعذر الفوترة والقبض"))) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent className="max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto rounded-2xl" dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 font-bold"><Wallet className="h-5 w-5 text-teal-600" />{tr("القبض")} — {patient?.full_name}</DialogTitle>
        {onlyMine && <p className="rounded-lg bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 dark:bg-sky-950/40 dark:text-sky-200">{tr("تُفوتر وتُقبض الخدمات التي أدخلتها أنت فقط")}</p>}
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
  const [filters, setFilters] = useState({ from: date, to: date, search: "", user: "", doctor: "", status: "active" })
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { if (open) setFilters((f) => ({ ...f, from: date, to: date })) }, [open, date])
  const load = useCallback(async () => {
    if (!filters.from || !filters.to) return
    setLoading(true); setError("")
    try { setRows((await hosGet<{ rows: Row[] }>(`view=payments&from=${filters.from}&to=${filters.to}`)).rows) }
    catch (cause) { setRows([]); setError(errorText(cause, tr("تعذر تحميل المقبوضات"))) } finally { setLoading(false) }
  }, [filters.from, filters.to])
  useEffect(() => { if (open) void load() }, [open, load])
  const { setup } = useHosSetup()
  const [users, setUsers] = useState<Row[]>([])
  useEffect(() => { if (open && !users.length) hosGet<{ rows: Row[] }>("view=payment-users").then((r) => setUsers(r.rows)).catch(() => setUsers([])) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const doctors = setup.doctors
  const shown = rows.filter((r) => {
    const cancelled = Number(r.receipt_status) === 3
    if (filters.status === "active" && cancelled) return false
    if (filters.status === "cancelled" && !cancelled) return false
    if (filters.user && String(r.insert_user ?? "") !== filters.user) return false
    if (filters.doctor && String(r.doctor_id ?? "") !== filters.doctor) return false
    return matches(`${r.patient_name} ${r.mrn} ${r.receipt_code} ${r.visit_no ?? ""}`, filters.search)
  })
  const active = shown.filter((r) => Number(r.receipt_status) !== 3)
  const totalActive = active.reduce((s, r) => s + Number(r.amount), 0)
  const cancelledTotal = shown.filter((r) => Number(r.receipt_status) === 3).reduce((s, r) => s + Number(r.amount), 0)
  const set = (patch: Partial<typeof filters>) => setFilters((f) => ({ ...f, ...patch }))
  const preset = (days: number) => set({ from: shiftDay(todayIso(), -days), to: todayIso() })
  const chip = "rounded-full border px-2.5 py-1 text-xs font-semibold hover:border-teal-400 hover:text-teal-700 dark:hover:text-teal-300"
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) onClose() }}>
      <DialogContent blockParent className={cn(HOS_MID_DIALOG_CLASS, "w-[min(1100px,calc(100%-1.5rem))] max-w-none")} dir={appDir()} onInteractOutside={(e) => e.preventDefault()}>
        <div className="flex items-center gap-3 border-b bg-gradient-to-l from-teal-50 to-white px-4 py-3 dark:from-teal-950/40 dark:to-slate-950">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600 text-white shadow-sm"><ClipboardList className="h-5 w-5" /></span>
          <DialogTitle className="text-base font-bold">{tr("كشف المقبوضات")}</DialogTitle>
          <span className="grow" />
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div className="grid gap-2 rounded-xl border bg-slate-50/70 p-3 sm:grid-cols-2 lg:grid-cols-6 dark:bg-slate-900/50">
            <Field label={tr("من")}><input className={INPUT_CLASS} type="date" dir="ltr" value={filters.from} onChange={(e) => set({ from: e.target.value })} /></Field>
            <Field label={tr("إلى")}><input className={INPUT_CLASS} type="date" dir="ltr" value={filters.to} onChange={(e) => set({ to: e.target.value })} /></Field>
            <Field label={tr("المستخدم")}><select className={SELECT_CLASS} value={filters.user} onChange={(e) => set({ user: e.target.value })}><option value="">{tr("الكل")}</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
            <Field label={tr("الطبيب")}><select className={SELECT_CLASS} value={filters.doctor} onChange={(e) => set({ doctor: e.target.value })}><option value="">{tr("الكل")}</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
            <Field label={tr("الحالة")}><select className={SELECT_CLASS} value={filters.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="active">{tr("فعّال")}</option><option value="cancelled">{tr("ملغى")}</option><option value="all">{tr("الكل")}</option></select></Field>
            <Field label={tr("بحث")}><div className="relative"><Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className={cn(INPUT_CLASS, "ps-8")} value={filters.search} onChange={(e) => set({ search: e.target.value })} placeholder={tr("المريض، الملف، رقم السند")} /></div></Field>
            <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2 lg:col-span-6">
              <button type="button" className={chip} onClick={() => preset(0)}>{tr("اليوم")}</button>
              <button type="button" className={chip} onClick={() => set({ from: shiftDay(todayIso(), -1), to: shiftDay(todayIso(), -1) })}>{tr("أمس")}</button>
              <button type="button" className={chip} onClick={() => preset(6)}>{tr("آخر 7 أيام")}</button>
              <button type="button" className={chip} onClick={() => preset(29)}>{tr("آخر 30 يوماً")}</button>
              <span className="grow" />
              <Button size="sm" variant="outline" disabled={loading} data-report-apply onClick={() => void load()}>{loading ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : <Search className="me-1.5 h-4 w-4" />}{tr("عرض")}</Button>
            </div>
          </div>
          <FormErrorMessages error={error} />
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl border bg-white p-3 dark:bg-slate-950"><div className="text-xs text-slate-500">{tr("عدد السندات")}</div><div className="text-xl font-bold tabular-nums">{shown.length}</div></div>
            <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 dark:border-teal-900 dark:bg-teal-950/40"><div className="text-xs text-teal-700 dark:text-teal-300">{tr("مجموع المقبوض")}</div><div className="text-xl font-bold tabular-nums text-teal-800 dark:text-teal-200" dir="ltr">{money(totalActive)}</div></div>
            <div className="rounded-xl border bg-white p-3 dark:bg-slate-950"><div className="text-xs text-slate-500">{tr("الملغى")}</div><div className="text-xl font-bold tabular-nums text-rose-600" dir="ltr">{money(cancelledTotal)}</div></div>
          </div>
          <ReportGrid rows={shown} exportFileName={tr("كشف المقبوضات")} height={380} emptyText={tr("لا مقبوضات بهذه الفلاتر")} onRowDoubleClick={(r) => void printHospitalReceipt(r.id)}
            rowClassName={(r: Row) => (Number(r.receipt_status) === 3 ? "text-slate-400 line-through" : "")}
            columns={[{ key: "receipt_code", label: tr("رقم السند"), width: 120 },
              { key: "created_at", label: tr("التاريخ والوقت"), width: 140, value: (r) => fmtDateTime(r.created_at) },
              { key: "patient_name", label: tr("المريض"), width: "*", minWidth: 160 }, { key: "mrn", label: tr("الملف"), width: 90 },
              { key: "visit_no", label: tr("التسجيل"), width: 100 }, { key: "doctor_name", label: tr("الطبيب"), width: 130 },
              { key: "amount", label: tr("المبلغ"), width: 100, type: "number", total: true }, { key: "user_name", label: tr("المستخدم"), width: 120 },
              { key: "receipt_status", label: tr("الحالة"), width: 80, value: (r) => (Number(r.receipt_status) === 3 ? tr("ملغى") : tr("فعّال")) }]} />
          <p className="text-xs text-slate-500">{tr("نقرتان على السند لإعادة طباعته")}</p>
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
  const [q, setQ] = useState({ svc: "", pat: "" })
  const [ptab, setPtab] = useState<"today" | "all" | "log">("today")
  const searchAll = ptab === "all"
  const [found, setFound] = useState<Row[]>([])
  const [dialog, setDialog] = useState<null | "edit" | "reg" | "pay" | "receipts">(null)
  const [regId, setRegId] = useState<number | null>(null)
  // «إظهار الخدمات غير المقبوضة» و«خدماتي فقط» (الافتراضي مفعّلان) — القبض يتبع «خدماتي فقط»
  const [onlyUnpaid, setOnlyUnpaid] = useState(true)
  const [onlyMine, setOnlyMine] = useState(true)
  const [meId, setMeId] = useState<string | null>(null)
  // otherDay: صلاحية «التسجيل والإضافة في يوم سابق أو لاحق»
  const [otherDay, setOtherDay] = useState(false)
  useEffect(() => { hosGet<{ user_id: string; other_day?: boolean }>("view=me").then((r) => { setMeId(String(r.user_id || "")); setOtherDay(Boolean(r.other_day)) }).catch(() => setMeId(null)) }, [])
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirm, setConfirm] = useState<null | { message: string; run: () => void }>(null)

  const [dayCash, setDayCash] = useState(0)
  const loadDay = useCallback(() => {
    hosGet<{ rows: Row[] }>(`view=payments&from=${date}&to=${date}`).then((r) => setDayCash(r.rows.filter((x) => Number(x.receipt_status) !== 3).reduce((s, x) => s + Number(x.amount), 0))).catch(() => setDayCash(0))
    return hosGet<{ patients: Row[]; lines: Row[] }>(`view=reg-day&date=${date}`).then(setDay).catch((cause) => setError(errorText(cause, tr("تعذر تحميل اليوم"))))
  }, [date])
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

  const cats = setup.service_categories.filter((c) => c.is_active)
  const services = useMemo(() => setup.services.filter((s) => s.is_active && (q.svc.trim() || !cat || Number(s.category_id) === cat) && matches(`${s.name} ${s.code ?? ""}`, q.svc)), [setup.services, cat, q.svc])
  const patients = searchAll ? found : day.patients.filter((p) => matches(`${p.full_name} ${p.mrn} ${p.phone ?? ""}`, q.pat))
  const doctors = setup.doctors.filter((d) => d.is_active || d.id === doctor)
  const logLines = day.lines.filter((l) => matches(`${l.patient_name} ${l.service}`, q.pat)).slice(0, 300)
  const patient = pd.patient
  const visitCov = (visitId: number) => Number(pd.visits.find((v) => v.id === visitId)?.coverage ?? patient?.coverage ?? 0)
  const anyCov = pd.visits.some((v) => Number(v.coverage) > 0)
  const share = (l: Row) => Number(l.quantity) * Number(l.price) * (1 - visitCov(l.visit_id) / 100)
  const mineLines = pd.lines.filter((l) => !onlyMine || !meId || String(l.insert_user ?? "") === meId)
  const lines = mineLines.filter((l) => !onlyUnpaid || !l.billed)
  const total = lines.reduce((s, l) => s + Number(l.quantity) * Number(l.price), 0)
  const totalShare = lines.reduce((s, l) => s + share(l), 0)
  const visitsForPay = pd.visits.map((v) => ({ ...v, unbilled: mineLines.filter((l) => l.visit_id === v.id && !l.billed).reduce((s, l) => s + Number(l.quantity) * Number(l.price), 0) }))

  const needToday = () => { if (!isToday && !otherDay) { setError(tr("الإضافة والقبض لتاريخ اليوم فقط — عُد إلى اليوم")); return false } return true }
  const addService = async (serviceId: number | null = svc) => {
    if (!patientId) { setError(tr("اختر المريض")); return }
    if (!doctor) { setError(tr("اختر الطبيب")); return }
    if (!serviceId) { setError(tr("اختر الخدمة")); return }
    if (!needToday()) return
    try {
      const res = await hosPost<Row>({ action: "reg_line", date, patient_id: patientId, doctor_id: doctor, service_id: serviceId, quantity: Number(qty) || 1 })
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
  const [regFresh, setRegFresh] = useState(false)
  const openReg = (id: number | null, fresh = false) => { if (!id && !needToday()) return; setRegId(id); setRegFresh(fresh); setDialog("reg") }

  // نقرتان على مريض: يفتح نموذج تسجيله لهذا اليوم للتعديل (تسجيل الطبيب المختار إن وُجد، وإلا آخر تسجيل)؛ بلا تسجيل ⇐ تسجيل جديد
  const openPatientReg = async (pid: number) => {
    setPatientId(pid)
    try {
      const res = await hosGet<{ visits: Row[] }>(`view=patient-day&id=${pid}&date=${date}`)
      const pick = (pid === patientId && doctor ? res.visits.find((v) => v.doctor_id === doctor) : null) ?? res.visits[res.visits.length - 1]
      if (pick) { setDoctor(pick.doctor_id); openReg(pick.id) } else { setDoctor(null); openReg(null) }
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل المريض"))) }
  }
  const tabBtn = (key: typeof ptab, label: string, count?: number) => (
    <button key={key} type="button" onClick={() => { setPtab(key); setQ({ ...q, pat: "" }) }}
      className={cn("flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold transition", ptab === key ? "bg-white text-teal-700 shadow-sm dark:bg-slate-800 dark:text-teal-300" : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200")}>
      {label}{count != null && <span className={cn("rounded-full px-1.5 text-[10px] tabular-nums", ptab === key ? "bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-100" : "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300")}>{count}</span>}
    </button>
  )
  const panel = "flex h-[45vh] min-h-[260px] min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)] lg:h-auto lg:min-h-0 dark:border-slate-800 dark:bg-slate-950"
  const panelHead = (icon: ReactNode, title: string, extra?: ReactNode) => (
    <div className="flex items-center gap-2 px-3.5 pb-2 pt-3"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-600 dark:bg-teal-950 dark:text-teal-300">{icon}</span>
      <b className="text-[13px]">{title}</b><span className="grow" />{extra}</div>
  )
  const searchBox = (value: string, onChange: (v: string) => void, placeholder: string) => (
    <div className="relative px-3 pb-2">
      <Search className="pointer-events-none absolute start-5 top-1/2 h-4 w-4 -translate-y-[60%] text-slate-400" />
      <input className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 ps-8 text-sm outline-none transition focus:border-teal-500 focus:bg-white focus:ring-2 focus:ring-teal-500/15 dark:border-slate-800 dark:bg-slate-900" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  )
  // طباعة كشف اليوم في نافذة مستقلة (window.print للشاشة كلها يطبع صفحة فارغة)
  const printDay = () => {
    const pRows = day.patients.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.full_name)}</td><td>${esc(p.mrn)}</td><td>${esc(p.phone || "")}</td><td>${Number(p.visits) || 0}</td><td>${money(p.due)}</td></tr>`).join("")
    const lRows = day.lines.map((l) => `<tr><td>${esc(fmtDateTime(l.created_at))}</td><td>${esc(l.patient_name)}</td><td>${esc(l.doctor_name || "")}</td><td>${esc(l.service)}</td><td>${Number(l.quantity)}</td><td>${money(l.price)}</td><td>${money(Number(l.quantity) * Number(l.price))}</td><td>${l.billed ? esc(tr("مفوتر")) : ""}</td></tr>`).join("")
    printHtml(tr("التسجيل والاستقبال"), `
      <h1>${esc(tr("التسجيل والاستقبال"))} — ${esc(fmtDate(date))}</h1>
      <div class="meta"><span>${esc(tr("مرضى اليوم"))}: <b>${day.patients.length}</b></span><span>${esc(tr("حركات اليوم"))}: <b>${day.lines.length}</b></span>
        <span>${esc(tr("المقبوض"))}: <b>${money(dayCash)}</b></span><span>${esc(tr("مستحق"))}: <b>${money(dueTotal)}</b></span></div>
      ${pRows ? `<table><thead><tr><th>#</th><th>${esc(tr("المريض"))}</th><th>${esc(tr("رقم الملف"))}</th><th>${esc(tr("الهاتف"))}</th><th>${esc(tr("التسجيلات"))}</th><th>${esc(tr("مستحق"))}</th></tr></thead><tbody>${pRows}</tbody></table>` : `<p class="muted">${esc(tr("لا مرضى مسجلين في هذا اليوم"))}</p>`}
      ${lRows ? `<table><thead><tr><th>${esc(tr("الوقت"))}</th><th>${esc(tr("المريض"))}</th><th>${esc(tr("الطبيب"))}</th><th>${esc(tr("البند"))}</th><th>${esc(tr("الكمية"))}</th><th>${esc(tr("السعر"))}</th><th>${esc(tr("المبلغ"))}</th><th></th></tr></thead><tbody>${lRows}</tbody></table>` : ""}`)
  }
  const unbilled = mineLines.filter((l) => !l.billed)
  const insured = anyCov || Number(patient?.coverage) > 0
  const dueTotal = day.patients.reduce((s, p) => s + Number(p.due || 0), 0)
  const stat = (label: string, value: ReactNode, tone = "") => (
    <div className="min-w-[7.5rem] rounded-xl bg-white/12 px-3 py-1.5 ring-1 ring-white/15 backdrop-blur"><div className="text-[11px] text-teal-50/80">{label}</div><div className={cn("text-lg font-bold tabular-nums text-white", tone)} dir="ltr">{value}</div></div>
  )

  return (
    <div dir={appDir()} className="flex h-full min-h-[calc(100dvh-5rem)] flex-col gap-3 bg-slate-50/60 p-2 md:p-3 dark:bg-transparent">
      {/* الرأس: العنوان والتاريخ والمؤشرات والإجراءات */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-l from-teal-600 via-teal-700 to-emerald-800 p-3 text-white shadow-lg shadow-teal-900/10 md:p-4">
        <div className="pointer-events-none absolute -top-16 end-10 h-40 w-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex flex-wrap items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25"><IdCard className="h-6 w-6" /></span>
          <div><h1 className="text-lg font-bold leading-tight">{tr("التسجيل والاستقبال")}</h1><p className="text-xs text-teal-50/80">{fmtDate(date)}{!isToday && <span className="ms-2 rounded-full bg-amber-400/90 px-2 text-[11px] font-bold text-amber-950">{date < todayIso() ? tr("يوم سابق") : tr("يوم لاحق")}</span>}</p></div>
          <span className="grow" />
          <div className="flex items-center gap-1 rounded-xl bg-white/12 p-1 ring-1 ring-white/20">
            <button type="button" className="rounded-lg p-1.5 hover:bg-white/15" title={tr("اليوم السابق")} onClick={() => setDate(shiftDay(date, -1))}><ChevronRight className="h-4 w-4 ltr:rotate-180" /></button>
            <span className="flex items-center gap-1.5 rounded-lg bg-white px-2 py-1 text-sm font-bold text-slate-800"><CalendarDays className="h-4 w-4 text-teal-600" />
              <input type="date" className="bg-transparent outline-none" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></span>
            <button type="button" className="rounded-lg p-1.5 hover:bg-white/15" title={tr("اليوم التالي")} onClick={() => setDate(shiftDay(date, 1))}><ChevronLeft className="h-4 w-4 ltr:rotate-180" /></button>
            {!isToday && <button type="button" className="rounded-lg bg-amber-400 px-3 py-1 text-sm font-bold text-amber-950" onClick={() => setDate(todayIso())}>{tr("اليوم")}</button>}
          </div>
        </div>
        <div className="relative mt-3 flex flex-wrap items-end gap-2">
          {stat(tr("مرضى اليوم"), day.patients.length)}
          {stat(tr("حركات اليوم"), day.lines.length)}
          {stat(tr("المقبوض"), money(dayCash))}
          {stat(tr("مستحق"), money(dueTotal), dueTotal > 0 ? "text-amber-200" : "")}
          <span className="grow" />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => openReg(null, true)} className="flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-bold text-teal-800 shadow-sm transition hover:bg-teal-50"><UserPlus className="h-4 w-4" />{tr("تسجيل مريض جديد")}</button>
            <button type="button" onClick={() => { if (!patientId) { setError(tr("اختر المريض")); return } if (needToday()) setDialog("pay") }} className="flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-sm font-bold text-amber-950 shadow-sm transition hover:bg-amber-300"><Wallet className="h-4 w-4" />{tr("القبض")}</button>
            <button type="button" onClick={() => setDialog("receipts")} className="flex items-center gap-2 rounded-xl bg-white/12 px-3 py-2 text-sm font-semibold ring-1 ring-white/25 transition hover:bg-white/20"><ClipboardList className="h-4 w-4" />{tr("كشف المقبوضات")}</button>
            <button type="button" onClick={printDay} title={tr("طباعة")} className="flex items-center rounded-xl bg-white/12 px-3 py-2 ring-1 ring-white/25 transition hover:bg-white/20"><Printer className="h-4 w-4" /></button>
          </div>
        </div>
      </div>
      <FormErrorMessages error={error} />
      {notice && <p className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"><CheckCircle2 className="h-4 w-4" />{notice}</p>}

      <div className="grid min-h-0 flex-1 gap-3 lg:h-[calc(100dvh-15rem)] lg:grid-cols-[300px_minmax(0,1fr)_310px]">
        {/* المرضى: مرضى اليوم / كل الملفات / سجل اليوم */}
        <section className={panel}>
          {panelHead(<Users className="h-4 w-4" />, tr("المرضى"))}
          <div className="mx-3 mb-2 flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
            {tabBtn("today", tr("مرضى اليوم"), day.patients.length)}{tabBtn("all", tr("كل الملفات"))}{tabBtn("log", tr("سجل اليوم"), day.lines.length)}
          </div>
          {searchBox(q.pat, (v) => setQ({ ...q, pat: v }), ptab === "all" ? tr("الاسم، رقم الملف، الهاتف أو الهوية") : tr("بحث"))}
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
            {ptab === "log" ? (<>
              {!logLines.length && <Empty icon={<ListChecks className="h-6 w-6" />} text={tr("لا حركات في هذا اليوم")} />}
              {logLines.map((l, i) => (
                <Item key={`${l.kind}-${l.line_id}-${i}`} on={patientId === l.patient_id} onClick={() => { setPatientId(l.patient_id); setDoctor(null) }}>
                  <span className="min-w-0 grow"><b className="block truncate font-semibold">{l.patient_name}</b><span className="block truncate text-[11px] text-slate-500">{l.service}</span></span>
                  <span className="text-xs font-semibold tabular-nums">{money(Number(l.quantity) * Number(l.price))}</span>
                </Item>
              ))}
            </>) : (<>
              {searchAll && q.pat.trim().length < 2 && <Empty icon={<Search className="h-6 w-6" />} text={tr("اكتب حرفين على الأقل للبحث في كل الملفات")} />}
              {!searchAll && !patients.length && <Empty icon={<Users className="h-6 w-6" />} text={q.pat ? tr("لا نتائج — جرّب «كل الملفات»") : tr("لا مرضى مسجلين في هذا اليوم")} />}
              {patients.map((p) => (
                <Item key={p.id} on={patientId === p.id} onClick={() => { setPatientId(p.id); setDoctor(null) }} onDoubleClick={() => void openPatientReg(p.id)} title={tr("نقرتان لفتح نموذج التسجيل")}>
                  <Avatar name={p.full_name} size="sm" />
                  <span className="min-w-0 grow"><b className="block truncate font-semibold">{p.full_name}</b><span className="block truncate text-[11px] text-slate-500" dir="auto">{p.mrn}{p.phone ? ` · ${p.phone}` : ""}</span></span>
                  {Number(p.due) > 0 && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold tabular-nums text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:ring-rose-900">{money(p.due)}</span>}
                </Item>
              ))}
            </>)}
          </div>
        </section>

        {/* المريض المختار */}
        <section className="flex min-w-0 flex-col gap-3 lg:min-h-0">
          {!patient ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-950">
              <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-50 to-emerald-100 text-teal-600 dark:from-teal-950 dark:to-emerald-950"><IdCard className="h-8 w-8" /></span>
              <b className="text-base">{tr("اختر مريضاً من القائمة أو ابحث في كل الملفات")}</b>
              <span className="text-sm text-slate-500">{tr("ثم اختر الطبيب والخدمة وأضفها")}</span>
              <Button className="mt-1 bg-teal-600 hover:bg-teal-700" onClick={() => openReg(null, true)}><UserPlus className="me-1.5 h-4 w-4" />{tr("تسجيل مريض جديد")}</Button>
            </div>
          ) : <>
            <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)] dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center gap-3 p-3.5">
                <Avatar name={patient.full_name} size="lg" />
                <div className="min-w-0 grow">
                  <div className="truncate text-lg font-bold">{patient.full_name}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    <Chip>{tr("ملف")} <b dir="ltr">{patient.mrn}</b></Chip>
                    <Chip>{genderName(patient.gender)} {patient.age ?? ""}</Chip>
                    {patient.phone && <Chip><bdi dir="ltr">{patient.phone}</bdi></Chip>}
                    <Chip tone={patient.insurer_name ? "sky" : "slate"}>{patient.insurer_name ? `${patient.insurer_name} · ${Number(patient.coverage)}%` : tr("نقدي")}</Chip>
                  </div>
                </div>
                <Button size="icon" variant="ghost" className="rounded-xl" title={tr("تعديل الملف")} onClick={() => setDialog("edit")}><Pencil className="h-4 w-4" /></Button>
              </div>
              {patient.allergies && <div className="flex items-center gap-2 border-t border-rose-100 bg-rose-50 px-3.5 py-1.5 text-xs font-bold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40"><AlertTriangle className="h-3.5 w-3.5" />{tr("حساسية")}: {patient.allergies}</div>}
              <div className="flex flex-wrap items-center gap-2 border-t bg-slate-50/70 px-3.5 py-2.5 dark:bg-slate-900/60">
                <span className="text-xs font-bold text-slate-500">{tr("الطبيب")}</span>
                <DoctorCombo className="max-w-xs" doctors={doctors} value={doctor ? String(doctor) : ""} onChange={(id) => setDoctor(id ? Number(id) : null)} />
                <Button size="sm" variant="outline" className="h-9 rounded-xl" onClick={() => openReg(null)}><IdCard className="me-1.5 h-4 w-4" />{tr("تسجيل عند الطبيب")}</Button>
                {pd.visits.map((v) => (
                  <button key={v.id} type="button" title={tr("نقرتان لفتح نموذج التسجيل")} onClick={() => setDoctor(v.doctor_id)} onDoubleClick={() => openReg(v.id)}
                    className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition", doctor === v.doctor_id ? "border-teal-500 bg-teal-50 text-teal-800 ring-2 ring-teal-500/15 dark:bg-teal-950 dark:text-teal-200" : "bg-white hover:border-teal-300 dark:bg-slate-950")}>
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-gradient-to-br from-teal-600 to-emerald-700 px-1 text-[11px] text-white">{v.queue_no ?? "—"}</span>{v.doctor_name}
                    {v.is_followup && <Badge value={tr("مراجعة")} tone="bg-violet-100 text-violet-700" />}
                    {v.insurance_set && <Badge value={v.insurer_name || tr("نقدي")} tone="bg-sky-100 text-sky-800" />}
                    {Number(v.due) > 0 && <Badge value={money(v.due)} tone="bg-rose-100 text-rose-700" />}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex max-h-[60vh] min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)] lg:max-h-none dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center gap-2 border-b px-3.5 py-2">
                <ListChecks className="h-4 w-4 text-teal-600" /><b className="text-[13px]">{tr("بنود المريض")}</b>
                <span className="rounded-full bg-slate-100 px-2 text-[11px] font-bold tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{lines.length}</span>
                <span className="grow" />
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-900">
                  <input type="checkbox" className="accent-teal-600" checked={onlyUnpaid} onChange={(e) => setOnlyUnpaid(e.target.checked)} />{tr("إظهار الخدمات غير المقبوضة")}</label>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-900" title={tr("القبض يشمل الخدمات التي أدخلتها أنت فقط")}>
                  <input type="checkbox" className="accent-teal-600" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />{tr("خدماتي فقط")}</label>
                {line && !line.billed && <Button size="sm" variant="ghost" className="h-8 rounded-lg text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40" onClick={cancelLine}><MinusCircle className="me-1.5 h-4 w-4" />{tr("إلغاء البند")}</Button>}
              </div>
              <div className="min-h-0 flex-1 p-2">
                <MiniTable rows={lines} rowKey={(l) => `${l.kind}-${l.line_id}`} selectedKey={line ? `${line.kind}-${line.line_id}` : null} onSelect={setLine} maxHeight="100%"
                  empty={pd.visits.length ? (onlyUnpaid || onlyMine ? tr("لا بنود غير مقبوضة أدخلتها — ألغِ تحديد الخيارات لعرض الكل") : tr("لا بنود")) : tr("لا تسجيلات للمريض في هذا اليوم — اختر الطبيب ثم «تسجيل عند الطبيب» أو أضف خدمة")}
                  rowClass={(l) => (l.billed ? "text-slate-500" : "")}
                  columns={[
                    { label: tr("الخدمة"), className: "w-full", footer: tr("المجموع"), render: (l) => <span className="flex items-center gap-2">
                      <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-bold", l.billed ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : KIND_TONE[l.kind] || "bg-slate-100 text-slate-600")}>{l.billed ? "✓ " : ""}{tr(KIND_TAG[l.kind])}</span>{l.service}</span> },
                    { label: tr("الكمية"), className: "text-end tabular-nums", render: (l) => Number(l.quantity) },
                    { label: tr("السعر"), className: "text-end tabular-nums", render: (l) => money(l.price) },
                    ...(insured ? [{ label: tr("التأمين"), className: "text-end", render: (l: Row) => `${visitCov(l.visit_id)}%` }] : []),
                    { label: insured ? tr("على المريض") : tr("المبلغ"), className: "text-end tabular-nums", render: (l) => <b>{money(share(l))}</b>, footer: <b>{money(insured ? totalShare : total)}</b> },
                    { label: tr("الطبيب"), render: (l) => l.doctor_name },
                    { label: tr("المستخدم"), render: (l) => <span className="text-xs text-slate-500">{l.user_name}</span> },
                  ]} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/80 bg-white p-2 shadow-[0_1px_3px_rgba(15,23,42,0.06)] dark:border-slate-800 dark:bg-slate-950">
              <div className="rounded-xl bg-slate-50 px-3 py-1.5 dark:bg-slate-900"><div className="text-[11px] text-slate-500">{tr("البنود")}</div><b className="tabular-nums">{lines.length}</b></div>
              <div className="rounded-xl bg-slate-50 px-3 py-1.5 dark:bg-slate-900"><div className="text-[11px] text-slate-500">{tr("غير مفوتر")}</div><b className="tabular-nums" dir="ltr">{money(unbilled.reduce((sum, l) => sum + share(l), 0))}</b></div>
              {pd.visits.some((v) => Number(v.due) > 0) && <div className="rounded-xl bg-rose-50 px-3 py-1.5 dark:bg-rose-950/40"><div className="text-[11px] text-rose-600">{tr("مستحق")}</div><b className="tabular-nums text-rose-700" dir="ltr">{money(pd.visits.reduce((sum, v) => sum + Number(v.due || 0), 0))}</b></div>}
              <span className="grow" />
              <Button className="h-11 rounded-xl bg-gradient-to-l from-teal-600 to-emerald-700 px-6 text-base shadow-md shadow-teal-900/10 hover:from-teal-700 hover:to-emerald-800" onClick={() => { if (needToday()) setDialog("pay") }}><Wallet className="me-2 h-5 w-5" />{tr("القبض")}</Button>
            </div>
          </>}
        </section>

        {/* الخدمات */}
        <section className={panel}>
          {panelHead(<Tags className="h-4 w-4" />, tr("الخدمات"), <span className="text-[11px] text-slate-400">{tr("نقرتان للإضافة")}</span>)}
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto px-3 pb-2">
            {[{ id: null as number | null, name: tr("الكل") }, ...cats.map((c) => ({ id: Number(c.id) as number | null, name: c.name }))].map((c) => (
              <button key={c.id ?? "all"} type="button" onClick={() => { setCat(c.id); setSvc(null) }}
                className={cn("rounded-full border px-3 py-1 text-xs font-semibold transition", cat === c.id ? "border-teal-600 bg-teal-600 text-white shadow-sm" : "border-slate-200 bg-white text-slate-600 hover:border-teal-400 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300")}>{c.name}</button>
            ))}
          </div>
          {searchBox(q.svc, (v) => setQ({ ...q, svc: v }), tr("ابحث عن خدمة بالاسم أو الرمز"))}
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
            {!services.length && <Empty icon={<Tags className="h-6 w-6" />} text={tr("لا خدمات")} />}
            {services.map((s) => <Item key={s.id} on={svc === s.id} title={tr("نقرتان للإضافة")} onClick={() => setSvc(s.id)} onDoubleClick={() => { setSvc(s.id); void addService(s.id) }}>
              <b className="min-w-0 grow truncate font-semibold">{s.name}</b>
              <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-200">{money(s.price)}</span></Item>)}
          </div>
          <div className="flex items-center gap-2 border-t bg-slate-50/80 p-2.5 dark:bg-slate-900">
            <div className="flex items-center rounded-xl border bg-white dark:bg-slate-950">
              <button type="button" className="px-2.5 py-1.5 text-lg leading-none text-slate-500 hover:text-teal-700" onClick={() => setQty(String(Math.max(1, (Number(qty) || 1) - 1)))} aria-label={tr("إنقاص")}>−</button>
              <input className="h-8 w-10 bg-transparent text-center text-sm font-bold tabular-nums outline-none" type="number" dir="ltr" min={1} value={qty} onChange={(e) => setQty(e.target.value)} aria-label={tr("الكمية")} />
              <button type="button" className="px-2.5 py-1.5 text-lg leading-none text-slate-500 hover:text-teal-700" onClick={() => setQty(String((Number(qty) || 0) + 1))} aria-label={tr("زيادة")}>+</button>
            </div>
            <Button className="h-10 grow rounded-xl bg-teal-600 hover:bg-teal-700" onClick={() => void addService()}><PlusCircle className="me-1.5 h-4 w-4" />{tr("إضافة الخدمة")}</Button>
          </div>
        </section>
      </div>

      <PatientDialog open={dialog === "edit"} patientId={patientId} onClose={() => setDialog(null)}
        onSaved={(id) => { setDialog(null); setPatientId(id); refresh() }} />
      <RegistrationForm open={dialog === "reg"} visitId={regId} patientId={regFresh ? null : patientId} doctorId={regFresh ? null : doctor} date={date} otherDay={otherDay} onClose={() => setDialog(null)}
        onSaved={(vid, pid) => { setRegId(vid); setPatientId(pid); refresh() }} />
      <CheckoutDialog open={dialog === "pay"} patient={patient} visits={visitsForPay} onlyMine={onlyMine && !!meId} onClose={() => setDialog(null)}
        onDone={(paymentId) => { setDialog(null); ok(tr("تمت الفوترة والقبض")); refresh(); if (paymentId) void printHospitalReceipt(paymentId) }} />
      <ReceiptsDialog open={dialog === "receipts"} date={date} onClose={() => setDialog(null)} />
      <ConfirmDialogYesNo useAppDialog visible={Boolean(confirm)} message={confirm?.message || ""}
        onConfirm={() => { const run = confirm?.run; setConfirm(null); run?.() }} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
    </div>
  )
}
