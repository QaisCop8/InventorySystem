
import { generateSalesOrderNumber, generatePurchaseOrderNumber, resolveDefaultVoucherBookName } from "./number-generator"
import { type NextRequest, NextResponse } from "next/server"
import { adjustStock } from "./inventory"
import {
  createCustomerOrder as createTaskCustomerOrder,
  createOrderItem as createTaskOrderItem,
  buildTaskItemAttributes,
  getCustomerOrderById as getTaskCustomerOrderById,
  assertCustomerOrderApprovable,
  discardEmptyCustomerOrder,
  markCustomerOrderApproved,
  forceCloseCustomerOrder,
} from "./task-orders"
import sql, { getTenantPool, resolveCurrentDbName } from "./database"
import { ensureOrderReadColumns } from "./order-schema"

export default sql

const orderWorkflowColumnsEnsured = new Map<string, Promise<void>>()
async function ensureOrderWorkflowColumns() {
  const databaseName = await resolveCurrentDbName()
  let ready = orderWorkflowColumnsEnsured.get(databaseName)
  if (!ready) {
    ready = (async () => {
      await ensureOrderReadColumns()
      await sql`
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conrelid = 'orders'::regclass AND conname = 'sales_orders_customer_id_fkey'
          ) THEN
            ALTER TABLE orders DROP CONSTRAINT sales_orders_customer_id_fkey;
          END IF;
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conrelid = 'orders'::regclass AND contype = 'f'
              AND pg_get_constraintdef(oid) = 'FOREIGN KEY (customer_id) REFERENCES account_tbl(id)'
          ) THEN
            ALTER TABLE orders ADD CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES account_tbl(id);
          END IF;
        END $$;
      `
      // order_number كان VARCHAR(8) بالمخطط الأصلي (scripts/ME/Scripts28122025.txt) — لا يكفي
      // للتنسيق الفعلي المولَّد بـgetNextSequentialNumber (بادئة حرفين "O"/"T" + رمز دفتر السند +
      // 9 أرقام، انظر lib/number-generator.ts validateNumberFormat)، فيفشل الحفظ بـ"value too long
      // for type character varying(8)". يُوسَّع هنا ليطابق نفس عرض vch_code بـvoucher_header_tbl
      // (VARCHAR(30) — انظر app/api/receipts/_lib.ts) بدل رقم اعتباطي، لتوحيد عرض حقل رقم السند/
      // الطلبية عبر النظام. توسيع VARCHAR بهذا الاتجاه عملية وصفية فقط بـPostgres (بلا إعادة كتابة
      // الجدول)، فتُنفَّذ بأمان في كل إقلاع بارد لهذا الملف.
      await sql`ALTER TABLE orders ALTER COLUMN order_number TYPE VARCHAR(30)`
      // شركات زُوِّدت قبل إصلاح lib/provisioning.ts (cloneReferenceSchema كانت تُفوِّت أعمدة IDENTITY
      // تماماً — انظر isIdentityColumn هناك) انتهت بـorders.id عمود INTEGER عادي بلا أي تسلسل تلقائي.
      // أي إدراج يُغفِل id (السلوك الصحيح، يُفتَرض توليده تلقائياً) يفشل حينها بـ"null value in column
      // \"id\" violates not-null constraint". يُصلَح هنا ذاتياً لأي قاعدة شركة قديمة لم تُصلَح يدوياً بعد.
      await sql`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'orders' AND column_name = 'id' AND is_identity = 'YES'
          ) THEN
            ALTER TABLE orders ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY;
            PERFORM setval(pg_get_serial_sequence('orders', 'id'), COALESCE((SELECT MAX(id) FROM orders), 0) + 1, false);
          END IF;
        END$$;
      `
    })().catch((error: unknown) => {
      orderWorkflowColumnsEnsured.delete(databaseName)
      throw error
    })
    orderWorkflowColumnsEnsured.set(databaseName, ready)
  }
  return ready
}

export interface SalesOrder {
  id: number;
  order_number: string;
  order_date: string;
  customer_id: number;
  customer_name: string;
  customer_phone?: string | null;
  salesman_id?: number | null;
  currency_id?: number | null;
  exchange_rate: number;
  discount_amount: number;
  discount_type?: number | null;
  vat_amount: number;
  vat_percent: number;
  total_amount: number;
  order_type: number;        // 1=sales, 2=purchase, etc.
  order_status: number;      // 0=pending, 1=approved, etc.
  order_decision: number;    // 0=none, 1=approved, 2=rejected, etc.
  delivery_address: string;
  reference_number: string;
  created_at: Date;
  updated_at: Date;
  delivery_date: Date;
  shipping_cost: number;
  other_charges: number;
  general_notes: string;
  internal_notes: string;
  delivery_notes: string;
  received_by: string;
  customer_order_no?: string;
  user_id: string;
  order_status2: number;
  branch_id?: number | null;
}


export interface PurchaseOrder {
  id: number
  order_number: string
  order_date: string
  supplier_id: number
  supplier_name: string
  salesman: string
  total_amount: number
  currency_code: string
  currency_name: string
  exchange_rate: number
  workflow_status: string
  expected_delivery_date?: Date
  manual_document?: string
  notes?: string
  attachments?: string
  created_at: Date
  updated_at: Date
  branch_id?: number | null
}

export interface OrderItem {
  id: number;                  // auto-increment item ID
  order_id: number;            // reference to the order
  product_id: number;
  product_name: string;
  quantity: number;            // required
  bonus: number;            // required
  price: number;               // renamed from unit_price to match schema
  discount?: number;           // optional discount
  total_price?: number;        // optional, can calculate as quantity * price
  delivered_quantity?: number; // default 0
  expiry_date?: Date | null;
  batch_number?: string | null;
  item_status?: number;        // integer, default 0
  barcode?: string | null;
  unit_id?: number | null;
  store_id?: number | null;
  workflow_id?: number | null;
  specifications?: any;
  created_at: Date;
  updated_at: Date;
}

/** أسطر الجداول القديمة (purchase_order_items / sales_order_items) — الحقول بأسمائها القديمة */
export type LegacyOrderItem = Partial<OrderItem> & {
  product_code?: string; unit_price?: number; discount_percentage?: number; notes?: string | null
  unit?: string; warehouse?: string; bonus_quantity?: number; item_status?: number | string
}
/** حقول جدول sales_orders القديم (updateSalesOrder) */
export type LegacySalesOrderUpdate = Omit<Partial<SalesOrder>, "order_status"> & {
  order_status?: number | string; salesman?: string; currency_code?: string; currency_name?: string; financial_status?: string
  delivery_datetime?: string | Date | null; manual_document?: string | null; notes?: string | null; invoice_number?: string | null
  barcode?: string | null; attachments?: string | null; workflow_sequence_id?: number | null
}

export interface OrderFilters {
  search?: string
  status?: string
  salesman?: string
  dateFrom?: string
  dateTo?: string
  customerId?: number
  supplierId?: number
}


// ---------------------------------------------------------------
// GET SALES ORDERS WITH SAFE FILTERS
// ---------------------------------------------------------------


export async function getSalesOrders(filters: any = {}) {
  await ensureOrderReadColumns()
  // The draft table owns the durable link to the sales order created from it.
  // Ensure older tenant databases have the table before using it in this query.
  const { ensureOrderDraftTables } = await import("@/lib/order-drafts")
  await ensureOrderDraftTables()
  const { search = null, status = null, salesman = null, dateFrom = null, dateTo = null, customerId = null, order_type = null, branchId = null, branchIds = null } = filters;

  const whereClauses: string[] = [];
  const params: any[] = [];
  let paramIndex = 1;

  // Older tenant databases may have NULL in deleted for otherwise active orders.
  whereClauses.push(` COALESCE(so.deleted, false) = false `);
  if (order_type !== null && order_type != -1) {
    whereClauses.push(`so.order_type = $${paramIndex}`);
    params.push(order_type);
    paramIndex++;
  }
  if (search) {
    whereClauses.push(`(so.order_number ILIKE $${paramIndex} OR so.customer_name ILIKE $${paramIndex} OR c.name ILIKE $${paramIndex})`);
    params.push(`%${search}%`);
    paramIndex++;
  }
  if (status && status !== "all") {
    whereClauses.push(`so.order_status = $${paramIndex}`);
    params.push(status);
    paramIndex++;
  }
  if (salesman && salesman !== "all") {
    whereClauses.push(`so.salesman = $${paramIndex}`);
    params.push(salesman);
    paramIndex++;
  }
  if (dateFrom) {
    whereClauses.push(`so.order_date >= $${paramIndex}`);
    params.push(dateFrom);
    paramIndex++;
  }
  if (dateTo) {
    whereClauses.push(`so.order_date <= $${paramIndex}`);
    params.push(dateTo);
    paramIndex++;
  }
  if (customerId) {
    whereClauses.push(`so.customer_id = $${paramIndex}`);
    params.push(customerId);
    paramIndex++;
  }
  if (Array.isArray(branchIds) && branchIds.length) {
    whereClauses.push(`so.branch_id = ANY($${paramIndex}::int[])`);
    params.push(branchIds);
    paramIndex++;
  } else if (branchId) {
    whereClauses.push(`so.branch_id = $${paramIndex}`);
    params.push(branchId);
    paramIndex++;
  }


  const whereSQL = whereClauses.length ? ` WHERE ${whereClauses.join(" AND ")}` : "";

  const queryText = `
    SELECT 
      so.*,
      COALESCE(NULLIF(so.customer_name, ''), c.name, '') AS customer_name,
      draft.id AS source_draft_id,
      draft.draft_number AS source_draft_number,
      COALESCE(COUNT(oi.id), 0) AS item_count,
      COALESCE(SUM(oi.quantity), 0) AS total_quantity
    FROM orders so
    LEFT JOIN account_tbl c ON so.customer_id = c.id
    LEFT JOIN order_items oi ON so.id = oi.order_id
    LEFT JOIN sales_order_drafts draft ON draft.confirmed_order_id = so.id
    ${whereSQL}
    GROUP BY so.id, c.name, draft.id, draft.draft_number
    ORDER BY so.created_at DESC
  `;

  // Use pool.query instead of sql template tag
  const result = await (await getTenantPool()).query(queryText, params);
  return result.rows;
}


export async function getPurchaseOrders(filters: OrderFilters = {}, organizationId = 1) {
  try {
    const whereConditions = ["1=1"]
    const params: any[] = []
    let paramIndex = 1

    if (filters.search) {
      whereConditions.push(`(po.order_number ILIKE $${paramIndex} OR s.supplier_name ILIKE $${paramIndex})`)
      params.push(`%${filters.search}%`)
      paramIndex++
    }

    if (filters.status && filters.status !== "all") {
      whereConditions.push(`po.workflow_status = $${paramIndex}`)
      params.push(filters.status)
      paramIndex++
    }

    if (filters.dateFrom) {
      whereConditions.push(`po.order_date >= $${paramIndex}`)
      params.push(filters.dateFrom)
      paramIndex++
    }

    if (filters.dateTo) {
      whereConditions.push(`po.order_date <= $${paramIndex}`)
      params.push(filters.dateTo)
      paramIndex++
    }

    if (filters.supplierId) {
      whereConditions.push(`po.supplier_id = $${paramIndex}`)
      params.push(filters.supplierId)
      paramIndex++
    }

    const whereClause = whereConditions.join(" AND ")

    const result = await sql`
      SELECT 
        po.*,
        s.supplier_name,
        COUNT(poi.id) as item_count,
        SUM(poi.quantity) as total_quantity
      FROM purchase_orders po
      LEFT JOIN suppliers s ON po.supplier_id = s.id
      LEFT JOIN purchase_order_items poi ON po.id = poi.purchase_order_id
      WHERE ${sql.unsafe(whereClause)}
      GROUP BY po.id, s.supplier_name
      ORDER BY po.created_at DESC
    `

    return result
  } catch (error) {
    console.error("Error fetching purchase orders:", error)
    if (error instanceof Error && error.message.includes("does not exist")) {
      return []
    }
    throw error
  }
}

export async function getSalesOrderItems(orderId: number) {
  try {
    const result = await sql`
      SELECT 
        soi.*,
        p.product_code,
        p.main_unit,
        ps.current_stock
      FROM sales_order_items soi
      LEFT JOIN products p ON soi.product_id = p.id
      LEFT JOIN product_stock ps ON p.id = ps.product_id
      WHERE soi.sales_order_id = ${orderId}
      ORDER BY soi.id
    `

    return result
  } catch (error) {
    console.error("Error fetching sales order items:", error)
    throw error
  }
}

export async function getPurchaseOrderItems(orderId: number) {
  try {
    const result = await sql`
      SELECT 
        poi.*,
        p.product_code,
        p.main_unit
      FROM purchase_order_items poi
      LEFT JOIN products p ON poi.product_id = p.id
      WHERE poi.purchase_order_id = ${orderId}
      ORDER BY poi.id
    `

    return result
  } catch (error) {
    console.error("Error fetching purchase order items:", error)
    throw error
  }
}

export async function createOrder(
  orderData: Partial<SalesOrder>,
  items: Partial<OrderItem>[]
) {
  await ensureOrderWorkflowColumns();
  // إعداد حساب العميل/المورد "السماح بعمل حركة على الحساب بغير عملته" = ممنوع (2) ⇒ تُرفض الطلبية بعملة أخرى
  const orderAccountId = Number(orderData.customer_id) || 0
  const orderCurrencyId = Number(orderData.currency_id) || 0
  if (orderAccountId && orderCurrencyId) {
    const [account] = await sql`SELECT code, name, currency_id, allow_trans_with_diff_curr FROM account_tbl WHERE id = ${orderAccountId}`
    if (account && account.currency_id != null && Number(account.currency_id) !== orderCurrencyId && Number(account.allow_trans_with_diff_curr) === 2) {
      throw new Error(`عملة الطلبية تختلف عن عملة الحساب لا يمكن اختياره: ${account.code} - ${account.name}`)
    }
  }
  const client = await (await getTenantPool()).connect();
  try {
    await client.query("BEGIN");
    await client.query(`CREATE TABLE IF NOT EXISTS attributes_tbl (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE)`)
    await client.query(`CREATE TABLE IF NOT EXISTS attribute_values_tbl (id SERIAL PRIMARY KEY, attr_id INTEGER NOT NULL REFERENCES attributes_tbl(id) ON DELETE CASCADE, name TEXT NOT NULL, UNIQUE(attr_id, name))`)
    await client.query(`CREATE TABLE IF NOT EXISTS product_atrributes_values_tbl (id BIGSERIAL UNIQUE, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, attr_id INTEGER NOT NULL REFERENCES attributes_tbl(id) ON DELETE CASCADE, value_id INTEGER NOT NULL REFERENCES attribute_values_tbl(id) ON DELETE CASCADE, image_url TEXT, PRIMARY KEY(product_id, attr_id, value_id))`)
    await client.query(`CREATE TABLE IF NOT EXISTS order_item_attributes_tbl (id BIGSERIAL PRIMARY KEY, order_item_id INTEGER NOT NULL, product_attribute_value_id BIGINT NOT NULL REFERENCES product_atrributes_values_tbl(id) ON DELETE CASCADE, UNIQUE(order_item_id, product_attribute_value_id))`)
    await client.query(`ALTER TABLE order_items ADD COLUMN IF NOT EXISTS specifications JSONB NOT NULL DEFAULT '{}'::jsonb`)
    // Check for duplicate reference number
    if (orderData.reference_number && orderData.reference_number.trim() !== "") {
      let queryText = `SELECT id FROM orders WHERE reference_number = $1 AND deleted = false AND id != $2`;
      let params: (string | number)[] = [orderData.reference_number.trim(), orderData.id || 0];

      // For purchase orders, also check customer_id
      if (orderData.order_type === 2 && orderData.customer_id) {
        queryText += ` AND customer_id = $3`;
        params.push(orderData.customer_id);
      }

      const refExists = await client.query(queryText, params);
      if (refExists.rows.length > 0) {
        throw new Error(
          `السند اليدوي ${orderData.reference_number} موجود مسبقا. يرجى التحقق من البيانات وإعادة المحاولة.`
        );
      }
    }

    for (const item of items) {
      if (item.batch_number && item.batch_number.trim() !== "") {
        const batchExists = await client.query(
          `SELECT order_items.id FROM order_items INNER JOIN orders on orders.id = order_items.order_id
           WHERE batch_number = $1 and order_id <> $2 AND orders.deleted = false LIMIT 1`,
          [item.batch_number.trim(), orderData.id]
        );

        if (batchExists.rows.length > 0) {
          throw new Error(
            `الرقم التشغيلي ${item.batch_number}   موجود مسبقا. يرجى التحقق من البيانات وإعادة المحاولة.`
          );
        }
      }
    }
    if(!orderData.discount_amount)orderData.discount_amount = 0
    if (orderData.id === 0) {
      
    }

    console.log("[v0] Creating order with data:", orderData);

    // Insert order
    let order;
    const baseDate = new Date(orderData.order_date || new Date());
    const now = new Date();

    // Replace time part with current time
    baseDate.setHours(
      now.getHours(),
      now.getMinutes(),
      now.getSeconds(),
      now.getMilliseconds()
    );

    const updatedDate = baseDate;

    orderData.order_date = updatedDate.toISOString();
    if (orderData.id && orderData.id > 0) {
      // UPDATE existing order
      const orderUpdateQuery = `
  UPDATE orders
  SET 
    order_number = $1,
    order_date = $2,
    customer_id = $3,
    customer_name = $4,
    customer_phone = $5,
    salesman_id = $6,
    currency_id = $7,
    exchange_rate = $8,
    discount_amount = $9,
    discount_type = $10,
    vat_amount = $11,
    vat_percent = $12,
    total_amount = $13,
    order_type = $14,
    order_status = $15,
    order_decision = $16,
    delivery_address = $17,
    reference_number = $18,
    delivery_date = $19,
    shipping_cost = $20,
    other_charges = $21,
    general_notes = $22,
    internal_notes = $23,
    delivery_notes = $24,
    received_by = $25,
    customer_order_no= $26,
    order_status2 = $27,
    branch_id = $28,
    updated_at = NOW()
  WHERE id = $29
  RETURNING *;
`;


      const orderValues = [
        orderData.order_number,
        orderData.order_date || new Date(),
        orderData.customer_id || null,
        orderData.customer_name || "",
        orderData.customer_phone || null,
        orderData.salesman_id || null,
        orderData.currency_id || null,
        orderData.exchange_rate || 1,
        orderData.discount_amount || 0,
        orderData.discount_type || null,
        orderData.vat_amount || 0,
        orderData.vat_percent || 0,
        orderData.total_amount || 0,
        orderData.order_type || 1,
        orderData.order_status || 1,
        orderData.order_decision || 0,
        orderData.delivery_address || "",
        orderData.reference_number || "",
        orderData.delivery_date || new Date(),
        orderData.shipping_cost || 0,
        orderData.other_charges || 0,
        orderData.general_notes || "",
        orderData.internal_notes || "",
        orderData.delivery_notes || "",
        orderData.received_by || "",
        orderData.customer_order_no || "",
        orderData.order_status2 || 1,
        orderData.branch_id ?? null,
        orderData.id, // WHERE id
      ];

      const result = await (await getTenantPool()).query(orderUpdateQuery, orderValues);
      order = result.rows[0];

    } else {
      // INSERT new order
      let exists = false;

      if (orderData.order_number && orderData.order_number.length >= 2) {
        // Check DB if this order_number already exists
        const res = await (await getTenantPool()).query(
          `SELECT id FROM orders WHERE order_number = $1 LIMIT 1`,
          [orderData.order_number]
        );
        exists = res.rows.length > 0;
      }

      // Generate new order number if missing or already exists — يحصل هذا لأي طلبية لا تُرسِل رقماً
      // جاهزاً من الواجهة (كالنافذة السريعة QuickSalesOrder التي لا تعرض دفتر سندات إطلاقاً)، أو
      // عند تعارض رقم موجود مسبقاً. دفتر السندات هنا يُحلّ من صلاحيات المستخدم الفعلية
      // (voucher_book_user_permissions_tbl، is_default=1) بدل الرجوع لحرف ثابت غير مرتبط بأي صلاحية.
      if (!orderData.order_number || orderData.order_number.length < 2 || exists) {
        const vchBook =
          (await resolveDefaultVoucherBookName(String(orderData.user_id || ""), orderData.order_type === 2 ? 2 : 1)) || "0";
        if (orderData.order_type === 1) orderData.order_number = await generateSalesOrderNumber(vchBook, Number((orderData as any).branch_id) || null);
        else orderData.order_number = await generatePurchaseOrderNumber(vchBook, Number((orderData as any).branch_id) || null);
      }
      const orderInsertQuery = `
        INSERT INTO orders (
          order_number,
          order_date,
          customer_id,
          customer_name,
          customer_phone,
          salesman_id,
          currency_id,
          exchange_rate,
          discount_amount,
          discount_type,
          vat_amount,
          vat_percent,
          total_amount,
          order_type,
          order_status,
          order_decision,
          delivery_address,
          reference_number,
          delivery_date,
          shipping_cost,
          other_charges,
          general_notes,
          internal_notes,
          delivery_notes,
          received_by,
          customer_order_no,
          user_id,
          printed,
          printed_count,
          order_status2,
          branch_id,
          deleted,
          created_at,
          updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
          $11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
          $21,$22,$23,$24,$25,$26,$27,$28,$29,$30,
          $31,$32,
          NOW(),NOW()
        )
        RETURNING *;
      `;


      const orderValues = [
        orderData.order_number,
        orderData.order_date || new Date(),
        orderData.customer_id || null,
        orderData.customer_name || "",
        orderData.customer_phone || null,
        orderData.salesman_id || null,
        orderData.currency_id || null,
        orderData.exchange_rate || 1,
        orderData.discount_amount || 0,
        orderData.discount_type || null,
        orderData.vat_amount || 0,
        orderData.vat_percent || 0,
        orderData.total_amount || 0,
        orderData.order_type || 1,
        orderData.order_status || 0,
        orderData.order_decision || 0,
        orderData.delivery_address || "",
        orderData.reference_number || "",
        orderData.delivery_date || new Date(),
        orderData.shipping_cost || 0,
        orderData.other_charges || 0,
        orderData.general_notes || "",
        orderData.internal_notes || "",
        orderData.delivery_notes || "",
        orderData.received_by || "",
        orderData.customer_order_no || "",
        orderData.user_id || null,
        "0",
        "0",
        orderData.order_status2 || 0,
        orderData.branch_id ?? null,
        false,
      ];


      const result = await (await getTenantPool()).query(orderInsertQuery, orderValues);
      order = result.rows[0];
    }


    console.log("[v0] Order created:", order);

    // نقل workflow_id الحالي لكل بند قبل حذفه، لمطابقته لاحقاً ببند الحفظ الجديد بنفس product_id —
    // order_items يُعاد إنشاؤه بالكامل (حذف ثم إدراج) بكل حفظ، فهذا النقل يمنع فقدان الربط بمخطط
    // سير عمل تتبع الطلبيات المُنشأ مسبقاً لهذا البند عند أي تعديل لاحق على الطلبية — وإلا كانت
    // مهام "لوحة تتبع الطلبيات" ستُعاد إنشاؤها من الصفر (مكرَّرة) عند كل حفظ.
    const priorWorkflowByProduct = new Map<number, number[]>();
    if (order.id && order.id > 0) {
      const priorItemsResult = await client.query(
        `SELECT product_id, workflow_id FROM order_items WHERE order_id = $1 AND workflow_id IS NOT NULL`,
        [order.id]
      );
      for (const row of priorItemsResult.rows) {
        if (row.product_id == null) continue;
        const list = priorWorkflowByProduct.get(row.product_id) || [];
        list.push(row.workflow_id);
        priorWorkflowByProduct.set(row.product_id, list);
      }

      // Delete existing items first
      await client.query(`DELETE FROM order_item_attributes_tbl WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = $1)`, [order.id]);
      await client.query(`DELETE FROM order_items WHERE order_id = $1`, [order.id]);
      await client.query(`DELETE FROM stock_batch WHERE order_id = $1`, [order.id]);
    }
    // Insert order items
    const insertedItems: Array<{ dbId: number; item: Partial<OrderItem>; workflowId: number | null }> = [];
    for (const item of items) {
      if (!item.product_name || (!item.quantity && !item.delivered_quantity)) continue;

      // حالة طلبية المبيعات تتحكم بحالة أصنافها: غير جاهز/جاهز يطبّقان على جميع
      // السطور، أما إغلاق الطلبية فيلغي السطور غير المرسلة فقط ويحافظ على 3 و4.
      if (Number(orderData.order_type) === 1) {
        const orderStatus = Number(orderData.order_status)
        if (orderStatus === 1 || orderStatus === 2) item.item_status = orderStatus
        else if (orderStatus === 6 && ![4].includes(Number(item.item_status))) item.item_status = 6
      }

      let carriedWorkflowId: number | null = null;
      if (item.product_id != null) {
        const list = priorWorkflowByProduct.get(item.product_id);
        if (list && list.length > 0) carriedWorkflowId = list.shift()!;
      }

      const itemInsertQuery = `
        INSERT INTO order_items (
          order_id, product_id, product_name, quantity, bonus, price, discount,
          barcode, unit_id, store_id, delivered_quantity,
          expiry_date, batch_number, item_status, workflow_id, specifications, created_at, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,NOW(),NOW()
        )
        RETURNING id
      `;

      const itemValues = [
        order.id,
        item.product_id || null,
        item.product_name,
        item.quantity || 0,
        item.bonus || 0,
        item.price || 0,
        item.discount || 0,
        item.barcode || null,
        item.unit_id || null,
        item.store_id || null,
        item.delivered_quantity || 0,
        item.expiry_date || null,
        item.batch_number || null,
        item.item_status || 0,
        carriedWorkflowId,
        JSON.stringify(item.specifications || {}),
      ];

      const insertResult = await client.query(itemInsertQuery, itemValues);
      insertedItems.push({ dbId: insertResult.rows[0].id, item, workflowId: carriedWorkflowId });
      const selected = (item as any).selected_attributes && typeof (item as any).selected_attributes === "object" ? Object.values((item as any).selected_attributes).map(String) : []
      for (const value of selected) {
        await client.query(`INSERT INTO order_item_attributes_tbl (order_item_id, product_attribute_value_id)
          SELECT $1, pav.id FROM product_atrributes_values_tbl pav JOIN attribute_values_tbl av ON av.id = pav.value_id
          WHERE pav.product_id = $2 AND av.name = $3 ON CONFLICT DO NOTHING`, [insertResult.rows[0].id, item.product_id, value])
      }
      const selectedValueIds = (item as any).specifications?.product && typeof (item as any).specifications.product === "object" ? Object.values((item as any).specifications.product).map(Number).filter(Number.isInteger) : []
      for (const valueId of selectedValueIds) await client.query(`INSERT INTO order_item_attributes_tbl (order_item_id, product_attribute_value_id) SELECT $1,id FROM product_atrributes_values_tbl WHERE product_id=$2 AND value_id=$3 ON CONFLICT DO NOTHING`, [insertResult.rows[0].id, item.product_id, valueId])
    }

    if (orderData.order_type === 2) {
      for (const item of items) {
        if (!item.batch_number || item.batch_number.trim() === "") continue;

        const qty = Number(item.quantity || 0);
        const bonus = Number(item.bonus || 0);
        const total = qty + bonus;

        if (total <= 0) continue;

        // Insert into stock_batch
        const insertBatchQuery = `
      INSERT INTO stock_batch (
        product_id,
        order_id,
        batch_number,
        status_id,
        quantity
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id
    `;
        const batchResult = await client.query(insertBatchQuery, [
          item.product_id,
          order.id,
          item.batch_number,
          1, // default status
          item.quantity
        ]);

        const batchId = batchResult.rows[0].id;

        // Insert into stock_batch_log
        const insertLogQuery = `
      INSERT INTO stock_batch_log (
        product_id,
        stock_batch_id,
        user_id,
        status
      )
      VALUES ($1, $2, $3, $4)
    `;
        await client.query(insertLogQuery, [
          item.product_id,
          batchId,
          orderData.user_id || null, // use the current user, fallback to 'system'
          1                               // same status as stock_batch
        ]);
      }
    }

    const statusId = order.id && order.id > 0 ? 2 : 1;

    const insertVoucherLogQuery = `
      INSERT INTO vouchers_log (
        voucher_id,
        voucher_type,
        user_id,
        status_id
      )
      VALUES ($1, $2, $3, $4)
    `;

    await client.query(insertVoucherLogQuery, [
      order.id,
      orderData.order_type,          // تأكد أنها موجودة
      orderData.user_id || null,   // أو 'system'
      statusId
    ]);


    await client.query("COMMIT");
    console.log("[v0] Order and items inserted successfully");

    // فتح مراحل "لوحة تتبع الطلبيات" (task-orders) لكل صنف لم يُنقَل له سير عمل بالفعل من قبل
    // (workflowId === null أعلاه) — سواء عند إنشاء طلبية جديدة أو عند إضافة بنود جديدة لطلبية
    // موجودة أثناء تعديلها؛ بنود لها workflow_id منقول لا تُعاد معالجتها إطلاقاً (كانت isNewOrder
    // وحدها تمنع إعادة الإنشاء المكرَّر بالتعديل، لكنها كانت تمنع أيضاً فتح تتبع لبنود جديدة أُضيفت
    // ضمن تعديل لاحق). أثر جانبي أفضل جهد (best-effort) بعد نجاح commit الطلبية نفسها ولا يُسقطها
    // عند فشله (نفس نمط safeNotify في task-orders.ts). Number(order_type) لأن orderData قد يصل
    // أحياناً بقيم نصية من الواجهة رغم أن النوع المصرَّح Partial<SalesOrder>.
    // taskTracking: يُرفَق على الطلبة المُعادة فقط (لا عمود بقاعدة البيانات) ليتمكن الطرف الطالب
    // (API route ثم الواجهة، كـQuickSalesOrder) من إعلام المستخدم إن تعذّر فتح خطوات سير العمل —
    // كانت هذه الأخطاء تُسجَّل بـconsole.error على الخادم فقط (best-effort) دون أي إشارة للمستخدم،
    // فيبدو الأمر وكأن "الطلبية من الشاشة السريعة لا تفتح خطوات سير عمل" رغم أن الكود نفسه يعمل من
    // كلا المسارين (الشاشة السريعة والشاشة الكاملة تستدعيان createOrder نفسها) — الفرق الفعلي غالباً
    // عدم وجود سير عمل مطابق (عام/فرع/صنف) وليس فرقاً بالكود.
    let taskTracking: { attempted: number; opened: number; error: string | null } | null = null;
    if (Number(orderData.order_type) === 1) {
      const trackedItems = insertedItems.filter(
        (entry) => entry.workflowId == null && entry.item.product_name && (entry.item.quantity || entry.item.delivered_quantity)
      );
      if (trackedItems.length > 0) {
        taskTracking = { attempted: trackedItems.length, opened: 0, error: null };
        try {
          const taskCustomerOrder = await createTaskCustomerOrder({
            customerId: orderData.customer_id || null,
            createdBy: String(orderData.user_id || ""),
            sourceOrderId: order.id,
          });
          for (const entry of trackedItems) {
            try {
              const taskItem = await createTaskOrderItem({
                customerOrderId: taskCustomerOrder.id,
                title: entry.item.product_name!,
                productId: entry.item.product_id || null,
                qty: entry.item.quantity || null,
                createdBy: String(orderData.user_id || ""),
                branchId: orderData.branch_id ?? null,
                // سمات الصنف لشروط انتقالات سير العمل (خصائصه المختارة، مجموعته، كميته)
                attributes: await buildTaskItemAttributes({
                  orderItemId: entry.dbId,
                  productId: entry.item.product_id || null,
                  qty: entry.item.quantity || null,
                }),
              });
              if (taskItem?.workflow_id) {
                await (await getTenantPool()).query(`UPDATE order_items SET workflow_id = $1 WHERE id = $2`, [taskItem.workflow_id, entry.dbId]);
                taskTracking.opened++;
              }
            } catch (itemError: any) {
              console.error("[v0] Failed to open tracking steps for order item (non-blocking):", entry.item.product_name, itemError);
              taskTracking.error = itemError?.message || "تعذّر فتح سير العمل لأحد الأصناف";
            }
          }
          if (taskTracking.opened === 0 && !taskCustomerOrder.reused) {
            await discardEmptyCustomerOrder(taskCustomerOrder.id);
          }
        } catch (taskError: any) {
          console.error("[v0] Failed to open task-order tracking for sales order (non-blocking):", taskError);
          taskTracking.error = taskError?.message || "تعذّر فتح سير العمل لهذه الطلبية";
        }
      }
    }

    return { ...order, _taskTracking: taskTracking };
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("[v0] Error creating order:", error);
    throw error;
  } finally {
    client.release();
  }
}
export async function createPurchaseOrder(orderData: Partial<PurchaseOrder>, items: LegacyOrderItem[]) {
  try {
    await sql`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS branch_id INTEGER`
    // Generate order number if not provided
    if (!orderData.order_number) {
      const lastOrder = await sql`
        SELECT order_number FROM purchase_orders 
        WHERE order_number LIKE 'PO-%' 
        ORDER BY created_at DESC 
        LIMIT 1
      `

      let nextNumber = 1
      if (lastOrder.length > 0) {
        const lastNumber = Number.parseInt(lastOrder[0].order_number.split("-")[1])
        nextNumber = lastNumber + 1
      }

      orderData.order_number = `PO-${nextNumber.toString().padStart(6, "0")}`
    }

    // Create the purchase order
    const orderResult = await sql`
      INSERT INTO purchase_orders (
        order_number, order_date, supplier_id, supplier_name, salesman,
        total_amount, currency_code, currency_name, exchange_rate,
        workflow_status, expected_delivery_date, manual_document, notes, branch_id
      ) VALUES (
        ${orderData.order_number}, ${orderData.order_date}, ${orderData.supplier_id},
        ${orderData.supplier_name}, ${orderData.salesman}, ${orderData.total_amount},
        ${orderData.currency_code}, ${orderData.currency_name}, ${orderData.exchange_rate},
        ${orderData.workflow_status || "pending"}, ${orderData.expected_delivery_date || null},
        ${orderData.manual_document || null}, ${orderData.notes || null}, ${orderData.branch_id ?? null}
      )
      RETURNING *
    `

    const order = orderResult[0]

    // Create order items
    for (const item of items) {
      if (item.product_id && item.quantity && item.unit_price) {
        await sql`
          INSERT INTO purchase_order_items (
            purchase_order_id, product_id, product_name, product_code,
            quantity, unit_price, total_price, notes
          ) VALUES (
            ${order.id}, ${item.product_id}, ${item.product_name}, ${item.product_code},
            ${item.quantity}, ${item.unit_price}, ${item.total_price}, ${item.notes || null}
          )
        `
      }
    }

    return order
  } catch (error) {
    console.error("Error creating purchase order:", error)
    throw error
  }
}

export async function updateOrderStatus(
  orderId: number,
  orderType: "sales" | "purchase",
  status: string,
  userId: string
) {
  try {
    const table = orderType === "sales" ? "sales_orders" : "purchase_orders"
    const statusField = orderType === "sales" ? "order_status" : "workflow_status"

    const result = await sql`
      UPDATE ${sql.unsafe(table)}
      SET ${sql.unsafe(statusField)} = ${status}, updated_at = NOW()
      WHERE id = ${orderId}
      RETURNING *
    `

    // Log the status change
    await sql`
      INSERT INTO workflow_history (
        order_id, order_type, order_number, previous_status, new_status,
        changed_by, change_reason, organization_id
      ) VALUES (
        ${orderId}, ${orderType}, 
        (SELECT order_number FROM ${sql.unsafe(table)} WHERE id = ${orderId}),
        (SELECT ${sql.unsafe(statusField)} FROM ${sql.unsafe(table)} WHERE id = ${orderId}),
        ${status}, ${userId}, 'Status updated via system', 1
      )
    `

    return result[0]
  } catch (error) {
    console.error("Error updating order status:", error)
    throw error
  }
}

export async function getOrderStatistics(organizationId = 1) {
  try {
    const salesStats = await sql`
      SELECT 
        COUNT(*) as total_orders,
        COUNT(*) FILTER (WHERE order_status = 'pending') as pending_orders,
        COUNT(*) FILTER (WHERE order_status = 'completed') as completed_orders,
        COUNT(*) FILTER (WHERE order_status = 'cancelled') as cancelled_orders,
        COALESCE(SUM(total_amount), 0) as total_value,
        COALESCE(SUM(total_amount) FILTER (WHERE order_status = 'completed'), 0) as completed_value
      FROM sales_orders
      WHERE created_at >= CURRENT_DATE - INTERVAL '30 days'
    `

    const purchaseStats = await sql`
      SELECT 
        COUNT(*) as total_orders,
        COUNT(*) FILTER (WHERE workflow_status = 'pending') as pending_orders,
        COUNT(*) FILTER (WHERE workflow_status = 'completed') as completed_orders,
        COUNT(*) FILTER (WHERE workflow_status = 'cancelled') as cancelled_orders,
        COALESCE(SUM(total_amount), 0) as total_value,
        COALESCE(SUM(total_amount) FILTER (WHERE workflow_status = 'completed'), 0) as completed_value
      FROM purchase_orders
      WHERE created_at >= CURRENT_DATE - INTERVAL '30 days'
    `

    return {
      sales: salesStats[0],
      purchase: purchaseStats[0],
    }
  } catch (error) {
    console.error("Error fetching order statistics:", error)
    throw error
  }
}

export async function getCustomers() {
  try {
    console.log("[v0] Fetching customers from database...")

    const result = await sql`
      SELECT a.id,
             a.id AS account_id,
             a.code AS customer_code,
             COALESCE(a.name, '') AS customer_name,
             a.name,
             a.code,
             NULL::text AS email,
             NULL::text AS mobile1,
             a.status
      FROM account_tbl a
      WHERE a.type IN (2, 3, 5)
        AND COALESCE(a.status::text, '1') IN ('1', '2', 'active', 'ACTIVE', 'نشط')
      ORDER BY COALESCE(a.name, '')
    `

    console.log("[v0] Customers fetched:", result.length, "records")
    console.log("[v0] Sample customer data:", result[0])

    return result
  } catch (error) {
    console.error("[v0] Error fetching customers:", error)
    throw error
  }
}

export async function getSuppliers() {
  try {
    console.log("[v0] Fetching suppliers from database...")

    const result = await sql`
      SELECT id, supplier_code, supplier_name, email, mobile1, status
      FROM suppliers
      WHERE status = 'active'
      ORDER BY supplier_name
    `

    console.log("[v0] Suppliers fetched:", result.length, "records")
    console.log("[v0] Sample supplier data:", result[0])

    return result
  } catch (error) {
    console.error("[v0] Error fetching suppliers:", error)
    throw error
  }
}

export async function updateSalesOrder(orderId: number, orderData: LegacySalesOrderUpdate, items: LegacyOrderItem[]) {
  try {
    console.log("[v0] Updating sales order:", orderId, orderData)

    // Update the sales order
    const orderResult = await sql`
      UPDATE sales_orders SET
        order_number = ${orderData.order_number},
        order_date = ${orderData.order_date},
        customer_id = ${orderData.customer_id},
        customer_name = ${orderData.customer_name},
        salesman = ${orderData.salesman || ""},
        total_amount = ${orderData.total_amount || 0},
        currency_code = ${orderData.currency_code || "SAR"},
        currency_name = ${orderData.currency_name || "ريال سعودي"},
        exchange_rate = ${orderData.exchange_rate || 1.0},
        order_status = ${orderData.order_status || "pending"},
        financial_status = ${orderData.financial_status || "unpaid"},
        delivery_datetime = ${orderData.delivery_datetime || null},
        manual_document = ${orderData.manual_document || null},
        notes = ${orderData.notes || null},
        invoice_number = ${orderData.invoice_number || null},
        barcode = ${orderData.barcode || null},
        attachments = ${orderData.attachments || null},
        workflow_sequence_id = ${orderData.workflow_sequence_id || null},
        updated_at = NOW()
      WHERE id = ${orderId}
      RETURNING *
    `

    const order = orderResult[0]
    console.log("[v0] Sales order updated:", order)

    // Delete existing items
    await sql`DELETE FROM sales_order_items WHERE sales_order_id = ${orderId}`

    // Insert new items
    for (const item of items) {
      if (item.product_name && item.quantity && item.unit_price) {
        console.log("[v0] Creating order item:", item)

        await sql`
          INSERT INTO sales_order_items (
            sales_order_id, product_id, product_name, product_code,
            quantity, unit_price, discount_percentage, total_price, 
            notes, barcode, unit, warehouse, bonus_quantity, 
            delivered_quantity, expiry_date, batch_number, item_status
          ) VALUES (
            ${orderId}, 
            ${item.product_id || null}, 
            ${item.product_name}, 
            ${item.product_code || ""},
            ${item.quantity}, 
            ${item.unit_price}, 
            ${item.discount_percentage || 0},
            ${item.total_price || item.quantity * item.unit_price}, 
            ${item.notes || null},
            ${item.barcode || null},
            ${item.unit || "حبة"},
            ${item.warehouse || "المستودع الرئيسي"},
            ${item.bonus_quantity || 0},
            ${item.delivered_quantity || 0},
            ${item.expiry_date || null},
            ${item.batch_number || null},
            ${item.item_status || "pending"}
          )
        `
      }
    }

    console.log("[v0] Sales order update completed successfully")
    return order
  } catch (error) {
    console.error("Error updating sales order:", error)
    throw error
  }
}

export async function deleteSalesOrder(
  orderId: number,
  voucherType: number,
  userId: string | null
) {
  const client = await (await getTenantPool()).connect(); // افترض أنك عندك pool
  try {
    await client.query('BEGIN'); // بدء المعاملة

    // Lock the order while checking it. This prevents another user from
    // invoicing/changing it between validation and deletion.
    const currentOrder = await client.query(
      `SELECT order_status FROM orders WHERE id = $1 AND COALESCE(deleted, false) = false FOR UPDATE`,
      [orderId]
    );
    if (currentOrder.rows.length === 0) {
      throw new Error("الطلبية غير موجودة");
    }
    if (![1, 2].includes(Number(currentOrder.rows[0].order_status))) {
      throw new Error("لا يمكن حذف الطلبية، تم إصدار فاتورة/فواتير من الطلبية");
    }

    const issuedInvoices = await client.query(
      `SELECT 1
       FROM voucher_items_tbl vi
       JOIN voucher_header_tbl vh ON vh.id = vi.voucher_id
       JOIN order_items oi ON oi.id = vi.order_item_id
       WHERE oi.order_id = $1
         AND vh.vch_type = 12
         AND COALESCE(vh.status, 1) <> 3
       LIMIT 1`,
      [orderId]
    );
    if (issuedInvoices.rows.length > 0) {
      throw new Error("لا يمكن حذف الطلبية، تم إصدار فاتورة/فواتير من الطلبية");
    }

    // امنع حذف السند إن كان أي بند فيه مرتبطاً بمخطط سير عمل تتبع طلبيات فعلي (workflow_id يُضبط
    // تلقائياً عند حفظ طلبية بيع جديدة) — حذف السند دون هذا التحقق يترك مهام/مراحل "لوحة تتبع
    // الطلبيات" يتيمة بلا طلبية بيع أصلية تتبعها.
    const linkedItems = await client.query(
      `SELECT oi.product_name, w.name AS workflow_name
       FROM order_items oi
       JOIN task_workflows w ON w.id = oi.workflow_id
       WHERE oi.order_id = $1 AND oi.workflow_id IS NOT NULL
       LIMIT 1`,
      [orderId]
    );
    if (linkedItems.rows.length > 0) {
      const row = linkedItems.rows[0];
      throw new Error(`الصنف - ${row.product_name} مرتبط بمخطط سير عمل - ${row.workflow_name} لا يمكن حذف السند`);
    }

    // 1️⃣ تحديث الطلب ليصبح محذوف (soft delete)
    await client.query(
      `UPDATE orders
       SET deleted = true
       WHERE id = $1`,
      [orderId]
    );

    // 2️⃣ إدراج سجل الحذف في vouchers_log
    const insertVoucherLogQuery = `
      INSERT INTO vouchers_log (
        voucher_id,
        voucher_type,
        user_id,
        status_id
      )
      VALUES ($1, $2, $3, $4)
    `;
    await client.query(insertVoucherLogQuery, [
      orderId,       // voucher_id
      voucherType,   // order_type / voucher_type
      userId,        // المستخدم
      2              // status_id = حذف
    ]);

    await client.query('COMMIT'); // إنهاء المعاملة بنجاح
    return { success: true };
  } catch (error) {
    await client.query('ROLLBACK'); // تراجع إذا حصل خطأ
    console.error("Error deleting sales order:", error);
    throw error;
  } finally {
    client.release(); // تحرير الاتصال من pool
  }
}


export async function updatePrintSalesOrder(
  orderId: number,
  voucherType: number,
  userId: string | null
) {
  const client = await (await getTenantPool()).connect(); // افترض أنك عندك pool
  try {
    await client.query('BEGIN'); // بدء المعاملة

    // 1️⃣ تحديث الطلب ليصبح محذوف (soft delete)
    await client.query(
      `UPDATE orders
        SET 
            printed = 1,
            printed_count = COALESCE(printed_count, 0) + 1
        WHERE id = $1;`,
      [orderId]
    );

    // 2️⃣ إدراج سجل الحذف في vouchers_log
    const insertVoucherLogQuery = `
      INSERT INTO vouchers_log (
        voucher_id,
        voucher_type,
        user_id,
        status_id
      )
      VALUES ($1, $2, $3, $4)
    `;
    await client.query(insertVoucherLogQuery, [
      orderId,       // voucher_id
      voucherType,   // order_type / voucher_type
      userId,        // المستخدم
      3              // status_id = طباعة '
    ]);

    await client.query('COMMIT'); // إنهاء المعاملة بنجاح
    return { success: true };
  } catch (error) {
    await client.query('ROLLBACK'); // تراجع إذا حصل خطأ
    console.error("Error deleting sales order:", error);
    throw error;
  } finally {
    client.release(); // تحرير الاتصال من pool
  }
}

export async function UpdateOrderStatus(
  orderId: number,
  statusOrDecision: number,
  voucherType: number,
  userId: string | null,
  received_by: string | null
) {
  const client = await (await getTenantPool()).connect(); // افترض أنك عندك pool
  try {
    await client.query('BEGIN'); // بدء المعاملة

    // 1️⃣ تحديث الطلب ليصبح محذوف (soft delete)
    if (statusOrDecision === 1)
      await client.query(
        `UPDATE orders
        SET 
            order_status = 2
        WHERE id = $1;`,
        [orderId]
      );
    else
      await client.query(
        `UPDATE orders
        SET 
            order_status2 = 2,
            received_by = $2
            
        WHERE id = $1;`,
        [orderId, received_by]
      );

    // 2️⃣ إدراج سجل الحذف في vouchers_log
    const insertVoucherLogQuery = `
      INSERT INTO vouchers_log (
        voucher_id,
        voucher_type,
        user_id,
        status_id
      )
      VALUES ($1, $2, $3, $4)
    `;
    await client.query(insertVoucherLogQuery, [
      orderId,       // voucher_id
      voucherType,   // order_type / voucher_type
      userId,        // المستخدم
      2              // status_id = طباعة '
    ]);

    await client.query('COMMIT'); // إنهاء المعاملة بنجاح
    return { success: true };
  } catch (error) {
    await client.query('ROLLBACK'); // تراجع إذا حصل خطأ
    console.error("Error deleting sales order:", error);
    throw error;
  } finally {
    client.release(); // تحرير الاتصال من pool
  }
}

// اعتماد نهائي لطلبية "تتبع أوامر العمل" بعد اكتمال كل خطواتها — يُحدِّث الطلب الفعلي المرتبط بها
// (orders.order_status2 = 2 / جاهز) عبر UpdateOrderStatus الموجودة أعلاه، ثم يُعلِّم طلبية التتبع
// نفسها كمُعتمَدة (lib/task-orders.ts markCustomerOrderApproved) لتخرج من قائمة "قابلة للاعتماد".
// يبقى هنا (لا في lib/task-orders.ts) لتفادي استيراد دائري: task-orders.ts لا يستورد من هذا الملف.
export async function approveTaskCustomerOrder(customerOrderId: number, userId: string, receivedBy: string | null) {
  // التحقق الكامل (موجودة/غير معتمدة/غير ملغاة/كل الأصناف مكتملة) قبل لمس الطلب الفعلي.
  const order = await assertCustomerOrderApprovable(customerOrderId);
  if (!order.source_order_id) throw new Error("لا يوجد طلب فعلي مرتبط بهذه الطلبية");
  await UpdateOrderStatus(order.source_order_id, 0, 1, userId, receivedBy);
  return markCustomerOrderApproved(customerOrderId, userId);
}

// إغلاق إجباري لكامل الطلبية من زر "إغلاق إجباري" بلوحة تتبع أوامر العمل (task-board.tsx) — يُلغي
// أولاً كل مهام/أصناف/طلبية task-orders (forceCloseCustomerOrder، مدير النظام فقط)، ثم يُحدِّث الطلب
// الفعلي المرتبط بها (orders.order_status2 = 6 / مغلق) إن وُجد. order_status2 = 6 قيمة جديدة أُضيفت
// خصيصاً لهذا الإجراء — انظر التحديث المقابل بقوائم order_status2 المنسدلة بـ
// unified-sales-order.tsx وunified-sale-invoices.tsx (1=غير جاهز، 2=جاهز، 3=مرسلة جزئياً،
// 4=مرسلة كلياً، 5=ملغي، 6=مغلق).
export async function forceCloseOrderFromTaskInstance(instanceId: number, adminUserId: string, note?: string) {
  const { customerOrderId } = await forceCloseCustomerOrder(instanceId, adminUserId, note);
  const order = await getTaskCustomerOrderById(customerOrderId);
  if (order?.source_order_id) {
    await (await getTenantPool()).query(`UPDATE orders SET order_status2 = 6, updated_at = NOW() WHERE id = $1`, [order.source_order_id]);
  }
  return { customerOrderId, sourceOrderId: order?.source_order_id ?? null };
}
