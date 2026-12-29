import { AsyncLocalStorage } from "node:async_hooks"
import sql, { withTenantTransaction } from "@/lib/database"
import { withZonedInstants } from "@/lib/db-timestamps"
import { runSchemaOnce } from "@/lib/schema-once"
import { createNotification } from "@/lib/notifications"
import { hasNamedPermission, isSystemAdmin } from "@/lib/permissions"
import { TRANSACTION_PERMISSION_CATEGORY, permissionDisplayName, transactionPermissionName, type TransactionAction, type TransactionFamily } from "@/lib/transaction-permission-definitions"
import {
  ASSIGNMENT_MODES, CONDITION_OPS, HOLD_REASONS, ITEM_GROUP_ATTRIBUTE, ITEM_QTY_ATTRIBUTE, matchingTransitions,
  type AssignmentMode, type ConditionOp,
} from "@/lib/task-orders-shared"

// كل إجراء بالمحرك يعدّل أكثر من صف (بدء/إنهاء/رفض/تحويل/حفظ خطوات...) يُنفَّذ بمعاملة واحدة —
// سابقاً كان فشل أي استعلام وسط السلسلة يترك المهمة نصف منفَّذة (مكتملة بلا مرحلة تالية مثلاً).
// الإشعارات تُؤجَّل لما بعد COMMIT: فشل استعلام إشعار داخل المعاملة يُفسدها كلها بـPostgreSQL، ولا
// معنى لإشعار بإجراء قد يُلغى. الاستدعاءات المتداخلة (completeStepForOrder ← completeTask) تنضم
// للمعاملة الخارجية نفسها.
const pendingNotifications = new AsyncLocalStorage<Array<() => Promise<void>>>()

async function runAtomic<T>(fn: () => Promise<T>): Promise<T> {
  if (pendingNotifications.getStore()) return fn()
  const queue: Array<() => Promise<void>> = []
  const result = await pendingNotifications.run(queue, () => withTenantTransaction(fn))
  for (const send of queue) await send()
  return result
}

// قفل صف الصنف طوال المعاملة: يُسلسل كل الإجراءات المتزامنة على نفس الصنف — يمنع إنهاءً مزدوجاً
// بنقرتين، ويمنع ضياع التقاء AND حين يُنهي فرعان متوازيان في اللحظة نفسها (كلاهما كان يرى الفرع
// الآخر غير مكتمل فلا تُنشأ خطوة الالتقاء إطلاقاً).
async function lockInstanceItem(instanceId: number) {
  await sql`
    SELECT i.id FROM task_order_items i
    JOIN task_step_instances si ON si.order_item_id = i.id
    WHERE si.id = ${instanceId}
    FOR UPDATE OF i
  `
}

const PRIORITY_RANK_SQL = sql.unsafe(
  "CASE i.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 WHEN 'low' THEN 3 ELSE 2 END",
)

// محرك "تتبع أوامر العمل" — نظام تتبع طلبيات متعدد الفروع/الأقسام مبني على سير عمل موصوف كرسم
// بياني موجَّه (DAG): كل صنف طلبية (order_item) يمرّ عبر خطوات (workflow_steps) مترابطة بانتقالات
// (workflow_transitions) قد تتفرّع بالتوازي (AND) أو تتفرّع شرطياً (XOR عبر شروط متنافية) وتلتقي
// لاحقاً (join_type). "تعريف" الخطوة (WorkflowStep) منفصل تماماً عن "نسخة تنفيذها" الفعلية لكل صنف
// (StepInstance) — تعديل سير عمل مستخدَم فعلياً لا يُصحّح الأصناف الجارية عليه، بل يُنشئ نسخة
// (version) جديدة يعمل بها الجديد فقط. سجلّ التنفيذ (execution_logs) إضافة فقط (Insert-only) أبداً
// لا UPDATE/DELETE — منه تُحسب مدد العمل ويُبنى مسار التدقيق الكامل. بادئة task_ على كل الجداول
// لتفادي أي تعارض مع نظام طلبيات المبيعات/المشتريات القائم في هذا المشروع.

// كان وعداً واحداً على مستوى العملية (tablesReady) فتُرقّى أول شركة تصل فقط وتبقى البقية بلا الأعمدة الجديدة
// حتى إعادة تشغيل الخادم. runSchemaOnce: مرة لكل قاعدة شركة، وتُعاد تلقائياً عند تعديل نص هذه الدالة.
export function ensureTaskOrderTables(): Promise<void> {
  return runSchemaOnce("lib/task-orders.ts#ensureTaskOrderTables", async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS task_branches (
          id SERIAL PRIMARY KEY,
          code VARCHAR(20) UNIQUE NOT NULL,
          name VARCHAR(150) NOT NULL,
          is_active BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `
      // branch_id يشير إلى جدول "branches" العام (تعريفات الفروع الحقيقية في النظام) لا إلى
      // task_branches المحلي — بلا قيد FK صريح عابر للوحدات (نفس أسلوب هذا المشروع في ربط جداول
      // من وحدات مختلفة، كـitem_id في task_workflows أعلاه)، تفادياً لتعطّل الترحيل لو تضاربت
      // معرّفات الفروع القديمة عند التبديل من task_branches. القيد القديم يُزال أدناه لأي قاعدة
      // بيانات أُنشئت قبل هذا التغيير.
      await sql`
        CREATE TABLE IF NOT EXISTS task_sections (
          id SERIAL PRIMARY KEY,
          name VARCHAR(150) NOT NULL,
          description TEXT,
          branch_id INTEGER,
          is_active BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `
      await sql`ALTER TABLE task_sections ADD COLUMN IF NOT EXISTS branch_id INTEGER`
      await sql`ALTER TABLE task_sections DROP CONSTRAINT IF EXISTS task_sections_branch_id_fkey`
      // عضوية قسم: علاقة N:M عمداً (خلافاً لِـ"قسم واحد فقط للمستخدم" بالمواصفة) — تعميم بسيط لا
      // يكسر أياً من قواعد العمل المذكورة (R1 تبقى صحيحة لكل صف عضوية على حدة)، ويسمح لموظف يغطّي
      // أكثر من قسم دون حلول التفافية إدارية.
      await sql`
        CREATE TABLE IF NOT EXISTS task_section_users (
          id SERIAL PRIMARY KEY,
          section_id INTEGER NOT NULL REFERENCES task_sections(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES user_settings(user_id) NOT NULL,
          is_manager BOOLEAN DEFAULT false,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(section_id, user_id)
        )
      `
      // type: 'general' (افتراضي لِـitem_type) أو 'group' (خاص بمجموعة أصناف عبر group_id — يُقارَن
      // بـitem_groups.id) أو 'specific' (خاص بصنف/أصناف محددة — عبر task_workflow_items أدناه، لا
      // item_id وحده، لأن الشاشة تسمح باختيار أكثر من صنف). لا قيد FK صريح على group_id/item_id عبر
      // الوحدات، أسوةً بأسلوب هذا المشروع بربط الجداول عبر الوحدات المختلفة. version: يُنشئ صفاً
      // جديداً بدل تعديل صف قائم عند تعديل سير عمل عليه أصناف طلبية جارية فعلاً — الأصناف القائمة
      // تبقى مرتبطة بمعرّف الإصدار القديم (workflow_id) دون أي تأثير، بينما is_active يُنقَل
      // للإصدار الجديد فقط.
      await sql`
        CREATE TABLE IF NOT EXISTS task_workflows (
          id SERIAL PRIMARY KEY,
          name VARCHAR(150) NOT NULL,
          description TEXT,
          type VARCHAR(20) NOT NULL DEFAULT 'general',
          item_id INTEGER,
          item_type VARCHAR(100),
          group_id INTEGER,
          branch_id INTEGER,
          status INTEGER NOT NULL DEFAULT 1,
          version INTEGER NOT NULL DEFAULT 1,
          is_active BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `
      await sql`ALTER TABLE task_workflows ADD COLUMN IF NOT EXISTS group_id INTEGER`
      // branch_id يشير إلى جدول "branches" العام (نفس أسلوب task_sections.branch_id) — NULL يعني
      // "الكل" (يطبَّق على كل الفروع). لا قيد FK صريح عابر للوحدات.
      await sql`ALTER TABLE task_workflows ADD COLUMN IF NOT EXISTS branch_id INTEGER`
      // status: 1=فعّال عادي، 2=محذوف (حذف منطقي عبر deleteWorkflow) — مختلف عن is_active التي
      // تُميّز "إصدار قديم استُبدل بآخر جديد" (يبقى قابلاً للعرض/التدقيق)؛ الحذف المنطقي (status=2)
      // يُخفي السير تماماً من القوائم (انظر تصفية status في listWorkflows).
      await sql`ALTER TABLE task_workflows ADD COLUMN IF NOT EXISTS status INTEGER NOT NULL DEFAULT 1`
      // أصناف سير عمل النوع 'specific' (قد تكون أكثر من صنف واحد) — إضافة/حذف كامل عند كل حفظ
      // خطوات (انظر saveWorkflowItems)، لا تعديل تراكمي.
      await sql`
        CREATE TABLE IF NOT EXISTS task_workflow_items (
          id SERIAL PRIMARY KEY,
          workflow_id INTEGER NOT NULL REFERENCES task_workflows(id) ON DELETE CASCADE,
          product_id INTEGER NOT NULL,
          UNIQUE(workflow_id, product_id)
        )
      `
      await sql`
        CREATE TABLE IF NOT EXISTS task_workflow_steps (
          id SERIAL PRIMARY KEY,
          workflow_id INTEGER NOT NULL REFERENCES task_workflows(id) ON DELETE CASCADE,
          key VARCHAR(50) NOT NULL,
          label VARCHAR(150) NOT NULL,
          section_id INTEGER NOT NULL REFERENCES task_sections(id),
          assignment_type VARCHAR(20) NOT NULL DEFAULT 'all',
          assigned_user_id INTEGER REFERENCES user_settings(user_id),
          is_start BOOLEAN DEFAULT false,
          is_end BOOLEAN DEFAULT false,
          join_type VARCHAR(10) NOT NULL DEFAULT 'none',
          sla_hours NUMERIC,
          is_conditional BOOLEAN NOT NULL DEFAULT false,
          sla_actions TEXT[] NOT NULL DEFAULT '{}',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(workflow_id, key)
        )
      `
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS is_conditional BOOLEAN NOT NULL DEFAULT false`
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS sla_actions TEXT[] NOT NULL DEFAULT '{}'`
      // نوع الخطوة: يُحدِّد سلوك خاص إضافي بشاشة العمل (task-board) عند فتح مهمة على هذه الخطوة —
      // 'audit'/'approval' يعرضان كل أصناف نفس الطلبية مع إمكانية تعديل الكمية المطلوبة وحذف صنف،
      // 'preparation' يعرضها مع حقل "الكمية المجهزة" فقط (الكمية الأصلية للقراءة)، 'loading' يعرضها
      // للقراءة فقط ويشترط فحص كل صنف قبل إنهاء المرحلة (انظر completeTask)، و'normal' (الافتراضي)
      // يبقي السلوك الحالي دون أي لوحة إضافية.
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS step_type VARCHAR(20) NOT NULL DEFAULT 'normal'`
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS show_all_items BOOLEAN NOT NULL DEFAULT false`
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS print_barcode BOOLEAN NOT NULL DEFAULT false`
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS attachment_required BOOLEAN NOT NULL DEFAULT false`
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS mandatory BOOLEAN NOT NULL DEFAULT false`
      await sql`CREATE TABLE IF NOT EXISTS task_step_types (id SERIAL PRIMARY KEY, name VARCHAR(150) NOT NULL UNIQUE, code VARCHAR(80) UNIQUE, mandatory BOOLEAN NOT NULL DEFAULT false, show_all_items BOOLEAN NOT NULL DEFAULT false, print_barcode BOOLEAN NOT NULL DEFAULT false, attachment_required BOOLEAN NOT NULL DEFAULT false, is_active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`
      await sql`ALTER TABLE task_step_types ADD COLUMN IF NOT EXISTS code VARCHAR(80)`
      await sql`ALTER TABLE task_step_types ADD COLUMN IF NOT EXISTS attachment_required BOOLEAN NOT NULL DEFAULT false`
      await sql`UPDATE task_step_types SET code = CASE name WHEN 'خطوة عادية' THEN 'normal' WHEN 'تدقيق' THEN 'audit' WHEN 'اعتماد' THEN 'approval' WHEN 'تجهيز' THEN 'preparation' WHEN 'تحميل' THEN 'loading' ELSE 'step_' || id::text END WHERE code IS NULL`
      await sql`CREATE UNIQUE INDEX IF NOT EXISTS task_step_types_code_unique ON task_step_types(code)`
      await sql`INSERT INTO task_step_types (name, code, mandatory, show_all_items, print_barcode) VALUES ('خطوة عادية', 'normal', false, false, false), ('تدقيق', 'audit', false, true, false), ('اعتماد', 'approval', false, true, false), ('تجهيز', 'preparation', false, true, false), ('تحميل', 'loading', false, true, true) ON CONFLICT (code) DO NOTHING`
      await sql`
        CREATE TABLE IF NOT EXISTS task_workflow_transitions (
          id SERIAL PRIMARY KEY,
          workflow_id INTEGER NOT NULL REFERENCES task_workflows(id) ON DELETE CASCADE,
          from_step_id INTEGER NOT NULL REFERENCES task_workflow_steps(id) ON DELETE CASCADE,
          to_step_id INTEGER NOT NULL REFERENCES task_workflow_steps(id) ON DELETE CASCADE,
          condition_key VARCHAR(100),
          condition_value VARCHAR(200),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `
      await sql`
        CREATE TABLE IF NOT EXISTS task_customer_orders (
          id SERIAL PRIMARY KEY,
          order_code VARCHAR(30) UNIQUE,
          customer_id INTEGER,
          status VARCHAR(20) NOT NULL DEFAULT 'in_progress',
          priority VARCHAR(20) NOT NULL DEFAULT 'normal',
          created_by INTEGER REFERENCES user_settings(user_id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          completed_at TIMESTAMP
        )
      `
      // source_order_id: يشير إلى الطلب الفعلي (orders.id) الذي فتح هذه الطلبية عبر الجسر في
      // lib/orders.ts createOrder — بلا قيد FK عابر للوحدات (نفس أسلوب هذا الملف). approved_at/by:
      // تُضبط بعد اكتمال كل أصناف الطلبية عبر شاشة الاعتماد النهائية (انظر lib/orders.ts
      // approveTaskCustomerOrder) — بعدها تخرج الطلبية من قائمة "قابلة للاعتماد".
      await sql`ALTER TABLE task_customer_orders ADD COLUMN IF NOT EXISTS source_order_id INTEGER`
      await sql`ALTER TABLE task_customer_orders ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP`
      await sql`ALTER TABLE task_customer_orders ADD COLUMN IF NOT EXISTS approved_by INTEGER REFERENCES user_settings(user_id)`
      // attributes: JSONB حرّة تحمل سمات الصنف (كـ"النوع الفرعي"، أو أي مفتاح/قيمة يلزم انتقالات
      // سير العمل الشرطية — condition_key/condition_value أعلاه تُقارَن مباشرة بهذا الحقل).
      await sql`
        CREATE TABLE IF NOT EXISTS task_order_items (
          id SERIAL PRIMARY KEY,
          item_code VARCHAR(30) UNIQUE,
          customer_order_id INTEGER REFERENCES task_customer_orders(id) ON DELETE CASCADE,
          title VARCHAR(255) NOT NULL,
          description TEXT,
          product_id INTEGER,
          item_type VARCHAR(100),
          qty NUMERIC,
          attributes JSONB NOT NULL DEFAULT '{}',
          workflow_id INTEGER NOT NULL REFERENCES task_workflows(id),
          priority VARCHAR(20) NOT NULL DEFAULT 'normal',
          status VARCHAR(20) NOT NULL DEFAULT 'in_workflow',
          created_by INTEGER REFERENCES user_settings(user_id),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          completed_at TIMESTAMP
        )
      `
      // prepared_qty: "الكمية المجهزة" — تُملأ فقط أثناء خطوة type='preparation' (الكمية الأصلية qty
      // تبقى للقراءة هناك). loading_checked_at/by: فحص/موافقة الصنف أثناء خطوة type='loading' —
      // completeTask يمنع إنهاء تلك الخطوة ما لم تُفحص كل أصناف نفس الطلبية.
      await sql`ALTER TABLE task_order_items ADD COLUMN IF NOT EXISTS prepared_qty NUMERIC`
      await sql`ALTER TABLE task_order_items ADD COLUMN IF NOT EXISTS loading_checked_at TIMESTAMP`
      await sql`ALTER TABLE task_order_items ADD COLUMN IF NOT EXISTS loading_checked_by VARCHAR(255)`
      // override_section_id: تحويل إداري لقسم التنفيذ الفعلي لهذه النسخة وحدها (دون المساس بتعريف
      // الخطوة المشتركة بين كل الأصناف). claimed_by_user_id فارغ + status='pending' يعني "متاحة لكل
      // أعضاء القسم" (assignment_type='all')؛ تُملأ لحظة أول Start (قفل تفاؤلي عبر شرط WHERE عند
      // التحديث) أو فوراً إن كانت assignment_type='specific'.
      await sql`
        CREATE TABLE IF NOT EXISTS task_step_instances (
          id SERIAL PRIMARY KEY,
          order_item_id INTEGER NOT NULL REFERENCES task_order_items(id) ON DELETE CASCADE,
          step_id INTEGER NOT NULL REFERENCES task_workflow_steps(id),
          status VARCHAR(20) NOT NULL DEFAULT 'pending',
          claimed_by_user_id INTEGER REFERENCES user_settings(user_id),
          override_section_id INTEGER REFERENCES task_sections(id),
          first_started_at TIMESTAMP,
          completed_at TIMESTAMP,
          rejected_at TIMESTAMP,
          parent_instance_id INTEGER REFERENCES task_step_instances(id),
          total_duration_seconds INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `
      // إضافة فقط — لا UPDATE ولا DELETE على هذا الجدول من أي دالة بالملف (مصدر الحقيقة الوحيد
      // لحساب المدد ولمسار التدقيق الكامل؛ انظر logTerminalAction التي تُدرِج صفاً جديداً دائماً
      // بدل تعديل صف 'start' القائم).
      await sql`
        CREATE TABLE IF NOT EXISTS task_execution_logs (
          id SERIAL PRIMARY KEY,
          step_instance_id INTEGER NOT NULL REFERENCES task_step_instances(id) ON DELETE CASCADE,
          order_item_id INTEGER NOT NULL REFERENCES task_order_items(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES user_settings(user_id),
          action VARCHAR(20) NOT NULL,
          at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          duration_sec INTEGER NOT NULL DEFAULT 0,
          note TEXT
        )
      `
      await sql`
        CREATE TABLE IF NOT EXISTS task_transfer_logs (
          id SERIAL PRIMARY KEY,
          step_instance_id INTEGER NOT NULL REFERENCES task_step_instances(id) ON DELETE CASCADE,
          order_item_id INTEGER NOT NULL REFERENCES task_order_items(id) ON DELETE CASCADE,
          from_section_id INTEGER,
          to_section_id INTEGER,
          from_user_id INTEGER REFERENCES user_settings(user_id),
          to_user_id INTEGER REFERENCES user_settings(user_id),
          admin_id INTEGER REFERENCES user_settings(user_id) NOT NULL,
          reason TEXT NOT NULL,
          at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `
      await sql`CREATE INDEX IF NOT EXISTS idx_task_step_instances_item ON task_step_instances(order_item_id)`
      await sql`CREATE INDEX IF NOT EXISTS idx_task_step_instances_status ON task_step_instances(status)`
      await sql`CREATE INDEX IF NOT EXISTS idx_task_step_instances_claim ON task_step_instances(claimed_by_user_id)`
      await sql`CREATE INDEX IF NOT EXISTS idx_task_execution_logs_instance ON task_execution_logs(step_instance_id)`
      await sql`CREATE INDEX IF NOT EXISTS idx_task_execution_logs_item ON task_execution_logs(order_item_id)`
      await sql`CREATE INDEX IF NOT EXISTS idx_task_workflow_steps_workflow ON task_workflow_steps(workflow_id)`
      await sql`CREATE INDEX IF NOT EXISTS idx_task_workflow_transitions_from ON task_workflow_transitions(from_step_id)`
      await sql`CREATE INDEX IF NOT EXISTS idx_task_section_users_user ON task_section_users(user_id)`
      // مركز العمل: سبب الإيقاف (hold_reason من HOLD_REASONS) + هل هو عائق (is_blocked يُبلَّغ به مشرفو
      // القسم) + الكمية المنجزة لهذه الخطوة. wip_limit: حد العمل المتزامن للقسم (قيد العمل + المتوقفة).
      await sql`ALTER TABLE task_step_instances ADD COLUMN IF NOT EXISTS hold_reason VARCHAR(40)`
      await sql`ALTER TABLE task_step_instances ADD COLUMN IF NOT EXISTS hold_note TEXT`
      await sql`ALTER TABLE task_step_instances ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN NOT NULL DEFAULT false`
      await sql`ALTER TABLE task_step_instances ADD COLUMN IF NOT EXISTS held_at TIMESTAMP`
      await sql`ALTER TABLE task_step_instances ADD COLUMN IF NOT EXISTS done_qty NUMERIC`
      await sql`ALTER TABLE task_sections ADD COLUMN IF NOT EXISTS wip_limit INTEGER`
      // سبب الإيقاف على صف السجل نفسه (الصف لا يُعدَّل لاحقاً) — تقارير الاختناقات تجمع الإيقافات وزمنها حسب السبب.
      await sql`ALTER TABLE task_execution_logs ADD COLUMN IF NOT EXISTS reason VARCHAR(40)`
      // مصمم سير العمل (المرحلة 2): سلّم التصعيد (ساعات التأخير قبل تنبيه مدير القسم/مسؤول النظام)،
      // أسباب الإيقاف المسموحة للخطوة (فارغ = الكل)، وإلزام تسجيل الكمية المنجزة قبل الإنهاء.
      // condition_op: eq | neq | gt | lt | else (else = يعمل فقط إن لم يتحقق أي شرط آخر خارج من نفس الخطوة).
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS escalate_manager_after_hours NUMERIC`
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS escalate_admin_after_hours NUMERIC`
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS hold_reasons TEXT[] NOT NULL DEFAULT '{}'`
      await sql`ALTER TABLE task_workflow_steps ADD COLUMN IF NOT EXISTS require_done_qty BOOLEAN NOT NULL DEFAULT false`
      await sql`ALTER TABLE task_workflow_transitions ADD COLUMN IF NOT EXISTS condition_op VARCHAR(10) NOT NULL DEFAULT 'eq'`
  })
}

// ------------------------------------------------------------------
// الفروع (Branches)
// ------------------------------------------------------------------

export async function listBranches() {
  await ensureTaskOrderTables()
  return sql`SELECT * FROM task_branches ORDER BY name`
}

export async function createBranch(data: { code: string; name: string }) {
  await ensureTaskOrderTables()
  const result = await sql`
    INSERT INTO task_branches (code, name) VALUES (${data.code}, ${data.name}) RETURNING *
  `
  return result[0]
}

export async function updateBranch(id: number, data: { code?: string; name?: string; is_active?: boolean }) {
  await ensureTaskOrderTables()
  const result = await sql`
    UPDATE task_branches
    SET code = COALESCE(${data.code}, code), name = COALESCE(${data.name}, name),
        is_active = COALESCE(${data.is_active}, is_active), updated_at = CURRENT_TIMESTAMP
    WHERE id = ${id}
    RETURNING *
  `
  return result[0] || null
}

// ------------------------------------------------------------------
// الأقسام (Sections) وأعضاؤها + صلاحيات الوصول
// ------------------------------------------------------------------

export async function listSections() {
  await ensureTaskOrderTables()
  const sections = await sql`
    SELECT s.*, b.branch_name AS branch_name, b.branch_code AS branch_code
    FROM task_sections s
    LEFT JOIN branches b ON b.id = s.branch_id
    ORDER BY s.name
  `
  const members = await sql`
    SELECT su.*, u.full_name, u.username, u.role AS user_role
    FROM task_section_users su
    LEFT JOIN user_settings u ON u.user_id = su.user_id
    ORDER BY su.is_manager DESC, u.full_name
  `
  return sections.map((s: any) => ({ ...s, members: members.filter((m: any) => m.section_id === s.id) }))
}

export async function createSection(data: { name: string; description?: string; branch_id?: number | null }) {
  await ensureTaskOrderTables()
  const result = await sql`
    INSERT INTO task_sections (name, description, branch_id)
    VALUES (${data.name}, ${data.description || null}, ${data.branch_id || null})
    RETURNING *
  `
  return result[0]
}

export async function updateSection(
  id: number,
  data: { name?: string; description?: string; is_active?: boolean; branch_id?: number | null; wip_limit?: number | null },
) {
  await ensureTaskOrderTables()
  // wip_limit: undefined = بلا تغيير، null/0 = بلا حد
  const wipProvided = data.wip_limit !== undefined
  const wipValue = data.wip_limit && Number(data.wip_limit) > 0 ? Math.floor(Number(data.wip_limit)) : null
  const result = await sql`
    UPDATE task_sections
    SET wip_limit = CASE WHEN ${wipProvided} THEN ${wipValue}::int ELSE wip_limit END,
        name = COALESCE(${data.name}, name),
        description = COALESCE(${data.description}, description),
        is_active = COALESCE(${data.is_active}, is_active),
        branch_id = COALESCE(${data.branch_id}, branch_id),
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ${id}
    RETURNING *
  `
  return result[0] || null
}

export async function addSectionMember(sectionId: number, userId: string, isManager: boolean) {
  await ensureTaskOrderTables()
  const result = await sql`
    INSERT INTO task_section_users (section_id, user_id, is_manager)
    VALUES (${sectionId}, ${userId}, ${isManager})
    ON CONFLICT (section_id, user_id) DO UPDATE SET is_manager = ${isManager}
    RETURNING *
  `
  return result[0]
}

export async function removeSectionMember(sectionId: number, userId: string) {
  await ensureTaskOrderTables()
  await sql`DELETE FROM task_section_users WHERE section_id = ${sectionId} AND user_id = ${userId}`
}

export async function getSectionMemberUserIds(sectionId: number): Promise<string[]> {
  const rows = await sql`SELECT user_id FROM task_section_users WHERE section_id = ${sectionId}`
  return rows.map((r: any) => r.user_id)
}

export async function isSectionMember(sectionId: number, userId: string): Promise<{ isMember: boolean; isManager: boolean }> {
  const rows = await sql`SELECT is_manager FROM task_section_users WHERE section_id = ${sectionId} AND user_id = ${userId}`
  if (rows.length === 0) return { isMember: false, isManager: false }
  return { isMember: true, isManager: !!rows[0].is_manager }
}

export async function isWorkspaceAdmin(userId: string): Promise<boolean> {
  if (await isSystemAdmin(userId)) return true
  const rows = await sql`SELECT permissions FROM user_settings WHERE user_id = ${userId} LIMIT 1`
  if (rows.length === 0) return false
  const { permissions } = rows[0]
  try {
    const perms = typeof permissions === "string" ? JSON.parse(permissions) : permissions
    if (perms?.["task-orders"]?.admin) return true
  } catch {
    // permissions غير صالحة كـJSON — تُعامَل كغياب صلاحية الإدارة
  }
  return false
}

// العمل على مهمة (بدء/رفض/إنهاء) لمن تخصّه فقط — حتى مدير النظام (له الإجراءات الإجبارية/التحويل فقط):
// خطوة "لمستخدم معين" ⇐ مستلمها (المسند إليه أو من حُوّلت له)؛ خطوة "كل القسم" ⇐ عضو القسم ما لم يستلمها غيره.
async function assertWorkAccess(ctx: any, userId: string) {
  const claimedBy = ctx.claimed_by_user_id ? Number(ctx.claimed_by_user_id) : null
  if (ctx.assignment_type === "specific") {
    const owner = claimedBy ?? (ctx.assigned_user_id ? Number(ctx.assigned_user_id) : null)
    if (owner !== Number(userId)) throw new Error("هذه المهمة مسندة لمستخدم آخر")
    return
  }
  if (claimedBy && claimedBy !== Number(userId)) throw new Error("تم استلام هذه المهمة من مستخدم آخر")
  const membership = await isSectionMember(ctx.effective_section_id, userId)
  if (!membership.isMember) throw new Error("هذه المهمة ليست من مهام قسمك")
}

// إجراءات خارج تكليف المهمة (حذف سير عمل، تحويل، إنهاء/رفض/إغلاق إجباري) — بصلاحيتها في شاشة الصلاحيات لا بدور "مدير النظام"
async function hasTaskPermission(userId: string, family: TransactionFamily, action: TransactionAction) {
  return hasNamedPermission(userId, transactionPermissionName(family, action), TRANSACTION_PERMISSION_CATEGORY)
}

async function assertTaskPermission(userId: string, family: TransactionFamily, action: TransactionAction) {
  if (!(await hasTaskPermission(userId, family, action))) throw new Error(`لا توجد لديك صلاحية ${permissionDisplayName(transactionPermissionName(family, action))}`)
}

// ------------------------------------------------------------------
// إشعارات
// ------------------------------------------------------------------

// الإشعار أثر جانبي "أفضل جهد" (best-effort) دوماً — فشله (خدمة واتساب غير مُهيَّأة، أو أي عطل
// عابر) يجب ألا يُسقِط الإجراء الأساسي (بدء/إنهاء/رفض مهمة فعلية) الذي استدعاه؛ لذا كل استدعاء
// createNotification هنا محميّ بمحاولة/التقاط صامتة (مع تسجيل الخطأ) بدل تركه يُفشل السلسلة كلها.
async function safeNotify(payload: Parameters<typeof createNotification>[0]) {
  const queue = pendingNotifications.getStore()
  if (queue) {
    queue.push(() => safeNotify(payload))
    return
  }
  try {
    await createNotification(payload)
  } catch (error) {
    console.error("[task-orders] notification failed (non-blocking):", error)
  }
}

async function notifySectionMembers(sectionId: number, data: { title: string; message: string; orderItemId: number; itemCode: string }) {
  const memberIds = await getSectionMemberUserIds(sectionId)
  await Promise.all(
    memberIds.map((userId) =>
      safeNotify({
        notification_type: "task_order",
        title: data.title,
        message: data.message,
        recipient_user_id: Number(userId),
        related_order_id: data.orderItemId,
        related_order_type: "task_order_item",
        related_order_number: data.itemCode,
        priority_level: "normal",
      }),
    ),
  )
}

async function notifySectionManagers(sectionId: number, data: { title: string; message: string; orderItemId: number; itemCode: string }) {
  const rows = await sql`SELECT user_id FROM task_section_users WHERE section_id = ${sectionId} AND is_manager = true`
  await Promise.all(
    rows.map((r: any) =>
      safeNotify({
        notification_type: "task_order",
        title: data.title,
        message: data.message,
        recipient_user_id: Number(r.user_id),
        related_order_id: data.orderItemId,
        related_order_type: "task_order_item",
        related_order_number: data.itemCode,
        priority_level: "normal",
      }),
    ),
  )
}

async function notifyUser(userId: string, data: { title: string; message: string; orderItemId: number; itemCode: string }) {
  await safeNotify({
    notification_type: "task_order",
    title: data.title,
    message: data.message,
    recipient_user_id: Number(userId),
    related_order_id: data.orderItemId,
    related_order_type: "task_order_item",
    related_order_number: data.itemCode,
    priority_level: "normal",
  })
}

// ------------------------------------------------------------------
// سير العمل (Workflows): تعريف + خطوات + انتقالات (DAG)
// ------------------------------------------------------------------

export async function listWorkflows() {
  await ensureTaskOrderTables()
  const workflows = await sql`
    SELECT w.*, g.group_name, b.branch_name,
      (SELECT COUNT(*) FROM task_order_items i WHERE i.workflow_id = w.id) AS usage_count
    FROM task_workflows w
    LEFT JOIN item_groups g ON g.id = w.group_id
    LEFT JOIN branches b ON b.id = w.branch_id
    WHERE w.status <> 2
    ORDER BY w.name, w.version DESC
  `
  const steps = await sql`
    SELECT st.*, s.name AS section_name
    FROM task_workflow_steps st
    JOIN task_sections s ON s.id = st.section_id
    ORDER BY st.workflow_id, st.id
  `
  const transitions = await sql`SELECT * FROM task_workflow_transitions ORDER BY workflow_id, id`
  const items = await sql`SELECT workflow_id, product_id FROM task_workflow_items ORDER BY workflow_id, id`
  return workflows.map((w: any) => ({
    ...w,
    steps: steps.filter((s: any) => s.workflow_id === w.id),
    transitions: transitions.filter((t: any) => t.workflow_id === w.id),
    item_ids: items.filter((i: any) => i.workflow_id === w.id).map((i: any) => Number(i.product_id)),
  }))
}

// يمنع أكثر من سير عمل نشِط "متطابق" حسب معيار كل نوع، على أي فرع "يتداخل" مع الفرع المطلوب —
// فرعان يتداخلان إن كان أحدهما NULL ("الكل"، يشمل كل الفروع ضمناً بما فيها كل فرع محدَّد) أو كانا
// نفس الفرع تحديداً؛ فرعان محدَّدان مختلفان فقط لا يتداخلان. لذا سير عمل "الكل" يتعارض مع أي سير
// عمل لفرع محدَّد (والعكس)، لا مع سير آخر لفرع "الكل" فقط كما كان سابقاً.
// 'general': تداخل فرع فقط. 'group': تداخل فرع + نفس المجموعة. 'specific': تداخل فرع + أي صنف
// مشترك مع أصناف سير عمل قائم (سواء على نفس الفرع تحديداً أو عبر سير "الكل").
async function assertNoDuplicateWorkflow(
  type: string,
  data: { branch_id: number | null; group_id?: number | null; item_ids?: number[] },
  excludeWorkflowId?: number,
) {
  const activeSameType = await sql`
    SELECT * FROM task_workflows
    WHERE is_active = true AND type = ${type}
      AND (branch_id IS NULL OR ${data.branch_id}::int IS NULL OR branch_id = ${data.branch_id})
      AND id IS DISTINCT FROM ${excludeWorkflowId ?? -1}
  `
  if (type === "general") {
    if (activeSameType.length > 0) throw new Error("يوجد سير عمل لهذا الفرع مسبقاً")
    return
  }
  if (type === "group") {
    if (activeSameType.some((w: any) => Number(w.group_id) === Number(data.group_id))) {
      throw new Error("يوجد سير عمل لهذه المجموعة على نفس الفرع أو لكل الفروع مسبقاً")
    }
    return
  }
  if (type === "specific") {
    const candidateIds = activeSameType.map((w: any) => w.id)
    if (candidateIds.length === 0) return
    const overlapping = await sql`
      SELECT DISTINCT workflow_id FROM task_workflow_items
      WHERE workflow_id = ANY(${candidateIds}::int[]) AND product_id = ANY(${data.item_ids || []}::int[])
    `
    if (overlapping.length > 0) throw new Error("يوجد سير عمل لأحد هذه الأصناف على نفس الفرع أو لكل الفروع مسبقاً")
  }
}

// itemIds غير فارغة فقط لِـtype='specific' (قد تحمل أكثر من صنف). تُستبدَل بالكامل عند كل حفظ
// (لا تعديل تراكمي) — انظر saveWorkflowSteps التي تستدعيها أيضاً عند إعادة نسخ سير عمل مُستخدَم.
export async function createWorkflow(data: {
  name: string
  description?: string
  type?: string
  item_id?: number | null
  item_type?: string | null
  group_id?: number | null
  item_ids?: number[]
  branch_id?: number | null
}) {
  await ensureTaskOrderTables()
  const type = data.type || "general"
  // خط دفاع ثانٍ خلف تحقق الواجهة (WorkflowsAdmin في task-admin.tsx) — نفس رسالة الواجهة لمجموعة
  // الصنف تحديداً لأن الواجهة تُركِّز حقل البحث عليها.
  if (type === "group" && !data.group_id) throw new Error("يجب تحديد مجموعة الصنف")
  if (type === "specific" && (!data.item_ids || data.item_ids.length === 0)) throw new Error("يجب اختيار صنف واحد على الأقل")
  const branchId = data.branch_id ?? null
  await assertNoDuplicateWorkflow(type, { branch_id: branchId, group_id: data.group_id ?? null, item_ids: data.item_ids })

  const result = await sql`
    INSERT INTO task_workflows (name, description, type, item_id, item_type, group_id, branch_id, version, is_active)
    VALUES (${data.name}, ${data.description || null}, ${type}, ${data.item_id || null}, ${data.item_type || null}, ${data.group_id || null}, ${branchId}, 1, true)
    RETURNING *
  `
  const workflow = result[0]
  const itemIds = Array.isArray(data.item_ids) ? Array.from(new Set(data.item_ids)) : []
  for (const productId of itemIds) {
    await sql`INSERT INTO task_workflow_items (workflow_id, product_id) VALUES (${workflow.id}, ${productId})`
  }
  return { ...workflow, item_ids: itemIds }
}

export async function updateWorkflowMeta(id: number, data: { name?: string; description?: string; is_active?: boolean }) {
  await ensureTaskOrderTables()
  const result = await sql`
    UPDATE task_workflows
    SET name = COALESCE(${data.name}, name), description = COALESCE(${data.description}, description),
        is_active = COALESCE(${data.is_active}, is_active), updated_at = CURRENT_TIMESTAMP
    WHERE id = ${id}
    RETURNING *
  `
  return result[0] || null
}

// تعديل تعريف سير عمل بعد حفظه (اسم/نوع/فرع/مجموعة/أصناف) — وليس خطواته (انظر saveWorkflowSteps
// لذلك). نفس فلسفة الإصدار: لو لم يُستخدَم بعد يُعدَّل في مكانه، وإلا يُنسَخ إلى إصدار جديد
// (خطواته/انتقالاته منسوخة كما هي حرفياً من الإصدار الحالي) ويُعطَّل القديم — الأصناف الجارية على
// الإصدار القديم لا تتأثر إطلاقاً.
export async function updateWorkflowDefinition(
  id: number,
  data: {
    name: string
    description?: string
    type?: string
    item_id?: number | null
    group_id?: number | null
    item_ids?: number[]
    branch_id?: number | null
  },
) {
  await ensureTaskOrderTables()
  const current = (await sql`SELECT * FROM task_workflows WHERE id = ${id}`)[0]
  if (!current) throw new Error("سير العمل غير موجود")

  const type = data.type || current.type
  if (type === "group" && !data.group_id) throw new Error("يجب تحديد مجموعة الصنف")
  if (type === "specific" && (!data.item_ids || data.item_ids.length === 0)) throw new Error("يجب اختيار صنف واحد على الأقل")
  const branchId = data.branch_id ?? null
  await assertNoDuplicateWorkflow(type, { branch_id: branchId, group_id: data.group_id ?? null, item_ids: data.item_ids }, id)

  const usage = await sql`SELECT id FROM task_order_items WHERE workflow_id = ${id} LIMIT 1`
  const itemIds = Array.isArray(data.item_ids) ? Array.from(new Set(data.item_ids)) : []
  // Always update the existing workflow in-place rather than creating a new version.
  const result = await sql`
    UPDATE task_workflows
    SET name = ${data.name}, description = ${data.description || null}, type = ${type},
        item_id = ${data.item_id || null}, group_id = ${data.group_id || null}, branch_id = ${branchId},
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ${id}
    RETURNING *
  `
  await sql`DELETE FROM task_workflow_items WHERE workflow_id = ${id}`
  for (const productId of itemIds) {
    await sql`INSERT INTO task_workflow_items (workflow_id, product_id) VALUES (${id}, ${productId})`
  }
  return { ...result[0], item_ids: itemIds }
}

// حذف منطقي (status=2) — يُمنع إن وُجدت مهام مفتوحة (pending/in_progress/paused) على أصناف
// تستخدم هذا السير حالياً، لتفادي "يتم العمل عليها حالياً وتختفي فجأة من كل الشاشات".
export async function deleteWorkflow(id: number, userId: string) {
  await ensureTaskOrderTables()
  await assertTaskPermission(userId, "task_orders_admin", "delete")
  const current = (await sql`SELECT id FROM task_workflows WHERE id = ${id}`)[0]
  if (!current) throw new Error("سير العمل غير موجود")

  const openCount = await sql`
    SELECT COUNT(*) AS c FROM task_step_instances si
    JOIN task_order_items i ON i.id = si.order_item_id
    WHERE i.workflow_id = ${id} AND si.status IN ('pending', 'in_progress', 'paused')
  `
  if (Number(openCount[0].c) > 0) {
    throw new Error("لا يمكن حذف سير العمل لوجود مهام مفتوحة عليه")
  }

  const result = await sql`
    UPDATE task_workflows SET status = 2, is_active = false, updated_at = CURRENT_TIMESTAMP WHERE id = ${id} RETURNING id
  `
  return result[0]
}

export type StepType = "audit" | "approval" | "preparation" | "normal" | "loading"

export type TaskStepType = { id: number; name: string; code: string; mandatory: boolean; show_all_items: boolean; print_barcode: boolean; attachment_required: boolean; is_active: boolean }

export async function listStepTypes() {
  await ensureTaskOrderTables()
  return sql`SELECT * FROM task_step_types WHERE is_active = true ORDER BY id`
}

export async function saveStepType(data: { id?: number; name: string; code?: string; mandatory?: boolean; show_all_items?: boolean; print_barcode?: boolean; attachment_required?: boolean }) {
  await ensureTaskOrderTables()
  if (!data.name.trim()) throw new Error("اسم نوع الخطوة مطلوب")
  const code = data.code?.trim() || `step_${Date.now()}`
  if (data.id) return (await sql`UPDATE task_step_types SET name=${data.name.trim()}, mandatory=${Boolean(data.mandatory)}, show_all_items=${Boolean(data.show_all_items)}, print_barcode=${Boolean(data.print_barcode)}, attachment_required=${Boolean(data.attachment_required)}, updated_at=CURRENT_TIMESTAMP WHERE id=${data.id} RETURNING *`)[0]
  return (await sql`INSERT INTO task_step_types (name, code, mandatory, show_all_items, print_barcode, attachment_required) VALUES (${data.name.trim()}, ${code}, ${Boolean(data.mandatory)}, ${Boolean(data.show_all_items)}, ${Boolean(data.print_barcode)}, ${Boolean(data.attachment_required)}) RETURNING *`)[0]
}

interface StepInput {
  key: string
  label: string
  section_id: number
  assignment_type?: AssignmentMode
  assigned_user_id?: string | null
  join_type?: "none" | "and" | "or"
  sla_hours?: number | null
  is_conditional?: boolean
  sla_actions?: string[]
  escalate_manager_after_hours?: number | null
  escalate_admin_after_hours?: number | null
  hold_reasons?: string[]
  require_done_qty?: boolean
  step_type?: StepType
  mandatory?: boolean
  show_all_items?: boolean
  print_barcode?: boolean
  attachment_required?: boolean
}
interface TransitionInput {
  from_key: string
  to_key: string
  condition_key?: string | null
  condition_value?: string | null
  condition_op?: ConditionOp | null
}

// يحفظ خطوات/انتقالات سير عمل بالكامل. إن كان هذا الإصدار غير مستخدَم فعلياً بأي صنف طلبية بعد
// يُعدَّل في مكانه؛ إن كان مستخدَماً بالفعل يُنسَخ إلى صف سير عمل جديد (version+1, is_active=true)
// وتُبنى الخطوات/الانتقالات عليه، ويُعطَّل الإصدار القديم (is_active=false) — الأصناف الجارية تبقى
// مرتبطة بمعرّف الإصدار القديم دون أي تأثير عليها إطلاقاً.
export async function saveWorkflowSteps(workflowId: number, steps: StepInput[], transitions: TransitionInput[]) {
  await ensureTaskOrderTables()
  const keys = new Set(steps.map((s) => s.key))
  if (keys.size !== steps.length) throw new Error("مفاتيح الخطوات يجب أن تكون فريدة")
  for (const t of transitions) {
    if (!keys.has(t.from_key) || !keys.has(t.to_key)) throw new Error("انتقال يشير إلى خطوة غير موجودة")
    if (t.from_key === t.to_key) throw new Error("لا يمكن أن يكون الانتقال من خطوة إلى نفسها")
  }

  // لا مدخل يدوي لـ"بداية"/"نهاية" بعد الآن — تُشتقّان آلياً من شكل شبكة الانتقالات: خطوة بلا أي
  // انتقال وارد إليها = بداية، وخطوة بلا أي انتقال صادر منها = نهاية (خطوة وحيدة بلا انتقالات
  // إطلاقاً تكون الاثنين معاً). محرك التنفيذ (createOrderItem/completeTask) ما زال يحتاج علامة
  // is_start/is_end فعلية على كل خطوة، فتُحسَب هنا بدل الاعتماد على إدخال المستخدم المباشر.
  const incomingKeys = new Set(transitions.map((t) => t.to_key))
  const outgoingKeys = new Set(transitions.map((t) => t.from_key))
  const isStartKey = (key: string) => !incomingKeys.has(key)
  const isEndKey = (key: string) => !outgoingKeys.has(key)

  // createOrderItem يفتح أول خطوة بداية فقط (LIMIT 1) — أي خطوة بداية ثانية لن تُنفَّذ أبداً، وشبكة
  // بلا خطوة بداية (حلقة كاملة) لا يمكن إنشاء أي صنف عليها.
  const startSteps = steps.filter((s) => isStartKey(s.key))
  if (startSteps.length === 0) throw new Error("سير العمل يجب أن يحتوي على خطوة بداية (خطوة لا يصل إليها أي انتقال)")
  if (startSteps.length > 1) {
    throw new Error(`يجب أن تكون هناك خطوة بداية واحدة فقط — الخطوات بلا انتقال وارد: ${startSteps.map((s) => s.label).join("، ")}`)
  }
  // حلقات الانتقالات غير مدعومة بالمحرك (advanceFromStep لا يعيد إنشاء مرحلة نُفِّذت سابقاً) — الإعادة
  // للمراحل السابقة تتم بالرفض لا بانتقال عكسي.
  const adjacency = new Map<string, string[]>()
  for (const t of transitions) adjacency.set(t.from_key, [...(adjacency.get(t.from_key) || []), t.to_key])
  const visitState = new Map<string, 1 | 2>()
  const hasCycleFrom = (key: string): boolean => {
    visitState.set(key, 1)
    for (const next of adjacency.get(key) || []) {
      const state = visitState.get(next)
      if (state === 1) return true
      if (!state && hasCycleFrom(next)) return true
    }
    visitState.set(key, 2)
    return false
  }
  if (steps.some((s) => !visitState.get(s.key) && hasCycleFrom(s.key))) {
    throw new Error("الانتقالات تشكّل حلقة مغلقة — لإعادة العمل لمرحلة سابقة استخدم الرفض بدل انتقال عكسي")
  }

  if (steps.length > 1) {
    // كل خطوة يجب أن تكون ضمن شبكة الانتقالات (لا خطوات معزولة بلا أي ارتباط).
    for (const step of steps) {
      const connected = transitions.some((t) => t.from_key === step.key || t.to_key === step.key)
      if (!connected) throw new Error(`الخطوة "${step.label}" غير مرتبطة بأي انتقال`)
    }
  }

  // خطوة "تحديد ل مستخدم معين" (assignment_type='specific') تستلزم اختيار مستخدم فعلياً، وأن يكون
  // عضواً فعلياً في قسم تلك الخطوة تحديداً.
  for (const step of steps) {
    if (step.assignment_type && !ASSIGNMENT_MODES.some((m) => m.value === step.assignment_type)) {
      throw new Error(`طريقة تعيين غير معروفة للخطوة "${step.label}"`)
    }
    if (step.assignment_type !== "specific") continue
    if (!step.assigned_user_id) throw new Error(`يجب اختيار المستخدم للخطوة "${step.label}" عند اختيار «مستخدم معين»`)
  }
  for (const step of steps) {
    for (const code of step.hold_reasons || []) {
      if (!HOLD_REASONS.some((r) => r.code === code)) throw new Error(`سبب إيقاف غير معروف في الخطوة "${step.label}"`)
    }
    for (const hours of [step.escalate_manager_after_hours, step.escalate_admin_after_hours]) {
      if (hours != null && (!Number.isFinite(Number(hours)) || Number(hours) < 0 || Number(hours) > 9999)) {
        throw new Error(`ساعات التصعيد في الخطوة "${step.label}" غير صحيحة`)
      }
    }
  }
  // الشروط: لكل انتقال مشروط مفتاح سمة؛ «وإلا» واحد على الأكثر لكل خطوة ويلزمه انتقال مشروط آخر بجانبه.
  const labelOf = (key: string) => steps.find((s) => s.key === key)?.label || key
  for (const t of transitions) {
    const op = t.condition_op || "eq"
    if (!CONDITION_OPS.some((o) => o.value === op)) throw new Error("نوع شرط غير معروف")
    if (op !== "else" && op !== "eq" && !t.condition_key) throw new Error(`حدد السمة لشرط الانتقال من "${labelOf(t.from_key)}"`)
    if ((op === "gt" || op === "lt") && !Number.isFinite(Number(t.condition_value))) {
      throw new Error(`قيمة شرط المقارنة من "${labelOf(t.from_key)}" يجب أن تكون رقماً`)
    }
  }
  for (const fromKey of new Set(transitions.map((t) => t.from_key))) {
    const outgoing = transitions.filter((t) => t.from_key === fromKey)
    const elses = outgoing.filter((t) => t.condition_op === "else")
    if (elses.length > 1) throw new Error(`الخطوة "${labelOf(fromKey)}" لها أكثر من انتقال «وإلا»`)
    if (elses.length === 1 && !outgoing.some((t) => t.condition_op !== "else" && t.condition_key)) {
      throw new Error(`انتقال «وإلا» من "${labelOf(fromKey)}" يحتاج انتقالاً مشروطاً آخر من نفس الخطوة`)
    }
  }

  const current = (await sql`SELECT * FROM task_workflows WHERE id = ${workflowId}`)[0]
  if (!current) throw new Error("سير العمل غير موجود")

  const mandatoryTypes = await sql`SELECT name, code FROM task_step_types WHERE mandatory = true AND is_active = true`
  for (const type of mandatoryTypes) {
    if (!steps.some((step) => step.step_type === String(type.code))) throw new Error(`يجب اضافة خطوة - ${type.name} الى مخطط سير العمل لانها اجبارية`)
  }
  const typeSettings = await sql`SELECT code, mandatory, show_all_items, print_barcode, attachment_required FROM task_step_types WHERE is_active = true`
  const typeSettingsByCode = new Map(typeSettings.map((type: any) => [String(type.code), type]))

  const targetWorkflowId = workflowId
  // تحديث الخطوات في مكانها حسب المفتاح (key) بدل حذفها كلها وإعادة إنشائها: الحذف الكامل كان يفشل
  // بقيد FK (task_step_instances.step_id) لأي سير عمل عليه مهام، وبعد أن تكون الانتقالات قد حُذفت
  // فعلاً بلا معاملة — فتعلق كل الأصناف الجارية عليه بلا مرحلة تالية. الآن: معاملة واحدة، الخطوات
  // القائمة تحتفظ بمعرّفاتها (فالمهام الجارية تتبع التعريف الجديد)، وحذف خطوة عليها مهام مُسجَّلة يُمنع.
  await runAtomic(async () => {
    const existingSteps = await sql`SELECT id, key, label FROM task_workflow_steps WHERE workflow_id = ${workflowId}`
    const existingByKey = new Map<string, any>(existingSteps.map((s: any) => [String(s.key), s]))
    const removed = existingSteps.filter((s: any) => !keys.has(String(s.key)))
    if (removed.length > 0) {
      const removedIds = removed.map((s: any) => Number(s.id))
      const used = await sql`
        SELECT DISTINCT st.label FROM task_step_instances si
        JOIN task_workflow_steps st ON st.id = si.step_id
        WHERE si.step_id = ANY(${removedIds}::int[])
      `
      if (used.length > 0) {
        throw new Error(`لا يمكن حذف الخطوة "${used.map((r: any) => r.label).join("، ")}" لوجود مهام مسجَّلة عليها — أنشئ سير عمل جديداً بدلاً من ذلك`)
      }
    }

    await sql`DELETE FROM task_workflow_transitions WHERE workflow_id = ${workflowId}`
    if (removed.length > 0) {
      await sql`DELETE FROM task_workflow_steps WHERE id = ANY(${removed.map((s: any) => Number(s.id))}::int[])`
    }

    const keyToId: Record<string, number> = {}
    const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))
    for (const step of steps) {
      const typeCode = String(step.step_type || "normal")
      const typeSetting: any = typeSettingsByCode.get(typeCode)
      const existing = existingByKey.get(step.key)
      const stepConditional = transitions.some((t) => t.from_key === step.key && (t.condition_op === "else" || !!t.condition_key))
      const extras = {
        manager: numOrNull(step.escalate_manager_after_hours),
        admin: numOrNull(step.escalate_admin_after_hours),
        holds: (step.hold_reasons || []).map(String),
        requireQty: Boolean(step.require_done_qty),
      }
      if (existing) {
        await sql`
          UPDATE task_workflow_steps
          SET escalate_manager_after_hours = ${extras.manager}, escalate_admin_after_hours = ${extras.admin},
              hold_reasons = ${extras.holds}::text[], require_done_qty = ${extras.requireQty}, is_conditional = ${stepConditional}
          WHERE id = ${existing.id}
        `
      }
      if (existing) {
        await sql`
          UPDATE task_workflow_steps
          SET label = ${step.label}, section_id = ${step.section_id}, assignment_type = ${step.assignment_type || "all"},
              assigned_user_id = ${step.assigned_user_id || null}, is_start = ${isStartKey(step.key)}, is_end = ${isEndKey(step.key)},
              join_type = ${step.join_type || "none"}, sla_hours = ${step.sla_hours ?? null}, sla_actions = ${step.sla_actions || []},
              step_type = ${typeCode}, mandatory = ${Boolean(typeSetting?.mandatory)}, show_all_items = ${Boolean(typeSetting?.show_all_items)},
              print_barcode = ${Boolean(typeSetting?.print_barcode)}, attachment_required = ${Boolean(typeSetting?.attachment_required)}
          WHERE id = ${existing.id}
        `
        keyToId[step.key] = Number(existing.id)
        continue
      }
      const inserted = await sql`
        INSERT INTO task_workflow_steps (workflow_id, key, label, section_id, assignment_type, assigned_user_id, is_start, is_end, join_type, sla_hours, is_conditional, sla_actions, step_type, mandatory, show_all_items, print_barcode, attachment_required)
          VALUES (
            ${targetWorkflowId}, ${step.key}, ${step.label}, ${step.section_id}, ${step.assignment_type || "all"},
            ${step.assigned_user_id || null}, ${isStartKey(step.key)}, ${isEndKey(step.key)}, ${step.join_type || "none"}, ${step.sla_hours ?? null},
            false, ${step.sla_actions || []}, ${typeCode}, ${Boolean(typeSetting?.mandatory)}, ${Boolean(typeSetting?.show_all_items)}, ${Boolean(typeSetting?.print_barcode)}, ${Boolean(typeSetting?.attachment_required)}
          )
        RETURNING id
      `
      keyToId[step.key] = inserted[0].id
      await sql`
        UPDATE task_workflow_steps
        SET escalate_manager_after_hours = ${extras.manager}, escalate_admin_after_hours = ${extras.admin},
            hold_reasons = ${extras.holds}::text[], require_done_qty = ${extras.requireQty}, is_conditional = ${stepConditional}
        WHERE id = ${inserted[0].id}
      `
    }
    for (const t of transitions) {
      const op = t.condition_op || "eq"
      await sql`
        INSERT INTO task_workflow_transitions (workflow_id, from_step_id, to_step_id, condition_key, condition_value, condition_op)
        VALUES (${targetWorkflowId}, ${keyToId[t.from_key]}, ${keyToId[t.to_key]}, ${op === "else" ? null : t.condition_key || null},
          ${op === "else" ? null : t.condition_value ?? null}, ${op})
      `
    }
  })

  const [workflow] = await sql`SELECT * FROM task_workflows WHERE id = ${targetWorkflowId}`
  const stepRows = await sql`
    SELECT st.*, s.name AS section_name FROM task_workflow_steps st JOIN task_sections s ON s.id = st.section_id
    WHERE st.workflow_id = ${targetWorkflowId}
  `
  const transitionRows = await sql`SELECT * FROM task_workflow_transitions WHERE workflow_id = ${targetWorkflowId}`
  return { ...workflow, steps: stepRows, transitions: transitionRows }
}

// اختيار سير العمل: "خاص بصنف/أصناف محددة" (type='specific' عبر task_workflow_items) يتغلّب على
// "خاص بمجموعة" (type='group' — عبر products.category_id، وهو نفس معرّف item_groups فعلياً كما
// يُظهر عرض item_groups_with_count)، ثم "عام حسب نوع الصنف" (type='general' مرتبط بـitem_type نصي
// حر)، تطابقاً مع القاعدة R9 (الأخص يتغلّب على الأعم).
// حل سير العمل المطابق لصنف طلبية: أولوية صنف محدد ← مجموعة الصنف ← عام حسب نوع الصنف ← عام
// افتراضي. كل مستوى يُقيَّد بالفرع عند تمرير branchId: سير عمل بلا فرع محدَّد (branch_id = NULL،
// أي "الكل") يُطابق أي فرع، تماماً كمنطق التداخل الموسَّع المعتمد بالتحقق من ازدواجية سير العمل عند
// إنشائه (assertNoDuplicateWorkflow) — فلا يتعارضان أبداً على نفس الصنف/المجموعة/النوع لنفس الفرع.
export async function resolveWorkflow(productId: number | null, itemType: string | null, branchId: number | null = null) {
  await ensureTaskOrderTables()
  if (productId) {
    const specific = await sql`
      SELECT w.* FROM task_workflows w
      JOIN task_workflow_items wi ON wi.workflow_id = w.id
      WHERE w.is_active = true AND w.type = 'specific' AND wi.product_id = ${productId}
        AND (w.branch_id IS NULL OR ${branchId}::int IS NULL OR w.branch_id = ${branchId})
      ORDER BY w.version DESC LIMIT 1
    `
    if (specific.length > 0) return specific[0]
    // توافق مع صفوف قديمة أُنشئت قبل دعم تعدد الأصناف (item_id مباشرة على task_workflows بدل
    // الجدول الوسيط task_workflow_items).
    const legacySpecific = await sql`
      SELECT * FROM task_workflows WHERE is_active = true AND type = 'specific' AND item_id = ${productId}
        AND (branch_id IS NULL OR ${branchId}::int IS NULL OR branch_id = ${branchId})
      ORDER BY version DESC LIMIT 1
    `
    if (legacySpecific.length > 0) return legacySpecific[0]

    const productRows = await sql`SELECT category_id FROM products WHERE id = ${productId} LIMIT 1`
    const categoryId = productRows[0]?.category_id ?? null
    if (categoryId) {
      const group = await sql`
        SELECT * FROM task_workflows WHERE is_active = true AND type = 'group' AND group_id = ${categoryId}
          AND (branch_id IS NULL OR ${branchId}::int IS NULL OR branch_id = ${branchId})
        ORDER BY version DESC LIMIT 1
      `
      if (group.length > 0) return group[0]
    }
  }
  if (itemType) {
    const general = await sql`
      SELECT * FROM task_workflows WHERE is_active = true AND type = 'general' AND item_type = ${itemType}
        AND (branch_id IS NULL OR ${branchId}::int IS NULL OR branch_id = ${branchId})
      ORDER BY version DESC LIMIT 1
    `
    if (general.length > 0) return general[0]
  }
  // Older general workflows may contain an item_type. Sales-order confirmation only
  // has a product id, so accept the branch's general workflow as the final fallback.
  const fallback = await sql`
    SELECT * FROM task_workflows WHERE is_active = true AND type = 'general'
      AND (branch_id IS NULL OR ${branchId}::int IS NULL OR branch_id = ${branchId})
    ORDER BY (item_type IS NULL) DESC, version DESC LIMIT 1
  `
  return fallback[0] || null
}

// ------------------------------------------------------------------
// طلبيات العملاء (اختيارية — غلاف تجميعي فوق أصناف الطلبية)
// ------------------------------------------------------------------

export async function listCustomerOrders() {
  await ensureTaskOrderTables()
  const orders = await sql`
    SELECT o.*, COALESCE((SELECT COALESCE(NULLIF(src.customer_name, ''), acc.name) FROM orders src LEFT JOIN account_tbl acc ON acc.id = src.customer_id WHERE src.id = o.source_order_id), c.name) AS customer_name,
      (SELECT COUNT(*) FROM task_order_items i WHERE i.customer_order_id = o.id) AS item_count,
      (SELECT COUNT(*) FROM task_order_items i WHERE i.customer_order_id = o.id AND i.status = 'completed') AS completed_item_count
    FROM task_customer_orders o
    LEFT JOIN customers c ON c.id = o.customer_id
    ORDER BY o.created_at DESC
  `
  return withZonedInstants(orders)
}

export async function createCustomerOrder(data: {
  customerId?: number | null
  priority?: string
  createdBy: string
  sourceOrderId?: number | null
}) {
  await ensureTaskOrderTables()
  // تعديل طلب مبيعات قائم بإضافة بنود جديدة كان يُنشئ طلبية تتبع ثانية لنفس الطلب — فتتشتت أصنافه
  // بين بطاقات/لوحات أصناف شقيقة منفصلة ويظهر الطلب أكثر من مرة بشاشة الاعتماد. الآن تُستأنف طلبية
  // التتبع المفتوحة (غير الملغاة وغير المعتمدة) للطلب نفسه، وتعود "جارية" إن كانت قد اكتملت.
  if (data.sourceOrderId) {
    const reusable = await sql`
      UPDATE task_customer_orders
      SET status = 'in_progress', completed_at = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = (
        SELECT id FROM task_customer_orders
        WHERE source_order_id = ${data.sourceOrderId} AND status <> 'cancelled' AND approved_at IS NULL
        ORDER BY id DESC LIMIT 1
      )
      RETURNING *
    `
    if (reusable.length > 0) return { ...reusable[0], reused: true }
  }
  const inserted = await sql`
    INSERT INTO task_customer_orders (customer_id, priority, created_by, status, source_order_id)
    VALUES (${data.customerId || null}, ${data.priority || "normal"}, ${data.createdBy}, 'in_progress', ${data.sourceOrderId ?? null})
    RETURNING *
  `
  const order = inserted[0]
  const orderCode = `ORD-${String(order.id).padStart(6, "0")}`
  await sql`UPDATE task_customer_orders SET order_code = ${orderCode} WHERE id = ${order.id}`
  return { ...order, order_code: orderCode, reused: false }
}

// تنظيف طلبية تتبع أُنشئت للتو ولم يُفتح عليها أي صنف (لا سير عمل مطابق لأي بند) — كانت تبقى
// طلبية فارغة "جارية" للأبد.
export async function discardEmptyCustomerOrder(customerOrderId: number) {
  await ensureTaskOrderTables()
  await sql`
    DELETE FROM task_customer_orders o
    WHERE o.id = ${customerOrderId}
      AND NOT EXISTS (SELECT 1 FROM task_order_items i WHERE i.customer_order_id = o.id)
  `
}

export async function getCustomerOrderById(id: number) {
  await ensureTaskOrderTables()
  const rows = await sql`SELECT * FROM task_customer_orders WHERE id = ${id}`
  return rows[0] || null
}

// قائمة الطلبيات "جاهزة للاعتماد النهائي": مصدرها طلب فعلي (source_order_id)، لم تُعتمَد بعد، ولها
// صنف واحد على الأقل وكل أصنافها status='completed' — تُستهلَك من شاشة الاعتماد النهائية الجديدة.
export async function listApprovableCustomerOrders() {
  await ensureTaskOrderTables()
  const orders = await sql`
    SELECT o.*, COALESCE((SELECT COALESCE(NULLIF(src.customer_name, ''), acc.name) FROM orders src LEFT JOIN account_tbl acc ON acc.id = src.customer_id WHERE src.id = o.source_order_id), c.name) AS customer_name, so.order_number AS source_order_number,
      (SELECT COUNT(*) FROM task_order_items i WHERE i.customer_order_id = o.id) AS item_count,
      (SELECT COALESCE(SUM(si.total_duration_seconds), 0) FROM task_step_instances si
        JOIN task_order_items i ON i.id = si.order_item_id WHERE i.customer_order_id = o.id) AS total_work_seconds
    FROM task_customer_orders o
    LEFT JOIN customers c ON c.id = o.customer_id
    LEFT JOIN orders so ON so.id = o.source_order_id
    WHERE o.source_order_id IS NOT NULL
      AND o.approved_at IS NULL
      AND EXISTS (SELECT 1 FROM task_order_items i WHERE i.customer_order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM task_order_items i WHERE i.customer_order_id = o.id AND i.status <> 'completed')
    ORDER BY o.created_at DESC
  `
  return withZonedInstants(orders)
}

// يُستدعى فقط بعد نجاح تحديث الطلب الفعلي (orders.order_status2) في lib/orders.ts
// approveTaskCustomerOrder — يُبقي منطق "هل الطلب الفعلي موجود/جاهز للاعتماد" هناك تفادياً لاستيراد
// دائري بين هذا الملف وlib/orders.ts (الذي يستورد من هذا الملف أصلاً).
// يُستدعى قبل تحديث الطلب الفعلي (lib/orders.ts approveTaskCustomerOrder) — سابقاً كان التحقق يتم
// بعد تحديث orders.order_status2 فعلاً، فاعتماد مكرَّر/مبكر يُغيّر حالة الطلب الفعلي ثم يفشل.
export async function assertCustomerOrderApprovable(customerOrderId: number) {
  await ensureTaskOrderTables()
  const order = (await sql`SELECT * FROM task_customer_orders WHERE id = ${customerOrderId}`)[0]
  if (!order) throw new Error("الطلبية غير موجودة")
  if (order.approved_at) throw new Error("تم اعتماد هذه الطلبية مسبقاً")
  if (order.status === "cancelled") throw new Error("الطلبية ملغاة")
  const counts = await sql`
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status <> 'completed') AS unfinished
    FROM task_order_items WHERE customer_order_id = ${customerOrderId}
  `
  if (Number(counts[0].total) === 0) throw new Error("لا توجد أصناف على هذه الطلبية")
  if (Number(counts[0].unfinished) > 0) throw new Error("لا يمكن الاعتماد قبل إكمال كل أصناف الطلبية")
  return order
}

export async function markCustomerOrderApproved(customerOrderId: number, userId: string) {
  await assertCustomerOrderApprovable(customerOrderId)
  const result = await sql`
    UPDATE task_customer_orders SET approved_at = CURRENT_TIMESTAMP, approved_by = ${userId}
    WHERE id = ${customerOrderId} AND approved_at IS NULL
    RETURNING *
  `
  if (result.length === 0) throw new Error("تم اعتماد هذه الطلبية مسبقاً")
  return result[0]
}

// ------------------------------------------------------------------
// أصناف الطلبية (البطاقات على مستوى الصنف) وحالتها المجمَّعة
// ------------------------------------------------------------------

function generateItemCode(id: number) {
  return `TSK-${String(id).padStart(6, "0")}`
}

export async function createOrderItem(data: {
  customerOrderId?: number | null
  title: string
  description?: string
  productId?: number | null
  itemType?: string | null
  workflowId?: number | null
  branchId?: number | null
  qty?: number | null
  attributes?: Record<string, string | number>
  priority?: string
  createdBy: string
}) {
  await ensureTaskOrderTables()
  // اختيار سير العمل مباشرةً (كما تفعله لوحة "صنف جديد" — تعرض كل سير العمل النشِط بالاسم مباشرة،
  // لأن الاعتماد على item_type وحده لا يُميّز بين أكثر من سير عمل عام يتشاركان item_type فارغاً/
  // نفسه) يتغلّب على قاعدة الحل التلقائي عبر product_id/item_type — تبقى تلك القاعدة متاحة لإنشاء
  // آلي مستقبلي (كربط أصناف مباشرة بمنتج فعلي بالنظام) لا يمرّ عبر هذه الشاشة.
  if (data.qty != null && (!Number.isFinite(Number(data.qty)) || Number(data.qty) < 0)) throw new Error("الكمية غير صالحة")
  return runAtomic(async () => {
    const workflow = data.workflowId
      ? (await sql`SELECT * FROM task_workflows WHERE id = ${data.workflowId} AND is_active = true`)[0]
      : await resolveWorkflow(data.productId ?? null, data.itemType ?? null, data.branchId ?? null)
    if (!workflow) throw new Error("لا يوجد سير عمل مطابق لهذا الصنف — أنشئ سير عمل عام أو خاص أولاً")

    const startStep = (await sql`SELECT * FROM task_workflow_steps WHERE workflow_id = ${workflow.id} AND is_start = true LIMIT 1`)[0]
    if (!startStep) throw new Error("سير العمل لا يحتوي على خطوة بداية")

    const inserted = await sql`
      INSERT INTO task_order_items (customer_order_id, title, description, product_id, item_type, qty, attributes, workflow_id, priority, created_by, status)
      VALUES (
        ${data.customerOrderId || null}, ${data.title}, ${data.description || null}, ${data.productId || null},
        ${data.itemType || null}, ${data.qty ?? null}, ${JSON.stringify(data.attributes || {})}, ${workflow.id},
        ${data.priority || "normal"}, ${data.createdBy}, 'in_workflow'
      )
      RETURNING *
    `
    const item = inserted[0]
    const itemCode = generateItemCode(item.id)
    await sql`UPDATE task_order_items SET item_code = ${itemCode} WHERE id = ${item.id}`

    // خطوة "تحديد ل مستخدم معين" (assignment_type='specific') يجب أن تُنسَب فوراً لذلك المستخدم عند
    // الإنشاء، لا فقط لحظة أول Start — وإلا claimed_by_user_id يبقى NULL حتى يبدأ العمل عليها فعلياً،
    // فلا تظهر إطلاقاً بنطاق "مهامي" (task-board.tsx يُصفّي بـclaimed_by_user_id===userId حصراً لهذا
    // النطاق) رغم كونها مُسندة له تحديداً. startTask نفسها مبنية على هذا الافتراض أصلاً (شرط WHERE
    // بها يقبل status='pending' مع claimed_by_user_id مُسبَق التعيين، لا NULL فقط).
    const instance = (
      await sql`
        INSERT INTO task_step_instances (order_item_id, step_id, status, parent_instance_id, claimed_by_user_id)
        VALUES (${item.id}, ${startStep.id}, 'pending', NULL, ${await pickAssignee(startStep)})
        RETURNING *
      `
    )[0]
    await sql`
      INSERT INTO task_execution_logs (step_instance_id, order_item_id, user_id, action, note)
      VALUES (${instance.id}, ${item.id}, ${data.createdBy}, 'create', ${"تم إنشاء الصنف"})
    `

    await notifySectionMembers(startStep.section_id, {
      title: "مهمة جديدة بقسمك",
      message: `${data.title} (${itemCode})`,
      orderItemId: item.id,
      itemCode,
    })

    return { ...item, item_code: itemCode }
  })
}

// تقرير/قائمة كل أصناف الطلبية (وليس فقط المهام المفتوحة كما بلوحة Kanban) — current_steps تُجمِّع
// تسميات كل مراحل التنفيذ المفتوحة حالياً (قد تكون أكثر من واحدة لصنف فيه تفرّع متوازٍ لم يلتقِ
// بعد)، وlast_note/last_note_at آخر ملاحظة فعلية (غير فارغة) سُجِّلت على الصنف أياً كان فعلها
// (بدء/إيقاف/إنهاء/رفض/تحويل) — تكفي هذان العمودان لقراءة سريعة بجدول التقرير قبل فتح التفاصيل.
export async function listOrderItems(filters: { workflowId?: number; status?: string; search?: string; fromDate?: string; toDate?: string }) {
  await ensureTaskOrderTables()
  const searchPattern = filters.search ? `%${filters.search}%` : null
  const rows = await sql`
    SELECT i.*, w.name AS workflow_name, co.order_code AS customer_order_code, COALESCE((SELECT COALESCE(NULLIF(src.customer_name, ''), acc.name) FROM orders src LEFT JOIN account_tbl acc ON acc.id = src.customer_id WHERE src.id = co.source_order_id), c.name) AS customer_name,
      COALESCE(o.order_number, co.order_code) AS source_order_number,
      creator.full_name AS created_by_name,
      (SELECT COALESCE(SUM(si.total_duration_seconds), 0) FROM task_step_instances si WHERE si.order_item_id = i.id) AS total_work_seconds,
      (
        SELECT COUNT(*) FROM task_step_instances si
        JOIN task_workflow_steps st ON st.id = si.step_id
        WHERE si.order_item_id = i.id AND si.status IN ('pending', 'in_progress', 'paused')
          AND st.sla_hours IS NOT NULL AND si.created_at + (st.sla_hours * INTERVAL '1 hour') < NOW()
      ) AS overdue_task_count,
      (SELECT COUNT(*) FROM task_step_instances si WHERE si.order_item_id = i.id AND si.status IN ('pending','in_progress','paused')) AS open_task_count,
      (
        SELECT STRING_AGG(DISTINCT st.label, '، ')
        FROM task_step_instances si JOIN task_workflow_steps st ON st.id = si.step_id
        WHERE si.order_item_id = i.id AND si.status IN ('pending', 'in_progress', 'paused')
      ) AS current_steps,
      (
        SELECT l.note FROM task_execution_logs l
        WHERE l.order_item_id = i.id AND l.note IS NOT NULL AND l.note <> ''
        ORDER BY l.at DESC LIMIT 1
      ) AS last_note,
      (
        SELECT l.at FROM task_execution_logs l
        WHERE l.order_item_id = i.id AND l.note IS NOT NULL AND l.note <> ''
        ORDER BY l.at DESC LIMIT 1
      ) AS last_note_at
    FROM task_order_items i
    JOIN task_workflows w ON w.id = i.workflow_id
    LEFT JOIN task_customer_orders co ON co.id = i.customer_order_id
    LEFT JOIN customers c ON c.id = co.customer_id
    LEFT JOIN orders o ON o.id = co.source_order_id
    LEFT JOIN user_settings creator ON creator.user_id = i.created_by
    WHERE (${filters.workflowId ?? null}::int IS NULL OR i.workflow_id = ${filters.workflowId ?? null})
      AND (${filters.status ?? null}::text IS NULL OR i.status = ${filters.status ?? null})
      AND (${searchPattern}::text IS NULL OR i.title ILIKE ${searchPattern} OR i.item_code ILIKE ${searchPattern}
        OR c.name ILIKE ${searchPattern} OR o.order_number ILIKE ${searchPattern})
      AND (${filters.fromDate ?? null}::date IS NULL OR i.created_at >= ${filters.fromDate ?? null}::date)
      AND (${filters.toDate ?? null}::date IS NULL OR i.created_at < ${filters.toDate ?? null}::date + 1)
    ORDER BY i.updated_at DESC
    LIMIT 2000
  `
  return withZonedInstants(rows)
}

// الوحدة الأساسية للوحة Kanban: كل صف "مهمة" مفتوحة (StepInstance) — وليس صنف الطلبية نفسه، لأن
// التفرّع المتوازي قد يُنتج أكثر من مهمة مفتوحة بأقسام مختلفة لنفس الصنف في آنٍ واحد.
// completedDays: عمود "منتهية" باللوحة كان يجلب كل مهمة اكتملت منذ بداية النظام (يكبر بلا حد ويُبطئ
// الاستطلاع الدوري كل 20 ثانية) — يقتصر الآن على ما اكتمل خلال آخر N يوم.
export async function listOpenTasks(filters: { workflowId?: number; sectionId?: number; assigneeId?: string; search?: string; completedDays?: number }) {
  await ensureTaskOrderTables()
  const completedDays = Math.max(0, Math.min(90, Number(filters.completedDays ?? 3) || 0))
  const rows = await sql`
    SELECT si.*, st.key AS step_key, st.label AS step_label, st.step_type, st.assignment_type, st.sla_hours, st.is_end, st.mandatory, st.show_all_items, st.print_barcode, st.attachment_required, st.hold_reasons, st.require_done_qty,
      CASE WHEN st.sla_hours IS NULL THEN NULL ELSE si.created_at + (st.sla_hours * INTERVAL '1 hour') END AS due_at,
      COALESCE((SELECT COALESCE(NULLIF(src.customer_name, ''), acc.name) FROM orders src LEFT JOIN account_tbl acc ON acc.id = src.customer_id WHERE src.id = co.source_order_id), c.name) AS customer_name, COALESCE(o.order_number, co.order_code) AS source_order_number,
      COALESCE(si.override_section_id, st.section_id) AS effective_section_id,
      sec.name AS section_name,
      i.id AS order_item_id, i.item_code, i.title, i.description, i.priority AS item_priority, i.workflow_id, i.status AS item_status,
      i.customer_order_id, i.qty AS item_qty, sec.wip_limit AS section_wip_limit,
      i.created_at AS item_created_at,
      w.name AS workflow_name,
      u.full_name AS claimed_by_name,
      (
        SELECT l.at FROM task_execution_logs l
        WHERE l.step_instance_id = si.id AND l.action = 'start'
        ORDER BY l.at DESC LIMIT 1
      ) AS running_since
    FROM task_step_instances si
    JOIN task_workflow_steps st ON st.id = si.step_id
    JOIN task_sections sec ON sec.id = COALESCE(si.override_section_id, st.section_id)
    JOIN task_order_items i ON i.id = si.order_item_id
    JOIN task_workflows w ON w.id = i.workflow_id
    LEFT JOIN user_settings u ON u.user_id = si.claimed_by_user_id
    LEFT JOIN task_customer_orders co ON co.id = i.customer_order_id
    LEFT JOIN customers c ON c.id = co.customer_id
    LEFT JOIN orders o ON o.id = co.source_order_id
    WHERE (
        si.status IN ('pending', 'in_progress', 'paused')
        OR (si.status = 'completed' AND si.completed_at >= NOW() - (${completedDays} * INTERVAL '1 day'))
      )
      AND (${filters.workflowId ?? null}::int IS NULL OR i.workflow_id = ${filters.workflowId ?? null})
      AND (${filters.sectionId ?? null}::int IS NULL OR COALESCE(si.override_section_id, st.section_id) = ${filters.sectionId ?? null})
      AND (${filters.assigneeId ?? null}::text IS NULL OR si.claimed_by_user_id = ${filters.assigneeId ?? null})
      AND (${filters.search ?? null}::text IS NULL OR i.title ILIKE ${filters.search ? `%${filters.search}%` : null} OR i.item_code ILIKE ${filters.search ? `%${filters.search}%` : null})
    ORDER BY ${PRIORITY_RANK_SQL}, si.created_at
  `
  // status='in_progress' لا يعني بالضرورة أن العداد يعمل الآن فعلياً (قد يكون آخر سجل 'stop' وليس
  // 'start') — has_running_timer الحقيقي يُحسَب هنا صراحة بدل الاعتماد على status وحدها.
  return withZonedInstants(rows.map((r: any) => ({ ...r, has_running_timer: r.status === "in_progress" && !!r.running_since })))
}

export async function getOrderItemDetail(orderItemId: number) {
  await ensureTaskOrderTables()
  // رقم الطلبية المعروض للمستخدم يجب أن يكون رقم الطلب الفعلي (orders.order_number — الصيغة
  // المُوحَّدة الجديدة كبادئة+دفتر+تسلسل) لا الكود الداخلي لتتبّع أوامر العمل (task_customer_orders.
  // order_code، شكله "ORD-000003" ولا علاقة له برقم الطلب الذي يعرفه المستخدم) — يُفضَّل عند وجود
  // source_order_id (طلبية أُنشئت عبر جسر lib/orders.ts)، ويبقى الكود الداخلي احتياطاً فقط لأصناف لا
  // ترتبط بطلب فعلي (أُنشئت مباشرة من لوحة إدارة تتبع أوامر العمل).
  const items = await sql`
    SELECT i.*, w.name AS workflow_name, co.order_code AS customer_order_code, COALESCE((SELECT COALESCE(NULLIF(src.customer_name, ''), acc.name) FROM orders src LEFT JOIN account_tbl acc ON acc.id = src.customer_id WHERE src.id = co.source_order_id), c.name) AS customer_name,
      COALESCE(o.order_number, co.order_code) AS source_order_number,
      creator.full_name AS created_by_name
    FROM task_order_items i
    JOIN task_workflows w ON w.id = i.workflow_id
    LEFT JOIN task_customer_orders co ON co.id = i.customer_order_id
    LEFT JOIN customers c ON c.id = co.customer_id
    LEFT JOIN orders o ON o.id = co.source_order_id
    LEFT JOIN user_settings creator ON creator.user_id = i.created_by
    WHERE i.id = ${orderItemId}
  `
  if (items.length === 0) return null

  const instances = await sql`
    SELECT si.*, st.key AS step_key, st.label AS step_label, st.step_type, st.assignment_type, st.is_end, st.join_type, st.mandatory, st.show_all_items, st.print_barcode, st.attachment_required, st.hold_reasons, st.require_done_qty,
      COALESCE(si.override_section_id, st.section_id) AS effective_section_id,
      sec.name AS section_name, u.full_name AS claimed_by_name
    FROM task_step_instances si
    JOIN task_workflow_steps st ON st.id = si.step_id
    JOIN task_sections sec ON sec.id = COALESCE(si.override_section_id, st.section_id)
    LEFT JOIN user_settings u ON u.user_id = si.claimed_by_user_id
    WHERE si.order_item_id = ${orderItemId}
    ORDER BY si.created_at
  `
  const instanceIds = instances.map((i: any) => i.id)
  const logs =
    instanceIds.length === 0
      ? []
      : await sql`
      SELECT l.*, u.full_name AS user_name
      FROM task_execution_logs l
      LEFT JOIN user_settings u ON u.user_id = l.user_id
      WHERE l.order_item_id = ${orderItemId}
      ORDER BY l.at DESC
    `
  const transfers = await sql`
    SELECT tl.*, fu.full_name AS from_user_name, tu.full_name AS to_user_name, au.full_name AS admin_name,
      fs.name AS from_section_name, ts.name AS to_section_name
    FROM task_transfer_logs tl
    LEFT JOIN user_settings fu ON fu.user_id = tl.from_user_id
    LEFT JOIN user_settings tu ON tu.user_id = tl.to_user_id
    LEFT JOIN user_settings au ON au.user_id = tl.admin_id
    LEFT JOIN task_sections fs ON fs.id = tl.from_section_id
    LEFT JOIN task_sections ts ON ts.id = tl.to_section_id
    WHERE tl.order_item_id = ${orderItemId}
    ORDER BY tl.at DESC
  `

  const workflowSteps = await sql`
    SELECT st.*, s.name AS section_name FROM task_workflow_steps st JOIN task_sections s ON s.id = st.section_id
    WHERE st.workflow_id = ${items[0].workflow_id}
  `
  const workflowTransitions = await sql`SELECT * FROM task_workflow_transitions WHERE workflow_id = ${items[0].workflow_id}`

  return withZonedInstants({ ...items[0], instances, logs, transfers, workflowSteps, workflowTransitions })
}

// ------------------------------------------------------------------
// تعديلات أصناف الطلبية أثناء خطوات تدقيق/اعتماد/تجهيز/تحميل (يفتحها task-board عند عرض لوحة
// الأصناف الشقيقة داخل نافذة تفاصيل المهمة)
// ------------------------------------------------------------------

// كل أصناف نفس "الطلبية" (customer_order_id) — تُستخدَم لعرض/تعديل الأصناف الشقيقة معاً أثناء
// العمل على مهمة واحدة منها بخطوة من الأنواع الخاصة (تدقيق/اعتماد/تجهيز/تحميل).
export async function listSiblingOrderItems(customerOrderId: number) {
  await ensureTaskOrderTables()
  return sql`
    SELECT id, item_code, title, qty, prepared_qty, loading_checked_at, loading_checked_by, status
    FROM task_order_items
    WHERE customer_order_id = ${customerOrderId}
    ORDER BY id
  `
}

// صلاحية التعديل على صنف من ضمن لوحة الأصناف الشقيقة: لا تُشتَرط ملكية المستخدم لمهمة ذلك الصنف
// تحديداً (قد يُعدِّل صنفاً شقيقاً غير مسنَد له مباشرة) — يكفي أن يملك حالياً مهمة مفتوحة (بالانتظار/
// قيد العمل/متوقفة) على أي صنف من نفس الطلبية بخطوة نوعها ضمن allowedStepTypes، إما لأنه مستلمها أو
// عضو بقسمها (لخطوات assignment_type='all'). مدير النظام يتجاوز هذا الشرط دائماً.
async function assertOrderItemStepAccess(orderItemId: number, userId: string, allowedStepTypes: StepType[]) {
  const item = (await sql`SELECT id, customer_order_id FROM task_order_items WHERE id = ${orderItemId}`)[0]
  if (!item) throw new Error("الصنف غير موجود")

  const scopeIds = item.customer_order_id
    ? (await sql`SELECT id FROM task_order_items WHERE customer_order_id = ${item.customer_order_id}`).map((r: any) => r.id)
    : [item.id]

  const openInstances = await sql`
    SELECT si.claimed_by_user_id, st.assignment_type, st.section_id AS step_section_id
    FROM task_step_instances si
    JOIN task_workflow_steps st ON st.id = si.step_id
    WHERE si.order_item_id = ANY(${scopeIds}::int[])
      AND si.status IN ('pending', 'in_progress', 'paused')
      AND st.step_type = ANY(${allowedStepTypes}::text[])
  `
  for (const inst of openInstances) {
    if (Number(inst.claimed_by_user_id) === Number(userId)) return
    if (inst.assignment_type === "all") {
      const membership = await isSectionMember(inst.step_section_id, userId)
      if (membership.isMember) return
    }
  }
  throw new Error("لا تملك صلاحية التعديل على أصناف هذه الطلبية بالمرحلة الحالية")
}

function assertValidQty(value: number, label: string) {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label} غير صالحة`)
}

export async function updateOrderItemQty(itemId: number, qty: number, userId: string) {
  await ensureTaskOrderTables()
  assertValidQty(qty, "الكمية")
  if (qty === 0) throw new Error("الكمية يجب أن تكون أكبر من صفر — لإلغاء الصنف استخدم الحذف")
  await assertOrderItemStepAccess(itemId, userId, ["audit", "approval"])
  const result = await sql`UPDATE task_order_items SET qty = ${qty}, updated_at = CURRENT_TIMESTAMP WHERE id = ${itemId} RETURNING *`
  if (result.length === 0) throw new Error("الصنف غير موجود")
  return result[0]
}

export async function updatePreparedQty(itemId: number, preparedQty: number, userId: string) {
  await ensureTaskOrderTables()
  assertValidQty(preparedQty, "الكمية المجهزة")
  await assertOrderItemStepAccess(itemId, userId, ["preparation"])
  const result = await sql`UPDATE task_order_items SET prepared_qty = ${preparedQty}, updated_at = CURRENT_TIMESTAMP WHERE id = ${itemId} RETURNING *`
  if (result.length === 0) throw new Error("الصنف غير موجود")
  return result[0]
}

export async function deleteOrderItem(itemId: number, userId: string) {
  await ensureTaskOrderTables()
  await assertOrderItemStepAccess(itemId, userId, ["audit", "approval"])
  return runAtomic(async () => {
    const item = (await sql`SELECT id, customer_order_id FROM task_order_items WHERE id = ${itemId} FOR UPDATE`)[0]
    if (!item) throw new Error("الصنف غير موجود")
    // حذف آخر صنف كان يترك طلبية تتبع فارغة "جارية" للأبد مرتبطة بطلب فعلي — الإلغاء الكامل للطلبية
    // يتم بالإغلاق الإجباري الذي يُحدِّث الطلب الفعلي أيضاً.
    if (item.customer_order_id) {
      const remaining = await sql`SELECT COUNT(*) AS c FROM task_order_items WHERE customer_order_id = ${item.customer_order_id} AND id <> ${itemId}`
      if (Number(remaining[0].c) === 0) throw new Error("لا يمكن حذف آخر صنف بالطلبية — استخدم الإغلاق الإجباري لإلغاء الطلبية كاملة")
    }
    const result = await sql`DELETE FROM task_order_items WHERE id = ${itemId} RETURNING id`
    // قد يكون الصنف المحذوف هو الوحيد غير المكتمل — فتكتمل الطلبية فعلياً بحذفه.
    if (item.customer_order_id) await refreshCustomerOrderCompletion(item.customer_order_id)
    return result[0]
  })
}

async function refreshCustomerOrderCompletion(customerOrderId: number) {
  await sql`
    UPDATE task_customer_orders o
    SET status = 'completed', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    WHERE o.id = ${customerOrderId} AND o.status = 'in_progress'
      AND EXISTS (SELECT 1 FROM task_order_items i WHERE i.customer_order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM task_order_items i WHERE i.customer_order_id = o.id AND i.status <> 'completed')
  `
}

export async function setLoadingChecked(itemId: number, checked: boolean, userId: string) {
  await ensureTaskOrderTables()
  await assertOrderItemStepAccess(itemId, userId, ["loading"])
  const result = checked
    ? await sql`
        UPDATE task_order_items SET loading_checked_at = CURRENT_TIMESTAMP, loading_checked_by = ${userId}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${itemId} RETURNING *
      `
    : await sql`
        UPDATE task_order_items SET loading_checked_at = NULL, loading_checked_by = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${itemId} RETURNING *
      `
  if (result.length === 0) throw new Error("الصنف غير موجود")
  return result[0]
}

// ------------------------------------------------------------------
// محرك تنفيذ المهام (StepInstance): بدء/إيقاف/إنهاء/رفض + تفرّع/التقاء تلقائي
// ------------------------------------------------------------------

async function getInstanceContext(instanceId: number) {
  const rows = await sql`
    SELECT si.*, st.section_id AS step_section_id, st.assignment_type, st.assigned_user_id, st.is_end, st.step_type, st.attachment_required, st.hold_reasons, st.require_done_qty,
      COALESCE(si.override_section_id, st.section_id) AS effective_section_id,
      i.id AS order_item_id, i.item_code, i.title, i.created_by, i.customer_order_id
    FROM task_step_instances si
    JOIN task_workflow_steps st ON st.id = si.step_id
    JOIN task_order_items i ON i.id = si.order_item_id
    WHERE si.id = ${instanceId}
  `
  return rows[0] || null
}

// يُسجّل فعلاً نهائياً على المهمة (stop/complete/force_complete) بصف واحد بالضبط دائماً — إن كان
// آخر سجل عليها 'start' مفتوحاً يُحسَب مدة تلك الفترة ضمن هذا الصف نفسه (بدل تعديل صف 'start'
// القائم، حفاظاً على كون الجدول إضافة فقط)، وإلا يُسجَّل الفعل بمدة صفرية مع الملاحظة إن وُجدت.
async function logTerminalAction(
  instanceId: number,
  orderItemId: number,
  userId: string,
  action: "stop" | "complete" | "force_complete",
  note?: string,
  reason?: string | null,
) {
  const lastLogs = await sql`
    SELECT *, FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP::timestamp - at))) AS elapsed_seconds FROM task_execution_logs WHERE step_instance_id = ${instanceId} AND action <> 'progress' ORDER BY at DESC LIMIT 1
  `
  const last = lastLogs[0]
  const wasRunning = !!last && last.action === "start"
  const durationSeconds = wasRunning ? Math.max(0, Number(last.elapsed_seconds) || 0) : 0
  await sql`
    INSERT INTO task_execution_logs (step_instance_id, order_item_id, user_id, action, duration_sec, note, reason)
    VALUES (${instanceId}, ${orderItemId}, ${userId}, ${action}, ${durationSeconds}, ${note || null}, ${reason || null})
  `
  return durationSeconds
}

async function startTaskTx(instanceId: number, userId: string) {
  await ensureTaskOrderTables()
  await lockInstanceItem(instanceId)
  const ctx = await getInstanceContext(instanceId)
  if (!ctx) throw new Error("المهمة غير موجودة")
  if (!["pending", "paused"].includes(ctx.status)) throw new Error("لا يمكن بدء هذه المهمة بحالتها الحالية")

  await assertWorkAccess(ctx, userId)

  // قفل تفاؤلي: شرط WHERE بنفس الحالة/الاستلام المتوقَّعين يمنع سباقاً بين مستخدمين يضغطان Start
  // في اللحظة نفسها على مهمة assignment_type='all' غير مُستلَمة بعد. تُغطّي حالتين معاً بشرط واحد:
  // "pending" غير مُستلَمة (أو مُستلَمة مسبقاً لنفس المستخدم عبر تحويل إداري) ⇐ استلام+بدء، أو
  // "paused" مُستلَمة أصلاً لنفس المستخدم ⇐ استئناف فقط.
  const claimed = await sql`
    UPDATE task_step_instances
    SET status = 'in_progress', claimed_by_user_id = ${userId}, first_started_at = COALESCE(first_started_at, CURRENT_TIMESTAMP),
        hold_reason = NULL, hold_note = NULL, is_blocked = false, held_at = NULL
    WHERE id = ${instanceId}
      AND (
        (status = 'pending' AND (claimed_by_user_id IS NULL OR claimed_by_user_id = ${userId}))
        OR (status = 'paused' AND claimed_by_user_id = ${userId})
      )
    RETURNING *
  `
  if (claimed.length === 0) throw new Error("تم استلام هذه المهمة للتو من مستخدم آخر")

  await sql`
    INSERT INTO task_execution_logs (step_instance_id, order_item_id, user_id, action)
    VALUES (${instanceId}, ${ctx.order_item_id}, ${userId}, 'start')
  `
  await notifySectionManagers(ctx.effective_section_id, {
    title: "بدأ العمل على مهمة",
    message: `${ctx.title} (${ctx.item_code})`,
    orderItemId: ctx.order_item_id,
    itemCode: ctx.item_code,
  })
  return getOrderItemDetail(ctx.order_item_id)
}

async function stopTaskTx(instanceId: number, userId: string, note?: string, reason?: string) {
  await ensureTaskOrderTables()
  const hold = reason ? HOLD_REASONS.find((r) => r.code === reason) : null
  if (reason && !hold) throw new Error("سبب الإيقاف غير معروف")
  if (hold?.code === "other" && !note?.trim()) throw new Error("اكتب سبب الإيقاف")
  await lockInstanceItem(instanceId)
  const ctx = await getInstanceContext(instanceId)
  if (!ctx) throw new Error("المهمة غير موجودة")
  if (ctx.status !== "in_progress") throw new Error("لا يوجد عمل جارٍ على هذه المهمة")
  if (Number(ctx.claimed_by_user_id) !== Number(userId) && !(await hasTaskPermission(userId, "task_board", "delete"))) {
    throw new Error("لا تملك صلاحية إيقاف مهمة مستخدم آخر")
  }
  const allowedHolds: string[] = Array.isArray(ctx.hold_reasons) ? ctx.hold_reasons : []
  if (hold && allowedHolds.length > 0 && !allowedHolds.includes(hold.code)) {
    throw new Error("سبب الإيقاف هذا غير مسموح في هذه الخطوة")
  }

  const logNote = hold ? [hold.label, note?.trim()].filter(Boolean).join(" — ") : note
  const durationSeconds = await logTerminalAction(instanceId, ctx.order_item_id, userId, "stop", logNote, hold?.code)
  await sql`
    UPDATE task_step_instances SET status = 'paused', total_duration_seconds = total_duration_seconds + ${durationSeconds},
      hold_reason = ${hold?.code ?? null}, hold_note = ${note?.trim() || null}, is_blocked = ${Boolean(hold?.blocking)}, held_at = CURRENT_TIMESTAMP
    WHERE id = ${instanceId}
  `
  if (hold?.blocking) {
    await notifySectionManagers(ctx.effective_section_id, {
      title: "عائق على مهمة",
      message: `${ctx.title} (${ctx.item_code}): ${logNote}`,
      orderItemId: ctx.order_item_id,
      itemCode: ctx.item_code,
    })
  }
  return getOrderItemDetail(ctx.order_item_id)
}

async function rejectTaskTx(instanceId: number, userId: string, reason: string, isForce = false) {
  await ensureTaskOrderTables()
  await lockInstanceItem(instanceId)
  const ctx = await getInstanceContext(instanceId)
  if (!ctx) throw new Error("المهمة غير موجودة")
  if (!["pending", "paused", "in_progress"].includes(ctx.status)) throw new Error("لا يمكن رفض هذه المهمة بحالتها الحالية")
  if (!isForce && ctx.first_started_at) throw new Error("لا يمكن الرفض بعد بدء العمل على المهمة")
  if (isForce) await assertTaskPermission(userId, "task_board", "delete")
  else {
    await assertWorkAccess(ctx, userId)
  }
  if (!ctx.parent_instance_id) throw new Error("هذه أول مرحلة بسير العمل — لا توجد مرحلة سابقة للإعادة إليها")

  const durationSeconds = isForce && ctx.status === "in_progress" ? await logTerminalAction(instanceId, ctx.order_item_id, userId, "stop") : 0

  await sql`
    UPDATE task_step_instances
    SET status = 'rejected', rejected_at = CURRENT_TIMESTAMP, total_duration_seconds = total_duration_seconds + ${durationSeconds}
    WHERE id = ${instanceId}
  `
  // إعادة فتح المرحلة السابقة: completed_at يُصفَّر (كانت تبقى "مكتملة في" رغم إعادتها)، وخطوة
  // "مستخدم محدد" تعود لمستخدمها مباشرة بدل NULL — وإلا اختفت من "مهامي" عنده.
  await sql`
    UPDATE task_step_instances si
    SET status = 'pending', first_started_at = NULL, completed_at = NULL,
        claimed_by_user_id = CASE WHEN st.assignment_type = 'specific' THEN st.assigned_user_id
          WHEN st.assignment_type IN ('least_loaded', 'round_robin') THEN si.claimed_by_user_id ELSE NULL END
    FROM task_workflow_steps st
    WHERE st.id = si.step_id AND si.id = ${ctx.parent_instance_id}
  `
  await sql`
    INSERT INTO task_execution_logs (step_instance_id, order_item_id, user_id, action, note)
    VALUES (${instanceId}, ${ctx.order_item_id}, ${userId}, ${isForce ? "force_reject" : "reject"}, ${reason})
  `

  const parentCtx = await getInstanceContext(ctx.parent_instance_id)
  if (parentCtx) {
    await notifySectionMembers(parentCtx.effective_section_id, {
      title: "أُعيدت مهمة لقسمك تحتاج تعديلاً",
      message: `${ctx.title} (${ctx.item_code}): ${reason}`,
      orderItemId: ctx.order_item_id,
      itemCode: ctx.item_code,
    })
  }
  return getOrderItemDetail(ctx.order_item_id)
}

// يُقيّم كل الانتقالات الخارجة من خطوة مكتملة، ويُفرِّع مهمة جديدة لكل خطوة هدف يتحقق شرطها (فراغ
// الشرط = انتقال غير مشروط دائماً يتحقق)، مع احترام join_type لخطوة الهدف: 'and' لا تُفرَّع حتى
// تكتمل كل الخطوات المصدر المؤدية إليها لنفس الصنف؛ 'or'/'none' تُفرَّع فوراً عند أول وصول ولا
// تُكرَّر إن كانت مُفرَّعة أصلاً (فروع or الشقيقة تبقى مفتوحة ولا تُلغى تلقائياً — قرار مقصود: تفادي
// إلغاء عمل بشري جارٍ فعلياً دون تدخّل صريح من مستخدم).
// المكلَّف الأولي لنسخة خطوة جديدة حسب طريقة التعيين:
// specific ← المستخدم المحدد؛ least_loaded ← عضو القسم الأقل مهاماً مفتوحة مُسندة له (التعادل: الأقدم
// إسناداً)؛ round_robin ← العضو التالي بعد آخر من أُسنِدت له هذه الخطوة؛ all ← لا أحد (أول من يستلم).
// قسم بلا أعضاء ⇐ لا أحد، فتبقى المهمة متاحة كما في all.
export async function pickAssignee(step: { id: number; section_id: number; assignment_type: string; assigned_user_id?: number | string | null }): Promise<number | null> {
  const mode = step.assignment_type as AssignmentMode
  if (mode === "specific") return step.assigned_user_id ? Number(step.assigned_user_id) : null
  if (mode !== "least_loaded" && mode !== "round_robin") return null
  const members = await sql`
    SELECT su.user_id FROM task_section_users su
    JOIN user_settings u ON u.user_id = su.user_id
    WHERE su.section_id = ${step.section_id} AND COALESCE(u.is_active, true) = true
    ORDER BY su.user_id
  `
  if (members.length === 0) return null
  const ids = members.map((m: any) => Number(m.user_id))
  if (mode === "least_loaded") {
    const loads = await sql`
      SELECT claimed_by_user_id AS user_id, COUNT(*) AS open_count, MAX(created_at) AS last_at
      FROM task_step_instances
      WHERE claimed_by_user_id = ANY(${ids}::int[]) AND status IN ('pending', 'in_progress', 'paused')
      GROUP BY claimed_by_user_id
    `
    const byUser = new Map<number, { n: number; at: number }>(loads.map((l: any) => [Number(l.user_id), { n: Number(l.open_count), at: new Date(l.last_at).getTime() }]))
    return [...ids].sort((a, b) => {
      const la = byUser.get(a) || { n: 0, at: 0 }
      const lb = byUser.get(b) || { n: 0, at: 0 }
      return la.n - lb.n || la.at - lb.at || a - b
    })[0]
  }
  const last = await sql`
    SELECT claimed_by_user_id FROM task_step_instances
    WHERE step_id = ${step.id} AND claimed_by_user_id IS NOT NULL
    ORDER BY created_at DESC, id DESC LIMIT 1
  `
  const lastId = last[0]?.claimed_by_user_id ? Number(last[0].claimed_by_user_id) : null
  const index = lastId == null ? -1 : ids.indexOf(lastId)
  return ids[(index + 1) % ids.length]
}

async function advanceFromStep(orderItemId: number, fromStepId: number, itemAttributes: Record<string, any>) {
  const outgoing = await sql`SELECT * FROM task_workflow_transitions WHERE from_step_id = ${fromStepId}`
  for (const transition of matchingTransitions(outgoing as any[], itemAttributes || {})) {

    // النسخ المرفوضة/الملغاة لا تُحتسب: بعد رفض مرحلة وإعادتها للسابقة ثم إنهاء السابقة مجدداً، كانت
    // النسخة المرفوضة القديمة تمنع إنشاء نسخة جديدة — فيعلق الصنف بلا أي مهمة مفتوحة نهائياً.
    const existing = await sql`
      SELECT id FROM task_step_instances
      WHERE order_item_id = ${orderItemId} AND step_id = ${transition.to_step_id}
        AND status NOT IN ('rejected', 'cancelled')
      LIMIT 1
    `
    if (existing.length > 0) continue

    const targetStep = (await sql`SELECT * FROM task_workflow_steps WHERE id = ${transition.to_step_id}`)[0]
    if (targetStep.join_type === "and") {
      const counts = await sql`
        SELECT
          (SELECT COUNT(DISTINCT from_step_id) FROM task_workflow_transitions WHERE to_step_id = ${transition.to_step_id}) AS predecessor_count,
          (
            SELECT COUNT(DISTINCT si.step_id) FROM task_step_instances si
            WHERE si.order_item_id = ${orderItemId} AND si.status = 'completed'
              AND si.step_id IN (SELECT from_step_id FROM task_workflow_transitions WHERE to_step_id = ${transition.to_step_id})
          ) AS completed_predecessor_count
      `
      if (Number(counts[0].completed_predecessor_count) < Number(counts[0].predecessor_count)) continue
    }

    await sql`
      INSERT INTO task_step_instances (order_item_id, step_id, status, parent_instance_id, claimed_by_user_id)
      VALUES (${orderItemId}, ${transition.to_step_id}, 'pending', (
        SELECT id FROM task_step_instances WHERE order_item_id = ${orderItemId} AND step_id = ${fromStepId} ORDER BY created_at DESC LIMIT 1
      ), ${await pickAssignee(targetStep)})
    `

    const item = (await sql`SELECT item_code, title FROM task_order_items WHERE id = ${orderItemId}`)[0]
    await notifySectionMembers(targetStep.section_id, {
      title: "مهمة وصلت إلى قسمك",
      message: `${item.title} (${item.item_code})`,
      orderItemId,
      itemCode: item.item_code,
    })
  }
}

async function completeTaskTx(instanceId: number, userId: string, note?: string, isForce = false) {
  await ensureTaskOrderTables()
  await lockInstanceItem(instanceId)
  const ctx = await getInstanceContext(instanceId)
  if (!ctx) throw new Error("المهمة غير موجودة")
  if (isForce) {
    await assertTaskPermission(userId, "task_board", "delete")
    if (!["pending", "paused", "in_progress"].includes(ctx.status)) throw new Error("لا يمكن إنهاء هذه المهمة بحالتها الحالية")
  } else {
    await assertWorkAccess(ctx, userId)
    if (ctx.status !== "in_progress") throw new Error("يجب بدء المهمة أولاً قبل إنهائها")
    if (Number(ctx.claimed_by_user_id) !== Number(userId)) throw new Error("لا تملك صلاحية إنهاء مهمة مستخدم آخر")
  }

  // خطوة تحميل: يُمنع إنهاؤها ما لم تُفحص كل أصناف نفس الطلبية (loading_checked_at) — الإنهاء
  // الإجباري الإداري (isForce) يتجاوز هذا الشرط عمداً، أسوةً بتجاوزه لبقية شروط الحالة أعلاه.
  if (!isForce && ctx.step_type === "loading" && ctx.customer_order_id) {
    const unchecked = await sql`
      SELECT COUNT(*) AS c FROM task_order_items WHERE customer_order_id = ${ctx.customer_order_id} AND loading_checked_at IS NULL
    `
    if (Number(unchecked[0].c) > 0) throw new Error("يجب فحص كل الأصناف والموافقة عليها قبل إنهاء هذه المرحلة")
  }
  if (!isForce && ctx.require_done_qty && (ctx.done_qty === null || ctx.done_qty === undefined)) {
    throw new Error("سجّل الكمية المنجزة قبل إنهاء هذه الخطوة")
  }
  if (!isForce && ctx.attachment_required) {
    const attachments = await sql`SELECT COUNT(*) AS c FROM attachment_tbl WHERE model_name = 'task_order_item' AND record_id = ${ctx.order_item_id}`
    if (Number(attachments[0].c) === 0) throw new Error("يجب ارفاق ملف قبل انهاء المهمة")
  }

  const durationSeconds = await logTerminalAction(instanceId, ctx.order_item_id, userId, isForce ? "force_complete" : "complete", note)
  await sql`
    UPDATE task_step_instances SET status = 'completed', completed_at = CURRENT_TIMESTAMP, total_duration_seconds = total_duration_seconds + ${durationSeconds}
    WHERE id = ${instanceId}
  `

  const item = (await sql`SELECT * FROM task_order_items WHERE id = ${ctx.order_item_id}`)[0]

  if (ctx.is_end) {
    await sql`
      UPDATE task_step_instances SET status = 'cancelled'
      WHERE order_item_id = ${ctx.order_item_id} AND id <> ${instanceId} AND status IN ('pending', 'in_progress', 'paused')
    `
    await sql`UPDATE task_order_items SET status = 'completed', completed_at = CURRENT_TIMESTAMP WHERE id = ${ctx.order_item_id}`
    await notifyUser(item.created_by, {
      title: "اكتمل الصنف",
      message: `${item.title} (${item.item_code})`,
      orderItemId: item.id,
      itemCode: item.item_code,
    })
    if (item.customer_order_id) await refreshCustomerOrderCompletion(item.customer_order_id)
  } else {
    await advanceFromStep(ctx.order_item_id, ctx.step_id, item.attributes || {})
    // لا انتقال يطابق شروط الصنف ولا مهام أخرى مفتوحة عليه ⇐ كان الصنف يعلق "جارياً" للأبد بلا أي
    // مهمة. الخطأ هنا يُلغي المعاملة كلها فتبقى المهمة الحالية مفتوحة كما كانت.
    const open = await sql`
      SELECT COUNT(*) AS c FROM task_step_instances WHERE order_item_id = ${ctx.order_item_id} AND status IN ('pending', 'in_progress', 'paused')
    `
    if (Number(open[0].c) === 0) {
      throw new Error("لا يوجد انتقال من هذه المرحلة يطابق بيانات الصنف — راجع شروط الانتقالات في سير العمل")
    }
  }

  return getOrderItemDetail(ctx.order_item_id)
}

// خطوات تدقيق/اعتماد/تجهيز/تحميل تُراجَع لكل أصناف الطلبية دفعة واحدة (لوحة الأصناف الشقيقة تعرضها
// معاً أصلاً) — فبطاقة لوحة Kanban الواحدة لهذه الخطوات تُمثِّل الطلبية كلها لا صنفاً بمفرده
// (انظر التجميع بـtask-board.tsx)، و"تم"/"رفض" هنا ينفّذان الإجراء على كل مهمة صنف مفتوحة بنفس
// الخطوة دفعة واحدة، لا مهمة واحدة فقط. تُبنى فوق startTask/completeTask/rejectTask الموجودتين
// حرفياً (لا تكرار لمنطقهما — تدقيق الوصول، بوابة فحص التحميل، تقدّم DAG، الإشعارات) بدل إعادة
// كتابته بمعزل هنا.
async function openSiblingInstanceIds(customerOrderId: number, stepId: number): Promise<number[]> {
  const rows = await sql`
    SELECT si.id FROM task_step_instances si
    JOIN task_order_items i ON i.id = si.order_item_id
    WHERE i.customer_order_id = ${customerOrderId} AND si.step_id = ${stepId}
      AND si.status IN ('pending', 'in_progress', 'paused')
    ORDER BY i.id
  `
  return rows.map((r: any) => Number(r.id))
}

async function completeStepForOrderTx(customerOrderId: number, stepId: number, userId: string, note?: string) {
  await ensureTaskOrderTables()
  const instanceIds = await openSiblingInstanceIds(customerOrderId, stepId)
  if (instanceIds.length === 0) throw new Error("لا توجد مهام مفتوحة لهذه الخطوة على هذه الطلبية")
  let lastItemId: number | null = null
  for (const instanceId of instanceIds) {
    await lockInstanceItem(instanceId)
    const ctx = await getInstanceContext(instanceId)
    if (!ctx) continue
    if (ctx.status !== "in_progress") await startTask(instanceId, userId)
    await completeTask(instanceId, userId, note)
    lastItemId = ctx.order_item_id
  }
  return lastItemId ? getOrderItemDetail(lastItemId) : null
}

async function rejectStepForOrderTx(customerOrderId: number, stepId: number, userId: string, reason: string) {
  await ensureTaskOrderTables()
  const instanceIds = await openSiblingInstanceIds(customerOrderId, stepId)
  if (instanceIds.length === 0) throw new Error("لا توجد مهام مفتوحة لهذه الخطوة على هذه الطلبية")
  let lastItemId: number | null = null
  for (const instanceId of instanceIds) {
    await lockInstanceItem(instanceId)
    const ctx = await getInstanceContext(instanceId)
    if (!ctx) continue
    await rejectTask(instanceId, userId, reason)
    lastItemId = ctx.order_item_id
  }
  return lastItemId ? getOrderItemDetail(lastItemId) : null
}

async function adminTransferTaskTx(
  instanceId: number,
  adminUserId: string,
  data: { toSectionId?: number | null; toUserId?: string | null; reason: string },
) {
  await ensureTaskOrderTables()
  await assertTaskPermission(adminUserId, "task_board", "delete")
  await lockInstanceItem(instanceId)
  const ctx = await getInstanceContext(instanceId)
  if (!ctx) throw new Error("المهمة غير موجودة")
  if (!["pending", "paused", "in_progress"].includes(ctx.status)) throw new Error("لا يمكن تحويل هذه المهمة بحالتها الحالية")
  if (!data.reason?.trim()) throw new Error("سبب التحويل مطلوب")

  const fromSectionId = ctx.effective_section_id
  const fromUserId = ctx.claimed_by_user_id

  if (data.toUserId) {
    const targetSectionId = data.toSectionId || fromSectionId
    const membership = await isSectionMember(targetSectionId, data.toUserId)
    if (!membership.isMember) throw new Error("المستخدم المستهدف ليس عضواً بالقسم المستهدف")
  }

  const durationSeconds = ctx.status === "in_progress" ? await logTerminalAction(instanceId, ctx.order_item_id, adminUserId, "stop") : 0

  await sql`
    UPDATE task_step_instances
    SET override_section_id = COALESCE(${data.toSectionId ?? null}, override_section_id),
        claimed_by_user_id = ${data.toUserId ?? null},
        status = 'pending',
        total_duration_seconds = total_duration_seconds + ${durationSeconds}
    WHERE id = ${instanceId}
  `
  await sql`
    INSERT INTO task_transfer_logs (step_instance_id, order_item_id, from_section_id, to_section_id, from_user_id, to_user_id, admin_id, reason)
    VALUES (${instanceId}, ${ctx.order_item_id}, ${fromSectionId}, ${data.toSectionId || fromSectionId}, ${fromUserId}, ${data.toUserId || null}, ${adminUserId}, ${data.reason})
  `
  await sql`
    INSERT INTO task_execution_logs (step_instance_id, order_item_id, user_id, action, note)
    VALUES (${instanceId}, ${ctx.order_item_id}, ${adminUserId}, 'transfer', ${data.reason})
  `

  const targetSectionId = data.toSectionId || fromSectionId
  if (data.toUserId) {
    await notifyUser(data.toUserId, { title: "تم تحويل مهمة إليك", message: `${ctx.title} (${ctx.item_code})`, orderItemId: ctx.order_item_id, itemCode: ctx.item_code })
  } else {
    await notifySectionMembers(targetSectionId, { title: "تم تحويل مهمة لقسمك", message: `${ctx.title} (${ctx.item_code})`, orderItemId: ctx.order_item_id, itemCode: ctx.item_code })
  }

  return getOrderItemDetail(ctx.order_item_id)
}

// إغلاق إجباري لكامل الطلبية (لا صنف واحد فقط) — مدير النظام حصراً: يُلغي كل مهمة مفتوحة على كل
// أصناف نفس الطلبية دفعة واحدة (status='cancelled'، لا تُحذَف — يبقى المسار قابلاً للتدقيق عبر
// task_execution_logs)، ويُعلِّم كل الأصناف والطلبية نفسها كملغاة. يُستدعى من lib/orders.ts
// (forceCloseOrderFromTaskInstance) الذي يُكمِل الإغلاق على الطلب الفعلي المرتبط (orders.order_status2)
// بعد نجاح هذا الجزء — يبقى هذا الملف بلا أي استيراد من lib/orders.ts لتفادي الاستيراد الدائري.
async function forceCloseCustomerOrderTx(instanceId: number, adminUserId: string, note?: string) {
  await ensureTaskOrderTables()
  await assertTaskPermission(adminUserId, "task_board", "update")
  await lockInstanceItem(instanceId)
  const ctx = await getInstanceContext(instanceId)
  if (!ctx) throw new Error("المهمة غير موجودة")
  if (!ctx.customer_order_id) throw new Error("لا توجد طلبية مرتبطة بهذا الصنف")

  const customerOrderId = ctx.customer_order_id

  await sql`
    UPDATE task_step_instances SET status = 'cancelled'
    WHERE order_item_id IN (SELECT id FROM task_order_items WHERE customer_order_id = ${customerOrderId})
      AND status IN ('pending', 'in_progress', 'paused')
  `
  await sql`
    UPDATE task_order_items SET status = 'cancelled', completed_at = CURRENT_TIMESTAMP
    WHERE customer_order_id = ${customerOrderId} AND status <> 'completed'
  `
  await sql`
    UPDATE task_customer_orders SET status = 'cancelled', completed_at = CURRENT_TIMESTAMP WHERE id = ${customerOrderId}
  `
  await sql`
    INSERT INTO task_execution_logs (step_instance_id, order_item_id, user_id, action, note)
    VALUES (${instanceId}, ${ctx.order_item_id}, ${adminUserId}, 'force_close', ${note || "إغلاق إجباري لكامل الطلبية"})
  `

  return { customerOrderId }
}

// ------------------------------------------------------------------
// واجهات المحرك العامة: كل إجراء بمعاملة واحدة + إشعارات بعد COMMIT (انظر runAtomic)
// ------------------------------------------------------------------

export async function startTask(instanceId: number, userId: string) {
  await ensureTaskOrderTables()
  return runAtomic(() => startTaskTx(instanceId, userId))
}

export async function stopTask(instanceId: number, userId: string, note?: string, reason?: string) {
  await ensureTaskOrderTables()
  return runAtomic(() => stopTaskTx(instanceId, userId, note, reason))
}

export async function rejectTask(instanceId: number, userId: string, reason: string, isForce = false) {
  await ensureTaskOrderTables()
  return runAtomic(() => rejectTaskTx(instanceId, userId, reason, isForce))
}

export async function completeTask(instanceId: number, userId: string, note?: string, isForce = false) {
  await ensureTaskOrderTables()
  return runAtomic(() => completeTaskTx(instanceId, userId, note, isForce))
}

export async function completeStepForOrder(customerOrderId: number, stepId: number, userId: string, note?: string) {
  await ensureTaskOrderTables()
  return runAtomic(() => completeStepForOrderTx(customerOrderId, stepId, userId, note))
}

export async function rejectStepForOrder(customerOrderId: number, stepId: number, userId: string, reason: string) {
  await ensureTaskOrderTables()
  return runAtomic(() => rejectStepForOrderTx(customerOrderId, stepId, userId, reason))
}

export async function adminTransferTask(instanceId: number, adminUserId: string, data: { toSectionId?: number | null; toUserId?: string | null; reason: string }) {
  await ensureTaskOrderTables()
  return runAtomic(() => adminTransferTaskTx(instanceId, adminUserId, data))
}

export async function forceCloseCustomerOrder(instanceId: number, adminUserId: string, note?: string) {
  await ensureTaskOrderTables()
  return runAtomic(() => forceCloseCustomerOrderTx(instanceId, adminUserId, note))
}

// ------------------------------------------------------------------
// مركز العمل: تسجيل الكمية المنجزة لخطوة جارية (تقدّم جزئي)
// ------------------------------------------------------------------

// سجل 'progress' لا يدخل حساب المدد (logTerminalAction يتجاهله) — هو أثر تدقيق فقط.
async function updateDoneQtyTx(instanceId: number, userId: string, doneQty: number) {
  await ensureTaskOrderTables()
  await lockInstanceItem(instanceId)
  const ctx = await getInstanceContext(instanceId)
  if (!ctx) throw new Error("المهمة غير موجودة")
  if (!["in_progress", "paused"].includes(ctx.status)) throw new Error("تُسجَّل الكمية المنجزة لمهمة بدأ العمل عليها فقط")
  await assertWorkAccess(ctx, userId)
  const qty = Number(doneQty)
  if (!Number.isFinite(qty) || qty < 0) throw new Error("الكمية المنجزة غير صحيحة")
  const itemRows = await sql`SELECT qty FROM task_order_items WHERE id = ${ctx.order_item_id}`
  const itemQty = itemRows[0]?.qty == null ? null : Number(itemRows[0].qty)
  if (itemQty != null && itemQty > 0 && qty > itemQty) throw new Error(`الكمية المنجزة أكبر من كمية الصنف (${itemQty})`)
  await sql`UPDATE task_step_instances SET done_qty = ${qty} WHERE id = ${instanceId}`
  await sql`
    INSERT INTO task_execution_logs (step_instance_id, order_item_id, user_id, action, note)
    VALUES (${instanceId}, ${ctx.order_item_id}, ${userId}, 'progress', ${`الكمية المنجزة: ${qty}${itemQty != null ? ` من ${itemQty}` : ""}`})
  `
  return { id: instanceId, done_qty: qty }
}

export async function updateDoneQty(instanceId: number, userId: string, doneQty: number) {
  await ensureTaskOrderTables()
  return runAtomic(() => updateDoneQtyTx(instanceId, userId, doneQty))
}

// ------------------------------------------------------------------
// متتبع الطلبيات: نظرة على مستوى الطلبية كاملة (دورة الحياة، التقدم، الانتظار، الإرجاع، السجل)
// ------------------------------------------------------------------

async function draftsTableExists() {
  const rows = await sql`SELECT to_regclass('sales_order_drafts') IS NOT NULL AS ok`
  return Boolean(rows[0]?.ok)
}

// موعد التسليم الموعود: من الطلب الفعلي (orders.delivery_date) وإلا من المسودة (requested_delivery_date).
export async function listTrackedOrders(filters: { search?: string; status?: "open" | "done" | "all" | "pipeline" }) {
  await ensureTaskOrderTables()
  const hasDrafts = await draftsTableExists()
  const status = filters.status || "open"
  const pattern = filters.search?.trim() ? `%${filters.search.trim()}%` : null
  const draftJoin = hasDrafts ? sql.unsafe("LEFT JOIN sales_order_drafts d ON d.confirmed_order_id = co.source_order_id AND co.source_order_id IS NOT NULL") : sql.unsafe("")
  const draftDate = hasDrafts ? sql.unsafe("d.requested_delivery_date") : sql.unsafe("NULL::date")
  const rows = await sql`
    SELECT co.id, co.order_code, co.status, co.priority, co.created_at, co.completed_at, co.approved_at, co.source_order_id,
      COALESCE(o.order_number, co.order_code) AS order_number,
      COALESCE((SELECT COALESCE(NULLIF(src.customer_name, ''), acc.name) FROM orders src LEFT JOIN account_tbl acc ON acc.id = src.customer_id WHERE src.id = co.source_order_id), c.name) AS customer_name,
      COALESCE(o.delivery_date::date, ${draftDate}) AS promised_date,
      o.order_status2,
      (SELECT COUNT(*) FROM task_order_items i WHERE i.customer_order_id = co.id AND i.status <> 'cancelled') AS item_count,
      (SELECT COUNT(*) FROM task_order_items i WHERE i.customer_order_id = co.id AND i.status = 'completed') AS completed_item_count,
      (SELECT COUNT(*) FROM task_step_instances si JOIN task_order_items i ON i.id = si.order_item_id
        WHERE i.customer_order_id = co.id AND si.status = 'paused' AND si.is_blocked) AS blocked_count,
      (SELECT COUNT(*) FROM task_step_instances si JOIN task_order_items i ON i.id = si.order_item_id
        JOIN task_workflow_steps st ON st.id = si.step_id
        WHERE i.customer_order_id = co.id AND si.status IN ('pending','in_progress','paused')
          AND st.sla_hours IS NOT NULL AND si.created_at + (st.sla_hours * INTERVAL '1 hour') < NOW()) AS overdue_count,
      (SELECT STRING_AGG(DISTINCT st.label, '، ') FROM task_step_instances si JOIN task_order_items i ON i.id = si.order_item_id
        JOIN task_workflow_steps st ON st.id = si.step_id
        WHERE i.customer_order_id = co.id AND si.status IN ('pending','in_progress','paused')) AS current_steps
    FROM task_customer_orders co
    LEFT JOIN customers c ON c.id = co.customer_id
    LEFT JOIN orders o ON o.id = co.source_order_id
    ${draftJoin}
    WHERE (${status} = 'all' OR (${status} = 'open' AND co.status = 'in_progress') OR (${status} = 'done' AND co.status <> 'in_progress')
      OR (${status} = 'pipeline' AND co.status <> 'cancelled' AND (co.status = 'in_progress' OR (co.approved_at IS NULL AND co.source_order_id IS NOT NULL) OR o.order_status2 IN (2, 3)
        OR (o.order_status2 = 4 AND co.approved_at > NOW() - INTERVAL '14 days'))))
      AND EXISTS (SELECT 1 FROM task_order_items i WHERE i.customer_order_id = co.id)
      AND (${pattern}::text IS NULL OR co.order_code ILIKE ${pattern} OR o.order_number ILIKE ${pattern} OR c.name ILIKE ${pattern}
        OR o.customer_name ILIKE ${pattern})
    ORDER BY (co.status = 'in_progress') DESC, COALESCE(o.delivery_date::date, ${draftDate}) NULLS LAST, co.created_at DESC
    LIMIT 500
  `
  return withZonedInstants(rows.map((r: any) => ({
    ...r,
    item_count: Number(r.item_count),
    completed_item_count: Number(r.completed_item_count),
    blocked_count: Number(r.blocked_count),
    overdue_count: Number(r.overdue_count),
  })))
}

export async function getOrderTracking(customerOrderId: number) {
  await ensureTaskOrderTables()
  const hasDrafts = await draftsTableExists()
  const draftCols = hasDrafts
    ? sql.unsafe("d.id AS draft_id, d.draft_number, d.created_at AS draft_created_at, d.requested_delivery_date, d.updated_at AS draft_updated_at")
    : sql.unsafe("NULL::int AS draft_id, NULL::text AS draft_number, NULL::timestamp AS draft_created_at, NULL::date AS requested_delivery_date, NULL::timestamp AS draft_updated_at")
  const draftJoin = hasDrafts ? sql.unsafe("LEFT JOIN sales_order_drafts d ON d.confirmed_order_id = co.source_order_id AND co.source_order_id IS NOT NULL") : sql.unsafe("")
  const heads = await sql`
    SELECT co.*, COALESCE(o.order_number, co.order_code) AS order_number, o.id AS source_order_id,
      COALESCE((SELECT COALESCE(NULLIF(src.customer_name, ''), acc.name) FROM orders src LEFT JOIN account_tbl acc ON acc.id = src.customer_id WHERE src.id = co.source_order_id), c.name) AS customer_name,
      o.delivery_date::date AS order_delivery_date, o.order_status2, creator.full_name AS created_by_name, approver.full_name AS approved_by_name,
      ${draftCols}
    FROM task_customer_orders co
    LEFT JOIN customers c ON c.id = co.customer_id
    LEFT JOIN orders o ON o.id = co.source_order_id
    LEFT JOIN user_settings creator ON creator.user_id = co.created_by
    LEFT JOIN user_settings approver ON approver.user_id = co.approved_by
    ${draftJoin}
    WHERE co.id = ${customerOrderId}
  `
  const head = heads[0]
  if (!head) return null

  const items = await sql`
    SELECT i.id, i.item_code, i.title, i.qty, i.status, i.priority, i.workflow_id, i.created_at, i.completed_at,
      w.name AS workflow_name,
      (SELECT COUNT(*) FROM task_workflow_steps st WHERE st.workflow_id = i.workflow_id) AS step_count,
      (SELECT COUNT(DISTINCT si.step_id) FROM task_step_instances si WHERE si.order_item_id = i.id AND si.status = 'completed') AS completed_step_count,
      (SELECT COALESCE(SUM(st.sla_hours), 0) FROM task_workflow_steps st WHERE st.workflow_id = i.workflow_id
        AND NOT EXISTS (SELECT 1 FROM task_step_instances si WHERE si.order_item_id = i.id AND si.step_id = st.id AND si.status = 'completed')) AS remaining_sla_hours,
      (SELECT COALESCE(SUM(si.total_duration_seconds), 0) FROM task_step_instances si WHERE si.order_item_id = i.id) AS work_seconds,
      (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(si.first_started_at, CASE WHEN si.status = 'pending' THEN NOW() END) - si.created_at))), 0)
        FROM task_step_instances si WHERE si.order_item_id = i.id AND si.status NOT IN ('cancelled')) AS wait_seconds,
      (SELECT COUNT(*) FROM task_step_instances si WHERE si.order_item_id = i.id AND si.status = 'rejected') AS rework_count
    FROM task_order_items i
    JOIN task_workflows w ON w.id = i.workflow_id
    WHERE i.customer_order_id = ${customerOrderId}
    ORDER BY i.id
  `
  const openTasks = await sql`
    SELECT si.id, si.order_item_id, si.status, si.is_blocked, si.hold_reason, si.hold_note, si.done_qty, si.created_at, si.claimed_by_user_id,
      st.label AS step_label, st.sla_hours, sec.name AS section_name, u.full_name AS claimed_by_name,
      CASE WHEN st.sla_hours IS NULL THEN NULL ELSE si.created_at + (st.sla_hours * INTERVAL '1 hour') END AS due_at
    FROM task_step_instances si
    JOIN task_order_items i ON i.id = si.order_item_id
    JOIN task_workflow_steps st ON st.id = si.step_id
    JOIN task_sections sec ON sec.id = COALESCE(si.override_section_id, st.section_id)
    LEFT JOIN user_settings u ON u.user_id = si.claimed_by_user_id
    WHERE i.customer_order_id = ${customerOrderId} AND si.status IN ('pending','in_progress','paused')
    ORDER BY si.created_at
  `
  const logs = await sql`
    SELECT l.id, l.order_item_id, l.action, l.at, l.duration_sec, l.note, u.full_name AS user_name, i.title AS item_title, st.label AS step_label
    FROM task_execution_logs l
    JOIN task_order_items i ON i.id = l.order_item_id
    JOIN task_step_instances si ON si.id = l.step_instance_id
    JOIN task_workflow_steps st ON st.id = si.step_id
    LEFT JOIN user_settings u ON u.user_id = l.user_id
    WHERE i.customer_order_id = ${customerOrderId}
    ORDER BY l.at DESC
    LIMIT 300
  `
  const transfers = await sql`
    SELECT tl.id, tl.order_item_id, tl.at, tl.reason, au.full_name AS admin_name, fu.full_name AS from_user_name, tu.full_name AS to_user_name,
      fs.name AS from_section_name, ts.name AS to_section_name, i.title AS item_title
    FROM task_transfer_logs tl
    JOIN task_order_items i ON i.id = tl.order_item_id
    LEFT JOIN user_settings au ON au.user_id = tl.admin_id
    LEFT JOIN user_settings fu ON fu.user_id = tl.from_user_id
    LEFT JOIN user_settings tu ON tu.user_id = tl.to_user_id
    LEFT JOIN task_sections fs ON fs.id = tl.from_section_id
    LEFT JOIN task_sections ts ON ts.id = tl.to_section_id
    WHERE i.customer_order_id = ${customerOrderId}
    ORDER BY tl.at DESC
    LIMIT 100
  `

  const itemRows = items.map((it: any) => {
    const stepCount = Number(it.step_count) || 0
    const done = it.status === "completed"
    const progress = done ? 100 : stepCount > 0 ? Math.min(99, Math.round((Number(it.completed_step_count) / stepCount) * 100)) : 0
    return {
      ...it,
      qty: it.qty == null ? null : Number(it.qty),
      progress,
      remaining_sla_hours: done ? 0 : Number(it.remaining_sla_hours) || 0,
      work_seconds: Number(it.work_seconds) || 0,
      wait_seconds: Math.round(Number(it.wait_seconds) || 0),
      rework_count: Number(it.rework_count) || 0,
      open_tasks: openTasks.filter((t: any) => t.order_item_id === it.id),
    }
  })
  const active = itemRows.filter((it: any) => it.status !== "cancelled")
  const progress = active.length ? Math.round(active.reduce((s: number, it: any) => s + it.progress, 0) / active.length) : 0
  const remainingHours = active.reduce((m: number, it: any) => Math.max(m, it.remaining_sla_hours), 0)
  const promisedDate = head.order_delivery_date || head.requested_delivery_date || null
  const forecastAt = head.status === "in_progress" && remainingHours > 0 ? new Date(Date.now() + remainingHours * 3600 * 1000).toISOString() : null
  const overdueCount = openTasks.filter((t: any) => t.due_at && new Date(t.due_at).getTime() < Date.now()).length
  const blockedCount = openTasks.filter((t: any) => t.status === "paused" && t.is_blocked).length
  let atRisk = false
  if (head.status === "in_progress" && promisedDate) {
    const promisedEnd = new Date(promisedDate)
    promisedEnd.setHours(23, 59, 59, 999)
    if (Date.now() > promisedEnd.getTime()) atRisk = true
    else if (forecastAt && new Date(forecastAt).getTime() > promisedEnd.getTime()) atRisk = true
    else if ((blockedCount > 0 || overdueCount > 0) && promisedEnd.getTime() - Date.now() < 48 * 3600 * 1000) atRisk = true
  }

  // دورة حياة الطلبية: done | current | pending | skipped
  const status2 = head.order_status2 == null ? null : Number(head.order_status2)
  const allDone = head.status !== "in_progress"
  const stages = [
    { key: "draft", state: head.draft_id ? "done" : "skipped", at: head.draft_created_at, ref: head.draft_number },
    { key: "confirm", state: "done", at: head.created_at, ref: head.created_by_name },
    { key: "execution", state: allDone ? "done" : "current", at: head.completed_at, ref: `${active.filter((it: any) => it.status === "completed").length}/${active.length}` },
    { key: "approval", state: head.approved_at ? "done" : allDone && head.status === "completed" ? "current" : "pending", at: head.approved_at, ref: head.approved_by_name },
    { key: "delivery", state: status2 === 4 ? "done" : status2 === 3 ? "current" : "pending", at: null, ref: status2 === 3 ? "partial" : null },
  ]

  const work = active.reduce((s: number, it: any) => s + it.work_seconds, 0)
  const wait = active.reduce((s: number, it: any) => s + it.wait_seconds, 0)
  const rework = active.reduce((s: number, it: any) => s + it.rework_count, 0)

  return withZonedInstants({
    ...head,
    promised_date: promisedDate,
    forecast_at: forecastAt,
    at_risk: atRisk,
    progress,
    metrics: { work_seconds: work, wait_seconds: wait, rework_count: rework, overdue_count: overdueCount, blocked_count: blockedCount },
    stages,
    items: itemRows,
    logs,
    transfers,
  })
}

// ------------------------------------------------------------------
// مصمم سير العمل: سمات الصنف لشروط الانتقال
// ------------------------------------------------------------------

// الجداول الاختيارية غير موجودة ببعض الشركات القديمة. نفحص وجودها مسبقاً بدل try/catch لأن هذه الدوال
// تُستدعى داخل معاملة حفظ الطلبية، وأي استعلام فاشل كان سيُفسد المعاملة كلها.
async function existingTables(names: string[]): Promise<Set<string>> {
  const rows = await sql`SELECT n FROM unnest(${names}::text[]) n WHERE to_regclass('public.' || n) IS NOT NULL`
  return new Set(rows.map((r: any) => String(r.n)))
}

const ITEM_ATTRIBUTE_TABLES = ["order_item_attributes_tbl", "product_atrributes_values_tbl", "attributes_tbl", "attribute_values_tbl"]

// سمات صنف الطلبية التي تُقارَن بها شروط الانتقال: خصائص الصنف المختارة بالطلبية (اسم الخاصية ← اسم
// القيمة) + مجموعة الصنف + الكمية.
export async function buildTaskItemAttributes(data: { orderItemId?: number | null; productId?: number | null; qty?: number | null }) {
  const attributes: Record<string, string | number> = {}
  const tables = await existingTables([...ITEM_ATTRIBUTE_TABLES, "item_groups"])
  if (data.orderItemId && ITEM_ATTRIBUTE_TABLES.every((t) => tables.has(t))) {
    const rows = await sql`
      SELECT a.name AS attr_name, av.name AS value_name
      FROM order_item_attributes_tbl oia
      JOIN product_atrributes_values_tbl pav ON pav.id = oia.product_attribute_value_id
      JOIN attributes_tbl a ON a.id = pav.attr_id
      JOIN attribute_values_tbl av ON av.id = pav.value_id
      WHERE oia.order_item_id = ${data.orderItemId}
    `
    for (const r of rows) attributes[String(r.attr_name)] = String(r.value_name)
  }
  if (data.productId && tables.has("item_groups")) {
    const rows = await sql`SELECT g.group_name FROM products p JOIN item_groups g ON g.id = p.category_id WHERE p.id = ${data.productId}`
    if (rows[0]?.group_name) attributes[ITEM_GROUP_ATTRIBUTE] = String(rows[0].group_name)
  }
  if (data.qty != null && Number.isFinite(Number(data.qty))) attributes[ITEM_QTY_ATTRIBUTE] = Number(data.qty)
  return attributes
}

// مفاتيح السمات المتاحة للشروط وقيمها المعروفة: خصائص الأصناف المعرَّفة، مجموعات الأصناف، الكمية،
// وأي مفتاح سبق تسجيله على أصناف الطلبيات.
export async function listConditionAttributes() {
  await ensureTaskOrderTables()
  const result = new Map<string, Set<string>>()
  const add = (key: string, value?: string | null) => {
    if (!key) return
    if (!result.has(key)) result.set(key, new Set())
    if (value != null && value !== "") result.get(key)!.add(String(value))
  }
  const tables = await existingTables(["attributes_tbl", "attribute_values_tbl", "item_groups"])
  if (tables.has("attributes_tbl") && tables.has("attribute_values_tbl")) {
    const rows = await sql`
      SELECT a.name AS attr_name, av.name AS value_name FROM attributes_tbl a
      LEFT JOIN attribute_values_tbl av ON av.attr_id = a.id
      ORDER BY a.name, av.name
      LIMIT 3000
    `
    for (const r of rows) add(String(r.attr_name), r.value_name)
  }
  if (tables.has("item_groups")) {
    const groups = await sql`SELECT group_name FROM item_groups WHERE COALESCE(status, 1) <> 3 ORDER BY group_name LIMIT 1000`
    add(ITEM_GROUP_ATTRIBUTE)
    for (const g of groups) add(ITEM_GROUP_ATTRIBUTE, g.group_name)
  }
  add(ITEM_QTY_ATTRIBUTE)
  const used = await sql`
    SELECT kv.key, kv.value FROM (SELECT attributes FROM task_order_items ORDER BY id DESC LIMIT 2000) i,
      LATERAL jsonb_each_text(i.attributes) kv
    LIMIT 5000
  `
  for (const r of used) add(String(r.key), r.key === ITEM_QTY_ATTRIBUTE ? null : r.value)
  return [...result.entries()].map(([key, values]) => ({ key, values: [...values].slice(0, 200) }))
}

// ------------------------------------------------------------------
// خط سير الطلبيات (المرحلة 3): المسودة ← التأكيد ← التنفيذ ← الاعتماد ← التسليم في شاشة واحدة
// ------------------------------------------------------------------

export type PipelineLane = "draft" | "execution" | "approval" | "delivery" | "delivered"

function pipelineAtRisk(row: { promised_date?: string | Date | null; blocked_count: number; overdue_count: number }) {
  if (!row.promised_date) return false
  const end = new Date(row.promised_date)
  end.setHours(23, 59, 59, 999)
  const left = end.getTime() - Date.now()
  if (left < 0) return true
  return (row.blocked_count > 0 || row.overdue_count > 0) && left < 48 * 3600 * 1000
}

// يوزّع الطلبيات على مراحل خط السير. includeDrafts=false عند غياب صلاحية الاستعلام عن المسودات.
export async function getOrderPipeline(options: { search?: string; includeDrafts: boolean }) {
  await ensureTaskOrderTables()
  const pattern = options.search?.trim() ? `%${options.search.trim()}%` : null
  let drafts: any[] = []
  if (options.includeDrafts && (await draftsTableExists())) {
    drafts = await sql`
      SELECT d.id, d.draft_number, d.customer_name, d.requested_delivery_date AS promised_date, d.deposit_amount, d.priority,
        d.status, d.created_at, d.checklist_template_id, jsonb_array_length(COALESCE(d.attachments, '[]'::jsonb)) AS attachment_count,
        (SELECT COUNT(*) FROM sales_order_draft_items i WHERE i.draft_id = d.id) AS item_count,
        (SELECT COALESCE(SUM(i.quantity * i.price), 0) FROM sales_order_draft_items i WHERE i.draft_id = d.id) AS total_amount
      FROM sales_order_drafts d
      WHERE d.status IN ('draft', 'confirming')
        AND (${pattern}::text IS NULL OR d.draft_number ILIKE ${pattern} OR d.customer_name ILIKE ${pattern})
      ORDER BY d.requested_delivery_date NULLS LAST, d.created_at
      LIMIT 300
    `
  }
  const tracked = await listTrackedOrders({ search: options.search, status: "pipeline" })
  const orders = tracked.flatMap((row: any) => {
    const allDone = row.item_count > 0 && row.completed_item_count >= row.item_count
    const status2 = row.order_status2 == null ? null : Number(row.order_status2)
    let lane: PipelineLane | null = null
    if (row.status === "in_progress" && !allDone) lane = "execution"
    else if (!row.approved_at && row.source_order_id) lane = "approval"
    else if (status2 === 2 || status2 === 3) lane = "delivery"
    else if (status2 === 4) lane = "delivered"
    if (!lane) return []
    return [{ ...row, lane, order_status2: status2, at_risk: lane !== "delivered" && pipelineAtRisk(row) }]
  })
  return withZonedInstants({
    drafts: drafts.map((d: any) => ({
      ...d,
      lane: "draft" as const,
      item_count: Number(d.item_count),
      attachment_count: Number(d.attachment_count),
      deposit_amount: Number(d.deposit_amount || 0),
      total_amount: Number(d.total_amount || 0),
      at_risk: d.promised_date ? new Date(d.promised_date).getTime() + 86400000 < Date.now() : false,
    })),
    orders,
  })
}

// ------------------------------------------------------------------
// تحليل الاختناقات وزمن الدورة والانتظار
// ------------------------------------------------------------------

function analyticsRange(from?: string | null, to?: string | null) {
  const valid = (v?: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  const end = valid(to) || new Date().toISOString().slice(0, 10)
  const startDefault = new Date(new Date(end).getTime() - 29 * 86400000).toISOString().slice(0, 10)
  const start = valid(from) || startDefault
  if (start > end) throw new Error("تاريخ البداية بعد تاريخ النهاية")
  return { start, end }
}

// كل الإصدارات تُجمَع باسم سير العمل والخطوة (المصمم يُنشئ إصداراً جديداً عند تعديل سير عمل مستخدَم).
export async function getTaskAnalytics(filters: { from?: string | null; to?: string | null; workflow?: string | null }) {
  await ensureTaskOrderTables()
  const { start, end } = analyticsRange(filters.from, filters.to)
  const workflow = filters.workflow?.trim() || null
  const toExclusive = sql.unsafe(`('${end}'::date + 1)`)

  const steps = await sql`
    WITH base AS (
      SELECT si.*, st.label, st.sla_hours, w.name AS workflow_name, sec.id AS section_id, sec.name AS section_name, sec.wip_limit,
        (si.status = 'completed' AND si.completed_at >= ${start}::date AND si.completed_at < ${toExclusive}) AS done_in_range
      FROM task_step_instances si
      JOIN task_workflow_steps st ON st.id = si.step_id
      JOIN task_workflows w ON w.id = st.workflow_id
      JOIN task_sections sec ON sec.id = COALESCE(si.override_section_id, st.section_id)
      WHERE (${workflow}::text IS NULL OR w.name = ${workflow})
        AND (si.status IN ('pending', 'in_progress', 'paused')
          OR (si.completed_at >= ${start}::date AND si.completed_at < ${toExclusive})
          OR (si.rejected_at >= ${start}::date AND si.rejected_at < ${toExclusive}))
    )
    SELECT workflow_name, label, section_id, section_name, MAX(wip_limit) AS wip_limit, MAX(sla_hours) AS sla_hours,
      COUNT(*) FILTER (WHERE done_in_range) AS done_count,
      AVG(EXTRACT(EPOCH FROM (first_started_at - created_at))) FILTER (WHERE done_in_range AND first_started_at IS NOT NULL) AS avg_wait_sec,
      AVG(total_duration_seconds) FILTER (WHERE done_in_range) AS avg_work_sec,
      AVG(EXTRACT(EPOCH FROM (completed_at - created_at))) FILTER (WHERE done_in_range) AS avg_cycle_sec,
      PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (completed_at - created_at))) FILTER (WHERE done_in_range) AS p90_cycle_sec,
      COUNT(*) FILTER (WHERE done_in_range AND sla_hours IS NOT NULL AND completed_at > created_at + sla_hours * INTERVAL '1 hour') AS breached_count,
      COUNT(*) FILTER (WHERE status = 'rejected' AND rejected_at >= ${start}::date AND rejected_at < ${toExclusive}) AS rework_count,
      COUNT(*) FILTER (WHERE status = 'pending') AS queued_now,
      COUNT(*) FILTER (WHERE status = 'in_progress') AS running_now,
      COUNT(*) FILTER (WHERE status = 'paused') AS paused_now,
      COUNT(*) FILTER (WHERE status = 'paused' AND is_blocked) AS blocked_now,
      MAX(EXTRACT(EPOCH FROM (NOW() - created_at))) FILTER (WHERE status IN ('pending', 'in_progress', 'paused')) AS oldest_open_sec,
      COALESCE(SUM(EXTRACT(EPOCH FROM (first_started_at - created_at))) FILTER (WHERE done_in_range AND first_started_at IS NOT NULL), 0)
        + COALESCE(SUM(EXTRACT(EPOCH FROM (NOW() - created_at))) FILTER (WHERE status = 'pending'), 0) AS total_wait_sec
    FROM base
    GROUP BY workflow_name, label, section_id, section_name
    ORDER BY workflow_name, MIN(step_id), label
  `

  const holds = await sql`
    WITH stops AS (
      SELECT DISTINCT l.step_instance_id FROM task_execution_logs l
      WHERE l.action = 'stop' AND l.at >= ${start}::date AND l.at < ${toExclusive}
    ),
    seq AS (
      SELECT l.*, LEAD(l.at) OVER (PARTITION BY l.step_instance_id ORDER BY l.at, l.id) AS next_at
      FROM task_execution_logs l
      WHERE l.action <> 'progress' AND l.step_instance_id IN (SELECT step_instance_id FROM stops)
    )
    SELECT COALESCE(seq.reason, '') AS reason, COUNT(*) AS stop_count,
      SUM(EXTRACT(EPOCH FROM (COALESCE(seq.next_at, NOW()) - seq.at))) AS held_sec
    FROM seq
    JOIN task_step_instances si ON si.id = seq.step_instance_id
    JOIN task_workflow_steps st ON st.id = si.step_id
    JOIN task_workflows w ON w.id = st.workflow_id
    WHERE seq.action = 'stop' AND seq.at >= ${start}::date AND seq.at < ${toExclusive}
      AND (${workflow}::text IS NULL OR w.name = ${workflow})
    GROUP BY 1
    ORDER BY held_sec DESC
  `

  const hasDrafts = await draftsTableExists()
  const draftAt = hasDrafts
    ? sql.unsafe("(SELECT MIN(d.created_at) FROM sales_order_drafts d WHERE d.confirmed_order_id = co.source_order_id AND co.source_order_id IS NOT NULL)")
    : sql.unsafe("NULL::timestamp")
  const draftDate = hasDrafts
    ? sql.unsafe("(SELECT MIN(d.requested_delivery_date) FROM sales_order_drafts d WHERE d.confirmed_order_id = co.source_order_id AND co.source_order_id IS NOT NULL)")
    : sql.unsafe("NULL::date")
  const orders = await sql`
    SELECT co.id, COALESCE(o.order_number, co.order_code) AS order_number,
      COALESCE(NULLIF(o.customer_name, ''), acc.name, c.name) AS customer_name,
      ${draftAt} AS draft_at, co.created_at AS confirmed_at, co.completed_at, co.approved_at,
      COALESCE(o.delivery_date::date, ${draftDate}) AS promised_date,
      (SELECT COUNT(*) FROM task_order_items i WHERE i.customer_order_id = co.id AND i.status <> 'cancelled') AS item_count,
      (SELECT COALESCE(SUM(si.total_duration_seconds), 0) FROM task_step_instances si JOIN task_order_items i ON i.id = si.order_item_id
        WHERE i.customer_order_id = co.id) AS work_sec,
      (SELECT COUNT(*) FROM task_step_instances si JOIN task_order_items i ON i.id = si.order_item_id
        WHERE i.customer_order_id = co.id AND si.status = 'rejected') AS rework_count
    FROM task_customer_orders co
    LEFT JOIN orders o ON o.id = co.source_order_id
    LEFT JOIN account_tbl acc ON acc.id = o.customer_id
    LEFT JOIN customers c ON c.id = co.customer_id
    WHERE co.completed_at >= ${start}::date AND co.completed_at < ${toExclusive} AND co.status <> 'cancelled'
      AND (${workflow}::text IS NULL OR EXISTS (
        SELECT 1 FROM task_order_items i JOIN task_workflows w ON w.id = i.workflow_id WHERE i.customer_order_id = co.id AND w.name = ${workflow}))
    ORDER BY co.completed_at DESC
    LIMIT 1000
  `

  const daily = await sql`
    SELECT d::date AS day,
      (SELECT COUNT(*) FROM task_order_items i JOIN task_workflows w ON w.id = i.workflow_id
        WHERE i.created_at >= d AND i.created_at < d + INTERVAL '1 day' AND (${workflow}::text IS NULL OR w.name = ${workflow})) AS started,
      (SELECT COUNT(*) FROM task_order_items i JOIN task_workflows w ON w.id = i.workflow_id
        WHERE i.status = 'completed' AND i.completed_at >= d AND i.completed_at < d + INTERVAL '1 day' AND (${workflow}::text IS NULL OR w.name = ${workflow})) AS completed
    FROM generate_series(${start}::date, ${end}::date, INTERVAL '1 day') d
    ORDER BY d
  `

  const workflows = await sql`SELECT DISTINCT name FROM task_workflows ORDER BY name`

  const num = (v: any) => (v == null ? null : Number(v))
  const stepRows = steps.map((r: any) => ({
    workflow_name: r.workflow_name,
    label: r.label,
    section_id: Number(r.section_id),
    section_name: r.section_name,
    wip_limit: num(r.wip_limit),
    sla_hours: num(r.sla_hours),
    done_count: Number(r.done_count),
    avg_wait_sec: num(r.avg_wait_sec),
    avg_work_sec: num(r.avg_work_sec),
    avg_cycle_sec: num(r.avg_cycle_sec),
    p90_cycle_sec: num(r.p90_cycle_sec),
    breached_count: Number(r.breached_count),
    rework_count: Number(r.rework_count),
    queued_now: Number(r.queued_now),
    running_now: Number(r.running_now),
    paused_now: Number(r.paused_now),
    blocked_now: Number(r.blocked_now),
    oldest_open_sec: num(r.oldest_open_sec),
    total_wait_sec: Number(r.total_wait_sec) || 0,
  }))
  const bottleneck = stepRows.reduce((best: any, r: any) => (r.total_wait_sec > (best?.total_wait_sec ?? 0) ? r : best), null)

  const orderRows = orders.map((r: any) => {
    const sec = (a: any, b: any) => (a && b ? Math.max(0, (new Date(b).getTime() - new Date(a).getTime()) / 1000) : null)
    const promisedEnd = r.promised_date ? new Date(r.promised_date) : null
    if (promisedEnd) promisedEnd.setHours(23, 59, 59, 999)
    return {
      id: r.id,
      order_number: r.order_number,
      customer_name: r.customer_name,
      draft_at: r.draft_at,
      confirmed_at: r.confirmed_at,
      completed_at: r.completed_at,
      approved_at: r.approved_at,
      promised_date: r.promised_date,
      item_count: Number(r.item_count),
      work_sec: Number(r.work_sec) || 0,
      rework_count: Number(r.rework_count),
      draft_to_confirm_sec: sec(r.draft_at, r.confirmed_at),
      execution_sec: sec(r.confirmed_at, r.completed_at),
      approval_wait_sec: sec(r.completed_at, r.approved_at),
      lead_sec: sec(r.draft_at || r.confirmed_at, r.approved_at || r.completed_at),
      on_time: promisedEnd ? new Date(r.completed_at).getTime() <= promisedEnd.getTime() : null,
    }
  })
  const avg = (values: (number | null)[]) => {
    const v = values.filter((x): x is number => x != null)
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
  }
  const withPromise = orderRows.filter((r: any) => r.on_time != null)
  const totalWork = orderRows.reduce((s: number, r: any) => s + r.work_sec, 0)
  const totalExecution = orderRows.reduce((s: number, r: any) => s + (r.execution_sec || 0), 0)

  return withZonedInstants({
    range: { from: start, to: end },
    workflow,
    workflows: workflows.map((w: any) => String(w.name)),
    summary: {
      orders_completed: orderRows.length,
      on_time_pct: withPromise.length ? Math.round((withPromise.filter((r: any) => r.on_time).length / withPromise.length) * 100) : null,
      avg_lead_sec: avg(orderRows.map((r: any) => r.lead_sec)),
      avg_draft_to_confirm_sec: avg(orderRows.map((r: any) => r.draft_to_confirm_sec)),
      avg_execution_sec: avg(orderRows.map((r: any) => r.execution_sec)),
      avg_approval_wait_sec: avg(orderRows.map((r: any) => r.approval_wait_sec)),
      // كفاءة التدفق: وقت العمل الفعلي ÷ زمن التنفيذ الكلي (الباقي انتظار/توقف)
      flow_efficiency_pct: totalExecution > 0 ? Math.min(100, Math.round((totalWork / totalExecution) * 100)) : null,
      steps_completed: stepRows.reduce((s: number, r: any) => s + r.done_count, 0),
      rework_count: stepRows.reduce((s: number, r: any) => s + r.rework_count, 0),
      open_now: stepRows.reduce((s: number, r: any) => s + r.queued_now + r.running_now + r.paused_now, 0),
    },
    bottleneck: bottleneck && bottleneck.total_wait_sec > 0 ? { workflow_name: bottleneck.workflow_name, label: bottleneck.label, section_name: bottleneck.section_name, total_wait_sec: bottleneck.total_wait_sec } : null,
    steps: stepRows,
    holds: holds.map((h: any) => ({ reason: h.reason || null, stop_count: Number(h.stop_count), held_sec: Number(h.held_sec) || 0 })),
    orders: orderRows,
    daily: daily.map((d: any) => ({ day: d.day, started: Number(d.started), completed: Number(d.completed) })),
  })
}
