// توحيد النص العربي في كل البحث: الهمزات (أ إ آ ٱ ⇐ ا)، التاء المربوطة (ة ⇐ ه)، الألف المقصورة (ى ⇐ ي)، ؤ ⇐ و، ئ ⇐ ي،
// حذف التشكيل والتطويل، الأرقام العربية ⇐ لاتينية، وأحرف صغيرة — فيطابق "مؤسسة" و"موسسه" و"اسامة" و"أسامه" بعضها.
// يُطبَّق على النص المبحوث فيه وعلى عبارة البحث معاً.
export function normalizeArabicSearch(value: unknown): string {
  return String(value ?? "")
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .toLocaleLowerCase()
}

/** هل يحوي النص عبارة البحث (بعد التوحيد)؟ عبارة فارغة ⇐ true */
export function arabicIncludes(text: unknown, query: unknown): boolean {
  const needle = normalizeArabicSearch(query).trim()
  return !needle || normalizeArabicSearch(text).includes(needle)
}

/** كل كلمات عبارة البحث موجودة في النص (بأي ترتيب) */
export function arabicWordsMatch(text: unknown, query: unknown): boolean {
  const haystack = normalizeArabicSearch(text)
  return normalizeArabicSearch(query).split(/\s+/).filter(Boolean).every((word) => haystack.includes(word))
}

/** نفس التوحيد داخل SQL: translate(lower(expr), SQL_ARABIC_FROM, SQL_ARABIC_TO) ILIKE '%' || normalizeArabicSearch(query) || '%' */
export const SQL_ARABIC_FROM = "أإآٱةىؤئ"
export const SQL_ARABIC_TO = "ااااهيوي"

// ── بحث متسامح (2026-12-14): الكاشير والمطعم ──
// «هيكل» الكلمة = بعد التوحيد وحذف حروف المد (ا و ي) ⇐ «فرنش» تطابق «فرينش»، «تركي» تطابق «تركية»
const skeletonCache = new Map<string, string>()
export function arabicSkeleton(value: unknown): string {
  const key = String(value ?? "")
  const cached = skeletonCache.get(key)
  if (cached !== undefined) return cached
  const result = normalizeArabicSearch(key).replace(/[اوي]/g, "")
  if (skeletonCache.size > 60000) skeletonCache.clear()
  skeletonCache.set(key, result)
  return result
}

/** كلمة لاتينية ⇐ نطقها بحروف عربية تقريبياً (french ⇐ فرينش) — للبحث والإملاء الصوتي بالعربية */
export function latinToArabic(word: string): string {
  const pairs: [RegExp, string][] = [
    [/sh|ch/g, "ش"], [/th/g, "ث"], [/kh/g, "خ"], [/gh/g, "غ"], [/ph/g, "ف"], [/ck/g, "ك"], [/qu/g, "كو"],
    [/oo|ou/g, "و"], [/ee|ea|ie/g, "ي"], [/c(?=[eiy])/g, "س"], [/x/g, "كس"],
  ]
  const letters: Record<string, string> = { a: "ا", b: "ب", c: "ك", d: "د", e: "ي", f: "ف", g: "ج", h: "ه", i: "ي", j: "ج", k: "ك", l: "ل", m: "م", n: "ن", o: "و", p: "ب", q: "ق", r: "ر", s: "س", t: "ت", u: "و", v: "ف", w: "و", y: "ي", z: "ز" }
  let text = word.toLowerCase()
  for (const [pattern, arabic] of pairs) text = text.replace(pattern, arabic)
  return text.replace(/[a-z]/g, (letter) => letters[letter] || "").replace(/(.)\1+/g, "$1")
}

const LATIN = /[a-z]/i
/** هل تطابق عبارة البحث النص؟ كل كلمة بأي ترتيب وكجزء من كلمة؛ وإن لم تُوجد حرفياً تُقارن بالهيكل (وبالنطق العربي للكلمة اللاتينية) */
export function smartWordsMatch(text: unknown, query: unknown): boolean {
  const words = normalizeArabicSearch(query).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const haystack = normalizeArabicSearch(text)
  let skeleton: string | null = null
  return words.every((word) => {
    if (haystack.includes(word)) return true
    const variants = LATIN.test(word) ? [latinToArabic(word)] : [word]
    return variants.some((variant) => {
      const needle = arabicSkeleton(variant)
      if (needle.length < 3) return false
      skeleton ??= arabicSkeleton(haystack)
      return skeleton.includes(needle)
    })
  })
}

// ── تصحيح الإملاء الصوتي بأسماء الأصناف (2026-12-14) ──
// قاموس كلمات من أسماء الأصناف: كل كلمة يسمعها الميكروفون تُستبدل بأقرب كلمة موجودة فعلاً في الأصناف
// (مطابقة ⇐ هيكل بلا حروف مد ⇐ أقرب مسافة تحرير)، فيُكتب في البحث ما يطابق الأصناف لا ما سمعه التعرّف.
export type SearchVocabulary = { exact: Map<string, string>; bySkeleton: Map<string, string>; entries: { skeleton: string; word: string }[] }

export function buildSearchVocabulary(names: Iterable<string>): SearchVocabulary {
  const counts = new Map<string, { word: string; count: number }>()
  for (const name of names) {
    for (const raw of String(name || "").split(/[\s\-_/\\()[\]{}.,،:;+*"'«»|]+/)) {
      if (raw.length < 2 || /^[\d.%]+$/.test(raw) || /\d/.test(raw) && /[a-z]/i.test(raw)) continue
      const key = normalizeArabicSearch(raw)
      const hit = counts.get(key)
      if (hit) hit.count += 1; else counts.set(key, { word: raw, count: 1 })
    }
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1].count - a[1].count)
  const exact = new Map<string, string>()
  const bySkeleton = new Map<string, string>()
  const entries: { skeleton: string; word: string }[] = []
  for (const [key, { word }] of sorted) {
    exact.set(key, word)
    const skeleton = arabicSkeleton(key)
    if (skeleton.length < 2) continue
    if (!bySkeleton.has(skeleton)) { bySkeleton.set(skeleton, word); entries.push({ skeleton, word }) }
  }
  return { exact, bySkeleton, entries }
}

const vocabularyCache = new WeakMap<object, SearchVocabulary>()
/** قاموس مخزّن لكل مصدر أصناف (يُبنى عند أول استخدام للميكروفون فقط) */
export function vocabularyOf<T>(source: object & Iterable<T>, nameOf: (item: T) => string): SearchVocabulary {
  let vocabulary = vocabularyCache.get(source)
  if (!vocabulary) {
    const names: string[] = []
    for (const item of source) names.push(nameOf(item))
    vocabulary = buildSearchVocabulary(names)
    vocabularyCache.set(source, vocabulary)
  }
  return vocabulary
}

function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    let best = i
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (current[j] < best) best = current[j]
    }
    if (best > limit) return limit + 1
    previous = current
  }
  return previous[b.length]
}

/** كلمة ⇐ أقرب كلمة في القاموس، أو null إن لم توجد كلمة قريبة */
function snapWord(word: string, vocabulary: SearchVocabulary): string | null {
  const key = normalizeArabicSearch(word)
  const exact = vocabulary.exact.get(key)
  if (exact) return exact
  const form = /[a-z]/i.test(key) ? latinToArabic(key) : key
  const formExact = vocabulary.exact.get(normalizeArabicSearch(form))
  if (formExact) return formExact
  const skeleton = arabicSkeleton(form)
  if (skeleton.length < 2) return null
  const bySkeleton = vocabulary.bySkeleton.get(skeleton)
  if (bySkeleton) return bySkeleton
  const limit = skeleton.length <= 3 ? 1 : 2
  let best: string | null = null
  let bestDistance = limit + 1
  for (const entry of vocabulary.entries) {
    const distance = editDistance(skeleton, entry.skeleton, Math.min(limit, bestDistance - 1))
    if (distance < bestDistance) { bestDistance = distance; best = entry.word; if (distance === 0) break }
  }
  return best
}

/** نص مُملى ⇐ كلماته مصحّحة بأسماء الأصناف. كلمة بلا مقابل: تبقى، أو تُكتب بحروف عربية إن كانت لاتينية و arabic=true */
export function snapToVocabulary(text: string, vocabulary: SearchVocabulary | null, arabic: boolean): string {
  return text.split(/\s+/).filter(Boolean).map((word) => {
    if (/^[\d.,%]+$/.test(word)) return word
    const snapped = vocabulary ? snapWord(word, vocabulary) : null
    if (snapped) return snapped
    return arabic && /[a-z]/i.test(word) ? latinToArabic(word) : word
  }).join(" ")
}
