export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const pad = (n: number) => String(n).padStart(2, "0")
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export function elapsedSecondsSince(isoDate: string | null | undefined): number {
  if (!isoDate) return 0
  const started = new Date(isoDate).getTime()
  if (Number.isNaN(started)) return 0
  return Math.max(0, Math.floor((Date.now() - started) / 1000))
}

// حالة مرحلة التنفيذ (task-orders.css): قيد العمل أخضر معبّأ، متوقفة كهرماني، مرفوضة أحمر، والباقي رمادي
export const STEP_STATE_CLASS: Record<string, string> = {
  in_progress: "is-run",
  paused: "is-wait",
  rejected: "is-late",
}
