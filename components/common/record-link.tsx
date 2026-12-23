"use client"

import type { MouseEvent, ReactNode } from "react"
import { tr } from "@/lib/i18n"
import { openSectionInNewTab } from "@/lib/new-tab-handoff"
import { cn } from "@/lib/utils"

// فتح حساب/عميل/مورد/صنف في تبويب متصفح جديد من أي تقرير أو أداة (2026-12-23) — كما في Shamel (Util.goToNewTab).
// التبويب الجديد يستلم المعرّف عبر new-tab-handoff (sessionStorage) فتفتح الشاشة على السجل مباشرة:
//   حساب ⇐ «الحسابات المحاسبية» (accounts_account_id) — عميل/مورد ⇐ «العملاء»/«الموردون» (customers_customer_id)
//   صنف ⇐ «الأصناف» (products_product_id).

export type RecordKind = "account" | "customer" | "supplier" | "item"

export const RECORD_HANDOFF_KEYS = {
  account: "accounts_account_id",
  customer: "customers_customer_id",
  item: "products_product_id",
} as const

const SECTIONS: Record<RecordKind, string> = { account: "accounts", customer: "customers", supplier: "suppliers", item: "products" }
const TITLES: Record<RecordKind, string> = { account: "فتح الحساب في تبويب جديد", customer: "فتح العميل في تبويب جديد", supplier: "فتح المورد في تبويب جديد", item: "فتح الصنف في تبويب جديد" }

export function openRecordInNewTab(kind: RecordKind, id: number | string | null | undefined) {
  const recordId = Number(id)
  if (!(recordId > 0)) return
  const key = kind === "account" ? RECORD_HANDOFF_KEYS.account : kind === "item" ? RECORD_HANDOFF_KEYS.item : RECORD_HANDOFF_KEYS.customer
  openSectionInNewTab(SECTIONS[kind], { [key]: String(recordId) })
}

/** يقرأ معرّف السجل المطلوب فتحه (مرة واحدة) في الشاشة الهدف */
export function consumeRecordHandoff(key: string): number | null {
  try {
    const value = Number(sessionStorage.getItem(key))
    sessionStorage.removeItem(key)
    return value > 0 ? value : null
  } catch {
    return null
  }
}

export function RecordLink({ kind, id, children, className }: { kind: RecordKind; id: number | string | null | undefined; children: ReactNode; className?: string }) {
  if (!(Number(id) > 0)) return <>{children}</>
  const open = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    openRecordInNewTab(kind, id)
  }
  return (
    <a
      href="#"
      role="link"
      title={tr(TITLES[kind])}
      onClick={open}
      onDoubleClick={(event) => event.stopPropagation()}
      className={cn("record-link cursor-pointer text-[var(--primary,#1f5f8b)] underline-offset-2 hover:underline", className)}
    >
      {children}
    </a>
  )
}

// اكتشاف تلقائي في شبكة التقارير: عمود حساب/عميل/مورد/صنف + معرّفه في نفس الصف
const ACCOUNT_KEYS = /^(account|account_code|account_name|account_label|account_full_name)$/
const CUSTOMER_KEYS = /^(customer|customer_code|customer_name|client|client_name)$/
const SUPPLIER_KEYS = /^(supplier|supplier_code|supplier_name)$/
const ITEM_KEYS = /^(product|product_code|product_name|item|item_code|item_name)$/

export function detectRecordLink(columnKey: string): { kind: RecordKind; id: (row: any) => unknown } | null {
  if (ACCOUNT_KEYS.test(columnKey)) return { kind: "account", id: (row) => row.account_id }
  if (CUSTOMER_KEYS.test(columnKey)) return { kind: "customer", id: (row) => row.customer_id }
  if (SUPPLIER_KEYS.test(columnKey)) return { kind: "supplier", id: (row) => row.supplier_id ?? row.customer_id }
  if (ITEM_KEYS.test(columnKey)) return { kind: "item", id: (row) => row.product_id ?? row.item_id }
  return null
}
