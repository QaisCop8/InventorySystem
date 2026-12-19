import { NextResponse, type NextRequest } from "next/server"
import { moduleDeniedResponse } from "@/lib/company-modules"
import { authorizeAnyTransaction, authorizeTransaction } from "@/lib/transaction-permissions"
import type { TransactionAction, TransactionFamily } from "@/lib/transaction-permission-definitions"
import {
  createPatientAccount, deleteLookup, doctorForUser, settingsOptions, HospitalError, listPatients, loadPatient, loadSetup, LOOKUP_KINDS, saveHospitalSettings, saveLookup, savePatient,
} from "@/lib/hospitals"
import {
  ackOrders, addNurseNote, addRegistrationLine, addVisitService, addVitals, cancelOrder, cancelRegistration, collectLabOrder, doctorQueue, findRegistration, labWorklist,
  loadVisit, nurseStation, orderLab, orderRadiology, patientDay, patientHistory, radiologyWorklist, registrationDay, registrationDefaults, registrationForm,
  registrationFormList, removeVisitService, saveDiagnoses, saveLabResults, savePrescription, saveRadiologyReport, saveRegistration, saveVisitNotes, setVisitStatus,
} from "@/lib/hospital-visits"
import {
  admitPatient, bedBoard, cancelAdmission, dischargePatient, dispenseDrugs, drugPrice, listAdmissions, loadAdmission, pharmacyQueue, recordMar, returnDispense,
  setBedStatus, transferBed, visitDispenses,
} from "@/lib/hospital-inpatient"
import { cancelInvoice, checkout, listInvoices, listPayments, paymentPrint, visitBillingState } from "@/lib/hospital-billing"

export const dynamic = "force-dynamic"

// المستشفيات (lib/hospitals.ts، lib/hospital-visits.ts، lib/hospital-billing.ts)
// GET ?view=setup|patients&search|patient&id|reg-day&date|patient-day&id&date|reg-form&id|reg-form-list&date|reg-find&no|reg-defaults&id
//     |history&id&exclude|billing-state&id|invoices&from&to&status|payments&from&to|payment-print&id|me|doctor-queue&date&status&doctor_id
//     |visit&id|nurse-station&date&department_id|lab-worklist&status&date|radiology-worklist&status&date
//     |bed-board|admissions&status&search&from&to|admission&id|pharmacy-queue&date&pending&search|dispenses&id(visit)|drug-price&id
// POST { action, ... }   DELETE ?kind=lookup&type=&id= | ?kind=visit_service&id=
const NO_STORE = { headers: { "Cache-Control": "no-store" } }

function failure(error: unknown, fallback: string) {
  const known = error instanceof HospitalError
  if (!known) console.error("hospitals", error)
  const message = error instanceof Error ? error.message : fallback
  return NextResponse.json({ error: message || fallback }, { status: known ? 400 : 500 })
}

const ok = (data: unknown) => NextResponse.json(data, NO_STORE)

export async function GET(request: NextRequest) {
  try {
    const denied = await moduleDeniedResponse("hospitals")
    if (denied) return denied
    const params = request.nextUrl.searchParams
    const view = params.get("view") || ""
    const id = Number(params.get("id")) || 0
    const date = params.get("date") || ""
    const need = async (family: TransactionFamily, action: TransactionAction = "view") => {
      const auth = await authorizeTransaction(request, family, action)
      return auth
    }
    const any = (families: TransactionFamily[]) => authorizeAnyTransaction(request, families, "access")

    if (view === "setup") {
      const auth = await any(["hos_settings", "hos_patients", "hos_registration", "hos_clinical", "hos_nursing", "hos_lab", "hos_radiology", "hos_billing", "hos_inpatient", "hos_pharmacy"])
      if (!auth.ok) return auth.response
      return ok(await loadSetup())
    }
    if (view === "settings-options") {
      const auth = await any(["hos_settings"])
      if (!auth.ok) return auth.response
      return ok(await settingsOptions())
    }
    if (view === "me") {
      const auth = await any(["hos_clinical", "hos_nursing", "hos_registration"])
      if (!auth.ok) return auth.response
      return ok({ doctor: await doctorForUser(auth.userId) })
    }
    if (view === "patients" || view === "patient") {
      const auth = await any(["hos_patients", "hos_registration", "hos_clinical"])
      if (!auth.ok) return auth.response
      if (view === "patient") {
        const patient = await loadPatient(id)
        return patient ? ok({ patient }) : NextResponse.json({ error: "المريض غير موجود" }, { status: 404 })
      }
      return ok({ rows: await listPatients({ search: params.get("search") || "", limit: Number(params.get("limit")) || 100 }) })
    }
    if (["reg-day", "patient-day", "reg-form", "reg-form-list", "reg-find", "reg-defaults", "history"].includes(view)) {
      const auth = view === "history" ? await any(["hos_registration", "hos_clinical"]) : await need("hos_registration")
      if (!auth.ok) return auth.response
      if (view === "reg-day") return ok(await registrationDay(date))
      if (view === "patient-day") return ok(await patientDay(id, date))
      if (view === "reg-form") return ok(await registrationForm(id))
      if (view === "reg-form-list") return ok({ rows: await registrationFormList(date) })
      if (view === "reg-find") return ok(await findRegistration(params.get("no") || ""))
      if (view === "reg-defaults") return ok(await registrationDefaults(id))
      return ok(await patientHistory(id, Number(params.get("exclude")) || null))
    }
    if (["billing-state", "invoices", "payments", "payment-print"].includes(view)) {
      const auth = view === "billing-state" || view === "payment-print" ? await any(["hos_billing", "hos_registration", "hos_inpatient"]) : await need("hos_billing")
      if (!auth.ok) return auth.response
      if (view === "billing-state") return ok(await visitBillingState(id))
      if (view === "invoices") return ok({ rows: await listInvoices({ from: params.get("from"), to: params.get("to"), status: params.get("status"), patientId: Number(params.get("patient_id")) || null }) })
      if (view === "payments") return ok({ rows: await listPayments({ from: params.get("from"), to: params.get("to") }) })
      return ok(await paymentPrint(id))
    }
    if (view === "doctor-queue" || view === "visit") {
      const auth = await any(["hos_clinical", "hos_nursing"])
      if (!auth.ok) return auth.response
      if (view === "visit") return ok(await loadVisit(id))
      // الطبيب المرتبط بالمستخدم يرى مرضاه فقط؛ غير ذلك يختار الطبيب أو الكل
      const mine = await doctorForUser(auth.userId)
      const doctorId = mine ? mine.id : Number(params.get("doctor_id")) || null
      return ok({ rows: await doctorQueue(doctorId, date, params.get("status") || null), doctor: mine })
    }
    if (view === "nurse-station") {
      const auth = await need("hos_nursing")
      if (!auth.ok) return auth.response
      return ok({ rows: await nurseStation(date, Number(params.get("department_id")) || null) })
    }
    if (view === "lab-worklist" || view === "radiology-worklist") {
      const auth = await need(view === "lab-worklist" ? "hos_lab" : "hos_radiology")
      if (!auth.ok) return auth.response
      const filters = { status: params.get("status") || null, date: params.get("date") || null }
      return ok({ rows: view === "lab-worklist" ? await labWorklist(filters) : await radiologyWorklist(filters) })
    }
    if (view === "bed-board" || view === "admissions" || view === "admission") {
      const auth = view === "bed-board" ? await any(["hos_inpatient", "hos_nursing"]) : await any(["hos_inpatient", "hos_nursing", "hos_clinical"])
      if (!auth.ok) return auth.response
      if (view === "bed-board") return ok(await bedBoard())
      if (view === "admission") return ok(await loadAdmission(id))
      return ok({ rows: await listAdmissions({ status: params.get("status"), search: params.get("search"), from: params.get("from"), to: params.get("to") }) })
    }
    if (view === "pharmacy-queue" || view === "dispenses" || view === "drug-price") {
      const auth = view === "dispenses" ? await any(["hos_pharmacy", "hos_inpatient", "hos_clinical"]) : await need("hos_pharmacy")
      if (!auth.ok) return auth.response
      if (view === "dispenses") return ok({ rows: await visitDispenses(id) })
      if (view === "drug-price") return ok({ price: await drugPrice(id) })
      return ok({ rows: await pharmacyQueue({ date: params.get("date"), pending: params.get("pending") === "1", search: params.get("search") }) })
    }
    return NextResponse.json({ error: "طلب غير معروف" }, { status: 400 })
  } catch (error) {
    return failure(error, "تعذر تحميل بيانات المستشفى")
  }
}

export async function POST(request: NextRequest) {
  try {
    const denied = await moduleDeniedResponse("hospitals")
    if (denied) return denied
    const body = await request.json().catch(() => ({}))
    const action = String(body.action || "")
    const id = Number(body.id) || 0
    const visitId = Number(body.visit_id) || 0
    const guard = (family: TransactionFamily, act: TransactionAction) => authorizeTransaction(request, family, act)

    if (action === "settings") {
      const auth = await guard("hos_settings", "update")
      if (!auth.ok) return auth.response
      return ok(await saveHospitalSettings(body))
    }
    if (action === "lookup") {
      const auth = await guard("hos_settings", "update")
      if (!auth.ok) return auth.response
      if (!LOOKUP_KINDS.includes(String(body.kind))) return NextResponse.json({ error: "نوع التعريف غير معروف" }, { status: 400 })
      return ok(await saveLookup(String(body.kind), body))
    }
    if (action === "patient" || action === "patient_account") {
      const auth = await authorizeAnyTransaction(request, ["hos_patients", "hos_registration"], id ? "update" : "create")
      if (!auth.ok) return auth.response
      if (action === "patient_account") return ok(await createPatientAccount(id))
      return ok(await savePatient(body, auth.userId))
    }
    if (["reg_line", "reg_cancel", "reg_form", "visit_service"].includes(action)) {
      const auth = await guard("hos_registration", action === "reg_cancel" ? "delete" : action === "reg_form" && id ? "update" : "create")
      if (!auth.ok) return auth.response
      if (action === "reg_line") return ok(await addRegistrationLine(body, auth.userId, auth.branchId || null))
      if (action === "reg_cancel") { await cancelRegistration(visitId, String(body.reason || "")); return ok({ ok: true }) }
      if (action === "reg_form") return ok(await saveRegistration(body, auth.userId, auth.branchId || null))
      return ok({ id: await addVisitService(visitId, Number(body.service_id) || 0, Number(body.quantity) || 1, body.note || null, auth.userId) })
    }
    if (action === "checkout" || action === "invoice_cancel") {
      const auth = action === "checkout" ? await authorizeAnyTransaction(request, ["hos_billing", "hos_registration", "hos_inpatient"], "create") : await guard("hos_billing", "delete")
      if (!auth.ok) return auth.response
      if (action === "checkout") return ok(await checkout(request, visitId, body, auth.userId))
      await cancelInvoice(request, id, auth.userId)
      return ok({ ok: true })
    }
    if (["visit_notes", "visit_status", "diagnoses", "lab_order", "radiology_order", "order_cancel", "prescription", "clinical_service"].includes(action)) {
      const auth = await guard("hos_clinical", action === "order_cancel" ? "delete" : "create")
      if (!auth.ok) return auth.response
      const mine = await doctorForUser(auth.userId)
      if (action === "visit_notes") { await saveVisitNotes(visitId, body); return ok({ ok: true }) }
      if (action === "visit_status") { await setVisitStatus(visitId, String(body.status || "")); return ok({ ok: true }) }
      if (action === "diagnoses") { await saveDiagnoses(visitId, body.lines); return ok({ ok: true }) }
      if (action === "lab_order") return ok(await orderLab(visitId, body, auth.userId, mine?.id ?? null))
      if (action === "radiology_order") return ok(await orderRadiology(visitId, body, auth.userId, mine?.id ?? null))
      if (action === "prescription") return ok(await savePrescription(visitId, body, auth.userId, mine?.id ?? null))
      if (action === "clinical_service") return ok({ id: await addVisitService(visitId, Number(body.service_id) || 0, Number(body.quantity) || 1, body.note || null, auth.userId) })
      await cancelOrder(body.kind, id)
      return ok({ ok: true })
    }
    if (action === "vitals") {
      const auth = await authorizeAnyTransaction(request, ["hos_nursing", "hos_clinical"], "create")
      if (!auth.ok) return auth.response
      await addVitals(visitId, body, auth.userId)
      return ok({ ok: true })
    }
    if (action === "ack" || action === "nurse_note") {
      const auth = await guard("hos_nursing", "create")
      if (!auth.ok) return auth.response
      if (action === "ack") return ok(await ackOrders(body, auth.userId))
      await addNurseNote(visitId, String(body.note || ""), auth.userId)
      return ok({ ok: true })
    }
    if (action === "lab_collect" || action === "lab_results") {
      const auth = await guard("hos_lab", "update")
      if (!auth.ok) return auth.response
      if (action === "lab_collect") { await collectLabOrder(id); return ok({ ok: true }) }
      return ok(await saveLabResults(id, body, auth.userId))
    }
    if (action === "radiology_report") {
      const auth = await guard("hos_radiology", "update")
      if (!auth.ok) return auth.response
      return ok(await saveRadiologyReport(id, body, auth.userId))
    }
    if (["admit", "bed_transfer", "discharge", "admission_cancel", "bed_status"].includes(action)) {
      const act: TransactionAction = action === "admit" ? "create" : action === "admission_cancel" ? "delete" : "update"
      const auth = await guard("hos_inpatient", act)
      if (!auth.ok) return auth.response
      if (action === "admit") return ok(await admitPatient(body, auth.userId, auth.branchId || null))
      if (action === "bed_transfer") return ok(await transferBed(id, body, auth.userId))
      if (action === "discharge") return ok(await dischargePatient(id, body, auth.userId))
      if (action === "admission_cancel") return ok(await cancelAdmission(id, String(body.reason || "")))
      await setBedStatus(id, String(body.status || ""))
      return ok({ ok: true })
    }
    if (action === "mar") {
      const auth = await authorizeAnyTransaction(request, ["hos_nursing", "hos_inpatient"], "create")
      if (!auth.ok) return auth.response
      return ok(await recordMar(id, body, auth.userId))
    }
    if (action === "dispense" || action === "dispense_return") {
      const auth = await guard("hos_pharmacy", action === "dispense" ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "dispense") return ok(await dispenseDrugs(body, auth.userId))
      return ok(await returnDispense(id, Number(body.quantity) || 0))
    }
    return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })
  } catch (error) {
    return failure(error, "تعذر حفظ بيانات المستشفى")
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const denied = await moduleDeniedResponse("hospitals")
    if (denied) return denied
    const params = request.nextUrl.searchParams
    const kind = params.get("kind") || ""
    const id = Number(params.get("id")) || 0
    if (kind === "lookup") {
      const auth = await authorizeTransaction(request, "hos_settings", "update")
      if (!auth.ok) return auth.response
      await deleteLookup(String(params.get("type") || ""), id)
      return ok({ ok: true })
    }
    if (kind === "visit_service") {
      const auth = await authorizeAnyTransaction(request, ["hos_registration", "hos_clinical"], "delete")
      if (!auth.ok) return auth.response
      await removeVisitService(id)
      return ok({ ok: true })
    }
    return NextResponse.json({ error: "طلب غير معروف" }, { status: 400 })
  } catch (error) {
    return failure(error, "تعذر الحذف")
  }
}
