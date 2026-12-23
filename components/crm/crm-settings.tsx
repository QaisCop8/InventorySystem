"use client"

import { tr, appDir } from "@/lib/i18n"
import { useState } from "react"
import { Plus, Settings, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { crmDelete, crmPost, errorText, SELECT_CLASS, useCrmSetup, type CrmLookup, type CrmStage } from "@/components/crm/crm-shared"

type StageRow = Omit<CrmStage, "id"> & { id: number | null; key: string }
type LookupRow = Omit<CrmLookup, "id"> & { id: number | null; key: string }

// إعدادات CRM: مراحل الفرص (الاسم، نسبة الاحتمال، اللون، نوعها: مفتوحة/ربح/خسارة)، مصادر العملاء، أسباب الخسارة.
export default function CrmSettings() {
  const { setup, setupError, reloadSetup } = useCrmSetup()
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [stages, setStages] = useState<StageRow[] | null>(null)
  const [sources, setSources] = useState<LookupRow[] | null>(null)
  const [reasons, setReasons] = useState<LookupRow[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [toDelete, setToDelete] = useState<{ kind: "stage" | "lookup"; id: number; name: string } | null>(null)

  const stageRows = stages ?? setup.stages.map((row) => ({ ...row, key: `s${row.id}` }))
  const sourceRows = sources ?? setup.sources.map((row) => ({ ...row, key: `l${row.id}` }))
  const reasonRows = reasons ?? setup.lost_reasons.map((row) => ({ ...row, key: `l${row.id}` }))
  const dirty = stages != null || sources != null || reasons != null

  const patchStage = (key: string, values: Partial<StageRow>) => setStages(stageRows.map((row) => (row.key === key ? { ...row, ...values } : row)))
  const patchLookup = (kind: "source" | "lost_reason", key: string, values: Partial<LookupRow>) => {
    const list = kind === "source" ? sourceRows : reasonRows
    const next = list.map((row) => (row.key === key ? { ...row, ...values } : row))
    if (kind === "source") setSources(next); else setReasons(next)
  }

  const save = async () => {
    setSaving(true); setError(""); setNotice("")
    try {
      for (const [index, row] of stageRows.entries()) {
        if (!row.name.trim() && !row.id) continue
        await crmPost({ action: "stage", ...row, sort_order: index + 1 })
      }
      for (const [kind, list] of [["source", sourceRows], ["lost_reason", reasonRows]] as const) {
        for (const [index, row] of list.entries()) {
          if (!row.name.trim() && !row.id) continue
          await crmPost({ action: "lookup", ...row, kind, sort_order: index + 1 })
        }
      }
      setStages(null); setSources(null); setReasons(null)
      await reloadSetup()
      setNotice(tr("تم حفظ إعدادات CRM"))
    } catch (cause) { setError(errorText(cause, tr("تعذر حفظ الإعدادات"))) } finally { setSaving(false) }
  }
  const remove = async () => {
    const target = toDelete
    setToDelete(null)
    if (!target) return
    try { await crmDelete(target.kind, target.id); setStages(null); setSources(null); setReasons(null); await reloadSetup() }
    catch (cause) { setError(errorText(cause, tr("تعذر الحذف"))) }
  }

  const lookupBlock = (kind: "source" | "lost_reason", title: string, rows: LookupRow[]) => <section className="grid content-start gap-2 rounded-2xl border bg-white p-4 dark:bg-slate-950">
    <div className="flex items-center justify-between"><strong>{title}</strong>
      <Button size="sm" variant="outline" onClick={() => { const next = [...rows, { id: null, key: `n${Date.now()}`, kind, name: "", sort_order: rows.length + 1, is_active: true }]; if (kind === "source") setSources(next); else setReasons(next) }}>
        <Plus className="me-1 h-4 w-4" />{tr("إضافة")}</Button></div>
    {rows.map((row) => <div key={row.key} className="flex items-center gap-2">
      <Input value={row.name} onChange={(event) => patchLookup(kind, row.key, { name: event.target.value })} className="h-9 flex-1" />
      <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={row.is_active} onChange={(event) => patchLookup(kind, row.key, { is_active: event.target.checked })} className="accent-emerald-600" />{tr("فعّال")}</label>
      <button type="button" title={tr("حذف")} onClick={() => { if (row.id) setToDelete({ kind: "lookup", id: row.id, name: row.name }); else { const next = rows.filter((item) => item.key !== row.key); if (kind === "source") setSources(next); else setReasons(next) } }}
        className="grid h-9 w-9 place-items-center rounded-lg text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
    </div>)}
  </section>

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("إعدادات CRM")} icon={Settings} category={tr("إدارة علاقات العملاء CRM")}
        subtitle={tr("مراحل الفرص البيعية ونسبة احتمال كل مرحلة، مصادر العملاء وأسباب الخسارة")}
        actions={<Button onClick={() => void save()} disabled={saving}>{saving ? tr("جاري الحفظ...") : tr("حفظ")}</Button>} />
      <FormErrorMessages error={error || setupError} />
      {notice && !dirty && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}

      <section className="grid gap-2 rounded-2xl border bg-white p-4 dark:bg-slate-950">
        <div className="flex items-center justify-between"><div><strong>{tr("مراحل الفرص البيعية")}</strong>
          <p className="text-xs text-slate-500">{tr("الترتيب هنا = ترتيب أعمدة لوحة الفرص. نسبة الاحتمال تحسب القيمة المرجّحة.")}</p></div>
          <Button size="sm" variant="outline" onClick={() => setStages([...stageRows, { id: null, key: `n${Date.now()}`, name: "", probability: 50, color: "#0ea5e9", kind: "open", sort_order: stageRows.length + 1, is_active: true }])}>
            <Plus className="me-1 h-4 w-4" />{tr("مرحلة")}</Button></div>
        <div className="grid gap-2">
          <div className="hidden grid-cols-[40px_minmax(0,1fr)_110px_130px_70px_40px] gap-2 px-1 text-xs font-semibold text-slate-500 sm:grid">
            <span>{tr("اللون")}</span><span>{tr("المرحلة")}</span><span>{tr("الاحتمال %")}</span><span>{tr("النوع")}</span><span>{tr("فعّال")}</span><span />
          </div>
          {stageRows.map((row) => <div key={row.key} className="grid grid-cols-[40px_minmax(0,1fr)_110px] items-center gap-2 sm:grid-cols-[40px_minmax(0,1fr)_110px_130px_70px_40px]">
            <input type="color" value={row.color} onChange={(event) => patchStage(row.key, { color: event.target.value })} className="h-9 w-10 cursor-pointer rounded border bg-white p-0.5" />
            <Input value={row.name} onChange={(event) => patchStage(row.key, { name: event.target.value })} className="h-9" />
            <Input type="number" min="0" max="100" dir="ltr" value={row.probability} onChange={(event) => patchStage(row.key, { probability: Number(event.target.value) })} className="h-9" />
            <select value={row.kind} onChange={(event) => patchStage(row.key, { kind: event.target.value as StageRow["kind"], probability: event.target.value === "won" ? 100 : event.target.value === "lost" ? 0 : row.probability })} className={SELECT_CLASS}>
              <option value="open">{tr("مفتوحة")}</option><option value="won">{tr("ربح")}</option><option value="lost">{tr("خسارة")}</option>
            </select>
            <label className="flex items-center justify-center"><input type="checkbox" checked={row.is_active} onChange={(event) => patchStage(row.key, { is_active: event.target.checked })} className="h-4 w-4 accent-emerald-600" /></label>
            <button type="button" title={tr("حذف")} onClick={() => { if (row.id) setToDelete({ kind: "stage", id: row.id, name: row.name }); else setStages(stageRows.filter((item) => item.key !== row.key)) }}
              className="grid h-9 w-9 place-items-center rounded-lg text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
          </div>)}
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        {lookupBlock("source", tr("مصادر العملاء"), sourceRows)}
        {lookupBlock("lost_reason", tr("أسباب الخسارة"), reasonRows)}
      </div>

      <ConfirmDialogYesNo useAppDialog visible={toDelete != null} message={tr("هل تريد حذف «{0}»؟", toDelete?.name || "")}
        onConfirm={() => void remove()} onCancel={() => setToDelete(null)} onDismiss={() => setToDelete(null)} />
    </div>
  )
}
