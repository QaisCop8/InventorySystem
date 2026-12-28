"use client"

import { tr } from "@/lib/i18n"
import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { CheckCircle2, X, XCircle } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { amountFractionOptions } from "@/lib/decimals"
import { notifyDefinitionsChanged, onDefinitionsChanged } from "@/lib/definitions-changed"
import { onProductsChanged } from "@/lib/products-changed"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"

// أدوات مشتركة لشاشات نظام ادارة محطات الوقود (components/fuel)

/**
 * سؤال التغييرات غير المحفوظة (كبقية الشاشات): نعم = حفظ ثم متابعة، لا = متابعة دون حفظ، رجوع = البقاء.
 * useAppDialog لأن الشاشات داخل نافذة Radix (نسخة PrimeReact تُرسم خلفها وتجمّد النظام).
 */
export function UnsavedChangesConfirm({ pending, setPending, save, saving = false }: {
  pending: null | (() => void)
  setPending: (value: null | (() => void)) => void
  save: () => Promise<boolean>
  saving?: boolean
}) {
  return (
    <ConfirmDialogYesNo
      useAppDialog
      showBack
      busy={saving}
      title={tr("حفظ التغييرات")}
      visible={pending !== null}
      message={tr("تم تعديل البيانات، هل تريد الحفظ؟")}
      onConfirm={() => { const action = pending; setPending(null); void save().then((ok) => { if (ok) action?.() }) }}
      onCancel={() => { const action = pending; setPending(null); action?.() }}
      onBack={() => setPending(null)}
      onDismiss={() => setPending(null)}
    />
  )
}

export type Option = { id: number; code?: string; name: string; [key: string]: any }
export type FuelMeta = {
  branches: Option[]; warehouses: Option[]; books: Option[]; salesmen: Option[]; products: Option[]
  stations: Option[]; counters: Option[]; costCenters: Option[]; stationItems: Option[]
}
const EMPTY_META: FuelMeta = { branches: [], warehouses: [], books: [], salesmen: [], products: [], stations: [], counters: [], costCenters: [], stationItems: [] }

export const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)
export const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", amountFractionOptions())
export const qty = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
export const todayIso = () => {
  const date = new Date(), pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
export const optionLabel = (option: Option) => (option.code ? `${option.code} - ${option.name}` : option.name)
export const SALE_TYPES = [
  { value: 1, label: "ذمم", tone: "bg-slate-100 text-slate-800 dark:bg-slate-800/50 dark:text-slate-200" },
  { value: 2, label: "نقدي", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200" },
  { value: 3, label: "فحص عداد", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200" },
] as const
export const saleTypeOf = (value: unknown) => SALE_TYPES.find((type) => type.value === Number(value)) || SALE_TYPES[0]

/**
 * قوائم شاشات المحروقات (المحطات/الأصناف/العدادات/المستودعات...). تتحدّث تلقائياً — بلا إعادة تحميل الصفحة — عند:
 * حفظ/حذف أي تعريف محروقات في أي تبويب (notifyFuelChanged)، حفظ صنف (products-changed)، أو عودة التركيز للنافذة.
 */
export function useFuelMeta() {
  const [meta, setMeta] = useState<FuelMeta>(EMPTY_META)
  const [loading, setLoading] = useState(false)
  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch("/api/fuel/definitions?meta=1", { cache: "no-store" })
      if (response.ok) setMeta({ ...EMPTY_META, ...(await response.json()) })
    } catch { /* شبكة — تبقى القوائم السابقة */ } finally { setLoading(false) }
  }, [])
  useEffect(() => {
    void reload()
    let timer: ReturnType<typeof setTimeout> | undefined
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void reload(), 150) }
    const offFuel = onDefinitionsChanged(["fuel"], soon)
    const offProducts = onProductsChanged(soon)
    const onVisible = () => { if (document.visibilityState === "visible") soon() }
    window.addEventListener("focus", soon)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      clearTimeout(timer); offFuel(); offProducts()
      window.removeEventListener("focus", soon)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [reload])
  return { meta, reload, loading }
}

/** يُبلغ كل شاشات المحروقات المفتوحة (أي تبويب) أن التعريفات تغيّرت */
export const notifyFuelChanged = () => notifyDefinitionsChanged("fuel")

/** فتح شاشة أخرى في تبويب مساحة عمل جديد (جسر OPEN_SECTION في app/page.tsx) */
export const openSection = (section: string) => window.dispatchEvent(new CustomEvent("OPEN_SECTION", { detail: { section } }))

/**
 * رسالة نتيجة الحفظ/الحذف/الترحيل: «تمت العملية بنجاح» أو «فشلت العملية: السبب» — شريط عائم أعلى الشاشة فوق النوافذ
 * (طبقة body بـz عالٍ؛ لا confirm-host حتى لا يتعارض مع نوافذ Radix). النجاح يختفي بعد 3 ثوانٍ والخطأ بعد 8.
 */
export function useFuelNotice() {
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string; at: number } | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), notice.type === "success" ? 3000 : 8000)
    return () => clearTimeout(timer)
  }, [notice])
  const success = useCallback((detail?: string) => setNotice({ type: "success", text: detail ? `${tr("تمت العملية بنجاح")} — ${detail}` : tr("تمت العملية بنجاح"), at: Date.now() }), [])
  const failure = useCallback((reason: unknown) => {
    const detail = reason instanceof Error ? reason.message : String(reason || "")
    setNotice({ type: "error", text: detail ? `${tr("فشلت العملية")}: ${detail}` : tr("فشلت العملية"), at: Date.now() })
  }, [])
  const element = notice && typeof document !== "undefined" ? createPortal(
    <div role={notice.type === "error" ? "alert" : "status"} key={notice.at} dir={document.documentElement.dir || "rtl"}
      className={`pointer-events-auto fixed inset-x-0 top-4 z-[5000] mx-auto flex w-fit max-w-[min(640px,calc(100vw-2rem))] items-start gap-3 rounded-2xl border px-4 py-3 text-sm font-bold shadow-2xl ${notice.type === "success" ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100" : "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100"}`}>
      {notice.type === "success" ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" /> : <XCircle className="mt-0.5 h-5 w-5 shrink-0" />}
      <span className="min-w-0 break-words">{notice.text}</span>
      <button type="button" onClick={() => setNotice(null)} className="shrink-0 rounded-full p-0.5 opacity-70 hover:opacity-100" aria-label={tr("إغلاق")}><X className="h-4 w-4" /></button>
    </div>,
    document.body,
  ) : null
  return { success, failure, element }
}

/**
 * Enter = Tab داخل حاوية (نوافذ المحروقات): ينتقل للحقل التالي القابل للإدخال (بترتيب الصفحة)، وبعد آخر حقل
 * يُركّز last (زر الحفظ/الإغلاق). لا يتدخل إن عالج الحقل Enter بنفسه أو كان على زر/قائمة مفتوحة.
 */
export function enterAsTab(event: KeyboardEvent<HTMLElement>, last?: HTMLElement | null) {
  if (event.key !== "Enter" || event.defaultPrevented || event.shiftKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return
  const target = event.target as HTMLElement
  // قائمة منسدلة مغلقة (SearchableSelect) تُعامل كحقل: Enter ينتقل للتالي بدل فتح الخيارات (منعه هنا يمنع نقر الزر)
  const isClosedCombobox = target instanceof HTMLButtonElement && target.getAttribute("role") === "combobox"
  if (!(target instanceof HTMLInputElement || isClosedCombobox) || (target as HTMLInputElement).type === "checkbox" || target.getAttribute("aria-expanded") === "true") return
  const fields = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input, textarea, select, button[role='combobox']"))
    .filter((element) => !(element as HTMLInputElement).disabled && !(element as HTMLInputElement).readOnly && element.tabIndex !== -1 && element.offsetParent !== null && (element as HTMLInputElement).type !== "checkbox")
  const next = fields[fields.indexOf(target) + 1]
  event.preventDefault()
  if (next) { next.focus(); if (next instanceof HTMLInputElement && !["date", "time"].includes(next.type)) next.select?.() }
  else last?.focus()
}

export function FormSection({ icon, title, hint, children }: { icon: ReactNode; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-3 shadow-sm sm:p-4">
      <h3 className="flex items-center gap-2 text-sm font-bold">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">{icon}</span>
        {title}
      </h3>
      {hint ? <p className="mb-3 mt-1 text-xs text-muted-foreground">{hint}</p> : <div className="mb-3" />}
      {children}
    </section>
  )
}

export function SwitchRow({ checked, disabled, onChange, title, hint }: { checked: boolean; disabled?: boolean; onChange: (value: boolean) => void; title: string; hint?: string }) {
  return (
    <label className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition ${checked ? "border-emerald-300 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30" : "bg-background"}`}>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  )
}

export function StatusPill({ status }: { status: number }) {
  const map: Record<number, [string, string]> = {
    1: [tr("مفتوحة"), "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200"],
    2: [tr("معتمدة"), "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"],
    3: [tr("ملغاة"), "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200"],
  }
  const [label, tone] = map[Number(status)] || map[1]
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{label}</span>
}
