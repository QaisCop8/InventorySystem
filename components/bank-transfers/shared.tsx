"use client"

import { tr } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { formatAmount } from "@/lib/decimals"
import { formatIban } from "@/lib/iban"
import { voucherHref } from "@/lib/voucher-links"
import { loadReportPrintSettings } from "@/lib/voucher-print/report-print"
import { CHARGE_BEARERS, TRANSFER_KINDS, TRANSFER_STATUSES } from "@/lib/bank-transfers/constants"
import type { Option, Row } from "@/components/fixed-assets/shared"

export type TransferLookups = {
  bankAccounts: Row[]; currencies: Row[]; beneficiaries: Row[]; baseCurrencyId: number | null
  settings: { fee_account_id: number | null; transit_account_id: number | null; difference_account_id: number | null }
}
export const emptyTransferLookups: TransferLookups = { bankAccounts: [], currencies: [], beneficiaries: [], baseCurrencyId: null, settings: { fee_account_id: null, transit_account_id: null, difference_account_id: null } }

const TONES: Record<string, string> = {
  DRAFT: "bg-slate-100 text-slate-600", SENT: "bg-amber-100 text-amber-800", DONE: "bg-emerald-100 text-emerald-700", RETURNED: "bg-rose-100 text-rose-700",
}
export const statusName = (status: string) => tr((TRANSFER_STATUSES as Record<string, string>)[status] ?? status)
export const kindName = (kind: string) => tr((TRANSFER_KINDS as Record<string, string>)[kind] ?? kind)
export function TransferStatusBadge({ status }: { status: string }) {
  return <span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold", TONES[status] ?? TONES.DRAFT)}>{statusName(status)}</span>
}

export const bankAccountOptions = (rows: Row[]): Option[] => rows.map((row) => ({ value: Number(row.id), label: [row.name, row.bank_name].filter(Boolean).join(" — ") }))
/** الواردة لا تُطلب من البنك، والإيداع من صندوق ليس له بنك مرسل */
export const isPrintable = (row: Row) => row.kind !== "IN" && Boolean(row.bank_account_id)
export const otherParty = (row: Row) => row.beneficiary_name || row.party_account_name || ""
export const openJournal = (id: unknown) => window.open(voucherHref(Number(id), 3, sessionStorage.getItem("active_company_id")), "_blank", "noopener,noreferrer")
export const errorText = (reason: unknown) => (reason instanceof Error ? reason.message : tr("تعذر تنفيذ العملية"))

// ───────────── الطباعة ─────────────
const escape = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char] as string))

/** طلب حوالة لكل حوالة (صفحة)، أو كشف واحد بالحوالات المحددة يُسلَّم للبنك. */
export async function printTransfers(rows: Row[], bankAccounts: Row[], mode: "request" | "list") {
  // النافذة تُفتح قبل أي انتظار كي لا يحجبها المتصفح
  const popup = window.open("", "_blank", "width=900,height=1000")
  if (!popup) return
  const company = await loadReportPrintSettings().then((bundle) => bundle.company?.name || "").catch(() => "")
  const ltr = document.documentElement.dir === "ltr"
  // البنوك تطلب الاسم الإنجليزي بجانب العربي في نماذجها
  const label = (arabic: string, english: string) => ltr ? escape(english) : `${escape(arabic)}<small><bdi>${escape(english)}</bdi></small>`
  const ownBank = (row: Row) => bankAccounts.find((bank) => Number(bank.id) === Number(row.bank_account_id))
  const line = (title: string, value: unknown, code = false) => String(value ?? "").trim() ? `<tr><th>${title}</th><td${code ? ' dir="ltr" class="code"' : ""}>${escape(value)}</td></tr>` : ""
  const money = (row: Row) => `${formatAmount(row.amount)} ${row.currency_name ?? ""}`

  const request = (row: Row) => {
    const bank = ownBank(row)
    const internal = row.kind === "INTERNAL"
    return `<section>
      <header><div><h1>${label("طلب حوالة بنكية", "Bank transfer request")}</h1><b>${escape(company)}</b></div>
        <div class="meta">${escape(tr("رقم"))}: <b>${escape(row.transfer_no)}</b><br>${escape(tr("التاريخ"))}: <b dir="ltr">${escape(row.transfer_date)}</b></div></header>
      <p>${escape(tr("إلى السادة"))} <b>${escape(bank?.bank_name || row.own_account_name)}</b>${bank?.bank_branch ? ` — ${escape(bank.bank_branch)}` : ""}</p>
      <p>${escape(tr("نرجو تنفيذ الحوالة التالية من حسابنا لديكم:"))}</p>
      <div class="amount" dir="auto">${escape(money(row))}</div>
      <h2>${label("حسابنا", "Ordering account")}</h2><table>
        ${line(label("اسم الحساب", "Account name"), company || row.own_account_name)}
        ${line(label("رقم الحساب", "Account no."), bank?.actual_bank_code, true)}${line(label("الآيبان", "IBAN"), formatIban(bank?.iban), true)}</table>
      <h2>${label("المستفيد", "Beneficiary")}</h2><table>
        ${line(label("الاسم", "Name"), internal ? company || row.party_account_name : otherParty(row))}
        ${line(label("العنوان", "Address"), [row.address, row.country].filter(Boolean).join(" — "))}
        ${line(label("البنك", "Bank"), [row.bank_name, row.bank_branch].filter(Boolean).join(" — "))}
        ${line(label("رقم الحساب", "Account no."), row.account_no, true)}${line(label("الآيبان", "IBAN"), formatIban(row.iban), true)}
        ${line(label("رمز السويفت", "SWIFT / BIC"), row.swift_code, true)}${line(label("البنك الوسيط", "Correspondent bank"), row.correspondent_bank)}</table>
      <h2>${label("تفاصيل الحوالة", "Details")}</h2><table>
        ${line(label("الغرض", "Purpose"), row.purpose)}
        ${internal ? "" : line(label("العمولات", "Charges"), `${tr((CHARGE_BEARERS as Row)[row.charge_bearer] ?? "")} (${row.charge_bearer})`)}</table>
      <footer><div>${label("التوقيع المفوَّض", "Authorized signature")}</div><div>${label("ختم الشركة", "Company stamp")}</div></footer></section>`
  }
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(row.currency_name ?? "", (totals.get(row.currency_name ?? "") ?? 0) + Number(row.amount || 0))
  const list = () => `<section><header><div><h1>${label("كشف حوالات بنكية", "Bank transfers list")}</h1><b>${escape(company)}</b></div></header>
    <table class="grid"><thead><tr>${["رقم", "التاريخ", "من حساب", "المستفيد", "البنك", "الآيبان / الحساب", "المبلغ", "العملة"].map((title) => `<th>${escape(tr(title))}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((row) => `<tr><td>${escape(row.transfer_no)}</td><td dir="ltr">${escape(row.transfer_date)}</td><td>${escape(row.own_account_name)}</td><td>${escape(otherParty(row))}</td><td>${escape(row.bank_name)}</td><td dir="ltr" class="code">${escape(formatIban(row.iban) || row.account_no)}</td><td dir="ltr">${escape(formatAmount(row.amount))}</td><td>${escape(row.currency_name)}</td></tr>`).join("")}</tbody>
    <tfoot>${[...totals].map(([currency, total]) => `<tr><td colspan="6">${escape(tr("المجموع"))}</td><td dir="ltr">${escape(formatAmount(total))}</td><td>${escape(currency)}</td></tr>`).join("")}</tfoot></table>
    <footer><div>${label("التوقيع المفوَّض", "Authorized signature")}</div><div>${label("ختم الشركة", "Company stamp")}</div></footer></section>`

  const html = `<!DOCTYPE html><html dir="${ltr ? "ltr" : "rtl"}"><head><meta charset="utf-8"><title>${escape(tr("الحوالات البنكية"))}</title><style>
    @page { size: A4 ${mode === "list" ? "landscape" : ""}; margin: 14mm } * { box-sizing: border-box }
    body { font-family: "IBM Plex Sans Arabic", Tahoma, sans-serif; color: #111; margin: 0; font-size: 14px }
    section { page-break-after: always } section:last-of-type { page-break-after: auto }
    header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1f4d3a; padding-bottom: 10px; margin-bottom: 14px }
    h1 { margin: 0 0 4px; font-size: 21px; color: #1f4d3a } h2 { font-size: 14px; color: #1f4d3a; margin: 16px 0 6px } .meta { line-height: 1.8 }
    small { display: block; font-weight: 400; font-size: 10.5px; color: #666 }
    .amount { border: 1.5px solid #1f4d3a; border-radius: 8px; padding: 10px 16px; font-size: 21px; font-weight: 700; text-align: center }
    table { width: 100%; border-collapse: collapse } th, td { border: 1px solid #ccc; padding: 6px 10px; text-align: start; vertical-align: top }
    th { width: 32%; background: #f3f6f4 } td.code { font-family: Consolas, monospace; text-align: ${ltr ? "left" : "right"}; font-size: 14px }
    .grid { font-size: 12px } .grid th { width: auto } .grid td.code { font-size: 12px; white-space: nowrap } tfoot td { font-weight: 700; background: #f3f6f4 }
    footer { display: grid; grid-template-columns: 1fr 1fr; gap: 60px; margin-top: 44px } footer div { border-top: 1px solid #333; padding-top: 6px; font-weight: 600 }
  </style></head><body>${mode === "list" ? list() : rows.map(request).join("")}<script>window.onload=()=>{window.print()}</script></body></html>`
  popup.document.open(); popup.document.write(html); popup.document.close()
}
