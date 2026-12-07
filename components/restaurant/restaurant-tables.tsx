"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Circle, Copy, Edit, ExternalLink, LayoutGrid, Loader2, Printer, QrCode, RectangleHorizontal, RefreshCw, Search, Square, Trash2, Users } from "lucide-react"
import { loadTableQrs, printTableQrCards, qrDataUrl, tableQrUrl, type TableQr } from "@/lib/restaurant-qr-cards"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { useFileAccess } from "@/components/auth/use-file-access"
import { useNavigationGuard } from "@/lib/navigation-guard"
import { VoucherListHero } from "@/components/common/voucher-list-shell"

// زر ثانوي على الشريط الأخضر للترويسة
const HERO_GHOST = "inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/30 disabled:cursor-not-allowed disabled:opacity-60"

type Location = { id: number; name: string; branch_id?: number; branch_name?: string }
type TableRow = {
  id: number; location_id: number; location_name: string; branch_name?: string; name: string; seats: number
  shape: string; sort_order: number; notes: string | null; status: number; occupied: boolean
}
type Form = { id: number; location_id: string; name: string; seats: string; shape: string; sort_order: string; notes: string; active: boolean }
type Bulk = { location_id: string; prefix: string; from: string; to: string; seats: string; shape: string }

const SHAPES = [
  { value: "square", label: tr("مربعة"), icon: Square },
  { value: "round", label: tr("دائرية"), icon: Circle },
  { value: "rect", label: tr("مستطيلة"), icon: RectangleHorizontal },
]
const shapeIcon = (shape: string) => SHAPES.find((item) => item.value === shape)?.icon || Square
const errorText = async (response: Response, fallback: string) => String((await response.json().catch(() => ({})))?.error || fallback)

export default function RestaurantTables() {
  const can = useFileAccess("restaurant-tables")
  const canView = can("view"), canCreate = can("create"), canUpdate = can("update"), canDelete = can("delete")
  const [rows, setRows] = useState<TableRow[]>([])
  const [locations, setLocations] = useState<Location[]>([])
  const [locationFilter, setLocationFilter] = useState("all")
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [form, setForm] = useState<Form | null>(null)
  const [bulk, setBulk] = useState<Bulk | null>(null)
  const [formError, setFormError] = useState("")
  const [saving, setSaving] = useState(false)
  const initialRef = useRef("")
  // رموز QR للطلب الذاتي (lib/restaurant-qr-cards.ts)
  const [qrTable, setQrTable] = useState<{ row: TableRow; qr: TableQr | null; image: string } | null>(null)
  const [qrBusy, setQrBusy] = useState(false)
  const [qrError, setQrError] = useState("")
  const printAllQr = async () => {
    setQrBusy(true); setError("")
    try {
      const tables = await loadTableQrs({ locationId: locationFilter !== "all" ? Number(locationFilter) : undefined })
      await printTableQrCards(tables)
    } catch (err) { setError(err instanceof Error ? tr(err.message) : String(err)) } finally { setQrBusy(false) }
  }
  const openQr = async (row: TableRow, regenerate = false) => {
    setQrBusy(true); setQrError("")
    setQrTable({ row, qr: null, image: "" })
    try {
      if (regenerate) {
        const response = await fetch("/api/restaurant/tables/qr", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ table_id: row.id, regenerate: true }) })
        if (!response.ok) throw new Error(String((await response.json().catch(() => ({})))?.error || tr("تعذر إنشاء رمز جديد")))
      }
      const [qr] = await loadTableQrs({ tableId: row.id })
      if (!qr) throw new Error(tr("الطاولة غير متاحة"))
      setQrTable({ row, qr, image: await qrDataUrl(tableQrUrl(qr.path)) })
    } catch (err) { setQrError(err instanceof Error ? err.message : String(err)) } finally { setQrBusy(false) }
  }

  const load = useCallback(async () => {
    setLoading(true); setError("")
    try {
      const [locRes, tableRes] = await Promise.all([
        fetch("/api/restaurant/locations", { cache: "no-store" }),
        canView ? fetch("/api/restaurant/tables", { cache: "no-store" }) : Promise.resolve(null),
      ])
      if (locRes.ok) setLocations((await locRes.json()).map((row: any) => ({ id: Number(row.id), name: String(row.name), branch_id: Number(row.branch_id), branch_name: row.branch_name })))
      if (tableRes) {
        if (!tableRes.ok) throw new Error(await errorText(tableRes, tr("تعذر تحميل الطاولات")))
        setRows(await tableRes.json())
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("تعذر تحميل الطاولات"))
    } finally {
      setLoading(false)
    }
  }, [canView])

  useEffect(() => { void load() }, [load])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return rows.filter((row) => (locationFilter === "all" || String(row.location_id) === locationFilter) && (!term || row.name.toLowerCase().includes(term)))
  }, [rows, locationFilter, search])

  const grouped = useMemo(() => {
    const map = new Map<number, { name: string; branch?: string; rows: TableRow[] }>()
    for (const row of filtered) {
      const group = map.get(row.location_id) || { name: row.location_name, branch: row.branch_name, rows: [] }
      group.rows.push(row); map.set(row.location_id, group)
    }
    return [...map.entries()]
  }, [filtered])

  const dirty = (form !== null || bulk !== null) && JSON.stringify(form ?? bulk) !== initialRef.current
  useNavigationGuard(() => dirty, (continueNavigation) => {
    void confirmYesNo(tr("توجد تغييرات غير محفوظة على الطاولة. هل تريد المتابعة دون حفظ؟")).then((ok) => { if (ok) { setForm(null); setBulk(null); continueNavigation() } })
  })

  const defaultLocation = locationFilter !== "all" ? locationFilter : locations[0] ? String(locations[0].id) : ""
  const openForm = (value: Form) => { setForm(value); setBulk(null); initialRef.current = JSON.stringify(value); setFormError("") }
  const openBulk = () => {
    const value: Bulk = { location_id: defaultLocation, prefix: tr("طاولة"), from: "1", to: "10", seats: "4", shape: "square" }
    setBulk(value); setForm(null); initialRef.current = JSON.stringify(value); setFormError("")
  }
  const close = async () => {
    if (dirty && !(await confirmYesNo(tr("توجد تغييرات غير محفوظة. هل تريد الإغلاق دون حفظ؟")))) return
    setForm(null); setBulk(null)
  }

  const submit = async (method: "POST" | "PUT", body: unknown) => {
    setSaving(true); setFormError("")
    try {
      const response = await fetch("/api/restaurant/tables", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(await errorText(response, tr("تعذر حفظ الطاولة")))
      const data = await response.json()
      if (data?.skipped) setError(tr("أُضيفت {0} طاولة، وتم تخطي {1} لوجود أسماء مكررة", data.created, data.skipped))
      setForm(null); setBulk(null)
      await load()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("تعذر حفظ الطاولة"))
    } finally {
      setSaving(false)
    }
  }

  const saveForm = () => {
    if (!form) return
    if (!form.location_id) { setFormError(tr("اختر الموقع")); return }
    if (!form.name.trim()) { setFormError(tr("اسم/رقم الطاولة مطلوب")); return }
    void submit(form.id ? "PUT" : "POST", {
      id: form.id || undefined, location_id: Number(form.location_id), name: form.name, seats: Number(form.seats) || 4,
      shape: form.shape, sort_order: Number(form.sort_order) || 0, notes: form.notes, status: form.active ? 1 : 2,
    })
  }
  const saveBulk = () => {
    if (!bulk) return
    if (!bulk.location_id) { setFormError(tr("اختر الموقع")); return }
    void submit("POST", { bulk: true, location_id: Number(bulk.location_id), prefix: bulk.prefix, from: Number(bulk.from), to: Number(bulk.to), seats: Number(bulk.seats) || 4, shape: bulk.shape })
  }

  const remove = async (row: TableRow) => {
    if (!(await confirmYesNo(tr("حذف الطاولة \"{0}\" من {1}؟", row.name, row.location_name)))) return
    const response = await fetch(`/api/restaurant/tables?id=${row.id}`, { method: "DELETE" })
    if (!response.ok) { setError(await errorText(response, tr("تعذر حذف الطاولة"))); return }
    await load()
  }

  const readOnly = form ? (form.id ? !canUpdate : !canCreate) : false
  const locationSelect = (value: string, onChange: (value: string) => void, disabled = false) => (
    <Select value={value} disabled={disabled} onValueChange={onChange}>
      <SelectTrigger><SelectValue placeholder={tr("اختر الموقع")} /></SelectTrigger>
      <SelectContent>{locations.map((loc) => <SelectItem key={loc.id} value={String(loc.id)}>{loc.name}{loc.branch_name ? ` — ${loc.branch_name}` : ""}</SelectItem>)}</SelectContent>
    </Select>
  )
  const shapeSelect = (value: string, onChange: (value: string) => void, disabled = false) => (
    <Select value={value} disabled={disabled} onValueChange={onChange}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>{SHAPES.map((shape) => <SelectItem key={shape.value} value={shape.value}>{shape.label}</SelectItem>)}</SelectContent>
    </Select>
  )

  return (
    <div dir={appDir()} className="flex h-full flex-col gap-4 p-3 sm:p-5">
      {/* ترويسة موحّدة مع شاشات النظام (VoucherListHero) */}
      <VoucherListHero
        title={tr("طاولات المطعم")}
        subtitle={tr("تعريف الطاولات لكل موقع: الاسم/الرقم، عدد المقاعد والشكل")}
        category={tr("المطاعم")}
        icon={LayoutGrid}
        addLabel={tr("إضافة طاولة")}
        addDisabled={!locations.length}
        onNew={canCreate ? () => openForm({ id: 0, location_id: defaultLocation, name: "", seats: "4", shape: "square", sort_order: "0", notes: "", active: true }) : undefined}
        actions={<>
          <button type="button" onClick={() => void load()} disabled={loading} className={HERO_GHOST}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</button>
          {canCreate && <button type="button" onClick={openBulk} disabled={!locations.length} className={HERO_GHOST}><LayoutGrid className="h-4 w-4" />{tr("إضافة مجموعة")}</button>}
          {canView && <button type="button" onClick={() => void printAllQr()} disabled={qrBusy || !rows.length} className={HERO_GHOST}>{qrBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}{tr("طباعة QR الطاولات")}</button>}
        </>}
      />

      <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="ps-9" placeholder={tr("بحث باسم الطاولة")} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={locationFilter} onValueChange={setLocationFilter}>
          <SelectTrigger className="sm:w-64"><SelectValue placeholder={tr("الموقع")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tr("كل المواقع")}</SelectItem>
            {locations.map((loc) => <SelectItem key={loc.id} value={String(loc.id)}>{loc.name}{loc.branch_name ? ` — ${loc.branch_name}` : ""}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {!locations.length && !loading && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{tr("عرّف موقعاً واحداً على الأقل من شاشة \"المواقع\" قبل إضافة الطاولات.")}</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {!canView && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{tr("لا توجد لديك صلاحية استعلام طاولات المطاعم.")}</div>}

      {loading ? (
        <div className="flex flex-1 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-orange-600" /></div>
      ) : (
        <div className="space-y-5">
          {grouped.map(([locationId, group]) => (
            <section key={locationId}>
              <h2 className="mb-2 text-base font-bold">{group.name} <span className="text-sm font-normal text-muted-foreground">{group.branch} · {group.rows.length}{tr(" طاولة")}</span></h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {group.rows.map((row) => {
                  const Icon = shapeIcon(row.shape)
                  return (
                    <div key={row.id} className={`flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-sm ${Number(row.status) === 2 ? "opacity-60" : ""}`}>
                      <div className="flex items-center justify-between">
                        <Icon className="h-5 w-5 text-orange-600" />
                        {row.occupied ? <Badge className="bg-amber-500">{tr("مشغولة")}</Badge> : Number(row.status) === 2 ? <Badge variant="secondary">{tr("موقوفة")}</Badge> : null}
                      </div>
                      <div className="text-lg font-bold">{row.name}</div>
                      <div className="flex items-center gap-1 text-sm text-muted-foreground"><Users className="h-4 w-4" />{row.seats}{tr(" مقاعد")}</div>
                      <div className="mt-auto flex gap-1">
                        <Button size="sm" variant="outline" className="flex-1 px-2" onClick={() => openForm({ id: row.id, location_id: String(row.location_id), name: row.name, seats: String(row.seats), shape: row.shape, sort_order: String(row.sort_order), notes: row.notes || "", active: Number(row.status) !== 2 })}><Edit className="h-4 w-4" /></Button>
                        <Button size="sm" variant="outline" className="flex-1 px-2 text-[#1f5f8b]" title={tr("QR الطلب الذاتي")} onClick={() => void openQr(row)}><QrCode className="h-4 w-4" /></Button>
                        {canDelete && <Button size="sm" variant="outline" className="flex-1 px-2 text-red-600" onClick={() => void remove(row)}><Trash2 className="h-4 w-4" /></Button>}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
          {canView && !grouped.length && <div className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">{tr("لا توجد طاولات معرّفة")}</div>}
        </div>
      )}

      <Dialog open={form !== null} onOpenChange={(value) => { if (!value) void close() }}>
        <DialogContent dir={appDir()} className="max-h-[calc(100%-1.5rem)] w-[calc(100vw-1.5rem)] max-w-md overflow-y-auto">
          <DialogHeader><DialogTitle>{form?.id ? tr("تعديل طاولة") : tr("إضافة طاولة")}</DialogTitle></DialogHeader>
          {form && (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 space-y-1"><Label>{tr("الموقع *")}</Label>{locationSelect(form.location_id, (value) => setForm({ ...form, location_id: value }), readOnly)}</div>
              <div className="space-y-1"><Label>{tr("اسم/رقم الطاولة *")}</Label><Input value={form.name} disabled={readOnly} autoFocus onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="space-y-1"><Label>{tr("عدد المقاعد")}</Label><Input type="number" min={1} max={99} value={form.seats} disabled={readOnly} onChange={(e) => setForm({ ...form, seats: e.target.value })} /></div>
              <div className="space-y-1"><Label>{tr("الشكل")}</Label>{shapeSelect(form.shape, (value) => setForm({ ...form, shape: value }), readOnly)}</div>
              <div className="space-y-1"><Label>{tr("الترتيب")}</Label><Input type="number" min={0} value={form.sort_order} disabled={readOnly} onChange={(e) => setForm({ ...form, sort_order: e.target.value })} /></div>
              <div className="col-span-2 space-y-1"><Label>{tr("ملاحظات")}</Label><Textarea rows={2} value={form.notes} disabled={readOnly} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
              <div className="col-span-2 flex items-center gap-2"><Switch checked={form.active} disabled={readOnly} onCheckedChange={(value) => setForm({ ...form, active: value })} /><Label>{tr("نشطة")}</Label></div>
            </div>
          )}
          {formError && <div className="rounded-md bg-red-50 p-2 text-sm text-red-700">{formError}</div>}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => void close()}>{tr("إغلاق")}</Button>
            {!readOnly && <Button onClick={saveForm} disabled={saving}>{saving && <Loader2 className="me-1 h-4 w-4 animate-spin" />}{tr("حفظ")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={bulk !== null} onOpenChange={(value) => { if (!value) void close() }}>
        <DialogContent dir={appDir()} className="max-h-[calc(100%-1.5rem)] w-[calc(100vw-1.5rem)] max-w-md overflow-y-auto">
          <DialogHeader><DialogTitle>{tr("إضافة مجموعة طاولات")}</DialogTitle></DialogHeader>
          {bulk && (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 space-y-1"><Label>{tr("الموقع *")}</Label>{locationSelect(bulk.location_id, (value) => setBulk({ ...bulk, location_id: value }))}</div>
              <div className="col-span-2 space-y-1"><Label>{tr("بادئة الاسم")}</Label><Input value={bulk.prefix} onChange={(e) => setBulk({ ...bulk, prefix: e.target.value })} placeholder={tr("طاولة")} /></div>
              <div className="space-y-1"><Label>{tr("من رقم")}</Label><Input type="number" min={1} value={bulk.from} onChange={(e) => setBulk({ ...bulk, from: e.target.value })} /></div>
              <div className="space-y-1"><Label>{tr("إلى رقم")}</Label><Input type="number" min={1} value={bulk.to} onChange={(e) => setBulk({ ...bulk, to: e.target.value })} /></div>
              <div className="space-y-1"><Label>{tr("عدد المقاعد")}</Label><Input type="number" min={1} value={bulk.seats} onChange={(e) => setBulk({ ...bulk, seats: e.target.value })} /></div>
              <div className="space-y-1"><Label>{tr("الشكل")}</Label>{shapeSelect(bulk.shape, (value) => setBulk({ ...bulk, shape: value }))}</div>
              <p className="col-span-2 text-xs text-muted-foreground">{tr("مثال: \"")}{bulk.prefix || tr("طاولة")} {bulk.from}{tr("\" حتى \"")}{bulk.prefix || tr("طاولة")} {bulk.to}{tr("\". الأسماء الموجودة مسبقاً تُتخطّى.")}</p>
            </div>
          )}
          {formError && <div className="rounded-md bg-red-50 p-2 text-sm text-red-700">{formError}</div>}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => void close()}>{tr("إغلاق")}</Button>
            <Button onClick={saveBulk} disabled={saving}>{saving && <Loader2 className="me-1 h-4 w-4 animate-spin" />}{tr("إضافة")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={qrTable !== null} onOpenChange={(value) => { if (!value) setQrTable(null) }}>
        <DialogContent dir={appDir()} className="w-[calc(100vw-1rem)] max-w-sm">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><QrCode className="h-5 w-5 text-[#1f5f8b]" />{tr("QR الطلب الذاتي — طاولة {0}", qrTable?.row.name || "")}</DialogTitle></DialogHeader>
          {qrError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{qrError}</p>}
          {qrTable?.qr && !qrTable.qr.guest_ordering && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{tr("الطلب الذاتي غير مفعّل لهذا الموقع — فعّله من شاشة المواقع ليعمل الرمز")}</p>}
          <div className="grid place-items-center rounded-xl border bg-white p-3">
            {qrTable?.image ? <img src={qrTable.image} alt="" className="h-56 w-56" /> : <Loader2 className="my-20 h-6 w-6 animate-spin text-primary" />}
          </div>
          {qrTable?.qr && (
            <div className="flex items-center gap-2">
              <Input readOnly value={tableQrUrl(qrTable.qr.path)} dir="ltr" className="text-xs" onFocus={(event) => event.currentTarget.select()} />
              <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(tableQrUrl(qrTable.qr!.path))} title={tr("نسخ الرابط")}><Copy className="h-4 w-4" /></Button>
              <Button size="sm" variant="outline" onClick={() => window.open(tableQrUrl(qrTable.qr!.path), "_blank", "noopener")} title={tr("فتح للتجربة")}><ExternalLink className="h-4 w-4" /></Button>
            </div>
          )}
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            {canUpdate && <Button variant="outline" disabled={qrBusy || !qrTable} className="text-rose-700" onClick={() => { if (!qrTable) return; void confirmYesNo(tr("سيتوقف الرمز المطبوع حالياً على هذه الطاولة عن العمل. هل تريد إنشاء رمز جديد؟")).then((ok) => { if (ok) void openQr(qrTable.row, true) }) }}>{tr("رمز جديد")}</Button>}
            <Button disabled={qrBusy || !qrTable?.qr} className="gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90" onClick={() => { if (qrTable?.qr) void printTableQrCards([qrTable.qr]).catch((err) => setQrError(err instanceof Error ? tr(err.message) : String(err))) }}><Printer className="h-4 w-4" />{tr("طباعة البطاقة")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
