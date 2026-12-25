import { NextResponse, type NextRequest } from "next/server"
import { cancelEssRequest, createEssRequest, essRequestsOf } from "@/lib/employee-self-service"
import { essRoute } from "@/lib/ess-route"

// طلبات الموظف: GET قائمة طلباته · POST multipart (request_type, from_date, to_date, from_time, to_time, amount, installments, reason, file) · DELETE ?id = إلغاء طلب معلّق
export async function GET(request: NextRequest) {
  return essRoute(request, "requests", async (employee) => ({ rows: await essRequestsOf(employee.id) }))
}

export async function POST(request: NextRequest) {
  let form: FormData
  try { form = await request.formData() } catch { return NextResponse.json({ error: "بيانات الطلب غير صالحة" }, { status: 400 }) }
  const file = form.get("file")
  const attachment = file && typeof file === "object" && "arrayBuffer" in file && (file as File).size > 0
    ? { name: (file as File).name || "attachment", type: (file as File).type || "", data: Buffer.from(await (file as File).arrayBuffer()) }
    : null
  const field = (key: string) => form.get(key)?.toString()
  return essRoute(request, "requests", async (employee) => createEssRequest(employee.id, {
    request_type: field("request_type"), from_date: field("from_date"), to_date: field("to_date"), from_time: field("from_time"), to_time: field("to_time"),
    amount: field("amount"), installments: field("installments"), reason: field("reason"), attachment,
  }))
}

export async function DELETE(request: NextRequest) {
  const id = Number(request.nextUrl.searchParams.get("id")) || 0
  return essRoute(request, "requests", async (employee) => { await cancelEssRequest(employee.id, id); return { ok: true } })
}
