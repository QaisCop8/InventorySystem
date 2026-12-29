import { NextRequest } from "next/server"
import sql, { withTenantTransaction } from "@/lib/database"
import { POST as createSalesVoucher, PUT as updateSalesVoucher } from "@/app/api/sales-vouchers/route"
import { ensureTables as ensureSalesTables, generateSalesVoucherCode, SALES_INVOICE_VCH_TYPE } from "@/app/api/sales-vouchers/_lib"
import { POST as createReceipt } from "@/app/api/receipts/route"
import { RECEIPT_VCH_TYPE, buildVoucherCode, ensureTables as ensureReceiptTables, getVoucherNumberSettings, nextVoucherSequence, resolveVoucherBookName } from "@/app/api/receipts/_lib"
import { getBaseCurrencyId } from "@/lib/auto-journals"
import { loadStoredSettings } from "@/app/api/settings/system/route"
import { withSystemTransactionPermission } from "@/lib/transaction-permissions"
import { ensureHospitalTables, getHospitalSettings, HospitalError, isoDate, num, patientBillingAccount, text, today } from "@/lib/hospitals"
import { assertDoctorFeesReady, cancelDoctorFees, computeDoctorFees, postDoctorFees, syncLabRadFees } from "@/lib/hospital-doctor-fees"
import { COVERAGE_INSURER_SQL, COVERAGE_JOINS, COVERAGE_SQL, linesSql } from "@/lib/hospital-visits"

// الفوترة والقبض: «القبض» في مكتب التسجيل يصدر فاتورة مستشفى لكل ما لم يُفوتر على التسجيل، تُرحَّل كفاتورة مبيعات نون
// لحصة المريض (على حساب المريض أو حساب ذمم المرضى) وأخرى لحصة التأمين (على حساب شركة التأمين)، ثم سند قبض حقيقي للدفعة.
// الخصم (مع سبب) يُوزَّع على الفاتورتين بنسبة الحصص كخصم على الفاتورة (يذهب لحساب الخصم المسموح به في نون).

const round3 = (value: number) => Math.round((value + Number.EPSILON) * 1000) / 1000

function forwardRequest(request: NextRequest, path: string, method: string, body: unknown, branchId: number) {
  const headers = new Headers(request.headers)
  headers.set("content-type", "application/json")
  headers.set("x-branch-id", String(branchId))
  return new NextRequest(new URL(path, request.url), { method, headers, body: JSON.stringify(body) })
}

/** ما على التسجيل غير المفوتر + المستحق من فواتيره السابقة */
/** onlyUser: «خدماتي فقط» — البنود التي أدخلها المستخدم، والمستحق من فواتيره هو */
export async function visitBillingState(visitId: number, onlyUser: string | null = null) {
  await ensureHospitalTables()
  const [visit] = (await sql.unsafe(`
    SELECT v.id, v.visit_no, v.patient_id, v.status, p.full_name AS patient_name, p.mrn, ${COVERAGE_SQL} AS coverage, ${COVERAGE_INSURER_SQL} AS insurer_id
    FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id ${COVERAGE_JOINS} WHERE v.id = $1`, [visitId] as any[])) as any[]
  if (!visit) throw new HospitalError("التسجيل غير موجود")
  // نسبة تغطية خاصة بالإدخال (الشامل CoveredPerc2) تتقدّم على نسبة الشركة/الملف
  if (visit.insurer_id) {
    const [adm] = (await sql`SELECT coverage_percent FROM hos_admissions WHERE visit_id = ${visitId} AND status <> 'cancelled' AND coverage_percent IS NOT NULL`) as any[]
    if (adm) visit.coverage = num(adm.coverage_percent)
  }
  const lines = (await sql.unsafe(`SELECT * FROM (${linesSql("v.id = $1")}) l WHERE NOT l.billed AND ($2::text IS NULL OR l.insert_user = $2::text) ORDER BY l.created_at`, [visitId, onlyUser] as any[])) as any[]
  const [due] = onlyUser ? (await sql`
    SELECT COALESCE((SELECT SUM(patient_share) FROM hos_invoices WHERE visit_id = ${visitId} AND status = 'posted' AND insert_user = ${onlyUser}), 0)
         - COALESCE((SELECT SUM(pm.amount) FROM hos_payments pm JOIN hos_invoices i ON i.id = pm.invoice_id LEFT JOIN voucher_header_tbl h ON h.id = pm.receipt_id
                     WHERE pm.visit_id = ${visitId} AND i.insert_user = ${onlyUser} AND COALESCE(h.status, 2) <> 3), 0) AS due
  `) as any[] : (await sql`
    SELECT COALESCE((SELECT SUM(patient_share) FROM hos_invoices WHERE visit_id = ${visitId} AND status = 'posted'), 0)
         - COALESCE((SELECT SUM(pm.amount) FROM hos_payments pm LEFT JOIN voucher_header_tbl h ON h.id = pm.receipt_id WHERE pm.visit_id = ${visitId} AND COALESCE(h.status, 2) <> 3), 0) AS due
  `) as any[]
  const split = await insurerTotals(visitId, lines, Math.max(0, Math.min(100, num(visit.coverage))))
  return { visit, lines, due: round3(num(due.due)), insurer_gross: round3(split.totals.reduce((a, b) => a + b, 0)), coverage_type: split.type, coverage_warning: split.warning }
}

/** حصة التأمين لكل بند (قبل الخصم) حسب نوع تغطية الإدخال (الشامل RType):
 *  percent: النسبة على كل البنود | class: السرير حتى أجرة الدرجة المستحقة | daily: السرير حتى السقف اليومي لدرجة جناحه (1/2/3/عناية)
 *  ceiling: مجموع حصة التأمين على الإدخال حتى السقف — الزائد على المريض إن «يدفع المريض الفرق»، وإلا تنبيه فقط */
async function insurerTotals(visitId: number, lines: any[], coverage: number): Promise<{ totals: number[]; type: string; warning: string | null }> {
  const lineTotal = (line: any) => round3(num(line.quantity) * num(line.price))
  if (coverage <= 0 || !lines.length) return { totals: lines.map(() => 0), type: "percent", warning: null }
  const [adm] = (await sql`
    SELECT a.coverage_type, a.ceiling_1, a.ceiling_2, a.ceiling_3, a.ceiling_icu, a.ceiling_amount, a.patient_pays_excess, rc.daily_price AS class_price
    FROM hos_admissions a LEFT JOIN hos_room_classes rc ON rc.id = a.room_class_id WHERE a.visit_id = ${visitId} AND a.status <> 'cancelled'`) as any[]
  const type = String(adm?.coverage_type || "percent")
  let levels = new Map<number, string | null>()
  const bedIds = lines.filter((l) => l.kind === "bed").map((l) => Number(l.line_id))
  if ((type === "class" || type === "daily") && bedIds.length) {
    const rows = (await sql`SELECT m.id, rc.level FROM hos_bed_moves m JOIN hos_beds b ON b.id = m.bed_id JOIN hos_wards w ON w.id = b.ward_id
      LEFT JOIN hos_room_classes rc ON rc.id = w.room_class_id WHERE m.id = ANY(${bedIds}::int[])`) as any[]
    levels = new Map(rows.map((r) => [Number(r.id), r.level ? String(r.level) : null]))
  }
  const ceilingFor = (level: string | null) => {
    const value = level === "1" ? adm.ceiling_1 : level === "2" ? adm.ceiling_2 : level === "3" ? adm.ceiling_3 : level === "icu" ? adm.ceiling_icu : null
    return value == null ? null : num(value)
  }
  const totals = lines.map((line) => {
    let eligible = lineTotal(line)
    if (line.kind === "bed" && type === "class" && adm?.class_price != null) eligible = Math.min(eligible, round3(num(adm.class_price) * num(line.quantity)))
    if (line.kind === "bed" && type === "daily") {
      const cap = ceilingFor(levels.get(Number(line.line_id)) ?? null)
      if (cap != null) eligible = Math.min(eligible, round3(cap * num(line.quantity)))
    }
    return round3((eligible * coverage) / 100)
  })
  let warning: string | null = null
  if (type === "ceiling" && adm?.ceiling_amount != null) {
    const [prior] = (await sql`SELECT COALESCE(SUM(insurance_share), 0) AS n FROM hos_invoices WHERE visit_id = ${visitId} AND status <> 'cancelled'`) as any[]
    const remaining = Math.max(0, round3(num(adm.ceiling_amount) - num(prior.n)))
    const sum = round3(totals.reduce((a, b) => a + b, 0))
    if (sum > remaining + 0.0005) {
      if (adm.patient_pays_excess) {
        const factor = sum > 0 ? remaining / sum : 0
        for (let i = 0; i < totals.length; i++) totals[i] = round3(totals[i] * factor)
        const diff = round3(remaining - totals.reduce((a, b) => a + b, 0))
        const last = totals.map((t, i) => (t > 0 ? i : -1)).filter((i) => i >= 0).pop()
        if (diff && last != null) totals[last] = round3(Math.min(lineTotal(lines[last]), totals[last] + diff))
        warning = `حصة التأمين محدودة بالسقف المتبقي ${remaining} — الزائد على المريض`
      } else warning = `حصة التأمين ${sum} تتجاوز السقف المتبقي ${remaining} (لا يدفع المريض الفرق)`
    }
  }
  return { totals, type, warning }
}

async function userReceiptBook(userId: string) {
  const [book] = (await sql`
    SELECT p.vch_book_id FROM voucher_book_user_permissions_tbl p JOIN user_settings u ON u.id = p.user_id
    WHERE u.user_id::text = ${userId} AND p.voucher_type_id = ${RECEIPT_VCH_TYPE}
    ORDER BY CASE WHEN p.is_default = 1 THEN 0 ELSE 1 END, p.vch_book_id LIMIT 1
  `) as any[]
  return Number(book?.vch_book_id) || null
}

/** stock = صنف مخزني (دواء/مستلزم): الكمية تُقسم بين الفاتورتين حتى لا يخرج من المستودع مرتين */
type SaleLine = { product_id: number; label: string; qty: number; total: number; stock?: boolean }

async function postSalesInvoice(request: NextRequest, args: {
  settings: Awaited<ReturnType<typeof getHospitalSettings>>; accountId: number; customerName: string; lines: SaleLine[]; discount: number; note: string; userId: string
}) {
  const { settings } = args
  const productIds = [...new Set(args.lines.map((line) => line.product_id))]
  const products = new Map(((await sql`
    SELECT p.id, p.product_code, p.product_name, p.measurment_unit AS unit_id, u.unit_name, p.selling_account_id
    FROM products p LEFT JOIN units u ON u.id = p.measurment_unit WHERE p.id = ANY(${productIds}::int[])
  `) as any[]).map((row) => [Number(row.id), row]))
  const defaultSellingAccount = Number((await loadStoredSettings()).default_selling_account_id) || null
  const items = args.lines.map((line) => {
    const product = products.get(line.product_id)
    if (!product) throw new HospitalError("صنف الفوترة غير موجود — راجع إعدادات المستشفى")
    const sellingAccount = Number(product.selling_account_id) || defaultSellingAccount
    if (!sellingAccount) throw new HospitalError(`حدد حساب المبيعات للصنف «${product.product_name}» أو حساب المبيعات الافتراضي في الإعدادات`)
    const qty = line.qty > 0 ? line.qty : 1
    const price = Math.round((line.total / qty) * 10000) / 10000
    const total = Math.round(price * qty * 10000) / 10000
    return {
      product_id: line.product_id, item_id: line.product_id, product_code: product.product_code, product_name: line.label, item_name: line.label,
      unit_id: product.unit_id || null, unit_name: product.unit_name || "", quantity: qty, qnty: qty, unit_price: price, price,
      discount_percent: 0, discount: 0, total_price: total, line_amount: total, account_id: sellingAccount,
      warehouse_id: settings.warehouse_id, store_id: settings.warehouse_id,
    }
  })
  const vchCode = await generateSalesVoucherCode(request.url, SALES_INVOICE_VCH_TYPE, settings.book_id!, settings.branch_id!)
  if (!vchCode) throw new HospitalError("تعذر توليد رقم فاتورة المبيعات — تأكد من دفتر الفواتير في إعدادات المستشفى")
  const date = today()
  const body = {
    vch_type: SALES_INVOICE_VCH_TYPE, vch_code: vchCode, vch_book_id: settings.book_id, branch_id: settings.branch_id,
    vch_date: date, manual_date: date, due_date: date, currency_id: Number(await getBaseCurrencyId()) || 1, rate: 1,
    account_id: args.accountId, cash_account_id: null, customer_name: args.customerName.slice(0, 100), to_store_id: settings.warehouse_id,
    discount_type: "amount", discount_value: round3(args.discount), vat_percent: settings.vat_percent, tax_account_id: settings.vat_percent > 0 ? settings.tax_account_id : null,
    vat_classification_id: 1, invoice_type: 1, vat_included: false, is_maqasa: false, status: 2, note: args.note.slice(0, 480), insert_user: Number(args.userId) || null, items, tax_policy_mode: "none",
  }
  const response = await withSystemTransactionPermission(["sales_invoice"], () => createSalesVoucher(forwardRequest(request, "/api/sales-vouchers", "POST", body, settings.branch_id!)))
  const saved = await response.json().catch(() => ({}))
  if (!response.ok) throw new HospitalError(String(saved?.error || "تعذر حفظ فاتورة المبيعات"))
  return { id: Number(saved.id), code: String(saved.vch_code || vchCode) }
}

/** تقسيم البنود بين التأمين (حصته لكل بند من insurerTotals) والمريض (الباقي): المبالغ والكميات المخزنية متكاملة بالضبط (مجموع الفاتورتين = الأصل) */
function splitLines(lines: SaleLine[], insurerShares: number[]): [SaleLine[], SaleLine[]] {
  const insurer = lines.map((line, index) => {
    const total = round3(Math.min(line.total, Math.max(0, insurerShares[index] || 0)))
    return { ...line, total, qty: line.stock ? (line.total > 0 ? round3((line.qty * total) / line.total) : 0) : line.qty }
  })
  const patient = lines.map((line, index) => ({ ...line, total: round3(line.total - insurer[index].total), qty: line.stock ? round3(line.qty - insurer[index].qty) : line.qty }))
  const keep = (line: SaleLine) => line.total > 0 && line.qty > 0
  return [patient.filter(keep), insurer.filter(keep)]
}

/** القبض: فوترة غير المفوتر (إن وجد) + سند قبض لحصة المريض أو المبلغ المدخل (حتى المستحق) */
export async function checkout(request: NextRequest, visitId: number, input: any, userId: string) {
  await ensureHospitalTables()
  await ensureSalesTables()
  await ensureReceiptTables()
  const settings = await getHospitalSettings()
  const state = await visitBillingState(visitId, input.only_mine ? String(userId) : null)
  const { visit } = state
  if (visit.status === "cancelled") throw new HospitalError("التسجيل ملغى")
  const gross = round3(state.lines.reduce((sum: number, line: any) => sum + num(line.quantity) * num(line.price), 0))
  const discountValue = num(input.discount)
  const discount = round3(input.discount_percent ? (gross * discountValue) / 100 : discountValue)
  const reason = text(input.discount_reason, 300)
  const cashAccountId = Number(input.cash_account_id) || 0
  const requested = input.amount === "" || input.amount == null ? null : num(input.amount)
  // كل التحقق قبل إنشاء أي مستند
  if (discountValue < 0) throw new HospitalError("الخصم يجب ألا يكون سالباً")
  if (discount > 0 && !reason) throw new HospitalError("اكتب سبب الخصم")
  if (input.discount_percent && discountValue > 100) throw new HospitalError("نسبة الخصم بين 0 و 100")
  if (discount > gross + 0.0005) throw new HospitalError("الخصم أكبر من قيمة البنود غير المفوترة")
  if (discount > 0 && !state.lines.length) throw new HospitalError("الخصم يُطبَّق عند إصدار فاتورة جديدة — لا بنود غير مفوترة")
  if (requested != null && requested < 0) throw new HospitalError("المبلغ يجب ألا يكون سالباً")
  if (!state.lines.length && state.due <= 0.0005) throw new HospitalError("لا يوجد ما يُفوتر أو يُقبض على هذا التسجيل")
  const coverage = Math.max(0, Math.min(100, num(visit.coverage)))
  const net = round3(gross - discount)
  const shares = (await insurerTotals(visitId, state.lines, coverage)).totals
  const insurerGross = round3(shares.reduce((a, b) => a + b, 0))
  const insurerDiscount = gross > 0 ? round3((discount * insurerGross) / gross) : 0
  const insuranceShare = round3(insurerGross - insurerDiscount)
  const patientShare = round3(net - insuranceShare)
  const willPay = round3(Math.min(requested ?? state.due + patientShare, state.due + patientShare))
  if (willPay > 0 && !cashAccountId) throw new HospitalError("اختر حساب الصندوق / البنك")
  let insurer: any = null
  if (state.lines.length) {
    for (const [key, label] of [["book_id", "دفتر فواتير المبيعات"], ["branch_id", "الفرع"], ["warehouse_id", "المستودع"]] as const) {
      if (!settings[key]) throw new HospitalError(`حدد ${label} في إعدادات المستشفى`)
    }
    if (insuranceShare > 0) {
      ;[insurer] = (await sql`SELECT id, name, account_id FROM hos_insurers WHERE id = ${visit.insurer_id}`) as any[]
      if (!insurer?.account_id) throw new HospitalError(`حدد حساب شركة التأمين «${insurer?.name || ""}» في تعريفات المستشفى`)
    }
  }
  const receiptBook = willPay > 0 ? await userReceiptBook(userId) : null
  if (willPay > 0 && !receiptBook) throw new HospitalError("يجب تعيين دفتر سندات قبض للمستخدم")
  const patientAccount = await patientBillingAccount(Number(visit.patient_id))
  // أجور الأطباء (كشفية/خدمات) — تُحسب وتُتحقق حساباتها قبل إنشاء أي مستند
  const doctorFees = state.lines.length ? await computeDoctorFees(state.lines) : []
  await assertDoctorFeesReady(doctorFees, userId)
  const branchId = settings.branch_id || Number(request.headers.get("x-branch-id")) || 0
  if (!branchId) throw new HospitalError("حدد الفرع في إعدادات المستشفى")

  return withTenantTransaction(async () => {
    let invoiceId: number | null = null
    let invoiceCodes: string[] = []
    if (state.lines.length) {
      const productFor = (line: any) => {
        const id = line.kind === "consultation" ? settings.consultation_product_id
          : line.kind === "drug" ? Number(line.product_id)
          : line.kind === "bed" ? settings.bed_product_id
          : line.kind === "charge" ? Number(line.product_id) || settings.service_product_id
          : line.kind === "service" ? Number(line.product_id) || settings.service_product_id
            : line.kind === "lab" ? settings.lab_product_id : settings.radiology_product_id
        if (!id) {
          const label = { consultation: "صنف الكشفيات", service: "صنف الخدمات", lab: "صنف المختبر", radiology: "صنف الأشعة", bed: "صنف أجرة السرير", charge: "صنف الخدمات" }[String(line.kind)] || "صنف الفوترة"
          throw new HospitalError(`حدد ${label} في إعدادات المستشفى`)
        }
        return Number(id)
      }
      const saleLines: SaleLine[] = state.lines.map((line: any) => ({ product_id: productFor(line), label: String(line.service).slice(0, 200), qty: num(line.quantity) || 1, total: round3(num(line.quantity) * num(line.price)), stock: line.kind === "drug" }))
      const [invoice] = (await sql`
        INSERT INTO hos_invoices (visit_id, patient_id, insurer_id, coverage_percent, gross, discount, discount_reason, insurance_share, patient_share, branch_id, insert_user)
        VALUES (${visitId}, ${visit.patient_id}, ${insuranceShare > 0 ? visit.insurer_id : null}, ${insuranceShare > 0 ? coverage : 0}, ${gross}, ${discount}, ${reason || null},
          ${insuranceShare}, ${patientShare}, ${branchId}, ${userId}) RETURNING id
      `) as any[]
      invoiceId = Number(invoice.id)
      for (const [index, line] of state.lines.entries()) {
        await sql`INSERT INTO hos_invoice_lines (invoice_id, source_type, source_id, description, quantity, unit_price, total, product_id)
          VALUES (${invoiceId}, ${line.kind}, ${line.line_id}, ${String(line.service).slice(0, 250)}, ${num(line.quantity) || 1}, ${num(line.price)}, ${saleLines[index].total}, ${saleLines[index].product_id})`
      }
      const note = `مستشفى — ${visit.patient_name} (ملف ${visit.mrn}) تسجيل ${visit.visit_no}${discount > 0 ? ` — خصم: ${reason}` : ""}`
      const [patientLines, insurerLines] = splitLines(saleLines, insuranceShare > 0 ? shares : shares.map(() => 0))
      if (patientShare > 0 || (insuranceShare <= 0 && gross > 0)) {
        const lines = patientLines
        if (lines.length) {
          const sale = await postSalesInvoice(request, { settings, accountId: patientAccount, customerName: visit.patient_name, lines, discount: insuranceShare > 0 ? round3(discount - insurerDiscount) : discount, note, userId })
          await sql`UPDATE hos_invoices SET patient_voucher_id = ${sale.id}, patient_vch_code = ${sale.code} WHERE id = ${invoiceId}`
          invoiceCodes.push(sale.code)
        }
      }
      if (insuranceShare > 0 && insurerLines.length) {
        const lines = insurerLines
        const sale = await postSalesInvoice(request, {
          settings, accountId: Number(insurer.account_id), customerName: `${insurer.name} — ${visit.patient_name}`, lines,
          discount: insurerDiscount, note: `حصة التأمين ${coverage}% — ${note}`, userId,
        })
        await sql`UPDATE hos_invoices SET insurer_voucher_id = ${sale.id}, insurer_vch_code = ${sale.code} WHERE id = ${invoiceId}`
        invoiceCodes.push(sale.code)
      }
      if (doctorFees.length) {
        await postDoctorFees({ fees: doctorFees, invoiceId, visitId, patientId: Number(visit.patient_id), branchId, userId, note: `${visit.patient_name} (ملف ${visit.mrn}) تسجيل ${visit.visit_no}` })
      }
      // أجر طبيب المختبر/الأشعة للبنود التي لها نتيجة معتمدة مسبقاً (وإلا يُرحَّل عند إدخال النتيجة)
      await syncLabRadFees(state.lines.filter((l: any) => l.kind === "lab" || l.kind === "radiology").map((l: any) => ({ type: l.kind, id: Number(l.line_id) })), userId)
    }
    let receipt: { id: number; code: string } | null = null
    let paymentId: number | null = null
    if (willPay > 0) {
      const numbering = await getVoucherNumberSettings(request.url, RECEIPT_VCH_TYPE)
      const bookName = await resolveVoucherBookName(receiptBook!, branchId)
      const sequence = await nextVoucherSequence(RECEIPT_VCH_TYPE, `${numbering.prefix}${bookName}`, numbering.startNumber)
      const currencyId = Number(await getBaseCurrencyId()) || 1
      const response = await withSystemTransactionPermission(["receipt"], () => createReceipt(new NextRequest(new URL("/api/receipts", request.url), {
        method: "POST", headers: request.headers,
        body: JSON.stringify({
          vch_type: RECEIPT_VCH_TYPE, vch_code: buildVoucherCode(numbering.prefix, bookName, sequence), vch_book_id: receiptBook, vch_date: today(), branch_id: branchId,
          currency_id: currencyId, rate: 1, account_id: patientAccount, to_account_id: patientAccount, customer_name: visit.patient_name,
          amount: willPay, cash_amount: willPay, cash_account_id: cashAccountId, status: 2,
          note: `قبض مستشفى — ${visit.patient_name} (ملف ${visit.mrn}) تسجيل ${visit.visit_no}${text(input.reference, 60) ? ` — مرجع ${text(input.reference, 60)}` : ""}`.slice(0, 480),
        }),
      })))
      const saved = await response.json().catch(() => ({}))
      if (!response.ok) throw new HospitalError(String(saved?.error || "تعذر إنشاء سند القبض"))
      receipt = { id: Number(saved.id), code: String(saved.vch_code || "") }
      const [paymentRow] = (await sql`INSERT INTO hos_payments (invoice_id, visit_id, patient_id, receipt_id, receipt_code, amount, method, insert_user)
        VALUES (${invoiceId}, ${visitId}, ${visit.patient_id}, ${receipt.id}, ${receipt.code}, ${willPay}, ${text(input.method, 15) || "cash"}, ${userId}) RETURNING id`) as any[]
      paymentId = Number(paymentRow.id)
    }
    return {
      invoice_id: invoiceId, invoice_codes: invoiceCodes, gross, discount, insurance_share: insuranceShare, patient_share: patientShare,
      paid: willPay, remaining: round3(state.due + patientShare - willPay), receipt_id: receipt?.id ?? null, receipt_code: receipt?.code ?? null, payment_id: paymentId,
    }
  })
}

/** إلغاء فاتورة مستشفى: تُلغى فاتورتا المبيعات وتعود البنود غير مفوترة. الدفعات تبقى على حساب المريض (تُلغى من شاشة سندات القبض إن لزم). */
export async function cancelInvoice(request: NextRequest, invoiceId: number, userId: string) {
  await ensureHospitalTables()
  return withTenantTransaction(async () => {
    const [invoice] = (await sql`SELECT * FROM hos_invoices WHERE id = ${invoiceId} FOR UPDATE`) as any[]
    if (!invoice) throw new HospitalError("الفاتورة غير موجودة")
    if (invoice.status === "cancelled") throw new HospitalError("الفاتورة ملغاة")
    for (const voucherId of [invoice.patient_voucher_id, invoice.insurer_voucher_id].filter(Boolean)) {
      const [voucher] = (await sql`SELECT id, vch_type, branch_id, status FROM voucher_header_tbl WHERE id = ${voucherId}`) as any[]
      if (voucher && Number(voucher.status) !== 3) {
        const response = await withSystemTransactionPermission(["sales_invoice"], () => updateSalesVoucher(forwardRequest(request, "/api/sales-vouchers", "PUT",
          { id: Number(voucher.id), vch_type: Number(voucher.vch_type), branch_id: Number(voucher.branch_id), status: 3 }, Number(voucher.branch_id))))
        if (!response.ok) {
          const body = await response.json().catch(() => ({}))
          throw new HospitalError(String(body?.error || "تعذر إلغاء فاتورة المبيعات"))
        }
      }
    }
    await sql`UPDATE hos_invoices SET status = 'cancelled', cancelled_at = now(), cancelled_by = ${userId} WHERE id = ${invoiceId}`
    await cancelDoctorFees(invoiceId, userId)
  })
}

export async function listInvoices(filters: { from?: string | null; to?: string | null; status?: string | null; patientId?: number | null }) {
  await ensureHospitalTables()
  const from = isoDate(filters.from) || today()
  const to = isoDate(filters.to) || from
  return sql`
    SELECT i.*, p.full_name AS patient_name, p.mrn, v.visit_no, ins.name AS insurer_name, u.full_name AS user_name,
      COALESCE((SELECT SUM(pm.amount) FROM hos_payments pm LEFT JOIN voucher_header_tbl h ON h.id = pm.receipt_id WHERE pm.invoice_id = i.id AND COALESCE(h.status, 2) <> 3), 0) AS paid
    FROM hos_invoices i JOIN hos_patients p ON p.id = i.patient_id JOIN hos_visits v ON v.id = i.visit_id LEFT JOIN hos_insurers ins ON ins.id = i.insurer_id
    LEFT JOIN user_settings u ON u.user_id::text = i.insert_user
    WHERE i.created_at::date BETWEEN ${from}::date AND ${to}::date AND (${filters.status || null}::text IS NULL OR i.status = ${filters.status || null})
      AND (${filters.patientId || null}::int IS NULL OR i.patient_id = ${filters.patientId || null})
    ORDER BY i.id DESC LIMIT 2000
  `
}

export async function listPayments(filters: { from?: string | null; to?: string | null }) {
  await ensureHospitalTables()
  const from = isoDate(filters.from) || today()
  const to = isoDate(filters.to) || from
  return sql`
    SELECT pm.*, p.full_name AS patient_name, p.mrn, v.visit_no, v.kind AS visit_kind, v.doctor_id, d.name AS doctor_name, u.full_name AS user_name, COALESCE(h.status, 2) AS receipt_status
    FROM hos_payments pm JOIN hos_patients p ON p.id = pm.patient_id LEFT JOIN hos_visits v ON v.id = pm.visit_id LEFT JOIN hos_doctors d ON d.id = v.doctor_id
    LEFT JOIN voucher_header_tbl h ON h.id = pm.receipt_id LEFT JOIN user_settings u ON u.user_id::text = pm.insert_user
    WHERE pm.created_at::date BETWEEN ${from}::date AND ${to}::date ORDER BY pm.id DESC LIMIT 2000
  `
}

/** حساب الصندوق الافتراضي لقبض المستشفى (العملة الأساسية): «حسابات الصندوق للمستخدم» (صف الفرع أولاً ثم صف كل الفروع)،
 *  وإن لم يُعرَّف فالحساب الافتراضي للنظام بالعملة (virtual_cash_bank_accounts) — نفس ترتيب lib/pos-accounts.ts */
export async function defaultCashAccount(userId: string, branchId: number | null) {
  const currencyId = Number(await getBaseCurrencyId()) || 1
  const hasUserTable = (await sql`SELECT to_regclass('users_currencies_default_account_tbl') IS NOT NULL AS ok`)[0]?.ok
  const userRows = hasUserTable ? await sql`
    WITH selected_user AS (
      SELECT id, user_id FROM user_settings WHERE user_id::text = ${userId} OR id::text = ${userId}
      ORDER BY CASE WHEN user_id::text = ${userId} THEN 0 ELSE 1 END LIMIT 1
    )
    SELECT d.account_id FROM users_currencies_default_account_tbl d
    JOIN selected_user u ON d.user_id::text = u.id::text OR d.user_id::text = u.user_id::text
    WHERE d.currency_id = ${currencyId} AND d.account_id IS NOT NULL
      AND (d.branch_id IS NULL OR d.branch_id = ${branchId}::int)
    ORDER BY CASE WHEN d.branch_id = ${branchId}::int THEN 0 ELSE 1 END, CASE WHEN d.user_id::text = u.id::text THEN 0 ELSE 1 END, d.id DESC LIMIT 1
  ` as any[] : []
  let accountId = Number(userRows[0]?.account_id) || 0
  let source = accountId ? "user" : ""
  if (!accountId) {
    const hasVirtual = (await sql`SELECT to_regclass('virtual_cash_bank_accounts') IS NOT NULL AS ok`)[0]?.ok
    const [virtual] = hasVirtual ? (await sql`SELECT cash_account_id FROM virtual_cash_bank_accounts WHERE currency_id = ${currencyId} ORDER BY id DESC LIMIT 1`) as any[] : []
    accountId = Number(virtual?.cash_account_id) || 0
    if (accountId) source = "settings"
  }
  return { account_id: accountId || null, source }
}

/** بيانات طباعة سند قبض المستشفى */
export async function paymentPrint(paymentId: number) {
  await ensureHospitalTables()
  const [payment] = (await sql`
    SELECT pm.*, p.full_name AS patient_name, p.mrn, v.visit_no, d.name AS doctor_name, u.full_name AS user_name,
      i.gross, i.discount, i.discount_reason, i.insurance_share, i.patient_share, i.coverage_percent, ins.name AS insurer_name
    FROM hos_payments pm JOIN hos_patients p ON p.id = pm.patient_id LEFT JOIN hos_visits v ON v.id = pm.visit_id LEFT JOIN hos_doctors d ON d.id = v.doctor_id
    LEFT JOIN hos_invoices i ON i.id = pm.invoice_id LEFT JOIN hos_insurers ins ON ins.id = i.insurer_id LEFT JOIN user_settings u ON u.user_id::text = pm.insert_user
    WHERE pm.id = ${paymentId}
  `) as any[]
  if (!payment) throw new HospitalError("السند غير موجود")
  const lines = payment.invoice_id ? await sql`SELECT description, quantity, unit_price, total FROM hos_invoice_lines WHERE invoice_id = ${payment.invoice_id} ORDER BY id` : []
  return { payment, lines }
}

