import JsBarcode from "jsbarcode"
import type { Row } from "./shared"

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char] as string)

/** ملصقات الأصول (50×30مم، ملصق في كل صفحة): الباركود المسجل إن كان CODE128 صالحاً، وإلا رقم الأصل — وكلاهما يقبله الجرد */
export function printAssetLabels(assets: Row[]) {
  const labels = assets.map(asset => {
    const stored = String(asset.barcode ?? "").trim()
    const code = /^[\x20-\x7e]+$/.test(stored) ? stored : String(asset.asset_no)
    const canvas = document.createElement("canvas")
    JsBarcode(canvas, code, { format: "CODE128", displayValue: true, fontSize: 18, height: 60, margin: 0 })
    return `<section><b>${escape(asset.name)}</b><img src="${canvas.toDataURL("image/png")}" alt=""><small>${escape([asset.asset_no, asset.location_name].filter(Boolean).join(" · "))}</small></section>`
  })
  const frame = document.createElement("iframe")
  Object.assign(frame.style, { position: "fixed", width: "0", height: "0", border: "0" })
  document.body.appendChild(frame)
  frame.contentDocument?.open()
  frame.contentDocument?.write(`<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>@page{size:50mm 30mm;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Tahoma,Arial,sans-serif;color:#000}
    section{width:50mm;height:30mm;padding:1.5mm 2mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;overflow:hidden;break-after:page}section:last-child{break-after:auto}
    b{font-size:8.5pt;line-height:1.15;max-height:2.3em;overflow:hidden;text-align:center}img{max-width:100%;height:15mm;object-fit:contain}small{font-size:7pt;white-space:nowrap}</style></head><body>${labels.join("")}</body></html>`)
  frame.contentDocument?.close()
  window.setTimeout(() => { frame.contentWindow?.print(); window.setTimeout(() => frame.remove(), 60_000) }, 300)
}
