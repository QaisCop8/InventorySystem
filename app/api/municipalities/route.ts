import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { moduleDeniedResponse } from "@/lib/company-modules"
import { authorizeAnyTransaction, authorizeTransaction } from "@/lib/transaction-permissions"
import {
  addEvent, deleteCitizen, deleteMeter, deletePremise, deleteSetupRow, ensureMunicipalityTables, IMPORT_COLUMNS, importSubscriptions, listCitizens,
  listMeters, loadCitizen, loadMeterHistory, loadSetup, MunicipalityError, saveCategory, saveCitizen, saveMeter, saveMeterType, savePremise,
  saveService, saveSubscription, saveZone, setMeterStatus, type EventKind, type MeterStatus,
} from "@/lib/municipalities"
import { deleteZoneMeter, listZoneMeters, lossTrend, networkPeriod, saveNetworkReadings, saveZoneMeter } from "@/lib/municipality-network"
import { deletePrepaidBatch, importPrepaidBatch, listPrepaidBatches, loadPrepaidBatch, postPrepaidBatch } from "@/lib/municipality-prepaid"
import { calculateCharge, deleteTariff, deleteTariffVersion, listTariffs, loadTariff, saveTariff, setSubscriptionTariff } from "@/lib/municipality-tariffs"
import {
  approveReadings, clearReading, createCycle, deleteCycle, estimateUnread, getReadingSettings, importReadings, listCycles, loadCycle, refreshCycle,
  saveReading, saveReadingSettings, setCycleStatus, subscriptionReadings,
} from "@/lib/municipality-readings"
import {
  billingSetupOptions, cancelBill, createRun, deleteDraftBill, deleteRun, getBillingSettings, listRuns, loadBill, loadRun, postRun, saveBillingSettings, subscriptionBills,
} from "@/lib/municipality-billing"
import {
  addDunningAction, cancelDunningAction, citizenDues, collectPayment, executeDisconnectOrder, issueClearance, listClearances, listDunningActions, overdueList, paymentHistory, verifyClearance,
  createInstalmentPlan, cancelInstalmentPlan, listInstalmentPlans,
} from "@/lib/municipality-collection"
import { munDashboard, runMunReport } from "@/lib/municipality-reports"

export const dynamic = "force-dynamic"

// البلديات (lib/municipalities.ts)
// GET  ?view=setup                      الخدمات والفئات والمناطق وأنواع العدادات (لكل شاشات الوحدة)
//      ?view=citizens&search&service_id&zone_id&status
//      ?view=citizen&id=                 بطاقة المواطن: العقارات والاشتراكات والحركات والأرصدة
//      ?view=meters&search&status&service_id | ?view=meter-history&id=
//      ?view=collectors                  المحصّلون (موظفون/مندوبون)
//      ?view=tariffs | ?view=tariff&id=  التعرفات وإصداراتها (lib/municipality-tariffs.ts)
//      ?view=reading-settings | ?view=cycles&service_id&year&status | ?view=cycle&id=&amounts=1 | ?view=subscription-readings&id=
//   POST tariff|tariff_preview|subscription_tariff|reading_settings|cycle|cycle_refresh|cycle_status|reading|reading_clear|reading_approve|estimate|reading_import
//   DELETE tariff|tariff_version|cycle
// POST { action: service|category|zone|meter_type|citizen|premise|subscription|meter|meter_status|event|import, ... }
// DELETE ?kind=category|zone|meter_type|citizen|premise|meter&id=
const NO_STORE = { headers: { "Cache-Control": "no-store" } }

function failure(error: unknown, fallback: string) {
  const known = error instanceof MunicipalityError
  if (!known) console.error("municipalities", error)
  const message = error instanceof Error ? error.message : fallback
  return NextResponse.json({ error: message || fallback }, { status: known ? 400 : 500 })
}

export async function GET(request: NextRequest) {
  try {
    const moduleDenied = await moduleDeniedResponse("municipalities")
    if (moduleDenied) return moduleDenied
    const params = request.nextUrl.searchParams
    const view = params.get("view") || ""
    const num = (key: string) => Number(params.get(key)) || null
    if (view === "setup") {
      const auth = await authorizeAnyTransaction(request, ["mun_settings", "mun_citizens", "mun_meters", "mun_import"], "access")
      if (!auth.ok) return auth.response
      return NextResponse.json({ ...(await loadSetup()), import_columns: IMPORT_COLUMNS }, NO_STORE)
    }
    if (view === "collectors") {
      const auth = await authorizeTransaction(request, "mun_citizens", "view")
      if (!auth.ok) return auth.response
      const rows = await sql`SELECT id, customer_code AS code, name FROM customers WHERE COALESCE(isDeleted, false) = false AND type = 3 ORDER BY name LIMIT 2000`
      return NextResponse.json({ rows }, NO_STORE)
    }
    if (view === "citizens" || view === "citizen") {
      const auth = await authorizeTransaction(request, "mun_citizens", "view")
      if (!auth.ok) return auth.response
      if (view === "citizen") {
        const citizen = await loadCitizen(num("id") || 0)
        if (!citizen) return NextResponse.json({ error: "المواطن غير موجود" }, { status: 404 })
        return NextResponse.json({ citizen }, NO_STORE)
      }
      const rows = await listCitizens({ search: params.get("search") || "", serviceId: num("service_id"), zoneId: num("zone_id"), status: params.get("status") || null })
      return NextResponse.json({ rows }, NO_STORE)
    }
    if (view === "meters" || view === "meter-history") {
      // شاشة المواطن تحتاج قائمة العدادات المتاحة للتركيب
      const auth = await authorizeAnyTransaction(request, ["mun_meters", "mun_events"], "access")
      if (!auth.ok) return auth.response
      if (view === "meter-history") return NextResponse.json({ rows: await loadMeterHistory(num("id") || 0) }, NO_STORE)
      const rows = await listMeters({ search: params.get("search") || "", status: params.get("status") || null, serviceId: num("service_id") })
      return NextResponse.json({ rows }, NO_STORE)
    }
    if (view === "tariffs" || view === "tariff") {
      // شاشة القراءات تعرض اسم التعرفة، وبطاقة الاشتراك تختار تعرفة خاصة
      const auth = await authorizeAnyTransaction(request, ["mun_tariffs", "mun_readings", "mun_citizens"], "access")
      if (!auth.ok) return auth.response
      if (view === "tariff") {
        const tariff = await loadTariff(num("id") || 0)
        if (!tariff) return NextResponse.json({ error: "التعرفة غير موجودة" }, { status: 404 })
        return NextResponse.json({ tariff }, NO_STORE)
      }
      return NextResponse.json({ rows: await listTariffs() }, NO_STORE)
    }
    if (view === "reading-settings" || view === "cycles" || view === "cycle") {
      const auth = await authorizeTransaction(request, "mun_readings", "view")
      if (!auth.ok) return auth.response
      if (view === "reading-settings") return NextResponse.json({ settings: await getReadingSettings() }, NO_STORE)
      if (view === "cycle") {
        const cycle = await loadCycle(num("id") || 0, { withAmounts: params.get("amounts") === "1" })
        if (!cycle) return NextResponse.json({ error: "دورة القراءة غير موجودة" }, { status: 404 })
        return NextResponse.json({ cycle, settings: await getReadingSettings() }, NO_STORE)
      }
      return NextResponse.json({ rows: await listCycles({ serviceId: num("service_id"), year: num("year"), status: params.get("status") || null }) }, NO_STORE)
    }
    if (view === "billing-setup" || view === "runs" || view === "run" || view === "bill" || view === "subscription-bills") {
      const auth = view === "subscription-bills"
        ? await authorizeAnyTransaction(request, ["mun_billing", "mun_citizens"], "view")
        : await authorizeTransaction(request, "mun_billing", view === "billing-setup" ? "access" : "view")
      if (!auth.ok) return auth.response
      if (view === "billing-setup") return NextResponse.json({ settings: await getBillingSettings(), ...(await billingSetupOptions()) }, NO_STORE)
      if (view === "subscription-bills") return NextResponse.json({ rows: await subscriptionBills(num("id") || 0) }, NO_STORE)
      if (view === "bill") {
        const bill = await loadBill(num("id") || 0)
        if (!bill) return NextResponse.json({ error: "الفاتورة غير موجودة" }, { status: 404 })
        return NextResponse.json({ bill }, NO_STORE)
      }
      if (view === "run") {
        const run = await loadRun(num("id") || 0)
        if (!run) return NextResponse.json({ error: "دورة الفوترة غير موجودة" }, { status: 404 })
        return NextResponse.json({ run }, NO_STORE)
      }
      return NextResponse.json({ rows: await listRuns({ serviceId: num("service_id"), year: num("year") }) }, NO_STORE)
    }
    if (["dues", "payments", "overdue", "dunning", "instalments", "clearances", "verify-clearance"].includes(view)) {
      const auth = await authorizeTransaction(request, "mun_collection", "view")
      if (!auth.ok) return auth.response
      if (view === "dues") {
        const dues = await citizenDues(num("citizen_id") || 0)
        if (!dues) return NextResponse.json({ error: "المواطن غير موجود" }, { status: 404 })
        const branches = await sql`SELECT id, branch_name AS name FROM branches WHERE COALESCE(status, 1) <> 3 ORDER BY id`
        return NextResponse.json({ dues, branches, payments: await paymentHistory(num("citizen_id") || 0) }, NO_STORE)
      }
      if (view === "overdue") return NextResponse.json({ rows: await overdueList({ days: num("days") || 0, minAmount: num("min_amount") || 0, serviceId: num("service_id"), zoneId: num("zone_id") }) }, NO_STORE)
      if (view === "dunning") return NextResponse.json({ rows: await listDunningActions(params.get("status") || null) }, NO_STORE)
      if (view === "instalments") return NextResponse.json({ rows: await listInstalmentPlans(params.get("status") || null) }, NO_STORE)
      if (view === "clearances") return NextResponse.json({ rows: await listClearances(num("citizen_id")) }, NO_STORE)
      const found = await verifyClearance(params.get("code") || "")
      if (!found) return NextResponse.json({ error: "لا توجد وثيقة بهذا الرقم أو الرمز" }, { status: 404 })
      return NextResponse.json({ clearance: found }, NO_STORE)
    }
    if (view === "zone-meters" || view === "network" || view === "loss-trend") {
      const auth = await authorizeTransaction(request, "mun_readings", "view")
      if (!auth.ok) return auth.response
      if (view === "zone-meters") return NextResponse.json({ rows: await listZoneMeters() }, NO_STORE)
      if (view === "loss-trend") return NextResponse.json({ rows: await lossTrend(num("service_id")) }, NO_STORE)
      return NextResponse.json(await networkPeriod(num("year") || 0, num("month") || 0), NO_STORE)
    }
    if (view === "prepaid-batches" || view === "prepaid-batch") {
      const auth = await authorizeTransaction(request, "mun_prepaid", "view")
      if (!auth.ok) return auth.response
      if (view === "prepaid-batches") {
        const branches = await sql`SELECT id, branch_name AS name FROM branches WHERE COALESCE(status, 1) <> 3 ORDER BY id`
        return NextResponse.json({ rows: await listPrepaidBatches(), branches }, NO_STORE)
      }
      const batch = await loadPrepaidBatch(num("id") || 0)
      if (!batch) return NextResponse.json({ error: "الدفعة غير موجودة" }, { status: 404 })
      return NextResponse.json({ batch }, NO_STORE)
    }
    if (view === "report" || view === "dashboard") {
      const auth = await authorizeTransaction(request, "mun_reports", "view")
      if (!auth.ok) return auth.response
      if (view === "dashboard") return NextResponse.json(await munDashboard(), NO_STORE)
      const date = (key: string) => (/^\d{4}-\d{2}-\d{2}$/.test(params.get(key) || "") ? params.get(key) : null)
      const rows = await runMunReport(params.get("report") || "", {
        serviceId: num("service_id"), zoneId: num("zone_id"), categoryId: num("category_id"), status: params.get("status") || null, citizenId: num("citizen_id"),
        from: date("from"), to: date("to"), year: num("year"), month: num("month"),
      })
      return NextResponse.json({ rows }, NO_STORE)
    }
    if (view === "subscription-readings") {
      const auth = await authorizeAnyTransaction(request, ["mun_readings", "mun_citizens"], "view")
      if (!auth.ok) return auth.response
      return NextResponse.json({ rows: await subscriptionReadings(num("id") || 0) }, NO_STORE)
    }
    return NextResponse.json({ error: "طلب غير معروف" }, { status: 400 })
  } catch (error) {
    return failure(error, "تعذر تحميل بيانات البلديات")
  }
}

export async function POST(request: NextRequest) {
  try {
    const moduleDenied = await moduleDeniedResponse("municipalities")
    if (moduleDenied) return moduleDenied
    const body = await request.json().catch(() => ({}))
    const action = String(body.action || "")
    const isNew = !Number(body.id)
    if (["service", "category", "zone", "meter_type"].includes(action)) {
      const auth = await authorizeTransaction(request, "mun_settings", "update")
      if (!auth.ok) return auth.response
      const saver = { service: saveService, category: saveCategory, zone: saveZone, meter_type: saveMeterType }[action as "service"]
      return NextResponse.json({ id: await saver(body) })
    }
    if (action === "citizen" || action === "premise" || action === "subscription") {
      const auth = await authorizeTransaction(request, "mun_citizens", isNew ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "citizen") return NextResponse.json(await saveCitizen(body, String(auth.userId)))
      if (action === "premise") return NextResponse.json({ id: await savePremise(body) })
      return NextResponse.json(await saveSubscription(body, String(auth.userId)))
    }
    if (action === "meter" || action === "meter_status") {
      const auth = await authorizeTransaction(request, "mun_meters", action === "meter" && isNew ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "meter") return NextResponse.json({ id: await saveMeter(body) })
      await setMeterStatus(Number(body.id) || 0, String(body.status) as MeterStatus)
      return NextResponse.json({ ok: true })
    }
    if (action === "event") {
      const auth = await authorizeTransaction(request, "mun_events", "create")
      if (!auth.ok) return auth.response
      return NextResponse.json(await addEvent({
        subscription_id: Number(body.subscription_id) || 0, kind: String(body.kind) as EventKind, event_date: String(body.event_date || ""),
        reason: String(body.reason || ""), fee: Number(body.fee) || 0, meter_id: Number(body.meter_id) || null,
        reading: body.reading === "" || body.reading == null ? null : Number(body.reading),
        old_reading: body.old_reading === "" || body.old_reading == null ? null : Number(body.old_reading),
        old_meter_damaged: Boolean(body.old_meter_damaged),
      }, String(auth.userId)))
    }
    if (action === "import") {
      const auth = await authorizeTransaction(request, "mun_import", "access")
      if (!auth.ok) return auth.response
      const rows = Array.isArray(body.rows) ? body.rows : []
      return NextResponse.json(await importSubscriptions(rows, String(auth.userId)))
    }
    if (action === "tariff" || action === "subscription_tariff") {
      const auth = await authorizeTransaction(request, "mun_tariffs", "update")
      if (!auth.ok) return auth.response
      if (action === "tariff") return NextResponse.json(await saveTariff(body, String(auth.userId)))
      await setSubscriptionTariff(Number(body.subscription_id) || 0, Number(body.tariff_id) || null)
      return NextResponse.json({ ok: true })
    }
    if (action === "tariff_preview") {
      const auth = await authorizeTransaction(request, "mun_tariffs", "access")
      if (!auth.ok) return auth.response
      const version = body.version || {}
      return NextResponse.json(calculateCharge({
        effective_from: "", tier_mode: version.tier_mode === "slab" ? "slab" : "block", fixed_charge: Number(version.fixed_charge) || 0,
        min_charge: Number(version.min_charge) || 0, flat_amount: Number(version.flat_amount) || 0,
        tiers: (version.tiers || []).map((tier: any) => ({ from_qty: Number(tier.from_qty) || 0, to_qty: tier.to_qty === "" || tier.to_qty == null ? null : Number(tier.to_qty), price: Number(tier.price) || 0 })),
        charges: (version.charges || []).map((charge: any) => ({ name: String(charge.name || ""), kind: charge.kind, amount: Number(charge.amount) || 0 })),
      }, Number(body.consumption) || 0, { months: Number(body.months) || 1, metered: body.metered !== false }))
    }
    const collectionActions: Record<string, "create" | "update" | "post"> = { collect: "create", dunning: "update", dunning_cancel: "update", disconnect_order: "post", clearance: "create", instalment_plan: "create", instalment_cancel: "update" }
    if (collectionActions[action]) {
      const auth = await authorizeTransaction(request, "mun_collection", collectionActions[action])
      if (!auth.ok) return auth.response
      const userId = String(auth.userId)
      if (action === "collect") return NextResponse.json(await collectPayment(request, body, userId))
      if (action === "dunning") return NextResponse.json(await addDunningAction(body, userId))
      if (action === "dunning_cancel") { await cancelDunningAction(Number(body.id) || 0, userId); return NextResponse.json({ ok: true }) }
      if (action === "disconnect_order") { await executeDisconnectOrder(Number(body.id) || 0, body, userId); return NextResponse.json({ ok: true }) }
      if (action === "instalment_plan") return NextResponse.json(await createInstalmentPlan(body, userId))
      if (action === "instalment_cancel") { await cancelInstalmentPlan(Number(body.id) || 0, userId); return NextResponse.json({ ok: true }) }
      return NextResponse.json(await issueClearance(body, userId))
    }
    if (action === "zone_meter" || action === "network_readings") {
      const auth = await authorizeTransaction(request, "mun_readings", "update")
      if (!auth.ok) return auth.response
      if (action === "zone_meter") return NextResponse.json(await saveZoneMeter(body))
      return NextResponse.json(await saveNetworkReadings(Number(body.year) || 0, Number(body.month) || 0, body.lines, String(auth.userId)))
    }
    if (action === "prepaid_import" || action === "prepaid_post") {
      const auth = await authorizeTransaction(request, "mun_prepaid", action === "prepaid_import" ? "create" : "post")
      if (!auth.ok) return auth.response
      if (action === "prepaid_import") return NextResponse.json(await importPrepaidBatch(body, String(auth.userId)))
      return NextResponse.json(await postPrepaidBatch(Number(body.id) || 0, body, String(auth.userId)))
    }
    const billingActions: Record<string, "create" | "update" | "post" | "delete"> = { billing_settings: "update", run: "create", run_post: "post", bill_cancel: "update" }
    if (billingActions[action]) {
      const auth = await authorizeTransaction(request, "mun_billing", billingActions[action])
      if (!auth.ok) return auth.response
      const userId = String(auth.userId)
      if (action === "billing_settings") return NextResponse.json({ settings: await saveBillingSettings(body) })
      if (action === "run") return NextResponse.json(await createRun(body, userId))
      if (action === "run_post") {
        const ids = (Array.isArray(body.bill_ids) ? body.bill_ids : []).map(Number).filter(Boolean)
        return NextResponse.json(await postRun(request, Number(body.id) || 0, userId, ids.length ? ids : undefined))
      }
      await cancelBill(request, Number(body.id) || 0, userId)
      return NextResponse.json({ ok: true })
    }
    const readingActions: Record<string, "create" | "update" | "post"> = {
      reading_settings: "update", cycle: "create", cycle_refresh: "update", cycle_status: "post", reading: "create",
      reading_clear: "update", reading_approve: "post", estimate: "update", reading_import: "create",
    }
    if (readingActions[action]) {
      const auth = await authorizeTransaction(request, "mun_readings", readingActions[action])
      if (!auth.ok) return auth.response
      const userId = String(auth.userId)
      const id = Number(body.id) || 0
      if (action === "reading_settings") return NextResponse.json({ settings: await saveReadingSettings(body) })
      if (action === "cycle") return NextResponse.json(await createCycle(body, userId))
      if (action === "cycle_refresh") return NextResponse.json(await refreshCycle(id))
      if (action === "cycle_status") {
        await setCycleStatus(id, body.status === "open" ? "open" : "closed", userId)
        return NextResponse.json({ ok: true })
      }
      if (action === "reading") {
        return NextResponse.json(await saveReading({
          id, current_reading: body.current_reading, export_current: body.export_current, estimate: Boolean(body.estimate),
          estimate_reason: body.estimate_reason, rollover: Boolean(body.rollover), reading_date: body.reading_date, notes: body.notes,
          source: body.source === "mobile" ? "mobile" : "desk",
        }, userId))
      }
      if (action === "reading_clear") {
        await clearReading(id)
        return NextResponse.json({ ok: true })
      }
      if (action === "reading_approve") return NextResponse.json(await approveReadings((Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Boolean), userId))
      if (action === "estimate") return NextResponse.json(await estimateUnread(id, String(body.reason || ""), userId))
      return NextResponse.json(await importReadings(id, Array.isArray(body.lines) ? body.lines : [], userId))
    }
    return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })
  } catch (error) {
    return failure(error, "تعذر حفظ بيانات البلديات")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const moduleDenied = await moduleDeniedResponse("municipalities")
    if (moduleDenied) return moduleDenied
    await ensureMunicipalityTables()
    const kind = request.nextUrl.searchParams.get("kind") || ""
    const id = Number(request.nextUrl.searchParams.get("id")) || 0
    if (!id) return NextResponse.json({ error: "السجل غير محدد" }, { status: 400 })
    if (kind === "category" || kind === "zone" || kind === "meter_type") {
      const auth = await authorizeTransaction(request, "mun_settings", "update")
      if (!auth.ok) return auth.response
      await deleteSetupRow(kind, id)
    } else if (kind === "citizen" || kind === "premise") {
      const auth = await authorizeTransaction(request, "mun_citizens", kind === "citizen" ? "delete" : "update")
      if (!auth.ok) return auth.response
      if (kind === "citizen") await deleteCitizen(id)
      else await deletePremise(id)
    } else if (kind === "meter") {
      const auth = await authorizeTransaction(request, "mun_meters", "delete")
      if (!auth.ok) return auth.response
      await deleteMeter(id)
    } else if (kind === "tariff" || kind === "tariff_version") {
      const auth = await authorizeTransaction(request, "mun_tariffs", "update")
      if (!auth.ok) return auth.response
      if (kind === "tariff") await deleteTariff(id)
      else await deleteTariffVersion(id)
    } else if (kind === "run" || kind === "bill") {
      const auth = await authorizeTransaction(request, "mun_billing", "delete")
      if (!auth.ok) return auth.response
      if (kind === "run") await deleteRun(id)
      else await deleteDraftBill(id)
    } else if (kind === "zone_meter") {
      const auth = await authorizeTransaction(request, "mun_readings", "delete")
      if (!auth.ok) return auth.response
      await deleteZoneMeter(id)
    } else if (kind === "prepaid_batch") {
      const auth = await authorizeTransaction(request, "mun_prepaid", "delete")
      if (!auth.ok) return auth.response
      await deletePrepaidBatch(id)
    } else if (kind === "cycle") {
      const auth = await authorizeTransaction(request, "mun_readings", "delete")
      if (!auth.ok) return auth.response
      await deleteCycle(id)
    } else {
      return NextResponse.json({ error: "نوع غير معروف" }, { status: 400 })
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    return failure(error, "تعذر الحذف")
  }
}
