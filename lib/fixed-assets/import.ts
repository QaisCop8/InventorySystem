import sql from "@/lib/database"
import { addMonths, generateSchedule, monthsBetween, periodOf, round2, type DepreciationMethod } from "./depreciation"
import { activateAsset, assetPayload, bookEndDate, createAsset, dateOnly, FixedAssetError, type AssetInput } from "./service"

// استيراد الأصول القائمة من Excel كأرصدة افتتاحية. «تاريخ الشراء» في الملف هو بدء الإهلاك الفعلي، وتاريخ الرصيد
// الافتتاحي (واحد لكل الملف) هو تاريخ القيد؛ يستمر الإهلاك في النظام من الشهر التالي له.

export const MAX_IMPORT_ROWS = 100 // لكل طلب — الشاشة ترسل الملف على دفعات، وكل دفعة تُحفظ كاملة أو لا تُحفظ

export type ImportRow = {
  key: string; asset_no?: string; name?: string; category?: string; purchase_date?: string; cost?: string; accumulated?: string; residual?: string
  life?: string; method?: string; location?: string; cost_center?: string; employee?: string; serial?: string; barcode?: string; model?: string
  manufacturer?: string; warranty?: string; notes?: string
}
export type ImportOptions = { opening_date?: unknown; credit_account_id?: unknown; post_journal?: unknown; activate?: unknown }
export type ImportCheck = { key: string; errors: string[]; warnings: { text: string; args: string[] }[]; accumulated: number | null; net: number | null; category_name: string }

const text = (value: unknown) => String(value ?? "").trim()
const fold = (value: unknown) => text(value).toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ")

/** "1,250.50" أو "١٢٥٠" ⇐ رقم؛ فارغ ⇐ null؛ نص غير رقمي ⇐ NaN */
export function importNumber(value: unknown): number | null {
  const clean = text(value).replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace(/٫/g, ".").replace(/[,٬\s]/g, "")
  return clean === "" ? null : Number(clean)
}

const METHODS: Record<string, DepreciationMethod> = {
  "قسط ثابت": "STRAIGHT_LINE", "القسط الثابت": "STRAIGHT_LINE", "ثابت": "STRAIGHT_LINE", "straight line": "STRAIGHT_LINE", "straight_line": "STRAIGHT_LINE",
  "قسط متناقص": "DECLINING_BALANCE", "القسط المتناقص": "DECLINING_BALANCE", "متناقص": "DECLINING_BALANCE", "declining balance": "DECLINING_BALANCE", "declining_balance": "DECLINING_BALANCE",
  "بدون": "NONE", "بدون اهلاك": "NONE", "لا يهلك": "NONE", "none": "NONE", "no depreciation": "NONE",
}

/** الإهلاك الذي كان سيُسجَّل من بدء الاستخدام حتى نهاية شهر الرصيد الافتتاحي */
function expectedAccumulated(payload: ReturnType<typeof assetPayload>, start: string, openingDate: string) {
  const prorated = Number(start.slice(8, 10)) > 1
  return generateSchedule({
    method: payload.depreciation_method, cost: payload.original_cost, residualValue: payload.residual_value, accumulatedDepreciation: 0,
    remainingLifeMonths: payload.useful_life_months, usefulLifeMonths: payload.useful_life_months, firstPeriod: periodOf(start),
    prorateFromDate: prorated ? start : null, decliningRatePercent: payload.declining_rate,
  }).filter((row) => row.period <= periodOf(openingDate)).at(-1)?.accumulated_depreciation ?? 0
}

export async function checkImport(rows: ImportRow[], options: ImportOptions) {
  const openingDate = dateOnly(options.opening_date)
  if (!openingDate) throw new FixedAssetError("تاريخ الأرصدة الافتتاحية مطلوب")
  const post = options.post_journal !== false
  const [categories, locations, costCenters, assets, hasEmployees] = await Promise.all([
    sql`SELECT * FROM fa_categories_tbl WHERE status = 1`,
    sql`SELECT id, code, name FROM fa_locations_tbl`,
    sql`SELECT id, name FROM cost_centers WHERE COALESCE(status, 1) <> 3`,
    sql`SELECT asset_no, barcode, name, serial_number, original_cost FROM fa_assets_tbl`,
    sql`SELECT to_regclass('employees_tbl') IS NOT NULL AS found`,
  ])
  const employees = hasEmployees[0]?.found ? await sql`SELECT id, employee_code AS code, full_name AS name FROM employees_tbl WHERE COALESCE(status, 1) = 1` : []

  // الرمز أولاً ثم الاسم؛ اسم مكرر لا يُختار له عشوائياً
  const find = (list: any[], value: unknown, missing: string, errors: string[]) => {
    const wanted = fold(value)
    if (!wanted) return null
    const byCode = list.filter((item) => item.code != null && fold(item.code) === wanted)
    const matches = byCode.length ? byCode : list.filter((item) => fold(item.name) === wanted)
    if (matches.length === 1) return matches[0]
    errors.push(matches.length ? `${missing}: الاسم مكرر، اكتب الرمز` : `${missing} غير معرف`)
    return null
  }
  const count = (values: unknown[]) => values.reduce<Map<string, number>>((map, value) => { const key = fold(value); if (key) map.set(key, (map.get(key) || 0) + 1); return map }, new Map())
  const fileNumbers = count(rows.map((row) => row.asset_no)), fileBarcodes = count(rows.map((row) => row.barcode))
  const usedNumbers = new Set(assets.map((row: any) => fold(row.asset_no))), usedBarcodes = new Set(assets.map((row: any) => fold(row.barcode)).filter(Boolean))
  const known = new Set(assets.map((row: any) => `${fold(row.name)}|${fold(row.serial_number)}|${round2(Number(row.original_cost))}`))

  return rows.map((row): { check: ImportCheck; input: AssetInput | null } => {
    const errors: string[] = [], warnings: ImportCheck["warnings"] = []
    const warn = (message: string, ...args: (string | number)[]) => warnings.push({ text: message, args: args.map(String) })
    const amount = (value: unknown, label: string) => {
      const parsed = importNumber(value)
      if (parsed !== null && !Number.isFinite(parsed)) { errors.push(`${label}: ليست رقماً`); return null }
      return parsed
    }
    if (!text(row.name)) errors.push("اسم الأصل مطلوب")
    if (!text(row.category)) errors.push("تصنيف الأصل مطلوب")
    const category = find(categories, row.category, "التصنيف", errors)
    const location = find(locations, row.location, "الموقع", errors)
    const costCenter = find(costCenters, row.cost_center, "مركز التكلفة", errors)
    const employee = find(employees, row.employee, "الموظف", errors)
    const start = dateOnly(row.purchase_date)
    if (!start) errors.push("تاريخ الشراء غير صالح")
    else if (start > openingDate) errors.push("تاريخ الشراء بعد تاريخ الأرصدة الافتتاحية — أضف هذا الأصل كشراء جديد")
    const warranty = text(row.warranty) ? dateOnly(row.warranty) : null
    if (text(row.warranty) && !warranty) errors.push("تاريخ نهاية الكفالة غير صالح")
    const cost = amount(row.cost, "التكلفة"), residual = amount(row.residual, "القيمة المتبقية"), life = amount(row.life, "العمر بالأشهر")
    const given = amount(row.accumulated, "الإهلاك المتراكم")
    if (!errors.some((error) => error.startsWith("التكلفة")) && !((cost ?? 0) > 0)) errors.push("تكلفة الأصل يجب أن تكون أكبر من صفر")
    const methodText = fold(row.method)
    const method = methodText ? METHODS[methodText] : undefined
    if (methodText && !method) errors.push("طريقة الإهلاك غير معروفة")
    if (fold(row.asset_no) && usedNumbers.has(fold(row.asset_no))) errors.push("رقم الأصل مستخدم مسبقاً")
    if ((fileNumbers.get(fold(row.asset_no)) || 0) > 1) errors.push("رقم الأصل مكرر في الملف")
    if (fold(row.barcode) && usedBarcodes.has(fold(row.barcode))) errors.push("الباركود مستخدم لأصل آخر")
    if ((fileBarcodes.get(fold(row.barcode)) || 0) > 1) errors.push("الباركود مكرر في الملف")

    const check: ImportCheck = { key: row.key, errors, warnings, accumulated: null, net: null, category_name: category?.name ?? "" }
    if (errors.length || !category || !start) return { check, input: null }

    const input: AssetInput = {
      asset_no: text(row.asset_no), name: text(row.name), category_id: category.id, acquisition_source: "OPENING_BALANCE", acquisition_date: openingDate,
      depreciation_start_date: start, original_cost: cost, residual_value: residual ?? undefined, useful_life_months: life ?? undefined, depreciation_method: method,
      location_id: location?.id, cost_center_id: costCenter?.id, custodian_employee_id: employee?.id, serial_number: row.serial, barcode: row.barcode, model: row.model,
      manufacturer: row.manufacturer, warranty_end_date: warranty, notes: row.notes, credit_account_id: options.credit_account_id, post_acquisition_journal: post,
      opening_accumulated_depreciation: 0,
    }
    try {
      const payload = assetPayload(input, category)
      const expected = expectedAccumulated(payload, start, openingDate)
      const accumulated = given === null ? expected : round2(given)
      assetPayload({ ...input, opening_accumulated_depreciation: accumulated }, category)
      input.opening_accumulated_depreciation = accumulated
      check.accumulated = accumulated
      check.net = round2(payload.original_cost - accumulated)
      if (!category.asset_account_id) errors.push("حساب الأصل غير معرف في التصنيف")
      if (payload.depreciation_method !== "NONE" && (!category.accumulated_depreciation_account_id || !category.depreciation_expense_account_id)) errors.push("حسابات الإهلاك غير معرفة في التصنيف")
      if (given === null && expected > 0) warn("الإهلاك المتراكم فارغ، حُسب {0} حتى تاريخ الرصيد", expected.toFixed(2))
      // فرق أكبر من شهرين: غالباً خطأ بالعمر أو التاريخ أو المبلغ
      else if (given !== null && payload.depreciation_method !== "NONE" && Math.abs(accumulated - expected) > (payload.original_cost - payload.residual_value) / payload.useful_life_months * 2 + 0.01) warn("الإهلاك المتراكم المتوقع حسب التاريخ والعمر: {0}", expected.toFixed(2))
      const left = monthsBetween(addMonths(periodOf(openingDate), 1), periodOf(bookEndDate(start, payload.useful_life_months))) + 1
      const rest = round2(payload.original_cost - payload.residual_value - accumulated)
      if (payload.depreciation_method !== "NONE" && left < 1 && rest > 0) warn("انتهى العمر الإنتاجي — سيُهلك الباقي {0} كاملاً في الشهر التالي", rest.toFixed(2))
      if (known.has(`${fold(row.name)}|${fold(row.serial)}|${payload.original_cost}`)) warn("يوجد أصل مسجل بنفس الاسم والتكلفة")
    } catch (error) {
      if (!(error instanceof FixedAssetError)) throw error
      errors.push(error.message)
    }
    return { check, input: errors.length ? null : input }
  })
}

export async function saveImport(rows: ImportRow[], options: ImportOptions, branchId: number, userId: string) {
  if (options.post_journal !== false && !(Number(options.credit_account_id) > 0)) throw new FixedAssetError("اختر حساب الأرصدة الافتتاحية (الطرف الدائن)")
  await sql`SELECT pg_advisory_xact_lock(hashtext('fixed-assets-import'))`
  const checked = await checkImport(rows, options)
  const index = checked.findIndex((row) => !row.input)
  if (index >= 0) throw new FixedAssetError(`${text(rows[index].name) || `سطر ${index + 1}`}: ${checked[index].check.errors[0]}`)
  const created: { key: string; id: number; asset_no: string }[] = []
  for (const { check, input } of checked) {
    const asset = await createAsset(input!, branchId, userId)
    if (options.activate !== false) await activateAsset(Number(asset.id), userId)
    created.push({ key: check.key, id: Number(asset.id), asset_no: String(asset.asset_no) })
  }
  return created
}
