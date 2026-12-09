import { NextResponse } from "next/server"
import { ensureAluminiumUnits } from "@/lib/aluminium"

// وحدات البار/الكيلو/المتر لبطاقة صنف الألمنيوم — تُنشأ الناقصة في تعريف الوحدات (lib/aluminium.ts)
export async function POST() {
  try {
    return NextResponse.json({ units: await ensureAluminiumUnits() })
  } catch (error) {
    console.error("aluminium units", error)
    return NextResponse.json({ error: "تعذر تجهيز وحدات الألمنيوم" }, { status: 500 })
  }
}
