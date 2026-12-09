import { evalFormula, validateFormula } from "@/lib/alu-formula"
const v = { W: 1500, H: 1200, S: 2 }
const cases: [string, number][] = [["W - 2*45", 1410], ["ceil(H / 600) + 1", 3], ["if(W > 1500, 3, 2)", 2], ["(W - 90) / S + 20", 730], ["-W+2^3^2", -1500 + 512], ["round(W/7, 2)", 214.29], ["٢ × W", 3000], ["max(W,H,1600)", 1600], ["w + h", 2700], ["W >= 1500", 1]]
for (const [f, want] of cases) { const got = evalFormula(f, v); console.log(Math.abs(got - want) < 1e-6 ? "ok  " : "FAIL", f, "=", got) }
for (const bad of ["W +", "X * 2", "process.exit()", "W; 1", "foo(1)", "1/0", "round()", "W)"]) console.log("err ", bad, "→", validateFormula(bad))
console.log("blank fallback", evalFormula("", v, 7))
