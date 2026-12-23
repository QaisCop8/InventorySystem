import { NextResponse, type NextRequest } from "next/server"
import sql from "@/lib/database"
import { moduleDeniedResponse } from "@/lib/company-modules"
import { authorizeAnyTransaction, authorizeTransaction } from "@/lib/transaction-permissions"
import type { TransactionAction, TransactionFamily } from "@/lib/transaction-permission-definitions"
import {
  createPatientAccount, deleteLookup, doctorForUser, nurseForUser, settingsOptions, HospitalError, listPatients, loadPatient, loadSetup, LOOKUP_KINDS, saveHospitalSettings, saveLookup, savePatient, saveSpecialPrices, specialPriceList, type PriceItemKind, type PriceOwnerKind,
} from "@/lib/hospitals"
import {
  ackOrders, addNurseNote, addRegistrationLine, addVisitService, addVitals, cancelOrder, cancelRegistration, collectLabOrder, doctorQueue, findRegistration, labWorklist,
  loadVisit, nurseStation, orderLab, orderRadiology, patientDay, patientHistory, radiologyWorklist, registrationDay, registrationDefaults, registrationForm,
  registrationFormList, removeVisitService, saveDiagnoses, saveLabResults, savePrescription, saveRadiologyReport, saveRegistration, saveVisitNotes, setVisitStatus,
} from "@/lib/hospital-visits"
import {
  admitPatient, bedBoard, cancelAdmission, returnToSection, dischargePatient, forcedExit, leavingPatients, updateAdmission, dispenseDrugs, drugPrice, listAdmissions, loadAdmission, pharmacyQueue, recordMar, returnDispense,
  setBedStatus, transferBed, visitDispenses,
} from "@/lib/hospital-inpatient"
import {
  appointmentsDay, assignErDoctor, bookAppointment, checkInAppointment, DANGER_SIGNS, emergencyBoard, ESI_TARGET_MIN, freeSlots, listSurgeries, loadSurgery,
  registerEmergency, retriage, saveOperativeNote, scheduleSurgery, setAppointmentStatus, setSurgeryStatus, surgeryBoard,
} from "@/lib/hospital-scheduling"
import * as Care from "@/lib/hospital-care"
import * as Dev from "@/lib/hospital-devices"
import * as Safety from "@/lib/hospital-safety"
import * as Qual from "@/lib/hospital-quality"
import * as Rep from "@/lib/hospital-reports"
import * as Sup from "@/lib/hospital-support"
import * as Ward from "@/lib/hospital-ward-stock"
import { getSmsSettings, logSms, sendSmsRaw } from "@/lib/sms"
import * as DocFees from "@/lib/hospital-doctor-fees"
import { cancelInvoice, checkout, defaultCashAccount, listInvoices, listPayments, paymentPrint, visitBillingState } from "@/lib/hospital-billing"

export const dynamic = "force-dynamic"

// المستشفيات (lib/hospitals.ts، lib/hospital-visits.ts، lib/hospital-billing.ts)
// GET ?view=setup|patients&search|patient&id|reg-day&date|patient-day&id&date|reg-form&id|reg-form-list&date|reg-find&no|reg-defaults&id
//     |history&id&exclude|billing-state&id|invoices&from&to&status|payments&from&to|payment-print&id|me|doctor-queue&date&status&doctor_id
//     |visit&id|nurse-station&date&department_id|lab-worklist&status&date|radiology-worklist&status&date
//     |bed-board|admissions&status&search&from&to|admission&id|pharmacy-queue&date&pending&search|dispenses&id(visit)|drug-price&id
//     |blood-board|blood-units&status&component_id&search|donors&search|blood-compatible&id(request)|pregnancies&status&search|pregnancy&id
//     |dialysis-day&date|dialysis-plans&all|dialysis-history&id(patient)|rehab-plans&status&search|rehab-plan&id|rehab-kpis&from&to
//     |cssd-board|cssd-recall&id(cycle)|deaths&status&search|death&id|mortuary|waiting&status&kind&specialty_id&search|waiting-contacts&id
//     |survey-candidates&days|survey-results&from&to
//     |appointments&date&doctor_id|free-slots&doctor_id&date&duration|er-board&closed|surgery-board&date|surgeries&from&to&status|surgery&id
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
      const auth = await any(["hos_settings", "hos_patients", "hos_registration", "hos_clinical", "hos_nursing", "hos_lab", "hos_radiology", "hos_billing", "hos_inpatient", "hos_pharmacy", "hos_appointments", "hos_emergency", "hos_surgery", "hos_blood_bank", "hos_maternity", "hos_dialysis", "hos_rehab", "hos_cssd", "hos_deaths", "hos_waiting_list", "hos_surveys", "hos_reports", "hos_quality", "hos_consents", "hos_admissions_office"])
      if (!auth.ok) return auth.response
      return ok(await loadSetup())
    }
    if (view === "dashboard" || view === "report") {
      const auth = await any(["hos_reports"])
      if (!auth.ok) return auth.response
      if (view === "dashboard") return ok(await Rep.hospitalDashboard())
      return ok({ rows: await Rep.hospitalReport(String(params.get("report") || ""), params.get("from"), params.get("to")) })
    }
    if (view === "doctor-fees" || view === "doctor-fee-rules") {
      const auth = await any(["hos_settings"])
      if (!auth.ok) return auth.response
      if (view === "doctor-fee-rules") return ok({ rows: await DocFees.doctorFeeRules(Number(params.get("doctor_id")) || 0, params.get("kind") || "service") })
      return ok(await DocFees.doctorFeesOverview())
    }
    if (view === "doctor-fees-report") {
      const auth = await any(["hos_reports"])
      if (!auth.ok) return auth.response
      const end = String(params.get("to") || "").slice(0, 10) || new Date().toISOString().slice(0, 10)
      const start = String(params.get("from") || "").slice(0, 10) || `${end.slice(0, 8)}01`
      return ok({ rows: await DocFees.doctorFeesReport(params.get("mode") === "total" ? "total" : "detail", start, end, Number(params.get("doctor_id")) || null) })
    }
    if (view === "special-prices") {
      const auth = await any(["hos_settings"])
      if (!auth.ok) return auth.response
      return ok({ rows: await specialPriceList(params.get("owner_kind") as PriceOwnerKind, Number(params.get("owner_id")) || 0, params.get("kind") as PriceItemKind) })
    }
    if (view === "settings-options") {
      const auth = await any(["hos_settings"])
      if (!auth.ok) return auth.response
      return ok(await settingsOptions())
    }
    if (view === "me") {
      const auth = await any(["hos_clinical", "hos_nursing", "hos_registration"])
      if (!auth.ok) return auth.response
      // other_day: صلاحية «التسجيل والإضافة في يوم سابق أو لاحق»
      const otherDay = (await authorizeTransaction(request, "hos_registration", "post")).ok
      return ok({ user_id: String(auth.userId), doctor: await doctorForUser(auth.userId), nurse: await nurseForUser(auth.userId), other_day: otherDay })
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
      if (view === "reg-defaults") return ok(await registrationDefaults(id, date || null))
      return ok(await patientHistory(id, Number(params.get("exclude")) || null))
    }
    if (["billing-state", "invoices", "payments", "payment-print", "payment-users", "cash-default"].includes(view)) {
      const auth = view === "billing-state" || view === "payment-print" || view === "cash-default" ? await any(["hos_billing", "hos_registration", "hos_inpatient", "hos_admissions_office"])
        : view === "payments" || view === "payment-users" ? await any(["hos_billing", "hos_registration"]) : await need("hos_billing")
      if (!auth.ok) return auth.response
      if (view === "cash-default") return ok(await defaultCashAccount(String(auth.userId), Number(request.headers.get("x-branch-id")) || null))
      if (view === "billing-state") return ok(await visitBillingState(id, params.get("mine") === "1" ? String(auth.userId) : null))
      if (view === "invoices") return ok({ rows: await listInvoices({ from: params.get("from"), to: params.get("to"), status: params.get("status"), patientId: Number(params.get("patient_id")) || null }) })
      if (view === "payments") return ok({ rows: await listPayments({ from: params.get("from"), to: params.get("to") }) })
      if (view === "payment-users") return ok({ rows: await sql`SELECT user_id::text AS id, COALESCE(NULLIF(full_name, ''), username, email) AS name FROM user_settings WHERE is_active ORDER BY 2` })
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
    if (view === "admissions-leaving") {
      const auth = await any(["hos_admissions_office", "hos_billing", "hos_registration"])
      if (!auth.ok) return auth.response
      return ok({ rows: await leavingPatients() })
    }
    if (view === "bed-board" || view === "admissions" || view === "admission") {
      const auth = view === "bed-board" ? await any(["hos_inpatient", "hos_nursing", "hos_admissions_office"]) : await any(["hos_inpatient", "hos_nursing", "hos_clinical", "hos_admissions_office"])
      if (!auth.ok) return auth.response
      if (view === "bed-board") return ok(await bedBoard())
      if (view === "admission") return ok(await loadAdmission(id))
      return ok({ rows: await listAdmissions({ status: params.get("status"), search: params.get("search"), from: params.get("from"), to: params.get("to") }) })
    }
    if (["ward-shortages", "ward-alerts", "stock-templates", "stock-template", "stock-requests", "stock-request", "department-stock"].includes(view)) {
      const auth = view === "stock-templates" || view === "stock-template" ? await any(["hos_ward_stock", "hos_settings"])
        : view === "department-stock" ? await need("hos_ward_stock") : await any(["hos_ward_stock", "hos_pharmacy", "hos_nursing"])
      if (!auth.ok) return auth.response
      if (view === "ward-shortages") return ok(await Ward.wardShortages(Number(params.get("department_id")) || null))
      if (view === "ward-alerts") return ok(await Ward.wardStockAlerts())
      if (view === "stock-templates") return ok({ rows: await Ward.listStockTemplates() })
      if (view === "stock-template") return ok(await Ward.loadStockTemplate(id))
      if (view === "stock-request") return ok(await Ward.loadStockRequest(id))
      if (view === "department-stock") return ok(await Ward.departmentStock(id))
      return ok({ rows: await Ward.listStockRequests({ status: params.get("status"), from: params.get("from"), to: params.get("to"), supplier: params.get("supplier") }) })
    }
    if (view === "pharmacy-queue" || view === "dispenses" || view === "drug-price") {
      const auth = view === "dispenses" ? await any(["hos_pharmacy", "hos_inpatient", "hos_clinical"]) : await need("hos_pharmacy")
      if (!auth.ok) return auth.response
      if (view === "dispenses") return ok({ rows: await visitDispenses(id) })
      if (view === "drug-price") return ok({ price: await drugPrice(id) })
      return ok({ rows: await pharmacyQueue({ date: params.get("date"), pending: params.get("pending") === "1", search: params.get("search") }) })
    }
    if (view === "appointments" || view === "free-slots") {
      const auth = await any(["hos_appointments", "hos_registration"])
      if (!auth.ok) return auth.response
      if (view === "free-slots") return ok({ slots: await freeSlots(Number(params.get("doctor_id")) || 0, date, Number(params.get("duration")) || null) })
      return ok(await appointmentsDay(date, Number(params.get("doctor_id")) || null))
    }
    if (view === "er-board") {
      const auth = await any(["hos_emergency", "hos_clinical", "hos_nursing"])
      if (!auth.ok) return auth.response
      return ok({ rows: await emergencyBoard(params.get("closed") === "1"), danger_signs: DANGER_SIGNS, targets: ESI_TARGET_MIN })
    }
    if (view === "surgery-board" || view === "surgeries" || view === "surgery") {
      const auth = await any(["hos_surgery", "hos_inpatient", "hos_clinical"])
      if (!auth.ok) return auth.response
      if (view === "surgery") return ok(await loadSurgery(id))
      if (view === "surgeries") return ok({ rows: await listSurgeries({ from: params.get("from"), to: params.get("to"), status: params.get("status"), patientId: Number(params.get("patient_id")) || null }) })
      return ok(await surgeryBoard(date))
    }
    if (["blood-board", "blood-units", "donors", "blood-compatible"].includes(view)) {
      const auth = view === "blood-board" ? await any(["hos_blood_bank", "hos_clinical", "hos_inpatient"]) : await need("hos_blood_bank")
      if (!auth.ok) return auth.response
      if (view === "blood-board") return ok(await Care.bloodBoard())
      if (view === "donors") return ok({ rows: await Care.listDonors(params.get("search")) })
      if (view === "blood-compatible") return ok(await Care.compatibleUnits(id))
      return ok({ rows: await Care.listBloodUnits({ status: params.get("status"), componentId: Number(params.get("component_id")) || null, search: params.get("search") }) })
    }
    if (view === "pregnancies" || view === "pregnancy") {
      const auth = await any(["hos_maternity", "hos_clinical"])
      if (!auth.ok) return auth.response
      if (view === "pregnancy") return ok(await Care.loadPregnancy(id))
      return ok({ rows: await Care.listPregnancies({ status: params.get("status"), search: params.get("search") }) })
    }
    if (["dialysis-day", "dialysis-plans", "dialysis-history"].includes(view)) {
      const auth = await any(["hos_dialysis", "hos_clinical"])
      if (!auth.ok) return auth.response
      if (view === "dialysis-day") return ok(await Care.dialysisDay(date))
      if (view === "dialysis-history") return ok({ rows: await Care.dialysisHistory(id) })
      return ok({ rows: await Care.listDialysisPlans(params.get("all") !== "1") })
    }
    if (["rehab-plans", "rehab-plan", "rehab-kpis"].includes(view)) {
      const auth = await any(["hos_rehab", "hos_clinical"])
      if (!auth.ok) return auth.response
      if (view === "rehab-plan") return ok(await Care.loadRehabPlan(id))
      if (view === "rehab-kpis") return ok(await Care.rehabKpis(params.get("from"), params.get("to")))
      return ok({ rows: await Care.listRehabPlans({ status: params.get("status"), search: params.get("search") }) })
    }
    if (view === "cssd-board" || view === "cssd-recall") {
      const auth = await any(["hos_cssd", "hos_surgery"])
      if (!auth.ok) return auth.response
      return ok(view === "cssd-board" ? await Sup.cssdBoard() : { rows: await Sup.cssdRecall(id) })
    }
    if (view === "deaths" || view === "death" || view === "mortuary") {
      const auth = await any(["hos_deaths"])
      if (!auth.ok) return auth.response
      if (view === "death") return ok(await Sup.loadDeath(id))
      if (view === "mortuary") return ok({ rows: await Sup.mortuaryBoard() })
      return ok({ rows: await Sup.listDeaths({ status: params.get("status"), search: params.get("search") }) })
    }
    if (view === "waiting" || view === "waiting-contacts") {
      const auth = await any(["hos_waiting_list", "hos_surgery", "hos_clinical"])
      if (!auth.ok) return auth.response
      if (view === "waiting-contacts") return ok({ rows: await Sup.waitingContacts(id) })
      return ok(await Sup.listWaiting({ status: params.get("status"), kind: params.get("kind"), specialtyId: Number(params.get("specialty_id")) || null, search: params.get("search") }))
    }
    if (view === "survey-candidates" || view === "survey-results") {
      const auth = await need("hos_surveys")
      if (!auth.ok) return auth.response
      if (view === "survey-candidates") return ok({ rows: await Sup.surveyCandidates(Number(params.get("days")) || 7) })
      return ok(await Sup.surveyResults(params.get("from"), params.get("to")))
    }
    if (view === "allergies") {
      const auth = await any(["hos_clinical", "hos_nursing", "hos_patients", "hos_registration", "hos_pharmacy"])
      if (!auth.ok) return auth.response
      const [rows, suggestions] = await Promise.all([Safety.patientAllergies(id), Safety.allergenSuggestions()])
      return ok({ rows, suggestions })
    }
    if (view === "rx-alerts") {
      const auth = await any(["hos_clinical", "hos_pharmacy", "hos_nursing"])
      if (!auth.ok) return auth.response
      return ok({ rows: await Safety.prescriptionAlerts(id) })
    }
    if (view === "drug-safety") {
      const auth = await any(["hos_settings"])
      if (!auth.ok) return auth.response
      return ok(await Safety.drugSafetyData(params.get("q")))
    }
    if (view === "ews") {
      const auth = await any(["hos_nursing", "hos_clinical", "hos_inpatient"])
      if (!auth.ok) return auth.response
      return ok({ rows: await Safety.earlyWarningBoard(params.get("acked") === "1") })
    }
    if (view === "device-codes" || view === "device-messages") {
      const auth = await any(["hos_settings", "hos_lab", "hos_radiology"])
      if (!auth.ok) return auth.response
      if (view === "device-codes") return ok({ rows: await Dev.deviceCodes(id) })
      return ok({ rows: await Dev.deviceMessages({ deviceId: id || null, status: params.get("status") }) })
    }
    if (view === "quality-kpis") {
      const auth = await need("hos_quality", "view")
      if (!auth.ok) return auth.response
      return ok(await Qual.qualityKpis(params.get("from"), params.get("to")))
    }
    if (view === "incidents" || view === "incident") {
      const auth = await any(["hos_quality"])
      if (!auth.ok) return auth.response
      const manager = (await authorizeTransaction(request, "hos_quality", "update")).ok
      if (view === "incident") return ok({ ...(await Qual.loadIncident(id, auth.userId, manager)), manager })
      const filters = Object.fromEntries(["status", "kind", "category", "from", "to"].map((key) => [key, params.get(key)]))
      return ok({ ...(await Qual.listIncidents(filters, auth.userId, manager)), manager })
    }
    if (view === "consents" || view === "consent") {
      const auth = await any(["hos_consents", "hos_surgery", "hos_inpatient"])
      if (!auth.ok) return auth.response
      if (view === "consent") return ok(await Qual.loadConsent(id))
      return ok({ rows: await Qual.listConsents({ patientId: Number(params.get("patient_id")) || null, surgeryId: Number(params.get("surgery_id")) || null,
        admissionId: Number(params.get("admission_id")) || null, from: params.get("from"), to: params.get("to") }) })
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

    if (action === "stock_template_save") {
      const auth = await guard("hos_settings", "update")
      if (!auth.ok) return auth.response
      return ok(await Ward.saveStockTemplate(body, auth.userId))
    }
    if (action === "ward_refill") {
      // صرف النواقص: الصيدلي (صلاحية الصيدلية) أو صاحب صلاحية «مستودعات الأقسام — تعديل»
      const auth = await authorizeAnyTransaction(request, ["hos_ward_stock", "hos_pharmacy"], "update")
      if (!auth.ok) return auth.response
      return ok(await Ward.sendRefill(body, auth.userId))
    }
    if (["stock_request", "stock_request_send", "stock_request_reject", "stock_request_cancel"].includes(action)) {
      // الطلب بصلاحية «مستودعات الأقسام — إضافة» (من محطة التمريض)؛ التجهيز والرفض أيضاً للصيدلي إن كان الطلب موجهاً للصيدلية
      let auth = await guard("hos_ward_stock", action === "stock_request" ? "create" : action === "stock_request_send" ? "update" : "delete")
      if (!auth.ok && action !== "stock_request" && action !== "stock_request_cancel") {
        const [row] = (await sql`SELECT supplier_department_id FROM hos_stock_requests WHERE id = ${id}`) as any[]
        if (row && row.supplier_department_id == null) {
          const pharmacist = await guard("hos_pharmacy", "update")
          if (pharmacist.ok) auth = pharmacist
        }
      }
      if (!auth.ok) return auth.response
      if (action === "stock_request") return ok(await Ward.createStockRequest(body, auth.userId))
      if (action === "stock_request_send") return ok(await Ward.sendStockRequest(id, body, auth.userId))
      return ok(await Ward.closeStockRequest(id, action === "stock_request_reject" ? "rejected" : "cancelled", String(body.reason || ""), auth.userId))
    }
    if (action === "settings") {
      const auth = await guard("hos_settings", "update")
      if (!auth.ok) return auth.response
      return ok(await saveHospitalSettings(body))
    }
    if (action === "rx_check") {
      const auth = await guard("hos_clinical", "create")
      if (!auth.ok) return auth.response
      return ok({ alerts: await Safety.checkPrescription(Number(body.visit_id) || 0, body.items) })
    }
    if (action === "allergy_save" || action === "allergy_delete") {
      const auth = await authorizeAnyTransaction(request, ["hos_clinical", "hos_nursing", "hos_patients"], action === "allergy_save" ? "create" : "delete")
      if (!auth.ok) return auth.response
      if (action === "allergy_save") return ok(await Safety.saveAllergy(body, auth.userId))
      await Safety.deleteAllergy(id)
      return ok({ ok: true })
    }
    if (action === "ews_ack") {
      const auth = await authorizeAnyTransaction(request, ["hos_nursing", "hos_clinical"], "create")
      if (!auth.ok) return auth.response
      return ok(await Safety.ackEarlyWarning(id, body.action_taken, auth.userId))
    }
    if (["drug_generic", "allergy_class", "allergy_class_delete", "interaction", "interaction_delete"].includes(action)) {
      const auth = await guard("hos_settings", "update")
      if (!auth.ok) return auth.response
      if (action === "drug_generic") return ok(await Safety.saveDrugGeneric(id, body.generic_name))
      if (action === "allergy_class") return ok(await Safety.saveAllergyClass(body))
      if (action === "interaction") return ok(await Safety.saveInteraction(body))
      if (action === "allergy_class_delete") await Safety.deleteAllergyClass(id)
      else await Safety.deleteInteraction(id)
      return ok({ ok: true })
    }
    if (["device_key", "device_key_revoke", "device_codes"].includes(action)) {
      const auth = await guard("hos_settings", "update")
      if (!auth.ok) return auth.response
      if (action === "device_key") return ok(await Dev.generateDeviceKey(id))
      if (action === "device_key_revoke") { await Dev.revokeDeviceKey(id); return ok({ ok: true }) }
      return ok(await Dev.saveDeviceCodes(id, body.lines))
    }
    if (action === "incident") {
      const auth = await guard("hos_quality", "create")
      if (!auth.ok) return auth.response
      return ok(await Qual.reportIncident(body, auth.userId))
    }
    if (action === "incident_note") {
      const auth = await authorizeAnyTransaction(request, ["hos_quality"], "access")
      if (!auth.ok) return auth.response
      const manager = (await authorizeTransaction(request, "hos_quality", "update")).ok
      await Qual.addIncidentNote(id, String(body.note || ""), auth.userId, manager)
      return ok({ ok: true })
    }
    if (["incident_update", "incident_action", "incident_action_done"].includes(action)) {
      const auth = await guard("hos_quality", "update")
      if (!auth.ok) return auth.response
      if (action === "incident_update") await Qual.updateIncident(id, body, auth.userId)
      else if (action === "incident_action") await Qual.addIncidentAction(id, body, auth.userId)
      else await Qual.completeIncidentAction(id)
      return ok({ ok: true })
    }
    if (action === "consent_preview" || action === "consent_sign") {
      const auth = await guard("hos_consents", "create")
      if (!auth.ok) return auth.response
      return ok(action === "consent_preview" ? await Qual.previewConsent(body) : await Qual.signConsent(body, auth.userId))
    }
    if (action === "consent_revoke") {
      const auth = await guard("hos_consents", "update")
      if (!auth.ok) return auth.response
      await Qual.revokeConsent(id, String(body.reason || ""))
      return ok({ ok: true })
    }
    if (action === "doctor_fee_settings" || action === "doctor_fee_setup") {
      const auth = await guard("hos_settings", "update")
      if (!auth.ok) return auth.response
      return ok(action === "doctor_fee_settings" ? await DocFees.saveDoctorFeeSettings(body) : await DocFees.saveDoctorFeeSetup(body, auth.userId))
    }
    if (action === "special_prices") {
      const auth = await guard("hos_settings", "update")
      if (!auth.ok) return auth.response
      return ok(await saveSpecialPrices(body.owner_kind as PriceOwnerKind, Number(body.owner_id) || 0, body.kind as PriceItemKind, body.rows, auth.userId))
    }
    if (action === "lookup") {
      const auth = await guard("hos_settings", "update")
      if (!auth.ok) return auth.response
      // lookup_kind = نوع التعريف؛ body.kind يبقى لحقل «النوع» نفسه (الأقسام، مكونات الدم، أسئلة الاستبيان)
      const lookupKind = String(body.lookup_kind ?? body.kind)
      if (!LOOKUP_KINDS.includes(lookupKind)) return NextResponse.json({ error: "نوع التعريف غير معروف" }, { status: 400 })
      return ok(await saveLookup(lookupKind, body))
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
      // تاريخ غير اليوم (تسجيل/إضافة جديدة) يحتاج صلاحية «التسجيل والإضافة في يوم سابق أو لاحق»
      let visitDate: string | null = null
      const wanted = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || "")) ? String(body.date) : null
      if (wanted && (action === "reg_line" || (action === "reg_form" && !id))) {
        const [diff] = (await sql`SELECT ${wanted}::date <> CURRENT_DATE AS other`) as any[]
        if (diff?.other) {
          const other = await guard("hos_registration", "post")
          if (!other.ok) return other.response
          visitDate = wanted
        }
      }
      if (action === "reg_line") return ok(await addRegistrationLine(body, auth.userId, auth.branchId || null, visitDate))
      if (action === "reg_cancel") { await cancelRegistration(visitId, String(body.reason || "")); return ok({ ok: true }) }
      if (action === "reg_form") return ok(await saveRegistration(body, auth.userId, auth.branchId || null, visitDate))
      return ok({ id: await addVisitService(visitId, Number(body.service_id) || 0, Number(body.quantity) || 1, body.note || null, auth.userId) })
    }
    if (action === "checkout" || action === "invoice_cancel") {
      const auth = action === "checkout" ? await authorizeAnyTransaction(request, ["hos_billing", "hos_registration", "hos_inpatient", "hos_admissions_office"], "create") : await guard("hos_billing", "delete")
      if (!auth.ok) return auth.response
      if (action === "checkout") return ok(await checkout(request, visitId, body, auth.userId))
      await cancelInvoice(request, id, auth.userId)
      return ok({ ok: true })
    }
    if (["visit_notes", "visit_status", "diagnoses", "lab_order", "radiology_order", "order_cancel", "prescription"].includes(action)) {
      const auth = await guard("hos_clinical", action === "order_cancel" ? "delete" : "create")
      if (!auth.ok) return auth.response
      const mine = await doctorForUser(auth.userId)
      if (action === "visit_notes") { await saveVisitNotes(visitId, body); return ok({ ok: true }) }
      if (action === "visit_status") { await setVisitStatus(visitId, String(body.status || "")); return ok({ ok: true }) }
      if (action === "diagnoses") { await saveDiagnoses(visitId, body.lines); return ok({ ok: true }) }
      if (action === "lab_order") return ok(await orderLab(visitId, body, auth.userId, mine?.id ?? null))
      if (action === "radiology_order") return ok(await orderRadiology(visitId, body, auth.userId, mine?.id ?? null))
      if (action === "prescription") return ok(await savePrescription(visitId, body, auth.userId, mine?.id ?? null))
      await cancelOrder(body.kind, id)
      return ok({ ok: true })
    }
    if (action === "clinical_service") {
      // الطبيب أو الممرض (تغيير جرح، تركيب كانيولا...) من الخدمات المعرّفة
      const auth = await authorizeAnyTransaction(request, ["hos_clinical", "hos_nursing"], "create")
      if (!auth.ok) return auth.response
      return ok({ id: await addVisitService(visitId, Number(body.service_id) || 0, Number(body.quantity) || 1, body.note || null, auth.userId) })
    }
    if (action === "vitals") {
      const auth = await authorizeAnyTransaction(request, ["hos_nursing", "hos_clinical"], "create")
      if (!auth.ok) return auth.response
      return ok({ ok: true, ...(await addVitals(visitId, body, auth.userId)) })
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
    if (action === "admit" || action === "admission_update") {
      const auth = await authorizeAnyTransaction(request, ["hos_inpatient", "hos_admissions_office"], action === "admit" ? "create" : "update")
      if (!auth.ok) return auth.response
      // صلاحية «مكتب الدخول — تعديل»: إعادة إدخال مريض منوَّم وتعديل تاريخ الدخول
      const officeUpdate = (await authorizeTransaction(request, "hos_admissions_office", "update")).ok
      if (action === "admit") return ok(await admitPatient(body, auth.userId, auth.branchId || null, officeUpdate))
      return ok(await updateAdmission(id, body, auth.userId, officeUpdate))
    }
    if (action === "return_to_section") {
      const auth = await authorizeAnyTransaction(request, ["hos_admissions_office", "hos_billing", "hos_inpatient"], "update")
      if (!auth.ok) return auth.response
      return ok(await returnToSection(id, body, auth.userId))
    }
    if (action === "forced_exit") {
      const auth = await guard("hos_admissions_office", "delete")
      if (!auth.ok) return auth.response
      return ok(await forcedExit(id, body, auth.userId))
    }
    if (["bed_transfer", "discharge", "admission_cancel", "bed_status"].includes(action)) {
      const act: TransactionAction = action === "admit" ? "create" : action === "admission_cancel" ? "delete" : "update"
      const auth = await guard("hos_inpatient", act)
      if (!auth.ok) return auth.response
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
    if (["appointment", "appointment_status", "appointment_checkin"].includes(action)) {
      const act: TransactionAction = action === "appointment" ? (id ? "update" : "create") : action === "appointment_checkin" ? "create" : "update"
      const auth = await authorizeAnyTransaction(request, ["hos_appointments", "hos_registration"], act)
      if (!auth.ok) return auth.response
      if (action === "appointment") return ok(await bookAppointment(body, auth.userId))
      if (action === "appointment_checkin") return ok(await checkInAppointment(id, auth.userId, auth.branchId || null))
      await setAppointmentStatus(id, String(body.status || ""), String(body.reason || ""))
      return ok({ ok: true })
    }
    if (["er_register", "er_retriage", "er_doctor"].includes(action)) {
      const auth = await guard("hos_emergency", action === "er_register" ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "er_register") return ok(await registerEmergency(body, auth.userId, auth.branchId || null))
      if (action === "er_retriage") await retriage(visitId, body, auth.userId)
      else await assignErDoctor(visitId, Number(body.doctor_id) || null)
      return ok({ ok: true })
    }
    if (["surgery", "surgery_status", "surgery_note"].includes(action)) {
      const act: TransactionAction = action === "surgery" ? (id ? "update" : "create") : body.status === "cancelled" ? "delete" : "update"
      const auth = await guard("hos_surgery", act)
      if (!auth.ok) return auth.response
      if (action === "surgery") return ok(await scheduleSurgery(body, auth.userId, auth.branchId || null))
      if (action === "surgery_status") return ok(await setSurgeryStatus(id, body, auth.userId))
      await saveOperativeNote(id, String(body.operative_note || ""))
      return ok({ ok: true })
    }
    if (action === "blood_request" || action === "blood_request_cancel") {
      const auth = await authorizeAnyTransaction(request, ["hos_blood_bank", "hos_clinical", "hos_inpatient"], action === "blood_request" ? "create" : "delete")
      if (!auth.ok) return auth.response
      if (action === "blood_request") return ok(await Care.createBloodRequest(body, auth.userId))
      await Care.cancelBloodRequest(id, String(body.reason || ""))
      return ok({ ok: true })
    }
    if (["donor", "donation", "blood_receive", "blood_screen", "blood_discard", "blood_issue"].includes(action)) {
      const act: TransactionAction = action === "blood_discard" ? "delete" : action === "donor" && id ? "update" : action === "blood_screen" || action === "blood_issue" ? "update" : "create"
      const auth = await guard("hos_blood_bank", act)
      if (!auth.ok) return auth.response
      if (action === "donor") return ok(await Care.saveDonor(body, auth.userId))
      if (action === "donation") return ok(await Care.recordDonation(body, auth.userId))
      if (action === "blood_issue") return ok(await Care.issueUnit(id, Number(body.unit_id) || 0, body, auth.userId))
      if (action === "blood_receive") await Care.receiveUnit(body, auth.userId)
      else if (action === "blood_screen") await Care.screenUnit(id, body, auth.userId)
      else await Care.discardUnit(id, String(body.reason || ""))
      return ok({ ok: true })
    }
    if (["pregnancy", "antenatal", "delivery", "pregnancy_close"].includes(action)) {
      const act: TransactionAction = action === "pregnancy" && id ? "update" : action === "pregnancy_close" ? "update" : "create"
      const auth = await guard("hos_maternity", act)
      if (!auth.ok) return auth.response
      if (action === "pregnancy") return ok(await Care.savePregnancy(body, auth.userId))
      if (action === "delivery") return ok(await Care.recordDelivery(id, body, auth.userId))
      if (action === "antenatal") await Care.addAntenatalVisit(id, body, auth.userId)
      else await Care.closePregnancy(id, String(body.reason || ""))
      return ok({ ok: true })
    }
    if (["dialysis_plan", "dialysis_generate", "dialysis_start", "dialysis_finish", "dialysis_mark"].includes(action)) {
      const act: TransactionAction = action === "dialysis_plan" ? (id ? "update" : "create") : action === "dialysis_generate" ? "create" : "update"
      const auth = await guard("hos_dialysis", act)
      if (!auth.ok) return auth.response
      if (action === "dialysis_plan") return ok(await Care.saveDialysisPlan(body, auth.userId))
      if (action === "dialysis_generate") return ok(await Care.generateDialysisWeek(String(body.from || ""), auth.userId))
      if (action === "dialysis_start") return ok(await Care.startDialysis(id, body, auth.userId, auth.branchId || null))
      if (action === "dialysis_finish") return ok(await Care.finishDialysis(id, body, auth.userId))
      await Care.markDialysis(id, String(body.status || ""), String(body.reason || ""))
      return ok({ ok: true })
    }
    if (["rehab_plan", "rehab_session", "rehab_close"].includes(action)) {
      const auth = await guard("hos_rehab", action === "rehab_close" ? "update" : "create")
      if (!auth.ok) return auth.response
      if (action === "rehab_plan") return ok(await Care.createRehabPlan(body, auth.userId, auth.branchId || null))
      if (action === "rehab_session") return ok(await Care.addRehabSession(id, body, auth.userId))
      await Care.closeRehabPlan(id, body)
      return ok({ ok: true })
    }
    if (["cssd_cycle", "cssd_bio", "cssd_issue", "cssd_return"].includes(action)) {
      const auth = await guard("hos_cssd", action === "cssd_cycle" ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "cssd_cycle") return ok(await Sup.runCssdCycle(body, auth.userId))
      if (action === "cssd_bio") return ok(await Sup.cssdBioResult(id, body.pass === true, auth.userId))
      if (action === "cssd_issue") await Sup.issueCssdSet(id, body, auth.userId)
      else await Sup.returnCssdSet(id, String(body.note || ""), auth.userId)
      return ok({ ok: true })
    }
    if (["death", "death_update", "death_finalize", "mortuary_receive", "mortuary_release"].includes(action)) {
      const auth = await guard("hos_deaths", action === "death" ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "death") return ok(await Sup.registerDeath(body, auth.userId))
      if (action === "death_update") await Sup.updateDeath(id, body)
      else if (action === "death_finalize") {
        // الاعتماد للطبيب المصدِّق، أو لمن له صلاحية «حذف» على الوفيات (اعتماد أي شهادة)
        const mine = await doctorForUser(auth.userId)
        const override = await authorizeTransaction(request, "hos_deaths", "delete")
        await Sup.finalizeDeath(id, auth.userId, mine?.id ?? null, override.ok)
      } else if (action === "mortuary_receive") await Sup.mortuaryReceive(id, Number(body.drawer_id) || 0, auth.userId)
      else await Sup.mortuaryRelease(id, body, auth.userId)
      return ok({ ok: true })
    }
    if (action === "waiting" || action === "waiting_action") {
      const auth = await guard("hos_waiting_list", action === "waiting" && !id ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "waiting") return ok(await Sup.saveWaiting(body, auth.userId))
      await Sup.waitingAction(id, body, auth.userId)
      return ok({ ok: true })
    }
    if (action === "survey_invite" || action === "survey_followup") {
      const auth = await guard("hos_surveys", action === "survey_invite" ? "create" : "update")
      if (!auth.ok) return auth.response
      if (action === "survey_followup") { await Sup.surveyFollowUp(id, String(body.note || ""), auth.userId); return ok({ ok: true }) }
      const invites = await Sup.createSurveyInvites(Array.isArray(body.visit_ids) ? body.visit_ids : [], auth.userId)
      const base = String(body.base_url || request.nextUrl.origin).replace(/\/+$/, "")
      const links = invites.map((invite) => ({ ...invite, url: `${base}/survey/${invite.token}`, sms: null as null | boolean }))
      if (body.send_sms) {
        const settings = await getSmsSettings()
        for (const link of links) {
          if (!link.phone) continue
          const message = `${link.full_name.split(" ")[0]}، نرجو تقييم زيارتك لنا: ${link.url}`
          const result = await sendSmsRaw(link.phone, message, settings)
          link.sms = result.sent
          await logSms({ docKey: "hospital_survey", mobile: link.phone, message, result, partyName: link.full_name, userId: auth.userId }).catch(() => {})
        }
      }
      return ok({ links })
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
    if (kind === "stock_template") {
      const auth = await authorizeTransaction(request, "hos_settings", "update")
      if (!auth.ok) return auth.response
      await Ward.deleteStockTemplate(id)
      return ok({ ok: true })
    }
    if (kind === "visit_service") {
      const auth = await authorizeAnyTransaction(request, ["hos_registration", "hos_clinical"], "delete")
      if (auth.ok) { await removeVisitService(id); return ok({ ok: true }) }
      // الممرض: خدماته غير المفوترة فقط
      const nurse = await authorizeTransaction(request, "hos_nursing", "delete")
      if (!nurse.ok) return auth.response
      await removeVisitService(id, String(nurse.userId))
      return ok({ ok: true })
    }
    return NextResponse.json({ error: "طلب غير معروف" }, { status: 400 })
  } catch (error) {
    return failure(error, "تعذر الحذف")
  }
}
