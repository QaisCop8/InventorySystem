import sql from "@/lib/database"
import { normalizeArabicSearch } from "@/lib/arabic-search"

// فاتورة مورد مقروءة من صورة (app/api/ai-assistant/document-extract): وحدة كل سطر، والتنبيه إن أُدخلت الفاتورة سابقاً.

export type DocumentUnit = { unit_id: number; unit_name: string }

/** الوحدة: المطابقة بالباركود ⇐ اسم الوحدة في الفاتورة ⇐ وحدة الشراء ⇐ أول وحدة. unit_found = false: اسم وحدة الفاتورة غير معرّف للصنف */
export async function withMatchedUnits<T extends { product_id: number | null; unit_id: number | null; unit?: string | null }>(lines: T[]) {
  const ids = [...new Set(lines.map((line) => Number(line.product_id)).filter((id) => id > 0))]
  const rows: any[] = ids.length ? await sql`
    SELECT pu.product_id, pu.unit_id, TRIM(u.unit_name) AS unit_name, COALESCE((to_jsonb(pu)->>'is_purchase_unit')::boolean, false) AS is_purchase, COALESCE(p.has_expiry_date, false) AS has_expiry
    FROM product_units pu JOIN units u ON u.id = pu.unit_id JOIN products p ON p.id = pu.product_id
    WHERE pu.product_id = ANY(${ids}::int[]) ORDER BY pu.id` : []
  return lines.map((line) => {
    const own = rows.filter((row) => Number(row.product_id) === Number(line.product_id))
    const wanted = normalizeArabicSearch(String(line.unit || "")).trim()
    const byBarcode = own.find((row) => Number(row.unit_id) === Number(line.unit_id))
    const byName = wanted ? own.find((row) => normalizeArabicSearch(String(row.unit_name)).trim() === wanted) : undefined
    const unit = byBarcode || byName || own.find((row) => row.is_purchase) || own[0]
    return {
      ...line,
      unit_id: unit ? Number(unit.unit_id) : null,
      unit_found: Boolean(byBarcode || byName || !wanted),
      has_expiry: Boolean(own[0]?.has_expiry),
      units: own.map((row): DocumentUnit => ({ unit_id: Number(row.unit_id), unit_name: String(row.unit_name) })),
    }
  })
}

export type DuplicatePurchase = { id: number; code: string; date: string; amount: number }

/** فواتير المورد نفسه التي تحمل رقم الفاتورة (سند يدوي أو ملاحظة)، أو بالتاريخ والإجمالي نفسيهما */
export async function findDuplicatePurchases(input: { vchType: number; accountId: number; documentNumber?: string | null; date: string | null; total?: number | null }): Promise<DuplicatePurchase[]> {
  const number = String(input.documentNumber || "").trim().toLowerCase()
  const rows: any[] = await sql`
    SELECT id, vch_code, to_char(vch_date, 'YYYY-MM-DD') AS date, COALESCE(amount, 0) AS amount, COALESCE(manual_voucher, '') AS manual_voucher, COALESCE(note, '') AS note
    FROM voucher_header_tbl WHERE vch_type = ${input.vchType} AND account_id = ${input.accountId} AND COALESCE(status, 1) <> 3
    ORDER BY id DESC LIMIT 1000`
  const words = (text: string) => text.toLowerCase().split(/[\s:،,؛;()]+/)
  return rows
    .filter((row) => (number && (row.manual_voucher.trim().toLowerCase() === number || words(row.note).includes(number)))
      || (input.date && Number(input.total) > 0 && row.date === input.date && Math.abs(Number(row.amount) - Number(input.total)) < 0.01))
    .slice(0, 3)
    .map((row) => ({ id: Number(row.id), code: String(row.vch_code), date: String(row.date), amount: Number(row.amount) }))
}
