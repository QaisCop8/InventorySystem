"use client"

import { tr, appDir } from "@/lib/i18n"
import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertTriangle, CheckCircle2, EyeOff, Lock, RefreshCw, RotateCcw, Search, Send, XCircle,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import ConfirmDialogYesNo from "@/components/ui/ConfirmDialogYesNo"
import { VoucherListHero, VoucherStats } from "@/components/common/voucher-list-shell"
import { useToast } from "@/hooks/use-toast"
import {
  CountHead, HeaderButton, PostDialog, SESSION_STATUS, STATUS, api, dateOnly, lotLabel, money, openVoucher, partsLabel, qty,
  type CountDetail, type CountSummary,
} from "@/components/inventory/stock-counts"

// اعتماد الجرد — مراجعة وثيقة جرد بكل جلساتها وترحيل الفروقات:
//   • كمية كل سطر (صنف/دفعة/مقاس) = مجموع ما عدّته كل الجلسات (مستخدم1 + مستخدم2 لنفس الصنف).
//   • الاعتماد ممنوع ما دامت جلسة مفتوحة ⇐ "يجب انهاء الجرد للجلسة رقم - N".
//   • من له صلاحية ترحيل الجرد يستطيع إنهاء/إعادة فتح/إلغاء جلسة مستخدم آخر من هنا.

export default function StockCountApproval() {
  const [openId, setOpenId] = useState<number | null>(null)
  return openId ? <ApprovalDetail countId={openId} onBack={() => setOpenId(null)} /> : <ApprovalList onOpen={setOpenId} />
}

function ApprovalList({ onOpen }: { onOpen: (id: number) => void }) {
  const { toast } = useToast()
  const [rows, setRows] = useState<CountSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<"pending" | "posted">("pending")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setRows(await api<CountSummary[]>("/api/stock-counts?status=0"))
    } catch (error: any) {
      toast({ title: tr("خطأ"), description: error.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }, [toast])
  useEffect(() => { void load() }, [load])

  const visible = rows.filter((row) => (tab === "pending" ? row.status === 1 || row.status === 2 : row.status === 3))
  const ready = rows.filter((row) => (row.status === 1 || row.status === 2) && row.open_sessions === 0 && row.sessions > 0).length
  const blocked = rows.filter((row) => (row.status === 1 || row.status === 2) && row.open_sessions > 0).length

  return (
    <div className="space-y-5" dir={appDir()}>
      <VoucherListHero title={tr("مطابقة الجرد")} category={tr("ادارة الاصناف")}
        subtitle={tr("مراجعة جلسات الجرد وتجميع كمياتها ثم ترحيل الفروقات — بعد إنهاء كل الجلسات")}
        actions={<button type="button" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />{tr("تحديث")}</button>} />

      <VoucherStats stats={[
        { label: tr("جاهزة للاعتماد"), value: ready },
        { label: tr("بجلسات مفتوحة"), value: blocked },
        { label: tr("معتمدة"), value: rows.filter((row) => row.status === 3).length },
      ]} />

      <div className="flex gap-2">
        {([["pending", "بانتظار الاعتماد"], ["posted", "معتمدة"]] as const).map(([value, label]) => (
          <button key={value} type="button" onClick={() => setTab(value)}
            className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${tab === value ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground ring-1 ring-border hover:text-primary"}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className="overflow-x-auto">
          <table className="file-table w-full min-w-[980px] text-sm">
            <thead>
              <tr>
                {["رقم الجرد", "الفرع", "المستودع", "تاريخ القطع", "الحالة", "الجلسات", "المجرود", "أسطر بفروقات", tab === "posted" ? "سندات التسوية" : "الاعتماد", ""].map((header) => (
                  <th key={header}>{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id} className="cursor-pointer" onDoubleClick={() => onOpen(row.id)}>
                  <td className="tabular-nums font-bold text-primary">{row.count_no}{row.blind && <EyeOff className="ms-1 inline h-3.5 w-3.5 text-muted-foreground" aria-label={tr("جرد أعمى")} />}</td>
                  <td>{row.branch_name || "—"}</td>
                  <td className="font-semibold">{row.warehouse_name}</td>
                  <td className="whitespace-nowrap tabular-nums"><span dir="ltr">{dateOnly(row.count_date)}</span></td>
                  <td><span className={`file-state ${STATUS[row.status]?.className}`}>{STATUS[row.status]?.label}</span></td>
                  <td>{row.sessions}</td>
                  <td className="text-xs">{row.counted}/{row.lines}</td>
                  <td>{row.with_difference > 0 ? <span className="font-bold text-[#8a5a00] dark:text-[#e3b04b]">{row.with_difference}</span> : "0"}</td>
                  <td className="text-xs">
                    {tab === "posted" ? (
                      <div className="flex flex-wrap gap-1">
                        {row.out_voucher_id && <button type="button" className="file-state is-late hover:underline" onClick={(event) => { event.stopPropagation(); openVoucher(row.out_voucher_id, 9) }}>{row.out_voucher_code}</button>}
                        {row.in_voucher_id && <button type="button" className="file-state hover:underline" onClick={(event) => { event.stopPropagation(); openVoucher(row.in_voucher_id, 8) }}>{row.in_voucher_code}</button>}
                        {!row.out_voucher_id && !row.in_voucher_id && <span className="text-muted-foreground">—</span>}
                      </div>
                    ) : row.open_sessions > 0 ? (
                      <span className="font-bold text-[#8a5a00] dark:text-[#e3b04b]">{tr("يجب انهاء الجرد للجلسة رقم - ")}{row.open_session_nos}</span>
                    ) : row.sessions > 0 ? (
                      <span className="font-bold text-primary">{tr("جاهز للاعتماد")}</span>
                    ) : <span className="text-muted-foreground">{tr("لا توجد جلسات")}</span>}
                  </td>
                  <td className="text-end"><Button size="sm" variant="outline" className="rounded-lg" onClick={() => onOpen(row.id)}>{tr("فتح")}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && !visible.length && <div className="py-14 text-center text-muted-foreground">{tab === "pending" ? tr("لا توجد وثائق جرد بانتظار الاعتماد") : tr("لا توجد وثائق معتمدة")}</div>}
        </div>
      </div>
    </div>
  )
}

function ApprovalDetail({ countId, onBack }: { countId: number; onBack: () => void }) {
  const { toast } = useToast()
  const [count, setCount] = useState<CountDetail | null>(null)
  const [busy, setBusy] = useState(false)
  const [posting, setPosting] = useState(false)
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<"all" | "difference" | "uncounted">("difference")
  const [confirm, setConfirm] = useState<null | { message: string; run: () => void }>(null)

  const load = useCallback(async () => {
    try {
      setCount(await api<CountDetail>(`/api/stock-counts/${countId}?view=approval`))
    } catch (error: any) {
      toast({ title: tr("خطأ"), description: error.message, variant: "destructive" })
    }
  }, [countId, toast])
  useEffect(() => { void load() }, [load])

  const run = async (action: string, extra: Record<string, any> = {}, success?: string) => {
    setBusy(true)
    try {
      const result = await api(`/api/stock-counts/${countId}`, { method: "PATCH", body: JSON.stringify({ action, ...extra }) })
      if (success || result?.message) toast({ title: tr("تم"), description: result?.message || success })
      await load()
      return result
    } catch (error: any) {
      toast({ title: tr("خطأ"), description: error.message, variant: "destructive" })
      await load()
      return null
    } finally {
      setBusy(false)
    }
  }

  const openSessions = (count?.sessions || []).filter((session) => session.status === 1)
  const activeSessions = (count?.sessions || []).filter((session) => session.status !== 3)
  const editable = count?.status === 1 || count?.status === 2
  const blockMessage = openSessions.map((session) => `يجب انهاء الجرد للجلسة رقم - ${session.session_no}${session.user_name ? ` (${session.user_name})` : ""}`).join("، ")

  const diffOf = (line: CountDetail["lines"][number]) => (line.counted_qty == null ? null : Number(line.counted_qty) - Number(line.system_qty || 0))
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (count?.lines || []).filter((line) => {
      if (term && !`${line.product_code} ${line.product_name} ${line.barcode} ${lotLabel(line)}`.toLowerCase().includes(term)) return false
      const diff = diffOf(line)
      if (filter === "uncounted") return line.counted_qty == null
      if (filter === "difference") return diff != null && Math.abs(diff) > 0.000001
      return true
    })
  }, [count, search, filter])

  const summary = useMemo(() => {
    const lines = count?.lines || []
    let counted = 0, surplusValue = 0, shortageValue = 0, surplusLines = 0, shortageLines = 0
    for (const line of lines) {
      const diff = diffOf(line)
      if (diff == null) continue
      counted++
      if (diff > 0.000001) { surplusLines++; surplusValue += diff * Number(line.unit_cost || 0) }
      if (diff < -0.000001) { shortageLines++; shortageValue += -diff * Number(line.unit_cost || 0) }
    }
    return { total: lines.length, counted, surplusValue, shortageValue, surplusLines, shortageLines }
  }, [count])

  if (!count) return <div className="flex h-64 items-center justify-center text-sm text-muted-foreground" dir={appDir()}>{tr("جاري تحميل الجرد...")}</div>

  const startApprove = () => {
    if (openSessions.length) { toast({ title: tr("لا يمكن الاعتماد"), description: blockMessage, variant: "destructive" }); return }
    if (!activeSessions.length) { toast({ title: tr("لا يمكن الاعتماد"), description: tr("لا توجد جلسات جرد لهذه الوثيقة"), variant: "destructive" }); return }
    setPosting(true)
  }

  const RENDER_LIMIT = 500
  return (
    <div className="space-y-4" dir={appDir()}>
      <CountHead title={tr("مطابقة جرد رقم ")} count={count} onBack={onBack}>
            {editable && (
              <>
                <HeaderButton icon={RefreshCw} label={tr("تحديث الدفترية")} disabled={busy} onClick={() => void run("refresh", {}, "أُعيد احتساب الكميات الدفترية بتاريخ القطع")} />
                {count.status === 2 && <HeaderButton icon={RotateCcw} label={tr("إعادة فتح الجرد")} disabled={busy} onClick={() => void run("reopen", {}, "أُعيد فتح الجرد للعدّ")} />}
                <HeaderButton icon={Send} label={tr("اعتماد وترحيل الفروقات")} primary disabled={busy} onClick={startApprove} />
              </>
            )}
            {count.status === 3 && (
              <>
                {count.out_voucher_id && <HeaderButton icon={Lock} label={tr("سند اخراج {0}", count.out_voucher_code)} onClick={() => openVoucher(count.out_voucher_id, 9)} />}
                {count.in_voucher_id && <HeaderButton icon={Lock} label={tr("سند ادخال {0}", count.in_voucher_code)} onClick={() => openVoucher(count.in_voucher_id, 8)} />}
              </>
            )}
      </CountHead>

      {editable && openSessions.length > 0 && (
        <div className="flex items-start gap-2 border-s-2 border-current ps-3 text-sm font-bold text-[#8a5a00] dark:text-[#e3b04b]">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>{openSessions.map((session) => (
            <div key={session.id}>{tr("يجب انهاء الجرد للجلسة رقم - ")}{session.session_no}{session.user_name ? ` (${session.user_name})` : ""}</div>
          ))}</div>
        </div>
      )}

      {/* الجلسات */}
      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className="px-4 py-2.5 text-sm font-bold">{tr("جلسات الجرد")}</div>
        <div className="overflow-x-auto">
          <table className="file-table w-full min-w-[820px] text-sm">
            <thead>
              <tr>{["رقم الجلسة", "المستخدم", "الحالة", "بدأت", "انتهت", "أسطر مجرودة", "إجمالي الكميات", ""].map((header) => <th key={header}>{header}</th>)}</tr>
            </thead>
            <tbody>
              {count.sessions.map((session) => (
                <tr key={session.id} className={session.status === 3 ? "opacity-50" : ""}>
                  <td className="tabular-nums font-bold">{session.session_no}</td>
                  <td>{session.user_name || "—"}</td>
                  <td><span className={`file-state ${SESSION_STATUS[session.status]?.className}`}>{SESSION_STATUS[session.status]?.label}</span></td>
                  <td className="whitespace-nowrap tabular-nums text-xs"><span dir="ltr">{session.started_at ? String(session.started_at).slice(0, 16).replace("T", " ") : "—"}</span></td>
                  <td className="whitespace-nowrap tabular-nums text-xs"><span dir="ltr">{session.finished_at && session.status === 2 ? String(session.finished_at).slice(0, 16).replace("T", " ") : "—"}</span></td>
                  <td>{session.lines_counted}</td>
                  <td className="tabular-nums">{qty(session.total_qty)}</td>
                  <td className="whitespace-nowrap text-end">
                    {count.status === 1 && session.status === 1 && (
                      <Button size="sm" variant="outline" className="h-7 rounded-lg text-xs" disabled={busy}
                        onClick={() => setConfirm({ message: tr("إنهاء الجلسة رقم - {0} ({1}) نيابة عنه؟", session.session_no, session.user_name || "مستخدم"), run: () => void run("finish_session", { session_id: session.id }) })}>
                        <CheckCircle2 className="me-1 h-3.5 w-3.5" />{tr("إنهاء")}
                      </Button>
                    )}
                    {count.status === 1 && session.status === 2 && (
                      <Button size="sm" variant="outline" className="h-7 rounded-lg text-xs" disabled={busy} onClick={() => void run("reopen_session", { session_id: session.id })}>
                        <RotateCcw className="me-1 h-3.5 w-3.5" />{tr("إعادة فتح")}
                      </Button>
                    )}
                    {count.status === 1 && session.status !== 3 && (
                      <Button size="sm" variant="outline" className="ms-1 h-7 rounded-lg text-xs text-[#b42318] dark:text-[#f08a7e]" disabled={busy}
                        onClick={() => setConfirm({ message: tr("إلغاء الجلسة رقم - {0} وحذف كل كمياتها من الجرد؟", session.session_no), run: () => void run("cancel_session", { session_id: session.id }) })}>
                        <XCircle className="me-1 h-3.5 w-3.5" />{tr("إلغاء")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!count.sessions.length && <div className="py-8 text-center text-sm text-muted-foreground">{tr("لم يُدخل أي مستخدم كميات بعد")}</div>}
        </div>
        {count.status === 2 && <p className="px-4 py-2 text-xs text-muted-foreground">{tr("الوثيقة منتهية — لتعديل الجلسات أعد فتح الجرد أولاً.")}</p>}
      </div>

      {/* الملخص */}
      <VoucherStats stats={[
        { label: tr("المجرود"), value: `${summary.counted}/${summary.total}` },
        { label: tr("زيادة ({0})", summary.surplusLines), value: money(summary.surplusValue) },
        { label: tr("عجز ({0})", summary.shortageLines), value: money(summary.shortageValue), danger: summary.shortageValue > 0 },
        { label: tr("صافي الفرق"), value: money(summary.surplusValue - summary.shortageValue), danger: summary.surplusValue - summary.shortageValue < 0 },
      ]} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[240px] flex-1">
          <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 ps-9" placeholder={tr("بحث برقم أو اسم أو باركود الصنف أو الدفعة")} />
        </div>
        {([["difference", "بفروقات"], ["uncounted", "غير مجرود"], ["all", "الكل"]] as const).map(([value, label]) => (
          <button key={value} type="button" onClick={() => setFilter(value)}
            className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${filter === value ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground ring-1 ring-border hover:text-primary"}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className="max-h-[58vh] overflow-auto">
          <table className="file-table w-full min-w-[1080px] text-sm">
            <thead className="sticky top-0 z-[1]">
              <tr>
                {["#", "رقم الصنف", "اسم الصنف / الدفعة", "الوحدة", "الدفترية", "تفصيل الجلسات", "إجمالي المجرود", "الفرق", "قيمة الفرق", "ملاحظات"].map((header) => (
                  <th key={header}>{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.slice(0, RENDER_LIMIT).map((line, index) => {
                const diff = diffOf(line)
                const diffClass = diff == null || Math.abs(diff) < 0.000001 ? "text-muted-foreground" : diff > 0 ? "font-bold text-primary" : "font-bold text-[#b42318] dark:text-[#f08a7e]"
                const label = lotLabel(line)
                const serialParts = line.has_serial
                  ? Object.entries(line.serials.filter((serial) => serial.counted).reduce<Record<string, number>>((acc, serial) => {
                      const key = serial.session_no == null ? "—" : String(serial.session_no)
                      acc[key] = (acc[key] || 0) + 1
                      return acc
                    }, {})).map(([session, n]) => `ج${session}: ${n}`).join(" + ")
                  : ""
                return (
                  <tr key={line.id} className="align-top">
                    <td className="text-xs text-muted-foreground">{index + 1}</td>
                    <td className="tabular-nums text-xs">{line.product_code}</td>
                    <td>
                      <div className="font-semibold">{line.product_name}</div>
                      {(label || line.has_serial) && <div className="mt-0.5 text-[11px] text-muted-foreground">{line.has_serial ? tr("سيريال") : label}</div>}
                    </td>
                    <td>{line.unit_name}</td>
                    <td className="tabular-nums">{qty(line.system_qty)}</td>
                    <td className="text-xs">{line.has_serial ? serialParts || "—" : line.parts.length ? partsLabel(line.parts) : "—"}</td>
                    <td className="font-bold tabular-nums">{qty(line.counted_qty)}</td>
                    <td className="tabular-nums"><bdi dir="ltr" className={diffClass}>{diff == null ? "—" : `${diff > 0 ? "+" : ""}${qty(diff)}`}</bdi></td>
                    <td className="tabular-nums"><bdi dir="ltr" className={diffClass}>{diff == null ? "—" : money(diff * Number(line.unit_cost || 0))}</bdi></td>
                    <td className="text-xs text-muted-foreground">{line.note || ""}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!visible.length && <div className="py-12 text-center text-muted-foreground">{tr("لا توجد أسطر مطابقة")}</div>}
          {visible.length > RENDER_LIMIT && <div className="border-t py-2 text-center text-xs text-[#8a5a00] dark:text-[#e3b04b]">{tr("يُعرض أول ")}{RENDER_LIMIT}{tr(" من ")}{visible.length}{tr(" — استخدم البحث للوصول لصنف")}</div>}
        </div>
      </div>

      <PostDialog open={posting} onOpenChange={setPosting} summary={summary}
        onPost={async (options) => {
          const result = await run("approve", options)
          if (result?.ok) {
            setPosting(false)
            const parts = [result.out_voucher && `اخراج ${result.out_voucher.vch_code}`, result.in_voucher && `ادخال ${result.in_voucher.vch_code}`].filter(Boolean)
            toast({ title: tr("تم اعتماد الجرد"), description: parts.length ? tr("سندات التسوية: {0}", parts.join("، ")) : result.message })
          }
        }} />

      <ConfirmDialogYesNo useAppDialog visible={!!confirm} title={tr("تأكيد")} message={confirm?.message || ""}
        onConfirm={() => { const action = confirm?.run; setConfirm(null); action?.() }}
        onCancel={() => setConfirm(null)} />
    </div>
  )
}
