import type { NextRequest } from "next/server"
import { handleTransfers, readJson } from "@/lib/bank-transfers/api"
import { getTransferSettings, saveTransferSettings } from "@/lib/bank-transfers/service"

export async function GET(request: NextRequest) {
  return handleTransfers(request, "bank_transfer_settings", "access", () => getTransferSettings(), { fallback: "تعذر تحميل الإعدادات" })
}

export async function PUT(request: NextRequest) {
  return handleTransfers(request, "bank_transfer_settings", "update", async () => saveTransferSettings(await readJson(request)), { fallback: "تعذر حفظ الإعدادات" })
}
