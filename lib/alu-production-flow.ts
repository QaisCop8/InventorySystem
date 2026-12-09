// مراحل تصنيع الألمنيوم (المرحلة F) — منطق نقي مشترك بين الخادم والشاشة.
// كل فتحة في أمر التصنيع تمر بالمراحل بالترتيب. السجل حركات: «إنجاز» كمية في مرحلة أو «رفض» كمية فيها.
// المرفوض يعود للتصنيع من أول مرحلة (إعادة تصنيع)، ويخرج من رصيد كل المراحل التي اجتازها قبل الرفض:
//   فعلي[j] = منجز[j] − Σ مرفوض[t] لكل t > j
//   بانتظار[s] = فعلي[s−1] − فعلي[s]   (فعلي[−1] = كمية الفتحة)
//   جاهز للاستلام = فعلي[آخر مرحلة]

export const ALU_WO_STAGES = [
  { value: "cutting", label: "قص" },
  { value: "machining", label: "تخريم وتفريز" },
  { value: "assembly", label: "تجميع" },
  { value: "glazing", label: "تركيب الزجاج" },
  { value: "quality", label: "فحص الجودة" },
  { value: "packing", label: "تغليف" },
] as const
export type AluWoStage = (typeof ALU_WO_STAGES)[number]["value"]
export const aluWoStageIndex = (value: unknown) => ALU_WO_STAGES.findIndex((stage) => stage.value === value)

export const ALU_WO_STATUSES = [
  { value: "planned", label: "مخطط" },
  { value: "in_progress", label: "قيد التصنيع" },
  { value: "completed", label: "منتهي" },
  { value: "cancelled", label: "ملغى" },
] as const

export type FlowEntry = { stage: string; qty_done: number | string; qty_rejected: number | string }
export type ItemFlow = {
  quantity: number
  done: number[]          // منجز (تراكمي) لكل مرحلة
  rejected: number[]      // مرفوض لكل مرحلة
  effective: number[]     // فعلي لكل مرحلة (بعد طرح ما رُفض لاحقاً)
  waiting: number[]       // بانتظار كل مرحلة
  ready: number           // اجتاز كل المراحل
  rejected_total: number
}

const r = (value: number) => Math.round(value * 1e6) / 1e6

export function itemFlow(quantity: number, entries: FlowEntry[]): ItemFlow {
  const n = ALU_WO_STAGES.length
  const done = new Array(n).fill(0), rejected = new Array(n).fill(0)
  for (const entry of entries) {
    const index = aluWoStageIndex(entry.stage)
    if (index < 0) continue
    done[index] += Number(entry.qty_done) || 0
    rejected[index] += Number(entry.qty_rejected) || 0
  }
  const effective = new Array(n).fill(0)
  let laterRejected = 0
  for (let j = n - 1; j >= 0; j--) { effective[j] = r(done[j] - laterRejected); laterRejected += rejected[j] }
  const waiting = effective.map((value, s) => r((s === 0 ? quantity : effective[s - 1]) - value))
  return { quantity, done: done.map(r), rejected: rejected.map(r), effective, waiting, ready: effective[n - 1], rejected_total: r(rejected.reduce((a, b) => a + b, 0)) }
}

/** أخطاء التسلسل (كمية سالبة في أي مرحلة، أو جاهز أقل من المستلم للمخزون) — فارغة = سليم */
export function flowProblems(flow: ItemFlow, received: number) {
  const problems: string[] = []
  flow.waiting.forEach((value, index) => { if (value < -1e-9) problems.push(`${ALU_WO_STAGES[index].label}: الكمية المنجزة أكبر من المتاح للمرحلة`) })
  flow.effective.forEach((value, index) => { if (value < -1e-9) problems.push(`${ALU_WO_STAGES[index].label}: المرفوض أكبر من المنجز`) })
  if (flow.ready < received - 1e-9) problems.push("الكمية الجاهزة أقل من المستلَم للمخزون")
  return problems
}
