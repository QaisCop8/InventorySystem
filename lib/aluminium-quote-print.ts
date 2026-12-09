import { openingSvg } from "@/lib/alu-drawing"

// صفحة طباعة عرض سعر الألمنيوم (A4): رأس الشركة، العميل والمشروع، سطر لكل فتحة مع رسمها بالأبعاد، الإجماليات والشروط والتوقيع.
// internal = نسخة داخلية تُظهر التكلفة والهامش (المسار يتحقق من الصلاحية).
const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!))
const money = (value: unknown) => Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const qty = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })
const STATUS: Record<string, string> = { draft: "مسودة", sent: "مُرسل", approved: "معتمد", rejected: "مرفوض", converting: "قيد التحويل", converted: "محوَّل لطلبية", superseded: "مستبدل بمراجعة أحدث" }


export function renderAluQuoteHtml(quote: any, settings: Record<string, unknown>, internal = false) {
  const company = (key: string) => String(settings[key] ?? "")
  const currency = esc(quote.currency_code || "")
  const ref = `${quote.quote_no}${Number(quote.revision) > 1 ? ` R${quote.revision}` : ""}`
  const draftMark = ["draft", "superseded", "rejected"].includes(quote.status) ? `<div class="watermark">${esc(STATUS[quote.status])}</div>` : ""

  const rows = quote.lines.map((line: any, index: number) => {
    const isOpening = line.line_type !== "extra" && Number(line.width_mm) > 0
    const drawing = isOpening ? openingSvg({ width_mm: Number(line.width_mm), height_mm: Number(line.height_mm), sashes: Number(line.sashes), kind: line.system_kind, box: 120, label: line.ref_code }) : ""
    const specs = isOpening ? [
      line.system_name && !String(line.description || "").includes(line.system_name) ? esc(line.system_name) : "",
      `المقاس: <b dir="ltr" style="unicode-bidi:isolate">${Math.round(Number(line.width_mm))} × ${Math.round(Number(line.height_mm))}</b> مم`,
      line.sashes ? `الدرف: ${esc(line.sashes)}` : "",
      line.color ? `اللون: ${esc(line.color)}` : "",
      line.glass_name ? `الزجاج: ${esc(line.glass_name)}` : "",
      line.location ? `المكان: ${esc(line.location)}` : "",
    ].filter(Boolean).join(" · ") : ""
    const cost = internal ? `<td class="num">${money(line.cost_total)}</td><td class="num">${line.effective_margin == null ? "—" : `${qty(line.effective_margin)}%`}</td>` : ""
    return `<tr>
      <td class="idx">${index + 1}</td>
      <td class="draw">${drawing}</td>
      <td><div class="ref">${esc(line.ref_code || "")}</div><div class="desc">${esc(line.description || "")}</div><div class="spec">${specs}</div></td>
      <td class="num">${qty(line.quantity)}</td>
      <td class="num">${isOpening ? qty(line.area_m2) : "—"}</td>
      <td class="num">${money(line.unit_price)}</td>
      <td class="num strong">${money(line.line_total)}</td>${cost}
    </tr>`
  }).join("")
  const t = quote.totals
  const totalRows = [
    ["مجموع البنود", t.lines_total],
    ...(Number(quote.transport_amount) ? [["النقل", quote.transport_amount]] : []),
    ...(Number(quote.other_amount) ? [[quote.other_label || "مصاريف أخرى", quote.other_amount]] : []),
    ...(Number(t.discount_total) ? [["الخصم", t.discount_total, true]] : []),
    ...(Number(quote.vat_percent) ? [["الصافي قبل الضريبة", t.taxable_total], [`الضريبة ${qty(quote.vat_percent)}%`, t.vat_amount]] : []),
  ].map(([label, value, minus]) => `<div class="trow"><span>${esc(label)}</span><b dir="ltr" style="unicode-bidi:isolate">${minus ? "− " : ""}${money(value)} ${currency}</b></div>`).join("")
  const internalBox = internal ? `<div class="internal"><b>نسخة داخلية — لا تُرسل للعميل</b><span>التكلفة: ${money(t.cost_total)} ${currency}</span><span>الربح قبل الضريبة: ${money(t.profit)} ${currency}</span><span>هامش: ${t.cost_total ? qty((Number(t.taxable_total) - Number(t.cost_total)) / Number(t.cost_total) * 100) : "—"}%</span></div>` : ""
  const logo = company("company_logo") ? `<img class="logo" src="${esc(company("company_logo"))}" alt="">` : ""

  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(`عرض سعر ${ref}`)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#e9eef2;color:#16303d;font-family:"Segoe UI",Tahoma,Arial,sans-serif;font-size:12px}
.sheet{position:relative;width:210mm;min-height:297mm;margin:12px auto;background:#fff;padding:14mm 12mm;box-shadow:0 8px 30px #0002;overflow:hidden}
.watermark{position:absolute;top:40%;left:0;right:0;text-align:center;font-size:84px;font-weight:800;color:#c0392b14;transform:rotate(-18deg);pointer-events:none}
header{display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:3px solid #1e3a4a;padding-bottom:10px}
.brand{display:flex;gap:12px;align-items:center}.logo{max-height:60px;max-width:110px;object-fit:contain}.brand h1{margin:0;font-size:19px}.brand p{margin:3px 0 0;color:#5d7380;font-size:11px}
.title{text-align:left}.title h2{margin:0;font-size:20px;color:#0f6c8c}.title .no{font:700 14px Consolas,monospace}.title small{display:block;color:#5d7380}
.meta{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}.meta div{border:1px solid #dbe5ea;border-radius:8px;padding:7px 9px;background:#f8fbfc}.meta small{display:block;color:#6b818d;font-size:10px}.meta b{font-size:12px}
table{width:100%;border-collapse:collapse}th{background:#1e3a4a;color:#fff;padding:7px 6px;font-size:11px;text-align:right}td{border-bottom:1px solid #e3eaee;padding:6px;vertical-align:middle}
tr{break-inside:avoid}.idx{width:22px;text-align:center;color:#6b818d}.draw{width:126px}.ref{font:700 13px Consolas,monospace;color:#0f6c8c}.desc{font-weight:600;margin-top:2px}.spec{color:#5d7380;font-size:10.5px;margin-top:3px;line-height:1.6}
.num{text-align:left;white-space:nowrap;font-variant-numeric:tabular-nums}.strong{font-weight:700}
.bottom{display:grid;grid-template-columns:1fr 78mm;gap:14px;margin-top:12px;break-inside:avoid}.terms{border:1px solid #dbe5ea;border-radius:8px;padding:9px;line-height:1.8;white-space:pre-wrap;color:#3c5260}
.terms h3,.totals h3{margin:0 0 4px;font-size:12px}.totals{border:1px solid #dbe5ea;border-radius:8px;padding:9px}.trow{display:flex;justify-content:space-between;padding:3px 0}
.grand{display:flex;justify-content:space-between;margin-top:6px;padding-top:7px;border-top:2px solid #1e3a4a;font-size:16px;font-weight:800;color:#0f6c8c}
.internal{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px;padding:8px;border:1px dashed #c0392b;border-radius:8px;color:#8e2d22}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:26px;break-inside:avoid}.sign div{border-top:1px solid #8aa0ab;padding-top:6px;text-align:center;color:#5d7380}
.toolbar{position:fixed;top:10px;left:10px;display:flex;gap:6px}.toolbar button{padding:8px 14px;border:0;border-radius:8px;background:#0f6c8c;color:#fff;font-weight:700;cursor:pointer}
@page{size:A4;margin:8mm}@media print{body{background:#fff}.sheet{margin:0;width:auto;min-height:0;box-shadow:none;padding:0}.toolbar{display:none}}
</style></head><body><div class="toolbar"><button onclick="window.print()">طباعة</button></div><main class="sheet">${draftMark}
<header><div class="brand">${logo}<div><h1>${esc(company("company_name"))}</h1><p>${esc([company("company_address"), company("company_phone"), company("company_email")].filter(Boolean).join(" · "))}</p>${company("tax_number") ? `<p>الرقم الضريبي: ${esc(company("tax_number"))}</p>` : ""}</div></div>
<div class="title"><h2>عرض سعر</h2><div class="no">${esc(ref)}</div><small>${esc(STATUS[quote.status] || "")}</small></div></header>
<section class="meta">
<div><small>العميل</small><b>${esc(quote.customer_name || "")}</b></div>
<div><small>المشروع</small><b>${esc(`${quote.project_code} — ${quote.project_name}`)}</b></div>
<div><small>تاريخ العرض</small><b>${esc(String(quote.quote_date).slice(0, 10))}</b></div>
<div><small>صالح حتى</small><b>${esc(quote.valid_until ? String(quote.valid_until).slice(0, 10) : "—")}</b></div>
${quote.site_address ? `<div style="grid-column:span 2"><small>الموقع</small><b>${esc(quote.site_address)}</b></div>` : ""}
${quote.contact_name || quote.contact_phone ? `<div style="grid-column:span 2"><small>جهة الاتصال</small><b>${esc([quote.contact_name, quote.contact_phone].filter(Boolean).join(" — "))}</b></div>` : ""}
</section>
<table><thead><tr><th>#</th><th>الرسم</th><th>البيان</th><th>الكمية</th><th>م²</th><th>سعر الوحدة</th><th>الإجمالي</th>${internal ? "<th>التكلفة</th><th>الهامش</th>" : ""}</tr></thead><tbody>${rows}</tbody></table>
<section class="bottom"><div class="terms"><h3>الشروط والملاحظات</h3>${esc([quote.terms, quote.notes].filter(Boolean).join("\n\n"))}</div>
<div class="totals"><h3>الإجماليات</h3>${totalRows}<div class="grand"><span>الإجمالي</span><span dir="ltr" style="unicode-bidi:isolate">${money(t.grand_total)} ${currency}</span></div></div></section>
${internalBox}
<section class="sign"><div>توقيع الشركة</div><div>موافقة العميل وتوقيعه</div></section>
</main></body></html>`
  return html
}
