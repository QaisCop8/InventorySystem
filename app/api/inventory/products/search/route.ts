import { authorizeStoredProduct } from "@/app/api/inventory/products/_permissions"
import { resolvePriceCategoryId } from "@/lib/price-category"
import { withDerivedUnitPrices } from "@/lib/unit-prices"
import { projectFileLookup } from "@/lib/file-permissions"

import { type NextRequest, NextResponse } from "next/server"
import { getTenantPool } from "@/lib/database"
import { purgeLegacyDeletedProducts } from "@/lib/product-delete"
import { pickRoleUnit, type UnitRole } from "@/lib/product-unit-roles"
import { ensureProductUnitRoleColumns } from "@/lib/product-unit-roles-schema"

const searchSchemaByPool = new WeakMap<object, Promise<boolean>>()

async function ensureProductCostCentersTable(client: any) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS product_costcenters_tbl (
      id SERIAL PRIMARY KEY,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      cost_center_type_id INTEGER,
      required_in_transactions INTEGER,
      default_cost_center_id INTEGER
    )
  `)

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_product_costcenters_product_id
    ON product_costcenters_tbl(product_id)
  `)
}

async function hasDefaultStoreColumn(client: any) {
  const result = await client.query(`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_name = 'products'
        AND column_name = 'default_store'
    ) AS has_column
  `)

  return Boolean(result.rows[0]?.has_column)
}

export async function GET(request: NextRequest) {
  // قواعد سابقة: أصناف محذوفة منطقياً ⇐ تُحذف فعلياً أو يُحرَّر رقمها (مرة لكل قاعدة)
  await purgeLegacyDeletedProducts().catch((error) => console.error("purge legacy deleted products:", error))
  try {
    let is_barcode = false;
    const { searchParams } = new URL(request.url);
    const query = searchParams.get("query") || searchParams.get("code");
    // 0 = بلا فئة (سندات المخزون)؛ فئة غير موجودة ⇐ أول فئة فعّالة
    const requestedPriceCategory = Number(searchParams.get("priceCategoryId") || 1);
    const priceCategoryId = requestedPriceCategory > 0 ? await resolvePriceCategoryId(requestedPriceCategory) : requestedPriceCategory;
    const unitRoleParam = searchParams.get("unitRole");
    const unitRole: UnitRole | null = unitRoleParam === "purchase" || unitRoleParam === "stock_count" || unitRoleParam === "report" ? unitRoleParam : null;
    // numberType=factory|original: عمود الرقم في السند يعرض/يبحث برقم المصنع (product_numbers.type 2) أو الأصلي (1)
    const numberTypeParam = searchParams.get("numberType");
    const numberType = numberTypeParam === "factory" ? 2 : numberTypeParam === "original" ? 1 : 0;
    let matchedNumber = "";
    await ensureProductUnitRoleColumns();
    if (!query) {
      return NextResponse.json({ error: "Query is required" }, { status: 400 });
    }

    // كانت متصلة مباشرة بـprocess.env.DATABASE_URL (قاعدة مرجعية) بدل قاعدة الشركة الحالية —
    // فيفشل بحث الصنف دوماً على أي قاعدة شركة فعلية. انظر نفس الشرح في ProductsNavigations/
    // [navigationType]/route.ts.
    const pool = await getTenantPool();
    const client = await pool.connect();
    let schemaReady = searchSchemaByPool.get(pool as object)
    if (!schemaReady) {
      schemaReady = (async () => {
        await client.query("ALTER TABLE products ADD COLUMN IF NOT EXISTS transaction_notes VARCHAR(100)")
        await ensureProductCostCentersTable(client)
        // These lookups normalize stored strings with TRIM; ordinary indexes on
        // the raw columns cannot accelerate those equality checks.
        await client.query("CREATE INDEX IF NOT EXISTS idx_product_unit_barcodes_trimmed_barcode ON product_unit_barcodes (TRIM(barcode))")
        return hasDefaultStoreColumn(client)
      })()
      searchSchemaByPool.set(pool as object, schemaReady)
      void schemaReady.catch(() => searchSchemaByPool.delete(pool as object))
    }
    const canJoinDefaultStore = await schemaReady

    // 1️⃣ Get product by product_code OR first barcode (from product_unit_barcodes)
    const productQuery = canJoinDefaultStore
      ? `
      SELECT p.*, COALESCE(w.warehouse_name, 'بلا تحديد') AS default_store_name
      FROM products p
      LEFT JOIN warehouses w ON w.id = p.default_store
      WHERE p.product_code = TRIM($1::text)
      ORDER BY COALESCE(p.deleted, false)
      LIMIT 1
    `
      : `
      SELECT p.*, 'بلا تحديد' AS default_store_name
      FROM products p
      WHERE p.product_code = TRIM($1::text)
      ORDER BY COALESCE(p.deleted, false)
      LIMIT 1
    `;
    let productResult = await client.query(productQuery, [query]);

    // Product codes have a regular btree index. Keep a trimmed fallback for
    // older records that were stored with surrounding whitespace, so normal
    // scans stay index-backed without changing legacy matching behavior.
    if (!productResult.rows.length) {
      const legacyProductQuery = canJoinDefaultStore
        ? `SELECT p.*, COALESCE(w.warehouse_name, 'بلا تحديد') AS default_store_name
           FROM products p
           LEFT JOIN warehouses w ON w.id = p.default_store
           WHERE TRIM(p.product_code) = TRIM($1::text)
           LIMIT 1`
        : `SELECT p.*, 'بلا تحديد' AS default_store_name
           FROM products p
           WHERE TRIM(p.product_code) = TRIM($1::text)
           LIMIT 1`
      productResult = await client.query(legacyProductQuery, [query])
    }

    if (!productResult.rows.length) {

      // عمود الرقم في السند = رقم المصنع/الرقم الأصلي (إعدادات السندات) ⇐ البحث في أرقام الصنف بدل الباركود
      const productQuery = numberType
        ? `SELECT product_id FROM product_numbers WHERE type = $2 AND TRIM(number) = TRIM($1::text) ORDER BY id LIMIT 1`
        : `
      SELECT p.* FROM product_unit_barcodes p
      WHERE TRIM(p.barcode) = TRIM($1::text)
      LIMIT 1
    `;
      const barcodeResult = numberType
        ? await client.query(productQuery, [query, numberType]).catch(() => ({ rows: [] as any[] }))
        : await client.query(productQuery, [query]);
      if (numberType && barcodeResult.rows.length) matchedNumber = String(query).trim();

      // رقم صنف بصيغة مختلفة (أصفار بادئة/حالة الأحرف): «1234» ⇔ «0000001234»، «i12» ⇔ «I000000012» —
      // كانت مغادرة حقل رقم الصنف لا تعرض الصنف الموجود إن خُزِّن رقمه بغير صيغة الـ10 خانات
      if (!barcodeResult.rows.length && !numberType && /^[A-Za-z]*\d+$/.test(String(query).trim())) {
        const norm = `UPPER(regexp_replace(TRIM(%s), '^([A-Za-z]*)0+(\\d)', '\\1\\2'))`
        const loose = await client.query(
          `SELECT id AS product_id FROM products p WHERE ${norm.replace('%s', 'p.product_code')} = ${norm.replace('%s', '$1::text')} ORDER BY COALESCE(deleted, false), id LIMIT 1`,
          [query],
        ).catch(() => ({ rows: [] as any[] }))
        if (loose.rows.length) barcodeResult.rows.push({ ...loose.rows[0], loose_code: true })
      }
      if (!barcodeResult.rows.length) {
        client.release();
        return NextResponse.json({ error: "No product found" }, { status: 404 });
      }
      else {
        const productQuery = `
        ${canJoinDefaultStore
          ? `SELECT p.*, COALESCE(w.warehouse_name, 'بلا تحديد') AS default_store_name
        FROM products p
        LEFT JOIN warehouses w ON w.id = p.default_store
        WHERE p.id = $1 
        LIMIT 1`
          : `SELECT p.*, 'بلا تحديد' AS default_store_name
        FROM products p
        WHERE p.id = $1 
        LIMIT 1`}
      `;
        productResult = await client.query(productQuery, [barcodeResult.rows[0].product_id]);
        // بالرقم (مصنع/أصلي): الوحدة الافتراضية كالبحث بالكود — الرقم لا يحدد وحدة
        is_barcode = !numberType && !barcodeResult.rows[0]?.loose_code;
      }
    }

    const product = productResult.rows[0];
    const permission = await authorizeStoredProduct(request, product?.id, "lookup")
    if (!permission.ok) { client.release(); return permission.response }

    // صنف محذوف (منطقياً قبل اعتماد الحذف الفعلي): رقمه متاح ⇐ كأنه غير موجود، فيُنشأ صنف جديد بالرقم نفسه
    if (product.deleted) {
      client.release();
      return NextResponse.json({ error: "No product found" }, { status: 404 });
    }

    // 2️⃣ Get units for this product
    const unitsQuery = `
  SELECT u.id AS unit_id, u.unit_name, pu.to_main_qnty, pu.is_stock_count_unit, pu.is_purchase_unit, pu.is_report_unit,
         pub.barcode,
         COALESCE(pp_selected.price, pp_fallback.price, 0) AS unit_price
  FROM product_units pu
  LEFT JOIN units u ON pu.unit_id = u.id
  LEFT JOIN product_unit_barcodes pub
    ON pu.product_id = pub.product_id AND pu.id = pub.unit_id
  LEFT JOIN product_prices pp_selected
    ON pu.product_id = pp_selected.product_id
    AND pu.unit_id = pp_selected.unit_id
    AND pp_selected.price_category_id = $2
  LEFT JOIN product_prices pp_fallback
    ON pu.product_id = pp_fallback.product_id
    AND pu.unit_id = pp_fallback.unit_id
    AND pp_fallback.price_category_id = 1
  WHERE pu.product_id = $1
  ORDER BY pu.id
`;
    const unitsResult = await client.query(unitsQuery, [product.id, priceCategoryId]);
    // وحدة بلا سعر ⇐ سعر الوحدة الأولى × العلاقة بالرئيسية (lib/unit-prices.ts)
    product.units = withDerivedUnitPrices(unitsResult.rows.map((row: any) => ({ ...row, unit_price: Number(row.unit_price) || 0 })), "unit_price", "to_main_qnty");
    product.price = 0;
    if (!is_barcode) {
      // ?unitRole=purchase|stock_count|report: الوحدة المؤشَّرة لهذا الدور في تعريف الصنف (وإلا أول وحدة)
      const defaultUnit = pickRoleUnit(product.units, unitRole) ?? product.units[0];
      product.unit_id = defaultUnit.unit_id;
      product.unit_name = defaultUnit.unit_name;
      product.price = defaultUnit.unit_price;
      product.to_main_unit_qty = Number(defaultUnit.to_main_qnty) || 1
      product.barcode = defaultUnit.barcode
    }
    else {
      const barcodeUnit = product.units.find(
        (e: { barcode: string; }) => e.barcode === query
      );

      if (barcodeUnit) {
        product.unit_id = barcodeUnit.unit_id;
        product.unit_name = barcodeUnit.unit_name;
        product.price = barcodeUnit.unit_price ?? 0;
        product.to_main_unit_qty = barcodeUnit.to_main_qnty?? 1
        product.barcode = query
      }
    }
    // عمود الرقم = رقم المصنع/الأصلي: يُعرض الرقم المطابق (بحث بالرقم) أو أول رقم من هذا النوع (بحث بالكود) بدل الباركود،
    // وعلى كل وحدات الصنف حتى لا يستبدله تغيير الوحدة بباركود الوحدة
    if (numberType) {
      const number = matchedNumber || String((await client.query(
        `SELECT TRIM(number) AS number FROM product_numbers WHERE product_id = $1 AND type = $2 AND TRIM(COALESCE(number, '')) <> '' ORDER BY id LIMIT 1`,
        [product.id, numberType],
      ).catch(() => ({ rows: [] as any[] }))).rows[0]?.number || "")
      product.barcode = number
      product.first_barcode = number
      product.units = product.units.map((unit: any) => ({ ...unit, barcode: number }))
    }
    const costCentersResult = await client.query(
      `SELECT id, product_id, cost_center_type_id, required_in_transactions, default_cost_center_id
       FROM product_costcenters_tbl
       WHERE product_id = $1
       ORDER BY id`,
      [product.id]
    );
    product.cost_centers = costCentersResult.rows;

    product.store_id = product.default_store ?? null;
    product.store_name = product.default_store_name || "بلا تحديد";
    client.release();
    return NextResponse.json(permission.lookupOnly ? projectFileLookup(Number(product.type) === 2 ? "services" : "items", [product])[0] : product);

  } catch (error) {
    console.error("Error searching product:", error);
    return NextResponse.json({ error: "Failed to search product" }, { status: 500 });
  }
}
