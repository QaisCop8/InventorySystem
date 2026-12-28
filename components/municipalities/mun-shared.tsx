"use client"

import { tr } from "@/lib/i18n"
import { useCallback, useEffect, useState } from "react"

// مشترك بين شاشات البلديات (lib/municipalities.ts): تحميل التهيئة، شارات الحالة، نداء الـ API.
export type MunService = { id: number; code: string; code_prefix?: string | null; name: string; name_en: string | null; kind: "metered" | "flat" | "periodic"; unit: string | null; parent_account_id: number | null; parent_account_code?: string; parent_account_name?: string; billing_months: number; sort_order: number; is_active: boolean }
export type MunCategory = { id: number; name: string; name_en: string | null; is_active: boolean }
export type MunZone = { id: number; town: string; neighbourhood: string | null; route_code: string | null; reservoir: string | null; notes: string | null; is_active: boolean }
export type MunMeterType = { id: number; service_id: number; service_name: string; name: string; digits: number; multiplier: number; max_monthly_consumption: number | null; is_prepaid: boolean; is_active: boolean }
export type MunSetup = { services: MunService[]; categories: MunCategory[]; zones: MunZone[]; meter_types: MunMeterType[]; import_columns: { key: string; label: string }[] }

export const MUN_DIALOG_CLASS = "flex h-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)] max-w-7xl flex-col gap-0 overflow-hidden rounded-xl p-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:rounded-none"
export const MUN_SMALL_DIALOG_CLASS = "max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-xl"
export const SELECT_CLASS = "h-9 w-full min-w-0 rounded-md border bg-white px-2 text-sm dark:bg-slate-950"

export const SERVICE_KIND_OPTIONS = [
  { id: "metered", name: "بعداد (حسب الاستهلاك)" }, { id: "flat", name: "مبلغ ثابت شهري" }, { id: "periodic", name: "رسوم دورية (سنوية)" },
] as const
export const SUBSCRIPTION_STATUS_OPTIONS = [
  { id: "not_connected", name: "غير موصول" }, { id: "connected", name: "موصول" }, { id: "disconnected", name: "مفصول" },
  { id: "stopped", name: "موقوف" }, { id: "prepaid", name: "دفع مسبق" }, { id: "closed", name: "مغلق" },
] as const
export const METER_STATUS_OPTIONS = [
  { id: "stock", name: "في المستودع" }, { id: "installed", name: "مركّب" }, { id: "damaged", name: "تالف" }, { id: "retired", name: "خارج الخدمة" },
] as const
export const EVENT_OPTIONS = [
  { id: "connect", name: "وصل الخدمة" }, { id: "disconnect", name: "فصل الخدمة" }, { id: "stop", name: "إيقاف الاشتراك" },
  { id: "prepaid", name: "تحويل لدفع مسبق" }, { id: "install_meter", name: "تركيب عداد" }, { id: "change_meter", name: "تبديل العداد" },
  { id: "remove_meter", name: "فك العداد" }, { id: "category", name: "تغيير الفئة" }, { id: "close", name: "إغلاق الاشتراك" },
] as const
export const optionName = (options: readonly { id: string; name: string }[], id: string | null | undefined) => tr(options.find((row) => row.id === id)?.name || String(id || ""))

const STATUS_CLASS: Record<string, string> = {
  not_connected: "bg-slate-100 text-slate-700", connected: "bg-emerald-100 text-emerald-800", disconnected: "bg-rose-100 text-rose-700",
  stopped: "bg-amber-100 text-amber-800", prepaid: "bg-slate-100 text-slate-800", closed: "bg-slate-200 text-slate-500",
  stock: "bg-slate-100 text-slate-700", installed: "bg-emerald-100 text-emerald-800", damaged: "bg-rose-100 text-rose-700", retired: "bg-slate-200 text-slate-500",
}
export function MunStatusBadge({ status, kind }: { status: string; kind: "subscription" | "meter" }) {
  const label = optionName(kind === "meter" ? METER_STATUS_OPTIONS : SUBSCRIPTION_STATUS_OPTIONS, status)
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_CLASS[status] || STATUS_CLASS.not_connected}`}>{label}</span>
}

export const zoneLabel = (zone: Pick<MunZone, "town" | "neighbourhood"> | null | undefined) => zone ? [zone.town, zone.neighbourhood].filter(Boolean).join(" — ") : ""

export async function munGet<T = any>(query: string): Promise<T> {
  const response = await fetch(`/api/municipalities?${query}`, { cache: "no-store" })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر تحميل بيانات البلديات"))
  return body as T
}
export async function munPost<T = any>(payload: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/municipalities", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر حفظ بيانات البلديات"))
  return body as T
}
export async function munDelete(kind: string, id: number) {
  const response = await fetch(`/api/municipalities?kind=${kind}&id=${id}`, { method: "DELETE" })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || tr("تعذر الحذف"))
}
export const errorText = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback)

export function useMunSetup() {
  const [setup, setSetup] = useState<MunSetup>({ services: [], categories: [], zones: [], meter_types: [], import_columns: [] })
  const [error, setError] = useState("")
  const reload = useCallback(async () => {
    try { setSetup(await munGet<MunSetup>("view=setup")); setError("") } catch (cause) { setError(errorText(cause, tr("تعذر تحميل إعدادات البلديات"))) }
  }, [])
  useEffect(() => { void reload() }, [reload])
  return { setup, setupError: error, reloadSetup: reload }
}

export function MunTabs<K extends string>({ value, onChange, tabs }: { value: K; onChange: (key: K) => void; tabs: { key: K; label: string; count?: number }[] }) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1 rounded-xl border bg-slate-50 p-1 dark:bg-slate-900">
      {tabs.map((tab) => (
        <button key={tab.key} type="button" role="tab" aria-selected={value === tab.key} onClick={() => onChange(tab.key)}
          className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${value === tab.key ? "bg-white text-emerald-700 shadow-sm dark:bg-slate-950 dark:text-emerald-300" : "text-slate-600 hover:text-slate-900 dark:text-slate-300"}`}>
          {tab.label}{tab.count != null ? <span className="ms-1.5 rounded-full bg-slate-200 px-1.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">{tab.count}</span> : null}
        </button>
      ))}
    </div>
  )
}
