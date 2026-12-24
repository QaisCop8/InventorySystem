import { NextRequest, NextResponse } from "next/server"
import { LoyaltyCardAccessError, publicLoyaltyCard } from "@/lib/loyalty-card"

// صفحة البطاقة الرقمية العامة (بلا جلسة): الرمز = قاعدة الشركة + سر العضو
export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    return NextResponse.json(await publicLoyaltyCard((await params).token), { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    if (error instanceof LoyaltyCardAccessError) return NextResponse.json({ error: error.message }, { status: 404 })
    console.error("[loyalty-card] public GET", error)
    return NextResponse.json({ error: "تعذر تحميل البطاقة" }, { status: 500 })
  }
}
