"use client"

import { useEffect, useRef, useState } from "react"
import { BACKGROUND_FETCH_HEADER } from "@/components/common/record-loading-indicator"
import { TAX_POLICY_VCH_TYPES, type ResolvedTaxPolicy } from "@/lib/tax-policy-shared"

// قيم سياسة الضريبة (الإعدادات ← سياسة التعامل مع الضريبة) على سند جديد لم يُحفظ: النسبة والتصنيف وحساب الضريبة وطريقة
// التقريب حسب التاريخ والفرع والعميل. ما غيّره المستخدم بنفسه لا يُستبدل — إلا النسبة المقفلة. السند المحفوظ لا يُمسّ.

type TaxAccount = { id: number; code: string; name: string } | null
type Fields = {
  id: number; vch_date: string; branch_id: number | null; account_id: number | null
  vat_percent: number; vat_classification_id: number | null; is_maqasa: boolean
  tax_account_id?: number | null; tax_policy_id?: number | null; vat_round_lines?: boolean | null
  items: { source_voucher_id?: number | null }[]
}
export type TaxPolicyPatch = {
  vat_percent?: number; vat_classification_id?: number; tax_policy_id?: number | null; vat_round_lines?: boolean | null
  tax_account_id?: number | null; tax_account_code?: string; tax_account_name?: string
}

const same = (a: unknown, b: unknown) => Math.abs(Number(a || 0) - Number(b || 0)) < 0.0005

export async function fetchTaxPolicy(params: Record<string, unknown>, signal?: AbortSignal): Promise<ResolvedTaxPolicy | null> {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value != null && value !== "").map(([key, value]) => [key, String(value)]))
  const response = await fetch(`/api/tax-policy/resolve?${query}`, { cache: "no-store", signal, headers: { [BACKGROUND_FETCH_HEADER]: "1" } })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return (await response.json())?.policy ?? null
}

export function useTaxPolicyDefaults({ active, voucherType, form, general, onApply }: {
  active: boolean
  voucherType: number
  form: Fields
  general: { vat_rate: () => number; vat_rate_clearing: () => number; tax_account: () => TaxAccount }
  onApply: (patch: TaxPolicyPatch) => void
}) {
  const enabled = active && TAX_POLICY_VCH_TYPES.includes(voucherType)
  const day = String(form.vch_date || "").slice(0, 10)
  const key = enabled && day ? `${voucherType}|${day}|${form.branch_id || ""}|${form.account_id || ""}` : ""
  const [resolved, setResolved] = useState<{ key: string; policy: ResolvedTaxPolicy | null } | null>(null)

  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    const [vch_type, date, branch_id, account_id] = key.split("|")
    fetchTaxPolicy({ vch_type, date, branch_id, account_id }, controller.signal)
      .then((policy) => { if (!controller.signal.aborted) setResolved({ key, policy }) })
      .catch((error) => { if (!controller.signal.aborted) console.error("Failed to load tax policy", error) })
    return () => controller.abort()
  }, [key])

  const policy = key && resolved?.key === key ? resolved.policy : null
  const last = useRef({ percent: 0, classification: 1, accountId: 0 })
  useEffect(() => {
    if (!key || resolved?.key !== key) return
    const account = general.tax_account()
    const fresh = form.tax_policy_id == null
    if (fresh) last.current = { percent: general.vat_rate(), classification: 1, accountId: account?.id || 0 }
    // لا سياسة الآن ولا سابقاً على السند ⇐ تبقى الإعدادات العامة كما كانت
    if (!policy && fresh) return

    const patch: TaxPolicyPatch = {}
    const linkedReturn = [16, 19].includes(voucherType) && form.items.some((item) => Number(item.source_voucher_id) > 0)
    const current = Number(form.vat_classification_id) || 1
    const target = policy?.classification ?? 1
    const classification = !linkedReturn && current === last.current.classification ? target : current
    const rate = policy
      ? (form.is_maqasa ? policy.vat_rate_clearing : null) ?? policy.vat_rate
      : general.vat_rate()
    const percent = classification === 1 ? rate : 0
    const untouched = same(form.vat_percent, last.current.percent) || (fresh && same(form.vat_percent, 0)) || classification !== current
    if (classification !== current) patch.vat_classification_id = classification
    if (!linkedReturn && (untouched || policy?.lock_rate) && !same(form.vat_percent, percent)) patch.vat_percent = percent
    const nextAccount = policy?.tax_account ?? account
    if (nextAccount && nextAccount.id !== Number(form.tax_account_id || 0) && [0, last.current.accountId].includes(Number(form.tax_account_id || 0))) {
      Object.assign(patch, { tax_account_id: nextAccount.id, tax_account_code: nextAccount.code, tax_account_name: nextAccount.name })
    }
    if ((policy?.id ?? null) !== (form.tax_policy_id ?? null)) patch.tax_policy_id = policy?.id ?? null
    if (Boolean(policy?.round_lines) !== Boolean(form.vat_round_lines)) patch.vat_round_lines = policy?.round_lines ? true : null
    last.current = { percent, classification: target, accountId: nextAccount?.id || 0 }
    if (Object.keys(patch).length) onApply(patch)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, resolved, form.tax_policy_id, form.is_maqasa])

  return { policy }
}
