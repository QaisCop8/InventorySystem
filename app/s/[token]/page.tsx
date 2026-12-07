import type { Metadata, Viewport } from "next"
import GuestOrderView from "@/components/restaurant/guest-order-view"
import { storeCompany, withStorePoint } from "@/lib/pos-online-orders"

// صفحة الطلب أونلاين من المتجر (عامة — بلا دخول) تُفتح من QR المحل أو رابط فيسبوك: lib/pos-online-orders.ts
// العنوان باسم المتجر ليظهر في معاينة الرابط على فيسبوك/واتساب.
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params
  let title = "اطلب أونلاين"
  try {
    const company = await withStorePoint(token, async () => storeCompany())
    if (company.name) title = `${company.name} — اطلب أونلاين`
  } catch { /* رابط غير صالح: الصفحة تعرض الخطأ */ }
  return { title, description: "تصفّح الأصناف واطلب مباشرة — استلام من المحل أو توصيل", robots: { index: false, follow: false }, openGraph: { title, type: "website" } }
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, themeColor: "#1f5f8b" }

export default async function StoreOrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <GuestOrderView token={token} variant="store" />
}
