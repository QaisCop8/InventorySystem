import React from "react" // satori/JSX خارج Next (سكربتات الاختبار) تحتاجه
import { readFile } from "node:fs/promises"
import path from "node:path"
import { ImageResponse } from "next/og"

// صورة البطاقة الرقمية (PNG) لإرسالها على واتساب/البريد — 2026-12-25.
// satori (next/og) يشكّل الحروف العربية ويرتّب الكلمات RTL؛ الخط TTF محلي (assets/fonts، رخصة OFL) لأن woff2 غير مدعوم.
// الباركود CODE128 من مُرمِّز JsBarcode نفسه الذي تعرضه صفحة البطاقة ⇐ نفس الأشرطة التي يقرؤها الكاشير.

export type CardImageData = {
  company_name: string
  program_name: string
  holder: string
  card_number: string
  tier?: string | null
  logo?: string | null
}

const W = 900
const H = 560

let fontsPromise: Promise<{ regular: Buffer; bold: Buffer }> | null = null
function loadFonts() {
  if (!fontsPromise) {
    const dir = path.join(process.cwd(), "assets", "fonts")
    fontsPromise = Promise.all([readFile(path.join(dir, "IBMPlexSansArabic-Regular.ttf")), readFile(path.join(dir, "IBMPlexSansArabic-Bold.ttf"))])
      .then(([regular, bold]) => ({ regular, bold }))
      .catch((error) => { fontsPromise = null; throw error })
  }
  return fontsPromise
}

/** أشرطة CODE128 كمقاطع [عرض, أسود؟] */
function barcodeRuns(value: string): Array<[number, boolean]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const encoders = require("jsbarcode/bin/barcodes").default
  const encoder = new encoders.CODE128(value, {})
  if (!encoder.valid()) return []
  const bits = String(encoder.encode().data)
  const runs: Array<[number, boolean]> = []
  for (const bit of bits) {
    const black = bit === "1"
    const last = runs[runs.length - 1]
    if (last && last[1] === black) last[0] += 1
    else runs.push([1, black])
  }
  return runs
}

// satori يرتّب كلمات السطر يساراً⇠يميناً (العربية تظهر معكوسة الترتيب والمسافات غير منتظمة) ⇐ كل مقطع عنصر مستقل
// في صف row-reverse: الكلمات العربية واحدة واحدة، والكلمات اللاتينية/الأرقام المتتالية مقطع LTR واحد بترتيبها.
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/
function rtlRuns(text: string) {
  const runs: string[] = []
  let latin: string[] = []
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    if (ARABIC.test(word)) { if (latin.length) { runs.push(latin.join(" ")); latin = [] } runs.push(word) }
    else latin.push(word)
  }
  if (latin.length) runs.push(latin.join(" "))
  return runs
}
// satori يقيس عرض الكلمة العربية بالحروف المنفصلة فتبقى فراغات بعد الكلمات ⇐ تُحوَّل الكلمة إلى «أشكال العرض» المتصلة
// (U+FE80…) بترتيب مرئي (مقاطع معكوسة)، فيُقاس العرض الفعلي ولا يعيد satori تشكيلها.
// ترتيب الحروف U+0621…U+064A يطابق كتلة FE80: عدد الأشكال لكل حرف (1 همزة، 2 لا يتصل بما بعده، 4 يتصل بالجهتين)
const FORM_COUNTS: Array<[number, number]> = [[0x621, 1], [0x622, 2], [0x623, 2], [0x624, 2], [0x625, 2], [0x626, 4], [0x627, 2], [0x628, 4], [0x629, 2],
  [0x62a, 4], [0x62b, 4], [0x62c, 4], [0x62d, 4], [0x62e, 4], [0x62f, 2], [0x630, 2], [0x631, 2], [0x632, 2], [0x633, 4], [0x634, 4], [0x635, 4], [0x636, 4],
  [0x637, 4], [0x638, 4], [0x639, 4], [0x63a, 4], [0x641, 4], [0x642, 4], [0x643, 4], [0x644, 4], [0x645, 4], [0x646, 4], [0x647, 4], [0x648, 2], [0x649, 2], [0x64a, 4]]
const FORMS = new Map<number, { base: number; count: number }>()
{ let next = 0xfe80; for (const [code, count] of FORM_COUNTS) { FORMS.set(code, { base: next, count }); next += count } }
const LAM_ALEF: Record<number, number> = { 0x622: 0xfef5, 0x623: 0xfef7, 0x625: 0xfef9, 0x627: 0xfefb }
const isMark = (code: number) => (code >= 0x64b && code <= 0x65f) || code === 0x670
const TATWEEL = 0x640
const joinsAfter = (code?: number) => code === TATWEEL || (code != null && FORMS.get(code)?.count === 4)
const joinsBefore = (code?: number) => code === TATWEEL || (code != null && (FORMS.get(code)?.count ?? 0) >= 2)

function shapeArabicWord(word: string) {
  const clusters: Array<{ code: number; marks: string }> = []
  for (const ch of word) {
    const code = ch.codePointAt(0) as number
    if (isMark(code) && clusters.length) clusters[clusters.length - 1].marks += ch
    else clusters.push({ code, marks: "" })
  }
  const out: string[] = []
  for (let i = 0; i < clusters.length; i++) {
    const { code, marks } = clusters[i]
    const prev = clusters[i - 1]?.code, next = clusters[i + 1]?.code
    const connectPrev = joinsAfter(prev) && joinsBefore(code)
    if (code === 0x644 && next != null && LAM_ALEF[next]) {
      out.push(String.fromCodePoint(LAM_ALEF[next] + (connectPrev ? 1 : 0)) + marks + clusters[i + 1].marks)
      i++
      continue
    }
    const form = FORMS.get(code)
    if (!form) { out.push(String.fromCodePoint(code) + marks); continue }
    const connectNext = form.count === 4 && joinsBefore(next)
    const index = form.count === 1 ? 0 : form.count === 2 ? (connectPrev ? 1 : 0) : connectPrev && connectNext ? 3 : connectPrev ? 1 : connectNext ? 2 : 0
    out.push(String.fromCodePoint(form.base + index) + marks)
  }
  return out.reverse().join("")
}

function Rtl({ text, style }: { text: string; style: Record<string, unknown> }) {
  const runs = rtlRuns(text).map((run) => (ARABIC.test(run) ? shapeArabicWord(run) : run))
  const size = Number(style.fontSize) || 20
  return (
    <div style={{ display: "flex", flexDirection: "row-reverse", flexWrap: "nowrap", gap: Math.round(size * 0.3), ...style }}>
      {runs.length ? runs.map((run, index) => <span key={index}>{run}</span>) : <span> </span>}
    </div>
  )
}

// صورة الشعار: satori يقبل PNG/JPEG كرابط data أو http فقط
const usableLogo = (logo?: string | null) => (logo && /^(data:image\/(png|jpe?g);base64,|https?:\/\/)/i.test(logo) ? logo : null)

function cardElement(data: CardImageData, withLogo: boolean) {
  const runs = barcodeRuns(data.card_number)
  const modules = runs.reduce((sum, [width]) => sum + width, 0) || 1
  const unit = Math.max(2, Math.min(4, Math.floor(560 / modules)))
  const logo = withLogo ? usableLogo(data.logo) : null
  const rtl = { display: "flex", flexDirection: "column" as const, alignItems: "flex-end" as const }
  return (
    <div style={{ width: W, height: H, display: "flex", flexDirection: "column", background: "#f3f1ea", padding: 28, fontFamily: "Plex" }}>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, borderRadius: 34, overflow: "hidden", background: "#ffffff", boxShadow: "0 12px 30px rgba(6,78,59,0.25)" }}>
        <div style={{ display: "flex", flexDirection: "column", height: 250, padding: "28px 36px", backgroundImage: "linear-gradient(135deg, #14532d 0%, #166534 55%, #0b3b20 100%)", color: "#ffffff" }}>
          <div style={{ display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
            {logo ? <img src={logo} width={76} height={76} style={{ borderRadius: 18, background: "#ffffff", padding: 6, objectFit: "contain" }} /> : <div style={{ display: "flex", width: 10 }} />}
            <div style={rtl}>
              <Rtl text={data.company_name} style={{ fontSize: 24, color: "#d1fae5" }} />
              <Rtl text={data.program_name} style={{ fontSize: 44, fontWeight: 700, color: "#fde68a", marginTop: 2 }} />
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", marginTop: "auto" }}>
            {data.tier ? <div style={{ display: "flex", background: "#fcd34d", color: "#3b2a05", fontSize: 22, fontWeight: 700, borderRadius: 999, padding: "6px 20px" }}><Rtl text={data.tier} style={{ fontSize: 22 }} /></div> : <div style={{ display: "flex", width: 10 }} />}
            <div style={rtl}>
              <Rtl text="حامل البطاقة" style={{ fontSize: 20, color: "#a7f3d0" }} />
              <Rtl text={data.holder} style={{ fontSize: 34, fontWeight: 700 }} />
            </div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", flex: 1, paddingTop: 22 }}>
          <Rtl text="اعرض الباركود للكاشير عند الدفع" style={{ fontSize: 22, color: "#64748b" }} />
          <div style={{ display: "flex", flexDirection: "row", height: 110, marginTop: 14, padding: "0 24px", background: "#ffffff" }}>
            {runs.map(([width, black], index) => <div key={index} style={{ display: "flex", width: width * unit, height: 110, background: black ? "#0f172a" : "#ffffff" }} />)}
          </div>
          <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: 8, color: "#0f172a", marginTop: 10 }}>{data.card_number}</div>
        </div>
      </div>
    </div>
  )
}

/** PNG البطاقة — شعار لا يُقرأ ⇐ تُعاد المحاولة بدونه */
export async function renderLoyaltyCardPng(data: CardImageData): Promise<Buffer> {
  const { regular, bold } = await loadFonts()
  const fonts = [{ name: "Plex", data: regular, weight: 400 as const, style: "normal" as const }, { name: "Plex", data: bold, weight: 700 as const, style: "normal" as const }]
  const render = async (withLogo: boolean) => Buffer.from(await new ImageResponse(cardElement(data, withLogo), { width: W, height: H, fonts }).arrayBuffer())
  if (!usableLogo(data.logo)) return render(false)
  try { return await render(true) } catch { return render(false) }
}
