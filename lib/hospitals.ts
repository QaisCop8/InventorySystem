import sql, { withTenantTransaction } from "@/lib/database"
import { runSchemaOnce } from "@/lib/schema-once"
import { generateCustomerNumber } from "@/lib/number-generator"
import {
  ensureCustomerAccount, ensureCustomerCompatibilityColumns, resolveAccountType, resolveRequiredParentAccount, MissingParentAccountError,
} from "@/app/api/customers/_lib"

// المستشفيات — وحدة شركة (خطة: ~/.claude/plans/hospitals-noon.md، منقولة من مشروع E:\hospitals).
// المرحلة A: العيادات الخارجية — التعريفات، ملفات المرضى، التسجيل عند الطبيب، صفحة الطبيب، التمريض، المختبر والأشعة، الفوترة.
// الفوترة = فواتير مبيعات حقيقية (حصة المريض على حساب المريض/حساب ذمم المرضى، حصة التأمين على حساب شركة التأمين)
// والقبض = سندات قبض حقيقية. الأدوية أصناف من أصناف نون.

export class HospitalError extends Error {}

export const text = (value: unknown, max = 250) => String(value ?? "").trim().slice(0, max)
export const idOrNull = (value: unknown) => (Number(value) > 0 ? Number(value) : null)
export const numOrNull = (value: unknown) => (value === "" || value == null || !Number.isFinite(Number(value)) ? null : Number(value))
export const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
export const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : null)
export const today = () => new Date().toISOString().slice(0, 10)
/** وقت HH:MM صالح أو null */
export const hhmm = (value: unknown) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(value || "")); return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, "0")}:${m[2]}` : null }

export async function ensureHospitalTables() {
  return runSchemaOnce("lib/hospitals.ts#ensureHospitalTables", async () => {
    await sql`CREATE TABLE IF NOT EXISTS hos_settings (key VARCHAR(60) PRIMARY KEY, value JSONB NOT NULL DEFAULT '{}'::jsonb)`
    await sql`CREATE TABLE IF NOT EXISTS hos_counters (key VARCHAR(30) PRIMARY KEY, last_no INTEGER NOT NULL DEFAULT 0)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_departments (
        id SERIAL PRIMARY KEY, code VARCHAR(20), name VARCHAR(120) NOT NULL, kind VARCHAR(20) NOT NULL DEFAULT 'clinic',
        is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`CREATE TABLE IF NOT EXISTS hos_specialties (id SERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL UNIQUE, is_active BOOLEAN NOT NULL DEFAULT true)`
    // الطبيب مرتبط بمستخدم نون (صفحة الطبيب تعرض مرضاه فقط)
    await sql`
      CREATE TABLE IF NOT EXISTS hos_doctors (
        id SERIAL PRIMARY KEY, code VARCHAR(20), name VARCHAR(150) NOT NULL, specialty_id INTEGER REFERENCES hos_specialties(id),
        department_id INTEGER REFERENCES hos_departments(id), phone VARCHAR(30), license_no VARCHAR(50),
        consultation_fee NUMERIC(14,3) NOT NULL DEFAULT 0, followup_fee NUMERIC(14,3) NOT NULL DEFAULT 0, followup_days SMALLINT NOT NULL DEFAULT 7,
        user_id TEXT, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_doctors_user_uq ON hos_doctors (user_id) WHERE user_id IS NOT NULL`
    await sql`CREATE TABLE IF NOT EXISTS hos_service_categories (id SERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL, is_active BOOLEAN NOT NULL DEFAULT true)`
    // product_id: صنف نون الذي يُفوتر به (حساب الإيراد)؛ فارغ ⇐ صنف الخدمات العام في الإعدادات
    await sql`
      CREATE TABLE IF NOT EXISTS hos_services (
        id SERIAL PRIMARY KEY, code VARCHAR(20), name VARCHAR(150) NOT NULL, category_id INTEGER REFERENCES hos_service_categories(id),
        price NUMERIC(14,3) NOT NULL DEFAULT 0, product_id INTEGER, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_lab_tests (
        id SERIAL PRIMARY KEY, code VARCHAR(20), name VARCHAR(150) NOT NULL, sample_type VARCHAR(40), unit VARCHAR(30),
        normal_range VARCHAR(80), low NUMERIC(14,4), high NUMERIC(14,4), price NUMERIC(14,3) NOT NULL DEFAULT 0, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_radiology_exams (
        id SERIAL PRIMARY KEY, code VARCHAR(20), name VARCHAR(150) NOT NULL, modality VARCHAR(30), price NUMERIC(14,3) NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT true
      )`
    // شركة التأمين = حساب ذمم في نون (حصة التأمين تُفوتر عليه)
    await sql`
      CREATE TABLE IF NOT EXISTS hos_insurers (
        id SERIAL PRIMARY KEY, code VARCHAR(20), name VARCHAR(150) NOT NULL, phone VARCHAR(30), account_id INTEGER,
        default_coverage NUMERIC(5,2) NOT NULL DEFAULT 80, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`CREATE TABLE IF NOT EXISTS hos_diagnoses (id SERIAL PRIMARY KEY, code VARCHAR(20), name VARCHAR(250) NOT NULL, is_active BOOLEAN NOT NULL DEFAULT true)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_patients (
        id SERIAL PRIMARY KEY, mrn VARCHAR(20) NOT NULL UNIQUE, national_id VARCHAR(30),
        first_name VARCHAR(60) NOT NULL, father_name VARCHAR(60), grandfather_name VARCHAR(60), family_name VARCHAR(60),
        full_name VARCHAR(250) GENERATED ALWAYS AS (TRIM(BOTH ' ' FROM first_name || COALESCE(' ' || NULLIF(father_name, ''), '') || COALESCE(' ' || NULLIF(grandfather_name, ''), '') || COALESCE(' ' || NULLIF(family_name, ''), ''))) STORED,
        gender CHAR(1) NOT NULL DEFAULT 'M', birth_date DATE, blood_type VARCHAR(5), marital_status VARCHAR(15),
        phone VARCHAR(30), phone2 VARCHAR(30), city VARCHAR(80), address VARCHAR(250),
        insurer_id INTEGER REFERENCES hos_insurers(id), policy_no VARCHAR(60), coverage_percent NUMERIC(5,2), insurance_expiry DATE,
        allergies TEXT, chronic_diseases TEXT, emergency_contact VARCHAR(120), emergency_phone VARCHAR(30), notes TEXT,
        customer_id INTEGER, account_id INTEGER,
        is_active BOOLEAN NOT NULL DEFAULT true, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_patients_phone_idx ON hos_patients (phone)`
    // التسجيل عند الطبيب (زيارة خارجية/طوارئ)
    await sql`
      CREATE TABLE IF NOT EXISTS hos_visits (
        id SERIAL PRIMARY KEY, visit_no VARCHAR(20) NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES hos_patients(id),
        doctor_id INTEGER REFERENCES hos_doctors(id), department_id INTEGER REFERENCES hos_departments(id),
        kind VARCHAR(15) NOT NULL DEFAULT 'outpatient', visit_date DATE NOT NULL DEFAULT CURRENT_DATE, queue_no INTEGER,
        status VARCHAR(15) NOT NULL DEFAULT 'waiting', is_followup BOOLEAN NOT NULL DEFAULT false,
        insurance_set BOOLEAN NOT NULL DEFAULT false, insurer_id INTEGER REFERENCES hos_insurers(id), insurance_card_no VARCHAR(60), insurance_receipt_no VARCHAR(60),
        referred_to_doctor_id INTEGER REFERENCES hos_doctors(id), branch_id INTEGER,
        chief_complaint TEXT, history TEXT, examination TEXT, plan TEXT, notes TEXT, cancel_reason TEXT,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), closed_at TIMESTAMPTZ
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_visits_day_idx ON hos_visits (visit_date, doctor_id)`
    await sql`CREATE INDEX IF NOT EXISTS hos_visits_patient_idx ON hos_visits (patient_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_visit_services (
        id SERIAL PRIMARY KEY, visit_id INTEGER NOT NULL REFERENCES hos_visits(id) ON DELETE CASCADE, service_id INTEGER NOT NULL REFERENCES hos_services(id),
        quantity NUMERIC(12,3) NOT NULL DEFAULT 1, unit_price NUMERIC(14,3) NOT NULL DEFAULT 0, note TEXT,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_vitals (
        id SERIAL PRIMARY KEY, visit_id INTEGER NOT NULL REFERENCES hos_visits(id) ON DELETE CASCADE,
        temperature NUMERIC(4,1), pulse SMALLINT, bp_systolic SMALLINT, bp_diastolic SMALLINT, resp_rate SMALLINT, spo2 SMALLINT,
        weight NUMERIC(6,2), height NUMERIC(6,2), glucose NUMERIC(7,2), pain_score SMALLINT, note TEXT,
        insert_user TEXT, taken_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_visit_diagnoses (
        id SERIAL PRIMARY KEY, visit_id INTEGER NOT NULL REFERENCES hos_visits(id) ON DELETE CASCADE,
        diagnosis_id INTEGER NOT NULL REFERENCES hos_diagnoses(id), is_primary BOOLEAN NOT NULL DEFAULT false, note TEXT
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_lab_orders (
        id SERIAL PRIMARY KEY, order_no VARCHAR(20) NOT NULL UNIQUE, visit_id INTEGER NOT NULL REFERENCES hos_visits(id), doctor_id INTEGER REFERENCES hos_doctors(id),
        priority VARCHAR(10) NOT NULL DEFAULT 'routine', status VARCHAR(15) NOT NULL DEFAULT 'ordered', notes TEXT,
        insert_user TEXT, ordered_at TIMESTAMPTZ NOT NULL DEFAULT now(), collected_at TIMESTAMPTZ, completed_at TIMESTAMPTZ
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_lab_order_items (
        id SERIAL PRIMARY KEY, lab_order_id INTEGER NOT NULL REFERENCES hos_lab_orders(id) ON DELETE CASCADE, test_id INTEGER NOT NULL REFERENCES hos_lab_tests(id),
        price NUMERIC(14,3) NOT NULL DEFAULT 0, result TEXT, flag VARCHAR(10), result_note TEXT, resulted_at TIMESTAMPTZ, resulted_by TEXT
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_radiology_orders (
        id SERIAL PRIMARY KEY, order_no VARCHAR(20) NOT NULL UNIQUE, visit_id INTEGER NOT NULL REFERENCES hos_visits(id), doctor_id INTEGER REFERENCES hos_doctors(id),
        exam_id INTEGER NOT NULL REFERENCES hos_radiology_exams(id), price NUMERIC(14,3) NOT NULL DEFAULT 0, priority VARCHAR(10) NOT NULL DEFAULT 'routine',
        status VARCHAR(15) NOT NULL DEFAULT 'ordered', clinical_info TEXT, findings TEXT, impression TEXT,
        insert_user TEXT, ordered_at TIMESTAMPTZ NOT NULL DEFAULT now(), reported_at TIMESTAMPTZ, reported_by TEXT
      )`
    // الوصفة: الدواء صنف من أصناف نون
    await sql`
      CREATE TABLE IF NOT EXISTS hos_prescriptions (
        id SERIAL PRIMARY KEY, visit_id INTEGER NOT NULL REFERENCES hos_visits(id), doctor_id INTEGER REFERENCES hos_doctors(id),
        status VARCHAR(15) NOT NULL DEFAULT 'active', notes TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_prescription_items (
        id SERIAL PRIMARY KEY, prescription_id INTEGER NOT NULL REFERENCES hos_prescriptions(id) ON DELETE CASCADE,
        product_id INTEGER, drug_name VARCHAR(200) NOT NULL, dose VARCHAR(60), route VARCHAR(30), frequency VARCHAR(60),
        duration_days SMALLINT, quantity NUMERIC(12,3), instructions TEXT
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_nurse_notes (
        id SERIAL PRIMARY KEY, visit_id INTEGER NOT NULL REFERENCES hos_visits(id) ON DELETE CASCADE, note TEXT NOT NULL,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_order_acks (
        id SERIAL PRIMARY KEY, kind VARCHAR(15) NOT NULL, order_id INTEGER NOT NULL, seen_by TEXT, seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (kind, order_id)
      )`
    // الفاتورة: لقطة بنود التسجيل + فاتورة مبيعات نون لحصة المريض وأخرى لحصة التأمين
    await sql`
      CREATE TABLE IF NOT EXISTS hos_invoices (
        id SERIAL PRIMARY KEY, visit_id INTEGER NOT NULL REFERENCES hos_visits(id), patient_id INTEGER NOT NULL REFERENCES hos_patients(id),
        insurer_id INTEGER REFERENCES hos_insurers(id), coverage_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
        gross NUMERIC(14,3) NOT NULL DEFAULT 0, discount NUMERIC(14,3) NOT NULL DEFAULT 0, discount_reason TEXT,
        insurance_share NUMERIC(14,3) NOT NULL DEFAULT 0, patient_share NUMERIC(14,3) NOT NULL DEFAULT 0,
        patient_voucher_id INTEGER, patient_vch_code VARCHAR(40), insurer_voucher_id INTEGER, insurer_vch_code VARCHAR(40),
        status VARCHAR(12) NOT NULL DEFAULT 'posted', branch_id INTEGER, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        cancelled_at TIMESTAMPTZ, cancelled_by TEXT
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_invoice_lines (
        id SERIAL PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES hos_invoices(id) ON DELETE CASCADE,
        source_type VARCHAR(15) NOT NULL, source_id INTEGER NOT NULL, description VARCHAR(250) NOT NULL,
        quantity NUMERIC(12,3) NOT NULL DEFAULT 1, unit_price NUMERIC(14,3) NOT NULL DEFAULT 0, total NUMERIC(14,3) NOT NULL DEFAULT 0, product_id INTEGER
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_invoice_lines_src_idx ON hos_invoice_lines (source_type, source_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_payments (
        id SERIAL PRIMARY KEY, invoice_id INTEGER REFERENCES hos_invoices(id), visit_id INTEGER REFERENCES hos_visits(id), patient_id INTEGER NOT NULL REFERENCES hos_patients(id),
        receipt_id INTEGER, receipt_code VARCHAR(40), amount NUMERIC(14,3) NOT NULL, method VARCHAR(15) NOT NULL DEFAULT 'cash',
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`

    // ---- المرحلة ب: التنويم (أجنحة، أسرّة، إدخال، تنقلات، MAR، صرف الصيدلية) ----
    await sql`
      CREATE TABLE IF NOT EXISTS hos_wards (
        id SERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL, department_id INTEGER REFERENCES hos_departments(id),
        daily_price NUMERIC(14,3) NOT NULL DEFAULT 0, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_beds (
        id SERIAL PRIMARY KEY, code VARCHAR(30) NOT NULL, ward_id INTEGER NOT NULL REFERENCES hos_wards(id), room VARCHAR(30),
        daily_price NUMERIC(14,3), status VARCHAR(15) NOT NULL DEFAULT 'available', is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_admissions (
        id SERIAL PRIMARY KEY, admission_no VARCHAR(20) NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES hos_patients(id),
        visit_id INTEGER NOT NULL REFERENCES hos_visits(id), source_visit_id INTEGER REFERENCES hos_visits(id),
        doctor_id INTEGER REFERENCES hos_doctors(id), ward_id INTEGER REFERENCES hos_wards(id), bed_id INTEGER REFERENCES hos_beds(id),
        status VARCHAR(15) NOT NULL DEFAULT 'admitted', reason TEXT, admit_diagnosis TEXT,
        admitted_at TIMESTAMPTZ NOT NULL DEFAULT now(), discharged_at TIMESTAMPTZ, discharge_type VARCHAR(20), discharge_summary TEXT,
        cancel_reason TEXT, insert_user TEXT, discharge_user TEXT
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_admissions_bed_busy ON hos_admissions (bed_id) WHERE status = 'admitted'`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_bed_moves (
        id SERIAL PRIMARY KEY, admission_id INTEGER NOT NULL REFERENCES hos_admissions(id) ON DELETE CASCADE,
        bed_id INTEGER NOT NULL REFERENCES hos_beds(id), daily_price NUMERIC(14,3) NOT NULL DEFAULT 0,
        from_at TIMESTAMPTZ NOT NULL DEFAULT now(), to_at TIMESTAMPTZ, is_first BOOLEAN NOT NULL DEFAULT false, note TEXT, insert_user TEXT
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_mar (
        id SERIAL PRIMARY KEY, admission_id INTEGER NOT NULL REFERENCES hos_admissions(id) ON DELETE CASCADE,
        prescription_item_id INTEGER NOT NULL REFERENCES hos_prescription_items(id), status VARCHAR(10) NOT NULL,
        reason TEXT, dose VARCHAR(60), given_at TIMESTAMPTZ NOT NULL DEFAULT now(), insert_user TEXT
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_dispenses (
        id SERIAL PRIMARY KEY, visit_id INTEGER NOT NULL REFERENCES hos_visits(id), prescription_item_id INTEGER REFERENCES hos_prescription_items(id),
        product_id INTEGER NOT NULL, item_name VARCHAR(200) NOT NULL, quantity NUMERIC(12,3) NOT NULL, returned_qty NUMERIC(12,3) NOT NULL DEFAULT 0,
        unit_price NUMERIC(14,3) NOT NULL DEFAULT 0, note TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_dispenses_visit_idx ON hos_dispenses (visit_id)`

    // ---- المرحلة ج (1): المواعيد، فرز الطوارئ، العمليات ----
    // بند مالي عام على تسجيل (عملية، وحدة دم، جلسة غسيل، جلسة تأهيل...) — يدخل في بنود الفوترة كنوع 'charge'
    await sql`
      CREATE TABLE IF NOT EXISTS hos_charges (
        id SERIAL PRIMARY KEY, visit_id INTEGER NOT NULL REFERENCES hos_visits(id), source VARCHAR(20) NOT NULL, source_id INTEGER NOT NULL,
        description VARCHAR(250) NOT NULL, quantity NUMERIC(12,3) NOT NULL DEFAULT 1, unit_price NUMERIC(14,3) NOT NULL DEFAULT 0, product_id INTEGER,
        cancelled BOOLEAN NOT NULL DEFAULT false, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_charges_src_uq ON hos_charges (source, source_id) WHERE NOT cancelled`
    await sql`CREATE INDEX IF NOT EXISTS hos_charges_visit_idx ON hos_charges (visit_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_appointments (
        id SERIAL PRIMARY KEY, appt_no VARCHAR(20) NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES hos_patients(id),
        doctor_id INTEGER NOT NULL REFERENCES hos_doctors(id), appt_date DATE NOT NULL, start_time TIME NOT NULL, duration_min SMALLINT NOT NULL DEFAULT 15,
        status VARCHAR(12) NOT NULL DEFAULT 'booked', reason TEXT, visit_id INTEGER REFERENCES hos_visits(id), cancel_reason TEXT,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_appointments_day_idx ON hos_appointments (appt_date, doctor_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_triage (
        visit_id INTEGER PRIMARY KEY REFERENCES hos_visits(id) ON DELETE CASCADE, esi SMALLINT NOT NULL, suggested_esi SMALLINT,
        danger_signs TEXT[] NOT NULL DEFAULT '{}', resources SMALLINT NOT NULL DEFAULT 0, arrival_mode VARCHAR(20), override_reason TEXT,
        triaged_by TEXT, triaged_at TIMESTAMPTZ NOT NULL DEFAULT now(), seen_at TIMESTAMPTZ
      )`
    await sql`CREATE TABLE IF NOT EXISTS hos_or_rooms (id SERIAL PRIMARY KEY, name VARCHAR(80) NOT NULL, is_active BOOLEAN NOT NULL DEFAULT true)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_surgeries (
        id SERIAL PRIMARY KEY, surgery_no VARCHAR(20) NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES hos_patients(id),
        visit_id INTEGER NOT NULL REFERENCES hos_visits(id), admission_id INTEGER REFERENCES hos_admissions(id), room_id INTEGER NOT NULL REFERENCES hos_or_rooms(id),
        surgeon_id INTEGER NOT NULL REFERENCES hos_doctors(id), assistant_id INTEGER REFERENCES hos_doctors(id), anesthetist_id INTEGER REFERENCES hos_doctors(id),
        anesthesia_type VARCHAR(20), procedure_name VARCHAR(250) NOT NULL, service_id INTEGER REFERENCES hos_services(id), fee NUMERIC(14,3) NOT NULL DEFAULT 0,
        surg_date DATE NOT NULL, start_time TIME NOT NULL, duration_min SMALLINT NOT NULL DEFAULT 60, priority VARCHAR(10) NOT NULL DEFAULT 'elective',
        status VARCHAR(12) NOT NULL DEFAULT 'scheduled', started_at TIMESTAMPTZ, ended_at TIMESTAMPTZ, operative_note TEXT, cancel_reason TEXT,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_surgeries_day_idx ON hos_surgeries (surg_date, room_id)`

    // ---- المرحلة ج (2): بنك الدم، الأمومة، غسيل الكلى، التأهيل ----
    await sql`
      CREATE TABLE IF NOT EXISTS hos_blood_components (
        id SERIAL PRIMARY KEY, code VARCHAR(10) NOT NULL, name VARCHAR(80) NOT NULL, kind VARCHAR(10) NOT NULL DEFAULT 'rbc',
        shelf_days SMALLINT NOT NULL DEFAULT 35, price NUMERIC(14,3) NOT NULL DEFAULT 0, product_id INTEGER, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_blood_donors (
        id SERIAL PRIMARY KEY, donor_no VARCHAR(20) NOT NULL UNIQUE, name VARCHAR(150) NOT NULL, gender CHAR(1) NOT NULL DEFAULT 'M', birth_date DATE,
        phone VARCHAR(30), national_id VARCHAR(30), abo VARCHAR(2) NOT NULL, rh CHAR(1) NOT NULL, deferred_until DATE, notes TEXT,
        is_active BOOLEAN NOT NULL DEFAULT true, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_blood_requests (
        id SERIAL PRIMARY KEY, request_no VARCHAR(20) NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES hos_patients(id), visit_id INTEGER NOT NULL REFERENCES hos_visits(id),
        component_id INTEGER NOT NULL REFERENCES hos_blood_components(id), units SMALLINT NOT NULL DEFAULT 1, priority VARCHAR(10) NOT NULL DEFAULT 'routine',
        indication TEXT, status VARCHAR(12) NOT NULL DEFAULT 'open', cancel_reason TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_blood_units (
        id SERIAL PRIMARY KEY, unit_no VARCHAR(30) NOT NULL UNIQUE, donor_id INTEGER REFERENCES hos_blood_donors(id), component_id INTEGER NOT NULL REFERENCES hos_blood_components(id),
        abo VARCHAR(2) NOT NULL, rh CHAR(1) NOT NULL, volume_ml SMALLINT, collected_on DATE NOT NULL DEFAULT CURRENT_DATE, expires_on DATE NOT NULL,
        status VARCHAR(12) NOT NULL DEFAULT 'quarantine', screened_at TIMESTAMPTZ, screened_by TEXT, discard_reason TEXT,
        request_id INTEGER REFERENCES hos_blood_requests(id), uncrossmatched BOOLEAN NOT NULL DEFAULT false, issued_at TIMESTAMPTZ, issued_by TEXT,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_blood_units_status_idx ON hos_blood_units (status, component_id)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_pregnancies (
        id SERIAL PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES hos_patients(id), lmp DATE NOT NULL, edd DATE NOT NULL,
        gravida SMALLINT NOT NULL DEFAULT 1, para SMALLINT NOT NULL DEFAULT 0, abortions SMALLINT NOT NULL DEFAULT 0, risk VARCHAR(10) NOT NULL DEFAULT 'low',
        risk_factors TEXT, doctor_id INTEGER REFERENCES hos_doctors(id), status VARCHAR(12) NOT NULL DEFAULT 'active', close_reason TEXT, notes TEXT,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_pregnancies_active_uq ON hos_pregnancies (patient_id) WHERE status = 'active'`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_antenatal_visits (
        id SERIAL PRIMARY KEY, pregnancy_id INTEGER NOT NULL REFERENCES hos_pregnancies(id) ON DELETE CASCADE, visit_date DATE NOT NULL DEFAULT CURRENT_DATE,
        weight NUMERIC(6,2), bp_systolic SMALLINT, bp_diastolic SMALLINT, fundal_height NUMERIC(5,1), fetal_hr SMALLINT, presentation VARCHAR(20),
        urine_protein VARCHAR(10), notes TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_deliveries (
        id SERIAL PRIMARY KEY, pregnancy_id INTEGER NOT NULL UNIQUE REFERENCES hos_pregnancies(id), delivered_at TIMESTAMPTZ NOT NULL, mode VARCHAR(15) NOT NULL,
        doctor_id INTEGER REFERENCES hos_doctors(id), blood_loss_ml SMALLINT, complications TEXT, notes TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_newborns (
        id SERIAL PRIMARY KEY, delivery_id INTEGER NOT NULL REFERENCES hos_deliveries(id) ON DELETE CASCADE, gender CHAR(1) NOT NULL, weight_g SMALLINT,
        apgar1 SMALLINT, apgar5 SMALLINT, outcome VARCHAR(10) NOT NULL DEFAULT 'live', patient_id INTEGER REFERENCES hos_patients(id)
      )`
    await sql`CREATE TABLE IF NOT EXISTS hos_dialysis_stations (id SERIAL PRIMARY KEY, name VARCHAR(60) NOT NULL, hbv_only BOOLEAN NOT NULL DEFAULT false, is_active BOOLEAN NOT NULL DEFAULT true)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_dialysis_plans (
        id SERIAL PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES hos_patients(id), dry_weight NUMERIC(6,2) NOT NULL, duration_min SMALLINT NOT NULL DEFAULT 240,
        dialyzer VARCHAR(40), blood_flow SMALLINT, dialysate_flow SMALLINT, access_type VARCHAR(10), hbv_positive BOOLEAN NOT NULL DEFAULT false,
        weekdays SMALLINT[] NOT NULL DEFAULT '{}', shift VARCHAR(10) NOT NULL DEFAULT 'morning', station_id INTEGER REFERENCES hos_dialysis_stations(id),
        service_id INTEGER REFERENCES hos_services(id), is_active BOOLEAN NOT NULL DEFAULT true, notes TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_dialysis_plans_active_uq ON hos_dialysis_plans (patient_id) WHERE is_active`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_dialysis_sessions (
        id SERIAL PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES hos_dialysis_plans(id), patient_id INTEGER NOT NULL REFERENCES hos_patients(id),
        station_id INTEGER NOT NULL REFERENCES hos_dialysis_stations(id), session_date DATE NOT NULL, shift VARCHAR(10) NOT NULL,
        status VARCHAR(12) NOT NULL DEFAULT 'scheduled', visit_id INTEGER REFERENCES hos_visits(id),
        pre_weight NUMERIC(6,2), pre_bp_sys SMALLINT, pre_bp_dia SMALLINT, uf_goal NUMERIC(5,2), post_weight NUMERIC(6,2), post_bp_sys SMALLINT, post_bp_dia SMALLINT,
        uf_removed NUMERIC(5,2), started_at TIMESTAMPTZ, ended_at TIMESTAMPTZ, notes TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_dialysis_sessions_plan_day ON hos_dialysis_sessions (plan_id, session_date) WHERE status <> 'cancelled'`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_dialysis_sessions_station ON hos_dialysis_sessions (station_id, session_date, shift) WHERE status <> 'cancelled'`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_rehab_plans (
        id SERIAL PRIMARY KEY, plan_no VARCHAR(20) NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES hos_patients(id), visit_id INTEGER NOT NULL REFERENCES hos_visits(id),
        discipline VARCHAR(15) NOT NULL DEFAULT 'physio', referring_doctor_id INTEGER REFERENCES hos_doctors(id), therapist_user TEXT,
        diagnosis TEXT, goals TEXT NOT NULL, planned_sessions SMALLINT NOT NULL, service_id INTEGER REFERENCES hos_services(id), price NUMERIC(14,3) NOT NULL DEFAULT 0,
        initial_pain SMALLINT, initial_function SMALLINT, status VARCHAR(12) NOT NULL DEFAULT 'active', outcome VARCHAR(12), final_pain SMALLINT, final_function SMALLINT,
        close_note TEXT, closed_at TIMESTAMPTZ, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_rehab_sessions (
        id SERIAL PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES hos_rehab_plans(id), session_date DATE NOT NULL DEFAULT CURRENT_DATE, attended BOOLEAN NOT NULL,
        pain_before SMALLINT, pain_after SMALLINT, function_score SMALLINT, notes TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    // ---- المرحلة ج (3): التعقيم المركزي، الوفيات والمشرحة، قوائم الانتظار، استبيانات الرضا ----
    await sql`ALTER TABLE hos_patients ADD COLUMN IF NOT EXISTS deceased_at TIMESTAMPTZ`
    // ---- سعران لكل خدمة/فحص/صورة: للمراجعين وللمنوَّمين، وأسعار تعاقد خاصة لكل شركة تأمين ----
    for (const table of ["hos_services", "hos_lab_tests", "hos_radiology_exams"]) {
      await sql.unsafe(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS inpatient_price NUMERIC(14,3)`)
      await sql.unsafe(`UPDATE ${table} SET inpatient_price = price WHERE inpatient_price IS NULL`)
      await sql.unsafe(`ALTER TABLE ${table} ALTER COLUMN inpatient_price SET DEFAULT 0, ALTER COLUMN inpatient_price SET NOT NULL`)
    }
    // ---- المرحلة D2: مؤشرات الجودة، بلاغات السلامة والشكاوى، الموافقات المستنيرة ----
    // بدء المعاينة: أول انتقال من الانتظار (لأي مسار) يُسجَّل في started_at ⇐ مؤشر زمن انتظار العيادات
    await sql`ALTER TABLE hos_visits ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ`
    await sql.unsafe(`
      CREATE OR REPLACE FUNCTION hos_visit_started() RETURNS trigger AS $fn$
      BEGIN
        IF NEW.started_at IS NULL AND OLD.status = 'waiting' AND NEW.status IN ('in_progress', 'done') THEN NEW.started_at := now(); END IF;
        RETURN NEW;
      END $fn$ LANGUAGE plpgsql`)
    await sql`DROP TRIGGER IF EXISTS hos_visit_started_trg ON hos_visits`
    await sql`CREATE TRIGGER hos_visit_started_trg BEFORE UPDATE OF status ON hos_visits FOR EACH ROW EXECUTE FUNCTION hos_visit_started()`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_incidents (
        id SERIAL PRIMARY KEY, inc_no VARCHAR(20) NOT NULL UNIQUE, kind VARCHAR(12) NOT NULL, category VARCHAR(20) NOT NULL DEFAULT 'other',
        severity SMALLINT NOT NULL DEFAULT 1 CHECK (severity BETWEEN 1 AND 5), likelihood SMALLINT NOT NULL DEFAULT 1 CHECK (likelihood BETWEEN 1 AND 5),
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(), department_id INTEGER REFERENCES hos_departments(id), location VARCHAR(120),
        patient_id INTEGER REFERENCES hos_patients(id), admission_id INTEGER REFERENCES hos_admissions(id), description TEXT NOT NULL, immediate_action VARCHAR(1000),
        anonymous BOOLEAN NOT NULL DEFAULT false, reported_by TEXT, contact_name VARCHAR(120), contact_phone VARCHAR(30),
        status VARCHAR(14) NOT NULL DEFAULT 'reported', investigator_user TEXT, root_cause TEXT, outcome VARCHAR(1000),
        closed_at TIMESTAMPTZ, closed_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_incidents_status_idx ON hos_incidents (status, occurred_at)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_incident_actions (
        id SERIAL PRIMARY KEY, incident_id INTEGER NOT NULL REFERENCES hos_incidents(id) ON DELETE CASCADE, action VARCHAR(500) NOT NULL, owner VARCHAR(120),
        due_date DATE, status VARCHAR(8) NOT NULL DEFAULT 'open', done_at TIMESTAMPTZ, created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_incident_notes (
        id SERIAL PRIMARY KEY, incident_id INTEGER NOT NULL REFERENCES hos_incidents(id) ON DELETE CASCADE, note VARCHAR(2000) NOT NULL,
        created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    // نماذج الموافقة: {patient} {mrn} {procedure} {doctor} {date} {hospital}
    await sql`
      CREATE TABLE IF NOT EXISTS hos_consent_templates (
        id SERIAL PRIMARY KEY, code VARCHAR(20) NOT NULL, name VARCHAR(150) NOT NULL, body TEXT NOT NULL,
        requires_witness BOOLEAN NOT NULL DEFAULT true, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    const [hasTemplates] = (await sql`SELECT 1 FROM hos_consent_templates LIMIT 1`) as any[]
    if (!hasTemplates) {
      for (const [code, name, body, witness] of CONSENT_SEED) await sql`INSERT INTO hos_consent_templates (code, name, body, requires_witness) VALUES (${code}, ${name}, ${body}, ${witness})`
    }
    // النص كما وقّع عليه (لا يتغير بتعديل النموذج لاحقاً)؛ التوقيع صورة PNG مرسومة على الشاشة
    await sql`
      CREATE TABLE IF NOT EXISTS hos_consents (
        id SERIAL PRIMARY KEY, consent_no VARCHAR(20) NOT NULL UNIQUE, template_id INTEGER NOT NULL REFERENCES hos_consent_templates(id),
        patient_id INTEGER NOT NULL REFERENCES hos_patients(id), visit_id INTEGER REFERENCES hos_visits(id), admission_id INTEGER REFERENCES hos_admissions(id),
        surgery_id INTEGER REFERENCES hos_surgeries(id), doctor_id INTEGER REFERENCES hos_doctors(id), procedure_text VARCHAR(500), body TEXT NOT NULL,
        signer_name VARCHAR(150) NOT NULL, signer_relation VARCHAR(12) NOT NULL DEFAULT 'self', signature TEXT NOT NULL, witness_name VARCHAR(150), witness_signature TEXT,
        status VARCHAR(8) NOT NULL DEFAULT 'signed', signed_at TIMESTAMPTZ NOT NULL DEFAULT now(), revoked_at TIMESTAMPTZ, revoke_reason VARCHAR(300), created_by TEXT
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_consents_patient_idx ON hos_consents (patient_id, signed_at DESC)`
    // ---- المرحلة D3: ربط أجهزة المختبر (ASTM/HL7) والأشعة (DICOM MWL/PACS) عبر جسر محلي بمفتاح جهاز ----
    // المفتاح = قاعدة الشركة + سر عشوائي (يُعرض مرة واحدة، ويُخزَّن مُجزّأً sha256)
    await sql`
      CREATE TABLE IF NOT EXISTS hos_devices (
        id SERIAL PRIMARY KEY, code VARCHAR(20) NOT NULL, name VARCHAR(120) NOT NULL, kind VARCHAR(15) NOT NULL DEFAULT 'lab',
        protocol VARCHAR(10) NOT NULL DEFAULT 'ASTM', connection VARCHAR(250), modality VARCHAR(20), department_id INTEGER REFERENCES hos_departments(id),
        api_key_hash VARCHAR(100), key_created_at TIMESTAMPTZ, last_seen_at TIMESTAMPTZ, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_devices_key_uq ON hos_devices (api_key_hash) WHERE api_key_hash IS NOT NULL`
    // رمز الفحص كما يرسله كل جهاز (قد يختلف بين المحللات)؛ بلا ربط ⇐ رمز الفحص نفسه
    await sql`
      CREATE TABLE IF NOT EXISTS hos_lab_test_device_codes (
        id SERIAL PRIMARY KEY, test_id INTEGER NOT NULL REFERENCES hos_lab_tests(id) ON DELETE CASCADE,
        device_id INTEGER NOT NULL REFERENCES hos_devices(id) ON DELETE CASCADE, device_code VARCHAR(40) NOT NULL, UNIQUE (device_id, device_code)
      )`
    await sql`ALTER TABLE hos_lab_order_items ADD COLUMN IF NOT EXISTS device_id INTEGER REFERENCES hos_devices(id)`
    await sql`ALTER TABLE hos_radiology_orders ADD COLUMN IF NOT EXISTS device_id INTEGER REFERENCES hos_devices(id)`
    await sql`ALTER TABLE hos_radiology_orders ADD COLUMN IF NOT EXISTS study_instance_uid VARCHAR(80)`
    await sql`ALTER TABLE hos_radiology_orders ADD COLUMN IF NOT EXISTS pacs_url VARCHAR(400)`
    await sql`ALTER TABLE hos_radiology_orders ADD COLUMN IF NOT EXISTS performed_at TIMESTAMPTZ`
    // كل رسالة واردة من الأجهزة تُحفظ كما هي (للتتبع)
    await sql`
      CREATE TABLE IF NOT EXISTS hos_device_messages (
        id BIGSERIAL PRIMARY KEY, device_id INTEGER REFERENCES hos_devices(id) ON DELETE SET NULL, received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        endpoint VARCHAR(30) NOT NULL, payload JSONB NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'processed', error TEXT
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_device_messages_idx ON hos_device_messages (device_id, received_at DESC)`
    // ---- المرحلة E1: سلامة الوصفات + الإنذار المبكر NEWS2 ----
    // الحساسية المنظَّمة (المادة تُطابق الاسم العلمي/التجاري للدواء)؛ حقل hos_patients.allergies النصي يبقى ويُفحص أيضاً
    await sql`
      CREATE TABLE IF NOT EXISTS hos_patient_allergies (
        id SERIAL PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES hos_patients(id) ON DELETE CASCADE, allergen VARCHAR(80) NOT NULL,
        kind VARCHAR(10) NOT NULL DEFAULT 'drug', reaction VARCHAR(200), severity VARCHAR(10) NOT NULL DEFAULT 'moderate',
        recorded_by TEXT, recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_patient_allergies_uq ON hos_patient_allergies (patient_id, lower(allergen))`
    // الحساسية المتصالبة: حساسية «penicillin» تشمل كل مشتقاتها
    await sql`CREATE TABLE IF NOT EXISTS hos_allergy_classes (id SERIAL PRIMARY KEY, allergen VARCHAR(80) NOT NULL, ingredient VARCHAR(80) NOT NULL)`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_allergy_classes_uq ON hos_allergy_classes (lower(allergen), lower(ingredient))`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_drug_interactions (
        id SERIAL PRIMARY KEY, ingredient_a VARCHAR(80) NOT NULL, ingredient_b VARCHAR(80) NOT NULL, severity VARCHAR(16) NOT NULL,
        effect VARCHAR(300) NOT NULL, advice VARCHAR(300), is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_drug_interactions_uq ON hos_drug_interactions (lower(ingredient_a), lower(ingredient_b))`
    const [hasClasses] = (await sql`SELECT 1 FROM hos_allergy_classes LIMIT 1`) as any[]
    if (!hasClasses) for (const [allergen, ingredient] of ALLERGY_CLASS_SEED) await sql`INSERT INTO hos_allergy_classes (allergen, ingredient) VALUES (${allergen}, ${ingredient})`
    const [hasRules] = (await sql`SELECT 1 FROM hos_drug_interactions LIMIT 1`) as any[]
    if (!hasRules) for (const [a, b, severity, effect, advice] of INTERACTION_SEED) await sql`INSERT INTO hos_drug_interactions (ingredient_a, ingredient_b, severity, effect, advice) VALUES (${a}, ${b}, ${severity}, ${effect}, ${advice})`
    // الاسم العلمي للدواء (أصناف نون لا تحمله): المطابقة على العلمي + الإنجليزي + اسم الصنف
    await sql`CREATE TABLE IF NOT EXISTS hos_drug_generics (product_id INTEGER PRIMARY KEY, generic_name VARCHAR(120) NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`
    await sql`ALTER TABLE hos_prescriptions ADD COLUMN IF NOT EXISTS override_reason VARCHAR(500)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_prescription_alerts (
        id SERIAL PRIMARY KEY, prescription_id INTEGER NOT NULL REFERENCES hos_prescriptions(id) ON DELETE CASCADE, kind VARCHAR(12) NOT NULL,
        severity VARCHAR(16) NOT NULL, message VARCHAR(500) NOT NULL, blocking BOOLEAN NOT NULL DEFAULT false, override_reason VARCHAR(500),
        created_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE INDEX IF NOT EXISTS hos_prescription_alerts_rx_idx ON hos_prescription_alerts (prescription_id)`
    // NEWS2 (RCP 2017، مقياس SpO2 الأول): يُحسب عند كل قراءة بثلاثة معايير على الأقل
    await sql`ALTER TABLE hos_vitals ADD COLUMN IF NOT EXISTS avpu CHAR(1)`
    await sql`ALTER TABLE hos_vitals ADD COLUMN IF NOT EXISTS on_oxygen BOOLEAN NOT NULL DEFAULT false`
    await sql`ALTER TABLE hos_vitals ADD COLUMN IF NOT EXISTS news2 SMALLINT`
    await sql`ALTER TABLE hos_vitals ADD COLUMN IF NOT EXISTS news2_risk VARCHAR(12)`
    await sql`ALTER TABLE hos_vitals ADD COLUMN IF NOT EXISTS news2_params SMALLINT`
    await sql`
      CREATE OR REPLACE FUNCTION hos_news2_calc() RETURNS trigger AS $fn$
      DECLARE s INT := 0; n INT := 0; red BOOLEAN := false; p INT;
      BEGIN
        IF NEW.resp_rate IS NOT NULL THEN
          p := CASE WHEN NEW.resp_rate <= 8 THEN 3 WHEN NEW.resp_rate <= 11 THEN 1 WHEN NEW.resp_rate <= 20 THEN 0 WHEN NEW.resp_rate <= 24 THEN 2 ELSE 3 END;
          s := s + p; n := n + 1; red := red OR p = 3;
        END IF;
        IF NEW.spo2 IS NOT NULL THEN
          p := CASE WHEN NEW.spo2 <= 91 THEN 3 WHEN NEW.spo2 <= 93 THEN 2 WHEN NEW.spo2 <= 95 THEN 1 ELSE 0 END;
          s := s + p; n := n + 1; red := red OR p = 3;
        END IF;
        IF NEW.on_oxygen THEN s := s + 2; END IF;
        IF NEW.bp_systolic IS NOT NULL THEN
          p := CASE WHEN NEW.bp_systolic <= 90 THEN 3 WHEN NEW.bp_systolic <= 100 THEN 2 WHEN NEW.bp_systolic <= 110 THEN 1 WHEN NEW.bp_systolic <= 219 THEN 0 ELSE 3 END;
          s := s + p; n := n + 1; red := red OR p = 3;
        END IF;
        IF NEW.pulse IS NOT NULL THEN
          p := CASE WHEN NEW.pulse <= 40 THEN 3 WHEN NEW.pulse <= 50 THEN 1 WHEN NEW.pulse <= 90 THEN 0 WHEN NEW.pulse <= 110 THEN 1 WHEN NEW.pulse <= 130 THEN 2 ELSE 3 END;
          s := s + p; n := n + 1; red := red OR p = 3;
        END IF;
        IF NEW.avpu IS NOT NULL THEN
          p := CASE WHEN NEW.avpu = 'A' THEN 0 ELSE 3 END;
          s := s + p; n := n + 1; red := red OR p = 3;
        END IF;
        IF NEW.temperature IS NOT NULL THEN
          p := CASE WHEN NEW.temperature <= 35.0 THEN 3 WHEN NEW.temperature <= 36.0 THEN 1 WHEN NEW.temperature <= 38.0 THEN 0 WHEN NEW.temperature <= 39.0 THEN 1 ELSE 2 END;
          s := s + p; n := n + 1; red := red OR p = 3;
        END IF;
        NEW.news2_params := n;
        IF n >= 3 THEN
          NEW.news2 := s;
          NEW.news2_risk := CASE WHEN s >= 7 THEN 'high' WHEN s >= 5 THEN 'medium' WHEN red THEN 'low_medium' ELSE 'low' END;
        ELSE
          NEW.news2 := NULL; NEW.news2_risk := NULL;
        END IF;
        RETURN NEW;
      END $fn$ LANGUAGE plpgsql`
    await sql`DROP TRIGGER IF EXISTS hos_vitals_news2_trg ON hos_vitals`
    await sql`CREATE TRIGGER hos_vitals_news2_trg BEFORE INSERT OR UPDATE ON hos_vitals FOR EACH ROW EXECUTE FUNCTION hos_news2_calc()`
    // ---- تكافؤ التسجيل مع الشامل (OutsideRegistration / MainRegistration) ----
    // درجة الغرفة: المستوى (1/2/3/عناية) يحدد سقف التغطية اليومي، والأجرة اليومية للدرجة = ما يغطيه التأمين في نوع «حسب الدرجة»
    await sql`
      CREATE TABLE IF NOT EXISTS hos_room_classes (
        id SERIAL PRIMARY KEY, code VARCHAR(20), name VARCHAR(120) NOT NULL, level VARCHAR(5) NOT NULL DEFAULT '1',
        daily_price NUMERIC(14,3) NOT NULL DEFAULT 0, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`CREATE TABLE IF NOT EXISTS hos_admission_categories (id SERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL, is_active BOOLEAN NOT NULL DEFAULT true)`
    await sql`ALTER TABLE hos_wards ADD COLUMN IF NOT EXISTS room_class_id INTEGER REFERENCES hos_room_classes(id)`
    // الإدخال: مصدر التحويل والمحوِّل، المرافق، الدرجة، التصنيف، الاتفاقية، والتغطية (نسبة خاصة + نوع السقف)
    for (const ddl of [
      "source_kind VARCHAR(20)", "referrer_name VARCHAR(150)", "has_companion BOOLEAN NOT NULL DEFAULT false", "companion_name VARCHAR(150)",
      "companion_id_no VARCHAR(30)", "companion_relation VARCHAR(40)", "room_class_id INTEGER REFERENCES hos_room_classes(id)",
      "category_id INTEGER REFERENCES hos_admission_categories(id)", "with_deal BOOLEAN NOT NULL DEFAULT false", "covered_code VARCHAR(60)",
      "coverage_percent NUMERIC(5,2)", "coverage_type VARCHAR(10) NOT NULL DEFAULT 'percent'", "ceiling_1 NUMERIC(14,3)", "ceiling_2 NUMERIC(14,3)",
      "ceiling_3 NUMERIC(14,3)", "ceiling_icu NUMERIC(14,3)", "ceiling_amount NUMERIC(14,3)", "patient_pays_excess BOOLEAN NOT NULL DEFAULT true",
      "readmit_reason VARCHAR(500)", "forced_exit_reason VARCHAR(500)", "update_user TEXT", "updated_at TIMESTAMPTZ",
      // الإرجاع من المحاسبة إلى القسم (إلغاء الخروج)
      "return_count INTEGER NOT NULL DEFAULT 0", "last_return_reason VARCHAR(500)", "last_return_at TIMESTAMPTZ", "last_return_user TEXT",
    ]) await sql.unsafe(`ALTER TABLE hos_admissions ADD COLUMN IF NOT EXISTS ${ddl}`)
    // إعادة الإدخال (الشامل ReAdmit): إدخال ثانٍ قائم مسموح فقط بسبب مكتوب — الفهرس يمنع إدخالين «عاديين» معاً
    await sql`DROP INDEX IF EXISTS hos_admissions_patient_busy`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_admissions_patient_busy2 ON hos_admissions (patient_id) WHERE status = 'admitted' AND readmit_reason IS NULL`
    // ملف الممرضين: مثل الأطباء — مستخدم الدخول يربط الممرض بمحطة التمريض (قسمه الافتراضي)
    await sql`
      CREATE TABLE IF NOT EXISTS hos_nurses (
        id SERIAL PRIMARY KEY, code VARCHAR(20), name VARCHAR(150) NOT NULL, department_id INTEGER REFERENCES hos_departments(id),
        ward_id INTEGER REFERENCES hos_wards(id), phone VARCHAR(30), license_no VARCHAR(50), qualification VARCHAR(100),
        user_id TEXT, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_nurses_user_uq ON hos_nurses (user_id) WHERE user_id IS NOT NULL`
    // مستودعات الأقسام: مستودع لكل قسم + قالب حد أدنى/أعلى، وطلبات/إرساليات بين الأقسام (lib/hospital-ward-stock.ts)
    await sql`
      CREATE TABLE IF NOT EXISTS hos_stock_templates (
        id SERIAL PRIMARY KEY, name VARCHAR(150) NOT NULL, note VARCHAR(500), is_active BOOLEAN NOT NULL DEFAULT true,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_stock_template_lines (
        id SERIAL PRIMARY KEY, template_id INTEGER NOT NULL REFERENCES hos_stock_templates(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL, min_qty NUMERIC(14,3) NOT NULL DEFAULT 0, max_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
        UNIQUE (template_id, product_id)
      )`
    await sql`ALTER TABLE hos_departments ADD COLUMN IF NOT EXISTS warehouse_id INTEGER`
    await sql`ALTER TABLE hos_departments ADD COLUMN IF NOT EXISTS stock_template_id INTEGER REFERENCES hos_stock_templates(id)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_stock_requests (
        id SERIAL PRIMARY KEY, request_no VARCHAR(20) NOT NULL UNIQUE, kind VARCHAR(10) NOT NULL DEFAULT 'request',
        department_id INTEGER NOT NULL REFERENCES hos_departments(id), supplier_department_id INTEGER REFERENCES hos_departments(id),
        from_warehouse_id INTEGER, to_warehouse_id INTEGER, status VARCHAR(12) NOT NULL DEFAULT 'requested', note VARCHAR(500), reject_reason VARCHAR(500),
        voucher_id INTEGER, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), sent_user TEXT, sent_at TIMESTAMPTZ
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_stock_request_lines (
        id SERIAL PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES hos_stock_requests(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL, requested_qty NUMERIC(14,3) NOT NULL, sent_qty NUMERIC(14,3)
      )`
    // استلام الإنذار: من رأى القراءة الخطرة وماذا فعل
    await sql`
      CREATE TABLE IF NOT EXISTS hos_ews_acks (
        id SERIAL PRIMARY KEY, vitals_id INTEGER NOT NULL UNIQUE REFERENCES hos_vitals(id) ON DELETE CASCADE, action VARCHAR(500) NOT NULL,
        acked_by TEXT, acked_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    // owner_kind: insurer (سعر تعاقد الشركة) | doctor (سعر الطبيب الخاص)
    await sql`
      CREATE TABLE IF NOT EXISTS hos_special_prices (
        id SERIAL PRIMARY KEY, owner_kind VARCHAR(10) NOT NULL, owner_id INTEGER NOT NULL, item_kind VARCHAR(10) NOT NULL, item_id INTEGER NOT NULL,
        price NUMERIC(14,3) NOT NULL, inpatient_price NUMERIC(14,3), updated_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (owner_kind, owner_id, item_kind, item_id)
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_cssd_sets (
        id SERIAL PRIMARY KEY, code VARCHAR(30) NOT NULL, name VARCHAR(150) NOT NULL, method VARCHAR(10) NOT NULL DEFAULT 'steam', shelf_days SMALLINT NOT NULL DEFAULT 30,
        department_id INTEGER REFERENCES hos_departments(id), status VARCHAR(12) NOT NULL DEFAULT 'dirty', sterile_until DATE, last_cycle_id INTEGER, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_cssd_cycles (
        id SERIAL PRIMARY KEY, cycle_no VARCHAR(20) NOT NULL UNIQUE, method VARCHAR(10) NOT NULL, machine VARCHAR(60), chem_ok BOOLEAN NOT NULL,
        bio_result VARCHAR(10) NOT NULL DEFAULT 'pending', status VARCHAR(10) NOT NULL, notes TEXT, bio_user TEXT, bio_at TIMESTAMPTZ,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE TABLE IF NOT EXISTS hos_cssd_cycle_sets (cycle_id INTEGER NOT NULL REFERENCES hos_cssd_cycles(id) ON DELETE CASCADE, set_id INTEGER NOT NULL REFERENCES hos_cssd_sets(id), PRIMARY KEY (cycle_id, set_id))`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_cssd_issues (
        id SERIAL PRIMARY KEY, set_id INTEGER NOT NULL REFERENCES hos_cssd_sets(id), cycle_id INTEGER REFERENCES hos_cssd_cycles(id),
        surgery_id INTEGER REFERENCES hos_surgeries(id), department_id INTEGER REFERENCES hos_departments(id), issued_at TIMESTAMPTZ NOT NULL DEFAULT now(), issued_by TEXT,
        returned_at TIMESTAMPTZ, returned_by TEXT, return_note TEXT
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_deaths (
        id SERIAL PRIMARY KEY, death_no VARCHAR(20) NOT NULL UNIQUE, patient_id INTEGER NOT NULL UNIQUE REFERENCES hos_patients(id), admission_id INTEGER REFERENCES hos_admissions(id),
        died_at TIMESTAMPTZ NOT NULL, place VARCHAR(20) NOT NULL DEFAULT 'ward',
        cause_a TEXT, interval_a VARCHAR(40), cause_b TEXT, interval_b VARCHAR(40), cause_c TEXT, interval_c VARCHAR(40), cause_d TEXT, interval_d VARCHAR(40),
        other_conditions TEXT, manner VARCHAR(15) NOT NULL DEFAULT 'natural', autopsy BOOLEAN NOT NULL DEFAULT false, medico_legal BOOLEAN NOT NULL DEFAULT false,
        certifying_doctor_id INTEGER REFERENCES hos_doctors(id), status VARCHAR(10) NOT NULL DEFAULT 'draft', finalized_at TIMESTAMPTZ, finalized_by TEXT, notes TEXT,
        insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE TABLE IF NOT EXISTS hos_mortuary_drawers (id SERIAL PRIMARY KEY, name VARCHAR(40) NOT NULL, is_active BOOLEAN NOT NULL DEFAULT true)`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_mortuary_records (
        id SERIAL PRIMARY KEY, death_id INTEGER NOT NULL REFERENCES hos_deaths(id), drawer_id INTEGER NOT NULL REFERENCES hos_mortuary_drawers(id),
        received_at TIMESTAMPTZ NOT NULL DEFAULT now(), received_by TEXT, released_at TIMESTAMPTZ, released_by TEXT,
        receiver_name VARCHAR(150), receiver_id_no VARCHAR(40), receiver_relation VARCHAR(40), clearance_ref VARCHAR(80), notes TEXT
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_mortuary_drawer_busy ON hos_mortuary_records (drawer_id) WHERE released_at IS NULL`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_mortuary_death_busy ON hos_mortuary_records (death_id) WHERE released_at IS NULL`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_waiting_list (
        id SERIAL PRIMARY KEY, wl_no VARCHAR(20) NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES hos_patients(id), kind VARCHAR(12) NOT NULL DEFAULT 'surgery',
        specialty_id INTEGER REFERENCES hos_specialties(id), doctor_id INTEGER REFERENCES hos_doctors(id), procedure_name VARCHAR(250) NOT NULL,
        priority SMALLINT NOT NULL DEFAULT 3, listed_on DATE NOT NULL DEFAULT CURRENT_DATE, target_date DATE NOT NULL, status VARCHAR(12) NOT NULL DEFAULT 'waiting',
        scheduled_for DATE, remove_reason TEXT, notes TEXT, closed_at TIMESTAMPTZ, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_waiting_contacts (
        id SERIAL PRIMARY KEY, entry_id INTEGER NOT NULL REFERENCES hos_waiting_list(id) ON DELETE CASCADE, method VARCHAR(12) NOT NULL DEFAULT 'phone',
        outcome VARCHAR(20) NOT NULL, note TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_survey_questions (
        id SERIAL PRIMARY KEY, text VARCHAR(300) NOT NULL, kind VARCHAR(10) NOT NULL DEFAULT 'rating', sort SMALLINT NOT NULL DEFAULT 0, is_active BOOLEAN NOT NULL DEFAULT true
      )`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_survey_invites (
        id SERIAL PRIMARY KEY, token_hash CHAR(64) NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES hos_patients(id), visit_id INTEGER REFERENCES hos_visits(id),
        department_id INTEGER REFERENCES hos_departments(id), channel VARCHAR(10) NOT NULL DEFAULT 'link', expires_at TIMESTAMPTZ NOT NULL, answered_at TIMESTAMPTZ,
        followed_up_at TIMESTAMPTZ, followup_note TEXT, followup_user TEXT, insert_user TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS hos_survey_invites_visit_uq ON hos_survey_invites (visit_id) WHERE visit_id IS NOT NULL`
    await sql`
      CREATE TABLE IF NOT EXISTS hos_survey_answers (
        id SERIAL PRIMARY KEY, invite_id INTEGER NOT NULL REFERENCES hos_survey_invites(id) ON DELETE CASCADE, question_id INTEGER NOT NULL REFERENCES hos_survey_questions(id),
        value_num SMALLINT, value_text TEXT, UNIQUE (invite_id, question_id)
      )`
    const [{ sq }] = (await sql`SELECT COUNT(*)::int AS sq FROM hos_survey_questions`) as any[]
    if (!sq) {
      await sql`INSERT INTO hos_survey_questions (text, kind, sort) VALUES ('ما مدى رضاك عن الاستقبال وسرعة التسجيل؟', 'rating', 1), ('ما مدى رضاك عن الطبيب والشرح الذي قدّمه؟', 'rating', 2),
        ('ما مدى رضاك عن التمريض؟', 'rating', 3), ('ما مدى رضاك عن النظافة؟', 'rating', 4), ('ما مدى احتمال أن تنصح أقاربك وأصدقاءك بنا؟', 'nps', 5),
        ('هل تم احترام خصوصيتك؟', 'yesno', 6), ('ملاحظاتك واقتراحاتك', 'text', 7)`
    }
    const [{ bc }] = (await sql`SELECT COUNT(*)::int AS bc FROM hos_blood_components`) as any[]
    if (!bc) {
      await sql`INSERT INTO hos_blood_components (code, name, kind, shelf_days) VALUES ('WB', 'دم كامل', 'rbc', 35), ('PRBC', 'كريات حمراء مركّزة', 'rbc', 42),
        ('FFP', 'بلازما طازجة مجمدة', 'plasma', 365), ('PLT', 'صفائح دموية', 'platelet', 5), ('CRYO', 'راسب بارد (كرايو)', 'plasma', 365)`
    }

    // بيانات أولية
    const [{ n }] = (await sql`SELECT COUNT(*)::int AS n FROM hos_departments`) as any[]
    if (!n) {
      await sql`INSERT INTO hos_departments (code, name, kind) VALUES ('OPD', 'العيادات الخارجية', 'clinic'), ('ER', 'الطوارئ', 'emergency'), ('LAB', 'المختبر', 'lab'), ('RAD', 'الأشعة', 'radiology')`
      await sql`INSERT INTO hos_specialties (name) VALUES ('طب عام'), ('باطني'), ('أطفال'), ('نسائية وتوليد'), ('جراحة عامة'), ('عظام'), ('أنف وأذن وحنجرة'), ('عيون'), ('جلدية'), ('قلب'), ('أسنان') ON CONFLICT DO NOTHING`
      await sql`INSERT INTO hos_service_categories (name) VALUES ('خدمات عامة'), ('تمريض'), ('إجراءات'), ('علاج طبيعي')`
    }
  })
}

// ------------------------------------------------------------------
// الإعدادات
// ------------------------------------------------------------------
export type HospitalSettings = {
  branch_id: number | null; warehouse_id: number | null; book_id: number | null
  patient_account_id: number | null; patient_parent_account_id: number | null
  consultation_product_id: number | null; service_product_id: number | null; lab_product_id: number | null; radiology_product_id: number | null
  vat_percent: number; tax_account_id: number | null
  /** التنويم: صنف أجرة السرير (خدمي) وفئة السعر الافتراضية لأدوية الصيدلية */
  bed_product_id: number | null; price_category_id: number | null
  /** المواعيد: بداية ونهاية دوام العيادات (HH:MM) ومدة الموعد الافتراضية بالدقائق */
  appt_start: string; appt_end: string; appt_slot: number
  /** صلاحية رابط استبيان الرضا بالأيام */
  survey_expiry_days: number
  /** اسم المستشفى في نماذج الموافقة والشهادات */
  hospital_name: string
  /** ترقيم الدور: none بلا دور | day دور واحد لليوم | doctor لكل طبيب | department لكل عيادة (قسم) — وقد يبدأ بعد عدد المواعيد المحجوزة */
  queue_mode: "none" | "day" | "doctor" | "department"; queue_with_appointments: boolean
  /** لا تسجيل خارجي لمريض بلا هاتف صالح (الجوال 10 أرقام يبدأ بـ 0، الهاتف 7 أرقام على الأقل) */
  require_phone: boolean
  /** رقم الهوية اجباري في ملف المريض */
  require_national_id: boolean
}
const SETTINGS_DEFAULT: HospitalSettings = {
  branch_id: null, warehouse_id: null, book_id: null, patient_account_id: null, patient_parent_account_id: null,
  consultation_product_id: null, service_product_id: null, lab_product_id: null, radiology_product_id: null, vat_percent: 0, tax_account_id: null,
  bed_product_id: null, price_category_id: null, appt_start: "08:00", appt_end: "16:00", appt_slot: 15, survey_expiry_days: 14, hospital_name: "",
  queue_mode: "doctor", queue_with_appointments: false, require_phone: false, require_national_id: false,
}

export async function getHospitalSettings(): Promise<HospitalSettings> {
  await ensureHospitalTables()
  const [row] = (await sql`SELECT value FROM hos_settings WHERE key = 'general'`) as any[]
  return { ...SETTINGS_DEFAULT, ...(row?.value || {}) }
}

export async function saveHospitalSettings(input: any) {
  await ensureHospitalTables()
  const value: HospitalSettings = {
    branch_id: idOrNull(input.branch_id), warehouse_id: idOrNull(input.warehouse_id), book_id: idOrNull(input.book_id),
    patient_account_id: idOrNull(input.patient_account_id), patient_parent_account_id: idOrNull(input.patient_parent_account_id),
    consultation_product_id: idOrNull(input.consultation_product_id), service_product_id: idOrNull(input.service_product_id),
    lab_product_id: idOrNull(input.lab_product_id), radiology_product_id: idOrNull(input.radiology_product_id),
    vat_percent: Math.max(0, Math.min(100, num(input.vat_percent))), tax_account_id: idOrNull(input.tax_account_id),
    bed_product_id: idOrNull(input.bed_product_id), price_category_id: idOrNull(input.price_category_id),
    appt_start: hhmm(input.appt_start) || "08:00", appt_end: hhmm(input.appt_end) || "16:00",
    appt_slot: Math.max(5, Math.min(120, Math.round(num(input.appt_slot) || 15))),
    survey_expiry_days: Math.max(1, Math.min(90, Math.round(num(input.survey_expiry_days) || 14))),
    hospital_name: text(input.hospital_name, 150),
    queue_mode: ["none", "day", "doctor", "department"].includes(input.queue_mode) ? input.queue_mode : "doctor",
    queue_with_appointments: input.queue_with_appointments === true || input.queue_with_appointments === "true",
    require_phone: input.require_phone === true || input.require_phone === "true",
    require_national_id: input.require_national_id === true || input.require_national_id === "true",
  }
  if (value.appt_end <= value.appt_start) throw new HospitalError("نهاية دوام المواعيد يجب أن تكون بعد بدايته")
  if (value.bed_product_id) await assertServiceProduct(value.bed_product_id)
  if (value.vat_percent > 0 && !value.tax_account_id) throw new HospitalError("حدد حساب الضريبة أو اجعل نسبة الضريبة صفراً")
  await sql`INSERT INTO hos_settings (key, value) VALUES ('general', ${JSON.stringify(value)}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
  return value
}

/** الرقم التالي لمستند (ملف/تسجيل/طلب مختبر/أشعة) داخل المعاملة الحالية */
export async function nextNo(key: string, prefix: string, width = 7) {
  const [row] = (await sql`
    INSERT INTO hos_counters (key, last_no) VALUES (${key}, 1)
    ON CONFLICT (key) DO UPDATE SET last_no = hos_counters.last_no + 1 RETURNING last_no
  `) as any[]
  return `${prefix}${String(row.last_no).padStart(width, "0")}`
}

// ------------------------------------------------------------------
// التعريفات (جداول بسيطة)
// ------------------------------------------------------------------
type FieldType = "text" | "num" | "id" | "bool" | "user"
const LOOKUPS: Record<string, { table: string; fields: Record<string, FieldType>; required: string[]; label: string }> = {
  department: { table: "hos_departments", label: "القسم", fields: { code: "text", name: "text", kind: "text", warehouse_id: "id", stock_template_id: "id", is_active: "bool" }, required: ["name"] },
  specialty: { table: "hos_specialties", label: "التخصص", fields: { name: "text", is_active: "bool" }, required: ["name"] },
  doctor: {
    table: "hos_doctors", label: "الطبيب",
    fields: { code: "text", name: "text", specialty_id: "id", department_id: "id", phone: "text", license_no: "text", consultation_fee: "num", followup_fee: "num", followup_days: "num", user_id: "user", is_active: "bool" },
    required: ["name"],
  },
  nurse: {
    table: "hos_nurses", label: "الممرض",
    fields: { code: "text", name: "text", department_id: "id", ward_id: "id", phone: "text", license_no: "text", qualification: "text", user_id: "user", is_active: "bool" },
    required: ["name"],
  },
  service_category: { table: "hos_service_categories", label: "مجموعة الخدمات", fields: { name: "text", is_active: "bool" }, required: ["name"] },
  service: { table: "hos_services", label: "الخدمة", fields: { code: "text", name: "text", category_id: "id", price: "num", inpatient_price: "num", product_id: "id", is_active: "bool" }, required: ["name"] },
  lab_test: {
    table: "hos_lab_tests", label: "الفحص",
    fields: { code: "text", name: "text", sample_type: "text", unit: "text", normal_range: "text", low: "num", high: "num", price: "num", inpatient_price: "num", is_active: "bool" }, required: ["name"],
  },
  radiology_exam: { table: "hos_radiology_exams", label: "صورة الأشعة", fields: { code: "text", name: "text", modality: "text", price: "num", inpatient_price: "num", is_active: "bool" }, required: ["name"] },
  insurer: { table: "hos_insurers", label: "شركة التأمين", fields: { code: "text", name: "text", phone: "text", account_id: "id", default_coverage: "num", is_active: "bool" }, required: ["name"] },
  ward: { table: "hos_wards", label: "الجناح", fields: { name: "text", department_id: "id", room_class_id: "id", daily_price: "num", is_active: "bool" }, required: ["name"] },
  room_class: { table: "hos_room_classes", label: "درجة الغرفة", fields: { code: "text", name: "text", level: "text", daily_price: "num", is_active: "bool" }, required: ["name"] },
  admission_category: { table: "hos_admission_categories", label: "تصنيف الإدخال", fields: { name: "text", is_active: "bool" }, required: ["name"] },
  bed: { table: "hos_beds", label: "السرير", fields: { code: "text", ward_id: "id", room: "text", daily_price: "num", is_active: "bool" }, required: ["code", "ward_id"] },
  blood_component: {
    table: "hos_blood_components", label: "مكوّن الدم",
    fields: { code: "text", name: "text", kind: "text", shelf_days: "num", price: "num", product_id: "id", is_active: "bool" }, required: ["code", "name"],
  },
  cssd_set: {
    table: "hos_cssd_sets", label: "طقم الأدوات",
    fields: { code: "text", name: "text", method: "text", shelf_days: "num", department_id: "id", is_active: "bool" }, required: ["code", "name"],
  },
  mortuary_drawer: { table: "hos_mortuary_drawers", label: "درج المشرحة", fields: { name: "text", is_active: "bool" }, required: ["name"] },
  survey_question: { table: "hos_survey_questions", label: "سؤال الاستبيان", fields: { text: "text", kind: "text", sort: "num", is_active: "bool" }, required: ["text"] },
  dialysis_station: { table: "hos_dialysis_stations", label: "جهاز الغسيل", fields: { name: "text", hbv_only: "bool", is_active: "bool" }, required: ["name"] },
  device: {
    table: "hos_devices", label: "الجهاز",
    fields: { code: "text", name: "text", kind: "text", protocol: "text", connection: "text", modality: "text", department_id: "id", is_active: "bool" }, required: ["code", "name"],
  },
  consent_template: {
    table: "hos_consent_templates", label: "نموذج الموافقة",
    fields: { code: "text", name: "text", body: "text", requires_witness: "bool", is_active: "bool" }, required: ["code", "name", "body"],
  },
  or_room: { table: "hos_or_rooms", label: "غرفة العمليات", fields: { name: "text", is_active: "bool" }, required: ["name"] },
  diagnosis: { table: "hos_diagnoses", label: "التشخيص", fields: { code: "text", name: "text", is_active: "bool" }, required: ["name"] },
}
export const LOOKUP_KINDS = Object.keys(LOOKUPS)

const ALLERGY_CLASS_SEED: [string, string][] = [
  ["penicillin", "penicillin"], ["penicillin", "amoxicillin"], ["penicillin", "ampicillin"], ["penicillin", "cloxacillin"], ["penicillin", "piperacillin"], ["penicillin", "flucloxacillin"],
  ["cephalosporin", "cef"], ["sulfa", "sulfamethoxazole"], ["sulfa", "sulfasalazine"], ["sulfa", "sulfadiazine"],
  ["nsaid", "ibuprofen"], ["nsaid", "diclofenac"], ["nsaid", "naproxen"], ["nsaid", "ketoprofen"], ["nsaid", "mefenamic"], ["nsaid", "aspirin"], ["nsaid", "celecoxib"],
  ["aspirin", "aspirin"], ["macrolide", "erythromycin"], ["macrolide", "clarithromycin"], ["macrolide", "azithromycin"],
  ["quinolone", "ciprofloxacin"], ["quinolone", "levofloxacin"], ["quinolone", "moxifloxacin"], ["opioid", "morphine"], ["opioid", "codeine"], ["opioid", "tramadol"],
  ["contrast", "iohexol"], ["contrast", "iopamidol"], ["latex", "latex"],
]
const INTERACTION_SEED: [string, string, string, string, string][] = [
  ["warfarin", "aspirin", "major", "زيادة خطر النزف", "تجنب الجمع أو راقب INR وعلامات النزف"],
  ["warfarin", "ibuprofen", "major", "زيادة خطر النزف الهضمي", "استخدم باراسيتامول بدلاً منه"],
  ["warfarin", "diclofenac", "major", "زيادة خطر النزف الهضمي", "استخدم باراسيتامول بدلاً منه"],
  ["warfarin", "clarithromycin", "major", "ارتفاع INR", "راقب INR خلال العلاج"],
  ["warfarin", "metronidazole", "major", "ارتفاع INR بشدة", "خفض جرعة الوارفارين وراقب INR"],
  ["warfarin", "fluconazole", "major", "ارتفاع INR", "راقب INR"],
  ["simvastatin", "clarithromycin", "contraindicated", "خطر انحلال العضلات (رابدومايوليسس)", "أوقف الستاتين خلال المضاد الحيوي أو استخدم أزيثرومايسين"],
  ["atorvastatin", "clarithromycin", "major", "ارتفاع مستوى الستاتين وخطر اعتلال العضلات", "خفّض الجرعة أو أوقف مؤقتاً"],
  ["sildenafil", "nitroglycerin", "contraindicated", "هبوط ضغط شديد", "لا تُجمع"],
  ["sildenafil", "isosorbide", "contraindicated", "هبوط ضغط شديد", "لا تُجمع"],
  ["enalapril", "spironolactone", "major", "فرط بوتاسيوم الدم", "راقب البوتاسيوم ووظائف الكلى"],
  ["lisinopril", "spironolactone", "major", "فرط بوتاسيوم الدم", "راقب البوتاسيوم ووظائف الكلى"],
  ["captopril", "spironolactone", "major", "فرط بوتاسيوم الدم", "راقب البوتاسيوم"],
  ["spironolactone", "potassium", "major", "فرط بوتاسيوم الدم", "تجنب مكملات البوتاسيوم"],
  ["clopidogrel", "omeprazole", "moderate", "نقص فعالية كلوبيدوقرل", "استخدم بانتوبرازول"],
  ["ciprofloxacin", "theophylline", "major", "تسمم الثيوفيلين", "راقب المستوى أو بدّل المضاد"],
  ["tramadol", "sertraline", "major", "متلازمة السيروتونين وخطر التشنج", "تجنب أو راقب بدقة"],
  ["tramadol", "fluoxetine", "major", "متلازمة السيروتونين وخطر التشنج", "تجنب أو راقب بدقة"],
  ["methotrexate", "trimethoprim", "major", "تثبيط نقي العظم", "تجنب الجمع"],
  ["digoxin", "amiodarone", "major", "تسمم الديجوكسين", "خفّض جرعة الديجوكسين 50%"],
  ["ibuprofen", "aspirin", "moderate", "نقص الأثر الواقي للأسبرين وزيادة النزف", "أعطِ الأسبرين قبل الإيبوبروفين بساعتين"],
  ["metformin", "iohexol", "major", "حماض لبني مع الصبغة", "أوقف الميتفورمين 48 ساعة بعد الصبغة"],
  ["ceftriaxone", "calcium", "contraindicated", "ترسبات في الرئة والكلى (خاصة للرضع)", "لا تُعطى بنفس الخط الوريدي"],
  ["amlodipine", "simvastatin", "moderate", "ارتفاع مستوى السيمفاستاتين", "لا تتجاوز 20 ملغ سيمفاستاتين"],
]
const CONSENT_SEED: [string, string, string, boolean][] = [
  ["GEN", "موافقة على العلاج العام", "أنا الموقع أدناه {patient} (ملف {mrn}) أوافق على تلقي الفحوص والعلاجات اللازمة في {hospital} بإشراف الطبيب {doctor}.\nأُقرّ بأنه شُرحت لي طبيعة العلاج وفوائده ومخاطره المحتملة والبدائل المتاحة، وأُتيحت لي فرصة طرح الأسئلة.\nأعلم أن من حقي سحب هذه الموافقة في أي وقت.", false],
  ["SURG", "موافقة على عملية جراحية وتخدير", "أنا الموقع أدناه أوافق على إجراء: {procedure}\nللمريض {patient} (ملف {mrn}) على يد الطبيب {doctor} والفريق الطبي، وعلى التخدير اللازم.\nشُرحت لي طبيعة العملية ومخاطرها المحتملة (كالنزف والالتهاب ومضاعفات التخدير) والبدائل ونتائج عدم الإجراء.\nأوافق على أي إجراء إضافي ضروري لإنقاذ الحياة يتبيّن أثناء العملية، وعلى نقل الدم إذا لزم.", true],
  ["BLOOD", "موافقة على نقل الدم ومشتقاته", "أوافق على نقل الدم أو مشتقاته للمريض {patient} (ملف {mrn}) حسب تقدير الطبيب {doctor}.\nشُرحت لي فوائد نقل الدم ومخاطره النادرة (التفاعلات التحسسية والحمّى والعدوى) والبدائل الممكنة.", true],
  ["DAMA", "الخروج على مسؤولية المريض (رفض العلاج)", "أنا {patient} (ملف {mrn}) أرفض: {procedure}\nوأغادر المستشفى على مسؤوليتي رغم نصيحة الطبيب {doctor}.\nأُقرّ بأنه شُرحت لي المخاطر المترتبة على قراري بما فيها تدهور الحالة أو الوفاة، وأُخلي مسؤولية المستشفى والفريق الطبي.", true],
]

export async function loadSetup() {
  await ensureHospitalTables()
  const [departments, specialties, doctors, service_categories, services, lab_tests, radiology_exams, insurers, diagnoses, settings, wards, beds, or_rooms, blood_components, dialysis_stations, cssd_sets, mortuary_drawers, survey_questions, consent_templates, devices, room_classes, admission_categories, nurses] = await Promise.all([
    sql`SELECT * FROM hos_departments ORDER BY id`,
    sql`SELECT * FROM hos_specialties ORDER BY name`,
    sql`SELECT d.*, s.name AS specialty_name, dp.name AS department_name, u.full_name AS user_name
        FROM hos_doctors d LEFT JOIN hos_specialties s ON s.id = d.specialty_id LEFT JOIN hos_departments dp ON dp.id = d.department_id
        LEFT JOIN user_settings u ON u.user_id::text = d.user_id ORDER BY d.name`,
    sql`SELECT * FROM hos_service_categories ORDER BY id`,
    sql`SELECT s.*, c.name AS category_name, p.product_name FROM hos_services s LEFT JOIN hos_service_categories c ON c.id = s.category_id
        LEFT JOIN products p ON p.id = s.product_id ORDER BY s.name`,
    sql`SELECT * FROM hos_lab_tests ORDER BY name`,
    sql`SELECT * FROM hos_radiology_exams ORDER BY name`,
    sql`SELECT i.*, a.code AS account_code, a.name AS account_name FROM hos_insurers i LEFT JOIN account_tbl a ON a.id = i.account_id ORDER BY i.name`,
    sql`SELECT * FROM hos_diagnoses ORDER BY code NULLS LAST, name LIMIT 5000`,
    getHospitalSettings(),
    sql`SELECT w.*, d.name AS department_name, (SELECT COUNT(*)::int FROM hos_beds b WHERE b.ward_id = w.id AND b.is_active) AS beds
        FROM hos_wards w LEFT JOIN hos_departments d ON d.id = w.department_id ORDER BY w.name`,
    sql`SELECT b.*, w.name AS ward_name FROM hos_beds b JOIN hos_wards w ON w.id = b.ward_id ORDER BY w.name, b.room NULLS LAST, b.code`,
    sql`SELECT * FROM hos_or_rooms ORDER BY id`,
    sql`SELECT c.*, p.product_name FROM hos_blood_components c LEFT JOIN products p ON p.id = c.product_id ORDER BY c.id`,
    sql`SELECT * FROM hos_dialysis_stations ORDER BY id`,
    sql`SELECT s.*, d.name AS department_name FROM hos_cssd_sets s LEFT JOIN hos_departments d ON d.id = s.department_id ORDER BY s.code`,
    sql`SELECT * FROM hos_mortuary_drawers ORDER BY id`,
    sql`SELECT q.*, (SELECT COUNT(*)::int FROM hos_survey_answers a WHERE a.question_id = q.id) AS answers FROM hos_survey_questions q ORDER BY q.sort, q.id`,
    sql`SELECT * FROM hos_consent_templates ORDER BY code`,
    sql`SELECT id, code, name, kind, protocol, connection, modality, department_id, is_active, last_seen_at, key_created_at, api_key_hash IS NOT NULL AS has_key FROM hos_devices ORDER BY code`,
    sql`SELECT * FROM hos_room_classes ORDER BY level, name`,
    sql`SELECT * FROM hos_admission_categories ORDER BY name`,
    sql`SELECT n.*, dp.name AS department_name, w.name AS ward_name, u.full_name AS user_name FROM hos_nurses n LEFT JOIN hos_departments dp ON dp.id = n.department_id
        LEFT JOIN hos_wards w ON w.id = n.ward_id LEFT JOIN user_settings u ON u.user_id::text = n.user_id ORDER BY n.name`,
  ])
  return { departments, specialties, doctors, service_categories, services, lab_tests, radiology_exams, insurers, diagnoses, settings, wards, beds, or_rooms, blood_components, dialysis_stations, cssd_sets, mortuary_drawers, survey_questions, consent_templates, devices, room_classes, admission_categories, nurses }
}

/** قوائم نون لشاشة الإعدادات: الدفاتر، الفروع، المستودعات، أصناف الخدمات، المستخدمون (لربط الأطباء) */
export async function settingsOptions() {
  await ensureHospitalTables()
  const [books, branches, warehouses, products, users, price_categories] = await Promise.all([
    sql`SELECT id, name FROM voucher_books_tbl ORDER BY name`,
    // فروع الشركة فقط — جدول branches يضم فروع البنوك أيضاً (is_bank_branch / bank_id)
    sql`SELECT id, branch_name AS name FROM branches WHERE COALESCE(status, 1) <> 3 AND bank_id IS NULL AND NOT COALESCE((to_jsonb(branches)->>'is_bank_branch')::boolean, false) ORDER BY id`,
    sql`SELECT id, warehouse_name AS name FROM warehouses ORDER BY id`,
    sql`SELECT id, product_code AS code, product_code || ' - ' || product_name AS name FROM products
        WHERE COALESCE(type, 1) = 2 AND COALESCE(deleted, false) = false AND COALESCE(status, 1) <> 3 ORDER BY product_name LIMIT 3000`,
    sql`SELECT user_id::text AS id, COALESCE(NULLIF(full_name, ''), username, email) AS name FROM user_settings WHERE is_active ORDER BY 2`,
    sql`SELECT id, name FROM pricecategory ORDER BY id`,
  ])
  return { books, branches, warehouses, products, users, price_categories }
}

const id_of = (input: any) => idOrNull(input?.id)

export async function saveLookup(kind: string, input: any) {
  await ensureHospitalTables()
  const def = LOOKUPS[kind]
  if (!def) throw new HospitalError("نوع التعريف غير معروف")
  const values: Record<string, unknown> = {}
  for (const [key, type] of Object.entries(def.fields)) {
    const raw = input[key]
    values[key] = type === "bool" ? (raw == null ? true : Boolean(raw)) : type === "num" ? numOrNull(raw) : type === "id" ? idOrNull(raw)
      : type === "user" ? (text(raw, 80) || null) : (text(raw, key === "body" ? 6000 : key === "name" || key === "text" ? 250 : 120) || null)
  }
  for (const key of def.required) if (!values[key]) throw new HospitalError(key === "ward_id" ? "اختر الجناح" : key === "code" ? `أدخل رمز ${def.label}` : `أدخل اسم ${def.label}`)
  if (kind === "bed" && id_of(input)) {
    const [busy] = (await sql`SELECT 1 FROM hos_admissions WHERE bed_id = ${id_of(input)} AND status = 'admitted'`) as any[]
    if (busy && values.is_active === false) throw new HospitalError("لا يُوقف سرير مشغول بمريض")
  }
  for (const [key, type] of Object.entries(def.fields)) if (type === "num" && values[key] != null && Number(values[key]) < 0) throw new HospitalError("المبالغ والنسب يجب ألا تكون سالبة")
  if (kind === "insurer" && Number(values.default_coverage) > 100) throw new HospitalError("نسبة التغطية بين 0 و 100")
  for (const key of ["consultation_fee", "followup_fee", "price", "default_coverage"]) if (key in values && values[key] == null) values[key] = 0
  // سعر المنوَّمين فارغ ⇐ نفس سعر المراجعين
  if ("inpatient_price" in values && values.inpatient_price == null) values.inpatient_price = values.price ?? 0
  if (kind === "doctor" && values.followup_days == null) values.followup_days = 7
  if (kind === "department" && !values.kind) values.kind = "clinic"
  if (kind === "room_class") {
    const level = String(values.level || "1").toLowerCase()
    if (!["1", "2", "3", "icu"].includes(level)) throw new HospitalError("مستوى الدرجة: 1 أو 2 أو 3 أو icu")
    values.level = level
    if (num(values.daily_price) < 0) throw new HospitalError("الأجرة اليومية لا تكون سالبة")
  }
  if (kind === "device") {
    values.kind = values.kind === "radiology" ? "radiology" : "lab"
    values.protocol = ["ASTM", "HL7", "DICOM", "FILE"].includes(String(values.protocol)) ? values.protocol : values.kind === "radiology" ? "DICOM" : "ASTM"
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(String(values.code || ""))) throw new HospitalError("رمز الجهاز: أحرف لاتينية وأرقام فقط")
    const [taken] = (await sql`SELECT 1 FROM hos_devices WHERE lower(code) = lower(${String(values.code)}) AND id <> ${idOrNull(input.id) || 0}`) as any[]
    if (taken) throw new HospitalError("رمز الجهاز مستخدم")
  }
  const id = idOrNull(input.id)
  if (kind === "doctor" && values.user_id) {
    const [taken] = (await sql`SELECT name FROM hos_doctors WHERE user_id = ${values.user_id as string} AND id <> ${id || 0}`) as any[]
    if (taken) throw new HospitalError(`هذا المستخدم مرتبط بالطبيب ${taken.name}`)
  }
  if (kind === "nurse" && values.user_id) {
    const [taken] = (await sql`SELECT name FROM hos_nurses WHERE user_id = ${values.user_id as string} AND id <> ${id || 0}`) as any[]
    if (taken) throw new HospitalError(`هذا المستخدم مرتبط بالممرض ${taken.name}`)
  }
  if ((kind === "service" || kind === "blood_component") && values.product_id) await assertServiceProduct(Number(values.product_id))
  if (kind === "blood_component") {
    if (!["rbc", "plasma", "platelet"].includes(String(values.kind))) values.kind = "rbc"
    if (!(Number(values.shelf_days) > 0)) throw new HospitalError("أدخل مدة صلاحية المكوّن بالأيام")
  }
  if (kind === "cssd_set") {
    if (!["steam", "eto", "plasma"].includes(String(values.method))) values.method = "steam"
    if (!(Number(values.shelf_days) > 0)) throw new HospitalError("أدخل مدة بقاء الطقم معقماً بالأيام")
  }
  if (kind === "survey_question") {
    if (!["rating", "nps", "yesno", "text"].includes(String(values.kind))) values.kind = "rating"
    if (values.sort == null) values.sort = 0
    const qid = idOrNull(input.id)
    if (qid) {
      const [q] = (await sql`SELECT kind, (SELECT COUNT(*)::int FROM hos_survey_answers a WHERE a.question_id = q.id) AS answers FROM hos_survey_questions q WHERE q.id = ${qid}`) as any[]
      if (q && Number(q.answers) > 0 && q.kind !== values.kind) throw new HospitalError("للسؤال إجابات — لا يُغيَّر نوعه (أوقفه وأضف سؤالاً جديداً)")
    }
  }
  if (kind === "dialysis_station") values.hbv_only = input.hbv_only === true // القيمة المنطقية الافتراضية «نعم» لا تناسب هذا الحقل
  const keys = Object.keys(values)
  if (id) {
    await sql.unsafe(`UPDATE ${def.table} SET ${keys.map((key, index) => `${key} = $${index + 1}`).join(", ")} WHERE id = $${keys.length + 1}`, [...keys.map((key) => values[key]), id] as any[])
    return { id }
  }
  const [row] = (await sql.unsafe(`INSERT INTO ${def.table} (${keys.join(", ")}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(", ")}) RETURNING id`, keys.map((key) => values[key]) as any[])) as any[]
  return { id: Number(row.id) }
}

export async function deleteLookup(kind: string, id: number) {
  await ensureHospitalTables()
  const def = LOOKUPS[kind]
  if (!def) throw new HospitalError("نوع التعريف غير معروف")
  try {
    await sql.unsafe(`DELETE FROM ${def.table} WHERE id = $1`, [id] as any[])
  } catch {
    throw new HospitalError(`${def.label} مستخدم في حركات — أوقفه بدل حذفه`)
  }
  // الأسعار الخاصة لا مرجع لها بعد الحذف
  const owner = kind === "insurer" || kind === "doctor" ? kind : null
  const item = ({ service: "service", lab_test: "lab", radiology_exam: "radiology" } as Record<string, string>)[kind]
  if (owner) await sql`DELETE FROM hos_special_prices WHERE owner_kind = ${owner} AND owner_id = ${id}`
  if (item) await sql`DELETE FROM hos_special_prices WHERE item_kind = ${item} AND item_id = ${id}`
}

/** صنف الفوترة يجب أن يكون خدمة (لا مخزون) */
export async function assertServiceProduct(productId: number) {
  const [product] = (await sql`SELECT product_name, type FROM products WHERE id = ${productId}`) as any[]
  if (!product) throw new HospitalError("الصنف غير موجود")
  if (Number(product.type) !== 2) throw new HospitalError(`الصنف «${product.product_name}» ليس صنف خدمة — اختر صنفاً من نوع خدمة`)
}

// ------------------------------------------------------------------
// ملفات المرضى
// ------------------------------------------------------------------
export const PATIENT_COLUMNS = ["first_name", "father_name", "grandfather_name", "family_name", "national_id", "gender", "birth_date", "blood_type", "marital_status",
  "phone", "phone2", "city", "address", "insurer_id", "policy_no", "coverage_percent", "insurance_expiry", "allergies", "chronic_diseases",
  "emergency_contact", "emergency_phone", "notes", "is_active"] as const

export async function listPatients(filters: { search?: string; limit?: number }) {
  await ensureHospitalTables()
  const words = String(filters.search || "").trim().split(/\s+/).filter(Boolean).slice(0, 5)
  const limit = Math.min(500, Math.max(1, filters.limit || 100))
  // كل كلمة يجب أن تظهر في الاسم أو رقم الملف أو الهاتف أو الهوية (مع توحيد الهمزات والتاء المربوطة)
  const norm = (value: string) => value.replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
  const patterns = words.map((word) => `%${norm(word)}%`)
  return sql`
    SELECT p.id, p.mrn, p.full_name, p.gender, p.birth_date, date_part('year', age(p.birth_date))::int AS age, p.phone, p.national_id, p.is_active,
      i.name AS insurer_name, p.created_at,
      (SELECT MAX(v.visit_date) FROM hos_visits v WHERE v.patient_id = p.id AND v.status <> 'cancelled') AS last_visit
    FROM hos_patients p LEFT JOIN hos_insurers i ON i.id = p.insurer_id
    WHERE (${patterns.length ? patterns : null}::text[] IS NULL OR (
      SELECT bool_and(translate(p.full_name || ' ' || p.mrn || ' ' || COALESCE(p.phone, '') || ' ' || COALESCE(p.national_id, ''), 'إأآةى', 'اااهي') ILIKE w)
      FROM unnest(${patterns.length ? patterns : null}::text[]) AS w))
    ORDER BY p.id DESC LIMIT ${limit}
  `
}

export async function loadPatient(id: number) {
  await ensureHospitalTables()
  const [patient] = (await sql`
    SELECT p.*, date_part('year', age(p.birth_date))::int AS age, i.name AS insurer_name, a.code AS account_code, a.name AS account_name
    FROM hos_patients p LEFT JOIN hos_insurers i ON i.id = p.insurer_id LEFT JOIN account_tbl a ON a.id = p.account_id WHERE p.id = ${id}
  `) as any[]
  return patient || null
}

export async function savePatient(input: any, userId: string) {
  await ensureHospitalTables()
  const id = idOrNull(input.id)
  const v: Record<string, unknown> = {}
  for (const key of PATIENT_COLUMNS) {
    const raw = input[key]
    if (key === "is_active") v[key] = raw == null ? true : Boolean(raw)
    else if (key === "insurer_id") v[key] = idOrNull(raw)
    else if (key === "coverage_percent") v[key] = numOrNull(raw)
    else if (key === "birth_date" || key === "insurance_expiry") v[key] = isoDate(raw)
    else if (key === "gender") v[key] = raw === "F" ? "F" : "M"
    else v[key] = text(raw, ["allergies", "chronic_diseases", "notes"].includes(key) ? 2000 : 120) || null
  }
  if (!v.first_name) throw new HospitalError("أدخل الاسم الأول")
  if (!v.family_name) throw new HospitalError("أدخل اسم العائلة")
  if (!v.national_id && (await getHospitalSettings()).require_national_id) throw new HospitalError("رقم الهوية اجباري في ملف المريض")
  if (v.birth_date && String(v.birth_date) > today()) throw new HospitalError("تاريخ الميلاد بعد اليوم")
  if (v.coverage_percent != null && (Number(v.coverage_percent) < 0 || Number(v.coverage_percent) > 100)) throw new HospitalError("نسبة التغطية بين 0 و 100")
  if (!v.insurer_id) { v.policy_no = null; v.coverage_percent = null; v.insurance_expiry = null }
  if (v.national_id) {
    const [dup] = (await sql`SELECT mrn, full_name FROM hos_patients WHERE national_id = ${v.national_id as string} AND id <> ${id || 0} LIMIT 1`) as any[]
    if (dup) throw new HospitalError(`رقم الهوية مكرر مع ملف آخر - رقم الملف ${dup.mrn} (${dup.full_name})`)
  }
  return withTenantTransaction(async () => {
    const keys = Object.keys(v)
    let patientId = id
    if (id) {
      await sql.unsafe(`UPDATE hos_patients SET ${keys.map((key, index) => `${key} = $${index + 1}`).join(", ")} WHERE id = $${keys.length + 1}`, [...keys.map((key) => v[key]), id] as any[])
    } else {
      const mrn = await nextNo("patient", "", 7)
      const [row] = (await sql.unsafe(`INSERT INTO hos_patients (mrn, insert_user, ${keys.join(", ")}) VALUES ($1, $2, ${keys.map((_, index) => `$${index + 3}`).join(", ")}) RETURNING id`,
        [mrn, userId, ...keys.map((key) => v[key])] as any[])) as any[]
      patientId = Number(row.id)
    }
    if (input.create_account) await createPatientAccount(patientId!)
    return { id: patientId }
  })
}

/** حساب ذمم خاص بالمريض (اختياري) — وإلا تُفوتر فواتيره على حساب ذمم المرضى العام في الإعدادات */
export async function createPatientAccount(patientId: number) {
  const [patient] = (await sql`SELECT * FROM hos_patients WHERE id = ${patientId}`) as any[]
  if (!patient) throw new HospitalError("المريض غير موجود")
  if (patient.account_id) return { accountId: Number(patient.account_id) }
  const settings = await getHospitalSettings()
  await ensureCustomerCompatibilityColumns()
  let hierarchy
  try {
    hierarchy = await resolveRequiredParentAccount(1, settings.patient_parent_account_id || null)
  } catch (error) {
    if (error instanceof MissingParentAccountError) throw new HospitalError("حدد «الحساب الأب لحسابات المرضى» في إعدادات المستشفى")
    throw error
  }
  const code = await generateCustomerNumber(1)
  const name = String(patient.full_name).slice(0, 100)
  const accountId = await ensureCustomerAccount({ code, name, fatherId: hierarchy.fatherId, levelNo: hierarchy.levelNo, accountType: resolveAccountType(1) })
  const [customer] = (await sql`
    INSERT INTO customers (customer_code, name, mobile1, address, status, type, isDeleted, priceCategory, account_id, id_number, registration_date, general_notes)
    VALUES (${code}, ${name}, ${patient.phone || null}, ${patient.address || null}, 'نشط', 1, false, 1, ${accountId}, ${patient.national_id || null},
      CURRENT_DATE, ${`مريض — ملف ${patient.mrn} (وحدة المستشفيات)`})
    RETURNING id
  `) as any[]
  await sql`UPDATE hos_patients SET customer_id = ${customer.id}, account_id = ${accountId} WHERE id = ${patientId}`
  return { accountId: Number(accountId) }
}

/** حساب الذمم الذي تُفوتر عليه حصة المريض */
export async function patientBillingAccount(patientId: number) {
  const [row] = (await sql`SELECT account_id FROM hos_patients WHERE id = ${patientId}`) as any[]
  if (row?.account_id) return Number(row.account_id)
  const settings = await getHospitalSettings()
  if (!settings.patient_account_id) throw new HospitalError("حدد «حساب ذمم المرضى» في إعدادات المستشفى")
  return settings.patient_account_id
}

/** الممرض المرتبط بالمستخدم الحالي (محطة التمريض: قسمه الافتراضي) */
export async function nurseForUser(userId: string) {
  await ensureHospitalTables()
  const [row] = (await sql`SELECT id, name, department_id, ward_id FROM hos_nurses WHERE user_id = ${userId} AND is_active`) as any[]
  return row ? { id: Number(row.id), name: String(row.name), department_id: row.department_id ? Number(row.department_id) : null, ward_id: row.ward_id ? Number(row.ward_id) : null } : null
}

/** الطبيب المرتبط بالمستخدم الحالي (صفحة الطبيب) */
export async function doctorForUser(userId: string) {
  await ensureHospitalTables()
  const [row] = (await sql`SELECT id, name FROM hos_doctors WHERE user_id = ${userId} AND is_active`) as any[]
  return row ? { id: Number(row.id), name: String(row.name) } : null
}

// ------------------------------------------------------------------
// التسعير: سعر المراجعين/المنوَّمين، وأسعار خاصة لكل شركة تأمين (تعاقد) ولكل طبيب
// الأولوية: سعر شركة التأمين ⇐ سعر الطبيب ⇐ سعر القائمة
// ------------------------------------------------------------------
export type PriceItemKind = "service" | "lab" | "radiology"
export type PriceOwnerKind = "insurer" | "doctor"
export const PRICE_ITEM_TABLES: Record<PriceItemKind, string> = { service: "hos_services", lab: "hos_lab_tests", radiology: "hos_radiology_exams" }
export type PriceContext = { inpatient: boolean; insurerId: number | null; doctorId: number | null }
const ACTIVE_INSURER_SQL = `CASE WHEN p.insurance_expiry IS NOT NULL AND p.insurance_expiry < CURRENT_DATE THEN NULL ELSE p.insurer_id END`

/** سياق تسعير الزيارة: زيارة الإدخال ⇐ سعر المنوَّمين؛ الشركة = المثبتة على الزيارة وإلا تأمين المريض الساري؛ الطبيب = طبيب الزيارة */
export async function visitPriceContext(visitId: number, doctorId?: number | null): Promise<PriceContext> {
  const [row] = (await sql.unsafe(`
    SELECT v.kind, v.doctor_id, CASE WHEN v.insurance_set THEN v.insurer_id ELSE ${ACTIVE_INSURER_SQL} END AS insurer_id
    FROM hos_visits v JOIN hos_patients p ON p.id = v.patient_id WHERE v.id = $1`, [visitId])) as any[]
  const doctor = doctorId ?? (row?.doctor_id ? Number(row.doctor_id) : null)
  return { inpatient: row?.kind === "inpatient", insurerId: row?.insurer_id ? Number(row.insurer_id) : null, doctorId: doctor }
}

/** قبل وجود الزيارة: منوَّم إن كان له إدخال قائم */
export async function patientPriceContext(patientId: number, doctorId: number | null = null): Promise<PriceContext> {
  const [row] = (await sql.unsafe(`
    SELECT ${ACTIVE_INSURER_SQL} AS insurer_id, EXISTS (SELECT 1 FROM hos_admissions a WHERE a.patient_id = p.id AND a.status = 'admitted') AS admitted
    FROM hos_patients p WHERE p.id = $1`, [patientId])) as any[]
  return { inpatient: !!row?.admitted, insurerId: row?.insurer_id ? Number(row.insurer_id) : null, doctorId }
}

/** السعر النهائي لكل بند حسب الأولوية؛ في السعر الخاص: منوَّم ⇐ سعر المنوَّمين فيه وإلا سعره العام */
export async function itemPrices(kind: PriceItemKind, ids: number[], ctx: PriceContext): Promise<Map<number, number>> {
  const table = PRICE_ITEM_TABLES[kind]
  if (!table || !ids.length) return new Map()
  const special = (alias: string) => `(CASE WHEN $3 THEN COALESCE(${alias}.inpatient_price, ${alias}.price) ELSE ${alias}.price END)`
  const rows = (await sql.unsafe(`
    SELECT c.id, COALESCE(${special("ip")}, ${special("dp")}, CASE WHEN $3 THEN c.inpatient_price ELSE c.price END) AS price
    FROM ${table} c
    LEFT JOIN hos_special_prices ip ON ip.owner_kind = 'insurer' AND ip.owner_id = $2 AND ip.item_kind = $4 AND ip.item_id = c.id
    LEFT JOIN hos_special_prices dp ON dp.owner_kind = 'doctor' AND dp.owner_id = $5 AND dp.item_kind = $4 AND dp.item_id = c.id
    WHERE c.id = ANY($1::int[])`, [ids, ctx.insurerId, ctx.inpatient, kind, ctx.doctorId])) as any[]
  return new Map(rows.map((r) => [Number(r.id), Number(r.price) || 0]))
}
export async function itemPrice(kind: PriceItemKind, id: number, ctx: PriceContext) {
  return (await itemPrices(kind, [id], ctx)).get(id) ?? 0
}

const OWNER_TABLES: Record<PriceOwnerKind, [string, string]> = { insurer: ["hos_insurers", "شركة التأمين"], doctor: ["hos_doctors", "الطبيب"] }

/** قائمة الأسعار الخاصة لشركة/طبيب: كل البنود الفعّالة مع سعر القائمة والسعر الخاص (فارغ = غير محدد) */
export async function specialPriceList(ownerKind: PriceOwnerKind, ownerId: number, kind: PriceItemKind) {
  await ensureHospitalTables()
  const table = PRICE_ITEM_TABLES[kind]
  if (!table || !OWNER_TABLES[ownerKind]) throw new HospitalError("نوع غير معروف")
  const extra = kind === "service" ? "cat.name AS group_name" : kind === "lab" ? "c.sample_type AS group_name" : "c.modality AS group_name"
  const join = kind === "service" ? "LEFT JOIN hos_service_categories cat ON cat.id = c.category_id" : ""
  return sql.unsafe(`
    SELECT c.id AS item_id, c.code, c.name, ${extra}, c.price AS list_price, c.inpatient_price AS list_inpatient_price,
      sp.price, sp.inpatient_price, sp.updated_at
    FROM ${table} c ${join} LEFT JOIN hos_special_prices sp ON sp.owner_kind = $1 AND sp.owner_id = $2 AND sp.item_kind = $3 AND sp.item_id = c.id
    WHERE c.is_active OR sp.id IS NOT NULL ORDER BY c.name`, [ownerKind, ownerId, kind])
}

/** حفظ الأسعار الخاصة: السعر الفارغ يحذف السعر الخاص (يعود لسعر القائمة) */
export async function saveSpecialPrices(ownerKind: PriceOwnerKind, ownerId: number, kind: PriceItemKind, rows: any[], userId: string) {
  await ensureHospitalTables()
  const owner = OWNER_TABLES[ownerKind]
  if (!PRICE_ITEM_TABLES[kind] || !owner) throw new HospitalError("نوع غير معروف")
  const [exists] = (await sql.unsafe(`SELECT id FROM ${owner[0]} WHERE id = $1`, [ownerId])) as any[]
  if (!exists) throw new HospitalError(`${owner[1]} غير موجود`)
  const clean = (Array.isArray(rows) ? rows : []).map((r) => {
    const price = r.price === "" || r.price == null ? null : Number(r.price)
    const inpatient = r.inpatient_price === "" || r.inpatient_price == null ? null : Number(r.inpatient_price)
    if ((price != null && !(price >= 0)) || (inpatient != null && !(inpatient >= 0))) throw new HospitalError("الأسعار يجب ألا تكون سالبة")
    if (price == null && inpatient != null) throw new HospitalError("أدخل سعر المراجعين قبل سعر المنوَّمين")
    return { itemId: Number(r.item_id), price, inpatient }
  }).filter((r) => r.itemId > 0)
  return withTenantTransaction(async () => {
    let saved = 0, removed = 0
    for (const r of clean) {
      if (r.price == null) {
        const del = (await sql`DELETE FROM hos_special_prices WHERE owner_kind = ${ownerKind} AND owner_id = ${ownerId} AND item_kind = ${kind} AND item_id = ${r.itemId} RETURNING id`) as any[]
        removed += del.length
        continue
      }
      await sql`
        INSERT INTO hos_special_prices (owner_kind, owner_id, item_kind, item_id, price, inpatient_price, updated_by)
        VALUES (${ownerKind}, ${ownerId}, ${kind}, ${r.itemId}, ${r.price}, ${r.inpatient}, ${userId})
        ON CONFLICT (owner_kind, owner_id, item_kind, item_id) DO UPDATE SET price = EXCLUDED.price, inpatient_price = EXCLUDED.inpatient_price,
          updated_by = EXCLUDED.updated_by, updated_at = now()`
      saved++
    }
    return { saved, removed }
  })
}
