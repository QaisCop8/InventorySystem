import { NextResponse, type NextRequest } from "next/server"
import { isPortalTenantDb, withTenantDb } from "@/lib/database"
import { HospitalError } from "@/lib/hospitals"
import { authenticateDevice, DeviceError, labHostQuery, modalityWorklist, receiveLabResults, receiveRadiologyStudy } from "@/lib/hospital-devices"
import { parseGuestToken } from "@/lib/restaurant-guest-orders"

// نقاط جسر الأجهزة (عامة — بلا جلسة، بمفتاح الجهاز في الترويسة X-Device-Key؛ lib/hospital-devices.ts):
//   POST lab-results      { sample_barcode, results: [{ code, value, unit?, flag?, note? }] }
//   GET  lab-host?barcode= الطلب والفحوص برموز الجهاز (للمحللات ثنائية الاتجاه)
//   GET  worklist          قائمة عمل جهاز الأشعة (DICOM MWL)
//   POST radiology-study   { accession, study_instance_uid?, pacs_url? }
const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }
const LAB = new Set(["lab-results", "lab-host"]), RADIOLOGY = new Set(["worklist", "radiology-study"])

async function handle(request: NextRequest, endpoint: string, method: "GET" | "POST") {
  try {
    if (!LAB.has(endpoint) && !RADIOLOGY.has(endpoint)) return NextResponse.json({ error: "unknown endpoint" }, { status: 404, headers })
    if ((method === "POST") !== (endpoint === "lab-results" || endpoint === "radiology-study")) return NextResponse.json({ error: "method not allowed" }, { status: 405, headers })
    const parsed = parseGuestToken(request.headers.get("x-device-key") || "")
    if (!parsed || !(await isPortalTenantDb(parsed.dbName))) return NextResponse.json({ error: "مفتاح الجهاز مفقود أو غير صالح" }, { status: 401, headers })
    const body = method === "POST" ? await request.json().catch(() => null) : null
    if (method === "POST" && (!body || typeof body !== "object")) return NextResponse.json({ error: "JSON body required" }, { status: 400, headers })
    const data = await withTenantDb(parsed.dbName, async () => {
      const device = await authenticateDevice(parsed.secret, LAB.has(endpoint) ? "lab" : "radiology")
      if (endpoint === "lab-results") return receiveLabResults(device, body)
      if (endpoint === "lab-host") return labHostQuery(device, request.nextUrl.searchParams.get("barcode") || "")
      if (endpoint === "worklist") return { rows: await modalityWorklist(device) }
      return receiveRadiologyStudy(device, body)
    })
    return NextResponse.json(data, { headers })
  } catch (error) {
    if (error instanceof DeviceError) return NextResponse.json({ error: error.message }, { status: error.status, headers })
    if (error instanceof HospitalError) return NextResponse.json({ error: error.message }, { status: 400, headers })
    console.error("hospital-devices", error)
    return NextResponse.json({ error: "server error" }, { status: 500, headers })
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ endpoint: string }> }) {
  return handle(request, (await params).endpoint, "GET")
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ endpoint: string }> }) {
  return handle(request, (await params).endpoint, "POST")
}
