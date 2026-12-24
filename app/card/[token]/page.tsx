import { tr } from "@/lib/i18n"
import type { Metadata, Viewport } from "next"
import LoyaltyCardView from "@/components/loyalty/loyalty-card-view"

export const metadata: Metadata = {
  title: tr("بطاقة النقاط الذهبية"),
  robots: { index: false, follow: false },
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#14532d" }

export default async function LoyaltyCardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <LoyaltyCardView token={token} />
}
