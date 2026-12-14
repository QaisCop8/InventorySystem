"use client"

// «مظهر الكاشير»: اختيار اللون الرئيسي والخلفية والحواف وحجم بطاقات الأصناف — معاينة حيّة على الكاشير خلف النافذة،
// «حفظ» يخزّنه للمستخدم (app/api/settings/pos-theme) وعلى الجهاز، و«إلغاء» يعيد المظهر السابق.
import { useEffect, useRef, useState } from "react"
import { Check, Palette, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { tr } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { DEFAULT_POS_THEME, POS_THEME_PRESETS, cachePosTheme, sanitizePosTheme, type PosTheme } from "@/lib/pos-theme"

type Option<T extends string> = { value: T; label: string; hint: string }
const BACKGROUNDS: Option<PosTheme["background"]>[] = [
  { value: "gradient", label: "متدرّجة", hint: "ألوان ناعمة متداخلة" },
  { value: "plain", label: "ملوّنة هادئة", hint: "لون واحد فاتح" },
  { value: "white", label: "بيضاء", hint: "بسيطة بلا تأثيرات" },
]
const CORNERS: Option<PosTheme["corners"]>[] = [
  { value: "round", label: "مستديرة", hint: "حواف ناعمة" },
  { value: "square", label: "حادّة", hint: "مظهر كلاسيكي" },
]
const CARDS: Option<PosTheme["cards"]>[] = [
  { value: "small", label: "صغيرة", hint: "أصناف أكثر في الشاشة" },
  { value: "medium", label: "متوسطة", hint: "الافتراضي" },
  { value: "large", label: "كبيرة", hint: "أسهل للمس" },
]
const GROUPS: Option<PosTheme["groups"]>[] = [
  { value: "vertical", label: "عمود جانبي", hint: "المجموعات بجانب الأصناف" },
  { value: "horizontal", label: "شريط أفقي", hint: "المجموعات أعلى الأصناف" },
]

export function PosThemeDialog({ open, theme, onPreview, onClose, notify, showGroups }: {
  open: boolean
  /** خيار «عرض مجموعات الأصناف» — شاشة المطعم فقط */
  showGroups?: boolean
  theme: PosTheme
  /** يطبّق المظهر على الكاشير فوراً (معاينة) */
  onPreview: (theme: PosTheme) => void
  onClose: () => void
  notify: (text: string, type?: "success" | "error") => void
}) {
  const original = useRef(theme)
  const [draft, setDraft] = useState(theme)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) { original.current = theme; setDraft(theme) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Partial<PosTheme>) => { const next = sanitizePosTheme({ ...draft, ...patch }); setDraft(next); onPreview(next) }
  const cancel = () => { onPreview(original.current); onClose() }
  const save = async () => {
    setSaving(true)
    cachePosTheme(draft)
    try {
      const response = await fetch("/api/settings/pos-theme", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ theme: draft }) })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body?.error || tr("تعذر حفظ مظهر الكاشير"))
      notify(tr("تم حفظ مظهر الكاشير"))
    } catch (error) {
      notify(tr("حُفظ المظهر على هذا الجهاز فقط: {0}", error instanceof Error ? error.message : ""), "error")
    } finally {
      setSaving(false)
      onClose()
    }
  }

  const choice = <T extends string>(title: string, options: Option<T>[], value: T, onPick: (value: T) => void) => (
    <section className="space-y-2">
      <h3 className="text-sm font-bold text-slate-700">{tr(title)}</h3>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map((option) => (
          <button key={option.value} type="button" onClick={() => onPick(option.value)} aria-pressed={value === option.value}
            className={cn("rounded-xl border px-3 py-2.5 text-start transition", value === option.value ? "border-transparent text-white shadow-md" : "border-slate-200 bg-white hover:border-slate-300")}
            style={value === option.value ? { background: draft.accent } : undefined}>
            <b className="block text-sm">{tr(option.label)}</b>
            <span className={cn("block text-[11px]", value === option.value ? "text-white/80" : "text-slate-500")}>{tr(option.hint)}</span>
          </button>
        ))}
      </div>
    </section>
  )

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) cancel() }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Palette className="h-5 w-5" style={{ color: draft.accent }} />{tr("مظهر الكاشير")}</DialogTitle>
          <DialogDescription>{tr("التغييرات تظهر مباشرة خلف النافذة، ويُحفظ المظهر لك على كل الأجهزة.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-slate-700">{tr("اللون الرئيسي")}</h3>
            <div className="grid grid-cols-6 gap-2 sm:grid-cols-7">
              {POS_THEME_PRESETS.map((preset) => {
                const active = draft.accent === preset.accent
                return (
                  <button key={preset.accent} type="button" title={tr(preset.name)} aria-label={tr(preset.name)} aria-pressed={active} onClick={() => update({ accent: preset.accent })}
                    className={cn("grid aspect-square place-items-center rounded-full text-white shadow-sm ring-offset-2 transition hover:scale-105", active && "ring-2")}
                    style={{ background: preset.accent, ["--tw-ring-color" as string]: preset.accent }}>
                    {active && <Check className="h-4 w-4" strokeWidth={3} />}
                  </button>
                )
              })}
              <label title={tr("لون مخصّص")} className={cn("relative grid aspect-square cursor-pointer place-items-center overflow-hidden rounded-full shadow-sm ring-offset-2", !POS_THEME_PRESETS.some((preset) => preset.accent === draft.accent) && "ring-2")}
                style={{ background: "conic-gradient(#ef4444, #f59e0b, #22c55e, #06b6d4, #6366f1, #d946ef, #ef4444)", ["--tw-ring-color" as string]: draft.accent }}>
                <span className="h-1/2 w-1/2 rounded-full ring-2 ring-white" style={{ background: draft.accent }} />
                <input type="color" value={draft.accent} onChange={(event) => update({ accent: event.target.value })} className="absolute inset-0 cursor-pointer opacity-0" aria-label={tr("لون مخصّص")} />
              </label>
            </div>
          </section>
          {choice("الخلفية", BACKGROUNDS, draft.background, (background) => update({ background }))}
          {choice("شكل الحواف", CORNERS, draft.corners, (corners) => update({ corners }))}
          {choice("حجم بطاقات الأصناف", CARDS, draft.cards, (cards) => update({ cards }))}
          {showGroups && choice("عرض مجموعات الأصناف", GROUPS, draft.groups, (groups) => update({ groups }))}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button type="button" variant="ghost" onClick={() => update(DEFAULT_POS_THEME)} className="gap-1.5"><RotateCcw className="h-4 w-4" />{tr("المظهر الافتراضي")}</Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={cancel} disabled={saving}>{tr("إلغاء")}</Button>
            <Button type="button" onClick={() => void save()} disabled={saving} style={{ background: draft.accent }} className="text-white hover:opacity-90">{tr("حفظ")}</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
