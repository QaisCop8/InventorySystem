// رسم فتحة ألمنيوم (SVG نصي) — مشترك بين طباعة عرض السعر والواجهة. المقاس الحقيقي بالمليمتر يُحجَّم داخل مربع.
// النوع يحدد الرمز داخل كل درفة: سحاب = أسهم، مفصلي = مثلث الفتح، قلاب = مثلثان، ثابت = F، أباجور = خطوط أفقية.

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!))

export function openingSvg(input: { width_mm: number; height_mm: number; sashes?: number; kind?: string | null; box?: number; label?: string | null }) {
  const W = Math.max(Number(input.width_mm) || 0, 1), H = Math.max(Number(input.height_mm) || 0, 1)
  const S = Math.min(Math.max(Math.trunc(Number(input.sashes) || 1), 1), 12)
  const box = input.box || 150
  const pad = 22
  const scale = (box - pad * 2) / Math.max(W, H)
  const w = W * scale, h = H * scale
  const x0 = pad + (box - pad * 2 - w) / 2, y0 = pad / 2 + (box - pad * 2 - h) / 2
  const kind = String(input.kind || "")
  const frame = 3
  const parts: string[] = []
  parts.push(`<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#eef5f9" stroke="#1e3a4a" stroke-width="${frame}"/>`)
  const sashW = w / S
  for (let i = 0; i < S; i++) {
    const sx = x0 + i * sashW, inset = 4
    const ix = sx + inset, iy = y0 + inset, iw = sashW - inset * 2, ih = h - inset * 2
    if (i > 0) parts.push(`<line x1="${sx}" y1="${y0}" x2="${sx}" y2="${y0 + h}" stroke="#1e3a4a" stroke-width="1.6"/>`)
    parts.push(`<rect x="${ix}" y="${iy}" width="${Math.max(iw, 1)}" height="${Math.max(ih, 1)}" fill="#d7ecf7" stroke="#5b7d8f" stroke-width="0.8"/>`)
    const cx = ix + iw / 2, cy = iy + ih / 2
    if (kind.startsWith("sliding") || kind === "folding_door") {
      const dir = i % 2 === 0 ? 1 : -1, len = Math.min(iw * 0.35, 18)
      parts.push(`<line x1="${cx - dir * len}" y1="${cy}" x2="${cx + dir * len}" y2="${cy}" stroke="#0f6c8c" stroke-width="1.4"/>`)
      parts.push(`<path d="M${cx + dir * len} ${cy} l${-dir * 5} -3.5 v7 z" fill="#0f6c8c"/>`)
    } else if (kind === "casement_window" || kind === "hinged_door" || kind === "tilt_turn") {
      const hingeLeft = i % 2 === 0
      parts.push(`<path d="M${hingeLeft ? ix + iw : ix} ${iy} L${hingeLeft ? ix : ix + iw} ${cy} L${hingeLeft ? ix + iw : ix} ${iy + ih}" fill="none" stroke="#0f6c8c" stroke-width="0.9" stroke-dasharray="3 2"/>`)
      if (kind === "tilt_turn") parts.push(`<path d="M${ix} ${iy + ih} L${cx} ${iy} L${ix + iw} ${iy + ih}" fill="none" stroke="#0f6c8c" stroke-width="0.9" stroke-dasharray="3 2"/>`)
    } else if (kind === "shutter") {
      for (let y = iy + 6; y < iy + ih; y += 6) parts.push(`<line x1="${ix}" y1="${y}" x2="${ix + iw}" y2="${y}" stroke="#7a99a8" stroke-width="0.6"/>`)
    } else if (kind === "fixed_window" || kind === "curtain_wall" || kind === "shopfront") {
      parts.push(`<text x="${cx}" y="${cy + 4}" font-size="11" text-anchor="middle" fill="#0f6c8c" font-family="Arial">F</text>`)
    }
  }
  // أبعاد: العرض أسفل والارتفاع يمين
  const dimY = y0 + h + 12, dimX = x0 + w + 10
  parts.push(`<line x1="${x0}" y1="${dimY}" x2="${x0 + w}" y2="${dimY}" stroke="#667" stroke-width="0.7"/>`)
  parts.push(`<text x="${x0 + w / 2}" y="${dimY + 9}" font-size="9" text-anchor="middle" fill="#334" font-family="Arial">${esc(Math.round(W))}</text>`)
  parts.push(`<line x1="${dimX}" y1="${y0}" x2="${dimX}" y2="${y0 + h}" stroke="#667" stroke-width="0.7"/>`)
  parts.push(`<text x="${dimX + 3}" y="${y0 + h / 2}" font-size="9" fill="#334" font-family="Arial" transform="rotate(90 ${dimX + 3} ${y0 + h / 2})" text-anchor="middle">${esc(Math.round(H))}</text>`)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" width="${box}" height="${box}" role="img" aria-label="${esc(input.label || "")}">${parts.join("")}</svg>`
}
