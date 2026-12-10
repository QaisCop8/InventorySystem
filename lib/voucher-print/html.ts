import { amountFractionOptions } from "@/lib/decimals"
import { amountInArabicWords, cellText, headerPrintFields, type CompanyInfo, type PrintCell, type PrintColumn, type PrintDocument } from "./document"
import { paperDimensions, type VoucherPrintSettings } from "./settings"

export type PrintContext = { company: CompanyInfo; printedBy?: string; printedAt?: Date; barcodeSvg?: string }

const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string)
const safeImage = (value: string) => /^(data:image\/[a-z+]+;base64,[a-z0-9+/=\s]+|https?:\/\/[^"'\s]+|\/[^"'\s]*)$/i.test(value) ? value : ""

export function visibleColumns(document: PrintDocument, settings: VoucherPrintSettings) {
  const columns = document.columns.filter(column => !settings.hidden_columns.includes(column.key))
  return settings.show_item_images && document.rows.some(row => row.item_image)
    ? [{ key: "item_image", label: "\u0635\u0648\u0631\u0629", weight: 1.1, align: "center" as const }, ...columns]
    : columns
}

export function copyLabelsFor(settings: VoucherPrintSettings, documentLabel?: string) {
  const labels = settings.copy_labels.split(/[,،]/).map(label => label.trim()).filter(Boolean)
  return Array.from({ length: settings.copies }, (_, index) => {
    if (index === 0 && documentLabel) return documentLabel
    return labels[index] || (settings.copies > 1 && labels.length ? labels[labels.length - 1] : documentLabel ? "نسخة" : "")
  })
}

export function logoSource(raw: string) {
  const value = String(raw || "").trim()
  if (!value) return ""
  return safeImage(/^(data:|https?:|\/)/i.test(value) ? value : `data:image/png;base64,${value}`)
}

function tableHtml(columns: PrintColumn[], rows: Record<string, PrintCell>[], showRowNumbers: boolean, title?: string) {
  if (!columns.length) return ""
  const weights = columns.reduce((sum, column) => sum + (column.weight || 1), 0) + (showRowNumbers ? 0.45 : 0)
  return `${title ? `<h3 class="section-title">${escapeHtml(title)}</h3>` : ""}<table class="lines"><colgroup>${showRowNumbers ? `<col style="width:${(0.45 / weights) * 100}%">` : ""}${columns.map(column => `<col style="width:${((column.weight || 1) / weights) * 100}%">`).join("")}</colgroup>
    <thead><tr>${showRowNumbers ? "<th>#</th>" : ""}${columns.map(column => `<th>${escapeHtml(column.label)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((row, index) => `<tr>${showRowNumbers ? `<td class="num">${index + 1}</td>` : ""}${columns.map(column => `<td class="${column.numeric ? "num" : column.align === "center" ? "center" : ""}${column.key === "item_code" ? " code" : ""}"${column.numeric ? ' dir="ltr"' : ""}>${column.key === "item_image" ? (safeImage(String(row.item_image || "")) ? `<img src="${safeImage(String(row.item_image || ""))}" style="width:72px;height:72px;object-fit:contain;display:block;margin:0 auto" />` : "") : escapeHtml(cellText(column, row[column.key]))}</td>`).join("")}</tr>`).join("")}</tbody>
  </table>`
}

function copyHtml(document: PrintDocument, settings: VoucherPrintSettings, context: PrintContext, copyLabel: string) {
  const { company } = context
  const columns = visibleColumns(document, settings)
  const logo = settings.show_logo ? logoSource(company.logo) : ""
  const companyLines = settings.show_company_info
    ? [company.address, [company.phone, company.email].filter(Boolean).join(" · "), company.taxNumber ? `الرقم الضريبي: ${company.taxNumber}` : ""].filter(Boolean)
    : []
  const fields = headerPrintFields(document, settings)
  const wordsBox = document.wordsInBox && settings.show_amount_in_words && document.amount !== undefined ? amountInArabicWords(document.amount, document.currencyName, document.subCurrencyName, document.fractionDigits) : ""
  const signatures = settings.show_signatures ? settings.signatures.split(/[,،]/).map(label => label.trim()).filter(Boolean) : []
  const printedAt = context.printedAt || new Date()
  const meta = [
    settings.show_print_date ? `تاريخ الطباعة: ${printedAt.toLocaleString("en-GB", { hour12: false })}` : "",
    settings.show_printed_by && context.printedBy ? `طُبع بواسطة: ${context.printedBy}` : "",
  ].filter(Boolean)

  // الشعار كترويسة بعرض الصفحة (logo_banner) — لا على ورق الإيصالات
  const banner = Boolean(logo) && settings.logo_banner && !paperDimensions(settings).receipt
  return `<section class="copy">
  <header class="head${banner ? " has-banner" : ""}">
    ${banner ? `<div class="banner"><img src="${escapeHtml(logo)}" alt=""></div><div class="head-row">` : ""}
    <div class="brand">${logo && !banner ? `<img class="logo" src="${escapeHtml(logo)}" alt="">` : ""}<div><h1>${escapeHtml(company.name)}</h1>${companyLines.map(line => `<p>${escapeHtml(line)}</p>`).join("")}</div></div>
    <div class="doc"><span class="doc-title">${escapeHtml(document.title)}</span>${copyLabel ? `<span class="copy-label">${escapeHtml(copyLabel)}</span>` : ""}<b dir="ltr">${escapeHtml(document.code)}</b><small>${escapeHtml(String(document.date || "").slice(0, 10))}</small></div>
    ${banner ? "</div>" : ""}
  </header>
  ${settings.header_text ? `<p class="header-text">${escapeHtml(settings.header_text)}</p>` : ""}
  ${fields.length ? `<div class="fields">${fields.map(field => `<div><small>${escapeHtml(field.label)}:</small> <b>${escapeHtml(field.value)}</b></div>`).join("")}</div>` : ""}
  ${(document.boxes || []).filter(box => box.items.some(item => String(item.value ?? "").trim())).map(box => `<div class="info-box">${box.title ? `<b class="info-box-title">${escapeHtml(box.title)}</b>` : ""}<div class="info-box-items">${box.items.filter(item => String(item.value ?? "").trim()).map(item => `<span><small>${escapeHtml(item.label)} :</small> <b dir="auto">${escapeHtml(item.value)}</b></span>`).join("")}</div></div>`).join("")}
  ${wordsBox ? `<div class="info-box words-box"><b>بالكلمات :</b> <span>${escapeHtml(wordsBox)}</span></div>` : ""}
  ${tableHtml(columns, document.rows, settings.show_row_numbers)}
  ${(document.sections || []).filter(section => section.rows.length).map(section => tableHtml(section.columns, section.rows, settings.show_row_numbers, section.title)).join("")}
  <div class="summary">
    <div class="summary-side">
      ${!document.wordsInBox && settings.show_amount_in_words && document.amount !== undefined ? `<p class="words">${escapeHtml(amountInArabicWords(document.amount, document.currencyName, document.subCurrencyName, document.fractionDigits))}</p>` : ""}
      ${settings.show_notes && document.notes ? `<div class="notes"><small>ملاحظات</small><p>${escapeHtml(document.notes)}</p></div>` : ""}
      ${settings.show_barcode && context.barcodeSvg ? `<div class="barcode">${context.barcodeSvg}</div>` : ""}
    </div>
    ${settings.show_totals && document.totals?.length ? `<div class="totals">${document.totals.map(total => `<div class="${total.strong ? "strong" : ""}"><span>${escapeHtml(total.label)}</span><b dir="ltr">${escapeHtml(typeof total.value === "number" ? total.value.toLocaleString("en-US", amountFractionOptions()) : total.value)}</b></div>`).join("")}</div>` : ""}
  </div>
  ${signatures.length ? `<div class="signatures">${signatures.map(label => `<div><span></span><small>${escapeHtml(label)}</small></div>`).join("")}</div>` : ""}
  ${settings.show_footer && (settings.footer_text || meta.length) ? `<footer class="foot">${settings.footer_text ? `<p>${escapeHtml(settings.footer_text)}</p>` : ""}${meta.length ? `<small>${escapeHtml(meta.join(" · "))}</small>` : ""}</footer>` : ""}
</section>`
}

// قسيمة المطبخ (HTML للطباعة من المتصفح/الجوال) — نفس تخطيط win-service.ts layoutKitchen
function kitchenHtml(document: PrintDocument, settings: VoucherPrintSettings, context: PrintContext, options: { preview?: boolean }) {
  const slip = document.kitchen!
  const paper = paperDimensions(settings)
  const [datePart, timePart] = String(slip.time || "").split(" ")
  const totalQty = slip.items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)
  const items = slip.items.map(item => `<div class="k-item">
    <div class="k-row"><b class="k-qty" dir="ltr">${escapeHtml(item.quantity)}</b><b class="k-name">${escapeHtml(item.name)}</b></div>
    ${item.options ? `<p class="k-sub">◦ ${escapeHtml(item.options)}</p>` : ""}
    ${(item.extras || []).map(extra => `<p class="k-sub">+ ${escapeHtml(extra)}</p>`).join("")}
    ${item.note ? `<p class="k-note">ملاحظة: ${escapeHtml(item.note)}</p>` : ""}
  </div>`).join("")
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escapeHtml(slip.station)} ${escapeHtml(document.code)}</title>
<style>
@page{size:${paper.widthMm}mm auto;margin:${settings.margin_top_mm}mm ${settings.margin_right_mm}mm ${settings.margin_bottom_mm}mm ${settings.margin_left_mm}mm;${blankPageMarginBoxes()}}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:${options.preview ? "#e2e8f0" : "#fff"}}
body{font-family:"${settings.font_family}",Tahoma,Arial,sans-serif;color:#000;font-size:13px;line-height:1.4;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.k{display:flex;flex-direction:column;gap:2mm${options.preview ? `;width:${paper.widthMm}mm;margin:6mm auto;padding:3mm;background:#fff;box-shadow:0 6px 24px rgb(15 23 42/18%)` : ""}}
.k-company{text-align:center;color:#555;font-size:11px}
.k-station{background:#e8e8e8;text-align:center;font-weight:800;font-size:18px;padding:1.2mm}
.k-place{border:3px double #000;text-align:center;font-weight:900;font-size:${slip.place.length > 14 ? 22 : 30}px;padding:1.5mm;line-height:1.2}
.k-meta{display:flex;justify-content:space-between;align-items:flex-end;font-weight:700}
.k-meta .k-time{font-size:17px}
.k-meta small{display:block;color:#555;font-weight:400;font-size:10px;text-align:start}
.k-info{font-size:12px;overflow-wrap:anywhere}
.k-dash{border-top:1.5px dashed #000}
.k-item{padding:1.2mm 0;border-bottom:1px solid #bbb}
.k-item:last-child{border-bottom:0}
.k-row{display:flex;gap:2mm;align-items:flex-start}
.k-qty{flex:none;min-width:10mm;border:1.5px solid #000;text-align:center;font-size:19px;line-height:1.3}
.k-name{font-size:15px;line-height:1.35;padding-top:.6mm}
.k-sub{padding-inline-start:12mm;font-size:12.5px}
.k-note{margin-inline-start:12mm;margin-top:.8mm;background:#e8e8e8;padding:.6mm 1.5mm;font-weight:700;font-size:12.5px}
.k-foot{border-top:3px double #000;padding-top:1.2mm;text-align:center;font-weight:700;font-size:12px}
</style></head><body><section class="k">
  ${context.company.name ? `<p class="k-company">${escapeHtml(context.company.name)}</p>` : ""}
  <div class="k-station">${escapeHtml(slip.station)}</div>
  <div class="k-place">${escapeHtml(slip.place)}</div>
  <div class="k-meta"><span class="k-time">${escapeHtml(timePart || datePart || "")}${timePart && datePart ? `<small>${escapeHtml(datePart)}</small>` : ""}</span><span dir="ltr">#${escapeHtml(document.code)}</span></div>
  ${slip.location ? `<p class="k-info">الموقع: <b>${escapeHtml(slip.location)}</b></p>` : ""}
  ${slip.waiter ? `<p class="k-info">النادل: <b>${escapeHtml(slip.waiter)}</b></p>` : ""}
  <div class="k-dash"></div>
  ${items}
  ${slip.note ? `<p class="k-note" style="margin:0">ملاحظة الطلب: ${escapeHtml(slip.note)}</p>` : ""}
  <div class="k-foot">عدد الأصناف: ${slip.items.length} · مجموع الكميات: ${Math.round(totalQty * 1000) / 1000}</div>
</section></body></html>`
}

export function renderPrintHtml(document: PrintDocument, settings: VoucherPrintSettings, context: PrintContext, options: { preview?: boolean; previewScale?: number; pdfExport?: boolean } = {}) {
  if (document.kitchen) return kitchenHtml(document, settings, context, options)
  const paper = paperDimensions(settings)
  const accent = settings.accent_color
  const base = settings.font_size
  const compact = paper.widthMm < 120
  const pageSize = paper.receipt ? `${paper.widthMm}mm auto` : `${paper.widthMm}mm ${paper.heightMm}mm`
  const pageNumbers = settings.show_page_numbers && !paper.receipt ? `@bottom-center{content:"صفحة " counter(page) " من " counter(pages);font:9px ${settings.font_family},Arial,sans-serif;color:#64748b}` : ""
  // 2026-12-10: مربعات هوامش فارغة ⇐ لا يطبع المتصفح ترويسته وتذييله (التاريخ/عنوان الصفحة/الرابط) فوق السند
  const blankBoxes = blankPageMarginBoxes(pageNumbers ? ["bottom-center"] : [])
  const templateCss = settings.template === "classic"
    ? `.head{border:2px solid #111;border-radius:0;padding:3mm}.lines th{background:#e5e7eb;color:#111}.lines th,.lines td{border:1px solid #111}.totals{border-radius:0;border-color:#111}`
    : settings.template === "minimal"
      ? `.head{border:0;border-bottom:1px solid #cbd5e1;padding:0 0 3mm}.lines th{background:transparent;color:#111;border-bottom:1.5px solid #111}.lines td{border-bottom:1px solid #e2e8f0}.totals{border:0;background:#f8fafc}`
      : ""
  const pdfExportCss = options.pdfExport
    ? `.pdf-export .doc-title{display:block;min-height:8mm;padding:1.5mm 4mm;line-height:1.8;overflow:visible}
.pdf-export .copy-label{display:block;padding:0.8mm 0;line-height:1.8;overflow:visible}
.pdf-export .lines th{padding-top:3mm;padding-bottom:3mm;line-height:1.8;vertical-align:middle}
.pdf-export .lines td{line-height:1.5}
.pdf-export .summary-side{gap:3mm}
.pdf-export .notes{padding-bottom:2mm}
.pdf-export .barcode{padding-top:1mm}
.pdf-export .barcode svg{display:block}`
    : ""
  const pdfFontLink = options.pdfExport
    ? '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Cairo:wght@200;300;400;500;600;700;800;900&family=Tajawal:wght@200;300;400;500;600;700;800;900&family=Amiri:wght@400;700&family=Noto+Sans+Arabic:wght@100;200;300;400;500;600;700;800;900&display=swap" rel="stylesheet">'
    : ""
  const copies = copyLabelsFor(settings, document.copyLabel)
  const body = copies.map(label => copyHtml(document, settings, context, label)).join("")

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escapeHtml(document.title)} ${escapeHtml(document.code)}</title>${pdfFontLink}
<style>
@page{size:${pageSize};margin:${settings.margin_top_mm}mm ${settings.margin_right_mm}mm ${settings.margin_bottom_mm}mm ${settings.margin_left_mm}mm;${pageNumbers}${blankBoxes}}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:${options.preview ? "#e2e8f0" : "#fff"}}
${options.preview && options.previewScale ? `html{zoom:${options.previewScale.toFixed(3)}}` : ""}
body{font-family:"${settings.font_family}",Cairo,Tahoma,Arial,sans-serif;font-size:${base}px;color:#0f172a;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.copy{display:flex;flex-direction:column;gap:${compact ? 2 : 3.5}mm;break-after:page}
.copy:last-child{break-after:auto}
${options.preview ? `.copy{width:${paper.widthMm}mm;min-height:${paper.receipt ? 120 : paper.heightMm}mm;margin:6mm auto;padding:${settings.margin_top_mm}mm ${settings.margin_right_mm}mm ${settings.margin_bottom_mm}mm ${settings.margin_left_mm}mm;background:#fff;box-shadow:0 6px 24px rgb(15 23 42/18%)}` : ""}
.head{display:flex;${compact ? "flex-direction:column;align-items:stretch;text-align:center;" : "align-items:center;justify-content:space-between;"}gap:3mm;padding:3mm 4mm;border:1px solid ${accent}33;border-top:4px solid ${accent};border-radius:3mm}
.brand{display:flex;align-items:center;gap:3mm;${compact ? "flex-direction:column;" : ""}min-width:0}
.logo{width:${compact ? 14 : 20}mm;height:${compact ? 14 : 20}mm;object-fit:contain}
.brand h1{font-size:${base * 1.5}px;font-weight:800;color:${accent}}
.brand p{font-size:${base * 0.85}px;color:#475569}
.doc{display:flex;flex-direction:column;align-items:center;text-align:center;gap:1.2mm;flex-shrink:0;min-width:34mm}
.doc-title{padding:1mm 4mm;border-radius:999px;color:#fff;background:${accent};font-weight:800;font-size:${base * 1.15}px}
/* الشعار كترويسة داخل صندوق الرأس: شريط بارتفاع محدود، وتحته صف اسم الشركة وبيانات السند */
.head.has-banner{flex-direction:column;align-items:stretch;gap:2.5mm}
td.code{white-space:nowrap;font-variant-numeric:tabular-nums}
.banner{display:block;margin:-1mm -2mm 0;padding-bottom:2.5mm;border-bottom:1px dashed ${accent}33}
/* 2026-12-10: بعرض الصندوق كاملاً وبارتفاع ثابت من الإعدادات (logo_banner_height_mm) — الصورة يُعاد تحجيمها لتملأ الشريط */
.banner img{display:block;width:100%;height:${settings.logo_banner_height_mm}mm;object-fit:fill}
.head-row{display:flex;align-items:center;justify-content:space-between;gap:3mm}
.doc-title{display:inline-block;line-height:1.6}
.copy-label{display:inline-block;padding:0.3mm 2.5mm;border:1px solid ${accent}55;border-radius:999px;font-size:${base * 0.8}px;font-weight:700;line-height:1.5;color:${accent};background:${accent}0d}
.doc b{font-size:${base * 1.1}px;font-variant-numeric:tabular-nums}
.doc small{color:#64748b;font-size:${base * 0.85}px}
.header-text{text-align:center;font-weight:700;white-space:pre-wrap}
.fields{display:grid;grid-template-columns:repeat(${compact ? 2 : 3},minmax(0,1fr));gap:1mm 4mm}
.fields>div{min-width:0;overflow-wrap:anywhere}
.fields small{color:#64748b;font-size:${base * 0.85}px}
.fields b{font-size:${base * 0.95}px}
.lines{width:100%;border-collapse:collapse;table-layout:fixed;font-size:${base * (compact ? 0.82 : 0.9)}px}
.lines thead{display:table-header-group}
.lines tr{break-inside:avoid}
.lines th{padding:1.6mm 1.2mm;color:#fff;background:${accent};font-weight:700;text-align:center;vertical-align:middle;line-height:1.25;white-space:normal;word-break:normal;overflow-wrap:break-word;hyphens:none}
.lines td{padding:1.4mm 1.2mm;border-bottom:1px solid #e2e8f0;overflow-wrap:anywhere;vertical-align:top}
.lines tbody tr:nth-child(even) td{background:#f8fafc}
.lines .num{text-align:center;font-variant-numeric:tabular-nums;white-space:nowrap}
.lines .center{text-align:center}
.info-box{padding:2mm 3mm;border:1px solid #334155;break-inside:avoid}
.info-box-title{display:block;margin-bottom:1mm;font-size:${base * 0.95}px}
.info-box-items{display:flex;flex-wrap:wrap;gap:1mm 10mm}
.info-box-items small{color:#334155;font-size:${base * 0.9}px;font-weight:700}
.words-box b{font-size:${base * 0.95}px}
.section-title{margin-top:2mm;font-size:${base}px;font-weight:800}
.summary{display:flex;${compact ? "flex-direction:column;" : ""}gap:3mm;align-items:flex-start;break-inside:avoid}
.summary-side{flex:1;display:flex;flex-direction:column;gap:2mm;min-width:0}
.words{padding:2mm 3mm;border-inline-start:3px solid ${accent};background:${accent}10;font-weight:700}
.notes small{color:#64748b;font-size:${base * 0.8}px}
.notes p{white-space:pre-wrap}
.barcode svg{max-width:60mm;height:auto}
.totals{${compact ? "width:100%;" : "min-width:62mm;"}padding:2mm 3mm;border:1px solid #e2e8f0;border-radius:2mm}
.totals>div{display:flex;justify-content:space-between;gap:4mm;padding:0.8mm 0}
.totals>div.strong{margin-top:1mm;padding-top:1.5mm;border-top:1.5px solid ${accent};color:${accent};font-size:${base * 1.15}px;font-weight:800}
.signatures{display:grid;grid-template-columns:repeat(auto-fit,minmax(${compact ? 22 : 35}mm,1fr));gap:6mm;margin-top:${compact ? 4 : 10}mm;break-inside:avoid}
.signatures>div{display:flex;flex-direction:column;align-items:center;gap:1.5mm}
.signatures span{width:100%;border-bottom:1px dashed #94a3b8;height:${compact ? 6 : 10}mm}
.signatures small{color:#475569;font-weight:700}
.foot{margin-top:auto;padding-top:2mm;border-top:1px solid #e2e8f0;text-align:center;color:#475569;font-size:${base * 0.8}px}
${templateCss}
${pdfExportCss}
</style></head><body${options.pdfExport ? ' class="pdf-export"' : ""}>${body}</body></html>`
}

/** مربعات هوامش @page فارغة: وجودها يمنع Chrome من طباعة ترويسة/تذييل المتصفح (التاريخ، العنوان، الرابط، رقم الصفحة).
 *  `used`: مربعات يملؤها القالب نفسه (مثل bottom-center لترقيم الصفحات) فلا تُفرَّغ. */
export function blankPageMarginBoxes(used: string[] = []) {
  return ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"]
    .filter((box) => !used.includes(box)).map((box) => `@${box}{content:""}`).join("")
}
