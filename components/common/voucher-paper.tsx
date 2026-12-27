import type { ReactNode } from "react"
import { tr } from "@/lib/i18n"
import Util from "@/components/common/Util"
import { DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { BalanceResult } from "@/components/common/account-balance-field"
import "./voucher-paper.css"

// أجزاء «السند كورقة» المشتركة بين السندات المالية (قبض/صرف/صرف شيكات/قيد/إشعار) — الأنماط في voucher-paper.css

/** المبالغ بعدد الخانات من إعدادات السندات العامة */
export const paperMoney = (value: number) => Util.formatNumber(value || 0, Util.getSystemSetting(17))

/** رأس الورقة: العنوان والرقم والحالة والمبالغ في سطر واحد يبقى ظاهراً أثناء الإدخال. آخر مبلغ هو الإجمالي. */
export function VoucherPaperHead({ title, id, code, status, printed, badges, totals }: {
  title: ReactNode
  id: number
  code: string
  status?: number
  printed?: boolean
  /** بدل حالة السند المعتادة (حالة الطلبية وطباعتها) */
  badges?: { text: string; tone: "wait" | "done" | "void" }[]
  totals: { label: string; value: ReactNode; over?: boolean }[]
}) {
  const text = status === 3 ? tr("ملغي منطقياً") : status === 2 ? (printed ? tr("معتمد - مطبوع") : tr("معتمد")) : id > 0 ? tr("بانتظار الاعتماد") : tr("مسودة")
  return (
    <DialogHeader className="vp-head shrink-0">
      <div className="vp-head-name">
        <DialogTitle className="vp-title">{title}</DialogTitle>
        {id > 0 && <span className="vp-code" dir="ltr">{code}</span>}
        {(badges ?? [{ text, tone: status === 3 ? "void" : status === 2 ? "done" : "wait" }]).map((badge) => <span key={badge.text} className={`vp-status is-${badge.tone}`}>{badge.text}</span>)}
      </div>
      <dl className="vp-head-totals">
        {totals.map((row, index) => (
          <div key={row.label} className={`${index === totals.length - 1 ? "is-total" : ""} ${row.over ? "is-over" : ""}`}><dt>{row.label}</dt><dd dir="ltr">{row.value}</dd></div>
        ))}
      </dl>
    </DialogHeader>
  )
}

/** وضع الحساب أسفل السند، لمن يملك صلاحية مشاهدة الرصيد فقط. الرصيد يشمل السند المحفوظ أصلاً، فـ«بعد السند» للجديد
 *  فقط. delta = أثر السند على الحساب بعملة السند (موجب مدين). */
export function VoucherAccountStanding({ balance, isNew, delta, discount = 0, currencyId, baseCurrencyId, rate }: {
  balance: BalanceResult | null
  isNew: boolean
  delta: number
  discount?: number
  currencyId: number | null
  baseCurrencyId: number | null | undefined
  rate: number
}) {
  if (!balance?.allowed) return null
  const current = Number(balance.balance || 0)
  const accountCurrency = Number(balance.currency_id)
  const factor = accountCurrency === Number(currencyId) ? 1 : accountCurrency === Number(baseCurrencyId) ? Number(rate || 1) : null
  return (
    <div>
      <h3 className="vp-heading">{tr("وضع الحساب")}</h3>
      <div className="vp-line"><span>{tr("الرصيد الحالي")}</span><span dir="ltr">{paperMoney(current)}</span></div>
      {isNew && factor !== null && discount > 0 && <div className="vp-line"><span>{tr("خصم (إشعار دائن)")}</span><span dir="ltr">{paperMoney(-discount * factor)}</span></div>}
      {isNew && factor !== null && <div className="vp-line is-strong"><span>{tr("الرصيد بعد السند")}</span><span dir="ltr">{paperMoney(current + (delta - discount) * factor)}</span></div>}
      <p className="vp-hint">{tr("بعملة الحساب {0}، الموجب مدين", balance.currency_code || "")}</p>
    </div>
  )
}
