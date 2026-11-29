"use client"

import { tr } from "@/lib/i18n"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Switch } from "@/components/ui/switch"
import { amountFractionOptions } from "@/lib/decimals"

// أدوات مشتركة لشاشات بند المحروقات (components/fuel)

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
  { value: 1, label: "ذمم", tone: "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200" },
  { value: 2, label: "نقدي", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200" },
  { value: 3, label: "فحص عداد", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200" },
] as const
export const saleTypeOf = (value: unknown) => SALE_TYPES.find((type) => type.value === Number(value)) || SALE_TYPES[0]

export function useFuelMeta() {
  const [meta, setMeta] = useState<FuelMeta>(EMPTY_META)
  const reload = useCallback(async () => {
    const response = await fetch("/api/fuel/definitions?meta=1", { cache: "no-store" })
    if (response.ok) setMeta({ ...EMPTY_META, ...(await response.json()) })
  }, [])
  useEffect(() => { void reload() }, [reload])
  return { meta, reload }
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
    2: [tr("مرحّلة"), "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"],
    3: [tr("ملغاة"), "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200"],
  }
  const [label, tone] = map[Number(status)] || map[1]
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{label}</span>
}
