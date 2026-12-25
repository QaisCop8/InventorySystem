import type { Metadata, Viewport } from "next"
import EssApp from "@/components/ess/ess-app"

// الخدمة الذاتية للموظف (عامة، دخولها الخاص بها) — lib/employee-self-service.ts
export const metadata: Metadata = { title: "الخدمة الذاتية للموظف", robots: { index: false, follow: false } }
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#065f46" }

export default async function EssPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const { c } = await searchParams
  return <EssApp initialCompanyCode={typeof c === "string" ? c.slice(0, 30) : ""} />
}
