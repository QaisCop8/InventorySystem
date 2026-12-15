"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Calculator, CopyPlus, Loader2, Plus, ReceiptText, RefreshCw, Save, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import FormErrorMessages from "@/components/common/FormErrorMessages"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { ReportGrid } from "@/components/reports/report-grid"
import { calculateCharge, CHARGE_KIND_LABEL, TIER_MODE_LABEL, type ChargeKind, type ChargeLine, type TariffVersion, type TierMode } from "@/lib/municipality-calc"
import { errorText, MUN_DIALOG_CLASS, munDelete, munGet, munPost, SELECT_CLASS, useMunSetup } from "@/components/municipalities/mun-shared"

// تعرفة الخدمات (lib/municipality-tariffs.ts): تعرفة لكل خدمة (ولفئة اختيارياً) بإصدارات مؤرّخة لا تُكتب فوق بعضها،
// شرائح غير محدودة + رسوم ثابتة + حد أدنى + رسوم إضافية، مع حاسبة تعرض الفاتورة الناتجة قبل الحفظ.
type TariffRow = Record<string, any>
type TierForm = { from_qty: string; to_qty: string; price: string }
type ChargeForm = { name: string; kind: ChargeKind; amount: string }
type VersionForm = { id: number | null; effective_from: string; tier_mode: TierMode; fixed_charge: string; min_charge: string; flat_amount: string; notes: string; tiers: TierForm[]; charges: ChargeForm[] }
type TariffForm = { id: number | null; name: string; service_id: string; category_id: string; is_active: boolean; notes: string }

const str = (value: unknown) => (value == null ? "" : String(value))
const today = () => new Date().toISOString().slice(0, 10)
const money = (value: number) => value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })
const emptyVersion = (): VersionForm => ({
  id: null, effective_from: today(), tier_mode: "block", fixed_charge: "", min_charge: "", flat_amount: "", notes: "",
  tiers: [{ from_qty: "0", to_qty: "", price: "" }], charges: [],
})
const versionToForm = (version: TariffVersion, copy: boolean): VersionForm => ({
  id: copy ? null : version.id ?? null, effective_from: copy ? today() : version.effective_from, tier_mode: version.tier_mode,
  fixed_charge: str(version.fixed_charge || ""), min_charge: str(version.min_charge || ""), flat_amount: str(version.flat_amount || ""), notes: copy ? "" : str(version.notes),
  tiers: version.tiers.length ? version.tiers.map((tier) => ({ from_qty: str(tier.from_qty), to_qty: str(tier.to_qty), price: str(tier.price) })) : [{ from_qty: "0", to_qty: "", price: "" }],
  charges: version.charges.map((charge) => ({ name: charge.name, kind: charge.kind, amount: str(charge.amount) })),
})
const formToVersion = (form: VersionForm): TariffVersion => ({
  effective_from: form.effective_from, tier_mode: form.tier_mode, fixed_charge: Number(form.fixed_charge) || 0, min_charge: Number(form.min_charge) || 0,
  flat_amount: Number(form.flat_amount) || 0, notes: form.notes,
  tiers: form.tiers.map((tier) => ({ from_qty: Number(tier.from_qty) || 0, to_qty: tier.to_qty === "" ? null : Number(tier.to_qty), price: Number(tier.price) || 0 })),
  charges: form.charges.map((charge) => ({ name: charge.name, kind: charge.kind, amount: Number(charge.amount) || 0 })),
})

export function chargeLineLabel(line: ChargeLine) {
  if (line.kind === "tier") return line.to == null ? tr("شريحة {0} فأكثر", line.from ?? 0) : tr("شريحة {0} - {1}", line.from ?? 0, line.to)
  if (line.kind === "flat") return tr("مبلغ الخدمة")
  if (line.kind === "charge") return line.label
  return tr(line.label)
}

export default function MunTariffs() {
  const { setup, setupError } = useMunSetup()
  const [rows, setRows] = useState<TariffRow[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [tariff, setTariff] = useState<TariffForm | null>(null)
  const [versions, setVersions] = useState<TariffVersion[]>([])
  const [version, setVersion] = useState<VersionForm | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState("")
  const [confirm, setConfirm] = useState<null | { kind: "tariff" | "tariff_version"; id: number; message: string }>(null)
  const [calc, setCalc] = useState({ consumption: "25", months: "" })

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try { setRows((await munGet<{ rows: TariffRow[] }>("view=tariffs")).rows || []) }
    catch (cause) { setError(errorText(cause, tr("تعذر تحميل التعرفات"))) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const service = setup.services.find((row) => String(row.id) === tariff?.service_id)
  const metered = service ? service.kind === "metered" : true

  const open = async (row: TariffRow | null) => {
    setFormError(""); setVersions([])
    if (!row) {
      const first = setup.services[0]
      setTariff({ id: null, name: "", service_id: str(first?.id ?? ""), category_id: "", is_active: true, notes: "" })
      setVersion(emptyVersion()); setCalc({ consumption: "25", months: str(first?.billing_months || 1) })
      return
    }
    try {
      const body = await munGet<{ tariff: any }>(`view=tariff&id=${row.id}`)
      const loaded = body.tariff
      setTariff({ id: Number(loaded.id), name: str(loaded.name), service_id: str(loaded.service_id), category_id: str(loaded.category_id), is_active: loaded.is_active !== false, notes: str(loaded.notes) })
      setVersions(loaded.versions || [])
      const current = (loaded.versions as TariffVersion[]).find((item) => item.effective_from <= today()) || loaded.versions[0]
      setVersion(current ? versionToForm(current, false) : emptyVersion())
      setCalc({ consumption: "25", months: str(loaded.billing_months || 1) })
    } catch (cause) { setError(errorText(cause, tr("تعذر تحميل التعرفة"))) }
  }

  const save = async () => {
    if (!tariff) return
    setSaving(true); setFormError("")
    try {
      const body = await munPost<{ id: number }>({ action: "tariff", ...tariff, version: version ? { ...version, tiers: metered ? version.tiers : [] } : null })
      setNotice(tr("تم حفظ التعرفة {0}", tariff.name)); void load()
      await open({ id: body.id })
    } catch (cause) { setFormError(errorText(cause, tr("تعذر حفظ التعرفة"))) } finally { setSaving(false) }
  }
  const remove = async () => {
    if (!confirm) return
    const target = confirm
    setConfirm(null); setSaving(true)
    try {
      await munDelete(target.kind, target.id)
      if (target.kind === "tariff") { setTariff(null); setNotice(tr("تم حذف التعرفة")) }
      else if (tariff?.id) await open({ id: tariff.id })
      void load()
    } catch (cause) { setFormError(errorText(cause, tr("تعذر الحذف"))) } finally { setSaving(false) }
  }

  const setTier = (index: number, patch: Partial<TierForm>) => {
    if (!version) return
    const tiers = version.tiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier))
    // نهاية الشريحة = بداية التالية: تعديل النهاية يحرّك بداية الشريحة التي بعدها
    if (patch.to_qty !== undefined && tiers[index + 1]) tiers[index + 1] = { ...tiers[index + 1], from_qty: patch.to_qty }
    setVersion({ ...version, tiers })
  }
  const addTier = () => {
    if (!version) return
    const last = version.tiers[version.tiers.length - 1]
    const lastFrom = Number(last?.from_qty) || 0
    const end = last && last.to_qty !== "" ? last.to_qty : String(lastFrom + 10)
    const tiers = version.tiers.map((tier, i) => (i === version.tiers.length - 1 ? { ...tier, to_qty: end } : tier))
    setVersion({ ...version, tiers: [...tiers, { from_qty: end, to_qty: "", price: last?.price || "" }] })
  }
  const removeTier = (index: number) => {
    if (!version || version.tiers.length <= 1) return
    const tiers = version.tiers.filter((_, i) => i !== index)
    if (index > 0 && tiers[index]) tiers[index] = { ...tiers[index], from_qty: tiers[index - 1].to_qty }
    if (index === 0) tiers[0] = { ...tiers[0], from_qty: "0" }
    if (index === version.tiers.length - 1) tiers[tiers.length - 1] = { ...tiers[tiers.length - 1], to_qty: "" }
    setVersion({ ...version, tiers })
  }
  const setCharge = (index: number, patch: Partial<ChargeForm>) => version && setVersion({ ...version, charges: version.charges.map((charge, i) => (i === index ? { ...charge, ...patch } : charge)) })

  const preview = useMemo(() => {
    if (!version) return null
    return calculateCharge(formToVersion(version), Number(calc.consumption) || 0, { months: Number(calc.months) || 1, metered })
  }, [version, calc, metered])

  const stats = useMemo(() => [
    { label: tr("التعرفات"), value: String(rows.length) },
    { label: tr("فعّالة"), value: String(rows.filter((row) => row.is_active).length) },
    { label: tr("إصدارات قادمة"), value: String(rows.filter((row) => row.next_from).length) },
    { label: tr("اشتراكات بتعرفة خاصة"), value: String(rows.reduce((sum, row) => sum + Number(row.pinned_subscriptions || 0), 0)) },
  ], [rows])

  return (
    <div dir={appDir()} className="space-y-4 p-3 md:p-5">
      <VoucherListHero title={tr("تعرفة الخدمات")} icon={ReceiptText} category={tr("البلديات")}
        subtitle={tr("أسعار كل خدمة بشرائح ورسوم وحد أدنى، بإصدارات مؤرّخة تحفظ أسعار الفواتير السابقة")}
        addLabel={tr("تعرفة جديدة")} onNew={() => void open(null)}
        actions={<Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`me-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</Button>} />
      <FormErrorMessages error={error || setupError} />
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">{notice}</p>}
      <VoucherStats stats={stats} />
      <ReportGrid rows={rows} exportFileName={tr("تعرفة الخدمات")} emptyText={tr("لا تعرفات — اضغط «تعرفة جديدة»")}
        onRowDoubleClick={(row: TariffRow) => void open(row)} onRowEnter={(row: TariffRow) => void open(row)}
        columns={[
          { key: "name", label: tr("التعرفة"), width: "*", minWidth: 180 },
          { key: "service_name", label: tr("الخدمة"), width: 110 },
          { key: "category_name", label: tr("الفئة"), width: 130, value: (row: TariffRow) => row.category_name || tr("كل الفئات") },
          { key: "current_from", label: tr("الإصدار الساري من"), width: 130, value: (row: TariffRow) => str(row.current_from).slice(0, 10) },
          { key: "next_from", label: tr("إصدار قادم من"), width: 120, value: (row: TariffRow) => str(row.next_from).slice(0, 10) },
          { key: "versions_count", label: tr("الإصدارات"), type: "number", width: 90 },
          { key: "pinned_subscriptions", label: tr("اشتراكات خاصة"), type: "number", width: 110 },
          { key: "is_active", label: tr("فعّالة"), width: 80, value: (row: TariffRow) => (row.is_active ? tr("نعم") : tr("لا")) },
        ]} />

      <Dialog open={Boolean(tariff)} onOpenChange={(value) => { if (!value) setTariff(null) }}>
        <DialogContent className={MUN_DIALOG_CLASS} dir={appDir()} onInteractOutside={(event) => event.preventDefault()}>
          <div className="flex items-center gap-2 border-b px-5 py-3">
            <DialogTitle className="flex items-center gap-2 font-bold"><ReceiptText className="h-5 w-5 text-emerald-600" />{tariff?.id ? tariff.name : tr("تعرفة جديدة")}</DialogTitle>
          </div>
          {tariff && version && <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <FormErrorMessages error={formError} />
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,190px),1fr))] gap-3">
              <div className="grid gap-1 min-[560px]:col-span-2"><Label>{tr("اسم التعرفة")} *</Label><Input value={tariff.name} onChange={(event) => setTariff({ ...tariff, name: event.target.value })} className="h-9" /></div>
              <div className="grid gap-1"><Label>{tr("الخدمة")} *</Label>
                <select value={tariff.service_id} onChange={(event) => setTariff({ ...tariff, service_id: event.target.value })} className={SELECT_CLASS} disabled={versions.length > 0}>
                  {!tariff.service_id && <option value="">{tr("اختر الخدمة")}</option>}
                  {setup.services.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                </select></div>
              <div className="grid gap-1"><Label>{tr("الفئة")}</Label>
                <select value={tariff.category_id} onChange={(event) => setTariff({ ...tariff, category_id: event.target.value })} className={SELECT_CLASS}>
                  <option value="">{tr("كل الفئات (التعرفة العامة)")}</option>
                  {setup.categories.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                </select></div>
              <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={tariff.is_active} onChange={(event) => setTariff({ ...tariff, is_active: event.target.checked })} />{tr("فعّالة")}</label>
              <div className="col-span-full grid gap-1"><Label>{tr("ملاحظات")}</Label><Input value={tariff.notes} onChange={(event) => setTariff({ ...tariff, notes: event.target.value })} className="h-9" /></div>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_300px]">
              <section className="grid content-start gap-2">
                <div className="flex items-center justify-between"><strong className="text-sm">{tr("الإصدارات")}</strong>
                  {tariff.id ? <Button size="sm" variant="outline" onClick={() => {
                    const base = versions.find((item) => item.id === version.id) || versions[0]
                    setVersion(base ? versionToForm(base, true) : emptyVersion())
                  }}><CopyPlus className="me-1 h-4 w-4" />{tr("إصدار جديد")}</Button> : null}
                </div>
                {!versions.length && <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-500 dark:bg-slate-900">{tr("الإصدار الأول يُحفظ مع التعرفة")}</p>}
                {version.id == null && versions.length > 0 && <div className="rounded-lg border-2 border-dashed border-emerald-400 px-3 py-2 text-sm font-semibold text-emerald-700">{tr("إصدار جديد من {0}", version.effective_from)}</div>}
                {versions.map((item) => {
                  const active = item.id === version.id
                  const current = item.effective_from <= today() && item.id === versions.find((row) => row.effective_from <= today())?.id
                  return (
                    <button key={item.id} type="button" onClick={() => setVersion(versionToForm(item, false))}
                      className={`rounded-lg border px-3 py-2 text-start text-sm ${active ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950" : "hover:bg-slate-50 dark:hover:bg-slate-900"}`}>
                      <div className="font-bold" dir="ltr">{item.effective_from}</div>
                      <div className="text-xs text-slate-500">{current ? tr("ساري الآن") : item.effective_from > today() ? tr("قادم") : tr("سابق")} · {tr("{0} شريحة", item.tiers.length)}</div>
                    </button>
                  )
                })}
              </section>

              <section className="grid content-start gap-3 rounded-2xl border p-3">
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,150px),1fr))] gap-3">
                  <div className="grid gap-1"><Label>{tr("يسري من")} *</Label><Input type="date" value={version.effective_from} onChange={(event) => setVersion({ ...version, effective_from: event.target.value })} className="h-9" /></div>
                  {metered && <div className="grid gap-1 min-[560px]:col-span-2"><Label>{tr("طريقة الشرائح")}</Label>
                    <select value={version.tier_mode} onChange={(event) => setVersion({ ...version, tier_mode: event.target.value as TierMode })} className={SELECT_CLASS}>
                      {(Object.keys(TIER_MODE_LABEL) as TierMode[]).map((key) => <option key={key} value={key}>{tr(TIER_MODE_LABEL[key])}</option>)}
                    </select></div>}
                  {!metered && <div className="grid gap-1"><Label>{tr("مبلغ الخدمة الشهري")}</Label><Input type="number" dir="ltr" value={version.flat_amount} onChange={(event) => setVersion({ ...version, flat_amount: event.target.value })} className="h-9" /></div>}
                  <div className="grid gap-1"><Label>{tr("رسوم ثابتة شهرية")}</Label><Input type="number" dir="ltr" value={version.fixed_charge} onChange={(event) => setVersion({ ...version, fixed_charge: event.target.value })} className="h-9" /></div>
                  <div className="grid gap-1"><Label>{tr("الحد الأدنى الشهري")}</Label><Input type="number" dir="ltr" value={version.min_charge} onChange={(event) => setVersion({ ...version, min_charge: event.target.value })} className="h-9" /></div>
                </div>

                {metered && <div className="grid gap-2">
                  <div className="flex items-center justify-between"><strong className="text-sm">{tr("الشرائح الشهرية")}{service?.unit ? ` (${service.unit})` : ""}</strong>
                    <Button size="sm" variant="outline" onClick={addTier}><Plus className="me-1 h-4 w-4" />{tr("شريحة")}</Button></div>
                  <div className="overflow-x-auto"><table className="w-full text-sm">
                    <thead><tr className="text-xs text-slate-500"><th className="p-1 text-start">{tr("من")}</th><th className="p-1 text-start">{tr("إلى")}</th><th className="p-1 text-start">{tr("سعر الوحدة")}</th><th className="w-8" /></tr></thead>
                    <tbody>{version.tiers.map((tier, index) => (
                      <tr key={index}>
                        <td className="p-1"><Input dir="ltr" value={tier.from_qty} disabled className="h-8" /></td>
                        <td className="p-1"><Input type="number" dir="ltr" value={tier.to_qty} placeholder={index === version.tiers.length - 1 ? tr("فأكثر") : ""} onChange={(event) => setTier(index, { to_qty: event.target.value })} className="h-8" /></td>
                        <td className="p-1"><Input type="number" dir="ltr" value={tier.price} onChange={(event) => setTier(index, { price: event.target.value })} className="h-8" /></td>
                        <td className="p-1">{version.tiers.length > 1 && <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" aria-label={tr("حذف")} onClick={() => removeTier(index)}><X className="h-4 w-4" /></Button>}</td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                  <p className="text-xs text-slate-500">{tr("الحدود شهرية: دورة الشهرين تضاعف حدود كل شريحة")}</p>
                </div>}

                <div className="grid gap-2">
                  <div className="flex items-center justify-between"><strong className="text-sm">{tr("رسوم إضافية")}</strong>
                    <Button size="sm" variant="outline" onClick={() => setVersion({ ...version, charges: [...version.charges, { name: "", kind: "fixed", amount: "" }] })}><Plus className="me-1 h-4 w-4" />{tr("رسم")}</Button></div>
                  {version.charges.map((charge, index) => (
                    <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px_32px] gap-2">
                      <Input value={charge.name} placeholder={tr("اسم الرسم")} onChange={(event) => setCharge(index, { name: event.target.value })} className="h-8" />
                      <select value={charge.kind} onChange={(event) => setCharge(index, { kind: event.target.value as ChargeKind })} className={`${SELECT_CLASS} h-8`}>
                        {(Object.keys(CHARGE_KIND_LABEL) as ChargeKind[]).filter((key) => metered || key === "fixed").map((key) => <option key={key} value={key}>{tr(CHARGE_KIND_LABEL[key])}</option>)}
                      </select>
                      <Input type="number" dir="ltr" value={charge.amount} placeholder={charge.kind === "percent" ? "%" : ""} onChange={(event) => setCharge(index, { amount: event.target.value })} className="h-8" />
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-600" aria-label={tr("حذف")} onClick={() => setVersion({ ...version, charges: version.charges.filter((_, i) => i !== index) })}><X className="h-4 w-4" /></Button>
                    </div>
                  ))}
                </div>
                <div className="grid gap-1"><Label>{tr("ملاحظات الإصدار")}</Label><Input value={version.notes} onChange={(event) => setVersion({ ...version, notes: event.target.value })} className="h-9" /></div>
              </section>

              <section className="grid content-start gap-3 rounded-2xl border bg-slate-50 p-3 dark:bg-slate-900">
                <strong className="flex items-center gap-2 text-sm"><Calculator className="h-4 w-4 text-emerald-600" />{tr("حاسبة الفاتورة")}</strong>
                <div className="grid grid-cols-2 gap-2">
                  {metered && <div className="grid gap-1"><Label>{tr("الاستهلاك")}</Label><Input type="number" dir="ltr" value={calc.consumption} onChange={(event) => setCalc({ ...calc, consumption: event.target.value })} className="h-9 bg-white dark:bg-slate-950" /></div>}
                  <div className="grid gap-1"><Label>{tr("أشهر الدورة")}</Label><Input type="number" dir="ltr" value={calc.months} onChange={(event) => setCalc({ ...calc, months: event.target.value })} className="h-9 bg-white dark:bg-slate-950" /></div>
                </div>
                {preview && <div className="grid gap-1 text-sm">
                  {preview.lines.map((line, index) => (
                    <div key={index} className="flex justify-between gap-2 border-b border-dashed py-1">
                      <span>{chargeLineLabel(line)}{line.kind === "tier" ? <span className="text-xs text-slate-500"> · {line.qty} × {line.price}</span> : null}</span>
                      <span dir="ltr" className="font-mono">{money(line.amount)}</span>
                    </div>
                  ))}
                  {!preview.lines.length && <p className="text-xs text-slate-500">{tr("لا مبالغ")}</p>}
                  <div className="flex justify-between pt-1 text-base font-bold"><span>{tr("الإجمالي")}</span><span dir="ltr" className="font-mono text-emerald-700">{money(preview.total)}</span></div>
                </div>}
              </section>
            </div>
          </div>}
          <div className="flex flex-wrap justify-end gap-2 border-t px-5 py-3">
            {tariff?.id ? <Button variant="outline" className="text-rose-600" disabled={saving} onClick={() => setConfirm({ kind: "tariff", id: tariff.id!, message: tr("هل تريد حذف التعرفة {0} وكل إصداراتها؟", tariff.name) })}><Trash2 className="me-2 h-4 w-4" />{tr("حذف التعرفة")}</Button> : null}
            {version?.id ? <Button variant="outline" className="me-auto text-rose-600" disabled={saving} onClick={() => setConfirm({ kind: "tariff_version", id: version.id!, message: tr("هل تريد حذف الإصدار الساري من {0}؟", version.effective_from) })}><Trash2 className="me-2 h-4 w-4" />{tr("حذف الإصدار")}</Button> : <span className="me-auto" />}
            <Button variant="outline" onClick={() => setTariff(null)}>{tr("إغلاق")}</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={saving} onClick={() => void save()}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{tr("حفظ")}</Button>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialogYesNo useAppDialog visible={Boolean(confirm)} message={confirm?.message || ""} busy={saving}
        onConfirm={() => void remove()} onCancel={() => setConfirm(null)} onDismiss={() => setConfirm(null)} />
    </div>
  )
}
