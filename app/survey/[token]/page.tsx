import type { Metadata, Viewport } from "next"
import SurveyView from "@/components/hospitals/hos-survey-public"

// صفحة استبيان رضا المرضى العامة (بلا دخول) — تُفتح من رسالة SMS أو رابط منسوخ (lib/hospital-support.ts)
export const metadata: Metadata = { title: "قيّم تجربتك", robots: { index: false, follow: false } }
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f766e" }

export default async function SurveyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <SurveyView token={token} />
}
