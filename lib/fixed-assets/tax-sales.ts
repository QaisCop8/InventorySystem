import sql from "@/lib/database"
import { reportAmountSql } from "@/lib/report-currency"
import { ensureFixedAssetSchema } from "./schema"

type Filter = { from: string; to: string; branchIds: number[]; targetId: number; baseId: number; statuses: number[] }

/**
 * بيع الأصول الثابتة بشكل أسطر الكشوف الضريبية (app/api/reports/tax). التراجع عن البيع سطر سالب بتاريخ التراجع لا
 * حذف للبيع، حتى لا يتغير كشف فترة قُدّمت. البيع بلا ضريبة ⇐ صفقة معفاه، كالفاتورة بنسبة 0. المبالغ مخزنة بالعملة الأساسية.
 */
export async function assetSaleRows({ from, to, branchIds, targetId, baseId, statuses }: Filter): Promise<any[]> {
  if (!(await sql`SELECT to_regclass('fa_disposals_tbl') IS NOT NULL AS found`)[0]?.found) return []
  await ensureFixedAssetSchema()
  return await sql`
    SELECT vh.id, vh.vch_type, vh.vch_code, vh.vch_date::text AS vch_date, '' AS manual_voucher, NULL AS manual_date, vh.note, vh.customer_name, '' AS vat_reg,
      CASE WHEN vh.net > 0 THEN ROUND(vh.vat / vh.net * 100, 2) ELSE 0 END::float AS vat_percent,
      CASE WHEN vh.vat > 0 THEN 1 ELSE 2 END AS classification, 3 AS invoice_type, false AS is_maqasa, NULL AS maqasa_type,
      vh.amount::float AS source_amount, vh.vat::float AS source_vat, (${sql.unsafe(reportAmountSql(targetId, baseId, "vh"))})::float AS amount,
      true AS asset_sale, vh.asset_reversal
    FROM (
      SELECT j.id, j.vch_type, COALESCE(j.vch_code, t.transaction_no) AS vch_code, t.transaction_date::date AS vch_date, t.reversal_of_id IS NOT NULL AS asset_reversal,
        a.asset_no || ' - ' || a.name AS note, COALESCE(customer.name, proceeds.name, '') AS customer_name,
        d.sale_amount AS net, d.tax_amount AS vat, d.sale_amount + d.tax_amount AS amount, ${baseId}::int AS currency_id, 1::numeric AS rate
      FROM fa_disposals_tbl d
      JOIN fa_transactions_tbl t ON t.id = d.transaction_id OR t.reversal_of_id = d.transaction_id
      JOIN fa_assets_tbl a ON a.id = d.asset_id
      JOIN voucher_header_tbl j ON j.id = t.journal_voucher_id
      LEFT JOIN account_tbl customer ON customer.id = d.customer_account_id
      LEFT JOIN account_tbl proceeds ON proceeds.id = d.proceeds_account_id
      WHERE d.disposal_type = 'SALE' AND d.sale_amount + d.tax_amount > 0 AND t.transaction_date::date BETWEEN ${from}::date AND ${to}::date
        AND ${sql.unsafe(statuses.length ? `j.status = ANY(ARRAY[${statuses.join(",")}]::int[])` : "j.status <> 3")}
        AND ${sql.unsafe(branchIds.length ? `j.branch_id = ANY(ARRAY[${branchIds.join(",")}]::int[])` : "TRUE")}
    ) vh
    ORDER BY vh.vch_date, vh.id
  ` as any[]
}
