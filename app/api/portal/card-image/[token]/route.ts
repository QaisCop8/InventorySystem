import { NextResponse } from "next/server"
import { LoyaltyCardAccessError, publicLoyaltyCard } from "@/lib/loyalty-card"
import { renderLoyaltyCardPng } from "@/lib/loyalty-card-image"

// صورة البطاقة الرقمية (PNG) بنفس رمز رابط البطاقة /card/<token> — تُعرض داخل رسالة البريد. عامة بلا جلسة (/api/portal/)
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const token = String((await params).token || "").replace(/\.png$/i, "")
    const card = await publicLoyaltyCard(token)
    const png = await renderLoyaltyCardPng({
      company_name: card.company.name, program_name: card.program_name, holder: card.name || "",
      card_number: card.card_number, tier: card.tier, logo: card.company.logo,
    })
    return new NextResponse(new Uint8Array(png), {
      headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600", "X-Robots-Tag": "noindex" },
    })
  } catch (error) {
    if (error instanceof LoyaltyCardAccessError) return NextResponse.json({ error: error.message }, { status: 404 })
    console.error("[card-image]", error)
    return NextResponse.json({ error: "تعذر إنشاء صورة البطاقة" }, { status: 500 })
  }
}
