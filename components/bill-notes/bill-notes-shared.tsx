"use client"

import { tr } from "@/lib/i18n"
import { formatAmount } from "@/lib/decimals"
import { loadReportPrintSettings } from "@/lib/voucher-print/report-print"

// مشترك بين شاشات الكمبيالات وتقاريرها: شارة الحالة وطباعة نموذج الكمبيالة.
export type BillCurrency = { id: number; currency_code: string; currency_name: string }

export const BILL_STATUS_OPTIONS = [
  { id: 1, name: "غير مسددة" }, { id: 2, name: "مسددة جزئياً" }, { id: 3, name: "مسددة" },
  { id: 4, name: "مغلقة" }, { id: 5, name: "مرتدة" }, { id: 6, name: "مجيّرة" },
]
const STATUS_CLASS: Record<number, string> = {
  1: "bg-amber-100 text-amber-800", 2: "bg-amber-50 text-amber-700 ring-1 ring-amber-300", 3: "bg-emerald-100 text-emerald-800",
  4: "bg-slate-200 text-slate-700", 5: "bg-rose-100 text-rose-700", 6: "bg-slate-100 text-slate-600 ring-1 ring-slate-300",
}
export const billStatusName = (status: number) => tr(BILL_STATUS_OPTIONS.find((row) => row.id === status)?.name || "")

export function BillStatusBadge({ status }: { status: number }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_CLASS[status] || STATUS_CLASS[1]}`}>{billStatusName(status)}</span>
}

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char] as string))

/** نموذج الكمبيالة (سند لأمر): كمبيالة لكل صفحة نصف A4 — تعهد بالدفع في تاريخ الاستحقاق مع الكفيل. */
export async function printBills(input: {
  direction: 1 | 2; refCode: string; partyName: string; paymentFor: string; bondsman: string; bondsman2: string; bondsmanAddress: string
  issueDate: string; currencyName: string; bills: { bill_no: string; due_date: string; amount: number }[]
}) {
  // النافذة تُفتح فوراً (قبل أي انتظار) كي لا يحجبها المتصفح
  const popup = window.open("", "_blank", "width=900,height=1000")
  if (!popup) return
  const company = await loadReportPrintSettings().then((bundle) => bundle.company?.name || "").catch(() => "")
  // الواردة: العميل يتعهد لنا · الصادرة: نحن نتعهد للمورد
  const drawer = input.direction === 1 ? input.partyName : company
  const payee = input.direction === 1 ? company : input.partyName
  const pages = input.bills.map((bill) => `
    <section class="bill">
      <header><h1>${escape(tr("كمبيالة"))}</h1><div class="no">${escape(tr("رقم"))}: <b>${escape(bill.bill_no)}</b></div></header>
      <div class="row"><span>${escape(tr("المبلغ"))}: <b class="amount">${escape(formatAmount(bill.amount))} ${escape(input.currencyName)}</b></span>
        <span>${escape(tr("تاريخ الاستحقاق"))}: <b>${escape(bill.due_date)}</b></span></div>
      <p class="body">${escape(tr("أتعهد أنا الموقع أدناه بأن أدفع لأمر"))} <b>${escape(payee || "....................")}</b>
        ${escape(tr("مبلغاً وقدره"))} <b>${escape(formatAmount(bill.amount))} ${escape(input.currencyName)}</b>
        ${escape(tr("في تاريخ"))} <b>${escape(bill.due_date)}</b>${input.paymentFor ? ` ${escape(tr("والقيمة عن"))} <b>${escape(input.paymentFor)}</b>` : ""}.</p>
      <div class="row small"><span>${escape(tr("تاريخ التحرير"))}: ${escape(input.issueDate)}</span><span>${escape(tr("رقم الإصدار"))}: ${escape(input.refCode)}</span></div>
      <div class="signs">
        <div><div class="label">${escape(tr("المدين (المحرر)"))}</div><div>${escape(drawer)}</div><div class="line">${escape(tr("التوقيع"))}</div></div>
        <div><div class="label">${escape(tr("الكفيل"))}</div><div>${escape([input.bondsman, input.bondsman2].filter(Boolean).join(" / "))}</div>
          ${input.bondsmanAddress ? `<div class="small">${escape(input.bondsmanAddress)}</div>` : ""}<div class="line">${escape(tr("التوقيع"))}</div></div>
      </div>
    </section>`).join("")
  const html = `<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><title>${escape(tr("كمبيالات"))} ${escape(input.refCode)}</title><style>
    @page { size: A4; margin: 10mm }
    body { font-family: "IBM Plex Sans Arabic", Tahoma, sans-serif; color: #111; margin: 0 }
    .bill { border: 2px solid #1f4d3a; border-radius: 10px; padding: 14px 18px; height: 128mm; box-sizing: border-box; margin-bottom: 8mm; page-break-inside: avoid; display: flex; flex-direction: column; gap: 10px }
    .bill:nth-child(2n) { page-break-after: always }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px dashed #999; padding-bottom: 6px }
    h1 { margin: 0; font-size: 26px; color: #1f4d3a } .no { font-size: 16px }
    .row { display: flex; justify-content: space-between; font-size: 15px } .amount { font-size: 18px }
    .body { font-size: 16px; line-height: 2; margin: 4px 0; flex: 1 }
    .small { font-size: 12px; color: #444 }
    .signs { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; font-size: 14px }
    .label { font-weight: bold; color: #1f4d3a } .line { margin-top: 26px; border-top: 1px solid #333; padding-top: 2px; font-size: 12px; width: 70% }
  </style></head><body>${pages}<script>window.onload=()=>{window.print()}</script></body></html>`
  popup.document.open(); popup.document.write(html); popup.document.close()
}
