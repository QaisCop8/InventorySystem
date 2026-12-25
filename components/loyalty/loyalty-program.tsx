"use client"

// نظام النقاط الذهبية (lib/loyalty.ts): الأعضاء وكشف نقاطهم وتعديلها، إعدادات الكسب/الصرف/الانتهاء/المستويات/SMS، والتقارير.
// الكسب والصرف أنفسهم من الكاشير والمطعم (زر «عضو النقاط الذهبية» وطريقة الدفع «النقاط الذهبية») وفواتير المبيعات للعملاء المرتبطين.
import { useCallback, useEffect, useMemo, useState } from "react"
import { Award, Coins, CreditCard, Crown, Gift, Loader2, Pencil, Plus, RefreshCw, Save, Search, Settings2, Trash2, UserPlus, Users } from "lucide-react"
import { tr, appDir } from "@/lib/i18n"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { VoucherListHero } from "@/components/common/voucher-list-shell"
import { ReportGrid, type ReportGridColumn } from "@/components/reports/report-grid"
import AutoCompleteAccount from "@/components/customer/auto-complete-account"
import ProductSearchPopup from "@/components/products/ProductSearchPopup"
import { confirmYesNo } from "@/components/ui/confirm-host"
import { ReportMultiChoice } from "@/components/reports/account-statement-report"
import { useTransactionPermission } from "@/components/auth/transaction-access-gate"
import { LoyaltyCardShare } from "@/components/loyalty/loyalty-card-share"

type Tier = { name: string; min_spend: number; multiplier: number }
type Settings = {
  enabled: boolean; program_name: string; earn_amount: number; earn_points: number; point_value: number; min_redeem_points: number
  max_redeem_percent: number; expiry_months: number; expense_account_id: number | null; earn_on_sales_invoices: boolean; signup_points: number
  excluded_product_ids: number[]; excluded_category_ids: number[]; category_rates: CategoryRate[]; tiers: Tier[]; sms_on_earn: boolean; sms_template: string
}
/** نسبة كسب خاصة لمجموعة أصناف: percent من قيمة السطر تعود للعضو نقاطاً (lib/loyalty.ts voucherEarn) */
type CategoryRate = { category_ids: number[]; percent: number }
type Member = { id: number; phone: string; card_number: string; name: string; account_id: number | null; account_name: string | null; birth_date: string | null; points_balance: number; status: number; notes: string; created_at?: string; last_activity?: string | null }
type MemberDetail = Member & { value: number; tier: string; multiplier: number; spend_12m: number; next_tier: { name: string; remaining: number } | null; expiring_soon: { points: number; first_date: string } | null }
type LedgerRow = { id: number; kind: string; kind_label: string; points: number; amount: number; balance_after: number; vch_code: string | null; expires_at: string | null; note: string; created_at: string; created_by_name: string | null }

const fmt = (value: number, digits = 2) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 })
const TABS = [
  { key: "members", label: "الأعضاء", icon: Users },
  { key: "settings", label: "الإعدادات", icon: Settings2 },
  { key: "reports", label: "التقارير", icon: Award },
] as const

async function api<T = any>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(String(body?.error || tr("تعذر تنفيذ العملية")))
  return body as T
}

export default function LoyaltyProgram() {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("members")
  const can = useTransactionPermission()
  const canCreate = can("loyalty", "create", true)
  const canUpdate = can("loyalty", "update", true)
  const canDelete = can("loyalty", "delete", true)
  const [newMember, setNewMember] = useState(0)
  return (
    <div dir={appDir()} className="space-y-4 p-4">
      <VoucherListHero title={tr("نظام النقاط الذهبية")} icon={Crown} category={tr("الكاشير والمطاعم")}
        subtitle={tr("نقاط للعملاء على كل فاتورة تُصرف كطريقة دفع في الكاشير والمطعم — بمستويات وانتهاء صلاحية ورسائل SMS.")}
        onNew={canCreate ? () => { setTab("members"); setNewMember((n) => n + 1) } : undefined} addLabel={tr("عضو جديد")} />
      <div className="flex flex-wrap gap-2 border-b pb-2">
        {TABS.map((item) => (
          <button key={item.key} type="button" onClick={() => setTab(item.key)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold transition ${tab === item.key ? "bg-emerald-700 text-white shadow" : "text-slate-600 hover:bg-slate-100"}`}>
            <item.icon className="h-4 w-4" />{tr(item.label)}
          </button>
        ))}
      </div>
      {tab === "members" && <MembersTab canCreate={canCreate} canUpdate={canUpdate} canDelete={canDelete} newSignal={newMember} />}
      {tab === "settings" && <SettingsTab canUpdate={canUpdate} />}
      {tab === "reports" && <ReportsTab />}
    </div>
  )
}

// ───────────────────────── الأعضاء ─────────────────────────

const emptyMember = (): Partial<Member> & { account_label?: string } => ({ name: "", phone: "", card_number: "", account_id: null, birth_date: "", status: 1, notes: "" })

function MembersTab({ canCreate, canUpdate, canDelete, newSignal }: { canCreate: boolean; canUpdate: boolean; canDelete: boolean; newSignal: number }) {
  const { toast } = useToast()
  const [rows, setRows] = useState<Member[]>([])
  const [totals, setTotals] = useState({ members: 0, points: 0 })
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(false)
  const [draft, setDraft] = useState<(Partial<Member> & { account_label?: string }) | null>(null)
  const [saving, setSaving] = useState(false)
  const [detailId, setDetailId] = useState(0)

  const load = useCallback(async (q = "") => {
    setLoading(true)
    try {
      const data = await api(`/api/loyalty/members?q=${encodeURIComponent(q)}`)
      setRows(data.rows || []); setTotals(data.totals || { members: 0, points: 0 })
    } catch (error) { toast({ title: error instanceof Error ? error.message : String(error), variant: "destructive" }) } finally { setLoading(false) }
  }, [toast])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (newSignal && canCreate) setDraft(emptyMember()) }, [newSignal, canCreate])

  const save = async () => {
    if (!draft) return
    setSaving(true)
    try {
      const saved: any = await api("/api/loyalty/members", { method: "POST", body: JSON.stringify(draft) })
      // عضو جديد ⇐ البطاقة الرقمية تُرسل لواتساب تلقائياً (إن كان واتساب مفعّلاً)
      toast({ title: tr("تم حفظ العضو"), description: saved?.card_sent ? tr("أُرسلت البطاقة الرقمية إلى واتساب العضو") : saved?.card_error ? tr("تعذر إرسال البطاقة على واتساب: {0}", saved.card_error) : undefined })
      setDraft(null); void load(query)
    } catch (error) { toast({ title: error instanceof Error ? error.message : String(error), variant: "destructive" }) } finally { setSaving(false) }
  }

  const remove = async (member: Member) => {
    if (!(await confirmYesNo(tr("حذف العضو «{0}» نهائياً؟ (يُسمح فقط إن لم تُسجَّل عليه أي حركة نقاط)", member.name || member.phone)))) return false
    try {
      await api(`/api/loyalty/members/${member.id}`, { method: "DELETE" })
      toast({ title: tr("تم حذف العضو") }); void load(query); return true
    } catch (error) { toast({ title: error instanceof Error ? error.message : String(error), variant: "destructive" }); return false }
  }

  const columns: ReportGridColumn<Member>[] = [
    { key: "name", label: tr("الاسم"), minWidth: 200 },
    { key: "phone", label: tr("الجوال"), minWidth: 130 },
    { key: "card_number", label: tr("رقم البطاقة"), minWidth: 130 },
    { key: "points_balance", label: tr("رصيد النقاط"), type: "number", minWidth: 120, total: true },
    { key: "account_name", label: tr("الحساب المرتبط"), minWidth: 180 },
    { key: "last_activity", label: tr("آخر حركة"), minWidth: 110 },
    { key: "status", label: tr("الحالة"), minWidth: 90, value: (row) => row.status === 1 ? tr("فعال") : tr("موقوف") },
    ...(canDelete ? [{ key: "_delete", label: tr("حذف"), width: 70, minWidth: 70, value: () => "", render: (row: Member) => (
      <span role="button" tabIndex={0} title={tr("حذف العضو")} aria-label={tr("حذف العضو")} onClick={(event) => { event.stopPropagation(); void remove(row) }}
        className="inline-flex h-full w-full cursor-pointer items-center justify-center text-rose-500 hover:text-rose-700"><Trash2 className="h-4 w-4" /></span>
    ) } as ReportGridColumn<Member>] : []),
  ]

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat icon={Users} label={tr("الأعضاء الفعالون")} value={fmt(totals.members, 0)} />
        <Stat icon={Coins} label={tr("مجموع النقاط القائمة")} value={fmt(totals.points)} />
        <div className="flex items-center gap-2 rounded-2xl border bg-white p-3">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void load(query) }} placeholder={tr("بحث بالاسم أو الجوال أو البطاقة")} />
          <Button variant="outline" onClick={() => void load(query)} disabled={loading}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}</Button>
          <Button variant="outline" onClick={() => { setQuery(""); void load("") }} disabled={loading} title={tr("تحديث")} aria-label={tr("تحديث")}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button>
          {canCreate && <Button onClick={() => setDraft(emptyMember())} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800"><UserPlus className="h-4 w-4" /></Button>}
        </div>
      </div>
      <section className="report-results">
        <ReportGrid rows={rows} columns={columns} exportFileName={tr("أعضاء النقاط الذهبية")} height={520} onRowDoubleClick={(row) => setDetailId(row.id)}
          emptyText={loading ? undefined : tr("لا يوجد أعضاء — أضف عضواً أو سجّله من الكاشير")} />
        <p className="px-3 py-2 text-xs text-muted-foreground">{tr("نقر مزدوج على العضو لعرض كشف نقاطه وتعديله")}</p>
      </section>

      <Dialog open={Boolean(draft)} onOpenChange={(open) => { if (!open) setDraft(null) }}>
        <DialogContent dir={appDir()} className="max-w-lg">
          <DialogHeader><DialogTitle>{draft?.id ? tr("تعديل عضو نقاط ذهبية") : tr("عضو نقاط ذهبية جديد")}</DialogTitle>
            <DialogDescription>{tr("رقم الجوال يعرّف العضو في الكاشير والمطعم. رقم البطاقة يُولَّد تلقائياً إن تُرك فارغاً.")}</DialogDescription></DialogHeader>
          {draft && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={tr("الاسم")}><Input value={draft.name || ""} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
              <Field label={tr("الجوال *")}><Input dir="ltr" value={draft.phone || ""} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} placeholder="059xxxxxxx" /></Field>
              <Field label={tr("رقم البطاقة")}><Input dir="ltr" value={draft.card_number || ""} onChange={(e) => setDraft({ ...draft, card_number: e.target.value })} placeholder={tr("تلقائي")} /></Field>
              <Field label={tr("تاريخ الميلاد")}><Input type="date" value={draft.birth_date || ""} onChange={(e) => setDraft({ ...draft, birth_date: e.target.value })} /></Field>
              <div className="space-y-1.5 sm:col-span-2"><Label>{tr("ربط بحساب عميل (اختياري)")}</Label>
                <AutoCompleteAccount label="" value={draft.account_id ? String(draft.account_id) : ""} valueMode="id" onValueChange={() => undefined}
                  onAccountSelect={(account: any) => setDraft((current) => current && ({ ...current, account_id: account ? Number(account.id) : null, account_label: account ? `${account.code} — ${account.name}` : "" }))}
                  showCostCenterButton={false} showCostCenterDialog={false} className="w-full" placeholder={tr("ابحث عن العميل")}
                  requiredTypeValues={[2, 5]} searchAllowedTypeValues={[2, 5]} showTypeFilter={false} showFinancialListFilter={false}
                  notFoundMessage={tr("الحساب غير موجود أو ليس عميلاً — اختر عميلاً")} />
                <p className="text-xs text-slate-500">{draft.account_label || draft.account_name || tr("فواتير المبيعات لهذا العميل تكسب نقاطاً تلقائياً")}</p>
              </div>
              <Field label={tr("الحالة")}>
                <select className="h-10 w-full rounded-md border bg-white px-2 text-sm" value={draft.status ?? 1} onChange={(e) => setDraft({ ...draft, status: Number(e.target.value) })}>
                  <option value={1}>{tr("فعال")}</option><option value={3}>{tr("موقوف")}</option>
                </select>
              </Field>
              <Field label={tr("ملاحظات")} className="sm:col-span-2"><Textarea rows={2} value={draft.notes || ""} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></Field>
              <div className="flex justify-end gap-2 sm:col-span-2">
                <Button variant="outline" onClick={() => setDraft(null)}>{tr("إلغاء")}</Button>
                <Button onClick={() => void save()} disabled={saving} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ")}</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {detailId > 0 && <MemberDetailDialog id={detailId} canUpdate={canUpdate} onDelete={canDelete ? async (member) => { if (await remove(member)) setDetailId(0) } : undefined} onClose={() => setDetailId(0)} onEdit={(member) => { setDetailId(0); setDraft({ ...member }) }} onChanged={() => void load(query)} />}
    </div>
  )
}

function MemberDetailDialog({ id, canUpdate, onDelete, onClose, onEdit, onChanged }: { id: number; canUpdate: boolean; onDelete?: (member: Member) => void; onClose: () => void; onEdit: (member: Member) => void; onChanged: () => void }) {
  const { toast } = useToast()
  const [data, setData] = useState<{ member: MemberDetail; ledger: LedgerRow[] } | null>(null)
  const [adjust, setAdjust] = useState({ points: "", note: "" })
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try { setData(await api(`/api/loyalty/members/${id}`)) } catch (error) { toast({ title: error instanceof Error ? error.message : String(error), variant: "destructive" }); onClose() }
  }, [id, toast, onClose])
  useEffect(() => { void load() }, [load])
  const submitAdjust = async () => {
    setBusy(true)
    try {
      await api(`/api/loyalty/members/${id}`, { method: "POST", body: JSON.stringify({ points: Number(adjust.points), note: adjust.note }) })
      setAdjust({ points: "", note: "" }); toast({ title: tr("تم تعديل النقاط") }); void load(); onChanged()
    } catch (error) { toast({ title: error instanceof Error ? error.message : String(error), variant: "destructive" }) } finally { setBusy(false) }
  }
  const member = data?.member
  const columns: ReportGridColumn<LedgerRow>[] = [
    { key: "created_at", label: tr("التاريخ"), minWidth: 130 },
    { key: "kind_label", label: tr("الحركة"), minWidth: 110 },
    { key: "points", label: tr("النقاط"), type: "number", minWidth: 90 },
    { key: "balance_after", label: tr("الرصيد بعدها"), type: "number", minWidth: 100 },
    { key: "amount", label: tr("المبلغ"), type: "number", minWidth: 100 },
    { key: "vch_code", label: tr("الفاتورة"), minWidth: 120 },
    { key: "expires_at", label: tr("تنتهي في"), minWidth: 100 },
    { key: "note", label: tr("ملاحظة"), minWidth: 160 },
    { key: "created_by_name", label: tr("المستخدم"), minWidth: 110 },
  ]
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent dir={appDir()} className="flex max-h-[92dvh] w-[min(1000px,calc(100%-1.5rem))] max-w-none flex-col gap-3 overflow-y-auto sm:max-w-none">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Crown className="h-5 w-5 text-amber-500" />{member ? (member.name || member.phone) : tr("عضو النقاط الذهبية")}</DialogTitle>
          <DialogDescription>{member ? `${member.phone} · ${tr("بطاقة")} ${member.card_number}` : ""}</DialogDescription></DialogHeader>
        {!member ? <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-emerald-700" /></div> : (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <Stat icon={Coins} label={tr("رصيد النقاط")} value={fmt(member.points_balance)} hint={`${tr("قيمتها")} ${fmt(member.value)}`} />
              <Stat icon={Crown} label={tr("المستوى")} value={member.tier || "—"} hint={member.next_tier ? tr("باقي {0} للمستوى {1}", fmt(member.next_tier.remaining), member.next_tier.name) : `×${member.multiplier}`} />
              <Stat icon={Gift} label={tr("مشتريات 12 شهراً")} value={fmt(member.spend_12m)} />
              <Stat icon={RefreshCw} label={tr("تنتهي خلال 30 يوماً")} value={member.expiring_soon ? fmt(member.expiring_soon.points) : "0"} hint={member.expiring_soon?.first_date || ""} />
            </div>
            <details className="rounded-xl border border-amber-200 bg-amber-50/40 p-3">
              <summary className="flex cursor-pointer items-center gap-2 font-bold text-amber-900"><CreditCard className="h-4 w-4" />{tr("البطاقة الرقمية — إرسال للعميل")}</summary>
              <div className="pt-3"><LoyaltyCardShare memberId={member.id} canRenew={canUpdate} /></div>
            </details>
            {canUpdate && (
              <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-slate-50 p-3">
                <Field label={tr("تعديل يدوي (+ إضافة / − خصم)")}><Input dir="ltr" type="number" className="w-36" value={adjust.points} onChange={(e) => setAdjust({ ...adjust, points: e.target.value })} /></Field>
                <Field label={tr("السبب *")} className="min-w-56 flex-1"><Input value={adjust.note} onChange={(e) => setAdjust({ ...adjust, note: e.target.value })} /></Field>
                <Button onClick={() => void submitAdjust()} disabled={busy || !Number(adjust.points) || !adjust.note.trim()} className="bg-emerald-700 text-white hover:bg-emerald-800">{tr("تنفيذ")}</Button>
                <Button variant="outline" onClick={() => onEdit(member)} className="gap-1"><Pencil className="h-4 w-4" />{tr("تعديل البيانات")}</Button>
              </div>
            )}
            {onDelete && <div className="flex justify-end"><Button variant="outline" onClick={() => onDelete(member)} className="gap-1 border-rose-200 text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" />{tr("حذف العضو")}</Button></div>}
            <ReportGrid rows={data.ledger} columns={columns} height={360} exportFileName={`${tr("كشف نقاط")} ${member.phone}`} emptyText={tr("لا توجد حركات")} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── الإعدادات ─────────────────────────

function SettingsTab({ canUpdate }: { canUpdate: boolean }) {
  const { toast } = useToast()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [accountLabel, setAccountLabel] = useState("")
  const [products, setProducts] = useState<{ id: number; name: string }[]>([])
  const [groups, setGroups] = useState<{ id: number; name: string }[]>([])
  const [picker, setPicker] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    api("/api/loyalty/settings").then((data) => {
      setSettings(data.settings); setProducts(data.excluded_products || []); setGroups(data.groups || [])
      setAccountLabel(data.expense_account ? `${data.expense_account.code} — ${data.expense_account.name}` : "")
    }).catch((error) => toast({ title: error instanceof Error ? error.message : String(error), variant: "destructive" }))
  }, [toast])
  if (!settings) return <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-emerald-700" /></div>
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setSettings({ ...settings, [key]: value })
  const numberField = (key: keyof Settings, label: string, hint?: string) => (
    <Field label={label} hint={hint}><Input dir="ltr" type="number" min={0} step="any" value={String(settings[key] ?? "")} onChange={(e) => set(key, Number(e.target.value) as never)} disabled={!canUpdate} /></Field>
  )
  const save = async () => {
    // التحقق عند الحفظ (زر الحفظ يبقى مفعلاً)
    const rates = settings.category_rates || []
    if (rates.some((rate) => !rate.category_ids?.length)) { toast({ title: tr("اختر المجموعات في كل سطر من نسب الكسب حسب المجموعة، أو احذف السطر"), variant: "destructive" }); return }
    if (rates.some((rate) => !(rate.percent >= 0 && rate.percent <= 100))) { toast({ title: tr("نسبة الكسب للمجموعة يجب أن تكون بين 0 و 100"), variant: "destructive" }); return }
    if (rates.length && !(settings.point_value > 0)) { toast({ title: tr("حدد «قيمة النقطة» في الصرف حتى تُحسب نسب الكسب حسب المجموعة"), variant: "destructive" }); return }
    setSaving(true)
    try {
      const data = await api("/api/loyalty/settings", { method: "POST", body: JSON.stringify({ settings }) })
      setSettings(data.settings); toast({ title: tr("تم حفظ إعدادات النقاط الذهبية") })
    } catch (error) { toast({ title: error instanceof Error ? error.message : String(error), variant: "destructive" }) } finally { setSaving(false) }
  }
  const example = settings.earn_amount > 0 ? (100 / settings.earn_amount) * settings.earn_points : 0
  const rates = settings.category_rates || []
  // القاعدة العامة كنسبة: نقاط كل 100 × قيمة النقطة
  const generalPercent = example * (settings.point_value || 0)
  const setRate = (index: number, patch: Partial<CategoryRate>) => set("category_rates", rates.map((rate, i) => i === index ? { ...rate, ...patch } : rate))
  return (
    <div className="space-y-4">
      <Card title={tr("تفعيل البرنامج")}>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm font-bold"><Switch checked={settings.enabled} onCheckedChange={(value) => set("enabled", value)} disabled={!canUpdate} />{tr("برنامج النقاط الذهبية مفعل")}</label>
          <Field label={tr("اسم البرنامج (يظهر للعميل)")} className="min-w-60"><Input value={settings.program_name} onChange={(e) => set("program_name", e.target.value)} disabled={!canUpdate} /></Field>
        </div>
      </Card>
      <Card title={tr("الكسب")} hint={tr("مثال بالإعدادات الحالية: فاتورة بقيمة 100 ⇐ {0} نقطة (قبل مضاعف المستوى)", fmt(example))}>
        <div className="grid gap-3 sm:grid-cols-4">
          {numberField("earn_amount", tr("كل مبلغ"), tr("من قيمة الفاتورة بعد الخصومات"))}
          {numberField("earn_points", tr("يساوي نقاط"))}
          {numberField("signup_points", tr("نقاط ترحيبية عند التسجيل"))}
          {numberField("expiry_months", tr("صلاحية النقاط (شهور)"), tr("0 = لا تنتهي"))}
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm"><Switch checked={settings.earn_on_sales_invoices} onCheckedChange={(value) => set("earn_on_sales_invoices", value)} disabled={!canUpdate} />{tr("فواتير المبيعات العادية تكسب نقاطاً للعملاء المرتبطين بعضو")}</label>
      </Card>
      <Card title={tr("الصرف")} hint={tr("الصرف طريقة دفع «النقاط الذهبية» في الكاشير والمطعم؛ القيد: مدين حساب المصروف ودائن المبيعات.")}>
        <div className="grid gap-3 sm:grid-cols-4">
          {numberField("point_value", tr("قيمة النقطة"), tr("بعملة نقطة البيع"))}
          {numberField("min_redeem_points", tr("أقل نقاط للصرف"))}
          {numberField("max_redeem_percent", tr("أعلى نسبة من الفاتورة %"))}
          <div className="space-y-1.5"><Label>{tr("حساب مصروف النقاط الذهبية *")}</Label>
            <AutoCompleteAccount label="" value={settings.expense_account_id ? String(settings.expense_account_id) : ""} valueMode="id" onValueChange={() => undefined}
              onAccountSelect={(account: any) => { set("expense_account_id", account ? Number(account.id) : null); setAccountLabel(account ? `${account.code} — ${account.name}` : "") }}
              showCostCenterButton={false} className="w-full" placeholder={tr("ابحث عن الحساب")} />
            {accountLabel && <p className="text-xs text-slate-500">{accountLabel}</p>}
          </div>
        </div>
      </Card>
      <Card title={tr("المستويات")} hint={tr("حسب مشتريات العضو في آخر 12 شهراً؛ المضاعف يضرب نقاط الكسب.")}>
        <div className="space-y-2">
          {settings.tiers.map((tier, index) => (
            <div key={index} className="flex flex-wrap items-end gap-2">
              <Field label={tr("المستوى")}><Input className="w-40" value={tier.name} onChange={(e) => set("tiers", settings.tiers.map((t, i) => i === index ? { ...t, name: e.target.value } : t))} disabled={!canUpdate} /></Field>
              <Field label={tr("من مشتريات")}><Input dir="ltr" type="number" className="w-32" value={tier.min_spend} onChange={(e) => set("tiers", settings.tiers.map((t, i) => i === index ? { ...t, min_spend: Number(e.target.value) } : t))} disabled={!canUpdate} /></Field>
              <Field label={tr("مضاعف النقاط")}><Input dir="ltr" type="number" step="0.1" className="w-28" value={tier.multiplier} onChange={(e) => set("tiers", settings.tiers.map((t, i) => i === index ? { ...t, multiplier: Number(e.target.value) } : t))} disabled={!canUpdate} /></Field>
              {canUpdate && <Button variant="ghost" size="icon" onClick={() => set("tiers", settings.tiers.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
            </div>
          ))}
          {canUpdate && <Button variant="outline" size="sm" onClick={() => set("tiers", [...settings.tiers, { name: "", min_spend: 0, multiplier: 1 }])} className="gap-1"><Plus className="h-4 w-4" />{tr("إضافة مستوى")}</Button>}
        </div>
      </Card>
      <Card title={tr("نسب الكسب حسب مجموعة الأصناف")}
        hint={tr("النسبة من قيمة أصناف المجموعة تعود للعضو نقاطاً بقيمتها (مثال: المشروبات 10% ⇐ مشروبات بـ 100 تكسب نقاطاً قيمتها 10). المجموعة الرئيسية تشمل كل أصنافها. المجموعات بدون نسبة تتبع القاعدة العامة ({0}%)، ويُطبَّق مضاعف المستوى على الكل.", fmt(generalPercent))}>
        <div className="space-y-2">
          {rates.map((rate, index) => {
            const used = new Set(rates.filter((_, i) => i !== index).flatMap((r) => r.category_ids))
            const points = settings.point_value > 0 ? (100 * (rate.percent || 0) / 100) / settings.point_value : 0
            return (
              <div key={index} className="flex flex-wrap items-end gap-2 rounded-xl border bg-slate-50/60 p-2">
                <div className={`min-w-72 flex-1 ${canUpdate ? "" : "pointer-events-none opacity-60"}`}>
                  <ReportMultiChoice label={tr("المجموعات")} placeholder={tr("اختر المجموعات")} options={groups.filter((group) => !used.has(group.id))} selected={rate.category_ids}
                    onChange={(ids) => setSettings({ ...settings, category_rates: rates.map((r, i) => i === index ? { ...r, category_ids: ids } : r), excluded_category_ids: settings.excluded_category_ids.filter((g) => !ids.includes(g)) })} />
                  {rate.category_ids.length > 0 && <p className="mt-1 text-xs text-slate-600">{groups.filter((group) => rate.category_ids.includes(group.id)).map((group) => group.name).join("، ")}</p>}
                </div>
                <Field label={tr("نسبة الكسب %")}><Input dir="ltr" type="number" min={0} max={100} step="any" className="w-28" value={rate.percent} onChange={(e) => setRate(index, { percent: Number(e.target.value) })} disabled={!canUpdate} /></Field>
                <span className="pb-2 text-xs text-slate-500">{settings.point_value > 0 ? tr("مشتريات بـ 100 ⇐ {0} نقطة", fmt(points)) : tr("حدد قيمة النقطة أولاً")}</span>
                {canUpdate && <Button variant="ghost" size="icon" onClick={() => set("category_rates", rates.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4 text-rose-600" /></Button>}
              </div>
            )
          })}
          {!rates.length && <p className="text-xs text-muted-foreground">{tr("لا توجد نسب خاصة؛ كل المجموعات تتبع القاعدة العامة")}</p>}
          {canUpdate && <Button variant="outline" size="sm" onClick={() => set("category_rates", [...rates, { category_ids: [], percent: 0 }])} className="gap-1"><Plus className="h-4 w-4" />{tr("إضافة نسبة لمجموعة")}</Button>}
        </div>
      </Card>
      <Card title={tr("المستثنى من الكسب")}>
        <div className="space-y-3">
          <div>
            <Label>{tr("مجموعات أصناف")}</Label>
            <div className="mt-1 flex flex-wrap gap-2">
              {groups.map((group) => {
                const on = settings.excluded_category_ids.includes(group.id)
                // استثناء مجموعة يلغي نسبتها الخاصة
                return <button key={group.id} type="button" disabled={!canUpdate} onClick={() => setSettings(on
                  ? { ...settings, excluded_category_ids: settings.excluded_category_ids.filter((id) => id !== group.id) }
                  : { ...settings, excluded_category_ids: [...settings.excluded_category_ids, group.id], category_rates: rates.map((rate) => ({ ...rate, category_ids: rate.category_ids.filter((id) => id !== group.id) })).filter((rate) => rate.category_ids.length) })}
                  className={`rounded-full border px-3 py-1 text-xs ${on ? "border-rose-300 bg-rose-50 font-bold text-rose-700" : "bg-white text-slate-600"}`}>{group.name}</button>
              })}
              {!groups.length && <span className="text-xs text-muted-foreground">{tr("لا توجد مجموعات")}</span>}
            </div>
          </div>
          <div>
            <Label>{tr("أصناف")}</Label>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {products.map((product) => (
                <span key={product.id} className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs text-rose-700">{product.name}
                  {canUpdate && <button type="button" onClick={() => { setProducts(products.filter((p) => p.id !== product.id)); set("excluded_product_ids", settings.excluded_product_ids.filter((id) => id !== product.id)) }}>×</button>}
                </span>
              ))}
              {canUpdate && <Button variant="outline" size="sm" onClick={() => setPicker(true)} className="gap-1"><Plus className="h-4 w-4" />{tr("إضافة صنف")}</Button>}
            </div>
          </div>
        </div>
        <ProductSearchPopup open={picker} onClose={() => setPicker(false)} title={tr("اختر الصنف")} onSelect={(picked: any) => {
          const list = (Array.isArray(picked) ? picked : [picked]).filter(Boolean).map((p: any) => ({ id: Number(p.id), name: String(p.name || p.product_name || p.id) }))
          const fresh = list.filter((p) => !settings.excluded_product_ids.includes(p.id))
          setProducts([...products, ...fresh]); set("excluded_product_ids", [...settings.excluded_product_ids, ...fresh.map((p) => p.id)]); setPicker(false)
        }} />
      </Card>
      <Card title={tr("رسالة SMS بعد الكسب")} hint={tr("تستخدم إعدادات SMS في النظام. المتغيرات: [CustomerName] [Points] [Balance] [Value] [CompanyName] [CardNumber]")}>
        <label className="mb-2 flex items-center gap-2 text-sm"><Switch checked={settings.sms_on_earn} onCheckedChange={(value) => set("sms_on_earn", value)} disabled={!canUpdate} />{tr("إرسال رسالة للعضو عند كسب نقاط")}</label>
        <Textarea rows={2} value={settings.sms_template} onChange={(e) => set("sms_template", e.target.value)} disabled={!canUpdate} />
      </Card>
      {canUpdate && <div className="flex justify-end"><Button onClick={() => void save()} disabled={saving} className="min-w-40 gap-1 bg-emerald-700 text-white hover:bg-emerald-800">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{tr("حفظ الإعدادات")}</Button></div>}
    </div>
  )
}

// ───────────────────────── التقارير ─────────────────────────

const REPORT_VIEWS = [
  { key: "summary", label: "ملخص البرنامج" },
  { key: "balances", label: "أرصدة الأعضاء" },
  { key: "movements", label: "حركات النقاط" },
  { key: "expiring", label: "نقاط قاربت على الانتهاء" },
] as const

function ReportsTab() {
  const { toast } = useToast()
  const today = new Date().toISOString().slice(0, 10)
  const [view, setView] = useState<(typeof REPORT_VIEWS)[number]["key"]>("summary")
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`)
  const [to, setTo] = useState(today)
  const [days, setDays] = useState(30)
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const run = useCallback(async () => {
    setLoading(true)
    try { setData(await api(`/api/loyalty/reports?view=${view}&from=${from}&to=${to}&days=${days}`)) }
    catch (error) { toast({ title: error instanceof Error ? error.message : String(error), variant: "destructive" }) } finally { setLoading(false) }
  }, [view, from, to, days, toast])
  useEffect(() => { setData(null); void run() }, [view]) // eslint-disable-line react-hooks/exhaustive-deps

  const columns = useMemo<ReportGridColumn[]>(() => {
    if (view === "balances") return [
      { key: "name", label: tr("الاسم"), minWidth: 180 }, { key: "phone", label: tr("الجوال"), minWidth: 120 }, { key: "card_number", label: tr("البطاقة"), minWidth: 120 },
      { key: "tier", label: tr("المستوى"), minWidth: 90 }, { key: "points_balance", label: tr("النقاط"), type: "number", minWidth: 100, total: true },
      { key: "value", label: tr("القيمة"), type: "number", minWidth: 100, total: true }, { key: "spend_12m", label: tr("مشتريات 12 شهراً"), type: "number", minWidth: 130, total: true },
      { key: "last_activity", label: tr("آخر حركة"), minWidth: 110 }, { key: "account_name", label: tr("الحساب"), minWidth: 160 },
    ]
    if (view === "movements") return [
      { key: "created_at", label: tr("التاريخ"), minWidth: 130 }, { key: "name", label: tr("العضو"), minWidth: 160 }, { key: "phone", label: tr("الجوال"), minWidth: 120 },
      { key: "kind_label", label: tr("الحركة"), minWidth: 110 }, { key: "points", label: tr("النقاط"), type: "number", minWidth: 90, total: true },
      { key: "amount", label: tr("المبلغ"), type: "number", minWidth: 100 }, { key: "balance_after", label: tr("الرصيد بعدها"), type: "number", minWidth: 100 },
      { key: "vch_code", label: tr("الفاتورة"), minWidth: 120 }, { key: "branch_name", label: tr("الفرع"), minWidth: 120 }, { key: "note", label: tr("ملاحظة"), minWidth: 160 },
    ]
    if (view === "expiring") return [
      { key: "name", label: tr("الاسم"), minWidth: 180 }, { key: "phone", label: tr("الجوال"), minWidth: 120 }, { key: "points_balance", label: tr("الرصيد"), type: "number", minWidth: 100 },
      { key: "expiring", label: tr("تنتهي"), type: "number", minWidth: 100, total: true }, { key: "value", label: tr("قيمتها"), type: "number", minWidth: 100, total: true },
      { key: "first_date", label: tr("أول تاريخ انتهاء"), minWidth: 120 },
    ]
    return []
  }, [view])

  return (
    <div className="space-y-3">
      <div className="report-filters flex flex-wrap items-end gap-3 rounded-2xl border bg-white p-3">
        <Field label={tr("التقرير")}>
          <select className="h-10 rounded-md border bg-white px-2 text-sm" value={view} onChange={(e) => setView(e.target.value as typeof view)}>
            {REPORT_VIEWS.map((item) => <option key={item.key} value={item.key}>{tr(item.label)}</option>)}
          </select>
        </Field>
        {(view === "summary" || view === "movements") && <>
          <Field label={tr("من تاريخ")}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={tr("إلى تاريخ")}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </>}
        {view === "expiring" && <Field label={tr("خلال (يوم)")}><Input dir="ltr" type="number" className="w-24" value={days} onChange={(e) => setDays(Number(e.target.value) || 30)} /></Field>}
        <Button data-report-apply onClick={() => void run()} disabled={loading} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{tr("عرض النتائج")}</Button>
      </div>
      {view === "summary" && data && !data.rows && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat icon={Users} label={tr("الأعضاء الفعالون")} value={fmt(data.members?.active, 0)} hint={tr("انضم في الفترة: {0}", fmt(data.members?.joined, 0))} />
            <Stat icon={Coins} label={tr("نقاط قائمة (التزام)")} value={fmt(data.members?.points)} hint={`${tr("قيمتها")} ${fmt(data.liability)}`} />
            <Stat icon={Gift} label={tr("نقاط مكتسبة في الفترة")} value={fmt(data.earned)} hint={tr("على مبيعات {0}", fmt(data.sales_base))} />
            <Stat icon={Award} label={tr("نقاط مصروفة في الفترة")} value={fmt(data.redeemed)} hint={tr("بقيمة {0} ({1}% من المبيعات)", fmt(data.redeemed_value), fmt(data.cost_percent))} />
            <Stat icon={RefreshCw} label={tr("نقاط منتهية")} value={fmt(data.expired)} />
            <Stat icon={Pencil} label={tr("تعديلات يدوية")} value={fmt(data.adjusted)} />
          </div>
          <section className="report-results">
            <h3 className="px-3 pt-3 text-sm font-bold">{tr("آخر 12 شهراً")}</h3>
            <ReportGrid rows={data.by_month || []} height={300} exportFileName={tr("النقاط الذهبية شهرياً")} columns={[
              { key: "month", label: tr("الشهر"), minWidth: 100 }, { key: "earned", label: tr("مكتسبة"), type: "number", minWidth: 110, total: true },
              { key: "redeemed", label: tr("مصروفة"), type: "number", minWidth: 110, total: true }, { key: "expired", label: tr("منتهية"), type: "number", minWidth: 110, total: true },
            ]} />
          </section>
          <section className="report-results">
            <h3 className="px-3 pt-3 text-sm font-bold">{tr("أعلى 10 أعضاء مشتريات في الفترة")}</h3>
            <ReportGrid rows={data.top || []} height={300} exportFileName={tr("أعلى الأعضاء")} columns={[
              { key: "name", label: tr("الاسم"), minWidth: 180 }, { key: "phone", label: tr("الجوال"), minWidth: 120 },
              { key: "spend", label: tr("المشتريات"), type: "number", minWidth: 120, total: true }, { key: "visits", label: tr("عدد الفواتير"), type: "number", minWidth: 100, total: true, decimals: 0 },
            ]} />
          </section>
        </div>
      )}
      {view !== "summary" && (
        <section className="report-results">
          <ReportGrid rows={data?.rows || []} columns={columns} exportFileName={tr(REPORT_VIEWS.find((item) => item.key === view)?.label || "")} emptyText={loading ? undefined : tr("لا توجد بيانات")} />
        </section>
      )}
    </div>
  )
}

// ───────────────────────── عناصر مشتركة ─────────────────────────

function Field({ label, hint, className = "", children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return <div className={`space-y-1.5 ${className}`}><Label>{label}</Label>{children}{hint && <p className="text-xs text-slate-500">{hint}</p>}</div>
}

function Card({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-white p-4 shadow-sm">
      <h3 className="mb-1 text-sm font-extrabold text-emerald-800">{title}</h3>
      {hint && <p className="mb-3 whitespace-normal break-words text-xs leading-5 text-slate-500">{hint}</p>}
      {children}
    </section>
  )
}

function Stat({ icon: Icon, label, value, hint }: { icon: typeof Coins; label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border bg-white p-3 shadow-sm">
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><Icon className="h-5 w-5" /></div>
      <div className="min-w-0">
        <p className="text-xs text-slate-500">{label}</p>
        <p className="text-lg font-extrabold tabular-nums text-slate-800">{value}</p>
        {hint && <p className="truncate text-[11px] text-slate-500">{hint}</p>}
      </div>
    </div>
  )
}
