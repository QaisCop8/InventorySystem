"use client"

// بطاقات QR للطاولات (الطلب الذاتي — lib/restaurant-guest-orders.ts): صفحة A4 بست بطاقات (شعار الشركة، اسم الطاولة،
// الرمز، «امسح لطلب طعامك») تُطبع من إطار مخفي. الروابط من /api/restaurant/tables/qr.

/** takeaway: رابط الموقع للطلب السفري (البطاقة تعرض «طلب سفري» بدل «طاولة …») */
export type TableQr = { id: number; name: string; location_name: string; guest_ordering: boolean; path: string; takeaway?: boolean }

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string)

export async function loadTableQrs(params: { locationId?: number; tableId?: number }) {
  const search = new URLSearchParams()
  if (params.locationId) search.set("location_id", String(params.locationId))
  if (params.tableId) search.set("table_id", String(params.tableId))
  const response = await fetch(`/api/restaurant/tables/qr?${search}`, { cache: "no-store" })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(String(data?.error || "تعذر تحميل رموز الطاولات"))
  return (data.tables || []) as TableQr[]
}

export const tableQrUrl = (path: string) => `${window.location.origin}${path}`

export async function qrDataUrl(text: string) {
  const QRCode = (await import("qrcode")).default
  return QRCode.toDataURL(text, { errorCorrectionLevel: "M", margin: 1, width: 600, color: { dark: "#064e3b", light: "#ffffff" } })
}

export async function printTableQrCards(tables: TableQr[]) {
  if (!tables.length) throw new Error("لا توجد طاولات للطباعة")
  const companyResponse = await fetch("/api/settings/pos-receipt", { cache: "no-store" }).catch(() => null)
  const company = companyResponse?.ok ? (await companyResponse.json().catch(() => ({})))?.company || {} : {}
  const cards = await Promise.all(tables.map(async (table) => {
    const image = await qrDataUrl(tableQrUrl(table.path))
    return `<section class="card">
      ${company.logo ? `<img class="logo" src="${escapeHtml(String(company.logo))}" alt="">` : ""}
      <div class="company">${escapeHtml(String(company.name || ""))}</div>
      <div class="table"><small>${escapeHtml(table.location_name)}</small>${table.takeaway ? "" : "طاولة "}${escapeHtml(table.name)}</div>
      <img class="qr" src="${image}" alt="">
      <div class="cta">امسح الرمز بكاميرا الجوال<br>واطلب طعامك من طاولتك</div>
      <div class="foot">Scan to order · الدفع عند الكاشير</div>
    </section>`
  }))
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>QR</title><style>
    @page{size:A4;margin:8mm}*{box-sizing:border-box}body{margin:0;font-family:Cairo,"Segoe UI",Tahoma,sans-serif;color:#064e3b}
    .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:6mm}
    .card{height:88mm;border:1.2mm solid #065f46;border-radius:6mm;padding:4mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;text-align:center;break-inside:avoid;page-break-inside:avoid;background:linear-gradient(#fff,#f0fdf4)}
    .logo{max-height:11mm;max-width:40mm;object-fit:contain}.company{font-weight:800;font-size:11pt}
    .table{font-weight:900;font-size:17pt;line-height:1.1}.table small{display:block;font-size:8pt;font-weight:600;color:#047857}
    .qr{width:40mm;height:40mm}.cta{font-size:9.5pt;font-weight:700}.foot{font-size:7pt;color:#059669}
  </style></head><body><div class="grid">${cards.join("")}</div></body></html>`
  const frame = document.createElement("iframe")
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;left:-9999px"
  document.body.appendChild(frame)
  const doc = frame.contentDocument!
  doc.open(); doc.write(html); doc.close()
  await Promise.all(Array.from(doc.images).map((img) => img.complete ? null : new Promise((resolve) => { img.onload = img.onerror = resolve })))
  frame.contentWindow?.focus()
  frame.contentWindow?.print()
  window.setTimeout(() => frame.remove(), 60_000)
}
