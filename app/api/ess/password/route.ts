import type { NextRequest } from "next/server"
import { essChangePassword } from "@/lib/employee-self-service"
import { essRoute } from "@/lib/ess-route"

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  return essRoute(request, "password", async (employee) => {
    await essChangePassword(employee.id, String(body.current || ""), String(body.next || ""))
    return { ok: true }
  })
}
