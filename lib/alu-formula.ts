// معادلات أنظمة الألمنيوم (أطوال القص، الكميات، مقاسات الزجاج) — محلّل آمن بلا eval، مشترك بين الخادم والواجهة.
// المتغيرات: W العرض (مم)، H الارتفاع (مم)، S عدد الدرف (الضلف)، وأي متغير إضافي يمرَّر للحساب.
// المسموح: أرقام، + - * / ^ %، أقواس، مقارنات (> < >= <= == !=) وتُعطي 1/0،
// والدوال: min max round ceil floor abs sqrt if(شرط، قيمة إن تحقق، قيمة إن لم يتحقق).
// أمثلة: "W - 2*45" ، "ceil(H / 600) + 1" ، "if(W > 1500, 3, 2)" ، "(W - 90) / S + 20"

export const FORMULA_VARIABLES = [
  { name: "W", label: "العرض (مم)" },
  { name: "H", label: "الارتفاع (مم)" },
  { name: "S", label: "عدد الدرف" },
] as const

type Node =
  | { type: "num"; value: number }
  | { type: "var"; name: string }
  | { type: "unary"; op: "-" | "+"; arg: Node }
  | { type: "bin"; op: string; left: Node; right: Node }
  | { type: "call"; name: string; args: Node[] }

const FUNCTIONS: Record<string, { min: number; max: number; fn: (...args: number[]) => number }> = {
  min: { min: 1, max: 20, fn: (...a) => Math.min(...a) },
  max: { min: 1, max: 20, fn: (...a) => Math.max(...a) },
  round: { min: 1, max: 2, fn: (x, d = 0) => { const f = 10 ** Math.max(0, Math.min(6, Math.trunc(d))); return Math.round(x * f) / f } },
  ceil: { min: 1, max: 1, fn: (x) => Math.ceil(x - 1e-9) },
  floor: { min: 1, max: 1, fn: (x) => Math.floor(x + 1e-9) },
  abs: { min: 1, max: 1, fn: (x) => Math.abs(x) },
  sqrt: { min: 1, max: 1, fn: (x) => Math.sqrt(x) },
  if: { min: 3, max: 3, fn: (c, a, b) => (c ? a : b) },
}

export class FormulaError extends Error {}

// الأرقام العربية والفاصلة العشرية العربية تُقبل
const normalize = (text: string) => text
  .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/٫/g, ".").replace(/×/g, "*").replace(/÷/g, "/").replace(/،/g, ",")

type Token = { kind: "num" | "id" | "op" | "(" | ")" | ","; text: string; pos: number }

function tokenize(source: string): Token[] {
  const text = normalize(source)
  const tokens: Token[] = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (/\s/.test(ch)) { i++; continue }
    if (/[0-9.]/.test(ch)) {
      const match = /^(?:\d+\.?\d*|\.\d+)/.exec(text.slice(i))
      if (!match) throw new FormulaError(`رقم غير صالح عند الموضع ${i + 1}`)
      tokens.push({ kind: "num", text: match[0], pos: i }); i += match[0].length; continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i))!
      tokens.push({ kind: "id", text: match[0], pos: i }); i += match[0].length; continue
    }
    const two = text.slice(i, i + 2)
    if ([">=", "<=", "==", "!="].includes(two)) { tokens.push({ kind: "op", text: two, pos: i }); i += 2; continue }
    if ("+-*/^%<>".includes(ch)) { tokens.push({ kind: "op", text: ch, pos: i }); i++; continue }
    if (ch === "(" || ch === ")" || ch === ",") { tokens.push({ kind: ch, text: ch, pos: i }); i++; continue }
    throw new FormulaError(`رمز غير مسموح «${ch}» عند الموضع ${i + 1}`)
  }
  return tokens
}

const PRECEDENCE: Record<string, number> = { "==": 1, "!=": 1, "<": 2, ">": 2, "<=": 2, ">=": 2, "+": 3, "-": 3, "*": 4, "/": 4, "%": 4, "^": 6 }

function parse(source: string): Node {
  const tokens = tokenize(source)
  if (!tokens.length) throw new FormulaError("المعادلة فارغة")
  let index = 0
  const peek = () => tokens[index]
  const next = () => tokens[index++]
  const expect = (kind: Token["kind"]) => {
    const token = next()
    if (!token || token.kind !== kind) throw new FormulaError(`متوقع «${kind}»${token ? ` عند الموضع ${token.pos + 1}` : " في نهاية المعادلة"}`)
    return token
  }
  const primary = (): Node => {
    const token = next()
    if (!token) throw new FormulaError("المعادلة ناقصة")
    if (token.kind === "num") return { type: "num", value: Number(token.text) }
    if (token.kind === "op" && (token.text === "-" || token.text === "+")) return { type: "unary", op: token.text, arg: expression(5) }
    if (token.kind === "(") { const inner = expression(0); expect(")"); return inner }
    if (token.kind === "id") {
      if (peek()?.kind === "(") {
        const name = token.text.toLowerCase()
        const def = FUNCTIONS[name]
        if (!def) throw new FormulaError(`دالة غير معروفة «${token.text}»`)
        next()
        const args: Node[] = []
        if (peek()?.kind !== ")") {
          args.push(expression(0))
          while (peek()?.kind === ",") { next(); args.push(expression(0)) }
        }
        expect(")")
        if (args.length < def.min || args.length > def.max) throw new FormulaError(`عدد معاملات «${name}» غير صحيح`)
        return { type: "call", name, args }
      }
      return { type: "var", name: token.text.toUpperCase() }
    }
    throw new FormulaError(`رمز غير متوقع «${token.text}» عند الموضع ${token.pos + 1}`)
  }
  const expression = (minPrec: number): Node => {
    let left = primary()
    for (;;) {
      const token = peek()
      if (!token || token.kind !== "op") break
      const prec = PRECEDENCE[token.text]
      if (prec === undefined || prec < minPrec) break
      next()
      // ^ يمين-ترابطي
      const right = expression(token.text === "^" ? prec : prec + 1)
      left = { type: "bin", op: token.text, left, right }
    }
    return left
  }
  const tree = expression(0)
  if (index < tokens.length) throw new FormulaError(`رمز زائد «${tokens[index].text}» عند الموضع ${tokens[index].pos + 1}`)
  return tree
}

function evaluate(node: Node, vars: Record<string, number>): number {
  switch (node.type) {
    case "num": return node.value
    case "var": {
      if (!(node.name in vars)) throw new FormulaError(`متغير غير معروف «${node.name}»`)
      return vars[node.name]
    }
    case "unary": { const v = evaluate(node.arg, vars); return node.op === "-" ? -v : v }
    case "call": return FUNCTIONS[node.name].fn(...node.args.map((arg) => evaluate(arg, vars)))
    case "bin": {
      const a = evaluate(node.left, vars), b = evaluate(node.right, vars)
      switch (node.op) {
        case "+": return a + b
        case "-": return a - b
        case "*": return a * b
        case "/": if (b === 0) throw new FormulaError("قسمة على صفر"); return a / b
        case "%": if (b === 0) throw new FormulaError("قسمة على صفر"); return a % b
        case "^": return a ** b
        case "<": return a < b ? 1 : 0
        case ">": return a > b ? 1 : 0
        case "<=": return a <= b ? 1 : 0
        case ">=": return a >= b ? 1 : 0
        case "==": return Math.abs(a - b) < 1e-9 ? 1 : 0
        case "!=": return Math.abs(a - b) >= 1e-9 ? 1 : 0
      }
    }
  }
  throw new FormulaError("معادلة غير صالحة")
}

const cache = new Map<string, Node>()
function compiled(source: string) {
  let tree = cache.get(source)
  if (!tree) { tree = parse(source); if (cache.size > 2000) cache.clear(); cache.set(source, tree) }
  return tree
}

/** يحسب المعادلة. نص فارغ ⇐ fallback. يرمي FormulaError عند خطأ الصيغة أو متغير غير معروف أو نتيجة غير عددية */
export function evalFormula(source: string | null | undefined, vars: Record<string, number>, fallback = 0): number {
  const text = String(source ?? "").trim()
  if (!text) return fallback
  const upper: Record<string, number> = {}
  for (const [key, value] of Object.entries(vars)) upper[key.toUpperCase()] = Number(value)
  const value = evaluate(compiled(text), upper)
  if (!Number.isFinite(value)) throw new FormulaError("نتيجة المعادلة ليست رقماً")
  return value
}

/** تحقق من صيغة المعادلة والمتغيرات المسموحة (رسالة الخطأ أو null) */
export function validateFormula(source: string | null | undefined, variables: readonly string[] = FORMULA_VARIABLES.map((v) => v.name)): string | null {
  const text = String(source ?? "").trim()
  if (!text) return null
  try {
    const sample: Record<string, number> = {}
    variables.forEach((name, i) => { sample[name.toUpperCase()] = 1000 + i * 37 })
    evalFormula(text, sample)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : "معادلة غير صالحة"
  }
}
