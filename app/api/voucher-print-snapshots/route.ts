import { NextRequest, NextResponse } from "next/server"
import sql from "@/lib/database"
import { getSessionUser } from "@/lib/tenant-auth"
import { runSchemaOnce } from "@/lib/schema-once"

// لقطة إعدادات الطباعة وبيانات الشركة عند أول طباعة "نسخة أصلية" لسند — كل طباعة لاحقة له (نسخة أو أصلية مكرّرة)
// تستخدم اللقطة نفسها فتطابق الأصلية شكلاً حتى لو تغيّرت إعدادات الطباعة بعدها (lib/voucher-print/print.ts).
// 2026-12-10: المفتاح معرّف السند (voucher_header_tbl.id) لا رقمه — رقم سند محذوف قد يُعاد استخدامه لسند جديد.
//   العميل يرسل voucher_id إن عرفه، وإلا vch_type + vch_code فيُحدَّد السند الحالي (غير الملغى، الأحدث) بهما.
const ensureTable = () => runSchemaOnce("app/api/voucher-print-snapshots#ensureTable:v2", async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS voucher_print_snapshots_v2_tbl (
      voucher_id INTEGER PRIMARY KEY,
      vch_type INTEGER,
      vch_code VARCHAR(60),
      settings JSONB NOT NULL,
      company JSONB NOT NULL,
      printed_by VARCHAR(100),
      printed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `
  // ترحيل اللقطات القديمة (المفتاح رقم السند): تُنقل فقط لسند حالي أُنشئ قبل اللقطة (أي أنها لقطته هو لا لسند محذوف سابق)
  const legacy = (await sql`SELECT to_regclass('voucher_print_snapshots_tbl') AS t`)[0] as any
  if (legacy?.t) {
    await sql`
      INSERT INTO voucher_print_snapshots_v2_tbl (voucher_id, vch_type, vch_code, settings, company, printed_by, printed_at)
      SELECT h.id, s.vch_type, s.vch_code, s.settings, s.company, s.printed_by, s.printed_at
      FROM voucher_print_snapshots_tbl s
      JOIN LATERAL (
        SELECT id, created_at FROM voucher_header_tbl
        WHERE vch_type = s.vch_type AND vch_code = s.vch_code AND COALESCE(status, 1) <> 3
        ORDER BY id DESC LIMIT 1
      ) h ON h.created_at IS NULL OR h.created_at <= s.printed_at
      ON CONFLICT (voucher_id) DO NOTHING
    `
  }
})

/** معرّف السند: المُرسل إن كان سنداً موجوداً من نفس النوع، وإلا السند الحالي بالنوع والرقم */
async function resolveVoucherId(idValue: unknown, typeValue: unknown, codeValue: unknown): Promise<number | null> {
  const id = Number(idValue)
  const vchType = Number(typeValue)
  if (Number.isInteger(id) && id > 0) {
    const row = (await sql`SELECT id FROM voucher_header_tbl WHERE id = ${id} AND (${Number.isInteger(vchType) && vchType > 0 ? vchType : 0} = 0 OR vch_type = ${Number.isInteger(vchType) ? vchType : 0})`)[0] as any
    if (row) return Number(row.id)
  }
  const vchCode = String(codeValue ?? "").trim().slice(0, 60)
  if (!Number.isInteger(vchType) || vchType <= 0 || !vchCode) return null
  const row = (await sql`SELECT id FROM voucher_header_tbl WHERE vch_type = ${vchType} AND vch_code = ${vchCode} AND COALESCE(status, 1) <> 3 ORDER BY id DESC LIMIT 1`)[0] as any
  return row ? Number(row.id) : null
}

export async function GET(request: NextRequest) {
  try {
    if (!(await getSessionUser(request))) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    await ensureTable()
    const params = request.nextUrl.searchParams
    const voucherId = await resolveVoucherId(params.get("voucher_id"), params.get("vch_type"), params.get("vch_code"))
    if (!voucherId) return NextResponse.json({ snapshot: null })
    const row = (await sql`SELECT settings, company, printed_at FROM voucher_print_snapshots_v2_tbl WHERE voucher_id = ${voucherId}`)[0] as any
    return NextResponse.json({ snapshot: row ? { settings: row.settings, company: row.company, printed_at: row.printed_at, voucher_id: voucherId } : null })
  } catch (error) {
    console.error("[voucher-print-snapshots] GET failed", error)
    return NextResponse.json({ snapshot: null })
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getSessionUser(request)
    if (!user) return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    if (typeof body?.settings !== "object" || typeof body?.company !== "object") return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 })
    await ensureTable()
    const voucherId = await resolveVoucherId(body?.voucher_id, body?.vch_type, body?.vch_code)
    if (!voucherId) return NextResponse.json({ error: "السند غير موجود" }, { status: 404 })
    // أول طباعة أصلية تثبّت اللقطة — لا تُستبدل لاحقاً حتى لو تغيّرت إعدادات الطباعة (النسخ تطابق الأصلية دائماً)
    await sql`
      INSERT INTO voucher_print_snapshots_v2_tbl (voucher_id, vch_type, vch_code, settings, company, printed_by)
      VALUES (${voucherId}, ${Number(body.vch_type) || null}, ${String(body.vch_code ?? "").slice(0, 60) || null}, ${JSON.stringify(body.settings)}::jsonb, ${JSON.stringify(body.company)}::jsonb, ${String(user.user_id)})
      ON CONFLICT (voucher_id) DO NOTHING
    `
    return NextResponse.json({ success: true, voucher_id: voucherId })
  } catch (error) {
    console.error("[voucher-print-snapshots] POST failed", error)
    return NextResponse.json({ error: "تعذر حفظ لقطة الطباعة" }, { status: 500 })
  }
}
