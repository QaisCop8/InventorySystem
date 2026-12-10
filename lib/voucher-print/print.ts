"use client"

import JsBarcode from "jsbarcode"
import type { CompanyInfo, PrintDocument } from "./document"
import { renderPrintHtml, type PrintContext } from "./html"
import { normalizePrintSettings, paperDimensions, type VoucherPrintSettings } from "./settings"
import { printWithCashierService } from "./win-service"
import { logVoucherAudit, printActionForCopyLabel } from "@/lib/audit-client"
import { dispatchVoucherWhatsApp, takeVoucherWhatsApp } from "./whatsapp-share"

type SettingsBundle = { settings: VoucherPrintSettings; company: CompanyInfo }
const cache = new Map<number, { at: number; promise: Promise<SettingsBundle> }>()
const CACHE_MS = 60_000

export const isMobilePrintDevice = () =>
  typeof navigator !== "undefined" && (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1))

const isNativeApp = () =>
  typeof window !== "undefined" && Boolean((window as any).Capacitor?.isNativePlatform?.())

export function loadVoucherPrintSettings(voucherTypeId: number, force = false): Promise<SettingsBundle> {
  const cached = cache.get(voucherTypeId)
  if (!force && cached && Date.now() - cached.at < CACHE_MS) return cached.promise
  // آخر إعدادات ناجحة تُحفظ على الجهاز: دون اتصال (مطعم/كاشير) تُطبع قسائم المطبخ والإيصالات بها
  const storeKey = `voucher-print-settings:${(() => { try { return sessionStorage.getItem("active_tenant_db") || localStorage.getItem("active_tenant_db") || "" } catch { return "" } })()}:${voucherTypeId}`
  const promise = fetch(`/api/settings/voucher-print?voucher_type_id=${voucherTypeId}`, { cache: "no-store" })
    .then(async response => {
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "تعذر تحميل إعدادات الطباعة")
      try { localStorage.setItem(storeKey, JSON.stringify({ settings: data.settings, company: data.company })) } catch {}
      return { settings: normalizePrintSettings(data.settings), company: data.company as CompanyInfo }
    }, (error) => {
      let stored: any = null
      try { stored = JSON.parse(localStorage.getItem(storeKey) || "null") } catch {}
      if (!stored?.settings) throw error
      return { settings: normalizePrintSettings(stored.settings), company: stored.company as CompanyInfo }
    })
  promise.catch(() => cache.delete(voucherTypeId))
  cache.set(voucherTypeId, { at: Date.now(), promise })
  return promise
}

export const invalidateVoucherPrintSettings = () => cache.clear()

export function barcodeSvg(code: string) {
  if (!code || typeof document === "undefined") return ""
  try {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    JsBarcode(svg, code, { format: "CODE128", height: 38, width: 1.6, fontSize: 12, margin: 0, displayValue: true })
    return svg.outerHTML
  } catch {
    return ""
  }
}

function currentUserName() {
  try {
    const raw = sessionStorage.getItem("erp_user") || localStorage.getItem("erp_user")
    const user = raw ? JSON.parse(raw) : null
    return String(user?.fullName || user?.full_name || user?.username || "")
  } catch {
    return ""
  }
}

export function buildPrintContext(document: PrintDocument, company: CompanyInfo, settings: VoucherPrintSettings): PrintContext {
  return { company, printedBy: currentUserName(), printedAt: new Date(), barcodeSvg: settings.show_barcode ? barcodeSvg(document.code) : "" }
}

function printHtmlInIframe(html: string) {
  return new Promise<void>((resolve, reject) => {
    const frame = window.document.createElement("iframe")
    frame.setAttribute("aria-hidden", "true")
    Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", visibility: "hidden" })
    window.document.body.appendChild(frame)
    const frameWindow = frame.contentWindow
    const frameDocument = frame.contentDocument || frameWindow?.document
    if (!frameWindow || !frameDocument) {
      frame.remove()
      reject(new Error("تعذر تجهيز صفحة الطباعة"))
      return
    }
    const cleanup = () => window.setTimeout(() => frame.remove(), 1000)
    frameWindow.addEventListener("afterprint", cleanup, { once: true })
    frameDocument.open()
    frameDocument.write(html)
    frameDocument.close()
    const run = () => {
      frameWindow.focus()
      frameWindow.print()
      window.setTimeout(cleanup, 60_000)
      resolve()
    }
    void (frameDocument.fonts?.ready ?? Promise.resolve()).then(() => window.setTimeout(run, 150))
  })
}

function printHtmlInWindow(target: Window, html: string) {
  target.document.open()
  target.document.write(html)
  target.document.close()
  target.focus()
  window.setTimeout(() => target.print(), 500)
}

export type PrintResult = { method: "service" | "browser" | "whatsapp"; warning?: string }

/**
 * Prints a voucher using the saved settings of its voucher type.
 * Call it directly from the click handler: on phones/tablets the print window must be
 * opened before the first await or the browser blocks it as a popup.
 */
export function printVoucher(document: PrintDocument): Promise<PrintResult> {
  return printVoucherWith(document, () => loadVoucherPrintSettings(document.voucherTypeId))
}

export function printVoucherWithSettings(document: PrintDocument, settings: VoucherPrintSettings, company: CompanyInfo): Promise<PrintResult> {
  return printVoucherWith(document, async () => ({ settings, company }))
}

// "نسخة" بعد "النسخة الأصلية": نفس إعدادات الطباعة وبيانات الشركة التي طُبعت بها الأصلية (لقطة محفوظة لكل
// سند)، فلا تتأثر بتعديل إعدادات الطباعة لاحقاً. فقط توجيه الطابعة (الطريقة واسم الطابعة) يبقى من الإعداد الحالي
// لأنه يخص الجهاز لا شكل السند. السند بلا لقطة (أصلية قديمة قبل هذه الميزة) يُطبع بالإعداد الحالي.
// 2026-12-10: اللقطة تُحفظ عند أول طباعة أصلية فقط ولا تُستبدل — إعادة طباعة «أصلية» (شاشة لم تُحدّث is_printed)
// بعد تعديل الإعدادات كانت تكتب فوق اللقطة فتتغيّر النسخ اللاحقة. الأصلية المكرّرة والنسخ كلها تستخدم اللقطة الأولى.
async function withOriginalSnapshot(document: PrintDocument, bundle: SettingsBundle): Promise<SettingsBundle> {
  if (document.noAudit || !document.code || !document.voucherTypeId) return bundle
  const action = printActionForCopyLabel(document.copyLabel)
  if (action !== "print_original" && action !== "print_copy") return bundle
  // المفتاح معرّف السند (الخادم يحدده بالنوع والرقم إن لم يُرسل) — لا رقمه وحده (رقم سند محذوف قد يُعاد استخدامه)
  const voucherId = Number(document.auditVoucherId) > 0 ? Number(document.auditVoucherId) : null
  const query = `vch_type=${encodeURIComponent(String(document.voucherTypeId))}&vch_code=${encodeURIComponent(String(document.code))}${voucherId ? `&voucher_id=${voucherId}` : ""}`
  let snapshot: any = null
  try {
    const data = await fetch(`/api/voucher-print-snapshots?${query}`, { cache: "no-store" }).then((response) => (response.ok ? response.json() : null))
    snapshot = data?.snapshot
  } catch { /* بلا لقطة ⇐ الإعداد الحالي */ }
  if (snapshot?.settings && snapshot?.company) {
    return {
      settings: normalizePrintSettings({ ...snapshot.settings, print_method: bundle.settings.print_method, printer_name: bundle.settings.printer_name }),
      company: snapshot.company,
    }
  }
  if (action === "print_original") {
    // بلا keepalive: المتصفح يرفض طلبات keepalive فوق 64KB، واللقطة تحمل شعار الشركة (base64) فكانت تفشل بصمت
    // ولا تُحفظ أبداً ⇐ النسخ تُطبع بالإعداد الحالي. تُنتظر قبل الطباعة لتكون جاهزة لأي نسخة تالية.
    await fetch("/api/voucher-print-snapshots", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voucher_id: voucherId, vch_type: document.voucherTypeId, vch_code: document.code, settings: bundle.settings, company: bundle.company }),
    }).catch(() => undefined)
  }
  return bundle
}

// "طباعة المشتغل المرخص للعميل": يُجلب الرقم الضريبي لعميل/مورد السند عند الحاجة فقط (لكل أنواع السندات بلا تعديل كل شاشة)
async function withPartyTaxNumber(document: PrintDocument, settings: VoucherPrintSettings): Promise<PrintDocument> {
  if (!settings.show_party_tax_number || document.partyTaxNumber !== undefined || document.noAudit) return document
  const query = document.auditVoucherId
    ? `voucher_id=${encodeURIComponent(String(document.auditVoucherId))}`
    : document.code && document.voucherTypeId ? `vch_type=${encodeURIComponent(String(document.voucherTypeId))}&vch_code=${encodeURIComponent(String(document.code))}` : ""
  if (!query) return document
  try {
    const data = await fetch(`/api/voucher-print-party?${query}`, { cache: "no-store" }).then((response) => (response.ok ? response.json() : null))
    return { ...document, partyTaxNumber: String(data?.tax_number || "") }
  } catch {
    return document
  }
}

/**
 * «طباعة صورة الصنف»: أسطر السندات لا تحمل صور الأصناف، فتُجلب هنا عند الطباعة فقط إن كان الخيار مفعّلاً
 * لنوع السند — لكل سطر يحمل product_id بلا item_image.
 */
async function withItemImages(document: PrintDocument, settings: VoucherPrintSettings): Promise<PrintDocument> {
  if (!settings.show_item_images) return document
  const ids = [...new Set(document.rows.filter(row => !row.item_image && Number(row.product_id) > 0).map(row => Number(row.product_id)))]
  if (!ids.length) return document
  try {
    const response = await fetch("/api/products/print-images", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) })
    if (!response.ok) return document
    const images = ((await response.json())?.images || {}) as Record<string, string>
    return { ...document, rows: document.rows.map(row => (row.item_image || !images[String(row.product_id)] ? row : { ...row, item_image: images[String(row.product_id)] })) }
  } catch {
    return document
  }
}

/**
 * التفقيط بالعملة الفرعية (2026-12-10): «وخمسون أغورة» بدل «وخمسون من مائة» — العملة الفرعية وعدد خاناتها من
 * تعريف العملة (شاشة العملات، /api/exchange-rates). تُجلب مرة لكل جلسة، وأي فشل يُبقي الصيغة القديمة.
 */
let currencyWordsCache: Promise<Map<string, { sub: string; digits: number | null }>> | null = null
async function withCurrencyWords(document: PrintDocument, settings: VoucherPrintSettings): Promise<PrintDocument> {
  if (!settings.show_amount_in_words || document.amount === undefined || document.subCurrencyName || !String(document.currencyName || '').trim()) return document
  try {
    currencyWordsCache ??= fetch('/api/exchange-rates', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : { rates: [] }))
      .then((data) => new Map<string, { sub: string; digits: number | null }>((data?.rates || []).map((row: any) => [String(row.currency_name || '').trim(), { sub: String(row.sub_currency_name || '').trim(), digits: row.fraction_digits == null ? null : Number(row.fraction_digits) }])))
      .catch(() => { currencyWordsCache = null; return new Map() })
    const found = (await currencyWordsCache).get(String(document.currencyName).trim())
    if (!found || (!found.sub && found.digits == null)) return document
    return { ...document, subCurrencyName: found.sub || undefined, fractionDigits: document.fractionDigits ?? found.digits ?? undefined }
  } catch {
    return document
  }
}

async function printVoucherWith(original: PrintDocument, resolve: () => Promise<SettingsBundle>): Promise<PrintResult> {
  let document = original
  // زر واتساب: نفس المستند يُرسل لنافذة واتساب (PDF) بدل الطابعة
  const whatsapp = document.noAudit ? null : takeVoucherWhatsApp()
  if (whatsapp) {
    dispatchVoucherWhatsApp({ document, accountId: whatsapp.accountId })
    return { method: "whatsapp" }
  }
  const mobile = isMobilePrintDevice()
  // Capacitor's WebView does not reliably keep window.open() in the app's
  // navigation stack. Print into a hidden frame there so dismissing Android's
  // print UI returns to the voucher instead of leaving the app on the print page.
  const mobileWindow = mobile && !isNativeApp() ? window.open("", "_blank") : null
  try {
    const { settings, company } = await withOriginalSnapshot(document, await resolve())
    document = await withCurrencyWords(await withItemImages(await withPartyTaxNumber(document, settings), settings), settings)
    // تقرير ارشفة السندات: كل طباعة (نسخة أصلية/نسخة/للتدقيق) تُسجَّل باسم المستخدم ووقتها
    if (!document.noAudit) logVoucherAudit({ action: printActionForCopyLabel(document.copyLabel), source: document.auditSource, voucher_id: document.auditVoucherId ?? null, vch_type: document.voucherTypeId, vch_code: document.code, copy_label: document.copyLabel ?? null })
    const context = buildPrintContext(document, company, settings)
    const html = () => renderPrintHtml(document, settings, context)

    if (mobile) {
      if (mobileWindow) {
        printHtmlInWindow(mobileWindow, html())
      } else if (isNativeApp()) {
        window.dispatchEvent(new CustomEvent("native-voucher-print-preview", {
          detail: { title: document.title, html: html() },
        }))
      } else {
        await printHtmlInIframe(html())
      }
      return { method: "browser" }
    }

    if (settings.print_method !== "browser") {
      try {
        await printWithCashierService(document, settings, context)
        return { method: "service" }
      } catch (error) {
        if (settings.print_method === "service") throw error
        await printHtmlInIframe(html())
        return { method: "browser", warning: error instanceof Error ? error.message : undefined }
      }
    }

    await printHtmlInIframe(html())
    return { method: "browser" }
  } catch (error) {
    mobileWindow?.close()
    throw error
  }
}

/** ملف PDF للسند بإعدادات طباعة نوعه (نفس شكل الطباعة) — لإرساله عبر واتساب. */
export async function voucherPdfBlob(original: PrintDocument): Promise<Blob> {
  const { settings, company } = await withOriginalSnapshot(original, await loadVoucherPrintSettings(original.voucherTypeId))
  const document = await withCurrencyWords(await withItemImages(await withPartyTaxNumber(original, settings), settings), settings)
  const html = renderPrintHtml(document, settings, buildPrintContext(document, company, settings), { pdfExport: true })
  const paper = paperDimensions(settings)
  const { reportPdfBlob } = await import("@/lib/report-pdf")
  return reportPdfBlob({
    html,
    title: document.title,
    landscape: paper.widthMm > (paper.heightMm || 0),
    // ورق الإيصالات بطول تلقائي ⇐ صفحات بطول A4 بنفس العرض
    paper: { widthMm: paper.widthMm, heightMm: paper.receipt || !paper.heightMm ? 297 : paper.heightMm },
    margins: { top: settings.margin_top_mm, right: settings.margin_right_mm, bottom: settings.margin_bottom_mm, left: settings.margin_left_mm },
  })
}

export function previewHtml(document: PrintDocument, settings: VoucherPrintSettings, company: CompanyInfo, previewScale?: number) {
  return renderPrintHtml(document, settings, buildPrintContext(document, company, settings), { preview: true, previewScale })
}

export { paperDimensions }
