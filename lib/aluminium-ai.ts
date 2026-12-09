import sql from "@/lib/database"
import { aluDashboard, aluCollectionsReport, aluProductionReport } from "@/lib/aluminium-reports"
import { getAluProjectFinance } from "@/lib/aluminium-contracts"
import { ALU_PROJECT_STATUSES } from "@/lib/aluminium-shared"
import { ensureAluProjectTables } from "@/lib/aluminium-projects"
import { ensureAluProductionTables } from "@/lib/aluminium-production"
import { ensureProductionTables } from "@/lib/production-vouchers"
import { ensureAluContractTables } from "@/lib/aluminium-contracts"
import { ensureAluInstallationTables } from "@/lib/aluminium-installation"

async function ensureTables() {
  await ensureAluProjectTables(); await ensureProductionTables(); await ensureAluProductionTables(); await ensureAluContractTables(); await ensureAluInstallationTables()
}

// أدوات المساعد الذكي للألمنيوم (المرحلة J): قراءة فقط — لا تُنشئ ولا تعدّل شيئاً. التحقق من الوحدة والصلاحيات يتم في
// app/api/ai-assistant/chat/route.ts قبل استدعاء هذه الدوال (alu_reports / alu_project / alu_contract).

const label = (status: string) => ALU_PROJECT_STATUSES.find((row) => row.value === status)?.label || status

export async function aluAiOverview() {
  await ensureTables()
  const data = await aluDashboard()
  return {
    kpis: data.kpis,
    projects_by_stage: data.statuses.map((row) => ({ stage: label(row.status), count: row.count })),
    last_3_months: data.months.slice(-3),
    overdue_aging: data.aging,
  }
}

/** مشروع بالرمز أو الاسم أو اسم العميل: المرحلة، العرض، أوامر التصنيع، التركيب، البلاغات، والمالية (إن سُمح) */
export async function aluAiProject(search: string, withFinance: boolean) {
  await ensureTables()
  const like = `%${search.trim()}%`
  const projects = await sql`
    SELECT p.id, p.code, p.name, p.status, p.due_date::text AS due_date, a.name AS customer_name
    FROM alu_projects_tbl p LEFT JOIN account_tbl a ON a.id = p.customer_account_id
    WHERE p.code ILIKE ${like} OR p.name ILIKE ${like} OR COALESCE(a.name, '') ILIKE ${like}
    ORDER BY (LOWER(p.code) = LOWER(${search.trim()})) DESC, p.id DESC LIMIT 3` as any[]
  if (!projects.length) return { found: 0, message: "لا يوجد مشروع ألمنيوم مطابق" }
  const result = []
  for (const project of projects) {
    const [quote] = await sql`SELECT quote_no, status, grand_total, quote_date::text AS quote_date FROM alu_quotes_tbl WHERE project_id = ${project.id} ORDER BY id DESC LIMIT 1` as any[]
    const workOrders = (await aluProductionReport(null, null)).filter((row: any) => row.project_code === project.code)
      .map((row: any) => ({ wo_no: row.wo_no, status: row.status, quantity: row.quantity, received: row.received, progress_pct: row.progress_pct, due_date: row.due_date, late_days: row.late_days }))
    const [install] = await sql`
      SELECT COUNT(*) FILTER (WHERE status = 'completed')::int AS completed, COUNT(*) FILTER (WHERE status IN ('scheduled', 'in_progress'))::int AS open,
        MIN(scheduled_date) FILTER (WHERE status IN ('scheduled', 'in_progress'))::text AS next_visit
      FROM alu_installations_tbl WHERE project_id = ${project.id}` as any[]
    const tickets = await sql`SELECT code, issue_type, priority, status, under_warranty, reported_date::text AS reported_date FROM alu_service_tickets_tbl
      WHERE project_id = ${project.id} AND status NOT IN ('closed', 'cancelled') ORDER BY id DESC LIMIT 5` as any[]
    let finance: any = "لا تملك صلاحية عقود ومالية المشاريع"
    if (withFinance) {
      const full = await getAluProjectFinance(Number(project.id))
      finance = full ? { contract_no: full.contract?.contract_no || null, contract_status: full.contract?.status || null, ...full.summary,
        overdue_milestones: full.milestones.filter((row: any) => row.state === "overdue").map((row: any) => ({ title: row.title, due_date: row.due_date, remaining: row.remaining })) } : null
    }
    result.push({ code: project.code, name: project.name, customer: project.customer_name, stage: label(project.status), due_date: project.due_date,
      latest_quote: quote || null, work_orders: workOrders, installations: install, open_tickets: tickets, finance })
  }
  return { found: result.length, projects: result }
}

/** ما يحتاج متابعة الآن: أوامر متأخرة، دفعات متأخرة، بلاغات عاجلة، زيارات تركيب فات موعدها */
export async function aluAiAlerts(withFinance: boolean) {
  await ensureTables()
  const late = (await aluProductionReport(null, null)).filter((row: any) => row.late_days > 0)
    .sort((a: any, b: any) => b.late_days - a.late_days).slice(0, 10)
    .map((row: any) => ({ wo_no: row.wo_no, project: `${row.project_code} ${row.project_name}`, due_date: row.due_date, late_days: row.late_days, progress_pct: row.progress_pct }))
  const urgent = await sql`
    SELECT t.code, p.code AS project_code, t.issue_type, t.priority, t.status, t.reported_date::text AS reported_date
    FROM alu_service_tickets_tbl t JOIN alu_projects_tbl p ON p.id = t.project_id
    WHERE t.status NOT IN ('resolved', 'closed', 'cancelled') AND t.priority IN ('urgent', 'high') ORDER BY t.priority DESC, t.id LIMIT 10` as any[]
  const visits = await sql`
    SELECT n.code, p.code AS project_code, n.scheduled_date::text AS scheduled_date, n.status FROM alu_installations_tbl n JOIN alu_projects_tbl p ON p.id = n.project_id
    WHERE n.status IN ('scheduled', 'in_progress') AND n.scheduled_date < CURRENT_DATE ORDER BY n.scheduled_date LIMIT 10` as any[]
  const overdue = withFinance
    ? (await aluCollectionsReport()).filter((row) => row.bucket !== "paid" && row.bucket !== "not_due").sort((a, b) => b.days_overdue - a.days_overdue).slice(0, 10)
      .map((row) => ({ project: row.project_code, customer: row.customer_name, milestone: row.title, due_date: row.due_date, remaining: row.remaining, days_overdue: row.days_overdue }))
    : "لا تملك صلاحية عقود ومالية المشاريع"
  return { late_work_orders: late, overdue_milestones: overdue, urgent_tickets: urgent, missed_installation_visits: visits }
}
