import sql from "@/lib/database"
import { ensureHospitalTables, HospitalError, isoDate, today } from "@/lib/hospitals"

// تقارير ولوحة المستشفى (المرحلة D1). الفواتير = hos_invoices غير الملغاة، والمقبوض = hos_payments التي لم يُلغَ سند قبضها.
const PAID = `COALESCE(h.status, 2) <> 3`

/** لوحة اليوم: العدادات، اتجاه 14 يوماً (الزيارات والمقبوض)، وإشغال الأجنحة */
export async function hospitalDashboard() {
  await ensureHospitalTables()
  const [counts] = (await sql.unsafe(`
    SELECT
      (SELECT COUNT(*)::int FROM hos_appointments WHERE appt_date = CURRENT_DATE AND status <> 'cancelled') AS appointments,
      (SELECT COUNT(*)::int FROM hos_visits WHERE visit_date = CURRENT_DATE AND kind = 'outpatient' AND status <> 'cancelled') AS outpatient_visits,
      (SELECT COUNT(*)::int FROM hos_visits WHERE visit_date = CURRENT_DATE AND kind = 'emergency' AND status <> 'cancelled') AS emergency_visits,
      (SELECT COUNT(*)::int FROM hos_visits WHERE visit_date = CURRENT_DATE AND status = 'waiting' AND kind <> 'inpatient') AS waiting,
      (SELECT COUNT(*)::int FROM hos_admissions WHERE status = 'admitted') AS inpatients,
      (SELECT COUNT(*)::int FROM hos_admissions WHERE admitted_at::date = CURRENT_DATE AND status <> 'cancelled') AS admitted_today,
      (SELECT COUNT(*)::int FROM hos_admissions WHERE discharged_at::date = CURRENT_DATE) AS discharged_today,
      (SELECT COUNT(*)::int FROM hos_beds WHERE is_active AND status = 'available') AS beds_free,
      (SELECT COUNT(*)::int FROM hos_beds WHERE is_active AND status = 'occupied') AS beds_occupied,
      (SELECT COUNT(*)::int FROM hos_beds WHERE is_active AND status IN ('cleaning', 'maintenance')) AS beds_unavailable,
      (SELECT COUNT(*)::int FROM hos_lab_orders WHERE status IN ('ordered', 'collected')) AS lab_pending,
      (SELECT COUNT(*)::int FROM hos_radiology_orders WHERE status IN ('ordered', 'performed')) AS radiology_pending,
      (SELECT COUNT(*)::int FROM hos_surgeries WHERE surg_date = CURRENT_DATE AND status <> 'cancelled') AS surgeries_today,
      (SELECT COUNT(*)::int FROM hos_waiting_list WHERE status IN ('waiting', 'scheduled') AND target_date < CURRENT_DATE) AS waiting_breaches,
      (SELECT COALESCE(SUM(pm.amount), 0)::float FROM hos_payments pm LEFT JOIN voucher_header_tbl h ON h.id = pm.receipt_id
        WHERE pm.created_at::date = CURRENT_DATE AND ${PAID}) AS collected_today,
      (SELECT COALESCE(SUM(gross - discount), 0)::float FROM hos_invoices WHERE created_at::date = CURRENT_DATE AND status = 'posted') AS billed_today
  `)) as any[]
  const trend = await sql.unsafe(`
    SELECT to_char(d, 'YYYY-MM-DD') AS day,
      (SELECT COUNT(*)::int FROM hos_visits v WHERE v.visit_date = d::date AND v.status <> 'cancelled' AND v.kind <> 'inpatient') AS visits,
      (SELECT COALESCE(SUM(pm.amount), 0)::float FROM hos_payments pm LEFT JOIN voucher_header_tbl h ON h.id = pm.receipt_id
        WHERE pm.created_at::date = d::date AND ${PAID}) AS collected
    FROM generate_series(CURRENT_DATE - 13, CURRENT_DATE, interval '1 day') d ORDER BY d`)
  const wards = await sql.unsafe(`
    SELECT w.id, w.name, COUNT(b.id)::int AS beds, COUNT(b.id) FILTER (WHERE b.status = 'occupied')::int AS occupied,
      COUNT(b.id) FILTER (WHERE b.status = 'available')::int AS free
    FROM hos_wards w JOIN hos_beds b ON b.ward_id = w.id AND b.is_active WHERE w.is_active GROUP BY w.id, w.name ORDER BY w.name`)
  return { counts, trend, wards }
}

const SOURCE_LABEL = `CASE l.source_type WHEN 'consultation' THEN 'كشفيات' WHEN 'service' THEN 'خدمات' WHEN 'lab' THEN 'مختبر' WHEN 'radiology' THEN 'أشعة'
  WHEN 'drug' THEN 'أدوية ومستهلكات' WHEN 'bed' THEN 'إقامة (أسرّة)' WHEN 'charge' THEN 'إجراءات أخرى' ELSE l.source_type END`

// كل تقرير: SQL بمعاملين $1 = من، $2 = إلى (تاريخ). الفترة شاملة لليومين.
const REPORTS: Record<string, string> = {
  "revenue-by-type": `
    SELECT ${SOURCE_LABEL} AS source, COUNT(*)::int AS lines, SUM(l.quantity)::float AS quantity, SUM(l.total)::float AS total
    FROM hos_invoice_lines l JOIN hos_invoices i ON i.id = l.invoice_id
    WHERE i.status = 'posted' AND i.created_at::date BETWEEN $1::date AND $2::date GROUP BY 1 ORDER BY total DESC`,
  "revenue-by-day": `
    SELECT to_char(i.created_at::date, 'YYYY-MM-DD') AS day, COUNT(*)::int AS invoices, SUM(i.gross)::float AS gross, SUM(i.discount)::float AS discount,
      SUM(i.gross - i.discount)::float AS net, SUM(i.insurance_share)::float AS insurance_share, SUM(i.patient_share)::float AS patient_share
    FROM hos_invoices i WHERE i.status = 'posted' AND i.created_at::date BETWEEN $1::date AND $2::date GROUP BY 1 ORDER BY 1`,
  "revenue-by-department": `
    SELECT COALESCE(dp.name, 'بلا قسم') AS department, COUNT(DISTINCT i.id)::int AS invoices, SUM(l.total)::float AS total
    FROM hos_invoice_lines l JOIN hos_invoices i ON i.id = l.invoice_id JOIN hos_visits v ON v.id = i.visit_id LEFT JOIN hos_departments dp ON dp.id = v.department_id
    WHERE i.status = 'posted' AND i.created_at::date BETWEEN $1::date AND $2::date GROUP BY 1 ORDER BY total DESC`,
  "doctor-activity": `
    SELECT d.name AS doctor_name, s.name AS specialty_name,
      (SELECT COUNT(*)::int FROM hos_visits v WHERE v.doctor_id = d.id AND v.kind = 'outpatient' AND NOT v.is_followup AND v.status <> 'cancelled' AND v.visit_date BETWEEN $1::date AND $2::date) AS new_visits,
      (SELECT COUNT(*)::int FROM hos_visits v WHERE v.doctor_id = d.id AND v.is_followup AND v.status <> 'cancelled' AND v.visit_date BETWEEN $1::date AND $2::date) AS followups,
      (SELECT COUNT(*)::int FROM hos_visits v WHERE v.doctor_id = d.id AND v.kind = 'emergency' AND v.status <> 'cancelled' AND v.visit_date BETWEEN $1::date AND $2::date) AS emergency,
      (SELECT COUNT(*)::int FROM hos_admissions a WHERE a.doctor_id = d.id AND a.status <> 'cancelled' AND a.admitted_at::date BETWEEN $1::date AND $2::date) AS admissions,
      (SELECT COUNT(*)::int FROM hos_surgeries sg WHERE sg.surgeon_id = d.id AND sg.status = 'done' AND sg.surg_date BETWEEN $1::date AND $2::date) AS surgeries,
      (SELECT COALESCE(SUM(l.total), 0)::float FROM hos_invoice_lines l JOIN hos_invoices i ON i.id = l.invoice_id JOIN hos_visits v ON v.id = i.visit_id
        WHERE v.doctor_id = d.id AND i.status = 'posted' AND i.created_at::date BETWEEN $1::date AND $2::date) AS revenue
    FROM hos_doctors d LEFT JOIN hos_specialties s ON s.id = d.specialty_id
    WHERE d.is_active OR EXISTS (SELECT 1 FROM hos_visits v WHERE v.doctor_id = d.id AND v.visit_date BETWEEN $1::date AND $2::date)
    ORDER BY revenue DESC, d.name`,
  census: `
    SELECT w.name AS ward_name, COUNT(*)::int AS admissions, COUNT(*) FILTER (WHERE a.status = 'discharged')::int AS discharged,
      COUNT(*) FILTER (WHERE a.discharge_type = 'death')::int AS deaths, COUNT(*) FILTER (WHERE a.discharge_type = 'against_advice')::int AS against_advice,
      ROUND(AVG(EXTRACT(EPOCH FROM (COALESCE(a.discharged_at, now()) - a.admitted_at)) / 86400)::numeric, 1)::float AS avg_stay_days
    FROM hos_admissions a LEFT JOIN hos_wards w ON w.id = a.ward_id
    WHERE a.status <> 'cancelled' AND a.admitted_at::date BETWEEN $1::date AND $2::date GROUP BY w.name ORDER BY admissions DESC`,
  cashier: `
    SELECT COALESCE(u.full_name, pm.insert_user) AS user_name, pm.method, COUNT(*)::int AS receipts, SUM(pm.amount)::float AS amount
    FROM hos_payments pm LEFT JOIN voucher_header_tbl h ON h.id = pm.receipt_id LEFT JOIN user_settings u ON u.user_id::text = pm.insert_user
    WHERE ${PAID} AND pm.created_at::date BETWEEN $1::date AND $2::date GROUP BY 1, 2 ORDER BY 1, 2`,
  insurance: `
    SELECT ins.name AS insurer_name, COUNT(*)::int AS invoices, SUM(i.gross - i.discount)::float AS net, SUM(i.insurance_share)::float AS insurance_share,
      SUM(i.patient_share)::float AS patient_share, ROUND(AVG(i.coverage_percent), 1)::float AS avg_coverage
    FROM hos_invoices i JOIN hos_insurers ins ON ins.id = i.insurer_id
    WHERE i.status = 'posted' AND i.created_at::date BETWEEN $1::date AND $2::date GROUP BY ins.name ORDER BY insurance_share DESC`,
  "lab-tests": `
    SELECT t.code, t.name, COUNT(i.id)::int AS tests, COUNT(i.id) FILTER (WHERE i.flag IN ('H', 'L'))::int AS abnormal,
      ROUND(AVG(EXTRACT(EPOCH FROM (i.resulted_at - o.ordered_at)) / 60) FILTER (WHERE i.resulted_at IS NOT NULL)::numeric, 0)::float AS avg_turnaround_min,
      SUM(i.price)::float AS amount
    FROM hos_lab_order_items i JOIN hos_lab_orders o ON o.id = i.lab_order_id JOIN hos_lab_tests t ON t.id = i.test_id
    WHERE o.status <> 'cancelled' AND o.ordered_at::date BETWEEN $1::date AND $2::date GROUP BY t.code, t.name ORDER BY tests DESC`,
  radiology: `
    SELECT e.code, e.name, e.modality, COUNT(o.id)::int AS exams, COUNT(o.id) FILTER (WHERE o.status = 'reported')::int AS reported,
      ROUND(AVG(EXTRACT(EPOCH FROM (o.reported_at - o.ordered_at)) / 60) FILTER (WHERE o.reported_at IS NOT NULL)::numeric, 0)::float AS avg_turnaround_min,
      SUM(o.price)::float AS amount
    FROM hos_radiology_orders o JOIN hos_radiology_exams e ON e.id = o.exam_id
    WHERE o.status <> 'cancelled' AND o.ordered_at::date BETWEEN $1::date AND $2::date GROUP BY e.code, e.name, e.modality ORDER BY exams DESC`,
  "drug-consumption": `
    SELECT d.item_name, SUM(d.quantity - d.returned_qty)::float AS quantity, SUM((d.quantity - d.returned_qty) * d.unit_price)::float AS amount,
      COUNT(DISTINCT d.visit_id)::int AS patients
    FROM hos_dispenses d WHERE d.created_at::date BETWEEN $1::date AND $2::date GROUP BY d.product_id, d.item_name
    HAVING SUM(d.quantity - d.returned_qty) > 0 ORDER BY quantity DESC`,
  diagnoses: `
    SELECT dg.code, dg.name, COUNT(*)::int AS cases, COUNT(DISTINCT v.patient_id)::int AS patients, COUNT(*) FILTER (WHERE vd.is_primary)::int AS primary_cases
    FROM hos_visit_diagnoses vd JOIN hos_diagnoses dg ON dg.id = vd.diagnosis_id JOIN hos_visits v ON v.id = vd.visit_id
    WHERE v.status <> 'cancelled' AND v.visit_date BETWEEN $1::date AND $2::date GROUP BY dg.code, dg.name ORDER BY cases DESC`,
  emergency: `
    SELECT t.esi, COUNT(*)::int AS visits,
      ROUND(AVG(EXTRACT(EPOCH FROM (t.seen_at - t.triaged_at)) / 60) FILTER (WHERE t.seen_at IS NOT NULL)::numeric, 1)::float AS avg_wait_min,
      COUNT(*) FILTER (WHERE t.seen_at IS NOT NULL AND EXTRACT(EPOCH FROM (t.seen_at - t.triaged_at)) / 60 >
        CASE t.esi WHEN 1 THEN 0 WHEN 2 THEN 10 WHEN 3 THEN 30 WHEN 4 THEN 60 ELSE 120 END)::int AS over_target,
      COUNT(*) FILTER (WHERE t.override_reason IS NOT NULL)::int AS overrides,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM hos_admissions a WHERE a.source_visit_id = v.id))::int AS admitted
    FROM hos_triage t JOIN hos_visits v ON v.id = t.visit_id
    WHERE v.status <> 'cancelled' AND t.triaged_at::date BETWEEN $1::date AND $2::date GROUP BY t.esi ORDER BY t.esi`,
}
export const HOSPITAL_REPORTS = Object.keys(REPORTS)

export async function hospitalReport(view: string, from: string | null, to: string | null) {
  await ensureHospitalTables()
  const query = REPORTS[view]
  if (!query) throw new HospitalError("تقرير غير معروف")
  const end = isoDate(to) || today()
  const start = isoDate(from) || `${end.slice(0, 8)}01`
  if (start > end) throw new HospitalError("تاريخ البداية بعد تاريخ النهاية")
  return sql.unsafe(query, [start, end])
}
