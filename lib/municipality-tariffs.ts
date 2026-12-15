import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { ensureMunicipalityTables, MunicipalityError } from "@/lib/municipalities"
import { calculateCharge, num, type TariffVersion } from "@/lib/municipality-calc"

export * from "@/lib/municipality-calc"

// تعرفة الخدمات البلدية (المرحلة B — ~/.claude/plans/municipalities.md).
// تعرفة = جدول أسعار لخدمة (ولفئة اختيارياً) بإصدارات مؤرّخة: كل إصدار يسري من تاريخه ولا يُكتب فوق السابق
// (الشامل: 5 شرائح تُعدَّل في مكانها فتضيع أسعار الفواتير القديمة). الإصدار = شرائح غير محدودة + رسوم ثابتة + حد أدنى
// + مبلغ ثابت للخدمات بلا عداد + رسوم إضافية (ثابتة / لكل وحدة / نسبة) كخدمات القراءة الأربع في الشامل.

export async function ensureTariffTables() {
  await ensureMunicipalityTables()
  return runSchemaOnce("lib/municipality-tariffs.ts#ensureTariffTables", async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS mun_tariffs (
        id SERIAL PRIMARY KEY,
        service_id INTEGER NOT NULL REFERENCES mun_services(id),
        category_id INTEGER REFERENCES mun_categories(id),
        name VARCHAR(120) NOT NULL,
        notes TEXT,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `
    // تعرفة فعّالة واحدة لكل خدمة+فئة (الفئة الفارغة = التعرفة العامة للخدمة)
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS mun_tariffs_service_category_uq ON mun_tariffs (service_id, COALESCE(category_id, 0)) WHERE is_active`
    await sql`
      CREATE TABLE IF NOT EXISTS mun_tariff_versions (
        id SERIAL PRIMARY KEY,
        tariff_id INTEGER NOT NULL REFERENCES mun_tariffs(id) ON DELETE CASCADE,
        effective_from DATE NOT NULL,
        tier_mode VARCHAR(8) NOT NULL DEFAULT 'block',
        fixed_charge NUMERIC(14,3) NOT NULL DEFAULT 0,
        min_charge NUMERIC(14,3) NOT NULL DEFAULT 0,
        flat_amount NUMERIC(14,3) NOT NULL DEFAULT 0,
        notes TEXT,
        insert_user TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        UNIQUE (tariff_id, effective_from)
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_tariff_tiers (
        id SERIAL PRIMARY KEY,
        version_id INTEGER NOT NULL REFERENCES mun_tariff_versions(id) ON DELETE CASCADE,
        from_qty NUMERIC(14,3) NOT NULL,
        to_qty NUMERIC(14,3),
        price NUMERIC(14,4) NOT NULL
      )
    `
    await sql`
      CREATE TABLE IF NOT EXISTS mun_tariff_charges (
        id SERIAL PRIMARY KEY,
        version_id INTEGER NOT NULL REFERENCES mun_tariff_versions(id) ON DELETE CASCADE,
        name VARCHAR(100) NOT NULL,
        kind VARCHAR(10) NOT NULL DEFAULT 'fixed',
        amount NUMERIC(14,4) NOT NULL DEFAULT 0
      )
    `
    // تعرفة خاصة لاشتراك بعينه (تتقدم على تعرفة الفئة والتعرفة العامة)
    await sql`ALTER TABLE mun_subscriptions ADD COLUMN IF NOT EXISTS tariff_id INTEGER`
  })
}

const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)

function validateVersion(version: TariffVersion, metered: boolean) {
  if (!isoDate(version.effective_from)) throw new MunicipalityError("أدخل تاريخ سريان الإصدار")
  if (!["block", "slab"].includes(version.tier_mode)) throw new MunicipalityError("اختر طريقة احتساب الشرائح")
  for (const key of ["fixed_charge", "min_charge", "flat_amount"] as const) {
    if (num(version[key]) < 0) throw new MunicipalityError("المبالغ لا يمكن أن تكون سالبة")
  }
  if (metered) {
    const tiers = [...(version.tiers || [])].sort((a, b) => num(a.from_qty) - num(b.from_qty))
    if (!tiers.length) throw new MunicipalityError("أدخل شريحة واحدة على الأقل")
    if (num(tiers[0].from_qty) !== 0) throw new MunicipalityError("الشريحة الأولى يجب أن تبدأ من صفر")
    tiers.forEach((tier, index) => {
      if (num(tier.price) < 0) throw new MunicipalityError("سعر الشريحة لا يمكن أن يكون سالباً")
      const next = tiers[index + 1]
      if (next) {
        if (tier.to_qty == null) throw new MunicipalityError("الشريحة المفتوحة (بلا نهاية) يجب أن تكون الأخيرة")
        if (num(tier.to_qty) !== num(next.from_qty)) throw new MunicipalityError(`الشرائح غير متصلة: نهاية شريحة (${num(tier.to_qty)}) ≠ بداية التالية (${num(next.from_qty)})`)
      }
      if (tier.to_qty != null && num(tier.to_qty) <= num(tier.from_qty)) throw new MunicipalityError("نهاية الشريحة يجب أن تكون أكبر من بدايتها")
    })
  } else if (!num(version.flat_amount) && !num(version.fixed_charge) && !(version.charges || []).length) {
    throw new MunicipalityError("أدخل مبلغ الخدمة")
  }
  for (const charge of version.charges || []) {
    if (!String(charge.name || "").trim()) throw new MunicipalityError("أدخل اسم الرسم الإضافي")
    if (!["fixed", "per_unit", "percent"].includes(charge.kind)) throw new MunicipalityError("نوع الرسم الإضافي غير معروف")
    if (num(charge.amount) < 0) throw new MunicipalityError("قيمة الرسم الإضافي لا يمكن أن تكون سالبة")
  }
}

export async function listTariffs() {
  await ensureTariffTables()
  return sql`
    SELECT t.*, s.name AS service_name, s.kind AS service_kind, s.unit, c.name AS category_name,
      (SELECT COUNT(*) FROM mun_tariff_versions v WHERE v.tariff_id = t.id)::int AS versions_count,
      (SELECT MAX(v.effective_from) FROM mun_tariff_versions v WHERE v.tariff_id = t.id AND v.effective_from <= CURRENT_DATE) AS current_from,
      (SELECT MIN(v.effective_from) FROM mun_tariff_versions v WHERE v.tariff_id = t.id AND v.effective_from > CURRENT_DATE) AS next_from,
      (SELECT COUNT(*) FROM mun_subscriptions sub WHERE sub.tariff_id = t.id)::int AS pinned_subscriptions
    FROM mun_tariffs t JOIN mun_services s ON s.id = t.service_id LEFT JOIN mun_categories c ON c.id = t.category_id
    ORDER BY s.sort_order, t.is_active DESC, c.name NULLS FIRST, t.name
  `
}

async function loadVersions(tariffId: number): Promise<TariffVersion[]> {
  const versions = await sql`SELECT * FROM mun_tariff_versions WHERE tariff_id = ${tariffId} ORDER BY effective_from DESC`
  const ids = (versions as any[]).map((row) => Number(row.id))
  const tiers = ids.length ? await sql`SELECT * FROM mun_tariff_tiers WHERE version_id = ANY(${ids}::int[]) ORDER BY from_qty` : []
  const charges = ids.length ? await sql`SELECT * FROM mun_tariff_charges WHERE version_id = ANY(${ids}::int[]) ORDER BY id` : []
  return (versions as any[]).map((row) => ({
    id: Number(row.id), tariff_id: Number(row.tariff_id), effective_from: String(row.effective_from instanceof Date ? isoOf(row.effective_from) : row.effective_from).slice(0, 10),
    tier_mode: row.tier_mode, fixed_charge: num(row.fixed_charge), min_charge: num(row.min_charge), flat_amount: num(row.flat_amount), notes: row.notes,
    tiers: (tiers as any[]).filter((tier) => Number(tier.version_id) === Number(row.id)).map((tier) => ({ from_qty: num(tier.from_qty), to_qty: tier.to_qty == null ? null : num(tier.to_qty), price: num(tier.price) })),
    charges: (charges as any[]).filter((charge) => Number(charge.version_id) === Number(row.id)).map((charge) => ({ name: charge.name, kind: charge.kind, amount: num(charge.amount) })),
  }))
}
const isoOf = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

export async function loadTariff(id: number) {
  await ensureTariffTables()
  const tariff = (await sql`
    SELECT t.*, s.name AS service_name, s.kind AS service_kind, s.unit, s.billing_months, c.name AS category_name
    FROM mun_tariffs t JOIN mun_services s ON s.id = t.service_id LEFT JOIN mun_categories c ON c.id = t.category_id WHERE t.id = ${id}
  `)[0] as any
  if (!tariff) return null
  return { ...tariff, versions: await loadVersions(id) }
}

export async function saveTariff(input: any, userId: string) {
  await ensureTariffTables()
  const id = Number(input.id) || null
  const name = String(input.name || "").trim().slice(0, 120)
  const serviceId = Number(input.service_id) || null
  const categoryId = Number(input.category_id) || null
  if (!name) throw new MunicipalityError("أدخل اسم التعرفة")
  if (!serviceId) throw new MunicipalityError("اختر الخدمة")
  const service = (await sql`SELECT kind FROM mun_services WHERE id = ${serviceId}`)[0] as any
  if (!service) throw new MunicipalityError("الخدمة غير موجودة")
  const isActive = input.is_active !== false
  if (isActive) {
    const clash = (await sql`
      SELECT name FROM mun_tariffs WHERE is_active AND service_id = ${serviceId} AND COALESCE(category_id, 0) = ${categoryId || 0} AND id <> ${id || 0} LIMIT 1
    `)[0] as any
    if (clash) throw new MunicipalityError(`يوجد تعرفة فعّالة لنفس الخدمة والفئة: «${clash.name}» — أضف إصداراً جديداً لها بدل تعرفة جديدة`)
  }
  const version: TariffVersion | null = input.version ? {
    effective_from: String(input.version.effective_from || ""), tier_mode: input.version.tier_mode === "slab" ? "slab" : "block",
    fixed_charge: num(input.version.fixed_charge), min_charge: num(input.version.min_charge), flat_amount: num(input.version.flat_amount),
    notes: String(input.version.notes || "").trim() || null,
    tiers: (input.version.tiers || []).map((tier: any) => ({ from_qty: num(tier.from_qty), to_qty: tier.to_qty === "" || tier.to_qty == null ? null : num(tier.to_qty), price: num(tier.price) })),
    charges: (input.version.charges || []).filter((charge: any) => String(charge.name || "").trim() || num(charge.amount))
      .map((charge: any) => ({ name: String(charge.name || "").trim().slice(0, 100), kind: charge.kind, amount: num(charge.amount) })),
  } : null
  if (version) validateVersion(version, service.kind === "metered")
  return withTenantTransaction(async () => {
    let tariffId = id
    if (tariffId) {
      const current = (await sql`SELECT service_id FROM mun_tariffs WHERE id = ${tariffId} FOR UPDATE`)[0] as any
      if (!current) throw new MunicipalityError("التعرفة غير موجودة")
      if (Number(current.service_id) !== serviceId) {
        const hasVersions = (await sql`SELECT 1 FROM mun_tariff_versions WHERE tariff_id = ${tariffId} LIMIT 1`)[0]
        if (hasVersions) throw new MunicipalityError("لا يمكن تغيير خدمة تعرفة لها إصدارات")
      }
      await sql`UPDATE mun_tariffs SET name = ${name}, service_id = ${serviceId}, category_id = ${categoryId}, notes = ${String(input.notes || "").trim() || null}, is_active = ${isActive} WHERE id = ${tariffId}`
    } else {
      tariffId = Number(((await sql`
        INSERT INTO mun_tariffs (service_id, category_id, name, notes, is_active) VALUES (${serviceId}, ${categoryId}, ${name}, ${String(input.notes || "").trim() || null}, ${isActive}) RETURNING id
      `)[0] as any).id)
    }
    let versionId: number | null = null
    if (version) {
      const editId = Number(input.version.id) || null
      if (editId) {
        // إصدار سرى وأصدرت عليه فواتير لا يُعدَّل — يُضاف إصدار جديد بتاريخ لاحق (المرحلة C تربط الفواتير بالإصدار)
        const used = await versionUsedByBills(editId)
        if (used) throw new MunicipalityError("صدرت فواتير على هذا الإصدار — أضف إصداراً جديداً بتاريخ سريان لاحق بدل تعديله")
        const clash = (await sql`SELECT 1 FROM mun_tariff_versions WHERE tariff_id = ${tariffId} AND effective_from = ${version.effective_from} AND id <> ${editId}`)[0]
        if (clash) throw new MunicipalityError(`يوجد إصدار يسري من ${version.effective_from}`)
        await sql`
          UPDATE mun_tariff_versions SET effective_from = ${version.effective_from}, tier_mode = ${version.tier_mode}, fixed_charge = ${version.fixed_charge},
            min_charge = ${version.min_charge}, flat_amount = ${version.flat_amount}, notes = ${version.notes ?? null}
          WHERE id = ${editId} AND tariff_id = ${tariffId}
        `
        await sql`DELETE FROM mun_tariff_tiers WHERE version_id = ${editId}`
        await sql`DELETE FROM mun_tariff_charges WHERE version_id = ${editId}`
        versionId = editId
      } else {
        const clash = (await sql`SELECT 1 FROM mun_tariff_versions WHERE tariff_id = ${tariffId} AND effective_from = ${version.effective_from}`)[0]
        if (clash) throw new MunicipalityError(`يوجد إصدار يسري من ${version.effective_from} — عدّله بدل إضافة آخر`)
        versionId = Number(((await sql`
          INSERT INTO mun_tariff_versions (tariff_id, effective_from, tier_mode, fixed_charge, min_charge, flat_amount, notes, insert_user)
          VALUES (${tariffId}, ${version.effective_from}, ${version.tier_mode}, ${version.fixed_charge}, ${version.min_charge}, ${version.flat_amount}, ${version.notes ?? null}, ${userId})
          RETURNING id
        `)[0] as any).id)
      }
      for (const tier of version.tiers) {
        await sql`INSERT INTO mun_tariff_tiers (version_id, from_qty, to_qty, price) VALUES (${versionId}, ${tier.from_qty}, ${tier.to_qty}, ${tier.price})`
      }
      for (const charge of version.charges) {
        await sql`INSERT INTO mun_tariff_charges (version_id, name, kind, amount) VALUES (${versionId}, ${charge.name}, ${charge.kind}, ${charge.amount})`
      }
    }
    return { id: tariffId, version_id: versionId }
  })
}

async function versionUsedByBills(versionId: number) {
  const table = (await sql`SELECT to_regclass('mun_bills') AS t`)[0] as any
  if (!table?.t) return false
  const used = (await sql`SELECT 1 FROM mun_bills WHERE tariff_version_id = ${versionId} LIMIT 1`)[0]
  return Boolean(used)
}

export async function deleteTariffVersion(versionId: number) {
  await ensureTariffTables()
  if (await versionUsedByBills(versionId)) throw new MunicipalityError("صدرت فواتير على هذا الإصدار — لا يمكن حذفه")
  await sql`DELETE FROM mun_tariff_versions WHERE id = ${versionId}`
}

export async function deleteTariff(id: number) {
  await ensureTariffTables()
  const pinned = (await sql`SELECT COUNT(*)::int AS n FROM mun_subscriptions WHERE tariff_id = ${id}`)[0] as any
  if (pinned.n > 0) throw new MunicipalityError(`التعرفة مخصّصة لـ ${pinned.n} اشتراك — ألغِ التخصيص أو عطّل التعرفة`)
  const versions = (await sql`SELECT id FROM mun_tariff_versions WHERE tariff_id = ${id}`) as any[]
  for (const version of versions) {
    if (await versionUsedByBills(Number(version.id))) throw new MunicipalityError("صدرت فواتير على هذه التعرفة — عطّلها بدل حذفها")
  }
  await sql`DELETE FROM mun_tariffs WHERE id = ${id}`
}

/**
 * التعرفة السارية لاشتراك في تاريخ: تعرفة الاشتراك الخاصة ← تعرفة فئته ← التعرفة العامة للخدمة،
 * ثم آخر إصدار سرى في التاريخ أو قبله.
 */
export async function resolveTariffs(subscriptionIds: number[], date: string) {
  await ensureTariffTables()
  const result = new Map<number, { tariff_id: number; tariff_name: string; version: TariffVersion } | null>()
  if (!subscriptionIds.length) return result
  const rows = await sql`
    SELECT s.id AS subscription_id, t.id AS tariff_id, t.name AS tariff_name,
      (SELECT v.id FROM mun_tariff_versions v WHERE v.tariff_id = t.id AND v.effective_from <= ${date}::date ORDER BY v.effective_from DESC LIMIT 1) AS version_id
    FROM mun_subscriptions s
    LEFT JOIN LATERAL (
      SELECT t.* FROM mun_tariffs t
      WHERE t.id = s.tariff_id
         OR (s.tariff_id IS NULL AND t.is_active AND t.service_id = s.service_id AND (t.category_id = s.category_id OR t.category_id IS NULL))
      ORDER BY (t.id = s.tariff_id) DESC, (t.category_id IS NULL) ASC
      LIMIT 1
    ) t ON true
    WHERE s.id = ANY(${subscriptionIds}::int[])
  `
  const versionIds = [...new Set((rows as any[]).map((row) => Number(row.version_id)).filter(Boolean))]
  const versions = new Map<number, TariffVersion>()
  if (versionIds.length) {
    const header = await sql`SELECT * FROM mun_tariff_versions WHERE id = ANY(${versionIds}::int[])`
    const tiers = await sql`SELECT * FROM mun_tariff_tiers WHERE version_id = ANY(${versionIds}::int[]) ORDER BY from_qty`
    const charges = await sql`SELECT * FROM mun_tariff_charges WHERE version_id = ANY(${versionIds}::int[]) ORDER BY id`
    for (const row of header as any[]) {
      versions.set(Number(row.id), {
        id: Number(row.id), tariff_id: Number(row.tariff_id), effective_from: String(row.effective_from instanceof Date ? isoOf(row.effective_from) : row.effective_from).slice(0, 10),
        tier_mode: row.tier_mode, fixed_charge: num(row.fixed_charge), min_charge: num(row.min_charge), flat_amount: num(row.flat_amount), notes: row.notes,
        tiers: (tiers as any[]).filter((tier) => Number(tier.version_id) === Number(row.id)).map((tier) => ({ from_qty: num(tier.from_qty), to_qty: tier.to_qty == null ? null : num(tier.to_qty), price: num(tier.price) })),
        charges: (charges as any[]).filter((charge) => Number(charge.version_id) === Number(row.id)).map((charge) => ({ name: charge.name, kind: charge.kind, amount: num(charge.amount) })),
      })
    }
  }
  for (const row of rows as any[]) {
    const version = versions.get(Number(row.version_id))
    result.set(Number(row.subscription_id), row.tariff_id && version ? { tariff_id: Number(row.tariff_id), tariff_name: row.tariff_name, version } : null)
  }
  return result
}

export async function setSubscriptionTariff(subscriptionId: number, tariffId: number | null) {
  await ensureTariffTables()
  if (tariffId) {
    const match = (await sql`
      SELECT 1 FROM mun_tariffs t JOIN mun_subscriptions s ON s.service_id = t.service_id WHERE t.id = ${tariffId} AND s.id = ${subscriptionId}
    `)[0]
    if (!match) throw new MunicipalityError("التعرفة ليست لخدمة هذا الاشتراك")
  }
  await sql`UPDATE mun_subscriptions SET tariff_id = ${tariffId}, updated_at = NOW() WHERE id = ${subscriptionId}`
}
