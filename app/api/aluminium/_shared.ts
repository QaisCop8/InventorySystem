import { NextResponse } from "next/server"
import { FormulaError } from "@/lib/alu-formula"
import { QuotePriceError } from "@/lib/alu-quote-calc"
import { AluError } from "@/lib/aluminium-systems"
import { ProductionError } from "@/lib/production-vouchers"
import { moduleDeniedResponse } from "@/lib/company-modules"
import { ensureAluProjectTables } from "@/lib/aluminium-projects"
import { ensureAluProductionTables } from "@/lib/aluminium-production"
import { ensureProductionTables } from "@/lib/production-vouchers"
import { ensureAluContractTables } from "@/lib/aluminium-contracts"
import { ensureAluInstallationTables } from "@/lib/aluminium-installation"

// مشترك لمسارات الألمنيوم: فرض الوحدة (company-modules «aluminium») وتحويل الأخطاء
export const aluModuleDenied = () => moduleDeniedResponse("aluminium")

export function aluFailure(error: unknown, fallback: string) {
  if (error instanceof AluError || error instanceof ProductionError) return NextResponse.json({ error: error.message }, { status: error.status })
  if (error instanceof FormulaError || error instanceof QuotePriceError) return NextResponse.json({ error: error.message }, { status: 400 })
  console.error("aluminium", error)
  const message = error instanceof Error ? error.message : ""
  // قيود قاعدة البيانات (فترة مقفلة/سنة العمل) تُعرض كما هي
  if (/فترة|سنة|مقفل/.test(message)) return NextResponse.json({ error: message }, { status: 400 })
  return NextResponse.json({ error: fallback }, { status: 500 })
}

/** جداول التركيب/الصيانة تعتمد على المشاريع والإنتاج والعقود */
export async function ensureInstallationStack() {
  await ensureAluProjectTables()
  await ensureProductionTables()
  await ensureAluProductionTables()
  await ensureAluContractTables()
  await ensureAluInstallationTables()
}
