import { NextResponse } from "next/server"
import { LoyaltyError } from "@/lib/loyalty"

export function loyaltyFailure(error: unknown, fallback: string, tag: string) {
  if (error instanceof LoyaltyError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error(`[loyalty] ${tag}`, error)
  return NextResponse.json({ error: fallback }, { status: 500 })
}
