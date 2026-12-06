import { NextRequest, NextResponse } from "next/server"
import { loadStoredSettings, saveSettingsPayload } from "@/app/api/settings/system/route"
import { normalizePosReceiptOptions, POS_RECEIPT_SETTING_KEY } from "@/lib/pos-receipt-options"

// إعدادات طباعة فاتورة الكاشير والمطعم (lib/pos-receipt-options.ts) — صف واحد في system_settings
export async function GET() {
  try {
    const settings = await loadStoredSettings()
    return NextResponse.json({
      options: normalizePosReceiptOptions(settings[POS_RECEIPT_SETTING_KEY]),
      company: {
        name: String(settings.company_name ?? ""), address: String(settings.company_address ?? ""), phone: String(settings.company_phone ?? ""),
        email: String(settings.company_email ?? ""), taxNumber: String(settings.tax_number ?? ""), logo: String(settings.company_logo ?? ""),
      },
    })
  } catch (error) {
    console.error("pos receipt settings GET", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تحميل الإعدادات" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    const options = normalizePosReceiptOptions(body?.options)
    const value = JSON.stringify(options)
    await saveSettingsPayload({ [POS_RECEIPT_SETTING_KEY]: value }, await loadStoredSettings())
    return NextResponse.json({ options })
  } catch (error) {
    console.error("pos receipt settings POST", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر حفظ الإعدادات" }, { status: 500 })
  }
}
