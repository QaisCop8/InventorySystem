// ورقة القص للورشة (A4 أفقي): لكل صنف قطاع — البارات بالترتيب مع رسم نسبي للقطع والشفرة والباقي (فضلة/هدر)
// وقائمة القطع (الطول، الزاوية، الفتحة)، ثم قائمة ألواح الزجاج. الأطوال بالمليمتر.

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!))
const mm = (value: unknown) => Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 1 })
const STATUS: Record<string, string> = { draft: "مسودة", confirmed: "معتمدة", cut: "منفَّذة", cancelled: "ملغاة" }
const PALETTE = ["#2f80b7", "#3aa17e", "#c9822b", "#8a5cc2", "#c4495a", "#2a9aa5", "#6d7d2f", "#b8578f"]

export function renderCutSheetHtml(plan: any, settings: Record<string, unknown>) {
  const company = String(settings.company_name ?? "")
  const summary = plan.summary || {}
  const products: any[] = summary.products || []
  const sections = products.map((product) => {
    const bars = plan.bars.filter((bar: any) => Number(bar.product_id) === Number(product.product_id))
    // لون ثابت لكل فتحة على مستوى الصنف
    const refs = [...new Set(bars.flatMap((bar: any) => (bar.cuts || []).map((cut: any) => cut.ref || cut.label)))] as string[]
    const color = (ref: string) => PALETTE[refs.indexOf(ref) % PALETTE.length]
    const rows = bars.map((bar: any) => {
      const total = Number(bar.stock_length_mm) || 1
      const trim = bar.source === "new" ? (Number(bar.stock_length_mm) - Number(bar.used_mm) - Number(bar.kerf_loss_mm) - Number(bar.remaining_mm)) / 2 : 0
      const kerfEach = bar.cuts.length ? Number(bar.kerf_loss_mm) / bar.cuts.length : 0
      const segments = [
        trim > 0.5 ? `<span class="seg trim" style="width:${trim / total * 100}%"></span>` : "",
        ...(bar.cuts || []).map((cut: any) => `<span class="seg cut" style="width:${Number(cut.length_mm) / total * 100}%;background:${color(cut.ref || cut.label)}" title="${esc(cut.label)}">${Number(cut.length_mm) / total > 0.07 ? mm(cut.length_mm) : ""}</span>${kerfEach ? `<span class="seg kerf" style="width:${kerfEach / total * 100}%"></span>` : ""}`),
        Number(bar.remaining_mm) > 0 ? `<span class="seg ${bar.leftover_kind}" style="width:${Number(bar.remaining_mm) / total * 100}%">${Number(bar.remaining_mm) / total > 0.07 ? mm(bar.remaining_mm) : ""}</span>` : "",
        trim > 0.5 ? `<span class="seg trim" style="width:${trim / total * 100}%"></span>` : "",
      ].join("")
      const cuts = (bar.cuts || []).map((cut: any) => `<span class="chip"><i style="background:${color(cut.ref || cut.label)}"></i><b>${mm(cut.length_mm)}</b>${cut.angle ? ` ∠${esc(cut.angle)}` : ""} ${esc(cut.label)}</span>`).join("")
      const source = bar.source === "offcut" ? `فضلة #${esc(bar.offcut_id)}${bar.offcut_location ? ` (${esc(bar.offcut_location)})` : ""}` : "بار جديد"
      const leftover = bar.leftover_kind === "offcut" ? `<span class="keep">فضلة ${mm(bar.remaining_mm)}${bar.produced_offcut_id ? ` #${esc(bar.produced_offcut_id)}` : ""}</span>` : bar.leftover_kind === "waste" ? `<span class="waste">هدر ${mm(bar.remaining_mm)}</span>` : ""
      return `<tr><td class="no">${esc(bar.bar_no)}<input type="checkbox"></td><td class="src">${source}<br><small>${mm(bar.stock_length_mm)}</small></td>
        <td><div class="bar" dir="ltr">${segments}</div><div class="chips">${cuts}</div></td><td class="left">${leftover}</td></tr>`
    }).join("")
    return `<section class="product"><h2>${esc(product.product_code)} — ${esc(product.product_name)}</h2>
      <p class="facts"><span>طول البار: <b>${mm(product.bar_length_mm)}</b></span><span>بارات جديدة: <b>${esc(product.new_bars)}</b></span><span>فضلات مستخدمة: <b>${esc(product.offcuts_used)}</b></span>
      <span>قطع: <b>${esc(product.pieces)}</b></span><span>الكفاءة: <b>${esc(product.efficiency)}%</b></span><span>هدر: <b>${mm(product.waste_mm)}</b></span><span>فضلات ناتجة: <b>${mm(product.new_offcuts_mm)}</b></span></p>
      <table><thead><tr><th>#</th><th>المصدر</th><th>القطع من اليسار إلى اليمين (مم)</th><th>الباقي</th></tr></thead><tbody>${rows}</tbody></table></section>`
  }).join("")
  const glass = (summary.glass || []) as any[]
  const glassTable = glass.length ? `<section class="product"><h2>قائمة ألواح الزجاج / الشبك</h2><table><thead><tr><th>الصنف</th><th>العرض</th><th>الارتفاع</th><th>العدد</th><th>م²</th><th>الفتحات</th></tr></thead><tbody>
    ${glass.map((row) => `<tr><td>${esc(row.product_code)} - ${esc(row.product_name)}</td><td class="n">${mm(row.width_mm)}</td><td class="n">${mm(row.height_mm)}</td><td class="n"><b>${esc(row.count)}</b></td><td class="n">${esc(row.area_m2)}</td><td>${esc((row.refs || []).join("، "))}</td></tr>`).join("")}
    </tbody></table></section>` : ""
  const errors = (summary.errors || []) as string[]
  const t = summary.totals || {}
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(`ورقة قص ${plan.plan_no}`)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#e9eef2;color:#16303d;font-family:"Segoe UI",Tahoma,Arial,sans-serif;font-size:12px}
.sheet{width:297mm;margin:12px auto;background:#fff;padding:10mm;box-shadow:0 8px 30px #0002}
header{display:flex;justify-content:space-between;align-items:end;border-bottom:3px solid #1e3a4a;padding-bottom:8px}header h1{margin:0;font-size:20px}header p{margin:3px 0 0;color:#5d7380}
.totals{display:flex;flex-wrap:wrap;gap:6px 14px;margin:8px 0;padding:8px;border-radius:8px;background:#f2f7fa}.errors{margin:8px 0;padding:8px;border:1px solid #e3a5a5;border-radius:8px;background:#fdf1f1;color:#922}
.product{margin-top:12px;break-inside:auto}.product h2{margin:0 0 4px;font-size:15px;color:#0f6c8c}.facts{display:flex;flex-wrap:wrap;gap:4px 14px;margin:0 0 6px;color:#3c5260}
table{width:100%;border-collapse:collapse}th{background:#1e3a4a;color:#fff;padding:5px;font-size:11px;text-align:right}td{border-bottom:1px solid #e3eaee;padding:5px;vertical-align:middle}tr{break-inside:avoid}
.no{width:44px;font-weight:700;text-align:center}.no input{display:block;margin:3px auto 0;width:14px;height:14px}.src{width:100px;font-size:11px}.left{width:110px;font-size:11px}.n{text-align:left;font-variant-numeric:tabular-nums}
.bar{display:flex;height:26px;border:1.5px solid #1e3a4a;border-radius:3px;overflow:hidden;background:#fff}
.seg{display:flex;align-items:center;justify-content:center;height:100%;color:#fff;font-size:10px;font-weight:700;overflow:hidden;white-space:nowrap}
.seg.cut{border-inline-end:1px solid #fff}.seg.kerf{background:#222}.seg.trim{background:repeating-linear-gradient(45deg,#999 0 3px,#ddd 3px 6px)}
.seg.offcut{background:#d9f2e4;color:#1d6b43}.seg.waste{background:repeating-linear-gradient(45deg,#f3c0c0 0 4px,#fbe3e3 4px 8px);color:#922}
.chips{display:flex;flex-wrap:wrap;gap:3px 8px;margin-top:4px}.chip{font-size:10.5px;color:#334}.chip i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-inline-end:3px}
.keep{color:#1d6b43;font-weight:700}.waste{color:#a33}
.toolbar{position:fixed;top:10px;left:10px}.toolbar button{padding:8px 14px;border:0;border-radius:8px;background:#0f6c8c;color:#fff;font-weight:700;cursor:pointer}
@page{size:A4 landscape;margin:7mm}@media print{body{background:#fff}.sheet{margin:0;width:auto;box-shadow:none;padding:0}.toolbar{display:none}}
</style></head><body><div class="toolbar"><button onclick="window.print()">طباعة</button></div><main class="sheet">
<header><div><h1>ورقة القص ${esc(plan.plan_no)}</h1><p>${esc(`${plan.project_code} — ${plan.project_name}`)}${plan.customer_name ? ` · ${esc(plan.customer_name)}` : ""} · ${esc(STATUS[plan.status] || plan.status)}</p></div>
<div style="text-align:left"><b>${esc(company)}</b><p>شفرة ${mm(plan.kerf_mm)} مم · تشذيب ${mm(plan.trim_mm)} مم لكل طرف · أقل فضلة ${mm(plan.min_offcut_mm)} مم</p></div></header>
<div class="totals"><span>بارات جديدة: <b>${esc(t.new_bars ?? 0)}</b></span><span>فضلات مستخدمة: <b>${esc(t.offcuts_used ?? 0)}</b></span><span>قطع: <b>${esc(t.pieces ?? 0)}</b></span>
<span>الكفاءة: <b>${esc(t.efficiency ?? 0)}%</b></span><span>هدر: <b>${mm(t.waste_mm)}</b> مم</span><span>فضلات ناتجة: <b>${mm(t.new_offcuts_mm)}</b> مم</span><span>وزن البارات الجديدة: <b>${mm(t.weight_kg)}</b> كغم</span></div>
${errors.length ? `<div class="errors"><b>تنبيهات:</b><br>${errors.map(esc).join("<br>")}</div>` : ""}
${sections}${glassTable}</main></body></html>`
}
