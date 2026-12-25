import { NextResponse, type NextRequest } from "next/server"
import { ESS_COOKIE, essLogout } from "@/lib/employee-self-service"

export async function POST(request: NextRequest) {
  await essLogout(request.cookies.get(ESS_COOKIE)?.value).catch((error) => console.error("[ess/logout]", error))
  const response = NextResponse.json({ ok: true })
  response.cookies.set(ESS_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 })
  return response
}
