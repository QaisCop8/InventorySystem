import { type NextRequest, NextResponse } from "next/server"
import { parseTypedVoucherCode } from "@/lib/voucher-code"
import { resolveBranchSymbol, requestBranchId } from "@/lib/branch-symbol"
import sql from "@/lib/database"
import { authorizeStoredVoucher } from "@/lib/transaction-permissions"
import { ensureTables, JOURNAL_VCH_TYPE, getVoucherNumberSettings, buildVoucherCode, resolveVoucherBookName } from "../_lib"

// عند الخروج من حقل رقم السند بعد كتابة يدوية (مثال: "J1" أو "1" فقط): يُحلَّل النص إلى
// بادئة حروف اختيارية + رقم، ثم يُعاد بناؤه دائماً بصيغة {بادئة}{رمز الدفتر}{رقم مبطّن 6 خانات}.
export async function GET(request: NextRequest) {
  try {
    await ensureTables()
    const { searchParams } = new URL(request.url)
    const vchBookId = searchParams.get("vch_book_id") ? Number(searchParams.get("vch_book_id")) : null
    const raw = (searchParams.get("raw") || "").trim()
    const branchId = await requestBranchId(request, searchParams.get("branch_id"))

    if (!raw) return NextResponse.json({ code: "", exists: false })

    // رقم محفوظ كما هو (مرحّل من الشامل بصيغة أخرى مثلاً) يُعرض مباشرة قبل إعادة الصياغة — نفس سند القبض
    const exact = (await sql`SELECT id, vch_code FROM voucher_header_tbl WHERE vch_type = ${JOURNAL_VCH_TYPE} AND UPPER(vch_code) = ${raw.toUpperCase()} LIMIT 1`)[0]
    if (exact) {
      const authorization = await authorizeStoredVoucher(request, Number(exact.id), "view")
      if (!authorization.ok) return authorization.response
      return NextResponse.json({ code: exact.vch_code, exists: true, id: Number(exact.id) })
    }

    const bookName = await resolveVoucherBookName(vchBookId, branchId)
    if (!bookName) {
      return NextResponse.json({ error: "يجب اختيار دفتر السندات أولاً" }, { status: 400 })
    }

    const settings = await getVoucherNumberSettings(request.url)
    const configuredPrefix = settings.prefix.toUpperCase()
    // الجزء الرئيسي (بادئة السند + رمز الفرع + رمز الدفتر) يُعاد بناؤه دوماً من الإعدادات والفرع والدفتر الحاليين
    const parsed = parseTypedVoucherCode(raw, configuredPrefix, bookName, await resolveBranchSymbol(branchId))
    if (!parsed) {
      return NextResponse.json({ error: "رقم السند غير صحيح" }, { status: 400 })
    }

    const code = buildVoucherCode(configuredPrefix, bookName, parsed.sequence, parsed.userPrefix)

    const rows = await sql`SELECT id FROM voucher_header_tbl WHERE vch_type = ${JOURNAL_VCH_TYPE} AND vch_code = ${code}`
    const existingId = rows[0]?.id ?? null

    return NextResponse.json({ code, exists: Boolean(existingId), id: existingId })
  } catch (error) {
    console.error("Error resolving journal voucher code:", error)
    return NextResponse.json({ error: "Failed to resolve journal voucher code" }, { status: 500 })
  }
}
