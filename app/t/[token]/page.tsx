import type { Metadata, Viewport } from "next"
import GuestOrderView from "@/components/restaurant/guest-order-view"

// الطلب الذاتي عبر QR الطاولة (عام — بلا دخول): lib/restaurant-guest-orders.ts
export const metadata: Metadata = {
  title: "قائمة الطعام",
  robots: { index: false, follow: false },
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, themeColor: "#065f46" }

export default async function TableOrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <GuestOrderView token={token} />
}
